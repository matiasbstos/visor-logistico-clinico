/* ==========================================================================
   REGISTRO ÚNICO DE MOVIMIENTO (PR feat/movimiento-unico, docs/DECISIONES.md 4.325)
   window.SAR_Mov = { registrar(tx, m), tipos, deltaDe(m), esConsumo(m), clase(m), … }

   - registrar(tx, m): escribe UN movimiento en Historial_Movimientos con `tx.set` (transacción o writeBatch: el movimiento
     queda en la MISMA confirmación que el cambio de stock). Si falta un campo obligatorio, lanza un error y no escribe nada.
     Obligatorios: type (del catálogo), efecto ('STOCK' | 'RESERVA' | 'INFO'), insumoId, insumoName, delta (con signo; 0 si INFO),
     quantity (|delta| o la cantidad informativa), bodegaOrigen y bodegaDestino (nombre real o bodega ficticia), user (correo de
     la sesión; si no viene se toma de la sesión) y date (siempre serverTimestamp, lo pone registrar).
     Compatibilidad: también escribe origin/dest (= bodegaOrigen/bodegaDestino) e item (= insumoName) para las vistas viejas.
     Id del documento: m.ref (referencia ya armada, p. ej. para revisar idempotencia con tx.get), m.id o automático.
   - Bodegas ficticias para entradas y salidas: PROVEEDOR, AJUSTE, MERMA, CONSUMO, PRESTAMO, LEVANTAMIENTO, SERVICIO:<nombre> y
     CENTRO:<nombre> (otro centro) y BANDEJA:<identificador> (bandeja de turno: su stock no está en Insumos). El libro por bodega cuenta solo las bodegas reales.
   - Traspaso: un solo movimiento con delta 0 (el total no cambia), deltaOrigen −q y deltaDestino +q.
   - Físico = stock (quantity) + reservado. Disponible = quantity. Adeudado = sobregiro. efecto RESERVA = pasa de disponible a
     reservado (o vuelve): cambia quantity pero no el físico.
   - Los movimientos antiguos no se tocan: deltaDe los deduce por tipo y lo que falte (bodega) se muestra con «—».
   - El historial no se borra nunca: una anulación es un movimiento inverso con `revierteA` = id del original.
   ========================================================================== */
