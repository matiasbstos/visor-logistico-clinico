/* Correcciones al ciclo de las bodegas de recepción transitoria (auditoría de B.A.). Uso: node tests/recepcion-correcciones.js
   Cada caso lleva el código de la simulación de B.A. que reproducía la falla (3a, 2a, 6b…) y ahora exige el resultado correcto.
   Corre el código real de los módulos sobre Firestore en memoria (tests/apoyo/fsmem.js). */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js'), { extraer } = require('./apoyo/extraer.js');
globalThis.window = globalThis;
const dom = {};
const el = (v, x) => ({ value: v == null ? '' : String(v), checked: false, innerHTML: '', dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, setAttribute() {}, getAttribute: () => null, querySelector: () => null, querySelectorAll: () => [], focus() {}, appendChild() {}, remove() {}, ...(x || {}) });
console.warn = console.error = () => {};   /* los avisos esperados de los módulos no ensucian la salida */
globalThis.document = { readyState: 'complete', addEventListener() {}, createElement: () => el(), getElementById: (id) => dom[id] || null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'superadmin' }, getAttribute: () => 'superadmin' } };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
window.addEventListener = () => {}; window.confirm = () => true;
let toasts = []; window.showToast = (t, m) => toasts.push(`${t}: ${m}`);
window.fefoCompare = (a, b) => String((a && a.expirationDate) || '9999').localeCompare(String((b && b.expirationDate) || '9999'));
window.firebaseAuth = { currentUser: { email: 'qa@x.cl' } };
let F = crear(), db = F.db; window.firebaseFirestore = F; window.firebaseDb = db;
require(R + 'movimientos.js'); require(R + 'bultos.js');
const BR = require(R + 'bodega-recepcion.js'); window.SAR_BodegaRecepcion = BR;
const BF = require(R + 'buscar-ficha.js');
for (const m of ['traspaso-bodegas', 'ubicar', 'prestamos-otorgados', 'ingresos-sin-oc', 'actas-entrega', 'seguimiento-oc']) require(R + m + '.js');
const Reg = require(R + 'regularizacion-ingresos.js');
const T = window.SAR_Traspaso, ING = window.SAR_IngresosSinOC, AE = window.SAR_ActasEntrega, SOC = window.SAR_SeguimientoOC;

const CEN = 'Central', V = '2029-01-31', L1 = 'L1|' + V;
const put = (c, id, d) => F.setDoc(F.doc(db, c, id), d), ver = async (c, id) => { const s = await F.getDoc(F.doc(db, c, id)); return s.exists() ? s.data() : null; };
const ins = (id, loc, q, x) => put('Insumos', id, { name: 'GASA', location: loc, quantity: q, batches: q ? [{ batch: 'L1', quantity: q, expirationDate: V }] : [], ...x });
const q = async (id) => (await ver('Insumos', id)).quantity;
const cambia = (id, x) => { const e = db.__store.get('Insumos/' + id); db.__store.set('Insumos/' + id, { data: { ...e.data, ...x }, v: e.v + 1e6 }); };
const bulto = (f, id, bod) => put('Contadores', 'bulto-' + f, { tipo: 'bulto', folio: f, estado: 'ACTIVO', insumoId: id, nombre: 'GASA', bodega: bod || rec.name, bodegaActual: bod || rec.name, contenido: 10, inicial: 10 });
let rec;
async function base(nomCen) {
  F = crear(); db = F.db; window.firebaseFirestore = F; window.firebaseDb = db; toasts = [];
  // regla de Firestore: una ficha con fusionadoEn no se actualiza
  const rt = F.runTransaction; F.runTransaction = (d, fn) => rt(d, async (tx) => fn({ ...tx, update: (r, x) => { const e = db.__store.get(r.path); if (r.path.startsWith('Insumos/') && e && e.data.fusionadoEn && x.fusionadoEn === undefined) throw new Error('permission-denied'); return tx.update(r, x); } }));
  const cen = { id: 'cen', name: nomCen || CEN, type: 'principal', isActive: true };
  await put('Bodegas', 'cen', cen);
  const lote = BR.planificarRecepcionesEnLote([cen]);
  await BR.crearRecepcionesEnLote(lote); await BR.cargarBodegas(true);
  rec = { id: lote[0].id, ...await ver('Bodegas', lote[0].id) };
}
const cons = (o) => BR.ejecutarConsolidacion(rec, o || {});
/* otra persona archiva mientras esta pantalla sigue con el catálogo de antes */
const archivarEnOtraSesion = () => F.updateDoc(F.doc(db, 'Bodegas', rec.id), { isActive: false, archivada: true });
const ARCH = /La bodega Recepción · Central está archivada: elige Central\.$/;
const pruebas = []; const t = (n, f) => pruebas.push([n, f]);

