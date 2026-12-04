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
  assert.strictEqual(d.batch, 'L9'); assert.strictEqual(d.expirationDate, '2031-03-31');
  ['BUL-2026-000100', 'BUL-2026-000101'].forEach(f => { const c = fsm.leer('Contadores', 'bulto-' + f); assert.strictEqual(c.lote, 'L9'); assert.strictEqual(c.vence, '2031-03-31'); assert.strictEqual(c.loteOrig, 'L1'); assert.strictEqual(c.editadoTrasImprimir, true); const h = c.historial[c.historial.length - 1]; assert.strictEqual(h.accion, 'EDITADO'); assert.strictEqual(h.reasigna.mov, 'rlote-t1'); assert.deepStrictEqual(h.campos, ['lote', 'vence']); });
});

t('reasignación PARCIAL: 1 caja de 300 de un lote de 600 → solo esas 300 pasan al lote nuevo', async () => {
  const { fsm, B } = entorno();
  const r = await B.reasignarLote(['BUL-2026-000101'], { lote: 'L7', vence: '2030-01-31' }, { idMov: 'p1' });
  const d = fsm.leer('Insumos', 'ins1');
  assert.strictEqual(r.movidas, 300); assert.ok(r.parcial); assert.strictEqual(r.hay, 600);
  assert.strictEqual(d.quantity, 900); assert.strictEqual(suma(d.batches), d.quantity);
  assert.deepStrictEqual(d.batches.map(b => [b.batch, b.quantity]), [['L1', 300], ['L2', 300], ['L7', 300]]);
  assert.strictEqual(d.batch, 'L1', 'parcial: el lote principal de la ficha no cambia');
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

t('C1: la caja interior imprime la línea de proveedor y OC en la misma posición que la caja grande; «Va dentro de» se mantiene', async () => {
  const { B } = entorno(); const ops = [];
  function J() { return { setTextColor() {}, setDrawColor() {}, addImage() {}, setFont() {}, setFontSize() {}, setLineWidth() {}, line() {}, addPage() {}, rect: (x, y, w, h) => ops.push(['rect', +x.toFixed(2), +y.toFixed(2), +h.toFixed(2)]), text: (txt, x, y) => ops.push(['text', txt, +x.toFixed(2), +y.toFixed(2)]), splitTextToSize: (s) => [s], getTextWidth: (s) => String(s).length * 1.5, output: () => ({ size: 1 }) }; }
  window.jspdf = { jsPDF: J }; window.qrcode = () => ({ addData() {}, make() {}, getModuleCount: () => 21, isDark: (r, c) => (r + c) % 3 === 0 }); window.SAR_Precintos = require('../precintos-inventario.js');
  global.Image = class { set src(v) { setTimeout(() => this.onerror && this.onerror(), 0); } };
  const g = caja({ hijos: ['BUL-2026-000102'], subcajas: 1, porSubcaja: 300 }), i = caja({ folio: 'BUL-2026-000102', nivel: 'interior', padre: 'BUL-2026-000100', padreN: 1, padreDe: 2 });
  await B.pdf([g], 'x.pdf', { soloBlob: true }); const oG = ops.splice(0); await B.pdf([i], 'x.pdf', { soloBlob: true }); const oI = ops.splice(0);
  const linea = (o) => o.find(x => x[0] === 'text' && /OC 1234-56-LE26/.test(x[1]));
  assert.ok(linea(oI), 'la interior lleva proveedor y OC'); assert.strictEqual(linea(oI)[1], linea(oG)[1], 'mismo texto'); assert.deepStrictEqual(linea(oI).slice(2), linea(oG).slice(2), 'misma posición');
  assert.ok(/^PROV SPA · OC 1234-56-LE26 · REC-2026-000010/.test(linea(oI)[1]), linea(oI)[1]);   /* el ancho del texto del simulador es mayor: la fecha puede quedar recortada con «…» */
  assert.ok(oI.some(x => x[0] === 'text' && /^Va dentro de BUL-2026-000100/.test(x[1])));
  const pos = (o) => o.filter(x => x[0] === 'text').map(x => x.slice(2).join(','));
  assert.deepStrictEqual(pos(oI), pos(oG), 'mismas posiciones de texto en la interior y la grande');
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK   ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); } }
  console.log(`\n${n} ok, ${mal} con falla`); process.exitCode = mal ? 1 : 0;
})();
