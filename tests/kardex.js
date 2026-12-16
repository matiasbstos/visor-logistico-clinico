/* Pruebas unitarias de Kardex trazable (Bloque 3 WMS, kardex-producto.js). Uso: node tests/kardex.js */
'use strict';
const assert = require('assert');
const path = require('path');

globalThis.window = globalThis;
const M = require(path.join(__dirname, '..', 'movimientos.js'));
const K = require(path.join(__dirname, '..', 'kardex-producto.js'));

let ok = 0, mal = 0;
function t(nombre, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      return r.then(() => { ok++; console.log('OK    ' + nombre); })
        .catch(e => { mal++; console.log('FALLA ' + nombre + ' -> ' + e.message); });
    }
    ok++;
    console.log('OK    ' + nombre);
  } catch (e) {
    mal++;
    console.log('FALLA ' + nombre + ' -> ' + e.message);
  }
}

(async () => {
  const movsBase = [
    {
      id: 'm1',
      type: 'INGRESO_OC',
      efecto: 'STOCK',
      delta: 100,
      quantity: 100,
      bodegaOrigen: 'PROVEEDOR',
      bodegaDestino: 'Bodega Central',
      ubicacionDestino: 'BOD-E1-R1',
      batch: 'L1',
      expirationDate: '2027-06-01',
      lotes: [{ lote: 'L1', vence: '2027-06-01', q: 60 }, { lote: 'L2', vence: '2028-01-01', q: 40 }],
      oc: 'OC-100',
      document: 'REC-2026-00001',
      bultos: ['BUL-2026-0001', 'BUL-2026-0002'],
      user: 'op@sar.cl',
      date: '2026-06-01T10:00:00.000Z'
    },
    {
      id: 'm2',
      type: 'traspaso',
      efecto: 'STOCK',
      delta: 0,
      deltaOrigen: -35,
      deltaDestino: 35,
      quantity: 35,
      bodegaOrigen: 'Bodega Central',
      bodegaDestino: 'Bodega CAM',
      ubicacionOrigen: 'BOD-E1-R1',
      ubicacionDestino: 'CAM-R2',
      batch: 'MULTI-LOTE',
      lotes: [{ lote: 'L1', vence: '2027-06-01', q: 10 }, { lote: 'L2', vence: '2028-01-01', q: 25 }],
      document: 'TRA-2026-00012',
      bultos: ['BUL-2026-0002'],
      user: 'op@sar.cl',
      date: '2026-06-02T12:30:00.000Z'
    },
    {
      id: 'm3',
      type: 'ENTREGA_ACTA',
      efecto: 'STOCK',
      delta: -5,
      quantity: 5,
      bodegaOrigen: 'Bodega CAM',
      bodegaDestino: 'CENTRO:CESFAM 1',
      batch: 'L1',
      lotes: [{ lote: 'L1', vence: '2027-06-01', q: 5 }],
      document: 'AE-2026-0040',
      user: 'admin@sar.cl',
      date: '2026-06-03T15:45:00.000Z'
    }
  ];

  await t('vista global: traspaso interno tiene neto 0 y conserva origen -> destino + bultos', () => {
    const r = K.construirKardex(movsBase, { bodega: '', orden: 'asc' });
    assert.strictEqual(r.filas.length, 3);
    const tr = r.filas[1];
    assert.strictEqual(tr.bodegaOrigen, 'Bodega Central');
    assert.strictEqual(tr.bodegaDestino, 'Bodega CAM');
    assert.strictEqual(tr.ubicacionOrigen, 'BOD-E1-R1');
    assert.strictEqual(tr.ubicacionDestino, 'CAM-R2');
    assert.deepStrictEqual(tr.bultos, ['BUL-2026-0002']);
    assert.strictEqual(tr.esTraspasoGlobalNetoCero, true);
    assert.strictEqual(tr.cantidadMostrada, 35);
    assert.strictEqual(tr.deltaContable, 0);
    assert.strictEqual(tr.deltaDisponible, 0);
    assert.strictEqual(tr.saldoContable, 100);
    assert.strictEqual(r.resumen.saldoContableFinal, 95);
    assert.strictEqual(r.resumen.saldoDisponibleFinal, 95);
  });

  await t('filtro por bodega origen (Central): traspaso descuenta deltaOrigen (-35)', () => {
    const r = K.construirKardex(movsBase, { bodega: 'Bodega Central', orden: 'asc' });
    assert.strictEqual(r.filas.length, 2);
    assert.strictEqual(r.filas[0].deltaContable, 100);
    assert.strictEqual(r.filas[0].saldoContable, 100);
    assert.strictEqual(r.filas[1].deltaContable, -35);
    assert.strictEqual(r.filas[1].saldoContable, 65);
    assert.strictEqual(r.resumen.saldoContableFinal, 65);
  });

  await t('filtro por bodega destino (CAM): traspaso suma deltaDestino (+35)', () => {
    const r = K.construirKardex(movsBase, { bodega: 'Bodega CAM', orden: 'asc' });
    assert.strictEqual(r.filas.length, 2);
    assert.strictEqual(r.filas[0].deltaContable, 35);
    assert.strictEqual(r.filas[0].saldoContable, 35);
    assert.strictEqual(r.filas[1].deltaContable, -5);
    assert.strictEqual(r.filas[1].saldoContable, 30);
    assert.strictEqual(r.resumen.saldoContableFinal, 30);
  });

  await t('filtro por lote especifico sobre movimiento multi-lote toma solo cantidad de ese lote', () => {
    const cL1 = K.construirKardex(movsBase, { bodega: 'Bodega Central', lote: 'L1', orden: 'asc' });
    assert.strictEqual(cL1.filas.length, 2);
    assert.strictEqual(cL1.filas[0].cantidadMostrada, 60);
    assert.strictEqual(cL1.filas[0].deltaContable, 60);
    assert.strictEqual(cL1.filas[1].cantidadMostrada, 10);
    assert.strictEqual(cL1.filas[1].deltaContable, -10);
    assert.strictEqual(cL1.resumen.saldoContableFinal, 50);

    const camL2 = K.construirKardex(movsBase, { bodega: 'Bodega CAM', lote: 'L2', orden: 'asc' });
    assert.strictEqual(camL2.filas.length, 1);
    assert.strictEqual(camL2.filas[0].cantidadMostrada, 25);
    assert.strictEqual(camL2.filas[0].deltaContable, 25);
    assert.strictEqual(camL2.resumen.saldoContableFinal, 25);

    const inexistente = K.construirKardex(movsBase, { lote: 'L999', orden: 'asc' });
    assert.strictEqual(inexistente.filas.length, 0);
  });

  await t('efecto Contable vs Disponible (reserva, libera, entrega con sinRespaldo, cuadre, ubicacion)', () => {
    const mix = [
      { id: 'e1', type: 'INGRESO_OC', efecto: 'STOCK', delta: 20, quantity: 20, batch: 'L1', lotes: [{ lote: 'L1', vence: '2027-06-01', q: 20 }], bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Central', date: '2026-06-01T09:00:00Z' },
      { id: 'e2', type: 'RESERVA_ACTA', efecto: 'RESERVA', delta: -8, quantity: 8, batch: 'L1', lotes: [{ lote: 'L1', vence: '2027-06-01', q: 8 }], bodegaOrigen: 'Central', bodegaDestino: 'CONSUMO', date: '2026-06-01T10:00:00Z' },
      { id: 'e3', type: 'LIBERA_RESERVA', efecto: 'RESERVA', delta: 8, quantity: 8, batch: 'L1', lotes: [{ lote: 'L1', vence: '2027-06-01', q: 8 }], bodegaOrigen: 'CONSUMO', bodegaDestino: 'Central', date: '2026-06-01T11:00:00Z' },
      { id: 'e3b', type: 'RESERVA_ACTA', efecto: 'RESERVA', delta: -6, quantity: 6, batch: 'L1', lotes: [{ lote: 'L1', vence: '2027-06-01', q: 6 }], bodegaOrigen: 'Central', bodegaDestino: 'CENTRO:A', date: '2026-06-01T11:30:00Z' },
      { id: 'e3c', type: 'ENTREGA_ACTA', efecto: 'STOCK', delta: 0, reservaPrevia: 6, quantity: 6, batch: 'L1', lotes: [{ lote: 'L1', vence: '2027-06-01', q: 6 }], bodegaOrigen: 'Central', bodegaDestino: 'CENTRO:A', date: '2026-06-01T11:45:00Z' },
      { id: 'e4', type: 'ENTREGA_ACTA', efecto: 'STOCK', delta: -14, quantity: 19, sinRespaldo: 5, batch: 'L1', lotes: [{ lote: 'L1', vence: '2027-06-01', q: 14 }], bodegaOrigen: 'Central', bodegaDestino: 'CENTRO:B', date: '2026-06-01T12:00:00Z' },
      { id: 'e4b', type: 'INGRESO_PROVEEDOR', efecto: 'STOCK', delta: 10, quantity: 10, batch: 'L2', lotes: [{ lote: 'L2', vence: '2028-01-01', q: 10 }], bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Central', date: '2026-06-01T12:30:00Z' },
      { id: 'e5', type: 'CUADRE_SOBREGIRO', efecto: 'STOCK', delta: -5, quantity: 5, batch: 'L2', lotes: [{ lote: 'L2', vence: '2028-01-01', q: 5 }], bodegaOrigen: 'Central', bodegaDestino: 'CONSUMO', date: '2026-06-01T13:00:00Z' },
      { id: 'e6', type: 'UBICACION', efecto: 'INFO', delta: 0, quantity: 4, batch: 'L2', bodegaOrigen: 'Central', bodegaDestino: 'Central', ubicacion: 'E1-R1', caja: 'BUL-2026-0099', date: '2026-06-01T14:00:00Z' }
    ];
    const r = K.construirKardex(mix, { bodega: 'Central', orden: 'asc' });
    assert.strictEqual(r.filas[1].deltaContable, -8);
    assert.strictEqual(r.filas[1].deltaDisponible, -8);
    assert.strictEqual(r.filas[2].deltaContable, 8);
    assert.strictEqual(r.filas[2].deltaDisponible, 8);
    assert.strictEqual(r.filas[3].deltaContable, -6);
    assert.strictEqual(r.filas[4].deltaContable, 0);
    assert.strictEqual(r.filas[4].deltaDisponible, 0);
    assert.strictEqual(r.filas[5].deltaContable, -19);
    assert.strictEqual(r.filas[5].deltaDisponible, -14);
    assert.strictEqual(r.filas[7].deltaContable, 0);
    assert.strictEqual(r.filas[7].deltaDisponible, -5);
    assert.strictEqual(r.filas[8].deltaContable, 0);
    assert.strictEqual(r.filas[8].ubicacionDestino, 'E1-R1');
    assert.deepStrictEqual(r.filas[8].bultos, ['BUL-2026-0099']);
    assert.strictEqual(r.resumen.saldoContableFinal, 5);
    assert.strictEqual(r.resumen.saldoDisponibleFinal, 5);

    const kL1 = K.construirKardex(mix, { bodega: 'Central', lote: 'L1', orden: 'asc' });
    assert.strictEqual(kL1.resumen.saldoContableFinal, 0);
    const kL2 = K.construirKardex(mix, { bodega: 'Central', lote: 'L2', orden: 'asc' });
    assert.strictEqual(kL2.resumen.saldoContableFinal, 5);
    assert.strictEqual(kL2.resumen.saldoDisponibleFinal, 5);
  });

  await t('lectura post-fusion (ADOPTAR_EN_BODEGA + >10 IDs): chunks de <=10 y deduplicacion por ID', async () => {
    const fusIds = Array.from({ length: 13 }, (_, i) => `old-na-${i + 1}`);
    const cache = [
      {
        id: 'of-central',
        name: 'TOALLA INTERFOLIADA',
        codigoSAR: 'SAR-000050',
        location: 'Bodega Central',
        idsFusionados: fusIds,
        aliases: ['TOALLA ELITE #N/A', 'TOALLA DOBLE HOJA'],
        nombresAnteriores: ['TOALLA ANTIGUA']
      },
      {
        id: 'adopt-cam',
        name: 'TOALLA INTERFOLIADA',
        codigoSAR: 'SAR-000050',
        location: 'Bodega CAM',
        aliases: ['TOALLA PROVISIONAL CAM'],
        nombresAnteriores: ['TOALLA CAM #N/A']
      }
    ];
    const movsStore = [
      { id: 'mv-pre-cam', insumoId: 'adopt-cam', insumoName: 'TOALLA CAM #N/A', type: 'INGRESO_OC', delta: 40, quantity: 40, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega CAM', date: '2026-05-10T10:00:00Z' },
      { id: 'mv-pre-na12', insumoId: 'old-na-12', insumoName: 'TOALLA ELITE #N/A', type: 'INGRESO_PROVEEDOR', delta: 30, quantity: 30, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega Central', date: '2026-05-11T10:00:00Z' },
      { id: 'mv-post-tr', insumoId: 'of-central', idInsumoDestino: 'adopt-cam', insumoName: 'TOALLA INTERFOLIADA', type: 'traspaso', delta: 0, deltaOrigen: -10, deltaDestino: 10, quantity: 10, bodegaOrigen: 'Bodega Central', bodegaDestino: 'Bodega CAM', date: '2026-06-01T10:00:00Z' }
    ];

    const chunkSizes = [];
    const mockF = {
      collection: (_db, col) => ({ col }),
      where: (campo, op, val) => {
        if (op === 'in') chunkSizes.push(val.length);
        return { campo, op, val };
      },
      limit: (n) => ({ limit: n }),
      query: (col, ...conds) => ({ col, conds }),
      getDocs: async (q) => {
        const w = q.conds.find(c => c.op === 'in');
        const hits = movsStore.filter(m => w && w.val.includes(m[w.campo]));
        return {
          forEach: (cb) => hits.forEach(h => cb({ id: h.id, data: () => ({ ...h }) }))
        };
      }
    };

    const res = await K.cargarMovimientosProducto({ id: 'of-central', codigoSAR: 'SAR-000050', name: 'TOALLA INTERFOLIADA' }, { f: mockF, db: {}, cache });
    assert.ok(chunkSizes.length >= 4, 'debe generar multiples consultas fragmentadas');
    assert.ok(chunkSizes.every(len => len >= 1 && len <= 10), 'ningun `in` puede superar 10 elementos: ' + JSON.stringify(chunkSizes));
    assert.strictEqual(res.movimientos.length, 3, 'debe recolectar el movimiento previo adoptado, el del 12vo ID fusionado y deduplicar por ID');

    const kdxCam = K.construirKardex(res.movimientos, { bodega: 'Bodega CAM', orden: 'asc' });
    assert.strictEqual(kdxCam.resumen.saldoContableFinal, 50);

    const kdxGlobal = K.construirKardex([...res.movimientos, { ...movsStore[0] }], { orden: 'asc' });
    assert.strictEqual(kdxGlobal.filas.length, 3, 'construirKardex tambien deduplica duplicados por ID');
    assert.strictEqual(kdxGlobal.resumen.saldoContableFinal, 70);
  });

  await t('formatearRuta incluye ubicacion origen -> destino sin emojis', () => {
    const nm = K.normalizarMovimiento(movsBase[1]);
    assert.strictEqual(K.formatearRuta(nm), 'Bodega Central (BOD-E1-R1) -> Bodega CAM (CAM-R2)');
    assert.ok(M && typeof M.armar === 'function');
  });

  await t('v21.341: Kardex cuadra REGULARIZA_SOBREGIRO y CUADRE_SOBREGIRO historico delta=0 en Global, Bodega y Lote', () => {
    const movsSg = [
      { id: 'sg-1', type: 'INGRESO_OC', efecto: 'STOCK', delta: 36, quantity: 36, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega Central', batch: 'L-A', lotes: [{ lote: 'L-A', vence: '2029-01-01', q: 36 }], date: '2026-06-01T09:00:00Z' },
      { id: 'sg-2', type: 'ENTREGA_ACTA', efecto: 'STOCK', delta: 0, quantity: 400, sinRespaldo: 400, bodegaOrigen: 'Bodega Central', bodegaDestino: 'CENTRO:CESFAM', batch: 'N/A', date: '2026-06-02T09:00:00Z' },
      { id: 'sg-3', type: 'REGULARIZA_SOBREGIRO', efecto: 'STOCK', delta: 0, quantity: 400, sobregiroSaldado: 400, bodegaOrigen: 'AJUSTE', bodegaDestino: 'Bodega Central', batch: 'N/A', date: '2026-06-03T09:00:00Z' }
    ];
    const kG = K.construirKardex(movsSg, { orden: 'asc' });
    assert.strictEqual(kG.resumen.saldoContableFinal, 36);
    assert.strictEqual(kG.resumen.saldoDisponibleFinal, 36);
    const kB = K.construirKardex(movsSg, { bodega: 'Bodega Central', orden: 'asc' });
    assert.strictEqual(kB.resumen.saldoContableFinal, 36);
    assert.strictEqual(kB.resumen.saldoDisponibleFinal, 36);
    const kL = K.construirKardex(movsSg, { lote: 'L-A', orden: 'asc' });
    assert.strictEqual(kL.resumen.saldoContableFinal, 36);
    assert.strictEqual(kL.filas.length, 1, 'REGULARIZA_SOBREGIRO no altera el kardex por lote');

    // Histórico CUADRE_SOBREGIRO con delta=0 (toma física) también recupera Contable en !loteFiltro
    const movsHist0 = [
      movsSg[0],
      movsSg[1],
      { id: 'sg-c0', type: 'CUADRE_SOBREGIRO', efecto: 'STOCK', delta: 0, quantity: 400, bodegaOrigen: 'Bodega Central', bodegaDestino: 'CONSUMO', batch: '', date: '2026-06-03T10:00:00Z' }
    ];
    assert.strictEqual(K.construirKardex(movsHist0, { orden: 'asc' }).resumen.saldoContableFinal, 36);
    assert.strictEqual(K.construirKardex(movsHist0, { bodega: 'Bodega Central', orden: 'asc' }).resumen.saldoContableFinal, 36);
    assert.strictEqual(K.construirKardex(movsHist0, { lote: 'L-A', orden: 'asc' }).resumen.saldoContableFinal, 36);
  });

  await t('v21.341: SAR_Saldos.rectificarSobregiro (Q0=36->36, Q0=50->36 con reserva+LPN, Q0=0->0, idempotencia, rol y resolverDeuda)', async () => {
    const { crear } = require('./apoyo/fsmem.js');
    const F = crear();
    global.document = { body: { dataset: { userRole: 'superadmin' }, getAttribute: (a) => (a === 'data-user-role' ? 'superadmin' : '') } };
    window.firebaseFirestore = F;
    window.firebaseDb = F.db;
    window.firebaseAuth = { currentUser: { email: 'admin@sar.cl', uid: 'u-adm' } };
    window.showToast = () => {};
    delete require.cache[require.resolve('../reservas-inventario.js')];
    delete require.cache[require.resolve('../bultos.js')];
    delete require.cache[require.resolve('../actas-entrega.js')];
    delete require.cache[require.resolve('../saldos-contables.js')];
    delete require.cache[require.resolve('../salud-inventario.js')];
    require('../reservas-inventario.js');
    require('../bultos.js');
    require('../actas-entrega.js');
    const Saldos = require('../saldos-contables.js');
    const Salud = require('../salud-inventario.js');

    // Caso 1: Q0=36, SG=400, Q1=36 (sin lotes fantasma, sobregiro=0, Kardex delta=0)
    await F.setDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-c1'), {
      codigoSAR: 'SAR-001001', name: 'APOSITO C1', location: 'Bodega Central',
      quantity: 36, reservado: 0, sobregiro: 400,
      sobregiroDetalle: [{ acta: 'AE-2026-0100', qty: 400 }],
      batches: [{ batch: 'L1', quantity: 36, expirationDate: '2029-05-01' }]
    });
    const r1 = await Saldos.rectificarSobregiro('ins-c1', {
      stockFisicoReal: 36, motivo: 'Conteo fisico confirmado sin OC pendiente', confirmadoConteo: true, idMov: 'case-c1'
    });
    assert.strictEqual(r1.idempotente, false);
    assert.strictEqual(r1.sobregiroSaldado, 400);
    assert.strictEqual(r1.ajuMovId, null, 'cuando Q1===Q0 no crea AJUSTE_CRITICO ni toca lotes');
    const d1 = (await F.getDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-c1'))).data();
    assert.strictEqual(d1.quantity, 36);
    assert.strictEqual(d1.sobregiro, 0);
    assert.strictEqual(d1.batches.length, 1);
    assert.strictEqual(d1.batches[0].quantity, 36);
    const movReg1 = (await F.getDoc(F.doc(F.collection(F.db, 'Historial_Movimientos'), 'regsg-case-c1'))).data();
    assert.strictEqual(movReg1.type, 'REGULARIZA_SOBREGIRO');
    assert.ok(Object.keys(movReg1).length <= 45, 'cumple MAX_CAMPOS <= 45');
    // Doble envío idempotente con el mismo idMov
    const r1Dup = await Saldos.rectificarSobregiro('ins-c1', {
      stockFisicoReal: 36, motivo: 'Conteo fisico confirmado sin OC pendiente', confirmadoConteo: true, idMov: 'case-c1'
    });
    assert.strictEqual(r1Dup.idempotente, true);
    assert.strictEqual(r1Dup.yaAplicado, true);

    // Bloqueo de rol no-admin
    await F.setDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-rol'), {
      name: 'INSUMO ROL', location: 'Bodega Central', quantity: 10, sobregiro: 5, batches: [{ batch: 'LR', quantity: 10 }]
    });
    await assert.rejects(
      () => Saldos.rectificarSobregiro('ins-rol', { stockFisicoReal: 10, motivo: 'Intento operador no autorizado', confirmadoConteo: true, rol: 'operador' }),
      (e) => e && e.code === 'sar/permiso-denegado'
    );

    // Caso 2: Q0=50, reservado=10 (fisico actual=60), SG=400 -> confirma fisico real=46 (Q1=36, delta=-14), rechaza fisico<10, concilia bulto LPN
    await F.setDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-c2'), {
      codigoSAR: 'SAR-001002', name: 'SUERO C2', location: 'Bodega CAM',
      quantity: 50, reservado: 10, reservas: { 'AE-2026-0200': 10 }, sobregiro: 400,
      sobregiroDetalle: [{ acta: 'AE-2026-0199', qty: 400 }],
      batches: [{ batch: 'L2', quantity: 50, expirationDate: '2029-06-01' }]
    });
    await F.setDoc(F.doc(F.collection(F.db, 'Contadores'), 'bulto-BUL-2026-009500'), {
      tipo: 'bulto', folio: 'BUL-2026-009500', estado: 'CERRADA', insumoId: 'ins-c2',
      nombre: 'SUERO C2', bodega: 'Bodega CAM', bodegaActual: 'Bodega CAM', lote: 'L2', contenido: 60, inicial: 60, historial: []
    });
    // Rechazo si fisico < reservado (8 < 10)
    await assert.rejects(
      () => Saldos.rectificarSobregiro('ins-c2', { stockFisicoReal: 8, motivo: 'Intento bajo reservado activo', confirmadoConteo: true, idMov: 'case-c2-bad' }),
      (e) => e && e.code === 'sar/stock-reservado'
    );
    const r2 = await Saldos.rectificarSobregiro('ins-c2', {
      stockFisicoReal: 46, motivo: 'Conteo fisico real 46 u. (36 disp + 10 res)', confirmadoConteo: true, idMov: 'case-c2'
    });
    assert.strictEqual(r2.stockAntes, 50);
    assert.strictEqual(r2.stockDespues, 36);
    assert.strictEqual(r2.deltaStock, -14);
    assert.strictEqual(r2.ajuMovId, 'aju-case-c2');
    const d2 = (await F.getDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-c2'))).data();
    assert.strictEqual(d2.quantity, 36);
    assert.strictEqual(d2.reservado, 10);
    assert.strictEqual(d2.sobregiro, 0);
    assert.strictEqual(d2.batches[0].quantity, 36);
    const b2 = (await F.getDoc(F.doc(F.collection(F.db, 'Contadores'), 'bulto-BUL-2026-009500'))).data();
    assert.strictEqual(b2.contenido, 46, 'bulto LPN conciliado al stock fisico final (36 + 10 reservado = 46)');
    // Verificar Kardex del Caso 2 (base 60 ingreso - 10 reserva - 400 sinRespaldo + ajuste -14 + regulariza +400 = 36)
    const movAju2 = (await F.getDoc(F.doc(F.collection(F.db, 'Historial_Movimientos'), 'aju-case-c2'))).data();
    const movReg2 = (await F.getDoc(F.doc(F.collection(F.db, 'Historial_Movimientos'), 'regsg-case-c2'))).data();
    const libroC2 = [
      { id: 'c2-ing', type: 'INGRESO_OC', efecto: 'STOCK', delta: 60, quantity: 60, bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega CAM', batch: 'L2', lotes: [{ lote: 'L2', q: 60 }], date: '2026-06-01T08:00:00Z' },
      { id: 'c2-res', type: 'RESERVA_ACTA', efecto: 'RESERVA', delta: -10, quantity: 10, bodegaOrigen: 'Bodega CAM', bodegaDestino: 'CENTRO:X', batch: 'L2', lotes: [{ lote: 'L2', q: 10 }], date: '2026-06-02T08:00:00Z' },
      { id: 'c2-sg', type: 'ENTREGA_ACTA', efecto: 'STOCK', delta: 0, quantity: 400, sinRespaldo: 400, bodegaOrigen: 'Bodega CAM', bodegaDestino: 'CENTRO:Y', batch: 'N/A', date: '2026-06-03T08:00:00Z' },
      { ...movAju2, id: 'aju-case-c2', date: '2026-06-04T08:00:00Z' },
      { ...movReg2, id: 'regsg-case-c2', date: '2026-06-04T08:00:01Z' }
    ];
    assert.strictEqual(K.construirKardex(libroC2, { orden: 'asc' }).resumen.saldoContableFinal, 36);
    assert.strictEqual(K.construirKardex(libroC2, { bodega: 'Bodega CAM', orden: 'asc' }).resumen.saldoContableFinal, 36);
    assert.strictEqual(K.construirKardex(libroC2, { lote: 'L2', orden: 'asc' }).resumen.saldoContableFinal, 36);

    // Caso 3: Q0=0, SG=400, Q1=0 (sin stock en sistema)
    await F.setDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-c3'), {
      codigoSAR: 'SAR-001003', name: 'GASA C3', location: 'Bodega Transitoria',
      quantity: 0, reservado: 0, sobregiro: 400, sobregiroDetalle: [{ acta: 'AE-2026-0300', qty: 400 }], batches: []
    });
    const r3 = await Saldos.rectificarSobregiro('ins-c3', {
      stockFisicoReal: 0, motivo: 'Conteo fisico confirma cero unidades en bodega', confirmadoConteo: true, idMov: 'case-c3'
    });
    assert.strictEqual(r3.stockDespues, 0);
    assert.strictEqual(r3.sobregiroSaldado, 400);
    assert.strictEqual(r3.ajuMovId, null);
    const d3 = (await F.getDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-c3'))).data();
    assert.strictEqual(d3.quantity, 0);
    assert.strictEqual(d3.sobregiro, 0);
    assert.strictEqual(d3.batches.length, 0);

    // Caso 4: resolverDeuda('regularizar') en salud-inventario.js unificado vía SAR_Saldos.rectificarSobregiro
    await F.setDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-c4'), {
      codigoSAR: 'SAR-001004', name: 'GUANTE C4', location: 'Bodega Central',
      quantity: 12, reservado: 0, sobregiro: 25, sobregiroDetalle: [{ acta: 'AE-2026-0400', qty: 25 }],
      batches: [{ batch: 'L4', quantity: 12 }]
    });
    const r4 = await Salud.resolverDeuda('ins-c4', 'regularizar', { idMov: 'case-c4' });
    assert.strictEqual(r4.unidades, 25);
    const movReg4 = (await F.getDoc(F.doc(F.collection(F.db, 'Historial_Movimientos'), 'regsg-case-c4'))).data();
    assert.strictEqual(movReg4.type, 'REGULARIZA_SOBREGIRO');
    assert.strictEqual(movReg4.bodegaOrigen, 'AJUSTE');
    assert.strictEqual(movReg4.bodegaDestino, 'Bodega Central');
  });

  console.log(`\n${ok} ok, ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