// ---------------- 1. ID MP compartido ----------------
const FIS = { name: 'SUERO FISIOLOGICO 500', codigoMP: '2239999', codigoSAR: 'SAR-000001' }, GLU = { name: 'SUERO GLUCOSADO 500', codigoMP: '2239999', codigoSAR: 'SAR-000002' };
t('3a consolidar: mismo ID MP y otro producto no se mezclan', async () => {
  await base(); await ins('fis', CEN, 100, FIS); await ins('glu', rec.name, 40, GLU); await cons();
  assert.strictEqual(await q('fis'), 100); assert.strictEqual(await q('tras_suero-glucosado-500__central'), 40);
});
t('3a traspaso (una línea y lista de bodega): mismo ID MP y otro producto no se mezclan', async () => {
  await base(); await ins('fis', CEN, 100, FIS); await ins('glu', 'CAM', 40, GLU);
  await T.moverUno('glu', 'CAM', CEN, [{ clave: L1, qty: 5 }], 'x');
  await T.moverVarios([1, 2, 3, 4].map(() => ({ id: 'glu', desde: 'CAM', hasta: CEN, sel: [{ clave: L1, qty: 1 }], nota: 'x' })));
  assert.strictEqual(await q('fis'), 100); assert.strictEqual(await q('tras_suero-glucosado-500__central'), 9);
});
t('3a mismo ID MP y nombre parecido sí es el mismo; otra talla o medida nunca; sin buscar-ficha solo SAR o nombre', async () => {
  const f = (id, d) => ({ id, data: { quantity: 1, ...d } });
  const lista = [f('a', { name: 'GUANTE NITRILO TALLA M', codigoMP: '1234567' })];
  assert.strictEqual(BR.elegirFichaDestino({ name: 'GUANTES NITRILO TALLA M', codigoMP: '1234567' }, lista).id, 'a');
  assert.strictEqual(BR.elegirFichaDestino({ name: 'GUANTE NITRILO TALLA L', codigoMP: '1234567' }, lista), null);
  assert.strictEqual(BR.elegirFichaDestino({ name: 'GUANTE NITRILO TALLA L', codigoMP: '1234567', codigoSAR: 'SAR-000009' }, [f('a', { name: 'GUANTE NITRILO TALLA M', codigoSAR: 'SAR-000009' })]), null);
  window.SAR_BuscarFicha = undefined;
  try {
    assert.strictEqual(BR.elegirFichaDestino({ name: 'GUANTES NITRILO TALLA M', codigoMP: '1234567' }, lista), null);
    assert.strictEqual(BR.elegirFichaDestino({ name: 'Guante  nitrilo talla M' }, lista).id, 'a');
  } finally { window.SAR_BuscarFicha = BF; }
});

// ---------------- 2. la principal adeuda ----------------
const DEUDA = /«GASA» adeuda 50 u\. en Central\. Rectifica lo adeudado de GASA en Central \(Auditoría → Contable o Salud del inventario\) y vuelve a consolidar\./;
t('2a la principal adeuda: el plan bloquea con producto, cuánto y qué hacer; nada se mueve', async () => {
  await base(); await ins('p', CEN, 0, { sobregiro: 50 }); await ins('r', rec.name, 30);
  const plan = await BR.planificarConsolidacion(rec); assert.strictEqual(plan.bloqueado, true); assert.match(plan.bloqueos.deudaDestino[0].mensaje, DEUDA);
  await assert.rejects(cons(), (e) => e.code === 'sar/consolidacion-bloqueada' && DEUDA.test(e.message));
  assert.deepStrictEqual([await q('p'), await q('r')], [0, 30]);
});
t('2a la deuda aparece durante la consolidación: la transacción la rechaza', async () => {
  await base(); await ins('a', rec.name, 1, { name: 'AAA' }); await ins('p', CEN, 5); await ins('r', rec.name, 30);
  const r = await cons({ onProgreso: (n) => { if (n === 1) cambia('p', { sobregiro: 50 }); } });
  assert.strictEqual(r.fallos[0].code, 'sar/consolidacion-bloqueada'); assert.match(r.fallos[0].error, DEUDA); assert.strictEqual(r.listaParaArchivar, false);
  assert.deepStrictEqual([await q('p'), await q('r')], [5, 30]);
});

