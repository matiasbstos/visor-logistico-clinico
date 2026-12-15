/* Registro único de movimiento (movimientos.js, DECISIONES 4.325). Uso: node tests/movimientos.js
   registrar rechaza movimientos incompletos sin escribir; catálogo; deltaDe (con y sin delta); esConsumo/consumoDe; porBodega. */
'use strict';
const assert = require('assert'), path = require('path');
const { crear } = require('./apoyo/fsmem.js');
const F = crear();
globalThis.window = globalThis;
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = { currentUser: { email: 'ba@sar.cl' } };
const M = require(path.join(__dirname, '..', 'movimientos.js'));
let n = 0, mal = 0;
function t(nombre, fn) { try { fn(); n++; console.log('OK    ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + e.message); } }
const tx = () => { const ops = []; return { ops, set: (r, d) => ops.push([r, d]) }; };
const base = () => ({ type: 'INGRESO_OC', efecto: 'STOCK', insumoId: 'i1', insumoName: 'GASA', delta: 10, quantity: 10, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega Central' });

t('registrar: un movimiento completo se escribe con fecha del servidor, user de la sesión y origin/dest/item', () => {
  const x = tx(), ref = M.registrar(x, { ...base(), oc: '1298355-1-CM26' });
  assert.strictEqual(x.ops.length, 1); const d = x.ops[0][1];
  assert.ok(ref && ref.path.startsWith('Historial_Movimientos/'));
  assert.strictEqual(d.user, 'ba@sar.cl'); assert.ok(d.date); assert.strictEqual(d.origin, 'PROVEEDOR'); assert.strictEqual(d.dest, 'Bodega Central'); assert.strictEqual(d.item, 'GASA');
  assert.ok(!('ref' in d) && !('id' in d));
});
t('registrar: id fijo (m.id) y referencia dada (m.ref)', () => {
  const x = tx(); assert.strictEqual(M.registrar(x, { ...base(), id: 'ing-abc' }).path, 'Historial_Movimientos/ing-abc');
  const r = F.doc(F.db, 'Historial_Movimientos', 'lev-1'); assert.strictEqual(M.registrar(x, { ...base(), ref: r }), r);
});
t('registrar: rechaza incompletos y NO escribe', () => {
  const casos = [
    [{ type: 'NO_EXISTE' }, /catálogo/], [{ type: undefined }, /catálogo/], [{ efecto: undefined }, /efecto/], [{ efecto: 'OTRO' }, /efecto/], [{ efecto: 'INFO' }, /no corresponde/],
    [{ insumoId: '' }, /insumoId/], [{ insumoId: undefined }, /insumoId/], [{ insumoName: '  ' }, /insumoName/], [{ delta: '10' }, /delta/], [{ delta: NaN }, /delta/], [{ delta: undefined }, /delta/],
    [{ quantity: undefined }, /quantity/], [{ quantity: -1 }, /quantity/], [{ bodegaOrigen: '' }, /bodegaOrigen/], [{ bodegaDestino: undefined }, /bodegaDestino/],
    [{ delta: -10 }, /solo suma/], [{ lotes: 'x' }, /lotes/], [{ lotes: Array(201).fill({}) }, /lotes/]
  ];
  casos.forEach(([cambio, re]) => { const x = tx(); assert.throws(() => M.registrar(x, { ...base(), ...cambio }), re, JSON.stringify(cambio)); assert.strictEqual(x.ops.length, 0, 'escribió: ' + JSON.stringify(cambio)); });
  const x = tx(); assert.throws(() => M.registrar(x, { type: 'SALIDA_SOLICITUD', efecto: 'STOCK', insumoId: 'a', insumoName: 'A', delta: 3, quantity: 3, bodegaOrigen: 'Box', bodegaDestino: 'SERVICIO:X' }), /solo resta/);
  assert.throws(() => M.registrar(x, { type: 'REASIGNA_LOTE', efecto: 'INFO', insumoId: 'a', insumoName: 'A', delta: 1, quantity: 1, bodegaOrigen: 'Box', bodegaDestino: 'Box' }), /INFO tiene delta 0/);
  assert.throws(() => M.registrar(null, base()), /transacción/);
  assert.strictEqual(x.ops.length, 0);
});
t('registrar: sin sesión ni user no escribe', () => {
  const a = window.firebaseAuth; window.firebaseAuth = null; const x = tx();
  try { assert.throws(() => M.registrar(x, base()), /user/); assert.strictEqual(x.ops.length, 0); M.registrar(x, { ...base(), user: 'otro@sar.cl' }); assert.strictEqual(x.ops[0][1].user, 'otro@sar.cl'); } finally { window.firebaseAuth = a; }
});
t('registrar: traspaso = delta 0 con deltaOrigen −q y deltaDestino +q (que sumen delta)', () => {
  const tr = { type: 'traspaso', efecto: 'STOCK', insumoId: 'i1', insumoName: 'GASA', delta: 0, quantity: 5, deltaOrigen: -5, deltaDestino: 5, bodegaOrigen: 'Bodega Central', bodegaDestino: 'Box' };
  const x = tx(); M.registrar(x, tr); assert.strictEqual(x.ops.length, 1);
  assert.throws(() => M.registrar(tx(), { ...tr, delta: 5 }), /traspaso tiene delta 0/);
  assert.throws(() => M.registrar(tx(), { ...tr, deltaDestino: 4 }), /igual a delta/);
  assert.throws(() => M.registrar(tx(), { ...tr, deltaDestino: undefined }), /deltaOrigen y deltaDestino/);
});
t('registrar: undefined se quita (Firestore no los acepta) y el lote numérico pasa a texto; tope de campos', () => {
  const x = tx(); M.registrar(x, { ...base(), oc: undefined, batch: 123 }); const d = x.ops[0][1]; assert.ok(!('oc' in d)); assert.strictEqual(d.batch, '123');
  const muchos = {}; for (let i = 0; i < 45; i++) muchos['c' + i] = i; assert.throws(() => M.registrar(tx(), { ...base(), ...muchos }), /campos/);
});
t('catálogo: tipos con signo, clase y nombre; incluye los nuevos', () => {
  ['REASIGNA_LOTE', 'APERTURA_CAJA', 'ETIQUETA_UNI', 'CORRECCION_INGRESO', 'REINICIO_TOTAL', 'DESCARTE_VENCIDO', 'INGRESO_LEVANTAMIENTO'].forEach(k => assert.ok(M.tipos[k], k));
  Object.entries(M.tipos).forEach(([k, v]) => { assert.ok([1, -1, 0, 'firmado', 'traspaso'].includes(v.signo), k); assert.ok(['ingreso', 'consumo', 'traspaso', 'ajuste', 'merma', 'prestamo', 'info'].includes(v.clase), k); assert.ok(v.nombre, k); assert.ok(M.EFECTOS.includes(v.efecto), k); assert.ok(/^[A-Za-z_ ]{1,40}$/.test(k), 'tipo que la regla no acepta: ' + k); });
  assert.strictEqual(M.clase({ type: 'merma_inventario' }), 'merma'); assert.strictEqual(M.clase({ type: 'DEVOLUCION_PRESTAMO' }), 'prestamo'); assert.strictEqual(M.clase({ type: 'traspaso' }), 'traspaso'); assert.strictEqual(M.clase({ type: '??' }), 'otro');
  assert.strictEqual(M.tipos.RESERVA_ACTA.efecto, 'RESERVA'); assert.strictEqual(M.tipos.REASIGNA_LOTE.efecto, 'INFO');
  assert.ok(M.esFicticia('PROVEEDOR') && M.esFicticia('SERVICIO:Urgencia') && M.esFicticia('CENTRO:CESFAM') && !M.esFicticia('Bodega Central'));
  assert.deepStrictEqual(M.extremos(-3, 'Box', 'AJUSTE'), { bodegaOrigen: 'Box', bodegaDestino: 'AJUSTE' }); assert.deepStrictEqual(M.extremos(3, 'Box', 'AJUSTE'), { bodegaOrigen: 'AJUSTE', bodegaDestino: 'Box' });
});
t('deltaDe: usa delta; sin delta lo deduce por tipo (LEV entra, devolución de bandeja «entrada» suma)', () => {
  assert.strictEqual(M.deltaDe({ type: 'INGRESO_OC', quantity: 9, delta: 7 }), 7);
  assert.strictEqual(M.deltaDe({ type: 'INGRESO_LEVANTAMIENTO', quantity: 12 }), 12);
  assert.strictEqual(M.deltaDe({ type: 'entrada', tipoAccion: 'ENTRADA', quantity: 4 }), 4);
  assert.strictEqual(M.deltaDe({ type: 'SALIDA_SOLICITUD', quantity: 4 }), -4);
  assert.strictEqual(M.deltaDe({ type: 'AJUSTE_CRITICO', quantity: -3 }), -3);
  assert.strictEqual(M.deltaDe({ type: 'toma_inventario', quantity: 8 }), 8);
  assert.strictEqual(M.deltaDe({ type: 'traspaso', quantity: 8 }), 0);
  assert.strictEqual(M.deltaDe({ type: 'ENTREGA_ACTA', quantity: 10, sinRespaldo: 4 }), -6);
  assert.strictEqual(M.deltaDe({ type: 'ANULACION_ACTA', quantity: 10, devueltoStock: 6 }), 6);
  assert.strictEqual(M.deltaDe({ type: 'salida', tipoAccion: 'ARQUEO_PARCIAL', quantity: 2 }), 0);
  assert.strictEqual(M.deltaDe({ type: 'EDICION_ACTA', quantity: 3 }), 0, 'acta de oxígeno antigua: quantity = n.º de balones');
  assert.strictEqual(M.deltaDe({ type: 'CAMBIO_CONTROLADO', quantity: -2, origen: 'EDITAR_INSUMO' }), -2);
  assert.strictEqual(M.deltaDe({ type: 'DESCONOCIDO', quantity: 5 }), 0);
  const V = require(path.join(__dirname, '..', 'vida-producto.js')); assert.strictEqual(V.deltaDe({ type: 'INGRESO_LEVANTAMIENTO', quantity: 3 }), 3);
});
t('esConsumo / consumoDe (Raj): acta + solicitud + despacho − retorno − anulación de acta; mermas y préstamos aparte', () => {
  const movs = [{ type: 'ENTREGA_ACTA', quantity: 10 }, { type: 'SALIDA_SOLICITUD', quantity: 5, delta: -5 }, { type: 'DESPACHO_BANDEJA', quantity: 4 }, { type: 'RETORNO_BANDEJA', quantity: 1 }, { type: 'ANULACION_ACTA', quantity: 3 },
    { type: 'merma_inventario', quantity: 7 }, { type: 'DEVOLUCION_PRESTAMO', quantity: 2 }, { type: 'traspaso', quantity: 9 }, { type: 'salida', tipoAccion: 'ARQUEO_PARCIAL', quantity: 1 }];
  assert.deepStrictEqual(movs.map(M.esConsumo), [true, true, true, true, true, false, false, false, false]);
  assert.strictEqual(movs.reduce((s, m) => s + M.consumoDe(m), 0), 10 + 5 + 4 - 1 - 3);
});
t('porBodega: traspaso −q/+q; entrada a la real; salida desde la real; antiguo sin bodega = «—»', () => {
  assert.deepStrictEqual(M.porBodega({ type: 'traspaso', delta: 0, deltaOrigen: -5, deltaDestino: 5, bodegaOrigen: 'Central', bodegaDestino: 'Box' }), [{ bodega: 'Central', delta: -5 }, { bodega: 'Box', delta: 5 }]);
  assert.deepStrictEqual(M.porBodega({ type: 'INGRESO_OC', delta: 7, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Central' }), [{ bodega: 'Central', delta: 7 }]);
  assert.deepStrictEqual(M.porBodega({ type: 'SALIDA_SOLICITUD', delta: -2, bodegaOrigen: 'Box', bodegaDestino: 'SERVICIO:Urgencia' }), [{ bodega: 'Box', delta: -2 }]);
  assert.deepStrictEqual(M.porBodega({ type: 'AJUSTE_CRITICO', quantity: -3 }), [{ bodega: '—', delta: -3 }]);
  assert.deepStrictEqual(M.porBodega({ type: 'REASIGNA_LOTE', delta: 0, bodegaOrigen: 'Box', bodegaDestino: 'Box' }), []);
});
t('firestore.rules: movOk acepta lo que escribe registrar (60 campos, bodegas, efecto, deltas por bodega, saldos)', () => {
  const r = require('fs').readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8'), b = r.slice(r.indexOf('function movOk'), r.indexOf('function tipoEnfermero'));
  assert.strictEqual(M.MAX_CAMPOS, 45, 'tope de las reglas publicadas hoy'); assert.ok(/d\.keys\(\)\.size\(\) <= (\d+)/.test(b) && Number(RegExp.$1) >= M.MAX_CAMPOS);
  assert.ok(b.includes("d.deltaOrigen + d.deltaDestino == d.get('delta', 0)"));
  assert.ok(r.includes("!request.resource.data.keys().hasAny(['deltaOrigen', 'deltaDestino', 'revierteA'])")); ['bodegaOrigen', 'bodegaDestino', 'deltaOrigen', 'deltaDestino', 'saldoAntes', 'saldoDespues', 'revierteA', "d.efecto in ['STOCK', 'RESERVA', 'INFO']"].forEach(k => assert.ok(b.includes(k), k));
  assert.ok(/allow delete: if false;/.test(r.slice(r.indexOf('match /Historial_Movimientos/'))));
});
t('Bloque 3: bultos, ubicacionOrigen/Destino y oc cumplen MAX_CAMPOS = 45 y movOk', () => {
  const x = tx();
  M.registrar(x, {
    type: 'traspaso', efecto: 'STOCK', insumoId: 'i1', insumoName: 'APOSITO', delta: 0,
    deltaOrigen: -10, deltaDestino: 10, quantity: 10, bodegaOrigen: 'Bodega Central', bodegaDestino: 'Bodega CAM',
    document: 'TRA-2026-00001', documento: 'TRA-2026-00001', batch: 'L1',
    lotes: [{ lote: 'L1', vence: '2027-01-01', q: 10 }],
    idInsumoOrigen: 'i1', idInsumoDestino: 'i2',
    ubicacionOrigen: '  BOD-E1  ', ubicacionDestino: ' CAM-R1 ',
    bultos: ['BUL-2026-0001', 'BUL-2026-0001', { folio: 'BUL-2026-0002' }, '  '],
    oc: '  1234-5-SE26 ',
    saldoAntes: 20, saldoDespues: 10, codigoSAR: 'SAR-000083',
    nota: 'Traspaso por LPN', destinoId: 'bod-cam', reasignadaBodega: true,
    bodegaSolicitada: 'Central', bodegaConfirmada: 'CAM', solicitud: 'SOL-1', idMov: 'm-1'
  });
  assert.strictEqual(x.ops.length, 1);
  const d = x.ops[0][1];
  assert.strictEqual(d.ubicacionOrigen, 'BOD-E1');
  assert.strictEqual(d.ubicacionDestino, 'CAM-R1');
  assert.strictEqual(d.oc, '1234-5-SE26');
  assert.deepStrictEqual(d.bultos, ['BUL-2026-0001', 'BUL-2026-0002']);
  assert.ok(Object.keys(d).length <= M.MAX_CAMPOS, 'campos: ' + Object.keys(d).length);
  assert.throws(() => M.registrar(tx(), { ...base(), bultos: 'BUL-1' }), /bultos/);
});

console.log(`\n${n} ok, ${mal} con falla`);
process.exit(mal ? 1 : 0);
