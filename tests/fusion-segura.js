/* Unión segura de fichas repetidas (fusion-segura.js + unificar-duplicados.js, fases B y C de Leslie). Uso: node tests/fusion-segura.js
   Stock total y lote por lote igual antes/después; las fichas quitadas quedan FUSIONADO con puntero (no se borran); actas EMITIDA,
   solicitudes, cajas y ubicaciones repuntadas en la misma transacción; deshacer restaura exacto; deshacer se niega si hubo
   movimientos o cambios después; bloqueos (en tránsito, otra bodega, demasiadas escrituras). */
'use strict';
const assert = require('assert'), path = require('path');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const F = crear();
globalThis.window = globalThis;
globalThis.document = null;
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = { currentUser: { email: 'leslie@sar.cl', uid: 'u1' } };
window.showToast = () => {};
require(R + 'movimientos.js');
const U = require(R + 'unificar-duplicados.js'), FS = require(R + 'fusion-segura.js');
const { doc, setDoc, getDoc } = F, db = F.db;
const ver = async (col, id) => { const s = await getDoc(doc(db, col, id)); return s.exists() ? s.data() : null; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const COLS = ['Insumos', 'Actas_Entrega', 'Solicitudes_Insumos', 'Contadores', 'Asignaciones_Ubicacion'];
const foto = () => { const o = {}; COLS.forEach(c => { o[c] = F.todos(c).sort((a, b) => a.id.localeCompare(b.id)); }); return JSON.parse(JSON.stringify(o)); };
const lotesPorClave = (l) => { const m = {}; l.forEach(d => (Array.isArray(d.batches) && d.batches.length ? d.batches : (Number(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: d.quantity, expirationDate: d.expirationDate || '' }] : [])).forEach(b => { const k = String(b.batch || 'S/L').toUpperCase() + '|' + (b.expirationDate || ''); m[k] = (m[k] || 0) + Number(b.quantity); })); return m; };
const limpiar = () => { [...F.db.__store.keys()].forEach(k => F.db.__store.delete(k)); };

let n = 0, mal = 0; const pruebas = []; const t = (nombre, f) => pruebas.push([nombre, f]);

async function sembrar() {
  limpiar();
  const B = 'Bodega Central';
  await setDoc(doc(db, 'Insumos', 'A'), { name: 'GASA ESTERIL 10X10', codigoMP: '4639049', location: B, quantity: 5, batches: [{ batch: 'L1', quantity: 5, expirationDate: '2027-01-01' }], nombresAnteriores: ['GASA 10X10'], criticalLimit: 0 });
  await setDoc(doc(db, 'Insumos', 'B'), { name: 'GASA ESTÉRIL 10X10', codigoSAR: 'SAR-0091', location: B, quantity: 20, batches: [{ batch: 'l1', quantity: 10, expirationDate: '2027-01-01' }, { batch: 'L2', quantity: 10, expirationDate: '2027-06-01' }], aliases: ['GASITA'], unidadesPorCaja: 100, sobregiro: 2, sobregiroDetalle: [{ acta: 'AE-9', qty: 2 }], criticalLimit: 15 });
  await setDoc(doc(db, 'Insumos', 'C'), { name: 'GASA ESTERIL 10 X 10', location: B, quantity: 3, provisional: true });
  await setDoc(doc(db, 'Insumos', 'Z'), { name: 'GASA ESTERIL 10X10', location: 'Bodega Transitoria', quantity: 7 });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-1'), { numero: 'AE-1', estado: 'EMITIDA', items: [{ id: 'B', nombre: 'GASA', cantidad: 2 }, { id: 'Q', nombre: 'OTRO', cantidad: 1 }] });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-2'), { numero: 'AE-2', estado: 'ANULADA', items: [{ id: 'C', cantidad: 1 }] });
  await setDoc(doc(db, 'Solicitudes_Insumos', 'S1'), { correlativo: 'SOL-2026-0001', estado: 'ENTREGADA', lineas: [{ insumoId: 'B', seleccion: [{ insumoId: 'C', qty: 1 }] }, { insumoId: 'Q' }] });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000001'), { tipo: 'bulto', insumoId: 'B', folio: 'BUL-2026-000001' });
  await setDoc(doc(db, 'Asignaciones_Ubicacion', 'ub_central__BS-A01__B__l1'), { insumoId: 'B', bodegaId: 'central', codigo: 'BS-A01', lote: 'L1', cantidad: 4 });
  await setDoc(doc(db, 'Asignaciones_Ubicacion', 'ub_central__BS-A01__A__l1'), { insumoId: 'A', bodegaId: 'central', codigo: 'BS-A01', lote: 'L1', cantidad: 2 });
  await setDoc(doc(db, 'Asignaciones_Ubicacion', 'mx_central__BS-A01__B'), { insumoId: 'B', bodegaId: 'central', codigo: 'BS-A01', modelo: 'maximo', maximo: 10 });
  await setDoc(doc(db, 'Historial_Movimientos', 'h1'), { insumoId: 'B', type: 'INGRESO', date: '2026-01-01T00:00:00.000Z' });
}
const grupoDe = async (ids) => Promise.all(ids.map(async id => ({ id, data: await ver('Insumos', id) })));

