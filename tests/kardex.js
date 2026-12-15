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

  console.log(`\n${ok} ok, ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
