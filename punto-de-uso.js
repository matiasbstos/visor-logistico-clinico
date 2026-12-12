/* ==========================================================================
   PUNTO DE USO (v21.311, DECISIONES 4.346) — Movimientos → «Contar y reponer» (y acceso del teléfono).
   window.SAR_PuntoUso = { abrir, cargarUbicacion, confirmarLinea, confirmar, reposicion, pendientesEn, reponer, … }

   Contar ubicación: leer la ubicación → productos ubicados ahí SIN mostrar lo esperado → contar (pistolear suma 1 o escribir) →
   «Revisar» (esperado / contado / diferencia, motivo y máximo) → «Confirmar». Cada producto en SU transacción idempotente
   (opId persistente + id por producto → Historial_Movimientos/pdu-<opId>-<k>, Solicitudes_Ajuste/pdu-<opId>-<k>):
     · faltante → CONSUMO_UBICACION (clase consumo, destino CONSUMO) por lote FEFO dentro de la ubicación; motivo «Vencido» →
       DESCARTE_VENCIDO y «Pérdida» → merma_inventario (MERMA, no son consumo). Baja la ficha y la Asignación en la misma tx.
     · sobrante → no toca el stock: solicitud de ajuste pendiente (Solicitudes_Ajuste) que aprueba el superadministrador.
   Reposición: UNA solicitud de insumos NUEVA (borrador para bodega) por zona y día, Solicitudes_Insumos/PDU-<ZONA>-<AAAAMMDD>,
     líneas con ubicación y cantidad = máximo − contado − lo ya pedido y no repuesto. Un reintento recalcula la misma línea.
   Reponer: lo despachado de esa solicitud queda «por reponer» en su ubicación; quien lo deja lee la ubicación y el producto (mismo
     producto y lote despachado) → SAR_Ubicar.ubicarLinea con `reponer` (movimiento + Asignación + cierre de la línea en una tx).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const ent = (v) => Math.max(0, Math.floor(num(v)));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const loteK = (l) => String(l == null || l === '' ? 'S/L' : l).trim().toUpperCase();
  const vk = (v) => (/^\d{4}-\d{2}/.test(String(v || '')) ? String(v) : '9999');
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
  const usuario = () => (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || 'Usuario';
  const UB = () => window.SAR_Ubicar, LC = () => window.SAR_LectorCodigos;
  const LS = 'sar_pdu_v1';
  const azar = (n) => { let x = ''; const A = '0123456789abcdefghjkmnpqrstvwxyz'; try { const a = new Uint8Array(n); crypto.getRandomValues(a); a.forEach(v => { x += A[v % 32]; }); } catch (e) { for (let i = 0; i < n; i++) x += A[Math.floor(Math.random() * 32)]; } return x; };
  const hoy = (d) => { const x = d || new Date(); return `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`; };
  const kDe = (insumoId) => String(insumoId || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100);

  // ---------------- lógica pura ----------------
  const MOTIVOS = {
    consumo: { type: 'CONSUMO_UBICACION', destino: 'CONSUMO', nom: 'Consumo' },
    vencido: { type: 'DESCARTE_VENCIDO', destino: 'MERMA', nom: 'Vencido' },
    perdida: { type: 'merma_inventario', destino: 'MERMA', nom: 'Pérdida' }
  };
  /** Puro: de qué asignaciones (lotes de la ubicación) sale un faltante, el que vence primero antes. → [{id, lote, vence, q}] */
  function planFaltante(lotes, faltan) {
    let f = ent(faltan); const out = [];
    (lotes || []).slice().sort((a, b) => vk(a.vence).localeCompare(vk(b.vence)) || loteK(a.lote).localeCompare(loteK(b.lote))).forEach(a => {
      if (f <= 0) return; const q = Math.min(f, ent(a.cantidad)); if (q > 0) { out.push({ id: a.id, lote: loteK(a.lote), vence: String(a.vence || ''), q }); f -= q; }
    });
    if (f > 0) throw new Error(`Faltan ${f} u. que no están asignadas a la ubicación.`);
    return out;
  }
  /** Puro: asignaciones de UNA ubicación → filas por producto {insumoId, nombre, esperado, lotes, max}. */
  function agrupar(docs, codigo) {
    const m = new Map(), c = String(codigo || '').toUpperCase();
    (docs || []).forEach(a => {
      if (String(a.codigo || '').toUpperCase() !== c || !a.insumoId) return;
      if (!m.has(a.insumoId)) m.set(a.insumoId, { insumoId: a.insumoId, nombre: a.insumoName || '', esperado: 0, lotes: [], max: 0 });
      const f = m.get(a.insumoId); if (a.insumoName && !f.nombre) f.nombre = a.insumoName;
      if (a.modelo === 'maximo') { f.max = ent(a.max); return; }
      if (ent(a.cantidad) > 0) { f.esperado += ent(a.cantidad); f.lotes.push({ id: a.id, lote: loteK(a.lote), vence: String(a.vence || ''), cantidad: ent(a.cantidad) }); }
    });
    return [...m.values()].filter(f => f.esperado > 0 || f.max > 0).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  /** Puro: productos de la lista sin contar (contado vacío). En «Contar y reponer» contar cada uno es obligatorio (4.351). */
  const sinContar = (filas) => (filas || []).filter(f => f.contado === '' || f.contado == null || !isFinite(Number(f.contado)));
  /** Puro: lo que se pide = máximo − contado − lo ya pedido y no repuesto (nunca negativo). */
  const aReponer = (max, contado, pendiente) => Math.max(0, ent(max) - ent(contado) - ent(pendiente));
  /** Puro: unidades ya pedidas para esa ubicación y producto (clave `codigo|insumoId`) en solicitudes abiertas, salvo `excluir`. */
  function pendientePedido(sols, k, excluir) {
    let t = 0;
    (sols || []).forEach(s => { if (s.id === excluir || ['ANULADA', 'RECHAZADA'].includes(s.estado)) return;
      (s.lineas || []).forEach(l => { if (l.k !== k || l.soloConteo || l.estado === 'no_hay') return;
        if (!(l.movidos || []).length) { if (s.estado !== 'ENTREGADA') t += ent(l.cantidad); return; }
        (l.seleccion || []).forEach(z => { const g = `${z.insumoId}|${z.clave}`; if ((l.movidos || []).includes(g)) t += Math.max(0, ent(z.qty) - ent((l.repuesto || {})[g])); }); }); });
    return t;
  }
  /** Puro: lo despachado que falta dejar en la ubicación u → [{solId, sol, li, grupo, nombre, lote, vence, pend, recibido}]. */
  function pendientesReponer(sols, u) {
    const out = [];
    (sols || []).forEach(s => { if (s.estado === 'ANULADA') return;
      (s.lineas || []).forEach((l, li) => { if (String(l.ubicacionId || '').toUpperCase() !== String(u.codigo).toUpperCase() || (l.ubicacionBodegaId || s.zonaId) !== u.bodegaId) return;
        (l.seleccion || []).forEach(z => { const g = `${z.insumoId}|${z.clave}`; if (!(l.movidos || []).includes(g)) return;
          const pend = ent(z.qty) - ent((l.repuesto || {})[g]); if (pend > 0) out.push({ solId: s.id, sol: s.correlativo || s.id, li, grupo: g, nombre: l.asociado || l.nombre, lote: loteK(z.lote), vence: String(z.vence || ''), pend, recibido: (l.recibidos || []).includes(g) }); }); }); });
    return out.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || vk(a.vence).localeCompare(vk(b.vence)));
  }
  /** Puro: lo leído debe ser un producto y lote por reponer aquí. → {p} o {error}. Sin lote leído (código SAR/GTIN) → el que vence antes. */
  function elegirPendiente(pends, leido) {
    const cands = (pends || []).filter(p => norm(p.nombre) === norm(leido && leido.nombre));
    if (!cands.length) return { error: `${(leido && leido.nombre) || 'Ese producto'} no está por reponer en esta ubicación.` };
    if (leido.lote && loteK(leido.lote) !== 'S/L') { const p = cands.find(x => x.lote === loteK(leido.lote)); return p ? { p } : { error: `El lote ${loteK(leido.lote)} no es el despachado (${cands.map(x => x.lote).join(', ')}). Deja el lote que llegó en la solicitud.` }; }
    return { p: cands[0] };
  }
  /** Puro (B.A.): con algo ya registrado en este conteo (mismo opId) no se vuelve a contar; se reintenta «Confirmar» (no duplica). */
  const puedeRecontar = (e) => !Object.keys((e && e.hechas) || {}).length;
  /** Puro (B.A.): lo leído al contar → fila nueva, la existente o {error} si el producto no tiene ficha en la zona (no se mete stock en otra bodega). */
  function filaLeida(filas, insumos, r, bodegaNombre) {
    const f = (filas || []).find(x => x.insumoId === r.insumoId || norm(x.nombre) === norm(r.nombre)); if (f) return { f };
    const en = (insumos || []).find(x => norm(x.name) === norm(r.nombre) && String(x.location || '').trim() === bodegaNombre);
    if (!en) return { error: `${r.nombre} no tiene stock en ${bodegaNombre}. Si está aquí, ingrésalo con Ubicar («No estaba en el stock») y después cuenta.` };
    return { f: { insumoId: en.id, nombre: en.name, esperado: 0, lotes: [], max: 0, contado: 0, extra: true }, nueva: true };
  }
  const idSolicitud = (bodegaId, fecha, n) => `PDU-${slug(bodegaId).toUpperCase()}-${fecha}${n > 1 ? '-' + n : ''}`;

  // ---------------- datos ----------------
  async function leerZona(bodegaId) { const f = fs(), s = await f.getDoc(f.doc(db(), 'Bodegas', bodegaId)); return s.exists() ? { id: s.id, ...s.data() } : { id: bodegaId }; }
  /** Productos ubicados en u (asignaciones + máximos). */
  async function cargarUbicacion(u) {
    const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Asignaciones_Ubicacion'), f.where('bodegaId', '==', u.bodegaId), f.limit(3000)));
    return agrupar((sn.docs || []).map(d => ({ id: d.id, ...d.data() })), u.codigo);
  }
  /** Máximo editado en la revisión del conteo (misma clave que Ubicar). */
  async function guardarMaximo(u, fila, max) {
    const f = fs(), id = UB().idMaximo(u.bodegaId, u.codigo, fila.insumoId);
    await f.setDoc(f.doc(db(), 'Asignaciones_Ubicacion', id), { modelo: 'maximo', bodegaId: u.bodegaId, codigo: u.codigo, ruta: u.ruta || u.codigo, insumoId: fila.insumoId, insumoName: fila.nombre, max: ent(max), actualizadoPor: usuario(), actualizadoEn: new Date().toISOString() }, { merge: true });
  }
  /** Ids de sobrantes de punto de uso aún pendientes para esa ubicación y producto (consulta fuera de la tx; la tx los relee). */
  async function sobrantesPendientes(u, insumoId) {
    const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Solicitudes_Ajuste'), f.where('insumoId', '==', insumoId), f.limit(200)));
    return (sn.docs || []).filter(d => { const x = d.data(); return x.origen === 'punto-de-uso' && x.status === 'pendiente' && String(x.ubicacion || '').toUpperCase() === String(u.codigo).toUpperCase() && x.bodegaId === u.bodegaId; }).map(d => d.id);
  }
  /** Un producto contado, en una transacción. → {tipo: 'consumo'|'sobrante'|'ok', q, ya?}. Sin reposición: también lo usa Ubicar
      (conteo opcional antes de dejar, 4.351) con est = {ubicacion, opId: 'ubc-<op de Ubicar>'}. */
  async function confirmarLinea(est, fila) {
    const F = fs(), D = db(), u = est.ubicacion, k = kDe(fila.insumoId), contado = ent(fila.contado), ruta = u.ruta || u.codigo;
    const refH = F.doc(D, 'Historial_Movimientos', `pdu-${est.opId}-${k}`), refAj = F.doc(D, 'Solicitudes_Ajuste', `pdu-${est.opId}-${k}`), refI = F.doc(D, 'Insumos', fila.insumoId);
    const M = MOTIVOS[fila.motivo] || MOTIVOS.consumo;
    /* B.A.: se relee qué lotes hay hoy en la ubicación (otro pudo ubicar otro lote entre medio) */
    const fresca = (await cargarUbicacion(u)).find(x => x.insumoId === fila.insumoId), ids = (fresca ? fresca.lotes : []).map(a => a.id);
    /* B.A. (4.355): un sobrante de esta ubicación y producto aún sin aprobar bloquea recontarlo (si no, al aprobar ambos se sumaría dos veces) */
    const pendAj = await sobrantesPendientes(u, fila.insumoId).catch(() => []);
    return F.runTransaction(D, async (tx) => {
      const h = await tx.get(refH), aj = await tx.get(refAj);
      if (h.exists()) { const x = h.data(); return { ya: true, tipo: x.type === 'CONSUMO_UBICACION' ? 'consumo' : 'merma', q: ent(x.quantity), esperado: ent(x.esperado), contado: ent(x.contado) }; }
      if (aj.exists()) { const x = aj.data(); return { ya: true, tipo: 'sobrante', q: ent(x.cantidad), esperado: ent(x.esperado), contado: ent(x.contado) }; }
      for (const id of pendAj) { const p = await tx.get(F.doc(D, 'Solicitudes_Ajuste', id)); if (p.exists() && p.data().status === 'pendiente') throw Object.assign(new Error(`${fila.nombre}: hay un sobrante esperando aprobación de admin (${ent(p.data().cantidad)} u.). Cuéntalo cuando lo aprueben o rechacen.`), { sobrantePendiente: true }); }
      const si = await tx.get(refI), lotes = [];
      for (const a of ids.map(id => ({ id }))) { const s = await tx.get(F.doc(D, 'Asignaciones_Ubicacion', a.id)); if (s.exists() && ent(s.data().cantidad) > 0) lotes.push({ id: a.id, lote: s.data().lote, vence: s.data().vence, cantidad: ent(s.data().cantidad) }); }
      const esperado = lotes.reduce((t, a) => t + a.cantidad, 0), d = si.exists() ? si.data() : null;
      if (fila.esperado != null && esperado !== ent(fila.esperado)) throw Object.assign(new Error(`La ubicación cambió (había ${ent(fila.esperado)} ubicadas al empezar y ahora hay ${esperado}): vuelve a contar.`), { cambio: true });
      if (contado < esperado) {
        if (!d) throw Object.assign(new Error('Ubicado sin respaldo: la ficha ya no existe.'), { sinRespaldo: true });
        if (d.controlado && !['admin', 'administrador', 'global', 'superadmin'].includes(String((document.body && document.body.dataset && document.body.dataset.userRole) || '').toLowerCase())) throw new Error(`${fila.nombre} es controlado: el consumo lo confirma un administrador.`);
        const falt = esperado - contado, plan = planFaltante(lotes, falt), T = window.SAR_Traspaso;
        const fl = Array.isArray(d.batches) && d.batches.length ? d.batches : [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }];
        const sel = plan.map(p => { const c = fl.filter(b => loteK(b.batch) === p.lote), b = c.find(x => String(x.expirationDate || '') === p.vence) || c.sort((x, y) => num(y.quantity) - num(x.quantity))[0];
          if (!b || num(b.quantity) < p.q) throw Object.assign(new Error(`Ubicado sin respaldo: el lote ${p.lote} tiene ${b ? num(b.quantity) : 0} u. en ${d.location || 'la zona'} y en la ubicación faltan ${p.q}. Revisa el stock de la zona.`), { sinRespaldo: true });
          return { clave: String(b.batch || 'S/L') + '|' + String(b.expirationDate || ''), qty: p.q }; });
        const { lotes: quedan } = T.sacarLotes({ ...d, batches: fl }, sel), fin = num(d.quantity) - falt, lim = num(d.criticalLimit || d.stock_minimo || 50);
        tx.update(refI, { quantity: fin, batches: quedan, isCritical: fin <= lim, updatedAt: F.serverTimestamp() });
        plan.forEach(p => { const a = lotes.find(x => x.id === p.id); tx.update(F.doc(D, 'Asignaciones_Ubicacion', p.id), { cantidad: a.cantidad - p.q, ultimaOp: refH.id, actualizadoPor: usuario(), actualizadoEn: new Date().toISOString() }); });
        window.SAR_Mov.registrar(tx, { ref: refH, type: M.type, efecto: 'STOCK', insumoId: fila.insumoId, idInsumoOrigen: fila.insumoId, insumoName: d.name || fila.nombre, quantity: falt, delta: -falt,
          bodegaOrigen: String(d.location || u.bodegaNombre || '').trim(), bodegaDestino: M.destino, document: `Conteo ${u.codigo}`, documento: `Conteo ${u.codigo}`, batch: plan.length === 1 ? plan[0].lote : 'MULTI-LOTE',
          lotes: plan.map(p => ({ lote: p.lote, vence: p.vence, q: p.q })), saldoAntes: num(d.quantity), saldoDespues: fin, ubicacion: u.codigo, ubicacionRuta: ruta, destinoId: u.bodegaId, opConteo: est.opId,
          motivo: M.nom, esperado, contado, ...(d.codigoSAR ? { codigoSAR: d.codigoSAR } : {}), observacion: `${M.nom} al contar ${ruta}: había ${esperado}, se contaron ${contado}` }, { f: F, db: D });
        return { tipo: M.type === 'CONSUMO_UBICACION' ? 'consumo' : 'merma', q: falt, esperado, contado };
      }
      if (contado > esperado) {
        const sob = contado - esperado, st = d ? num(d.quantity) : 0;
        tx.set(refAj, { code: `PDU-${u.codigo}`, insumoId: fila.insumoId, insumoName: (d && d.name) || fila.nombre, cantidad: sob, previousStock: st, projectedStock: st + sob,
          justificacion: `Sobrante al contar ${ruta}: había ${esperado} ubicadas y se contaron ${contado}.`, motivo: 'Sobrante al contar ubicación', observacion: String(fila.nota || '').slice(0, 300),
          status: 'pendiente', date: F.serverTimestamp(), requester: usuario(), origen: 'punto-de-uso', ubicacion: u.codigo, ubicacionRuta: ruta, bodegaId: u.bodegaId, opConteo: est.opId, esperado, contado });
        return { tipo: 'sobrante', q: sob, esperado, contado };
      }
      return { tipo: 'ok', q: 0, esperado, contado };
    });
  }
  /** Reposición: crea o actualiza la solicitud NUEVA de la zona del día. filas = [{insumoId, nombre, esperado, contado, max}] → {id, lineas} o null. */
  async function reposicion(est, filas, zona) {
    const F = fs(), D = db(), u = est.ubicacion, fecha = hoy(), z = zona || await leerZona(u.bodegaId);
    const sols = await solicitudesZona(u.bodegaId);
    const nuevas = (filas || []).filter(f => ent(f.max) > 0).map(f => ({ k: `${u.codigo}|${f.insumoId}`, f }));
    return F.runTransaction(D, async (tx) => {
      let ref = null, prev = null;
      for (let n = 1; n <= 6 && !ref; n++) { const r = F.doc(D, 'Solicitudes_Insumos', idSolicitud(u.bodegaId, fecha, n)), s = await tx.get(r); if (!s.exists() || s.data().estado === 'NUEVA') { ref = r; prev = s.exists() ? s.data() : null; } }
      if (!ref) throw new Error('Hoy ya hay varias reposiciones en preparación para esta zona.');
      const lineas = ((prev && prev.lineas) || []).slice(), items = ((prev && prev.conteo && prev.conteo.items) || []).slice();
      nuevas.forEach(({ k, f }) => {
        const q = aReponer(f.max, f.contado, pendientePedido(sols, k, ref.id)), i = lineas.findIndex(l => l.k === k), j = items.findIndex(x => x.k === k);
        const it = { k, n: f.nombre, sis: ent(f.esperado), obj: ent(f.max), contado: ent(f.contado) }; if (j >= 0) items[j] = it; else items.push(it);
        if (!q) { if (i >= 0) lineas.splice(i, 1); return; }
        const l = { nombre: f.nombre, cantidad: q, k, insumoId: f.insumoId, ubicacionId: u.codigo, ubicacion: u.ruta || u.codigo, ubicacionBodegaId: u.bodegaId };
        if (i >= 0) lineas[i] = l; else lineas.push(l);
      });
      if (!lineas.length && !prev) return null;
      const ahora = new Date().toISOString(), zn = String(z.name || u.bodegaNombre || '');
      const rc = prev && prev.reconteo ? reconteoTrasContar(prev.reconteo, u.codigo, usuario(), ahora) : null;   /* 4.355 */
      const data = { tipo: 'SOLICITUD_INSUMOS', numero: ref.id, estado: 'NUEVA', origen: 'punto-de-uso', zonaId: u.bodegaId, uid: '', requester: usuario(), solicitante: `Conteo de ${zn}`, correo: usuario(), servicio: zn,
        bodega: zn, bodegaSolicitada: zn, destino: 'bodega', bodegaRepone: String(z.abasteceNombre || ''), nota: `Reposición automática del conteo de ubicaciones (${fecha}). Bodega revisa y acepta o pide reconteo.`,
        lineas: lineas.length ? lineas : [{ nombre: 'Ubicaciones completas: sin reposición', cantidad: 0, soloConteo: true }],
        conteo: { estado: 'aplicado', fin: ahora, items }, ...(rc ? { reconteo: rc } : {}), creadoEn: (prev && prev.creadoEn) || ahora, actualizadoEn: ahora,
        historial: ((prev && prev.historial) || [{ estado: 'NUEVA', por: usuario(), en: ahora }]).concat(prev ? [{ estado: 'NUEVA', por: usuario(), en: ahora, nota: `Conteo de ${u.codigo}` }] : []) };
      tx.set(ref, data);
      return { id: ref.id, lineas: data.lineas };
    });
  }
  /** Confirma el conteo completo: cada producto en su tx y después la reposición. → {resultados, errores, solicitud} */
  async function confirmar(est) {
    const nc = sinContar(est.filas); if (nc.length) throw new Error(`Falta contar ${nc.map(f => f.nombre).join(', ')}: en «Contar y reponer» cada producto se cuenta (escribe 0 si no hay).`);
    est.hechas = est.hechas || {}; const errores = [], resultados = [];
    for (const f of est.filas) {
      const k = kDe(f.insumoId); if (est.hechas[k]) { resultados.push({ fila: f, ...est.hechas[k] }); continue; }
      try { const r = await confirmarLinea(est, { ...f, contado: ent(f.contado) }); est.hechas[k] = { tipo: r.tipo, q: r.q, esperado: r.esperado, contado: r.contado }; resultados.push({ fila: f, ...r }); if (est.guardar) est.guardar(); }
      catch (e) { errores.push({ fila: f, mensaje: (e && e.message) || String(e), sinRespaldo: !!(e && e.sinRespaldo), cambio: !!(e && e.cambio) }); }
    }
    /* B.A.: la reposición sale con las líneas ya registradas, con lo contado que quedó guardado (no lo de pantalla); un cambio de
       la ubicación no repone nada; un error de reposición no borra lo hecho (se reintenta con «Reintentar») */
    let solicitud = null, errorRepo = '';
    if (!errores.some(x => x.cambio)) {
      const filas = est.filas.filter(f => est.hechas[kDe(f.insumoId)]).map(f => { const h = est.hechas[kDe(f.insumoId)]; return { ...f, contado: h.contado, esperado: h.esperado }; });
      try { solicitud = filas.length ? await reposicion(est, filas) : null; } catch (e) { errorRepo = (e && e.message) || String(e); }
    }
    return { resultados, errores, solicitud, errorRepo };
  }
  /** Lo despachado por reponer en u. */
  async function pendientesEn(u) { return pendientesReponer(await solicitudesZona(u.bodegaId), u); }
  /** Solicitudes PDU de UNA zona que siguen abiertas para la reposición (B.A.: filtro por zona; anuladas fuera). */
  async function solicitudesZona(zonaId) {
    const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Solicitudes_Insumos'), f.where('origen', '==', 'punto-de-uso'), f.where('zonaId', '==', zonaId), f.limit(300)));
    return (sn.docs || []).map(d => ({ id: d.id, ...d.data() })).filter(s => !['ANULADA', 'RECHAZADA'].includes(s.estado));
  }
  /** Deja `qty` del pendiente p en su ubicación (movimiento + Asignación + cierre en una tx, vía Ubicar). lineaId estable = idempotente. */
  async function reponer(est, p, qty, lineaId) {
    const F = fs(), D = db(), u = est.ubicacion, q = ent(qty);
    if (!(q > 0)) throw new Error('Cantidad inválida.');
    if (q > p.pend) throw new Error(`Del lote ${p.lote} quedan ${p.pend} u. por reponer aquí.`);
    if (!p.recibido) throw new Error(`${p.nombre}: la solicitud ${p.sol} aún viene en camino. Bodega debe marcarla «Recibido» en ${u.bodegaNombre}.`);
    const sn = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('location', '==', u.bodegaNombre), F.limit(1000)));
    const ficha = (sn.docs || []).map(d => ({ id: d.id, ...d.data() })).find(x => norm(x.name) === norm(p.nombre) && (Array.isArray(x.batches) && x.batches.length ? x.batches : [{ batch: x.batch, quantity: x.quantity }]).some(b => loteK(b.batch) === p.lote && num(b.quantity) > 0));
    if (!ficha) throw new Error(`${p.nombre}: no encontré el lote ${p.lote} en el stock de ${u.bodegaNombre}.`);
    return UB().ubicarLinea({ opId: est.opId, ubicacion: u, folio: '' }, { id: lineaId, tipo: 'bodega', insumoId: ficha.id, nombre: ficha.name, lote: p.lote, vence: p.vence, qty: q, controlado: !!ficha.controlado, reponer: { solId: p.solId, li: p.li, grupo: p.grupo } });
  }

  // ---------------- 4.355: pedir reconteo (bodega) y avisos al leer la ubicación ----------------
  /** Puro: el reconteo pedido tras contar la ubicación `codigo`: la saca de la lista; sin pendientes queda «hecho». */
  function reconteoTrasContar(rc, codigo, por, en) {
    const quedan = (rc.ubicaciones || []).filter(c => String(c).toUpperCase() !== String(codigo).toUpperCase());
    if (rc.estado !== 'pedido' || quedan.length === (rc.ubicaciones || []).length) return rc;
    return { ...rc, ubicaciones: quedan, recontadas: (rc.recontadas || []).concat([{ codigo, por, en }]), ...(quedan.length ? {} : { estado: 'hecho', hechoEn: en }) };
  }
  /** Bodega pide recontar la solicitud borrador de la zona (todas sus ubicaciones o las indicadas). Solo marca la solicitud: NO toca stock. */
  async function pedirReconteo(solId, ubicaciones, nota) {
    const F = fs(), D = db(), ref = F.doc(D, 'Solicitudes_Insumos', solId);
    return F.runTransaction(D, async (tx) => {
      const s = await tx.get(ref); if (!s.exists()) throw new Error('La solicitud ya no existe.');
      const x = s.data(); if (x.origen !== 'punto-de-uso') throw new Error('Esta solicitud no viene de un conteo de ubicaciones.');
      if (x.estado !== 'NUEVA') throw new Error('Bodega ya empezó a prepararla: el reconteo se pide mientras está como borrador.');
      const todas = [...new Set(((x.conteo && x.conteo.items) || []).map(i => String(i.k || '').split('|')[0]).concat((x.lineas || []).map(l => l.ubicacionId)).filter(Boolean))];
      const pedidas = (Array.isArray(ubicaciones) && ubicaciones.length ? ubicaciones.filter(c => todas.includes(c)) : todas);
      if (!pedidas.length) throw new Error('La solicitud no tiene ubicaciones contadas.');
      const prev = x.reconteo && x.reconteo.estado === 'pedido' ? x.reconteo.ubicaciones || [] : [], ahora = new Date().toISOString();
      const rc = { estado: 'pedido', ubicaciones: [...new Set(prev.concat(pedidas))], por: usuario(), en: ahora, nota: String(nota || '').slice(0, 300) };
      tx.update(ref, { reconteo: rc, actualizadoEn: ahora, historial: (x.historial || []).concat([{ estado: 'NUEVA', por: usuario(), en: ahora, nota: `Reconteo pedido: ${pedidas.join(', ')}` }]) });
      return rc;
    });
  }
  /** Avisos al leer la ubicación: reconteo pedido por bodega y «ubicado sin respaldo» (solo lectura; no corrige nada). */
  async function avisosUbicacion(u) {
    const f = fs(), out = [];
    try { (await solicitudesZona(u.bodegaId)).filter(s => s.reconteo && s.reconteo.estado === 'pedido' && (s.reconteo.ubicaciones || []).map(c => String(c).toUpperCase()).includes(String(u.codigo).toUpperCase()))
      .forEach(s => out.push({ tipo: 'reconteo', texto: `Bodega pidió recontar esta ubicación (${s.id})${s.reconteo.nota ? ': ' + s.reconteo.nota : ''}.` })); } catch (e) { /* sin datos */ }
    try {
      const sn = await f.getDocs(f.query(f.collection(db(), 'Asignaciones_Ubicacion'), f.where('bodegaId', '==', u.bodegaId), f.limit(3000))), por = new Map();
      (sn.docs || []).map(d => ({ id: d.id, ...d.data() })).forEach(a => { if (!por.has(a.insumoId)) por.set(a.insumoId, []); por.get(a.insumoId).push(a); });
      const aqui = [...por].filter(([, l]) => l.some(a => String(a.codigo || '').toUpperCase() === String(u.codigo).toUpperCase() && ent(a.cantidad) > 0));
      for (const [id, l] of aqui) {
        const s = await f.getDoc(f.doc(db(), 'Insumos', id)), ficha = s.exists() ? s.data() : { quantity: 0, batches: [] };
        UB().sinRespaldo(ficha, l).forEach(x => out.push({ tipo: 'sinRespaldo', insumoId: id, texto: `Ubicado sin respaldo: ${ficha.name || l[0].insumoName || id}, lote ${x.lote}: ubicadas ${x.asignado} u. (${x.ubicaciones.join(', ')}) y el stock tiene ${x.stock}. Revisa el stock: no se corrige solo.` }));
      }
    } catch (e) { /* sin permiso o sin red */ }
    return out;
  }

  // ---------------- pantalla ----------------
  let est = null, insumos = [], lector = null, pends = [], ocupado = false;
  const raiz = () => document.getElementById('pdu-root');
  const nuevo = (modo, u) => ({ v: 1, modo: modo || 'contar', opId: Date.now().toString(36) + azar(6), ubicacion: u || null, filas: [], fase: 'contar', hechas: {}, res: null, sel: null });
  const guardar = () => { try { localStorage.setItem(LS, JSON.stringify(est)); } catch (e) { /* sin almacenamiento */ } };
  function leer() { try { const x = JSON.parse(localStorage.getItem(LS) || 'null'); if (x && x.v === 1 && x.opId) return x; } catch (e) { /* nada */ } return nuevo('contar'); }
  const sesionLista = () => !!((window.firebaseAuth || window.auth) && (window.firebaseAuth || window.auth).currentUser) && !!(document.body.dataset.userRole);
  /* v21.313: inventario en vivo del Visor; Firestore solo si aún no llegó y hay sesión */
  async function cargarInsumos() { let docs = window.globalInventorySnapshots && window.globalInventorySnapshots.length ? window.globalInventorySnapshots : null; if (!docs) { if (!sesionLista()) return insumos; const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(5000))); docs = sn.docs || []; } insumos = (docs || []).map(d => ({ id: d.id, ...d.data(), nombre: d.data().name })).filter(x => x.name); }
  async function alUbicacion(c) {
    let u; try { u = await UB().resolverUbicacion(c.texto || c.codigo); } catch (e) { toast('Ubicación', e.message, 'warning'); return; }
    if (est.modo === 'contar' && est.fase === 'revisar' && !est.res) { toast('Termina primero', 'Confirma o vuelve a contar esta ubicación antes de leer otra.', 'warning'); return; }
    est = nuevo(est.modo, u);
    try { if (est.modo === 'contar') est.filas = (await cargarUbicacion(u)).map(f => ({ ...f, contado: '' })); else pends = await pendientesEn(u); } catch (e) { toast('Sin datos', e.message || String(e), 'warning'); }
    est.avisos = await avisosUbicacion(u).catch(() => []);   /* 4.355 */
    guardar(); pintar();
  }
  async function alLeer(r) {
    if (!est.ubicacion) { toast('Primero la ubicación', 'Lee la etiqueta del mueble, puerta, estante o bandeja.', 'warning'); return false; }
    if (est.modo === 'reponer') {
      const x = elegirPendiente(pends, r); if (x.error) { toast('No corresponde', x.error, 'warning'); return false; }
      est.sel = { p: x.p, qty: Math.min(x.p.pend, ent(r.qty) || x.p.pend), id: 'r' + azar(8) }; guardar(); pintar(); return true;
    }
    if (est.fase !== 'contar') return false;
    const q = ent(r.qty) || 1, x = filaLeida(est.filas, insumos, r, est.ubicacion.bodegaNombre); if (x.error) { toast('No se agrega', x.error, 'warning'); return false; }
    const f = x.f; if (x.nueva) est.filas.push(f);
    f.contado = ent(f.contado) + q; guardar(); pintarLista(); return true;
  }
  function ubicHTML() {
    const u = est.ubicacion;
    return `<div class="ubr-ubic${u ? ' ubr-ubic--ok' : ''}">${u ? `<span class="ubr-paso-n" aria-hidden="true"><i class="ph-bold ph-map-pin"></i></span><div class="ubr-ubic-t"><small>Ubicación · ${esc(u.bodegaNombre)}</small><b>${esc(u.ruta)}</b><code>${esc(u.codigo)}</code></div>`
      : `<span class="ubr-paso-n" aria-hidden="true">1</span><div class="ubr-ubic-t"><b>Lee la ubicación</b><small>Pistolea la etiqueta o usa la cámara.</small></div>`}</div>${u && (est.avisos || []).length ? `<div class="pdu-avisos" role="status">${est.avisos.map(a => `<p class="act-hint pdu-aviso pdu-aviso--${a.tipo === 'reconteo' ? 'rc' : 'sr'}"><i class="ph-bold ph-${a.tipo === 'reconteo' ? 'arrow-counter-clockwise' : 'warning'}" aria-hidden="true"></i> ${esc(a.texto)}</p>`).join('')}</div>` : ''}`;
  }
  function listaContar() {
    if (!est.ubicacion) return '';
    if (est.fase === 'contar') return `<p class="act-hint">Cuenta lo que ves: pistolea cada unidad (suma 1) o escribe la cantidad. Si hay algo que no está en la lista, pistoléalo y se agrega.</p>
      ${est.filas.length ? est.filas.map((f, i) => `<div class="ubr-lin"><div class="ubr-lin-t"><b>${esc(f.nombre)}</b>${f.extra ? '<small>No estaba ubicado aquí</small>' : ''}</div>
        <div class="lc-step"><button type="button" class="btn btn-outline" data-pm="${i}" data-d="-1" aria-label="Una menos">−</button><input type="number" class="form-control lc-n" min="0" inputmode="numeric" data-cont="${i}" value="${f.contado === '' ? '' : Number(ent(f.contado))}" placeholder="?" aria-label="Contado de ${esc(f.nombre)}"><button type="button" class="btn btn-outline" data-pm="${i}" data-d="1" aria-label="Una más">+</button></div></div>`).join('')
        : '<div class="ubr-vacio"><i class="ph-bold ph-package" aria-hidden="true"></i><span>No hay productos ubicados aquí. Pistolea lo que encuentres.</span></div>'}
      <div class="ubr-pie"><span class="ubr-pie-t">${est.filas.length} producto(s)${sinContar(est.filas).length ? ` · <b>faltan ${Number(sinContar(est.filas).length)} por contar</b>` : ''}</span><button type="button" class="btn btn-primary lc-big" id="pdu-revisar"${est.filas.length && !sinContar(est.filas).length ? '' : ' disabled'}><i class="ph-bold ph-list-checks" aria-hidden="true"></i> Revisar</button></div>`;
    if (est.fase === 'revisar' && !est.res) return `<div class="pdu-tabla" role="table" aria-label="Revisión del conteo"><div class="pdu-fila pdu-fila--h" role="row"><span>Producto</span><span>Esperado</span><span>Contado</span><span>Diferencia</span><span>Máximo</span></div>
      ${est.filas.map((f, i) => { const c = ent(f.contado), d = c - ent(f.esperado); return `<div class="pdu-fila${d < 0 ? ' pdu-falta' : d > 0 ? ' pdu-sobra' : ''}" role="row"><span><b>${esc(f.nombre)}</b>${d < 0 ? `<label class="pdu-mot">Motivo<select class="form-control" data-mot="${i}">${Object.entries(MOTIVOS).map(([k, m]) => `<option value="${k}"${(f.motivo || 'consumo') === k ? ' selected' : ''}>${esc(m.nom)}</option>`).join('')}</select></label>` : d > 0 ? '<small>Sobrante: queda en revisión</small>' : ''}</span>
        <span data-l="Esperado">${Number(ent(f.esperado))}</span><span data-l="Contado">${Number(c)}</span><span data-l="Diferencia"><b>${d > 0 ? '+' : ''}${Number(d)}</b></span><span data-l="Máximo"><input type="number" class="form-control pdu-max" min="0" inputmode="numeric" data-max="${i}" value="${Number(ent(f.max)) || ''}" aria-label="Máximo de ${esc(f.nombre)}"></span></div>`; }).join('')}</div>
      <div class="ubr-pie">${puedeRecontar(est) ? '<button type="button" class="btn btn-outline" id="pdu-volver">Volver a contar</button>' : ''}<button type="button" class="btn btn-primary lc-big" id="pdu-confirmar"><i class="ph-bold ph-check" aria-hidden="true"></i> Confirmar</button></div>`;
    const r = est.res || { resultados: [], errores: [] };
    return `<div class="ubr-res" role="status"><i class="ph-bold ph-check-circle" aria-hidden="true"></i><b>Conteo de ${esc(est.ubicacion.ruta)} confirmado</b></div>
      ${r.resultados.filter(x => x.tipo !== 'ok').map(x => `<div class="ubr-lin"><div class="ubr-lin-t"><b>${esc(x.fila.nombre)}</b><small>${x.tipo === 'consumo' ? `Consumo: ${Number(x.q)} u.` : x.tipo === 'merma' ? `Baja (${esc((MOTIVOS[x.fila.motivo] || MOTIVOS.consumo).nom)}): ${Number(x.q)} u.` : `Sobrante de ${Number(x.q)} u.: solicitud de ajuste pendiente`}</small></div></div>`).join('')}
      ${r.errores.map(x => `<div class="ubr-lin pdu-falta"><div class="ubr-lin-t"><b>${esc(x.fila.nombre)}${x.sinRespaldo ? ' · ubicado sin respaldo' : ''}</b><small>${esc(x.mensaje)}</small></div></div>`).join('')}
      ${r.errorRepo ? `<div class="ubr-lin pdu-falta"><div class="ubr-lin-t"><b>La reposición no se guardó</b><small>${esc(r.errorRepo)} · Presiona «Reintentar» (no duplica).</small></div></div>` : ''}
      ${r.solicitud ? `<div class="pdu-sol"><b>Reposición en borrador · ${esc(r.solicitud.id)}</b><small>Bodega la revisa y la acepta o pide reconteo.</small><ul>${r.solicitud.lineas.map(l => `<li>${esc(l.nombre)} · ${Number(ent(l.cantidad))} u.${l.ubicacionId ? ' → ' + esc(l.ubicacionId) : ''}</li>`).join('')}</ul></div>` : ''}
      <div class="ubr-pie">${r.errores.length || r.errorRepo ? '<button type="button" class="btn btn-primary" id="pdu-confirmar">Reintentar (no duplica)</button>' : ''}<button type="button" class="btn btn-outline lc-big" id="pdu-otra">Contar otra ubicación</button></div>`;
  }
  function listaReponer() {
    if (!est.ubicacion) return '';
    const s = est.sel;
    return `${s ? `<div class="pdu-sel"><b>${esc(s.p.nombre)}</b><small>Lote ${esc(s.p.lote)}${s.p.vence ? ' · vence ' + esc(s.p.vence) : ''} · ${esc(s.p.sol)} · quedan ${Number(s.p.pend)} u.</small>
        <div class="lc-uni"><span>¿Cuántas dejas aquí?</span><input type="number" class="form-control lc-n" min="1" max="${Number(s.p.pend)}" inputmode="numeric" id="pdu-q" value="${Number(ent(s.qty))}" aria-label="Unidades"></div>
        <div class="ubr-pie"><button type="button" class="btn btn-outline" id="pdu-sel-x">Cancelar</button><button type="button" class="btn btn-primary lc-big" id="pdu-reponer"><i class="ph-bold ph-arrow-line-down" aria-hidden="true"></i> Reponer</button></div></div>` : ''}
      ${pends.length ? `<p class="act-hint">Por reponer aquí. Pistolea el producto (caja, unidad o código) que vas dejando:</p>${pends.map(p => `<div class="ubr-lin"><div class="ubr-lin-t"><b>${esc(p.nombre)}</b><small>Lote ${esc(p.lote)} · ${esc(p.sol)}${p.recibido ? '' : ' · en camino'}</small></div><span class="ubr-hecho${p.recibido ? '' : ' ubr-pend'}">${Number(p.pend)} u.</span></div>`).join('')}`
        : '<div class="ubr-vacio"><i class="ph-bold ph-check" aria-hidden="true"></i><span>Nada por reponer en esta ubicación.</span></div>'}`;
  }
  function pintarLista() { const el = document.getElementById('pdu-lista'); if (el) el.innerHTML = est.modo === 'reponer' ? listaReponer() : listaContar(); }   // guardian-ok: listaContar/listaReponer escapan cada dato
  function pintar() {
    const el = raiz(); if (!el) return;
    el.innerHTML = `<div class="ubr pdu"><div class="pdu-modos" role="tablist"><button type="button" role="tab" class="btn ${est.modo === 'contar' ? 'btn-primary' : 'btn-outline'}" data-modo="contar" aria-selected="${est.modo === 'contar'}"><i class="ph-bold ph-hash" aria-hidden="true"></i> Contar ubicación</button><button type="button" role="tab" class="btn ${est.modo === 'reponer' ? 'btn-primary' : 'btn-outline'}" data-modo="reponer" aria-selected="${est.modo === 'reponer'}"><i class="ph-bold ph-arrow-line-down" aria-hidden="true"></i> Reponer</button></div><!-- guardian-ok: solo booleanos y clases fijas -->
      <div class="ubr-izq">${ubicHTML()}<!-- guardian-ok: ubicHTML escapa cada dato --><div id="pdu-lector"></div><button type="button" class="btn btn-outline lc-big ubr-cam" id="pdu-cam"><i class="ph-bold ph-camera" aria-hidden="true"></i> Abrir cámara</button></div>
      <div class="ubr-der"><div class="ubr-lista" id="pdu-lista" aria-live="polite"></div></div></div>`;   // guardian-ok: ubicHTML escapa cada dato
    lector = LC() ? LC().montar(el.querySelector('#pdu-lector'), { placeholder: est.ubicacion ? 'Pistolea el producto…' : 'Pistolea la etiqueta de la ubicación…', alLeer, alUbicacion, sinCantidad: true, camaraLibre: true, productos: () => insumos }) : null;
    pintarLista();
  }
  async function irConfirmar(btn) {
    if (ocupado) return; ocupado = true; if (btn) btn.disabled = true; guardar();
    const P = window.SAR_Progreso, pr = P && P.iniciar ? P.iniciar('Confirmando el conteo…', [est.ubicacion.ruta]) : null;
    try {
      for (const f of est.filas) if (f.maxEditado) { await guardarMaximo(est.ubicacion, f, f.max); delete f.maxEditado; }
      est.guardar = guardar; est.res = await confirmar(est); delete est.guardar;
      if (pr) { if (est.res.errores.length || est.res.errorRepo) pr.error(); else pr.listo('Conteo confirmado'); }
    } catch (e) { if (pr) pr.error(); toast('No se confirmó', (e && e.message) || String(e), 'error'); }
    finally { delete est.guardar; ocupado = false; guardar(); pintarLista(); }
  }
  async function irReponer(btn) {
    if (ocupado || !est.sel) return; ocupado = true; if (btn) btn.disabled = true;
    const s = est.sel, inp = document.getElementById('pdu-q'); s.qty = ent(inp ? inp.value : s.qty); guardar();
    try { const r = await reponer(est, s.p, s.qty, s.id); toast(r.ya ? 'Ya estaba repuesto' : 'Repuesto', `${s.p.nombre} · ${s.qty} u. en ${est.ubicacion.ruta}`, 'success'); est.sel = null; pends = await pendientesEn(est.ubicacion); }
    catch (e) { toast('No se repuso', (e && e.message) || String(e), 'error'); }
    finally { ocupado = false; guardar(); pintarLista(); }
  }
  function enlazar(el) {
    if (el.dataset.ok) return; el.dataset.ok = '1';
    el.addEventListener('click', (e) => {
      const q = (s) => e.target.closest(s);
      const m = q('[data-modo]'); if (m) { if (m.dataset.modo !== est.modo) { const u = est.ubicacion && (est.fase !== 'revisar' || est.res) ? est.ubicacion : null; est = nuevo(m.dataset.modo, null); guardar(); pintar(); if (u) alUbicacion({ codigo: u.codigo, texto: u.codigo }); } return; }
      if (q('#pdu-cam')) { if (lector && lector.camara) lector.camara(); return; }
      const pm = q('[data-pm]'); if (pm) { const f = est.filas[Number(pm.dataset.pm)]; if (f) { f.contado = Math.max(0, ent(f.contado) + Number(pm.dataset.d)); guardar(); pintarLista(); } return; }
      if (q('#pdu-revisar')) { const nc = sinContar(est.filas); if (nc.length) { toast('Falta contar', `${nc.map(f => f.nombre).join(', ')}: cuenta cada producto (escribe 0 si no hay).`, 'warning'); return; } est.fase = 'revisar'; guardar(); pintarLista(); return; }
      if (q('#pdu-volver')) { if (!puedeRecontar(est)) { toast('Ya se registró parte del conteo', 'Presiona «Confirmar» de nuevo (no duplica).', 'warning'); return; } est.fase = 'contar'; guardar(); pintarLista(); return; }
      if (q('#pdu-confirmar')) { irConfirmar(q('#pdu-confirmar')); return; }
      if (q('#pdu-otra')) { est = nuevo('contar'); guardar(); pintar(); return; }
      if (q('#pdu-sel-x')) { est.sel = null; guardar(); pintarLista(); return; }
      if (q('#pdu-reponer')) irReponer(q('#pdu-reponer'));
    });
    /* 4.351: «Revisar» se habilita en vivo cuando cada producto tiene su conteo (sin repintar: no se pierde el foco) */
    el.addEventListener('input', (e) => { const t = e.target, d = t.dataset || {}; if (d.cont === undefined) return; const f = est.filas[Number(d.cont)]; if (!f) return;
      f.contado = t.value === '' ? '' : ent(t.value); const b = document.getElementById('pdu-revisar'); if (b) b.disabled = !est.filas.length || !!sinContar(est.filas).length; });
    el.addEventListener('change', (e) => {
      const t = e.target, d = t.dataset || {};
      if (d.cont !== undefined) { const f = est.filas[Number(d.cont)]; if (f) { f.contado = t.value === '' ? '' : ent(t.value); guardar(); } return; }
      if (d.mot !== undefined) { const f = est.filas[Number(d.mot)]; if (f) { f.motivo = t.value; guardar(); } return; }
      if (d.max !== undefined) { const f = est.filas[Number(d.max)]; if (f) { f.max = ent(t.value); f.maxEditado = true; guardar(); } }
    });
  }
  async function abrir() {
    const el = raiz(); if (!el) return;
    est = leer(); pintar(); enlazar(el);
    cargarInsumos().catch(() => { if (sesionLista()) toast('Sin datos', 'No pude leer el stock. Revisa la conexión.', 'warning'); });
    if (est.modo === 'reponer' && est.ubicacion) { try { pends = await pendientesEn(est.ubicacion); pintarLista(); } catch (e) { /* sin red */ } }
    if (lector) lector.foco();
  }
  function iniciar() {
    if (!document.getElementById) return;
    const en = () => window.location && window.location.hash === '#view-punto-uso';
    const ir = () => { const esperar = (k) => { if (window.firebaseFirestore && window.firebaseDb) abrir(); else if (k < 40) setTimeout(() => esperar(k + 1), 300); }; esperar(0); };
    window.addEventListener('hashchange', () => { if (en()) ir(); });
    if (en()) setTimeout(ir, 300);
    document.querySelectorAll('.menu-item[data-target="view-punto-uso"]').forEach(m => m.addEventListener('click', () => setTimeout(ir, 80)));
  }
  if (typeof document !== 'undefined' && document.readyState) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar(); }

  const api = { abrir, MOTIVOS, sinContar, planFaltante, agrupar, aReponer, pendientePedido, pendientesReponer, elegirPendiente, idSolicitud, puedeRecontar, filaLeida, solicitudesZona, cargarUbicacion, guardarMaximo, confirmarLinea, confirmar, reposicion, pendientesEn, reponer, nuevo, pedirReconteo, reconteoTrasContar, avisosUbicacion };
  window.SAR_PuntoUso = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
