/* node tests/oxigeno-envases.js — cilindros que llegan y se van con la guía o factura (v21.375). Códigos inventados. */
'use strict';
const assert = require('assert'); globalThis.window = globalThis; globalThis.document = { body: {}, addEventListener() {}, getElementById: () => null };
const E = require('../oxigeno-envases.js');
let ok = 0, mal = 0; const p = async (n, f) => { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const eq = (serie, estado, x) => ({ id: serie.toLowerCase().replace(/[^a-z0-9]+/g, '-'), serie, estado, ubicacion: estado === 'EN_RECARGA' ? 'Prov' : 'SAR', recargas: 1, capacidad: '1 m³', gas: 'Oxígeno medicinal', ...x }), L = (codigo, x) => ({ codigo, estado: 'LLENO', ...x }), V = (codigo, x) => ({ codigo, estado: 'VACIO', ...x });
/* Firestore de mentira: transacción que solo escribe si no hubo error */
function base(docs) {
    const m = new Map(Object.entries(docs)); let n = 0; const F = { collection: (_, ...r) => r.join('/'), doc: (c, id) => c + '/' + (id || 'ev' + ++n), serverTimestamp: () => 'ahora',
        runTransaction: async (_, fn) => { const w = []; let escribio = false; await fn({ get: async (r) => { assert.ok(!escribio, 'lee después de escribir'); return { exists: () => m.has(r), data: () => m.get(r) }; }, set: (r, d) => { escribio = true; w.push([r, d]); }, update: (r, d) => { escribio = true; assert.ok(m.has(r), 'actualiza algo que no existe'); w.push([r, { ...m.get(r), ...d }]); } }); w.forEach(([r, d]) => { assert.ok(!Object.values(d).some(v => v === undefined), 'undefined en ' + r); m.set(r, d); }); } };
    window.firebaseFirestore = F; window.firebaseDb = {}; return { m, F, guarda: async (d) => { const x = E.preparar(d); await F.runTransaction({}, async (tx) => { await x.leer(tx); x.escribir(tx); }); return x; } };
}
const dat = (x) => ({ equipos: [], llegan: [], seVan: [], control: '020042', fecha: '2026-12-22', gas: 'Oxígeno medicinal', capacidad: '6 m³', proveedor: 'Gases Demo', documento: 'Factura 956', ...x });
(async () => {
    await p('lee códigos pegados: líneas, comas, repetidos y minúsculas', () => { assert.deepStrictEqual(E.leerCodigos('hg289707\n728058, HE 755009;HG-2897-07\n\n12'), ['HG289707', '728058', 'HE 755009']); });
    await p('qué pasa con cada uno según cómo figura hoy', () => {
        const r = E.planificar([eq('BX1001', 'EN_RECARGA'), eq('BX1002', 'LLENO'), eq('BX1003', 'VACIO'), eq('BX1004', 'PRESTADO', { prestadoA: 'Posta Demo' }), eq('BX1005', 'FUERA_SERVICIO'), eq('BX1006', 'EN_RECARGA')], [L('bx-1001'), L('BX1002'), L('NUEVO77'), L('BX1004'), L('BX1005')], [V('BX1003'), V('BX1006'), V('SIN123')]).filas;
        assert.deepStrictEqual(r.map(x => [x.nivel, x.accion || '']), [['ok', 'LLEGA'], ['aviso', 'LLEGA'], ['nuevo', 'ALTA'], ['error', ''], ['error', ''], ['ok', 'SALE'], ['error', ''], ['nuevo', 'ALTA_Y_SALE']]); assert.ok(/Posta Demo/.test(r[3].texto));
    });
    await p('avisa si se parece a uno que ya existe (O por 0), si está repetido y si está en las dos listas', () => {
        assert.ok(/¿Será BX1000/.test(E.planificar([eq('BX1000', 'EN_RECARGA')], [L('BX1OOO')], []).filas[0].texto)); assert.strictEqual(E.planificar([], [L('A123'), L('a-123')], []).filas[1].nivel, 'error'); assert.strictEqual(E.planificar([], [L('A123')], [V('A123')]).errores, 2);
    });
    await p('guarda todo junto: llegan 2, se van 2, con su historial, y la misma hoja no entra dos veces', async () => {
        const a = eq('BX1001', 'EN_RECARGA'), b = eq('BX1003', 'VACIO'), B = base({ 'Equipos_Oxigeno/bx1001': { ...a }, 'Equipos_Oxigeno/bx1003': { ...b } }), d = dat({ equipos: [a, b], llegan: [L('BX1001'), L('NV500')], seVan: [V('BX1003', { propio: true }), V('SR900')] }), x = await B.guarda(d);
        const g = (id) => B.m.get('Equipos_Oxigeno/' + id); assert.deepStrictEqual([g('bx1001').estado, g('bx1001').recargas, g('bx1001').ultimaRecarga], ['LLENO', 2, '2026-12-22']); assert.deepStrictEqual([g('nv500').estado, g('nv500').capacidad], ['LLENO', '6 m³']); assert.deepStrictEqual([g('bx1003').estado, g('bx1003').ubicacion, g('bx1003').propio], ['EN_RECARGA', 'Gases Demo', true]); assert.strictEqual(g('sr900').estado, 'EN_RECARGA');
        const evs = [...B.m.entries()].filter(([k]) => /Eventos/.test(k)).map(([, v]) => v); assert.strictEqual(evs.length, 5); assert.ok(evs.every(v => /Factura 956/.test(v.detalle) && /020042/.test(v.detalle)));
        assert.deepStrictEqual(x.etiquetas.map(e => [e.serie, e.capacidad]), [['BX1001', '1 m³'], ['NV500', '6 m³']]); await assert.rejects(B.guarda(dat({ equipos: [], llegan: [L('OTRO1')] })), /ya está registrado \(Factura 956\)/); assert.ok(!B.m.has('Equipos_Oxigeno/otro1'));
    });
    await p('si alguien movió un cilindro mientras tanto, no guarda nada', async () => {
        const a = eq('BX1001', 'EN_RECARGA'), B = base({ 'Equipos_Oxigeno/bx1001': { ...a, estado: 'PRESTADO', prestadoA: 'Posta Demo' } }); await assert.rejects(B.guarda(dat({ equipos: [a], llegan: [L('NV1'), L('BX1001')].map(x => x.codigo === 'NV1' ? L('NV111') : x) })), /BX1001 cambió mientras/); assert.ok(!B.m.has('Equipos_Oxigeno/nv111'));
    });
    await p('pide capacidad para los nuevos y no deja pasar errores', () => { base({}); assert.throws(() => E.preparar(dat({ llegan: [L('NV111')], capacidad: '' })), /capacidad/); assert.throws(() => E.preparar(dat({ llegan: [L('NV111'), L('NV111')] })), /problemas/); assert.strictEqual(E.preparar(dat({})), null); });
    await p('cada cilindro nuevo puede ser un envase distinto', async () => { const B = base({}), x = await B.guarda(dat({ llegan: [L('NV111'), L('NV222', { capacidad: '1 m³', gas: 'Aire comprimido medicinal' })] })); assert.deepStrictEqual(['nv111', 'nv222'].map(i => { const g = B.m.get('Equipos_Oxigeno/' + i); return g.gas + ' ' + g.capacidad; }), ['Oxígeno medicinal 6 m³', 'Aire comprimido medicinal 1 m³']); assert.strictEqual(x.etiquetas[1].capacidad, '1 m³'); });
    console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
})();
