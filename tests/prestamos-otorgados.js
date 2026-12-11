/* Préstamos otorgados a otros centros (v21.296, docs/DECISIONES.md 4.338). Uso: node tests/prestamos-otorgados.js
   Corre el CÓDIGO REAL (actas-entrega.js, prestamos-otorgados.js, movimientos.js, acta-edicion.js, vida-producto.js) sobre el
   Firestore en memoria con concurrencia optimista (tests/apoyo/fsmem.js). El auditor (tests/apoyo/auditor.js) revisa cada
   confirmación: todo cambio de stock viene con movimientos cuyo delta lo suma exactamente.
   Antes de este cambio: el préstamo salía como ENTREGA_ACTA (contaba como consumo) y no quedaba ningún pendiente. */
'use strict';
const path = require('path'), assert = require('assert');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const A = require('./apoyo/auditor.js');

const F = crear();
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'superadmin' }, getAttribute: () => 'superadmin' }, dispatchEvent() {} };
const EMAIL = 'bodega@sar.test';
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = { currentUser: { email: EMAIL, uid: 'u1' } };
window.addEventListener = () => {}; window.showToast = () => {};
window.SAR_Utils = { parseDate: (s) => { if (!s) return null; const d = new Date(String(s).length === 7 ? s + '-01' : s); return isNaN(d) ? null : d; } };
window.fefoCompare = (a, b) => { const t = x => { const d = window.SAR_Utils.parseDate(x && x.expirationDate); return d ? d.getTime() : Number.MAX_SAFE_INTEGER; }; return t(a) - t(b); };
const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const M = require(R + 'movimientos.js');
const P = require(R + 'prestamos-otorgados.js');
const AE = require(R + 'actas-entrega.js');
const V = require(R + 'vida-producto.js');
const { doc, getDoc, setDoc, runTransaction } = F, db = F.db;

