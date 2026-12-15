/* Pruebas de «Sacar unidades» (v21.281) con un Firestore en memoria (transacciones optimistas con reintento).
   Uso: node tests/bultos-sacar.js */
const assert = require('assert');
globalThis.window = globalThis;
globalThis.document = { getElementById: () => null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], readyState: 'complete', body: { dataset: { userRole: 'operador' } } };

const { crearFirestore } = require('./firestore-memoria.js');   /* Firestore en memoria */

let n = 0, mal = 0; const pruebas = [];
const t = (nombre, f) => pruebas.push([nombre, f]);
const caja = (o) => ({ tipo: 'bulto', folio: 'BUL-2026-004019', n: 1, de: 3, estado: 'CERRADA', nombre: 'GASA ESTERIL 10X10', insumoId: 'ins1', lote: 'L1', vence: '2030-01-31', bodega: 'Bodega Central', contenido: 300, inicial: 300, porCaja: 300, totalGrupo: 900, historial: [], ...o });
function entorno() {
  const fsm = crearFirestore();
  window.firebaseFirestore = fsm.F; window.firebaseDb = {}; window.firebaseAuth = { currentUser: { email: 'bodega@sar.cl' } };
  delete require.cache[require.resolve('../bultos.js')];
  const B = require('../bultos.js');
  fsm.poner('Insumos', 'ins1', { name: 'GASA ESTERIL 10X10', quantity: 900, location: 'Bodega Central', controlado: null });
  fsm.poner('Contadores', 'correlativo-bultos-' + new Date().getFullYear(), { valor: 4100 });
  return { fsm, B };
}
const unis = (fsm) => [...fsm.datos.entries()].filter(([k, d]) => k.startsWith('Contadores/bulto-UNI-')).map(([, d]) => d);

t('dos sacas concurrentes 10 + 5 sobre 300 → quedan 285, 15 UNI con correlativo único', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ estado: 'ABIERTA', abiertaEn: '2026-12-01T10:00:00Z', abiertaPor: 'x@sar.cl' }));
  const [a, b] = await Promise.all([B.sacarUnidades('BUL-2026-004019', 10, { idSaca: 'a1' }), B.sacarUnidades('BUL-2026-004019', 5, { idSaca: 'b1' })]);
  const c = fsm.leer('Contadores', 'bulto-BUL-2026-004019');
  assert.strictEqual(c.contenido, 285); assert.strictEqual(c.estado, 'ABIERTA'); assert.strictEqual(c.unidadesEmitidas, 15);
  assert.strictEqual(a.folios.length + b.folios.length, 15);
  const u = unis(fsm); assert.strictEqual(u.length, 15); assert.deepStrictEqual(u.map(x => x.n).sort((x, y) => x - y), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.ok(u.every(x => x.nivel === 'unidad' && x.padre === 'BUL-2026-004019' && x.estado === 'ETIQUETADA' && x.contenido === 1 && x.de === 300 && x.impresa === false && /^UNI-\d{4}-\d{6}$/.test(x.folio)));
  assert.strictEqual(c.abiertaEn, '2026-12-01T10:00:00Z', 'no pisa la fecha de apertura');
});

t('idempotencia: la misma saca (doble clic / reintento) no se repite', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja());
  const r1 = await B.sacarUnidades('BUL-2026-004019', 4, { idSaca: 'mismo' }), r2 = await B.sacarUnidades('BUL-2026-004019', 4, { idSaca: 'mismo' });
  assert.ok(!r1.repetido); assert.ok(r2.repetido); assert.deepStrictEqual(r2.folios, r1.folios); assert.strictEqual(r2.unis.length, 4);
  assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-004019').contenido, 296); assert.strictEqual(unis(fsm).length, 4);
});

