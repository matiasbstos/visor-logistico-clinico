/* Existencias: buscar por lote y por orden de compra; llegadas por lote en el detalle del producto (existencias-busqueda.js, DECISIONES 4.339).
   Uso: node tests/existencias-lote-oc.js
   Funciones puras: normalización de lote (la misma de la Regularización), coincidencia parcial del N° de OC, de dónde sale la OC de
   un movimiento (oc, ordenCompraRef, «OC …» del documento) y el cálculo de «llegó» por lote, con movimientos antiguos sin OC.
   Al final, el modo OC contra un Firestore en memoria (caché ligera + consulta exacta) sin escribir nada. */
'use strict';
const assert = require('assert'), path = require('path');
const { crearFirestore } = require('./firestore-memoria.js');

globalThis.window = globalThis;
globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, readyState: 'complete' };
const raiz = (f) => path.join(__dirname, '..', f);
function cargar(f) { delete require.cache[require.resolve(raiz(f))]; return require(raiz(f)); }
const E = cargar('existencias-busqueda.js');

let n = 0, mal = 0; const pruebas = [];
const t = (nombre, f) => pruebas.push([nombre, f]);
const ts = (iso) => ({ toDate: () => new Date(iso) });

// ---------------- lote ----------------
t('lote: sin mayúsculas, guiones, espacios ni puntos (igual que canonLote de la Regularización)', () => {
  assert.strictEqual(E.canonLote('l-2451 b'), 'L2451B');
  assert.strictEqual(E.canonLote(' L.2451-B '), 'L2451B');
  const R = cargar('regularizacion-ingresos.js');
  ['l-2451 b', 'AB 12/3', 'x.y-z', '', null].forEach(v => assert.strictEqual(E.canonLote(v), R.canonLote(v), String(v)));
  delete window.SAR_Regularizacion;
  assert.ok(E.sinLote('S/L') && E.sinLote('N/A') && E.sinLote('') && !E.sinLote('L1'));
});
t('lote: coincidencia parcial desde 3 caracteres; con menos, solo exacta; nunca los «S/L»', () => {
  const ficha = { batches: [{ batch: 'L-2451-B', quantity: 40, expirationDate: '2027-01-31' }, { batch: 'L2', quantity: 5 }, { batch: 'S/L', quantity: 9 }] };
  assert.deepStrictEqual(E.coincideLote(ficha, '2451b').map(x => x.lote), ['L-2451-B']);
  assert.deepStrictEqual(E.coincideLote(ficha, 'l 2451').map(x => x.lote), ['L-2451-B']);
  assert.deepStrictEqual(E.coincideLote(ficha, 'L2').map(x => x.lote), ['L2'], 'con 2 caracteres no debe traer L-2451-B');
  assert.deepStrictEqual(E.coincideLote(ficha, 'sl'), []);
  assert.deepStrictEqual(E.coincideLote({ batch: 'J-10', quantity: 3 }, 'j10').map(x => x.cantidad), [3], 'ficha sin batches[] usa batch');
  assert.deepStrictEqual(E.coincideLote({ batch: 'X1' }, ''), []);
  assert.strictEqual(E.textoCoincidencia({ modo: 'lote', lotes: [{ lote: 'L-2451-B', cantidad: 1200 }] }), 'Lote L-2451-B (1.200 u.)');
});

