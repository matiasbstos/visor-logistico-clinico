/* ==========================================================================
   PRUEBAS DE EMPAQUE DE 3 NIVELES, RECURSIVIDAD BFS Y WRITEBATCH (v21.348)
   Verifica:
   1. Creación de 1 Master (225 u.) + 9 Subcajas (25 u.) + 225 Unidades (1 u.) = 235 etiquetas
      usando writeBatch (chunks <= 400 ops), jerarquía completa y sin tocar Insumos.
   2. editarDesgloseTanda sobre 3 niveles (> 450 ops: anulación + recreación en writeBatch),
      conservando total 225 u., metadatos y sin tocar stock.
   3. Consumo en cadena (leerCajasTx):
      - Escanear 1 unidad interna (enCaja: true) → UNI ENTREGADA/0, Subcaja 25→24, Master 225→224.
      - Escanear 1 unidad emitida por sacarUnidades (sin enCaja: true) → NO descuenta al padre.
      - Anti-doble-escaneo: rechaza Master+Subcaja, Subcaja+Unidad y Master+Unidad en el mismo movimiento.
      - Escanear Subcaja completa (entera: true) → Subcaja VACIA/0, sus 25 Unidades VACIA/0, Master -25.
   4. Anulación recursiva BFS (anularBultos([masterFolio])): anula 1+9+225 = 235 docs vía writeBatch,
      dejando 0 descendientes activos huérfanos.
   5. Cero doble/triple conteo en:
      - SAR_Bultos.unidadesEtiquetas(todos) === 225
      - SAR_Regularizacion.sumarBultosActivosLote === 225
      - SAR_SaludInventario.diagnosticarSalud (stockLote = 225 + 235 bultos) → 0 falsos EXCEDE_STOCK_LOTE.
   6. Validaciones puras: uInterior > porCaja sin interiores falsos y aviso suave > 300 etiquetas.
   Uso: node tests/bultos-3-niveles.js
   ========================================================================== */
'use strict';

const assert = require('assert');
const { crearFirestore } = require('./firestore-memoria.js');

globalThis.window = globalThis;
globalThis.document = { body: { dataset: { userRole: 'superadmin' } }, addEventListener() {}, getElementById: () => null };
globalThis.sessionStorage = { getItem: () => null, setItem() {} };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

let ok = 0, mal = 0;
const pruebas = [];
const t = (nombre, fn) => pruebas.push([nombre, fn]);

function montarEntorno() {
  const m = crearFirestore();
  m.db = {};
  m.ver = m.leer;
  let batchCommits = [];
  const origWB = m.F.writeBatch;
  m.F.writeBatch = (db) => {
    const b = origWB(db);
    let count = 0;
    const origSet = b.set.bind(b);
    const origUpd = b.update.bind(b);
    const origDel = b.delete.bind(b);
    const origCommit = b.commit.bind(b);
    b.set = (...a) => { count++; return origSet(...a); };
    b.update = (...a) => { count++; return origUpd(...a); };
    b.delete = (...a) => { count++; return origDel(...a); };
    b.commit = async () => { batchCommits.push(count); return origCommit(); };
    return b;
  };
  globalThis.firebaseFirestore = m.F;
  globalThis.firebaseDb = m.db;
  globalThis.firebaseAuth = { currentUser: { email: 'qa@sar.cl' } };
  globalThis.insumosDataCache = [];
  const B = require('../bultos.js');
  B.invalidarCacheBultos();
  return { m, B, getBatchCommits: () => batchCommits, resetBatchCommits: () => { batchCommits = []; } };
}

