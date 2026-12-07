/* Firebase simulado EN EL NAVEGADOR para tools/verificar.js (no se publica: tools/** está en hosting.ignore).
   Motor: tests/apoyo/fsmem.js (Firestore en memoria con transacciones optimistas), que verificar.js inyecta antes como window.__FSMEM.
   Encima agrega lo que la app usa y fsmem no trae: referencias con parent, consultas completas (==, !=, <, <=, >, >=, in, not-in,
   array-contains, orderBy, cursores, limit/limitToLast), onSnapshot en vivo con docChanges, Timestamp, deleteField, arrayUnion/Remove,
   auth con un usuario de sesión y Storage en memoria. Datos iniciales: window.__FBF_CONFIG.datos = { "Coleccion[/id/Sub]": { id: {...} } }.
   Los datos se guardan en sessionStorage para que sobrevivan a una recarga o a un cambio de página (index.html → solicitar.html). */
(function () {
  'use strict';
  if (window.__FBF) return;
  const CFG = window.__FBF_CONFIG || {}, CLAVE = '__fbf_datos_' + (CFG.corrida || 'x');
  const nucleo = window.__FSMEM.crear(), store = nucleo.db.__store;
  const escrituras = [];   // registro para el resumen de verificar.js

  // ---------------- Timestamp y valores especiales ----------------
  class Timestamp {
    constructor(seconds, nanoseconds) { this.seconds = seconds; this.nanoseconds = nanoseconds || 0; }
    static now() { return Timestamp.fromMillis(Date.now()); }
    static fromDate(d) { return Timestamp.fromMillis(d.getTime()); }
    static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6); }
    toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
    toDate() { return new Date(this.toMillis()); }
    isEqual(o) { return o instanceof Timestamp && o.toMillis() === this.toMillis(); }
    valueOf() { return String(this.toMillis()).padStart(16, '0'); }
    toString() { return 'Timestamp(' + this.toDate().toISOString() + ')'; }
    toJSON() { return { __ts: this.toDate().toISOString() }; }
  }
  const SENT = '__fbf_sentinela';
  const serverTimestamp = () => ({ [SENT]: 'ts' });
  const deleteField = () => ({ [SENT]: 'del' });
  const arrayUnion = (...v) => ({ [SENT]: 'au', v });
  const arrayRemove = (...v) => ({ [SENT]: 'ar', v });
  const increment = (n) => nucleo.increment(n);
  const esObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const leerCampo = (o, campo) => String(campo).split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);

  /** Lo que la app escribe → lo que guarda el motor (JSON puro). */
  function preparar(v, actual) {
    if (v instanceof Date) return { __ts: v.toISOString() };
    if (v instanceof Timestamp) return { __ts: v.toDate().toISOString() };
    if (v && v[SENT] === 'ts') return { __ts: new Date().toISOString() };
    if (v && v[SENT] === 'del') return { __del: 1 };
    if (v && v[SENT] === 'au') { const base = Array.isArray(actual) ? actual.slice() : []; v.v.forEach(x => { if (!base.some(y => JSON.stringify(y) === JSON.stringify(x))) base.push(preparar(x)); }); return base; }
    if (v && v[SENT] === 'ar') { const fuera = v.v.map(x => JSON.stringify(preparar(x))); return (Array.isArray(actual) ? actual : []).filter(y => !fuera.includes(JSON.stringify(y))); }
    if (Array.isArray(v)) return v.map(x => preparar(x));
    if (esObj(v) && Object.getOwnPropertySymbols(v).length) return v;   // increment() de fsmem
    if (esObj(v)) { const o = {}; for (const [k, x] of Object.entries(v)) { if (x === undefined) continue; o[k] = preparar(x, esObj(actual) ? actual[k] : undefined); } return o; }
    return v;
  }
  function prepararDoc(ruta, data) {
    const e = store.get(ruta), actual = e ? e.data : {}, o = {};
    for (const [k, x] of Object.entries(data || {})) { if (x === undefined) continue; o[k] = preparar(x, leerCampo(actual, k)); }
    return o;
  }
  /** Lo que guarda el motor → lo que lee la app (Timestamp, sin campos borrados). */
  function revivir(v) {
    if (v instanceof Timestamp) return v;
    if (Array.isArray(v)) return v.map(revivir);
    if (esObj(v)) {
      if (typeof v.__ts === 'string' && Object.keys(v).length === 1) return Timestamp.fromDate(new Date(v.__ts));
      const o = {}; for (const [k, x] of Object.entries(v)) { if (esObj(x) && x.__del === 1) continue; o[k] = revivir(x); } return o;
    }
    return v;
  }

  // ---------------- referencias ----------------
  const db = { type: 'firestore', app: null, toJSON: () => ({}) };
  const autoId = () => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; let s = ''; for (let i = 0; i < 20; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
  function refCol(ruta) {
    const p = ruta.split('/');
    return { type: 'collection', path: ruta, id: p[p.length - 1], firestore: db, get parent() { return p.length > 1 ? refDoc(p.slice(0, -1).join('/')) : null; }, withConverter() { return this; } };
  }
  function refDoc(ruta) {
    const p = ruta.split('/');
    return { type: 'document', path: ruta, id: p[p.length - 1], firestore: db, get parent() { return refCol(p.slice(0, -1).join('/')); }, withConverter() { return this; } };
  }
  const segs = (a) => a.map(String).join('/').split('/').filter(Boolean);
  function collection(base, ...p) { const pre = base && base.path ? base.path + '/' : ''; return refCol(pre + segs(p).join('/')); }
  function doc(base, ...p) {
    if (base && base.type === 'collection' && !p.length) return refDoc(base.path + '/' + autoId());
    const pre = base && base.path ? base.path + '/' : ''; return refDoc(pre + segs(p).join('/'));
  }

  // ---------------- consultas ----------------
  const where = (field, op, value) => ({ k: 'where', field: String(field && field.__docId ? '__name__' : field), op, value });
  const orderBy = (field, dir) => ({ k: 'orderBy', field: String(field && field.__docId ? '__name__' : field), dir: dir === 'desc' ? -1 : 1 });
  const limit = (n) => ({ k: 'limit', n }), limitToLast = (n) => ({ k: 'limitToLast', n });
  const cursor = (k) => (...v) => ({ k, v });
  const startAt = cursor('startAt'), startAfter = cursor('startAfter'), endAt = cursor('endAt'), endBefore = cursor('endBefore');
  const documentId = () => ({ __docId: true });
  function query(base, ...c) { return { type: 'query', path: base.path, c: (base.c || []).concat(c.filter(Boolean)), firestore: db }; }

  const RANGO = (v) => v == null ? 0 : typeof v === 'boolean' ? 1 : typeof v === 'number' ? 2 : v instanceof Timestamp ? 3 : typeof v === 'string' ? 4 : Array.isArray(v) ? 6 : 7;
  const norm = (v) => v instanceof Date ? Timestamp.fromDate(v) : v;
  function comparar(a, b) {
    a = norm(a); b = norm(b); const ra = RANGO(a), rb = RANGO(b); if (ra !== rb) return ra - rb;
    if (ra === 3) return a.toMillis() - b.toMillis();
    if (ra === 2) return a - b; if (ra === 1) return (a ? 1 : 0) - (b ? 1 : 0); if (ra === 4) return a < b ? -1 : a > b ? 1 : 0;
    const ja = JSON.stringify(a), jb = JSON.stringify(b); return ja < jb ? -1 : ja > jb ? 1 : 0;
  }
  const igual = (a, b) => comparar(a, b) === 0 && RANGO(norm(a)) === RANGO(norm(b));
  function cumple(d, w) {
    const v = w.field === '__name__' ? d.id : leerCampo(d.data, w.field), x = w.value && w.value.path && w.field === '__name__' ? w.value.id : w.value;
    switch (w.op) {
      case '==': return v !== undefined && igual(v, x);
      case '!=': return v !== undefined && v !== null && !igual(v, x);
      case '<': return v !== undefined && RANGO(norm(v)) === RANGO(norm(x)) && comparar(v, x) < 0;
      case '<=': return v !== undefined && RANGO(norm(v)) === RANGO(norm(x)) && comparar(v, x) <= 0;
      case '>': return v !== undefined && RANGO(norm(v)) === RANGO(norm(x)) && comparar(v, x) > 0;
      case '>=': return v !== undefined && RANGO(norm(v)) === RANGO(norm(x)) && comparar(v, x) >= 0;
      case 'in': return v !== undefined && (x || []).some(y => igual(v, y));
      case 'not-in': return v !== undefined && v !== null && !(x || []).some(y => igual(v, y));
      case 'array-contains': return Array.isArray(v) && v.some(y => igual(y, x));
      case 'array-contains-any': return Array.isArray(v) && v.some(y => (x || []).some(z => igual(y, z)));
      default: console.warn('[firebase-falso] operador no simulado: ' + w.op); return true;
    }
  }
  function hijos(ruta) {
    const out = [];
    for (const [p, e] of store) { if (!p.startsWith(ruta + '/') || p.slice(ruta.length + 1).includes('/')) continue; out.push({ id: p.split('/').pop(), path: p, raw: e.data, data: revivir(e.data), v: e.v }); }
    return out;
  }
  function ejecutar(q) {
    const c = q.c || []; let l = hijos(q.path);
    c.filter(x => x.k === 'where').forEach(w => { l = l.filter(d => cumple(d, w)); });
    const ords = c.filter(x => x.k === 'orderBy');
    ords.forEach(o => { if (o.field !== '__name__') l = l.filter(d => leerCampo(d.data, o.field) !== undefined); });   // como Firestore: sin el campo no aparece
    const val = (d, f) => f === '__name__' ? d.id : leerCampo(d.data, f);
    const cmp = (a, b) => { for (const o of ords) { const r = comparar(val(a, o.field), val(b, o.field)); if (r) return r * o.dir; } return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; };
    l.sort(cmp);
    const pos = (cur) => { const v = cur.v.length === 1 && cur.v[0] && cur.v[0].ref && cur.v[0].data ? ords.map(o => o.field === '__name__' ? cur.v[0].id : leerCampo(cur.v[0].data(), o.field)) : cur.v; return (d) => { for (let i = 0; i < v.length && i < ords.length; i++) { const r = comparar(val(d, ords[i].field), v[i]) * ords[i].dir; if (r) return r; } return 0; }; };
    c.filter(x => /^(start|end)/.test(x.k)).forEach(cur => { const f = pos(cur); l = l.filter(d => { const r = f(d); return cur.k === 'startAt' ? r >= 0 : cur.k === 'startAfter' ? r > 0 : cur.k === 'endAt' ? r <= 0 : r < 0; }); });
    const lim = c.filter(x => x.k === 'limit').pop(), ult = c.filter(x => x.k === 'limitToLast').pop();
    if (lim) l = l.slice(0, lim.n); if (ult) l = l.slice(-ult.n);
    return l;
  }

  // ---------------- instantáneas ----------------
  const META = Object.freeze({ fromCache: false, hasPendingWrites: false, isEqual: () => true });
  function snapDoc(ruta, data, existe) {
    const ref = refDoc(ruta);
    return { id: ref.id, ref, metadata: META, exists: () => !!existe, data: () => (existe ? revivir(JSON.parse(JSON.stringify(data))) : undefined), get: (f) => (existe ? revivir(leerCampo(data, f)) : undefined) };
  }
  const snapDe = (ruta) => { const e = store.get(ruta); return snapDoc(ruta, e && e.data, !!e); };
  function snapQuery(q, lista, previa) {
    const docs = lista.map(d => snapDoc(d.path, d.raw, true));
    const cambios = () => {
      const antes = previa || new Map(), out = []; let i = 0;
      docs.forEach((d, k) => { const p = antes.get(d.id); if (!p) out.push({ type: 'added', doc: d, oldIndex: -1, newIndex: k }); else if (p.v !== lista[k].v) out.push({ type: 'modified', doc: d, oldIndex: p.i, newIndex: k }); i++; });
      antes.forEach((p, id) => { if (!lista.some(d => d.id === id)) out.push({ type: 'removed', doc: snapDoc(p.path, p.raw, true), oldIndex: p.i, newIndex: -1 }); });
      return out;
    };
    return { docs, size: docs.length, empty: !docs.length, metadata: META, query: q, forEach: (fn, th) => docs.forEach(fn, th), docChanges: cambios };
  }

  // ---------------- lectura y escucha ----------------
  const tick = () => new Promise(r => setTimeout(r, 0));
  async function getDoc(ref) { await tick(); return snapDe(ref.path); }
  async function getDocs(q) { await tick(); return snapQuery(q, ejecutar(q.type === 'query' ? q : { path: q.path, c: [] })); }
  const oyentes = new Set();
  function onSnapshot(obj, ...a) {
    if (a[0] && !a[0].next && typeof a[0] === 'object' && !(typeof a[0] === 'function')) a.shift();   // { includeMetadataChanges }
    const ob = a[0] && typeof a[0] === 'object' ? a[0] : { next: a[0], error: a[1] };
    const o = { obj, ob, firma: null, previa: null, vivo: true };
    const disparar = () => {
      if (!o.vivo) return;
      try {
        if (obj.type === 'document') { const e = store.get(obj.path), firma = e ? e.v : -1; if (firma === o.firma) return; o.firma = firma; ob.next && ob.next(snapDe(obj.path)); return; }
        const l = ejecutar(obj.type === 'query' ? obj : { path: obj.path, c: [] }), firma = l.map(d => d.id + ':' + d.v).join(',');
        if (firma === o.firma) return; o.firma = firma; const s = snapQuery(obj, l, o.previa); o.previa = new Map(l.map((d, i) => [d.id, { v: d.v, i, path: d.path, raw: d.raw }])); ob.next && ob.next(s);
      } catch (e) { console.error('[firebase-falso] onSnapshot', e); if (ob.error) ob.error(e); }
    };
    o.disparar = disparar; oyentes.add(o); setTimeout(disparar, 0);
    return () => { o.vivo = false; oyentes.delete(o); };
  }
  let avisoPend = false;
  function avisar() {
    if (avisoPend) return; avisoPend = true;
    setTimeout(() => { avisoPend = false; oyentes.forEach(o => o.disparar()); guardarSesion(); }, 0);
  }

  // ---------------- escritura ----------------
  const anota = (op, ruta) => { escrituras.push({ op, path: ruta, en: new Date().toISOString() }); };
  const errCodigo = (e) => { if (e && /NOT_FOUND/.test(e.message) && !e.code) e.code = 'not-found'; return e; };
  async function setDoc(ref, data, opc) { const r = await nucleo.setDoc({ path: ref.path }, prepararDoc(opc && opc.merge ? ref.path : '', data), opc); anota('set', ref.path); avisar(); return r; }
  async function updateDoc(ref, a, ...resto) {
    let data = a; if (typeof a === 'string' || (a && a.__docId)) { data = {}; const l = [a, ...resto]; for (let i = 0; i < l.length; i += 2) data[String(l[i])] = l[i + 1]; }
    try { await nucleo.updateDoc({ path: ref.path }, prepararDoc(ref.path, data)); } catch (e) { throw errCodigo(e); }
    anota('update', ref.path); avisar();
  }
  async function addDoc(col, data) { const ref = doc(col); await nucleo.setDoc({ path: ref.path }, prepararDoc('', data)); anota('add', ref.path); avisar(); return ref; }
  async function deleteDoc(ref) { await nucleo.deleteDoc({ path: ref.path }); anota('delete', ref.path); avisar(); }
  function envolverTx(tx, rutas) {
    const w = {
      get: async (ref) => { const s = await tx.get({ path: ref.path }); return snapDoc(ref.path, s.exists() ? JSON.parse(JSON.stringify(s.data())) : undefined, s.exists()); },
      set: (ref, d, o) => { rutas.push(['set', ref.path]); tx.set({ path: ref.path }, prepararDoc(o && o.merge ? ref.path : '', d), o); return w; },
      update: (ref, d) => { rutas.push(['update', ref.path]); tx.update({ path: ref.path }, prepararDoc(ref.path, d)); return w; },
      delete: (ref) => { rutas.push(['delete', ref.path]); tx.delete({ path: ref.path }); return w; },
    };
    return w;
  }
  async function runTransaction(_db, fn) {
    let rutas = [];
    try { const r = await nucleo.runTransaction(null, async (tx) => { rutas = []; return fn(envolverTx(tx, rutas)); }); rutas.forEach(([op, p]) => anota('tx-' + op, p)); avisar(); return r; }
    catch (e) { throw errCodigo(e); }
  }
  function writeBatch() {
    const ops = []; const b = {
      set: (r, d, o) => { ops.push(['set', r, d, o]); return b; }, update: (r, d) => { ops.push(['update', r, d]); return b; }, delete: (r) => { ops.push(['delete', r]); return b; },
      commit: async () => { try { await nucleo.runTransaction(null, async (tx) => { ops.forEach(([op, r, d, o]) => { if (op === 'set') tx.set({ path: r.path }, prepararDoc(o && o.merge ? r.path : '', d), o); else if (op === 'update') tx.update({ path: r.path }, prepararDoc(r.path, d)); else tx.delete({ path: r.path }); }); }); } catch (e) { throw errCodigo(e); } ops.forEach(([op, r]) => anota('batch-' + op, r.path)); avisar(); }
    };
    return b;
  }

  // ---------------- datos iniciales y sesión ----------------
  function sembrar(datos) {
    Object.entries(datos || {}).forEach(([col, docs]) => Object.entries(docs || {}).forEach(([id, d]) => { store.set(col + '/' + id, { data: preparar(d), v: 1 }); }));
  }
  function guardarSesion() { try { sessionStorage.setItem(CLAVE, JSON.stringify([...store])); } catch (e) { /* sin almacenamiento: los datos vuelven a la semilla al recargar */ } }
  (function cargar() { let previo = null; try { previo = JSON.parse(sessionStorage.getItem(CLAVE) || 'null'); } catch (e) { previo = null; } if (previo) previo.forEach(([p, e]) => store.set(p, e)); else { sembrar(CFG.datos); guardarSesion(); } })();

  // ---------------- app, auth y storage ----------------
  const apps = {};
  function initializeApp(options, nombre) { const n = typeof nombre === 'string' ? nombre : (nombre && nombre.name) || '[DEFAULT]'; return apps[n] || (apps[n] = { name: n, options: options || {}, automaticDataCollectionEnabled: false }); }
  const getApps = () => Object.values(apps), getApp = (n) => apps[n || '[DEFAULT]'] || initializeApp({}, n);
  const auths = {};
  const salio = () => { try { return sessionStorage.getItem('__fbf_salio') === '1'; } catch (e) { return false; } };
  function crearUsuario(u) {
    if (!u) return null;
    return { uid: u.uid || 'uid-' + String(u.email || 'anon').replace(/\W/g, ''), email: u.email || null, displayName: u.nombre || null, isAnonymous: !!u.anonimo, emailVerified: true, providerData: [], metadata: {},
      getIdToken: async () => 'token-simulado', getIdTokenResult: async () => ({ token: 'token-simulado', claims: { rol: u.rol || '' } }), reload: async () => {}, toJSON() { return { uid: this.uid, email: this.email }; } };
  }
  function getAuth(app) {
    const n = (app && app.name) || '[DEFAULT]';
    if (!auths[n]) auths[n] = { app: app || getApp(), name: n, languageCode: 'es', currentUser: n === '[DEFAULT]' && !salio() ? crearUsuario(CFG.usuario) : null, _obs: new Set(), onAuthStateChanged(cb) { return onAuthStateChanged(this, cb); }, signOut() { return signOut(this); } };
    return auths[n];
  }
  function cambiarUsuario(auth, u) { auth.currentUser = u; auth._obs.forEach(cb => { try { cb(u); } catch (e) { console.error(e); } }); }
  function onAuthStateChanged(auth, cb, err) { const f = typeof cb === 'function' ? cb : (cb && cb.next ? cb.next.bind(cb) : () => {}); auth._obs.add(f); setTimeout(() => { if (auth._obs.has(f)) f(auth.currentUser); }, 0); return () => auth._obs.delete(f); }
  async function signInWithEmailAndPassword(auth, email) { const u = crearUsuario({ email, rol: '' }); try { sessionStorage.removeItem('__fbf_salio'); } catch (e) { /* noop */ } cambiarUsuario(auth, u); return { user: u }; }
  async function signInAnonymously(auth) { const u = crearUsuario({ anonimo: true, uid: 'anonimo' }); cambiarUsuario(auth, u); return { user: u }; }
  async function signOut(auth) { if (auth.name === '[DEFAULT]') { try { sessionStorage.setItem('__fbf_salio', '1'); } catch (e) { /* noop */ } } cambiarUsuario(auth, null); }
  async function createUserWithEmailAndPassword(auth, email) { const u = crearUsuario({ email }); return { user: u }; }
  const nada = async () => {};
  const archivos = new Map(), PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
  const sRef = (st, ruta) => ({ fullPath: String(ruta || ''), name: String(ruta || '').split('/').pop(), bucket: 'simulado', storage: st });
  const storage = {
    getStorage: () => ({ type: 'storage' }), ref: (a, b) => (a && a.fullPath !== undefined ? sRef(a.storage, a.fullPath + '/' + (b || '')) : sRef(a, b)),
    uploadBytes: async (r, blob) => { archivos.set(r.fullPath, blob); anota('storage-upload', r.fullPath); return { ref: r, metadata: { fullPath: r.fullPath, size: blob && blob.size } }; },
    uploadBytesResumable: (r, blob) => { archivos.set(r.fullPath, blob); const t = { snapshot: { ref: r, bytesTransferred: 1, totalBytes: 1 }, on: (_e, _p, _err, ok) => { setTimeout(() => ok && ok(), 0); }, then: (f) => Promise.resolve(t.snapshot).then(f) }; return t; },
    uploadString: async (r) => { archivos.set(r.fullPath, new Blob(['x'])); return { ref: r, metadata: {} }; },
    getDownloadURL: async (r) => (archivos.has(r.fullPath) ? URL.createObjectURL(archivos.get(r.fullPath)) : PIXEL),
    deleteObject: async (r) => { archivos.delete(r.fullPath); }, listAll: async () => ({ items: [], prefixes: [] }), getMetadata: async (r) => ({ fullPath: r.fullPath }),
  };

  window.__FBF = {
    app: { initializeApp, getApps, getApp, deleteApp: nada, registerVersion: () => {}, SDK_VERSION: 'simulado' },
    auth: { getAuth, onAuthStateChanged, onIdTokenChanged: onAuthStateChanged, signInWithEmailAndPassword, signInAnonymously, signOut, createUserWithEmailAndPassword, sendPasswordResetEmail: nada, updatePassword: nada, updateProfile: nada, setPersistence: nada,
      browserLocalPersistence: {}, browserSessionPersistence: {}, inMemoryPersistence: {}, sendEmailVerification: nada, reauthenticateWithCredential: nada, EmailAuthProvider: { credential: () => ({}) }, connectAuthEmulator: () => {} },
    firestore: { getFirestore: () => db, initializeFirestore: () => db, persistentLocalCache: () => ({}), persistentMultipleTabManager: () => ({}), persistentSingleTabManager: () => ({}), memoryLocalCache: () => ({}),
      enableIndexedDbPersistence: nada, enableMultiTabIndexedDbPersistence: nada, clearIndexedDbPersistence: nada, waitForPendingWrites: nada, enableNetwork: nada, disableNetwork: nada, terminate: nada, connectFirestoreEmulator: () => {},
      doc, collection, query, where, orderBy, limit, limitToLast, startAt, startAfter, endAt, endBefore, documentId,
      getDoc, getDocs, getDocFromCache: getDoc, getDocsFromCache: getDocs, getDocFromServer: getDoc, getDocsFromServer: getDocs, onSnapshot,
      getCountFromServer: async (q) => ({ data: () => ({ count: ejecutar(q.type === 'query' ? q : { path: q.path, c: [] }).length }) }),
      setDoc, updateDoc, addDoc, deleteDoc, runTransaction, writeBatch, serverTimestamp, increment, deleteField, arrayUnion, arrayRemove, Timestamp },
    storage,
    escrituras, store, leer: (ruta) => { const e = store.get(ruta); return e ? revivir(e.data) : null; },
  };
})();
