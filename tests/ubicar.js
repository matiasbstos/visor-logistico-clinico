/* Ubicaciones y etiquetas + «Ubicar» (ubicaciones.js, ubicar.js, lector-codigos.js; DECISIONES 4.344). Uso: node tests/ubicar.js
   Códigos y jerarquía, archivar, prefijos reservados, lector (ubicación antes que otros tipos), ubicar desde una bodega (traspaso TRA que
   cuadra el stock por bodega), ubicar algo que no estaba en el stock (regularización sin duplicar), idempotencia (doble clic, corte +
   reintento, corte + quitar/agregar línea + reintento), mismo producto + lote suma, controlado bloqueado para operador, etiqueta PDF. */
'use strict';
const assert = require('assert'), path = require('path');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const F = crear();
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'operador' } } };
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = { currentUser: { email: 'ba@sar.cl', uid: 'u1' } };
window.addEventListener = () => {}; window.showToast = () => {};
const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
require(R + 'movimientos.js'); require(R + 'correlativos.js'); require(R + 'precintos-inventario.js');
require(R + 'bultos.js'); require(R + 'traspaso-bodegas.js');
const Ub = require(R + 'ubicaciones.js'), L = require(R + 'lector-codigos.js'), UB = require(R + 'ubicar.js');
const PU = require(R + 'punto-de-uso.js');
const { doc, setDoc, getDoc } = F, db = F.db;
const ver = async (col, id) => { const s = await getDoc(doc(db, col, id)); return s.exists() ? s.data() : null; };
const movs = () => F.todos('Historial_Movimientos');
const rol = (r) => { document.body.dataset.userRole = r; };

let n = 0, mal = 0; const pruebas = []; const t = (nombre, f) => pruebas.push([nombre, f]);

// ---------------- códigos y jerarquía ----------------
t('códigos: Mueble 1 con 3 repisas y 1 cajón; repisa 2 con 4 bandejas; bandeja 1 con 2 espacios; estante E01', () => {
  const p = Ub.planContenedor({ prefijo: 'ENF', bodegaId: 'z', tipo: 'mueble', repisas: 3, cajones: 1, bandejas: 0, espacios: 0, existentes: [] });
  assert.deepStrictEqual(p.map(x => x.codigo), ['ENF-M01', 'ENF-M01-R1', 'ENF-M01-R2', 'ENF-M01-R3', 'ENF-M01-C1']);
  assert.deepStrictEqual(p.map(x => x.nivelTipo), ['contenedor', 'nivel', 'nivel', 'nivel', 'nivel']);
  const r2 = p.find(x => x.codigo === 'ENF-M01-R2'); assert.strictEqual(r2.padre, 'ENF-M01'); assert.strictEqual(r2.ruta, 'Mueble 1 · Repisa 2'); assert.strictEqual(r2.archivada, false);
  const bs = Ub.planHijos({ padre: r2, tipo: 'bandeja', cantidad: 4, existentes: p, prefijo: 'ENF', bodegaId: 'z' });
  assert.deepStrictEqual(bs.map(x => x.codigo), ['ENF-M01-R2-B1', 'ENF-M01-R2-B2', 'ENF-M01-R2-B3', 'ENF-M01-R2-B4']);
  const es = Ub.planHijos({ padre: bs[0], tipo: 'espacio', cantidad: 2, existentes: p.concat(bs), prefijo: 'ENF', bodegaId: 'z' });
  assert.deepStrictEqual(es.map(x => x.codigo), ['ENF-M01-R2-B1-E1', 'ENF-M01-R2-B1-E2']); assert.strictEqual(es[1].ruta, 'Mueble 1 · Repisa 2 · Bandeja 1 · Espacio 2');
  const e = Ub.planContenedor({ prefijo: 'ENF', bodegaId: 'z', tipo: 'estante', nombre: 'Estante de sueros', repisas: 2, existentes: p });
  assert.deepStrictEqual(e.map(x => x.codigo), ['ENF-E01', 'ENF-E01-R1', 'ENF-E01-R2']); assert.strictEqual(e[2].ruta, 'Estante de sueros · Repisa 2');
  assert.throws(() => Ub.planHijos({ padre: bs[0], tipo: 'repisa', cantidad: 1, existentes: [] }), /no puede llevar/);
  assert.strictEqual(Ub.rutaLegible('Enfermería', bs[2]), 'Enfermería · Mueble 1 · Repisa 2 · Bandeja 3');
  // compatibles con los antiguos: BS-E01 (nivel E del estante 01) ya existe → el estante nuevo salta a E02
  const vie = [{ codigo: 'BS-E01', estante: 1, nivel: 'E' }];
  assert.strictEqual(Ub.planContenedor({ prefijo: 'BS', bodegaId: 'c', tipo: 'estante', existentes: vie })[0].codigo, 'BS-E02');
  // renombrar cambia la ruta de los hijos, no el código
  const todos = p.concat(bs, es), rn = Ub.renombrar(todos, 'ENF-M01', 'Carro de curaciones');
  assert.strictEqual(rn.find(x => x.codigo === 'ENF-M01-R2-B1-E2').ruta, 'Carro de curaciones · Repisa 2 · Bandeja 1 · Espacio 2');
  const ar = Ub.arbol(todos); assert.strictEqual(ar.length, 1); assert.deepStrictEqual(ar[0].hijos.map(x => x.codigo), ['ENF-M01-R1', 'ENF-M01-R2', 'ENF-M01-R3', 'ENF-M01-C1']);
});
t('archivar: lo quitado se archiva con sus hijos (no se borra) y la numeración nunca retrocede', async () => {
  const p = Ub.planContenedor({ prefijo: 'TST', bodegaId: 'bt', tipo: 'mueble', repisas: 3, bandejas: 1, existentes: [] });
  await Ub.crear('bt', p); let todos = await Ub.cargar('bt'); assert.strictEqual(todos.length, 7);
  const lista = await Ub.archivar('bt', todos, 'TST-M01-R3'); assert.deepStrictEqual(lista.sort(), ['TST-M01-R3', 'TST-M01-R3-B1']);
  todos = await Ub.cargar('bt'); assert.strictEqual(todos.length, 7, 'no se borra nada');
  const r3 = todos.find(x => x.codigo === 'TST-M01-R3'); assert.strictEqual(r3.archivada, true); assert.strictEqual(r3.activo, false);
  const m = todos.find(x => x.codigo === 'TST-M01');
  assert.strictEqual(Ub.planHijos({ padre: m, tipo: 'repisa', cantidad: 1, existentes: todos, prefijo: 'TST', bodegaId: 'bt' })[0].codigo, 'TST-M01-R4');
  assert.ok(!Ub.arbol(todos)[0].hijos.some(x => x.codigo === 'TST-M01-R3'));
});
t('prefijos reservados (BUL, UNI, SAR, PI, MP y numéricos) bloqueados', () => {
  ['BUL', 'UNI', 'SAR', 'PI', 'MP', '1A', '123', 'mp'].forEach(p => assert.ok(Ub.prefijoReservado(p) && !Ub.prefijoValido(p.toUpperCase()), p));
  ['ENF', 'BS', 'B2', 'CAM'].forEach(p => assert.ok(Ub.prefijoValido(p), p));
  assert.throws(() => Ub.planContenedor({ prefijo: 'BUL', tipo: 'mueble', existentes: [] }), /reservado/);
  ['BUL-M01', 'MP-M01', 'SAR-E01', '1A-M01'].forEach(c => assert.strictEqual(Ub.parseCodigo(c), null, c));
  assert.strictEqual(Ub.sugerirPrefijo('Enfermería'), 'ENF');
});

