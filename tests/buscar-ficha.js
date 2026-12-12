/* Pruebas de «¿Es este producto?» (buscar-ficha.js, Leslie fase A). Uso: node tests/buscar-ficha.js
   Puro: orden de certeza, medidas/tallas, fusionadas. Con Firestore en memoria (tests/apoyo/fsmem.js): lectura de la bodega y
   resolverFichas de Ingresos sin OC (elegir una ficha existente / ficha nueva con motivo / cancelar). */
'use strict';
const path = require('path'), assert = require('assert');
const R = path.join(__dirname, '..') + '/';
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'operador' }, getAttribute: () => 'operador' }, dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
window.addEventListener = () => {}; window.showToast = () => {}; window.showAlertCenter = () => {};
window.firebaseAuth = { currentUser: { email: 'op@sar.cl', uid: 'u1' } };
const { crear } = require('./apoyo/fsmem.js');
const BF = require(R + 'buscar-ficha.js');
const I = require(R + 'ingresos-sin-oc.js');

const pruebas = []; let ok = 0, mal = 0;
const t = (n, f) => pruebas.push([n, f]);
const BC = 'Bodega Central';
const lista = [
  { id: 'a', name: 'SUERO FISIOLÓGICO 0,9% 500 ML', codigoMP: '1234567', quantity: 40, location: BC },
  { id: 'b', name: 'SUERO FISIOLOGICO 0,9% 250 ML', quantity: 10, location: BC },
  { id: 'c', name: 'GUANTE NITRILO TALLA M', codigoMP: '4242424', quantity: 100, location: BC },
  { id: 'd', name: 'GUANTE NITRILO TALLA L', quantity: 80, location: BC, nombresAnteriores: ['GUANTE NITRILO GRANDE'] },
  { id: 'e', name: 'JERINGA 10 ML', quantity: 5, location: BC, aliases: ['JERINGA DIEZ'] },
  { id: 'f', name: 'JERINGA 10 ML', quantity: 7, location: 'Bodega Urgencia' },
  { id: 'g', name: 'GASA ESTERIL 10X10', quantity: 0, location: BC, status: 'FUSIONADO', fusionadoEn: 'h' },
  { id: 'h', name: 'GASA ESTERIL 10 X 10', quantity: 9, location: BC, gtins: [{ gtin14: '07801234567894' }] },
  { id: 'i', name: 'PARACETAMOL 500 MG COMPRIMIDO', quantity: 300, location: BC }
];
const ids = (c) => c.map(x => x.id + ':' + x.nivel).join(' ');