t('no toca Insumos ni Historial_Movimientos; deja historial y evbulto completos', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja()); fsm.limpiarEscrituras();
  const r = await B.sacarUnidades('BUL-2026-004019', 3, { idSaca: 'ev1', motivo: 'FEFO: la otra está en otra bodega' });
  assert.ok(!fsm.escrituras().some(k => k.startsWith('Insumos/') || k.startsWith('Historial_Movimientos/')), fsm.escrituras().join(','));
  assert.strictEqual(fsm.leer('Insumos', 'ins1').quantity, 900);
  const c = fsm.leer('Contadores', 'bulto-BUL-2026-004019'), h = c.historial;
  assert.deepStrictEqual(h.map(x => x.accion), ['ABIERTA', 'SACA']);
  const s = h[1]; ['qty', 'quedan', 'por', 'en', 'insumoId', 'lote', 'bodega', 'unis'].forEach(k => assert.ok(k in s, 'falta ' + k));
  assert.strictEqual(s.qty, 3); assert.strictEqual(s.quedan, 297); assert.deepStrictEqual(s.unis, r.folios); assert.ok(/FEFO/.test(s.motivo));
  assert.ok(c.abiertaEn && c.abiertaPor === 'bodega@sar.cl');
  const ev = fsm.leer('Contadores', 'evbulto-ev1'), evA = fsm.leer('Contadores', 'evbulto-ev1-abre');
  assert.strictEqual(ev.tipo, 'evento-bulto'); assert.strictEqual(ev.accion, 'SACA'); assert.strictEqual(ev.delta, 0); assert.strictEqual(ev.qty, 3); assert.strictEqual(ev.quedan, 297);
  assert.strictEqual(ev.evInsumo, 'ins1'); assert.strictEqual(ev.folio, 'BUL-2026-004019'); assert.deepStrictEqual(ev.unis, r.folios); ['nombre', 'lote', 'vence', 'bodega', 'por', 'en'].forEach(k => assert.ok(ev[k], 'falta ' + k));
  assert.strictEqual(evA.accion, 'ABIERTA'); assert.strictEqual(evA.quedan, 300);
  assert.strictEqual(fsm.leer('Contadores', 'saca-ev1').qty, 3);
});

t('n > contenido se rechaza y no cambia nada', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ estado: 'ABIERTA', contenido: 7 }));
  await assert.rejects(() => B.sacarUnidades('BUL-2026-004019', 8, { idSaca: 'x' }), /tiene 7 u/);
  await assert.rejects(() => B.sacarUnidades('BUL-2026-004019', 0, { idSaca: 'y' }), /1 o más/);
  assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-004019').contenido, 7); assert.strictEqual(unis(fsm).length, 0);
});

t('controlado bloqueado (en la caja o en el insumo); cuarentena y vencida también', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ controlado: 'psicotropico' }));
  await assert.rejects(() => B.sacarUnidades('BUL-2026-004019', 1, { idSaca: 'c1' }), /controlado/);
  fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja()); fsm.poner('Insumos', 'ins1', { name: 'X', controlado: 'estupefaciente' });
  await assert.rejects(() => B.sacarUnidades('BUL-2026-004019', 1, { idSaca: 'c2' }), /controlado/);
  fsm.poner('Insumos', 'ins1', { name: 'X', status: 'CUARENTENA' });
  await assert.rejects(() => B.sacarUnidades('BUL-2026-004019', 1, { idSaca: 'c3' }), /CUARENTENA/);
  fsm.poner('Insumos', 'ins1', { name: 'X' }); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ vence: '2020-05' }));
  await assert.rejects(() => B.sacarUnidades('BUL-2026-004019', 1, { idSaca: 'c4' }), /vencida/);
  assert.strictEqual(unis(fsm).length, 0);
  assert.strictEqual(B.vencida('2026-11', '2026-11-30'), false); assert.strictEqual(B.vencida('2026-11', '2026-12-01'), true); assert.strictEqual(B.vencida('', '2026-12-01'), false);
});