t('sugerir: prefiere el ID de Mercado Público aunque tenga poco stock; la persona puede elegir otra', async () => {
  await sembrar(); const g = await grupoDe(['A', 'B', 'C']);
  const s = U.sugerir(g); assert.strictEqual(s.id, 'A'); assert.match(s.razon, /Mercado Público/);
  const r = U.fusionar(g, 'B'); assert.strictEqual(r.id, 'B'); assert.deepStrictEqual(r.quitar.sort(), ['A', 'C']);
  assert.strictEqual(r.patch.codigoMP, '4639049', 'B hereda el ID MP de A');
});
t('fusionar: la que queda hereda códigos, nombres anteriores, alias y unidades por caja que le falten', async () => {
  await sembrar(); const r = U.fusionar(await grupoDe(['A', 'B', 'C']), 'A');
  assert.strictEqual(r.patch.codigoSAR, 'SAR-0091'); assert.strictEqual(r.patch.unidadesPorCaja, 100); assert.strictEqual(r.patch.criticalLimit, 15);
  assert.ok(!('codigoMP' in r.patch), 'no pisa su propio ID MP');
  assert.deepStrictEqual(r.patch.nombresAnteriores, ['GASA 10X10', 'GASA ESTERIL 10 X 10'], 'el nombre igual sin tildes no se repite');
  assert.deepStrictEqual(r.patch.aliases, ['GASITA']);
  assert.strictEqual(r.patch.quantity, 28); assert.strictEqual(r.patch.sobregiro, 2);
});
t('unir: stock total y lote por lote iguales; quitadas marcadas FUSIONADO (no borradas); referencias repuntadas en la misma tx', async () => {
  await sembrar();
  const antes = await grupoDe(['A', 'B', 'C']), totalAntes = antes.reduce((s, x) => s + x.data.quantity, 0), lotesAntes = lotesPorClave(antes.map(x => x.data));
  const r = await FS.unir(['A', 'B', 'C'], 'A', 'leslie@sar.cl');
  const a = await ver('Insumos', 'A'), b = await ver('Insumos', 'B'), c = await ver('Insumos', 'C');
  assert.strictEqual(a.quantity, totalAntes); assert.strictEqual(r.quantity, 28);
  assert.deepStrictEqual(lotesPorClave([a, b, c]), lotesAntes, 'lote por lote');
  assert.strictEqual(a.batches.reduce((s, l) => s + l.quantity, 0), a.quantity);
  for (const x of [b, c]) { assert.ok(x, 'no se borró'); assert.strictEqual(x.quantity, 0); assert.deepStrictEqual(x.batches, []); assert.strictEqual(x.estado, 'FUSIONADO'); assert.strictEqual(x.fusionadoEn, 'A'); assert.strictEqual(x.fusionadoPor, 'leslie@sar.cl'); assert.ok(x.fusionadoEnISO); }
  assert.strictEqual(a.codigoSAR, 'SAR-0091'); assert.strictEqual(a.sobregiro, 2);
  assert.strictEqual((await ver('Insumos', 'Z')).quantity, 7, 'otra bodega no se toca');
  assert.deepStrictEqual((await ver('Actas_Entrega', 'AE-1')).items.map(i => i.id), ['A', 'Q']);
  assert.deepStrictEqual((await ver('Actas_Entrega', 'AE-2')).items.map(i => i.id), ['C'], 'acta anulada queda como registro');
  const s1 = await ver('Solicitudes_Insumos', 'S1'); assert.strictEqual(s1.lineas[0].insumoId, 'A'); assert.strictEqual(s1.lineas[0].seleccion[0].insumoId, 'A'); assert.strictEqual(s1.lineas[1].insumoId, 'Q');
  assert.strictEqual((await ver('Contadores', 'bulto-BUL-2026-000001')).insumoId, 'A');
  assert.strictEqual(await ver('Asignaciones_Ubicacion', 'ub_central__BS-A01__B__l1'), null);
  assert.strictEqual((await ver('Asignaciones_Ubicacion', 'ub_central__BS-A01__A__l1')).cantidad, 6, 'misma ubicación y lote: se suma');
  const mx = await ver('Asignaciones_Ubicacion', 'mx_central__BS-A01__A'); assert.ok(mx && mx.modelo === 'maximo' && mx.insumoId === 'A' && mx.maximo === 10);
  const m = await ver('Historial_Movimientos', 'fus-' + r.fusionId); assert.strictEqual(m.type, 'UNIFICACION_STOCK'); assert.strictEqual(m.delta, 0); assert.strictEqual(m.insumoId, 'A'); assert.strictEqual(m.quantity, 23);
  const fu = await ver('Fusiones', r.fusionId); assert.strictEqual(fu.estado, 'ACTIVA'); assert.deepStrictEqual(fu.stockAntes, { A: 5, B: 20, C: 3 });
  assert.ok(fu.docs.find(d => d.c === 'Insumos' && d.id === 'B').antes.quantity === 20, 'foto de antes');
  // lecturas: ficha unida oculta y puntero
  assert.strictEqual(U.detectar(F.todos('Insumos').filter(x => x.location === 'Bodega Central').map(x => ({ id: x.id, data: x }))).length, 0);
  assert.strictEqual((await FS.seguir('C')).id, 'A'); assert.ok(!FS.vigente(c)); assert.ok(FS.vigente(a));
});
t('deshacer: restaura exacto (fichas, actas, solicitudes, cajas y ubicaciones) y deja movimiento con revierteA', async () => {
  await sembrar(); const f0 = foto();
  const r = await FS.unir(['A', 'B', 'C'], 'B', 'leslie@sar.cl');
  assert.strictEqual((await ver('Insumos', 'B')).codigoMP, '4639049');
  await FS.deshacer(r.fusionId, 'leslie@sar.cl');
  assert.deepStrictEqual(foto(), f0);
  assert.strictEqual((await ver('Fusiones', r.fusionId)).estado, 'DESHECHA');
  assert.strictEqual((await ver('Historial_Movimientos', 'fus-' + r.fusionId + '-deshacer')).revierteA, 'fus-' + r.fusionId);
  await assert.rejects(FS.deshacer(r.fusionId), /ya se deshizo/);
});
t('deshacer se niega si la ficha que quedó tuvo movimientos después de la unión', async () => {
  await sembrar(); const r = await FS.unir(['A', 'B'], 'A', 'leslie@sar.cl'); await espera(5);
  await F.runTransaction(db, async (tx) => { window.SAR_Mov.registrar(tx, { type: 'ENTREGA_ACTA', efecto: 'STOCK', insumoId: 'A', insumoName: 'GASA', delta: -1, quantity: 1, bodegaOrigen: 'Bodega Central', bodegaDestino: 'SERVICIO:URGENCIA' }); });
  await assert.rejects(FS.deshacer(r.fusionId), (e) => e.code === 'sar/fusion-con-movimientos' && /después de la unión/.test(e.message));
  assert.strictEqual((await ver('Fusiones', r.fusionId)).estado, 'ACTIVA');
});
t('deshacer se niega si un acta repuntada cambió después', async () => {
  await sembrar(); const r = await FS.unir(['A', 'B'], 'A', 'leslie@sar.cl');
  await setDoc(doc(db, 'Actas_Entrega', 'AE-1'), { items: [{ id: 'A', cantidad: 9 }] }, { merge: true });
  const f1 = foto();
  await assert.rejects(FS.deshacer(r.fusionId), (e) => e.code === 'sar/fusion-cambio');
  assert.deepStrictEqual(foto(), f1, 'no tocó nada');
});
t('bloqueos: unidades en camino, otra bodega, ficha ya unida y demasiadas escrituras (no escribe nada)', async () => {
  await sembrar();
  await setDoc(doc(db, 'Solicitudes_Insumos', 'S2'), { correlativo: 'SOL-2026-0002', estado: 'EN_CAMINO', lineas: [{ insumoId: 'C', transito: { u1: 'C' } }] });
  let f0 = foto(); await assert.rejects(FS.unir(['A', 'C'], 'A'), /en camino/); assert.deepStrictEqual(foto(), f0);
  await assert.rejects(FS.unir(['A', 'Z'], 'A'), /misma bodega/); assert.deepStrictEqual(foto(), f0);
  await FS.unir(['A', 'B'], 'A'); f0 = foto();
  await assert.rejects(FS.unir(['A', 'B'], 'A'), /ya fue unida/); assert.deepStrictEqual(foto(), f0);
  await sembrar();
  for (let i = 0; i < 460; i++) await setDoc(doc(db, 'Actas_Entrega', 'AX-' + i), { numero: 'AX-' + i, estado: 'EMITIDA', items: [{ id: 'B' }] });
  f0 = foto(); await assert.rejects(FS.unir(['A', 'B'], 'A'), /lo seguro en una sola operación/); assert.deepStrictEqual(foto(), f0);
});
t('B.A. 7: deshacer se niega si cambió el sobregiro o lo reservado de una ficha unida', async () => {
  await sembrar(); const r = await FS.unir(['A', 'B'], 'A', 'leslie@sar.cl');
  await setDoc(doc(db, 'Insumos', 'B'), { sobregiro: 3 }, { merge: true });
  await assert.rejects(FS.deshacer(r.fusionId), (e) => e.code === 'sar/fusion-cambio' && /ficha B/.test(e.message));
  await setDoc(doc(db, 'Insumos', 'B'), { sobregiro: 0, reservado: 1 }, { merge: true });
  await assert.rejects(FS.deshacer(r.fusionId), (e) => e.code === 'sar/fusion-cambio');
});
t('B.A. 8: un acta con reserva que descubrir() no vio se relee en la tx desde las reservas de la ficha quitada', async () => {
  await sembrar();
  await setDoc(doc(db, 'Insumos', 'B'), { reservado: 2, reservas: { 'AE-5': 2 } }, { merge: true });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-5'), { numero: 'AE-5', estado: 'EMITIDA', items: [{ id: 'B', cantidad: 2 }] });
  const f0 = foto(), orig = F.getDocs;   // simula que AE-5 se creó después de la búsqueda fuera de la tx
  window.firebaseFirestore.getDocs = async (q) => { const r = await orig(q); if (q.path !== 'Actas_Entrega') return r; const d = r.docs.filter(x => x.id !== 'AE-5'); return { docs: d, empty: !d.length, size: d.length, forEach: (fn) => d.forEach(fn) }; };
  let r; try { r = await FS.unir(['A', 'B'], 'A', 'leslie@sar.cl'); } finally { window.firebaseFirestore.getDocs = orig; }
  assert.deepStrictEqual((await ver('Actas_Entrega', 'AE-5')).items.map(i => i.id), ['A']);
  const a = await ver('Insumos', 'A'); assert.strictEqual(a.reservado, 2); assert.strictEqual(a.reservas['AE-5'], 2);
  assert.ok((await ver('Fusiones', r.fusionId)).docs.some(d => d.c === 'Actas_Entrega' && d.id === 'AE-5'));
  await FS.deshacer(r.fusionId); assert.deepStrictEqual(foto(), f0);
});
t('B.A. 9: no se une si alguna ficha tiene stock o un lote negativo (no escribe nada)', async () => {
  await sembrar(); await setDoc(doc(db, 'Insumos', 'C'), { quantity: -2 }, { merge: true });
  assert.throws(() => U.fusionar([{ id: 'A', data: { name: 'X', quantity: 1 } }, { id: 'C', data: { name: 'X', quantity: -2 } }], 'A'), /negativo/);
  assert.throws(() => U.fusionar([{ id: 'A', data: { name: 'X', quantity: 1, batches: [{ batch: 'L', quantity: -1 }, { batch: 'M', quantity: 2 }] } }, { id: 'C', data: { name: 'X', quantity: 0 } }], 'A'), /negativo/);
  const f0 = foto(); await assert.rejects(FS.unir(['A', 'C'], 'A'), /negativo/); assert.deepStrictEqual(foto(), f0);
});
t('B.A. 0: regla de Insumos (fsmem no evalúa reglas: se revisa el texto) — ficha unida bloqueada salvo admin que quita fusionadoEn', () => {
  const r = require('fs').readFileSync(R + 'firestore.rules', 'utf8'), m = r.match(/match \/Insumos\/\{insumoId\} \{[\s\S]*?\n    \}/)[0];
  assert.match(m, /allow update: if \(resource\.data\.get\('fusionadoEn', null\) == null \|\| \(isAdmin\(\) && request\.resource\.data\.get\('fusionadoEn', null\) == null\)\)\s*&& \(isOperadorOrAdmin\(\)/);
  assert.ok(!/allow update: if isOperadorOrAdmin\(\)\s*\n/.test(m), 'no queda la regla vieja sin la condición');
  assert.ok(typeof FS.seguir === 'function' && window.SAR_Fusion.seguir === FS.seguir, 'B.A. 10: SAR_Fusion.seguir expuesto');
});
t('puros: repuntarLineas, idAsignacionNueva y estable', () => {
  const l = FS.repuntarLineas([{ insumoId: 'B', transito: { x: 'B', y: 'Q' } }], ['B'], 'A'); assert.deepStrictEqual(l[0], { insumoId: 'A', transito: { x: 'A', y: 'Q' } });
  assert.strictEqual(FS.idAsignacionNueva('ub_b__C1__B__l1', 'B', 'A'), 'ub_b__C1__A__l1');
  assert.strictEqual(FS.idAsignacionNueva('mx_b__C1__B', 'B', 'A'), 'mx_b__C1__A');
  assert.strictEqual(FS.idAsignacionNueva('ub_b__C1__BB__l1', 'B', 'A'), 'ub_b__C1__BB__l1', 'no confunde ids parecidos');
  assert.strictEqual(FS.estable({ b: 1, a: [1, { d: 2, c: 3 }] }), FS.estable({ a: [1, { c: 3, d: 2 }], b: 1 }));
});

// ---------------- Bloque 2 WMS: fusión multi-bodega (#N/A -> SAR) y anti-reduplicación ----------------
const EM = require(R + 'existencias-maestro.js');
const BF = require(R + 'buscar-ficha.js');
const prevDoc = globalThis.document;
globalThis.document = { readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] };
const TB = require(R + 'traspaso-bodegas.js');
globalThis.document = prevDoc;

