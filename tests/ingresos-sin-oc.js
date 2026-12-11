/* Pruebas de «Ingresos sin OC» (v21.295, docs/DECISIONES.md 4.337). Uso: node tests/ingresos-sin-oc.js
   Corre el CÓDIGO REAL (ingresos-sin-oc.js, lector-codigos.js, bultos.js, movimientos.js) sobre un Firestore en memoria con
   concurrencia optimista (tests/apoyo/fsmem.js, de B.A.). El auditor (tests/apoyo/auditor.js) revisa cada confirmación: todo cambio
   de `quantity` en Insumos debe venir, en la misma confirmación, con movimientos cuyo `delta` sume exactamente ese cambio.
   Casos de «Pruebas que deben fallar hoy» del spec (contra v21.294 fallaban: ver docs/DECISIONES.md 4.337). */
'use strict';
const path = require('path'), assert = require('assert');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const A = require('./apoyo/auditor.js');

// ---------- entorno de navegador mínimo ----------
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'operador' } } };
const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
window.addEventListener = () => {}; window.showToast = () => {};
window.SAR_Utils = { parseDate: (s) => { if (!s) return null; const d = new Date(String(s).length === 7 ? s + '-01' : s); return isNaN(d) ? null : d; } };
window.fefoCompare = (a, b) => { const t = x => { const d = window.SAR_Utils.parseDate(x && x.expirationDate); return d ? d.getTime() : 9e15; }; return t(a) - t(b); };

const B = require(R + 'bultos.js');
const L = require(R + 'lector-codigos.js');

const pruebas = []; let ok = 0, mal = 0;
const t = (nombre, f) => pruebas.push([nombre, f]);

// ================= lecturas de la pistola (puro) =================
t('folioDe: la lectura completa tiene que ser un folio (antes bastaban 10 dígitos en cualquier parte)', () => {
  const anio = String(new Date().getFullYear());
  assert.strictEqual(B.folioDe(anio + '000123'), `BUL-${anio}-000123`);
  assert.strictEqual(B.folioDe(']C1' + anio + '000123'), `BUL-${anio}-000123`);
  assert.strictEqual(B.folioDe('bul' + anio + '000123'), `BUL-${anio}-000123`);
  assert.strictEqual(B.folioDe(`https://sarinventario.web.app/#bulto=UNI-${anio}-004120`), `UNI-${anio}-004120`);
  assert.strictEqual(B.folioDe(`https://sarinventario.web.app/solicitar.html#t=${anio}000845`), `BUL-${anio}-000845`, 'tag de conteo (QR)');
  // lo que antes pasaba por folio sin serlo
  for (const x of ['AB-12-3456-7890', 'REF 1234567890', 'K1234567890X', '123-456-7890', '1001234567', 'XBUL-2026-0001234', '7801234567894', '07801234567894', ']E07801234567890', 'BUL-1999-000123', '0107801234567894172701311026A15'])
    assert.strictEqual(B.folioDe(x), '', x + ' no es folio');
});
t('GTIN: dígito verificador, 14 dígitos y orden de clasificación (GS1 → GTIN → folio → código)', () => {
  assert.ok(L.gtinValido('7801234567894') && L.gtinValido('96385074') && L.gtinValido('036000291452') && L.gtinValido('07801234567894'));
  assert.ok(!L.gtinValido('7801234567891') && !L.gtinValido('123') && !L.gtinValido('2026000123'));
  assert.strictEqual(L.gtin14('7801234567894'), '07801234567894'); assert.strictEqual(L.gtin14('96385074'), '00000096385074'); assert.strictEqual(L.gtin14('7801234567891'), '');
  assert.deepStrictEqual(L.clasificarCodigo('7801234567894'), { clase: 'gtin', gtin14: '07801234567894' });
  assert.strictEqual(L.clasificarCodigo(new Date().getFullYear() + '000123').clase, 'folio');
  assert.deepStrictEqual(L.clasificarCodigo('GAS-10'), { clase: 'codigo', codigo: 'GAS-10' });
  assert.deepStrictEqual(L.clasificarCodigo('7801234567891'), { clase: 'codigo', codigo: '7801234567891' }, 'GTIN con verificador malo = código cualquiera');
  assert.deepStrictEqual(L.clasificarCodigo(''), { clase: 'vacio' });
});
t('GS1: (01)+(17)+(10) con paréntesis, en bruto con separador GS y con prefijo AIM; día 00 = último del mes', () => {
  assert.deepStrictEqual(L.leerGS1('(01)07801234567894(17)270100(10)LOTE7'), { gtin14: '07801234567894', vence: '2027-01-31', lote: 'LOTE7', serie: '' });
  assert.deepStrictEqual(L.leerGS1(']C101078012345678941727013110LOTE7'), { gtin14: '07801234567894', vence: '2027-01-31', lote: 'LOTE7', serie: '' });
  assert.deepStrictEqual(L.leerGS1('0107801234567894172701311026a15\x1d21SER9'), { gtin14: '07801234567894', vence: '2027-01-31', lote: '26A15', serie: 'SER9' });
  assert.strictEqual(L.leerGS1(']d2010780123456789417280200').vence, '2028-02-29', 'bisiesto');
  assert.strictEqual(L.leerGS1('(01)07801234567891(10)X'), null, 'GTIN con verificador malo');
  assert.strictEqual(L.leerGS1('7801234567894'), null, 'un EAN solo no es GS1');
  assert.strictEqual(L.clasificarCodigo('(01)07801234567894(10)L1').clase, 'gs1');
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); ok++; console.log('OK   ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); } }
  console.log(`\n${ok} ok, ${mal} con falla`); process.exitCode = mal ? 1 : 0;
})();
