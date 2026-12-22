/* Confirmaciones en lote (DECISIONES 4.359). Uso: node tests/confirmar-lote.js
   moverVarios/salidaVarios: 25 líneas = 2 transacciones; mismo resultado que línea por línea (stock, lotes, historial, marcas);
   reintento idempotente; una línea que no pasa no frena a las demás; si el lote 2 entero falla, el lote 1 queda aplicado y cada
   línea dice qué pasó; corte de red tras confirmar → «ya hecho»; misma ficha dos veces en el lote; asignación baja en la misma tx. */
'use strict';
const assert = require('assert'), path = require('path');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: {} } };
window.firebaseAuth = { currentUser: { email: 'ba@sar.cl', uid: 'u1' } }; window.addEventListener = () => {}; window.showToast = () => {};
const alm = {}; globalThis.localStorage = { getItem: (k) => alm[k] ?? null, setItem: (k, v) => { alm[k] = String(v); }, removeItem: (k) => { delete alm[k]; } };
let F = crear(); window.firebaseFirestore = F; window.firebaseDb = F.db;
require(R + 'movimientos.js'); require(R + 'correlativos.js'); require(R + 'precintos-inventario.js'); require(R + 'bultos.js'); require(R + 'ubicaciones.js'); require(R + 'ubicar.js'); require(R + 'traspaso-bodegas.js');
const T = window.SAR_Traspaso, Z = 'Sala Uso', BC = 'Bodega Central';
let txs = 0;
function nuevo() { F = crear(); const rt = F.runTransaction; F.runTransaction = (d, fn, o) => { txs++; return rt(d, fn, o); }; window.firebaseFirestore = F; window.firebaseDb = F.db; txs = 0; return F; }
const pid = (i) => 'p' + String(i).padStart(2, '0');
async function sembrar(n) {
  const { doc, setDoc } = F, db = F.db; const lineas = [];
  await setDoc(doc(db, 'Bodegas', 'b-z'), { name: Z, type: 'uso' });
  for (let i = 0; i < n; i++) {
    await setDoc(doc(db, 'Insumos', pid(i)), { name: 'PROD ' + i, location: i % 5 === 0 ? Z : BC, quantity: 30, criticalLimit: 5, ...(i === 3 ? { status: 'CUARENTENA' } : {}), batches: [{ batch: 'A' + i, quantity: 10, expirationDate: '2027-01-31' }, { batch: 'B' + i, quantity: 20, expirationDate: '2028-01-31' }] });
    if (i % 5 === 0) await setDoc(doc(db, 'Asignaciones_Ubicacion', 'as' + i), { bodegaId: 'b-z', codigo: 'E-1', ruta: 'E-1', insumoId: pid(i), insumoName: 'PROD ' + i, lote: 'A' + i, vence: '2027-01-31', cantidad: 6, modelo: 'insumo-lote' });
    lineas.push({ nombre: 'PROD ' + i });
  }
  await setDoc(doc(db, 'Solicitudes_Insumos', 'S1'), { numero: 'S1', servicio: 'Urgencia', lineas });
}
const lin = (i, q, extra) => ({ id: pid(i), desde: i % 5 === 0 ? Z : BC, hasta: 'Pabellón', sel: [{ clave: 'A' + i + '|2027-01-31', qty: q }], nota: 'S1', marca: { numero: 'S1', i, grupo: 'g' + i, nombre: 'PROD ' + i, campos: ['movidos', 'recibidos'], folio: 'TRA-2026-00001', ...(extra || {}) } });
const ver = (c, id) => { const e = F.db.__store.get(c + '/' + id); return e ? e.data : null; };
const hist = () => F.todos('Historial_Movimientos');
const casos = [];
const t = (n, fn) => casos.push([n, fn]);

t('25 líneas → 2 transacciones; cuarentena y stock insuficiente fallan solas; barra real k de N', async () => {
  nuevo(); await sembrar(25); txs = 0; const pasos = [];
  const ls = Array.from({ length: 25 }, (_, i) => lin(i, i === 22 ? 99 : 2));
  const rs = await T.moverVarios(ls, { alPaso: (k, n) => pasos.push(k + '/' + n) });
  assert.strictEqual(txs, 2, 'una transacción por lote de 20');
  assert.strictEqual(rs.filter(r => r.ok).length, 23);
  assert.match(rs[3].error.message, /CUARENTENA/); assert.match(rs[22].error.message, /Stock insuficiente/); assert.strictEqual(rs[22].lote, 2);
  assert.deepStrictEqual([pasos[0], pasos[pasos.length - 1]], ['0/25', '25/25']);
  assert.strictEqual(ver('Insumos', pid(1)).quantity, 28); assert.strictEqual(ver('Insumos', pid(22)).quantity, 30);
  assert.strictEqual(hist().length, 23); assert.ok(hist().every(h => h.type === 'traspaso' && h.document === 'TRA-2026-00001'));
  assert.strictEqual(ver('Asignaciones_Ubicacion', 'as5').cantidad, 4, '4.355: la asignación baja en la misma tx');
  const s = ver('Solicitudes_Insumos', 'S1'); assert.deepStrictEqual(s.lineas[1].movidos, ['g1']); assert.deepStrictEqual(s.lineas[1].recibidos, ['g1']); assert.ok(!s.lineas[3].movidos);
  // reintento: nada se mueve dos veces
  const antes = JSON.stringify(F.todos('Insumos')); const r2 = await T.moverVarios(ls);
  assert.ok(r2.every((r, i) => (i === 3 || i === 22) ? !r.ok && !r.error.ya : !r.ok && r.error.ya)); assert.strictEqual(JSON.stringify(F.todos('Insumos')), antes); assert.strictEqual(hist().length, 23);
});

