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
            cuerpo: `Estimado proveedor:\n\nJunto con saludar, la Corporación Municipal de Melipilla, a través del centro SAR, notifica el incumplimiento de la Orden de Compra N° ${o(oc.numeroOC, 'N° de orden')}, por un monto neto de ${d.neto ? peso(d.neto) : '[completar: monto neto]'}, aceptada por su empresa el ${o(f(oc.aceptada), 'fecha de aceptación')}.\n\n1. Obligación incumplida\nEl plazo de entrega era de ${o(oc.plazoDiasHabiles, 'plazo')} días hábiles desde la aceptación, por lo que vencía el ${o(f(lim), 'fecha de vencimiento')}.\n\n2. Hechos constatados\n${d.lista}\n\n3. Cláusula aplicable\n«${d.clausula}»\n\n4. Multa estimada\n${d.monto}\nCálculo: ${d.calculo}\n\n5. Descargos\nTiene ${d.dd} días hábiles desde la recepción de este correo para presentar sus descargos, respondiendo a este mismo correo y adjuntando los antecedentes que estime necesarios. Vencido el plazo, con o sin descargos, la Corporación resolverá mediante resolución fundada.\n\nSaludos cordiales,\n${o(oc.datos && oc.datos.contraparte, 'nombre y cargo de la contraparte técnica')}` };
    }
    function textoInforme(oc, hoy) {
        hoy = hoy || hoyISO(); const d = datosTexto(oc, hoy), p = oc.multaProceso || {};
        const desc = p.descargos === 'con' ? '[completar: resumen de los descargos y su evaluación]' : p.descargos === 'sin' ? 'El proveedor no presentó descargos dentro del plazo.' : '[completar: si hubo o no descargos]';
        return `INFORME TÉCNICO DE MULTA\nOrden de Compra N° ${o(oc.numeroOC, 'N° de orden')}\nFecha del informe: ${f(hoy)}\n\n1. Antecedentes de la orden\nProveedor: ${o(oc.proveedor, 'proveedor')}, RUT ${o(oc.rutProveedor, 'RUT')}\nObjeto: ${o(oc.descripcion, 'objeto de la compra')}\nMonto neto: ${d.neto ? peso(d.neto) : '[completar: monto neto]'}\nFecha de aceptación: ${o(f(oc.aceptada), 'fecha de aceptación')}\nPlazo comprometido: ${o(oc.plazoDiasHabiles, 'plazo')} días hábiles, con vencimiento el ${o(f(limiteDe(oc)), 'fecha de vencimiento')}\n\n2. Incumplimiento constatado\n${d.lista}\nLos días se cuentan desde el día siguiente al vencimiento hasta el de recepción, ambos incluidos.\n\n3. Cláusula de multa aplicada\n«${d.clausula}»\n\n4. Notificación y descargos\n${p.notificada ? `Notificado por correo electrónico el ${f(p.notificada)}.` : 'Aún no se ha notificado al proveedor.'} ${p.notificada ? desc : ''}\n\n5. Cálculo de la multa\n${d.calculo}\nMonto propuesto: ${d.monto}\n\n6. Solicitud\nSe solicita al Secretario General dictar el acto administrativo que resuelva la aplicación de la multa.\n\n7. Firma\n${o(oc.datos && oc.datos.contraparte, 'nombre completo')}, contraparte técnica\n[firma y timbre]`;
    }

    const api = { calcular, entregasDe, estadoMulta, avisos, limiteDe, netoOrden, reglaDe, textoNotificacion, textoInforme };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    window.SAR_PlazosOC = api;
    if (!document || !document.createElement) return;

    // ---------------- ficha de la orden ----------------
    const PASOS = [['NOTIFICAR', 'Notificar al proveedor'], ['DESCARGOS', 'Esperar descargos'], ['INFORME', 'Enviar el informe técnico'], ['RESOLUCION', 'Resolución de Secretaría General'], ['PAGO', 'Pago o descuento']];
    /** ctx: { admin, registrar(cambios, texto) → Promise, toast } */
    api.montar = function (host, oc, ctx) {
        if (!host) return; const hoy = hoyISO(), m = estadoMulta(oc, hoy), hay = !['SIN_ATRASO', 'SIN_PLAZO', 'CERRADA'].includes(m.paso);
        if (!hay && m.paso !== 'CERRADA') { host.innerHTML = m.paso === 'SIN_PLAZO' ? `<p class="plz-nota"><i class="ph-bold ph-info" aria-hidden="true"></i> ${esc(m.texto)}</p>` : ''; return; }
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
