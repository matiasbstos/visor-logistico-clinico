/* Pruebas unitarias de inicio-pendientes.js (filas) y pendientes-entrega.js (SAR_Pendientes.contarSinConforme).
   Sin red. Uso: node tests/inicio-pendientes.js */
'use strict';
const assert = require('assert');
const path = require('path');

globalThis.window = globalThis;
globalThis.document = { body: { dataset: {} } };
const IP = require(path.join('..', 'inicio-pendientes.js'));
const PE = require(path.join('..', 'pendientes-entrega.js'));
const RC = require(path.join('..', 'recepcion-conforme.js'));

let ok = 0, mal = 0;
const p = (nombre, fn) => {
  try { fn(); ok++; console.log('ok   ' + nombre); }
  catch (e) { mal++; console.log('FALLA ' + nombre + '\n     ' + e.message); }
};

// --- SAR_InicioPendientes.filas ---
p('filas: con datos desconocidos (sin argumentos, null o vacío) todos los conteos son null y nunca 0', () => {
  for (const entrada of [undefined, null, {}, { resumen: null, enRecepcion: null, solicitudes: null }]) {
    const r = IP.filas(entrada);
    assert.strictEqual(r.recibir.length, 4);
    assert.strictEqual(r.entregar.length, 3);
    for (const item of [...r.recibir, ...r.entregar]) {
      assert.strictEqual(item.n, null, `esperaba null en "${item.t}", obtuve ${item.n}`);
    }
  }
});

p('filas: con datos parciales mantiene null en lo desconocido y preserva el 0 real', () => {
  const r = IP.filas({
    resumen: { enCamino: 0, sinConforme: undefined, productosAdeudados: 5, sinConfirmar: null },
    enRecepcion: 0,
    solicitudes: null
  });
  assert.deepStrictEqual(r.recibir.map(x => x.n), [null, 0, 0, null]);
  assert.deepStrictEqual(r.entregar.map(x => x.n), [null, 5, null]);
});

p('filas: con datos completos entrega los 7 conteos exactos y sus destinos', () => {
  const r = IP.filas({
    resumen: { enCamino: 4, sinConforme: 2, productosAdeudados: 7, sinConfirmar: 3 },
    enRecepcion: 9,
    solicitudes: 6,
    fueraPlazo: 1
  });
  assert.deepStrictEqual(r.recibir, [
    { t: 'Órdenes fuera de plazo o con multa detenida', n: 1, ir: 'view-seguimiento-oc', alto: true },
    { t: 'Órdenes en camino', n: 4, ir: 'view-seguimiento-oc' },
    { t: 'Productos esperando en recepción', n: 9, ir: 'view-inventario' },
    { t: 'Órdenes sin recepción conforme', n: 2, ir: 'view-seguimiento-oc' }
  ]);
  assert.deepStrictEqual(r.entregar, [
    { t: 'Solicitudes sin preparar', n: 6, ir: 'view-solicitudes-insumos' },
    { t: 'Productos adeudados a los centros', n: 7, ir: 'view-pendientes-entrega' },
    { t: 'Actas sin confirmar', n: 3, ir: 'view-actas-entrega' }
  ]);
});

// --- SAR_Pendientes.contarSinConforme ---
p('contarSinConforme: ignora entradas vacías, cerradas e históricas', () => {
  const ocs = [
    null,
    { id: '1', cerrada: true, pend: [1] },
    { id: '2', historica: true, pend: [1] },
    { id: '3', cerrada: false, historica: false, pend: [1] },
    { id: '4', pend: [] },
    { id: '5', pend: [1, 2] }
  ];
  assert.strictEqual(PE.contarSinConforme([], () => [1]), 0);
  assert.strictEqual(PE.contarSinConforme(null, () => [1]), 0);
  assert.strictEqual(PE.contarSinConforme(ocs, (o) => o.pend || []), 2);
});

p('contarSinConforme: integrado con recsPendientesDeConforme real cubre parciales, 2da entrega, cerradas y legacy', () => {
  const pendFn = RC.recsPendientesDeConforme;
  assert.strictEqual(typeof pendFn, 'function');
  const ocs = [
    // Abierta sin recepciones -> NO cuenta
    { id: 'oc-sin-rec', recepciones: [], lineas: [{ pedido: { c: 10 }, recibido: {} }] },
    // Abierta con REC-1 recibida y sin conforme -> SÍ cuenta (1)
    { id: 'oc-rec1-sin-conf', recepciones: [{ recId: 'REC-1', anulada: false }] },
    // Abierta con REC-1 ya conformada parcial -> NO cuenta
    { id: 'oc-rec1-conf', recepciones: [{ recId: 'REC-1', conforme: { enviada: true } }], recepcionesConformes: [{ recIds: ['REC-1'] }] },
    // Abierta con REC-1 conformada y REC-2 recién llegada sin conforme -> SÍ cuenta (2)
    { id: 'oc-rec2-pend', recepciones: [{ recId: 'REC-1', conforme: { enviada: true } }, { recId: 'REC-2' }], recepcionesConformes: [{ recIds: ['REC-1'] }] },
    // Abierta con REC-1 anulada -> NO cuenta
    { id: 'oc-rec-anulada', recepciones: [{ recId: 'REC-1', anulada: true }] },
    // Cerrada con REC pendiente -> NO cuenta
    { id: 'oc-cerrada', cerrada: true, recepciones: [{ recId: 'REC-9' }] },
    // Histórica con REC pendiente -> NO cuenta
    { id: 'oc-hist', historica: true, recepciones: [{ recId: 'REC-8' }] }
  ];
  assert.strictEqual(PE.contarSinConforme(ocs, pendFn), 2);
});

console.log(`\n${ok} ok, ${mal} con falla`);
process.exit(mal ? 1 : 0);
