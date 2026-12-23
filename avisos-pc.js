/* ==========================================================================
   AVISOS EN EL COMPUTADOR (v21.367, DECISIONES 4.399)
   Aviso del sistema (Windows, Mac) y sonido cuando llega algo a «Correos por atender», aunque Chrome esté minimizado o mirando otra pestaña.
   Necesita que el Visor siga abierto en alguna pestaña y que la persona lo haya activado en ese equipo. No usa servidores: lo dispara la página.
   Muestra quién y el asunto; nunca el texto del correo. window.SAR_AvisosPC = { porAnunciar, mensaje, estado, alternar, encendido, avisar }   (las dos primeras son puras)
   ========================================================================== */
(function (window, document) {
    'use strict';
    const CLAVE = 'sar-avisos-pc', DICHOS = 'sar-correos-dichos-2';
    const corto = (s, n) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };

    /** Puro. Qué falta anunciar: respuestas a lo que preguntaste y correos que piden algo. ya = ids dichos; null = primera vez (se da todo por visto). Lo informativo no avisa. */
    function porAnunciar(casos, ya) {
        const l = (casos || []).filter(c => c && c.ultimo && c.ultimo.id && (c.respondieron || (c.estado === 'RESPONDER' && c.ultimo.dir !== 'ENVIADO')));
        const ids = l.map(c => c.ultimo.id), dichos = [...new Set([...ids, ...(ya || [])])].slice(0, 400);
        return { nuevos: ya ? l.filter(c => !ya.includes(c.ultimo.id)) : [], dichos };
    }
    /** Puro. Un solo aviso aunque lleguen varios. */
    function mensaje(nuevos) {
        const n = nuevos || []; if (!n.length) return null; const c = n[0], hoy = n.filter(x => x.prioridad === 1 && !x.respondieron).length;
        if (n.length === 1) return { titulo: c.respondieron ? `Te respondió ${corto(c.de, 40)}` : `${c.prioridad === 1 ? 'Para hoy: ' : 'Correo por responder: '}${corto(c.de, 40)}`, texto: corto(c.asunto, 100), tab: c.respondieron ? 'RESPONDIERON' : 'RESPONDER' };
        const todosR = n.every(x => x.respondieron);
        return { titulo: todosR ? `Te respondieron ${n.length} correos` : `${n.length} correos nuevos por atender`, texto: (hoy ? `${hoy} para hoy. ` : '') + corto(n.slice(0, 3).map(x => corto(x.de, 28)).join(', '), 90), tab: todosR ? 'RESPONDIERON' : 'RESPONDER' };
    }
    const api = { porAnunciar, mensaje };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (!document || !document.addEventListener) return;

    const leer = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, poner = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sin memoria local */ } };
    const hay = () => 'Notification' in window && window.isSecureContext;
    /** 'no' (este navegador no puede), 'bloqueado', 'apagado' o 'encendido'. */
    const estado = () => !hay() ? 'no' : Notification.permission === 'denied' ? 'bloqueado' : Notification.permission === 'granted' && leer(CLAVE) === 'on' ? 'encendido' : 'apagado';
    const encendido = () => estado() === 'encendido';
    const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };

    function irA(tab) { try { window.focus(); } catch (e) { /* lo decide el sistema */ } if (location.hash !== '#view-correos') location.hash = 'view-correos'; if (window.SAR_CorreosBandeja) window.SAR_CorreosBandeja.verTab(tab); }
    /** Un solo sonido: la campanilla del Visor si la página puede sonar; si no, el del sistema. Con los sonidos silenciados en el Visor, ninguno. */
    async function mostrar(m) {
        const S = window.SAR_Sonidos, activo = !S || S.estaActivo(), sono = activo && S ? S.tocar('notificacion') : false;
        const op = { body: m.texto, icon: 'assets/logo-sar.png', tag: 'sar-correos', renotify: true, silent: !activo || !!sono, lang: 'es-CL' };
        try { const n = new Notification(m.titulo, op); n.onclick = () => { irA(m.tab); n.close(); }; return true; }
        catch (e) { try { const r = await navigator.serviceWorker.ready; await r.showNotification(m.titulo, { ...op, data: { ir: '#view-correos' } }); return true; } catch (e2) { return false; } }   /* Android solo acepta la del service worker */
    }
    /** Lo llama la bandeja cada vez que lee el correo. */
    function avisar(casos) {
        let ya = null; try { ya = JSON.parse(leer(DICHOS) || 'null'); } catch (e) { /* se empieza de nuevo */ }
        const r = porAnunciar(casos, Array.isArray(ya) ? ya : null), m = mensaje(r.nuevos); poner(DICHOS, JSON.stringify(r.dichos)); if (!m) return;
        const mirando = document.visibilityState === 'visible' && document.hasFocus();
        if (encendido() && !mirando) mostrar(m); else if (window.SAR_Sonidos) window.SAR_Sonidos.tocar('notificacion');
        toast(m.titulo, m.texto, 'correo');   /* tipo propio: el aviso en pantalla no agrega un segundo sonido */
    }
    async function alternar() {
        const e = estado();
        if (e === 'encendido') { poner(CLAVE, 'off'); toast('Avisos apagados', 'Este computador ya no mostrará los correos nuevos.', 'info'); return estado(); }
        if (e === 'no') { toast('Este navegador no puede avisar', 'Usa Chrome o Edge en el computador.', 'warning'); return e; }
        if (e === 'bloqueado') { toast('Chrome tiene bloqueados los avisos', 'Toca el ícono a la izquierda de la dirección, permite «Notificaciones» y vuelve a intentarlo.', 'warning'); return e; }
        const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (p !== 'granted') { toast('No se activaron', 'Chrome necesita tu permiso para avisar.', 'warning'); return estado(); }
        poner(CLAVE, 'on'); await mostrar({ titulo: 'Avisos activados', texto: 'Así te avisará el Visor cuando llegue un correo por atender.', tab: 'RESPONDER' });
        return estado();
    }
    Object.assign(api, { estado, encendido, alternar, avisar }); window.SAR_AvisosPC = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
