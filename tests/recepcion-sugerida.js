/* 4.384 Sugerencia opcional de Bodega de Recepción Transitoria en flujos de entrada y traspasos.
   Uso: node tests/recepcion-sugerida.js
   Corre sobre Firestore en memoria (tests/apoyo/fsmem.js) sin red:
   1) SAR_BodegaRecepcion.recepcionDe(nombrePrincipal) tras cargarBodegas()
   2) SAR_Traspaso.sugerirRecepcionDestino(origen, destino)
   3) Traspaso real hacia «Recepción · Bodega Central» no queda absorbido por el sobregiro de Bodega Central
   4) Verificación estática de integración, botón «Ingresar en …» y escape HTML en los 4 módulos de entrada. */
'use strict';
const fsNode = require('fs'), path = require('path'), assert = require('assert');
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
  body: { dataset: { userRole: 'admin' }, getAttribute: () => 'admin' },
  dispatchEvent() {}
};
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
window.firebaseFirestore = F;
window.firebaseDb = F.db;
window.firebaseAuth = { currentUser: { email: 'op@sar.cl', uid: 'u1' } };
window.addEventListener = () => {};
window.showToast = () => {};
window.escapeHTML = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

require(R + 'movimientos.js');
const BR = require(R + 'bodega-recepcion.js');
const TR = require(R + 'traspaso-bodegas.js');
const { doc, getDoc, setDoc } = F, db = F.db;

let ok = 0, mal = 0;
async function t(nombre, fn) {
  try { await fn(); ok++; console.log('ok  ' + nombre); }
  catch (e) { mal++; console.log('MAL ' + nombre + '\n    ' + (e && e.stack || e)); }
}

