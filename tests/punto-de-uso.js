/* Punto de uso (punto-de-uso.js + ubicaciones.js + ubicar.js; DECISIONES 4.346). Uso: node tests/punto-de-uso.js
   Zona de uso con mueble → puerta → estante; Ubicar fija el máximo; conteo con faltante → CONSUMO_UBICACION por FEFO (ficha y
   asignación en la misma tx, esConsumo lo cuenta); Vencido/Pérdida no son consumo; sobrante → solicitud de ajuste sin tocar stock;
   reposición: UNA solicitud NUEVA por zona y día con máximo − contado − pendiente; reintento no duplica; «Reponer» exige producto y
   lote despachado, suma la asignación y cierra la línea en la misma tx, idempotente. */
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
const Ub = require(R + 'ubicaciones.js'), UB = require(R + 'ubicar.js'), P = require(R + 'punto-de-uso.js');
const { doc, setDoc, getDoc } = F, db = F.db;
const ver = async (col, id) => { const s = await getDoc(doc(db, col, id)); return s.exists() ? s.data() : null; };
const movs = () => F.todos('Historial_Movimientos');

let n = 0, mal = 0; const pruebas = []; const t = (nombre, f) => pruebas.push([nombre, f]);
const ctx = {};

t('códigos: puerta (P, «Puerta A») y estante (S) dentro de mueble; el lector los reconoce con y sin guion', () => {
  const m = Ub.planContenedor({ prefijo: 'EST', bodegaId: 'z', tipo: 'mueble', repisas: 0, existentes: [] })[0];
  const [pa, pb] = Ub.planHijos({ padre: m, tipo: 'puerta', cantidad: 2, existentes: [m], prefijo: 'EST', bodegaId: 'z' });
  assert.deepStrictEqual([pa.codigo, pa.nombre, pb.nombre], ['EST-M01-P1', 'Puerta A', 'Puerta B']);
  const [s1] = Ub.planHijos({ padre: pa, tipo: 'estanten', cantidad: 1, existentes: [m, pa, pb], prefijo: 'EST', bodegaId: 'z' });
  assert.strictEqual(s1.codigo, 'EST-M01-P1-S1'); assert.strictEqual(s1.ruta, 'Mueble 1 · Puerta A · Estante 1');
  const [b1] = Ub.planHijos({ padre: s1, tipo: 'bandeja', cantidad: 1, existentes: [m, pa, pb, s1], prefijo: 'EST', bodegaId: 'z' });
  assert.strictEqual(b1.codigo, 'EST-M01-P1-S1-B1');
  assert.strictEqual(Ub.parseCodigo('EST-M01-P1-S1').codigo, 'EST-M01-P1-S1'); assert.strictEqual(Ub.parseCodigo('ESTM01P1S1B1').codigo, 'EST-M01-P1-S1-B1');
  assert.strictEqual(Ub.parseCodigo('ENF-M01-R2-B3-E1').codigo, 'ENF-M01-R2-B3-E1', 'los antiguos no cambian');
  assert.strictEqual(Ub.prefijoLibre('Estación de enfermería', ['EST']), 'EE');
});

t('zona de uso «Estación de enfermería» con nombre libre → Mueble 1 → Puerta A → Estante 1 (repone la Transitoria)', async () => {
  await setDoc(doc(db, 'Bodegas', 'central'), { name: 'Bodega Central', prefijo: 'BS', isActive: true });
  await setDoc(doc(db, 'Bodegas', 'trans'), { name: 'Bodega Transitoria', isActive: true });
  const z = await Ub.crearZona('Estación de enfermería', {});
  assert.strictEqual(z.id, 'zona-estacion-de-enfermeria'); assert.strictEqual(z.type, 'uso'); assert.strictEqual(z.abasteceId, 'trans'); assert.strictEqual(z.prefijo, 'EST');
  assert.strictEqual((await Ub.crearZona('estación de enfermería')).id, z.id, 'no se duplica');
  const m = Ub.planContenedor({ prefijo: z.prefijo, bodegaId: z.id, tipo: 'mueble', repisas: 0, existentes: [] });
  const pa = Ub.planHijos({ padre: m[0], tipo: 'puerta', cantidad: 1, existentes: m, prefijo: z.prefijo, bodegaId: z.id });
  const s1 = Ub.planHijos({ padre: pa[0], tipo: 'estanten', cantidad: 1, existentes: m.concat(pa), prefijo: z.prefijo, bodegaId: z.id });
  await Ub.crear(z.id, m.concat(pa, s1));
  ctx.z = z; ctx.u = await UB.resolverUbicacion('EST-M01-P1-S1');
  assert.strictEqual(ctx.u.ruta, 'Mueble 1 · Puerta A · Estante 1'); assert.strictEqual(ctx.u.bodegaNombre, 'Estación de enfermería');
});