t('B.A. 1: el ID MP solo no basta (puede ser compartido): con otro nombre se pregunta; con nombre igual o parecido, automática', () => {
  const c = BF.candidatos(lista, { nombre: 'GUANTE LATEX TALLA M', codigoMP: '4242424', bodega: BC });
  assert.strictEqual(c[0].id, 'c'); assert.strictEqual(c[0].nivel, 1); assert.strictEqual(BF.automatica(c), null, 'látex ≠ nitrilo');
  assert.strictEqual(BF.automatica(BF.candidatos(lista, { nombre: 'SUERO FISIOLOGICOS 0,9% 500 ML', codigoMP: '1234567', bodega: BC })).id, 'a', 'parecido + ID');
});
t('B.A. 1: confirmarNombre: la automática con otro nombre se pregunta (Regularización no cambia el nombre en silencio)', async () => {
  const orig = BF.preguntar; let p = 0; BF.preguntar = async () => { p++; return { cancelado: true }; };
  try {
    const q = { lista, nombre: 'SUERO FISIOLOGICOS 0,9% 500 ML', codigoMP: '1234567', bodega: BC };
    assert.strictEqual((await BF.resolver(q)).ficha.id, 'a'); assert.strictEqual(p, 0);
    assert.ok((await BF.resolver({ ...q, confirmarNombre: true })).cancelado); assert.strictEqual(p, 1);
  } finally { BF.preguntar = orig; }
});
t('B.A. 2: sin pantalla (cola) solo el mismo nombre o nombre anterior y único; solo ID MP o varias exactas → ficha nueva', async () => {
  const orig = BF.preguntar; BF.preguntar = async () => { throw new Error('no debía preguntar'); };
  try {
    const q = (o) => BF.resolver({ lista, bodega: BC, interactivo: false, ...o });
    assert.strictEqual((await q({ nombre: 'guante nitrilo grande' })).ficha.id, 'd', 'nombre anterior');
    assert.ok((await q({ nombre: 'GUANTE LATEX TALLA M', codigoMP: '4242424' })).nueva, 'solo ID MP');
    assert.ok((await q({ nombre: 'SUERO FISIOLOGICOS 0,9% 500 ML', codigoMP: '1234567' })).nueva, 'ID + parecido: no se adivina');
    assert.ok((await BF.resolver({ lista: lista.concat([{ id: 'e2', name: 'Jeringa 10 mL', location: BC }]), nombre: 'JERINGA 10 ML', bodega: BC, interactivo: false })).nueva, 'dos exactas');
  } finally { BF.preguntar = orig; }
});
t('Nombre igual sin tildes/mayúsculas/espacios/signos: nivel 3 y automática; 250 mL nunca es candidata de 500 mL', () => {
  const c = BF.candidatos(lista, { nombre: 'suero fisiologico 0.9 % 500ml', bodega: BC });
  assert.strictEqual(ids(c), 'a:3'); assert.strictEqual(BF.automatica(c).id, 'a');
});
t('Tallas distintas nunca son candidatas (M ≠ L), aunque difieran en una letra', () => {
  const c = BF.candidatos(lista, { nombre: 'GUANTES NITRILO TALLA M', bodega: BC });
  assert.strictEqual(ids(c), 'c:5'); assert.strictEqual(BF.automatica(c), null, 'parecido: se pregunta');
});
t('Nombre anterior: exacta (automática); alias: se pregunta', () => {
  assert.strictEqual(BF.automatica(BF.candidatos(lista, { nombre: 'Guante nitrilo grande', bodega: BC })).id, 'd');
  const c = BF.candidatos(lista, { nombre: 'JERINGA DIEZ', bodega: BC });
  assert.strictEqual(ids(c), 'e:4'); assert.strictEqual(BF.automatica(c), null);
});
t('Solo la bodega destino; fusionadas y en cuarentena fuera; GTIN de la ficha', () => {
  assert.strictEqual(ids(BF.candidatos(lista, { nombre: 'JERINGA 10 ML', bodega: 'Bodega Urgencia' })), 'f:3');
  const c = BF.candidatos(lista, { nombre: 'GASA ESTERIL 10X10', bodega: BC });
  assert.ok(!c.some(x => x.id === 'g'), 'la fusionada no se ofrece'); assert.strictEqual(c[0].id, 'h');
  assert.strictEqual(ids(BF.candidatos(lista, { nombre: 'APOSITO', gtin: '7801234567894', bodega: BC })), 'h:2');
  assert.strictEqual(BF.candidatos([{ id: 'q', name: 'X', status: 'CUARENTENA', location: BC }], { nombre: 'X', bodega: BC }).length, 0);
});
t('Dos fichas con el mismo nombre: no es única, se pregunta', () => {
  const l2 = lista.concat([{ id: 'e2', name: 'Jeringa 10 mL', quantity: 1, location: BC }]);
  assert.strictEqual(BF.automatica(BF.candidatos(l2, { nombre: 'JERINGA 10 ML', bodega: BC })), null);
});
t('Medidas: 500 mg ≠ 750 mg; un parecido con los mismos números sí', () => {
  assert.strictEqual(BF.candidatos(lista, { nombre: 'PARACETAMOL 750 MG COMPRIMIDO', bodega: BC }).length, 0);
  assert.strictEqual(ids(BF.candidatos(lista, { nombre: 'PARACETAMOL 500 MG COMPRIMIDOS', bodega: BC })), 'i:5');
});

