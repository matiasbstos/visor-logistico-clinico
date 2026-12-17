/* ==========================================================================
   EXISTENCIAS: BUSCAR POR LOTE Y POR ORDEN DE COMPRA · LLEGADAS POR LOTE (v21.306, docs/DECISIONES.md 4.339)
   window.SAR_ExistBusq

   Pedido del usuario (11-12): «en el buscador de existencias, buscar aparte de por nombre, por lote y por orden de compra» y
   «en el detalle del producto, cuándo llegó y en base a qué orden de compra llegó».

   - Selector «Nombre · Lote · Orden de compra» encima de #inventory-search-input. Nombre = búsqueda de siempre (script.js).
     Lote = lote de las fichas de Insumos (batches[] o batch), comparado sin mayúsculas, guiones, espacios ni puntos (igual que
     canonLote de la Regularización, 4.328); coincidencia parcial desde 3 caracteres.
     Orden de compra = productos y lotes que llegaron con esa OC; coincidencia parcial del N° («1030» → 1298355-1030-AG26).
   - De dónde sale la OC (solo lectura, nada escribe stock):
       · Historial_Movimientos de llegada: INGRESO_OC (recepción en Seguimiento de OC: oc, ocId, recId, proveedor, lotes),
         INGRESO_PROVEEDOR (ingreso manual: oc = «N° OC o documento» si parece un N° de OC), INGRESO_INVENTARIO (ingreso rápido
         con OC), REGULARIZACION (ordenCompraRef) y, en movimientos antiguos, el texto «OC …» del documento.
       · Seguimiento_OC: recepciones[].detalle (producto, lote, cantidad, fecha).
       · Etiquetas BUL (Contadores tipo bulto): oc, proveedor y fechaRecepcion por lote.
       · Ficha de Insumos: ultimaOC (ingreso rápido).
     Caché ligera: esas fuentes se leen UNA vez (al primer uso del modo OC) y duran 10 min; si el N° está completo se consulta
     además Historial_Movimientos where oc == N° (movimientos más allá del tope de la caché). La escritura va con debounce.
   - Detalle del producto (ficha-producto.js): «Llegadas por lote» = el PRIMER movimiento de llegada de cada lote.
   Lógica pura exportada para tests/existencias-lote-oc.js.
   ========================================================================== */
