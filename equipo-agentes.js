/* ==========================================================================
   EQUIPO DE AGENTES (v21.321, DECISIONES 4.354) · SOLO SUPERADMINISTRADOR.
   Organigrama en vivo (lee agentes/equipo.json al abrir, sin caché), tarjeta por agente con sus últimas 3 tareas,
   buscador «¿qué necesitas?» y «Hoja para pedir» imprimible (A4). Solo lectura: no toca datos de Firestore.
   El JSON lo genera tools/equipo-json.js; NO está en el precache del service worker.
   ========================================================================== */
(function (w, d) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const SIN = { oc: 'orden compra', pistola: 'pistola lector', ux: 'diseno pantalla', 'diseno': 'diseno ux ui visual pantalla', etiquetas: 'etiqueta', pistolas: 'pistola' };
    const EQUIPOS = ['Los Magníficos', 'La Teoría del Big Bang', 'Baker Street'];
    let datos = null, error = '', cargando = false, filtro = '', timer = null;
    const raiz = () => d.getElementById('equipo-root');
    const esSuper = () => String(d.body.getAttribute('data-user-role') || '').toLowerCase() === 'superadmin';
    const fecha = (f) => { const m = String(f || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '-' + m[2] : esc(f); };
    function coincide(a, q) {
        if (!q) return true;
        const h = norm([a.nombre, a.personaje, a.equipo, a.rol, a.pideleCuando, a.ejemplo, a.palabras].join(' '));
        return norm(q).split(/\s+/).filter(Boolean).every(t => (SIN[t] ? (SIN[t] + ' ' + t).split(' ') : [t]).some(x => h.indexOf(x) >= 0));
    }
    function tarjeta(a) {
        const t = (a.tareas || []).slice(0, 3);
        return `<article class="eq-card eq-${esc(a.rango)}" data-id="${esc(a.id)}"><header><h4>${esc(a.nombre)}</h4><span class="eq-modelo" title="Modelo con que trabaja">${esc(a.modelo)}</span></header>
          <p class="eq-per">${esc(a.personaje)}</p><p class="eq-rol">${esc(a.rol)}</p>
          <p class="eq-pide"><b>Pídele</b> ${esc(a.pideleCuando)}</p>
          <ul class="eq-tareas" aria-label="Últimas tareas de ${esc(a.nombre)}">${t.length ? t.map(x => `<li><time>${fecha(x.fecha)}</time> ${esc(x.tarea)}${x.ref ? ` <small>${esc(x.ref)}</small>` : ''}</li>`).join('') : '<li class="eq-vacio">Sin tareas registradas todavía</li>'}</ul></article>`;
    }
    function grupo(titulo, lista, cls) { return lista.length ? `<section class="eq-grupo ${cls || ''}"><h5>${esc(titulo)}</h5>${lista.join('')}</section>` : ''; }
    function render() {
        const r = raiz(); if (!r) return;
        if (!esSuper()) { r.innerHTML = '<div class="eq-wrap"><p class="eq-aviso">Esta sección es solo para el administrador global.</p></div>'; return; }
        const cab = `<div class="eq-top"><div><h2>Equipo de agentes</h2><p class="eq-sub">${datos ? `En vivo · actualizado ${fecha(datos.actualizado)} · ${datos.agentes.length} agentes` : (cargando ? 'Cargando…' : '')}</p></div>
          <div class="eq-acc"><button type="button" class="btn btn-outline" id="eq-recargar"><i class="ph-bold ph-arrows-clockwise"></i> Actualizar</button><button type="button" class="btn btn-primary" id="eq-imprimir"${datos ? '' : ' disabled'}><i class="ph-bold ph-printer"></i> Imprimir hoja</button></div></div>`;
        if (!datos) { r.innerHTML = '<div class="eq-wrap">' + cab + (error ? '<p class="eq-aviso" role="alert">' + esc(error) + '</p>' : '') + '</div>'; enlazar(); return; }
        const ag = datos.agentes, vis = ag.filter(a => coincide(a, filtro));
        const de = (eq) => vis.filter(a => a.equipo === eq);
        const wig = vis.filter(a => a.id === 'wiggins');
        const col = (eq) => { const l = de(eq); if (!l.length) return '';
            return `<div class="eq-col"><h3>${esc(eq)}</h3>${grupo('Coordina', l.filter(a => a.rango === 'coordinador').map(tarjeta), 'eq-g-coord')}${grupo('Fiscalizadores (en este orden)', l.filter(a => a.rango === 'fiscalizador').map(tarjeta), 'eq-g-fis')}${grupo('Especialistas', l.filter(a => a.rango === 'especialista').map(tarjeta))}${grupo('Apoyo', l.filter(a => a.rango === 'apoyo').map(tarjeta))}</div>`; };
        r.innerHTML = '<div class="eq-wrap">' + cab + `
          <div class="eq-busca"><label for="eq-q">¿Qué necesitas?</label><input type="search" id="eq-q" class="form-control" placeholder="stock, etiqueta, pistola, OC, diseño…" value="${esc(filtro)}" autocomplete="off"><small id="eq-cuenta">${vis.length} de ${ag.length} agentes</small></div>
          ${vis.length ? '' : '<p class="eq-aviso">Ningún agente coincide. Prueba con otra palabra (stock, etiqueta, seguridad, manual…).</p>'}
          ${wig.length ? '<div class="eq-arriba"><h3>Generales</h3>' + wig.map(tarjeta).join('') + `<span class="eq-baja" aria-hidden="true">Wiggins decide a quién llamar y con qué modelo</span></div>` : ''}
          ` + '<div class="eq-equipos">' + EQUIPOS.map(col).join('') + '</div></div>';
        enlazar();
        
    }
    function enlazar() {
        const r = raiz(); if (!r) return;
        const q = r.querySelector('#eq-q');
        if (q) q.addEventListener('input', () => { filtro = q.value; const pos = q.selectionStart; render(); const n = raiz().querySelector('#eq-q'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* tipo search */ } } });
        const rc = r.querySelector('#eq-recargar'); if (rc) rc.addEventListener('click', () => cargar(true));
        const im = r.querySelector('#eq-imprimir'); if (im) im.addEventListener('click', imprimir);
    }
    async function cargar(manual) {
        if (cargando) return; cargando = true; if (manual || !datos) render();
        try {
            const res = await fetch('agentes/equipo.json?t=' + Date.now(), { cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const j = await res.json(); if (!j || !Array.isArray(j.agentes)) throw new Error('formato');
            datos = j; error = '';
        } catch (e) { error = datos ? '' : 'No se pudo leer el equipo (¿sin internet?). Toca «Actualizar» para reintentar.'; }
        cargando = false; render();
    }
    function hoja() {
        const ag = datos.agentes, filas = (eq) => ag.filter(a => a.equipo === eq).map(a => `<tr><td><b>${esc(a.nombre)}</b><br><small>${esc(a.personaje)}</small></td><td>${esc(a.rol)}</td><td>${esc(a.pideleCuando)}</td><td><i>«${esc(a.ejemplo)}»</i></td></tr>`).join('');
        const eqs = EQUIPOS.concat(ag.some(a => a.equipo === 'Generales') ? ['Generales'] : []);
        return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Hoja para pedir a los agentes</title><style>@page{size:A4;margin:12mm}body{font:10pt/1.35 Arial,sans-serif;color:#0f172a;margin:0}h1{font-size:16pt;color:#1A3668;margin:0 0 2mm}p.s{margin:0 0 4mm;color:#475569;font-size:9pt}h2{font-size:11pt;color:#fff;background:#1A3668;margin:5mm 0 0;padding:1.5mm 2mm;break-after:avoid}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #cbd5e1;padding:1.2mm 1.6mm;vertical-align:top;text-align:left;font-size:8.5pt}th{background:#EEF2F9;color:#1A3668}tr{break-inside:avoid}th:nth-child(1){width:22%}th:nth-child(2){width:27%}th:nth-child(3){width:25%}th:nth-child(4){width:26%}small{color:#475569}.b{margin-bottom:3mm}@media screen{body{padding:12px}.b button{font:inherit;padding:8px 16px}}@media print{.b{display:none}}</style></head><body>
          <div class="b"><button onclick="window.print()">Imprimir</button></div><h1>Hoja para pedir a los agentes</h1><p class="s">Visor Logístico Clínico · actualizada al ${fecha(datos.actualizado)} · Se pide así: «Convoca a [agente] para revisar que …».</p>
          ${eqs.map(eq => `<h2>${esc(eq)}</h2><table><thead><tr><th>Agente</th><th>Qué hace</th><th>Pídele cuando…</th><th>Ejemplo de pedido</th></tr></thead><tbody>${filas(eq)}</tbody></table>`).join('')}
          <script>window.addEventListener('load',function(){setTimeout(function(){window.print()},300)})<\/script></body></html>`;
    }
    function imprimir() {
        if (!datos || !esSuper()) return;
        const v = w.open('', '_blank');
        if (!v) { if (typeof w.showToast === 'function') w.showToast('Ventana bloqueada', 'Permite ventanas emergentes para imprimir la hoja.', 'warning'); return; }
        v.document.open(); v.document.write(hoja()); v.document.close();
    }
    function abrir() {
        if (!esSuper()) { render(); return; }
        filtro = ''; cargar(true);
        if (timer) clearInterval(timer);
        timer = setInterval(() => { const s = d.getElementById('view-equipo-agentes'); if (!s || s.style.display === 'none' || d.hidden) { clearInterval(timer); timer = null; return; } if (!(d.activeElement && d.activeElement.id === 'eq-q')) cargar(false); }, 60000);
    }
    w.SAR_Equipo = { abrir, _coincide: coincide };
})(window, document);
