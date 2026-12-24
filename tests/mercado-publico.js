#!/usr/bin/env node
/* Pruebas de Mercado Público y avisos diarios de correo (v21.365 · DECISIONES 4.396).
   Sin red y sin datos personales reales: ejecuta SCRIPT_BITACORA v5 en sandbox vm + mercado-publico.js. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let ok = 0, mal = 0;
async function p(nombre, fn) {
  try { await fn(); ok++; console.log('  OK   ', nombre); }
  catch (e) { mal++; console.error('  FALLA', nombre, '\n       ', e.message); }
}

globalThis.window = globalThis;
globalThis.document = {
  body: { dataset: {} },
  readyState: 'complete',
  addEventListener() {},
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => []
};

const B = require(path.join('..', 'bitacora-oc.js'));
const MP = require(path.join('..', 'mercado-publico.js'));
const SRC_LECTURA = fs.readFileSync(path.join(__dirname, '..', 'correo-lectura.js'), 'utf8');

/** Crea un entorno Google Apps Script simulado en memoria para ejecutar SCRIPT_BITACORA v5. */
function crearEntornoGAS({ correoAvisos = '', ticket = 'TICKET-PRUEBA-NO-PUBLICAR', ocsBitacora = {}, hilosBandeja = [], respFetch, token = 'tok_principal_prueba_1234', tokenBandeja = 'b'.repeat(48), incluirLectura = true } = {}) {
  const props = {};
  if (ticket) props.MP_TICKET = ticket;
  const archivos = {
    'visor_bitacora_oc_v2.json': JSON.stringify({ ultima: '2026-12-22T10:00:00Z', completo: true, ocs: ocsBitacora, sueltos: [], contactos: {} }),
    'visor_bandeja_v1.json': JSON.stringify({ ms: Date.now(), hilos: hilosBandeja })
  };
  const triggers = [];
  const enviados = [];
  const fetchCalls = [];
  const sleeps = [];

  const fileObj = (name) => ({
    getBlob: () => ({ getDataAsString: () => archivos[name] || '' }),
    setContent: (c) => { archivos[name] = String(c); }
  });

  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Intl, Set, Map,
    encodeURIComponent, decodeURIComponent, parseInt, isFinite, isNaN,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    DriveApp: {
      getFilesByName: (name) => {
        let usado = false;
        const existe = Object.prototype.hasOwnProperty.call(archivos, name);
        return {
          hasNext: () => existe && !usado,
          next: () => { usado = true; return fileObj(name); }
        };
      },
      createFile: (name, content) => { archivos[name] = String(content); return fileObj(name); }
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        if (typeof respFetch === 'function') return respFetch(url, opts);
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ Listado: [] }) };
      }
    },
    Utilities: {
      sleep: (ms) => { sleeps.push(ms); },
      formatDate: (d) => new Date(d).toISOString().slice(0, 10).replace(/-/g, '/')
    },
    MailApp: {
      sendEmail: (to, subject, body, op) => { enviados.push({ to, subject, body, html: (op && op.htmlBody) || "" }); }
    },
    GmailApp: {
      search: () => [],
      getMessagesForThreads: () => []
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => 'compras.sar@cormumel.cl' })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        txt,
        setMimeType() { return this; },
        getContent() { return txt; }
      })
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (fn) => {
        const t = { fn, meta: {}, getHandlerFunction: () => fn };
        const b = {
          timeBased: () => b,
          everyMinutes: (n) => { t.meta.everyMinutes = n; return b; },
          everyDays: (n) => { t.meta.everyDays = n; return b; },
          atHour: (h) => { t.meta.atHour = h; return b; },
          nearMinute: (m) => { t.meta.nearMinute = m; return b; },
          inTimezone: (z) => { t.meta.tz = z; return b; },
          create: () => { triggers.push(t); return t; }
        };
        return b;
      }
    }
  };
  sandbox.globalThis = sandbox;

  let code = B.codigoConClaves(token, tokenBandeja, incluirLectura ? SRC_LECTURA : '');
  if (correoAvisos !== null) code = code.replace(/const CORREO_AVISOS = '[^']*';/, () => `const CORREO_AVISOS = ${JSON.stringify(correoAvisos)};`);
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { sandbox, props, archivos, triggers, enviados, fetchCalls, sleeps, token, code };
}

