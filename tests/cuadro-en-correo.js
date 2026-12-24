'use strict';
/**
 * Pruebas unitarias sin red para lectura de cuadros de distribución en el cuerpo del correo (v21.381 · DECISIONES 4.420).
 * Tablas sintéticas sin nombres, teléfonos ni correos de personas reales.
 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');

global.window = global;
global.document = { addEventListener: () => {}, querySelector: () => null };

const L = require(path.join(__dirname, '..', 'oc-lector.js'));
const B = require(path.join(__dirname, '..', 'bitacora-oc.js'));
const S = require(path.join(__dirname, '..', 'seguimiento-oc.js'));

let ok = 0, fail = 0;
async function p(nombre, fn) {
  try { await fn(); ok++; console.log('OK  ', nombre); }
  catch (e) { fail++; console.error('FAIL', nombre, '\n    ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e); }
}

/** Entorno GAS mínimo para ejecutar SCRIPT_BITACORA en memoria (acción cuadro, adjunto, leer, actualizar). */
function crearEntornoGAS({ ocsBitacora = {}, sueltos = [], mensajes = {}, token = 'TOK-TEST-777' } = {}) {
  const props = new Map();
  const files = new Map();
  files.set('visor_bitacora_oc_v2.json', JSON.stringify({
    ultima: '2026-12-24T12:00:00.000Z',
    completo: true,
    ocs: ocsBitacora,
    sueltos,
    contactos: {}
  }));
  const makeFile = (name) => ({
    getBlob: () => ({ getDataAsString: () => files.get(name) || '{}' }),
    setContent: (s) => files.set(name, String(s))
  });
  const sandbox = {
    console, Date, Math, JSON, Number, String, Boolean, Array, Object, RegExp, Set, Map, Error,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, TextEncoder,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => props.set(k, String(v))
      })
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Utilities: {
      sleep: () => {},
      newBlob: (s) => ({ getBytes: () => Buffer.from(String(s || ''), 'utf8') }),
      base64Encode: (b) => Buffer.from(b).toString('base64')
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({ _txt: txt, setMimeType: () => ({ _txt: txt, getContent: () => txt }) })
    },
    DriveApp: {
      getFilesByName: (name) => ({
        hasNext: () => files.has(name),
        next: () => makeFile(name)
      }),
      createFile: (name, content) => { files.set(name, String(content)); return makeFile(name); }
    },
    GmailApp: {
      getMessageById: (id) => mensajes[id] || null,
      search: () => []
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: () => {
        const b = { timeBased: () => b, everyMinutes: () => b, atHour: () => b, nearMinute: () => b, everyDays: () => b, create: () => {} };
        return b;
      }
    }
  };
  const src = B.SCRIPT_BITACORA.replace("const TOKEN = 'CAMBIA-ESTE-TOKEN-POR-UNA-CLAVE-LARGA';", `const TOKEN = '${token}';`);
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return { sandbox, token };
}

// ---------- Tablas sintéticas basadas en las 3 estructuras reales (sin datos de personas) ----------

const HTML_1092 = `
<table>
  <tr>
    <th>DESCRIPCION</th>
    <th>VALOR NETO</th>
    <th>MEMO N° 66<br>SAR</th>
    <th>MEMO N° 68<br>SAR</th>
    <th>MEMO N° 30<br>IMAG. DIAGNOSTICAS</th>
  </tr>
  <tr><td>ID 2229652 CATETER VENOSO</td><td>$ 20,649</td><td>16</td><td></td><td></td></tr>
  <tr><td>ID 2228770 EQUIPO FLEBOCLISIS</td><td>10.978</td><td>59</td><td></td><td></td></tr>
  <tr><td>ID 2233946 JERINGA 10 ML</td><td>1,640</td><td>250</td><td></td><td></td></tr>
  <tr><td>ID 2228510 BAJADA SUERO</td><td>$ 1.619</td><td></td><td>40</td><td>10</td></tr>
  <tr><td colspan="2">TOTAL IVA INCLUIDO</td><td>$ 1,651,822</td><td>$ 77,064</td><td>$ 19,266</td></tr>
</table>`;

const HTML_1088 = `
<table>
  <tr>
    <th rowspan="2">DESCRIPCION</th>
    <th rowspan="2">VALOR NETO</th>
    <th colspan="2">MEMO N° 66</th>
    <th rowspan="2">MEMO N° 196<br>CPU</th>
  </tr>
  <tr>
    <th>SAR</th>
    <th>IMAGENES</th>
  </tr>
  <tr><td colspan="2">CDP</td><td>5370-5371</td><td>5347</td><td>5380</td></tr>
  <tr><td>ID 2231234 INSUMO CLINICO A</td><td>$ 2,092</td><td>100</td><td></td><td></td></tr>
  <tr><td>ID 2231235 INSUMO CLINICO B</td><td>2.457</td><td>100</td><td>11</td><td></td></tr>
  <tr><td>ID 2231236 INSUMO CLINICO C</td><td>$ 2,457</td><td>200</td><td>21</td><td></td></tr>
  <tr><td>ID 2232055 INSUMO CLINICO D</td><td>575</td><td>200</td><td></td><td></td></tr>
  <tr><td>ID 2232057 INSUMO CLINICO E</td><td>648</td><td></td><td></td><td>98</td></tr>
  <tr><td colspan="2">TOTAL IVA INCLUIDO</td><td>$ 1,262,947</td><td>$ 93,563</td><td>$ 75,570</td></tr>
</table>`;

