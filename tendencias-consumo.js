/* ==========================================================================
   TENDENCIAS DE CONSUMO (v21.329, DECISIONES 4.360) — Inventario → «Tendencias de consumo» (admin y operador).
   window.SAR_Tendencias = { abrir, normalizar, resumenConsumo, duraciones, proyeccion, tabla, enCaminoMap, stockMap, … }

   Lee Historial_Movimientos SOLO del período (30/60/90 días) y de los tipos que cuentan como consumo (SAR_Mov.esConsumo /
   consumoDe) más las cargas de ubicación (UBICACION y traspaso con `ubicacion`), con caché por sesión: el período más largo
   leído sirve para los más cortos. Por producto (y filtros bodega / zona / ubicación) muestra consumo total, promedio diario,
   gráfico semanal y «dura en promedio X días» por ubicación: desde cada carga o reposición hasta el conteo que la deja en 0
   (CONSUMO_UBICACION con contado 0) o la siguiente reposición. Proyección de compra:
     sugerido = consumo diario × horizonte + consumo diario × días de seguridad − disponible − en camino (OC por recibir).
   Tabla de todos los productos ordenable por cobertura (días que alcanza el disponible) y exportable a Excel. Sin pacientes.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const DIA = 864e5;
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const r1 = (v) => Math.round(v * 10) / 10;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
  const ddmm = (t) => { const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

  /* Tipos que se piden a Firestore: consumo (movimientos.js) + cargas de ubicación. 'in' admite hasta 30. */
  const TIPOS = ['ENTREGA_ACTA', 'SALIDA_SOLICITUD', 'DESPACHO_BANDEJA', 'CONSUMO_UBICACION', 'RETORNO_BANDEJA', 'ANULACION_ACTA',
    'DEVOLUCION_ANULACION_BANDEJA', 'DEVOLUCION_EDICION_BANDEJA', 'EDICION_ACTA', 'entrada', 'UBICACION', 'traspaso', 'TRASPASO'];
  const CARGA = ['UBICACION', 'traspaso', 'TRASPASO'];

  // ---------------- lógica pura ----------------
  function fechaDe(v) {
    if (!v) return null; if (v instanceof Date) return isNaN(v) ? null : v;
    if (typeof v.toDate === 'function') return v.toDate();
    if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
    const d = new Date(v); return isNaN(d) ? null : d;
  }
  /** Puro: movimiento de Firestore → {t, nombre, clave, bodega, zona, ubicacion, ruta, consumo, carga, conteo}. */
  function normalizar(m) {
    m = m || {}; const M = window.SAR_Mov, f = fechaDe(m.date || m.timestamp || m.fecha);
    const nombre = String(m.insumoName || m.item || '').trim(), ub = String(m.ubicacion || '').trim();
    const consumo = M && M.consumoDe ? M.consumoDe(m) : 0;
    const carga = ub && CARGA.includes(m.type) ? Math.abs(num(m.quantity)) : 0;
    const conteo = m.type === 'CONSUMO_UBICACION' && m.contado != null && m.contado !== '' ? num(m.contado) : null;
    const pb = M && M.porBodega ? (M.porBodega(m)[0] || {}).bodega : '';
    const bodega = String((pb && pb !== '—' ? pb : '') || (consumo < 0 ? m.bodegaDestino : m.bodegaOrigen) || '').trim();
    const ruta = String(m.ubicacionRuta || ub || '').trim(), i = ruta.indexOf(' · ');
    const zona = i > 0 ? ruta.slice(0, i).trim() : (ub ? bodega : '');
    const centro = M && M.centroDe && consumo ? M.centroDe(m) : '';
    return { para: M && M.paraQuien ? M.paraQuien(m) : 'SAR', id: m.id || '', t: f ? f.getTime() : 0, tipo: m.type || '', nombre, clave: norm(nombre), bodega, zona, ubicacion: ub, ruta, consumo, carga, conteo, destino: centro || String(m.dest || m.destination || m.bodegaDestino || '').trim(), sinRespaldo: num(m.sinRespaldo) || num((/(\d+) u\. sin respaldo/.exec(String(m.observacion || '')) || [])[1]) };
  }
  /** Puro: filtra movimientos normalizados. f = {clave, bodega, zona, ubicacion, desde (ms)}. */
  function filtrar(movs, f) {
    f = f || {};
    return (movs || []).filter(m => (!f.clave || m.clave === f.clave) && (!f.bodega || m.bodega === f.bodega) && (!f.zona || m.zona === f.zona)
      && (!f.ubicacion || m.ubicacion === f.ubicacion) && (!f.desde || m.t >= f.desde));
  }
  /** Puro: 4.417 · ¿esta salida entra en la cuenta? quien 'SAR' = solo lo que usó el SAR; otro valor = todas las salidas. */
  const cuenta = (quien) => (m) => !m.consumo || quien !== 'SAR' || (m.para || 'SAR') === 'SAR';
  /** Puro: unidades entregadas a otros centros y a la bodega de la Corporación. */
  const fueraDe = (movs) => (movs || []).reduce((a, m) => { if (m.consumo && m.para === 'CENTRO') a.centros += m.consumo; else if (m.consumo && m.para === 'CORPO') a.corpo += m.consumo; return a; }, { centros: 0, corpo: 0 });
  const lunes = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
  /** Puro: consumo total, promedio diario (total ÷ días del período) y serie semanal (semanas que parten el lunes). */
  function resumenConsumo(movs, o) {
    o = o || {}; const dias = Math.max(1, num(o.dias) || 30), hasta = num(o.hasta) || Date.now(), desde = hasta - dias * DIA;
    const sem = new Map(); for (let t = lunes(desde); t <= hasta; t += 7 * DIA) sem.set(lunes(t), 0);
    let total = 0, nMov = 0;
    (movs || []).forEach(m => { if (!m.consumo || m.t < desde || m.t > hasta) return; total += m.consumo; nMov++; const k = lunes(m.t); sem.set(k, (sem.get(k) || 0) + m.consumo); });
    const semanas = [...sem.entries()].sort((a, b) => a[0] - b[0]).map(([t, q]) => ({ t, inicio: ddmm(t), q }));
    return { total, promedioDiario: r1(total / dias), dias, movimientos: nMov, semanas };
  }
  /** Puro: ciclos por producto y ubicación. Una carga abre el ciclo; lo cierra el conteo que deja la ubicación en 0 («agotado»)
   *  o la siguiente carga («repuesto»). Cargas a menos de 12 h de la que abrió el ciclo son la misma reposición. */
  function duraciones(movs) {
    const g = new Map();
    (movs || []).forEach(m => { if (!m.ubicacion || (!m.carga && m.conteo == null)) return; const k = m.clave + '|' + m.ubicacion; if (!g.has(k)) g.set(k, []); g.get(k).push(m); });
    const out = [];
    g.forEach(lista => {
      lista.sort((a, b) => a.t - b.t); let ab = null; const ciclos = [];
      lista.forEach(e => {
        if (e.carga > 0) { if (ab && e.t - ab.t < DIA / 2) return; if (ab) ciclos.push({ desde: ab.t, hasta: e.t, fin: 'repuesto' }); ab = e; }
        else if (e.conteo === 0 && ab) { ciclos.push({ desde: ab.t, hasta: e.t, fin: 'agotado' }); ab = null; }
      });
      ciclos.forEach(c => { c.dias = r1((c.hasta - c.desde) / DIA); });
      const x = lista[0];
      out.push({ clave: x.clave, nombre: x.nombre, ubicacion: x.ubicacion, ruta: x.ruta, zona: x.zona, ciclos, agotados: ciclos.filter(c => c.fin === 'agotado').length,
        promedio: ciclos.length ? r1(ciclos.reduce((s, c) => s + c.dias, 0) / ciclos.length) : null, abierto: ab ? ab.t : null });
    });
    return out.sort((a, b) => a.ruta.localeCompare(b.ruta, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
  }
  /** Puro: sugerido = diario × horizonte + diario × seguridad − disponible − en camino (nunca negativo, redondeado hacia arriba).
   *  Cobertura = días que alcanza el disponible (null si no hay consumo). */
  function proyeccion(o) {
    o = o || {}; const d = Math.max(0, num(o.diario)), h = Math.max(0, num(o.horizonte)), s = Math.max(0, num(o.seguridadDias));
    const disp = Math.max(0, num(o.disponible)), cam = Math.max(0, num(o.enCamino));
    const necesidad = d * h, seguridad = d * s;
    return { necesidad: r1(necesidad), seguridad: r1(seguridad), disponible: disp, enCamino: cam,
      sugerido: Math.max(0, Math.ceil(necesidad + seguridad - disp - cam - 1e-9)), cobertura: d > 0 ? r1(disp / d) : null };
  }
  /** Puro: disponible por producto (clave) desde las filas de SAR_Saldos.fila; con `bodega` solo esa bodega. */
  function stockMap(filas, bodega) {
    const m = new Map();
    (filas || []).forEach(r => { if (bodega && r.bodega !== bodega) return; const k = norm(r.nombre); if (!k) return; const x = m.get(k) || { nombre: r.nombre, disp: 0, codigo: '' }; x.disp += Math.max(0, num(r.disp)); if (!x.codigo && r.codigo) x.codigo = String(r.codigo); m.set(k, x); });
    return m;
  }
  /** Puro: unidades por recibir por producto (OC abiertas de SAR_Pendientes: porRecibir), por ID de Mercado Público o nombre. */
  function enCaminoMap(porRecibir, stock) {
    const porCod = new Map(); (stock || new Map()).forEach((v, k) => { if (v.codigo) porCod.set(String(v.codigo), k); });
    const m = new Map();
    (porRecibir || []).forEach(o => (o.lineas || []).forEach(l => { const k = (l.codigoMP && porCod.get(String(l.codigoMP))) || norm(l.producto); if (!k) return; m.set(k, (m.get(k) || 0) + Math.max(0, num(l.pendiente))); }));
    return m;
  }
  /** Puro: una fila por producto (con consumo en el período o con stock). o = {dias, horizonte, seguridadDias, quien}. */
  function tabla(movs, stock, camino, o) {
    o = o || {}; const dias = Math.max(1, num(o.dias) || 30), cons = new Map(), nombres = new Map(), fuera = new Map(), vale = cuenta(o.quien);
    (movs || []).forEach(m => { if (!m.consumo || !m.clave) return; if (m.para === 'CENTRO' || m.para === 'CORPO') fuera.set(m.clave, (fuera.get(m.clave) || 0) + m.consumo); if (vale(m)) cons.set(m.clave, (cons.get(m.clave) || 0) + m.consumo); if (!nombres.has(m.clave)) nombres.set(m.clave, m.nombre); });
    const claves = new Set([...cons.keys(), ...fuera.keys(), ...(stock || new Map()).keys()]);
    return [...claves].map(k => {
      const st = (stock && stock.get(k)) || null, total = cons.get(k) || 0, diario = total > 0 ? total / dias : 0;
      const p = proyeccion({ diario, horizonte: o.horizonte, seguridadDias: o.seguridadDias, disponible: st ? st.disp : 0, enCamino: (camino && camino.get(k)) || 0 });
      return { clave: k, nombre: (st && st.nombre) || nombres.get(k) || k, codigo: (st && st.codigo) || '', consumo: total, fuera: fuera.get(k) || 0, diario: r1(diario), disponible: p.disponible, enCamino: p.enCamino, cobertura: p.cobertura, sugerido: p.sugerido };
    });
  }
  /** Puro: ordena la tabla; cobertura null (sin consumo) siempre al final. */
  function ordenar(filas, k, asc) {
    const s = asc ? 1 : -1;
    return (filas || []).slice().sort((a, b) => {
      const x = a[k], y = b[k];
      if (x == null && y == null) return a.nombre.localeCompare(b.nombre, 'es'); if (x == null) return 1; if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y, 'es') : x - y) * s || a.nombre.localeCompare(b.nombre, 'es');
    });
  }

  // ---------------- lecturas (caché por sesión) ----------------
  let cacheMov = null, cacheIns = null, cacheCam = null;
  async function leerMovs(dias) {
    if (cacheMov && cacheMov.dias >= dias) return cacheMov.lista;
    const F = fs(), D = db(), desde = new Date(Date.now() - dias * DIA), col = F.collection(D, 'Historial_Movimientos'), vistos = new Map();
    const tomar = (s) => s.forEach(d => { const x = d.data(); if (TIPOS.includes(x.type)) vistos.set(d.id, normalizar({ id: d.id, ...x })); });
    try {
      /* índice compuesto (type, date): firestore.indexes.json. Fechas Timestamp y, de escritores antiguos, ISO en texto. */
      const [a, b] = await Promise.all([F.getDocs(F.query(col, F.where('type', 'in', TIPOS), F.where('date', '>=', desde), F.limit(8000))),
        F.getDocs(F.query(col, F.where('type', 'in', TIPOS), F.where('date', '>=', desde.toISOString()), F.limit(2000))).catch(() => null)]);
      tomar(a); if (b) tomar(b);
    } catch (e) {   /* sin el índice todavía: solo por fecha y se filtra aquí */
      tomar(await F.getDocs(F.query(col, F.where('date', '>=', desde), F.limit(10000))));
    }
    const lista = [...vistos.values()].filter(m => m.t).sort((x, y) => x.t - y.t);
    cacheMov = { dias, lista }; return lista;
  }
  async function leerStock() {
    if (cacheIns) return cacheIns;
    const F = fs(), s = await F.getDocs(F.query(F.collection(db(), 'Insumos'), F.limit(3000))), S = window.SAR_Saldos, out = [];
    s.forEach(d => { const x = d.data(); if (S && S.fila) { const r = S.fila(d.id, x); out.push({ nombre: r.nombre, bodega: r.bodega, disp: r.disp, codigo: r.codigo }); } else out.push({ nombre: x.name || '', bodega: x.location || '', disp: Math.max(0, num(x.quantity) - num(x.sobregiro)), codigo: String(x.codigoMP || '') }); });
    cacheIns = out; return out;
  }
  async function leerCamino() {
    if (cacheCam) return cacheCam;
    try { cacheCam = window.SAR_Pendientes && window.SAR_Pendientes.datos ? ((await window.SAR_Pendientes.datos()).porRecibir || []) : []; } catch (e) { cacheCam = []; }
    return cacheCam;
  }

  // ---------------- pantalla ----------------
  const st = { quien: 'SAR', dias: 30, clave: '', bodega: '', zona: '', ubicacion: '', horizonte: 30, seg: 7, k: 'cobertura', asc: true, cargando: false, error: '' };
  let movs = [], stock = [], camino = [], grafico = null;
  const root = () => document.getElementById('tend-root');

  async function cargar(forzar) {
    if (forzar) { cacheMov = null; cacheIns = null; cacheCam = null; }
    st.cargando = true; st.error = ''; pintar();
    try { [movs, stock, camino] = await Promise.all([leerMovs(st.dias), leerStock(), leerCamino()]); }
    catch (e) { st.error = e.message || String(e); toast('Tendencias', 'No se pudieron leer los movimientos: ' + st.error, 'error'); }
    st.cargando = false; pintar();
  }
  function abrir() { cargar(false); }

  const opciones = (vals, sel, todas) => `<option value="">${todas}</option>` + vals.map(v => `<option value="${esc(v[0])}"${v[0] === sel ? ' selected' : ''}>${esc(v[1])}</option>`).join('');
  const kpi = (n, t, c) => `<div class="sal-k" style="--c:${c}"><b>${n}</b><span>${t}</span></div>`;
  const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('es-CL'));

  function filasTabla(desde) {
    const vis = filtrar(movs, { bodega: st.bodega, zona: st.zona, ubicacion: st.ubicacion, desde });
    const sm = stockMap(stock, st.bodega);
    return ordenar(tabla(vis, sm, enCaminoMap(camino, stockMap(stock, '')), { dias: st.dias, horizonte: st.horizonte, seguridadDias: st.seg, quien: st.quien }), st.k, st.asc);
  }

  function pintar() {
    const r = root(); if (!r) return;
    const desde = Date.now() - st.dias * DIA, enPer = movs.filter(m => m.t >= desde);
    const uniq = (f) => [...new Map(enPer.map(f).filter(x => x && x[0])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
    const bodegas = uniq(m => m.consumo ? [m.bodega, m.bodega] : null), zonas = uniq(m => m.zona ? [m.zona, m.zona] : null), ubis = uniq(m => m.ubicacion && (!st.zona || m.zona === st.zona) ? [m.ubicacion, m.ruta] : null);
    const nombres = [...new Map([...enPer.filter(m => m.consumo || m.carga).map(m => [m.clave, m.nombre]), ...stock.map(s => [norm(s.nombre), s.nombre])]).values()].filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));
    const sel = st.clave ? (nombres.find(n => norm(n) === st.clave) || st.clave) : '';
    const filtros = `<div class="sal-barra tend-barra">
      <input type="search" id="tend-q" class="form-control" list="tend-dl" placeholder="Buscar producto…" value="${esc(sel)}" autocomplete="off" aria-label="Producto">
      <datalist id="tend-dl">${nombres.slice(0, 1500).map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      <select id="tend-b" class="form-control" aria-label="Bodega">${opciones(bodegas, st.bodega, 'Todas las bodegas')}</select>
      <select id="tend-z" class="form-control" aria-label="Zona">${opciones(zonas, st.zona, 'Todas las zonas')}</select>
      <select id="tend-u" class="form-control" aria-label="Ubicación">${opciones(ubis, st.ubicacion, 'Todas las ubicaciones')}</select>
      <select id="tend-p" class="form-control" aria-label="Período">${[30, 60, 90].map(d => `<option value="${d}"${d === st.dias ? ' selected' : ''}>Últimos ${d} días</option>`).join('')}</select>
      <select id="tend-c" class="form-control" aria-label="Qué salidas contar"><option value="SAR"${st.quien === 'SAR' ? ' selected' : ''}>Solo lo que usa el SAR</option><option value="TODO"${st.quien === 'SAR' ? '' : ' selected'}>Todas las salidas</option></select>
      <button type="button" class="btn btn-outline" id="tend-act"><i class="ph ph-arrows-clockwise"></i> Actualizar</button>
    </div>
    <div class="sal-barra tend-proy">
      <label>Comprar para <input type="number" id="tend-h" class="form-control" min="1" max="365" value="${st.horizonte}" aria-label="Horizonte en días"> días</label>
      <span class="tend-chips">${[30, 60, 90].map(d => `<button type="button" class="btn btn-outline btn-sm tend-hc${d === st.horizonte ? ' on' : ''}" data-h="${d}">${d}</button>`).join('')}</span>
      <label>Seguridad <input type="number" id="tend-s" class="form-control" min="0" max="120" value="${st.seg}" aria-label="Días de stock de seguridad"> días de consumo</label>
    </div>`;
    let cuerpo = '';
    if (st.cargando) cuerpo = window.SAR_Progreso ? window.SAR_Progreso.cargando('Leyendo los movimientos del período…') : '<p class="act-hint">Leyendo los movimientos…</p>';
    else if (st.error) cuerpo = `<p class="act-hint act-sin">No se pudieron leer los movimientos: ${esc(st.error)}</p>`;
    else cuerpo = (st.clave ? fichaHtml(desde) : '<p class="act-hint">Elige un producto para ver su consumo semanal, cuántos días dura en cada ubicación y cuánto comprar.</p>') + tablaHtml(desde);
    r.innerHTML = `<div class="page-header mb-24"><div class="page-title"><h2>Tendencias de consumo</h2><p>Cuánto se usa cada insumo, cuánto dura en cada ubicación y cuánto pedir según lo que usa el SAR.</p></div></div>${filtros}${cuerpo}`;   /* guardian-ok: filtros y cuerpo ya escapan cada dato (esc) */
    enlazar(r);
    if (st.clave && !st.cargando && !st.error) dibujar(desde);
  }

  function fichaHtml(desde) {
    const todas = filtrar(movs, { clave: st.clave, bodega: st.bodega, zona: st.zona, ubicacion: st.ubicacion, desde }), vis = todas.filter(cuenta(st.quien)), fu = fueraDe(todas);
    const res = resumenConsumo(vis, { dias: st.dias }), dur = duraciones(filtrar(movs, { clave: st.clave, zona: st.zona, ubicacion: st.ubicacion, desde }));
    const ciclos = [].concat(...dur.map(d => d.ciclos)), prom = ciclos.length ? r1(ciclos.reduce((s, c) => s + c.dias, 0) / ciclos.length) : null;
    const sm = stockMap(stock, st.bodega).get(st.clave), cam = enCaminoMap(camino, stockMap(stock, '')).get(st.clave) || 0;
    const p = proyeccion({ diario: res.total / res.dias, horizonte: st.horizonte, seguridadDias: st.seg, disponible: sm ? sm.disp : 0, enCamino: cam });
    const nom = (sm && sm.nombre) || (todas[0] && todas[0].nombre) || st.clave;
    return `<section class="tend-ficha" aria-label="Consumo del producto">
      <h3 class="tend-tit">${esc(nom)}</h3>
      <div class="sal-res tend-kpis">${kpi(fmt(res.total), st.quien === 'SAR' ? `unidades usó el SAR en ${res.dias} días` : `unidades salieron en ${res.dias} días`, 'var(--sar-blue)')}${kpi(fmt(res.promedioDiario), 'promedio diario', 'var(--sar-blue)')}${kpi(prom == null ? '—' : fmt(prom) + ' días', 'dura en promedio una reposición', 'var(--sar-orange-strong)')}${kpi(p.cobertura == null ? '—' : fmt(p.cobertura) + ' días', 'alcanza el disponible', p.cobertura != null && p.cobertura < st.seg ? 'var(--sar-red)' : 'var(--sar-green)')}</div>
      <div class="tend-graf"><canvas id="tend-chart" aria-label="Consumo semanal" role="img"></canvas></div>
      <div class="tend-proy-res"><h4>Proyección de compra (${st.horizonte} días)</h4>
        <p><b>${fmt(p.sugerido)}</b> unidades sugeridas = ${fmt(r1(res.total / res.dias))} al día × ${st.horizonte} días (${fmt(p.necesidad)}) + seguridad ${st.seg} días (${fmt(p.seguridad)}) − disponible ${fmt(p.disponible)} − en camino ${fmt(p.enCamino)}.</p>${notaFuera(fu)}</div>
      <h4>Cuánto dura en cada ubicación</h4>
      ${dur.length ? `<div class="sal-tabla tend-dur"><div class="sal-fila sal-cab"><span>Ubicación</span><span>Reposiciones medidas</span><span>Se agotó</span><span>Dura en promedio</span></div>
        ${dur.map(d => `<div class="sal-fila"><span>${esc(d.ruta)}</span><span>${d.ciclos.length}</span><span>${d.agotados}</span><span><b>${d.promedio == null ? '—' : fmt(d.promedio) + ' días'}</b>${d.abierto ? `<small> · última carga ${esc(ddmm(d.abierto))}</small>` : ''}</span></div>`).join('')}</div>`
        : '<p class="act-hint">Sin cargas ni conteos de ubicación en el período: «dura en promedio» se mide desde que se repone una ubicación hasta el conteo que la deja en 0 o la siguiente reposición.</p>'}
    </section>`;
  }

  /** Qué pasó con lo entregado a otros: siempre a la vista, cuente o no. */
  function notaFuera(f) {
    const p = [f.centros > 0 ? `${fmt(f.centros)} a otros centros` : '', f.corpo > 0 ? `${fmt(f.corpo)} a la bodega de la Corporación` : ''].filter(Boolean); if (!p.length) return '';
    return `<p class="tend-fuera">${st.quien === 'SAR' ? 'Además se entregaron' : 'De esas, se entregaron'} ${p.join(' y ')}${st.quien === 'SAR' ? ', que no cuentan para esta compra' : ''}.</p>`;   /* guardian-ok: números con fmt() */
  }
  function tablaHtml(desde) {
    const filas = filasTabla(desde), th = (k, t) => `<button type="button" class="tend-ord${st.k === k ? ' on' : ''}" data-k="${k}" aria-label="Ordenar por ${t}">${t}${st.k === k ? (st.asc ? ' ▲' : ' ▼') : ''}</button>`;
    return `<section class="tend-todos" aria-label="Todos los productos"><div class="tend-cab"><h4>Todos los productos (${filas.length})</h4><button type="button" class="btn btn-outline" id="tend-xls"><i class="ph ph-microsoft-excel-logo"></i> Exportar a Excel</button></div>
      ${filas.length ? `<div class="sal-tabla tend-tabla"><div class="sal-fila sal-cab"><span>${th('nombre', 'Producto')}</span><span>${th('consumo', 'Consumo')}</span><span>${th('diario', 'Al día')}</span><span>${th('disponible', 'Disponible')}</span><span>${th('enCamino', 'En camino')}</span><span>${th('cobertura', 'Cobertura')}</span><span>${th('sugerido', 'Sugerido')}</span></div>
      ${filas.slice(0, 300).map(f => `<div class="sal-fila"><span class="sal-n"><button type="button" class="sal-ver tend-ver" data-k="${esc(f.clave)}">${esc(f.nombre)}</button></span><span data-l="Consumo">${fmt(f.consumo)}${f.fuera > 0 ? `<small class="tend-fuera">${st.quien === 'SAR' ? 'y ' : ''}${fmt(f.fuera)} a otros${st.quien === 'SAR' ? '' : ' centros'}</small>` : ''}</span><span data-l="Al día">${fmt(f.diario)}</span><span data-l="Disponible">${fmt(f.disponible)}</span><span data-l="En camino">${fmt(f.enCamino)}</span><span data-l="Cobertura" class="${f.cobertura != null && f.cobertura < st.seg ? 'act-sin' : ''}">${f.cobertura == null ? 'sin consumo' : fmt(f.cobertura) + ' días'}</span><span data-l="Sugerido"><b>${fmt(f.sugerido)}</b></span></div>`).join('')}</div>${filas.length > 300 ? '<p class="act-hint">Se muestran 300; el Excel trae todos.</p>' : ''}`
      : '<p class="act-hint">Sin consumo ni stock para mostrar con estos filtros.</p>'}</section>`;
  }

  function dibujar(desde) {
    const c = document.getElementById('tend-chart'); if (!c || typeof window.Chart !== 'function') return;
    const res = resumenConsumo(filtrar(movs, { clave: st.clave, bodega: st.bodega, zona: st.zona, ubicacion: st.ubicacion, desde }).filter(cuenta(st.quien)), { dias: st.dias });
    if (grafico) { try { grafico.destroy(); } catch (e) { /* ya no existe */ } }
    grafico = new window.Chart(c, { type: 'bar', data: { labels: res.semanas.map(s => 'Sem. ' + s.inicio), datasets: [{ label: 'Consumo semanal', data: res.semanas.map(s => s.q), backgroundColor: '#1A3668', borderRadius: 4 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
  }

  function exportar() {
    const XL = window.XLSX; if (!XL) { toast('Excel', 'El generador de Excel aún no carga. Intenta de nuevo en unos segundos.', 'warning'); return; }
    const filas = filasTabla(Date.now() - st.dias * DIA), hoy = new Date().toISOString().slice(0, 10);
    const aoa = [[`Tendencias de consumo · últimos ${st.dias} días · compra para ${st.horizonte} días + seguridad ${st.seg} días${st.bodega ? ' · ' + st.bodega : ''}${st.zona ? ' · ' + st.zona : ''}${st.ubicacion ? ' · ' + st.ubicacion : ''} · ${st.quien === 'SAR' ? 'cuenta solo lo que usa el SAR' : 'cuenta todas las salidas'}`], [],
      ['Producto', 'ID producto', `Consumo ${st.dias} días`, 'Promedio diario', 'Disponible', 'En camino (OC)', 'Cobertura (días)', 'Sugerido a comprar', 'Entregado a otros centros y Corporación'],
      ...filas.map(f => [f.nombre, f.codigo, f.consumo, f.diario, f.disponible, f.enCamino, f.cobertura == null ? 'sin consumo' : f.cobertura, f.sugerido, f.fuera])];
    const ws = XL.utils.aoa_to_sheet(aoa), wb = XL.utils.book_new(); ws['!cols'] = [{ wch: 44 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 18 }, { wch: 38 }];
    XL.utils.book_append_sheet(wb, ws, 'Tendencias'); XL.writeFile(wb, `Tendencias_consumo_${hoy}.xlsx`);
  }

  function enlazar(r) {
    const q = r.querySelector('#tend-q');
    if (q) q.addEventListener('change', () => { const v = norm(q.value); st.clave = v; pintar(); });
    const on = (id, f) => { const e = r.querySelector(id); if (e) e.addEventListener('change', () => f(e.value)); };
    on('#tend-b', (v) => { st.bodega = v; pintar(); });
    on('#tend-c', (v) => { st.quien = v === 'SAR' ? 'SAR' : 'TODO'; pintar(); });
    on('#tend-z', (v) => { st.zona = v; st.ubicacion = ''; pintar(); });
    on('#tend-u', (v) => { st.ubicacion = v; pintar(); });
    on('#tend-p', (v) => { st.dias = Number(v) || 30; cargar(false); });
    on('#tend-h', (v) => { st.horizonte = Math.min(365, Math.max(1, Math.round(num(v)) || 30)); pintar(); });
    on('#tend-s', (v) => { st.seg = Math.min(120, Math.max(0, Math.round(num(v)))); pintar(); });
    r.querySelectorAll('.tend-hc').forEach(b => b.addEventListener('click', () => { st.horizonte = Number(b.dataset.h); pintar(); }));
    const a = r.querySelector('#tend-act'); if (a) a.addEventListener('click', () => cargar(true));
    const x = r.querySelector('#tend-xls'); if (x) x.addEventListener('click', exportar);
    r.querySelectorAll('.tend-ord').forEach(b => b.addEventListener('click', () => { const k = b.dataset.k; st.asc = st.k === k ? !st.asc : true; st.k = k; pintar(); }));
    r.querySelectorAll('.tend-ver').forEach(b => b.addEventListener('click', () => { st.clave = b.dataset.k; pintar(); const t = r.querySelector('.tend-ficha'); if (t && t.scrollIntoView) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  }

  const api = { abrir, cargar, leerMovs, normalizar, filtrar, cuenta, fueraDe, resumenConsumo, duraciones, proyeccion, stockMap, enCaminoMap, tabla, ordenar, fechaDe, TIPOS, _st: st, _set: (m, s, c) => { movs = m || []; stock = s || []; camino = c || []; } };
  window.SAR_Tendencias = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