function respuestaMPRaw(oc, codEst, estTxt, opts) {
  const o = opts || {};
  return {
    Cantidad: 1,
    Listado: [{
      Codigo: oc,
      CodigoEstado: codEst,
      Estado: estTxt,
      EstadoProveedor: o.estadoProveedor || estTxt,
      Fechas: {
        FechaCreacion: o.creacion || '2026-12-10T09:00:00',
        FechaEnvio: o.envio || '2026-12-10T10:30:00',
        FechaAceptacion: o.aceptacion !== undefined ? o.aceptacion : '2026-12-11T14:20:00',
        FechaCancelacion: o.cancelacion || null,
        FechaUltimaModificacion: o.ultimaModificacion || '2026-12-11T14:20:00'
      },
      TotalNeto: o.totalNeto != null ? o.totalNeto : 450000,
      Proveedor: {
        Nombre: o.provNombre || 'INSUMOS DEMO SPA',
        RutSucursal: o.provRut || '76.506.381-K',
        NombreContacto: o.provContacto || 'Contacto Demo',
        CargoContacto: o.provCargo || 'Ejecutivo Comercial',
        MailContacto: 'secreto@no-debe-salir.cl',
        FonoContacto: '+56 9 0000 0000'
      },
      Items: {
        Cantidad: 1,
        Listado: [{
          Correlativo: 1,
          Cantidad: 50,
          PrecioNeto: 9000,
          EspecificacionComprador: 'Guante nitrilo talla M caja 100',
          CodigoCategoria: 'NO_DEBE_SALIR'
        }]
      }
    }]
  };
}

