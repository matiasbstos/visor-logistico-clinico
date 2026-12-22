/* ==========================================================================
   PRUEBAS: BODEGAS DE RECEPCIÓN TRANSITORIA (v21.342)
   --------------------------------------------------------------------------
   Verifica:
   1. Modelo RECEPCION_TRANSITORIA sin renombrar bodegas principales existentes.
   2. Helper contextual (badgeHtml / bannerHtml / XSS / sin emojis).
   3. Ingreso 100% disponible en recepción transitoria mientras bodega destino tiene sobregiro histórico.
   4. Bloqueo preventivo de consolidación cuando existe reservado > 0 o sobregiro > 0.
   5. Bloqueo para rol no-admin (operador) en consolidación y archivado.
   6. Consolidación atómica completa: traspaso de lotes, fusión y creación en destino,
      reubicación de bultos LPN sin duplicados, re-ejecución idempotente, archivado final
      y cuadre delta 0 en Kardex (Global, Bodega y Lote) con MAX_CAMPOS <= 45.
   ========================================================================== */
'use strict';

const assert = require('assert');
const { crear } = require('./apoyo/fsmem');

// Entorno mínimo de navegador para cargar módulos reales
global.window = global.window || {};
global.document = {
  body: {
    dataset: { userRole: 'superadmin' },
    getAttribute(k) { return k === 'data-user-role' ? this.dataset.userRole : null; }
  }
};
global.window.fefoCompare = (a, b) => String((a && a.expirationDate) || '9999').localeCompare(String((b && b.expirationDate) || '9999'));
global.window.firebaseAuth = { currentUser: { email: 'admin@sar.cl' } };

const SAR_Mov = require('../movimientos.js');
const SAR_Kardex = require('../kardex-producto.js');
const SAR_ExistenciasMaestro = require('../existencias-maestro.js');
const BR = require('../bodega-recepcion.js');

global.window.SAR_Mov = SAR_Mov;
global.window.SAR_Kardex = SAR_Kardex;
global.window.SAR_ExistenciasMaestro = SAR_ExistenciasMaestro;
global.window.SAR_BodegaRecepcion = BR;

let ok = 0;
async function test(nombre, fn) {
  await fn();
  ok++;
  console.log(`  ok  ${nombre}`);
}