t('Ubicar 10 desde la Transitoria fija el máximo en 10 (doc mx_, sin cantidad ni lote)', async () => {
  await setDoc(doc(db, 'Insumos', 'gasa-t'), { name: 'GASA ESTERIL', location: 'Bodega Transitoria', quantity: 30, criticalLimit: 5, batches: [{ batch: 'L1', quantity: 6, expirationDate: '2027-01-31' }, { batch: 'L2', quantity: 24, expirationDate: '2028-01-31' }] });
  const est = UB.nuevoEstado(ctx.u);
  est.lineas = [{ id: 'a1', tipo: 'bodega', insumoId: 'gasa-t', nombre: 'GASA ESTERIL', lote: 'L1', vence: '2027-01-31', qty: 6 }, { id: 'a2', tipo: 'bodega', insumoId: 'gasa-t', nombre: 'GASA ESTERIL', lote: 'L2', vence: '2028-01-31', qty: 4 }];
  const r = await UB.ubicar(est, { rol: 'operador' }); assert.strictEqual(r.ok, 2, JSON.stringify(r.errores));
  const fz = F.todos('Insumos').find(x => x.location === 'Estación de enfermería'); ctx.fz = fz.id;
  assert.strictEqual(fz.quantity, 10);
  const mx = await ver('Asignaciones_Ubicacion', UB.idMaximo(ctx.z.id, 'EST-M01-P1-S1', fz.id));
  assert.strictEqual(mx.max, 10); assert.strictEqual(mx.modelo, 'maximo'); assert.strictEqual(mx.cantidad, undefined);
  const filas = await P.cargarUbicacion(ctx.u); assert.strictEqual(filas.length, 1); assert.strictEqual(filas[0].esperado, 10); assert.strictEqual(filas[0].max, 10);
});

t('contar 9 → CONSUMO_UBICACION 1 u. del lote que vence antes; ficha y asignación bajan juntas; esConsumo lo cuenta', async () => {
  const est = P.nuevo('contar', ctx.u); est.filas = (await P.cargarUbicacion(ctx.u)).map(f => ({ ...f, contado: 9 }));
  const r = await P.confirmar(est); assert.strictEqual(r.errores.length, 0, JSON.stringify(r.errores));
  assert.strictEqual(r.resultados[0].tipo, 'consumo'); assert.strictEqual(r.resultados[0].q, 1);
  const m = movs().find(x => x.type === 'CONSUMO_UBICACION'); assert.ok(m); assert.strictEqual(m.batch, 'L1'); assert.strictEqual(m.bodegaDestino, 'CONSUMO'); assert.strictEqual(m.delta, -1);
  assert.strictEqual(window.SAR_Mov.esConsumo(m), true); assert.strictEqual(window.SAR_Mov.consumoDe(m), 1);
  const fz = await ver('Insumos', ctx.fz); assert.strictEqual(fz.quantity, 9); assert.strictEqual(fz.batches.find(b => b.batch === 'L1').quantity, 5);
  const a1 = await ver('Asignaciones_Ubicacion', UB.idAsignacion(ctx.z.id, 'EST-M01-P1-S1', ctx.fz, 'L1')); assert.strictEqual(a1.cantidad, 5);
  // reposición: UNA solicitud NUEVA de la zona del día, 10 − 9 − 0 = 1
  assert.ok(r.solicitud); const s = await ver('Solicitudes_Insumos', r.solicitud.id);
  assert.strictEqual(s.estado, 'NUEVA'); assert.strictEqual(s.zonaId, ctx.z.id); assert.strictEqual(s.lineas.length, 1);
  assert.strictEqual(s.lineas[0].cantidad, 1); assert.strictEqual(s.lineas[0].ubicacionId, 'EST-M01-P1-S1'); assert.strictEqual(s.conteo.estado, 'aplicado', 'bodega no vuelve a descontar');
  assert.deepStrictEqual(s.conteo.items[0], { k: `EST-M01-P1-S1|${ctx.fz}`, n: 'GASA ESTERIL', sis: 10, obj: 10, contado: 9 });
  // doble clic / reintento: mismo opId → nada nuevo; reposición igual
  const r2 = await P.confirmar(est); assert.strictEqual(r2.errores.length, 0);
  est.hechas = {}; const r3 = await P.confirmar(est); assert.ok(r3.resultados[0].ya, 'la tx ve el movimiento ya escrito');
  assert.strictEqual(movs().filter(x => x.type === 'CONSUMO_UBICACION').length, 1); assert.strictEqual((await ver('Insumos', ctx.fz)).quantity, 9);
  assert.strictEqual(F.todos('Solicitudes_Insumos').length, 1); assert.strictEqual((await ver('Solicitudes_Insumos', r.solicitud.id)).lineas[0].cantidad, 1);
  ctx.sol = r.solicitud.id;
});