t('resumenEmpaqueExplicito: 3 niveles (1+9+225=235), aviso >300 y uInterior > porCaja sin interiores falsos', () => {
  const { B } = montarEntorno();
  const r3 = B.resumenEmpaqueExplicito({ cajas: 1, porCaja: 225, uInterior: 25, etiquetarUnidades: true });
  assert.strictEqual(r3.nMaestras, 1);
  assert.strictEqual(r3.nInteriores, 9);
  assert.strictEqual(r3.nUnidades, 225);
  assert.strictEqual(r3.totalEtiquetas, 235);
  assert.strictEqual(r3.etiquetarUnidades, true);
  assert.strictEqual(r3.avisoVolumen, '');
  assert.ok(r3.resumenTexto.includes('1 grande') && r3.resumenTexto.includes('9 subcajas') && r3.resumenTexto.includes('225 unidades'));

  // > 300 etiquetas dispara aviso informativo no bloqueante
  const rGrande = B.resumenEmpaqueExplicito({ cajas: 2, porCaja: 200, uInterior: 25, etiquetarUnidades: true });
  assert.strictEqual(rGrande.totalEtiquetas, 2 + 16 + 400);
  assert.ok(rGrande.avisoVolumen.includes('418') && rGrande.avisoVolumen.includes('Zebra'));

  // uInterior > porCaja (25 > 10) acota uRealPeq a 10 u., NO habilita 3er nivel y avisa claramente
  const rMayor = B.resumenEmpaqueExplicito({ cajas: 1, porCaja: 10, uInterior: 25, etiquetarUnidades: true });
  assert.strictEqual(rMayor.nInteriores, 1);
  assert.strictEqual(rMayor.nUnidades, 0);
  assert.strictEqual(rMayor.etiquetarUnidades, false);
  assert.ok(rMayor.resumenTexto.includes('1 pequeña de 10 u.'), `resumen acotado a 10 u.: ${rMayor.resumenTexto}`);
  assert.ok(rMayor.avisoIgualCaja.includes('mayor'), `aviso mayor a porCaja: ${rMayor.avisoIgualCaja}`);
  assert.strictEqual(B.estadoGuiaInterior(25, true), '3niveles');
});

t('crear() de 3 niveles (1+9+225 = 235 docs) usa writeBatch <= 400 ops, enlaza padre/abuelo/enCaja y no toca Insumos', async () => {
  const { m, B, getBatchCommits } = montarEntorno();
  m.poner('Insumos', 'ins-225', { name: 'GUANTE NITRILO M', codigoSAR: 'SAR-000225', location: 'Bodega Central', quantity: 225, batches: [{ batch: 'L225', quantity: 225, expirationDate: '2028-12-31' }] });

  const creados = await B.crear({
    nombre: 'GUANTE NITRILO M',
    insumoId: 'ins-225',
    codigoSAR: 'SAR-000225',
    bodega: 'Bodega Central',
    lote: 'L225',
    vence: '2028-12-31',
    proveedor: 'CRANBERRY',
    oc: 'OC-3N-1',
    total: 225,
    porCaja: 225,
    tieneSub: true,
    subPor: 25,
    etiquetarUnidades: true
  });

  assert.strictEqual(creados.length, 235, 'debe crear 1 + 9 + 225 = 235 etiquetas');
  const div = B.dividirPorFormato(creados);
  assert.strictEqual(div.maestras.length, 1);
  assert.strictEqual(div.interiores.length, 9);
  assert.strictEqual(div.unidades.length, 225);

  const commits = getBatchCommits();
  assert.ok(commits.length >= 1 && commits.every(n => n <= 400), `writeBatch usado con <= 400 ops (${JSON.stringify(commits)})`);

  const master = div.maestras[0];
  assert.strictEqual(master.contenido, 225);
  assert.strictEqual(master.conUnidadesInternas, true);
  assert.strictEqual(master.hijos.length, 9);

  div.interiores.forEach(sub => {
    assert.strictEqual(sub.nivel, 'interior');
    assert.strictEqual(sub.padre, master.folio);
    assert.strictEqual(sub.grupo, master.folio);
    assert.strictEqual(sub.contenido, 25);
    assert.strictEqual(sub.hijos.length, 25);
  });

  const subSet = new Set(div.interiores.map(s => s.folio));
  div.unidades.forEach(u => {
    assert.ok(u.folio.startsWith('UNI-'), 'folio unidad inicia con UNI-');
    assert.strictEqual(u.nivel, 'unidad');
    assert.strictEqual(u.enCaja, true);
    assert.strictEqual(u.estado, 'ETIQUETADA');
    assert.strictEqual(u.contenido, 1);
    assert.ok(subSet.has(u.padre), 'padre es subcaja');
    assert.strictEqual(u.abuelo, master.folio, 'abuelo es master');
    assert.strictEqual(u.grupo, master.folio);
  });

  // Insumos intacto
  assert.strictEqual(m.ver('Insumos', 'ins-225').quantity, 225);
  // unidadesEtiquetas no cuenta doble ni triple
  assert.strictEqual(B.unidadesEtiquetas(creados), 225);
});