t('2a parcial: lo adeudado se queda en la recepción con sus bultos y el resto sí pasa', async () => {
  await base(); await ins('p', CEN, 0, { sobregiro: 50 }); await ins('r', rec.name, 30); await ins('a', rec.name, 8, { name: 'AAA' }); await bulto('B-R', 'r');
  const plan = await BR.planificarConsolidacion(rec);
  assert.strictEqual(plan.bloqueado, false); assert.deepStrictEqual([plan.totalSkus, plan.totalUnidades, plan.totalBultos, plan.omitidos.length], [1, 8, 0, 1]);
  const r = await cons({ plan }); assert.strictEqual(r.fallos.length, 0); assert.strictEqual(r.listaParaArchivar, false);
  assert.deepStrictEqual([await q('p'), await q('r'), await q('a')], [0, 30, 0]);
  assert.strictEqual((await ver('Contadores', 'bulto-B-R')).bodegaActual, rec.name);
  await assert.rejects(BR.archivarBodegaRecepcion(rec, {}));
});
t('N2 mismo código SAR con la unidad escrita distinta es el mismo producto; otra talla u otros números, no', async () => {
  const f = (name) => [{ id: 'a', data: { name, quantity: 1, codigoSAR: 'SAR-000009' } }], el = (a, b) => (BR.elegirFichaDestino({ name: a, codigoSAR: 'SAR-000009' }, f(b)) || {}).id;
  assert.strictEqual(el('SUERO 500 ML', 'SUERO 500 CC'), 'a'); assert.strictEqual(el('GASA 10X10', 'GASA 10X10 CM'), 'a');
  assert.strictEqual(el('SUERO 500 ML', 'SUERO 250 ML'), undefined); assert.strictEqual(el('GUANTE TALLA M', 'GUANTE TALLA L'), undefined);
});
t('N1 una etiqueta ya entregada no cuenta como bulto activo; N4 una bodega activa nueva no se confunde con la archivada del mismo nombre', async () => {
  assert.strictEqual(BR.esBultoActivoEnBodega({ tipo: 'bulto', estado: 'ENTREGADA', bodegaActual: 'Central' }, 'Central'), false);
  assert.strictEqual(BR.esBultoActivoEnBodega({ tipo: 'bulto', estado: 'ACTIVO', bodegaActual: 'Central' }, 'Central'), true);
  await base(); await put('Bodegas', 'vieja', { name: 'Anexo', isActive: false, archivada: true }); await BR.cargarBodegas(true); await put('Bodegas', 'nueva', { name: 'Anexo', isActive: true });
  assert.strictEqual((await BR.exigirBodegaActiva({ nombre: 'Anexo', id: 'nueva' })).id, 'nueva'); assert.strictEqual((await BR.exigirBodegaActiva('Anexo')).id, 'nueva');
});