// ---------- con Firestore en memoria ----------
async function base() {
  const fs = crear();
  for (const x of lista) await fs.setDoc(fs.doc(fs.collection(fs.db, 'Insumos'), x.id), (({ id, ...r }) => r)(x));
  await fs.setDoc(fs.doc(fs.collection(fs.db, 'Contadores'), 'gtin-07801234567890'), { tipo: 'gtin', insumoId: 'i' });
  return { fs, ctx: { f: fs, db: fs.db } };
}
t('buscar lee la bodega destino y el GTIN registrado en Contadores', async () => {
  const { ctx } = await base();
  const c = await BF.buscar({ nombre: 'ANALGESICO X', gtin: '07801234567890', bodega: BC }, ctx);
  assert.strictEqual(ids(c), 'i:2');
});
t('Ingresos sin OC: elegir la ficha existente suma ahí; «distinto» exige motivo y lo guarda; cancelar no deja crear', async () => {
  const { fs, ctx } = await base();
  const rec = (nombre) => ({ destino: { nombre: BC }, lineas: [{ nombre }] });
  const orig = BF.preguntar;
  try {
    BF.preguntar = async (q, c) => ({ ficha: c[0].ficha });
    let m = await I.resolverFichas(rec('GUANTES NITRILO TALLA M'), { ...ctx, cache: null, buscarFicha: BF });
    assert.deepStrictEqual(m.get(0), { id: 'c', nueva: false });
    BF.preguntar = async () => ({ nueva: true, motivo: 'Es otro fabricante y otra caja' });
    m = await I.resolverFichas(rec('GUANTES NITRILO TALLA M'), { ...ctx, cache: null, buscarFicha: BF });
    assert.ok(m.get(0).nueva && m.get(0).motivo === 'Es otro fabricante y otra caja');
    BF.preguntar = async () => ({ cancelado: true });
    await assert.rejects(I.resolverFichas(rec('GUANTES NITRILO TALLA M'), { ...ctx, cache: null, buscarFicha: BF }), /explica por qué es distinto/);
    BF.preguntar = async () => { throw new Error('no debía preguntar'); };
    m = await I.resolverFichas(rec('guante nitrilo talla l'), { ...ctx, cache: null, buscarFicha: BF });
    assert.deepStrictEqual(m.get(0), { id: 'd', nueva: false }, 'exacta y única: sin preguntar');
    m = await I.resolverFichas(rec('TERMOMETRO DIGITAL'), { ...ctx, cache: null, buscarFicha: BF });
    assert.ok(m.get(0).nueva && !m.get(0).motivo, 'sin candidatas: ficha nueva sin preguntar');
  } finally { BF.preguntar = orig; }
  assert.strictEqual(fs.todos('Insumos').length, lista.length, 'resolver no escribe');
});

