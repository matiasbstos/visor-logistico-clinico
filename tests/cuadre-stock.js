/* Cuadre de stock contra el historial (v21.281, PR «Seguridad del historial y errores de stock»). Uso: node tests/cuadre-stock.js
   Corre el CÓDIGO REAL (funciones y callbacks de transacción extraídos de script.js, y los módulos prestamos-otros-centros.js y
   editar-ingreso.js) sobre un Firestore en memoria con concurrencia optimista (tests/apoyo/fsmem.js, de B.A.).
   El auditor (tests/apoyo/auditor.js) revisa CADA confirmación: todo cambio de `quantity` en Insumos debe venir, en la misma
   confirmación, con movimientos cuyo `delta` sume exactamente ese cambio. Además: carreras (dos a la vez) y reintentos. */
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const A = require('./apoyo/auditor.js');
const { extraer } = require('./apoyo/extraer.js');

// ---------- entorno de navegador mínimo ----------
const F = crear();
globalThis.window = globalThis;
const inputs = { real: [], obs: [] };
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, body: { dataset: {}, getAttribute: () => 'superadmin' },
  querySelectorAll: (s) => /op-recibido/.test(s) ? inputs.real : /op-obs/.test(s) ? inputs.obs : [], dispatchEvent() {} };
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
const EMAIL = 'ba@sar.cl';
const auth = { currentUser: { email: EMAIL, uid: 'u1' } };
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = auth;
window.addEventListener = () => {};
window.showToast = () => {}; window.showAlertCenter = () => {};
window.SAR_Utils = { parseDate: (s) => { if (!s) return null; const d = new Date(String(s).length === 7 ? s + '-01' : s); return isNaN(d) ? null : d; } };
window.fefoCompare = (a, b) => { const t = x => { const d = window.SAR_Utils.parseDate(x && x.expirationDate); return d ? d.getTime() : Number.MAX_SAFE_INTEGER; }; return t(a) - t(b); };
let pend = []; const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const S = fs.readFileSync(R + 'script.js', 'utf8');
const V = require(R + 'vida-producto.js');
const { doc, collection, runTransaction, writeBatch, serverTimestamp, increment, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy } = F;
const db = F.db;
const LIBRES = { doc, collection, runTransaction, writeBatch, serverTimestamp, increment, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy, db, auth, window, document, navigator, localStorage };
/** Evalúa el texto extraído de script.js con las funciones de Firestore en memoria y las variables libres que se le pasen. */
function cargar(marca, extra) {
  let t = extraer(S, marca).replace(/^export /, '').replace(/^window\.[\w$]+ = /, '');
  const vars = { ...LIBRES, ...(extra || {}) };
  return new Function(...Object.keys(vars), 'return (' + t + ')')(...Object.values(vars));
}
/** Callback de transacción embebido en un manejador: se extrae desde `marca` (que empieza en «async (tx) =>») y se corre con sus variables. */
function callback(marca, vars) {
  const t = extraer(S, marca);
  const v = { ...LIBRES, ...vars };
  return new Function(...Object.keys(v), 'return (' + t + ')')(...Object.values(v));
}

window.escapeHTML = cargar('window.escapeHTML = function');
window.SAR_celdaSegura = cargar('window.SAR_celdaSegura = function');
window.SAR_lotesAjuste = cargar('window.SAR_lotesAjuste = function');
window.ejecutarAjusteDirecto = cargar('window.ejecutarAjusteDirecto = async function');
const updateInventoryWithAudit = cargar('export async function updateInventoryWithAudit');
const aplicarIngresoProveedor = cargar('async function aplicarIngresoProveedor', { insumosDataCache: undefined });
const tomaCatalogCache = [];
const TOMA_PEND = 'sar-toma-pendientes';
const tomaPend = () => { try { return JSON.parse(localStorage.getItem(TOMA_PEND) || '[]'); } catch (e) { return []; } };
const tomaPendGuardar = (l) => localStorage.setItem(TOMA_PEND, JSON.stringify(l));
const tomaRegistro = cargar('async function tomaRegistro');
const syncToFirestore = cargar('async function syncToFirestore', { tomaRegistro, tomaCatalogCache, tomaPend, tomaPendGuardar });
require(R + 'prestamos-otros-centros.js'); const P = window.SAR_Prestamos;
const EI = require(R + 'editar-ingreso.js');

