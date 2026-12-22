/* ==========================================================================
   BODEGAS DE RECEPCIÓN TRANSITORIA (v21.342)
   --------------------------------------------------------------------------
   Modelo WMS para recibir mercadería 100 % disponible en una bodega transitoria
   vinculada a una bodega principal existente, SIN renombrar ninguna bodega
   actual ni quedar bloqueada por sobregiros históricos de la bodega destino.

   window.SAR_BodegaRecepcion = {
     TIPO, textoAvisoDefecto, nombreSugerido, esRecepcionTransitoria,
     construirDocBodegaRecepcion, actualizarCatalogo, cargarBodegas,
     obtenerPorNombre, listarActivas, avisoDe, badgeHtml, bannerHtml,
     pintarAvisoEn, planificarConsolidacion, ejecutarConsolidacion,
     archivarBodegaRecepcion, abrirModalConsolidar,
     idRecepcion, planificarRecepcionesEnLote, crearRecepcionesEnLote, abrirModalCrearEnLote (v21.353)
   }
   ========================================================================== */
(function (window, document) {
  'use strict';

  const TIPO = 'RECEPCION_TRANSITORIA';
  const TYPE_LOWER = 'recepcion_transitoria';
  const LIMITE = 1000;

  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const limpio = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

  const fs = (ctx) => (ctx && ctx.f) || (window && window.firebaseFirestore);
  const db = (ctx) => (ctx && ctx.db) || (window && window.firebaseDb);
  const toast = (t, m, k) => { if (window && typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
  const usuario = (ctx) => (ctx && ctx.usuario) || (window && window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || 'Admin';
  const rolActual = (ctx) => String((ctx && ctx.rol) || (document && document.body && document.body.getAttribute('data-user-role')) || '').toLowerCase().trim();
  const esAdmin = (ctx) => ['admin', 'superadmin', 'administrador', 'global'].includes(rolActual(ctx));

  // ---------------- Lógica pura ----------------

  function textoAvisoDefecto(bodegaDestino) {
    const dest = limpio(bodegaDestino) || 'la bodega principal';
    return `Stock en recepción transitoria destinado a ${dest} mientras se completa su inventario físico`;
  }

  function nombreSugerido(bodegaDestino) {
    const dest = limpio(bodegaDestino);
    return dest ? `Recepción · ${dest}` : 'Recepción · Bodega';
  }

  function esRecepcionTransitoria(b) {
    if (!b || typeof b !== 'object') return false;
    return String(b.tipo || '').toUpperCase() === TIPO || String(b.type || '').toLowerCase() === TYPE_LOWER;
  }

  function esArchivada(b) {
    return !!(b && (b.archivada === true || b.isActive === false));
  }

  function construirDocBodegaRecepcion(entrada) {
    const e = entrada || {};
    const bodegaDestino = limpio(e.bodegaDestino);
    if (!bodegaDestino) throw new Error('Selecciona la bodega principal de destino.');
    const name = limpio(e.name) || nombreSugerido(bodegaDestino);
    if (!name) throw new Error('Escribe el nombre de la bodega de recepción transitoria.');
    if (norm(name) === norm(bodegaDestino)) {
      throw new Error('El nombre de la bodega de recepción transitoria debe ser distinto al de la bodega destino.');
    }
    const avisoOperativo = limpio(e.avisoOperativo) || textoAvisoDefecto(bodegaDestino);
    const managerName = limpio(e.managerName);
    const managerId = managerName ? slug(managerName) : '';
    const prefijo = String(e.prefijo || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    return {
      name,
      type: TYPE_LOWER,
      tipo: TIPO,
      bodegaDestino,
      ...(e.bodegaDestinoId ? { bodegaDestinoId: String(e.bodegaDestinoId).trim() } : {}),
      avisoOperativo,
      managerName,
      managerId,
      capacityMetrics: limpio(e.capacityMetrics),
      prefijo,
      usaEstantes: e.usaEstantes === true || e.usaEstantes === 'true',
      isActive: e.isActive !== false && e.isActive !== 'false',
      archivada: false
    };
  }

  // ---------------- Registro en memoria de bodegas ----------------

  let catalogo = [];
  let porNombre = new Map();
  let promCarga = null;

  function actualizarCatalogo(lista) {
    const arr = Array.isArray(lista) ? lista.filter(Boolean).map((b) => ({ ...b })) : [];
    catalogo = arr;
    porNombre = new Map();
    arr.forEach((b) => {
      const k = norm(b.name || b.nombre || '');
      if (!k) return;
      // Si hubiera dos con el mismo nombre, priorizar la activa
      const prev = porNombre.get(k);
      if (!prev || (esArchivada(prev) && !esArchivada(b))) porNombre.set(k, b);
    });
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
      try { window.dispatchEvent(new CustomEvent('sar:bodegas-actualizadas', { detail: { total: arr.length } })); } catch (_) { /* ok */ }
    }
    return arr;
  }

  async function cargarBodegas(forzar, ctx) {
    if (!forzar && catalogo.length) return catalogo;
    if (!forzar && promCarga) return promCarga;
    const f = fs(ctx), d = db(ctx);
    if (!f || !d) return catalogo;
    promCarga = (async () => {
      try {
        const snap = await f.getDocs(f.collection(d, 'Bodegas'));
        const arr = [];
        snap.forEach((docSnap) => arr.push({ id: docSnap.id, ...(docSnap.data() || {}) }));
        arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
        actualizarCatalogo(arr);
        return arr;
      } catch (_) {
        return catalogo;
      } finally {
        promCarga = null;
      }
    })();
    return promCarga;
  }

  function obtenerPorNombre(nombre) {
    const k = norm(nombre);
    if (!k) return null;
    const hit = porNombre.get(k);
    if (hit) return hit;
    if (window && Array.isArray(window.__sarBodegasCache)) {
      const alt = window.__sarBodegasCache.find((b) => norm(b && b.name) === k);
      if (alt) return alt;
    }
    return null;
  }

  function listarActivas() {
    return catalogo.filter((b) => esRecepcionTransitoria(b) && !esArchivada(b));
  }

  function listarPrincipalesActivas() {
    return catalogo.filter((b) => b && b.name && !esArchivada(b) && !esRecepcionTransitoria(b));
  }

  function avisoDe(bodegaONombre) {
    const b = typeof bodegaONombre === 'string' ? obtenerPorNombre(bodegaONombre) : bodegaONombre;
    if (!b || !esRecepcionTransitoria(b)) return null;
    const destino = limpio(b.bodegaDestino || '');
    const aviso = limpio(b.avisoOperativo) || textoAvisoDefecto(destino);
    return {
      esRecepcion: true,
      id: b.id || '',
      nombre: limpio(b.name || ''),
      bodegaDestino: destino,
      bodegaDestinoId: b.bodegaDestinoId || '',
      avisoOperativo: aviso,
      archivada: esArchivada(b),
      bodega: b
    };
  }

  // ---------------- Componentes visuales minimalistas (sin emojis) ----------------

  function badgeHtml(bodegaONombre, opc) {
    const info = avisoDe(bodegaONombre);
    if (!info) return '';
    const o = opc || {};
    const corto = o.corto === true;
    const label = corto
      ? `Recepción -> ${info.bodegaDestino || 'Destino'}`
      : `Recepción transitoria -> ${info.bodegaDestino || 'Destino'}`;
    return `<span class="brt-badge${info.archivada ? ' brt-badge--arch' : ''}" title="${esc(info.avisoOperativo)}">${esc(label)}</span>`;
  }

  function bannerHtml(bodegaONombre, opc) {
    const info = avisoDe(bodegaONombre);
    if (!info) return '';
    const o = opc || {};
    const pref = o.contexto ? `${o.contexto}: ` : '';
    const puedeConsolidar = o.conAccionConsolidar !== false && !info.archivada && esAdmin();
    const btnConsolidar = puedeConsolidar
      ? `<button type="button" class="btn btn-primary btn-sm brt-btn-consolidar" data-brt-nombre="${esc(info.nombre)}" data-brt-id="${esc(info.id)}">Consolidar en ${esc(info.bodegaDestino || 'destino')}</button>`
      : '';
    return `<div class="brt-banner${o.compacto ? ' brt-banner--compact' : ''}${info.archivada ? ' brt-banner--arch' : ''}" role="status">
      <div class="brt-banner__body">
        <div class="brt-banner__head">
          <span class="brt-pill">RECEPCIÓN TRANSITORIA</span>
          <strong class="brt-banner__title">${esc(pref)}${esc(info.nombre)} · Destino: ${esc(info.bodegaDestino || 'Sin asignar')}${info.archivada ? ' (Archivada)' : ''}</strong>
        </div>
        <p class="brt-banner__text">${esc(info.avisoOperativo)}</p>
      </div>
      ${btnConsolidar ? `<div class="brt-banner__actions">${btnConsolidar}</div>` : ''}
    </div>`;
  }

  function pintarAvisoEn(el, bodegaONombre, opc) {
    if (!el) return false;
    const html = bannerHtml(bodegaONombre, opc);
    el.innerHTML = html;
    el.hidden = !html;
    if (html) {
      el.querySelectorAll('.brt-btn-consolidar').forEach((btn) => {
        btn.addEventListener('click', () => {
          const b = obtenerPorNombre(btn.dataset.brtNombre || '') || (typeof bodegaONombre === 'object' ? bodegaONombre : null);
          if (b) abrirModalConsolidar(b, { onDone: opc && opc.onDone });
        });
      });
    }
    return !!html;
  }

  // ---------------- Lógica pura de lotes y consolidación ----------------

  const sarDe = (d) => {
    const s = String((d && d.codigoSAR) || '').trim().toUpperCase();
    if (s && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(s)) return s;
    const c = String((d && (d.code || d.codigo)) || '').trim().toUpperCase();
    return /^SAR-\d+/.test(c) ? c : '';
  };

  const fichaActiva = (d) => !!(d && d.status !== 'ELIMINADO' && d.status !== 'FUSIONADO' && d.estado !== 'FUSIONADO' && !d.fusionadoEn);
  const fichaDestinoLibre = (d) => !!(fichaActiva(d) && d.status !== 'CUARENTENA');

  function lotesDeDoc(d) {
    const arr = Array.isArray(d && d.batches) ? d.batches.map((b) => ({ ...b })) : [];
    const activos = arr.filter((b) => num(b.quantity) > 0);
    if (activos.length) return activos;
    if (num(d && d.quantity) > 0) {
      return [{ batch: (d && d.batch) || 'S/L', quantity: num(d.quantity), expirationDate: (d && d.expirationDate) || '' }];
    }
    return [];
  }

  function lotesAMover(d) {
    const qty = num(d && d.quantity);
    if (!(qty > 0)) return [];
    const cmp = (window && typeof window.fefoCompare === 'function') ? window.fefoCompare : null;
    const lotes = lotesDeDoc(d);
    if (cmp) lotes.sort(cmp);
    const out = [];
    let falta = qty;
    for (const l of lotes) {
      if (falta <= 0) break;
      const usa = Math.min(num(l.quantity), falta);
      if (usa <= 0) continue;
      out.push({
        batch: String(l.batch || 'S/L'),
        used: usa,
        expirationDate: l.expirationDate || '',
        ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}),
        ...(num(l.porCaja) > 0 ? { porCaja: num(l.porCaja) } : {}),
        ...(l.provider ? { provider: l.provider } : {}),
        ...(l.fechaIngreso ? { fechaIngreso: l.fechaIngreso } : {}),
        ...(l.oc ? { oc: l.oc } : {})
      });
      falta -= usa;
    }
    if (falta > 0) out.push({ batch: 'S/L', used: falta, expirationDate: '' });
    return out;
  }

  function juntarLotes(destino, movidos) {
    const arr = (destino || []).map((b) => ({ ...b }));
    (movidos || []).forEach((m) => {
      const q = num(m.used != null ? m.used : m.quantity);
      if (!(q > 0)) return;
      const ex = arr.find((b) => String(b.batch || 'S/L') === String(m.batch || 'S/L') && String(b.expirationDate || '') === String(m.expirationDate || ''));
      if (ex) {
        ex.quantity = num(ex.quantity) + q;
        if (m.fechaIngreso && (!ex.fechaIngreso || String(m.fechaIngreso) < String(ex.fechaIngreso))) ex.fechaIngreso = m.fechaIngreso;
        if (!ex.oc && m.oc) ex.oc = m.oc;
        if (!ex.provider && m.provider) ex.provider = m.provider;
      } else {
        arr.push({
          batch: String(m.batch || 'S/L'),
          quantity: q,
          expirationDate: m.expirationDate || '',
          ...(m.codigoLote ? { codigoLote: m.codigoLote } : {}),
          ...(m.provider ? { provider: m.provider } : {}),
          ...(num(m.porCaja) > 0 ? { porCaja: num(m.porCaja) } : {}),
          ...(m.fechaIngreso ? { fechaIngreso: m.fechaIngreso } : {}),
          ...(m.oc ? { oc: m.oc } : {})
        });
      }
    });
    return arr;
  }

  function esBultoActivoEnBodega(b, nombreBodega) {
    if (!b || typeof b !== 'object') return false;
    if (b.tipo !== 'bulto') return false;
    const est = String(b.estado || '').toUpperCase();
    if (b.anulado === true || ['ANULADO', 'ANULADA', 'VACIA', 'ELIMINADO'].includes(est)) return false;
    const bodAct = limpio(b.bodegaActual || b.bodega || '');
    return !!bodAct && norm(bodAct) === norm(nombreBodega);
  }

  function evaluarPlanConsolidacion(origen, docsInsumos, docsBultos) {
    const oName = limpio(origen && origen.name);
    const destName = limpio(origen && origen.bodegaDestino);
    const items = [];
    const reservas = [];
    const sobregiros = [];
    const cuarentena = [];

    (docsInsumos || []).forEach((entry) => {
      const id = entry.id;
      const d = entry.data || entry;
      if (!fichaActiva(d)) return;
      const q = num(d.quantity);
      const res = num(d.reservado);
      const sg = num(d.sobregiro);
      if (res > 0) {
        const folios = Object.keys(d.reservas || {}).filter((k) => num(d.reservas[k]) > 0);
        reservas.push({ id, nombre: d.name || 'S/N', reservado: res, folios });
      }
      if (sg > 0) {
        sobregiros.push({ id, nombre: d.name || 'S/N', sobregiro: sg });
      }
      if (d.status === 'CUARENTENA' && (q > 0 || res > 0 || sg > 0)) {
        cuarentena.push({ id, nombre: d.name || 'S/N', quantity: q });
      }
      if (q > 0) {
        const lotes = lotesAMover(d);
        items.push({
          id,
          name: d.name || 'S/N',
          codigoSAR: sarDe(d),
          codigoMP: d.codigoMP || '',
          quantity: q,
          lotes,
          controlado: !!d.controlado,
          cuarentena: d.status === 'CUARENTENA',
          bultos: []
        });
      }
    });

    items.sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));

    // Asociar bultos LPN activos en la bodega de recepción
    const bultosActivos = (docsBultos || [])
      .map((x) => (x && x.data ? { docId: x.id, ...x.data } : x))
      .filter((b) => esBultoActivoEnBodega(b, oName));

    const bultosSinItem = [];
    bultosActivos.forEach((b) => {
      const hit = items.find((it) => (b.insumoId && it.id === b.insumoId))
        || items.find((it) => b.codigoSAR && it.codigoSAR && sarDe(b) === it.codigoSAR)
        || items.find((it) => norm(b.nombre) === norm(it.name));
      if (hit) hit.bultos.push(b);
      else bultosSinItem.push(b);
    });

    const totalUnidades = items.reduce((s, it) => s + it.quantity, 0);
    const totalLotes = items.reduce((s, it) => s + it.lotes.length, 0);
    const bloqueado = reservas.length > 0 || sobregiros.length > 0 || cuarentena.length > 0;

    return {
      origen: { id: (origen && origen.id) || '', name: oName },
      destino: { id: (origen && origen.bodegaDestinoId) || '', name: destName },
      items,
      bultosActivos,
      bultosSinItem,
      totalSkus: items.length,
      totalLotes,
      totalUnidades,
      totalBultos: bultosActivos.length,
      bloqueos: { reservas, sobregiros, cuarentena },
      bloqueado
    };
  }

  // ---------------- Consolidación en Firestore (atómica e idempotente) ----------------

  async function resolverRefDestino(F, D, d0, destName, docsDestino) {
    const sar = sarDe(d0);
    const enLista = (pred) => (docsDestino || []).find((x) => { const dx = x.data(); return pred(dx) && fichaDestinoLibre(dx); });
    let hit = sar ? enLista((dx) => sarDe(dx) === sar) : null;
    if (!hit) hit = enLista((dx) => dx.name === d0.name);
    if (!hit && d0.codigoMP) hit = enLista((dx) => dx.codigoMP === d0.codigoMP);
    if (hit) return hit.ref || F.doc(D, 'Insumos', hit.id);

    const base = `tras_${slug(d0.name)}__${slug(destName)}`;
    let ref = F.doc(D, 'Insumos', base);
    for (let n = 2; n < 6; n++) {
      const en = (docsDestino || []).find((y) => y.id === ref.id);
      const dx = en ? en.data() : ((await F.getDoc(ref)).exists() ? (await F.getDoc(ref)).data() : null);
      if (dx && dx.fusionadoEn) { ref = F.doc(D, 'Insumos', dx.fusionadoEn); break; }
      if (!dx || fichaDestinoLibre(dx)) break;
      ref = F.doc(D, 'Insumos', `${base}_${n}`);
    }
    return ref;
  }

  async function listarBultosRecepcion(F, D, nombreBodega) {
    const B = window.SAR_Bultos;
    let todos = null;
    if (B && typeof B.consultarTodosBultos === 'function') {
      todos = await B.consultarTodosBultos({ forzar: true, f: F, db: D });
    } else {
      todos = [];
      const col = F.collection(D, 'Contadores');
      const tamPagina = 3000, maxPaginas = 12, puedePaginar = typeof F.startAfter === 'function';
      let ultimo = null;
      for (let pag = 0; pag < maxPaginas; pag++) {
        const conds = [F.where('tipo', '==', 'bulto')];
        if (ultimo && puedePaginar) conds.push(F.startAfter(ultimo));
        conds.push(F.limit(tamPagina));
        const sn = await F.getDocs(F.query(col, ...conds));
        const docs = Array.isArray(sn && sn.docs) ? sn.docs : (() => { const a = []; if (sn && sn.forEach) sn.forEach(d => a.push(d)); return a; })();
        docs.forEach((docSnap) => todos.push({ id: docSnap.id, ref: docSnap.ref || F.doc(D, 'Contadores', docSnap.id), data: docSnap.data() }));
        if (docs.length < tamPagina || !puedePaginar) break;
        ultimo = docs[docs.length - 1];
      }
    }
    const out = [];
    todos.forEach((item) => {
      const b = item && item.data;
      if (esBultoActivoEnBodega(b, nombreBodega)) out.push({ id: item.id, ref: item.ref || F.doc(D, 'Contadores', item.id), data: b });
    });
    return out;
  }

  async function planificarConsolidacion(origen, ctx) {
    if (!origen || !esRecepcionTransitoria(origen)) {
      throw new Error('La bodega seleccionada no es una bodega de recepción transitoria.');
    }
    const destName = limpio(origen.bodegaDestino);
    if (!destName || norm(destName) === norm(origen.name)) {
      throw new Error('La bodega de recepción no tiene una bodega destino válida.');
    }
    const F = fs(ctx), D = db(ctx);
    const [snIns, bultos, snBod] = await Promise.all([
      F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('location', '==', origen.name), F.limit(LIMITE))),
      listarBultosRecepcion(F, D, origen.name).catch(() => []),
      F.getDocs(F.collection(D, 'Bodegas')).catch(() => null)
    ]);
    let destDoc = null;
    if (snBod) {
      snBod.forEach((ds) => {
        const b = ds.data();
        if (b && norm(b.name) === norm(destName)) destDoc = { id: ds.id, ...b };
      });
    }
    if (snBod && (!destDoc || esArchivada(destDoc))) {
      throw new Error(`La bodega destino "${destName}" no existe o está archivada.`);
    }
    const docsIns = [];
    snIns.forEach((ds) => docsIns.push({ id: ds.id, data: ds.data() }));
    const plan = evaluarPlanConsolidacion(
      { ...origen, bodegaDestinoId: (destDoc && destDoc.id) || origen.bodegaDestinoId || '' },
      docsIns,
      bultos
    );
    plan.truncado = snIns.size >= LIMITE;
    return plan;
  }

  function armarUpdateBulto(bData, origenName, destName, destinoInsumoId, folioCons, usr, ahoraISO) {
    const ubPrev = bData.ubicacionActual || null;
    const histPrev = Array.isArray(bData.historial) ? bData.historial : [];
    const ev = {
      accion: 'TRASLADO',
      de: origenName,
      a: destName,
      ubicacionDe: ubPrev,
      ubicacionA: null,
      ref: folioCons,
      por: usr,
      en: ahoraISO,
      consolidacion: true
    };
    return {
      bodega: destName,
      bodegaActual: destName,
      ubicacionActual: null,
      ...(destinoInsumoId ? { insumoId: destinoInsumoId } : {}),
      historial: histPrev.concat([ev]).slice(-60),
      actualizadoEn: ahoraISO
    };
  }

  async function ejecutarConsolidacion(origen, opc) {
    const o = opc || {};
    if (!esAdmin(o)) {
      const err = new Error('Solo administradores pueden consolidar una bodega de recepción transitoria.');
      err.code = 'sar/sin-permiso';
      throw err;
    }
    const F = fs(o), D = db(o);
    const usr = usuario(o);
    const plan = o.plan || await planificarConsolidacion(origen, o);
    if (plan.bloqueado) {
      const partes = [];
      if (plan.bloqueos.reservas.length) partes.push(`${plan.bloqueos.reservas.length} producto(s) con stock reservado`);
      if (plan.bloqueos.sobregiros.length) partes.push(`${plan.bloqueos.sobregiros.length} producto(s) con sobregiro`);
      if (plan.bloqueos.cuarentena.length) partes.push(`${plan.bloqueos.cuarentena.length} producto(s) en cuarentena`);
      const err = new Error(`No se puede consolidar: ${partes.join(', ')}. Resuélvelos antes de consolidar.`);
      err.code = 'sar/consolidacion-bloqueada';
      err.bloqueos = plan.bloqueos;
      throw err;
    }

    const origenName = plan.origen.name;
    const destName = plan.destino.name;
    const destId = plan.destino.id || '';
    const consolId = limpio(o.consolidacionId) || `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    let folioCons = limpio(o.folio);
    if (!folioCons) {
      try { folioCons = window.SAR_Folio && window.SAR_Folio.siguiente ? await window.SAR_Folio.siguiente('TRA') : `CONS-${consolId.slice(0, 10).toUpperCase()}`; }
      catch (_) { folioCons = `CONS-${consolId.slice(0, 10).toUpperCase()}`; }
    }
    const nota = limpio(o.nota) || `Consolidación desde recepción transitoria ${origenName} hacia ${destName}`;

    // Preleer fichas existentes en bodega destino una sola vez
    const snDest = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('location', '==', destName), F.limit(2000)));
    const docsDest = snDest.docs || [];
    const UA = window && window.SAR_Ubicar;
    const idsAsigMap = UA && UA.idsAsignaciones && plan.items.length
      ? await UA.idsAsignaciones(plan.items.map((x) => x.id)).catch(() => ({}))
      : {};

    let movidos = 0, yaHechos = 0, unidades = 0, bultosReubicados = 0;
    const fallos = [];
    const ahoraISO = new Date().toISOString();

    for (let idx = 0; idx < plan.items.length; idx++) {
      const it = plan.items[idx];
      const refO = F.doc(D, 'Insumos', it.id);
      const idMov = `cons-${consolId}-${it.id}`;
      const refH = F.doc(D, 'Historial_Movimientos', idMov);
      const bultosItem = (it.bultos || []).map((b) => ({
        folio: b.folio,
        ref: F.doc(D, 'Contadores', b.docId || ('bulto-' + b.folio))
      }));
      const idsA = (idsAsigMap && idsAsigMap[it.id]) || [];

      try {
        const snO0 = await F.getDoc(refO);
        if (!snO0.exists()) { fallos.push({ name: it.name, error: 'El producto origen ya no existe.' }); continue; }
        const refD = await resolverRefDestino(F, D, snO0.data(), destName, docsDest);

        const rTx = await F.runTransaction(D, async (tx) => {
          const [snO, snD, snH, snBultos, asgDocs] = await Promise.all([
            tx.get(refO),
            tx.get(refD),
            tx.get(refH),
            Promise.all(bultosItem.map((b) => tx.get(b.ref))),
            idsA.length && UA && UA.leerAsignacionesTx ? UA.leerAsignacionesTx(tx, idsA) : []
          ]);

          if (snH.exists()) return { yaHecho: true, qty: 0, bultos: 0, destinoId: refD.id };
          if (!snO.exists()) throw new Error('El producto origen ya no existe.');
          const dO = snO.data();
          if (num(dO.reservado) > 0) {
            const err = new Error(`«${dO.name}» tiene ${num(dO.reservado)} u. reservadas en actas pendientes.`);
            err.code = 'sar/bloqueo-reserva';
            throw err;
          }
          if (num(dO.sobregiro) > 0) {
            const err = new Error(`«${dO.name}» tiene ${num(dO.sobregiro)} u. de sobregiro activo.`);
            err.code = 'sar/bloqueo-sobregiro';
            throw err;
          }
          if (dO.status === 'CUARENTENA') {
            const err = new Error(`«${dO.name}» está en CUARENTENA.`);
            err.code = 'sar/bloqueo-cuarentena';
            throw err;
          }

          const qty = num(dO.quantity);
          if (!(qty > 0)) return { yaHecho: true, qty: 0, bultos: 0, destinoId: refD.id };

          const movLotes = lotesAMover(dO);
          const dD = snD.exists() ? snD.data() : null;
          const dLim = num((dD && (dD.criticalLimit || dD.stock_minimo)) || dO.criticalLimit || dO.stock_minimo || 50);
          const dLotes = juntarLotes(dD ? lotesDeDoc(dD) : [], movLotes);
          const dQty = num(dD && dD.quantity) + qty;
          const prox = [...dLotes].sort((window && typeof window.fefoCompare === 'function') ? window.fefoCompare : () => 0)[0];

          tx.update(refO, {
            quantity: 0,
            batches: [],
            isCritical: true,
            updatedAt: F.serverTimestamp()
          });

          if (dD) {
            tx.update(refD, {
              quantity: dQty,
              isCritical: dQty <= dLim,
              batches: dLotes,
              batch: prox ? prox.batch : (dD.batch || ''),
              expirationDate: prox && prox.expirationDate ? prox.expirationDate : (dD.expirationDate || ''),
              ...(destId ? { bodegaId: destId } : {}),
              updatedAt: F.serverTimestamp()
            });
          } else {
            const base = { ...dO };
            delete base.sobregiro; delete base.sobregiroDetalle; delete base.provisional;
            delete base.bodegaId; delete base.ubicacionEstante; delete base.status;
            delete base.reservado; delete base.reservas; delete base.estado; delete base.fusionadoEn;
            tx.set(refD, {
              ...base,
              status: 'ACTIVO',
              location: destName,
              bodegaNombre: destName,
              ...(destId ? { bodegaId: destId } : {}),
              quantity: dQty,
              isCritical: dQty <= dLim,
              criticalLimit: dLim,
              batches: dLotes,
              batch: prox ? prox.batch : (dO.batch || ''),
              expirationDate: prox && prox.expirationDate ? prox.expirationDate : (dO.expirationDate || ''),
              updatedAt: F.serverTimestamp()
            });
          }

          // Reubicar bultos LPN activos del producto en la misma transacción (sin crear ni duplicar etiquetas)
          const foliosMovidos = [];
          snBultos.forEach((bs, bi) => {
            if (!bs.exists()) return;
            const bd = bs.data();
            if (!esBultoActivoEnBodega(bd, origenName)) return;
            const upd = armarUpdateBulto(bd, origenName, destName, refD.id, folioCons, usr, ahoraISO);
            tx.update(bultosItem[bi].ref, upd);
            if (bd.folio) foliosMovidos.push(String(bd.folio));
          });

          const ubicA = asgDocs.length && UA && UA.bajarAsignacionesTx
            ? UA.bajarAsignacionesTx(tx, asgDocs, movLotes.map((x) => ({ lote: x.batch, vence: x.expirationDate, q: x.used })), { op: refH.id })
            : [];
          const ubicOri = ubicA.length ? [...new Set(ubicA.map((u) => u.codigo).filter(Boolean))].join(', ') : '';

          const lotesH = movLotes.map((x) => ({
            batch: x.batch, used: x.used, expirationDate: x.expirationDate,
            lote: String(x.batch || 'S/L'), vence: x.expirationDate || '', q: x.used,
            ...(x.fechaIngreso ? { fechaIngreso: x.fechaIngreso } : {}),
            ...(x.oc ? { oc: x.oc } : {})
          }));

          window.SAR_Mov.registrar(tx, {
            ref: refH,
            type: 'traspaso',
            efecto: 'STOCK',
            insumoId: it.id,
            insumoName: dO.name || dO.code || 'S/N',
            delta: 0,
            deltaOrigen: -qty,
            deltaDestino: qty,
            quantity: qty,
            bodegaOrigen: origenName,
            bodegaDestino: destName,
            document: folioCons,
            documento: folioCons,
            batch: movLotes.length === 1 ? String(movLotes[0].batch || 'S/L') : 'MULTI-LOTE',
            lotes: lotesH,
            idInsumoOrigen: it.id,
            idInsumoDestino: refD.id,
            ...(ubicOri ? { ubicacionOrigen: ubicOri } : {}),
            ...(foliosMovidos.length ? { bultos: foliosMovidos.slice(0, 50) } : {}),
            saldoAntes: qty,
            saldoDespues: 0,
            ...(dO.codigoSAR ? { codigoSAR: dO.codigoSAR } : {}),
            ...(destId ? { destinoId: destId } : {}),
            nota,
            observacion: nota,
            idMov,
            user: usr
          });

          return { yaHecho: false, qty, bultos: foliosMovidos.length, destinoId: refD.id, creado: !dD };
        });

        if (rTx.yaHecho) {
          yaHechos++;
        } else {
          movidos++;
          unidades += rTx.qty;
          bultosReubicados += rTx.bultos;
          if (rTx.creado) {
            const snNew = await F.getDoc(refD).catch(() => null);
            if (snNew && snNew.exists()) docsDest.push(snNew);
          }
        }
      } catch (err) {
        fallos.push({ name: it.name, error: (err && err.message) || String(err) });
      }
      if (typeof o.onProgreso === 'function') o.onProgreso(idx + 1, plan.items.length);
    }

    // Reubicar bultos LPN remanentes en la bodega de recepción (ej. asociados a fichas en 0 o sin SKU coincidente)
    if (!fallos.length && plan.bultosSinItem && plan.bultosSinItem.length) {
      for (const b of plan.bultosSinItem) {
        const refB = F.doc(D, 'Contadores', b.docId || ('bulto-' + b.folio));
        try {
          const moved = await F.runTransaction(D, async (tx) => {
            const bs = await tx.get(refB);
            if (!bs.exists()) return false;
            const bd = bs.data();
            if (!esBultoActivoEnBodega(bd, origenName)) return false;
            const matchDest = docsDest.find((x) => {
              const dx = x.data();
              return fichaDestinoLibre(dx) && ((bd.codigoSAR && sarDe(dx) === sarDe(bd)) || norm(dx.name) === norm(bd.nombre));
            });
            const upd = armarUpdateBulto(bd, origenName, destName, matchDest ? matchDest.id : '', folioCons, usr, ahoraISO);
            tx.update(refB, upd);
            return true;
          });
          if (moved) bultosReubicados++;
        } catch (err) {
          fallos.push({ name: `Bulto ${b.folio}`, error: (err && err.message) || String(err) });
        }
      }
      if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) window.SAR_Bultos.invalidarCacheBultos();
    }

    // Verificar si la bodega quedó completamente en 0 (sin stock, sin reservas ni sobregiros)
    let restantesStock = 0, restantesReservas = 0, restantesSobregiros = 0;
    const snPost = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('location', '==', origenName), F.limit(LIMITE)));
    snPost.forEach((ds) => {
      const d = ds.data();
      if (!fichaActiva(d)) return;
      if (num(d.quantity) > 0) restantesStock++;
      if (num(d.reservado) > 0) restantesReservas++;
      if (num(d.sobregiro) > 0) restantesSobregiros++;
    });

    const listaParaArchivar = !fallos.length && restantesStock === 0 && restantesReservas === 0 && restantesSobregiros === 0;
    return {
      consolidacionId: consolId,
      folio: folioCons,
      origen: origenName,
      destino: destName,
      movidos,
      yaHechos,
      unidades,
      bultosReubicados,
      fallos,
      restantesStock,
      restantesReservas,
      restantesSobregiros,
      listaParaArchivar
    };
  }

  async function archivarBodegaRecepcion(origen, opc) {
    const o = opc || {};
    if (!esAdmin(o)) {
      const err = new Error('Solo administradores pueden archivar una bodega de recepción transitoria.');
      err.code = 'sar/sin-permiso';
      throw err;
    }
    if (!origen || !origen.id || !origen.name) throw new Error('Bodega inválida para archivar.');
    const F = fs(o), D = db(o);
    const sn = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('location', '==', origen.name), F.limit(LIMITE)));
    let stock = 0, reservas = 0, sobregiros = 0;
    sn.forEach((ds) => {
      const d = ds.data();
      if (!fichaActiva(d)) return;
      if (num(d.quantity) > 0) stock += num(d.quantity);
      if (num(d.reservado) > 0) reservas += num(d.reservado);
      if (num(d.sobregiro) > 0) sobregiros += num(d.sobregiro);
    });
    if (stock > 0 || reservas > 0 || sobregiros > 0) {
      throw new Error(`No se puede archivar "${origen.name}": todavía mantiene stock (${stock} u.), reservas (${reservas} u.) o sobregiro (${sobregiros} u.).`);
    }
    const usr = usuario(o);
    await F.updateDoc(F.doc(D, 'Bodegas', origen.id), {
      isActive: false,
      archivada: true,
      archivadaEn: F.serverTimestamp(),
      archivadaPor: usr,
      ...(o.consolidacionId ? { consolidacionId: o.consolidacionId } : {}),
      ...(origen.bodegaDestino ? { consolidadaEnDestino: origen.bodegaDestino } : {})
    });
    await cargarBodegas(true, o).catch(() => {});
    return { archivada: true, id: origen.id, name: origen.name };
  }

  // ---------------- Modal de pre-chequeo y consolidación ----------------

  async function abrirModalConsolidar(origen, opc) {
    const o = opc || {};
    if (!esAdmin()) {
      toast('Acceso denegado', 'Solo administradores pueden consolidar una bodega de recepción transitoria.', 'warning');
      return;
    }
    const bod = typeof origen === 'string' ? obtenerPorNombre(origen) : origen;
    if (!bod || !esRecepcionTransitoria(bod)) {
      toast('Consolidación', 'La bodega seleccionada no es una bodega de recepción transitoria.', 'warning');
      return;
    }

    const prevOv = document.getElementById('brt-modal-overlay');
    if (prevOv) prevOv.remove();

    const ov = document.createElement('div');
    ov.id = 'brt-modal-overlay';
    ov.className = 'brt-overlay';
    ov.innerHTML = `<div class="brt-modal" role="dialog" aria-modal="true" aria-label="Consolidar bodega de recepción transitoria">
      <div class="brt-modal__head">
        <div>
          <span class="brt-pill">CONSOLIDACIÓN DE RECEPCIÓN TRANSITORIA</span>
          <h3>Consolidar en ${esc(bod.bodegaDestino || 'Destino')}</h3>
          <p class="brt-modal__sub">Origen: <b>${esc(bod.name)}</b> → Destino: <b>${esc(bod.bodegaDestino || '—')}</b></p>
        </div>
        <button type="button" class="btn btn-icon brt-close" aria-label="Cerrar"><i class="ph ph-x"></i></button>
      </div>
      <div class="brt-modal__body" id="brt-modal-body">
        <p class="act-hint">Analizando existencias, lotes, reservas, sobregiros y bultos LPN activos…</p>
      </div>
      <div class="brt-modal__foot" id="brt-modal-foot">
        <button type="button" class="btn btn-outline brt-close">Cancelar</button>
      </div>
    </div>`;
    document.body.appendChild(ov);
    const cerrar = () => ov.remove();
    ov.querySelectorAll('.brt-close').forEach((b) => b.addEventListener('click', cerrar));

    const bodyEl = ov.querySelector('#brt-modal-body');
    const footEl = ov.querySelector('#brt-modal-foot');

    let plan;
    try {
      plan = await planificarConsolidacion(bod);
    } catch (e) {
      bodyEl.innerHTML = `<div class="brt-alert brt-alert--err"><b>No se pudo preparar la consolidación.</b><p>${esc((e && e.message) || String(e))}</p></div>`;
      return;
    }

    const kpis = `<div class="brt-kpis">
      <div class="brt-kpi"><span>SKUs a transferir</span><strong>${Number(plan.totalSkus)}</strong></div>
      <div class="brt-kpi"><span>Lotes</span><strong>${Number(plan.totalLotes)}</strong></div>
      <div class="brt-kpi"><span>Unidades totales</span><strong>${Number(plan.totalUnidades).toLocaleString('es-CL')}</strong></div>
      <div class="brt-kpi"><span>Bultos LPN a reubicar</span><strong>${Number(plan.totalBultos)}</strong></div>
    </div>`;

    let bloqHtml = '';
    if (plan.bloqueado) {
      const filasBloq = [
        ...plan.bloqueos.reservas.map((r) => `<tr><td>${esc(r.nombre)}</td><td><span class="brt-tag-err">Reservado</span></td><td>${Number(r.reservado)} u. (${esc(r.folios.join(', ') || 'acta pendiente')})</td></tr>`),
        ...plan.bloqueos.sobregiros.map((s) => `<tr><td>${esc(s.nombre)}</td><td><span class="brt-tag-err">Sobregiro</span></td><td>${Number(s.sobregiro)} u. adeudadas</td></tr>`),
        ...plan.bloqueos.cuarentena.map((c) => `<tr><td>${esc(c.nombre)}</td><td><span class="brt-tag-err">Cuarentena</span></td><td>${Number(c.quantity)} u. en cuarentena</td></tr>`)
      ].join('');
      bloqHtml = `<div class="brt-alert brt-alert--err" role="alert">
        <b>Consolidación bloqueada por resguardo de integridad</b>
        <p>Resuelve todas las reservas activas (confirmar o anular actas EMITIDA), sobregiros o cuarentenas en <b>${esc(bod.name)}</b> antes de consolidar.</p>
        <div class="brt-table-wrap"><table class="brt-table"><thead><tr><th>Producto</th><th>Bloqueo</th><th>Detalle</th></tr></thead><tbody>${filasBloq}<!-- guardian-ok: filasBloq escapado con esc() y Number() --></tbody></table></div>
      </div>`;
    }

    const tablaItems = plan.items.length
      ? `<div class="brt-table-wrap"><table class="brt-table"><thead><tr><th>Producto</th><th>Lotes</th><th style="text-align:right;">Unidades</th><th style="text-align:right;">Bultos LPN</th></tr></thead><tbody>
          ${plan.items.map((it) => `<tr><td><b>${esc(it.name)}</b>${it.codigoSAR ? `<small> ${esc(it.codigoSAR)}</small>` : ''}</td><td>${Number(it.lotes.length)}</td><td style="text-align:right;"><b>${Number(it.quantity).toLocaleString('es-CL')}</b></td><td style="text-align:right;">${Number(it.bultos.length)}</td></tr>`).join('')}
        </tbody></table></div>`
      : `<div class="brt-alert brt-alert--ok">La bodega <b>${esc(bod.name)}</b> ya tiene stock 0${plan.totalBultos ? ` y ${Number(plan.totalBultos)} bulto(s) LPN por reubicar` : ''}.</div>`;

    const confirmHtml = !plan.bloqueado
      ? `<label class="brt-check"><input type="checkbox" id="brt-chk-ok"> Confirmo consolidar ${Number(plan.totalUnidades).toLocaleString('es-CL')} u. (${Number(plan.totalSkus)} SKUs) y reubicar ${Number(plan.totalBultos)} bulto(s) LPN desde <b>${esc(bod.name)}</b> hacia <b>${esc(bod.bodegaDestino)}</b>.</label>
         <div id="brt-prog" class="brt-prog" hidden></div>`
      : '';

    bodyEl.innerHTML = `${kpis}${bloqHtml}${tablaItems}${confirmHtml}`;   /* guardian-ok: kpis, bloqHtml, tablaItems y confirmHtml escapados con esc() y Number() */

    const consolId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    footEl.innerHTML = `<button type="button" class="btn btn-outline brt-close">Cancelar</button>
      ${!plan.bloqueado && plan.totalSkus === 0 && plan.totalBultos === 0
        ? `<button type="button" class="btn btn-primary" id="brt-btn-arch-directo">Archivar ${esc(bod.name)}</button>`
        : `<button type="button" class="btn btn-primary" id="brt-btn-run" disabled>Consolidar en ${esc(bod.bodegaDestino)}</button>`}`;
    footEl.querySelectorAll('.brt-close').forEach((b) => b.addEventListener('click', cerrar));

    const btnArchDir = footEl.querySelector('#brt-btn-arch-directo');
    if (btnArchDir) {
      btnArchDir.addEventListener('click', async () => {
        btnArchDir.disabled = true;
        try {
          await archivarBodegaRecepcion(bod);
          toast('Bodega archivada', `"${bod.name}" quedó archivada conservando su historial intacto.`, 'success');
          if (typeof o.onDone === 'function') o.onDone({ archivada: true });
          cerrar();
        } catch (err) {
          toast('No se pudo archivar', (err && err.message) || String(err), 'error');
          btnArchDir.disabled = false;
        }
      });
    }

    const chk = bodyEl.querySelector('#brt-chk-ok');
    const btnRun = footEl.querySelector('#brt-btn-run');
    if (chk && btnRun) {
      chk.addEventListener('change', () => { btnRun.disabled = !chk.checked; });
      btnRun.addEventListener('click', async () => {
        btnRun.disabled = true;
        chk.disabled = true;
        const prog = bodyEl.querySelector('#brt-prog');
        if (prog) { prog.hidden = false; prog.textContent = 'Ejecutando consolidación atómica…'; }
        try {
          const res = await ejecutarConsolidacion(bod, {
            plan,
            consolidacionId: consolId,
            onProgreso: (n, tot) => { if (prog) prog.textContent = `Consolidando SKU ${n} de ${tot}…`; }
          });
          if (res.fallos.length) {
            if (prog) prog.innerHTML = `<span class="brt-tag-err">Consolidación parcial: ${Number(res.movidos)} movidos, ${Number(res.fallos.length)} con error. Puedes reintentar sin duplicar lo ya transferido.</span>`;
            toast('Consolidación parcial', `${res.movidos} SKUs transferidos; ${res.fallos.length} con error.`, 'warning');
            btnRun.disabled = false;
            return;
          }
          if (prog) {
            prog.innerHTML = `<div class="brt-alert brt-alert--ok">
              <b>Consolidación completada (${esc(res.folio)})</b>
              <p>Se transfirieron ${Number(res.movidos)} SKU(s) (${Number(res.unidades).toLocaleString('es-CL')} u.) y se reubicaron ${Number(res.bultosReubicados)} bulto(s) LPN hacia <b>${esc(res.destino)}</b>.</p>
            </div>`;
          }
          toast('Consolidación completada', `${res.unidades} u. y ${res.bultosReubicados} bultos LPN trasladados a ${res.destino}.`, 'success');
          if (typeof o.onDone === 'function') o.onDone(res);
          if (res.listaParaArchivar) {
            footEl.innerHTML = `<button type="button" class="btn btn-outline brt-close">Cerrar sin archivar</button>
              <button type="button" class="btn btn-primary" id="brt-btn-arch-post">Archivar ${esc(bod.name)}</button>`;
            footEl.querySelectorAll('.brt-close').forEach((b) => b.addEventListener('click', cerrar));
            const btnArch = footEl.querySelector('#brt-btn-arch-post');
            if (btnArch) {
              btnArch.addEventListener('click', async () => {
                btnArch.disabled = true;
                try {
                  await archivarBodegaRecepcion(bod, { consolidacionId: res.consolidacionId });
                  toast('Bodega archivada', `"${bod.name}" quedó archivada; su historial en Kardex permanece intacto.`, 'success');
                  if (typeof o.onDone === 'function') o.onDone({ ...res, archivada: true });
                  cerrar();
                } catch (err) {
                  toast('Error al archivar', (err && err.message) || String(err), 'error');
                  btnArch.disabled = false;
                }
              });
            }
          } else {
            footEl.innerHTML = `<button type="button" class="btn btn-primary brt-close">Cerrar</button>`;
            footEl.querySelectorAll('.brt-close').forEach((b) => b.addEventListener('click', cerrar));
          }
        } catch (err) {
          if (prog) prog.innerHTML = `<span class="brt-tag-err">${esc((err && err.message) || String(err))}</span>`;
          toast('Error en consolidación', (err && err.message) || String(err), 'error');
          btnRun.disabled = false;
          chk.disabled = false;
        }
      });
    }
  }

  // ---------------- Creación en lote (v21.353) ----------------
  /* Una «Recepción · X» por cada bodega que la necesite. Id determinista (rec-<slug del destino>): crearla dos veces no duplica.
     Tipos que se sugieren marcados; carro de paro, centros externos y otras recepciones no. */
  const TIPOS_SUGERIDOS = ['principal', 'despacho', 'satelite', 'transitoria', ''];
  const idRecepcion = (destino) => 'rec-' + slug(destino);

  /** Puro: qué bodegas tienen ya su recepción activa y cuáles faltan. → [{destino, destinoId, tipo, nombre, id, existe, sugerida}] */
  function planificarRecepcionesEnLote(bodegas) {
    const l = (Array.isArray(bodegas) ? bodegas : []).filter((b) => b && limpio(b.name || b.nombre));
    const recActivas = l.filter((b) => esRecepcionTransitoria(b) && !esArchivada(b));
    const conRec = new Set(recActivas.map((b) => norm(b.bodegaDestino)));
    const nombresUsados = new Set(l.filter((b) => !esArchivada(b)).map((b) => norm(b.name || b.nombre)));
    const vistos = new Set(), plan = [];
    l.filter((b) => !esRecepcionTransitoria(b) && !esArchivada(b)).forEach((b) => {
      const destino = limpio(b.name || b.nombre), k = norm(destino);
      if (!k || vistos.has(k)) return; vistos.add(k);
      const nombre = nombreSugerido(destino), tipo = String(b.type || '').toLowerCase().trim();
      const existe = conRec.has(k) || nombresUsados.has(norm(nombre));
      plan.push({ destino, destinoId: b.id || '', tipo, encargado: limpio(b.managerName), nombre, id: idRecepcion(destino), existe, sugerida: !existe && TIPOS_SUGERIDOS.includes(tipo) });
    });
    return plan.sort((a, b) => a.destino.localeCompare(b.destino, 'es'));
  }

  /** Crea las recepciones elegidas (solo admin). Cada una en su transacción: si el id ya existe, se omite. → {creadas:[], omitidas:[]} */
  async function crearRecepcionesEnLote(seleccion, opc) {
    const o = opc || {};
    if (!esAdmin(o)) { const e = new Error('Solo administradores pueden crear bodegas.'); e.code = 'sar/sin-permiso'; throw e; }
    const f = fs(o), d = db(o); if (!f || !d) throw new Error('Firestore no está listo.');
    const creadas = [], omitidas = [], usr = usuario(o), ahora = new Date().toISOString();
    for (const it of (Array.isArray(seleccion) ? seleccion : [])) {
      if (!it || it.existe || !limpio(it.destino)) continue;
      const ref = f.doc(d, 'Bodegas', it.id || idRecepcion(it.destino));
      const base = construirDocBodegaRecepcion({ bodegaDestino: it.destino, bodegaDestinoId: it.destinoId, managerName: it.encargado || '' });
      const r = await f.runTransaction(d, async (tx) => {
        const s = await tx.get(ref);
        if (s.exists()) return false;
        tx.set(ref, { ...base, creadoEnLote: true, creadoPor: usr, creadoEnISO: ahora, createdAt: (f.serverTimestamp ? f.serverTimestamp() : ahora) });
        return true;
      });
      (r ? creadas : omitidas).push(base.name);
    }
    if (creadas.length) { try { await cargarBodegas(true, o); } catch (_) { /* la lista se refresca sola */ } }
    return { creadas, omitidas };
  }

  /** Modal: lista las bodegas sin recepción, con casillas (las sugeridas marcadas), y crea las elegidas. */
  async function abrirModalCrearEnLote(opc) {
    const o = opc || {};
    if (!esAdmin(o)) { toast('Acceso denegado', 'Solo administradores pueden crear bodegas.', 'error'); return null; }
    const lista = await cargarBodegas(true, o);
    const plan = planificarRecepcionesEnLote(lista), faltan = plan.filter((p) => !p.existe), tienen = plan.filter((p) => p.existe);
    if (!faltan.length) { toast('Nada que crear', 'Todas las bodegas ya tienen su bodega de recepción transitoria.', 'success'); return { creadas: [], omitidas: [] }; }
    return new Promise((resolve) => {
      const ov = document.createElement('div');
      ov.className = 'sar-conf'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Crear bodegas de recepción');
      const fila = (p, i) => `<label style="display:flex;gap:10px;align-items:flex-start;min-height:44px;padding:8px 4px;border-bottom:1px solid #e2e8f0;cursor:pointer">
          <input type="checkbox" data-i="${i}" ${p.sugerida ? 'checked' : ''} style="margin-top:4px;width:18px;height:18px">
          <span><strong>${esc(p.nombre)}</strong><br><small class="text-muted">Para ${esc(p.destino)}${p.tipo ? ' · ' + esc(p.tipo) : ''}</small></span></label>`;
      ov.innerHTML = `<div class="sar-conf__c" style="text-align:left;align-items:stretch;width:min(560px,94vw)">
          <h3 class="sar-conf__t">Crear bodegas de recepción transitoria</h3>
          <p class="sar-conf__x">Se crea una por bodega, vinculada a ella. Las bodegas existentes no se renombran ni cambian. Lo que ingrese a la recepción queda disponible y no lo absorbe lo adeudado de la bodega principal.</p>
          <div style="max-height:46vh;overflow:auto">${faltan.map(fila).join('') /* guardian-ok: fila() escapa con esc() */}</div>
          ${tienen.length ? `<p class="sar-conf__x" style="font-size:.85rem">Ya tienen la suya: ${tienen.map((p) => esc(p.destino)).join(', ')}.</p>` : ''}
          <div class="sar-conf__b"><button type="button" class="btn btn-secondary" data-a="no">Cancelar</button><button type="button" class="btn btn-primary" data-a="si">Crear seleccionadas</button></div></div>`;
      const cerrar = (v) => { document.removeEventListener('keydown', tecla); ov.remove(); resolve(v); };
      const tecla = (e) => { if (e.key === 'Escape') cerrar(null); };
      document.addEventListener('keydown', tecla);
      ov.addEventListener('click', async (e) => {
        const a = e.target && e.target.closest ? e.target.closest('[data-a]') : null; if (!a) return;
        if (a.dataset.a === 'no') { cerrar(null); return; }
        const sel = [...ov.querySelectorAll('input[data-i]:checked')].map((c) => faltan[Number(c.dataset.i)]);
        if (!sel.length) { toast('Nada seleccionado', 'Marca al menos una bodega.', 'warning'); return; }
        a.disabled = true; a.textContent = 'Creando…';
        try {
          const r = await crearRecepcionesEnLote(sel, o);
          toast('Bodegas de recepción', `${r.creadas.length} creada(s)${r.omitidas.length ? ` · ${r.omitidas.length} ya existían` : ''}.`, 'success');
          cerrar(r);
        } catch (err) { a.disabled = false; a.textContent = 'Crear seleccionadas'; toast('No se pudo crear', (err && err.message) || 'Error al crear.', 'error'); }
      });
      document.body.appendChild(ov);
      const b = ov.querySelector('[data-a="si"]'); if (b && b.focus) b.focus();
    });
  }

  if (document && typeof document.addEventListener === 'function') {
    document.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('#btn-recepcion-lote') : null;
      if (b) { e.preventDefault(); abrirModalCrearEnLote(); }
    });
  }

  /* Busca la bodega de recepción transitoria activa vinculada a una bodega principal. Pura sobre el catálogo en memoria. */
  function recepcionDe(nombrePrincipal) {
    const esObj = nombrePrincipal && typeof nombrePrincipal === 'object';
    const nom = esObj ? (nombrePrincipal.name || nombrePrincipal.nombre || '') : nombrePrincipal;
    const k = norm(nom);
    if (!k) return null;
    const actual = esObj ? nombrePrincipal : obtenerPorNombre(nom);
    if (actual && esRecepcionTransitoria(actual)) return null;
    const idDest = actual && actual.id ? String(actual.id).trim() : (esObj && nombrePrincipal.id ? String(nombrePrincipal.id).trim() : '');
    const fuente = catalogo.length
      ? catalogo
      : (window && Array.isArray(window.__sarBodegasCache) ? window.__sarBodegasCache : []);
    const hit = fuente.find((b) => {
      if (!b || !esRecepcionTransitoria(b) || esArchivada(b)) return false;
      if (norm(b.bodegaDestino || '') === k) return true;
      return !!(idDest && b.bodegaDestinoId && String(b.bodegaDestinoId).trim() === idDest);
    });
    return hit ? { ...hit } : null;
  }

  const api = {
    TIPO,
    TYPE_LOWER,
    textoAvisoDefecto,
    nombreSugerido,
    esRecepcionTransitoria,
    esArchivada,
    construirDocBodegaRecepcion,
    actualizarCatalogo,
    cargarBodegas,
    obtenerPorNombre,
    listarActivas,
    listarPrincipalesActivas,
    avisoDe,
    badgeHtml,
    bannerHtml,
    pintarAvisoEn,
    esBultoActivoEnBodega,
    evaluarPlanConsolidacion,
    planificarConsolidacion,
    ejecutarConsolidacion,
    archivarBodegaRecepcion,
    abrirModalConsolidar,
    idRecepcion,
    planificarRecepcionesEnLote,
    crearRecepcionesEnLote,
    abrirModalCrearEnLote,
    recepcionDe
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (window) window.SAR_BodegaRecepcion = api;
})(typeof window !== 'undefined' ? window : null, typeof document !== 'undefined' ? document : null);