t('caja interior: rebaja también su caja grande y la deja ABIERTA', async () => {
  const { fsm, B } = entorno();
  fsm.poner('Contadores', 'bulto-BUL-2026-000100', caja({ folio: 'BUL-2026-000100', contenido: 1000, inicial: 1000, hijos: ['BUL-2026-000101', 'BUL-2026-000102'], subcajas: 2 }));
  fsm.poner('Contadores', 'bulto-BUL-2026-000101', caja({ folio: 'BUL-2026-000101', nivel: 'interior', padre: 'BUL-2026-000100', contenido: 50, inicial: 50, porCaja: 50 }));
  await B.sacarUnidades('BUL-2026-000101', 6, { idSaca: 'i1' });
  const g = fsm.leer('Contadores', 'bulto-BUL-2026-000100'), i = fsm.leer('Contadores', 'bulto-BUL-2026-000101');
  assert.strictEqual(i.contenido, 44); assert.strictEqual(g.contenido, 994); assert.strictEqual(g.estado, 'ABIERTA'); assert.ok(g.abiertaEn);
  assert.strictEqual(g.historial[g.historial.length - 1].porInterior, 'BUL-2026-000101');
  assert.ok(!fsm.leer('Contadores', 'evbulto-i1-grande'), 'la caja grande no duplica el evento');
});

t('UNI excluida de totales, listados, FEFO, estado de impresión y faltantes', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ estado: 'ABIERTA' }));
  const r = await B.sacarUnidades('BUL-2026-004019', 2, { idSaca: 'u1' }); const u = r.unis[0];
  assert.strictEqual(B.esUnidad(u), true); assert.strictEqual(B.uds(u), 0); assert.strictEqual(B.uds(fsm.leer('Contadores', 'bulto-BUL-2026-004019')), 300);
  const l = await B.listar(5000); assert.ok(l.every(x => !B.esUnidad(x))); assert.strictEqual(l.length, 1);
  assert.strictEqual((await B.listar(5000, { unidades: true })).length, 3);
  assert.strictEqual(B.fefo(caja({ folio: 'BUL-2026-009999' }), [...r.unis, fsm.leer('Contadores', 'bulto-BUL-2026-004019')]).otras.length, 1);
  assert.strictEqual(B.estadoOC([u, u], 0).k, 'vacia');
  const oc = { numeroOC: 'OC1', recepciones: [{ ingresoAStock: true, fecha: '2026-12-01', detalle: [{ insumoName: 'GASA ESTERIL 10X10', lote: 'L1', cantidad: 300 }] }] };
  assert.strictEqual(B.faltantesOC(oc, [...r.unis, fsm.leer('Contadores', 'bulto-BUL-2026-004019')]).length, 0);
  assert.strictEqual(B.faltantesOC(oc, r.unis)[0].total, 300, 'las UNI no cubren lo recibido');
  await assert.rejects(() => B.sacar(u.folio, 1, 'SOL-1'), /unidad etiquetada/);
  await assert.rejects(() => B.sacarUnidades(u.folio, 1, { idSaca: 'u2' }), /unidad/);
});

t('lectura: 10 dígitos resuelven a UNI si no hay BUL; prefijo AIM y UNI escrito', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-UNI-2026-004120', { tipo: 'bulto', nivel: 'unidad', folio: 'UNI-2026-004120', padre: 'BUL-2026-004019' });
  fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja());
  assert.strictEqual(B.folioDe(']C02026004120'), 'BUL-2026-004120'); assert.strictEqual(B.folioDe('UNI-2026-004120'), 'UNI-2026-004120'); assert.strictEqual(B.folioDe('https://sarinventario.web.app/#bulto=UNI-2026-004120'), 'UNI-2026-004120');
  assert.deepStrictEqual(B.foliosPosibles('2026004120'), ['BUL-2026-004120', 'UNI-2026-004120']); assert.deepStrictEqual(B.foliosPosibles('BUL-2026-004019'), ['BUL-2026-004019']);
  const x = await B.leerLeido(']C02026004120'); assert.strictEqual(x.folio, 'UNI-2026-004120'); assert.ok(B.esUnidad(x.b));
  const y = await B.leerLeido('2026004019'); assert.strictEqual(y.folio, 'BUL-2026-004019'); assert.ok(!B.esUnidad(y.b));
  const z = await B.leerLeido('2026999999'); assert.strictEqual(z.b, null); assert.strictEqual(z.folio, 'BUL-2026-999999');
});