// ---------------- lector ----------------
t('lector: la ubicación se reconoce antes que otros tipos (con o sin guion, sin AIM, QR #u/…) y lo demás sigue igual', async () => {
  assert.deepStrictEqual([L.clasificar('ENF-M01-R2').clase, L.clasificar('ENF-M01-R2').codigo], ['ubicacion', 'ENF-M01-R2']);
  assert.strictEqual(L.clasificar('ENFM01R2B3').codigo, 'ENF-M01-R2-B3');
  assert.strictEqual(L.clasificar(']C0ENF-M01-R2-B3-E1').codigo, 'ENF-M01-R2-B3-E1');
  assert.strictEqual(L.clasificar('enf-e01').codigo, 'ENF-E01');
  assert.strictEqual(L.clasificar('BS-A01-2').codigo, 'BS-A01-2');
  const q = L.clasificar('https://sarinventario.web.app/#u/zona-enfermeria/ENF-M01'); assert.strictEqual(q.clase, 'ubicacion'); assert.strictEqual(q.bodegaId, 'zona-enfermeria');
  assert.strictEqual(L.clasificar('BUL-2026-000123').clase, 'folio'); assert.strictEqual(L.clasificar('2026000123').clase, 'folio');
  assert.strictEqual(L.clasificar('SAR-000013').clase, 'codigo'); assert.strictEqual(L.clasificar('7801234567890').clase, 'codigo');
  let visto = null; const r = await L.interpretar('ENF-M01-R2', { alUbicacion: (c) => { visto = c.codigo; } });
  assert.strictEqual(r, null); assert.strictEqual(visto, 'ENF-M01-R2');
  assert.strictEqual(await L.interpretar('ENF-M01-R2', {}), null, 'sin pantalla Ubicar solo avisa');
  const p = await L.interpretar('SAR-000013', { productos: () => [{ id: 'x', name: 'GASA', codigoSAR: 'SAR-000013' }], sinCantidad: true });
  assert.strictEqual(p.insumoId, 'x'); assert.strictEqual(p.qty, 1);
});

// ---------------- datos de Ubicar ----------------
async function escenario() {
  F.__store = null; for (const k of [...db.__store.keys()]) db.__store.delete(k);
  await setDoc(doc(db, 'Bodegas', 'central'), { name: 'Bodega Central', prefijo: 'BS', usaEstantes: true, isActive: true });
  await setDoc(doc(db, 'Bodegas', 'trans'), { name: 'Bodega Transitoria', isActive: true });
  const enf = await Ub.asegurarEnfermeria();
  assert.strictEqual(enf.id, 'zona-enfermeria'); assert.strictEqual(enf.type, 'uso'); assert.strictEqual(enf.stockObligatorio, false);
  const p = Ub.planContenedor({ prefijo: 'ENF', bodegaId: 'zona-enfermeria', tipo: 'mueble', repisas: 3, cajones: 1, existentes: [] });
  const bs = Ub.planHijos({ padre: p[2], tipo: 'bandeja', cantidad: 4, existentes: p, prefijo: 'ENF', bodegaId: 'zona-enfermeria' });
  await Ub.crear('zona-enfermeria', p.concat(bs));
  await setDoc(doc(db, 'Insumos', 'gasa-c'), { name: 'GASA ESTERIL', codigoSAR: 'SAR-000013', codigoMP: '2228845', location: 'Bodega Central', quantity: 150, criticalLimit: 10, batches: [{ batch: 'L1', quantity: 100, expirationDate: '2027-01-31' }, { batch: 'L2', quantity: 50, expirationDate: '2028-01-31' }] });
  await setDoc(doc(db, 'Insumos', 'gasa-t'), { name: 'GASA ESTERIL', codigoMP: '2228845', location: 'Bodega Transitoria', quantity: 20, criticalLimit: 10, batches: [{ batch: 'L1', quantity: 20, expirationDate: '2027-01-31' }] });
  await setDoc(doc(db, 'Insumos', 'suero-c'), { name: 'SUERO FISIOLOGICO 500 ML', location: 'Bodega Central', quantity: 40, criticalLimit: 5, batches: [{ batch: 'S1', quantity: 40, expirationDate: '2027-06-30' }] });
  await setDoc(doc(db, 'Insumos', 'morfina-c'), { name: 'MORFINA 10 MG', controlado: 'estupefaciente', location: 'Bodega Central', quantity: 10, batches: [{ batch: 'M1', quantity: 10, expirationDate: '2027-03-31' }] });
  const est = UB.nuevoEstado(await UB.resolverUbicacion('ENF-M01-R2')); return est;
}
const linea = (o) => ({ tipo: 'bodega', insumoId: 'gasa-c', nombre: 'GASA ESTERIL', lote: 'L1', vence: '2027-01-31', bodegaOrigen: 'Bodega Central', qty: 10, ...o });
const sumar = (est, l) => { est.lineas = UB.agregarLinea(est.lineas, l, est.hechas).lineas; return est; };
const stockPor = async () => { const m = {}; F.todos('Insumos').forEach(d => { m[d.location] = (m[d.location] || 0) + d.quantity; }); return m; };