t('editarDesgloseTanda 3 niveles (235 anulados + 241 nuevos = 476 ops) usa múltiples writeBatch <= 400 sin tocar stock', async () => {
  const { m, B, getBatchCommits, resetBatchCommits } = montarEntorno();
  m.poner('Insumos', 'ins-225', { name: 'GUANTE NITRILO M', codigoSAR: 'SAR-000225', location: 'Bodega Central', quantity: 225 });

  const creados = await B.crear({
    nombre: 'GUANTE NITRILO M', insumoId: 'ins-225', codigoSAR: 'SAR-000225', bodega: 'Bodega Central',
    lote: 'L225', vence: '2028-12-31', proveedor: 'CRANBERRY', oc: 'OC-3N-1',
    total: 225, porCaja: 225, tieneSub: true, subPor: 25, etiquetarUnidades: true
  });
  const div0 = B.dividirPorFormato(creados);
  resetBatchCommits();

  // Cambiar de 9 subcajas x 25 a 15 subcajas x 15 manteniendo 3er nivel (1 + 15 + 225 = 241 nuevos + 235 anulados = 476 ops)
  const rr = await B.editarDesgloseTanda(div0.maestras, div0.interiores, {
    cajas: 1, porCaja: 225, uInterior: 15, etiquetarUnidades: true,
    unidadesActuales: div0.unidades, motivo: 'Reempaque a subcajas de 15'
  });

  assert.strictEqual(rr.maestras.length, 1);
  assert.strictEqual(rr.interiores.length, 15);
  assert.strictEqual(rr.unidades.length, 225);
  assert.strictEqual(rr.anulados.length, 235, 'anula 1 master + 9 subcajas + 225 unidades anteriores');
  assert.strictEqual(rr.maestras[0].proveedor, 'CRANBERRY');
  assert.strictEqual(rr.maestras[0].oc, 'OC-3N-1');
  assert.strictEqual(B.unidadesEtiquetas([...rr.maestras, ...rr.interiores, ...rr.unidades]), 225);

  const commits = getBatchCommits();
  assert.ok(commits.length >= 2, `476 ops se parten en >= 2 writeBatch (${JSON.stringify(commits)})`);
  assert.ok(commits.every(n => n <= 400), `ningún writeBatch supera 400 ops (${JSON.stringify(commits)})`);
  assert.strictEqual(m.ver('Insumos', 'ins-225').quantity, 225, 'stock de Insumos inalterado');
});