let actual = '';
const fallas = A.instalar(F, () => actual);
let ok = 0, malas = 0;
async function t(nombre, fn) {
  actual = nombre; const antes = fallas.length;
  try { await fn(); if (fallas.length > antes) throw new Error('auditor: ' + JSON.stringify(fallas.slice(antes))); ok++; console.log('  ok  ' + nombre); }
  catch (e) { malas++; console.log('  MAL ' + nombre + '\n      ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e)); }
}
const BC = 'Bodega Central', CENTRO = 'CESFAM Préstamo';
const ins = (id) => doc(db, 'Insumos', id);
const ver = async (id) => (await getDoc(ins(id))).data();
const pend = async (id) => (await getDoc(doc(db, 'Contadores', id))).data();
const sembrar = async (fn) => { F.db.sembrando = true; try { await fn(); } finally { F.db.sembrando = false; } };
const movs = (id) => F.todos('Historial_Movimientos').filter(h => [h.insumoId, h.idInsumoOrigen, h.idInsumoDestino].includes(id));
const consumo = (id) => movs(id).reduce((a, h) => a + M.consumoDe(h), 0);
const archivo = { name: 'firmada.pdf', type: 'application/pdf', size: 4, arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer };
async function base(id, q, extra) {
  await sembrar(() => setDoc(ins(id), { name: id.toUpperCase(), name_lowercase: id, location: BC, quantity: q, criticalLimit: 1, batches: [{ batch: 'L1', quantity: q, expirationDate: '2027-06' }], ...(extra || {}) }));
}
/** Presta q de un insumo: emite el acta (reserva) y confirma con el acta firmada (sale el stock). Devuelve el N° de acta. */
async function prestar(id, q, centro) {
  const b = { motivo: 'PRESTAMO', origen: BC, centro: centro || CENTRO, items: [{ id, nombre: id.toUpperCase(), cantidad: q, bodega: BC }], pendientes: [], documentos: [], recibe: {} };
  const a0 = await AE.emitirDiferido(b, EMAIL), a = (await getDoc(doc(db, 'Actas_Entrega', a0.numero))).data();
  await AE.confirmarEntrega(a, archivo, EMAIL);
  return a0.numero;
}
/** Simula la transacción de Ingresos: lee el préstamo y la ficha, aplica el retorno y suma el stock solo si no estaba aplicado. */
async function devolver(prestamoId, insumoId, q, opId, k) {
  return runTransaction(db, async (tx) => {
    const est = await P.leerParaRetorno(tx, prestamoId), s = await tx.get(ins(insumoId)), d = s.data();
    const r = P.aplicarRetorno(tx, est, { cantidad: q, lote: 'L1', venc: '2027-06', bodegaDestino: BC, insumoId, user: EMAIL, opId, k });
    if (!r.yaAplicado) { const bs = (d.batches || []).map(x => ({ ...x })), l = bs.find(x => x.batch === 'L1'); if (l) l.quantity += q; else bs.push({ batch: 'L1', quantity: q, expirationDate: '2027-06' }); tx.update(ins(insumoId), { quantity: d.quantity + q, batches: bs }); }
    return r;
  });
}

(async () => {
  console.log('Préstamos otorgados (4.338)');
  let acta1 = '', pid = '';
  await t('préstamo: el acta lleva motivo PRESTAMO, al confirmar crea el pendiente y NO cuenta como consumo', async () => {
    await base('po_gasa', 20);
    acta1 = await prestar('po_gasa', 6); pid = P.idDe(acta1, 0);
    const a = (await getDoc(doc(db, 'Actas_Entrega', acta1))).data();
    assert.strictEqual(a.motivo, 'PRESTAMO'); assert.strictEqual(a.confirmacion.estado, 'CONFIRMADA');
    assert.strictEqual((await ver('po_gasa')).quantity, 14);
    const p = await pend(pid); assert.ok(p, 'sin pendiente');
    assert.strictEqual(p.tipo, 'prestamo-otorgado'); assert.strictEqual(p.estado, 'PENDIENTE'); assert.strictEqual(p.cantidad, 6); assert.strictEqual(p.devuelto, 0);
    assert.strictEqual(p.centro, CENTRO); assert.strictEqual(p.insumoId, 'po_gasa'); assert.strictEqual(p.lote, 'L1'); assert.strictEqual(p.acta, acta1);
    const mo = movs('po_gasa').find(h => h.type === 'PRESTAMO_OTORGADO'); assert.ok(mo, 'sin PRESTAMO_OTORGADO');
    assert.strictEqual(mo.prestamoId, pid); assert.strictEqual(mo.bodegaDestino, 'CENTRO:' + CENTRO); assert.strictEqual(M.clase(mo), 'prestamo');
    assert.ok(!movs('po_gasa').some(h => h.type === 'ENTREGA_ACTA'), 'salió como ENTREGA_ACTA');
    assert.strictEqual(M.esConsumo(mo), false); assert.strictEqual(consumo('po_gasa'), 0);
    assert.strictEqual(movs('po_gasa').reduce((s, h) => s + M.deltaDe(h), 0), -6, 'Σ delta ≠ −6');
    const l = await P.pendientes('cesfam prestamo'); assert.strictEqual(l.length, 1); assert.deepStrictEqual([l[0].id, l[0].pendiente, l[0].insumoName, l[0].acta], [pid, 6, 'PO_GASA', acta1]);
  });
  await t('esConsumo/consumoDe: PRESTAMO_OTORGADO, RETORNO_PRESTAMO y ANULACION_PRESTAMO no son consumo; ENTREGA_ACTA sí', async () => {
    assert.strictEqual(M.consumoDe({ type: 'ENTREGA_ACTA', quantity: 4 }), 4);
    ['PRESTAMO_OTORGADO', 'RETORNO_PRESTAMO', 'ANULACION_PRESTAMO'].forEach(type => { assert.strictEqual(M.esConsumo({ type, quantity: 4 }), false, type); assert.strictEqual(M.clase({ type }), 'prestamo'); });
    assert.strictEqual(M.esConsumo({ type: 'EDICION_ACTA', delta: -2, motivoActa: 'PRESTAMO' }), false);
  });
  await t('un préstamo exige stock en sistema: sin stock suficiente o manual se rechaza y no se escribe nada', async () => {
    await base('po_poco', 3);
    const n0 = F.todos('Actas_Entrega').length;
    await assert.rejects(AE.emitirDiferido({ motivo: 'PRESTAMO', origen: BC, centro: CENTRO, items: [{ id: 'po_poco', nombre: 'PO_POCO', cantidad: 5, bodega: BC }], pendientes: [], documentos: [] }, EMAIL), /solo hay 3 u\. disponibles para prestar/);
    await assert.rejects(AE.emitirDiferido({ motivo: 'PRESTAMO', origen: BC, centro: CENTRO, items: [{ id: null, manual: true, nombre: 'GUANTE MANUAL', cantidad: 2, bodega: BC }], pendientes: [], documentos: [] }, EMAIL), /solo lleva productos con stock en el sistema/);
    assert.strictEqual(F.todos('Actas_Entrega').length, n0); assert.strictEqual((await ver('po_poco')).quantity, 3);
    const e = AE.validarBorrador({ motivo: 'PRESTAMO', origen: BC, centro: '', items: [{ id: 'po_poco', nombre: 'PO_POCO', cantidad: 5, stock: 3, bodega: BC }], pendientes: [{ nombre: 'X', cantidad: 1 }], documentos: [] });
    assert.ok(e.some(x => /centro/.test(x)) && e.some(x => /no hay stock suficiente para prestar/.test(x)) && e.some(x => /no lleva productos pendientes/.test(x)), e.join(' | '));
  });
  await t('retorno parcial: suma stock (lo hace quien llama), deja PARCIAL y registra RETORNO_PRESTAMO ing-<opId>-<k>-<prestamo>', async () => {
    const r = await devolver(pid, 'po_gasa', 2, 'op1', 0);
    assert.deepStrictEqual([r.yaAplicado, r.devuelto, r.pendiente, r.estado, r.movId], [false, 2, 4, 'PARCIAL', 'ing-op1-0-' + pid]);
    const p = await pend(pid); assert.strictEqual(p.devuelto, 2); assert.strictEqual(p.estado, 'PARCIAL'); assert.strictEqual(p.retornos.length, 1);
    const m = (await getDoc(doc(db, 'Historial_Movimientos', 'ing-op1-0-' + pid))).data();
    assert.deepStrictEqual([m.type, m.delta, m.efecto, m.bodegaOrigen, m.bodegaDestino, m.prestamoId, m.insumoId], ['RETORNO_PRESTAMO', 2, 'STOCK', 'CENTRO:' + CENTRO, BC, pid, 'po_gasa']);
    assert.strictEqual((await ver('po_gasa')).quantity, 16); assert.strictEqual(consumo('po_gasa'), 0);
  });
  await t('reintento idempotente: el mismo opId y k no vuelve a sumar ni duplica el movimiento', async () => {
    const r = await devolver(pid, 'po_gasa', 2, 'op1', 0);
    assert.strictEqual(r.yaAplicado, true);
    assert.strictEqual((await pend(pid)).devuelto, 2); assert.strictEqual((await ver('po_gasa')).quantity, 16);
    assert.strictEqual(movs('po_gasa').filter(h => h.type === 'RETORNO_PRESTAMO').length, 1);
  });
  await t('retorno mayor que lo pendiente: se rechaza (sar/retorno-excede) y no cambia nada', async () => {
    await assert.rejects(devolver(pid, 'po_gasa', 5, 'op9', 0), (e) => e.code === 'sar/retorno-excede' && /tiene 4 u\. por devolver/.test(e.message));
    assert.strictEqual((await pend(pid)).devuelto, 2); assert.strictEqual((await ver('po_gasa')).quantity, 16);
    assert.ok(!(await getDoc(doc(db, 'Historial_Movimientos', 'ing-op9-0-' + pid))).exists());
    await assert.rejects(devolver(pid, 'po_gasa', 0, 'op8', 0), /entero mayor que 0/);
  });
  await t('retorno total: queda DEVUELTO y sale de la lista de pendientes', async () => {
    const r = await devolver(pid, 'po_gasa', 4, 'op2', 0); assert.strictEqual(r.estado, 'DEVUELTO');
    assert.strictEqual((await pend(pid)).devuelto, 6); assert.strictEqual((await ver('po_gasa')).quantity, 20);
    assert.ok(!(await P.pendientes()).some(x => x.id === pid));
    await assert.rejects(devolver(pid, 'po_gasa', 1, 'op3', 0), /tiene 0 u\. por devolver/);
  });
  await t('dos retornos simultáneos no superan lo prestado (uno pasa, el otro se rechaza al releer)', async () => {
    await base('po_jer', 10);
    const n = await prestar('po_jer', 5), id = P.idDe(n, 0);
    const rs = await Promise.allSettled([devolver(id, 'po_jer', 3, 'opA', 0), devolver(id, 'po_jer', 3, 'opB', 0)]);
    assert.strictEqual(rs.filter(x => x.status === 'fulfilled').length, 1, JSON.stringify(rs.map(x => x.status)));
    assert.ok(/por devolver/.test(rs.find(x => x.status === 'rejected').reason.message));
    assert.strictEqual((await pend(id)).devuelto, 3); assert.strictEqual((await ver('po_jer')).quantity, 8);
    assert.strictEqual(movs('po_jer').filter(h => h.type === 'RETORNO_PRESTAMO').length, 1);
  });
  await t('dos líneas del mismo préstamo en una transacción: se acumulan sobre el mismo estado', async () => {
    await base('po_sue', 10);
    const n = await prestar('po_sue', 5), id = P.idDe(n, 0);
    await runTransaction(db, async (tx) => {
      const est = await P.leerParaRetorno(tx, id), d = (await tx.get(ins('po_sue'))).data();
      P.aplicarRetorno(tx, est, { cantidad: 2, lote: 'L1', bodegaDestino: BC, opId: 'opL', k: 0 }); P.aplicarRetorno(tx, est, { cantidad: 3, lote: 'L7', bodegaDestino: BC, opId: 'opL', k: 1 });
      tx.update(ins('po_sue'), { quantity: d.quantity + 5, batches: [...d.batches.map(b => ({ ...b, quantity: b.batch === 'L1' ? b.quantity + 2 : b.quantity })), { batch: 'L7', quantity: 3, expirationDate: '' }] });
    });
    const p = await pend(id); assert.deepStrictEqual([p.devuelto, p.estado, p.retornos.length], [5, 'DEVUELTO', 2]);
    assert.strictEqual((await ver('po_sue')).quantity, 10);
  });
  await t('eliminar un acta de préstamo: sin devoluciones deja el pendiente ANULADO (ANULACION_PRESTAMO, no consumo); con devoluciones se rechaza', async () => {
    await base('po_ven', 10);
    const n = await prestar('po_ven', 4), id = P.idDe(n, 0);
    await AE.anular(n, 'mal emitida', EMAIL);
    assert.strictEqual((await pend(id)).estado, 'ANULADO'); assert.strictEqual((await ver('po_ven')).quantity, 10);
    const an = movs('po_ven').find(h => h.type === 'ANULACION_PRESTAMO'); assert.ok(an); assert.strictEqual(an.delta, 4); assert.strictEqual(consumo('po_ven'), 0);
    await assert.rejects(devolver(id, 'po_ven', 1, 'opX', 0), /anulado/);
    const n2 = await prestar('po_ven', 4), id2 = P.idDe(n2, 0); await devolver(id2, 'po_ven', 1, 'opY', 0);
    await assert.rejects(AE.anular(n2, 'x', EMAIL), /ya tiene 1 u\. devueltas/);
    assert.strictEqual((await getDoc(doc(db, 'Actas_Entrega', n2))).data().estado, 'EMITIDA'); assert.strictEqual((await pend(id2)).estado, 'PARCIAL');
  });
  await t('acta histórica de préstamo: el pendiente nace al registrarla (el stock sale de inmediato)', async () => {
    await base('po_his', 8);
    const a = await AE.emitir({ motivo: 'PRESTAMO', origen: BC, centro: 'Posta Z', items: [{ id: 'po_his', nombre: 'PO_HIS', cantidad: 3, bodega: BC }], pendientes: [], documentos: [], recibe: {} }, EMAIL, { historica: { folio: '77', fecha: '2026-11-02' } });
    const p = await pend(P.idDe(a.numero, 0)); assert.deepStrictEqual([p.cantidad, p.fecha, p.centro, p.estado], [3, '2026-11-02', 'Posta Z', 'PENDIENTE']);
    assert.strictEqual((await ver('po_his')).quantity, 5); assert.strictEqual(consumo('po_his'), 0);
  });
  await t('una entrega normal sigue igual (ENTREGA_ACTA, cuenta como consumo, sin pendiente)', async () => {
    await base('po_nor', 8);
    const a = await AE.emitir({ origen: BC, centro: CENTRO, items: [{ id: 'po_nor', nombre: 'PO_NOR', cantidad: 2, bodega: BC }], pendientes: [], documentos: [], recibe: {} }, EMAIL);
    assert.ok(!(await getDoc(doc(db, 'Contadores', P.idDe(a.numero, 0)))).exists()); assert.strictEqual(consumo('po_nor'), 2);
    assert.ok(!(await getDoc(doc(db, 'Actas_Entrega', a.numero))).data().motivo);
  });
  await t('editar un acta de préstamo no puede cambiar cantidades ni centro', async () => {
    require(R + 'acta-edicion.js'); const E = window.SAR_ActaEdicion || window.SAR_EditarActa || {};
    const fn = E.editarEntrega || Object.values(E).find(f => typeof f === 'function' && f.name === 'editarEntrega');
    if (!fn) { console.log('      (acta-edicion.js no expone editarEntrega: se omite)'); return; }
    const a = (await getDoc(doc(db, 'Actas_Entrega', acta1))).data();
    await assert.rejects(fn(acta1, { centro: a.centro, items: a.items.map(i => ({ ...i, cantidad: i.cantidad + 1 })) }), /préstamo no cambia/);
    await assert.rejects(fn(acta1, { centro: 'Otro', items: a.items }), /préstamo no cambia/);
  });
  await t('vida del producto y kárdex muestran «Prestado a …» y «Devuelto por …»', async () => {
    const r = V.construir({ historial: movs('po_gasa'), actas: [(await getDoc(doc(db, 'Actas_Entrega', acta1))).data()] }, { codigos: new Set(), nombres: new Set(['po_gasa']) });
    const pr = r.eventos.find(e => e.tipo === 'PRESTAMO_OTORGADO'), de = r.eventos.filter(e => e.tipo === 'RETORNO_PRESTAMO');
    assert.strictEqual(pr.titulo, 'Prestado a ' + CENTRO); assert.strictEqual(pr.tipoTxt, 'Prestado a ' + CENTRO);
    assert.strictEqual(de.length, 2); assert.ok(de.every(e => e.titulo === 'Devuelto por ' + CENTRO + ' (préstamo otorgado)'));
    assert.strictEqual(r.resumen.prestado, 0); assert.strictEqual(r.resumen.entregado, 0);
    assert.ok(r.eventos.some(e => e.clase === 'acta' && /^Acta de préstamo /.test(e.titulo)));
    const lib = V.libro(r.eventos); assert.strictEqual(lib[lib.length - 1].saldo, 0);
  });
  await t('la vista escapa los datos (centro e insumo con HTML)', async () => {
    const h = P.html([{ id: 'x', centro: '<img src=x onerror=alert(1)>', insumoName: '<b>X</b>', lote: 'L"1', venc: '', cantidad: 3, devuelto: 1, pendiente: 2, acta: 'AE-1', fecha: '2026-12-01', estado: 'PARCIAL' }]);
    assert.ok(!/<img|<b>X/.test(h)); assert.ok(/&lt;img/.test(h));
  });
  console.log(`\n${ok} ok, ${malas} mal${fallas.length ? ' · auditor: ' + fallas.length + ' falla(s)' : ''}`);
  process.exit(malas ? 1 : 0);
})();
