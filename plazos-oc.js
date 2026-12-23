/* ==========================================================================
   PLAZOS Y MULTAS DE LAS ÓRDENES (v21.361, DECISIONES 4.392)
   - Avisa: por aceptar, por vencer, fuera de plazo y multas detenidas (campana e Inicio).
   - En la ficha de la orden guía el proceso según la Circular N° 01/2026 de Compras, punto IX (compra ágil, convenio marco y trato directo):
     verificar cláusula → notificar → descargos (5 días hábiles) → informe técnico → resolución → pago.
   - El monto es siempre una ESTIMACIÓN que revisa una persona. Nada se envía solo: los textos se copian. Lo que falta sale «[completar]».
   Datos: Seguimiento_OC.multaProceso { notificada, descargos: 'sin'|'con', informe, resolucion, resultado: 'aplica'|'desestima', pago } (fechas ISO) y
   Seguimiento_OC.multaCalculo { netos: {recId: n}, base: 'entrega'|'orden', regla, parcial, utm }. Sin colecciones ni reglas nuevas.
   ========================================================================== */
(function (window, document) {
    'use strict';
    const S = () => window.SAR_SeguimientoOC;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const f = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const peso = (n) => '$' + Math.round(num(n)).toLocaleString('es-CL');
    const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
    const dh = (n, r) => pl(n, r && r.habiles === false ? 'día corrido' : 'día hábil', r && r.habiles === false ? 'días corridos' : 'días hábiles');
    const corridos = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
    const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const IVA = 0.19, DESCARGOS = 5, PAGO = 10;

    // ---------------- cálculo (puro) ----------------
    const reglaDe = (oc) => { const r = (oc.multaCalculo && oc.multaCalculo.regla) || (oc.datos && oc.datos.multaRegla) || null; return r && num(r.pct) > 0 ? r : null; };
    /** Fecha límite de entrega: solo con aceptación o fecha límite registrada. Sin eso no hay plazo que exigir. */
    const limiteDe = (oc) => oc.fechaLimite || (oc.aceptada && num(oc.plazoDiasHabiles) ? S().sumarHabiles(oc.aceptada, num(oc.plazoDiasHabiles)) : '');
    const netoOrden = (oc) => num(oc.datos && oc.datos.totalNeto) || (oc.lineas || []).reduce((t, l) => t + num(l.valorNeto) * Object.values(l.dist || {}).reduce((a, x) => a + num(x), 0), 0);
    /** Entregas recibidas con sus días hábiles de atraso: desde el día siguiente al vencimiento hasta el de recepción, ambos incluidos. */
    function entregasDe(oc) {
        const lim = limiteDe(oc), netos = (oc.multaCalculo && oc.multaCalculo.netos) || {}, rs = (oc.recepciones || []).filter(r => r && !r.anulada && r.fecha), corr = (reglaDe(oc) || {}).habiles === false;
        return rs.map(r => ({ id: r.recId, guia: r.guia || '', fecha: r.fecha, dias: lim && r.fecha > lim ? (corr ? corridos(lim, r.fecha) : S().habilesEntre(lim, r.fecha)) : 0,
            neto: netos[r.recId] != null ? num(netos[r.recId]) : (rs.length === 1 && S().estadoPlazo(oc).codigo === 'COMPLETA' ? netoOrden(oc) : null) }));
    }
    /** Multa estimada. base 'entrega': % por día sobre el neto de cada entrega. base 'orden': sobre el neto de la orden, con los días de la última entrega. */
    function calcular({ entregas, regla, base, netoTotal, parcial }) {
        const pct = num(regla && regla.pct) / 100, dd = (d) => num(regla && regla.topeDias) ? Math.min(d, num(regla.topeDias)) : d;
        const filas = (entregas || []).map(e => ({ ...e, multa: base === 'orden' ? null : (e.neto == null && e.dias > 0 ? null : Math.round(num(e.neto) * pct * dd(e.dias))) }));
        const falta = base !== 'orden' && filas.some(x => x.dias > 0 && x.multa == null);
        const atraso = base === 'orden' ? Math.round(num(netoTotal) * pct * dd(Math.max(0, ...filas.map(x => x.dias)))) : filas.reduce((t, x) => t + num(x.multa), 0);
        const porParcial = parcial && num(regla && regla.parcialPct) && filas.length > 1 ? Math.round(num(netoTotal) * num(regla.parcialPct) / 100) : 0;
        const conIva = /i\.?\s?v\.?\s?a/i.test((regla && regla.texto) || ''), tope = num(regla && regla.topePct) && num(netoTotal) ? Math.round(num(netoTotal) * (conIva ? 1 + IVA : 1) * num(regla.topePct) / 100) : null;
        const bruta = atraso + porParcial, total = tope != null ? Math.min(bruta, tope) : bruta;
        return { filas, atraso, porParcial, tope, total, topada: tope != null && bruta > tope, falta };
    }
    /** En qué va la multa y qué toca ahora. */
    function estadoMulta(oc, hoy) {
        hoy = hoy || hoyISO(); const lim = limiteDe(oc), p = oc.multaProceso || {}, r = reglaDe(oc) || {}, est = (oc.multa && oc.multa.estado) || 'por_evaluar';
        if (est === 'no_se_cursa' || p.pago || (p.resolucion && p.resultado === 'desestima')) return { paso: 'CERRADA', texto: est === 'no_se_cursa' ? 'Se decidió no cursar multa.' : p.pago ? `Multa pagada el ${f(p.pago)}.` : 'La resolución desestimó la multa.' };
        if (p.resolucion) { const v = S().sumarHabiles(p.resolucion, num(r.pagoDias) || PAGO); return { paso: 'PAGO', vence: v, texto: hoy > v ? `Venció el ${f(v)} el plazo para pagar la multa: pide a Finanzas descontarla.` : `El proveedor tiene hasta el ${f(v)} para pagar.` }; }
        if (p.informe) return { paso: 'RESOLUCION', texto: `Informe enviado el ${f(p.informe)}: esperando la resolución de Secretaría General.` };
        if (p.notificada) {
            const v = S().sumarHabiles(p.notificada, num(r.descargosDias) || DESCARGOS);
            if (!p.descargos && hoy <= v) return { paso: 'DESCARGOS', vence: v, texto: `Notificada el ${f(p.notificada)}: el proveedor puede presentar descargos hasta el ${f(v)}.` };
            return { paso: 'INFORME', vence: v, texto: p.descargos === 'con' ? 'Hay descargos: falta el informe técnico que los responda.' : `El plazo de descargos venció el ${f(v)}: falta enviar el informe técnico.` };
        }
        if (est === 'cursada') return { paso: 'CERRADA', texto: 'Multa registrada como cursada.' };   /* decisiones anteriores a esta guía */
        if (!lim) return { paso: 'SIN_PLAZO', texto: 'Falta la fecha de aceptación: sin ella no se puede saber si hubo atraso.' };
        const e = entregasDe(oc).filter(x => x.dias > 0), pend = S().estadoPlazo(oc, hoy).codigo === 'ATRASADA', max = Math.max(0, ...e.map(x => x.dias), pend ? S().habilesEntre(lim, hoy) : 0);
        if (!max) return { paso: 'SIN_ATRASO', texto: `Sin atraso. El plazo ${hoy > lim ? 'venció' : 'vence'} el ${f(lim)}.` };
        return { paso: 'NOTIFICAR', dias: max, texto: `${pl(max, 'día hábil', 'días hábiles')} de atraso: falta notificar la multa al proveedor.` };
    }
    /** Cuándo debería llegar si aún no se sabe la fecha de aceptación: se cuenta desde el último día que tenía para aceptar, que es lo más favorable al proveedor. */
    const estimadaDe = (oc) => { const d = oc.aceptarLimite || oc.emitida || '', n = num(oc.plazoDiasHabiles); return d && n ? S().sumarHabiles(d, n) : ''; };
    /** Puro. Las fechas que debe cumplir la orden, en el orden en que ocurren: { t, fecha | monto, nota, tono }. Solo lo que se sabe o se puede calcular, y dice de dónde sale (4.408). */
    function fechasClave(oc, hoy) {
        hoy = hoy || hoyISO(); const out = [], pz = S().estadoPlazo(oc, hoy), lim = limiteDe(oc), ent = entregasDe(oc), llego = ent.map(x => x.fecha).sort().pop() || '', pend = S().totalesPorCentro(oc).some(x => num(x.pendiente) > 0), n = num(oc.plazoDiasHabiles), hab = (x) => pl(x, 'día hábil', 'días hábiles');
        if (oc.historica) return out;
        if (oc.aceptada) out.push({ t: 'Aceptó la orden', fecha: oc.aceptada, nota: oc.aceptadaCorreo ? 'Según el correo del proveedor' : '' });
        else if (oc.aceptarLimite) out.push({ t: hoy > oc.aceptarLimite || llego ? 'Debía aceptar hasta' : 'Debe aceptar hasta', fecha: oc.aceptarLimite, nota: hoy > oc.aceptarLimite || llego ? 'Falta registrar cuándo aceptó' : '' });
        const orig = oc.prorroga ? oc.prorroga.original || '' : lim, est = !orig ? estimadaDe(oc) : '';
        if (orig || est) out.push({ t: est ? 'Entrega estimada' : oc.prorroga ? 'Plazo original' : 'Plazo de entrega', fecha: orig || est, nota: est ? `${hab(n)} desde el último día para aceptar` : n ? `${hab(n)} desde que aceptó` : '', tono: !oc.prorroga && orig && (pend ? hoy > orig : llego > orig) ? 'mal' : '' });
        if (oc.prorroga) out.push({ t: oc.prorroga.porConfirmar ? 'Nuevo plazo, según correos' : 'Nuevo plazo aceptado', fecha: oc.prorroga.fecha, nota: oc.prorroga.otra ? `Contando los días hábiles sería el ${f(oc.prorroga.otra)}` : oc.prorroga.porConfirmar ? 'Falta confirmarlo' : '', tono: (pend ? hoy > oc.prorroga.fecha : llego > oc.prorroga.fecha) ? 'mal' : '' });
        const q = oc.prorrogaPedida; if (q && pend) out.push(q.fecha > (lim || est || '') ? { t: 'Piden plazo hasta', fecha: q.fecha, nota: q.rechazada ? 'Se respondió que no' : 'Falta responder', tono: 'ojo' } : { t: 'Avisaron que llega', fecha: q.fecha, nota: 'Según el correo del proveedor' });
        const tope = lim || est;
        if (llego) { const d = tope && llego > tope ? S().habilesEntre(tope, llego) : 0; out.push({ t: pend ? 'Llegó una parte' : 'Llegó', fecha: llego, nota: !tope ? '' : d ? `${hab(d)} después${lim ? '' : ' de lo estimado'}` : 'A tiempo' }); }
        const r = reglaDe(oc), mc = oc.multaCalculo || {}, ab = !oc.cerrada && !['CERRADA'].includes(estadoMulta(oc, hoy).paso);
        if (r && lim && ab) {
            const atr = pz.codigo === 'ATRASADA' ? S().habilesEntre(lim, hoy) : 0, netoPend = S().totalesPorCentro(oc).reduce((t, x) => t + num(x.netoPend), 0), filas = ent.concat(atr && netoPend ? [{ id: '_pend', dias: atr, neto: netoPend }] : []);
            const c = calcular({ entregas: filas, regla: r, base: mc.base || 'entrega', netoTotal: netoOrden(oc), parcial: mc.parcial });
            if (filas.some(x => x.dias > 0) && !c.falta && c.total > 0) out.push({ t: atr ? 'Multa si llegara hoy' : 'Multa estimada', monto: c.total, nota: `${num(r.pct).toLocaleString('es-CL')}% por día${c.topada ? ', con el tope aplicado' : ''}`, tono: 'mal' });
            else if (!filas.some(x => x.dias > 0)) out.push({ t: 'Multa por atraso', texto: `${num(r.pct).toLocaleString('es-CL')}% por día`, nota: num(r.topePct) ? `Tope ${num(r.topePct).toLocaleString('es-CL')}%` : '' });
        }
        return out;
    }
    /** Puro. Resultado de la orden en una frase, antes y después de recibir: ¿va o llegó a tiempo?, ¿hay multa que ver? nivel: bien | ojo | mal | info.
        Nunca afirma un plazo que no se conoce: sin aceptación registrada lo dice y, como referencia, cuenta desde el último día que tenía para aceptar. */
    function veredicto(oc, hoy) {
        hoy = hoy || hoyISO(); const p = S().estadoPlazo(oc, hoy), m = estadoMulta(oc, hoy), lim = limiteDe(oc), ent = entregasDe(oc), dias = (n) => pl(n, 'día hábil', 'días hábiles');
        const completa = p.codigo === 'COMPLETA' || (p.codigo === 'CERRADA' && ent.length > 0 && !S().totalesPorCentro(oc).some(x => num(x.pendiente) > 0)), ult = ent.map(x => x.fecha).sort().pop() || '', regla = reglaDe(oc), mc = oc.multaCalculo || {}, base = { limite: lim, dias: 0, monto: null };
        const abiertas = (S().discrepancias ? S().discrepancias(oc, hoy) : []).filter(d => d.nivel === 'alto' && !['atraso', 'aceptacion'].includes(d.tipo)).length, inc = abiertas ? ` Hay ${pl(abiertas, 'diferencia', 'diferencias')} por revisar.` : '';
        const falta = S().totalesPorCentro(oc).reduce((t, x) => t + num(x.pendiente), 0), rcs = Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length ? oc.recepcionesConformes : [oc.recepcionConforme].filter(Boolean), conforme = rcs.length > 0 && !rcs[rcs.length - 1].parcial;
        const multa = () => { if (!regla) return { t: 'Multa por revisar: falta la cláusula del TDR.', monto: null }; const c = calcular({ entregas: ent, regla, base: mc.base || 'entrega', netoTotal: netoOrden(oc), parcial: mc.parcial }); return c.falta || !ent.length ? { t: 'Multa por calcular.', monto: null } : { t: `Multa estimada: ${peso(c.total)}.`, monto: c.total }; };
        if (oc.historica) return { ...base, nivel: 'info', titulo: 'Orden histórica', texto: 'Se cargó para tener el registro. No se evalúa su plazo.' };
        if (['DESCARGOS', 'INFORME', 'RESOLUCION', 'PAGO'].includes(m.paso)) return { ...base, nivel: m.vence && hoy > m.vence ? 'mal' : 'ojo', titulo: 'Multa en trámite', texto: m.texto };
        if (m.paso === 'CERRADA') return { ...base, nivel: abiertas ? 'ojo' : 'bien', titulo: (oc.multa && oc.multa.estado) === 'no_se_cursa' || (oc.multaProceso || {}).resultado === 'desestima' ? 'Sin multa' : 'Multa resuelta', texto: `${m.texto}${oc.multa && num(oc.multa.monto) ? ` Monto: ${peso(oc.multa.monto)}.` : ''}${inc}` };
        if (p.codigo === 'ACEPT_VENCIDA') return { ...base, limite: p.limite, nivel: 'mal', titulo: 'No ha aceptado la orden', texto: `Tenía hasta el ${f(p.limite)}. Reclama al proveedor; si ya aceptó, registra la fecha.` };
        if (p.codigo === 'POR_ACEPTAR') return { ...base, limite: p.limite, nivel: 'info', titulo: 'Esperando que acepte', texto: p.limite ? `Tiene hasta el ${f(p.limite)}. Desde ahí corren ${dias(num(oc.plazoDiasHabiles) || 5)} para entregar.` : 'El plazo de entrega corre desde que acepta.' };
        const nuevo = oc.prorroga ? ', el nuevo plazo aceptado' : '', piden = oc.prorrogaPedida && !oc.prorrogaPedida.rechazada && oc.prorrogaPedida.fecha > (lim || '') ? ` Piden hasta el ${f(oc.prorrogaPedida.fecha)} y falta responder.` : '';
        const cerrado = oc.entregaFallida && ult && oc.entregaFallida <= ult ? oc.entregaFallida : '';   /* avisaron que no pudieron entregar: pesa antes de multar */
        if (!lim) {
            const ref = estimadaDe(oc), d = ref && ult && ult > ref ? S().habilesEntre(ref, ult) : 0;
            return { ...base, nivel: 'ojo', titulo: completa ? 'Recibida, sin saber si llegó a tiempo' : 'Plazo sin confirmar', texto: `Falta la fecha en que el proveedor aceptó.${ref && ult ? ` Si aceptó el último día posible, ${d ? `son ${dias(d)} de atraso` : 'llegó a tiempo'}.` : ''}${cerrado ? ` El ${f(cerrado)} avisaron que no pudieron entregar.` : ''}${piden}${inc}`, falta: 'aceptacion' };
        }
        const max = Math.max(0, ...ent.map(x => x.dias));
        if (completa) {
            if (max && cerrado && cerrado <= lim) return { ...base, dias: max, nivel: 'ojo', titulo: `Llegó con ${dias(max)} de atraso, pero vinieron antes`, texto: `Debía llegar el ${f(lim)}${nuevo}. El ${f(cerrado)} avisaron que no pudieron entregar: revísalo antes de notificar una multa.${inc}` };
            if (max && oc.aceptadaCorreo && !oc.prorroga) return { ...base, dias: max, nivel: 'ojo', titulo: `Habría llegado con ${dias(max)} de atraso`, texto: `Un correo dice que aceptó el ${f(oc.aceptada)}, así que debía llegar el ${f(lim)}. Confirma esa fecha antes de notificar una multa.${inc}`, falta: 'aceptacion' };
            if (max) { const x = multa(); return { ...base, dias: max, monto: x.monto, nivel: 'mal', titulo: `Llegó con ${dias(max)} de atraso`, texto: `Debía llegar el ${f(lim)}${nuevo}. ${x.t} Falta notificar al proveedor.${inc}` }; }
            return { ...base, nivel: abiertas ? 'ojo' : 'bien', titulo: conforme && !abiertas ? 'Todo en orden' : 'Llegó a tiempo', texto: `Vencía el ${f(lim)}${nuevo}${ult ? ` y se completó el ${f(ult)}` : ''}. No corresponde multa por atraso.${conforme ? '' : ' Falta la recepción conforme.'}${inc}` };
        }
        if (p.codigo === 'CERRADA') return { ...base, dias: max, nivel: 'ojo', titulo: 'Cerrada con productos sin recibir', texto: `${falta === 1 ? 'Quedó 1 unidad' : `Quedaron ${falta.toLocaleString('es-CL')} unidades`} sin llegar.${max ? ` Lo recibido llegó con ${dias(max)} de atraso.` : ''}${inc}` };
        const parte = ent.length ? ' Ya llegó una parte.' : '';
        if (hoy > lim) { const d = S().habilesEntre(lim, hoy); return { ...base, dias: d, nivel: 'mal', titulo: `Atrasada ${dias(d)}`, texto: `Debía llegar el ${f(lim)}${nuevo}.${parte}${piden || (oc.aceptadaCorreo && !oc.prorroga ? ` La aceptación (${f(oc.aceptada)}) sale de un correo: confírmala antes de notificar.` : ' Puede corresponder multa: notifica al proveedor.')}${inc}` }; }
        const r = S().habilesEntre(hoy, lim);
        return { ...base, nivel: r <= 1 || max || abiertas ? 'ojo' : 'bien', titulo: r === 0 ? 'Vence hoy' : 'Dentro de plazo', texto: `${r === 0 ? 'Debe llegar hoy.' : `Debe llegar hasta el ${f(lim)}${nuevo}: ${r === 1 ? 'queda' : 'quedan'} ${dias(r)}.`}${parte}${piden}${inc}` };
    }
    /** Avisos de todas las órdenes, lo más urgente primero. n: 1 fuera de plazo o detenido, 2 vence hoy o mañana. */
    function avisos(ocs, hoy) {
        hoy = hoy || hoyISO(); const out = [];
        (ocs || []).forEach(oc => {
            if (!oc || oc.historica) return; const p = S().estadoPlazo(oc, hoy), m = estadoMulta(oc, hoy), a = (n, texto, dias) => out.push({ id: oc.id, numeroOC: oc.numeroOC || '', proveedor: oc.proveedor || '', n, texto, dias: num(dias) });
            if (oc.multaProceso && ((m.paso === 'INFORME') || (m.paso === 'PAGO' && hoy > m.vence))) a(1, m.texto, 90);
            if (oc.cerrada) return;
            if (p.codigo === 'ACEPT_VENCIDA') a(1, `No aceptó la orden (tenía hasta el ${f(p.limite)}). Reclama o cambia de proveedor.`, 60);
            else if (p.codigo === 'ATRASADA') a(1, `Fuera de plazo: ${pl(num(p.atraso), 'día hábil', 'días hábiles')} de atraso (vencía el ${f(p.limite)}).${m.paso === 'NOTIFICAR' ? ' Falta notificar la multa.' : ''}`, 30 + num(p.atraso));
            else if (p.codigo === 'COMPLETA' && m.paso === 'NOTIFICAR') a(1, `Llegó con ${pl(m.dias, 'día hábil', 'días hábiles')} de atraso: falta notificar la multa.`, 20 + m.dias);
            else if (p.codigo === 'POR_ACEPTAR' && p.limite === hoy) a(2, 'Hoy vence el plazo para que acepte la orden.', 0);
            else if (p.codigo === 'EN_PLAZO' && p.limite && num(p.restan) <= 1) a(2, num(p.restan) === 0 ? 'Hoy vence el plazo de entrega.' : `El plazo de entrega vence el ${f(p.limite)}.`, 0);
        });
        return out.sort((x, y) => x.n - y.n || y.dias - x.dias || String(x.numeroOC).localeCompare(String(y.numeroOC)));
    }

    // ---------------- textos para copiar (puro) ----------------
    const o = (v, falta) => (v == null || String(v).trim() === '' ? `[completar: ${falta}]` : String(v));
    function datosTexto(oc, hoy) {
        const mc = oc.multaCalculo || {}, regla = reglaDe(oc), ent = entregasDe(oc), neto = netoOrden(oc), c = regla ? calcular({ entregas: ent, regla, base: mc.base || 'entrega', netoTotal: neto, parcial: mc.parcial }) : null, utm = num(mc.utm);
        const base = mc.base === 'orden' ? 'el neto de la orden' : 'el neto de cada entrega';
        const lista = ent.map(e => { const x = c && c.filas.find(y => y.id === e.id); return `- ${e.guia ? 'Guía ' + e.guia : 'Entrega'}, recibida el ${f(e.fecha)}: ${e.dias ? dh(e.dias, regla) + ' de atraso' : 'sin atraso'}${e.neto != null ? `, neto ${peso(e.neto)}` : e.dias ? ', neto [completar: monto neto de la guía]' : ''}${x && x.multa ? `, multa ${peso(x.multa)}` : ''}.`; });
        const pend = S().estadoPlazo(oc, hoy).codigo === 'ATRASADA' ? `- Al ${f(hoy)} quedan productos sin entregar, con ${pl(S().habilesEntre(limiteDe(oc), hoy), 'día hábil', 'días hábiles')} de atraso.` : '';
        const monto = !c || c.falta ? '[completar: monto de la multa]' : `${peso(c.total)}${utm ? ` (${(c.total / utm).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UTM)` : ''}`;
        const calculo = c && !c.falta ? `${num(regla.pct).toLocaleString('es-CL')}% por día ${regla.habiles === false ? 'corrido' : 'hábil'} sobre ${base}: ${peso(c.atraso)}${c.porParcial ? `; entregas parciales no solicitadas (${num(regla.parcialPct).toLocaleString('es-CL')}%): ${peso(c.porParcial)}` : ''}${c.topada ? `; se aplica el tope de ${num(regla.topePct)}% (${peso(c.tope)})` : ''}.` : '[completar: cálculo según la cláusula]';
        return { lista: lista.concat(pend).filter(Boolean).join('\n') || '[completar: hechos y fechas de entrega]', monto, calculo, clausula: o((regla && regla.texto) || (oc.datos && oc.datos.clausulaMultas), 'copia textual de la cláusula de multas del TDR'), neto, dd: num(regla && regla.descargosDias) || DESCARGOS };
    }
    function textoNotificacion(oc, hoy) {
        hoy = hoy || hoyISO(); const d = datosTexto(oc, hoy), lim = limiteDe(oc);
        return { asunto: `Notificación de Multa — OC N° ${o(oc.numeroOC, 'N° de orden')} — ${o(oc.proveedor, 'proveedor')}`,
            cuerpo: `Estimado proveedor:\n\nJunto con saludar, la Corporación Municipal de Melipilla, a través del centro SAR, notifica el incumplimiento de la Orden de Compra N° ${o(oc.numeroOC, 'N° de orden')}, por un monto neto de ${d.neto ? peso(d.neto) : '[completar: monto neto]'}, aceptada por su empresa el ${o(f(oc.aceptada), 'fecha de aceptación')}.\n\n1. Obligación incumplida\nEl plazo de entrega era de ${o(oc.plazoDiasHabiles, 'plazo')} días hábiles desde la aceptación, por lo que vencía el ${o(f(oc.prorroga && oc.prorroga.original ? oc.prorroga.original : lim), 'fecha de vencimiento')}.${oc.prorroga ? ` A solicitud de su empresa se aceptó un nuevo plazo hasta el ${f(oc.prorroga.fecha)}.` : ''}\n\n2. Hechos constatados\n${d.lista}\n\n3. Cláusula aplicable\n«${d.clausula}»\n\n4. Multa estimada\n${d.monto}\nCálculo: ${d.calculo}\n\n5. Descargos\nTiene ${d.dd} días hábiles desde la recepción de este correo para presentar sus descargos, respondiendo a este mismo correo y adjuntando los antecedentes que estime necesarios. Vencido el plazo, con o sin descargos, la Corporación resolverá mediante resolución fundada.\n\nSaludos cordiales,\n${o(oc.datos && oc.datos.contraparte, 'nombre y cargo de la contraparte técnica')}` };
    }
    function textoInforme(oc, hoy) {
        hoy = hoy || hoyISO(); const d = datosTexto(oc, hoy), p = oc.multaProceso || {};
        const desc = p.descargos === 'con' ? '[completar: resumen de los descargos y su evaluación]' : p.descargos === 'sin' ? 'El proveedor no presentó descargos dentro del plazo.' : '[completar: si hubo o no descargos]';
        return `INFORME TÉCNICO DE MULTA\nOrden de Compra N° ${o(oc.numeroOC, 'N° de orden')}\nFecha del informe: ${f(hoy)}\n\n1. Antecedentes de la orden\nProveedor: ${o(oc.proveedor, 'proveedor')}, RUT ${o(oc.rutProveedor, 'RUT')}\nObjeto: ${o(oc.descripcion, 'objeto de la compra')}\nMonto neto: ${d.neto ? peso(d.neto) : '[completar: monto neto]'}\nFecha de aceptación: ${o(f(oc.aceptada), 'fecha de aceptación')}\nPlazo comprometido: ${o(oc.plazoDiasHabiles, 'plazo')} días hábiles, con vencimiento el ${o(f(oc.prorroga && oc.prorroga.original ? oc.prorroga.original : limiteDe(oc)), 'fecha de vencimiento')}${oc.prorroga ? `\nNuevo plazo aceptado: ${f(oc.prorroga.fecha)}${oc.prorroga.motivo ? ` (${oc.prorroga.motivo})` : ''}` : ''}\n\n2. Incumplimiento constatado\n${d.lista}\nLos días se cuentan desde el día siguiente al vencimiento hasta el de recepción, ambos incluidos.\n\n3. Cláusula de multa aplicada\n«${d.clausula}»\n\n4. Notificación y descargos\n${p.notificada ? `Notificado por correo electrónico el ${f(p.notificada)}.` : 'Aún no se ha notificado al proveedor.'} ${p.notificada ? desc : ''}\n\n5. Cálculo de la multa\n${d.calculo}\nMonto propuesto: ${d.monto}\n\n6. Solicitud\nSe solicita al Secretario General dictar el acto administrativo que resuelva la aplicación de la multa.\n\n7. Firma\n${o(oc.datos && oc.datos.contraparte, 'nombre completo')}, contraparte técnica\n[firma y timbre]`;
    }

    const api = { calcular, entregasDe, estadoMulta, veredicto, fechasClave, estimadaDe, avisos, limiteDe, netoOrden, reglaDe, textoNotificacion, textoInforme };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    window.SAR_PlazosOC = api;
    if (!document || !document.createElement) return;

    // ---------------- ficha de la orden ----------------
    const PASOS = [['NOTIFICAR', 'Notificar al proveedor'], ['DESCARGOS', 'Esperar descargos'], ['INFORME', 'Enviar el informe técnico'], ['RESOLUCION', 'Resolución de Secretaría General'], ['PAGO', 'Pago o descuento']];
    /** ctx: { admin, registrar(cambios, texto) → Promise, toast } */
    api.montar = function (host, oc, ctx) {
        if (!host) return; const hoy = hoyISO(), m = estadoMulta(oc, hoy), hay = !['SIN_ATRASO', 'SIN_PLAZO', 'CERRADA'].includes(m.paso);
        if (!hay && m.paso !== 'CERRADA') { host.innerHTML = ''; return; }   /* el resultado (sin plazo, sin atraso) ya lo dice la cabecera de la ficha: veredicto() */
        const mc = oc.multaCalculo || {}, regla = reglaDe(oc) || {}, ent = entregasDe(oc), neto = netoOrden(oc), c = calcular({ entregas: ent, regla, base: mc.base || 'entrega', netoTotal: neto, parcial: mc.parcial }), i = PASOS.findIndex(x => x[0] === m.paso), p = oc.multaProceso || {}, dis = ctx.admin ? '' : ' disabled';
        const fechas = { NOTIFICAR: p.notificada, DESCARGOS: p.descargos ? (p.descargos === 'con' ? 'con descargos' : 'sin descargos') : '', INFORME: p.informe, RESOLUCION: p.resolucion, PAGO: p.pago };
        const campo = (id, et, v, paso) => `<label>${esc(et)}<input type="number" id="${esc(id)}" min="0" step="${esc(paso || 'any')}" value="${esc(v == null || v === 0 ? '' : v)}"${esc(dis)}></label>`;
        host.innerHTML = `<details class="erp-card soc-det plz" id="soc-plazos"${api._abierto === oc.id ? ' open' : ''}><summary><h3>Atraso y multa</h3><span class="plz-est plz-est--${hay ? 'alto' : 'ok'}">${esc(m.texto)}</span></summary>
            ${m.paso === 'CERRADA' ? '' : `<ol class="plz-pasos">${PASOS.map((x, k) => `<li class="${esc(k < i ? 'hecho' : k === i ? 'ahora' : '')}"${k === i ? ' aria-current="step"' : ''}><b>${esc(x[1])}</b><small>${esc(/^\d{4}-/.test(fechas[x[0]] || '') ? f(fechas[x[0]]) : fechas[x[0]] || '')}</small></li>`).join('')}</ol>
            <div class="plz-cols"><div>
                <h4>Entregas</h4>
                ${ent.length ? `<div class="soc-tabla"><table><thead><tr><th>Guía</th><th>Recibida</th><th>Atraso</th><th>Neto de la entrega</th><th>Multa</th></tr></thead><tbody>${c.filas.map(e => `<tr><td>${esc(e.guia || e.id)}</td><td>${esc(f(e.fecha))}</td><td>${e.dias ? esc(dh(e.dias, regla)) : 'Sin atraso'}</td><td><input type="number" min="0" data-neto="${esc(e.id)}" value="${esc(e.neto == null ? '' : e.neto)}" aria-label="Neto de la entrega ${esc(e.guia || e.id)}"${esc(dis)}></td><td><b>${e.multa == null ? '—' : esc(peso(e.multa))}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="cierre-hint">Todavía no se recibe nada de esta orden.</p>'}
                <h4>Regla del TDR</h4>
                <div class="plz-regla">${/* guardian-ok: campo() escapa con esc() */ campo('plz-pct', '% por día', regla.pct)}${/* guardian-ok: campo() escapa con esc() */ campo('plz-tope', 'Tope en %', regla.topePct)}${/* guardian-ok: campo() escapa con esc() */ campo('plz-topd', 'Tope en días', regla.topeDias, 1)}${/* guardian-ok: campo() escapa con esc() */ campo('plz-par', '% por entregas parciales', regla.parcialPct)}${/* guardian-ok: campo() escapa con esc() */ campo('plz-utm', 'Valor UTM del mes', mc.utm)}
                    <label>Se calcula sobre<select id="plz-base"${esc(dis)}><option value="entrega">Neto de cada entrega</option><option value="orden"${mc.base === 'orden' ? ' selected' : ''}>Neto de la orden</option></select></label></div>
                <label class="soc-toggle"><input type="checkbox" id="plz-parcial"${mc.parcial ? ' checked' : ''}${esc(dis)}> Hubo entregas parciales que no se pidieron</label>
                ${regla.texto ? `<blockquote class="soc-prop__cita">«${esc(regla.texto)}»</blockquote>` : '<p class="cierre-hint">Copia los datos desde el TDR. Si no tiene cláusula de multa, no corresponde cobrarla: consulta a Jurídica.</p>'}
                ${ctx.admin ? '<button type="button" class="btn btn-outline btn-sm" id="plz-guardar">Guardar cálculo</button>' : ''}
            </div><div class="plz-acc">
                <small>Multa estimada</small><strong class="plz-monto">${!num(regla.pct) || c.falta || !ent.length ? '—' : esc(peso(c.total))}</strong>
                <p class="cierre-hint">${!num(regla.pct) ? 'Falta el porcentaje del TDR.' : !ent.length ? 'Se calcula cuando llegue la mercadería.' : c.falta ? 'Falta el neto de una entrega atrasada (está en la guía).' : c.topada ? `Limitada al tope de ${esc(num(regla.topePct))}%.` : 'Revisa el cálculo antes de usarlo.'}</p>
                <button type="button" class="btn btn-outline btn-sm" id="plz-cnot"><i class="ph-bold ph-copy" aria-hidden="true"></i> Copiar notificación</button>
                <button type="button" class="btn btn-outline btn-sm" id="plz-cinf"><i class="ph-bold ph-copy" aria-hidden="true"></i> Copiar informe técnico</button>
                ${ctx.admin ? `<label>Fecha del paso<input type="date" id="plz-fecha" value="${esc(hoy)}" max="${esc(hoy)}"></label>${({
                    NOTIFICAR: '<button type="button" class="btn btn-primary btn-sm" data-paso="notificada">Ya notifiqué al proveedor</button>',
                    DESCARGOS: '<button type="button" class="btn btn-primary btn-sm" data-paso="con">Llegaron descargos</button>',
                    INFORME: `${p.descargos ? '' : '<button type="button" class="btn btn-outline btn-sm" data-paso="con">Llegaron descargos</button>'}<button type="button" class="btn btn-primary btn-sm" data-paso="informe">Ya envié el informe</button>`,
                    RESOLUCION: '<button type="button" class="btn btn-primary btn-sm" data-paso="aplica">Resolución: aplica la multa</button><button type="button" class="btn btn-outline btn-sm" data-paso="desestima">Resolución: la desestima</button>',
                    PAGO: '<button type="button" class="btn btn-primary btn-sm" data-paso="pago">Pagada o descontada</button>' })[m.paso] || ''}` : ''}
            </div></div>
            <p class="plz-nota"><i class="ph-bold ph-info" aria-hidden="true"></i> ${esc({ NOTIFICAR: 'Notifica por correo electrónico, con copia a Contabilidad y Tesorería si hay un pago pendiente. Desde ese día corren los descargos.', DESCARGOS: 'La factura con recepción conforme se paga en su plazo: el atraso se cobra con la multa, no reclamando la factura.', INFORME: 'El informe va al Secretario General, a través de la Dirección Jurídica, con guía, aceptación de la orden y correo de notificación.', RESOLUCION: 'Contra la resolución solo procede el recurso de reposición. Mientras esté pendiente, la multa no se cobra.', PAGO: 'Si no paga dentro del plazo, Finanzas la descuenta del próximo pago.' }[m.paso] || '')}</p>`}</details>`;
        if (m.paso === 'CERRADA') return;
        const q = (s) => host.querySelector(s), leer = () => {
            const netos = {}; host.querySelectorAll('[data-neto]').forEach(x => { if (x.value !== '') netos[x.dataset.neto] = num(x.value); });
            return { netos, base: q('#plz-base').value, parcial: q('#plz-parcial').checked, utm: num(q('#plz-utm').value), regla: { ...regla, pct: num(q('#plz-pct').value), topePct: num(q('#plz-tope').value), topeDias: num(q('#plz-topd').value), parcialPct: num(q('#plz-par').value) } };
        };
        const conLoEscrito = () => ({ ...oc, multaCalculo: leer() });
        const copiar = async (txt, t) => { try { await navigator.clipboard.writeText(txt); ctx.toast(t, /\[completar/.test(txt) ? 'Revisa lo que dice «[completar]» antes de enviarlo.' : 'Pégalo en el correo y revísalo antes de enviarlo.', 'success'); } catch (e) { ctx.toast('No se pudo copiar', 'El navegador no dio permiso para copiar.', 'error'); } };
        q('#plz-cnot').addEventListener('click', () => { const t = textoNotificacion(conLoEscrito(), hoy); copiar(`Asunto: ${t.asunto}\n\n${t.cuerpo}`, 'Notificación copiada'); });
        q('#plz-cinf').addEventListener('click', () => copiar(textoInforme(conLoEscrito(), hoy), 'Informe copiado'));
        const hacer = async (b, cambios, texto) => { b.disabled = true; try { await ctx.registrar(cambios, texto); } catch (e) { b.disabled = false; ctx.toast('No se guardó', (e && e.message) || String(e), 'error'); } };
        const det = host.querySelector('#soc-plazos'); if (det) det.addEventListener('toggle', () => { api._abierto = det.open ? oc.id : api._abierto === oc.id ? '' : api._abierto; });   /* parte plegado (el resumen ya dice el atraso) y sigue abierto mientras se trabaja en él */
        const g = q('#plz-guardar'); if (g) g.addEventListener('click', () => { const x = leer(), r = calcular({ entregas: entregasDe({ ...oc, multaCalculo: x }), regla: x.regla, base: x.base, netoTotal: neto, parcial: x.parcial }); hacer(g, { multaCalculo: x }, `Cálculo de multa guardado: ${r.falta ? 'falta el neto de una entrega' : peso(r.total) + ' estimados'}.`); });
        host.querySelectorAll('[data-paso]').forEach(b => b.addEventListener('click', () => {
            const d = q('#plz-fecha').value; if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > hoy) { ctx.toast('Revisa la fecha', 'Debe ser hoy o un día anterior.', 'warning'); return; }
            const k = b.dataset.paso, np = { ...p }, x = leer(), r = calcular({ entregas: entregasDe({ ...oc, multaCalculo: x }), regla: x.regla, base: x.base, netoTotal: neto, parcial: x.parcial }), monto = r.falta || !num(x.regla.pct) ? 0 : r.total;
            const T = { notificada: `Multa notificada al proveedor el ${f(d)}${monto ? `, estimada en ${peso(monto)}` : ''}.`, con: `Descargos del proveedor recibidos el ${f(d)}.`, informe: `Informe técnico de multa enviado el ${f(d)}${p.descargos ? '' : ', sin descargos del proveedor'}.`, aplica: `Resolución del ${f(d)}: se aplica la multa.`, desestima: `Resolución del ${f(d)}: se desestima la multa.`, pago: `Multa pagada o descontada el ${f(d)}.` }[k];
            if (k === 'con') np.descargos = 'con'; else if (k === 'informe') { np.informe = d; if (!np.descargos) np.descargos = 'sin'; } else if (k === 'aplica' || k === 'desestima') { np.resolucion = d; np.resultado = k; } else np[k] = d;
            const prev = k === 'aplica' || k === 'desestima' ? p.informe : k === 'pago' ? p.resolucion : k === 'notificada' ? limiteDe(oc) : p.notificada;
            if (prev && d < prev) { ctx.toast('Revisa la fecha', `No puede ser anterior al ${f(prev)}.`, 'warning'); return; }
            const cambios = { multaProceso: np, multaCalculo: x }; if (k === 'aplica') cambios.multa = { ...(oc.multa || {}), estado: 'cursada', monto, nota: T }; if (k === 'desestima') cambios.multa = { ...(oc.multa || {}), estado: 'no_se_cursa', nota: T };
            hacer(b, cambios, T);
        }));
    };
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
