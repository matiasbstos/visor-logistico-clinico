/* ==========================================================================
   REGULARIZACIÓN DE INGRESOS Y ETIQUETADO DE STOCK FÍSICO (v21.286)
   Submenú / pestaña dentro de «Ingresos» para contabilizar, ratificar, rectificar datos
   y etiquetar stock físico antiguo (cajas cerradas, cajas abiertas y hallazgos no ingresados)
   sin duplicar el inventario existente ni contaminar reportes de compras por OC.
   · Reutiliza el modelo de Insumos, el estándar de correlativos (REG-AAAA-NNNNN) y el motor
     de Bultos y Etiquetas (SAR_Bultos: Caja Principal + Etiquetas Interiores «Va dentro de BUL-…»).
   · Sin colecciones nuevas: persiste en Insumos, Historial_Movimientos (type: 'REGULARIZACION')
     y Contadores (bulto-BUL-… y reg-REG-…) en UNA transacción (runTransaction); el historial va por SAR_Mov.registrar.
   · v21.286: portado sobre main (DECISIONES 4.328).
   ========================================================================== */
(function (window, document) {
  'use strict';

  const fs = () => window.firebaseFirestore;
  const db = () => window.firebaseDb;
  const auth = () => window.firebaseAuth;
  const usuario = () => { const a = auth(); return (a && a.currentUser && a.currentUser.email) || 'Usuario'; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const ent = (v) => Math.max(0, Math.floor(num(v)));
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const normBod = (t) => norm(t).replace(/\s+sar$/, '').trim();
  const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
  const hoyISO = () => new Date().toISOString().slice(0, 10);
  /** 4.358: confirmación (SAR_Progreso o confirm del navegador). */
  async function preguntar(o, plano) {
    const P = window.SAR_Progreso;
    if (P && P.confirmar) return !!(await P.confirmar(o));
    return typeof window.confirm === 'function' ? !!window.confirm(plano) : true;
  }
  /* Una transacción de Firestore admite 500 escrituras: 450 interiores + caja + 2 fichas + historial + REG + correlativo caben en una. */
  const MAX_INTERIORES = 450;

  // =========================================================================
  // 1. LÓGICA PURA Y REGLAS DE NEGOCIO (TESTEABLES EN UNIDAD.JS)
  // =========================================================================

  function normalizarLote(raw, sinLote) {
    if (sinLote) return 'S/L';
    return String(raw == null ? '' : raw).trim().toUpperCase();
  }

  function canonLote(raw) {
    return String(raw == null ? '' : raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  /** 4.358 (B.A.): el lote escrito «ab 123» se guarda con el nombre del lote que ya existe (AB-123), nunca como otro lote. */
  function loteExistenteCanonico(lote, existentes) {
    const c = canonLote(lote);
    if (!c || c === 'SL') return lote;
    return (existentes || []).find(x => x && canonLote(x) === c) || lote;
  }
  const esFecha = (v) => /^\d{4}-\d{2}-\d{2}/.test(String(v || ''));

  function distanciaLevenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    if (Math.abs(a.length - b.length) > 2) return 99;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  /** Advierte si el lote escrito es muy similar a uno existente del mismo producto (ignorando guiones/espacios o 1 carácter). */
  function buscarLoteSimilar(loteEscrito, lotesExistentes) {
    const limpio = normalizarLote(loteEscrito, false);
    if (!limpio || limpio === 'S/L') return null;
    const unicos = [...new Set((lotesExistentes || []).map(x => normalizarLote(x, false)).filter(Boolean))];
    if (unicos.includes(limpio)) return null; // coincidencia exacta: no es error de tipeo
    const cLimpio = canonLote(limpio);
    if (!cLimpio || cLimpio === 'SL') return null;
    for (const ex of unicos) {
      if (ex === 'S/L') continue;
      const cEx = canonLote(ex);
      if (cEx && cEx === cLimpio) return { loteExistente: ex, motivo: 'separadores' };
    }
    if (cLimpio.length >= 5) {
      for (const ex of unicos) {
        if (ex === 'S/L') continue;
        const cEx = canonLote(ex);
        if (cEx.length >= 5 && distanciaLevenshtein(cEx, cLimpio) === 1) {
          return { loteExistente: ex, motivo: 'caracter' };
        }
      }
    }
    return null;
  }

  /**
   * Suma el stock actual de bultos activos de un Producto + Lote (+ Bodega) respetando estrictamente
   * la jerarquía padre-hijo: NUNCA suma caja principal + etiquetas interiores al mismo tiempo.
   * Si una caja principal está activa, su `contenido` ya refleja el saldo vivo; las interiores solo
   * suman si quedaron independizadas/huérfanas (sin padre activo en esa bodega).
   */
  /** Etiquetas activas de un producto + lote (+ bodega). El lote se compara canónico (4.358: «ab 123» = AB-123). */
  function bultosActivosLote(bultos, filtro) {
    const f = filtro || {};
    const nProd = norm(f.nombre || '');
    const nLote = canonLote(normalizarLote(f.lote || 'S/L', false) || 'S/L');
    const nBod = f.bodega ? normBod(f.bodega) : '';
    return (Array.isArray(bultos) ? bultos : []).filter(b => {
      if (!b || b.tipo !== 'bulto') return false;
      if (b.anulado || ['ANULADA', 'ANULADO', 'VACIA', 'ENTREGADA'].includes(String(b.estado || '').toUpperCase())) return false;   // ENTREGADA: la unidad ya salió
      if (!(num(b.contenido) > 0)) return false;
      const matchProd = (f.insumoId && b.insumoId && b.insumoId === f.insumoId) || (nProd && norm(b.nombre) === nProd);
      if (!matchProd) return false;
      if (canonLote(normalizarLote(b.lote || 'S/L', false) || 'S/L') !== nLote) return false;
      if (nBod && normBod(b.bodega) !== nBod) return false;
      return true;
    });
  }
  function sumarBultosActivosLote(bultos, filtro) {
    const candidatos = bultosActivosLote(bultos, filtro);
    const activosPorFolio = new Set(candidatos.map(b => b.folio));
    const padresActivos = new Set(candidatos.filter(b => b.nivel !== 'interior' && b.nivel !== 'unidad').map(b => b.folio));
    let sumaUnidades = 0, interioresHuerfanos = 0;
    candidatos.forEach(b => {
      if (b.enCaja === true) return;
      if (b.nivel === 'unidad') {
        if ((b.padre && activosPorFolio.has(b.padre)) || (b.abuelo && activosPorFolio.has(b.abuelo))) return;
        sumaUnidades += ent(b.contenido);
      } else if (b.nivel !== 'interior') {
        sumaUnidades += ent(b.contenido);
      } else if (!b.padre || !padresActivos.has(b.padre)) {
        sumaUnidades += ent(b.contenido);
        interioresHuerfanos++;
      }
    });
    return {
      sumaUnidades,
      cajasPrincipales: padresActivos.size,
      interioresHuerfanos
    };
  }

  /** Fórmula obligatoria: pendiente = max(0, stock_actual_lote_en_bodega - suma_stock_actual_bultos_activos_del_lote) */
  function calcularEstadoPendienteLote(stockActualLote, bultosActivosUnidades) {
    const stockActual = ent(stockActualLote);
    const yaEtiquetado = ent(bultosActivosUnidades);
    const pendiente = Math.max(0, stockActual - yaEtiquetado);
    return { stockActual, yaEtiquetado, pendiente };
  }

  /** Calcula porción ratificada (efecto neto 0 en stock) y porción excedente (+excedente al stock). */
  function calcularRatificacionYExcedente(cantidadContada, pendienteAplicable) {
    const cantidad_contada = ent(cantidadContada);
    const pend = ent(pendienteAplicable);
    const cantidad_ratificada = Math.min(cantidad_contada, pend);
    const cantidad_excedente = Math.max(0, cantidad_contada - pend);
    return { cantidad_contada, cantidad_ratificada, cantidad_excedente };
  }

  function normVenceISO(v) {
    const t = String(v == null ? '' : v).trim();
    if (!t || /^(n\/?a|s\/v|-)$/i.test(t)) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    if (window.SAR_Utils && typeof window.SAR_Utils.parseDate === 'function') {
      const d = window.SAR_Utils.parseDate(t);
      if (d && !isNaN(d.getTime())) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return t;
  }

  /** Construye el objeto `rectificaciones` ({ campo: { anterior, nuevo } }) sobre los campos precargados de BD. */
  function calcularRectificaciones(base, actual) {
    const rectificaciones = {};
    if (!base || !base.existeProducto) return { rectificaciones, camposRectificados: [] };
    const act = actual || {};
    const cmp = (campo, a0, n0) => {
      const ant = String(a0 == null ? '' : a0).trim();
      const nue = String(n0 == null ? '' : n0).trim();
      if (ant !== nue) rectificaciones[campo] = { anterior: ant, nuevo: nue };
    };
    cmp('categoria', base.categoria, act.categoria);
    if (base.existeLote) {
      cmp('vence', normVenceISO(base.vence), normVenceISO(act.vence));
      cmp('proveedor', base.proveedor, act.proveedor);
      cmp('bodega', base.bodega, act.bodega);
      if (base.oc || act.oc) cmp('oc', base.oc, act.oc);
    }
    return { rectificaciones, camposRectificados: Object.keys(rectificaciones) };
  }

  /** 4.358 (B.A.): REG hecha desde Ubicar: no tiene etiquetas; se anula revirtiendo el excedente y bajando su asignación. */
  const esRegUbicarSinEtiquetas = (r) => !!r && r.origen === 'ubicar' && !r.bultoPadre && !(Array.isArray(r.bultosInteriores) && r.bultosInteriores.length);

  /** Verifica si una regularización puede anularse (solo si ningún bulto madre o interior ha tenido egresos). */
  function puedeAnularRegularizacion(regDoc, bultosActuales) {
    if (!regDoc) return { ok: false, motivo: 'No se encontró el registro de regularización.' };
    if (regDoc.estado === 'ANULADA') return { ok: false, motivo: 'Esta regularización ya fue anulada.' };
    const lista = Array.isArray(bultosActuales) ? bultosActuales : [];
    if (!lista.length && !esRegUbicarSinEtiquetas(regDoc)) return { ok: false, motivo: 'No se encontraron los bultos asociados para verificar egresos.' };
    for (const b of lista) {
      if (!b) continue;
      if (b.estado === 'ENTREGADA') return { ok: false, motivo: `La etiqueta ${b.folio} ya salió (entregada).` };
      if (b.estado === 'VACIA' && ent(b.inicial) > 0) {
        return { ok: false, motivo: `El bulto ${b.folio} ya fue consumido/vaciado.` };
      }
      if (ent(b.contenido) !== ent(b.inicial)) {
        return { ok: false, motivo: `El bulto ${b.folio} ya tuvo egresos (${ent(b.contenido)} de ${ent(b.inicial)} u. iniciales).` };
      }
      const hist = Array.isArray(b.historial) ? b.historial : [];
      if (hist.some(h => h && ['SALIDA', 'VACIA', 'TRASLADO', 'QUEDAN'].includes(h.accion))) {
        return { ok: false, motivo: `El bulto ${b.folio} registra movimientos posteriores a la regularización.` };
      }
    }
    return { ok: true, motivo: '' };
  }

  /** Calcula cuánto revertir al anular: SOLO `cantidad_excedente` (y el traslado si hubo reubicación de bodega), NUNCA `cantidad_contada`. */
  function calcularReversionAnulacion(regDoc) {
    const exc = ent(regDoc && regDoc.cantidad_excedente);
    const rat = ent(regDoc && regDoc.cantidad_ratificada);
    const reubicado = !!(regDoc && regDoc.modoBodega === 'reubicar' && regDoc.bodegaOrigenReubicacion && rat > 0);
    return {
      descontarEnDestino: exc + (reubicado ? rat : 0),
      devolverAOrigen: reubicado ? rat : 0,
      deltaGlobal: -exc,
      reubicado
    };
  }

  /** Puro (v21.286): movimiento REGULARIZACION para SAR_Mov.registrar (≤ 45 campos, como piden las reglas publicadas).
   *  Sin reubicación: AJUSTE → bodega, delta = excedente (lo ratificado ya estaba en el stock: efecto 0).
   *  Con reubicación: bodega origen → bodega destino, deltaOrigen = −ratificado, deltaDestino = ratificado + excedente. */
  function armarMovRegularizacion(o) {
    const c = o.ctx || {}, re = o.re || {}, exc = ent(re.cantidad_excedente), rat = ent(re.cantidad_ratificada), cont = ent(re.cantidad_contada);
    const extra = o.reubica
      ? { bodegaOrigen: String(o.bodegaOrigenReubicacion || ''), bodegaDestino: String(c.bodega || ''), deltaOrigen: -rat, deltaDestino: rat + exc }
      : { bodegaOrigen: 'AJUSTE', bodegaDestino: String(c.bodega || '') };
    const obs = String(o.observaciones || '').slice(0, 1500);
    return {
      type: 'REGULARIZACION', efecto: 'STOCK',
      insumoId: o.insumoDestinoId, insumoName: c.nom, delta: exc, quantity: cont, ...extra,
      document: o.folioReg, regularizacionId: o.folioReg,
      idInsumoOrigen: o.reubica ? o.insumoOrigenId : o.insumoDestinoId, idInsumoDestino: o.insumoDestinoId,
      batch: String(c.lote || 'S/L'), expirationDate: c.vence || 'N/A', category: c.categoria || 'General',
      provider: c.proveedor || 'S/I', purchaseType: o.purchaseType || 'S/I', ordenCompraRef: c.oc || '',
      cantidad_contada: cont, cantidad_ratificada: rat, cantidad_excedente: exc, pendiente_previo: ent(o.pendientePrevio),
      estadoCaja: ['ABIERTA', 'SUELTA'].includes(o.estadoCaja) ? o.estadoCaja : 'CERRADA', uInterior: ent(c.uInterior) || 1,
      bultoPadre: o.folioPadre, bultosInteriores: o.foliosHijos || [], totalEtiquetas: ent(o.totalEtiquetas),
      modoBodega: o.reubica ? 'reubicar' : (c.modoBodega === 'reubicar' ? 'misma' : (c.modoBodega || 'misma')),
      rectificaciones: c.rectificaciones || {},
      ...(obs ? { observations: obs } : {}),
      observacion: `Regularización ${o.folioReg}: contado ${cont} u. (ratificado ${rat} u., excedente +${exc} u.)${o.reubica ? ` · reubicado desde ${o.bodegaOrigenReubicacion}` : ''}${obs ? ' · ' + obs : ''}`.slice(0, 2900),
      saldoAntes: num(o.saldoAntes), saldoDespues: num(o.saldoDespues),
      user: o.user
    };
  }

  /** Puro (v21.286): movimiento inverso ANULACION_REGULARIZACION (revierteA = movimiento original). Revierte solo el excedente
   *  y, si hubo reubicación, devuelve lo ratificado a la bodega de origen. */
  function armarMovAnulacion(reg, rev, user) {
    const exc = ent(reg.cantidad_excedente), folio = reg.folio;
    const extra = rev.reubicado
      ? { bodegaOrigen: String(reg.bodega || ''), bodegaDestino: String(reg.bodegaOrigenReubicacion || ''), deltaOrigen: -rev.descontarEnDestino, deltaDestino: rev.devolverAOrigen }
      : { bodegaOrigen: String(reg.bodega || ''), bodegaDestino: 'AJUSTE' };
    return {
      type: 'ANULACION_REGULARIZACION', efecto: 'STOCK',
      insumoId: reg.insumoId, insumoName: reg.nombre, delta: rev.deltaGlobal, quantity: exc, ...extra,
      document: folio, regularizacionId: folio, revierteA: reg.movId || ('reg-' + folio), batch: String(reg.lote || 'S/L'),
      cantidad_contada_original: ent(reg.cantidad_contada), cantidad_ratificada_conservada: ent(reg.cantidad_ratificada), cantidad_excedente_revertida: exc,
      observacion: `Anulación de regularización ${folio}: se revierte únicamente el excedente (-${exc} u.)${rev.reubicado ? ` y se devuelven ${rev.devolverAOrigen} u. a ${reg.bodegaOrigenReubicacion}` : ''}.`,
      user
    };
  }

  /** Puro (v21.286, pedido del usuario): productos que YA tienen ese lote (y vencimiento) con cualquier nombre, en Insumos y en
   *  etiquetas de cajas. Sirve para no crear un duplicado cuando la caja, la OC o la guía describen el producto con otro nombre.
   *  El lote se compara sin guiones, espacios ni puntos («L-2451 B» = «L2451B»); el vencimiento por mes (AAAA-MM).
   *  Sin lote: busca solo por vencimiento (más ambiguo: el formulario lo muestra como sugerencia, nunca lo completa solo).
   *  → [{ nombre, insumoIds, bodegas, lote, vence, stock, porVence }] ordenado: coincide vencimiento, luego más stock. */
  function buscarProductoPorLote(lote, vence, insumos, bultos) {
    const cl = canonLote(lote), mes = String(normVenceISO(vence) || '').slice(0, 7);
    if ((!cl || cl === 'SL') && !mes) return [];
    const mesDe = (v) => String(normVenceISO(v) || '').slice(0, 7);
    const coincide = (b, v) => (cl && cl !== 'SL') ? canonLote(b) === cl : (!!mes && mesDe(v) === mes);
    const porNombre = new Map();
    const sumar = (nombre, id, bodega, l, v, q) => {
      const k = norm(nombre); if (!k) return;
      const x = porNombre.get(k) || { nombre: String(nombre).trim(), insumoIds: [], bodegas: [], lote: l, vence: '', stock: 0, porVence: false };
      if (id && !x.insumoIds.includes(id)) x.insumoIds.push(id);
      if (bodega && !x.bodegas.includes(bodega)) x.bodegas.push(bodega);
      if (!x.vence && v) x.vence = normVenceISO(v);
      if (mes && mesDe(v) === mes) x.porVence = true;
      x.stock += ent(q); porNombre.set(k, x);
    };
    (insumos || []).forEach(i => lotesDeInsumoDoc(i).forEach(b => { if (coincide(b.batch, b.expirationDate)) sumar(i.name, i.id, i.location || i.bodegaNombre, b.batch, b.expirationDate, b.quantity); }));
    (bultos || []).forEach(b => { if (b && !b.anulado && !['ANULADA', 'ANULADO'].includes(String(b.estado || '').toUpperCase()) && coincide(b.lote, b.vence)) sumar(b.nombre, b.insumoId, b.bodega, b.lote, b.vence, 0); });
    let l = [...porNombre.values()];
    if (cl && cl !== 'SL' && mes && l.some(x => x.porVence)) l = l.filter(x => x.porVence);   // con vencimiento: solo los que también coinciden en el mes
    return l.sort((a, b) => (b.porVence - a.porVence) || (b.stock - a.stock)).slice(0, 6);
  }

  // =========================================================================
  // 2. ESTADO Y LECTURA DE DATOS EN TIEMPO REAL
  // =========================================================================

  let iniciado = false;
  let insumosCache = [];
  let idsInsumos = new Map();   // id → nombre normalizado de TODAS las fichas (también en CUARENTENA): guardia del id fijo
  let bultosCache = [];
  let bodegasCache = [];
  let histLoteMeta = new Map(); // norm(nombre)|LOTE -> { proveedor, oc }
  let recientesReg = [];
  let guardando = false;
  /* 4.358 (B.A.): id de la operación de guardado. Nace al abrir el formulario, se conserva si el guardado falla o se corta
     (el reintento es la misma operación) y se renueva solo al limpiar tras guardar. La tx lee Contadores/regop-<id>: si existe, no vuelve a sumar. */
  const OP_KEY = 'sar-reg-op';
  const nuevoOpReg = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const guardarOpReg = () => { try { if (window.sessionStorage) window.sessionStorage.setItem(OP_KEY, opReg); } catch (e) { /* sin almacenamiento */ } };
  let opReg = (() => { try { const v = window.sessionStorage && window.sessionStorage.getItem(OP_KEY); if (v) return v; } catch (e) { /* sin almacenamiento */ } return nuevoOpReg(); })();
  guardarOpReg();
  function renovarOpReg() { opReg = nuevoOpReg(); guardarOpReg(); }
  let autoNombre = null;   // nombre completado desde el lote (se puede deshacer)

  // Foto de los valores precargados desde BD cuando coincide Producto + Lote
  let basePrecargada = {
    existeProducto: false,
    existeLote: false,
    insumoOrigenId: '',
    bodega: '',
    pendienteOrigen: 0,
    categoria: '',
    vence: '',
    proveedor: '',
    oc: '',
    tipoInsumo: 'medico',
    codigoMP: ''
  };

  function lotesDeInsumoDoc(d) {
    if (Array.isArray(d.batches) && d.batches.length) {
      return d.batches.map(b => ({
        ...b,
        batch: normalizarLote(b.batch || 'S/L', false) || 'S/L',
        quantity: ent(b.quantity),
        expirationDate: normVenceISO(b.expirationDate),
        provider: String(b.provider || '').trim()
      }));
    }
    const q = ent(d.quantity);
    if (q > 0 || d.batch) {
      return [{
        batch: normalizarLote(d.batch || 'S/L', false) || 'S/L',
        quantity: q,
        expirationDate: normVenceISO(d.expirationDate),
        provider: String(d.provider || '').trim()
      }];
    }
    return [];
  }

  /** 4.358 (B.A.): etiquetas (cajas, interiores y unidades) de UN producto: por insumoId y, para las antiguas sin insumoId, por nombre.
   *  Reemplaza al listado general limitado a 5000, que con más etiquetas dejaba fuera lo ya etiquetado (ratificaba dos veces). */
  async function etiquetasDeProducto(insumoId, nombre) {
    const F = fs(), D = db(), col = F.collection(D, 'Contadores'), out = new Map(), qs = [];
    if (insumoId) qs.push(F.query(col, F.where('tipo', '==', 'bulto'), F.where('insumoId', '==', insumoId), F.limit(5000)));
    if (nombre) qs.push(F.query(col, F.where('tipo', '==', 'bulto'), F.where('nombre', '==', nombre), F.limit(5000)));
    const sns = await Promise.all(qs.map(q => F.getDocs(q)));
    sns.forEach(sn => (sn.docs || []).forEach(d => { const x = d.data(); out.set(x.folio || d.id, x); }));
    return [...out.values()];
  }

  async function recargarDatos() {
    const F = fs(), D = db();
    if (!F || !D) return;
    const [insSnap, bodSnap, bulList, regSnap, movSnap] = await Promise.all([
      F.getDocs(F.query(F.collection(D, 'Insumos'), F.limit(10000))).catch(() => ({ docs: [] })),
      F.getDocs(F.collection(D, 'Bodegas')).catch(() => ({ docs: [] })),
      (window.SAR_Bultos && window.SAR_Bultos.listar ? window.SAR_Bultos.listar(5000, { unidades: true }) : Promise.resolve([])).catch(() => []),
      /* 4.358: las 40 más recientes (índice Contadores tipo + creadoEnISO desc); mientras el índice no esté desplegado, la consulta antigua */
      F.getDocs(F.query(F.collection(D, 'Contadores'), F.where('tipo', '==', 'regularizacion'), F.orderBy('creadoEnISO', 'desc'), F.limit(40)))
        .catch(() => F.getDocs(F.query(F.collection(D, 'Contadores'), F.where('tipo', '==', 'regularizacion'), F.limit(40)))).catch(() => ({ docs: [] })),
      F.getDocs(F.query(F.collection(D, 'Historial_Movimientos'), F.orderBy('date', 'desc'), F.limit(250))).catch(() => ({ docs: [] }))
    ]);

    insumosCache = []; idsInsumos = new Map();
    (insSnap.docs || []).forEach(d => {
      const x = d.data();
      idsInsumos.set(d.id, (x.status === 'CUARENTENA' || x.status === 'FUSIONADO' || x.fusionadoEn) ? '\u0000cuarentena' : norm(x.name));
      if (x.status === 'CUARENTENA') return;
      insumosCache.push({
        id: d.id,
        ...x,
        location: String(x.location || x.bodegaNombre || 'Bodega Central').trim().replace(/\s+/g, ' ')
      });
    });

    const mapBod = new Map();
    (bodSnap.docs || []).forEach(d => {
      const x = d.data(), nm = String(x.name || x.nombre || '').trim().replace(/\s+/g, ' ');
      if (nm && x.isActive !== false && !x.archivada && nm !== 'En tránsito') {
        mapBod.set(normBod(nm), { id: d.id, name: nm });
      }
    });
    insumosCache.forEach(i => {
      if (i.location && i.location !== 'En tránsito' && !mapBod.has(normBod(i.location))) {
        mapBod.set(normBod(i.location), { id: i.bodegaId || '', name: i.location });
      }
    });
    if (!mapBod.size) mapBod.set(normBod('Bodega Central'), { id: '', name: 'Bodega Central' });
    bodegasCache = [...mapBod.values()].sort((a, b) => (/central/i.test(b.name) - /central/i.test(a.name)) || a.name.localeCompare(b.name, 'es'));

    bultosCache = Array.isArray(bulList) ? bulList : [];

    histLoteMeta = new Map();
    // Primero desde bultos activos (tienen OC y proveedor exactos por lote)
    bultosCache.forEach(b => {
      const k = `${norm(b.nombre)}|${normalizarLote(b.lote || 'S/L', false) || 'S/L'}`;
      const prev = histLoteMeta.get(k) || { proveedor: '', oc: '' };
      if (!prev.proveedor && b.proveedor && b.proveedor !== 'S/I') prev.proveedor = String(b.proveedor).trim();
      if (!prev.oc && b.oc && b.oc !== 'S/N') prev.oc = String(b.oc).trim();
      histLoteMeta.set(k, prev);
    });
    // Complementar con últimos movimientos de Historial_Movimientos
    (movSnap.docs || []).forEach(d => {
      const m = d.data();
      const k = `${norm(m.insumoName || m.item)}|${normalizarLote(m.batch || 'S/L', false) || 'S/L'}`;
      const prev = histLoteMeta.get(k) || { proveedor: '', oc: '' };
      if (!prev.proveedor && m.provider && m.provider !== 'S/I') prev.proveedor = String(m.provider).trim();
      if (!prev.oc && m.document && !/^(S\/N|AJU-|TRA-|AE-|REG-|EDICION)/i.test(String(m.document))) prev.oc = String(m.document).trim();
      histLoteMeta.set(k, prev);
    });

    recientesReg = [];
    (regSnap.docs || []).forEach(d => recientesReg.push({ id: d.id, ...d.data() }));
    recientesReg.sort((a, b) => String(b.creadoEnISO || '').localeCompare(String(a.creadoEnISO || '')));
  }

  /** Encuentra todas las fichas y lotes existentes de un producto por su nombre. */
  function buscarInfoProducto(nombreRaw) {
    const k = norm(nombreRaw);
    if (!k) return { fichas: [], lotes: [] };
    const fichas = insumosCache.filter(i => norm(i.name) === k || (Array.isArray(i.nombresAnteriores) && i.nombresAnteriores.some(a => norm(a) === k)));
    const lotes = [];
    fichas.forEach(fi => {
      lotesDeInsumoDoc(fi).forEach(b => {
        const sumB = sumarBultosActivosLote(bultosCache, { insumoId: fi.id, nombre: fi.name, lote: b.batch, bodega: fi.location });
        const est = calcularEstadoPendienteLote(b.quantity, sumB.sumaUnidades);
        const metaH = histLoteMeta.get(`${norm(fi.name)}|${b.batch}`) || { proveedor: '', oc: '' };
        const provLote = (b.provider && b.provider !== 'S/I' ? b.provider : '') || metaH.proveedor || (fi.provider && fi.provider !== 'S/I' ? fi.provider : '');
        lotes.push({
          insumoId: fi.id,
          nombreOficial: fi.name,
          bodega: fi.location,
          bodegaId: fi.bodegaId || '',
          lote: b.batch,
          vence: b.expirationDate || '',
          porCaja: ent(b.porCaja || fi.unidadesPorCaja),
          proveedor: provLote,
          oc: metaH.oc || '',
          categoria: fi.category || fi.categoria || 'General',
          tipoInsumo: ['medico', 'aseo', 'oficina'].includes(fi.tipoInsumo) ? fi.tipoInsumo : 'medico',
          codigoMP: String(fi.codigoMP || ''),
          stockActual: est.stockActual,
          yaEtiquetado: est.yaEtiquetado,
          pendiente: est.pendiente
        });
      });
    });
    lotes.sort((a, b) => (b.pendiente - a.pendiente) || (b.stockActual - a.stockActual) || a.lote.localeCompare(b.lote));
    return { fichas, lotes };
  }

  // =========================================================================
  // 3. INTERFAZ DEL SUBMENÚ / PESTAÑA «REGULARIZACIÓN» EN INGRESOS
  // =========================================================================

  const hostEl = () => document.getElementById('reg-ingresos-root');
  const $ = (id) => document.getElementById(id);

  function renderEstructuraInicial() {
    const host = hostEl();
    if (!host || host.dataset.rendered === '1') return;
    host.dataset.rendered = '1';
    host.innerHTML = `
      <div class="reg-mode-band" role="region" aria-label="Modo Regularización">
        <div class="reg-mode-badge">MODO REGULARIZACIÓN</div>
        <div class="reg-mode-txt">
          <strong>Contabilización, ratificación, rectificación y etiquetado de stock físico</strong>
          <span>Ratifica stock ya registrado sin duplicarlo, rectifica lote/vencimiento/proveedor/categoría/bodega con trazabilidad y genera Caja Principal + Etiquetas Interiores en un solo paso.</span>
        </div>
      </div>

      <div class="card form-card mb-24 reg-form-card">
        <div id="reg-status-panel" class="reg-status-panel" hidden></div>

        <form id="form-regularizacion" autocomplete="off">
          <div class="details-section">
            <label class="section-label"><i class="ph ph-clipboard-text"></i> DETALLES DEL PRODUCTO Y LOTE FÍSICO</label>

            <div class="form-group mb-16" style="max-width:520px;">
              <label class="form-label" for="reg-tipoInsumo">TIPO DE INSUMO</label>
              <select class="form-control" id="reg-tipoInsumo" required>
                <option value="medico" selected>Insumos médicos</option>
                <option value="aseo">Insumos de aseo</option>
                <option value="oficina">Insumos de oficina</option>
              </select>
            </div>

            <div class="grid-3-col">
              <div class="form-group">
                <label class="form-label" for="reg-insumo">PRODUCTO / INSUMO</label>
                <input type="text" id="reg-insumo" list="lista-insumos" class="form-control" placeholder="Escriba o seleccione un insumo..." required>
                <div id="reg-sug-prod" class="reg-sug-prod" hidden></div>
              </div>

              <div class="form-group">
                <label class="form-label" for="reg-lote">LOTE FÍSICO</label>
                <input type="text" id="reg-lote" class="form-control" placeholder="Ej: L-2451-B">
                <label class="reg-inline-chk"><input type="checkbox" id="reg-sin-lote"> Producto sin lote (S/L)</label>
              </div>

              <div class="form-group">
                <label class="form-label" for="reg-vence">FECHA DE VENCIMIENTO <span id="reg-badge-vence" class="reg-rect-badge" hidden>Rectificado</span></label>
                <input type="date" id="reg-vence" class="form-control">
                <label class="reg-inline-chk"><input type="checkbox" id="reg-sin-vence"> Sin vencimiento</label>
              </div>
            </div>

            <div id="reg-lote-producto" class="reg-lote-prod" hidden aria-live="polite"></div>
            <div id="reg-lote-similar" class="reg-similar-warn" hidden></div>
            <div id="reg-lotes-existentes" class="reg-lotes-box" hidden></div>

            <div class="grid-2-col-even mb-16" style="max-width:660px;">
              <div class="form-group">
                <label class="form-label" for="reg-talla">TALLA <small>(opcional, p. ej. guantes)</small></label>
                <select class="form-control" id="reg-talla">
                  <option value="">Sin talla</option>
                  <option value="XS">XS</option><option value="S">S</option><option value="M">M</option><option value="L">L</option><option value="XL">XL</option><option value="XXL">XXL</option>
                  <option value="__otra">Otra medida…</option>
                </select>
                <input type="text" class="form-control" id="reg-talla-otra" placeholder="Ej: 7.5, 10 FR" maxlength="12" hidden style="margin-top:6px;">
              </div>
              <div class="form-group">
                <label class="form-label" for="reg-codigoMP">ID MERCADO PÚBLICO <small>(opcional)</small></label>
                <input type="text" inputmode="numeric" class="form-control" id="reg-codigoMP" placeholder="Ej. 4538969">
              </div>
            </div>

            <div class="reg-cajas-panel">
              <div class="reg-cajas-head">
                <strong>CONTEO DE CAJA FÍSICA Y DESGLOSE DE ETIQUETAS</strong>
                <div class="reg-estado-toggle" role="group" aria-label="Estado físico de la caja">
                  <button type="button" class="btn btn-primary btn-sm" id="reg-btn-cerrada" aria-pressed="true">Caja cerrada</button>
                  <button type="button" class="btn btn-outline btn-sm" id="reg-btn-abierta" aria-pressed="false">Caja abierta</button>
                  <button type="button" class="btn btn-outline btn-sm" id="reg-btn-suelta" aria-pressed="false" title="Producto sin caja propia (p. ej. dentro de otra caja): una etiqueta de unidad por cada una">Unidades sueltas (sin caja)</button>
                </div>
              </div>
              <div class="grid-3-col">
                <div class="form-group emp-col">
                  <div id="reg-guia-cant">${/* guardian-ok: SVG estático */ window.SAR_Bultos && window.SAR_Bultos.htmlGuiaEmpaque ? window.SAR_Bultos.htmlGuiaEmpaque('porCaja') : ''}</div>
                  <label class="form-label" for="reg-cantidad" id="reg-lbl-cantidad">CANTIDAD CONTADA EN LA CAJA (U.)</label>
                  <div class="reg-qty-row">
                    <input type="number" id="reg-cantidad" class="form-control" min="1" step="1" placeholder="Ej: 25 (no se autorrellena)" required>
                    <button type="button" class="btn btn-outline btn-sm" id="reg-btn-usar-pend" hidden title="Cargar el saldo pendiente por etiquetar"></button>
                  </div>
                  <small class="emp-ejemplo" id="reg-hint-cantidad">Ej.: <code>25</code> si esta caja trae 25 u. (no el total)</small>
                </div>
                <div class="form-group emp-col" id="reg-grupo-uint">
                  <div id="reg-guia-int">${/* guardian-ok: SVG estático */ window.SAR_Bultos && window.SAR_Bultos.htmlGuiaEmpaque ? window.SAR_Bultos.htmlGuiaEmpaque('interior', { id: 'reg-guia-int-svg', valor: 1 }) : ''}</div>
                  <label class="form-label" for="reg-u-interior">UNIDADES POR ETIQUETA INTERIOR</label>
                  <input type="number" id="reg-u-interior" class="form-control" min="0" step="1" value="1" required>
                  <div class="emp-quick">
                    <button type="button" class="emp-quick-btn" id="reg-btn-int-0">Solo caja (0)</button>
                    <button type="button" class="emp-quick-btn on" id="reg-btn-int-1">1 por unidad (1)</button>
                  </div>
                  <small class="emp-ejemplo">Ej.: <code>1</code> = 1 etiqueta por unidad · <code>0</code> = solo caja grande</small>
                </div>
                <div class="form-group" style="grid-column:1 / -1;">
                  ${/* guardian-ok: htmlTarjeta3erNivel escapa con esc() */ window.SAR_Bultos && window.SAR_Bultos.htmlTarjeta3erNivel ? window.SAR_Bultos.htmlTarjeta3erNivel({ idWrap: 'reg-etq-u-w', idChk: 'reg-etq-u', oculto: true, unidades: 0 }) : '<label class="bu-chk emp-chk-3n" id="reg-etq-u-w" hidden><input type="checkbox" id="reg-etq-u"> Etiquetar también cada unidad dentro de las subcajas (3er nivel)</label>'}
                </div>
                <div class="form-group">
                  <label class="form-label">ETIQUETAS A GENERAR EN SISTEMA</label>
                  <div id="reg-etq-preview" class="reg-etq-preview">1 Caja Principal + — Interiores</div>
                  <div id="reg-etq-aviso" class="emp-warn-eq" hidden></div>
                  <div id="reg-etq-vol" class="emp-info-vol" hidden></div>
                  <small class="reg-field-hint">Al guardar podrás elegir cuáles imprimir ahora y editar el desglose si hace falta.</small>
                </div>
              </div>
            </div>
          </div>

          <div class="details-section">
            <label class="section-label"><i class="ph ph-truck"></i> INFORMACIÓN COMERCIAL, CATEGORÍA Y BODEGA</label>

            <div class="form-group mb-16" style="max-width:440px;">
              <label class="form-label" for="reg-categoria">CATEGORÍA DE INSUMO <span id="reg-badge-categoria" class="reg-rect-badge" hidden>Rectificado</span></label>
              <select class="form-control" id="reg-categoria"></select>
            </div>

            <div class="grid-3-col">
              <div class="form-group">
                <label class="form-label" for="reg-proveedor">PROVEEDOR <small>(opcional)</small> <span id="reg-badge-proveedor" class="reg-rect-badge" hidden>Rectificado</span></label>
                <input type="text" list="list-proveedores" class="form-control" id="reg-proveedor" placeholder="Proveedor de referencia del lote...">
              </div>

              <div class="form-group">
                <label class="form-label" for="reg-tipoCompra">TIPO DE COMPRA <small>(opcional)</small></label>
                <input type="text" list="list-compras" class="form-control" id="reg-tipoCompra" placeholder="Ej: Compra Directa (opcional)">
              </div>

              <div class="form-group">
                <label class="form-label" for="reg-bodega">BODEGA FÍSICA <span id="reg-badge-bodega" class="reg-rect-badge" hidden>Rectificado</span></label>
                <select class="form-control" id="reg-bodega" required></select>
              </div>
            </div>

            <div id="reg-bodega-modo-box" class="reg-bodega-reloc" hidden></div>
            <div id="reg-recep-aviso" hidden></div>

            <div class="grid-2-col-even mt-16">
              <div class="form-group">
                <label class="form-label" for="reg-oc">ORDEN DE COMPRA O DOCUMENTO <small>(opcional)</small> <span id="reg-badge-oc" class="reg-rect-badge" hidden>Rectificado</span></label>
                <input type="text" class="form-control" id="reg-oc" maxlength="60" placeholder="Ej.: 1298355-936-CM26 (opcional)">
              </div>
              <div class="form-group">
                <label class="form-label" for="reg-obs">OBSERVACIONES <small>(opcional)</small></label>
                <input type="text" class="form-control" id="reg-obs" placeholder="Notas sobre hallazgo, rectificación o estado de la caja...">
              </div>
            </div>
          </div>

          <div id="reg-impacto-box" class="reg-impacto-box"></div>

          <div class="form-actions-footer">
            <p>Se registrará un movimiento exclusivo <b>REGULARIZACION</b> (sin contaminar compras OC) y, en la misma operación, las etiquetas (Caja Principal e Interiores, o etiquetas de unidad si son unidades sueltas).</p>
            <button type="submit" class="btn btn-primary btn-large" id="reg-btn-submit">GUARDAR REGULARIZACIÓN Y ETIQUETAS <i class="ph ph-check-circle"></i></button>
          </div>
        </form>
      </div>

      <div class="card mt-24">
        <div class="reg-hist-head">
          <div>
            <h4 style="font-size:12px; font-weight:700; color:var(--primary); margin:0;">ÚLTIMAS REGULARIZACIONES REGISTRADAS</h4>
            <small style="color:var(--text-muted); font-size:12px;">Puedes abrir la selección de impresión o anular una regularización si sus bultos no han tenido egresos.</small>
          </div>
          <button type="button" class="btn btn-outline btn-sm" id="reg-btn-refrescar"><i class="ph ph-arrows-clockwise"></i> Actualizar</button>
        </div>
        <div id="reg-lista-recientes" style="margin-top:12px;"></div>
      </div>
    `;
    enlazarEventos();
  }

  let estadoCajaFisica = 'CERRADA';
  let modoCambioBodega = 'reubicar'; // 'reubicar' | 'adicional'

  function nombreEfectivoFormulario() {
    let nom = String(($('reg-insumo') && $('reg-insumo').value) || '').trim();
    const selT = $('reg-talla') ? $('reg-talla').value : '';
    const talla = selT === '__otra' ? String(($('reg-talla-otra') && $('reg-talla-otra').value) || '').trim().toUpperCase() : selT;
    if (nom && talla && !/\btalla\s*[a-z0-9.,\/-]+/i.test(nom)) nom = `${nom} TALLA ${talla}`;
    return nom;
  }

  function loteEfectivoFormulario() {
    const sinL = !!($('reg-sin-lote') && $('reg-sin-lote').checked);
    return normalizarLote($('reg-lote') && $('reg-lote').value, sinL);
  }

  function venceEfectivoFormulario() {
    if ($('reg-sin-vence') && $('reg-sin-vence').checked) return '';
    return normVenceISO($('reg-vence') && $('reg-vence').value);
  }

  async function poblarSelectoresBase(catPreferida, bodPreferida) {
    const selCat = $('reg-categoria');
    if (selCat && window.SAR_Categorias && window.SAR_Categorias.llenar) {
      await window.SAR_Categorias.llenar(selCat, catPreferida || selCat.value || 'General', {});
    } else if (selCat && !selCat.options.length) {
      ['General', 'INSUMOS MEDICOS', 'MEDICAMENTOS', 'ASEO', 'OFICINA'].forEach(c => {
        const o = document.createElement('option'); o.value = c; o.textContent = c; selCat.appendChild(o);
      });
      if (catPreferida) selCat.value = catPreferida;
    }

    const selBod = $('reg-bodega');
    if (selBod) {
      const prev = bodPreferida || selBod.value || (bodegasCache[0] && bodegasCache[0].name) || 'Bodega Central';
      selBod.innerHTML = bodegasCache.map(b => `<option value="${esc(b.name)}" data-id="${esc(b.id)}">${esc(b.name)}</option>`).join('');
      const match = bodegasCache.find(b => normBod(b.name) === normBod(prev));
      if (match) selBod.value = match.name;
      else if (prev) {
        const o = document.createElement('option'); o.value = prev; o.textContent = prev; selBod.prepend(o); selBod.value = prev;
      }
      const pintarAvReg = () => {
        const bx = $('reg-recep-aviso'), BR = window.SAR_BodegaRecepcion;
        if (!bx || !BR) return;
        const destNom = selBod.value || '';
        const esRec = BR.pintarAvisoEn(bx, destNom, { contexto: 'Regularización', compacto: true, conAccionConsolidar: false });
        if (esRec || !destNom) return;
        /* 4.384: sugerir la bodega de recepción transitoria activa de la principal (sin forzar) */
        const recSug = BR.recepcionDe ? BR.recepcionDe(destNom) : null;
        if (!recSug || !recSug.name) return;
        bx.innerHTML = `<div class="brt-banner brt-banner--compact" role="status"><div class="brt-banner__body"><div class="brt-banner__head"><span class="brt-pill">RECEPCIÓN SUGERIDA</span><strong class="brt-banner__title">${esc(destNom)} tiene bodega de recepción activa: ${esc(recSug.name)}</strong></div><p class="brt-banner__text">Ingresar en ${esc(recSug.name)} evita que lo adeudado (sobregiro) de ${esc(destNom)} absorba este stock mientras se completa su inventario.</p></div><div class="brt-banner__actions"><button type="button" class="btn btn-primary btn-sm brt-btn-usar-recep" data-brt-dest="${esc(recSug.name)}">Ingresar en ${esc(recSug.name)}</button></div></div>`;
        bx.hidden = false;
        const btnUsar = bx.querySelector('.brt-btn-usar-recep');
        if (btnUsar) {
          btnUsar.addEventListener('click', () => {
            if (![...selBod.options].some(o => o.value === recSug.name)) {
              const opN = document.createElement('option');
              opN.value = recSug.name;
              opN.textContent = recSug.name;
              if (recSug.id) opN.dataset.id = recSug.id;
              selBod.appendChild(opN);
            }
            selBod.value = recSug.name;
            selBod.dispatchEvent(new Event('change', { bubbles: true }));
          });
        }
      };
      if (!selBod.dataset.brtBound) {
        selBod.dataset.brtBound = '1';
        selBod.addEventListener('change', pintarAvReg);
      }
      if (window.SAR_BodegaRecepcion && window.SAR_BodegaRecepcion.cargarBodegas) {
        window.SAR_BodegaRecepcion.cargarBodegas().then(pintarAvReg).catch(() => {});
      } else {
        pintarAvReg();
      }
    }
  }

  /** Al elegir o detectar Producto (y opcionalmente Lote + Bodega): autorrellena hacia abajo sin llenar Cantidad contada. */
  /** Lote / vencimiento → nombre ya registrado (pedido del usuario, 4.328). Con nombre vacío y un solo producto con ese lote, lo
   *  completa; si el nombre escrito es otro (o hay varios), los muestra para elegir el registrado y no crear un duplicado. */
  function revisarLoteProducto(origen) {
    const box = $('reg-lote-producto'), inpProd = $('reg-insumo'); if (!box || !inpProd) return;
    const nom = nombreEfectivoFormulario();
    const sinL = !!($('reg-sin-lote') && $('reg-sin-lote').checked);
    const lote = sinL ? '' : String(($('reg-lote') && $('reg-lote').value) || '');
    const hits = buscarProductoPorLote(lote, venceEfectivoFormulario(), insumosCache, bultosCache);
    const otros = hits.filter(h => norm(h.nombre) !== norm(nom));
    const ocultar = () => { box.hidden = true; box.innerHTML = ''; };
    if (!otros.length || (nom && hits.some(h => norm(h.nombre) === norm(nom)))) { if (!(autoNombre && norm(autoNombre) === norm(nom))) ocultar(); return; }
    const porLote = !!canonLote(lote) && canonLote(lote) !== 'SL';
    const det = (h) => (h.bodegas.length ? h.bodegas.slice(0, 2).join(', ') : 'sin bodega') + (h.vence ? ' · vence ' + h.vence : '') + (h.stock ? ' · ' + num(h.stock) + ' u.' : '');   // texto plano: se escapa al insertarlo
    if (!nom && porLote && otros.length === 1 && origen !== 'producto') {
      inpProd.value = otros[0].nombre; autoNombre = otros[0].nombre;
      box.hidden = false; box.className = 'reg-lote-prod reg-lote-prod--ok';
      box.innerHTML = `<i class="ph ph-magic-wand" aria-hidden="true"></i><span>Nombre completado por el lote <b>${esc(otros[0].lote)}</b>: <b>${esc(otros[0].nombre)}</b> <small>(${esc(det(otros[0]))})</small></span>
        <button type="button" class="btn btn-outline btn-sm" data-reg-lp-quitar>No es este</button>`;
      box.querySelector('[data-reg-lp-quitar]').onclick = () => { inpProd.value = ''; autoNombre = null; ocultar(); sincronizarProductoYLote('producto'); inpProd.focus(); };
      sincronizarProductoYLote('producto');
      return;
    }
    const existeNom = !!nom && buscarInfoProducto(nom).fichas.length > 0;
    const tit = !porLote ? 'Productos registrados con ese vencimiento:'
      : !nom ? 'Este lote ya está registrado en más de un producto. Elige el que corresponde:'
        : existeNom ? `Este lote también está registrado con otro nombre (no en «${nom}»):`
          : `«${nom}» no existe en el inventario, pero este lote ya está registrado como:`;   // texto plano: se escapa al insertarlo
    box.hidden = false; box.className = 'reg-lote-prod' + (nom && !existeNom && porLote ? ' reg-lote-prod--alerta' : '');
    box.innerHTML = `<div class="reg-lote-prod__t">${esc(tit)}</div>
      <div class="reg-lote-prod__l">${otros.map((h, i) => `<button type="button" class="reg-sug-item" data-reg-lp="${num(i)}"><b>${esc(h.nombre)}</b><small>Lote ${esc(h.lote)} · ${esc(det(h))}</small><span class="reg-lote-prod__usar">Usar este nombre</span></button>`).join('')}</div>
      ${nom && !existeNom && porLote ? '<small class="reg-lote-prod__aviso">Si guardas con el nombre escrito, se creará un producto nuevo (duplicado).</small>' : ''}`;
    box.querySelectorAll('[data-reg-lp]').forEach(b => {
      b.onclick = () => { const h = otros[Number(b.dataset.regLp)]; if (!h) return; inpProd.value = h.nombre; autoNombre = null; ocultar(); sincronizarProductoYLote('producto'); };
    });
  }

  async function sincronizarProductoYLote(origenEvento) {
    const nom = nombreEfectivoFormulario();
    const loteEsc = loteEfectivoFormulario();
    const info = buscarInfoProducto(nom);
    const boxLotes = $('reg-lotes-existentes');
    const warnSim = $('reg-lote-similar');

    // Chips de lotes existentes del producto con bodega y saldo pendiente
    if (boxLotes) {
      if (info.lotes.length) {
        boxLotes.hidden = false;
        boxLotes.innerHTML = `<div class="reg-lotes-tit">Lotes registrados de este producto (clic para cargar):</div>
          <div class="reg-lotes-chips">${info.lotes.map((x, idx) => {
            const act = loteEsc && x.lote === loteEsc && (!($('reg-bodega') && $('reg-bodega').value) || normBod(x.bodega) === normBod($('reg-bodega').value));
            return `<button type="button" class="reg-lote-chip${act ? ' on' : ''}" data-lidx="${num(idx)}">
              <b>${esc(x.lote)}</b> · ${esc(x.bodega)} · Stock: ${num(x.stockActual)} u. · Etq: ${num(x.yaEtiquetado)} u. · <b>Pendiente: ${num(x.pendiente)} u.</b>
            </button>`;
          }).join('')}</div>`;
        boxLotes.querySelectorAll('[data-lidx]').forEach(btn => {
          btn.onclick = async () => {
            const x = info.lotes[Number(btn.dataset.lidx)];
            if (!x) return;
            await aplicarCoincidenciaLote(x, true);
          };
        });
      } else {
        boxLotes.hidden = true;
        boxLotes.innerHTML = '';
      }
    }

    // Advertencia de lote similar para evitar duplicar por tipeo
    if (warnSim) {
      const sim = loteEsc ? buscarLoteSimilar(loteEsc, info.lotes.map(x => x.lote)) : null;
      if (sim) {
        warnSim.hidden = false;
        warnSim.innerHTML = `<span>Atención: escribiste <b>${esc(loteEsc)}</b> y este producto ya tiene el lote muy similar <b>${esc(sim.loteExistente)}</b>.</span>
          <button type="button" class="btn btn-outline btn-sm" id="reg-usar-similar">Usar lote ${esc(sim.loteExistente)}</button>`;
        const bSim = warnSim.querySelector('#reg-usar-similar');
        if (bSim) bSim.onclick = async () => {
          if ($('reg-sin-lote')) $('reg-sin-lote').checked = false;
          if ($('reg-lote')) { $('reg-lote').disabled = false; $('reg-lote').value = sim.loteExistente; }
          await sincronizarProductoYLote('lote');
        };
      } else {
        warnSim.hidden = true;
        warnSim.innerHTML = '';
      }
    }

    // Si cambió el producto, rellenar datos propios del maestro del producto
    if (origenEvento === 'producto') {
      if ($('reg-cantidad')) $('reg-cantidad').value = ''; // Regla estricta: NUNCA autorrellenar con el total
      if (info.fichas.length) {
        const f0 = info.fichas[0];
        const cat0 = f0.category || f0.categoria || 'General';
        const tipo0 = ['medico', 'aseo', 'oficina'].includes(f0.tipoInsumo) ? f0.tipoInsumo : 'medico';
        if ($('reg-tipoInsumo')) $('reg-tipoInsumo').value = tipo0;
        if ($('reg-codigoMP') && f0.codigoMP) $('reg-codigoMP').value = String(f0.codigoMP);
        await poblarSelectoresBase(cat0, f0.location);
        basePrecargada = {
          existeProducto: true,
          existeLote: false,
          insumoOrigenId: f0.id,
          bodega: f0.location,
          pendienteOrigen: 0,
          categoria: cat0,
          vence: '',
          proveedor: String(f0.provider && f0.provider !== 'S/I' ? f0.provider : ''),
          oc: '',
          tipoInsumo: tipo0,
          codigoMP: String(f0.codigoMP || '')
        };
      } else {
        basePrecargada = {
          existeProducto: false, existeLote: false, insumoOrigenId: '', bodega: '', pendienteOrigen: 0,
          categoria: '', vence: '', proveedor: '', oc: '', tipoInsumo: 'medico', codigoMP: ''
        };
      }
    }

    // Detectar coincidencia exacta de Producto + Lote
    if (origenEvento === 'producto' || origenEvento === 'lote') {
      const coincidenciasLote = loteEsc ? info.lotes.filter(x => x.lote === loteEsc) : [];
      if (coincidenciasLote.length) {
        // Priorizar la bodega con mayor saldo pendiente (o mayor stock)
        const mejor = coincidenciasLote[0];
        await aplicarCoincidenciaLote(mejor, false);
        return;
      } else if (basePrecargada.existeProducto) {
        basePrecargada.existeLote = false;
        basePrecargada.pendienteOrigen = 0;
      }
    }

    actualizarPanelesEstadoYRectificacion();
  }

  async function aplicarCoincidenciaLote(x, forzarInputsLote) {
    if (forzarInputsLote) {
      const esSL = x.lote === 'S/L';
      if ($('reg-sin-lote')) $('reg-sin-lote').checked = esSL;
      if ($('reg-lote')) { $('reg-lote').disabled = esSL; $('reg-lote').value = esSL ? 'S/L' : x.lote; }
    }
    // Regla estricta: NO autorrellenar Cantidad contada con el total del stock
    if ($('reg-cantidad')) $('reg-cantidad').value = '';
    if ($('reg-tipoInsumo')) $('reg-tipoInsumo').value = x.tipoInsumo || 'medico';
    if ($('reg-codigoMP') && x.codigoMP) $('reg-codigoMP').value = x.codigoMP;
    await poblarSelectoresBase(x.categoria || 'General', x.bodega);

    const vIso = normVenceISO(x.vence);
    if ($('reg-sin-vence')) $('reg-sin-vence').checked = !vIso;
    if ($('reg-vence')) { $('reg-vence').disabled = !vIso; $('reg-vence').value = vIso; }
    if ($('reg-proveedor')) $('reg-proveedor').value = x.proveedor || '';
    if ($('reg-oc')) $('reg-oc').value = x.oc || '';

    modoCambioBodega = 'reubicar';
    basePrecargada = {
      existeProducto: true,
      existeLote: true,
      insumoOrigenId: x.insumoId,
      bodega: x.bodega,
      pendienteOrigen: x.pendiente,
      categoria: x.categoria || 'General',
      vence: vIso,
      proveedor: x.proveedor || '',
      oc: x.oc || '',
      tipoInsumo: x.tipoInsumo || 'medico',
      codigoMP: x.codigoMP || ''
    };
    actualizarPanelesEstadoYRectificacion();
  }

  /** Caja cerrada · Caja abierta · Unidades sueltas (v21.288: producto sin caja propia → solo etiquetas de UNIDAD, sin Caja Principal). */
  function pintarEstadoCaja(est) {
    estadoCajaFisica = ['ABIERTA', 'SUELTA'].includes(est) ? est : 'CERRADA';
    [['reg-btn-cerrada', 'CERRADA'], ['reg-btn-abierta', 'ABIERTA'], ['reg-btn-suelta', 'SUELTA']].forEach(([id, e]) => {
      const b = $(id); if (!b) return; const on = estadoCajaFisica === e;
      b.className = 'btn btn-sm ' + (on ? 'btn-primary' : 'btn-outline'); b.setAttribute('aria-pressed', String(on));
    });
    const suelta = estadoCajaFisica === 'SUELTA';
    if ($('reg-grupo-uint')) $('reg-grupo-uint').hidden = suelta;
    if ($('reg-lbl-cantidad')) $('reg-lbl-cantidad').textContent = suelta ? 'CANTIDAD DE UNIDADES SUELTAS (U.)' : 'CANTIDAD CONTADA EN LA CAJA (U.)';
    if ($('reg-hint-cantidad')) $('reg-hint-cantidad').textContent = suelta ? 'Cuenta las unidades que no tienen caja propia: se imprime una etiqueta de unidad por cada una.' : 'Ingresa las unidades reales contadas en esta caja física.';
  }

  /** Tras guardar, el formulario queda en blanco para el siguiente producto (pedido del usuario, 07-12).
   *  Se conserva solo la bodega elegida: lo normal es seguir contando en la misma bodega. */
  async function limpiarFormulario() {
    renovarOpReg();   // 4.358: lo siguiente es otra operación
    ['reg-insumo', 'reg-lote', 'reg-vence', 'reg-cantidad', 'reg-obs', 'reg-oc', 'reg-proveedor', 'reg-codigoMP', 'reg-tipoCompra', 'reg-talla-otra'].forEach(id => { const el = $(id); if (el) { el.value = ''; el.disabled = false; } });
    ['reg-sin-lote', 'reg-sin-vence'].forEach(id => { const el = $(id); if (el) el.checked = false; });
    if ($('reg-u-interior')) $('reg-u-interior').value = '1';
    if ($('reg-etq-u')) $('reg-etq-u').checked = false;
    if ($('reg-etq-u-w') && window.SAR_Bultos && window.SAR_Bultos.actualizarTarjeta3erNivel) {
      window.SAR_Bultos.actualizarTarjeta3erNivel($('reg-etq-u-w'), { visible: false, checked: false, unidades: 0 });
    } else if ($('reg-etq-u-w')) $('reg-etq-u-w').hidden = true;
    if ($('reg-etq-vol')) { $('reg-etq-vol').hidden = true; $('reg-etq-vol').textContent = ''; }
    if ($('reg-talla')) $('reg-talla').value = '';
    if ($('reg-talla-otra')) $('reg-talla-otra').hidden = true;
    if ($('reg-tipoInsumo')) $('reg-tipoInsumo').value = 'medico';
    ['reg-sug-prod', 'reg-lote-producto', 'reg-lote-similar', 'reg-lotes-existentes', 'reg-bodega-modo-box'].forEach(id => { const el = $(id); if (el) { el.hidden = true; el.innerHTML = ''; } });
    pintarEstadoCaja('CERRADA');
    modoCambioBodega = 'reubicar'; autoNombre = null;
    basePrecargada = { existeProducto: false, existeLote: false, insumoOrigenId: '', bodega: '', pendienteOrigen: 0, categoria: '', vence: '', proveedor: '', oc: '', tipoInsumo: 'medico', codigoMP: '' };
    const bod = $('reg-bodega') ? $('reg-bodega').value : '';
    await poblarSelectoresBase('General', bod);
    if ($('reg-categoria')) $('reg-categoria').value = 'General';
    actualizarPanelesEstadoYRectificacion();
    const inp = $('reg-insumo'); if (inp && typeof inp.focus === 'function') inp.focus();
  }

  /** Calcula el contexto vivo actual (pendiente aplicable, rectificaciones, reubicación de bodega, ratificado/excedente y etiquetas). */
  function evaluarContextoActual() {
    const nom = nombreEfectivoFormulario();
    const info = buscarInfoProducto(nom);
    const lote = loteExistenteCanonico(loteEfectivoFormulario() || 'S/L', info.lotes.map(x => x.lote));   // 4.358: «ab 123» → AB-123
    const vence = venceEfectivoFormulario();
    const categoria = String(($('reg-categoria') && $('reg-categoria').value) || 'General').trim();
    const proveedor = String(($('reg-proveedor') && $('reg-proveedor').value) || '').trim();
    const bodega = String(($('reg-bodega') && $('reg-bodega').value) || 'Bodega Central').trim();
    const bodegaOpt = $('reg-bodega') && $('reg-bodega').selectedOptions && $('reg-bodega').selectedOptions[0];
    const bodegaId = (bodegaOpt && bodegaOpt.dataset && bodegaOpt.dataset.id) || '';
    const oc = String(($('reg-oc') && $('reg-oc').value) || '').trim();
    const cantRaw = $('reg-cantidad') ? $('reg-cantidad').value : '';
    const cantidadContada = cantRaw === '' ? 0 : ent(cantRaw);
    const uIntRaw = $('reg-u-interior') ? String($('reg-u-interior').value).trim() : '';
    const uInterior = uIntRaw === '' ? 0 : Math.max(0, ent(uIntRaw));

    const loteEnBodActual = info.lotes.find(x => x.lote === lote && normBod(x.bodega) === normBod(bodega)) || null;
    const loteEnBodOrigen = (basePrecargada.existeLote && basePrecargada.bodega)
      ? (info.lotes.find(x => x.lote === lote && normBod(x.bodega) === normBod(basePrecargada.bodega)) || null)
      : null;

    const cambioBodegaConPendiente = !!(
      basePrecargada.existeLote &&
      loteEnBodOrigen &&
      loteEnBodOrigen.pendiente > 0 &&
      normBod(bodega) !== normBod(loteEnBodOrigen.bodega)
    );

    const modoBodega = !cambioBodegaConPendiente
      ? 'misma'
      : (modoCambioBodega === 'adicional' ? 'adicional' : 'reubicar');

    const estadoReferencia = (modoBodega === 'reubicar' && loteEnBodOrigen)
      ? { stockActual: loteEnBodOrigen.stockActual, yaEtiquetado: loteEnBodOrigen.yaEtiquetado, pendiente: loteEnBodOrigen.pendiente, bodegaRef: loteEnBodOrigen.bodega }
      : (loteEnBodActual
        ? { stockActual: loteEnBodActual.stockActual, yaEtiquetado: loteEnBodActual.yaEtiquetado, pendiente: loteEnBodActual.pendiente, bodegaRef: bodega }
        : (() => {
            const sumB = nom ? sumarBultosActivosLote(bultosCache, { nombre: nom, lote, bodega }) : { sumaUnidades: 0 };
            const e0 = calcularEstadoPendienteLote(0, sumB.sumaUnidades);
            return { ...e0, bodegaRef: bodega };
          })());

    const ratExc = calcularRatificacionYExcedente(cantidadContada, estadoReferencia.pendiente);
    const { rectificaciones, camposRectificados } = calcularRectificaciones(basePrecargada, {
      categoria, vence, proveedor, bodega, oc
    });
    // Unidades sueltas: una etiqueta de UNIDAD por unidad y sin Caja Principal; uInterior === 0: solo caja principal
    const uIntEf = (estadoCajaFisica !== 'SUELTA' && uInterior > 0 && uInterior < cantidadContada) ? uInterior : 0;
    const nInteriores = cantidadContada > 0
      ? (estadoCajaFisica === 'SUELTA' ? cantidadContada : (uIntEf > 0 ? Math.ceil(cantidadContada / uIntEf) : 0))
      : 0;
    const permite3N = estadoCajaFisica !== 'SUELTA' && uIntEf > 1 && uIntEf < cantidadContada;
    const etiquetarUnidades = permite3N && !!($('reg-etq-u') && $('reg-etq-u').checked);
    const nUnidades3N = etiquetarUnidades ? cantidadContada : 0;

    return {
      nom, lote, vence, categoria, proveedor, bodega, bodegaId, oc,
      cantidadContada, uInterior, uIntEf, nInteriores, permite3N, etiquetarUnidades, nUnidades3N,
      info, loteEnBodActual, loteEnBodOrigen,
      cambioBodegaConPendiente, modoBodega,
      estadoReferencia,
      ...ratExc,
      rectificaciones, camposRectificados
    };
  }

  function actualizarPanelesEstadoYRectificacion() {
    const ctx = evaluarContextoActual();

    // 1. Badges sutiles "Rectificado"
    ['vence', 'categoria', 'proveedor', 'bodega', 'oc'].forEach(k => {
      const b = $('reg-badge-' + k);
      if (b) b.hidden = !ctx.rectificaciones[k];
    });

    // 2. Panel superior resumen en tiempo real (Stock actual · Ya etiquetado · Pendiente por etiquetar)
    const panel = $('reg-status-panel');
    const btnPend = $('reg-btn-usar-pend');
    if (panel) {
      if (ctx.nom) {
        panel.hidden = false;
        const esNuevo = !ctx.info.fichas.length;
        const loteNuevo = ctx.info.fichas.length > 0 && !ctx.loteEnBodActual && !(ctx.cambioBodegaConPendiente && ctx.loteEnBodOrigen);
        panel.innerHTML = `
          <div class="reg-sp-top">
            <div>
              <strong>${esc(ctx.nom)}</strong>
              <small>Lote: <b>${esc(ctx.lote)}</b> · Evaluación sobre: <b>${esc(ctx.estadoReferencia.bodegaRef || ctx.bodega)}</b>${esc(esNuevo ? ' · Producto nuevo en inventario' : (loteNuevo ? ' · Lote nuevo en esta bodega' : ''))}</small>
            </div>
            ${ctx.estadoReferencia.pendiente > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="reg-sp-cargar-pend">Cargar saldo pendiente (${num(ctx.estadoReferencia.pendiente)} u.)</button>` : ''}
          </div>
          <div class="reg-sp-kpis">
            <div class="reg-sp-kpi"><span>Stock actual en sistema</span><b>${num(ctx.estadoReferencia.stockActual)} u.</b></div>
            <div class="reg-sp-kpi"><span>Ya etiquetado (bultos activos)</span><b>${num(ctx.estadoReferencia.yaEtiquetado)} u.</b></div>
            <div class="reg-sp-kpi reg-sp-kpi--pend"><span>Pendiente por etiquetar</span><b>${num(ctx.estadoReferencia.pendiente)} u.</b></div>
          </div>`;
        const bSp = panel.querySelector('#reg-sp-cargar-pend');
        if (bSp) bSp.onclick = () => {
          if ($('reg-cantidad')) { $('reg-cantidad').value = String(ctx.estadoReferencia.pendiente); actualizarPanelesEstadoYRectificacion(); }
        };
      } else {
        panel.hidden = true;
        panel.innerHTML = '';
      }
    }
    if (btnPend) {
      if (ctx.nom && ctx.estadoReferencia.pendiente > 0) {
        btnPend.hidden = false;
        btnPend.textContent = `Usar pendiente (${num(ctx.estadoReferencia.pendiente)} u.)`;
      } else {
        btnPend.hidden = true;
      }
    }

    // 3. Selector en línea si cambió de Bodega A (con pendiente) a Bodega B
    const relocBox = $('reg-bodega-modo-box');
    if (relocBox) {
      if (ctx.cambioBodegaConPendiente && ctx.loteEnBodOrigen) {
        const cantMover = ctx.cantidadContada > 0 ? Math.min(ctx.cantidadContada, ctx.loteEnBodOrigen.pendiente) : ctx.loteEnBodOrigen.pendiente;
        relocBox.hidden = false;
        relocBox.innerHTML = `
          <div class="reg-reloc-tit">Cambio de bodega detectado: este lote tiene <b>${num(ctx.loteEnBodOrigen.pendiente)} u.</b> pendientes en <b>${esc(ctx.loteEnBodOrigen.bodega)}</b></div>
          <label class="reg-reloc-opt">
            <input type="radio" name="reg-modo-bod" value="reubicar"${ctx.modoBodega === 'reubicar' ? ' checked' : ''}>
            <span><b>Reubicar/trasladar estas ${num(cantMover)} unidades desde ${esc(ctx.loteEnBodOrigen.bodega)}</b><small>Descuenta la porción ratificada en ${esc(ctx.loteEnBodOrigen.bodega)} y la ubica en ${esc(ctx.bodega)} sin duplicar el stock total global.</small></span>
          </label>
          <label class="reg-reloc-opt">
            <input type="radio" name="reg-modo-bod" value="adicional"${ctx.modoBodega === 'adicional' ? ' checked' : ''}>
            <span><b>Registrar como stock adicional en ${esc(ctx.bodega)}</b><small>Mantiene intacto el stock de ${esc(ctx.loteEnBodOrigen.bodega)}, evalúa contra el pendiente propio de ${esc(ctx.bodega)} y suma el excedente al stock global.</small></span>
          </label>`;
        relocBox.querySelectorAll('input[name="reg-modo-bod"]').forEach(r => {
          r.onchange = () => { modoCambioBodega = r.value; actualizarPanelesEstadoYRectificacion(); };
        });
      } else {
        relocBox.hidden = true;
        relocBox.innerHTML = '';
      }
    }

    // 4. Vista previa de etiquetas (Caja Principal + Interiores + 3er nivel opcional) + guía SVG reactiva y aviso uInterior === caja
    const B = window.SAR_Bultos;
    const uWrap = $('reg-etq-u-w'), uChk = $('reg-etq-u');
    if (!ctx.permite3N && uChk) uChk.checked = false;
    if (uWrap && B && B.actualizarTarjeta3erNivel) {
      B.actualizarTarjeta3erNivel(uWrap, { visible: ctx.permite3N, checked: ctx.etiquetarUnidades, unidades: ctx.cantidadContada });
    } else if (uWrap) {
      uWrap.hidden = !ctx.permite3N;
    }
    const gInt = $('reg-guia-int-svg');
    if (gInt && B && B.actualizarGuiaInterior) B.actualizarGuiaInterior(gInt, ctx.uInterior, ctx.etiquetarUnidades);
    const b0 = $('reg-btn-int-0'), b1 = $('reg-btn-int-1');
    if (b0) b0.classList.toggle('on', ctx.uInterior === 0);
    if (b1) b1.classList.toggle('on', ctx.uInterior === 1);
    const etqPrev = $('reg-etq-preview'), etqAv = $('reg-etq-aviso'), etqVol = $('reg-etq-vol');
    if (etqPrev) {
      if (ctx.cantidadContada > 0 && estadoCajaFisica === 'SUELTA') {
        etqPrev.innerHTML = `<b>${num(ctx.cantidadContada)} etiqueta${ctx.cantidadContada === 1 ? '' : 's'} de UNIDAD</b> (1 u. c/u · sin caja)`;
        etqPrev.classList.toggle('reg-etq-preview--warn', ctx.nInteriores > MAX_INTERIORES);
        if (etqAv) { etqAv.hidden = true; etqAv.textContent = ''; }
        if (etqVol) { etqVol.hidden = true; etqVol.textContent = ''; }
      } else if (ctx.cantidadContada > 0) {
        if (B && B.resumenEmpaqueExplicito) {
          const rE = B.resumenEmpaqueExplicito({ estadoCaja: estadoCajaFisica === 'ABIERTA' ? 'ABIERTA' : 'CERRADA', cajas: 1, porCaja: ctx.cantidadContada, total: ctx.cantidadContada, uInterior: ctx.uInterior, etiquetarUnidades: ctx.etiquetarUnidades });
          etqPrev.innerHTML = `${rE.resumenHtml} (${estadoCajaFisica === 'ABIERTA' ? 'Abierta' : 'Cerrada'})`;   /* guardian-ok: resumenHtml escapa con esc()/Number() */
          if (etqAv) { etqAv.hidden = !rE.avisoIgualCaja; etqAv.textContent = rE.avisoIgualCaja; }
          if (etqVol) { etqVol.hidden = !rE.avisoVolumen; etqVol.textContent = rE.avisoVolumen; }
        } else {
          etqPrev.innerHTML = `<b>1 Caja Principal</b> (${num(ctx.cantidadContada)} u. · ${estadoCajaFisica === 'ABIERTA' ? 'Abierta' : 'Cerrada'})${ctx.nInteriores > 0 ? ` + <b>${num(ctx.nInteriores)} Interiores</b> (${num(ctx.uInterior)} u. c/u)` : ' (sin etiquetas pequeñas)'}`;
          if (etqAv) { etqAv.hidden = true; etqAv.textContent = ''; }
          if (etqVol) { etqVol.hidden = true; etqVol.textContent = ''; }
        }
        etqPrev.classList.toggle('reg-etq-preview--warn', ctx.nInteriores > MAX_INTERIORES);
      } else {
        etqPrev.textContent = '1 Caja Principal + — Interiores (ingresa cantidad contada)';
        etqPrev.classList.remove('reg-etq-preview--warn');
        if (etqAv) { etqAv.hidden = true; etqAv.textContent = ''; }
        if (etqVol) { etqVol.hidden = true; etqVol.textContent = ''; }
      }
    }

    // 5. Resumen contable previo al guardado
    const impBox = $('reg-impacto-box');
    if (impBox) {
      if (!ctx.nom || !(ctx.cantidadContada > 0)) {
        impBox.innerHTML = `<span class="reg-imp-neutral">Selecciona el producto, verifica el lote e ingresa la cantidad contada física para previsualizar el impacto en stock.</span>`;
      } else {
        const relocTxt = (ctx.modoBodega === 'reubicar' && ctx.cantidad_ratificada > 0 && ctx.loteEnBodOrigen)
          ? ` · Traslada ${num(ctx.cantidad_ratificada)} u. desde ${esc(ctx.loteEnBodOrigen.bodega)} hacia ${esc(ctx.bodega)}`
          : '';
        const rectTxt = ctx.camposRectificados.length
          ? ` · Rectificaciones registradas: <b>${esc(ctx.camposRectificados.join(', '))}</b>`
          : '';
        impBox.innerHTML = `
          <div class="reg-imp-grid">
            <div><span>Cantidad contada</span><b>${num(ctx.cantidad_contada)} u.</b></div>
            <div><span>Ratificada (no suma stock)</span><b>${num(ctx.cantidad_ratificada)} u.</b></div>
            <div class="${ctx.cantidad_excedente > 0 ? 'reg-imp-plus' : ''}"><span>Excedente (suma al stock)</span><b>+${num(ctx.cantidad_excedente)} u.</b></div>
          </div>
          ${(relocTxt || rectTxt || ctx.nInteriores > MAX_INTERIORES) ? `<small class="reg-imp-sub">${relocTxt}${rectTxt}${ctx.nInteriores > MAX_INTERIORES ? ` · Atención: ${num(ctx.nInteriores)} etiquetas interiores superan el máximo de ${num(MAX_INTERIORES)} por caja; ajusta «Unidades por etiqueta interior» (ej. paquetes de 10 o 50).` : ''}</small>` : ''}`;   // guardian-ok: relocTxt y rectTxt ya vienen con esc()
      }
    }
  }

  function enlazarEventos() {
    const form = $('form-regularizacion');
    if (!form || form.dataset.bound === '1') return;
    form.dataset.bound = '1';

    const inpProd = $('reg-insumo');
    const sugBox = $('reg-sug-prod');
    if (inpProd) {
      inpProd.addEventListener('input', () => {
        const q = norm(inpProd.value);
        if (sugBox) {
          if (q.length >= 2) {
            const vistos = new Map();
            insumosCache.forEach(i => {
              const coincideAlias = window.SAR_AliasInsumos ? window.SAR_AliasInsumos.coincideBusqueda(i, q) : false;
              const matchLote = lotesDeInsumoDoc(i).some(b => norm(b.batch).includes(q));
              if (norm(i.name).includes(q) || String(i.codigoMP || '').includes(q) || coincideAlias || matchLote) {
                const k = norm(i.name);
                const ex = vistos.get(k) || { nombre: i.name, stock: 0, bodegas: new Set(), lotes: new Set() };
                ex.stock += ent(i.quantity);
                if (i.location) ex.bodegas.add(i.location);
                lotesDeInsumoDoc(i).forEach(b => { if (b.quantity > 0) ex.lotes.add(b.batch); });
                vistos.set(k, ex);
              }
            });
            const arr = [...vistos.values()].slice(0, 8);
            if (arr.length) {
              sugBox.hidden = false;
              sugBox.innerHTML = arr.map(x => `<button type="button" class="reg-sug-item" data-nom="${esc(x.nombre)}">
                <b>${esc(x.nombre)}</b>
                <small>Stock total: ${num(x.stock)} u. · ${esc([...x.bodegas].join(', '))}${x.lotes.size ? ' · Lotes: ' + esc([...x.lotes].slice(0, 4).join(', ')) : ''}</small>
              </button>`).join('');
              sugBox.querySelectorAll('[data-nom]').forEach(b => {
                b.onclick = () => {
                  inpProd.value = b.dataset.nom;
                  sugBox.hidden = true;
                  sincronizarProductoYLote('producto');
                };
              });
            } else {
              sugBox.hidden = true;
            }
          } else {
            sugBox.hidden = true;
          }
        }
        sincronizarProductoYLote('producto');
      });
      inpProd.addEventListener('change', () => {
        setTimeout(() => { if (sugBox) sugBox.hidden = true; }, 180);
        sincronizarProductoYLote('producto');
        revisarLoteProducto('producto');
      });
    }

    const inpLote = $('reg-lote'), chkSinLote = $('reg-sin-lote');
    if (inpLote) {
      let tmLp = null;
      inpLote.addEventListener('input', () => { sincronizarProductoYLote('lote'); clearTimeout(tmLp); tmLp = setTimeout(() => revisarLoteProducto('lote'), 350); });
      inpLote.addEventListener('blur', () => {
        if (!chkSinLote || !chkSinLote.checked) inpLote.value = normalizarLote(inpLote.value, false);
        sincronizarProductoYLote('lote');
        clearTimeout(tmLp); revisarLoteProducto('lote');
      });
    }
    if (chkSinLote) {
      chkSinLote.addEventListener('change', () => {
        if (inpLote) {
          inpLote.disabled = chkSinLote.checked;
          inpLote.value = chkSinLote.checked ? 'S/L' : '';
        }
        sincronizarProductoYLote('lote');
      });
    }

    const inpVence = $('reg-vence'), chkSinVence = $('reg-sin-vence');
    if (chkSinVence) {
      chkSinVence.addEventListener('change', () => {
        if (inpVence) {
          inpVence.disabled = chkSinVence.checked;
          if (chkSinVence.checked) inpVence.value = '';
        }
        actualizarPanelesEstadoYRectificacion();
      });
    }
    if (inpVence) inpVence.addEventListener('change', () => { actualizarPanelesEstadoYRectificacion(); revisarLoteProducto('vence'); });

    const selTalla = $('reg-talla'), inpTallaOtra = $('reg-talla-otra');
    if (selTalla) {
      selTalla.addEventListener('change', () => {
        if (inpTallaOtra) inpTallaOtra.hidden = selTalla.value !== '__otra';
        sincronizarProductoYLote('producto');
      });
    }
    if (inpTallaOtra) inpTallaOtra.addEventListener('input', () => sincronizarProductoYLote('producto'));

    const fijarEstadoCaja = (est) => { pintarEstadoCaja(est); actualizarPanelesEstadoYRectificacion(); };
    if ($('reg-btn-cerrada')) $('reg-btn-cerrada').onclick = () => fijarEstadoCaja('CERRADA');
    if ($('reg-btn-abierta')) $('reg-btn-abierta').onclick = () => fijarEstadoCaja('ABIERTA');
    if ($('reg-btn-suelta')) $('reg-btn-suelta').onclick = () => fijarEstadoCaja('SUELTA');

    const btnPend = $('reg-btn-usar-pend');
    if (btnPend) {
      btnPend.onclick = () => {
        const ctx = evaluarContextoActual();
        if (ctx.estadoReferencia.pendiente > 0 && $('reg-cantidad')) {
          $('reg-cantidad').value = String(ctx.estadoReferencia.pendiente);
          actualizarPanelesEstadoYRectificacion();
        }
      };
    }

    if ($('reg-btn-int-0')) $('reg-btn-int-0').onclick = () => { if ($('reg-u-interior')) $('reg-u-interior').value = '0'; actualizarPanelesEstadoYRectificacion(); };
    if ($('reg-btn-int-1')) $('reg-btn-int-1').onclick = () => { if ($('reg-u-interior')) $('reg-u-interior').value = '1'; actualizarPanelesEstadoYRectificacion(); };
    if ($('reg-etq-u')) $('reg-etq-u').addEventListener('change', actualizarPanelesEstadoYRectificacion);
    ['reg-cantidad', 'reg-u-interior', 'reg-categoria', 'reg-proveedor', 'reg-bodega', 'reg-oc', 'reg-tipoInsumo', 'reg-codigoMP', 'reg-tipoCompra', 'reg-obs'].forEach(id => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('input', actualizarPanelesEstadoYRectificacion);
      el.addEventListener('change', actualizarPanelesEstadoYRectificacion);
    });

    const btnRef = $('reg-btn-refrescar');
    if (btnRef) btnRef.onclick = () => refrescarTodo();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await guardarRegularizacion();
    });
  }

  // =========================================================================
  // 4. GUARDADO EN UNA TRANSACCIÓN + MODAL DE IMPRESIÓN SELECTIVA
  // =========================================================================

  async function guardarRegularizacion() {
    if (guardando) return;
    const F = fs(), D = db(), B = window.SAR_Bultos;
    if (!F || !D || !B || !B.reservarFolios || !B.armarGrupoBultosCaja) {
      toast('Módulos cargando', 'Espera unos segundos y vuelve a intentar.', 'warning');
      return;
    }

    const ctx = evaluarContextoActual();
    if (!ctx.nom) { toast('Falta producto', 'Selecciona o escribe el nombre del producto.', 'warning'); return; }
    if (!($('reg-sin-lote') && $('reg-sin-lote').checked) && !String(($('reg-lote') && $('reg-lote').value) || '').trim()) {
      toast('Falta el lote', 'Escribe el lote físico o marca «Producto sin lote (S/L)».', 'warning');
      return;
    }
    if (!($('reg-sin-vence') && $('reg-sin-vence').checked) && !ctx.vence && ($('reg-tipoInsumo') && $('reg-tipoInsumo').value === 'medico')) {
      toast('Fecha de vencimiento', 'Indica la fecha de vencimiento o marca «Sin vencimiento».', 'warning');
      return;
    }
    if (!(ctx.cantidadContada > 0)) {
      toast('Cantidad contada', 'Ingresa la cantidad real contada en la caja (mayor a 0).', 'warning');
      return;
    }
    if (ctx.nInteriores > MAX_INTERIORES) {
      toast('Demasiadas etiquetas interiores', `Se generarían ${num(ctx.nInteriores)} etiquetas interiores. Ajusta «Unidades por etiqueta interior» (ej. paquetes/subcajas) para no superar ${num(MAX_INTERIORES)} por caja.`, 'warning');
      return;
    }

    // Antes de crear un producto nuevo: ¿ese lote ya está registrado con otro nombre? (evita duplicados por nombre distinto)
    if (!ctx.info.fichas.length && canonLote(ctx.lote) && canonLote(ctx.lote) !== 'SL') {
      const ya = buscarProductoPorLote(ctx.lote, ctx.vence, insumosCache, bultosCache).filter(h => norm(h.nombre) !== norm(ctx.nom));
      if (ya.length) {
        const P = window.SAR_Progreso;
        const seguir = P && P.confirmar ? await P.confirmar({
          titulo: '¿Crear un producto nuevo?',
          texto: `El lote <b>${esc(ctx.lote)}</b> ya está registrado como <b>${esc(ya[0].nombre)}</b>${ya.length > 1 ? ` (y ${num(ya.length - 1)} más)` : ''}. «${esc(ctx.nom)}» no existe en el inventario.`,
          lineas: ['Si es el mismo producto, cancela y elige el nombre registrado (aparece bajo el lote).', 'Si sigues, quedará como un producto distinto.'],
          si: 'Crear producto nuevo', no: 'Cancelar', peligro: true
        }) : window.confirm(`El lote ${ctx.lote} ya está registrado como ${ya[0].nombre}. ¿Crear igual «${ctx.nom}» como producto nuevo?`);
        if (!seguir) { revisarLoteProducto('guardar'); return; }
      }
    }

    const btn = $('reg-btn-submit');
    const txtOrig = btn ? btn.innerHTML : '';
    guardando = true;
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ph-spinner ph-spin"></i> GUARDANDO REGULARIZACIÓN...'; }

    try {
      // 1. Relectura de fichas y etiquetas (lo ya etiquetado); el stock se vuelve a leer dentro de la transacción
      await recargarDatos();
      let ctxFresco = evaluarContextoActual();

      /* No entra stock a una bodega archivada: se revisa aquí (antes de gastar folios) y otra vez dentro de la transacción */
      const BR = window.SAR_BodegaRecepcion, guardia = BR && BR.exigirBodegaActiva ? await BR.exigirBodegaActiva({ nombre: ctxFresco.bodega, id: ctxFresco.bodegaId }, { f: F, db: D }) : null;

      // 2. Fichas de Insumos (destino y, si hay reubicación, origen)
      /* una sola ficha con ese nombre en la bodega: esa; si hay varias (duplicados), se pregunta */
      const exactas = insumosCache.filter(i => norm(i.name) === norm(ctxFresco.nom) && normBod(i.location) === normBod(ctxFresco.bodega));
      let fichaDestino = exactas.length === 1 || !window.SAR_BuscarFicha ? exactas[0] || null : null;
      /* Leslie (fase A): antes de crear una ficha, «¿Es este producto?» (ID MP → código de barras → nombre → alias → parecido) */
      let motivoNueva = '';
      const BF = window.SAR_BuscarFicha;
      if (!fichaDestino && BF && BF.resolver) {
        const rf = await BF.resolver({ lista: insumosCache, nombre: ctxFresco.nom, codigoMP: String(($('reg-codigoMP') && $('reg-codigoMP').value) || ''), bodega: ctxFresco.bodega, confirmarNombre: true });   /* B.A.: otro nombre nunca se toma en silencio */
        if (rf.cancelado) return;
        if (rf.ficha) {
          if ($('reg-insumo')) $('reg-insumo').value = rf.ficha.name;
          if ($('reg-talla')) $('reg-talla').value = '';
          ctxFresco = evaluarContextoActual();
          fichaDestino = insumosCache.find(i => i.id === rf.ficha.id) || rf.ficha;
        } else motivoNueva = rf.motivo || '';
      }
      /* guardia: si el id fijo ya es de OTRO producto (u otra ficha en cuarentena), se usa el siguiente libre: __2, __3… */
      let insumoDestinoId = fichaDestino ? fichaDestino.id : `ing_${slug(ctxFresco.nom)}__${slug(ctxFresco.bodega)}`;
      /* con «Es un producto distinto» nunca se reutiliza un id existente (sería sumar a la ficha rechazada) */
      if (!fichaDestino) { const base = insumoDestinoId; for (let n = 2; idsInsumos.has(insumoDestinoId) && (!!motivoNueva || idsInsumos.get(insumoDestinoId) !== norm(ctxFresco.nom)); n++) insumoDestinoId = `${base}__${n}`; }
      const insumoDestinoRef = F.doc(D, 'Insumos', insumoDestinoId);
      const esReubicacion = ctxFresco.modoBodega === 'reubicar' && ctxFresco.cantidad_ratificada > 0 && ctxFresco.loteEnBodOrigen && ctxFresco.loteEnBodOrigen.insumoId !== insumoDestinoId;
      const insumoOrigenRef = esReubicacion ? F.doc(D, 'Insumos', ctxFresco.loteEnBodOrigen.insumoId) : null;

      // Lote de referencia para el pendiente: el de origen si se reubica; si no, el de la bodega destino
      const refInsumoId = esReubicacion ? ctxFresco.loteEnBodOrigen.insumoId : insumoDestinoId;
      const refBodega = esReubicacion ? ctxFresco.loteEnBodOrigen.bodega : ctxFresco.bodega;

      // 3. 4.358 (B.A.): verificaciones antes de reservar folios (antes pasaban sin aviso)
      const loteSis = esReubicacion ? ctxFresco.loteEnBodOrigen : ctxFresco.loteEnBodActual;
      //  a) lote parecido a uno existente (no igual): impide guardar sin confirmar
      const parecido = canonLote(ctxFresco.lote) !== 'SL' ? buscarLoteSimilar(ctxFresco.lote, ctxFresco.info.lotes.map(x => x.lote)) : null;
      if (parecido && !(await preguntar({ titulo: '¿Es otro lote?', texto: `Escribiste el lote <b>${esc(ctxFresco.lote)}</b> y este producto ya tiene <b>${esc(parecido.loteExistente)}</b>.`,
        lineas: ['Si es el mismo, cancela y usa el lote registrado.', 'Si sigues, quedará como un lote distinto.'], si: 'Es otro lote', no: 'Cancelar', peligro: true },
      `El producto ya tiene el lote ${parecido.loteExistente}. ¿Guardar ${ctxFresco.lote} como otro lote?`))) return;
      //  b) vencimiento: «sin vencimiento» nunca borra la fecha del lote; otra fecha solo como rectificación confirmada y registrada
      let rectVence = false;
      if (loteSis && esFecha(loteSis.vence)) {
        const vSis = normVenceISO(loteSis.vence);
        if (!ctxFresco.vence) ctxFresco.vence = vSis;
        else if (normVenceISO(ctxFresco.vence) !== vSis) {
          if (!(await preguntar({ titulo: '¿Rectificar el vencimiento del lote?', texto: `El lote <b>${esc(ctxFresco.lote)}</b> vence <b>${esc(vSis)}</b> en el sistema y escribiste <b>${esc(ctxFresco.vence)}</b>.`,
            lineas: ['Si sigues, el lote completo queda con la fecha nueva y la rectificación queda registrada en la regularización.', 'Si te equivocaste, cancela y corrige la fecha.'], si: 'Rectificar vencimiento', no: 'Cancelar', peligro: true },
          `El lote ${ctxFresco.lote} vence ${vSis}. ¿Rectificar a ${ctxFresco.vence}?`))) return;
          rectVence = true;
          ctxFresco.rectificaciones = { ...(ctxFresco.rectificaciones || {}), vence: { anterior: vSis, nuevo: normVenceISO(ctxFresco.vence) } };
        }
      }
      //  c) el lote ya tiene etiquetas activas y lo contado da excedente: ¿stock adicional o la misma caja otra vez?
      const filtroEtq = { insumoId: refInsumoId, nombre: ctxFresco.nom, lote: ctxFresco.lote, bodega: refBodega };
      const etqLista = await etiquetasDeProducto(refInsumoId, ctxFresco.nom).catch(() => bultosCache);
      const etqPrev = bultosActivosLote(etqLista, filtroEtq), sumPrev = sumarBultosActivosLote(etqLista, filtroEtq).sumaUnidades;
      const excPrev = calcularRatificacionYExcedente(ctxFresco.cantidadContada, calcularEstadoPendienteLote(loteSis ? loteSis.stockActual : 0, sumPrev).pendiente).cantidad_excedente;
      if (sumPrev > 0 && excPrev > 0) {
        const fol = etqPrev.filter(b => b.nivel !== 'interior').map(b => b.folio), lst = fol.length ? fol : etqPrev.map(b => b.folio);
        const txtF = lst.slice(0, 6).join(', ') + (lst.length > 6 ? ` y ${lst.length - 6} más` : '');
        if (!(await preguntar({ titulo: '¿Es stock adicional?', texto: `Este lote ya tiene <b>${num(sumPrev)} u.</b> etiquetadas (${esc(txtF)}). ¿Es stock adicional?`,
          lineas: [`Con ${num(ctxFresco.cantidadContada)} u. contadas quedarían <b>+${num(excPrev)} u.</b> de excedente sobre el stock.`, 'Si es una caja ya etiquetada, cancela: no se regulariza dos veces.'], si: 'Sí, es stock adicional', no: 'Cancelar', peligro: true },
        `Este lote ya tiene ${sumPrev} u. etiquetadas (${txtF}). ¿Es stock adicional (+${excPrev} u.)?`))) return;
      }

      // 4. Folios BUL (1 Caja Principal + N Interiores + M Unidades internas opcionales). El folio REG se toma DENTRO de la transacción (SAR_Folio.leer/escribir).
      const sueltas = estadoCajaFisica === 'SUELTA';   // unidades sin caja: solo etiquetas UNI (mismo contador que BUL)
      const nUni3N = (!sueltas && ctxFresco.etiquetarUnidades) ? ctxFresco.nUnidades3N : 0;
      const totalFoliosBul = (sueltas ? 0 : 1) + ctxFresco.nInteriores + nUni3N;
      const { anio, ini } = await B.reservarFolios(totalFoliosBul);
      const folBul = (k, pref) => `${pref || (sueltas ? 'UNI' : 'BUL')}-${anio}-${String(ini + k).padStart(6, '0')}`;
      const folioPadre = sueltas ? '' : folBul(0, 'BUL');
      const foliosHijos = Array.from({ length: ctxFresco.nInteriores }, (_, idx) => folBul(idx + (sueltas ? 0 : 1)));
      const foliosUnidades = nUni3N > 0 ? Array.from({ length: nUni3N }, (_, idx) => folBul(1 + ctxFresco.nInteriores + idx, 'UNI')) : [];
      const usarLotesBultos = totalFoliosBul > 180 && !!(B && B.escribirBultosEnLotes);
      let opsBultosPostTx = [];

      let codigoSAR = window.SAR_CodigoSAR ? await window.SAR_CodigoSAR.asignar(ctxFresco.nom).catch(() => '') : '';
      const codigoLote = window.SAR_CodigoSAR ? await window.SAR_CodigoSAR.asignarLote(ctxFresco.nom, ctxFresco.lote, ctxFresco.vence).catch(() => '') : '';
      const codigoMP = String(($('reg-codigoMP') && $('reg-codigoMP').value) || '').replace(/\D/g, '');
      const sarValReg = (d) => { if (!d || d.fusionadoEn || d.status === 'CUARENTENA' || String(d.estado || '').toUpperCase() === 'FUSIONADO') return ''; const s = String(d.codigoSAR || '').trim().toUpperCase(); return s && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(s) ? s : ''; };
      if (!sarValReg({ codigoSAR })) {
        /* el ID MP es compartido: hereda solo si además el nombre coincide o se parece (buscar-ficha.js); sin ese módulo, solo el mismo nombre */
        const H = window.SAR_BuscarFicha, hitSar = H && H.heredarSAR ? null : insumosCache.find(i => sarValReg(i) && norm(i.name) === norm(ctxFresco.nom));
        const sarHer = H && H.heredarSAR ? H.heredarSAR(insumosCache, { nombre: ctxFresco.nom, codigoMP }) : sarValReg(hitSar);
        if (sarHer) codigoSAR = sarHer;
      }
      const tipoInsumo = ($('reg-tipoInsumo') && $('reg-tipoInsumo').value) || 'medico';
      const purchaseType = String(($('reg-tipoCompra') && $('reg-tipoCompra').value) || 'S/I').trim() || 'S/I';
      const observaciones = String(($('reg-obs') && $('reg-obs').value) || '').trim();
      const ahoraISO = new Date().toISOString();
      const userEmail = usuario();
      const venceGuardar = ctxFresco.vence || 'N/A';
      // Sello por ficha + lote: dos regularizaciones del mismo lote a la vez chocan y la segunda se repite con lo etiquetado por la primera
      const selloRef = F.doc(F.collection(D, 'Contadores'), 'regsello-' + slug(refInsumoId + '-' + canonLote(ctxFresco.lote)));
      const opId = opReg, opRef = F.doc(F.collection(D, 'Contadores'), 'regop-' + opId);

      // 4. Transacción (AGENTS.md regla 7): se releen las fichas, se recalcula ratificado/excedente con el stock del momento
      //    y en la MISMA confirmación quedan Insumos + Historial (SAR_Mov) + Contadores/reg-… + Caja Principal + Interiores + correlativo REG.
      const r = await F.runTransaction(D, async (tx) => {
        // 4.358 (B.A.): reintento de la misma operación (respuesta cortada, doble envío): devuelve lo ya guardado sin escribir
        const snapOp = await tx.get(opRef);
        if (snapOp.exists()) return { ya: true, ...snapOp.data() };
        if (guardia) await BR.exigirBodegaActiva(guardia, { f: F, db: D, tx });
        const snapDestino = await tx.get(insumoDestinoRef);
        /* guardia en la transacción: una ficha nueva nunca se suma a otra que ya ocupa ese id con otro nombre */
        if (!fichaDestino && snapDestino.exists() && (!!motivoNueva || snapDestino.data().status === 'CUARENTENA' || !!snapDestino.data().fusionadoEn || norm(snapDestino.data().name) !== norm(ctxFresco.nom)))
          throw new Error(`El código interno de «${ctxFresco.nom}» ya es de otro producto (${snapDestino.data().name || insumoDestinoId}). Vuelve a guardar: se usará uno nuevo.`);
        const snapOrigen = insumoOrigenRef ? await tx.get(insumoOrigenRef) : null;
        const ctrReg = window.SAR_Folio ? await window.SAR_Folio.leer(tx, 'REG') : null;
        const snapSello = await tx.get(selloRef);
        // Lo ya etiquetado se vuelve a contar en cada intento (lectura fuera de la transacción; el sello garantiza el orden)
        // 4.358: solo las etiquetas de este producto, no el listado general limitado a 5000
        const bultosAhora = await etiquetasDeProducto(refInsumoId, ctxFresco.nom).catch(() => B.listar(5000, { unidades: true }).catch(() => bultosCache));
        const yaEtiquetado = sumarBultosActivosLote(bultosAhora, { insumoId: refInsumoId, nombre: ctxFresco.nom, lote: ctxFresco.lote, bodega: refBodega }).sumaUnidades;

        // Pendiente con el stock real del lote de referencia (origen si se reubica; si no, destino) menos lo ya etiquetado
        const docRef = esReubicacion ? (snapOrigen && snapOrigen.exists() ? snapOrigen.data() : null) : (snapDestino.exists() ? snapDestino.data() : null);
        // 4.358: el lote se escribe con el nombre que ya tiene en la ficha («ab 123» → AB-123)
        [docRef, snapDestino.exists() ? snapDestino.data() : null].forEach(dx => { const l0 = dx && canonLote(ctxFresco.lote) !== 'SL' && lotesDeInsumoDoc(dx).find(l => canonLote(l.batch) === canonLote(ctxFresco.lote)); if (l0) ctxFresco.lote = l0.batch; });
        const loteRefQ = docRef ? lotesDeInsumoDoc(docRef).filter(l => canonLote(l.batch) === canonLote(ctxFresco.lote)).reduce((s, l) => s + l.quantity, 0) : 0;
        const est = calcularEstadoPendienteLote(loteRefQ, yaEtiquetado);
        const re = calcularRatificacionYExcedente(ctxFresco.cantidad_contada, est.pendiente);
        const reubica = esReubicacion && re.cantidad_ratificada > 0 && !!(snapOrigen && snapOrigen.exists());
        const sumarEnDestino = re.cantidad_excedente + (reubica ? re.cantidad_ratificada : 0);
        const folioReg = ctrReg ? window.SAR_Folio.escribir(tx, ctrReg) : ('REG-P-' + Date.now());

        let saldoAntes = 0, saldoDespues = 0;
        if (reubica) {
          const dOrig = snapOrigen.data();
          const lotesOrig = lotesDeInsumoDoc(dOrig);
          let faltaRestar = re.cantidad_ratificada;
          for (const l of lotesOrig) {
            if (l.batch === ctxFresco.lote && faltaRestar > 0) { const quita = Math.min(l.quantity, faltaRestar); l.quantity -= quita; faltaRestar -= quita; }
          }
          const lotesOrigLim = lotesOrig.filter(l => l.quantity > 0).map(l => ({ batch: l.batch, quantity: l.quantity, expirationDate: l.expirationDate || 'N/A', ...(l.provider ? { provider: l.provider } : {}) }));
          if (typeof window.fefoCompare === 'function') lotesOrigLim.sort(window.fefoCompare);
          const proxO = lotesOrigLim[0];
          tx.update(insumoOrigenRef, {
            quantity: Math.max(0, ent(dOrig.quantity) - re.cantidad_ratificada),
            batches: lotesOrigLim,
            ...(proxO ? { batch: proxO.batch, expirationDate: proxO.expirationDate } : {}),
            updatedAt: F.serverTimestamp()
          });
        }

        if (!snapDestino.exists()) {
          saldoDespues = sumarEnDestino;
          tx.set(insumoDestinoRef, {
            name: ctxFresco.nom,
            name_lowercase: ctxFresco.nom.toLowerCase(),
            quantity: sumarEnDestino,
            batches: sumarEnDestino > 0 ? [{ batch: ctxFresco.lote, quantity: sumarEnDestino, expirationDate: venceGuardar, fechaIngreso: ahoraISO.slice(0, 10), ...(ctxFresco.oc ? { oc: ctxFresco.oc } : {}), provider: ctxFresco.proveedor || 'S/I', ...(codigoLote ? { codigoLote } : {}) }] : [],
            batch: ctxFresco.lote,
            expirationDate: venceGuardar,
            provider: ctxFresco.proveedor || 'S/I',
            purchaseType,
            tipoInsumo,
            ...(codigoSAR ? { codigoSAR } : {}),
            ...(codigoMP ? { codigoMP } : {}),
            origenOC: true,   // sin esta marca la ficha no se ve en ninguna pantalla (fase «solo OC», script.js FASE_SOLO_OC)
            category: ctxFresco.categoria || 'General',
            location: ctxFresco.bodega,
            bodegaNombre: ctxFresco.bodega,
            ...(ctxFresco.bodegaId ? { bodegaId: ctxFresco.bodegaId } : {}),
            creadoPor: userEmail, creadoEnISO: ahoraISO, ...(motivoNueva ? { creadoConMotivo: motivoNueva } : {}),
            createdAt: F.serverTimestamp(),
            updatedAt: F.serverTimestamp()
          });
        } else {
          const dDest = snapDestino.data();
          const lotesDest = lotesDeInsumoDoc(dDest).map(l => ({
            batch: l.batch, quantity: l.quantity, expirationDate: l.expirationDate || 'N/A',
            ...(l.fechaIngreso ? { fechaIngreso: l.fechaIngreso } : {}), ...(l.oc ? { oc: l.oc } : {}),
            ...(l.provider ? { provider: l.provider } : {}), ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}), ...(ent(l.porCaja) > 0 ? { porCaja: ent(l.porCaja) } : {})
          }));
          const idxLote = lotesDest.findIndex(l => canonLote(l.batch) === canonLote(ctxFresco.lote));
          if (idxLote >= 0) {
            lotesDest[idxLote].quantity += sumarEnDestino;
            // 4.358: nunca N/A encima de una fecha; otra fecha solo como rectificación confirmada (queda en rectificaciones.vence)
            if (esFecha(venceGuardar) && (rectVence || !esFecha(lotesDest[idxLote].expirationDate))) lotesDest[idxLote].expirationDate = venceGuardar;
            if (ctxFresco.proveedor) lotesDest[idxLote].provider = ctxFresco.proveedor;
            if (!lotesDest[idxLote].fechaIngreso) lotesDest[idxLote].fechaIngreso = ahoraISO.slice(0, 10);
            if (ctxFresco.oc && !lotesDest[idxLote].oc) lotesDest[idxLote].oc = ctxFresco.oc;
            if (codigoLote && !lotesDest[idxLote].codigoLote) lotesDest[idxLote].codigoLote = codigoLote;
          } else if (sumarEnDestino > 0) {
            lotesDest.push({ batch: ctxFresco.lote, quantity: sumarEnDestino, expirationDate: venceGuardar, fechaIngreso: ahoraISO.slice(0, 10), ...(ctxFresco.oc ? { oc: ctxFresco.oc } : {}), provider: ctxFresco.proveedor || 'S/I', ...(codigoLote ? { codigoLote } : {}) });
          }
          if (typeof window.fefoCompare === 'function') lotesDest.sort(window.fefoCompare);
          const proxD = lotesDest[0];
          saldoAntes = ent(dDest.quantity);
          saldoDespues = saldoAntes + sumarEnDestino;
          const limCrit = ent(dDest.criticalLimit || dDest.stock_minimo || 50);
          tx.update(insumoDestinoRef, {
            quantity: saldoDespues,
            isCritical: saldoDespues <= limCrit,
            batches: lotesDest,
            ...(proxD ? { batch: proxD.batch, expirationDate: proxD.expirationDate } : {}),
            category: ctxFresco.categoria || dDest.category || 'General',
            ...(ctxFresco.proveedor ? { provider: ctxFresco.proveedor } : {}),
            ...(!sarValReg(dDest) && codigoSAR ? { codigoSAR } : {}),
            ...(!dDest.codigoMP && codigoMP ? { codigoMP } : {}),
            tipoInsumo: tipoInsumo || dDest.tipoInsumo || 'medico',
            updatedAt: F.serverTimestamp()
          });
        }

        // 5. Caja Principal (1) + Etiquetas Interiores (N) + Unidades internas opcionales (M) con el motor SAR_Bultos
        opsBultosPostTx = [];
        const grupo = sueltas ? { padre: null, interiores: [], unidades: [], todos: B.armarUnidadesSueltas({
          folios: foliosHijos, nombre: ctxFresco.nom, insumoId: insumoDestinoId, codigoSAR, codigoMP, bodega: ctxFresco.bodega, lote: ctxFresco.lote, vence: ctxFresco.vence,
          proveedor: ctxFresco.proveedor, oc: ctxFresco.oc, rec: folioReg, fechaRecepcion: hoyISO(), origen: 'regularizacion', regularizacionId: folioReg, ahora: ahoraISO, usuario: userEmail
        }) } : B.armarGrupoBultosCaja({
          folioPadre, foliosHijos, foliosUnidades, estadoCaja: estadoCajaFisica, nombre: ctxFresco.nom, insumoId: insumoDestinoId, codigoSAR, codigoMP,
          bodega: ctxFresco.bodega, lote: ctxFresco.lote, vence: ctxFresco.vence, proveedor: ctxFresco.proveedor, oc: ctxFresco.oc,
          rec: folioReg, fechaRecepcion: hoyISO(), cantidadContada: ctxFresco.cantidad_contada, uInterior: ctxFresco.uIntEf || 1,
          generarInteriores: ctxFresco.uIntEf > 0, etiquetarUnidades: !!ctxFresco.etiquetarUnidades,
          origen: 'regularizacion', regularizacionId: folioReg, ahora: ahoraISO, usuario: userEmail
        });
        if (usarLotesBultos) {
          opsBultosPostTx = grupo.todos.map(bDoc => ({ folio: bDoc.folio, data: bDoc }));
        } else {
          grupo.todos.forEach(bDoc => tx.set(F.doc(F.collection(D, 'Contadores'), 'bulto-' + bDoc.folio), bDoc));
        }

        // 6. Movimiento REGULARIZACION por el registro único (SAR_Mov), separado de los ingresos por OC
        const mov = armarMovRegularizacion({
          folioReg, ctx: ctxFresco, re, reubica, insumoDestinoId, insumoOrigenId: reubica ? ctxFresco.loteEnBodOrigen.insumoId : '',
          bodegaOrigenReubicacion: reubica ? ctxFresco.loteEnBodOrigen.bodega : '', pendientePrevio: est.pendiente, estadoCaja: estadoCajaFisica,
          folioPadre, foliosHijos, totalEtiquetas: grupo.todos.length, purchaseType, observaciones, user: userEmail, saldoAntes, saldoDespues
        });
        window.SAR_Mov.registrar(tx, { ...mov, ref: F.doc(F.collection(D, 'Historial_Movimientos'), 'reg-' + folioReg) }, { f: F, db: D });

        tx.set(selloRef, { tipo: 'regsello', insumoId: refInsumoId, lote: ctxFresco.lote, ultimo: folioReg, n: ent(snapSello.exists() && snapSello.data().n) + 1, actualizado: ahoraISO });

        // 7. Espejo operativo en Contadores/reg-<folioReg> para el listado y la anulación controlada
        tx.set(F.doc(F.collection(D, 'Contadores'), 'reg-' + folioReg), {
          tipo: 'regularizacion', folio: folioReg, estado: 'ACTIVA', creadoEnISO: ahoraISO, creadoPor: userEmail,
          insumoId: insumoDestinoId, nombre: ctxFresco.nom, lote: ctxFresco.lote, vence: ctxFresco.vence, bodega: ctxFresco.bodega,
          proveedor: ctxFresco.proveedor || '', categoria: ctxFresco.categoria || 'General', oc: ctxFresco.oc || '',
          estadoCaja: estadoCajaFisica, uInterior: ctxFresco.uInterior,
          cantidad_contada: re.cantidad_contada, cantidad_ratificada: re.cantidad_ratificada, cantidad_excedente: re.cantidad_excedente,
          modoBodega: reubica ? 'reubicar' : (ctxFresco.modoBodega === 'reubicar' ? 'misma' : ctxFresco.modoBodega),
          ...(reubica ? { bodegaOrigenReubicacion: ctxFresco.loteEnBodOrigen.bodega, insumoOrigenReubicacionId: ctxFresco.loteEnBodOrigen.insumoId } : {}),
          rectificaciones: ctxFresco.rectificaciones, bultoPadre: folioPadre, bultosInteriores: foliosHijos, ...(foliosUnidades.length ? { bultosUnidades: foliosUnidades } : {}), ...(sueltas ? { unidadesSueltas: true } : {})
        });
        tx.set(opRef, { tipo: 'regop', op: opId, folio: folioReg, creadoEnISO: ahoraISO, creadoPor: userEmail, nombre: ctxFresco.nom, lote: ctxFresco.lote,
          cantidad_ratificada: re.cantidad_ratificada, cantidad_excedente: re.cantidad_excedente, bultoPadre: folioPadre });
        return { folioReg, re, grupo };
      });
      if (r.ya) {
        toast('Ya estaba guardada', `Esta operación ya se había guardado como ${r.folio} (${r.nombre || ''} · lote ${r.lote || ''}). No se volvió a sumar.`, 'info');
        try { await recargarDatos(); await limpiarFormulario(); pintarRecientes(); } catch (e) { console.warn('[Regularización] no se pudo refrescar la pantalla:', e); }
        return;
      }
      const folioReg = r.folioReg, grupoBultos = r.grupo;
      if (usarLotesBultos && opsBultosPostTx.length && B && B.escribirBultosEnLotes) {
        await B.escribirBultosEnLotes(F, D, opsBultosPostTx, 400);
      }
      if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) window.SAR_Bultos.invalidarCacheBultos();
      ctxFresco.cantidad_ratificada = r.re.cantidad_ratificada;
      ctxFresco.cantidad_excedente = r.re.cantidad_excedente;

      // Sincronizar catálogo sin bloquear
      if (ctxFresco.nom) {
        const idCat = codigoMP || slug(ctxFresco.nom) || 'manual';
        F.setDoc(F.doc(D, 'Catalogo_Productos', idCat), {
          descripcion: ctxFresco.nom,
          descripcion_lower: ctxFresco.nom.toLowerCase(),
          codigoMP: codigoMP || '',
          insumoName: ctxFresco.nom,
          ...(codigoSAR ? { codigoSAR } : {}),
          actualizado: F.serverTimestamp()
        }, { merge: true }).catch(() => {});
      }

      toast('Regularización guardada', `${folioReg}: ${ctxFresco.cantidad_ratificada} u. ratificadas · +${ctxFresco.cantidad_excedente} u. excedente · ${folioPadre ? 'Caja ' + folioPadre : grupoBultos.todos.length + ' etiqueta(s) de unidad'}.`, 'success');

      // Ya quedó guardada: formulario en blanco para el siguiente producto. Un error al refrescar la pantalla no debe parecer
      // un error de guardado (invitaría a guardar otra vez)
      try { await recargarDatos(); await limpiarFormulario(); pintarRecientes(); }
      catch (e) { console.warn('[Regularización] guardada, pero no se pudo refrescar la pantalla:', e); }

      // 8. Abrir inmediatamente el panel/modal compacto de selección de impresión
      if (!grupoBultos.padre) {
        // Unidades sueltas: no hay caja que elegir; se ofrece imprimir las etiquetas de unidad
        const P = window.SAR_Progreso, n = grupoBultos.todos.length;
        const imp = P && P.confirmar ? await P.confirmar({ titulo: `Regularización ${esc(folioReg)} · ${num(n)} etiqueta${n === 1 ? '' : 's'} de unidad`, texto: `<b>${esc(ctxFresco.nom)}</b> · Lote <b>${esc(ctxFresco.lote)}</b>`, lineas: ['Una etiqueta por unidad, sin caja.', 'Si no imprimes ahora, quedan pendientes en «Regularizaciones recientes».'], si: 'Imprimir ahora', no: 'Imprimir después' }) : false;
        if (imp && B.imprimir) { try { await B.imprimir(grupoBultos.todos, `unidades-${folioReg}.pdf`); await recargarDatos(); pintarRecientes(); } catch (e) { toast('No se pudo imprimir', (e && e.message) || String(e), 'error'); } }
      } else if (B.modalSeleccionImpresion) {
        await B.modalSeleccionImpresion({
          padre: grupoBultos.padre,
          interiores: grupoBultos.interiores,
          unidades: grupoBultos.unidades || [],
          titulo: `Regularización ${folioReg} · Imprimir etiquetas`,
          preseleccionarPadre: true,
          preseleccionarInteriores: false,
          preseleccionarUnidades: !!(grupoBultos.unidades && grupoBultos.unidades.length),
          textoGuardar: 'Solo guardar (imprimir después)',
          alCerrar: async (resImp) => {
            if (resImp && resImp.impreso) {
              await recargarDatos();
              pintarRecientes();
            }
          }
        });
      }
    } catch (err) {
      console.error('[Regularización] Error al guardar:', err);
      toast('Error al regularizar', (err && err.message) || String(err), 'error');
    } finally {
      guardando = false;
      if (btn) { btn.disabled = false; btn.innerHTML = txtOrig || 'GUARDAR REGULARIZACIÓN Y ETIQUETAS <i class="ph ph-check-circle"></i>'; }
    }
  }

  // =========================================================================
  // 5. LISTADO DE RECIENTES, REIMPRESIÓN SELECTIVA Y ANULACIÓN SEGURA
  // =========================================================================

  async function abrirImpresionDeRegularizacion(reg) {
    const B = window.SAR_Bultos, F = fs(), D = db();
    if (!B || !B.modalSeleccionImpresion || !reg) return;
    if (!reg.bultoPadre) {   // unidades sueltas: se reimprimen sus etiquetas de unidad
      const unis = (await Promise.all((reg.bultosInteriores || []).map(fo => F.getDoc(F.doc(F.collection(D, 'Contadores'), 'bulto-' + fo)).then(s => s.exists() ? s.data() : null)))).filter(Boolean);
      if (!unis.length) { toast('Sin etiquetas', 'No se encontraron las etiquetas de unidad de esta regularización.', 'warning'); return; }
      await B.imprimir(unis, `unidades-${reg.folio}.pdf`); await recargarDatos(); pintarRecientes(); return;
    }
    const padreSnap = await F.getDoc(F.doc(F.collection(D, 'Contadores'), 'bulto-' + reg.bultoPadre));
    if (!padreSnap.exists()) { toast('Bulto no encontrado', `No existe ${reg.bultoPadre}.`, 'warning'); return; }
    const padre = padreSnap.data();
    const foliosH = Array.isArray(reg.bultosInteriores) ? reg.bultosInteriores : (Array.isArray(padre.hijos) ? padre.hijos : []);
    const foliosU = Array.isArray(reg.bultosUnidades) ? reg.bultosUnidades : [];
    const [interiores, unidades] = await Promise.all([
      Promise.all(foliosH.map(fo => F.getDoc(F.doc(F.collection(D, 'Contadores'), 'bulto-' + fo)).then(s => s.exists() ? s.data() : null))),
      Promise.all(foliosU.map(fo => F.getDoc(F.doc(F.collection(D, 'Contadores'), 'bulto-' + fo)).then(s => s.exists() ? s.data() : null)))
    ]);
    await B.modalSeleccionImpresion({
      padre,
      interiores: interiores.filter(Boolean),
      unidades: unidades.filter(Boolean),
      titulo: `Etiquetas de ${reg.folio} · ${reg.bultoPadre}`,
      textoGuardar: 'Cerrar',
      preseleccionarPadre: !B.esImpresa(padre),
      preseleccionarInteriores: true,
      preseleccionarUnidades: unidades.filter(Boolean).length > 0,
      alCerrar: async (res) => {
        if (res && res.impreso) { await recargarDatos(); pintarRecientes(); }
      }
    });
  }

  async function anularRegularizacion(folioReg) {
    const F = fs(), D = db(), P = window.SAR_Progreso;
    const regRef = F.doc(F.collection(D, 'Contadores'), 'reg-' + folioReg);
    const refBul = (fo) => F.doc(F.collection(D, 'Contadores'), 'bulto-' + fo);
    // Vista previa (fuera de la transacción) solo para la pregunta de confirmación
    const regSnap0 = await F.getDoc(regRef);
    if (!regSnap0.exists()) { toast('No encontrada', 'No se encontró el registro de la regularización.', 'error'); return; }
    const reg0 = regSnap0.data();
    const folios0 = [reg0.bultoPadre, ...(Array.isArray(reg0.bultosInteriores) ? reg0.bultosInteriores : [])].filter(Boolean);
    const snaps0 = await Promise.all(folios0.map(fo => F.getDoc(refBul(fo))));
    const check0 = puedeAnularRegularizacion(reg0, snaps0.map(s => (s.exists() ? s.data() : null)).filter(Boolean));
    if (!check0.ok) { toast('No se puede anular', check0.motivo, 'warning'); return; }
    // 4.358 (B.A.): REG hecha desde Ubicar: sin etiquetas; se baja la asignación de esa ubicación con la función común de ubicar.js
    const sinEtq = esRegUbicarSinEtiquetas(reg0), U = window.SAR_Ubicar, deUbicar = sinEtq && !!reg0.ubicacion;
    if (deUbicar && !(U && U.idsAsignaciones && U.leerAsignacionesTx && U.bajarAsignacionesTx)) { toast('No se puede anular', 'Esta regularización se hizo desde Ubicar y el módulo Ubicar no está cargado. Recarga la página e intenta de nuevo.', 'warning'); return; }
    const idsAsig = deUbicar ? ((await U.idsAsignaciones([reg0.insumoId]))[reg0.insumoId] || []) : [];
    const rev0 = calcularReversionAnulacion(reg0);
    const confirmar = P && P.confirmar ? await P.confirmar({
      titulo: `¿Anular regularización ${esc(folioReg)}?`,
      texto: `<b>${esc(reg0.nombre)}</b> · Lote <b>${esc(reg0.lote)}</b> (${esc(reg0.bodega)}).`,
      lineas: [
        sinEtq ? `Hecha desde Ubicar, sin etiquetas${deUbicar ? `: se bajarán hasta ${ent(reg0.cantidad_contada)} u. de la ubicación <b>${esc(reg0.ubicacion)}</b>` : ''}.`
          : `Se anularán ${folios0.length} etiqueta(s) (${esc(reg0.bultoPadre)} y sus interiores).`,
        `Reversión exacta en stock: se descontará únicamente el excedente (<b>-${ent(reg0.cantidad_excedente)} u.</b>), nunca las ${ent(reg0.cantidad_ratificada)} u. ratificadas.`,
        ...(rev0.reubicado ? [`Se devolverán <b>${rev0.devolverAOrigen} u.</b> reubicadas a ${esc(reg0.bodegaOrigenReubicacion)}.`] : [])
      ],
      si: 'Anular regularización',
      no: 'Cancelar',
      peligro: true
    }) : window.confirm(`¿Anular regularización ${folioReg}?`);
    if (!confirmar) return;

    const ahoraISO = new Date().toISOString();
    const userEmail = usuario();
    // Transacción: se releen la regularización, sus etiquetas y las fichas; si algo cambió desde la pregunta, no se anula.
    const res = await F.runTransaction(D, async (tx) => {
      const regSnap = await tx.get(regRef);
      if (!regSnap.exists()) throw new Error('No se encontró el registro de la regularización.');
      const reg = regSnap.data();
      const folios = [reg.bultoPadre, ...(Array.isArray(reg.bultosInteriores) ? reg.bultosInteriores : [])].filter(Boolean);
      const bultos = [];
      for (const fo of folios) { const sb = await tx.get(refBul(fo)); if (sb.exists()) bultos.push(sb.data()); }
      const check = puedeAnularRegularizacion(reg, bultos);
      if (!check.ok) throw new Error(check.motivo);
      const rev = calcularReversionAnulacion(reg);
      const insDestRef = F.doc(D, 'Insumos', reg.insumoId);
      const snapDest = await tx.get(insDestRef);
      const insOrigRef = rev.reubicado && reg.insumoOrigenReubicacionId ? F.doc(D, 'Insumos', reg.insumoOrigenReubicacionId) : null;
      const snapOrig = insOrigRef ? await tx.get(insOrigRef) : null;
      if (rev.reubicado && window.SAR_BodegaRecepcion && window.SAR_BodegaRecepcion.exigirBodegaActiva) await window.SAR_BodegaRecepcion.exigirBodegaActiva(reg.bodegaOrigenReubicacion, { f: F, db: D, tx, soloRecepcion: true });
      const asigs = deUbicar ? (await U.leerAsignacionesTx(tx, idsAsig)).filter(a => String(a.codigo || '').toUpperCase() === String(reg.ubicacion).toUpperCase()
        && canonLote(a.lote) === canonLote(reg.lote) && (!reg.bodegaId || a.bodegaId === reg.bodegaId)) : [];

      // 1. Destino: se descuenta SOLO el excedente (+ lo trasladado si vino de otra bodega)
      if (rev.descontarEnDestino > 0) {
        if (!snapDest.exists()) throw new Error(`La ficha de ${reg.nombre} en ${reg.bodega} ya no existe: no se puede revertir.`);
        const dDest = snapDest.data();
        const lotesD = lotesDeInsumoDoc(dDest);
        const totalLoteDisp = lotesD.filter(l => l.batch === reg.lote).reduce((s, l) => s + l.quantity, 0);
        if (totalLoteDisp < rev.descontarEnDestino) throw new Error(`El lote ${reg.lote} en ${reg.bodega} tiene ${totalLoteDisp} u. (se requieren ${rev.descontarEnDestino} u. para revertir).`);
        let falta = rev.descontarEnDestino;
        for (const l of lotesD) { if (l.batch === reg.lote && falta > 0) { const q = Math.min(l.quantity, falta); l.quantity -= q; falta -= q; } }
        const lotesLim = lotesD.filter(l => l.quantity > 0).map(l => ({ batch: l.batch, quantity: l.quantity, expirationDate: l.expirationDate || 'N/A', ...(l.provider ? { provider: l.provider } : {}), ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}) }));
        if (typeof window.fefoCompare === 'function') lotesLim.sort(window.fefoCompare);
        const prox = lotesLim[0];
        tx.update(insDestRef, { quantity: Math.max(0, ent(dDest.quantity) - rev.descontarEnDestino), batches: lotesLim, ...(prox ? { batch: prox.batch, expirationDate: prox.expirationDate } : {}), updatedAt: F.serverTimestamp() });
      }
      // 2. Con reubicación: lo ratificado vuelve a la bodega de origen
      if (rev.reubicado) {
        if (!(snapOrig && snapOrig.exists())) throw new Error(`La ficha de origen en ${reg.bodegaOrigenReubicacion} ya no existe: no se puede devolver.`);
        const dOrig = snapOrig.data();
        const lotesO = lotesDeInsumoDoc(dOrig).map(l => ({ batch: l.batch, quantity: l.quantity, expirationDate: l.expirationDate || 'N/A', ...(l.provider ? { provider: l.provider } : {}), ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}) }));
        const idx = lotesO.findIndex(l => l.batch === reg.lote);
        if (idx >= 0) lotesO[idx].quantity += rev.devolverAOrigen;
        else lotesO.push({ batch: reg.lote, quantity: rev.devolverAOrigen, expirationDate: reg.vence || 'N/A', ...(reg.proveedor ? { provider: reg.proveedor } : {}) });
        if (typeof window.fefoCompare === 'function') lotesO.sort(window.fefoCompare);
        tx.update(insOrigRef, { quantity: ent(dOrig.quantity) + rev.devolverAOrigen, batches: lotesO, updatedAt: F.serverTimestamp() });
      }
      // 3. Etiquetas ANULADAS (Contadores no permite borrar)
      bultos.forEach(b => {
        const h = (Array.isArray(b.historial) ? b.historial : []).concat([{ accion: 'ANULADA', por: userEmail, en: ahoraISO, ref: folioReg }]).slice(-40);
        tx.set(refBul(b.folio), { estado: 'ANULADA', anulado: true, contenido: 0, anuladaEn: ahoraISO, anuladaPor: userEmail, historial: h, actualizado: ahoraISO }, { merge: true });
      });
      // 3b. REG de Ubicar: la asignación de esa ubicación baja lo que se contó ahí (nunca bajo 0)
      const bajadas = deUbicar ? U.bajarAsignacionesTx(tx, asigs, [{ lote: reg.lote, q: ent(reg.cantidad_contada) }], { ubicacion: reg.ubicacion, op: 'anul-' + folioReg }) : [];
      // 4. Regularización ANULADA + movimiento inverso inmutable (SAR_Mov)
      tx.set(regRef, { estado: 'ANULADA', anuladaEn: ahoraISO, anuladaPor: userEmail }, { merge: true });
      window.SAR_Mov.registrar(tx, { ...armarMovAnulacion(reg, rev, userEmail), ...(bajadas.length ? { ubicaciones: bajadas } : {}), ref: F.doc(F.collection(D, 'Historial_Movimientos'), 'anul-' + folioReg) }, { f: F, db: D });
      return { exc: ent(reg.cantidad_excedente), unidades3N: Array.isArray(reg.bultosUnidades) ? reg.bultosUnidades : [] };
    }).catch(e => { toast('No se pudo anular', (e && e.message) || String(e), 'warning'); return null; });
    if (!res) return;
    if (res.unidades3N && res.unidades3N.length && window.SAR_Bultos && window.SAR_Bultos.escribirBultosEnLotes) {
      try {
        await window.SAR_Bultos.escribirBultosEnLotes(F, D, res.unidades3N.map(fo => ({
          folio: fo, merge: true,
          data: { estado: 'ANULADA', anulado: true, contenido: 0, anuladaEn: ahoraISO, anuladaPor: userEmail, actualizado: ahoraISO }
        })), 400);
      } catch (e) { console.warn('[Regularización] no se pudieron anular unidades internas 3N:', e); }
    } else if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) {
      window.SAR_Bultos.invalidarCacheBultos();
    }
    toast('Regularización anulada', `${folioReg} anulada · se revirtieron únicamente ${res.exc} u. de excedente.`, 'success');
    try { await recargarDatos(); await sincronizarProductoYLote('lote'); pintarRecientes(); }
    catch (e) { console.warn('[Regularización] anulada, pero no se pudo refrescar la pantalla:', e); }
  }

  function pintarRecientes() {
    const cont = $('reg-lista-recientes');
    if (!cont) return;
    if (!recientesReg.length) {
      cont.innerHTML = '<p class="si-v">Aún no hay regularizaciones registradas.</p>';
      return;
    }
    const B = window.SAR_Bultos;
    const mapBul = new Map();
    bultosCache.forEach(b => mapBul.set(b.folio, b));

    cont.innerHTML = `<div class="fp-tw"><table class="si-tb">
      <thead><tr><th>Folio</th><th>Producto / Lote</th><th>Bodega</th><th>Contado / Ratif. / +Exc.</th><th>Caja e impresión</th><th>Estado</th><th>Acciones</th></tr></thead>
      <tbody>${recientesReg.slice(0, 20).map(r => {
        const anulada = r.estado === 'ANULADA';
        const padre = mapBul.get(r.bultoPadre);
        const ints = (Array.isArray(r.bultosInteriores) ? r.bultosInteriores : []).map(fo => mapBul.get(fo)).filter(Boolean);
        const resImp = (!anulada && padre && B && B.resumenImpresionCaja) ? B.resumenImpresionCaja(padre, ints) : null;
        return `<tr class="${anulada ? 'reg-row-anulada' : ''}">
          <td><b>${esc(r.folio)}</b><br><small>${esc((r.creadoEnISO || '').slice(0, 16).replace('T', ' '))}</small></td>
          <td><b>${esc(r.nombre)}</b><br><small>Lote ${esc(r.lote || 'S/L')}${r.vence ? ' · Vence ' + esc(r.vence) : ''}</small></td>
          <td>${esc(r.bodega || '—')}${r.modoBodega === 'reubicar' && r.bodegaOrigenReubicacion ? `<br><small>Reubicado desde ${esc(r.bodegaOrigenReubicacion)}</small>` : ''}</td>
          <td><b>${num(ent(r.cantidad_contada))} u.</b><br><small>Ratif: ${num(ent(r.cantidad_ratificada))} · Exc: +${num(ent(r.cantidad_excedente))}</small></td>
          <td>${r.bultoPadre ? `<b>${esc(r.bultoPadre)}</b>${resImp ? `<br><small>${esc(resImp.textoEstado)}</small>` : ''}` : `<b>${num((r.bultosInteriores || []).length)} unidad${(r.bultosInteriores || []).length === 1 ? '' : 'es'} suelta${(r.bultosInteriores || []).length === 1 ? '' : 's'}</b><br><small>Sin caja · etiquetas de unidad</small>`}</td>
          <td><span class="reg-est-chip ${anulada ? 'reg-est-chip--anul' : 'reg-est-chip--ok'}">${anulada ? 'Anulada' : 'Activa'}</span></td>
          <td>${anulada ? '—' : `<div class="bu-row-acts">
            <button type="button" class="btn btn-outline btn-sm" data-reg-imp="${esc(r.folio)}"><i class="ph ph-printer"></i> Etiquetas</button>
            <button type="button" class="btn btn-outline btn-sm reg-btn-anul" data-reg-anul="${esc(r.folio)}">Anular</button>
          </div>`}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;

    cont.querySelectorAll('[data-reg-imp]').forEach(b => {
      b.onclick = () => {
        const r = recientesReg.find(x => x.folio === b.dataset.regImp);
        if (r) abrirImpresionDeRegularizacion(r);
      };
    });
    cont.querySelectorAll('[data-reg-anul]').forEach(b => {
      b.onclick = async () => {
        b.disabled = true;
        try { await anularRegularizacion(b.dataset.regAnul); }
        catch (e) { toast('Error al anular', (e && e.message) || String(e), 'error'); b.disabled = false; }
      };
    });
  }

  async function refrescarTodo() {
    renderEstructuraInicial();
    await recargarDatos();
    await poblarSelectoresBase();
    actualizarPanelesEstadoYRectificacion();
    pintarRecientes();
    iniciado = true;
  }

  /** Cambia entre el tab «Nuevo Registro» y el tab «Regularización» dentro de la vista de Ingresos. */
  async function activarModo(modo) {
    const esReg = modo === 'regularizacion';
    const panelNuevo = document.getElementById('panel-ingreso-nuevo');
    const panelReg = document.getElementById('panel-ingreso-regularizacion');
    const tabNuevo = document.getElementById('tab-ingreso-registro');
    const tabReg = document.getElementById('tab-ingreso-regularizacion');
    const accExcel = document.getElementById('ing-header-excel-actions');

    if (panelNuevo) panelNuevo.hidden = esReg;
    if (panelReg) panelReg.hidden = !esReg;
    if (accExcel) accExcel.style.display = esReg ? 'none' : 'flex';

    /* v21.306 (4.337): con las pestañas segmentadas de Ingresos sin OC (.ing-tab) solo se marca la activa; si no, como antes */
    const marcar = (b, on) => { if (!b) return; if (b.classList.contains('ing-tab')) b.classList.toggle('on', on); else b.className = on ? 'btn btn-primary' : 'btn btn-outline'; b.setAttribute('aria-selected', String(on)); };
    marcar(tabNuevo, !esReg); marcar(tabReg, esReg);

    if (esReg) {
      renderEstructuraInicial();
      if (!iniciado) await refrescarTodo();
      else { recargarDatos().then(() => { actualizarPanelesEstadoYRectificacion(); pintarRecientes(); }).catch(() => {}); }
    }
  }

  const api = {
    activarModo,
    abrir: () => activarModo('regularizacion'),
    refrescar: refrescarTodo,
    // Funciones puras exportadas para verificación unitaria
    normalizarLote,
    canonLote,
    buscarLoteSimilar,
    sumarBultosActivosLote,
    calcularEstadoPendienteLote,
    calcularRatificacionYExcedente,
    loteExistenteCanonico,
    bultosActivosLote,
    calcularRectificaciones,
    puedeAnularRegularizacion,
    calcularReversionAnulacion,
    armarMovRegularizacion,
    armarMovAnulacion,
    buscarProductoPorLote,
    _pruebas: { limpiar: () => limpiarFormulario(), guardar: () => guardarRegularizacion(), anular: (f) => anularRegularizacion(f), recargar: () => recargarDatos(), estadoCaja: (e) => pintarEstadoCaja(e) }
  };

  window.SAR_Regularizacion = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
