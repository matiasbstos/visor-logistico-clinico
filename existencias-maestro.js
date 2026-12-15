/* ==========================================================================
   EXISTENCIAS: VISTA UNIFICADA POR PRODUCTO MAESTRO (Bloque 1 WMS)
   window.SAR_ExistenciasMaestro

   Agrupa en memoria las fichas vigentes de `Insumos` (una por Bodega) en
   UNA fila por producto maestro, preservando intacta cada ficha física, su
   bodega y sus lotes (nunca mueve ni consolida stock entre bodegas).
   - Excluye siempre documentos con estado/status 'FUSIONADO' o fusionadoEn.
   - Precision matematica: disponibleTotal = suma(disponible de cada bodega),
     para que un sobregiro en una bodega no oculte disponible de otra.
   - Desglose FEFO / FIFO por (Bodega + Lote) con ubicacion, fechaIngreso,
     proveedor, Contable, Disponible y toggle de saldos en cero.
   ========================================================================== */
(function (window) {
  'use strict';
  if (window.SAR_ExistenciasMaestro && window.SAR_ExistenciasMaestro._instancia) {
    if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_ExistenciasMaestro;
    return;
  }

  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const limpio = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const canonLote = (raw) => {
    const E = window.SAR_ExistBusq;
    if (E && typeof E.canonLote === 'function') return E.canonLote(raw);
    return String(raw == null ? '' : raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  };

  /** Excluye siempre documentos fusionados, incluso cuando se muestran ceros. */
  function esVigente(d) {
    if (!d || typeof d !== 'object') return false;
    if (d.fusionadoEn) return false;
    if (String(d.estado || '').toUpperCase().trim() === 'FUSIONADO') return false;
    if (String(d.status || '').toUpperCase().trim() === 'FUSIONADO') return false;
    return true;
  }

  function nombreDe(d) {
    return limpio(d.descripcion || d.nombre || d.name) || 'Sin nombre';
  }

  function bodegaDe(d) {
    return limpio(d.location || d.bodegaNombre || d.ubicacion) || 'Bodega Central';
  }

  function codigoSARDe(d) {
    if (!d) return '';
    const sar = limpio(d.codigoSAR).toUpperCase();
    if (sar && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(sar)) return sar;
    const alt = limpio(d.code || d.codigo).toUpperCase();
    if (/^SAR-\d+/.test(alt)) return alt;
    return '';
  }

  function saldosDeFicha(d) {
    d = d || {};
    const enSistema = num(d.quantity !== undefined ? d.quantity : d.cantidad);
    const sobregiro = Math.max(0, num(d.sobregiro));
    const reservado = Math.max(0, num(d.reservado));
    const contable = enSistema - sobregiro;
    const disponible = Math.max(0, contable);
    const fisico = enSistema + reservado;
    const unitPrice = d.costo_unitario !== undefined
      ? num(d.costo_unitario)
      : num(d.precio != null ? d.precio : d.unitPrice);
    const criticalLimit = d.stock_minimo !== undefined
      ? num(d.stock_minimo)
      : (d.criticalLimit !== undefined ? num(d.criticalLimit) : (d.criticalStock !== undefined ? num(d.criticalStock) : 50));
    return { enSistema, sobregiro, reservado, contable, disponible, fisico, unitPrice, criticalLimit: criticalLimit > 0 ? criticalLimit : 50 };
  }

  function parseFechaMs(v) {
    if (!v || v === 'N/A' || v === '---') return null;
    if (typeof v === 'number' && isFinite(v)) {
      if (v > 1e11) return v;
      return Math.round((v - 25569) * 86400 * 1000);
    }
    if (typeof v === 'object') {
      if (typeof v.toMillis === 'function') return v.toMillis();
      if (typeof v.toDate === 'function') return v.toDate().getTime();
      if (typeof v.seconds === 'number') return v.seconds * 1000;
    }
    const s = String(v).trim();
    if (!s) return null;
    if (window.SAR_Utils && typeof window.SAR_Utils.parseDate === 'function') {
      const d = window.SAR_Utils.parseDate(s);
      if (d && !isNaN(d.getTime())) return d.getTime();
    }
    let iso = s;
    const mDMY = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
    if (mDMY) iso = `${mDMY[3]}-${mDMY[2].padStart(2, '0')}-${mDMY[1].padStart(2, '0')}T12:00:00`;
    else if (/^\d{4}-\d{2}$/.test(s)) iso = `${s}-28T12:00:00`;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) iso = `${s}T12:00:00`;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d.getTime();
  }

  function tsMs(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    if (typeof v === 'number' && isFinite(v)) return v;
    const p = Date.parse(v);
    return isNaN(p) ? 0 : p;
  }

  function normalizarDoc(x, idx) {
    if (!x) return null;
    const d = typeof x.data === 'function' ? x.data() : (x.data && typeof x.data === 'object' ? x.data : x);
    if (!esVigente(d)) return null;
    const id = x.id || d.id || `doc-${idx}`;
    return { id: String(id), data: d };
  }

  function coincideCategoria(d, catFilter) {
    if (!catFilter || catFilter === 'all') return true;
    const cat = String(d.categoria || d.category || 'General');
    if (catFilter === 'Insumo Médico') return cat.toLowerCase().includes('insumo');
    if (catFilter === 'Medicamento') return cat.toLowerCase().includes('medicamento');
    return norm(cat) === norm(catFilter);
  }

  function coincideUbicacion(d, locFilter) {
    if (!locFilter || locFilter === 'all' || String(locFilter).startsWith('Bandeja')) return true;
    return norm(bodegaDe(d)) === norm(locFilter);
  }

  function coincideTextoFicha(f, searchText) {
    const d = f.data;
    const name = nombreDe(d).toLowerCase();
    const code = String(d.code || d.codigo || d.codigoSAR || '').toLowerCase();
    const mp = String(d.codigoMP || '').toLowerCase();
    const aliasMod = window.SAR_AliasInsumos;
    const coincideAlias = aliasMod && typeof aliasMod.coincideBusqueda === 'function'
      ? aliasMod.coincideBusqueda({ ...d, name: nombreDe(d), code }, searchText)
      : false;
    if (coincideAlias) return true;
    if (name.includes(searchText) || code.includes(searchText) || mp.includes(searchText)) return true;
    if (Array.isArray(d.aliases) && d.aliases.some(a => norm(a).includes(norm(searchText)))) return true;
    if (Array.isArray(d.nombresAnteriores) && d.nombresAnteriores.some(a => norm(a).includes(norm(searchText)))) return true;
    if (window.SAR_IdProducto && typeof window.SAR_IdProducto.coincide === 'function' && window.SAR_IdProducto.coincide(name, searchText)) return true;
    return false;
  }

  function lotesDeFichaRaw(f) {
    const d = f.data || {};
    if (Array.isArray(d.batches) && d.batches.length) {
      return d.batches.map(b => ({
        batch: String((b && b.batch) || 'S/L').trim() || 'S/L',
        quantity: num(b && b.quantity),
        expirationDate: (b && b.expirationDate) || '',
        provider: limpio(b && b.provider),
        fechaIngreso: limpio((b && (b.fechaIngreso || b.fechaLlegada)) || ''),
        oc: limpio(b && b.oc),
        codigoLote: limpio(b && b.codigoLote)
      }));
    }
    return [{
      batch: String(d.lote || d.batch || 'S/L').trim() || 'S/L',
      quantity: f.enSistema,
      expirationDate: d.vencimiento || d.fechaVencimiento || d.expirationDate || '',
      provider: limpio(d.provider),
      fechaIngreso: limpio(d.fechaIngreso || d.fechaLlegada || ''),
      oc: limpio(d.ultimaOC),
      codigoLote: ''
    }];
  }

  function resolverUbicacionFila(f, lote, asignacionesMap) {
    const lista = asignacionesMap && typeof asignacionesMap.get === 'function' ? asignacionesMap.get(f.id) : null;
    const kLote = canonLote(lote);
    if (Array.isArray(lista) && lista.length) {
      const exactos = lista.filter(a => num(a.cantidad) > 0 && canonLote(a.lote) === kLote);
      const generales = lista.filter(a => num(a.cantidad) > 0 && (!a.lote || canonLote(a.lote) === 'SL'));
      const usados = exactos.length ? exactos : (kLote === 'SL' ? generales : []);
      if (usados.length) {
        const codigo = usados.map(a => a.codigo + (usados.length > 1 ? ` (${Math.floor(num(a.cantidad))})` : '')).join(', ');
        const ruta = usados.map(a => (a.ruta || a.codigo) + ': ' + Math.floor(num(a.cantidad)) + ' u.').join(' | ');
        return { texto: codigo, ruta, asignada: true };
      }
    }
    const est = limpio(f.data && f.data.ubicacionEstante);
    if (est) return { texto: est, ruta: est, asignada: true };
    return { texto: 'Sin asignar', ruta: '', asignada: false };
  }

  /**
   * Construye la subtabla ordenada FEFO -> FIFO por (Bodega + Lote) de un producto maestro.
   * Por defecto oculta filas en 0 salvo que opts.incluirCeros === true.
   */
  function construirDesglose(grupo, opts) {
    const o = opts || {};
    const incluirCeros = !!o.incluirCeros;
    const asignacionesMap = o.asignacionesMap || null;
    const llegadasMap = o.llegadasMap || null;
    const A = window.SAR_LotesAlertas || null;
    const rows = [];

    (grupo && grupo.fichas ? grupo.fichas : []).forEach(f => {
      if (!esVigente(f.data)) return;
      const lotes = lotesDeFichaRaw(f).map(b => {
        const vMs = parseFechaMs(b.expirationDate);
        const kLote = canonLote(b.batch) || 'SL';
        const lleg = llegadasMap && typeof llegadasMap.get === 'function' ? llegadasMap.get(kLote) : null;
        const fechaIng = b.fechaIngreso || (lleg && lleg.fechaISO) || '';
        const iMs = parseFechaMs(fechaIng);
        const provRaw = b.provider && !/^s\/?i$/i.test(b.provider) ? b.provider
          : (f.data.provider && !/^s\/?i$/i.test(limpio(f.data.provider)) ? limpio(f.data.provider) : ((lleg && lleg.proveedor) || ''));
        return {
          ...b,
          venceMs: vMs == null ? Infinity : vMs,
          ingresoMs: iMs == null ? Infinity : iMs,
          fechaIngreso: fechaIng,
          oc: b.oc || (lleg && lleg.oc) || '',
          proveedor: provRaw || '—'
        };
      });

      // Orden FEFO -> FIFO dentro de la bodega antes de asignar el sobregiro
      lotes.sort((a, b) => (a.venceMs - b.venceMs) || (a.ingresoMs - b.ingresoMs) || String(a.batch).localeCompare(String(b.batch), 'es'));

      let remSg = Math.max(0, num(f.sobregiro));
      const sgPorFila = new Array(lotes.length).fill(0);
      for (let i = 0; i < lotes.length && remSg > 0; i++) {
        const q = Math.max(0, num(lotes[i].quantity));
        if (q > 0) {
          const usa = Math.min(remSg, q);
          sgPorFila[i] = usa;
          remSg -= usa;
        }
      }
      if (remSg > 0 && lotes.length > 0) sgPorFila[0] += remSg;

      lotes.forEach((b, i) => {
        const sg = sgPorFila[i];
        const cant = num(b.quantity);
        const contable = cant - sg;
        const disponible = Math.max(0, contable);
        const docReservado = num(f.reservado);
        const docBloqueoTotal = num(f.disponible) <= 0 && docReservado > 0;
        const docDispParcial = num(f.disponible) > 0 && docReservado > 0;
        const enCero = cant <= 0 && contable === 0 && disponible === 0;
        const ub = resolverUbicacionFila(f, b.batch, asignacionesMap);
        let alerta = null;
        if (A && typeof A.parseFecha === 'function') {
          const dExp = A.parseFecha(b.expirationDate);
          if (dExp) {
            const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
            const dias = Math.ceil((dExp - hoy) / 86400000);
            const u = A.DIAS_URGENTE || 30, p = A.DIAS_PRECAUCION || 90;
            const nivel = dias < 0 ? 'vencido' : dias <= u ? 'urgente' : dias <= p ? 'precaucion' : 'ok';
            const texto = typeof A.etiqueta === 'function' ? A.etiqueta({ nivel, dias }) : '';
            alerta = { nivel, dias, texto };
          } else {
            alerta = { nivel: 'sin_fecha', dias: null, texto: '' };
          }
        }
        rows.push({
          docId: f.id,
          bodega: f.bodega,
          ubicacion: ub.texto,
          ubicacionRuta: ub.ruta,
          ubicacionAsignada: ub.asignada,
          lote: b.batch || 'S/L',
          codigoLote: b.codigoLote || '',
          vencimiento: b.expirationDate && b.expirationDate !== 'N/A' ? b.expirationDate : '',
          venceMs: b.venceMs,
          fechaIngreso: b.fechaIngreso,
          ingresoMs: b.ingresoMs,
          oc: b.oc || '',
          proveedor: b.proveedor,
          cantidad: cant,
          sobregiro: sg,
          contable,
          disponible,
          reservado: i === 0 ? docReservado : 0,
          docReservado,
          bloqueoTotal: docBloqueoTotal,
          disponibilidadParcial: docDispParcial,
          enCero,
          alerta
        });
      });
    });

    rows.sort((a, b) =>
      (a.enCero ? 1 : 0) - (b.enCero ? 1 : 0)
      || (a.venceMs - b.venceMs)
      || (a.ingresoMs - b.ingresoMs)
      || String(a.bodega).localeCompare(String(b.bodega), 'es')
      || String(a.lote).localeCompare(String(b.lote), 'es')
    );

    const visibles = incluirCeros ? rows : rows.filter(r => !r.enCero);
    const totalActivos = rows.filter(r => !r.enCero).length;
    const totalCeros = rows.length - totalActivos;
    return { todas: rows, visibles, totalActivos, totalCeros };
  }

  function elegirNombreMaestro(fichas) {
    const ordenadas = fichas.slice().sort((a, b) => {
      const sa = codigoSARDe(a.data) ? 1 : 0, sb = codigoSARDe(b.data) ? 1 : 0;
      if (sb !== sa) return sb - sa;
      const pa = a.data.provisional ? 1 : 0, pb = b.data.provisional ? 1 : 0;
      if (pa !== pb) return pa - pb;
      if (b.disponible !== a.disponible) return b.disponible - a.disponible;
      return b.enSistema - a.enSistema;
    });
    return nombreDe(ordenadas[0].data);
  }

  /**
   * Agrupa fichas de Insumos en 1 fila por producto maestro respetando filtros activos.
   * opts = { locFilter, catFilter, statFilter, searchText, modoBus, existBusq }
   */
  function agrupar(docs, opts) {
    const o = opts || {};
    const locFilter = o.locFilter || 'all';
    const catFilter = o.catFilter || 'all';
    const statFilter = o.statFilter || 'all';
    const searchText = String(o.searchText || '').toLowerCase().trim();
    const modoBus = o.modoBus || 'nombre';
    const existBusq = o.existBusq || window.SAR_ExistBusq || null;

    const vigentes = [];
    (docs || []).forEach((raw, idx) => {
      const n = normalizarDoc(raw, idx);
      if (n) vigentes.push(n);
    });

    // Indice auxiliar: nombre exacto -> codigoSAR unico (nunca agrupa variantes de nombre distintas)
    const sarPorNombre = new Map();
    vigentes.forEach(({ data }) => {
      const nm = norm(nombreDe(data));
      const sar = codigoSARDe(data);
      if (!nm || !sar) return;
      if (!sarPorNombre.has(nm)) sarPorNombre.set(nm, sar);
      else if (sarPorNombre.get(nm) !== sar) sarPorNombre.set(nm, null);
    });

    const gruposMap = new Map();
    vigentes.forEach(({ id, data }) => {
      if (!coincideUbicacion(data, locFilter)) return;
      if (!coincideCategoria(data, catFilter)) return;

      const nom = nombreDe(data);
      const nomNorm = norm(nom);
      const sarDirecto = codigoSARDe(data);
      const sarUnico = sarDirecto || (sarPorNombre.get(nomNorm) || '');
      const pmId = limpio(data.productoMaestroId);
      const clave = sarUnico ? ('sar:' + sarUnico) : (pmId ? ('pm:' + pmId) : ('nom:' + nomNorm));

      const s = saldosDeFicha(data);
      const ficha = {
        id,
        bodega: bodegaDe(data),
        data,
        ...s,
        bloqueoTotal: s.disponible <= 0 && s.reservado > 0,
        disponibilidadParcial: s.disponible > 0 && s.reservado > 0,
        updatedAtMs: tsMs(data.updatedAt || data.actualizado || data.fechaActualizacion)
      };

      if (!gruposMap.has(clave)) {
        gruposMap.set(clave, {
          clave,
          codigoSAR: sarUnico || '#N/A',
          fichas: []
        });
      }
      gruposMap.get(clave).fichas.push(ficha);
    });

    const resultado = [];
    const A = window.SAR_LotesAlertas || null;

    gruposMap.forEach(g => {
      g.fichas.sort((a, b) => (b.disponible - a.disponible) || (b.enSistema - a.enSistema) || a.bodega.localeCompare(b.bodega, 'es'));

      const enSistemaTotal = g.fichas.reduce((t, f) => t + f.enSistema, 0);
      const sobregiroTotal = g.fichas.reduce((t, f) => t + f.sobregiro, 0);
      const reservadoTotal = g.fichas.reduce((t, f) => t + f.reservado, 0);
      const contableTotal = g.fichas.reduce((t, f) => t + f.contable, 0);
      // Precision matematica: suma de los disponibles por bodega (nunca max(0, contableTotal))
      const disponibleTotal = g.fichas.reduce((t, f) => t + f.disponible, 0);
      const fisicoTotal = g.fichas.reduce((t, f) => t + f.fisico, 0);
      const mostrarFisico = fisicoTotal !== disponibleTotal || reservadoTotal > 0;

      const unitPrice = (g.fichas.find(f => f.unitPrice > 0) || g.fichas[0]).unitPrice;
      const valorDisponible = g.fichas.reduce((t, f) => t + (f.disponible * (f.unitPrice || unitPrice)), 0);
      const valorContable = g.fichas.reduce((t, f) => t + (f.contable * (f.unitPrice || unitPrice)), 0);

      const codigoMP = (g.fichas.find(f => limpio(f.data.codigoMP)) || { data: {} }).data.codigoMP || '';
      const category = limpio((g.fichas.find(f => limpio(f.data.categoria || f.data.category)) || { data: {} }).data.categoria || g.fichas[0].data.category || 'General');
      const provisional = g.fichas.every(f => !!f.data.provisional);
      const criticalLimit = Math.max(0, ...g.fichas.map(f => f.criticalLimit)) || 50;
      const updatedAtMs = Math.max(0, ...g.fichas.map(f => f.updatedAtMs));
      const enCuarentena = g.fichas.some(f => f.data.status === 'CUARENTENA');

      const bodegasTotales = [...new Set(g.fichas.map(f => f.bodega))];
      const bodegasActivas = [...new Set(g.fichas.filter(f => f.enSistema > 0 || f.sobregiro > 0 || f.reservado > 0 || f.sobregiro > 0).map(f => f.bodega))];

      const maestro = {
        clave: g.clave,
        id: g.fichas[0].id,
        docIds: g.fichas.map(f => f.id),
        codigoSAR: g.codigoSAR,
        codigoMP: limpio(codigoMP),
        name: elegirNombreMaestro(g.fichas),
        category,
        provisional,
        criticalLimit,
        unitPrice,
        enSistemaTotal,
        sobregiroTotal,
        reservadoTotal,
        contableTotal,
        disponibleTotal,
        fisicoTotal,
        mostrarFisico,
        bloqueoTotal: disponibleTotal <= 0 && reservadoTotal > 0,
        disponibilidadParcial: disponibleTotal > 0 && reservadoTotal > 0,
        valorDisponible,
        valorContable,
        bodegasTotales,
        bodegasActivas,
        updatedAtMs,
        enCuarentena,
        fichas: g.fichas
      };

      const desg = construirDesglose(maestro, { incluirCeros: true });
      maestro.lotesActivos = desg.totalActivos;
      maestro.lotesEnCero = desg.totalCeros;
      const primeraActiva = desg.todas.find(r => !r.enCero) || desg.todas[0] || null;
      maestro.proxVencimiento = primeraActiva ? {
        lote: primeraActiva.lote,
        vencimiento: primeraActiva.vencimiento,
        cantidad: primeraActiva.disponible || primeraActiva.cantidad,
        bodega: primeraActiva.bodega,
        alerta: primeraActiva.alerta
      } : null;

      let criticoUtil = false;
      let peorNivel = 'ok';
      if (A && typeof A.analizar === 'function') {
        let utilTotal = 0;
        const prio = { vencido: 3, urgente: 2, precaucion: 1, ok: 0, sin_fecha: 0 };
        g.fichas.forEach(f => {
          const an = A.analizar(f.data);
          utilTotal += num(an.util);
          if ((prio[an.peor] || 0) > (prio[peorNivel] || 0)) peorNivel = an.peor;
        });
        criticoUtil = utilTotal <= criticalLimit;
        maestro.utilVigente = utilTotal;
      }
      maestro.criticoUtil = criticoUtil;
      maestro.peorNivel = peorNivel;

      // Filtro de busqueda (>= 2 chars)
      if (searchText.length >= 2) {
        if (modoBus !== 'nombre' && existBusq && typeof existBusq.coincide === 'function') {
          const hit = g.fichas.some(f => existBusq.coincide(f.id, f.data, searchText));
          if (!hit) return;
        } else {
          const hit = g.fichas.some(f => coincideTextoFicha(f, searchText));
          if (!hit) return;
        }
      }

      // Filtro de estado (conStock aplica siempre, incluso con busqueda de texto)
      if (statFilter === 'conStock') {
        if (enSistemaTotal <= 0 && sobregiroTotal <= 0 && reservadoTotal <= 0) return;
      } else if (statFilter === 'agotado') {
        if (enSistemaTotal > 0) return;
      } else if (statFilter === 'critical') {
        if (!(disponibleTotal <= criticalLimit || criticoUtil)) return;
      } else if (statFilter === 'normal') {
        if (disponibleTotal <= criticalLimit || criticoUtil) return;
      }

      resultado.push(maestro);
    });

    resultado.sort((a, b) => (b.updatedAtMs - a.updatedAtMs) || a.name.localeCompare(b.name, 'es'));
    return resultado;
  }

  const api = {
    _instancia: true,
    esVigente,
    saldosDeFicha,
    codigoSARDe,
    parseFechaMs,
    agrupar,
    construirDesglose
  };
  window.SAR_ExistenciasMaestro = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
