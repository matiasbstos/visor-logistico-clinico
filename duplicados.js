/* ==========================================================================
   Revisar productos parecidos (v21.25). Fusión segura (fase B): si las fichas del grupo están en la misma bodega,
   «Unir» abre la pantalla comparativa (fusion-segura.js); el resto sigue siendo solo para revisar.
   Junta los productos (stock de todas las bodegas + catálogo) cuyo nombre es casi igual
   (una letra, un punto, un espacio o un acento de diferencia) o que comparten ID con
   nombres distintos, y lista aparte los ingresados manualmente (provisionales) para
   decidir uno a uno si corresponde unificarlos. Los números del nombre (250, 200, 2…)
   deben coincidir: "250 M" y "200 M" nunca se agrupan.
   ========================================================================== */
(function (window, document) {
    'use strict';
    const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => Number(v) || 0;
    const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const root = () => document.getElementById('dup-root');

    function lev(a, b, tope) {
        if (Math.abs(a.length - b.length) > tope) return tope + 1;
        let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
        for (let i = 1; i <= a.length; i++) {
            const cur = [i]; let min = i;
            for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < min) min = cur[j]; }
            if (min > tope) return tope + 1; prev = cur;
        }
        return prev[b.length];
    }
    const numeros = (n) => (n.match(/\d+/g) || []).slice().sort().join(',');
    const compacto = (n) => n.replace(/\s+/g, '');

    /** items: [{fuente:'Stock'|'Catálogo', id, nombre, codigo, bodega, qty, sobregiro, provisional, origen}] → grupos de 2+ parecidos. */
    function agrupar(items) {
        const pre = items.map(x => { const n = norm(x.nombre); return { x, n, c: compacto(n), num: numeros(n), cod: String(x.codigo || '').replace(/\D/g, '') }; }).filter(p => p.n);
        const padre = pre.map((_, i) => i), raiz = (i) => padre[i] === i ? i : (padre[i] = raiz(padre[i])), unir = (a, b) => { padre[raiz(a)] = raiz(b); };
        const cubo = new Map(); pre.forEach((p, i) => { const k = p.c.slice(0, 4); if (!cubo.has(k)) cubo.set(k, []); cubo.get(k).push(i); });
        for (const ids of cubo.values()) for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
            const A = pre[ids[a]], B = pre[ids[b]];
            if (A.num !== B.num) continue;
            const tope = Math.max(1, Math.floor(Math.min(A.c.length, B.c.length) * 0.06));
            if (A.c === B.c || lev(A.c, B.c, tope) <= tope) unir(ids[a], ids[b]);
        }
        // mismo ID con nombres distintos
        const porCod = new Map(); pre.forEach((p, i) => { if (p.cod.length >= 5) { if (porCod.has(p.cod)) unir(i, porCod.get(p.cod)); else porCod.set(p.cod, i); } });
        const g = new Map(); pre.forEach((p, i) => { const r = raiz(i); if (!g.has(r)) g.set(r, []); g.get(r).push(p.x); });
        return [...g.values()].filter(a => a.length > 1 && new Set(a.map(x => (x.fuente || '') + '|' + (x.id || '') + '|' + norm(x.nombre) + '|' + (x.bodega || ''))).size > 1)
            .map(a => ({ miembros: a.sort((p, q) => String(p.nombre).localeCompare(String(q.nombre), 'es')), razon: new Set(a.map(x => norm(x.nombre))).size > 1 ? 'nombres casi iguales' : 'mismo nombre en varios lugares' }))
            .sort((a, b) => b.miembros.length - a.miembros.length);
    }

    let datos = { grupos: [], manuales: [] };
    let pestana = 'parecidos';   // 'parecidos' | 'orden'
    let ordSt = { cargado: false, cargando: false, error: '', res: null, filtro: 'SEGURO', q: '' };
    const esAdmin = () => {
        const rol = String((document.body && document.body.getAttribute('data-user-role')) || '').toLowerCase();
        return ['admin', 'administrador', 'global', 'superadmin'].includes(rol);
    };
    const fmtFecha = (iso) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
        return m ? `${m[3]}-${m[2]}-${m[1]}` : '—';
    };
    const fmtNum = (v) => (v == null || !Number.isFinite(Number(v))) ? '—' : Number(v).toLocaleString('es-CL');

    async function traer() {
        const f = fs();
        const [si, sc] = await Promise.all([
            f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(4000))),
            (window.SAR_CatalogoVivo ? window.SAR_CatalogoVivo.leer() : f.getDocs(f.query(f.collection(db(), 'Catalogo_Productos'), f.limit(4000)))).catch(() => null)
        ]);
        const items = [];
        si.forEach(d => { const x = d.data(); if (x.fusionadoEn || x.estado === 'FUSIONADO' || x.status === 'FUSIONADO') return; items.push({ fuente: 'Stock', id: d.id, nombre: x.name || '', codigo: x.codigoMP || '', bodega: x.location || '', qty: num(x.quantity), sobregiro: num(x.sobregiro), provisional: !!x.provisional, estado: x.status || '' }); });
        if (sc) sc.forEach(d => { const x = d.data(); items.push({ fuente: 'Catálogo', id: d.id, nombre: String(x.insumoName || x.descripcion || ''), codigo: x.codigoMP || '', origen: x.origen || '' }); });
        datos = { grupos: agrupar(items), manuales: items.filter(x => x.fuente === 'Stock' && x.provisional).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
    }

    /** Solo lectura: reutiliza caché en memoria o copia local de Firestore; nunca corre al abrir Inicio ni escribe nada. */
    async function cargarNombresOrden(forzar) {
        if (!esAdmin() || !window.SAR_NombresOrden) return;
        if (ordSt.cargando) return;
        if (ordSt.cargado && !forzar) return;
        ordSt.cargando = true; ordSt.error = '';
        pintar();
        try {
            const f = fs();
            const fichasMem = (!forzar && Array.isArray(window.insumosDataCache) && window.insumosDataCache.length) ? window.insumosDataCache : null;
            const ocsMem = (!forzar && window.SAR_SeguimientoOC && typeof window.SAR_SeguimientoOC.listaActual === 'function') ? window.SAR_SeguimientoOC.listaActual() : [];
            const [fichas, ordenes, rels] = await Promise.all([
                fichasMem ? Promise.resolve(fichasMem) : f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(4000))).then(sn => { const a = []; sn.forEach(d => a.push({ id: d.id, ...d.data() })); return a; }),
                ocsMem.length ? Promise.resolve(ocsMem) : f.getDocs(f.query(f.collection(db(), 'Seguimiento_OC'), f.limit(1500))).then(sn => { const a = []; sn.forEach(d => a.push({ id: d.id, ...d.data() })); return a; }),
                (window.SAR_NombresParecidos && window.SAR_NombresParecidos.leer) ? window.SAR_NombresParecidos.leer(!!forzar).catch(() => []) : Promise.resolve([])
            ]);
            ordSt.res = window.SAR_NombresOrden.analizar(fichas, ordenes, rels);
            ordSt.cargado = true;
            if (ordSt.res.resumen.seguros === 0 && ordSt.res.resumen.preguntar > 0 && ordSt.filtro === 'SEGURO') {
                ordSt.filtro = 'PREGUNTAR';
            }
        } catch (e) {
            ordSt.error = String((e && e.message) || e || 'No se pudieron cargar los datos.');
        } finally {
            ordSt.cargando = false;
            pintar();
        }
    }

    const ETIQ_CAT = { SEGURO: 'Seguro', PREGUNTAR: 'Por preguntar', NO_TOCAR: 'No se toca' };
    function filasFiltradasOrden() {
        const res = ordSt.res;
        if (!res) return [];
        const base = ordSt.filtro === 'SEGURO' ? res.seguros
            : ordSt.filtro === 'PREGUNTAR' ? res.preguntar
            : ordSt.filtro === 'NO_TOCAR' ? res.noTocar
            : res.filas;
        const q = norm(ordSt.q);
        if (!q) return base;
        return base.filter(x => norm(`${x.nombreActual} ${x.nombreOrden} ${x.numeroOC} ${x.bodega} ${x.motivo} ${x.avisoDoble}`).includes(q));
    }
    function descargarExcelOrden() {
        const X = window.XLSX;
        if (!X || !X.utils || !X.writeFile) {
            if (typeof window.showToast === 'function') window.showToast('Excel no disponible', 'No cargó la librería de Excel.', 'warning');
            return;
        }
        const filas = filasFiltradasOrden();
        const aoa = [['Categoría', 'Nombre actual', 'Nombre de la orden', 'Nombres anteriores en órdenes', 'N° de orden', 'Fecha orden', 'Stock', 'Bodega', 'Motivo', 'Aviso']];
        filas.forEach(r => {
            aoa.push([
                ETIQ_CAT[r.categoria] || r.categoria,
                r.nombreActual,
                r.nombreOrden || '—',
                (r.anteriores || []).map(a => `${a.nombre}${a.numeroOC ? ' (' + a.numeroOC + ')' : ''}`).join(' | ') || '—',
                r.numeroOC || '—',
                r.fechaOrden ? fmtFecha(r.fechaOrden) : '—',
                r.stock == null ? '—' : r.stock,
                r.bodega || '—',
                r.motivo || '—',
                r.avisoDoble || ''
            ]);
        });
        const wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(aoa), 'Nombres segun orden');
        const hoy = new Date().toISOString().slice(0, 10);
        X.writeFile(wb, `nombres-segun-orden-${hoy}.xlsx`);
    }

    /** Puro (fase B): fichas de stock del grupo que están en la MISMA bodega (2 o más) → se pueden unir. → [{bodega, ids}] */
    function unibles(g) {
        const m = new Map(); (g.miembros || g).forEach(x => { if (x.fuente !== 'Stock' || !x.id) return; const b = String(x.bodega || '').trim().replace(/\s+/g, ' '); if (!b) return; if (!m.has(b)) m.set(b, []); m.get(b).push(x.id); });
        return [...m.entries()].filter(([, ids]) => ids.length > 1).map(([bodega, ids]) => ({ bodega, ids }));
    }
    const botones = (g, n) => unibles(g).map((u, k) => `<button type="button" class="btn btn-primary btn-sm" data-unir-g="${n}" data-unir-k="${k}">Unir (${esc(u.bodega)})</button>`).join(' ');
    const fila = (x) => `<tr><td>${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(x.nombre, { codigo: x.codigo }) : ''}</td><td>${esc(x.nombre)}</td><td>${esc(x.codigo || '')}</td><td>${esc(x.fuente)}${x.provisional ? ' · <b>manual provisional</b>' : ''}${x.origen === 'manual' ? ' · manual' : ''}</td><td>${esc(x.bodega || '')}</td><td class="n">${x.fuente === 'Stock' ? x.qty + (x.sobregiro ? ` <small>(sobregiro ${x.sobregiro})</small>` : '') : ''}</td></tr>`;

    function htmlNombresOrden() {
        const res = ordSt.res, rsm = res ? res.resumen : null;
        const cifra = (k) => ordSt.cargando ? '…' : (rsm ? fmtNum(rsm[k]) : '—');
        const filtradas = filasFiltradasOrden();
        const filaOrd = (x) => `<tr>
            <td data-l="Nombre actual"><b>${esc(x.nombreActual)}</b>${x.codigoActual ? `<div class="no-sub">ID ${esc(x.codigoActual)}</div>` : ''}</td>
            <td data-l="Nombre de la orden"><span>${esc(x.nombreOrden || '—')}</span>${(x.anteriores || []).length ? `<div class="no-sub">Antes: ${esc(x.anteriores.map(a => a.nombre).join(' · '))}</div>` : ''}</td>
            <td data-l="Orden y fecha"><div>${esc(x.numeroOC || '—')}</div><div class="no-sub">${esc(fmtFecha(x.fechaOrden))}</div></td>
            <td data-l="Stock y bodega"><div>${esc(fmtNum(x.stock))}</div><div class="no-sub">${esc(x.bodega || '—')}</div></td>
            <td data-l="Motivo"><div>${esc(x.motivo || '—')}</div>${x.dobleEnBodega ? `<div class="no-aviso">${esc(x.avisoDoble)}</div>` : ''}</td>
        </tr>`;
        return `<p class="act-hint">Lista de revisión en solo lectura: compara cada ficha con la orden de compra más reciente. No cambia nombres ni mueve stock.</p>
          <div class="no-kpis" role="group" aria-label="Filtrar por estado">
            <button type="button" class="no-kpi${ordSt.filtro === 'SEGURO' ? ' is-on' : ''}" data-no-f="SEGURO"><span class="no-kpi__n">${esc(cifra('seguros'))}</span><span class="no-kpi__t">Seguros</span></button>
            <button type="button" class="no-kpi${ordSt.filtro === 'PREGUNTAR' ? ' is-on' : ''}" data-no-f="PREGUNTAR"><span class="no-kpi__n">${esc(cifra('preguntar'))}</span><span class="no-kpi__t">Por preguntar</span></button>
            <button type="button" class="no-kpi${ordSt.filtro === 'NO_TOCAR' ? ' is-on' : ''}" data-no-f="NO_TOCAR"><span class="no-kpi__n">${esc(cifra('noTocar'))}</span><span class="no-kpi__t">No se tocan</span></button>
          </div>
          <div class="no-meta">${rsm ? `Sin orden: ${esc(fmtNum(rsm.sinOrden))} · Ya coinciden con la orden: ${esc(fmtNum(rsm.yaIguales))}${rsm.doblesEnBodega ? ` · Con doble ficha en bodega: ${esc(fmtNum(rsm.doblesEnBodega))}` : ''}` : (ordSt.cargando ? 'Revisando órdenes e inventario…' : 'Sin datos cargados.')}</div>
          <div class="no-barra">
            <input type="search" id="no-q" class="form-control" value="${esc(ordSt.q)}" placeholder="Buscar por nombre, orden o bodega…" aria-label="Buscar en nombres según la orden">
            <button type="button" class="btn btn-outline btn-sm" id="no-rec"${ordSt.cargando ? ' disabled' : ''}>Actualizar</button>
            <button type="button" class="btn btn-outline btn-sm" id="no-xls"${!filtradas.length ? ' disabled' : ''}>Descargar en Excel</button>
          </div>
          ${ordSt.error ? `<p class="act-err">${esc(ordSt.error)}</p>` : ''}
          ${ordSt.cargando && !res ? '<p class="act-hint">Cargando órdenes y fichas…</p>' : (filtradas.length
            ? `<div class="no-wrap"><table class="sus-t no-t"><thead><tr><th>Nombre actual</th><th>Nombre de la orden</th><th>Orden y fecha</th><th>Stock y bodega</th><th>Motivo</th></tr></thead><tbody>${filtradas.map(filaOrd).join('')}</tbody></table></div>`
            : `<p class="act-hint">${res ? 'No hay fichas en este filtro.' : 'Pulsa «Actualizar» para generar la lista.'}</p>`)}`;
    }

    function pintar() {
        const r = root(); if (!r) return;
        const admin = esAdmin();
        if (!admin && pestana === 'orden') pestana = 'parecidos';
        const tabs = admin ? `<div class="no-tabs" role="tablist">
            <button type="button" role="tab" class="no-tab${pestana === 'parecidos' ? ' is-on' : ''}" aria-selected="${pestana === 'parecidos' ? 'true' : 'false'}" data-dup-tab="parecidos">Productos parecidos</button>
            <button type="button" role="tab" class="no-tab${pestana === 'orden' ? ' is-on' : ''}" aria-selected="${pestana === 'orden' ? 'true' : 'false'}" data-dup-tab="orden">Nombres según la orden</button>
          </div>` : '';
        const cuerpo = pestana === 'orden' ? htmlNombresOrden() : `
          <p class="act-hint">Aquí aparecen productos con nombres casi iguales (una letra, un punto, un acento) y los ingresados manualmente en actas, para decidir uno a uno si corresponde unificarlos antes de cuadrar. Si las fichas están en la misma bodega, «Unir» abre la comparación para elegir cuál queda (los números o tallas distintas nunca se agrupan).</p>
          <div class="sus-acc"><button type="button" class="btn btn-outline btn-sm" id="dup-rec">Actualizar</button> <button type="button" class="btn btn-primary btn-sm admin-only" id="dup-mb">Unificar duplicado (#N/A → SAR-…)</button></div>
          <h3>Posibles duplicados (${datos.grupos.length} grupo(s))</h3>
          ${datos.grupos.length ? datos.grupos.map((g, n) => `<div class="dup-g"><h4>Grupo ${n + 1} · ${esc(g.razon)} (${g.miembros.length})</h4><table class="sus-t"><thead><tr><th></th><th>Nombre</th><th>ID</th><th>Dónde</th><th>Bodega</th><th>Stock</th></tr></thead><tbody>${g.miembros.map(fila).join('')}</tbody></table></div>`).join('') : '<p class="act-hint">No encontré productos parecidos.</p>'}
          <div id="dup-fus"></div>
          <h3>Ingresados manualmente, aún provisionales (${datos.manuales.length})</h3>
          ${datos.manuales.length ? `<table class="sus-t"><thead><tr><th></th><th>Nombre</th><th>ID</th><th>Dónde</th><th>Bodega</th><th>Stock</th></tr></thead><tbody>${datos.manuales.map(fila).join('')}</tbody></table>` : '<p class="act-hint">No hay productos provisionales.</p>'}`;
        r.innerHTML = `<div class="sus-w"><h2>Revisar productos parecidos</h2>${tabs /* guardian-ok: texto estático */}${cuerpo /* guardian-ok: cada valor escapado con esc() */}</div>`;
        r.querySelectorAll('[data-dup-tab]').forEach(b => b.addEventListener('click', () => {
            const next = b.dataset.dupTab;
            if (next === pestana) return;
            pestana = next;
            if (pestana === 'orden' && !ordSt.cargado) { cargarNombresOrden(false); return; }
            pintar();
        }));
        if (pestana === 'orden') {
            r.querySelectorAll('[data-no-f]').forEach(b => b.addEventListener('click', () => {
                const f = b.dataset.noF;
                ordSt.filtro = ordSt.filtro === f ? 'TODOS' : f;
                pintar();
            }));
            const bRec = r.querySelector('#no-rec'); if (bRec) bRec.addEventListener('click', () => cargarNombresOrden(true));
            const bXls = r.querySelector('#no-xls'); if (bXls) bXls.addEventListener('click', descargarExcelOrden);
            const inpQ = r.querySelector('#no-q');
            if (inpQ) inpQ.addEventListener('input', () => {
                const pos = inpQ.selectionStart;
                ordSt.q = inpQ.value;
                pintar();
                const ni = r.querySelector('#no-q');
                if (ni) { ni.focus(); if (pos != null) ni.setSelectionRange(pos, pos); }
            });
            return;
        }
        const bDupRec = r.querySelector('#dup-rec'); if (bDupRec) bDupRec.addEventListener('click', abrir);
        const bMb = r.querySelector('#dup-mb');
        if (bMb && window.SAR_Fusion && window.SAR_Fusion.abrirAsistenteMultiBodega) {
            bMb.addEventListener('click', () => window.SAR_Fusion.abrirAsistenteMultiBodega(abrir));
        }
        r.querySelectorAll('.dup-g > h4').forEach((h, n) => { const b = botones(datos.grupos[n], n); if (b) h.insertAdjacentHTML('beforeend', ' ' + b); });
        r.querySelectorAll('[data-unir-g]').forEach(b => b.addEventListener('click', () => { const u = unibles(datos.grupos[+b.dataset.unirG])[+b.dataset.unirK]; if (u && window.SAR_Fusion) window.SAR_Fusion.comparar(u.ids, abrir); }));
        if (window.SAR_Fusion) window.SAR_Fusion.pintarRecientes(r.querySelector('#dup-fus'), { alDeshacer: abrir });
        if (window.SAR_Imagenes && window.SAR_Imagenes.rellenar) window.SAR_Imagenes.rellenar(r);
    }
    async function abrir() {
        const r = root(); if (!r) return;
        r.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Comparando nombres de productos…') : 'Cargando…';
        try {
            if (pestana === 'orden' && esAdmin()) { await cargarNombresOrden(false); return; }
            await traer(); pintar();
        } catch (e) { r.innerHTML = `<p class="act-err" style="padding:24px;">No se pudo cargar: ${esc(e.message || e)}</p>`; }
    }
    window.SAR_Duplicados = { abrir, agrupar, unibles };
    if (typeof module !== 'undefined') module.exports = window.SAR_Duplicados;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
