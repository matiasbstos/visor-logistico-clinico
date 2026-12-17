/* Pruebas unitarias del generador ZPL puro (zebra-zpl.js) y cliente Zebra Browser Print (zebra-print.js) — v21.345 (DECISIONES 4.375).
   Uso: node tests/zebra-zpl.js */
const assert = require('assert');
globalThis.window = globalThis;

// Mock mínimo de localStorage para Node
const _store = new Map();
globalThis.localStorage = {
  getItem: (k) => (_store.has(k) ? _store.get(k) : null),
  setItem: (k, v) => { _store.set(k, String(v)); },
  removeItem: (k) => { _store.delete(k); },
  clear: () => { _store.clear(); }
};

const Z = require('../zebra-zpl.js');
const ZP = require('../zebra-print.js');

let ok = 0, mal = 0;
const pruebas = [];
const t = (nombre, fn) => pruebas.push([nombre, fn]);

const DEVICE_100 = {
  deviceType: 'printer',
  uid: 'd5n260100298',
  provider: 'com.zebra.ds.webdriver.desktop.provider.DefaultDeviceProvider',
  name: 'd5n260100298',
  connection: 'usb',
  version: 5,
  manufacturer: 'Zebra Technologies'
};

const DEVICE_50 = {
  deviceType: 'printer',
  uid: 'd5n260100318',
  provider: 'com.zebra.ds.webdriver.desktop.provider.DefaultDeviceProvider',
  name: 'd5n260100318',
  connection: 'usb',
  version: 5,
  manufacturer: 'Zebra Technologies'
};

const bultoBase = (o) => ({
  folio: 'BUL-2026-007030',
  nombre: 'APÓSITO ESTÉRIL PAÑO 10X20',
  codigoSAR: 'SAR-000083',
  lote: 'LOTE-2026A',
  vence: '2028-09-30',
  bodega: 'Bodega Central',
  bodegaActual: 'Bodega CAM',
  proveedor: 'CRANBERRY CHILE SPA',
  oc: '1298355-900-SE26',
  rec: 'REC-2026-000120',
  fechaRecepcion: '2026-12-15',
  contenido: 200,
  inicial: 200,
  porCaja: 200,
  totalGrupo: 400,
  n: 1,
  de: 2,
  estado: 'CERRADA',
  ...o
});

t('dimensiones ^PW/^LL en 203 y 300 dpi, ^CI28, calibración ^LS/^LT y copias ^PQ', () => {
  const r100_203 = Z.generarEtiqueta(bultoBase(), { formato: '100x60', dpi: 203, offsetX: 6, offsetY: -4, copias: 3 });
  assert.strictEqual(r100_203.pw, 800);
  assert.strictEqual(r100_203.ll, 480);
  assert.ok(r100_203.zpl.includes('^CI28'), 'incluye UTF-8 ^CI28');
  assert.ok(r100_203.zpl.includes('^PW800') && r100_203.zpl.includes('^LL480'));
  assert.ok(r100_203.zpl.includes('^LS6') && r100_203.zpl.includes('^LT-4'));
  assert.ok(r100_203.zpl.includes('^PQ3,0,1,Y'));
  assert.ok(r100_203.zpl.includes('^GFA,288,288,6,'), 'incluye logo monocromo ^GFA en 100x60');
  assert.ok(r100_203.zpl.includes('^BQN,2,4^FDLA,https://sarinventario.web.app/#bulto=BUL-2026-007030^FS'), 'incluye QR nativo en 100x60');

  const r50_203 = Z.generarEtiqueta(bultoBase(), { formato: '50x30', dpi: 203 });
  assert.strictEqual(r50_203.pw, 400);
  assert.strictEqual(r50_203.ll, 240);
  assert.ok(r50_203.zpl.includes('^PW400') && r50_203.zpl.includes('^LL240'));
  assert.ok(!r50_203.zpl.includes('^BQ'), '50x30 NO incluye QR');
  assert.ok(r50_203.zpl.includes('^GFA,72,72,3,'), '50x30 incluye logo compacto ^GFA (24x24 dots a 203 dpi)');

  const r100_300 = Z.generarEtiqueta(bultoBase(), { formato: '100x60', dpi: 300 });
  assert.strictEqual(r100_300.pw, 1181);
  assert.strictEqual(r100_300.ll, 709);
  assert.ok(r100_300.zpl.includes('^PW1181') && r100_300.zpl.includes('^LL709'));

  const r50_300 = Z.generarEtiqueta(bultoBase(), { formato: '50x30', dpi: 300 });
  assert.strictEqual(r50_300.pw, 591);
  assert.strictEqual(r50_300.ll, 354);
  assert.ok(r50_300.zpl.includes('^PW591') && r50_300.zpl.includes('^LL354'));
  assert.ok(r50_300.zpl.includes('^GFA,200,200,5,'), '50x30 a 300 dpi escala logo compacto ^GFA (40x40 dots)');
});

