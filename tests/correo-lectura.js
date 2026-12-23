/* node tests/correo-lectura.js — qué pide un correo, plazo, estado del hilo y novedades de la orden (v21.362). Textos sintéticos con la forma de los reales. */
'use strict';
const assert = require('assert'), L = require('../correo-lectura.js');
let ok = 0, mal = 0; const p = (n, f) => { try { f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const H = '2026-12-22T17:00:00Z', yo = 'compras.sar@cormumel.cl';
const msg = (id, fecha, texto, x) => ({ id, fecha, dir: 'RECIBIDO', de: '"Ana Pérez" <ana@ejemplo.cl>', para: yo, texto, ...x }), hilo = (asunto, ...m) => ({ hilo: 'h', asunto, mensajes: m });
const REENV = 'Estimado centro de salud, al parecer esta consulta es para Uds.\n\nAtte.\n\n Antes de imprimir este e-mail piense bien si es necesario hacerlo: El\nmedio ambiente es cosa de todos.\n[[REENVIADO]]\nEstimada\n\nGusto saludarle, tenemos al chofer en la dirección REAL AUDIENCIA N°980 y nos informa que esta cerrado,\ndonde podemos despachar?\n\nQuedo atento a sus comentarios';
p('entrega fallida reenviada: urgente, muestra la pregunta del proveedor', () => {
    const a = L.analizarHilo(hilo('Fwd: ACLARATORIA OC 1298355-901-AG26', msg('1', '2026-12-22T15:39:00Z', REENV)), H);
    assert.strictEqual(a.estado, 'RESPONDER'); assert.ok(a.urgente); assert.ok(/chofer.*donde podemos despachar\?$/.test(a.pide), a.pide); assert.deepStrictEqual(a.ocs, ['1298355-901-AG26']); assert.strictEqual(a.tema.id, 'atraso');
});
p('«a más tardar el miércoles 23 de diciembre»: plazo y vence mañana', () => {
    const a = L.analizarHilo(hilo('URGENTE: recepciones conformes pendientes', msg('1', '2026-12-22T13:29:00Z', 'Estimada:\n\nLe pido responder a más tardar el *miércoles 23 de diciembre* con lo\nsiguiente:\n\n- Si ya se recibió: enviar la RC firmada', { para: 'otra@cormumel.cl' })), H);
    assert.deepStrictEqual([a.estado, a.plazo, a.porque], ['RESPONDER', '2026-12-23', 'Vence mañana']); assert.ok(/^Le pido responder/.test(a.pide));
});
p('mención por nombre en un hilo dirigido a otra persona: te toca', () => {
    const a = L.analizarHilo(hilo('Re: RECEPCION CONFORME 1298355-902-CM26', msg('1', '2026-12-22T12:56:00Z', 'Estimada Catalina, gracias por su respuesta.\n\nEstimado Matias @Compras SAR la OC completa corresponde al SAR. Agradeceré verificar el despacho de los productos pendientes. Solo podemos esperar esta semana.', { para: 'catalina@cormumel.cl' })), H);
    assert.strictEqual(a.estado, 'RESPONDER'); assert.ok(/^Agradeceré verificar/.test(a.pide), a.pide);
});
p('«indicar si necesita factura inmediata» es un pedido', () => { const a = L.analizarHilo(hilo('Re: despacho OC', msg('1', '2026-12-22T16:13:00Z', 'Junto con saludar, le comunico que la orden fue despachada a través de Chilexpress, número de orden 123.\n\nLe agradecería indicar si necesita factura inmediata.')), H); assert.strictEqual(a.estado, 'RESPONDER'); assert.ok(/factura inmediata/.test(a.pide)); });
p('acuses, avisos al proveedor, copias y publicidad no molestan', () => {
    const e = (as, t, x) => L.analizarHilo(hilo(as, msg('1', '2026-12-21T20:32:00Z', t, x)), H).estado;
    assert.strictEqual(e('Re: RC', 'Buenas tardes\n\nAcuso recibo, muchas gracias.'), 'INFORMATIVO'); assert.strictEqual(e('Re: RC', 'Estimado Matias\n\nAgradeceré dejar sin efecto la consulta. La RC está completa.'), 'INFORMATIVO');
    assert.strictEqual(e('Re: OC', 'Estimado proveedor\n\nAgradeceré proceder con la facturación de la orden.', { para: 'x@prov.cl' }), 'INFORMATIVO');
    assert.strictEqual(e('Compra', 'Estimada Ana:\n\nFavor revisar lo adjunto.', { para: 'ana@cormumel.cl' }), 'INFORMATIVO'); assert.strictEqual(e('¡Ofertas navideñas en Convenio Marco!', '¿Necesita guantes? ver ofertas'), 'INFORMATIVO');
});
p('asunto urgente sin pedido claro: no se esconde; «para su revisión» es un pedido', () => { const a = L.analizarHilo(hilo('URGENTE: recepciones conformes', msg('1', '2026-12-22T12:00:00Z', 'Detalle de órdenes del programa.', { para: 'z@cormumel.cl' })), H); assert.deepStrictEqual([a.estado, a.urgente, a.pide], ['RESPONDER', true, '']); assert.strictEqual(L.analizarHilo(hilo('Compra ágil', msg('1', '2026-12-22T12:00:00Z', 'Adjunto única oferta admisible para su revisión.')), H).estado, 'RESPONDER'); });
p('si el último correo es tuyo y preguntaste: esperas; a los 2 días hábiles avisa que insistas', () => {
    const h = (f) => hilo('Consulta', msg('1', '2026-12-10T12:00:00Z', 'Hola'), msg('2', f, 'Quisiéramos saber: ¿ya fue despachada la orden?', { dir: 'ENVIADO', de: yo }));
    assert.deepStrictEqual([L.analizarHilo(h('2026-12-22T12:00:00Z'), H).estado, !!L.analizarHilo(h('2026-12-22T12:00:00Z'), H).insistir], ['ESPERANDO', false]); assert.strictEqual(L.analizarHilo(h('2026-12-17T12:00:00Z'), H).insistir, true);
    assert.strictEqual(L.analizarHilo(hilo('RC', msg('2', '2026-12-21T12:00:00Z', 'Adjunto recepción conforme. Saludos', { dir: 'ENVIADO' })), H).estado, 'AL_DIA');
});
p('la marca «resuelto» dura hasta que llega un correo nuevo', () => {
    const m1 = msg('1', '2026-12-21T12:00:00Z', '¿Puede confirmar la entrega?'), m2 = msg('2', '2026-12-22T12:00:00Z', '¿Alguna novedad de lo anterior?'), k = { estado: 'RESUELTO', hastaMsg: '1' };
    assert.strictEqual(L.analizarHilo(hilo('x', m1), H, k).estado, 'RESUELTO'); assert.strictEqual(L.analizarHilo(hilo('x', m1, m2), H, k).estado, 'RESPONDER');
    assert.strictEqual(L.analizarHilo(hilo('x', m1), H, { estado: 'POSPUESTO', hastaMsg: '1', fecha: '2026-12-23' }).estado, 'ESPERANDO'); assert.strictEqual(L.analizarHilo(hilo('x', m1), H, { estado: 'POSPUESTO', hastaMsg: '1', fecha: '2026-12-22' }).estado, 'RESPONDER');
});
p('plazo: fecha con palabra de plazo sí; fecha suelta no; cambio de año', () => {
    assert.strictEqual(L.plazoDe('segundo llamado el cual finaliza el 23-12-2026 a las 12:14', H), '2026-12-23'); assert.strictEqual(L.plazoDe('la guía es del 01-10-2026', H), ''); assert.strictEqual(L.plazoDe('a más tardar el 5 de enero', H), '2027-01-05'); assert.strictEqual(L.plazoDe('plazo hasta el 45/18', H), '');
});
p('orden: urgente, plazo más cercano, más antiguo', () => { const c = (id, u, pl, f) => ({ hilo: id, urgente: u, plazo: pl, estado: 'RESPONDER', ultimo: { fecha: f } }); assert.deepStrictEqual(L.ordenar([c('a', false, '', '2026-12-20'), c('b', false, '', '2026-12-10'), c('c', true, '2026-12-23', '2'), c('d', true, '2026-12-22', '2')]).map(x => x.hilo), ['d', 'c', 'b', 'a']); });
p('prioridad: importante y urgente = Ahora; importante = Con fecha; urgente simple = Rápida; lo demás espera', () => {
    const a = (as, t) => { const c = L.analizarHilo(hilo(as, msg('1', '2026-12-22T12:00:00Z', t)), H); return [c.prioridad, c.revisar]; };
    assert.deepStrictEqual(a('Multa', 'Favor responder a la brevedad los descargos.'), [1, '2026-12-22']); assert.deepStrictEqual(a('Recepción conforme', '¿Puede enviar la recepción conforme?'), [2, '2026-12-24']);
    assert.deepStrictEqual(a('Consulta', '¿Me confirma a la brevedad su teléfono?'), [3, '2026-12-23']); assert.deepStrictEqual(a('Consulta', '¿Me confirma su teléfono?'), [4, '2026-12-29']);
});
p('tiempos: el plazo del correo manda si es antes; pasado el día queda atrasado; prioridad y fecha manuales se respetan', () => {
    const h = hilo('Consulta', msg('1', '2026-12-14T12:00:00Z', '¿Me confirma su teléfono?')), c = L.analizarHilo(h, H); assert.deepStrictEqual([c.revisar, c.atrasado], ['2026-12-21', true]);
    const m = L.analizarHilo(h, H, { prioridad: 2, revisar: '2026-12-28' }); assert.deepStrictEqual([m.prioridad, m.manual, m.revisar, m.atrasado], [2, true, '2026-12-28', false]);
    const s = L.analizarHilo(h, H, { prioridad: 1, desde: '2026-12-22' }); assert.deepStrictEqual([s.revisar, s.atrasado], ['2026-12-22', false]);   /* subir la prioridad hoy no lo deja atrasado desde antes */
    assert.strictEqual(L.analizarHilo(hilo('Consulta', msg('1', '2026-12-22T12:00:00Z', '¿Me confirma a más tardar el 24 de diciembre?')), H).revisar, '2026-12-24');
});
p('te respondieron: suena hasta abrirlo, también si la respuesta es un simple acuse', () => {
    const e = msg('1', '2026-12-21T12:00:00Z', '¿Nos confirman la entrega?', { dir: 'ENVIADO', de: yo }), r = msg('2', '2026-12-22T12:00:00Z', 'Acuso recibo, muchas gracias.'), h = hilo('Consulta', e, r);
    const c = L.analizarHilo(h, H); assert.deepStrictEqual([c.estado, c.respondieron], ['INFORMATIVO', true]); assert.strictEqual(L.analizarHilo(h, H, { visto: '2' }).respondieron, false); assert.strictEqual(L.analizarHilo(hilo('Consulta', e), H).respondieron, false);
    const w = hilo('Otro', msg('1', '2026-12-20T12:00:00Z', 'Hola'), msg('2', '2026-12-22T12:00:00Z', 'Listo, enviado.')); assert.strictEqual(L.analizarHilo(w, H, { estado: 'ESPERANDO', hastaMsg: '1' }).respondieron, true); assert.strictEqual(L.analizarHilo(w, H).respondieron, false);
    assert.strictEqual(L.analizarHilo(hilo('C', msg('1', '2026-11-20T12:00:00Z', '¿Confirman?', { dir: 'ENVIADO' }), msg('2', '2026-11-21T12:00:00Z', 'Sí.')), H).respondieron, false);
});
p('campana: ahora, vencidos de revisión, respuestas e insistir, sin repetir hilos', () => {
    const k = (id, t, f, x) => L.analizarHilo({ hilo: id, asunto: 'Consulta', mensajes: [msg('1', f, t, x)] }, H);
    const a = L.avisosDe([k('a', '¿Me confirma su teléfono?', '2026-12-22T12:00:00Z'), k('b', '¿Me confirma su teléfono?', '2026-12-10T12:00:00Z'), k('c', 'Favor responder a la brevedad la multa.', '2026-12-22T12:00:00Z'), k('d', '¿Nos confirman?', '2026-12-15T12:00:00Z', { dir: 'ENVIADO' })]);
    assert.deepStrictEqual([a.responder.map(x => x.hilo), a.insistir.map(x => x.hilo), a.total], [['c', 'b'], ['d'], 3]);
});
p('búsqueda sin acentos y con varias palabras', () => { const a = L.analizarHilo(hilo('Recepción', msg('1', H, 'Envío la guía 5981 de sueros')), H); assert.ok(L.coincide(a, 'recepcion 5981')); assert.ok(!L.coincide(a, 'recepcion 777')); });
p('novedades de la orden: despachada supera al atraso anterior; una pregunta propia no es aviso', () => {
    const ev = (id, f, t, x) => ({ id, fecha: f, dir: 'RECIBIDO', de: 'V <v@p.cl>', asunto: 'Re: OC', resumen: t, hilo: 't', ...x });
    const l = L.novedades([ev('1', '2026-12-01', 'Informamos un atraso de 5 días en la entrega.'), ev('2', '2026-12-10', 'La orden fue despachada a través de Chilexpress, número de orden 1.'), ev('3', '2026-12-11', '¿Existe algún atraso?', { dir: 'ENVIADO' })]);
    assert.deepStrictEqual(l.map(x => [x.tipo, x.superada]), [['DESPACHADA', false], ['ATRASO', true]]);
    assert.strictEqual(L.novedades([ev('1', '2026-12-22', REENV)])[0].tipo, 'ENTREGA_FALLIDA'); assert.deepStrictEqual(L.novedades([ev('1', '2026-12-22', 'No hay atraso en la entrega.')]), []);
});
const B = (() => { globalThis.window = globalThis; globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }; return require('../bitacora-oc.js'); })(), S = new Function(B.SCRIPT_BITACORA + ';return { textoBandeja_, limpiar_, bandejaActiva_, CONSULTA_BANDEJA };')();
p('script: el reenvío conserva la pregunta original, corta las citas y borra los enlaces con claves', () => {
    const t = S.textoBandeja_('Estimado, esta consulta es para Uds.\n\n---------- Forwarded message ---------\nDe: PROV <p@p.cl>\nDate: mar, 22 dic 2026 a las 11:17\nSubject: Re: consulta\n larga\nTo: Mabel <m@c.cl>\n\nEstá cerrado, ¿dónde despachamos? <https://x.cl/f?access_token=abc123>\n\nEl mar, 1 dic 2026 a la(s) 6:29 p.m., Mabel (\nm@c.cl) escribió:\n\n> cita vieja');
    assert.ok(/\[\[REENVIADO\]\]\nEstá cerrado, ¿dónde despachamos\?/.test(t), t); assert.ok(!/http|access_token|cita vieja|Subject|larga/.test(t), t); assert.ok(/^a\n\[\[REENVIADO\]\]\nhola$/.test(S.limpiar_('a\n---------- Forwarded message ---------\nDe: x\n\nhola')));
});
p('script: la bandeja nace apagada y las claves solo se ponen si son seguras', () => {
    assert.strictEqual(S.bandejaActiva_(), false); assert.ok(/newer_than:30d/.test(S.CONSULTA_BANDEJA));
    const c = B.codigoConClaves('clave_principal_123', 'a'.repeat(48)); assert.ok(c.includes('const TOKEN = "clave_principal_123"') && c.includes(`const TOKEN_BANDEJA = "${'a'.repeat(48)}"`)); assert.doesNotThrow(() => new Function(c));
    /* v21.367: una clave con símbolos antes se omitía sin avisar y el script quedaba con la de fábrica */
    ["mi clave ñ 2026!", "x';borrar();//", 'a"b\\c$&${x}`d'].forEach(k => { const z = B.codigoConClaves(k, ''); assert.strictEqual(new Function(z + ';return TOKEN;')(), k); });
    assert.ok(B.codigoConClaves('corta', '').includes('CAMBIA-ESTE-TOKEN')); assert.ok(B.codigoConClaves('con\nsalto de linea', '').includes('CAMBIA-ESTE-TOKEN'));
    assert.ok(/p\.accion === 'bandeja'[^\n]*\n\s*if \(!bandejaActiva_\(\) \|\| p\.token !== TOKEN_BANDEJA\)/.test(B.SCRIPT_BITACORA)); assert.ok(!/\.reply\(|moveToTrash|markRead|createDraft|addLabel/.test(B.SCRIPT_BITACORA)); assert.strictEqual((B.SCRIPT_BITACORA.match(/sendEmail/g) || []).length, 1); assert.deepStrictEqual(/const CORREO_AVISOS = '([^']*)'/.exec(B.SCRIPT_BITACORA)[1].split(',').filter(x => !/^(matias\.bustos|compras\.sar|mariel\.quintanilla)@cormumel\.cl$/.test(x)), []);
});
const N = require('../novedades-oc.js');
p('tablero de la orden: principal, pregunta sin respuesta y orden completa sin alarmas viejas', () => {
    const e = (id, f, dir, t) => ({ id, fecha: f, dir, de: 'V <v@p.cl>', asunto: 'Re: OC', resumen: t, hilo: 'h' + id }), ev = [e('1', '2026-12-10T12:00:00Z', 'RECIBIDO', 'Informamos un atraso en la entrega por quiebre de importación.'), e('2', '2026-12-18T12:00:00Z', 'ENVIADO', '¿Nos pueden confirmar la fecha de entrega?')];
    const r = N.resumen(ev, false, '2026-12-22T12:00:00Z'); assert.ok(r.principal && r.principal.nivel === 'alto'); assert.strictEqual(r.pregunta.dias, 4); const c = N.resumen(ev, true); assert.deepStrictEqual([c.principal, c.pregunta, c.total], [null, null, 2]);
});
p('historia de la orden: correos y registros en una línea, del más nuevo al más antiguo, con la frase útil', () => {
    const e = (id, f, dir, t, x) => ({ id, fecha: f, dir, de: 'Ana <a@p.cl>', para: 'Beto <b@p.cl>, C <c@c.cl>', asunto: 'Re: OC', resumen: t, hilo: 'h' + id, ...x });
    const h = N.historia([e('1', '2026-12-01T12:00:00Z', 'ENVIADO', 'Estimados: Buenas tardes, adjunto orden de compra generada hoy.'), e('2', '2026-12-22T12:00:00Z', 'RECIBIDO', 'Esta consulta es para Uds.\n\nTenemos al chofer en la dirección y nos informa que está cerrado, ¿dónde podemos despachar?')], [{ id: 'k', tipo: 'RECEPCION', titulo: 'Recepción', texto: 'Llegaron 10', autor: 'M', fecha: '2026-12-10T12:00:00Z' }, { id: 'z', tipo: 'NOTA', fecha: '' }]);
    assert.deepStrictEqual(h.map(x => x.id), ['2', 'k', '1']); assert.strictEqual(h[0].titulo, 'No pudieron entregar'); assert.strictEqual(h[0].nivel, 'alto'); assert.strictEqual(h[2].quien, 'Para Beto'); assert.strictEqual(h[2].frase, 'Adjunto orden de compra generada hoy.');
});
p('script v6: un reenvío guarda el correo original y los guardados antes se releen una sola vez', () => {
    const largo = 'Estimado centro, esta consulta es para Uds. ' + 'relleno '.repeat(120), t = S.limpiar_(largo + '\n\n---------- Forwarded message ---------\nDe: P <p@p.cl>\nSubject: Re\n\nTenemos al chofer y está cerrado, ¿dónde despachamos?');
    assert.ok(/está cerrado, ¿dónde despachamos\?/.test(t), t); assert.ok(t.length <= 905); assert.ok(/porReleer\[id\]\.forEach/.test(B.SCRIPT_BITACORA));
});
p('encuentra el correo con que se envió la recepción conforme, aunque se escriba a mano en Gmail', () => {
    const e = (f, dir, asunto, adjuntos) => ({ id: f, fecha: f, dir, asunto, adjuntos: adjuntos || [], hilo: 'h' + f }), C = (...l) => N.conformeEnviada(l), A = ['x.pdf'];
    assert.strictEqual(C(e('2026-12-21T18:02:00Z', 'ENVIADO', 'RECEPCION CONFORME 1298355-901-AG26', A)).fecha, '2026-12-21'); assert.ok(C(e('2026-12-21T18:02:00Z', 'ENVIADO', 'RC1298355-901-AG26_02', A)));
    assert.strictEqual(C(e('2026-12-21T18:02:00Z', 'RECIBIDO', 'RECEPCION CONFORME 1298355-901-AG26')), null); assert.strictEqual(C(e('2026-12-21T18:02:00Z', 'ENVIADO', 'Re: Recepción conforme 1298355-901-AG26', A)), null);
    assert.ok(C(e('2026-12-21T18:02:00Z', 'ENVIADO', 'Re: Consulta OC 901', ['x.pdf']), e('2026-12-22T18:02:00Z', 'ENVIADO', 'Re: Recepción conforme', ['RC1298355-901-AG26.pdf']))); assert.strictEqual(C(e('2026-12-21T18:02:00Z', 'ENVIADO', 'Orden de compra', A)), null); ['Falta recepción conforme 1298355-901-AG26', 'Consulta por recepción conforme pendiente'].forEach(x => assert.strictEqual(C(e('2026-12-21T18:02:00Z', 'ENVIADO', x, A)), null, x)); assert.strictEqual(C(e('2026-12-21T18:02:00Z', 'ENVIADO', 'RECEPCION CONFORME 1298355-901-AG26')), null, 'sin adjuntos no es el acta');
});
globalThis.window = globalThis; if (!globalThis.document) globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null }; const SH = require('../seguimiento-oc.js').sumarHabiles;
p('fechas de entrega que dice un correo: días hábiles con feriado, fecha escrita, día de la semana; nunca una pasada', () => {
    const F = (t, f) => L.fechaAnunciada(t, f || '2026-12-01T14:58:00Z', SH);
    assert.strictEqual(F('son productos de fabricación y los mismos, tardan 15 días hábiles, favor confirmar si pueden esperar.'), '2026-12-23', 'cuenta el feriado del 8');
    assert.strictEqual(F('la compra estaría siendo entregada el 22 de diciembre, se podría aceptar en esa fecha.'), '2026-12-22'); assert.strictEqual(F('Nueva fecha de entrega 05/01'), '2027-01-05'); assert.strictEqual(F('El despacho llega el jueves.'), '2026-12-03'); assert.strictEqual(F('Despachamos en 10-12 días hábiles'), SH('2026-12-01', 12)); assert.strictEqual(F('El despacho demora 10-12 días hábiles'), SH('2026-12-01', 12));
    ['adjunto la guía de los productos entregados el lunes 30 de noviembre', 'El plazo de entrega es de 2 días hábiles', 'Factura con pago a 30 días', 'Muchas gracias por su ayuda', 'Consulta por la entrega de la OC 1298355-901-AG26', 'El pedido fue despachado el lunes', 'Garantía de 30 días desde la entrega', 'El despacho llega el 30 de febrero'].forEach(x => assert.strictEqual(F(x), '', x));
});
p('prórroga: se pide, se acepta o se rechaza, con sus respaldos (caso real sin nombres)', () => {
    const e = (id, f, de, texto, x) => ({ id, fecha: f, dir: 'RECIBIDO', de, texto, hilo: 'h1', ...x }), pide = e('1', '2026-12-01T15:19:00Z', 'Marta <m@cormumel.cl>', 'Estimada:\n\n¿Se podría esperar el despacho?\n[[REENVIADO]]\nEstimada\n\nEl set son productos de fabricación y tardan 15 días hábiles, favor confirmar si pueden esperar.');
    const si = e('2', '2026-12-01T21:32:00Z', 'Conta <c@cormumel.cl>', 'Si se consideran 15 días hábiles la compra estaría siendo entregada el 22 de diciembre, se podría aceptar en esa fecha.'), no = e('3', '2026-12-02T12:00:00Z', 'Conta <c@cormumel.cl>', 'No podemos esperar, se necesita con urgencia.');
    let r = L.prorrogaDe([si, pide], SH); assert.deepStrictEqual([r.aceptada.fecha, r.aceptada.otra], ['2026-12-22', '2026-12-23']); assert.ok(/tardan 15/.test(r.aceptada.pedido.frase)); assert.ok(/se podría aceptar/.test(r.aceptada.respuesta.frase)); assert.strictEqual(r.pendiente, null);
    r = L.prorrogaDe([pide], SH); assert.strictEqual(r.aceptada, null); assert.deepStrictEqual([r.pendiente.fecha, r.pendiente.rechazada], ['2026-12-23', false]);
    r = L.prorrogaDe([pide, no], SH); assert.strictEqual(r.aceptada, null); assert.strictEqual(r.pendiente.rechazada, true);
    const R = (t, x) => L.prorrogaDe([pide, e('9', '2026-12-02T12:00:00Z', 'Conta <c@cormumel.cl>', t, x)], SH);
    ['No estamos de acuerdo con la nueva fecha de entrega.', 'Tampoco se acepta la fecha propuesta.', 'No fue autorizada la extensión de plazo.', 'Se rechaza la prórroga solicitada.'].forEach(t => { const x = R(t); assert.strictEqual(x.aceptada, null, t); assert.strictEqual(x.pendiente.rechazada, true, t); });
    ['No hay problema con la factura.', 'Se podría aceptar siempre que lo autorice Dirección.', 'De acuerdo, gracias.', '¿Se puede aceptar esa fecha?'].forEach(t => { const x = R(t); assert.strictEqual(x.aceptada, null, t); assert.strictEqual(x.pendiente.rechazada, false, t); });
    ['No hay problema, podemos esperar el despacho.', 'Se autoriza el nuevo plazo de entrega.', 'La prórroga fue aprobada.'].forEach(t => assert.ok(R(t).aceptada, t));
    assert.strictEqual(R('Se autoriza el nuevo plazo de entrega.', { hilo: 'otro' }).aceptada, null, 'otra conversación no responde esta');
    assert.strictEqual(L.prorrogaDe([pide, si, e('5', '2026-12-03T12:00:00Z', 'Conta <c@cormumel.cl>', 'Finalmente no se acepta la nueva fecha.')], SH).aceptada, null, 'manda la última respuesta');
    /* un segundo pedido sin respuesta no borra lo ya aceptado */
    r = L.prorrogaDe([pide, si, e('4', '2026-12-21T12:00:00Z', 'Prov <v@p.cl>', 'Lamentamos el atraso, el despacho llega el 29 de diciembre.')], SH); assert.strictEqual(r.aceptada.fecha, '2026-12-22'); assert.strictEqual(r.pendiente.fecha, '2026-12-29');
});
p('script: la cita de Outlook no pasa por respuesta nuestra; en un reenvío sí se separa', () => {
    const t = 'Estimados, lo revisamos.\n\nDe: Proveedor <v@p.cl>\nEnviado: martes, 1 de diciembre de 2026 10:00\nPara: Compras\nAsunto: OC\n\nSe acepta el nuevo plazo de entrega';
    assert.strictEqual(S.limpiar_(t, false), 'Estimados, lo revisamos.'); assert.ok(/\[\[REENVIADO\]\]\nSe acepta el nuevo plazo/.test(S.limpiar_(t, true)));
});
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
