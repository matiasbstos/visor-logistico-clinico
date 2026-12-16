/* ==========================================================================
   KARDEX TRAZABLE POR PRODUCTO, BODEGA Y LOTE (WMS Bloque 3, v21.335)
   window.SAR_Kardex

   Responsabilidades:
   - Normalizar movimientos de Historial_Movimientos (antiguos y nuevos) con fecha/hora exacta,
     tipo normalizado, Bodega/Ubicación Origen -> Destino, lotes/vencimiento, bultos (BUL/UNI),
     referencia/OC, usuario y efecto en Contable vs Disponible.
   - Calcular saldo corrido exacto según filtros activos:
       * Vista global ("Todas las bodegas"): traspaso interno entre bodegas reales tiene neto 0.
       * Filtro por bodega específica: aplica deltaOrigen (-) o deltaDestino (+).
       * Filtro por lote específico: toma exclusivamente la cantidad de ese lote en lotes[].
   - Recolectar trazabilidad unificada post-fusión (ADOPTAR_EN_BODEGA + FUSIONAR_MISMA_BODEGA)
     mediante consultas `in` fragmentadas en bloques de 10 y deduplicadas por ID de documento.
   ========================================================================== */
(function (window) {
  'use strict';

  const TZ = 'America/Santiago';
  const CHUNK_IN = 10;
  const FICTICIAS = ['PROVEEDOR', 'AJUSTE', 'MERMA', 'CONSUMO', 'PRESTAMO', 'LEVANTAMIENTO'];
  const PREFIJOS = ['SERVICIO:', 'CENTRO:', 'BANDEJA:'];

  const limpio = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
  const normTxt = (s) => limpio(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const canonLote = (v) => {
    const t = normTxt(v).replace(/[^A-Z0-9._/-]/g, '');
    if (!t || t === 'S/L' || t === 'SL' || t === 'SINLOTE' || t === 'N/A' || t === 'NA') return 'S/L';
    return t;
  };
  const esFicticia = (b) => {
    const t = limpio(b);
    return !t || FICTICIAS.includes(t) || PREFIJOS.some(p => t.startsWith(p));
  };

  const FICTICIA_BONITA = {
    PROVEEDOR: 'Proveedor',
    AJUSTE: 'Ajuste',
    MERMA: 'Merma',
    CONSUMO: 'Consumo',
    PRESTAMO: 'Préstamo',
    LEVANTAMIENTO: 'Levantamiento'
  };
  function formatearBodega(b) {
    const t = limpio(b);
    if (!t) return '—';
    if (FICTICIA_BONITA[t]) return FICTICIA_BONITA[t];
    if (t.startsWith('SERVICIO:')) return 'Servicio: ' + (limpio(t.slice(9)) || 'Sin servicio');
    if (t.startsWith('CENTRO:')) return 'Centro: ' + (limpio(t.slice(7)) || 'Sin centro');
    if (t.startsWith('BANDEJA:')) return 'Bandeja: ' + (limpio(t.slice(8)) || 'Sin identificar');
    return t;
  }

  /* Catálogo de clasificación (limpio, sin emojis) */
  const CATEGORIAS = {
    INGRESO: 'Ingreso',
    REGULARIZACION: 'Regularización',
    TRASPASO: 'Traspaso',
    DESPACHO: 'Entrega / Despacho',
    AJUSTE: 'Ajuste',
    MERMA: 'Merma',
    REUBICACION: 'Reubicación / Info'
  };

  const TIPO_ESPECIAL = {
    entrada: ['Ingreso a bodega', 'INGRESO', 'green-badge'],
    INGRESO_PROVEEDOR: ['Ingreso proveedor', 'INGRESO', 'green-badge'],
    INGRESO_OC: ['Ingreso por OC', 'INGRESO', 'green-badge'],
    INGRESO_INVENTARIO: ['Ingreso inventario', 'INGRESO', 'green-badge'],
    INGRESO_LEVANTAMIENTO: ['Ingreso LEV', 'INGRESO', 'green-badge'],
    INGRESO_DONACION: ['Ingreso donación', 'INGRESO', 'green-badge'],
    INGRESO_PRESTAMO: ['Préstamo recibido', 'INGRESO', 'green-badge'],
    RETORNO_PRESTAMO: ['Retorno de préstamo', 'INGRESO', 'green-badge'],
    ANULACION_PRESTAMO: ['Anulación préstamo', 'INGRESO', 'green-badge'],
    CORRECCION_INGRESO: ['Corrección ingreso', 'INGRESO', 'yellow-badge'],
    CARGA_MASIVA_EXCEL: ['Carga masiva', 'INGRESO', 'yellow-badge'],
    'carga masiva': ['Carga masiva', 'INGRESO', 'yellow-badge'],

    REGULARIZACION: ['Regularización', 'REGULARIZACION', 'yellow-badge'],
    REGULARIZACION_INGRESO: ['Regularización ingreso', 'REGULARIZACION', 'yellow-badge'],
    CUADRE_SOBREGIRO: ['Cuadre sobregiro', 'REGULARIZACION', 'yellow-badge'],
    REGULARIZA_SOBREGIRO: ['Regulariza sobregiro', 'REGULARIZACION', 'yellow-badge'],
    ANULACION_REGULARIZACION: ['Anula regularización', 'REGULARIZACION', 'yellow-badge'],

    traspaso: ['Traspaso', 'TRASPASO', 'blue-badge'],
    TRASPASO: ['Traspaso', 'TRASPASO', 'blue-badge'],
    TRASPASO_INTERNO: ['Traspaso interno', 'TRASPASO', 'blue-badge'],
    TRANSITORIA_REPOSICION: ['Reposición transitoria', 'TRASPASO', 'blue-badge'],
    CIERRE_BODEGA: ['Cierre bodega', 'TRASPASO', 'blue-badge'],

    salida: ['Salida', 'DESPACHO', 'purple-badge'],
    SALIDA_SOLICITUD: ['Entrega solicitud', 'DESPACHO', 'purple-badge'],
    ENTREGA_ACTA: ['Entrega por acta', 'DESPACHO', 'purple-badge'],
    DESPACHO_BANDEJA: ['Despacho bandeja', 'DESPACHO', 'purple-badge'],
    CONSUMO_UBICACION: ['Consumo ubicación', 'DESPACHO', 'purple-badge'],
    PRESTAMO_OTORGADO: ['Préstamo otorgado', 'DESPACHO', 'purple-badge'],
    DEVOLUCION_PRESTAMO: ['Devolución préstamo', 'DESPACHO', 'purple-badge'],
    RETORNO_BANDEJA: ['Retorno bandeja', 'DESPACHO', 'green-badge'],
    ANULACION_ACTA: ['Anulación acta', 'DESPACHO', 'green-badge'],
    EDICION_ACTA: ['Edición acta', 'DESPACHO', 'yellow-badge'],
    ANULACION_BANDEJA: ['Anulación bandeja', 'DESPACHO', 'green-badge'],
    DEVOLUCION_ANULACION_BANDEJA: ['Devolución bandeja', 'DESPACHO', 'green-badge'],
    DEVOLUCION_EDICION_BANDEJA: ['Devolución edición bandeja', 'DESPACHO', 'green-badge'],

    merma_despacho: ['Merma despacho', 'MERMA', 'purple-badge'],
    merma_inventario: ['Merma inventario', 'MERMA', 'purple-badge'],
    MERMA_INVENTARIO: ['Merma inventario', 'MERMA', 'purple-badge'],
    TRANSITORIA_FALTANTE: ['Faltante transitoria', 'MERMA', 'purple-badge'],
    DESCARTE_VENCIDO: ['Descarte vencido', 'MERMA', 'purple-badge'],

    ajuste: ['Ajuste', 'AJUSTE', 'yellow-badge'],
    AJUSTE_CRITICO: ['Ajuste crítico', 'AJUSTE', 'yellow-badge'],
    AJUSTE_INVENTARIO: ['Ajuste inventario', 'AJUSTE', 'yellow-badge'],
    auditoria_modificacion_inventario: ['Modificación inventario', 'AJUSTE', 'yellow-badge'],
    AJUSTE_BIDIRECCIONAL_SHEETS: ['Ajuste planilla', 'AJUSTE', 'yellow-badge'],
    CAMBIO_CONTROLADO: ['Cambio controlado', 'AJUSTE', 'yellow-badge'],
    toma_inventario: ['Toma inventario', 'AJUSTE', 'yellow-badge'],
    eliminacion_inventario: ['Eliminación inventario', 'AJUSTE', 'yellow-badge'],
    REINICIO_TOTAL: ['Reinicio total', 'AJUSTE', 'yellow-badge'],
    REVERSA_CUADRE: ['Reversa cuadre', 'AJUSTE', 'yellow-badge'],
    ANULACION_RECEPCION: ['Anulación recepción', 'AJUSTE', 'yellow-badge'],
    ANULACION_INGRESO_SIN_OC: ['Anulación ingreso sin OC', 'AJUSTE', 'yellow-badge'],
    UNIFICACION_STOCK: ['Unificación producto', 'AJUSTE', 'blue-badge'],

    UBICACION: ['Reubicación', 'REUBICACION', 'blue-badge'],
    REASIGNA_LOTE: ['Reasigna lote', 'REUBICACION', 'blue-badge'],
    RESERVA_ACTA: ['Reserva acta', 'REUBICACION', 'yellow-badge'],
    LIBERA_RESERVA: ['Libera reserva', 'REUBICACION', 'green-badge'],
    EDITA_FICHA: ['Edición ficha', 'REUBICACION', 'blue-badge'],
    APERTURA_CAJA: ['Apertura bulto', 'REUBICACION', 'blue-badge'],
    ETIQUETA_UNI: ['Etiqueta UNI', 'REUBICACION', 'blue-badge'],
    ASIGNACION_BODEGA: ['Asignación bodega', 'REUBICACION', 'blue-badge'],
    RENOMBRE_BODEGA: ['Renombre bodega', 'REUBICACION', 'blue-badge'],
    ACTA_PRUEBA: ['Acta prueba', 'REUBICACION', 'blue-badge'],
    EDICION_PLANTILLA_BANDEJA: ['Edición bandeja', 'REUBICACION', 'blue-badge']
  };

  function clasificarTipo(rawType, mov) {
    const t = limpio(rawType);
    const key = Object.prototype.hasOwnProperty.call(TIPO_ESPECIAL, t) ? t
      : (Object.prototype.hasOwnProperty.call(TIPO_ESPECIAL, t.toUpperCase()) ? t.toUpperCase()
        : (Object.prototype.hasOwnProperty.call(TIPO_ESPECIAL, t.toLowerCase()) ? t.toLowerCase() : ''));
    if (key) {
      const [etiqueta, categoria, clase] = TIPO_ESPECIAL[key];
      return { clave: t || key, etiqueta, categoria, clase };
    }
    const u = t.toUpperCase();
    if (/MERMA|VENCID|BAJA/.test(u)) return { clave: t, etiqueta: t || 'Merma', categoria: 'MERMA', clase: 'purple-badge' };
    if (/TRASP|TRANSF|CIERRE_BODEGA/.test(u)) return { clave: t, etiqueta: t || 'Traspaso', categoria: 'TRASPASO', clase: 'blue-badge' };
    if (/REGULARIZ/.test(u)) return { clave: t, etiqueta: t || 'Regularización', categoria: 'REGULARIZACION', clase: 'yellow-badge' };
    if (/INGRESO|ENTRADA|RETORNO_PRESTAMO/.test(u)) return { clave: t, etiqueta: t || 'Ingreso', categoria: 'INGRESO', clase: 'green-badge' };
    if (/SALIDA|ENTREGA|DESPACHO|CONSUMO/.test(u)) return { clave: t, etiqueta: t || 'Despacho', categoria: 'DESPACHO', clase: 'purple-badge' };
    if (/UBICA|REASIGNA|RESERVA/.test(u)) return { clave: t, etiqueta: t || 'Reubicación', categoria: 'REUBICACION', clase: 'blue-badge' };
    if (/AJUST|TOMA|REVERSION|ANULA/.test(u)) return { clave: t, etiqueta: t || 'Ajuste', categoria: 'AJUSTE', clase: 'yellow-badge' };
    if (mov && mov.delta != null && Number(mov.delta) > 0) return { clave: t, etiqueta: t || 'Ingreso', categoria: 'INGRESO', clase: 'green-badge' };
    if (mov && mov.delta != null && Number(mov.delta) < 0) return { clave: t, etiqueta: t || 'Salida', categoria: 'DESPACHO', clase: 'purple-badge' };
    return { clave: t || 'MOVIMIENTO', etiqueta: t || 'Movimiento', categoria: 'AJUSTE', clase: 'blue-badge' };
  }

  function parseFecha(raw) {
    if (!raw) return null;
    if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
    if (typeof raw === 'object') {
      if (typeof raw.toDate === 'function') { const d = raw.toDate(); return Number.isNaN(d.getTime()) ? null : d; }
      if (raw.seconds != null) { const d = new Date(Number(raw.seconds) * 1000); return Number.isNaN(d.getTime()) ? null : d; }
    }
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function extraerBultos(m) {
    if (!m || typeof m !== 'object') return [];
    const out = [], add = (v) => {
      if (!v) return;
      if (Array.isArray(v)) { v.forEach(add); return; }
      if (typeof v === 'object') { add(v.folio || v.codigo || v.id); return; }
      const s = limpio(v);
      if (s && !out.includes(s)) out.push(s);
    };
    add(m.bultos);
    add(m.cajas);
    add(m.caja);
    add(m.bulto);
    add(m.bultoFolio);
    return out;
  }

  function extraerLotes(m) {
    m = m || {};
    const out = [];
    if (Array.isArray(m.lotes) && m.lotes.length > 0) {
      m.lotes.forEach(x => {
        if (!x || typeof x !== 'object') return;
        const lote = canonLote(x.lote || x.batch || m.batch || m.lote || '');
        const vence = limpio(x.vence || x.expirationDate || m.expirationDate || '');
        const q = Math.abs(num(x.q ?? x.used ?? x.quantity ?? x.cantidad ?? 0));
        out.push({ lote, vence, q });
      });
    }
    if (!out.length) {
      const lote = canonLote(m.loteDespues || m.batch || m.lote || '');
      const vence = limpio(m.venceDespues || m.expirationDate || m.vence || '');
      const q = Math.abs(num(m.quantity ?? m.cantidad ?? m.unidadesConfirmadas ?? m.delta ?? 0));
      out.push({ lote, vence, q });
    }
    return out;
  }

  function cantidadParaLote(m, loteFiltro) {
    if (!loteFiltro) return null;
    const obj = canonLote(loteFiltro);
    m = m || {};
    if (Array.isArray(m.lotes) && m.lotes.length > 0) {
      let sum = 0, hay = false;
      m.lotes.forEach(x => {
        if (!x || typeof x !== 'object') return;
        const l = canonLote(x.lote || x.batch || '');
        if (l === obj) {
          hay = true;
          sum += Math.abs(num(x.q ?? x.used ?? x.quantity ?? x.cantidad ?? 0));
        }
      });
      return hay ? sum : 0;
    }
    const l1 = canonLote(m.loteDespues || m.batch || m.lote || '');
    const l0 = m.loteAntes != null ? canonLote(m.loteAntes) : '';
    if (l1 === obj || (l0 && l0 === obj)) {
      return Math.abs(num(m.quantity ?? m.cantidad ?? m.unidadesConfirmadas ?? m.delta ?? 0));
    }
    return 0;
  }

  /* Réplica pura compatible con SAR_Mov.deltaDe / SAR_Mov.porBodega (usable en Node sin window.SAR_Mov) */
  function deltaBase(m) {
    if (window.SAR_Mov && typeof window.SAR_Mov.deltaDe === 'function') return window.SAR_Mov.deltaDe(m);
    m = m || {};
    if (m.delta != null && m.delta !== '' && Number.isFinite(Number(m.delta))) return Number(m.delta);
    const q = num(m.quantity), t = String(m.type || m.tipo || ''), cl = clasificarTipo(t, m);
    if (['MERMA_DESPACHO', 'ARQUEO_PARCIAL'].includes(m.tipoAccion)) return 0;
    if (t === 'ENTREGA_ACTA') return -Math.max(0, Math.abs(q) - num(m.sinRespaldo));
    if (t === 'ANULACION_ACTA') return m.devueltoStock != null ? num(m.devueltoStock) : Math.abs(q);
    if (t === 'RESERVA_ACTA' || t === 'LIBERA_RESERVA') return 0;
    if (t === 'toma_inventario') return Math.abs(q);
    if (cl.categoria === 'TRASPASO' || cl.categoria === 'REUBICACION') return 0;
    if (cl.categoria === 'INGRESO' || t === 'REGULARIZACION' || t === 'REGULARIZACION_INGRESO') return Math.abs(q);
    if (cl.categoria === 'DESPACHO' || cl.categoria === 'MERMA') return -Math.abs(q);
    if (t === 'AJUSTE_CRITICO' || t === 'ajuste' || t === 'auditoria_modificacion_inventario') return q;
    return 0;
  }

  function porBodegaBase(m) {
    if (window.SAR_Mov && typeof window.SAR_Mov.porBodega === 'function') return window.SAR_Mov.porBodega(m);
    m = m || {};
    const o = limpio(m.bodegaOrigen || m.origenNombre || m.origin || '');
    const d = limpio(m.bodegaDestino || m.destinoNombre || m.dest || '');
    const out = [];
    if (m.deltaOrigen != null || m.deltaDestino != null) {
      if (num(m.deltaOrigen) && o && !esFicticia(o)) out.push({ bodega: o, delta: num(m.deltaOrigen) });
      if (num(m.deltaDestino) && d && !esFicticia(d)) out.push({ bodega: d, delta: num(m.deltaDestino) });
      return out;
    }
    const dl = deltaBase(m);
    if (!dl) return out;
    let b = '';
    if (o || d) b = dl > 0 ? (d && !esFicticia(d) ? d : (o && !esFicticia(o) ? o : '')) : (o && !esFicticia(o) ? o : (d && !esFicticia(d) ? d : ''));
    if (!b) b = limpio(m.bodega || m.location || '');
    out.push({ bodega: b || '—', delta: dl });
    return out;
  }

  function normalizarMovimiento(m) {
    m = m || {};
    const tipoRaw = limpio(m.type || m.tipo || 'MOVIMIENTO');
    const cl = clasificarTipo(tipoRaw, m);
    const fObj = parseFecha(m.date || m.timestamp || m.fecha || m.fechaDocumento);
    const fechaMs = fObj ? fObj.getTime() : 0;
    const fechaISO = fObj ? fObj.toISOString() : '';
    const fechaFmt = fObj ? fObj.toLocaleDateString('es-CL', { timeZone: TZ }) : '—';
    const horaFmt = fObj ? fObj.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: TZ }) : '—';

    let bodOriRaw = limpio(m.bodegaOrigen || m.origenNombre || m.origin || '');
    let bodDestRaw = limpio(m.bodegaDestino || m.destinoNombre || m.dest || m.destination || '');
    const bodFallback = limpio(m.bodega || m.location || '');

    if (!bodOriRaw && !bodDestRaw && bodFallback) {
      const dl0 = deltaBase(m);
      if (dl0 < 0 || cl.categoria === 'DESPACHO' || cl.categoria === 'MERMA') {
        bodOriRaw = bodFallback;
        bodDestRaw = cl.categoria === 'MERMA' ? 'MERMA' : 'CONSUMO';
      } else {
        bodOriRaw = cl.categoria === 'REGULARIZACION' ? 'AJUSTE' : 'PROVEEDOR';
        bodDestRaw = bodFallback;
      }
    } else if (!bodOriRaw && cl.categoria === 'INGRESO') {
      bodOriRaw = 'PROVEEDOR';
    } else if (!bodDestRaw && (cl.categoria === 'DESPACHO' || cl.categoria === 'MERMA')) {
      bodDestRaw = cl.categoria === 'MERMA' ? 'MERMA' : 'CONSUMO';
    }

    const ubicOri = limpio(m.ubicacionOrigen || (Array.isArray(m.ubicaciones) ? [...new Set(m.ubicaciones.map(u => u && (u.codigo || u.ruta)).filter(Boolean))].join(', ') : ''));
    const ubicDest = limpio(m.ubicacionDestino || m.ubicacion || m.ubicacionRuta || '');

    const lotes = extraerLotes(m);
    const loteTexto = lotes.length > 1
      ? lotes.map(x => `${x.lote} (${x.q})`).join(' · ')
      : (lotes[0] ? lotes[0].lote : canonLote(m.batch || m.lote || ''));
    const vencimientoTexto = [...new Set(lotes.map(x => x.vence).filter(Boolean))].join(' · ');

    const oc = limpio(m.oc || m.orden || '');
    const docPrincipal = limpio(m.document || m.documento || m.supportDocument || m.codigoIngreso || m.actaId || m.actaMermaFolio || m.regularizacionId || m.solicitud || m.codigoSeguimiento || '');
    const referencia = oc && docPrincipal && normTxt(oc) !== normTxt(docPrincipal)
      ? `${docPrincipal} · OC ${oc}`
      : (docPrincipal || (oc ? `OC ${oc}` : ''));

    const bultos = extraerBultos(m);
    const usuario = limpio(m.user || m.usuario || m.operatorUid || 'S/I');
    const motivo = [m.motivo, m.nota, m.observacion, m.observations, m.justificacion].map(limpio).filter(Boolean).join(' · ');

    const esTipoTrasp = cl.categoria === 'TRASPASO' && tipoRaw.toUpperCase() !== 'UNIFICACION_STOCK' && m.subtipo !== 'MISMA_BODEGA_DESTINO';
    const esTraspasoInterno = Boolean(esTipoTrasp && !esFicticia(bodOriRaw) && !esFicticia(bodDestRaw) && normTxt(bodOriRaw) !== normTxt(bodDestRaw));
    const cantidadMovida = Math.abs(num(m.quantity ?? m.cantidad ?? m.unidadesConfirmadas ?? m.delta ?? 0));

    return {
      id: limpio(m.id || ''),
      fechaMs,
      fechaISO,
      fechaFmt,
      horaFmt,
      tipoRaw,
      tipoEtiqueta: cl.etiqueta,
      categoria: cl.categoria,
      clase: cl.clase,
      bodegaOrigenRaw: bodOriRaw,
      bodegaDestinoRaw: bodDestRaw,
      bodegaOrigen: bodOriRaw ? formatearBodega(bodOriRaw) : '—',
      bodegaDestino: bodDestRaw ? formatearBodega(bodDestRaw) : '—',
      ubicacionOrigen: ubicOri,
      ubicacionDestino: ubicDest,
      lotes,
      loteTexto,
      vencimientoTexto,
      oc,
      referencia,
      bultos,
      usuario,
      motivo,
      esTraspasoInterno,
      cantidadMovida,
      raw: m
    };
  }

  function bodegasRealesDe(normMov) {
    const set = new Set();
    const m = normMov.raw || {};
    porBodegaBase(m).forEach(p => {
      if (p.bodega && p.bodega !== '—' && !esFicticia(p.bodega)) set.add(limpio(p.bodega));
    });
    if (normMov.bodegaOrigenRaw && !esFicticia(normMov.bodegaOrigenRaw)) set.add(normMov.bodegaOrigenRaw);
    if (normMov.bodegaDestinoRaw && !esFicticia(normMov.bodegaDestinoRaw)) set.add(normMov.bodegaDestinoRaw);
    const fb = limpio(m.bodega || m.location || '');
    if (fb && !esFicticia(fb)) set.add(fb);
    return [...set];
  }

  function efectoSegunFiltro(normMov, filtros) {
    const f = filtros || {};
    const bodFiltro = limpio(f.bodega || '');
    const loteFiltro = limpio(f.lote || '');
    const m = normMov.raw || {};
    const tipoU = normMov.tipoRaw.toUpperCase();
    const efectoDoc = limpio(m.efecto || '').toUpperCase();

    let deltaStock = 0;
    let cantidadMostrada = normMov.cantidadMovida;

    if (bodFiltro) {
      const bodNorm = normTxt(bodFiltro);
      const pares = porBodegaBase(m);
      const reales = bodegasRealesDe(normMov);
      const toca = pares.some(p => normTxt(p.bodega) === bodNorm) || reales.some(b => normTxt(b) === bodNorm);
      if (!toca) return { incluido: false };

      if (normMov.esTraspasoInterno) {
        const saleDeBod = normTxt(normMov.bodegaOrigenRaw) === bodNorm;
        const entraABod = normTxt(normMov.bodegaDestinoRaw) === bodNorm;
        if (saleDeBod && !entraABod) deltaStock = -Math.abs(num(m.deltaOrigen) || normMov.cantidadMovida);
        else if (entraABod && !saleDeBod) deltaStock = Math.abs(num(m.deltaDestino) || normMov.cantidadMovida);
        else deltaStock = 0;
      } else {
        const hit = pares.filter(p => normTxt(p.bodega) === bodNorm);
        deltaStock = hit.reduce((s, p) => s + num(p.delta), 0);
      }
    } else {
      deltaStock = normMov.esTraspasoInterno ? 0 : deltaBase(m);
    }

    if (loteFiltro) {
      const qLote = cantidadParaLote(m, loteFiltro);
      const esInfoMismoLote = (efectoDoc === 'INFO' || normMov.categoria === 'REUBICACION') &&
        (canonLote(m.batch || m.lote || m.loteDespues) === canonLote(loteFiltro) || (m.loteAntes != null && canonLote(m.loteAntes) === canonLote(loteFiltro)));
      if (!(qLote > 0) && !esInfoMismoLote) return { incluido: false };
      cantidadMostrada = qLote;
      if (deltaStock !== 0) {
        const resPrev = num(m.reservaPrevia);
        const factorRes = (tipoU === 'ENTREGA_ACTA' && resPrev > 0 && (Math.abs(deltaStock) + resPrev) > 0)
          ? (Math.abs(deltaStock) / (Math.abs(deltaStock) + resPrev))
          : 1;
        deltaStock = Math.sign(deltaStock) * (Math.round(qLote * factorRes * 1000) / 1000);
      }
    }

    let deltaContable = deltaStock;
    let deltaDisponible = deltaStock;

    if (tipoU === 'RESERVA_ACTA' || (efectoDoc === 'RESERVA' && tipoU !== 'LIBERA_RESERVA')) {
      const qRes = Math.abs(cantidadMostrada);
      deltaContable = -qRes;
      deltaDisponible = -qRes;
    } else if (tipoU === 'LIBERA_RESERVA') {
      const qLib = Math.abs(cantidadMostrada);
      deltaContable = qLib;
      deltaDisponible = qLib;
    } else if (tipoU === 'REGULARIZA_SOBREGIRO') {
      const qReg = Math.abs(num(m.sobregiroSaldado != null ? m.sobregiroSaldado : cantidadMostrada));
      deltaContable = loteFiltro ? 0 : qReg;
      deltaDisponible = 0;
    } else if (tipoU === 'CUADRE_SOBREGIRO') {
      const bajaReal = deltaBase(m) < 0 || num(m.delta) < 0;
      const qCuadre = Math.abs(cantidadMostrada);
      if (bajaReal) {
        deltaContable = loteFiltro ? -qCuadre : 0;
        deltaDisponible = -qCuadre;
      } else {
        deltaContable = loteFiltro ? 0 : qCuadre;
        deltaDisponible = 0;
      }
    } else if (tipoU === 'REVERSA_CUADRE' || tipoU === 'UNIFICACION_STOCK' || efectoDoc === 'INFO' || normMov.categoria === 'REUBICACION') {
      deltaContable = 0;
      deltaDisponible = 0;
    } else if (tipoU === 'ENTREGA_ACTA' && num(m.sinRespaldo) > 0) {
      deltaDisponible = deltaStock;
      deltaContable = loteFiltro ? deltaStock : (deltaStock - num(m.sinRespaldo));
    }

    return {
      incluido: true,
      cantidadMostrada,
      deltaContable,
      deltaDisponible,
      esTraspasoGlobalNetoCero: !bodFiltro && normMov.esTraspasoInterno
    };
  }

  function construirKardex(movimientos, filtros) {
    const f = filtros || {};
    const bodFiltro = limpio(f.bodega || '');
    const loteFiltro = limpio(f.lote || '');
    const tipoFiltro = normTxt(f.tipo || '');
    const desdeMs = f.desde ? Date.parse(f.desde + 'T00:00:00') : 0;
    const hastaMs = f.hasta ? Date.parse(f.hasta + 'T23:59:59.999') : 0;
    const orden = f.orden === 'asc' ? 'asc' : 'desc';

    // Deduplicación estricta por ID de documento antes de calcular cualquier saldo corrido
    const unicos = new Map();
    (movimientos || []).forEach((m, idx) => {
      if (!m || typeof m !== 'object') return;
      const k = m.id ? 'id:' + String(m.id) : 'idx:' + idx;
      if (!unicos.has(k)) unicos.set(k, m);
    });

    const normalizados = [...unicos.values()].map(normalizarMovimiento);
    const setBodegas = new Set();
    const setLotes = new Set();

    normalizados.forEach(nm => {
      bodegasRealesDe(nm).forEach(b => setBodegas.add(b));
      nm.lotes.forEach(l => { if (l.lote) setLotes.add(l.lote); });
      if (nm.raw && nm.raw.loteAntes) setLotes.add(canonLote(nm.raw.loteAntes));
    });

    const filtrados = [];
    normalizados.forEach(nm => {
      if (tipoFiltro && normTxt(nm.categoria) !== tipoFiltro) return;
      if (desdeMs && nm.fechaMs && nm.fechaMs < desdeMs) return;
      if (hastaMs && nm.fechaMs && nm.fechaMs > hastaMs) return;
      const ef = efectoSegunFiltro(nm, { bodega: bodFiltro, lote: loteFiltro });
      if (!ef.incluido) return;
      filtrados.push({ ...nm, ...ef });
    });

    // Orden cronológico ascendente para calcular saldos corridos exactos
    filtrados.sort((a, b) => (a.fechaMs - b.fechaMs) || String(a.id).localeCompare(String(b.id)));

    let saldoContable = 0;
    let saldoDisponible = 0;
    let entradasContable = 0;
    let salidasContable = 0;
    let traspasos = 0;
    let consumo30d = 0;
    const hace30d = Date.now() - (30 * 86400000);

    const filasAsc = filtrados.map(fl => {
      saldoContable += fl.deltaContable;
      saldoDisponible += fl.deltaDisponible;
      if (fl.deltaContable > 0) entradasContable += fl.deltaContable;
      if (fl.deltaContable < 0) salidasContable += Math.abs(fl.deltaContable);
      if (fl.esTraspasoInterno) traspasos += 1;
      if (fl.categoria === 'DESPACHO' && fl.fechaMs >= hace30d) {
        const signDesp = fl.deltaContable < 0 ? fl.cantidadMostrada : (fl.deltaContable > 0 ? -fl.cantidadMostrada : 0);
        consumo30d += signDesp;
      }
      const saldoSistemaDoc = fl.raw && fl.raw.saldoDespues != null && Number.isFinite(Number(fl.raw.saldoDespues))
        ? Number(fl.raw.saldoDespues) : null;
      return {
        ...fl,
        saldoContable,
        saldoDisponible,
        saldoSistemaDoc
      };
    });

    const filas = orden === 'desc' ? [...filasAsc].reverse() : filasAsc;
    return {
      filas,
      bodegasDisponibles: [...setBodegas].sort((a, b) => a.localeCompare(b, 'es')),
      lotesDisponibles: [...setLotes].sort((a, b) => a.localeCompare(b, 'es')),
      resumen: {
        totalMovimientos: filas.length,
        entradasContable,
        salidasContable,
        traspasos,
        saldoContableFinal: saldoContable,
        saldoDisponibleFinal: saldoDisponible,
        consumo30d: Math.max(0, consumo30d)
      }
    };
  }

  function formatearRuta(m) {
    if (!m) return '—';
    const ori = [m.bodegaOrigen || '—', m.ubicacionOrigen ? `(${m.ubicacionOrigen})` : ''].filter(Boolean).join(' ');
    const dest = [m.bodegaDestino || '—', m.ubicacionDestino ? `(${m.ubicacionDestino})` : ''].filter(Boolean).join(' ');
    if (m.bodegaOrigen && m.bodegaOrigen !== '—' && m.bodegaDestino && m.bodegaDestino !== '—') {
      if (ori === dest) return dest;
      return `${ori} -> ${dest}`;
    }
    return dest !== '—' ? dest : ori;
  }

  function chunkArray(arr, size) {
    const out = [], s = Math.max(1, size || CHUNK_IN);
    for (let i = 0; i < arr.length; i += s) out.push(arr.slice(i, i + s));
    return out;
  }

  /**
   * Construye todas las claves de consulta (ids y nombres/aliases) necesarias para capturar movimientos
   * históricos previos a fusiones (FUSIONAR_MISMA_BODEGA) y adopciones (ADOPTAR_EN_BODEGA).
   */
  function construirClavesConsulta(maestroSel, cacheInsumos) {
    const sel = maestroSel || {};
    const cache = Array.isArray(cacheInsumos) ? cacheInsumos : [];
    const idsSet = new Set();
    const nombresSet = new Set();
    const codigosSAR = new Set();
    const codigosMP = new Set();

    const addId = (v) => { const s = limpio(v); if (s) idsSet.add(s); };
    const addNom = (v) => { const s = limpio(v); if (s) nombresSet.add(s); };
    const addSAR = (v) => { const s = limpio(v).toUpperCase(); if (s && s !== '#N/A') codigosSAR.add(s); };
    const addMP = (v) => { const s = limpio(v); if (s && s !== '#N/A') codigosMP.add(s); };

    addId(sel.id);
    if (Array.isArray(sel.ids)) sel.ids.forEach(addId);
    if (Array.isArray(sel.docIds)) sel.docIds.forEach(addId);
    if (Array.isArray(sel.idsFusionados)) sel.idsFusionados.forEach(addId);
    addNom(sel.name || sel.nombre);
    if (Array.isArray(sel.nombresAnteriores)) sel.nombresAnteriores.forEach(addNom);
    if (Array.isArray(sel.aliases)) sel.aliases.forEach(addNom);
    addSAR(sel.codigoSAR);
    addMP(sel.codigoMP || sel.code);

    const normSel = normTxt(sel.name || sel.nombre || '');
    const fichasMap = new Map();
    const incorporar = (f) => {
      if (!f || !f.id || fichasMap.has(f.id)) return false;
      fichasMap.set(f.id, f);
      addId(f.id);
      if (Array.isArray(f.idsFusionados)) f.idsFusionados.forEach(addId);
      addNom(f.name);
      if (Array.isArray(f.nombresAnteriores)) f.nombresAnteriores.forEach(addNom);
      if (Array.isArray(f.aliases)) f.aliases.forEach(addNom);
      addSAR(f.codigoSAR);
      addMP(f.codigoMP || f.code);
      return true;
    };

    // Dos pasadas para capturar fichas adoptadas (#N/A -> SAR) y fichas con fusionadoEn apuntando a cualquiera del grupo
    for (let pass = 0; pass < 2; pass++) {
      cache.forEach(f => {
        if (!f) return;
        const sarF = limpio(f.codigoSAR).toUpperCase();
        const mpF = limpio(f.codigoMP || f.code);
        const nomF = normTxt(f.name || '');
        const coincide = (f.id && idsSet.has(limpio(f.id)))
          || (f.fusionadoEn && idsSet.has(limpio(f.fusionadoEn)))
          || (Array.isArray(f.idsFusionados) && f.idsFusionados.some(x => idsSet.has(limpio(x))))
          || (sarF && codigosSAR.has(sarF))
          || (mpF && codigosMP.has(mpF))
          || (normSel && nomF === normSel);
        if (coincide) incorporar(f);
      });
    }

    return {
      idsConsulta: [...idsSet],
      nombresConsulta: [...nombresSet],
      fichasRelacionadas: [...fichasMap.values()]
    };
  }

  /**
   * Lee Historial_Movimientos con consultas `in` fragmentadas de a 10 y deduplicación por ID de documento.
   */
  async function cargarMovimientosProducto(maestroSel, deps) {
    const d = deps || {};
    const F = d.f || window.firebaseFirestore;
    const D = d.db || window.firebaseDb;
    const cache = d.cache || window.insumosDataCache || [];
    const claves = construirClavesConsulta(maestroSel, cache);

    if (!F || !D) {
      return { movimientos: [], ...claves };
    }

    const col = F.collection(D, 'Historial_Movimientos');
    const qs = [];
    chunkArray(claves.idsConsulta, CHUNK_IN).forEach(ch => {
      ['insumoId', 'idInsumoOrigen', 'idInsumoDestino'].forEach(campo => {
        qs.push(F.query(col, F.where(campo, 'in', ch), F.limit(1000)));
      });
    });
    chunkArray(claves.nombresConsulta, CHUNK_IN).forEach(ch => {
      ['insumoName', 'item'].forEach(campo => {
        qs.push(F.query(col, F.where(campo, 'in', ch), F.limit(1000)));
      });
    });

    const vistos = new Map();
    if (qs.length) {
      const snaps = await Promise.all(qs.map(q => F.getDocs(q).catch(() => null)));
      snaps.forEach(sn => {
        if (!sn) return;
        sn.forEach(docSnap => {
          const data = typeof docSnap.data === 'function' ? docSnap.data() : docSnap;
          vistos.set(docSnap.id, { ...data, id: docSnap.id });
        });
      });
    }

    return {
      movimientos: [...vistos.values()],
      ...claves
    };
  }

  const api = {
    CATEGORIAS,
    clasificarTipo,
    canonLote,
    esFicticia,
    formatearBodega,
    extraerBultos,
    extraerLotes,
    cantidadParaLote,
    normalizarMovimiento,
    efectoSegunFiltro,
    construirKardex,
    formatearRuta,
    chunkArray,
    construirClavesConsulta,
    cargarMovimientosProducto
  };

  window.SAR_Kardex = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