t('«volver a cerrada» con UNI emitidas: queda ABIERTA con inicial − emitidas; sin UNI vuelve CERRADA', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ estado: 'ABIERTA' }));
  await B.sacarUnidades('BUL-2026-004019', 10, { idSaca: 'v1' });
  fsm.poner('Contadores', 'bulto-BUL-2026-004019', { ...fsm.leer('Contadores', 'bulto-BUL-2026-004019'), contenido: 40 });   /* además se usaron otras sin etiqueta */
  const r = await B.volverACerrada('BUL-2026-004019', 'Se abrió por error', 'vc1'); let c = fsm.leer('Contadores', 'bulto-BUL-2026-004019');
  assert.strictEqual(c.contenido, 290); assert.strictEqual(c.estado, 'ABIERTA'); assert.strictEqual(r.accion, 'CERRADA'); assert.strictEqual(fsm.leer('Contadores', 'evbulto-vc1').quedan, 290);
  assert.strictEqual(B.topeCaja(c), 290);
  fsm.poner('Contadores', 'bulto-BUL-2026-000200', caja({ folio: 'BUL-2026-000200', estado: 'ABIERTA', contenido: 12 }));
  await B.volverACerrada('BUL-2026-000200', '', 'vc2'); c = fsm.leer('Contadores', 'bulto-BUL-2026-000200'); assert.strictEqual(c.estado, 'CERRADA'); assert.strictEqual(c.contenido, 300);
});

t('corregir lo que queda: motivo obligatorio y tope inicial − emitidas; vacía con evento', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ estado: 'ABIERTA', contenido: 100, unidadesEmitidas: 250 }));
  await assert.rejects(() => B.corregirQueda('BUL-2026-004019', 30, ''), /motivo/);
  await assert.rejects(() => B.corregirQueda('BUL-2026-004019', 60, 'recuento'), /más de 50/);
  await B.corregirQueda('BUL-2026-004019', 30, 'se contó de nuevo', 'q1');
  let c = fsm.leer('Contadores', 'bulto-BUL-2026-004019'), h = c.historial[c.historial.length - 1];
  assert.strictEqual(c.contenido, 30); assert.strictEqual(h.accion, 'QUEDAN'); assert.strictEqual(h.motivo, 'se contó de nuevo'); assert.strictEqual(h.qty, -70);
  assert.strictEqual(fsm.leer('Contadores', 'evbulto-q1').motivo, 'se contó de nuevo');
  await B.marcarVacia('BUL-2026-004019', 'vac1'); c = fsm.leer('Contadores', 'bulto-BUL-2026-004019');
  assert.strictEqual(c.estado, 'VACIA'); assert.strictEqual(fsm.leer('Contadores', 'evbulto-vac1').accion, 'VACIA');
  await B.marcarVacia('BUL-2026-004019', 'vac1');   /* repetir el mismo evento no duplica */
  assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-004019').historial.filter(x => x.accion === 'VACIA').length, 1);
});

