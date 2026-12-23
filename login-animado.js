/* ==========================================================================
   LOGIN ANIMADO (v20.48)
   Solo presentación: un panel de marca que se desliza entre "Ingresar" y
   "Recuperar acceso". La autenticación sigue en script.js (form-login y
   forgot-pwd-link no cambian); aquí el formulario de recuperación reutiliza ese
   mismo enlace, así que el envío del correo es idéntico al de antes.
   ========================================================================== */
(function (window, document) {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const shell = $('lg-shell'); if (!shell) return;
    const ing = $('lg-ingreso'), rec = $('lg-recuperar');

    function modo(m) {
        shell.dataset.modo = m;
        const enRec = m === 'recuperar';
        ing.setAttribute('aria-hidden', String(enRec)); rec.setAttribute('aria-hidden', String(!enRec));
        ing.inert = enRec; rec.inert = !enRec;
        // lleva el correo escrito de un lado al otro
        if (enRec) { const e = $('login-email').value.trim(); if (e && !$('reset-email').value) $('reset-email').value = e; }
        else { const e = $('reset-email').value.trim(); if (e && !$('login-email').value) $('login-email').value = e; }
        if (window.SAR_Login) window.SAR_Login.limpiar();
        setTimeout(() => { const f = enRec ? $('reset-email') : $('login-email'); if (f) f.focus({ preventScroll: true }); }, 380);
    }
    rec.inert = true;
    $('lg-ir-recuperar').addEventListener('click', () => modo('recuperar'));
    $('lg-ir-recuperar-m').addEventListener('click', (e) => { e.preventDefault(); modo('recuperar'); });
    $('lg-ir-ingreso').addEventListener('click', () => modo('ingreso'));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shell.dataset.modo === 'recuperar' && $('login-view').style.display !== 'none') modo('ingreso'); });
    $('form-recuperar').addEventListener('submit', (e) => {
        e.preventDefault();
        const email = $('reset-email').value.trim();
        if (!email) { window.SAR_Login.error('Escriba su correo institucional.'); return; }
        $('login-email').value = email;               // el manejador existente lee este campo
        $('forgot-pwd-link').click();                 // valida, envía y muestra el aviso
    });
    $('lg-ir-ingreso-m').addEventListener('click', (e) => { e.preventDefault(); modo('ingreso'); });
    // El punto verde orbita mientras se valida; script.js avisa cuando llega la respuesta (tope 15 s por si nunca llega)
    let t, tEntrar, dentro = false; const vista = $('login-view'), cajas = () => [$('lg-error'), $('lg-error-rec')];
    function limpiar() { shell.classList.remove('lg-mal'); cajas().forEach(c => { if (c) { c.hidden = true; c.textContent = ''; } }); }
    function cargando() { limpiar(); shell.classList.add('lg-cargando'); clearTimeout(t); t = setTimeout(listo, 15000); }
    function listo() { clearTimeout(t); shell.classList.remove('lg-cargando'); }
    window.SAR_Login = {
        listo, limpiar,
        /** Muestra el error dentro del formulario que está a la vista y deja el cursor donde se corrige. */
        error(texto) { clearTimeout(tEntrar); vista.classList.remove('lg-ok', 'lg-espera'); vista.style.display = 'flex'; listo(); const rec2 = shell.dataset.modo === 'recuperar', c = rec2 ? $('lg-error-rec') : $('lg-error'); if (c) { c.textContent = texto; c.hidden = false; } void shell.offsetWidth; shell.classList.add('lg-mal'); const f = rec2 ? $('reset-email') : $('login-pwd'); if (f) f.focus({ preventScroll: true }); },
        /** Sesión válida: el hexágono crece y la entrada se desvanece con la app ya cargando debajo. */
        entrar() { dentro = true; listo(); limpiar(); clearTimeout(tEntrar); if (vista.style.display === 'none') { vista.classList.remove('lg-espera', 'lg-ok'); return; } if (vista.classList.contains('lg-espera')) { vista.classList.remove('lg-espera', 'lg-ok'); vista.style.display = 'none'; return; } vista.classList.add('lg-ok'); tEntrar = setTimeout(() => { if (vista.classList.contains('lg-ok')) { vista.style.display = 'none'; vista.classList.remove('lg-ok'); } }, 240); },
        /** Sin sesión: se ve el formulario de ingreso, nunca invisible ni bloqueado. */
        pedir() { clearTimeout(tEntrar); listo(); limpiar(); vista.classList.remove('lg-ok', 'lg-espera'); vista.style.display = 'flex'; if (shell.dataset.modo === 'recuperar') modo('ingreso'); if (dentro) { dentro = false; const p = $('login-pwd'); if (p) p.value = ''; } }
    };
    setTimeout(() => { if (vista.style.display !== 'none') vista.classList.remove('lg-espera'); }, 3000);   // si Firebase no responde, igual se puede entrar
    $('form-login').addEventListener('submit', cargando);
    $('forgot-pwd-link').addEventListener('click', cargando);
    // #forgot-pwd-link (oculto) conserva el envío del correo; lo dispara el formulario de Recuperar acceso
})(window, document);