// ---------- utilidades ----------
let flujo = ''; const fallas = A.instalar(F, () => flujo);
const ins = (id) => doc(db, 'Insumos', id);
const ver = async (id) => { const s = await getDoc(ins(id)); return s.exists() ? s.data() : null; };
const sumaLotes = (d) => (d && d.batches || []).reduce((t, b) => t + (Number(b.quantity) || 0), 0);
const sembrar = async (fn) => { F.db.sembrando = true; try { return await fn(); } finally { F.db.sembrando = false; } };
const base = (id, q, extra) => sembrar(() => setDoc(ins(id), { name: id.toUpperCase(), name_lowercase: id, location: 'Bodega Central', quantity: q, batches: [{ batch: 'L1', quantity: Number(q) || 0, expirationDate: '2027-06' }], ...(extra || {}) }));
const movsDe = (id) => F.todos('Historial_Movimientos').filter(h => [h.insumoId, h.idInsumoOrigen, h.idInsumoDestino].includes(id));
const libro = (id) => movsDe(id).reduce((t, h) => t + V.deltaDe(h), 0);
let n = 0, mal = 0;
async function t(nombre, fn) {
  flujo = nombre; const antes = fallas.length;
  try { await fn(); const nuevas = fallas.slice(antes); if (nuevas.length) throw new Error('descuadre por confirmación: ' + JSON.stringify(nuevas)); n++; console.log('OK    ' + nombre); }
  catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.message)); }
}
const rechaza = async (p, re) => { try { await p; } catch (e) { if (re && !re.test(e.message)) throw new Error('rechazo con otro mensaje: ' + e.message); return e; } throw new Error('se esperaba rechazo'); };
const sinTick = () => new Promise(r => setImmediate(r));