// ---------------- OC ----------------
t('OC: canónico sin prefijos ni espacios; parcial desde 3 caracteres, sin unir tramos', () => {
  assert.strictEqual(E.canonOC('oc 1298355-1030-ag26'), '1298355-1030-AG26');
  assert.strictEqual(E.canonOC('O.C. N° 1298355 – 1030 – AG26'), '1298355-1030-AG26');
  assert.strictEqual(E.canonOC('Orden de compra 1030'), '1030');
  assert.ok(E.coincideOC('1298355-1030-AG26', '1030'));
  assert.ok(E.coincideOC('1298355-1030-AG26', '355-1030'));
  assert.ok(E.coincideOC('1298355-1030-AG26', 'ag26'));
  assert.ok(!E.coincideOC('1298355-1030-AG26', '5510'), 'no debe coincidir uniendo «…355» y «10…»');
  assert.ok(!E.coincideOC('1298355-1030-AG26', '10'), 'con 2 caracteres solo exacta');
  assert.ok(E.esNumeroOC('1298355-936-CM26') && E.esNumeroOC('1298355-936') && !E.esNumeroOC('FACTURA 1234') && !E.esNumeroOC('REG-2026-00001'));
  assert.ok(E.ocCompleta('1298355-1030-AG26') && !E.ocCompleta('1298355-1030') && !E.ocCompleta('1030'));
});
t('OC del movimiento: oc → ordenCompraRef → «OC …» del documento; una factura queda como documento', () => {
  assert.deepStrictEqual(E.ocDeMov({ oc: '1298355-1030-ag26' }), { oc: '1298355-1030-AG26', doc: '' });
  assert.deepStrictEqual(E.ocDeMov({ type: 'REGULARIZACION', ordenCompraRef: '1298355-77-SE26' }), { oc: '1298355-77-SE26', doc: '' });
  assert.deepStrictEqual(E.ocDeMov({ document: 'REC-2026-000041 · OC 1298355-902-LE26 · guía 5' }), { oc: '1298355-902-LE26', doc: '' });
  assert.deepStrictEqual(E.ocDeMov({ oc: 'FACTURA 1234', document: 'FACTURA 1234' }), { oc: '', doc: 'FACTURA 1234' });
  assert.deepStrictEqual(E.ocDeMov({ type: 'entrada', document: 'S/N' }), { oc: '', doc: '' });
});
t('llegadas: solo ingresos reales (no anulaciones, correcciones ni devoluciones de bandeja)', () => {
  assert.ok(E.esLlegada({ type: 'INGRESO_OC' }) && E.esLlegada({ type: 'INGRESO_PROVEEDOR' }) && E.esLlegada({ type: 'REGULARIZACION' }) && E.esLlegada({ type: 'INGRESO_LEVANTAMIENTO' }) && E.esLlegada({ type: 'carga masiva' }));
  assert.ok(!E.esLlegada({ type: 'ANULACION_RECEPCION' }) && !E.esLlegada({ type: 'CORRECCION_INGRESO' }) && !E.esLlegada({ type: 'traspaso' }));
  assert.ok(!E.esLlegada({ type: 'entrada', bodegaOrigen: 'BANDEJA:B-3' }), 'devolución de bandeja');
  assert.ok(!E.esLlegada({ type: 'INGRESO_PROVEEDOR', revierteA: 'x' }));
  assert.strictEqual(E.origenSinOC({ type: 'INGRESO_PROVEEDOR', bodegaOrigen: 'PRESTAMO' }), 'préstamo de otro centro');
  assert.strictEqual(E.origenSinOC({ type: 'INGRESO_PROVEEDOR' }), 'ingreso manual');
  assert.strictEqual(E.origenSinOC({ type: 'REGULARIZACION' }), 'regularización');
  assert.strictEqual(E.origenSinOC({ type: 'entrada' }), '', 'antiguo: «—»');
});

