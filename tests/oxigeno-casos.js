/* node tests/oxigeno-casos.js — revisión de riesgos, IDs antiguos, colisiones de slug y facturas reemplazadas/eliminadas en oxigeno-envases.js (v21.375). Datos inventados. */
'use strict';
const assert = require('assert');
globalThis.window = globalThis;
globalThis.document = { body: {}, addEventListener() {}, getElementById: () => null };
const E = require('../oxigeno-envases.js');

let ok = 0, mal = 0;
const p = async (n, f) => { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };

const eq = (id, serie, estado, x) => ({
    id, serie, estado, ubicacion: estado === 'EN_RECARGA' ? 'Gases Demo' : 'SAR',
    recargas: 1, capacidad: '1 m³', gas: 'Oxígeno medicinal', ...x
});
const L = (codigo, x) => ({ codigo, estado: 'LLENO', ...x });
const V = (codigo, x) => ({ codigo, estado: 'VACIO', ...x });
const dat = (x) => ({
    equipos: [], llegan: [], seVan: [], control: '020042', fecha: '2026-12-22',
    gas: 'Oxígeno medicinal', capacidad: '6 m³', proveedor: 'Gases Demo', documento: 'Factura 956', ...x
});

function base(docs) {
    const m = new Map(Object.entries(docs));
    let n = 0;
    const F = {
        collection: (_, ...r) => r.join('/'),
        doc: (c, id) => c + '/' + (id || 'ev' + ++n),
        serverTimestamp: () => 'ahora',
        deleteDoc: async (r) => { m.delete(r); },
        runTransaction: async (_, fn) => {
            const w = [];
            let escribio = false;
            await fn({
                get: async (r) => {
                    assert.ok(!escribio, 'lee después de escribir');
                    return { exists: () => m.has(r), data: () => m.get(r) };
                },
                set: (r, d) => { escribio = true; w.push([r, d]); },
                update: (r, d) => {
                    escribio = true;
                    assert.ok(m.has(r), 'actualiza algo que no existe: ' + r);
                    w.push([r, { ...m.get(r), ...d }]);
                }
            });
            w.forEach(([r, d]) => {
                assert.ok(!Object.values(d).some(v => v === undefined), 'undefined en ' + r);
                m.set(r, d);
            });
        }
    };
    window.firebaseFirestore = F;
    window.firebaseDb = {};
    const guarda = async (d, extraTx) => {
        const x = E.preparar(d);
        await F.runTransaction({}, async (tx) => {
            if (x) await x.leer(tx);
            if (extraTx && extraTx.antes) await extraTx.antes(tx);
            if (x) x.escribir(tx);
            if (extraTx && extraTx.despues) await extraTx.despues(tx);
        });
        return x;
    };
    return { m, F, guarda };
}

