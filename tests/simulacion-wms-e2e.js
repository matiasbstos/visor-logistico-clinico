/* ==========================================================================
   SIMULACIÓN TRANSACCIONAL COMPLETA DE FLUJOS WMS (v21.336)
   Ejecuta en memoria (fsmem.js + validación firestore.rules movOk + auditor.js)
   los módulos reales de producción, auditando 7 invariantes tras cada paso.
   Uso: node tests/simulacion-wms-e2e.js
   ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { crear } = require('./apoyo/fsmem.js');
const Auditor = require('./apoyo/auditor.js');
const { extraer } = require('./apoyo/extraer.js');

const ROOT = path.join(__dirname, '..');
const R = ROOT + '/';
const EMAIL = 'qa.wms@sar.cl';

// --------------------------------------------------------------------------
// 1. Firestore en memoria extendido + Validador estricto firestore.rules
// --------------------------------------------------------------------------
function instalarFirestoreSim() {
  const F = crear();
  const store = F.db.__store;

  const evalCond = (data, [campo, op, val]) => {
    const v = campo.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), data);
    if (op === '==') return v === val;
    if (op === '!=') return v !== val;
    if (op === 'in') return Array.isArray(val) && val.includes(v);
    if (op === 'not-in') return Array.isArray(val) && !val.includes(v);
    if (op === 'array-contains') return Array.isArray(v) && v.includes(val);
    return true;
  };

  // Soporta !=, array-contains y not-in además de == e in
  const getDocsOrig = F.getDocs;
  F.getDocs = async (q) => {
    await new Promise(r => setImmediate(r));
    const colPath = q.path;
    const conds = (q.c || []).filter(x => x.w).map(x => x.w);
    const lim = ((q.c || []).find(x => x.l) || {}).l || 1e9;
    const docs = [];
    for (const [p, e] of store) {
      if (!p.startsWith(colPath + '/') || p.slice(colPath.length + 1).includes('/')) continue;
      if (conds.every(c => evalCond(e.data, c))) {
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
  };
  void getDocsOrig;

  const violacionesRules = [];
  const violacionesInmutabilidad = [];
  const origSet = F.setDoc;
  const origUpd = F.updateDoc;
  const origDel = F.deleteDoc;
  const origAdd = F.addDoc;
  const origTx = F.runTransaction;
  const origBatch = F.writeBatch;

  function validarMovOk(id, d) {
    const errs = [];
    const keys = Object.keys(d || {});
    if (keys.length > 45) errs.push(`MAX_CAMPOS excedido: ${keys.length} > 45`);
    const tStr = (k, max) => !(k in d) || d[k] == null || (typeof d[k] === 'string' && d[k].length <= max);
    if ('type' in d && !(typeof d.type === 'string' && /^[A-Za-z_ ]{1,40}$/.test(d.type))) errs.push(`type inválido: ${d.type}`);
    if ('delta' in d && !(typeof d.delta === 'number' && !Number.isNaN(d.delta) && d.delta >= -1000000 && d.delta <= 1000000)) errs.push(`delta inválido: ${d.delta}`);
    if ('quantity' in d && !(typeof d.quantity === 'number' && !Number.isNaN(d.quantity) && d.quantity >= -1e10 && d.quantity <= 1e10)) errs.push(`quantity inválido: ${d.quantity}`);
    if (!(tStr('batch', 80) || typeof d.batch === 'number')) errs.push('batch > 80 o tipo inválido');
    for (const [k, m] of [['insumoName', 300], ['item', 300], ['document', 300], ['origin', 200], ['dest', 200], ['observacion', 3000], ['observations', 3000], ['motivo', 1000], ['actaId', 60], ['insumoId', 128], ['idInsumoOrigen', 128], ['idInsumoDestino', 128], ['bodegaOrigen', 200], ['bodegaDestino', 200], ['revierteA', 128], ['justificacion', 3000]]) {
      if (!tStr(k, m)) errs.push(`${k} inválido o > ${m}`);
    }
    if ('lotes' in d && !(Array.isArray(d.lotes) && d.lotes.length <= 200)) errs.push('lotes debe ser array <= 200');
    if ('efecto' in d && !['STOCK', 'RESERVA', 'INFO'].includes(d.efecto)) errs.push(`efecto inválido: ${d.efecto}`);
    if ('deltaOrigen' in d) {
      if (typeof d.deltaOrigen !== 'number' || typeof d.deltaDestino !== 'number') errs.push('deltaOrigen/deltaDestino no numéricos');
      else if (d.deltaOrigen + d.deltaDestino !== (d.delta ?? 0)) errs.push(`deltaOrigen(${d.deltaOrigen}) + deltaDestino(${d.deltaDestino}) !== delta(${d.delta ?? 0})`);
    }
    if ('saldoAntes' in d && typeof d.saldoAntes !== 'number') errs.push('saldoAntes no numérico');
    if ('saldoDespues' in d && typeof d.saldoDespues !== 'number') errs.push('saldoDespues no numérico');
    if (!('date' in d) || !d.date) errs.push('falta date');
    const resp = 'user' in d ? d.user : ('usuario' in d ? d.usuario : EMAIL);
    if (resp !== EMAIL) errs.push(`responsable distinto a sesión: ${resp}`);
    if (errs.length) violacionesRules.push({ id, type: d.type, errs });
  }

  // Envolver write auditing de F.db.auditar para validar movOk + inmutabilidad
  const fallasAuditor = Auditor.instalar(F, () => flujoActual);
  const auditarOrig = F.db.auditar;
  let flujoActual = 'init';
  const histSeen = new Set();

  F.db.auditar = (lote, modo) => {
    auditarOrig(lote, modo);
    if (F.db.sembrando) return;
    (lote || []).forEach(w => {
      const parts = String(w.path || '').split('/');
      if (parts.length !== 2 || parts[0] !== 'Historial_Movimientos') return;
      const id = parts[1];
      if (w.mode === 'delete') {
        violacionesInmutabilidad.push({ id, op: 'delete', flujo: flujoActual });
      } else if (w.mode === 'update' || (histSeen.has(id) && w.antes)) {
        violacionesInmutabilidad.push({ id, op: w.mode, flujo: flujoActual });
      }
      if (w.mode !== 'delete') {
        const stored = store.get(w.path);
        validarMovOk(id, stored ? stored.data : w.data);
        histSeen.add(id);
      }
    });
  };

  // Asegurar que writeBatch también audite (fsmem original no llamaba db.auditar en writeBatch!)
  F.writeBatch = () => {
    const b = origBatch();
    const ops = [];
    const set0 = b.set.bind(b), upd0 = b.update.bind(b), del0 = b.delete.bind(b), com0 = b.commit.bind(b);
    b.set = (r, d, o) => { ops.push([r.path, d, o && o.merge ? 'merge' : 'set']); return set0(r, d, o); };
    b.update = (r, d) => { ops.push([r.path, d, 'update']); return upd0(r, d); };
    b.delete = (r) => { ops.push([r.path, null, 'delete']); return del0(r); };
    b.commit = async () => {
      const antesMap = new Map();
      ops.forEach(([p]) => { const e = store.get(p); if (e) antesMap.set(p, JSON.parse(JSON.stringify(e.data))); });
      await com0();
      if (F.db.auditar) {
        const l = ops.map(([p, d, m]) => ({ path: p, mode: m, antes: antesMap.get(p) || null, data: d }));
        F.db.auditar(l, 'batch');
      }
    };
    return b;
  };
  void origSet; void origUpd; void origDel; void origAdd; void origTx;

  return {
    F,
    setFlujo: (f) => { flujoActual = f; console.log('[FLUJO] ' + f); },
    getFlujo: () => flujoActual,
    fallasAuditor,
    violacionesRules,
    violacionesInmutabilidad
  };
}

// --------------------------------------------------------------------------
// 2. Entorno mínimo de navegador + carga de módulos reales
// --------------------------------------------------------------------------
const sim = instalarFirestoreSim();
const { F } = sim;
const { doc, collection, runTransaction, writeBatch, serverTimestamp, increment, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy } = F;
const db = F.db;
const auth = { currentUser: { email: EMAIL, uid: 'qa-uid-1' } };

const lsMap = {};
const ssMap = {};
const domMap = {};
function mkEl(tag = 'div') {
  let html = '';
  const listeners = {};
  const el = {
    tagName: String(tag).toUpperCase(),
    value: '', checked: false, disabled: false, hidden: false,
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v || ''); },
    textContent: '', dataset: {}, options: [], selectedOptions: [],
    style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null,
    appendChild() {}, remove() {}, focus() {}, select() {}, setSelectionRange() {},
    addEventListener(ev, fn) {
      listeners[ev] = listeners[ev] || [];
      listeners[ev].push(fn);
      if (ev === 'click' && html.includes('data-lc="toda"')) {
        setTimeout(() => fn({ target: { closest: (s) => s === '[data-lc]' ? { dataset: { lc: 'toda' } } : null } }), 5);
      } else if (ev === 'click' && html.includes('data-lc="ok"')) {
        setTimeout(() => fn({ target: { closest: (s) => s === '[data-lc]' ? { dataset: { lc: 'ok' } } : null } }), 5);
      }
    },
    removeEventListener() {}, dispatchEvent() {},
    querySelector: (s) => (s === '.lc-n' ? { value: '1', focus() {}, select() {} } : null),
    querySelectorAll: () => []
  };
  return el;
}

globalThis.window = globalThis;
globalThis.document = {
  readyState: 'complete',
  body: { dataset: { userRole: 'superadmin' }, appendChild() {}, getAttribute: () => 'superadmin' },
  head: { appendChild() {} },
  location: { hash: '' },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  getElementById: (id) => domMap[id] || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: (tag) => mkEl(tag)
};
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
globalThis.localStorage = {
  getItem: (k) => (k in lsMap ? lsMap[k] : null),
  setItem: (k, v) => { lsMap[k] = String(v); },
  removeItem: (k) => { delete lsMap[k]; }
};
globalThis.sessionStorage = {
  getItem: (k) => (k in ssMap ? ssMap[k] : null),
  setItem: (k, v) => { ssMap[k] = String(v); },
  removeItem: (k) => { delete ssMap[k]; }
};
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, clipboard: { writeText: async () => {} } }, configurable: true });
globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
globalThis.Blob = class { constructor(parts, opt) { this.parts = parts; this.type = opt && opt.type; } };
globalThis.URL = { createObjectURL: () => 'blob:sim', revokeObjectURL() {} };

window.firebaseFirestore = F;
window.firebaseDb = db;
window.firebaseAuth = auth;
window.addEventListener = () => {};
window.removeEventListener = () => {};
window.confirm = () => true;
window.prompt = () => '';
const toasts = [];
window.showToast = (t, m, k) => toasts.push({ t, m, k });
window.showAlertCenter = () => {};
window.SAR_Progreso = {
  iniciar: () => ({ paso() {}, listo() {}, error() {} }),
  correr: async (_t, fn) => fn(),
  confirmar: async () => true,
  exito: async () => {},
  cargando: () => '',
  segundoPlano: () => ({ paso() {}, listo() {}, error() {} })
};
window.SAR_Cola = {
  hayConexion: async () => true,
  registrar() {},
  actualizar() {}
};
window.SAR_Utils = {
  parseDate: (s) => {
    if (!s || s === 'N/A' || s === 'S/R' || s === '—') return null;
    if (typeof s.toDate === 'function') return s.toDate();
    if (s instanceof Date) return isNaN(s) ? null : s;
    const tx = String(s).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(tx)) {
      const [y, m, d] = tx.slice(0, 10).split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    if (/^\d{4}-\d{2}$/.test(tx)) {
      const [y, m] = tx.split('-').map(Number);
      return new Date(y, m, 0);
    }
    const m1 = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(tx);
    if (m1) return new Date(Number(m1[3]), Number(m1[2]) - 1, Number(m1[1]));
    const m2 = /^(\d{1,2})[\/\-](\d{4})$/.exec(tx);
    if (m2) return new Date(Number(m2[2]), Number(m2[1]), 0);
    const d = new Date(tx);
    return isNaN(d) ? null : d;
  }
};
window.fefoCompare = (a, b) => {
  const t = (x) => {
    const d = window.SAR_Utils.parseDate(x && x.expirationDate);
    return d ? d.getTime() : Number.MAX_SAFE_INTEGER;
  };
  return t(a) - t(b);
};

// Cargar módulos reales
const M = require(R + 'movimientos.js');
require(R + 'correlativos.js');
const Res = require(R + 'reservas-inventario.js');
const BF = require(R + 'buscar-ficha.js');
const V = require(R + 'vida-producto.js');
const EM = require(R + 'existencias-maestro.js');
const K = require(R + 'kardex-producto.js');
require(R + 'saldos-contables.js');
const SC = window.SAR_Saldos;
const U = require(R + 'unificar-duplicados.js');
const FS = require(R + 'fusion-segura.js');
const Prc = require(R + 'precintos-inventario.js'); void Prc;
const B = require(R + 'bultos.js');
const L = require(R + 'lector-codigos.js');
require(R + 'traspaso-bodegas.js');
const T = window.SAR_Traspaso;
const Ub = require(R + 'ubicaciones.js');
const UB = require(R + 'ubicar.js');
const SOC = require(R + 'seguimiento-oc.js');
const ISOC = require(R + 'ingresos-sin-oc.js');
const Reg = require(R + 'regularizacion-ingresos.js');
const AE = require(R + 'actas-entrega.js');
const BR = require(R + 'bodega-recepcion.js');
require(R + 'cuadre-ingreso.js');
require(R + 'actas-merma.js');
require(R + 'ajuste-ui.js');

// Funciones extraídas reales de script.js
const S = fs.readFileSync(R + 'script.js', 'utf8');
const LIBRES = { doc, collection, runTransaction, writeBatch, serverTimestamp, increment, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy, db, auth, window, document, navigator, localStorage };
function cargarDeScript(marca, extra) {
  const txt = extraer(S, marca).replace(/^export /, '').replace(/^window\.[\w$]+ = /, '');
  const vars = { ...LIBRES, ...(extra || {}) };
  return new Function(...Object.keys(vars), 'return (' + txt + ')')(...Object.values(vars));
}
window.escapeHTML = cargarDeScript('window.escapeHTML = function');
window.SAR_celdaSegura = cargarDeScript('window.SAR_celdaSegura = function');
window.SAR_lotesAjuste = cargarDeScript('window.SAR_lotesAjuste = function');
window.ejecutarAjusteDirecto = cargarDeScript('window.ejecutarAjusteDirecto = async function');

// Evitar prompts interactivos de BuscarFicha durante simulación determinista
BF.preguntar = async (_q, cands) => {
  // Simula operador eligiendo la ficha coincidente exacta si existe por codigoMP/nombre; si no, crea ficha nueva
  if (cands && cands.length) return { ficha: cands[0].ficha };
  return { nueva: true, motivo: 'Producto distinto simulado' };
};
B.modalSeleccionImpresion = async () => ({ impreso: false });
B.reservarTramo = async () => 0;

// --------------------------------------------------------------------------
// 3. Helpers de consulta y auditoría de las 7 invariantes
// --------------------------------------------------------------------------
const num = (v) => Number(v) || 0;
const sumB = (d) => (Array.isArray(d.batches) ? d.batches : []).reduce((s, b) => s + num(b.quantity), 0);
const ver = async (col, id) => { const s = await getDoc(doc(db, col, id)); return s.exists() ? s.data() : null; };
const clone = (x) => JSON.parse(JSON.stringify(x));

const BODEGAS_TEST = ['Bodega Central', 'Bodega CAM', 'Bodega Transitoria', 'Bodega de Farmacia'];
const LOTES_TEST = ['LOTE-A', 'LOTE-B', 'LOTE-C', 'LOTE-D', 'LOTE-E', 'LOTE-F'];

const logBitacora = [];
const hallazgos = []; // { paso, severidad, invariante, titulo, detalle, delta, evidencia }

function addHallazgo(h) {
  hallazgos.push(h);
}

/**
 * Audita las 7 invariantes sobre TODAS las fichas vigentes de la simulación
 * (el producto oficial SAR-900001 y sus eventuales duplicados provisionales antes de fusionar),
 * y valida cada movimiento en Historial_Movimientos.
 */
