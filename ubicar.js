/* ==========================================================================
   UBICAR (v21.307, DECISIONES 4.344) — Movimientos → «Ubicar» (y acceso del teléfono «Ubicar»).
   window.SAR_Ubicar = { abrir, ubicar, ubicarLinea, agregarLinea, … , marcarExistencias, asignacionesDe }

   Teléfono primero (también PC con pistola):
     1) «Lee la ubicación» (pistola o Abrir cámara): queda fija arriba con su ruta. Leer otra la cambia (avisa si hay lista).
     2) «Lee el producto»: BUL/UNI → producto, lote, bodega y cantidad de la caja; código SAR/MP/GTIN o búsqueda por nombre →
        se elige lote y bodega de origen (FEFO, todas las bodegas con stock) o «No estaba en el stock» (regularización).
        Mismo producto + lote + origen suma; cantidad editable; quitar con deshacer.
     3) «Ubicar»: cada línea en SU transacción (stock + historial + asignación juntos, AGENTS.md regla 7):
        · desde una bodega con stock → traspaso TRA (folio uno por operación) hacia la bodega/zona de la ubicación con `ubicacion`;
          si ya estaba en esa bodega, solo se ubica (movimiento informativo UBICACION, sin cambio de stock);
        · «No estaba en el stock» → REGULARIZACION (REG) con el criterio de Regularización: lo ratificado no suma, solo el excedente.
        · Asignaciones_Ubicacion/{ub_<bodega>__<código>__<insumoId>__<lote>} (id fijo por producto+lote+ubicación) suma la cantidad.
     Idempotente: opId persistente (localStorage) + id estable por línea → Historial_Movimientos/ubic-<opId>-<línea>. Doble clic,
     corte de señal o quitar/agregar líneas tras un corte no duplican ni pierden. Controlados: solo administradores.
     Conteo opcional antes de dejar (v21.316, DECISIONES 4.351): si el producto ya está ubicado aquí (con máximo) la línea ofrece
     «¿Cuántas hay ahora?». Vacío = como siempre. Lleno = al «Ubicar» primero se registra ese conteo con SAR_PuntoUso.confirmarLinea
     (faltante → CONSUMO_UBICACION FEFO; sobrante → ajuste pendiente; relee «la ubicación cambió»; idempotente) SIN reposición, y
     después se ubica lo que se deja. En «Contar y reponer» contar sigue siendo obligatorio.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const ent = (v) => Math.max(0, Math.floor(num(v)));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const normBod = (t) => norm(t).replace(/\s+sar$/, '').trim();
  const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const loteK = (l) => String(l == null || l === '' ? 'S/L' : l).trim().toUpperCase();
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
  const usuario = () => (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || 'Usuario';
  const rol = () => String((document.body && document.body.dataset && document.body.dataset.userRole) || '').toLowerCase();
  const ROLES_ADMIN = ['admin', 'administrador', 'global', 'superadmin'];
  const esAdmin = (r) => ROLES_ADMIN.includes(String(r == null ? rol() : r).toLowerCase());
  const U = () => window.SAR_Ubicaciones, LC = () => window.SAR_LectorCodigos, B = () => window.SAR_Bultos;
  const LS = 'sar_ubicar_v1';
  const azar = (n) => { let x = ''; const A = '0123456789abcdefghjkmnpqrstvwxyz'; try { const a = new Uint8Array(n); crypto.getRandomValues(a); a.forEach(v => { x += A[v % 32]; }); } catch (e) { for (let i = 0; i < n; i++) x += A[Math.floor(Math.random() * 32)]; } return x; };

  // ---------------- lógica pura ----------------
  const lotesDe = (d) => (Array.isArray(d.batches) && d.batches.length ? d.batches.map(b => ({ ...b })) : (num(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : []));
  /** Id fijo de la asignación: producto (ficha) + lote + ubicación. */
  const idAsignacion = (bodegaId, codigo, insumoId, lote) => `ub_${slug(bodegaId)}__${String(codigo).toUpperCase()}__${String(insumoId).replace(/[/\s]/g, '_').slice(0, 120)}__${slug(loteK(lote)) || 'sl'}`;
  /** Id fijo del máximo (4.346): producto (ficha) + ubicación; doc modelo 'maximo' en Asignaciones_Ubicacion (sin cantidad ni lote). */
  const idMaximo = (bodegaId, codigo, insumoId) => `mx_${slug(bodegaId)}__${String(codigo).toUpperCase()}__${String(insumoId).replace(/[/\s]/g, '_').slice(0, 120)}`;
  /** Clave para sumar lecturas: mismo producto + lote + origen (y misma caja si vino de una etiqueta). */
  const claveLinea = (l) => [l.tipo, l.tipo === 'regulariza' ? norm(l.nombre) : l.insumoId, loteK(l.lote), l.tipo === 'regulariza' ? String(l.vence || '') : '', l.caja ? l.caja.folio : ''].join('|');
  /** Puro: agrega una lectura a la lista; si ya está (misma clave y sin ubicar), suma. Devuelve {lineas, linea, sumada}. */
  function agregarLinea(lineas, nueva, hechas) {
    const l0 = { ...nueva, qty: Math.max(1, ent(nueva.qty) || 1) }, k = claveLinea(l0), h = hechas || {};
    const ex = (lineas || []).find(x => !h[x.id] && !x.intentada && claveLinea(x) === k);   /* B.A.: una línea ya intentada (posible corte) no cambia */
    if (ex) return { lineas: lineas.map(x => (x === ex ? { ...x, qty: ent(x.qty) + l0.qty } : x)), linea: { ...ex, qty: ent(ex.qty) + l0.qty }, sumada: true };
    const linea = { ...l0, id: l0.id || 'l' + azar(8) };
    return { lineas: (lineas || []).concat([linea]), linea, sumada: false };
  }
  /** Puro: filas de stock de un producto en todas las bodegas, FEFO (vence primero arriba; sin fecha al final). */
  function filasStock(docs) {
    const out = [];
    (docs || []).forEach(d => { if (d.status === 'CUARENTENA' || /^en tr[aá]nsito$/i.test(String(d.location || '').trim())) return;
      lotesDe(d).forEach(b => { if (num(b.quantity) > 0) out.push({ insumoId: d.id, bodega: String(d.location || '').trim() || 'Sin bodega', lote: String(b.batch || 'S/L'), vence: String(b.expirationDate || ''), disp: num(b.quantity) }); }); });
    const v = (x) => (/^\d{4}-\d{2}/.test(x.vence) ? x.vence : '9999');
    return out.sort((a, b) => v(a).localeCompare(v(b)) || b.disp - a.disp);
  }
  const ratificar = (contado, pend) => { const R = window.SAR_Regularizacion; if (R && R.calcularRatificacionYExcedente) return R.calcularRatificacionYExcedente(contado, pend); const c = ent(contado), p = ent(pend), r = Math.min(c, p); return { cantidad_contada: c, cantidad_ratificada: r, cantidad_excedente: c - r }; };
  const rutaCorta = (u) => String((u && (u.ruta || u.codigo)) || '');
  /** Puro: texto del resultado. */
  const resumen = (n, u) => `${n} producto${n === 1 ? '' : 's'} ubicado${n === 1 ? '' : 's'} en ${rutaCorta(u)}`;
  const esCorte = (e) => /unavailable|deadline|network|offline|timeout|cort/i.test(String((e && (e.code || '')) + ' ' + (e && e.message)));

  // ---------------- datos ----------------
  /** Lo leído → ubicación {bodegaId, bodegaNombre, codigo, ruta, rutaTxt}. Lanza si no existe o está archivada. */
  async function resolverUbicacion(texto) {
    const p = U() && U().parseCodigo(texto); if (!p) throw new Error('No es la etiqueta de una ubicación.');
    const f = fs(), D = db(), sn = await f.getDocs(f.collection(D, 'Bodegas')), cands = [];
    sn.forEach(d => { const x = d.data(); if ((p.bodegaId && d.id === p.bodegaId) || (!p.bodegaId && String(x.prefijo || '').toUpperCase() === p.prefijo)) cands.push({ id: d.id, ...x }); });
    for (const b of cands) {
      const su = await f.getDoc(f.doc(f.collection(D, 'Bodegas', b.id, 'Ubicaciones'), p.codigo)); if (!su.exists()) continue;
      const u = su.data(); if (u.archivada === true || u.activo === false) throw new Error(`${p.codigo} está archivada (se quitó en Bodegas → Ubicaciones y etiquetas).`);
      if (b.isActive === false) throw new Error(`La bodega ${b.name} está inactiva.`);
      const bodegaNombre = String(b.name || '').trim().replace(/\s+/g, ' ');
      return { bodegaId: b.id, bodegaNombre, codigo: p.codigo, ruta: u.ruta || p.codigo, rutaTxt: U().rutaLegible(bodegaNombre, { ruta: u.ruta || p.codigo }) };
    }
    throw new Error(`No encontré la ubicación ${p.codigo}. Revisa en Bodegas → Ubicaciones y etiquetas.`);
  }
  /** Ficha del producto en la bodega de llegada (nunca una en CUARENTENA), o el id nuevo (mismo criterio que Transferencias). */
  async function buscarDestino(F, D, d0, hasta, prefijoId) {
    const libre = (q) => (q.docs || []).find(x => x.data().status !== 'CUARENTENA');
    let x = libre(await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('name', '==', d0.name), F.where('location', '==', hasta), F.limit(10))));
    if (!x && d0.codigoMP) x = libre(await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('codigoMP', '==', d0.codigoMP), F.where('location', '==', hasta), F.limit(10))));
    if (x) return F.doc(D, 'Insumos', x.id);
    const base = `${prefijoId || 'tras'}_${slug(d0.name)}__${slug(hasta)}`; let ref = F.doc(D, 'Insumos', base);
    for (let n = 2; n < 6; n++) { const sn = await F.getDoc(ref); if (!sn.exists() || sn.data().status !== 'CUARENTENA') break; ref = F.doc(D, 'Insumos', `${base}_${n}`); }
    return ref;
  }
  /** Lo ya asignado de ese lote de esa ficha en esa bodega. Se llama DENTRO del callback de la transacción: cada reintento relee. */
  async function asignadoLote(F, D, insumoId, bodegaId, lote) {
    const sn = await F.getDocs(F.query(F.collection(D, 'Asignaciones_Ubicacion'), F.where('insumoId', '==', insumoId), F.limit(500))); let t = 0;
    (sn.docs || []).forEach(x => { const a = x.data(); if (a.bodegaId === bodegaId && loteK(a.lote) === loteK(lote)) t += ent(a.cantidad); });
    return t;
  }
  /** Unidades del producto en esa ubicación, sin contar la asignación `excluir` (para proponer el máximo). */
  async function enUbicacion(F, D, insumoId, u, excluir) {
    const sn = await F.getDocs(F.query(F.collection(D, 'Asignaciones_Ubicacion'), F.where('insumoId', '==', insumoId), F.limit(500))); let t = 0;
    (sn.docs || []).forEach(x => { const a = x.data(); if (x.id !== excluir && a.modelo !== 'maximo' && a.bodegaId === u.bodegaId && String(a.codigo || '').toUpperCase() === String(u.codigo).toUpperCase()) t += ent(a.cantidad); });
    return t;
  }
  /** «Reponer» (4.346): la línea despachada de la solicitud (l.reponer = {solId, li, grupo}) baja su pendiente. Lanza si ya no queda. */
  function cerrarPorReponer(ssol, l, q) {
    if (!ssol.exists()) throw new Error('La solicitud de reposición ya no existe.');
    const s = ssol.data(), ls = (s.lineas || []).map(x => ({ ...x })), x = ls[l.reponer.li];
    const sel = x && (x.seleccion || []).find(z => `${z.insumoId}|${z.clave}` === l.reponer.grupo);
    if (!sel || !(x.movidos || []).includes(l.reponer.grupo)) throw new Error(`${l.nombre}: esa línea de la solicitud no está despachada.`);
    const rep = { ...(x.repuesto || {}) }, queda = ent(sel.qty) - ent(rep[l.reponer.grupo]);
    if (q > queda) throw new Error(`${l.nombre}: del lote ${loteK(sel.lote)} quedan ${queda} u. por reponer aquí (pediste ${q}).`);
    rep[l.reponer.grupo] = ent(rep[l.reponer.grupo]) + q; x.repuesto = rep; ls[l.reponer.li] = x;
    return { lineas: ls, repuestoEn: new Date().toISOString() };
  }
  const histRef = (F, D, est, l) => F.doc(D, 'Historial_Movimientos', `ubic-${est.opId}-${l.id}`);
  function asignacionDoc(prev, u, insumoId, l, q, extra) {
    const a = prev || {};
    return { bodegaId: u.bodegaId, codigo: u.codigo, ruta: u.ruta || u.codigo, insumoId, insumoName: l.nombre, lote: loteK(l.lote), vence: String(l.vence || a.vence || ''), cantidad: ent(a.cantidad) + q,
      modelo: 'insumo-lote', ultimaOp: extra.histId, actualizadoPor: usuario(), actualizadoEn: new Date().toISOString() };
  }
  // ---------------- 4.355 (fase 2): las salidas bajan la Asignación; alerta «ubicado sin respaldo» ----------------
  /** Ids de asignaciones con cantidad de esas fichas. FUERA de la tx (Firestore no consulta dentro); la tx relee cada doc. → {insumoId: [ids]} */
  async function idsAsignaciones(insumoIds) {
    const F = fs(), D = db(), out = {};
    const ids = [...new Set((insumoIds || []).filter(Boolean))]; ids.forEach(id => { out[id] = []; });
    await Promise.all(ids.map(async id => {   /* 4.359: todas las fichas a la vez (antes, una tras otra) */
      try { const sn = await F.getDocs(F.query(F.collection(D, 'Asignaciones_Ubicacion'), F.where('insumoId', '==', id), F.limit(200))); (sn.docs || []).forEach(x => { const a = x.data(); if (a.modelo !== 'maximo' && ent(a.cantidad) > 0) out[id].push(x.id); }); } catch (e) { /* sin permiso o sin red: la salida sigue sin tocar ubicaciones */ }
    }));
    return out;
  }
  /** Zona de uso (Enfermería, Estación, Sala…: todo su stock está ubicado). B.A.: solo ahí la baja automática por FEFO. */
  const esZonaUso = (b) => !!b && ['uso', 'stock_turno'].includes(String(b.type || b.tipoZona || '').toLowerCase());
  /** En la tx, fase de LECTURA (antes de toda escritura). Lee también la bodega de cada asignación (zonaUso). → [{id, ref, codigo, bodegaId, lote, vence, cantidad, zonaUso, …}] */
  async function leerAsignacionesTx(tx, ids) {
    const F = fs(), D = db(), out = [], bods = new Map();
    /* 4.359: lecturas en paralelo (mismo resultado y orden) */
    const sns = await Promise.all((ids || []).map(id => { const ref = F.doc(D, 'Asignaciones_Ubicacion', id); return tx.get(ref).then(s => ({ id, ref, s })); }));
    sns.forEach(({ id, ref, s }) => { if (s.exists() && ent(s.data().cantidad) > 0) out.push({ ...s.data(), id, ref, cantidad: ent(s.data().cantidad) }); });
    await Promise.all([...new Set(out.map(a => a.bodegaId))].map(async bid => { const b = bid ? await tx.get(F.doc(D, 'Bodegas', String(bid))) : null; bods.set(bid, esZonaUso(b && b.exists() ? b.data() : null)); }));
    out.forEach(a => { a.zonaUso = bods.get(a.bodegaId); });
    return out;
  }
  /** Puro: de qué asignaciones sale cada salida. salidas = [{lote, vence?, q}]; pref = ubicación que indicó el usuario (va primero).
      Si no indicó: la del lote que vence antes (FEFO por asignación), SOLO en zonas de uso (B.A.: en una bodega normal con parte del
      stock sin ubicar, la salida pudo salir del estante general; ahí solo baja la ubicación indicada). Nunca más de lo asignado (el resto salió de stock sin ubicar).
      Descuenta en `asigs` para que varias salidas de la misma tx no se pisen. → [{id, codigo, lote, q}] */
  function planBajaAsignacion(asigs, salidas, pref) {
    const out = [], p = String(pref || '').toUpperCase();
    (salidas || []).forEach(s => {
      let f = ent(s.q); if (!f) return;
      const cand = (asigs || []).filter(a => ent(a.cantidad) > 0 && (a.zonaUso || (p && String(a.codigo || '').toUpperCase() === p)) && (s.lote == null || s.lote === '' || loteK(a.lote) === loteK(s.lote)))
        .sort((a, b) => (String(b.codigo || '').toUpperCase() === p) - (String(a.codigo || '').toUpperCase() === p) || String(a.vence || '9999').localeCompare(String(b.vence || '9999')) || String(a.codigo || '').localeCompare(String(b.codigo || '')));
      cand.forEach(a => { if (f <= 0) return; const q = Math.min(f, ent(a.cantidad)); a.cantidad = ent(a.cantidad) - q; f -= q; out.push({ id: a.id, codigo: a.codigo, ruta: a.ruta || a.codigo, lote: loteK(a.lote), q }); });
    });
    return out;
  }
  /** En la tx, fase de ESCRITURA: baja las asignaciones de las salidas. → [{codigo, ruta, lote, q}] para el movimiento (`ubicaciones`). */
  function bajarAsignacionesTx(tx, asigs, salidas, o) {
    const plan = planBajaAsignacion(asigs, salidas, o && o.ubicacion), ahora = new Date().toISOString();
    [...new Set(plan.map(x => x.id))].forEach(id => { const a = asigs.find(x => x.id === id); tx.update(a.ref, { cantidad: ent(a.cantidad), ultimaOp: (o && o.op) || '', actualizadoPor: usuario(), actualizadoEn: ahora }); });
    return plan.map(({ codigo, ruta, lote, q }) => ({ codigo, ruta, lote, q }));
  }
  /** Sobrante de un conteo de ubicación aprobado (Solicitudes_Ajuste de punto de uso): LECTURA en la tx. sol = datos de la solicitud. */
  async function leerSobranteTx(tx, sol, insumoId, lote) {
    if (!sol || sol.origen !== 'punto-de-uso' || !sol.ubicacion || !sol.bodegaId) return null;
    const F = fs(), D = db(), ref = F.doc(D, 'Asignaciones_Ubicacion', idAsignacion(sol.bodegaId, sol.ubicacion, insumoId, lote)), s = await tx.get(ref);
    return { ref, prev: s.exists() ? s.data() : null, u: { bodegaId: sol.bodegaId, codigo: String(sol.ubicacion).toUpperCase(), ruta: (s.exists() && s.data().ruta) || sol.ubicacionRuta || sol.ubicacion }, insumoId, nombre: sol.insumoName || '' };
  }
  /** …y ESCRITURA: suma q a la asignación de esa ubicación y lote. */
  function sumarSobranteTx(tx, x, l, q, op) { if (x && ent(q) > 0) tx.set(x.ref, asignacionDoc(x.prev, x.u, x.insumoId, { nombre: x.nombre, lote: l.lote, vence: l.vence }, ent(q), { histId: op || '' })); }
  /** Puro: lotes de una ficha con más ubicado que stock. asigs = asignaciones de esa ficha (cualquier ubicación). Lo reservado por actas
      sin confirmar sigue en el estante: cuenta como respaldo. → [{lote, asignado, stock, ubicaciones: [código]}] */
  function sinRespaldo(ficha, asigs) {
    if (!ficha) return [];
    const st = new Map(); lotesDe(ficha).forEach(b => st.set(loteK(b.batch), (st.get(loteK(b.batch)) || 0) + num(b.quantity)));
    const asg = new Map(); (asigs || []).filter(a => a.modelo !== 'maximo' && ent(a.cantidad) > 0).forEach(a => { const k = loteK(a.lote), x = asg.get(k) || { t: 0, c: [] }; x.t += ent(a.cantidad); x.c.push(a.codigo); asg.set(k, x); });
    let holgura = num(ficha.reservado); const out = [];
    [...asg].forEach(([lote, x]) => { const s = st.get(lote) || 0; let exceso = x.t - s; if (exceso > 0 && holgura > 0) { const h = Math.min(holgura, exceso); holgura -= h; exceso -= h; } if (exceso > 0) out.push({ lote, asignado: x.t, stock: s, ubicaciones: x.c }); });
    return out;
  }
  /** Una línea, en una transacción. → {ya?, folio, tipo}. */
  async function ubicarLinea(est, l, opc) {
    const F = fs(), D = db(), u = est.ubicacion, q = ent(l.qty), o = opc || {};
    if (!u || !u.codigo) throw new Error('Falta la ubicación.');
    if (!(q > 0)) throw new Error('Cantidad inválida.');
    if (l.controlado && !esAdmin(o.rol)) throw new Error(`${l.nombre} es controlado: solo un administrador puede ubicarlo.`);
    const refH = histRef(F, D, est, l), histId = refH.id, ruta = u.ruta || u.codigo;
    if (l.tipo === 'regulariza') return regularizar(F, D, est, l, q, refH, o);
    const refO = F.doc(D, 'Insumos', l.insumoId), s0 = await F.getDoc(refO);
    if (!s0.exists()) { const h = await F.getDoc(refH); if (h.exists()) return { ya: true, folio: h.data().document || '' }; throw new Error(`${l.nombre}: la ficha de origen ya no existe.`); }
    const d0 = s0.data(), misma = normBod(d0.location) === normBod(u.bodegaNombre);
    const refD = misma ? refO : await buscarDestino(F, D, d0, u.bodegaNombre);
    const refA = F.doc(D, 'Asignaciones_Ubicacion', idAsignacion(u.bodegaId, u.codigo, refD.id, l.lote));
    /* 4.346: máximo por producto y ubicación (lo cargado, o el escrito en la línea) y cierre de lo «por reponer» de una solicitud */
    const refMx = l.reponer ? null : F.doc(D, 'Asignaciones_Ubicacion', idMaximo(u.bodegaId, u.codigo, refD.id));
    const otrosLotes = refMx ? await enUbicacion(F, D, refD.id, u, refA.id) : 0;
    const refSol = l.reponer ? F.doc(D, 'Solicitudes_Insumos', l.reponer.solId) : null;
    return F.runTransaction(D, async (tx) => {
      const h = await tx.get(refH); if (h.exists()) return { ya: true, folio: h.data().document || '' };
      const smx = refMx ? await tx.get(refMx) : null, ssol = refSol ? await tx.get(refSol) : null;
      const cierre = ssol ? cerrarPorReponer(ssol, l, q) : null;
      const so = await tx.get(refO); if (!so.exists()) throw new Error(`${l.nombre}: la ficha de origen ya no existe.`);
      const sd = misma ? so : await tx.get(refD), sa = await tx.get(refA);
      const ctr = !misma && !est.folio && window.SAR_Folio ? await window.SAR_Folio.leer(tx, 'TRA') : null;
      const cajasW = l.caja && l.caja.folio && B() && B().leerCajasTx ? await B().leerCajasTx(tx, F, D, [{ folio: l.caja.folio, qty: q }], { ref: histId, destino: u.bodegaNombre, directo: true, destinoInsumoId: refD.id, ubicacionDestino: { codigo: u.codigo, ruta } }) : null;
      const d = so.data();
      if (d.status === 'CUARENTENA') throw new Error(`${l.nombre} está en CUARENTENA: no se puede mover.`);
      if (/^en tr[aá]nsito$/i.test(String(d.location || '').trim())) throw new Error(`${l.nombre} está «En tránsito»: recíbelo primero en su bodega.`);
      if (d.controlado && !esAdmin(o.rol)) throw new Error(`${l.nombre} es controlado: solo un administrador puede ubicarlo.`);
      if (!misma) {
        if (window.SAR_Reservas && typeof window.SAR_Reservas.validarConsumoContraReserva === 'function') {
          window.SAR_Reservas.validarConsumoContraReserva(d, q, { operacion: 'reubicación entre bodegas', nombre: d.name || l.nombre });
        } else if (num(d.reservado) > 0) {
          const disp = Math.max(0, num(d.quantity) - Math.max(0, num(d.sobregiro)));
          if (disp <= 0 || q > disp) { const err = new Error(`${l.nombre}: solo hay ${disp} u. disponibles (${num(d.reservado)} u. reservadas).`); err.code = 'sar/stock-reservado'; throw err; }
        }
      }
      const lotes = lotesDe(d), cand = lotes.filter(b => loteK(b.batch) === loteK(l.lote));
      const lb = cand.find(b => String(b.expirationDate || '') === String(l.vence || '')) || cand.sort((a, b) => num(b.quantity) - num(a.quantity))[0];
      if (!lb || num(lb.quantity) < q) throw new Error(`${l.nombre}: el lote ${loteK(l.lote)} tiene ${lb ? num(lb.quantity) : 0} u. en ${d.location || 'la bodega'} (pediste ${q}).`);
      if (!misma && num(d.quantity) < q) throw new Error(`${l.nombre}: la ficha de ${d.location || 'origen'} tiene ${num(d.quantity)} u. (pediste ${q}).`);
      { const dd0 = misma ? d : (sd.exists() ? sd.data() : null), enDest = dd0 ? lotesDe(dd0).filter(b => loteK(b.batch) === loteK(lb.batch)).reduce((t, b) => t + num(b.quantity), 0) : 0;
        const ya = await asignadoLote(F, D, refD.id, u.bodegaId, lb.batch), tope = enDest + (misma ? 0 : q);
        if (ya + q > tope) throw new Error(`${l.nombre}: del lote ${loteK(lb.batch)} ya hay ${ya} u. ubicadas en ${u.bodegaNombre} y el stock es ${enDest} u.; no se pueden ubicar ${q} más.`); }
      const ubOriC = l.caja && l.caja.ubicacionOrigen ? String(l.caja.ubicacionOrigen).trim() : '';
      const base = { insumoId: l.insumoId, insumoName: d.name || l.nombre, quantity: q, batch: String(lb.batch || 'S/L'), expirationDate: String(lb.expirationDate || ''), ubicacion: u.codigo, ...(ubOriC ? { ubicacionOrigen: ubOriC } : {}), ubicacionDestino: u.codigo, ubicacionRuta: ruta, destinoId: u.bodegaId, opUbicar: est.opId, ...(l.caja && l.caja.folio ? { caja: l.caja.folio, bultos: [String(l.caja.folio).trim()] } : {}), ...(d.codigoSAR ? { codigoSAR: d.codigoSAR } : {}) };
      let folio = '';
      if (misma) {
        tx.update(refO, { updatedAt: F.serverTimestamp() });   /* B.A.: dos «solo ubicar» del mismo lote a la vez chocan aquí y el segundo relee lo asignado */
        window.SAR_Mov.registrar(tx, { ...base, ref: refH, type: 'UBICACION', efecto: 'INFO', delta: 0, bodegaOrigen: d.location || u.bodegaNombre, bodegaDestino: u.bodegaNombre, document: `Ubicar ${u.codigo}`, idInsumoOrigen: l.insumoId, idInsumoDestino: l.insumoId, nota: `Ubicado en ${ruta} (ya estaba en ${u.bodegaNombre}: sin cambio de stock)` }, { f: F, db: D });
      } else {
        const T = window.SAR_Traspaso, clave = String(lb.batch || 'S/L') + '|' + String(lb.expirationDate || '');
        const { lotes: quedan, movidos } = T.sacarLotes(d, [{ clave, qty: q }]);
        tx.update(refO, { quantity: num(d.quantity) - q, batches: quedan, updatedAt: F.serverTimestamp() });
        if (sd.exists()) {
          const dd = sd.data(), fin = num(dd.quantity) + q, lim = num(dd.criticalLimit || dd.stock_minimo || 50);
          tx.update(refD, { quantity: fin, isCritical: fin <= lim, batches: T.juntarLotes(lotesDe(dd), movidos), bodegaId: u.bodegaId, updatedAt: F.serverTimestamp() });
        } else {
          const lim = num(d.criticalLimit || d.stock_minimo || 50), nuevos = T.juntarLotes([], movidos), b0 = { ...d };
          ['sobregiro', 'sobregiroDetalle', 'provisional', 'bodegaId', 'ubicacionEstante', 'status', 'reservado', 'reservas'].forEach(k => delete b0[k]);
          tx.set(refD, { ...b0, location: u.bodegaNombre, bodegaNombre: u.bodegaNombre, bodegaId: u.bodegaId, quantity: q, isCritical: q <= lim, criticalLimit: lim, batches: nuevos, batch: nuevos[0].batch, expirationDate: nuevos[0].expirationDate || '', updatedAt: F.serverTimestamp() });
        }
        folio = est.folio || (ctr ? window.SAR_Folio.escribir(tx, ctr) : `TRA-UBIC-${est.opId}`);
        window.SAR_Mov.registrar(tx, { ...base, ref: refH, type: 'traspaso', efecto: 'STOCK', delta: 0, deltaOrigen: -q, deltaDestino: q, bodegaOrigen: String(d.location || '').trim() || 'Bodega Central', bodegaDestino: u.bodegaNombre,
          document: folio, documento: folio, lotes: movidos.map(x => ({ ...x, lote: String(x.batch ?? 'S/L'), vence: x.expirationDate || '', q: x.used })), idInsumoOrigen: l.insumoId, idInsumoDestino: refD.id,
          saldoAntes: num(d.quantity), saldoDespues: num(d.quantity) - q, nota: `Ubicar: ${q} u. a ${ruta}` }, { f: F, db: D });
      }
      const asg = asignacionDoc(sa.exists() ? sa.data() : null, u, refD.id, { ...l, vence: lb.expirationDate }, q, { histId });
      tx.set(refA, asg);
      if (refMx) { const m0 = smx.exists() ? ent(smx.data().max) : 0, max = ent(l.max) > 0 ? ent(l.max) : Math.max(m0, otrosLotes + asg.cantidad);
        if (max !== m0) tx.set(refMx, { modelo: 'maximo', bodegaId: u.bodegaId, codigo: u.codigo, ruta, insumoId: refD.id, insumoName: d.name || l.nombre, max, actualizadoPor: usuario(), actualizadoEn: new Date().toISOString() }); }
      if (cierre) tx.update(refSol, cierre);
      if (cajasW) cajasW({ ref: folio || histId, destinoInsumoId: refD.id, ubicacionDestino: { codigo: u.codigo, ruta } });
      return { folio, tipo: misma ? 'ubicacion' : 'traspaso', destinoId: refD.id };
    });
  }
  /** «No estaba en el stock»: entra por regularización en la bodega de la ubicación (ratificado no suma; solo el excedente). */
  async function regularizar(F, D, est, l, q, refH, o) {
    const u = est.ubicacion, ruta = u.ruta || u.codigo, base0 = l.base || { name: l.nombre };
    const d0 = { ...base0, name: String(base0.name || l.nombre).trim() };
    const refD = await buscarDestino(F, D, d0, u.bodegaNombre, 'ing');
    const refA = F.doc(D, 'Asignaciones_Ubicacion', idAsignacion(u.bodegaId, u.codigo, refD.id, l.lote));
    const histId = refH.id;
    return F.runTransaction(D, async (tx) => {
      const h = await tx.get(refH); if (h.exists()) return { ya: true, folio: h.data().document || '' };
      const sd = await tx.get(refD), sa = await tx.get(refA);
      const ctr = window.SAR_Folio ? await window.SAR_Folio.leer(tx, 'REG') : null;
      const dd = sd.exists() ? sd.data() : null;
      const ubicado = await asignadoLote(F, D, refD.id, u.bodegaId, l.lote);   /* B.A.: dentro del callback: cada reintento relee lo ya ubicado */
      if ((dd && dd.controlado || d0.controlado) && !esAdmin(o.rol)) throw new Error(`${l.nombre} es controlado: solo un administrador puede ubicarlo.`);
      const lotes = dd ? lotesDe(dd) : [], i = lotes.findIndex(b => loteK(b.batch) === loteK(l.lote));
      const enLote = i >= 0 ? num(lotes[i].quantity) : 0, re = ratificar(q, Math.max(0, enLote - ubicado)), exc = ent(re.cantidad_excedente);
      const vence = String(l.vence || (i >= 0 ? lotes[i].expirationDate : '') || '');
      if (i >= 0) lotes[i].quantity = enLote + exc; else if (exc > 0) lotes.push({ batch: loteK(l.lote), quantity: exc, expirationDate: vence });
      if (typeof window.fefoCompare === 'function') lotes.sort(window.fefoCompare);
      const antes = dd ? num(dd.quantity) : 0, despues = antes + exc, folio = ctr ? window.SAR_Folio.escribir(tx, ctr) : `REG-UBIC-${est.opId}-${l.id}`;
      if (dd) { tx.update(refD, exc > 0 ? { quantity: despues, isCritical: despues <= num(dd.criticalLimit || 50), batches: lotes, bodegaId: u.bodegaId, updatedAt: F.serverTimestamp() } : { updatedAt: F.serverTimestamp() }); }   /* siempre se escribe: dos REG a la vez chocan */
      else {
        const b0 = { ...d0 }; ['sobregiro', 'sobregiroDetalle', 'provisional', 'bodegaId', 'ubicacionEstante', 'status', 'reservado', 'reservas', 'quantity', 'batches', 'id'].forEach(k => delete b0[k]);
        const lim = num(d0.criticalLimit || 20);
        tx.set(refD, { ...b0, name: d0.name, name_lowercase: d0.name.toLowerCase(), category: d0.category || 'General', location: u.bodegaNombre, bodegaNombre: u.bodegaNombre, bodegaId: u.bodegaId, quantity: despues, isCritical: despues <= lim, criticalLimit: lim, unitPrice: num(d0.unitPrice), batches: lotes, batch: loteK(l.lote), expirationDate: vence, updatedAt: F.serverTimestamp() });
      }
      window.SAR_Mov.registrar(tx, { ref: refH, type: 'REGULARIZACION', efecto: 'STOCK', insumoId: refD.id, insumoName: d0.name, delta: exc, quantity: q, bodegaOrigen: 'AJUSTE', bodegaDestino: u.bodegaNombre,
        document: folio, regularizacionId: folio, idInsumoOrigen: refD.id, idInsumoDestino: refD.id, batch: loteK(l.lote), expirationDate: vence || 'N/A',
        cantidad_contada: q, cantidad_ratificada: ent(re.cantidad_ratificada), cantidad_excedente: exc, pendiente_previo: Math.max(0, enLote - ubicado), modoBodega: 'misma', estadoCaja: 'SUELTA',
        ubicacion: u.codigo, ubicacionDestino: u.codigo, ubicacionRuta: ruta, destinoId: u.bodegaId, opUbicar: est.opId, saldoAntes: antes, saldoDespues: despues,
        observacion: `Regularización ${folio} desde Ubicar (no estaba en el stock): contado ${q} u. en ${ruta} (ratificado ${ent(re.cantidad_ratificada)} u., excedente +${exc} u.)` }, { f: F, db: D });
      tx.set(F.doc(F.collection(D, 'Contadores'), 'reg-' + folio), { tipo: 'regularizacion', folio, estado: 'ACTIVA', origen: 'ubicar', creadoEnISO: new Date().toISOString(), creadoPor: usuario(), insumoId: refD.id, nombre: d0.name, lote: loteK(l.lote), vence, bodega: u.bodegaNombre,
        categoria: d0.category || 'General', estadoCaja: 'SUELTA', cantidad_contada: q, cantidad_ratificada: ent(re.cantidad_ratificada), cantidad_excedente: exc, modoBodega: 'misma', ubicacion: u.codigo, bodegaId: u.bodegaId || '', movId: refH.id, bultoPadre: '', bultosInteriores: [] });
      tx.set(refA, asignacionDoc(sa.exists() ? sa.data() : null, u, refD.id, { ...l, vence }, q, { histId }));
      return { folio, tipo: 'regularizacion', destinoId: refD.id, ratificado: ent(re.cantidad_ratificada), excedente: exc };
    });
  }
  let enCurso = false;
  /** Ubica todas las líneas pendientes. Doble clic: la segunda llamada vuelve sin hacer nada. → {ok, hechas:[…], errores:[…]} */
  async function ubicar(est, opc) {
    if (enCurso) return { enCurso: true, ok: 0, hechas: [], errores: [] };
    enCurso = true; const o = { rol: rol(), ...(opc || {}) };
    try {
      est.hechas = est.hechas || {};
      const pend = (est.lineas || []).filter(l => !est.hechas[l.id] && ent(l.qty) > 0);
      if (!esAdmin(o.rol)) { const c = pend.filter(l => l.controlado); if (c.length) throw Object.assign(new Error(`Hay ${c.length} controlado(s) en la lista (${c.map(x => x.nombre).join(', ')}): solo un administrador puede ubicarlos. Quítalos para seguir.`), { controlado: true }); }
      const hechas = [], errores = [];
      for (const l of pend) {
        try {
          l.intentada = true; if (o.guardar) o.guardar(est);   /* B.A.: desde aquí la línea no se suma ni se edita (pudo quedar hecha) */
          if (await contarAntes(est, l) && o.guardar) o.guardar(est);   /* 4.351: primero el conteo opcional, después lo que se deja */
          const r = await ubicarLinea(est, l, o);
          if (r.folio && !est.folio && r.tipo !== 'regularizacion' && /^TRA/.test(r.folio)) est.folio = r.folio;
          est.hechas[l.id] = { folio: r.folio || '', ya: !!r.ya, en: new Date().toISOString() }; hechas.push(l); if (o.guardar) o.guardar(est);
        } catch (e) {
          /* con mala señal la confirmación puede llegar aunque el teléfono reciba error: si el movimiento existe, ya se hizo */
          if (esCorte(e)) { try { const h = await fs().getDoc(histRef(fs(), db(), est, l)); if (h.exists()) { const dc = h.data().document || ''; if (!est.folio && /^TRA/.test(dc)) est.folio = dc; est.hechas[l.id] = { folio: dc, ya: true }; hechas.push(l); if (o.guardar) o.guardar(est); continue; } } catch (e2) { /* sigue como error */ } }
          if (!esCorte(e)) l.intentada = false;   /* rechazo seguro (validación): no se escribió nada, se puede corregir */
          if (e && e.cambio) { l.contado = ''; l.ref = undefined; }   /* 4.351: la ubicación cambió → se recarga lo esperado y se vuelve a contar */
          errores.push({ linea: l, mensaje: (e && e.message) || String(e), corte: esCorte(e) });
        }
      }
      return { ok: hechas.length, hechas, errores };
    } finally { enCurso = false; }
  }
  /** 4.351: la línea trae `ref` {insumoId, nombre, esperado, max} (el producto ya ubicado aquí con máximo) y `contado` opcional. */
  const conCuenta = (l) => !!(l && l.ref && ent(l.ref.max) > 0 && l.tipo !== 'regulariza' && !l.reponer && l.contado !== '' && l.contado != null && isFinite(Number(l.contado)) && Number(l.contado) >= 0);
  /** Puro: ¿esta línea ofrece el conteo? Una vez por producto y operación: la primera línea sin ubicar de ese producto. */
  function muestraConteo(est, l) {
    if (!l || !l.ref || !(ent(l.ref.max) > 0) || l.tipo === 'regulariza' || l.reponer || (est.conteos || {})[l.ref.insumoId]) return false;
    const h = est.hechas || {}; return (est.lineas || []).find(x => !h[x.id] && x.ref && x.ref.insumoId === l.ref.insumoId) === l;
  }
  /** Registra el conteo de la línea (si lo trae) con la lógica de Contar, sin reposición (justo se está reponiendo). Id estable
      Historial_Movimientos / Solicitudes_Ajuste «pdu-ubc-<opId>-<producto>»: un reintento no duplica. → resultado o null. */
  async function contarAntes(est, l) {
    if (!conCuenta(l)) return null;
    const k = l.ref.insumoId; if ((est.conteos || {})[k]) return { ...est.conteos[k], ya: true };
    const PU = window.SAR_PuntoUso; if (!PU || !PU.confirmarLinea) throw new Error('No está cargado el conteo de ubicaciones: recarga el Visor.');
    const r = await PU.confirmarLinea({ ubicacion: est.ubicacion, opId: 'ubc-' + est.opId }, { insumoId: k, nombre: l.ref.nombre || l.nombre, esperado: ent(l.ref.esperado), contado: ent(l.contado), motivo: 'consumo' });
    est.conteos = est.conteos || {}; est.conteos[k] = { tipo: r.tipo, q: ent(r.q), esperado: ent(r.esperado), contado: ent(r.contado), linea: l.id };
    return r;
  }
  /** Quitar una línea. Si ya se intentó (posible corte), primero revisa el historial: si se hizo, queda como hecha. → 'quitada' | 'hecha' */
  async function quitarLinea(est, id) {
    const l = (est.lineas || []).find(x => x.id === id); if (!l || (est.hechas || {})[id]) return 'hecha';
    if (l.intentada) { const h = await fs().getDoc(histRef(fs(), db(), est, l)); if (h.exists()) { const dc = h.data().document || ''; if (!est.folio && /^TRA/.test(dc)) est.folio = dc; est.hechas[id] = { folio: dc, ya: true }; return 'hecha'; } }
    est.lineas = est.lineas.filter(x => x.id !== id); return 'quitada';
  }
  const nuevoEstado = (u) => ({ v: 1, opId: Date.now().toString(36) + azar(6), folio: '', ubicacion: u || null, lineas: [], hechas: {} });

  /** Asignaciones por ficha de Insumos → Map(insumoId → [{codigo, ruta, lote, cantidad, bodegaId}]). */
  async function asignacionesDe(ids) {
    const f = fs(), D = db(), m = new Map();
    for (const id of [...new Set((ids || []).filter(Boolean))].slice(0, 30)) {
      try { const sn = await f.getDocs(f.query(f.collection(D, 'Asignaciones_Ubicacion'), f.where('insumoId', '==', id), f.limit(100))); (sn.docs || []).forEach(x => { const a = x.data(); if (ent(a.cantidad) > 0) { if (!m.has(id)) m.set(id, []); m.get(id).push(a); } }); } catch (e) { /* sin permiso */ }
    }
    return m;
  }
  let cacheAsig = null;
  /** Devuelve Map(insumoId -> asignaciones activas) reutilizando caché de 60 s. Nunca lanza. */
  async function mapaAsignaciones(forzar) {
    if (!fs() || !db()) return new Map();
    try {
      if (forzar || !cacheAsig || Date.now() - cacheAsig.t > 60000) {
        const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Asignaciones_Ubicacion'), f.limit(3000))), m = new Map();
        (sn.docs || []).forEach(x => { const a = x.data(); if (a.insumoId && ent(a.cantidad) > 0) { if (!m.has(a.insumoId)) m.set(a.insumoId, []); m.get(a.insumoId).push(a); } });
        cacheAsig = { t: Date.now(), m };
      }
      return cacheAsig.m;
    } catch (e) { return new Map(); }
  }
  /** Existencias: agrega bajo el nombre de cada fila los chips de ubicación (código · cantidad). */
  async function marcarExistencias(tbody) {
    if (!tbody || !fs() || !db()) return;
    try {
      const m = await mapaAsignaciones();
      tbody.querySelectorAll('tr[data-id]').forEach(tr => {
        const ids = tr.dataset.docIds ? tr.dataset.docIds.split(',').filter(Boolean) : [tr.dataset.id];
        const l = ids.flatMap(id => m.get(id) || []), td = tr.children[1];
        if (!l.length || !td || td.querySelector('.ubr-chips')) return;
        const div = document.createElement('div'); div.className = 'ubr-chips';
        div.innerHTML = l.slice(0, 6).map(a => `<span class="ubr-chip" title="${esc(a.ruta || a.codigo)} · lote ${esc(a.lote || 'S/L')}"><i class="ph-bold ph-map-pin" aria-hidden="true"></i>${esc(a.codigo)} · ${Number(ent(a.cantidad))}</span>`).join('') + (l.length > 6 ? `<span class="ubr-chip">+${Number(l.length - 6)}</span>` : '');
        td.appendChild(div);
      });
    } catch (e) { /* sin asignaciones: la tabla queda igual */ }
  }

  // ---------------- pantalla ----------------
  let est = null, insumos = [], cargadoEn = 0, lector = null, quitado = null, tmQuitado = null, resultado = '';
  const raiz = () => document.getElementById('ubr-root');
  const guardarEstado = (e) => { try { localStorage.setItem(LS, JSON.stringify(e || est)); } catch (er) { /* sin almacenamiento */ } };
  function leerEstado() { try { const x = JSON.parse(localStorage.getItem(LS) || 'null'); if (x && x.v === 1 && x.opId && Array.isArray(x.lineas)) return { hechas: {}, ...x }; } catch (e) { /* nada */ } return nuevoEstado(null); }
  const sesionLista = () => !!((window.firebaseAuth || window.auth) && (window.firebaseAuth || window.auth).currentUser) && !!(document.body.dataset.userRole);
  async function cargarInsumos(forzar) {
    if (!forzar && insumos.length && Date.now() - cargadoEn < 120000) return insumos;
    /* v21.313: usa el inventario que el Visor ya mantiene en vivo; solo lee de Firestore si aún no llegó y hay sesión iniciada */
    let docs = window.globalInventorySnapshots && window.globalInventorySnapshots.length ? window.globalInventorySnapshots : null;
    if (!docs) { if (!sesionLista()) return insumos; const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(5000))); docs = sn.docs || []; }
    const l = [];
    (docs || []).forEach(d => { const x = d.data(); if (x && x.name) l.push({ id: d.id, ...x, nombre: x.name, codigo: x.gtin || x.ean || x.codigoBarras || x.code || '' }); });
    insumos = l; cargadoEn = Date.now(); return l;
  }
  const delProducto = (p) => insumos.filter(x => norm(x.name) === norm(p.name || p.nombre) || (p.codigoMP && String(x.codigoMP || '') === String(p.codigoMP)));
  const pendientes = () => (est.lineas || []).filter(l => !est.hechas[l.id]);
  function ventana(titulo, html) {
    const ov = document.createElement('div'); ov.className = 'lc-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', titulo);
    ov.innerHTML = `<div class="lc-c"><div class="lc-cab"><h3>${esc(titulo)}</h3><button type="button" class="lc-x" aria-label="Cerrar">×</button></div><div class="lc-b">${html}</div></div>`;   // guardian-ok: html lo arma este módulo con esc()
    document.body.appendChild(ov); return ov;
  }
  /** Producto leído por código o elegido por nombre: de qué bodega y lote sale (FEFO) o «No estaba en el stock». → línea o null. */
  function elegirOrigen(p, sugerido) {
    const docs = delProducto(p), filas = filasStock(docs), base = docs[0] || p, ctrl = docs.some(d => d.controlado);
    const enLista = (f) => pendientes().filter(l => l.tipo === 'bodega' && l.insumoId === f.insumoId && loteK(l.lote) === loteK(f.lote)).reduce((s, l) => s + ent(l.qty), 0);
    const ini = Math.max(0, filas.findIndex(f => sugerido && sugerido.lote && loteK(f.lote) === loteK(sugerido.lote)));
    return new Promise((fin) => {
      const ov = ventana('Producto leído', `<p class="lc-prod"><b>${esc(base.name || p.nombre)}</b>${ctrl ? ' <span class="ubr-ctrl">Controlado</span>' : ''}</p>
        <p class="lc-det">¿De dónde viene? ${filas.length ? 'Primero sale lo que vence antes.' : 'No figura en el stock de ninguna bodega.'}</p>
        <div class="ubr-ops" role="radiogroup" aria-label="Origen">
          ${filas.map((f, i) => `<label class="ubr-op"><input type="radio" name="ubr-o" value="${i}"${filas.length && i === ini ? ' checked' : ''}><span><b>${esc(f.bodega)}</b>${normBod(f.bodega) === normBod(est.ubicacion.bodegaNombre) ? ' <small>(ya está en esta bodega: solo se ubica)</small>' : ''}<small>Lote ${esc(f.lote)}${f.vence ? ' · vence ' + esc(f.vence) : ''} · ${num(f.disp - enLista(f))} u. disponibles${i === 0 && filas.length > 1 ? ' · sale primero' : ''}</small></span></label>`).join('')}
          <label class="ubr-op ubr-op--reg"><input type="radio" name="ubr-o" value="reg"${filas.length ? '' : ' checked'}><span><b>No estaba en el stock</b><small>Se registra como regularización en ${esc(est.ubicacion.bodegaNombre)} (si ese lote ya figuraba ahí, no se duplica).</small></span></label>
          <div class="ubr-reg"${filas.length ? ' hidden' : ''}><label>Lote<input type="text" class="form-control" data-r="lote" maxlength="40" value="${esc((sugerido && sugerido.lote) || '')}" autocapitalize="characters"></label><label class="ubr-sl"><input type="checkbox" data-r="sl"> Sin lote</label><label>Vence<input type="date" class="form-control" data-r="vence" value="${esc((sugerido && /^\d{4}-\d{2}-\d{2}$/.test(sugerido.vence || '') ? sugerido.vence : ''))}"></label></div>
        </div>
        <div class="lc-uni"><span>¿Cuántas unidades dejas aquí?</span><div class="lc-step"><button type="button" class="btn btn-outline" data-lc="menos" aria-label="Una menos">−</button><input type="number" class="form-control lc-n" min="1" value="${Math.max(1, ent(sugerido && sugerido.qty) || 1)}" inputmode="numeric" aria-label="Unidades"><button type="button" class="btn btn-outline" data-lc="mas" aria-label="Una más">+</button></div>
        <button type="button" class="btn btn-primary lc-big" data-lc="ok">Agregar a la lista</button></div>`);
      const inp = ov.querySelector('.lc-n'), reg = ov.querySelector('.ubr-reg');
      const cerrar = (v) => { ov.remove(); document.removeEventListener('keydown', tecla, true); fin(v); };
      const tecla = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(null); } else if (e.key === 'Enter' && e.target === inp) { e.preventDefault(); ov.querySelector('[data-lc="ok"]').click(); } };
      document.addEventListener('keydown', tecla, true);
      ov.addEventListener('change', () => { const s = ov.querySelector('input[name="ubr-o"]:checked'); reg.hidden = !(s && s.value === 'reg'); });
      ov.addEventListener('click', (e) => {
        if (e.target === ov || e.target.closest('.lc-x')) return cerrar(null);
        const a = e.target.closest('[data-lc]'); if (!a) return; const v = Math.max(1, ent(inp.value) || 1);
        if (a.dataset.lc === 'menos') { inp.value = String(Math.max(1, v - 1)); return; } if (a.dataset.lc === 'mas') { inp.value = String(v + 1); return; }
        const s = ov.querySelector('input[name="ubr-o"]:checked'); if (!s) { toast('Elige el origen', 'Marca de qué bodega viene o «No estaba en el stock».', 'warning'); return; }
        if (s.value === 'reg') {
          const sl = ov.querySelector('[data-r="sl"]').checked, lote = sl ? 'S/L' : String(ov.querySelector('[data-r="lote"]').value || '').trim().toUpperCase();
          if (!lote) { toast('Falta el lote', 'Escribe el lote o marca «Sin lote».', 'warning'); return; }
          const b = { ...base }; delete b.id; delete b.nombre; delete b.codigo;
          return cerrar({ tipo: 'regulariza', nombre: base.name || p.nombre, insumoId: '', lote, vence: ov.querySelector('[data-r="vence"]').value || '', qty: v, controlado: ctrl, base: { name: b.name, category: b.category, codigoMP: b.codigoMP, codigoSAR: b.codigoSAR, code: b.code, criticalLimit: b.criticalLimit, unitPrice: b.unitPrice, controlado: b.controlado || null, tipoInsumo: b.tipoInsumo } });
        }
        const f = filas[Number(s.value)], libre = f.disp - enLista(f);
        if (v > libre) { toast('No alcanza', `En ${f.bodega} el lote ${f.lote} tiene ${libre} u. disponibles.`, 'warning'); return; }
        cerrar({ tipo: 'bodega', insumoId: f.insumoId, nombre: base.name || p.nombre, lote: f.lote, vence: f.vence, bodegaOrigen: f.bodega, qty: v, controlado: ctrl });
      });
      setTimeout(() => { try { inp.select(); inp.focus(); } catch (e) { /* sin foco */ } }, 30);
    });
  }
  function sumar(linea) {
    const r = agregarLinea(est.lineas, linea, est.hechas); est.lineas = r.lineas; resultado = ''; guardarEstado(); pintarLista(); cargarRefs();
    if (linea.controlado && !esAdmin()) toast('Controlado', `${linea.nombre} es controlado: solo un administrador puede ubicarlo.`, 'warning');
    return r;
  }
  async function alUbicacion(c) {
    let u; try { u = await resolverUbicacion(c.texto || c.codigo); } catch (e) { toast('Ubicación', e.message, 'warning'); return; }
    if (est.ubicacion && est.ubicacion.codigo === u.codigo && est.ubicacion.bodegaId === u.bodegaId) { toast('Misma ubicación', u.rutaTxt, 'info'); return; }
    const pend = pendientes();
    if (est.ubicacion && pend.length) {
      const P = window.SAR_Progreso, si = P && P.confirmar ? await P.confirmar({ titulo: 'Tienes productos sin ubicar', texto: `${pend.length} producto(s) en la lista todavía no se ubican en <b>${esc(est.ubicacion.rutaTxt)}</b>.`, lineas: [`Si cambias, la lista pasa a <b>${esc(u.rutaTxt)}</b>.`, 'Si no, presiona «Ubicar» primero.'], si: 'Cambiar ubicación', no: 'Seguir en la actual' }) : window.confirm('Hay productos sin ubicar. ¿Cambiar de ubicación?');
      if (!si) return;
    }
    if (!pend.length) est = nuevoEstado(u); else { est.ubicacion = u; pend.forEach(l => { if (!l.intentada) { delete l.ref; delete l.contado; } }); }
    resultado = ''; guardarEstado(); pintarUbic(); pintarLista(); cargarRefs();
    if (LC() && LC().agregado) LC().agregado({ texto: u.rutaTxt });
  }
  async function alLeer(r) {
    if (!est.ubicacion) { toast('Primero la ubicación', 'Lee la etiqueta del mueble, repisa o bandeja antes que el producto.', 'warning'); return false; }
    await cargarInsumos();
    if (r.caja && r.caja.folio) {
      const b = B() && B().leer ? await B().leer(r.caja.folio).catch(() => null) : null;
      if (b && (b.anulado === true || ['ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase()))) {
        const rep = b.reemplazadoPor ? ` · reemplazada por ${b.reemplazadoPor}` : '';
        toast('Etiqueta anulada', `${b.folio || r.caja.folio} fue anulada y no se puede ubicar${rep}.`, 'warning');
        return false;
      }
      const bod = String((b && (b.bodegaActual || b.bodega)) || r.bodegaActual || '').trim();
      const vigentes = insumos.filter(x => !x.fusionadoEn && x.estado !== 'FUSIONADO');
      const sarR = (r.codigoSAR && r.codigoSAR !== '#N/A') ? String(r.codigoSAR).trim().toUpperCase() : '';
      let ficha = vigentes.find(x => x.id === r.insumoId && normBod(x.location) === normBod(bod))
        || (sarR && vigentes.find(x => String(x.codigoSAR || '').trim().toUpperCase() === sarR && normBod(x.location) === normBod(bod)))
        || vigentes.find(x => norm(x.name) === norm(r.nombre) && normBod(x.location) === normBod(bod));
      if (!ficha) { toast('Sin stock donde figura la caja', `${r.caja.folio} figura en ${bod || 'otra bodega'}, pero ahí no hay stock de ${r.nombre}. Elige el origen.`, 'warning'); const l = await elegirOrigen({ name: r.nombre }, r); if (!l) return false; sumar(l); return true; }
      const ubOri = b && b.ubicacionActual && b.ubicacionActual.codigo ? String(b.ubicacionActual.codigo).trim() : '';
      sumar({ tipo: 'bodega', insumoId: ficha.id, nombre: ficha.name, lote: r.lote, vence: r.vence, bodegaOrigen: ficha.location, qty: r.qty, controlado: !!ficha.controlado, caja: { folio: r.caja.folio, ...(ubOri ? { ubicacionOrigen: ubOri } : {}) } });
      return true;
    }
    const p = insumos.find(x => x.id === r.insumoId) || { name: r.nombre };
    const l = await elegirOrigen(p, r); if (!l) return false; sumar(l); return true;
  }
  function pintarUbic() {
    const el = document.getElementById('ubr-ubic'), u = est.ubicacion; if (!el) return;
    el.className = 'ubr-ubic' + (u ? ' ubr-ubic--ok' : '');
    el.innerHTML = u ? `<span class="ubr-paso-n" aria-hidden="true"><i class="ph-bold ph-map-pin"></i></span><div class="ubr-ubic-t"><small>Ubicación · ${esc(u.bodegaNombre)}</small><b>${esc(u.ruta)}</b><code>${esc(u.codigo)}</code></div><button type="button" class="btn btn-outline btn-sm" id="ubr-cambiar">Cambiar</button>`
      : '<span class="ubr-paso-n" aria-hidden="true">1</span><div class="ubr-ubic-t"><b>Lee la ubicación</b><small>Pistolea la etiqueta del mueble, repisa, cajón o bandeja o usa la cámara.</small></div>';
    const inp = raiz() && raiz().querySelector('.lc-in'); if (inp) inp.placeholder = u ? 'Pistolea el producto: caja, unidad o código…' : 'Pistolea la etiqueta de la ubicación…';
    const p2 = document.getElementById('ubr-paso2'); if (p2) p2.classList.toggle('ubr-off', !u);
  }
  /** 4.351: a las líneas del producto ya ubicado aquí (con máximo) les agrega `ref` para el conteo opcional. */
  async function cargarRefs(forzar) {
    const u = est.ubicacion, PU = window.SAR_PuntoUso; if (!u || !PU || !PU.cargarUbicacion) return;
    const sin = (est.lineas || []).filter(l => !est.hechas[l.id] && !l.intentada && l.tipo !== 'regulariza' && !l.reponer && (forzar || l.ref === undefined)); if (!sin.length) return;
    let filas; try { filas = await PU.cargarUbicacion(u); } catch (e) { return; }
    if (est.ubicacion !== u) return;
    let cambio = false;
    sin.forEach(l => { const f = filas.find(x => x.insumoId === l.insumoId) || filas.find(x => norm(x.nombre) === norm(l.nombre));
      const ref = f && ent(f.max) > 0 ? { insumoId: f.insumoId, nombre: f.nombre || l.nombre, esperado: ent(f.esperado), max: ent(f.max) } : null;
      if (JSON.stringify(ref) !== JSON.stringify(l.ref)) { l.ref = ref; cambio = true; } });
    if (cambio) { guardarEstado(); pintarLista(); }
  }
  const cajaConteo = (x) => `<div class="ubr-cnt"><small>Este lugar debe tener <b>${Number(ent(x.ref.max))}</b> · según el sistema hay <b>${Number(ent(x.ref.esperado))}</b></small><label>¿Cuántas hay ahora antes de dejar? <span>(opcional)</span><input type="number" class="form-control" min="0" inputmode="numeric" data-cnt="${esc(x.id)}" value="${x.contado === '' || x.contado == null ? '' : Number(ent(x.contado))}" placeholder="—" aria-label="Cuántas ${esc(x.nombre)} hay ahora aquí (opcional)"></label></div>`;
  function notaConteo(x) {
    const c = Object.values(est.conteos || {}).find(v => v.linea === x.id);
    if (c) return `<small class="ubr-cnt-r">Antes de dejar había ${Number(c.contado)} (sistema ${Number(c.esperado)})${c.tipo === 'consumo' ? ` · consumo ${Number(c.q)} u.` : c.tipo === 'sobrante' ? ` · sobrante ${Number(c.q)} u. en revisión` : c.tipo === 'merma' ? ` · baja ${Number(c.q)} u.` : ' · cuadra'}</small>`;
    return x.intentada && conCuenta(x) ? `<small class="ubr-cnt-r">Contaste ${Number(ent(x.contado))} antes de dejar</small>` : '';
  }
  function pintarLista() {
    const el = document.getElementById('ubr-lista'), pie = document.getElementById('ubr-pie'); if (!el) return;
    const l = est.lineas || [], pend = pendientes(), tot = pend.reduce((s, x) => s + ent(x.qty), 0), ctrlNo = !esAdmin() && pend.some(x => x.controlado);
    el.innerHTML = (resultado ? `<div class="ubr-res" role="status"><i class="ph-bold ph-check-circle" aria-hidden="true"></i><b>${esc(resultado)}</b></div>` : '') +
      (quitado ? `<div class="ubr-desh" role="status"><span>Quitaste ${esc(quitado.linea.nombre)}</span><button type="button" class="btn btn-outline btn-sm" id="ubr-deshacer">Deshacer</button></div>` : '') +
      (l.length ? l.map(x => { const h = est.hechas[x.id];
        return `<div class="ubr-lin${h ? ' ubr-lin--ok' : ''}">${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(x.nombre, {}) : ''}<div class="ubr-lin-t"><b>${esc(x.nombre)}</b>${x.controlado ? ' <span class="ubr-ctrl">Controlado</span>' : ''}<small>Lote ${esc(loteK(x.lote))}${x.vence ? ' · vence ' + esc(x.vence) : ''} · ${x.tipo === 'regulariza' ? 'No estaba en el stock (regulariza)' : 'desde ' + esc(x.bodegaOrigen || '')}${x.caja ? ' · ' + esc(x.caja.folio) : ''}</small>${!h && !x.intentada && x.tipo !== 'regulariza' ? `<label class="ubr-max">Máximo aquí<input type="number" class="form-control" min="1" inputmode="numeric" data-max="${esc(x.id)}" value="${x.max ? Number(ent(x.max)) : ''}" placeholder="${Number(ent(x.qty))}" aria-label="Máximo de ${esc(x.nombre)} en esta ubicación"></label>` : ''}${!h && !x.intentada && muestraConteo(est, x) ? cajaConteo(x) : ''}${notaConteo(x)}</div>
          ${!h && x.intentada ? `<span class="ubr-hecho ubr-pend"><i class="ph-bold ph-clock" aria-hidden="true"></i> ${Number(ent(x.qty))} u. · sin confirmar (vuelve a «Ubicar»)</span><button type="button" class="ubr-x" data-quitar="${esc(x.id)}" aria-label="Quitar ${esc(x.nombre)}"><i class="ph-bold ph-x" aria-hidden="true"></i></button>` : h ? `<span class="ubr-hecho"><i class="ph-bold ph-check" aria-hidden="true"></i> ${ent(x.qty)} u. ubicadas</span>` : `<div class="ubr-cant"><button type="button" class="btn btn-outline" data-menos="${esc(x.id)}" aria-label="Una menos">−</button><input type="number" class="form-control" min="1" value="${ent(x.qty)}" data-cant="${esc(x.id)}" inputmode="numeric" aria-label="Cantidad de ${esc(x.nombre)}"><button type="button" class="btn btn-outline" data-mas="${esc(x.id)}" aria-label="Una más">+</button></div><button type="button" class="ubr-x" data-quitar="${esc(x.id)}" aria-label="Quitar ${esc(x.nombre)}"><i class="ph-bold ph-x" aria-hidden="true"></i></button>`}</div>`; }).join('')
        : `<div class="ubr-vacio"><i class="ph-bold ph-package" aria-hidden="true"></i><span>${est.ubicacion ? 'Lee los productos que dejas aquí. Cada lectura se suma a la lista.' : 'Primero lee la ubicación.'}</span></div>`);
    if (window.SAR_Imagenes && window.SAR_Imagenes.rellenar) try { window.SAR_Imagenes.rellenar(el); } catch (e) { /* sin fotos */ }
    if (pie) pie.innerHTML = `<span class="ubr-pie-t">${pend.length ? `<b>${pend.length}</b> producto${pend.length === 1 ? '' : 's'} · ${Number(tot)} u.` : 'Lista vacía'}${ctrlNo ? ' · <b class="ubr-ctrl">hay controlados</b>' : ''}</span><button type="button" class="btn btn-primary lc-big" id="ubr-ir"${pend.length && est.ubicacion ? '' : ' disabled'}><i class="ph-bold ph-map-pin" aria-hidden="true"></i> Ubicar</button>`;
  }
  async function irUbicar(btn) {
    const pend = pendientes(); if (!pend.length || !est.ubicacion) return;
    if (btn) btn.disabled = true;
    const P = window.SAR_Progreso, pr = P && P.iniciar ? P.iniciar('Ubicando…', [`${pend.length} producto(s) en ${est.ubicacion.ruta}`]) : null;
    try {
      const r = await ubicar(est, { guardar: guardarEstado });
      if (r.enCurso) { if (pr) pr.listo('Ya se estaba ubicando'); return; }
      const todos = (est.lineas || []).length && !pendientes().length;
      if (r.errores.length) {
        if (pr) pr.error();
        toast(r.ok ? `${r.ok} ubicado(s); ${r.errores.length} con problema` : 'No se ubicó', r.errores.map(e => `${e.linea.nombre}: ${e.mensaje}`).join(' · ') + (r.errores.some(e => e.corte) ? ' Sin conexión: vuelve a presionar «Ubicar» cuando tengas señal (no se duplica).' : ''), 'error');
        guardarEstado(); pintarLista(); cargarRefs(); return;
      }
      const n = (est.lineas || []).length, u = est.ubicacion, cs = Object.values(est.conteos || {});
      resultado = resumen(n, u) + (cs.length ? ' · Conteo previo: ' + cs.map(c => c.tipo === 'consumo' ? `consumo ${c.q} u.` : c.tipo === 'sobrante' ? `sobrante ${c.q} u. en revisión` : c.tipo === 'merma' ? `baja ${c.q} u.` : 'cuadra').join(' · ') : ''); if (pr) pr.listo(resultado);
      if (todos) { est = nuevoEstado(u); }
      guardarEstado(); quitado = null; pintarLista(); cacheAsig = null; cargadoEn = 0;
    } catch (e) { if (pr) pr.error(); toast('No se ubicó', (e && e.message) || String(e), e && e.controlado ? 'warning' : 'error'); pintarLista(); }
  }
  function buscarNombre(q) {
    const el = document.getElementById('ubr-res-b'); if (!el) return; const t = norm(q);
    if (t.length < 3) { el.innerHTML = ''; return; }
    const vistos = new Set(), res = [];
    for (const x of insumos) { const k = norm(x.name); if (vistos.has(k) || !(k.includes(t) || String(x.codigoMP || '').includes(q.trim()))) continue; vistos.add(k); res.push(x); if (res.length >= 8) break; }
    el.innerHTML = res.length ? res.map((x, i) => `<button type="button" class="ubr-sug" data-sug="${Number(i)}">${esc(x.name)}${x.codigoMP ? ` <small>ID ${esc(x.codigoMP)}</small>` : ''}</button>`).join('') : '<p class="ubr-nada">Sin coincidencias. Si el producto no existe en el sistema, regístralo en Ingresos → Regularización.</p>';
    el._res = res;
  }
  function pintar() {
    const el = raiz(); if (!el) return;
    el.innerHTML = `<div class="ubr">
      <div class="ubr-izq"><div id="ubr-ubic"></div>
      <div id="ubr-lector"></div>
      <button type="button" class="btn btn-primary lc-big ubr-cam" id="ubr-cam"><i class="ph-bold ph-camera" aria-hidden="true"></i> Abrir cámara</button>
      <div class="ubr-paso2" id="ubr-paso2"><div class="ubr-paso2-h"><span class="ubr-paso-n" aria-hidden="true">2</span><b>Lee el producto</b><small>Caja (BUL), unidad (UNI) o código del producto. Sin etiqueta, búscalo por nombre:</small></div>
        <input type="search" class="form-control" id="ubr-buscar" placeholder="Buscar producto por nombre o ID…" autocomplete="off" aria-label="Buscar producto por nombre"><div id="ubr-res-b" class="ubr-res-b"></div></div></div>
      <div class="ubr-der"><div class="ubr-lista" id="ubr-lista" aria-live="polite"></div>
      <div class="ubr-pie" id="ubr-pie"></div></div></div>`;
    lector = LC() ? LC().montar(el.querySelector('#ubr-lector'), { placeholder: 'Pistolea la etiqueta de la ubicación…', alLeer, alUbicacion, sinCantidad: true, camaraLibre: true, productos: () => insumos }) : null;
    pintarUbic(); pintarLista();
  }
  function enlazar(el) {
    if (el.dataset.ok) return; el.dataset.ok = '1';
    el.addEventListener('click', async (e) => {
      const q = (s) => e.target.closest(s);
      if (q('#ubr-cam')) { if (lector && lector.camara) lector.camara(); return; }
      if (q('#ubr-cambiar')) { const pend = pendientes(); if (pend.length) { toast('Lee la nueva ubicación', 'Pistolea o fotografía la etiqueta del otro mueble o bandeja.', 'info'); if (lector) lector.foco(); return; } est = nuevoEstado(null); guardarEstado(); pintarUbic(); pintarLista(); if (lector) lector.foco(); return; }
      if (q('#ubr-ir')) { irUbicar(q('#ubr-ir')); return; }
      if (q('#ubr-deshacer') && quitado) { const ls = est.lineas.slice(); ls.splice(Math.min(quitado.idx, ls.length), 0, quitado.linea); est.lineas = ls; quitado = null; clearTimeout(tmQuitado); guardarEstado(); pintarLista(); return; }
      const sg = q('[data-sug]'); if (sg) { const box = document.getElementById('ubr-res-b'), p = box && box._res ? box._res[Number(sg.dataset.sug)] : null; if (!p) return; if (!est.ubicacion) { toast('Primero la ubicación', 'Lee la etiqueta del mueble o bandeja.', 'warning'); return; } const l = await elegirOrigen(p, null); if (l) { sumar(l); if (LC() && LC().agregado) LC().agregado({ texto: `${l.nombre} · +${l.qty} u.` }); const b = document.getElementById('ubr-buscar'); if (b) b.value = ''; box.innerHTML = ''; } return; }
      const qx = q('[data-quitar]'); if (qx) { const i = est.lineas.findIndex(x => x.id === qx.dataset.quitar); if (i < 0 || est.hechas[est.lineas[i].id]) return; const l0 = est.lineas[i];
        let res; try { res = await quitarLinea(est, l0.id); } catch (er) { toast('Sin conexión', 'No pude revisar si esa línea ya se ubicó. Intenta con señal.', 'warning'); return; }
        if (res === 'hecha') { toast('Ya estaba ubicada', `${l0.nombre} ya quedó ubicado (se confirmó tras el corte).`, 'info'); guardarEstado(); pintarLista(); return; }
        quitado = { linea: { ...l0, intentada: false, id: 'l' + azar(8) }, idx: i }; guardarEstado(); pintarLista(); clearTimeout(tmQuitado); tmQuitado = setTimeout(() => { quitado = null; pintarLista(); }, 8000); return; }
      const mm = q('[data-menos]') || q('[data-mas]'); if (mm) { const id = mm.dataset.menos || mm.dataset.mas, x = est.lineas.find(l => l.id === id); if (!x || est.hechas[id] || x.intentada) return; x.qty = Math.max(1, ent(x.qty) + (mm.dataset.mas ? 1 : -1)); guardarEstado(); pintarLista(); }
    });
    el.addEventListener('change', (e) => { const cn = e.target.dataset && e.target.dataset.cnt; if (cn) { const x = est.lineas.find(l => l.id === cn); if (x && !est.hechas[cn] && !x.intentada) { x.contado = e.target.value === '' ? '' : ent(e.target.value); guardarEstado(); } return; }
      const mx = e.target.dataset && e.target.dataset.max; if (mx) { const x = est.lineas.find(l => l.id === mx); if (x && !est.hechas[mx] && !x.intentada) { x.max = ent(e.target.value) || 0; if (!x.max) delete x.max; guardarEstado(); } return; }
      const id = e.target.dataset && e.target.dataset.cant; if (!id) return; const x = est.lineas.find(l => l.id === id); if (!x || est.hechas[id] || x.intentada) { pintarLista(); return; } x.qty = Math.max(1, ent(e.target.value) || 1); guardarEstado(); pintarLista(); });
    el.addEventListener('input', (e) => { if (e.target.id === 'ubr-buscar') buscarNombre(e.target.value); });
  }
  async function abrir() {
    const el = raiz(); if (!el) return;
    est = leerEstado(); resultado = ''; quitado = null; pintar(); enlazar(el);
    cargarInsumos(true).catch(() => { if (sesionLista()) toast('Sin datos', 'No pude leer el stock. Revisa la conexión.', 'warning'); });
    if (lector) lector.foco();
  }
  function iniciar() {
    if (!document.getElementById) return;
    const en = () => window.location && window.location.hash === '#view-ubicar';
    const ir = () => { const esperar = (k) => { if (window.firebaseFirestore && window.firebaseDb) abrir(); else if (k < 40) setTimeout(() => esperar(k + 1), 300); }; esperar(0); };
    window.addEventListener('hashchange', () => { if (en()) ir(); });
    if (en()) setTimeout(ir, 300);
    document.querySelectorAll('.menu-item[data-target="view-ubicar"]').forEach(m => m.addEventListener('click', () => setTimeout(ir, 80)));
  }
  if (typeof document !== 'undefined' && document.readyState) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar(); }

  const api = { idsAsignaciones, leerAsignacionesTx, planBajaAsignacion, bajarAsignacionesTx, leerSobranteTx, sumarSobranteTx, sinRespaldo, abrir, ubicar, ubicarLinea, contarAntes, muestraConteo, conCuenta, quitarLinea, resolverUbicacion, agregarLinea, claveLinea, filasStock, idAsignacion, idMaximo, cerrarPorReponer, resumen, nuevoEstado, asignacionesDe, mapaAsignaciones, marcarExistencias, _estado: () => est };
  window.SAR_Ubicar = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