t('Code 128 nativo ^BCN con quiet zone >= 28 dots (3.5 mm a 203 dpi) en ambos formatos', () => {
  const r100 = Z.generarEtiqueta(bultoBase({ folio: 'BUL-2026-007030' }), { formato: '100x60', dpi: 203 });
  const r50 = Z.generarEtiqueta(bultoBase({ folio: 'BUL-2026-007030' }), { formato: '50x30', dpi: 203 });
  assert.ok(r100.zpl.includes('^BCN,') && r100.zpl.includes('^FDBUL-2026-007030^FS'));
  assert.ok(r50.zpl.includes('^BCN,') && r50.zpl.includes('^FDBUL-2026-007030^FS'));
  assert.ok(r100.quietZoneDots >= 28, `quiet zone 100x60 >= 28 dots (${r100.quietZoneDots})`);
  assert.ok(r50.quietZoneDots >= 28, `quiet zone 50x30 >= 28 dots (${r50.quietZoneDots})`);
  const r50_300 = Z.generarEtiqueta(bultoBase({ folio: 'BUL-2026-007030' }), { formato: '50x30', dpi: 300 });
  assert.ok(r50_300.quietZoneDots >= 42, `quiet zone 50x30 300dpi >= 42 dots (${r50_300.quietZoneDots})`);
});

t('sanitización estricta de caracteres de control ZPL (^ y ~) en textos libres y folios', () => {
  const malicioso = bultoBase({
    nombre: 'GASA ^XZ^XA~JR ESTERIL',
    proveedor: 'PROV ^FO0,0~SD30 SPA',
    lote: 'L^1~2',
    oc: 'OC^99~1'
  });
  const r = Z.generarEtiqueta(malicioso, { formato: '100x60', dpi: 203 });
  // Extraer todos los valores ^FD...^FS y asegurar que ninguno contenga ^ ni ~ inyectados
  const camposFD = [...r.zpl.matchAll(/\^FD([^\^]*)\^FS/g)].map(m => m[1]);
  assert.ok(camposFD.length >= 6);
  camposFD.forEach(c => {
    assert.ok(!c.includes('^') && !c.includes('~'), 'campo ^FD sanitizado: ' + c);
  });
  assert.ok(!r.zpl.includes('~JR') && !r.zpl.includes('~SD30'), 'ningún comando ~ inyectado');
  assert.strictEqual(r.zpl.match(/\^XA/g).length, 1, 'solo 1 ^XA');
  assert.strictEqual(r.zpl.match(/\^XZ/g).length, 1, 'solo 1 ^XZ');
});

t('etiqueta interior incluye "Va dentro de <padre>" y correlativo INT n/de en 100x60 y 50x30', () => {
  const bInt = bultoBase({
    folio: 'BUL-2026-007032',
    nivel: 'interior',
    padre: 'BUL-2026-007030',
    padreN: 1,
    padreDe: 2,
    n: 2,
    de: 4,
    contenido: 50,
    inicial: 50
  });
  const r100 = Z.generarEtiqueta(bInt, { formato: '100x60' });
  const r50 = Z.generarEtiqueta(bInt, { formato: '50x30' });
  assert.ok(r100.zpl.includes('Va dentro de BUL-2026-007030'), '100x60 muestra Va dentro de');
  assert.ok(r100.zpl.includes('INT 2/4'), '100x60 muestra correlativo INT 2/4');
  assert.ok(r50.zpl.includes('Va dentro de BUL-2026-007030'), '50x30 muestra Va dentro de');
  assert.ok(r50.zpl.includes('INT 2/4'), '50x30 muestra correlativo INT 2/4');
});