const HTML_882 = `
<table>
  <tr>
    <th>DESCRIPCION</th>
    <th>VALOR NETO</th>
    <th>MEMO N° 57<br>ELGUETA</th>
    <th>MEMO N° 18<br>ALIWEN</th>
    <th>MEMO N° 55<br>SAR</th>
    <th>MEMO N° 41<br>SAR</th>
  </tr>
  <tr><td>CDP</td><td></td><td>4433</td><td>4092 a 4095</td><td>4390 a 4393</td><td>3633 a 3636</td></tr>
  <tr><td>ID 2201001 PRODUCTO UNO</td><td>$ 6,970</td><td>10</td><td></td><td></td><td></td></tr>
  <tr><td>ID 2201002 PRODUCTO DOS</td><td>1.592</td><td></td><td>10</td><td></td><td></td></tr>
  <tr><td>ID 2201003 PRODUCTO TRES</td><td>$ 3,589</td><td></td><td></td><td>50</td><td></td></tr>
  <tr><td>ID 2201004 PRODUCTO CUATRO</td><td>1,890</td><td></td><td></td><td></td><td>10</td></tr>
  <tr><td colspan="2">TOTAL IVA INCLUIDO</td><td>$ 82,943</td><td>$ 18,945</td><td>$ 213,546</td><td>$ 22,491</td></tr>
</table>`;