// ---------------- 3. nada entra a una bodega archivada ----------------
const ingreso = (x) => ING.confirmar({ opId: 'op' + Math.random(), motivo: 'cenabast', origen: 'PROV', documento: 'GD-1', destino: { nombre: rec.name, id: rec.id }, lineas: [{ nombre: 'GASA', modo: 'unidades', cantidad: 20, unidades: 20, lote: 'L9', vence: '01/2029' }], ...x }, { f: F, db, rol: 'superadmin', user: 'qa' });
t('6b ingreso sin OC a una recepción archivada: se rechaza (también si se archiva justo antes de la transacción)', async () => {
  await base(); await archivarEnOtraSesion(); await assert.rejects(ingreso(), (e) => ARCH.test(e.message) && e.code === 'sar/bodega-archivada');
  await base(); const rt = F.runTransaction; F.runTransaction = async (d, fn) => { await archivarEnOtraSesion(); return rt(d, fn); };
  await assert.rejects(ingreso(), ARCH); assert.strictEqual(F.todos('Insumos').length, 0);
});
t('6b traspaso a una recepción archivada: cae solo esa línea', async () => {
  await base(); await ins('p', CEN, 9); await archivarEnOtraSesion();
  const rs = await T.moverVarios([{ id: 'p', desde: CEN, hasta: rec.name, sel: [{ clave: L1, qty: 4 }] }, { id: 'p', desde: CEN, hasta: 'CAM', sel: [{ clave: L1, qty: 2 }] }]);
  assert.match(rs[0].error.message, ARCH); assert.strictEqual(rs[1].ok, true); assert.strictEqual(await q('p'), 7);
  await assert.rejects(T.acreditarDestinoYaDescontado('p', {}, rec.name, { qty: 3 }, 'x', null), ARCH);
});
t('6b recepción de OC con stock a una recepción archivada: se rechaza y la orden no cambia', async () => {
  await base(); await put('Seguimiento_OC', 'oc1', { numeroOC: '1-1-SE26', proveedor: 'P', columnas: [{ key: 'SAR', centro: 'SAR' }], lineas: [{ descripcion: 'GASA', dist: { SAR: 100 }, recibido: {}, ingresado: {}, entregado: {} }], recepciones: [] });
  await archivarEnOtraSesion();
  const oc = { id: 'oc1', ...await ver('Seguimiento_OC', 'oc1') };
  await assert.rejects(SOC.recepcionConStock(oc, { key: 'SAR', incidencias: [], hora: '10:00', fecha: '2026-12-12', ingresaStock: true, central: rec.name, texto: 'x', titulo: 'x', notificar: false, det: [{ i: 0, cantidad: 6, insumoName: 'GASA', lote: 'L1', vence: '2027-06' }], recId: 'REC-1' }), ARCH);
  assert.strictEqual((await ver('Seguimiento_OC', 'oc1')).recepciones.length, 0); assert.strictEqual(F.todos('Insumos').length, 0);
});
const camposReg = (nombre, bodega, idBod, mp) => ({ 'reg-insumo': el(nombre), 'reg-lote': el('LR'), 'reg-sin-lote': el(''), 'reg-vence': el('2027-09-30'), 'reg-sin-vence': el(''), 'reg-tipoInsumo': el('medico'), 'reg-cantidad': el('10'), 'reg-u-interior': el('10'), 'reg-categoria': el('Curacion'), 'reg-proveedor': el('P'), 'reg-bodega': el(bodega, { selectedOptions: [{ dataset: { id: idBod } }] }), 'reg-oc': el(''), 'reg-codigoMP': el(mp), 'reg-tipoCompra': el('S/I'), 'reg-obs': el(''), 'reg-btn-submit': el('') });
t('6b regularización en una recepción archivada: avisa y no guarda', async () => {
  const llenar = () => Object.assign(dom, camposReg('GASA', rec.name, rec.id, ''));
  await base(); llenar(); await Reg._pruebas.recargar(); await Reg._pruebas.guardar();
  assert.strictEqual(F.todos('Insumos').reduce((s, x) => s + x.quantity, 0), 10, 'activa: sí guarda · ' + toasts.join(' | '));
  await base(); llenar(); await archivarEnOtraSesion(); await Reg._pruebas.recargar(); await Reg._pruebas.guardar();
  assert.strictEqual(F.todos('Insumos').length, 0); assert.ok(toasts.some((x) => /está archivada: elige Central/.test(x)), toasts.join(' | '));
  Object.keys(dom).forEach((k) => delete dom[k]);
});
const S = fs.readFileSync(R + 'script.js', 'utf8');
t('6b ingreso manual (script.js) a una recepción archivada: se rechaza', async () => {
  const vars = () => ({ ...F, db, window, document, auth: window.firebaseAuth, localStorage });
  const p = () => ({ data: { providerId: 'P', purchaseType: 'Compra' }, nombreInput: 'GASA', insumoNormalizado: 'gasa', quantity: 10, cleanBatch: 'L1', formattedDate: V, destinoNombre: rec.name, destinoId: rec.id, categoriaSel: 'General', docNombre: 'F-1' });
  const f = () => { const v = vars(); return new Function(...Object.keys(v), 'return (' + extraer(S, 'async function aplicarIngresoProveedor') + ')')(...Object.values(v)); };
  await base(); await f()(p(), 'm1'); assert.strictEqual(F.todos('Insumos')[0].quantity, 10);
  await base(); await archivarEnOtraSesion(); await assert.rejects(f()(p(), 'm2'), ARCH); assert.strictEqual(F.todos('Insumos').length, 0);
});
const devolver = (id, k) => ING.confirmar({ opId: 'dev' + (k || 1), motivo: 'devolucion', origen: '', documento: '', destino: { nombre: CEN, id: 'cen' }, lineas: [{ nombre: 'GASA', modo: 'unidades', cantidad: 20, unidades: 20, lote: 'L1', vence: '01/2029', insumoId: id, prestamoId: 'prestamo-otorgado-X-0' }] }, { f: F, db, rol: 'superadmin', user: 'qa' });
const prestamo = (id) => put('Contadores', 'prestamo-otorgado-X-0', { tipo: 'prestamo-otorgado', estado: 'PENDIENTE', centro: 'CESFAM', insumoId: id, insumoName: 'GASA', lote: 'L1', cantidad: 20, devuelto: 0, acta: 'X', retornos: [] });
t('4b devolución de préstamo de una recepción archivada: entra a la ficha de la principal, y repetirla no suma', async () => {
  await base(); await ins('r', rec.name, 10); await prestamo('r'); await cons(); await BR.archivarBodegaRecepcion(rec);
  await devolver('r'); assert.deepStrictEqual([await q('r'), await q('tras_gasa__central')], [0, 30]);
  const pr = await ver('Contadores', 'prestamo-otorgado-X-0'); assert.strictEqual(pr.estado, 'DEVUELTO'); assert.strictEqual(pr.retornos[0].insumoId, 'tras_gasa__central');
  assert.strictEqual((await devolver('r')).repetido, true); assert.strictEqual(await q('tras_gasa__central'), 30);
});
t('4b sin ficha equivalente en la principal: se rechaza con mensaje claro y nada cambia', async () => {
  await base(); await ins('r', rec.name, 0); await ins('otro', CEN, 5, { name: 'JERINGA' }); await prestamo('r'); await BR.archivarBodegaRecepcion(rec);
  await assert.rejects(devolver('r'), /«GASA» salió de Recepción · Central, que está archivada, y en Central no hay una ficha del mismo producto/);
  assert.strictEqual(await q('r'), 0); assert.strictEqual((await ver('Contadores', 'prestamo-otorgado-X-0')).devuelto, 0);
});
const acta = () => put('Actas_Entrega', 'AE-1', { numero: 'AE-1', estado: 'CONFIRMADA', stockDescontado: true, centro: 'X', bodegaOrigen: rec.name, items: [{ id: 'r', nombre: 'GASA', cantidad: 3, bodega: rec.name, lotes: [{ batch: 'L1', used: 3, expirationDate: V }] }] });
t('4d anular acta de una recepción archivada: vuelve a la ficha de la principal; sin equivalente se rechaza', async () => {
  await base(); await ins('r', rec.name, 10); await acta(); await cons(); await BR.archivarBodegaRecepcion(rec); await AE.anular('AE-1', 'error de prueba', 'qa');
  assert.deepStrictEqual([await q('r'), await q('tras_gasa__central')], [0, 13]);
  const m = F.todos('Historial_Movimientos').find((x) => x.type === 'ANULACION_ACTA'); assert.strictEqual(m.insumoId, 'tras_gasa__central'); assert.strictEqual(m.bodegaDestino, CEN);
  await base(); await ins('r', rec.name, 0); await acta(); await BR.archivarBodegaRecepcion(rec);
  await assert.rejects(AE.anular('AE-1', 'error de prueba', 'qa'), /no hay una ficha del mismo producto/); assert.strictEqual((await ver('Actas_Entrega', 'AE-1')).estado, 'CONFIRMADA');
  await base(); await ins('r', rec.name, 10); await acta(); await AE.anular('AE-1', 'error de prueba', 'qa'); assert.strictEqual(await q('r'), 13, 'activa: vuelve a la misma ficha');
});

