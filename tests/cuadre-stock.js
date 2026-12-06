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

require(R + 'movimientos.js');   /* 4.325: window.SAR_Mov (registro único de movimiento) */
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
window.SAR_idToma = cargar('window.SAR_idToma = function');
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

  // ================= Revisión de B.A. (scratchpad/ba/pr: regresion, colision, vida, reinicio) =================
  const tomaItem = (id, nombre, q, ubic, lote) => ({ id, name: nombre, quantity: q, batch: lote || 'L1', expirationDate: '2027-06', location: ubic || 'Bodega Central', user: EMAIL });
  const vCorr = async (nombre, d, oldCant) => ({ snap: await tomaRegistro(nombre, 'Bodega Central'), diffQty: d, newMed: nombre, target: { location: 'Bodega Central' }, newUbic: 'Bodega Central', newCat: 'General', currentUserEmail: EMAIL, oldCant, newCant: oldCant + d, oldCat: 'General', newLote: 'L1', changes: [], motivo: 'x', auditDetail: 'x' });
  const borrarReg = async (nombre, ubic, target) => { const reg = (await tomaRegistro(nombre, ubic)).docs[0]; await runTransaction(db, borrar({ refDel: doc(db, 'Historial_Movimientos', 'toma-del-' + target.id), refSuma: doc(db, 'Historial_Movimientos', target.movId || ('toma-' + target.id)), reg, target })); };
  await t('B.A. A: toma 10, corrección a 6 y borrar el registro → vuelve a 50', async () => {
    await base('ta', 50, { name: 'TA', name_lowercase: 'ta' });
    const it = tomaItem('INV-A1', 'TA', 10); await syncToFirestore(it); assert.strictEqual(it.sumado, 10);
    await runTransaction(db, correccion(await vCorr('TA', -4, 10)));
    assert.strictEqual((await ver('ta')).quantity, 56);
    await borrarReg('TA', 'Bodega Central', { id: 'INV-A1', name: 'TA', quantity: 6, location: 'Bodega Central' });   // sesión antigua: sin `sumado`, cantidad ya corregida
    assert.strictEqual((await ver('ta')).quantity, 50); assert.strictEqual(libro('ta'), 0);
  });
  await t('B.A. B: toma 10, merma 3 y borrar el registro → 47 (la merma es pérdida real)', async () => {
    await base('tb', 50, { name: 'TB', name_lowercase: 'tb' });
    const it = tomaItem('INV-B1', 'TB', 10); await syncToFirestore(it);
    await runTransaction(db, merma(await vMerma('TB', 'Bodega Central', 3)));
    assert.strictEqual((await ver('tb')).quantity, 57);
    await borrarReg('TB', 'Bodega Central', { id: 'INV-B1', name: 'TB', quantity: 7, sumado: it.sumado, movId: it.movId, location: 'Bodega Central' });   // la app guarda `sumado` en la sesión
    assert.strictEqual((await ver('tb')).quantity, 47);
  });
  await t('B.A. C/D: editar el precio con la bodega sin location o con otra capitalización no exige Transferencias', async () => {
    await sembrar(() => setDoc(ins('tc'), { name: 'TC', quantity: 5, batches: [{ batch: 'RETORNO', quantity: 5, expirationDate: 'N/A' }], lote: 'RETORNO' }));
    await updateInventoryWithAudit('tc', { name: 'TC', quantity: 5, unitPrice: 990, batch: 'RETORNO', location: 'Bodega Central', ubicacion: 'Bodega Central' }, auth.currentUser, { esperado: 5, mov: { base: { insumoName: 'TC' }, user: EMAIL } });
    await sembrar(() => setDoc(ins('td'), { name: 'TD', location: 'bodega central', quantity: 5, batches: [{ batch: 'L1', quantity: 5, expirationDate: '' }] }));
    await updateInventoryWithAudit('td', { name: 'TD', quantity: 5, unitPrice: 990, batch: 'L1', location: 'Bodega Central' }, auth.currentUser, { esperado: 5, mov: { base: { insumoName: 'TD' }, user: EMAIL } });
    assert.strictEqual((await ver('tc')).unitPrice, 990); assert.strictEqual((await ver('td')).unitPrice, 990);
  });
  await t('B.A. E: editar sin cambio, toma +4, merma de todo y eliminar con 0', async () => {
    await base('te', 20, { name: 'TE', name_lowercase: 'te' });
    await updateInventoryWithAudit('te', { name: 'TE', quantity: 20, unitPrice: 5, batch: 'L1', expirationDate: '2027-06', location: 'Bodega Central' }, auth.currentUser, { esperado: 20, mov: { base: { insumoName: 'TE', batch: 'L1', document: 'EDICION-MANUAL' }, user: EMAIL } });
    await syncToFirestore(tomaItem('INV-E1', 'TE', 4, 'Bodega Central', 'L2'));
    await runTransaction(db, merma(await vMerma('TE', 'Bodega Central', 24)));
    const d = await ver('te'); assert.strictEqual(d.quantity, 0); assert.strictEqual(sumaLotes(d), 0); assert.strictEqual(libro('te'), -20);
    await runTransaction(db, eliminar({ docId: 'te', itemName: 'TE' })); assert.strictEqual(await ver('te'), null);
  });
  await t('B.A. F: cierre con conteo igual al stock no escribe nada (3 veces)', async () => {
    await base('tf', 30); const h0 = F.todos('Historial_Movimientos').length, a0 = F.todos('Auditoria').length;
    for (let i = 0; i < 3; i++) { const r = await window.ejecutarAjusteDirecto('tf', 30, 'TF', 0, 'Cierre', null, { conteo: 30 }); assert.ok(r.sinCambio); }
    assert.strictEqual(F.todos('Historial_Movimientos').length, h0); assert.strictEqual(F.todos('Auditoria').length, a0);
  });
  await t('B.A. G: cierre con reservado: físico = stock + reservado (delta = conteo − reservado − stock)', async () => {
    await base('tg', 10, { reservado: 4, reservas: { 'AE-1': 4 } });
    const r = await window.ejecutarAjusteDirecto('tg', 10, 'TG', 0, 'Cierre', null, { conteo: 14 }); assert.ok(r.sinCambio);
    assert.strictEqual((await ver('tg')).quantity, 10);
    await window.ejecutarAjusteDirecto('tg', 10, 'TG', 0, 'Cierre', null, { conteo: 12 }); assert.strictEqual((await ver('tg')).quantity, 8); assert.strictEqual((await ver('tg')).reservado, 4);
    await rechaza(window.ejecutarAjusteDirecto('tg', 8, 'TG', 0, 'Cierre', null, { conteo: 3 }), /reservadas por actas/);
  });
  await t('B.A. colisión: dos registros con el mismo id antiguo son dos conteos distintos', async () => {
    await base('k1', 0, { batches: [], name: 'SUERO K', name_lowercase: 'suero k' }); await base('k2', 0, { batches: [], name: 'GASA K', name_lowercase: 'gasa k' });
    await syncToFirestore(tomaItem('INV-20261204-7QK2', 'SUERO K', 40)); await syncToFirestore(tomaItem('INV-20261204-7QK2', 'GASA K', 25));
    assert.strictEqual((await ver('k1')).quantity, 40); assert.strictEqual((await ver('k2')).quantity, 25);
    const g = tomaItem('INV-20261204-7QK2', 'GASA K', 25); await syncToFirestore(g); assert.strictEqual((await ver('k2')).quantity, 25, 'el reintento del segundo volvió a sumar');
    const ids = new Set(Array.from({ length: 2000 }, () => window.SAR_idToma())); assert.strictEqual(ids.size, 2000); assert.ok([...ids][0].length >= 4 + 9 + 12);
  });
  await t('B.A. recepción física: también recibe bandejas en estados no cerrados; rechaza las cerradas o anuladas', async () => {
    await base('rb', 10); await setDoc(doc(db, 'Bandejas_Turno', 'BX'), { estado: 'ENVIADA_BODEGA' }); await setDoc(doc(db, 'Bandejas_Turno', 'BY'), { estado: 'ANULADA' });
    const v = (id) => ({ docRef: doc(db, 'Bandejas_Turno', id), docIdsMap: { rb: 'rb' }, stockARetornar: [{ nombre: 'RB', cantidad: 2 }], mermasExtras: [], docId: id + 'xxxxxxxx' });
    await runTransaction(db, recepcion(v('BX'))); await rechaza(runTransaction(db, recepcion(v('BY'))), /anulada|recibida/);
    assert.strictEqual((await ver('rb')).quantity, 12);
  });
  await t('B.A. cierre semanal: el enfermero queda bloqueado con aviso (no puede escribir AJUSTE_CRITICO ni Auditoria)', async () => {
    const pa = cargar('window.SAR_puedeAjustarStock = function');
    const rolAntes = document.body.getAttribute; document.body.getAttribute = () => 'enfermero';
    try { assert.strictEqual(pa(), false); document.body.getAttribute = () => 'operador'; assert.strictEqual(pa(), true); } finally { document.body.getAttribute = rolAntes; }
    const r = fs.readFileSync(R + 'firestore.rules', 'utf8'); assert.ok(!/'AJUSTE_CRITICO'/.test(r.slice(r.indexOf('function tipoEnfermero'), r.indexOf('function idReservado'))));
  });
  await t('B.A. vida completa de un producto: cada paso cuadra (libro = stock, lotes = stock)', async () => {
    require(R + 'traspaso-bodegas.js'); const T = window.SAR_Traspaso, N = 'GASA VIDA', C = 'gv_c'; let box = '';
    const cuadra = async (et) => { const tot = F.todos('Insumos').filter(i => i.name === N), st = tot.reduce((a, i) => a + (Number(i.quantity) || 0), 0), lb = libro(C) + (box ? libro(box) : 0);
      assert.strictEqual(lb, st, et + `: libro ${lb} ≠ stock ${st}`); tot.forEach(i => assert.strictEqual(sumaLotes(i), Number(i.quantity), et + ': lotes ≠ stock')); };
    await runTransaction(db, async (tx) => { tx.set(ins(C), { name: N, name_lowercase: N.toLowerCase(), location: 'Bodega Central', quantity: 100, batches: [{ batch: 'L1', quantity: 100, expirationDate: '2027-06' }] }); tx.set(doc(db, 'Historial_Movimientos', 'lev-x'), { type: 'INGRESO_LEVANTAMIENTO', insumoName: N, quantity: 100, delta: 100, idInsumoDestino: C, date: serverTimestamp(), user: EMAIL }); }); await cuadra('LEV');
    box = (await T.moverUno(C, 'Bodega Central', 'Box', [{ clave: 'L1|2027-06', qty: 20 }], 'x')).destinoId; await cuadra('traspaso');
    await T.salidaUno(C, 'Bodega Central', [{ clave: 'L1|2027-06', qty: 10 }], ''); await cuadra('salida por solicitud');
    await window.ejecutarAjusteDirecto(C, 0, N, -3, 'x', null, {}); await cuadra('ajuste');
    await syncToFirestore(tomaItem('INV-V1', N, 30, 'Box')); await cuadra('toma Box');
    await rechaza(runTransaction(db, merma(await vMerma(N, 'Box', 60))), /no se pueden mermar/);
    await runTransaction(db, merma(await vMerma(N, 'Box', 5))); await cuadra('merma');
    const c = await ver(C); await updateInventoryWithAudit(C, { name: N, quantity: 80, batch: 'L1', expirationDate: '2027-06', location: 'Bodega Central' }, auth.currentUser, { esperado: c.quantity, mov: { base: { insumoName: N, codigoSeguimiento: 'CAM-1' }, user: EMAIL } }); await cuadra('editar');
    await window.ejecutarAjusteDirecto(C, 999, N, 0, 'cierre', null, { conteo: 70 }); await cuadra('cierre semanal');
    await setDoc(doc(db, 'Contadores', 'prv'), { cantidad: 10, devuelto: 0, estado: 'PENDIENTE' }); assert.ok(await P.devolver({ id: 'prv', insumoId: C, insumoName: N, batch: 'L1', centro: 'X', cantidad: 10, devuelto: 0 }, 4)); await cuadra('préstamo');
    await borrarReg(N, 'Box', { id: 'INV-V1', name: N, quantity: 30, sumado: 30, location: 'Box' }); await cuadra('borrar registro de toma');
    await rechaza(runTransaction(db, eliminar({ docId: box, itemName: N })), /Ajuste|Transferencias/);
  });
  await t('B.A. reinicio total: deja REINICIO_TOTAL por producto (también stock en texto) y conserva el historial', async () => {
    globalThis.Blob = class {}; globalThis.URL = { createObjectURL: () => 'x', revokeObjectURL() {} }; window.location = { reload() {} };
    const crearAntes = document.createElement, appAntes = document.body.appendChild; document.createElement = () => ({ click() {}, remove() {} }); document.body.appendChild = () => {};
    try {
      const purga = cargar('async function ejecutarPurgaDirecta', { showToast() {}, descargarRespaldoCompletoJSON: async () => {} });
      await sembrar(() => setDoc(doc(db, 'Solicitudes_Criticas', 'w1'), { estado: 'Aprobada' }));
      await sembrar(() => setDoc(ins('txt'), { name: 'TXT', quantity: '12', location: 'Box' }));
      const antes = F.todos('Historial_Movimientos').length, nIns = F.todos('Insumos').length, ids = F.todos('Insumos').map(i => i.id);
      const stockAntes = Object.fromEntries(F.todos('Insumos').map(i => [i.id, Number(i.quantity) || 0]));
      await purga('w1', 'WIPE-1');
      assert.strictEqual(F.todos('Insumos').length, 0); assert.strictEqual(F.todos('Historial_Movimientos').length, antes + nIns);
      const rt = F.todos('Historial_Movimientos').filter(h => h.type === 'REINICIO_TOTAL');
      ids.forEach(id => { const m = rt.find(h => h.insumoId === id); assert.ok(m, 'sin REINICIO_TOTAL para ' + id); assert.strictEqual(m.delta, -stockAntes[id] || 0, id + ' delta ' + m.delta); });
    } finally { document.createElement = crearAntes; document.body.appendChild = appAntes; }
  });

  // ================= 4.325 Invariante 3 de B.A.: Σ delta por bodega = stock por bodega (registro único) =================
  await t('4.325 libro por bodega: OC → traspaso → solicitud → acta → ajuste → toma → merma → bandeja → préstamo → LEV cuadra en cada paso', async () => {
    const M = window.SAR_Mov, N = 'GASA LIBRO', BC = 'Bodega Central', BOX = 'Box Libro';
    require(R + 'traspaso-bodegas.js'); const T = window.SAR_Traspaso;
    globalThis.document.body.dataset = { userRole: 'superadmin' };
    const SO = require(R + 'seguimiento-oc.js'), AE = require(R + 'actas-entrega.js');
    const ids = () => F.todos('Insumos').filter(i => i.name === N).map(i => i.id);
    const movs = () => F.todos('Historial_Movimientos').filter(h => ids().some(id => [h.insumoId, h.idInsumoOrigen, h.idInsumoDestino].includes(id)));
    const cuadra = (et) => {
      const libroB = {}, stockB = {};
      movs().forEach(h => { assert.ok(h.bodegaOrigen && h.bodegaDestino, et + `: ${h.type} sin bodegas`); assert.ok(M.tipos[h.type], et + ': tipo fuera del catálogo ' + h.type); assert.ok(typeof h.delta === 'number', et + `: ${h.type} sin delta`);
        M.porBodega(h).forEach(e => { assert.notStrictEqual(e.bodega, '—', et + ': ' + h.type + ' sin bodega real'); libroB[e.bodega] = (libroB[e.bodega] || 0) + e.delta; }); });
      F.todos('Insumos').filter(i => i.name === N).forEach(i => { stockB[i.location] = (stockB[i.location] || 0) + (Number(i.quantity) || 0); assert.strictEqual(sumaLotes(i), Number(i.quantity), et + ': lotes ≠ stock en ' + i.location); });
      const bs = [...new Set([...Object.keys(libroB), ...Object.keys(stockB)])];
      bs.forEach(b => assert.strictEqual(libroB[b] || 0, stockB[b] || 0, `${et}: ${b} libro ${libroB[b] || 0} ≠ stock ${stockB[b] || 0}`));
      const tot = (o) => Object.values(o).reduce((a, x) => a + x, 0); assert.strictEqual(tot(libroB), tot(stockB), et + ': total al pie');
      assert.strictEqual(movs().reduce((a, h) => a + M.deltaDe(h), 0), tot(stockB), et + ': Σ deltaDe ≠ stock total');
    };
    // 1. OC: recepción con ingreso a stock (INGRESO_OC: PROVEEDOR → Bodega Central)
    await setDoc(doc(db, 'Seguimiento_OC', 'oc-libro'), { numeroOC: '1298355-9-CM26', proveedor: 'PROV', lineas: [{ descripcion: N, dist: { SAR: 100 }, recibido: {}, ingresado: {}, entregado: {} }], recepciones: [] });
    const oc = { id: 'oc-libro', ...(await getDoc(doc(db, 'Seguimiento_OC', 'oc-libro'))).data() };
    await SO.recepcionConStock(oc, { key: 'SAR', det: [{ i: 0, cantidad: 100, insumoName: N, lote: 'L1', vence: '2027-06' }], incidencias: [], recId: 'REC-2026-00099', hora: '10:00', fecha: '2026-12-05', guia: 'G1', ingresaStock: true, central: BC, texto: 'x', titulo: 'x', notificar: false });
    const C = ids()[0]; cuadra('OC'); assert.strictEqual((await ver(C)).quantity, 100);
    const mOC = movs()[0]; assert.strictEqual(mOC.type, 'INGRESO_OC'); assert.strictEqual(mOC.bodegaOrigen, 'PROVEEDOR'); assert.strictEqual(mOC.oc, '1298355-9-CM26'); assert.strictEqual(mOC.recId, 'REC-2026-00099'); assert.deepStrictEqual(mOC.lotes, [{ lote: 'L1', vence: '2027-06', q: 100 }]);
    // 2. traspaso Central → Box (un movimiento, delta 0, −20/+20)
    const box = (await T.moverUno(C, BC, BOX, [{ clave: 'L1|2027-06', qty: 20 }], 'x')).destinoId; cuadra('traspaso');
    const tr = movs().filter(h => h.type === 'traspaso'); assert.strictEqual(tr.length, 1); assert.strictEqual(tr[0].delta, 0); assert.strictEqual(tr[0].deltaOrigen, -20); assert.strictEqual(tr[0].origin, BC); assert.strictEqual(tr[0].dest, BOX);
    // 3. solicitud: salida al servicio que pidió
    await setDoc(doc(db, 'Solicitudes_Insumos', 'SOL-L1'), { servicio: 'Urgencia', lineas: [{ nombre: N }] });
    await T.salidaUno(C, BC, [{ clave: 'L1|2027-06', qty: 10 }], '', { numero: 'SOL-L1', i: 0, grupo: 'g1', campo: 'movidos', nombre: N }); cuadra('solicitud');
    assert.strictEqual(movs().find(h => h.type === 'SALIDA_SOLICITUD').bodegaDestino, 'SERVICIO:Urgencia');
    // 4. acta: emitida con reserva (RESERVA_ACTA), anulada (LIBERA_RESERVA) y emitida directa (ENTREGA_ACTA → CENTRO:)
    const bActa = { origen: BC, centro: 'CESFAM LIBRO', items: [{ id: C, nombre: N, cantidad: 7 }], pendientes: [], documentos: [] };
    const ar = await AE.emitirDiferido(bActa, EMAIL); cuadra('acta con reserva');
    const rv = movs().find(h => h.type === 'RESERVA_ACTA'); assert.strictEqual(rv.efecto, 'RESERVA'); assert.strictEqual(rv.delta, -7); assert.strictEqual((await ver(C)).reservado, 7);
    await AE.anular(ar.numero, 'no retiró', EMAIL); cuadra('acta eliminada (libera reserva)'); assert.strictEqual((await ver(C)).reservado, 0);
    await AE.emitir(bActa, EMAIL); cuadra('acta');
    assert.strictEqual(movs().find(h => h.type === 'ENTREGA_ACTA').bodegaDestino, 'CENTRO:CESFAM LIBRO');
    const num0 = movs().find(h => h.type === 'ENTREGA_ACTA').actaId; await AE.anular(num0, 'prueba', EMAIL); cuadra('anular acta');
    // 5. ajuste −3 en Central (Central → AJUSTE)
    await window.ejecutarAjusteDirecto(C, 0, N, -3, 'Justificación de prueba', null, { motivo: 'Merma o daño' }); cuadra('ajuste');
    const aj = movs().find(h => h.type === 'AJUSTE_CRITICO'); assert.strictEqual(aj.bodegaDestino, 'AJUSTE'); assert.strictEqual(aj.quantity, 3); assert.strictEqual(aj.justificacion, 'Justificación de prueba'); assert.notStrictEqual(aj.dest, 'N/A');
    // 6. toma en Box (+12) y 7. merma en Box (−4)
    await syncToFirestore(tomaItem('INV-L1', N, 12, BOX)); cuadra('toma');
    await runTransaction(db, merma(await vMerma(N, BOX, 4))); cuadra('merma');
    assert.strictEqual(movs().find(h => h.type === 'merma_inventario').bodegaDestino, 'MERMA');
    // 8. bandeja: retorno del operador a la Central (BANDEJA:B-L → Central)
    await setDoc(doc(db, 'Bandejas_Turno', 'BTL'), { estado: 'EN_RECEPCION', identificador: 'B-L', medicamentos: [{ nombreInsumo: N, cantidadAsignada: 6, cantidadRecibida: 6, cantidadConsumida: 1, cantidadMerma: 0 }] });
    inputs.real = [{ value: '5' }]; inputs.obs = [{ value: '' }];
    await runTransaction(db, retorno({ docRef: doc(db, 'Bandejas_Turno', 'BTL'), insumoRefs: { [N]: ins(C) }, FS: F, safeDb: db, docId: 'BTL' })); cuadra('bandeja');
    assert.strictEqual(movs().find(h => h.type === 'RETORNO_BANDEJA').bodegaOrigen, 'BANDEJA:B-L');
    // 9. préstamo devuelto desde la Central (→ PRESTAMO)
    await setDoc(doc(db, 'Contadores', 'pr-libro'), { cantidad: 10, devuelto: 0, estado: 'PENDIENTE' });
    assert.ok(await P.devolver({ id: 'pr-libro', insumoId: C, insumoName: N, batch: 'L1', centro: 'CESFAM Z', cantidad: 10, devuelto: 0 }, 2)); cuadra('préstamo');
    // 10. LEV (el escritor real está desactivado, 4.321): el mismo registro único que usa tags-conteo.js
    await runTransaction(db, async (tx) => { const s0 = await tx.get(ins(box)), d0 = s0.data(), b0 = (d0.batches || []).map(b => ({ ...b })); b0.push({ batch: 'L9', quantity: 8, expirationDate: '2028-01' });
      tx.update(ins(box), { quantity: d0.quantity + 8, batches: b0 });
      M.registrar(tx, { id: 'lev-LEV-T-0-0', type: 'INGRESO_LEVANTAMIENTO', efecto: 'STOCK', insumoId: box, insumoName: N, delta: 8, quantity: 8, bodegaOrigen: 'LEVANTAMIENTO', bodegaDestino: BOX, idInsumoDestino: box }); });
    cuadra('LEV');
    assert.strictEqual(movs().filter(h => h.type === 'INGRESO_LEVANTAMIENTO').length, 1);
    // consumo según Raj en este recorrido: solicitud 10 + acta 7 − anulación 7 − retorno 5
    assert.strictEqual(movs().reduce((a, h) => a + M.consumoDe(h), 0), 10 + 7 - 7 - 5);
  });

  // ================= 4.325 Escenarios de B.A. (scratchpad/sim run1–run4) =================
  {
    const M = window.SAR_Mov; require(R + 'traspaso-bodegas.js'); const T = window.SAR_Traspaso;
    globalThis.document.body.dataset = { userRole: 'superadmin' };
    const AE = require(R + 'actas-entrega.js'); require(R + 'cuadre-ingreso.js'); require(R + 'bodegas-cierre.js'); const CB = window.SAR_Cierre;
    const porBod = (ids, ini) => { const L = { ...(ini || {}) }; F.todos('Historial_Movimientos').filter(h => ids.some(id => [h.insumoId, h.idInsumoOrigen, h.idInsumoDestino].includes(id))).forEach(h => M.porBodega(h).forEach(e => { L[e.bodega] = (L[e.bodega] || 0) + e.delta; })); return L; };
    const stockBod = (ids) => { const S0 = {}; F.todos('Insumos').filter(i => ids.includes(i.id)).forEach(i => { S0[i.location] = (S0[i.location] || 0) + Number(i.quantity); }); return S0; };
    // S1: toma con respuesta cortada + reintento (bodega con espacios de más, toma negativa): se reconoce a sí misma
    for (const [id, loc, q] of [['ba_s1a', 'Box  A', 10], ['ba_s1b', 'Box B ', 10], ['ba_s1c', 'Box C', -3], ['ba_s1d', 'Box D', 10]]) {
      await t('B.A. S1 toma con corte y reintento ' + JSON.stringify(loc) + ' q=' + q + ' suma una sola vez', async () => {
        await base(id, 20, { name: id.toUpperCase(), name_lowercase: id, location: loc });
        F.db.cortarRespuesta = true;
        try { await syncToFirestore({ id: 'INV-' + id, name: id.toUpperCase(), quantity: q, batch: 'L1', expirationDate: '2027-06', location: loc, user: EMAIL });
          const p = tomaPend(); tomaPendGuardar([]); for (const it of p) await syncToFirestore(it, true); } finally { F.db.cortarRespuesta = false; }
        assert.strictEqual((await ver(id)).quantity, 20 + q); assert.strictEqual(movsDe(id).length, 1);
        assert.strictEqual(movsDe(id)[0].destination, loc, 'destination sin limpiar');
      });
    }
    // S3: fichas antiguas sin nombre no bloquean traspaso, salida, ajuste ni cierre semanal
    for (const nm of ['', null]) {
      const id = 'ba_sn' + (nm === null ? 'null' : 'vacio');
      await t('B.A. S3 ficha con name=' + JSON.stringify(nm) + ': traspaso, salida, ajuste y cierre semanal', async () => {
        await sembrar(() => setDoc(ins(id), { name: nm, location: 'Bodega Central', quantity: 10, batches: [{ batch: 'L1', quantity: 10, expirationDate: '2027-06' }] }));
        await T.moverUno(id, 'Bodega Central', 'Box Z' + id, [{ clave: 'L1|2027-06', qty: 2 }], '');
        await T.salidaUno(id, 'Bodega Central', [{ clave: 'L1|2027-06', qty: 1 }], '');
        await window.ejecutarAjusteDirecto(id, 7, nm, -1, 'x', null, {});
        await window.ejecutarAjusteDirecto(id, 6, nm, 0, 'Cierre', null, { conteo: 4 });
        assert.strictEqual((await ver(id)).quantity, 4); assert.ok(movsDe(id).every(h => h.insumoName === 'S/N'));
      });
    }
    // S4: ficha en 0 con 4 adeudadas + ingreso de 10 → libro {Central: 6}
    await t('B.A. S4 ingreso de proveedor con adeudado: libro por bodega = stock por bodega y saldo después descuenta el cuadre', async () => {
      await sembrar(() => setDoc(ins('ba_sg1'), { name: 'SUERO SG', name_lowercase: 'suero sg', location: 'Bodega Central', quantity: 0, batches: [], sobregiro: 4, sobregiroDetalle: [{ acta: 'AE-2026-0001', qty: 4 }] }));
      window.insumosDataCache = [{ id: 'ba_sg1', name: 'SUERO SG', location: 'Bodega Central' }];
      await aplicarIngresoProveedor({ data: { providerId: 'PROV', purchaseType: 'Compra', destinationId: 'Bodega Central' }, nombreInput: 'SUERO SG', insumoNormalizado: 'suero sg', quantity: '10', cleanBatch: 'L1', formattedDate: '2027-06', destinoNombre: 'Bodega Central', categoriaSel: 'General', docNombre: 'F-9' }, 'opsg');
      assert.deepStrictEqual(porBod(['ba_sg1']), { 'Bodega Central': 6 }); assert.deepStrictEqual(stockBod(['ba_sg1']), { 'Bodega Central': 6 });
      const c = movsDe('ba_sg1').find(h => h.type === 'CUADRE_SOBREGIRO'); assert.strictEqual(c.bodegaDestino, 'CONSUMO'); assert.strictEqual(movsDe('ba_sg1').find(h => h.type === 'INGRESO_PROVEEDOR').saldoDespues, 6);
    });
    // S5: consumo con recepción física (entrada desde BANDEJA:), anulación/edición de bandeja y edición de acta
    await t('B.A. S5 consumo: despacho 6 − recepción física 5 = 1; anulación y edición de bandeja restan; EDICION_ACTA = −delta', async () => {
      assert.strictEqual([{ type: 'DESPACHO_BANDEJA', quantity: 6, delta: -6 }, { type: 'entrada', tipoAccion: 'ENTRADA', quantity: 5, delta: 5, bodegaOrigen: 'BANDEJA:B1', bodegaDestino: 'Bodega Central' }].reduce((a, h) => a + M.consumoDe(h), 0), 1);
      assert.strictEqual(M.consumoDe({ type: 'entrada', quantity: 5, bodegaOrigen: 'PROVEEDOR' }), 0);
      assert.strictEqual(M.consumoDe({ type: 'DEVOLUCION_ANULACION_BANDEJA', quantity: 4 }), -4); assert.strictEqual(M.consumoDe({ type: 'DEVOLUCION_EDICION_BANDEJA', quantity: 2 }), -2);
      assert.strictEqual(M.consumoDe({ type: 'EDICION_ACTA', quantity: 3, delta: -3 }), 3); assert.strictEqual(M.consumoDe({ type: 'EDICION_ACTA', quantity: 3 }), 0);
    });
    // S6 / S7: actas (reserva + confirmación; entrega con 2 sin respaldo y anulación)
    await sembrar(() => setDoc(ins('ba_ac1'), { name: 'GUANTE AC', name_lowercase: 'guante ac', location: 'Bodega Central', quantity: 10, batches: [{ batch: 'L1', quantity: 10, expirationDate: '2027-06' }] }));
    const mk = (q) => ({ origen: 'Bodega Central', centro: 'CESFAM X', items: [{ id: 'ba_ac1', nombre: 'GUANTE AC', cantidad: q }], pendientes: [], documentos: [] });
    await t('B.A. S6 acta diferida de 7 + confirmación: libro = stock', async () => {
      const ar = await AE.emitirDiferido(mk(7), EMAIL), a = (await getDoc(doc(db, 'Actas_Entrega', ar.numero))).data();
      await AE.emitir({ origen: a.bodegaOrigen, centro: a.centro, pendientes: [], documentos: [], recibe: {}, items: a.items.map(i => ({ id: i.id, nombre: i.nombre, cantidad: i.cantidad, ...(i.reserva ? { reserva: i.reserva } : {}) })) }, EMAIL, { numero: ar.numero, respaldo: { url: 'x' } });
      assert.deepStrictEqual(porBod(['ba_ac1'], { 'Bodega Central': 10 }), stockBod(['ba_ac1']));
    });
    await t('B.A. S7 acta de 5 con stock 3 (2 sin respaldo) y anulación: libro = stock', async () => {
      await AE.emitir(mk(5), EMAIL); assert.deepStrictEqual(porBod(['ba_ac1'], { 'Bodega Central': 10 }), stockBod(['ba_ac1']));
      await AE.anular(F.todos('Historial_Movimientos').filter(h => h.type === 'ENTREGA_ACTA' && h.insumoId === 'ba_ac1').pop().actaId, 'x', EMAIL);
      assert.deepStrictEqual(porBod(['ba_ac1'], { 'Bodega Central': 10 }), stockBod(['ba_ac1']));
    });
    // S8: cierre de bodega con una ficha en stock negativo: mensaje claro, el resto cuadra
    await t('B.A. S8 cierre de bodega Box T → Central (ficha negativa: mensaje claro)', async () => {
      await sembrar(() => setDoc(ins('ba_cb1'), { name: 'VENDA CB', location: 'Box T', quantity: 5, batches: [{ batch: 'L1', quantity: 5, expirationDate: '2027-06' }] }));
      await sembrar(() => setDoc(ins('ba_cb2'), { name: 'VENDA CB', location: 'Bodega Central', quantity: 4, batches: [{ batch: 'L2', quantity: 4, expirationDate: '2027-08' }] }));
      await sembrar(() => setDoc(ins('ba_cb3'), { name: 'NEG CB', location: 'Box T', quantity: -2, batches: [], sobregiro: 3, sobregiroDetalle: [{ acta: 'AE-1', qty: 3 }] }));
      const r = await CB.ejecutar({ id: 'bt', name: 'Box T' }, { id: 'bc', name: 'Bodega Central' }, 'cierre', [{ id: 'ba_cb1', ref: ins('ba_cb1'), destRef: ins('ba_cb2'), name: 'VENDA CB', quantity: 5 }, { id: 'ba_cb3', ref: ins('ba_cb3'), destRef: ins('ba_tras_neg'), name: 'NEG CB', quantity: -2 }]);
      assert.strictEqual(r.fallos.length, 1); assert.ok(/NEG CB» tiene stock negativo: corrígelo con un ajuste antes de cerrar la bodega/.test(r.fallos[0].error), r.fallos[0].error);
      assert.deepStrictEqual(porBod(['ba_cb1', 'ba_cb2'], { 'Box T': 5, 'Bodega Central': 4 }), stockBod(['ba_cb1', 'ba_cb2']));
    });
    await t('registrar recorta el motivo a 1000 caracteres', async () => { assert.strictEqual(M.armar({ type: 'AJUSTE_CRITICO', efecto: 'STOCK', insumoId: 'x', insumoName: 'X', delta: -1, quantity: 1, bodegaOrigen: 'A', bodegaDestino: 'AJUSTE', motivo: 'm'.repeat(1500) }).motivo.length, 1000); });
  }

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

  console.log(`\n${n} ok, ${mal} con falla · reintentos de transacción observados: ${F.db.reintentos || 0}`);
  process.exit(mal ? 1 : 0);
})();