t('otro conteo el mismo día (8, motivo Vencido): DESCARTE_VENCIDO no es consumo; la misma solicitud se actualiza a 10 − 8 = 2', async () => {
  const est = P.nuevo('contar', ctx.u); est.filas = (await P.cargarUbicacion(ctx.u)).map(f => ({ ...f, contado: 8, motivo: 'vencido' }));
  const r = await P.confirmar(est); assert.strictEqual(r.errores.length, 0, JSON.stringify(r.errores));
  const m = movs().find(x => x.type === 'DESCARTE_VENCIDO'); assert.ok(m); assert.strictEqual(window.SAR_Mov.esConsumo(m), false); assert.strictEqual(m.bodegaDestino, 'MERMA');
  assert.strictEqual(r.solicitud.id, ctx.sol); assert.strictEqual(F.todos('Solicitudes_Insumos').length, 1);
  assert.strictEqual((await ver('Solicitudes_Insumos', ctx.sol)).lineas[0].cantidad, 2);
  const est2 = P.nuevo('contar', ctx.u); est2.filas = (await P.cargarUbicacion(ctx.u)).map(f => ({ ...f, contado: 7, motivo: 'perdida' }));
  await P.confirmar(est2); const mp = movs().find(x => x.type === 'merma_inventario'); assert.ok(mp); assert.strictEqual(window.SAR_Mov.esConsumo(mp), false);
  assert.strictEqual((await ver('Solicitudes_Insumos', ctx.sol)).lineas[0].cantidad, 3);
});

t('sobrante (contado 9 con 7 ubicadas) → solicitud de ajuste pendiente; el stock y la asignación no cambian', async () => {
  const antes = (await ver('Insumos', ctx.fz)).quantity;
  const est = P.nuevo('contar', ctx.u); est.filas = (await P.cargarUbicacion(ctx.u)).map(f => ({ ...f, contado: 9 }));
  const r = await P.confirmar(est); assert.strictEqual(r.resultados[0].tipo, 'sobrante');
  const aj = F.todos('Solicitudes_Ajuste'); assert.strictEqual(aj.length, 1); assert.strictEqual(aj[0].status, 'pendiente'); assert.strictEqual(aj[0].cantidad, 2); assert.strictEqual(aj[0].requester, 'ba@sar.cl');
  assert.strictEqual((await ver('Insumos', ctx.fz)).quantity, antes); assert.strictEqual((await P.cargarUbicacion(ctx.u))[0].esperado, 7);
  est.hechas = {}; await P.confirmar(est); assert.strictEqual(F.todos('Solicitudes_Ajuste').length, 1, 'reintento no duplica');
  assert.strictEqual((await ver('Solicitudes_Insumos', ctx.sol)).lineas[0].cantidad, 1, '10 − 9 contado');
});

t('pendiente ya pedido se resta (puro) y aReponer nunca es negativo', () => {
  const sols = [{ id: 'A', estado: 'LISTA', lineas: [{ k: 'X|i', cantidad: 3, seleccion: [{ insumoId: 't', clave: 'L1|', qty: 3 }], movidos: ['t|L1|'], repuesto: { 't|L1|': 1 } }] }, { id: 'B', estado: 'NUEVA', lineas: [{ k: 'X|i', cantidad: 2 }] }];
  assert.strictEqual(P.pendientePedido(sols, 'X|i', 'B'), 2); assert.strictEqual(P.pendientePedido(sols, 'X|i', ''), 4);
  assert.strictEqual(P.aReponer(10, 9, 2), 0); assert.strictEqual(P.aReponer(10, 5, 2), 3);
  assert.deepStrictEqual(P.planFaltante([{ id: 'b', lote: 'L2', vence: '2028-01-01', cantidad: 5 }, { id: 'a', lote: 'L1', vence: '2027-01-01', cantidad: 2 }], 3).map(x => [x.id, x.q]), [['a', 2], ['b', 1]]);
});

