/* ==========================================================================
   NOVEDADES DE LA ORDEN (v21.362) — tablero al inicio de la ficha: lo último que avisaron por correo sobre esa orden.
   Atraso, sin stock, cambio, despachada, entrega fallida o multa, siempre con la frase original y el botón al correo.
   Usa los correos que ya guarda la Bitácora (SAR_Bitacora) y la lectura de correo-lectura.js. No guarda nada y no envía nada.
   window.SAR_NovedadesOC = { montar, resumen }   (resumen es pura)
   ========================================================================== */
(function (window, document) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const L = () => window.SAR_CorreoLectura;
    const ICO = { ENTREGA_FALLIDA: 'ph-warning-octagon', SIN_STOCK: 'ph-package', ATRASO: 'ph-clock-countdown', CAMBIO: 'ph-swap', RECHAZO: 'ph-x-circle', DESPACHADA: 'ph-truck', EN_GESTION: 'ph-hourglass-medium', MULTA: 'ph-gavel', PREGUNTA: 'ph-chat-circle-dots', NADA: 'ph-envelope-simple-open' };

    /** Puro. eventos = correos de la orden; completa = ya se recibió todo. Devuelve { principal, otros, pregunta, total }. */
    function resumen(eventos, completa, ahora) {
        const ev = (eventos || []).slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))), nov = L().novedades(ev).filter(n => !completa || n.tipo === 'MULTA' || n.tipo === 'DESPACHADA');
        const vivas = nov.filter(n => !n.superada), nivel = { alto: 0, medio: 1, bien: 1 }, orden = vivas.slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || nivel[a.nivel] - nivel[b.nivel]);
        const ult = ev[0]; let pregunta = null;
        if (!completa && ult && ult.dir === 'ENVIADO') { const p = L().pedidoDe(ult.texto || ult.resumen); if (p) pregunta = { frase: p, fecha: ult.fecha, hilo: ult.hilo || '', dias: Math.max(0, Math.floor((new Date(ahora || Date.now()) - new Date(ult.fecha)) / 86400000)) }; }
        const principal = orden[0] || null; return { principal, otros: nov.filter(n => n !== principal), pregunta, total: ev.length };
    }
    const dm = (iso) => { const x = L().dia(iso); return x ? `${x.slice(8, 10)}-${x.slice(5, 7)}-${x.slice(0, 4)}` : ''; };
    const url = (h) => `https://mail.google.com/mail/?authuser=${encodeURIComponent('compras.sar@cormumel.cl')}#all/${encodeURIComponent(h)}`;
    const verCorreo = (h) => h ? `<a class="nov-ver" target="_blank" rel="noopener" href="${esc(url(h))}">Ver correo</a>` : '';
    const fila = (n) => `<li><i class="ph-bold ${esc(ICO[n.tipo] || ICO.NADA)}"></i><div><b>${esc(n.titulo)}</b>${n.superada ? ' <span class="nov-ya">ya despachada</span>' : ''}<p>«${esc(n.frase)}»</p><small>${esc(n.de)}, ${esc(dm(n.fecha))}</small></div>${verCorreo(n.hilo)}</li>`;

    function html(r, info) {
        const p = r && r.principal, cls = p ? (p.nivel === 'alto' ? 'nov--alto' : p.nivel === 'bien' ? 'nov--bien' : 'nov--medio') : '';
        const cab = !r ? { ico: 'NADA', t: info.estado === 'cargando' ? 'Buscando avisos en el correo…' : 'No se pudo leer el correo', s: info.estado === 'cargando' ? '' : info.estado === 'sin_configurar' ? 'Falta conectar el correo en la Bitácora de órdenes.' : 'Prueba con «Actualizar».' }
            : p ? { ico: p.tipo, t: p.titulo, s: `«${p.frase}»`, d: `${p.de}, ${dm(p.fecha)}`, h: p.hilo }
            : { ico: 'NADA', t: 'Sin avisos por correo', s: r.total ? `Hay ${r.total} ${r.total === 1 ? 'correo' : 'correos'} de esta orden y ninguno informa atraso, cambio ni despacho.` : 'No hay correos de esta orden todavía.' };
        return `<section class="nov ${esc(cls)}" aria-label="Novedades por correo"><div class="nov-top"><span class="nov-ico"><i class="ph-bold ${esc(ICO[cab.ico])}"></i></span>
            <div class="nov-txt"><h2>${esc(cab.t)}</h2>${cab.s ? `<p>${esc(cab.s)}</p>` : ''}${cab.d ? `<small>${esc(cab.d)}</small>` : ''}</div>
            <div class="nov-acc">${cab.h ? `<a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="${esc(url(cab.h))}"><i class="ph-bold ph-envelope-open"></i> Ver correo</a>` : ''}<button type="button" class="btn btn-outline btn-sm" data-nov="act"${info.estado === 'cargando' ? ' disabled' : ''}><i class="ph-bold ph-arrows-clockwise"></i> ${info.estado === 'cargando' ? 'Buscando…' : 'Actualizar'}</button></div></div>
            ${r && (r.pregunta || r.otros.length) ? `<ul class="nov-mas">${r.pregunta ? `<li><i class="ph-bold ${esc(ICO.PREGUNTA)}"></i><div><b>${esc(r.pregunta.dias >= 2 ? `Sin respuesta hace ${r.pregunta.dias} días` : 'Preguntaste y falta la respuesta')}</b><p>«${esc(r.pregunta.frase)}»</p><small>Compras SAR, ${esc(dm(r.pregunta.fecha))}</small></div>${verCorreo(r.pregunta.hilo)}</li>` : ''}${r.otros.slice(0, 4).map(fila).join('')}</ul>` : ''}
            ${info.ultima ? `<p class="nov-pie">Correo revisado el ${esc(dm(info.ultima))} a las ${esc(new Date(info.ultima).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }))}.</p>` : ''}</section>`;
    }
    function montar(host, oc, completa) {
        const B = window.SAR_Bitacora; if (!host || !oc || !B || !B.leerDatosCache || !L()) return;
        const vivo = () => document.body.contains(host);
        const pintar = (datos, estado) => {
            if (!vivo()) return;
            const c = oc.columnas || [], corr = datos ? B.buscarCorreosPrevios(datos, { numeroOC: oc.numeroOC, memos: c.map(x => x.memo), cdps: c.map(x => x.cdp) }) : null;
            const ev = corr ? corr.eventos.filter(e => !/^(memo|SDC|CDP)/.test(e.motivo || '') || !L().claves(e.asunto + ' ' + e.resumen).length) : null;
            host.innerHTML = html(ev ? resumen(ev, completa) : null, { estado, ultima: datos && datos.ultima });
            const b = host.querySelector('[data-nov="act"]'); if (b) b.addEventListener('click', () => traer(true));
        };
        let previos = null;
        async function traer(forzar) { pintar(previos, 'cargando'); const r = forzar ? await B.actualizarDatosCache() : await B.leerDatosCache(); previos = (r && r.datos) || previos; pintar(previos, r && r.ok ? 'ok' : (r && r.estado) || 'error'); }
        traer(false);
    }
    window.SAR_NovedadesOC = { montar, resumen }; if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_NovedadesOC;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