t('despacho (leerCajasTx): una UNI sale de a 1, queda ENTREGADA y no toca su caja madre', async () => {
  const { fsm, B } = entorno(); fsm.poner('Contadores', 'bulto-BUL-2026-004019', caja({ estado: 'ABIERTA' }));
  const r = await B.sacarUnidades('BUL-2026-004019', 2, { idSaca: 'd1' }); const madre0 = fsm.leer('Contadores', 'bulto-BUL-2026-004019').contenido;
  await fsm.F.runTransaction({}, async (tx) => { const w = await B.leerCajasTx(tx, fsm.F, {}, [{ folio: r.folios[0], qty: 1 }, { folio: 'BUL-2026-004019', qty: 5 }], { ref: 'SOL-1' }); w(); });
  assert.strictEqual(fsm.leer('Contadores', 'bulto-' + r.folios[0]).estado, 'ENTREGADA');
  assert.strictEqual(fsm.leer('Contadores', 'bulto-BUL-2026-004019').contenido, madre0 - 5, 'la madre solo baja por su propia salida');
  await assert.rejects(() => fsm.F.runTransaction({}, async (tx) => { await B.leerCajasTx(tx, fsm.F, {}, [{ folio: r.folios[1], qty: 2 }], {}); }), /de a 1/);
});

t('FEFO: prioriza abiertas y las que vencen antes, en todas las bodegas', () => {
  const B = require('../bultos.js'), b = caja({ folio: 'BUL-2026-000001', vence: '2027-06-30' });
  const l = [b, caja({ folio: 'BUL-2026-000002', vence: '2027-01', bodega: 'Bodega 2' }), caja({ folio: 'BUL-2026-000003', vence: '2028-01-01' }), caja({ folio: 'BUL-2026-000004', vence: '2028-01-01', estado: 'ABIERTA', contenido: 20 }), caja({ folio: 'BUL-2026-000005', estado: 'VACIA', contenido: 0 }), caja({ folio: 'BUL-2026-000006', insumoId: 'otro', nombre: 'GASA ESTERIL 10X10', bodega: 'Externa', vence: '2026-12-31' }), caja({ folio: 'BUL-2026-000007', insumoId: 'z', nombre: 'OTRA COSA', vence: '2026-12-31' })];
  const r = B.fefo(b, l, '2026-12-04');
  assert.deepStrictEqual(r.otras.map(x => x.folio), ['BUL-2026-000006', 'BUL-2026-000002', 'BUL-2026-000004', 'BUL-2026-000003']);
  assert.deepStrictEqual(r.mejores.map(x => x.folio), ['BUL-2026-000006', 'BUL-2026-000002', 'BUL-2026-000004']);
});

t('etiqueta UNI: misma plantilla que la BUL, solo cambian los textos', async () => {
  const { B } = entorno(); const ops = [];
  function J() { return { setTextColor() {}, setDrawColor() {}, addImage() {}, setFont() {}, setFontSize() {}, setLineWidth() {}, line() {}, addPage() {}, rect: (x, y, w, h) => ops.push(['rect', +x.toFixed(2), +y.toFixed(2), +h.toFixed(2)]), text: (txt, x, y) => ops.push(['text', txt, +x.toFixed(2), +y.toFixed(2)]), splitTextToSize: (s) => [s], getTextWidth: (s) => String(s).length * 1.5, output: () => ({ size: 1 }) }; }
  window.jspdf = { jsPDF: J }; window.qrcode = () => ({ addData() {}, make() {}, getModuleCount: () => 21, isDark: (r, c) => (r + c) % 3 === 0 }); window.SAR_Precintos = require('../precintos-inventario.js');
  global.Image = class { set src(v) { setTimeout(() => this.onerror && this.onerror(), 0); } };
  const bul = caja({ folio: 'BUL-2026-004019', proveedor: 'PROV', oc: 'OC1' }); await B.pdf([bul], 'x.pdf', { soloBlob: true }); const opsBul = ops.splice(0);
  const uni = B.armarUnidad(bul, 'UNI-2026-004120', 11, 'bodega@sar.cl', '2026-12-04T15:00:00Z'); await B.pdf([uni], 'x.pdf', { soloBlob: true }); const opsUni = ops.splice(0);
  const textos = (o) => o.filter(x => x[0] === 'text').map(x => x[1]);
  assert.ok(textos(opsUni).includes('UNIDAD')); assert.ok(textos(opsUni).includes('11 / 300')); assert.ok(textos(opsUni).includes('1 u.'));
  assert.ok(textos(opsUni).some(x => /^de BUL-2026-004019 · caja 1\/3$/.test(x))); assert.ok(textos(opsUni).some(x => /Emitida 04-12-2026/.test(x)));
  const pos = (o) => o.filter(x => x[0] === 'text').map(x => x.slice(2).join(',')), geo = (o) => o.filter(x => x[0] === 'rect').map(x => x.slice(1).join(','));
  assert.deepStrictEqual(pos(opsUni), pos(opsBul), 'mismas posiciones de texto');
  const barras = (o) => o.filter(x => x[0] === 'rect' && x[2] === 44), qr = (o) => o.filter(x => x[0] === 'rect' && x[2] !== 44);
  assert.strictEqual(barras(opsUni)[0][1], barras(opsBul)[0][1], 'el código de barras parte en el mismo punto'); assert.ok(barras(opsUni).every(x => x[3] === 10.5), 'misma altura de barras');
  assert.deepStrictEqual(geo(qr(opsUni)), geo(qr(opsBul)), 'QR en la misma posición y tamaño');
  assert.ok(textos(opsUni).includes('UNI-2026-004120'));
});

