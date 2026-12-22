/* Portada «Qué atender» (v21.354). Uso: node tests/inicio-alertas.js */
'use strict';
const assert = require('assert'); global.window = global.window || {};
const A = require('../inicio-alertas.js'); let ok = 0, mal = 0; const hoy = new Date(2026, 11, 21), DIA = 86400000;
const p = (n, f) => { try { f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const mov = (nombre, consumo, haceDias) => ({ clave: nombre.toLowerCase(), consumo, t: +hoy - haceDias * DIA });
const fic = (name, quantity, x) => ({ name, quantity, location: 'Bodega Central', criticalLimit: 50, category: 'Insumo Médico', ...x });
p('en cero y con uso = sin stock; en cero sin uso no es alarma', () => { const r = A.calcular([fic('GASA', 0), fic('VIEJO', 0)], [mov('GASA', 20, 5)], hoy); assert.deepStrictEqual(r.sinStock.map(x => x.nombre), ['GASA']); assert.strictEqual(r.cerosSinUso, 1); });
p('el mínimo 50 por defecto no genera alarmas', () => { const r = A.calcular([fic('MONITOR', 2)], [], hoy); assert.strictEqual(r.pronto.length + r.sinStock.length, 0); });
p('un mínimo propio sí avisa, aunque no haya consumo', () => { const r = A.calcular([fic('AMBU', 2, { criticalLimit: 3 })], [], hoy); assert.strictEqual(r.pronto.length, 1); });
p('suma todas las bodegas antes de decir que falta', () => { const r = A.calcular([fic('GASA', 0), fic('GASA', 900, { location: 'Bodega CAM' })], [mov('GASA', 60, 30)], hoy); assert.strictEqual(r.sinStock.length, 0); assert.strictEqual(r.pronto.length, 0); });
p('lo adeudado no cuenta como disponible', () => { const r = A.calcular([fic('GASA', 30, { sobregiro: 30 })], [mov('GASA', 10, 3)], hoy); assert.strictEqual(r.sinStock.length, 1); });
p('alcanza 15 días o menos = se acaba pronto', () => { const r = A.calcular([fic('GUANTE', 10), fic('SUERO', 1000)], [mov('GUANTE', 60, 59), mov('SUERO', 60, 59)], hoy); assert.deepStrictEqual(r.pronto.map(x => x.nombre), ['GUANTE']); assert.strictEqual(r.pronto[0].alcanza, 9); });
p('año imposible va a «fecha por corregir», no a vencidos', () => { const r = A.calcular([fic('CLORURO', 40, { batches: [{ batch: 'L', quantity: 20, expirationDate: '1928-04-29' }, { batch: 'L', quantity: 20, expirationDate: '2928-04-30' }] })], [], hoy); assert.strictEqual(r.corregir.length, 2); assert.strictEqual(r.vencidos.length, 0); });
p('vencidos y por vencer por lote; lotes en 0, cuarentena y fichas unidas no cuentan', () => { const r = A.calcular([fic('A', 5, { batches: [{ batch: '1', quantity: 5, expirationDate: '2026-12-01' }, { batch: '2', quantity: 0, expirationDate: '2026-01-01' }] }), fic('B', 5, { batches: [{ batch: '3', quantity: 5, expirationDate: '2027-03-01' }] }), fic('C', 5, { fusionadoEn: 'x', expirationDate: '2026-01-01' }), fic('D', 5, { status: 'CUARENTENA', expirationDate: '2026-01-01' })], [], hoy); assert.deepStrictEqual([r.vencidos.length, r.porVencer.length], [1, 1]); assert.strictEqual(r.vencidos[0].dias, -20); });
p('lo clínico va primero que el aseo', () => { const r = A.calcular([fic('TRAPERO', 0, { category: 'Aseo' }), fic('JERINGA', 0)], [mov('TRAPERO', 99, 2), mov('JERINGA', 1, 2)], hoy); assert.deepStrictEqual(r.sinStock.map(x => x.nombre), ['JERINGA', 'TRAPERO']); });
p('sin permiso para el historial: solo vencimientos', () => { const r = A.calcular([fic('A', 0)], null, hoy); assert.strictEqual(r.sinStock, null); assert.ok(Array.isArray(r.vencidos)); });
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