t('leerCajasTx: consumo en cadena de UNI interna, no-regresión de UNI suelta/sacarUnidades, subcaja completa y anti-doble-escaneo', async () => {
  const { m, B } = montarEntorno();
  const creados = await B.crear({
    nombre: 'GUANTE NITRILO M', insumoId: 'ins-225', codigoSAR: 'SAR-000225', bodega: 'Bodega Central',
    lote: 'L225', vence: '2028-12-31', total: 225, porCaja: 225, tieneSub: true, subPor: 25, etiquetarUnidades: true
  });
  const div = B.dividirPorFormato(creados);
  const master = div.maestras[0];
  const sub1 = div.interiores[0];
  const sub2 = div.interiores[1];
  const uni1 = div.unidades.find(u => u.padre === sub1.folio);
  const uniSub2 = div.unidades.find(u => u.padre === sub2.folio);

  // A) Anti-doble-escaneo en toda la cadena: Master+Unidad, Subcaja+Unidad, Master+Subcaja
  for (const par of [[master.folio, uni1.folio], [sub1.folio, uni1.folio], [master.folio, sub1.folio]]) {
    let fallo = '';
    try {
      await m.F.runTransaction(m.db, async (tx) => {
        const aplicar = await B.leerCajasTx(tx, m.F, m.db, par.map(f => ({ folio: f, qty: 1 })), { ref: 'AE-TEST-DUP' });
        aplicar();
      });
    } catch (e) { fallo = e.message; }
    assert.ok(/contenidos|quita uno/i.test(fallo), `debe bloquear doble escaneo ${par.join('+')} (recibido: ${fallo})`);
  }

  // B) Consumir 1 unidad interna (enCaja: true) → UNI ENTREGADA/0, sub1 25→24, master 225→224
  await m.F.runTransaction(m.db, async (tx) => {
    const aplicar = await B.leerCajasTx(tx, m.F, m.db, [{ folio: uni1.folio, qty: 1 }], { ref: 'AE-TEST-1' });
    aplicar();
  });
  const u1Post = m.ver('Contadores', 'bulto-' + uni1.folio);
  const s1Post = m.ver('Contadores', 'bulto-' + sub1.folio);
  const mPost = m.ver('Contadores', 'bulto-' + master.folio);
  assert.strictEqual(u1Post.estado, 'ENTREGADA');
  assert.strictEqual(u1Post.contenido, 0);
  assert.strictEqual(s1Post.contenido, 24);
  assert.strictEqual(s1Post.estado, 'ABIERTA');
  assert.strictEqual(mPost.contenido, 224);
  assert.strictEqual(mPost.estado, 'ABIERTA');

  // C) Consumir Subcaja 2 completa (qty: 25 === contenido) → sub2 VACIA/0, sus 25 unidades VACIA/0, master 224→199
  await m.F.runTransaction(m.db, async (tx) => {
    const aplicar = await B.leerCajasTx(tx, m.F, m.db, [{ folio: sub2.folio, qty: 25 }], { ref: 'AE-TEST-2' });
    aplicar();
  });
  assert.strictEqual(m.ver('Contadores', 'bulto-' + sub2.folio).estado, 'VACIA');
  assert.strictEqual(m.ver('Contadores', 'bulto-' + sub2.folio).contenido, 0);
  assert.strictEqual(m.ver('Contadores', 'bulto-' + uniSub2.folio).estado, 'ENTREGADA');
  assert.strictEqual(m.ver('Contadores', 'bulto-' + uniSub2.folio).contenido, 0);
  assert.strictEqual(m.ver('Contadores', 'bulto-' + master.folio).contenido, 199);

  // D) No-regresión: UNI emitida previamente (sin enCaja: true) NO vuelve a descontar del padre
  const uniLegadoFolio = 'UNI-2026-990001';
  m.poner('Contadores', 'bulto-' + uniLegadoFolio, {
    tipo: 'bulto', nivel: 'unidad', folio: uniLegadoFolio, padre: master.folio,
    nombre: 'GUANTE NITRILO M', lote: 'L225', bodega: 'Bodega Central', bodegaActual: 'Bodega Central',
    estado: 'ETIQUETADA', contenido: 1, inicial: 1
  });
  await m.F.runTransaction(m.db, async (tx) => {
    const aplicar = await B.leerCajasTx(tx, m.F, m.db, [{ folio: uniLegadoFolio, qty: 1 }], { ref: 'AE-TEST-3' });
    aplicar();
  });
  assert.strictEqual(m.ver('Contadores', 'bulto-' + uniLegadoFolio).estado, 'ENTREGADA');
  assert.strictEqual(m.ver('Contadores', 'bulto-' + master.folio).contenido, 199, 'UNI sin enCaja:true no toca el contenido del padre');
});

t('anularBultos([masterFolio]) descubre y anula por BFS 1+9+225 = 235 docs vía writeBatch sin dejar huérfanos', async () => {
  const { m, B, getBatchCommits, resetBatchCommits } = montarEntorno();
  const creados = await B.crear({
    nombre: 'GUANTE NITRILO M', insumoId: 'ins-225', codigoSAR: 'SAR-000225', bodega: 'Bodega Central',
    lote: 'L225', vence: '2028-12-31', total: 225, porCaja: 225, tieneSub: true, subPor: 25, etiquetarUnidades: true
  });
  const master = B.dividirPorFormato(creados).maestras[0];
  resetBatchCommits();

  const rAnul = await B.anularBultos([master.folio], { motivo: 'Error de ingreso' });
  assert.strictEqual(rAnul.anulados.length, 235, 'anula master + 9 subcajas + 225 unidades');
  assert.ok(getBatchCommits().length >= 1 && getBatchCommits().every(n => n <= 400));

  const activos = await B.listar(0, { unidades: true, forzar: true });
  assert.strictEqual(activos.length, 0, '0 etiquetas activas huérfanas tras anular la caja principal');
});

