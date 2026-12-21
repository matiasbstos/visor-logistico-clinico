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
  const TIMEOUT_WRITE_MS = 10000;
  const CHUNK_SIZE = 60;

  const VELOCIDADES_ZD230 = [
    { ips: 2, cms: '5,0', desc: 'Máxima nitidez' },
    { ips: 3, cms: '7,6', desc: 'Equilibrada' },
    { ips: 4, cms: '10,2', desc: 'Rápida' },
    { ips: 5, cms: '12,7', desc: 'Muy rápida' },
    { ips: 6, cms: '15,2', desc: 'Máxima' }
  ];

  const CFG_DEF = {
    impresora100x60: '',
    impresora50x30: '',
    aliasPorUid: {},
    dpi: 203,
    offset100x60: { x: 0, y: 0 },
    offset50x30: { x: 0, y: 0 },
    calidad100x60: { oscuridad: 30, velocidad: 2 },
    calidad50x30: { oscuridad: 30, velocidad: 2 },
    offsetX: 0,
    offsetY: 0,
    modoSalida: 'zebra'
  };

  function clampMm(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    const acotado = Math.max(-5, Math.min(5, n));
    return Math.round(acotado * 2) / 2;   // paso 0.5 mm exacto
  }
  function clampOscuridad(v) {
    if (v == null || v === '') return 30;
    const n = Number(v);
    if (!Number.isFinite(n)) return 30;
    return Math.max(0, Math.min(30, Math.round(n)));
  }
  function clampVelocidad(v) {
    if (v == null || v === '') return 2;
    const n = Number(v);
    if (!Number.isFinite(n)) return 2;
    return Math.max(2, Math.min(6, Math.round(n)));
  }
  function normOffsetPar(par) {
    const p = (par && typeof par === 'object') ? par : {};
    return { x: clampMm(p.x), y: clampMm(p.y) };
  }
  function normCalidadPar(par) {
    const p = (par && typeof par === 'object') ? par : {};
    return { oscuridad: clampOscuridad(p.oscuridad), velocidad: clampVelocidad(p.velocidad) };
  }
  /** Puro (v21.350): devuelve oscuridad (0..30) y velocidad (2..6 ips) independientes por formato. */
  function calidadParaFormato(formato, cfg) {
    const c = cfg || leerConfig();
    const fmt = String(formato || '').trim().toLowerCase() === '50x30' ? '50x30' : '100x60';
    return fmt === '50x30' ? normCalidadPar(c.calidad50x30) : normCalidadPar(c.calidad100x60);
  }
  /** Puro (v21.348): convierte el offset independiente (mm) de ese formato a dots exactos sin contaminar la otra impresora. */
  function offsetDotsParaFormato(formato, cfg) {
    const c = cfg || leerConfig();
    const fmt = String(formato || '').trim().toLowerCase() === '50x30' ? '50x30' : '100x60';
    const dpmm = Number(c.dpi) === 300 ? (300 / 25.4) : 8;
    const par = fmt === '50x30' ? normOffsetPar(c.offset50x30) : normOffsetPar(c.offset100x60);
    return {
      offsetX: Math.round(par.x * dpmm),
      offsetY: Math.round(par.y * dpmm),
      mmX: par.x,
      mmY: par.y
    };
  }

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
      offset100x60: normOffsetPar(r.offset100x60),
      offset50x30: normOffsetPar(r.offset50x30),
      calidad100x60: normCalidadPar(r.calidad100x60),
      calidad50x30: normCalidadPar(r.calidad50x30),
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
      offset100x60: p.offset100x60 !== undefined ? normOffsetPar(p.offset100x60) : actual.offset100x60,
      offset50x30: p.offset50x30 !== undefined ? normOffsetPar(p.offset50x30) : actual.offset50x30,
      calidad100x60: p.calidad100x60 !== undefined ? normCalidadPar(p.calidad100x60) : actual.calidad100x60,
      calidad50x30: p.calidad50x30 !== undefined ? normCalidadPar(p.calidad50x30) : actual.calidad50x30,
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
    const off = offsetDotsParaFormato(fmt, cfg);
    const cal = calidadParaFormato(fmt, cfg);
    const zpl = Z.generarEtiquetaIdentificacion(uid, {
      formato: fmt,
      alias: alias || (fmt === '50x30' ? 'Zebra Pequeña 50x30' : 'Zebra Grande 100x60'),
      dpi: cfg.dpi,
      offsetX: off.offsetX,
      offsetY: off.offsetY,
      oscuridad: cal.oscuridad,
      velocidad: cal.velocidad
    });
    return enviarZpl(uid, zpl, o);
  }

  /** Puro (v21.349): ordena subcajas y agrupa sus unidades hijas en orden correlativo por subcaja.
   *  Devuelve:
   *   - intercalados: [Subcaja 1, Uni 1.1..1.N, Subcaja 2, Uni 2.1..2.N, ..., unidadesSinSubcaja]
   *   - subcajasOrdenadas: [Subcaja 1, Subcaja 2, ...]
   *   - unidadesOrdenadas: [Uni 1.1..1.N, Uni 2.1..2.N, ..., unidadesSinSubcaja] */
  function intercalarSubcajasYUnidades(subcajas, unidades) {
    const numF = (b, k) => Number(b && b[k]) || 0;
    const cmpB = (a, b) => (numF(a, 'padreN') - numF(b, 'padreN'))
      || (numF(a, 'n') - numF(b, 'n'))
      || String((a && a.folio) || '').localeCompare(String((b && b.folio) || ''));
    const subs = (Array.isArray(subcajas) ? subcajas : []).filter(Boolean).slice().sort(cmpB);
    const unis = (Array.isArray(unidades) ? unidades : []).filter(Boolean);
    const porPadre = new Map();
    const folSubs = new Set(subs.map(s => String(s.folio || '')));
    const huerfanas = [];
    unis.forEach(u => {
      const p = String(u.padre || '');
      if (p && folSubs.has(p)) {
        if (!porPadre.has(p)) porPadre.set(p, []);
        porPadre.get(p).push(u);
      } else {
        huerfanas.push(u);
      }
    });
    const cmpU = (a, b) => (numF(a, 'n') - numF(b, 'n'))
      || String((a && a.folio) || '').localeCompare(String((b && b.folio) || ''));
    porPadre.forEach(arr => arr.sort(cmpU));
    huerfanas.sort((a, b) => String((a && a.padre) || '').localeCompare(String((b && b.padre) || '')) || cmpU(a, b));

    const intercalados = [];
    const unidadesOrdenadas = [];
    subs.forEach(sub => {
      intercalados.push(sub);
      const hijas = porPadre.get(String(sub.folio || '')) || [];
      hijas.forEach(u => {
        intercalados.push(u);
        unidadesOrdenadas.push(u);
      });
    });
    huerfanas.forEach(u => {
      intercalados.push(u);
      unidadesOrdenadas.push(u);
    });
    return { intercalados, subcajasOrdenadas: subs, unidadesOrdenadas };
  }

  /**
   * Enruta e imprime uno o varios trabajos de etiquetas hacia sus respectivas Zebras USB según formato (100x60 / 50x30).
   * v21.348+v21.349: agrupa por uid, envía impresoras con distinto uid EN PARALELO (Promise.all), encadena trabajos del mismo uid
   * secuencialmente, soporta intercalado por subcaja (o.intercalarPorSubcaja) y particiona envíos grandes en bloques de 60 etiquetas.
   * trabajos: [{ id, etiqueta, bultos, formato, incluirBodega?, copias? }]
   */
  async function imprimirLotesEnrutados(trabajos, opc) {
    const Z = zplMod();
    if (!Z) throw new Error('El generador ZPL (zebra-zpl.js) no está cargado.');
    const o = opc || {};
    const cfg = o.config || leerConfig();
    const chunkSize = Math.max(1, Math.min(200, Math.floor(Number(o.chunkSize) || CHUNK_SIZE)));
    let lista = (Array.isArray(trabajos) ? trabajos : []).filter(t => t && Array.isArray(t.bultos) && t.bultos.length > 0);
    if (!lista.length) return { okTodos: true, exitosos: [], fallidos: [] };

    // Intercalado por subcaja (v21.349): si Subcajas y Unidades comparten impresora (uid + formato), fusiona en flujo único;
    // si van a impresoras distintas, mantiene envío paralelo ordenando ambos rollos en secuencia correlativa por subcaja.
    if (o.intercalarPorSubcaja === true) {
      const idxI = lista.findIndex(t => t.id === 'interiores');
      const idxU = lista.findIndex(t => t.id === 'unidades');
      if (idxI >= 0 && idxU >= 0) {
        const tI = lista[idxI], tU = lista[idxU];
        const fmtI = Z.normalizarFormato(tI.formato), fmtU = Z.normalizarFormato(tU.formato);
        const uidI = String(tI.uid || uidParaFormato(fmtI, cfg) || '').trim();
        const uidU = String(tU.uid || uidParaFormato(fmtU, cfg) || '').trim();
        const ord = intercalarSubcajasYUnidades(tI.bultos, tU.bultos);
        if (uidI && uidI === uidU && fmtI === fmtU) {
          const combinado = {
            id: 'subcajas-unidades',
            etiqueta: 'Subcajas + Unidades (intercaladas)',
            bultos: ord.intercalados,
            formato: fmtI,
            uid: uidI,
            incluirBodega: !!(tI.incluirBodega || tU.incluirBodega),
            copias: tI.copias || tU.copias || 1
          };
          lista = lista.filter((_, k) => k !== idxI && k !== idxU);
          lista.splice(Math.min(idxI, idxU), 0, combinado);
        } else {
          lista = lista.map((t, k) => (k === idxI ? { ...t, bultos: ord.subcajasOrdenadas } : (k === idxU ? { ...t, bultos: ord.unidadesOrdenadas } : t)));
        }
      }
    }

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
    const porUid = new Map();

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
      if (!porUid.has(uid)) porUid.set(uid, []);
      porUid.get(uid).push({ ...tr, formato: fmt, uid });
    }

    // Impresoras con distinto uid se ejecutan en paralelo; trabajos hacia el mismo uid van secuenciales y en chunks de 60
    await Promise.all([...porUid.entries()].map(async ([uid, grupoTrabajos]) => {
      for (const tr of grupoTrabajos) {
        const off = offsetDotsParaFormato(tr.formato, cfg);
        const cal = calidadParaFormato(tr.formato, cfg);
        const totalB = tr.bultos.length;
        const totalChunks = Math.ceil(totalB / chunkSize);
        let bytesTot = 0, enviadas = 0;
        try {
          for (let ci = 0; ci < totalChunks; ci++) {
            const slice = tr.bultos.slice(ci * chunkSize, (ci + 1) * chunkSize);
            const lote = Z.generarLote(slice, {
              formato: tr.formato,
              incluirBodega: !!tr.incluirBodega,
              copias: tr.copias || 1,
              dpi: cfg.dpi,
              offsetX: off.offsetX,
              offsetY: off.offsetY,
              oscuridad: cal.oscuridad,
              velocidad: cal.velocidad
            });
            if (typeof o.onProgreso === 'function') {
              o.onProgreso({ uid, trabajo: tr.etiqueta || tr.id, formato: tr.formato, chunk: ci + 1, chunkIdx: ci + 1, totalChunks, enviadas, total: totalB });
            }
            await enviarZpl(uid, lote.zpl, { baseUrl: o.baseUrl, fetchFn: o.fetchFn, writeTimeoutMs: o.writeTimeoutMs });
            bytesTot += lote.zpl.length;
            enviadas += slice.length;
            if (typeof o.onProgreso === 'function') {
              o.onProgreso({ uid, trabajo: tr.etiqueta || tr.id, formato: tr.formato, chunk: ci + 1, chunkIdx: ci + 1, totalChunks, enviadas, total: totalB, listo: true });
            }
          }
          exitosos.push({ ...tr, cantidad: enviadas, bytes: bytesTot, chunks: totalChunks });
        } catch (e) {
          fallidos.push({ ...tr, error: (e && e.message) || String(e), enviadasParcial: enviadas });
        }
      }
    }));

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
    CHUNK_SIZE,
    VELOCIDADES_ZD230,
    CFG_DEF,
    clampMm,
    clampOscuridad,
    clampVelocidad,
    offsetDotsParaFormato,
    calidadParaFormato,
    leerConfig,
    guardarConfig,
    deduplicarImpresoras,
    aliasDe,
    etiquetaVisualImpresora,
    uidParaFormato,
    listarImpresoras,
    enviarZpl,
    imprimirPrueba,
    intercalarSubcajasYUnidades,
    imprimirLotesEnrutados,
    limpiarCache,
    ultimoEstado: () => ultimoEstado
  };

  w.SAR_ZebraPrint = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
