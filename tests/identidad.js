/* Pruebas unitarias de identidad.js (SAR_Id: nombre, fechaCorta, alcance).
   Sin red. Uso: node tests/identidad.js */
'use strict';
const assert = require('assert');
const path = require('path');

globalThis.window = globalThis;
const Id = require(path.join('..', 'identidad.js'));

let ok = 0, mal = 0;
const p = (nombre, fn) => {
  try { fn(); ok++; console.log('ok   ' + nombre); }
  catch (e) { mal++; console.log('FALLA ' + nombre + '\n     ' + e.message); }
};

// --- SAR_Id.nombre ---
p('nombre: conserva tallas S, M, L, XS, XL, XXL', () => {
  assert.strictEqual(Id.nombre('GUANTE NITRILO TALLA S'), 'Guante nitrilo talla S');
  assert.strictEqual(Id.nombre('GUANTE NITRILO TALLA M'), 'Guante nitrilo talla M');
  assert.strictEqual(Id.nombre('GUANTE NITRILO TALLA L'), 'Guante nitrilo talla L');
  assert.strictEqual(Id.nombre('GUANTE NITRILO XS'), 'Guante nitrilo XS');
  assert.strictEqual(Id.nombre('PECHERA DESECHABLE XL'), 'Pechera desechable XL');
  assert.strictEqual(Id.nombre('PECHERA DESECHABLE XXL'), 'Pechera desechable XXL');
});

p('nombre: conserva calibres 21G y 21 G sin pasar G a minúscula', () => {
  assert.strictEqual(Id.nombre('JERINGA 5 ML C/AGUJA 21G'), 'Jeringa 5 ml c/aguja 21G');
  assert.strictEqual(Id.nombre('AGUJA HIPODERMICA 21 G X 1.5'), 'Aguja hipodermica 21 G x 1.5');
  assert.strictEqual(Id.nombre('BRANULA 18 G CON VALVULA'), 'Branula 18 G con valvula');
});

p('nombre: conserva siglas clínicas y técnicas (PVC, UI, KCL, NACL, SNG, IV, SAR, CAM)', () => {
  assert.strictEqual(Id.nombre('SONDA NELATON PVC 14FR'), 'Sonda nelaton PVC 14FR');
  assert.strictEqual(Id.nombre('INSULINA CRISTALINA 100 UI'), 'Insulina cristalina 100 UI');
  assert.strictEqual(Id.nombre('CLORURO DE POTASIO KCL 10%'), 'Cloruro de potasio KCL 10%');
  assert.strictEqual(Id.nombre('SUERO FISIOLOGICO NACL 0.9%'), 'Suero fisiologico NACL 0.9%');
  assert.strictEqual(Id.nombre('SONDA SNG ADULTO IV SAR CAM'), 'Sonda SNG adulto IV SAR CAM');
});

p('nombre: baja unidades tras número (separadas y pegadas) y las mantiene si no siguen a número', () => {
  assert.strictEqual(Id.nombre('JERINGA 10 ML'), 'Jeringa 10 ml');
  assert.strictEqual(Id.nombre('PARACETAMOL 500 MG'), 'Paracetamol 500 mg');
  assert.strictEqual(Id.nombre('APOSITO 10 X 20 CM'), 'Aposito 10 x 20 cm');
  assert.strictEqual(Id.nombre('SOLUCION 250ML 10X20CM 50MCG'), 'Solucion 250ml 10x20cm 50mcg');
  assert.strictEqual(Id.nombre('GUANTE CAJA 100 UN'), 'Guante caja 100 un');
  assert.strictEqual(Id.nombre('BOLSA 2 KG 500 GR 1 LT 3 MT 5 MM 10 CC'), 'Bolsa 2 kg 500 gr 1 lt 3 mt 5 mm 10 cc');
  assert.strictEqual(Id.nombre('ML POR UNIDAD'), 'ML por unidad');
});

p('nombre: baja unidad UN pegada al número igual que 100 UN (consistencia con UNIDADES)', () => {
  assert.strictEqual(Id.nombre('GUANTE CAJA 100UN'), 'Guante caja 100un');
});

