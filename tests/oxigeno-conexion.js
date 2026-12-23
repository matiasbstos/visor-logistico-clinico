/* node tests/oxigeno-conexion.js — con mala conexión la copia local vacía no es «0 cilindros» (v21.378, 4.417). */
'use strict';
const assert = require('assert'); globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => caja, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, classList: { add() {} }, appendChild() {} }), body: { dataset: {}, appendChild() {} }, head: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });   /* Node 20 no lo trae */
const caja = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], addEventListener() {} }; let respuestas = [], pedidos = 0;
const real = setTimeout; globalThis.setTimeout = (f, ms) => real(f, ms > 1000 ? 0 : ms);
const snap = (fromCache, l) => ({ metadata: { fromCache }, forEach: (f) => l.forEach(x => f({ id: x.serie, data: () => x })) });
window.firebaseDb = {}; window.firebaseFirestore = { collection: () => 'c', doc: () => 'd', getDoc: async () => ({ exists: () => false }), getDocs: async () => { pedidos++; return respuestas.length > 1 ? respuestas.shift() : respuestas[0]; } };
require('../oxigeno.js');
(async () => {
    const abrir = async (r) => { respuestas = r; pedidos = 0; caja.innerHTML = ''; try { await window.SAR_Oxigeno.abrir(); } catch (e) { /* la pantalla simulada no tiene botones */ } return caja.innerHTML; };
    let h = await abrir([snap(true, []), snap(true, []), snap(false, [{ serie: '1', estado: 'LLENO' }])]); assert.strictEqual(pedidos, 3); assert.ok(/N° 1</.test(h), 'muestra el cilindro cuando llega');
    h = await abrir([snap(true, [])]); assert.strictEqual(pedidos, 6); assert.ok(/todavía no llegan/.test(h) && !/Sin equipos/.test(h), 'lo dice en vez de mostrar 0');
    h = await abrir([snap(false, [])]); assert.strictEqual(pedidos, 1); assert.ok(/Sin equipos/.test(h), 'si el servidor dice que no hay, son 0');
    console.log('ok   con mala conexión espera, reintenta y no muestra 0'); process.exit(0);
})().catch(e => { console.log('FALLA ' + e.message); process.exit(1); });
