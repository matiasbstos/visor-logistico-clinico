/* ==========================================================================
   NOVEDADES DE LA ORDEN (v21.362) — tablero al inicio de la ficha: lo último que avisaron por correo sobre esa orden.
   Atraso, sin stock, cambio, despachada, entrega fallida o multa, siempre con la frase original y el botón al correo.
   Debajo va el historial completo: correos y registros del Visor en una sola línea de tiempo, con los comentarios (v21.374: reemplaza a la tarjeta «Bitácora de la orden»).
   Usa los correos que ya guarda la Bitácora (SAR_Bitacora) y la lectura de correo-lectura.js. No guarda nada y no envía nada.
   window.SAR_NovedadesOC = { montar, resumen, historia, filtrar, hitos, conformeEnviada, urlCorreo }   (resumen, historia, filtrar y conformeEnviada son puras)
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
    const SALUDO = /^(?:(?:estimad[oa]s?|hola|señor(?:es|a)?)\b[^:,.\n]{0,60}[:,.]?\s*)?(?:(?:muy )?buen(?:os|as)? (?:d[ií]as?|tardes|noches)[,.:]?\s*)?(?:junto con saludar(?:l[eo]s?|la)?(?: cordialmente)?[,.:]?\s*)?(?:espero (?:que )?se encuentren? (?:muy )?bien[,.:]?\s*)?/i;
    function fraseDe(texto) {
        const t = String(texto || ''), pide = L().pedidoDe(t); if (pide) return pide;
        const f = L().frases(t).map(x => x.replace(SALUDO, '').trim()).find(x => x.length > 12 && !/^(antes de imprimir|el medio ambiente|atte|atentamente|saludos|cordialmente|python\b|import\b)/i.test(x)) || '';
        const c = f.length > 220 ? f.slice(0, 217).replace(/\s\S*$/, '') + '…' : f; return c.charAt(0).toUpperCase() + c.slice(1);
    }
    /** Puro. Correos de la orden + hitos del Visor, del más nuevo al más antiguo. */
    function historia(eventos, hitosVisor) {
        const correos = (eventos || []).map(e => {
            const env = e.dir === 'ENVIADO', a = env ? null : L().novedades([e])[0] || null, texto = String(e.texto || e.resumen || '').replace(/\[\[REENVIADO\]\]/g, '\n').trim();
            return { k: 'correo', id: e.id, fecha: e.fecha || '', ico: a ? a.tipo : env ? (conformeEnviada([e]) ? 'CONFORME' : 'ENVIADO') : 'RECIBIDO', nivel: a ? a.nivel : '', titulo: a ? a.titulo : env ? (conformeEnviada([e]) ? 'Enviamos la recepción conforme' : 'Enviamos un correo') : 'Llegó un correo', quien: env ? `Para ${L().nombreDe(String(e.para || '').split(',')[0]) || 'sin destinatario'}` : L().nombreDe(e.de), asunto: e.asunto || '', frase: a ? a.frase : fraseDe(texto), texto, adjuntos: e.adjuntos || [], hilo: e.hilo || '' };
        });
        const pasos = (hitosVisor || []).filter(h => h && h.fecha).map(h => ({ k: 'hito', id: h.id, fecha: h.fecha, ico: ICO[h.tipo] ? h.tipo : 'HITO', nivel: '', titulo: h.titulo || 'Registro', quien: h.autor || 'Visor', asunto: '', frase: h.texto || '', texto: '', adjuntos: [], hilo: '', tipo: h.tipo || '', etapa: h.etapa || '', archivos: h.archivos || [], aviso: h.aviso || '', avisoMal: !!h.avisoMal }));
        return correos.concat(pasos).filter(x => x.fecha).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    }
    /** Puro. Último correo con el que se mandó la recepción conforme de esta orden, aunque se haya escrito a mano en Gmail (4.407). Tiene que llevar adjuntos y no ser un reclamo («falta recepción conforme»). Las respuestas de esa conversación no cuentan, salvo que lleven el acta. */
    function conformeEnviada(eventos) {
        const e = (eventos || []).filter(x => x && x.dir === 'ENVIADO' && x.fecha && (x.adjuntos || []).length && !/\b(?:falta|faltan|pendiente|pendientes|solicit|consulta|recordatorio|sin)/i.test(x.asunto || '') && /recepci[oó]n(?:es)?\s+conforme|(?:^|:\s*)rc\s?\d{5,}/i.test(x.asunto || '') && (!/^\s*(?:re|rv|fwd?|reenv)\s*:/i.test(x.asunto) || (x.adjuntos || []).some(a => /^rc[\s_-]?\d{5,}|recepci[oó]n[\s_-]*conforme/i.test(a)))).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0];
        return e ? { fecha: L().dia(e.fecha), cuando: e.fecha, hilo: e.hilo || '', para: e.para || '', adjuntos: (e.adjuntos || []).slice(0, 12) } : null;
    }
    const dm = (iso) => { const x = L().dia(iso); return x ? `${x.slice(8, 10)}-${x.slice(5, 7)}-${x.slice(0, 4)}` : ''; };
    const url = (h) => `https://mail.google.com/mail/?authuser=${encodeURIComponent('compras.sar@cormumel.cl')}#all/${encodeURIComponent(h)}`;
    const verCorreo = (h) => h ? `<a class="nov-ver" target="_blank" rel="noopener" href="${esc(url(h))}">Ver correo</a>` : '';
    const hm = (iso) => { const d = String(iso || '').length > 10 ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }) : ''; };
    const TOPE = 6, FILTROS = [['todo', 'Todo'], ['correos', 'Correos'], ['notas', 'Comentarios']];
    /** Puro. Qué se ve con cada filtro. */
    const filtrar = (l, f) => f === 'correos' ? l.filter(x => x.k === 'correo') : f === 'notas' ? l.filter(x => x.tipo === 'NOTA' || x.tipo === 'ARCHIVO') : l;
    const filaH = (x) => {
        const largo = x.k === 'hito' && (x.frase.length > 170 || /\n/.test(x.frase)), hay = largo || (x.k === 'correo' && (x.texto || x.asunto));
        const cab = `<span class="nov-h__f">${esc(dm(x.fecha))}<small>${esc(hm(x.fecha))}</small></span><i class="ph-bold ${esc(ICO[x.ico] || ICO.NADA)}" aria-hidden="true"></i><span class="nov-h__t"><b>${esc(x.titulo)}</b>${x.etapa ? ` <em>${esc(x.etapa)}</em>` : ''} <small>${esc(x.quien)}</small>${x.frase ? `<span class="nov-h__x">${x.k === 'correo' ? `«${esc(x.frase)}»` : esc(x.frase)}</span>` : ''}</span>`;
        const det = largo ? `<p>${esc(x.frase)}</p>` : `<b>${esc(x.asunto || '(sin asunto)')}</b><p>${esc(x.texto || 'Sin texto.')}</p>${x.adjuntos.length ? `<p class="nov-h__a"><i class="ph-bold ph-paperclip" aria-hidden="true"></i> ${esc(x.adjuntos.join(', '))}</p>` : ''}${verCorreo(x.hilo)}`;
        const pie = x.k === 'hito' && ((x.archivos || []).length || x.aviso) ? `<div class="nov-h__p">${x.archivos.map(a => `<button type="button" class="btn btn-outline btn-sm" data-barch="${esc(a.id)}"><i class="ph-bold ph-paperclip" aria-hidden="true"></i> ${esc(a.nombre)}</button>`).join('')}${x.aviso ? `<small class="${x.avisoMal ? 'nov-mal' : ''}">${esc(x.aviso)}</small>` : ''}</div>` : '';
        return `<li data-id="${esc(x.id)}" class="nov-h nov-h--${esc(x.k)} ${x.nivel ? 'nov-h--' + esc(x.nivel) : ''}">${hay ? `<details><summary>${cab}</summary><div class="nov-h__d">${det}</div></details>` : `<div class="nov-h__s">${cab}</div>`}${pie}</li>`;   /* guardian-ok: cab, det y pie se arman con esc() */
    };
    const pieHTML = (info) => info.ultima ? `<p class="nov-pie">Correo revisado el ${esc(dm(info.ultima))} a las ${esc(hm(info.ultima))}.</p>` : '';
    /** Lista de abajo: lo filtrado, los primeros TOPE y el resto a pedido. */
    function htmlLista(l, st, info) {
        const x = filtrar(l, st.filtro), v = st.todos ? x : x.slice(0, TOPE), resto = x.length - v.length;
        return `${x.length ? `<ol>${v.map(filaH).join('')}</ol>` : `<p class="nov-vacio">${info.estado === 'cargando' ? 'Buscando…' : st.filtro === 'notas' ? 'Aún no hay comentarios.' : st.filtro === 'correos' ? 'Sin correos de esta orden.' : 'Aún no hay registros.'}</p>`}${resto > 0 ? `<button type="button" class="btn btn-outline btn-sm" data-nov="mas">Ver ${resto === 1 ? 'el anterior' : `los ${Number(resto)} anteriores`}</button>` : ''}${pieHTML(info)}`;
    }
    /** Arriba: el aviso importante (si hay), la pregunta sin respuesta y el título con sus filtros. */
    function htmlCab(r, info, l, st) {
        const p = r && r.principal, cls = p ? (p.nivel === 'alto' ? 'nov--alto' : p.nivel === 'bien' ? 'nov--bien' : 'nov--medio') : '', carga = info.estado === 'cargando', avisos = l.filter(x => x.k === 'correo' && x.nivel === 'alto').length;
        const linea = r ? (r.total ? `${r.total === 1 ? '1 correo' : `${Number(r.total)} correos`} de esta orden${avisos ? `, ${avisos === 1 ? '1 con un problema avisado' : `${Number(avisos)} con problemas avisados`}` : p ? '' : r.total === 1 ? '; no informa atraso, cambio ni despacho' : '; ninguno informa atraso, cambio ni despacho'}.` : 'Sin correos de esta orden todavía.')
            : carga ? 'Buscando avisos en el correo…' : info.estado === 'sin_configurar' ? 'Falta conectar el correo en la Bitácora de órdenes.' : 'No se pudo leer el correo. Prueba con «Actualizar».';
        return `${p ? `<div class="nov ${esc(cls)}"><div class="nov-top"><span class="nov-ico"><i class="ph-bold ${esc(ICO[p.tipo] || ICO.NADA)}" aria-hidden="true"></i></span><div class="nov-txt"><h3>${esc(p.titulo)}</h3><p>«${esc(p.frase)}»</p><small>${esc(p.de)}, ${esc(dm(p.fecha))}</small></div>${p.hilo ? `<div class="nov-acc"><a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="${esc(url(p.hilo))}">Ver correo</a></div>` : ''}</div></div>` : ''}
            ${r && r.pregunta ? `<ul class="nov-mas"><li><i class="ph-bold ${esc(ICO.PREGUNTA)}" aria-hidden="true"></i><div><b>${esc(r.pregunta.dias >= 2 ? `Sin respuesta hace ${r.pregunta.dias} días` : 'Preguntaste y falta la respuesta')}</b><p>«${esc(r.pregunta.frase)}»</p><small>Compras SAR, ${esc(dm(r.pregunta.fecha))}</small></div>${verCorreo(r.pregunta.hilo)}</li></ul>` : ''}
            <div class="nov-cab"><div><h2>Todo lo que ha pasado <em>${Number(l.length)}</em></h2><p>${esc(linea)}</p></div><button type="button" class="btn btn-outline btn-sm" data-nov="act"${carga ? ' disabled' : ''}><i class="ph-bold ph-arrows-clockwise" aria-hidden="true"></i> ${carga ? 'Buscando…' : 'Actualizar'}</button></div>
            <div class="nov-fil" role="group" aria-label="Qué mostrar">${FILTROS.map(([k, t]) => `<button type="button" data-fil="${esc(k)}" aria-pressed="${st.filtro === k}">${esc(t)} <b>${Number(filtrar(l, k).length)}</b></button>`).join('')}</div>`;
    }
    /* Lo que se registra en la orden llega por su propia escucha: seguimiento-oc.js lo pasa con hitos() y aquí se vuelve a dibujar */
    let pasos = { id: '', lista: [] }, repintar = null;
    function hitos(id, lista) { pasos = { id, lista: lista || [] }; if (repintar && repintar.id === id) repintar.f(); }
    /** cab: aviso, título y filtros. lista: la línea de tiempo. Van separados porque entre ambos está la caja para comentar, que no se debe redibujar.
        Si el correo no está conectado igual se muestra lo registrado en el Visor. */
    function montar(cab, lista, oc, completa, st) {
        const B = window.SAR_Bitacora; if (!cab || !lista || !oc || !L()) return; st = st || { filtro: 'todo', todos: false };
        const conCorreo = !!(B && B.leerDatosCache), vivo = () => document.body.contains(cab); let ultEstado = conCorreo ? 'cargando' : 'error', previos = null;
        const pintar = (datos, estado) => {
            if (!vivo()) return; ultEstado = estado; const abiertos = new Set([...lista.querySelectorAll('.nov-h details[open]')].map(d => d.parentElement.dataset.id)), foco = document.activeElement && cab.contains(document.activeElement) ? document.activeElement.dataset.fil || '' : '';
            const c = oc.columnas || [], corr = datos ? B.buscarCorreosPrevios(datos, { numeroOC: oc.numeroOC, memos: c.map(x => x.memo), cdps: c.map(x => x.cdp) }) : null;
            const ev = corr ? corr.eventos.filter(e => !/^(memo|SDC|CDP)/.test(e.motivo || '') || !L().claves(e.asunto + ' ' + e.resumen).length) : null, info = { estado, ultima: datos && datos.ultima }, l = historia(ev || [], pasos.id === oc.id ? pasos.lista : []);
            cab.innerHTML = htmlCab(ev ? resumen(ev, completa) : null, info, l, st); lista.innerHTML = htmlLista(l, st, info); if (ev && st.alLeer) st.alLeer(ev, conformeEnviada(ev));
            if (abiertos.size) lista.querySelectorAll('.nov-h[data-id]').forEach(li => { if (abiertos.has(li.dataset.id)) { const d = li.querySelector('details'); if (d) d.open = true; } });
            const mas = lista.querySelector('[data-nov="mas"]'); if (mas) mas.addEventListener('click', () => { st.todos = true; pintar(datos, estado); });
            cab.querySelectorAll('[data-fil]').forEach(b => { b.addEventListener('click', () => { st.filtro = b.dataset.fil; pintar(datos, estado); }); if (b.dataset.fil === foco) b.focus({ preventScroll: true }); });
            const b = cab.querySelector('[data-nov="act"]'); if (b) { if (!conCorreo) b.hidden = true; else b.addEventListener('click', () => traer(true)); }
        };
        async function traer(forzar) { pintar(previos, 'cargando'); const r = forzar ? await B.actualizarDatosCache() : await B.leerDatosCache(); previos = (r && r.datos) || previos; pintar(previos, r && r.ok ? 'ok' : (r && r.estado) || 'error'); }
        repintar = { id: oc.id, f: () => pintar(previos, ultEstado) };
        if (conCorreo) traer(false); else pintar(null, 'error');
    }
    window.SAR_NovedadesOC = { montar, resumen, historia, filtrar, hitos, conformeEnviada, urlCorreo: url }; if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_NovedadesOC;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
