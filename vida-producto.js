/* ==========================================================================
   VIDA DEL PRODUCTO (v21.106) — pestaña en «Informes».
   Se busca un producto por ID (código) o nombre y se ve todo su recorrido en orden cronológico:
   orden de compra (con memo / SDC / CDP), recepciones, ingresos a bodega, traspasos, actas de entrega
   (por firmar / firmadas / anuladas), salidas y descuentos de stock, mermas, ajustes, y el stock actual
   por bodega con sus lotes. Solo lee datos; no modifica nada.
   Fuentes: Seguimiento_OC, Historial_Movimientos, Actas_Entrega, Insumos (caché) y Catalogo_Productos.
   v21.281: también los eventos de sus cajas (Contadores/evbulto-*: abrir, sacar unidades con etiqueta UNI, corregir, vacía),
   que no mueven stock (delta 0): se ven en el recorrido sin cambiar el saldo del kárdex.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v) || 0;
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const soloDig = (t) => String(t || '').replace(/\D/g, '');
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };

  /** Fecha cualquiera (Timestamp, Date, ISO, AAAA-MM-DD) → ISO string o ''. */
  function iso(v) {
    if (!v) return '';
    try { if (v.toDate) return v.toDate().toISOString(); if (v instanceof Date) return v.toISOString(); if (typeof v === 'object' && v.seconds) return new Date(v.seconds * 1000).toISOString(); const d = new Date(String(v).length === 10 ? v + 'T12:00:00' : v); return isNaN(d) ? '' : d.toISOString(); } catch (e) { return ''; }
  }
  const fCL = (s) => { if (!s) return '—'; const d = new Date(s); return isNaN(d) ? '—' : d.toLocaleDateString('es-CL', { timeZone: 'America/Santiago' }) + (String(s).length > 10 && !/T12:00:00/.test(String(s)) ? ' ' + d.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' }) : ''); };

  /** ¿La línea (texto + código) corresponde al producto buscado? p = {codigos:Set, nombres:Set(norm)} */
  function coincide(nombre, codigo, p) {
    const c = soloDig(codigo); if (c && p.codigos.has(c)) return true;
    const n = norm(nombre); return !!n && p.nombres.has(n);
  }

  const TIPOS = {
    entrada: ['Ingreso a bodega', 'ing'], INGRESO_PROVEEDOR: ['Ingreso de proveedor', 'ing'], INGRESO_INVENTARIO: ['Ingreso a inventario', 'ing'], 'carga masiva': ['Carga masiva', 'ing'],
    traspaso: ['Traspaso entre bodegas', 'mov'], ENTREGA_ACTA: ['Salida por acta de entrega (stock descontado)', 'sal'], CUADRE_SOBREGIRO: ['Cuadre de sobregiro', 'mov'],
    merma_despacho: ['Merma', 'baj'], merma_inventario: ['Merma de inventario', 'baj'], eliminacion_inventario: ['Eliminación de inventario', 'baj'],
    ajuste: ['Ajuste de inventario', 'aju'], AJUSTE_CRITICO: ['Ajuste crítico', 'aju'], auditoria_modificacion_inventario: ['Modificación de inventario', 'aju'], toma_inventario: ['Toma de inventario', 'aju'],
    ANULACION_ACTA: ['Acta anulada (stock devuelto)', 'ing'], salida: ['Salida', 'sal'], TRANSITORIA_FALTANTE: ['Faltante de bodega transitoria', 'baj'], TRANSITORIA_REPOSICION: ['Reposición a bodega transitoria', 'mov'],
    INGRESO_OC: ['Ingreso por orden de compra', 'ing'], UNIFICACION_STOCK: ['Unificación de stock', 'mov'], CAMBIO_CONTROLADO: ['Cambio con código de seguimiento', 'aju'],
    SALIDA_SOLICITUD: ['Salida por solicitud de insumos', 'sal'], DESPACHO_BANDEJA: ['Despacho a bandeja de turno', 'sal'], RETORNO_BANDEJA: ['Retorno de bandeja', 'ing'], ANULACION_BANDEJA: ['Bandeja anulada (stock devuelto)', 'ing'], DEVOLUCION_ANULACION_BANDEJA: ['Devolución de bandeja anulada', 'ing'], DEVOLUCION_EDICION_BANDEJA: ['Devolución por edición de bandeja', 'ing'],
    ANULACION_RECEPCION: ['Recepción anulada (stock retirado)', 'baj'], REVERSA_CUADRE: ['Vuelve a adeudado (recepción anulada)', 'mov'], DEVOLUCION_PRESTAMO: ['Devolución de préstamo a otro centro', 'sal'],
    PRESTAMO_OTORGADO: ['Prestado a otro centro (por devolver)', 'sal'], RETORNO_PRESTAMO: ['Devolución de un préstamo otorgado (vuelve al SAR)', 'ing'], ANULACION_PRESTAMO: ['Acta de préstamo anulada (stock devuelto)', 'ing'],   /* 4.338 */ REGULARIZA_SOBREGIRO: ['Adeudado regularizado (sin cambio de stock)', 'mov'],
    EDICION_ACTA: ['Acta modificada', 'mov'], RESERVA_ACTA: ['Reservado para acta por confirmar', 'mov'], LIBERA_RESERVA: ['Reserva liberada (acta eliminada)', 'mov'], CIERRE_BODEGA: ['Cierre de bodega (traslado)', 'mov'], TRASPASO: ['Traspaso entre bodegas', 'mov'], ASIGNACION_BODEGA: ['Bodega asignada', 'mov'], RENOMBRE_BODEGA: ['Bodega renombrada', 'mov'],
    REGULARIZACION: ['Regularización de stock y etiquetado', 'aju'], ANULACION_REGULARIZACION: ['Anulación de regularización', 'aju'],   /* 4.328 */
    EDITA_FICHA: ['Ficha del producto corregida (sin cambio de stock)', 'mov'],   /* 4.357 */
    REASIGNA_LOTE: ['Lote reasignado (sin cambio de stock)', 'mov'],   /* 4.324: lote o vencimiento corregido en la etiqueta */
    INGRESO_LEVANTAMIENTO: ['Ingreso por levantamiento (LEV)', 'ing'], INGRESO_PRESTAMO: ['Préstamo recibido de otro centro', 'ing'], INGRESO_DONACION: ['Ingreso por donación', 'ing'], CORRECCION_INGRESO: ['Corrección de un ingreso', 'aju'], REINICIO_TOTAL: ['Reinicio total (stock dado de baja)', 'baj'], APERTURA_CAJA: ['Caja abierta', 'mov'], ETIQUETA_UNI: ['Unidades etiquetadas (UNI)', 'mov'], DESCARTE_VENCIDO: ['Descarte de vencidos', 'baj'], CONSUMO_UBICACION: ['Consumo en el punto de uso (conteo de ubicación)', 'sal']
  };
  /* v21.231: efecto REAL de cada movimiento sobre el stock total del producto (todas sus bodegas). Si el movimiento trae `delta` (desde
     v21.231 los principales lo guardan) se usa ese; si no, se deduce por tipo. Traspasos, cierres, unificaciones y renombres no cambian el total.
     Lo entregado sin stock (sobregiro) no baja el stock al entregar: baja después, con el CUADRE_SOBREGIRO. */
  const ENTRAN = ['INGRESO_PRESTAMO', 'INGRESO_DONACION', 'RETORNO_PRESTAMO', 'ANULACION_PRESTAMO', 'DEVOLUCION_EDICION_BANDEJA', 'INGRESO_PROVEEDOR', 'INGRESO_OC', 'INGRESO_INVENTARIO', 'entrada', 'carga masiva', 'toma_inventario', 'RETORNO_BANDEJA', 'ANULACION_BANDEJA', 'DEVOLUCION_ANULACION_BANDEJA', 'REVERSA_CUADRE', 'INGRESO_LEVANTAMIENTO'];
  const SALEN = ['PRESTAMO_OTORGADO', 'CUADRE_SOBREGIRO', 'merma_despacho', 'merma_inventario', 'eliminacion_inventario', 'salida', 'TRANSITORIA_FALTANTE', 'SALIDA_SOLICITUD', 'DESPACHO_BANDEJA', 'ANULACION_RECEPCION', 'DEVOLUCION_PRESTAMO'];
  const FIRMADOS = ['AJUSTE_CRITICO', 'ajuste', 'auditoria_modificacion_inventario'];
  /* 4.325: el cálculo vive en movimientos.js (SAR_Mov.deltaDe, registro único de movimiento). Esta copia queda solo de respaldo
     si el módulo no cargó; corrige INGRESO_LEVANTAMIENTO (entra). */
  const MOV = () => (typeof window !== 'undefined' && window.SAR_Mov) || (typeof require === 'function' ? (() => { try { return require('./movimientos.js'); } catch (e) { return null; } })() : null);
  function deltaDe(h) {
    const M = MOV(); if (M && M.deltaDe) return M.deltaDe(h);
    if (h.delta != null && h.delta !== '' && isFinite(Number(h.delta))) return Number(h.delta);
    const q = num(h.quantity), t = h.type;
    if (['MERMA_DESPACHO', 'ARQUEO_PARCIAL'].includes(h.tipoAccion)) return 0;   /* solo mueven la bandeja de turno, no el stock de bodega */
    if (t === 'ENTREGA_ACTA') return -Math.max(0, Math.abs(q) - num(h.sinRespaldo));
    if (t === 'ANULACION_ACTA') return h.devueltoStock != null ? num(h.devueltoStock) : Math.abs(q);
    if (ENTRAN.includes(t)) return Math.abs(q); if (SALEN.includes(t)) return -Math.abs(q); if (FIRMADOS.includes(t)) return q;
    if (t === 'CAMBIO_CONTROLADO') return h.origen === 'EDITAR_INSUMO' ? q : 0;
    return 0;
  }

  /**
   * Arma la línea de tiempo. datos: { ocs:[…], historial:[…], actas:[…], insumos:[…] }, p: {codigos, nombres}.
   * Devuelve { eventos:[{f, tipo, clase, titulo, detalle, cant}], resumen:{pedido, recibido, ingresado, entregado, merma}, stock:[{bodega, cant, lotes}] }
   */
  /* 4.339: la OC de un ingreso, si el documento no la nombra ya (registro único: oc; regularización: ordenCompraRef) */
  const ocExtra = (h) => { const E = typeof window !== 'undefined' && window.SAR_ExistBusq, o = E ? E.ocDeMov(h).oc : String(h.oc || h.ordenCompraRef || '').trim(); return o && !String(h.document || '').toUpperCase().includes(o) ? 'OC ' + o : ''; };
  const EV_CAJA = { ABIERTA: 'Caja abierta', SACA: 'Unidades sacadas de la caja', QUEDAN: 'Corrección de lo que queda en la caja', VACIA: 'Caja vacía', CERRADA: 'Caja vuelta a cerrada' };
  function construir(datos, p) {
    const ev = [], res = { pedido: 0, recibido: 0, ingresado: 0, entregado: 0, merma: 0, reservado: 0, prestado: 0 };
    /* 4.338: «Prestado a <centro>» / «Devuelto por <centro>» en el recorrido y en el kárdex (tipoTxt) */
    const centroDe = (h) => String(h.centro || h.bodegaDestino || h.dest || '').replace(/^CENTRO:/, '').trim() || 'otro centro';
    const centroOr = (h) => String(h.centro || h.bodegaOrigen || h.origin || '').replace(/^CENTRO:/, '').trim() || 'otro centro';
    const titPr = (h) => h.type === 'PRESTAMO_OTORGADO' ? 'Prestado a ' + centroDe(h) : h.type === 'RETORNO_PRESTAMO' ? 'Devuelto por ' + centroOr(h) + ' (préstamo otorgado)' : h.type === 'ANULACION_PRESTAMO' ? 'Préstamo a ' + centroOr(h) + ' anulado' : '';
    (datos.ocs || []).forEach(oc => {
      const idx = (oc.lineas || []).map((l, i) => ({ l, i })).filter(x => coincide(x.l.descripcion, x.l.codigoMP, p) || coincide(x.l.insumoName, x.l.codigoMP, p)); if (!idx.length) return;
      const pedido = idx.reduce((t, x) => t + Object.values(x.l.dist || {}).reduce((s, v) => s + num(v), 0), 0); res.pedido += pedido;
      const refs = [oc.memo && 'memo ' + oc.memo, oc.sdc && 'SDC ' + oc.sdc, oc.cdp && 'CDP ' + oc.cdp].filter(Boolean).join(' · ');
      ev.push({ f: iso(oc.aceptada || oc.emitida || oc.creadoEn), clase: 'oc', titulo: `Orden de compra ${oc.numeroOC || ''}`, detalle: `${oc.proveedor || ''} · pedido total ${pedido} u.${refs ? ' · ' + refs : ''}`, cant: pedido });
      (oc.recepciones || []).filter(r => !r.anulada).forEach(r => {
        const det = (r.detalle || []).filter(d => coincide(d.descripcion, '', p) || coincide(d.insumoName, '', p) || idx.some(x => norm(x.l.descripcion) === norm(d.descripcion)));
        det.forEach(d => { res.recibido += num(d.cantidad); ev.push({ raw: { tipo: 'Recepción de orden de compra', recepcion: r.recId, orden: oc.numeroOC, proveedor: oc.proveedor, fecha: r.fecha, bodega: r.bodega, producto: d.insumoName || d.descripcion, cantidad: d.cantidad, cajas: d.cajas, lote: d.lote, vence: d.vence, documentos: (r.documentos || []).map(x => (x.tipo || '') + ' ' + (x.numero || '')).join(', ') || r.guia || r.factura, recibidoPor: r.usuario || r.por, ingresoAStock: r.ingresoAStock }, f: iso(r.fecha) || iso(oc.ultimaRecepcion), clase: 'rec', titulo: `Recepción ${r.recId || ''} de la orden ${oc.numeroOC || ''}`, detalle: `${num(d.cantidad)} u.${d.lote ? ' · lote ' + d.lote : ''}${d.vence ? ' · vence ' + d.vence : ''}${r.guia ? ' · guía ' + r.guia : ''}${r.ingresoAStock ? ' · ingresó a ' + (r.bodega || 'bodega') : ''}`, cant: num(d.cantidad) }); });
      });
    });
    (datos.historial || []).forEach(h => {
      const t = TIPOS[h.type] || [String(h.type || 'Movimiento'), 'mov'], cant = num(h.quantity);
      if (t[1] === 'ing') res.ingresado += cant; if (t[1] === 'baj') res.merma += cant; if (h.type === 'ENTREGA_ACTA') res.entregado += cant;
      if (h.type === 'PRESTAMO_OTORGADO') res.prestado += cant; if (h.type === 'RETORNO_PRESTAMO' || h.type === 'ANULACION_PRESTAMO') res.prestado -= cant;
      if (h.type === 'REASIGNA_LOTE') {   /* 4.324: lote antes → después; no mueve el saldo */
        ev.push({ raw: h, f: iso(h.date), clase: t[1], titulo: t[0], detalle: [`${cant} u.`, `lote ${h.loteAntes || 'S/L'} → ${h.loteDespues || h.batch || 'S/L'}`, (h.venceAntes || '') !== (h.venceDespues || '') ? `vence ${h.venceAntes || '—'} → ${h.venceDespues || '—'}` : '', h.bodega || h.origin || '', h.document ? 'etiqueta ' + h.document : '', h.user ? 'por ' + h.user : '', 'no mueve stock'].filter(Boolean).join(' · '), cant, delta: 0, tipo: h.type, bodega: h.bodega || h.origin || '', lote: h.loteDespues || h.batch || '', user: h.user || '', codigo: h.document || '', motivo: h.observacion || '' });
        return;
      }
      ev.push({ raw: h, f: iso(h.date) || iso(h.fechaDocumento), clase: t[1], titulo: titPr(h) || t[0], ...(titPr(h) ? { tipoTxt: titPr(h) } : {}), detalle: [`${cant} u.`, h.origin && h.dest ? `${h.origin} → ${h.dest}` : (h.origin || h.dest || ''), h.batch && h.batch !== 'N/A' ? 'lote ' + h.batch : '', h.document ? 'doc. ' + h.document : '', ocExtra(h), h.historica ? 'acta histórica' : '', h.user ? 'por ' + h.user : ''].filter(Boolean).join(' · '), cant, delta: deltaDe(h), tipo: h.type || '', bodega: h.destination && h.destination !== 'Principal' ? h.destination : (h.dest || h.origin || h.location || ''), lote: h.batch && h.batch !== 'N/A' ? h.batch : '', user: h.user || '', codigo: h.codigoSeguimiento || h.codigoIngreso || h.actaId || (/^(AJU|ADJ)-/.test(String(h.document || '')) ? h.document : ''), motivo: [h.motivo, h.nota, h.observacion || h.observations].filter(Boolean).join(' · ') });
    });
    (datos.actas || []).forEach(a => {
      if (a.estado === 'ANULADA') { /* se muestra igual, marcada */ }
      const prA = a.motivo === 'PRESTAMO' && a.tipo !== 'OXIGENO';
      (a.items || []).filter(i => coincide(i.nombre, i.codigoMP, p)).forEach(i => {
        const pend = a.confirmacion && a.confirmacion.estado === 'PENDIENTE';
        if (a.estado === 'EMITIDA' && pend) res.reservado += num(i.cantidad);
        const estado = a.estado === 'ANULADA' ? 'ANULADA' : pend ? 'por confirmar (stock reservado)' : (a.respaldo ? 'firmada, stock descontado' : 'confirmada, sin acta firmada subida');
        ev.push({ raw: { tipo: 'Acta de entrega', numero: a.numero, fecha: a.fecha, centro: a.centro, bodegaOrigen: i.bodega || a.bodegaOrigen, estado: a.estado, confirmacion: a.confirmacion && a.confirmacion.estado, producto: i.nombre, cantidad: i.cantidad, solicitado: i.solicitado, lotes: i.lotes || (i.reserva && i.reserva.lotes), reservado: i.reserva && i.reserva.qty, sinRespaldo: i.sinRespaldo, emitidaPor: a.creadoPor || a.emitidaPor, oc: a.oc && (a.oc.numero || a.oc.numeroOC) }, f: iso(a.fecha), clase: 'acta', titulo: `${prA ? 'Acta de préstamo' : 'Acta'} ${a.numero} · ${a.centro || ''}`, detalle: `${num(i.cantidad)} u. · ${estado}${a.historica ? ' · histórica' : ''}${i.solicitado && num(i.solicitado) > num(i.cantidad) ? ' · pedido ' + i.solicitado : ''}`, cant: num(i.cantidad), delta: 0, tipo: 'ACTA', bodega: i.bodega || a.bodegaOrigen || '', codigo: a.numero || '', motivo: (prA ? 'Acta de préstamo · ' : 'Acta de entrega · ') + estado });
      });
    });
    (datos.cajas || []).filter(e => e && e.tipo === 'evento-bulto' && (coincide(e.nombre, '', p) || (e.insumoId && (datos.insumos || []).some(i => i.id === e.insumoId)))).forEach(e => {
      const unis = Array.isArray(e.unis) ? e.unis : [], t = EV_CAJA[e.accion] || 'Caja · ' + String(e.accion || '');
      ev.push({ raw: e, f: iso(e.en), clase: 'caja', titulo: `${t} ${e.folio || ''}`.trim(), detalle: [e.accion === 'SACA' ? `${num(e.qty)} u. sacadas` : e.accion === 'QUEDAN' ? `quedan ${num(e.quedan)} u. (${num(e.qty) > 0 ? '+' : ''}${num(e.qty)})` : '', e.accion !== 'QUEDAN' ? `quedan ${num(e.quedan)} u.` : '', e.lote ? 'lote ' + e.lote : '', e.bodega || '', unis.length ? 'etiquetas ' + unis[0] + (unis.length > 1 ? ' a ' + unis[unis.length - 1] : '') : '', e.motivo ? 'motivo: ' + e.motivo : '', e.por ? 'por ' + e.por : '', 'no mueve stock'].filter(Boolean).join(' · '), cant: num(e.qty), delta: 0, tipo: 'EVENTO_CAJA', bodega: e.bodega || '', lote: e.lote || '', user: e.por || '', codigo: e.folio || '', motivo: e.motivo || '' });
    });
    ev.sort((x, y) => String(x.f || '9').localeCompare(String(y.f || '9')));
    const stock = (datos.insumos || []).map(i => ({ bodega: i.location || '—', cant: num(i.quantity), lotes: (i.batches || []).filter(b => num(b.quantity) > 0).map(b => ({ batch: b.batch || 'S/L', cant: num(b.quantity), vence: b.expirationDate || '' })), estado: i.status || '' }));
    return { eventos: ev, resumen: res, stock };
  }

  /** Libro contable (kárdex): eventos ordenados con entrada, salida y saldo corrido. Las órdenes y recepciones se muestran sin mover el saldo. */
  function libro(eventos) {
    let saldo = 0;
    return (eventos || []).slice().sort((x, y) => String(x.f || '9').localeCompare(String(y.f || '9'))).map(e => {
      const d = num(e.delta); saldo += d;
      return { ...e, entra: d > 0 ? d : 0, sale: d < 0 ? -d : 0, saldo, mueve: d !== 0 };
    });
  }

  // ---------------- datos ----------------
  let catalogo = null;
  async function cargarCatalogo() {
    if (catalogo) return catalogo; catalogo = [];
    try { const sn = await (window.SAR_CatalogoVivo ? window.SAR_CatalogoVivo.leer() : fs().getDocs(fs().query(fs().collection(db(), 'Catalogo_Productos'), fs().limit(3000)))); sn.forEach(d => catalogo.push(d.data())); } catch (e) { /* sin catálogo */ }
    return catalogo;
  }
  /** Sugerencias por ID o nombre: [{nombre, codigo}] sin repetir. */
  async function sugerencias(q) {
    const t = norm(q).split(' ').filter(Boolean), d = soloDig(q); if (!t.length) return [];
    const mapa = new Map(), cat = await cargarCatalogo();
    const agrega = (nombre, codigo) => { const n = String(nombre || '').trim(); if (!n) return; const k = (soloDig(codigo) || '') + '|' + norm(n); if (!mapa.has(k)) mapa.set(k, { nombre: n, codigo: soloDig(codigo) }); };
    (window.insumosDataCache || []).forEach(i => agrega(i.name, i.codigoMP || i.code));
    cat.forEach(c => agrega(c.descripcion || c.insumoName, c.codigoMP));
    return [...mapa.values()].filter(x => (d.length >= 4 && x.codigo && x.codigo.includes(d)) || t.every(w => norm(x.nombre).includes(w))).slice(0, 14);
  }
  async function reunir(sel) {
    const f = fs(), p = { codigos: new Set(sel.codigo ? [soloDig(sel.codigo)] : []), nombres: new Set([norm(sel.nombre)].filter(Boolean)) };
    (sel.aliases || []).concat(sel.nombresAnteriores || []).forEach(n => { const nn = norm(n); if (nn) p.nombres.add(nn); });
    const sarSel = String(sel.codigoSAR || '').trim().toUpperCase();
    // alias: mismo código en insumos / catálogo
    const cat = await cargarCatalogo();
    cat.forEach(c => { const cod = soloDig(c.codigoMP); if ((cod && p.codigos.has(cod)) || norm(c.descripcion) === norm(sel.nombre) || norm(c.insumoName) === norm(sel.nombre)) { if (cod) p.codigos.add(cod); [c.descripcion, c.insumoName].forEach(n => { if (n) p.nombres.add(norm(n)); }); } });
    const idsSet = new Set([sel.id, ...(Array.isArray(sel.ids) ? sel.ids : []), ...(Array.isArray(sel.idsFusionados) ? sel.idsFusionados : [])].filter(Boolean));
    const insumos = (window.insumosDataCache || []).filter(i => (i.id && idsSet.has(i.id)) || coincide(i.name, i.codigoMP || i.code, p) || (sarSel && sarSel !== '#N/A' && String(i.codigoSAR || '').trim().toUpperCase() === sarSel));
    insumos.forEach(i => { if (i.name) p.nombres.add(norm(i.name)); (i.nombresAnteriores || []).concat(i.aliases || []).forEach(n => { const nn = norm(n); if (nn) p.nombres.add(nn); }); });
    const nombresReales = [...new Set([sel.nombre, ...(Array.isArray(sel.nombresAnteriores) ? sel.nombresAnteriores : []), ...(Array.isArray(sel.aliases) ? sel.aliases : []), ...insumos.map(i => i.name), ...insumos.flatMap(i => Array.isArray(i.nombresAnteriores) ? i.nombresAnteriores : []) /* 4.357: historial con el nombre antiguo */, ...insumos.flatMap(i => Array.isArray(i.aliases) ? i.aliases : []), ...cat.filter(c => coincide(c.descripcion, c.codigoMP, p)).map(c => c.insumoName)].map(x => String(x || '').trim()).filter(Boolean))];
    const todosIds = [...new Set([...idsSet, ...insumos.flatMap(i => [i.id, ...(Array.isArray(i.idsFusionados) ? i.idsFusionados : [])])].map(x => String(x || '').trim()).filter(Boolean))];
    const trozos = (arr, n) => { const o = []; for (let k = 0; k < arr.length; k += n) o.push(arr.slice(k, k + n)); return o; };
    const [ocs, actas, historial, cajas] = await Promise.all([
      f.getDocs(f.collection(db(), 'Seguimiento_OC')).then(sn => { const l = []; sn.forEach(d => l.push({ id: d.id, ...d.data() })); return l; }).catch(() => []),
      f.getDocs(f.query(f.collection(db(), 'Actas_Entrega'), f.orderBy('creadoEn', 'desc'), f.limit(400))).then(sn => { const l = []; sn.forEach(d => l.push(d.data())); return l; }).catch(() => []),
      /* v21.231 / Bloque 3: consultas `in` fragmentadas en bloques de 10 incluyendo idsFusionados y aliases, deduplicadas por ID */
      (async () => { if (!nombresReales.length && !todosIds.length) return []; const H = f.collection(db(), 'Historial_Movimientos'), vistos = new Map(), qs = [];
        trozos(nombresReales, 10).forEach(ch => { qs.push(f.query(H, f.where('insumoName', 'in', ch), f.limit(1000)), f.query(H, f.where('item', 'in', ch), f.limit(1000))); });
        trozos(todosIds, 10).forEach(ch => { ['idInsumoOrigen', 'idInsumoDestino', 'insumoId'].forEach(c => qs.push(f.query(H, f.where(c, 'in', ch), f.limit(1000)))); });
        const r = await Promise.all(qs.map(q => f.getDocs(q).catch(() => null))); r.forEach(sn => sn && sn.forEach(d => vistos.set(d.id, { ...d.data(), id: d.id }))); return [...vistos.values()]; })().catch(() => []),
      /* v21.281: eventos de cajas (campos evInsumo / evNombre: solo los llevan los eventos, así no se leen todas las cajas) */
      (async () => { const C = f.collection(db(), 'Contadores'), vistos = new Map(), qs = [];
        trozos(nombresReales, 10).forEach(ch => qs.push(f.query(C, f.where('evNombre', 'in', ch), f.limit(1000))));
        trozos(todosIds, 10).forEach(ch => qs.push(f.query(C, f.where('evInsumo', 'in', ch), f.limit(1000))));
        const r = await Promise.all(qs.map(q => f.getDocs(q).catch(() => null))); r.forEach(sn => sn && sn.forEach(d => vistos.set(d.id, { ...d.data(), id: d.id }))); return [...vistos.values()]; })().catch(() => [])
    ]);
    return { p, datos: { ocs, actas, historial, insumos, cajas } };
  }

  // ---------------- interfaz ----------------
  const CLASES = { oc: 'var(--sar-blue)', rec: 'var(--sar-green)', ing: 'var(--sar-green)', mov: 'var(--sar-blue)', sal: 'var(--sar-orange)', baj: 'var(--sar-red)', aju: 'var(--sar-yellow)', acta: 'var(--sar-orange)', caja: 'var(--sar-gray, #64748b)' };
  function html(sel, r) {
    const s = r.resumen, tot = r.stock.reduce((t, x) => t + x.cant, 0);
    const k = (n, t, c) => `<div class="vp-k" style="--c:${c}"><b>${n}</b><span>${t}</span></div>`;
    return `<div class="vp-cab"><h3>${esc(sel.nombre)}</h3><small>${sel.codigo ? 'ID ' + esc(sel.codigo) : 'sin ID'}</small></div>
      <div class="vp-ks">${k(s.pedido, 'Pedido en órdenes', 'var(--sar-blue)')}${k(s.recibido, 'Recibido', 'var(--sar-green)')}${k(s.entregado, 'Entregado por actas', 'var(--sar-orange)')}${k(s.reservado, 'Reservado (por confirmar)', 'var(--sar-yellow)')}${s.prestado > 0 ? k(s.prestado, 'Prestado a otros centros (sin devolver)', 'var(--sar-orange)') : ''}${k(s.merma, 'Mermas / bajas', 'var(--sar-red)')}${k(tot, 'Stock actual', 'var(--sar-blue)')}</div>
      <h4>Stock actual por bodega</h4>${r.stock.length ? `<ul class="vp-stock">${r.stock.map(x => `<li><b>${esc(x.bodega)}</b> · ${x.cant} u.${x.lotes.length ? ' <small>' + x.lotes.map(l => esc(l.batch) + ' (' + l.cant + (l.vence ? ', vence ' + esc(l.vence) : '') + ')').join(' · ') + '</small>' : ''}</li>`).join('')}</ul>` : '<p class="act-hint">No figura en el inventario actual.</p>'}
      <h4>Recorrido (${r.eventos.length} eventos)</h4>${r.eventos.length ? `<ol class="vp-tl">${r.eventos.map(e => `<li style="--c:${CLASES[e.clase] || 'var(--sar-blue)'}"><time>${esc(fCL(e.f))}</time><b>${esc(e.titulo)}</b><span>${esc(e.detalle)}</span></li>`).join('')}</ol>` : '<p class="act-hint">Sin movimientos registrados para este producto.</p>'}`;
  }
  async function elegir(root, sel) {
    const out = root.querySelector('#vp-out'); out.innerHTML = '<p class="act-hint">Reuniendo el recorrido del producto…</p>';
    try { const { p, datos } = await reunir(sel); out.innerHTML = html(sel, construir(datos, p)); } catch (e) { out.innerHTML = `<p class="act-err">No se pudo armar el recorrido: ${esc(e.message || e)}</p>`; }
  }
  function montar() {
    const cont = document.querySelector('#view-informes .dashboard-container'); if (!cont || document.getElementById('vp-root')) return;
    const root = document.createElement('section'); root.id = 'vp-root'; root.className = 'vp-root'; root.hidden = true;
    root.innerHTML = `<h2>Vida del producto</h2><p class="act-hint">Busca por ID o nombre y mira todo su recorrido: orden de compra, recepción, ingreso, traspasos, actas de entrega y descuentos de stock.</p>
      <div class="vp-bus"><input type="search" id="vp-q" class="form-control" placeholder="ID o nombre del producto…" autocomplete="off" aria-label="Buscar producto"></div><div id="vp-sug" class="vp-sug"></div><div id="vp-out"></div>`;
    cont.appendChild(root);
    let tmr = null; const q = root.querySelector('#vp-q'), sug = root.querySelector('#vp-sug');
    q.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(async () => { const l = await sugerencias(q.value); sug.innerHTML = l.length ? l.map((x, i) => `<button type="button" class="vp-op" data-i="${i}"><b>${esc(x.nombre)}</b>${x.codigo ? ' <small>ID ' + esc(x.codigo) + '</small>' : ''}</button>`).join('') : (q.value.trim() ? '<p class="act-hint">Sin coincidencias.</p>' : ''); sug.querySelectorAll('.vp-op').forEach(b => b.addEventListener('click', () => { sug.innerHTML = ''; elegir(root, l[+b.dataset.i]); })); }, 250); });
    const tabs = document.getElementById('informes-tabs');
    if (tabs && !tabs.querySelector('[data-report="vida"]')) { const a = document.createElement('a'); a.href = '#'; a.className = 'tab-link'; a.dataset.report = 'vida'; a.innerHTML = '<i class="ph ph-path"></i> Vida del producto'; tabs.appendChild(a); }
    tabs.addEventListener('click', (e) => { const a = e.target.closest('.tab-link'); if (!a) return; e.preventDefault(); const vida = a.dataset.report === 'vida'; cont.classList.toggle('vp-activa', vida); root.hidden = !vida; if (vida) setTimeout(() => q.focus(), 50); });
  }
  if (typeof document !== 'undefined' && document.addEventListener) { document.addEventListener('DOMContentLoaded', montar); setTimeout(montar, 1500); setTimeout(montar, 5000); }

  const api = { construir, coincide, iso, norm, soloDig, montar, sugerencias, reunir, libro, deltaDe, TIPOS };
  if (typeof window !== 'undefined') window.SAR_VidaProducto = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
