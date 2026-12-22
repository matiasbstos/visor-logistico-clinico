/* ==========================================================================
   SIMULACIÓN E2E COMPLETA · BODEGAS DE RECEPCIÓN TRANSITORIA (v21.353)
   --------------------------------------------------------------------------
   Ejecuta en memoria (fsmem.js + auditor.js + validación firestore.rules movOk)
   los módulos reales de producción auditando las 7 invariantes tras cada paso:
     - Ciclo principal: sobregiro 30 en principal -> crearRecepcionesEnLote ->
       +100 por 4 vías (Ingresos sin OC, Regularización, OC, Traspaso) ->
       descuento por Acta y por Solicitud -> pistoleo LPN ->
       rectificarSobregiro -> consolidar -> consolidar idempotente -> archivar.
     - Casos borde: bodega con espacio final («Bodega Transitoria »),
       consolidación bloqueada por reserva o sobregiro (en recepción y en destino),
       producto fusionado/repetido en principal, y bloqueo a rol operador.

   Uso: node tests/recepcion-e2e.js
   Solo lectura/simulación en memoria: NO toca producción ni modifica código app.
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
const EMAIL = 'qa.recepcion@sar.cl';

/* --------------------------------------------------------------------------
 * 1. Firestore en memoria + Validador estricto firestore.rules (movOk)
 * -------------------------------------------------------------------------- */
function instalarFirestoreSim() {
  const F = crear();
  const store = F.db.__store;

  const evalCond = (data, [campo, op, val]) => {
    const v = campo.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), data);
    if (op === '==') return v === val;
    if (op === '!=') return v !== val;
    if (op === 'in') return Array.isArray(val) && val.includes(v);
    if (op === 'not-in') return Array.isArray(val) && !val.includes(v);
    if (op === 'array-contains') return Array.isArray(val) && val.includes(v);
    return true;
  };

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

  const violacionesRules = [];
  const violacionesInmutabilidad = [];
  const origBatch = F.writeBatch;

  function validarMovOk(id, d) {
    const errs = [];
    const keys = Object.keys(d || {});
    if (keys.length > 60) errs.push(`MAX_CAMPOS excedido: ${keys.length} > 60`);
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
    if (errs.length) violacionesRules.push({ id, type: d.type, errs, flujo: flujoActual });
  }

  let flujoActual = 'init';
  const fallasAuditor = Auditor.instalar(F, () => flujoActual);
  const auditarOrig = F.db.auditar;
  const histSeen = new Set();

  F.db.auditar = (lote, modo) => {
    auditarOrig(lote, modo);
    if (F.db.sembrando) return;
    (lote || []).forEach(w => {
      const parts = String(w.path || '').split('/');
      if (parts.length !== 2 || parts[0] !== 'Historial_Movimientos') return;
      const id = parts[1];
      if (w.mode === 'delete') violacionesInmutabilidad.push({ id, op: 'delete', flujo: flujoActual });
      else if (w.mode === 'update' || (histSeen.has(id) && w.antes)) violacionesInmutabilidad.push({ id, op: w.mode, flujo: flujoActual });
      if (w.mode !== 'delete') {
        const stored = store.get(w.path);
        validarMovOk(id, stored ? stored.data : w.data);
        histSeen.add(id);
      }
    });
  };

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

  return {
    F,
    setFlujo: (f) => { flujoActual = f; },
    getFlujo: () => flujoActual,
    fallasAuditor,
    violacionesRules,
    violacionesInmutabilidad
  };
}

/* --------------------------------------------------------------------------
 * 2. Entorno mínimo de navegador + carga de módulos reales
 * -------------------------------------------------------------------------- */
const sim = instalarFirestoreSim();
const { F } = sim;
const { doc, collection, runTransaction, writeBatch, serverTimestamp, increment, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy } = F;
const db = F.db;
const auth = { currentUser: { email: EMAIL, uid: 'qa-rec-uid' } };

const lsMap = {};
const ssMap = {};
const domMap = {};
function mkEl(tag = 'div') {
  let html = '';
  return {
    tagName: String(tag).toUpperCase(),
    value: '', checked: false, disabled: false, hidden: false,
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v || ''); },
    textContent: '', dataset: {}, options: [], selectedOptions: [],
    style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null,
    appendChild() {}, remove() {}, focus() {}, select() {}, setSelectionRange() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    querySelector: () => null, querySelectorAll: () => [], closest: () => null
  };
}

globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.document = {
  readyState: 'complete',
  body: { dataset: { userRole: 'superadmin' }, getAttribute: (k) => (k === 'data-user-role' ? 'superadmin' : null), appendChild() {}, classList: { toggle() {}, add() {}, remove() {} } },
  head: { appendChild() {} },
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  getElementById: (id) => domMap[id] || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: (tag) => mkEl(tag)
};
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
globalThis.Event = class { constructor(t) { this.type = t; } };
globalThis.localStorage = { getItem: (k) => (k in lsMap ? lsMap[k] : null), setItem: (k, v) => { lsMap[k] = String(v); }, removeItem: (k) => { delete lsMap[k]; } };
globalThis.sessionStorage = { getItem: (k) => (k in ssMap ? ssMap[k] : null), setItem: (k, v) => { ssMap[k] = String(v); }, removeItem: (k) => { delete ssMap[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'QA-Rec-E2E' }, configurable: true });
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
window.SAR_Cola = { hayConexion: async () => true, registrar() {}, actualizar() {} };
window.SAR_Utils = {
  parseDate: (s) => {
    if (!s || s === 'N/A' || s === 'S/R' || s === '—') return null;
    if (typeof s.toDate === 'function') return s.toDate();
    if (s instanceof Date) return isNaN(s) ? null : s;
    const tx = String(s).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(tx)) { const [y, m, d] = tx.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); }
    if (/^\d{4}-\d{2}$/.test(tx)) { const [y, m] = tx.split('-').map(Number); return new Date(y, m, 0); }
    const m1 = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(tx);
    if (m1) return new Date(Number(m1[3]), Number(m1[2]) - 1, Number(m1[1]));
    const m2 = /^(\d{1,2})[\/\-](\d{4})$/.exec(tx);
    if (m2) return new Date(Number(m2[2]), Number(m2[1]), 0);
    const d = new Date(tx);
    return isNaN(d) ? null : d;
  }
};
window.fefoCompare = (a, b) => {
  const t = (x) => { const d = window.SAR_Utils.parseDate(x && x.expirationDate); return d ? d.getTime() : Number.MAX_SAFE_INTEGER; };
  return t(a) - t(b);
};

/* Cargar módulos reales de producción */
require(R + 'movimientos.js');
require(R + 'correlativos.js');
require(R + 'reservas-inventario.js');
const BF = require(R + 'buscar-ficha.js');
require(R + 'vida-producto.js');
const EM = require(R + 'existencias-maestro.js');
const K = require(R + 'kardex-producto.js');
require(R + 'saldos-contables.js');
const SC = window.SAR_Saldos;
require(R + 'unificar-duplicados.js');
require(R + 'fusion-segura.js');
require(R + 'precintos-inventario.js');
const B = require(R + 'bultos.js');
const L = require(R + 'lector-codigos.js');
require(R + 'traspaso-bodegas.js');
const T = window.SAR_Traspaso;
require(R + 'ubicaciones.js');
require(R + 'ubicar.js');
const SOC = require(R + 'seguimiento-oc.js');
const ISOC = require(R + 'ingresos-sin-oc.js');
const Reg = require(R + 'regularizacion-ingresos.js');
const AE = require(R + 'actas-entrega.js');
const SI = require(R + 'solicitudes-insumos.js');
const BR = require(R + 'bodega-recepcion.js');
require(R + 'cuadre-ingreso.js');
require(R + 'actas-merma.js');
require(R + 'ajuste-ui.js');