(async () => {
    // 1. Riesgos de control duplicado, doble guardado sin control, atomicidad y etiquetas vacías
    await p('1a. mismo N° de control con guion o espacios («020-042» vs «020042») bloquea doble guardado', async () => {
        const B = base({});
        await B.guarda(dat({ control: '020042', llegan: [L('BX1001')] }));
        await assert.rejects(
            B.guarda(dat({ control: '020-042', llegan: [L('BX2002')] })),
            /ya está registrado/
        );
        assert.ok(!B.m.has('Equipos_Oxigeno/bx2002'), 'no debió crear BX2002');
    });

    await p('1b. doble guardado SIN N° de control con el mismo documento no duplica recargas en balón ya LLENO', async () => {
        const a = eq('bx1001', 'BX1001', 'EN_RECARGA', { recargas: 1 });
        const B = base({ 'Equipos_Oxigeno/bx1001': { ...a } });
        await B.guarda(dat({ equipos: [a], control: '', documento: 'Factura 956', llegan: [L('BX1001')] }));
        const actualizado = B.m.get('Equipos_Oxigeno/bx1001');
        assert.strictEqual(actualizado.recargas, 2);
        await assert.rejects(
            B.guarda(dat({ equipos: [{ id: 'bx1001', ...actualizado }], control: '', documento: 'Factura 956', llegan: [L('BX1001')] })),
            /ya fue registrado|Factura 956/
        );
        assert.strictEqual(B.m.get('Equipos_Oxigeno/bx1001').recargas, 2, 'recargas no debe subir a 3');
    });

    await p('1c. control solo con símbolos («---») no crea contador vacío que bloquee otras hojas', async () => {
        const B = base({});
        await B.guarda(dat({ control: '---', documento: 'Factura 100', llegan: [L('BX1001')] }));
        const vacio = [...B.m.keys()].find(k => /Contadores\/oxi-envases-.*-$/.test(k));
        assert.strictEqual(vacio, undefined, 'no debe escribir contador con control vacío: ' + vacio);
    });

    await p('1d. si falla la factura dentro de la misma transacción, no se guarda ningún cilindro ni contador', async () => {
        const a = eq('bx1001', 'BX1001', 'EN_RECARGA', { recargas: 1 });
        const B = base({ 'Equipos_Oxigeno/bx1001': { ...a }, 'oxigeno_facturas/fact-gases-demo-956': { folio: '956' } });
        await assert.rejects(
            B.guarda(dat({ equipos: [a], llegan: [L('BX1001'), L('NV777')] }), {
                antes: async (tx) => {
                    const s = await tx.get('oxigeno_facturas/fact-gases-demo-956');
                    if (s.exists()) throw new Error('Ya existe una factura con folio 956');
                }
            }),
            /Ya existe una factura/
        );
        assert.strictEqual(B.m.get('Equipos_Oxigeno/bx1001').estado, 'EN_RECARGA');
        assert.ok(!B.m.has('Equipos_Oxigeno/nv777'));
        assert.ok(![...B.m.keys()].some(k => k.startsWith('Contadores/oxi-envases-')));
    });

    await p('1e. cilindro nuevo que llega VACIO no recibe fecha de recarga inventada en su etiqueta', async () => {
        const B = base({});
        const x = await B.guarda(dat({ control: '020045', llegan: [V('VAC100')] }));
        assert.strictEqual(x.etiquetas[0].ultimaRecarga, '');
    });

    // 2. Balones antiguos cuyo id no coincide con el código
    await p('2a. balón antiguo con id heredado (auto-legacy-99) se actualiza en su mismo id sin duplicar', async () => {
        const viejo = eq('auto-legacy-99', 'BX 1001', 'EN_RECARGA', { recargas: 4 });
        const B = base({ 'Equipos_Oxigeno/auto-legacy-99': { ...viejo } });
        const x = await B.guarda(dat({ equipos: [viejo], control: '020050', llegan: [L('bx-1001')] }));
        assert.strictEqual(B.m.get('Equipos_Oxigeno/auto-legacy-99').estado, 'LLENO');
        assert.strictEqual(B.m.get('Equipos_Oxigeno/auto-legacy-99').recargas, 5);
        assert.ok(!B.m.has('Equipos_Oxigeno/bx-1001'), 'no debe crear un documento duplicado');
        assert.strictEqual(x.etiquetas[0].id, 'auto-legacy-99');
    });

    await p('2b. balón antiguo cuya serie fue editada (id bx-1001, serie BX-1009) NO se sobrescribe al llegar nuevo BX-1001', async () => {
        const editado = eq('bx-1001', 'BX-1009', 'LLENO', { recargas: 7 });
        const B = base({ 'Equipos_Oxigeno/bx-1001': { ...editado } });
        const x = await B.guarda(dat({ equipos: [editado], control: '020051', llegan: [L('BX-1001')] }));
        assert.strictEqual(B.m.get('Equipos_Oxigeno/bx-1001').serie, 'BX-1009', 'el balón editado BX-1009 quedó sobrescrito');
        assert.strictEqual(B.m.get('Equipos_Oxigeno/bx-1001').recargas, 7);
        const nuevoId = x.etiquetas[0].id;
        assert.notStrictEqual(nuevoId, 'bx-1001', 'el nuevo BX-1001 debe recibir un id libre');
        assert.strictEqual(B.m.get('Equipos_Oxigeno/' + nuevoId).serie, 'BX-1001');
    });

    await p('2c. carrera contra balón antiguo editado fuera de caché (id bx-1001 tiene BX-1009): bloquea sin sobrescribir', async () => {
        const editado = eq('bx-1001', 'BX-1009', 'LLENO', { recargas: 7 });
        const B = base({ 'Equipos_Oxigeno/bx-1001': { ...editado } });
        await assert.rejects(
            B.guarda(dat({ equipos: [], control: '020052', llegan: [L('BX-1001')] })),
            /BX-1009|ya existe|cambió/
        );
        assert.strictEqual(B.m.get('Equipos_Oxigeno/bx-1001').serie, 'BX-1009', 'no debió sobrescribir BX-1009');
    });

    await p('2d. balón antiguo en Firestore sin guion (id bx1001) fuera de caché no se duplica al escribir BX-1001', async () => {
        const viejo = eq('bx1001', 'BX1001', 'LLENO', { recargas: 3 });
        const B = base({ 'Equipos_Oxigeno/bx1001': { ...viejo } });
        await assert.rejects(
            B.guarda(dat({ equipos: [], control: '020053', llegan: [L('BX-1001')] })),
            /BX-1001|cambió|ya existe/
        );
        assert.ok(!B.m.has('Equipos_Oxigeno/bx-1001'), 'no debió duplicar bx-1001 existiendo bx1001');
    });

    // 3. Dos códigos nuevos distintos que terminan con el mismo slug/id
    await p('3. dos códigos nuevos distintos (>60 chars, mismo prefijo) no se pisan entre sí', async () => {
        const pref = 'PROVEEDOR-CILINDRO-OXIGENO-MEDICINAL-SERIE-LARGA-2026-00001-';
        const c1 = pref + 'A1', c2 = pref + 'B2';
        assert.notStrictEqual(E.clave(c1), E.clave(c2));
        const B = base({});
        const x = await B.guarda(dat({ control: '020060', llegan: [L(c1), L(c2)] }));
        const ids = x.etiquetas.map(e => e.id);
        assert.notStrictEqual(ids[0], ids[1], 'ambos códigos recibieron el mismo id: ' + ids[0]);
        assert.strictEqual(B.m.get('Equipos_Oxigeno/' + ids[0]).serie, c1);
        assert.strictEqual(B.m.get('Equipos_Oxigeno/' + ids[1]).serie, c2);
    });

    // 4. Factura reemplazada o eliminada que ya tenía cilindros
    await p('4a. factura reemplazada: reingresar la misma hoja se bloquea; reemplazar sin cilindros conserva intactos los balones', async () => {
        const a = eq('bx1001', 'BX1001', 'EN_RECARGA', { recargas: 1 });
        const B = base({ 'Equipos_Oxigeno/bx1001': { ...a } });
        // Primera factura 956 con hoja 020042
        const x1 = await B.guarda(dat({ equipos: [a], control: '020042', documento: 'Factura 956', llegan: [L('BX1001')] }), {
            despues: (tx) => tx.set('oxigeno_facturas/fact-gases-demo-956', { folio: '956', estado: 'VIGENTE', envases: { control: '020042' } })
        });
        assert.ok(x1);
        // Factura 957 reemplaza 956 intentando repetir control 020-042 → bloquea
        await assert.rejects(
            B.guarda(dat({ equipos: [{ id: 'bx1001', ...B.m.get('Equipos_Oxigeno/bx1001') }], control: '020-042', documento: 'Factura 957', llegan: [L('BX1001')] })),
            /ya está registrado \(Factura 956\)/
        );
        // Factura 957 reemplaza 956 sin repetir cilindros → prepara null, reemplaza factura sin tocar recargas
        assert.strictEqual(E.preparar(dat({ control: '', documento: 'Factura 957', llegan: [], seVan: [] })), null);
        await B.guarda(dat({ llegan: [], seVan: [] }), {
            despues: (tx) => {
                tx.update('oxigeno_facturas/fact-gases-demo-956', { estado: 'REEMPLAZADA', reemplazadaPor: '957' });
                tx.set('oxigeno_facturas/fact-gases-demo-957', { folio: '957', estado: 'VIGENTE', reemplazaFactura: '956' });
            }
        });
        assert.strictEqual(B.m.get('Equipos_Oxigeno/bx1001').recargas, 2);
        assert.strictEqual(B.m.get('oxigeno_facturas/fact-gases-demo-956').estado, 'REEMPLAZADA');
    });

    await p('4b. factura eliminada que ya movió cilindros: contador vigente impide duplicar recarga al reingresar el documento', async () => {
        const a = eq('bx1001', 'BX1001', 'EN_RECARGA', { recargas: 1 });
        const B = base({ 'Equipos_Oxigeno/bx1001': { ...a } });
        await B.guarda(dat({ equipos: [a], control: '020070', documento: 'Factura 980', llegan: [L('BX1001')] }), {
            despues: (tx) => tx.set('oxigeno_facturas/fact-gases-demo-980', { folio: '980', estado: 'VIGENTE', envases: { control: '020070' } })
        });
        // Simula eliminarFactura (borra solo el doc de oxigeno_facturas)
        await B.F.deleteDoc('oxigeno_facturas/fact-gases-demo-980');
        assert.ok(!B.m.has('oxigeno_facturas/fact-gases-demo-980'));
        // Re-ingresar con la misma hoja 020070 se bloquea para no duplicar recargas ni eventos inmutables
        await assert.rejects(
            B.guarda(dat({ equipos: [{ id: 'bx1001', ...B.m.get('Equipos_Oxigeno/bx1001') }], control: '020070', documento: 'Factura 980', llegan: [L('BX1001')] })),
            /ya está registrado/
        );
        assert.strictEqual(B.m.get('Equipos_Oxigeno/bx1001').recargas, 2);
    });

    console.log(`\n${ok} ok, ${mal} con falla`);
    process.exit(mal ? 1 : 0);
})();