t('Bloque 2 (#N/A Central -> SAR-000050 CAM): preserva 391 u. en Bodega Central sin mover a Central/CAM, actualiza bultos y permite deshacer', async () => {
  limpiar();
  const nomOfi = 'TOALLA DE PAPEL ELITE PROFESSIONAL INTERFOLIADA DOBLE HOJA 200 1 PAQUETE';
  const nomDup = 'TOALLA DE PAPEL ELITE INTERFOLIADA DOBLE HOJA 200 HOJAS 1 PAQUETE RM';
  await setDoc(doc(db, 'Insumos', 'of_cam'), { name: nomOfi, codigoSAR: 'SAR-000050', codigoMP: '4627231', location: 'Bodega CAM', bodegaNombre: 'Bodega CAM', category: 'Aseo', quantity: 0, batches: [] });
  await setDoc(doc(db, 'Insumos', 'na_cen'), { name: nomDup, location: 'Bodega Central', bodegaNombre: 'Bodega Central', ubicacionEstante: 'EST-02', quantity: 391, provisional: true, batches: [{ batch: 'S/L', quantity: 391, expirationDate: '', fechaIngreso: '2026-10-05' }] });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000099'), { tipo: 'bulto', folio: 'BUL-2026-000099', insumoId: 'na_cen', nombre: nomDup, bodega: 'Bodega Central', lote: 'S/L', estado: 'CERRADA', contenido: 391 });
  await setDoc(doc(db, 'Historial_Movimientos', 'h_na_1'), { insumoId: 'na_cen', insumoName: nomDup, type: 'INGRESO_PROVEEDOR', delta: 391, quantity: 391, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega Central', date: '2026-10-05T10:00:00.000Z' });
  const f0 = foto(), histAntes = JSON.stringify(await ver('Historial_Movimientos', 'h_na_1'));

  const prev = await FS.previsualizarMultiBodega('of_cam', ['na_cen']);
  assert.strictEqual(prev.plan.operaciones.length, 1);
  assert.strictEqual(prev.plan.operaciones[0].tipo, 'ADOPTAR_EN_BODEGA');
  assert.strictEqual(prev.plan.operaciones[0].bodega, 'Bodega Central');
  assert.strictEqual(prev.movsVinculados, 1);
  assert.strictEqual(prev.bultosAdoptados.length, 1);

  const res = await FS.unirMultiBodega('of_cam', ['na_cen'], 'admin@sar.cl');
  assert.deepStrictEqual(res.adoptados, ['na_cen']);
  assert.deepStrictEqual(res.quitados, []);

  const cam = await ver('Insumos', 'of_cam');
  const cen = await ver('Insumos', 'na_cen');
  assert.strictEqual(cam.quantity, 0, 'Bodega CAM sigue en 0');
  assert.strictEqual(cen.quantity, 391, 'Bodega Central conserva sus 391 u.');
  assert.strictEqual(cen.location, 'Bodega Central');
  assert.strictEqual(cen.ubicacionEstante, 'EST-02');
  assert.strictEqual(cen.batches[0].fechaIngreso, '2026-10-05');
  assert.strictEqual(cen.codigoSAR, 'SAR-000050');
  assert.strictEqual(cen.name, nomOfi);
  assert.strictEqual(cen.codigoMP, '4627231');
  assert.ok(cam.aliases.includes(nomDup) && cen.aliases.includes(nomDup));
  assert.ok(cam.nombresAnteriores.includes(nomDup) && cen.nombresAnteriores.includes(nomDup));

  const bul = await ver('Contadores', 'bulto-BUL-2026-000099');
  assert.strictEqual(bul.bodega, 'Bodega Central', 'el bulto no cambia de bodega');
  assert.strictEqual(bul.codigoSAR, 'SAR-000050');
  assert.strictEqual(bul.nombre, nomOfi);
  assert.strictEqual(JSON.stringify(await ver('Historial_Movimientos', 'h_na_1')), histAntes, 'Historial_Movimientos previo es inmutable');

  const agrupados = EM.agrupar([{ id: 'of_cam', data: cam }, { id: 'na_cen', data: cen }], { statFilter: 'all' });
  assert.strictEqual(agrupados.length, 1, 'Existencias consolida ambos en 1 sola fila maestra');
  assert.strictEqual(agrupados[0].disponibleTotal, 391);
  assert.deepStrictEqual(agrupados[0].bodegasActivas, ['Bodega Central']);

  await FS.deshacer(res.fusionId, 'admin@sar.cl');
  assert.deepStrictEqual(foto(), f0, 'deshacer restaura exacto ambas bodegas y el bulto');
});

t('Bloque 2 (mixta multi-bodega): misma bodega suma lotes exactos + reservado/sobregiro; otra bodega adopta sin mover stock; deshacer exacto', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'of_cen'), {
    name: 'GASA ESTERIL 10X10', codigoSAR: 'SAR-000091', codigoMP: '4639049', location: 'Bodega Central',
    quantity: 20, reservado: 3, reservas: { 'AE-1': 3 }, sobregiro: 1, sobregiroDetalle: [{ acta: 'AE-9', qty: 1 }],
    batches: [{ batch: 'L1', quantity: 10, expirationDate: '2028-01-01', fechaIngreso: '2026-02-01' }, { batch: 'L2', quantity: 10, expirationDate: '2029-01-01' }]
  });
  await setDoc(doc(db, 'Insumos', 'dup_cen'), {
    name: 'GASA 10X10 PROVISIONAL', location: 'Bodega Central', quantity: 15, reservado: 2, reservas: { 'AE-2': 2 }, sobregiro: 4, sobregiroDetalle: [{ acta: 'AE-9', qty: 4 }],
    provisional: true, batches: [{ batch: 'l1', quantity: 5, expirationDate: '2028-01-01', fechaIngreso: '2026-01-10' }, { batch: 'L3', quantity: 10, expirationDate: '2030-01-01' }]
  });
  await setDoc(doc(db, 'Insumos', 'dup_cam'), {
    name: 'GASA 10 X 10 CAM', location: 'Bodega CAM', quantity: 12, provisional: true,
    batches: [{ batch: 'L4', quantity: 12, expirationDate: '2029-06-01' }]
  });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-2'), { numero: 'AE-2', estado: 'EMITIDA', items: [{ id: 'dup_cen', cantidad: 2 }] });
  const f0 = foto();

  const r = await FS.unirMultiBodega('of_cen', ['dup_cen', 'dup_cam'], 'admin@sar.cl');
  const cen = await ver('Insumos', 'of_cen'), dc = await ver('Insumos', 'dup_cen'), cam = await ver('Insumos', 'dup_cam');
  assert.strictEqual(cen.quantity, 35, 'Bodega Central: 20 + 15 = 35');
  assert.strictEqual(cen.reservado, 5);
  assert.strictEqual(cen.sobregiro, 5);
  assert.strictEqual(cen.batches.length, 3, 'L1 sumado (15), L2 (10), L3 (10) separados');
  assert.strictEqual(cen.batches.find(b => b.batch === 'L1').quantity, 15);
  assert.strictEqual(cen.batches.find(b => b.batch === 'L1').fechaIngreso, '2026-01-10', 'preserva fechaIngreso más antigua');
  assert.strictEqual(dc.estado, 'FUSIONADO'); assert.strictEqual(dc.fusionadoEn, 'of_cen'); assert.strictEqual(dc.quantity, 0);
  assert.strictEqual(cam.location, 'Bodega CAM'); assert.strictEqual(cam.quantity, 12, 'Bodega CAM intacta');
  assert.strictEqual(cam.codigoSAR, 'SAR-000091'); assert.strictEqual(cam.name, 'GASA ESTERIL 10X10');
  assert.ok(cen.idsFusionados.includes('dup_cen'));
  assert.strictEqual((await ver('Actas_Entrega', 'AE-2')).items[0].id, 'of_cen');

  await FS.deshacer(r.fusionId, 'admin@sar.cl');
  assert.deepStrictEqual(foto(), f0);
});