t('modo S/L sin vencimiento muestra fecha de ingreso/OC y respeta incluirBodega (false por defecto)', () => {
  const bSL = bultoBase({ lote: 'S/L', vence: '', oc: '1298355-400-CM26', fechaRecepcion: '2026-12-16' });
  const rSinBod = Z.generarEtiqueta(bSL, { formato: '100x60' });
  assert.ok(rSinBod.zpl.includes('Lote S/L · Ing 16-12-2026 · OC 1298355-400-CM26'), 'S/L incluye fecha ingreso y OC');
  assert.ok(rSinBod.zpl.includes('Sin vencimiento'));
  assert.ok(!rSinBod.zpl.includes('Bodega CAM') && !rSinBod.zpl.includes('Bodega Central'), 'bodega omitida por defecto');

  const rConBod = Z.generarEtiqueta(bSL, { formato: '100x60', incluirBodega: true });
  assert.ok(rConBod.zpl.includes('Bodega CAM'), 'con incluirBodega: true imprime bodegaActual');

  const r50SL = Z.generarEtiqueta(bSL, { formato: '50x30' });
  assert.ok(r50SL.zpl.includes('S/L · 16-12-2026'), '50x30 S/L muestra fecha de ingreso');
});

t('generarEtiquetaIdentificacion genera etiqueta física clara con logo ^GFA en 100x60 y 50x30 (y timeout inicial 6s)', () => {
  const id100 = Z.generarEtiquetaIdentificacion('d5n260100298', { formato: '100x60', alias: 'Zebra Grande 100x60', dpi: 203 });
  assert.ok(id100.includes('^PW800') && id100.includes('^LL480'));
  assert.ok(id100.includes('^GFA,288,288,6,'), 'etiqueta ID 100x60 incluye logo ^GFA');
  assert.ok(id100.includes('ZEBRA ZD230 · 203 dpi'));
  assert.ok(id100.includes('S/N: d5n260100298'));
  assert.ok(id100.includes('ROLLO 100 x 60 mm'));
  assert.ok(id100.includes('Zebra Grande 100x60'));
  assert.ok(id100.includes('^FDd5n260100298^FS'));

  const id50 = Z.generarEtiquetaIdentificacion('d5n260100318', { formato: '50x30', alias: 'Zebra Pequeña 50x30', dpi: 203 });
  assert.ok(id50.includes('^PW400') && id50.includes('^LL240'));
  assert.ok(id50.includes('^GFA,72,72,3,'), 'etiqueta ID 50x30 incluye logo compacto ^GFA');
  assert.ok(id50.includes('S/N: d5n260100318'));
  assert.ok(id50.includes('ROLLO 50 x 30 mm'));

  // Etiquetas operativas 50x30 (Caja Principal, Interior y Unidad) conservan ^GFA en banda superior y quiet zone >= 28 dots
  const opCaja = Z.generarEtiqueta(bultoBase(), { formato: '50x30', dpi: 203 });
  const opInt = Z.generarEtiqueta(bultoBase({ nivel: 'interior', padre: 'BUL-2026-007030', folio: 'BUL-2026-007031', n: 1, de: 2 }), { formato: '50x30', dpi: 203 });
  const opUni = Z.generarEtiqueta(bultoBase({ nivel: 'unidad', folio: 'UNI-2026-007032', contenido: 1, inicial: 1 }), { formato: '50x30', dpi: 203 });
  [opCaja, opInt, opUni].forEach(r => {
    assert.ok(r.zpl.includes('^GFA,72,72,3,'), 'operativa 50x30 incluye logo ^GFA');
    assert.ok(r.quietZoneDots >= 28, 'quiet zone >= 28 dots preservada en 50x30');
  });

  // Timeout inicial de detección en Zebra Browser Print = 6000 ms
  assert.strictEqual(ZP.TIMEOUT_LISTAR_MS, 6000);
});

t('deduplicarImpresoras prioriza connection === "usb" sobre driver duplicado por uid', () => {
  const dup = [
    { ...DEVICE_100, connection: 'driver', name: 'ZDesigner ZD230-203dpi ZPL' },
    DEVICE_100,
    DEVICE_50,
    { ...DEVICE_50, connection: 'driver', name: 'ZDesigner ZD230 (Copia 1)' }
  ];
  const res = ZP.deduplicarImpresoras(dup);
  assert.strictEqual(res.length, 2);
  assert.ok(res.every(d => d.connection === 'usb'), 'ambas quedan con conexión usb');
  assert.deepStrictEqual(res.map(d => d.uid), ['d5n260100298', 'd5n260100318']);
});