// ---------------- 4. bultos ----------------
t('5c los bultos que entran después de abrir la ventana se releen y viajan con su producto', async () => {
  await base(); await ins('p', CEN, 5); await ins('r', rec.name, 10); await bulto('B1', 'r'); const plan = await BR.planificarConsolidacion(rec);
  await ins('r', rec.name, 30); await bulto('B2', 'r'); await ins('n', rec.name, 7, { name: 'NUEVO' }); await put('Contadores', 'bulto-B3', { tipo: 'bulto', folio: 'B3', estado: 'ACTIVO', insumoId: 'n', nombre: 'NUEVO', bodega: rec.name, bodegaActual: rec.name });
  const r = await cons({ plan }); assert.strictEqual(r.bultosReubicados, 2); assert.strictEqual(await q('p'), 35);
  /* un producto que no estaba en lo aprobado no se mueve, ni su bulto */
  assert.strictEqual(await q('n'), 7); assert.strictEqual((await ver('Contadores', 'bulto-B3')).bodegaActual, rec.name); assert.strictEqual(r.listaParaArchivar, false);
});
t('5d si no se pueden leer los bultos, no se consolida ni se archiva', async () => {
  await base(); await ins('r', rec.name, 10); await bulto('B1', 'r'); const g = F.getDocs; F.getDocs = async (x) => { if (x.path === 'Contadores') throw new Error('unavailable'); return g(x); };
  await assert.rejects(BR.planificarConsolidacion(rec), /No se pudieron leer los bultos/); await assert.rejects(cons(), /No se pudieron leer los bultos/); await assert.rejects(BR.archivarBodegaRecepcion(rec)); F.getDocs = g;
  assert.strictEqual(await q('r'), 10); assert.strictEqual((await ver('Bodegas', rec.id)).archivada, false);
});
t('5c archivar exige 0 bultos y 0 stock; un ingreso confirmado justo antes la reabre', async () => {
  await base(); await ins('r', rec.name, 0); await bulto('B1', 'r'); await assert.rejects(BR.archivarBodegaRecepcion(rec), /todavía tiene 1 bulto/);
  await base(); await ins('r', rec.name, 0); const u = F.updateDoc; let una = false;
  F.updateDoc = async (r, x) => { if (!una) { una = true; await ins('r', rec.name, 8); } return u(r, x); };
  await assert.rejects(BR.archivarBodegaRecepcion(rec), /todavía mantiene stock \(8 u\.\)/); assert.strictEqual((await ver('Bodegas', rec.id)).archivada, false);
});

