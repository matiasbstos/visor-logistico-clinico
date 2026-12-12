/* 4.345 Recibir otra guía con la OC cerrada (v21.308). Uso: node tests/oc-guia-adicional.js
   Corre el CÓDIGO REAL de seguimiento-oc.js (recepcionConStock) sobre Firestore en memoria (tests/apoyo/fsmem.js):
   una guía que llega después de cerrar la orden suma stock una sola vez, el reintento no duplica, la orden sigue
   cerrada y lo recibido de más queda registrado (recepción, bitácora y discrepancia «Llegó de más»). */
'use strict';
const path = require('path'), assert = require('assert');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');

const F = crear();
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'operador' }, getAttribute: () => 'operador' }, dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = { currentUser: { email: 'op@sar.cl', uid: 'u1' } };
window.addEventListener = () => {}; window.showToast = () => {}; window.showAlertCenter = () => {};
const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
require(R + 'movimientos.js');
const SO = require(R + 'seguimiento-oc.js');
const { doc, getDoc, setDoc } = F, db = F.db;

let n = 0, mal = 0;
async function t(nombre, fn) { try { await fn(); n++; console.log('ok  ' + nombre); } catch (e) { mal++; console.log('MAL ' + nombre + '\n    ' + (e && e.stack || e)); } }

(async () => {
  const N = 'JERINGA 10 ML', BC = 'Bodega Central', ID = 'oc-gad';
  const leerOC = async () => ({ id: ID, ...(await getDoc(doc(db, 'Seguimiento_OC', ID))).data() });
  const stock = () => F.todos('Insumos').filter(i => i.name === N).reduce((a, i) => a + (Number(i.quantity) || 0), 0);
  const movs = () => F.todos('Historial_Movimientos').filter(h => h.type === 'INGRESO_OC' && h.ocId === ID);
  const eventos = () => F.todos('Seguimiento_OC/' + ID + '/Eventos');
  const base = { key: 'SAR', incidencias: [], hora: '10:00', fecha: '2026-12-11', ingresaStock: true, central: BC, texto: 'x', titulo: 'x', notificar: false };

  // Orden recibida completa en 4 guías y cerrada a mano
  await setDoc(doc(db, 'Seguimiento_OC', ID), { numeroOC: '1298355-77-SE26', proveedor: 'PROV', columnas: [{ key: 'SAR', centro: 'SAR', memo: '1' }], lineas: [{ descripcion: N, dist: { SAR: 100 }, recibido: {}, ingresado: {}, entregado: {} }], recepciones: [], cerrada: true });
  for (const [k, g] of ['G1', 'G2', 'G3', 'G4'].entries()) await SO.recepcionConStock(await leerOC(), { ...base, det: [{ i: 0, cantidad: 25, insumoName: N, lote: 'L' + k, vence: '2027-06' }], recId: 'REC-2026-0010' + k, guia: g });

  await t('la guía adicional con la orden cerrada suma stock una vez y la orden sigue cerrada', async () => {
    assert.strictEqual(stock(), 100);
    await SO.recepcionConStock(await leerOC(), { ...base, adicional: true, det: [{ i: 0, cantidad: 30, insumoName: N, lote: 'L9', vence: '2027-08' }], recId: 'REC-2026-00200', guia: 'G5' });
    assert.strictEqual(stock(), 130);
    assert.strictEqual(movs().filter(h => h.recId === 'REC-2026-00200').length, 1);
    const oc = await leerOC();
    assert.strictEqual(oc.cerrada, true, 'la orden debe seguir cerrada');
    assert.strictEqual(SO.estadoPlazo(oc).codigo, 'CERRADA');
    const rec = oc.recepciones.find(r => r.recId === 'REC-2026-00200');
    assert.ok(rec && rec.adicional && rec.guia === 'G5' && rec.conOrden === 'cerrada');
  });

  await t('el reintento con la misma guía no duplica (mismo REC o REC nuevo)', async () => {
    await SO.recepcionConStock(await leerOC(), { ...base, adicional: true, det: [{ i: 0, cantidad: 30, insumoName: N, lote: 'L9', vence: '2027-08' }], recId: 'REC-2026-00200', guia: 'G5' });
    await assert.rejects(SO.recepcionConStock(await leerOC(), { ...base, adicional: true, det: [{ i: 0, cantidad: 30, insumoName: N, lote: 'L9', vence: '2027-08' }], recId: 'REC-2026-00201', guia: 'G5' }), /ya se recibió/);
    assert.strictEqual(stock(), 130);
    assert.strictEqual(movs().reduce((a, h) => a + h.delta, 0), 130, 'libro = stock');
    const oc = await leerOC();
    assert.strictEqual(oc.recepciones.length, 5);
    assert.strictEqual(oc.lineas[0].recibido.SAR, 130);
    assert.strictEqual(eventos().filter(e => e.guiaAdicional).length, 1);
  });

  await t('lo recibido de más queda registrado y visible (recepción, bitácora y discrepancia)', async () => {
    const oc = await leerOC(), rec = oc.recepciones.find(r => r.recId === 'REC-2026-00200');
    assert.deepStrictEqual(rec.deMas.map(x => [x.pedido, x.recibidoAntes, x.llega, x.deMas]), [[100, 100, 30, 30]]);
    const ev = eventos().find(e => e.guiaAdicional);
    assert.ok(/^Guía N° G5 recibida con la orden cerrada/.test(ev.texto), ev.texto);
    assert.ok(/Recibido de más: JERINGA 10 ML \+30 u\./.test(ev.texto), ev.texto);
    assert.ok(SO.discrepancias({ ...oc, cerrada: false }).some(d => d.tipo === 'exceso' && /recibido 130/.test(d.texto)));
  });

  await t('sin guía adicional, la recepción normal sigue bloqueando lo que supera lo pendiente', async () => {
    await assert.rejects(SO.recepcionConStock(await leerOC(), { ...base, det: [{ i: 0, cantidad: 5, insumoName: N }], recId: 'REC-2026-00300', guia: 'G6' }), /solo quedan 0/);
    assert.strictEqual(stock(), 130);
  });

  console.log(`\n${n} ok, ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
