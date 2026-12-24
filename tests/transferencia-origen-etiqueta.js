'use strict';
/**
 * Pruebas en Firestore en memoria (fsmem.js) para Transferencias con origen por etiqueta y verdad en el stock (v21.383 · DECISIONES 4.422).
 */
const assert = require('assert');
const path = require('path');

const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const F = crear();

globalThis.window = globalThis;
globalThis.document = {
  readyState: 'complete',
  addEventListener() {},
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  body: { dataset: { userRole: 'superadmin' } }
};
window.firebaseFirestore = F;
window.firebaseDb = F.db;
window.firebaseAuth = { currentUser: { email: 'qa@sar.cl', uid: 'u1' } };
window.addEventListener = () => {};
window.showToast = () => {};
window.SAR_Utils = { parseDate: (s) => { if (!s) return null; const d = new Date(String(s).length === 7 ? s + '-01' : s); return isNaN(d) ? null : d; } };
window.fefoCompare = (a, b) => { const t = x => { const d = window.SAR_Utils.parseDate(x && x.expirationDate); return d ? d.getTime() : Number.MAX_SAFE_INTEGER; }; return t(a) - t(b); };
const almacen = {};
globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

require(R + 'movimientos.js');
require(R + 'correlativos.js');
const B = require(R + 'bultos.js');
require(R + 'traspaso-bodegas.js');
const T = window.SAR_Traspaso;
const L = require(R + 'lector-codigos.js');

const { doc, setDoc, getDoc, getDocs, collection } = F, db = F.db;
const ver = async (col, id) => { const s = await getDoc(doc(db, col, id)); return s.exists() ? s.data() : null; };
const stockTotal = async () => {
  const sn = await getDocs(collection(db, 'Insumos'));
  let tot = 0;
  sn.forEach(x => { const d = x.data(); if (!d.fusionadoEn && d.estado !== 'FUSIONADO') tot += Number(d.quantity) || 0; });
  return tot;
};
const histAll = async () => {
  const sn = await getDocs(collection(db, 'Historial_Movimientos'));
  const out = []; sn.forEach(x => out.push({ id: x.id, ...x.data() }));
  return out;
};

