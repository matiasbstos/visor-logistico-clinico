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
     exigirBodegaActiva, localizarBodega, redirigirFichasArchivadas, elegirFichaDestino, indexarFichas, leerFichasDeBodega, variantesNombre,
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

  // ---------------- Bodega archivada, nombres con espacios y ficha destino (auditoría B.A.) ----------------

  /** El nombre tal cual, el recortado y el que tiene la ficha de la bodega («Bodega Transitoria » / «Bodega Transitoria»). */
  function variantesNombre(nombre) {
    const crudo = String(nombre == null ? '' : nombre), cat = obtenerPorNombre(crudo);
    return [...new Set([crudo, limpio(crudo), String((cat && cat.name) || '')])].filter((x) => x.trim());
  }

  /** Todas las fichas de Insumos de una bodega (por cada variante del nombre, por páginas y sin duplicar). → {docs, truncado} */
  async function leerFichasDeBodega(F, D, nombre) {
    const vistas = new Map();
    let truncado = false;
    for (const loc of variantesNombre(nombre)) {
      let ultimo = null;
      for (;;) {
        const conds = [F.where('location', '==', loc)];
        if (ultimo) conds.push(F.startAfter(ultimo));
        conds.push(F.limit(LIMITE));
        const sn = await F.getDocs(F.query(F.collection(D, 'Insumos'), ...conds));
        const pagina = [];
        sn.forEach((ds) => pagina.push(ds));
        pagina.forEach((ds) => { if (!vistas.has(ds.id)) vistas.set(ds.id, { id: ds.id, ref: ds.ref || F.doc(D, 'Insumos', ds.id), data: ds.data() }); });
        if (pagina.length < LIMITE) break;
        if (typeof F.startAfter !== 'function') { truncado = true; break; }
        ultimo = pagina[pagina.length - 1];
      }
    }
    return { docs: [...vistas.values()], truncado };
  }

  /** Ubica la ficha de una bodega: por el catálogo en memoria o, si no está cargado, leyendo Bodegas. Con dos del mismo nombre, la activa.
   *  → {ref, id, nombre} o null (nombres sin ficha, como «En tránsito»). */
  async function localizarBodega(destino, ctx) {
    const o = destino && typeof destino === 'object' ? destino : { nombre: destino };
    const F = fs(ctx), D = db(ctx), nombre = limpio(o.nombre || o.name), k = norm(nombre);
    if (!k && !o.id) return null;
    const lista = catalogo.length ? catalogo : await (async () => { const l = []; (await F.getDocs(F.collection(D, 'Bodegas'))).forEach((x) => l.push({ id: x.id, ...(x.data() || {}) })); return l; })();
    const iguales = k ? lista.filter((b) => norm(b.name || b.nombre) === k) : [];
    /* el id manda: con el catálogo en memoria atrasado, una bodega nueva con el nombre de una archivada se rechazaba */
    const b = (o.id ? { id: String(o.id) } : null) || iguales.find((x) => !esArchivada(x)) || iguales[0] || null;
    return b && b.id ? { ref: F.doc(D, 'Bodegas', b.id), id: b.id, nombre } : null;
  }

  function errorArchivada(nombre, bod) {
    const principal = esRecepcionTransitoria(bod) ? limpio(bod.bodegaDestino) : '';
    const e = new Error(`La bodega ${limpio(bod.name) || nombre} está archivada: elige ${principal || 'otra bodega'}.`);
    e.code = 'sar/bodega-archivada';
    return e;
  }

  /** ÚNICA comprobación de «no entra stock a una bodega archivada». Lee la bodega en el momento y lanza sar/bodega-archivada.
   *  destino = nombre | {nombre, id} | lo que devolvió localizarBodega. ctx = {tx?, f?, db?, soloRecepcion?}: con tx, la lectura es parte
   *  de la transacción (va antes de toda escritura). → la bodega ubicada, o null si el nombre no tiene ficha. */
  async function exigirBodegaActiva(destino, ctx) {
    if (!destino) return null;
    const c = ctx || {}, g = destino.ref ? destino : await localizarBodega(destino, c);
    if (!g) return null;
    const s = await (c.tx ? c.tx.get(g.ref) : fs(c).getDoc(g.ref)), b = s.exists() ? s.data() : null;
    if (b && esArchivada(b) && (!c.soloRecepcion || esRecepcionTransitoria(b))) {
      /* sin id, la memoria pudo quedar atrás: se confirma en Bodegas si hay otra activa con ese nombre (fuera de la transacción) */
      if (!c.tx && !destino.ref && !(typeof destino === 'object' && destino.id)) {
        const k = norm(g.nombre); let otra = null;
        (await fs(c).getDocs(fs(c).collection(db(c), 'Bodegas'))).forEach((x) => { const y = x.data() || {}; if (!otra && !esArchivada(y) && norm(y.name || y.nombre) === k) otra = x.id; });
        if (otra) return { ref: fs(c).doc(db(c), 'Bodegas', otra), id: otra, nombre: g.nombre };
      }
      throw errorArchivada(g.nombre, b);
    }
    return g;
  }

  const compacto = (t) => norm(t).replace(/[^a-z0-9]+/g, '');
  const digitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');

  /** Índice de fichas [{id, ref, data}] por código SAR, ID MP y nombre: evita comparar cada producto con toda la bodega. */
  function indexarFichas(fichas) {
    const claves = new Map(), porId = new Map();
    const clavesDe = (d) => {
      const s = sarDe(d), mp = digitos(d.codigoMP);
      return [s && 's:' + s, mp && 'm:' + mp, ...[d.name, ...(Array.isArray(d.nombresAnteriores) ? d.nombresAnteriores : [])].map((n) => compacto(n) && 'n:' + compacto(n))].filter(Boolean);
    };
    const idx = {
      porId,
      agregar(x) { porId.set(x.id, x); clavesDe(x.data || {}).forEach((k) => { if (!claves.has(k)) claves.set(k, []); claves.get(k).push(x); }); },
      posibles(d) { return [...new Set(clavesDe({ ...d, nombresAnteriores: [] }).flatMap((k) => claves.get(k) || []))]; }
    };
    (fichas || []).forEach(idx.agregar);
    return idx;
  }

  /** Puro: la ficha de la bodega destino que ES el mismo producto que d0, o null. Criterio de buscar-ficha.js: el ID de Mercado Público es
   *  compartido y solo vale si además el nombre coincide o se parece; tallas o medidas distintas nunca. Sin ese módulo: mismo código SAR o
   *  mismo nombre normalizado. Nunca una en cuarentena ni fusionada; con repetidas, la que no adeuda y con más stock. */
  function elegirFichaDestino(d0, fichas) {
    const idx = fichas && fichas.posibles ? fichas : indexarFichas(fichas);
    const libres = idx.posibles(d0).filter((x) => fichaDestinoLibre(x.data)), sar = sarDe(d0);
    const BF = window && window.SAR_BuscarFicha;
    let pool;
    if (BF && BF.candidatos) {
      const porId = new Map(libres.map((x) => [x.id, x]));
      pool = BF.candidatos(libres.map((x) => ({ ...x.data, id: x.id, codigoSAR: sarDe(x.data) })), { nombre: d0.name, codigoSAR: sar, codigoMP: d0.codigoMP })
        .filter((c) => c.exacta).map((c) => ({ x: porId.get(c.id), mismoSar: c.nivel === 0, mismo: c.nivel === 0 || c.porNombre }));
    } else {
      pool = libres.map((x) => ({ x, mismoSar: !!sar && sarDe(x.data) === sar, mismo: compacto(x.data.name) === compacto(d0.name) })).filter((c) => c.mismoSar || c.mismo)
        .map((c) => ({ ...c, mismo: true }));
    }
    /* si una tiene el mismo código SAR, no compite otra con un código SAR distinto */
    if (pool.some((c) => c.mismoSar)) pool = pool.filter((c) => c.mismoSar || !sarDe(c.x.data));
    pool.sort((a, b) => (b.mismo - a.mismo) || ((num(a.x.data.sobregiro) > 0) - (num(b.x.data.sobregiro) > 0)) || (b.mismoSar - a.mismoSar) || (num(b.x.data.quantity) - num(a.x.data.quantity)));
    return pool.length ? pool[0].x : null;
  }

  /** Lo que vuelve a una ficha de una recepción ARCHIVADA (devolución de préstamo, anulación de acta) entra a la ficha equivalente de su
   *  bodega principal. FUERA de la transacción. → Map(id → {id, redirigida, desde?, hacia?, error?}); el error lo lanza quien llama si
   *  todavía tiene algo que devolver. */
  async function redirigirFichasArchivadas(ids, ctx) {
    const F = fs(ctx), D = db(ctx), out = new Map(), indices = new Map();
    for (const id of [...new Set((ids || []).filter(Boolean))]) {
      const s = await F.getDoc(F.doc(D, 'Insumos', id)), d = s.exists() ? s.data() : null;
      const g = d && await localizarBodega(d.location || d.bodegaNombre, ctx), bs = g && await F.getDoc(g.ref), b = bs && bs.exists() ? bs.data() : null;
      if (!b || !esArchivada(b) || !esRecepcionTransitoria(b)) { out.set(id, { id, redirigida: false }); continue; }
      const desde = limpio(b.name), hacia = limpio(b.bodegaDestino);
      try {
        await exigirBodegaActiva(hacia, ctx);
        if (!indices.has(hacia)) indices.set(hacia, indexarFichas((await leerFichasDeBodega(F, D, hacia)).docs));
        const x = elegirFichaDestino(d, indices.get(hacia));
        if (!x) { const e = new Error(`«${d.name || id}» salió de ${desde}, que está archivada, y en ${hacia} no hay una ficha del mismo producto. Crea o reactiva ese producto en ${hacia} y vuelve a intentarlo.`); e.code = 'sar/bodega-archivada'; throw e; }
        out.set(id, { id: x.id, redirigida: true, desde, hacia });
      } catch (error) { out.set(id, { id, redirigida: false, desde, hacia, error }); }
    }
    return out;
  }

  const textoDeuda = (producto, adeuda, principal) => `«${producto}» adeuda ${adeuda} u. en ${principal}. Rectifica lo adeudado de ${producto} en ${principal} (Auditoría → Contable o Salud del inventario) y vuelve a consolidar.`;

  function esBultoActivoEnBodega(b, nombreBodega) {
    if (!b || typeof b !== 'object') return false;
    if (b.tipo !== 'bulto') return false;
    const est = String(b.estado || '').toUpperCase();
    if (b.anulado === true || ['ANULADO', 'ANULADA', 'VACIA', 'ELIMINADO', 'ENTREGADA'].includes(est)) return false;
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
    const deudaDestino = [];   /* lo llena planificarConsolidacion, que lee la bodega principal */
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
      bloqueos: { reservas, sobregiros, cuarentena, deudaDestino },
      bloqueado
    };
  }

  // ---------------- Consolidación en Firestore (atómica e idempotente) ----------------

  /** Sigue una cadena de fusiones (máx. 6 saltos, como SAR_Fusion.seguir) hasta la ficha vigente. → {id, data} o null */
  async function seguirFusion(id, data, leer) {
    for (let i = 0; i < 6 && data; i++) {
      if (!data.fusionadoEn) return { id, data };
      id = data.fusionadoEn;
      data = await leer(id);
    }
    return null;
  }

  /** Id de la ficha de la principal que recibe d0: el mismo producto o, si no hay, el id fijo tras_… (o el siguiente libre). */
  async function resolverIdDestino(d0, destName, idx, leerDoc) {
    const hit = elegirFichaDestino(d0, idx);
    if (hit) return hit.id;
    const leer = async (id) => (idx.porId.has(id) ? idx.porId.get(id).data : leerDoc(id));
    const sirve = (d) => fichaDestinoLibre(d) && (!d.location || norm(d.location) === norm(destName));
    const base = `tras_${slug(d0.name)}__${slug(destName)}`;
    for (let n = 1; n < 20; n++) {
      const id = n === 1 ? base : `${base}_${n}`, dx = await leer(id);
      if (!dx) return id;
      const v = await seguirFusion(id, dx, leer);
      /* una ficha unida lleva a la que quedó; una vigente solo sirve si es el mismo producto */
      if (v && sirve(v.data) && (v.id !== id || elegirFichaDestino(d0, [v]))) return v.id;
    }
    throw new Error(`No hay una ficha libre de «${d0.name}» en ${destName}: revisa las fichas en cuarentena o unidas.`);
  }

  async function resolverRefDestino(F, D, d0, destName, idx) {
    return F.doc(D, 'Insumos', await resolverIdDestino(d0, destName, idx, async (id) => { const s = await F.getDoc(F.doc(D, 'Insumos', id)); return s.exists() ? s.data() : null; }));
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
    const [lecOrigen, bultos, snBod] = await Promise.all([
      leerFichasDeBodega(F, D, origen.name),
      listarBultosRecepcion(F, D, origen.name).catch((e) => { throw new Error(`No se pudieron leer los bultos de ${limpio(origen.name)}: no se consolida para no dejar etiquetas sin bodega. Revisa la conexión y vuelve a intentarlo. (${(e && e.message) || e})`); }),
      F.getDocs(F.collection(D, 'Bodegas')).catch(() => null)
    ]);
    let destDoc = null;
    if (snBod) {
      snBod.forEach((ds) => {
        const b = ds.data();
        /* con dos del mismo nombre, la activa */
        if (b && norm(b.name) === norm(destName) && (!destDoc || (esArchivada(destDoc) && !esArchivada(b)))) destDoc = { id: ds.id, ...b };
      });
    }
    if (snBod && (!destDoc || esArchivada(destDoc))) {
      throw new Error(`La bodega destino "${destName}" no existe o está archivada.`);
    }
    const plan = evaluarPlanConsolidacion(
      { ...origen, bodegaDestinoId: (destDoc && destDoc.id) || origen.bodegaDestinoId || '' },
      lecOrigen.docs,
      bultos
    );
    plan.truncado = lecOrigen.truncado;
    /* nombre tal como está en la ficha de la principal: sus productos pueden tenerlo con espacios de más */
    plan.destino.nombreFicha = (destDoc && destDoc.name) || destName;
    if (plan.items.length) {
      const idx = indexarFichas((await leerFichasDeBodega(F, D, plan.destino.nombreFicha)).docs), porId = new Map(lecOrigen.docs.map((x) => [x.id, x.data]));
      for (const it of plan.items) {
        /* solo con lo ya leído: si la ficha se resuelve recién al ejecutar, lo revisa la transacción */
        const x = idx.porId.get(await resolverIdDestino(porId.get(it.id), destName, idx, async () => null));
        const adeuda = num(x && x.data.sobregiro);
        if (adeuda > 0) plan.bloqueos.deudaDestino.push({ id: it.id, destinoId: x.id, nombre: it.name, sobregiro: adeuda, mensaje: textoDeuda(it.name, adeuda, destName) });
      }
      /* lo adeudado en la principal se queda en la recepción y el resto sí pasa; solo bloquea si no queda nada más que mover */
      const conDeuda = new Set(plan.bloqueos.deudaDestino.map((x) => x.id));
      if (conDeuda.size) {
        plan.omitidos = plan.items.filter((it) => conDeuda.has(it.id));
        plan.items = plan.items.filter((it) => !conDeuda.has(it.id));
        if (!plan.items.length) { plan.items = plan.omitidos; plan.omitidos = []; plan.bloqueado = true; }
        else {
          plan.totalSkus = plan.items.length;
          plan.totalLotes = plan.items.reduce((s, it) => s + it.lotes.length, 0);
          plan.totalUnidades = plan.items.reduce((s, it) => s + it.quantity, 0);
          plan.totalBultos = plan.items.reduce((s, it) => s + it.bultos.length, 0) + plan.bultosSinItem.length;
        }
      }
    }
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
    /* El plan aprobado dice QUÉ productos se mueven; bultos y bloqueos se releen al ejecutar (pudo entrar mercadería después de abrir la ventana) */
    const fresco = await planificarConsolidacion(origen, o);
    let plan = fresco;
    if (o.plan) {
      const frescos = new Map(fresco.items.map((x) => [x.id, x]));
      const quedan = new Set((fresco.omitidos || []).map((x) => x.id));   /* pudo aparecer deuda después de abrir la ventana */
      plan = { ...fresco, items: o.plan.items.filter((x) => !quedan.has(x.id)).map((x) => ({ ...x, bultos: (frescos.get(x.id) || { bultos: [] }).bultos })) };
    }
    if (plan.bloqueado) {
      const partes = [];
      if (plan.bloqueos.reservas.length) partes.push(`${plan.bloqueos.reservas.length} producto(s) con stock reservado`);
      if (plan.bloqueos.sobregiros.length) partes.push(`${plan.bloqueos.sobregiros.length} producto(s) con sobregiro`);
      if (plan.bloqueos.cuarentena.length) partes.push(`${plan.bloqueos.cuarentena.length} producto(s) en cuarentena`);
      const deudas = plan.bloqueos.deudaDestino.map((x) => x.mensaje);
      const err = new Error([partes.length ? `No se puede consolidar: ${partes.join(', ')}. Resuélvelos antes de consolidar.` : '', ...deudas].filter(Boolean).join(' '));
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
    const idxDest = indexarFichas((await leerFichasDeBodega(F, D, plan.destino.nombreFicha)).docs);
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
        const refD = await resolverRefDestino(F, D, snO0.data(), destName, idxDest);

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
          /* la ficha destino pudo cambiar desde que se eligió */
          if (dD && !fichaDestinoLibre(dD)) {
            const err = new Error(`La ficha de «${dD.name || dO.name}» en ${destName} quedó en cuarentena o se unió con otra mientras se consolidaba: vuelve a consolidar.`);
            err.code = 'sar/destino-cambio';
            throw err;
          }
          if (dD && num(dD.sobregiro) > 0) {
            const err = new Error(textoDeuda(dD.name || dO.name, num(dD.sobregiro), destName));
            err.code = 'sar/consolidacion-bloqueada';
            throw err;
          }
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

          /* la ficha de la recepción queda en 0: también todo lo que tenía asignado a sus ubicaciones (mismos campos que ubicar.js) */
          asgDocs.forEach((a) => tx.update(a.ref, { cantidad: 0, ultimaOp: refH.id, actualizadoPor: usr, actualizadoEn: ahoraISO }));
          const ubicOri = [...new Set(asgDocs.map((a) => a.codigo).filter(Boolean))].join(', ');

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
            if (snNew && snNew.exists()) idxDest.agregar({ id: refD.id, ref: refD, data: snNew.data() });
          }
        }
      } catch (err) {
        fallos.push({ name: it.name, error: (err && err.message) || String(err), ...(err && err.code ? { code: err.code } : {}) });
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
            const matchDest = elegirFichaDestino({ name: bd.nombre, codigoSAR: bd.codigoSAR }, idxDest);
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

    // Verificar si la bodega quedó completamente en 0 (sin stock, reservas, sobregiros ni bultos)
    const resto = await restosDeRecepcion(F, D, origenName);
    const restantesStock = resto.conStock, restantesReservas = resto.conReserva, restantesSobregiros = resto.conSobregiro, restantesBultos = resto.bultos;
    const listaParaArchivar = !fallos.length && !resto.truncado && !restantesStock && !restantesReservas && !restantesSobregiros && !restantesBultos;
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
      restantesBultos,
      listaParaArchivar
    };
  }

  /** Lo que todavía queda en la recepción (cuenta fichas y suma unidades). sinBultos: no lee las etiquetas. */
  async function restosDeRecepcion(F, D, nombre, sinBultos) {
    const [lec, bultos] = await Promise.all([leerFichasDeBodega(F, D, nombre), sinBultos ? [] : listarBultosRecepcion(F, D, nombre)]);
    const r = { stock: 0, reservas: 0, sobregiros: 0, conStock: 0, conReserva: 0, conSobregiro: 0, bultos: bultos.length, truncado: lec.truncado };
    lec.docs.forEach(({ data: d }) => {
      if (!fichaActiva(d)) return;
      if (num(d.quantity) > 0) { r.stock += num(d.quantity); r.conStock++; }
      if (num(d.reservado) > 0) { r.reservas += num(d.reservado); r.conReserva++; }
      if (num(d.sobregiro) > 0) { r.sobregiros += num(d.sobregiro); r.conSobregiro++; }
    });
    return r;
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
    const revisar = (r) => {
      if (r.truncado) throw new Error(`No se puede archivar "${origen.name}": tiene demasiados productos y no se alcanzaron a leer todos.`);
      if (r.stock > 0 || r.reservas > 0 || r.sobregiros > 0) {
        throw new Error(`No se puede archivar "${origen.name}": todavía mantiene stock (${r.stock} u.), reservas (${r.reservas} u.) o sobregiro (${r.sobregiros} u.).`);
      }
      if (r.bultos > 0) throw new Error(`No se puede archivar "${origen.name}": todavía tiene ${r.bultos} bulto(s) con etiqueta activa. Consolida de nuevo para reubicarlos.`);
    };
    revisar(await restosDeRecepcion(F, D, origen.name));
    const usr = usuario(o);
    await F.updateDoc(F.doc(D, 'Bodegas', origen.id), {
      isActive: false,
      archivada: true,
      archivadaEn: F.serverTimestamp(),
      archivadaPor: usr,
      ...(o.consolidacionId ? { consolidacionId: o.consolidacionId } : {}),
      ...(origen.bodegaDestino ? { consolidadaEnDestino: origen.bodegaDestino } : {})
    });
    /* un ingreso que se confirmó justo antes de archivar: se reabre y se avisa (los que vienen después ya la leen archivada) */
    try { revisar(await restosDeRecepcion(F, D, origen.name, true)); }
    catch (e) { await F.updateDoc(F.doc(D, 'Bodegas', origen.id), { isActive: true, archivada: false }); throw e; }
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
        ...plan.bloqueos.cuarentena.map((c) => `<tr><td>${esc(c.nombre)}</td><td><span class="brt-tag-err">Cuarentena</span></td><td>${Number(c.quantity)} u. en cuarentena</td></tr>`),
        ...plan.bloqueos.deudaDestino.map((x) => `<tr><td>${esc(x.nombre)}</td><td><span class="brt-tag-err">Adeudado en ${esc(bod.bodegaDestino)}</span></td><td>${esc(x.mensaje)}</td></tr>`)
      ].join('');
      bloqHtml = `<div class="brt-alert brt-alert--err" role="alert">
        <b>Consolidación bloqueada por resguardo de integridad</b>
        <p>${plan.bloqueos.reservas.length || plan.bloqueos.sobregiros.length || plan.bloqueos.cuarentena.length ? `Resuelve todas las reservas activas (confirmar o anular actas EMITIDA), sobregiros o cuarentenas en <b>${esc(bod.name)}</b> antes de consolidar.` : `Lo adeudado en <b>${esc(bod.bodegaDestino)}</b> absorbería este stock y no quedaría disponible.`}</p>
        <div class="brt-table-wrap"><table class="brt-table"><thead><tr><th>Producto</th><th>Bloqueo</th><th>Detalle</th></tr></thead><tbody>${filasBloq}<!-- guardian-ok: filasBloq escapado con esc() y Number() --></tbody></table></div>
      </div>`;
    }

    if (!plan.bloqueado && (plan.omitidos || []).length) {
      bloqHtml = `<div class="brt-alert brt-alert--err" role="note">
        <b>${Number(plan.omitidos.length)} producto(s) se quedan en ${esc(bod.name)}</b>
        <p>Están adeudados en <b>${esc(bod.bodegaDestino)}</b>: si pasaran, la deuda absorbería ese stock. Rectifica lo adeudado (Auditoría → Contable o Salud del inventario) y vuelve a consolidar. El resto sí se puede consolidar ahora.</p>
        <div class="brt-table-wrap"><table class="brt-table"><thead><tr><th>Producto</th><th>Quedan</th><th>Adeudado</th></tr></thead><tbody>${plan.bloqueos.deudaDestino.map((x) => `<tr><td>${esc(x.nombre)}</td><td>${Number((plan.omitidos.find((it) => it.id === x.id) || {}).quantity || 0).toLocaleString('es-CL')} u.</td><td>${Number(x.sobregiro).toLocaleString('es-CL')} u.</td></tr>`).join('')}</tbody></table></div>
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
            if (prog) prog.innerHTML = `<span class="brt-tag-err">Consolidación parcial: ${Number(res.movidos)} movidos, ${Number(res.fallos.length)} con error. Puedes reintentar sin duplicar lo ya transferido.</span><ul class="act-hint">${res.fallos.slice(0, 8).map((x) => `<li><b>${esc(x.name)}</b>: ${esc(x.error)}</li>`).join('')}</ul>`;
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

  /** Puro: qué bodegas tienen ya su recepción activa y cuáles faltan. → [{destino, destinoId, tipo, nombre, id, existe, reactivar, sugerida}].
      reactivar: su rec-<slug> ya existe pero está archivada (no se marca sola: alguien la archivó a propósito). */
  function planificarRecepcionesEnLote(bodegas) {
    const l = (Array.isArray(bodegas) ? bodegas : []).filter((b) => b && limpio(b.name || b.nombre));
    const recActivas = l.filter((b) => esRecepcionTransitoria(b) && !esArchivada(b));
    const conRec = new Set(recActivas.map((b) => norm(b.bodegaDestino)));
    const nombresUsados = new Set(l.filter((b) => !esArchivada(b)).map((b) => norm(b.name || b.nombre)));
    const idsArchivados = new Set(l.filter((b) => esRecepcionTransitoria(b) && esArchivada(b)).map((b) => b.id));
    const vistos = new Set(), plan = [];
    l.filter((b) => !esRecepcionTransitoria(b) && !esArchivada(b)).forEach((b) => {
      const destino = limpio(b.name || b.nombre), k = norm(destino);
      if (!k || vistos.has(k)) return; vistos.add(k);
      const nombre = nombreSugerido(destino), tipo = String(b.type || '').toLowerCase().trim();
      const existe = conRec.has(k) || nombresUsados.has(norm(nombre));
      const id = idRecepcion(destino), reactivar = !existe && idsArchivados.has(id);
      plan.push({ destino, destinoId: b.id || '', tipo, encargado: limpio(b.managerName), nombre, id, existe, reactivar, sugerida: !existe && !reactivar && TIPOS_SUGERIDOS.includes(tipo) });
    });
    return plan.sort((a, b) => a.destino.localeCompare(b.destino, 'es'));
  }

  /** Crea las recepciones elegidas (solo admin). Cada una en su transacción: si el id ya existe activa, se omite; si está archivada y la persona
      eligió «Reactivar» (it.reactivar), se activa la misma. → {creadas:[], reactivadas:[], omitidas:[]} */
  async function crearRecepcionesEnLote(seleccion, opc) {
    const o = opc || {};
    if (!esAdmin(o)) { const e = new Error('Solo administradores pueden crear bodegas.'); e.code = 'sar/sin-permiso'; throw e; }
    const f = fs(o), d = db(o); if (!f || !d) throw new Error('Firestore no está listo.');
    const creadas = [], reactivadas = [], omitidas = [], usr = usuario(o), ahora = new Date().toISOString();
    for (const it of (Array.isArray(seleccion) ? seleccion : [])) {
      if (!it || it.existe || !limpio(it.destino)) continue;
      const ref = f.doc(d, 'Bodegas', it.id || idRecepcion(it.destino));
      const base = construirDocBodegaRecepcion({ bodegaDestino: it.destino, bodegaDestinoId: it.destinoId, managerName: it.encargado || '' });
      const r = await f.runTransaction(d, async (tx) => {
        const s = await tx.get(ref);
        if (s.exists()) {
          if (!it.reactivar || !esRecepcionTransitoria(s.data()) || !esArchivada(s.data())) return omitidas;
          tx.update(ref, { isActive: true, archivada: false, reactivadaPor: usr, reactivadaEnISO: ahora });
          return reactivadas;
        }
        tx.set(ref, { ...base, creadoEnLote: true, creadoPor: usr, creadoEnISO: ahora, createdAt: (f.serverTimestamp ? f.serverTimestamp() : ahora) });
        return creadas;
      });
      r.push(base.name);
    }
    if (creadas.length || reactivadas.length) { try { await cargarBodegas(true, o); } catch (_) { /* la lista se refresca sola */ } }
    return { creadas, reactivadas, omitidas };
  }

  /** Modal: lista las bodegas sin recepción, con casillas (las sugeridas marcadas), y crea las elegidas. */
  async function abrirModalCrearEnLote(opc) {
    const o = opc || {};
    if (!esAdmin(o)) { toast('Acceso denegado', 'Solo administradores pueden crear bodegas.', 'error'); return null; }
    const lista = await cargarBodegas(true, o);
    const plan = planificarRecepcionesEnLote(lista), faltan = plan.filter((p) => !p.existe), tienen = plan.filter((p) => p.existe);
    if (!faltan.length) { toast('Nada que crear', 'Todas las bodegas ya tienen su bodega de recepción transitoria.', 'success'); return { creadas: [], reactivadas: [], omitidas: [] }; }
    return new Promise((resolve) => {
      const ov = document.createElement('div');
      ov.className = 'sar-conf'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Crear bodegas de recepción');
      const fila = (p, i) => `<label style="display:flex;gap:10px;align-items:flex-start;min-height:44px;padding:8px 4px;border-bottom:1px solid #e2e8f0;cursor:pointer">
          <input type="checkbox" data-i="${i}" ${p.sugerida ? 'checked' : ''} style="margin-top:4px;width:18px;height:18px">
          <span><strong>${esc((p.reactivar ? 'Reactivar ' : '') + p.nombre)}</strong><br><small class="text-muted">${esc(p.reactivar ? 'Está archivada: se vuelve a activar la misma. ' : '')}Para ${esc(p.destino)}${p.tipo ? ' · ' + esc(p.tipo) : ''}</small></span></label>`;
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
          toast('Bodegas de recepción', `${r.creadas.length} creada(s)${r.reactivadas.length ? ` · ${r.reactivadas.length} reactivada(s)` : ''}${r.omitidas.length ? ` · ${r.omitidas.length} ya existían` : ''}.`, 'success');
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
    variantesNombre,
    leerFichasDeBodega,
    localizarBodega,
    exigirBodegaActiva,
    indexarFichas,
    elegirFichaDestino,
    resolverIdDestino,
    listarBultosRecepcion,
    redirigirFichasArchivadas,
    idRecepcion,
    planificarRecepcionesEnLote,
    crearRecepcionesEnLote,
    abrirModalCrearEnLote,
    recepcionDe
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (window) window.SAR_BodegaRecepcion = api;
})(typeof window !== 'undefined' ? window : null, typeof document !== 'undefined' ? document : null);
