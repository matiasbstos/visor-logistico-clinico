/* Pie del menú lateral plegable (v21.357, DECISIONES 4.388). Cerrado por defecto; recuerda la elección en el equipo.
   No mueve ni recrea las opciones: solo muestra u oculta el bloque #pie-cuerpo. */
(function () {
    'use strict';
    const LS = 'sar_menu_pie';
    function iniciar() {
        const btn = document.getElementById('pie-mas'), cuerpo = document.getElementById('pie-cuerpo'), red = document.getElementById('pie-red');
        if (!btn || !cuerpo || btn.dataset.ok) return; btn.dataset.ok = '1';
        const poner = v => { cuerpo.hidden = !v; btn.setAttribute('aria-expanded', String(v)); };
        let abierto = false; try { abierto = localStorage.getItem(LS) === '1'; } catch (e) { /* sin almacenamiento */ }
        poner(abierto);
        btn.addEventListener('click', () => {
            const v = cuerpo.hidden; poner(v);
            try { localStorage.setItem(LS, v ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
        });
        const estado = () => { const si = navigator.onLine !== false; if (red) red.textContent = si ? 'En línea' : 'Sin conexión'; btn.classList.toggle('pie-sin-red', !si); };
        estado(); window.addEventListener('online', estado); window.addEventListener('offline', estado);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
