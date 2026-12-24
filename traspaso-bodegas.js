/* ==========================================================================
   TRANSFERENCIAS ENTRE BODEGAS (v21.158)
   Pantalla del menú «Transferencias»: se elige bodega de origen y de destino, se marcan varios productos y la
   cantidad de cada uno, y se mueven en un paso (4.359: en lote, una transacción cada ~20 productos; origen por FEFO +
   destino + historial por producto, igual que el traspaso de una fila de Existencias: conserva lote y vencimiento).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const num = (v) => Number(v) || 0;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const lotesDe = (d) => (Array.isArray(d.batches) && d.batches.length ? d.batches.map(b => ({ ...b })) : (num(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : []));
  function validarContraReserva(d, qty, op) {
    if (window.SAR_Reservas && typeof window.SAR_Reservas.validarConsumoContraReserva === 'function') {
      return window.SAR_Reservas.validarConsumoContraReserva(d, qty, { operacion: op, nombre: d && d.name });
    }
    const rv = Math.max(0, num(d && d.reservado));
    if (rv <= 0) return { ok: true };
    const disp = Math.max(0, num(d && d.quantity) - Math.max(0, num(d && d.sobregiro)));
    const folios = Object.keys((d && d.reservas) || {}).filter(k => num(d.reservas[k]) > 0);
    const fTxt = folios.length ? folios.join(', ') : 'acta(s) por confirmar';
    if (disp <= 0) { const err = new Error(`${(d && d.name) ? d.name + ': ' : ''}Operación bloqueada en ${op}: 0 u. disponibles y ${rv} u. reservadas (${fTxt}). Confirma o anula el flujo dueño de la reserva antes de operar.`); err.code = 'sar/stock-reservado'; throw err; }
    if (qty > disp) { const err = new Error(`${(d && d.name) ? d.name + ': ' : ''}Tope por reserva en ${op}: solo hay ${disp} u. disponibles (${rv} u. reservadas en ${fTxt}). No puedes consumir ni mover ${qty} u.`); err.code = 'sar/stock-reservado'; throw err; }
    return { ok: true };
  }

  /** Puro: saca `qty` unidades por FEFO. Devuelve los lotes que quedan en el origen y los lotes movidos. */
  function sacarFEFO(data, qty, cmp) {
    const lotes = lotesDe(data); if (cmp) lotes.sort(cmp);
    let falta = qty; const movidos = [];
    for (let i = 0; i < lotes.length && falta > 0; i++) {
      const disp = num(lotes[i].quantity); if (disp <= 0) continue;
      const usa = Math.min(disp, falta); lotes[i].quantity = disp - usa; falta -= usa;
      movidos.push({ batch: lotes[i].batch || 'S/L', used: usa, expirationDate: lotes[i].expirationDate || '', ...(lotes[i].codigoLote ? { codigoLote: lotes[i].codigoLote } : {}), ...(num(lotes[i].porCaja) > 0 ? { porCaja: num(lotes[i].porCaja) } : {}), ...(lotes[i].provider ? { provider: lotes[i].provider } : {}), ...(lotes[i].fechaIngreso ? { fechaIngreso: lotes[i].fechaIngreso } : {}), ...(lotes[i].oc ? { oc: lotes[i].oc } : {}) });
    }
    if (falta > 0) movidos.push({ batch: 'S/L', used: falta, expirationDate: '' });
    return { lotes, movidos };
  }
  const claveL = (b) => String(b.batch || 'S/L') + '|' + String(b.expirationDate || '');
  /** Puro: saca cantidades de lotes elegidos a mano. sel = [{clave, qty}]. Falla si un lote no alcanza. */
  function sacarLotes(data, sel) {
    const lotes = lotesDe(data), movidos = [];
    sel.filter(s => s.qty > 0).forEach(s => {
      const b = lotes.find(x => claveL(x) === s.clave);
      if (!b || num(b.quantity) < s.qty) throw new Error(`El lote ${String(s.clave).split('|')[0]} solo tiene ${b ? num(b.quantity) : 0} unidad(es).`);
      b.quantity = num(b.quantity) - s.qty;
      movidos.push({ batch: b.batch || 'S/L', used: s.qty, expirationDate: b.expirationDate || '', ...(num(b.porCaja) > 0 ? { porCaja: num(b.porCaja) } : {}), ...(b.codigoLote ? { codigoLote: b.codigoLote } : {}), ...(b.provider ? { provider: b.provider } : {}), ...(b.fechaIngreso ? { fechaIngreso: b.fechaIngreso } : {}), ...(b.oc ? { oc: b.oc } : {}) });
    });
    return { lotes, movidos };
  }
  /** Puro: suma los lotes movidos a la lista de lotes del destino (mismo lote y vencimiento se juntan, conservando fechaIngreso más antigua). */
  function juntarLotes(destino, movidos) {
    const arr = destino.map(b => ({ ...b }));
    movidos.forEach(m => {
      const ex = arr.find(b => b.batch === m.batch && (b.expirationDate || '') === (m.expirationDate || ''));
      if (ex) {
        ex.quantity = num(ex.quantity) + m.used;
        if (m.fechaIngreso && (!ex.fechaIngreso || String(m.fechaIngreso) < String(ex.fechaIngreso))) ex.fechaIngreso = m.fechaIngreso;
        if (!ex.oc && m.oc) ex.oc = m.oc;
      } else arr.push({ batch: m.batch, quantity: m.used, expirationDate: m.expirationDate, ...(m.codigoLote ? { codigoLote: m.codigoLote } : {}), ...(m.provider ? { provider: m.provider } : {}), ...(num(m.porCaja) > 0 ? { porCaja: num(m.porCaja) } : {}), ...(m.fechaIngreso ? { fechaIngreso: m.fechaIngreso } : {}), ...(m.oc ? { oc: m.oc } : {}) });
    });
    return arr;
  }

  /** Marca de una solicitud dentro de la MISMA transacción del movimiento (v21.212 / v21.280): el grupo (producto+lote) queda
   *  anotado en la línea; si ya estaba, no se mueve de nuevo (dos sesiones, dos pestañas o un reintento no duplican).
   *  marca = { numero, i, grupo, campo: 'movidos'|'recibidos', campos?: string[], transito?, bodegaSolicitada?, destinoBodegaId? } */
  const camposMarca = (marca) => Array.isArray(marca && marca.campos) && marca.campos.length ? marca.campos : [marca.campo || 'movidos'];
  async function leerMarca(tx, F, D, marca) {
    if (!marca || !marca.numero) return null; const ref = F.doc(D, 'Solicitudes_Insumos', marca.numero), sn = await tx.get(ref);
    if (!sn.exists()) throw new Error('La solicitud ya no existe.');
    const lin = (sn.data().lineas || []).map(x => ({ ...x })), l = lin[marca.i];
    if (!l || (marca.nombre && norm(l.nombre) !== norm(marca.nombre))) throw new Error('La solicitud cambió: actualiza y vuelve a intentar.');
    const cs = camposMarca(marca);
    if (cs.every(c => (l[c] || []).includes(marca.grupo))) throw Object.assign(new Error('Ya estaba hecho.'), { ya: true });
    return { ref, lin, l, sol: sn.data() };
  }
  function escribirMarca(tx, F, m, marca, extra) {
    if (!m) return;
    camposMarca(marca).forEach(c => {
      const prev = m.l[c] || [];
      if (!prev.includes(marca.grupo)) m.l[c] = prev.concat([marca.grupo]);
    });
    if (extra && extra.transitoId) m.l.transito = { ...(m.l.transito || {}), [marca.grupo]: extra.transitoId };
    tx.update(m.ref, { lineas: m.lin, actualizadoEn: new Date().toISOString() });
  }
  /** Puro: construye los metadatos de trazabilidad para Historial_Movimientos (origen, destino confirmado y reasignación). */
  function armarMetaDestino(desde, hasta, nota, marca) {
    const bodSol = String((marca && marca.bodegaSolicitada) || '').trim().replace(/\s+/g, ' ');
    const esFinal = hasta && hasta !== 'En tránsito';
    const reasignada = !!(esFinal && bodSol && bodSol !== 'En tránsito' && norm(bodSol) !== norm(hasta));
    const detalleReasig = reasignada ? `Solicitada: ${bodSol} → Ingresada en: ${hasta}` : '';
    const notaBase = String(nota || '').trim();
    const notaFinal = detalleReasig && !notaBase.includes('Ingresada en:')
      ? (notaBase ? `${notaBase} · ${detalleReasig}` : detalleReasig)
      : notaBase;
    return {
      origin: desde,
      origenNombre: desde,
      dest: hasta,
      destination: hasta,
      destinoNombre: hasta,
      ...(marca && marca.destinoBodegaId ? { destinoId: String(marca.destinoBodegaId) } : {}),
      ...(esFinal && bodSol ? { bodegaSolicitada: bodSol, bodegaConfirmada: hasta, reasignadaBodega: reasignada } : {}),
      ...(notaFinal ? { nota: notaFinal, observacion: notaFinal } : {})
    };
  }
  const sarDe = (d) => { const s = String((d && d.codigoSAR) || '').trim().toUpperCase(); if (s && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(s)) return s; const c = String((d && (d.code || d.codigo)) || '').trim().toUpperCase(); return /^SAR-\d+/.test(c) ? c : ''; };
  const fichaLibre = (dx) => !!(dx && dx.status !== 'CUARENTENA' && dx.status !== 'FUSIONADO' && dx.estado !== 'FUSIONADO' && !dx.fusionadoEn);
  /** De una lista de fichas {id, ref, data} (o el índice de SAR_BodegaRecepcion), la que ES el mismo producto que d0, o null. El ID MP es
   *  compartido: solo vale si además el nombre coincide o se parece (criterio común en bodega-recepcion.js). Sin ese módulo: SAR o nombre. */
  const recep = () => window.SAR_BodegaRecepcion;
  const comoFichas = (docs) => (docs || []).map(x => ({ id: x.id, ref: x.ref, data: x.data() }));
  function mismaFicha(d0, fichas) {
    const BR = recep(); if (BR && BR.elegirFichaDestino) return BR.elegirFichaDestino(d0, fichas);
    const libres = fichas.filter(x => fichaLibre(x.data)), sar = sarDe(d0);
    return (sar && libres.find(x => sarDe(x.data) === sar)) || libres.find(x => norm(x.data.name) === norm(d0.name)) || null;
  }
  /** Destino: mismo producto en la bodega de llegada, nunca un registro en CUARENTENA ni FUSIONADO.
   *  Candidatas por codigoSAR (Bloque 2 WMS), nombre e ID MP; decide mismaFicha. Sin coincidencia, id fijo por slug. */
  async function buscarDestino(F, D, d0, hasta, info) {
    const sar = sarDe(d0), por = async (campo, v) => (v ? comoFichas((await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where(campo, '==', v), F.where('location', '==', hasta), F.limit(10)))).docs) : []);
    const halladas = (await Promise.all([por('codigoSAR', sar), por('name', d0.name), por('codigoMP', d0.codigoMP)])).flat();
    const x = mismaFicha(d0, [...new Map(halladas.map(y => [y.id, y])).values()]);
    if (x) return x.ref || F.doc(D, 'Insumos', x.id);
    return fichaPorId(F, D, d0, hasta, halladas, info);
  }
  /** Sin coincidencia: la ficha de id fijo tras_… (o la siguiente libre). Una ficha unida lleva, por toda la cadena, a la que quedó
   *  (resolverIdDestino de bodega-recepcion.js). fichas = [{id, data}] ya leídas; info.nuevo = la ficha todavía no existe. */
  async function fichaPorId(F, D, d0, hasta, fichas, info) {
    const BR = recep(), leidas = new Map(fichas.map(x => [x.id, x.data]));
    const leer = async (id) => { if (!leidas.has(id)) { const s = await F.getDoc(F.doc(D, 'Insumos', id)); leidas.set(id, s.exists() ? s.data() : null); } return leidas.get(id); };
    let id;
    if (BR && BR.resolverIdDestino) id = await BR.resolverIdDestino(d0, hasta, BR.indexarFichas([]), leer);
    else {   /* sin ese módulo: un salto */
      const base = `tras_${slug(d0.name)}__${slug(hasta)}`; id = base;
      for (let n = 2; n < 6; n++) { const dx = await leer(id); if (dx && dx.fusionadoEn) { id = dx.fusionadoEn; await leer(id); break; } if (!dx || fichaLibre(dx)) break; id = `${base}_${n}`; }
    }
    if (info) info.nuevo = !(await leer(id));
    return F.doc(D, 'Insumos', id);
  }
  /* ---------------- 4.359 (fase 1): confirmaciones en lote ----------------
   * Antes cada línea era una operación completa en serie (~8-10 viajes a Firestore por línea). Ahora:
   *  1) fuera de la tx, todo en paralelo: fichas de origen, destino de cada línea (≥ UMBRAL_BODEGA líneas a la misma bodega →
   *     UNA consulta de esa bodega reutilizada) y asignaciones de ubicación de todas las fichas;
   *  2) una transacción por lote de hasta TAM_LOTE líneas: todas las lecturas primero (en paralelo), luego las escrituras.
   *     Cada ficha, destino y solicitud se lee UNA vez por lote y las líneas se aplican en orden sobre ese estado (mismo
   *     resultado que en serie: saldos, lotes, historial con los mismos tipos, campos e ids). Cada línea conserva sus
   *     validaciones (cuarentena, stock, marca de la solicitud, idMov): la que no pasa no se aplica y no frena a las demás.
   *  Devuelve un resultado por línea, en el mismo orden: {ok, destinoId?, yaHecho?, folio?, error?, lote}. */
  const TAM_LOTE = 20, UMBRAL_BODEGA = 4;
  const limpiaB = (s) => String(s || '').trim().replace(/\s+/g, ' ');   /* v21.228: el destino nunca con espacios de más */
  const kRef = (r) => r.path || ((r.coll || '') + '/' + r.id);
  const esRed = (e) => /unavailable|deadline|network|offline|timeout/i.test(String((e && (e.code || '')) + ' ' + (e && e.message)));
  const yaHecho = () => Object.assign(new Error('Ya estaba hecho.'), { ya: true });
  const quien = () => ((window.firebaseAuth || window.auth || {}).currentUser || {}).email || 'Usuario';
  /** Destino dentro de la lista de una bodega (ya leída): mismo criterio que buscarDestino. lista = documentos, o {docs, fichas} ya indexadas. */
  async function destinoEnLista(F, D, d0, hasta, lista, info) {
    const docs = Array.isArray(lista) ? lista : lista.docs, x = mismaFicha(d0, Array.isArray(lista) ? comoFichas(lista) : lista.fichas);
    if (x) return x.ref || F.doc(D, 'Insumos', x.id);
    return fichaPorId(F, D, d0, hasta, docs.map(y => ({ id: y.id, data: y.data() })), info);
  }
  /** Destinos de varias líneas en paralelo. → [{ref} | {err}] */
  async function buscarDestinos(F, D, ls) {
    const cuenta = new Map(); ls.forEach(l => cuenta.set(l.hasta, (cuenta.get(l.hasta) || 0) + 1));
    const listas = new Map();
    await Promise.all([...cuenta].filter(([, n]) => n >= UMBRAL_BODEGA).map(async ([h]) => { try { const q = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('location', '==', h))); const fichas = comoFichas(q.docs), BR = recep(); listas.set(h, { docs: q.docs || [], fichas: BR && BR.indexarFichas ? BR.indexarFichas(fichas) : fichas }); } catch (e) { /* cada línea busca por su cuenta */ } }));
    return Promise.all(ls.map(l => { const info = {}; return (listas.has(l.hasta) ? destinoEnLista(F, D, l.d0, l.hasta, listas.get(l.hasta), info) : buscarDestino(F, D, l.d0, l.hasta, info)).then(ref => ({ ref, nuevo: !!info.nuevo }), err => ({ err })); }));
  }
  const leerCajasLinea = (tx, F, D, l) => {
    const marca = l.marca;
    if (!(marca && Array.isArray(marca.cajas) && marca.cajas.length && window.SAR_Bultos && window.SAR_Bultos.leerCajasTx)) return Promise.resolve(null);
    /* v21.243: cajas pistoleadas en la misma transacción */
    return window.SAR_Bultos.leerCajasTx(tx, F, D, marca.cajas, l.mover ? { ref: marca.numero || marca.folio || '', destino: marca.destinoCaja || '', soloTraslado: !!marca.soloTraslado, directo: !!marca.directo } : { ref: marca.numero });
  };
  /** Misma bodega de origen y destino (reasignación en la compuerta): no se resta ni suma sobre sí mismo, solo se deja trazado. */
  async function moverMisma(F, D, l) {
    const { id, desde, hasta, sel, qty, nota, marca } = l, refO = l.refO;
    const refH0 = marca && marca.idMov ? F.doc(D, 'Historial_Movimientos', marca.idMov) : F.doc(F.collection(D, 'Historial_Movimientos'));
    await F.runTransaction(D, async (tx) => {
      const o = await tx.get(refO); if (!o.exists()) throw new Error('El producto ya no existe.');
      const m = await leerMarca(tx, F, D, marca);
      const h = await tx.get(refH0); if (h.exists()) throw yaHecho();
      const meta = armarMetaDestino(desde, hasta, (nota ? nota + ' · ' : '') + 'Misma bodega de origen y destino (sin descuento doble)', marca);
      tx.set(refH0, { insumoName: o.data().name, quantity: 0, unidadesConfirmadas: qty, type: 'traspaso', subtipo: 'MISMA_BODEGA_DESTINO', user: quien(), date: F.serverTimestamp(), document: (marca && marca.folio) || `CONF-${String(hasta).substring(0, 3).toUpperCase()}`, batch: sel.length === 1 ? String(sel[0].clave || '').split('|')[0] || 'S/L' : 'MULTI-LOTE', idInsumoOrigen: id, idInsumoDestino: id, ...meta, ...(marca && marca.numero ? { solicitud: marca.numero } : {}) });
      escribirMarca(tx, F, m, marca);
    });
    return { destinoId: id, mismaBodega: true };
  }
  async function aplicarVarias(lineas, opc) {
    const o = opc || {}, F = fs(), D = db(), N = lineas.length, out = new Array(N).fill(null), UA = window.SAR_Ubicar;
    let hechas = 0, folioOp = '', nLote = 0;
    const avisa = () => { if (o.alPaso) { try { o.alPaso(hechas, N); } catch (e) { /* solo la barra */ } } };
    const L = [];
    lineas.forEach((x, k) => {
      const mover = x.tipo !== 'salida', sel = (x.sel || []).map(s => ({ ...s, qty: Math.max(0, Math.floor(num(s.qty))) })), qty = sel.reduce((t, s) => t + s.qty, 0);
      if (!(qty > 0)) { out[k] = { ok: false, error: new Error('Cantidad inválida.') }; return; }
      L.push({ ...x, k, mover, sel, qty, desde: mover ? limpiaB(x.desde) : x.desde, hasta: mover ? limpiaB(x.hasta) : '', refO: F.doc(D, 'Insumos', x.id) });
    });
    avisa();
    // 1) fichas de origen de los traspasos (para buscar el destino), en paralelo
    const d0s = new Map(await Promise.all([...new Set(L.filter(l => l.mover).map(l => l.id))].map(id => F.getDoc(F.doc(D, 'Insumos', id)).then(s => [id, { d: s.exists() ? s.data() : null }], err => [id, { err }]))));
    const vivas = [];
    for (const l of L) {
      if (l.mover) {
        const r = d0s.get(l.id);
        if (r.err || !r.d) { out[l.k] = { ok: false, error: r.err || new Error('El producto ya no existe.') }; continue; }
        l.d0 = r.d; l.misma = !!(l.desde && l.hasta && norm(l.desde) === norm(l.hasta));
      }
      vivas.push(l);
    }
    for (const l of vivas.filter(x => x.misma)) { try { out[l.k] = { ok: true, ...(await moverMisma(F, D, l)) }; } catch (e) { out[l.k] = { ok: false, error: e }; } hechas++; avisa(); }
    // 2) destinos y asignaciones de TODAS las líneas, en paralelo (4.355: la salida baja también la Asignación, en la misma tx)
    const rest = vivas.filter(x => !x.misma), movs = rest.filter(l => l.mover);
    const [idsA, dests] = await Promise.all([UA && UA.idsAsignaciones && rest.length ? UA.idsAsignaciones(rest.map(l => l.id)) : {}, buscarDestinos(F, D, movs)]);
    movs.forEach((l, j) => { if (dests[j].err) l.errD = dests[j].err; else { l.refD = dests[j].ref; l.dNuevo = dests[j].nuevo; } });
    /* No entra stock a una bodega archivada: la bodega de llegada se ubica aquí y se lee dentro de cada transacción (exigirBodegaActiva) */
    const BR = recep(), guardias = new Map();
    if (BR && BR.exigirBodegaActiva) await Promise.all([...new Set(movs.map(l => l.hasta))].filter(h => h !== 'En tránsito').map(async h => {
      try { const g = await BR.localizarBodega(h, { f: F, db: D }); if (g) guardias.set(h, g); } catch (e) { movs.forEach(l => { if (l.hasta === h) l.errD = e; }); }
    }));
    /* B.A.: sin ficha en el destino, una línea del mismo producto (mismo ID Mercado Público y nombre igual o parecido) que otra anterior
       se suma a la ficha que creó esa. creadas = fichas nuevas ya confirmadas en lotes anteriores: clave → [{id, ref, data}]. */
    const claveMP = (l) => (l.d0 && l.d0.codigoMP ? l.d0.codigoMP + '|' + l.hasta : ''), creadas = new Map();
    const yaCreada = (mapa, k, l) => { const x = k && mapa.has(k) ? mismaFicha(l.d0, mapa.get(k)) : null; return x ? x.ref : null; };
    const lotes = []; let act = [], cajasAct = new Set(), conCajas = new Set();
    for (const l of rest) {
      if (l.errD) { out[l.k] = { ok: false, error: l.errD }; hechas++; continue; }
      l.idsA = (idsA && idsA[l.id]) || [];
      // idMov (cola sin conexión): el movimiento usa ese id; si ya existe, la operación ya se aplicó (otra pestaña o reintento)
      l.refH = l.mover && l.marca && l.marca.idMov ? F.doc(D, 'Historial_Movimientos', l.marca.idMov) : F.doc(F.collection(D, 'Historial_Movimientos'));
      /* una misma caja en dos líneas: van en lotes distintos (cada lectura de caja ve lo que dejó la anterior, como en serie) */
      const cj = (l.marca && Array.isArray(l.marca.cajas) ? l.marca.cajas : []).map(c => c.folio);
      /* B.A.: dos líneas del mismo producto con cajas pueden tocar la misma caja grande (interiores distintos): lotes distintos */
      if (act.length >= (o.tam || TAM_LOTE) || cj.some(f => cajasAct.has(f)) || (cj.length && conCajas.has(l.id))) { lotes.push(act); act = []; cajasAct = new Set(); conCajas = new Set(); }
      act.push(l); cj.forEach(f => cajasAct.add(f)); if (cj.length) conCajas.add(l.id);
    }
    if (act.length) lotes.push(act);
    for (const ch of lotes) {
      nLote++; avisa();
      ch.forEach(l => { const k = claveMP(l); const rf = l.mover && l.dNuevo ? yaCreada(creadas, k, l) : null; if (rf) { l.refD = rf; l.dNuevo = false; } });
      await correrLote(ch, nLote); hechas += ch.length;
    }
    hechas = N; avisa();
    return out;

    async function correrLote(ch, nl) {
      let res = null, folioTx = '', creadasLote = new Map();
      try {
        await F.runTransaction(D, async (tx) => {
          res = new Map(); folioTx = ''; creadasLote = new Map();
          const est = new Map(), sols = new Map(), asg = new Map();
          ch.forEach(l => {
            [l.refO, l.refD].forEach(rf => { if (rf && !est.has(kRef(rf))) est.set(kRef(rf), { ref: rf }); });
            if (l.marca && l.marca.numero && !sols.has(l.marca.numero)) sols.set(l.marca.numero, { ref: F.doc(D, 'Solicitudes_Insumos', l.marca.numero) });
            if (l.idsA.length && !asg.has(l.id)) asg.set(l.id, l.idsA);
          });
          // Folio TRA-AAAA-NNNNN: uno por operación si viene dado; si no, se toma aquí, en la misma transacción (uno solo para todo el lote)
          const pideFolio = !folioOp && window.SAR_Folio && ch.some(l => l.mover && !(l.marca && l.marca.folio));
          // LECTURAS: todas antes de escribir, en paralelo
          const archivadas = new Map();   /* bodega de llegada archivada → su error (solo caen esas líneas) */
          const [, , hs, ctr, cajas] = await Promise.all([
            Promise.all([...est.values()].map(async s => { const sn = await tx.get(s.ref); s.ex = sn.exists(); s.data = s.ex ? sn.data() : null; })),
            Promise.all([...sols.values()].map(async s => { const sn = await tx.get(s.ref); s.ex = sn.exists(); s.data = s.ex ? sn.data() : null; s.lin = s.ex ? (s.data.lineas || []).map(x => ({ ...x })) : []; })),
            Promise.all(ch.map(l => (l.mover ? tx.get(l.refH) : null))),   /* v21.230: siempre (un reintento del SDK tras confirmar no vuelve a mover) */
            pideFolio ? window.SAR_Folio.leer(tx, 'TRA') : null,
            Promise.all(ch.map(l => leerCajasLinea(tx, F, D, l).then(w => ({ w }), e => ({ e })))),
            Promise.all([...asg].map(async ([id, ids]) => { asg.set(id, await UA.leerAsignacionesTx(tx, ids)); })),
            Promise.all([...new Set(ch.filter(l => l.mover && guardias.has(l.hasta)).map(l => l.hasta))].map(h => BR.exigirBodegaActiva(guardias.get(h), { f: F, db: D, tx }).catch(e => { if (e.code !== 'sar/bodega-archivada') throw e; archivadas.set(h, e); })))
          ]);
          const st = (rf) => est.get(kRef(rf));
          const poner = (rf, campos, nuevo) => { const s = st(rf); if (nuevo) { s.data = { ...campos }; s.ex = true; s.nuevo = true; } else { s.data = { ...s.data, ...campos }; if (!s.nuevo) s.upd = { ...(s.upd || {}), ...campos }; } s.sucio = true; };
          /* marca de la solicitud (v21.212 / v21.280): misma regla que leerMarca, sobre la solicitud leída una vez por lote */
          const marcaL = (marca) => {
            if (!marca || !marca.numero) return null; const s = sols.get(marca.numero);
            if (!s.ex) throw new Error('La solicitud ya no existe.');
            const l = s.lin[marca.i];
            if (!l || (marca.nombre && norm(l.nombre) !== norm(marca.nombre))) throw new Error('La solicitud cambió: actualiza y vuelve a intentar.');
            if (camposMarca(marca).every(c => (l[c] || []).includes(marca.grupo))) throw yaHecho();
            return { s, l, sol: s.data };
          };
          const marcar = (m, marca, transitoId) => {
            if (!m) return;
            camposMarca(marca).forEach(c => { const prev = m.l[c] || []; if (!prev.includes(marca.grupo)) m.l[c] = prev.concat([marca.grupo]); });
            if (transitoId) m.l.transito = { ...(m.l.transito || {}), [marca.grupo]: transitoId };
            m.s.sucio = true;
          };
          ch.forEach((l, j) => {
            let escribiendo = false;
            try {
              const so = st(l.refO); if (!so.ex) throw new Error('El producto ya no existe.');
              const marca = l.marca, m = marcaL(marca);
              if (hs[j] && hs[j].exists()) throw yaHecho();
              if (l.mover && archivadas.has(l.hasta)) throw archivadas.get(l.hasta);
              if (cajas[j].e) throw cajas[j].e;
              const d = so.data, asgA = asg.get(l.id) || [], qty = l.qty;
              if (d.status === 'CUARENTENA') throw new Error(l.mover ? 'En CUARENTENA: no se puede mover.' : 'En CUARENTENA: no se puede entregar.');
              validarContraReserva(d, qty, l.mover ? 'traspaso' : 'salida');
              const disp = Math.max(0, num(d.quantity) - Math.max(0, num(d.sobregiro)));
              if (qty > disp) throw new Error('Stock insuficiente.');
              const { lotes, movidos } = sacarLotes(d, l.sel);
              escribiendo = true;   /* desde aquí un error deja el lote completo sin aplicar (la tx no se confirma) */
              poner(l.refO, { quantity: num(d.quantity) - qty, batches: lotes, updatedAt: F.serverTimestamp() });
              const ubicA = asgA.length ? UA.bajarAsignacionesTx(tx, asgA, movidos.map(x => ({ lote: x.batch, vence: x.expirationDate, q: x.used })), { op: l.refH.id, ubicacion: marca && marca.ubicacion }) : [];
              const bultosH = [...new Set((marca && Array.isArray(marca.cajas) ? marca.cajas : []).map(c => String((c && c.folio) || '').trim()).filter(Boolean))].slice(0, 50);
              const ubicOri = (ubicA.length ? [...new Set(ubicA.map(u => u.codigo).filter(Boolean))].join(', ') : String(d.ubicacionEstante || '').trim());
              const ubicDest = String((marca && (marca.ubicacionDestino || marca.ubicacion)) || '').trim();
              const lotesH = movidos.map(x => ({ ...x, lote: String(x.batch ?? 'S/L'), vence: x.expirationDate || '', q: x.used }));
                let cajasExtra = null;
                if (l.mover) {
                const { desde, hasta } = l, k = claveMP(l);
                const rfLote = st(l.refD).ex ? null : yaCreada(creadasLote, k, l); if (rfLote) l.refD = rfLote;
                const refD = l.refD, sd = st(refD);
                const bodIdExtra = marca && marca.destinoBodegaId && hasta !== 'En tránsito' ? { bodegaId: String(marca.destinoBodegaId) } : {};
                if (sd.ex) {
                  const dd = sd.data, fin = num(dd.quantity) + qty, lim = num(dd.criticalLimit || dd.stock_minimo || 50);
                  poner(refD, { quantity: fin, isCritical: fin <= lim, batches: juntarLotes(lotesDe(dd), movidos), ...bodIdExtra, updatedAt: F.serverTimestamp() });
                } else {
                  const lim = num(d.criticalLimit || d.stock_minimo || 50), nuevos = juntarLotes([], movidos), prox = [...nuevos].sort(window.fefoCompare || (() => 0))[0];
                  const base = { ...d }; delete base.sobregiro; delete base.sobregiroDetalle; delete base.provisional; delete base.bodegaId; delete base.ubicacionEstante; delete base.status; delete base.reservado; delete base.reservas;   /* v21.235: lo reservado por actas se queda en el origen */
                  if (k) creadasLote.set(k, (creadasLote.get(k) || []).concat([{ id: refD.id, ref: refD, data: l.d0 }]));
                  poner(refD, { ...base, location: hasta, bodegaNombre: hasta, ...bodIdExtra, quantity: qty, isCritical: qty <= lim, criticalLimit: lim, batches: nuevos, batch: prox ? prox.batch : (d.batch || ''), expirationDate: prox && prox.expirationDate ? prox.expirationDate : (d.expirationDate || ''), updatedAt: F.serverTimestamp() }, true);
                }
                /* 4.325 + v21.280: registro único con metadatos de destino / reasignación de bodega de solicitud. */
                const meta = armarMetaDestino(desde, hasta, l.nota, marca);
                const bodO = String(d.location || desde || '').trim() || 'Bodega Central';
                const docTra = (marca && marca.folio) || folioOp || (ctr ? (folioTx = folioTx || window.SAR_Folio.escribir(tx, ctr)) : `TRASP-${String(desde).substring(0, 3)}-${String(hasta).substring(0, 3)}`);
                cajasExtra = { destinoInsumoId: refD.id, ref: docTra, ...(marca && marca.ubicacionDestino ? { ubicacionDestino: { codigo: marca.ubicacionDestino, ruta: marca.ubicacionDestinoRuta || marca.ubicacionDestino } } : {}) };
                window.SAR_Mov.registrar(tx, { ref: l.refH, type: 'traspaso', efecto: 'STOCK', insumoId: l.id, insumoName: d.name || d.code || 'S/N', delta: 0, deltaOrigen: -qty, deltaDestino: qty, quantity: qty, bodegaOrigen: bodO, bodegaDestino: hasta,
                  document: docTra, documento: docTra, batch: movidos.length === 1 ? String(movidos[0].batch ?? 'S/L') : 'MULTI-LOTE', lotes: lotesH, idInsumoOrigen: l.id, idInsumoDestino: refD.id,
                  ...(ubicA.length ? { ubicaciones: ubicA } : {}), ...(ubicOri ? { ubicacionOrigen: ubicOri } : {}), ...(ubicDest ? { ubicacionDestino: ubicDest } : {}), ...(bultosH.length ? { bultos: bultosH } : {}),
                  saldoAntes: num(d.quantity), saldoDespues: num(d.quantity) - qty, ...(d.codigoSAR ? { codigoSAR: d.codigoSAR } : {}), ...(meta.nota ? { nota: meta.nota } : {}), ...(meta.destinoId ? { destinoId: meta.destinoId } : {}), ...(meta.reasignadaBodega ? { reasignadaBodega: true, bodegaSolicitada: meta.bodegaSolicitada, bodegaConfirmada: meta.bodegaConfirmada } : {}), ...(marca && marca.numero ? { solicitud: marca.numero } : {}), ...(marca && marca.idMov ? { idMov: marca.idMov } : {}) });
                marcar(m, marca, marca && marca.transito ? refD.id : '');
                res.set(l.k, { ok: true, destinoId: refD.id, folio: docTra });
              } else {
                /* 4.325: registro único. El destino es el servicio que pidió (bodega ficticia SERVICIO:<nombre>). */
                const sol = (m && m.sol) || {}, docSal = marca ? marca.numero : 'SALIDA', nota = l.nota;
                window.SAR_Mov.registrar(tx, { ref: l.refH, type: 'SALIDA_SOLICITUD', efecto: 'STOCK', insumoId: l.id, insumoName: d.name || d.code || 'S/N', delta: -qty, quantity: qty, bodegaOrigen: String(d.location || l.desde || '').trim() || 'Bodega Central', bodegaDestino: window.SAR_Mov.servicio(sol.servicio || sol.solicitante || sol.requester || ''),
                  document: docSal, documento: docSal, batch: movidos.length === 1 ? String(movidos[0].batch ?? 'S/L') : 'MULTI-LOTE', lotes: lotesH, idInsumoOrigen: l.id,
                  ...(ubicA.length ? { ubicaciones: ubicA } : {}), ...(ubicOri ? { ubicacionOrigen: ubicOri } : {}), ...(bultosH.length ? { bultos: bultosH } : {}),
                  saldoAntes: num(d.quantity), saldoDespues: num(d.quantity) - qty, ...(d.codigoSAR ? { codigoSAR: d.codigoSAR } : {}), ...(nota ? { nota, observacion: nota } : {}), ...(marca ? { solicitud: marca.numero } : {}) });
                marcar(m, marca);
                res.set(l.k, { ok: true });
              }
              if (cajas[j].w) cajas[j].w(cajasExtra);
            } catch (e) { if (escribiendo) throw e; res.set(l.k, { ok: false, error: e }); }
          });
          // ESCRITURAS: cada ficha y cada solicitud una sola vez, con el estado final del lote
          est.forEach(s => { if (!s.sucio) return; if (s.nuevo) tx.set(s.ref, s.data); else tx.update(s.ref, s.upd); });
          const ahora = new Date().toISOString();
          sols.forEach(s => { if (s.sucio) tx.update(s.ref, { lineas: s.lin, actualizadoEn: ahora }); });
        });
        if (folioTx) folioOp = folioTx;
        creadasLote.forEach((v, k) => creadas.set(k, (creadas.get(k) || []).concat(v)));
        ch.forEach(l => {
          const r = res.get(l.k);
          /* reintento automático tras confirmar (sin solicitud ni idMov): ya se hizo */
          out[l.k] = !r.ok && r.error && r.error.ya && l.mover && !(l.marca && (l.marca.idMov || l.marca.numero)) ? { ok: true, yaHecho: true, destinoId: l.refD.id, lote: nl } : { ...r, lote: nl };
        });
      } catch (e) {
        /* el lote completo no se aplicó (o no hay certeza): cada línea queda informada. v21.230: con mala señal la confirmación
           puede llegar al servidor aunque el teléfono reciba error: si el movimiento existe, ya se hizo */
        await Promise.all(ch.map(async l => {
          if (l.mover && !(e && e.ya) && esRed(e)) { try { const h = await F.getDoc(l.refH); if (h.exists()) { out[l.k] = { ok: true, yaHecho: true, destinoId: l.refD.id, lote: nl }; return; } } catch (e2) { /* sigue el error original */ } }
          out[l.k] = { ok: false, error: e, lote: nl, loteCompleto: true };
        }));
      }
    }
  }
  /** lineas = [{id, desde, hasta, sel:[{clave, qty}], nota, marca}] → resultados por línea (ver aplicarVarias). opc = {alPaso(hechas, total), tam}. */
  function moverVarios(lineas, opc) { return aplicarVarias((lineas || []).map(x => ({ ...x, tipo: 'mover' })), opc); }
  /** lineas = [{id, desde, sel, nota, marca}]: salida por lote elegido (pedidos que se consumen). */
  function salidaVarios(lineas, opc) { return aplicarVarias((lineas || []).map(x => ({ ...x, tipo: 'salida' })), opc); }
  /** Una línea (envoltorio de moverVarios): mismo contrato de siempre. → {destinoId, yaHecho?, mismaBodega?} o lanza el error. */
  async function moverUno(id, desde, hasta, sel, nota, marca) {
    const [r] = await moverVarios([{ id, desde, hasta, sel, nota, marca }]);
    if (!r.ok) throw r.error;
    const x = { ...r }; delete x.ok; delete x.folio; delete x.lote; return x;
  }
  /**
   * Regularización / Cierre de lotes cuyo origen ya fue descontado previamente por `SALIDA_SOLICITUD`
   * sin haber ingresado a la bodega destino (ej. solicitudes de Aseo previas a v21.280):
   * acredita únicamente en la bodega destino confirmada, registra el movimiento y marca `recibidos` en la misma transacción.
   */
  async function acreditarDestinoYaDescontado(idOrigen, fallbackMeta, hasta, loteInfo, nota, marca) {
    hasta = String(hasta || '').trim().replace(/\s+/g, ' ');
    const qty = Math.max(0, Math.floor(num(loteInfo && loteInfo.qty)));
    if (!(qty > 0)) throw new Error('Cantidad inválida.');
    if (!hasta) throw new Error('Selecciona la bodega de destino.');
    const F = fs(), D = db();
    let d0 = null;
    if (idOrigen) {
      const snapO = await F.getDoc(F.doc(D, 'Insumos', idOrigen)).catch(() => null);
      if (snapO && snapO.exists()) d0 = snapO.data();
    }
    if (!d0) {
      const nom = String((fallbackMeta && fallbackMeta.name) || '').trim();
      if (!nom) throw new Error('Producto de origen sin nombre.');
      d0 = {
        name: nom,
        nombre: nom,
        descripcion: nom,
        name_lowercase: nom.toLowerCase(),
        category: (fallbackMeta && fallbackMeta.category) || 'ASEO',
        categoria: (fallbackMeta && fallbackMeta.category) || 'ASEO',
        tipoInsumo: (fallbackMeta && fallbackMeta.tipoInsumo) || 'aseo',
        criticalLimit: 20,
        unitPrice: 0,
        origenOC: true
      };
    }
    const BR = recep(), guardia = BR && BR.exigirBodegaActiva ? await BR.localizarBodega({ nombre: hasta, id: marca && marca.destinoBodegaId }, { f: F, db: D }) : null;
    const refD = await buscarDestino(F, D, d0, hasta);
    const refH = F.doc(F.collection(D, 'Historial_Movimientos'));
    const desdeOrig = String((loteInfo && loteInfo.bodega) || 'Bodega de origen').trim();
    const movidos = [{ batch: String((loteInfo && loteInfo.lote) || 'S/L'), used: qty, expirationDate: String((loteInfo && loteInfo.vence) || '') }];
    await F.runTransaction(D, async (tx) => {
      const sd = await tx.get(refD);
      const m = await leerMarca(tx, F, D, { ...marca, campo: 'recibidos' });
      const ctr = !(marca && marca.folio) && window.SAR_Folio ? await window.SAR_Folio.leer(tx, 'TRA') : null;
      const h = await tx.get(refH); if (h.exists()) throw Object.assign(new Error('Ya estaba hecho.'), { ya: true });
      if (guardia) await BR.exigirBodegaActiva(guardia, { f: F, db: D, tx });
      const bodIdExtra = marca && marca.destinoBodegaId ? { bodegaId: String(marca.destinoBodegaId) } : {};
      if (sd.exists()) {
        const dd = sd.data(), fin = num(dd.quantity) + qty, lim = num(dd.criticalLimit || dd.stock_minimo || 20);
        tx.update(refD, { quantity: fin, isCritical: fin <= lim, batches: juntarLotes(lotesDe(dd), movidos), ...bodIdExtra, updatedAt: F.serverTimestamp() });
      } else {
        const lim = num(d0.criticalLimit || d0.stock_minimo || 20), nuevos = juntarLotes([], movidos), prox = [...nuevos].sort(window.fefoCompare || (() => 0))[0];
        const base = { ...d0 }; delete base.sobregiro; delete base.sobregiroDetalle; delete base.provisional; delete base.bodegaId; delete base.ubicacionEstante; delete base.status; delete base.reservado; delete base.reservas;
        tx.set(refD, { ...base, location: hasta, bodegaNombre: hasta, ...bodIdExtra, quantity: qty, isCritical: qty <= lim, criticalLimit: lim, batches: nuevos, batch: prox ? prox.batch : 'S/L', expirationDate: prox && prox.expirationDate ? prox.expirationDate : '', updatedAt: F.serverTimestamp() });
      }
      const meta = armarMetaDestino(desdeOrig, hasta, nota, marca);
      tx.set(refH, {
        insumoName: d0.name,
        quantity: qty,
        type: 'traspaso',
        subtipo: 'INGRESO_DESTINO_SOLICITUD',
        yaDescontadoEnOrigen: true,
        user: ((window.firebaseAuth || window.auth || {}).currentUser || {}).email || 'Usuario',
        date: F.serverTimestamp(),
        document: (marca && marca.folio) || (ctr ? window.SAR_Folio.escribir(tx, ctr) : `TRA-DEST-${String(hasta).substring(0, 3).toUpperCase()}`),
        batch: movidos[0].batch,
        lotes: movidos,
        idInsumoOrigen: idOrigen || '',
        idInsumoDestino: refD.id,
        ...meta,
        ...(marca && marca.numero ? { solicitud: marca.numero } : {})
      });
      escribirMarca(tx, F, m, { ...marca, campo: 'recibidos' });
    });
    return { destinoId: refD.id };
  }
  /** Salida por lote elegido (pedidos que se consumen y no van a una bodega de uso): descuenta y deja el movimiento. Envoltorio de salidaVarios. */
  async function salidaUno(id, desde, sel, nota, marca) {
    const [r] = await salidaVarios([{ id, desde, sel, nota, marca }]);
    if (!r.ok) throw r.error;
  }

  const normBod = (t) => norm(t).replace(/\s+sar$/, '').trim();
  const loteN = (x) => { const t = String(x == null ? '' : x).trim().toUpperCase(); return !t || t === 'S/L' || t === 'SL' || t === 'SIN LOTE' || t === '-' ? 'S/L' : t; };
  const hoyISO = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  /** Puro (Bloque 4 LPN): valida la bodega actual de un bulto contra la bodega de origen elegida en Traspasos. */
  function validarBodegaBultoTraspaso(bulto, bodegaOrigenActual) {
    if (bulto && (bulto.anulado === true || ['ANULADO', 'ANULADA'].includes(String(bulto.estado || '').toUpperCase()))) {
      const rep = bulto.reemplazadoPor ? ` · reemplazada por ${bulto.reemplazadoPor}` : '';
      return { ok: false, autoOrigen: false, bodega: '', ubicacion: '', mensaje: `${bulto.folio || 'La etiqueta'} fue anulada y no se puede utilizar${rep}.` };
    }
    const bodReal = String((bulto && (bulto.bodegaActual || bulto.bodega)) || '').trim();
    const ubObj = bulto && bulto.ubicacionActual;
    const ub = ubObj && (ubObj.ruta || ubObj.codigo) ? String(ubObj.ruta || ubObj.codigo).trim() : '';
    if (!bodReal) return { ok: false, autoOrigen: false, bodega: '', ubicacion: ub, mensaje: 'La etiqueta no registra bodega actual.' };
    if (!bodegaOrigenActual) return { ok: true, autoOrigen: true, bodega: bodReal, ubicacion: ub };
    if (normBod(bodReal) !== normBod(bodegaOrigenActual)) {
      return {
        ok: false, autoOrigen: false, bodega: bodReal, ubicacion: ub,
        mensaje: `${(bulto && bulto.folio) || 'El bulto'} se encuentra realmente en ${bodReal}${ub ? ' (' + ub + ')' : ''}. No puedes mezclarlo en un traspaso desde ${bodegaOrigenActual}.`
      };
    }
    return { ok: true, autoOrigen: false, bodega: bodReal, ubicacion: ub };
  }

  /** Puro (Bloque 4 + v21.383): prepara líneas prellenadas para SAR_Bultos preservando el origen real de cada línea (`s.desde || desde`). */
  function prepararLineasBultosTraspaso(ok, desde, hasta, bultosExistentes) {
    const mapa = new Map(), bs = Array.isArray(bultosExistentes) ? bultosExistentes : [];
    const tieneBultoActivo = (insIds, nombre, lote) => bs.some(b => {
      if (!b || b.nivel === 'interior' || b.nivel === 'unidad' || b.anulado === true || ['ANULADO', 'ANULADA', 'VACIA'].includes(String(b.estado || '').toUpperCase()) || b.tipo === 'tag-conteo') return false;
      const mismoProd = (b.insumoId && insIds.includes(b.insumoId)) || norm(b.nombre) === norm(nombre);
      return mismoProd && loteN(b.lote) === loteN(lote);
    });
    (ok || []).forEach(s => {
      const cajasBUL = (s.cajas || []).filter(c => c && /^BUL-/i.test(String(c.folio || '').trim()));
      if (cajasBUL.length) return;   // ya viajó con LPN BUL-... vigente
      const d = s.d || {}, origenLinea = String(s.desde || desde || '').trim();
      const lotesFich = lotesDe(d);
      (s.lotes || []).filter(l => num(l.qty) > 0).forEach(l => {
        const [loteRaw, venceRaw] = String(l.clave || '').split('|');
        const lote = loteN(loteRaw), vence = venceRaw || '';
        const insIds = [s.destinoId, s.id].filter(Boolean);
        if (tieneBultoActivo(insIds, s.name, lote)) return;
        const bDoc = lotesFich.find(x => loteN(x.batch) === lote && (!vence || String(x.expirationDate || '') === vence))
          || lotesFich.find(x => loteN(x.batch) === lote) || {};
        const k = (s.destinoId || s.id || norm(s.name)) + '|' + lote + '|' + normBod(origenLinea);
        const prev = mapa.get(k);
        if (prev) { prev.total += num(l.qty); return; }
        mapa.set(k, {
          nombre: String(s.name || '').trim(),
          insumoId: s.destinoId || s.id || '',
          codigoSAR: (d.codigoSAR && d.codigoSAR !== '#N/A' ? String(d.codigoSAR).trim() : ''),
          codigoMP: d.codigoMP || '',
          lote,
          vence,
          total: num(l.qty),
          porCaja: num(d.unidadesPorCaja) || 0,
          bodega: hasta,
          bodegaActual: hasta,
          proveedor: String(bDoc.provider || bDoc.proveedor || d.provider || d.proveedor || '').trim(),
          oc: String(bDoc.oc || bDoc.ordenCompra || d.ultimaOC || d.oc || '').trim(),
          rec: String(bDoc.rec || bDoc.recId || '').trim(),
          fechaRecepcion: String(bDoc.fechaIngreso || d.fechaIngreso || hoyISO()).slice(0, 10),
          entrega: { tipo: 'transferencia', doc: s.folio || 'Transferencia', origen: origenLinea, destino: hasta },
          _antes: { lote, vence }
        });
      });
    });
    return [...mapa.values()];
  }

  // ---------------- 4.422: origen por etiqueta y verdad en el stock (puro + UI) ----------------
  const dispFicha = (d) => Math.max(0, num(d && d.quantity) - Math.max(0, num(d && d.sobregiro)));
  /** Misma cuenta que validarContraReserva: disponible real, reservado y folios dueños de la reserva. */
  function infoReservaFicha(d) {
    if (window.SAR_Reservas && typeof window.SAR_Reservas.validarConsumoContraReserva === 'function') {
      try {
        const r = window.SAR_Reservas.validarConsumoContraReserva(d, 0, { operacion: 'traspaso' });
        const folios = Object.keys((d && d.reservas) || {}).filter(k => num(d.reservas[k]) > 0);
        return { reservado: num(r.reservado), disponible: num(r.disponible), folios, folTxt: folios.length ? folios.join(', ') : 'acta(s) por confirmar' };
      } catch (e) {
        const folios = Array.isArray(e.folios) && e.folios.length ? e.folios : Object.keys((d && d.reservas) || {}).filter(k => num(d.reservas[k]) > 0);
        return { reservado: Math.max(0, num(d && d.reservado)), disponible: 0, folios, folTxt: folios.length ? folios.join(', ') : 'acta(s) por confirmar' };
      }
    }
    const rv = Math.max(0, num(d && d.reservado));
    const disp = dispFicha(d);
    const folios = Object.keys((d && d.reservas) || {}).filter(k => num(d.reservas[k]) > 0);
    return { reservado: rv, disponible: disp, folios, folTxt: folios.length ? folios.join(', ') : 'acta(s) por confirmar' };
  }
  const esFichaActiva = (d) => !!(d && !d.fusionadoEn && d.estado !== 'FUSIONADO' && d.status !== 'FUSIONADO' && limpiaB(d.location) && normBod(d.location) !== normBod('En tránsito'));
  const coincideProducto = (bulto, f) => {
    if (!bulto || !f || !f.d) return false;
    if (bulto._insumoIdVigente && f.id === bulto._insumoIdVigente) return true;
    if (Array.isArray(bulto._insumosVigentes) && bulto._insumosVigentes.includes(f.id)) return true;
    if (bulto.insumoId && f.id === bulto.insumoId) return true;
    const sarB = sarDe(bulto), sarF = sarDe(f.d);
    if (sarB && sarF && sarB === sarF) return true;
    return !!(bulto.nombre && norm(f.d.name) === norm(bulto.nombre));
  };
  /** Sigue el puntero `fusionadoEn` de una ficha unida hasta la ficha vigente (usa SAR_Fusion.seguir si está cargado). */
  async function seguirFichaVigente(F, D, id, dInicial) {
    if (!id) return null;
    if (dInicial && !dInicial.fusionadoEn && dInicial.estado !== 'FUSIONADO' && dInicial.status !== 'FUSIONADO') {
      return { id, d: dInicial };
    }
    if (window.SAR_Fusion && typeof window.SAR_Fusion.seguir === 'function') {
      const r = await window.SAR_Fusion.seguir(id);
      return r && r.data ? { id: r.id, d: r.data } : null;
    }
    let actual = (dInicial && dInicial.fusionadoEn) ? dInicial.fusionadoEn : id;
    for (let i = 0; i < 6 && actual; i++) {
      const s = await F.getDoc(F.doc(D, 'Insumos', actual));
      if (!s.exists()) return null;
      const d = s.data();
      if (!d.fusionadoEn) return { id: actual, d };
      actual = d.fusionadoEn;
    }
    return null;
  }
  /** Puro (4.422): la verdad es el stock. Dado un bulto y las fichas del producto en el sistema, decide el origen real:
   *  - Si el lote tiene stock libre (respetando reservas) en la bodega de la etiqueta → usa esa sin avisar.
   *  - Si no está ahí pero está en UNA sola bodega → usa esa y avisa «La etiqueta decía X; el stock está en Y».
   *  - Si está en VARIAS bodegas → devuelve estado 'elegir' con cuánto hay en cada una.
   *  - Si ya está en `destinoActual` → estado 'en_destino'.
   *  - Si el lote está bloqueado por reserva → estado 'reservado'.
   *  - Si no está en ninguna → estado 'sin_stock' («Sin stock de este lote en el sistema»). */
  function resolverOrigenDesdeFichas(bulto, fichas, opts) {
    const o = opts || {}, bodEtq = limpiaB((bulto && (bulto.bodegaActual || bulto.bodega)) || '');
    const destino = limpiaB(o.destinoActual || ''), usado = o.yaUsado || new Map();
    const loteBusq = bulto && bulto.lote ? loteN(bulto.lote) : '';
    const cands = []; let enCuarentena = null, bloqReserva = null, agotadoPorLista = false;
    (fichas || []).forEach(f => {
      if (!f || !f.d || !esFichaActiva(f.d) || !coincideProducto(bulto, f)) return;
      const loc = limpiaB(f.d.location);
      const lts = lotesDe(f.d).filter(x => num(x.quantity) > 0);
      const delLote = loteBusq ? lts.filter(x => loteN(x.batch) === loteBusq) : lts;
      const infoR = infoReservaFicha(f.d);
      if (!delLote.length) {
        if (infoR.reservado > 0 && infoR.disponible <= 0 && !bloqReserva) bloqReserva = { ficha: f, origen: loc, infoR };
        return;
      }
      if (f.d.status === 'CUARENTENA') { if (!enCuarentena) enCuarentena = { ficha: f, origen: loc }; return; }
      const dispF = infoR.disponible;
      if (dispF <= 0) {
        if (infoR.reservado > 0 && !bloqReserva) bloqReserva = { ficha: f, origen: loc, infoR };
        return;
      }
      let libre = 0, usadoAqui = 0;
      delLote.forEach(x => {
        const u = num(usado.get(`${f.id}|${claveL(x)}`));
        usadoAqui += u;
        libre += Math.max(0, num(x.quantity) - u);
      });
      const usadoFicha = [...usado.entries()].filter(([k]) => k.startsWith(f.id + '|')).reduce((t, [, v]) => t + num(v), 0);
      libre = Math.min(libre, Math.max(0, dispF - usadoFicha));
      if (libre > 0) cands.push({ ficha: f, origen: loc, libre, lotes: delLote, infoR });
      else if (usadoAqui > 0) agotadoPorLista = true;
      else if (infoR.reservado > 0 && !bloqReserva) bloqReserva = { ficha: f, origen: loc, infoR };
    });
    const notaReserva = (infoR) => (infoR && infoR.reservado > 0) ? `${infoR.reservado} u. reservadas (${infoR.folTxt}) · máx. movible: ${infoR.disponible} u.` : '';
    const enEtq = bodEtq ? cands.find(c => normBod(c.origen) === normBod(bodEtq)) : null;
    if (enEtq) {
      if (destino && normBod(enEtq.origen) === normBod(destino)) {
        return { ok: false, estado: 'en_destino', origen: enEtq.origen, ficha: enEtq.ficha, mensaje: `Esta caja ya está en ${destino}` };
      }
      return { ok: true, estado: 'ok', ficha: enEtq.ficha, origen: enEtq.origen, libre: enEtq.libre, aviso: '', avisoReserva: notaReserva(enEtq.infoR) };
    }
    if (cands.length === 1) {
      const c = cands[0];
      if (destino && normBod(c.origen) === normBod(destino)) {
        return { ok: false, estado: 'en_destino', origen: c.origen, ficha: c.ficha, mensaje: `Esta caja ya está en ${destino}` };
      }
      const aviso = bodEtq && normBod(bodEtq) !== normBod(c.origen) ? `La etiqueta decía ${bodEtq}; el stock está en ${c.origen}` : '';
      return { ok: true, estado: 'ok', ficha: c.ficha, origen: c.origen, libre: c.libre, aviso, avisoReserva: notaReserva(c.infoR) };
    }
    if (cands.length > 1) {
      cands.sort((a, b) => a.origen.localeCompare(b.origen, 'es'));
      return { ok: true, estado: 'elegir', bodEtiqueta: bodEtq, opciones: cands.map(c => ({ ficha: c.ficha, origen: c.origen, libre: c.libre, avisoReserva: notaReserva(c.infoR) })) };
    }
    if (enCuarentena) return { ok: false, estado: 'cuarentena', mensaje: `${enCuarentena.ficha.d.name} en ${enCuarentena.origen} está en CUARENTENA: no se puede mover.` };
    if (bloqReserva) return { ok: false, estado: 'reservado', mensaje: `${bloqReserva.ficha.d.name} en ${bloqReserva.origen}: 0 u. disponibles (${bloqReserva.infoR.reservado} u. reservadas en ${bloqReserva.infoR.folTxt}).` };
    if (agotadoPorLista) return { ok: false, estado: 'agotado_lista', mensaje: `Ya agregaste todo el stock disponible${loteBusq ? ' del lote ' + loteBusq : ''} en la lista.` };
    return { ok: false, estado: 'sin_stock', mensaje: 'Sin stock de este lote en el sistema' };
  }
  /** Puro (4.422): resuelve un código de producto (no BUL) sin filtro de bodega. 1 bodega → usa; varias → pregunta. */
  function resolverOrigenProductoCodigo(codigo, fichas, opts) {
    const k = String(codigo || '').toUpperCase().replace(/[\s-]/g, ''), destino = limpiaB((opts && opts.destinoActual) || '');
    if (!k) return { ok: false, estado: 'sin_stock', mensaje: 'Código vacío.' };
    const cmp = (v) => v != null && String(v).toUpperCase().replace(/[\s-]/g, '') === k;
    const cands = []; let bloqReserva = null;
    (fichas || []).forEach(f => {
      if (!f || !f.d || !esFichaActiva(f.d) || f.d.status === 'CUARENTENA') return;
      if (!(cmp(f.d.codigoSAR) || cmp(f.d.codigoMP) || cmp(f.d.codigo) || cmp(f.d.code))) return;
      const infoR = infoReservaFicha(f.d);
      if (infoR.disponible > 0) cands.push({ ficha: f, origen: limpiaB(f.d.location), libre: infoR.disponible, avisoReserva: infoR.reservado > 0 ? `${infoR.reservado} u. reservadas (${infoR.folTxt}) · máx. movible: ${infoR.disponible} u.` : '' });
      else if (infoR.reservado > 0 && !bloqReserva) bloqReserva = { ficha: f, origen: limpiaB(f.d.location), infoR };
    });
    const fueraDest = destino ? cands.filter(c => normBod(c.origen) !== normBod(destino)) : cands;
    if (!cands.length) {
      if (bloqReserva) return { ok: false, estado: 'reservado', mensaje: `${bloqReserva.ficha.d.name} en ${bloqReserva.origen}: 0 u. disponibles (${bloqReserva.infoR.reservado} u. reservadas en ${bloqReserva.infoR.folTxt}).` };
      return { ok: false, estado: 'sin_stock', mensaje: 'Sin stock de este producto en el sistema.' };
    }
    if (!fueraDest.length) return { ok: false, estado: 'en_destino', mensaje: `El stock de este producto ya está en ${destino}.` };
    if (fueraDest.length === 1) return { ok: true, estado: 'ok', ficha: fueraDest[0].ficha, origen: fueraDest[0].origen, libre: fueraDest[0].libre, avisoReserva: fueraDest[0].avisoReserva };
    fueraDest.sort((a, b) => a.origen.localeCompare(b.origen, 'es'));
    return { ok: true, estado: 'elegir', opciones: fueraDest };
  }
  /** Puro (4.422): agrupa las entradas de la transferencia por bodega de origen y marca las que coincidan con el destino actual. */
  function agruparPorOrigen(lista, destino) {
    const map = new Map(), destN = destino ? normBod(destino) : '';
    (lista || []).forEach((x, idx) => {
      const ori = limpiaB(x.desde || '');
      const k = normBod(ori);
      if (!map.has(k)) map.set(k, { origen: ori, cajas: 0, sinEtiqueta: 0, manuales: 0, totalUnidades: 0, enDestino: !!(destN && k === destN), items: [] });
      const g = map.get(k);
      g.items.push({ ...x, _idx: idx, enDestino: g.enDestino });
      if (x.caja) g.cajas++;
      else if (x.origenEntrada === 'lector') g.sinEtiqueta++;
      else g.manuales++;
      g.totalUnidades += num(x.qty);
    });
    return [...map.values()];
  }
  /** Hash compacto 64-bit determinista (solo respaldo si un id completo superara el tope de 1400 bytes de Firestore). */
  function hashIdCorto(s) {
    let h1 = 5381, h2 = 52711;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = ((h1 << 5) + h1) ^ c; h2 = ((h2 << 5) + h2) ^ (c + i); }
    return (h1 >>> 0).toString(36) + '_' + (h2 >>> 0).toString(36);
  }
  /** Puro: construye idMov único sin truncar el id de la ficha (evita colisiones en IDs largos que solo difieren al final). */
  function construirIdMovTraspaso(folioOp, desde, idFicha) {
    if (!folioOp) return '';
    const raw = `${slug(folioOp)}__${slug(desde)}__${String(idFicha || '').replace(/\//g, '_')}`;
    return raw.length <= 1400 ? raw : `${slug(folioOp)}__${slug(desde)}__${hashIdCorto(raw)}`;
  }
  /** Puro: huella exacta de una línea (ficha, origen, destino, lotes, cantidades y cajas) para decidir si un reintento puede reusar folio e idMov. */
  function huellaLineaTransferencia(l) {
    const ls = (l.lotes || l.sel || []).map(x => `${x.clave}=${num(x.qty)}`).sort().join(',');
    const cs = (l.cajas || l.cj || []).map(x => `${x.folio}=${num(x.qty)}`).sort().join(',');
    return `${l.id}|${normBod(l.desde)}|${normBod(l.hasta)}|${ls}|${cs}`;
  }
  /** Puro (4.422): arma las líneas consolidadas por (ficha, origen) para moverVarios, excluyendo las que ya están en destino.
   *  Usa el id completo de la ficha en `idMov` (nunca .slice(0,120)). Si todas las entradas del grupo traen `intentoPrevio`
   *  con la MISMA huella exacta (reintento sin cambios), reutiliza su folio e idMov; si cambió algo, genera uno nuevo. */
  function armarLineasTransferencia(lista, destino, nota, folioOp) {
    const hasta = limpiaB(destino), destN = normBod(hasta), porClaveLinea = new Map(), omitidas = [];
    (lista || []).forEach(x => {
      const ori = limpiaB(x.desde || '');
      if (!ori || !x.id || !(num(x.qty) > 0)) return;
      if (destN && normBod(ori) === destN) { omitidas.push(x); return; }
      const k = `${x.id}|${normBod(ori)}`;
      if (!porClaveLinea.has(k)) porClaveLinea.set(k, { id: x.id, desde: ori, hasta, name: x.nombre, d: x.d || {}, lotesMap: new Map(), cajasMap: new Map(), intentos: [] });
      const g = porClaveLinea.get(k);
      g.lotesMap.set(x.clave, num(g.lotesMap.get(x.clave)) + num(x.qty));
      if (x.caja && x.caja.folio) g.cajasMap.set(x.caja.folio, num(g.cajasMap.get(x.caja.folio)) + num(x.caja.qty));
      g.intentos.push(x.intentoPrevio || null);
    });
    const lineas = [...porClaveLinea.values()].map(g => {
      const lotes = [...g.lotesMap].map(([clave, qty]) => ({ clave, qty })).filter(l => l.qty > 0);
      const qty = lotes.reduce((t, l) => t + l.qty, 0);
      const cj = [...g.cajasMap].map(([folio, q]) => ({ folio, qty: q }));
      const huella = huellaLineaTransferencia({ id: g.id, desde: g.desde, hasta, lotes, cajas: cj });
      const prev0 = g.intentos[0];
      const reusa = !!(prev0 && prev0.idMov && prev0.huella === huella && g.intentos.every(it => it && it.idMov === prev0.idMov && it.huella === huella));
      const folioLinea = reusa ? (prev0.folio || folioOp) : folioOp;
      const idMov = reusa ? prev0.idMov : construirIdMovTraspaso(folioLinea, g.desde, g.id);
      const marca = (folioLinea || cj.length || idMov) ? { ...(folioLinea ? { folio: folioLinea } : {}), ...(idMov ? { idMov } : {}), ...(cj.length ? { cajas: cj, destinoCaja: hasta, directo: true } : {}) } : undefined;
      return { id: g.id, desde: g.desde, hasta, name: g.name, d: g.d, lotes, sel: lotes, qty, cajas: cj, cj, nota: String(nota || '').trim(), huella, reusado: reusa, marca };
    });
    return { lineas, omitidas };
  }

  let bodegas = [], items = [], filtroOrigen = '', destinoSel = '', busqTexto = '';
  /* v21.383 (4.422): lista unificada de ítems a transferir (pistoleados o agregados a mano, de una o varias bodegas). */
  let entradas = [], lector = null, focoLector = false, seqEntrada = 0;
  const cacheBodegas = new Map(), cacheProducto = new Map();
  const MSG_ERROR_RED_STOCK = 'No pude leer el stock. Revisa la conexión y pistolea de nuevo';
  const usadoPorFichaClave = () => { const m = new Map(); entradas.forEach(x => { const k = `${x.id}|${x.clave}`; m.set(k, (m.get(k) || 0) + num(x.qty)); }); return m; };
  const leidosMap = () => { const m = new Map(); entradas.forEach(x => { if (x.caja && x.caja.folio) m.set(x.caja.folio, (m.get(x.caja.folio) || 0) + num(x.caja.qty)); }); return m; };
  const root = () => document.getElementById('tb-root');
  async function cargarBodegas() {
    const F = fs(); const s = await F.getDocs(F.collection(db(), 'Bodegas')); const r = [], allB = [];
    s.forEach(x => { const b = x.data(); allB.push({ id: x.id, ...b }); if (b.name && b.isActive !== false && b.archivada !== true) r.push(b.name); });
    if (window.SAR_BodegaRecepcion && allB.length) window.SAR_BodegaRecepcion.actualizarCatalogo(allB);
    bodegas = r.sort((a, z) => a.localeCompare(z, 'es'));
  }
  async function cargarItems(desde, forzar) {
    if (!desde) { items = []; return; }
    const k = normBod(desde);
    if (!forzar && cacheBodegas.has(k)) { items = cacheBodegas.get(k); return; }
    items = await fichasConStock(desde);
    items.sort((a, b) => String(a.d.name).localeCompare(String(b.d.name), 'es'));
    if (items.length) cacheBodegas.set(k, items);
  }
  /** Productos con stock de una bodega. El nombre de la bodega puede tener espacios de más («Bodega Transitoria »): se consulta tal cual y
      recortado, sin repetir fichas. → [{id, d}] */
  async function fichasConStock(desde) {
    const F = fs(), vistas = new Map();
    for (const loc of new Set([String(desde), limpiaB(desde)])) (await F.getDocs(F.query(F.collection(db(), 'Insumos'), F.where('location', '==', loc)))).forEach(x => { if (!vistas.has(x.id)) vistas.set(x.id, x.data()); });
    const out = []; vistas.forEach((d, id) => { if (!d.fusionadoEn && d.estado !== 'FUSIONADO' && (num(d.quantity) > 0 || num(d.reservado) > 0)) out.push({ id, d }); });
    return out;
  }
  /** Consulta dirigida SOLO para las fichas de un producto (sin leer toda la colección Insumos).
   *  Sigue punteros `fusionadoEn` vía SAR_Fusion.seguir. Si falla la red y no se encontró la ficha, lanza error
   *  («No pude leer el stock. Revisa la conexión y pistolea de nuevo») y NUNCA guarda en caché fallos ni resultados vacíos. */
  async function consultarFichasProducto(b) {
    const bodEtq = limpiaB((b && (b.bodegaActual || b.bodega)) || ''), loteB = b && b.lote ? loteN(b.lote) : '';
    // Camino rápido: si la bodega de la etiqueta ya está en memoria y tiene el lote con stock, 0 viajes extra a Firestore
    if (bodEtq && cacheBodegas.has(normBod(bodEtq))) {
      const enMem = cacheBodegas.get(normBod(bodEtq)).filter(f => coincideProducto(b, f));
      const tieneLote = enMem.some(f => lotesDe(f.d).some(x => (!loteB || loteN(x.batch) === loteB) && num(x.quantity) > 0));
      if (tieneLote) return enMem;
    }
    const sar = sarDe(b), keyP = sar || norm(b && b.nombre) || (b && b.insumoId) || '';
    if (keyP && cacheProducto.has(keyP)) return cacheProducto.get(keyP);
    const F = fs(), D = db(), vistas = new Map(), fusionados = [];
    let huboError = false;
    const registrar = (id, d) => {
      if (!d) return;
      if (d.fusionadoEn) { fusionados.push({ id, d }); return; }
      if (esFichaActiva(d)) vistas.set(id, d);
    };
    const q1 = (b && b.insumoId) ? F.getDoc(F.doc(D, 'Insumos', b.insumoId)).then(s => { if (s.exists()) registrar(s.id, s.data()); }).catch(() => { huboError = true; }) : Promise.resolve();
    const q2 = sar ? F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('codigoSAR', '==', sar), F.limit(30))).then(sn => sn.forEach(x => registrar(x.id, x.data()))).catch(() => { huboError = true; }) : Promise.resolve();
    const q3 = (b && b.nombre) ? F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('name', '==', b.nombre), F.limit(30))).then(sn => sn.forEach(x => registrar(x.id, x.data()))).catch(() => { huboError = true; }) : Promise.resolve();
    await Promise.all([q1, q2, q3]);
    // Punto 4: seguir el puntero fusionadoEn a la ficha vigente antes de declarar sin stock
    for (const fu of fusionados) {
      try {
        const vig = await seguirFichaVigente(F, D, fu.id, fu.d);
        if (vig && vig.d && esFichaActiva(vig.d)) {
          vistas.set(vig.id, vig.d);
          if (b) {
            if (fu.id === b.insumoId) b._insumoIdVigente = vig.id;
            if (!Array.isArray(b._insumosVigentes)) b._insumosVigentes = [];
            if (!b._insumosVigentes.includes(vig.id)) b._insumosVigentes.push(vig.id);
          }
        }
      } catch (e) { huboError = true; }
    }
    const out = []; vistas.forEach((d, id) => { if (esFichaActiva(d)) out.push({ id, d }); });
    if (huboError && (!out.length || !resolverOrigenDesdeFichas(b, out, {}).ok)) {
      const err = new Error(MSG_ERROR_RED_STOCK);
      err.code = 'sar/error-red-stock';
      throw err;
    }
    if (keyP && out.length > 0 && !huboError) cacheProducto.set(keyP, out);
    return out;
  }
  /** Consulta dirigida por código de producto (no BUL) para requisito 7. Si hay error de red sin ficha, lanza aviso claro y no cachea. */
  async function consultarFichasPorCodigo(codigo) {
    const raw = String(codigo || '').trim(), kNorm = raw.toUpperCase();
    const vistas = new Map(), fusionados = [];
    const agregar = (arr) => (arr || []).forEach(f => {
      if (!f || !f.id || !f.d) return;
      if (f.d.fusionadoEn) fusionados.push({ id: f.id, d: f.d });
      else if (esFichaActiva(f.d)) vistas.set(f.id, f.d);
    });
    cacheBodegas.forEach(arr => agregar(arr));
    if (Array.isArray(window.insumosDataCache) && window.insumosDataCache.length) {
      agregar(window.insumosDataCache.map(x => ({ id: x.id, d: x })));
    }
    let halladas = [...vistas].map(([id, d]) => ({ id, d }));
    const resMem = resolverOrigenProductoCodigo(raw, halladas, { destinoActual: destinoSel });
    if (resMem.ok) return halladas;
    const F = fs(), D = db();
    let huboError = false;
    const qPor = (campo, val) => val ? F.getDocs(F.query(F.collection(D, 'Insumos'), F.where(campo, '==', val), F.limit(30))).then(sn => sn.forEach(x => {
      const d = x.data();
      if (d && d.fusionadoEn) fusionados.push({ id: x.id, d });
      else if (esFichaActiva(d)) vistas.set(x.id, d);
    })).catch(() => { huboError = true; }) : Promise.resolve();
    await Promise.all([qPor('codigoSAR', kNorm), qPor('codigoMP', raw), qPor('code', kNorm)]);
    for (const fu of fusionados) {
      try {
        const vig = await seguirFichaVigente(F, D, fu.id, fu.d);
        if (vig && vig.d && esFichaActiva(vig.d)) vistas.set(vig.id, vig.d);
      } catch (e) { huboError = true; }
    }
    halladas = [...vistas].map(([id, d]) => ({ id, d }));
    if (huboError && !resolverOrigenProductoCodigo(raw, halladas, { destinoActual: destinoSel }).ok) {
      const err = new Error(MSG_ERROR_RED_STOCK);
      err.code = 'sar/error-red-stock';
      throw err;
    }
    return halladas;
  }
  /** Pregunta una sola vez de qué bodega sacar cuando el lote/producto existe con stock en varias bodegas. */
  function preguntarBodegaOrigen(titulo, detalle, opciones) {
    return new Promise((fin) => {
      const ov = document.createElement('div');
      ov.className = 'lc-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', titulo);
      ov.innerHTML = `<div class="lc-c"><div class="lc-cab"><h3>${esc(titulo)}</h3><button type="button" class="lc-x" aria-label="Cerrar">×</button></div><div class="lc-b">
        <p class="lc-det">${esc(detalle)}</p>
        <div class="lc-ops">${opciones.map((op, i) => `<button type="button" class="btn btn-outline lc-big tb-op-bod" data-tb-bod="${num(i)}"><span><b>${esc(op.origen)}</b></span><small>${num(op.libre)} u. disponibles</small></button>`).join('')}</div>
      </div></div>`;
      document.body.appendChild(ov);
      const cerrar = (v) => { ov.remove(); document.removeEventListener('keydown', tecla, true); fin(v); };
      const tecla = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(null); } };
      document.addEventListener('keydown', tecla, true);
      ov.addEventListener('click', (e) => {
        if (e.target === ov || e.target.closest('.lc-x')) return cerrar(null);
        const btn = e.target.closest('[data-tb-bod]');
        if (btn) cerrar(opciones[Number(btn.dataset.tbBod)] || null);
      });
    });
  }
  /* 4.384: devuelve la bodega de recepción sugerida para el destino del traspaso (nunca si ya es el origen o si el destino ya es recepción). Pura. */
  function sugerirRecepcionDestino(origen, destino, br) {
    const BR = br || window.SAR_BodegaRecepcion;
    if (!BR || !destino || (origen && normBod(origen) === normBod(destino))) return null;
    if (BR.avisoDe && BR.avisoDe(destino)) return null;
    const rec = BR.recepcionDe ? BR.recepcionDe(destino) : null;
    if (!rec || !rec.name || (origen && normBod(rec.name) === normBod(origen))) return null;
    return rec;
  }
  function pintarAvisoRecepcionTraspaso() {
    const box = document.getElementById('tb-recep-aviso');
    const BR = window.SAR_BodegaRecepcion;
    if (!box || !BR) return;
    const hasta = destinoSel, origs = [...new Set(entradas.map(x => x.desde).concat(filtroOrigen ? [filtroOrigen] : []).filter(Boolean))];
    const partes = [];
    if (filtroOrigen) {
      const hO = BR.bannerHtml(filtroOrigen, { contexto: 'Bodega de la lista', compacto: true, conAccionConsolidar: true });
      if (hO) partes.push(hO);
    }
    if (hasta) {
      const hD = BR.bannerHtml(hasta, { contexto: 'Destino del traspaso', compacto: true, conAccionConsolidar: false });
      if (hD) {
        partes.push(hD);
      } else {
        const recSug = sugerirRecepcionDestino(origs.length === 1 ? origs[0] : '', hasta, BR);
        if (recSug && !origs.some(o => normBod(o) === normBod(recSug.name))) {
          partes.push(`<div class="brt-banner brt-banner--compact" role="status"><div class="brt-banner__body"><div class="brt-banner__head"><span class="brt-pill">RECEPCIÓN SUGERIDA</span><strong class="brt-banner__title">${esc(hasta)} tiene bodega de recepción activa: ${esc(recSug.name)}</strong></div><p class="brt-banner__text">Ingresar en ${esc(recSug.name)} evita que lo adeudado (sobregiro) de ${esc(hasta)} absorba este traspaso mientras se completa su inventario.</p></div><div class="brt-banner__actions"><button type="button" class="btn btn-primary btn-sm brt-btn-usar-recep" data-brt-dest="${esc(recSug.name)}">Ingresar en ${esc(recSug.name)}</button></div></div>`);
        }
      }
    }
    box.innerHTML = partes.join('');
    box.hidden = !partes.length;
    if (!partes.length) return;
    box.querySelectorAll('.brt-btn-consolidar').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = BR.obtenerPorNombre(btn.dataset.brtNombre || '');
        if (b) BR.abrirModalConsolidar(b, { onDone: async () => { cacheBodegas.clear(); cacheProducto.clear(); await cargarBodegas(); await cargarItems(filtroOrigen, true); pintar(); } });
      });
    });
    box.querySelectorAll('.brt-btn-usar-recep').forEach((btn) => {
      btn.addEventListener('click', () => {
        const destRec = btn.dataset.brtDest || '';
        if (!destRec) return;
        if (!bodegas.includes(destRec)) bodegas.push(destRec);
        destinoSel = destRec;
        pintar();
      });
    });
  }
  function pintar() {
    const el = root(); if (!el) return;
    const hastaEl = document.getElementById('tb-hasta'), desdeEl = document.getElementById('tb-desde'), busqEl = document.getElementById('tb-buscar');
    if (hastaEl && !destinoSel) destinoSel = hastaEl.value || '';
    if (desdeEl && !filtroOrigen) filtroOrigen = desdeEl.value || '';
    if (busqEl) busqTexto = busqEl.value || '';
    const notaPrev = (document.getElementById('tb-nota') || {}).value || '';
    const hasta = destinoSel, desdeF = filtroOrigen;
    const op = (sel, vacio) => `<option value="">${esc(vacio || 'Seleccione…')}</option>` + bodegas.map(b => `<option value="${esc(b)}"${b === sel ? ' selected' : ''}>${esc(b)}</option>`).join('');
    const grupos = agruparPorOrigen(entradas, hasta);
    const movibles = entradas.filter(x => !(hasta && normBod(x.desde) === normBod(hasta)));
    const totalUnid = movibles.reduce((t, x) => t + num(x.qty), 0);

    const listaHtml = grupos.length
      ? `<section class="tb-lista" aria-label="Productos a mover">${grupos.map(g => {
          const cont = [];
          if (g.cajas) cont.push(`${g.cajas} caja${g.cajas === 1 ? '' : 's'}`);
          if (g.sinEtiqueta) cont.push(`${g.sinEtiqueta} sin etiqueta`);
          if (g.manuales) cont.push(`${g.manuales} de lista`);
          return `<div class="tb-grupo${g.enDestino ? ' is-dest' : ''}">
            <div class="tb-grupo__cab"><strong>Desde ${esc(g.origen)}</strong><span>${esc(cont.join(' · '))} · ${num(g.totalUnidades)} u.</span></div>
            <ul class="tb-grupo__ul">${g.items.map(x => `<li class="tb-it${x.enDestino ? ' is-dest' : ''}">
              <div class="tb-it__info">
                <b>${esc(x.nombre)}</b>
                <div class="tb-it__meta"><span>Lote ${esc(x.lote || 'S/L')}</span> · <span>${esc(x.caja ? x.caja.folio : (x.origenEntrada === 'lector' ? 'Sin etiqueta' : 'Manual'))}</span> · <b>${num(x.qty)} u.</b></div>
                ${x.avisoOrigen ? `<div class="tb-it__aviso">${esc(x.avisoOrigen)}</div>` : ''}
                ${x.avisoReserva ? `<div class="tb-it__aviso">${esc(x.avisoReserva)}</div>` : ''}
                ${x.enDestino ? `<div class="tb-it__aviso tb-it__aviso--dest">Ya está en ${esc(hasta)} · no se moverá</div>` : ''}
              </div>
              <button type="button" class="btn btn-outline btn-sm tb-btn-quitar" data-tb-quitar="${num(x._idx)}" aria-label="Quitar ${esc(x.nombre)}">Quitar</button>
            </li>`).join('')}</ul>
          </div>`;
        }).join('')}
        <label class="tb-nota">Nota (opcional)<input type="text" id="tb-nota" class="form-control" maxlength="120" value="${esc(notaPrev)}" placeholder="Ej: reposición de la bodega de turno"></label>
        <div class="tb-acc"><span id="tb-resumen" class="act-hint">${movibles.length ? `${num(movibles.length)} ítem(s) · ${num(totalUnid)} u.${hasta ? ' → ' + esc(hasta) : ' · falta elegir destino'}` : 'Ningún ítem listo para mover'}</span>
        <button type="button" class="btn btn-primary tb-btn-mover" id="tb-ir"${!hasta || !movibles.length ? ' disabled' : ''}>${hasta ? `Mover a ${esc(hasta)}` : 'Elige bodega de destino'}</button></div>
        <div id="tb-res"></div></section>`
      : '<div id="tb-res"></div>';

    const filtro = norm(busqTexto);
    const vis = items.filter(i => !filtro || norm(i.d.name).includes(filtro) || String(i.d.codigoMP || '').includes(filtro) || String(i.d.codigoSAR || '').includes(filtro));
    const usadoM = usadoPorFichaClave();
    const tablaManualHtml = desdeF
      ? `<div class="tb-barra"><input type="search" id="tb-buscar" class="form-control" placeholder="Buscar producto, código SAR o ID Mercado Público…" value="${esc(busqTexto)}"></div>
      <div class="tb-tabla-w"><table class="bit-tabla"><thead><tr><th scope="col">Producto</th><th scope="col">Stock</th><th scope="col">Agregar a la transferencia</th></tr></thead><tbody>${vis.length ? vis.map(i => {
        const cu = i.d.status === 'CUARENTENA', infoR = infoReservaFicha(i.d);
        const usadoF = [...usadoM.entries()].filter(([k]) => k.startsWith(i.id + '|')).reduce((s, [, v]) => s + num(v), 0);
        const dispRest = Math.max(0, infoR.disponible - usadoF);
        const lt = lotesDe(i.d).filter(b => num(b.quantity) > 0).sort(window.fefoCompare || (() => 0)), uno = lt.length <= 1;
        const inputs = lt.map(b => {
          const cl = claveL(b), libLote = Math.max(0, num(b.quantity) - num(usadoM.get(`${i.id}|${cl}`)));
          const lib = Math.min(libLote, dispRest);
          return `<div class="tb-lote"><span>${uno ? '' : 'Lote ' + esc(b.batch || 'S/L') + (b.expirationDate ? ' · ' + esc(b.expirationDate) : '') + ' (' + num(lib) + ' disp.)'}</span><input type="number" class="tb-cant form-control" data-id="${esc(i.id)}" data-clave="${esc(cl)}" min="1" max="${num(lib)}" value="${lib > 0 ? num(lib) : 0}"${cu || lib <= 0 ? ' disabled' : ''} aria-label="Cantidad ${esc(i.d.name)}"><button type="button" class="btn btn-outline btn-sm tb-btn-add" data-tb-add-id="${esc(i.id)}" data-tb-add-clave="${esc(cl)}"${cu || lib <= 0 ? ' disabled' : ''}>Agregar</button></div>`;
        }).join('');
        const resAviso = infoR.reservado > 0 ? `<div class="tb-it__aviso">${infoR.disponible <= 0 ? `Bloqueado: ${num(infoR.reservado)} u. reservadas (${esc(infoR.folTxt)})` : `${num(infoR.reservado)} u. reservadas (${esc(infoR.folTxt)}) · movible: ${num(dispRest)} u.`}</div>` : '';
        return `<tr data-id="${esc(i.id)}"><td><b>${esc(i.d.name)}</b>${i.d.codigoSAR && i.d.codigoSAR !== '#N/A' ? ' <small class="act-hint">' + esc(i.d.codigoSAR) + '</small>' : ''}${cu ? ' <i class="mf-chip mf-warn">Cuarentena</i>' : ''}${resAviso /* guardian-ok: resAviso usa esc() y num() */}</td><td>${num(infoR.disponible)}${infoR.reservado > 0 ? `<div class="act-hint">${num(infoR.reservado)} res.</div>` : ''}</td><td class="tb-lotes-in">${inputs || '—' /* guardian-ok: inputs usa esc() y num() */}</td></tr>`;
      }).join('') : '<tr><td colspan="3">No hay productos con stock en esta bodega.</td></tr>'}</tbody></table></div>`
      : '<p class="act-hint">Si necesitas mover algo sin etiqueta, elige una bodega arriba para agregarlo de la lista.</p>';

    el.innerHTML = `<div class="tb-fila tb-fila--dest"><label>Bodega de destino<select id="tb-hasta" class="form-control">${op(hasta, 'Seleccione destino…') /* guardian-ok: op() usa esc() */}</select></label><button type="button" class="btn btn-outline btn-sm tb-btn-bultos" id="tb-bultos-btn" title="Abrir Bultos y etiquetas"><i class="ph-bold ph-tag"></i> Bultos y etiquetas</button></div>
      <div id="tb-recep-aviso" hidden></div>
      <div id="tb-lector"></div>
      ${listaHtml /* guardian-ok: listaHtml escapa todos los campos */}
      <details class="tb-manual"${desdeF ? ' open' : ''}><summary>Elegir de la lista (sin etiqueta)</summary><div class="tb-manual__c"><label>Filtrar bodega<select id="tb-desde" class="form-control">${op(desdeF, 'Todas / elegir bodega…') /* guardian-ok: op() usa esc() */}</select></label>${tablaManualHtml /* guardian-ok: tablaManualHtml escapa todos los campos */}</div></details>`;
    pintarAvisoRecepcionTraspaso();
    if (window.SAR_LectorCodigos) {
      lector = window.SAR_LectorCodigos.montar(document.getElementById('tb-lector'), {
        placeholder: 'Pistolea la etiqueta (BUL, interior o UNI) o el código del producto…',
        origenPorEtiqueta: true,
        bodega: () => filtroOrigen,
        productos: () => items.map(i => ({ id: i.id, nombre: i.d.name, codigoSAR: i.d.codigoSAR, codigoMP: i.d.codigoMP, codigo: i.d.code, bodega: i.d.location })),
        leidos: leidosMap,
        validarBulto: async (b) => {
          let fichas;
          try { fichas = await consultarFichasProducto(b); }
          catch (err) { return (err && err.message) || MSG_ERROR_RED_STOCK; }
          const res = resolverOrigenDesdeFichas(b, fichas, { destinoActual: destinoSel, yaUsado: usadoPorFichaClave() });
          if (res.estado === 'elegir') {
            const ele = await preguntarBodegaOrigen('Elige de qué bodega sale', `${b.nombre} · Lote ${b.lote || 'S/L'}${res.bodEtiqueta ? ' (la etiqueta decía ' + res.bodEtiqueta + ')' : ''}`, res.opciones);
            if (!ele) return false;
            if (destinoSel && normBod(ele.origen) === normBod(destinoSel)) return `Esta caja ya está en ${destinoSel}`;
            const av = res.bodEtiqueta && normBod(res.bodEtiqueta) !== normBod(ele.origen) ? `La etiqueta decía ${res.bodEtiqueta}; el stock está en ${ele.origen}` : '';
            return { ok: true, ficha: ele.ficha, origen: ele.origen, libre: ele.libre, aviso: av, avisoReserva: ele.avisoReserva || '' };
          }
          return res;
        },
        buscarProducto: async (codigo) => {
          const t = window.showToast || (() => {});
          let fichas;
          try { fichas = await consultarFichasPorCodigo(codigo); }
          catch (err) { t('Error de conexión', (err && err.message) || MSG_ERROR_RED_STOCK, 'warning'); return false; }
          const res = resolverOrigenProductoCodigo(codigo, fichas, { destinoActual: destinoSel });
          if (!res.ok) { t('No se puede agregar', res.mensaje, 'warning'); return false; }
          let elegido = res;
          if (res.estado === 'elegir') {
            const nom = (res.opciones[0] && res.opciones[0].ficha && res.opciones[0].ficha.d && res.opciones[0].ficha.d.name) || codigo;
            const ele = await preguntarBodegaOrigen('¿De qué bodega sale este producto?', `${nom} tiene stock en varias bodegas:`, res.opciones);
            if (!ele) return false;
            elegido = ele;
          }
          return { id: elegido.ficha.id, nombre: elegido.ficha.d.name, codigoSAR: elegido.ficha.d.codigoSAR, codigoMP: elegido.ficha.d.codigoMP, codigo: elegido.ficha.d.code, bodega: elegido.origen, _resuelto: { ok: true, ficha: elegido.ficha, origen: elegido.origen, libre: elegido.libre, aviso: '', avisoReserva: elegido.avisoReserva || '' } };
        },
        alLeer: async (r) => {
          const ok = await agregarLectura(r);
          focoLector = true; pintar(); return ok;
        }
      });
      if (focoLector && lector) { focoLector = false; lector.foco(); }
    }
  }
  /** Suma lo leído (etiqueta o código de producto) a `entradas` con su bodega real de stock, sin exceder disponible. */
  async function agregarLectura(r) {
    const t = window.showToast || (() => {});
    let res = r._resuelto || null;
    if (!res || !res.ficha) {
      let fichas;
      try { fichas = await consultarFichasProducto(r); }
      catch (err) { t('Error de conexión', (err && err.message) || MSG_ERROR_RED_STOCK, 'warning'); return false; }
      const calc = resolverOrigenDesdeFichas(r, fichas, { destinoActual: destinoSel, yaUsado: usadoPorFichaClave() });
      if (!calc.ok) { t('No se puede agregar', calc.mensaje, 'warning'); return false; }
      if (calc.estado === 'elegir') {
        const ele = await preguntarBodegaOrigen('Elige de qué bodega sale', `${r.nombre}${r.lote ? ' · Lote ' + r.lote : ''}`, calc.opciones);
        if (!ele) return false;
        if (destinoSel && normBod(ele.origen) === normBod(destinoSel)) { t('Ya está en destino', `Esta caja ya está en ${destinoSel}`, 'warning'); return false; }
        res = { ok: true, ficha: ele.ficha, origen: ele.origen, libre: ele.libre, aviso: '', avisoReserva: ele.avisoReserva || '' };
      } else {
        res = calc;
      }
    }
    const it = res.ficha, desde = res.origen;
    if (destinoSel && normBod(desde) === normBod(destinoSel)) { t('Ya está en destino', `Esta caja ya está en ${destinoSel}`, 'warning'); return false; }
    if (it.d.status === 'CUARENTENA') { t('En cuarentena', `${it.d.name} está en CUARENTENA: no se puede mover.`, 'warning'); return false; }
    const infoR = infoReservaFicha(it.d);
    const avisoReserva = res.avisoReserva || (infoR.reservado > 0 ? `${infoR.reservado} u. reservadas (${infoR.folTxt}) · máx. movible: ${infoR.disponible} u.` : '');
    const usado = usadoPorFichaClave();
    const lt = lotesDe(it.d).filter(b => num(b.quantity) > 0).sort(window.fefoCompare || (() => 0));
    const libreL = (b) => Math.max(0, num(b.quantity) - num(usado.get(`${it.id}|${claveL(b)}`)));
    const dispF = infoR.disponible;
    const usadoF = [...usado.entries()].filter(([k]) => k.startsWith(it.id + '|')).reduce((s, [, v]) => s + num(v), 0);
    let topeFicha = Math.max(0, dispF - usadoF);
    const delLote = r.lote ? lt.filter(b => loteN(b.batch) === loteN(r.lote)) : lt;
    if (r.lote && !delLote.length) { t('Sin stock de este lote', 'Sin stock de este lote en el sistema', 'warning'); return false; }
    let falta = r.qty; const partes = [];
    for (const b of delLote) {
      if (falta <= 0 || topeFicha <= 0) break;
      const q = Math.min(falta, libreL(b), topeFicha);
      if (q > 0) { partes.push({ clave: claveL(b), lote: loteN(b.batch), vence: b.expirationDate || '', qty: q, max: num(b.quantity) }); falta -= q; topeFicha -= q; }
    }
    const puesto = r.qty - falta;
    if (!puesto) { t('Sin stock suficiente', `${it.d.name}${r.lote ? ' lote ' + r.lote : ''}: ya agregaste todo lo disponible en ${desde}.`, 'warning'); return false; }
    if (falta > 0) t('Stock del sistema menor', `${it.d.name}: se agregaron ${puesto} de ${r.qty} u. en ${desde}${infoR.reservado > 0 ? ` (${infoR.reservado} u. reservadas)` : ''}.`, 'warning');
    const caja = r.caja ? { folio: r.caja.folio, qty: Math.min(r.caja.qty, puesto), entera: !!r.caja.entera, ubicacionActual: r.ubicacionActual || null } : null;
    partes.forEach((p, k) => {
      const cj = k === 0 ? caja : null;
      const ult = entradas[entradas.length - 1];
      if (!cj && ult && !ult.caja && ult.origenEntrada === 'lector' && ult.id === it.id && ult.clave === p.clave && normBod(ult.desde) === normBod(desde)) {
        ult.qty += p.qty;
        ult.intentoPrevio = null;
      } else {
        entradas.push({ uid: ++seqEntrada, id: it.id, desde, nombre: it.d.name, codigoSAR: sarDe(it.d), clave: p.clave, lote: p.lote, vence: p.vence, qty: p.qty, max: p.max, caja: cj, origenEntrada: 'lector', avisoOrigen: res.aviso || '', avisoReserva, d: it.d, intentoPrevio: null });
      }
    });
    return true;
  }
  function agregarManual(id, clave, qtyPedida) {
    const t = window.showToast || (() => {});
    const it = items.find(i => i.id === id);
    if (!it) return;
    const desde = limpiaB(it.d.location || filtroOrigen);
    if (destinoSel && normBod(desde) === normBod(destinoSel)) { t('Ya está en destino', `${it.d.name} ya está en ${destinoSel}.`, 'warning'); return; }
    if (it.d.status === 'CUARENTENA') { t('En cuarentena', `${it.d.name} está en CUARENTENA.`, 'warning'); return; }
    const infoR = infoReservaFicha(it.d);
    const b = lotesDe(it.d).find(x => claveL(x) === clave);
    const usado = usadoPorFichaClave();
    const libre = Math.min(b ? Math.max(0, num(b.quantity) - num(usado.get(`${id}|${clave}`))) : 0, Math.max(0, infoR.disponible - [...usado.entries()].filter(([k]) => k.startsWith(id + '|')).reduce((s, [, v]) => s + num(v), 0)));
    const q = Math.min(Math.max(1, Math.floor(num(qtyPedida))), libre);
    if (!(q > 0)) { t('Sin stock disponible', infoR.reservado > 0 ? `Bloqueado por reserva (${infoR.reservado} u. reservadas en ${infoR.folTxt}).` : 'No queda saldo disponible de ese lote para agregar.', 'warning'); return; }
    const avisoReserva = infoR.reservado > 0 ? `${infoR.reservado} u. reservadas (${infoR.folTxt}) · máx. movible: ${infoR.disponible} u.` : '';
    const prev = entradas.find(x => !x.caja && x.origenEntrada === 'manual' && x.id === id && x.clave === clave && normBod(x.desde) === normBod(desde));
    if (prev) { prev.qty += q; prev.intentoPrevio = null; prev.avisoReserva = avisoReserva; }
    else entradas.push({ uid: ++seqEntrada, id, desde, nombre: it.d.name, codigoSAR: sarDe(it.d), clave, lote: loteN(b && b.batch), vence: (b && b.expirationDate) || '', qty: q, max: num(b && b.quantity), caja: null, origenEntrada: 'manual', avisoOrigen: '', avisoReserva, d: it.d, intentoPrevio: null });
    focoLector = true; pintar();
  }
  async function ir() {
    const hasta = limpiaB(destinoSel || (document.getElementById('tb-hasta') || {}).value || '');
    const nota = (document.getElementById('tb-nota') ? document.getElementById('tb-nota').value : '').trim();
    const out = document.getElementById('tb-res'), t = window.showToast || (() => {});
    if (!hasta) { t('Transferencia', 'Elige la bodega de destino.', 'warning'); return; }
    const prep = armarLineasTransferencia(entradas, hasta, nota, '');
    const sel = prep.lineas;
    if (!sel.length) { t('Transferencia', prep.omitidas.length ? `Todos los ítems ya están en ${hasta}.` : 'Agrega al menos un producto o etiqueta.', 'warning'); return; }
    const gruposConf = agruparPorOrigen(entradas.filter(x => normBod(x.desde) !== normBod(hasta)), hasta);
    const lineasConf = [];
    gruposConf.forEach(g => {
      const tag = g.cajas && !g.manuales && !g.sinEtiqueta ? `${g.cajas} caja${g.cajas === 1 ? '' : 's'}` : `${g.items.length} ítem${g.items.length === 1 ? '' : 's'}`;
      lineasConf.push(`<b>Desde ${esc(g.origen)}</b> · ${tag} · <b>${num(g.totalUnidades)} u.</b>`);
      g.items.slice(0, 4).forEach(x => lineasConf.push(`· ${esc(x.nombre)} (${esc(x.caja ? x.caja.folio : 'Lote ' + x.lote)}) · ${num(x.qty)} u.`));
      if (g.items.length > 4) lineasConf.push(`· y ${g.items.length - 4} más…`);
    });
    if (prep.omitidas.length) lineasConf.push(`(${prep.omitidas.length} ítem(s) ya estaban en ${esc(hasta)} y no se moverán)`);
    const P = window.SAR_Progreso;
    const titConf = `Mover ${sel.length} producto${sel.length === 1 ? '' : 's'} a ${hasta}`;
    const sigue = P && P.confirmar ? await P.confirmar({ titulo: titConf, texto: `Un solo folio TRA con ${gruposConf.length} bodega${gruposConf.length === 1 ? '' : 's'} de origen.`, lineas: lineasConf, si: 'Mover', no: 'Cancelar' }) : window.confirm(`${titConf}?`);
    if (!sigue) return;
    if (window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) {   // sin internet: cada línea queda en cola con su propio `desde`
      sel.forEach(s => window.SAR_Cola.encolar({ tipo: 'traspaso', titulo: `Mover ${s.qty} · ${s.name}: ${s.desde} → ${hasta}`, datos: { id: s.id, desde: s.desde, hasta, lotes: s.lotes.map(l => ({ clave: l.clave, qty: l.qty })), nota, ...(s.cajas.length ? { cajas: s.cajas } : {}), en: Date.now() } }));
      entradas = entradas.filter(x => normBod(x.desde) === normBod(hasta));
      destinoSel = ''; busqTexto = ''; cacheBodegas.clear(); cacheProducto.clear(); pintar();
      const o3 = document.getElementById('tb-res'); if (o3) o3.innerHTML = `<div class="tb-res"><p class="tb-ok"><b>Sin conexión: ${sel.length} movimiento(s) guardado(s) en este teléfono.</b> Se aplicarán solos al volver internet (verás el aviso abajo a la derecha).</p></div>`;
      t('Guardado sin conexión', `${sel.length} movimiento(s) quedan por sincronizar.`, 'warning'); return;
    }
    const btn = document.getElementById('tb-ir'); if (btn) btn.disabled = true;
    const ok = [], mal2 = [];
    const prog = P && P.iniciar ? P.iniciar('Moviendo productos…', []) : null;
    const todasReusan = sel.every(s => s.reusado && s.marca && s.marca.folio);
    const folioOp = todasReusan ? sel[0].marca.folio : (window.SAR_Folio ? await window.SAR_Folio.siguiente('TRA') : '');   /* un solo TRA; si es reintento sin cambios reusa el folio */
    const { lineas: lineasM } = armarLineasTransferencia(entradas, hasta, nota, folioOp);
    const rs = await moverVarios(lineasM, { alPaso: (k, N) => { if (prog) prog.paso(`Moviendo ${k} de ${N}…`); } });
    rs.forEach((r, n) => {
      const s = lineasM[n];
      if (r.ok || (r.error && r.error.ya)) {
        entradas = entradas.filter(x => !(x.id === s.id && normBod(x.desde) === normBod(s.desde)));
        ok.push({ ...s, destinoId: r.destinoId || '', cajas: s.cj, folio: r.folio || (s.marca && s.marca.folio) || folioOp });
      } else {
        // Punto 3: guarda folio + idMov + huella en las entradas fallidas para reusarlos SOLO si se reintenta sin cambios
        const folInt = (s.marca && s.marca.folio) || folioOp;
        const idMovInt = (s.marca && s.marca.idMov) || '';
        entradas.forEach(x => {
          if (x.id === s.id && normBod(x.desde) === normBod(s.desde)) {
            x.intentoPrevio = { folio: folInt, idMov: idMovInt, huella: s.huella };
          }
        });
        mal2.push({ ...s, err: (r.error && r.error.message) || String(r.error) });
      }
    });
    const folsOk = [...new Set(ok.map(s => s.folio).filter(Boolean))].join(', ') || folioOp;
    const resHtml = `<div class="tb-res">${ok.length ? `<p class="tb-ok"><b>${ok.length} movido(s)${folsOk ? ' · ' + esc(folsOk) : ''}:</b> ${ok.map(s => `${esc(s.name)} (${num(s.qty)} · ${esc(s.desde)} → ${esc(hasta)})`).join(', ')}.</p>` : ''}${mal2.length ? `<p class="tb-mal"><b>No se movieron ${mal2.length}:</b> ${mal2.map(s => `${esc(s.name)} — ${esc(s.err)}`).join('; ')}.</p>` : ''}</div>`;
    if (prog) { if (mal2.length && !ok.length) prog.error('No se pudo mover'); else prog.listo(`${ok.length} producto(s) movido(s) a ${hasta}`, { aviso: false }); }
    if (btn) btn.disabled = false;
    cacheBodegas.clear(); cacheProducto.clear();
    if (!mal2.length && !entradas.length) { destinoSel = ''; busqTexto = ''; filtroOrigen = ''; items = []; }
    else if (filtroOrigen) await cargarItems(filtroOrigen, true).catch(() => { items = []; });
    focoLector = true; pintar();
    const o2 = document.getElementById('tb-res'); if (o2) o2.innerHTML = resHtml;
    if (mal2.length) t('Transferencia', `${mal2.length} producto(s) no se pudieron mover; revisa el detalle.`, 'warning');
    etiquetarTransferencia(ok, ok.length === 1 ? ok[0].desde : [...new Set(ok.map(x => x.desde))].join(' / '), hasta);
  }
  /** Bloque 4 LPN + v21.383: pasa el origen real de cada línea a prepararLineasBultosTraspaso y SAR_Bultos. */
  async function etiquetarTransferencia(ok, desde, hasta) {
    const B = window.SAR_Bultos; if (!B || !B.etiquetar || !ok.length) return;
    try {
      const existentes = B.listar ? await B.listar(0).catch(() => []) : [];
      const lineas = prepararLineasBultosTraspaso(ok, desde, hasta, existentes);
      if (!lineas.length) return;
      const doc = (ok[0] && ok[0].folio) || 'Transferencia';
      const origs = [...new Set(ok.map(s => String(s.desde || desde || '').trim()).filter(Boolean))];
      const origTxt = origs.join(', ') || desde || 'Origen';
      const P = window.SAR_Progreso;
      const si = P && P.confirmar
        ? await P.confirmar({
            titulo: 'Etiquetar bultos del traspaso',
            texto: `${lineas.length} línea${lineas.length === 1 ? '' : 's'} de <b>${esc(origTxt)} → ${esc(hasta)}</b> se movieron sin etiqueta LPN (BUL).`,
            lineas: lineas.slice(0, 6).map(l => `${esc(l.nombre)} · lote ${esc(l.lote)} · <b>${num(l.total)} u.</b>${l.entrega && l.entrega.origen ? ' · desde ' + esc(l.entrega.origen) : ''}`).concat(['Se abrirá «Bultos y etiquetas» prellenado (el stock no cambia).']),
            si: 'Abrir Bultos y etiquetas',
            no: 'Ahora no'
          })
        : true;
      if (si) await B.etiquetar({ lineas, encima: true, entrega: { tipo: 'transferencia', doc, origen: origTxt, destino: hasta } });
    } catch (e) { console.warn('[Traspaso] etiquetas LPN', e); }
  }
  function limpiar() { items = []; entradas = []; filtroOrigen = ''; destinoSel = ''; busqTexto = ''; cacheBodegas.clear(); cacheProducto.clear(); const el = root(); if (el) el.innerHTML = ''; }
  async function abrir() {
    const el = root(); if (!el) return; limpiar();
    try { await cargarBodegas(); focoLector = true; pintar(); } catch (e) { el.innerHTML = '<p class="cierre-error">No se pudieron leer las bodegas. Revisa tu conexión.</p>'; }
  }
  function iniciar() {
    const el = root(); if (!el || el.dataset.ok) return; el.dataset.ok = '1';
    el.addEventListener('change', async (e) => {
      if (e.target.id === 'tb-desde') {
        filtroOrigen = e.target.value;   // cambiar filtro NO borra lo ya leído
        await cargarItems(filtroOrigen).catch((er) => { items = []; if (window.showToast) window.showToast('No pude leer el stock', 'La bodega puede tener productos aunque la lista salga vacía: ' + ((er && er.message) || er) + '.', 'error'); });
        pintar();
      } else if (e.target.id === 'tb-hasta') {
        destinoSel = e.target.value;
        focoLector = true;
        pintar();
      }
    });
    el.addEventListener('input', (e) => { if (e.target.id === 'tb-buscar') { busqTexto = e.target.value; pintar(); const b = document.getElementById('tb-buscar'); if (b) { b.focus(); b.setSelectionRange(busqTexto.length, busqTexto.length); } } });
    el.addEventListener('click', (e) => {
      if (e.target.closest('#tb-bultos-btn')) { if (window.SAR_Bultos && window.SAR_Bultos.etiquetar) window.SAR_Bultos.etiquetar({}); return; }
      const qx = e.target.closest('[data-tb-quitar]'); if (qx) { entradas.splice(Number(qx.dataset.tbQuitar), 1); focoLector = true; pintar(); return; }
      const addB = e.target.closest('[data-tb-add-id]');
      if (addB) {
        const id = addB.dataset.tbAddId, cl = addB.dataset.tbAddClave;
        const inp = addB.parentElement && addB.parentElement.querySelector('.tb-cant');
        agregarManual(id, cl, inp ? inp.value : 1);
        return;
      }
      if (e.target.closest('#tb-ir')) ir();
    });
    /* v21.290: también abre al llegar por la dirección (recargar con #view-transferencias, enlaces, Accesos), no solo con el menú */
    const enVista = () => window.location.hash === '#view-transferencias', vacia = () => { const r0 = root(); return !r0 || !r0.innerHTML.trim(); };
    window.addEventListener('hashchange', () => { if (!enVista()) limpiar(); else if (vacia()) setTimeout(abrir, 50); });
    if (enVista()) { const esperar = () => { if (window.firebaseFirestore && window.firebaseDb) abrir(); else setTimeout(esperar, 300); }; setTimeout(esperar, 300); }
    document.querySelectorAll('.menu-item[data-target="view-transferencias"]').forEach(m => m.addEventListener('click', () => setTimeout(abrir, 50)));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  if (typeof module !== 'undefined' && module.exports) module.exports = { moverUno, moverVarios, salidaVarios, sacarFEFO, sacarLotes, juntarLotes, armarMetaDestino, buscarDestino, destinoEnLista, fichasConStock, validarBodegaBultoTraspaso, prepararLineasBultosTraspaso, sugerirRecepcionDestino, infoReservaFicha, resolverOrigenDesdeFichas, resolverOrigenProductoCodigo, agruparPorOrigen, construirIdMovTraspaso, huellaLineaTransferencia, armarLineasTransferencia, consultarFichasProducto, consultarFichasPorCodigo, limpiarCaches: () => { cacheBodegas.clear(); cacheProducto.clear(); } };
  window.SAR_Traspaso = { moverUno, moverVarios, salidaVarios, acreditarDestinoYaDescontado, salidaUno, abrir, sacarFEFO, sacarLotes, juntarLotes, armarMetaDestino, buscarDestino, destinoEnLista, fichasConStock, validarBodegaBultoTraspaso, prepararLineasBultosTraspaso, sugerirRecepcionDestino, infoReservaFicha, resolverOrigenDesdeFichas, resolverOrigenProductoCodigo, agruparPorOrigen, construirIdMovTraspaso, huellaLineaTransferencia, armarLineasTransferencia, consultarFichasProducto, consultarFichasPorCodigo, limpiarCaches: () => { cacheBodegas.clear(); cacheProducto.clear(); } };
})(typeof window !== 'undefined' ? window : {}, typeof document !== 'undefined' ? document : {});