(async () => {
  /* Sembrar bodegas reales en fsmem */
  await setDoc(doc(db, 'Bodegas', 'bod-central'), { name: 'Bodega Central', type: 'principal', isActive: true, archivada: false });
  await setDoc(doc(db, 'Bodegas', 'bod-cam'), { name: 'Bodega CAM', type: 'transitoria', isActive: true, archivada: false });
  await setDoc(doc(db, 'Bodegas', 'bod-farm'), { name: 'Farmacia', type: 'despacho', isActive: true, archivada: false });
  await setDoc(doc(db, 'Bodegas', 'bod-rec-central'), {
    ...BR.construirDocBodegaRecepcion({ bodegaDestino: 'Bodega Central', bodegaDestinoId: 'bod-central' })
  });
  await setDoc(doc(db, 'Bodegas', 'bod-rec-farm-arch'), {
    ...BR.construirDocBodegaRecepcion({ bodegaDestino: 'Farmacia', bodegaDestinoId: 'bod-farm' }),
    archivada: true,
    isActive: false
  });

  await BR.cargarBodegas(true, { f: F, db });

  await t('recepcionDe encuentra la bodega de recepción activa de una principal y omite archivadas o recepciones', async () => {
    const r1 = BR.recepcionDe('Bodega Central');
    assert.ok(r1, 'Bodega Central debe devolver su recepción activa');
    assert.strictEqual(r1.name, 'Recepción · Bodega Central');
    assert.strictEqual(r1.bodegaDestino, 'Bodega Central');

    /* Insensible a mayúsculas/espacios y soporta objeto bodega */
    const rNorm = BR.recepcionDe('  bodega   central ');
    assert.ok(rNorm && rNorm.name === 'Recepción · Bodega Central');
    const rObj = BR.recepcionDe({ id: 'bod-central', name: 'Bodega Central' });
    assert.ok(rObj && rObj.name === 'Recepción · Bodega Central');

    /* Sin recepción activa, archivada o ya siendo recepción -> null */
    assert.strictEqual(BR.recepcionDe('Bodega CAM'), null, 'Bodega sin recepción devuelve null');
    assert.strictEqual(BR.recepcionDe('Farmacia'), null, 'Recepción archivada NO se sugiere');
    assert.strictEqual(BR.recepcionDe('Recepción · Bodega Central'), null, 'No sugiere recepción para una recepción');
    assert.strictEqual(BR.recepcionDe(''), null);
  });

  await t('sugerirRecepcionDestino en traspaso-bodegas sugiere en destino principal y no sugiere si origen ya es esa recepción', async () => {
    const s1 = TR.sugerirRecepcionDestino('Bodega CAM', 'Bodega Central', BR);
    assert.ok(s1 && s1.name === 'Recepción · Bodega Central', 'CAM -> Central sugiere Recepción · Bodega Central');

    const sDesdeRec = TR.sugerirRecepcionDestino('Recepción · Bodega Central', 'Bodega Central', BR);
    assert.strictEqual(sDesdeRec, null, 'Desde Recepción · Central hacia Central NO debe sugerir volver a sí misma');

    const sHaciaRec = TR.sugerirRecepcionDestino('Bodega CAM', 'Recepción · Bodega Central', BR);
    assert.strictEqual(sHaciaRec, null, 'Si destino ya es Recepción · Central no duplica sugerencia');

    const sIgual = TR.sugerirRecepcionDestino('Bodega Central', 'Bodega Central', BR);
    assert.strictEqual(sIgual, null);

    const sSinRec = TR.sugerirRecepcionDestino('Bodega Central', 'Bodega CAM', BR);
    assert.strictEqual(sSinRec, null);
  });

  await t('traspaso hacia Recepción · Bodega Central deja stock 100 % disponible sin ser absorbido por sobregiro de Central', async () => {
    const SKU = 'SAR-000120';
    const NOM = 'GUANTE NITRILO M CAJA 100';
    /* Bodega Central tiene sobregiro histórico de 50 u. y stock 0 */
    await setDoc(doc(db, 'Insumos', 'ins-central-sg'), {
      name: NOM, name_lowercase: NOM.toLowerCase(), codigoSAR: SKU,
      location: 'Bodega Central', bodegaNombre: 'Bodega Central',
      quantity: 0, sobregiro: 50, batches: []
    });
    /* Bodega CAM tiene 30 u. disponibles */
    await setDoc(doc(db, 'Insumos', 'ins-cam-src'), {
      name: NOM, name_lowercase: NOM.toLowerCase(), codigoSAR: SKU,
      location: 'Bodega CAM', bodegaNombre: 'Bodega CAM',
      quantity: 30, sobregiro: 0,
      batches: [{ batch: 'L2026', quantity: 30, expirationDate: '2028-06-01' }]
    });

    const destinoSug = TR.sugerirRecepcionDestino('Bodega CAM', 'Bodega Central', BR);
    assert.strictEqual(destinoSug.name, 'Recepción · Bodega Central');

    const res = await TR.moverUno(
      'ins-cam-src',
      'Bodega CAM',
      destinoSug.name,
      [{ clave: 'L2026|2028-06-01', qty: 20 }],
      'Ingreso en recepción transitoria por sugerencia'
    );
    assert.ok(res && res.destinoId, 'Traspaso exitoso hacia Recepción · Bodega Central');

    const snCam = await getDoc(doc(db, 'Insumos', 'ins-cam-src'));
    const snCentral = await getDoc(doc(db, 'Insumos', 'ins-central-sg'));
    const snRec = await getDoc(doc(db, 'Insumos', res.destinoId));

    assert.strictEqual(snCam.data().quantity, 10, 'Origen CAM baja de 30 a 10');
    assert.strictEqual(snCentral.data().sobregiro, 50, 'Sobregiro de Bodega Central permanece intacto (no absorbió el traspaso)');
    assert.strictEqual(snCentral.data().quantity, 0, 'Stock de Bodega Central no se alteró');
    assert.strictEqual(snRec.data().location, 'Recepción · Bodega Central');
    assert.strictEqual(snRec.data().quantity, 20, '20 u. disponibles en Recepción · Bodega Central');
    assert.strictEqual(Number(snRec.data().sobregiro || 0), 0);
  });

  await t('los 4 flujos de entrada integran recepcionDe, botón «Ingresar en …» sin forzar y escape HTML', async () => {
    const archivos = [
      'seguimiento-oc.js',
      'ingresos-sin-oc-ui.js',
      'regularizacion-ingresos.js',
      'traspaso-bodegas.js'
    ];
    for (const f of archivos) {
      const src = fsNode.readFileSync(path.join(R, f), 'utf8');
      assert.ok(src.includes('recepcionDe('), `${f} consulta SAR_BodegaRecepcion.recepcionDe`);
      assert.ok(src.includes('brt-btn-usar-recep'), `${f} renderiza botón opcional brt-btn-usar-recep`);
      assert.ok(src.includes('Ingresar en ${esc('), `${f} muestra «Ingresar en <Recepción>» escapado con esc()`);
    }
  });

  console.log(`\n${ok} ok, ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