let ok = 0, fail = 0;
async function p(nombre, fn) {
  try { await fn(); ok++; console.log('OK  ', nombre); }
  catch (e) { fail++; console.error('FAIL', nombre, '\n    ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e); }
}

(async () => {
  // Semilla inicial: 3 productos en 3 bodegas distintas + bultos BUL
  await setDoc(doc(db, 'Insumos', 'ins-cen'), { name: 'GUANTE NITRILO M', codigoSAR: 'SAR-000101', location: 'Bodega Central', quantity: 50, batches: [{ batch: 'L1', quantity: 50, expirationDate: '2027-08' }] });
  await setDoc(doc(db, 'Insumos', 'ins-cam'), { name: 'JERINGA 10 ML', codigoSAR: 'SAR-000102', location: 'Bodega CAM', quantity: 40, batches: [{ batch: 'L2', quantity: 40, expirationDate: '2027-09' }] });
  await setDoc(doc(db, 'Insumos', 'ins-tra'), { name: 'GASA ESTERIL 10X10', codigoSAR: 'SAR-000103', location: 'Bodega Transitoria', quantity: 30, batches: [{ batch: 'L3', quantity: 30, expirationDate: '2027-10' }] });

  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-090001'), { tipo: 'bulto', folio: 'BUL-2026-090001', estado: 'CERRADA', insumoId: 'ins-cen', nombre: 'GUANTE NITRILO M', codigoSAR: 'SAR-000101', lote: 'L1', vence: '2027-08', contenido: 50, inicial: 50, bodega: 'Bodega Central', bodegaActual: 'Bodega Central', historial: [] });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-090002'), { tipo: 'bulto', folio: 'BUL-2026-090002', estado: 'CERRADA', insumoId: 'ins-cam', nombre: 'JERINGA 10 ML', codigoSAR: 'SAR-000102', lote: 'L2', vence: '2027-09', contenido: 40, inicial: 40, bodega: 'Bodega CAM', bodegaActual: 'Bodega CAM', historial: [] });
  await setDoc(doc(db, 'Contadores', 'bulto-BUL-2026-090003'), { tipo: 'bulto', folio: 'BUL-2026-090003', estado: 'CERRADA', insumoId: 'ins-tra', nombre: 'GASA ESTERIL 10X10', codigoSAR: 'SAR-000103', lote: 'L3', vence: '2027-10', contenido: 30, inicial: 30, bodega: 'Bodega Transitoria', bodegaActual: 'Bodega Transitoria', historial: [] });

  await p('1. Tres cajas de tres bodegas en una sola operación: un solo TRA, orígenes reales en historial y stock total invariante', async () => {
    const antes = await stockTotal();
    assert.strictEqual(antes, 120);
    const entradas = [
      { id: 'ins-cen', desde: 'Bodega Central', nombre: 'GUANTE NITRILO M', clave: 'L1|2027-08', lote: 'L1', qty: 50, caja: { folio: 'BUL-2026-090001', qty: 50, entera: true }, d: await ver('Insumos', 'ins-cen') },
      { id: 'ins-cam', desde: 'Bodega CAM', nombre: 'JERINGA 10 ML', clave: 'L2|2027-09', lote: 'L2', qty: 40, caja: { folio: 'BUL-2026-090002', qty: 40, entera: true }, d: await ver('Insumos', 'ins-cam') },
      { id: 'ins-tra', desde: 'Bodega Transitoria', nombre: 'GASA ESTERIL 10X10', clave: 'L3|2027-10', lote: 'L3', qty: 30, caja: { folio: 'BUL-2026-090003', qty: 30, entera: true }, d: await ver('Insumos', 'ins-tra') }
    ];
    const grupos = T.agruparPorOrigen(entradas, 'Farmacia Transitoria');
    assert.strictEqual(grupos.length, 3, 'agrupa en 3 bodegas de origen');

    const folioOp = await window.SAR_Folio.siguiente('TRA');
    const { lineas, omitidas } = T.armarLineasTransferencia(entradas, 'Farmacia Transitoria', 'Reposición multi-origen', folioOp);
    assert.strictEqual(omitidas.length, 0);
    assert.strictEqual(lineas.length, 3);
    const rs = await T.moverVarios(lineas);
    assert.ok(rs.every(r => r.ok), 'las 3 líneas deben moverse en ok');
    assert.strictEqual(await stockTotal(), antes, 'stock total antes y después debe ser idéntico (120)');

    // Verificar origen/destino reales y un solo TRA en historial
    const hs = (await histAll()).filter(h => h.document === folioOp);
    assert.strictEqual(hs.length, 3, 'un solo folio TRA para las 3 líneas');
    assert.deepStrictEqual(hs.map(h => h.bodegaOrigen).sort(), ['Bodega CAM', 'Bodega Central', 'Bodega Transitoria']);
    assert.ok(hs.every(h => h.bodegaDestino === 'Farmacia Transitoria'));

    // Verificar etiquetas actualizadas al nuevo destino
    for (const fol of ['BUL-2026-090001', 'BUL-2026-090002', 'BUL-2026-090003']) {
      const b = await ver('Contadores', 'bulto-' + fol);
      assert.strictEqual(b.bodegaActual, 'Farmacia Transitoria', fol + ' debe quedar en Farmacia Transitoria');
    }

    // Reintento con las MISMAS líneas (idMov determinista) NO vuelve a mover stock
    const rsRetry = await T.moverVarios(lineas);
    assert.ok(rsRetry.every(r => !r.ok && r.error && r.error.ya), 'reintento debe detectar yaHecho en todas las líneas');
    assert.strictEqual(await stockTotal(), antes, 'stock total sigue intacto tras reintento');
  });

  await p('2. Caja en otra bodega que la del filtro: origenPorEtiqueta la acepta sin error (strictBodega sigue bloqueando)', async () => {
    await setDoc(doc(db, 'Contadores', 'bulto-UNI-2026-090010'), { tipo: 'bulto', nivel: 'unidad', folio: 'UNI-2026-090010', estado: 'CERRADA', insumoId: 'ins-cam', nombre: 'JERINGA 10 ML', lote: 'L2', vence: '2027-09', contenido: 1, inicial: 1, bodega: 'Bodega CAM', bodegaActual: 'Bodega CAM', historial: [] });
    // Con strictBodega (sin origenPorEtiqueta) sigue bloqueando
    const rBloq = await L.interpretar('UNI-2026-090010', { bodega: () => 'Bodega Central', strictBodega: true });
    assert.strictEqual(rBloq, null, 'strictBodega conserva el rechazo para otros llamadores');
    // Con origenPorEtiqueta acepta con su propia bodega aunque el filtro diga otra
    const rOk = await L.interpretar('UNI-2026-090010', { bodega: () => 'Bodega Central', origenPorEtiqueta: true });
    assert.ok(rOk && rOk.bodegaActual === 'Bodega CAM' && rOk.qty === 1, 'origenPorEtiqueta acepta UNI de CAM aunque el filtro diga Central');
  });

  await p('3. La verdad es el stock: etiqueta dice Central pero stock está solo en CAM -> usa CAM y avisa; sin stock -> rechaza', () => {
    const bulto = { folio: 'BUL-2026-090020', nombre: 'CATETER 18G', codigoSAR: 'SAR-000200', lote: 'LC1', bodegaActual: 'Bodega Central' };
    const fichasSoloCAM = [
      { id: 'c1', d: { name: 'CATETER 18G', codigoSAR: 'SAR-000200', location: 'Bodega Central', quantity: 0, batches: [] } },
      { id: 'c2', d: { name: 'CATETER 18G', codigoSAR: 'SAR-000200', location: 'Bodega CAM', quantity: 25, batches: [{ batch: 'LC1', quantity: 25, expirationDate: '2027-12' }] } }
    ];
    const r = T.resolverOrigenDesdeFichas(bulto, fichasSoloCAM, { destinoActual: 'Bodega Transitoria' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.origen, 'Bodega CAM');
    assert.strictEqual(r.aviso, 'La etiqueta decía Bodega Central; el stock está en Bodega CAM');

    // Sin stock de ese lote en ninguna bodega
    const rSin = T.resolverOrigenDesdeFichas(bulto, [{ id: 'c1', d: { name: 'CATETER 18G', codigoSAR: 'SAR-000200', location: 'Bodega Central', quantity: 10, batches: [{ batch: 'OTRO', quantity: 10 }] } }], { destinoActual: 'Bodega Transitoria' });
    assert.strictEqual(rSin.ok, false);
    assert.strictEqual(rSin.mensaje, 'Sin stock de este lote en el sistema');
  });

  await p('4. Lote en dos bodegas: pregunta cuando etiqueta no coincide; dos cajas del mismo lote en dos bodegas -> 2 líneas con su origen', async () => {
    await setDoc(doc(db, 'Insumos', 'dup-cen'), { name: 'SUERO 500 ML', codigoSAR: 'SAR-000300', location: 'Bodega Central', quantity: 20, batches: [{ batch: 'LS1', quantity: 20, expirationDate: '2027-11' }] });
    await setDoc(doc(db, 'Insumos', 'dup-cam'), { name: 'SUERO 500 ML', codigoSAR: 'SAR-000300', location: 'Bodega CAM', quantity: 15, batches: [{ batch: 'LS1', quantity: 15, expirationDate: '2027-11' }] });
    const fichas = [
      { id: 'dup-cen', d: await ver('Insumos', 'dup-cen') },
      { id: 'dup-cam', d: await ver('Insumos', 'dup-cam') }
    ];
    // Etiqueta dice Transitoria (no tiene), pero hay en Central (20) y CAM (15) -> elegir
    const rEl = T.resolverOrigenDesdeFichas({ folio: 'BUL-X', nombre: 'SUERO 500 ML', codigoSAR: 'SAR-000300', lote: 'LS1', bodegaActual: 'Bodega Transitoria' }, fichas, {});
    assert.strictEqual(rEl.estado, 'elegir');
    assert.strictEqual(rEl.opciones.length, 2);
    assert.strictEqual(rEl.opciones.find(o => o.origen === 'Bodega Central').libre, 20);
    assert.strictEqual(rEl.opciones.find(o => o.origen === 'Bodega CAM').libre, 15);

    // Dos cajas del mismo lote LS1, una de Central y otra de CAM -> dos líneas distintas en un mismo TRA
    const antes = await stockTotal();
    const { lineas } = T.armarLineasTransferencia([
      { id: 'dup-cen', desde: 'Bodega Central', nombre: 'SUERO 500 ML', clave: 'LS1|2027-11', lote: 'LS1', qty: 10, caja: { folio: 'BUL-2026-090031', qty: 10, entera: true }, d: fichas[0].d },
      { id: 'dup-cam', desde: 'Bodega CAM', nombre: 'SUERO 500 ML', clave: 'LS1|2027-11', lote: 'LS1', qty: 10, caja: { folio: 'BUL-2026-090032', qty: 10, entera: true }, d: fichas[1].d }
    ], 'Bodega Transitoria', '', 'TRA-2026-09099');
    assert.strictEqual(lineas.length, 2, 'debe generar 2 líneas (una por bodega de origen)');
    assert.deepStrictEqual(lineas.map(l => l.desde), ['Bodega Central', 'Bodega CAM']);
    // Sin bultos en Contadores para estas líneas manuales de prueba de stock (quitamos cajas para mover solo stock)
    const rs = await T.moverVarios(lineas.map(l => ({ ...l, marca: { folio: 'TRA-2026-09099', idMov: l.marca.idMov } })));
    assert.ok(rs.every(r => r.ok));
    assert.strictEqual(await stockTotal(), antes, 'stock total invariante al mover mismo lote desde dos bodegas');
    assert.strictEqual((await ver('Insumos', 'dup-cen')).quantity, 10);
    assert.strictEqual((await ver('Insumos', 'dup-cam')).quantity, 5);
  });

  await p('5. Caja ya en destino se rechaza; destino cambiado después marca la fila y no la mueve', () => {
    const fichas = [{ id: 'f1', d: { name: 'ALCOHOL 70%', codigoSAR: 'SAR-000400', location: 'Bodega CAM', quantity: 10, batches: [{ batch: 'LA1', quantity: 10 }] } }];
    const rDest = T.resolverOrigenDesdeFichas({ folio: 'BUL-2026-090040', nombre: 'ALCOHOL 70%', codigoSAR: 'SAR-000400', lote: 'LA1', bodegaActual: 'Bodega CAM' }, fichas, { destinoActual: 'Bodega CAM' });
    assert.strictEqual(rDest.ok, false);
    assert.strictEqual(rDest.estado, 'en_destino');
    assert.strictEqual(rDest.mensaje, 'Esta caja ya está en Bodega CAM');

    // Destino cambiado después de haber leído 2 cajas (CAM y Central) -> destino pasa a CAM
    const entradas = [
      { id: 'f1', desde: 'Bodega CAM', nombre: 'ALCOHOL 70%', clave: 'LA1|', lote: 'LA1', qty: 5, caja: { folio: 'BUL-A', qty: 5 } },
      { id: 'f2', desde: 'Bodega Central', nombre: 'GASA', clave: 'LG1|', lote: 'LG1', qty: 10, caja: { folio: 'BUL-B', qty: 10 } }
    ];
    const grupos = T.agruparPorOrigen(entradas, 'Bodega CAM');
    assert.strictEqual(grupos.find(g => g.origen === 'Bodega CAM').enDestino, true, 'marca el grupo que quedó en el mismo destino');
    assert.strictEqual(grupos.find(g => g.origen === 'Bodega Central').enDestino, false);

    const { lineas, omitidas } = T.armarLineasTransferencia(entradas, 'Bodega CAM', '', 'TRA-2026-09100');
    assert.strictEqual(omitidas.length, 1, 'omite la fila de Bodega CAM');
    assert.strictEqual(lineas.length, 1, 'solo mueve la de Bodega Central');
    assert.strictEqual(lineas[0].desde, 'Bodega Central');
  });

  await p('6. Mezcla de mano y pistola + prepararLineasBultosTraspaso conserva origen real de cada línea; En tránsito dice con qué va; código sin filtro', () => {
    // En tránsito con referencia de transferencia/solicitud
    const mTr = L.rechazo({ folio: 'BUL-2026-090050', contenido: 10, bodega: 'En tránsito', bodegaActual: 'En tránsito', historial: [{ accion: 'TRASLADO', ref: 'SOL-2026-0042', a: 'Bodega CAM', enCamino: true }] });
    assert.ok(/tránsito/i.test(mTr) && /SOL-2026-0042/.test(mTr), 'debe mencionar el folio de la solicitud/transferencia: ' + mTr);

    // Mezcla pistola (CAM, con BUL) + manual (Central, sin BUL)
    const { lineas } = T.armarLineasTransferencia([
      { id: 'm1', desde: 'Bodega CAM', nombre: 'GUANTE M', clave: 'L1|2027-08', lote: 'L1', qty: 20, caja: { folio: 'BUL-2026-090051', qty: 20 }, d: { codigoSAR: 'SAR-1' } },
      { id: 'm2', desde: 'Bodega Central', nombre: 'ALGODON 100G', clave: 'L9|2028-01', lote: 'L9', qty: 15, caja: null, d: { codigoSAR: 'SAR-2', batches: [{ batch: 'L9', quantity: 15, expirationDate: '2028-01', provider: 'PROVEEDOR X' }] } }
    ], 'Farmacia Transitoria', '', 'TRA-2026-09101');
    assert.strictEqual(lineas.length, 2);

    const paraEtiq = T.prepararLineasBultosTraspaso(lineas.map(l => ({ ...l, folio: 'TRA-2026-09101', destinoId: 'dest-' + l.id })), '', 'Farmacia Transitoria', []);
    assert.strictEqual(paraEtiq.length, 1, 'solo pide etiquetar la línea manual sin BUL');
    assert.strictEqual(paraEtiq[0].entrega.origen, 'Bodega Central', 'conserva el origen real de la línea manual');

    // Código de producto (no BUL) sin filtro de bodega
    const fUna = [{ id: 'p1', d: { name: 'TERMOMETRO', codigoSAR: 'SAR-000555', location: 'Bodega CAM', quantity: 8 } }];
    const rUna = T.resolverOrigenProductoCodigo('SAR-000555', fUna, {});
    assert.strictEqual(rUna.estado, 'ok');
    assert.strictEqual(rUna.origen, 'Bodega CAM');

    const fDos = [
      { id: 'p1', d: { name: 'TERMOMETRO', codigoSAR: 'SAR-000555', location: 'Bodega CAM', quantity: 8 } },
      { id: 'p2', d: { name: 'TERMOMETRO', codigoSAR: 'SAR-000555', location: 'Bodega Central', quantity: 12 } }
    ];
    const rDos = T.resolverOrigenProductoCodigo('SAR-000555', fDos, {});
    assert.strictEqual(rDos.estado, 'elegir');
    assert.strictEqual(rDos.opciones.length, 2);
  });

  await p('7. Cola sin conexión con dos orígenes guarda cada línea con su propio desde y se aplica sin pérdida', async () => {
    await setDoc(doc(db, 'Insumos', 'off-1'), { name: 'VENDITA 10 CM', codigoSAR: 'SAR-000601', location: 'Bodega Central', quantity: 30, batches: [{ batch: 'LO1', quantity: 30, expirationDate: '2028-01' }] });
    await setDoc(doc(db, 'Insumos', 'off-2'), { name: 'APOSITO 10X20', codigoSAR: 'SAR-000602', location: 'Bodega CAM', quantity: 25, batches: [{ batch: 'LO2', quantity: 25, expirationDate: '2028-02' }] });
    const antes = await stockTotal();
    const { lineas } = T.armarLineasTransferencia([
      { id: 'off-1', desde: 'Bodega Central', nombre: 'VENDITA 10 CM', clave: 'LO1|2028-01', lote: 'LO1', qty: 10, caja: null },
      { id: 'off-2', desde: 'Bodega CAM', nombre: 'APOSITO 10X20', clave: 'LO2|2028-02', lote: 'LO2', qty: 15, caja: null }
    ], 'Bodega Transitoria', 'Guardado offline', '');
    const cola = lineas.map(s => ({
      tipo: 'traspaso',
      titulo: `Mover ${s.qty} · ${s.name}: ${s.desde} → ${s.hasta}`,
      datos: { id: s.id, desde: s.desde, hasta: s.hasta, lotes: s.lotes, nota: s.nota }
    }));
    assert.strictEqual(cola.length, 2);
    assert.strictEqual(cola[0].datos.desde, 'Bodega Central');
    assert.strictEqual(cola[1].datos.desde, 'Bodega CAM');

    // Simular sincronización al volver internet: cada ítem se aplica con su propio `desde`
    const rs = await T.moverVarios(cola.map((c, idx) => ({ id: c.datos.id, desde: c.datos.desde, hasta: c.datos.hasta, sel: c.datos.lotes, nota: c.datos.nota, marca: { idMov: 'offline-op-' + idx } })));
    assert.ok(rs.every(r => r.ok));
    assert.strictEqual(await stockTotal(), antes, 'stock total invariante al aplicar cola offline multi-origen');
  });

  // ---------------- Revisión 4.422: puntos 1 a 6 ----------------
  await p('8. (Rev #1) IDs largos (>104 letras) que solo difieren al final: idMov únicos en una misma transacción y en lotes distintos (tam 1)', async () => {
    const prefijo = 'tras_guante-de-procedimiento-nitrilo-libre-de-polvo-caja-por-100-unidades-bodega-central-sar-melipilla-';
    assert.ok(prefijo.length >= 100, 'prefijo >= 100 letras');
    const idsTx = [prefijo + 'talla-s', prefijo + 'talla-m', prefijo + 'talla-s__2'];
    const idsLote = [prefijo + 'lote-a', prefijo + 'lote-b', prefijo + 'lote-a__2'];
    for (let i = 0; i < idsTx.length; i++) {
      await setDoc(doc(db, 'Insumos', idsTx[i]), { name: 'GUANTE LARGO TX ' + i, codigoSAR: 'SAR-00910' + i, location: 'Bodega Central', quantity: 20, batches: [{ batch: 'LT' + i, quantity: 20, expirationDate: '2028-05' }] });
    }
    for (let i = 0; i < idsLote.length; i++) {
      await setDoc(doc(db, 'Insumos', idsLote[i]), { name: 'GUANTE LARGO LOTE ' + i, codigoSAR: 'SAR-00920' + i, location: 'Bodega Central', quantity: 15, batches: [{ batch: 'LB' + i, quantity: 15, expirationDate: '2028-06' }] });
    }
    const antes = await stockTotal();

    // (a) Tres IDs largos en la MISMA transacción
    const entTx = idsTx.map((id, i) => ({ id, desde: 'Bodega Central', nombre: 'GUANTE LARGO TX ' + i, clave: `LT${i}|2028-05`, lote: 'LT' + i, qty: 10, caja: null }));
    const fol1 = 'TRA-2026-09801';
    const { lineas: linTx } = T.armarLineasTransferencia(entTx, 'Bodega CAM', 'IDs largos misma tx', fol1);
    const idMovs1 = linTx.map(l => l.marca.idMov);
    assert.strictEqual(new Set(idMovs1).size, 3, 'los 3 idMov deben ser estrictamente distintos: ' + JSON.stringify(idMovs1));
    assert.ok(idMovs1.every(x => x.length > 120), 'no debe cortar idMov en 120 caracteres');
    const rs1 = await T.moverVarios(linTx);
    assert.ok(rs1.every(r => r.ok), 'las 3 fichas largas se mueven en la misma transacción');
    for (const id of idsTx) assert.strictEqual((await ver('Insumos', id)).quantity, 10, id + ' debe quedar con 10');
    const hs1 = (await histAll()).filter(h => h.document === fol1);
    assert.strictEqual(hs1.length, 3, 'debe dejar 3 registros distintos en Historial_Movimientos (sin pisarse)');
    assert.strictEqual(await stockTotal(), antes, 'stock total invariante tras 3 IDs largos en 1 tx');

    // (b) Tres IDs largos en lotes distintos (tam: 1)
    const entLote = idsLote.map((id, i) => ({ id, desde: 'Bodega Central', nombre: 'GUANTE LARGO LOTE ' + i, clave: `LB${i}|2028-06`, lote: 'LB' + i, qty: 5, caja: null }));
    const fol2 = 'TRA-2026-09802';
    const { lineas: linLote } = T.armarLineasTransferencia(entLote, 'Bodega Transitoria', 'IDs largos tam 1', fol2);
    assert.strictEqual(new Set(linLote.map(l => l.marca.idMov)).size, 3, 'los 3 idMov para tam:1 deben ser distintos');
    const rs2 = await T.moverVarios(linLote, { tam: 1 });
    assert.ok(rs2.every(r => r.ok), 'las 3 fichas largas se mueven con tam:1');
    for (const id of idsLote) assert.strictEqual((await ver('Insumos', id)).quantity, 10, id + ' debe quedar con 10');
    const hs2 = (await histAll()).filter(h => h.document === fol2);
    assert.strictEqual(hs2.length, 3, 'debe dejar 3 registros distintos en Historial_Movimientos con tam:1');
    assert.strictEqual(await stockTotal(), antes, 'stock total invariante tras 3 IDs largos con tam:1');
  });

  await p('9. (Rev #2) Error de red en consultarFichasProducto y consultarFichasPorCodigo: avisa error de conexión, NO dice sin stock y NO guarda en caché', async () => {
    T.limpiarCaches();
    await setDoc(doc(db, 'Insumos', 'net-1'), { name: 'MASCARILLA N95 RED', codigoSAR: 'SAR-009301', location: 'Bodega CAM', quantity: 25, batches: [{ batch: 'LN95', quantity: 25, expirationDate: '2028-03' }] });
    const bulto = { folio: 'BUL-2026-099301', insumoId: 'net-1', nombre: 'MASCARILLA N95 RED', codigoSAR: 'SAR-009301', lote: 'LN95', bodegaActual: 'Bodega Central' };

    const origGetDoc = F.getDoc, origGetDocs = F.getDocs;
    F.getDoc = async () => { throw Object.assign(new Error('network unavailable'), { code: 'unavailable' }); };
    F.getDocs = async () => { throw Object.assign(new Error('network unavailable'), { code: 'unavailable' }); };
    let errProd = null, errCod = null;
    try { await T.consultarFichasProducto(bulto); } catch (e) { errProd = e; }
    try { await T.consultarFichasPorCodigo('SAR-009301'); } catch (e) { errCod = e; }
    F.getDoc = origGetDoc; F.getDocs = origGetDocs;

    assert.ok(errProd && /No pude leer el stock/i.test(errProd.message) && !/Sin stock/i.test(errProd.message), 'consultarFichasProducto debe avisar error de conexión: ' + (errProd && errProd.message));
    assert.ok(errCod && /No pude leer el stock/i.test(errCod.message) && !/Sin stock/i.test(errCod.message), 'consultarFichasPorCodigo debe avisar error de conexión: ' + (errCod && errCod.message));

    // Al volver la red, la MISMA consulta sin limpiar caché debe encontrar el stock real (no se cacheó el fallo)
    const fichasOk = await T.consultarFichasProducto(bulto);
    const resOk = T.resolverOrigenDesdeFichas(bulto, fichasOk, {});
    assert.strictEqual(resOk.ok, true, 'al volver la red debe encontrar el stock real sin estar contaminado por caché');
    assert.strictEqual(resOk.origen, 'Bodega CAM');

    // Resultado vacío tampoco se cachea: si el stock entra después, la siguiente consulta lo ve
    const bultoNuevo = { folio: 'BUL-2026-099302', nombre: 'INSUMO RECIEN LLEGADO', codigoSAR: 'SAR-009302', lote: 'LR1', bodegaActual: 'Bodega Central' };
    const vacio = await T.consultarFichasProducto(bultoNuevo);
    assert.strictEqual(vacio.length, 0);
    await setDoc(doc(db, 'Insumos', 'net-2'), { name: 'INSUMO RECIEN LLEGADO', codigoSAR: 'SAR-009302', location: 'Bodega Central', quantity: 12, batches: [{ batch: 'LR1', quantity: 12, expirationDate: '2028-04' }] });
    const ahoraSi = await T.consultarFichasProducto(bultoNuevo);
    assert.strictEqual(ahoraSi.length, 1, 'un resultado vacío no se debe guardar en caché');
  });

  await p('10. (Rev #3) Reintento seguro reutiliza folio+idMov solo si la línea no cambió; cambio de cantidad/destino usa idMov nuevo; pistoleo posterior tras éxito sí mueve', async () => {
    await setDoc(doc(db, 'Insumos', 'ret-1'), { name: 'JERINGA 5 ML REINTENTO', codigoSAR: 'SAR-009401', location: 'Bodega Central', quantity: 50, batches: [{ batch: 'LRET', quantity: 50, expirationDate: '2028-07' }] });
    const base = { id: 'ret-1', desde: 'Bodega Central', nombre: 'JERINGA 5 ML REINTENTO', clave: 'LRET|2028-07', lote: 'LRET', qty: 10, caja: null };

    // Intento 1: arma con TRA-A y guarda intentoPrevio (como si hubiera fallado la red)
    const folA = 'TRA-2026-09901';
    const { lineas: l1 } = T.armarLineasTransferencia([base], 'Bodega CAM', '', folA);
    assert.strictEqual(l1[0].reusado, false);
    const intentoPrevio = { folio: folA, idMov: l1[0].marca.idMov, huella: l1[0].huella };

    // Caso A: el servidor SÍ alcanzó a aplicar el intento 1; al reintentar SIN cambios reusa folio+idMov -> detecta yaHecho y NO duplica
    const r1 = await T.moverVarios(l1);
    assert.ok(r1[0].ok);
    assert.strictEqual((await ver('Insumos', 'ret-1')).quantity, 40);
    const { lineas: lRetry } = T.armarLineasTransferencia([{ ...base, intentoPrevio }], 'Bodega CAM', '', 'TRA-2026-09902');
    assert.strictEqual(lRetry[0].reusado, true, 'sin cambios debe reusar intentoPrevio');
    assert.strictEqual(lRetry[0].marca.folio, folA);
    assert.strictEqual(lRetry[0].marca.idMov, l1[0].marca.idMov);
    const rRetry = await T.moverVarios(lRetry);
    assert.ok(!rRetry[0].ok && rRetry[0].error && rRetry[0].error.ya, 'reintento sin cambios debe detectar yaHecho y no mover dos veces');
    assert.strictEqual((await ver('Insumos', 'ret-1')).quantity, 40);

    // Caso B: si la persona cambió la cantidad (10 -> 15) o el destino, NO reusa idMov y genera uno nuevo
    const { lineas: lCambioQty } = T.armarLineasTransferencia([{ ...base, qty: 15, intentoPrevio }], 'Bodega CAM', '', 'TRA-2026-09903');
    assert.strictEqual(lCambioQty[0].reusado, false, 'si cambió la cantidad no debe reusar idMov');
    assert.notStrictEqual(lCambioQty[0].marca.idMov, l1[0].marca.idMov);
    const { lineas: lCambioDest } = T.armarLineasTransferencia([{ ...base, intentoPrevio }], 'Bodega Transitoria', '', 'TRA-2026-09904');
    assert.strictEqual(lCambioDest[0].reusado, false, 'si cambió el destino no debe reusar idMov');

    // Caso C: pistolear más del MISMO producto DESPUÉS de una transferencia exitosa (nuevo folioOp, sin intentoPrevio) SÍ mueve de verdad
    const { lineas: lNueva } = T.armarLineasTransferencia([{ ...base, qty: 10 }], 'Bodega CAM', '', 'TRA-2026-09905');
    assert.strictEqual(lNueva[0].reusado, false);
    assert.notStrictEqual(lNueva[0].marca.idMov, l1[0].marca.idMov);
    const rNueva = await T.moverVarios(lNueva);
    assert.ok(rNueva[0].ok, 'nueva transferencia del mismo producto tras una exitosa debe moverse de verdad');
    assert.strictEqual((await ver('Insumos', 'ret-1')).quantity, 30, 'stock debe bajar de 40 a 30');
  });

  await p('11. (Rev #4) Etiqueta que apunta a una ficha unida (fusionadoEn): sigue la cadena con SAR_Fusion.seguir hasta la ficha vigente', async () => {
    T.limpiarCaches();
    require(R + 'fusion-segura.js');
    assert.ok(window.SAR_Fusion && typeof window.SAR_Fusion.seguir === 'function', 'SAR_Fusion.seguir disponible');
    // Cadena de 2 saltos: vieja-na -> intermedia -> vigente-sar (incluso cambió el nombre al oficial)
    await setDoc(doc(db, 'Insumos', 'fus-vieja'), { name: 'APOSITO #N/A VIEJO', codigoSAR: '#N/A', location: 'Bodega Central', quantity: 0, estado: 'FUSIONADO', fusionadoEn: 'fus-inter' });
    await setDoc(doc(db, 'Insumos', 'fus-inter'), { name: 'APOSITO INTERMEDIO', codigoSAR: '#N/A', location: 'Bodega Central', quantity: 0, estado: 'FUSIONADO', fusionadoEn: 'fus-vigente' });
    await setDoc(doc(db, 'Insumos', 'fus-vigente'), { name: 'APOSITO ESTERIL OFICIAL 10X10', codigoSAR: 'SAR-009501', location: 'Bodega CAM', quantity: 35, batches: [{ batch: 'LFUS', quantity: 35, expirationDate: '2028-09' }] });

    const bultoViejo = { folio: 'BUL-2026-099501', insumoId: 'fus-vieja', nombre: 'APOSITO #N/A VIEJO', codigoSAR: '#N/A', lote: 'LFUS', bodegaActual: 'Bodega Central' };
    const fichas = await T.consultarFichasProducto(bultoViejo);
    const res = T.resolverOrigenDesdeFichas(bultoViejo, fichas, { destinoActual: 'Bodega Transitoria' });
    assert.strictEqual(res.ok, true, 'debe seguir fusionadoEn y hallar la ficha vigente: ' + JSON.stringify(res));
    assert.strictEqual(res.ficha.id, 'fus-vigente');
    assert.strictEqual(res.origen, 'Bodega CAM');
    assert.strictEqual(res.libre, 35);
    assert.strictEqual(res.aviso, 'La etiqueta decía Bodega Central; el stock está en Bodega CAM');
  });

  await p('12. (Rev #5 y #6) Stock reservado usa la misma cuenta que validarContraReserva y avisa en fila; re-lectura sin caja se separa como Sin etiqueta', () => {
    require(R + 'reservas-inventario.js');
    // (a) Bloqueo total por reserva (quantity: 0, reservado: 15, lotes aún listan 15)
    const fBloq = { id: 'res-bloq', d: { name: 'SUERO RESERVADO', codigoSAR: 'SAR-009601', location: 'Bodega Central', quantity: 0, reservado: 15, reservas: { 'AE-2026-0501': 15 }, sobregiro: 0, batches: [{ batch: 'LRB', quantity: 15 }] } };
    const rBloq = T.resolverOrigenDesdeFichas({ folio: 'BUL-R1', insumoId: 'res-bloq', nombre: 'SUERO RESERVADO', lote: 'LRB', bodegaActual: 'Bodega Central' }, [fBloq], { destinoActual: 'Bodega CAM' });
    assert.strictEqual(rBloq.ok, false);
    assert.strictEqual(rBloq.estado, 'reservado');
    assert.ok(/15 u\. reservadas/.test(rBloq.mensaje) && /AE-2026-0501/.test(rBloq.mensaje), 'debe avisar reserva y folio: ' + rBloq.mensaje);

    const rCodBloq = T.resolverOrigenProductoCodigo('SAR-009601', [fBloq], { destinoActual: 'Bodega CAM' });
    assert.strictEqual(rCodBloq.ok, false);
    assert.strictEqual(rCodBloq.estado, 'reservado');

    // (b) Reserva parcial: quantity 10, reservado 20, lote con 30 -> libre tope 10 (misma cuenta que validarContraReserva)
    const fParc = { id: 'res-parc', d: { name: 'GUANTE PARCIAL', codigoSAR: 'SAR-009602', location: 'Bodega Central', quantity: 10, reservado: 20, reservas: { 'AE-2026-0502': 20 }, sobregiro: 0, batches: [{ batch: 'LRP', quantity: 30 }] } };
    const infoR = T.infoReservaFicha(fParc.d);
    assert.strictEqual(infoR.disponible, 10);
    assert.strictEqual(infoR.reservado, 20);
    const rParc = T.resolverOrigenDesdeFichas({ folio: 'BUL-R2', insumoId: 'res-parc', nombre: 'GUANTE PARCIAL', lote: 'LRP', bodegaActual: 'Bodega Central' }, [fParc], { destinoActual: 'Bodega CAM' });
    assert.strictEqual(rParc.ok, true);
    assert.strictEqual(rParc.libre, 10, 'no puede ofrecer más de las 10 u. disponibles');
    assert.ok(/20 u\. reservadas/.test(rParc.avisoReserva) && /AE-2026-0502/.test(rParc.avisoReserva), 'debe traer avisoReserva para la fila');

    // (c) Punto 6: agruparPorOrigen separa caja vs lector sin etiqueta vs manual
    const gr = T.agruparPorOrigen([
      { id: 'x1', desde: 'Bodega Central', nombre: 'A', qty: 10, caja: { folio: 'BUL-1', qty: 10 }, origenEntrada: 'lector' },
      { id: 'x2', desde: 'Bodega Central', nombre: 'A', qty: 5, caja: null, origenEntrada: 'lector' },
      { id: 'x3', desde: 'Bodega Central', nombre: 'B', qty: 3, caja: null, origenEntrada: 'manual' }
    ], 'Bodega CAM');
    assert.strictEqual(gr[0].cajas, 1);
    assert.strictEqual(gr[0].sinEtiqueta, 1, 're-lectura de caja llena sin caja se cuenta como sinEtiqueta');
    assert.strictEqual(gr[0].manuales, 1, 'agregado de lista se cuenta como manual');
  });

  console.log(`\n${ok} ok, ${fail} con falla`);
  process.exit(fail ? 1 : 0);
})();
