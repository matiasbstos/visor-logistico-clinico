/* node tests/ficha-orden.js — recorrido de la orden en 5 pasos (v21.363). Datos inventados. */
'use strict';
const assert = require('assert'); globalThis.window = globalThis; globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
const S = require('../seguimiento-oc.js'), E = S.etapasOC;
let ok = 0, mal = 0; const p = (n, f) => { try { f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const oc = (rec, x) => ({ emitida: '2026-12-01', aceptada: '2026-12-02', plazoDiasHabiles: 5, columnas: [{ key: 'SAR', centro: 'SAR' }], lineas: [{ descripcion: 'X', valorNeto: 1, dist: { SAR: 100 }, recibido: { SAR: rec } }], recepciones: rec ? [{ recId: 'R', fecha: '2026-12-09' }] : [], ...x }), est = (o, c) => E(o, { codigo: c || 'EN_PLAZO', limite: '2026-12-10' }).map(e => e.estado).join(' ');
p('sin aceptar: va en Aceptada', () => assert.strictEqual(est(oc(0, { aceptada: '' }), 'POR_ACEPTAR'), 'hecho ahora falta falta falta'));
p('aceptación vencida: en rojo', () => assert.strictEqual(est(oc(0, { aceptada: '' }), 'ACEPT_VENCIDA'), 'hecho alerta falta falta falta'));
p('en camino y atrasada', () => { assert.strictEqual(est(oc(0)), 'hecho hecho ahora falta falta'); assert.strictEqual(est(oc(40), 'ATRASADA'), 'hecho hecho alerta falta falta'); assert.strictEqual(E(oc(40), { codigo: 'ATRASADA' })[2].d, '40 de 100 u.'); });
p('recibió sin fecha de aceptación: el dato faltante se dice, no se inventa', () => { const l = E(oc(100, { aceptada: '' }), { codigo: 'COMPLETA' }); assert.strictEqual(l[1].d, 'sin fecha'); assert.strictEqual(l[1].estado, 'hecho'); assert.strictEqual(l[3].estado, 'ahora'); });
p('conforme parcial no completa el paso; la final sí', () => { assert.strictEqual(est(oc(100, { recepcionesConformes: [{ fecha: '2026-12-10', parcial: true }] }), 'COMPLETA'), 'hecho hecho hecho ahora falta'); assert.strictEqual(est(oc(100, { recepcionConforme: { fecha: '2026-12-10' } }), 'COMPLETA'), 'hecho hecho hecho hecho ahora'); });
p('cerrada con pendientes: todo hecho, pero dice lo que faltó', () => { const l = E(oc(40, { cerrada: true }), { codigo: 'CERRADA' }); assert.ok(l.every(e => e.estado === 'hecho')); assert.deepStrictEqual([l[2].t, l[3].d], ['Recibida en parte', 'sin registro']); });
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
