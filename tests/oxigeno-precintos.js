/* node tests/oxigeno-precintos.js — etiquetas de los cilindros: vigente, anular, cambiar y reimprimir (v21.376). Datos inventados. */
'use strict';
const assert = require('assert'); globalThis.window = globalThis; globalThis.document = {};
const P = require('../oxigeno-precintos.js'), anio = new Date().getFullYear(), PO = (n) => `PO-${anio}-${String(n).padStart(4, '0')}`;
let ok = 0, mal = 0; const p = async (n, f) => { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const eq = (serie, x) => ({ id: serie.toLowerCase(), serie, gas: 'Oxígeno medicinal', capacidad: '6 m³', proveedor: 'Gases Demo', ultimaRecarga: '2026-12-01', ...x }), et = (n, serie, x) => ({ tipo: 'precinto-oxigeno', folio: PO(n), serie, creadoPor: 'antes@demo.cl', ...x });
/* Firestore de mentira: la transacción guarda todo o nada y no deja leer después de escribir */
function base(equipos, etiquetas, ultimo) {
    const m = new Map(); let n = 0; equipos.forEach(e => { const { id, ...r } = e; m.set('Equipos_Oxigeno/' + id, r); }); etiquetas.forEach(x => m.set('Contadores/pin-' + x.folio, x)); if (ultimo) m.set('Contadores/precinto-oxi-' + anio, { ultimo });
    const snap = (r) => ({ exists: () => m.has(r), data: () => ({ ...m.get(r) }) });
    window.firebaseDb = {}; window.firebaseFirestore = { collection: (_, ...r) => r.join('/'), doc: (c, id) => c + '/' + (id || 'ev' + ++n), serverTimestamp: () => 'ahora', query: (c, w) => [c, w], where: (k, _, v) => [k, v],
        getDocs: async ([c, [k, v]]) => { const l = [...m.entries()].filter(([r, d]) => r.startsWith(c + '/') && d[k] === v); return { forEach: (f) => l.forEach(([, d]) => f({ data: () => ({ ...d }) })) }; },
        runTransaction: async (_, fn) => { const w = []; const r = await fn({ get: async (x) => { assert.ok(!w.length, 'lee después de escribir'); return snap(x); }, set: (x, d, o) => w.push([x, d, o]) }); w.forEach(([x, d, o]) => m.set(x, o && o.merge ? { ...(m.get(x) || {}), ...d } : { ...d })); return r; } };
    P.olvidar(); return { m, pin: (k) => m.get('Contadores/pin-' + PO(k)), eq: (id) => m.get('Equipos_Oxigeno/' + id), evs: () => [...m.entries()].filter(([k]) => /Eventos/.test(k)).map(([, v]) => v), ult: () => (m.get('Contadores/precinto-oxi-' + anio) || {}).ultimo };
}
(async () => {
    await p('vale la más nueva sin anular; las otras son repetidas; las antiguas se cruzan por serie', () => {
        const c = P.cruzar([et(1, 'BX-100'), et(3, 'bx100'), et(2, 'BX100', { anulado: true }), et(4, 'OTRO')], [eq('BX100'), eq('BX200')]);
        assert.strictEqual(c.filas[0].vigente.folio, PO(3)); assert.deepStrictEqual(c.filas[0].repetidas.map(x => x.folio), [PO(1)]); assert.strictEqual(c.filas[1].vigente, null); assert.strictEqual(c.anuladas.length, 1); assert.strictEqual(c.sueltas[0].folio, PO(4));
        const L = P.listas(c); assert.deepStrictEqual([L.VIGENTES.length, L.REVISAR.length, L.SIN.length, L.ANULADAS.length], [1, 3, 1, 1]);
    });
    await p('avisa si se corrigió la serie o si la carga impresa es antigua', () => {
        const f = (x, y) => P.avisoDe({ equipo: eq('BX100', y), vigente: et(1, 'BX100', x), repetidas: [] });
        assert.strictEqual(f({}, {}), null); assert.strictEqual(f({ serie: 'BX1OO' }).nivel, 'revisar'); assert.strictEqual(f({ fechaCarga: '2026-11-02' }).nivel, 'nota'); assert.strictEqual(f({ fechaCarga: '2026-12-01' }), null);
    });
    await p('anular: motivo, quién, cuándo e historial; no se anula dos veces; el cilindro queda igual', async () => {
        const e = eq('BX100', { precintoFolio: PO(1), estado: 'LLENO' }), B = base([e], [et(1, 'BX100')], 1); await assert.rejects(P.anular([PO(1)], { motivo: ' ' }), /motivo/);
        await P.anular([PO(1)], { motivo: 'Se despegó', equipos: [e] }); const x = B.pin(1); assert.deepStrictEqual([x.estado, x.anulado, x.motivoAnulacion, x.historial.length, x.creadoPor], ['ANULADO', true, 'Se despegó', 1, 'antes@demo.cl']); assert.ok(x.anuladoEn && x.anuladoPor);
        assert.strictEqual(B.eq('bx100').estado, 'LLENO'); assert.strictEqual(B.eq('bx100').precintoFolio, ''); assert.strictEqual(B.evs()[0].tipo, 'PRECINTO_ANULADO'); await assert.rejects(P.anular([PO(1)], { motivo: 'otra vez', equipos: [e] }), /ya estaba anulada/); assert.strictEqual(B.evs().length, 1);
    });
    await p('después de anular, imprimir da un folio nuevo: el anulado no se reutiliza', async () => {
        const e = eq('BX100'), B = base([e], [et(1, 'BX100', { anulado: true, estado: 'ANULADO' })], 1), r = await P.preparar([e]); assert.strictEqual(r[0].folio, PO(2)); assert.strictEqual(B.pin(1).anulado, true); assert.strictEqual(B.pin(2).estado, 'VIGENTE'); assert.strictEqual(B.ult(), 2);
    });
    await p('cambiar por una nueva: anula todas las vigentes, las enlaza y pide motivo', async () => {
        const e = eq('BX100'), B = base([e], [et(1, 'BX100'), et(2, 'BX100')], 5); await assert.rejects(P.preparar([e], { nueva: true }), /motivo/); assert.strictEqual(B.ult(), 5);
        const r = await P.preparar([e], { nueva: true, motivo: 'Mal impresa' }); assert.strictEqual(r[0].folio, PO(6)); assert.deepStrictEqual([B.pin(1).reemplazadoPor, B.pin(2).reemplazadoPor], [PO(6), PO(6)]); assert.deepStrictEqual(B.pin(6).reemplazaA, [PO(2), PO(1)]); assert.strictEqual(B.eq('bx100').precintoFolio, PO(6)); assert.strictEqual(B.evs().length, 3);
    });
    await p('reimprimir: mismo folio, no toca el contador ni pisa quién la creó', async () => {
        const e = eq('BX100'), B = base([e], [et(1, 'BX100')], 1), r = await P.preparar([e]); assert.strictEqual(r[0].folio, PO(1)); assert.strictEqual(B.ult(), 1); assert.deepStrictEqual([B.pin(1).creadoPor, B.pin(1).fechaCarga], ['antes@demo.cl', '2026-12-01']); assert.strictEqual(B.evs().length, 0); await P.anotarImpresion([PO(1)], true); assert.strictEqual(B.pin(1).impresiones, 2);
    });
    await p('imprimir después: la nueva queda por imprimir hasta que alguien diga que salió, desde cualquier equipo', async () => {
        const e = eq('BX100'), B = base([e], [], 0); await P.preparar([e]); assert.deepStrictEqual([B.pin(1).porImprimir, B.pin(1).impresiones], [true, 0]); const L = async () => P.listas(P.cruzar(await P.cargar(true), [e]));
        assert.strictEqual((await L()).IMPRIMIR.length, 1); await P.anotarImpresion([PO(1)], true); assert.deepStrictEqual([B.pin(1).porImprimir, B.pin(1).impresiones], [false, 1]); assert.strictEqual((await L()).IMPRIMIR.length, 0);
        await P.anotarImpresion([PO(1)], false); assert.strictEqual((await L()).IMPRIMIR.length, 1); await P.anular([PO(1)], { motivo: 'x', equipos: [e] }); const F = await L(); assert.deepStrictEqual([F.IMPRIMIR.length, F.TODAS.length], [0, 1]); await P.anotarImpresion([PO(1)], true); assert.strictEqual(B.pin(1).impresiones, 1);
    });
    await p('otra persona la creó mientras tanto: usa la que quedó en el cilindro', async () => {
        const e = eq('BX100'), B = base([{ ...e, precintoFolio: PO(9) }], [], 9); B.m.set('Contadores/pin-' + PO(9), { ...et(9, 'BX100'), tipo: 'otro-indice' }); assert.strictEqual((await P.preparar([e]))[0].folio, PO(9)); assert.strictEqual(B.ult(), 9);
    });
    await p('muchos cilindros: folios seguidos y sin repetir, en orden', async () => {
        const l = Array.from({ length: 95 }, (_, i) => eq('S' + (1000 + i))), B = base(l, [], 0); let g = 0; const r = await P.preparar(l, { alGuardar: (x) => { g += x.length; } }); assert.deepStrictEqual(r.map(x => x.folio), l.map((_, i) => PO(i + 1))); assert.deepStrictEqual(r.map(x => x.serie), l.map(x => x.serie)); assert.strictEqual(g, 95); assert.strictEqual(B.ult(), 95);
    });
    await p('si no se pueden leer las etiquetas, no crea nada', async () => { const e = eq('BX100'), B = base([e], [], 0); window.firebaseFirestore.getDocs = async () => { throw new Error('sin red'); }; await assert.rejects(P.preparar([e]), /sin red/); assert.strictEqual(B.ult(), undefined); });
    console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
})();