t('mismo resultado que línea por línea (misma ficha dos veces, dos líneas al mismo destino, ficha nueva en destino)', async () => {
  const ls = [lin(1, 2), { ...lin(1, 3), sel: [{ clave: 'B1|2028-01-31', qty: 3 }], marca: { ...lin(1, 3).marca, grupo: 'g1b' } }, lin(2, 4), { ...lin(6, 1), hasta: 'Pabellón' }, lin(10, 5, { transito: true })];
  nuevo(); await sembrar(12); await T.moverVarios(ls); const lote = { ins: F.todos('Insumos'), h: hist().map(h => { const x = { ...h }; delete x.id; delete x.date; delete x.fecha; return JSON.stringify(x); }).sort(), s: ver('Solicitudes_Insumos', 'S1').lineas };
  nuevo(); await sembrar(12); for (const l of ls) await T.moverUno(l.id, l.desde, l.hasta, l.sel, l.nota, l.marca); const serie = { ins: F.todos('Insumos'), h: hist().map(h => { const x = { ...h }; delete x.id; delete x.date; delete x.fecha; return JSON.stringify(x); }).sort(), s: ver('Solicitudes_Insumos', 'S1').lineas };
  lote.ins.forEach(x => delete x.updatedAt); serie.ins.forEach(x => delete x.updatedAt);
  assert.deepStrictEqual(lote, serie);
  assert.strictEqual(ver('Insumos', pid(1)).quantity, 25);
});

t('el lote 2 entero falla: el lote 1 queda aplicado y cada línea dice qué pasó', async () => {
  nuevo(); await sembrar(25); const M = window.SAR_Mov, reg = M.registrar;
  M.registrar = (tx, m, c) => { if (m.insumoId === pid(21)) throw new Error('falla simulada'); return reg(tx, m, c); };
  try {
    const rs = await T.moverVarios(Array.from({ length: 25 }, (_, i) => lin(i, 1)));
    assert.ok(rs.slice(0, 20).every((r, i) => i === 3 ? !r.ok : r.ok && r.lote === 1), 'lote 1 aplicado');
    assert.ok(rs.slice(20).every(r => !r.ok && r.loteCompleto && r.lote === 2 && /falla simulada/.test(r.error.message)), 'lote 2 informado línea por línea');
    assert.strictEqual(ver('Insumos', pid(20)).quantity, 30); assert.strictEqual(ver('Insumos', pid(19)).quantity, 29);
    assert.ok(!ver('Solicitudes_Insumos', 'S1').lineas[20].movidos);
  } finally { M.registrar = reg; }
  const r3 = await T.moverVarios(Array.from({ length: 25 }, (_, i) => lin(i, 1)));   // reintento: solo lo que faltaba
  assert.strictEqual(r3.filter(r => r.ok).length, 5); assert.strictEqual(ver('Insumos', pid(19)).quantity, 29); assert.strictEqual(ver('Insumos', pid(20)).quantity, 29);
});

t('corte de red tras confirmar (cola con idMov): «ya hecho», sin duplicar', async () => {
  nuevo(); await sembrar(4); F.db.cortarRespuesta = true;
  const ls = [1, 2].map(i => ({ id: pid(i), desde: BC, hasta: Z, sel: [{ clave: 'A' + i + '|2027-01-31', qty: 2 }], nota: '', marca: { idMov: 'tr-' + i } }));
  const rs = await T.moverVarios(ls); assert.ok(rs.every(r => r.ok && r.yaHecho));
  await assert.rejects(T.moverUno(ls[0].id, BC, Z, ls[0].sel, '', ls[0].marca), /Ya estaba hecho/);
  assert.strictEqual(ver('Insumos', pid(1)).quantity, 28);
});

