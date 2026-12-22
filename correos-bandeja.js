/* ==========================================================================
   CORREOS POR ATENDER (v21.362) — la bandeja de compras.sar ordenada por lo que hay que hacer.
   Lee los hilos de los últimos 30 días con el mismo script de la Bitácora (acción «bandeja», clave aparte), los clasifica con correo-lectura.js
   y deja marcar cada uno: resuelto, esperando a otro o recordar mañana. Solo lectura del correo: nunca envía, borra ni marca nada en Gmail.
   Firestore: Bandeja_Correo/config { token } y Bandeja_Correo/{hilo} { estado, hastaMsg, fecha, nota, por, en } — solo administradores (firestore.rules).
   window.SAR_CorreosBandeja = { abrir, claveParaScript, porResponder }
   ========================================================================== */
(function (window, document) {
    'use strict';
    const L = () => window.SAR_CorreoLectura, fs = () => window.firebaseFirestore, db = () => window.firebaseDb, root = () => document.getElementById('cb-root');
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
    const COL = 'Bandeja_Correo', CUENTA = 'compras.sar@cormumel.cl', CADA_MS = 5 * 60000;
    const esAdmin = () => ['admin', 'superadmin', 'administrador', 'global'].includes(String((document.body && document.body.dataset.userRole) || '').toLowerCase());
    const TABS = [['RESPONDER', 'Por responder'], ['ESPERANDO', 'Esperando respuesta'], ['INFORMATIVO', 'Informativos'], ['HECHO', 'Al día']];
    const VACIO = { RESPONDER: ['Nada por responder', 'Cuando llegue un correo que te pida algo, aparecerá aquí.'], ESPERANDO: ['No esperas a nadie', 'Aquí quedan los correos en que preguntaste algo y falta la respuesta.'], INFORMATIVO: ['Sin correos informativos', ''], HECHO: ['Nada aquí todavía', 'Quedan los que marcas como resueltos y los que ya respondiste.'] };
    let hilos = null, marcas = {}, casos = [], ultima = '', tab = 'RESPONDER', q = '', sel = null, cargando = false, estado = '', token = '', timer = null;

    const hoy = () => L().dia(new Date().toISOString());
    const grupo = (c) => c.estado === 'RESUELTO' || c.estado === 'AL_DIA' ? 'HECHO' : c.estado;
    const fecha = (iso) => { const d = new Date(iso), x = L().dia(iso); if (!x) return ''; const h = d.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }); return x === hoy() ? h : x === L().sumaDia(hoy(), -1) ? 'ayer ' + h : x.slice(8, 10) + '-' + x.slice(5, 7); };
    const fechaDia = (x) => x === hoy() ? 'hoy' : x === L().sumaDia(hoy(), 1) ? 'mañana' : `${x.slice(8, 10)}-${x.slice(5, 7)}-${x.slice(0, 4)}`;
    const hace = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return isNaN(m) ? '' : m < 1 ? 'recién' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.floor(m / 60)} h` : `hace ${Math.floor(m / 1440)} d`; };
    const gmail = (h) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(CUENTA)}#all/${encodeURIComponent(h)}`;
    const nuevaClave = () => { const a = new Uint8Array(24); window.crypto.getRandomValues(a); return [...a].map(x => x.toString(16).padStart(2, '0')).join(''); };

    async function leerConfig() { const s = await fs().getDoc(fs().doc(db(), COL, 'config')); token = (s.exists() && s.data().token) || ''; return token; }
    /** Clave de la bandeja para pegar en el script. Se crea una sola vez. '' si no es administrador o falta publicar la regla. */
    async function claveParaScript() { if (!esAdmin()) return ''; try { if (await leerConfig()) return token; token = nuevaClave(); await fs().setDoc(fs().doc(db(), COL, 'config'), { token }); return token; } catch (e) { return ''; } }
    async function pedir(accion) {
        const url = window.SAR_Bitacora && window.SAR_Bitacora.urlScript ? await window.SAR_Bitacora.urlScript() : ''; if (!url) return { estado: 'sin_script' };
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, accion }) }), j = await r.json();
        return j && j.ok && Array.isArray(j.hilos) ? { estado: 'ok', ...j } : { estado: j && j.error === 'token' ? 'sin_activar' : 'error' };
    }
    function armar() { const S = window.SAR_SeguimientoOC, entre = S && S.habilesEntre ? S.habilesEntre : null; casos = L().ordenar((hilos || []).filter(x => (x.mensajes || []).length).map(x => L().analizarHilo(x, new Date().toISOString(), marcas[x.hilo], { entre }))); avisar(); }
    const porResponder = () => (hilos ? { n: casos.filter(c => c.estado === 'RESPONDER').length, urgentes: casos.filter(c => c.estado === 'RESPONDER' && c.urgente).length } : null);
    function avisar() { const b = document.getElementById('cb-badge'), p = porResponder(); if (b) { b.textContent = p && p.n ? String(p.n) : ''; b.style.display = p && p.n ? '' : 'none'; } document.dispatchEvent(new CustomEvent('sar-correos', { detail: p })); }

    async function cargar(accion, callado) {
        if (cargando) return; cargando = true; if (!callado) pintar();
        try {
            if (!token) await leerConfig();
            if (!token) estado = 'sin_activar';
            else {
                const [r, m] = await Promise.all([pedir(accion), fs().getDocs(fs().collection(db(), COL))]);
                marcas = {}; m.forEach(d => { if (d.id !== 'config') marcas[d.id] = d.data(); });
                estado = r.estado; if (r.estado === 'ok') { hilos = r.hilos; ultima = r.ultima; armar(); }
            }
        } catch (e) { estado = e && e.code === 'permission-denied' ? 'sin_regla' : 'error'; }
        cargando = false; pintar();
    }
    async function marcar(c, est, txt, extra) {
        const d = { estado: est, hastaMsg: c.ultimo.id, fecha: '', nota: c.nota || '', ...(extra || {}), por: (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '', en: new Date().toISOString() }, antes = marcas[c.hilo];
        marcas[c.hilo] = d; armar(); if (est !== 'NOTA') siguiente(c.hilo); pintar();
        try { await fs().setDoc(fs().doc(db(), COL, c.hilo), d); toast(txt, c.asunto.slice(0, 90), 'success'); } catch (e) { if (antes) marcas[c.hilo] = antes; else delete marcas[c.hilo]; armar(); pintar(); toast('No se guardó', 'Revisa la conexión y vuelve a intentarlo.', 'error'); }
    }
    const visibles = () => casos.filter(c => (q.trim() ? true : grupo(c) === tab) && L().coincide(c, q));
    function siguiente(h) { const v = visibles(); sel = v.some(x => x.hilo === h) ? h : null; }

    const AVISO = {
        sin_activar: ['Falta activar la bandeja', 'Se activa una sola vez en el script de Google. «Copiar el código» lo entrega con las claves ya puestas: pégalo en script.google.com con la cuenta de compras, ejecuta «instalar» y publica una nueva versión.', true],
        sin_script: ['Falta conectar el correo', 'Primero configura la dirección del script de la Bitácora de órdenes.', true], sin_regla: ['Falta un permiso en Firebase', 'Publica las reglas de Firestore de esta versión y vuelve a entrar.', false], error: ['No se pudo leer el correo', 'Se muestra lo último que se alcanzó a leer. Prueba con «Buscar ahora».', false]
    };
    function fila(c) {
        const marca = c.vencido ? ['rojo', 'Plazo vencido'] : c.urgente ? ['rojo', c.porque] : c.insistir ? ['ambar', 'Insistir'] : c.plazo && c.estado === 'RESPONDER' ? ['ambar', 'Vence ' + fechaDia(c.plazo)] : null;
        return `<li><button type="button" class="cb-fila" data-h="${esc(c.hilo)}" aria-current="${sel === c.hilo ? 'true' : 'false'}">
            <span class="cb-f1"><b>${esc(c.estado === 'ESPERANDO' && c.ultimo.dir === 'ENVIADO' ? 'A ' + L().nombreDe(String(c.ultimo.para || '').split(',')[0]) : c.de)}</b><time>${esc(fecha(c.ultimo.fecha))}</time></span>
            <span class="cb-pide">${esc(c.pide || c.asunto)}</span>
            <span class="cb-f3">${marca ? `<em class="cb-m cb-m--${esc(marca[0])}">${esc(marca[1])}</em>` : ''}<span>${esc(c.tema.txt)}</span>${c.ocs[0] ? `<span>OC ${esc(c.ocs[0])}${c.ocs.length > 1 ? ` y ${esc(c.ocs.length - 1)} más` : ''}</span>` : ''}</span></button></li>`;
    }
    function ficha(c) {
        if (!c) return '<div class="cb-ficha cb-ficha--nada"><p>Elige un correo para ver qué piden y la conversación.</p></div>';
        const hecho = grupo(c) === 'HECHO';
        return `<article class="cb-ficha" aria-label="Correo elegido"><button type="button" class="cb-volver" id="cb-cerrar"><i class="ph-bold ph-arrow-left"></i> Volver a la lista</button>
            <h2>${esc(c.asunto)}</h2>
            <div class="cb-que${c.urgente || c.vencido ? ' cb-que--rojo' : ''}"><span>${esc(c.estado === 'RESPONDER' ? 'Te piden' : c.estado === 'ESPERANDO' ? 'Esperas' : 'Estado')}</span><p>${esc(c.pide || c.porque)}</p>${c.pide ? `<small>${esc(c.porque)}${c.vuelve ? `, vuelve ${esc(fechaDia(c.vuelve))}` : ''}${c.plazo ? `. Plazo: ${esc(fechaDia(c.plazo))}` : ''}</small>` : ''}</div>
            <div class="cb-acc"><a class="btn btn-primary" target="_blank" rel="noopener" href="${esc(gmail(c.hilo))}"><i class="ph-bold ph-arrow-square-out"></i> ${c.estado === 'RESPONDER' ? 'Responder en Gmail' : 'Abrir en Gmail'}</a>
                ${hecho ? '<button type="button" class="btn btn-outline" data-m="REABRIR">Volver a pendientes</button>' : '<button type="button" class="btn btn-outline" data-m="RESUELTO"><i class="ph-bold ph-check"></i> Resuelto</button><button type="button" class="btn btn-outline" data-m="ESPERANDO">Espero a otro</button><button type="button" class="btn btn-outline" data-m="POSPUESTO">Recordar mañana</button>'}</div>
            ${c.ocs.length ? `<p class="cb-ocs">${c.ocs.slice(0, 8).map(o => `<button type="button" data-oc="${esc(o)}">OC ${esc(o)}</button>`).join('')}</p>` : ''}
            <label class="cb-nota">Nota<input type="text" id="cb-nota" maxlength="200" value="${esc(c.nota)}" placeholder="Ej.: llamé al proveedor, entrega el viernes"></label>
            <h3>Conversación</h3><ol class="cb-conv">${[...c.mensajes].reverse().map((m, i) => `<li class="${m.dir === 'ENVIADO' ? 'cb-yo' : ''}"><details${i < 2 ? ' open' : ''}><summary><b>${esc(m.dir === 'ENVIADO' ? 'Compras SAR' : L().nombreDe(m.de))}</b><time>${esc(fecha(m.fecha))}</time></summary><p>${esc(String(m.texto || '').replace('[[REENVIADO]]', '\nCorreo reenviado:\n'))}</p>${(m.adjuntos || []).length ? `<small><i class="ph-bold ph-paperclip"></i> ${esc(m.adjuntos.join(', '))}</small>` : ''}</details></li>`).join('')}</ol></article>`;
    }
    function pintar() {
        const r = root(); if (!r) return;
        const n = (t) => casos.filter(c => grupo(c) === t).length, v = visibles(), c = casos.find(x => x.hilo === sel) || null, a = AVISO[estado], foco = document.activeElement && document.activeElement.id === 'cb-q';
        r.innerHTML = `<div class="cb-cab"><div><h1>Correos por atender</h1><p>${esc(cargando ? 'Revisando el correo…' : ultima ? 'Revisado ' + hace(ultima) + '. Se actualiza solo cada 15 minutos.' : 'Bandeja de ' + CUENTA)}</p></div><button type="button" class="btn btn-primary" id="cb-act"${cargando ? ' disabled' : ''}><i class="ph-bold ph-arrows-clockwise"></i> ${cargando ? 'Buscando…' : 'Buscar ahora'}</button></div>
            ${a ? `<div class="cb-aviso" role="status"><div><b>${esc(a[0])}</b><p>${esc(a[1])}</p></div>${a[2] ? '<button type="button" class="btn btn-outline" id="cb-conf">Configurar</button>' : ''}</div>` : ''}
            ${hilos ? `<div class="cb-barra"><div class="cb-tabs" role="group" aria-label="Estado">${TABS.map(([k, t]) => `<button type="button" data-t="${esc(k)}" aria-pressed="${!q.trim() && tab === k ? 'true' : 'false'}">${esc(t)} <b>${esc(n(k))}</b></button>`).join('')}</div>
                <label class="cb-busca"><i class="ph-bold ph-magnifying-glass"></i><input type="search" id="cb-q" value="${esc(q)}" placeholder="Buscar por orden, proveedor, guía o palabra" aria-label="Buscar en los correos"></label></div>
            <div class="cb-dos${c ? ' cb-dos--abierta' : ''}"><ul class="cb-lista">${v.length ? v.slice(0, 80).map(fila).join('') : `<li class="cb-vacio"><b>${esc(q.trim() ? 'Ningún correo coincide' : VACIO[tab][0])}</b><p>${esc(q.trim() ? 'Se busca en los últimos 30 días.' : VACIO[tab][1])}</p></li>`}</ul>${/* guardian-ok: ficha() escapa cada dato */ ficha(c)}</div>` : cargando ? '<p class="cb-cargando">Leyendo los correos de los últimos 30 días…</p>' : ''}`;
        const id = (x) => document.getElementById(x), on = (e, ev, f) => { if (e) e.addEventListener(ev, f); };
        on(id('cb-act'), 'click', () => cargar('bandeja')); on(id('cb-conf'), 'click', () => window.SAR_Bitacora && window.SAR_Bitacora.configurar()); on(id('cb-cerrar'), 'click', () => { sel = null; pintar(); });
        const iq = id('cb-q'); if (iq) { if (foco) { iq.focus(); iq.setSelectionRange(q.length, q.length); } on(iq, 'input', () => { q = iq.value; sel = null; pintar(); }); }
        r.querySelectorAll('[data-t]').forEach(b => on(b, 'click', () => { tab = b.dataset.t; q = ''; sel = null; pintar(); }));
        r.querySelectorAll('[data-h]').forEach(b => on(b, 'click', () => { sel = b.dataset.h; pintar(); const f = r.querySelector('.cb-ficha'); if (f && window.innerWidth < 1100) { f.scrollIntoView({ block: 'start' }); } }));
        r.querySelectorAll('[data-oc]').forEach(b => on(b, 'click', () => { window.location.hash = 'view-seguimiento-oc'; if (window.SAR_SeguimientoOC && window.SAR_SeguimientoOC.abrirCuando) window.SAR_SeguimientoOC.abrirCuando(b.dataset.oc.toLowerCase()); }));
        if (c) {
            r.querySelectorAll('[data-m]').forEach(b => on(b, 'click', () => { const k = b.dataset.m, nota = (id('cb-nota') || {}).value || ''; marcar({ ...c, nota }, k, { RESUELTO: 'Marcado como resuelto', ESPERANDO: 'Queda esperando a otro', POSPUESTO: 'Te lo recuerdo mañana', REABRIR: 'De vuelta en pendientes' }[k], k === 'POSPUESTO' ? { fecha: L().sumaDia(hoy(), 1) } : null); }));
            const nt = id('cb-nota'); on(nt, 'blur', (e) => { if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-m]')) return; const m = marcas[c.hilo] || {}; if (nt.value !== c.nota) marcar({ ...c, nota: nt.value, ultimo: { id: m.hastaMsg || c.ultimo.id } }, m.estado || 'NOTA', 'Nota guardada', m.fecha ? { fecha: m.fecha } : null); });
        }
    }
    function abrir() {
        if (!esAdmin()) { const r = root(); if (r) r.innerHTML = '<div class="cb-aviso"><div><b>Solo para administradores</b><p>La bandeja muestra los correos completos de la cuenta de compras.</p></div></div>'; return; }
        pintar(); cargar('bandeja-leer', !!hilos).then(() => { if (estado === 'ok' && (!ultima || Date.now() - new Date(ultima) > 20 * 60000)) cargar('bandeja', true); });
        if (!timer) timer = setInterval(() => { if (document.visibilityState === 'visible' && estado === 'ok' && !cargando && !(document.activeElement && /^cb-(q|nota)$/.test(document.activeElement.id))) cargar('bandeja-leer', true); }, CADA_MS);
    }
    /* Conteo del menú y de Inicio: una lectura en segundo plano, solo para administradores y sin apurar la carga de la página. */
    let intentos = 0; const previa = () => { if (hilos || cargando) return; if (!esAdmin() || !fs() || !db() || !(window.firebaseAuth && window.firebaseAuth.currentUser)) { if (++intentos < 20) setTimeout(previa, 6000); return; } cargar('bandeja-leer', true); }; setTimeout(previa, 12000);
    window.SAR_CorreosBandeja = { abrir, claveParaScript, porResponder };
})(window, document);
