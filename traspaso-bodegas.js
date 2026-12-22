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

  /** Puro (Bloque 4): prepara líneas prellenadas para SAR_Bultos (preserva codigoSAR, proveedor y OC reales del lote; omite líneas que ya viajaron con BUL-...). */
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
      const d = s.d || {};
      const lotesFich = lotesDe(d);
      (s.lotes || []).filter(l => num(l.qty) > 0).forEach(l => {
        const [loteRaw, venceRaw] = String(l.clave || '').split('|');
        const lote = loteN(loteRaw), vence = venceRaw || '';
        const insIds = [s.destinoId, s.id].filter(Boolean);
        if (tieneBultoActivo(insIds, s.name, lote)) return;
        const bDoc = lotesFich.find(x => loteN(x.batch) === lote && (!vence || String(x.expirationDate || '') === vence))
          || lotesFich.find(x => loteN(x.batch) === lote) || {};
        const k = (s.destinoId || s.id || norm(s.name)) + '|' + lote;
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
          entrega: { tipo: 'transferencia', doc: s.folio || 'Transferencia', origen: desde, destino: hasta },
          _antes: { lote, vence }
        });
      });
    });
    return [...mapa.values()];
  }

  let bodegas = [], items = [], origenSel = '', destinoSel = '', busqTexto = '';
  /* v21.289: lecturas con pistola o cámara (SAR_LectorCodigos): {id, clave, qty, nombre, lote, caja:{folio, qty, ubicacionActual}|null}. */
  let lecturas = [], lector = null, focoLector = false;
  const porClave = (id) => { const m = new Map(); lecturas.filter(x => x.id === id).forEach(x => m.set(x.clave, (m.get(x.clave) || 0) + x.qty)); return m; };
  const cajasDe = (id) => { const m = new Map(); lecturas.filter(x => x.id === id && x.caja).forEach(x => m.set(x.caja.folio, (m.get(x.caja.folio) || 0) + x.caja.qty)); return [...m].map(([folio, qty]) => ({ folio, qty })); };
  const leidosMap = () => { const m = new Map(); lecturas.forEach(x => { if (x.caja) m.set(x.caja.folio, (m.get(x.caja.folio) || 0) + x.caja.qty); }); return m; };
  const root = () => document.getElementById('tb-root');
  async function cargarBodegas() {
    const F = fs(); const s = await F.getDocs(F.collection(db(), 'Bodegas')); const r = [], allB = [];
    s.forEach(x => { const b = x.data(); allB.push({ id: x.id, ...b }); if (b.name && b.isActive !== false && b.archivada !== true) r.push(b.name); });
    if (window.SAR_BodegaRecepcion && allB.length) window.SAR_BodegaRecepcion.actualizarCatalogo(allB);
    bodegas = r.sort((a, z) => a.localeCompare(z, 'es'));
  }
  async function cargarItems(desde) {
    if (!desde) { items = []; return; }
    items = (await fichasConStock(desde));
    items.sort((a, b) => String(a.d.name).localeCompare(String(b.d.name), 'es'));
  }
  /** Productos con stock de una bodega. El nombre de la bodega puede tener espacios de más («Bodega Transitoria »): se consulta tal cual y
      recortado, sin repetir fichas. → [{id, d}] */
  async function fichasConStock(desde) {
    const F = fs(), vistas = new Map();
    for (const loc of new Set([String(desde), limpiaB(desde)])) (await F.getDocs(F.query(F.collection(db(), 'Insumos'), F.where('location', '==', loc)))).forEach(x => { if (!vistas.has(x.id)) vistas.set(x.id, x.data()); });
    const out = []; vistas.forEach((d, id) => { if (!d.fusionadoEn && d.estado !== 'FUSIONADO' && num(d.quantity) > 0) out.push({ id, d }); });
    return out;
  }
  /* 4.384: devuelve la bodega de recepción sugerida para el destino del traspaso (nunca si ya es el origen o si el destino ya es recepción). Pura. */
  function sugerirRecepcionDestino(origen, destino, br) {
    const BR = br || window.SAR_BodegaRecepcion;
    if (!BR || !destino || normBod(origen) === normBod(destino)) return null;
    if (BR.avisoDe && BR.avisoDe(destino)) return null;
    const rec = BR.recepcionDe ? BR.recepcionDe(destino) : null;
    if (!rec || !rec.name || normBod(rec.name) === normBod(origen)) return null;
    return rec;
  }
  function pintarAvisoRecepcionTraspaso() {
    const box = document.getElementById('tb-recep-aviso');
    const BR = window.SAR_BodegaRecepcion;
    if (!box || !BR) return;
    const desde = origenSel, hasta = destinoSel;
    const partes = [];
    if (desde) {
      const hO = BR.bannerHtml(desde, { contexto: 'Origen del traspaso', compacto: true, conAccionConsolidar: true });
      if (hO) partes.push(hO);
    }
    if (hasta && normBod(hasta) !== normBod(desde)) {
      const hD = BR.bannerHtml(hasta, { contexto: 'Destino del traspaso', compacto: true, conAccionConsolidar: false });
      if (hD) {
        partes.push(hD);
      } else {
        const recSug = sugerirRecepcionDestino(desde, hasta, BR);
        if (recSug) {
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
        if (b) BR.abrirModalConsolidar(b, { onDone: async () => { await cargarBodegas(); await cargarItems(origenSel); pintar(); } });
      });
    });
    box.querySelectorAll('.brt-btn-usar-recep').forEach((btn) => {
      btn.addEventListener('click', () => {
        const destRec = btn.dataset.brtDest || '';
        if (!destRec) return;
        if (!bodegas.includes(destRec)) bodegas.push(destRec);
        destinoSel = destRec;
        const selH = document.getElementById('tb-hasta');
        if (selH) {
          if (![...selH.options].some(o => o.value === destRec)) {
            const opN = document.createElement('option'); opN.value = destRec; opN.textContent = destRec; selH.appendChild(opN);
          }
          selH.value = destRec;
        }
        pintarAvisoRecepcionTraspaso();
      });
    });
  }
  function pintar() {
    const el = root(); if (!el) return;
    const desdeEl = document.getElementById('tb-desde'), hastaEl = document.getElementById('tb-hasta'), busqEl = document.getElementById('tb-buscar');
    if (desdeEl && !origenSel) origenSel = desdeEl.value || '';
    if (hastaEl && !destinoSel) destinoSel = hastaEl.value || '';
    if (busqEl) busqTexto = busqEl.value || '';
    const desde = origenSel, hasta = destinoSel;
    const op = (sel) => `<option value="">Seleccione…</option>` + bodegas.map(b => `<option value="${esc(b)}"${b === sel ? ' selected' : ''}>${esc(b)}</option>`).join('');
    const filtro = norm(busqTexto);
    const vis = items.filter(i => !filtro || norm(i.d.name).includes(filtro) || String(i.d.codigoMP || '').includes(filtro) || String(i.d.codigoSAR || '').includes(filtro));
    const chipsHtml = lecturas.length
      ? `<div class="lc-leidos" aria-label="Lo pistoleado">${lecturas.map((x, k) => { const ubT = x.caja && x.caja.ubicacionActual ? (x.caja.ubicacionActual.codigo || x.caja.ubicacionActual.ruta || '') : ''; return `<span class="lc-chip">${esc(x.caja ? x.caja.folio : 'Lote ' + (x.lote || 'S/L'))}${ubT ? ' (' + esc(ubT) + ')' : ''} · <b>${num(x.qty)} u.</b> ${esc(String(x.nombre).slice(0, 28))}<button type="button" data-tb-quitar="${num(k)}" aria-label="Quitar esta lectura">×</button></span>`; }).join('')}</div>`
      : '';
    const tablaHtml = desde
      ? `<div class="tb-barra"><input type="search" id="tb-buscar" class="form-control" placeholder="Buscar producto, código SAR o ID Mercado Público…" value="${esc(busqTexto)}"><button type="button" class="btn btn-outline btn-sm" id="tb-todo">Marcar todo lo visible</button></div>
      <div class="tb-tabla-w"><table class="bit-tabla"><thead><tr><th scope="col"></th><th scope="col">Producto</th><th scope="col">Stock</th><th scope="col">Cantidad a mover</th></tr></thead><tbody>${vis.length ? vis.map(i => { const cu = i.d.status === 'CUARENTENA', lt = lotesDe(i.d).filter(b => num(b.quantity) > 0).sort(window.fefoCompare || (() => 0)), uno = lt.length <= 1; const inputs = lt.map(b => `<label class="tb-lote"><span>${uno ? '' : 'Lote ' + esc(b.batch || 'S/L') + (b.expirationDate ? ' · ' + esc(b.expirationDate) : '') + ' (' + num(b.quantity) + ')'}</span><input type="number" class="tb-cant form-control" data-clave="${esc(claveL(b))}" min="0" max="${num(b.quantity)}" value="${porClave(i.id).size ? num(porClave(i.id).get(claveL(b)) || 0) : (uno ? num(b.quantity) : 0)}"${cu ? ' disabled' : ''} aria-label="Cantidad ${esc(i.d.name)}"></label>`).join(''); return `<tr data-id="${esc(i.id)}"${porClave(i.id).size ? ' class="tb-leido"' : ''}><td><input type="checkbox" class="tb-chk" aria-label="Mover ${esc(i.d.name)}"${cu ? ' disabled' : ''}${porClave(i.id).size && !cu ? ' checked' : ''}></td><td><b>${esc(i.d.name)}</b>${i.d.codigoSAR && i.d.codigoSAR !== '#N/A' ? ' <small class="act-hint">' + esc(i.d.codigoSAR) + '</small>' : ''}${cu ? ' <i class="mf-chip mf-warn">Cuarentena</i>' : ''}${uno ? '' : '<br><small class="act-hint">Tiene ' + Number(lt.length) + ' lotes: indica cuánto mover de cada uno.</small>'}</td><td>${num(i.d.quantity)}</td><td class="tb-lotes-in">${inputs || '—' /* guardian-ok: inputs se arma con esc() y num() */}</td></tr>`; }).join('') : '<tr><td colspan="4">No hay productos con stock en esta bodega.</td></tr>'}</tbody></table></div>
      <label class="tb-nota">Nota (opcional)<input type="text" id="tb-nota" class="form-control" maxlength="120" placeholder="Ej: reposición de la bodega de turno"></label>
      <div class="tb-acc"><span id="tb-resumen" class="act-hint"></span><button type="button" class="btn btn-primary" id="tb-ir">Mover seleccionados</button></div><div id="tb-res"></div>`
      : '<p class="act-hint">Elige la bodega de origen o pistolea una etiqueta BUL-... para detectarla y cargar el producto automáticamente.</p>';
    el.innerHTML = `<div class="tb-fila"><label>Bodega de origen<select id="tb-desde" class="form-control">${op(desde) /* guardian-ok: op() usa esc() */}</select></label><span class="tb-flecha" aria-hidden="true"><i class="ph-bold ph-arrow-right"></i></span><label>Bodega de destino<select id="tb-hasta" class="form-control">${op(hasta) /* guardian-ok: op() usa esc() */}</select></label><button type="button" class="btn btn-outline btn-sm" id="tb-bultos-btn" title="Abrir Bultos y etiquetas"><i class="ph-bold ph-tag"></i> Bultos y etiquetas</button></div>
      <div id="tb-recep-aviso" hidden></div>
      <div id="tb-lector"></div>${chipsHtml /* guardian-ok: chipsHtml usa esc() y num() */}${tablaHtml /* guardian-ok: tablaHtml usa esc() y num() */}`;
    pintarAvisoRecepcionTraspaso();
    const resumen = () => { const n = el.querySelectorAll('.tb-chk:checked').length; const r = document.getElementById('tb-resumen'); if (r) r.textContent = n ? `${n} producto(s) seleccionado(s)` : 'Ningún producto seleccionado'; };
    if (window.SAR_LectorCodigos) {
      lector = window.SAR_LectorCodigos.montar(document.getElementById('tb-lector'), {
        placeholder: desde ? 'Pistolea la caja (BUL), unidad (UNI) o código del producto para agregarlo…' : 'Pistolea una etiqueta BUL-... para detectar su bodega actual y cargar el producto…',
        bodega: () => origenSel,
        strictBodega: true,
        productos: () => items.map(i => ({ id: i.id, nombre: i.d.name, codigoSAR: i.d.codigoSAR, codigoMP: i.d.codigoMP, codigo: i.d.code })),
        leidos: leidosMap,
        alCorregir: async () => { await cargarItems(origenSel).catch(() => {}); },
        alLeer: async (r) => {
          const t = window.showToast || (() => {});
          if (!origenSel) {
            const val = validarBodegaBultoTraspaso({ folio: r.caja && r.caja.folio, bodegaActual: r.bodegaActual, ubicacionActual: r.ubicacionActual }, '');
            if (!val.ok) { t('Origen requerido', 'Selecciona la bodega de origen o pistolea una etiqueta BUL-...', 'warning'); return false; }
            const bodMatch = bodegas.find(b => normBod(b) === normBod(val.bodega)) || val.bodega;
            if (!bodegas.includes(bodMatch)) bodegas.push(bodMatch);
            origenSel = bodMatch;
            await cargarItems(origenSel).catch(() => { items = []; });
            t('Origen detectado', `Bodega actual: ${origenSel}${val.ubicacion ? ' · Ubicación: ' + val.ubicacion : ''}.`, 'info');
          } else if (r.bodegaActual) {
            const val = validarBodegaBultoTraspaso({ folio: r.caja && r.caja.folio, bodegaActual: r.bodegaActual, ubicacionActual: r.ubicacionActual }, origenSel);
            if (!val.ok) { t('Bulto en otra bodega', val.mensaje, 'warning'); return false; }
          }
          const ok = agregarLectura(r);
          focoLector = true; pintar(); return ok;
        }
      });
      if (focoLector && lector) { focoLector = false; lector.foco(); }
    }
    resumen(); el.addEventListener('change', (e) => { if (e.target.classList && e.target.classList.contains('tb-chk')) resumen(); }, { once: false });
  }
  /** Suma lo leído a la lista: el lote de la etiqueta (o FEFO si fue el código del producto), sin pasar del stock del lote. */
  function agregarLectura(r) {
    const t = window.showToast || (() => {});
    const sarR = (r.codigoSAR && r.codigoSAR !== '#N/A') ? String(r.codigoSAR).trim().toUpperCase() : '';
    const it = items.find(i => i.id === r.insumoId)
      || (sarR && items.find(i => String(i.d.codigoSAR || '').trim().toUpperCase() === sarR))
      || items.find(i => norm(i.d.name) === norm(r.nombre));
    if (!it) { t('Sin stock en el sistema', `${r.nombre} no tiene stock registrado en esta bodega.`, 'warning'); return false; }
    if (it.d.status === 'CUARENTENA') { t('En cuarentena', `${it.d.name} está en CUARENTENA: no se puede mover.`, 'warning'); return false; }
    const ya = porClave(it.id), lt = lotesDe(it.d).filter(b => num(b.quantity) > 0).sort(window.fefoCompare || (() => 0));
    const libre = (b) => num(b.quantity) - num(ya.get(claveL(b)) || 0);
    let falta = r.qty; const partes = [];
    const delLote = r.lote ? lt.filter(b => String(b.batch || 'S/L').toUpperCase() === String(r.lote).toUpperCase()) : lt;
    if (r.lote && !delLote.length) { t('Lote no registrado aquí', `${it.d.name}: el lote ${r.lote} de la etiqueta no está en el stock de esta bodega. Revisa la etiqueta o el stock.`, 'warning'); return false; }
    for (const b of delLote) { if (falta <= 0) break; const q = Math.min(falta, libre(b)); if (q > 0) { partes.push({ clave: claveL(b), qty: q }); falta -= q; } }
    const puesto = r.qty - falta;
    if (!puesto) { t('Sin stock suficiente', `${it.d.name}${r.lote ? ' lote ' + r.lote : ''}: ya agregaste todo lo que el sistema tiene en esta bodega.`, 'warning'); return false; }
    if (falta > 0) t('Stock del sistema menor', `${it.d.name}: se agregaron ${puesto} de ${r.qty} u. (el sistema no tiene más${r.lote ? ' de ese lote' : ''} aquí). Revisa el stock.`, 'warning');
    const caja = r.caja ? { folio: r.caja.folio, qty: Math.min(r.caja.qty, puesto), ubicacionActual: r.ubicacionActual || null } : null;
    partes.forEach((p, k) => {
      const cj = k === 0 ? caja : null, ult = lecturas[lecturas.length - 1];
      /* unidades sin etiqueta del mismo lote, una tras otra (p. ej. la misma UNI leída varias veces): una sola ficha que va sumando */
      if (!cj && ult && !ult.caja && ult.id === it.id && ult.clave === p.clave) ult.qty += p.qty;
      else lecturas.push({ id: it.id, clave: p.clave, qty: p.qty, nombre: it.d.name, lote: p.clave.split('|')[0], caja: cj });
    });
    return true;
  }
  async function ir() {
    const el = root(), desde = origenSel || (document.getElementById('tb-desde') || {}).value || '', hasta = destinoSel || (document.getElementById('tb-hasta') || {}).value || '', nota = (document.getElementById('tb-nota') ? document.getElementById('tb-nota').value : '').trim();
    const sel = [...el.querySelectorAll('tr[data-id]')].filter(tr => tr.querySelector('.tb-chk') && tr.querySelector('.tb-chk').checked).map(tr => { const it = items.find(i => i.id === tr.dataset.id); const lotes = [...tr.querySelectorAll('.tb-cant')].map(c => ({ clave: c.dataset.clave, qty: Math.floor(num(c.value)), max: num(c.max) })); return { id: tr.dataset.id, name: it.d.name, lotes, qty: lotes.reduce((s, l) => s + l.qty, 0) }; });
    const out = document.getElementById('tb-res'), t = window.showToast || (() => {});
    if (!desde || !hasta) { t('Transferencia', 'Elige la bodega de origen y la de destino.', 'warning'); return; }
    if (desde === hasta) { t('Transferencia', 'El destino debe ser distinto del origen.', 'warning'); return; }
    if (!sel.length) { t('Transferencia', 'Marca al menos un producto.', 'warning'); return; }
    const mal = sel.find(s => s.qty < 1 || s.lotes.some(l => l.qty < 0 || l.qty > l.max)); if (mal) { t('Cantidad', `«${mal.name}»: indica cuánto mover (en productos con varios lotes, de qué lote).`, 'warning'); return; }
    const bajo = sel.find(s => cajasDe(s.id).reduce((t2, c) => t2 + c.qty, 0) > s.qty);
    if (bajo) { t('Cantidad menor a lo pistoleado', `«${bajo.name}»: la cantidad quedó bajo lo que pistoleaste de sus cajas. Quita la lectura que sobra (×) o corrige la cantidad.`, 'warning'); return; }
    const P = window.SAR_Progreso;
    const sigue = P && P.confirmar ? await P.confirmar({ titulo: `¿Mover ${sel.length} producto${sel.length === 1 ? '' : 's'}?`, texto: `De <b>${esc(desde)}</b> a <b>${esc(hasta)}</b>.`, lineas: sel.slice(0, 8).map(s => `${esc(s.name)} · <b>${s.qty}</b> u.`).concat(sel.length > 8 ? [`y ${sel.length - 8} más…`] : []), si: 'Mover', no: 'Cancelar' }) : window.confirm(`¿Mover ${sel.length} producto(s) de «${desde}» a «${hasta}»?`);
    if (!sigue) return;
    if (window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) {   // sin internet: queda en el teléfono y se aplica al volver la conexión
      sel.forEach(s => window.SAR_Cola.encolar({ tipo: 'traspaso', titulo: `Mover ${s.qty} · ${s.name}: ${desde} → ${hasta}`, datos: { id: s.id, desde, hasta, lotes: s.lotes.map(l => ({ clave: l.clave, qty: l.qty })), nota, ...(cajasDe(s.id).length ? { cajas: cajasDe(s.id) } : {}), en: Date.now() } }));
      origenSel = ''; destinoSel = ''; busqTexto = ''; items = []; lecturas = []; pintar();
      const o3 = document.getElementById('tb-res'); if (o3) o3.innerHTML = `<div class="tb-res"><p class="tb-ok"><b>Sin conexión: ${sel.length} movimiento(s) guardado(s) en este teléfono.</b> Se aplicarán solos al volver internet (verás el aviso abajo a la derecha).</p></div>`;
      t('Guardado sin conexión', `${sel.length} movimiento(s) quedan por sincronizar.`, 'warning'); return;
    }
    const btn = document.getElementById('tb-ir'); btn.disabled = true; const ok = [], mal2 = [];
    const prog = P && P.iniciar ? P.iniciar('Moviendo productos…', []) : null;
    const folioOp = sel.length > 1 && window.SAR_Folio ? await window.SAR_Folio.siguiente('TRA') : '';   /* un solo TRA para toda la operación */
    /* 4.359: todas las líneas en lote (destinos, cajas y asignaciones resueltos en paralelo; una transacción cada ~20 líneas) */
    const lineasM = sel.map(s => { const cj = cajasDe(s.id); return { id: s.id, desde, hasta, sel: s.lotes.map(l => ({ clave: l.clave, qty: l.qty })), nota, cj, marca: folioOp || cj.length ? { ...(folioOp ? { folio: folioOp } : {}), ...(cj.length ? { cajas: cj, destinoCaja: hasta, directo: true } : {}) } : undefined }; });
    const rs = await moverVarios(lineasM, { alPaso: (k, N) => { if (prog) prog.paso(`Moviendo ${k} de ${N}…`); } });
    rs.forEach((r, n) => { const s = sel[n]; if (r.ok) { lecturas = lecturas.filter(x => x.id !== s.id); ok.push({ ...s, destinoId: r.destinoId || '', d: (items.find(i => i.id === s.id) || {}).d || {}, cajas: lineasM[n].cj, folio: r.folio || folioOp }); } else mal2.push({ ...s, err: (r.error && r.error.message) || String(r.error) }); });
    out.innerHTML = `<div class="tb-res">${ok.length ? `<p class="tb-ok"><b>${ok.length} movido(s):</b> ${ok.map(s => `${esc(s.name)} (${s.qty})`).join(', ')}.</p>` : ''}${mal2.length ? `<p class="tb-mal"><b>No se movieron ${mal2.length}:</b> ${mal2.map(s => `${esc(s.name)} — ${esc(s.err)}`).join('; ')}.</p>` : ''}</div>`;
    if (prog) { if (mal2.length && !ok.length) prog.error('No se pudo mover'); else prog.listo(`${ok.length} producto(s) movido(s) a ${hasta}`, { aviso: false }); }
    btn.disabled = false;
    if (!mal2.length) { origenSel = ''; destinoSel = ''; busqTexto = ''; items = []; }   // todo movido: la pantalla queda en blanco, lista para otra transferencia
    else await cargarItems(desde);
    pintar(); const o2 = document.getElementById('tb-res'); if (o2) o2.innerHTML = out.innerHTML;
    if (mal2.length) t('Transferencia', `${mal2.length} producto(s) no se pudieron mover; revisa el detalle.`, 'warning');
    etiquetarTransferencia(ok, desde, hasta);
  }
  /** Bloque 4 LPN: unifica el post-traspaso directo con SAR_Bultos (sin modal separado de etiquetas-entrega), solo para líneas sin BUL-... vigente. */
  async function etiquetarTransferencia(ok, desde, hasta) {
    const B = window.SAR_Bultos; if (!B || !B.etiquetar || !ok.length) return;
    try {
      const existentes = B.listar ? await B.listar(0).catch(() => []) : [];
      const lineas = prepararLineasBultosTraspaso(ok, desde, hasta, existentes);
      if (!lineas.length) return;
      const doc = (ok[0] && ok[0].folio) || 'Transferencia';
      const P = window.SAR_Progreso;
      const si = P && P.confirmar
        ? await P.confirmar({
            titulo: 'Etiquetar bultos del traspaso',
            texto: `${lineas.length} línea${lineas.length === 1 ? '' : 's'} de <b>${esc(desde)} → ${esc(hasta)}</b> se movieron sin etiqueta LPN (BUL).`,
            lineas: lineas.slice(0, 6).map(l => `${esc(l.nombre)} · lote ${esc(l.lote)} · <b>${num(l.total)} u.</b>${l.proveedor ? ' · ' + esc(l.proveedor) : ''}`).concat(['Se abrirá «Bultos y etiquetas» prellenado (el stock no cambia).']),
            si: 'Abrir Bultos y etiquetas',
            no: 'Ahora no'
          })
        : true;
      if (si) await B.etiquetar({ lineas, encima: true, entrega: { tipo: 'transferencia', doc, origen: desde, destino: hasta } });
    } catch (e) { console.warn('[Traspaso] etiquetas LPN', e); }
  }
  function limpiar() { items = []; lecturas = []; origenSel = ''; destinoSel = ''; busqTexto = ''; const el = root(); if (el) el.innerHTML = ''; }
  async function abrir() {
    const el = root(); if (!el) return; limpiar();
    try { await cargarBodegas(); pintar(); } catch (e) { el.innerHTML = '<p class="cierre-error">No se pudieron leer las bodegas. Revisa tu conexión.</p>'; }
  }
  function iniciar() {
    const el = root(); if (!el || el.dataset.ok) return; el.dataset.ok = '1';
    el.addEventListener('change', async (e) => {
      if (e.target.id === 'tb-desde') {
        origenSel = e.target.value; lecturas = [];
        await cargarItems(origenSel).catch((er) => { items = []; if (window.showToast) window.showToast('No pude leer el stock', 'La bodega puede tener productos aunque la lista salga vacía: ' + ((er && er.message) || er) + '. Vuelve a elegirla o recarga.', 'error'); });
        pintar();
      } else if (e.target.id === 'tb-hasta') {
        destinoSel = e.target.value;
        pintarAvisoRecepcionTraspaso();
      }
    });
    el.addEventListener('input', (e) => { if (e.target.id === 'tb-buscar') { busqTexto = e.target.value; pintar(); const b = document.getElementById('tb-buscar'); if (b) { b.focus(); b.setSelectionRange(busqTexto.length, busqTexto.length); } } });
    el.addEventListener('click', (e) => {
      if (e.target.closest('#tb-bultos-btn')) { if (window.SAR_Bultos && window.SAR_Bultos.etiquetar) window.SAR_Bultos.etiquetar({}); return; }
      const qx = e.target.closest('[data-tb-quitar]'); if (qx) { lecturas.splice(Number(qx.dataset.tbQuitar), 1); focoLector = true; pintar(); return; }
      if (e.target.closest('#tb-ir')) ir();
      if (e.target.closest('#tb-todo')) el.querySelectorAll('.tb-chk:not(:disabled)').forEach(c => { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
    });
    /* v21.290: también abre al llegar por la dirección (recargar con #view-transferencias, enlaces, Accesos), no solo con el menú */
    const enVista = () => window.location.hash === '#view-transferencias', vacia = () => { const r0 = root(); return !r0 || !r0.innerHTML.trim(); };
    window.addEventListener('hashchange', () => { if (!enVista()) limpiar(); else if (vacia()) setTimeout(abrir, 50); });
    if (enVista()) { const esperar = () => { if (window.firebaseFirestore && window.firebaseDb) abrir(); else setTimeout(esperar, 300); }; setTimeout(esperar, 300); }
    document.querySelectorAll('.menu-item[data-target="view-transferencias"]').forEach(m => m.addEventListener('click', () => setTimeout(abrir, 50)));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  if (typeof module !== 'undefined' && module.exports) module.exports = { moverUno, moverVarios, salidaVarios, sacarFEFO, sacarLotes, juntarLotes, armarMetaDestino, buscarDestino, destinoEnLista, fichasConStock, validarBodegaBultoTraspaso, prepararLineasBultosTraspaso, sugerirRecepcionDestino };
  window.SAR_Traspaso = { moverUno, moverVarios, salidaVarios, acreditarDestinoYaDescontado, salidaUno, abrir, sacarFEFO, sacarLotes, juntarLotes, armarMetaDestino, buscarDestino, destinoEnLista, fichasConStock, validarBodegaBultoTraspaso, prepararLineasBultosTraspaso, sugerirRecepcionDestino };
})(typeof window !== 'undefined' ? window : {}, typeof document !== 'undefined' ? document : {});