t('vida del producto: muestra los eventos de la caja sin mover el saldo', () => {
  const V = require('../vida-producto.js'), p = { codigos: new Set(), nombres: new Set([V.norm('GASA ESTERIL 10X10')]) };
  const r = V.construir({ historial: [{ type: 'INGRESO_OC', quantity: 300, insumoName: 'GASA ESTERIL 10X10', date: '2026-12-01T10:00:00Z' }], insumos: [{ id: 'ins1', name: 'GASA ESTERIL 10X10', quantity: 300 }],
    cajas: [{ tipo: 'evento-bulto', insumoId: 'ins1', nombre: 'GASA ESTERIL 10X10', accion: 'SACA', folio: 'BUL-2026-004019', qty: 10, quedan: 290, lote: 'L1', bodega: 'Bodega Central', unis: ['UNI-2026-004120', 'UNI-2026-004129'], por: 'bodega@sar.cl', en: '2026-12-04T15:00:00Z', delta: 0 }, { tipo: 'saca', nombre: 'GASA ESTERIL 10X10' }] }, p);
  const e = r.eventos.find(x => x.tipo === 'EVENTO_CAJA'); assert.ok(e, 'falta el evento de caja'); assert.ok(/10 u\. sacadas/.test(e.detalle) && /UNI-2026-004120 a UNI-2026-004129/.test(e.detalle) && /quedan 290/.test(e.detalle), e.detalle);
  assert.strictEqual(r.eventos.filter(x => x.tipo === 'EVENTO_CAJA').length, 1);
  const k = V.libro(r.eventos); assert.strictEqual(k[k.length - 1].saldo, 300);
});