(function (window) {
  'use strict';
  const num = (v) => Number(v) || 0;
  const EFECTOS = ['STOCK', 'RESERVA', 'INFO'];
  /* Decker: 45 = el tope de movOk en las reglas publicadas hoy. La regla del repo ya admite 60; se sube aquí al publicarla. */
  const MAX_CAMPOS = 45;

  /* Catálogo: signo (+1 entra, −1 sale, 'firmado' = el signo lo trae la cantidad, 'traspaso' = mueve entre bodegas sin cambiar
     el total, 0 = no mueve stock), clase (ingreso, consumo, traspaso, ajuste, merma, prestamo, info), efecto por defecto y nombre. */
  const T = (signo, clase, nombre, efecto) => ({ signo, clase, nombre, efecto: efecto || (signo === 0 ? 'INFO' : 'STOCK') });
  const tipos = {
    // Ingresos
    entrada: T(1, 'ingreso', 'Ingreso a bodega'),
    INGRESO_PROVEEDOR: T(1, 'ingreso', 'Ingreso de proveedor'),
    INGRESO_OC: T(1, 'ingreso', 'Ingreso por orden de compra'),
    INGRESO_INVENTARIO: T(1, 'ingreso', 'Ingreso a inventario'),
    'carga masiva': T(1, 'ingreso', 'Carga masiva'),
    INGRESO_LEVANTAMIENTO: T(1, 'ingreso', 'Ingreso por levantamiento (LEV)'),
    INGRESO_DONACION: T(1, 'ingreso', 'Ingreso por donación'),   /* 4.337: Ingresos sin OC */
    CORRECCION_INGRESO: T('firmado', 'ingreso', 'Corrección de un ingreso'),
    ANULACION_RECEPCION: T(-1, 'ingreso', 'Recepción anulada (stock retirado)'),
    // Traspasos
    traspaso: T('traspaso', 'traspaso', 'Traspaso entre bodegas'),
    TRASPASO: T('traspaso', 'traspaso', 'Traspaso entre bodegas'),
    TRANSITORIA_REPOSICION: T('traspaso', 'traspaso', 'Reposición a bodega transitoria'),
    CIERRE_BODEGA: T('traspaso', 'traspaso', 'Cierre de bodega (traslado)'),
    UNIFICACION_STOCK: T('traspaso', 'traspaso', 'Unificación de stock'),
    // Consumo (salidas a servicios, centros y bandejas)
    ENTREGA_ACTA: T(-1, 'consumo', 'Salida por acta de entrega'),
    ANULACION_ACTA: T(1, 'consumo', 'Acta anulada (stock devuelto)'),
    EDICION_ACTA: T('firmado', 'consumo', 'Acta modificada'),
    SALIDA_SOLICITUD: T(-1, 'consumo', 'Salida por solicitud de insumos'),
    CONSUMO_UBICACION: T(-1, 'consumo', 'Consumo en el punto de uso (conteo de ubicación)'),   /* 4.346 */
    DESPACHO_BANDEJA: T(-1, 'consumo', 'Despacho a bandeja de turno'),
    RETORNO_BANDEJA: T(1, 'consumo', 'Retorno de bandeja'),
    ANULACION_BANDEJA: T(1, 'consumo', 'Bandeja anulada (stock devuelto)'),
    DEVOLUCION_ANULACION_BANDEJA: T(1, 'consumo', 'Devolución de bandeja anulada'),
    DEVOLUCION_EDICION_BANDEJA: T(1, 'consumo', 'Devolución por edición de bandeja'),
    salida: T(-1, 'consumo', 'Salida'),
    // Reservas de actas por confirmar (cambian el disponible, no el físico)
    RESERVA_ACTA: T(-1, 'consumo', 'Reservado para acta por confirmar', 'RESERVA'),
    LIBERA_RESERVA: T(1, 'consumo', 'Reserva liberada', 'RESERVA'),
    // Ajustes
    ajuste: T('firmado', 'ajuste', 'Ajuste de inventario'),
    AJUSTE_CRITICO: T('firmado', 'ajuste', 'Ajuste crítico'),
    auditoria_modificacion_inventario: T('firmado', 'ajuste', 'Modificación de inventario'),
    AJUSTE_BIDIRECCIONAL_SHEETS: T('firmado', 'ajuste', 'Ajuste desde planilla'),
    CAMBIO_CONTROLADO: T('firmado', 'ajuste', 'Cambio con código de seguimiento'),
    toma_inventario: T('firmado', 'ajuste', 'Toma de inventario'),
    eliminacion_inventario: T(-1, 'ajuste', 'Eliminación de inventario'),
    REINICIO_TOTAL: T(-1, 'ajuste', 'Reinicio total (stock dado de baja)'),
    CUADRE_SOBREGIRO: T(-1, 'ajuste', 'Cuadre de adeudado (sobregiro)'),
    REVERSA_CUADRE: T(1, 'ajuste', 'Vuelve a adeudado (recepción anulada)'),
    REGULARIZA_SOBREGIRO: T(0, 'ajuste', 'Adeudado regularizado (sin cambio de stock)'),
    REGULARIZACION: T(1, 'ajuste', 'Regularización de stock y etiquetado'),   /* 4.328: delta = excedente; lo ratificado no cambia el total */
    ANULACION_REGULARIZACION: T(-1, 'ajuste', 'Anulación de regularización'),
    // Mermas
    merma_despacho: T(-1, 'merma', 'Merma'),
    merma_inventario: T(-1, 'merma', 'Merma de inventario'),
    TRANSITORIA_FALTANTE: T(-1, 'merma', 'Faltante de bodega transitoria'),
    DESCARTE_VENCIDO: T(-1, 'merma', 'Descarte de vencidos'),   /* 4.346: también al contar una ubicación con motivo «Vencido» */
    // Préstamos con otros centros
    DEVOLUCION_PRESTAMO: T(-1, 'prestamo', 'Devolución de préstamo a otro centro'),
    /* 4.338: lo que el SAR presta (acta con motivo PRESTAMO): sale a CENTRO:<centro> y queda pendiente de devolución
       (Contadores/prestamo-otorgado-*); vuelve con RETORNO_PRESTAMO. No es consumo. */
    PRESTAMO_OTORGADO: T(-1, 'prestamo', 'Préstamo a otro centro (por devolver)'),
    INGRESO_PRESTAMO: T(1, 'prestamo', 'Préstamo recibido de otro centro'),   /* 4.337: Ingresos sin OC; queda pendiente de devolver (Contadores/prestamo-ing-…) */
    RETORNO_PRESTAMO: T(1, 'prestamo', 'Devolución de un préstamo otorgado'),
    ANULACION_PRESTAMO: T(1, 'prestamo', 'Acta de préstamo anulada (stock devuelto)'),
    // Informativos (no mueven stock)
    REASIGNA_LOTE: T(0, 'info', 'Lote reasignado (sin cambio de stock)'),
    APERTURA_CAJA: T(0, 'info', 'Caja abierta'),
    ETIQUETA_UNI: T(0, 'info', 'Unidades etiquetadas (UNI)'),
    ASIGNACION_BODEGA: T(0, 'info', 'Bodega asignada'),
    UBICACION: T(0, 'info', 'Ubicado en mueble o estante (sin cambio de stock)'),   /* 4.344: Ubicar dentro de la misma bodega */
    RENOMBRE_BODEGA: T(0, 'info', 'Bodega renombrada'),
    EDITA_FICHA: T(0, 'info', 'Ficha del producto corregida (sin cambio de stock)'),   /* 4.357: nombre / u. por caja desde el editor de etiquetas */
    ACTA_PRUEBA: T(0, 'info', 'Acta de prueba (sin efecto en stock)'),
    EDICION_PLANTILLA_BANDEJA: T(0, 'info', 'Plantilla de bandeja editada')
  };

  /* Bodegas ficticias (entradas y salidas del sistema). SERVICIO: y CENTRO: llevan el nombre después de los dos puntos. */
  const FICTICIAS = ['PROVEEDOR', 'AJUSTE', 'MERMA', 'CONSUMO', 'PRESTAMO', 'LEVANTAMIENTO'];
  const PREFIJOS = ['SERVICIO:', 'CENTRO:', 'BANDEJA:'];
  const limpio = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  function esFicticia(b) { const t = limpio(b); return FICTICIAS.includes(t) || PREFIJOS.some(p => t.startsWith(p)); }
  const servicio = (n) => 'SERVICIO:' + (limpio(n).slice(0, 180) || 'SIN SERVICIO');
  const centro = (n) => 'CENTRO:' + (limpio(n).slice(0, 180) || 'SIN CENTRO');
  const bandeja = (n) => 'BANDEJA:' + (limpio(n).slice(0, 180) || 'SIN IDENTIFICADOR');
  /** Origen y destino de un movimiento de una sola bodega real: si suma, viene de la ficticia; si resta, va a la ficticia. */
  function extremos(delta, real, ficticia) {
    const r = limpio(real) || 'Bodega Central';
    return num(delta) < 0 ? { bodegaOrigen: r, bodegaDestino: ficticia } : { bodegaOrigen: ficticia, bodegaDestino: r };
  }

  const FIRMADOS_ANTIGUOS = ['AJUSTE_CRITICO', 'ajuste', 'auditoria_modificacion_inventario'];
  /** Efecto del movimiento sobre el stock total del producto. Con `delta` se usa ese; si no (movimientos antiguos), por tipo. */
  function deltaDe(m) {
    m = m || {};
    if (m.delta != null && m.delta !== '' && isFinite(Number(m.delta))) return Number(m.delta);
    const q = num(m.quantity), t = m.type, c = Object.prototype.hasOwnProperty.call(tipos, t) ? tipos[t] : null;
    if (['MERMA_DESPACHO', 'ARQUEO_PARCIAL'].includes(m.tipoAccion)) return 0;   /* solo mueven la bandeja de turno, no el stock de bodega */
    if (t === 'ENTREGA_ACTA') return -Math.max(0, Math.abs(q) - num(m.sinRespaldo));   /* lo entregado sin stock baja después (CUADRE_SOBREGIRO) */
    if (t === 'ANULACION_ACTA') return m.devueltoStock != null ? num(m.devueltoStock) : Math.abs(q);
    if (t === 'CAMBIO_CONTROLADO') return m.origen === 'EDITAR_INSUMO' ? q : 0;
    if (t === 'RESERVA_ACTA' || t === 'LIBERA_RESERVA') return 0;   /* antiguos sin delta: no se sabe si tocaron quantity */
    if (t === 'toma_inventario') return Math.abs(q);   /* la toma antigua sumaba lo contado */
    if (!c) return 0;
    if (c.signo === 1) return Math.abs(q);
    if (c.signo === -1) return -Math.abs(q);
    /* firmados sin delta: solo los ajustes antiguos traen la cantidad con signo; en los demás (EDICION_ACTA de oxígeno = n.º de
       balones, CORRECCION_INGRESO, planilla) la cantidad no es el efecto, así que no mueven el libro */
    if (c.signo === 'firmado') return FIRMADOS_ANTIGUOS.includes(t) ? q : 0;
    return 0;   /* traspaso e informativos */
  }

  /** Consumo según Raj: ENTREGA_ACTA, SALIDA_SOLICITUD y DESPACHO_BANDEJA suman; restan RETORNO_BANDEJA, ANULACION_ACTA, la anulación y
   *  la edición de bandeja (DEVOLUCION_ANULACION_BANDEJA, DEVOLUCION_EDICION_BANDEJA) y la `entrada` que vuelve de una BANDEJA: (recepción
   *  física). EDICION_ACTA cuenta −delta (más entregado = baja el stock). Mermas y préstamos van aparte (4.338: PRESTAMO_OTORGADO,
   *  RETORNO_PRESTAMO y ANULACION_PRESTAMO no son consumo; tampoco un movimiento de acta marcado motivoActa 'PRESTAMO').
   *  esConsumo dice si el movimiento entra en la cuenta; consumoDe da las unidades con signo. */
  const CONSUMO_MAS = ['ENTREGA_ACTA', 'SALIDA_SOLICITUD', 'DESPACHO_BANDEJA', 'CONSUMO_UBICACION'], CONSUMO_MENOS = ['RETORNO_BANDEJA', 'ANULACION_ACTA', 'DEVOLUCION_ANULACION_BANDEJA', 'DEVOLUCION_EDICION_BANDEJA'];
  const deBandeja = (m) => m && m.type === 'entrada' && String(m.bodegaOrigen || m.origin || '').startsWith('BANDEJA:');
  function esConsumo(m) {
    const t = m && m.type; if (['MERMA_DESPACHO', 'ARQUEO_PARCIAL'].includes(m && m.tipoAccion)) return false;
    if (m && m.motivoActa === 'PRESTAMO') return false;   /* 4.338: edición/anulación de un acta de préstamo */
    return CONSUMO_MAS.includes(t) || CONSUMO_MENOS.includes(t) || t === 'EDICION_ACTA' || deBandeja(m);
  }
  function consumoDe(m) {
    if (!esConsumo(m)) return 0;
    if (m.type === 'EDICION_ACTA') return m.delta != null && isFinite(Number(m.delta)) ? -Number(m.delta) : 0;
    const q = Math.abs(num(m.quantity));
    return CONSUMO_MAS.includes(m.type) ? q : -q;
  }
  /** 4.417 · ¿Para quién salió? 'SAR' = lo usó el SAR (solicitudes, bandejas, punto de uso, o un acta a nombre del SAR); 'CORPO' = bodega de la
   *  Corporación; 'CENTRO' = otro centro. Un acta de entrega es para otro centro. La proyección de compra cuenta solo 'SAR'. */
  const DE_ACTA = ['ENTREGA_ACTA', 'ANULACION_ACTA', 'EDICION_ACTA'], sinPrefijo = (v) => String(v == null ? '' : v).replace(/^CENTRO:/, '').trim();
  function centroDe(m) {
    const con = [m.bodegaDestino, m.bodegaOrigen, m.dest, m.destination].find(v => String(v || '').startsWith('CENTRO:'));
    return sinPrefijo(con || m.centro || (m.type === 'ENTREGA_ACTA' ? m.dest || m.destination || m.bodegaDestino : ''));
  }
  function paraQuien(m) {
    if (!m || !DE_ACTA.includes(m.type)) return 'SAR';
    const c = centroDe(m); return /^sar\b/i.test(c) ? 'SAR' : /^bodega (?:central )?corpo/i.test(c) ? 'CORPO' : 'CENTRO';
  }
  const consumoSar = (m) => paraQuien(m) === 'SAR' ? consumoDe(m) : 0;
  /** Clase del movimiento (ingreso, consumo, traspaso, ajuste, merma, prestamo, info); 'otro' si el tipo no está en el catálogo. */
  function clase(m) { const t = m && m.type; return Object.prototype.hasOwnProperty.call(tipos, t) ? tipos[t].clase : 'otro'; }
  function nombre(m) { const t = m && m.type; return Object.prototype.hasOwnProperty.call(tipos, t) ? tipos[t].nombre : String(t || 'Movimiento'); }

  /** Libro por bodega: [{bodega, delta}] de las bodegas REALES que toca el movimiento. Si el movimiento es antiguo y no dice la
   *  bodega, la bodega sale como '—'. Un traspaso cuenta −q en el origen y +q en el destino. */
  function porBodega(m) {
    m = m || {};
    const o = limpio(m.bodegaOrigen), d = limpio(m.bodegaDestino), out = [];
    if (m.deltaOrigen != null || m.deltaDestino != null) {
      if (num(m.deltaOrigen) && o && !esFicticia(o)) out.push({ bodega: o, delta: num(m.deltaOrigen) });
      if (num(m.deltaDestino) && d && !esFicticia(d)) out.push({ bodega: d, delta: num(m.deltaDestino) });
      return out;
    }
    const dl = deltaDe(m); if (!dl) return out;
    let b = '';
    if (o || d) b = dl > 0 ? (d && !esFicticia(d) ? d : (o && !esFicticia(o) ? o : '')) : (o && !esFicticia(o) ? o : (d && !esFicticia(d) ? d : ''));
    out.push({ bodega: b || '—', delta: dl });
    return out;
  }

  /** Para escritores que solo tienen el nombre (bandejas): ficha de Insumos por nombre, la de la Bodega Central (o la de más stock).
   *  Primero la lista en memoria; si no está, una consulta por nombre. Se llama ANTES de la transacción. → Map(nombre → {id, bodega}) */
  async function fichasPorNombre(nombres) {
    const out = new Map(), F = window.firebaseFirestore, D = window.firebaseDb, cache = window.insumosDataCache || [];
    const mejor = (l) => l.filter(x => x && x.status !== 'CUARENTENA').sort((a, b) => (/central/i.test(String(b.location || '')) - /central/i.test(String(a.location || ''))) || (num(b.quantity) - num(a.quantity)))[0];
    for (const n of [...new Set((nombres || []).map(limpio).filter(Boolean))]) {
      let x = mejor(cache.filter(i => limpio(i.name).toUpperCase() === n.toUpperCase()));
      if (!x && F && D && F.getDocs) { try { const s = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('name', '==', n), F.limit(10))); const l = []; s.forEach(d => l.push({ id: d.id, ...d.data() })); x = mejor(l); } catch (e) { /* sin conexión: queda sin ficha */ } }
      if (x) out.set(n, { id: x.id, bodega: limpio(x.location || x.bodegaNombre) || 'Bodega Central', codigoSAR: x.codigoSAR || '' });
    }
    return out;
  }

  const sesion = () => { const a = window.firebaseAuth || window.auth; return (a && a.currentUser && a.currentUser.email) || ''; };
  function error(msg, m) { const e = new Error('Movimiento incompleto: ' + msg + (m && m.type ? ' (' + m.type + ')' : '')); e.code = 'sar/movimiento-incompleto'; return e; }
  const txt = (v) => typeof v === 'string' && v.trim() !== '';

  /** Revisa el movimiento y devuelve el documento a escribir (sin `ref`/`id`, sin undefined). Lanza si falta algo. Puro, salvo la sesión. */
  function armar(m) {
    if (!m || typeof m !== 'object') throw error('sin datos');
    const c = Object.prototype.hasOwnProperty.call(tipos, m.type) ? tipos[m.type] : null;
    if (!c) throw error('tipo «' + String(m.type) + '» fuera del catálogo', m);
    if (!EFECTOS.includes(m.efecto)) throw error('efecto debe ser STOCK, RESERVA o INFO', m);
    if (c.efecto !== m.efecto) throw error('efecto ' + m.efecto + ' no corresponde al tipo (es ' + c.efecto + ')', m);
    if (!txt(m.insumoId)) throw error('falta insumoId', m);
    if (!txt(m.insumoName)) throw error('falta insumoName', m);
    if (typeof m.delta !== 'number' || !isFinite(m.delta)) throw error('delta debe ser un número', m);
    if (m.efecto === 'INFO' && m.delta !== 0) throw error('un movimiento INFO tiene delta 0', m);
    if (c.signo === 1 && m.delta < 0) throw error('este tipo solo suma (delta ' + m.delta + ')', m);
    if (c.signo === -1 && m.delta > 0) throw error('este tipo solo resta (delta ' + m.delta + ')', m);
    if (c.signo === 'traspaso' && m.delta !== 0) throw error('un traspaso tiene delta 0 (usa deltaOrigen y deltaDestino)', m);
    if (typeof m.quantity !== 'number' || !isFinite(m.quantity) || m.quantity < 0) throw error('quantity debe ser un número ≥ 0', m);
    if (!txt(m.bodegaOrigen)) throw error('falta bodegaOrigen', m);
    if (!txt(m.bodegaDestino)) throw error('falta bodegaDestino', m);
    if (m.deltaOrigen != null || m.deltaDestino != null) {
      if (typeof m.deltaOrigen !== 'number' || typeof m.deltaDestino !== 'number' || !isFinite(m.deltaOrigen) || !isFinite(m.deltaDestino)) throw error('deltaOrigen y deltaDestino deben ser números', m);
      if (Math.abs(m.deltaOrigen + m.deltaDestino - m.delta) > 1e-9) throw error('deltaOrigen + deltaDestino debe ser igual a delta', m);
    }
    if (m.lotes != null && (!Array.isArray(m.lotes) || m.lotes.length > 200)) throw error('lotes debe ser una lista de hasta 200', m);
    if (m.bultos != null && (!Array.isArray(m.bultos) || m.bultos.length > 50)) throw error('bultos debe ser una lista de hasta 50', m);
    const user = txt(m.user) ? m.user : sesion();
    if (!txt(user)) throw error('falta user (sin sesión)', m);
    const d = {};
    Object.keys(m).forEach(k => { if (k !== 'ref' && k !== 'id' && m[k] !== undefined) d[k] = m[k]; });
    d.bodegaOrigen = limpio(m.bodegaOrigen); d.bodegaDestino = limpio(m.bodegaDestino);
    d.origin = d.bodegaOrigen; d.dest = d.bodegaDestino;
    if (!txt(d.item)) d.item = m.insumoName;
    if (d.batch != null && typeof d.batch !== 'string') d.batch = String(d.batch);
    if (d.motivo != null) d.motivo = String(d.motivo).slice(0, 1000);   /* la regla acepta hasta 1000 (Decker, B.A.) */
    if (Array.isArray(d.bultos)) {
      const bs = [...new Set(d.bultos.map(x => limpio(x && typeof x === 'object' ? (x.folio || x.codigo || '') : x)).filter(Boolean))].slice(0, 50);
      if (bs.length) d.bultos = bs; else delete d.bultos;
    }
    ['ubicacionOrigen', 'ubicacionDestino', 'oc'].forEach(k => {
      if (d[k] != null) { const v = limpio(d[k]); if (v) d[k] = v; else delete d[k]; }
    });
    d.user = user;
    if (Object.keys(d).length + 1 > MAX_CAMPOS) throw error('más de ' + MAX_CAMPOS + ' campos', m);
    return d;
  }

  /** Escribe el movimiento con tx.set (transacción o writeBatch). Devuelve la referencia. Si falta algo, lanza sin escribir.
   *  ctx = {f, db} opcional: las funciones de Firestore que use el módulo que llama (si no, las globales). */
  function registrar(tx, m, ctx) {
    if (!tx || typeof tx.set !== 'function') throw error('falta la transacción', m);
    const d = armar(m), F = (ctx && ctx.f) || window.firebaseFirestore, D = (ctx && ctx.db) || window.firebaseDb;
    if (!F || !D) throw new Error('Firestore no está listo.');
    const ref = m.ref || (txt(m.id) ? F.doc(D, 'Historial_Movimientos', m.id) : F.doc(F.collection(D, 'Historial_Movimientos')));
    d.date = F.serverTimestamp();
    tx.set(ref, d);
    return ref;
  }

  const api = { registrar, armar, tipos, deltaDe, esConsumo, consumoDe, paraQuien, centroDe, consumoSar, clase, nombre, porBodega, extremos, esFicticia, servicio, centro, bandeja, fichasPorNombre, FICTICIAS, PREFIJOS, EFECTOS, MAX_CAMPOS };
  window.SAR_Mov = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
