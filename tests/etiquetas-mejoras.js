/* Pruebas de las mejoras de etiquetas (DECISIONES 4.324): C1 línea de proveedor/OC en la caja interior, C2 agregar etiquetas a una OC,
   C4 cambiar lote o vencimiento en la etiqueta → también en Insumos (REASIGNA_LOTE, delta 0). Firestore en memoria.
   Uso: node tests/etiquetas-mejoras.js */
const assert = require('assert');
globalThis.window = globalThis;
globalThis.document = { getElementById: () => null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], readyState: 'complete', body: { dataset: { userRole: 'operador' } } };
const { crearFirestore } = require('./firestore-memoria.js');

let n = 0, mal = 0; const pruebas = [];
const t = (nombre, f) => pruebas.push([nombre, f]);
const caja = (o) => ({ tipo: 'bulto', grupo: 'BUL-2026-000100', folio: 'BUL-2026-000100', n: 1, de: 2, estado: 'CERRADA', nombre: 'GASA ESTERIL 10X10', insumoId: 'ins1', lote: 'L1', vence: '2030-01-31', bodega: 'Bodega Central', proveedor: 'PROV SPA', oc: '1234-56-LE26', rec: 'REC-2026-000010', fechaRecepcion: '2026-12-01', contenido: 300, inicial: 300, porCaja: 300, totalGrupo: 600, impresiones: 1, ultimaImpresion: '2026-12-01T10:00:00Z', historial: [], ...o });
const suma = (l) => (l || []).reduce((s, b) => s + Number(b.quantity || 0), 0);
function entorno(batches) {
  const fsm = crearFirestore();
  window.firebaseFirestore = fsm.F; window.firebaseDb = {}; window.firebaseAuth = { currentUser: { email: 'bodega@sar.cl' } };
  delete require.cache[require.resolve('../bultos.js')];
  const B = require('../bultos.js');
  const lotes = batches || [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-31' }, { batch: 'L2', quantity: 300, expirationDate: '2029-06-30' }];
  fsm.poner('Insumos', 'ins1', { name: 'GASA ESTERIL 10X10', quantity: suma(lotes), batch: 'L1', expirationDate: '2030-01-31', location: 'Bodega Central', bodegaId: 'bod-central', batches: lotes });
  fsm.poner('Contadores', 'correlativo-bultos-' + new Date().getFullYear(), { valor: 4100 });
  fsm.poner('Contadores', 'bulto-BUL-2026-000100', caja());
  fsm.poner('Contadores', 'bulto-BUL-2026-000101', caja({ folio: 'BUL-2026-000101', n: 2 }));
  return { fsm, B };
}
const movs = (fsm) => [...fsm.datos.entries()].filter(([k]) => k.startsWith('Historial_Movimientos/')).map(([, d]) => d);

t('moverLote (puro): total renombra en su lugar, parcial separa, suma al lote destino si existe', () => {
  const B = require('../bultos.js'), L = [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-31', ingreso: 'x' }, { batch: 'L2', quantity: 300, expirationDate: '2029-06-30' }];
  let r = B.moverLote(L, { lote: 'L1', vence: '2030-01-31' }, { lote: 'L9', vence: '2031-01-31' }, 600);
  assert.ok(r.total); assert.strictEqual(r.movidas, 600); assert.deepStrictEqual(r.batches[0], { batch: 'L9', quantity: 600, expirationDate: '2031-01-31', ingreso: 'x' }); assert.strictEqual(suma(r.batches), 900);
  r = B.moverLote(L, { lote: 'L1', vence: '2030-01-31' }, { lote: 'L9', vence: '2031-01-31' }, 250);
  assert.ok(!r.total); assert.strictEqual(r.hay, 600); assert.deepStrictEqual(r.batches.map(b => [b.batch, b.quantity]), [['L1', 350], ['L2', 300], ['L9', 250]]); assert.strictEqual(suma(r.batches), 900);
  r = B.moverLote(L, { lote: 'L1' }, { lote: 'L2', vence: '2029-06-30' }, 100);
  assert.deepStrictEqual(r.batches.map(b => [b.batch, b.quantity]), [['L1', 500], ['L2', 400]], 'suma al L2 existente');
  r = B.moverLote(L, { lote: 'L1' }, { lote: 'L9' }, 5000); assert.strictEqual(r.movidas, 600, 'no mueve más de lo que tiene el lote'); assert.strictEqual(suma(r.batches), 900);
  r = B.moverLote(L, { lote: 'NO' }, { lote: 'L9' }, 10); assert.strictEqual(r.movidas, 0); assert.strictEqual(suma(r.batches), 900);
  assert.strictEqual(L[0].quantity, 600, 'no modifica la lista original');
});

t('unidadesEtiquetas: no cuenta dos veces las interiores de una caja grande, ni UNI, tags o vacías', () => {
  const B = require('../bultos.js');
  const g = caja({ folio: 'G', contenido: 1000, hijos: ['I1', 'I2'] }), i1 = caja({ folio: 'I1', nivel: 'interior', padre: 'G', contenido: 500 }), i2 = caja({ folio: 'I2', nivel: 'interior', padre: 'G', contenido: 500 });
  assert.strictEqual(B.unidadesEtiquetas([g, i1, i2]), 1000); assert.strictEqual(B.unidadesEtiquetas([i1]), 500);
  assert.strictEqual(B.unidadesEtiquetas([g, caja({ folio: 'U', nivel: 'unidad', contenido: 1 }), caja({ folio: 'V', estado: 'VACIA', contenido: 0 }), caja({ folio: 'T', tipo: 'tag-conteo', contenido: 9 })]), 1000);
});

t('reasignación TOTAL: las 2 cajas (600 u.) son todo el lote L1 → L1 pasa a L9; quantity no cambia y suma de lotes = quantity', async () => {
  const { fsm, B } = entorno();
  const r = await B.reasignarLote(['BUL-2026-000100', 'BUL-2026-000101'], { lote: 'L9', vence: '2031-03-31' }, { idMov: 't1' });
  const d = fsm.leer('Insumos', 'ins1');
  assert.strictEqual(r.movidas, 600); assert.ok(r.total); assert.ok(!r.parcial);
  assert.strictEqual(d.quantity, 900, 'quantity intacto'); assert.strictEqual(suma(d.batches), d.quantity);
  assert.deepStrictEqual(d.batches.map(b => [b.batch, b.quantity, b.expirationDate]), [['L9', 600, '2031-03-31'], ['L2', 300, '2029-06-30']]);
  assert.strictEqual(d.batch, 'L2'); assert.strictEqual(d.expirationDate, '2029-06-30', 'la ficha muestra el lote que sale primero (FEFO)');
  ['BUL-2026-000100', 'BUL-2026-000101'].forEach(f => { const c = fsm.leer('Contadores', 'bulto-' + f); assert.strictEqual(c.lote, 'L9'); assert.strictEqual(c.vence, '2031-03-31'); assert.strictEqual(c.loteOrig, 'L1'); assert.strictEqual(c.editadoTrasImprimir, true); const h = c.historial[c.historial.length - 1]; assert.strictEqual(h.accion, 'EDITADO'); assert.strictEqual(h.reasigna.mov, 'rlote-t1'); assert.deepStrictEqual(h.campos, ['lote', 'vence']); });
});

t('reasignación PARCIAL: 1 caja de 300 de un lote de 600 → solo esas 300 pasan al lote nuevo', async () => {
  const { fsm, B } = entorno();
  const r = await B.reasignarLote(['BUL-2026-000101'], { lote: 'L7', vence: '2030-01-31' }, { idMov: 'p1' });
  const d = fsm.leer('Insumos', 'ins1');
  assert.strictEqual(r.movidas, 300); assert.ok(r.parcial); assert.strictEqual(r.hay, 600);
  assert.strictEqual(d.quantity, 900); assert.strictEqual(suma(d.batches), d.quantity);
  assert.deepStrictEqual(d.batches.map(b => [b.batch, b.quantity]), [['L1', 300], ['L2', 300], ['L7', 300]]);
  assert.strictEqual(d.batch, 'L2', 'la ficha muestra el lote FEFO (L2 vence antes)');
  assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-000100').lote, 'L1', 'la otra caja sigue en L1');
  assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-000101').lote, 'L7');
});

t('solo cambia el vencimiento (parcial, misma caja): mueve esas unidades a L1 con el vencimiento nuevo', async () => {
  const { fsm, B } = entorno();
  fsm.poner('Contadores', 'bulto-BUL-2026-000101', caja({ folio: 'BUL-2026-000101', n: 2, estado: 'ABIERTA', contenido: 120 }));
  const r = await B.reasignarLote(['BUL-2026-000101'], { lote: 'L1', vence: '2030-06-30' }, { idMov: 'v1' });
  const d = fsm.leer('Insumos', 'ins1');
  assert.strictEqual(r.movidas, 120, 'cuenta lo que queda en la caja abierta'); assert.strictEqual(suma(d.batches), d.quantity); assert.strictEqual(d.quantity, 900);
  assert.deepStrictEqual(d.batches.map(b => [b.batch, b.quantity, b.expirationDate]), [['L1', 480, '2030-01-31'], ['L2', 300, '2029-06-30'], ['L1', 120, '2030-06-30']]);
  const h = fsm.leer('Contadores', 'bulto-BUL-2026-000101').historial.pop(); assert.deepStrictEqual(h.campos, ['vence']);
});

t('el movimiento REASIGNA_LOTE registra delta 0, lote/vence antes y después, insumoId, bodega, usuario y etiquetas', async () => {
  const { fsm, B } = entorno(); fsm.limpiarEscrituras();
  await B.reasignarLote(['BUL-2026-000101'], { lote: 'L7', vence: '2031-01-31' }, { idMov: 'm1' });
  const l = movs(fsm); assert.strictEqual(l.length, 1); const m = fsm.leer('Historial_Movimientos', 'rlote-m1');
  assert.strictEqual(m.type, 'REASIGNA_LOTE'); assert.strictEqual(m.delta, 0); assert.strictEqual(m.quantity, 300);
  assert.strictEqual(m.loteAntes, 'L1'); assert.strictEqual(m.loteDespues, 'L7'); assert.strictEqual(m.venceAntes, '2030-01-31'); assert.strictEqual(m.venceDespues, '2031-01-31');
  assert.strictEqual(m.insumoId, 'ins1'); assert.strictEqual(m.bodega, 'Bodega Central'); assert.strictEqual(m.bodegaId, 'bod-central'); assert.strictEqual(m.user, 'bodega@sar.cl');
  assert.deepStrictEqual(m.etiquetas, ['BUL-2026-000101']); assert.strictEqual(m.parcial, true); assert.strictEqual(m.unidadesLoteAntes, 600); assert.ok(/300 de 600 u\./.test(m.observacion), m.observacion);
  /* una sola transacción: Insumos, el movimiento y la etiqueta se escriben juntos (en el mismo commit) */
  const esc = fsm.escrituras(); assert.deepStrictEqual(esc.slice().sort(), ['Contadores/bulto-BUL-2026-000101', 'Historial_Movimientos/rlote-m1', 'Insumos/ins1'].sort());
  /* la vida del producto lo muestra sin cambiar el saldo */
  const V = require('../vida-producto.js'), d = V.deltaDe(m); assert.strictEqual(d, 0);
  const vida = V.construir({ historial: [m], insumos: [{ id: 'ins1', name: 'GASA ESTERIL 10X10', quantity: 900 }] }, { codigos: new Set(), nombres: new Set([V.norm('GASA ESTERIL 10X10')]) });
  const e = vida.eventos.find(x => x.tipo === 'REASIGNA_LOTE'); assert.ok(e && /lote L1 → L7/.test(e.detalle) && /no mueve stock/.test(e.detalle), e && e.detalle);
});

t('idempotencia y rechazos: el mismo idMov no se aplica dos veces; sin insumoId o con lotes distintos no toca nada', async () => {
  const { fsm, B } = entorno();
  await B.reasignarLote(['BUL-2026-000101'], { lote: 'L7', vence: '2030-01-31' }, { idMov: 'i1' });
  fsm.poner('Contadores', 'bulto-BUL-2026-000101', caja({ folio: 'BUL-2026-000101', n: 2 }));   /* aunque la etiqueta vuelva a L1 */
  await assert.rejects(() => B.reasignarLote(['BUL-2026-000101'], { lote: 'L7', vence: '2030-01-31' }, { idMov: 'i1' }), (e) => e.ya === true);
  assert.deepStrictEqual(fsm.leer('Insumos', 'ins1').batches.map(b => [b.batch, b.quantity]), [['L1', 300], ['L2', 300], ['L7', 300]]);
  fsm.poner('Contadores', 'bulto-BUL-2026-000200', caja({ folio: 'BUL-2026-000200', insumoId: '' }));
  await assert.rejects(() => B.reasignarLote(['BUL-2026-000200'], { lote: 'X' }, { idMov: 'i2' }), /no están ligadas/);
  fsm.poner('Contadores', 'bulto-BUL-2026-000201', caja({ folio: 'BUL-2026-000201', lote: 'L2' }));
  await assert.rejects(() => B.reasignarLote(['BUL-2026-000100', 'BUL-2026-000201'], { lote: 'X' }, { idMov: 'i3' }), /distinto lote/);
  assert.strictEqual(movs(fsm).length, 1);
});

t('caja grande con interiores: cuenta solo la caja grande y cambia también sus interiores', async () => {
  const { fsm, B } = entorno([{ batch: 'L1', quantity: 1500, expirationDate: '2030-01-31' }]);
  fsm.poner('Contadores', 'bulto-BUL-2026-000300', caja({ folio: 'BUL-2026-000300', contenido: 1000, inicial: 1000, hijos: ['BUL-2026-000301', 'BUL-2026-000302'], subcajas: 2 }));
  ['BUL-2026-000301', 'BUL-2026-000302'].forEach((f, i) => fsm.poner('Contadores', 'bulto-' + f, caja({ folio: f, nivel: 'interior', padre: 'BUL-2026-000300', n: i + 1, contenido: 500, inicial: 500 })));
  const r = await B.reasignarLote(['BUL-2026-000300', 'BUL-2026-000301', 'BUL-2026-000302'], { lote: 'L5', vence: '2030-01-31' }, { idMov: 'g1' });
  const d = fsm.leer('Insumos', 'ins1'); assert.strictEqual(r.movidas, 1000); assert.strictEqual(suma(d.batches), 1500); assert.strictEqual(d.quantity, 1500);
  assert.deepStrictEqual(d.batches.map(b => [b.batch, b.quantity]), [['L1', 500], ['L5', 1000]]);
  assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-000302').lote, 'L5');
});

t('C2: las etiquetas agregadas a una OC existente quedan con OC, REC y proveedor (y en esa OC)', async () => {
  const { fsm, B } = entorno();
  const pref = B.prefAgregar(fsm.leer('Contadores', 'bulto-BUL-2026-000100'));
  assert.strictEqual(pref.oc, '1234-56-LE26'); assert.strictEqual(pref.rec, 'REC-2026-000010'); assert.strictEqual(pref.proveedor, 'PROV SPA'); assert.strictEqual(pref.insumoId, 'ins1'); assert.strictEqual(pref.bodega, 'Bodega Central');
  assert.strictEqual(pref.lote, ''); assert.strictEqual(pref.vence, ''); assert.strictEqual(pref.ocFija, true);
  const l = await B.crear({ ...pref, lote: 'L8', vence: '2031-05-31', total: 100, porCaja: 50, origen: 'manual' });
  assert.strictEqual(l.length, 2);
  l.forEach(b => { assert.strictEqual(b.oc, '1234-56-LE26'); assert.strictEqual(b.rec, 'REC-2026-000010'); assert.strictEqual(b.proveedor, 'PROV SPA'); assert.strictEqual(b.fechaRecepcion, '2026-12-01'); assert.strictEqual(b.lote, 'L8'); assert.strictEqual(b.insumoId, 'ins1'); assert.strictEqual(b.bodega, 'Bodega Central'); assert.notStrictEqual(b.grupo, 'BUL-2026-000100'); });
  const enOC = (await B.listar(5000)).filter(b => b.oc === '1234-56-LE26'); assert.strictEqual(enOC.length, 4, 'las 2 originales + las 2 nuevas en la misma OC');
  assert.strictEqual(fsm.leer('Insumos', 'ins1').quantity, 900, 'crear etiquetas no mueve stock');
});

/* ---------- revisión B.A. y Amy (scratchpad/ba/etq/sim.js y c2.js) ---------- */
const una = (fsm, ins) => { fsm.poner('Insumos', 'ins1', { name: 'GASA ESTERIL 10X10', location: 'Bodega Central', ...ins }); };
t('B.A. 1: con unidades reservadas por un acta en el lote, se bloquea y no cambia nada', async () => {
  const { fsm, B } = entorno(); una(fsm, { quantity: 500, batches: [{ batch: 'L1', quantity: 500, expirationDate: '2030-01-31' }], reservado: 100, reservas: { 'AE-2026-0001': 100 } });
  fsm.poner('Actas_Entrega', 'AE-2026-0001', { numero: 'AE-2026-0001', estado: 'EMITIDA', items: [{ id: 'ins1', nombre: 'GASA ESTERIL 10X10', cantidad: 100, reserva: { qty: 100, lotes: [{ batch: 'L1', used: 100, expirationDate: '2030-01-31' }] } }] });
  await assert.rejects(() => B.reasignarLote(['BUL-2026-000100', 'BUL-2026-000101'], { lote: 'L9', vence: '2031-01-31' }), /Tiene 100 u\. reservadas por actas \(AE-2026-0001\): confírmalas o elimínalas/);
  assert.deepStrictEqual(fsm.leer('Insumos', 'ins1').batches, [{ batch: 'L1', quantity: 500, expirationDate: '2030-01-31' }]); assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-000100').lote, 'L1'); assert.strictEqual(movs(fsm).length, 0);
  /* reserva en OTRO lote: sí se puede; acta sin detalle de lotes: se bloquea */
  fsm.poner('Actas_Entrega', 'AE-2026-0001', { numero: 'AE-2026-0001', items: [{ id: 'ins1', reserva: { qty: 100, lotes: [{ batch: 'L2', used: 100 }] } }] });
  assert.strictEqual((await B.reasignarLote(['BUL-2026-000101'], { lote: 'L9', vence: '2031-01-31' })).movidas, 300);
  fsm.poner('Actas_Entrega', 'AE-2026-0001', { numero: 'AE-2026-0001', items: [] });
  await assert.rejects(() => B.reasignarLote(['BUL-2026-000100'], { lote: 'L9', vence: '2031-01-31' }), /reservadas/);
});
t('B.A. 2: no borra lotes negativos ni entradas en 0 con datos; solo las que el movimiento dejó en 0', async () => {
  const { fsm, B } = entorno(); una(fsm, { quantity: 595, batches: [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-31' }, { batch: 'L2', quantity: -5, expirationDate: '2029-01-31' }, { batch: 'L0', quantity: 0, expirationDate: '2029-01-31', porCaja: 50 }] });
  await B.reasignarLote(['BUL-2026-000100', 'BUL-2026-000101'], { lote: 'L9', vence: '2031-01-31' });
  const d = fsm.leer('Insumos', 'ins1'); assert.strictEqual(suma(d.batches), 595); assert.strictEqual(d.quantity, 595);
  assert.deepStrictEqual(d.batches, [{ batch: 'L9', quantity: 600, expirationDate: '2031-01-31' }, { batch: 'L2', quantity: -5, expirationDate: '2029-01-31' }, { batch: 'L0', quantity: 0, expirationDate: '2029-01-31', porCaja: 50 }]);
  const r = B.moverLote([{ batch: 'L1', quantity: 300, expirationDate: '2030-01-31' }, { batch: 'L1', quantity: 300, expirationDate: '2030-02-28' }], { lote: 'L1', vence: '2030-01-31' }, { lote: 'L1', vence: '2030-02-28' }, 300);
  assert.deepStrictEqual(r.batches, [{ batch: 'L1', quantity: 600, expirationDate: '2030-02-28' }], 'la entrada vaciada por el movimiento sí se quita');
});
t('B.A./Amy 3: vencimiento dentro del mismo mes se compara con la fecha completa y actualiza esas unidades', async () => {
  const { fsm, B } = entorno(); una(fsm, { quantity: 600, batches: [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-31' }] });
  const r = await B.reasignarLote(['BUL-2026-000100', 'BUL-2026-000101'], { lote: 'L1', vence: '2030-01-15' }, { idMov: 'mes' });
  assert.strictEqual(r.movidas, 600); assert.deepStrictEqual(fsm.leer('Insumos', 'ins1').batches, [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-15' }]);
  assert.ok(!/no tenía stock/.test(fsm.leer('Historial_Movimientos', 'rlote-mes').observacion));
  const { fsm: f2, B: B2 } = entorno(); una(f2, { quantity: 900, batches: [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-31' }, { batch: 'L2', quantity: 300, expirationDate: '2031-01-10' }] });
  await B2.reasignarLote(['BUL-2026-000100'], { lote: 'L2', vence: '2031-01-31' });
  assert.deepStrictEqual(f2.leer('Insumos', 'ins1').batches.map(b => [b.batch, b.quantity, b.expirationDate]), [['L1', 300, '2030-01-31'], ['L2', 300, '2031-01-10'], ['L2', 300, '2031-01-31']], 'otro día del mismo mes no se fusiona');
});
t('B.A. 4: lote en mayúsculas; vacío, N/A y S/L son equivalentes en lote y vencimiento', async () => {
  for (const bl of ['', 'N/A', 'S/L', 's/l']) {
    const { fsm, B } = entorno(); una(fsm, { quantity: 600, batches: [{ batch: bl, quantity: 600, expirationDate: 'N/A' }] });
    fsm.poner('Contadores', 'bulto-BUL-2026-000100', caja({ lote: '', vence: '' }));
    const r = await B.reasignarLote(['BUL-2026-000100'], { lote: 'l5', vence: '2030-05-31' });
    assert.strictEqual(r.movidas, 300, 'batch ' + JSON.stringify(bl)); assert.strictEqual(r.loteDespues, 'L5'); assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-000100').lote, 'L5');
    assert.deepStrictEqual(fsm.leer('Insumos', 'ins1').batches.map(b => [b.batch, b.quantity]), [[bl, 300], ['L5', 300]]);
  }
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-000100', caja({ lote: 'S/L', vence: 'N/A' }));
  assert.ok((await B.reasignarLote(['BUL-2026-000100'], { lote: '', vence: '' })).sinCambio, 'S/L/N/A → vacío no es un cambio');
});
t('B.A. 4b: dos equipos a la vez sobre la misma caja: el segundo (que vio L1) se rechaza', async () => {
  const { fsm, B } = entorno(); una(fsm, { quantity: 600, batches: [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-31' }] });
  const rs = await Promise.allSettled([B.reasignarLote(['BUL-2026-000100'], { lote: 'L7', vence: '2030-01-31' }, { antes: { lote: 'L1', vence: '2030-01-31' } }), B.reasignarLote(['BUL-2026-000100'], { lote: 'L8', vence: '2030-01-31' }, { antes: { lote: 'L1', vence: '2030-01-31' } })]);
  assert.strictEqual(rs.filter(x => x.status === 'fulfilled').length, 1); assert.ok(/cambió en otro equipo/.test(rs.find(x => x.status === 'rejected').reason.message));
  assert.strictEqual(suma(fsm.leer('Insumos', 'ins1').batches), 600); assert.strictEqual(movs(fsm).length, 1);
});
t('Amy 4: una UNI sola no cambia de lote («desde su caja») y no se guarda nada', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-UNI-2026-000500', caja({ folio: 'UNI-2026-000500', nivel: 'unidad', padre: 'BUL-2026-000100', contenido: 1 })); fsm.limpiarEscrituras();
  await assert.rejects(() => B.reasignarLote(['UNI-2026-000500'], { lote: 'L9' }), /El lote de una unidad se cambia desde su caja/);
  assert.deepStrictEqual(fsm.escrituras(), []);
});
t('menores: parcial a un vencimiento más próximo actualiza el lote FEFO de la ficha; unidades nuevas de la misma edición', async () => {
  const { fsm, B } = entorno(); una(fsm, { quantity: 600, batch: 'L1', expirationDate: '2030-01-31', batches: [{ batch: 'L1', quantity: 600, expirationDate: '2030-01-31' }] });
  await B.reasignarLote(['BUL-2026-000100'], { lote: 'L1', vence: '2027-02-28' });
  let d = fsm.leer('Insumos', 'ins1'); assert.strictEqual(d.batch, 'L1'); assert.strictEqual(d.expirationDate, '2027-02-28');
  const r = await B.reasignarLote(['BUL-2026-000101'], { lote: 'L3', vence: '2030-01-31' }, { contenidos: { 'BUL-2026-000101': 120 } });
  d = fsm.leer('Insumos', 'ins1'); assert.strictEqual(r.movidas, 120); assert.strictEqual(suma(d.batches), 600);
  assert.deepStrictEqual(d.batches.map(b => [b.batch, b.quantity, b.expirationDate]), [['L1', 180, '2030-01-31'], ['L1', 300, '2027-02-28'], ['L3', 120, '2030-01-31']]);
});
t('B.A. 6 (c2.js): lo etiquetado de más del mismo producto en la OC cubre lo que falta de un lote con nombre', () => {
  const B = require('../bultos.js');
  const oc = { numeroOC: '1-LE26', recepciones: [{ recId: 'REC-1', ingresoAStock: true, fecha: '2026-12-01', detalle: [{ insumoName: 'GASA', lote: 'L1', cantidad: 600 }] }] };
  const et = (f, lote, c) => ({ tipo: 'bulto', folio: f, nombre: 'GASA', lote, contenido: c, inicial: c, estado: 'CERRADA' });
  assert.deepStrictEqual(B.faltantesOC(oc, [et('B1', 'L1', 300)]).map(x => [x.lote, x.total]), [['L1', 300]]);
  assert.deepStrictEqual(B.faltantesOC(oc, [et('B1', 'L1', 300), et('B3', 'L2', 300)]), [], 'L2 agregado cubre lo que faltaba de L1');
  assert.deepStrictEqual(B.faltantesOC(oc, [et('B1', 'L1', 300), et('B3', 'L2', 100)]).map(x => [x.lote, x.total]), [['L1', 200]]);
  assert.deepStrictEqual(B.faltantesOC(oc, [et('B1', 'L1', 300), { ...et('B3', 'L2', 300), nombre: 'OTRA' }]).map(x => [x.lote, x.total]), [['L1', 300]], 'otro producto no cubre');
});

t('C1: la caja interior imprime la línea de proveedor y OC en la misma posición que la caja grande; «Va dentro de» se mantiene', async () => {
  const { B } = entorno(); const ops = [];
  function J() { return { setTextColor() {}, setDrawColor() {}, addImage() {}, setFont() {}, setFontSize() {}, setLineWidth() {}, line() {}, addPage() {}, rect: (x, y, w, h) => ops.push(['rect', +x.toFixed(2), +y.toFixed(2), +h.toFixed(2)]), text: (txt, x, y) => ops.push(['text', txt, +x.toFixed(2), +y.toFixed(2)]), splitTextToSize: (s) => [s], getTextWidth: (s) => String(s).length * 1.5, output: () => ({ size: 1 }) }; }
  window.jspdf = { jsPDF: J }; window.qrcode = () => ({ addData() {}, make() {}, getModuleCount: () => 21, isDark: (r, c) => (r + c) % 3 === 0 }); window.SAR_Precintos = require('../precintos-inventario.js');
  global.Image = class { set src(v) { setTimeout(() => this.onerror && this.onerror(), 0); } };
  const g = caja({ hijos: ['BUL-2026-000102'], subcajas: 1, porSubcaja: 300 }), i = caja({ folio: 'BUL-2026-000102', nivel: 'interior', padre: 'BUL-2026-000100', padreN: 1, padreDe: 2 });
  await B.pdf([g], 'x.pdf', { soloBlob: true }); const oG = ops.splice(0); await B.pdf([i], 'x.pdf', { soloBlob: true }); const oI = ops.splice(0);
  const linea = (o) => o.find(x => x[0] === 'text' && /OC 1234-56-LE26/.test(x[1]));
  assert.ok(linea(oI), 'la interior lleva proveedor y OC'); assert.strictEqual(linea(oI)[1], linea(oG)[1], 'mismo texto'); assert.deepStrictEqual(linea(oI).slice(2), linea(oG).slice(2), 'misma posición');
  assert.ok(/^OC 1234-56-LE26 · REC-2026-000010 · PROV SPA/.test(linea(oI)[1]), linea(oI)[1]);   /* 4.343: OC y REC primero; la fecha va en el encabezado */
  assert.ok(oI.some(x => x[0] === 'text' && /^Va dentro de BUL-2026-000100/.test(x[1])));
  const pos = (o) => o.filter(x => x[0] === 'text').map(x => x.slice(2).join(','));
  assert.deepStrictEqual(pos(oI), pos(oG), 'mismas posiciones de texto en la interior y la grande');
});

t('4.343: «RECIBIDO» siempre en el encabezado (BUL, interior y UNI), todo en negrita ≥ 7 pt y sin salirse de 3–97 mm', async () => {
  const { B } = entorno(); const ops = []; let bold = false, pt = 0;
  function J() { return { setTextColor() {}, setDrawColor() {}, addImage() {}, setFont: (f, st) => { bold = st === 'bold'; }, setFontSize: (v) => { pt = v; }, setLineWidth() {}, line() {}, addPage() {}, rect() {}, text: (txt, x, y, o) => { const w = String(txt).length * pt * 0.2, x0 = o && o.align === 'right' ? x - w : o && o.align === 'center' ? x - w / 2 : x; ops.push({ txt: String(txt), x0, x1: x0 + w, y, bold, pt }); }, splitTextToSize: (s) => [s], getTextWidth: (s) => String(s).length * pt * 0.2, output: () => ({ size: 1 }) }; }
  window.jspdf = { jsPDF: J }; window.qrcode = () => ({ addData() {}, make() {}, getModuleCount: () => 21, isDark: () => false }); window.SAR_Precintos = require('../precintos-inventario.js');
  global.Image = class { set src(v) { setTimeout(() => this.onerror && this.onerror(), 0); } };
  const largo = 'COMERCIAL E IMPORTADORA DE INSUMOS MEDICOS DEL PACIFICO SPA';
  const g = caja({ proveedor: largo }), i = caja({ folio: 'BUL-2026-000102', nivel: 'interior', padre: 'BUL-2026-000100', padreN: 1, padreDe: 2, proveedor: largo }),
    u = caja({ folio: 'UNI-2026-000103', nivel: 'unidad', padre: 'BUL-2026-000100', padreN: 1, padreDe: 2, fechaRecepcion: '', creadoEn: '2026-12-05T12:00:00Z', proveedor: largo });
  for (const [b, fecha] of [[g, '01-12-2026'], [i, '01-12-2026'], [u, '05-12-2026']]) {
    ops.length = 0; await B.pdf([b], 'x.pdf', { soloBlob: true });
    const rec = ops.find(o => /^RECIBIDO /.test(o.txt));
    assert.ok(rec, b.folio + ' sin RECIBIDO'); assert.strictEqual(rec.txt, 'RECIBIDO ' + fecha); assert.ok(rec.y < 11, 'en el encabezado (sobre la línea de y 11)');
    assert.ok(ops.every(o => o.bold), 'todo en negrita: ' + ops.filter(o => !o.bold).map(o => o.txt).join(' | '));
    assert.ok(ops.every(o => o.pt >= 7), 'nada bajo 7 pt');
    assert.ok(ops.every(o => o.x0 >= 2.9 && o.x1 <= 97.1), 'nada fuera del margen: ' + ops.filter(o => o.x0 < 2.9 || o.x1 > 97.1).map(o => o.txt).join(' | '));
    const org = ops.find(o => /^OC 1234-56-LE26 · REC-2026-000010 · COMERCIAL/.test(o.txt)); assert.ok(org && /…$/.test(org.txt), 'OC y REC enteros, el proveedor largo se recorta');
  }
  assert.strictEqual(B.fechaEtiqueta({ fechaRecepcion: '2026-11-30', creadoEn: '2026-12-05T00:00:00Z' }), '2026-11-30');
  assert.strictEqual(B.fechaEtiqueta({ creadoEn: '2026-12-05T00:00:00Z' }), '2026-12-05', 'sin fecha de recepción usa la de creación');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(B.fechaEtiqueta({})), 'sin nada, hoy');
  const h = B.htmlVistaPreviaEtiqueta({ nombre: 'GASA', lote: 'L1', vence: '2030-01-31', fechaRecepcion: '2026-12-01', oc: '1234-56-LE26', rec: 'REC-2026-000010', proveedor: 'PROV <SPA>' });
  assert.ok(/RECIBIDO 01-12-2026/.test(h) && /OC 1234-56-LE26 · REC-2026-000010 · PROV &lt;SPA&gt;/.test(h), 'la vista previa muestra lo mismo (y escapa)');
});

t('Bloque 4 LPN: codigoSAR destacado en cabecera, bodega opcional desactivada por defecto y persistencia bodegaActual/ubicacionActual', async () => {
  const { fsm, B } = entorno();
  const ops = []; let bold = false, pt = 0;
  function J() { return { setTextColor() {}, setDrawColor() {}, addImage() {}, setFont: (f, st) => { bold = st === 'bold'; }, setFontSize: (v) => { pt = v; }, setLineWidth() {}, line() {}, addPage() {}, rect() {}, text: (txt, x, y, o) => { const w = String(txt).length * pt * 0.2, x0 = o && o.align === 'right' ? x - w : o && o.align === 'center' ? x - w / 2 : x; ops.push({ txt: String(txt), x0, x1: x0 + w, y, bold, pt }); }, splitTextToSize: (s) => [s], getTextWidth: (s) => String(s).length * pt * 0.2, output: () => ({ size: 1 }) }; }
  window.jspdf = { jsPDF: J }; window.qrcode = () => ({ addData() {}, make() {}, getModuleCount: () => 21, isDark: () => false }); window.SAR_Precintos = require('../precintos-inventario.js');
  global.Image = class { set src(v) { setTimeout(() => this.onerror && this.onerror(), 0); } };

  const bulLPN = caja({ codigoSAR: 'SAR-000083', bodega: 'Bodega Central', bodegaActual: 'Bodega CAM', ubicacionActual: { codigo: 'CAM-R1', ruta: 'Estante 1' } });
  ops.length = 0;
  await B.pdf([bulLPN], 'lpn.pdf', { soloBlob: true });
  assert.ok(ops.some(o => o.txt === 'SAR-000083' && o.y < 11 && o.bold && o.pt >= 7), 'codigoSAR en cabecera negrita >=7pt');
  assert.ok(ops.some(o => /^RECIBIDO 01-12-2026/.test(o.txt) && o.y < 11), 'RECIBIDO se mantiene en cabecera');
  assert.ok(!ops.some(o => /Bodega CAM|Bodega Central/.test(o.txt)), 'bodega desactivada por defecto en etiqueta LPN');

  ops.length = 0;
  await B.pdf([bulLPN], 'lpn-bod.pdf', { soloBlob: true, incluirBodega: true });
  assert.ok(ops.some(o => /Bodega CAM/.test(o.txt)), 'con incluirBodega: true muestra la bodega actual');

  const hSin = B.htmlVistaPreviaEtiqueta({ nombre: 'APOSITO', codigoSAR: 'SAR-000083', lote: 'L1', bodega: 'Bodega CAM', total: 20 });
  assert.ok(/SAR-000083/.test(hSin) && !/Bodega CAM/.test(hSin), 'vista previa LPN omite bodega por defecto');
  const hCon = B.htmlVistaPreviaEtiqueta({ nombre: 'APOSITO', codigoSAR: 'SAR-000083', lote: 'L1', bodega: 'Bodega CAM', total: 20 }, { incluirBodega: true });
  assert.ok(/Bodega CAM/.test(hCon), 'vista previa muestra bodega si incluirBodega es true');

  const creados = await B.crear({ nombre: 'APOSITO', insumoId: 'ins1', codigoSAR: 'SAR-000083', bodega: 'Bodega CAM', lote: 'L5', vence: '2030-05-01', total: 40, porCaja: 20, proveedor: 'PROV X' });
  assert.strictEqual(creados[0].codigoSAR, 'SAR-000083');
  assert.strictEqual(creados[0].bodegaActual, 'Bodega CAM');
  assert.strictEqual(creados[0].ubicacionActual, null);
  assert.strictEqual(fsm.leer('Contadores', 'bulto-' + creados[0].folio).codigoSAR, 'SAR-000083');
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK   ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); } }
  console.log(`\n${n} ok, ${mal} con falla`); process.exitCode = mal ? 1 : 0;
})();
