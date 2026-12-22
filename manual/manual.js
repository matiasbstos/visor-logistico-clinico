/* ==========================================================================
   MANUAL DEL VISOR (v21.344, 4.350 / 4.374): índice agrupado por categorías con buscador,
   etiquetas de rol, botón «Ir a esta pantalla», guías paso a paso y resolución sin colisiones
   de «¿Cómo se usa?» (prioriza vistaPrincipal y enlaza guías relacionadas). Solo lectura.
   ========================================================================== */
(function (w, d) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const CATEGORIAS_DEF = ['Ingresos', 'Inventario y Existencias', 'Bultos y Etiquetas', 'Despacho y Préstamos', 'Auditoría y Administración'];
    const guias = () => w.SAR_ManualGuias || [];
    const categorias = () => w.SAR_ManualCategorias || CATEGORIAS_DEF;
    const porId = (id, lista) => (lista || guias()).find(g => g.id === id);

    /** Puro (v21.344): resuelve qué guía abrir para una vista sin quedar atrapado por la primera coincidencia antigua.
     *  Prioriza coincidencia exacta con `vistaPrincipal`; devuelve además `relacionadas[]` para enlaces cruzados. */
    function resolverPorVista(v, lista) {
        const L = Array.isArray(lista) ? lista : guias();
        const vid = String(v || '').trim();
        if (!vid) return { principal: null, relacionadas: [] };
        const exacta = L.find(g => g && g.vistaPrincipal === vid) || null;
        const todas = L.filter(g => g && (g.vistaPrincipal === vid || (Array.isArray(g.vistas) && g.vistas.indexOf(vid) >= 0)));
        if (exacta) {
            return { principal: exacta, relacionadas: todas.filter(g => g.id !== exacta.id) };
        }
        if (todas.length === 1) return { principal: todas[0], relacionadas: [] };
        return { principal: null, relacionadas: todas };
    }

    /** Puro (v21.344): filtra guías por título, resumen, categoría o texto de sus pasos (sin tildes). */
    function filtrarGuias(lista, q) {
        const L = Array.isArray(lista) ? lista : guias();
        const t = norm(q);
        if (!t) return L;
        const palabras = t.split(/\s+/).filter(Boolean);
        return L.filter(g => {
            const bolsa = norm([
                g.titulo, g.resumen, g.categoria, g.version,
                ...(Array.isArray(g.pasos) ? g.pasos.map(p => (p.t || '') + ' ' + (p.x || '')) : [])
            ].join(' '));
            return palabras.every(p => bolsa.includes(p));
        });
    }

    const esSoloAdmin = (g) => Array.isArray(g && g.roles) && g.roles.length > 0 && g.roles.every(r => ['admin', 'superadmin'].includes(String(r || '').toLowerCase()));
    const destinoVista = (g) => (g && g.vistaPrincipal) || (Array.isArray(g && g.vistas) && g.vistas[0]) || '';
    const raiz = () => d && d.getElementById ? d.getElementById('manual-root') : null;
    const NOTA = 'Imagen con datos de ejemplo';
    const img = (src, cls, alt) => src ? `<img src="manual/img/${esc(src)}" loading="lazy" decoding="async" alt="${esc(alt)}"${cls ? ` class="${cls}"` : ''} onerror="this.parentNode.style.display='none'">` : '';

    let qActual = '';
    let catActual = '';

    function cardHtml(g) {
        const pills = [];
        if (esSoloAdmin(g)) pills.push('<small class="man-pill man-pill--adm">Solo Admin</small>');
        if (g.movil) pills.push('<small class="man-pill">Móvil</small>');
        if (g.version) pills.push(`<small class="man-pill man-pill--ver">v${esc(g.version)}</small>`);
        return `<button type="button" class="man-card" data-g="${esc(g.id)}"><b>${esc(g.titulo)}</b><span>${esc(g.resumen)}</span>${pills.length ? `<div class="man-pills">${pills.join('')}</div>` : ''}</button>`;
    }

    function indice(opc) {
        const r = raiz(); if (!r) return;
        const o = opc || {};
        const filtroVista = o.vistaFiltro || '';
        const base = filtroVista ? resolverPorVista(filtroVista).relacionadas : guias();
        const filtradas = filtrarGuias(base, qActual).filter(g => !catActual || (g.categoria || 'Otras') === catActual);
        const cats = categorias();
        const otras = [...new Set(base.map(g => g.categoria).filter(c => c && cats.indexOf(c) < 0))];
        const ordenCats = [...cats, ...otras];
        const gruposHtml = ordenCats.map(cat => {
            const items = filtradas.filter(g => (g.categoria || 'Otras') === cat);
            if (!items.length) return '';
            return `<section class="man-sec"><h3 class="man-cat">${esc(cat)} <span>${Number(items.length)}</span></h3><div class="man-grid">${/* guardian-ok: cardHtml escapa todo con esc() */ items.map(cardHtml).join('')}</div></section>`;
        }).filter(Boolean).join('');

        r.innerHTML = `<div class="man-wrap">
          <div class="man-head">
            <div>
              <h2>Manual del Visor</h2>
              <p class="man-sub">${filtroVista ? 'Guías relacionadas con la pantalla actual. Elige una para ver el paso a paso.' : 'Elige una función y sigue los pasos. Las imágenes usan datos de ejemplo.'}</p>
            </div>
            ${filtroVista ? '<button type="button" class="man-volver" id="man-ver-todas">Ver todas las guías</button>' : ''}
          </div>
          <div class="man-bar">
            <input type="search" id="man-q" class="si-in man-q" placeholder="Buscar por función, tema o paso (ej. S/L, sobregiro, anular, recepción)…" value="${esc(qActual)}" autocomplete="off">
            <div class="man-cats" role="tablist" aria-label="Categorías del manual">
              <button type="button" class="man-chip${!catActual ? ' on' : ''}" data-cat="">Todas <b>${Number(base.length)}</b></button>
              ${ordenCats.map(c => {
                const n = base.filter(g => (g.categoria || 'Otras') === c).length;
                if (!n) return '';
                return `<button type="button" class="man-chip${catActual === c ? ' on' : ''}" data-cat="${esc(c)}">${esc(c)} <b>${Number(n)}</b></button>`;
              }).join('')}
            </div>
          </div>
          ${gruposHtml || '<p class="man-sub">No hay guías que coincidan con la búsqueda.</p>'}<!-- guardian-ok: gruposHtml escapa todo con esc() y Number() -->
        </div>`;

        const inp = r.querySelector('#man-q');
        if (inp) inp.oninput = () => { qActual = inp.value; const p0 = inp.selectionStart; indice(o); const j = r.querySelector('#man-q'); if (j) { j.focus(); j.setSelectionRange(p0, p0); } };
        r.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { catActual = b.dataset.cat; indice(o); }));
        const vt = r.querySelector('#man-ver-todas');
        if (vt) vt.addEventListener('click', () => { qActual = ''; catActual = ''; indice(); });
        r.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => guia(b.dataset.g, { desdeVista: filtroVista })));
    }

    function guia(id, opc) {
        const g = porId(id), r = raiz(); if (!g || !r) return indice();
        const dest = destinoVista(g);
        const relVista = (opc && opc.desdeVista) || g.vistaPrincipal || '';
        const rel = relVista ? resolverPorVista(relVista).relacionadas.filter(x => x.id !== g.id) : [];
        const pills = [];
        if (g.categoria) pills.push(`<small class="man-pill">${esc(g.categoria)}</small>`);
        if (esSoloAdmin(g)) pills.push('<small class="man-pill man-pill--adm">Solo Admin</small>');
        if (g.movil) pills.push('<small class="man-pill">Sirve en el teléfono</small>');
        if (g.version) pills.push(`<small class="man-pill man-pill--ver">v${esc(g.version)}</small>`);

        r.innerHTML = `<div class="man-wrap">
          <div class="man-top">
            <button type="button" class="man-volver" data-x="v">← Todas las guías</button>
            ${dest ? `<button type="button" class="btn btn-secondary btn-sm" id="man-ir-vista" data-v="${esc(dest)}">Ir a esta pantalla</button>` : ''}
          </div>
          <h2>${esc(g.titulo)}</h2>
          ${pills.length ? `<div class="man-pills" style="margin:6px 0 8px;">${pills.join('')}</div>` : ''}<!-- guardian-ok: pills solo interpola esc() -->
          <p class="man-sub">${esc(g.resumen)}</p>
          <ol class="man-pasos">${g.pasos.map((p, i) => `<li class="man-paso"><span class="man-num" aria-hidden="true">${esc(i + 1)}</span><div class="man-cu"><h3>${esc(p.t)}</h3><p>${esc(p.x)}</p>${(p.img || p.img390) ? `<div class="man-imgs">${/* guardian-ok: img() escapa todo con esc() */ img(p.img, '', 'Paso ' + (i + 1) + ': ' + p.t)}${/* guardian-ok: img() escapa todo con esc() */ img(p.img390, 'man-m', 'Paso ' + (i + 1) + ' en el teléfono')}</div><p class="man-nota">${esc(NOTA)}</p>` : ''}</div></li>`).join('')}</ol>
          ${rel.length ? `<section class="man-rel"><h3>Guías relacionadas</h3><div class="man-grid">${rel.map(cardHtml).join('')}</div></section>` : ''}<!-- guardian-ok: cardHtml escapa todo con esc() -->
        </div>`;

        r.querySelector('[data-x="v"]').addEventListener('click', () => indice());
        const bIr = r.querySelector('#man-ir-vista');
        if (bIr) bIr.addEventListener('click', () => { const v = bIr.dataset.v; if (v) location.hash = '#' + v; });
        r.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => guia(b.dataset.g, { desdeVista: relVista })));
        if (r.scrollIntoView) r.scrollIntoView({ block: 'start' });
    }

    function vistaActual() {
        if (!d || !d.querySelectorAll) return '';
        const s = Array.prototype.find.call(d.querySelectorAll('.view-section'), x => x.style.display !== 'none' && w.getComputedStyle(x).display !== 'none');
        return s ? s.id : '';
    }
    function abrir(id, opc) {
        w.__manualGuia = id || '';
        w.__manualVista = (opc && opc.vistaFiltro) || '';
        if (w.location && w.location.hash !== '#view-manual') w.location.hash = '#view-manual';
        else mostrar();
    }
    function mostrar() {
        const id = w.__manualGuia, vf = w.__manualVista;
        w.__manualGuia = ''; w.__manualVista = '';
        if (id && porId(id)) guia(id, { desdeVista: vf });
        else if (vf) indice({ vistaFiltro: vf });
        else indice();
    }
    function ayuda() {
        const v = vistaActual();
        const res = resolverPorVista(v);
        if (res.principal) abrir(res.principal.id, { vistaFiltro: v });
        else if (res.relacionadas.length > 1) abrir('', { vistaFiltro: v });
        else abrir('');
    }
    function botones() {
        const v = vistaActual(), res = resolverPorVista(v), g = res.principal || res.relacionadas[0];
        const s = v && d.getElementById(v);
        if (!g || !s || s.querySelector('.man-btn')) return;
        const b = d.createElement('button'); b.type = 'button'; b.className = 'man-btn';
        b.title = res.principal ? ('Abre la guía: ' + res.principal.titulo) : 'Abre las guías de esta pantalla';
        b.innerHTML = '<i class="ph-bold ph-question"></i>¿Cómo se usa?';
        b.addEventListener('click', () => {
            if (res.principal) abrir(res.principal.id, { vistaFiltro: v });
            else if (res.relacionadas.length > 1) abrir('', { vistaFiltro: v });
            else abrir(g.id, { vistaFiltro: v });
        });
        const f = d.createElement('div'); f.className = 'man-btnfila'; f.appendChild(b);
        const t = s.querySelector('h1,h2,.page-title,.view-title');
        const cab = s.classList.contains('idv') && t && t.closest ? t.closest('.page-header') : s.id === 'view-correos' && t && t.closest ? t.closest('.cb-cab') : null;   /* en el encabezado va al final: dentro del título lo empujaba al centro */
        if (cab) cab.appendChild(f); else if (t && t.parentNode) t.parentNode.insertBefore(f, t); else s.insertBefore(f, s.firstChild);
    }
    function iniciar() {
        const q = d && d.getElementById ? d.getElementById('btn-ayuda') : null;
        if (q && !q.dataset.ok) { q.dataset.ok = '1'; q.addEventListener('click', ayuda); }
        const t = () => setTimeout(botones, 350);
        if (w && w.addEventListener) w.addEventListener('hashchange', t);
        setTimeout(t, 1200);
    }
    if (typeof module === 'undefined' && d && d.addEventListener) {
        if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', iniciar); else iniciar();
    }
    w.SAR_Manual = { abrir, indice, guia, mostrar, resolverPorVista, filtrarGuias };
    if (typeof module !== 'undefined' && module.exports) module.exports = w.SAR_Manual;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
