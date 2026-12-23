/* ==========================================================================
   NOVEDADES DE LA ORDEN (v21.362) — tablero al inicio de la ficha: lo último que avisaron por correo sobre esa orden.
   Atraso, sin stock, cambio, despachada, entrega fallida o multa, siempre con la frase original y el botón al correo.
   Debajo va el historial completo (v21.373): todos los correos de la orden y lo que se registró en el Visor, en una sola línea de tiempo.
   Usa los correos que ya guarda la Bitácora (SAR_Bitacora) y la lectura de correo-lectura.js. No guarda nada y no envía nada.
   window.SAR_NovedadesOC = { montar, resumen, historia, hitos }   (resumen e historia son puras)
   ========================================================================== */
(function (window, document) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const L = () => window.SAR_CorreoLectura;
    const ICO = { ENTREGA_FALLIDA: 'ph-warning-octagon', SIN_STOCK: 'ph-package', ATRASO: 'ph-clock-countdown', CAMBIO: 'ph-swap', RECHAZO: 'ph-x-circle', DESPACHADA: 'ph-truck', EN_GESTION: 'ph-hourglass-medium', MULTA: 'ph-gavel', PREGUNTA: 'ph-chat-circle-dots', NADA: 'ph-envelope-simple-open', RECIBIDO: 'ph-envelope-simple', ENVIADO: 'ph-paper-plane-tilt', HITO: 'ph-clipboard-text', CONFORME: 'ph-seal-check', RECEPCION: 'ph-package', ACEPTACION: 'ph-handshake', CREACION: 'ph-file-plus' };

    /** Puro. eventos = correos de la orden; completa = ya se recibió todo. Devuelve { principal, otros, pregunta, total }. */
    function resumen(eventos, completa, ahora) {
        const ev = (eventos || []).slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))), nov = L().novedades(ev).filter(n => !completa || n.tipo === 'MULTA' || n.tipo === 'DESPACHADA');
        const vivas = nov.filter(n => !n.superada), nivel = { alto: 0, medio: 1, bien: 1 }, orden = vivas.slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || nivel[a.nivel] - nivel[b.nivel]);
        const ult = ev[0]; let pregunta = null;
        if (!completa && ult && ult.dir === 'ENVIADO') { const p = L().pedidoDe(ult.texto || ult.resumen); if (p) pregunta = { frase: p, fecha: ult.fecha, hilo: ult.hilo || '', dias: Math.max(0, Math.floor((new Date(ahora || Date.now()) - new Date(ult.fecha)) / 86400000)) }; }
        const principal = orden[0] || null; return { principal, otros: nov.filter(n => n !== principal), pregunta, total: ev.length };
    }
    /** Frase que resume un correo: lo que pide o, si no pide nada, lo primero que dice sin el saludo. Siempre es texto del correo, nunca un resumen inventado. */
    const SALUDO = /^(?:(?:estimad[oa]s?|hola|señor(?:es|a)?)\b[^:,.\n]{0,60}[:,.]?\s*)?(?:(?:muy )?buen(?:os|as)? (?:d[ií]as?|tardes|noches)[,.:]?\s*)?(?:junto con saludar(?:l[eo]s?|la)?(?: cordialmente)?[,.:]?\s*)?/i;
    function fraseDe(texto) {
        const t = String(texto || ''), pide = L().pedidoDe(t); if (pide) return pide;
        const f = L().frases(t).map(x => x.replace(SALUDO, '').trim()).find(x => x.length > 12 && !/^(antes de imprimir|el medio ambiente|atte|atentamente|saludos|cordialmente|python\b|import\b)/i.test(x)) || '';
        const c = f.length > 220 ? f.slice(0, 217).replace(/\s\S*$/, '') + '…' : f; return c.charAt(0).toUpperCase() + c.slice(1);
    }
    /** Puro. Correos de la orden + hitos del Visor, del más nuevo al más antiguo. */
    function historia(eventos, hitosVisor) {
        const correos = (eventos || []).map(e => {
            const env = e.dir === 'ENVIADO', a = env ? null : L().novedades([e])[0] || null, texto = String(e.texto || e.resumen || '').replace(/\[\[REENVIADO\]\]/g, '\n').trim();
            return { k: 'correo', id: e.id, fecha: e.fecha || '', ico: a ? a.tipo : env ? 'ENVIADO' : 'RECIBIDO', nivel: a ? a.nivel : '', titulo: a ? a.titulo : env ? 'Enviamos un correo' : 'Llegó un correo', quien: env ? `Para ${L().nombreDe(String(e.para || '').split(',')[0]) || 'sin destinatario'}` : L().nombreDe(e.de), asunto: e.asunto || '', frase: a ? a.frase : fraseDe(texto), texto, adjuntos: e.adjuntos || [], hilo: e.hilo || '' };
        });
        const pasos = (hitosVisor || []).filter(h => h && h.fecha).map(h => ({ k: 'hito', id: h.id, fecha: h.fecha, ico: ICO[h.tipo] ? h.tipo : 'HITO', nivel: '', titulo: h.titulo || 'Registro', quien: h.autor || 'Visor', asunto: '', frase: h.texto || '', texto: '', adjuntos: [], hilo: '' }));
        return correos.concat(pasos).filter(x => x.fecha).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    }
    const dm = (iso) => { const x = L().dia(iso); return x ? `${x.slice(8, 10)}-${x.slice(5, 7)}-${x.slice(0, 4)}` : ''; };
    const url = (h) => `https://mail.google.com/mail/?authuser=${encodeURIComponent('compras.sar@cormumel.cl')}#all/${encodeURIComponent(h)}`;
    const verCorreo = (h) => h ? `<a class="nov-ver" target="_blank" rel="noopener" href="${esc(url(h))}">Ver correo</a>` : '';
    const TOPE = 6;
    const filaH = (x) => {
        const hay = x.k === 'correo' && (x.texto || x.asunto), cab = `<span class="nov-h__f">${esc(dm(x.fecha))}</span><i class="ph-bold ${esc(ICO[x.ico] || ICO.NADA)}" aria-hidden="true"></i><span class="nov-h__t"><b>${esc(x.titulo)}</b> <small>${esc(x.quien)}</small>${x.frase ? `<span class="nov-h__x">${x.k === 'correo' ? `«${esc(x.frase)}»` : esc(x.frase)}</span>` : ''}</span>`;
        return `<li data-id="${esc(x.id)}" class="nov-h nov-h--${esc(x.k)} ${x.nivel ? 'nov-h--' + esc(x.nivel) : ''}">${hay ? `<details><summary>${cab}</summary><div class="nov-h__d"><b>${esc(x.asunto || '(sin asunto)')}</b><p>${esc(x.texto || 'Sin texto.')}</p>${x.adjuntos.length ? `<p class="nov-h__a"><i class="ph-bold ph-paperclip" aria-hidden="true"></i> ${esc(x.adjuntos.join(', '))}</p>` : ''}${verCorreo(x.hilo)}</div></details>` : `<div class="nov-h__s">${cab}</div>`}</li>`;   /* guardian-ok: cab se arma con esc() */
    };
    function htmlHistoria(l, todos) {
        if (!l.length) return '';
        const nC = l.filter(x => x.k === 'correo').length, v = todos ? l : l.slice(0, TOPE), resto = l.length - v.length;
        return `<div class="nov-hist"><h3>Todo lo que ha pasado <em>${Number(l.length)}</em></h3><p>${nC === 1 ? '1 correo' : `${Number(nC)} correos`} y lo registrado en el Visor, de lo más nuevo a lo más antiguo. Toca un correo para leerlo.</p><ol>${v.map(filaH).join('')}</ol>${resto > 0 ? `<button type="button" class="btn btn-outline btn-sm" data-nov="mas">Ver ${resto === 1 ? 'el anterior' : `los ${Number(resto)} anteriores`}</button>` : ''}</div>`;
    }

    function html(r, info, hist, todos) {
        const p = r && r.principal, cls = p ? (p.nivel === 'alto' ? 'nov--alto' : p.nivel === 'bien' ? 'nov--bien' : 'nov--medio') : '';
        const cab = !r ? { ico: 'NADA', t: info.estado === 'cargando' ? 'Buscando avisos en el correo…' : 'No se pudo leer el correo', s: info.estado === 'cargando' ? '' : info.estado === 'sin_configurar' ? 'Falta conectar el correo en la Bitácora de órdenes.' : 'Prueba con «Actualizar».' }
            : p ? { ico: p.tipo, t: p.titulo, s: `«${p.frase}»`, d: `${p.de}, ${dm(p.fecha)}`, h: p.hilo }
            : { ico: 'NADA', t: r.total ? `${r.total} ${r.total === 1 ? 'correo' : 'correos'} de esta orden` : 'Sin correos de esta orden', s: r.total ? 'Ninguno informa atraso, cambio ni despacho.' : 'Cuando llegue uno, aparecerá aquí.' };
        return `<section class="nov ${esc(cls)}" aria-label="Novedades por correo"><div class="nov-top"><span class="nov-ico"><i class="ph-bold ${esc(ICO[cab.ico])}"></i></span>
            <div class="nov-txt"><h2>${esc(cab.t)}</h2>${cab.s ? `<p>${esc(cab.s)}</p>` : ''}${cab.d ? `<small>${esc(cab.d)}</small>` : ''}</div>
            <div class="nov-acc">${cab.h ? `<a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="${esc(url(cab.h))}"><i class="ph-bold ph-envelope-open"></i> Ver correo</a>` : ''}<button type="button" class="btn btn-outline btn-sm" data-nov="act"${info.estado === 'cargando' ? ' disabled' : ''}><i class="ph-bold ph-arrows-clockwise"></i> ${info.estado === 'cargando' ? 'Buscando…' : 'Actualizar'}</button></div></div>
            ${r && r.pregunta ? `<ul class="nov-mas"><li><i class="ph-bold ${esc(ICO.PREGUNTA)}"></i><div><b>${esc(r.pregunta.dias >= 2 ? `Sin respuesta hace ${r.pregunta.dias} días` : 'Preguntaste y falta la respuesta')}</b><p>«${esc(r.pregunta.frase)}»</p><small>Compras SAR, ${esc(dm(r.pregunta.fecha))}</small></div>${verCorreo(r.pregunta.hilo)}</li></ul>` : ''}
            ${htmlHistoria(hist || [], todos)}
            ${info.ultima ? `<p class="nov-pie">Correo revisado el ${esc(dm(info.ultima))} a las ${esc(new Date(info.ultima).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }))}.</p>` : ''}</section>`;
    }
    /* Lo que se registra en la orden llega por su propia escucha: seguimiento-oc.js lo pasa con hitos() y aquí se vuelve a dibujar */
    let pasos = { id: '', lista: [] }, repintar = null;
    function hitos(id, lista) { pasos = { id, lista: lista || [] }; if (repintar && repintar.id === id) repintar.f(); }
    function montar(host, oc, completa) {
        const B = window.SAR_Bitacora; if (!host || !oc || !B || !B.leerDatosCache || !L()) return;
        const vivo = () => document.body.contains(host); let todos = false, ultEstado = 'cargando';
        const pintar = (datos, estado) => {
            if (!vivo()) return; ultEstado = estado; const abiertos = new Set([...host.querySelectorAll('.nov-h details[open]')].map(d => d.parentElement.dataset.id));
            const c = oc.columnas || [], corr = datos ? B.buscarCorreosPrevios(datos, { numeroOC: oc.numeroOC, memos: c.map(x => x.memo), cdps: c.map(x => x.cdp) }) : null;
            const ev = corr ? corr.eventos.filter(e => !/^(memo|SDC|CDP)/.test(e.motivo || '') || !L().claves(e.asunto + ' ' + e.resumen).length) : null;
            host.innerHTML = html(ev ? resumen(ev, completa) : null, { estado, ultima: datos && datos.ultima }, historia(ev || [], pasos.id === oc.id ? pasos.lista : []), todos);
            if (abiertos.size) host.querySelectorAll('.nov-h[data-id]').forEach(li => { if (abiertos.has(li.dataset.id)) { const d = li.querySelector('details'); if (d) d.open = true; } });
            const mas = host.querySelector('[data-nov="mas"]'); if (mas) mas.addEventListener('click', () => { todos = true; pintar(datos, estado); });
            const b = host.querySelector('[data-nov="act"]'); if (b) b.addEventListener('click', () => traer(true));
        };
        let previos = null;
        async function traer(forzar) { pintar(previos, 'cargando'); const r = forzar ? await B.actualizarDatosCache() : await B.leerDatosCache(); previos = (r && r.datos) || previos; pintar(previos, r && r.ok ? 'ok' : (r && r.estado) || 'error'); }
        repintar = { id: oc.id, f: () => pintar(previos, ultEstado) };
        traer(false);
    }
    window.SAR_NovedadesOC = { montar, resumen, historia, hitos }; if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_NovedadesOC;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