(async () => {
  await p('parsearNumeroCuadro: miles con coma/punto, signo $ y decimales de 1 o 2 cifras', () => {
    assert.strictEqual(L.parsearNumeroCuadro('20,649'), 20649);
    assert.strictEqual(L.parsearNumeroCuadro('20.649'), 20649);
    assert.strictEqual(L.parsearNumeroCuadro('$ 20,649'), 20649);
    assert.strictEqual(L.parsearNumeroCuadro('$ 1,651,822'), 1651822);
    assert.strictEqual(L.parsearNumeroCuadro('$ 1.651.822'), 1651822);
    assert.strictEqual(L.parsearNumeroCuadro('1234,5'), 1234.5);
    assert.strictEqual(L.parsearNumeroCuadro('1234.50'), 1234.5);
    assert.strictEqual(L.parsearNumeroCuadro('1.234,50'), 1234.5);
    assert.strictEqual(L.parsearNumeroCuadro('1,234.50'), 1234.5);
  });

  await p('Caso 1092: IDs, precios, cantidades por memo, totales IVA incluido y aviso sin CDP (sin inventarlo)', () => {
    const filas = L.filasDesdeTabla(HTML_1092);
    assert.strictEqual(filas[1][0], '(2229652) CATETER VENOSO', 'ID 2229652 debe pasar a (2229652)');
    const d = L.extraerDistribucionExcel(filas);
    assert.strictEqual(d.columnas.length, 3);
    assert.strictEqual(d.lineas.length, 4);

    const c66 = d.columnas.find(c => c.memo === '66');
    const c68 = d.columnas.find(c => c.memo === '68');
    const c30 = d.columnas.find(c => c.memo === '30');
    assert.ok(c66 && c68 && c30, 'faltan columnas de memo 66, 68 o 30');
    assert.strictEqual(c66.total, 1651822);
    assert.strictEqual(c68.total, 77064);
    assert.strictEqual(c30.total, 19266);
    assert.strictEqual(c66.cdp, '', 'sin CDP no se inventa');
    assert.strictEqual(c68.cdp, '', 'sin CDP no se inventa');
    assert.strictEqual(c30.cdp, '', 'sin CDP no se inventa');

    const byId = Object.fromEntries(d.lineas.map(l => [l.id, l]));
    assert.strictEqual(byId['2229652'].valorNeto, 20649);
    assert.strictEqual(byId['2229652'].dist[c66.key], 16);
    assert.strictEqual(byId['2228770'].valorNeto, 10978);
    assert.strictEqual(byId['2228770'].dist[c66.key], 59);
    assert.strictEqual(byId['2233946'].valorNeto, 1640);
    assert.strictEqual(byId['2233946'].dist[c66.key], 250);
    assert.strictEqual(byId['2228510'].valorNeto, 1619);
    assert.strictEqual(byId['2228510'].dist[c68.key], 40);
    assert.strictEqual(byId['2228510'].dist[c30.key], 10);

    // Control IVA debe pasar sin errores; solo debe avisar que faltan los CDP
    assert.strictEqual(d.avisos.filter(a => !/CDP/i.test(a)).length, 0, 'no debe haber avisos de cuadre: ' + d.avisos.join(' | '));
    assert.strictEqual(d.avisos.filter(a => /CDP/i.test(a)).length, 3, 'debe avisar falta de CDP en los 3 memos');

    // Cruce con OC por código MP
    const u = L.unirDistribucion({
      memos: ['66', '68', '30'],
      lineas: [
        { codigoMP: '2229652', descripcion: 'CATETER', cantidad: 16, valorNeto: 20649 },
        { codigoMP: '2228770', descripcion: 'FLEBOCLISIS', cantidad: 59, valorNeto: 10978 },
        { codigoMP: '2233946', descripcion: 'JERINGA', cantidad: 250, valorNeto: 1640 },
        { codigoMP: '2228510', descripcion: 'BAJADA', cantidad: 50, valorNeto: 1619 }
      ]
    }, d);
    assert.strictEqual(u.avisos.length, 0, 'cruce con OC 1092 debe cuadrar en 0 avisos: ' + u.avisos.join(' | '));
  });

  await p('Caso 1088: colspan/rowspan, fila CDP (5370-5371, 5347, 5380) y totales 1262947, 93563 y 75570', () => {
    const filas = L.filasDesdeTabla(HTML_1088);
    const d = L.extraerDistribucionExcel(filas);
    assert.strictEqual(d.columnas.length, 3);
    assert.strictEqual(d.lineas.length, 5);

    const cSar = d.columnas.find(c => c.memo === '66' && /SAR/i.test(c.centro));
    const cImg = d.columnas.find(c => /IMAGEN/i.test(c.centro));
    const cCpu = d.columnas.find(c => c.memo === '196');
    assert.ok(cSar && cImg && cCpu, 'faltan columnas SAR, Imágenes o CPU');
    assert.strictEqual(cSar.cdp, '5370-5371');
    assert.strictEqual(cImg.cdp, '5347');
    assert.strictEqual(cCpu.cdp, '5380');
    assert.strictEqual(cSar.total, 1262947);
    assert.strictEqual(cImg.total, 93563);
    assert.strictEqual(cCpu.total, 75570);

    const byId = Object.fromEntries(d.lineas.map(l => [l.id, l]));
    assert.strictEqual(byId['2231234'].valorNeto, 2092);
    assert.strictEqual(byId['2231234'].dist[cSar.key], 100);
    assert.strictEqual(byId['2231235'].valorNeto, 2457);
    assert.strictEqual(byId['2231235'].dist[cSar.key], 100);
    assert.strictEqual(byId['2231235'].dist[cImg.key], 11);
    assert.strictEqual(byId['2231236'].valorNeto, 2457);
    assert.strictEqual(byId['2231236'].dist[cSar.key], 200);
    assert.strictEqual(byId['2231236'].dist[cImg.key], 21);
    assert.strictEqual(byId['2232055'].valorNeto, 575);
    assert.strictEqual(byId['2232055'].dist[cSar.key], 200);
    assert.strictEqual(byId['2232057'].valorNeto, 648);
    assert.strictEqual(byId['2232057'].dist[cCpu.key], 98);
    assert.strictEqual(d.avisos.length, 0, '1088 debe quedar con 0 avisos: ' + d.avisos.join(' | '));
  });

  await p('Caso 882: 4 memos con rangos CDP (a) y totales 82943, 18945, 213546 y 22491', () => {
    const filas = L.filasDesdeTabla(HTML_882);
    const d = L.extraerDistribucionExcel(filas);
    assert.strictEqual(d.columnas.length, 4);
    const c57 = d.columnas.find(c => c.memo === '57');
    const c18 = d.columnas.find(c => c.memo === '18');
    const c55 = d.columnas.find(c => c.memo === '55');
    const c41 = d.columnas.find(c => c.memo === '41');
    assert.ok(c57 && c18 && c55 && c41);
    assert.strictEqual(c57.cdp, '4433');
    assert.deepStrictEqual(c18.cdps, ['4092', '4093', '4094', '4095']);
    assert.deepStrictEqual(c55.cdps, ['4390', '4391', '4392', '4393']);
    assert.deepStrictEqual(c41.cdps, ['3633', '3634', '3635', '3636']);
    assert.strictEqual(c57.total, 82943);
    assert.strictEqual(c18.total, 18945);
    assert.strictEqual(c55.total, 213546);
    assert.strictEqual(c41.total, 22491);
    assert.strictEqual(d.avisos.length, 0, '882 debe quedar con 0 avisos: ' + d.avisos.join(' | '));
  });

  await p('Control obligatorio: diferencia > 2 pesos en IVA o cantidad distinta a la OC avisa memo/producto', () => {
    const htmlMal = HTML_1092.replace('$ 1,651,822', '$ 1,651,900');
    const d = L.extraerDistribucionExcel(L.filasDesdeTabla(htmlMal));
    assert.ok(d.avisos.some(a => /Memo 66/.test(a) && /19% IVA/.test(a)), 'debe avisar el Memo 66 por descuadre de IVA: ' + d.avisos.join(' | '));

    const u = L.unirDistribucion({
      memos: ['66', '68', '30'],
      lineas: [
        { codigoMP: '2229652', descripcion: 'CATETER VENOSO', cantidad: 20, valorNeto: 20649 },
        { codigoMP: '2228770', descripcion: 'FLEBOCLISIS', cantidad: 59, valorNeto: 10978 },
        { codigoMP: '2233946', descripcion: 'JERINGA', cantidad: 250, valorNeto: 1640 },
        { codigoMP: '2228510', descripcion: 'BAJADA', cantidad: 50, valorNeto: 1619 }
      ]
    }, d);
    assert.ok(u.avisos.some(a => /CATETER VENOSO/.test(a) && /20/.test(a) && /16/.test(a)), 'debe avisar el producto descuadrado con la OC');
  });

  await p('Punto 3 — Tabla repetida en respuesta conserva el correo ORIGINAL (más antiguo); 2 distintas que calzan elige mejor calce/más nueva', () => {
    const f1 = L.filasDesdeTabla(HTML_1092);
    const f1Copia = L.filasDesdeTabla(HTML_1092.replace('$ 20,649', '  $ 20,649  '));
    const f1Nueva = L.filasDesdeTabla(HTML_1092.replace('<td>16</td>', '<td>16</td>').replace('JERINGA 10 ML', 'JERINGA 10 ML ESTERIL'));
    const oc1092 = {
      memos: ['66', '68', '30'],
      lineas: [
        { codigoMP: '2229652', descripcion: 'CATETER VENOSO', cantidad: 16, valorNeto: 20649 },
        { codigoMP: '2228770', descripcion: 'EQUIPO FLEBOCLISIS', cantidad: 59, valorNeto: 10978 },
        { codigoMP: '2233946', descripcion: 'JERINGA 10 ML', cantidad: 250, valorNeto: 1640 },
        { codigoMP: '2228510', descripcion: 'BAJADA SUERO', cantidad: 50, valorNeto: 1619 }
      ]
    };

    const rDup = S.seleccionarCuadroDeResultados([
      { id: 'cccc3333dddd4444', fecha: '2026-12-23T15:00:00Z', gmailUrl: 'https://mail.google.com/mail/u/0/#all/cccc3333dddd4444', filas: f1Copia },
      { id: 'aaaa1111bbbb2222', fecha: '2026-12-14T10:00:00Z', gmailUrl: 'https://mail.google.com/mail/u/0/#all/aaaa1111bbbb2222', filas: f1 }
    ], oc1092);
    assert.strictEqual(rDup.distintos, 1, 'tabla repetida en respuesta debe quedar en 1');
    assert.strictEqual(rDup.elegido.id, 'aaaa1111bbbb2222', 'debe mostrar el correo ORIGINAL (14-12-2026), no la respuesta del 23-12-2026');
    assert.strictEqual(rDup.elegido.fecha, '2026-12-14T10:00:00Z');
    assert.strictEqual(rDup.avisoVarias, '');

    const rDist = S.seleccionarCuadroDeResultados([
      { id: 'aaaa1111bbbb2222', fecha: '2026-12-14T10:00:00Z', filas: f1 },
      { id: 'eeee5555ffff6666', fecha: '2026-12-18T09:00:00Z', filas: f1Nueva }
    ], oc1092);
    assert.strictEqual(rDist.distintos, 2, 'ambas tablas calzan con la 1092');
    assert.strictEqual(rDist.elegido.id, 'eeee5555ffff6666', 'en empate de calce elige la más nueva');
    assert.ok(/2 cuadros distintos/.test(rDist.avisoVarias), 'debe avisar que había 2 cuadros distintos que calzan');
  });

  await p('Punto 1 — Cuadro de otra orden (1088 más nuevo con memo 66 compartido) se descarta y se elige el que calza (1092)', () => {
    const f1092 = L.filasDesdeTabla(HTML_1092);
    const f1088 = L.filasDesdeTabla(HTML_1088);
    const oc1092 = {
      memos: ['66', '68', '30'],
      lineas: [
        { codigoMP: '2229652', descripcion: 'CATETER VENOSO', cantidad: 16, valorNeto: 20649 },
        { codigoMP: '2228770', descripcion: 'EQUIPO FLEBOCLISIS', cantidad: 59, valorNeto: 10978 },
        { codigoMP: '2233946', descripcion: 'JERINGA 10 ML', cantidad: 250, valorNeto: 1640 },
        { codigoMP: '2228510', descripcion: 'BAJADA SUERO', cantidad: 50, valorNeto: 1619 }
      ]
    };
    // Caso A: hay un cuadro 1088 MÁS NUEVO y el cuadro 1092 más antiguo -> debe elegir 1092 y distintos = 1 (sin falso aviso de varios)
    const r = S.seleccionarCuadroDeResultados([
      { id: 'bbbb2222bbbb2222', fecha: '2026-12-23T18:00:00Z', filas: f1088 },
      { id: 'aaaa1111aaaa1111', fecha: '2026-12-14T10:00:00Z', filas: f1092 }
    ], oc1092);
    assert.ok(r.elegido && r.elegido.id === 'aaaa1111aaaa1111', 'debe elegir la 1092 aunque la 1088 sea más nueva');
    assert.strictEqual(r.distintos, 1, 'el cuadro de otra orden no cuenta como distinto que calza');
    assert.strictEqual(r.avisoVarias, '');

    // Caso B: si SOLO llega el cuadro de otra orden (1088) para la OC 1092 -> NO se carga ninguno
    const rSoloOtra = S.seleccionarCuadroDeResultados([
      { id: 'bbbb2222bbbb2222', fecha: '2026-12-23T18:00:00Z', filas: f1088 }
    ], oc1092);
    assert.strictEqual(rSoloOtra.elegido, null, 'un cuadro cuyos productos no están en la orden no se carga');
    assert.strictEqual(rSoloOtra.distintos, 0);

    // Caso C: elegirCorreosCuadro descarta correos que nombran otra orden (1088) y prioriza los de 1092
    const evs = [
      { id: '1111000011110000', fecha: '2026-12-23T18:00:00Z', asunto: 'Cuadro OC 1298355-1088-CM26 memo 66' },
      { id: '2222000022220000', fecha: '2026-12-22T12:00:00Z', asunto: 'Consulta memo 66 sin OC' },
      { id: '3333000033330000', fecha: '2026-12-14T10:00:00Z', asunto: 'Distribución 1298355-1092-CM26' }
    ];
    const sel = S.elegirCorreosCuadro(evs, '1298355-1092-CM26', 4);
    assert.strictEqual(sel.length, 2, 'el correo que nombra la 1088 no se consulta');
    assert.strictEqual(sel[0].id, '3333000033330000', 'primero el que nombra la 1092');
    assert.strictEqual(sel[1].id, '2222000022220000', 'después el suelto sin otra OC');
  });

  await p('Punto 2 — unirDistribucion NO junta tallas distintas al mismo precio (con y sin código) y avisa', () => {
    const distSinCod = {
      columnas: [{ memo: '66', centro: 'SAR', cdp: '5370', key: 'sar-66' }],
      lineas: [
        { id: '', descripcion: 'GUANTE TALLA M', valorNeto: 5000, dist: { 'sar-66': 100 } },
        { id: '', descripcion: 'GUANTE TALLA S', valorNeto: 5000, dist: { 'sar-66': 100 } }
      ]
    };
    const uSin = L.unirDistribucion({ memos: ['66'], lineas: [{ descripcion: 'GUANTE TALLA M', cantidad: 200, valorNeto: 5000 }] }, distSinCod);
    assert.deepStrictEqual(uSin.dist[0], { 'sar-66': 100 }, 'sin código: no debe sumar talla S dentro de talla M');
    assert.ok(uSin.avisos.some(a => /la orden dice 200 y el cuadro reparte 100/.test(a)), 'debe avisar diferencia de cantidad');
    assert.ok(uSin.avisos.some(a => /no está en la orden: GUANTE TALLA S/.test(a)), 'debe avisar que TALLA S no está en la orden');

    const distConCod = {
      columnas: [{ memo: '66', centro: 'SAR', cdp: '5370', key: 'sar-66' }],
      lineas: [
        { id: '2200100', descripcion: 'GUANTE TALLA M', valorNeto: 5000, dist: { 'sar-66': 100 } },
        { id: '2200101', descripcion: 'GUANTE TALLA S', valorNeto: 5000, dist: { 'sar-66': 100 } }
      ]
    };
    const uCon = L.unirDistribucion({ memos: ['66'], lineas: [{ codigoMP: '2200100', descripcion: 'GUANTE TALLA M', cantidad: 200, valorNeto: 5000 }] }, distConCod);
    assert.deepStrictEqual(uCon.dist[0], { 'sar-66': 100 }, 'con código: no debe sumar otro código ni otra talla');
    assert.ok(uCon.avisos.some(a => /la orden dice 200 y el cuadro reparte 100/.test(a)));
    assert.ok(uCon.avisos.some(a => /no está en la orden: GUANTE TALLA S/.test(a)));
  });

  await p('Puntos 4 y 5 — aviso breve de CDP solo para memos marcados y aviso de script antiguo sin cuadro', () => {
    assert.strictEqual(S.textoFaltaCDP(['66']), 'Falta el CDP del memo 66.');
    assert.strictEqual(S.textoFaltaCDP(['66', '68']), 'Falta el CDP de los memos 66 y 68.');
    assert.strictEqual(S.textoFaltaCDP(['66', '68', '30']), 'Falta el CDP de los memos 66, 68 y 30.');
    assert.strictEqual(S.textoFaltaCDP([]), '');

    assert.strictEqual(S.debeAvisarScriptAntiguoCuadro({ cuadroAntiguo: false, bitacoraRes: { ok: true, scriptAntiguo: true, datos: { scriptVersion: 6 } }, tieneDist: false }), true, 'en v6 sin cuadro debe mostrar el aviso');
    assert.strictEqual(S.debeAvisarScriptAntiguoCuadro({ cuadroAntiguo: false, bitacoraRes: { ok: true, scriptAntiguo: true, datos: { scriptVersion: 6 } }, tieneDist: true }), false, 'si ya hay cuadro cargado no muestra el aviso');
    assert.strictEqual(S.debeAvisarScriptAntiguoCuadro({ cuadroAntiguo: false, bitacoraRes: { ok: true, scriptAntiguo: false, datos: { scriptVersion: 7 } }, tieneDist: false }), false, 'en v7 no muestra aviso de script antiguo');
    assert.strictEqual(S.debeAvisarScriptAntiguoCuadro({ cuadroAntiguo: true, bitacoraRes: null, tieneDist: false }), true, 'si traerCuadro devolvió antiguo=true muestra el aviso');
  });

  await p('Seguridad: tabla con <script> e <img onerror> queda inerte en script v7 y en filasDesdeTabla', () => {
    let ejecuto = false;
    global.__xssCuadro = () => { ejecuto = true; };
    const htmlSucio = `
      <div>Hola, texto privado del correo que NO debe salir</div>
      <table border="1" onclick="global.__xssCuadro()">
        <tr><td>
          <table style="color:red" onmouseover="global.__xssCuadro()">
            <tr><th style="background:#fff">DESCRIPCION</th><th>VALOR NETO</th><th class="x" onclick="alert(1)">MEMO N° 66 SAR</th></tr>
            <tr><td>ID 2229652 CATETER<script>global.__xssCuadro()</script><img src="x" onerror="global.__xssCuadro()"></td><td>$ 20,649</td><td>16</td></tr>
            <tr><td colspan="2" data-x="1">TOTAL IVA INCLUIDO</td><td>$ 393,157</td></tr>
          </table>
        </td></tr>
      </table>`;

    // 1) En SCRIPT_BITACORA (Apps Script v7)
    const ID = 'abcdef1234567890';
    const env = crearEntornoGAS({
      ocsBitacora: { '1298355-1092-CM26': { eventos: [{ id: ID, adjuntos: [] }] } },
      mensajes: { [ID]: { getBody: () => htmlSucio, getDate: () => new Date('2026-12-22T12:00:00Z') } }
    });
    const res = env.sandbox.cuadro_(ID);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.scriptVersion, 7);
    assert.strictEqual(res.tablas.length, 1, 'solo debe devolver la tabla más interna');
    const tbl = res.tablas[0];
    assert.ok(!/texto privado/i.test(tbl), 'nunca entrega el resto del correo');
    assert.ok(!/<script|<img|onerror|onclick|onmouseover|style=|class=|border=|data-x/i.test(tbl), 'no debe conservar scripts, img ni atributos salvo colspan/rowspan: ' + tbl);
    assert.ok(/colspan="2"/.test(tbl), 'debe conservar colspan="2"');

    // 2) En filasDesdeTabla (sin DOMParser y con DOMParser simulado)
    const filas = L.filasDesdeTabla(htmlSucio);
    assert.strictEqual(ejecuto, false, 'no debe ejecutarse ningún script ni handler');
    assert.strictEqual(filas[1][0], '(2229652) CATETER', 'texto del script no debe contaminar la celda');
    const d = L.extraerDistribucionExcel(filas);
    assert.strictEqual(d.columnas[0].total, 393157);
    assert.strictEqual(d.avisos.filter(a => /IVA/.test(a)).length, 0);
    delete global.__xssCuadro;
  });

  await p('Acción cuadro en Apps Script v7: protecciones de seguridad, correo sin cuadro y tope 200 KB', () => {
    const ID_SIN = '1111222233334444';
    const ID_BIG = '5555666677778888';
    const ID_NO_BIT = '9999aaaabbbbcccc';
    const filaGrande = '<tr><td>ID 2200001 ' + 'X'.repeat(500) + '</td><td>100</td><td>1</td></tr>';
    const htmlGrande = '<table><tr><th>DESCRIPCION</th><th>VALOR NETO</th><th>MEMO N° 1 SAR</th></tr>' + filaGrande.repeat(450) + '</table>';
    const env = crearEntornoGAS({
      ocsBitacora: { '1298355-999-AG26': { eventos: [{ id: ID_SIN }, { id: ID_BIG }] } },
      mensajes: {
        [ID_SIN]: { getBody: () => '<p>Solo texto sin tabla de distribución</p><table><tr><td>Firma</td></tr></table>', getDate: () => new Date() },
        [ID_BIG]: { getBody: () => htmlGrande, getDate: () => new Date() },
        [ID_NO_BIT]: { getBody: () => HTML_1092, getDate: () => new Date() }
      }
    });

    // ID inválido
    assert.strictEqual(env.sandbox.cuadro_('malo!').ok, false);
    // Correo que no está en la bitácora
    assert.strictEqual(env.sandbox.cuadro_(ID_NO_BIT).ok, false);
    // Token inválido en doPost
    const rBadTok = JSON.parse(env.sandbox.doPost({ postData: { contents: JSON.stringify({ token: 'OTRO', accion: 'cuadro', id: ID_SIN }) } }).getContent());
    assert.strictEqual(rBadTok.ok, false);
    assert.strictEqual(rBadTok.error, 'token');
    // Correo sin cuadro
    const rSin = JSON.parse(env.sandbox.doPost({ postData: { contents: JSON.stringify({ token: env.token, accion: 'cuadro', id: ID_SIN }) } }).getContent());
    assert.strictEqual(rSin.ok, true);
    assert.deepStrictEqual(rSin.tablas, [], 'correo sin cuadro devuelve lista vacía');
    // Tabla > 200 KB se descarta
    const rBig = env.sandbox.cuadro_(ID_BIG);
    assert.strictEqual(rBig.ok, true);
    assert.strictEqual(rBig.tablas.length, 0, 'tabla mayor a 200 KB no se entrega');
  });

  await p('filasDesdeTabla usa DOMParser inerte cuando está disponible (jamás innerHTML)', () => {
    let usoParser = false;
    const mkText = (v) => ({ nodeType: 3, nodeValue: v, nextSibling: null });
    const mkEl = (tag, attrs, children) => {
      const el = { nodeType: 1, tagName: tag.toUpperCase(), children: [], firstChild: null, nextSibling: null, getAttribute: (k) => (attrs && attrs[k]) || null, querySelector: () => null, querySelectorAll: () => [] };
      (children || []).forEach((ch, idx, arr) => {
        if (idx === 0) el.firstChild = ch;
        if (idx + 1 < arr.length) ch.nextSibling = arr[idx + 1];
        if (ch.nodeType === 1) el.children.push(ch);
      });
      return el;
    };
    const tr0 = mkEl('tr', {}, [
      mkEl('th', {}, [mkText('DESCRIPCION')]),
      mkEl('th', {}, [mkText('VALOR NETO')]),
      mkEl('th', {}, [mkText('MEMO N° 66'), mkEl('br', {}, []), mkText('SAR')])
    ]);
    const tr1 = mkEl('tr', {}, [
      mkEl('td', {}, [mkText('ID 2229652 CATETER'), mkEl('script', {}, [mkText('alert(1)')]), mkEl('img', { src: 'x', onerror: 'alert(2)' }, [])]),
      mkEl('td', {}, [mkText('$ 20,649')]),
      mkEl('td', {}, [mkText('16')])
    ]);
    const tr2 = mkEl('tr', {}, [
      mkEl('td', { colspan: '2' }, [mkText('TOTAL IVA INCLUIDO')]),
      mkEl('td', {}, [mkText('$ 393,157')])
    ]);
    const tbl = mkEl('table', {}, [tr0, tr1, tr2]);
    tbl.querySelector = (sel) => (sel === 'table' ? null : tr0);
    tbl.querySelectorAll = (sel) => (sel === 'tr' ? [tr0, tr1, tr2] : []);
    class FakeDOMParser {
      parseFromString(str, mime) {
        usoParser = true;
        assert.strictEqual(mime, 'text/html');
        return { querySelectorAll: (sel) => (sel === 'table' ? [tbl] : []) };
      }
    }
    const filas = L.filasDesdeTabla('<table><tr><td>x</td></tr></table>', { DOMParser: FakeDOMParser });
    assert.strictEqual(usoParser, true, 'debe invocar DOMParser');
    assert.deepStrictEqual(filas[0], ['DESCRIPCION', 'VALOR NETO', 'MEMO N° 66 SAR']);
    assert.deepStrictEqual(filas[1], ['(2229652) CATETER', '$ 20,649', '16']);
    assert.deepStrictEqual(filas[2], ['TOTAL IVA INCLUIDO', null, '$ 393,157']);
    const d = L.extraerDistribucionExcel(filas);
    assert.strictEqual(d.columnas[0].total, 393157);
  });

  await p('Respaldo texto con tabuladores (pegar desde Gmail) y script antiguo (v6)', async () => {
    const tsv = [
      'DESCRIPCION\tVALOR NETO\tMEMO N° 66 SAR\tMEMO N° 68 SAR\tMEMO N° 30 IMAG. DIAGNOSTICAS',
      'ID 2229652 CATETER VENOSO\t$ 20,649\t16\t\t',
      'ID 2228770 EQUIPO FLEBOCLISIS\t10.978\t59\t\t',
      'ID 2233946 JERINGA 10 ML\t1,640\t250\t\t',
      'ID 2228510 BAJADA SUERO\t$ 1.619\t\t40\t10',
      'TOTAL IVA INCLUIDO\t\t$ 1,651,822\t$ 77,064\t$ 19,266'
    ].join('\n');
    const filas = L.filasDesdeTabla(tsv);
    const d = L.extraerDistribucionExcel(filas);
    assert.strictEqual(d.columnas.length, 3);
    assert.strictEqual(d.columnas[0].total, 1651822);
    assert.strictEqual(d.columnas[1].total, 77064);
    assert.strictEqual(d.columnas[2].total, 19266);

    // Simular script antiguo v6: responde a 'cuadro' con salida de 'leer' (sin tablas) -> traerCuadro avisa e.antiguo = true
    const fetchOrig = global.fetch;
    global.SAR_PerfilRol = { leerDoc: async () => ({ exists: () => true, data: () => ({ url: 'https://script.example/exec', token: 'TOK' }) }) };
    global.firebaseFirestore = { doc: () => ({}), collection: () => ({}) };
    global.firebaseDb = {};
    global.fetch = async () => ({ json: async () => ({ ok: true, scriptVersion: 6, ocs: {}, sueltos: [] }) });
    try {
      let errAnt = null;
      try { await B.traerCuadro('abcdef1234567890'); } catch (e) { errAnt = e; }
      assert.ok(errAnt && errAnt.antiguo === true, 'con script v6 traerCuadro debe marcar error.antiguo = true');

      // Y en v6, leerDatosCache y actualizarDatosCache siguen funcionando sin romperse
      const rLeer = await B.leerDatosCache({ forzar: true });
      assert.strictEqual(rLeer.ok, true);
      assert.strictEqual(rLeer.scriptVersion, 6);
      assert.strictEqual(rLeer.scriptAntiguo, true, 'avisa en Bitácora que hay v7');
      const rAct = await B.actualizarDatosCache();
      assert.strictEqual(rAct.ok, true, 'actualizarDatosCache sigue funcionando en v6');
    } finally {
      global.fetch = fetchOrig;
      delete global.SAR_PerfilRol;
      delete global.firebaseFirestore;
      delete global.firebaseDb;
    }
  });

  await p('elegirCorreosCuadro (4.421): orden A (PDF OC antiguo→nuevo), B (asunto antiguo→nuevo), C (resumen nuevo→antiguo), D (resto); ignora motivo y relega multi-OC', () => {
    const evs = [
      { id: 'aaaa000100010001', fecha: '2026-12-23T10:00:00Z', asunto: 'Memo 66 consulta', motivo: 'OC 1298355-1092-CM26 (mismo hilo)' },
      { id: 'aaaa000200020002', fecha: '2026-12-14T10:00:00Z', asunto: 'Envío OC 1298355-1092-CM26', adjuntos: ['1298355-1092-CM26.pdf'] },
      { id: 'aaaa000300030003', fecha: '2026-12-22T10:00:00Z', asunto: 'Re: 1298355-1092-CM26' },
      { id: 'aaaa000400040004', fecha: '2026-12-16T10:00:00Z', asunto: 'OC 1298355-1092-CM26 consulta' },
      { id: 'aaaa000500050005', fecha: '2026-12-13T09:00:00Z', asunto: 'Resumen 7 órdenes: 1298355-1092-CM26, 1298355-1088-CM26, 1298355-1089-CM26, 1298355-1090-CM26, 1298355-1091-CM26, 1298355-1093-CM26 y 1298355-1094-CM26' },
      { id: 'aaaa000600060006', fecha: '2026-12-21T10:00:00Z', asunto: 'Recepción conforme', resumen: 'Conforme para 1298355-1092-CM26' },
      { id: 'aaaa000700070007', fecha: '2026-12-23T12:00:00Z', asunto: 'Otra orden 1298355-1088-CM26' },
      { id: 'id-invalido', fecha: '2026-12-24T10:00:00Z', asunto: '1298355-1092-CM26' }
    ];
    const sel = S.elegirCorreosCuadro(evs, '1298355-1092-CM26', 8);
    assert.strictEqual(sel.length, 6, 'excluye id inválido y correo de otra orden (1088)');
    assert.strictEqual(sel[0].id, 'aaaa000200020002', 'A: adjunto PDF de la OC primero');
    assert.strictEqual(sel[1].id, 'aaaa000400040004', 'B: asunto de esta OC, más antiguo primero (16-12)');
    assert.strictEqual(sel[2].id, 'aaaa000300030003', 'B: asunto de esta OC, más nuevo después (22-12)');
    assert.strictEqual(sel[3].id, 'aaaa000500050005', 'B: correo con 7 órdenes va al final del grupo B aunque sea más antiguo');
    assert.strictEqual(sel[4].id, 'aaaa000600060006', 'C: solo en resumen');
    assert.strictEqual(sel[5].id, 'aaaa000100010001', 'D: motivo no lo sube a B/C');
  });

  await p('22 correos donde solo el más antiguo trae tabla y PDF de la OC -> lo encuentra en la 1ª tanda (≤ 4 consultas en paralelo)', async () => {
    const oc1092 = {
      memos: ['66', '68', '30'],
      lineas: [
        { codigoMP: '2229652', descripcion: 'CATETER VENOSO', cantidad: 16, valorNeto: 20649 },
        { codigoMP: '2228770', descripcion: 'EQUIPO FLEBOCLISIS', cantidad: 59, valorNeto: 10978 },
        { codigoMP: '2233946', descripcion: 'JERINGA 10 ML', cantidad: 250, valorNeto: 1640 },
        { codigoMP: '2228510', descripcion: 'BAJADA SUERO', cantidad: 50, valorNeto: 1619 }
      ]
    };
    const evs = [];
    // Correo 0: el más antiguo (14-12), trae PDF de la orden y el cuadro
    const ID_ORIG = '1412202600000001';
    evs.push({ id: ID_ORIG, fecha: '2026-12-14T10:00:00Z', asunto: 'OC 1298355-1092-CM26', motivo: 'OC 1298355-1092-CM26 (mismo hilo)', adjuntos: ['1298355-1092-CM26.pdf'], gmailUrl: 'https://mail.google.com/mail/u/0/#all/' + ID_ORIG });
    // 21 correos más nuevos (recepción conforme, despachos, etc.) todos con el mismo motivo de hilo
    for (let i = 1; i <= 21; i++) {
      const id = '202612200000' + String(i).padStart(4, '0');
      const dia = String(Math.min(24, 14 + Math.ceil(i / 3))).padStart(2, '0');
      evs.push({ id, fecha: `2026-12-${dia}T${String(9 + (i % 10)).padStart(2, '0')}:00:00Z`, asunto: i % 2 ? 'Re: 1298355-1092-CM26 recepción conforme' : 'Despacho confirmado', motivo: 'OC 1298355-1092-CM26 (mismo hilo)', adjuntos: [] });
    }
    const pedidos = [];
    let enVuelo = 0, maxEnVuelo = 0;
    const res = await S.buscarCuadroEnTandas({
      eventos: evs,
      numeroOC: '1298355-1092-CM26',
      ocRef: oc1092,
      consultados: new Set(),
      traerCuadro: async (id) => {
        pedidos.push(id);
        enVuelo++; if (enVuelo > maxEnVuelo) maxEnVuelo = enVuelo;
        await new Promise(r => setTimeout(r, 15));
        enVuelo--;
        return { tablas: id === ID_ORIG ? [HTML_1092] : [], fecha: id === ID_ORIG ? '2026-12-14T10:00:00Z' : '' };
      }
    });
    assert.strictEqual(res.estado, 'encontrado');
    assert.strictEqual(res.elegido.id, ID_ORIG, 'encuentra el correo original del 14-12');
    assert.strictEqual(pedidos.length, 4, 'se detiene al terminar la 1ª tanda de 4 (no lanza la 2ª)');
    assert.strictEqual(maxEnVuelo, 4, 'consulta los 4 de la tanda en paralelo con Promise.all');
  });

  await p('Correo que nombra 7 órdenes a la vez no desplaza al original; ninguno con tabla -> no_encontrado y máximo 8 consultas', async () => {
    const oc1092 = {
      memos: ['66', '68', '30'],
      lineas: [
        { codigoMP: '2229652', descripcion: 'CATETER VENOSO', cantidad: 16, valorNeto: 20649 },
        { codigoMP: '2228770', descripcion: 'EQUIPO FLEBOCLISIS', cantidad: 59, valorNeto: 10978 },
        { codigoMP: '2233946', descripcion: 'JERINGA 10 ML', cantidad: 250, valorNeto: 1640 },
        { codigoMP: '2228510', descripcion: 'BAJADA SUERO', cantidad: 50, valorNeto: 1619 }
      ]
    };
    const evsMulti = [
      { id: '7777000000000001', fecha: '2026-12-10T09:00:00Z', asunto: 'Planilla 1298355-1092-CM26 1298355-1088-CM26 1298355-1089-CM26 1298355-1090-CM26 1298355-1091-CM26 1298355-1093-CM26 1298355-1094-CM26', adjuntos: ['1298355-1092-CM26.pdf'] },
      { id: '1111000000000001', fecha: '2026-12-14T10:00:00Z', asunto: 'OC 1298355-1092-CM26', adjuntos: ['1298355-1092-CM26.pdf'] }
    ];
    const ord = S.elegirCorreosCuadro(evsMulti, '1298355-1092-CM26', 8);
    assert.strictEqual(ord[0].id, '1111000000000001', 'el correo de 7 órdenes no desplaza al original aunque sea anterior');

    // Ninguno trae tabla (15 correos disponibles) -> no_encontrado y máximo 8 consultas
    const evsSin = Array.from({ length: 15 }, (_, i) => ({
      id: 'aaaa00000000' + String(i + 1).padStart(4, '0'),
      fecha: `2026-12-${String(10 + (i % 15)).padStart(2, '0')}T10:00:00Z`,
      asunto: 'Re: 1298355-1092-CM26'
    }));
    let consultas = 0;
    const consultados = new Set();
    const rSin = await S.buscarCuadroEnTandas({
      eventos: evsSin,
      numeroOC: '1298355-1092-CM26',
      ocRef: oc1092,
      consultados,
      traerCuadro: async () => { consultas++; return { tablas: [] }; }
    });
    assert.strictEqual(rSin.estado, 'no_encontrado');
    assert.strictEqual(consultas, 8, 'nunca hace más de 8 consultas (2 tandas de 4)');
    assert.strictEqual(consultados.size, 8);
  });

  await p('Errores en tandas: uno falla y otro responde -> usa el que respondió; todos fallan -> error y al reintentar vuelve a preguntar', async () => {
    const oc1092 = {
      memos: ['66', '68', '30'],
      lineas: [
        { codigoMP: '2229652', descripcion: 'CATETER VENOSO', cantidad: 16, valorNeto: 20649 },
        { codigoMP: '2228770', descripcion: 'EQUIPO FLEBOCLISIS', cantidad: 59, valorNeto: 10978 },
        { codigoMP: '2233946', descripcion: 'JERINGA 10 ML', cantidad: 250, valorNeto: 1640 },
        { codigoMP: '2228510', descripcion: 'BAJADA SUERO', cantidad: 50, valorNeto: 1619 }
      ]
    };
    const evs = [
      { id: 'f001000000000001', fecha: '2026-12-14T09:00:00Z', asunto: 'OC 1298355-1092-CM26', adjuntos: ['1298355-1092-CM26.pdf'] },
      { id: 'f002000000000002', fecha: '2026-12-14T10:00:00Z', asunto: 'OC 1298355-1092-CM26', adjuntos: ['1298355-1092-CM26.pdf'] }
    ];
    // Caso 1: primero falla, segundo responde con tabla -> usa el segundo y el que falló no queda marcado como consultado
    const c1 = new Set();
    const rMix = await S.buscarCuadroEnTandas({
      eventos: evs,
      numeroOC: '1298355-1092-CM26',
      ocRef: oc1092,
      consultados: c1,
      traerCuadro: async (id) => {
        if (id === 'f001000000000001') throw new Error('timeout');
        return { tablas: [HTML_1092], fecha: '2026-12-14T10:00:00Z' };
      }
    });
    assert.strictEqual(rMix.estado, 'encontrado');
    assert.strictEqual(rMix.elegido.id, 'f002000000000002');
    assert.strictEqual(c1.has('f001000000000001'), false, 'el correo que falló no cuenta como consultado');
    assert.strictEqual(c1.has('f002000000000002'), true);

    // Caso 2: todos fallan -> estado error, 0 consultados, y al reintentar vuelve a preguntar y encuentra
    const c2 = new Set();
    let intento = 0;
    const rErr = await S.buscarCuadroEnTandas({
      eventos: evs,
      numeroOC: '1298355-1092-CM26',
      ocRef: oc1092,
      consultados: c2,
      traerCuadro: async () => { intento++; throw new Error('El correo tardó demasiado en responder.'); }
    });
    assert.strictEqual(rErr.estado, 'error');
    assert.strictEqual(c2.size, 0, 'si fallan todos no quedan marcados como consultados');
    assert.strictEqual(intento, 2);

    const rRetry = await S.buscarCuadroEnTandas({
      eventos: evs,
      numeroOC: '1298355-1092-CM26',
      ocRef: oc1092,
      consultados: c2,
      traerCuadro: async (id) => ({ tablas: id === 'f001000000000001' ? [HTML_1092] : [], fecha: '2026-12-14T09:00:00Z' })
    });
    assert.strictEqual(rRetry.estado, 'encontrado', 'al reintentar vuelve a preguntar y encuentra el cuadro');
    assert.strictEqual(rRetry.elegido.id, 'f001000000000001');
  });

  await p('bitacora-oc.js: timeout de traerCuadro en 45 s y SCRIPT_VERSION se mantiene en 7', () => {
    const srcBit = require('fs').readFileSync(path.join(__dirname, '..', 'bitacora-oc.js'), 'utf8');
    assert.ok(/llamar\('cuadro',\s*\{\s*id\s*\}\)[\s\S]{0,120}45000/.test(srcBit), 'traerCuadro debe esperar 45000 ms');
    assert.strictEqual(B.SCRIPT_VERSION, 7, 'el script de Google sigue en versión 7');
  });

  console.log(`\n${ok} ok, ${fail} con falla`);
  process.exit(fail ? 1 : 0);
})();