t('Bloque 2 bloqueos: rechaza destino sin codigoSAR válido, stock negativo o unidades en camino', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'sin_sar'), { name: 'PROD SIN SAR', location: 'Bodega CAM', quantity: 5 });
  await setDoc(doc(db, 'Insumos', 'dup1'), { name: 'PROD DUP', location: 'Bodega Central', quantity: 5 });
  await assert.rejects(FS.unirMultiBodega('sin_sar', ['dup1']), /SAR/);

  await setDoc(doc(db, 'Insumos', 'con_sar'), { name: 'PROD OFICIAL', codigoSAR: 'SAR-000777', location: 'Bodega CAM', quantity: 5 });
  await setDoc(doc(db, 'Solicitudes_Insumos', 'S_TR'), { correlativo: 'SOL-2026-0077', estado: 'EN_CAMINO', lineas: [{ insumoId: 'dup1', transito: { x: 'dup1' } }] });
  const f0 = foto();
  await assert.rejects(FS.unirMultiBodega('con_sar', ['dup1']), /en camino/);
  assert.deepStrictEqual(foto(), f0);
});

t('Bloque 2 anti-reduplicación: traspaso-bodegas y buscar-ficha priorizan codigoSAR + bodega (excluyendo FUSIONADO)', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'na_adoptado'), { name: 'TOALLA ELITE', codigoSAR: 'SAR-000050', location: 'Bodega Central', quantity: 391 });
  await setDoc(doc(db, 'Insumos', 'tras_toalla_elite__bodega_central'), { name: 'TOALLA ELITE', codigoSAR: 'SAR-000050', location: 'Bodega Central', quantity: 0, estado: 'FUSIONADO', fusionadoEn: 'na_adoptado' });
  const ref = await TB.buscarDestino(F, db, { name: 'TOALLA ELITE PRO', codigoSAR: 'SAR-000050' }, 'Bodega Central');
  assert.strictEqual(ref.id, 'na_adoptado', 'encuentra la ficha adoptada por codigoSAR y no crea tras_...');

  const lista = [{ id: 'na_adoptado', data: () => ({ name: 'TOALLA ELITE', codigoSAR: 'SAR-000050', location: 'Bodega Central', quantity: 391 }) }];
  const ref2 = await TB.destinoEnLista(F, db, { name: 'OTRO NOMBRE', codigoSAR: 'SAR-000050' }, 'Bodega Central', lista, {});
  assert.strictEqual(ref2.id, 'na_adoptado');

  const cands = BF.candidatos([
    { id: 'na_adoptado', name: 'TOALLA ELITE', codigoSAR: 'SAR-000050', location: 'Bodega Central', quantity: 391 },
    { id: 'fus', name: 'TOALLA ELITE', codigoSAR: 'SAR-000050', location: 'Bodega Central', quantity: 0, estado: 'FUSIONADO' }
  ], { nombre: 'TOALLA', codigoSAR: 'SAR-000050', bodega: 'Bodega Central' });
  assert.strictEqual(cands.length, 1);
  assert.strictEqual(cands[0].id, 'na_adoptado');
  assert.strictEqual(cands[0].exacta, true);
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('  ok  ' + nombre); } catch (e) { mal++; console.log('  MAL ' + nombre + '\n      ' + (e && e.stack || e)); } }
  console.log(`\n${n} ok, ${mal} mal`); process.exit(mal ? 1 : 0);
})();