t('Bloque 4 leerCajasTx: traspaso completo actualiza bodegaActual, ubicacionActual e insumoId; traspaso parcial mantiene origen', async () => {
  const { fsm, B } = entorno();
  fsm.poner('Contadores', 'bulto-BUL-2026-005001', caja({
    folio: 'BUL-2026-005001', codigoSAR: 'SAR-000083', insumoId: 'ins-orig', bodega: 'Bodega Central', bodegaActual: 'Bodega Central',
    ubicacionActual: { codigo: 'BC-E1', ruta: 'Estante 1' }, contenido: 50, inicial: 50, porCaja: 50
  }));
  fsm.poner('Contadores', 'bulto-BUL-2026-005002', caja({
    folio: 'BUL-2026-005002', codigoSAR: 'SAR-000083', insumoId: 'ins-orig', bodega: 'Bodega Central', bodegaActual: 'Bodega Central',
    ubicacionActual: { codigo: 'BC-E1', ruta: 'Estante 1' }, contenido: 50, inicial: 50, porCaja: 50
  }));
  await fsm.F.runTransaction({}, async (tx) => {
    const w = await B.leerCajasTx(tx, fsm.F, {}, [{ folio: 'BUL-2026-005001', qty: 50 }, { folio: 'BUL-2026-005002', qty: 12 }], {
      ref: 'TRA-2026-00099', destino: 'Bodega CAM', directo: true, destinoInsumoId: 'ins-dest-cam', ubicacionDestino: { codigo: 'CAM-R2', ruta: 'Rack 2' }
    });
    w();
  });
  const completo = fsm.leer('Contadores', 'bulto-BUL-2026-005001');
  assert.strictEqual(completo.bodega, 'Bodega CAM');
  assert.strictEqual(completo.bodegaActual, 'Bodega CAM');
  assert.deepStrictEqual(completo.ubicacionActual, { codigo: 'CAM-R2', ruta: 'Rack 2' });
  assert.strictEqual(completo.insumoId, 'ins-dest-cam');
  const hComp = completo.historial[completo.historial.length - 1];
  assert.strictEqual(hComp.accion, 'TRASLADO');
  assert.strictEqual(hComp.de, 'Bodega Central');
  assert.strictEqual(hComp.a, 'Bodega CAM');
  assert.deepStrictEqual(hComp.ubicacionDe, { codigo: 'BC-E1', ruta: 'Estante 1' });
  assert.deepStrictEqual(hComp.ubicacionA, { codigo: 'CAM-R2', ruta: 'Rack 2' });
  assert.strictEqual(hComp.ref, 'TRA-2026-00099');

  const parcial = fsm.leer('Contadores', 'bulto-BUL-2026-005002');
  assert.strictEqual(parcial.contenido, 38);
  assert.strictEqual(parcial.estado, 'ABIERTA');
  assert.strictEqual(parcial.bodega, 'Bodega Central');
  assert.strictEqual(parcial.bodegaActual, 'Bodega Central');
  assert.deepStrictEqual(parcial.ubicacionActual, { codigo: 'BC-E1', ruta: 'Estante 1' });
  assert.strictEqual(parcial.insumoId, 'ins-orig');
  const hParc = parcial.historial[parcial.historial.length - 1];
  assert.strictEqual(hParc.accion, 'SALIDA');
  assert.strictEqual(hParc.parcial, true);
});