t('enrutamiento automático mixto a 2 uid (100x60 y 50x30) enviando el objeto device exacto', async () => {
  ZP.limpiarCache();
  localStorage.clear();
  ZP.guardarConfig({ impresora100x60: 'd5n260100298', impresora50x30: 'd5n260100318', dpi: 203 });
  const envios = [];
  const fetchMock = async (url, init) => {
    if (url.endsWith('/available')) {
      return { ok: true, status: 200, json: async () => ({ printer: [DEVICE_100, DEVICE_50] }) };
    }
    if (url.endsWith('/write')) {
      envios.push({ url, payload: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => '' };
    }
    throw new Error('URL inesperada: ' + url);
  };

  const m1 = bultoBase({ folio: 'BUL-2026-007030' });
  const i1 = bultoBase({ folio: 'BUL-2026-007031', nivel: 'interior', padre: 'BUL-2026-007030', n: 1, de: 2, contenido: 100, inicial: 100 });
  const res = await ZP.imprimirLotesEnrutados([
    { id: 'maestras', etiqueta: 'Caja Principal', bultos: [m1], formato: '100x60', incluirBodega: false },
    { id: 'interiores', etiqueta: 'Interiores', bultos: [i1], formato: '50x30', incluirBodega: false }
  ], { fetchFn: fetchMock, refrescar: true });

  assert.strictEqual(res.okTodos, true);
  assert.strictEqual(res.exitosos.length, 2);
  assert.strictEqual(res.fallidos.length, 0);
  assert.strictEqual(envios.length, 2);
  assert.deepStrictEqual(envios[0].payload.device, DEVICE_100, 'envío 100x60 usa objeto device exacto de d5n260100298');
  assert.ok(envios[0].payload.data.includes('^PW800') && envios[0].payload.data.includes('^FDBUL-2026-007030^FS'));
  assert.deepStrictEqual(envios[1].payload.device, DEVICE_50, 'envío 50x30 usa objeto device exacto de d5n260100318');
  assert.ok(envios[1].payload.data.includes('^PW400') && envios[1].payload.data.includes('^FDBUL-2026-007031^FS'));
});

t('manejo de error parcial en tanda mixta: separa exitosos de fallidos y sin conexión devuelve diagnóstico claro', async () => {
  ZP.limpiarCache();
  ZP.guardarConfig({ impresora100x60: 'd5n260100298', impresora50x30: 'd5n260100318', dpi: 203 });
  const fetchParcial = async (url, init) => {
    if (url.endsWith('/available')) {
      return { ok: true, status: 200, json: async () => ({ printer: [DEVICE_100, DEVICE_50] }) };
    }
    const body = JSON.parse(init.body);
    if (body.device.uid === 'd5n260100298') return { ok: true, status: 200, text: async () => '' };
    return { ok: false, status: 500, text: async () => 'Printer offline' };
  };

  const m1 = bultoBase({ folio: 'BUL-2026-007040' });
  const i1 = bultoBase({ folio: 'BUL-2026-007041', nivel: 'interior', padre: 'BUL-2026-007040', n: 1, de: 1, contenido: 50, inicial: 50 });
  const rParcial = await ZP.imprimirLotesEnrutados([
    { id: 'maestras', etiqueta: 'Caja Principal', bultos: [m1], formato: '100x60' },
    { id: 'interiores', etiqueta: 'Interiores', bultos: [i1], formato: '50x30' }
  ], { fetchFn: fetchParcial, refrescar: true });

  assert.strictEqual(rParcial.okTodos, false);
  assert.strictEqual(rParcial.exitosos.length, 1);
  assert.strictEqual(rParcial.exitosos[0].uid, 'd5n260100298');
  assert.strictEqual(rParcial.fallidos.length, 1);
  assert.strictEqual(rParcial.fallidos[0].uid, 'd5n260100318');
  assert.ok(/HTTP 500/.test(rParcial.fallidos[0].error));

  // Browser Print no disponible: diagnóstico claro para respaldo PDF
  ZP.limpiarCache();
  const rOff = await ZP.listarImpresoras({ fetchFn: async () => { throw new Error('Failed to fetch'); } });
  assert.strictEqual(rOff.ok, false);
  assert.ok(/localhost:9101/.test(rOff.motivo) && /localhost:9101\/available/.test(rOff.ayuda));
});

t('v21.348: 50x30 mm corrige margen izquierdo >= 24 dots (^PW400^LL240), muestra Va dentro de subcaja en 3er nivel y 100x60 es invariante ante offset50x30', async () => {
  // 1) Margen izquierdo del logo en 50x30 (producto e identificación) >= 24 dots a 203 dpi
  const u3 = bultoBase({
    folio: 'UNI-2026-009100',
    nivel: 'unidad',
    enCaja: true,
    padre: 'BUL-2026-009002',
    abuelo: 'BUL-2026-009001',
    n: 1,
    de: 25,
    contenido: 1,
    inicial: 1
  });
  const r50 = Z.generarEtiqueta(u3, { formato: '50x30', dpi: 203 });
  assert.ok(r50.zpl.includes('^PW400') && r50.zpl.includes('^LL240'));
  assert.ok(r50.zpl.includes('^FO26,'), `logo 50x30 arranca en >= 24 dots (encontrado en: ${r50.zpl.slice(0, 220)})`);
  assert.ok(r50.zpl.includes('Va dentro de BUL-2026-009002'), 'unidad 3er nivel muestra Va dentro de <subcaja>');
  assert.ok(r50.quietZoneDots >= 28, `quiet zone 50x30 >= 28 dots (${r50.quietZoneDots})`);

  const id50 = Z.generarEtiquetaIdentificacion('d5n260100318', { formato: '50x30', alias: 'Zebra Pequeña', dpi: 203 });
  assert.ok(id50.includes('^PW400') && id50.includes('^LL240'));
  assert.ok(id50.includes('^FO26,'), 'etiqueta ID 50x30 también respeta margen >= 24 dots');

  // 2) Aislamiento estricto: cambiar offset50x30 NO cambia ni un byte el ZPL de 100x60
  const enviosBase = [];
  const enviosCal = [];
  const mockFetch = (sink) => async (url, init) => {
    if (url.endsWith('/available')) return { ok: true, status: 200, json: async () => ({ printer: [DEVICE_100, DEVICE_50] }) };
    sink.push(JSON.parse(init.body));
    return { ok: true, status: 200, text: async () => '' };
  };
  const m1 = bultoBase({ folio: 'BUL-2026-009001' });

  ZP.limpiarCache(); localStorage.clear();
  ZP.guardarConfig({ impresora100x60: 'd5n260100298', impresora50x30: 'd5n260100318', dpi: 203, offset100x60: { x: 0, y: 0 }, offset50x30: { x: 0, y: 0 } });
  await ZP.imprimirLotesEnrutados([
    { id: 'm', etiqueta: 'Caja Principal', bultos: [m1], formato: '100x60' },
    { id: 'u', etiqueta: 'Unidades', bultos: [u3], formato: '50x30' }
  ], { fetchFn: mockFetch(enviosBase), refrescar: true });

  ZP.limpiarCache();
  ZP.guardarConfig({ offset50x30: { x: 2.5, y: 1 } }); // +20 dots X, +8 dots Y solo en 50x30
  await ZP.imprimirLotesEnrutados([
    { id: 'm', etiqueta: 'Caja Principal', bultos: [m1], formato: '100x60' },
    { id: 'u', etiqueta: 'Unidades', bultos: [u3], formato: '50x30' }
  ], { fetchFn: mockFetch(enviosCal), refrescar: true });

  const z100Base = enviosBase.find(e => e.device.uid === 'd5n260100298').data;
  const z100Cal = enviosCal.find(e => e.device.uid === 'd5n260100298').data;
  const z50Base = enviosBase.find(e => e.device.uid === 'd5n260100318').data;
  const z50Cal = enviosCal.find(e => e.device.uid === 'd5n260100318').data;

  assert.strictEqual(z100Cal, z100Base, '100x60 ZPL debe ser idéntico byte a byte al cambiar offset50x30');
  assert.notStrictEqual(z50Cal, z50Base, '50x30 ZPL debe aplicar el offset50x30');
  assert.ok(z50Cal.includes('^LH20,8'), 'offset50x30 (2.5mm, 1mm) a 203 dpi emite ^LH20,8');

  // También se aplica en imprimirPrueba('50x30') sin afectar imprimirPrueba('100x60')
  const envPruebas = [];
  await ZP.imprimirPrueba('d5n260100318', '50x30', { fetchFn: mockFetch(envPruebas), refrescar: true });
  await ZP.imprimirPrueba('d5n260100298', '100x60', { fetchFn: mockFetch(envPruebas), refrescar: true });
  assert.ok(envPruebas[0].data.includes('^LH20,8'), 'imprimirPrueba(50x30) aplica offset50x30');
  assert.ok(!envPruebas[1].data.includes('^LH20,8'), 'imprimirPrueba(100x60) no recibe offset50x30');
});

t('v21.348: envío paralelo entre uids distintos y chunking secuencial de 60 etiquetas (225 → 4 bloques) con onProgreso', async () => {
  ZP.limpiarCache(); localStorage.clear();
  ZP.guardarConfig({ impresora100x60: 'd5n260100298', impresora50x30: 'd5n260100318', dpi: 203 });

  const m1 = bultoBase({ folio: 'BUL-2026-009500' });
  const sub9 = Array.from({ length: 9 }, (_, i) => bultoBase({ folio: `BUL-2026-0095${String(i + 1).padStart(2, '0')}`, nivel: 'interior', padre: m1.folio, n: i + 1, de: 9, contenido: 25, inicial: 25 }));
  const uni225 = Array.from({ length: 225 }, (_, i) => bultoBase({ folio: `UNI-2026-00${String(1001 + i).padStart(4, '0')}`, nivel: 'unidad', enCaja: true, padre: sub9[i % 9].folio, abuelo: m1.folio, contenido: 1, inicial: 1 }));

  let enVuelo = 0, maxEnVuelo = 0;
  const writesPorUid = { d5n260100298: [], d5n260100318: [] };
  const fetchMock = async (url, init) => {
    if (url.endsWith('/available')) return { ok: true, status: 200, json: async () => ({ printer: [DEVICE_100, DEVICE_50] }) };
    const body = JSON.parse(init.body);
    enVuelo++;
    if (enVuelo > maxEnVuelo) maxEnVuelo = enVuelo;
    await new Promise(r => setTimeout(r, 5));
    enVuelo--;
    const nEtq = (body.data.match(/\^XA/g) || []).length;
    writesPorUid[body.device.uid].push(nEtq);
    return { ok: true, status: 200, text: async () => '' };
  };

  const progresos = [];
  const res = await ZP.imprimirLotesEnrutados([
    { id: 'maestras', etiqueta: 'Caja Principal', bultos: [m1], formato: '100x60' },
    { id: 'interiores', etiqueta: 'Subcajas', bultos: sub9, formato: '100x60' },
    { id: 'unidades', etiqueta: 'Unidades', bultos: uni225, formato: '50x30' }
  ], { fetchFn: fetchMock, refrescar: true, onProgreso: (p) => progresos.push(p) });

  assert.strictEqual(res.okTodos, true);
  assert.strictEqual(res.exitosos.length, 3);
  assert.ok(maxEnVuelo >= 2, `las 2 Zebras deben recibir envíos en paralelo (maxEnVuelo=${maxEnVuelo})`);
  assert.deepStrictEqual(writesPorUid.d5n260100298, [1, 9], 'Zebra 100x60 recibe 1 Master + 9 Subcajas secuencialmente');
  assert.deepStrictEqual(writesPorUid.d5n260100318, [60, 60, 60, 45], 'Zebra 50x30 divide 225 etiquetas en bloques de 60+60+60+45');
  assert.strictEqual(progresos.filter(p => p.uid === 'd5n260100318' && p.listo).length, 4, 'onProgreso reporta los 4 bloques completados de 50x30');
});

(async () => {
  for (const [nombre, fn] of pruebas) {
    try { await fn(); ok++; console.log('OK   ' + nombre); }
    catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); }
  }
  console.log(`\n${ok} ok, ${mal} con falla`);
  process.exitCode = mal ? 1 : 0;
})();
