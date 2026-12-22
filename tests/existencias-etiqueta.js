/* Pruebas unitarias de existencias-etiqueta.js (ordenar, textoBodegas, vence, alcanza).
   Sin red. Uso: node tests/existencias-etiqueta.js */
'use strict';
const assert = require('assert');
const path = require('path');

globalThis.window = globalThis;
globalThis.document = null;
require(path.join('..', 'identidad.js'));
require(path.join('..', 'existencias-maestro.js'));
const E = require(path.join('..', 'existencias-etiqueta.js'));

let ok = 0, mal = 0;
const p = (nombre, fn) => {
  try { fn(); ok++; console.log('ok   ' + nombre); }
  catch (e) { mal++; console.log('FALLA ' + nombre + '\n     ' + e.message); }
};

// --- ordenar ---
p('ordenar: nombre ordena alfabéticamente (es) sin mutar el arreglo original', () => {
  const orig = [{ name: 'ZINC' }, { name: 'ÁRNICA' }, { name: 'ALCOHOL' }];
  const res = E.ordenar(orig, 'nombre');
  assert.deepStrictEqual(res.map(x => x.name), ['ALCOHOL', 'ÁRNICA', 'ZINC']);
  assert.deepStrictEqual(orig.map(x => x.name), ['ZINC', 'ÁRNICA', 'ALCOHOL']);
});

p('ordenar: menos ordena por disponibleTotal ascendente y desempata por nombre', () => {
  const orig = [
    { name: 'SUERO', disponibleTotal: 50 },
    { name: 'GASA', disponibleTotal: 5 },
    { name: 'AGUJA', disponibleTotal: 5 },
    { name: 'VENDAS', disponibleTotal: 0 }
  ];
  const res = E.ordenar(orig, 'menos');
  assert.deepStrictEqual(res.map(x => x.name), ['VENDAS', 'AGUJA', 'GASA', 'SUERO']);
});

p('ordenar: vence pone lo más próximo primero, sin fecha y stock 0 al final', () => {
  const orig = [
    { name: 'SIN_FECHA', enSistemaTotal: 10, proxVencimiento: { vencimiento: 'N/A' } },
    { name: 'AGOTADO_VENCIDO', enSistemaTotal: 0, proxVencimiento: { vencimiento: '2025-01-01' } },
    { name: 'LEJANO', enSistemaTotal: 20, proxVencimiento: { vencimiento: '2029-05-01' } },
    { name: 'PROXIMO', enSistemaTotal: 3, proxVencimiento: { vencimiento: '2026-12-30' } },
    { name: 'A_EMPATE', enSistemaTotal: 2, proxVencimiento: { vencimiento: '2026-12-30' } }
  ];
  const res = E.ordenar(orig, 'vence');
  assert.deepStrictEqual(res.map(x => x.name), ['A_EMPATE', 'PROXIMO', 'LEJANO', 'AGOTADO_VENCIDO', 'SIN_FECHA']);
});

p('ordenar: reciente conserva orden original sin mutar', () => {
  const orig = [{ name: 'C' }, { name: 'A' }, { name: 'B' }];
  const res = E.ordenar(orig, 'reciente');
  assert.deepStrictEqual(res.map(x => x.name), ['C', 'A', 'B']);
  assert.notStrictEqual(res, orig);
});

// --- textoBodegas ---
p('textoBodegas: 0, 1 y múltiples bodegas con singular/plural de lotes', () => {
  assert.strictEqual(E.textoBodegas(null), 'Sin unidades en ninguna bodega');
  assert.strictEqual(E.textoBodegas({ bodegasActivas: [], lotesActivos: 0 }), 'Sin unidades en ninguna bodega');
  assert.strictEqual(E.textoBodegas({ bodegasActivas: ['Bodega Central'], lotesActivos: 1 }), 'Bodega Central, 1 lote');
  assert.strictEqual(E.textoBodegas({ bodegasActivas: ['Bodega Central'], lotesActivos: 3 }), 'Bodega Central, 3 lotes');
  assert.strictEqual(E.textoBodegas({ bodegasActivas: ['Bodega Central', 'Bodega CAM'], lotesActivos: 1 }), '2 bodegas y 1 lote');
  assert.strictEqual(E.textoBodegas({ bodegasActivas: ['Bodega Central', 'Bodega CAM', 'Transitoria'], lotesActivos: 4 }), '3 bodegas y 4 lotes');
});

