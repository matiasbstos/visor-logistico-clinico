/* ==========================================================================
   TRANSFERENCIAS ENTRE BODEGAS (v21.158)
   Pantalla del menú «Transferencias»: se elige bodega de origen y de destino, se marcan varios productos y la
   cantidad de cada uno, y se mueven en un paso. Cada producto es una transacción propia (origen por FEFO +
   destino + historial), igual que el traspaso de una fila de Existencias: conserva lote y vencimiento.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const num = (v) => Number(v) || 0;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const lotesDe = (d) => (Array.isArray(d.batches) && d.batches.length ? d.batches.map(b => ({ ...b })) : (num(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : []));

  /** Puro: saca `qty` unidades por FEFO. Devuelve los lotes que quedan en el origen y los lotes movidos. */
  function sacarFEFO(data, qty, cmp) {
    const lotes = lotesDe(data); if (cmp) lotes.sort(cmp);
    let falta = qty; const movidos = [];
    for (let i = 0; i < lotes.length && falta > 0; i++) {
      const disp = num(lotes[i].quantity); if (disp <= 0) continue;
      const usa = Math.min(disp, falta); lotes[i].quantity = disp - usa; falta -= usa;
      movidos.push({ batch: lotes[i].batch || 'S/L', used: usa, expirationDate: lotes[i].expirationDate || '', ...(lotes[i].codigoLote ? { codigoLote: lotes[i].codigoLote } : {}), ...(num(lotes[i].porCaja) > 0 ? { porCaja: num(lotes[i].porCaja) } : {}), ...(lotes[i].provider ? { provider: lotes[i].provider } : {}) });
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
      movidos.push({ batch: b.batch || 'S/L', used: s.qty, expirationDate: b.expirationDate || '', ...(num(b.porCaja) > 0 ? { porCaja: num(b.porCaja) } : {}), ...(b.codigoLote ? { codigoLote: b.codigoLote } : {}), ...(b.provider ? { provider: b.provider } : {}) });
    });
    return { lotes, movidos };
  }
  /** Puro: suma los lotes movidos a la lista de lotes del destino (mismo lote y vencimiento se juntan). */
  function juntarLotes(destino, movidos) {
    const arr = destino.map(b => ({ ...b }));
    movidos.forEach(m => {
      const ex = arr.find(b => b.batch === m.batch && (b.expirationDate || '') === (m.expirationDate || ''));
      if (ex) ex.quantity = num(ex.quantity) + m.used;
      else arr.push({ batch: m.batch, quantity: m.used, expirationDate: m.expirationDate, ...(m.codigoLote ? { codigoLote: m.codigoLote } : {}), ...(m.provider ? { provider: m.provider } : {}), ...(num(m.porCaja) > 0 ? { porCaja: num(m.porCaja) } : {}) });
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
  /** Destino: mismo producto en la bodega de llegada, nunca un registro en CUARENTENA. Primero por nombre exacto,
   *  después por código (como antes de v21.212, sin leer toda la bodega); si el id de respaldo está en cuarentena, otro id. */
  async function buscarDestino(F, D, d0, hasta) {
    const libre = (q) => (q.docs || []).find(x => x.data().status !== 'CUARENTENA');
    let x = libre(await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('name', '==', d0.name), F.where('location', '==', hasta), F.limit(10))));
    if (!x && d0.codigoMP) x = libre(await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('codigoMP', '==', d0.codigoMP), F.where('location', '==', hasta), F.limit(10))));
    if (x) return x.ref;
    const base = `tras_${slug(d0.name)}__${slug(hasta)}`; let ref = F.doc(D, 'Insumos', base);
    for (let n = 2; n < 6; n++) { const sn = await F.getDoc(ref); if (!sn.exists() || sn.data().status !== 'CUARENTENA') break; ref = F.doc(D, 'Insumos', `${base}_${n}`); }
    return ref;
  }
  async function moverUno(id, desde, hasta, sel, nota, marca) {
    desde = String(desde || '').trim().replace(/\s+/g, ' ');
    hasta = String(hasta || '').trim().replace(/\s+/g, ' ');   /* v21.228: el destino nunca con espacios de más (partía el stock en dos «bodegas») */
    sel = sel.map(x => ({ ...x, qty: Math.max(0, Math.floor(num(x.qty))) })); const qty = sel.reduce((s, x) => s + x.qty, 0);
    if (!(qty > 0)) throw new Error('Cantidad inválida.');
    const F = fs(), D = db();
    const refO = F.doc(D, 'Insumos', id);
    const snap = await F.getDoc(refO); if (!snap.exists()) throw new Error('El producto ya no existe.');
    const d0 = snap.data();
    // Si por reasignación en la compuerta el lote ya estaba en la misma bodega confirmada, no se resta ni suma sobre sí mismo: solo se deja trazado
    if (desde && hasta && norm(desde) === norm(hasta)) {
      const refH0 = marca && marca.idMov ? F.doc(D, 'Historial_Movimientos', marca.idMov) : F.doc(F.collection(D, 'Historial_Movimientos'));
      await F.runTransaction(D, async (tx) => {
        const o = await tx.get(refO); if (!o.exists()) throw new Error('El producto ya no existe.');
        const m = await leerMarca(tx, F, D, marca);
        const h = await tx.get(refH0); if (h.exists()) throw Object.assign(new Error('Ya estaba hecho.'), { ya: true });
        const meta = armarMetaDestino(desde, hasta, (nota ? nota + ' · ' : '') + 'Misma bodega de origen y destino (sin descuento doble)', marca);
        tx.set(refH0, { insumoName: o.data().name, quantity: 0, unidadesConfirmadas: qty, type: 'traspaso', subtipo: 'MISMA_BODEGA_DESTINO', user: ((window.firebaseAuth || window.auth || {}).currentUser || {}).email || 'Usuario', date: F.serverTimestamp(), document: (marca && marca.folio) || `CONF-${String(hasta).substring(0, 3).toUpperCase()}`, batch: sel.length === 1 ? String(sel[0].clave || '').split('|')[0] || 'S/L' : 'MULTI-LOTE', idInsumoOrigen: id, idInsumoDestino: id, ...meta, ...(marca && marca.numero ? { solicitud: marca.numero } : {}) });
        escribirMarca(tx, F, m, marca);
      });
      return { destinoId: id, mismaBodega: true };
    }
    const refD = await buscarDestino(F, D, d0, hasta);
    /* 4.355: si la ficha tiene stock ubicado, la salida baja también la Asignación (misma tx) */
    const UA = window.SAR_Ubicar, idsA = UA && UA.idsAsignaciones ? ((await UA.idsAsignaciones([id]))[id] || []) : [];
    // idMov (cola sin conexión): el movimiento usa ese id; si ya existe, la operación ya se aplicó (otra pestaña o reintento)
    const refH = marca && marca.idMov ? F.doc(D, 'Historial_Movimientos', marca.idMov) : F.doc(F.collection(D, 'Historial_Movimientos'));
    try { await F.runTransaction(D, async (tx) => {
      const o = await tx.get(refO); if (!o.exists()) throw new Error('El producto ya no existe.');
      const d = o.data(); const sd = await tx.get(refD); const m = await leerMarca(tx, F, D, marca);
      // Folio TRA-AAAA-NNNNN (estándar de correlativos): uno por operación si viene dado; si no, se toma aquí, en la misma transacción
      const ctr = !(marca && marca.folio) && window.SAR_Folio ? await window.SAR_Folio.leer(tx, 'TRA') : null;
      { const h = await tx.get(refH); if (h.exists()) throw Object.assign(new Error('Ya estaba hecho.'), { ya: true }); }   /* v21.230: siempre (un reintento del SDK tras confirmar no vuelve a mover) */
      const cajasW = marca && Array.isArray(marca.cajas) && marca.cajas.length && window.SAR_Bultos && window.SAR_Bultos.leerCajasTx ? await window.SAR_Bultos.leerCajasTx(tx, F, D, marca.cajas, { ref: marca.numero || marca.folio || '', destino: marca.destinoCaja || '', soloTraslado: !!marca.soloTraslado, directo: !!marca.directo }) : null;   /* v21.243: cajas pistoleadas en la misma transacción */
      const asgA = idsA.length ? await UA.leerAsignacionesTx(tx, idsA) : [];
      if (d.status === 'CUARENTENA') throw new Error('En CUARENTENA: no se puede mover.');
      if (qty > num(d.quantity)) throw new Error('Stock insuficiente.');
      const { lotes, movidos } = sacarLotes(d, sel);
      tx.update(refO, { quantity: num(d.quantity) - qty, batches: lotes, updatedAt: F.serverTimestamp() });
      const ubicA = asgA.length ? UA.bajarAsignacionesTx(tx, asgA, movidos.map(x => ({ lote: x.batch, vence: x.expirationDate, q: x.used })), { op: refH.id, ubicacion: marca && marca.ubicacion }) : [];
      const bodIdExtra = marca && marca.destinoBodegaId && hasta !== 'En tránsito' ? { bodegaId: String(marca.destinoBodegaId) } : {};
      if (sd.exists()) {
        const dd = sd.data(); const fin = num(dd.quantity) + qty, lim = num(dd.criticalLimit || dd.stock_minimo || 50);
        tx.update(refD, { quantity: fin, isCritical: fin <= lim, batches: juntarLotes(lotesDe(dd), movidos), ...bodIdExtra, updatedAt: F.serverTimestamp() });
      } else {
        const lim = num(d.criticalLimit || d.stock_minimo || 50), nuevos = juntarLotes([], movidos), prox = [...nuevos].sort(window.fefoCompare || (() => 0))[0];
        const base = { ...d }; delete base.sobregiro; delete base.sobregiroDetalle; delete base.provisional; delete base.bodegaId; delete base.ubicacionEstante; delete base.status; delete base.reservado; delete base.reservas;   /* v21.235: lo reservado por actas se queda en el origen */
        tx.set(refD, { ...base, location: hasta, bodegaNombre: hasta, ...bodIdExtra, quantity: qty, isCritical: qty <= lim, criticalLimit: lim, batches: nuevos, batch: prox ? prox.batch : (d.batch || ''), expirationDate: prox && prox.expirationDate ? prox.expirationDate : (d.expirationDate || ''), updatedAt: F.serverTimestamp() });
      }
      /* 4.325 + v21.280: registro único con metadatos de destino / reasignación de bodega de solicitud. */
      const meta = armarMetaDestino(desde, hasta, nota, marca);
      const bodO = String(d.location || desde || '').trim() || 'Bodega Central', docTra = (marca && marca.folio) || (ctr ? window.SAR_Folio.escribir(tx, ctr) : `TRASP-${String(desde).substring(0, 3)}-${String(hasta).substring(0, 3)}`);
      window.SAR_Mov.registrar(tx, { ref: refH, type: 'traspaso', efecto: 'STOCK', insumoId: id, insumoName: d.name || d.code || 'S/N', delta: 0, deltaOrigen: -qty, deltaDestino: qty, quantity: qty, bodegaOrigen: bodO, bodegaDestino: hasta,
        document: docTra, documento: docTra, batch: movidos.length === 1 ? String(movidos[0].batch ?? 'S/L') : 'MULTI-LOTE', lotes: movidos.map(x => ({ ...x, lote: String(x.batch ?? 'S/L'), vence: x.expirationDate || '', q: x.used })), idInsumoOrigen: id, idInsumoDestino: refD.id,
        ...(ubicA.length ? { ubicaciones: ubicA } : {}), saldoAntes: num(d.quantity), saldoDespues: num(d.quantity) - qty, ...(d.codigoSAR ? { codigoSAR: d.codigoSAR } : {}), ...(meta.nota ? { nota: meta.nota } : {}), ...(meta.destinoId ? { destinoId: meta.destinoId } : {}), ...(meta.reasignadaBodega ? { reasignadaBodega: true, bodegaSolicitada: meta.bodegaSolicitada, bodegaConfirmada: meta.bodegaConfirmada } : {}), ...(marca && marca.numero ? { solicitud: marca.numero } : {}), ...(marca && marca.idMov ? { idMov: marca.idMov } : {}) });
      escribirMarca(tx, F, m, marca, { transitoId: marca && marca.transito ? refD.id : '' }); if (cajasW) cajasW();
    }); } catch (e) {
      if (e && e.ya && !(marca && (marca.idMov || marca.numero))) return { destinoId: refD.id, yaHecho: true };   /* reintento automático tras confirmar: ya se hizo */
      /* v21.230: con mala señal la confirmación puede llegar al servidor aunque el teléfono reciba error: si el movimiento existe, ya se hizo */
      if (!e.ya && /unavailable|deadline|network|offline|timeout/i.test(String((e && (e.code || '')) + ' ' + (e && e.message)))) { try { const h = await F.getDoc(refH); if (h.exists()) return { destinoId: refD.id, yaHecho: true }; } catch (e2) { /* sigue el error original */ } }
      throw e;
    }
    return { destinoId: refD.id };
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
    const refD = await buscarDestino(F, D, d0, hasta);
    const refH = F.doc(F.collection(D, 'Historial_Movimientos'));
    const desdeOrig = String((loteInfo && loteInfo.bodega) || 'Bodega de origen').trim();
    const movidos = [{ batch: String((loteInfo && loteInfo.lote) || 'S/L'), used: qty, expirationDate: String((loteInfo && loteInfo.vence) || '') }];
    await F.runTransaction(D, async (tx) => {
      const sd = await tx.get(refD);
      const m = await leerMarca(tx, F, D, { ...marca, campo: 'recibidos' });
      const ctr = !(marca && marca.folio) && window.SAR_Folio ? await window.SAR_Folio.leer(tx, 'TRA') : null;
      const h = await tx.get(refH); if (h.exists()) throw Object.assign(new Error('Ya estaba hecho.'), { ya: true });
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
  /** Salida por lote elegido (pedidos que se consumen y no van a una bodega de uso): descuenta y deja el movimiento. */
  async function salidaUno(id, desde, sel, nota, marca) {
    sel = sel.map(x => ({ ...x, qty: Math.max(0, Math.floor(num(x.qty))) })); const qty = sel.reduce((s, x) => s + x.qty, 0);
    if (!(qty > 0)) throw new Error('Cantidad inválida.');
    const F = fs(), D = db(), refO = F.doc(D, 'Insumos', id), refH = F.doc(F.collection(D, 'Historial_Movimientos'));
    const UA = window.SAR_Ubicar, idsA = UA && UA.idsAsignaciones ? ((await UA.idsAsignaciones([id]))[id] || []) : [];   /* 4.355 */
    await F.runTransaction(D, async (tx) => {
      const o = await tx.get(refO); if (!o.exists()) throw new Error('El producto ya no existe.'); const m = await leerMarca(tx, F, D, marca);
      const cajasW = marca && Array.isArray(marca.cajas) && marca.cajas.length && window.SAR_Bultos && window.SAR_Bultos.leerCajasTx ? await window.SAR_Bultos.leerCajasTx(tx, F, D, marca.cajas, { ref: marca.numero }) : null;   /* v21.243: cajas pistoleadas en la misma transacción */
      const asgA = idsA.length ? await UA.leerAsignacionesTx(tx, idsA) : [];
      const d = o.data(); if (d.status === 'CUARENTENA') throw new Error('En CUARENTENA: no se puede entregar.');
      if (qty > num(d.quantity)) throw new Error('Stock insuficiente.');
      const { lotes, movidos } = sacarLotes(d, sel);
      tx.update(refO, { quantity: num(d.quantity) - qty, batches: lotes, updatedAt: F.serverTimestamp() });
      const ubicA = asgA.length ? UA.bajarAsignacionesTx(tx, asgA, movidos.map(x => ({ lote: x.batch, vence: x.expirationDate, q: x.used })), { op: refH.id, ubicacion: marca && marca.ubicacion }) : [];
      /* 4.325: registro único. El destino es el servicio que pidió (bodega ficticia SERVICIO:<nombre>). */
      const sol = (m && m.sol) || {}, docSal = marca ? marca.numero : 'SALIDA';
      window.SAR_Mov.registrar(tx, { ref: refH, type: 'SALIDA_SOLICITUD', efecto: 'STOCK', insumoId: id, insumoName: d.name || d.code || 'S/N', delta: -qty, quantity: qty, bodegaOrigen: String(d.location || desde || '').trim() || 'Bodega Central', bodegaDestino: window.SAR_Mov.servicio(sol.servicio || sol.solicitante || sol.requester || ''),
        document: docSal, documento: docSal, batch: movidos.length === 1 ? String(movidos[0].batch ?? 'S/L') : 'MULTI-LOTE', lotes: movidos.map(x => ({ ...x, lote: String(x.batch ?? 'S/L'), vence: x.expirationDate || '', q: x.used })), idInsumoOrigen: id,
        ...(ubicA.length ? { ubicaciones: ubicA } : {}), saldoAntes: num(d.quantity), saldoDespues: num(d.quantity) - qty, ...(d.codigoSAR ? { codigoSAR: d.codigoSAR } : {}), ...(nota ? { nota, observacion: nota } : {}), ...(marca ? { solicitud: marca.numero } : {}) });
      escribirMarca(tx, F, m, marca); if (cajasW) cajasW();
    });
  }

  let bodegas = [], items = [];
  /* v21.289: lecturas con pistola o cámara (SAR_LectorCodigos): {id, clave, qty, nombre, lote, caja:{folio, qty}|null}. La lista de la pantalla se arma con ellas. */
  let lecturas = [], lector = null, focoLector = false;
  const porClave = (id) => { const m = new Map(); lecturas.filter(x => x.id === id).forEach(x => m.set(x.clave, (m.get(x.clave) || 0) + x.qty)); return m; };
  const cajasDe = (id) => { const m = new Map(); lecturas.filter(x => x.id === id && x.caja).forEach(x => m.set(x.caja.folio, (m.get(x.caja.folio) || 0) + x.caja.qty)); return [...m].map(([folio, qty]) => ({ folio, qty })); };
  const leidosMap = () => { const m = new Map(); lecturas.forEach(x => { if (x.caja) m.set(x.caja.folio, (m.get(x.caja.folio) || 0) + x.caja.qty); }); return m; };
  const root = () => document.getElementById('tb-root');
  async function cargarBodegas() {
    const F = fs(); const s = await F.getDocs(F.collection(db(), 'Bodegas')); const r = [];
    s.forEach(x => { const b = x.data(); if (b.name && b.isActive !== false) r.push(b.name); });
    bodegas = r.sort((a, z) => a.localeCompare(z, 'es'));
  }
  async function cargarItems(desde) {
    const F = fs(); const s = await F.getDocs(F.query(F.collection(db(), 'Insumos'), F.where('location', '==', desde)));
    items = []; s.forEach(x => { const d = x.data(); if (num(d.quantity) > 0) items.push({ id: x.id, d }); });
    items.sort((a, b) => String(a.d.name).localeCompare(String(b.d.name), 'es'));
  }
  function pintar() {
    const el = root(); if (!el) return;
    const desde = (document.getElementById('tb-desde') || {}).value || '', hasta = (document.getElementById('tb-hasta') || {}).value || '';
    const op = (sel) => `<option value="">Seleccione…</option>` + bodegas.map(b => `<option value="${esc(b)}"${b === sel ? ' selected' : ''}>${esc(b)}</option>`).join('');
    const filtro = norm((document.getElementById('tb-buscar') || {}).value || '');
    const vis = items.filter(i => !filtro || norm(i.d.name).includes(filtro) || String(i.d.codigoMP || '').includes(filtro));
    el.innerHTML = `<div class="tb-fila"><label>Bodega de origen<select id="tb-desde" class="form-control">${op(desde)}</select></label><span class="tb-flecha" aria-hidden="true"><i class="ph-bold ph-arrow-right"></i></span><label>Bodega de destino<select id="tb-hasta" class="form-control">${op(hasta)}</select></label></div>
      ${desde ? `<div id="tb-lector"></div>${lecturas.length ? `<div class="lc-leidos" aria-label="Lo pistoleado">${lecturas.map((x, k) => `<span class="lc-chip">${esc(x.caja ? x.caja.folio : 'Lote ' + (x.lote || 'S/L'))} · <b>${num(x.qty)} u.</b> ${esc(String(x.nombre).slice(0, 28))}<button type="button" data-tb-quitar="${num(k)}" aria-label="Quitar esta lectura">×</button></span>`).join('')}</div>` : ''}<div class="tb-barra"><input type="search" id="tb-buscar" class="form-control" placeholder="Buscar producto o ID Mercado Público…" value="${esc((document.getElementById('tb-buscar') || {}).value || '')}"><button type="button" class="btn btn-outline btn-sm" id="tb-todo">Marcar todo lo visible</button></div>
      <div class="tb-tabla-w"><table class="bit-tabla"><thead><tr><th scope="col"></th><th scope="col">Producto</th><th scope="col">Stock</th><th scope="col">Cantidad a mover</th></tr></thead><tbody>${vis.length ? vis.map(i => { const cu = i.d.status === 'CUARENTENA', lt = lotesDe(i.d).filter(b => num(b.quantity) > 0).sort(window.fefoCompare || (() => 0)), uno = lt.length <= 1; const inputs = lt.map(b => `<label class="tb-lote"><span>${uno ? '' : 'Lote ' + esc(b.batch || 'S/L') + (b.expirationDate ? ' · ' + esc(b.expirationDate) : '') + ' (' + num(b.quantity) + ')'}</span><input type="number" class="tb-cant form-control" data-clave="${esc(claveL(b))}" min="0" max="${num(b.quantity)}" value="${porClave(i.id).size ? num(porClave(i.id).get(claveL(b)) || 0) : (uno ? num(b.quantity) : 0)}"${cu ? ' disabled' : ''} aria-label="Cantidad ${esc(i.d.name)}"></label>`).join(''); return `<tr data-id="${esc(i.id)}"${porClave(i.id).size ? ' class="tb-leido"' : ''}><td><input type="checkbox" class="tb-chk" aria-label="Mover ${esc(i.d.name)}"${cu ? ' disabled' : ''}${porClave(i.id).size && !cu ? ' checked' : ''}></td><td><b>${esc(i.d.name)}</b>${cu ? ' <i class="mf-chip mf-warn">Cuarentena</i>' : ''}${uno ? '' : '<br><small class="act-hint">Tiene ' + Number(lt.length) + ' lotes: indica cuánto mover de cada uno.</small>'}</td><td>${num(i.d.quantity)}</td><td class="tb-lotes-in">${inputs || '—' /* guardian-ok: inputs se arma con esc() y num() */}</td></tr>`; }).join('') : '<tr><td colspan="4">No hay productos con stock en esta bodega.</td></tr>'}</tbody></table></div>
      <label class="tb-nota">Nota (opcional)<input type="text" id="tb-nota" class="form-control" maxlength="120" placeholder="Ej: reposición de la bodega de turno"></label>
      <div class="tb-acc"><span id="tb-resumen" class="act-hint"></span><button type="button" class="btn btn-primary" id="tb-ir">Mover seleccionados</button></div><div id="tb-res"></div>` : '<p class="act-hint">Elige la bodega de origen para ver sus productos.</p>'}`;
    const resumen = () => { const n = el.querySelectorAll('.tb-chk:checked').length; const r = document.getElementById('tb-resumen'); if (r) r.textContent = n ? `${n} producto(s) seleccionado(s)` : 'Ningún producto seleccionado'; };
    if (desde && window.SAR_LectorCodigos) {
      lector = window.SAR_LectorCodigos.montar(document.getElementById('tb-lector'), {
        placeholder: 'Pistolea la caja, la unidad o el código del producto para agregarlo…',
        bodega: () => (document.getElementById('tb-desde') || {}).value || '',
        productos: () => items.map(i => ({ id: i.id, nombre: i.d.name, codigoSAR: i.d.codigoSAR, codigoMP: i.d.codigoMP, codigo: i.d.code })),
        leidos: leidosMap,
        alCorregir: async () => { await cargarItems(desde).catch(() => {}); },
        alLeer: async (r) => { const ok = agregarLectura(r); focoLector = true; pintar(); return ok; }
      });
      if (focoLector && lector) { focoLector = false; lector.foco(); }
    }
    resumen(); el.addEventListener('change', (e) => { if (e.target.classList && e.target.classList.contains('tb-chk')) resumen(); }, { once: false });
  }
  /** Suma lo leído a la lista: el lote de la etiqueta (o FEFO si fue el código del producto), sin pasar del stock del lote. */
  function agregarLectura(r) {
    const t = window.showToast || (() => {});
    const it = items.find(i => i.id === r.insumoId) || items.find(i => norm(i.d.name) === norm(r.nombre));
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
    const caja = r.caja ? { folio: r.caja.folio, qty: Math.min(r.caja.qty, puesto) } : null;
    partes.forEach((p, k) => {
      const cj = k === 0 ? caja : null, ult = lecturas[lecturas.length - 1];
      /* unidades sin etiqueta del mismo lote, una tras otra (p. ej. la misma UNI leída varias veces): una sola ficha que va sumando */
      if (!cj && ult && !ult.caja && ult.id === it.id && ult.clave === p.clave) ult.qty += p.qty;
      else lecturas.push({ id: it.id, clave: p.clave, qty: p.qty, nombre: it.d.name, lote: p.clave.split('|')[0], caja: cj });
    });
    return true;
  }
  async function ir() {
    const el = root(), desde = document.getElementById('tb-desde').value, hasta = document.getElementById('tb-hasta').value, nota = (document.getElementById('tb-nota').value || '').trim();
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
      ['tb-desde', 'tb-hasta', 'tb-nota', 'tb-buscar'].forEach(id => { const x = document.getElementById(id); if (x) x.value = ''; }); items = []; lecturas = []; pintar();
      const o3 = document.getElementById('tb-res'); if (o3) o3.innerHTML = `<div class="tb-res"><p class="tb-ok"><b>Sin conexión: ${sel.length} movimiento(s) guardado(s) en este teléfono.</b> Se aplicarán solos al volver internet (verás el aviso abajo a la derecha).</p></div>`;
      t('Guardado sin conexión', `${sel.length} movimiento(s) quedan por sincronizar.`, 'warning'); return;
    }
    const btn = document.getElementById('tb-ir'); btn.disabled = true; const ok = [], mal2 = [];
    const prog = P && P.iniciar ? P.iniciar('Moviendo productos…', []) : null;
    const folioOp = sel.length > 1 && window.SAR_Folio ? await window.SAR_Folio.siguiente('TRA') : '';   /* un solo TRA para toda la operación */
    for (const [n, s] of sel.entries()) { if (prog) prog.paso(`Moviendo ${n + 1} de ${sel.length}: ${String(s.name).slice(0, 48)}`); try { const cj = cajasDe(s.id), marca = folioOp || cj.length ? { ...(folioOp ? { folio: folioOp } : {}), ...(cj.length ? { cajas: cj, destinoCaja: hasta, directo: true } : {}) } : undefined;
        const rM = await moverUno(s.id, desde, hasta, s.lotes.map(l => ({ clave: l.clave, qty: l.qty })), nota, marca); lecturas = lecturas.filter(x => x.id !== s.id); ok.push({ ...s, destinoId: (rM && rM.destinoId) || '', d: (items.find(i => i.id === s.id) || {}).d || {}, cajas: cj, folio: folioOp }); } catch (e) { mal2.push({ ...s, err: (e && e.message) || String(e) }); } }
    out.innerHTML = `<div class="tb-res">${ok.length ? `<p class="tb-ok"><b>${ok.length} movido(s):</b> ${ok.map(s => `${esc(s.name)} (${s.qty})`).join(', ')}.</p>` : ''}${mal2.length ? `<p class="tb-mal"><b>No se movieron ${mal2.length}:</b> ${mal2.map(s => `${esc(s.name)} — ${esc(s.err)}`).join('; ')}.</p>` : ''}</div>`;
    if (prog) { if (mal2.length && !ok.length) prog.error('No se pudo mover'); else prog.listo(`${ok.length} producto(s) movido(s) a ${hasta}`, { aviso: false }); }
    btn.disabled = false;
    if (!mal2.length) { ['tb-desde', 'tb-hasta', 'tb-nota', 'tb-buscar'].forEach(id => { const x = document.getElementById(id); if (x) x.value = ''; }); items = []; }   // todo movido: la pantalla queda en blanco, lista para otra transferencia
    else await cargarItems(desde);
    pintar(); const o2 = document.getElementById('tb-res'); if (o2) o2.innerHTML = out.innerHTML;
    if (mal2.length) t('Transferencia', `${mal2.length} producto(s) no se pudieron mover; revisa el detalle.`, 'warning');
    etiquetarTransferencia(ok, desde, hasta);
  }
  /** v21.314 (4.348): tras mover, cómo va empacado y etiquetas (editor de Bultos prellenado; no toca el stock). Ligadas a la ficha del destino. */
  function etiquetarTransferencia(ok, desde, hasta) {
    const E = window.SAR_EtqEntrega; if (!E || !ok.length) return;
    const items = []; ok.forEach(s => s.lotes.filter(l => l.qty > 0).forEach(l => { const [lote, vence] = String(l.clave).split('|'); items.push({ nombre: s.name, insumoId: s.destinoId || s.id, codigoMP: s.d.codigoMP || '', lote, vence: vence || '', cantidad: l.qty, porCaja: num(s.d.unidadesPorCaja), bultos: (s.cajas || []).map(c => c.folio) });   /* cajas pistoleadas: ya venían etiquetadas */ }));
    setTimeout(() => E.ofrecer({ tipo: 'transferencia', doc: ok[0].folio || 'Transferencia', origen: desde, destino: hasta }, items).catch(e => console.warn('[Traspaso] etiquetas', e)), 400);
  }
  function limpiar() { items = []; lecturas = []; const el = root(); if (el) el.innerHTML = ''; }
  async function abrir() {
    const el = root(); if (!el) return; limpiar();
    try { await cargarBodegas(); pintar(); } catch (e) { el.innerHTML = '<p class="cierre-error">No se pudieron leer las bodegas. Revisa tu conexión.</p>'; }
  }
  function iniciar() {
    const el = root(); if (!el || el.dataset.ok) return; el.dataset.ok = '1';
    el.addEventListener('change', async (e) => { if (e.target.id === 'tb-desde') { lecturas = []; await cargarItems(e.target.value).catch((er) => { items = []; if (window.showToast) window.showToast('No pude leer el stock', 'La bodega puede tener productos aunque la lista salga vacía: ' + ((er && er.message) || er) + '. Vuelve a elegirla o recarga.', 'error'); });   /* v21.228: antes se callaba y parecía «sin stock» */ pintar(); } else if (e.target.id === 'tb-hasta') { const h = e.target.value; pintar(); const s = document.getElementById('tb-hasta'); if (s) s.value = h; } });
    el.addEventListener('input', (e) => { if (e.target.id === 'tb-buscar') { const v = e.target.value; pintar(); const b = document.getElementById('tb-buscar'); if (b) { b.value = v; b.focus(); b.setSelectionRange(v.length, v.length); } } });
    el.addEventListener('click', (e) => { const qx = e.target.closest('[data-tb-quitar]'); if (qx) { lecturas.splice(Number(qx.dataset.tbQuitar), 1); focoLector = true; pintar(); return; } if (e.target.closest('#tb-ir')) ir(); if (e.target.closest('#tb-todo')) el.querySelectorAll('.tb-chk:not(:disabled)').forEach(c => { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); }); });
    /* v21.290: también abre al llegar por la dirección (recargar con #view-transferencias, enlaces, Accesos), no solo con el menú */
    const enVista = () => window.location.hash === '#view-transferencias', vacia = () => { const r0 = root(); return !r0 || !r0.innerHTML.trim(); };
    window.addEventListener('hashchange', () => { if (!enVista()) limpiar(); else if (vacia()) setTimeout(abrir, 50); });
    if (enVista()) { const esperar = () => { if (window.firebaseFirestore && window.firebaseDb) abrir(); else setTimeout(esperar, 300); }; setTimeout(esperar, 300); }
    document.querySelectorAll('.menu-item[data-target="view-transferencias"]').forEach(m => m.addEventListener('click', () => setTimeout(abrir, 50)));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  if (typeof module !== 'undefined' && module.exports) module.exports = { sacarFEFO, sacarLotes, juntarLotes, armarMetaDestino };
  window.SAR_Traspaso = { moverUno, acreditarDestinoYaDescontado, salidaUno, abrir, sacarFEFO, sacarLotes, juntarLotes, armarMetaDestino };
})(typeof window !== 'undefined' ? window : {}, typeof document !== 'undefined' ? document : {});
