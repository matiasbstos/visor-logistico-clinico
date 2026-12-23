/* node tests/ficha-orden.js — recorrido de la orden en 5 pasos (v21.363). Datos inventados. */
'use strict';
const assert = require('assert'); globalThis.window = globalThis; globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
const S = require('../seguimiento-oc.js'), E = S.etapasOC;
let ok = 0, mal = 0; const p = (n, f) => { try { f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const oc = (rec, x) => ({ emitida: '2026-12-01', aceptada: '2026-12-02', plazoDiasHabiles: 5, columnas: [{ key: 'SAR', centro: 'SAR' }], lineas: [{ descripcion: 'X', valorNeto: 1, dist: { SAR: 100 }, recibido: { SAR: rec } }], recepciones: rec ? [{ recId: 'R', fecha: '2026-12-09' }] : [], ...x }), est = (o, c) => E(o, { codigo: c || 'EN_PLAZO', limite: '2026-12-10' }).map(e => e.estado).join(' ');
p('sin aceptar: va en Aceptada', () => assert.strictEqual(est(oc(0, { aceptada: '' }), 'POR_ACEPTAR'), 'hecho ahora falta falta falta'));
p('aceptación vencida: en rojo', () => assert.strictEqual(est(oc(0, { aceptada: '' }), 'ACEPT_VENCIDA'), 'hecho alerta falta falta falta'));
p('en camino y atrasada', () => { assert.strictEqual(est(oc(0)), 'hecho hecho ahora falta falta'); assert.strictEqual(est(oc(40), 'ATRASADA'), 'hecho hecho alerta falta falta'); assert.strictEqual(E(oc(40), { codigo: 'ATRASADA' })[2].d, '40 de 100 u.'); });
p('recibió sin fecha de aceptación: el dato faltante se dice, no se inventa', () => { const l = E(oc(100, { aceptada: '' }), { codigo: 'COMPLETA' }); assert.strictEqual(l[1].d, 'falta la fecha'); assert.strictEqual(l[1].estado, 'hecho'); assert.strictEqual(l[3].estado, 'ahora'); });
p('conforme parcial no completa el paso; la final sí', () => { assert.strictEqual(est(oc(100, { recepcionesConformes: [{ fecha: '2026-12-10', parcial: true }] }), 'COMPLETA'), 'hecho hecho hecho ahora falta'); assert.strictEqual(est(oc(100, { recepcionConforme: { fecha: '2026-12-10' } }), 'COMPLETA'), 'hecho hecho hecho hecho ahora'); });
p('cerrada con pendientes: todo hecho, pero dice lo que faltó', () => { const l = E(oc(40, { cerrada: true }), { codigo: 'CERRADA' }); assert.ok(l.every(e => e.estado === 'hecho')); assert.deepStrictEqual([l[2].t, l[3].d], ['Recibida en parte', 'sin registro']); });
p('recepción conforme enviada desde Gmail: la cubre y cambia el paso, sin tocar la orden original (4.407)', () => {
    const o = oc(100, { recepciones: [{ recId: 'R', fecha: '2026-12-09', guia: '439' }] }), m = { fecha: '2026-12-10', cuando: '2026-12-10T14:05:00Z', hilo: 'h1', adjuntos: [] }, copia = JSON.stringify(o), v = S.conConformeDeCorreo(o, m);
    assert.strictEqual(S.pasoActual(o).principal.id, 'soc-conforme'); assert.ok(!S.pasoActual(v).principal); assert.strictEqual(est(v, 'COMPLETA'), 'hecho hecho hecho hecho ahora'); assert.strictEqual(E(v, { codigo: 'COMPLETA' })[3].d, '10-12-2026');
    assert.strictEqual(v.recepcionConforme.numeroDoc, '439'); assert.strictEqual(JSON.stringify(o), copia); assert.ok(!/undefined/.test(JSON.stringify(v, (k, x) => x === undefined ? 'undefined' : x)));
    /* un correo anterior a la recepción no la cubre; y si ya está anotada, no se suma dos veces */
    assert.strictEqual(S.conConformeDeCorreo(o, { ...m, fecha: '2026-12-08' }), o); assert.strictEqual(S.conConformeDeCorreo(v, m), v); assert.strictEqual(S.conConformeDeCorreo(o, null), o);
    const dos = oc(60, { recepciones: [{ recId: 'A', fecha: '2026-12-05' }, { recId: 'B', fecha: '2026-12-12' }] }), w = S.conConformeDeCorreo(dos, m); assert.deepStrictEqual(w.recepcionConforme.recIds, ['A']); assert.strictEqual(w.recepcionConforme.parcial, true); assert.strictEqual(S.recsPendientesDeConforme(w).length, 1);
});
p('lo leído en los correos mueve las fechas de esa orden, pero lo registrado manda (4.408)', () => {
    const b = oc(100, { aceptada: '', emitida: '2026-11-30', aceptarLimite: '2026-12-02', plazoDiasHabiles: 2, recepciones: [{ recId: 'R', fecha: '2026-12-23' }] }), a = { fecha: '2026-12-22', otra: '2026-12-23', pedido: { frase: 'x', fecha: '2026-12-01', de: 'P', hilo: '' }, respuesta: { frase: 'y', fecha: '2026-12-01', de: 'C', hilo: '' } }, l = { conforme: null, aceptada: null, prorroga: { aceptada: a, pendiente: null }, regla: null, fallida: '' }, V = S.conLecturaDeCorreo;
    assert.strictEqual(V(b, l).fechaLimite, '2026-12-22'); assert.strictEqual(V(b, l).prorroga.porConfirmar, true); assert.strictEqual(b.prorroga, undefined); assert.strictEqual(V(b, null), b);
    const reg = { ...b, fechaLimite: '2026-12-28', prorroga: { fecha: '2026-12-28', original: '' } }; assert.strictEqual(V(reg, l).fechaLimite, '2026-12-28');
    /* pedido sin respuesta: no cambia el plazo */
    const c = oc(0), q = V(c, { ...l, prorroga: { aceptada: null, pendiente: { fecha: '2026-12-29', pedido: a.pedido } } }); assert.strictEqual(q.fechaLimite, undefined); assert.strictEqual(q.prorrogaPedida.fecha, '2026-12-29');
    /* aceptación leída del correo: calcula el plazo */
    assert.strictEqual(V({ ...c, aceptada: '' }, { ...l, prorroga: {}, aceptada: { fecha: '2026-12-02', frase: 'z' } }).fechaLimite, S.sumarHabiles('2026-12-02', 5)); assert.strictEqual(V({ ...c, historica: true }, l).prorroga, undefined);
});
p('acta registrada en el Visor y correo mandado desde Gmail: queda como enviada (4.412)', () => {
    const rc = { id: 'x', fecha: '2026-12-22', recIds: ['R'], documentos: [{ tipo: 'GUIA', numero: '439' }], correo: { estado: 'no_enviado', fecha: '2026-12-23' } }, o = oc(100, { recepciones: [{ recId: 'R', fecha: '2026-12-22', conforme: { enviada: true, correo: { estado: 'no_enviado' } } }], recepcionConforme: rc, recepcionesConformes: [rc] }), m = { fecha: '2026-12-23', cuando: '2026-12-23T14:07:06Z', hilo: 'h', adjuntos: [] }, v = S.conConformeDeCorreo(o, m);
    assert.strictEqual(v.recepcionConforme.correo.estado, 'enviado'); assert.strictEqual(v.recepcionesConformes.length, 1); assert.strictEqual(v.recepcionConforme.documentos[0].numero, '439'); assert.strictEqual(v.recepciones[0].conforme.correo.origen, 'gmail'); assert.strictEqual(S.conConformeDeCorreo(v, m), v); assert.strictEqual(S.conConformeDeCorreo(o, { ...m, fecha: '2026-12-21' }), o);
});
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