/* Extraer helpers reales de script.js */
const S = fs.readFileSync(R + 'script.js', 'utf8');
const LIBRES = { doc, collection, runTransaction, writeBatch, serverTimestamp, increment, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy, db, auth, window, document, navigator, localStorage };
function cargarDeScript(marca) {
  const txt = extraer(S, marca).replace(/^export /, '').replace(/^window\.[\w$]+ = /, '');
  return new Function(...Object.keys(LIBRES), 'return (' + txt + ')')(...Object.values(LIBRES));
}
window.escapeHTML = cargarDeScript('window.escapeHTML = function');
window.SAR_celdaSegura = cargarDeScript('window.SAR_celdaSegura = function');
window.SAR_lotesAjuste = cargarDeScript('window.SAR_lotesAjuste = function');

BF.preguntar = async (_q, cands) => (cands && cands.length ? { ficha: cands[0].ficha } : { nueva: true, motivo: 'Simulación QA' });
B.modalSeleccionImpresion = async () => ({ impreso: false });
B.reservarTramo = async () => 0;

/* --------------------------------------------------------------------------
 * 3. Helpers de auditoría de las 7 invariantes + registro de casos y hallazgos
 * -------------------------------------------------------------------------- */
const num = (v) => Number(v) || 0;
const sumB = (d) => (Array.isArray(d.batches) ? d.batches : []).reduce((s, b) => s + num(b.quantity), 0);
const ver = async (col, id) => { const s = await getDoc(doc(db, col, id)); return s.exists() ? s.data() : null; };

const casos = [];      /* { id, nombre, ok, detalle } */
const hallazgos = [];  /* { caso, gravedad, archivo, detalle } */

function regHallazgo(caso, gravedad, archivo, detalle) {
  hallazgos.push({ caso, gravedad, archivo, detalle });
}