t('resolver ubicación: ruta legible; archivada o inexistente avisa', async () => {
  const est = await escenario();
  assert.deepStrictEqual([est.ubicacion.bodegaId, est.ubicacion.codigo, est.ubicacion.ruta, est.ubicacion.rutaTxt], ['zona-enfermeria', 'ENF-M01-R2', 'Mueble 1 · Repisa 2', 'Enfermería · Mueble 1 · Repisa 2']);
  assert.strictEqual((await UB.resolverUbicacion('ENFM01R2B3')).ruta, 'Mueble 1 · Repisa 2 · Bandeja 3');
  await assert.rejects(UB.resolverUbicacion('ENF-M09'), /No encontré/);
  await Ub.archivar('zona-enfermeria', await Ub.cargar('zona-enfermeria'), 'ENF-M01-R3'); await assert.rejects(UB.resolverUbicacion('ENF-M01-R3'), /archivada/);
});
t('ubicar desde bodega: traspaso TRA (uno por operación) a Enfermería con ubicacion; stock cuadra por bodega; asignación por producto+lote', async () => {
  const est = await escenario(); rol('operador');
  sumar(est, linea({ qty: 30 })); sumar(est, linea({ insumoId: 'suero-c', nombre: 'SUERO FISIOLOGICO 500 ML', lote: 'S1', vence: '2027-06-30', qty: 12 }));
  const antes = await stockPor(), r = await UB.ubicar(est);
  assert.strictEqual(r.ok, 2); assert.deepStrictEqual(r.errores, []);
  const desp = await stockPor();
  assert.strictEqual(desp['Bodega Central'], antes['Bodega Central'] - 42); assert.strictEqual(desp['Enfermería'], 42);
  assert.strictEqual(Object.values(desp).reduce((a, b) => a + b, 0), Object.values(antes).reduce((a, b) => a + b, 0), 'el total no cambia');
  const c = await ver('Insumos', 'gasa-c'); assert.strictEqual(c.batches.find(b => b.batch === 'L1').quantity, 70);
  const ms = movs(); assert.strictEqual(ms.length, 2);
  ms.forEach(m => { assert.strictEqual(m.type, 'traspaso'); assert.strictEqual(m.ubicacion, 'ENF-M01-R2'); assert.strictEqual(m.bodegaDestino, 'Enfermería'); assert.strictEqual(m.deltaOrigen + m.deltaDestino, 0); assert.ok(m.id.startsWith('ubic-' + est.opId + '-')); });
  assert.ok(/^TRA-\d{4}-\d{5}$/.test(ms[0].document)); assert.strictEqual(ms[0].document, ms[1].document, 'un solo TRA por operación');
  const g = F.todos('Insumos').find(d => d.location === 'Enfermería' && d.name === 'GASA ESTERIL');
  const a = await ver('Asignaciones_Ubicacion', UB.idAsignacion('zona-enfermeria', 'ENF-M01-R2', g.id, 'L1'));
  assert.strictEqual(a.cantidad, 30); assert.strictEqual(a.insumoId, g.id); assert.strictEqual(a.lote, 'L1'); assert.strictEqual(a.ruta, 'Mueble 1 · Repisa 2');
  assert.strictEqual(UB.resumen(2, est.ubicacion), '2 productos ubicados en Mueble 1 · Repisa 2');
  // otra operación al mismo lugar suma en la misma asignación (id fijo)
  const e2 = UB.nuevoEstado(est.ubicacion); sumar(e2, linea({ qty: 5 })); await UB.ubicar(e2);
  assert.strictEqual((await ver('Asignaciones_Ubicacion', UB.idAsignacion('zona-enfermeria', 'ENF-M01-R2', g.id, 'L1'))).cantidad, 35);
  // lo que ya está en Enfermería solo se ubica (UBICACION, sin cambio de stock)
  const e3 = UB.nuevoEstado(await UB.resolverUbicacion('ENF-M01-R1')); sumar(e3, linea({ insumoId: g.id, bodegaOrigen: 'Enfermería', qty: 4 }));
  const r3 = await UB.ubicar(e3); assert.strictEqual(r3.ok, 0); assert.ok(/ya hay 35 u\. ubicadas/.test(r3.errores[0].mensaje), 'B.A. 6: no se ubica dos veces el mismo stock');
  const g0 = await ver('Insumos', g.id); await setDoc(doc(db, 'Insumos', g.id), { ...g0, quantity: 45, batches: [{ batch: 'L1', quantity: 45, expirationDate: '2027-01-31' }] });   // 10 u. sin ubicar
  const e3b = UB.nuevoEstado(e3.ubicacion); sumar(e3b, linea({ insumoId: g.id, bodegaOrigen: 'Enfermería', qty: 4 })); const st = await stockPor(); assert.strictEqual((await UB.ubicar(e3b)).ok, 1);
  assert.deepStrictEqual(await stockPor(), st); assert.strictEqual(movs().filter(m => m.type === 'UBICACION').length, 1);
  // dos «solo ubicar» del mismo lote a la vez (quedan 6 sin ubicar): uno pasa, el otro se rechaza
  const ea = UB.nuevoEstado(e3.ubicacion), eb = UB.nuevoEstado(est.ubicacion); sumar(ea, linea({ insumoId: g.id, bodegaOrigen: 'Enfermería', qty: 5 })); sumar(eb, linea({ insumoId: g.id, bodegaOrigen: 'Enfermería', qty: 5 }));
  const rr = await Promise.all([UB.ubicarLinea(ea, ea.lineas[0], { rol: 'operador' }).then(() => 1, () => 0), UB.ubicarLinea(eb, eb.lineas[0], { rol: 'operador' }).then(() => 1, () => 0)]);
  assert.strictEqual(rr[0] + rr[1], 1);
  // pedir más de lo que tiene el lote: error claro y nada escrito
  const e4 = UB.nuevoEstado(est.ubicacion); sumar(e4, linea({ qty: 999 })); const r4 = await UB.ubicar(e4); assert.strictEqual(r4.ok, 0); assert.ok(/tiene 65 u\./.test(r4.errores[0].mensaje));
});
t('no estaba en el stock: regularización (REG) en la ubicación, sin duplicar lo que ya figuraba', async () => {
  const est = await escenario(); rol('operador');
  const base = { name: 'GASA ESTERIL', codigoMP: '2228845', criticalLimit: 10 };
  sumar(est, { tipo: 'regulariza', nombre: 'GASA ESTERIL', lote: 'L9', vence: '2029-01-31', qty: 5, base });
  let r = await UB.ubicar(est); assert.strictEqual(r.ok, 1);
  const g = F.todos('Insumos').find(d => d.location === 'Enfermería'); assert.strictEqual(g.quantity, 5); assert.strictEqual(g.codigoMP, '2228845');
  const m = movs()[0]; assert.strictEqual(m.type, 'REGULARIZACION'); assert.strictEqual(m.delta, 5); assert.strictEqual(m.cantidad_excedente, 5); assert.strictEqual(m.ubicacion, 'ENF-M01-R2');
  assert.ok(/^REG-\d{4}-\d{5}$/.test(m.document)); assert.strictEqual((await ver('Contadores', 'reg-' + m.document)).estado, 'ACTIVA');
  // Enfermería ya tenía 10 u. del lote LX en stock sin ubicar: contar 4 las ratifica (no suma); contar 8 más ratifica 6 y suma 2
  await setDoc(doc(db, 'Insumos', g.id), { ...g, quantity: 15, batches: g.batches.concat([{ batch: 'LX', quantity: 10, expirationDate: '2028-05-31' }]) });
  const e2 = UB.nuevoEstado(est.ubicacion); sumar(e2, { tipo: 'regulariza', nombre: 'GASA ESTERIL', lote: 'LX', qty: 4, base }); await UB.ubicar(e2);
  assert.strictEqual((await ver('Insumos', g.id)).quantity, 15, 'ratificado: no duplica');
  const e3 = UB.nuevoEstado(est.ubicacion); sumar(e3, { tipo: 'regulariza', nombre: 'GASA ESTERIL', lote: 'LX', qty: 8, base }); await UB.ubicar(e3);
  const fin = await ver('Insumos', g.id); assert.strictEqual(fin.quantity, 17); assert.strictEqual(fin.batches.find(b => b.batch === 'LX').quantity, 12);
  const ult = movs().filter(x => x.type === 'REGULARIZACION' && x.batch === 'LX').sort((a, b) => a.quantity - b.quantity);
  assert.deepStrictEqual(ult.map(x => [x.cantidad_ratificada, x.cantidad_excedente]), [[4, 0], [6, 2]]);
  assert.strictEqual((await ver('Asignaciones_Ubicacion', UB.idAsignacion('zona-enfermeria', 'ENF-M01-R2', g.id, 'LX'))).cantidad, 12);
});
t('idempotencia: doble clic (dos «Ubicar» a la vez y la misma línea dos veces) no duplica', async () => {
  const est = await escenario(); rol('operador'); sumar(est, linea({ qty: 10 })); sumar(est, linea({ lote: 'L2', vence: '2028-01-31', qty: 3 }));
  const [a, b] = await Promise.all([UB.ubicar(est), UB.ubicar(est)]);
  assert.ok(a.enCurso || b.enCurso); assert.strictEqual(movs().length, 2); assert.strictEqual((await ver('Insumos', 'gasa-c')).quantity, 137);
  const e2 = UB.nuevoEstado(est.ubicacion); sumar(e2, linea({ qty: 7 })); const l = e2.lineas[0];
  const rs = await Promise.all([UB.ubicarLinea(e2, l, { rol: 'operador' }), UB.ubicarLinea(e2, l, { rol: 'operador' })]);
  assert.strictEqual(rs.filter(x => x.ya).length, 1); assert.strictEqual((await ver('Insumos', 'gasa-c')).quantity, 130); assert.strictEqual(movs().length, 3);
  assert.strictEqual((await UB.ubicar(e2)).ok, 1, 'reintentar lo ya hecho lo da por hecho'); assert.strictEqual(movs().length, 3);
});
t('idempotencia: corte de señal tras confirmar + reintento no duplica (con y sin recuperar la respuesta)', async () => {
  const est = await escenario(); rol('operador'); sumar(est, linea({ qty: 10 })); sumar(est, linea({ insumoId: 'suero-c', nombre: 'SUERO FISIOLOGICO 500 ML', lote: 'S1', vence: '2027-06-30', qty: 2 }));
  db.cortarRespuesta = true; const r = await UB.ubicar(est);
  assert.strictEqual(r.ok, 2, 'el corte se reconoce: el movimiento existe'); assert.strictEqual(movs().length, 2);
  // el teléfono se cerró sin saber: la línea queda como no hecha y se reintenta
  const e2 = UB.nuevoEstado(est.ubicacion); sumar(e2, linea({ qty: 6 }));
  db.cortarRespuesta = true; await assert.rejects(UB.ubicarLinea(e2, e2.lineas[0], { rol: 'operador' }), /unavailable/);
  const copia = JSON.parse(JSON.stringify(e2)); const r2 = await UB.ubicar(copia);
  assert.strictEqual(r2.ok, 1); assert.ok(copia.hechas[copia.lineas[0].id].ya); assert.strictEqual(movs().length, 3); assert.strictEqual((await ver('Insumos', 'gasa-c')).quantity, 134);
});
t('idempotencia: corte + quitar una línea + agregar otra + reintento no pierde ni duplica', async () => {
  const est = await escenario(); rol('operador');
  sumar(est, linea({ qty: 10 })); sumar(est, linea({ lote: 'L2', vence: '2028-01-31', qty: 5 })); sumar(est, linea({ insumoId: 'suero-c', nombre: 'SUERO FISIOLOGICO 500 ML', lote: 'S1', vence: '2027-06-30', qty: 3 }));
  const [l1, , l3] = est.lineas;
  db.cortarRespuesta = true; await assert.rejects(UB.ubicarLinea(est, l1, { rol: 'operador' }), /unavailable/);   // l1 quedó hecha, el teléfono no lo supo
  est.lineas = est.lineas.filter(x => x.id !== l3.id);                                                            // quita el suero
  sumar(est, linea({ insumoId: 'gasa-t', bodegaOrigen: 'Bodega Transitoria', qty: 4 }));                          // agrega otra
  const r = await UB.ubicar(est); assert.deepStrictEqual(r.errores.map(e => e.mensaje), []); assert.strictEqual(r.ok, 3);
  assert.strictEqual(movs().length, 3); assert.strictEqual((await ver('Insumos', 'gasa-c')).quantity, 135); assert.strictEqual((await ver('Insumos', 'gasa-t')).quantity, 16);
  assert.strictEqual((await ver('Insumos', 'suero-c')).quantity, 40, 'la línea quitada no se ubicó');
  assert.strictEqual(new Set(movs().map(m => m.document)).size, 1, 'mismo TRA para toda la operación');
});
t('B.A. 1: dos regularizaciones del mismo lote a la vez no pierden stock', async () => {
  const est = await escenario(); rol('operador'); const base = { name: 'GASA ESTERIL', codigoMP: '2228845' };
  const e0 = UB.nuevoEstado(est.ubicacion); sumar(e0, { tipo: 'regulariza', nombre: 'GASA ESTERIL', lote: 'L9', qty: 1, base }); await UB.ubicar(e0);
  const g = F.todos('Insumos').find(d => d.location === 'Enfermería');
  await setDoc(doc(db, 'Insumos', g.id), { ...g, quantity: 11, batches: g.batches.concat([{ batch: 'LX', quantity: 10, expirationDate: '2028-05-31' }]) });
  const a = UB.nuevoEstado(est.ubicacion), b = UB.nuevoEstado(await UB.resolverUbicacion('ENF-M01-R1'));
  sumar(a, { tipo: 'regulariza', nombre: 'GASA ESTERIL', lote: 'LX', qty: 8, base }); sumar(b, { tipo: 'regulariza', nombre: 'GASA ESTERIL', lote: 'LX', qty: 8, base });
  await Promise.all([UB.ubicarLinea(a, a.lineas[0], { rol: 'operador' }), UB.ubicarLinea(b, b.lineas[0], { rol: 'operador' })]);
  const fin = await ver('Insumos', g.id); assert.strictEqual(fin.batches.find(x => x.batch === 'LX').quantity, 16, '10 ratificadas + 6 de excedente'); assert.strictEqual(fin.quantity, 17);
});
t('B.A. 2: tras un corte la línea intentada no se suma ni se edita; quitarla revisa el historial', async () => {
  const est = await escenario(); rol('operador'); sumar(est, linea({ qty: 10 })); const l = est.lineas[0];
  l.intentada = true; db.cortarRespuesta = true; await assert.rejects(UB.ubicarLinea(est, l, { rol: 'operador' }), /unavailable/);
  sumar(est, linea({ qty: 3 })); assert.strictEqual(est.lineas.length, 2, 'la lectura nueva es otra línea'); assert.strictEqual(est.lineas[0].qty, 10);
  assert.strictEqual(await UB.quitarLinea(est, l.id), 'hecha'); assert.ok(est.hechas[l.id]); assert.strictEqual(est.lineas.length, 2);
  assert.ok(/^TRA/.test(est.folio), 'B.A. 5: el folio queda fijado');
  const r = await UB.ubicar(est); assert.strictEqual(r.ok, 1); assert.strictEqual((await ver('Insumos', 'gasa-c')).quantity, 137); assert.strictEqual(new Set(movs().map(m => m.document)).size, 1);
  const e2 = UB.nuevoEstado(est.ubicacion); sumar(e2, linea({ qty: 2 })); e2.lineas[0].intentada = true;
  assert.strictEqual(await UB.quitarLinea(e2, e2.lineas[0].id), 'quitada', 'si no se hizo, se quita');
  // ubicar marca intentada; un rechazo de validación la libera
  const e3 = UB.nuevoEstado(est.ubicacion); sumar(e3, linea({ qty: 9999 })); await UB.ubicar(e3); assert.strictEqual(e3.lineas[0].intentada, false);
});
t('B.A. 3-5: origen «En tránsito» y ficha que no alcanza se rechazan; tras recuperar un corte queda un solo TRA', async () => {
  const est = await escenario(); rol('operador');
  await setDoc(doc(db, 'Insumos', 'gasa-tr'), { name: 'GASA ESTERIL', location: 'En tránsito', quantity: 5, batches: [{ batch: 'L1', quantity: 5, expirationDate: '2027-01-31' }] });
  await setDoc(doc(db, 'Insumos', 'gasa-mal'), { name: 'GASA ESTERIL', location: 'Bodega Transitoria', quantity: 3, batches: [{ batch: 'L1', quantity: 50, expirationDate: '2027-01-31' }] });
  sumar(est, linea({ insumoId: 'gasa-tr', qty: 1 })); sumar(est, linea({ insumoId: 'gasa-mal', qty: 10 }));
  const r = await UB.ubicar(est); assert.strictEqual(r.ok, 0); assert.ok(/tránsito/.test(r.errores[0].mensaje)); assert.ok(/tiene 3 u\./.test(r.errores[1].mensaje), r.errores.map(e => e.mensaje).join(' || ')); assert.strictEqual((await ver('Insumos', 'gasa-mal')).quantity, 3);
  const e2 = UB.nuevoEstado(est.ubicacion); sumar(e2, linea({ qty: 2 })); sumar(e2, linea({ insumoId: 'suero-c', nombre: 'SUERO', lote: 'S1', vence: '2027-06-30', qty: 2 }));
  db.cortarRespuesta = true; const r2 = await UB.ubicar(e2); assert.strictEqual(r2.ok, 2);
  const ds = movs().map(m => m.document); assert.strictEqual(ds.length, 2); assert.strictEqual(ds[0], ds[1], 'un solo TRA aunque la 1.ª línea se recuperó de un corte');
});
t('mismo producto + lote suma en la lista; otro lote u otro origen es otra línea; lo ya ubicado no se mezcla', () => {
  let l = UB.agregarLinea([], linea({ qty: 2 })).lineas; l = UB.agregarLinea(l, linea({ qty: 3 })).lineas;
  assert.strictEqual(l.length, 1); assert.strictEqual(l[0].qty, 5);
  l = UB.agregarLinea(l, linea({ lote: 'L2' })).lineas; l = UB.agregarLinea(l, linea({ insumoId: 'gasa-t' })).lineas; assert.strictEqual(l.length, 3);
  l = UB.agregarLinea(l, { tipo: 'regulariza', nombre: 'Gasa  esteril', lote: 'l9', qty: 1 }).lineas; l = UB.agregarLinea(l, { tipo: 'regulariza', nombre: 'GASA ESTERIL', lote: 'L9', qty: 2 }).lineas;
  assert.strictEqual(l.length, 4); assert.strictEqual(l[3].qty, 3);
  const hechas = { [l[0].id]: {} }; const r = UB.agregarLinea(l, linea({ qty: 1 }), hechas); assert.strictEqual(r.lineas.length, 5); assert.strictEqual(r.sumada, false);
  assert.deepStrictEqual(UB.filasStock([{ id: 'a', location: 'X', batches: [{ batch: 'B', quantity: 3, expirationDate: '2028-01-01' }, { batch: 'A', quantity: 1, expirationDate: '2027-01-01' }] }, { id: 'q', status: 'CUARENTENA', location: 'Y', quantity: 9 }]).map(f => f.lote), ['A', 'B']);
});
t('controlado: bloqueado para operador (nada se escribe); el administrador sí lo ubica', async () => {
  const est = await escenario(); rol('operador');
  sumar(est, linea({ qty: 2 })); sumar(est, linea({ insumoId: 'morfina-c', nombre: 'MORFINA 10 MG', lote: 'M1', vence: '2027-03-31', qty: 2, controlado: true }));
  await assert.rejects(UB.ubicar(est), /controlado/); assert.strictEqual(movs().length, 0);
  await assert.rejects(UB.ubicarLinea(est, linea({ id: 'zz', insumoId: 'morfina-c', nombre: 'MORFINA 10 MG', lote: 'M1', qty: 1 }), { rol: 'operador' }), /controlado/, 'aunque la línea no lo diga, la ficha manda');
  assert.strictEqual(movs().length, 0);
  rol('superadmin'); const r = await UB.ubicar(est); assert.strictEqual(r.ok, 2); assert.strictEqual((await ver('Insumos', 'morfina-c')).quantity, 8); rol('operador');
});
t('etiqueta 100×60: nombre grande, ruta corta, código, QR a la derecha y Code 128 con ≥ 10 módulos libres por lado, todo en negrita ≥ 7 pt', async () => {
  const llam = []; let pag = 1, fuente = '', tam = 0;
  window.qrcode = function () { let txt = ''; return { addData: (x) => { txt = x; }, make() {}, getModuleCount: () => 25, isDark: (r, c) => (r + c + txt.length) % 3 === 0 }; };
  window.jspdf = { jsPDF: function () { return { setTextColor() {}, setDrawColor() {}, setFillColor() {}, addImage() {}, setLineWidth() {}, line() {}, addPage() { pag++; },
    setFont: (f, s) => { fuente = s; }, setFontSize: (s) => { tam = s; }, splitTextToSize: (t) => [t.slice(0, 40), t.slice(40)].filter(Boolean),
    text: (tx, x, y) => llam.push({ k: 'text', tx: [].concat(tx).join(' '), fuente, tam, pag, x, y }), rect: (x, y, w, h) => llam.push({ k: 'rect', x, y, w, h, pag }), output: () => ({ size: 1 }) }; } };
  const nodos = [{ codigo: 'ENF-M01-R2-B3', tipo: 'bandeja', n: 3, padre: 'ENF-M01-R2', nombre: 'Bandeja 3', ruta: 'Mueble 1 · Repisa 2 · Bandeja 3', bodegaId: 'zona-enfermeria' }, { codigo: 'ENF-M01', tipo: 'mueble', n: 1, nombre: 'Mueble 1', ruta: 'Mueble 1' }];
  const lista = Ub.etiquetas('Enfermería', nodos, 'zona-enfermeria'); assert.strictEqual(lista[0].ruta, 'Enfermería · Mueble 1 · Repisa 2 · Bandeja 3');
  assert.strictEqual(Ub.parseCodigo(lista[0].qr).codigo, 'ENF-M01-R2-B3', 'el QR lo entiende el lector'); assert.strictEqual(Ub.parseCodigo(lista[0].qr).bodegaId, 'zona-enfermeria');
  const r = await Ub.pdf(lista, 'x.pdf', { soloBlob: true }); assert.ok(r.blob); assert.strictEqual(pag, 2);
  const txt = llam.filter(x => x.k === 'text'); assert.ok(txt.every(x => x.fuente === 'bold' && x.tam >= 7));
  const g = Ub.disenoEtiqueta(lista[0]); assert.ok(g.nombre.pt >= 16 && g.nombre.lineas.length <= 2, 'nombre del lugar grande, hasta 2 líneas');
  assert.ok(txt.some(x => x.pag === 1 && x.tam === g.nombre.pt && x.tx.includes('MUEBLE 1 · REPISA 2'))); assert.ok(txt.some(x => x.tx === 'ENFERMERÍA'), 'ruta corta: la zona');
  assert.ok(txt.some(x => x.tx === 'ENF-M01-R2-B3' && x.tam >= 14));
  assert.ok(txt.filter(x => x.pag === 1 && x.x === 3).every(x => Ub.anchoTxt(x.tx, x.tam) <= 68 + 1e-9), 'el texto no invade el QR');
  for (const p of [1, 2]) {
    const rs = llam.filter(x => x.k === 'rect' && x.pag === p), bars = rs.filter(x => x.y === g.barras.y), qr = rs.filter(x => x.y !== g.barras.y);
    const x0 = Math.min(...bars.map(x => x.x)), x1 = Math.max(...bars.map(x => x.x + x.w)), mod = Math.min(...bars.map(x => x.w));
    assert.ok(x0 / mod >= 10 + 1 && (100 - x1) / mod >= 10 + 1, `zona libre página ${p}: ${(x0 / mod).toFixed(1)} / ${((100 - x1) / mod).toFixed(1)} módulos`);
    assert.ok(Math.abs(mod / (25.4 / 203) - Math.round(mod / (25.4 / 203))) < 1e-6, 'módulo entero en puntos de la impresora');
    assert.ok(qr.length > 50 && Math.min(...qr.map(x => x.x)) >= 75 && Math.max(...qr.map(x => x.y + x.h)) < g.barras.y - 2, 'QR a la derecha, sin pisar las barras');
  }
  const html = Ub.previaHTML(lista[0]); assert.ok(html.includes('ubi-etq__qr') && html.includes('ubi-etq__bar') && html.includes('MUEBLE 1 · REPISA 2'), 'vista previa con QR y barras');
  delete window.jspdf; delete window.qrcode;
});
t('4.356 Contenido habitual: negrita ≥ 7 pt bajo el nombre, solo si hay texto, sin pisar barras ni QR; PDF y vista previa iguales', async () => {
  const llam = []; let fuente = '', tam = 0;
  window.qrcode = function () { let txt = ''; return { addData: (x) => { txt = x; }, make() {}, getModuleCount: () => 25, isDark: (r, c) => (r + c + txt.length) % 3 === 0 }; };
  window.jspdf = { jsPDF: function () { return { setTextColor() {}, setDrawColor() {}, setFillColor() {}, addImage() {}, setLineWidth() {}, line() {}, addPage() {},
    setFont: (f, s) => { fuente = s; }, setFontSize: (s) => { tam = s; }, text: (tx, x, y) => llam.push({ k: 'text', tx: [].concat(tx).join(' '), fuente, tam, x, y }), rect: (x, y, w, h) => llam.push({ k: 'rect', x, y, w, h }), output: () => ({ size: 1 }) }; } };
  const nodo = { codigo: 'ENF-M01-R2-B3', tipo: 'bandeja', n: 3, padre: 'ENF-M01-R2', nombre: 'Bandeja 3', ruta: 'Mueble 1 · Repisa 2 · Bandeja 3', bodegaId: 'zona-enfermeria' };
  const sin = Ub.etiquetas('Enfermería', [nodo], 'zona-enfermeria')[0], con = Ub.etiquetas('Enfermería', [{ ...nodo, contenido: '  Gasas   y apósitos estériles de todos los tamaños disponibles  ' }], 'zona-enfermeria')[0];
  assert.strictEqual(sin.contenido, ''); assert.ok(con.contenido.length <= 40 && con.contenido.startsWith('Gasas y apósitos'), 'se limpia y recorta a 40');
  const g0 = Ub.disenoEtiqueta(sin), g1 = Ub.disenoEtiqueta(con); assert.strictEqual(g0.con, null, 'sin texto no hay línea'); assert.ok(g1.con && g1.con.pt >= 7);
  assert.deepStrictEqual([g1.barras, g1.qr, g1.nombre.y], [g0.barras, g0.qr, g0.nombre.y], 'no mueve barras, QR ni nombre');
  assert.ok(g1.con.y > g1.corta.y && g1.con.y < g1.barras.y - 2 && Ub.anchoTxt(g1.con.txt, g1.con.pt) <= 68 + 1e-9 && 3 + 68 < g1.qr.x, 'bajo el nombre, sin invadir QR ni barras');
  const largo = Ub.disenoEtiqueta(Ub.etiquetas('Enfermería', [{ ...nodo, contenido: 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW' }], 'z')[0]); assert.ok(largo.con.txt.endsWith('…') && Ub.anchoTxt(largo.con.txt, largo.con.pt) <= 68, 'si no cabe, recorta con …');
  await Ub.pdf([con], 'x.pdf', { soloBlob: true }); const t1 = llam.filter(x => x.k === 'text' && x.tx === g1.con.txt); assert.strictEqual(t1.length, 1); assert.ok(t1[0].fuente === 'bold' && t1[0].tam === g1.con.pt && t1[0].y === g1.con.y && t1[0].x === 3);
  assert.ok(llam.filter(x => x.k === 'rect').every(r => r.y >= g1.qr.y || r.y >= g1.barras.y), 'rects solo de QR y barras');
  llam.length = 0; await Ub.pdf([sin], 'y.pdf', { soloBlob: true }); assert.ok(!llam.some(x => x.k === 'text' && con.contenido && x.tx === con.contenido));
  assert.ok(Ub.previaHTML(con).includes(esc4(g1.con.txt)) && !Ub.previaHTML(sin).includes('Gasas'), 'vista previa igual al PDF');
  delete window.jspdf; delete window.qrcode;
  function esc4(x) { return x.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
});
// ---------------- 4.352 asistente: fórmula de nombres y códigos ----------------
t('asistente: mueble bajo con 2 puertas, 2 repisas (A, B) y 3 bandejas → ENF-M01-P2-RB-B3 y 19 etiquetas', () => {
  const p = Ub.planAsistente({ prefijo: 'ENF', bodegaId: 'z', existentes: [], clase: 'bajo', nombre: 'Estación de enfermería · Mueble bajo 1', puertas: 2, interiores: [{ repisas: 2, bandejas: 3 }] });
  assert.strictEqual(p.length, 1 + 2 + 4 + 12, 'cantidad de etiquetas = ubicaciones');
  const b = p.find(x => x.codigo === 'ENF-M01-P2-RB-B3'); assert.ok(b); assert.strictEqual(b.ruta, 'Estación de enfermería · Mueble bajo 1 · Puerta 2 · Repisa B · Bandeja 3');
  assert.deepStrictEqual(p.filter(x => x.tipo === 'puerta').map(x => x.nombre), ['Puerta 1', 'Puerta 2']);
  assert.deepStrictEqual(p.filter(x => x.padre === 'ENF-M01-P1').map(x => x.codigo + ' ' + x.nombre), ['ENF-M01-P1-RA Repisa A', 'ENF-M01-P1-RB Repisa B']);
  assert.ok(p.every(x => x.archivada === false && x.formula === 2 && x.medidas && x.medidas.ancho === null));
  const mas = Ub.planHijos({ padre: p.find(x => x.codigo === 'ENF-M01-P1'), tipo: 'repisa', cantidad: 1, existentes: p, prefijo: 'ENF', bodegaId: 'z' });
  assert.deepStrictEqual([mas[0].codigo, mas[0].nombre], ['ENF-M01-P1-RC', 'Repisa C'], 'el editor manual sigue la fórmula');
});
t('asistente: puertas distintas, sin puertas, mueble superior, estante con bandejas y cajonera con gavetas', () => {
  const d = Ub.planAsistente({ prefijo: 'ENF', bodegaId: 'z', existentes: [], clase: 'superior', nombre: '', puertas: 2, iguales: false, interiores: [{ repisas: 1 }, { repisas: 3, bandejas: 1, espacios: 2 }] });
  assert.strictEqual(d[0].nombre, 'Mueble superior 1'); assert.strictEqual(d[0].tipo, 'mueble');
  assert.deepStrictEqual(d.filter(x => x.tipo === 'repisa').map(x => x.codigo), ['ENF-M01-P1-RA', 'ENF-M01-P2-RA', 'ENF-M01-P2-RB', 'ENF-M01-P2-RC']);
  assert.ok(d.some(x => x.codigo === 'ENF-M01-P2-RC-B1-E2' && x.ruta.endsWith('Repisa C · Bandeja 1 · Espacio 2')));
  const s = Ub.planAsistente({ prefijo: 'ENF', bodegaId: 'z', existentes: d, clase: 'bajo', puertas: 0, interiores: [{ repisas: 2, cajones: 1, divisiones: 2 }] });
  assert.deepStrictEqual(s.map(x => x.codigo), ['ENF-M02', 'ENF-M02-RA', 'ENF-M02-RB', 'ENF-M02-C1', 'ENF-M02-C1-E1', 'ENF-M02-C1-E2']); assert.strictEqual(s[0].nombre, 'Mueble bajo 1');
  const e = Ub.planAsistente({ prefijo: 'ENF', bodegaId: 'z', existentes: [], clase: 'estante', niveles: 2, bandejas: 2 });
  assert.deepStrictEqual(e.map(x => x.codigo), ['ENF-E01', 'ENF-E01-RA', 'ENF-E01-RB', 'ENF-E01-RA-B1', 'ENF-E01-RA-B2', 'ENF-E01-RB-B1', 'ENF-E01-RB-B2']);
  const c = Ub.planAsistente({ prefijo: 'ENF', bodegaId: 'z', existentes: [], clase: 'cajonera', gavetas: 3, divisiones: 2, formula: { gaveta: 'Gaveta' } });
  assert.strictEqual(c.length, 1 + 3 + 6); assert.deepStrictEqual(c.filter(x => x.tipo === 'cajon').map(x => x.nombre), ['Gaveta 1', 'Gaveta 2', 'Gaveta 3']); assert.ok(c.some(x => x.codigo === 'ENF-M01-C3-E2'));
  const num = Ub.planAsistente({ prefijo: 'ENF', bodegaId: 'z', existentes: [], clase: 'estante', niveles: 2, formula: { repisaLetra: false, repisa: 'Nivel' } });
  assert.deepStrictEqual(num.slice(1).map(x => x.codigo + ' ' + x.nombre), ['ENF-E01-R1 Nivel 1', 'ENF-E01-R2 Nivel 2'], 'fórmula editable');
  assert.throws(() => Ub.planAsistente({ prefijo: 'ENF', existentes: [], clase: 'estante', niveles: 20, bandejas: 20, espacios: 2 }), /máximo 400/);
  assert.deepStrictEqual(Ub.pasosAsis({ clase: 'bajo', puertas: 2, iguales: false }), ['que', 'nombre', 'puertas', 'int-0', 'int-1', 'formula']);
  assert.deepStrictEqual(Ub.medidasDe({ ancho: '60,5', alto: '', fondo: -3 }), { ancho: 60.5, alto: null, fondo: null });
});
t('lector: códigos viejos y nuevos (con y sin guion, AIM, QR #u/)', () => {
  const casos = { 'ENF-M01-P2-RB-B3': 'ENF-M01-P2-RB-B3', ENFM01P2RBB3: 'ENF-M01-P2-RB-B3', ']C0ENF-E01-RA-B1-E2': 'ENF-E01-RA-B1-E2', 'enf-m01-c3-e2': 'ENF-M01-C3-E2',
    'ENF-M01-R2-B3': 'ENF-M01-R2-B3', ENFM01R2B3: 'ENF-M01-R2-B3', 'ENF-M01-P1-S2': 'ENF-M01-P1-S2', 'BS-A01-2': 'BS-A01-2', 'https://sarinventario.web.app/#u/zona-x/ENF-M01-P2-RB-B3': 'ENF-M01-P2-RB-B3' };
  Object.entries(casos).forEach(([leido, cod]) => assert.strictEqual((Ub.parseCodigo(leido) || {}).codigo, cod, leido));
  assert.strictEqual(L.clasificar('ENFM01P2RBB3').codigo, 'ENF-M01-P2-RB-B3'); assert.strictEqual(L.clasificar('ENF-M01-P2-RB-B3').clase, 'ubicacion');
  ['ENF-M01-RAA', 'BUL-M01-RA', 'ENF-M01-R'].forEach(x => assert.strictEqual(Ub.parseCodigo(x), null, x));
});

// ---------------- 4.351: conteo opcional antes de dejar ----------------
/** 30 GASA ya ubicadas en ENF-M01-R2 (máximo 30) y una operación nueva que deja 10 más, con `ref` como lo carga la pantalla. */
async function conUbicadas() {
  const est = await escenario(); rol('operador'); sumar(est, linea({ qty: 30 })); assert.strictEqual((await UB.ubicar(est)).ok, 1);
  const e2 = UB.nuevoEstado(est.ubicacion); sumar(e2, linea({ qty: 10 }));
  const f = (await PU.cargarUbicacion(e2.ubicacion)).find(x => x.nombre === 'GASA ESTERIL');
  e2.lineas[0].ref = { insumoId: f.insumoId, nombre: f.nombre, esperado: f.esperado, max: f.max }; e2.lineas[0].contado = '';
  assert.deepStrictEqual([f.esperado, f.max], [30, 30]); assert.ok(UB.muestraConteo(e2, e2.lineas[0]), 'ofrece el conteo');
  return { e2, enf: f.insumoId };
}
const enUb = async (e) => (await PU.cargarUbicacion(e.ubicacion)).find(x => x.nombre === 'GASA ESTERIL').esperado;
const tipos = () => movs().map(m => m.type);
t('4.351 Ubicar sin conteo: igual que hoy (sin consumo ni ajuste, solo el traspaso)', async () => {
  const { e2, enf } = await conUbicadas(), m0 = movs().length;
  const r = await UB.ubicar(e2); assert.strictEqual(r.ok, 1); assert.deepStrictEqual(r.errores, []);
  assert.strictEqual(movs().length, m0 + 1); assert.ok(!tipos().includes('CONSUMO_UBICACION')); assert.strictEqual(F.todos('Solicitudes_Ajuste').length, 0);
  assert.strictEqual(await enUb(e2), 40); assert.strictEqual((await ver('Insumos', enf)).quantity, 40); assert.ok(!e2.conteos);
});
t('4.351 Ubicar con conteo menor: primero CONSUMO_UBICACION (FEFO, Consumo) y después ubica; sin solicitud de reposición', async () => {
  const { e2, enf } = await conUbicadas(); e2.lineas[0].contado = 25;
  const r = await UB.ubicar(e2); assert.strictEqual(r.ok, 1, JSON.stringify(r.errores.map(x => x.mensaje)));
  const c = movs().filter(m => m.type === 'CONSUMO_UBICACION'); assert.strictEqual(c.length, 1);
  assert.deepStrictEqual([c[0].quantity, c[0].motivo, c[0].esperado, c[0].contado, c[0].bodegaDestino], [5, 'Consumo', 30, 25, 'CONSUMO']);
  assert.ok(c[0].id.startsWith('pdu-ubc-' + e2.opId + '-'));
  assert.strictEqual(await enUb(e2), 35, '30 − 5 consumidas + 10 dejadas'); assert.strictEqual((await ver('Insumos', enf)).quantity, 35);
  assert.strictEqual(F.todos('Solicitudes_Insumos').length, 0, 'justo está reponiendo: no se pide reposición');
  assert.strictEqual(e2.conteos[enf].tipo, 'consumo');
});
t('4.351 Ubicar con conteo mayor: solicitud de ajuste pendiente (sin tocar stock) y ubica', async () => {
  const { e2, enf } = await conUbicadas(); e2.lineas[0].contado = 33;
  const r = await UB.ubicar(e2); assert.strictEqual(r.ok, 1);
  const aj = F.todos('Solicitudes_Ajuste'); assert.strictEqual(aj.length, 1); assert.deepStrictEqual([aj[0].status, aj[0].cantidad, aj[0].esperado, aj[0].contado], ['pendiente', 3, 30, 33]);
  assert.ok(!tipos().includes('CONSUMO_UBICACION')); assert.strictEqual((await ver('Insumos', enf)).quantity, 40, 'el sobrante no suma: solo lo dejado');
  assert.strictEqual(await enUb(e2), 40); assert.strictEqual(F.todos('Solicitudes_Insumos').length, 0);
});
t('4.351 la ubicación cambió: no cuenta ni ubica, pide volver a contar', async () => {
  const { e2 } = await conUbicadas(); e2.lineas[0].ref.esperado = 28; e2.lineas[0].contado = 20;
  const r = await UB.ubicar(e2); assert.strictEqual(r.ok, 0); assert.ok(/cambió/.test(r.errores[0].mensaje));
  assert.ok(!tipos().includes('CONSUMO_UBICACION')); assert.strictEqual(await enUb(e2), 30); assert.strictEqual(e2.lineas[0].contado, ''); assert.strictEqual(e2.lineas[0].intentada, false);
});
t('4.351 reintento no duplica: corte en el conteo, error al ubicar y estado local perdido', async () => {
  const { e2, enf } = await conUbicadas(); e2.lineas[0].contado = 25;
  db.cortarRespuesta = true; const r1 = await UB.ubicar(e2); assert.strictEqual(r1.ok, 0); assert.ok(r1.errores[0].corte);
  const copia = JSON.parse(JSON.stringify(e2)); assert.ok(copia.lineas[0].intentada && !copia.conteos);
  copia.lineas[0].qty = 999; copia.lineas[0].intentada = false; const r2 = await UB.ubicar(copia); assert.strictEqual(r2.ok, 0, 'no hay 999 en la bodega');
  assert.strictEqual(copia.conteos[enf].tipo, 'consumo'); assert.ok(!UB.muestraConteo(copia, copia.lineas[0]), 'ya contado: no se ofrece de nuevo');
  delete copia.conteos; copia.lineas[0].qty = 10; const r3 = await UB.ubicar(copia); assert.strictEqual(r3.ok, 1, JSON.stringify(r3.errores.map(x => x.mensaje)));
  assert.strictEqual(movs().filter(m => m.type === 'CONSUMO_UBICACION').length, 1, 'un solo consumo'); assert.strictEqual((await ver('Insumos', enf)).quantity, 35); assert.strictEqual(await enUb(copia), 35);
});
t('4.351 Contar y reponer: contar cada producto es obligatorio (sin conteo no se confirma)', async () => {
  const { e2, enf } = await conUbicadas();
  assert.deepStrictEqual(PU.sinContar([{ contado: '' }, { contado: 0 }, { contado: 3 }, {}]).length, 2);
  const est = { ubicacion: e2.ubicacion, opId: 'oblig', filas: [{ insumoId: enf, nombre: 'GASA ESTERIL', esperado: 30, contado: '' }] };
  await assert.rejects(PU.confirmar(est), /Falta contar GASA ESTERIL/); assert.ok(!tipos().includes('CONSUMO_UBICACION'), 'vacío no se toma como 0');
  est.filas[0].contado = 0; const r = await PU.confirmar(est); assert.strictEqual(r.resultados[0].tipo, 'consumo'); assert.strictEqual(r.resultados[0].q, 30);
});

t('Bloque 4 LPN en Ubicar: actualiza ubicacionActual, bodegaActual e insumoId del BUL-... al ubicar/reubicar', async () => {
  const est = await escenario(); rol('operador');
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-009100'), {
    tipo: 'bulto', folio: 'BUL-2026-009100', codigoSAR: 'SAR-000013', insumoId: 'gasa-c', nombre: 'GASA ESTERIL',
    lote: 'L1', vence: '2027-01-31', bodega: 'Bodega Central', bodegaActual: 'Bodega Central', ubicacionActual: null,
    contenido: 20, inicial: 20, estado: 'CERRADA', historial: []
  });
  sumar(est, linea({ qty: 20, caja: { folio: 'BUL-2026-009100' } }));
  const r = await UB.ubicar(est);
  assert.strictEqual(r.ok, 1, JSON.stringify(r.errores.map(x => x.mensaje)));
  const b = await ver('Contadores', 'bulto-BUL-2026-009100');
  const destEnf = F.todos('Insumos').find(x => x.name === 'GASA ESTERIL' && x.location === 'Enfermería');
  assert.ok(destEnf, 'debe existir ficha en Enfermería');
  assert.strictEqual(b.bodega, 'Enfermería');
  assert.strictEqual(b.bodegaActual, 'Enfermería');
  assert.deepStrictEqual(b.ubicacionActual, { codigo: 'ENF-M01-R2', ruta: 'Mueble 1 · Repisa 2' });
  assert.strictEqual(b.insumoId, destEnf.id);
  const tr = b.historial[b.historial.length - 1];
  assert.strictEqual(tr.accion, 'TRASLADO');
  assert.strictEqual(tr.de, 'Bodega Central');
  assert.strictEqual(tr.a, 'Enfermería');
  assert.deepStrictEqual(tr.ubicacionA, { codigo: 'ENF-M01-R2', ruta: 'Mueble 1 · Repisa 2' });
  // Reubicar el bulto hacia otra bodega con estante (Bodega Transitoria · Estante 1): actualiza bodegaActual, ubicacionActual e insumoId
  await setDoc(doc(db, 'Bodegas', 'trans'), { name: 'Bodega Transitoria', prefijo: 'BT', usaEstantes: true, isActive: true });
  const pBT = Ub.planContenedor({ prefijo: 'BT', bodegaId: 'trans', tipo: 'estante', nombre: 'Estante BT', repisas: 1, existentes: [] });
  await Ub.crear('trans', pBT);
  const eReloc = UB.nuevoEstado(await UB.resolverUbicacion('BT-E01-R1'));
  sumar(eReloc, linea({ insumoId: b.insumoId, bodegaOrigen: 'Enfermería', qty: 20, caja: { folio: 'BUL-2026-009100', ubicacionOrigen: 'ENF-M01-R2' } }));
  const r2 = await UB.ubicar(eReloc);
  assert.strictEqual(r2.ok, 1, JSON.stringify(r2.errores.map(x => x.mensaje)));
  const b2 = await ver('Contadores', 'bulto-BUL-2026-009100');
  assert.strictEqual(b2.bodegaActual, 'Bodega Transitoria');
  assert.strictEqual(b2.insumoId, 'gasa-t');
  assert.deepStrictEqual(b2.ubicacionActual, { codigo: 'BT-E01-R1', ruta: 'Estante BT · Repisa 1' });
  const B = require(R + 'bultos.js'), T = require(R + 'traspaso-bodegas.js');
  const readBack = await B.leerLeido('BUL-2026-009100');
  assert.strictEqual(readBack.b.bodegaActual, 'Bodega Transitoria');
  assert.deepStrictEqual(readBack.b.ubicacionActual, { codigo: 'BT-E01-R1', ruta: 'Estante BT · Repisa 1' });
  const v = T.validarBodegaBultoTraspaso(readBack.b, '');
  assert.strictEqual(v.bodega, 'Bodega Transitoria');
  assert.strictEqual(v.ubicacion, 'Estante BT · Repisa 1');
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK    ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); } finally { db.cortarRespuesta = false; } }
  console.log(`\n${n} OK, ${mal} FALLA`); process.exit(mal ? 1 : 0);
})();
