/* Modelo local SCM PHARMA SPA (guia-lector.js, DECISIONES 4.342). Uso: node tests/guia-scm-pharma.js
   Fixture: texto real de la Guía de Despacho Electrónica N° 6574 (pdftotext -layout; sin datos personales). */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
globalThis.window = globalThis;
const G = require('../guia-lector.js');
let n = 0, mal = 0; const t = (nombre, f) => { try { f(); n++; console.log('OK   ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + e.message); } };

const texto = fs.readFileSync(path.join(__dirname, 'fixtures', 'guia-scm-pharma-6574.txt'), 'utf8');
// Cada fila del texto con disposición equivale a los elementos de pdf.js con la misma altura (agruparLineas)
const aItems = (txt) => txt.split('\n').map((s, i) => ({ str: s, x: 0, y: i * 12 })).filter(i => i.str.trim());
const items = aItems(texto);

t('reconoce SCM Pharma por RUT y razón social; no lo toman Reutter ni ENSUS', () => {
  assert.strictEqual(G.reconoceScmPharma(texto), true);
  assert.strictEqual(G.reconoceReutter(texto), false);
  assert.strictEqual(G.reconoceEnsus(texto), false);
  assert.strictEqual(G.reconoceScmPharma('GUIA DE DESPACHO ELECTRONICA R.U.T.: 81.210.400-4 REUTTER'), false);
  assert.strictEqual(G.reconoceScmPharma('R.U.T.: 77.337.544-5\nGUIA DE DESPACHO'), true);
});

t('guía 6574: encabezado (empresa, RUT, tipo, número, fecha, OC y fecha OC)', () => {
  const r = G.extraerScmPharma(items);
  assert.strictEqual(r.empresa, 'SCM PHARMA SPA');
  assert.strictEqual(r.rutEmisor, '77.337.544-5');
  assert.strictEqual(r.tipoDocumento, 'GUIA');
  assert.strictEqual(r.numero, '6574');
  assert.strictEqual(r.fecha, '2026-11-24');
  assert.strictEqual(r.numeroOC, '1298355-720-AG26');
  assert.strictEqual(r.fechaOC, '2026-10-22');
  assert.strictEqual(r.origenLectura, 'LOCAL_SCM_PHARMA');
});

t('guía 6574: una línea con código, descripción sin glosa repetida, cantidad, unidad y montos; sin lote ni vencimiento', () => {
  const r = G.extraerScmPharma(items);
  assert.strictEqual(r.lineas.length, 1);
  assert.deepStrictEqual(r.lineas[0], {
    codigo: 'INT1-7999', cantidad: 20, unidad: 'UND', precio: 12200, total: 244000, lote: '', vence: '',
    descripcion: 'CLORURO DE SODIO 0.9% SOL INY 100ML X 20 APIROF'
  });
});

t('guía 6574: empareja con la línea de la orden de compra', () => {
  const r = G.extraerScmPharma(items);
  const m = G.emparejar([{ descripcion: 'GUANTE EXAMEN NITRILO TALLA M' }, { descripcion: 'CLORURO DE SODIO 0,9% SOLUCION INYECTABLE 100 ML' }], r.lineas);
  assert.deepStrictEqual(m.pares.map(p => p.i), [1]);
  assert.strictEqual(m.sinPar.length, 0);
});

t('varias líneas y glosa con lote y vencimiento (formato futuro)', () => {
  const txt = [
    'SCM PHARMA SPA', 'R.U.T.: 77.337.544-5', 'GUIA DE DESPACHO ELECTRONICA', 'Nº 0007001', 'Fecha Emision: 3 de Enero del 2027',
    'Codigo Descripcion Cantidad Precio %Impto %Desc. Valor', 'Adic.*',
    'INT1-7999 CLORURO DE SODIO 0.9% SOL INY 100ML X 20 1.200 UND 12.200 14.640.000', 'APIROF Lote: AB12345 Vence: 31/05/2028',
    'INT2-0101 AGUA ESTERIL 500ML 10 FR 3.100 0 31.000', 'Lote N° X-77 Vto 12/2027',
    'Referencias:', 'Orden de Compra - Orden Compra N° 1298355-999-SE26 del 2026-12-20', 'MONTO NETO $ 14.671.000'
  ].join('\n');
  const r = G.extraerScmPharma(aItems(txt));
  assert.strictEqual(r.numero, '7001');
  assert.strictEqual(r.fecha, '2027-01-03');
  assert.strictEqual(r.numeroOC, '1298355-999-SE26');
  assert.strictEqual(r.lineas.length, 2);
  assert.deepStrictEqual([r.lineas[0].codigo, r.lineas[0].cantidad, r.lineas[0].lote, r.lineas[0].vence, r.lineas[0].descripcion], ['INT1-7999', 1200, 'AB12345', '2028-05-31', 'CLORURO DE SODIO 0.9% SOL INY 100ML X 20 APIROF']);
  assert.deepStrictEqual([r.lineas[1].codigo, r.lineas[1].cantidad, r.lineas[1].unidad, r.lineas[1].total, r.lineas[1].lote, r.lineas[1].vence, r.lineas[1].descripcion], ['INT2-0101', 10, 'FR', 31000, 'X-77', '2027-12-31', 'AGUA ESTERIL 500ML']);
});

console.log(`\n${n} OK, ${mal} FALLA`);
if (mal) process.exitCode = 1;