t('anti-doble/triple conteo en Regularización (sumarBultosActivosLote) y Monitor de Salud (diagnosticarSalud)', async () => {
  const { m, B } = montarEntorno();
  const insumo = {
    id: 'ins-225', name: 'GUANTE NITRILO M', codigoSAR: 'SAR-000225',
    location: 'Bodega Central', bodegaNombre: 'Bodega Central',
    quantity: 225, reservado: 0, sobregiro: 0,
    batches: [{ batch: 'L225', quantity: 225, expirationDate: '2028-12-31' }]
  };
  m.poner('Insumos', 'ins-225', insumo);

  const creados = await B.crear({
    nombre: 'GUANTE NITRILO M', insumoId: 'ins-225', codigoSAR: 'SAR-000225', bodega: 'Bodega Central',
    lote: 'L225', vence: '2028-12-31', total: 225, porCaja: 225, tieneSub: true, subPor: 25, etiquetarUnidades: true
  });

  // 1) Regularización: sumarBultosActivosLote debe contar exactamente 225 u. (no 675 ni 450)
  const Reg = require('../regularizacion-ingresos.js');
  const sumReg = Reg.sumarBultosActivosLote(creados, { insumoId: 'ins-225', nombre: 'GUANTE NITRILO M', lote: 'L225', bodega: 'Bodega Central' });
  assert.strictEqual(sumReg.sumaUnidades, 225, `sumarBultosActivosLote debe ser 225 (dio ${sumReg.sumaUnidades})`);

  // 2) Monitor de Salud: diagnosticarSalud debe reportar 0 EXCEDE_STOCK_LOTE (no 675 > 225)
  const Salud = require('../salud-inventario.js');
  const diag = Salud.diagnosticarSalud({
    insumos: [insumo],
    bultos: creados,
    actas: [],
    solicitudes: [],
    bodegas: [{ id: 'b1', name: 'Bodega Central' }]
  });
  const exc = (diag.bultosDesfasados || []).filter(x => x.subtipo === 'EXCEDE_STOCK_LOTE');
  assert.strictEqual(exc.length, 0, `Monitor de Salud no debe generar falsos EXCEDE_STOCK_LOTE (hallados: ${JSON.stringify(exc)})`);
});

t('v21.349: intercalarSubcajasYUnidades, tarjeta interactiva SVG 3er nivel y texto aclaratorio en fila vacía', () => {
  const { B } = montarEntorno();
  const s2 = { folio: 'BUL-2026-000022', nivel: 'interior', n: 2, padreN: 1 };
  const s1 = { folio: 'BUL-2026-000021', nivel: 'interior', n: 1, padreN: 1 };
  const u2 = { folio: 'UNI-2026-000201', nivel: 'unidad', padre: s2.folio, n: 1 };
  const u1b = { folio: 'UNI-2026-000102', nivel: 'unidad', padre: s1.folio, n: 2 };
  const u1a = { folio: 'UNI-2026-000101', nivel: 'unidad', padre: s1.folio, n: 1 };
  const ord = B.intercalarSubcajasYUnidades([s2, s1], [u2, u1b, u1a]);
  assert.deepStrictEqual(ord.intercalados.map(x => x.folio), [
    'BUL-2026-000021', 'UNI-2026-000101', 'UNI-2026-000102',
    'BUL-2026-000022', 'UNI-2026-000201'
  ]);
  assert.deepStrictEqual(ord.subcajasOrdenadas.map(x => x.folio), ['BUL-2026-000021', 'BUL-2026-000022']);
  assert.deepStrictEqual(ord.unidadesOrdenadas.map(x => x.folio), ['UNI-2026-000101', 'UNI-2026-000102', 'UNI-2026-000201']);

  const cardOff = B.htmlTarjeta3erNivel({ idWrap: 'w3', idChk: 'c3', checked: false, unidades: 225 });
  assert.ok(cardOff.includes('emp-card-3n') && cardOff.includes('3er nivel') && !cardOff.includes('3er nivel activo'));
  assert.ok(cardOff.includes('Agrega 225 etiquetas individuales de 1 u. en 50×30 mm'));
  assert.ok(cardOff.includes('emp-3n-master') && cardOff.includes('emp-3n-sub') && cardOff.includes('emp-3n-u1'));

  const cardOn = B.htmlTarjeta3erNivel({ idWrap: 'w3', idChk: 'c3', checked: true, unidades: 225 });
  assert.ok(cardOn.includes('is-on') && cardOn.includes('3er nivel activo'));

  const vacia = B.subtituloInterioresModal({ maestras: [{ folio: 'BUL-2026-000001' }], intsPuros: [], unisActivas: [], usarSoloPend: [] });
  assert.ok(/Editar desglose/i.test(vacia), `subtítulo vacío debe mencionar Editar desglose (${vacia})`);
});

(async () => {
  for (const [nombre, fn] of pruebas) {
    try { await fn(); ok++; console.log('OK   ' + nombre); }
    catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); }
  }
  console.log(`\n${ok} ok, ${mal} con falla`);
  process.exitCode = mal ? 1 : 0;
})();
