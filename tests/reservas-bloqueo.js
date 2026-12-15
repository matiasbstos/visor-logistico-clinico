/* ==========================================================================
   Pruebas de Trazabilidad, Bloqueo Operativo y Liberación Atómica de Reservas
   Uso: node tests/reservas-bloqueo.js
   ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { crear } = require('./apoyo/fsmem.js');
const { extraer } = require('./apoyo/extraer.js');

const ROOT = path.join(__dirname, '..');
const R = ROOT + '/';
const EMAIL = 'qa.reservas@sar.cl';

const F = crear();
const origGetDocs = F.getDocs;
F.getDocs = async (q) => {
  await new Promise((r) => setImmediate(r));
  const conds = (q.c || []).filter((x) => x.w).map((x) => x.w);
  if (conds.some((c) => ['!=', 'not-in', 'array-contains'].includes(c[1]))) {
    const colPath = q.path;
    const lim = ((q.c || []).find((x) => x.l) || {}).l || 1e9;
    const docs = [];
    for (const [p, e] of F.db.__store) {
      if (!p.startsWith(colPath + '/') || p.slice(colPath.length + 1).includes('/')) continue;
      const ok = conds.every(([campo, op, val]) => {
        const v = campo.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), e.data);
        if (op === '==') return v === val;
        if (op === '!=') return v !== val;
        if (op === 'in') return Array.isArray(val) && val.includes(v);
        if (op === 'not-in') return Array.isArray(val) && !val.includes(v);
        if (op === 'array-contains') return Array.isArray(v) && v.includes(val);
        return true;
      });
      if (ok) {
        docs.push({
          id: p.split('/').pop(),
          ref: { kind: 'doc', path: p, id: p.split('/').pop() },
          exists: () => true,
          data: () => JSON.parse(JSON.stringify(e.data))
        });
      }
    }
    const d = docs.slice(0, lim);
    return { docs: d, empty: !d.length, size: d.length, forEach: (fn) => d.forEach(fn) };
  }
  return origGetDocs(q);
};

globalThis.window = globalThis;
globalThis.document = {
  readyState: 'complete',
  body: { dataset: {}, appendChild() {} },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, addEventListener() {}, appendChild() {}, remove() {} }),
  addEventListener() {}
};
globalThis.CustomEvent = function CustomEvent(type, init) {
  this.type = type;
  this.detail = init && init.detail;
};
const eventosEmitidos = [];
globalThis.dispatchEvent = (ev) => { eventosEmitidos.push(ev); };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const navSim = { onLine: true };
globalThis.location = { hash: '#view-inventory' };
window.firebaseFirestore = F;
window.firebaseDb = F.db;
window.firebaseAuth = { currentUser: { email: EMAIL, uid: 'u-qa' } };
window.showToast = () => {};
window.showAlertCenter = () => {};
window.SAR_Progreso = {
  iniciar: () => ({ paso() {}, listo() {}, error() {} }),
  correr: async (_t, fn) => fn(),
  confirmar: async () => true
};
window.SAR_Utils = {
  parseDate: (s) => {
    if (!s || s === 'N/A') return null;
    const t = String(s).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(t)) return new Date(t.slice(0, 10) + 'T12:00:00');
    if (/^\d{4}-\d{2}$/.test(t)) return new Date(t + '-28T12:00:00');
    return null;
  }
};
window.fefoCompare = (a, b) => {
  const ta = window.SAR_Utils.parseDate(a && a.expirationDate);
  const tb = window.SAR_Utils.parseDate(b && b.expirationDate);
  return (ta ? ta.getTime() : 9e15) - (tb ? tb.getTime() : 9e15);
};

require(R + 'movimientos.js');
require(R + 'correlativos.js');
const Res = require(R + 'reservas-inventario.js');
const EM = require(R + 'existencias-maestro.js');
require(R + 'traspaso-bodegas.js');
const T = window.SAR_Traspaso;
const AE = require(R + 'actas-entrega.js');
require(R + 'ubicaciones.js');
const UB = require(R + 'ubicar.js');

const S = fs.readFileSync(R + 'script.js', 'utf8');
const { doc, collection, setDoc, getDoc, updateDoc, deleteDoc, addDoc, getDocs, runTransaction, writeBatch, query, where, limit, orderBy, serverTimestamp, increment } = F;
const db = F.db;
const auth = window.firebaseAuth;
const LIBRES = { doc, collection, runTransaction, writeBatch, serverTimestamp, increment, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy, db, auth, window, document: globalThis.document, navigator: navSim };
window.escapeHTML = new Function(...Object.keys(LIBRES), 'return (' + extraer(S, 'window.escapeHTML = function').replace(/^window\.[\w$]+ = /, '') + ')')(...Object.values(LIBRES));
const txtAj = extraer(S, 'window.ejecutarAjusteDirecto = async function').replace(/^export /, '').replace(/^window\.[\w$]+ = /, '');
const ejecutarAjusteDirecto = new Function(...Object.keys(LIBRES), 'return (' + txtAj + ')')(...Object.values(LIBRES));

const limpiar = () => {
  [...F.db.__store.keys()].forEach((k) => F.db.__store.delete(k));
  eventosEmitidos.length = 0;
};
const ver = async (c, id) => {
  const s = await getDoc(doc(db, c, id));
  return s.exists() ? s.data() : null;
};

let ok = 0, fail = 0;
const pruebas = [];
const test = (nombre, fn) => pruebas.push([nombre, fn]);

test('Caso 1: resolución explícita de reservas desde mapa con acta activa', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'ins-1'), {
    name: 'GUANTE QUIRURGICO 7.5',
    codigoSAR: 'SAR-001001',
    location: 'Bodega Central',
    quantity: 10,
    reservado: 20,
    reservas: { 'AE-2026-0010': 20 },
    batches: [{ batch: 'L-Q1', quantity: 10, expirationDate: '2028-03-31' }]
  });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-2026-0010'), {
    numero: 'AE-2026-0010',
    estado: 'EMITIDA',
    fecha: '2026-12-15',
    centro: 'CESFAM ELSA ROMO',
    confirmacion: { estado: 'PENDIENTE' },
    reservaStock: true,
    items: [{
      id: 'ins-1',
      nombre: 'GUANTE QUIRURGICO 7.5',
      cantidad: 20,
      reserva: { qty: 20, lotes: [{ batch: 'L-Q1', used: 20, expirationDate: '2028-03-31' }] }
    }]
  });

  const d = await ver('Insumos', 'ins-1');
  const res = await Res.resolverReservasFicha('ins-1', d);
  assert.strictEqual(res.totalReservado, 20);
  assert.strictEqual(res.tieneHuerfanas, false);
  assert.strictEqual(res.items.length, 1);
  assert.strictEqual(res.items[0].tipo, 'Acta de Entrega');
  assert.strictEqual(res.items[0].folio, 'AE-2026-0010');
  assert.strictEqual(res.items[0].destinatario, 'CESFAM ELSA ROMO');
  assert.strictEqual(res.items[0].cantidad, 20);
  assert.strictEqual(res.items[0].lotes[0].lote, 'L-Q1');
  assert.strictEqual(res.items[0].navegable, true);
  assert.strictEqual(res.items[0].origen, 'mapa');
});

test('Caso 2: fallback legacy reconstruye enlace si reservado > 0 con reservas vacío', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'ins-leg'), {
    name: 'MASCARILLA N95',
    codigoSAR: 'SAR-001002',
    location: 'Bodega CAM',
    quantity: 5,
    reservado: 15,
    reservas: {},
    batches: [{ batch: 'L-N95', quantity: 5, expirationDate: '2028-06-30' }]
  });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-2026-0005'), {
    numero: 'AE-2026-0005',
    estado: 'EMITIDA',
    fecha: '2026-11-20',
    centro: 'POSTA RURAL',
    confirmacion: { estado: 'PENDIENTE' },
    reservaStock: true,
    items: [{
      id: 'ins-leg',
      nombre: 'MASCARILLA N95',
      cantidad: 15,
      reserva: { qty: 15, lotes: [{ batch: 'L-N95', used: 15, expirationDate: '2028-06-30' }] }
    }]
  });

  const d = await ver('Insumos', 'ins-leg');
  const res = await Res.resolverReservasFicha('ins-leg', d);
  assert.strictEqual(res.totalReservado, 15);
  assert.strictEqual(res.tieneHuerfanas, false);
  assert.strictEqual(res.items.length, 1);
  assert.strictEqual(res.items[0].folio, 'AE-2026-0005');
  assert.strictEqual(res.items[0].origen, 'legacy');
  assert.strictEqual(res.items[0].navegable, true);
  assert.strictEqual(res.items[0].cantidad, 15);
});

test('Caso 3: reserva huérfana sin documento activo ni acta pendiente se marca explícitamente', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'ins-h'), {
    name: 'JERINGA 5ML',
    codigoSAR: 'SAR-001003',
    location: 'Bodega Central',
    quantity: 0,
    reservado: 10,
    reservas: { 'AE-2026-9999': 10 },
    batches: []
  });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-2026-9999'), {
    numero: 'AE-2026-9999',
    estado: 'ANULADA',
    confirmacion: { estado: 'PENDIENTE' },
    items: [{ id: 'ins-h', cantidad: 10 }]
  });

  const d = await ver('Insumos', 'ins-h');
  const res = await Res.resolverReservasFicha('ins-h', d);
  assert.strictEqual(res.totalReservado, 10);
  assert.strictEqual(res.tieneHuerfanas, true);
  assert.strictEqual(res.items.length, 1);
  assert.strictEqual(res.items[0].huerfana, true);
  assert.strictEqual(res.items[0].navegable, false);
  assert.strictEqual(res.items[0].destinatario, 'Reserva sin documento activo (auditar)');
  assert.strictEqual(res.items[0].cantidad, 10);
});

test('Caso 4: bloqueo total (disponible === 0 && reservado > 0) en UI, traspaso, acta, ubicación y ajuste', async () => {
  limpiar();
  await setDoc(doc(db, 'Bodegas', 'central'), { name: 'Bodega Central', isActive: true, prefijo: 'CEN' });
  await setDoc(doc(db, 'Bodegas', 'cam'), { name: 'Bodega CAM', isActive: true, prefijo: 'CAM' });
  await setDoc(doc(db, 'Insumos', 'ins-lock'), {
    name: 'APOSITO RESERVADO 10X10',
    codigoSAR: 'SAR-002001',
    location: 'Bodega Central',
    quantity: 20,
    reservado: 0,
    reservas: {},
    batches: [{ batch: 'L-R1', quantity: 20, expirationDate: '2028-01-31' }]
  });

  // Emite acta diferida reservando las 20 unidades -> quantity=0, reservado=20
  const acta = await AE.emitirDiferido({
    origen: 'Bodega Central',
    centro: 'CESFAM LOCK',
    items: [{ id: 'ins-lock', nombre: 'APOSITO RESERVADO 10X10', bodega: 'Bodega Central', cantidad: 20 }],
    pendientes: [],
    documentos: []
  }, EMAIL);

  const d = await ver('Insumos', 'ins-lock');
  assert.strictEqual(d.quantity, 0);
  assert.strictEqual(d.reservado, 20);

  // Estado UI ficha y maestro
  const estF = Res.estadoBloqueoFicha(d);
  assert.strictEqual(estF.bloqueoTotal, true);
  assert.strictEqual(estF.disponible, 0);
  assert.strictEqual(estF.reservado, 20);
  const grupos = EM.agrupar([{ id: 'ins-lock', data: d }], { statFilter: 'conStock' });
  assert.strictEqual(grupos.length, 1);
  assert.strictEqual(grupos[0].bloqueoTotal, true);
  assert.strictEqual(Res.estadoBloqueoMaestro(grupos[0]).bloqueoTotal, true);

  // 4a. Bloqueo en traspaso
  await assert.rejects(
    T.moverUno('ins-lock', 'Bodega Central', 'Bodega CAM', [{ clave: 'L-R1|2028-01-31', qty: 5 }], 'Traspaso ilegal'),
    (e) => e.code === 'sar/stock-reservado' && /0 u\. disponibles/.test(e.message) && /20 u\. reservadas/.test(e.message)
  );

  // 4b. Bloqueo en nueva acta diferida
  await assert.rejects(
    AE.emitirDiferido({
      origen: 'Bodega Central',
      centro: 'OTRO CENTRO',
      items: [{ id: 'ins-lock', nombre: 'APOSITO RESERVADO 10X10', bodega: 'Bodega Central', cantidad: 3 }],
      pendientes: [],
      documentos: []
    }, EMAIL),
    (e) => e.code === 'sar/stock-reservado' && /0 u\. disponibles/.test(e.message)
  );

  // 4c. Bloqueo en acta directa (sin reserva)
  await assert.rejects(
    AE.emitir({
      origen: 'Bodega Central',
      centro: 'OTRO CENTRO',
      items: [{ id: 'ins-lock', nombre: 'APOSITO RESERVADO 10X10', bodega: 'Bodega Central', cantidad: 2 }],
      pendientes: [],
      documentos: []
    }, EMAIL),
    (e) => e.code === 'sar/stock-reservado'
  );

  // 4d. Bloqueo en ajuste negativo / merma (vía ejecutarAjusteDirecto real de script.js)
  await assert.rejects(
    ejecutarAjusteDirecto('ins-lock', 0, 'APOSITO RESERVADO 10X10', -2, 'Merma indebida', null, { merma: true }),
    (e) => e.code === 'sar/stock-reservado' && /0 u\. disponibles/.test(e.message) && /20 u\. reservadas/.test(e.message)
  );

  // 4e. Bloqueo en reubicación entre bodegas
  await assert.rejects(
    UB.ubicarLinea(
      { opId: 'op-ub-lock', ubicacion: { bodegaId: 'cam', bodegaNombre: 'Bodega CAM', codigo: 'CAM-A01', ruta: 'CAM-A01' } },
      { id: 'l1', insumoId: 'ins-lock', nombre: 'APOSITO RESERVADO 10X10', lote: 'L-R1', vence: '2028-01-31', qty: 1 }
    ),
    (e) => e.code === 'sar/stock-reservado'
  );

  // 4f. El dueño de la reserva SÍ puede confirmar la entrega
  const pdf = { name: acta.numero + '.pdf', type: 'application/pdf', size: 12, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer };
  await AE.confirmarEntrega(await ver('Actas_Entrega', acta.numero), pdf, EMAIL);
  const dPost = await ver('Insumos', 'ins-lock');
  assert.strictEqual(dPost.reservado, 0);
  assert.strictEqual(dPost.quantity, 0);
});

test('Caso 5: tope en disponibilidad parcial (disponible=10, reservado=20)', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'ins-parc'), {
    name: 'SUERO FISIOLOGICO 500ML',
    codigoSAR: 'SAR-003001',
    location: 'Bodega Central',
    quantity: 10,
    reservado: 20,
    reservas: { 'AE-2026-0040': 20 },
    batches: [{ batch: 'L-SF', quantity: 10, expirationDate: '2028-09-30' }]
  });
  await setDoc(doc(db, 'Actas_Entrega', 'AE-2026-0040'), {
    numero: 'AE-2026-0040',
    estado: 'EMITIDA',
    confirmacion: { estado: 'PENDIENTE' },
    reservaStock: true,
    items: [{ id: 'ins-parc', nombre: 'SUERO FISIOLOGICO 500ML', cantidad: 20, reserva: { qty: 20, lotes: [{ batch: 'L-SF', used: 20, expirationDate: '2028-09-30' }] } }]
  });

  // Traspasar 11 u. > 10 u. disponibles debe fallar indicando 10 y 20
  await assert.rejects(
    T.moverUno('ins-parc', 'Bodega Central', 'Bodega CAM', [{ clave: 'L-SF|2028-09-30', qty: 11 }], 'Excede disp'),
    (e) => e.code === 'sar/stock-reservado' && /10 u\. disponibles/.test(e.message) && /20 u\. reservadas/.test(e.message)
  );

  // Nueva reserva de 15 u. > 10 u. disponibles debe fallar
  await assert.rejects(
    AE.emitirDiferido({
      origen: 'Bodega Central',
      centro: 'POSTA QA',
      items: [{ id: 'ins-parc', nombre: 'SUERO FISIOLOGICO 500ML', bodega: 'Bodega Central', cantidad: 15 }],
      pendientes: [],
      documentos: []
    }, EMAIL),
    (e) => e.code === 'sar/stock-reservado' && /10 u\. disponibles/.test(e.message)
  );

  // Ajuste negativo de 12 u. > 10 u. disponibles debe fallar
  await assert.rejects(
    ejecutarAjusteDirecto('ins-parc', 10, 'SUERO FISIOLOGICO 500ML', -12, 'Ajuste excesivo'),
    (e) => e.code === 'sar/stock-reservado' && /10 u\. disponibles/.test(e.message)
  );

  // Traspasar 8 u. (<= 10 u.) SÍ funciona sin tocar las 20 u. reservadas
  await T.moverUno('ins-parc', 'Bodega Central', 'Bodega CAM', [{ clave: 'L-SF|2028-09-30', qty: 8 }], 'Traspaso permitido');
  const dPost = await ver('Insumos', 'ins-parc');
  assert.strictEqual(dPost.quantity, 2);
  assert.strictEqual(dPost.reservado, 20);
  assert.strictEqual(dPost.reservas['AE-2026-0040'], 20);
});

test('Caso 6: liberación atómica con LIBERA_RESERVA e idempotencia ante doble anulación simultánea', async () => {
  limpiar();
  await setDoc(doc(db, 'Insumos', 'ins-lib'), {
    name: 'CATETER VENOSO 20G',
    codigoSAR: 'SAR-004001',
    location: 'Bodega CAM',
    quantity: 20,
    batch: 'L-C1',
    expirationDate: '2027-07-31',
    reservado: 0,
    reservas: {},
    batches: [{ batch: 'L-C1', quantity: 20, expirationDate: '2027-07-31', fechaIngreso: '2026-10-01' }]
  });

  const acta = await AE.emitirDiferido({
    origen: 'Bodega CAM',
    centro: 'SAPU QA',
    items: [{ id: 'ins-lib', nombre: 'CATETER VENOSO 20G', bodega: 'Bodega CAM', cantidad: 20 }],
    pendientes: [],
    documentos: []
  }, EMAIL);

  let dRes = await ver('Insumos', 'ins-lib');
  assert.strictEqual(dRes.quantity, 0);
  assert.strictEqual(dRes.reservado, 20);
  assert.strictEqual(Res.estadoBloqueoFicha(dRes).bloqueoTotal, true);

  // Doble anulación concurrente (doble clic o dos pestañas)
  const r2 = await Promise.allSettled([
    AE.anular(acta.numero, 'Error de digitación', EMAIL),
    AE.anular(acta.numero, 'Error de digitación', EMAIL)
  ]);

  const cumplidas = r2.filter((x) => x.status === 'fulfilled');
  const rechazadas = r2.filter((x) => x.status === 'rejected');
  assert.strictEqual(cumplidas.length, 1, 'Solo una anulación debe tener éxito');
  assert.strictEqual(rechazadas.length, 1, 'La segunda anulación debe rechazarse como ya anulada');
  assert.match(rechazadas[0].reason.message, /ya estaba anulada/i);

  // Verificar estado restaurado exacto del insumo
  const dLib = await ver('Insumos', 'ins-lib');
  assert.strictEqual(dLib.quantity, 20);
  assert.strictEqual(dLib.reservado, 0);
  assert.deepStrictEqual(dLib.reservas, {});
  assert.strictEqual(dLib.batch, 'L-C1');
  assert.strictEqual(dLib.expirationDate, '2027-07-31');
  assert.strictEqual(dLib.batches.reduce((t, b) => t + b.quantity, 0), 20);
  assert.strictEqual(Res.estadoBloqueoFicha(dLib).bloqueoTotal, false);

  // Verificar estado del acta anulada
  const aPost = await ver('Actas_Entrega', acta.numero);
  assert.strictEqual(aPost.estado, 'ANULADA');
  assert.strictEqual(aPost.reservaLiberada, true);
  assert.strictEqual(aPost.confirmacion.estado, 'ANULADA');

  // Verificar exactamente 1 movimiento LIBERA_RESERVA con ID determinista y MAX_CAMPOS <= 45
  const movsLib = F.todos('Historial_Movimientos').filter((m) => m.type === 'LIBERA_RESERVA' && m.documento === acta.numero);
  assert.strictEqual(movsLib.length, 1, 'Debe haber exactamente un movimiento LIBERA_RESERVA');
  assert.strictEqual(movsLib[0].id, 'lib-' + acta.numero + '-0');
  assert.strictEqual(movsLib[0].delta, 20);
  assert.strictEqual(movsLib[0].efecto, 'RESERVA');
  assert.ok(Object.keys(movsLib[0]).length <= 45, 'Debe respetar MAX_CAMPOS <= 45');

  // Verificar que emitió el evento de refresco para desbloquear UI
  assert.ok(eventosEmitidos.some((e) => e.type === 'sar:reservas-actualizadas' && e.detail && e.detail.accion === 'LIBERA_RESERVA'));
});

(async () => {
  for (const [nombre, fn] of pruebas) {
    try {
      await fn();
      console.log('OK   ', nombre);
      ok++;
    } catch (e) {
      console.error('FALLA', nombre, '->', e && e.stack ? e.stack : e);
      fail++;
    }
  }
  console.log(`\n${ok} ok, ${fail} con falla`);
  if (fail > 0) process.exit(1);
})();