// ---------------- llegadas por lote (detalle del producto) ----------------
const MOVS = [
  { type: 'ENTREGA_ACTA', batch: 'L1', quantity: 50, _f: new Date('2026-12-08T15:00:00Z') },
  { type: 'INGRESO_OC', batch: 'L1', lotes: [{ lote: 'L1', q: 600 }], oc: '1298355-1030-AG26', ocId: 'oc-1030', proveedor: 'Proveedor Sur SpA', quantity: 600, date: ts('2026-12-03T14:00:00Z') },
  { type: 'INGRESO_PROVEEDOR', batch: 'L-1', quantity: 100, oc: '1298355-1100-AG26', provider: 'Otro', date: ts('2026-12-09T14:00:00Z') },   /* el mismo lote vuelve a llegar */
  { type: 'entrada', batch: 'L2', quantity: 300, document: 'S/N', date: ts('2025-03-01T14:00:00Z') },                                         /* antiguo, sin OC */
  { type: 'INGRESO_PROVEEDOR', batch: 'P9', quantity: 20, bodegaOrigen: 'PRESTAMO', date: ts('2026-11-01T14:00:00Z') },                   /* préstamo, ya sin stock */
  { type: 'REGULARIZACION', batch: 'R5', quantity: 8, date: ts('2026-10-01T14:00:00Z') },
  { type: 'ANULACION_RECEPCION', batch: 'L1', quantity: 10, oc: '1298355-1030-AG26', date: ts('2026-12-04T14:00:00Z') }
];
t('llegó por lote: el PRIMER ingreso del lote con su OC, proveedor y cantidad; otras OC aparte', () => {
  const l = E.llegadasPorLote(MOVS, [{ lote: 'L1', cantidad: 550 }, { lote: 'L2', cantidad: 300 }]);
  const l1 = l.find(x => x.lote === 'L1');
  assert.strictEqual(l1.oc, '1298355-1030-AG26'); assert.strictEqual(l1.ocId, 'oc-1030'); assert.strictEqual(l1.proveedor, 'Proveedor Sur SpA');
  assert.strictEqual(l1.cantidad, 600); assert.strictEqual(l1.enStock, 550); assert.strictEqual(E.fmtDia(l1.fecha), '03-12-2026');
  assert.deepStrictEqual(l1.otrasOC, ['1298355-1100-AG26'], 'L-1 y L1 son el mismo lote');
  assert.strictEqual(l1.veces, 2, 'la anulación de recepción no cuenta como llegada');
});
t('llegó por lote: movimiento antiguo sin OC → OC vacía y sin motivo («—»)', () => {
  const l2 = E.llegadasPorLote(MOVS, [{ lote: 'L2', cantidad: 300 }])[0];
  assert.strictEqual(l2.lote, 'L2'); assert.strictEqual(l2.oc, ''); assert.strictEqual(l2.origen, ''); assert.strictEqual(E.fmtDia(l2.fecha), '01-03-2025');
});
t('llegó por lote: lotes sin stock al final (los de llegada más reciente) con su motivo sin OC', () => {
  const l = E.llegadasPorLote(MOVS, [{ lote: 'L1', cantidad: 1 }], { extra: 2 });
  assert.deepStrictEqual(l.map(x => x.lote), ['L1', 'P9', 'R5']);
  assert.strictEqual(l[1].enStock, 0); assert.strictEqual(l[1].origen, 'préstamo de otro centro'); assert.strictEqual(l[2].origen, 'regularización');
  assert.strictEqual(E.llegadasPorLote(MOVS, [], { extra: 0 }).length, 0);
});
t('llegó por lote: sin movimiento de llegada se usa la etiqueta BUL; si no hay nada, «sin registro»', () => {
  const bultos = [{ tipo: 'bulto', lote: 'X-7', oc: '1298355-55-LE26', proveedor: 'Prov', fechaRecepcion: '2026-11-20' }, { tipo: 'bulto', nivel: 'unidad', lote: 'X-7', oc: '1298355-99-LE26' }];
  const l = E.llegadasPorLote([], [{ lote: 'X7', cantidad: 10 }, { lote: 'Z1', cantidad: 2 }], { bultos });
  assert.strictEqual(l[0].oc, '1298355-55-LE26'); assert.strictEqual(l[0].fuente, 'bulto'); assert.strictEqual(E.fmtDia(l[0].fecha), '20-11-2026');
  assert.strictEqual(l[1].fuente, 'ninguna'); assert.strictEqual(l[1].fecha, null);
  /* el movimiento sin OC se completa con la OC de la etiqueta del mismo lote */
  const l2 = E.llegadasPorLote([{ type: 'INGRESO_PROVEEDOR', batch: 'X7', quantity: 10, date: ts('2026-11-21T12:00:00Z') }], [{ lote: 'X-7', cantidad: 10 }], { bultos });
  assert.strictEqual(l2[0].oc, '1298355-55-LE26'); assert.strictEqual(l2[0].ocDesde, 'etiqueta');
});