// ---------------- 5 a 8 ----------------
t('4a las asignaciones a ubicaciones de la recepción quedan en 0', async () => {
  await base(); await ins('r', rec.name, 10); await put('Asignaciones_Ubicacion', 'as1', { bodegaId: rec.id, codigo: 'R-A1', insumoId: 'r', lote: 'L1', cantidad: 10 }); await cons();
  assert.strictEqual((await ver('Asignaciones_Ubicacion', 'as1')).cantidad, 0); assert.strictEqual(F.todos('Historial_Movimientos')[0].ubicacionOrigen, 'R-A1');
});
t('1a/1b espacio final en la bodega, en sus fichas o en ambas: consolida en la ficha existente', async () => {
  for (const [bod, ficha] of [['Bodega Transitoria ', 'Bodega Transitoria'], ['Bodega Transitoria ', 'Bodega Transitoria ']]) {
    await base(bod); await ins('p', ficha, 5); await ins('r', rec.name, 10); await cons();
    assert.strictEqual(await q('p'), 15); assert.strictEqual(F.todos('Insumos').length, 2);
  }
});
/* manejador real de «Eliminar bodega» de script.js; responde «sí» a todo */
async function eliminarBodega(id, nombre) {
  const src = extraer(S.slice(S.indexOf("btnDeleteBodega.addEventListener('click', ")), 'async () =>'), r = { hechos: [], avisos: [], consolidar: null };
  const v = { ...F, db, window: { firebaseFirestore: F, SAR_BodegaRecepcion: { ...BR, abrirModalConsolidar: (b) => { r.consolidar = b.name; } } }, document: { getElementById: () => ({ dataset: { currentBodegaId: id, currentBodegaName: nombre }, classList: { remove() {} } }) }, confirm: () => true, showToast: (a, m) => r.avisos.push(m), deleteDoc: () => r.hechos.push('borrar'), updateDoc: () => r.hechos.push('archivar') };
  await new Function(...Object.keys(v), 'return (' + src + ')')(...Object.values(v))(); return r;
}
t('1c traspasos y eliminar bodega ven los productos aunque la bodega tenga espacio final, sin duplicar', async () => {
  await base('Bodega Transitoria '); await ins('p', 'Bodega Transitoria', 5); await ins('p2', 'Bodega Transitoria ', 3, { name: 'OTRO' });
  assert.deepStrictEqual((await T.fichasConStock('Bodega Transitoria ')).map((x) => x.id).sort(), ['p', 'p2']); assert.deepStrictEqual((await T.fichasConStock('Bodega Transitoria')).map((x) => x.id), ['p']);
  const r = await eliminarBodega('cen', 'Bodega Transitoria '); assert.match(r.avisos[0], /todavía tiene 8 u\. de stock \(2 producto\(s\)\)/); assert.deepStrictEqual(r.hechos, []);
});
t('3b/3c/3d nombre con tilde, cuarentena y repetidas: la que no adeuda y con más stock', async () => {
  await base(); await ins('p', CEN, 5, { name: 'APOSITO' }); await ins('r', rec.name, 10, { name: ' Apósito ' }); await cons(); assert.strictEqual(await q('p'), 15);
  await base(); await ins('p', CEN, 5, { status: 'CUARENTENA' }); await ins('r', rec.name, 10); await cons(); assert.deepStrictEqual([await q('p'), await q('tras_gasa__central')], [5, 10]);
  await base(); await ins('a_', CEN, 0, { sobregiro: 20 }); await ins('b_', CEN, 3); await ins('z_', CEN, 500); await ins('r', rec.name, 10); await cons(); assert.deepStrictEqual([await q('a_'), await q('b_'), await q('z_')], [0, 3, 510]);
});
t('3f el destino entra en cuarentena o se une durante la consolidación: no recibe, y al repetir va a la correcta', async () => {
  for (const x of [{ status: 'CUARENTENA' }, { fusionadoEn: 'C', estado: 'FUSIONADO' }]) {
    await base(); await ins('a', rec.name, 1, { name: 'AAA' }); await ins('p', CEN, 5); await ins('C', CEN, 7, { name: 'GASA C' }); await ins('r', rec.name, 10);
    const r = await cons({ onProgreso: (n) => { if (n === 1) cambia('p', x); } });
    assert.strictEqual(r.fallos[0].code, 'sar/destino-cambio'); assert.deepStrictEqual([await q('p'), await q('r')], [5, 10]);
    const r2 = await cons(); assert.strictEqual(r2.unidades, 10); assert.strictEqual(await q('p'), 5);
  }
});
t('3e cadena de fusiones: llega a la ficha vigente; una cadena circular no se cuelga', async () => {
  await base(); await ins('tras_gasa__central', CEN, 0, { fusionadoEn: 'B', estado: 'FUSIONADO' }); await ins('B', CEN, 0, { name: 'GASA B', fusionadoEn: 'C', estado: 'FUSIONADO' }); await ins('C', CEN, 7, { name: 'GASA C' }); await ins('r', rec.name, 10);
  assert.strictEqual((await cons()).fallos.length, 0); assert.strictEqual(await q('C'), 17);
  await base(); await ins('tras_gasa__central', CEN, 0, { fusionadoEn: 'B' }); await ins('B', CEN, 0, { name: 'B', fusionadoEn: 'tras_gasa__central' }); await ins('r', rec.name, 10);
  await cons(); assert.strictEqual(await q('tras_gasa__central_2'), 10);
});