t('Reponer: lo despachado queda por reponer; producto o lote distinto no deja; el correcto suma la asignación y cierra la línea (idempotente)', async () => {
  // bodega despacha y recibe en la zona 1 u. del lote L2 desde la Transitoria (lo que hace solicitudes-insumos.js)
  const s0 = await ver('Solicitudes_Insumos', ctx.sol), g = 'gasa-t|L2|2028-01-31', ls = s0.lineas.map(l => ({ ...l, seleccion: [{ insumoId: 'gasa-t', clave: 'L2|2028-01-31', lote: 'L2', vence: '2028-01-31', qty: 1, bodega: 'Bodega Transitoria' }], movidos: [g], recibidos: [] }));
  await setDoc(doc(db, 'Solicitudes_Insumos', ctx.sol), { ...s0, estado: 'LISTA', lineas: ls });
  let pend = await P.pendientesEn(ctx.u); assert.strictEqual(pend.length, 1); assert.strictEqual(pend[0].pend, 1); assert.strictEqual(pend[0].lote, 'L2');
  assert.match(P.elegirPendiente(pend, { nombre: 'SUERO', lote: 'S1' }).error, /no está por reponer/);
  assert.match(P.elegirPendiente(pend, { nombre: 'GASA ESTERIL', lote: 'L1' }).error, /no es el despachado/);
  const est = P.nuevo('reponer', ctx.u), p = P.elegirPendiente(pend, { nombre: 'GASA ESTERIL', lote: 'L2' }).p;
  await assert.rejects(P.reponer(est, p, 1, 'r1'), /en camino/, 'sin recibir aún no se ubica');
  // recibido en la zona: el stock ya está en la ficha de la zona (traspaso hecho por «Recibido»)
  const fz = await ver('Insumos', ctx.fz); await setDoc(doc(db, 'Insumos', ctx.fz), { ...fz, quantity: fz.quantity + 1, batches: fz.batches.map(b => (b.batch === 'L2' ? { ...b, quantity: b.quantity + 1 } : b)) });
  await setDoc(doc(db, 'Solicitudes_Insumos', ctx.sol), { ...s0, estado: 'ENTREGADA', lineas: ls.map(l => ({ ...l, recibidos: [g] })) });
  pend = await P.pendientesEn(ctx.u); const p2 = P.elegirPendiente(pend, { nombre: 'GASA ESTERIL' }).p;
  const a0 = (await P.cargarUbicacion(ctx.u))[0].esperado, q0 = (await ver('Insumos', ctx.fz)).quantity;
  await assert.rejects(P.reponer(est, p2, 2, 'r0'), /quedan 1/);
  const r = await P.reponer(est, p2, 1, 'r1'); assert.strictEqual(r.tipo, 'ubicacion');
  assert.strictEqual((await P.cargarUbicacion(ctx.u))[0].esperado, a0 + 1); assert.strictEqual((await ver('Insumos', ctx.fz)).quantity, q0, 'el stock ya entró al recibir');
  const h = movs().find(x => x.id === `ubic-${est.opId}-r1`); assert.ok(h); assert.strictEqual(h.type, 'UBICACION'); assert.strictEqual(h.ubicacion, 'EST-M01-P1-S1');
  assert.strictEqual((await ver('Solicitudes_Insumos', ctx.sol)).lineas[0].repuesto[g], 1);
  assert.strictEqual((await P.pendientesEn(ctx.u)).length, 0);
  const r2 = await P.reponer(est, p2, 1, 'r1'); assert.ok(r2.ya, 'doble clic no duplica');
  assert.strictEqual((await P.cargarUbicacion(ctx.u))[0].esperado, a0 + 1);
  assert.strictEqual((await ver('Asignaciones_Ubicacion', UB.idMaximo(ctx.z.id, 'EST-M01-P1-S1', ctx.fz))).max, 10, 'reponer no cambia el máximo');
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK    ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); } }
  console.log(`\n${n} OK, ${mal} FALLA`); process.exit(mal ? 1 : 0);
})();
