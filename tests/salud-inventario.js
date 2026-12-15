/* ==========================================================================
   Pruebas del Monitor de Salud del Inventario (v21.339, 100% solo lectura)
   Uso: node tests/salud-inventario.js
   ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { crear } = require('./apoyo/fsmem.js');

const ROOT = path.join(__dirname, '..');
const R = ROOT + '/';

globalThis.window = globalThis;
globalThis.document = {
  readyState: 'complete',
  body: { dataset: {}, getAttribute: () => 'superadmin', appendChild() {} },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, addEventListener() {}, appendChild() {}, remove() {} }),
  addEventListener() {}
};

const F = crear();
window.firebaseFirestore = F;
window.firebaseDb = F.db;
window.firebaseAuth = { currentUser: { email: 'qa.salud@sar.cl', uid: 'u-salud' } };
window.showToast = () => {};

require(R + 'movimientos.js');
require(R + 'reservas-inventario.js');
require(R + 'bultos.js');
require(R + 'unificar-duplicados.js');
require(R + 'salud-inventario.js');

const Salud = window.SAR_Salud;
let ok = 0; let mal = 0;
async function caso(nombre, fn) {
  try {
    await fn();
    console.log('  OK', nombre);
    ok++;
  } catch (e) {
    console.error('  FALLA', nombre + ':', e && e.stack ? e.stack : e);
    mal++;
  }
}

(async () => {
  console.log('Monitor de Salud del Inventario (tests/salud-inventario.js)');

  await caso('1. Inventario sano arroja 0 hallazgos en las 5 categorias e ignora FUSIONADO', async () => {
    const diag = Salud.diagnosticarSalud({
      insumos: [
        {
          id: 'ins-ok-1',
          data: {
            codigoSAR: 'SAR-000100',
            name: 'GUANTE PROCEDIMIENTO TALLA M CAJA 100',
            location: 'Bodega Central',
            bodegaNombre: 'Bodega Central',
            quantity: 70,
            reservado: 30,
            sobregiro: 0,
            reservas: { 'AE-2026-0001': 30 },
            batches: [{ batch: 'L-OK-1', quantity: 70, expirationDate: '2028-06-01' }]
          }
        },
        {
          id: 'ins-fus-ignorado',
          data: {
            codigoSAR: '#N/A',
            name: 'PROVISIONAL YA FUSIONADO',
            location: 'Bodega CAM',
            estado: 'FUSIONADO',
            fusionadoEn: 'ins-ok-1',
            quantity: 50, // incluso con saldo residual corrupto en un FUSIONADO debe quedar excluido
            sobregiro: 10,
            batches: [{ batch: 'L-X', quantity: 10 }]
          }
        }
      ],
      bultos: [
        {
          id: 'bulto-BUL-OK-1',
          data: {
            tipo: 'bulto',
            folio: 'BUL-OK-1',
            estado: 'ACTIVA',
            insumoId: 'ins-ok-1',
            codigoSAR: 'SAR-000100',
            nombre: 'GUANTE PROCEDIMIENTO TALLA M CAJA 100',
            bodega: 'Bodega Central',
            bodegaActual: 'Bodega Central',
            lote: 'L-OK-1',
            contenido: 100 // 70 disponibles + 30 reservadas en bodega = 100 fisicas
          }
        }
      ],
      actas: [
        {
          id: 'AE-2026-0001',
          data: {
            numero: 'AE-2026-0001',
            folio: 'AE-2026-0001',
            estado: 'EMITIDA',
            confirmacion: { estado: 'PENDIENTE' },
            reservaStock: true,
            unidad: 'Box 1',
            items: [{ id: 'ins-ok-1', qty: 30, reserva: { qty: 30, lotes: [{ batch: 'L-OK-1', qty: 30 }] } }]
          }
        }
      ]
    });

    assert.strictEqual(diag.resumen.totalHallazgos, 0);
    assert.strictEqual(diag.fichaVsLotes.length, 0);
    assert.strictEqual(diag.reservasAnomalas.length, 0);
    assert.strictEqual(diag.bultosLPN.length, 0);
    assert.strictEqual(diag.provisionalesNA.length, 0);
    assert.strictEqual(diag.sobregirosCobertura.length, 0);
    assert.strictEqual(diag.resumen.soloLectura, true);
  });

  await caso('2. Chequeo 1 (fichaVsLotes): detecta descuadre quantity vs batches, quantity negativo y lote negativo', async () => {
    const diag = Salud.diagnosticarSalud({
      insumos: [
        {
          id: 'ins-descuadre',
          data: {
            codigoSAR: 'SAR-000201',
            name: 'JERINGA 5 ML',
            location: 'Bodega Central',
            quantity: 50,
            batches: [{ batch: 'L1', quantity: 20 }, { batch: 'L2', quantity: 10 }]
          }
        },
        {
          id: 'ins-neg-q',
          data: {
            codigoSAR: 'SAR-000202',
            name: 'ALCOHOL GEL 500 ML',
            location: 'Bodega CAM',
            quantity: -4,
            batches: []
          }
        },
        {
          id: 'ins-neg-lote',
          data: {
            codigoSAR: 'SAR-000203',
            name: 'GASA ESTERIL 10X10',
            location: 'Bodega Transitoria',
            quantity: 10,
            batches: [{ batch: 'L-NEG', quantity: -2 }, { batch: 'L-POS', quantity: 12 }]
          }
        }
      ],
      bultos: [],
      actas: []
    });

    assert.strictEqual(diag.fichaVsLotes.length, 3);
    const desc = diag.fichaVsLotes.find((x) => x.insumoId === 'ins-descuadre');
    assert.strictEqual(desc.delta, 20);
    assert.strictEqual(desc.severidad, 'CRITICA');
    const negQ = diag.fichaVsLotes.find((x) => x.insumoId === 'ins-neg-q');
    assert.strictEqual(negQ.negativo, true);
    const negL = diag.fichaVsLotes.find((x) => x.insumoId === 'ins-neg-lote');
    assert.strictEqual(negL.negativo, true);
  });

  await caso('3. Chequeo 2 (reservasAnomalas): huerfana sin acta, descuadre reservado vs reservas{} y acta EMITIDA sin reflejo', async () => {
    const diag = Salud.diagnosticarSalud({
      insumos: [
        {
          id: 'ins-res-huerfana',
          data: {
            codigoSAR: 'SAR-000301',
            name: 'SUERO FISIOLOGICO 500 ML',
            location: 'Bodega Central',
            quantity: 10,
            reservado: 12,
            reservas: { 'AE-2026-9999': 12 } // acta inexistente o ya anulada
          }
        },
        {
          id: 'ins-res-descuadre',
          data: {
            codigoSAR: 'SAR-000302',
            name: 'APOSITO NO TEJIDO',
            location: 'Bodega CAM',
            quantity: 20,
            reservado: 15,
            reservas: { 'AE-2026-0010': 10 } // 15 vs 10
          }
        },
        {
          id: 'ins-res-faltante',
          data: {
            codigoSAR: 'SAR-000303',
            name: 'CATETER VENOSO 20G',
            location: 'Bodega Central',
            quantity: 40,
            reservado: 0,
            reservas: {}
          }
        }
      ],
      bultos: [],
      actas: [
        {
          id: 'AE-2026-0010',
          data: {
            numero: 'AE-2026-0010',
            folio: 'AE-2026-0010',
            estado: 'EMITIDA',
            confirmacion: { estado: 'PENDIENTE' },
            reservaStock: true,
            items: [{ id: 'ins-res-descuadre', qty: 10, reserva: { qty: 10 } }]
          }
        },
        {
          id: 'AE-2026-0020',
          data: {
            numero: 'AE-2026-0020',
            folio: 'AE-2026-0020',
            estado: 'EMITIDA',
            confirmacion: { estado: 'PENDIENTE' },
            reservaStock: true,
            items: [{ id: 'ins-res-faltante', qty: 8, reserva: { qty: 8 } }]
          }
        }
      ]
    });

    assert.strictEqual(diag.reservasAnomalas.length, 3);
    const h = diag.reservasAnomalas.find((x) => x.insumoId === 'ins-res-huerfana');
    assert.strictEqual(h.severidad, 'CRITICA');
    assert.strictEqual(h.huerfano, 12);
    const d = diag.reservasAnomalas.find((x) => x.insumoId === 'ins-res-descuadre');
    assert.ok(d.motivo.includes('Descuadre reservado'));
    const f = diag.reservasAnomalas.find((x) => x.insumoId === 'ins-res-faltante');
    assert.ok(f.motivo.includes('AE-2026-0020'));
  });

  await caso('4. Chequeo 3 (bultosLPN): detecta huerfano FUSIONADO, inexistente, bodega inconsistente y exceso sobre stock fisico (permitiendo respaldo con reserva)', async () => {
    const diag = Salud.diagnosticarSalud({
      insumos: [
        {
          id: 'ins-fus-bulto',
          data: { codigoSAR: '#N/A', name: 'FUSIONADO', location: 'Bodega Central', estado: 'FUSIONADO', fusionadoEn: 'ins-activo', quantity: 0 }
        },
        {
          id: 'ins-activo',
          data: {
            codigoSAR: 'SAR-000401',
            name: 'MASCARILLA QUIRURGICA',
            location: 'Bodega CAM',
            quantity: 20,
            reservado: 10,
            batches: [{ batch: 'L-M1', quantity: 20 }, { batch: 'L-M2', quantity: 0 }]
          }
        },
        {
          id: 'ins-activo-res',
          data: {
            codigoSAR: 'SAR-000402',
            name: 'BATA DESECHABLE',
            location: 'Bodega Central',
            quantity: 10,
            reservado: 15,
            reservas: { 'AE-2026-0030': 15 },
            batches: [{ batch: 'L-B1', quantity: 10 }]
          }
        }
      ],
      bultos: [
        { id: 'bulto-BUL-FUS', data: { tipo: 'bulto', folio: 'BUL-FUS', estado: 'ACTIVA', insumoId: 'ins-fus-bulto', bodega: 'Bodega Central', bodegaActual: 'Bodega Central', lote: 'L1', contenido: 10 } },
        { id: 'bulto-BUL-NO', data: { tipo: 'bulto', folio: 'BUL-NO', estado: 'ACTIVA', insumoId: 'ins-inexistente', bodega: 'Bodega Central', bodegaActual: 'Bodega Central', lote: 'L2', contenido: 5 } },
        { id: 'bulto-BUL-BOD', data: { tipo: 'bulto', folio: 'BUL-BOD', estado: 'ACTIVA', insumoId: 'ins-activo', bodega: 'Bodega Central', bodegaActual: 'Bodega Central', lote: 'L-M1', contenido: 15 } },
        { id: 'bulto-BUL-EXC', data: { tipo: 'bulto', folio: 'BUL-EXC', estado: 'ACTIVA', insumoId: 'ins-activo', bodega: 'Bodega CAM', bodegaActual: 'Bodega CAM', lote: 'L-M1', contenido: 25 } }, // 15 + 25 = 40 > (20 + 10 = 30)
        { id: 'bulto-BUL-RES-OK', data: { tipo: 'bulto', folio: 'BUL-RES-OK', estado: 'ACTIVA', insumoId: 'ins-activo-res', bodega: 'Bodega Central', bodegaActual: 'Bodega Central', lote: 'L-B1', contenido: 25 } } // 10 + 15 reservadas = 25 (SANO)
      ],
      actas: [
        { id: 'AE-2026-0030', data: { numero: 'AE-2026-0030', folio: 'AE-2026-0030', estado: 'EMITIDA', confirmacion: { estado: 'PENDIENTE' }, reservaStock: true, items: [{ id: 'ins-activo-res', qty: 15, reserva: { qty: 15 } }] } }
      ]
    });

    const sub = diag.bultosLPN.map((x) => `${x.folio}:${x.subtipo}`);
    assert.ok(sub.includes('BUL-FUS:HUERFANO'));
    assert.ok(sub.includes('BUL-NO:HUERFANO'));
    assert.ok(sub.includes('BUL-BOD:BODEGA_INCONSISTENTE'));
    assert.ok(diag.bultosLPN.some((x) => x.subtipo === 'EXCEDE_STOCK_LOTE' && x.insumoId === 'ins-activo' && x.delta === 10));
    assert.ok(!diag.bultosLPN.some((x) => String(x.folio).includes('BUL-RES-OK')), 'BUL-RES-OK respaldado por reserva no debe marcarse');
  });

  await caso('5. Chequeo 4 (provisionalesNA): detecta #N/A con stock/sobregiro y sugiere SAR-... sin mezclar tamanos distintos', async () => {
    const diag = Salud.diagnosticarSalud({
      insumos: [
        {
          id: 'of-toalla-200',
          data: { codigoSAR: 'SAR-000050', name: 'TOALLA DE PAPEL INTERFOLIADA 200 HOJAS', location: 'Bodega Central', quantity: 100 }
        },
        {
          id: 'of-jeringa-5',
          data: { codigoSAR: 'SAR-000088', name: 'JERINGA DESECHABLE 5 ML', location: 'Bodega Central', quantity: 50 }
        },
        {
          id: 'of-jeringa-10',
          data: { codigoSAR: 'SAR-000089', name: 'JERINGA DESECHABLE 10 ML', location: 'Bodega Central', quantity: 50 }
        },
        {
          id: 'prov-toalla',
          data: { codigoSAR: '#N/A', name: 'TOALLA PAPEL INTERFOLIADA DOBLE HOJA 200', location: 'Bodega CAM', quantity: 40 }
        },
        {
          id: 'prov-jeringa-5',
          data: { codigoSAR: '#N/A', name: 'JERINGA DESECHABLE 5 ML PROVISIONAL', location: 'Bodega Farmacia', quantity: 0, sobregiro: 5 }
        },
        {
          id: 'prov-cero',
          data: { codigoSAR: '#N/A', name: 'TOALLA PAPEL INTERFOLIADA 200', location: 'Bodega CAM', quantity: 0, sobregiro: 0, reservado: 0 }
        }
      ],
      bultos: [],
      actas: []
    });

    assert.strictEqual(diag.provisionalesNA.length, 2);
    const pt = diag.provisionalesNA.find((x) => x.insumoId === 'prov-toalla');
    assert.strictEqual(pt.sugeridos[0].codigoSAR, 'SAR-000050');
    const pj = diag.provisionalesNA.find((x) => x.insumoId === 'prov-jeringa-5');
    assert.strictEqual(pj.sugeridos.length, 1);
    assert.strictEqual(pj.sugeridos[0].codigoSAR, 'SAR-000088'); // no mezcla 10 ML con 5 ML
  });

  await caso('6. Chequeo 5 (sobregirosCobertura): detecta sobregiro con cobertura inter-bodega y sin cobertura', async () => {
    const diag = Salud.diagnosticarSalud({
      insumos: [
        { id: 'sg-con-cob', data: { codigoSAR: 'SAR-000501', name: 'PARACETAMOL 500 MG', location: 'Bodega Transitoria', quantity: 0, sobregiro: 12 } },
        { id: 'cob-central', data: { codigoSAR: 'SAR-000501', name: 'PARACETAMOL 500 MG', location: 'Bodega Central', quantity: 30, sobregiro: 0 } },
        { id: 'cob-cam', data: { codigoSAR: 'SAR-000501', name: 'PARACETAMOL 500 MG', location: 'Bodega CAM', quantity: 5, sobregiro: 0 } },
        { id: 'sg-sin-cob', data: { codigoSAR: 'SAR-000502', name: 'IBUPROFENO 400 MG', location: 'Bodega Transitoria', quantity: 0, sobregiro: 7 } },
        { id: 'sin-stock-otro', data: { codigoSAR: 'SAR-000502', name: 'IBUPROFENO 400 MG', location: 'Bodega Central', quantity: 0, sobregiro: 0 } }
      ],
      bultos: [],
      actas: []
    });

    assert.strictEqual(diag.sobregirosCobertura.length, 2);
    const c1 = diag.sobregirosCobertura.find((x) => x.insumoId === 'sg-con-cob');
    assert.strictEqual(c1.puedeCubrir, true);
    assert.strictEqual(c1.coberturaTotal, 35);
    assert.strictEqual(c1.coberturaBodegas.length, 2);
    const c2 = diag.sobregirosCobertura.find((x) => x.insumoId === 'sg-sin-cob');
    assert.strictEqual(c2.puedeCubrir, false);
    assert.strictEqual(c2.coberturaTotal, 0);
  });

  await caso('7. Garantia estricta de 0 escrituras en ejecutarDiagnostico() y neutralizacion CSV', async () => {
    F.db.__store.clear();
    await F.setDoc(F.doc(F.collection(F.db, 'Insumos'), 'ins-mem-1'), {
      codigoSAR: 'SAR-000600',
      name: '=HYPERLINK("http://evil") INSUMO CON FORMULA',
      location: 'Bodega Central',
      quantity: 10,
      reservado: 5,
      sobregiro: 0,
      batches: [{ batch: 'L-RO', quantity: 4 }] // descuadre intencional (10 vs 4) y reserva huerfana (5)
    });
    await F.setDoc(F.doc(F.collection(F.db, 'Contadores'), 'bulto-BUL-RO-1'), {
      tipo: 'bulto',
      folio: 'BUL-RO-1',
      estado: 'ACTIVA',
      insumoId: 'ins-mem-1',
      bodega: 'Bodega Central',
      bodegaActual: 'Bodega Central',
      lote: 'L-RO',
      contenido: 20
    });

    const beforeSnapshot = JSON.stringify([...F.db.__store.entries()]);
    let escriturasIntentadas = 0;
    const fSpy = {
      ...F,
      setDoc: async () => { escriturasIntentadas++; throw new Error('PROHIBIDO escribir en setDoc'); },
      updateDoc: async () => { escriturasIntentadas++; throw new Error('PROHIBIDO escribir en updateDoc'); },
      addDoc: async () => { escriturasIntentadas++; throw new Error('PROHIBIDO escribir en addDoc'); },
      deleteDoc: async () => { escriturasIntentadas++; throw new Error('PROHIBIDO escribir en deleteDoc'); },
      runTransaction: async () => { escriturasIntentadas++; throw new Error('PROHIBIDO abrir runTransaction'); },
      writeBatch: () => { escriturasIntentadas++; throw new Error('PROHIBIDO abrir writeBatch'); }
    };

    const diag = await Salud.ejecutarDiagnostico({ f: fSpy, db: F.db });
    assert.strictEqual(escriturasIntentadas, 0);
    assert.strictEqual(JSON.stringify([...F.db.__store.entries()]), beforeSnapshot);
    assert.ok(diag.resumen.totalHallazgos >= 2);

    const csv = Salud.generarCSV(diag);
    assert.ok(csv.startsWith('\uFEFF'), 'CSV debe llevar BOM UTF-8');
    assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"") INSUMO CON FORMULA"'), 'Formula peligrosa debe quedar neutralizada con apostrofo');
  });

  await caso('8. v21.340: Monitor de Salud excluye estrictamente bultos con estado ANULADO (0 falsos hallazgos)', async () => {
    const diag = Salud.diagnosticarSalud({
      insumos: [
        {
          id: 'ins-sano-340',
          data: {
            codigoSAR: 'SAR-000340',
            name: 'GUANTE ESTERIL 7.5',
            location: 'Bodega Central',
            quantity: 10,
            reservado: 0,
            sobregiro: 0,
            batches: [{ batch: 'L-340', quantity: 10, expirationDate: '2029-01-01' }]
          }
        }
      ],
      bultos: [
        {
          id: 'bulto-BUL-2026-007030',
          data: {
            tipo: 'bulto',
            folio: 'BUL-2026-007030',
            estado: 'ANULADO',
            anulado: true,
            reemplazadoPor: 'BUL-2026-007031',
            insumoId: 'ins-sano-340',
            bodega: 'Bodega CAM', // bodega vieja distinta y contenido excesivo que NO deben generar alerta
            bodegaActual: 'Bodega CAM',
            lote: 'L-340',
            contenido: 500
          }
        },
        {
          id: 'bulto-BUL-2026-007030-SIN-FLAG',
          data: {
            tipo: 'bulto',
            folio: 'BUL-2026-007030-SIN-FLAG',
            estado: 'ANULADO', // solo estado ANULADO sin boolean anulado también debe excluirse
            insumoId: 'ins-inexistente',
            bodega: 'Bodega Central',
            lote: 'L-340',
            contenido: 99
          }
        },
        {
          id: 'bulto-BUL-2026-007031',
          data: {
            tipo: 'bulto',
            folio: 'BUL-2026-007031',
            estado: 'CERRADA',
            insumoId: 'ins-sano-340',
            bodega: 'Bodega Central',
            bodegaActual: 'Bodega Central',
            lote: 'L-340',
            contenido: 10
          }
        }
      ],
      actas: []
    });

    assert.strictEqual(diag.bultosLPN.length, 0, 'Bultos ANULADO no deben generar hallazgos');
    assert.strictEqual(diag.resumen.totalHallazgos, 0);
  });

  console.log(`\nResultado: ${ok} ok, ${mal} fallaron.`);
  if (mal > 0) process.exit(1);
})();