async function auditar7Invariantes(etiqueta, cfg) {
  const { codigoSAR, bodegas, lotes } = cfg;
  const allIns = F.todos('Insumos').filter(x => x.codigoSAR === codigoSAR || (cfg.extraIds && cfg.extraIds.includes(x.id)));
  const vigentes = allIns.filter(x => EM.esVigente(x));
  const idsScope = new Set(allIns.map(x => x.id));
  const movsScope = F.todos('Historial_Movimientos').filter(m =>
    m.codigoSAR === codigoSAR
    || idsScope.has(m.insumoId)
    || idsScope.has(m.idInsumoOrigen)
    || idsScope.has(m.idInsumoDestino)
    || (cfg.prodNombre && m.insumoName === cfg.prodNombre)
  );
  const bultosAll = F.todos('Contadores').filter(x => x.tipo === 'bulto' && x.nivel !== 'unidad' && (x.codigoSAR === codigoSAR || idsScope.has(x.insumoId) || (cfg.prodNombre && x.nombre === cfg.prodNombre)));
  const errores = [];

  /* INV 1: doc.quantity === sum(batches) y sin negativos */
  allIns.forEach(d => {
    if (!EM.esVigente(d)) {
      if (num(d.quantity) !== 0 || (Array.isArray(d.batches) && d.batches.length > 0)) {
        errores.push(`[INV1] Fusionada ${d.id} conserva stock/lotes`);
      }
      return;
    }
    const qDoc = num(d.quantity), qBat = sumB(d);
    if (qDoc < 0) errores.push(`[INV1] quantity negativo en ${d.id}: ${qDoc}`);
    (d.batches || []).forEach(b => { if (num(b.quantity) < 0) errores.push(`[INV1] lote negativo ${b.batch} en ${d.id}`); });
    if (qDoc !== qBat) errores.push(`[INV1] ${d.id} (${d.location}): quantity=${qDoc} !== sum(batches)=${qBat}`);
  });

  /* INV 5: ExistenciasMaestro y Saldos coinciden con fórmulas reales */
  let contReal = 0, dispReal = 0, fisReal = 0;
  const contPorBod = new Map();
  const stockPorLote = new Map();
  vigentes.forEach(d => {
    const s = EM.saldosDeFicha(d);
    const bod = String(d.location || d.bodegaNombre || 'Bodega Central').trim();
    contReal += s.contable; dispReal += s.disponible; fisReal += s.fisico;
    contPorBod.set(bod, (contPorBod.get(bod) || 0) + s.contable);
    (d.batches || []).forEach(b => {
      const kl = String(b.batch || 'S/L').trim().toUpperCase();
      stockPorLote.set(kl, (stockPorLote.get(kl) || 0) + num(b.quantity));
    });
  });
  const gruposEM = EM.agrupar(vigentes.map(d => ({ id: d.id, data: d })), { locFilter: 'all', statFilter: 'all' });
  const cEM = gruposEM.reduce((s, g) => s + g.contableTotal, 0);
  const dEM = gruposEM.reduce((s, g) => s + g.disponibleTotal, 0);
  const fEM = gruposEM.reduce((s, g) => s + g.fisicoTotal, 0);
  const filasSC = vigentes.map(d => SC.fila(d.id, d));
  const cSC = filasSC.reduce((s, r) => s + r.contable, 0);
  const dSC = filasSC.reduce((s, r) => s + r.disp, 0);
  if (cEM !== contReal || dEM !== dispReal || fEM !== fisReal) {
    errores.push(`[INV5] ExistenciasMaestro (${cEM}/${dEM}/${fEM}) !== Real (${contReal}/${dispReal}/${fisReal})`);
  }
  if (cSC !== contReal || dSC !== dispReal) {
    errores.push(`[INV5] SAR_Saldos (${cSC}/${dSC}) !== Real (${contReal}/${dispReal})`);
  }

  /* INV 2: Kardex Global vs Contable consolidado */
  const kGlob = K.construirKardex(movsScope, { bodega: '', orden: 'asc' });
  if (kGlob.resumen.saldoContableFinal !== contReal) {
    errores.push(`[INV2] Kardex Global=${kGlob.resumen.saldoContableFinal} !== ContableReal=${contReal}`);
  }

  /* INV 3: Kardex por bodega */
  for (const bod of bodegas) {
    const kb = K.construirKardex(movsScope, { bodega: bod, orden: 'asc' });
    const realB = contPorBod.get(bod.trim()) || 0;
    if (kb.resumen.saldoContableFinal !== realB) {
      errores.push(`[INV3] Kardex(${bod})=${kb.resumen.saldoContableFinal} !== Real=${realB}`);
    }
  }

  /* INV 4: Kardex por lote */
  for (const lt of lotes) {
    const realLt = stockPorLote.get(lt) || 0;
    const tieneMov = movsScope.some(m => K.cantidadParaLote(m, lt) > 0 || String(m.batch || '').toUpperCase() === lt);
    if (realLt === 0 && !tieneMov) continue;
    const kl = K.construirKardex(movsScope, { bodega: '', lote: lt, orden: 'asc' });
    if (kl.resumen.saldoContableFinal !== realLt) {
      errores.push(`[INV4] Kardex(${lt})=${kl.resumen.saldoContableFinal} !== StockLote=${realLt}`);
    }
  }

  /* INV 6: Integridad de Bultos LPN */
  const activosLpn = bultosAll.filter(b => !b.anulado && !['VACIA', 'ENTREGADA', 'ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase()));
  const sumaPorBL = new Map();
  activosLpn.forEach(b => {
    if (b.bodega !== B.bodegaActualDe(b)) errores.push(`[INV6] ${b.folio}: bodega="${b.bodega}" !== bodegaActual="${b.bodegaActual}"`);
    const ficha = b.insumoId ? allIns.find(x => x.id === b.insumoId) : null;
    if (b.insumoId && (!ficha || !EM.esVigente(ficha) || String(ficha.location || '').trim() !== String(b.bodegaActual || b.bodega || '').trim())) {
      errores.push(`[INV6] ${b.folio}: insumoId=${b.insumoId} inconsistente con bodegaActual=${b.bodegaActual || b.bodega}`);
    }
    if (b.nivel !== 'interior') {
      const kl = `${String(b.bodegaActual || b.bodega || '').trim()}|${String(b.lote || 'S/L').trim().toUpperCase()}`;
      sumaPorBL.set(kl, (sumaPorBL.get(kl) || 0) + num(b.contenido));
    }
  });
  sumaPorBL.forEach((totB, kl) => {
    const [bod, lt] = kl.split('|');
    const fichBod = vigentes.filter(d => String(d.location || '').trim() === bod);
    const hayLote = fichBod.reduce((s, d) => s + (d.batches || []).filter(x => String(x.batch || 'S/L').trim().toUpperCase() === lt).reduce((a, x) => a + num(x.quantity), 0), 0);
    if (totB > hayLote) errores.push(`[INV6] ${kl}: sumBultos=${totB} > stockLote=${hayLote}`);
  });

  /* INV 7: firestore.rules movOk + inmutabilidad + auditor.js */
  sim.violacionesRules.filter(v => !v._r).forEach(v => { v._r = true; errores.push(`[INV7] movOk ${v.id} (${v.type}): ${v.errs.join('; ')}`); });
  sim.violacionesInmutabilidad.filter(v => !v._r).forEach(v => { v._r = true; errores.push(`[INV7] inmutabilidad ${v.id}: ${v.op}`); });
  sim.fallasAuditor.filter(v => !v._r).forEach(v => { v._r = true; errores.push(`[INV7] auditor ${v.id}: dStock=${v.cambioStock} vs dMov=${v.deltaMovs}`); });

  if (errores.length) {
    throw new Error(`${etiqueta} falló invariantes:\n  - ` + errores.join('\n  - '));
  }
  return { contReal, dispReal, fisReal };
}

async function correrCaso(id, nombre, fn) {
  sim.setFlujo(`${id} ${nombre}`);
  try {
    const det = await fn();
    casos.push({ id, nombre, ok: true, detalle: det || 'OK' });
    console.log(`OK    [${id}] ${nombre}${det ? ' — ' + det : ''}`);
  } catch (e) {
    const msg = (e && e.message) ? e.message : String(e);
    casos.push({ id, nombre, ok: false, detalle: msg });
    console.log(`FALLA [${id}] ${nombre} — ${msg}`);
  }
}

/* --------------------------------------------------------------------------
 * 4. Ejecución del guion E2E completo + casos borde
 * -------------------------------------------------------------------------- */
(async () => {
  const anio = new Date().getFullYear();
  const PROD = 'APOSITO ESTERIL QA RECEPCION 10X10';
  const SKU = 'SAR-910001';
  const ID_CEN = 'qa-rec-central';
  const ID_CAM = 'qa-rec-cam';
  const REC_CENTRAL = 'Recepción · Bodega Central';
  const scopeCfg = {
    codigoSAR: SKU,
    prodNombre: PROD,
    bodegas: ['Bodega Central', 'Bodega CAM', REC_CENTRAL],
    lotes: ['LOTE-ISOC', 'LOTE-REG', 'LOTE-OC', 'LOTE-CAM']
  };

  /* Semilla base: bodegas, contadores, ficha en Bodega Central (stock 0) y Bodega CAM (stock 0), OC */
  db.sembrando = true;
  await setDoc(doc(db, 'Bodegas', 'bod-central'), { name: 'Bodega Central', type: 'principal', prefijo: 'CEN', isActive: true, archivada: false });
  await setDoc(doc(db, 'Bodegas', 'bod-cam'), { name: 'Bodega CAM', type: 'transitoria', prefijo: 'CAM', isActive: true, archivada: false });
  await setDoc(doc(db, 'Bodegas', 'bod-carro'), { name: 'Carro de Paro 1', type: 'carro_paro', isActive: true, archivada: false });
  await setDoc(doc(db, 'Bodegas', 'bod-ext'), { name: 'CESFAM Externo', type: 'externa', isActive: true, archivada: false });
  await setDoc(doc(db, 'Contadores', `correlativo-bultos-${anio}`), { valor: 0 });
  await setDoc(doc(db, 'Contadores', `acta-${anio}`), { ultimo: 0, anio });
  await setDoc(doc(db, 'Insumos', ID_CEN), {
    name: PROD, name_lowercase: PROD.toLowerCase(), codigoSAR: SKU, codigoMP: '910001',
    category: 'Curacion', location: 'Bodega Central', bodegaId: 'bod-central', bodegaNombre: 'Bodega Central',
    quantity: 0, sobregiro: 0, batches: [], criticalLimit: 20, unitPrice: 500
  });
  await setDoc(doc(db, 'Insumos', ID_CAM), {
    name: PROD, name_lowercase: PROD.toLowerCase(), codigoSAR: SKU, codigoMP: '910001',
    category: 'Curacion', location: 'Bodega CAM', bodegaId: 'bod-cam', bodegaNombre: 'Bodega CAM',
    quantity: 0, sobregiro: 0, batches: [], criticalLimit: 20, unitPrice: 500
  });
  await setDoc(doc(db, 'Seguimiento_OC', 'oc-rec-e2e'), {
    numeroOC: '1298355-910-SE26', proveedor: 'PROVEEDOR REC E2E', estado: 'ENVIADA',
    columnas: [{ key: 'sar', centro: 'SAR', memo: '10', cdp: '101' }],
    lineas: [{ descripcion: PROD, codigoMP: '910001', insumoName: PROD, dist: { sar: 100 }, recibido: {}, ingresado: {}, entregado: {} }],
    recepciones: []
  });
  db.sembrando = false;

  /* Preparar estado previo transaccional real:
     - Sobregiro 30 en Bodega Central (stock 0) vía acta sin respaldo
     - 100 u. en Bodega CAM (LOTE-CAM) vía Ingreso sin OC para luego traspasarlas */
  await AE.emitir({
    origen: 'Bodega Central', centro: 'URGENCIA INICIAL',
    items: [{ id: ID_CEN, nombre: PROD, bodega: 'Bodega Central', cantidad: 30, codigo: '910001' }],
    pendientes: [], documentos: []
  }, EMAIL);
  await ISOC.confirmar({
    opId: 'qa-prep-cam', folio: `ING-${anio}-91000`, motivo: 'cenabast',
    origen: 'CENABAST PREP', documento: 'GD-CAM-0',
    destino: { nombre: 'Bodega CAM', id: 'bod-cam' },
    lineas: [{ nombre: PROD, insumoId: ID_CAM, tipoInsumo: 'medico', category: 'Curacion', lote: 'LOTE-CAM', vence: '2028-12-31', cantidad: 100, codigoMP: '910001' }]
  });

  /* === PARTE A: CICLO COMPLETO DE RECEPCIÓN TRANSITORIA === */
  let bodRecCentral = null;
  let idFichaRec = null;
  let bultoOcFolio = null;

  await correrCaso('A1', 'Crear recepción con crearRecepcionesEnLote (y verificar idempotencia + sobregiro 30 inicial)', async () => {
    const cen0 = await ver('Insumos', ID_CEN);
    assert.strictEqual(num(cen0.quantity), 0);
    assert.strictEqual(num(cen0.sobregiro), 30);

    const listaBod = await BR.cargarBodegas(true, { f: F, db });
    const plan = BR.planificarRecepcionesEnLote(listaBod);
    const sug = plan.filter(p => p.sugerida);
    const noSug = plan.filter(p => !p.sugerida && !p.existe);
    assert.deepStrictEqual(sug.map(p => p.destino), ['Bodega CAM', 'Bodega Central']);
    assert.deepStrictEqual(noSug.map(p => p.destino), ['Carro de Paro 1', 'CESFAM Externo']);

    const r1 = await BR.crearRecepcionesEnLote(sug, { rol: 'admin', usuario: EMAIL, f: F, db });
    assert.strictEqual(r1.creadas.length, 2);
    const r2 = await BR.crearRecepcionesEnLote(sug, { rol: 'admin', usuario: EMAIL, f: F, db });
    assert.strictEqual(r2.creadas.length, 0);
    assert.strictEqual(r2.omitidas.length, 2);

    bodRecCentral = BR.recepcionDe('Bodega Central');
    assert.ok(bodRecCentral && bodRecCentral.name === REC_CENTRAL && bodRecCentral.id === 'rec-bodega-central');
    await auditar7Invariantes('A1', scopeCfg);
    return `creadas=${r1.creadas.length}, idempotente omitidas=${r2.omitidas.length}`;
  });

  await correrCaso('A2', 'Ingreso 100 u. vía Ingresos sin OC -> Recepción (deuda Central intacta)', async () => {
    await ISOC.confirmar({
      opId: 'qa-isoc-rec-1', folio: `ING-${anio}-91001`, motivo: 'cenabast',
      origen: 'CENABAST QA', documento: 'GD-101',
      destino: { nombre: REC_CENTRAL, id: bodRecCentral.id },
      lineas: [{ nombre: PROD, tipoInsumo: 'medico', category: 'Curacion', lote: 'LOTE-ISOC', vence: '2027-06-30', cantidad: 100, codigoMP: '910001' }]
    }, { buscarFicha: null });

    const cen = await ver('Insumos', ID_CEN);
    const rec = F.todos('Insumos').find(x => x.location === REC_CENTRAL && EM.esVigente(x));
    assert.ok(rec, 'Debe existir ficha en Recepción · Bodega Central');
    idFichaRec = rec.id;
    assert.strictEqual(num(cen.sobregiro), 30, 'Sobregiro de principal NO debe cambiar');
    assert.strictEqual(num(cen.quantity), 0, 'Stock de principal sigue en 0');
    assert.strictEqual(num(rec.quantity), 100, '100 u. disponibles en recepción');
    assert.strictEqual(EM.saldosDeFicha(rec).disponible, 100);
    await auditar7Invariantes('A2', scopeCfg);
    return `Recepción=100 disp., Central sg=30 intacto`;
  });

  await correrCaso('A3', 'Ingreso 100 u. vía Regularización -> Recepción (deuda Central intacta)', async () => {
    const mkIn = (val, extra = {}) => Object.assign(mkEl('input'), { value: String(val), ...extra });
    Object.assign(domMap, {
      'reg-insumo': mkIn(PROD),
      'reg-lote': mkIn('LOTE-REG'),
      'reg-sin-lote': mkIn('', { checked: false }),
      'reg-vence': mkIn('2027-09-30'),
      'reg-sin-vence': mkIn('', { checked: false }),
      'reg-tipoInsumo': mkIn('medico'),
      'reg-cantidad': mkIn('100'),
      'reg-u-interior': mkIn('100'),
      'reg-categoria': mkIn('Curacion'),
      'reg-proveedor': mkIn('PROVEEDOR REG QA'),
      'reg-bodega': mkIn(REC_CENTRAL, { selectedOptions: [{ dataset: { id: bodRecCentral.id } }] }),
      'reg-oc': mkIn(''),
      'reg-codigoMP': mkIn('910001'),
      'reg-tipoCompra': mkIn('S/I'),
      'reg-obs': mkIn('Regularización QA en recepción'),
      'reg-btn-submit': mkEl('button')
    });
    await Reg._pruebas.recargar();
    await Reg._pruebas.guardar();

    const cen = await ver('Insumos', ID_CEN);
    const rec = await ver('Insumos', idFichaRec);
    assert.strictEqual(num(cen.sobregiro), 30);
    assert.strictEqual(num(cen.quantity), 0);
    assert.strictEqual(num(rec.quantity), 200);
    await auditar7Invariantes('A3', scopeCfg);
    return `Recepción=200 disp., Central sg=30 intacto`;
  });

  await correrCaso('A4', 'Ingreso 100 u. vía Recepción de OC -> Recepción + bulto LPN (deuda Central intacta)', async () => {
    const ocData = { id: 'oc-rec-e2e', ...(await ver('Seguimiento_OC', 'oc-rec-e2e')) };
    await SOC.recepcionConStock(ocData, {
      provDoc: 'PROVEEDOR REC E2E', recId: `REC-${anio}-91001`, hora: '10:00', key: 'sar',
      det: [{ i: 0, insumoName: PROD, cantidad: 100, lote: 'LOTE-OC', vence: '2028-03-31', cajas: 1 }],
      incidencias: [], guia: 'G-OC-910', fecha: '2026-12-21', obs: 'Ingreso OC en recepción',
      notificar: false, ingresaStock: true, central: REC_CENTRAL, interactivo: false
    });
    const [bulto] = await B.crear({
      nombre: PROD, insumoId: idFichaRec, codigoSAR: SKU, codigoMP: '910001',
      bodega: REC_CENTRAL, lote: 'LOTE-OC', vence: '2028-03-31', total: 100, cajas: 1,
      proveedor: 'PROVEEDOR REC E2E', oc: '1298355-910-SE26', rec: `REC-${anio}-91001`, fechaRecepcion: '2026-12-21'
    });
    bultoOcFolio = bulto.folio;

    const cen = await ver('Insumos', ID_CEN);
    const rec = await ver('Insumos', idFichaRec);
    assert.strictEqual(num(cen.sobregiro), 30);
    assert.strictEqual(num(cen.quantity), 0);
    assert.strictEqual(num(rec.quantity), 300);
    await auditar7Invariantes('A4', scopeCfg);
    return `Recepción=300 disp., LPN=${bultoOcFolio}, Central sg=30 intacto`;
  });

  await correrCaso('A5', 'Ingreso 100 u. vía Traspaso CAM -> Recepción (sugerido por SAR_Traspaso; deuda Central intacta)', async () => {
    const sugDest = T.sugerirRecepcionDestino('Bodega CAM', 'Bodega Central', BR);
    assert.ok(sugDest && sugDest.name === REC_CENTRAL);
    await T.moverUno(ID_CAM, 'Bodega CAM', sugDest.name, [{ clave: 'LOTE-CAM|2028-12-31', qty: 100 }], 'Traspaso a recepción sugerida', { directo: true });

    const cen = await ver('Insumos', ID_CEN);
    const cam = await ver('Insumos', ID_CAM);
    const rec = await ver('Insumos', idFichaRec);
    assert.strictEqual(num(cen.sobregiro), 30);
    assert.strictEqual(num(cen.quantity), 0);
    assert.strictEqual(num(cam.quantity), 0);
    assert.strictEqual(num(rec.quantity), 400);
    await auditar7Invariantes('A5', scopeCfg);
    return `Recepción=400 disp. (4 vías × 100), CAM=0, Central sg=30 intacto`;
  });

  await correrCaso('A6', 'Descuento desde Recepción vía Acta de Entrega (-25 u.)', async () => {
    const acta = await AE.emitir({
      origen: REC_CENTRAL, centro: 'BOX PROCEDIMIENTOS',
      items: [{ id: idFichaRec, nombre: PROD, bodega: REC_CENTRAL, cantidad: 25, codigo: '910001' }],
      pendientes: [], documentos: []
    }, EMAIL);
    const rec = await ver('Insumos', idFichaRec);
    const cen = await ver('Insumos', ID_CEN);
    assert.strictEqual(num(rec.quantity), 375);
    assert.strictEqual(num(cen.sobregiro), 30);
    await auditar7Invariantes('A6', scopeCfg);
    return `${acta.numero} descontó 25 u. -> Recepción=375`;
  });

  await correrCaso('A7', 'Descuento desde Recepción vía Solicitud de Insumos (-15 u.)', async () => {
    const solId = `SOL-${anio}-91001`;
    const solDoc = {
      tipo: SI.TIPO, numero: solId, correlativo: solId, estado: 'PREPARACION',
      solicitante: 'Enfermería QA', servicio: 'Box Curación', bodega: '',
      lineas: [{
        nombre: PROD, cantidad: 15, entregar: 15, estado: 'ok', movidos: [],
        seleccion: [{ insumoId: idFichaRec, bodega: REC_CENTRAL, clave: 'LOTE-ISOC|2027-06-30', lote: 'LOTE-ISOC', qty: 15 }]
      }],
      historial: []
    };
    db.sembrando = true;
    await setDoc(doc(db, SI.COL, solId), solDoc);
    db.sembrando = false;

    const rSol = await SI._prueba.procesar(solId, solDoc);
    assert.ok(rSol && rSol.hecho, `Solicitud falló: ${JSON.stringify(rSol)}`);
    const rec = await ver('Insumos', idFichaRec);
    const solPost = await ver(SI.COL, solId);
    assert.strictEqual(num(rec.quantity), 360);
    assert.strictEqual(solPost.estado, 'LISTA');
    await auditar7Invariantes('A7', scopeCfg);
    return `${solId} descontó 15 u. -> Recepción=360`;
  });

  await correrCaso('A8', 'Pistoleo de bulto LPN en Recepción y rebaje atómico parcial (-20 u.)', async () => {
    const leido = await B.leer(bultoOcFolio);
    assert.ok(leido && B.bodegaActualDe(leido) === REC_CENTRAL && num(leido.contenido) === 100);
    const valTr = T.validarBodegaBultoTraspaso({ folio: bultoOcFolio, bodegaActual: B.bodegaActualDe(leido) }, REC_CENTRAL);
    assert.strictEqual(valTr.ok, true);

    /* Descontar 20 u. escaneando el LPN en un acta real */
    await AE.emitir({
      origen: REC_CENTRAL, centro: 'BOX PISTOLEO',
      items: [{
        id: idFichaRec, nombre: PROD, bodega: REC_CENTRAL, cantidad: 20, codigo: '910001',
        lote: 'LOTE-OC', vence: '2028-03-31', cajas: [{ folio: bultoOcFolio, qty: 20 }]
      }],
      pendientes: [], documentos: []
    }, EMAIL);

    const bPost = await ver('Contadores', 'bulto-' + bultoOcFolio);
    const rec = await ver('Insumos', idFichaRec);
    assert.strictEqual(num(bPost.contenido), 80, 'LPN baja atómicamente 100 -> 80');
    assert.strictEqual(num(rec.quantity), 340);
    await auditar7Invariantes('A8', scopeCfg);
    return `${bultoOcFolio}: 100 -> 80 u., Recepción=340`;
  });

  await correrCaso('A9', 'Rectificar sobregiro de Bodega Central (30 -> 0) por conteo físico', async () => {
    const rRect = await SC.rectificarSobregiro(ID_CEN, {
      stockFisicoReal: 0,
      motivo: 'Conteo físico QA confirma 0 u. reales en Bodega Central',
      confirmadoConteo: true,
      idMov: 'qa-rec-rect-1'
    });
    assert.strictEqual(rRect.sobregiroSaldado, 30);
    const cen = await ver('Insumos', ID_CEN);
    assert.strictEqual(num(cen.sobregiro), 0);
    assert.strictEqual(num(cen.quantity), 0);
    await auditar7Invariantes('A9', scopeCfg);
    return `sobregiroSaldado=30, Central queda 0 u. / 0 sg`;
  });

  await correrCaso('A10', 'Consolidar Recepción -> Bodega Central (340 u. + reubicación LPN sin duplicar)', async () => {
    const bultosAntes = F.todos('Contadores').filter(x => x.tipo === 'bulto').length;
    const plan = await BR.planificarConsolidacion(bodRecCentral, { f: F, db });
    assert.strictEqual(plan.bloqueado, false);
    assert.strictEqual(plan.totalUnidades, 340);
    assert.ok(plan.totalBultos >= 1);

    const rCons = await BR.ejecutarConsolidacion(bodRecCentral, {
      rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-main-1', plan, f: F, db
    });
    assert.strictEqual(rCons.movidos, 1);
    assert.strictEqual(rCons.unidades, 340);
    assert.strictEqual(rCons.listaParaArchivar, true);

    const cen = await ver('Insumos', ID_CEN);
    const rec = await ver('Insumos', idFichaRec);
    const bultoPost = await ver('Contadores', 'bulto-' + bultoOcFolio);
    const bultosDesp = F.todos('Contadores').filter(x => x.tipo === 'bulto').length;
    assert.strictEqual(num(cen.quantity), 340, 'Bodega Central recibe exactamente 340 u.');
    assert.strictEqual(num(rec.quantity), 0, 'Recepción queda en 0');
    assert.strictEqual(bultosDesp, bultosAntes, 'No se duplican etiquetas LPN');
    assert.strictEqual(bultoPost.bodegaActual, 'Bodega Central');
    assert.strictEqual(bultoPost.insumoId, ID_CEN);
    await auditar7Invariantes('A10', scopeCfg);
    return `Central=340 u., Recepción=0 u., ${rCons.bultosReubicados} bulto(s) reubicado(s)`;
  });

  await correrCaso('A11', 'Repetir consolidación (idempotencia con mismo y distinto consolidacionId)', async () => {
    const planVacio = await BR.planificarConsolidacion(bodRecCentral, { f: F, db });
    const rDup1 = await BR.ejecutarConsolidacion(bodRecCentral, {
      rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-main-1',
      plan: { ...planVacio, items: [{ id: idFichaRec, name: PROD, quantity: 340, lotes: [], bultos: [] }] },
      f: F, db
    });
    const rDup2 = await BR.ejecutarConsolidacion(bodRecCentral, {
      rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-main-2', plan: planVacio, f: F, db
    });
    const cen = await ver('Insumos', ID_CEN);
    assert.strictEqual(rDup1.movidos, 0);
    assert.strictEqual(rDup1.yaHechos, 1);
    assert.strictEqual(rDup2.movidos, 0);
    assert.strictEqual(num(cen.quantity), 340, 'Stock en Central no debe duplicarse');
    await auditar7Invariantes('A11', scopeCfg);
    return `yaHechos=${rDup1.yaHechos}, Central sigue en 340 u.`;
  });

  await correrCaso('A12', 'Archivar bodega de recepción y verificar preservación de historial y principal', async () => {
    const rArch = await BR.archivarBodegaRecepcion(bodRecCentral, {
      rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-main-1', f: F, db
    });
    assert.strictEqual(rArch.archivada, true);
    await BR.cargarBodegas(true, { f: F, db });
    assert.strictEqual(BR.recepcionDe('Bodega Central'), null, 'Recepción archivada no debe seguir sugerida');
    const bodCen = await ver('Bodegas', 'bod-central');
    assert.strictEqual(bodCen.name, 'Bodega Central');
    await auditar7Invariantes('A12', scopeCfg);
    return `archivada=true, recepcionDe=null, Kardex e invariantes intactos`;
  });

  /* === PARTE B: CASOS BORDE === */

  /* B1: Bodega con espacio al final en el nombre («Bodega Transitoria ») */
  await correrCaso('B1', 'Caso borde: bodega con espacio final («Bodega Transitoria ») en lote + ingreso + consolidación', async () => {
    const NOM_ESP = 'Bodega Transitoria ';
    const PROD_SP = 'JERINGA 5 ML ESPACIO QA';
    const SKU_SP = 'SAR-920001';
    db.sembrando = true;
    await setDoc(doc(db, 'Bodegas', 'bod-trans-sp'), { name: NOM_ESP, type: 'transitoria', isActive: true, archivada: false });
    await setDoc(doc(db, 'Insumos', 'ins-trans-sp-orig'), {
      name: PROD_SP, name_lowercase: PROD_SP.toLowerCase(), codigoSAR: SKU_SP,
      location: NOM_ESP, bodegaId: 'bod-trans-sp', bodegaNombre: NOM_ESP,
      quantity: 15, sobregiro: 0, batches: [{ batch: 'L-SP1', quantity: 15, expirationDate: '2028-05-01' }]
    });
    db.sembrando = false;

    const lista = await BR.cargarBodegas(true, { f: F, db });
    const planLote = BR.planificarRecepcionesEnLote(lista).filter(p => p.destinoId === 'bod-trans-sp');
    assert.strictEqual(planLote.length, 1);
    await BR.crearRecepcionesEnLote(planLote, { rol: 'admin', usuario: EMAIL, f: F, db });
    const recSp = BR.recepcionDe(NOM_ESP);
    assert.ok(recSp, 'recepcionDe debe encontrar la recepción para «Bodega Transitoria »');

    await ISOC.confirmar({
      opId: 'qa-isoc-sp', folio: `ING-${anio}-92001`, motivo: 'cenabast',
      origen: 'PROV SP', documento: 'GD-SP1',
      destino: { nombre: recSp.name, id: recSp.id },
      lineas: [{ nombre: PROD_SP, tipoInsumo: 'medico', category: 'General', lote: 'L-SP2', vence: '2028-08-01', cantidad: 25 }]
    }, { buscarFicha: null });

    const planC = await BR.planificarConsolidacion(recSp, { f: F, db });
    await BR.ejecutarConsolidacion(recSp, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-sp', plan: planC, f: F, db });

    const fichasEnDestino = F.todos('Insumos').filter(x => EM.esVigente(x) && x.codigoSAR === SKU_SP && String(x.location || '').trim() === 'Bodega Transitoria');
    const origPost = await ver('Insumos', 'ins-trans-sp-orig');
    if (fichasEnDestino.length !== 1 || num(origPost.quantity) !== 40) {
      regHallazgo(
        'B1',
        'ALTA',
        'bodega-recepcion.js:308,451,460,524,974',
        `Bodega con espacio final («${NOM_ESP}»): planificarRecepcionesEnLote y evaluarPlanConsolidacion hacen limpio(name) y consolidan buscando location == "Bodega Transitoria" (sin espacio). Esperado: 1 ficha única (ins-trans-sp-orig) con 40 u.; obtenido: ${fichasEnDestino.length} ficha(s) [${fichasEnDestino.map(f => `${f.id}(loc="${f.location}",q=${f.quantity})`).join(', ')}].`
      );
      throw new Error(`Duplicó ficha por espacio final: ${fichasEnDestino.length} fichas (ins-trans-sp-orig quedó en ${origPost.quantity} u. en vez de 40 u.)`);
    }
    return `1 ficha consolidada con 40 u.`;
  });

  /* B2: Bloqueo al consolidar con reserva activa en la recepción */
  await correrCaso('B2', 'Caso borde: consolidar con reserva activa en recepción bloquea con mensaje claro', async () => {
    const recCam = BR.recepcionDe('Bodega CAM');
    const PROD_RES = 'GASA RESERVA BLOQUEO QA';
    await ISOC.confirmar({
      opId: 'qa-isoc-res', folio: `ING-${anio}-92002`, motivo: 'cenabast',
      origen: 'PROV RES', documento: 'GD-RES',
      destino: { nombre: recCam.name, id: recCam.id },
      lineas: [{ nombre: PROD_RES, tipoInsumo: 'medico', category: 'General', lote: 'L-RES', vence: '2028-06-01', cantidad: 30 }]
    }, { buscarFicha: null });
    const fRes = F.todos('Insumos').find(x => x.location === recCam.name && x.name === PROD_RES);
    const actaRes = await AE.emitirDiferido({
      origen: recCam.name, centro: 'CESFAM BLOQ',
      items: [{ id: fRes.id, nombre: PROD_RES, bodega: recCam.name, cantidad: 10 }],
      pendientes: [], documentos: []
    }, EMAIL);

    const planB = await BR.planificarConsolidacion(recCam, { f: F, db });
    assert.strictEqual(planB.bloqueado, true);
    assert.strictEqual(planB.bloqueos.reservas.length, 1);
    let errMsg = '';
    try {
      await BR.ejecutarConsolidacion(recCam, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-bloq-res', plan: planB, f: F, db });
    } catch (e) { errMsg = e.message || String(e); assert.strictEqual(e.code, 'sar/consolidacion-bloqueada'); }
    assert.ok(/reservado/i.test(errMsg), `Mensaje poco claro: ${errMsg}`);
    await AE.anular(actaRes.numero, 'Limpieza B2', EMAIL);
    return `Bloqueado correctamente: "${errMsg}"`;
  });

  /* B3a: Bloqueo al consolidar con sobregiro pendiente EN LA RECEPCIÓN */
  await correrCaso('B3a', 'Caso borde: consolidar con sobregiro pendiente en la recepción bloquea con mensaje claro', async () => {
    const recCam = BR.recepcionDe('Bodega CAM');
    const fRec = F.todos('Insumos').find(x => x.location === recCam.name && x.name === 'GASA RESERVA BLOQUEO QA');
    await AE.emitir({
      origen: recCam.name, centro: 'URGENCIA SG REC',
      items: [{ id: fRec.id, nombre: fRec.name, bodega: recCam.name, cantidad: num(fRec.quantity) + 5 }],
      pendientes: [], documentos: []
    }, EMAIL);
    const planSg = await BR.planificarConsolidacion(recCam, { f: F, db });
    assert.strictEqual(planSg.bloqueado, true);
    assert.strictEqual(planSg.bloqueos.sobregiros.length, 1);
    let errMsg = '';
    try {
      await BR.ejecutarConsolidacion(recCam, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-bloq-sg', plan: planSg, f: F, db });
    } catch (e) { errMsg = e.message || String(e); assert.strictEqual(e.code, 'sar/consolidacion-bloqueada'); }
    assert.ok(/sobregiro/i.test(errMsg), `Mensaje poco claro: ${errMsg}`);
    return `Bloqueado correctamente: "${errMsg}"`;
  });

  /* B3b: Consolidar cuando la BODEGA PRINCIPAL DESTINO todavía tiene sobregiro sin rectificar */
  await correrCaso('B3b', 'Caso borde: consolidar hacia principal que aún tiene sobregiro pendiente (verificar comportamiento)', async () => {
    const PROD_SGD = 'SUERO DESTINO SOBREGIRO QA';
    const SKU_SGD = 'SAR-920003';
    db.sembrando = true;
    await setDoc(doc(db, 'Bodegas', 'bod-sat-sg'), { name: 'Bodega Satélite SG', type: 'satelite', isActive: true, archivada: false });
    await setDoc(doc(db, 'Insumos', 'ins-sat-sg-dest'), {
      name: PROD_SGD, name_lowercase: PROD_SGD.toLowerCase(), codigoSAR: SKU_SGD,
      location: 'Bodega Satélite SG', bodegaId: 'bod-sat-sg', bodegaNombre: 'Bodega Satélite SG',
      quantity: 0, sobregiro: 12, sobregiroDetalle: [{ acta: 'AE-OLD-1', qty: 12 }], batches: []
    });
    db.sembrando = false;

    const lista = await BR.cargarBodegas(true, { f: F, db });
    const planL = BR.planificarRecepcionesEnLote(lista).filter(p => p.destinoId === 'bod-sat-sg');
    await BR.crearRecepcionesEnLote(planL, { rol: 'admin', usuario: EMAIL, f: F, db });
    const recSat = BR.recepcionDe('Bodega Satélite SG');

    await ISOC.confirmar({
      opId: 'qa-isoc-sgd', folio: `ING-${anio}-92003`, motivo: 'cenabast',
      origen: 'PROV SGD', documento: 'GD-SGD',
      destino: { nombre: recSat.name, id: recSat.id },
      lineas: [{ nombre: PROD_SGD, tipoInsumo: 'medico', category: 'General', lote: 'L-SGD', vence: '2028-10-01', cantidad: 25 }]
    }, { buscarFicha: null });

    const planC = await BR.planificarConsolidacion(recSat, { f: F, db });
    if (!planC.bloqueado) {
      await BR.ejecutarConsolidacion(recSat, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-sgd', plan: planC, f: F, db });
      const destPost = await ver('Insumos', 'ins-sat-sg-dest');
      if (num(destPost.quantity) > 0 && num(destPost.sobregiro) > 0) {
        regHallazgo(
          'B3b',
          'MEDIA',
          'bodega-recepcion.js:433-466,583-606',
          `Consolidar hacia principal con sobregiro pendiente (sobregiro=12 en Bodega Satélite SG) NO bloquea ni advierte ni cuadra el sobregiro: deja la ficha destino en estado inconsistente quantity=${destPost.quantity} y sobregiro=${destPost.sobregiro} simultáneamente (la deuda de la principal absorbe visualmente 12 u. del Disponible sin movimiento CUADRE_SOBREGIRO).`
        );
        throw new Error(`Permitió consolidar sobre principal con sobregiro=12 sin bloquear ni cuadrar (quedó quantity=${destPost.quantity} + sobregiro=${destPost.sobregiro})`);
      }
    }
    return `Consolidación controlada correctamente`;
  });

  /* B4a: Producto FUSIONADO en la principal (debe consolidar en la ficha oficial vigente, sin tocar FUSIONADO) */
  await correrCaso('B4a', 'Caso borde: ficha FUSIONADO en la principal redirige consolidación a la ficha vigente', async () => {
    const PROD_FUS = 'VENDA ELASTICA FUSION QA';
    const SKU_FUS = 'SAR-920004';
    db.sembrando = true;
    await setDoc(doc(db, 'Bodegas', 'bod-desp-fus'), { name: 'Farmacia Fusión QA', type: 'despacho', isActive: true, archivada: false });
    await setDoc(doc(db, 'Insumos', 'tras_venda-elastica-fusion-qa__farmacia-fusion-qa'), {
      name: PROD_FUS, name_lowercase: PROD_FUS.toLowerCase(), codigoSAR: '#N/A',
      location: 'Farmacia Fusión QA', quantity: 0, batches: [], estado: 'FUSIONADO', fusionadoEn: 'ins-fus-oficial'
    });
    await setDoc(doc(db, 'Insumos', 'ins-fus-oficial'), {
      name: PROD_FUS, name_lowercase: PROD_FUS.toLowerCase(), codigoSAR: SKU_FUS,
      location: 'Farmacia Fusión QA', bodegaId: 'bod-desp-fus', bodegaNombre: 'Farmacia Fusión QA',
      quantity: 10, sobregiro: 0, batches: [{ batch: 'L-F1', quantity: 10, expirationDate: '2028-04-01' }]
    });
    db.sembrando = false;

    const lista = await BR.cargarBodegas(true, { f: F, db });
    const planL = BR.planificarRecepcionesEnLote(lista).filter(p => p.destinoId === 'bod-desp-fus');
    await BR.crearRecepcionesEnLote(planL, { rol: 'admin', usuario: EMAIL, f: F, db });
    const recFus = BR.recepcionDe('Farmacia Fusión QA');

    await ISOC.confirmar({
      opId: 'qa-isoc-fus', folio: `ING-${anio}-92004`, motivo: 'cenabast',
      origen: 'PROV FUS', documento: 'GD-FUS',
      destino: { nombre: recFus.name, id: recFus.id },
      lineas: [{ nombre: PROD_FUS, tipoInsumo: 'medico', category: 'General', lote: 'L-F2', vence: '2028-11-01', cantidad: 30 }]
    }, { buscarFicha: null });

    const planC = await BR.planificarConsolidacion(recFus, { f: F, db });
    await BR.ejecutarConsolidacion(recFus, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-fus', plan: planC, f: F, db });

    const ofPost = await ver('Insumos', 'ins-fus-oficial');
    const fusPost = await ver('Insumos', 'tras_venda-elastica-fusion-qa__farmacia-fusion-qa');
    assert.strictEqual(num(ofPost.quantity), 40, 'Ficha oficial debe recibir las 30 u. (10 + 30 = 40)');
    assert.strictEqual(num(fusPost.quantity), 0, 'Ficha FUSIONADO no debe recibir stock');
    assert.strictEqual(fusPost.estado, 'FUSIONADO');
    return `Consolidó en ins-fus-oficial (40 u.); ficha FUSIONADO intacta en 0`;
  });

  /* B4b: Producto REPETIDO (2 fichas activas del mismo producto en la principal: una #N/A en 0 y una oficial con stock) */
  await correrCaso('B4b', 'Caso borde: producto repetido (2 fichas activas) en la principal prioriza ficha oficial/con stock', async () => {
    const PROD_REP = 'GUANTE LATEX REPETIDO QA';
    const SKU_REP = 'SAR-920005';
    db.sembrando = true;
    await setDoc(doc(db, 'Bodegas', 'bod-desp-rep'), { name: 'Farmacia Repetido QA', type: 'despacho', isActive: true, archivada: false });
    /* Primera ficha sembrada: duplicado #N/A con quantity 0 */
    await setDoc(doc(db, 'Insumos', 'ins-rep-dup-cero'), {
      name: PROD_REP, name_lowercase: PROD_REP.toLowerCase(), codigoSAR: '#N/A', provisional: true,
      location: 'Farmacia Repetido QA', quantity: 0, sobregiro: 0, batches: []
    });
    /* Segunda ficha sembrada: ficha oficial con codigoSAR y 12 u. */
    await setDoc(doc(db, 'Insumos', 'ins-rep-oficial'), {
      name: PROD_REP, name_lowercase: PROD_REP.toLowerCase(), codigoSAR: SKU_REP,
      location: 'Farmacia Repetido QA', bodegaId: 'bod-desp-rep', bodegaNombre: 'Farmacia Repetido QA',
      quantity: 12, sobregiro: 0, batches: [{ batch: 'L-R1', quantity: 12, expirationDate: '2028-04-01' }]
    });
    db.sembrando = false;

    const lista = await BR.cargarBodegas(true, { f: F, db });
    const planL = BR.planificarRecepcionesEnLote(lista).filter(p => p.destinoId === 'bod-desp-rep');
    await BR.crearRecepcionesEnLote(planL, { rol: 'admin', usuario: EMAIL, f: F, db });
    const recRep = BR.recepcionDe('Farmacia Repetido QA');

    await ISOC.confirmar({
      opId: 'qa-isoc-rep', folio: `ING-${anio}-92005`, motivo: 'cenabast',
      origen: 'PROV REP', documento: 'GD-REP',
      destino: { nombre: recRep.name, id: recRep.id },
      lineas: [{ nombre: PROD_REP, tipoInsumo: 'medico', category: 'General', lote: 'L-R2', vence: '2028-11-01', cantidad: 20 }]
    }, { buscarFicha: null });

    const planC = await BR.planificarConsolidacion(recRep, { f: F, db });
    await BR.ejecutarConsolidacion(recRep, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-rep', plan: planC, f: F, db });

    const dupPost = await ver('Insumos', 'ins-rep-dup-cero');
    const ofPost = await ver('Insumos', 'ins-rep-oficial');
    const vigentesRep = F.todos('Insumos').filter(x => EM.esVigente(x) && x.location === 'Farmacia Repetido QA' && x.name === PROD_REP);
    assert.strictEqual(vigentesRep.length, 2, 'No debe crear una 3.ª ficha');
    if (num(ofPost.quantity) !== 32 || num(dupPost.quantity) !== 0) {
      regHallazgo(
        'B4b',
        'MEDIA',
        'bodega-recepcion.js:384-390',
        `Con 2 fichas activas del mismo nombre en la principal (duplicado #N/A en 0 y oficial SAR-920005 con 12 u.), consolidó en ${num(dupPost.quantity) > 0 ? 'ins-rep-dup-cero (#N/A)' : 'otra ficha'} en vez de ins-rep-oficial (esperado: oficial=32, dup=0; obtenido: oficial=${ofPost.quantity}, dup=${dupPost.quantity}).`
      );
      throw new Error(`Consolidó en ficha duplicada #N/A: oficial=${ofPost.quantity}, dup=${dupPost.quantity}`);
    }
    return `Consolidó en ins-rep-oficial (32 u.); dup #N/A en 0 u.; sin 3.ª ficha`;
  });

  /* B4c: Producto repetido SIN codigoSAR (#N/A) en la principal (primera ficha q=0, segunda ficha q=12) */
  await correrCaso('B4c', 'Caso borde: 2 fichas repetidas #N/A en la principal (q=0 y q=12) prioriza la que tiene stock', async () => {
    const PROD_NA2 = 'ALGODON REPETIDO NA QA';
    db.sembrando = true;
    await setDoc(doc(db, 'Bodegas', 'bod-desp-na2'), { name: 'Farmacia RepNA QA', type: 'despacho', isActive: true, archivada: false });
    await setDoc(doc(db, 'Insumos', 'ins-na2-cero'), {
      name: PROD_NA2, name_lowercase: PROD_NA2.toLowerCase(), codigoSAR: '#N/A',
      location: 'Farmacia RepNA QA', quantity: 0, sobregiro: 0, batches: []
    });
    await setDoc(doc(db, 'Insumos', 'ins-na2-con-stock'), {
      name: PROD_NA2, name_lowercase: PROD_NA2.toLowerCase(), codigoSAR: '#N/A',
      location: 'Farmacia RepNA QA', quantity: 12, sobregiro: 0,
      batches: [{ batch: 'L-NA1', quantity: 12, expirationDate: '2028-04-01' }]
    });
    db.sembrando = false;

    const lista = await BR.cargarBodegas(true, { f: F, db });
    const planL = BR.planificarRecepcionesEnLote(lista).filter(p => p.destinoId === 'bod-desp-na2');
    await BR.crearRecepcionesEnLote(planL, { rol: 'admin', usuario: EMAIL, f: F, db });
    const recNa2 = BR.recepcionDe('Farmacia RepNA QA');

    await ISOC.confirmar({
      opId: 'qa-isoc-na2', folio: `ING-${anio}-92006`, motivo: 'cenabast',
      origen: 'PROV NA2', documento: 'GD-NA2',
      destino: { nombre: recNa2.name, id: recNa2.id },
      lineas: [{ nombre: PROD_NA2, tipoInsumo: 'medico', category: 'General', lote: 'L-NA2', vence: '2028-11-01', cantidad: 15 }]
    }, { buscarFicha: null });

    const planC = await BR.planificarConsolidacion(recNa2, { f: F, db });
    await BR.ejecutarConsolidacion(recNa2, { rol: 'superadmin', usuario: EMAIL, consolidacionId: 'qa-cons-na2', plan: planC, f: F, db });

    const ceroPost = await ver('Insumos', 'ins-na2-cero');
    const stockPost = await ver('Insumos', 'ins-na2-con-stock');
    if (num(stockPost.quantity) !== 27 || num(ceroPost.quantity) !== 0) {
      regHallazgo(
        'B4c',
        'BAJA',
        'bodega-recepcion.js:386-389',
        `Con 2 fichas repetidas #N/A del mismo nombre en la principal (ins-na2-cero con q=0 e ins-na2-con-stock con q=12), resolverRefDestino usa .find() sin desempatar por mayor stock y acreditó las 15 u. en la ficha en 0 (esperado: conStock=27, cero=0; obtenido: conStock=${stockPost.quantity}, cero=${ceroPost.quantity}).`
      );
      throw new Error(`Acreditó en ficha duplicada #N/A en 0: conStock=${stockPost.quantity}, cero=${ceroPost.quantity}`);
    }
    return `Consolidó en ins-na2-con-stock (27 u.)`;
  });

  /* B5: Rol operador NO puede crear en lote, consolidar, archivar ni rectificar sobregiro */
  await correrCaso('B5', 'Caso borde: rol operador bloqueado para crearRecepcionesEnLote, consolidar, archivar y rectificar', async () => {
    const recCam = BR.recepcionDe('Bodega CAM');
    await assert.rejects(
      () => BR.crearRecepcionesEnLote([{ destino: 'Bodega Prueba Op', id: 'rec-prueba-op' }], { rol: 'operador', usuario: 'op@sar.cl', f: F, db }),
      (e) => e && e.code === 'sar/sin-permiso'
    );
    await assert.rejects(
      () => BR.ejecutarConsolidacion(recCam, { rol: 'operador', usuario: 'op@sar.cl', consolidacionId: 'qa-op-1', f: F, db }),
      (e) => e && e.code === 'sar/sin-permiso'
    );
    await assert.rejects(
      () => BR.archivarBodegaRecepcion(recCam, { rol: 'operador', usuario: 'op@sar.cl', f: F, db }),
      (e) => e && e.code === 'sar/sin-permiso'
    );
    await assert.rejects(
      () => SC.rectificarSobregiro(ID_CEN, { rol: 'operador', stockFisicoReal: 0, motivo: 'Intento operador no autorizado', confirmadoConteo: true }),
      (e) => e && e.code === 'sar/permiso-denegado'
    );
    return `4/4 acciones administrativas rechazadas para rol operador`;
  });

  /* Resumen final */
  const nOk = casos.filter(c => c.ok).length;
  const nFail = casos.filter(c => !c.ok).length;
  console.log('\n================ RESUMEN RECEPCION-E2E ================');
  casos.forEach(c => console.log(`${c.ok ? 'OK   ' : 'FALLA'} | ${c.id.padEnd(3)} | ${c.nombre}`));
  if (hallazgos.length) {
    console.log('\n================ HALLAZGOS DETECTADOS =================');
    hallazgos.forEach((h, i) => console.log(`${i + 1}. [${h.gravedad}] (${h.caso}) ${h.archivo}\n   ${h.detalle}`));
  }
  console.log(`\nTotal: ${nOk} OK, ${nFail} FALLA (${hallazgos.length} hallazgo(s))`);
  process.exit(nFail ? 1 : 0);
})();