(async () => {
  await p('SCRIPT_BITACORA v7: sintaxis válida, constantes obligatorias, sin ticket embebido y disparadores 07/12/17 + 08:30', () => {
    const src = B.SCRIPT_BITACORA;
    assert.doesNotThrow(() => new Function(src), 'SCRIPT_BITACORA tiene error de sintaxis');
    assert.ok(/const SCRIPT_VERSION = 7;/.test(src), "SCRIPT_VERSION debe ser 7");
    assert.ok(/const CORREO_AVISOS = 'matias\.bustos@cormumel\.cl,compras\.sar@cormumel\.cl,mariel\.quintanilla@cormumel\.cl';/.test(src), 'CORREO_AVISOS: las tres direcciones que pidió Matías (22-12-2026)');
    assert.ok(/const ARCHIVO_MERCADO = 'visor_mercado_v1\.json';/.test(src), 'archivo visor_mercado_v1.json');
    assert.ok(/RE_OC_MP = \/\^1298355-\\d\{1,5\}-\[A-Z\]\{2\}\\d\{2\}\$\//.test(src), 'regex estricta de OC');
    assert.ok(/getProperty\('MP_TICKET'\)/.test(src), 'ticket solo desde PropertiesService MP_TICKET');
    const env = crearEntornoGAS();
    env.sandbox.instalar();
    const fns = env.triggers.map(t => ({ fn: t.fn, meta: t.meta }));
    const mpHours = fns.filter(x => x.fn === 'revisarMercado').map(x => x.meta.atHour).sort((a, b) => a - b);
    assert.deepStrictEqual(mpHours, [7, 12, 17], 'disparadores de Mercado Público deben ser 07, 12 y 17');
    const av = fns.find(x => x.fn === 'enviarResumenPendientes');
    assert.ok(av && av.meta.atHour === 8 && av.meta.nearMinute === 30, 'disparador de avisos debe ser 08:30');
  });

  await p('acción adjunto: solo entrega archivos permitidos de correos que ya están en la bitácora', () => {
    const ID = 'abcdef1234567890', env = crearEntornoGAS({ ocsBitacora: { '1298355-901-AG26': { eventos: [{ id: ID, adjuntos: ['orden.pdf', 'grande.pdf', 'macro.exe'] }] } } }); let pedidos = 0;
    const a = (n, peso) => ({ getName: () => n, getSize: () => peso, getContentType: () => 'application/pdf', getBytes: () => [1, 2, 3] }); env.sandbox.GmailApp.getMessageById = (id) => { pedidos++; return { getAttachments: () => [a('otro.pdf', 5), a('orden.pdf', 5), a('grande.pdf', 13 * 1024 * 1024)] }; }; env.sandbox.Utilities.base64Encode = (b) => 'B64:' + b.length;
    const A = env.sandbox.adjunto_; assert.deepStrictEqual([A(ID, 'orden.pdf').ok, A(ID, 'orden.pdf').datos], [true, 'B64:3']); const antes = pedidos;
    ['otro.pdf', 'macro.exe', '../x.pdf'].forEach(n => assert.strictEqual(A(ID, n).ok, false, n)); assert.strictEqual(A('ffffffffffff', 'orden.pdf').ok, false); assert.strictEqual(A("x' OR 1", 'orden.pdf').ok, false); assert.strictEqual(pedidos, antes, 'no abre correos que no corresponden'); assert.ok(/12 MB/.test(A(ID, 'grande.pdf').error));
  });

  await p('acción mercado: valida OC estricta, proyecta solo campos permitidos, mapea 8 estados y registra historialEstados', () => {
    let estadoActual = 4;
    const env = crearEntornoGAS({
      respFetch: (url) => {
        const m = /codigo=([^&]+)/.exec(url);
        const oc = m ? decodeURIComponent(m[1]) : '';
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(respuestaMPRaw(oc, estadoActual, 'Raw', { aceptacion: estadoActual >= 6 ? '2026-12-12T10:00:00' : null })) };
      }
    });
    const post = (body) => JSON.parse(env.sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());

    // Rechaza OC inválidas e inyecciones sin llamar a UrlFetchApp
    for (const mala of ['', '9999999-10-CM26', '1298355-123456-CM26', '1298355-10-cm26&a=1', '1298355-10-C26']) {
      const r = post({ token: env.token, accion: 'mercado', oc: mala });
      assert.strictEqual(r.ok, false, `debió rechazar ${mala}`);
      assert.strictEqual(r.error, 'oc_invalida');
    }
    assert.strictEqual(env.fetchCalls.length, 0, 'no debe consultar API con OC inválida');

    // Consulta válida: primera llamada guarda en visor_mercado_v1.json y devuelve solo campos permitidos
    const r1 = post({ token: env.token, accion: 'mercado', oc: '1298355-936-CM26' });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.desdeCache, false);
    assert.strictEqual(r1.datos.codigoEstado, 4);
    assert.strictEqual(r1.datos.estado, 'enviada');
    assert.strictEqual(r1.datos.proveedor.mail, undefined);
    assert.strictEqual(r1.datos.proveedor.MailContacto, undefined);
    assert.deepStrictEqual(Object.keys(r1.datos.proveedor).sort(), ['cargo', 'contacto', 'nombre', 'rut']);
    assert.deepStrictEqual(Object.keys(r1.datos.fechas).sort(), ['aceptacion', 'cancelacion', 'creacion', 'envio', 'ultimaModificacion']);
    assert.deepStrictEqual(Object.keys(r1.datos.items[0]).sort(), ['cantidad', 'especificacion', 'precioNeto']);
    assert.strictEqual(r1.datos.historialEstados.length, 1);
    assert.strictEqual(r1.datos.historialEstados[0].codigoEstado, 4);

    // Segunda llamada sin forzar usa caché de 6 h
    const r2 = post({ token: env.token, accion: 'mercado', oc: '1298355-936-CM26' });
    assert.strictEqual(r2.desdeCache, true);
    assert.strictEqual(env.fetchCalls.length, 1);

    // Con forzar: true antes de 60 s respeta mínimo de 60 s
    const r3 = post({ token: env.token, accion: 'mercado', oc: '1298355-936-CM26', forzar: true });
    assert.strictEqual(r3.desdeCache, true);
    assert.strictEqual(r3.minimoEspera, true);
    assert.strictEqual(env.fetchCalls.length, 1);

    // Simulando que pasaron 70 s y cambió a 6 (aceptada), forzar refresca y agrega cambio a historialEstados
    const cache = JSON.parse(env.archivos['visor_mercado_v1.json']);
    cache.ordenes['1298355-936-CM26'].consultadoMs = Date.now() - 70000;
    env.archivos['visor_mercado_v1.json'] = JSON.stringify(cache);
    estadoActual = 6;
    const r4 = post({ token: env.token, accion: 'mercado', oc: '1298355-936-CM26', forzar: true });
    assert.strictEqual(r4.desdeCache, false);
    assert.strictEqual(r4.datos.codigoEstado, 6);
    assert.strictEqual(r4.datos.estado, 'aceptada');
    assert.strictEqual(r4.datos.historialEstados.length, 2);
    assert.strictEqual(r4.datos.historialEstados[1].codigoEstado, 6);

    // Verifica mapeo exacto de los 8 códigos de estado
    const esperados = {
      4: 'enviada', 5: 'en proceso', 6: 'aceptada', 9: 'cancelada',
      12: 'recepción conforme', 13: 'pendiente de recepcionar',
      14: 'recepcionada parcialmente', 15: 'recepción conforme incompleta'
    };
    Object.keys(esperados).forEach(k => {
      const n = env.sandbox.normalizarOCMercado_('1298355-1-CM26', { CodigoEstado: Number(k) }, null, '2026-12-22T10:00:00Z');
      assert.strictEqual(n.estado, esperados[k], `estado ${k}`);
    });
  });

  await p('seguridad MP_TICKET: nunca aparece en respuesta, archivo Drive ni errores de UrlFetchApp', () => {
    const secreto = 'SECRETO-MP-99887766';
    const envSin = crearEntornoGAS({ ticket: '' });
    const rSin = JSON.parse(envSin.sandbox.doPost({ postData: { contents: JSON.stringify({ token: envSin.token, accion: 'mercado', oc: '1298355-100-CM26' }) } }).getContent());
    assert.strictEqual(rSin.ok, false);
    assert.strictEqual(rSin.error, 'sin_ticket_mp');

    const envErr = crearEntornoGAS({
      ticket: secreto,
      respFetch: (url) => { throw new Error('Falló conexión a ' + url); }
    });
    const rawErr = envErr.sandbox.doPost({ postData: { contents: JSON.stringify({ token: envErr.token, accion: 'mercado', oc: '1298355-100-CM26' }) } }).getContent();
    assert.ok(!rawErr.includes(secreto), 'el ticket jamás debe filtrarse en un error');
    assert.strictEqual(JSON.parse(rawErr).error, 'mp_red');
  });

  await p('revisarMercado: solo no cerradas de últimos 90 días en d.ocs, pausa 300 ms y tope 150', () => {
    const ahora = Date.now();
    const reciente = new Date(ahora - 5 * 86400000).toISOString();
    const vieja = new Date(ahora - 120 * 86400000).toISOString();
    const ocsBitacora = {
      '1298355-101-CM26': { eventos: [{ fecha: reciente }] },   // abierta reciente → consultar
      '1298355-102-CM26': { eventos: [{ fecha: reciente }] },   // cerrada (12) → omitir
      '1298355-103-CM26': { eventos: [{ fecha: vieja }] },      // > 90 días → omitir
      '1298355-104-AG26': { eventos: [{ fecha: reciente }] }    // abierta reciente → consultar
    };
    const env = crearEntornoGAS({
      ocsBitacora,
      respFetch: (url) => {
        const oc = decodeURIComponent(/codigo=([^&]+)/.exec(url)[1]);
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(respuestaMPRaw(oc, 6, 'Aceptada')) };
      }
    });
    env.archivos['visor_mercado_v1.json'] = JSON.stringify({
      ordenes: { '1298355-102-CM26': { codigo: '1298355-102-CM26', codigoEstado: 12, estado: 'recepción conforme', consultadoMs: ahora - 90000000 } }
    });
    const r = env.sandbox.revisarMercado();
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.revisadas, 2);
    assert.deepStrictEqual(env.sleeps, [300], 'debe pausar 300 ms entre consultas');
    assert.ok(env.fetchCalls.every(c => !c.url.includes('102') && !c.url.includes('103')));
  });

  await p('mercado-publico.js: consultar valida OC, detecta script antiguo y diferencias es pura sobre los 5 campos', async () => {
    assert.strictEqual(typeof MP.consultar, 'function');
    assert.strictEqual(typeof MP.diferencias, 'function');

    // consultar rechaza formato inválido sin tocar fetch
    let llamadas = 0;
    const rInv = await MP.consultar('OC-MALA', false, {
      config: { url: 'https://script.google.com/macros/s/x/exec', token: 'tok1234567890' },
      fetchFn: async () => { llamadas++; return { json: async () => ({}) }; }
    });
    assert.strictEqual(rInv.ok, false);
    assert.strictEqual(rInv.error, 'oc_invalida');
    assert.strictEqual(llamadas, 0);

    // consultar detecta script antiguo (v4 sin datos)
    const rOld = await MP.consultar('1298355-936-CM26', true, {
      config: { url: 'https://script.google.com/macros/s/x/exec', token: 'tok1234567890' },
      fetchFn: async (u, init) => {
        const body = JSON.parse(init.body);
        assert.deepStrictEqual(body, { token: 'tok1234567890', accion: 'mercado', oc: '1298355-936-CM26', forzar: true });
        return { json: async () => ({ ok: true, scriptVersion: 4, ocs: {} }) };
      }
    });
    assert.strictEqual(rOld.ok, false);
    assert.strictEqual(rOld.scriptAntiguo, true);

    // diferencias: coincidencia completa → 0 diferencias
    const ocOk = {
      numeroOC: '1298355-936-CM26',
      emitida: '2026-12-10',
      aceptada: '2026-12-11',
      rutProveedor: '76506381-k',
      datos: { totalNeto: 450000 },
      cerrada: false
    };
    const mpOk = {
      codigo: '1298355-936-CM26',
      codigoEstado: 6,
      estado: 'aceptada',
      fechas: { creacion: '2026-12-09T18:00:00', envio: '2026-12-10T10:30:00', aceptacion: '2026-12-11T14:20:00', cancelacion: '', ultimaModificacion: '2026-12-11T14:20:00' },
      totalNeto: 450000,
      proveedor: { nombre: 'INSUMOS DEMO SPA', rut: '76.506.381-K', contacto: 'Demo', cargo: 'Ventas' }
    };
    const snap = JSON.stringify(ocOk);
    const d0 = MP.diferencias(ocOk, mpOk);
    assert.strictEqual(d0.hayDiferencias, false);
    assert.strictEqual(JSON.stringify(ocOk), snap, 'diferencias debe ser pura y no mutar la OC');

    // diferencias: detecta faltantes y discrepancias en aceptación, emisión, neto, RUT y estado
    const ocDif = {
      numeroOC: '1298355-936-CM26',
      emitida: '2026-12-08',
      aceptada: '',
      rutProveedor: '99.111.222-3',
      datos: { totalNeto: 400000 },
      cerrada: false
    };
    const d1 = MP.diferencias(ocDif, { ...mpOk, codigoEstado: 9, estado: 'cancelada' });
    assert.strictEqual(d1.hayDiferencias, true);
    assert.strictEqual(d1.porCampo.aceptacion.tipo, 'falta_en_visor');
    assert.strictEqual(d1.porCampo.emision.tipo, 'no_coincide');
    assert.strictEqual(d1.porCampo.neto.tipo, 'no_coincide');
    assert.strictEqual(d1.porCampo.rut.tipo, 'no_coincide');
    assert.strictEqual(d1.porCampo.estado.tipo, 'no_coincide');
  });

  await p('PARTE 2: codigoConClaves incrusta correo-lectura.js (vía fetch) y resumenPendientes_ respeta apagado, lista fija, día hábil, 1/día y texto corto', async () => {
    // cargarCorreoLectura con fetch del propio sitio
    let urlPedida = '';
    const cargado = await B.cargarCorreoLectura(async (u) => {
      urlPedida = u;
      return { ok: true, text: async () => SRC_LECTURA };
    });
    assert.ok(urlPedida.includes('correo-lectura.js'));
    assert.ok(cargado.includes('SAR_CorreoLectura'));
    const incrustado = B.codigoConClaves('clave_ok_12345', 'a'.repeat(48));
    assert.ok(incrustado.includes('window.SAR_CorreoLectura = api'));
    assert.doesNotThrow(() => new Function(incrustado));

    const hiloPendiente = {
      hilo: 'h-demo-1',
      asunto: 'Consulta urgente despacho OC 1298355-936-CM26',
      mensajes: [{
        id: 'm-demo-1',
        fecha: '2026-12-22T10:00:00Z',
        dir: 'RECIBIDO',
        de: 'Coordinacion Demo <coord@proveedor-demo.cl>',
        para: 'compras.sar@cormumel.cl',
        cc: '',
        texto: 'Estimados, por favor confirmar horario de recepción a más tardar el 23-12-2026. DETALLE_INTERNO_LARGO_QUE_NO_DEBE_COPIARSE_ENTERO_EN_EL_AVISO ' + 'texto extra de relleno '.repeat(25),
        adjuntos: []
      }]
    };
    const hiloInfo = {
      hilo: 'h-demo-2',
      asunto: 'Acuso recibo',
      mensajes: [{
        id: 'm-demo-2',
        fecha: '2026-12-22T09:00:00Z',
        dir: 'RECIBIDO',
        de: 'Proveedor Demo <info@proveedor-demo.cl>',
        para: 'compras.sar@cormumel.cl',
        cc: '',
        texto: 'Acuso recibo, muchas gracias.',
        adjuntos: []
      }]
    };

    // 1) Apagado por defecto
    const envOff = crearEntornoGAS({ correoAvisos: '', hilosBandeja: [hiloPendiente] });
    const rOff = envOff.sandbox.resumenPendientes_('2026-12-22T11:30:00Z');
    assert.strictEqual(rOff.enviado, false);
    assert.strictEqual(rOff.motivo, 'apagado');
    assert.strictEqual(envOff.enviados.length, 0);

    // 2) Dirección fuera de lista fija rechazada (incluyendo listas con coma)
    for (const malo of ['externo@gmail.com', 'compras.sar@cormumel.cl,otro@cormumel.cl']) {
      const envBad = crearEntornoGAS({ correoAvisos: malo, hilosBandeja: [hiloPendiente] });
      const rBad = envBad.sandbox.resumenPendientes_('2026-12-22T11:30:00Z');
      assert.strictEqual(rBad.enviado, false);
      assert.strictEqual(rBad.motivo, 'destinatario_no_permitido');
      assert.strictEqual(envBad.enviados.length, 0);
    }

    // 3) Fin de semana (sábado 2026-12-26) no envía
    const envFds = crearEntornoGAS({ correoAvisos: 'matias.bustos@cormumel.cl', hilosBandeja: [hiloPendiente] });
    const rFds = envFds.sandbox.resumenPendientes_('2026-12-26T11:30:00Z');
    assert.strictEqual(rFds.enviado, false);
    assert.strictEqual(rFds.motivo, 'fin_de_semana');
    assert.strictEqual(envFds.enviados.length, 0);

    // 4) Día hábil sin pendientes (solo informativo) no envía
    const envVacio = crearEntornoGAS({ correoAvisos: 'compras.sar@cormumel.cl', hilosBandeja: [hiloInfo] });
    const rVacio = envVacio.sandbox.resumenPendientes_('2026-12-22T11:30:00Z');
    assert.strictEqual(rVacio.enviado, false);
    assert.strictEqual(rVacio.motivo, 'sin_pendientes');
    assert.strictEqual(envVacio.enviados.length, 0);

    // 5) Día hábil (martes 2026-12-22) con 1 pendiente envía 1 solo correo corto con qué piden, de quién, plazo y enlace
    const envOk = crearEntornoGAS({ correoAvisos: 'matias.bustos@cormumel.cl', hilosBandeja: [hiloPendiente, hiloInfo] });
    const rOk = envOk.sandbox.resumenPendientes_('2026-12-22T11:30:00Z');
    assert.strictEqual(rOk.enviado, true);
    assert.strictEqual(rOk.total, 1);
    assert.strictEqual(envOk.enviados.length, 1);
    const mail = envOk.enviados[0];
    assert.strictEqual(mail.to, 'matias.bustos@cormumel.cl');
    assert.ok(mail.body.includes("Coordinacion Demo"), 'debe incluir remitente');
    assert.ok(mail.body.includes("Vence mañana"), 'debe incluir plazo');
    assert.ok(mail.body.includes('confirmar horario'), 'debe incluir qué piden');
    assert.ok(mail.body.includes('https://sarinventario.web.app/#view-correos'), 'debe incluir enlace a Correos por atender');
    assert.ok(!mail.body.includes('DETALLE_INTERNO_LARGO_QUE_NO_DEBE_COPIARSE_ENTERO_EN_EL_AVISO'), 'no debe incluir cuerpo completo');

    // 5a) Con el diseño del Visor, sin ejecutar ni dibujar lo que venga dentro de un correo, y una prueba que va solo a compras.sar
    assert.ok(/^<!DOCTYPE html>/.test(mail.html) && mail.html.includes('assets/logo-acta.png') && mail.html.includes('Vence mañana') && mail.html.includes('Abrir en el Visor'), 'correo con diseño');
    assert.ok(/^Visor SAR · Hoy: 1 correo de 1 persona$/.test(mail.subject), mail.subject);
    assert.ok(mail.html.length < 100000, 'Gmail corta los correos de más de 102 KB');
    const raro = crearEntornoGAS({ correoAvisos: null, hilosBandeja: [{ hilo: 'h-raro', asunto: 'Multa urgente <img src=x onerror=alert(1)>', mensajes: [{ ...hiloPendiente.mensajes[0], id: 'm-raro', texto: '¿Pueden confirmar <script>alert(1)</script> la entrega?' }] }] });
    assert.strictEqual(raro.sandbox.resumenPendientes_('2026-12-22T11:30:00Z').enviado, true);
    assert.ok(!/<script|<img src=x/i.test(raro.enviados[0].html) && /&lt;(img|script)/.test(raro.enviados[0].html), 'el contenido del correo va escapado');
    /* Una persona ocupa un renglón aunque haya escrito varias veces; más de 5 personas no alargan el correo */
    const mucho = crearEntornoGAS({ correoAvisos: null, hilosBandeja: Array.from({ length: 16 }, (_, i) => ({ hilo: 'h-m' + i, asunto: 'Multa ' + i, mensajes: [{ ...hiloPendiente.mensajes[0], id: 'm-m' + i, de: `Persona ${i % 8} <p${i % 8}@x.cl>`, texto: 'Le pido responder a la brevedad los descargos por la multa.' }] })) });
    mucho.sandbox.resumenPendientes_('2026-12-22T11:30:00Z'); const mm = mucho.enviados[0];
    assert.ok(/Hoy: 16 correos de 8 personas/.test(mm.subject), mm.subject); assert.strictEqual((mm.html.match(/2 correos<\/span>/g) || []).length, 5); assert.ok(/También hoy: Persona \d, Persona \d, Persona \d\./.test(mm.html));
    const prueba = crearEntornoGAS({ correoAvisos: null, hilosBandeja: [hiloPendiente] });
    assert.strictEqual(prueba.sandbox.resumenPendientes_('2026-12-26T11:30:00Z', true).enviado, true, 'la prueba sale cualquier día');
    assert.strictEqual(prueba.enviados[0].to, 'compras.sar@cormumel.cl');
    assert.strictEqual(prueba.sandbox.resumenPendientes_('2026-12-28T11:30:00Z').enviado, true, 'la prueba no gasta el envío del día');

    // 5b) Tal como se entrega: va a las tres direcciones, y no repite lo ya resuelto en el Visor ni sale en feriado
    const tres = crearEntornoGAS({ correoAvisos: null, hilosBandeja: [hiloPendiente] });
    assert.strictEqual(tres.sandbox.resumenPendientes_('2026-12-22T11:30:00Z').enviado, true);
    assert.strictEqual(tres.enviados[0].to, 'matias.bustos@cormumel.cl,compras.sar@cormumel.cl,mariel.quintanilla@cormumel.cl');
    const hecho = crearEntornoGAS({ correoAvisos: null, hilosBandeja: [hiloPendiente] });
    const post = (b) => JSON.parse(hecho.sandbox.doPost({ postData: { contents: JSON.stringify(b) } }).getContent());
    assert.strictEqual(post({ token: hecho.token, accion: 'bandeja-marcas', marcas: {} }).ok, false, 'la clave de la Bitácora no sirve para marcar');
    assert.strictEqual(post({ token: 'b'.repeat(48), accion: 'bandeja-marcas', marcas: { 'h-demo-1': { estado: 'RESUELTO', hastaMsg: 'm-demo-1', nota: 'no se guarda' }, 'malo/..': { estado: 'X' } } }).guardadas, 1);
    assert.strictEqual(hecho.sandbox.resumenPendientes_('2026-12-22T11:30:00Z').motivo, 'sin_pendientes');
    const nav = B.codigoConClaves('clave_ok_12345', 'a'.repeat(48)); assert.ok(/const FERIADOS_CL = \[/.test(nav));

    // 6) Segunda llamada el mismo día no vuelve a enviar
    const rDup = envOk.sandbox.resumenPendientes_('2026-12-22T15:00:00Z');
    assert.strictEqual(rDup.enviado, false);
    assert.strictEqual(rDup.motivo, 'ya_enviado_hoy');
    assert.strictEqual(envOk.enviados.length, 1);
  });

  await p('contactos antiguos: recorre hacia atrás por partes, retoma donde quedó, no repite y no desplaza lo reciente', async () => {
    const env = crearEntornoGAS({}), G = env.sandbox.GmailApp, pedidas = [];
    const msj = (de, dia, cuerpo) => ({ getFrom: () => de, getDate: () => new Date(dia), getPlainBody: () => cuerpo });
    const hilo = (n) => ({ getFirstMessageSubject: () => `OC 1298355-${n}-AG25`, msgs: n === 7 ? [{ getFrom: () => { throw new Error('correo raro'); }, getPlainBody: () => '' }]
      : [msj('Compras <compras.sar@cormumel.cl>', '2025-05-01T10:00:00Z', 'Consulta'), msj('Ana Demo <ana@proveedor-demo.cl>', '2025-05-02T10:00:00Z', 'Hola\nSaludos\nAna Demo\nEjecutiva de Ventas\nFono: +56 9 1234 5678')] });
    const todos = Array.from({ length: 60 }, (_, i) => hilo(i + 1));
    G.search = (q, ini, n) => { pedidas.push([q, ini]); return todos.slice(ini, ini + n); }; G.getMessagesForThreads = (h) => h.map(x => x.msgs);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(env.sandbox.contactosAtras_(1000))), {}); assert.strictEqual(pedidas.length, 0, 'sin tiempo no empieza');
    const antes = JSON.parse(env.archivos['visor_bitacora_oc_v2.json']); antes.contactos = { 'ana@proveedor-demo.cl': { correo: 'ana@proveedor-demo.cl', nombre: 'Ana Demo', cargo: '', telefonos: [], ordenes: ['1298355-900-AG26'], primeraFecha: '2026-12-01T00:00:00Z', ultimaFecha: '2026-12-01T00:00:00Z' } }; env.archivos['visor_bitacora_oc_v2.json'] = JSON.stringify(antes);
    env.props.CONTACTOS_ATRAS = JSON.stringify({ antes: '2026/12/23', ini: 25, listo: false });   // una corrida anterior se cortó después de la primera parte
    const r = env.sandbox.contactosAtras_(60000); assert.strictEqual(r.listo, true); assert.deepStrictEqual(pedidas.map(x => x[1]), [25, 50]); assert.ok(/before:2026\/12\/23$/.test(pedidas[0][0]));
    env.props.CONTACTOS_ATRAS = JSON.stringify({ antes: '2026/12/23', ini: 0, listo: false }); env.sandbox.contactosAtras_(60000);
    const c = JSON.parse(env.archivos['visor_bitacora_oc_v2.json']).contactos; assert.deepStrictEqual(Object.keys(c), ['ana@proveedor-demo.cl'], 'los correos propios no son contactos');
    const x = c['ana@proveedor-demo.cl']; assert.strictEqual(x.ordenes[0], '1298355-900-AG26'); assert.strictEqual(x.ordenes.length, 40); assert.deepStrictEqual(x.telefonos, ['+56 9 1234 5678']); assert.strictEqual(x.cargo, 'Ejecutiva de Ventas'); assert.strictEqual(x.ultimaFecha, '2026-12-01T00:00:00Z');
    /* v6: de paso completa los correos antiguos guardados sin el texto reenviado, sin tocar los ya completos */
    const d0 = JSON.parse(env.archivos['visor_bitacora_oc_v2.json']); d0.ocs['1298355-901-AG26'] = { eventos: [{ id: 'viejo', resumen: 'Consulta' }, { id: 'nuevo', v: 2, resumen: 'igual' }] }; env.archivos['visor_bitacora_oc_v2.json'] = JSON.stringify(d0);
    const m1 = msj('Conta <c@cormumel.cl>', '2026-12-01T10:00:00Z', 'Consulta\n---------- Forwarded message ---------\nDe: P <p@p.cl>\n\nOC 1298355-901-AG26: tardan 15 días hábiles'), m2 = msj('Conta <c@cormumel.cl>', '2026-12-01T10:00:00Z', 'otro'); m1.getId = () => 'viejo'; m2.getId = () => 'nuevo'; G.search = (q, ini) => ini ? [] : [{ getFirstMessageSubject: () => 'Fwd', msgs: [m1, m2] }];
    env.props.CONTACTOS_ATRAS = JSON.stringify({ antes: '2026/12/23', ini: 0, listo: false }); env.sandbox.contactosAtras_(60000); const ev = JSON.parse(env.archivos['visor_bitacora_oc_v2.json']).ocs['1298355-901-AG26'].eventos;
    assert.ok(/REENVIADO[\s\S]*tardan 15 días hábiles/.test(ev[0].resumen), ev[0].resumen); assert.strictEqual(ev[0].v, 2); assert.strictEqual(ev[1].resumen, 'igual');
    const n = pedidas.length; env.sandbox.contactosAtras_(60000); assert.strictEqual(pedidas.length, n, 'terminado, no vuelve a leer');
  });

  console.log(`\n${ok} ok, ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
