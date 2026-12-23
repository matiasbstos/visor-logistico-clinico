/* Cierre por inactividad: 2 horas, mirando todas las pestañas (v21.373 · DECISIONES 4.405). Uso: node tests/sesion.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const js = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), i = js.indexOf('const LIMITE_INACTIVO'), j = js.indexOf("['mousemove', 'keydown'", i);
assert.ok(i > 0 && j > i, 'bloque de inactividad');
const H = 3600000;
function montar({ pendientes = [], enLinea = true } = {}) {
    let t = 1e12, prog = null, salidas = 0; const caja = {};
    const w = { SAR_Cola: { pendientes: () => pendientes }, SAR_enviarPendientes: async () => true, location: { reload() {} } };
    new Function('window', 'localStorage', 'navigator', 'auth', 'signOut', 'setTimeout', 'clearTimeout', 'Date', 'console', js.slice(i, j))(w, { getItem: (k) => caja[k] ?? null, setItem: (k, v) => { caja[k] = v; } }, { onLine: enLinea }, { currentUser: { email: 'a@b.cl' } }, async () => { salidas++; prog = null; }, (f, ms) => { prog = { f, en: t + ms }; return 1; }, () => { prog = null; }, { now: () => t }, { warn() {} });
    return { w, caja, ahora: () => t, salidas: () => salidas, async avanzar(ms) { const fin = t + ms; for (let k = 0; k < 50 && prog && prog.en <= fin; k++) { t = prog.en; const f = prog.f; prog = null; await f(); } t = fin; } };
}
(async () => {
    const a = montar(); a.w.resetInactivityTimer(); await a.avanzar(1.9 * H); assert.strictEqual(a.salidas(), 0, 'antes de 2 horas sigue abierta'); await a.avanzar(0.2 * H); assert.strictEqual(a.salidas(), 1, 'a las 2 horas se cierra');
    const b = montar(); b.w.resetInactivityTimer(); await b.avanzar(1.5 * H); b.caja.sar_ultimo_uso = String(b.ahora()); await b.avanzar(1 * H); assert.strictEqual(b.salidas(), 0, 'se usó en otra pestaña: no se cierra'); await b.avanzar(1.1 * H); assert.strictEqual(b.salidas(), 1);
    const c = montar({ enLinea: false }); c.w.resetInactivityTimer(); await c.avanzar(5 * H); assert.strictEqual(c.salidas(), 0, 'sin conexión no se cierra');
    const d = montar({ pendientes: [{ estado: 'pendiente' }] }); d.w.resetInactivityTimer(); await d.avanzar(5 * H); assert.strictEqual(d.salidas(), 0, 'con trabajo pendiente no se cierra');
    console.log('4 ok, 0 con falla');
})().catch((e) => { console.error('FALLA', e.message); process.exit(1); });
