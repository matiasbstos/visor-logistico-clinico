/* ==========================================================================
   PRÉSTAMOS OTORGADOS A OTROS CENTROS (v21.300, docs/DECISIONES.md 4.338)
   Lo que el SAR PRESTA a otro centro (lo que otros centros nos prestan está en prestamos-otros-centros.js).

   Origen: un acta de entrega con motivo «Préstamo a otro centro» (Actas_Entrega.motivo = 'PRESTAMO'). Cuando el stock sale
   (al confirmar la entrega con el acta firmada, o al registrar un acta histórica) cada LÍNEA del acta deja un pendiente de
   devolución, en la MISMA transacción que el stock y su movimiento PRESTAMO_OTORGADO (−, clase prestamo, NO es consumo).

   Dónde vive el pendiente: Contadores/prestamo-otorgado-<N° de acta>-<línea>   (tipo 'prestamo-otorgado')
     { tipo, estado: 'PENDIENTE' | 'PARCIAL' | 'DEVUELTO' | 'ANULADO', centro, insumoId, insumoName, codigoMP?, lote, venc,
       lotes: [{batch, used, expirationDate}], cantidad, devuelto, acta, linea, fecha (AAAA-MM-DD), bodegaOrigen,
       retornos: [{op, q, lote, venc, bodega, insumoId, por, en}], creadoPor, creadoEn, updatedAt }
     Igual que los préstamos recibidos (Contadores/prestamo-<id>): colección ya abierta al personal, sin regla nueva.

   CONTRATO para quien registra la devolución (Ingresos sin OC → «Nos devuelven lo que prestamos»):
     pendientes(centro?) → Promise<[{id, centro, insumoId, insumoName, lote, venc, cantidad, devuelto, pendiente, acta, fecha}]>
        Solo los PENDIENTE y PARCIAL; si viene `centro`, se compara sin tildes, mayúsculas ni espacios de más.
     async leerParaRetorno(tx, prestamoId) → estado
        SOLO LECTURAS (un tx.get de Contadores/<prestamoId>). Llamarla en la fase de lecturas de la transacción.
     aplicarRetorno(tx, estado, { cantidad, lote, venc?, bodegaDestino, insumoId?, insumoName?, user?, opId, k, movId?, documento? })
        → { yaAplicado, q, devuelto, pendiente, estado, movId }
        SOLO ESCRITURAS (sin tx.get). NO TOCA Insumos: el stock lo suma quien llama (Ingresos agrupa por ficha), en la misma
        transacción. Hace: valida (entero > 0, ≤ pendiente: si no, lanza error code 'sar/retorno-excede'); actualiza devuelto,
        estado (PARCIAL | DEVUELTO) y retornos[] del pendiente; registra con SAR_Mov.registrar EL movimiento de esa línea:
        RETORNO_PRESTAMO (+q, efecto STOCK, clase prestamo) CENTRO:<centro> → bodegaDestino, id `movId` o `ing-<opId>-<k>`
        (Ingresos NO registra otro movimiento para esa línea). `insumoId` = la ficha de Insumos que recibe el stock
        (por defecto la del préstamo): el movimiento debe nombrar a la ficha cuyo quantity cambia.
        Idempotente: si retornos[] ya tiene `<opId>-<k>` devuelve { yaAplicado: true } y no escribe nada.
        Varias líneas del mismo préstamo en una transacción: leer UNA vez y pasar el MISMO `estado` (se acumula en él).
   Internos (Actas de entrega): crear(tx, …), leerDeActa(tx, acta, n), anularEnTx(tx, estados, …), pintarEn(el).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const TIPO = 'prestamo-otorgado';
  const num = (v) => Number(v) || 0;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const limpio = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const norm = (s) => limpio(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const txt = (v) => typeof v === 'string' && v.trim() !== '';
  const F = (ctx) => (ctx && ctx.f) || window.firebaseFirestore;
  const D = (ctx) => (ctx && ctx.db) || window.firebaseDb;
  const sesion = () => { const a = window.firebaseAuth || window.auth; return (a && a.currentUser && a.currentUser.email) || ''; };
  const MAX_RETORNOS = 200;
  function error(msg, code) { const e = new Error(msg); e.code = code || 'sar/prestamo-otorgado'; return e; }

  /** Id del pendiente de la línea k del acta. */
  const idDe = (acta, k) => 'prestamo-otorgado-' + limpio(acta) + '-' + Math.max(0, Math.floor(num(k)));
  /** Unidades que faltan por devolver. */
  const pendienteDe = (p) => Math.max(0, num(p && p.cantidad) - num(p && p.devuelto));
  const ref = (id, ctx) => F(ctx).doc(F(ctx).collection(D(ctx), 'Contadores'), id);
  const ABIERTOS = ['PENDIENTE', 'PARCIAL'];
  /** Para la lista: forma pública del pendiente. */
  const publico = (id, p) => ({ id, centro: p.centro || '', insumoId: p.insumoId || '', insumoName: p.insumoName || '', lote: p.lote || '', venc: p.venc || '', cantidad: num(p.cantidad), devuelto: num(p.devuelto), pendiente: pendienteDe(p), acta: p.acta || '', fecha: p.fecha || '', estado: p.estado || 'PENDIENTE', bodegaOrigen: p.bodegaOrigen || '' });

  /* ---------------- creación (desde Actas de entrega, dentro de su transacción) ---------------- */
  /** Escribe el pendiente de una línea del acta (solo tx.set). d = {acta, k, centro, fecha, bodegaOrigen, insumoId, insumoName,
   *  codigoMP?, lotes:[{batch, used, expirationDate}], cantidad, user}. Devuelve el id. */
  function crear(tx, d, ctx) {
    if (!d || !txt(d.acta)) throw error('Préstamo sin número de acta.');
    if (!txt(d.centro)) throw error('Un préstamo necesita el centro de destino.');
    if (!txt(d.insumoId)) throw error('Un préstamo solo lleva productos con ficha en el sistema.');
    const q = num(d.cantidad); if (!(q > 0) || q !== Math.floor(q)) throw error('Cantidad prestada inválida (' + d.cantidad + ').');
    const lotes = (Array.isArray(d.lotes) ? d.lotes : []).map(l => ({ batch: String(l.batch || 'S/L'), used: num(l.used), expirationDate: String(l.expirationDate || '') })).filter(l => l.used > 0);
    const id = idDe(d.acta, d.k);
    tx.set(ref(id, ctx), {
      tipo: TIPO, estado: 'PENDIENTE', centro: limpio(d.centro), insumoId: d.insumoId, insumoName: limpio(d.insumoName) || 'S/N', ...(d.codigoMP ? { codigoMP: String(d.codigoMP) } : {}),
      lote: lotes.length === 1 ? lotes[0].batch : (lotes.length ? 'MULTI-LOTE' : 'S/L'), venc: lotes.length ? lotes[0].expirationDate : '', lotes,
      cantidad: q, devuelto: 0, acta: limpio(d.acta), linea: Math.max(0, Math.floor(num(d.k))), fecha: String(d.fecha || '').slice(0, 10), bodegaOrigen: limpio(d.bodegaOrigen),
      retornos: [], creadoPor: d.user || sesion() || 'Usuario', creadoEn: F(ctx).serverTimestamp(), updatedAt: F(ctx).serverTimestamp()
    });
    return id;
  }

  /* ---------------- devolución (Ingresos sin OC) ---------------- */
  /** SOLO LECTURAS: lee el pendiente dentro de la transacción. → {id, ref, existe, datos} */
  async function leerParaRetorno(tx, prestamoId, ctx) {
    if (!tx || typeof tx.get !== 'function') throw error('Falta la transacción.');
    if (!txt(prestamoId)) throw error('Falta el préstamo a devolver.');
    const r = ref(limpio(prestamoId), ctx), s = await tx.get(r);
    return { id: limpio(prestamoId), ref: r, existe: s.exists(), datos: s.exists() ? s.data() : null };
  }
  /** SOLO ESCRITURAS: aplica la devolución sobre el estado leído (ver contrato en el encabezado). No toca Insumos. */
  function aplicarRetorno(tx, estado, o, ctx) {
    o = o || {};
    if (!tx || typeof tx.update !== 'function') throw error('Falta la transacción.');
    if (!estado || !estado.ref) throw error('Primero lee el préstamo con leerParaRetorno (dentro de la misma transacción).');
    if (!estado.existe || !estado.datos) throw error('El préstamo otorgado ya no existe.');
    const p = estado.datos;
    if (p.tipo !== TIPO) throw error('Ese registro no es un préstamo otorgado.');
    if (p.estado === 'ANULADO') throw error('Ese préstamo fue anulado (se eliminó su acta): no hay nada que devolver.');
    if (!txt(o.opId)) throw error('Falta opId (identificador de la operación, para no duplicar en un reintento).');
    const k = Math.floor(num(o.k)); if (!(k >= 0)) throw error('Falta k (número de línea).');
    const clave = limpio(o.opId) + '-' + k, retornos = Array.isArray(p.retornos) ? p.retornos : [];
    /* B.A. 11-12: una línea de Ingresos puede repartirse en varios préstamos: el id por defecto lleva el préstamo para que un movimiento no pise al otro */
    const movId = txt(o.movId) ? o.movId : 'ing-' + limpio(o.opId) + '-' + k + '-' + limpio(estado.id);
    if (retornos.some(r => r && r.op === clave)) return { yaAplicado: true, q: 0, devuelto: num(p.devuelto), pendiente: pendienteDe(p), estado: p.estado, movId };
    const q = num(o.cantidad);
    if (!(q > 0) || q !== Math.floor(q)) throw error('La cantidad devuelta debe ser un entero mayor que 0.');
    const pend = pendienteDe(p);
    if (q > pend) throw error(`No puedes recibir más de lo pendiente: el préstamo de ${p.insumoName || 'este producto'} a ${p.centro || 'ese centro'} tiene ${pend} u. por devolver y llegan ${q}.`, 'sar/retorno-excede');
    if (!txt(o.bodegaDestino)) throw error('Indica la bodega que recibe la devolución.');
    if (retornos.length >= MAX_RETORNOS) throw error('Este préstamo ya tiene demasiadas devoluciones registradas.');
    const user = txt(o.user) ? o.user : sesion();
    const devuelto = num(p.devuelto) + q, nuevo = devuelto >= num(p.cantidad) ? 'DEVUELTO' : 'PARCIAL';
    const lote = limpio(o.lote) || 'S/L', venc = limpio(o.venc), insumoId = txt(o.insumoId) ? o.insumoId : p.insumoId, bodega = limpio(o.bodegaDestino);
    const lista = retornos.concat([{ op: clave, q, lote, venc, bodega, insumoId, por: user || 'Usuario', en: new Date().toISOString() }]);
    tx.update(estado.ref, { devuelto, estado: nuevo, retornos: lista, ultimoRetornoEn: F(ctx).serverTimestamp(), updatedAt: F(ctx).serverTimestamp() });
    /* varias líneas del mismo préstamo en la misma transacción: la siguiente parte de lo ya aplicado */
    estado.datos = { ...p, devuelto, estado: nuevo, retornos: lista };
    const M = window.SAR_Mov; if (!M || !M.registrar) throw error('Falta el registro de movimientos (movimientos.js).');
    M.registrar(tx, {
      id: movId, type: 'RETORNO_PRESTAMO', efecto: 'STOCK', insumoId, insumoName: limpio(o.insumoName) || p.insumoName || 'S/N', idInsumoDestino: insumoId,
      quantity: q, delta: q, bodegaOrigen: M.centro(p.centro), bodegaDestino: bodega, batch: lote, lotes: [{ lote, vence: venc, q }],
      centro: p.centro || '', prestamoId: estado.id, actaId: p.acta || '', document: limpio(o.documento) || p.acta || 'S/N', user,
      observacion: `Devolución del préstamo otorgado a ${p.centro || '—'} (acta ${p.acta || '—'}): ${q} u.${nuevo === 'DEVUELTO' ? ' · préstamo cerrado' : ` · quedan ${num(p.cantidad) - devuelto} u. por devolver`}`
    }, ctx);
    return { yaAplicado: false, q, devuelto, pendiente: num(p.cantidad) - devuelto, estado: nuevo, movId };
  }

  /* ---------------- anulación del acta (Actas de entrega) ---------------- */
  /** SOLO LECTURAS: los pendientes de las n líneas del acta. */
  async function leerDeActa(tx, acta, n, ctx) {
    const out = [];
    for (let k = 0; k < n; k++) { const id = idDe(acta, k), r = ref(id, ctx), s = await tx.get(r); out.push({ id, ref: r, existe: s.exists(), datos: s.exists() ? s.data() : null }); }
    return out;
  }
  /** SOLO ESCRITURAS: deja ANULADO cada pendiente. Lanza si alguno ya tiene devoluciones (no se puede deshacer lo devuelto). */
  function anularEnTx(tx, estados, o, ctx) {
    (estados || []).forEach(e => { if (e.existe && num(e.datos.devuelto) > 0) throw error(`El préstamo de ${e.datos.insumoName || 'un producto'} ya tiene ${num(e.datos.devuelto)} u. devueltas: no se puede eliminar el acta.`); });
    (estados || []).forEach(e => { if (e.existe) tx.update(e.ref, { estado: 'ANULADO', anuladoPor: (o && o.user) || sesion() || 'Usuario', anuladoMotivo: String((o && o.motivo) || '').slice(0, 300), updatedAt: F(ctx).serverTimestamp() }); });
  }

  /* ---------------- lista ---------------- */
  let ultimos = null;
  /** Préstamos otorgados con algo por devolver (PENDIENTE o PARCIAL); si viene centro, solo los de ese centro. */
  async function pendientes(centro, ctx) {
    const f = F(ctx), sn = await f.getDocs(f.query(f.collection(D(ctx), 'Contadores'), f.where('tipo', '==', TIPO)));
    const l = []; sn.forEach(d => { const p = d.data(); if (ABIERTOS.includes(p.estado) && pendienteDe(p) > 0) l.push(publico(d.id, p)); });
    l.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.insumoName.localeCompare(b.insumoName, 'es'));
    if (!centro) ultimos = l.slice();
    return centro ? l.filter(p => norm(p.centro) === norm(centro)) : l;
  }
  /** Cuántos préstamos abiertos había en la última lectura completa (null si aún no se lee). */
  const cuantos = () => ultimos ? ultimos.length : null;

  /* ---------------- vista (pestaña «Préstamos otorgados» de Actas de entrega) ---------------- */
  function html(l) {
    if (!l.length) return '<p class="act-hint">No hay préstamos a otros centros pendientes de devolución.</p>';
    const grupos = new Map(); l.forEach(p => { const c = p.centro || '—'; if (!grupos.has(c)) grupos.set(c, []); grupos.get(c).push(p); });
    return [...grupos].map(([c, ps]) => `<section class="po-centro"><h4 class="act-h4">${esc(c)} <small>${ps.length} línea${ps.length === 1 ? '' : 's'} · ${ps.reduce((t, p) => t + p.pendiente, 0)} u. por devolver</small></h4>
      <div class="sal-tabla"><table class="aud-lib po-t"><thead><tr><th>Insumo</th><th>Lote</th><th>Acta</th><th class="n">Prestado</th><th class="n">Devuelto</th><th class="n">Pendiente</th></tr></thead><tbody>
      ${ps.map(p => `<tr><td data-l="Insumo"><b>${esc(p.insumoName)}</b><small>${esc(p.fecha)}${p.estado === 'PARCIAL' ? ' · devolución parcial' : ''}</small></td><td data-l="Lote">${esc(p.lote || 'S/L')}${p.venc ? '<small>vence ' + esc(p.venc) + '</small>' : ''}</td><td data-l="Acta">${esc(p.acta)}</td><td class="n" data-l="Prestado">${num(p.cantidad)}</td><td class="n" data-l="Devuelto">${num(p.devuelto)}</td><td class="n po-pend" data-l="Pendiente"><b>${num(p.pendiente)}</b></td></tr>`).join('')}</tbody></table></div></section>`).join('');
  }
  async function pintarEn(el) {
    if (!el) return;
    el.innerHTML = `<h3 class="act-h">Préstamos a otros centros por devolver</h3><p class="act-hint">Lo que el SAR prestó con un acta de préstamo y aún no vuelve. No cuenta como consumo. La devolución se registra en <b>Ingresos sin OC → «Nos devuelven lo que prestamos»</b>.</p><div class="po-lista">${/* guardian-ok: cargando() arma HTML fijo con texto constante */ window.SAR_Progreso && window.SAR_Progreso.cargando ? window.SAR_Progreso.cargando('Cargando los préstamos…') : '<p class="act-hint">Cargando…</p>'}</div>`;
    const box = el.querySelector('.po-lista');
    try { const l = await pendientes(); if (box.isConnected) box.innerHTML = html(l); }
    catch (e) { if (box.isConnected) box.innerHTML = `<p class="act-err">No se pudieron leer los préstamos: ${esc(e.message || e)}</p>`; }
  }

  const api = { TIPO, idDe, pendienteDe, crear, leerParaRetorno, aplicarRetorno, leerDeActa, anularEnTx, pendientes, cuantos, pintarEn, html };
  if (typeof window !== 'undefined') window.SAR_PrestamosOtorgados = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
