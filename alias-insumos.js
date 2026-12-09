/* ==========================================================================
   NOMBRES COLOQUIALES / ALIAS POR FRECUENCIA (v21.279)
   · Nunca modifica ni sobrescribe el nombre oficial del insumo (name / nombre / descripcion).
   · Retrocompatible con documentos antiguos sin campos `aliases`, `alias_candidatos` ni `alias_principal`.
   · Índice en memoria + caché local ligero: 0 lecturas extra a Firestore al escribir en buscadores.
   ========================================================================== */
(function (root, document) {
  'use strict';

  const UMBRAL_PROMOCION = 3;
  const CACHE_KEY = 'sar_alias_cache_v1';

  const esc = (s) => {
    if (root && typeof root.escapeHTML === 'function') return root.escapeHTML(String(s == null ? '' : s));
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  };

  /**
   * Normaliza texto a minúsculas, sin tildes/diacríticos (NFD) y sin espacios extra.
   */
  function normalizarTexto(str) {
    return String(str == null ? '' : str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function limpiarVisible(str) {
    return String(str == null ? '' : str).replace(/\s+/g, ' ').trim().slice(0, 90);
  }

  function nombreOficialDe(item) {
    if (!item || typeof item !== 'object') return '';
    return String(item.name || item.nombre || item.descripcion || item.insumoName || '').trim();
  }

  /**
   * Garantiza estructura retrocompatible `{ aliases, alias_candidatos, alias_principal }`
   * sin mutar el documento original ni alterar su nombre oficial.
   */
  function asegurarModeloAlias(item) {
    const src = item && typeof item === 'object' ? item : {};
    const oficialNorm = normalizarTexto(nombreOficialDe(src));
    const vistos = new Set();
    const aliases = [];

    if (Array.isArray(src.aliases)) {
      src.aliases.forEach((raw) => {
        const limpio = limpiarVisible(raw);
        const k = normalizarTexto(limpio);
        if (k.length >= 2 && k !== oficialNorm && !vistos.has(k)) {
          vistos.add(k);
          aliases.push(limpio);
        }
      });
    }

    const alias_candidatos = {};
    if (src.alias_candidatos && typeof src.alias_candidatos === 'object' && !Array.isArray(src.alias_candidatos)) {
      Object.entries(src.alias_candidatos).forEach(([rawK, rawV]) => {
        const k = normalizarTexto(rawK);
        const n = Math.max(0, Math.floor(Number(rawV) || 0));
        if (k.length >= 3 && k !== oficialNorm && n > 0) {
          alias_candidatos[k] = (alias_candidatos[k] || 0) + n;
        }
      });
    }

    const alias_principal = calcularAliasPrincipal(aliases, alias_candidatos, src.alias_principal);
    return { aliases, alias_candidatos, alias_principal };
  }

  /**
   * Determina el alias principal priorizando el de mayor frecuencia registrada;
   * si hay empate en 0 menciones manuales, respeta el `preferido` si sigue activo o el primero.
   */
  function calcularAliasPrincipal(aliases, candidatos, preferido) {
    if (!Array.isArray(aliases) || !aliases.length) return '';
    const prefNorm = normalizarTexto(preferido);
    let mejor = '';
    let maxConteo = -1;

    aliases.forEach((al) => {
      const k = normalizarTexto(al);
      const c = Math.max(0, Math.floor(Number(candidatos && candidatos[k]) || 0));
      if (c > maxConteo) {
        maxConteo = c;
        mejor = al;
      } else if (c === maxConteo && k === prefNorm && prefNorm) {
        mejor = al;
      }
    });

    if (maxConteo === 0 && prefNorm) {
      const hit = aliases.find((a) => normalizarTexto(a) === prefNorm);
      if (hit) return hit;
    }
    return mejor || aliases[0] || '';
  }

  /**
   * Motor puro de promoción por frecuencia:
   * - Valida longitud >= 3 y que no sea idéntico al nombre oficial.
   * - Incrementa `alias_candidatos[textoNormalizado]`.
   * - Si alcanza >= 3, promueve automáticamente a `aliases` (sin duplicados) y recalcula `alias_principal`.
   */
  function evaluarCandidato(docActual, textoComun, umbral) {
    const limite = Math.max(1, Number(umbral) || UMBRAL_PROMOCION);
    const base = asegurarModeloAlias(docActual);
    const oficialNorm = normalizarTexto(nombreOficialDe(docActual));
    const limpio = limpiarVisible(textoComun);
    const termino = normalizarTexto(limpio);

    if (termino.length < 3) {
      return { valido: false, razon: 'corto', promovido: false, termino, conteo: 0, ...base };
    }
    if (oficialNorm && termino === oficialNorm) {
      return { valido: false, razon: 'igual_oficial', promovido: false, termino, conteo: 0, ...base };
    }

    const alias_candidatos = { ...base.alias_candidatos };
    const conteo = (Number(alias_candidatos[termino]) || 0) + 1;
    alias_candidatos[termino] = conteo;

    const aliases = base.aliases.slice();
    const yaActivo = aliases.some((a) => normalizarTexto(a) === termino);
    let promovido = false;
    if (conteo >= limite && !yaActivo) {
      aliases.push(termino);
      promovido = true;
    }

    const alias_principal = calcularAliasPrincipal(aliases, alias_candidatos, base.alias_principal);
    return { valido: true, promovido, termino, conteo, aliases, alias_candidatos, alias_principal };
  }

  // ---------------- Operaciones manuales (Modal Edición Existencias) ----------------
  function agregarManual(estado, textoNuevo, nombreOficial) {
    const base = asegurarModeloAlias({ ...estado, name: nombreOficial });
    const limpio = limpiarVisible(textoNuevo);
    const k = normalizarTexto(limpio);
    const oficialNorm = normalizarTexto(nombreOficial);
    if (k.length < 3) return { ok: false, motivo: 'El alias debe tener al menos 3 caracteres.', ...base };
    if (oficialNorm && k === oficialNorm) return { ok: false, motivo: 'El alias no puede ser idéntico al nombre oficial.', ...base };
    const aliases = base.aliases.slice();
    if (!aliases.some((a) => normalizarTexto(a) === k)) aliases.push(limpio);
    const alias_candidatos = { ...base.alias_candidatos };
    const alias_principal = calcularAliasPrincipal(aliases, alias_candidatos, base.alias_principal || limpio);
    return { ok: true, aliases, alias_candidatos, alias_principal };
  }

  function quitarActivo(estado, aliasTexto, nombreOficial) {
    const base = asegurarModeloAlias({ ...estado, name: nombreOficial });
    const k = normalizarTexto(aliasTexto);
    const aliases = base.aliases.filter((a) => normalizarTexto(a) !== k);
    const alias_candidatos = { ...base.alias_candidatos };
    delete alias_candidatos[k];
    const pref = normalizarTexto(base.alias_principal) === k ? '' : base.alias_principal;
    const alias_principal = calcularAliasPrincipal(aliases, alias_candidatos, pref);
    return { aliases, alias_candidatos, alias_principal };
  }

  function aprobarCandidato(estado, terminoNorm, nombreOficial) {
    const base = asegurarModeloAlias({ ...estado, name: nombreOficial });
    const k = normalizarTexto(terminoNorm);
    if (k.length < 3) return base;
    const aliases = base.aliases.slice();
    if (!aliases.some((a) => normalizarTexto(a) === k)) aliases.push(k);
    const alias_candidatos = { ...base.alias_candidatos };
    if (!alias_candidatos[k]) alias_candidatos[k] = 1;
    const alias_principal = calcularAliasPrincipal(aliases, alias_candidatos, base.alias_principal || k);
    return { aliases, alias_candidatos, alias_principal };
  }

  function descartarCandidato(estado, terminoNorm, nombreOficial) {
    const base = asegurarModeloAlias({ ...estado, name: nombreOficial });
    const k = normalizarTexto(terminoNorm);
    const alias_candidatos = { ...base.alias_candidatos };
    delete alias_candidatos[k];
    const alias_principal = calcularAliasPrincipal(base.aliases, alias_candidatos, base.alias_principal);
    return { aliases: base.aliases, alias_candidatos, alias_principal };
  }

  function marcarPrincipal(estado, aliasTexto, nombreOficial) {
    const base = asegurarModeloAlias({ ...estado, name: nombreOficial });
    const k = normalizarTexto(aliasTexto);
    const hit = base.aliases.find((a) => normalizarTexto(a) === k);
    return { aliases: base.aliases, alias_candidatos: base.alias_candidatos, alias_principal: hit || base.alias_principal };
  }

  function candidatosPendientes(estado) {
    const base = asegurarModeloAlias(estado);
    const activos = new Set(base.aliases.map(normalizarTexto));
    return Object.entries(base.alias_candidatos)
      .filter(([k, n]) => n > 0 && !activos.has(normalizarTexto(k)))
      .map(([termino, conteo]) => ({ termino, conteo: Number(conteo) || 0 }))
      .sort((a, b) => b.conteo - a.conteo || a.termino.localeCompare(b.termino, 'es'));
  }

  // ---------------- Índice en Memoria + Caché Local (0 lecturas extra por tecla) ----------------
  const indicePorNombre = new Map();
  const indicePorId = new Map();

  function tieneStorage() {
    try {
      return !!(document && typeof document.createElement === 'function' && root && root.localStorage);
    } catch (e) { return false; }
  }

  function cargarCacheLocal() {
    try {
      if (!tieneStorage()) return;
      const raw = root.localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      Object.entries(obj).forEach(([k, val]) => {
        if (k && val && typeof val === 'object') indicePorNombre.set(k, asegurarModeloAlias(val));
      });
    } catch (e) { /* sin almacenamiento */ }
  }

  function guardarCacheLocal() {
    try {
      if (!tieneStorage()) return;
      const out = {};
      let n = 0;
      indicePorNombre.forEach((v, k) => {
        if (n >= 1500) return;
        if ((v.aliases && v.aliases.length) || v.alias_principal || (v.alias_candidatos && Object.keys(v.alias_candidatos).length)) {
          out[k] = v;
          n++;
        }
      });
      root.localStorage.setItem(CACHE_KEY, JSON.stringify(out));
    } catch (e) { /* sin almacenamiento */ }
  }

  cargarCacheLocal();

  function fusionarModelos(a, b, nombreOficial) {
    const m1 = asegurarModeloAlias({ ...a, name: nombreOficial });
    const m2 = asegurarModeloAlias({ ...b, name: nombreOficial });
    const vistos = new Set();
    const aliases = [];
    [...m1.aliases, ...m2.aliases].forEach((al) => {
      const k = normalizarTexto(al);
      if (k && !vistos.has(k)) { vistos.add(k); aliases.push(al); }
    });
    const alias_candidatos = { ...m1.alias_candidatos };
    Object.entries(m2.alias_candidatos).forEach(([k, c]) => {
      alias_candidatos[k] = Math.max(Number(alias_candidatos[k]) || 0, Number(c) || 0);
    });
    const alias_principal = calcularAliasPrincipal(aliases, alias_candidatos, m2.alias_principal || m1.alias_principal);
    return { aliases, alias_candidatos, alias_principal };
  }

  function registrarEnIndice(item, idExplicito) {
    if (!item || typeof item !== 'object') return asegurarModeloAlias({});
    const oficial = nombreOficialDe(item);
    const k = normalizarTexto(oficial);
    const id = String(idExplicito || item.id || item.sku || '').trim();
    const m = asegurarModeloAlias(item);
    const tieneDatos = m.aliases.length > 0 || !!m.alias_principal || Object.keys(m.alias_candidatos).length > 0;
    if (k && tieneDatos) {
      const previo = indicePorNombre.get(k);
      const unido = previo ? fusionarModelos(previo, m, oficial) : m;
      indicePorNombre.set(k, unido);
      if (id) indicePorId.set(id, { k, oficial });
      return unido;
    }
    if (id && k) indicePorId.set(id, { k, oficial });
    return k && indicePorNombre.has(k) ? indicePorNombre.get(k) : m;
  }

  function hidratarLista(lista) {
    if (!Array.isArray(lista)) return;
    let hubo = false;
    lista.forEach((it) => {
      const d = typeof it?.data === 'function' ? { id: it.id, ...it.data() } : it;
      if (!d) return;
      const antes = indicePorNombre.size;
      registrarEnIndice(d, d.id);
      if (indicePorNombre.size !== antes) hubo = true;
    });
    if (hubo) guardarCacheLocal();
  }

  function obtener(item) {
    if (!item || typeof item !== 'object') return { aliases: [], alias_candidatos: {}, alias_principal: '' };
    const oficial = nombreOficialDe(item);
    const k = normalizarTexto(oficial);
    const propio = asegurarModeloAlias(item);
    const mem = k ? indicePorNombre.get(k) : null;
    if (!mem) return propio;
    if (!propio.aliases.length && !propio.alias_principal && !Object.keys(propio.alias_candidatos).length) return mem;
    return fusionarModelos(mem, propio, oficial);
  }

  function listaVisibleAliases(item) {
    const m = obtener(item);
    const out = [];
    const vistos = new Set();
    if (m.alias_principal) {
      const kp = normalizarTexto(m.alias_principal);
      if (kp) { vistos.add(kp); out.push(m.alias_principal); }
    }
    (m.aliases || []).forEach((al) => {
      const k = normalizarTexto(al);
      if (k && !vistos.has(k)) { vistos.add(k); out.push(al); }
    });
    return out;
  }

  function textoEtiqueta(item, maxItems) {
    const lista = listaVisibleAliases(item);
    if (!lista.length) return '';
    return lista.slice(0, maxItems || 4).join(', ');
  }

  function htmlEtiqueta(item, tag) {
    const txt = textoEtiqueta(item);
    if (!txt) return '';
    const el = tag === 'small' ? 'small' : 'div';
    return `<${el} class="sar-alias-sub">También conocido como: ${esc(txt)}</${el}>`;
  }

  /**
   * Búsqueda en memoria sobre nombre oficial, SKU/códigos y aliases usando `normalizarTexto()`.
   */
  function coincideBusqueda(item, consulta) {
    const q = normalizarTexto(consulta);
    if (!q) return true;
    const palabras = q.split(' ').filter(Boolean);
    if (!palabras.length) return true;

    const oficial = normalizarTexto(nombreOficialDe(item));
    const sku = normalizarTexto([item?.sku, item?.code, item?.codigo, item?.codigoSAR, item?.codigoMP].filter(Boolean).join(' '));
    const m = obtener(item);
    const aliasBlob = normalizarTexto([m.alias_principal, ...(m.aliases || [])].filter(Boolean).join(' '));
    const todo = `${oficial} ${sku} ${aliasBlob}`.trim();
    return palabras.every((w) => todo.includes(w));
  }

  function coincideSoloAlias(item, consulta) {
    const q = normalizarTexto(consulta);
    if (!q) return false;
    const palabras = q.split(' ').filter(Boolean);
    const m = obtener(item);
    const aliasBlob = normalizarTexto([m.alias_principal, ...(m.aliases || [])].filter(Boolean).join(' '));
    return !!aliasBlob && palabras.every((w) => aliasBlob.includes(w));
  }

  // ---------------- Persistencia Firestore sin afectar rendimiento ----------------
  function rolPuedeEscribirInsumos() {
    const attr = document && document.body && typeof document.body.getAttribute === 'function'
      ? document.body.getAttribute('data-user-role')
      : '';
    const r = String(attr || (root && root.SAR_Rol) || '').toLowerCase().trim();
    return ['admin', 'superadmin', 'operador', 'administrador', 'global'].includes(r);
  }

  function idCatalogoDe(nombre, codigoMP) {
    const mp = String(codigoMP || '').replace(/\D/g, '');
    if (mp) return mp;
    return normalizarTexto(nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  }

  /**
   * Registra un alias candidato para un producto por ID o nombre oficial.
   * - Si alcanza >= 3 menciones, se promueve automáticamente a `aliases` y actualiza `alias_principal`.
   * - Actualiza el índice en memoria de inmediato y sincroniza en Firestore cuando el rol tiene permiso.
   */
  async function registrarAliasCandidato(productoId, textoComun, opciones) {
    const opc = opciones && typeof opciones === 'object' ? opciones : {};
    const limpio = limpiarVisible(textoComun);
    const termino = normalizarTexto(limpio);
    if (termino.length < 3) return { ok: false, razon: 'corto', promovido: false };

    const pid = String(productoId || '').trim();
    const metaId = indicePorId.get(pid);
    const oficialHint = limpiarVisible(opc.nombreOficial || (metaId && metaId.oficial) || '');
    const kHint = normalizarTexto(oficialHint || pid);

    if (oficialHint && termino === normalizarTexto(oficialHint)) {
      return { ok: false, razon: 'igual_oficial', promovido: false };
    }

    // 1. Actualizar caché en memoria inmediatamente (latencia 0 ms en la sesión actual)
    const previoMem = (kHint && indicePorNombre.get(kHint)) || { aliases: [], alias_candidatos: {}, alias_principal: '' };
    const evalMem = evaluarCandidato({ ...previoMem, name: oficialHint }, limpio, UMBRAL_PROMOCION);
    if (!evalMem.valido) return { ok: false, razon: evalMem.razon, promovido: false };
    if (kHint) {
      indicePorNombre.set(kHint, {
        aliases: evalMem.aliases,
        alias_candidatos: evalMem.alias_candidatos,
        alias_principal: evalMem.alias_principal
      });
      guardarCacheLocal();
    }

    // 2. Si estamos en página pública anónima (solicitar.html) o sin Firestore/rol staff,
    //    la solicitud transporta `aliasComun` y la sesión de Bodega consolida en `Insumos`.
    const F = root && root.firebaseFirestore;
    const D = root && root.firebaseDb;
    if (!F || !D || !rolPuedeEscribirInsumos()) {
      return { ok: true, diferido: true, ...evalMem };
    }

    try {
      let refPrincipal = null;
      let dataPrincipal = null;

      if (pid && !pid.includes(' ')) {
        const candRef = F.doc(F.collection(D, 'Insumos'), pid);
        const sn = await F.getDoc(candRef);
        if (sn.exists()) {
          refPrincipal = candRef;
          dataPrincipal = sn.data();
        }
      }
      if (!refPrincipal && oficialHint) {
        const q = F.query(F.collection(D, 'Insumos'), F.where('name', '==', oficialHint), F.limit(1));
        const qs = await F.getDocs(q);
        if (!qs.empty) {
          refPrincipal = qs.docs[0].ref;
          dataPrincipal = qs.docs[0].data();
        }
      }
      if (!refPrincipal) return { ok: true, soloMemoria: true, ...evalMem };

      let resultadoTx = null;
      let oficialReal = nombreOficialDe(dataPrincipal) || oficialHint;
      let codigoMPReal = String((dataPrincipal && dataPrincipal.codigoMP) || '');

      await F.runTransaction(D, async (tx) => {
        const snap = await tx.get(refPrincipal);
        if (!snap.exists()) return;
        const actual = snap.data();
        oficialReal = nombreOficialDe(actual) || oficialReal;
        codigoMPReal = String(actual.codigoMP || codigoMPReal || '');
        const ev = evaluarCandidato(actual, limpio, UMBRAL_PROMOCION);
        resultadoTx = ev;
        if (!ev.valido) return;
        tx.update(refPrincipal, {
          aliases: ev.aliases,
          alias_candidatos: ev.alias_candidatos,
          alias_principal: ev.alias_principal
        });
      });

      if (!resultadoTx || !resultadoTx.valido) return { ok: false, ...(resultadoTx || {}) };

      const payload = {
        aliases: resultadoTx.aliases,
        alias_candidatos: resultadoTx.alias_candidatos,
        alias_principal: resultadoTx.alias_principal
      };
      const kReal = normalizarTexto(oficialReal);
      if (kReal) {
        indicePorNombre.set(kReal, payload);
        guardarCacheLocal();
      }
      await propagarHermanosYCatalogo(oficialReal, codigoMPReal, payload, refPrincipal.id);
      if (resultadoTx.promovido) invalidarCatalogoPublico();
      return { ok: true, ...resultadoTx };
    } catch (e) {
      console.warn('[AliasInsumos] No se pudo persistir candidato en Firestore:', e && e.message);
      return { ok: true, soloMemoria: true, ...evalMem };
    }
  }

  /**
   * Propaga `{ aliases, alias_candidatos, alias_principal }` a otros lotes/bodegas del mismo producto
   * y a `Catalogo_Productos` (sin modificar jamás `name`, `descripcion` ni `quantity`).
   */
  async function propagarHermanosYCatalogo(nombreOficial, codigoMP, payload, excluirDocId) {
    const F = root && root.firebaseFirestore;
    const D = root && root.firebaseDb;
    if (!F || !D || !nombreOficial || !rolPuedeEscribirInsumos()) return;
    const limpioPayload = asegurarModeloAlias({ ...payload, name: nombreOficial });
    const k = normalizarTexto(nombreOficial);
    if (k) {
      indicePorNombre.set(k, limpioPayload);
      guardarCacheLocal();
    }

    // Actualizar snapshots en memoria de Existencias si están cargados (0 re-lecturas)
    try {
      if (Array.isArray(root.globalInventorySnapshots)) {
        root.globalInventorySnapshots.forEach((docSnap) => {
          if (!docSnap || typeof docSnap.data !== 'function') return;
          const d = docSnap.data();
          if (normalizarTexto(nombreOficialDe(d)) === k && typeof d === 'object') {
            d.aliases = limpioPayload.aliases;
            d.alias_candidatos = limpioPayload.alias_candidatos;
            d.alias_principal = limpioPayload.alias_principal;
          }
        });
      }
    } catch (e) { /* snapshot inmutable del SDK: el índice en memoria ya cubre `obtener(item)` */ }

    try {
      const qs = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('name', '==', nombreOficial), F.limit(25)));
      const batch = F.writeBatch ? F.writeBatch(D) : null;
      let ops = 0;
      qs.forEach((d) => {
        if (d.id === excluirDocId) return;
        if (batch) {
          batch.update(d.ref, {
            aliases: limpioPayload.aliases,
            alias_candidatos: limpioPayload.alias_candidatos,
            alias_principal: limpioPayload.alias_principal
          });
          ops++;
        }
      });
      const idCat = idCatalogoDe(nombreOficial, codigoMP);
      if (idCat && batch) {
        const refCat = F.doc(F.collection(D, 'Catalogo_Productos'), idCat);
        const snCat = await F.getDoc(refCat).catch(() => null);
        if (snCat && snCat.exists()) {
          batch.update(refCat, {
            aliases: limpioPayload.aliases,
            alias_candidatos: limpioPayload.alias_candidatos,
            alias_principal: limpioPayload.alias_principal
          });
          ops++;
        }
      }
      if (batch && ops > 0) await batch.commit();
    } catch (e) { /* propagación secundaria */ }
  }

  function invalidarCatalogoPublico() {
    try {
      if (tieneStorage()) root.localStorage.removeItem('si-pub');
      if (root && root.SAR_Solicitudes && typeof root.SAR_Solicitudes.publicarCatalogo === 'function' && rolPuedeEscribirInsumos()) {
        root.SAR_Solicitudes.publicarCatalogo(true).catch(() => {});
      }
      if (root && root.SAR_CatalogoVista && typeof root.SAR_CatalogoVista.recargar === 'function') {
        root.SAR_CatalogoVista.recargar();
      }
    } catch (e) { /* secundario */ }
  }

  const API = {
    UMBRAL_PROMOCION,
    normalizarTexto,
    asegurarModeloAlias,
    calcularAliasPrincipal,
    evaluarCandidato,
    agregarManual,
    quitarActivo,
    aprobarCandidato,
    descartarCandidato,
    marcarPrincipal,
    candidatosPendientes,
    registrarEnIndice,
    hidratarLista,
    obtener,
    listaVisibleAliases,
    textoEtiqueta,
    htmlEtiqueta,
    coincideBusqueda,
    coincideSoloAlias,
    registrarAliasCandidato,
    propagarHermanosYCatalogo,
    invalidarCatalogoPublico,
    _limpiarIndicePrueba: () => { indicePorNombre.clear(); indicePorId.clear(); }
  };

  root.normalizarTexto = normalizarTexto;
  root.registrarAliasCandidato = registrarAliasCandidato;
  root.SAR_AliasInsumos = API;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  }
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