async function auditarPaso(paso, flujo, movDesc, opts = {}) {
  const { scopeMode = 'familia', trackIds = null } = opts;
  const allIns = F.todos('Insumos');
  const vigentes = allIns.filter(x => EM.esVigente(x) && (!trackIds || trackIds.includes(x.id)));
  const fusionados = allIns.filter(x => !EM.esVigente(x) && (!trackIds || trackIds.includes(x.id)));
  const movsAll = F.todos('Historial_Movimientos');
  const movsScope = movsAll.filter(m => !opts.excludeMovIds || !opts.excludeMovIds.has(m.id));
  const bultosAll = F.todos('Contadores').filter(x => x.tipo === 'bulto' && x.nivel !== 'unidad');

  const criticasPaso = [];
  const regCrit = (invariante, titulo, detalle, delta, evidencia) => {
    const h = { paso, severidad: 'CRITICA', invariante, titulo, detalle, delta, evidencia };
    criticasPaso.push(h);
    addHallazgo(h);
  };

  // --- INVARIANTE 1: Cuadre documento vs. lotes (quantity === sum(batches)) ---
  let inv1Ok = true;
  allIns.forEach(d => {
    if (!EM.esVigente(d)) {
      if (num(d.quantity) !== 0 || (Array.isArray(d.batches) && d.batches.length > 0)) {
        inv1Ok = false;
        regCrit(1, 'Ficha fusionada conserva stock o lotes', `${d.id}: quantity=${d.quantity}, batches=${(d.batches || []).length}`, num(d.quantity), d);
      }
      return;
    }
    const qDoc = num(d.quantity);
    const qBatches = sumB(d);
    if (qDoc < 0) {
      inv1Ok = false;
      regCrit(1, 'quantity negativo en ficha', `${d.id} (${d.location}) quantity=${qDoc}`, qDoc, d);
    }
    (d.batches || []).forEach(b => {
      if (num(b.quantity) < 0) {
        inv1Ok = false;
        regCrit(1, 'Lote con cantidad negativa', `${d.id} (${d.location}) lote=${b.batch} qty=${b.quantity}`, num(b.quantity), b);
      }
    });
    if (qDoc !== qBatches) {
      inv1Ok = false;
      regCrit(1, 'Descuadre doc.quantity vs sum(batches)', `${d.id} (${d.location}): quantity=${qDoc}, sum(batches)=${qBatches}`, qDoc - qBatches, { batches: d.batches });
    }
  });

  // --- INVARIANTE 5: Fórmulas Contable / Disponible / Físico + exclusión FUSIONADO ---
  const docsInputEM = vigentes.map(d => ({ id: d.id, data: d }));
  const docsInputConFus = allIns.filter(x => !trackIds || trackIds.includes(x.id)).map(d => ({ id: d.id, data: d }));
  const agrupadosCeros = EM.agrupar(docsInputConFus, { locFilter: 'all', statFilter: 'all', incluirCeros: true });
  // Verificar que ninguna ficha FUSIONADO se filtre a EM.agrupar
  const fugados = agrupadosCeros.filter(g => g.fichas.some(f => !EM.esVigente(f.data)));
  if (fugados.length) {
    regCrit(5, 'Ficha FUSIONADO incluida en ExistenciasMaestro', `Grupos con fusionado: ${fugados.map(g => g.clave).join(', ')}`, fugados.length, fugados);
  }

  let contableRealTotal = 0;
  let disponibleRealTotal = 0;
  let fisicoRealTotal = 0;
  let sobregiroRealTotal = 0;
  let reservadoRealTotal = 0;
  const contablePorBodega = new Map();
  const lotesReales = new Map();

  vigentes.forEach(d => {
    const s = EM.saldosDeFicha(d);
    const bod = String(d.location || d.bodegaNombre || 'Bodega Central').trim();
    contableRealTotal += s.contable;
    disponibleRealTotal += s.disponible;
    fisicoRealTotal += s.fisico;
    sobregiroRealTotal += s.sobregiro;
    reservadoRealTotal += s.reservado;
    contablePorBodega.set(bod, (contablePorBodega.get(bod) || 0) + s.contable);
    (d.batches || []).forEach(b => {
      const kl = String(b.batch || 'S/L').trim().toUpperCase();
      lotesReales.set(kl, (lotesReales.get(kl) || 0) + num(b.quantity));
    });
  });

  // Saldos de SAR_ExistenciasMaestro y SAR_Saldos.fila sobre las fichas vigentes
  const gruposEM = EM.agrupar(docsInputEM, { locFilter: 'all', statFilter: 'all' });
  const contableEM = gruposEM.reduce((s, g) => s + g.contableTotal, 0);
  const disponibleEM = gruposEM.reduce((s, g) => s + g.disponibleTotal, 0);
  const fisicoEM = gruposEM.reduce((s, g) => s + g.fisicoTotal, 0);
  const filasSaldos = vigentes.map(d => SC.fila(d.id, d));
  const contableSaldos = filasSaldos.reduce((s, r) => s + r.contable, 0);
  const disponibleSaldos = filasSaldos.reduce((s, r) => s + r.disp, 0);

  if (contableEM !== contableRealTotal || disponibleEM !== disponibleRealTotal || fisicoEM !== fisicoRealTotal) {
    regCrit(5, 'SAR_ExistenciasMaestro difiere de fórmulas reales', `EM(C=${contableEM}, D=${disponibleEM}, F=${fisicoEM}) vs Real(C=${contableRealTotal}, D=${disponibleRealTotal}, F=${fisicoRealTotal})`, contableEM - contableRealTotal, gruposEM);
  }
  if (contableSaldos !== contableRealTotal || disponibleSaldos !== disponibleRealTotal) {
    regCrit(5, 'SAR_Saldos.fila difiere de fórmulas reales', `Saldos(C=${contableSaldos}, D=${disponibleSaldos}) vs Real(C=${contableRealTotal}, D=${disponibleRealTotal})`, contableSaldos - contableRealTotal, filasSaldos);
  }

  // --- INVARIANTE 2, 3, 4: Kardex Global / Bodega / Lote ---
  // Para probar también cargarMovimientosProducto real sobre producto oficial tras fusión:
  let movsKardex = movsScope;
  if (opts.kardexViaFirestore && opts.maestroId) {
    const cargado = await K.cargarMovimientosProducto({
      ids: opts.idsProducto || [opts.maestroId],
      nombres: opts.nombresProducto || [],
      aliases: opts.aliasesProducto || []
    });
    movsKardex = cargado.movimientos.filter(m => !opts.excludeMovIds || !opts.excludeMovIds.has(m.id));
  }

  const kGlobal = K.construirKardex(movsKardex, { bodega: '', orden: 'asc' });
  const kGlobSaldo = kGlobal.resumen.saldoContableFinal;
  const kGlobDisp = kGlobal.resumen.saldoDisponibleFinal;
  const diffGlobal = kGlobSaldo - contableRealTotal;
  if (diffGlobal !== 0) {
    regCrit(2, 'Descuadre Kardex Global vs Contable Consolidado', `KardexGlobal=${kGlobSaldo} vs ContableReal=${contableRealTotal} (scope=${scopeMode})`, diffGlobal, { kResumen: kGlobal.resumen, ultMov: movsKardex[movsKardex.length - 1] });
  }

  let inv3Ok = true;
  const diffBodegas = [];
  for (const bod of BODEGAS_TEST) {
    const kb = K.construirKardex(movsKardex, { bodega: bod, orden: 'asc' });
    const realBod = contablePorBodega.get(bod) || 0;
    const dBod = kb.resumen.saldoContableFinal - realBod;
    if (dBod !== 0) {
      inv3Ok = false;
      diffBodegas.push(`${bod}:K=${kb.resumen.saldoContableFinal}/R=${realBod}(d=${dBod})`);
      regCrit(3, `Descuadre Kardex por bodega (${bod})`, `Kardex(${bod})=${kb.resumen.saldoContableFinal} vs ContableReal=${realBod}`, dBod, { filas: kb.filas.map(f => ({ t: f.tipoRaw, dC: f.deltaContable, o: f.bodegaOrigen, dest: f.bodegaDestino, doc: f.referencia })) });
    }
  }

  let inv4Ok = true;
  const diffLotes = [];
  for (const lt of LOTES_TEST) {
    const realLt = lotesReales.get(lt) || 0;
    const tieneMovLt = movsKardex.some(m => K.cantidadParaLote(m, lt) > 0 || String(m.batch || '').toUpperCase() === lt);
    if (realLt === 0 && !tieneMovLt) continue;
    const kl = K.construirKardex(movsKardex, { bodega: '', lote: lt, orden: 'asc' });
    // Nota: en bodegas donde hubo sobregiro o entrega SIN-RESPALDO sin lote especificado, comparamos contra saldo de lote en stock
    const dLt = kl.resumen.saldoContableFinal - realLt;
    if (dLt !== 0) {
      inv4Ok = false;
      diffLotes.push(`${lt}:K=${kl.resumen.saldoContableFinal}/R=${realLt}(d=${dLt})`);
      regCrit(4, `Descuadre Kardex por lote (${lt})`, `Kardex(${lt})=${kl.resumen.saldoContableFinal} vs StockRealLote=${realLt}`, dLt, { filas: kl.filas.map(f => ({ t: f.tipoRaw, dC: f.deltaContable, lotes: f.lotes, doc: f.referencia })) });
    }
  }

  // --- INVARIANTE 6: Integridad de Bultos LPN ---
  const bultosActivos = bultosAll.filter(b => !b.anulado && !['VACIA', 'ENTREGADA', 'ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase()));
  const sumaCajasPorBodLote = new Map();
  bultosActivos.forEach(b => {
    if (b.bodega !== B.bodegaActualDe(b)) {
      regCrit(6, 'LPN bodega !== bodegaActual', `${b.folio}: bodega="${b.bodega}" vs bodegaActual="${b.bodegaActual}"`, 0, b);
    }
    const ficha = b.insumoId ? allIns.find(x => x.id === b.insumoId) : null;
    if (b.insumoId && (!ficha || !EM.esVigente(ficha) || String(ficha.location || '').trim() !== String(b.bodegaActual || b.bodega || '').trim())) {
      regCrit(6, 'LPN insumoId inconsistente', `${b.folio}: insumoId=${b.insumoId} apunta a ${ficha ? `${ficha.location} (estado=${ficha.estado || 'ACTIVO'})` : 'INEXISTENTE'} vs bulto.bodegaActual=${b.bodegaActual || b.bodega}`, 0, b);
    }
    if (b.nivel !== 'interior') {
      const kl = `${String(b.bodegaActual || b.bodega || '').trim()}|${String(b.lote || 'S/L').trim().toUpperCase()}`;
      sumaCajasPorBodLote.set(kl, (sumaCajasPorBodLote.get(kl) || 0) + num(b.contenido));
    }
  });
  sumaCajasPorBodLote.forEach((totB, kl) => {
    const [bod, lt] = kl.split('|');
    const fichBod = vigentes.filter(d => String(d.location || '').trim() === bod);
    const hayLote = fichBod.reduce((s, d) => s + (d.batches || []).filter(x => String(x.batch || 'S/L').trim().toUpperCase() === lt).reduce((a, x) => a + num(x.quantity), 0), 0);
    // Las reservas pendientes aún mantienen la caja físicamente en bodega (solo baja cuando se confirma/entrega el acta)
    let resLote = 0;
    const fichIds = new Set(fichBod.map(d => d.id));
    F.todos('Actas_Entrega').filter(a => a && a.estado === 'EMITIDA' && a.reservaStock && a.confirmacion && a.confirmacion.estado === 'PENDIENTE').forEach(a => {
      (a.items || []).forEach(it => {
        if (!fichIds.has(it.id) || !it.reserva || !Array.isArray(it.reserva.lotes)) return;
        it.reserva.lotes.forEach(ul => {
          if ((String(ul.batch || 'S/L').trim().toUpperCase() || 'S/L') === lt) resLote += num(ul.used != null ? ul.used : ul.quantity);
        });
      });
    });
    const fisicoLote = hayLote + resLote;
    if (totB > fisicoLote) {
      regCrit(6, 'Saldo LPN supera stock físico del lote en bodega', `${kl}: sumBultos=${totB} > fisicoLote=${fisicoLote} (enSistema=${hayLote}, reservado=${resLote})`, totB - fisicoLote, { bod, lt, totB, hayLote, resLote });
    }
  });

  // --- INVARIANTE 7: firestore.rules + auditoría transaccional ---
  const errsRulesPaso = sim.violacionesRules.filter(v => !v._reported);
  errsRulesPaso.forEach(v => { v._reported = true; regCrit(7, 'Violación firestore.rules (movOk/MAX_CAMPOS)', `${v.id} (${v.type}): ${v.errs.join('; ')}`, 1, v); });
  const errsInmutPaso = sim.violacionesInmutabilidad.filter(v => !v._reported);
  errsInmutPaso.forEach(v => { v._reported = true; regCrit(7, 'Violación inmutabilidad Historial_Movimientos', `${v.id}: operación ${v.op}`, 1, v); });
  const errsAudPaso = sim.fallasAuditor.filter(v => !v._reported);
  errsAudPaso.forEach(v => { v._reported = true; regCrit(7, 'Descuadre transaccional en auditor.js', `${v.id}: dStock=${v.cambioStock} vs dMov=${v.deltaMovs}`, num(v.cambioStock) - num(v.deltaMovs), v); });

  const kLabel = `G:${diffGlobal === 0 ? 'OK' : diffGlobal} / B:${inv3Ok ? 'OK' : diffBodegas.join(',')} / L:${inv4Ok ? 'OK' : diffLotes.join(',')}`;
  const filaLog = {
    paso,
    flujo,
    movimiento: movDesc,
    contableGlobal: contableRealTotal,
    disponibleGlobal: disponibleRealTotal,
    cuadreLotes: inv1Ok ? 'OK' : 'DISCREPANCIA',
    cuadreKardex: kLabel,
    estado: criticasPaso.length ? `DISCREPANCIA (${criticasPaso.length})` : 'OK'
  };
  logBitacora.push(filaLog);
  return { contableRealTotal, disponibleRealTotal, fisicoRealTotal, sobregiroRealTotal, reservadoRealTotal, kGlobSaldo, kGlobDisp, fusionados: fusionados.length, criticasPaso };
}

// --------------------------------------------------------------------------
// 4. Ejecución del guion secuencial (Bloques 1 al 6)
// --------------------------------------------------------------------------
const _watchdog = setTimeout(() => {
  console.error('[WATCHDOG TIMEOUT 20s] Ultimo flujo:', sim.getFlujo());
  process.exit(2);
}, 20000);
(async () => {
  const anio = new Date().getFullYear();

  // Sembrar catálogos mínimos no transaccionales (bodegas, racks, contadores, OC de prueba, ficha oficial en 0)
  db.sembrando = true;
  await setDoc(doc(db, 'Bodegas', 'bod-central'), { name: 'Bodega Central', prefijo: 'CEN', usaEstantes: true, isActive: true });
  await setDoc(doc(db, 'Bodegas', 'bod-cam'), { name: 'Bodega CAM', prefijo: 'CAM', usaEstantes: true, isActive: true });
  await setDoc(doc(db, 'Bodegas', 'bod-trans'), { name: 'Bodega Transitoria', isActive: true });
  await setDoc(doc(db, 'Bodegas', 'bod-farm'), { name: 'Bodega de Farmacia', isActive: true });

  const racksCentral = Ub.planContenedor({ prefijo: 'CEN', bodegaId: 'bod-central', tipo: 'estante', nombre: 'Estante Central 1', repisas: 2, existentes: [] });
  await Ub.crear('bod-central', racksCentral);
  const racksCam = Ub.planContenedor({ prefijo: 'CAM', bodegaId: 'bod-cam', tipo: 'estante', nombre: 'Estante CAM 1', repisas: 2, existentes: [] });
  await Ub.crear('bod-cam', racksCam);

  await setDoc(doc(db, 'Contadores', `correlativo-bultos-${anio}`), { valor: 0 });
  await setDoc(doc(db, 'Contadores', `acta-${anio}`), { ultimo: 0, anio });
  await setDoc(doc(db, 'Contadores', `acta-merma-${anio}`), { ultimo: 0, anio });

  // Ficha maestra oficial inicial en Bodega Central con stock 0 para enlazar SAR-900001
  const PROD_NOMBRE = 'APOSITO ESTERIL SIMULACION 10X10 CM';
  const ID_OFICIAL_CEN = 'sar-900001-central';
  await setDoc(doc(db, 'Insumos', ID_OFICIAL_CEN), {
    name: PROD_NOMBRE,
    name_lowercase: PROD_NOMBRE.toLowerCase(),
    codigoSAR: 'SAR-900001',
    codigoMP: '900001',
    category: 'Curacion',
    location: 'Bodega Central',
    bodegaId: 'bod-central',
    bodegaNombre: 'Bodega Central',
    quantity: 0,
    batches: [],
    criticalLimit: 20,
    unitPrice: 500
  });

  // OC en Seguimiento_OC para el paso 1.1
  await setDoc(doc(db, 'Seguimiento_OC', 'oc-test-1'), {
    numeroOC: '1298355-900-SE26',
    proveedor: 'PROVEEDOR QA SPA',
    estado: 'ENVIADA',
    lineas: [{
      descripcion: PROD_NOMBRE,
      codigoMP: '900001',
      insumoName: PROD_NOMBRE,
      dist: { c1: 100 },
      recibido: { c1: 0 },
      ingresado: { c1: 0 },
      entregado: { c1: 0 }
    }],
    recepciones: []
  });
  db.sembrando = false;

  // ================== BLOQUE 1: INGRESOS (3 vías + 2 #N/A) ==================
  // 1.1 Ingreso por OC (Lote A, 100 u. en Bodega Central) + 2 bultos LPN (60 u. y 40 u.)
  sim.setFlujo('1.1 INGRESO_OC + BULTOS LPN');
  const ocData = { id: 'oc-test-1', ...(await ver('Seguimiento_OC', 'oc-test-1')) };
  await SOC.recepcionConStock(ocData, {
    provDoc: 'PROVEEDOR QA SPA',
    recId: `REC-${anio}-90001`,
    hora: '09:00',
    key: 'c1',
    det: [{ i: 0, insumoName: PROD_NOMBRE, cantidad: 100, lote: 'LOTE-A', vence: '2027-03-31', cajas: 1 }],
    incidencias: [],
    guia: 'G-90001',
    fecha: '2026-12-01',
    obs: 'Recepción OC simulación WMS',
    notificar: false,
    ingresaStock: true,
    central: 'Bodega Central',
    interactivo: false
  });
  const lpn60 = await B.crear({
    nombre: PROD_NOMBRE, insumoId: ID_OFICIAL_CEN, codigoSAR: 'SAR-900001', codigoMP: '900001',
    bodega: 'Bodega Central', lote: 'LOTE-A', vence: '2027-03-31', total: 60, cajas: 1,
    proveedor: 'PROVEEDOR QA SPA', oc: '1298355-900-SE26', rec: `REC-${anio}-90001`, fechaRecepcion: '2026-12-01'
  });
  const lpn40 = await B.crear({
    nombre: PROD_NOMBRE, insumoId: ID_OFICIAL_CEN, codigoSAR: 'SAR-900001', codigoMP: '900001',
    bodega: 'Bodega Central', lote: 'LOTE-A', vence: '2027-03-31', total: 40, cajas: 1,
    proveedor: 'PROVEEDOR QA SPA', oc: '1298355-900-SE26', rec: `REC-${anio}-90001`, fechaRecepcion: '2026-12-01'
  });
  const BUL1 = lpn60[0].folio;
  const BUL2 = lpn40[0].folio;
  await auditarPaso('1.1', 'Ingreso OC + 2 Bultos LPN', `INGRESO_OC PROVEEDOR -> Bodega Central (+100 ${BUL1}/60, ${BUL2}/40)`);

  // 1.2 Ingreso sin OC (Lote B, vencimiento lejano, 50 u. en Bodega Central)
  sim.setFlujo('1.2 INGRESO SIN OC');
  await ISOC.confirmar({
    opId: 'sim-isoc-1',
    folio: `ING-${anio}-90001`,
    motivo: 'cenabast',
    origen: 'CENABAST QA',
    documento: 'G-90002',
    destino: { nombre: 'Bodega Central', id: 'bod-central' },
    lineas: [{ nombre: PROD_NOMBRE, insumoId: ID_OFICIAL_CEN, tipoInsumo: 'medico', category: 'Curacion', lote: 'LOTE-B', vence: '12/2029', cantidad: 50, codigoMP: '900001' }]
  });
  await auditarPaso('1.2', 'Ingreso sin OC (LOTE-B)', 'INGRESO_PROVEEDOR CENABAST -> Bodega Central (+50)');

  // 1.3 Regularización de ingreso (Lote C, 30 u. en Bodega CAM para SAR-900001)
  sim.setFlujo('1.3 REGULARIZACION CAM');
  // Crear ficha en CAM SIN codigoSAR para verificar que Regularización herede SAR-900001 automáticamente entre bodegas
  const ID_OFICIAL_CAM = 'sar-900001-cam';
  db.sembrando = true;
  await setDoc(doc(db, 'Insumos', ID_OFICIAL_CAM), {
    name: PROD_NOMBRE,
    name_lowercase: PROD_NOMBRE.toLowerCase(),
    codigoMP: '900001',
    category: 'Curacion',
    location: 'Bodega CAM',
    bodegaId: 'bod-cam',
    bodegaNombre: 'Bodega CAM',
    quantity: 0,
    batches: [],
    criticalLimit: 20,
    unitPrice: 500
  });
  db.sembrando = false;
  const mkIn = (val, extra = {}) => Object.assign(mkEl('input'), { value: String(val), ...extra });
  Object.assign(domMap, {
    'reg-insumo': mkIn(PROD_NOMBRE),
    'reg-lote': mkIn('LOTE-C'),
    'reg-sin-lote': mkIn('', { checked: false }),
    'reg-vence': mkIn('2028-06-30'),
    'reg-sin-vence': mkIn('', { checked: false }),
    'reg-tipoInsumo': mkIn('medico'),
    'reg-cantidad': mkIn('30'),
    'reg-u-interior': mkIn('30'),
    'reg-categoria': mkIn('Curacion'),
    'reg-proveedor': mkIn('PROVEEDOR REG'),
    'reg-bodega': mkIn('Bodega CAM', { selectedOptions: [{ dataset: { id: 'bod-cam' } }] }),
    'reg-oc': mkIn(''),
    'reg-codigoMP': mkIn('900001'),
    'reg-tipoCompra': mkIn('S/I'),
    'reg-obs': mkIn('Regularización inicial CAM'),
    'reg-btn-submit': mkEl('button')
  });
  await Reg._pruebas.recargar();
  await Reg._pruebas.guardar();
  const camPostReg = await ver('Insumos', ID_OFICIAL_CAM);
  assert.strictEqual(camPostReg && camPostReg.codigoSAR, 'SAR-900001', '1.3 regularización debe heredar codigoSAR entre bodegas');
  await auditarPaso('1.3', 'Regularización CAM (LOTE-C)', 'INGRESO_LEVANTAMIENTO AJUSTE -> Bodega CAM (+30)');

  // 1.4 Ingreso provisional #N/A en Bodega de Farmacia (40 u., LOTE-F)
  sim.setFlujo('1.4 INGRESO PROVISIONAL #N/A FARMACIA');
  const NOMBRE_NA_FARM = 'APOSITO ESTERIL SIMULACION 10X10';
  const ID_NA_FARM = 'ing_aposito-esteril-simulacion-10x10__bodega-de-farmacia';
  await ISOC.confirmar({
    opId: 'sim-isoc-na-farm',
    folio: `ING-${anio}-90002`,
    motivo: 'donacion',
    origen: 'DONANTE QA',
    documento: 'ACTA-QA-1',
    destino: { nombre: 'Bodega de Farmacia', id: 'bod-farm' },
    lineas: [{ nombre: NOMBRE_NA_FARM, tipoInsumo: 'medico', category: 'General', lote: 'LOTE-F', vence: '09/2028', cantidad: 40 }],
    acta: { nombre: 'acta-donacion.pdf', partes: 1 }
  }, { buscarFicha: null });
  // Marcar como provisional #N/A explícito (simulando estado actual de producción en Farmacia)
  const docNaFarm = await ver('Insumos', ID_NA_FARM);
  if (docNaFarm && !docNaFarm.provisional) {
    db.sembrando = true;
    await updateDoc(doc(db, 'Insumos', ID_NA_FARM), { provisional: true, codigoSAR: '#N/A' });
    db.sembrando = false;
  }
  await auditarPaso('1.4', 'Ingreso provisional #N/A Farmacia', 'INGRESO_PROVEEDOR DONANTE -> Bodega de Farmacia (+40 LOTE-F)');

  // 1.5 Ingreso provisional #N/A en Bodega Central (25 u. LOTE-A + 15 u. LOTE-D)
  sim.setFlujo('1.5 INGRESO PROVISIONAL #N/A CENTRAL');
  const NOMBRE_NA_CEN = 'APOSITO ESTERIL SIM 10 X 10 CM';
  const ID_NA_CEN = 'ing_aposito-esteril-sim-10-x-10-cm__bodega-central';
  await ISOC.confirmar({
    opId: 'sim-isoc-na-cen',
    folio: `ING-${anio}-90003`,
    motivo: 'cenabast',
    origen: 'PROVEEDOR PROV',
    documento: 'FC-QA-1',
    destino: { nombre: 'Bodega Central', id: 'bod-central' },
    lineas: [
      { nombre: NOMBRE_NA_CEN, tipoInsumo: 'medico', category: 'General', lote: 'LOTE-A', vence: '2027-03-31', cantidad: 25 },
      { nombre: NOMBRE_NA_CEN, tipoInsumo: 'medico', category: 'General', lote: 'LOTE-D', vence: '2028-11-30', cantidad: 15 }
    ]
  }, { buscarFicha: null });
  db.sembrando = true;
  await updateDoc(doc(db, 'Insumos', ID_NA_CEN), { provisional: true, codigoSAR: '#N/A' });
  db.sembrando = false;
  await auditarPaso('1.5', 'Ingreso provisional #N/A Central', 'INGRESO_PROVEEDOR -> Bodega Central (+25 LOTE-A, +15 LOTE-D)');

  // ================== BLOQUE 2: UBICACIÓN FÍSICA ==================
  sim.setFlujo('2.1 UBICAR LPN EN BODEGA CENTRAL');
  const estCen = UB.nuevoEstado(await UB.resolverUbicacion('CEN-E01-R1'));
  estCen.lineas = UB.agregarLinea(estCen.lineas, {
    tipo: 'bodega', insumoId: ID_OFICIAL_CEN, nombre: PROD_NOMBRE,
    lote: 'LOTE-A', vence: '2027-03-31', bodegaOrigen: 'Bodega Central',
    qty: 60, caja: { folio: BUL1 }
  }, estCen.hechas).lineas;
  const rUb1 = await UB.ubicar(estCen);
  assert.strictEqual(rUb1.ok, 1, '2.1 ubicar debe resultar ok=1: ' + JSON.stringify(rUb1.errores));

  // Verificar ubicacionActual en el bulto, re-escaneo y ExistenciasMaestro
  const b1Ubicado = await B.leerLeido(BUL1);
  if (!b1Ubicado || !b1Ubicado.b || !b1Ubicado.b.ubicacionActual || b1Ubicado.b.ubicacionActual.codigo !== 'CEN-E01-R1') {
    addHallazgo({ paso: '2.1', severidad: 'ALTA', invariante: 6, titulo: 'ubicacionActual ausente tras Ubicar en misma bodega', detalle: `${BUL1}: ubicacionActual=${JSON.stringify(b1Ubicado && b1Ubicado.b && b1Ubicado.b.ubicacionActual)}`, delta: 0 });
  }
  const asigMapActual = await UB.mapaAsignaciones();
  const grupoPostUb = EM.agrupar(F.todos('Insumos').filter(x => EM.esVigente(x) && x.codigoSAR === 'SAR-900001').map(d => ({ id: d.id, data: d })));
  const desgPostUb = grupoPostUb.length ? EM.construirDesglose(grupoPostUb[0], { incluirCeros: false, asignacionesMap: asigMapActual }) : { visibles: [] };
  const filaUbCen = desgPostUb.visibles.find(x => x.bodega === 'Bodega Central' && x.lote === 'LOTE-A');
  if (!filaUbCen || !String(filaUbCen.ubicacion || '').includes('CEN-E01-R1')) {
    addHallazgo({
      paso: '2.1',
      severidad: 'MEDIA',
      invariante: 6,
      titulo: 'Desglose de Existencias muestra "Sin asignar" tras ubicar bulto en CEN-E01-R1',
      detalle: `Se esperaba CEN-E01-R1 y se obtuvo '${filaUbCen ? filaUbCen.ubicacion : 'N/A'}'`,
      delta: 0,
      evidencia: filaUbCen
    });
  }
  await auditarPaso('2.1', 'Ubicación física BUL1 en CEN-E01-R1', `traspaso (misma bodega) Bodega Central -> CEN-E01-R1 (${BUL1}/60)`);

  // ================== BLOQUE 3: TRASPASOS (COMPLETO, PARCIAL, BLOQUEO, REUBICACIÓN) ==================
  // 3.1 Traspaso COMPLETO escaneando BUL1 sin elegir origen previo (Central -> CAM)
  sim.setFlujo('3.1 TRASPASO COMPLETO LPN');
  let origenAuto = '';
  const lpnSc1 = await L.interpretar(BUL1, { bodega: () => origenAuto, strictBodega: true, productos: () => [], leidos: new Map() });
  const vAuto1 = T.validarBodegaBultoTraspaso({ folio: lpnSc1.caja && lpnSc1.caja.folio, bodegaActual: lpnSc1.bodegaActual, ubicacionActual: lpnSc1.ubicacionActual }, origenAuto);
  assert.strictEqual(vAuto1.ok, true);
  assert.strictEqual(vAuto1.autoOrigen, true);
  origenAuto = vAuto1.bodega;
  const movComp = await T.moverUno(ID_OFICIAL_CEN, origenAuto, 'Bodega CAM', [{ clave: 'LOTE-A|2027-03-31', qty: 60 }], 'Traspaso completo LPN', {
    cajas: [{ folio: BUL1, qty: 60 }], destinoCaja: 'Bodega CAM', directo: true
  });
  assert.strictEqual(movComp.destinoId, ID_OFICIAL_CAM);
  const b1TrasComp = await B.leerLeido(BUL1);
  if (b1TrasComp.b.bodegaActual !== 'Bodega CAM' || b1TrasComp.b.ubicacionActual !== null || b1TrasComp.b.insumoId !== ID_OFICIAL_CAM) {
    addHallazgo({ paso: '3.1', severidad: 'CRITICA', invariante: 6, titulo: 'LPN no actualizó bodegaActual/ubicacionActual/insumoId tras traspaso completo', detalle: JSON.stringify(b1TrasComp.b), delta: 0 });
  }
  await auditarPaso('3.1', 'Traspaso completo LPN (Central -> CAM)', `traspaso Bodega Central -> Bodega CAM (-60/+60, ${BUL1})`);

  // 3.2 Traspaso PARCIAL sacando 15 u. de BUL2 (40 u., LOTE-A) Central -> Transitoria
  sim.setFlujo('3.2 TRASPASO PARCIAL LPN');
  await T.moverUno(ID_OFICIAL_CEN, 'Bodega Central', 'Bodega Transitoria', [{ clave: 'LOTE-A|2027-03-31', qty: 15 }], 'Traspaso parcial 15 u.', {
    cajas: [{ folio: BUL2, qty: 15 }], destinoCaja: 'Bodega Transitoria', directo: true
  });
  const b2TrasParc = await B.leerLeido(BUL2);
  if (b2TrasParc.b.bodegaActual !== 'Bodega Central' || b2TrasParc.b.contenido !== 25 || b2TrasParc.b.insumoId !== ID_OFICIAL_CEN) {
    addHallazgo({ paso: '3.2', severidad: 'CRITICA', invariante: 6, titulo: 'LPN en traspaso parcial perdió bodega o contenido', detalle: JSON.stringify(b2TrasParc.b), delta: 0 });
  }
  await auditarPaso('3.2', 'Traspaso parcial 15/40 u. (BUL2)', `traspaso Bodega Central -> Bodega Transitoria (-15/+15, ${BUL2} queda 25 u.)`);

  // 3.3 Bloqueo de escaneo cruzado (origen fijado en Central, escanear BUL1 en CAM)
  sim.setFlujo('3.3 BLOQUEO ESCANEO CRUZADO');
  const vCross = T.validarBodegaBultoTraspaso(b1TrasComp.b, 'Bodega Central');
  const lCross = await L.interpretar(BUL1, { bodega: () => 'Bodega Central', strictBodega: true, productos: () => [], leidos: new Map() });
  assert.strictEqual(vCross.ok, false, '3.3 validarBodegaBultoTraspaso debe bloquear mezcla');
  assert.strictEqual(lCross, null, '3.3 strictBodega debe devolver null al mezclar');
  await auditarPaso('3.3', 'Bloqueo escaneo cruzado LPN', `Sin movimiento (bloqueo Central vs ${BUL1} en CAM)`);

  // 3.4 Reubicación de BUL1 en CAM-E01-R1 (Bodega CAM)
  sim.setFlujo('3.4 REUBICAR BUL1 EN CAM-E01-R1');
  const estCam = UB.nuevoEstado(await UB.resolverUbicacion('CAM-E01-R1'));
  estCam.lineas = UB.agregarLinea(estCam.lineas, {
    tipo: 'bodega', insumoId: ID_OFICIAL_CAM, nombre: PROD_NOMBRE,
    lote: 'LOTE-A', vence: '2027-03-31', bodegaOrigen: 'Bodega CAM',
    qty: 60, caja: { folio: BUL1 }
  }, estCam.hechas).lineas;
  const rUbCam = await UB.ubicar(estCam);
  assert.strictEqual(rUbCam.ok, 1, '3.4 ubicar CAM debe resultar ok=1: ' + JSON.stringify(rUbCam.errores));
  const b1Reub = await B.leerLeido(BUL1);
  if (!b1Reub.b.ubicacionActual || b1Reub.b.ubicacionActual.codigo !== 'CAM-E01-R1' || b1Reub.b.bodegaActual !== 'Bodega CAM') {
    addHallazgo({ paso: '3.4', severidad: 'ALTA', invariante: 6, titulo: 'Reubicación en CAM no reflejada en bulto', detalle: JSON.stringify(b1Reub.b), delta: 0 });
  }
  await auditarPaso('3.4', 'Reubicación BUL1 en CAM-E01-R1', `traspaso Bodega CAM -> CAM-E01-R1 (${BUL1}/60)`);

  // ================== BLOQUE 4: FUSIÓN MULTI-BODEGA Y ANTI-REDUPLICACIÓN ==================
  // 4.1 Fusionar los dos #N/A hacia SAR-900001
  sim.setFlujo('4.1 FUSION MULTI-BODEGA');
  const preview = await FS.previsualizarMultiBodega(ID_OFICIAL_CEN, [ID_NA_FARM, ID_NA_CEN]);
  const acFarm = preview.plan.operaciones.find(a => a.bodega === 'Bodega de Farmacia');
  const acCen = preview.plan.operaciones.find(a => a.bodega === 'Bodega Central');
  if (!acFarm || acFarm.tipo !== 'ADOPTAR_EN_BODEGA') {
    addHallazgo({ paso: '4.1', severidad: 'CRITICA', invariante: 5, titulo: 'Farmacia no planificada como ADOPTAR_EN_BODEGA', detalle: JSON.stringify(preview.plan.operaciones), delta: 0 });
  }
  if (!acCen || acCen.tipo !== 'FUSIONAR_MISMA_BODEGA') {
    addHallazgo({ paso: '4.1', severidad: 'CRITICA', invariante: 5, titulo: 'Central no planificada como FUSIONAR_MISMA_BODEGA', detalle: JSON.stringify(preview.plan.operaciones), delta: 0 });
  }
  const rFus = await FS.unirMultiBodega(ID_OFICIAL_CEN, [ID_NA_FARM, ID_NA_CEN], EMAIL);
  const docFarmPost = await ver('Insumos', ID_NA_FARM);
  if (!docFarmPost || docFarmPost.location !== 'Bodega de Farmacia' || docFarmPost.quantity !== 40 || docFarmPost.codigoSAR !== 'SAR-900001') {
    addHallazgo({ paso: '4.1', severidad: 'CRITICA', invariante: 5, titulo: 'Ficha adoptada en Farmacia movida o con código incorrecto', detalle: JSON.stringify(docFarmPost), delta: 0 });
  }
  const maestroPost = await ver('Insumos', ID_OFICIAL_CEN);
  // Pre-fusión: Central tenía 100(LOTE-A OC) + 50(LOTE-B) - 60(LOTE-A BUL1) - 15(LOTE-A BUL2) = 75 u. (25 LOTE-A + 50 LOTE-B) + 40 u. de #N/A Central (25 LOTE-A + 15 LOTE-D) = 115 u.
  if (!maestroPost || maestroPost.quantity !== 115) {
    addHallazgo({ paso: '4.1', severidad: 'CRITICA', invariante: 1, titulo: 'Total en Central post-fusión incorrecto', detalle: `esperado=115, obtenido=${maestroPost && maestroPost.quantity}`, delta: (maestroPost ? maestroPost.quantity : 0) - 115 });
  }
  const docCenNaPost = await ver('Insumos', ID_NA_CEN);
  if (!docCenNaPost || docCenNaPost.estado !== 'FUSIONADO' || docCenNaPost.quantity !== 0) {
    addHallazgo({ paso: '4.1', severidad: 'CRITICA', invariante: 5, titulo: 'Ficha origen #N/A Central no marcada FUSIONADO o quedó con stock', detalle: JSON.stringify(docCenNaPost), delta: docCenNaPost ? docCenNaPost.quantity : 0 });
  }
  // Obtener IDs y nombres maestros para auditar Kardex unificado vía cargarMovimientosProducto
  const idsMaestros = F.todos('Insumos').filter(d => d.codigoSAR === 'SAR-900001' || d.fusionadoEn === ID_OFICIAL_CEN).map(d => d.id);
  const aliasesKdx = [...new Set([PROD_NOMBRE, NOMBRE_NA_FARM, NOMBRE_NA_CEN, ...(maestroPost.aliases || []), ...(maestroPost.nombresAnteriores || [])])];

  await auditarPaso('4.1', 'Fusión multi-bodega (#N/A -> SAR-900001)', 'UNIFICACION_STOCK (Farmacia adoptada 40, Central +40 -> 115)', {
    kardexViaFirestore: true,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([...idsMaestros, ...rFus.operaciones.flatMap(a => [a.destinoId, a.origenId, ...(a.origenesIds || [])].filter(Boolean))])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 4.2 Traspaso Central -> Farmacia para comprobar anti-reduplicación por slug
  sim.setFlujo('4.2 TRASPASO POST-FUSION A FARMACIA');
  const fichasFarmAntes = F.todos('Insumos').filter(x => EM.esVigente(x) && x.location === 'Bodega de Farmacia').length;
  const movPostFus = await T.moverUno(ID_OFICIAL_CEN, 'Bodega Central', 'Bodega de Farmacia', [{ clave: 'LOTE-B|2029-12-31', qty: 10 }], 'Traspaso post-fusión', { directo: true });
  const fichasFarmDespues = F.todos('Insumos').filter(x => EM.esVigente(x) && x.location === 'Bodega de Farmacia').length;
  if (movPostFus.destinoId !== ID_NA_FARM || fichasFarmDespues !== fichasFarmAntes) {
    addHallazgo({ paso: '4.2', severidad: 'CRITICA', invariante: 5, titulo: 'Traspaso post-fusión creó ficha duplicada por slug en vez de usar ficha adoptada', detalle: `destinoId=${movPostFus.destinoId} vs esperado=${ID_NA_FARM}, fichasFarm: ${fichasFarmAntes}->${fichasFarmDespues}`, delta: fichasFarmDespues - fichasFarmAntes });
  }
  await auditarPaso('4.2', 'Traspaso post-fusión (Central -> Farmacia)', 'traspaso Bodega Central -> Bodega de Farmacia (-10/+10 LOTE-B)', {
    kardexViaFirestore: true,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, movPostFus.destinoId].filter(Boolean))],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 4.3 Caso separado: fusión con reservado y sobregiro + deshacer() exacto
  sim.setFlujo('4.3 FUSION RESERVADO/SOBREGIRO + DESHACER');
  const excludeIds = new Set();
  db.sembrando = true;
  await setDoc(doc(db, 'Insumos', 'sep-dest'), {
    name: 'INSUMO SEPARADO DESHACER', codigoSAR: 'SAR-900099', location: 'Bodega Central',
    quantity: 20, reservado: 5, reservas: { 'AE-SEP-1': 5 }, sobregiro: 0,
    batches: [{ batch: 'S1', quantity: 20, expirationDate: '2028-01-01' }]
  });
  await setDoc(doc(db, 'Insumos', 'sep-orig'), {
    name: 'INSUMO SEPARADO DESHACER PROV', provisional: true, location: 'Bodega Central',
    quantity: 10, reservado: 3, reservas: { 'AE-SEP-2': 3 }, sobregiro: 4, sobregiroDetalle: [{ acta: 'AE-SEP-3', qty: 4 }],
    batches: [{ batch: 'S2', quantity: 10, expirationDate: '2028-02-01' }]
  });
  db.sembrando = false;
  const snapSepAntes = JSON.stringify({ d: await ver('Insumos', 'sep-dest'), o: await ver('Insumos', 'sep-orig') });
  const rSep = await FS.unir(['sep-dest', 'sep-orig'], 'sep-dest', EMAIL);
  const sepPostUnir = await ver('Insumos', 'sep-dest');
  if (sepPostUnir.quantity !== 30 || sepPostUnir.reservado !== 8 || sepPostUnir.sobregiro !== 4) {
    addHallazgo({ paso: '4.3', severidad: 'CRITICA', invariante: 5, titulo: 'Fusión con reservado/sobregiro no consolidó saldos', detalle: JSON.stringify(sepPostUnir), delta: 0 });
  }
  await FS.deshacer(rSep.fusionId, EMAIL);
  const snapSepDespues = JSON.stringify({ d: await ver('Insumos', 'sep-dest'), o: await ver('Insumos', 'sep-orig') });
  if (snapSepAntes !== snapSepDespues) {
    addHallazgo({ paso: '4.3', severidad: 'CRITICA', invariante: 5, titulo: 'deshacer() no restauró exactamente reservado/sobregiro/lotes', detalle: `antes=${snapSepAntes} vs despues=${snapSepDespues}`, delta: 0 });
  }
  // Excluir el caso aislado 'sep-*' del libro de SAR-900001
  F.todos('Historial_Movimientos').filter(m => ['sep-dest', 'sep-orig'].includes(m.insumoId)).forEach(m => excludeIds.add(m.id));
  db.sembrando = true;
  await deleteDoc(doc(db, 'Insumos', 'sep-dest'));
  await deleteDoc(doc(db, 'Insumos', 'sep-orig'));
  db.sembrando = false;
  await auditarPaso('4.3', 'Fusión con reservado/sobregiro + Deshacer (aislado)', 'UNIFICACION_STOCK + deshacer() exacto', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // ================== BLOQUE 5: DESPACHO CLÍNICO, RESERVAS, SOBREGIRO Y CUADRE ==================
  // 5.1 Emitir acta diferida reservando 20 u. en Bodega CAM
  sim.setFlujo('5.1 RESERVA ACTA EN CAM (20 u.)');
  const actaRes = await AE.emitirDiferido({
    origen: 'Bodega CAM',
    centro: 'CESFAM QA',
    items: [{ id: ID_OFICIAL_CAM, nombre: PROD_NOMBRE, bodega: 'Bodega CAM', cantidad: 20, codigo: '900001' }],
    pendientes: [],
    documentos: []
  }, EMAIL);
  const camPostRes = await ver('Insumos', ID_OFICIAL_CAM);
  const sCamRes = EM.saldosDeFicha(camPostRes);
  if (sCamRes.reservado !== 20 || sCamRes.fisico !== sCamRes.disponible + 20) {
    addHallazgo({ paso: '5.1', severidad: 'ALTA', invariante: 5, titulo: 'Reserva de acta no reflejada en Físico/Disponible', detalle: JSON.stringify(sCamRes), delta: 0 });
  }
  await auditarPaso('5.1', 'Reserva Acta por confirmar (CAM 20 u.)', `RESERVA_ACTA ${actaRes.numero} Bodega CAM -> CENTRO:CESFAM QA (-20 disp / +20 res)`, {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 5.1b Bloqueo operativo parcial durante reserva activa (traspaso excediendo disponible)
  sim.setFlujo('5.1b BLOQUEO PARCIAL SOBRE RESERVA');
  const lotesCamRes = (camPostRes.batches || []).filter(b => num(b.quantity) > 0).map(b => ({
    clave: `${String(b.batch || 'S/L')}|${String(b.expirationDate || '')}`,
    qty: num(b.quantity)
  }));
  if (lotesCamRes.length) {
    lotesCamRes[0].qty += 5;
    await assert.rejects(
      T.moverUno(ID_OFICIAL_CAM, 'Bodega CAM', 'Bodega Central', lotesCamRes, 'Intento exceder disponible con reserva'),
      (e) => e && e.code === 'sar/stock-reservado'
    );
  }
  await auditarPaso('5.1b', 'Bloqueo parcial traspaso sobre reserva CAM', `Rechazo traspaso > ${sCamRes.disponible} disp. (${sCamRes.reservado} res.)`, {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 5.2 Confirmar entrega del acta reservada
  sim.setFlujo('5.2 CONFIRMAR ENTREGA ACTA RESERVADA');
  const fakePdf = { name: `${actaRes.numero}.pdf`, type: 'application/pdf', size: 10, arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer };
  const actaRecien = await ver('Actas_Entrega', actaRes.numero);
  await AE.confirmarEntrega(actaRecien, fakePdf, EMAIL);
  const camPostConf = await ver('Insumos', ID_OFICIAL_CAM);
  if (num(camPostConf.reservado) !== 0) {
    addHallazgo({ paso: '5.2', severidad: 'CRITICA', invariante: 5, titulo: 'confirmarEntrega no liberó la reserva', detalle: JSON.stringify(camPostConf), delta: num(camPostConf.reservado) });
  }
  await auditarPaso('5.2', 'Confirmar entrega acta reservada', `ENTREGA_ACTA ${actaRes.numero} confirma reserva (20 u. CAM)`, {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 5.2b Reserva total -> bloqueo operativo -> anulación y liberación atómica (LIBERA_RESERVA)
  sim.setFlujo('5.2b BLOQUEO TOTAL POR RESERVA Y LIBERACION ATOMICA');
  const dispCamLibre = num(camPostConf.quantity);
  const actaLock = await AE.emitirDiferido({
    origen: 'Bodega CAM',
    centro: 'SAPU BLOQUEO',
    items: [{ id: ID_OFICIAL_CAM, nombre: PROD_NOMBRE, bodega: 'Bodega CAM', cantidad: dispCamLibre, codigo: '900001' }],
    pendientes: [],
    documentos: []
  }, EMAIL);
  const camLocked = await ver('Insumos', ID_OFICIAL_CAM);
  const estCamLock = Res.estadoBloqueoFicha(camLocked);
  if (!estCamLock.bloqueoTotal || estCamLock.disponible !== 0 || estCamLock.reservado !== dispCamLibre) {
    addHallazgo({ paso: '5.2b', severidad: 'CRITICA', invariante: 5, titulo: 'Estado bloqueoTotal no activado al reservar 100% del disponible', detalle: JSON.stringify(estCamLock), delta: estCamLock.disponible });
  }
  await assert.rejects(
    AE.emitirDiferido({
      origen: 'Bodega CAM',
      centro: 'CESFAM BLOQUEADO',
      items: [{ id: ID_OFICIAL_CAM, nombre: PROD_NOMBRE, bodega: 'Bodega CAM', cantidad: 1, codigo: '900001' }],
      pendientes: [],
      documentos: []
    }, EMAIL),
    (e) => e && e.code === 'sar/stock-reservado'
  );
  await AE.anular(actaLock.numero, 'Liberación atómica QA', EMAIL);
  const camUnlocked = await ver('Insumos', ID_OFICIAL_CAM);
  const estCamUnlock = Res.estadoBloqueoFicha(camUnlocked);
  if (estCamUnlock.bloqueoTotal || estCamUnlock.reservado !== 0 || estCamUnlock.disponible !== dispCamLibre) {
    addHallazgo({ paso: '5.2b', severidad: 'CRITICA', invariante: 5, titulo: 'anular() no liberó completamente la reserva', detalle: JSON.stringify(estCamUnlock), delta: estCamUnlock.reservado });
  }
  await auditarPaso('5.2b', 'Bloqueo total reserva + anulación atómica', `RESERVA_ACTA -> bloqueo 0 disp -> LIBERA_RESERVA ${actaLock.numero} (+${dispCamLibre} u.)`, {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 5.3 Entrega con sobregiro en Bodega Transitoria (hay 15 u., entregar 25 u. -> sobregiro 10)
  sim.setFlujo('5.3 ENTREGA CON SOBREGIRO EN TRANSITORIA');
  const fichaTrans = F.todos('Insumos').find(x => EM.esVigente(x) && x.location === 'Bodega Transitoria');
  assert.ok(fichaTrans && fichaTrans.quantity === 15, 'Transitoria debe tener 15 u. antes de 5.3');
  const actaSg = await AE.emitir({
    origen: 'Bodega Transitoria',
    centro: 'SAPU QA',
    items: [{ id: fichaTrans.id, nombre: PROD_NOMBRE, bodega: 'Bodega Transitoria', cantidad: 25, codigo: '900001' }],
    pendientes: [],
    documentos: []
  }, EMAIL);
  const transPostSg = await ver('Insumos', fichaTrans.id);
  const sTransSg = EM.saldosDeFicha(transPostSg);
  if (sTransSg.contable !== -10 || sTransSg.disponible !== 0 || sTransSg.sobregiro !== 10) {
    addHallazgo({ paso: '5.3', severidad: 'CRITICA', invariante: 5, titulo: 'Sobregiro mal calculado en Transitoria', detalle: JSON.stringify(sTransSg), delta: sTransSg.contable - (-10) });
  }
  const aud53 = await auditarPaso('5.3', 'Entrega con sobregiro (Transitoria 25/15 u.)', `ENTREGA_ACTA ${actaSg.numero} Transitoria -> SAPU QA (-15 stock, 10 sin respaldo)`, {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });
  void aud53;

  // 5.4 Cuadre de sobregiro al ingresar 20 u. (LOTE-E) en Bodega Transitoria
  sim.setFlujo('5.4 CUADRE DE SOBREGIRO AL INGRESAR LOTE-E');
  await ISOC.confirmar({
    opId: 'sim-isoc-cuadre',
    folio: `ING-${anio}-90004`,
    motivo: 'cenabast',
    origen: 'CENABAST CUADRE',
    documento: 'G-90004',
    destino: { nombre: 'Bodega Transitoria', id: 'bod-trans' },
    lineas: [{ nombre: PROD_NOMBRE, insumoId: fichaTrans.id, tipoInsumo: 'medico', category: 'Curacion', lote: 'LOTE-E', vence: '2030-05-31', cantidad: 20, codigoMP: '900001' }]
  });
  const transPostCuadre = await ver('Insumos', fichaTrans.id);
  // Verificamos si ISOC disparó SAR_CuadreIngreso automáticamente o si quedó LISTO para cuadrar en Saldos Contables
  if (num(transPostCuadre.sobregiro) > 0) {
    addHallazgo({
      paso: '5.4',
      severidad: 'ALTA',
      invariante: 5,
      titulo: 'Ingresos sin OC no ejecutó SAR_CuadreIngreso automáticamente al ingresar stock en bodega con sobregiro',
      detalle: `Tras ingresar 20 u. vía SAR_IngresosSinOC en Bodega Transitoria (sobregiro=10), quantity=${transPostCuadre.quantity} y sobregiro=${transPostCuadre.sobregiro} quedó en estado LISTO (manual). Se procedió a ejecutar cuadrarUno vía saldos-contables.`,
      delta: 0
    });
    // Ejecutar cuadre desde saldos-contables.js si no se cuadró solo
    const rootSal = mkEl('div');
    const btnsClick = [];
    rootSal.querySelectorAll = (sel) => {
      if (sel === '.sal-q') return [{ dataset: { id: fichaTrans.id }, disabled: false, addEventListener(ev, fn) { if (ev === 'click') btnsClick.push(fn); } }];
      return [];
    };
    const origGetId = document.getElementById;
    domMap['saldos-root'] = rootSal;
    await SC.abrir();
    delete domMap['saldos-root'];
    void origGetId;
  }
  // Verificar si después de SC o manualmente requiere invocar cuadre:
  const transCheck = await ver('Insumos', fichaTrans.id);
  if (num(transCheck.sobregiro) > 0) {
    // Disparar cuadrar en una transacción idéntica a saldos-contables.js:cuadrarUno
    await runTransaction(db, async (tx) => {
      const insRef = doc(db, 'Insumos', fichaTrans.id);
      const sn = await tx.get(insRef);
      const d = sn.data(), c = AE.cuadrar(d);
      const limite = num(d.criticalLimit || 50);
      tx.update(insRef, { quantity: c.quantity, batches: c.batches, sobregiro: c.sobregiro, sobregiroDetalle: c.sobregiroDetalle, isCritical: c.quantity <= limite, updatedAt: serverTimestamp() });
      c.cubiertas.forEach(cu => M.registrar(tx, {
        efecto: 'STOCK', insumoId: fichaTrans.id, bodegaOrigen: 'Bodega Transitoria', bodegaDestino: 'CONSUMO',
        documento: `G-90004`, insumoName: d.name, quantity: num(cu.qty), type: 'CUADRE_SOBREGIRO', delta: -num(cu.qty),
        user: EMAIL, document: 'G-90004', batch: 'MULTI-LOTE', idInsumoOrigen: fichaTrans.id, actaId: cu.acta,
        observacion: `Cuadre del acta ${cu.acta}: ${cu.qty} u. descontadas`
      }));
    });
  }
  const transFinal = await ver('Insumos', fichaTrans.id);
  assert.strictEqual(transFinal.quantity, 10, '5.4 después del cuadre de 10 sobre 20 deben quedar 10 u.');
  assert.strictEqual(transFinal.sobregiro, 0, '5.4 sobregiro debe quedar en 0');
  await auditarPaso('5.4', 'Ingreso 20 u. LOTE-E + Cuadre sobregiro Transitoria', 'INGRESO_PROVEEDOR (+20) + CUADRE_SOBREGIRO (-10) en Bodega Transitoria', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // ================== BLOQUE 6: AJUSTES DE STOCK, MERMAS Y CASOS BORDE ==================
  // 6.1 Ajuste positivo (+10 u. a LOTE-B en Bodega Central)
  sim.setFlujo('6.1 AJUSTE POSITIVO CENTRAL (+10 LOTE-B)');
  const cenAntes61 = await ver('Insumos', ID_OFICIAL_CEN);
  await window.ejecutarAjusteDirecto(ID_OFICIAL_CEN, cenAntes61.quantity, PROD_NOMBRE, 10, 'Sobrante inventario', null, {
    lote: 'LOTE-B', vence: '2029-12-31', motivo: 'Conteo físico', idMov: 'sim-aj-pos-1'
  });
  await auditarPaso('6.1', 'Ajuste positivo +10 u. LOTE-B (Central)', 'AJUSTE_CRITICO AJUSTE -> Bodega Central (+10 LOTE-B)', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 6.2 Ajuste negativo (-5 u. a LOTE-C en Bodega CAM)
  sim.setFlujo('6.2 AJUSTE NEGATIVO CAM (-5 LOTE-C)');
  const camAntes62 = await ver('Insumos', ID_OFICIAL_CAM);
  await window.ejecutarAjusteDirecto(ID_OFICIAL_CAM, camAntes62.quantity, PROD_NOMBRE, -5, 'Diferencia conteo CAM', null, {
    lote: 'LOTE-C', vence: '2028-06-30', motivo: 'Error de digitación', idMov: 'sim-aj-neg-1'
  });
  await auditarPaso('6.2', 'Ajuste negativo -5 u. LOTE-C (CAM)', 'AJUSTE_CRITICO Bodega CAM -> AJUSTE (-5 LOTE-C)', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 6.3 Merma / vencimiento (-3 u. LOTE-F en Bodega de Farmacia)
  sim.setFlujo('6.3 MERMA / VENCIMIENTO FARMACIA (-3 LOTE-F)');
  const farmAntes63 = await ver('Insumos', ID_NA_FARM);
  await window.ejecutarAjusteDirecto(ID_NA_FARM, farmAntes63.quantity, PROD_NOMBRE, -3, 'Envase deteriorado / Merma', null, {
    lote: 'LOTE-F', vence: '2028-09-30', motivo: 'Merma / Dañado', idMov: 'sim-aj-merma-1'
  });
  const actasMerma = F.todos('Contadores').filter(x => x.tipo === 'acta-merma');
  if (!actasMerma.length) {
    addHallazgo({ paso: '6.3', severidad: 'ALTA', invariante: 7, titulo: 'Ajuste de merma no generó Acta de Merma AM-AAAA-NNNN', detalle: 'Contadores no contiene tipo acta-merma', delta: 0 });
  }
  await auditarPaso('6.3', 'Merma / Baja -3 u. LOTE-F (Farmacia)', 'AJUSTE_CRITICO + Acta Merma Bodega Farmacia -> AJUSTE (-3 LOTE-F)', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 6.4 Casos borde: lote negativo, cantidad 0, doble envío rápido (con idMov y sin idMov)
  sim.setFlujo('6.4 CASOS BORDE AJUSTES');
  const cen64 = await ver('Insumos', ID_OFICIAL_CEN);
  // 6.4a negativo mayor al stock
  let rechazoNeg = false;
  try {
    await window.ejecutarAjusteDirecto(ID_OFICIAL_CEN, cen64.quantity, PROD_NOMBRE, -999, 'Exceso', null, { lote: 'LOTE-B' });
  } catch (e) { rechazoNeg = true; }
  assert.strictEqual(rechazoNeg, true, '6.4a debe rechazar stock negativo');

  // 6.4b cantidad 0 sin editarLote ni saldarDeuda
  const movsAntesZero = F.todos('Historial_Movimientos').length;
  await window.ejecutarAjusteDirecto(ID_OFICIAL_CEN, cen64.quantity, PROD_NOMBRE, 0, 'Cero puro', null, {});
  const movsDespuesZero = F.todos('Historial_Movimientos').length;
  if (movsDespuesZero > movsAntesZero) {
    addHallazgo({
      paso: '6.4b',
      severidad: 'MEDIA',
      invariante: 7,
      titulo: 'ejecutarAjusteDirecto(delta=0) sin opts.editarLote ni opts.conteo escribe movimiento inútil en Historial_Movimientos y Auditoria',
      detalle: `Movimientos subieron de ${movsAntesZero} a ${movsDespuesZero} con cantidadParsed === 0 sin cambio real de stock ni metadata`,
      delta: movsDespuesZero - movsAntesZero
    });
  }

  // 6.4c doble envío rápido con idMov igual en paralelo
  const cenAntesDoble = (await ver('Insumos', ID_OFICIAL_CEN)).quantity;
  const rDoble = await Promise.allSettled([
    window.ejecutarAjusteDirecto(ID_OFICIAL_CEN, cenAntesDoble, PROD_NOMBRE, 2, 'Doble clic', null, { lote: 'LOTE-B', idMov: 'doble-clic-1' }),
    window.ejecutarAjusteDirecto(ID_OFICIAL_CEN, cenAntesDoble, PROD_NOMBRE, 2, 'Doble clic', null, { lote: 'LOTE-B', idMov: 'doble-clic-1' })
  ]);
  const cenDespDoble = (await ver('Insumos', ID_OFICIAL_CEN)).quantity;
  if (cenDespDoble !== cenAntesDoble + 2) {
    addHallazgo({ paso: '6.4c', severidad: 'CRITICA', invariante: 7, titulo: 'Doble envío paralelo con mismo idMov duplicó ajuste', detalle: `antes=${cenAntesDoble}, despues=${cenDespDoble}`, delta: cenDespDoble - (cenAntesDoble + 2) });
  }
  void rDoble;
  await auditarPaso('6.4', 'Casos borde (negativo, 0, doble envío paralelo)', 'Rechazo -999 + prueba delta=0 + doble envío (+2 una vez)', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 6.5 Gestión LPN v21.340: agregar interiores a bulto activo + reemplazo atómico ANULADO sin alterar stock ni historial
  sim.setFlujo('6.5 GESTION LPN v21.340 (INTERIORES + ANULADO/REEMPLAZO)');
  const movsAntesLPN = F.todos('Historial_Movimientos').length;
  const cenAntesLPN = (await ver('Insumos', ID_OFICIAL_CEN)).quantity;
  const bulsActCen = F.todos('Contadores').filter(x => x.tipo === 'bulto' && !B.esAnulado(x) && x.nivel !== 'interior' && x.insumoId === ID_OFICIAL_CEN && num(x.contenido) > 0);
  if (bulsActCen.length) {
    const bBase = bulsActCen[0];
    const rAddI = await B.agregarInteriores(bBase.folio, { subPor: Math.max(1, Math.floor(num(bBase.contenido) / 2)) });
    if (!rAddI.nuevosInteriores.length) {
      addHallazgo({ paso: '6.5', severidad: 'ALTA', invariante: 6, titulo: 'agregarInteriores no generó etiquetas internas', detalle: bBase.folio, delta: 0 });
    }
    const rRep = await B.reemplazarTanda([bBase.folio], {
      nombre: bBase.nombre, insumoId: bBase.insumoId, codigoSAR: bBase.codigoSAR || 'SAR-900001', bodega: bBase.bodegaActual || bBase.bodega,
      lote: bBase.lote, vence: bBase.vence || '', total: num(bBase.contenido), porCaja: num(bBase.contenido), subPor: Math.max(1, Math.floor(num(bBase.contenido) / 2))
    }, { motivo: 'Prueba E2E reemplazo v21.340' });
    const bViejo = await ver('Contadores', 'bulto-' + bBase.folio);
    if (!bViejo || bViejo.estado !== 'ANULADO' || bViejo.reemplazadoPor !== rRep.nuevoGrupo) {
      addHallazgo({ paso: '6.5', severidad: 'CRITICA', invariante: 6, titulo: 'reemplazarTanda no marcó ANULADO con reemplazadoPor', detalle: JSON.stringify(bViejo), delta: 0 });
    }
    const rechAnul = (window.SAR_LectorCodigos && window.SAR_LectorCodigos.rechazo) ? window.SAR_LectorCodigos.rechazo(bViejo) : B.rechazoSacar(bViejo, 1, null);
    if (!rechAnul || !rechAnul.includes(rRep.nuevoGrupo)) {
      addHallazgo({ paso: '6.5', severidad: 'ALTA', invariante: 6, titulo: 'Lector/Bultos no bloqueó folio ANULADO con referencia de reemplazo', detalle: String(rechAnul), delta: 0 });
    }
  }
  const movsDespLPN = F.todos('Historial_Movimientos').length;
  const cenDespLPN = (await ver('Insumos', ID_OFICIAL_CEN)).quantity;
  if (movsDespLPN !== movsAntesLPN || cenDespLPN !== cenAntesLPN) {
    addHallazgo({ paso: '6.5', severidad: 'CRITICA', invariante: 7, titulo: 'Gestión LPN alteró Insumos o Historial_Movimientos', detalle: `movs=${movsAntesLPN}->${movsDespLPN}, qty=${cenAntesLPN}->${cenDespLPN}`, delta: cenDespLPN - cenAntesLPN });
  }
  await auditarPaso('6.5', 'Gestión LPN v21.340 (interiores + anular/reemplazar)', 'agregarInteriores + reemplazarTanda (ANULADO, 0 impacto stock)', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 6.6 Rectificación de sobregiro por conteo físico (v21.341): generar sobregiro en Transitoria y rectificarlo con delta 0 en las 7 invariantes
  sim.setFlujo('6.6 RECTIFICACION SOBREGIRO POR CONTEO FISICO (v21.341)');
  const transAntes66 = await ver('Insumos', fichaTrans.id);
  const actaSg66 = await AE.emitir({
    origen: 'Bodega Transitoria',
    centro: 'CESFAM RECTIFICACION',
    items: [{ id: fichaTrans.id, nombre: PROD_NOMBRE, bodega: 'Bodega Transitoria', cantidad: num(transAntes66.quantity) + 30, codigo: '900001' }],
    pendientes: [],
    documentos: []
  }, EMAIL);
  void actaSg66;
  const transConSg66 = await ver('Insumos', fichaTrans.id);
  if (num(transConSg66.sobregiro) !== 30 || num(transConSg66.quantity) !== 0) {
    addHallazgo({ paso: '6.6', severidad: 'CRITICA', invariante: 5, titulo: 'Precondición sobregiro 30 en Transitoria no se generó', detalle: JSON.stringify(transConSg66), delta: num(transConSg66.sobregiro) - 30 });
  }
  const rRect66 = await window.SAR_Saldos.rectificarSobregiro(fichaTrans.id, {
    stockFisicoReal: 0,
    motivo: 'Conteo fisico E2E confirma 0 u. en Transitoria y sin OC pendiente',
    confirmadoConteo: true,
    idMov: 'e2e-rect-66'
  });
  const rRect66Dup = await window.SAR_Saldos.rectificarSobregiro(fichaTrans.id, {
    stockFisicoReal: 0,
    motivo: 'Conteo fisico E2E confirma 0 u. en Transitoria y sin OC pendiente',
    confirmadoConteo: true,
    idMov: 'e2e-rect-66'
  });
  if (!rRect66 || rRect66.sobregiroSaldado !== 30 || !rRect66Dup.idempotente) {
    addHallazgo({ paso: '6.6', severidad: 'CRITICA', invariante: 7, titulo: 'rectificarSobregiro no saldó 30 u. o falló idempotencia', detalle: JSON.stringify({ rRect66, rRect66Dup }), delta: 0 });
  }
  await auditarPaso('6.6', 'Rectificación sobregiro por conteo físico (Transitoria 30 -> 0)', 'ENTREGA_ACTA (+30 sg) + REGULARIZA_SOBREGIRO (30 -> 0, idempotente)', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 6.7 Bodega de Recepción Transitoria (v21.342): ingreso 100% disponible con sobregiro en destino, bloqueo por reserva, consolidación atómica + LPN + idempotencia + archivado
  sim.setFlujo('6.7 BODEGA DE RECEPCION TRANSITORIA (v21.342)');
  const bodRecObj = {
    id: 'bod-rec-transitoria-e2e',
    ...BR.construirDocBodegaRecepcion({
      bodegaDestino: 'Bodega Transitoria',
      bodegaDestinoId: 'bod-transitoria',
      managerName: 'QA Recepción',
      capacityMetrics: '10 pallets'
    })
  };
  db.sembrando = true;
  await setDoc(doc(db, 'Bodegas', bodRecObj.id), bodRecObj);
  db.sembrando = false;

  // Generar sobregiro temporal en Bodega Transitoria (+12 sg) y confirmar que Recepción · Bodega Transitoria queda 100% disponible
  const transAntes67 = await ver('Insumos', fichaTrans.id);
  const actaSg67 = await AE.emitir({
    origen: 'Bodega Transitoria',
    centro: 'CESFAM SOBREGIRO REC',
    items: [{ id: fichaTrans.id, nombre: PROD_NOMBRE, bodega: 'Bodega Transitoria', cantidad: num(transAntes67.quantity) + 12, codigo: '900001' }],
    pendientes: [],
    documentos: []
  }, EMAIL);
  void actaSg67;

  await ISOC.confirmar({
    opId: 'sim-isoc-rec-67',
    folio: `ING-${anio}-90067`,
    motivo: 'cenabast',
    origen: 'PROVEEDOR REC TRANSITORIA',
    documento: 'GD-REC-67',
    destino: { nombre: bodRecObj.name, id: bodRecObj.id },
    lineas: [
      { nombre: PROD_NOMBRE, tipoInsumo: 'medico', category: 'General', lote: 'LOTE-REC67', vence: '2028-06-30', cantidad: 25 }
    ]
  }, { buscarFicha: null });
  const fichaRec67 = F.todos('Insumos').find(x => x.location === bodRecObj.name && EM.esVigente(x));
  assert.ok(fichaRec67 && fichaRec67.quantity === 25 && fichaRec67.codigoSAR === 'SAR-900001', '6.7 ficha en Recepción Transitoria debe quedar disponible (25 u.) con SAR-900001');

  // Confirmar que Disponible consolidado suma +25 u. sin verse absorbido por el sobregiro (12 u.) de Bodega Transitoria
  const grpRec67 = EM.agrupar(F.todos('Insumos').filter(x => EM.esVigente(x) && x.codigoSAR === 'SAR-900001').map(d => ({ id: d.id, data: d })))[0];
  const dispSinRec = grpRec67.fichas.filter(f => f.bodega !== bodRecObj.name).reduce((s, f) => s + num(f.disponible), 0);
  assert.strictEqual(grpRec67.disponibleTotal, dispSinRec + 25, '6.7 stock en recepción transitoria debe estar 100% disponible pese a sobregiro en destino');

  // Crear 1 bulto LPN activo en Recepción · Bodega Transitoria
  const [bultoRec67] = await B.crear({
    nombre: PROD_NOMBRE, insumoId: fichaRec67.id, codigoSAR: 'SAR-900001', codigoMP: '900001',
    bodega: bodRecObj.name, lote: 'LOTE-REC67', vence: '2028-06-30', total: 25, porCaja: 25,
    proveedor: 'PROVEEDOR REC TRANSITORIA', oc: 'OC-REC-67', rec: `ING-${anio}-90067`
  });
  const totalBultosAntesCons = F.todos('Contadores').filter(x => x.tipo === 'bulto').length;

  // Bloqueo preventivo de consolidación cuando existe reservado > 0 en la bodega de recepción
  const actaResRec67 = await AE.emitirDiferido({
    origen: bodRecObj.name,
    centro: 'CESFAM BLOQUEO REC',
    items: [{ id: fichaRec67.id, nombre: PROD_NOMBRE, bodega: bodRecObj.name, cantidad: 5, codigo: '900001', lote: 'LOTE-REC67', vence: '2028-06-30' }],
    pendientes: [],
    documentos: []
  }, EMAIL);
  const planBloq67 = await BR.planificarConsolidacion(bodRecObj);
  if (!planBloq67.bloqueado || planBloq67.bloqueos.reservas.length !== 1) {
    addHallazgo({ paso: '6.7', severidad: 'CRITICA', invariante: 5, titulo: 'Consolidación no bloqueó bodega de recepción con reservado > 0', detalle: JSON.stringify(planBloq67.bloqueos), delta: 0 });
  }
  await assert.rejects(
    () => BR.ejecutarConsolidacion(bodRecObj, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'e2e-cons-67' }),
    (err) => err && err.code === 'sar/consolidacion-bloqueada'
  );

  // Anular acta pendiente en recepción (libera reserva) + verificar bloqueo no-admin + consolidar + re-ejecutar idempotente + archivar
  await AE.anular(actaResRec67.numero, EMAIL);
  await assert.rejects(
    () => BR.ejecutarConsolidacion(bodRecObj, { rol: 'operador', usuario: 'op@sar.cl', consolidacionId: 'e2e-cons-67' }),
    (err) => err && err.code === 'sar/sin-permiso'
  );
  // La principal adeuda: la consolidación se bloquea hasta rectificar (antes pasaba y el stock quedaba absorbido por lo adeudado)
  const planDeuda67 = await BR.planificarConsolidacion(bodRecObj);
  assert.ok(planDeuda67.bloqueado && planDeuda67.bloqueos.deudaDestino.length === 1, '6.7 la principal con sobregiro debe bloquear la consolidación');
  await window.SAR_Saldos.rectificarSobregiro(fichaTrans.id, { stockFisicoReal: num((await ver('Insumos', fichaTrans.id)).quantity), motivo: 'Conteo fisico E2E antes de consolidar la recepcion', confirmadoConteo: true, idMov: 'e2e-rect-67' });
  const planOk67 = await BR.planificarConsolidacion(bodRecObj);
  const rCons67 = await BR.ejecutarConsolidacion(bodRecObj, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'e2e-cons-67', plan: planOk67 });
  const rCons67Dup = await BR.ejecutarConsolidacion(bodRecObj, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'e2e-cons-67', plan: planOk67 });
  if (rCons67.movidos !== 1 || rCons67.unidades !== 25 || rCons67.bultosReubicados !== 1 || !rCons67.listaParaArchivar || rCons67Dup.yaHechos !== 1) {
    addHallazgo({ paso: '6.7', severidad: 'CRITICA', invariante: 6, titulo: 'Consolidación o idempotencia falló en 6.7', detalle: JSON.stringify({ rCons67, rCons67Dup }), delta: 0 });
  }
  const totalBultosDespCons = F.todos('Contadores').filter(x => x.tipo === 'bulto').length;
  const bultoRecDesp = await ver('Contadores', 'bulto-' + bultoRec67.folio);
  if (totalBultosDespCons !== totalBultosAntesCons || !bultoRecDesp || bultoRecDesp.bodegaActual !== 'Bodega Transitoria' || bultoRecDesp.insumoId !== fichaTrans.id) {
    addHallazgo({ paso: '6.7', severidad: 'CRITICA', invariante: 6, titulo: 'LPN no reubicado limpiamente o duplicado al consolidar', detalle: JSON.stringify({ totalBultosAntesCons, totalBultosDespCons, bultoRecDesp }), delta: 0 });
  }
  const rArch67 = await BR.archivarBodegaRecepcion(bodRecObj, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'e2e-cons-67' });
  const bodRecFinal = await ver('Bodegas', bodRecObj.id);
  const bodTransFinal = F.todos('Bodegas').find(b => b.name === 'Bodega Transitoria');
  if (!rArch67.archivada || !bodRecFinal.archivada || bodRecFinal.isActive !== false || !bodTransFinal || bodTransFinal.name !== 'Bodega Transitoria') {
    addHallazgo({ paso: '6.7', severidad: 'CRITICA', invariante: 7, titulo: 'Archivado de recepción o preservación de nombre destino falló', detalle: JSON.stringify({ rArch67, bodRecFinal, bodTransFinal }), delta: 0 });
  }
  await auditarPaso('6.7', 'Bodega Recepción Transitoria (ingreso, bloqueo reserva, consolidación LPN, archivado)', `INGRESO -> ${bodRecObj.name} -> consolidación -> Bodega Transitoria (+25 LOTE-REC67, ${bultoRec67.folio})`, {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId, fichaRec67.id])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // 6.8 Ingreso sin OC con empaque físico (Caja cerrada 2x10 u. + Interiores 5 u. + sinLote/con vencimiento) y generación atómica BUL/INT (v21.343)
  sim.setFlujo('6.8 INGRESO SIN OC EMPAQUE FISICO + ETIQUETAS BUL/INT (v21.343)');
  const bultosAntes68 = F.todos('Contadores').filter(x => x.tipo === 'bulto').length;
  const rIng68 = await ISOC.confirmar({
    opId: 'sim-isoc-emp-68',
    folio: `ING-${anio}-90068`,
    motivo: 'cenabast',
    origen: '',
    tipoCompra: 'Traslado CORP',
    documento: 'TR-CORP-68',
    observaciones: 'Ingreso E2E empaque físico v21.343',
    destino: { nombre: 'Bodega Central', id: 'bod-central' },
    lineas: [
      { id: 'e68-1', nombre: PROD_NOMBRE, tipoInsumo: 'medico', categoria: 'General', lote: 'LOTE-EMP68', vence: '2029-03-31', sinLote: false, sinVencimiento: false, empaque: 'CERRADA', cajas: 2, porCaja: 10, uInterior: 5 },
      { id: 'e68-2', nombre: PROD_NOMBRE, tipoInsumo: 'medico', categoria: 'General', lote: '', vence: '2029-04-30', sinLote: true, sinVencimiento: false, empaque: 'ABIERTA', cantidad: 6, uInterior: 0 }
    ]
  }, { buscarFicha: null });
  const rIng68Dup = await ISOC.confirmar({
    opId: 'sim-isoc-emp-68',
    folio: `ING-${anio}-90068`,
    motivo: 'cenabast',
    origen: '',
    tipoCompra: 'Traslado CORP',
    documento: 'TR-CORP-68',
    observaciones: 'Ingreso E2E empaque físico v21.343',
    destino: { nombre: 'Bodega Central', id: 'bod-central' },
    lineas: [
      { id: 'e68-1', nombre: PROD_NOMBRE, tipoInsumo: 'medico', categoria: 'General', lote: 'LOTE-EMP68', vence: '2029-03-31', sinLote: false, sinVencimiento: false, empaque: 'CERRADA', cajas: 2, porCaja: 10, uInterior: 5 },
      { id: 'e68-2', nombre: PROD_NOMBRE, tipoInsumo: 'medico', categoria: 'General', lote: '', vence: '2029-04-30', sinLote: true, sinVencimiento: false, empaque: 'ABIERTA', cantidad: 6, uInterior: 0 }
    ]
  }, { buscarFicha: null });
  const bultosDesp68 = F.todos('Contadores').filter(x => x.tipo === 'bulto').length;
  // 2 cajas cerradas (2 maestras + 4 interiores) + 1 caja abierta (1 maestra + 0 interiores) = 7 bultos nuevos
  if (!rIng68 || rIng68.unidades !== 26 || rIng68.bultos.maestras.length !== 3 || rIng68.bultos.interiores.length !== 4 || !rIng68Dup.repetido || (bultosDesp68 - bultosAntes68) !== 7) {
    addHallazgo({ paso: '6.8', severidad: 'CRITICA', invariante: 6, titulo: 'Ingreso sin OC con empaque físico no generó exactamente 3 BUL + 4 INT o falló idempotencia', detalle: JSON.stringify({ rIng68: rIng68 && { u: rIng68.unidades, m: rIng68.bultos.maestras.length, i: rIng68.bultos.interiores.length }, rep: rIng68Dup && rIng68Dup.repetido, diffB: bultosDesp68 - bultosAntes68 }), delta: 0 });
  }
  await auditarPaso('6.8', 'Ingreso sin OC empaque físico + BUL/INT + S/L con vencimiento', 'INGRESO_PROVEEDOR -> Bodega Central (+20 LOTE-EMP68 [2 BUL+4 INT], +6 S/L [1 BUL abierta])', {
    kardexViaFirestore: true,
    excludeMovIds: excludeIds,
    maestroId: ID_OFICIAL_CEN,
    idsProducto: [...new Set([ID_OFICIAL_CEN, ID_OFICIAL_CAM, ID_NA_FARM, ID_NA_CEN, fichaTrans.id, movPostFus.destinoId, fichaRec67.id])],
    nombresProducto: aliasesKdx,
    aliasesProducto: maestroPost.aliases || []
  });

  // --------------------------------------------------------------------------
  // 5. Reporte estructurado por consola + resumen JSON diagnóstico
  // --------------------------------------------------------------------------
  console.log('=== BITACORA DE SIMULACION WMS (v21.343) ===');
  for (const r of logBitacora) {
    console.log([r.paso, r.flujo, r.movimiento, r.contableGlobal, r.disponibleGlobal, r.cuadreLotes, r.cuadreKardex, r.estado].join(' | '));
  }
  console.log('\n=== HALLAZGOS DETECTADOS (' + hallazgos.length + ') ===');
  hallazgos.forEach((h, i) => {
    console.log(`[${i + 1}] (${h.severidad}) Paso ${h.paso} | Inv ${h.invariante} | ${h.titulo}`);
    console.log(`    Delta: ${h.delta} | ${h.detalle}`);
  });

  // Diagnóstico final de saldos por bodega y lote
  const fichasFin = F.todos('Insumos').filter(x => EM.esVigente(x));
  console.log('\n=== SALDOS FINALES REALES POR BODEGA ===');
  fichasFin.forEach(x => {
    console.log(`- ${x.id} [${x.location}] qty=${x.quantity} sg=${num(x.sobregiro)} res=${num(x.reservado)} | batches=${JSON.stringify((x.batches || []).map(b => ({ b: b.batch, q: b.quantity, v: b.expirationDate, fi: b.fechaIngreso || '', oc: b.oc || '' })))}`);
  });
  const kritCount = hallazgos.filter(h => h.severidad === 'CRITICA').length;
  console.log(`\nRESUMEN SIMULACION: ${logBitacora.length} pasos ejecutados · ${hallazgos.length} hallazgo(s) (${kritCount} CRITICA)`);
  clearTimeout(_watchdog);
  process.exit(hallazgos.length > 0 ? 1 : 0);
})().catch(e => {
  console.error('[ERROR EN FLUJO]', sim.getFlujo(), e && e.stack ? e.stack : e);
  process.exit(1);
});
