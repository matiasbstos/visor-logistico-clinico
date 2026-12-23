/* Informes: signo, fechas y ritmo de uso reales; sin contenido de ejemplo (v21.371 · DECISIONES 4.403). Uso: node tests/informes.js */
'use strict';
process.env.TZ = 'America/Santiago';
const assert = require('assert'), fs = require('fs'), path = require('path'), leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const js = leer('script.js'), html = leer('index.html'), css = leer('identidad-vistas.css');
global.window = global; global.document = undefined;
let K = null, Mov = null; try { K = require('../kardex-producto.js'); } catch (_) { /* se usa window */ } try { Mov = require('../movimientos.js'); } catch (_) { /* se usa window */ }
global.SAR_Kardex = global.SAR_Kardex || K; global.SAR_Mov = global.SAR_Mov || Mov;
const trozo = (a, b) => { const i = js.indexOf(a), j = js.indexOf(b, i); assert.ok(i > 0 && j > i, a); return js.slice(i, j); };
let ok = 0, mal = 0; const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const fila = new Function(trozo('const _fechaMov', 'window.renderInformesTable =') + '; return { fila: _filaMov, vence: _vence };')();
t('una entrega sale con menos y con su nombre en palabras', () => { const f = fila.fila({ type: 'ENTREGA_ACTA', quantity: 100, delta: -100, bodegaOrigen: 'Central', insumoName: 'X', date: '2026-12-13T10:00:00' }); assert.ok(f.delta < 0, 'delta ' + f.delta); assert.strictEqual(f.cantidadTxt, '−100'); assert.strictEqual(f.cantidad, -100); assert.ok(!/_/.test(f.tipo), f.tipo); });
t('un ingreso sale con más', () => { const f = fila.fila({ type: 'INGRESO_PROVEEDOR', quantity: 300, bodegaDestino: 'Central', insumoName: 'X' }); assert.strictEqual(f.cantidadTxt, '+300'); });
t('un traspaso entre bodegas no suma ni resta', () => { const f = fila.fila({ type: 'TRASPASO', quantity: 10, bodegaOrigen: 'Central', bodegaDestino: 'Transitoria', insumoName: 'X' }); assert.strictEqual(f.cantidadTxt, '10'); });
t('la fecha de vencimiento no se corre un día', () => { assert.strictEqual(fila.vence('2027-07-10').getDate(), 10); assert.strictEqual(fila.vence(''), null); assert.strictEqual(fila.vence('sin fecha'), null); });
t('el ritmo de uso cuenta las salidas del SAR, no solo el tipo antiguo; lo entregado a otros centros no (4.417)', () => {
  const c = trozo('calculateBurnRate: (', 'predictStockDepletion:').replace(/^calculateBurnRate:/, 'return').replace(/,\s*$/, ';'); const SAR_Utils = { parseDate: (v) => new Date(v) };
  const f = new Function('SAR_Utils', c)(SAR_Utils), hoy = new Date().toISOString(), m = (type) => ({ insumoName: 'GASA', type, quantity: 60, date: hoy });
  assert.strictEqual(f('GASA', [m('ENTREGA_ACTA')]), 0, 'ENTREGA_ACTA'); assert.ok(f('GASA', [m('CONSUMO_UBICACION')]) > 0, 'CONSUMO_UBICACION'); assert.ok(f('GASA', [m('SALIDA_SOLICITUD')]) > 0, 'SALIDA_SOLICITUD'); assert.strictEqual(f('GASA', [m('INGRESO_PROVEEDOR')]), 0); });
t('sin datos de ejemplo en Informes', () => { ['V-1123', '845.000', '2024-91', 'cirugías electivas', 'btn-ia-report-detail'].forEach(x => { assert.ok(!html.includes(x), x); assert.ok(!js.includes(x), 'script.js ' + x); }); assert.ok(html.includes('btn-informes-comprar') && js.includes('btn-informes-comprar')); });
t('las etiquetas impresas siguen fuera de los estilos nuevos', () => { const b = css.slice(css.indexOf('SECCIONES PENDIENTES (v21.371)')); ['.bu-lp-card', '.am-thermal', '.ubi-etq', '.precinto'].forEach(x => assert.ok(!b.includes(x), x)); });
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
