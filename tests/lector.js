/* Lector de códigos (lector-codigos.js, DECISIONES 4.331). Uso: node tests/lector.js
   Lo puro (qué es lo leído, código de producto, etiquetas que no sirven) y, sobre el Firestore en memoria de B.A. (tests/apoyo/fsmem.js):
   transferencia con cajas y unidades pistoleadas (caja completa viaja, caja parcial baja, la UNI viaja), corrección de ubicación
   (traspaso real o solo la etiqueta) y acta con cajas (el stock baja del lote de la caja y la caja baja al emitir). */
'use strict';
const assert = require('assert'), path = require('path');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const F = crear();
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'superadmin' } } };
const EMAIL = 'ba@sar.cl';
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = { currentUser: { email: EMAIL, uid: 'u1' } };
window.addEventListener = () => {}; window.showToast = () => {};
window.SAR_Utils = { parseDate: (s) => { if (!s) return null; const d = new Date(String(s).length === 7 ? s + '-01' : s); return isNaN(d) ? null : d; } };
window.fefoCompare = (a, b) => { const t = x => { const d = window.SAR_Utils.parseDate(x && x.expirationDate); return d ? d.getTime() : Number.MAX_SAFE_INTEGER; }; return t(a) - t(b); };
const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
require(R + 'movimientos.js'); require(R + 'correlativos.js');
const B = require(R + 'bultos.js'); require(R + 'traspaso-bodegas.js'); const T = window.SAR_Traspaso;
const L = require(R + 'lector-codigos.js'); const AE = require(R + 'actas-entrega.js');
const { doc, setDoc, getDoc } = F, db = F.db;
const ver = async (col, id) => { const s = await getDoc(doc(db, col, id)); return s.exists() ? s.data() : null; };
const caja = (o) => ({ tipo: 'bulto', estado: 'CERRADA', nombre: 'GASA LECTOR', lote: 'L1', vence: '2027-06', bodega: 'Bodega Central', n: 1, de: 1, historial: [], ...o });

let n = 0, mal = 0; const pruebas = []; const t = (nombre, f) => pruebas.push([nombre, f]);

t('clasificar: folio BUL, UNI, 10 dígitos de la pistola, QR con #bulto=, y código de producto', () => {
  assert.deepStrictEqual(L.clasificar('BUL-2026-000123').folios, ['BUL-2026-000123']);
  assert.deepStrictEqual(L.clasificar('UNI-2026-000123').folios, ['UNI-2026-000123']);
  assert.deepStrictEqual(L.clasificar('2026000123').folios, ['BUL-2026-000123', 'UNI-2026-000123']);
  assert.deepStrictEqual(L.clasificar('https://sarinventario.web.app/#bulto=BUL-2026-000777').folios, ['BUL-2026-000777']);
  assert.deepStrictEqual(L.clasificar(']C04538969'), { clase: 'codigo', codigo: '4538969' });
  assert.strictEqual(L.clasificar('  ').clase, 'vacio');
});
t('buscarPorCodigo: código SAR, ID Mercado Público o código interno (sin guiones ni espacios)', () => {
  const ps = [{ id: 'a', nombre: 'A', codigoSAR: 'SAR-00012' }, { id: 'b', nombre: 'B', codigoMP: '4538969' }, { id: 'c', nombre: 'C', codigo: 'X 9' }];
  assert.strictEqual(L.buscarPorCodigo('sar00012', ps).id, 'a'); assert.strictEqual(L.buscarPorCodigo('4538969', ps).id, 'b'); assert.strictEqual(L.buscarPorCodigo('x9', ps).id, 'c');
  assert.strictEqual(L.buscarPorCodigo('nada', ps), null);
});
t('rechazo: anulada, entregada, vacía, en tránsito y tag de conteo no sirven; otraBodega compara sin «SAR» ni mayúsculas', () => {
  assert.ok(L.rechazo(null)); assert.ok(/anulada/.test(L.rechazo(caja({ folio: 'X', estado: 'ANULADA', contenido: 5 }))));
  assert.ok(/entregada/.test(L.rechazo(caja({ folio: 'X', estado: 'ENTREGADA', contenido: 1 })))); assert.ok(/vacía/.test(L.rechazo(caja({ folio: 'X', contenido: 0 }))));
  assert.ok(/tránsito/.test(L.rechazo(caja({ folio: 'X', contenido: 3, bodega: 'En tránsito' })))); assert.strictEqual(L.rechazo(caja({ folio: 'X', contenido: 3 })), '');
  assert.ok(!L.otraBodega({ bodega: 'Bodega Central SAR' }, 'bodega central')); assert.ok(L.otraBodega({ bodega: 'Box 3' }, 'Bodega Central')); assert.ok(!L.otraBodega({ bodega: 'Box 3' }, ''));
});