// --- vence ---
p('vence: formatea fecha corta, lote, nivel y aviso de alerta', () => {
  const v = E.vence({
    proxVencimiento: { vencimiento: '2027-02-28', lote: 'L-900', alerta: { nivel: 'urgente', texto: 'Vence en 25 d' } }
  });
  assert.deepStrictEqual(v, { fecha: '28 feb 2027', lote: 'L-900', nivel: 'urgente', aviso: 'Vence en 25 d' });
});

p('vence: maneja N/A y ausencia de proxVencimiento', () => {
  assert.deepStrictEqual(E.vence({ proxVencimiento: { vencimiento: 'N/A', lote: 'S/L' } }), { fecha: '', lote: 'S/L', nivel: '', aviso: '' });
  assert.deepStrictEqual(E.vence({}), { fecha: '', lote: '', nivel: '', aviso: '' });
  assert.deepStrictEqual(E.vence(null), { fecha: '', lote: '', nivel: '', aviso: '' });
});

// --- alcanza ---
const consumo = { dias: 60, porDia: new Map([['jeringa 5 ml', 2], ['suero fisiologico', 0.1]]) };

p('alcanza: sin stock devuelve Sin stock (cero) incluso con filtro o sin consumo', () => {
  assert.deepStrictEqual(E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: 0 }, consumo, false), { t: 'Sin stock', c: 'cero' });
  assert.deepStrictEqual(E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: 0 }, null, true), { t: 'Sin stock', c: 'cero' });
  assert.deepStrictEqual(E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: -3 }, consumo, false), { t: 'Sin stock', c: 'cero' });
});

p('alcanza: con filtro de bodega activo devuelve guion y ayuda explicativa', () => {
  const r = E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: 40 }, consumo, true);
  assert.strictEqual(r.t, '—');
  assert.strictEqual(r.c, '');
  assert.ok(r.ayuda && /todas las bodegas/i.test(r.ayuda));
});

p('alcanza: sin datos de consumo (null) devuelve guion sin clase', () => {
  assert.deepStrictEqual(E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: 40 }, null, false), { t: '—', c: '' });
});

p('alcanza: producto con stock pero sin uso en el período', () => {
  const r = E.alcanza({ name: 'APOSITO NUEVO', disponibleTotal: 40 }, consumo, false);
  assert.deepStrictEqual(r, { t: 'Sin uso en 60 días', c: 'suave' });
});

p('alcanza: con consumo crítico (<= 15 días) marca clase poco', () => {
  const r = E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: 20 }, consumo, false);
  assert.deepStrictEqual(r, { t: '10 días', c: 'poco', dias: 10 });
  const borde = E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: 30 }, consumo, false);
  assert.deepStrictEqual(borde, { t: '15 días', c: 'poco', dias: 15 });
});

p('alcanza: con consumo holgado (> 15 días) y normalización de tildes/mayúsculas', () => {
  const r16 = E.alcanza({ name: '  Jeringa   5 ML ', disponibleTotal: 32 }, consumo, false);
  assert.deepStrictEqual(r16, { t: '16 días', c: '', dias: 16 });
  const rMes = E.alcanza({ name: 'JERINGA 5 ML', disponibleTotal: 190 }, consumo, false);
  assert.deepStrictEqual(rMes, { t: '3 meses', c: '', dias: 95 });
  const rAnio = E.alcanza({ name: 'SUERO FISIOLÓGICO', disponibleTotal: 100 }, consumo, false);
  assert.deepStrictEqual(rAnio, { t: 'más de 2 años', c: '', dias: 1000 });
});

console.log(`\n${ok} ok, ${mal} con falla`);
process.exit(mal ? 1 : 0);
