/* Catálogo vivo (v21.354): una sola lectura por sesión, siempre al día, y respaldo con getDocs. Uso: node tests/catalogo-vivo.js */
'use strict';
const assert = require('assert');
let ok = 0, mal = 0; const pruebas = [];
const prueba = (n, fn) => pruebas.push([n, fn]);
const snap = (l, fromCache) => ({ size: l.length, empty: !l.length, docs: l, forEach: cb => l.forEach(cb), metadata: { fromCache: !!fromCache } });
const doc = (id) => ({ id, data: () => ({ insumoName: id }) });
function montar(conSnapshot) {
  const e = { gets: 0, subs: 0, cb: null, err: null, cortes: 0 };
  global.window = { firebaseDb: {}, firebaseFirestore: { collection: () => 'c', query: () => 'q', limit: () => 'l', getDocs: async () => { e.gets++; return snap([doc('g')]); } } };
  if (conSnapshot) window.firebaseFirestore.onSnapshot = (q, o, cb, err) => { e.subs++; e.cb = cb; e.err = err; return () => { e.cortes++; }; };
  delete require.cache[require.resolve('../catalogo-vivo.js')];
  return { e, C: require('../catalogo-vivo.js') };
}
prueba('sin onSnapshot lee con getDocs, como antes', async () => { const { e, C } = montar(false); assert.strictEqual((await C.leer()).size, 1); assert.strictEqual(e.gets, 1); });
prueba('dos pantallas a la vez comparten una sola lectura', async () => { const { e, C } = montar(true); const a = C.leer(), b = C.leer(); e.cb(snap([doc('1'), doc('2')])); assert.strictEqual((await a).size, 2); assert.strictEqual((await b).size, 2); assert.strictEqual(e.subs, 1); assert.strictEqual(e.gets, 0); });
prueba('un cambio en el catálogo llega a la siguiente pantalla sin volver a leer', async () => { const { e, C } = montar(true); const a = C.leer(); e.cb(snap([doc('1')])); await a; e.cb(snap([doc('1'), doc('nuevo')])); assert.strictEqual((await C.leer()).size, 2); assert.strictEqual(e.subs, 1); });
prueba('lo guardado en el equipo no se usa como completo mientras responde el servidor', async () => { const { e, C } = montar(true); let listo = false; const a = C.leer().then(s => { listo = true; return s; }); e.cb(snap([doc('1')], true)); await new Promise(r => setTimeout(r, 5)); assert.strictEqual(listo, false); e.cb(snap([doc('1'), doc('2')], false)); assert.strictEqual((await a).size, 2); });
prueba('si la escucha falla, responde con getDocs y la próxima vez reintenta', async () => { const { e, C } = montar(true); const a = C.leer(); e.err(new Error('permission-denied')); assert.strictEqual((await a).size, 1); assert.strictEqual(e.gets, 1); const b = C.leer(); assert.strictEqual(e.subs, 2); e.cb(snap([doc('1'), doc('2')])); assert.strictEqual((await b).size, 2); });
(async () => { for (const [n, fn] of pruebas) { try { await fn(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } } console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0); })();
