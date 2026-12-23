/* ==========================================================================
   MANUAL DEL VISOR (v21.366, 4.350 / 4.374 / 4.397): parte por lo que la persona necesita hacer (6 áreas),
   sigue con las guías del área y termina en una guía que dice qué ofrece y abre los pasos de a uno.
   «Puesta en marcha» acompaña el estreno de una función. «¿Cómo se usa?» prioriza vistaPrincipal. Solo lectura.
   ========================================================================== */
(function (w, d) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const guias = () => w.SAR_ManualGuias || [];
    const areas = () => w.SAR_ManualAreas || [];
    const puesta = () => w.SAR_ManualPuesta || null;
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

    /** Puro (v21.344): filtra guías por título, resumen, área, lo que ofrece, claves técnicas o texto de sus pasos (sin tildes). */
    function filtrarGuias(lista, q) {
        const L = Array.isArray(lista) ? lista : guias();
        const t = norm(q);
        if (!t) return L;
        const palabras = t.split(/\s+/).filter(Boolean);
        return L.filter(g => {
            const bolsa = norm([
                g.titulo, g.resumen, g.categoria, g.claves, ...(Array.isArray(g.ofrece) ? g.ofrece : []),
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

    /* Quien no administra no ve las guías que no puede usar. Sin rol conocido se muestran con su aviso. */
    const esAdmin = () => { const r = String((d && d.body && d.body.getAttribute('data-user-role')) || '').toLowerCase(); return !r || /admin|global/.test(r); };
    const visibles = () => guias().filter(g => esAdmin() || !esSoloAdmin(g));

    let qActual = '';
    let areaActual = '';

    // ---- Puesta en marcha: lo hecho queda en este equipo (localStorage); sin él, funciona igual pero no recuerda.
    const CLAVE = 'sar_manual_puesta_';
    const leerHechos = (id) => { try { const v = JSON.parse(localStorage.getItem(CLAVE + id) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
    const guardarHechos = (id, l) => { try { localStorage.setItem(CLAVE + id, JSON.stringify(l)); } catch (e) { /* sin almacenamiento */ } };
    /** Puro: avance de la puesta en marcha y la primera tarea que falta. */
    function avancePuesta(p, hechos) {
        const T = ((p && p.etapas) || []).reduce((a, e) => a.concat(e.t || []), []), h = Array.isArray(hechos) ? hechos : [];
        return { total: T.length, hechas: T.filter(x => h.indexOf(x.id) >= 0).length, siguiente: T.find(x => h.indexOf(x.id) < 0) || null };
    }

    const filaHtml = (g) => `<button type="button" class="man-fila" data-g="${esc(g.id)}"><span><b>${esc(g.titulo)}</b><small>${esc(g.resumen)}</small></span>${esSoloAdmin(g) ? '<em class="man-pill">Administrador</em>' : ''}<i class="ph-bold ph-caret-right" aria-hidden="true"></i></button>`;
    const enlazarGuias = (r, opc) => r.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => guia(b.dataset.g, opc)));
    const arriba = (r) => { if (r.scrollIntoView) r.scrollIntoView({ block: 'start' }); };

    function cuerpoIndice() {
        const V = visibles();
        if (qActual.trim()) {
            const f = filtrarGuias(V, qActual);
            return f.length ? `<div class="man-panel">${/* guardian-ok: filaHtml escapa todo con esc() */ f.map(filaHtml).join('')}</div>`
                : '<p class="man-vacio">No hay una guía con esas palabras. Prueba con el nombre de la pantalla o con lo que quieres hacer.</p>';
        }
        const p = puesta(), av = p && (esAdmin() || !esSoloAdmin(p)) ? avancePuesta(p, leerHechos(p.id)) : null;
        const lista = areas().map(a => ({ a, n: V.filter(g => g.categoria === a.n).length })).filter(x => x.n);
        return `${av && av.siguiente ? `<button type="button" class="man-puesta" data-puesta="1"><i class="ph-bold ph-list-checks" aria-hidden="true"></i><span><b>${esc(p.titulo)}</b><small>${av.hechas ? 'Sigue: ' + esc(av.siguiente.t) : esc(p.resumen)}</small></span><em>${Number(av.hechas)} de ${Number(av.total)}</em><i class="ph-bold ph-caret-right" aria-hidden="true"></i></button>` : ''}
          <div class="man-areas">${lista.map(({ a, n }) => `<button type="button" class="man-area" data-area="${esc(a.n)}"><i class="ph-bold ${esc(a.i)}" aria-hidden="true"></i><span><b>${esc(a.n)}</b><small>${esc(a.x)}</small></span><em aria-label="${Number(n)} guías">${Number(n)}</em></button>`).join('')}</div>
          ${av && !av.siguiente ? '<button type="button" class="man-volver" data-puesta="1">Ver la puesta en marcha de compras (terminada)</button>' : ''}`;
    }
    function indice(opc) {
        const r = raiz(); if (!r) return;
        const filtroVista = (opc && opc.vistaFiltro) || '';
        if (filtroVista) return listado('Guías de esta pantalla', '', resolverPorVista(filtroVista, visibles()).relacionadas, { desdeVista: filtroVista });
        areaActual = '';
        r.innerHTML = `<div class="man-wrap">
          <h2>¿Qué necesitas hacer?</h2>
          <label class="man-buscar"><i class="ph-bold ph-magnifying-glass" aria-hidden="true"></i><input type="search" id="man-q" placeholder="Buscar, por ejemplo: anular etiqueta" aria-label="Buscar en el manual" value="${esc(qActual)}" autocomplete="off"></label>
          <div id="man-cuerpo"></div>
        </div>`;
        const pintar = () => {
            const c = r.querySelector('#man-cuerpo'); c.innerHTML = cuerpoIndice(); /* guardian-ok: cuerpoIndice escapa todo con esc() y Number() */
            enlazarGuias(c, {});
            c.querySelectorAll('[data-area]').forEach(b => b.addEventListener('click', () => area(b.dataset.area)));
            c.querySelectorAll('[data-puesta]').forEach(b => b.addEventListener('click', verPuesta));
        };
        r.querySelector('#man-q').addEventListener('input', (e) => { qActual = e.target.value; pintar(); });
        pintar();
    }
    function listado(titulo, texto, lista, opc) {
        const r = raiz(); if (!r) return;
        r.innerHTML = `<div class="man-wrap"><button type="button" class="man-volver" data-x="v"><i class="ph-bold ph-arrow-left" aria-hidden="true"></i>Todo el manual</button>
          <h2>${esc(titulo)}</h2>${texto ? `<p class="man-sub">${esc(texto)}</p>` : ''}
          <div class="man-panel">${/* guardian-ok: filaHtml escapa todo con esc() */ lista.map(filaHtml).join('')}</div></div>`;
        r.querySelector('[data-x="v"]').addEventListener('click', () => { qActual = ''; indice(); });
        enlazarGuias(r, opc || {}); arriba(r);
    }
    function area(n) {
        const a = areas().find(x => x.n === n); if (!a) return indice();
        areaActual = n; listado(a.n, a.x, visibles().filter(g => g.categoria === n));
    }
    function verPuesta() {
        const p = puesta(), r = raiz(); if (!p || !r) return indice();
        const h = leerHechos(p.id), av = avancePuesta(p, h);
        r.innerHTML = `<div class="man-wrap"><button type="button" class="man-volver" data-x="v"><i class="ph-bold ph-arrow-left" aria-hidden="true"></i>Todo el manual</button>
          <h2>${esc(p.titulo)}</h2>
          <p class="man-sub">${av.siguiente ? `${Number(av.hechas)} de ${Number(av.total)} listas. Marca cada una cuando la termines; queda guardado en este equipo.` : 'Todo listo. Desde ahora basta con la rutina de cada mañana.'}</p>
          <div class="man-panel">${p.etapas.map(e => `<h3 class="man-etapa">${esc(e.n)}</h3>${e.t.map(t => { const ok = h.indexOf(t.id) >= 0; return `<div class="man-tarea${ok ? ' ok' : ''}"><label><input type="checkbox" data-t="${esc(t.id)}"${ok ? ' checked' : ''}><span><b>${esc(t.t)}</b><small>${esc(t.x)}</small></span></label><div class="man-acc"><button type="button" class="btn btn-outline btn-sm" data-g="${esc(t.guia)}" aria-label="Ver cómo: ${esc(t.t)}">Ver cómo</button><button type="button" class="btn ${av.siguiente && av.siguiente.id === t.id ? 'btn-primary' : 'btn-outline'} btn-sm" data-v="${esc(t.vista)}" aria-label="Ir a la pantalla: ${esc(t.t)}">Ir</button></div></div>`; }).join('')}`).join('')}</div>
        </div>`;
        r.querySelector('[data-x="v"]').addEventListener('click', () => { qActual = ''; indice(); });
        r.querySelectorAll('[data-t]').forEach(c => c.addEventListener('change', () => {
            const l = leerHechos(p.id).filter(x => x !== c.dataset.t); if (c.checked) l.push(c.dataset.t);
            guardarHechos(p.id, l); const id = c.dataset.t; verPuesta(); const j = [...r.querySelectorAll('[data-t]')].find(x => x.dataset.t === id); if (j) j.focus();
        }));
        r.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => { w.location.hash = '#' + b.dataset.v; }));
        enlazarGuias(r, { desdePuesta: true });
    }

    function guia(id, opc) {
        const g = porId(id), r = raiz(); if (!g || !r) return indice();
        const o = opc || {}, dest = destinoVista(g), relVista = o.desdeVista || g.vistaPrincipal || '';
        const rel = (relVista ? resolverPorVista(relVista, visibles()) : { principal: null, relacionadas: [] });
        const otras = [rel.principal, ...rel.relacionadas].filter(x => x && x.id !== g.id).slice(0, 4);
        const vuelve = o.desdePuesta ? 'Puesta en marcha' : (areaActual || 'Todo el manual');
        r.innerHTML = `<div class="man-wrap">
          <button type="button" class="man-volver" data-x="v"><i class="ph-bold ph-arrow-left" aria-hidden="true"></i>${esc(vuelve)}</button>
          <div class="man-top"><div><h2>${esc(g.titulo)}</h2><p class="man-sub">${esc(g.resumen)}${esSoloAdmin(g) ? ' Solo para administradores.' : ''}</p></div>
            ${dest ? `<button type="button" class="btn btn-primary" id="man-ir-vista" data-v="${esc(dest)}">Ir a esta pantalla</button>` : ''}</div>
          ${Array.isArray(g.ofrece) && g.ofrece.length ? `<ul class="man-ofrece" aria-label="Qué te ofrece">${g.ofrece.map(x => `<li><i class="ph-bold ph-check" aria-hidden="true"></i>${esc(x)}</li>`).join('')}</ul>` : ''}
          <div class="man-panel man-pasos">${g.pasos.map((p, i) => `<details class="man-paso" name="man-paso"${i ? '' : ' open'}><summary><span class="man-num" aria-hidden="true">${esc(i + 1)}</span><b>${esc(p.t)}</b><i class="ph-bold ph-caret-down" aria-hidden="true"></i></summary><div class="man-cu"><p>${esc(p.x)}</p>${(p.img || p.img390) ? `<div class="man-imgs">${/* guardian-ok: img() escapa todo con esc() */ img(p.img, '', 'Paso ' + (i + 1) + ': ' + p.t)}${/* guardian-ok: img() escapa todo con esc() */ img(p.img390, 'man-m', 'Paso ' + (i + 1) + ' en el teléfono')}</div><p class="man-nota">${esc(NOTA)}</p>` : ''}${i < g.pasos.length - 1 ? `<button type="button" class="btn btn-outline btn-sm" data-sig="${Number(i + 1)}">Siguiente: ${esc(g.pasos[i + 1].t)}</button>` : ''}</div></details>`).join('')}</div>
          ${otras.length ? `<h3 class="man-rel">También en esta pantalla</h3><div class="man-panel">${/* guardian-ok: filaHtml escapa todo con esc() */ otras.map(filaHtml).join('')}</div>` : ''}
        </div>`;
        r.querySelector('[data-x="v"]').addEventListener('click', () => (o.desdePuesta ? verPuesta() : areaActual ? area(areaActual) : indice()));
        const bIr = r.querySelector('#man-ir-vista');
        if (bIr) bIr.addEventListener('click', () => { const v = bIr.dataset.v; if (v) location.hash = '#' + v; });
        /* un paso abierto a la vez (el atributo «name» lo hace en navegadores nuevos; esto cubre los demás) */
        const P = [...r.querySelectorAll('.man-paso')];
        P.forEach(x => x.addEventListener('toggle', () => { if (x.open) P.forEach(y => { if (y !== x) y.open = false; }); }));
        r.querySelectorAll('[data-sig]').forEach(b => b.addEventListener('click', () => { const s = P[Number(b.dataset.sig)]; P.forEach(y => { y.open = y === s; }); const t = s.querySelector('summary'); t.focus({ preventScroll: true }); if (s.scrollIntoView) s.scrollIntoView({ block: 'nearest' }); }));
        enlazarGuias(r, { desdeVista: relVista });
        arriba(r);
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
        w.__manualGuia = ''; w.__manualVista = ''; areaActual = '';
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
        const b = d.createElement('button'); b.type = 'button'; b.className = 'man-btn'; b.setAttribute('aria-label', '¿Cómo se usa?');
        b.title = res.principal ? ('Abre la guía: ' + res.principal.titulo) : 'Abre las guías de esta pantalla';
        b.innerHTML = '<i class="ph-bold ph-question"></i>¿Cómo se usa?';
        b.addEventListener('click', () => {
            if (res.principal) abrir(res.principal.id, { vistaFiltro: v });
            else if (res.relacionadas.length > 1) abrir('', { vistaFiltro: v });
            else abrir(g.id, { vistaFiltro: v });
        });
        const f = d.createElement('div'); f.className = 'man-btnfila'; f.appendChild(b);
        const t = s.querySelector('h1,h2,.page-title,.view-title'), idv = s.classList.contains('idv');
        let cab = idv && t && t.closest ? t.closest('.page-header,.si-cab') : s.id === 'view-correos' && t && t.closest ? t.closest('.cb-cab') : null;   /* en el encabezado va al final: dentro del título lo empujaba al centro */
        if (!cab && idv && t && t.closest && /^H[12]$/.test(t.tagName) && !t.closest('details,dialog,.modal')) {   /* título suelto: se arma el encabezado, para que el botón no quede encima */
            const bajada = t.nextElementSibling, caja = d.createElement('div'); cab = d.createElement('div'); cab.className = 'page-header'; caja.className = 'page-title';
            t.parentNode.insertBefore(cab, t); cab.appendChild(caja); caja.appendChild(t); if (bajada && bajada.tagName === 'P') caja.appendChild(bajada);
        }
        if (cab) cab.appendChild(f); else if (t && t.parentNode) t.parentNode.insertBefore(f, t); else s.insertBefore(f, s.firstChild);
        vigilar(s);
    }
    /* Las pantallas que se vuelven a dibujar borraban el botón hasta salir y entrar */
    const vigiladas = new Set();
    function vigilar(s) {
        const raiz = s.querySelector('[id$="-root"],#si-bandeja,#si-pide'); if (!raiz || vigiladas.has(raiz) || typeof MutationObserver === 'undefined') return;
        vigiladas.add(raiz); let t = null; new MutationObserver(() => { clearTimeout(t); t = setTimeout(botones, 60); }).observe(raiz, { childList: true });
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
    w.SAR_Manual = { abrir, indice, guia, mostrar, resolverPorVista, filtrarGuias, avancePuesta, botones };
    if (typeof module !== 'undefined' && module.exports) module.exports = w.SAR_Manual;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