(function (window, document) {
  'use strict';
  /* Cargado dos veces (p. ej. un <script> repetido tras resolver un conflicto): la segunda copia tendría su propio modo y el selector
     quedaría hablando con la primera mientras script.js lee la segunda (búsqueda por OC sin resultados). Se reusa la primera. */
  if (window.SAR_ExistBusq && window.SAR_ExistBusq._instancia) { if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_ExistBusq; return; }
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  // =========================================================================
  // 1. LÓGICA PURA
  // =========================================================================

  /* Lote canónico: el mismo criterio que SAR_Regularizacion.canonLote (4.328): mayúsculas y solo letras y números
     («L-2451 b» = «L2451B»). Si el módulo de regularización está cargado se usa el suyo, así hay una sola regla. */
  function canonLote(raw) {
    const R = window.SAR_Regularizacion;
    if (R && typeof R.canonLote === 'function') return R.canonLote(raw);
    return String(raw == null ? '' : raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  /** ¿El lote es un «sin lote»? (S/L, N/A, vacío): no sirve para buscar ni para cruzar. */
  const sinLote = (raw) => ['', 'SL', 'NA', 'SN', 'SINLOTE'].includes(canonLote(raw));

  /* N° de OC canónico: mayúsculas, sin espacios, guiones unificados y sin el prefijo «OC», «O.C.», «N°» u «orden de compra».
     Se conservan los guiones: «1030» no debe encontrar «…355-1030…» por casualidad uniendo dos tramos. */
  function canonOC(raw) {
    let s = String(raw == null ? '' : raw).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
    s = s.replace(/^(ORDEN\s+DE\s+COMPRA|O\.?\s?C\.?)(?=[\s:#N°º.\d]|$)\s*/, '').replace(/^(N\s?[°ºO]\.?|NRO\.?|#)\s*/, '').replace(/^[:#.\s]+/, '');
    return s.replace(/[‐-―−]/g, '-').replace(/\s+/g, '');
  }
  /** ¿Parece un N° de orden de compra de Mercado Público? (1298355-1030-AG26, 1298355-936-CM26 o sin el sufijo: 1298355-1030). */
  const esNumeroOC = (v) => /^\d{3,}-\d{1,6}(-[A-Z0-9]{2,6})?$/.test(canonOC(v));
  /** ¿El N° está completo (con el sufijo del año)? Solo entonces se consulta Firestore por igualdad. */
  const ocCompleta = (v) => /^\d{3,}-\d{1,6}-[A-Z0-9]{2,6}$/.test(canonOC(v));
  /** Coincidencia de texto canónico: parcial desde 3 caracteres; con 1–2 caracteres solo exacta. */
  function coincideParcial(valorCanon, qCanon) {
    if (!valorCanon || !qCanon) return false;
    return qCanon.length >= 3 ? valorCanon.includes(qCanon) : valorCanon === qCanon;
  }
  const coincideOC = (oc, q) => coincideParcial(canonOC(oc), canonOC(q));

  /** Lotes de una ficha de Insumos: batches[] (multi-lote) o el campo batch. → [{lote, cantidad, vence}] */
  function lotesDeFicha(d) {
    d = d || {};
    if (Array.isArray(d.batches) && d.batches.length) return d.batches.map(b => ({ lote: String((b && b.batch) || 'S/L'), cantidad: num(b && b.quantity), vence: (b && b.expirationDate) || '' }));
    const l = d.batch || d.lote;
    return l ? [{ lote: String(l), cantidad: num(d.quantity != null ? d.quantity : d.cantidad), vence: d.expirationDate || d.vencimiento || '' }] : [];
  }
  /** Lotes de la ficha que coinciden con lo escrito (modo Lote). [] si no coincide ninguno. */
  function coincideLote(d, q) {
    const qc = canonLote(q); if (!qc) return [];
    return lotesDeFicha(d).filter(x => !sinLote(x.lote) && coincideParcial(canonLote(x.lote), qc));
  }

  /* Tipos de movimiento que significan que el producto LLEGÓ al SAR (no correcciones, anulaciones ni devoluciones de bandeja). */
  const TIPOS_LLEGADA = ['INGRESO_OC', 'RECEPCION_OC', 'INGRESO_PROVEEDOR', 'INGRESO_INVENTARIO', 'INGRESO_LEVANTAMIENTO', 'REGULARIZACION', 'carga masiva', 'entrada', 'INGRESO'];
  /* Los que pueden traer N° de OC (para la caché del modo OC; «in» admite hasta 30 valores). */
  const TIPOS_CON_OC = ['INGRESO_OC', 'RECEPCION_OC', 'INGRESO_PROVEEDOR', 'INGRESO_INVENTARIO', 'REGULARIZACION', 'INGRESO_LEVANTAMIENTO'];
  function esLlegada(m) {
    if (!m || !TIPOS_LLEGADA.includes(m.type)) return false;
    if (m.revierteA || m.anulado || m.anulada || m.sinEfectoStock) return false;
    const o = String(m.bodegaOrigen || m.origin || '');
    if (o.startsWith('BANDEJA:') || m.tipoAccion === 'ENTRADA') return false;   /* devolución de bandeja: no es una llegada */
    return true;
  }
  /** Fecha cualquiera (Timestamp, {seconds}, Date, ISO, AAAA-MM-DD) → Date | null. AAAA-MM-DD se toma a mediodía (sin corrimiento de día). */
  function fechaDe(v) {
    if (!v) return null;
    try {
      if (typeof v.toDate === 'function') return v.toDate();
      if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
      if (v instanceof Date) return isNaN(v) ? null : v;
      const s = String(v), d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T12:00:00' : s);
      return isNaN(d) ? null : d;
    } catch (e) { return null; }
  }
  const fechaMov = (m) => m && (m._f || fechaDe(m.date || m.timestamp || m.fecha || m.fechaHora));
  /** DD-MM-AAAA en hora de Chile. */
  function fmtDia(d) {
    d = d instanceof Date ? d : fechaDe(d); if (!d || isNaN(d)) return '—';
    try {
      const p = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(d), g = (t) => (p.find(x => x.type === t) || {}).value;
      if (g('day') && g('month') && g('year')) return `${g('day')}-${g('month')}-${g('year')}`;
    } catch (e) { /* sin Intl con zona: hora local */ }
    const z = (n) => String(n).padStart(2, '0'); return `${z(d.getDate())}-${z(d.getMonth() + 1)}-${d.getFullYear()}`;
  }

  /** OC del movimiento: oc → ordenCompraRef → «OC …» dentro del documento. Lo que no parece N° de OC (p. ej. «FACTURA 1234»)
   *  vuelve como `doc` (documento) y no como OC. → { oc, doc } */
  function ocDeMov(m) {
    m = m || {};
    const directos = [m.oc, m.ordenCompraRef, m.numeroOC].map(x => String(x == null ? '' : x).trim()).filter(Boolean);
    for (const x of directos) if (esNumeroOC(x)) return { oc: canonOC(x), doc: '' };
    const txt = String(m.document || m.documento || '');
    const r = /\bOC\s*[:#N°º.]*\s*([0-9]{3,}-[0-9]{1,6}(?:-[A-Z0-9]{2,6})?)/i.exec(txt);
    if (r) return { oc: canonOC(r[1]), doc: '' };
    return { oc: '', doc: directos[0] || '' };
  }
  /** Por qué no tiene OC (texto entre paréntesis de «Sin OC (…)»). '' = movimiento antiguo: se muestra «—». */
  function origenSinOC(m) {
    m = m || {};
    const t = m.type, o = String(m.bodegaOrigen || m.origin || '');
    if (o === 'PRESTAMO' || m.origenTipo === 'prestamo_otro_centro' || /pr[eé]stamo/i.test(m.purchaseType || '')) return 'préstamo de otro centro';
    if (t === 'REGULARIZACION') return 'regularización';
    if (t === 'INGRESO_LEVANTAMIENTO') return 'levantamiento';
    if (t === 'INGRESO_INVENTARIO') return 'ingreso rápido de inventario';
    if (t === 'INGRESO_PROVEEDOR') return 'ingreso manual';
    if (t === 'carga masiva') return 'carga masiva';
    return '';
  }
  /** Lotes del movimiento con su cantidad: lotes[] (registro único 4.325) o batch + quantity. */
  function lotesDeMov(m) {
    m = m || {};
    if (Array.isArray(m.lotes) && m.lotes.length) return m.lotes.map(x => ({ lote: String((x && (x.lote || x.batch)) || 'S/L'), q: Math.abs(num(x && (x.q != null ? x.q : x.cantidad))) }));
    return [{ lote: String(m.batch || m.lote || 'S/L'), q: Math.abs(num(m.quantity != null ? m.quantity : m.cantidad)) }];
  }
  /** Una llegada de un lote a partir de un movimiento. */
  function llegadaDe(m, l) {
    const o = ocDeMov(m);
    return {
      lote: l.lote, fecha: fechaMov(m) || null, oc: o.oc, doc: o.doc, ocId: o.oc && m.ocId ? String(m.ocId) : '',
      proveedor: String(m.proveedor || m.provider || '').trim().replace(/^S\/I$/i, ''), cantidad: l.q, tipo: m.type || '',
      origen: o.oc ? '' : origenSinOC(m), recId: m.recId || '', fuente: 'mov'
    };
  }
  /** Todas las llegadas (una por movimiento y lote), de la más vieja a la más nueva; las sin fecha al final. */
  function registrosLlegada(movs) {
    const out = [];
    (movs || []).forEach(m => { if (esLlegada(m)) lotesDeMov(m).forEach(l => out.push({ ...llegadaDe(m, l), insumoId: m.insumoId || m.idInsumoDestino || '', nombre: m.insumoName || m.item || '' })); });
    return out.sort((a, b) => (a.fecha ? a.fecha.getTime() : Infinity) - (b.fecha ? b.fecha.getTime() : Infinity));
  }
  /** Llegada según la etiqueta BUL (cuando el lote no tiene movimiento de llegada). */
  function llegadaDeBulto(b) {
    return { lote: String(b.lote || 'S/L'), fecha: fechaDe(b.fechaRecepcion) || null, oc: esNumeroOC(b.oc) ? canonOC(b.oc) : '', doc: '', ocId: '', proveedor: String(b.proveedor || '').trim(), cantidad: 0, tipo: 'BULTO', origen: '', recId: b.rec || '', fuente: 'bulto', insumoId: b.insumoId || '', nombre: b.nombre || '' };
  }

  /**
   * Llegadas por lote para el detalle del producto.
   * movs: movimientos del producto (cualquier orden). stock: filas [{lote, cantidad}] de lo que hay hoy (filasStock de la ficha).
   * opc.bultos: etiquetas BUL del producto (respaldo si un lote con stock no tiene movimiento de llegada). opc.extra: cuántos
   * lotes SIN stock (los de llegada más reciente) se agregan al final (3 por defecto).
   * → [{ lote, enStock, fecha, oc, ocId, proveedor, cantidad, tipo, origen, doc, fuente, otrasOC:[…], veces }]
   *   fecha/oc/… = PRIMER movimiento de llegada del lote; otrasOC = otras OC con las que volvió a llegar el mismo lote.
   */
  function llegadasPorLote(movs, stock, opc) {
    const o = opc || {}, extra = o.extra == null ? 3 : o.extra;
    const regs = registrosLlegada(movs), porLote = new Map();
    regs.forEach(r => { const k = canonLote(r.lote) || 'SL'; const x = porLote.get(k); if (!x) porLote.set(k, { ...r, veces: 1, otrasOC: [], ultima: r.fecha }); else { x.veces++; if (r.oc && r.oc !== x.oc && !x.otrasOC.includes(r.oc)) x.otrasOC.push(r.oc); if (r.fecha && (!x.ultima || r.fecha > x.ultima)) x.ultima = r.fecha; } });
    const bultos = (o.bultos || []).filter(b => b && b.tipo !== 'evento-bulto' && b.nivel !== 'unidad' && !b.anulado && !['ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase()));
    const deBulto = (k) => { const l = bultos.filter(b => (canonLote(b.lote) || 'SL') === k).map(llegadaDeBulto).sort((a, b) => (a.fecha ? a.fecha.getTime() : Infinity) - (b.fecha ? b.fecha.getTime() : Infinity)); return l.find(x => x.oc) || l[0] || null; };
    const stockPorLote = new Map();
    (stock || []).forEach(s => { const k = canonLote(s.lote) || 'SL'; const x = stockPorLote.get(k) || { lote: s.lote, cantidad: 0 }; x.cantidad += num(s.cantidad); stockPorLote.set(k, x); });
    const out = [];
    stockPorLote.forEach((s, k) => {
      let r = porLote.get(k);
      if (r && !r.oc) { const b = deBulto(k); if (b && b.oc) r = { ...r, oc: b.oc, origen: '', ocDesde: 'etiqueta' }; }   /* la etiqueta BUL completa la OC que el movimiento no trae */
      if (!r) { const b = deBulto(k); r = b ? { ...b, veces: 0, otrasOC: [] } : { lote: s.lote, fecha: null, oc: '', ocId: '', proveedor: '', cantidad: 0, tipo: '', origen: '', doc: '', fuente: 'ninguna', veces: 0, otrasOC: [] }; }
      out.push({ ...r, lote: s.lote, enStock: s.cantidad });
    });
    const sinStock = [...porLote.entries()].filter(([k]) => !stockPorLote.has(k)).map(([, r]) => r)
      .sort((a, b) => ((b.ultima || b.fecha) ? (b.ultima || b.fecha).getTime() : 0) - ((a.ultima || a.fecha) ? (a.ultima || a.fecha).getTime() : 0)).slice(0, Math.max(0, extra));
    sinStock.forEach(r => out.push({ ...r, enStock: 0 }));
    return out;
  }

  /**
   * Modo OC: qué fichas llegaron con una OC que coincide con lo escrito.
   * registros: llegadas [{insumoId, nombre, lote, oc, fecha, proveedor, cantidad}] (movimientos, recepciones de Seguimiento_OC, etiquetas).
   * fichas: [{id, data}] (data = documento de Insumos o ítem virtual de bandeja).
   * → Map(id → [{oc, fecha, lote, proveedor, cantidad}]) ordenado por fecha; una entrada por OC + lote (la llegada más antigua).
   */
  function buscarPorOC(q, registros, fichas) {
    const out = new Map(), qc = canonOC(q); if (!qc) return out;
    const regs = (registros || []).filter(r => r && r.oc && coincideParcial(canonOC(r.oc), qc));
    const porId = new Map(), porNombre = new Map();
    regs.forEach(r => { if (r.insumoId) { const l = porId.get(r.insumoId) || []; l.push(r); porId.set(r.insumoId, l); } const n = norm(r.nombre); if (n) { const l = porNombre.get(n) || []; l.push(r); porNombre.set(n, l); } });
    (fichas || []).forEach(f => {
      const d = (f && f.data) || {}, id = f && f.id, lotes = new Set(lotesDeFicha(d).map(x => canonLote(x.lote)));
      const cand = [...(porId.get(id) || []), ...(porNombre.get(norm(d.name || d.nombre || d.descripcion)) || []).filter(r => r.insumoId === id || sinLote(r.lote) || lotes.has(canonLote(r.lote)))];
      if (d.ultimaOC && coincideParcial(canonOC(d.ultimaOC), qc)) cand.push({ oc: canonOC(d.ultimaOC), fecha: null, lote: '', proveedor: '', cantidad: 0, fuente: 'ficha' });
      if (!cand.length) return;
      /* una entrada por OC + lote: la llegada más antigua, completada con proveedor e id de OC de las demás fuentes */
      const uno = new Map();
      cand.forEach(r => {
        const nuevo = { oc: canonOC(r.oc), fecha: r.fecha || null, lote: sinLote(r.lote) ? '' : String(r.lote), proveedor: r.proveedor || '', cantidad: num(r.cantidad), ocId: r.ocId || '' };
        const k = nuevo.oc + '|' + (canonLote(nuevo.lote) || 'SL'), x = uno.get(k);
        if (!x) { uno.set(k, nuevo); return; }
        const masVieja = !!nuevo.fecha && (!x.fecha || nuevo.fecha < x.fecha), base = masVieja ? nuevo : x, otra = masVieja ? x : nuevo;
        uno.set(k, { ...base, fecha: base.fecha || otra.fecha, proveedor: base.proveedor || otra.proveedor, ocId: base.ocId || otra.ocId });
      });
      let l = [...uno.values()];
      /* una llegada sin lote (recepción sin lote anotado, marca «ultimaOC» de la ficha) sobra si ya hay otra de la misma OC con lote */
      if (l.length > 1) l = l.filter(x => x.lote || !l.some(y => y !== x && y.oc === x.oc && y.lote));
      out.set(id, l.sort((a, b) => (a.fecha ? a.fecha.getTime() : Infinity) - (b.fecha ? b.fecha.getTime() : Infinity)));
    });
    return out;
  }

  /** Texto de lo que coincidió (sin HTML). hit = {modo:'lote', lotes:[…]} | {modo:'oc', llegadas:[…]} */
  function textoCoincidencia(hit) {
    if (!hit) return '';
    if (hit.modo === 'lote') return (hit.lotes || []).map(x => `Lote ${x.lote}${x.cantidad ? ' (' + num(x.cantidad).toLocaleString('es-CL') + ' u.)' : ''}`).join(' · ');
    if (hit.modo === 'oc') return (hit.llegadas || []).map(x => `OC ${x.oc}${x.fecha ? ' · llegó ' + fmtDia(x.fecha) : ''}${x.lote ? ' · lote ' + x.lote : ''}`).join(' | ');
    return '';
  }

  /** Registros de llegada desde las recepciones de una OC de Seguimiento_OC (sin las anuladas). */
  function registrosDeOC(oc) {
    const out = []; if (!oc || !oc.numeroOC) return out;
    (oc.recepciones || []).filter(r => r && !r.anulada).forEach(r => (r.detalle || []).forEach(d => out.push({ insumoId: '', nombre: d.insumoName || d.descripcion || '', lote: d.lote || 'S/L', oc: canonOC(oc.numeroOC), ocId: oc.id || '', fecha: fechaDe(r.fecha), proveedor: String(oc.proveedor || '').trim(), cantidad: num(d.cantidad), fuente: 'oc' })));
    return out;
  }

  // =========================================================================
  // 2. MODO DEL BUSCADOR (localStorage, por usuario del equipo: es una comodidad)
  // =========================================================================
  const MODOS = ['nombre', 'lote', 'oc'];
  const CLAVE = 'sar-existencias-modo-busqueda';
  const TEXTOS = {
    nombre: 'Buscar medicamento por nombre o código...',
    lote: 'Escribe el lote (p. ej. L-2451-B), sin importar guiones ni espacios',
    oc: 'N° de orden de compra (p. ej. 1030 o 1298355-1030-AG26)'
  };
  let modoActual = 'nombre';
  try { const g = window.localStorage && window.localStorage.getItem(CLAVE); if (MODOS.includes(g)) modoActual = g; } catch (e) { /* sin almacenamiento: queda «nombre» */ }
  const modo = () => modoActual;

  function pintarModo() {
    if (!document || !document.getElementById) return;
    const inp = document.getElementById('inventory-search-input');
    if (inp) { inp.placeholder = TEXTOS[modoActual]; inp.setAttribute('aria-label', TEXTOS[modoActual]); inp.title = TEXTOS[modoActual]; inp.inputMode = modoActual === 'oc' ? 'text' : ''; }
    document.querySelectorAll('#inv-modo-busqueda [data-modo]').forEach(b => { const on = b.dataset.modo === modoActual; b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
  }
  function fijarModo(m, opc) {
    if (!MODOS.includes(m)) return;
    modoActual = m;
    try { window.localStorage.setItem(CLAVE, m); } catch (e) { /* sin almacenamiento */ }
    pintarModo();
    if (!(opc && opc.sinFiltrar) && typeof window.applyInventoryFilters === 'function') window.applyInventoryFilters();
  }

  // =========================================================================
  // 3. BÚSQUEDA (la llama applyInventoryFilters de script.js)
  // =========================================================================
  let hits = new Map();
  const cache = { en: 0, registros: [], cargando: null, exactos: new Map() };
  const VIGENCIA = 10 * 60 * 1000;

  /** Lee una vez (10 min) las llegadas con OC: movimientos de llegada, recepciones de Seguimiento_OC y etiquetas BUL. */
  function cargarCache() {
    if (cache.cargando) return cache.cargando;
    if (cache.en && Date.now() - cache.en < VIGENCIA) return Promise.resolve();
    const F = fs(), D = db(); if (!F || !D) return Promise.resolve();
    const leer = (q) => F.getDocs(q).then(sn => { const l = []; sn.forEach(d => l.push({ id: d.id, ...d.data() })); return l; }).catch(() => []);
    const leerBultosTodos = async () => {
      try {
        const B = window.SAR_Bultos;
        if (B && typeof B.consultarTodosBultos === 'function') {
          const items = await B.consultarTodosBultos();
          return items.map(x => ({ id: x.id, ...x.data }));
        }
        const colC = F.collection(D, 'Contadores'), out = [], tamPagina = 3000, maxPaginas = 12, puedePaginar = typeof F.startAfter === 'function';
        let ultimo = null;
        for (let pag = 0; pag < maxPaginas; pag++) {
          const conds = [F.where('tipo', '==', 'bulto')];
          if (ultimo && puedePaginar) conds.push(F.startAfter(ultimo));
          conds.push(F.limit(tamPagina));
          const sn = await F.getDocs(F.query(colC, ...conds));
          const docs = Array.isArray(sn && sn.docs) ? sn.docs : (() => { const a = []; if (sn && sn.forEach) sn.forEach(d => a.push(d)); return a; })();
          docs.forEach(d => out.push({ id: d.id, ...d.data() }));
          if (docs.length < tamPagina || !puedePaginar) break;
          ultimo = docs[docs.length - 1];
        }
        return out;
      } catch (e) { return []; }
    };
    cache.cargando = Promise.all([
      leer(F.query(F.collection(D, 'Historial_Movimientos'), F.where('type', 'in', TIPOS_CON_OC), F.limit(2500))),
      leer(F.collection(D, 'Seguimiento_OC')),
      leerBultosTodos()
    ]).then(([movs, ocs, bultos]) => {
      const regs = registrosLlegada(movs).filter(r => r.oc);
      ocs.forEach(o => registrosDeOC(o).forEach(r => regs.push(r)));
      bultos.filter(b => b.nivel !== 'unidad' && !b.anulado && !['ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase()) && esNumeroOC(b.oc)).forEach(b => regs.push(llegadaDeBulto(b)));
      cache.registros = regs; cache.en = Date.now();
    }).finally(() => { cache.cargando = null; });
    return cache.cargando;
  }
  /** N° completo: además, consulta exacta por igualdad (movimientos que no alcanzaron a entrar en la caché). */
  async function consultaExacta(oc) {
    if (cache.exactos.has(oc)) return cache.exactos.get(oc);
    const F = fs(), D = db(); if (!F || !D) return [];
    const l = [];
    for (const campo of ['oc', 'ordenCompraRef']) {
      try { const sn = await F.getDocs(F.query(F.collection(D, 'Historial_Movimientos'), F.where(campo, '==', oc), F.limit(300))); sn.forEach(d => l.push({ id: d.id, ...d.data() })); } catch (e) { /* sin índice o sin permiso: queda la caché */ }
    }
    const regs = registrosLlegada(l).filter(r => r.oc);
    cache.exactos.set(oc, regs); return regs;
  }

  let ultimaFichas = null, ultimoOC = new Map();
  /** Antes de filtrar: en modo OC prepara las llegadas que coinciden (async). Limpia lo que coincidió en la búsqueda anterior. */
  async function preparar(texto, fichas) {
    hits = new Map(); ultimoOC = new Map(); ultimaFichas = null;
    if (modoActual !== 'oc') return;
    const qc = canonOC(texto); if (qc.length < 2) return;
    try { await cargarCache(); } catch (e) { /* sin datos: no coincide nada */ }
    let regs = cache.registros;
    if (ocCompleta(qc)) { try { regs = regs.concat(await consultaExacta(qc)); } catch (e) { /* noop */ } }
    const lista = (fichas || []).map(s => ({ id: s.id, data: typeof s.data === 'function' ? s.data() : s.data }));
    ultimoOC = buscarPorOC(qc, regs, lista); ultimaFichas = lista;
  }
  /** ¿La ficha coincide en el modo actual? Guarda lo que coincidió para mostrarlo en la fila. */
  function coincide(id, data, texto) {
    if (modoActual === 'lote') { const l = coincideLote(data, texto); if (!l.length) return false; hits.set(id, { modo: 'lote', lotes: l }); return true; }
    if (modoActual === 'oc') { const l = ultimoOC.get(id); if (!l || !l.length) return false; hits.set(id, { modo: 'oc', llegadas: l }); return true; }
    return true;
  }
  /** HTML (escapado) de lo que coincidió, bajo el nombre del producto. '' si no hay búsqueda por lote u OC. */
  function htmlCoincidencia(id) {
    const h = hits.get(id); if (!h) return '';
    if (h.modo === 'lote') return `<div class="exb-hit"><i class="ph-bold ph-barcode" aria-hidden="true"></i> <span>${esc(textoCoincidencia(h))}</span></div>`;
    const l = h.llegadas || [], vis = l.slice(0, 2), mas = l.length - vis.length;
    /* el N° de OC no se corta (white-space: nowrap); fecha y lote van en la línea de abajo */
    const una = (x) => `<b class="exb-oc">OC ${esc(x.oc)}</b>${x.fecha || x.lote ? '<br>' + esc([x.fecha ? 'llegó ' + fmtDia(x.fecha) : '', x.lote ? 'lote ' + x.lote : ''].filter(Boolean).join(' · ')) : ''}`;
    return `<div class="exb-hit"><i class="ph-bold ph-receipt" aria-hidden="true"></i> <span>${vis.map(una).join('<br>')}${mas > 0 ? ` <small>+${Number(mas)} más</small>` : ''}</span></div>`;
  }

  // =========================================================================
  // 4. ABRIR UNA OC EN SEGUIMIENTO DE OC
  // =========================================================================
  /** Id de la OC en Seguimiento_OC por su N° (exacto), o '' si no está. */
  async function idDeOC(numero) {
    const F = fs(), D = db(), n = canonOC(numero); if (!F || !D || !n) return '';
    try { const sn = await F.getDocs(F.query(F.collection(D, 'Seguimiento_OC'), F.where('numeroOC', '==', n), F.limit(1))); let id = ''; sn.forEach(d => { if (!id) id = d.id; }); return id; } catch (e) { return ''; }
  }
  function abrirOC(id) {
    if (!id) return;
    const m = document.querySelector('.menu-item[data-target="view-seguimiento-oc"]'); if (m) m.click();
    const so = window.SAR_SeguimientoOC; if (so && so.abrirCuando) so.abrirCuando(id);
  }

  // =========================================================================
  // 5. MONTAJE DEL SELECTOR
  // =========================================================================
  function montar() {
    const seg = document.getElementById('inv-modo-busqueda'); if (!seg || seg.dataset.listo) return;
    seg.dataset.listo = '1';
    seg.addEventListener('click', (e) => { const b = e.target.closest('[data-modo]'); if (b) fijarModo(b.dataset.modo); });
    seg.addEventListener('keydown', (e) => {   /* flechas entre opciones, como unas pestañas */
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault(); const i = MODOS.indexOf(modoActual), j = e.key === 'Home' ? 0 : e.key === 'End' ? MODOS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + MODOS.length) % MODOS.length;
      fijarModo(MODOS[j]); const b = seg.querySelector(`[data-modo="${MODOS[j]}"]`); if (b) b.focus();
    });
    pintarModo();
  }
  if (document && document.addEventListener) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar); else montar(); }

  const api = {
    MODOS, TEXTOS, TIPOS_LLEGADA, TIPOS_CON_OC,
    canonLote, canonOC, sinLote, esNumeroOC, ocCompleta, coincideParcial, coincideOC, lotesDeFicha, coincideLote,
    esLlegada, fechaDe, fmtDia, ocDeMov, origenSinOC, lotesDeMov, registrosLlegada, llegadasPorLote, buscarPorOC, textoCoincidencia, registrosDeOC,
    modo, fijarModo, preparar, coincide, htmlCoincidencia, idDeOC, abrirOC, montar,
    _cache: cache, _ultimaFichas: () => ultimaFichas, _instancia: 1
  };
  window.SAR_ExistBusq = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