// ---------------- 9 y 10 ----------------
t('5e más de 1.000 fichas: se consolidan todas; sin poder paginar no se archiva', async () => {
  await base(); for (let i = 0; i < 1001; i++) db.__store.set('Insumos/r' + String(i).padStart(5, '0'), { data: { name: 'P' + i, location: rec.name, quantity: 1, batches: [{ batch: 'L', quantity: 1, expirationDate: '' }] }, v: 1 });
  const r = await cons(); assert.strictEqual(r.movidos, 1001); assert.strictEqual(r.listaParaArchivar, true);
  const sa = F.startAfter; F.startAfter = undefined; await assert.rejects(BR.archivarBodegaRecepcion(rec), /no se alcanzaron a leer todos/); F.startAfter = sa;
  await BR.archivarBodegaRecepcion(rec);
});
t('6c crear en lote con la recepción archivada: se ofrece Reactivar y activa la misma', async () => {
  await base(); await BR.archivarBodegaRecepcion(rec); const [p] = BR.planificarRecepcionesEnLote(F.todos('Bodegas'));
  assert.deepStrictEqual([p.existe, p.reactivar, p.sugerida], [false, true, false]);
  const r = await BR.crearRecepcionesEnLote([p]); assert.deepStrictEqual([r.creadas.length, r.reactivadas.length, r.omitidas.length], [0, 1, 0]);
  const b = await ver('Bodegas', rec.id); assert.deepStrictEqual([b.archivada, b.isActive], [false, true]); assert.strictEqual(F.todos('Bodegas').length, 2); assert.strictEqual(BR.recepcionDe(CEN).id, rec.id);
});
t('6d con una homónima archivada de la principal, usa la activa', async () => {
  await base(); await put('Bodegas', 'zzz', { name: CEN, isActive: false, archivada: true }); await put('Bodegas', 'aaa', { name: CEN, isActive: false, archivada: true }); await ins('r', rec.name, 3);
  assert.strictEqual((await BR.planificarConsolidacion(rec)).destino.id, 'cen'); assert.strictEqual((await cons()).unidades, 3);
});