p('nombre: no modifica nombres ya en minúscula o mixtos', () => {
  assert.strictEqual(Id.nombre('Jeringa 5 ml c/aguja 21G'), 'Jeringa 5 ml c/aguja 21G');
  assert.strictEqual(Id.nombre('guante nitrilo talla M'), 'guante nitrilo talla M');
  assert.strictEqual(Id.nombre('Suero Fisiológico 0,9% 500 ml'), 'Suero Fisiológico 0,9% 500 ml');
});

p('nombre: maneja vacíos, null, espacios repetidos, 1 letra (X/Y vs vitaminas) y textos cortos', () => {
  assert.strictEqual(Id.nombre(''), '');
  assert.strictEqual(Id.nombre(null), '');
  assert.strictEqual(Id.nombre(undefined), '');
  assert.strictEqual(Id.nombre('   GASA   ESTERIL   10 X 10 CM  '), 'Gasa esteril 10 x 10 cm');
  assert.strictEqual(Id.nombre('21G'), '21G');
  assert.strictEqual(Id.nombre('N/A'), 'N/A');
  assert.strictEqual(Id.nombre('AGUA Y ALCOHOL'), 'Agua y alcohol');
  assert.strictEqual(Id.nombre('VITAMINA A CON VITAMINA E'), 'Vitamina A con vitamina E');
});

// --- SAR_Id.fechaCorta ---
p('fechaCorta: formatea fechas ISO YYYY-MM-DD y YYYY-MM', () => {
  assert.strictEqual(Id.fechaCorta('2027-02-28'), '28 feb 2027');
  assert.strictEqual(Id.fechaCorta('2026-01-05'), '5 ene 2026');
  assert.strictEqual(Id.fechaCorta('2026-12-31'), '31 dic 2026');
  assert.strictEqual(Id.fechaCorta('2027-02'), 'feb 2027');
  assert.strictEqual(Id.fechaCorta('2027-09-01T12:00:00Z'), '1 sep 2027');
});

p('fechaCorta: devuelve sin romper valores no ISO, vacíos o meses inválidos', () => {
  assert.strictEqual(Id.fechaCorta('N/A'), 'N/A');
  assert.strictEqual(Id.fechaCorta('Sin fecha'), 'Sin fecha');
  assert.strictEqual(Id.fechaCorta(''), '');
  assert.strictEqual(Id.fechaCorta(null), '');
  assert.strictEqual(Id.fechaCorta('2027-13-01'), '2027-13-01');
  assert.strictEqual(Id.fechaCorta('2027-00-10'), '2027-00-10');
});

// --- SAR_Id.alcance ---
p('alcance: días (0..59), meses (60..729) y más de 2 años (>=730)', () => {
  assert.strictEqual(Id.alcance(0), '0 días');
  assert.strictEqual(Id.alcance(1), '1 día');
  assert.strictEqual(Id.alcance(12), '12 días');
  assert.strictEqual(Id.alcance(12.9), '12 días');
  assert.strictEqual(Id.alcance(59), '59 días');
  assert.strictEqual(Id.alcance(60), '2 meses');
  assert.strictEqual(Id.alcance(95), '3 meses');
  assert.strictEqual(Id.alcance(729), '24 meses');
  assert.strictEqual(Id.alcance(730), 'más de 2 años');
  assert.strictEqual(Id.alcance(800), 'más de 2 años');
});

p('alcance: entradas no numéricas o negativas devuelven cadena vacía', () => {
  assert.strictEqual(Id.alcance(-1), '');
  assert.strictEqual(Id.alcance(NaN), '');
  assert.strictEqual(Id.alcance(Infinity), '');
  assert.strictEqual(Id.alcance(undefined), '');
});

p('alcance: null y cadena vacía no deben mostrarse como 0 días', () => {
  assert.strictEqual(Id.alcance(null), '');
  assert.strictEqual(Id.alcance(''), '');
});

console.log(`\n${ok} ok, ${mal} con falla`);
process.exit(mal ? 1 : 0);