(async () => {
  // ================= 1. XSS y celdas =================
  await t('escapeHTML: siempre texto (número, objeto, null)', async () => {
    assert.strictEqual(window.escapeHTML(5), '5'); assert.strictEqual(window.escapeHTML(null), ''); assert.strictEqual(window.escapeHTML(undefined), '');
    assert.strictEqual(window.escapeHTML(['<img src=x onerror=alert(1)>']), '&lt;img src=x onerror=alert(1)&gt;');
    assert.strictEqual(window.escapeHTML({ toString: () => '"><script>' }), '&quot;&gt;&lt;script&gt;');
  });
  await t('CSV/Excel: = + - @ neutralizados; números intactos', async () => {
    const c = window.SAR_celdaSegura; assert.strictEqual(c('=HYPERLINK("x")'), "'=HYPERLINK(\"x\")"); assert.strictEqual(c('@SUM(A1)'), "'@SUM(A1)"); assert.strictEqual(c('+1'), "'+1"); assert.strictEqual(c(-5), -5); assert.strictEqual(c('Gasa'), 'Gasa');
    const sc = fs.readFileSync(R + 'saldos-contables.js', 'utf8'); assert.strictEqual((sc.match(/neutraliza fórmulas/g) || []).length, 3);
  });
  await t('Historial: sin onclick con datos del movimiento y tipo escapado', async () => {
    const tramo = extraer(S, 'function renderHistorial(data)');
    assert.ok(!/onclick=/.test(tramo), 'quedó un onclick'); assert.ok(/escapeHTML\(typeText\)/.test(tramo)); assert.ok(/Number\(m\.quantity\) \|\| 0/.test(tramo)); assert.ok(/String\(m\.type \|\| m\.tipo/.test(tramo));
  });

  // ================= #1 Recepción física de bandeja =================
  const recepcion = (vars) => callback('async (transaction) => {\n                    const snap = await transaction.get(docRef);\n                    if (!snap.exists()) throw new Error("La bandeja no existe.");\n                    // v21.281 (B.A. #1)', vars);
  await t('#1 recepción física: dos confirmaciones (pestañas) suman una sola vez', async () => {
    await base('b1', 20); await setDoc(doc(db, 'Bandejas_Turno', 'B9'), { estado: 'EN_RECEPCION' });
    const vars = () => ({ docRef: doc(db, 'Bandejas_Turno', 'B9'), docIdsMap: { b1: 'b1' }, stockARetornar: [{ nombre: 'B1', cantidad: 5 }], mermasExtras: [], docId: 'B9xxxxxxxx' });
    const r = await Promise.allSettled([runTransaction(db, recepcion(vars())), runTransaction(db, recepcion(vars()))]);
    assert.strictEqual(r.filter(x => x.status === 'fulfilled').length, 1); assert.ok(/ya fue recibida/.test(r.find(x => x.status === 'rejected').reason.message));
    await rechaza(runTransaction(db, recepcion(vars())), /ya fue recibida/);
    const d = await ver('b1'); assert.strictEqual(d.quantity, 25); assert.strictEqual(sumaLotes(d), 25); assert.strictEqual(libro('b1'), 5);
  });

  // ================= #2 Editar insumo =================
  await t('#2 editar: si el stock cambió con el formulario abierto, se aborta', async () => {
    await base('e1', 100); const form = await ver('e1');
    await window.ejecutarAjusteDirecto('e1', 100, 'E1', -10, 'salida', null, {});
    await rechaza(updateInventoryWithAudit('e1', { name: 'E1', quantity: form.quantity, unitPrice: 990, location: 'Bodega Central' }, auth.currentUser, { esperado: form.quantity, mov: { base: { insumoName: 'E1' }, user: EMAIL } }), /stock cambió/);
    assert.strictEqual((await ver('e1')).quantity, 90);
  });
  await t('#2 editar: cambio de cantidad deja CAMBIO_CONTROLADO con delta en la misma transacción', async () => {
    await base('e2', 50);
    await updateInventoryWithAudit('e2', { name: 'E2', quantity: 42, batch: 'L1', expirationDate: '2027-06', location: 'Bodega Central' }, auth.currentUser, { esperado: 50, mov: { base: { insumoName: 'E2', codigoSeguimiento: 'CAM-1' }, user: EMAIL } });
    const m = movsDe('e2').find(h => h.type === 'CAMBIO_CONTROLADO'); assert.ok(m); assert.strictEqual(m.delta, -8); assert.strictEqual(libro('e2'), -8);
    assert.strictEqual(F.todos('Historial_Movimientos').filter(h => h.insumoName === 'E2').length, 1, 'quedó más de un movimiento');
  });
  await t('#2 editar: no cambia de bodega con stock (usa Transferencias)', async () => {
    await base('e3', 7); await rechaza(updateInventoryWithAudit('e3', { name: 'E3', location: 'Box' }, auth.currentUser, { esperado: 7, mov: { base: {}, user: EMAIL } }), /Transferencias/);
    await base('e4', 0, { batches: [] }); await updateInventoryWithAudit('e4', { name: 'E4', location: 'Box' }, auth.currentUser, { esperado: 0, mov: { base: { insumoName: 'E4' }, user: EMAIL } });
    assert.strictEqual((await ver('e4')).location, 'Box');
  });

  // ================= #3 Devolución de préstamo =================
  await t('#3 préstamo: dos devoluciones a la vez no pasan del total', async () => {
    await base('p1', 50); await setDoc(doc(db, 'Contadores', 'pr1'), { cantidad: 10, devuelto: 4, estado: 'PENDIENTE' });
    const p = { id: 'pr1', insumoId: 'p1', insumoName: 'P1', batch: 'L1', centro: 'CESFAM Y', cantidad: 10, devuelto: 4 };
    const r = await Promise.all([P.devolver ? P.devolver(p, 4) : null, P.devolver ? P.devolver(p, 4) : null]);
    if (!P.devolver) throw new Error('devolver no está expuesto');
    assert.deepStrictEqual(r.sort(), [false, true]);
    const c = (await getDoc(doc(db, 'Contadores', 'pr1'))).data(); assert.strictEqual(c.devuelto, 8); assert.strictEqual((await ver('p1')).quantity, 46); assert.strictEqual(libro('p1'), -4);
    assert.strictEqual(await P.devolver(p, 2), true); assert.strictEqual((await getDoc(doc(db, 'Contadores', 'pr1'))).data().estado, 'DEVUELTO');
  });

  // ================= #4 Cierre semanal / post-cierre =================
  await t('#4 cierre semanal: catálogo viejo + salida entremedio → queda lo contado, con lotes y delta', async () => {
    await base('w1', 100); const cat = (await ver('w1')).quantity;
    await window.ejecutarAjusteDirecto('w1', 100, 'W1', -10, 'salida', null, {});
    await window.ejecutarAjusteDirecto('w1', cat, 'W1', 0, 'cierre', null, { conteo: 95, motivo: 'Conteo físico (cierre semanal)' });
    const d = await ver('w1'); assert.strictEqual(d.quantity, 95); assert.strictEqual(sumaLotes(d), 95); assert.strictEqual(typeof d.quantity, 'number');
    const m = movsDe('w1').pop(); assert.strictEqual(m.delta, 5); assert.strictEqual(m.insumoId, 'w1'); assert.ok(m.document); assert.strictEqual(m.bodega, 'Bodega Central');
  });
  await t('#4 carrera: el mismo cierre aplicado dos veces deja lo contado (el segundo calcula delta 0)', async () => {
    await base('w2', 30);
    await Promise.all([window.ejecutarAjusteDirecto('w2', 30, 'W2', 0, 'c', null, { conteo: 12 }), window.ejecutarAjusteDirecto('w2', 30, 'W2', 0, 'c', null, { conteo: 12 })]);
    assert.strictEqual((await ver('w2')).quantity, 12); assert.strictEqual(libro('w2'), -18);
  });

  // ================= #5 Borrar un registro de toma =================
  const borrar = (vars) => callback('async (tx) => {\n                                const ya = await tx.get(refDel); if (ya.exists()) return;', vars);
  await t('#5 borrar registro de toma: descuenta en la bodega del conteo, no en otra con el mismo nombre', async () => {
    await sembrar(() => setDoc(ins('a_box'), { name: 'SUERO', name_lowercase: 'suero', location: 'Box', quantity: 5, batches: [{ batch: 'L1', quantity: 5 }] }));
    await sembrar(() => setDoc(ins('z_central'), { name: 'SUERO', name_lowercase: 'suero', location: 'Bodega Central', quantity: 200, batches: [{ batch: 'L1', quantity: 120 }, { batch: 'L2', quantity: 80 }] }));
    const target = { id: 'INV-1', name: 'SUERO', quantity: 5, location: 'Box' };
    const reg = (await tomaRegistro(target.name, target.location)).docs[0];
    const vars = () => ({ refDel: doc(db, 'Historial_Movimientos', 'toma-del-INV-1'), refSuma: doc(db, 'Historial_Movimientos', 'toma-INV-1'), reg, target });
    await Promise.all([runTransaction(db, borrar(vars())), runTransaction(db, borrar(vars()))]);
    assert.strictEqual(await ver('a_box'), null); const c = await ver('z_central'); assert.strictEqual(c.quantity, 200); assert.strictEqual(sumaLotes(c), 200);
    assert.strictEqual(libro('a_box'), -5);
  });

  // ================= #6 Toma idempotente =================
  await t('#6 toma: confirmación con respuesta cortada + reintento suma una sola vez', async () => {
    await base('t1', 0, { batches: [], name: 'T1', name_lowercase: 't1' });
    F.db.cortarRespuesta = true;
    const item = { id: 'INV-20261204-AB12', name: 'T1', quantity: 40, batch: 'L9', expirationDate: '2027-01', location: 'Bodega Central', user: 'contadora@sar.cl' };
    const ok1 = await syncToFirestore(item); assert.strictEqual(ok1, false);
    assert.strictEqual(tomaPend().length, 1); await syncToFirestore(tomaPend()[0], true);
    const d = await ver('t1'); assert.strictEqual(d.quantity, 40); assert.strictEqual(libro('t1'), 40);
    const m = movsDe('t1')[0]; assert.strictEqual(m.user, EMAIL); assert.strictEqual(m.contadoPor, 'contadora@sar.cl');
  });
  await t('#6 toma: el mismo conteo enviado dos veces a la vez', async () => {
    await base('t2', 10, { name: 'T2', name_lowercase: 't2' });
    const item = { id: 'INV-X2', name: 'T2', quantity: 3, batch: 'L1', expirationDate: '2027-06', location: 'Bodega Central', user: EMAIL };
    await Promise.all([syncToFirestore(item), syncToFirestore(item)]);
    assert.strictEqual((await ver('t2')).quantity, 13);
  });

  // ================= #7 Merma y corrección de toma =================
  const merma = (vars) => callback('async (tx) => {\n                    if (snap.empty) { const e = new Error(`No encontré «${medName}»', vars);
  const vMerma = async (nombre, ubic, q) => ({ snap: await tomaRegistro(nombre, ubic), medName: nombre, target: { location: ubic }, ubic, mermadaQty: q, tipoInc: 'Rotura', cod: '', cat: 'General', lote: 'L1', currentUserEmail: EMAIL, detalle: 'x' });
  await t('#7 merma de toma: rechaza si supera el stock; si no hay producto no escribe historial', async () => {
    await base('m1', 50, { name: 'M1', name_lowercase: 'm1', location: 'Box' });
    await rechaza(runTransaction(db, merma(await vMerma('M1', 'Box', 60))), /no se pueden mermar/);
    const h0 = F.todos('Historial_Movimientos').length;
    await rechaza(runTransaction(db, merma(await vMerma('NO EXISTE', 'Box', 1))), /No encontré/);
    assert.strictEqual(F.todos('Historial_Movimientos').length, h0);
    await runTransaction(db, merma(await vMerma('M1', 'Box', 5)));
    assert.strictEqual((await ver('m1')).quantity, 45); assert.strictEqual(libro('m1'), -5);
  });
  const correccion = (vars) => callback('async (tx) => {\n                    if (snap.empty) { if (diffQty !== 0)', vars);
  await t('#7 corrección de toma: no deja stock negativo y registra el delta real', async () => {
    await base('c1', 4, { name: 'C1', name_lowercase: 'c1' });
    const v = async (d) => ({ snap: await tomaRegistro('C1', 'Bodega Central'), diffQty: d, newMed: 'C1', target: { location: 'Bodega Central' }, newUbic: 'Bodega Central', newCat: 'General', currentUserEmail: EMAIL, oldCant: 4, newCant: 4 + d, oldCat: 'General', newLote: 'L1', changes: [], motivo: 'x', auditDetail: 'x' });
    await rechaza(runTransaction(db, correccion(await v(-9))), /no se pueden restar/);
    await runTransaction(db, correccion(await v(-3)));
    assert.strictEqual((await ver('c1')).quantity, 1); assert.strictEqual(libro('c1'), -3);
  });

  // ================= #8 Eliminar producto =================
  const eliminar = (vars) => callback('async (tx) => {\n                                const ref = doc(db, \'Insumos\', docId), sx = await tx.get(ref);', vars);
  await t('#8 eliminar producto: nunca con stock; con 0 se borra y deja movimiento', async () => {
    await base('x1', 37); await rechaza(runTransaction(db, eliminar({ docId: 'x1', itemName: 'X1' })), /Ajuste|Transferencias/);
    assert.strictEqual((await ver('x1')).quantity, 37);
    await base('x2', 0, { batches: [] }); await runTransaction(db, eliminar({ docId: 'x2', itemName: 'X2' })); assert.strictEqual(await ver('x2'), null);
    assert.strictEqual(movsDe('x2').length, 1);
  });

  // ================= #9 AJUSTE_CRITICO e INGRESO_PROVEEDOR =================
  await t('#9 AJUSTE_CRITICO sobre quantity guardada como texto "10" → 7 (número)', async () => {
    await base('s1', '10'); await window.ejecutarAjusteDirecto('s1', 10, 'S1', -3, 'x', null, {});
    const d = await ver('s1'); assert.strictEqual(d.quantity, 7); assert.strictEqual(sumaLotes(d), 7);
  });
  await t('#9 INGRESO_PROVEEDOR: stock y lotes en texto se suman como número; reintento con el mismo id no duplica', async () => {
    await sembrar(() => setDoc(ins('i1'), { name: 'GASA', name_lowercase: 'gasa', location: 'Bodega Central', quantity: '10', batches: [{ batch: 'L1', quantity: '10', expirationDate: '2027-06' }] }));
    window.insumosDataCache = [{ id: 'i1', name: 'GASA', location: 'Bodega Central' }];
    const p = { data: { providerId: 'PROV', purchaseType: 'Compra', destinationId: 'Bodega Central' }, nombreInput: 'GASA', insumoNormalizado: 'gasa', quantity: '5', cleanBatch: 'L1', formattedDate: '2027-06', destinoNombre: 'Bodega Central', categoriaSel: 'General', docNombre: 'F-1' };
    await Promise.all([aplicarIngresoProveedor(p, 'op1'), aplicarIngresoProveedor(p, 'op1')]);
    const d = await ver('i1'); assert.strictEqual(d.quantity, 15); assert.strictEqual(sumaLotes(d), 15); assert.strictEqual(typeof d.batches[0].quantity, 'number'); assert.strictEqual(libro('i1'), 5);
  });

  // ================= #10 Retorno de bandeja del operador =================
  const retorno = (vars) => callback('async (transaction) => {\n                const snap = await transaction.get(docRef);\n                if (!snap.exists()) throw new Error("La bandeja no existe.");\n\n                const data = snap.data();\n                if (data.estado !== \'EN_RECEPCION\')', vars);
  await t('#10 retorno de bandeja (operador): vuelve a los lotes y cuadra', async () => {
    await sembrar(() => setDoc(ins('r1'), { name: 'KETOROLACO', location: 'Bodega Central', quantity: 20, batches: [{ batch: 'A', quantity: 8, expirationDate: '2027-01' }, { batch: 'B', quantity: 12, expirationDate: '2027-09' }] }));
    await setDoc(doc(db, 'Bandejas_Turno', 'BT1'), { estado: 'EN_RECEPCION', identificador: 'B1', medicamentos: [{ nombreInsumo: 'KETOROLACO', cantidadAsignada: 6, cantidadRecibida: 6, cantidadConsumida: 2, cantidadMerma: 0 }] });
    inputs.real = [{ value: '4' }]; inputs.obs = [{ value: '' }];
    const vars = () => ({ docRef: doc(db, 'Bandejas_Turno', 'BT1'), insumoRefs: { KETOROLACO: ins('r1') }, FS: F, safeDb: db, docId: 'BT1' });
    const r = await Promise.allSettled([runTransaction(db, retorno(vars())), runTransaction(db, retorno(vars()))]);
    assert.strictEqual(r.filter(x => x.status === 'fulfilled').length, 1);
    const d = await ver('r1'); assert.strictEqual(d.quantity, 24); assert.strictEqual(sumaLotes(d), 24); assert.strictEqual(libro('r1'), 4);
  });

  // ================= Editar ingreso → CORRECCION_INGRESO =================
  await t('editar ingreso: el original no se toca; dos correcciones seguidas encadenan y cuadran', async () => {
    await sembrar(() => setDoc(ins('g1'), { name: 'GUANTE', location: 'Bodega Central', quantity: 30, batches: [{ batch: 'L1', quantity: 30, expirationDate: '2027-06' }] }));
    await setDoc(doc(db, 'Historial_Movimientos', 'ing-1'), { type: 'INGRESO_PROVEEDOR', insumoName: 'GUANTE', insumoId: 'g1', quantity: 30, delta: 30, batch: 'L1', user: EMAIL });
    const m = { id: 'ing-1', type: 'INGRESO_PROVEEDOR', insumoName: 'GUANTE', insumoId: 'g1', quantity: 30, batch: 'L1' }, insG = { id: 'g1', data: await ver('g1') };
    await EI.guardar(m, insG, { quantity: 25, batch: 'L1', expirationDate: '2027-06' });
    await EI.guardar(m, insG, { quantity: 28, batch: 'L1', expirationDate: '2027-06' });
    const orig = (await getDoc(doc(db, 'Historial_Movimientos', 'ing-1'))).data(); assert.strictEqual(orig.quantity, 30); assert.ok(!orig.editado);
    const c1 = (await getDoc(doc(db, 'Historial_Movimientos', 'corr-ing-1-1'))).data(), c2 = (await getDoc(doc(db, 'Historial_Movimientos', 'corr-ing-1-2'))).data();
    assert.strictEqual(c1.delta, -5); assert.strictEqual(c2.delta, 3); assert.strictEqual(c2.corrige, 'ing-1'); assert.strictEqual(c2.type, 'CORRECCION_INGRESO');
    assert.strictEqual((await ver('g1')).quantity, 28); assert.strictEqual(libro('g1'), 28);
  });
  await t('editar ingreso: dos correcciones a la vez no se pisan (ids fijos corr-<mov>-n)', async () => {
    await sembrar(() => setDoc(ins('g2'), { name: 'GUANTE M', location: 'Bodega Central', quantity: 10, batches: [{ batch: 'L1', quantity: 10, expirationDate: '' }] }));
    await setDoc(doc(db, 'Historial_Movimientos', 'ing-2'), { type: 'INGRESO_PROVEEDOR', insumoName: 'GUANTE M', insumoId: 'g2', quantity: 10, delta: 10, batch: 'L1', user: EMAIL });
    const m = { id: 'ing-2', type: 'INGRESO_PROVEEDOR', insumoName: 'GUANTE M', insumoId: 'g2', quantity: 10, batch: 'L1' }, insG = { id: 'g2', data: await ver('g2') };
    await Promise.all([EI.guardar(m, insG, { quantity: 8, batch: 'L1' }), EI.guardar(m, insG, { quantity: 6, batch: 'L1' })]);
    const cs = F.todos('Historial_Movimientos').filter(h => h.corrige === 'ing-2'); assert.strictEqual(cs.length, 2);
    const ultima = cs.sort((a, b) => a.correccionN - b.correccionN).pop(); assert.strictEqual((await ver('g2')).quantity, ultima.despues.quantity); assert.strictEqual(libro('g2'), (await ver('g2')).quantity);
  });

  // ================= Regla y escritores =================
  await t('firestore.rules: historial sin delete, create con movOk, sin edición de INGRESO_PROVEEDOR', async () => {
    const r = fs.readFileSync(R + 'firestore.rules', 'utf8'), b = r.slice(r.indexOf('match /Historial_Movimientos/{movId}'), r.indexOf('match /informes/'));
    assert.ok(/allow delete: if false;/.test(b)); assert.ok(/allow create: if movOk\(request\.resource\.data\)/.test(b)); assert.ok(/isEnfermero\(\) && tipoEnfermero/.test(b)); assert.ok(/'date' in d && d\.date == request\.time/.test(b)); assert.ok(!/1e10/.test(b)); assert.ok(!/INGRESO_PROVEEDOR/.test(b)); assert.ok(/request\.time/.test(b));
  });
  await t('reinicio total ya no borra Historial_Movimientos', async () => {
    const w = S.slice(S.indexOf('const collectionsToWipe'), S.indexOf('const collectionsToWipe') + 200); assert.ok(!/Historial_Movimientos/.test(w.split('\n')[0]));
  });
  await t('escritores: ninguna fecha del historial en texto (patch-plantillas)', async () => {
    const pp = fs.readFileSync(R + 'patch-plantillas.js', 'utf8'); assert.ok(!/date: new Date\(\)\.toISOString\(\)/.test(pp));
  });

  // ================= cuadre global =================
  await t('cuadre global: Σ delta del historial = Σ stock (todos los productos de estas pruebas)', async () => {
    const ids = F.todos('Insumos').map(i => i.id).concat(['a_box', 'x2']);
    const stock = F.todos('Insumos').reduce((t, i) => t + (Number(i.quantity) || 0), 0);
    // stock inicial sembrado sin movimiento (setDoc de prueba) = stock − libro; se compara la VARIACIÓN contra el libro
    const sembrado = { b1: 20, e1: 100, e2: 50, e3: 7, e4: 0, p1: 50, w1: 100, w2: 30, a_box: 5, z_central: 200, t1: 0, t2: 10, m1: 50, c1: 4, x1: 37, x2: 0, s1: 10, i1: 10, r1: 20, g1: 0, g2: 0 };
    const variacion = stock - Object.values(sembrado).reduce((a, b) => a + b, 0);
    const l = [...new Set(ids)].reduce((t, id) => t + libro(id), 0);
    assert.strictEqual(l, variacion, `libro ${l} vs variación de stock ${variacion}`);
  });

  console.log(`\n${n} ok, ${mal} con falla · reintentos de transacción observados: ${F.db.reintentos || 0}`);
  process.exit(mal ? 1 : 0);
})();