// ---------------- pendientes de la primera entrega ----------------
t('SAR: solo se hereda con el mismo ID MP y nombre igual o parecido (función común)', async () => {
  const l = [{ id: 'f', ...FIS }, { id: 'g', name: 'GUANTE NITRILO TALLA M', codigoMP: '1234567', codigoSAR: 'SAR-000007' }];
  assert.strictEqual(BF.heredarSAR(l, { nombre: GLU.name, codigoMP: GLU.codigoMP }), ''); assert.strictEqual(BF.heredarSAR(l, { nombre: 'Suero fisiológico 500', codigoMP: '' }), 'SAR-000001');
  assert.strictEqual(BF.heredarSAR(l, { nombre: 'GUANTES NITRILO TALLA M', codigoMP: '1234567' }), 'SAR-000007'); assert.strictEqual(BF.heredarSAR(l, { nombre: 'GUANTE NITRILO TALLA L', codigoMP: '1234567' }), '');
});
t('SAR: el glucosado no toma el del fisiológico al ingresar sin OC, regularizar ni recibir una OC; el fisiológico sí', async () => {
  const preparar = async () => { await base(); await ins('fis', 'CAM', 100, FIS); }, en = (n) => F.todos('Insumos').find((x) => x.name === n && x.location === CEN), sar = (n) => { const x = en(n); assert.ok(x, 'entró ' + n + ' · ' + toasts.join(' | ')); return x.codigoSAR || ''; };
  for (const [nombre, esperado] of [[GLU.name, ''], [FIS.name, FIS.codigoSAR]]) {
    await preparar(); await ingreso({ destino: { nombre: CEN, id: 'cen' }, lineas: [{ nombre, codigoMP: '2239999', modo: 'unidades', cantidad: 5, unidades: 5, lote: 'L9', vence: '01/2029' }] }); assert.strictEqual(sar(nombre), esperado, 'ingreso ' + nombre);
    await preparar(); Object.assign(dom, camposReg(nombre, CEN, 'cen', '2239999')); await Reg._pruebas.recargar(); await Reg._pruebas.guardar(); Object.keys(dom).forEach((k) => delete dom[k]); assert.strictEqual(sar(nombre), esperado, 'regularización ' + nombre);
    await preparar(); await put('Seguimiento_OC', 'oc1', { numeroOC: '1-1-SE26', proveedor: 'P', columnas: [{ key: 'SAR', centro: 'SAR' }], lineas: [{ descripcion: nombre, codigoMP: '2239999', dist: { SAR: 100 }, recibido: {}, ingresado: {}, entregado: {} }], recepciones: [] });
    await SOC.recepcionConStock({ id: 'oc1', ...await ver('Seguimiento_OC', 'oc1') }, { key: 'SAR', incidencias: [], hora: '10:00', fecha: '2026-12-12', ingresaStock: true, central: CEN, texto: 'x', titulo: 'x', notificar: false, det: [{ i: 0, cantidad: 6, insumoName: nombre, lote: 'L1', vence: '2027-06' }], recId: 'REC-1' }); assert.strictEqual(sar(nombre), esperado, 'OC ' + nombre);
  }
});
t('carga masiva de Excel: nada entra a una bodega archivada, ni por la elegida ni por la columna ubicación', async () => {
  const cargar = async (bod, filas) => {
    const malas = [], v = { ...F, db, window: { ...window, loadFirstPage() {}, SAR_BodegaRecepcion: BR, SAR_Cola: null, fefoCompare: window.fefoCompare }, auth: window.firebaseAuth, confirm: () => true, console: { error() {}, warn() {} }, showToast: window.showToast, downloadErrorReportCSV: (x) => malas.push(...x) };
    await new Function(...Object.keys(v), 'return (' + extraer(S, 'async function executeFirestoreMassiveImport') + ')')(...Object.values(v))(filas, bod); return malas;
  };
  const fila = (n, u) => ({ descripcion: n, cantidad: 5, lote: 'L1', vencimiento: V, ...(u ? { ubicacion: u } : {}) });
  await base(); await cargar(rec.name, [fila('GASA')]); assert.strictEqual(F.todos('Insumos')[0].quantity, 5);
  await base(); await archivarEnOtraSesion(); await cargar(rec.name, [fila('GASA')]); assert.strictEqual(F.todos('Insumos').length, 0); assert.strictEqual(F.todos('Historial_Movimientos').length, 0); assert.ok(toasts.some((x) => ARCH.test(x)));
  const malas = await cargar('', [fila('GASA', rec.name), fila('JERINGA', CEN)]); assert.match(malas[0].Motivo_Error, ARCH); assert.deepStrictEqual(F.todos('Insumos').map((x) => x.name), ['JERINGA']);
});
t('eliminar bodega: con stock, reservas, deuda o bultos no se elimina ni archiva; la de recepción va a Consolidar', async () => {
  for (const [x, re] of [[{ quantity: 4 }, /4 u\. de stock/], [{ reservado: 3 }, /3 u\. reservadas/], [{ sobregiro: 6 }, /6 u\. adeudadas/]]) {
    await base(); await ins('p', CEN, 0, x); const r = await eliminarBodega('cen', CEN); assert.match(r.avisos[0], re); assert.deepStrictEqual([r.hechos, r.consolidar], [[], null]);
  }
  await base(); await bulto('B1', 'r'); const r = await eliminarBodega(rec.id, rec.name); assert.match(r.avisos[0], /1 bulto\(s\) con etiqueta activa\. Usa «Consolidar» para llevar todo a Central/); assert.deepStrictEqual([r.hechos, r.consolidar], [[], rec.name]);
  await base(); const g = F.getDocs; F.getDocs = async (y) => { if (y.path === 'Contadores') throw new Error('unavailable'); return g(y); }; assert.deepStrictEqual((await eliminarBodega('cen', CEN)).hechos, []); F.getDocs = g;
  assert.deepStrictEqual((await eliminarBodega('cen', CEN)).hechos, ['borrar'], 'vacía: sí se elimina');
});
t('traspasos: la ficha unida sigue la cadena completa (una línea y lista de bodega)', async () => {
  for (const n of [1, 4]) {
    await base(); await ins('o', 'CAM', 40); await ins('tras_gasa__central', CEN, 0, { fusionadoEn: 'B', estado: 'FUSIONADO' }); await ins('B', CEN, 0, { name: 'GASA B', fusionadoEn: 'C', estado: 'FUSIONADO' }); await ins('C', CEN, 7, { name: 'GASA C' });
    const rs = await T.moverVarios(Array.from({ length: n }, () => ({ id: 'o', desde: 'CAM', hasta: CEN, sel: [{ clave: L1, qty: 2 }], nota: 'x' })));
    assert.ok(rs.every((r) => r.ok && r.destinoId === 'C'), JSON.stringify(rs)); assert.strictEqual(await q('C'), 7 + 2 * n);
  }
});

(async () => {
  let ok = 0, mal = 0; const solo = process.argv[2];
  for (const [n, f] of pruebas.filter(([n]) => !solo || n.includes(solo))) { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('MAL  ' + n + '\n     ' + String(e && e.stack).split('\n').slice(0, 6).join('\n     ')); } }
  console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
})();
