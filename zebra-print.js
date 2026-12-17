/* ==========================================================================
   ZEBRA BROWSER PRINT · CLIENTE USB PARA 2 IMPRESORAS (v21.345, DECISIONES 4.375)
   Conecta con Zebra Browser Print local en https://localhost:9101 (/available y /write),
   prioriza connection === 'usb' deduplicando por uid, guarda preferencias locales en
   localStorage ('sar-zebra-cfg') y enruta tandas mixtas 100×60 / 50×30 sin cambiar rollos.
   Si Browser Print no responde, informa el motivo concreto para usar respaldo PDF sin fricción.
   ========================================================================== */
(function (w) {
  'use strict';

  const BASE_URL = 'https://localhost:9101';
  const STORAGE_KEY = 'sar-zebra-cfg';
  const TIMEOUT_LISTAR_MS = 6000;
  const TIMEOUT_WRITE_MS = 8000;

  const CFG_DEF = {
    impresora100x60: '',
    impresora50x30: '',
    aliasPorUid: {},
    dpi: 203,
    offsetX: 0,
    offsetY: 0,
    modoSalida: 'zebra'
  };

  let cacheDispositivos = new Map(); // uid -> objeto exacto devuelto por /available
  let ultimoEstado = null;

  function zplMod() {
    if (w.SAR_ZebraZPL) return w.SAR_ZebraZPL;
    if (typeof require === 'function') {
      try { return require('./zebra-zpl.js'); } catch (e) { return null; }
    }
    return null;
  }

  function storage() {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; }
    catch (e) { return null; }
  }

  function leerConfig() {
    const st = storage();
    let raw = null;
    if (st) {
      try { raw = JSON.parse(st.getItem(STORAGE_KEY) || 'null'); }
      catch (e) { raw = null; }
    }
    const r = (raw && typeof raw === 'object') ? raw : {};
    return {
      impresora100x60: String(r.impresora100x60 || '').trim(),
      impresora50x30: String(r.impresora50x30 || '').trim(),
      aliasPorUid: (r.aliasPorUid && typeof r.aliasPorUid === 'object') ? { ...r.aliasPorUid } : {},
      dpi: Number(r.dpi) === 300 ? 300 : 203,
      offsetX: Math.max(-120, Math.min(120, Math.round(Number(r.offsetX) || 0))),
      offsetY: Math.max(-120, Math.min(120, Math.round(Number(r.offsetY) || 0))),
      modoSalida: r.modoSalida === 'pdf' ? 'pdf' : 'zebra'
    };
  }

  function guardarConfig(patch) {
    const actual = leerConfig();
    const p = (patch && typeof patch === 'object') ? patch : {};
    const next = {
      impresora100x60: p.impresora100x60 !== undefined ? String(p.impresora100x60 || '').trim() : actual.impresora100x60,
      impresora50x30: p.impresora50x30 !== undefined ? String(p.impresora50x30 || '').trim() : actual.impresora50x30,
      aliasPorUid: p.aliasPorUid !== undefined && p.aliasPorUid && typeof p.aliasPorUid === 'object' ? { ...p.aliasPorUid } : actual.aliasPorUid,
      dpi: p.dpi !== undefined ? (Number(p.dpi) === 300 ? 300 : 203) : actual.dpi,
      offsetX: p.offsetX !== undefined ? Math.max(-120, Math.min(120, Math.round(Number(p.offsetX) || 0))) : actual.offsetX,
      offsetY: p.offsetY !== undefined ? Math.max(-120, Math.min(120, Math.round(Number(p.offsetY) || 0))) : actual.offsetY,
      modoSalida: p.modoSalida !== undefined ? (p.modoSalida === 'pdf' ? 'pdf' : 'zebra') : actual.modoSalida
    };
    const st = storage();
    if (st) {
      try { st.setItem(STORAGE_KEY, JSON.stringify(next)); } catch (e) { /* sin almacenamiento */ }
    }
    return next;
  }

  /** Puro: deduplica impresoras por uid priorizando connection === 'usb' (protege si Driver Search queda activo). */
  function deduplicarImpresoras(lista) {
    const arr = Array.isArray(lista) ? lista : [];
    const porUid = new Map();
    arr.forEach(d => {
      if (!d || typeof d !== 'object') return;
      if (d.deviceType && String(d.deviceType).toLowerCase() !== 'printer') return;
      const uid = String(d.uid || d.name || '').trim();
      if (!uid) return;
      const prev = porUid.get(uid);
      const esUsb = String(d.connection || '').toLowerCase() === 'usb';
      const prevUsb = prev && String(prev.connection || '').toLowerCase() === 'usb';
      if (!prev || (esUsb && !prevUsb)) {
        porUid.set(uid, d);
      }
    });
    return [...porUid.values()].sort((a, b) => {
      const aUsb = String(a.connection || '').toLowerCase() === 'usb' ? 0 : 1;
      const bUsb = String(b.connection || '').toLowerCase() === 'usb' ? 0 : 1;
      if (aUsb !== bUsb) return aUsb - bUsb;
      return String(a.uid || '').localeCompare(String(b.uid || ''));
    });
  }

  function aliasDe(uid, cfg) {
    const c = cfg || leerConfig();
    const u = String(uid || '').trim();
    const al = c.aliasPorUid && c.aliasPorUid[u];
    return al ? String(al).trim() : '';
  }

  function etiquetaVisualImpresora(uid, cfg) {
    const u = String(uid || '').trim();
    if (!u) return 'Sin asignar';
    const al = aliasDe(u, cfg);
    return al ? `${al} (${u})` : u;
  }

  function uidParaFormato(formato, cfg) {
    const c = cfg || leerConfig();
    const fmt = String(formato || '').trim().toLowerCase() === '50x30' ? '50x30' : '100x60';
    return fmt === '50x30' ? c.impresora50x30 : c.impresora100x60;
  }

  async function fetchConTimeout(url, init, timeoutMs, fetchFn) {
    const fn = fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!fn) throw new Error('Fetch no disponible en este entorno.');
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const tm = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || TIMEOUT_LISTAR_MS) : null;
    try {
      return await fn(url, { ...(init || {}), ...(ctrl ? { signal: ctrl.signal } : {}) });
    } finally {
      if (tm) clearTimeout(tm);
    }
  }

  function diagnosticarFalloConexion(err) {
    const msg = String((err && err.message) || err || '');
    if (err && err.name === 'AbortError') {
      return {
        motivo: 'Zebra Browser Print no respondió a tiempo en este equipo.',
        ayuda: 'Verifica que Zebra Browser Print esté iniciado en la bandeja de Windows o usa el respaldo PDF.'
      };
    }
    return {
      motivo: 'No se pudo conectar con Zebra Browser Print (https://localhost:9101).',
      ayuda: 'Comprueba que Zebra Browser Print esté activo, abre https://localhost:9101/available una vez para aceptar el certificado local y permite el acceso a red local si Chrome/Edge lo solicita. Puedes imprimir igual con el respaldo PDF.',
      detalle: msg
    };
  }

  /** Consulta GET https://localhost:9101/available y cachea los objetos device exactos. */
  async function listarImpresoras(opc) {
    const o = opc || {};
    const base = o.baseUrl || BASE_URL;
    try {
      const resp = await fetchConTimeout(base + '/available', { method: 'GET', cache: 'no-store' }, o.timeoutMs || TIMEOUT_LISTAR_MS, o.fetchFn);
      if (!resp || !resp.ok) {
        const st = resp ? resp.status : 0;
        ultimoEstado = { ok: false, motivo: `Zebra Browser Print respondió HTTP ${st}.`, ayuda: 'Revisa el servicio local o usa el respaldo PDF.' };
        return { ...ultimoEstado, impresoras: [] };
      }
      const data = await resp.json();
      const raw = Array.isArray(data && data.printer) ? data.printer : (Array.isArray(data) ? data : []);
      const impresoras = deduplicarImpresoras(raw);
      cacheDispositivos = new Map();
      impresoras.forEach(d => cacheDispositivos.set(String(d.uid || d.name).trim(), d));
      ultimoEstado = { ok: true, impresoras, rawCount: raw.length, en: Date.now() };
      return ultimoEstado;
    } catch (e) {
      const diag = diagnosticarFalloConexion(e);
      ultimoEstado = { ok: false, ...diag, impresoras: [], en: Date.now() };
      return ultimoEstado;
    }
  }

  /** Envía ZPL crudo a un uid específico vía POST https://localhost:9101/write con el objeto device exacto. */
  async function enviarZpl(uid, zpl, opc) {
    const o = opc || {};
    const base = o.baseUrl || BASE_URL;
    const u = String(uid || '').trim();
    if (!u) throw new Error('No hay una impresora Zebra asignada para este formato.');
    if (!zpl || !String(zpl).trim()) throw new Error('El comando ZPL está vacío.');

    let device = (o.device && String(o.device.uid || '') === u) ? o.device : cacheDispositivos.get(u);
    if (!device) {
      const lst = await listarImpresoras({ baseUrl: base, fetchFn: o.fetchFn, timeoutMs: o.timeoutMs });
      if (!lst.ok) throw new Error(lst.motivo);
      device = cacheDispositivos.get(u);
    }
    if (!device) {
      throw new Error(`La impresora Zebra (${u}) no está conectada o no aparece en Zebra Browser Print.`);
    }

    const body = JSON.stringify({ device, data: String(zpl) });
    // Se envía sin Content-Type application/json (text/plain;charset=UTF-8) para evitar preflight CORS bloqueado en Browser Print
    const resp = await fetchConTimeout(base + '/write', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body
    }, o.writeTimeoutMs || TIMEOUT_WRITE_MS, o.fetchFn);

    if (!resp || !resp.ok) {
      let det = '';
      try { det = await resp.text(); } catch (e) { /* sin cuerpo */ }
      throw new Error(`Error al enviar a Zebra ${u} (HTTP ${resp ? resp.status : 0}${det ? ': ' + det.slice(0, 120) : ''}).`);
    }
    return { ok: true, uid: u, bytes: String(zpl).length };
  }

  /** Imprime etiqueta física de identificación (S/N, tamaño de rollo y alias) en una Zebra USB. */
  async function imprimirPrueba(uid, formato, opc) {
    const Z = zplMod();
    if (!Z) throw new Error('El generador ZPL (zebra-zpl.js) no está cargado.');
    const o = opc || {};
    const cfg = o.config || leerConfig();
    const fmt = Z.normalizarFormato(formato || '100x60');
    const alias = o.alias != null ? o.alias : aliasDe(uid, cfg);
    const zpl = Z.generarEtiquetaIdentificacion(uid, {
      formato: fmt,
      alias: alias || (fmt === '50x30' ? 'Zebra Pequeña 50x30' : 'Zebra Grande 100x60'),
      dpi: cfg.dpi,
      offsetX: cfg.offsetX,
      offsetY: cfg.offsetY
    });
    return enviarZpl(uid, zpl, o);
  }

  /**
   * Enruta e imprime uno o varios trabajos de etiquetas hacia sus respectivas Zebras USB según formato (100x60 / 50x30).
   * trabajos: [{ id, etiqueta, bultos, formato, incluirBodega?, copias? }]
   * Devuelve resultado granular { okTodos, exitosos, fallidos } para que el llamador marque IMPRESO solo sobre los exitosos.
   */
  async function imprimirLotesEnrutados(trabajos, opc) {
    const Z = zplMod();
    if (!Z) throw new Error('El generador ZPL (zebra-zpl.js) no está cargado.');
    const o = opc || {};
    const cfg = o.config || leerConfig();
    const lista = (Array.isArray(trabajos) ? trabajos : []).filter(t => t && Array.isArray(t.bultos) && t.bultos.length > 0);
    if (!lista.length) return { okTodos: true, exitosos: [], fallidos: [] };

    // Pre-refresca impresoras una sola vez si el caché está vacío o si se pidió refrescar
    if (!cacheDispositivos.size || o.refrescar) {
      const lst = await listarImpresoras({ baseUrl: o.baseUrl, fetchFn: o.fetchFn, timeoutMs: o.timeoutMs });
      if (!lst.ok) {
        return {
          okTodos: false,
          sinConexion: true,
          motivo: lst.motivo,
          ayuda: lst.ayuda,
          exitosos: [],
          fallidos: lista.map(t => ({ ...t, uid: uidParaFormato(t.formato, cfg), error: lst.motivo }))
        };
      }
    }

    const exitosos = [];
    const fallidos = [];

    for (const tr of lista) {
      const fmt = Z.normalizarFormato(tr.formato);
      const uid = String(tr.uid || uidParaFormato(fmt, cfg) || '').trim();
      if (!uid) {
        fallidos.push({
          ...tr,
          formato: fmt,
          uid: '',
          error: `No hay impresora Zebra asignada para el formato ${fmt} mm. Configúrala en «Configurar Zebras».`
        });
        continue;
      }
      try {
        const lote = Z.generarLote(tr.bultos, {
          formato: fmt,
          incluirBodega: !!tr.incluirBodega,
          copias: tr.copias || 1,
          dpi: cfg.dpi,
          offsetX: cfg.offsetX,
          offsetY: cfg.offsetY
        });
        await enviarZpl(uid, lote.zpl, { baseUrl: o.baseUrl, fetchFn: o.fetchFn, writeTimeoutMs: o.writeTimeoutMs });
        exitosos.push({ ...tr, formato: fmt, uid, cantidad: lote.cantidad, bytes: lote.zpl.length });
      } catch (e) {
        fallidos.push({ ...tr, formato: fmt, uid, error: (e && e.message) || String(e) });
      }
    }

    return {
      okTodos: fallidos.length === 0,
      sinConexion: false,
      exitosos,
      fallidos
    };
  }

  function limpiarCache() {
    cacheDispositivos = new Map();
    ultimoEstado = null;
  }

  const API = {
    BASE_URL,
    STORAGE_KEY,
    TIMEOUT_LISTAR_MS,
    CFG_DEF,
    leerConfig,
    guardarConfig,
    deduplicarImpresoras,
    aliasDe,
    etiquetaVisualImpresora,
    uidParaFormato,
    listarImpresoras,
    enviarZpl,
    imprimirPrueba,
    imprimirLotesEnrutados,
    limpiarCache,
    ultimoEstado: () => ultimoEstado
  };

  w.SAR_ZebraPrint = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
