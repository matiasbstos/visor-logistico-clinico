/* ==========================================================================
   UNIÓN SEGURA DE FICHAS REPETIDAS (fases B y C de duplicados, Leslie) — window.SAR_Fusion
   Dentro de una bodega, junta fichas del mismo producto sin perder nada y con vuelta atrás:
   · comparar(ids): pantalla comparativa lado a lado (en teléfono una bajo otra): nombre, ID MP, código SAR, stock, lotes y
     vencimientos, movimientos (cuántos y el último), actas y solicitudes que la usan. La PERSONA elige cuál queda; el Visor
     solo marca una sugerencia (SAR_Unificar.sugerir). Antes de unir muestra «stock antes A + B = después A+B».
   · unir(ids, queda, usuario): TODO en una transacción (si pasa de MAX_ESCRITURAS se bloquea con mensaje):
     la que queda recibe stock, lotes, sobregiro, reservas y hereda códigos/nombres/alias que le falten (SAR_Unificar.fusionar);
     las otras NO se borran: quantity 0, batches [], estado 'FUSIONADO', fusionadoEn (puntero), fusionadoEnISO, fusionadoPor.
     Actas EMITIDA, solicitudes, cajas (Contadores tipo bulto) y Asignaciones_Ubicacion pasan a la que queda en la misma tx.
     Fusiones/<id> guarda la foto completa de cada documento tocado ANTES de tocarlo y una huella de lo escrito.
     Un movimiento UNIFICACION_STOCK (SAR_Mov) en el historial: Historial_Movimientos/fus-<id>.
   · deshacer(fusionId, usuario): restaura desde Fusiones/<id> solo si la ficha que quedó no tuvo movimientos después de la
     unión y nada de lo escrito cambió (si no, explica por qué no). Deja otro UNIFICACION_STOCK con revierteA.
   · seguir(id) / vigente(data): para las lecturas: las fichas FUSIONADO se ocultan y un id unido lleva a la ficha que quedó.
   Solo administradores (regla de Fusiones en firestore.rules).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const num = (v) => Number(v) || 0;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const U = () => window.SAR_Unificar;
  const MAX_ESCRITURAS = 450, MAX_BYTES = 900000;
  const ROLES_ADMIN = ['admin', 'administrador', 'global', 'superadmin'];
  const esAdmin = () => !document || !document.body || ROLES_ADMIN.includes(String((document.body.dataset || {}).userRole || '').toLowerCase());
  const sesion = () => ((window.firebaseAuth || window.auth || {}).currentUser || {}).email || '';
  const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
  const ms = (v) => !v ? 0 : typeof v.toMillis === 'function' ? v.toMillis() : (v.seconds != null ? v.seconds * 1000 : (Date.parse(v) || 0));
  const fechaTxt = (v) => { const t = ms(v); return t ? new Date(t).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : '—'; };
  const lotesDe = (d) => (Array.isArray(d.batches) && d.batches.length ? d.batches : (num(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : []));
  const lugar = (d) => String((d && (d.location || d.bodegaNombre)) || '').trim().replace(/\s+/g, ' ');

  // ---------------- lógica pura ----------------
  /** Una ficha unida (FUSIONADO) no se muestra en listas ni buscadores. */
  const vigente = (d) => !!(d && !d.fusionadoEn && String(d.estado || '').toUpperCase().trim() !== 'FUSIONADO' && String(d.status || '').toUpperCase().trim() !== 'FUSIONADO');
  function codigoSARValido(d) {
    if (!d) return '';
    const s = String(d.codigoSAR || '').trim().toUpperCase();
    if (s && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(s)) return s;
    const c = String(d.code || d.codigo || '').trim().toUpperCase();
    return /^SAR-\d+/.test(c) ? c : '';
  }
  /** JSON estable (claves ordenadas; fechas de Firestore como milisegundos) para comparar lo escrito con lo que hay. */
  function estable(v) {
    const o = (x) => { if (x == null || typeof x !== 'object') return x; if (typeof x.toMillis === 'function') return { _ms: x.toMillis() };
      if (Array.isArray(x)) return x.map(o); const r = {}; Object.keys(x).sort().forEach(k => { if (x[k] !== undefined) r[k] = o(x[k]); }); return r; };
    return JSON.stringify(o(v));
  }
  const tomar = (d, campos) => { const r = {}; campos.forEach(c => { r[c] = d && d[c] !== undefined ? d[c] : null; }); return r; };
  const cambia = (set, id) => (v) => (set.has(v) ? id : v);
  /** Puro: líneas de una solicitud apuntando a la ficha que queda (insumoId, selección y en tránsito). */
  function repuntarLineas(lineas, quitar, id) {
    const set = new Set(quitar), c = cambia(set, id);
    return (lineas || []).map(l => ({ ...l, ...(l.insumoId ? { insumoId: c(l.insumoId) } : {}),
      ...(Array.isArray(l.seleccion) ? { seleccion: l.seleccion.map(z => ({ ...z, insumoId: c(z.insumoId) })) } : {}),
      ...(l.transito && typeof l.transito === 'object' ? { transito: Object.fromEntries(Object.entries(l.transito).map(([k, v]) => [k, c(v)])) } : {}) }));
  }
  const usaSolicitud = (x, set) => Array.isArray(x.lineas) && x.lineas.some(l => set.has(l.insumoId) || (l.seleccion || []).some(z => set.has(z.insumoId)) || Object.values(l.transito || {}).some(v => set.has(v)));
  /** Puro: v21.228 se mantiene: no se une si una solicitud abierta tiene unidades en camino de una ficha que se quita. → mensaje o '' */
  function bloqueoSolicitud(x, set, id) {
    if (['ENTREGADA', 'ANULADA'].includes(x.estado) || !Array.isArray(x.lineas)) return '';
    return x.lineas.some(l => Object.values(l.transito || {}).some(v => set.has(v)) || (l.seleccion || []).some(z => set.has(z.insumoId) && (l.movidos || []).length > (l.recibidos || []).length))
      ? `La solicitud ${x.correlativo || id} tiene unidades en camino de una de estas fichas: márcala «Recibido» antes de unir.` : '';
  }
  const usaActa = (x, set) => Array.isArray(x.items) && x.items.some(i => set.has(i.id));
  const actaEditable = (x) => !x.estado || x.estado === 'EMITIDA';   /* las reglas solo dejan editar actas EMITIDA; las otras quedan como registro */
  /** Id nuevo de una asignación de ubicación (el id lleva el insumoId: ub_<bod>__<cód>__<insumo>__<lote>, mx_<bod>__<cód>__<insumo>). */
  const sanId = (id) => String(id).replace(/[/\s]/g, '_').slice(0, 120);
  function idAsignacionNueva(idViejo, de, a) {
    const v = '__' + sanId(de);
    for (let i = idViejo.lastIndexOf(v); i >= 0; i = i ? idViejo.lastIndexOf(v, i - 1) : -1) {   /* el segmento exacto: seguido de «__» o al final */
      const fin = i + v.length; if (fin === idViejo.length || idViejo.startsWith('__', fin)) return idViejo.slice(0, i) + '__' + sanId(a) + idViejo.slice(fin);
    }
    return idViejo;
  }

  // ---------------- lecturas ----------------
  const col = (c) => fs().collection(db(), c);
  const ref = (c, id) => fs().doc(col(c), id);
  async function leerTodos(c, lim, extra) { try { const f = fs(), sn = await f.getDocs(f.query(col(c), ...(extra || []), f.limit(lim))); return sn.docs || []; } catch (e) { return null; } }
  async function leerTodosBultos() {
    try {
      const f = fs(), D = db(), B = window.SAR_Bultos;
      if (B && typeof B.consultarTodosBultos === 'function') {
        const items = await B.consultarTodosBultos({ forzar: true, f, db: D });
        return items.map(x => ({ id: x.id, ref: x.ref, data: () => x.data }));
      }
      const cRef = col('Contadores'), out = [], tamPagina = 3000, maxPaginas = 12, puedePaginar = typeof f.startAfter === 'function';
      let ultimo = null;
      for (let pag = 0; pag < maxPaginas; pag++) {
        const conds = [f.where('tipo', '==', 'bulto')];
        if (ultimo && puedePaginar) conds.push(f.startAfter(ultimo));
        conds.push(f.limit(tamPagina));
        const sn = await f.getDocs(f.query(cRef, ...conds));
        const docs = sn && sn.docs ? sn.docs : [];
        out.push(...docs);
        if (docs.length < tamPagina || !puedePaginar) break;
        ultimo = docs[docs.length - 1];
      }
      return out;
    } catch (e) { return null; }
  }
  /** Fuera de la tx (una tx no puede consultar): qué documentos apuntan a las fichas que se quitan. */
  async function descubrir(quitar) {
    const f = fs(), set = new Set(quitar);
    const [actas, sols, bultos] = await Promise.all([leerTodos('Actas_Entrega', 5000), leerTodos('Solicitudes_Insumos', 2000), leerTodosBultos()]);
    if (actas == null) throw new Error('No pude revisar las actas de entrega (sin conexión o sin permiso): no se une nada.');
    if (sols == null) throw new Error('No pude revisar las solicitudes (sin conexión o sin permiso): no se une nada.');
    const r = { actas: [], sols: [], bultos: [], asigs: [] };
    actas.forEach(d => { const x = d.data(); if (usaActa(x, set) && actaEditable(x)) r.actas.push(d.id); });
    sols.forEach(d => { const x = d.data(); if (!usaSolicitud(x, set)) return; const m = bloqueoSolicitud(x, set, d.id); if (m) throw new Error(m); r.sols.push(d.id); });
    (bultos || []).forEach(d => { if (set.has(d.data().insumoId)) r.bultos.push(d.id); });
    for (const id of quitar) { const a = await leerTodos('Asignaciones_Ubicacion', 500, [f.where('insumoId', '==', id)]); if (a == null) throw new Error('No pude revisar las ubicaciones (sin conexión o sin permiso): no se une nada.'); a.forEach(d => r.asigs.push(d.id)); }
    return r;
  }
  /** Para la pantalla comparativa: por ficha, movimientos (cuántos y el último), actas y solicitudes que la usan. */
  async function estadisticas(ids) {
    const f = fs(), st = {};
    ids.forEach(id => { st[id] = { movs: 0, ultimo: null, actas: [], sols: [] }; });
    await Promise.all(ids.map(async id => {
      const h = await leerTodos('Historial_Movimientos', 5000, [f.where('insumoId', '==', id)]);
      (h || []).forEach(d => { const m = d.data(), s = st[id]; s.movs++; if (!s.ultimo || ms(m.date) > ms(s.ultimo.date)) s.ultimo = m; });
      if (h == null) st[id].movs = null;
    }));
    const [actas, sols] = await Promise.all([leerTodos('Actas_Entrega', 5000), leerTodos('Solicitudes_Insumos', 2000)]);
    (actas || []).forEach(d => { const x = d.data(); ids.forEach(id => { if (usaActa(x, new Set([id]))) st[id].actas.push(x.numero || d.id); }); });
    (sols || []).forEach(d => { const x = d.data(); ids.forEach(id => { if (usaSolicitud(x, new Set([id]))) st[id].sols.push(x.correlativo || d.id); }); });
    return st;
  }

  // ---------------- unir ----------------
  /** Une las fichas `ids` en `queda`, en UNA transacción. → {fusionId, id, quitar, quantity} */
  async function unir(ids, queda, usuario) {
    const f = fs(), D = db(), user = usuario || sesion() || 'admin';
    ids = [...new Set(ids || [])];
    if (ids.length < 2) throw new Error('Elige al menos dos fichas para unir.');
    if (!ids.includes(queda)) throw new Error('Elige cuál ficha queda.');
    if (!U()) throw new Error('Falta unificar-duplicados.js.');
    const quitar = ids.filter(i => i !== queda), set = new Set(quitar), enc = await descubrir(quitar);
    const nEsc = ids.length + enc.actas.length + enc.sols.length + enc.bultos.length + enc.asigs.length * 2 + 2;
    if (nEsc > MAX_ESCRITURAS) throw new Error(`Esta unión cambia ${nEsc} documentos y lo seguro en una sola operación es ${MAX_ESCRITURAS}. No se unió nada: pide ayuda a soporte para hacerla por partes.`);
    const fusRef = f.doc(col('Fusiones')), fusionId = fusRef.id, movRef = ref('Historial_Movimientos', 'fus-' + fusionId), iso = new Date().toISOString();
    return f.runTransaction(D, async (tx) => {
      // 1) lecturas (todas antes de escribir)
      const sIns = await Promise.all(ids.map(id => tx.get(ref('Insumos', id))));
      /* B.A.: un acta que reservó stock de una ficha quitada después de descubrir() se relee aquí, desde las reservas de la ficha */
      const conRes = [...new Set(sIns.flatMap((s, k) => (quitar.includes(ids[k]) && s.exists() ? Object.entries(s.data().reservas || {}).filter(([, v]) => num(v) > 0).map(([a]) => a) : [])))].filter(a => !enc.actas.includes(a));
      const idsActas = enc.actas.concat(conRes);
      if (nEsc + conRes.length > MAX_ESCRITURAS) throw new Error(`Esta unión cambia ${nEsc + conRes.length} documentos y lo seguro en una sola operación es ${MAX_ESCRITURAS}. No se unió nada.`);
      const sAct = await Promise.all(idsActas.map(id => tx.get(ref('Actas_Entrega', id))));
      const sSol = await Promise.all(enc.sols.map(id => tx.get(ref('Solicitudes_Insumos', id))));
      const sBul = await Promise.all(enc.bultos.map(id => tx.get(ref('Contadores', id))));
      const sAsV = await Promise.all(enc.asigs.map(id => tx.get(ref('Asignaciones_Ubicacion', id))));
      const destinos = new Map();
      sAsV.forEach((s, k) => { if (!s.exists()) return; const a = s.data(), nuevo = idAsignacionNueva(enc.asigs[k], a.insumoId, queda); if (!destinos.has(nuevo)) destinos.set(nuevo, null); });
      for (const id of destinos.keys()) destinos.set(id, await tx.get(ref('Asignaciones_Ubicacion', id)));
      // 2) validaciones con lo recién leído
      const grupo = sIns.map((s, k) => ({ id: ids[k], data: s.exists() ? s.data() : null }));
      grupo.forEach(x => {
        if (!x.data || !String(x.data.name || '').trim()) throw new Error(`La ficha ${x.id} ya no existe: vuelve a revisar.`);
        if (x.data.fusionadoEn) throw new Error(`«${x.data.name}» ya fue unida a otra ficha: vuelve a revisar.`);
        if (x.data.status === 'CUARENTENA') throw new Error(`«${x.data.name}» está en CUARENTENA: no se puede unir.`);
        const b = x.data.batches; if (Array.isArray(b) && b.length && b.reduce((t, l) => t + num(l.quantity), 0) !== num(x.data.quantity)) throw new Error(`«${x.data.name}» tiene lotes que no suman su total: corrígelo con un ajuste antes de unir.`);
      });
      const bods = new Set(grupo.map(x => norm(lugar(x.data))));
      if (bods.size > 1) throw new Error('Solo se unen fichas de la misma bodega. Para juntar stock de dos bodegas usa un traspaso.');
      const r = U().fusionar(grupo, queda), sobre = grupo.find(x => x.id === queda), bodega = lugar(sobre.data);
      const docs = [], ts = f.serverTimestamp();
      // 3) escrituras
      const nuevoS = { ...sobre.data, ...r.patch };
      tx.update(ref('Insumos', queda), { ...r.patch, isCritical: r.patch.quantity <= num(nuevoS.criticalLimit), updatedAt: ts });
      docs.push({ c: 'Insumos', id: queda, antes: sobre.data, modo: 'set', campos: ['quantity', 'batches'], huella: estable(tomar(nuevoS, ['quantity', 'batches'])) });
      const marca = { quantity: 0, cantidad: 0, batches: [], sobregiro: 0, sobregiroDetalle: [], reservado: 0, reservas: {}, isCritical: false, estado: 'FUSIONADO', fusionadoEn: queda, fusionadoEnISO: iso, fusionadoPor: user, fusionId };
      grupo.filter(x => x.id !== queda).forEach(x => {
        tx.update(ref('Insumos', x.id), { ...marca, updatedAt: ts });
        docs.push({ c: 'Insumos', id: x.id, antes: x.data, modo: 'set', campos: ['quantity', 'sobregiro', 'reservado', 'estado', 'fusionadoEn'], huella: estable(tomar(marca, ['quantity', 'sobregiro', 'reservado', 'estado', 'fusionadoEn'])) });
      });
      let nAct = 0, nSol = 0, nBul = 0, nAsig = 0;
      sAct.forEach((s, k) => { if (!s.exists()) return; const x = s.data(); if (!usaActa(x, set) || !actaEditable(x)) return;
        const items = x.items.map(i => (set.has(i.id) ? { ...i, id: queda } : i)); tx.update(ref('Actas_Entrega', idsActas[k]), { items }); nAct++;
        docs.push({ c: 'Actas_Entrega', id: idsActas[k], antes: x, modo: 'campos', campos: ['items', 'estado'], huella: estable(tomar({ ...x, items }, ['items', 'estado'])) }); });
      sSol.forEach((s, k) => { if (!s.exists()) return; const x = s.data(); if (!usaSolicitud(x, set)) return; const m = bloqueoSolicitud(x, set, enc.sols[k]); if (m) throw new Error(m);
        const lineas = repuntarLineas(x.lineas, quitar, queda); tx.update(ref('Solicitudes_Insumos', enc.sols[k]), { lineas }); nSol++;
        docs.push({ c: 'Solicitudes_Insumos', id: enc.sols[k], antes: x, modo: 'campos', campos: ['lineas'], huella: estable(tomar({ lineas }, ['lineas'])) }); });
      sBul.forEach((s, k) => { if (!s.exists() || !set.has(s.data().insumoId)) return; tx.set(ref('Contadores', enc.bultos[k]), { insumoId: queda }, { merge: true }); nBul++;
        docs.push({ c: 'Contadores', id: enc.bultos[k], antes: s.data(), modo: 'campos', campos: ['insumoId'], huella: estable({ insumoId: queda }) }); });
      const acum = new Map();   // id nuevo → datos que quedan
      sAsV.forEach((s, k) => {
        if (!s.exists()) return; const a = s.data(), idV = enc.asigs[k], idN = idAsignacionNueva(idV, a.insumoId, queda);
        if (!set.has(a.insumoId)) return;
        nAsig++;
        if (idN === idV) { tx.update(ref('Asignaciones_Ubicacion', idV), { insumoId: queda }); docs.push({ c: 'Asignaciones_Ubicacion', id: idV, antes: a, modo: 'campos', campos: ['insumoId'], huella: estable({ insumoId: queda }) }); return; }
        docs.push({ c: 'Asignaciones_Ubicacion', id: idV, antes: a, modo: 'set', huella: null });   // huella null = la unión lo quitó
        tx.delete(ref('Asignaciones_Ubicacion', idV));
        const sD = destinos.get(idN), base = acum.get(idN) || (sD && sD.exists() ? { ...sD.data() } : null);
        if (!base) { acum.set(idN, { ...a, insumoId: queda }); return; }
        if (a.modelo !== 'maximo' && base.modelo !== 'maximo') base.cantidad = num(base.cantidad) + num(a.cantidad);
        acum.set(idN, base);
      });
      acum.forEach((d, idN) => { const sD = destinos.get(idN); tx.set(ref('Asignaciones_Ubicacion', idN), d);
        docs.push({ c: 'Asignaciones_Ubicacion', id: idN, antes: sD && sD.exists() ? sD.data() : null, modo: 'set', huella: estable(tomar(d, ['insumoId', 'cantidad'])), campos: ['insumoId', 'cantidad'] }); });
      const movida = grupo.filter(x => x.id !== queda).reduce((t, x) => t + num(x.data.quantity), 0);
      const stockAntes = {}; grupo.forEach(x => { stockAntes[x.id] = num(x.data.quantity); });
      const efUnir = grupo.filter(x => x.id !== queda && num(x.data.quantity) !== 0).map(x => ({ insumoId: x.id, delta: -num(x.data.quantity) }));
      if (movida) efUnir.push({ insumoId: queda, delta: movida });
      const resumen = `Se unieron ${grupo.length} fichas de «${sobre.data.name}» en ${bodega}: stock ${grupo.map(x => num(x.data.quantity)).join(' + ')} = ${r.patch.quantity}. Quedan marcadas como unidas (no se borran): ${quitar.join(', ')}.`;
      const mov = { ref: movRef, type: 'UNIFICACION_STOCK', efecto: 'STOCK', insumoId: queda, insumoName: String(sobre.data.name), delta: 0, quantity: movida, batch: 'MULTI-LOTE', document: 'UNIFICACION', bodegaOrigen: bodega || 'AJUSTE', bodegaDestino: bodega || 'AJUSTE', user, observacion: resumen, observations: resumen, quitados: quitar, fusionId, ...(efUnir.length ? { efectos: efUnir } : {}) };
      if (window.SAR_Mov && window.SAR_Mov.registrar) window.SAR_Mov.registrar(tx, mov, { f, db: D });
      else { const m = { ...mov }; delete m.ref; tx.set(movRef, { ...m, origin: m.bodegaOrigen, dest: m.bodegaDestino, item: m.insumoName, date: ts }); }
      const fus = { id: fusionId, estado: 'ACTIVA', bodega, nombre: String(sobre.data.name), quedaId: queda, quitados: quitar, ids, usuario: user, fecha: ts, fechaISO: iso, movId: movRef.id,
        stockAntes, stockDespues: r.patch.quantity, hereda: r.hereda, conteo: { actas: nAct, solicitudes: nSol, cajas: nBul, ubicaciones: nAsig }, resumen, docs };
      if (estable(fus).length > MAX_BYTES) throw new Error('La foto para deshacer esta unión es demasiado grande (muchas actas o solicitudes). No se unió nada: pide ayuda a soporte.');
      tx.set(fusRef, fus);
      return { fusionId, id: queda, quitar, quantity: r.patch.quantity, conteo: fus.conteo };
    }).then(res => { if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) window.SAR_Bultos.invalidarCacheBultos(); return res; });
  }

  // ---------------- deshacer ----------------
  /** Restaura exactamente lo que había antes de la unión. Solo si la ficha que quedó no tuvo movimientos después y nada de lo escrito cambió. */
  async function deshacer(fusionId, usuario) {
    const f = fs(), D = db(), user = usuario || sesion() || 'admin', fusRef = ref('Fusiones', fusionId);
    const s0 = await f.getDoc(fusRef); if (!s0.exists()) throw new Error('No encontré esa unión.');
    const fu = s0.data(); if (fu.estado !== 'ACTIVA') throw new Error('Esa unión ya se deshizo.');
    const t0 = ms(fu.fecha), propios = new Set([fu.movId, fu.movId + '-deshacer', ...(Array.isArray(fu.movIds) ? fu.movIds : [])].filter(Boolean));
    const idsCheck = [...new Set([fu.quedaId].concat(fu.adoptados || [], fu.quitados || []).filter(Boolean))];
    for (const id of idsCheck) {
      const h = await leerTodos('Historial_Movimientos', 5000, [f.where('insumoId', '==', id)]);
      if (h == null) throw new Error('No pude revisar el historial (sin conexión o sin permiso): no se deshizo nada.');
      const post = h.filter(d => !propios.has(d.id) && ms(d.data().date) > t0).map(d => d.data()).sort((a, b) => ms(b.date) - ms(a.date));
      if (post.length) {
        const e = new Error(`No se puede deshacer: «${fu.nombre}» tuvo ${post.length} movimiento${post.length === 1 ? '' : 's'} después de la unión (el último: ${post[0].type || 'movimiento'} del ${fechaTxt(post[0].date)}). Separar ahora dejaría ese stock en la ficha equivocada. Si hace falta, corrígelo con un ajuste o un traspaso.`);
        e.code = 'sar/fusion-con-movimientos'; throw e;
      }
    }
    return f.runTransaction(D, async (tx) => {
      const sf = await tx.get(fusRef); if (!sf.exists() || sf.data().estado !== 'ACTIVA') throw new Error('Esa unión ya se deshizo.');
      const docs = sf.data().docs || [], snaps = await Promise.all(docs.map(d => tx.get(ref(d.c, d.id))));
      docs.forEach((d, k) => { const s = snaps[k], que = d.c === 'Insumos' ? 'la ficha' : d.c === 'Actas_Entrega' ? 'el acta' : d.c === 'Solicitudes_Insumos' ? 'la solicitud' : d.c === 'Contadores' ? 'la caja' : 'la ubicación';
        const ok = d.huella == null ? !s.exists() : (s.exists() && estable(tomar(s.data(), d.campos || [])) === d.huella);
        if (!ok) { const e = new Error(`No se puede deshacer: ${que} ${d.id} cambió después de la unión. Revisa ese cambio antes de separar.`); e.code = 'sar/fusion-cambio'; throw e; } });
      docs.forEach(d => { const r = ref(d.c, d.id);
        if (d.antes == null) tx.delete(r);
        else if (d.modo === 'campos') tx.update(r, tomar(d.antes, (d.campos || []).filter(c => d.antes[c] !== undefined)));
        else tx.set(r, d.antes); });
      const quedo = docs.find(d => d.c === 'Insumos' && d.id === sf.data().quedaId), bodega = sf.data().bodega || 'AJUSTE';
      const efDesh = [];
      docs.forEach((d, k) => {
        if (d.c !== 'Insumos') return;
        const antesQ = d.antes ? num(d.antes.quantity) : 0;
        const curQ = snaps[k] && snaps[k].exists() ? num(snaps[k].data().quantity) : 0;
        const dq = antesQ - curQ;
        if (dq !== 0) efDesh.push({ insumoId: d.id, delta: dq });
      });
      const obs = `Se deshizo la unión de «${sf.data().nombre}» en ${bodega}: cada ficha vuelve a su stock (${Object.values(sf.data().stockAntes || {}).join(' + ')}).`;
      const mov = { ref: ref('Historial_Movimientos', sf.data().movId + '-deshacer'), type: 'UNIFICACION_STOCK', efecto: 'STOCK', insumoId: sf.data().quedaId, insumoName: String((quedo && quedo.antes && quedo.antes.name) || sf.data().nombre), delta: 0, quantity: 0, batch: 'MULTI-LOTE', document: 'UNIFICACION', bodegaOrigen: bodega, bodegaDestino: bodega, user, observacion: obs, observations: obs, revierteA: sf.data().movId, fusionId, ...(efDesh.length ? { efectos: efDesh } : {}) };
      if (window.SAR_Mov && window.SAR_Mov.registrar) window.SAR_Mov.registrar(tx, mov, { f, db: D });
      else { const m = { ...mov }; delete m.ref; tx.set(mov.ref, { ...m, origin: bodega, dest: bodega, item: m.insumoName, date: f.serverTimestamp() }); }
      tx.update(fusRef, { estado: 'DESHECHA', deshechaPor: user, deshechaEnISO: new Date().toISOString(), deshechaFecha: f.serverTimestamp() });
      return { fusionId, restaurados: docs.length };
    }).then(res => { if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) window.SAR_Bultos.invalidarCacheBultos(); return res; });
  }

  /** Si `id` es una ficha unida, la ficha que quedó (sigue la cadena). → {id, data} o null */
  async function seguir(id) {
    const f = fs(); let actual = id;
    for (let i = 0; i < 6 && actual; i++) { const s = await f.getDoc(ref('Insumos', actual)); if (!s.exists()) return null; const d = s.data(); if (!d.fusionadoEn) return { id: actual, data: d }; actual = d.fusionadoEn; }
    return null;
  }
  async function recientes(n) {
    const f = fs(); let docs = null;
    try { const sn = await f.getDocs(f.query(col('Fusiones'), f.orderBy('fechaISO', 'desc'), f.limit(n || 20))); docs = sn.docs; } catch (e) { return []; }
    return docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.fechaISO || '').localeCompare(String(a.fechaISO || '')));
  }

  // ---------------- fusión controlada multi-bodega (#N/A -> SAR oficial, Bloque 2 WMS) ----------------
  function validarFichaUnible(x) {
    if (!x || !x.data || !String(x.data.name || '').trim()) throw new Error(`La ficha ${x && x.id ? x.id : ''} ya no existe: vuelve a revisar.`);
    if (!vigente(x.data)) throw new Error(`«${x.data.name}» ya fue unida a otra ficha: vuelve a revisar.`);
    if (x.data.status === 'CUARENTENA') throw new Error(`«${x.data.name}» está en CUARENTENA: no se puede unir.`);
    if (num(x.data.quantity) < 0) throw new Error(`«${x.data.name}» tiene stock negativo (${num(x.data.quantity)}): corrígelo con un ajuste antes de unir.`);
    const b = x.data.batches;
    if (Array.isArray(b) && b.some(l => num(l.quantity) < 0)) throw new Error(`«${x.data.name}» tiene un lote negativo: corrígelo con un ajuste antes de unir.`);
    if (Array.isArray(b) && b.length && b.reduce((t, l) => t + num(l.quantity), 0) !== num(x.data.quantity)) throw new Error(`«${x.data.name}» tiene lotes que no suman su total: corrígelo con un ajuste antes de unir.`);
  }

  /**
   * Planifica una fusión multi-bodega de 1+ fichas origen hacia el producto oficial (con SAR-...).
   * Invariante estricto: ninguna unidad cambia de bodega; el stock total por bodega antes y después es idéntico.
   */
  function planificarMultiBodega(oficialMaster, fichasOficiales, origenDocs) {
    if (!U()) throw new Error('Falta unificar-duplicados.js.');
    if (!oficialMaster || !oficialMaster.id || !oficialMaster.data) throw new Error('El producto oficial elegido no existe.');
    validarFichaUnible(oficialMaster);
    const sar = codigoSARValido(oficialMaster.data);
    if (!sar) throw new Error('El producto destino debe tener un código oficial SAR-… válido.');
    const origs = (origenDocs || []).filter(Boolean);
    if (!origs.length) throw new Error('Elige al menos un producto duplicado / #N/A de origen.');

    const ofiPorBodega = new Map(), idsOfi = new Set();
    [oficialMaster].concat(fichasOficiales || []).forEach(x => {
      if (!x || !x.id || !x.data || !vigente(x.data) || x.data.status === 'CUARENTENA') return;
      if (codigoSARValido(x.data) !== sar && x.id !== oficialMaster.id) return;
      idsOfi.add(x.id);
      const bk = norm(lugar(x.data));
      if (!bk) return;
      if (!ofiPorBodega.has(bk) || x.id === oficialMaster.id) ofiPorBodega.set(bk, x);
    });

    const vistosOrig = new Set();
    const origenPorBodega = new Map();
    origs.forEach(x => {
      if (vistosOrig.has(x.id)) return;
      vistosOrig.add(x.id);
      if (idsOfi.has(x.id)) throw new Error(`«${x.data && x.data.name ? x.data.name : x.id}» ya pertenece al producto oficial ${sar}.`);
      validarFichaUnible(x);
      const bod = lugar(x.data) || 'Bodega Central';
      const bk = norm(bod);
      if (!origenPorBodega.has(bk)) origenPorBodega.set(bk, { bodega: bod, docs: [] });
      origenPorBodega.get(bk).docs.push(x);
    });

    const sd = oficialMaster.data;
    const nombreOficial = String(sd.name || sd.nombre || sd.descripcion || '').trim();
    const todasFichas = [...ofiPorBodega.values(), ...origs];
    const mpOficial = String((todasFichas.find(x => String(x.data.codigoMP || '').replace(/\D/g, '')) || { data: {} }).data.codigoMP || '').trim();
    const catOficial = String(sd.category || sd.categoria || (todasFichas.find(x => x.data.category || x.data.categoria) || { data: {} }).data.category || 'General').trim();
    const tipoOficial = ['medico', 'aseo', 'oficina'].includes(sd.tipoInsumo) ? sd.tipoInsumo : 'medico';
    const pcOficial = num(sd.unidadesPorCaja) || num((todasFichas.find(x => num(x.data.unidadesPorCaja) > 0) || { data: {} }).data.unidadesPorCaja);
    const puOficial = num(sd.unitPrice) || num((todasFichas.find(x => num(x.data.unitPrice) > 0) || { data: {} }).data.unitPrice);

    const nomNorm = norm(nombreOficial);
    const nombresMap = new Map();
    const addNombre = (n) => { const t = String(n || '').trim(), k = norm(t); if (k && k !== nomNorm && !nombresMap.has(k)) nombresMap.set(k, t); };
    todasFichas.forEach(x => {
      if (!idsOfi.has(x.id)) addNombre(x.data.name);
      (Array.isArray(x.data.nombresAnteriores) ? x.data.nombresAnteriores : []).forEach(addNombre);
    });
    const nombresAnteriores = [...nombresMap.values()].slice(-30);

    const aliasMap = new Map();
    const addAlias = (a) => { const t = String(a || '').trim(), k = norm(t); if (k && k !== nomNorm && !aliasMap.has(k)) aliasMap.set(k, t); };
    todasFichas.forEach(x => {
      if (!idsOfi.has(x.id)) addAlias(x.data.name);
      (Array.isArray(x.data.aliases) ? x.data.aliases : []).forEach(addAlias);
    });
    const aliases = [...aliasMap.values()].slice(-40);

    const stockPorBodegaAntes = {};
    todasFichas.forEach(x => { const b = lugar(x.data) || 'Bodega Central'; stockPorBodegaAntes[b] = num(stockPorBodegaAntes[b]) + num(x.data.quantity); });

    const operaciones = [];
    origenPorBodega.forEach((grp, bk) => {
      if (ofiPorBodega.has(bk)) {
        const ofi = ofiPorBodega.get(bk);
        const r = U().fusionar([ofi, ...grp.docs], ofi.id);
        const bod = lugar(ofi.data) || grp.bodega;
        operaciones.push({
          tipo: 'FUSIONAR_MISMA_BODEGA',
          bodega: bod,
          destinoId: ofi.id,
          destinoAntes: ofi.data,
          quitar: grp.docs,
          patch: { ...r.patch, codigoSAR: sar, code: sar, productoMaestroId: sar, provisional: false },
          stockAntes: num(ofi.data.quantity) + grp.docs.reduce((t, x) => t + num(x.data.quantity), 0),
          stockDespues: num(r.patch.quantity),
          lotesDespues: r.patch.batches.length
        });
      } else {
        const sugId = U().sugerir(grp.docs).id;
        const sobre = grp.docs.find(x => x.id === sugId) || grp.docs[0];
        const otras = grp.docs.filter(x => x.id !== sobre.id);
        let basePatch;
        if (grp.docs.length > 1) {
          basePatch = U().fusionar(grp.docs, sobre.id).patch;
        } else {
          const d = sobre.data;
          const b = lotesDe(d).map(l => ({ ...l, batch: String(l.batch || 'S/L').toUpperCase(), quantity: num(l.quantity) }));
          basePatch = { quantity: num(d.quantity), cantidad: num(d.quantity), batches: b, sobregiro: num(d.sobregiro), sobregiroDetalle: Array.isArray(d.sobregiroDetalle) ? d.sobregiroDetalle : [] };
          if (num(d.reservado) > 0 || Object.keys(d.reservas || {}).length) { basePatch.reservado = num(d.reservado); basePatch.reservas = { ...(d.reservas || {}) }; }
        }
        const bod = lugar(sobre.data) || grp.bodega;
        const patch = {
          ...basePatch,
          name: nombreOficial,
          nombre: nombreOficial,
          descripcion: nombreOficial,
          name_lowercase: nombreOficial.toLowerCase(),
          codigoSAR: sar,
          code: sar,
          productoMaestroId: sar,
          provisional: false,
          ...(!String(sobre.data.codigoMP || '').replace(/\D/g, '') && mpOficial ? { codigoMP: mpOficial } : {}),
          ...((!sobre.data.category || sobre.data.category === 'General') && catOficial ? { category: catOficial, categoria: catOficial } : {}),
          ...(!sobre.data.tipoInsumo && tipoOficial ? { tipoInsumo: tipoOficial } : {}),
          ...(num(sobre.data.unidadesPorCaja) <= 0 && pcOficial > 0 ? { unidadesPorCaja: pcOficial } : {}),
          ...(num(sobre.data.unitPrice) <= 0 && puOficial > 0 ? { unitPrice: puOficial } : {})
        };
        operaciones.push({
          tipo: 'ADOPTAR_EN_BODEGA',
          bodega: bod,
          destinoId: sobre.id,
          destinoAntes: sobre.data,
          quitar: otras,
          patch,
          stockAntes: grp.docs.reduce((t, x) => t + num(x.data.quantity), 0),
          stockDespues: num(patch.quantity),
          lotesDespues: Array.isArray(patch.batches) ? patch.batches.length : 0
        });
      }
    });

    const adoptados = operaciones.filter(o => o.tipo === 'ADOPTAR_EN_BODEGA').map(o => o.destinoId);
    const quitados = operaciones.flatMap(o => o.quitar.map(x => x.id));
    const idsFusSet = new Set();
    todasFichas.forEach(x => { if (Array.isArray(x.data.idsFusionados)) x.data.idsFusionados.forEach(id => idsFusSet.add(String(id))); });
    quitados.forEach(id => idsFusSet.add(id));
    const idsFusionados = [...idsFusSet].filter(id => id && !idsOfi.has(id) && !adoptados.includes(id)).slice(-80);

    const stockPorBodegaDespues = {};
    ofiPorBodega.forEach(x => {
      if (!operaciones.some(o => o.destinoId === x.id)) {
        const b = lugar(x.data) || 'Bodega Central';
        stockPorBodegaDespues[b] = num(stockPorBodegaDespues[b]) + num(x.data.quantity);
      }
    });
    operaciones.forEach(o => { stockPorBodegaDespues[o.bodega] = num(stockPorBodegaDespues[o.bodega]) + num(o.stockDespues); });
    Object.keys({ ...stockPorBodegaAntes, ...stockPorBodegaDespues }).forEach(b => {
      if (num(stockPorBodegaAntes[b]) !== num(stockPorBodegaDespues[b])) {
        throw new Error(`Protección de bodega: el stock de «${b}» cambiaría (${num(stockPorBodegaAntes[b])} → ${num(stockPorBodegaDespues[b])}). Operación abortada.`);
      }
    });

    return {
      codigoSAR: sar,
      oficialMasterId: oficialMaster.id,
      oficialesIds: [...idsOfi],
      nombreOficial,
      codigoMP: mpOficial,
      aliases,
      nombresAnteriores,
      idsFusionados,
      operaciones,
      adoptados,
      quitados,
      stockPorBodegaAntes,
      stockPorBodegaDespues
    };
  }

  async function contarMovsIds(ids) {
    const f = fs(), unicos = [...new Set((ids || []).filter(Boolean))], vistos = new Set();
    for (let i = 0; i < unicos.length; i += 10) {
      const ch = unicos.slice(i, i + 10);
      for (const campo of ['insumoId', 'idInsumoOrigen', 'idInsumoDestino']) {
        const docs = await leerTodos('Historial_Movimientos', 1000, [f.where(campo, 'in', ch)]);
        (docs || []).forEach(d => vistos.add(d.id));
      }
    }
    return vistos.size;
  }

  async function leerHermanosSAR(sar, excluirId) {
    const f = fs(), m = new Map();
    for (const campo of ['codigoSAR', 'code']) {
      const docs = await leerTodos('Insumos', 100, [f.where(campo, '==', sar)]);
      (docs || []).forEach(d => { if (d.id !== excluirId && vigente(d.data())) m.set(d.id, { id: d.id, data: d.data() }); });
    }
    return [...m.values()];
  }

  async function leerBultosIds(ids) {
    const unicos = [...new Set((ids || []).filter(Boolean))], encontrados = new Map();
    if (!unicos.length) return [];
    const todos = await leerTodosBultos();
    if (todos == null) throw new Error('No pude revisar los bultos (sin conexión o sin permiso): no se une nada.');
    const set = new Set(unicos);
    todos.forEach(d => { if (set.has(d.data().insumoId)) encontrados.set(d.id, d.data()); });
    return [...encontrados.keys()];
  }

  /** Previsualiza la fusión controlada multi-bodega sin escribir nada. */
  async function previsualizarMultiBodega(oficialId, origenIds) {
    const f = fs();
    const origIds = [...new Set((origenIds || []).filter(Boolean))];
    if (!oficialId) throw new Error('Elige el producto destino oficial (SAR-…).');
    if (!origIds.length) throw new Error('Elige al menos un producto duplicado / #N/A.');
    const sOfi = await f.getDoc(ref('Insumos', oficialId));
    if (!sOfi.exists()) throw new Error('El producto oficial elegido ya no existe.');
    const oficialMaster = { id: sOfi.id, data: sOfi.data() };
    const sar = codigoSARValido(oficialMaster.data);
    if (!sar) throw new Error('El producto destino debe tener un código oficial SAR-… válido.');
    const [fichasOficiales, origenSnaps] = await Promise.all([
      leerHermanosSAR(sar, oficialId),
      Promise.all(origIds.map(id => f.getDoc(ref('Insumos', id))))
    ]);
    const origenDocs = origenSnaps.map((s, k) => ({ id: origIds[k], data: s.exists() ? s.data() : null }));
    const plan = planificarMultiBodega(oficialMaster, fichasOficiales, origenDocs);
    const enc = plan.quitados.length ? await descubrir(plan.quitados) : { actas: [], sols: [], bultos: [], asigs: [] };
    if (plan.adoptados.length) {
      const solsAd = await leerTodos('Solicitudes_Insumos', 2000);
      if (solsAd == null) throw new Error('No pude revisar las solicitudes (sin conexión o sin permiso): no se une nada.');
      const setAd = new Set(plan.adoptados);
      solsAd.forEach(d => { const x = d.data(); if (!usaSolicitud(x, setAd)) return; const m = bloqueoSolicitud(x, setAd, d.id); if (m) throw new Error(m); });
    }
    const bultosAdoptados = plan.adoptados.length ? await leerBultosIds(plan.adoptados) : [];
    const movsVinculados = await contarMovsIds(origIds);
    const masterTocado = plan.operaciones.some(o => o.destinoId === plan.oficialMasterId) ? 0 : 1;
    const nEsc = plan.operaciones.length + plan.quitados.length + masterTocado + enc.actas.length + enc.sols.length + enc.bultos.length + bultosAdoptados.length + enc.asigs.length * 2 + plan.operaciones.length + 1;
    return { plan, enc, bultosAdoptados, movsVinculados, nEsc };
  }

  /** Ejecuta la fusión multi-bodega en UNA sola transacción atómica, conservando bodega, ubicación y lotes de cada existencia. */
  async function unirMultiBodega(oficialId, origenIds, usuario) {
    const f = fs(), D = db(), user = usuario || sesion() || 'admin';
    const prev = await previsualizarMultiBodega(oficialId, origenIds);
    const { plan, enc, bultosAdoptados, nEsc } = prev;
    if (nEsc > MAX_ESCRITURAS) throw new Error(`Esta unificación cambia ${nEsc} documentos y lo seguro en una sola operación es ${MAX_ESCRITURAS}. Divide los duplicados en lotes más pequeños.`);

    const fusRef = f.doc(col('Fusiones')), fusionId = fusRef.id, iso = new Date().toISOString();
    const allInsumoIds = [...new Set([plan.oficialMasterId, ...plan.oficialesIds, ...plan.operaciones.map(o => o.destinoId), ...plan.quitados, ...origenIds])];

    return f.runTransaction(D, async (tx) => {
      // 1) Lecturas frescas en la tx
      const sIns = await Promise.all(allInsumoIds.map(id => tx.get(ref('Insumos', id))));
      const porId = new Map();
      sIns.forEach((s, k) => { if (s.exists()) porId.set(allInsumoIds[k], { id: allInsumoIds[k], data: s.data() }); });

      const quitarSet = new Set(plan.quitados);
      const conRes = [...new Set(plan.quitados.flatMap(id => { const x = porId.get(id); return x ? Object.entries(x.data.reservas || {}).filter(([, v]) => num(v) > 0).map(([a]) => a) : []; }))].filter(a => !enc.actas.includes(a));
      const idsActas = enc.actas.concat(conRes);
      if (nEsc + conRes.length > MAX_ESCRITURAS) throw new Error(`Esta unificación cambia ${nEsc + conRes.length} documentos y supera el máximo seguro (${MAX_ESCRITURAS}).`);

      const [sAct, sSol, sBulQ, sBulA, sAsV] = await Promise.all([
        Promise.all(idsActas.map(id => tx.get(ref('Actas_Entrega', id)))),
        Promise.all(enc.sols.map(id => tx.get(ref('Solicitudes_Insumos', id)))),
        Promise.all(enc.bultos.map(id => tx.get(ref('Contadores', id)))),
        Promise.all(bultosAdoptados.map(id => tx.get(ref('Contadores', id)))),
        Promise.all(enc.asigs.map(id => tx.get(ref('Asignaciones_Ubicacion', id))))
      ]);

      const oficialFresh = porId.get(plan.oficialMasterId);
      const hermanosFresh = plan.oficialesIds.filter(id => id !== plan.oficialMasterId).map(id => porId.get(id)).filter(Boolean);
      const origenesFresh = [...new Set(origenIds)].map(id => porId.get(id) || { id, data: null });
      const planFresh = planificarMultiBodega(oficialFresh, hermanosFresh, origenesFresh);

      const destPorQuitado = new Map();
      planFresh.operaciones.forEach(op => op.quitar.forEach(q => destPorQuitado.set(q.id, op.destinoId)));

      const destinosAsig = new Map();
      sAsV.forEach((s, k) => {
        if (!s.exists()) return;
        const a = s.data(), destId = destPorQuitado.get(a.insumoId);
        if (!destId) return;
        const nuevo = idAsignacionNueva(enc.asigs[k], a.insumoId, destId);
        if (!destinosAsig.has(nuevo)) destinosAsig.set(nuevo, null);
      });
      for (const id of destinosAsig.keys()) destinosAsig.set(id, await tx.get(ref('Asignaciones_Ubicacion', id)));

      // 2) Escrituras atómicas
      const docs = [], ts = f.serverTimestamp();
      const idsActualizados = new Set();

      planFresh.operaciones.forEach(op => {
        const patchCompleto = {
          ...op.patch,
          aliases: planFresh.aliases,
          nombresAnteriores: planFresh.nombresAnteriores,
          idsFusionados: planFresh.idsFusionados,
          isCritical: num(op.patch.quantity) <= num(op.destinoAntes.criticalLimit || op.destinoAntes.stock_minimo || 50),
          updatedAt: ts
        };
        tx.update(ref('Insumos', op.destinoId), patchCompleto);
        idsActualizados.add(op.destinoId);
        const nuevoD = { ...op.destinoAntes, ...patchCompleto };
        docs.push({
          c: 'Insumos', id: op.destinoId, antes: op.destinoAntes, modo: 'set',
          campos: ['quantity', 'batches', 'name', 'codigoSAR'],
          huella: estable(tomar(nuevoD, ['quantity', 'batches', 'name', 'codigoSAR']))
        });

        op.quitar.forEach(q => {
          const marca = { quantity: 0, cantidad: 0, batches: [], sobregiro: 0, sobregiroDetalle: [], reservado: 0, reservas: {}, isCritical: false, estado: 'FUSIONADO', fusionadoEn: op.destinoId, fusionadoEnISO: iso, fusionadoPor: user, fusionId };
          tx.update(ref('Insumos', q.id), { ...marca, updatedAt: ts });
          docs.push({
            c: 'Insumos', id: q.id, antes: q.data, modo: 'set',
            campos: ['quantity', 'sobregiro', 'reservado', 'estado', 'fusionadoEn'],
            huella: estable(tomar(marca, ['quantity', 'sobregiro', 'reservado', 'estado', 'fusionadoEn']))
          });
        });
      });

      if (!idsActualizados.has(planFresh.oficialMasterId)) {
        const metaOfi = { aliases: planFresh.aliases, nombresAnteriores: planFresh.nombresAnteriores, idsFusionados: planFresh.idsFusionados, updatedAt: ts };
        tx.update(ref('Insumos', planFresh.oficialMasterId), metaOfi);
        const nuevoM = { ...oficialFresh.data, ...metaOfi };
        docs.push({
          c: 'Insumos', id: planFresh.oficialMasterId, antes: oficialFresh.data, modo: 'set',
          campos: ['aliases', 'nombresAnteriores', 'idsFusionados'],
          huella: estable(tomar(nuevoM, ['aliases', 'nombresAnteriores', 'idsFusionados']))
        });
      }

      let nAct = 0, nSol = 0, nBul = 0, nAsig = 0;
      const mapearId = (v) => destPorQuitado.get(v) || v;
      sAct.forEach((s, k) => {
        if (!s.exists()) return;
        const x = s.data(); if (!usaActa(x, quitarSet) || !actaEditable(x)) return;
        const items = x.items.map(i => (destPorQuitado.has(i.id) ? { ...i, id: destPorQuitado.get(i.id) } : i));
        tx.update(ref('Actas_Entrega', idsActas[k]), { items }); nAct++;
        docs.push({ c: 'Actas_Entrega', id: idsActas[k], antes: x, modo: 'campos', campos: ['items', 'estado'], huella: estable(tomar({ ...x, items }, ['items', 'estado'])) });
      });
      sSol.forEach((s, k) => {
        if (!s.exists()) return;
        const x = s.data(); if (!usaSolicitud(x, quitarSet)) return;
        const m = bloqueoSolicitud(x, quitarSet, enc.sols[k]); if (m) throw new Error(m);
        const lineas = (x.lineas || []).map(l => ({
          ...l,
          ...(l.insumoId ? { insumoId: mapearId(l.insumoId) } : {}),
          ...(Array.isArray(l.seleccion) ? { seleccion: l.seleccion.map(z => ({ ...z, insumoId: mapearId(z.insumoId) })) } : {}),
          ...(l.transito && typeof l.transito === 'object' ? { transito: Object.fromEntries(Object.entries(l.transito).map(([k2, v]) => [k2, mapearId(v)])) } : {})
        }));
        tx.update(ref('Solicitudes_Insumos', enc.sols[k]), { lineas }); nSol++;
        docs.push({ c: 'Solicitudes_Insumos', id: enc.sols[k], antes: x, modo: 'campos', campos: ['lineas'], huella: estable(tomar({ lineas }, ['lineas'])) });
      });

      const actBulto = (bId, bData, nuevoInsumoId) => {
        const upd = {
          ...(nuevoInsumoId ? { insumoId: nuevoInsumoId } : {}),
          nombre: planFresh.nombreOficial,
          codigoSAR: planFresh.codigoSAR,
          ...(planFresh.codigoMP ? { codigoMP: planFresh.codigoMP } : {})
        };
        tx.set(ref('Contadores', bId), upd, { merge: true }); nBul++;
        const nuevoB = { ...bData, ...upd };
        docs.push({ c: 'Contadores', id: bId, antes: bData, modo: 'set', campos: ['insumoId', 'nombre', 'codigoSAR'], huella: estable(tomar(nuevoB, ['insumoId', 'nombre', 'codigoSAR'])) });
      };
      sBulQ.forEach((s, k) => { if (!s.exists()) return; const d = s.data(); if (destPorQuitado.has(d.insumoId)) actBulto(enc.bultos[k], d, destPorQuitado.get(d.insumoId)); });
      sBulA.forEach((s, k) => { if (!s.exists()) return; actBulto(bultosAdoptados[k], s.data(), null); });

      const acum = new Map();
      sAsV.forEach((s, k) => {
        if (!s.exists()) return;
        const a = s.data(), destId = destPorQuitado.get(a.insumoId);
        if (!destId) return;
        const idV = enc.asigs[k], idN = idAsignacionNueva(idV, a.insumoId, destId);
        nAsig++;
        if (idN === idV) {
          tx.update(ref('Asignaciones_Ubicacion', idV), { insumoId: destId });
          docs.push({ c: 'Asignaciones_Ubicacion', id: idV, antes: a, modo: 'campos', campos: ['insumoId'], huella: estable({ insumoId: destId }) });
          return;
        }
        docs.push({ c: 'Asignaciones_Ubicacion', id: idV, antes: a, modo: 'set', huella: null });
        tx.delete(ref('Asignaciones_Ubicacion', idV));
        const sD = destinosAsig.get(idN), base = acum.get(idN) || (sD && sD.exists() ? { ...sD.data() } : null);
        if (!base) { acum.set(idN, { ...a, insumoId: destId }); return; }
        if (a.modelo !== 'maximo' && base.modelo !== 'maximo') base.cantidad = num(base.cantidad) + num(a.cantidad);
        acum.set(idN, base);
      });
      acum.forEach((d, idN) => {
        const sD = destinosAsig.get(idN);
        tx.set(ref('Asignaciones_Ubicacion', idN), d);
        docs.push({ c: 'Asignaciones_Ubicacion', id: idN, antes: sD && sD.exists() ? sD.data() : null, modo: 'set', huella: estable(tomar(d, ['insumoId', 'cantidad'])), campos: ['insumoId', 'cantidad'] });
      });

      // 3) Asientos inmutables en Historial_Movimientos (delta 0, misma bodega en origen y destino)
      const movIds = [];
      planFresh.operaciones.forEach((op, k) => {
        const mId = 'fus-' + fusionId + '-' + k, mRef = ref('Historial_Movimientos', mId);
        movIds.push(mId);
        const movida = op.quitar.reduce((t, x) => t + num(x.data.quantity), 0);
        const efOp = op.tipo === 'FUSIONAR_MISMA_BODEGA'
          ? [...op.quitar.filter(x => num(x.data.quantity) !== 0).map(x => ({ insumoId: x.id, delta: -num(x.data.quantity) })), ...(movida ? [{ insumoId: op.destinoId, delta: movida }] : [])]
          : [];
        const texto = op.tipo === 'ADOPTAR_EN_BODEGA'
          ? `Adopción de identidad oficial ${planFresh.codigoSAR} «${planFresh.nombreOficial}» en ${op.bodega} (stock preservado: ${op.stockDespues} u., sin traslado entre bodegas).`
          : `Unificación en ${op.bodega} hacia ${planFresh.codigoSAR} «${planFresh.nombreOficial}»: ${op.stockAntes} u. consolidadas en ${op.destinoId}.`;
        const mov = {
          ref: mRef, type: 'UNIFICACION_STOCK', efecto: 'STOCK', insumoId: op.destinoId, insumoName: planFresh.nombreOficial,
          codigoSAR: planFresh.codigoSAR, delta: 0, quantity: movida, batch: 'MULTI-LOTE', document: 'UNIFICACION',
          bodegaOrigen: op.bodega, bodegaDestino: op.bodega, user, observacion: texto, observations: texto,
          quitados: op.quitar.map(x => x.id), fusionId, ...(efOp.length ? { efectos: efOp } : {})
        };
        if (window.SAR_Mov && window.SAR_Mov.registrar) window.SAR_Mov.registrar(tx, mov, { f, db: D });
        else { const m = { ...mov }; delete m.ref; tx.set(mRef, { ...m, origin: op.bodega, dest: op.bodega, item: planFresh.nombreOficial, date: ts }); }
      });

      const stockAntes = {};
      origenesFresh.forEach(x => { if (x.data) stockAntes[x.id] = num(x.data.quantity); });
      planFresh.operaciones.forEach(op => { stockAntes[op.destinoId] = num(op.destinoAntes.quantity); });

      const resumen = `Unificación multi-bodega hacia ${planFresh.codigoSAR} «${planFresh.nombreOficial}» en ${planFresh.operaciones.length} bodega(s): ${planFresh.operaciones.map(o => `${o.bodega} (${o.stockDespues} u.)`).join(', ')}.`;
      const fus = {
        id: fusionId, estado: 'ACTIVA', modo: 'multibodega', bodega: planFresh.operaciones.map(o => o.bodega).join(', '),
        bodegas: planFresh.operaciones.map(o => o.bodega), codigoSAR: planFresh.codigoSAR,
        nombre: planFresh.nombreOficial, quedaId: planFresh.oficialMasterId, adoptados: planFresh.adoptados,
        quitados: planFresh.quitados, ids: allInsumoIds, usuario: user, fecha: ts, fechaISO: iso,
        movId: movIds[0] || ('fus-' + fusionId), movIds, stockAntes,
        stockDespues: planFresh.operaciones.reduce((t, o) => t + num(o.stockDespues), 0),
        stockPorBodegaAntes: planFresh.stockPorBodegaAntes, stockPorBodegaDespues: planFresh.stockPorBodegaDespues,
        conteo: { actas: nAct, solicitudes: nSol, cajas: nBul, ubicaciones: nAsig }, resumen, docs
      };
      if (estable(fus).length > MAX_BYTES) throw new Error('La foto para deshacer esta unión es demasiado grande. Divide la unificación en lotes más pequeños.');
      tx.set(fusRef, fus);
      return { fusionId, codigoSAR: planFresh.codigoSAR, operaciones: planFresh.operaciones, adoptados: planFresh.adoptados, quitados: planFresh.quitados, conteo: fus.conteo };
    }).then(res => { if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) window.SAR_Bultos.invalidarCacheBultos(); return res; });
  }

  /** Asistente controlado para unir productos #N/A / duplicados hacia un producto oficial SAR-... sin mover stock entre bodegas. */
  async function abrirAsistenteMultiBodega(alTerminar) {
    if (!esAdmin()) { toast('Solo administración', 'La unificación controlada de productos es exclusiva de administración.', 'warning'); return; }
    const ov = modal('<p class="act-hint">Cargando catálogo de productos…</p>'), caja = ov.querySelector('.fus-dlg'), f = fs();
    let docs = [];
    try {
      if (Array.isArray(window.globalInventorySnapshots) && window.globalInventorySnapshots.length) {
        docs = window.globalInventorySnapshots.map(s => ({ id: s.id, data: typeof s.data === 'function' ? s.data() : s.data })).filter(x => x.data && vigente(x.data));
      } else {
        const sn = await f.getDocs(f.query(col('Insumos'), f.limit(5000)));
        sn.forEach(s => { const d = s.data(); if (vigente(d)) docs.push({ id: s.id, data: d }); });
      }
    } catch (e) {
      caja.innerHTML = `<p class="act-err">${esc(e.message || e)}</p><button type="button" class="btn btn-outline" data-x>Cerrar</button>`;
      caja.querySelector('[data-x]').onclick = () => ov.remove();
      return;
    }

    const oficialesPorSAR = new Map();
    docs.forEach(x => {
      const sar = codigoSARValido(x.data);
      if (!sar || x.data.status === 'CUARENTENA') return;
      const cur = oficialesPorSAR.get(sar);
      if (!cur || num(x.data.quantity) > num(cur.data.quantity)) oficialesPorSAR.set(sar, x);
    });
    const oficiales = [...oficialesPorSAR.values()].sort((a, b) => String(a.data.name || '').localeCompare(String(b.data.name || ''), 'es'));
    const disponiblesOrig = docs.filter(x => x.data.status !== 'CUARENTENA').sort((a, b) => String(a.data.name || '').localeCompare(String(b.data.name || ''), 'es'));

    caja.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:8px;">
        <div>
          <h3 style="margin:0 0 4px;">Unificar producto duplicado (#N/A → Oficial SAR)</h3>
          <p class="act-hint" style="margin:0;">Selecciona el producto destino oficial (<code>SAR-…</code>) y uno o más duplicados / <code>#N/A</code>. Cada existencia conserva intacta su bodega, ubicación y lotes.</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-x aria-label="Cerrar">Cerrar</button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;margin-top:10px;">
        <div style="border:1px solid #e2e8f0;border-radius:10px;padding:12px;">
          <label style="font-weight:700;display:block;margin-bottom:6px;">1. Producto destino oficial (SAR-…)</label>
          <input type="search" id="fus-mb-q-dest" class="form-control" placeholder="Buscar por nombre, código SAR o ID MP…" autocomplete="off" style="margin-bottom:8px;">
          <div id="fus-mb-list-dest" style="max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:6px;"></div>
        </div>
        <div style="border:1px solid #e2e8f0;border-radius:10px;padding:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
            <label style="font-weight:700;">2. Productos origen (duplicados / #N/A)</label>
            <label style="font-size:12px;color:#475569;display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" id="fus-mb-solo-na" checked> Solo #N/A / provisionales</label>
          </div>
          <input type="search" id="fus-mb-q-orig" class="form-control" placeholder="Buscar duplicados por nombre, bodega o ID…" autocomplete="off" style="margin-bottom:8px;">
          <div id="fus-mb-list-orig" style="max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:6px;"></div>
        </div>
      </div>
      <div id="fus-mb-prev" style="margin-top:12px;"></div>
      <div id="fus-mb-err" class="act-err" style="color:#b42318;font-weight:600;margin-top:8px;"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:14px;">
        <button type="button" class="btn btn-outline" data-x>Cancelar</button>
        <button type="button" class="btn btn-outline" id="fus-mb-ver" disabled>Ver vista previa</button>
        <button type="button" class="btn btn-primary" id="fus-mb-ok" disabled>Confirmar unificación</button>
      </div>`;

    caja.querySelectorAll('[data-x]').forEach(b => b.onclick = () => ov.remove());
    const qDest = caja.querySelector('#fus-mb-q-dest'), lDest = caja.querySelector('#fus-mb-list-dest');
    const qOrig = caja.querySelector('#fus-mb-q-orig'), lOrig = caja.querySelector('#fus-mb-list-orig'), chkNA = caja.querySelector('#fus-mb-solo-na');
    const prevEl = caja.querySelector('#fus-mb-prev'), errEl = caja.querySelector('#fus-mb-err');
    const btnVer = caja.querySelector('#fus-mb-ver'), btnOk = caja.querySelector('#fus-mb-ok');

    let destId = '', origSet = new Set(), ultimaPrev = null;
    const refrescarBotones = () => {
      btnVer.disabled = !(destId && origSet.size > 0);
      btnOk.disabled = !(ultimaPrev && ultimaPrev.oficialId === destId && ultimaPrev.origKey === [...origSet].sort().join(','));
    };

    const pintarDest = () => {
      const q = norm(qDest.value);
      const vis = oficiales.filter(x => !q || norm(x.data.name).includes(q) || norm(codigoSARValido(x.data)).includes(q) || String(x.data.codigoMP || '').includes(q)).slice(0, 60);
      lDest.innerHTML = vis.length ? vis.map(x => {
        const sar = codigoSARValido(x.data);
        const chk = destId === x.id;
        return `<label style="display:flex;gap:8px;align-items:flex-start;padding:6px 8px;border:1px solid ${chk ? '#2563eb' : '#e2e8f0'};border-radius:8px;cursor:pointer;font-size:12.5px;">
          <input type="radio" name="fus-mb-dest" value="${esc(x.id)}"${chk ? ' checked' : ''}>
          <span><b>${esc(sar)}</b> · ${esc(x.data.name)}<br><small style="color:#64748b;">${esc(lugar(x.data))} · Stock ${num(x.data.quantity)}${x.data.codigoMP ? ' · ID ' + esc(x.data.codigoMP) : ''}</small></span>
        </label>`;
      }).join('') : '<p class="act-hint">Sin productos oficiales SAR coincidentes.</p>';
    };

    const pintarOrig = () => {
      const q = norm(qOrig.value), soloNA = chkNA.checked;
      const destSar = destId ? codigoSARValido((oficiales.find(x => x.id === destId) || {}).data) : '';
      const vis = disponiblesOrig.filter(x => {
        if (x.id === destId || (destSar && codigoSARValido(x.data) === destSar)) return false;
        if (soloNA && codigoSARValido(x.data) && !x.data.provisional) return false;
        return !q || norm(x.data.name).includes(q) || norm(lugar(x.data)).includes(q) || String(x.data.codigoMP || '').includes(q);
      }).slice(0, 80);
      lOrig.innerHTML = vis.length ? vis.map(x => {
        const sar = codigoSARValido(x.data) || '#N/A';
        const chk = origSet.has(x.id);
        return `<label style="display:flex;gap:8px;align-items:flex-start;padding:6px 8px;border:1px solid ${chk ? '#2563eb' : '#e2e8f0'};border-radius:8px;cursor:pointer;font-size:12.5px;">
          <input type="checkbox" name="fus-mb-orig" value="${esc(x.id)}"${chk ? ' checked' : ''}>
          <span><b>${esc(sar)}</b> · ${esc(x.data.name)}<br><small style="color:#64748b;">${esc(lugar(x.data))} · Stock ${num(x.data.quantity)}${x.data.provisional ? ' · provisional' : ''}</small></span>
        </label>`;
      }).join('') : '<p class="act-hint">Sin registros coincidentes.</p>';
    };

    lDest.addEventListener('change', (e) => {
      if (e.target.name === 'fus-mb-dest') { destId = e.target.value; ultimaPrev = null; prevEl.innerHTML = ''; errEl.textContent = ''; pintarDest(); pintarOrig(); refrescarBotones(); }
    });
    lOrig.addEventListener('change', (e) => {
      if (e.target.name === 'fus-mb-orig') { if (e.target.checked) origSet.add(e.target.value); else origSet.delete(e.target.value); ultimaPrev = null; prevEl.innerHTML = ''; errEl.textContent = ''; pintarOrig(); refrescarBotones(); }
    });
    qDest.addEventListener('input', pintarDest);
    qOrig.addEventListener('input', pintarOrig);
    chkNA.addEventListener('change', pintarOrig);

    btnVer.onclick = async () => {
      errEl.textContent = ''; prevEl.innerHTML = '<p class="act-hint">Calculando vista previa…</p>'; btnVer.disabled = true;
      try {
        const origIds = [...origSet];
        const r = await previsualizarMultiBodega(destId, origIds);
        const { plan, enc, bultosAdoptados, movsVinculados } = r;
        const filasP = plan.operaciones.map(op => {
          const acc = op.tipo === 'FUSIONAR_MISMA_BODEGA' ? 'Consolidar en ficha oficial de esta bodega' : 'Adoptar identidad oficial (sin mover de bodega)';
          return `<tr><td><b>${esc(op.bodega)}</b></td><td>${esc(acc)}</td><td class="n">${num(op.stockAntes)}</td><td class="n"><b>${num(op.stockDespues)}</b></td><td class="n">${num(op.lotesDespues)}</td></tr>`;
        }).join('');
        prevEl.innerHTML = `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px;font-size:12.5px;">
          <div style="font-weight:700;color:#0f172a;margin-bottom:6px;">Vista previa hacia ${esc(plan.codigoSAR)} · ${esc(plan.nombreOficial)}</div>
          <p style="margin:0 0 8px;color:#334155;">Ninguna unidad cambiará de bodega. Las existencias en bodegas sin ficha oficial conservarán su bodega, ubicación y lotes adoptando el código oficial.</p>
          <table class="sus-t" style="width:100%;background:#fff;"><thead><tr><th>Bodega</th><th>Operación</th><th class="n">Stock antes</th><th class="n">Stock después</th><th class="n">Lotes</th></tr></thead><tbody>${filasP}<!-- guardian-ok: filasP escapado con esc() y num() --></tbody></table>
          <div class="act-hint" style="margin:8px 0 0;">Alias heredados: <b>${esc(plan.aliases.join(', ') || 'ninguno')}</b></div>
          <div class="act-hint" style="margin:4px 0 0;">Referencias vinculadas: bultos ${num(enc.bultos.length + bultosAdoptados.length)} · actas ${num(enc.actas.length)} · solicitudes ${num(enc.sols.length)} · ubicaciones ${num(enc.asigs.length)} · movimientos históricos enlazados ${num(movsVinculados)}</div>
        </div>`;
        ultimaPrev = { oficialId: destId, origKey: origIds.slice().sort().join(',') };
      } catch (e) {
        prevEl.innerHTML = '';
        errEl.textContent = (e && e.message) || String(e);
      }
      refrescarBotones();
    };

    btnOk.onclick = async () => {
      if (!ultimaPrev) return;
      btnOk.disabled = true; btnVer.disabled = true; errEl.textContent = 'Ejecutando unificación atómica…';
      try {
        const res = await unirMultiBodega(destId, [...origSet], sesion());
        ov.remove();
        toast('Unificación completada', `${res.codigoSAR}: unificada en ${res.operaciones.length} bodega(s) sin mover stock. Puedes revertirla en «Uniones recientes».`, 'success');
        if (window.loadFirstPage) window.loadFirstPage();
        if (alTerminar) alTerminar(res);
      } catch (e) {
        errEl.textContent = (e && e.message) || String(e);
        refrescarBotones();
      }
    };

    pintarDest();
    pintarOrig();
    refrescarBotones();
  }
  const css = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:99991;display:flex;align-items:center;justify-content:center;padding:12px;';
  function modal(html) { const ov = document.createElement('div'); ov.className = 'fus-ov'; ov.style.cssText = css;
    const dlg = document.createElement('div'); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.className = 'fus-dlg';
    dlg.style.cssText = 'background:#fff;border-radius:14px;width:980px;max-width:100%;max-height:92vh;overflow:auto;padding:18px;';
    dlg.innerHTML = html; ov.appendChild(dlg); document.body.appendChild(ov); return ov; }
  const tarjeta = (x, st, sug) => { const d = x.data, s = st[x.id] || {}, lotes = lotesDe(d);
    return `<label class="fus-card" data-id="${esc(x.id)}" style="display:block;border:2px solid #e2e8f0;border-radius:12px;padding:12px;cursor:pointer;">
      <div style="display:flex;gap:8px;align-items:center;"><input type="radio" name="fus-queda" value="${esc(x.id)}"> <b>Queda esta</b>${sug.id === x.id ? ` <span style="background:#ecfdf3;color:#067647;border-radius:8px;padding:1px 8px;font-size:.8em;">Sugerida: ${esc(sug.razon)}</span>` : ''}</div>
      <div style="font-weight:700;margin:8px 0 4px;">${esc(d.name)}</div>
      <div class="act-hint" style="margin:0;">ID Mercado Público: <b>${esc(d.codigoMP || '—')}</b> · Código SAR: <b>${esc(d.codigoSAR || '—')}</b>${d.provisional ? ' · <b>provisional</b>' : ''}</div>
      <div style="margin:6px 0;">Stock: <b>${num(d.quantity)}</b>${num(d.sobregiro) ? ` · adeudado ${num(d.sobregiro)}` : ''}${num(d.reservado) ? ` · reservado ${num(d.reservado)}` : ''}</div>
      <table class="sus-t" style="width:100%;font-size:.85em;"><thead><tr><th>Lote</th><th>Vence</th><th class="n">Cant.</th></tr></thead><tbody>${lotes.length ? lotes.map(b => `<tr><td>${esc(b.batch || 'S/L')}</td><td>${esc(b.expirationDate || '—')}</td><td class="n">${num(b.quantity)}</td></tr>`).join('') : '<tr><td colspan="3">Sin lotes</td></tr>'}</tbody></table>
      <div class="act-hint" style="margin:6px 0 0;">Movimientos: <b>${s.movs == null ? '¿?' : s.movs}</b>${s.ultimo ? ` · último: ${esc(s.ultimo.type || '')} del ${esc(fechaTxt(s.ultimo.date))}` : ''}</div>
      <div class="act-hint" style="margin:2px 0 0;">Actas: <b>${(s.actas || []).length}</b>${(s.actas || []).length ? ' (' + esc(s.actas.slice(0, 5).join(', ')) + (s.actas.length > 5 ? '…' : '') + ')' : ''} · Solicitudes: <b>${(s.sols || []).length}</b>${(s.sols || []).length ? ' (' + esc(s.sols.slice(0, 5).join(', ')) + (s.sols.length > 5 ? '…' : '') + ')' : ''}</div>
      <div class="act-hint" style="margin:2px 0 0;font-size:.8em;">Ficha ${esc(x.id)}</div></label>`; };
  const NOMBRE_CAMPO = { codigoMP: 'ID Mercado Público', codigoSAR: 'código SAR', gtin: 'código de barras', ean: 'código de barras', codigoBarras: 'código de barras', unidadesPorCaja: 'unidades por caja', ubicacionEstante: 'estante', criticalLimit: 'stock crítico', nombresAnteriores: 'nombres anteriores', aliases: 'alias' };
  /** Pantalla comparativa de un grupo. alTerminar() se llama después de unir. */
  async function comparar(ids, alTerminar) {
    if (!esAdmin()) { toast('Solo administración', 'Unir fichas lo hace un administrador.', 'warning'); return; }
    const ov = modal('<p class="act-hint">Cargando las fichas…</p>'), caja = ov.querySelector('.fus-dlg'), f = fs();
    let grupo, st;
    try {
      grupo = (await Promise.all(ids.map(async id => { const s = await f.getDoc(ref('Insumos', id)); return s.exists() ? { id, data: s.data() } : null; }))).filter(x => x && !x.data.fusionadoEn);
      if (grupo.length < 2) throw new Error('Ya no quedan dos fichas para unir (alguna se unió o se borró).');
      st = await estadisticas(grupo.map(x => x.id));
    } catch (e) { caja.innerHTML = `<p class="act-err">${esc(e.message || e)}</p><button type="button" class="btn btn-outline" data-x>Cerrar</button>`; caja.querySelector('[data-x]').onclick = () => ov.remove(); return; }
    const sug = U().sugerir(grupo, st);
    caja.innerHTML = `<h3 style="margin:0 0 4px;">Comparar y elegir la ficha que queda</h3>
      <p class="act-hint">Bodega: <b>${esc(lugar(grupo[0].data))}</b>. Elige cuál queda: recibe el stock y los lotes de las otras y hereda el ID de Mercado Público, el código SAR y los nombres que le falten. Las otras no se borran: quedan marcadas como unidas y se puede deshacer.</p>
      <div class="fus-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;"></div>
      <div id="fus-res" style="margin-top:12px;"></div><div id="fus-err" class="act-err" style="color:#b42318;font-weight:600;margin-top:8px;"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px;"><button type="button" class="btn btn-outline" data-x>Cancelar</button><button type="button" class="btn btn-primary" id="fus-ok" disabled>Unir</button></div>`;
    caja.querySelector('.fus-grid').innerHTML = grupo.map(x => tarjeta(x, st, sug)).join('');   /* cada tarjeta escapa sus datos */
    caja.querySelector('[data-x]').onclick = () => ov.remove();
    const ok = caja.querySelector('#fus-ok'), res = caja.querySelector('#fus-res'), er = caja.querySelector('#fus-err');
    let queda = null;
    caja.querySelectorAll('input[name="fus-queda"]').forEach(inp => inp.onchange = () => {
      queda = inp.value; caja.querySelectorAll('.fus-card').forEach(c => { c.style.borderColor = c.dataset.id === queda ? '#2563eb' : '#e2e8f0'; });
      let r; try { r = U().fusionar(grupo, queda); } catch (e) { res.innerHTML = ''; er.textContent = e.message || String(e); ok.disabled = true; return; }
      const s = grupo.find(x => x.id === queda), otras = grupo.filter(x => x.id !== queda);
      const suma = grupo.map(x => num(x.data.quantity)).join(' + '), hereda = [...new Set(r.hereda.map(c => NOMBRE_CAMPO[c] || c))];
      res.innerHTML = `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;">
        <b>Queda:</b> ${esc(s.data.name)} <small>(${esc(queda)})</small><br>
        <b>Stock antes</b> ${esc(suma)} = <b>después ${num(r.patch.quantity)}</b> · ${r.patch.batches.length} lote${r.patch.batches.length === 1 ? '' : 's'}${r.patch.sobregiro ? ` · adeudado ${num(r.patch.sobregiro)}` : ''}<br>
        ${hereda.length ? `Hereda: ${esc(hereda.join(', '))}${r.patch.codigoMP && r.hereda.includes('codigoMP') ? ` (ID MP ${esc(r.patch.codigoMP)})` : ''}<br>` : ''}
        Pasan a la que queda: actas ${num(otras.reduce((t, x) => t + ((st[x.id] || {}).actas || []).length, 0))}, solicitudes ${num(otras.reduce((t, x) => t + ((st[x.id] || {}).sols || []).length, 0))}, cajas y ubicaciones.<br>
        Quedan marcadas como unidas: ${otras.map(x => esc(x.data.name)).join(', ')}.</div>`;
      ok.disabled = false; er.textContent = '';
    });
    ok.onclick = async () => {
      if (!queda) return; ok.disabled = true; er.textContent = 'Uniendo…';
      try { const r = await unir(grupo.map(x => x.id), queda, sesion()); ov.remove();
        toast('Fichas unidas', `Quedó una sola ficha con ${r.quantity} u. Se puede deshacer en «Uniones recientes».`, 'success'); if (alTerminar) alTerminar(r); }
      catch (e) { er.textContent = (e && e.message) || String(e); ok.disabled = false; }
    };
  }
  /** Lista de uniones recientes con botón «Deshacer» (en la ventana de repetidos y en Revisar productos parecidos). */
  async function pintarRecientes(cont, o) {
    if (!cont) return; const op = o || {};
    const l = (await recientes(20)).filter(x => !op.bodega || norm(x.bodega) === norm(op.bodega));
    if (!l.length) { cont.innerHTML = ''; return; }
    cont.innerHTML = `<h4 style="margin:12px 0 6px;">Uniones recientes</h4><table class="sus-t" style="width:100%;"><thead><tr><th>Producto</th><th>Bodega</th><th>Cuándo</th><th>Quién</th><th></th></tr></thead><tbody>${l.map(x => `<tr><td>${esc(x.nombre)} <small>(${x.modo === 'multibodega' ? `multibodega · ${num((x.bodegas || []).length)} bodega(s)` : `${num((x.quitados || []).length + 1)} → 1`})</small></td><td>${esc(x.bodega)}</td><td>${esc(fechaTxt(x.fechaISO))}</td><td>${esc(x.usuario)}</td><td>${x.estado === 'ACTIVA' ? `<button type="button" class="btn btn-outline btn-sm" data-desh="${esc(x.id)}">Deshacer</button>` : '<small>Deshecha</small>'}</td></tr><tr data-desh-msg="${esc(x.id)}" style="display:none;"><td colspan="5" class="act-err" style="color:#b42318;"></td></tr>`).join('')}</tbody></table>`;
    cont.querySelectorAll('[data-desh]').forEach(b => b.onclick = async () => {
      const id = b.dataset.desh, x = l.find(z => z.id === id), fila = cont.querySelector(`[data-desh-msg="${id}"]`), msg = fila.querySelector('td');
      if (!esAdmin()) { toast('Solo administración', 'Deshacer una unión lo hace un administrador.', 'warning'); return; }
      const si = window.SAR_Progreso && window.SAR_Progreso.confirmar ? await window.SAR_Progreso.confirmar({ titulo: 'Deshacer unión', texto: `<b>${esc(x.nombre)}</b>: cada ficha vuelve a su stock (${esc(Object.values(x.stockAntes || {}).join(' + '))}) y las actas, solicitudes, cajas y ubicaciones vuelven a apuntar como antes.`, si: 'Deshacer', no: 'Cancelar' }) : window.confirm('¿Deshacer la unión de ' + x.nombre + '?');
      if (!si) return; b.disabled = true;
      try { await deshacer(id, sesion()); toast('Unión deshecha', `${x.nombre}: cada ficha volvió a su stock.`, 'success'); if (op.alDeshacer) op.alDeshacer(); else pintarRecientes(cont, op); }
      catch (e) { fila.style.display = ''; msg.textContent = (e && e.message) || String(e); b.disabled = false; }
    });
  }

  const api = { unir, unirMultiBodega, previsualizarMultiBodega, planificarMultiBodega, abrirAsistenteMultiBodega, codigoSARValido, deshacer, comparar, pintarRecientes, recientes, seguir, vigente, estadisticas, descubrir, repuntarLineas, bloqueoSolicitud, idAsignacionNueva, estable, MAX_ESCRITURAS };
  window.SAR_Fusion = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
