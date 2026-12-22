/* node tests/plazos-oc.js — avisos de plazo, días de atraso, multa estimada y guía (v21.361). Montos y fechas de casos ya calculados por la Corporación, sin nombres. */
'use strict';
const assert = require('assert');
globalThis.window = globalThis; globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] };
const S = require('../seguimiento-oc.js'); globalThis.SAR_SeguimientoOC = globalThis.SAR_SeguimientoOC || S; globalThis.document = undefined;
const P = require('../plazos-oc.js');
let ok = 0, mal = 0; const p = (n, f) => { try { f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const R = { pct: 1, habiles: true, topePct: 20, parcialPct: 1.5 };
const linea = (n, rec) => [{ descripcion: 'X', valorNeto: 1, dist: { sar: n }, recibido: { sar: rec } }], col = [{ key: 'sar', centro: 'SAR' }];
const oc = (x) => ({ id: 'a', numeroOC: '1298355-901-AG26', proveedor: 'EJEMPLO SPA', aceptada: '2026-08-05', plazoDiasHabiles: 1, fechaLimite: '2026-08-06', columnas: col, lineas: linea(100, 100), recepciones: [], multa: { estado: 'por_evaluar' }, ...x });
const rec = (l) => l.map(([g, fecha]) => ({ recId: 'R' + g, guia: g, fecha }));
const G = [['5593', '2026-08-10', 816228, 2, 16325], ['5595', '2026-08-10', 545382, 2, 10908], ['5598', '2026-08-10', 316727, 2, 6335], ['5613', '2026-08-12', 402300, 4, 16092], ['5636', '2026-08-13', 167679, 5, 8384], ['5648', '2026-08-14', 154734, 6, 9284], ['5906', '2026-09-14', 1754200, 27, 473634]];

p('días de atraso y multa iguales a un caso ya calculado por la Corporación (7 entregas)', () => {
    const o = oc({ recepciones: rec(G), datos: { totalNeto: 4157250 }, multaCalculo: { netos: Object.fromEntries(G.map(g => ['R' + g[0], g[2]])) } }), e = P.entregasDe(o);
    assert.deepStrictEqual(e.map(x => x.dias), G.map(g => g[3]));
    const c = P.calcular({ entregas: e, regla: R, base: 'entrega', netoTotal: 4157250, parcial: true });
    assert.deepStrictEqual(c.filas.map(x => x.multa), G.map(g => g[4])); assert.deepStrictEqual([c.atraso, c.porParcial, c.total], [540962, 62359, 603321]);
});
p('segundo caso: vence el 26-08 y una entrega llega el 16-09 (15 días hábiles)', () => {
    const o = oc({ aceptada: '2026-08-24', plazoDiasHabiles: 2, fechaLimite: '2026-08-26', recepciones: rec([['1', '2026-08-24'], ['2', '2026-08-25'], ['3', '2026-09-16']]), multaCalculo: { netos: { R1: 950640, R2: 978000, R3: 1754400 } } });
    const c = P.calcular({ entregas: P.entregasDe(o), regla: R, base: 'entrega', netoTotal: 3698000, parcial: true });
    assert.deepStrictEqual(c.filas.map(x => x.dias), [0, 0, 15]); assert.strictEqual(c.total, 318630);
});
p('topes: en días y en porcentaje, con IVA si la cláusula lo dice', () => {
    const e = [{ id: 'a', dias: 40, neto: 100000 }];
    assert.strictEqual(P.calcular({ entregas: e, regla: { pct: 1, topeDias: 20 }, base: 'entrega', netoTotal: 100000 }).total, 20000);
    const c = P.calcular({ entregas: e, regla: { pct: 1, topePct: 20 }, base: 'entrega', netoTotal: 100000 }); assert.deepStrictEqual([c.total, c.topada], [20000, true]);
    assert.strictEqual(P.calcular({ entregas: e, regla: { pct: 1, topePct: 20, texto: 'monto total (I.V.A incluido)' }, base: 'entrega', netoTotal: 100000 }).total, 23800);
});
p('falta el neto de una entrega atrasada: no inventa un monto', () => { const c = P.calcular({ entregas: [{ id: 'a', dias: 3, neto: null }], regla: R, base: 'entrega', netoTotal: 1 }); assert.strictEqual(c.falta, true); });
p('dos entregas sin neto no heredan el total de la orden', () => assert.deepStrictEqual(P.entregasDe(oc({ recepciones: rec([['1', '2026-08-10'], ['2', '2026-08-12']]) })).map(x => x.neto), [null, null]));
p('guía: cada paso y el plazo de descargos (notificada el 10-12 → 17-12)', () => {
    const b = { recepciones: rec([['1', '2026-08-10']]) }, e = (x, h) => P.estadoMulta(oc({ ...b, ...x }), h || '2026-12-15');
    assert.strictEqual(e({}).paso, 'NOTIFICAR');
    const n = e({ multaProceso: { notificada: '2026-12-10' } }); assert.deepStrictEqual([n.paso, n.vence], ['DESCARGOS', '2026-12-17']);
    assert.strictEqual(e({ multaProceso: { notificada: '2026-12-10' } }, '2026-12-17').paso, 'DESCARGOS');
    assert.strictEqual(e({ multaProceso: { notificada: '2026-12-10' } }, '2026-12-18').paso, 'INFORME');
    assert.strictEqual(e({ multaProceso: { notificada: '2026-12-10', descargos: 'con' } }).paso, 'INFORME');
    assert.strictEqual(e({ multaProceso: { notificada: '2026-12-10', informe: '2026-12-18' } }).paso, 'RESOLUCION');
    assert.strictEqual(e({ multa: { estado: 'cursada' }, multaProceso: { notificada: '2026-12-01', informe: '2026-12-10', resolucion: '2026-12-14', resultado: 'aplica' } }).paso, 'PAGO');
    assert.strictEqual(e({ multa: { estado: 'no_se_cursa' } }).paso, 'CERRADA'); assert.strictEqual(e({ multa: { estado: 'cursada' } }).paso, 'CERRADA');
    assert.strictEqual(e({ recepciones: rec([['1', '2026-08-06']]) }).paso, 'SIN_ATRASO');
    assert.strictEqual(e({ aceptada: '', fechaLimite: '' }).paso, 'SIN_PLAZO');
});
p('avisos: orden de urgencia y silencio en las históricas, cerradas y al día', () => {
    const h = '2026-12-22', falta = { lineas: linea(100, 0) };
    const l = P.avisos([oc({ id: '1', ...falta, fechaLimite: '2026-12-23', numeroOC: 'A' }), oc({ id: '2', ...falta, fechaLimite: '2026-12-16', numeroOC: 'B' }), oc({ id: '3', ...falta, aceptada: '', fechaLimite: '', aceptarLimite: '2026-12-18', numeroOC: 'C' }),
        oc({ id: '4', recepciones: rec([['1', '2026-08-10']]), numeroOC: 'D' }), oc({ id: '5', recepciones: rec([['1', '2026-08-10']]), multaProceso: { notificada: '2026-12-01' }, cerrada: true, numeroOC: 'E' }),
        oc({ id: '6', historica: true, ...falta }), oc({ id: '7', cerrada: true, recepciones: rec([['1', '2026-08-10']]) }), oc({ id: '8', ...falta, fechaLimite: '2027-01-20' })], h);
    assert.deepStrictEqual(l.map(x => x.numeroOC), ['E', 'C', 'B', 'D', 'A']); assert.strictEqual(l[4].n, 2); assert.ok(/4 días hábiles de atraso/.test(l[2].texto), l[2].texto);
});
p('textos: lo que falta sale «[completar]», nunca inventado', () => {
    const t = P.textoNotificacion(oc({ aceptada: '', recepciones: rec([['1', '2026-08-10']]) }), '2026-12-22').cuerpo; assert.ok(/aceptada por su empresa el \[completar/.test(t)); assert.ok(/\[completar: copia textual/.test(t));
    const i = P.textoInforme(oc({ rutProveedor: '1-9', recepciones: rec([['1', '2026-08-10']]), datos: { totalNeto: 100000, multaRegla: { ...R, texto: '1% por cada día hábil' } }, multaProceso: { notificada: '2026-12-10', descargos: 'sin' } }), '2026-12-22');
    ['1. Antecedentes', '2. Incumplimiento', '3. Cláusula', '4. Notificación', '5. Cálculo', '6. Solicitud', '7. Firma', 'no presentó descargos', '$2.000'].forEach(x => assert.ok(i.includes(x), x));
});
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
