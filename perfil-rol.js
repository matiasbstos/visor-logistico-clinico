/* Lectura del perfil de usuario (v21.358, DECISIONES 4.389).
   «No existe» solo vale si lo dice el servidor: con la conexión lenta, Firestore responde desde la copia local y un perfil
   que no está en esa copia parecía inexistente (un superadmin quedaba como operador, «Rol No Definido»).
   v21.368 (4.400): con varias pestañas abiertas, un «no existe» que dice venir del servidor también puede ser falso. Se confirma con una
   transacción, que siempre lee del servidor. leerDoc() hace lo mismo para otros documentos cuya ausencia tiene consecuencias. */
(function (root) {
    'use strict';
    const sirve = (s) => !!s && (s.exists() || !(s.metadata && s.metadata.fromCache));
    const rolDe = (s) => { const d = s && s.exists() ? s.data() || {} : {}; return String(d.rol || d.role || '').toLowerCase().trim(); };
    /** escuchar(ok, mal) → función para dejar de escuchar. Devuelve { primero, soltar }.
        primero: el primer perfil válido, o null si pasan `ms` sin respuesta o hay error.
        alCambiar(snap): si el perfil llega después de ese plazo, o si el servidor corrige el rol de la copia local. */
    function vigilar(escuchar, ms, alCambiar, confirmar) {
        let confirmando = false, intentos = 0, resuelto = false, rol = null, resolver, soltar = () => {}, vivo = true;
        const primero = new Promise(r => { resolver = r; });
        const reloj = setTimeout(() => { if (!resuelto) { resuelto = true; resolver(null); } }, ms);
        const sinNoticias = confirmar ? setTimeout(() => { if (!resuelto) comprobar(); }, Math.min(5000, ms / 2)) : 0;   /* la escucha también puede quedar muda */
        /* «no existe» no se da por bueno hasta confirmarlo; si no se puede confirmar, se reintenta y mientras tanto no se afirma nada */
        const comprobar = () => {
            if (confirmando || !vivo) return; confirmando = true;
            Promise.resolve().then(confirmar).then(s => { confirmando = false; aplicar(s); }, () => { confirmando = false; if (vivo && ++intentos < 6) setTimeout(comprobar, 2500); });
        };
        const ok = (s) => { if (!vivo || !sirve(s)) return; if (!s.exists() && confirmar) { comprobar(); return; } aplicar(s); };
        const aplicar = (s) => {
            if (!vivo) return;
            const nuevo = s.exists() ? rolDe(s) : '';
            if (!resuelto) { resuelto = true; clearTimeout(reloj); rol = nuevo; resolver(s); return; }
            if (rol !== nuevo) { rol = nuevo; alCambiar(s); }
        };
        const mal = (e) => { if (!vivo) return; console.warn('[Perfil] No se pudo leer el perfil:', (e && e.code) || e); if (!resuelto) { resuelto = true; clearTimeout(reloj); resolver(null); } };
        const un = escuchar(ok, mal); if (typeof un === 'function') soltar = un;
        return { primero, soltar: () => { vivo = false; clearTimeout(reloj); clearTimeout(sinNoticias); soltar(); } };
    }
    /** Lee directo del servidor (sin copia local). Sin conexión, falla: nunca responde «no existe» sin saberlo. */
    const delServidor = (fs, db, ref) => fs.runTransaction(db, (t) => t.get(ref), { maxAttempts: 2 });
    /** getDoc que confirma con el servidor antes de devolver «no existe», y que no se queda esperando: con otra pestaña del Visor detenida,
        getDoc puede no responder nunca (22-12-2026, «Copiar el código» no hacía nada). Pasado `ms`, se lee directo del servidor. */
    async function leerDoc(fs, db, ref, ms) {
        let reloj; const tarde = new Promise(r => { reloj = setTimeout(() => r(null), ms || 2500); });
        try { const s = await Promise.race([fs.getDoc(ref), tarde]); if (s && s.exists()) return s; } catch (e) { if (e && e.code === 'permission-denied') throw e; } finally { clearTimeout(reloj); }
        return delServidor(fs, db, ref);
    }
    const api = { vigilar, sirve, rolDe, leerDoc, delServidor };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SAR_PerfilRol = api;
})(typeof window !== 'undefined' ? window : globalThis);
