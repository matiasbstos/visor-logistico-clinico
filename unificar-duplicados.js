/* ==========================================================================
   UNIFICAR PRODUCTOS DUPLICADOS DE UNA BODEGA (v21.153)
   Un producto debe existir una sola vez por bodega. Si quedó repetido (mismo ID de Mercado Público o mismo nombre),
   se junta en uno: suma cantidad y lotes, suma el sobregiro con su detalle por acta, y las actas ya emitidas pasan a
   apuntar al producto que queda. Deja un movimiento UNIFICACION_STOCK en el historial. Siempre pide confirmación.
   Fusión segura (fases B y C, Leslie): la persona elige en una pantalla comparativa cuál ficha queda (el Visor solo sugiere);
   la que queda hereda códigos, nombres y alias que le falten; la unión se hace en fusion-segura.js (una transacción,
   las otras fichas quedan marcadas FUSIONADO con puntero, nada se borra y se puede deshacer).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const num = (v) => Number(v) || 0;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const clave = (d) => { const mp = String(d.codigoMP || '').replace(/\D/g, ''); return mp ? 'mp:' + mp : 'n:' + norm(d.name); };
  const lotesDe = (d) => (Array.isArray(d.batches) && d.batches.length ? d.batches : (num(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : []));

  /** Puro: grupos de duplicados dentro de una lista [{id, data}] (misma bodega).
   *  v21.228: repetido = mismo ID de Mercado Público O mismo nombre (sin tildes ni espacios). Antes solo por ID cuando lo había:
   *  la sabanilla con 3 registros 4623811 y 1 registro 4623804, todos con el mismo nombre, no se juntaba. */
  function detectar(docs) {
    const l = (docs || []).filter(x => x.data && String(x.data.name || '').trim() && x.data.status !== 'CUARENTENA' && !x.data.fusionadoEn)   /* fusión segura: las fichas ya unidas no vuelven a agruparse */
     , padre = l.map((_, i) => i);
    const raiz = (i) => { while (padre[i] !== i) { padre[i] = padre[padre[i]]; i = padre[i]; } return i; }, une = (a, b) => { a = raiz(a); b = raiz(b); if (a !== b) padre[b] = a; };
    const porN = new Map(), porMp = new Map();
    l.forEach((x, i) => { const n = norm(x.data.name), mp = String(x.data.codigoMP || '').replace(/\D/g, '');
      if (porN.has(n)) une(porN.get(n), i); else porN.set(n, i); if (mp) { const l2 = porMp.get(mp) || []; l2.forEach(([j, nj]) => { if (n.startsWith(nj) || nj.startsWith(n)) une(j, i); }); l2.push([i, n]); porMp.set(mp, l2); } });   /* v21.230: mismo ID solo junta si un nombre contiene al otro (p. ej. «X» y «X RM»); tallas o presentaciones distintas con el mismo ID no se unen */
    const g = new Map(); l.forEach((x, i) => { const r = raiz(i); if (!g.has(r)) g.set(r, []); g.get(r).push(x); });
    return [...g.values()].filter(x => x.length > 1);
  }
  /** Puro: cuál se SUGIERE que quede (fase B). Solo sugiere: la persona elige en la pantalla comparativa.
   *  Orden: tiene ID de Mercado Público → no es provisional → más movimientos (stats[id].movs, si se conocen) → más stock → el primero.
   *  → {id, razon} */
  function sugerir(grupo, stats) {
    const st = stats || {}, mp = (x) => String(x.data.codigoMP || '').replace(/\D/g, '') ? 1 : 0, mv = (x) => num((st[x.id] || {}).movs);
    const o = (grupo || []).map((x, i) => ({ x, i })).sort((a, b) => (mp(b.x) - mp(a.x)) || ((a.x.data.provisional ? 1 : 0) - (b.x.data.provisional ? 1 : 0)) || (mv(b.x) - mv(a.x)) || (num(b.x.data.quantity) - num(a.x.data.quantity)) || (a.i - b.i));
    if (!o.length) return { id: null, razon: '' };
    const s = o[0].x, otros = o.slice(1).map(z => z.x), r = [];
    if (mp(s) && otros.some(x => !mp(x))) r.push('tiene el ID de Mercado Público');
    if (!s.data.provisional && otros.some(x => x.data.provisional)) r.push('no es provisional');
    if (stats && otros.every(x => mv(s) > mv(x))) r.push('tiene más movimientos');
    if (otros.every(x => num(s.data.quantity) > num(x.data.quantity))) r.push('tiene más stock');
    return { id: s.id, razon: r.join(', ') || 'es la primera de la lista' };
  }
  /** Campos que la ficha que queda hereda de las otras SOLO si ella no los tiene (fase B: «ver ambos mundos»). */
  const HEREDA = ['codigoMP', 'codigoSAR', 'gtin', 'ean', 'codigoBarras', 'unidadesPorCaja', 'ubicacionEstante', 'criticalLimit'];
  const vacio = (v) => v == null || v === '' || (typeof v === 'number' && !(v > 0));
  /** Puro: junta un grupo en un solo producto. queda = id de la ficha que elige la persona (si no viene, la sugerida).
   *  Suma stock, lotes (lote+vencimiento), sobregiro (por acta) y lo reservado; hereda códigos y datos que falten,
   *  nombresAnteriores += nombres de las otras, aliases unidos. → {id, quitar, patch, hereda: [campos heredados]} */
  function fusionar(grupo, queda) {
    /* B.A.: con stock o un lote negativo no se une (la suma escondería el error): primero se corrige con un ajuste */
    grupo.forEach(x => { if (num(x.data.quantity) < 0 || (Array.isArray(x.data.batches) ? x.data.batches : []).some(b => num(b.quantity) < 0)) throw new Error(`«${x.data.name}» tiene stock negativo (${num(x.data.quantity)}): corrígelo con un ajuste antes de unir.`); });
    const sobre = (queda && grupo.find(x => x.id === queda)) || grupo.find(x => x.id === sugerir(grupo).id) || grupo[0];
    const orden = [sobre].concat(grupo.filter(x => x !== sobre)), lotes = new Map(), det = new Map();
    let sg = 0, rsv = 0; const reservas = {};   /* v21.235: lo reservado por actas por confirmar se suma al registro que queda */
    orden.forEach(x => {
      rsv += num(x.data.reservado); Object.entries(x.data.reservas || {}).forEach(([k, v]) => { reservas[k] = num(reservas[k]) + num(v); });
      lotesDe(x.data).forEach(b => {
        const k = String(b.batch || 'S/L').toUpperCase() + '|' + String(b.expirationDate || '');
        const p = lotes.get(k);
        if (p) {
          p.quantity += num(b.quantity);
          if (b.fechaIngreso && (!p.fechaIngreso || String(b.fechaIngreso) < String(p.fechaIngreso))) p.fechaIngreso = b.fechaIngreso;
          if (!p.oc && b.oc) p.oc = b.oc;
          if (!p.codigoLote && b.codigoLote) p.codigoLote = b.codigoLote;
          if ((!p.provider || /^s\/?i$/i.test(String(p.provider).trim())) && b.provider && !/^s\/?i$/i.test(String(b.provider).trim())) p.provider = b.provider;
        } else {
          lotes.set(k, { ...b, batch: String(b.batch || 'S/L').toUpperCase(), quantity: num(b.quantity) });
        }
      });
      sg += num(x.data.sobregiro);
      (Array.isArray(x.data.sobregiroDetalle) ? x.data.sobregiroDetalle : []).forEach(s => { const k = String(s.acta || ''); det.set(k, (det.get(k) || 0) + num(s.qty)); });
    });
    const batches = [...lotes.values()].filter(b => b.quantity > 0), quantity = batches.reduce((t, b) => t + b.quantity, 0);
    const detalle = [...det.entries()].map(([acta, qty]) => ({ acta, qty })).filter(s => s.qty > 0);
    const provisional = orden.every(x => !!x.data.provisional);
    const extra = {}, hereda = [], otros = orden.slice(1), sd = sobre.data;
    HEREDA.forEach(c => { if (!vacio(sd[c])) return; const o = otros.find(x => !vacio(x.data[c])); if (o) { extra[c] = o.data[c]; hereda.push(c); } });
    const nomS = norm(sd.name), previos = Array.isArray(sd.nombresAnteriores) ? sd.nombresAnteriores : [];
    const nombres = [...new Set(previos.concat(...otros.map(x => [String(x.data.name || '').trim()].concat(Array.isArray(x.data.nombresAnteriores) ? x.data.nombresAnteriores : []))).map(n => String(n || '').trim()).filter(n => n && norm(n) !== nomS))].slice(-20);
    if (nombres.length !== previos.length || nombres.some((n, i) => n !== previos[i])) { extra.nombresAnteriores = nombres; hereda.push('nombresAnteriores'); }
    const alSobre = Array.isArray(sd.aliases) ? sd.aliases : [], vistos = new Set(alSobre.map(norm)), aliases = alSobre.slice();
    otros.forEach(x => (Array.isArray(x.data.aliases) ? x.data.aliases : []).forEach(a => { const k = norm(a); if (k && k !== nomS && !vistos.has(k)) { vistos.add(k); aliases.push(a); } }));
    if (aliases.length !== alSobre.length) { extra.aliases = aliases; hereda.push('aliases'); }
    const idsPrev = Array.isArray(sd.idsFusionados) ? sd.idsFusionados : [];
    const idsFus = [...new Set(idsPrev.concat(...otros.map(x => [x.id].concat(Array.isArray(x.data.idsFusionados) ? x.data.idsFusionados : []))).map(z => String(z || '').trim()).filter(z => z && z !== sobre.id))].slice(-60);
    if (idsFus.length !== idsPrev.length || idsFus.some((z, i) => z !== idsPrev[i])) { extra.idsFusionados = idsFus; hereda.push('idsFusionados'); }
    return { id: sobre.id, quitar: otros.map(x => x.id), hereda, patch: { quantity, cantidad: quantity, batches, sobregiro: sg, sobregiroDetalle: detalle, ...(rsv > 0 || Object.keys(reservas).length ? { reservado: rsv, reservas } : {}), provisional, ...extra } };
  }

  async function insumosDe(bodega) {
    const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('location', '==', bodega), f.limit(5000))), l = [];
    sn.forEach(d => l.push({ id: d.id, data: d.data() })); return l;
  }
  /** Fase B: la unión segura está en fusion-segura.js (una transacción, nada se borra, se puede deshacer). */
  async function unir(grupo, usuario, queda) {
    if (!window.SAR_Fusion) throw new Error('Falta el módulo de unión segura (fusion-segura.js).');
    return window.SAR_Fusion.unir(grupo.map(x => x.id), queda || sugerir(grupo).id, usuario);
  }

  async function abrir(bodega, alTerminar) {
    const grupos = detectar(await insumosDe(bodega));
    const ov = document.createElement('div'); ov.className = 'sm-ov'; ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:99990;display:flex;align-items:center;justify-content:center;padding:16px;';
    const fila = (g, i) => `<li style="margin:6px 0;"><b>${esc(g[0].data.name)}</b> <small>· ${g.length} fichas · stock ${g.map(x => num(x.data.quantity)).join(' + ')}</small> <button type="button" class="btn btn-outline btn-sm" data-cmp="${i}">Comparar y unir</button></li>`;
    ov.innerHTML = `<div role="dialog" aria-modal="true" style="background:#fff;border-radius:14px;width:640px;max-width:100%;max-height:86vh;overflow:auto;padding:22px;"><h3 style="margin:0 0 6px;">Unir productos repetidos</h3>
      <p class="act-hint">Bodega: <b>${esc(bodega)}</b>. ${grupos.length ? `Hay ${grupos.length} producto${grupos.length === 1 ? '' : 's'} repetido${grupos.length === 1 ? '' : 's'}. En cada uno compara las fichas y elige cuál queda: se suma el stock y los lotes; las otras quedan marcadas como unidas (no se borran) y se puede deshacer.` : 'No hay productos repetidos.'}</p>
      ${grupos.length ? `<ul class="act-hint" style="text-align:left;padding-left:18px;">${grupos.map(fila).join('')}</ul>` : ''}
      <div id="sm-rec"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px;"><button type="button" class="btn btn-outline" id="sm-c">Cerrar</button></div></div>`;
    document.body.appendChild(ov);
    ov.querySelector('#sm-c').onclick = () => ov.remove();
    const F = window.SAR_Fusion, listo = () => { ov.remove(); if (alTerminar) alTerminar(); };
    ov.querySelectorAll('[data-cmp]').forEach(b => b.onclick = () => { if (F) F.comparar(grupos[+b.dataset.cmp].map(x => x.id), listo); });
    if (F) F.pintarRecientes(ov.querySelector('#sm-rec'), { bodega, alDeshacer: listo });
  }
  if (document) document.addEventListener('click', (e) => { const b = e.target && e.target.closest && e.target.closest('[data-unificar-bodega]'); if (b) abrir(b.dataset.unificarBodega, () => { if (window.SAR_ActasEntrega && window.SAR_ActasEntrega.recargarStock) window.SAR_ActasEntrega.recargarStock(); }); });
  const api = { detectar, sugerir, fusionar, abrir, insumosDe, unir, HEREDA };
  window.SAR_Unificar = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