t('transferencia con lo pistoleado: caja completa viaja, caja parcial baja (45) y la UNI viaja; stock y libro cuadran', async () => {
  await setDoc(doc(db, 'Insumos', 'gasa-c'), { name: 'GASA LECTOR', location: 'Bodega Central', quantity: 120, batches: [{ batch: 'L1', quantity: 120, expirationDate: '2027-06' }] });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000001'), caja({ folio: 'BUL-2026-000001', contenido: 50, inicial: 50, insumoId: 'gasa-c' }));
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000002'), caja({ folio: 'BUL-2026-000002', contenido: 50, inicial: 50, insumoId: 'gasa-c' }));
  await setDoc(doc(db, 'Contadores', 'bulto-UNI-2026-000010'), caja({ folio: 'UNI-2026-000010', nivel: 'unidad', contenido: 1, inicial: 1, estado: 'ETIQUETADA', insumoId: 'gasa-c' }));
  const r = await T.moverUno('gasa-c', 'Bodega Central', 'Box 1', [{ clave: 'L1|2027-06', qty: 56 }], 'prueba lector',
    { cajas: [{ folio: 'BUL-2026-000001', qty: 50 }, { folio: 'BUL-2026-000002', qty: 5 }, { folio: 'UNI-2026-000010', qty: 1 }], destinoCaja: 'Box 1', directo: true });
  const b1 = await ver('Contadores', 'bulto-BUL-2026-000001'), b2 = await ver('Contadores', 'bulto-BUL-2026-000002'), u = await ver('Contadores', 'bulto-UNI-2026-000010');
  assert.strictEqual(b1.bodega, 'Box 1'); assert.strictEqual(b1.contenido, 50, 'la caja completa viaja llena');
  assert.strictEqual(b2.bodega, 'Bodega Central'); assert.strictEqual(b2.contenido, 45); assert.strictEqual(b2.estado, 'ABIERTA');
  assert.strictEqual(u.bodega, 'Box 1');
  assert.strictEqual((await ver('Insumos', 'gasa-c')).quantity, 64); assert.strictEqual((await ver('Insumos', r.destinoId)).quantity, 56);
  const mv = F.todos('Historial_Movimientos').filter(h => h.type === 'traspaso'); assert.strictEqual(mv.length, 1); assert.strictEqual(mv[0].deltaOrigen, -56); assert.strictEqual(mv[0].deltaDestino, 56);
});
t('sin «directo» (reposición de una solicitud) la caja completa sigue quedando «En tránsito», como antes', async () => {
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000003'), caja({ folio: 'BUL-2026-000003', contenido: 10, inicial: 10, insumoId: 'gasa-c' }));
  await T.moverUno('gasa-c', 'Bodega Central', 'Box 2', [{ clave: 'L1|2027-06', qty: 10 }], 'reposición', { cajas: [{ folio: 'BUL-2026-000003', qty: 10 }], destinoCaja: 'Box 2' });
  assert.strictEqual((await ver('Contadores', 'bulto-BUL-2026-000003')).bodega, 'En tránsito');
});
t('corregir ubicación: la caja figuraba en Transitoria (con stock allá) y está en Central → traspaso de corrección con la caja', async () => {
  await setDoc(doc(db, 'Insumos', 'gasa-t'), { name: 'GASA LECTOR', location: 'Bodega Transitoria', quantity: 30, batches: [{ batch: 'L1', quantity: 30, expirationDate: '2027-06' }] });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000004'), caja({ folio: 'BUL-2026-000004', contenido: 20, inicial: 20, insumoId: 'gasa-t', bodega: 'Bodega Transitoria' }));
  const antesC = (await ver('Insumos', 'gasa-c')).quantity;
  const r = await L.corregirUbicacion(await ver('Contadores', 'bulto-BUL-2026-000004'), 'Bodega Central');
  assert.deepStrictEqual(r, { movido: 20, faltaba: 0 });
  assert.strictEqual((await ver('Insumos', 'gasa-t')).quantity, 10); assert.strictEqual((await ver('Insumos', 'gasa-c')).quantity, antesC + 20);
  const b = await ver('Contadores', 'bulto-BUL-2026-000004'); assert.strictEqual(b.bodega, 'Bodega Central'); assert.strictEqual(b.contenido, 20);
  assert.ok(F.todos('Historial_Movimientos').some(h => h.type === 'traspaso' && /Corrección de ubicación/.test(h.nota || '')));
});
t('corregir ubicación sin stock del lote donde figuraba: solo cambia la etiqueta (y sus interiores), sin mover stock', async () => {
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000005'), caja({ folio: 'BUL-2026-000005', contenido: 12, inicial: 12, bodega: 'Bodega Fantasma', hijos: ['BUL-2026-000006'] }));
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000006'), caja({ folio: 'BUL-2026-000006', nivel: 'interior', padre: 'BUL-2026-000005', contenido: 12, inicial: 12, bodega: 'Bodega Fantasma' }));
  const movs0 = F.todos('Historial_Movimientos').length;
  const r = await L.corregirUbicacion(await ver('Contadores', 'bulto-BUL-2026-000005'), 'Bodega Central');
  assert.deepStrictEqual(r, { movido: 0, faltaba: 12 });
  assert.strictEqual((await ver('Contadores', 'bulto-BUL-2026-000005')).bodega, 'Bodega Central'); assert.strictEqual((await ver('Contadores', 'bulto-BUL-2026-000006')).bodega, 'Bodega Central');
  assert.ok((await ver('Contadores', 'bulto-BUL-2026-000005')).historial.some(h => h.accion === 'UBICACION'));
  assert.strictEqual(F.todos('Historial_Movimientos').length, movs0, 'no se escribe movimiento de stock');
});
t('acta con caja pistoleada: el stock baja del lote de la caja (no del que vence antes) y la caja baja al emitir', async () => {
  await setDoc(doc(db, 'Insumos', 'gasa-a'), { name: 'GASA ACTA', location: 'Bodega Central', quantity: 60, batches: [{ batch: 'VIEJO', quantity: 30, expirationDate: '2027-01' }, { batch: 'CAJA', quantity: 30, expirationDate: '2028-01' }] });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-000007'), caja({ folio: 'BUL-2026-000007', nombre: 'GASA ACTA', lote: 'CAJA', contenido: 30, inicial: 30, insumoId: 'gasa-a' }));
  const bActa = { origen: 'Bodega Central', centro: 'CESFAM LECTOR', items: [{ id: 'gasa-a', nombre: 'GASA ACTA', cantidad: 10, cajas: [{ folio: 'BUL-2026-000007', qty: 10, lote: 'CAJA' }] }], pendientes: [], documentos: [] };
  // emitida con reserva: reserva del lote de la caja y la caja aún no baja
  const ar = await AE.emitirDiferido(bActa, EMAIL);
  const acta = await ver('Actas_Entrega', ar.numero);
  assert.deepStrictEqual(acta.items[0].cajas, [{ folio: 'BUL-2026-000007', qty: 10, lote: 'CAJA' }]);
  assert.strictEqual(acta.items[0].reserva.lotes[0].batch, 'CAJA');
  assert.strictEqual((await ver('Contadores', 'bulto-BUL-2026-000007')).contenido, 30, 'la caja baja cuando el stock sale, no al reservar');
  await AE.anular(ar.numero, 'prueba', EMAIL);
  // emitida directa: sale del lote CAJA y la caja queda con 20
  await AE.emitir(bActa, EMAIL);
  const ins = await ver('Insumos', 'gasa-a'); assert.strictEqual(ins.batches.find(b => b.batch === 'CAJA').quantity, 20); assert.strictEqual(ins.batches.find(b => b.batch === 'VIEJO').quantity, 30);
  const b = await ver('Contadores', 'bulto-BUL-2026-000007'); assert.strictEqual(b.contenido, 20); assert.strictEqual(b.estado, 'ABIERTA');
});

