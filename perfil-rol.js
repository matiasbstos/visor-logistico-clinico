/* Lectura del perfil de usuario (v21.358, DECISIONES 4.389).
   «No existe» solo vale si lo dice el servidor: con la conexión lenta, Firestore responde desde la copia local y un perfil
   que no está en esa copia parecía inexistente (un superadmin quedaba como operador, «Rol No Definido»). */
(function (root) {
    'use strict';
    const sirve = (s) => !!s && (s.exists() || !(s.metadata && s.metadata.fromCache));
    const rolDe = (s) => { const d = s && s.exists() ? s.data() || {} : {}; return String(d.rol || d.role || '').toLowerCase().trim(); };
    /** escuchar(ok, mal) → función para dejar de escuchar. Devuelve { primero, soltar }.
        primero: el primer perfil válido, o null si pasan `ms` sin respuesta o hay error.
        alCambiar(snap): si el perfil llega después de ese plazo, o si el servidor corrige el rol de la copia local. */
    function vigilar(escuchar, ms, alCambiar) {
        let resuelto = false, rol = null, resolver, soltar = () => {}, vivo = true;
        const primero = new Promise(r => { resolver = r; });
        const reloj = setTimeout(() => { if (!resuelto) { resuelto = true; resolver(null); } }, ms);
        const ok = (s) => {
            if (!vivo || !sirve(s)) return;
            const nuevo = s.exists() ? rolDe(s) : '';
            if (!resuelto) { resuelto = true; clearTimeout(reloj); rol = nuevo; resolver(s); return; }
            if (rol !== nuevo) { rol = nuevo; alCambiar(s); }
        };
        const mal = (e) => { if (!vivo) return; console.warn('[Perfil] No se pudo leer el perfil:', (e && e.code) || e); if (!resuelto) { resuelto = true; clearTimeout(reloj); resolver(null); } };
        const un = escuchar(ok, mal); if (typeof un === 'function') soltar = un;
        return { primero, soltar: () => { vivo = false; clearTimeout(reloj); soltar(); } };
    }
    const api = { vigilar, sirve, rolDe };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SAR_PerfilRol = api;
})(typeof window !== 'undefined' ? window : globalThis);