t('salidaVarios: salida por lote con marca; salidaUno sigue igual', async () => {
  nuevo(); await sembrar(6);
  const rs = await T.salidaVarios([1, 2, 3].map(i => ({ id: pid(i), desde: BC, sel: [{ clave: 'A' + i + '|2027-01-31', qty: 4 }], nota: 'entregado', marca: { numero: 'S1', i, grupo: 'g' + i, campo: 'movidos', nombre: 'PROD ' + i } })));
  assert.deepStrictEqual(rs.map(r => r.ok), [true, true, false]); assert.strictEqual(txs, 1);
  const h = hist().find(x => x.insumoId === pid(1)); assert.strictEqual(h.type, 'SALIDA_SOLICITUD'); assert.match(h.bodegaDestino, /^SERVICIO:/);
  await assert.rejects(T.salidaUno(pid(1), BC, [{ clave: 'A1|2027-01-31', qty: 4 }], 'x', { numero: 'S1', i: 1, grupo: 'g1', campo: 'movidos', nombre: 'PROD 1' }), /Ya estaba hecho/);
  assert.strictEqual(ver('Insumos', pid(1)).quantity, 26);
});

/* El ID MP es compartido (glucosado / fisiológico): por sí solo ya no junta dos productos de nombre distinto (auditoría de recepciones). */
t('B.A.: dos fichas de nombre distinto y mismo ID MP a un destino sin ficha → cada producto en su ficha (en un lote o en varios)', async () => {
  nuevo(); await sembrar(3); await F.updateDoc(F.doc(F.db, 'Insumos', pid(2)), { name: 'PROD 1 ESTERIL', codigoMP: 'MP1' }); await F.updateDoc(F.doc(F.db, 'Insumos', pid(1)), { codigoMP: 'MP1' });
  const mk = (i, q) => ({ id: pid(i), desde: BC, hasta: 'Pabellón', sel: [{ clave: 'A' + i + '|2027-01-31', qty: q }], nota: 'n', marca: { folio: 'TRA-X' } });
  const rs = await T.moverVarios([mk(1, 2), mk(2, 3)]); assert.ok(rs.every(r => r.ok)); assert.notStrictEqual(rs[0].destinoId, rs[1].destinoId);
  const dos = [['tras_prod-1-esteril__pabellon', 3], ['tras_prod-1__pabellon', 2]], quedan = () => F.todos('Insumos').filter(x => x.id.startsWith('tras')).map(x => [x.id, x.quantity]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  assert.deepStrictEqual(quedan(), dos);
  // también entre lotes distintos (tam 1)
  nuevo(); await sembrar(3); await F.updateDoc(F.doc(F.db, 'Insumos', pid(2)), { name: 'PROD 1 ESTERIL', codigoMP: 'MP1' }); await F.updateDoc(F.doc(F.db, 'Insumos', pid(1)), { codigoMP: 'MP1' });
  await T.moverVarios([mk(1, 2), mk(2, 3)], { tam: 1 }); assert.deepStrictEqual(quedan(), dos);
});

t('B.A.: dos interiores de la misma caja grande en dos líneas → la caja grande baja ambas (lotes distintos)', async () => {
  nuevo(); await sembrar(6); const b = (fo, x) => F.setDoc(F.doc(F.db, 'Contadores', 'bulto-' + fo), { folio: fo, insumoId: pid(5), estado: 'ABIERTA', bodega: BC, ...x });
  await b('C', { nivel: 'caja', contenido: 100, hijos: ['C1', 'C2'] }); await b('C1', { nivel: 'interior', padre: 'C', contenido: 50 }); await b('C2', { nivel: 'interior', padre: 'C', contenido: 50 });
  const mb = (lote, g, fo) => ({ id: pid(5), desde: BC, sel: [{ clave: lote + '5|' + (lote === 'A' ? '2027-01-31' : '2028-01-31'), qty: 5 }], nota: 'n', marca: { numero: 'S1', i: 5, grupo: g, nombre: 'PROD 5', campo: 'movidos', cajas: [{ folio: fo, qty: 5 }] } });
  txs = 0; const rs = await T.salidaVarios([mb('A', 'gA', 'C1'), mb('B', 'gB', 'C2')]); assert.ok(rs.every(r => r.ok)); assert.strictEqual(txs, 2);
  assert.deepStrictEqual(['C', 'C1', 'C2'].map(f => ver('Contadores', 'bulto-' + f).contenido), [90, 45, 45]);
});

(async () => {
  let mal = 0;
  for (const [n, fn] of casos) { try { await fn(); console.log('ok  ', n); } catch (e) { mal++; console.log('FALLA', n, '\n', e); } }
  console.log(mal ? `${mal} FALLA(S)` : `${casos.length} pruebas OK`); process.exit(mal ? 1 : 0);
})();