(async () => {
  console.log('--- Suite: Bodegas de Recepción Transitoria (v21.342) ---');

  await test('1. Modelo RECEPCION_TRANSITORIA con nombre sugerido y aviso por defecto sin renombrar destino', async () => {
    const docRec = BR.construirDocBodegaRecepcion({
      bodegaDestino: 'Bodega Central',
      bodegaDestinoId: 'bod-central',
      managerName: 'Encargado Turno',
      capacityMetrics: '20 pallets'
    });
    assert.strictEqual(docRec.name, 'Recepción · Bodega Central');
    assert.strictEqual(docRec.tipo, 'RECEPCION_TRANSITORIA');
    assert.strictEqual(docRec.type, 'recepcion_transitoria');
    assert.strictEqual(docRec.bodegaDestino, 'Bodega Central');
    assert.strictEqual(docRec.avisoOperativo, 'Stock en recepción transitoria destinado a Bodega Central mientras se completa su inventario físico');
    assert.strictEqual(docRec.archivada, false);
    assert.strictEqual(docRec.isActive, true);
    assert.strictEqual(BR.esRecepcionTransitoria(docRec), true);
    assert.throws(() => BR.construirDocBodegaRecepcion({ bodegaDestino: 'Bodega Central', name: 'Bodega Central' }), /distinto/i);
  });

  await test('2. Helper contextual escapa HTML y muestra destino y aviso operativo', async () => {
    BR.actualizarCatalogo([
      { id: 'bod-central', name: 'Bodega Central', type: 'principal', isActive: true },
      {
        id: 'bod-rec-cen',
        name: 'Recepción · Bodega Central',
        tipo: 'RECEPCION_TRANSITORIA',
        type: 'recepcion_transitoria',
        bodegaDestino: 'Bodega Central',
        avisoOperativo: 'Aviso <script>alert(1)</script> inventario',
        isActive: true,
        archivada: false
      }
    ]);
    const av = BR.avisoDe('Recepción · Bodega Central');
    assert.ok(av && av.esRecepcion);
    assert.strictEqual(av.bodegaDestino, 'Bodega Central');
    assert.strictEqual(BR.avisoDe('Bodega Central'), null);

    const badge = BR.badgeHtml('Recepción · Bodega Central', { corto: true });
    assert.ok(badge.includes('Recepción -&gt; Bodega Central'));
    assert.ok(!badge.includes('<script>'));

    const banner = BR.bannerHtml('Recepción · Bodega Central', { contexto: 'Existencias', conAccionConsolidar: true });
    assert.ok(banner.includes('RECEPCIÓN TRANSITORIA'));
    assert.ok(banner.includes('Consolidar en Bodega Central'));
    assert.ok(!banner.includes('<script>'));
  });

  await test('3. Ingreso en recepción transitoria disponible 100% aunque bodega principal tenga sobregiro histórico', async () => {
    const F = crear();
    const db = F.db;
    global.window.firebaseFirestore = F;
    global.window.firebaseDb = db;

    await F.setDoc(F.doc(db, 'Bodegas', 'bod-central'), { name: 'Bodega Central', type: 'principal', isActive: true });
    await F.setDoc(F.doc(db, 'Bodegas', 'bod-rec-cen'), {
      name: 'Recepción · Bodega Central',
      tipo: 'RECEPCION_TRANSITORIA',
      type: 'recepcion_transitoria',
      bodegaDestino: 'Bodega Central',
      bodegaDestinoId: 'bod-central',
      avisoOperativo: BR.textoAvisoDefecto('Bodega Central'),
      isActive: true,
      archivada: false
    });

    // Bodega Central tiene sobregiro histórico de 400 u. (Contable -400, Disponible 0)
    await F.setDoc(F.doc(db, 'Insumos', 'ins-cen-1'), {
      name: 'GUANTE NITRILO M',
      codigoSAR: 'SAR-800001',
      location: 'Bodega Central',
      bodegaNombre: 'Bodega Central',
      quantity: 0,
      sobregiro: 400,
      sobregiroDetalle: [{ acta: 'AE-2026-0001', qty: 400 }],
      reservado: 0,
      batches: []
    });
    // Ingreso a Recepción · Bodega Central: 100 u. en Lote R1
    await F.setDoc(F.doc(db, 'Insumos', 'ins-rec-1'), {
      name: 'GUANTE NITRILO M',
      codigoSAR: 'SAR-800001',
      location: 'Recepción · Bodega Central',
      bodegaNombre: 'Recepción · Bodega Central',
      quantity: 100,
      sobregiro: 0,
      reservado: 0,
      batches: [{ batch: 'LOTE-R1', quantity: 100, expirationDate: '2027-08-31', fechaIngreso: '2026-12-15', oc: 'OC-100' }]
    });

    const grupos = SAR_ExistenciasMaestro.agrupar(F.todos('Insumos').map((d) => ({ id: d.id, data: d })));
    assert.strictEqual(grupos.length, 1);
    // Disponible consolidado = max(0, 0-400) + max(0, 100-0) = 100 (NO absorbido por sobregiro de Central)
    assert.strictEqual(grupos[0].disponibleTotal, 100);
    assert.strictEqual(grupos[0].contableTotal, -300);

    // Bodega Central jamás fue renombrada
    const bCen = (await F.getDoc(F.doc(db, 'Bodegas', 'bod-central'))).data();
    assert.strictEqual(bCen.name, 'Bodega Central');
  });

  await test('4. Bloqueo de consolidación cuando hay reservado > 0 o sobregiro > 0 y bloqueo a rol no-admin', async () => {
    const F = crear();
    const db = F.db;
    global.window.firebaseFirestore = F;
    global.window.firebaseDb = db;

    const origen = {
      id: 'bod-rec-cam',
      name: 'Recepción · Bodega CAM',
      tipo: 'RECEPCION_TRANSITORIA',
      type: 'recepcion_transitoria',
      bodegaDestino: 'Bodega CAM',
      bodegaDestinoId: 'bod-cam',
      isActive: true,
      archivada: false
    };
    await F.setDoc(F.doc(db, 'Bodegas', 'bod-cam'), { name: 'Bodega CAM', type: 'principal', isActive: true });
    await F.setDoc(F.doc(db, 'Bodegas', 'bod-rec-cam'), origen);
    await F.setDoc(F.doc(db, 'Insumos', 'ins-rec-res'), {
      name: 'JERINGA 5ML',
      codigoSAR: 'SAR-800002',
      location: 'Recepción · Bodega CAM',
      quantity: 30,
      reservado: 10,
      reservas: { 'AE-2026-0999': 10 },
      sobregiro: 0,
      batches: [{ batch: 'L-RES', quantity: 30, expirationDate: '2027-06-30' }]
    });

    const plan = await BR.planificarConsolidacion(origen, { f: F, db });
    assert.strictEqual(plan.bloqueado, true);
    assert.strictEqual(plan.bloqueos.reservas.length, 1);
    assert.strictEqual(plan.bloqueos.reservas[0].reservado, 10);

    await assert.rejects(
      () => BR.ejecutarConsolidacion(origen, { f: F, db, rol: 'admin', usuario: 'admin@sar.cl' }),
      (err) => err && err.code === 'sar/consolidacion-bloqueada'
    );

    // Bloqueo para rol no-admin (operador) incluso después de limpiar reserva
    await F.updateDoc(F.doc(db, 'Insumos', 'ins-rec-res'), { reservado: 0, reservas: {} });
    await assert.rejects(
      () => BR.ejecutarConsolidacion(origen, { f: F, db, rol: 'operador', usuario: 'op@sar.cl' }),
      (err) => err && err.code === 'sar/sin-permiso'
    );
    await assert.rejects(
      () => BR.archivarBodegaRecepcion(origen, { f: F, db, rol: 'operador', usuario: 'op@sar.cl' }),
      (err) => err && err.code === 'sar/sin-permiso'
    );
  });

  await test('5. Consolidación atómica completa + LPN sin duplicados + idempotencia + archivado + 7 invariantes Kardex delta 0', async () => {
    const F = crear();
    const db = F.db;
    global.window.firebaseFirestore = F;
    global.window.firebaseDb = db;

    const origen = {
      id: 'bod-rec-cen',
      name: 'Recepción · Bodega Central',
      tipo: 'RECEPCION_TRANSITORIA',
      type: 'recepcion_transitoria',
      bodegaDestino: 'Bodega Central',
      bodegaDestinoId: 'bod-central',
      avisoOperativo: BR.textoAvisoDefecto('Bodega Central'),
      isActive: true,
      archivada: false
    };
    await F.setDoc(F.doc(db, 'Bodegas', 'bod-central'), { name: 'Bodega Central', type: 'principal', isActive: true });
    await F.setDoc(F.doc(db, 'Bodegas', 'bod-rec-cen'), origen);

    // SKU 1 ya existe en Bodega Central (LOTE-A = 50); en Recepción tiene LOTE-A = 30 y LOTE-B = 20
    await F.setDoc(F.doc(db, 'Insumos', 'ins-cen-1'), {
      name: 'APOSITO ESTERIL 10X10',
      codigoSAR: 'SAR-800010',
      location: 'Bodega Central',
      bodegaNombre: 'Bodega Central',
      quantity: 50,
      sobregiro: 0,
      reservado: 0,
      batches: [{ batch: 'LOTE-A', quantity: 50, expirationDate: '2027-05-31', fechaIngreso: '2026-10-01' }]
    });
    await F.setDoc(F.doc(db, 'Insumos', 'ins-rec-1'), {
      name: 'APOSITO ESTERIL 10X10',
      codigoSAR: 'SAR-800010',
      location: 'Recepción · Bodega Central',
      bodegaNombre: 'Recepción · Bodega Central',
      quantity: 50,
      sobregiro: 0,
      reservado: 0,
      batches: [
        { batch: 'LOTE-A', quantity: 30, expirationDate: '2027-05-31', fechaIngreso: '2026-12-01', oc: 'OC-501' },
        { batch: 'LOTE-B', quantity: 20, expirationDate: '2028-01-31', fechaIngreso: '2026-12-10', oc: 'OC-502' }
      ]
    });
    // SKU 2 es nuevo en Bodega Central (solo existe en Recepción)
    await F.setDoc(F.doc(db, 'Insumos', 'ins-rec-2'), {
      name: 'GASA ESTERIL 5X5',
      codigoSAR: 'SAR-800011',
      location: 'Recepción · Bodega Central',
      bodegaNombre: 'Recepción · Bodega Central',
      quantity: 40,
      sobregiro: 0,
      reservado: 0,
      batches: [{ batch: 'LOTE-G1', quantity: 40, expirationDate: '2027-09-30', fechaIngreso: '2026-12-12' }]
    });

    // Registrar ingresos iniciales en Historial_Movimientos para validar Kardex desde 0
    await F.runTransaction(db, async (tx) => {
      SAR_Mov.registrar(tx, {
        ref: F.doc(db, 'Historial_Movimientos', 'ing-init-cen-1'),
        type: 'INGRESO_OC', efecto: 'STOCK', insumoId: 'ins-cen-1', insumoName: 'APOSITO ESTERIL 10X10',
        delta: 50, quantity: 50, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega Central',
        batch: 'LOTE-A', lotes: [{ lote: 'LOTE-A', vence: '2027-05-31', q: 50 }], codigoSAR: 'SAR-800010',
        document: 'OC-400', user: 'admin@sar.cl'
      });
      SAR_Mov.registrar(tx, {
        ref: F.doc(db, 'Historial_Movimientos', 'ing-init-rec-1'),
        type: 'INGRESO_OC', efecto: 'STOCK', insumoId: 'ins-rec-1', insumoName: 'APOSITO ESTERIL 10X10',
        delta: 50, quantity: 50, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Recepción · Bodega Central',
        batch: 'MULTI-LOTE', lotes: [{ lote: 'LOTE-A', vence: '2027-05-31', q: 30 }, { lote: 'LOTE-B', vence: '2028-01-31', q: 20 }],
        codigoSAR: 'SAR-800010', document: 'OC-501', user: 'admin@sar.cl'
      });
      SAR_Mov.registrar(tx, {
        ref: F.doc(db, 'Historial_Movimientos', 'ing-init-rec-2'),
        type: 'INGRESO_OC', efecto: 'STOCK', insumoId: 'ins-rec-2', insumoName: 'GASA ESTERIL 5X5',
        delta: 40, quantity: 40, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Recepción · Bodega Central',
        batch: 'LOTE-G1', lotes: [{ lote: 'LOTE-G1', vence: '2027-09-30', q: 40 }], codigoSAR: 'SAR-800011',
        document: 'OC-503', user: 'admin@sar.cl'
      });
    });

    // Bultos LPN activos en Recepción (1 activo para SKU 1, 1 activo para SKU 2, 1 ANULADO que no debe moverse)
    await F.setDoc(F.doc(db, 'Contadores', 'bulto-BUL-2026-990001'), {
      tipo: 'bulto', folio: 'BUL-2026-990001', estado: 'CERRADA', insumoId: 'ins-rec-1',
      nombre: 'APOSITO ESTERIL 10X10', codigoSAR: 'SAR-800010', lote: 'LOTE-A', vence: '2027-05-31',
      contenido: 30, bodega: 'Recepción · Bodega Central', bodegaActual: 'Recepción · Bodega Central',
      ubicacionActual: { codigo: 'REC-01', ruta: 'Recepción / 01' }, historial: []
    });
    await F.setDoc(F.doc(db, 'Contadores', 'bulto-BUL-2026-990002'), {
      tipo: 'bulto', folio: 'BUL-2026-990002', estado: 'CERRADA', insumoId: 'ins-rec-2',
      nombre: 'GASA ESTERIL 5X5', codigoSAR: 'SAR-800011', lote: 'LOTE-G1', vence: '2027-09-30',
      contenido: 40, bodega: 'Recepción · Bodega Central', bodegaActual: 'Recepción · Bodega Central',
      ubicacionActual: null, historial: []
    });
    await F.setDoc(F.doc(db, 'Contadores', 'bulto-BUL-2026-990003'), {
      tipo: 'bulto', folio: 'BUL-2026-990003', estado: 'ANULADO', anulado: true, insumoId: 'ins-rec-1',
      nombre: 'APOSITO ESTERIL 10X10', codigoSAR: 'SAR-800010', lote: 'LOTE-A', contenido: 10,
      bodega: 'Recepción · Bodega Central', bodegaActual: 'Recepción · Bodega Central', historial: []
    });

    const cantBultosAntes = F.todos('Contadores').filter((x) => x.tipo === 'bulto').length;
    const plan = await BR.planificarConsolidacion(origen, { f: F, db });
    assert.strictEqual(plan.bloqueado, false);
    assert.strictEqual(plan.totalSkus, 2);
    assert.strictEqual(plan.totalLotes, 3);
    assert.strictEqual(plan.totalUnidades, 90);
    assert.strictEqual(plan.totalBultos, 2);

    const res1 = await BR.ejecutarConsolidacion(origen, {
      f: F, db, rol: 'admin', usuario: 'admin@sar.cl',
      consolidacionId: 'test-cons-01', folio: 'TRA-2026-99001', plan
    });
    assert.strictEqual(res1.movidos, 2);
    assert.strictEqual(res1.unidades, 90);
    assert.strictEqual(res1.bultosReubicados, 2);
    assert.strictEqual(res1.fallos.length, 0);
    assert.strictEqual(res1.listaParaArchivar, true);

    // Re-ejecución idempotente con el mismo plan + consolidacionId no duplica nada
    const resDup = await BR.ejecutarConsolidacion(origen, {
      f: F, db, rol: 'admin', usuario: 'admin@sar.cl',
      consolidacionId: 'test-cons-01', folio: 'TRA-2026-99001', plan
    });
    assert.strictEqual(resDup.movidos, 0);
    assert.strictEqual(resDup.yaHechos, 2);
    assert.strictEqual(resDup.unidades, 0);

    // Verificar saldos y lotes exactos
    const cen1 = (await F.getDoc(F.doc(db, 'Insumos', 'ins-cen-1'))).data();
    const rec1 = (await F.getDoc(F.doc(db, 'Insumos', 'ins-rec-1'))).data();
    const rec2 = (await F.getDoc(F.doc(db, 'Insumos', 'ins-rec-2'))).data();
    const cen2 = F.todos('Insumos').find((x) => x.location === 'Bodega Central' && x.codigoSAR === 'SAR-800011');
    assert.strictEqual(rec1.quantity, 0);
    assert.strictEqual(rec2.quantity, 0);
    assert.strictEqual(cen1.quantity, 100);
    assert.strictEqual(cen1.batches.find((b) => b.batch === 'LOTE-A').quantity, 80);
    assert.strictEqual(cen1.batches.find((b) => b.batch === 'LOTE-B').quantity, 20);
    assert.ok(cen2 && cen2.quantity === 40 && cen2.batches[0].batch === 'LOTE-G1');

    // Verificar LPN: mismos 3 docs (0 creados/duplicados), los 2 activos reubicados a Bodega Central, el ANULADO intacto
    const cantBultosDesp = F.todos('Contadores').filter((x) => x.tipo === 'bulto').length;
    assert.strictEqual(cantBultosDesp, cantBultosAntes);
    const b1 = (await F.getDoc(F.doc(db, 'Contadores', 'bulto-BUL-2026-990001'))).data();
    const b2 = (await F.getDoc(F.doc(db, 'Contadores', 'bulto-BUL-2026-990002'))).data();
    const b3 = (await F.getDoc(F.doc(db, 'Contadores', 'bulto-BUL-2026-990003'))).data();
    assert.strictEqual(b1.bodegaActual, 'Bodega Central');
    assert.strictEqual(b1.bodega, 'Bodega Central');
    assert.strictEqual(b1.insumoId, 'ins-cen-1');
    assert.strictEqual(b1.ubicacionActual, null);
    assert.strictEqual(b1.historial[b1.historial.length - 1].accion, 'TRASLADO');
    assert.strictEqual(b2.bodegaActual, 'Bodega Central');
    assert.strictEqual(b2.insumoId, cen2.id);
    assert.strictEqual(b3.bodegaActual, 'Recepción · Bodega Central');

    // Verificar MAX_CAMPOS <= 45 y cuadre Kardex delta 0 (Global, Bodega y Lote) para SKU 1
    const movsTodos = F.todos('Historial_Movimientos');
    movsTodos.forEach((m) => {
      assert.ok(Object.keys(m).length <= 45, `Movimiento ${m.id} excede 45 campos (${Object.keys(m).length})`);
    });
    const movsSku1 = movsTodos.filter((m) => m.codigoSAR === 'SAR-800010');
    const kGlob = SAR_Kardex.construirKardex(movsSku1, {});
    const kCen = SAR_Kardex.construirKardex(movsSku1, { bodega: 'Bodega Central' });
    const kRec = SAR_Kardex.construirKardex(movsSku1, { bodega: 'Recepción · Bodega Central' });
    const kLoteA = SAR_Kardex.construirKardex(movsSku1, { lote: 'LOTE-A' });
    const kLoteB = SAR_Kardex.construirKardex(movsSku1, { lote: 'LOTE-B' });
    assert.strictEqual(kGlob.resumen.saldoContableFinal, 100);
    assert.strictEqual(kGlob.resumen.saldoDisponibleFinal, 100);
    assert.strictEqual(kCen.resumen.saldoContableFinal, 100);
    assert.strictEqual(kRec.resumen.saldoContableFinal, 0);
    assert.strictEqual(kLoteA.resumen.saldoContableFinal, 80);
    assert.strictEqual(kLoteB.resumen.saldoContableFinal, 20);

    // Archivar bodega de recepción en 1 clic conservando historial intacto
    const rArch = await BR.archivarBodegaRecepcion(origen, { f: F, db, rol: 'admin', usuario: 'admin@sar.cl', consolidacionId: 'test-cons-01' });
    assert.strictEqual(rArch.archivada, true);
    const bodArch = (await F.getDoc(F.doc(db, 'Bodegas', 'bod-rec-cen'))).data();
    assert.strictEqual(bodArch.archivada, true);
    assert.strictEqual(bodArch.isActive, false);
    assert.strictEqual(F.todos('Historial_Movimientos').length, movsTodos.length);
  });

  await test('7. Creación en lote (v21.353): una recepción por bodega, idempotente, sin duplicar ni tocar las existentes', async () => {
    const { db, F } = (() => { const x = crear(); return { db: x.db, F: x }; })();
    const bods = [
      { id: 'b1', name: 'Bodega Central', type: 'principal', managerName: 'Ana' },
      { id: 'b2', name: 'Bodega CAM', type: 'satelite' },
      { id: 'b3', name: 'Carro de paro 1', type: 'carro_paro' },
      { id: 'b4', name: 'Bodega Vieja', type: 'principal', isActive: false },
      { id: 'b5', name: 'Recepción · Bodega CAM', type: 'recepcion_transitoria', tipo: 'RECEPCION_TRANSITORIA', bodegaDestino: 'Bodega CAM' }
    ];
    for (const b of bods) { const { id, ...d } = b; await F.setDoc(F.doc(db, 'Bodegas', id), d); }
    const plan = BR.planificarRecepcionesEnLote(bods);
    const por = Object.fromEntries(plan.map((p) => [p.destino, p]));
    assert.ok(!por['Bodega Vieja'], 'archivada fuera');
    assert.ok(!por['Recepción · Bodega CAM'], 'una recepción no lleva recepción');
    assert.strictEqual(por['Bodega CAM'].existe, true);
    assert.strictEqual(por['Bodega Central'].sugerida, true);
    assert.strictEqual(por['Carro de paro 1'].sugerida, false);
    const sel = plan.filter((p) => !p.existe);
    await assert.rejects(BR.crearRecepcionesEnLote(sel, { f: F, db, rol: 'operador' }), /administradores/);
    const r1 = await BR.crearRecepcionesEnLote(sel, { f: F, db, rol: 'admin', usuario: 'admin@sar.cl' });
    assert.deepStrictEqual(r1.creadas.sort(), ['Recepción · Bodega Central', 'Recepción · Carro de paro 1']);
    const doc = (await F.getDoc(F.doc(db, 'Bodegas', 'rec-bodega-central'))).data();
    assert.strictEqual(doc.tipo, 'RECEPCION_TRANSITORIA');
    assert.strictEqual(doc.bodegaDestino, 'Bodega Central');
    assert.strictEqual(doc.bodegaDestinoId, 'b1');
    assert.strictEqual(doc.managerName, 'Ana');
    assert.strictEqual(doc.creadoEnLote, true);
    assert.strictEqual((await F.getDoc(F.doc(db, 'Bodegas', 'b1'))).data().name, 'Bodega Central', 'la principal no cambia');
    const r2 = await BR.crearRecepcionesEnLote(sel, { f: F, db, rol: 'admin' });
    assert.strictEqual(r2.creadas.length, 0); assert.strictEqual(r2.omitidas.length, 2);
    assert.strictEqual(F.todos('Bodegas').length, 7);
    const plan2 = BR.planificarRecepcionesEnLote(F.todos('Bodegas').map((x) => ({ id: x.id, ...(x.data || x) })));
    assert.ok(plan2.every((p) => p.existe || p.destino === 'Bodega Vieja'));
  });

  console.log(`\n${ok} pruebas OK (0 fallas).`);
})().catch((e) => {
  console.error('FALLO:', e && e.stack ? e.stack : e);
  process.exit(1);
});