t('volver a leer la misma UNI suma 1 u. más del mismo lote (sin ligar otra vez la etiqueta); caja ya completa pregunta unidades del lote', async () => {
  await setDoc(doc(db, 'Contadores', 'bulto-UNI-2026-000020'), caja({ folio: 'UNI-2026-000020', nivel: 'unidad', contenido: 1, inicial: 1, estado: 'ETIQUETADA', insumoId: 'gasa-c', lote: 'L1' }));
  const ctx = { bodega: () => 'Bodega Central', productos: () => [], leidos: new Map() };
  const r1 = await L.interpretar('UNI-2026-000020', ctx); assert.strictEqual(r1.tipo, 'unidad'); assert.strictEqual(r1.caja.folio, 'UNI-2026-000020');
  ctx.leidos = new Map([['UNI-2026-000020', 1]]);
  const r2 = await L.interpretar('UNI-2026-000020', ctx); assert.ok(r2, 'no debe bloquear'); assert.strictEqual(r2.qty, 1); assert.strictEqual(r2.caja, null); assert.strictEqual(r2.lote, 'L1');
  const r3 = await L.interpretar('UNI-2026-000020', ctx); assert.strictEqual(r3.qty, 1); assert.strictEqual(r3.lote, 'L1');
});

t('sin colisión global: oc-lector.js conserva window.SAR_Lector y lector-codigos.js expone window.SAR_LectorCodigos', () => {
  delete require.cache[require.resolve(R + 'oc-lector.js')];
  delete require.cache[require.resolve(R + 'lector-codigos.js')];
  require(R + 'oc-lector.js');
  require(R + 'lector-codigos.js');
  assert.strictEqual(typeof window.SAR_Lector.leerArchivo, 'function', 'oc-lector mantiene window.SAR_Lector.leerArchivo');
  assert.strictEqual(typeof window.SAR_Lector.cargarPdfJs, 'function', 'oc-lector mantiene window.SAR_Lector.cargarPdfJs');
  assert.strictEqual(typeof window.SAR_LectorCodigos.montar, 'function', 'lector-codigos expone window.SAR_LectorCodigos.montar');
});

