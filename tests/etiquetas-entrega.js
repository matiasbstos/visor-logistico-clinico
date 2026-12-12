/* Pruebas de 4.348: unidad al pedir (Unidades / Cajas) y etiquetas al entregar (prellenado, no duplicar, corregir lote sin tocar stock).
   Firestore en memoria. Uso: node tests/etiquetas-entrega.js */
const assert = require('assert');
globalThis.window = globalThis;
globalThis.document = { getElementById: () => null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], readyState: 'complete', body: { dataset: { userRole: 'operador' } } };
const { crearFirestore } = require('./firestore-memoria.js');

let n = 0, mal = 0; const pruebas = [];
const t = (nombre, f) => pruebas.push([nombre, f]);
const suma = (l) => (l || []).reduce((s, b) => s + Number(b.quantity || 0), 0);
const S = require('../solicitudes-insumos.js'), E = require('../etiquetas-entrega.js');

t('solicitud: Unidades → Cajas usa las u/caja de la ficha; cantidad sigue en unidades', () => {
  const l = { nombre: 'GUANTE NITRILO M', cantidad: 2, porCaja: 100 };
  assert.strictEqual(S.equivUnidad(l), '1 caja = 100 u.');
  S.fijarUnidad(l, 'caja');
  assert.strictEqual(l.unidad, 'caja'); assert.strictEqual(l.cajas, 2); assert.strictEqual(l.cantidad, 200, 'el stock y el reparto trabajan en unidades');
  assert.strictEqual(S.textoPide(l), '2 cajas = 200 u. (100 u./caja)');
  S.fijarCant(l, 1); assert.strictEqual(l.cantidad, 100); assert.strictEqual(S.textoPide(l), '1 caja = 100 u. (100 u./caja)');
  S.fijarUnidad(l, 'u'); assert.ok(!('unidad' in l) && !('cajas' in l)); assert.strictEqual(l.cantidad, 1, 'vuelve a unidades con el mismo número');
  const sin = S.fijarUnidad({ nombre: 'X', cantidad: 3 }, 'caja');
  assert.strictEqual(sin.cantidad, 3); assert.ok(/no dice cuántas/.test(S.textoPide(sin)), 'sin u/caja en la ficha lo decide bodega');
  const ls = S.agregarLinea([{ nombre: 'GUANTE NITRILO M', cantidad: 100, unidad: 'caja', cajas: 1, porCaja: 100, manual: false }], { nombre: 'GUANTE NITRILO M', cantidad: 1 });
  assert.strictEqual(ls[0].cajas, 2); assert.strictEqual(ls[0].cantidad, 200, 'agregar de nuevo suma en la unidad elegida');
  assert.ok(/× 200 \(2 cajas = 200 u\./.test(S.textoPicking({ lineas: ls })), 'el picking muestra la equivalencia');
});

t('solicitud: limpiarSol conserva unidad/cajas/porCaja válidos y quita basura', () => {
  const s = S.limpiarSol({ estado: 'NUEVA', lineas: [{ nombre: 'A', cantidad: 50, unidad: 'caja', cajas: 1, porCaja: 50 }, { nombre: 'B', cantidad: 2, unidad: 'par', cajas: 9, porCaja: 0 }] }, 'SI-1');
  assert.deepStrictEqual([s.lineas[0].unidad, s.lineas[0].cajas, s.lineas[0].porCaja], ['caja', 1, 50]);
  assert.ok(!('unidad' in s.lineas[1]) && !('cajas' in s.lineas[1]) && !('porCaja' in s.lineas[1]));
});

t('entrega → editor PRELLENADO: producto, lote, venc., empaque de la ficha, destino y documento; junta el mismo lote', () => {
  const l = E.lineasEditor([
    { nombre: 'GASA ESTERIL 10X10', insumoId: 'ins1', codigoMP: '123', lote: 'l1', vence: '2030-01-31', cantidad: 200, porCaja: 100 },
    { nombre: 'GASA ESTERIL 10X10', insumoId: 'ins1', lote: 'L1', vence: '2030-01-31', cantidad: 100, porCaja: 100 },
    { nombre: 'SUERO', insumoId: 'ins2', lote: '', cantidad: 0 }],
    { tipo: 'solicitud', doc: 'SOL-2026-0007', origen: 'Bodega Central', destino: 'Urgencia', fecha: '2026-12-11' });
  assert.strictEqual(l.length, 1, 'cantidad 0 no genera etiqueta');
  const x = l[0];
  assert.deepStrictEqual([x.nombre, x.insumoId, x.codigoMP, x.lote, x.vence, x.total, x.porCaja, x.bodega, x.fechaRecepcion], ['GASA ESTERIL 10X10', 'ins1', '123', 'L1', '2030-01-31', 300, 100, 'Urgencia', '2026-12-11']);
  assert.strictEqual(x.rec, 'SOL-2026-0007 · Bodega Central → Urgencia', 'documento, origen y destino en la línea de origen de la etiqueta');
  assert.deepStrictEqual(x._antes, { lote: 'L1', vence: '2030-01-31' }, 'recuerda el lote del sistema para detectar correcciones');
  assert.deepStrictEqual(E.calcEmpaque(300, 100, 25), { cajas: 3, interiores: 4 });
});

t('no duplicar: producto y lote con etiqueta activa (o cajas pistoleadas) no se vuelve a etiquetar', () => {
  const lineas = E.lineasEditor([{ nombre: 'GASA', insumoId: 'ins1', lote: 'L1', cantidad: 100 }, { nombre: 'GASA', insumoId: 'ins1', lote: 'L2', cantidad: 50 }, { nombre: 'APOSITO', insumoId: 'ins3', lote: 'A', cantidad: 5, bultos: ['BUL-2026-000900'] }, { nombre: 'VENDA', insumoId: 'ins4', lote: 'V', cantidad: 5 }], { doc: 'ACT-1' });
  const bultos = [{ folio: 'BUL-2026-000001', nombre: 'GASA', insumoId: 'ins1', lote: 'L1', estado: 'CERRADA' }, { folio: 'BUL-2026-000002', nombre: 'GASA', insumoId: 'ins1', lote: 'L2', estado: 'VACIA' }, { folio: 'BUL-2026-000003', nombre: 'VENDA', insumoId: 'ins4', lote: 'V', estado: 'ANULADA' }, { folio: 'BUL-2026-000004', nombre: 'GASA', insumoId: 'ins1', lote: 'L2', nivel: 'interior', estado: 'CERRADA' }];
  const r = E.separar(lineas, bultos);
  assert.deepStrictEqual(r.conEtiqueta.map(x => [x.linea.lote, x.folios]), [['L1', ['BUL-2026-000001']], ['A', ['BUL-2026-000900']]]);
  assert.deepStrictEqual(r.nuevas.map(x => x.lote), ['L2', 'V'], 'vacía, anulada o solo interior no cuentan como etiqueta activa');
});

function entorno() {
  const fsm = crearFirestore();
  window.firebaseFirestore = fsm.F; window.firebaseDb = {}; window.firebaseAuth = { currentUser: { email: 'bodega@sar.cl' } };
  delete require.cache[require.resolve('../bultos.js')];
  const B = require('../bultos.js');
  const lotes = [{ batch: 'L1', quantity: 300, expirationDate: '2030-01-31' }, { batch: 'L2', quantity: 100, expirationDate: '2029-06-30' }];
  fsm.poner('Insumos', 'ins1', { name: 'GASA ESTERIL 10X10', quantity: 400, batch: 'L2', expirationDate: '2029-06-30', location: 'Urgencia', batches: lotes });
  fsm.poner('Contadores', 'correlativo-bultos-' + new Date().getFullYear(), { valor: 500 });
  return { fsm, B };
}
const movs = (fsm) => [...fsm.datos.entries()].filter(([k]) => k.startsWith('Historial_Movimientos/')).map(([, d]) => d);

t('corregir el lote en el editor de la entrega: etiquetas con lote nuevo, ficha REASIGNA_LOTE y el stock NO cambia', async () => {
  const { fsm, B } = entorno();
  const [g] = E.lineasEditor([{ nombre: 'GASA ESTERIL 10X10', insumoId: 'ins1', lote: 'L1', vence: '2030-01-31', cantidad: 200, porCaja: 100 }], { doc: 'SOL-2026-0007', origen: 'Bodega Central', destino: 'Urgencia' });
  assert.ok(!B.cambiaLoteEntrega(g), 'sin corregir no hay reasignación');
  const r = await B.crearEntrega({ ...g, lote: 'l9', vence: '2031-05-31', origen: 'entrega' });
  assert.ok(!r.error, r.error); assert.strictEqual(r.l.length, 2, '2 cajas de 100');
  r.l.forEach(b => { assert.strictEqual(b.lote, 'L9'); const c = fsm.leer('Contadores', 'bulto-' + b.folio); assert.strictEqual(c.lote, 'L9'); assert.strictEqual(c.vence, '2031-05-31'); assert.strictEqual(c.loteOrig, 'L1'); });
  const d = fsm.leer('Insumos', 'ins1');
  assert.strictEqual(d.quantity, 400, 'quantity intacto'); assert.strictEqual(suma(d.batches), 400);
  assert.deepStrictEqual(d.batches.map(b => [b.batch, b.quantity]).sort(), [['L1', 100], ['L2', 100], ['L9', 200]]);
  const m = movs(fsm); assert.strictEqual(m.length, 1); assert.strictEqual(m[0].type, 'REASIGNA_LOTE'); assert.strictEqual(m[0].delta, 0);
});

t('sin corrección: solo se crean etiquetas (ni ficha ni historial)', async () => {
  const { fsm, B } = entorno(), antes = JSON.stringify(fsm.leer('Insumos', 'ins1'));
  const [g] = E.lineasEditor([{ nombre: 'GASA ESTERIL 10X10', insumoId: 'ins1', lote: 'L2', vence: '2029-06-30', cantidad: 100, porCaja: 50 }], { doc: 'TRA-1' });
  const r = await B.crearEntrega(g);
  assert.strictEqual(r.l.length, 2); assert.strictEqual(JSON.stringify(fsm.leer('Insumos', 'ins1')), antes); assert.strictEqual(movs(fsm).length, 0);
});

t('si la corrección no se puede (reservas, cuarentena…), las etiquetas quedan con el lote del sistema y se avisa', async () => {
  const { fsm, B } = entorno(); fsm.poner('Insumos', 'ins1', { ...fsm.leer('Insumos', 'ins1'), status: 'CUARENTENA' });
  const [g] = E.lineasEditor([{ nombre: 'GASA ESTERIL 10X10', insumoId: 'ins1', lote: 'L1', vence: '2030-01-31', cantidad: 100 }], { doc: 'ACT-9' });
  const r = await B.crearEntrega({ ...g, porCaja: 100, lote: 'L5' });
  assert.ok(/CUARENTENA/.test(r.error)); assert.strictEqual(fsm.leer('Contadores', 'bulto-' + r.l[0].folio).lote, 'L1'); assert.strictEqual(fsm.leer('Insumos', 'ins1').quantity, 400);
});

t('4.357 editor: corregir nombre y u/caja actualiza la ficha en todas las bodegas, sin tocar stock; deja EDITA_FICHA', async () => {
  const { fsm, B } = entorno();
  fsm.poner('Insumos', 'ins1b', { name: 'GASA ESTERIL 10X10', quantity: 50, batch: 'Z', location: 'Central', unidadesPorCaja: 100, batches: [{ batch: 'Z', quantity: 50, expirationDate: '2030-01-31' }] });
  fsm.poner('Catalogo_Productos', 'gasa-esteril-10x10', { descripcion: 'GASA ESTERIL 10X10' });
  const antes = [fsm.leer('Insumos', 'ins1').quantity, fsm.leer('Insumos', 'ins1b').quantity];
  const r = await B.actualizarFichaProducto('ins1', { nombre: 'GASA ESTERIL 10 X 10 CM', porCaja: 200 }, { confirmar: async (pl) => { assert.strictEqual(pl.hermanos.length, 2); return true; } });
  assert.strictEqual(r.fichas, 2);
  ['ins1', 'ins1b'].forEach(k => { const d = fsm.leer('Insumos', k); assert.strictEqual(d.name, 'GASA ESTERIL 10 X 10 CM'); assert.strictEqual(d.unidadesPorCaja, 200); assert.ok(d.nombresAnteriores.includes('GASA ESTERIL 10X10')); });
  assert.deepStrictEqual([fsm.leer('Insumos', 'ins1').quantity, fsm.leer('Insumos', 'ins1b').quantity], antes, 'quantity intacto');
  assert.strictEqual(suma(fsm.leer('Insumos', 'ins1').batches), 400);
  assert.strictEqual(fsm.leer('Catalogo_Productos', 'gasa-esteril-10x10').descripcion, 'GASA ESTERIL 10 X 10 CM');
  const m = movs(fsm); assert.strictEqual(m.length, 1); assert.strictEqual(m[0].type, 'EDITA_FICHA'); assert.strictEqual(m[0].delta, 0);
  assert.deepStrictEqual(await B.actualizarFichaProducto('ins1', { nombre: 'GASA ESTERIL 10 X 10 CM', porCaja: 200 }), { sinCambio: true });
});

t('4.357 editor: nombre que ya es de otro producto se rechaza; cancelar no cambia nada; sin rol no se puede', async () => {
  const { fsm, B } = entorno();
  fsm.poner('Insumos', 'otro', { name: 'Suero Fisiologico 500', quantity: 5, batches: [] });
  const foto = () => JSON.stringify([fsm.leer('Insumos', 'ins1'), fsm.leer('Insumos', 'otro')]), f0 = foto();
  await assert.rejects(() => B.actualizarFichaProducto('ins1', { nombre: 'suero fisiológico 500', porCaja: 0 }), /Ya existe otro producto/);
  assert.strictEqual(foto(), f0); assert.strictEqual(movs(fsm).length, 0);
  assert.deepStrictEqual(await B.actualizarFichaProducto('ins1', { nombre: 'GASA NUEVA', porCaja: 10 }, { confirmar: async () => false }), { cancelado: true });
  assert.strictEqual(foto(), f0);
  document.body.dataset.userRole = 'consulta';
  try { await assert.rejects(() => B.actualizarFichaProducto('ins1', { nombre: 'GASA NUEVA', porCaja: 10 }), /administrador u operador/); } finally { document.body.dataset.userRole = 'operador'; }
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK   ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); } }
  console.log(`\n${n} ok, ${mal} con falla`); process.exitCode = mal ? 1 : 0;
})();
