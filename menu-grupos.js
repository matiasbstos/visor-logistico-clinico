/* Menú lateral por tarea (v21.370, DECISIONES 4.402). Ocho grupos, los mismos del Manual; uno abierto a la vez y el de la pantalla actual se abre solo.
   No crea ni mueve opciones: están en index.html. Si este archivo no carga, los grupos quedan abiertos.
   «Accesos» (arriba) se arma con las opciones del menú: mismo nombre, ícono y permiso; no es otra lista. window.SAR_MenuGrupos = { ACCESOS, sumar, abrir } */
(function (window, document) {
    'use strict';
    /* Lo de todos los días, en el orden del menú. Cada uno es un selector de una opción que ya existe en la barra. */
    const ACCESOS = ['#menu-oc-pdf', '[data-target="view-seguimiento-oc"]', '[data-target="view-inventario"]', '[data-target="view-ubicar"]', '[data-target="view-solicitudes-insumos"]', '[data-target="view-actas-entrega"]', '[data-target="view-bandejas"]', '[data-target="view-toma-inventario"]', '[data-target="view-punto-uso"]', '#menu-telefono'];
    /** Puro: suma los avisos de un grupo («9+» cuenta como 9). */
    const sumar = (textos) => (textos || []).reduce((a, t) => a + (parseInt(String(t), 10) || 0), 0);
    if (typeof module !== 'undefined' && module.exports) module.exports = { ACCESOS, sumar };
    if (!document || !document.querySelector) return;

    const LS = 'sar_menu_grupo', barra = () => document.getElementById('app-sidebar');
    const mostrada = (el) => window.getComputedStyle(el).display !== 'none';   /* solo la opción: su grupo puede estar cerrado */
    const grupos = () => [...document.querySelectorAll('#app-sidebar .menu-grupo')];

    function abrir(nombre, recordar) {
        grupos().forEach(g => { const si = g.dataset.grupo === nombre; g.classList.toggle('mg-abierto', si); const t = g.querySelector('.sidebar-group-title'); if (t) t.setAttribute('aria-expanded', String(si)); });
        if (recordar) { try { localStorage.setItem(LS, nombre || ''); } catch (e) { /* sin almacenamiento */ } }
    }
    const deVista = (hash) => { const v = String(hash || '').replace('#', '').split('?')[0]; if (!v) return ''; const l = [...document.querySelectorAll(`#app-sidebar .menu-grupo .menu-item[data-target="${window.CSS && CSS.escape ? CSS.escape(v) : v}"]`)], a = l.find(x => x.classList.contains('active')) || l.find(mostrada); return a ? a.closest('.menu-grupo').dataset.grupo : ''; };
    /** Suma de avisos en el título, y grupos sin nada que mostrar para ese rol fuera del menú. */
    function repasar() {
        grupos().forEach(g => {
            g.classList.toggle('mg-vacio', ![...g.querySelectorAll('.menu-item')].some(mostrada));
            const n = sumar([...g.querySelectorAll('.home-badge')].filter(b => mostrada(b) && mostrada(b.closest('.menu-item'))).map(b => b.textContent)), c = g.querySelector('.mg-num');
            if (c) { c.hidden = !n; const t = n > 99 ? '99+' : String(n); if (c.textContent !== t) c.textContent = t; }
        });
    }
    function llenarAccesos() {
        const m = document.getElementById('quick-access-menu'); if (!m) return; m.textContent = '';
        ACCESOS.forEach(sel => {
            const o = document.querySelector('#app-sidebar ' + sel); if (!o || !mostrada(o)) return;
            const b = document.createElement('button'), ic = o.querySelector('i'); b.type = 'button'; b.setAttribute('role', 'menuitem');
            const i = document.createElement('i'); i.className = ic ? ic.className : ''; b.append(i, document.createTextNode(o.dataset.title || o.textContent.trim()));
            b.addEventListener('click', () => o.click()); m.appendChild(b);
        });
    }
    function iniciar() {
        const s = barra(); if (!s || s.dataset.grupos) return; s.dataset.grupos = '1';
        grupos().forEach(g => {
            g.classList.add('mg-listo');
            g.querySelector('.sidebar-group-title').addEventListener('click', () => {
                if (s.classList.contains('collapsed')) { const t = document.getElementById('sidebar-toggle-btn'); if (t) t.click(); abrir(g.dataset.grupo, true); return; }   /* plegada: se abre la barra en ese grupo */
                abrir(g.classList.contains('mg-abierto') ? '' : g.dataset.grupo, true);
            });
        });
        let guardado = ''; try { guardado = localStorage.getItem(LS) || ''; } catch (e) { /* sin almacenamiento */ }
        abrir(deVista(window.location.hash) || guardado);
        const seguir = () => { const g = deVista(window.location.hash); if (g) abrir(g); };
        window.addEventListener('hashchange', () => setTimeout(seguir, 60));
        repasar(); const ob = new MutationObserver(repasar);
        s.querySelectorAll('.menu-grupo .home-badge').forEach(b => ob.observe(b, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] }));
        new MutationObserver(() => { repasar(); seguir(); }).observe(document.body, { attributes: true, attributeFilter: ['data-user-role'] });
        const q = document.getElementById('btn-quick-access'); if (q) { q.addEventListener('click', llenarAccesos, true); llenarAccesos(); }
    }
    window.SAR_MenuGrupos = { ACCESOS, sumar, abrir };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