t('Bloque 4 LPN en Traspasos: pistoleo dinámico auto-origen, bloqueo de bodega distinta, prioridad codigoSAR y unificación SAR_Bultos', async () => {
  await setDoc(doc(db, 'Insumos', 'ap-orig'), {
    name: 'APOSITO 10X20', codigoSAR: 'SAR-000083', codigoMP: '998877', location: 'Bodega Transitoria',
    quantity: 80, unidadesPorCaja: 20, batches: [{ batch: 'L1', quantity: 80, expirationDate: '2029-05-01', provider: 'CRANBERRY', oc: 'OC-777', rec: 'REC-77' }]
  });
  await setDoc(doc(db, 'Insumos', 'ap-cam-adoptado'), {
    name: 'APOSITO 10X20', codigoSAR: 'SAR-000083', codigoMP: '998877', location: 'Bodega CAM',
    quantity: 10, batches: [{ batch: 'L0', quantity: 10, expirationDate: '2028-01-01' }]
  });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-008001'), caja({
    folio: 'BUL-2026-008001', nombre: 'APOSITO 10X20', codigoSAR: 'SAR-000083', insumoId: 'ap-orig', lote: 'L1', vence: '2029-05-01',
    bodega: 'Bodega Transitoria', bodegaActual: 'Bodega Transitoria', ubicacionActual: { codigo: 'BT-E2', ruta: 'Estante 2' }, contenido: 20, inicial: 20
  }));
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-008002'), caja({
    folio: 'BUL-2026-008002', nombre: 'APOSITO 10X20', codigoSAR: 'SAR-000083', insumoId: 'ap-orig', lote: 'L1', vence: '2029-05-01',
    bodega: 'Bodega Transitoria', bodegaActual: 'Bodega Transitoria', contenido: 20, inicial: 20
  }));
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-008003'), caja({
    folio: 'BUL-2026-008003', nombre: 'OTRO', insumoId: 'x', bodega: 'Bodega CAM', bodegaActual: 'Bodega CAM', contenido: 10, inicial: 10
  }));

  // 1. Validación auto-origen y bloqueo estricto de bodega distinta
  const vAuto = T.validarBodegaBultoTraspaso(await ver('Contadores', 'bulto-BUL-2026-008001'), '');
  assert.strictEqual(vAuto.ok, true); assert.strictEqual(vAuto.autoOrigen, true); assert.strictEqual(vAuto.bodega, 'Bodega Transitoria'); assert.strictEqual(vAuto.ubicacion, 'Estante 2');
  const vOk = T.validarBodegaBultoTraspaso(await ver('Contadores', 'bulto-BUL-2026-008002'), 'Bodega Transitoria');
  assert.strictEqual(vOk.ok, true); assert.strictEqual(vOk.autoOrigen, false);
  const vBloq = T.validarBodegaBultoTraspaso(await ver('Contadores', 'bulto-BUL-2026-008003'), 'Bodega Transitoria');
  assert.strictEqual(vBloq.ok, false); assert.ok(/Bodega CAM/.test(vBloq.mensaje));

  // 2. strictBodega en L.interpretar bloquea mezclar bodega distinta
  const rBloq = await L.interpretar('BUL-2026-008003', { bodega: () => 'Bodega Transitoria', strictBodega: true, productos: () => [], leidos: new Map() });
  assert.strictEqual(rBloq, null);

  // 3. Traspaso completo + parcial con destino resuelto por codigoSAR + bodega (ap-cam-adoptado)
  const rMov = await T.moverUno('ap-orig', 'Bodega Transitoria', 'Bodega CAM', [{ clave: 'L1|2029-05-01', qty: 25 }], 'traspaso lpn', {
    cajas: [{ folio: 'BUL-2026-008001', qty: 20 }, { folio: 'BUL-2026-008002', qty: 5 }], destinoCaja: 'Bodega CAM', directo: true
  });
  assert.strictEqual(rMov.destinoId, 'ap-cam-adoptado');
  const b1 = await ver('Contadores', 'bulto-BUL-2026-008001'), b2 = await ver('Contadores', 'bulto-BUL-2026-008002');
  assert.strictEqual(b1.bodegaActual, 'Bodega CAM');
  assert.strictEqual(b1.ubicacionActual, null);
  assert.strictEqual(b1.insumoId, 'ap-cam-adoptado');
  assert.strictEqual(b1.historial[b1.historial.length - 1].accion, 'TRASLADO');
  assert.strictEqual(b2.bodegaActual, 'Bodega Transitoria');
  assert.strictEqual(b2.contenido, 15);
  assert.strictEqual(b2.insumoId, 'ap-orig');
  const movTr = F.todos('Historial_Movimientos').filter(h => h.bodegaOrigen === 'Bodega Transitoria' && h.bodegaDestino === 'Bodega CAM').pop();
  assert.deepStrictEqual(movTr.bultos, ['BUL-2026-008001', 'BUL-2026-008002']);

  // 4. prepararLineasBultosTraspaso omite líneas que ya viajaron con BUL-... y conserva proveedor/OC/codigoSAR en las demás
  const dOrig = await ver('Insumos', 'ap-orig');
  const lineas = T.prepararLineasBultosTraspaso([
    { id: 'ap-orig', destinoId: 'ap-cam-adoptado', name: 'APOSITO 10X20', d: dOrig, lotes: [{ clave: 'L1|2029-05-01', qty: 20 }], cajas: [{ folio: 'BUL-2026-008001', qty: 20 }] },
    { id: 'ap-orig', destinoId: 'ap-cam-adoptado', name: 'APOSITO 10X20', d: dOrig, lotes: [{ clave: 'L1|2029-05-01', qty: 15 }], cajas: [] }
  ], 'Bodega Transitoria', 'Bodega CAM', []);
  assert.strictEqual(lineas.length, 1);
  assert.strictEqual(lineas[0].total, 15);
  assert.strictEqual(lineas[0].codigoSAR, 'SAR-000083');
  assert.strictEqual(lineas[0].proveedor, 'CRANBERRY');
  assert.strictEqual(lineas[0].oc, 'OC-777');
  assert.strictEqual(lineas[0].rec, 'REC-77');
});