t('v21.340: agregarInteriores sin duplicar folio maestro, anularBultos y reemplazarTanda atomico sin tocar Insumos ni Historial', async () => {
  const { fsm, B } = entorno();
  const anio = new Date().getFullYear();
  const foMaster = `BUL-${anio}-007030`;
  fsm.poner('Insumos', 'ins-10', { name: 'SUERO 500 ML', codigoSAR: 'SAR-000777', location: 'Bodega Central', quantity: 10, batches: [{ batch: 'L10', quantity: 10 }] });
  fsm.poner('Contadores', 'bulto-' + foMaster, caja({
    folio: foMaster, grupo: foMaster, insumoId: 'ins-10', codigoSAR: 'SAR-000777',
    nombre: 'SUERO 500 ML', lote: 'L10', bodega: 'Bodega Central', bodegaActual: 'Bodega Central',
    contenido: 10, inicial: 10, porCaja: 10, estado: 'CERRADA'
  }));
  const insAntes = JSON.stringify(fsm.leer('Insumos', 'ins-10'));
  fsm.limpiarEscrituras();

  // 1. Agregar 10 interiores (de 1 u.) sobre el bulto maestro existente sin crear un segundo folio maestro
  const rInt = await B.agregarInteriores(foMaster, { subPor: 1 });
  assert.strictEqual(rInt.padre.folio, foMaster);
  assert.strictEqual(rInt.nuevosInteriores.length, 10);
  assert.strictEqual(rInt.padre.hijos.length, 10);
  assert.ok(rInt.nuevosInteriores.every(h => h.nivel === 'interior' && h.padre === foMaster && h.contenido === 1));
  assert.strictEqual(JSON.stringify(fsm.leer('Insumos', 'ins-10')), insAntes, 'agregarInteriores no toca Insumos');
  assert.ok(!fsm.escrituras().some(k => k.startsWith('Insumos/') || k.startsWith('Historial_Movimientos/')), 'agregarInteriores no toca Insumos ni Historial_Movimientos');

  // 2. Detección de tandas activas detecta solo el maestro vigente (no los interiores)
  const todos1 = await B.listar(5000);
  const tandas1 = B.buscarTandasActivas({ insumoId: 'ins-10', nombre: 'SUERO 500 ML', lote: 'L10', bodega: 'Bodega Central' }, todos1);
  assert.strictEqual(tandas1.length, 1);
  assert.strictEqual(tandas1[0].folio, foMaster);

  // 3. Reemplazo atómico: marca maestro + 10 interiores como ANULADO con reemplazadoPor y crea tanda nueva con reemplazaA
  const rReemp = await B.reemplazarTanda([foMaster], {
    nombre: 'SUERO 500 ML', insumoId: 'ins-10', codigoSAR: 'SAR-000777', bodega: 'Bodega Central',
    lote: 'L10', vence: '2029-12-01', total: 10, porCaja: 10, subPor: 2
  }, { motivo: 'Cambio a 5 cajas internas de 2 u.' });
  const viejo = fsm.leer('Contadores', 'bulto-' + foMaster);
  assert.strictEqual(viejo.estado, 'ANULADO');
  assert.strictEqual(viejo.anulado, true);
  assert.strictEqual(viejo.reemplazadoPor, rReemp.nuevoGrupo);
  assert.strictEqual(viejo.motivoAnulacion, 'Cambio a 5 cajas internas de 2 u.');
  // Sus 10 interiores también quedaron ANULADO
  rInt.nuevosInteriores.forEach(h => {
    const hd = fsm.leer('Contadores', 'bulto-' + h.folio);
    assert.strictEqual(hd.estado, 'ANULADO');
    assert.strictEqual(hd.reemplazadoPor, rReemp.nuevoGrupo);
  });
  // La nueva tanda queda activa con reemplazaA y 1 maestro + 5 interiores
  assert.strictEqual(rReemp.nuevos.length, 6);
  assert.deepStrictEqual(rReemp.nuevos[0].reemplazaA, [foMaster]);
  assert.strictEqual(JSON.stringify(fsm.leer('Insumos', 'ins-10')), insAntes, 'reemplazarTanda no toca Insumos');
  assert.ok(!fsm.escrituras().some(k => k.startsWith('Insumos/') || k.startsWith('Historial_Movimientos/')), 'reemplazarTanda no escribe Insumos ni Historial_Movimientos');

  // 4. Bloqueo estricto sobre folio ANULADO en rechazoSacar y leerCajasTx
  const msgRech = B.rechazoSacar(viejo, 1, null);
  assert.ok(/anulada/i.test(msgRech) && msgRech.includes(rReemp.nuevoGrupo), 'rechazoSacar debe bloquear ANULADO e indicar reemplazo');
  await assert.rejects(
    () => fsm.F.runTransaction({}, async (tx) => { await B.leerCajasTx(tx, fsm.F, {}, [{ folio: foMaster, qty: 1 }]); }),
    /anulada/i
  );

  // 5. anularBultos directo deja estado ANULADO y lo excluye de listar() y buscarTandasActivas()
  await B.anularBultos([rReemp.nuevoGrupo], { motivo: 'Error de prueba' });
  const nAnul = fsm.leer('Contadores', 'bulto-' + rReemp.nuevoGrupo);
  assert.strictEqual(nAnul.estado, 'ANULADO');
  const activosFin = await B.listar(5000);
  assert.strictEqual(B.buscarTandasActivas({ insumoId: 'ins-10', lote: 'L10', bodega: 'Bodega Central' }, activosFin).length, 0);
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK   ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); } }
  console.log(`\n${n} ok, ${mal} con falla`); process.exitCode = mal ? 1 : 0;
})();