// ---------------- modo OC: cruce con las fichas ----------------
const FICHAS = [
  { id: 'ins-gasa', data: { name: 'GASA ESTERIL 10X10', batches: [{ batch: 'L1', quantity: 600 }, { batch: 'L2', quantity: 300 }] } },
  { id: 'ins-gasa-t', data: { name: 'GASA ESTERIL 10X10', location: 'Bodega Transitoria', batch: 'L1', quantity: 20 } },   /* traspasada: mismo lote */
  { id: 'ins-gasa-x', data: { name: 'GASA ESTERIL 10X10', location: 'Bodega Transitoria', batch: 'L9', quantity: 5 } },    /* otro lote */
  { id: 'ins-suero', data: { name: 'SUERO', batch: 'SF8', quantity: 10, ultimaOC: '1298355-1030-AG26' } },
  { id: 'ins-jer', data: { name: 'JERINGA', batch: 'J1', quantity: 10 } }
];
t('modo OC: «1030» encuentra los productos y lotes que llegaron con 1298355-1030-AG26 (por id, por nombre + lote y por ultimaOC)', () => {
  const regs = E.registrosLlegada([MOVS[1]].map(m => ({ ...m, insumoId: 'ins-gasa', insumoName: 'GASA ESTERIL 10X10' })));
  regs.push({ insumoId: '', nombre: 'Gasa estéril 10x10', lote: 'L1', oc: '1298355-1030-AG26', ocId: 'oc-1030', fecha: new Date('2026-12-03T15:00:00Z'), proveedor: '', cantidad: 600, fuente: 'oc' });   /* la misma recepción vista en Seguimiento_OC */
  const r = E.buscarPorOC('1030', regs, FICHAS);
  assert.deepStrictEqual([...r.keys()].sort(), ['ins-gasa', 'ins-gasa-t', 'ins-suero']);
  assert.strictEqual(r.get('ins-gasa').length, 1, 'movimiento y recepción de la OC son una sola llegada');
  assert.strictEqual(r.get('ins-gasa')[0].proveedor, 'Proveedor Sur SpA');
  assert.strictEqual(E.textoCoincidencia({ modo: 'oc', llegadas: r.get('ins-gasa') }), 'OC 1298355-1030-AG26 · llegó 03-12-2026 · lote L1');
  assert.strictEqual(E.textoCoincidencia({ modo: 'oc', llegadas: r.get('ins-suero') }), 'OC 1298355-1030-AG26');
  regs.push({ insumoId: '', nombre: 'JERINGA', lote: '', oc: '1298355-1030-AG26', fecha: new Date('2026-12-02T15:00:00Z'), proveedor: '', cantidad: 5, fuente: 'oc' });
  regs.push({ insumoId: 'ins-jer', nombre: 'JERINGA', lote: 'J1', oc: '1298355-1030-AG26', fecha: new Date('2026-12-03T15:00:00Z'), proveedor: '', cantidad: 5, fuente: 'mov' });
  assert.deepStrictEqual(E.buscarPorOC('1030', regs, FICHAS).get('ins-jer').map(x => x.lote), ['J1'], 'la recepción sin lote no se repite');
  assert.strictEqual(E.buscarPorOC('5510', regs, FICHAS).size, 0);
  assert.strictEqual(E.buscarPorOC('', regs, FICHAS).size, 0);
});
t('modo OC: registros de las recepciones de Seguimiento_OC (sin las anuladas)', () => {
  const r = E.registrosDeOC({ id: 'x', numeroOC: '1298355-902-le26', proveedor: 'Prov', recepciones: [{ fecha: '2026-12-01', detalle: [{ insumoName: 'JERINGA', lote: 'J1', cantidad: 200 }] }, { anulada: true, fecha: '2026-12-02', detalle: [{ insumoName: 'JERINGA', lote: 'J2', cantidad: 1 }] }] });
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].oc, '1298355-902-LE26'); assert.strictEqual(r[0].ocId, 'x'); assert.strictEqual(E.fmtDia(r[0].fecha), '01-12-2026');
});

