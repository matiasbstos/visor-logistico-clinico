/* node tests/perfil-rol.js — «no existe» desde la copia local no es un perfil inexistente (v21.358). */
'use strict';
const assert = require('assert'), P = require('../perfil-rol.js');
let ok = 0, mal = 0; const snap = (rol, cache) => ({ exists: () => rol != null, data: () => (rol != null ? { rol } : undefined), metadata: { fromCache: !!cache } });
const espera = (ms) => new Promise(r => setTimeout(r, ms));
async function p(n, f) { try { await f(); ok++; console.log('ok  ' + n); } catch (e) { mal++; console.log('MAL ' + n + ': ' + e.message); } }
(async () => {
    await p('«no existe» de la copia local se ignora y vale lo del servidor', async () => {
        const v = P.vigilar((o) => { o(snap(null, true)); setTimeout(() => o(snap('superadmin', false)), 20); }, 500, () => assert.fail('no debía avisar'));
        assert.strictEqual(P.rolDe(await v.primero), 'superadmin');
    });
    await p('perfil en la copia local: se usa de inmediato', async () => {
        const v = P.vigilar((o) => { o(snap('Admin ', true)); }, 500, () => {}); assert.strictEqual(P.rolDe(await v.primero), 'admin');
    });
    await p('el servidor corrige el rol de la copia local, una sola vez', async () => {
        const c = [], v = P.vigilar((o) => { o(snap('admin', true)); setTimeout(() => { o(snap('operador', false)); o(snap('operador', false)); }, 10); }, 500, s => c.push(P.rolDe(s)));
        await v.primero; await espera(30); assert.deepStrictEqual(c, ['operador']);
    });
    await p('sin respuesta: null, y si llega tarde avisa', async () => {
        const c = [], v = P.vigilar((o) => { setTimeout(() => o(snap('superadmin', false)), 60); }, 20, s => c.push(P.rolDe(s)));
        assert.strictEqual(await v.primero, null); await espera(70); assert.deepStrictEqual(c, ['superadmin']);
    });
    await p('el servidor confirma que no existe', async () => { const s = await P.vigilar((o) => { o(snap(null, false)); }, 500, () => {}).primero; assert.strictEqual(s.exists(), false); });
    await p('error de permisos: null', async () => { assert.strictEqual(await P.vigilar((o, m) => { m({ code: 'permission-denied' }); }, 500, () => {}).primero, null); });
    await p('v21.368: un «no existe» falso del servidor se confirma y vale el rol real', async () => {
        const v = P.vigilar((o) => { o(snap(null, false)); }, 500, () => assert.fail('no debía avisar'), async () => snap('superadmin', false));
        assert.strictEqual(P.rolDe(await v.primero), 'superadmin');
    });
    await p('si se confirma que no existe, se acepta; si no se puede confirmar, no se afirma nada', async () => {
        assert.strictEqual((await P.vigilar((o) => o(snap(null, false)), 500, () => {}, async () => snap(null, false)).primero).exists(), false);
        const v = P.vigilar((o) => o(snap(null, false)), 40, () => {}, async () => { throw new Error('sin conexión'); }); assert.strictEqual(await v.primero, null); v.soltar();
    });
    await p('leerDoc: solo va al servidor si parece que no existe, y sin conexión falla', async () => {
        let n = 0; const fs = (a, b) => ({ getDoc: async () => a, runTransaction: async (d, f) => { n++; if (!b) throw new Error('sin conexión'); return f({ get: async () => b }); } });
        assert.strictEqual(P.rolDe(await P.leerDoc(fs(snap('x'), snap('y')), {}, {})), 'x'); assert.strictEqual(n, 0);
        assert.strictEqual(P.rolDe(await P.leerDoc(fs(snap(null), snap('y')), {}, {})), 'y'); await assert.rejects(P.leerDoc(fs(snap(null), null), {}, {}));
    });
    await p('una lectura que nunca responde no deja esperando: se lee directo del servidor', async () => {
        const nunca = new Promise(() => {}), fs = { getDoc: () => nunca, runTransaction: async (d, f) => f({ get: async () => snap('y') }) };
        assert.strictEqual(P.rolDe(await P.leerDoc(fs, {}, {}, 20)), 'y');
        const v = P.vigilar(() => {}, 60, () => {}, async () => snap('superadmin', false)); assert.strictEqual(P.rolDe(await v.primero), 'superadmin'); v.soltar();
        await assert.rejects(P.leerDoc({ getDoc: async () => { const e = new Error('x'); e.code = 'permission-denied'; throw e; }, runTransaction: () => assert.fail('no insiste') }, {}, {}), /x/);
    });
    await p('al soltar deja de escuchar', async () => {
        const c = []; let fuera = false; const v = P.vigilar((o) => { o(snap('admin')); setTimeout(() => o(snap('operador')), 10); return () => { fuera = true; }; }, 500, s => c.push(s));
        await v.primero; v.soltar(); await espera(20); assert.ok(fuera); assert.strictEqual(c.length, 0);
    });
    console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
})();
