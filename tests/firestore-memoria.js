/* Firestore en memoria para las pruebas (transacciones optimistas con reintento). Lo usan tests/bultos-sacar.js y tests/etiquetas-mejoras.js. */
function crearFirestore() {
  const datos = new Map(), ver = new Map(); let escrituras = [];
  const clon = (x) => JSON.parse(JSON.stringify(x));
  const ruta = (r) => r.coll + '/' + r.id;
  const pausa = () => new Promise(r => setTimeout(r, 0));   /* deja que otra transacción se intercale */
  const snap = (r) => { const d = datos.get(ruta(r)); return { id: r.id, exists: () => d !== undefined, data: () => (d === undefined ? undefined : clon(d)) }; };
  const escribir = (r, data, opc) => { const k = ruta(r), prev = datos.get(k); datos.set(k, opc && opc.merge && prev ? { ...prev, ...clon(data) } : clon(data)); ver.set(k, (ver.get(k) || 0) + 1); escrituras.push(k); };
  const F = {
    collection: (_db, nombre) => ({ coll: nombre }),
    doc: (a, b, c) => (c !== undefined ? { coll: b, id: c } : { coll: a.coll, id: b }),
    getDoc: async (r) => { await pausa(); return snap(r); },
    setDoc: async (r, data, opc) => { await pausa(); escribir(r, data, opc); },
    where: (campo, op, v) => ({ campo, op, v }), limit: (n) => ({ limite: n }), orderBy: () => ({}), startAfter: (d) => ({ sa: d }),
    query: (c, ...cond) => ({ coll: c.coll, cond }),
    getDocs: async (q) => {
      await pausa(); const l = [];
      datos.forEach((d, k) => { const [coll, id] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)]; if (coll !== q.coll) return;
        if ((q.cond || []).every(c => !c.campo || (c.op === '==' ? d[c.campo] === c.v : c.op === 'in' ? c.v.includes(d[c.campo]) : true))) l.push({ id, ref: { coll, id }, data: () => clon(d) }); });
      l.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const saC = (q.cond || []).find(c => c && c.sa !== undefined);
      const cursorId = saC && saC.sa ? (typeof saC.sa === 'string' ? saC.sa : saC.sa.id) : null;
      const desde = cursorId != null ? l.filter(x => x.id > cursorId) : l;
      const limC = (q.cond || []).find(c => c && c.limite > 0);
      const out = limC ? desde.slice(0, limC.limite) : desde;
      return { forEach: (fn) => out.forEach(fn), size: out.length, docs: out };
    },
    serverTimestamp: () => new Date().toISOString(),
    writeBatch: () => {
      const ops = [];
      const b = {
        set: (r, d, o) => { ops.push(['set', r, d, o]); return b; },
        update: (r, d) => { ops.push(['update', r, d]); return b; },
        delete: (r) => { ops.push(['delete', r]); return b; },
        commit: async () => {
          await pausa();
          ops.forEach(([m, r, d, o]) => {
            if (m === 'delete') datos.delete(ruta(r));
            else escribir(r, d, m === 'update' ? { merge: true } : o);
          });
        }
      };
      return b;
    },
    runTransaction: async (_db, fn) => {
      for (let intento = 0; intento < 10; intento++) {
        const leidas = new Map(), pend = [];
        const tx = { get: async (r) => { await pausa(); leidas.set(ruta(r), ver.get(ruta(r)) || 0); return snap(r); }, set: (r, d, o) => { pend.push([r, d, o]); return tx; }, update: (r, d) => { pend.push([r, d, { merge: true }]); return tx; } };
        const r = await fn(tx);
        await pausa();
        if ([...leidas].every(([k, v]) => (ver.get(k) || 0) === v)) { pend.forEach(([rf, d, o]) => escribir(rf, d, o)); return r; }   /* commit */
      }
      throw new Error('transacción: demasiados reintentos');
    }
  };
  return { F, datos, poner: (coll, id, d) => { datos.set(coll + '/' + id, clon(d)); ver.set(coll + '/' + id, 1); }, leer: (coll, id) => { const d = datos.get(coll + '/' + id); return d === undefined ? null : clon(d); }, escrituras: () => escrituras, limpiarEscrituras: () => { escrituras = []; } };
}

module.exports = { crearFirestore };
