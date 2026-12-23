/* node tests/plazos-casos.js — 25 casos inventados y realistas de proveedores chilenos y respuestas internas sobre plazos y prórrogas (v21.374). Sin nombres ni datos reales. Escritos por Antigravity. */
'use strict';
const assert = require('assert');
globalThis.window = globalThis;
globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
const S = require('../seguimiento-oc.js');
globalThis.SAR_SeguimientoOC = globalThis.SAR_SeguimientoOC || S;
globalThis.document = undefined;
const L = require('../correo-lectura.js');
const P = require('../plazos-oc.js');
const SH = S.sumarHabiles;

let ok = 0, mal = 0;
const p = (n, f) => { try { f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };

const BASE = '2026-12-01T14:00:00Z'; // martes 01-12-2026 (feriado: martes 08-12-2026)
const F = (t, f) => L.fechaAnunciada(t, f || BASE, SH);
const evP = (id, fecha, texto) => ({ id, fecha, dir: 'RECIBIDO', de: 'Ventas Proveedor <ventas@insumos-ejemplo.cl>', texto, hilo: 'h' });
const evI = (id, fecha, texto) => ({ id, fecha, dir: 'ENVIADO', de: 'Compras <compras.sar@cormumel.cl>', texto, hilo: 'h' });

// ==================== A. PROVEEDOR PIDE MÁS PLAZO (1–6) ====================
p('01. pide días hábiles con número y palabra entre paréntesis: «10 (diez) días hábiles»', () => {
    assert.strictEqual(F('Por alta demanda en bodega central, necesitamos 10 (diez) días hábiles para completar el despacho.'), '2026-12-16');
});
p('02. pide rango de días corridos: «prórroga de 5 a 7 días corridos»', () => {
    assert.strictEqual(F('Solicitamos prórroga de 5 a 7 días corridos para entregar el pedido completo.'), '2026-12-08');
});
p('03. pide ampliación de plazo sin escribir «entrega» ni «prórroga»', () => {
    assert.strictEqual(F('Estimados, solicitamos ampliación de plazo hasta el 18 de diciembre por quiebre en aduana.'), '2026-12-18');
});
p('04. pide extender el «plazo de entrega» hasta una fecha concreta', () => {
    assert.strictEqual(F('Pedimos extender el plazo de entrega hasta el 22/12/2026 debido a atraso del laboratorio.'), '2026-12-22');
});
p('05. reprograma entrega con fecha separada por puntos (formato SAP/guía)', () => {
    assert.strictEqual(F('Solicitamos reprogramar la entrega para el 15.12.2026, favor confirmar si pueden esperar.'), '2026-12-15');
});
p('06. nueva fecha de despacho cruzando cambio de año (06-01)', () => {
    assert.strictEqual(F('Debido al cierre de fin de año, solicitamos nueva fecha de despacho para el 06-01.'), '2027-01-06');
});

// ==================== B. PROVEEDOR AVISA FECHA DE ENTREGA (7–11) ====================
p('07. avisa «mañana» antes del verbo despachar', () => {
    assert.strictEqual(F('Mañana despachamos la mercadería vía transporte externo a su bodega.'), '2026-12-02');
});
p('08. avisa día de la semana próximo («el próximo viernes»)', () => {
    assert.strictEqual(F('Confirmamos que el pedido llega el próximo viernes en jornada de tarde.'), '2026-12-04');
});
p('09. avisa disponibilidad con fecha escrita («el 14 de diciembre»)', () => {
    assert.strictEqual(F('El insumo estará disponible para entrega el 14 de diciembre.'), '2026-12-14');
});
p('10. «hoy por la mañana» no debe leerse como el día de mañana', () => {
    assert.strictEqual(F('El despacho saldrá hoy por la mañana, sin novedades.'), '');
});
p('11. fecha pasada en guía ya entregada no es anuncio futuro', () => {
    assert.strictEqual(F('Adjuntamos respaldo de los bultos entregados el 25 de noviembre según guía 4410.'), '');
});

// ==================== C. ATRASO Y DESPACHO PARCIAL (12–15) ====================
p('12. atraso por internación con nueva fecha estimada', () => {
    assert.strictEqual(F('Lamentamos el retraso por demora en internación; estimamos entregar el 19 de diciembre.'), '2026-12-19');
});
p('13. despacho parcial: saldo pendiente con fecha futura', () => {
    assert.strictEqual(F('Hoy despachamos el 60% de la orden y el saldo pendiente se entregará el 17/12.'), '2026-12-17');
});
p('14. atraso sin fecha concreta: no inventa fecha', () => {
    assert.strictEqual(F('Informamos que existe una demora en fábrica y avisaremos apenas tengamos fecha.'), '');
});
p('15. cláusula del TDR y plazo de pago de factura: no son anuncio de entrega', () => {
    assert.strictEqual(F('Según las bases, el plazo máximo de entrega es de 5 días hábiles y la factura se paga a 30 días.'), '');
});

// ==================== D. RESPUESTAS INTERNAS EN prorrogaDe (16–25) ====================
const PED18 = evP('p1', '2026-12-01T14:00:00Z', 'Solicitamos prórroga de entrega para el 18 de diciembre por quiebre de stock.');

p('16. respuesta interna acepta: «se aprueba la prórroga»', () => {
    const r = L.prorrogaDe([PED18, evI('r1', '2026-12-01T16:00:00Z', 'Estimado, se aprueba la prórroga solicitada hasta el 18 de diciembre.')], SH);
    assert.ok(r.aceptada, 'debió marcar prórroga aceptada');
    assert.strictEqual(r.aceptada.fecha, '2026-12-18');
    assert.strictEqual(r.pendiente, null);
});
p('17. respuesta interna acepta: «ok, sin inconveniente, esperamos»', () => {
    const p15 = evP('p17', '2026-12-01T14:00:00Z', 'Podemos entregar el 15 de diciembre, ¿pueden esperar?');
    const r = L.prorrogaDe([p15, evI('r17', '2026-12-01T17:00:00Z', 'Ok, sin inconveniente, esperamos la entrega el 15 de diciembre.')], SH);
    assert.ok(r.aceptada, 'debió aceptar «sin inconveniente, esperamos»');
    assert.strictEqual(r.aceptada.fecha, '2026-12-15');
    assert.strictEqual(r.pendiente, null);
});
p('18. respuesta interna acepta: «se otorga el plazo solicitado»', () => {
    const p21 = evP('p18', '2026-12-01T14:00:00Z', 'Pedimos nueva fecha de entrega para el 21/12 por demora en transporte.');
    const r = L.prorrogaDe([p21, evI('r18', '2026-12-01T18:00:00Z', 'Se otorga el plazo solicitado para despachar el 21/12.')], SH);
    assert.ok(r.aceptada, 'debió aceptar «se otorga el plazo»');
    assert.strictEqual(r.aceptada.fecha, '2026-12-21');
    assert.strictEqual(r.pendiente, null);
});
p('19. respuesta interna acepta dando una fecha distinta al cálculo de días hábiles', () => {
    const p10 = evP('p19', '2026-12-01T14:00:00Z', 'Tardan 10 días hábiles en llegar desde planta, ¿pueden esperar?');
    const r = L.prorrogaDe([p10, evI('r19', '2026-12-01T18:00:00Z', 'Podemos esperar, entreguen el 15 de diciembre.')], SH);
    assert.ok(r.aceptada);
    assert.deepStrictEqual([r.aceptada.fecha, r.aceptada.otra], ['2026-12-15', '2026-12-16']);
});
p('20. respuesta interna rechaza: «se rechaza la solicitud de prórroga»', () => {
    const r = L.prorrogaDe([PED18, evI('r20', '2026-12-01T16:30:00Z', 'Se rechaza la solicitud de prórroga; rige el plazo original de la orden.')], SH);
    assert.strictEqual(r.aceptada, null);
    assert.ok(r.pendiente && r.pendiente.rechazada === true, 'debió marcar rechazada');
});
p('21. respuesta interna rechaza: «no se aprueba la extensión de plazo»', () => {
    const r = L.prorrogaDe([PED18, evI('r21', '2026-12-01T16:30:00Z', 'Lamentablemente no se aprueba la extensión de plazo por stock crítico.')], SH);
    assert.strictEqual(r.aceptada, null);
    assert.ok(r.pendiente && r.pendiente.rechazada === true, 'debió marcar rechazada');
});
p('22. respuesta interna rechaza: «imposible esperar esa fecha»', () => {
    const r = L.prorrogaDe([PED18, evI('r22', '2026-12-01T16:30:00Z', 'Imposible esperar esa fecha, necesitamos el insumo dentro del plazo original.')], SH);
    assert.strictEqual(r.aceptada, null);
    assert.ok(r.pendiente && r.pendiente.rechazada === true, 'debió marcar rechazada');
});
p('23. respuesta interna ambigua: acuse de recibo en revisión no acepta ni rechaza', () => {
    const r = L.prorrogaDe([PED18, evI('r23', '2026-12-01T16:30:00Z', 'Acuso recibo de su correo, lo estamos revisando con jefatura y les informamos.')], SH);
    assert.strictEqual(r.aceptada, null);
    assert.ok(r.pendiente && r.pendiente.rechazada === false && r.pendiente.respuesta === null);
});
p('24. respuesta interna ambigua con negación temporal: «aún no podemos confirmar» no rechaza', () => {
    const r = L.prorrogaDe([PED18, evI('r24', '2026-12-01T16:30:00Z', 'Recibido, aún no podemos confirmar si se aprueba el plazo, lo veremos mañana.')], SH);
    assert.strictEqual(r.aceptada, null);
    assert.ok(r.pendiente && r.pendiente.rechazada === false && r.pendiente.respuesta === null, 'no debe interpretarse como rechazo definitivo');
});
p('25. respuesta interna ambigua (contrapregunta) + integración con conLecturaDeCorreo, veredicto y fechasClave', () => {
    const amb = L.prorrogaDe([PED18, evI('r25', '2026-12-01T16:30:00Z', '¿Podrían entregar al menos la mitad esta semana?')], SH);
    assert.strictEqual(amb.aceptada, null);
    assert.strictEqual(amb.pendiente.rechazada, false);
    const ac = L.prorrogaDe([PED18, evI('r25b', '2026-12-02T11:00:00Z', 'Se aprueba la prórroga solicitada hasta el 18 de diciembre.')], SH);
    const ocBase = { id: 'o25', numeroOC: '1298355-999-AG26', proveedor: 'EJEMPLO SPA', emitida: '2026-12-01', aceptada: '2026-12-01', plazoDiasHabiles: 3, fechaLimite: '2026-12-04', columnas: [{ key: 'SAR', centro: 'SAR' }], lineas: [{ descripcion: 'Insumo', valorNeto: 1000, dist: { SAR: 10 }, recibido: { SAR: 0 } }], recepciones: [] };
    const vAmb = S.conLecturaDeCorreo(ocBase, { conforme: null, aceptada: null, prorroga: amb, regla: null, fallida: '' });
    assert.strictEqual(vAmb.fechaLimite, '2026-12-04');
    assert.strictEqual(P.veredicto(vAmb, '2026-12-10').nivel, 'mal');
    assert.ok(P.fechasClave(vAmb, '2026-12-10').some(x => x.t === 'Piden plazo hasta' && x.fecha === '2026-12-18'));
    const vAc = S.conLecturaDeCorreo(ocBase, { conforme: null, aceptada: null, prorroga: ac, regla: null, fallida: '' });
    assert.strictEqual(vAc.fechaLimite, '2026-12-18');
    assert.strictEqual(P.veredicto(vAc, '2026-12-10').nivel, 'bien');
    assert.ok(P.fechasClave(vAc, '2026-12-10').some(x => x.t === 'Nuevo plazo, según correos' && x.fecha === '2026-12-18'));
});

console.log(`\n${ok} ok, ${mal} con falla`);
process.exit(mal ? 1 : 0);
