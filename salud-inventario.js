/* ==========================================================================
   MONITOR DE SALUD DEL INVENTARIO (v21.339) — solo administración · 100% solo lectura
   · Bajo demanda: jamás se ejecuta automáticamente al abrir el Visor ni al entrar a la vista.
   · Solo lectura: no escribe ni muta documentos en Firestore; solo diagnostica y enlaza a los
     módulos correspondientes (Kardex, Reservas, Bultos, Fusión Multi-Bodega, Transferencias).
   · Conserva intacta la API histórica v21.228 (analizar, corregirNombre, asignarBodega, resolverDeuda, limpia).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore;
  const db = () => window.firebaseDb;
  const num = (v) => (isFinite(Number(v)) ? Number(v) : 0);
  const esc = (s) => {
    if (typeof window.escapeHTML === 'function') return window.escapeHTML(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  };
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const limpia = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const usuario = () => (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '';
  const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
  const TRANSITO = 'En tránsito';
  const esVigente = (d) => !!(d && !d.fusionadoEn && String(d.estado || '').toUpperCase() !== 'FUSIONADO' && String(d.status || '').toUpperCase() !== 'FUSIONADO');
  const bodegaDe = (d) => limpia((d && (d.location || d.bodegaNombre || d.ubicacion)) || '') || 'Sin bodega';
  const canonLote = (v) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').toUpperCase() || 'S/L';
  const lotesDe = (d) => (Array.isArray(d && d.batches) && d.batches.length
    ? d.batches
    : (num(d && d.quantity) > 0 ? [{ batch: (d && d.batch) || 'S/L', quantity: num(d && d.quantity), expirationDate: (d && d.expirationDate) || '' }] : []));

  function codigoSARValido(d) {
    if (!d) return '';
    const sar = limpia(d.codigoSAR).toUpperCase();
    if (sar && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(sar)) return sar;
    const alt = limpia(d.code || d.codigo).toUpperCase();
    if (/^SAR-\d+/.test(alt)) return alt;
    return '';
  }

  function numsDe(t) {
    return (String(t || '').toUpperCase().match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', '.')).sort();
  }

  function tokensSignificativos(t) {
    const stop = new Set(['DE', 'LA', 'EL', 'EN', 'CON', 'SIN', 'POR', 'PARA', 'UN', 'UNA', 'ML', 'MG', 'GR', 'CM', 'MM', 'CAJA', 'PAQ', 'UNIDAD', 'UNIDADES']);
    return norm(t).toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !stop.has(w));
  }

  function celdaSegura(v) {
    if (typeof window.SAR_celdaSegura === 'function') return window.SAR_celdaSegura(v);
    if (typeof v === 'number' && isFinite(v)) return String(v);
    const s = String(v == null ? '' : v);
    const limpioTxt = s.replace(/\r?\n/g, ' ');
    return /^[=+\-@\t\r]/.test(limpioTxt) ? "'" + limpioTxt : limpioTxt;
  }

  // ---------------- lógica pura histórica (v21.228, probada en tests/unidad.js) ----------------
  function analizar(insumos, bodegas) {
    insumos = (insumos || []).filter((x) => x && x.data && !x.data.fusionadoEn);
    const B = (bodegas || []).map((b) => ({ id: b.id, nombre: String(b.data.name || b.data.nombre || ''), tipo: b.data.type || '' }));
    const limpias = new Map(); B.forEach((b) => limpias.set(limpia(b.nombre), b));
    const ubic = (d) => String(d.location || d.bodegaNombre || '');
    const conStock = (d) => num(d.quantity) > 0 || lotesDe(d).some((l) => num(l.quantity) > 0);
    const variantes = new Map();
    B.forEach((b) => { if (b.nombre && b.nombre !== limpia(b.nombre)) { const k = limpia(b.nombre); if (!variantes.has(k)) variantes.set(k, new Set()); variantes.get(k).add(b.nombre); } });
    (insumos || []).forEach((x) => ['location', 'bodegaNombre'].forEach((c) => { const v = String(x.data[c] || ''); if (v && v !== limpia(v)) { const k = limpia(v); if (!variantes.has(k)) variantes.set(k, new Set()); variantes.get(k).add(v); } }));
    const nombres = [...variantes.entries()].map(([k, set]) => ({
      nombre: k, formas: [...set], bodega: limpias.get(k) || null,
      productos: (insumos || []).filter((x) => set.has(String(x.data.location || '')) || set.has(String(x.data.bodegaNombre || ''))).length,
      bien: (insumos || []).filter((x) => String(x.data.location || '') === k).length
    }));
    const sinBodega = (insumos || []).filter((x) => !limpia(x.data.location) && conStock(x.data)).map((x) => ({ id: x.id, nombre: x.data.name, cantidad: num(x.data.quantity), sobregiro: num(x.data.sobregiro), sugerida: limpia(x.data.bodegaNombre) }));
    const fuera = (insumos || []).filter((x) => { const u = limpia(ubic(x.data)); return u && u !== TRANSITO && !limpias.has(u) && conStock(x.data); }).map((x) => ({ id: x.id, nombre: x.data.name, bodega: ubic(x.data), cantidad: num(x.data.quantity) }));
    const U = window.SAR_Unificar; const porB = new Map();
    (insumos || []).forEach((x) => { const u = limpia(ubic(x.data)); if (!u || u === TRANSITO) return; if (!porB.has(u)) porB.set(u, []); porB.get(u).push(x); });
    const repetidos = []; if (U && U.detectar) porB.forEach((l, b) => U.detectar(l).forEach((g) => repetidos.push({ bodega: b, grupo: g, stock: g.reduce((t, x) => t + num(x.data.quantity), 0), adeudado: g.reduce((t, x) => t + num(x.data.sobregiro), 0) })));
    repetidos.sort((a, b) => ((b.stock > 0) - (a.stock > 0)) || b.adeudado - a.adeudado);
    const deudas = (insumos || []).filter((x) => num(x.data.sobregiro) > 0 && num(x.data.quantity) > 0).map((x) => ({
      id: x.id, nombre: x.data.name, bodega: ubic(x.data), cantidad: num(x.data.quantity), sobregiro: num(x.data.sobregiro),
      actas: (Array.isArray(x.data.sobregiroDetalle) ? x.data.sobregiroDetalle : []).filter((s) => num(s.qty) > 0).map((s) => `${s.acta}: ${num(s.qty)}`)
    }));
    const lotes = (insumos || []).filter((x) => { const d = x.data; if (!Array.isArray(d.batches) || !d.batches.length) return false; return d.batches.reduce((t, b) => t + num(b.quantity), 0) !== num(d.quantity); }).map((x) => ({ id: x.id, nombre: x.data.name, cantidad: num(x.data.quantity), lotes: x.data.batches.reduce((t, b) => t + num(b.quantity), 0) }));
    const negativos = (insumos || []).filter((x) => num(x.data.quantity) < 0 || (x.data.batches || []).some((b) => num(b.quantity) < 0)).map((x) => ({ id: x.id, nombre: x.data.name, cantidad: num(x.data.quantity) }));
    const total = nombres.length + sinBodega.length + repetidos.length + deudas.length + lotes.length + negativos.length + fuera.length;
    return { nombres, sinBodega, fuera, repetidos, deudas, lotes, negativos, total, bodegas: B.map((b) => limpia(b.nombre)).filter(Boolean).sort() };
  }

  // ---------------- acciones históricas explícitas (v21.228; solo si el admin pulsa corregir) ----------------
  const hist = (tx, datos) => tx.set(fs().doc(fs().collection(db(), 'Historial_Movimientos')), { user: usuario(), date: fs().serverTimestamp(), batch: 'N/A', ...datos });
  async function corregirNombre(caso, paso) {
    const f = fs(); const nuevo = caso.nombre; const formas = caso.formas.filter((v) => v !== nuevo); let n = 0;
    if (caso.bodega && caso.bodega.nombre !== nuevo) await f.updateDoc(f.doc(f.collection(db(), 'Bodegas'), caso.bodega.id), { name: nuevo });
    for (const v of formas) {
      for (const campo of ['location', 'bodegaNombre']) {
        const sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where(campo, '==', v), f.limit(5000)));
        for (const d of sn.docs) {
          if (paso) paso(`Corrigiendo ${++n}: ${String(d.data().name || '').slice(0, 40)}…`);
          const x = d.data();
          await f.updateDoc(d.ref, { ...(String(x.location || '') === v ? { location: nuevo } : {}), ...(String(x.bodegaNombre || '') === v ? { bodegaNombre: nuevo } : {}) });
        }
      }
    }
    await f.setDoc(f.doc(f.collection(db(), 'Historial_Movimientos')), { type: 'RENOMBRE_BODEGA', insumoName: `Bodega: ${formas.map((v) => '«' + v + '»').join(' / ')} → «${nuevo}»`, quantity: 0, origin: formas.join(' / '), dest: nuevo, user: usuario(), date: f.serverTimestamp(), document: 'Salud del inventario', observacion: `Nombre de bodega con espacios de más unificado; ${n} actualización(es) de productos, sin cambio de stock.` }); // guardian-ok: legado v21.228 informativo sin cambio de stock
    return n;
  }
  async function asignarBodega(id, bodega) {
    const f = fs(); const ref = f.doc(f.collection(db(), 'Insumos'), id);
    return f.runTransaction(db(), async (tx) => {
      const sn = await tx.get(ref); if (!sn.exists()) throw new Error('El producto ya no existe.');
      const d = sn.data();
      if (limpia(d.location)) throw new Error(`Ya tiene bodega: ${d.location}.`);
      tx.update(ref, { location: bodega, bodegaNombre: bodega, updatedAt: f.serverTimestamp() });
      hist(tx, { type: 'ASIGNACION_BODEGA', insumoName: d.name, item: d.name, quantity: 0, origin: '(sin bodega)', dest: bodega, idInsumoDestino: id, document: 'Salud del inventario', observacion: `Producto con ${num(d.quantity)} u. sin bodega asignado a ${bodega} (sin cambio de stock).` });
    });
  }
  const esAdmin = () => {
    const rol = String((document && document.body && ((document.body.dataset && document.body.dataset.userRole) || (document.body.getAttribute && document.body.getAttribute('data-user-role')))) || '').toLowerCase().trim();
    return ['admin', 'superadmin', 'administrador', 'global'].includes(rol);
  };
  async function resolverDeuda(id, modo, opc) {
    const o = opc || {};
    if (modo !== 'descontar') {
      if (window.SAR_Saldos && typeof window.SAR_Saldos.rectificarSobregiro === 'function') {
        const res = await window.SAR_Saldos.rectificarSobregiro(id, {
          stockFisicoReal: o.stockFisicoReal != null ? o.stockFisicoReal : null,
          motivo: o.motivo || 'Regularización histórica de sobregiro por conteo físico confirmado en bodega.',
          confirmadoConteo: true,
          idMov: o.idMov,
          rol: o.rol
        });
        return { modo: 'regularizar', unidades: res.sobregiroSaldado, ...res };
      }
      throw new Error('El módulo de saldos (SAR_Saldos.rectificarSobregiro) no está disponible.');
    }
    const f = fs(); const ref = f.doc(f.collection(db(), 'Insumos'), id); const A = window.SAR_ActasEntrega;
    return f.runTransaction(db(), async (tx) => {
      const sn = await tx.get(ref); if (!sn.exists()) throw new Error('El producto ya no existe.');
      const d = sn.data(); const sg = num(d.sobregiro);
      if (!(sg > 0)) throw new Error('Ya no tiene unidades adeudadas.');
      if (!A || !A.cuadrar) throw new Error('Módulo de actas no disponible: recarga la página.');
      const c = A.cuadrar(d); if (!(c.cuadrado > 0)) throw new Error('No hay stock para descontar.');
      const limite = num(d.criticalLimit || d.stock_minimo || 50);
      tx.update(ref, { quantity: c.quantity, batches: c.batches, sobregiro: c.sobregiro, sobregiroDetalle: c.sobregiroDetalle, isCritical: c.quantity <= limite, updatedAt: f.serverTimestamp() });
      c.cubiertas.forEach((cu) => window.SAR_Mov.registrar(tx, { efecto: 'STOCK', insumoId: id, bodegaOrigen: String(d.location || '').trim() || 'Bodega Central', bodegaDestino: 'CONSUMO', user: usuario(), documento: cu.acta, type: 'CUADRE_SOBREGIRO', delta: -num(cu.qty), insumoName: d.name || d.code || 'S/N', quantity: num(cu.qty), batch: 'MULTI-LOTE', idInsumoOrigen: id, document: cu.acta, actaId: cu.acta, observacion: `Salud del inventario: ${cu.qty} u. entregadas con el acta ${cu.acta} sin stock en el sistema se descuentan del stock.` }));
      return { modo, unidades: c.cuadrado };
    });
  }

  // ---------------- Motor puro de diagnóstico WMS v21.339 (100% solo lectura) ----------------
  function normalizarDocs(arr) {
    return (arr || []).map((raw, i) => {
      if (!raw) return null;
      if (typeof raw.data === 'function') return { id: String(raw.id || `doc-${i}`), data: raw.data() || {} };
      if (raw.data && typeof raw.data === 'object') return { id: String(raw.id || raw.data.id || `doc-${i}`), data: raw.data };
      return { id: String(raw.id || `doc-${i}`), data: raw };
    }).filter(Boolean);
  }

  function actasActivasMap(actas) {
    const mapa = new Map();
    normalizarDocs(actas).forEach(({ id, data }) => {
      if (data && data.estado === 'EMITIDA' && data.confirmacion && data.confirmacion.estado === 'PENDIENTE') {
        mapa.set(String(data.numero || id), { id, data });
      }
    });
    return mapa;
  }

  function resolverReservasEnMemoria(insId, d, actasMap) {
    const totalReservado = num(d.reservado);
    const resMap = (d.reservas && typeof d.reservas === 'object') ? d.reservas : {};
    const folios = Object.keys(resMap).filter((k) => num(resMap[k]) > 0);
    const resueltos = new Set();
    let sumResuelto = 0;

    folios.forEach((fol) => {
      const cant = num(resMap[fol]);
      const act = actasMap.get(fol);
      if (act) {
        resueltos.add(fol);
        sumResuelto += cant;
      }
    });

    if (totalReservado > sumResuelto) {
      actasMap.forEach((act, fol) => {
        if (resueltos.has(fol)) return;
        const match = (Array.isArray(act.data.items) ? act.data.items : []).filter((it) => it && it.id === insId);
        if (!match.length) return;
        const q = match.reduce((t, it) => t + (it.reserva && num(it.reserva.qty) > 0 ? num(it.reserva.qty) : (act.data.reservaStock !== false ? num(it.cantidad) : 0)), 0);
        if (q > 0) {
          resueltos.add(fol);
          sumResuelto += q;
        }
      });
    }

    const huerfano = Math.max(0, totalReservado - sumResuelto);
    return { totalReservado, sumResuelto, huerfano, folios: [...new Set([...folios, ...resueltos])] };
  }

  function diagnosticarSalud(entrada, opc) {
    const o = opc || {};
    const insumosTodos = normalizarDocs(entrada && entrada.insumos);
    const insumosVig = insumosTodos.filter((x) => esVigente(x.data));
    const bultosTodos = normalizarDocs(entrada && entrada.bultos);
    const actasMap = actasActivasMap(entrada && entrada.actas);
    const resResueltas = o.reservasResueltas instanceof Map ? o.reservasResueltas : null;

    const todosPorId = new Map(insumosTodos.map((x) => [x.id, x]));
    const vigPorId = new Map(insumosVig.map((x) => [x.id, x]));

    // 1. Cuadre ficha vs lotes
    const fichaVsLotes = [];
    insumosVig.forEach(({ id, data }) => {
      const q = num(data.quantity);
      const batches = Array.isArray(data.batches) ? data.batches : [];
      const hasBatches = batches.length > 0;
      const sumLotes = batches.reduce((t, b) => t + num(b && b.quantity), 0);
      const negLote = batches.some((b) => num(b && b.quantity) < 0);
      if (q < 0 || negLote || (hasBatches && sumLotes !== q)) {
        const sar = codigoSARValido(data) || '#N/A';
        const motivos = [];
        if (q < 0) motivos.push(`quantity negativo (${q})`);
        if (negLote) motivos.push('lote con cantidad negativa');
        if (hasBatches && sumLotes !== q) motivos.push(`stock ficha (${q}) distinto a suma de lotes (${sumLotes})`);
        fichaVsLotes.push({
          categoria: 'FICHA_VS_LOTES',
          severidad: 'CRITICA',
          insumoId: id,
          codigoSAR: sar,
          nombre: limpia(data.name || data.nombre || 'S/N'),
          bodega: bodegaDe(data),
          quantity: q,
          sumaLotes: hasBatches ? sumLotes : q,
          delta: hasBatches ? q - sumLotes : q,
          negativo: q < 0 || negLote,
          motivo: motivos.join(' · ')
        });
      }
    });

    // 2. Reservas huérfanas o descuadradas
    const reservasAnomalas = [];
    const reservasVistas = new Set();
    insumosVig.forEach(({ id, data }) => {
      const resTotal = num(data.reservado);
      const resMap = (data.reservas && typeof data.reservas === 'object') ? data.reservas : {};
      const foliosMap = Object.keys(resMap).filter((k) => num(resMap[k]) > 0);
      const sumaMapa = foliosMap.reduce((t, k) => t + num(resMap[k]), 0);
      const sar = codigoSARValido(data) || '#N/A';
      const nombre = limpia(data.name || data.nombre || 'S/N');
      const bodega = bodegaDe(data);

      if (resTotal < 0) {
        reservasVistas.add(id);
        reservasAnomalas.push({
          categoria: 'RESERVAS', severidad: 'CRITICA', insumoId: id, codigoSAR: sar, nombre, bodega,
          reservado: resTotal, resuelto: 0, huerfano: Math.abs(resTotal), folios: foliosMap,
          motivo: `Stock reservado negativo (${resTotal} u.)`
        });
        return;
      }

      if (resTotal > 0 || foliosMap.length > 0) {
        const ext = resResueltas && resResueltas.get(id);
        const info = ext
          ? {
              totalReservado: resTotal,
              sumResuelto: ext.items.filter((i) => !i.huerfana).reduce((t, i) => t + num(i.cantidad), 0),
              huerfano: ext.items.filter((i) => i.huerfana).reduce((t, i) => t + num(i.cantidad), 0),
              folios: [...new Set([...foliosMap, ...ext.items.map((i) => i.folio).filter(Boolean)])]
            }
          : resolverReservasEnMemoria(id, data, actasMap);

        const motivos = [];
        let sev = 'ALTA';
        if (info.huerfano > 0) {
          sev = 'CRITICA';
          motivos.push(`Reserva sin documento activo: ${info.huerfano} u. huérfana(s) de ${resTotal} u. (auditar)`);
        }
        if (foliosMap.length > 0 && sumaMapa !== resTotal) {
          motivos.push(`Descuadre reservado (${resTotal} u.) vs mapa reservas{} (${sumaMapa} u.)`);
        }
        if (foliosMap.length > 0 && resTotal === 0) {
          motivos.push(`Mapa reservas{} indica ${sumaMapa} u. (${foliosMap.join(', ')}) pero reservado = 0`);
        }
        if (motivos.length) {
          reservasVistas.add(id);
          reservasAnomalas.push({
            categoria: 'RESERVAS', severidad: sev, insumoId: id, codigoSAR: sar, nombre, bodega,
            reservado: resTotal, resuelto: info.sumResuelto, huerfano: info.huerfano, folios: info.folios,
            motivo: motivos.join(' · ')
          });
        }
      }
    });

    // Chequeo inverso desde actas PENDIENTE con reservaStock
    actasMap.forEach((act, folio) => {
      const a = act.data;
      if (a.reservaStock !== true) return;
      (Array.isArray(a.items) ? a.items : []).forEach((it) => {
        if (!it || !it.id || !it.reserva || !(num(it.reserva.qty) > 0)) return;
        const entry = vigPorId.get(it.id);
        const faltaEnFicha = !entry || num(entry.data.reservado) <= 0
          || (entry.data.reservas && Object.keys(entry.data.reservas).length > 0 && !num(entry.data.reservas[folio]));
        if (faltaEnFicha && !reservasVistas.has(it.id)) {
          reservasVistas.add(it.id);
          reservasAnomalas.push({
            categoria: 'RESERVAS',
            severidad: 'ALTA',
            insumoId: it.id,
            codigoSAR: entry ? (codigoSARValido(entry.data) || '#N/A') : '#N/A',
            nombre: limpia((entry && entry.data.name) || it.nombre || 'S/N'),
            bodega: entry ? bodegaDe(entry.data) : limpia(it.bodega || a.bodegaOrigen || 'Sin bodega'),
            reservado: entry ? num(entry.data.reservado) : 0,
            resuelto: 0,
            huerfano: 0,
            folios: [folio],
            motivo: `Acta pendiente ${folio} (${num(it.reserva.qty)} u.) no se refleja en la reserva de la ficha`
          });
        }
      });
    });

    // 3. Bultos LPN (BUL-...) desfasados, huérfanos o con bodega inconsistente
    const bultosLPN = [];
    const acumLote = new Map();
    const esTag = (b) => {
      const B = window.SAR_Bultos;
      if (B && typeof B.esTag === 'function') return B.esTag(b);
      return b.tipo === 'tag-conteo' || /^TAG-/i.test(String(b.folio || b.grupo || ''));
    };

    bultosTodos.forEach(({ id, data: b }) => {
      if (!b || b.anulado || esTag(b) || b.nivel === 'unidad') return;
      const est = String(b.estado || '').toUpperCase();
      if (['VACIA', 'ENTREGADA', 'ANULADA', 'ANULADO'].includes(est)) return;
      const cont = num(b.contenido);
      if (!(cont > 0)) return;
      const folio = limpia(b.folio || id.replace(/^bulto-/, ''));
      const bodLegacy = limpia(b.bodega || '');
      const bodActual = limpia(b.bodegaActual || b.bodega || '');
      const lote = canonLote(b.lote);
      const insTodos = b.insumoId ? todosPorId.get(b.insumoId) : null;
      const insVig = b.insumoId ? vigPorId.get(b.insumoId) : null;

      if (!b.insumoId || !insTodos || !insVig) {
        bultosLPN.push({
          categoria: 'BULTOS_LPN',
          severidad: 'ALTA',
          subtipo: 'HUERFANO',
          folio,
          insumoId: b.insumoId || '',
          codigoSAR: limpia(b.codigoSAR) || '#N/A',
          nombre: limpia(b.nombre || 'S/N'),
          bodega: bodActual || bodLegacy || 'Sin bodega',
          bodegaActual: bodActual,
          lote,
          contenidoBultos: cont,
          stockLote: 0,
          delta: cont,
          motivo: !b.insumoId || !insTodos ? `Bulto ${folio} sin ficha de producto existente` : `Bulto ${folio} apunta a ficha FUSIONADA (${b.insumoId})`
        });
        return;
      }

      const bodFicha = bodegaDe(insVig.data);
      const sar = codigoSARValido(insVig.data) || limpia(b.codigoSAR) || '#N/A';
      if ((bodLegacy && bodActual && norm(bodLegacy) !== norm(bodActual))
        || (bodActual && bodFicha && norm(bodActual) !== norm(bodFicha) && !/^en tr[aá]nsito$/i.test(bodActual))) {
        bultosLPN.push({
          categoria: 'BULTOS_LPN',
          severidad: 'MEDIA',
          subtipo: 'BODEGA_INCONSISTENTE',
          folio,
          insumoId: insVig.id,
          codigoSAR: sar,
          nombre: limpia(insVig.data.name || b.nombre || 'S/N'),
          bodega: bodFicha,
          bodegaActual: bodActual || bodLegacy,
          lote,
          contenidoBultos: cont,
          stockLote: num(insVig.data.quantity),
          delta: cont,
          motivo: `Bodega del bulto (${bodActual || bodLegacy}) difiere de la ficha (${bodFicha})`
        });
      }

      // v21.348: solo las cajas maestras (nivel 1) acumulan en acumLote para evitar doble/triple conteo con subcajas ('interior') o unidades internas (enCaja)
      if (b.nivel === 'interior' || b.nivel === 'unidad' || b.enCaja === true) return;
      const k = `${insVig.id}|${lote}`;
      if (!acumLote.has(k)) acumLote.set(k, { ins: insVig, lote, total: 0, folios: [] });
      const g = acumLote.get(k);
      g.total += cont;
      g.folios.push(folio);
    });

    acumLote.forEach((g) => {
      const d = g.ins.data;
      const lotesF = lotesDe(d);
      const stockLote = lotesF.filter((x) => canonLote(x.batch) === g.lote).reduce((t, x) => t + num(x.quantity), 0);
      // Unidades reservadas por actas aún no confirmadas permanecen físicamente en los bultos de bodega
      const stockFisicoLote = stockLote + Math.max(0, num(d.reservado));
      if (g.total > stockFisicoLote) {
        bultosLPN.push({
          categoria: 'BULTOS_LPN',
          severidad: 'ALTA',
          subtipo: 'EXCEDE_STOCK_LOTE',
          folio: g.folios.join(', '),
          insumoId: g.ins.id,
          codigoSAR: codigoSARValido(d) || '#N/A',
          nombre: limpia(d.name || 'S/N'),
          bodega: bodegaDe(d),
          bodegaActual: bodegaDe(d),
          lote: g.lote,
          contenidoBultos: g.total,
          stockLote: stockFisicoLote,
          delta: g.total - stockFisicoLote,
          motivo: `Saldo en ${g.folios.length} bulto(s) (${g.total} u.) supera stock físico del lote ${g.lote} (${stockFisicoLote} u.)`
        });
      }
    });

    // Índice de productos oficiales SAR-... para chequeos 4 y 5
    const oficialesPorSAR = new Map();
    insumosVig.forEach((x) => {
      const sar = codigoSARValido(x.data);
      if (!sar) return;
      if (!oficialesPorSAR.has(sar)) oficialesPorSAR.set(sar, []);
      oficialesPorSAR.get(sar).push(x);
    });

    // 4. Catálogo #N/A con stock, sobregiro o reservado > 0 + sugerencias SAR-...
    const provisionalesNA = [];
    const maestrosOficiales = [...oficialesPorSAR.entries()].map(([sar, arr]) => {
      const rep = arr[0];
      const nom = limpia(rep.data.name || rep.data.nombre || '');
      const mps = [...new Set(arr.map((x) => limpia(x.data.codigoMP)).filter(Boolean))];
      return { sar, insumoId: rep.id, nombre: nom, mps, nums: numsDe(nom), toks: new Set(tokensSignificativos(nom)) };
    });

    insumosVig.forEach(({ id, data }) => {
      if (codigoSARValido(data)) return;
      const q = num(data.quantity); const sg = num(data.sobregiro); const rv = num(data.reservado);
      if (!(q > 0 || sg > 0 || rv > 0)) return;
      const nombre = limpia(data.name || data.nombre || 'S/N');
      const mp = limpia(data.codigoMP || '');
      const numsO = numsDe(nombre);
      const toksO = tokensSignificativos(nombre);

      const sugeridos = [];
      maestrosOficiales.forEach((of) => {
        if (mp && of.mps.includes(mp)) {
          sugeridos.push({ codigoSAR: of.sar, insumoId: of.insumoId, nombre: of.nombre, razon: `Mismo ID MP (${mp})`, score: 100 });
          return;
        }
        if (numsO.length && of.nums.length && JSON.stringify(numsO) !== JSON.stringify(of.nums)) return;
        const comunes = toksO.filter((t) => of.toks.has(t));
        const minReq = toksO.length >= 2 ? 2 : 1;
        if (comunes.length >= minReq) {
          sugeridos.push({ codigoSAR: of.sar, insumoId: of.insumoId, nombre: of.nombre, razon: 'Coincidencia de descripción', score: comunes.length });
        }
      });
      sugeridos.sort((a, b) => b.score - a.score || a.codigoSAR.localeCompare(b.codigoSAR));

      provisionalesNA.push({
        categoria: 'CATALOGO_NA',
        severidad: 'MEDIA',
        insumoId: id,
        codigoSAR: '#N/A',
        nombre,
        bodega: bodegaDe(data),
        quantity: q,
        sobregiro: sg,
        reservado: rv,
        codigoMP: mp,
        sugeridos: sugeridos.slice(0, 3),
        motivo: `Provisional #N/A con ${q} u. en sistema${sg > 0 ? ` y ${sg} u. en sobregiro` : ''}${rv > 0 ? ` y ${rv} u. reservadas` : ''}`
      });
    });

    // 5. Sobregiros activos con cobertura inter-bodega disponible
    const claveCobertura = (d) => {
      const sar = codigoSARValido(d);
      if (sar) return 'sar:' + sar;
      const mp = limpia(d.codigoMP || '');
      if (mp) return 'mp:' + mp;
      return 'nom:' + norm(d.name || d.nombre || '');
    };
    const porClave = new Map();
    insumosVig.forEach((x) => {
      const k = claveCobertura(x.data);
      if (!porClave.has(k)) porClave.set(k, []);
      porClave.get(k).push(x);
    });

    const sobregirosCobertura = [];
    insumosVig.forEach(({ id, data }) => {
      const sg = num(data.sobregiro);
      if (!(sg > 0)) return;
      const q = num(data.quantity);
      const dispLocal = Math.max(0, q - sg);
      const bodActual = bodegaDe(data);
      const sar = codigoSARValido(data) || '#N/A';
      const hermanos = porClave.get(claveCobertura(data)) || [];
      const coberturaBodegas = [];
      hermanos.forEach((h) => {
        if (h.id === id) return;
        const bodH = bodegaDe(h.data);
        if (norm(bodH) === norm(bodActual)) return;
        const dispH = Math.max(0, num(h.data.quantity) - Math.max(0, num(h.data.sobregiro)));
        if (dispH > 0) coberturaBodegas.push({ insumoId: h.id, bodega: bodH, disponible: dispH });
      });
      coberturaBodegas.sort((a, b) => b.disponible - a.disponible);
      const coberturaTotal = coberturaBodegas.reduce((t, x) => t + x.disponible, 0);
      const puedeCubrir = coberturaTotal > 0;
      const actasSg = (Array.isArray(data.sobregiroDetalle) ? data.sobregiroDetalle : []).filter((s) => num(s.qty) > 0).map((s) => `${s.acta} (${num(s.qty)})`);

      sobregirosCobertura.push({
        categoria: 'SOBREGIRO_COBERTURA',
        severidad: 'ALTA',
        insumoId: id,
        codigoSAR: sar,
        nombre: limpia(data.name || data.nombre || 'S/N'),
        bodega: bodActual,
        sobregiro: sg,
        quantity: q,
        disponibleLocal: dispLocal,
        coberturaTotal,
        coberturaBodegas,
        puedeCubrir,
        actas: actasSg,
        motivo: puedeCubrir
          ? `Sobregiro de ${sg} u. en ${bodActual}; hay ${coberturaTotal} u. disponibles en otras bodegas`
          : `Sobregiro de ${sg} u. en ${bodActual} sin cobertura disponible en otras bodegas`
      });
    });

    const todos = [...fichaVsLotes, ...reservasAnomalas, ...bultosLPN, ...provisionalesNA, ...sobregirosCobertura];
    const resumen = {
      totalHallazgos: todos.length,
      criticos: todos.filter((x) => x.severidad === 'CRITICA').length,
      altos: todos.filter((x) => x.severidad === 'ALTA').length,
      medios: todos.filter((x) => x.severidad === 'MEDIA').length,
      porCategoria: {
        fichaVsLotes: fichaVsLotes.length,
        reservasAnomalas: reservasAnomalas.length,
        bultosLPN: bultosLPN.length,
        provisionalesNA: provisionalesNA.length,
        sobregirosCobertura: sobregirosCobertura.length
      },
      totalInsumosEvaluados: insumosVig.length,
      totalBultosEvaluados: bultosTodos.length,
      ejecutadoEn: new Date().toISOString(),
      soloLectura: true
    };

    const filasExportacion = todos.map((h) => ({
      Categoria: h.categoria,
      Severidad: h.severidad,
      CodigoSAR: h.codigoSAR || '#N/A',
      InsumoId: h.insumoId || '',
      Producto: h.nombre || '',
      Bodega: h.bodega || '',
      FolioBulto: h.folio || (Array.isArray(h.folios) ? h.folios.join(', ') : ''),
      Detalle: h.motivo || ''
    }));

    return {
      fichaVsLotes,
      reservasAnomalas,
      bultosLPN,
      provisionalesNA,
      sobregirosCobertura,
      resumen,
      filasExportacion
    };
  }

  /** Ejecución bajo demanda 100% solo lectura sobre Firestore (reutiliza memoria cuando existe). */
  async function ejecutarDiagnostico(opc) {
    const o = opc || {};
    const f = o.f || fs();
    const D = o.db || db();
    if (!f || !D) throw new Error('Firestore no está disponible.');

    // Reutiliza Insumos ya cargados en memoria si existen (0 lecturas extra en Insumos)
    const memIns = Array.isArray(o.insumos) ? o.insumos
      : (Array.isArray(window.globalInventorySnapshots) && window.globalInventorySnapshots.length ? window.globalInventorySnapshots : null);

    const leerTodosBultosSalud = async () => {
      const B = window.SAR_Bultos;
      if (B && typeof B.consultarTodosBultos === 'function') {
        const items = await B.consultarTodosBultos({ forzar: !!o.forzar, f, db: D });
        return { docs: items };
      }
      const colC = f.collection(D, 'Contadores'), out = [], tamPagina = 3000, maxPaginas = 12, puedePaginar = typeof f.startAfter === 'function';
      let ultimo = null;
      for (let pag = 0; pag < maxPaginas; pag++) {
        const conds = [f.where('tipo', '==', 'bulto')];
        if (ultimo && puedePaginar) conds.push(f.startAfter(ultimo));
        conds.push(f.limit(tamPagina));
        const sn = await f.getDocs(f.query(colC, ...conds));
        const docs = Array.isArray(sn && sn.docs) ? sn.docs : (() => { const a = []; if (sn && sn.forEach) sn.forEach(d => a.push(d)); return a; })();
        out.push(...docs);
        if (docs.length < tamPagina || !puedePaginar) break;
        ultimo = docs[docs.length - 1];
      }
      return { docs: out };
    };
    const reqIns = memIns ? Promise.resolve(null) : f.getDocs(f.query(f.collection(D, 'Insumos'), f.limit(10000)));
    const reqBul = Array.isArray(o.bultos) ? Promise.resolve(null) : leerTodosBultosSalud();
    const reqAct = Array.isArray(o.actas) ? Promise.resolve(null) : f.getDocs(f.query(f.collection(D, 'Actas_Entrega'), f.where('estado', '==', 'EMITIDA'), f.limit(1000)));

    const [snIns, snBul, snAct] = await Promise.all([reqIns, reqBul, reqAct]);
    if (window.SAR_BodegaRecepcion && typeof window.SAR_BodegaRecepcion.cargarBodegas === 'function') {
      await window.SAR_BodegaRecepcion.cargarBodegas(false, { f, db: D }).catch(() => {});
    }
    const insumos = memIns ? normalizarDocs(memIns) : normalizarDocs(snIns && snIns.docs);
    const bultos = Array.isArray(o.bultos) ? normalizarDocs(o.bultos) : normalizarDocs(snBul && snBul.docs);
    const actas = Array.isArray(o.actas) ? normalizarDocs(o.actas) : normalizarDocs(snAct && snAct.docs);

    // Enriquecer reservas vía SAR_Reservas en modo solo lectura si está cargado y hay fichas con reservado > 0
    const reservasResueltas = new Map();
    const R = window.SAR_Reservas;
    if (R && typeof R.resolverReservasFicha === 'function') {
      const conRes = insumos.filter((x) => esVigente(x.data) && num(x.data.reservado) > 0);
      await Promise.all(conRes.map(async (x) => {
        try {
          const r = await R.resolverReservasFicha(x.id, x.data, { f, db: D });
          reservasResueltas.set(x.id, r);
        } catch (_) { /* usa evaluación contra actas */ }
      }));
    }

    return diagnosticarSalud({ insumos, bultos, actas, asignacionesMap: window.__exmAsigMap || null }, { reservasResueltas });
  }

  // ---------------- exportación CSV / Excel (fórmulas neutralizadas) ----------------
  function generarCSV(diag) {
    const filas = (diag && diag.filasExportacion) || [];
    const cab = ['Categoria', 'Severidad', 'CodigoSAR', 'InsumoId', 'Producto', 'Bodega', 'FolioBulto', 'Detalle'];
    const wrap = (v) => '"' + celdaSegura(v).replace(/"/g, '""') + '"';
    const lineas = [cab.join(',')].concat(filas.map((r) => cab.map((k) => wrap(r[k])).join(',')));
    return '\uFEFF' + lineas.join('\r\n');
  }

  function descargarCSV(diag) {
    if (!diag) return;
    const csv = generarCSV(diag);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `salud-inventario-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  function descargarExcel(diag) {
    if (!diag) return;
    const X = window.XLSX;
    if (!X || !X.utils || !X.writeFile) return descargarCSV(diag);
    const res = diag.resumen || {};
    const cat = res.porCategoria || {};
    const hojaRes = [
      { Indicador: 'Fecha diagnóstico', Valor: res.ejecutadoEn || '' },
      { Indicador: 'Modo ejecución', Valor: 'Solo lectura bajo demanda' },
      { Indicador: 'Insumos vigentes evaluados', Valor: num(res.totalInsumosEvaluados) },
      { Indicador: 'Bultos evaluados', Valor: num(res.totalBultosEvaluados) },
      { Indicador: 'Total hallazgos', Valor: num(res.totalHallazgos) },
      { Indicador: 'Críticos', Valor: num(res.criticos) },
      { Indicador: 'Altos', Valor: num(res.altos) },
      { Indicador: 'Medios', Valor: num(res.medios) },
      { Indicador: 'Ficha vs Lotes', Valor: num(cat.fichaVsLotes) },
      { Indicador: 'Reservas huérfanas / descuadradas', Valor: num(cat.reservasAnomalas) },
      { Indicador: 'Bultos LPN desfasados / huérfanos', Valor: num(cat.bultosLPN) },
      { Indicador: 'Provisionales #N/A con stock/sobregiro', Valor: num(cat.provisionalesNA) },
      { Indicador: 'Sobregiros con/sin cobertura inter-bodega', Valor: num(cat.sobregirosCobertura) }
    ];
    const hojaDet = (diag.filasExportacion || []).map((r) => {
      const o = {};
      Object.keys(r).forEach((k) => { o[k] = typeof r[k] === 'number' ? r[k] : celdaSegura(r[k]); });
      return o;
    });
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(hojaRes), 'Resumen');
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(hojaDet.length ? hojaDet : [{ Mensaje: 'Sin hallazgos detectados' }]), 'Hallazgos');
    X.writeFile(wb, `salud-inventario-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  // ---------------- pantalla bajo demanda (cero auto-ejecución y cero escrituras) ----------------
  const rootEl = () => document.getElementById('salud-root') || document.querySelector('#view-salud-inventario #sal-root') || document.getElementById('sal-root');
  let ultimoDiag = null;
  let historialLegacy = null;
  let corriendoDiag = false;
  let corriendoLegacy = false;

  const seccionCard = (titulo, ayuda, items, renderItem) => {
    const n = items.length;
    const body = n ? items.map(renderItem).join('') : '';
    return `<section class="shi-sec${n ? '' : ' shi-sec--ok'}">
      <header>
        <h3>${esc(titulo)}</h3>
        <span class="shi-n">${n ? Number(n) : 'Sin casos'}</span>
      </header>
      <p class="si-v">${esc(ayuda)}</p>
      ${body}<!-- guardian-ok: body armado con esc() y Number() -->
    </section>`;
  };

  function pintarMonitor() {
    const r = rootEl(); if (!r) return;
    const headerHtml = `<div class="si-cab msal-cab">
      <div>
        <h2 class="si-t">Monitor de salud del inventario</h2>
        <p class="si-s">Auditoría bajo demanda y 100% solo lectura. No modifica datos en Firestore al diagnosticar.</p>
      </div>
      <div class="msal-acc">
        <button type="button" class="btn btn-primary" id="sal-btn-diag"${corriendoDiag ? ' disabled' : ''}>
          <i class="ph-bold ph-heartbeat"></i> ${corriendoDiag ? 'Analizando inventario…' : 'Ejecutar diagnóstico de salud'}
        </button>
        ${ultimoDiag ? '<button type="button" class="btn btn-outline btn-sm" id="sal-exp-xlsx">Exportar Excel</button><button type="button" class="btn btn-outline btn-sm" id="sal-exp-csv">Exportar CSV</button>' : ''}
        <button type="button" class="btn btn-outline btn-sm" id="sal-btn-legacy"${corriendoLegacy ? ' disabled' : ''}>Correcciones históricas</button>
      </div>
    </div>`;

    let diagHtml = '';
    if (corriendoDiag) {
      diagHtml = '<div class="msal-estado">Ejecutando lectura diagnóstica en solo lectura sobre Insumos, Bultos LPN y Actas activas…</div>';
    } else if (!ultimoDiag) {
      diagHtml = `<div class="msal-idle">
        <h3>Diagnóstico bajo demanda listo</h3>
        <p>Pulsa <b>Ejecutar diagnóstico de salud</b> para revisar las 5 reglas de integridad sin escribir en la base de datos:</p>
        <ul>
          <li>Cuadre de ficha contra suma de lotes y cantidades negativas.</li>
          <li>Reservas huérfanas o descuadradas respecto de actas por confirmar.</li>
          <li>Bultos LPN (BUL-…) huérfanos, con bodega desfasada o saldo superior al lote.</li>
          <li>Registros provisionales #N/A con stock o sobregiro pendientes de fusión.</li>
          <li>Sobregiros activos con cobertura disponible del mismo código SAR en otras bodegas.</li>
        </ul>
      </div>`;
    } else {
      const res = ultimoDiag.resumen;
      const kpiHtml = `<div class="msal-kpis">
        <div class="msal-kpi"><b>${Number(res.totalHallazgos)}</b><span>Hallazgos totales</span></div>
        <div class="msal-kpi msal-kpi--crit"><b>${Number(res.criticos)}</b><span>Críticos</span></div>
        <div class="msal-kpi msal-kpi--alt"><b>${Number(res.altos)}</b><span>Altos</span></div>
        <div class="msal-kpi msal-kpi--med"><b>${Number(res.medios)}</b><span>Medios</span></div>
        <div class="msal-kpi"><b>${Number(res.totalInsumosEvaluados)}</b><span>Insumos evaluados</span></div>
      </div>`;

      const sec1 = seccionCard(
        '1. Cuadre ficha vs. lotes y negativos',
        'Fichas vigentes donde la cantidad principal difiere de la suma de lotes o presenta valores negativos.',
        ultimoDiag.fichaVsLotes,
        (c, idx) => `<div class="shi-fila">
          <div>
            <b>${esc(c.nombre)}</b> <span class="msal-sev msal-sev--${esc(c.severidad)}">${esc(c.severidad)}</span>
            <small>${esc(c.codigoSAR)} · ${esc(c.bodega)} · ${esc(c.motivo)}</small>
          </div>
          <div class="shi-acc">
            <button type="button" class="btn btn-outline btn-sm" data-msal-kardex="${Number(idx)}">Ver Kardex</button>
          </div>
        </div>`
      );

      const sec2 = seccionCard(
        '2. Reservas huérfanas o descuadradas',
        'Unidades reservadas sin acta activa que las respalde o desfase entre reservado, mapa reservas{} y actas pendientes.',
        ultimoDiag.reservasAnomalas,
        (c, idx) => `<div class="shi-fila">
          <div>
            <b>${esc(c.nombre)}</b> <span class="msal-sev msal-sev--${esc(c.severidad)}">${esc(c.severidad)}</span>
            <small>${esc(c.codigoSAR)} · ${esc(c.bodega)} · ${esc(c.motivo)}</small>
          </div>
          <div class="shi-acc">
            <button type="button" class="btn btn-outline btn-sm" data-msal-res="${Number(idx)}">Ver reservas / Ir al acta</button>
          </div>
        </div>`
      );

      const sec3 = seccionCard(
        '3. Bultos LPN (BUL-…) desfasados o huérfanos',
        'Etiquetas activas asociadas a fichas fusionadas/inexistentes, con bodega distinta a la ficha o saldo por encima del lote.',
        ultimoDiag.bultosLPN,
        (c, idx) => `<div class="shi-fila">
          <div>
            <b>${esc(c.folio)} · ${esc(c.nombre)}</b> <span class="msal-sev msal-sev--${esc(c.severidad)}">${esc(c.severidad)}</span>
            <small>${esc(c.codigoSAR)} · Lote ${esc(c.lote)} · ${esc(c.motivo)}</small>
          </div>
          <div class="shi-acc">
            <button type="button" class="btn btn-outline btn-sm" data-msal-bulto="${Number(idx)}">Abrir Bultos</button>
          </div>
        </div>`
      );

      const sec4 = seccionCard(
        '4. Catálogo provisional #N/A con stock o sobregiro',
        'Fichas sin código SAR oficial que mantienen unidades en sistema, sobregiro o reserva y pueden unificarse.',
        ultimoDiag.provisionalesNA,
        (c, idx) => {
          const sugTxt = (c.sugeridos || []).map((s) => `${s.codigoSAR} (${s.nombre})`).join(' · ');
          return `<div class="shi-fila">
            <div>
              <b>${esc(c.nombre)}</b> <span class="msal-sev msal-sev--${esc(c.severidad)}">${esc(c.severidad)}</span>
              <small>${esc(c.bodega)} · ${esc(c.motivo)}${sugTxt ? ' · Sugerido: ' + esc(sugTxt) : ''}</small>
            </div>
            <div class="shi-acc">
              <button type="button" class="btn btn-primary btn-sm" data-msal-fusion="${Number(idx)}">Ir a Fusión (#N/A → SAR)</button>
            </div>
          </div>`;
        }
      );

      const sec5 = seccionCard(
        '5. Sobregiros activos con cobertura inter-bodega',
        'Fichas con deuda de stock cuya falta puede cubrirse mediante traspaso desde otra bodega con stock disponible del mismo producto.',
        ultimoDiag.sobregirosCobertura,
        (c, idx) => {
          const cobTxt = (c.coberturaBodegas || []).map((b) => `${b.bodega}: ${Number(b.disponible)} u.`).join(', ');
          return `<div class="shi-fila">
            <div>
              <b>${esc(c.nombre)}</b> <span class="msal-sev msal-sev--${esc(c.severidad)}">${esc(c.severidad)}</span>
              <small>${esc(c.codigoSAR)} · ${esc(c.motivo)}${cobTxt ? ' · Cobertura: ' + esc(cobTxt) : ''}</small>
            </div>
            <div class="shi-acc">
              ${esAdmin() ? `<button type="button" class="btn btn-primary btn-sm" data-msal-rect="${Number(idx)}">Rectificar por conteo físico</button>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-msal-cob="${Number(idx)}">${c.puedeCubrir ? 'Ir a Transferencias' : 'Ir a Auditoría'}</button>
            </div>
          </div>`;
        }
      );

      const BR = window.SAR_BodegaRecepcion;
      const recActivas = BR ? BR.listarActivas() : [];
      const recStripHtml = recActivas.length
        ? `<div id="msal-recep-strip">${recActivas.map((b) => BR.bannerHtml(b, { contexto: 'Recepción activa', compacto: true, conAccionConsolidar: true })).join('')}</div>`
        : '';
      diagHtml = `${recStripHtml}<!-- guardian-ok: recStripHtml escapado en SAR_BodegaRecepcion -->
        ${kpiHtml}<!-- guardian-ok: kpiHtml usa Number() -->
        ${sec1}<!-- guardian-ok: sec1 escapado con esc() y Number() -->
        ${sec2}<!-- guardian-ok: sec2 escapado con esc() y Number() -->
        ${sec3}<!-- guardian-ok: sec3 escapado con esc() y Number() -->
        ${sec4}<!-- guardian-ok: sec4 escapado con esc() y Number() -->
        ${sec5}<!-- guardian-ok: sec5 escapado con esc() y Number() -->`;
    }

    let legHtml = '';
    if (historialLegacy) {
      const a = historialLegacy.a;
      const opts = (sel) => a.bodegas.map((b) => `<option${b === sel ? ' selected' : ''}>${esc(b)}</option>`).join('');
      legHtml = `<div class="msal-legacy">
        <h3>Correcciones históricas (nombres, sin bodega y repetidos en la misma bodega)</h3>
        ${seccionCard('Nombres de bodega con espacios de más', 'Una misma bodega escrita con y sin espacio al final.', a.nombres, (c, i) => `<div class="shi-fila"><div><b>${esc(c.nombre)}</b><small>${esc(c.formas.join(', '))} · ${Number(c.productos)} prod.</small></div><button type="button" class="btn btn-primary btn-sm" data-nom="${Number(i)}">Unificar nombre</button></div>`)}
        ${seccionCard('Productos con stock sin bodega', 'Elige dónde están.', a.sinBodega, (c, i) => `<div class="shi-fila"><div><b>${esc(c.nombre)}</b><small>${Number(c.cantidad)} u.</small></div><div class="shi-acc"><select class="si-in shi-sel" data-sb="${Number(i)}">${opts(c.sugerida || 'Bodega CAM')}</select><button type="button" class="btn btn-primary btn-sm" data-asig="${Number(i)}">Asignar</button></div></div>`)}
        ${seccionCard('Productos repetidos en una bodega', 'Mismo nombre o ID MP en una bodega.', a.repetidos, (g, i) => `<div class="shi-fila"><div><b>${esc(g.grupo[0].data.name)}</b><small>${esc(g.bodega)} · ${Number(g.grupo.length)} registros</small></div><button type="button" class="btn btn-primary btn-sm" data-unir="${Number(i)}">Unir en uno</button></div>`)}
        ${seccionCard('Unidades adeudadas con stock disponible', 'Descontar o regularizar.', a.deudas, (c, i) => `<div class="shi-fila"><div><b>${esc(c.nombre)}</b><small>${esc(c.bodega)} · stock ${Number(c.cantidad)} · adeudado ${Number(c.sobregiro)}</small></div><div class="shi-acc"><button type="button" class="btn btn-secondary btn-sm" data-reg="${Number(i)}">Regularizar</button><button type="button" class="btn btn-primary btn-sm" data-desc="${Number(i)}">Descontar ${Number(Math.min(c.sobregiro, c.cantidad))}</button></div></div>`)}
      </div>`;
    }

    r.innerHTML = `<div class="si-wrap si-ancho">${headerHtml}<!-- guardian-ok: headerHtml estático con disabled -->${diagHtml}<!-- guardian-ok: diagHtml escapado con esc() y Number() -->${legHtml}<!-- guardian-ok: legHtml escapado con esc() y Number() --></div>`;

    const btnDiag = r.querySelector('#sal-btn-diag');
    if (btnDiag) btnDiag.onclick = async () => {
      if (corriendoDiag) return;
      corriendoDiag = true;
      pintarMonitor();
      try {
        ultimoDiag = await ejecutarDiagnostico();
      } catch (e) {
        toast('Monitor de salud', (e && e.message) || String(e), 'error');
      } finally {
        corriendoDiag = false;
        pintarMonitor();
      }
    };

    const btnXlsx = r.querySelector('#sal-exp-xlsx');
    if (btnXlsx) btnXlsx.onclick = () => descargarExcel(ultimoDiag);
    const btnCsv = r.querySelector('#sal-exp-csv');
    if (btnCsv) btnCsv.onclick = () => descargarCSV(ultimoDiag);

    const btnLeg = r.querySelector('#sal-btn-legacy');
    if (btnLeg) btnLeg.onclick = async () => {
      if (corriendoLegacy) return;
      corriendoLegacy = true;
      pintarMonitor();
      try {
        const f = fs();
        const [aSnap, bSnap] = await Promise.all([f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(10000))), f.getDocs(f.collection(db(), 'Bodegas'))]);
        const ins = []; const bod = [];
        aSnap.forEach((d) => ins.push({ id: d.id, data: d.data() }));
        bSnap.forEach((d) => bod.push({ id: d.id, data: d.data() }));
        historialLegacy = { a: analizar(ins, bod) };
      } catch (e) {
        toast('Correcciones históricas', (e && e.message) || String(e), 'error');
      } finally {
        corriendoLegacy = false;
        pintarMonitor();
      }
    };

    if (ultimoDiag) {
      r.querySelectorAll('#msal-recep-strip .brt-btn-consolidar').forEach((b) => {
        b.onclick = () => {
          const BR = window.SAR_BodegaRecepcion;
          const bod = BR && BR.obtenerPorNombre(b.dataset.brtNombre || '');
          if (bod && BR) BR.abrirModalConsolidar(bod, { onDone: () => { const bd = rootEl() && rootEl().querySelector('#sal-btn-diag'); if (bd) bd.click(); } });
        };
      });
      r.querySelectorAll('[data-msal-kardex]').forEach((b) => {
        b.onclick = () => {
          const c = ultimoDiag.fichaVsLotes[Number(b.dataset.msalKardex)];
          if (c && typeof window.openKardexModal === 'function') window.openKardexModal(c.insumoId, c.nombre);
        };
      });
      r.querySelectorAll('[data-msal-res]').forEach((b) => {
        b.onclick = () => {
          const c = ultimoDiag.reservasAnomalas[Number(b.dataset.msalRes)];
          if (!c) return;
          if (window.SAR_Reservas && typeof window.SAR_Reservas.abrirModalReservas === 'function') {
            window.SAR_Reservas.abrirModalReservas({ docId: c.insumoId, nombre: c.nombre, bodega: c.bodega });
          } else {
            window.location.hash = 'view-actas-entrega';
          }
        };
      });
      r.querySelectorAll('[data-msal-bulto]').forEach((b) => {
        b.onclick = () => { window.location.hash = 'view-bultos'; };
      });
      r.querySelectorAll('[data-msal-fusion]').forEach((b) => {
        b.onclick = () => {
          window.location.hash = 'view-duplicados';
          if (window.SAR_Fusion && typeof window.SAR_Fusion.abrirAsistenteMultiBodega === 'function') {
            setTimeout(() => window.SAR_Fusion.abrirAsistenteMultiBodega(), 120);
          }
        };
      });
      r.querySelectorAll('[data-msal-cob]').forEach((b) => {
        b.onclick = () => {
          const c = ultimoDiag.sobregirosCobertura[Number(b.dataset.msalCob)];
          window.location.hash = (c && c.puedeCubrir) ? 'view-transferencias' : 'view-auditoria';
        };
      });
      r.querySelectorAll('[data-msal-rect]').forEach((b) => {
        b.onclick = () => {
          const c = ultimoDiag.sobregirosCobertura[Number(b.dataset.msalRect)];
          if (!c || !window.SAR_Saldos || typeof window.SAR_Saldos.abrirModalRectificarSobregiro !== 'function') return;
          window.SAR_Saldos.abrirModalRectificarSobregiro({
            docId: c.insumoId,
            nombre: c.nombre,
            bodega: c.bodega,
            onDone: () => { const bd = rootEl() && rootEl().querySelector('#sal-btn-diag'); if (bd) bd.click(); }
          });
        };
      });
    }

    if (historialLegacy) {
      const a = historialLegacy.a;
      const conf = async (o) => ((window.SAR_Progreso && window.SAR_Progreso.confirmar) ? window.SAR_Progreso.confirmar(o) : window.confirm(String(o.texto || '').replace(/<[^>]+>/g, '')));
      const correr = async (btn, titulo, fn, ok) => {
        btn.disabled = true;
        const p = window.SAR_Progreso ? window.SAR_Progreso.iniciar(titulo, ['Trabajando…']) : null;
        try { const res = await fn(p ? p.paso : null); if (p) p.listo(typeof ok === 'function' ? ok(res) : ok); historialLegacy = null; btnLeg && btnLeg.click(); }
        catch (e) { if (p) p.error(); toast('No se pudo', (e && e.message) || String(e), 'error'); btn.disabled = false; }
      };
      r.querySelectorAll('[data-nom]').forEach((b) => {
        b.onclick = async () => {
          const c = a.nombres[+b.dataset.nom];
          if (await conf({ titulo: 'Unificar nombre de bodega', texto: `Todo lo escrito como ${c.formas.map((v) => '«' + esc(v) + '»').join(', ')} quedará como <b>«${esc(c.nombre)}»</b> (${c.productos} producto(s)).`, si: 'Unificar', no: 'Cancelar' })) {
            correr(b, 'Unificando el nombre de la bodega…', (p) => corregirNombre(c, p), (n) => `${c.nombre}: ${n} producto(s) corregidos`);
          }
        };
      });
      r.querySelectorAll('[data-asig]').forEach((b) => {
        b.onclick = async () => {
          const c = a.sinBodega[+b.dataset.asig]; const bod = r.querySelector(`[data-sb="${b.dataset.asig}"]`).value;
          if (await conf({ titulo: 'Asignar bodega', texto: `<b>${esc(c.nombre)}</b> (${c.cantidad} u.) quedará en <b>${esc(bod)}</b>.`, si: 'Asignar', no: 'Cancelar' })) {
            correr(b, 'Asignando bodega…', () => asignarBodega(c.id, bod), `${c.nombre}: ahora en ${bod}`);
          }
        };
      });
      r.querySelectorAll('[data-unir]').forEach((b) => {
        b.onclick = () => { const g = a.repetidos[+b.dataset.unir]; if (window.SAR_Fusion) window.SAR_Fusion.comparar(g.grupo.map((x) => x.id), () => { historialLegacy = null; pintarMonitor(); }); };
      });
      r.querySelectorAll('[data-desc]').forEach((b) => {
        b.onclick = async () => {
          const c = a.deudas[+b.dataset.desc]; const n = Math.min(c.sobregiro, c.cantidad);
          if (await conf({ titulo: 'Descontar lo adeudado', texto: `<b>${esc(c.nombre)}</b>: se descuentan <b>${n}</b> u. del stock.`, si: 'Descontar', no: 'Cancelar' })) {
            correr(b, 'Descontando lo adeudado…', () => resolverDeuda(c.id, 'descontar'), (x) => `${c.nombre}: ${x.unidades} u. descontadas`);
          }
        };
      });
      r.querySelectorAll('[data-reg]').forEach((b) => {
        b.onclick = async () => {
          const c = a.deudas[+b.dataset.reg];
          if (window.SAR_Saldos && typeof window.SAR_Saldos.abrirModalRectificarSobregiro === 'function') {
            window.SAR_Saldos.abrirModalRectificarSobregiro({
              docId: c.id,
              nombre: c.nombre,
              bodega: c.bodega,
              onDone: () => { historialLegacy = null; if (btnLeg) btnLeg.click(); }
            });
            return;
          }
          if (await conf({ titulo: 'Regularizar lo adeudado', texto: `<b>${esc(c.nombre)}</b>: las ${c.sobregiro} u. adeudadas se dan por saldadas y el stock sigue en ${c.cantidad}.`, si: 'Regularizar', no: 'Cancelar' })) {
            correr(b, 'Regularizando…', () => resolverDeuda(c.id, 'regularizar'), (x) => `${c.nombre}: ${x.unidades} u. regularizadas`);
          }
        };
      });
    }
  }

  /** Abre la pantalla bajo demanda: NO dispara lecturas ni escrituras automáticas. */
  function abrir() {
    pintarMonitor();
  }

  const api = {
    analizar,
    diagnosticarSalud,
    ejecutarDiagnostico,
    generarCSV,
    descargarCSV,
    descargarExcel,
    abrir,
    corregirNombre,
    asignarBodega,
    resolverDeuda,
    limpia,
    _ultimo: () => ultimoDiag
  };
  window.SAR_Salud = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