t('v21.340: pistoleo de etiqueta ANULADO se bloquea en Lector y Traspasos mostrando folio de reemplazo', async () => {
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-009100'), caja({
    folio: 'BUL-2026-009100', nombre: 'APOSITO 10X20', insumoId: 'ap-orig', lote: 'L1',
    bodega: 'Bodega Central', bodegaActual: 'Bodega Central', contenido: 20, inicial: 20,
    estado: 'ANULADO', anulado: true, reemplazadoPor: 'BUL-2026-009101', motivoAnulacion: 'Reetiquetado'
  }));
  const docAnul = await ver('Contadores', 'bulto-BUL-2026-009100');
  const msg = L.rechazo(docAnul);
  assert.ok(/anulada/i.test(msg) && msg.includes('BUL-2026-009101'), 'L.rechazo debe bloquear ANULADO e indicar reemplazo');
  const resInt = await L.interpretar('BUL-2026-009100', { bodega: () => 'Bodega Central', productos: () => [], leidos: new Map() });
  assert.strictEqual(resInt, null, 'L.interpretar debe rechazar folio ANULADO');
  const vTr = T.validarBodegaBultoTraspaso(docAnul, '');
  assert.strictEqual(vTr.ok, false);
  assert.ok(/anulada/i.test(vTr.mensaje) && vTr.mensaje.includes('BUL-2026-009101'), 'Traspasos debe bloquear folio ANULADO con reemplazo');
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK    ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); } }
  console.log(`\n${n} OK · ${mal} con falla`); process.exit(mal ? 1 : 0);
})();
