/* ==========================================================================
   MANUAL DEL VISOR (v21.315, 4.350): índice de guías + guía paso a paso con capturas, y botón «¿Cómo se usa?»
   en cada vista que tenga guía. El contenido está en manual/guias.js. Las capturas (manual/img/) NO van en el
   precache: se cargan al abrir la guía (loading="lazy"). Solo lectura: no toca datos.
   ========================================================================== */
(function (w, d) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const guias = () => w.SAR_ManualGuias || [];
    const porId = (id) => guias().find(g => g.id === id);
    const porVista = (v) => guias().find(g => (g.vistas || []).indexOf(v) >= 0);
    const raiz = () => d.getElementById('manual-root');
    const NOTA = 'Imagen con datos de ejemplo';
    const img = (src, cls, alt) => src ? `<img src="manual/img/${esc(src)}" loading="lazy" decoding="async" alt="${esc(alt)}"${cls ? ` class="${cls}"` : ''} onerror="this.parentNode.style.display='none'">` : '';
    function indice() {
        const r = raiz(); if (!r) return;
        r.innerHTML = `<div class="man-wrap"><h2>Manual del Visor</h2><p class="man-sub">Elige una función y sigue los pasos. Las imágenes usan datos de ejemplo.</p>
          <div class="man-grid">${guias().map(g => `<button type="button" class="man-card" data-g="${esc(g.id)}"><b>${esc(g.titulo)}</b><span>${esc(g.resumen)}</span>${g.movil ? '<br><small>Sirve en el teléfono</small>' : ''}</button>`).join('')}</div></div>`;
        r.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => guia(b.dataset.g)));
    }
    function guia(id) {
        const g = porId(id), r = raiz(); if (!g || !r) return indice();
        r.innerHTML = `<div class="man-wrap"><button type="button" class="man-volver" data-x="v">← Todas las guías</button><h2>${esc(g.titulo)}</h2><p class="man-sub">${esc(g.resumen)}</p>
          <ol class="man-pasos">${g.pasos.map((p, i) => `<li class="man-paso"><span class="man-num" aria-hidden="true">${esc(i + 1)}</span><div class="man-cu"><h3>${esc(p.t)}</h3><p>${esc(p.x)}</p>${(p.img || p.img390) ? `<div class="man-imgs">${/* guardian-ok: img() escapa todo con esc() */ img(p.img, '', 'Paso ' + (i + 1) + ': ' + p.t)}${/* guardian-ok: img() escapa todo con esc() */ img(p.img390, 'man-m', 'Paso ' + (i + 1) + ' en el teléfono')}</div><p class="man-nota">${esc(NOTA)}</p>` : ''}</div></li>`).join('')}</ol></div>`;
        r.querySelector('[data-x="v"]').addEventListener('click', indice);
        r.scrollIntoView && r.scrollIntoView({ block: 'start' });
    }
    function vistaActual() { const s = Array.prototype.find.call(d.querySelectorAll('.view-section'), x => x.style.display !== 'none' && w.getComputedStyle(x).display !== 'none'); return s ? s.id : ''; }
    function abrir(id) {
        w.__manualGuia = id || '';
        if (location.hash !== '#view-manual') location.hash = '#view-manual'; else mostrar();
    }
    function mostrar() { const id = w.__manualGuia; w.__manualGuia = ''; if (id && porId(id)) guia(id); else indice(); }
    function ayuda() { const g = porVista(vistaActual()); abrir(g ? g.id : ''); }
    function botones() {
        const v = vistaActual(), g = porVista(v), s = v && d.getElementById(v); if (!g || !s || s.querySelector('.man-btn')) return;
        const b = d.createElement('button'); b.type = 'button'; b.className = 'man-btn'; b.title = 'Abre la guía: ' + g.titulo;
        b.innerHTML = '<i class="ph-bold ph-question"></i>¿Cómo se usa?'; b.addEventListener('click', () => abrir(g.id));
        const f = d.createElement('div'); f.className = 'man-btnfila'; f.appendChild(b);
        const t = s.querySelector('h1,h2,.page-title,.view-title');
        if (t && t.parentNode) t.parentNode.insertBefore(f, t); else s.insertBefore(f, s.firstChild);
    }
    function iniciar() {
                const q = d.getElementById('btn-ayuda'); if (q && !q.dataset.ok) { q.dataset.ok = '1'; q.addEventListener('click', ayuda); }
        const t = () => setTimeout(botones, 350);
        w.addEventListener('hashchange', t); setTimeout(t, 1200);
    }
    if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', iniciar); else iniciar();
    w.SAR_Manual = { abrir, indice, guia, mostrar };
})(window, document);
