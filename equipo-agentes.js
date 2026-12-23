/* ==========================================================================
   EQUIPO DE AGENTES (v21.321, DECISIONES 4.354) · SOLO SUPERADMINISTRADOR.
   Rediseño (patrones de reui.io): cabecera con resumen de revisiones, barra fija con buscador «¿qué necesitas?»
   y chips de filtro (equipo, rango, con rechazos), Generales en una fila y 3 equipos en rejilla de tarjetas compactas
   (avatar con iniciales, mini-barra de las últimas 10 revisiones). Al tocar una tarjeta abre un panel de detalle
   (lateral en escritorio, hoja inferior en teléfono) con ejemplo copiable y línea de tiempo de tareas.
   Lee agentes/equipo.json al abrir, sin caché. «Hoja para pedir» imprimible (A4) sin cambios. Solo lectura.
   El JSON lo genera tools/equipo-json.js; NO está en el precache del service worker.
   ========================================================================== */
(function (w, d) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const SIN = { oc: 'orden compra', pistola: 'pistola lector', ux: 'diseno pantalla', 'diseno': 'diseno ux ui visual pantalla', etiquetas: 'etiqueta', pistolas: 'pistola' };
    const EQUIPOS = ['Los Magníficos', 'La Teoría del Big Bang', 'Baker Street'];
    const CHIP_EQ = [['Generales', 'Generales'], ['Los Magníficos', 'Los Magníficos'], ['La Teoría del Big Bang', 'Big Bang'], ['Baker Street', 'Baker Street']];
    const RANGOS = [['coordinador', 'Coordina'], ['especialista', 'Especialistas'], ['fiscalizador', 'Fiscalizadores'], ['apoyo', 'Apoyo']];
    const TONO = { 'Los Magníficos': 'mag', 'La Teoría del Big Bang': 'bb', 'Baker Street': 'bs', 'Generales': 'gen' };
    const RES = { aprobado: 'Aprobado', observado: 'Observado', rechazado: 'Rechazado' };
    let datos = null, error = '', cargando = false, filtro = '', timer = null;
    let fEq = '', fRango = '', fRech = false, abierto = '', volverA = null, cuentaTxt = '';
    const contar = () => { const c = d.getElementById('eq-cuenta'); if (c) c.textContent = cuentaTxt; };
    const raiz = () => d.getElementById('equipo-root');
    const esSuper = () => String(d.body.getAttribute('data-user-role') || '').toLowerCase() === 'superadmin';
    const fecha = (f) => { const m = String(f || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '-' + m[2] : String(f || ''); };   /* texto plano: escapar al insertar */
    const iniciales = (n) => String(n || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?';
    const rev = (a) => a.revisiones || { aprobado: 0, observado: 0, rechazado: 0 };
    function coincide(a, q) {
        if (!q) return true;
        const h = norm([a.nombre, a.personaje, a.equipo, a.rol, a.pideleCuando, a.ejemplo, a.palabras].join(' '));
        return norm(q).split(/\s+/).filter(Boolean).every(t => (SIN[t] ? (SIN[t] + ' ' + t).split(' ') : [t]).some(x => h.indexOf(x) >= 0));
    }
    const pasa = (a) => coincide(a, filtro) && (!fEq || a.equipo === fEq) && (!fRango || a.rango === fRango) && (!fRech || rev(a).rechazado > 0);
    /* Orden dentro de un equipo: coordina, especialistas, fiscalizadores (numerados en su orden), apoyo. */
    function ordenar(l) { return ['coordinador', 'especialista', 'fiscalizador', 'apoyo'].reduce((acc, r) => acc.concat(l.filter(a => a.rango === r)), []).concat(l.filter(a => RANGOS.every(x => x[0] !== a.rango))); }
    function barra(a) {
        const t = (a.tareas || []).slice(0, 10).reverse();
        const seg = t.map(x => `<i class="eqa-seg eqa-seg-${esc(RES[x.resultado] ? x.resultado : 'sin')}"></i>`).join('') + '<i class="eqa-seg eqa-seg-vacio"></i>'.repeat(Math.max(0, 10 - t.length));
        const r = rev(a);
        return `<span class="eqa-rev"><span class="eqa-barra" role="img" aria-label="Últimas ${t.length} tareas: ${r.aprobado} aprobadas, ${r.observado} observadas, ${r.rechazado} rechazadas en total">${seg}</span><span class="eqa-cont"><b class="eqa-ok">✓${r.aprobado}</b> <b class="eqa-no">✗${r.rechazado}</b></span></span>`;
    }
    function tarjeta(a, n) {
        const t = a.tareas || [], mod = a.modelo && norm(a.modelo) !== 'segun la tarea';
        const num = a.rango === 'fiscalizador' && n ? `<span class="eqa-num" title="Orden de fiscalización">${esc(n)}</span>` : '';
        return `<button type="button" class="eqa-card" data-id="${esc(a.id)}" aria-haspopup="dialog">
          <span class="eqa-c-top"><span class="eqa-av eqa-av-${esc(TONO[a.equipo] || 'gen')}" aria-hidden="true">${esc(iniciales(a.nombre))}</span>
            <span class="eqa-c-id"><span class="eqa-c-nom">${num}<b>${esc(a.nombre)}</b> <small>${esc(a.personaje)}</small></span><span class="eqa-c-rol">${esc(a.rol)}</span></span>
            ${mod ? `<span class="eqa-modelo" title="Modelo con que trabaja">${esc(a.modelo)}</span>` : ''}</span>
          <span class="eqa-c-pide"><b>Pídele cuando…</b> ${esc(a.pideleCuando)}</span>
          <span class="eqa-c-pie">${barra(a)}<span class="eqa-c-fecha">${t.length ? 'Última: ' + esc(fecha(t[0].fecha)) : '<em>Aún sin tareas</em>'}</span></span></button>`;
    }
    function seccion(eq, l) {
        let f = 0;
        const cards = ordenar(l).map(a => tarjeta(a, a.rango === 'fiscalizador' ? ++f : 0)).join('');
        return `<section class="eqa-sec" aria-label="${esc(eq)}"><h3><span class="eqa-dot eqa-av-${esc(TONO[eq] || 'gen')}"></span>${esc(eq)} <small>${l.length}</small></h3><div class="eqa-grid${eq === 'Generales' ? ' eqa-fila' : ''}">${cards}</div></section>`;
    }
    function chips() {
        const ch = (grupo, val, txt, on) => `<button type="button" class="eqa-chip" data-f="${esc(grupo)}" data-v="${esc(val)}" aria-pressed="${on ? 'true' : 'false'}">${esc(txt)}</button>`;
        return `<div class="eqa-chips" role="group" aria-label="Filtros">${CHIP_EQ.map(([v, t]) => ch('eq', v, t, fEq === v)).join('')}<span class="eqa-sep" aria-hidden="true"></span>${RANGOS.map(([v, t]) => ch('rango', v, t, fRango === v)).join('')}<span class="eqa-sep" aria-hidden="true"></span>${ch('rech', '1', 'Con rechazos', fRech)}</div>`;
    }
    function lista() {
        const ag = datos.agentes, vis = ag.filter(pasa);
        const gen = vis.filter(a => a.equipo === 'Generales' || EQUIPOS.indexOf(a.equipo) < 0);
        cuentaTxt = vis.length + ' de ' + ag.length + ' agentes';
        if (!vis.length) return '<p class="eqa-aviso">Ningún agente coincide. Prueba con otra palabra (stock, etiqueta, seguridad, manual…) o quita un filtro.</p>';
        return (gen.length ? seccion('Generales', gen) : '') + EQUIPOS.map(eq => { const l = vis.filter(a => a.equipo === eq); return l.length ? seccion(eq, l) : ''; }).join('');
    }
    function render() {
        const r = raiz(); if (!r) return;
        if (!esSuper()) { r.innerHTML = '<div class="eqa-wrap"><p class="eqa-aviso">Esta sección es solo para el administrador global.</p></div>'; return; }
        const tot = datos ? datos.agentes.reduce((s, a) => { const x = rev(a); s.a += x.aprobado; s.o += x.observado; s.r += x.rechazado; return s; }, { a: 0, o: 0, r: 0 }) : null;
        const cab = `<header class="eqa-top"><div><h2>Equipo de agentes</h2><p class="eqa-sub">${datos ? `<span class="eqa-vivo" aria-hidden="true"></span>En vivo · actualizado ${esc(fecha(datos.actualizado))} · ${esc(datos.agentes.length)} agentes` : (cargando ? 'Cargando…' : '')}</p>
          ${tot ? `<p class="eqa-resumen"><span class="eqa-r-a">${esc(tot.a)} aprobadas</span> · <span class="eqa-r-o">${esc(tot.o)} observadas</span> · <span class="eqa-r-r">${esc(tot.r)} rechazadas</span></p>` : ''}</div>
          <div class="eqa-acc"><button type="button" class="btn btn-outline" id="eq-recargar"><i class="ph-bold ph-arrows-clockwise"></i> Actualizar</button><button type="button" class="btn btn-primary" id="eq-imprimir"${datos ? '' : ' disabled'}><i class="ph-bold ph-printer"></i> Imprimir hoja</button></div></header>`;
        if (!datos) { r.innerHTML = '<div class="eqa-wrap">' + cab + (error ? '<p class="eqa-aviso" role="alert">' + esc(error) + '</p>' : '') + '</div>'; enlazar(); return; }
        r.innerHTML = '<div class="eqa-wrap">' + cab + `<div class="eqa-barra-fija"><div class="eqa-busca"><label for="eq-q">¿Qué necesitas?</label><input type="search" id="eq-q" class="form-control" placeholder="stock, etiqueta, pistola, OC, diseño…" value="${esc(filtro)}" autocomplete="off"><small id="eq-cuenta" aria-live="polite"></small></div>` + chips() + `</div>
          <div id="eqa-lista">` + lista() + `</div></div><div class="eqa-velo" hidden></div><aside class="eqa-panel" role="dialog" aria-modal="true" aria-labelledby="eqa-p-tit" hidden></aside>`;
        contar(); enlazar();
        if (abierto) detalle(abierto, true);
    }
    function repintar() { const l = d.getElementById('eqa-lista'); if (l) { l.innerHTML = lista(); contar(); } }
    function enlazar() {
        const r = raiz(); if (!r) return;
        const q = r.querySelector('#eq-q');
        if (q) q.addEventListener('input', () => { filtro = q.value; repintar(); });
        const rc = r.querySelector('#eq-recargar'); if (rc) rc.addEventListener('click', () => cargar(true));
        const im = r.querySelector('#eq-imprimir'); if (im) im.addEventListener('click', imprimir);
        const ch = r.querySelector('.eqa-chips');
        if (ch) ch.addEventListener('click', (e) => { const b = e.target.closest('.eqa-chip'); if (!b) return; const f = b.dataset.f, v = b.dataset.v;
            if (f === 'eq') fEq = fEq === v ? '' : v; else if (f === 'rango') fRango = fRango === v ? '' : v; else fRech = !fRech;
            ch.querySelectorAll('.eqa-chip').forEach(x => x.setAttribute('aria-pressed', String((x.dataset.f === 'eq' && x.dataset.v === fEq) || (x.dataset.f === 'rango' && x.dataset.v === fRango) || (x.dataset.f === 'rech' && fRech))));
            repintar(); });
        const l = r.querySelector('#eqa-lista');
        if (l) l.addEventListener('click', (e) => { const c = e.target.closest('.eqa-card'); if (c) { volverA = c.dataset.id; detalle(c.dataset.id); } });
        const v = r.querySelector('.eqa-velo'); if (v) v.addEventListener('click', cerrar);
    }
    /* Panel de detalle: rol completo, pídele cuando, ejemplo copiable y línea de tiempo de tareas. */
    function detalle(id, silencioso) {
        const a = datos && datos.agentes.find(x => x.id === id), p = d.querySelector('.eqa-panel'), v = d.querySelector('.eqa-velo');
        if (!a || !p) { abierto = ''; return; }
        abierto = id;
        const t = a.tareas || [], mod = a.modelo && norm(a.modelo) !== 'segun la tarea';
        p.innerHTML = `<header class="eqa-p-cab"><span class="eqa-av eqa-av-${esc(TONO[a.equipo] || 'gen')}" aria-hidden="true">${esc(iniciales(a.nombre))}</span><div><h3 id="eqa-p-tit">${esc(a.nombre)}</h3><p>${esc(a.personaje)} · ${esc(a.equipo)}${mod ? ' · ' + esc(a.modelo) : ''}</p></div>
            <button type="button" class="eqa-cerrar" aria-label="Cerrar detalle"><span aria-hidden="true">×</span></button></header>
          <div class="eqa-p-cuerpo"><h4>Qué hace</h4><p>${esc(a.rol)}</p><h4>Pídele cuando…</h4><p>${esc(a.pideleCuando)}</p>
            ${a.ejemplo ? `<h4>Ejemplo de pedido</h4><div class="eqa-ej"><q>${esc(a.ejemplo)}</q><button type="button" class="btn btn-outline eqa-copiar">Copiar</button></div>` : ''}
            <h4>Tareas recientes</h4>${t.length ? `<ol class="eqa-tl">${t.map(x => `<li class="eqa-tl-${esc(RES[x.resultado] ? x.resultado : 'sin')}"><span class="eqa-tl-p" aria-hidden="true"></span><div><time>${esc(fecha(x.fecha))}</time> <span class="eqa-tl-r">${esc(RES[x.resultado] || 'Sin revisar')}</span><p>${esc(x.tarea)}</p>${x.ref ? `<small>${esc(x.ref)}</small>` : ''}${x.nota ? `<p class="eqa-tl-n">${esc(x.nota)}</p>` : ''}</div></li>`).join('')}</ol>` : '<p class="eqa-vacio">Aún sin tareas</p>'}</div>`;
        p.hidden = false; if (v) v.hidden = false; d.documentElement.classList.add('eqa-bloq');
        p.querySelector('.eqa-cerrar').addEventListener('click', cerrar);
        const cp = p.querySelector('.eqa-copiar');
        if (cp) cp.addEventListener('click', () => { const ok = () => { cp.textContent = 'Copiado'; setTimeout(() => { cp.textContent = 'Copiar'; }, 1600); };
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(a.ejemplo).then(ok, () => { cp.textContent = 'No se pudo copiar'; }); else cp.textContent = 'No se pudo copiar'; });
        if (!silencioso) p.querySelector('.eqa-cerrar').focus();
    }
    function cerrar() {
        const p = d.querySelector('.eqa-panel'), v = d.querySelector('.eqa-velo');
        if (p) { p.hidden = true; p.innerHTML = ''; } if (v) v.hidden = true;
        d.documentElement.classList.remove('eqa-bloq'); abierto = '';
        const c = volverA && d.querySelector('.eqa-card[data-id="' + (w.CSS && CSS.escape ? CSS.escape(volverA) : volverA) + '"]'); if (c) c.focus();
    }
    d.addEventListener('keydown', (e) => {
        const p = d.querySelector('.eqa-panel'); if (!abierto || !p || p.hidden) return;
        if (e.key === 'Escape') { e.preventDefault(); cerrar(); return; }
        if (e.key !== 'Tab') return;   /* foco atrapado dentro del panel */
        const f = Array.from(p.querySelectorAll('button, [href], input, [tabindex]:not([tabindex="-1"])')).filter(x => !x.disabled);
        if (!f.length) return;
        const pri = f[0], ult = f[f.length - 1];
        if (!p.contains(d.activeElement)) { e.preventDefault(); pri.focus(); } else if (e.shiftKey && d.activeElement === pri) { e.preventDefault(); ult.focus(); } else if (!e.shiftKey && d.activeElement === ult) { e.preventDefault(); pri.focus(); }
    });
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
          <div class="b"><button onclick="window.print()">Imprimir</button></div><h1>Hoja para pedir a los agentes</h1><p class="s">Visor Logístico Clínico · actualizada al ${esc(fecha(datos.actualizado))} · Se pide así: «Convoca a [agente] para revisar que …».</p>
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
        const mc = d.querySelector('.main-content');
        if (mc) mc.scrollTop = 0;
        if (w.scrollTo) w.scrollTo(0, 0);
        if (!esSuper()) { render(); return; }
        filtro = ''; fEq = ''; fRango = ''; fRech = false; abierto = ''; d.documentElement.classList.remove('eqa-bloq'); cargar(true);
        requestAnimationFrame(() => { const m2 = d.querySelector('.main-content'); if (m2) m2.scrollTop = 0; });
        if (timer) clearInterval(timer);
        timer = setInterval(() => { const s = d.getElementById('view-equipo-agentes'); if (!s || s.style.display === 'none' || d.hidden) { clearInterval(timer); timer = null; d.documentElement.classList.remove('eqa-bloq'); return; } if (!abierto && !(d.activeElement && d.activeElement.id === 'eq-q')) cargar(false); }, 60000);
    }
    w.SAR_Equipo = { abrir, _coincide: coincide };
})(window, document);
