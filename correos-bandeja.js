/* ==========================================================================
   CORREOS POR ATENDER (v21.362) — la bandeja de compras.sar ordenada por lo que hay que hacer.
   Lee los hilos de los últimos 30 días con el mismo script de la Bitácora (acción «bandeja», clave aparte), los clasifica con correo-lectura.js
   y deja marcar cada uno: resuelto, esperando a otro o recordar mañana. Solo lectura del correo: nunca envía, borra ni marca nada en Gmail.
   Firestore: Bandeja_Correo/config { token } y Bandeja_Correo/{hilo} { estado, hastaMsg, fecha, nota, por, en } — solo administradores (firestore.rules).
   Interfaz pública: window.SAR_CorreosBandeja, al final del archivo.
   ========================================================================== */
(function (window, document) {
    'use strict';
    const L = () => window.SAR_CorreoLectura, fs = () => window.firebaseFirestore, db = () => window.firebaseDb, root = () => document.getElementById('cb-root');
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
    const COL = 'Bandeja_Correo', CUENTA = 'compras.sar@cormumel.cl', CADA_MS = 5 * 60000;
    const esAdmin = () => ['admin', 'superadmin', 'administrador', 'global'].includes(String((document.body && document.body.dataset.userRole) || '').toLowerCase());
    const TABS = [['RESPONDER', 'Por responder'], ['RESPONDIERON', 'Te respondieron'], ['ESPERANDO', 'Esperando respuesta'], ['INFORMATIVO', 'Informativos'], ['HECHO', 'Al día']];
    const VACIO = { RESPONDER: ['Nada por responder', 'Cuando llegue un correo que te pida algo, aparecerá aquí.'], RESPONDIERON: ['Sin respuestas nuevas', 'Cuando contesten algo que preguntaste, aparece aquí y suena la campana.'], ESPERANDO: ['No esperas a nadie', 'Aquí quedan los correos en que preguntaste algo y falta la respuesta.'], INFORMATIVO: ['Sin correos informativos', ''], HECHO: ['Nada aquí todavía', 'Quedan los que marcas como resueltos y los que ya respondiste.'] };
    let hilos = null, marcas = {}, casos = [], ultima = '', tab = 'RESPONDER', q = '', sel = null, cargando = false, estado = '', token = '', dir = '', timer = null, repintar = false;

    const hoy = () => L().dia(new Date().toISOString());
    const enTab = (c, t) => t === 'RESPONDIERON' ? c.respondieron : grupo(c) === t;
    const grupo = (c) => c.estado === 'RESUELTO' || c.estado === 'AL_DIA' ? 'HECHO' : c.estado;
    const fecha = (iso) => { const d = new Date(iso), x = L().dia(iso); if (!x) return ''; const h = d.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }); return x === hoy() ? h : x === L().sumaDia(hoy(), -1) ? 'ayer ' + h : x.slice(8, 10) + '-' + x.slice(5, 7); };
    const fechaDia = (x) => x === hoy() ? 'hoy' : x === L().sumaDia(hoy(), 1) ? 'mañana' : `${x.slice(8, 10)}-${x.slice(5, 7)}-${x.slice(0, 4)}`;
    const hace = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return isNaN(m) ? '' : m < 1 ? 'recién' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.floor(m / 60)} h` : `hace ${Math.floor(m / 1440)} d`; };
    const gmail = (h) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(CUENTA)}#all/${encodeURIComponent(h)}`;
    const nuevaClave = () => { const a = new Uint8Array(24); window.crypto.getRandomValues(a); return [...a].map(x => x.toString(16).padStart(2, '0')).join(''); };

    /* confirma con el servidor: un «no existe» falso haría crear otra clave y cortaría la conexión con el script */
    async function leerConfig() { const ref = fs().doc(db(), COL, 'config'), s = await (window.SAR_PerfilRol ? window.SAR_PerfilRol.leerDoc(fs(), db(), ref) : fs().getDoc(ref)); const d = (s.exists() && s.data()) || {}; token = d.token || ''; dir = esScript(d.url) ? d.url : ''; return token; }
    const esScript = (u) => /^https:\/\/script\.google\.com\//.test(String(u || ''));
    /** La dirección a la que viaja la clave se guarda junto a ella, donde solo escribe un administrador. */
    async function guardarUrl(url) { if (!esAdmin() || !esScript(url)) return; try { await fs().setDoc(fs().doc(db(), COL, 'config'), { url }, { merge: true }); dir = url; } catch (e) { /* sin regla publicada: la bandeja lo avisa */ } }
    /** Clave de la bandeja para pegar en el script. Se crea una sola vez. '' si no es administrador o falta publicar la regla. */
    async function claveParaScript() { if (!esAdmin()) return ''; try { if (await leerConfig()) return token; token = nuevaClave(); await fs().setDoc(fs().doc(db(), COL, 'config'), { token }, { merge: true }); return token; } catch (e) { return ''; } }
    async function pedir(accion) {
        if (!dir) return { estado: 'sin_script' };
        const r = await fetch(dir, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, accion }) }), j = await r.json();
        return j && j.ok && Array.isArray(j.hilos) ? { estado: 'ok', ...j } : { estado: j && j.error === 'token' ? 'sin_activar' : 'error' };
    }
    /** Le cuenta al script qué está resuelto o en espera, para que el resumen diario no lo repita. Sin notas ni textos. Si falla, se reintenta en la próxima lectura. */
    let tMarcas = null, marcasDichas = '';
    function avisarMarcas() {
        clearTimeout(tMarcas); tMarcas = setTimeout(async () => {
            if (!token || !dir || !hilos) return; const vivos = new Set(hilos.map(h => h.hilo)), m = {}; Object.entries(marcas).forEach(([k, x]) => { if (vivos.has(k)) m[k] = { estado: x.estado || '', hastaMsg: x.hastaMsg || '', fecha: x.fecha || '', prioridad: x.prioridad || 0, revisar: x.revisar || '', desde: x.desde || '', visto: x.visto || '' }; });
            const s = JSON.stringify(m); if (s === marcasDichas) return;
            try { const r = await fetch(dir, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, accion: 'bandeja-marcas', marcas: m }) }), j = await r.json(); if (j && j.ok) marcasDichas = s; } catch (e) { /* se reintenta */ }
        }, 3000);
    }
    function armar() { const S = window.SAR_SeguimientoOC, entre = S && S.habilesEntre ? S.habilesEntre : null; casos = L().ordenar((hilos || []).filter(x => (x.mensajes || []).length).map(x => L().analizarHilo(x, new Date().toISOString(), marcas[x.hilo], { entre }))); avisar(); }
    const porResponder = () => (hilos ? { n: casos.filter(c => c.estado === 'RESPONDER').length, urgentes: casos.filter(c => c.estado === 'RESPONDER' && c.urgente).length, hoy: casos.filter(c => c.estado === 'RESPONDER' && (c.prioridad === 1 || c.paraHoy)).length } : null);
    function avisar() { const b = document.getElementById('cb-badge'), p = porResponder(); if (b) { b.textContent = p && p.n ? String(p.n) : ''; b.style.display = p && p.n ? '' : 'none'; } window.dispatchEvent(new CustomEvent('sar-avisos')); anunciar(); }
    /** Cada correo nuevo se anuncia una sola vez por equipo (avisos-pc.js); después queda en la campana, en el menú y en Inicio. */
    function anunciar() { if (hilos && window.SAR_AvisosPC) window.SAR_AvisosPC.avisar(casos); }
    const avisos = () => (hilos ? L().avisosDe(casos) : { responder: [], respondieron: [], insistir: [], total: 0 });

    async function cargar(accion, callado) {
        if (cargando) return; if (!esAdmin()) { vaciar(); return; } cargando = true; if (!callado) pintar();
        try {
            if (!token || !dir) await leerConfig();
            if (!token) estado = 'sin_activar';
            else {
                const [r, m] = await Promise.all([pedir(accion), fs().getDocs(fs().collection(db(), COL))]);
                marcas = {}; m.forEach(d => { if (d.id !== 'config') marcas[d.id] = d.data(); });
                estado = r.estado; if (r.estado === 'ok') { hilos = r.hilos; ultima = r.ultima; armar(); avisarMarcas(); }
            }
        } catch (e) { estado = e && e.code === 'permission-denied' ? 'sin_regla' : 'error'; }
        cargando = false; pintar();
    }
    /** Al salir o cambiar de usuario no queda ningún correo en memoria ni en la página. */
    function vaciar() { hilos = null; marcas = {}; casos = []; token = ''; dir = ''; sel = null; q = ''; estado = ''; ultima = ''; cargando = false; if (timer) { clearInterval(timer); timer = null; } const r = root(); if (r) r.innerHTML = ''; avisar(); }
    async function marcar(c, est, txt, extra) {
        const m0 = marcas[c.hilo] || {}, d = { estado: est, hastaMsg: c.ultimo.id, fecha: '', nota: c.nota || '', prioridad: m0.prioridad || 0, desde: m0.desde || '', revisar: est === 'REABRIR' ? '' : m0.revisar || '', visto: c.ultimo.id, ...(extra || {}), por: (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '', en: new Date().toISOString() }, antes = marcas[c.hilo];
        marcas[c.hilo] = d; armar(); siguiente(c.hilo); pintar();
        try { await fs().setDoc(fs().doc(db(), COL, c.hilo), d); avisarMarcas(); toast(txt, c.asunto.slice(0, 90), 'success'); } catch (e) { if (antes) marcas[c.hilo] = antes; else delete marcas[c.hilo]; armar(); pintar(); toast('No se guardó', 'Revisa la conexión y vuelve a intentarlo.', 'error'); }
    }
    /** Cambia prioridad, fecha de revisión o «visto» sin tocar el estado del hilo. */
    async function ajustar(c, cambio, txt) {
        const antes = marcas[c.hilo], d = { estado: '', hastaMsg: '', fecha: '', nota: '', ...(antes || {}), ...cambio, por: (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '', en: new Date().toISOString() };
        marcas[c.hilo] = d; armar(); pintar();
        try { await fs().setDoc(fs().doc(db(), COL, c.hilo), d); avisarMarcas(); if (txt) toast(txt, c.asunto.slice(0, 90), 'success'); } catch (e) { if (txt) { if (antes) marcas[c.hilo] = antes; else delete marcas[c.hilo]; armar(); pintar(); toast('No se guardó', 'Revisa la conexión y vuelve a intentarlo.', 'error'); } }
    }
    const visibles = () => casos.filter(c => (q.trim() ? true : enTab(c, tab)) && L().coincide(c, q));
    function siguiente(h) { const v = visibles(); sel = v.some(x => x.hilo === h) ? h : null; }

    const AVISO = {
        sin_activar: ['Falta activar la bandeja', 'Se activa una sola vez en el script de Google. «Copiar el código» lo entrega con las claves ya puestas: pégalo en script.google.com con la cuenta de compras, ejecuta «instalar» y publica una nueva versión.', true],
        sin_script: ['Falta conectar el correo', 'Primero configura la dirección del script de la Bitácora de órdenes.', true], sin_regla: ['Falta un permiso en Firebase', 'Publica las reglas de Firestore de esta versión y vuelve a entrar.', false], error: ['No se pudo leer el correo', 'Se muestra lo último que se alcanzó a leer. Prueba con «Buscar ahora».', false]
    };
    function fila(c) {
        const resp = c.estado === 'RESPONDER', marca = c.respondieron && tab !== 'RESPONDIERON' ? ['azul', 'Te respondieron'] : c.vencido && resp ? ['rojo', 'Plazo vencido'] : c.atrasado ? ['rojo', 'Atrasado: era para el ' + fechaDia(c.revisar)] : resp && c.plazo ? [c.plazo <= L().sumaDia(hoy(), 1) ? 'rojo' : 'ambar', 'Vence ' + fechaDia(c.plazo)] : resp && c.paraHoy ? ['ambar', 'Para hoy'] : c.insistir ? ['ambar', 'Insistir'] : null;
        return `<li><button type="button" class="cb-fila" data-h="${esc(c.hilo)}" aria-current="${sel === c.hilo ? 'true' : 'false'}">
            <span class="cb-f1"><b>${esc(c.estado === 'ESPERANDO' && c.ultimo.dir === 'ENVIADO' ? 'A ' + L().nombreDe(String(c.ultimo.para || '').split(',')[0]) : c.de)}</b><time>${esc(fecha(c.ultimo.fecha))}</time></span>
            <span class="cb-pide">${esc(c.pide || c.asunto)}</span>
            <span class="cb-f3">${marca ? `<em class="cb-m cb-m--${esc(marca[0])}">${esc(marca[1])}</em>` : ''}${!marca && c.revisar ? `<span>Revisar ${esc(fechaDia(c.revisar))}</span>` : ''}<span>${esc(c.tema.txt)}</span>${c.ocs[0] ? `<span>OC ${esc(c.ocs[0])}${c.ocs.length > 1 ? ` y ${esc(c.ocs.length - 1)} más` : ''}</span>` : ''}</span></button></li>`;
    }
    /** «Por responder» se muestra en 4 grupos (Eisenhower). «Puede esperar» parte plegado para no agobiar. */
    let esperaAbierta = false;
    function listaHTML(v) {
        if (q.trim() || tab !== 'RESPONDER') return `<ul class="cb-lista">${v.slice(0, 80).map(fila).join('')}</ul>`;
        return `<div class="cb-lista">${L().PRIORIDADES.map(p => { const l = v.filter(c => c.prioridad === p.n); if (!l.length) return ''; const filas = `<ul>${l.map(fila).join('')}</ul>`, tit = `<b>${esc(p.t)}</b> <em>${esc(l.length)}</em><small>${esc(p.x)}</small>`;
            return p.n === 4 && l.length > 1 && v.length > l.length ? `<details class="cb-g cb-g--4" id="cb-espera"${esperaAbierta || l.some(c => c.hilo === sel) ? ' open' : ''}><summary>${tit}</summary>${filas}</details>` : `<section class="cb-g cb-g--${esc(p.n)}"><h2>${tit}</h2>${filas}</section>`; }).join('')}</div>`;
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
            ${c.estado === 'RESPONDER' ? `<div class="cb-prio"><fieldset><legend>Prioridad${c.manual ? '' : ' sugerida'}</legend>${L().PRIORIDADES.map(p => `<button type="button" data-p="${esc(p.n)}" aria-pressed="${c.prioridad === p.n ? 'true' : 'false'}" title="${esc(p.x)}">${esc(p.t)}</button>`).join('')}</fieldset><label>Revisar antes del<input type="date" id="cb-rev" value="${esc(c.revisar)}"></label></div>` : ''}
            <label class="cb-nota">Nota<input type="text" id="cb-nota" maxlength="200" value="${esc(c.nota)}" placeholder="Ej.: llamé al proveedor, entrega el viernes"></label>
            <h3>Conversación</h3><ol class="cb-conv">${[...c.mensajes].reverse().map((m, i) => `<li class="${m.dir === 'ENVIADO' ? 'cb-yo' : ''}"><details${i < 2 ? ' open' : ''}><summary><b>${esc(m.dir === 'ENVIADO' ? 'Compras SAR' : L().nombreDe(m.de))}</b><time>${esc(fecha(m.fecha))}</time></summary><p>${esc(String(m.texto || '').replace('[[REENVIADO]]', '\nCorreo reenviado:\n'))}</p>${(m.adjuntos || []).length ? `<small><i class="ph-bold ph-paperclip"></i> ${esc(m.adjuntos.join(', '))}</small>` : ''}</details></li>`).join('')}</ol></article>`;
    }
    /** Botón para recibir el aviso en el computador (avisos-pc.js). */
    function avisoPC() {
        const A = window.SAR_AvisosPC, e = A ? A.estado() : 'no'; if (e === 'no') return '';
        return `<button type="button" class="btn btn-outline" id="cb-pc" aria-pressed="${e === 'encendido' ? 'true' : 'false'}" title="${e === 'encendido' ? 'Tocar para apagarlos en este equipo' : 'Aviso con sonido aunque Chrome esté minimizado'}"><i class="ph-bold ${e === 'encendido' ? 'ph-bell-ringing' : 'ph-bell'}"></i> ${e === 'encendido' ? 'Avisos activados' : e === 'bloqueado' ? 'Avisos bloqueados' : 'Avisarme en este equipo'}</button>`;
    }
    function pintar() {
        const r = root(); if (!r) return;
        if (document.activeElement && document.activeElement.id === 'cb-nota' && r.contains(document.activeElement)) { repintar = true; return; }   /* no se borra lo que se está escribiendo */
        repintar = false; const n = (t) => casos.filter(c => enTab(c, t)).length, v = visibles(), c = casos.find(x => x.hilo === sel) || null, a = AVISO[estado], foco = document.activeElement && document.activeElement.id === 'cb-q';
        r.innerHTML = `<div class="cb-cab"><div><h1>Correos por atender</h1><p>${esc(cargando ? 'Revisando el correo…' : ultima ? 'Revisado ' + hace(ultima) + '. Se actualiza solo cada 15 minutos.' : 'Bandeja de ' + CUENTA)}</p></div>${/* guardian-ok: avisoPC() solo arma textos fijos */ avisoPC()}<button type="button" class="btn btn-primary" id="cb-act"${cargando ? ' disabled' : ''}><i class="ph-bold ph-arrows-clockwise"></i> ${cargando ? 'Buscando…' : 'Buscar ahora'}</button></div>
            ${a ? `<div class="cb-aviso" role="status"><div><b>${esc(a[0])}</b><p>${esc(a[1])}</p></div>${a[2] ? '<button type="button" class="btn btn-outline" id="cb-conf">Configurar</button>' : ''}</div>` : ''}
            ${hilos ? `<div class="cb-barra"><div class="cb-tabs" role="group" aria-label="Estado">${TABS.map(([k, t]) => `<button type="button" data-t="${esc(k)}" aria-pressed="${!q.trim() && tab === k ? 'true' : 'false'}">${esc(t)} <b>${esc(n(k))}</b></button>`).join('')}</div>
                <label class="cb-busca"><i class="ph-bold ph-magnifying-glass"></i><input type="search" id="cb-q" value="${esc(q)}" placeholder="Buscar por orden, proveedor, guía o palabra" aria-label="Buscar en los correos"></label></div>
            <div class="cb-dos${c ? ' cb-dos--abierta' : ''}">${v.length ? /* guardian-ok: listaHTML() escapa cada dato */ listaHTML(v) : `<div class="cb-lista cb-vacio"><b>${esc(q.trim() ? 'Ningún correo coincide' : VACIO[tab][0])}</b><p>${esc(q.trim() ? 'Se busca en los últimos 30 días.' : VACIO[tab][1])}</p></div>`}${/* guardian-ok: ficha() escapa cada dato */ ficha(c)}</div>` : cargando ? '<p class="cb-cargando">Leyendo los correos de los últimos 30 días…</p>' : ''}`;
        if (window.SAR_Manual && window.SAR_Manual.botones && window.location.hash === '#view-correos') window.SAR_Manual.botones();   /* al redibujar se perdía «¿Cómo se usa?» */
        const id = (x) => document.getElementById(x), on = (e, ev, f) => { if (e) e.addEventListener(ev, f); };
        on(id('cb-act'), 'click', () => cargar('bandeja')); on(id('cb-pc'), 'click', () => window.SAR_AvisosPC.alternar().then(pintar)); on(id('cb-conf'), 'click', () => window.SAR_Bitacora && window.SAR_Bitacora.configurar()); on(id('cb-cerrar'), 'click', () => { sel = null; pintar(); });
        const iq = id('cb-q'); if (iq) { if (foco) { iq.focus(); iq.setSelectionRange(q.length, q.length); } on(iq, 'input', () => { q = iq.value; sel = null; pintar(); }); }
        r.querySelectorAll('[data-t]').forEach(b => on(b, 'click', () => { tab = b.dataset.t; q = ''; sel = null; pintar(); }));
        r.querySelectorAll('[data-h]').forEach(b => on(b, 'click', () => { sel = b.dataset.h; const el = casos.find(x => x.hilo === sel); if (el && el.respondieron) ajustar(el, { visto: el.ultimo.id }); else pintar(); const f = r.querySelector('.cb-ficha'); if (f && window.innerWidth < 1100) { f.scrollIntoView({ block: 'start' }); } }));
        r.querySelectorAll('[data-oc]').forEach(b => on(b, 'click', () => { window.location.hash = 'view-seguimiento-oc'; if (window.SAR_SeguimientoOC && window.SAR_SeguimientoOC.abrirCuando) window.SAR_SeguimientoOC.abrirCuando(b.dataset.oc.toLowerCase()); }));
        if (c) {
            r.querySelectorAll('[data-p]').forEach(b => on(b, 'click', () => ajustar(c, { prioridad: Number(b.dataset.p), revisar: '', desde: hoy() }, 'Prioridad: ' + b.textContent)));
            on(id('cb-rev'), 'change', () => { const v2 = id('cb-rev').value; if (!v2 || v2 >= hoy()) ajustar(c, { revisar: v2 }, v2 ? 'Revisar antes del ' + fechaDia(v2) : 'Fecha automática'); else toast('Elige hoy o un día posterior', '', 'warning'); });
            r.querySelectorAll('[data-m]').forEach(b => on(b, 'click', () => { const k = b.dataset.m, nota = (id('cb-nota') || {}).value || ''; marcar({ ...c, nota }, k, { RESUELTO: 'Marcado como resuelto', ESPERANDO: 'Queda esperando a otro', POSPUESTO: 'Te lo recuerdo mañana', REABRIR: 'De vuelta en pendientes' }[k], k === 'POSPUESTO' ? { fecha: L().sumaDia(hoy(), 1) } : null); }));
            const nt = id('cb-nota'); on(nt, 'blur', (e) => {
                const va = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('button, a') : null; if (va && va.closest('[data-m]')) return; const v2 = nt.value;
                setTimeout(() => { if (v2 !== c.nota) ajustar(c, { nota: v2 }, 'Nota guardada'); else if (repintar) pintar(); }, va ? 250 : 0);   /* el clic que saca del campo se cumple antes de repintar */
            });
        }
    }
    function abrir() {
        if (!esAdmin()) { const r = root(); if (r) r.innerHTML = '<div class="cb-aviso"><div><b>Solo para administradores</b><p>La bandeja muestra los correos completos de la cuenta de compras.</p></div></div>'; return; }
        pintar(); cargar('bandeja-leer', !!hilos).then(() => { if (estado === 'ok' && (!ultima || Date.now() - new Date(ultima) > 20 * 60000)) cargar('bandeja', true); });
        reloj();
    }
    /** Revisa cada 5 minutos aunque estés en otra pantalla: es lo que mantiene al día la campana. Con Chrome minimizado solo revisa si pediste avisos en el computador. */
    async function enFondo() {
        if (cargando || !token || !dir) return;
        try { const r = await pedir('bandeja-leer'); if (r.estado === 'ok' && r.ultima !== ultima) await cargar('bandeja-leer', true); } catch (e) { /* sin conexión: se reintenta en 5 minutos */ }   /* sin cambios no se lee Firestore */
    }
    function reloj() {
        if (!timer) timer = setInterval(() => { if (document.visibilityState !== 'visible') { if (window.SAR_AvisosPC && window.SAR_AvisosPC.encendido()) enFondo(); return; }
            if ((estado === 'ok' || estado === 'error') && !cargando && !(document.activeElement && /^cb-(q|nota)$/.test(document.activeElement.id))) cargar('bandeja-leer', true); }, CADA_MS);
    }
    /* Conteo del menú y de Inicio: una lectura en segundo plano, solo para administradores y sin apurar la carga de la página. */
    let intentos = 0; const previa = () => { if (hilos || cargando) return; if (!esAdmin() || !fs() || !db() || !(window.firebaseAuth && window.firebaseAuth.currentUser)) { if (++intentos < 20) setTimeout(previa, 6000); return; } cargar('bandeja-leer', true); reloj(); }; setTimeout(previa, 12000);
    window.SAR_CorreosBandeja = { abrir, guardarUrl, vaciar, claveParaScript, porResponder, avisos, verTab: (t) => { tab = t; q = ''; sel = null; if (hilos) pintar(); } };
})(window, document);
