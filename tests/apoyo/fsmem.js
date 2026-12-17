/* Copiado del simulador de B.A. (scratchpad/ba). */
// Firestore en memoria con concurrencia optimista (lecturas versionadas, reintento al confirmar)
const INC = Symbol('inc'), TS = Symbol('ts');
function crear() {
  const store = new Map(); let auto = 0, ver = 0;
  const tick = () => new Promise(r => setImmediate(r));
  const clone = (x) => x == null ? x : JSON.parse(JSON.stringify(x));
  const db = { __store: store };
  function collection(_db, ...p) { return { kind: 'col', path: p.join('/') }; }
  function doc(a, ...p) {
    if (a && a.kind === 'col') { const id = p.length ? p[0] : 'auto' + (++auto); return { kind: 'doc', path: a.path + '/' + id, id }; }
    if (p.length === 1 && a && a.kind === 'col') return doc(a, p[0]);
    const path = p.join('/'); return { kind: 'doc', path, id: p[p.length - 1] };
  }
  const where = (f, op, v) => ({ w: [f, op, v] }), limit = (n) => ({ l: n }), orderBy = () => ({}), startAfter = (d) => ({ sa: d });
  function query(col, ...c) { return { kind: 'q', path: col.path, c }; }
  const snap = (ref, e) => ({ id: ref.id, ref, exists: () => !!e, data: () => e ? clone(e.data) : undefined });
  function aplicar(prev, data, merge) {
    const out = merge && prev ? clone(prev) : {};
    for (const [k, v] of Object.entries(data)) {
      const parts = k.split('.'); let o = out; for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] && typeof o[parts[i]] === 'object' ? o[parts[i]] : {}; o = o[parts[i]]; }
      const last = parts[parts.length - 1];
      if (v && v[INC] !== undefined) { const cur = o[last]; o[last] = typeof cur === 'number' ? cur + v[INC] : v[INC]; }  // regla de Firestore: no numérico → toma el operando
      else if (v && v[TS]) o[last] = new Date().toISOString();
      else o[last] = clone(v);
    }
    return out;
  }
  let lote = null;
  function escribir(path, data, mode) {
    if (db.auditar) { const antes = store.get(path); (lote || (db.__suelto = db.__suelto || [])).push({ path, mode, antes: antes ? clone(antes.data) : null, data }); }
    const e = store.get(path);
    if (mode === 'update' && !e) throw new Error('NOT_FOUND ' + path);
    if (mode === 'delete') { store.delete(path); return; }
    store.set(path, { data: aplicar(e && e.data, data, mode !== 'set'), v: ++ver });
  }
  async function getDoc(ref) { await tick(); return snap(ref, store.get(ref.path)); }
  async function getDocs(q) {
    await tick(); const path = q.path, conds = (q.c || []).filter(x => x.w).map(x => x.w), lim = ((q.c || []).find(x => x.l) || {}).l || 1e9;
    const sa = ((q.c || []).find(x => x.sa) || {}).sa;
    const docs = [];
    for (const [p, e] of store) { if (!p.startsWith(path + '/') || p.slice(path.length + 1).includes('/')) continue;
      if (conds.every(([f, op, v]) => op === '==' ? e.data[f] === v : op === 'in' ? v.includes(e.data[f]) : true)) docs.push(snap({ kind: 'doc', path: p, id: p.split('/').pop() }, e)); }
    docs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const cursorId = sa ? (typeof sa === 'string' ? sa : sa.id) : null;
    const desde = cursorId != null ? docs.filter(d => d.id > cursorId) : docs;
    const d = desde.slice(0, lim); return { docs: d, empty: !d.length, size: d.length, forEach: (fn) => d.forEach(fn) };
  }
  async function setDoc(ref, data, opt) { await tick(); lote = []; escribir(ref.path, data, opt && opt.merge ? 'merge' : 'set'); const l = lote; lote = null; if (db.auditar) db.auditar(l, 'suelta'); }
  async function updateDoc(ref, data) { await tick(); lote = []; escribir(ref.path, data, 'update'); const l = lote; lote = null; if (db.auditar) db.auditar(l, 'suelta'); }
  async function addDoc(col, data) { await tick(); const r = doc(col); lote = []; escribir(r.path, data, 'set'); const l = lote; lote = null; if (db.auditar) db.auditar(l, 'suelta'); return r; }
  async function deleteDoc(ref) { await tick(); lote = []; escribir(ref.path, null, 'delete'); const l = lote; lote = null; if (db.auditar) db.auditar(l, 'suelta'); }
  async function runTransaction(_db, fn, opts) {
    for (let intento = 0; intento < 5; intento++) {
      const leidos = new Map(), ops = [];
      const tx = {
        get: async (ref) => { if (ops.length) throw new Error('lectura después de escritura'); await tick(); const e = store.get(ref.path); leidos.set(ref.path, e ? e.v : 0); return snap(ref, e); },
        set: (ref, d, o) => { ops.push([ref.path, d, o && o.merge ? 'merge' : 'set']); return tx; },
        update: (ref, d) => { ops.push([ref.path, d, 'update']); return tx; },
        delete: (ref) => { ops.push([ref.path, null, 'delete']); return tx; },
      };
      const r = await fn(tx);
      await tick();
      const choca = [...leidos].some(([p, v]) => (store.get(p) ? store.get(p).v : 0) !== v);
      if (choca) { db.reintentos = (db.reintentos || 0) + 1; continue; }
      lote = []; ops.forEach(([p, d, m]) => escribir(p, d, m)); const l = lote; lote = null; if (db.auditar) db.auditar(l, 'tx');
      if (db.cortarRespuesta) { db.cortarRespuesta = false; const e = new Error('unavailable: se cortó la conexión'); e.code = 'unavailable'; throw e; }
      return r;
    }
    throw new Error('aborted: demasiados reintentos');
  }
  function writeBatch() { const ops = []; return { set: (r, d) => ops.push([r.path, d, 'set']), update: (r, d) => ops.push([r.path, d, 'update']), delete: (r) => ops.push([r.path, null, 'delete']), commit: async () => { await tick(); ops.forEach(([p, d, m]) => escribir(p, d, m)); } }; }
  const api = { db, collection, doc, where, limit, orderBy, startAfter, query, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, runTransaction, writeBatch,
    serverTimestamp: () => ({ [TS]: true }), increment: (n) => ({ [INC]: n }) };
  api.todos = (col) => [...store].filter(([p]) => p.startsWith(col + '/') && !p.slice(col.length + 1).includes('/')).map(([p, e]) => ({ id: p.split('/').pop(), ...e.data }));
  return api;
}
module.exports = { crear };