// ---------- Seguimiento de OC (recepcionConStock real sobre fsmem) ----------
async function oc(F, N) {
  const ID = 'oc-' + Math.random().toString(36).slice(2, 7);
  await F.setDoc(F.doc(F.db, 'Seguimiento_OC', ID), { numeroOC: '1-1-SE26', proveedor: 'PROV', columnas: [{ key: 'SAR', centro: 'SAR', memo: '1' }], lineas: [{ descripcion: N, dist: { SAR: 100 }, recibido: {}, ingresado: {}, entregado: {} }], recepciones: [] });
  return { id: ID, ...(await F.getDoc(F.doc(F.db, 'Seguimiento_OC', ID))).data() };
}
function so() {
  const F = crear(); window.firebaseFirestore = F; window.firebaseDb = F.db;
  for (const m of ['movimientos.js', 'seguimiento-oc.js']) delete require.cache[require.resolve(R + m)];
  require(R + 'movimientos.js'); return { F, SO: require(R + 'seguimiento-oc.js') };
}
const recep = (SO, o, N, extra) => SO.recepcionConStock(o, { key: 'SAR', incidencias: [], hora: '10:00', fecha: '2026-12-12', ingresaStock: true, central: BC, texto: 'x', titulo: 'x', notificar: false, det: [{ i: 0, cantidad: 6, insumoName: N, lote: 'L1', vence: '2027-06' }], recId: 'REC-' + Math.random().toString(36).slice(2, 7), ...(extra || {}) });
t('B.A. 3: Seguimiento: la ficha antigua sin bodega se usa solo sin candidatas; nunca en cuarentena ni si dijo «distinto»', async () => {
  const orig = BF.preguntar;
  try {
    let { F, SO } = so(); const N = 'TORUNDA ALGODON';
    await F.setDoc(F.doc(F.db, 'Insumos', 'vieja'), { name: N, quantity: 2 });
    await recep(SO, await oc(F, N), N); assert.strictEqual(F.todos('Insumos').find(x => x.id === 'vieja').quantity, 8, 'sin candidatas: la antigua sin bodega');
    ({ F, SO } = so());
    await F.setDoc(F.doc(F.db, 'Insumos', 'vieja'), { name: N, quantity: 2, status: 'CUARENTENA' });
    await recep(SO, await oc(F, N), N); assert.strictEqual(F.todos('Insumos').find(x => x.id === 'vieja').quantity, 2, 'en cuarentena: no');
    ({ F, SO } = so());
    await F.setDoc(F.doc(F.db, 'Insumos', 'vieja'), { name: N, quantity: 2 });
    await F.setDoc(F.doc(F.db, 'Insumos', 'par'), { name: 'TORUNDAS ALGODON', quantity: 1, location: BC });
    BF.preguntar = async () => ({ nueva: true, motivo: 'Torunda de otra medida' });
    await recep(SO, await oc(F, N), N, { interactivo: true });
    assert.strictEqual(F.todos('Insumos').find(x => x.id === 'vieja').quantity, 2, '«distinto»: no la antigua');
    const n = F.todos('Insumos').find(x => x.creadoConMotivo === 'Torunda de otra medida'); assert.ok(n && n.quantity === 6 && n.creadoPor === 'op@sar.cl');
  } finally { BF.preguntar = orig; }
});
t('B.A. 4: Seguimiento: tras_<slug>__<bodega> ocupado por otro nombre o en cuarentena salta a __2', async () => {
  const { F, SO } = so(); const N = 'APOSITO TRANSPARENTE';
  await F.setDoc(F.doc(F.db, 'Insumos', 'tras_aposito-transparente__bodega-central'), { name: 'OTRA COSA', quantity: 9, location: 'Bodega Urgencia' });
  await recep(SO, await oc(F, N), N);
  assert.strictEqual(F.todos('Insumos').find(x => x.id === 'tras_aposito-transparente__bodega-central').quantity, 9, 'no se tocó');
  assert.strictEqual(F.todos('Insumos').find(x => x.id === 'tras_aposito-transparente__bodega-central__2').quantity, 6);
  assert.strictEqual(await BF.idLibre('b', async (id) => id === 'b' ? { name: 'X', status: 'CUARENTENA' } : null, 'X', false), 'b__2', 'cuarentena');
  assert.strictEqual(await BF.idLibre('b', async (id) => id === 'b' ? { name: 'X' } : null, 'X', true), 'b__2', '«distinto»: nunca el existente');
  assert.strictEqual(await BF.idLibre('b', async (id) => id === 'b' ? { name: 'X' } : null, 'X', false), 'b', 'mismo nombre: se reutiliza');
});

(async () => {
  for (const [n, f] of pruebas) { try { await f(); ok++; console.log('  ✓ ' + n); } catch (e) { mal++; console.log('  ✗ ' + n + '\n    ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join('\n    ')); } }
  console.log(`\nbuscar-ficha: ${ok} ok, ${mal} con error`);
  process.exit(mal ? 1 : 0);
})();