// ---------------- modo OC con Firestore en memoria (solo lectura) ----------------
t('modo OC: lee la caché una vez, consulta exacta con el N° completo y no escribe nada', async () => {
  const fsm = crearFirestore();
  window.firebaseFirestore = fsm.F; window.firebaseDb = {};
  fsm.poner('Historial_Movimientos', 'm1', { type: 'INGRESO_OC', insumoId: 'ins-gasa', insumoName: 'GASA ESTERIL 10X10', batch: 'L1', quantity: 600, oc: '1298355-1030-AG26', ocId: 'oc-1030' });
  fsm.poner('Historial_Movimientos', 'm2', { type: 'ENTREGA_ACTA', insumoId: 'ins-gasa', insumoName: 'GASA ESTERIL 10X10', batch: 'L1', quantity: 5, oc: '1298355-1030-AG26' });
  fsm.poner('Contadores', 'bulto-BUL-1', { tipo: 'bulto', nombre: 'JERINGA', insumoId: 'ins-jer', lote: 'J1', oc: '1298355-2040-LE26', fechaRecepcion: '2026-12-01' });
  fsm.poner('Seguimiento_OC', 'oc-1030', { numeroOC: '1298355-1030-AG26', proveedor: 'Proveedor Sur SpA', recepciones: [] });
  const antes = fsm.escrituras().length;
  E.fijarModo('oc', { sinFiltrar: true });
  const fichas = FICHAS.map(f => ({ id: f.id, data: () => f.data }));
  await E.preparar('1030', fichas);
  assert.ok(E.coincide('ins-gasa', FICHAS[0].data, '1030')); assert.ok(!E.coincide('ins-jer', FICHAS[4].data, '1030'));
  assert.ok(/OC 1298355-1030-AG26/.test(E.htmlCoincidencia('ins-gasa')));
  await E.preparar('2040', fichas);
  assert.ok(E.coincide('ins-jer', FICHAS[4].data, '2040'), 'la etiqueta BUL también cuenta');
  /* un movimiento nuevo después de la caché: con el N° completo se encuentra por la consulta exacta */
  fsm.poner('Historial_Movimientos', 'm3', { type: 'INGRESO_PROVEEDOR', insumoId: 'ins-jer', insumoName: 'JERINGA', batch: 'J1', quantity: 10, oc: '1298355-3333-SE26' });
  await E.preparar('1298355-3333-se26', fichas);
  assert.ok(E.coincide('ins-jer', FICHAS[4].data, '1298355-3333-se26'));
  assert.strictEqual(await E.idDeOC('1298355-1030-ag26'), 'oc-1030'); assert.strictEqual(await E.idDeOC('1298355-9-XX26'), '');
  assert.strictEqual(fsm.escrituras().length, antes, 'la búsqueda no escribe');
  E.fijarModo('lote', { sinFiltrar: true }); await E.preparar('l1', fichas);
  assert.ok(E.coincide('ins-gasa', FICHAS[0].data, 'l1')); assert.ok(/Lote L1/.test(E.htmlCoincidencia('ins-gasa')));
  E.fijarModo('nombre', { sinFiltrar: true });
});
t('HTML de lo que coincidió va escapado', () => {
  E.fijarModo('lote', { sinFiltrar: true });
  assert.ok(E.coincide('z', { batch: '<img src=x>AB1', quantity: 1 }, 'imgsrcxab1'));
  const h = E.htmlCoincidencia('z'); assert.ok(!/<img/.test(h) && /&lt;img/.test(h));
  E.fijarModo('nombre', { sinFiltrar: true });
});

// ---------------- regresión v21.301 (rebase sobre v21.300): el módulo quedó incluido dos veces ----------------
t('el módulo se carga una sola vez: index.html y sw.js lo nombran una vez y una segunda carga reusa el mismo modo', () => {
  const fsN = require('fs');
  assert.strictEqual((fsN.readFileSync(raiz('index.html'), 'utf8').match(/<script src="existencias-busqueda\.js/g) || []).length, 1, 'index.html');
  assert.strictEqual((fsN.readFileSync(raiz('sw.js'), 'utf8').match(/'\.\/existencias-busqueda\.js/g) || []).length, 1, 'sw.js');
  const E2 = cargar('existencias-busqueda.js');   /* como un segundo <script> */
  assert.strictEqual(E2, E); assert.strictEqual(window.SAR_ExistBusq, E);
  E.fijarModo('oc', { sinFiltrar: true }); assert.strictEqual(window.SAR_ExistBusq.modo(), 'oc');
  E.fijarModo('nombre', { sinFiltrar: true });
});

(async () => {
  for (const [nombre, f] of pruebas) {
    try { await f(); n++; console.log('OK    ' + nombre); }
    catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); }
  }
  console.log(`\n${n} OK · ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
