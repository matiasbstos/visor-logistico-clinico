/* ==========================================================================
   DISTRIBUCIÓN A CENTROS (v21.162)
   Una compra global (SDC → orden de compra) se reparte después entre los centros. Aquí se arma esa lista por centro
   (mismo formato de las planillas «Convenio Marco» y «No Marco»: una hoja por centro), se importa desde esas planillas,
   se descarga en Excel para enviar a confirmación, y se entrega con las Actas de entrega (botón «Entregar» → acta
   precargada con lo que hay en stock). Cada distribución se guarda en Contadores (id «distribucion-…», tipo
   «distribucion»): no requiere reglas nuevas.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const digs = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const num = (v) => { if (typeof v === 'number') return isFinite(v) ? v : 0; const t = String(v == null ? '' : v).replace(/[^0-9,.\-]/g, ''); if (!t) return 0; const n = Number(/,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')); return isFinite(n) ? n : 0; };
  const peso = (n) => '$' + Math.round(num(n)).toLocaleString('es-CL');
  const toast = (t, m, k) => { if (window.showToast) window.showToast(t, m, k || 'info'); };
  const usuario = () => { const a = window.firebaseAuth || window.auth; return (a && a.currentUser && a.currentUser.email) || 'Usuario'; };
  const ESTADOS = [['borrador', 'Borrador'], ['enviada', 'Enviada a confirmar'], ['confirmada', 'Confirmada'], ['entrega', 'En entrega'], ['cerrada', 'Cerrada'], ['archivada', 'Archivada']];
  const MODOS = [['CONVENIO', 'Convenio Marco'], ['NO_MARCO', 'No Marco']];

  /** Puro: de las filas de una hoja (arreglo de arreglos) saca las líneas del centro. */
  function parsearHoja(filas) {
    let hi = filas.findIndex(r => (r || []).some(c => /^descripci/i.test(norm(c))));
    if (hi < 0) hi = filas.findIndex(r => (r || []).some(c => /^equivalente/.test(norm(c))) && (r || []).some(c => /^(valor|cantidad)/.test(norm(c))));   // planilla de solicitud sin columna de descripción
    if (hi < 0) return { lineas: [], convenio: false };
    const cab = filas[hi].map(norm), col = (re) => cab.findIndex(h => re.test(h));
    const c = { d: col(/^descripci/), id: col(/id convenio|^id\b/), eq: col(/^equivalente/), pr: col(/^presentaci/), v: col(/^valor$/), q: col(/^cantidad( |$)/), u: col(/^unidad/), py: col(/proyecto/), rf: col(/^referencia/), en: col(/^entregad|cantidad entregada|cantidacantidad entregada/) };
    // Algunas hojas traen el encabezado «ID CONVENIO MARCO» sin esa columna en los datos (todo corrido una a la izquierda)
    const muestra = filas.slice(hi + 1).map(r => (r || [])[c.id]).filter(v => v !== '' && v != null && !/^total/i.test(String(v)));
    const corrido = c.id >= 0 && muestra.length > 0 && muestra.filter(v => /^\d{3,}$/.test(String(v).trim())).length / muestra.length < 0.5;
    if (corrido) { const dec = (k) => (k > c.id ? k - 1 : k); Object.keys(c).forEach(k => { if (c[k] > c.id) c[k] = dec(c[k]); }); c.id = -1; c.py = c.u >= 0 ? c.u + 1 : -1; c.rf = -1; }
    const lineas = [], cit = cab.findIndex(h => /^item$/.test(h));
    for (let i = hi + 1; i < filas.length; i++) {
      const r = filas[i] || [], d0 = c.d >= 0 ? String(r[c.d] == null ? '' : r[c.d]).trim() : '', d = d0 || String(c.eq >= 0 && r[c.eq] != null ? r[c.eq] : '').replace(/\s+/g, ' ').trim();
      if (/^total/i.test(d) || (c.d < 0 && r.some(x => /^total$/i.test(String(x).trim())))) break; if (!d) continue;
      lineas.push({ descripcion: d, idCM: c.id >= 0 ? digs(r[c.id]) : '', equivalente: c.eq >= 0 ? String(r[c.eq] == null ? '' : r[c.eq]).trim() : '', presentacion: c.pr >= 0 ? String(r[c.pr] == null ? '' : r[c.pr]).trim() : '', valor: c.v >= 0 ? num(r[c.v]) : 0, cantidad: c.q >= 0 ? num(r[c.q]) : 0, unidad: c.u >= 0 ? String(r[c.u] == null ? '' : r[c.u]).trim() : '', proyecto: c.py >= 0 ? String(r[c.py] == null ? '' : r[c.py]).trim() : '', referencia: c.rf >= 0 ? String(r[c.rf] == null ? '' : r[c.rf]).trim() : '', entregado: c.en >= 0 ? num(r[c.en]) : 0, ...(cit >= 0 && r[cit] ? { item: String(r[cit]).trim() } : {}) });
    }
    return { lineas, convenio: c.id >= 0 };
  }
  /** Puro: productos del stock que se parecen a un nombre (misma familia y varias palabras en común). Sirve para detectar «es casi el mismo, pero con otro ID». */
  function similares(nombre, stock, tope) {
    const tk = (s) => norm(s).replace(/[^a-z0-9ñ ]/g, ' ').split(' ').filter(w => w.length >= 3 && !['para', 'con', 'sin', 'unidad', 'unidades', 'caja', 'cajas'].includes(w));
    const a = tk(nombre); if (a.length < 2) return [];
    return (stock || []).map(s => { const b = tk(s.nombre), com = a.filter(w => b.some(x => x === w || (w.length >= 5 && (x.startsWith(w.slice(0, 5)) && w.slice(0, 5) === x.slice(0, 5))))); const sc = com.length / new Set([...a, ...b]).size; return { s, sc, com: com.length, fam: a[0].slice(0, 5) === (b[0] || '').slice(0, 5) }; })
      .filter(x => x.com >= 2 && x.sc >= 0.3 && x.fam).sort((p, q) => q.sc - p.sc).slice(0, tope || 3).map(x => x.s);
  }
  /** Puro: en qué distribuciones, centros y líneas aparece un insumo (por equivalente, descripción o ID). */
  function buscarEnLista(lista, texto, tope) {
    const q = norm(texto); if (q.length < 2) return []; const out = [];
    (lista || []).forEach(d => { if (d.estado === 'archivada') return; (d.centros || []).forEach((c, ci) => (c.lineas || []).forEach((l, i) => {
      if (out.length < (tope || 40) && norm([l.equivalente, l.descripcion, l.idCM].join(' ')).includes(q)) out.push({ distId: d.id, correlativo: d.correlativo || '', dist: d.nombre, ci, centro: c.nombre, i, nombre: (String(l.equivalente || '').trim() || String(l.descripcion || '').trim()), idCM: l.idCM || '', cantidad: num(l.cantidad), entregado: num(l.entregado) }); })); });
    return out;
  }
  /** Resultados agrupados por insumo: cada insumo lista los centros que lo tienen (con distribución, pedido y pendiente). */
  const resHTML = (res) => {
    if (!res.length) return '<p class="act-hint">Ningún insumo coincide en las distribuciones.</p>';
    const g = new Map(); res.forEach((r, k) => { const key = r.idCM || norm(r.nombre); (g.get(key) || g.set(key, { nombre: r.nombre, idCM: r.idCM, filas: [] }).get(key)).filas.push({ r, k }); });
    return [...g.values()].map(x => { const tot = x.filas.reduce((s, f) => s + f.r.cantidad, 0), pen = x.filas.reduce((s, f) => s + Math.max(0, f.r.cantidad - f.r.entregado), 0), nc = new Set(x.filas.map(f => f.r.centro)).size;
      return `<div class="dis-hgrp"><div class="dis-hh"><b>${esc(x.nombre)}</b><small>${x.idCM ? 'ID ' + esc(x.idCM) + ' · ' : ''}en ${nc} centro${nc === 1 ? '' : 's'} · pedido ${tot} u. · pendiente ${pen} u.</small></div>${x.filas.map(({ r, k }) => `<button type="button" class="dis-hit" data-k="${k}"><b>${esc(r.centro)}</b><small>${esc(r.correlativo || r.dist)} · pedido ${r.cantidad} · pendiente ${Math.max(0, r.cantidad - r.entregado)}</small></button>`).join('')}</div>`; }).join('');
  };
  /** Nombre con que se trabaja un producto: el EQUIVALENTE; si falta, la descripción técnica. */
  const nombreDe = (l) => String(l.equivalente || '').trim() || String(l.descripcion || '').trim();
  const totalCentro = (ce) => (ce.lineas || []).reduce((s, l) => s + num(l.valor) * num(l.cantidad), 0);

  /** Puro: filas de la hoja de un centro en el formato de las planillas. */
  function filasHoja(centro, modo, conEntregado) {
    const cv = modo === 'CONVENIO';
    const cab = cv ? ['DESCRIPCIÓN - CARACTERÍSTICAS TÉCNICAS', 'ID CONVENIO MARCO', 'EQUIVALENTE', 'PRESENTACIÓN', 'VALOR', 'CANTIDAD ', 'TOTAL', 'NOMBRE DEL PROYECTO'] : ['DESCRIPCIÓN - CARACTERÍSTICAS TÉCNICAS', 'EQUIVALENTE', 'PRESENTACIÓN', 'VALOR', 'CANTIDAD ', 'UNIDAD O CAJA', 'VALOR + IVA', 'NOMBRE DEL PROYECTO', 'REFERENCIA'];
    if (conEntregado) cab.push('ENTREGADO');
    const filas = [cab];
    (centro.lineas || []).forEach(l => { const f = cv ? [l.descripcion, l.idCM || '', l.equivalente || '', l.presentacion || '', num(l.valor), num(l.cantidad), null, l.proyecto || ''] : [l.descripcion, l.equivalente || '', l.presentacion || '', num(l.valor), num(l.cantidad), l.unidad || '', null, l.proyecto || '', l.referencia || '']; if (conEntregado) f.push(num(l.entregado)); filas.push(f); });
    return filas;
  }

  let hitsLista = [], ocs = [], lista = [], act = null, ci = 0, entMap = {}, stockIdx = null, nombresCat = new Map(), sucio = false;
  const root = () => document.getElementById('dis-root');

  async function cargarStock() {
    const f = fs(), idx = { cod: new Map(), nom: new Map(), todos: new Map() };
    try {
      const sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(5000)));
      sn.forEach(d => { const x = d.data(); if (x.status === 'CUARENTENA') return; const q = num(x.quantity), central = /central/i.test(String(x.location || ''));
        const add = (m, k) => { if (!k) return; const e = m.get(k) || { central: 0, otras: 0, nombre: x.name, codigo: x.codigoMP || '' }; if (central) e.central += q; else e.otras += q; m.set(k, e); };
        add(idx.cod, digs(x.codigoMP)); add(idx.nom, norm(x.name));
        if (q > 0) { const k = norm(x.name), e = idx.todos.get(k) || { nombre: x.name, codigo: x.codigoMP || '', cant: 0, donde: new Set() }; e.cant += q; e.donde.add(String(x.location || 'sin bodega')); idx.todos.set(k, e); } });
    } catch (e) { toast('No pude leer el stock', 'Las cantidades «en Central» pueden salir en 0 aunque haya: ' + ((e && e.message) || e) + '. Recarga la página.', 'error'); }   /* v21.228: antes se callaba */
    nombresCat = new Map();
    try { const sn = await (window.SAR_CatalogoVivo ? window.SAR_CatalogoVivo.leer() : f.getDocs(f.query(f.collection(db(), 'Catalogo_Productos'), f.limit(3000)))); sn.forEach(d => { const x = d.data(); if (x.insumoName) { if (x.descripcion) nombresCat.set(norm(x.descripcion), norm(x.insumoName)); if (x.codigoMP) nombresCat.set('c' + digs(x.codigoMP), norm(x.insumoName)); } }); } catch (e) { /* sin catálogo */ }
    stockIdx = idx;
  }
  /** Stock de una línea del plan: por ID de Mercado Público, o por nombre (propio, equivalente o el aprendido en el catálogo). */
  function stockDe(l) {
    if (!stockIdx) return null;
    const por = (m, k) => (k && m.get(k)) || null;
    return por(stockIdx.cod, digs(l.idCM)) || por(stockIdx.nom, norm(l.descripcion)) || por(stockIdx.nom, norm(l.equivalente)) || por(stockIdx.nom, nombresCat.get(norm(l.descripcion)) || nombresCat.get('c' + digs(l.idCM))) || null;
  }

  async function cargarOCs() { if (ocs.length) return; try { const sn = await fs().getDocs(fs().query(fs().collection(db(), 'Seguimiento_OC'), fs().limit(300))); const s = new Set(); sn.forEach(d => { const o = d.data(); if (o.numeroOC) s.add(o.numeroOC); }); ocs = [...s].sort(); } catch (e) { /* sin permiso */ } }
  async function cargarLista() {
    const f = fs(); const sn = await f.getDocs(f.query(f.collection(db(), 'Contadores'), f.where('tipo', '==', 'distribucion')));
    lista = []; sn.forEach(d => lista.push({ id: d.id, ...d.data() }));
    lista.sort((a, b) => String(b.creadoEnTxt || '').localeCompare(String(a.creadoEnTxt || '')));
  }
  async function guardar(silencioso) {
    if (!act) return; const f = fs(); act.actualizadoPor = usuario(); act.actualizadoEn = f.serverTimestamp();
    const { id, ...datos } = act; await f.setDoc(f.doc(f.collection(db(), 'Contadores'), id), datos, { merge: false }); sucio = false;
    const i = lista.findIndex(x => x.id === id); if (i >= 0) lista[i] = { ...act }; else lista.unshift({ ...act });
    if (!silencioso) toast('Distribución guardada', act.nombre, 'success');
  }
  const correlativo = (anio, n) => (window.SAR_Folio ? window.SAR_Folio.formato('DIST', anio, n) : `DIST-${anio}-${String(n).padStart(4, '0')}`);
  /** Crea la distribución con su correlativo de seguimiento (DIST-AAAA-NNNN; contador por año en Contadores/dist-AAAA). */
  async function crear(nombre, modo, centros) {
    const f = fs(), anio = new Date().getFullYear(), ctr = f.doc(f.collection(db(), 'Contadores'), `dist-${anio}`); let corr = '';
    await f.runTransaction(db(), async (tx) => { const s = await tx.get(ctr); const n = (s.exists() ? num(s.data().ultimo) : 0) + 1; corr = correlativo(anio, n); tx.set(ctr, { ultimo: n, anio, updatedAt: f.serverTimestamp() }); });
    return { id: 'distribucion-' + corr, tipo: 'distribucion', correlativo: corr, nombre: nombre || 'Distribución', modalidad: modo || 'CONVENIO', sdc: '', oc: '', estado: 'borrador', centros: centros || [{ nombre: 'CENTRO 1', lineas: [] }], creadoPor: usuario(), creadoEnTxt: new Date().toISOString() };
  }
  /** Puro: lo que falta, lo que se puede entregar con el stock y lo que queda pendiente. */
  function calcLinea(l, ent, stockCentral) {
    const e = ent || { conf: 0, porConf: 0 }, entregado = num(l.entregado) + num(e.conf) + num(e.porConf), pend = Math.max(0, num(l.cantidad) - entregado), disp = Math.max(0, num(stockCentral));
    const puede = Math.min(pend, disp); return { entregado, pend, puede, quedara: pend - puede };
  }
  /** Stock de Bodega Central menos lo ya comprometido en actas de esta distribución aún sin confirmar. */
  const netoCentral = (l, ent) => { const s = stockDe(l); if (!s) return undefined; return Math.max(0, num(s.central) - num(((ent || {})['#res'] || {})[norm(s.nombre)])); };
  /** Entregas hechas con actas de entrega a cada línea: confirmadas (stock descontado) y por confirmar. */
  async function cargarEntregas(distId) {
    const f = fs(), m = {};
    try {
      const sn = await f.getDocs(f.query(f.collection(db(), 'Actas_Entrega'), f.where('distribucion.id', '==', distId)));
      sn.forEach(d => { const a = d.data(); if (a.estado === 'ANULADA') return; const conf = !!(a.stockDescontado || (a.confirmacion && a.confirmacion.estado === 'CONFIRMADA')); const ci = a.distribucion && a.distribucion.ci;
        (a.items || []).forEach(i => { if (!conf && num(i.cantidad) > 0) { const R = m['#res'] || (m['#res'] = {}), nk = norm(i.nombre); R[nk] = (R[nk] || 0) + num(i.cantidad); } if (i.distI == null || ci == null) return; const k = ci + ':' + i.distI; const e = m[k] || (m[k] = { conf: 0, porConf: 0 }); if (conf) e.conf += num(i.cantidad); else e.porConf += num(i.cantidad); }); });
    } catch (e) { /* sin lectura */ }
    return m;
  }

  function pintarLista() {
    const el = root(); if (!el) return; act = null;
    const vis = lista.filter(d => d.estado !== 'archivada');
    el.innerHTML = `<div class="dis-cab"><div><h2>Distribución a centros</h2><p class="act-hint">Reparte lo comprado entre los centros, descárgalo en Excel para confirmar y entrégalo con las actas.</p></div><div class="dis-acc"><button type="button" class="btn btn-primary" id="dis-nueva"><i class="ph-bold ph-plus"></i> Nueva distribución</button><label class="btn btn-outline" for="dis-imp"><i class="ph-bold ph-upload-simple"></i> Importar Excel</label><input type="file" id="dis-imp" accept=".xlsx,.xls" hidden></div></div>
      ${vis.length ? `<div class="dis-busq"><input type="search" id="dis-bus" placeholder="Buscar un insumo (nombre o ID) y ver en qué centro y distribución está…" autocomplete="off"><div id="dis-res" class="dis-hits" hidden></div></div>` : ''}
      ${vis.length ? `<div class="dis-grid">${vis.map(d => `<article class="dis-card" data-id="${esc(d.id)}" tabindex="0" role="button"><b>${esc(d.nombre)}</b><small>${esc((MODOS.find(m => m[0] === d.modalidad) || [])[1] || '')}${d.correlativo ? ' · ' + esc(d.correlativo) : ''}${d.oc ? ' · OC ' + esc(d.oc) : ''}</small><span>${(d.centros || []).length} centro(s) · ${(d.centros || []).reduce((s, c) => s + (c.lineas || []).length, 0)} línea(s)</span><span class="dis-est">${esc((ESTADOS.find(e => e[0] === d.estado) || [])[1] || '')}</span></article>`).join('')}</div>` : '<p class="act-hint" style="padding:24px 0;">Aún no hay distribuciones. Crea una nueva o importa la planilla Excel de los centros.</p>'}`;
  }
  function stockHTML(l, i) { const s = stockDe(l), k = calcLinea(l, entMap[ci + ':' + i], (s || {}).central); return s ? `<b class="${s.central >= k.pend && k.pend > 0 ? 'dis-ok' : (s.central > 0 ? 'dis-par' : 'dis-no')}">${s.central}</b><small>en Central${s.otras ? ' · ' + s.otras + ' otras' : ''}</small><small>puede ${k.puede} · queda ${k.quedara}</small>` : `<small class="dis-no">sin stock en sistema</small><small>queda ${k.pend}</small>`; }
  function pintarDetalle() {
    const el = root(); if (!el || !act) return; const cv = act.modalidad === 'CONVENIO', ce = act.centros[ci] || act.centros[0]; if (!ce) return;
    const tot = totalCentro(ce);
    const fila = (l, i) => { const k = calcLinea(l, entMap[ci + ':' + i], (stockDe(l) || {}).central); return `<tr data-i="${i}"><td><input data-k="equivalente" value="${esc(l.equivalente)}" class="dis-w" placeholder="${esc(nombreDe(l))}"></td><td><input data-k="descripcion" value="${esc(l.descripcion)}" class="dis-w"></td>${cv ? `<td><input data-k="idCM" value="${esc(l.idCM)}" class="dis-s"></td>` : ''}<td><input data-k="presentacion" value="${esc(l.presentacion)}" class="dis-m"></td><td><input data-k="valor" type="number" min="0" step="any" value="${num(l.valor)}" class="dis-s"></td><td><input data-k="cantidad" type="number" min="0" step="any" value="${num(l.cantidad)}" class="dis-s"></td>${cv ? '' : `<td><input data-k="unidad" value="${esc(l.unidad)}" class="dis-s"></td>`}<td class="dis-tot">${peso(num(l.valor) * num(l.cantidad))}</td><td><input data-k="proyecto" value="${esc(l.proyecto)}" class="dis-m"></td>${cv ? '' : `<td><input data-k="referencia" value="${esc(l.referencia)}" class="dis-m"></td>`}<td><input data-k="entregado" type="number" min="0" step="any" value="${num(l.entregado)}" class="dis-s" title="Lo que ya se entregó antes de usar el sistema"></td><td class="dis-act">${num(k.entregado) - num(l.entregado)}${(entMap[ci + ':' + i] || {}).porConf ? '<small>' + entMap[ci + ':' + i].porConf + ' por confirmar</small>' : ''}</td><td class="dis-pend"><b>${k.pend}</b></td><td class="dis-stk">${stockHTML(l, i)}</td><td><button type="button" class="btn btn-outline btn-sm dis-del" title="Quitar línea" aria-label="Quitar línea">✕</button></td></tr>`; };
    el.innerHTML = `<div class="dis-cab"><div class="dis-id"><button type="button" class="btn btn-outline" id="dis-volver">← Distribuciones</button><span class="dis-corr" title="Correlativo de seguimiento">${esc(act.correlativo || '')}</span></div><div class="dis-acc"><button type="button" class="btn btn-primary" id="dis-guardar"><i class="ph-bold ph-floppy-disk"></i> Guardar</button><button type="button" class="btn btn-outline" id="dis-xls"><i class="ph-bold ph-download-simple"></i> Descargar Excel</button><label class="dis-chk"><input type="checkbox" id="dis-xl-ent"> con columna Entregado</label></div></div>
      <div class="dis-datos"><label>Nombre<input id="dis-nom" value="${esc(act.nombre)}"></label><label>Tipo de compra<select id="dis-mod">${MODOS.map(m => `<option value="${m[0]}"${m[0] === act.modalidad ? ' selected' : ''}>${m[1]}</option>`).join('')}</select></label><label>N° de SDC<input id="dis-sdc" value="${esc(act.sdc || act.referencia || '')}" placeholder="Opcional"></label><label>Orden de compra asociada<input id="dis-oc" list="dis-ocs" value="${esc(act.oc || '')}" placeholder="Se asocia cuando exista"><datalist id="dis-ocs">${ocs.map(o => `<option value="${esc(o)}"></option>`).join('')}</datalist></label><label>Estado<select id="dis-est">${ESTADOS.map(e => `<option value="${e[0]}"${e[0] === act.estado ? ' selected' : ''}>${e[1]}</option>`).join('')}</select></label></div>
      <div class="dis-tabs" role="tablist">${act.centros.map((c, i) => `<button type="button" role="tab" class="dis-tab${i === ci ? ' on' : ''}" data-ci="${i}">${esc(c.nombre)}<small>${(c.lineas || []).length}</small></button>`).join('')}<button type="button" class="dis-tab dis-mas" id="dis-addc">+ Centro</button></div>
      <div class="dis-centro-h"><b>${esc(ce.nombre)}</b><button type="button" class="btn btn-outline btn-sm" id="dis-ren">Renombrar</button><button type="button" class="btn btn-outline btn-sm" id="dis-quitc">Quitar centro</button><span class="dis-sp"></span><span>Total: <b id="dis-total">${peso(tot)}</b></span><button type="button" class="btn btn-primary" id="dis-entregar"><i class="ph-bold ph-file-text"></i> Entregar a este centro (acta)</button></div>
      <div class="dis-tw"><table class="bit-tabla dis-t"><thead><tr><th>Producto (equivalente)</th><th>Descripción técnica</th>${cv ? '<th>ID CM</th>' : ''}<th>Presentación</th><th>Valor</th><th>Cantidad</th>${cv ? '' : '<th>Unidad / caja</th>'}<th>${cv ? 'Total' : 'Valor + IVA'}</th><th>Proyecto</th>${cv ? '' : '<th>Referencia</th>'}<th>Entregado antes</th><th>Entregado con actas</th><th>Pendiente</th><th>Stock / se puede entregar</th><th></th></tr></thead><tbody>${ce.lineas.length ? ce.lineas.map(fila).join('') : '<tr><td colspan="16">Este centro aún no tiene líneas.</td></tr>'}</tbody></table></div>
      <div class="dis-pie"><button type="button" class="btn btn-outline btn-sm" id="dis-addl">+ Agregar línea</button><span class="act-hint">El stock se lee de la Bodega Central: lo que aún no llega aparece «sin stock» hasta que se ingrese la orden de compra.</span></div>`;
  }

  /* v21.233: ventanas del sitio (al centro, con la marca) en vez de los cuadros de Chrome */
  async function pedirTexto(titulo, valor) { const P = window.SAR_Progreso; const v = P && P.pedir ? await P.pedir({ titulo, valor: valor || '', si: 'Aceptar' }) : window.prompt(titulo, valor || ''); return v == null ? null : String(v).trim(); }
  const preg = (o) => (window.SAR_Progreso && window.SAR_Progreso.confirmar ? window.SAR_Progreso.confirmar(o) : Promise.resolve(window.confirm(String(o.titulo || ''))));
  async function importar(file) {
    if (!window.XLSX) { toast('Excel', 'La librería de Excel aún no carga. Intenta de nuevo en unos segundos.', 'warning'); return; }
    try {
      const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' }); const centros = []; let cv = false;
      wb.SheetNames.forEach(n => { const r = parsearHoja(window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true })); if (r.lineas.length) { centros.push({ nombre: n.trim(), lineas: r.lineas }); if (r.convenio) cv = true; } });
      if (!centros.length) { toast('Importar', 'No encontré líneas en ninguna hoja (se busca la columna «DESCRIPCIÓN»).', 'warning'); return; }
      act = await crear(file.name.replace(/\.xlsx?$/i, '').replace(/[_-]+/g, ' ').trim(), cv ? 'CONVENIO' : 'NO_MARCO', centros); ci = 0; entMap = {}; await guardar(true);
      toast('Importado', `${centros.length} centro(s), ${centros.reduce((s, c) => s + c.lineas.length, 0)} línea(s). Revísalo y guárdalo.`, 'success'); pintarDetalle();
    } catch (e) { toast('No se pudo importar', (e && e.message) || String(e), 'error'); }
  }
  function descargar() {
    if (!window.XLSX || !act) return; const XL = window.XLSX, wb = XL.utils.book_new(), cv = act.modalidad === 'CONVENIO', ent = !!(document.getElementById('dis-xl-ent') || {}).checked, usados = new Set();
    act.centros.forEach((c0, cidx) => {
      const c = { ...c0, lineas: c0.lineas.map((l, i) => ({ ...l, entregado: calcLinea(l, entMap[cidx + ':' + i], 0).entregado })) };
      const filas = filasHoja(c, act.modalidad, ent), n = filas.length - 1, cq = cv ? 'F' : 'E', cvl = cv ? 'E' : 'D', ct = cv ? 'G' : 'G';
      const ws = XL.utils.aoa_to_sheet(filas);
      for (let i = 0; i < n; i++) { const r = i + 2; ws[ct + r] = { t: 'n', f: `${cvl}${r}*${cq}${r}`, v: num(c.lineas[i].valor) * num(c.lineas[i].cantidad), z: '"$"#,##0' }; ws[cvl + r].z = '"$"#,##0'; }
      const tr = n + 3; ws['A' + tr] = { t: 's', v: 'TOTAL' }; ws[ct + tr] = { t: 'n', f: n ? `SUM(${ct}2:${ct}${n + 1})` : '0', v: totalCentro(c), z: '"$"#,##0' };
      const ult = filas[0].length - 1; ws['!ref'] = XL.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: tr - 1, c: ult } });
      ws['!cols'] = filas[0].map((h, k) => ({ wch: k === 0 ? 52 : (k === 1 || k === 2 ? 30 : 16) }));
      let nom = String(c.nombre || 'Centro').replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31).trim() || 'Centro'; let k = 2; const base = nom; while (usados.has(nom.toLowerCase())) nom = base.slice(0, 28) + ' ' + k++; usados.add(nom.toLowerCase());
      XL.utils.book_append_sheet(wb, ws, nom);
    });
    XL.writeFile(wb, `${String(act.nombre || 'distribucion').replace(/[^\w\- ]+/g, '').trim() || 'distribucion'} - ${cv ? 'CONVENIO MARCO' : 'NO MARCO'}.xlsx`);
  }
  /** Arma el acta de entrega del centro: lo que hay en stock se entrega y lo que no queda pendiente en el acta (mismo flujo de Actas de entrega). */
  async function armarActa(d, cidx, ent, sel) {
    const ce = d.centros[cidx]; if (!ce) return; const A = window.SAR_ActasEntrega; if (!A || !A.precargar) { toast('Actas', 'El módulo de actas no está disponible.', 'warning'); return; }
    const lst = []; ce.lineas.forEach((l, i) => {
      const s = stockDe(l), k = calcLinea(l, ent[cidx + ':' + i], netoCentral(l, ent)); if (!k.pend) return;
      const x = sel && sel[cidx + ':' + i]; const entrega = x ? (x.on ? Math.min(k.puede, Math.max(0, Math.floor(num(x.qty)))) : 0) : k.puede;
      lst.push({ codigo: digs(l.idCM) || (s && digs(s.codigo)) || '', nombre: (s && s.nombre) || nombreDe(l), entregable: entrega, pendiente: k.pend, distI: i, sinStock: true });
    });
    if (!lst.length) { toast('Entregar', 'Este centro no tiene cantidades pendientes de entrega.', 'info'); return; }
    if (lst.length > 60) { lst.sort((x, y) => (y.entregable > 0) - (x.entregable > 0)); lst.length = 60; toast('Acta', 'Un acta admite 60 productos: se armó con los primeros 60 (los que se entregan primero). Repite para el resto.', 'info'); }
    if (!lst.some(p => p.entregable > 0) && !(await preg({ titulo: 'El acta saldría solo con pendientes', texto: 'No marcaste nada para entregar a este centro.', si: 'Continuar', no: 'Volver' }))) return;
    if (act && act.id === d.id) { try { await guardar(true); } catch (e) { /* sigue */ } }
    A.precargar(ce.nombre, lst, { id: d.id, correlativo: d.correlativo || '', centro: ce.nombre, ci: cidx });
  }
  const entregar = () => armarActa(act, ci, entMap);

  // ---- Panel dentro de «Actas de entrega» (v21.164): con foto, casilla y cantidad por producto ----
  let pAbierto = false, pDist = '', pCi = 0, pSel = {}, pBus = '', pSolo = false;
  const fotoDe = (l, cand) => (window.SAR_Imagenes ? window.SAR_Imagenes.thumb(nombreDe(l), { codigo: digs(l.idCM), candidata: !!cand }) : '') || '<i class="ph ph-image" aria-hidden="true"></i>';
  function panelEn(host) {
    if (!host) return;
    host.innerHTML = `<details class="dis-panel"${pAbierto ? ' open' : ''}><summary><i class="ph-bold ph-share-network"></i> Distribución a centros <small>entregar lo comprado a cada centro con el stock disponible</small></summary><div class="dis-pbody"></div></details>`;
    const dt = host.querySelector('details'), body = host.querySelector('.dis-pbody');
    dt.addEventListener('toggle', () => { pAbierto = dt.open; if (pAbierto) cargarPanel(body); });
    if (pAbierto) cargarPanel(body);
  }
  const defSel = (k) => ({ on: k.puede > 0, qty: k.puede });
  /** Si la línea no calza con ningún producto del stock, ofrece los parecidos (otro ID, misma familia) para vincularlos con un clic. */
  function sugHTML(l, s) {
    if (s || !stockIdx || !stockIdx.todos) return ''; const sg = similares(nombreDe(l), [...stockIdx.todos.values()], 2); if (!sg.length) return '';
    return `<div class="dis-sug"><i class="ph-bold ph-lightbulb"></i><span>Sin ese ID en stock. Hay uno parecido:</span>${sg.map(x => `<button type="button" class="btn btn-outline btn-sm dp-vinc" data-n="${esc(x.nombre)}" title="Vincular: usar este producto del stock para esta línea">${esc(x.nombre)} · ${x.cant} u. en ${esc([...x.donde].join(', '))} · ID ${esc(x.codigo || 's/i')}</button>`).join('')}</div>`;
  }
  async function cargarPanel(body, ligero) {
    if (!ligero) body.innerHTML = '<p class="act-hint">Cargando…</p>';
    try {
      if (!ligero) { await cargarLista(); await cargarOCs(); if (!stockIdx) await cargarStock(); if (window.SAR_Imagenes) window.SAR_Imagenes.cargar().catch(() => {}); }
      const vis = lista.filter(d => !['archivada', 'cerrada'].includes(d.estado)); if (!vis.length) { body.innerHTML = '<p class="act-hint">No hay distribuciones activas. Créalas en el menú «Distribución a centros».</p>'; return; }
      if (!vis.some(d => d.id === pDist)) { pDist = vis[0].id; pCi = 0; } const d = vis.find(x => x.id === pDist); if (!d.centros[pCi]) pCi = 0;
      const ent = ligero && body._ent ? body._ent : await cargarEntregas(d.id); body._ent = ent; const ce = d.centros[pCi];
      const calc = (cidx, l, i) => calcLinea(l, ent[cidx + ':' + i], netoCentral(l, ent));
      const selDe = (cidx, l, i) => { const key = d.id + '|' + cidx + ':' + i; return pSel[key] || (pSel[key] = defSel(calc(cidx, l, i))); };
      const q = norm(pBus), filas = ce.lineas.map((l, i) => ({ l, i, k: calc(pCi, l, i) })).filter(x => (!pSolo || x.k.pend > 0) && (!q || norm(nombreDe(x.l) + ' ' + x.l.descripcion + ' ' + x.l.idCM).includes(q)));
      let entrega = 0, queda = 0; ce.lineas.forEach((l, i) => { const k = calc(pCi, l, i); if (!k.pend) return; const s = selDe(pCi, l, i), e = s.on ? Math.min(k.puede, Math.max(0, Math.floor(num(s.qty)))) : 0; entrega += e; queda += k.pend - e; });
      const lineas = ce.lineas.map((l, i) => ({ l, i, k: calc(pCi, l, i), x: selDe(pCi, l, i) })).filter(o => o.k.pend > 0);
      const cantDe = (o) => o.x.on ? Math.min(o.k.puede, Math.max(0, Math.floor(num(o.x.qty)))) : 0;
      const izq = lineas.filter(o => !o.x.on || !cantDe(o)).filter(o => !q || norm(nombreDe(o.l) + ' ' + o.l.descripcion + ' ' + o.l.idCM).includes(q));
      const der = lineas.filter(o => o.x.on && cantDe(o));
      const nom = (l) => `<div class="dis-pnom"><span class="dis-pfoto">${fotoDe(l, true)}</span><div class="dis-ptx"><b>${esc(nombreDe(l))}</b>${(() => { const dd = l.equivalente && norm(l.descripcion) !== norm(l.equivalente) ? l.descripcion : ''; return (l.idCM || dd) ? `<small title="${esc(dd)}">${l.idCM ? 'ID ' + esc(l.idCM) : ''}${l.idCM && dd ? ' · ' : ''}${esc(dd)}</small>` : ''; })()}</div></div>`;
      body.innerHTML = `<div class="dis-psel"><label>Distribución<select id="dp-d">${vis.map(x => `<option value="${esc(x.id)}"${x.id === pDist ? ' selected' : ''}>${esc((x.correlativo ? x.correlativo + ' · ' : '') + x.nombre)}</option>`).join('')}</select></label></div>
        <div class="dis-busq"><input type="search" id="dp-g" placeholder="Buscar un insumo en todas las distribuciones y centros…" autocomplete="off"><div id="dp-gres" class="dis-hits" hidden></div></div>
        <div class="dis-tabs dis-ptabs" role="tablist">${d.centros.map((c, k) => { const n = c.lineas.filter((l, i) => calc(k, l, i).pend > 0).length; return `<button type="button" role="tab" class="dis-tab${k === pCi ? ' on' : ''}" data-pc="${k}">${esc(c.nombre)}<small>${n}</small></button>`; }).join('')}</div>
        ${lineas.length && !lineas.some(o => o.k.puede > 0) && !der.length ? '<p class="dis-aviso"><i class="ph-bold ph-warning"></i> Ningún producto de este centro tiene stock en Bodega Central. Ingresa la recepción de la orden y vuelve aquí.</p>' : ''}
        <div class="dis-pgrid">
          <div class="dis-pcol"><h4 class="act-h4">Productos del centro (${izq.length})</h4>
            <div class="dis-pbar"><input type="search" id="dp-q" placeholder="Buscar producto…" value="${esc(pBus)}"><button type="button" class="btn btn-outline btn-sm" id="dp-todo">Agregar los que tienen stock</button></div>
            <div class="dis-plist">${izq.map(o => { const s = stockDe(o.l); return `<div class="dis-prow${o.k.puede ? '' : ' sin-stock'}" data-i="${o.i}">${nom(o.l)}<div class="dis-pnum"><span>Pend. <b>${o.k.pend}</b></span><span>Stock ${s ? `<b class="${netoCentral(o.l, ent) >= o.k.pend ? 'dis-ok' : (netoCentral(o.l, ent) > 0 ? 'dis-par' : 'dis-no')}">${netoCentral(o.l, ent)}</b>` : '<b class="dis-no">0</b>'}${o.k.puede ? '' : ' · sin stock'}</span>${s && s.otras > 0 && !o.k.puede ? `<span class="dis-otra">hay ${s.otras} en otra bodega</span>` : ''}</div><input type="number" class="dp-q dis-s" min="0" max="${o.k.puede}" value="${o.k.puede || ''}" placeholder="0" aria-label="Cantidad a entregar"${o.k.puede ? '' : ' disabled'}><button type="button" class="btn btn-outline btn-sm dp-add"${o.k.puede ? '' : ' disabled title="Sin stock en Bodega Central: ingresa la recepción primero"'}>Agregar</button>${sugHTML(o.l, s)}</div>`; }).join('') || '<p class="act-hint">No hay más productos pendientes con ese filtro.</p>'}</div></div>
          <div class="dis-pcol"><h4 class="act-h4">Acta del centro</h4>
            <div class="dis-pbar"><span class="dis-resu">Se entregan <b>${entrega}</b> u. · quedan pendientes <b>${queda}</b> u.</span><span class="dis-sp"></span><button type="button" class="btn btn-outline btn-sm" id="dp-nada">Quitar todo</button><button type="button" class="btn btn-outline btn-sm" id="dp-fotos"><i class="ph-bold ph-magnifying-glass"></i> Buscar fotos</button></div>
            <h5 class="dis-h5">Se entregan (${der.length})</h5>
            <div class="dis-plist dis-pder">${der.map(o => `<div class="dis-prow" data-i="${o.i}">${nom(o.l)}<div class="dis-pnum"><span>Pedido <b>${o.k.pend}</b></span><span class="${o.k.pend - cantDe(o) ? 'dis-no' : 'dis-ok'}">Queda <b>${o.k.pend - cantDe(o)}</b></span></div><input type="number" class="dp-q dis-s" min="0" max="${o.k.puede}" value="${cantDe(o)}" aria-label="Cantidad entregada"><button type="button" class="btn btn-outline btn-sm dp-del" title="Quitar" aria-label="Quitar"><i class="ph-bold ph-x"></i></button></div>`).join('') || '<p class="act-hint">Aún no agregas productos. Elige a la izquierda.</p>'}</div>
            <details class="dis-det"><summary>Quedan pendientes: ${lineas.filter(o => o.k.pend - cantDe(o) > 0).length} productos · ${queda} u.</summary><div class="dis-plist dis-ppend">${lineas.filter(o => o.k.pend - cantDe(o) > 0).map(o => `<div class="dis-prow dis-prow-s"><div class="dis-pnom"><b>${esc(nombreDe(o.l))}</b></div><span class="dis-no"><b>${o.k.pend - cantDe(o)}</b> u.</span></div>`).join('') || '<p class="act-hint">Nada pendiente.</p>'}</div></details>
            <button type="button" class="btn btn-primary" id="dp-armar"${der.length ? '' : ' disabled'}><i class="ph-bold ph-file-plus"></i> Armar acta con lo agregado</button>
          </div></div>
        <p class="act-hint">Lo que no agregues o entregues incompleto queda como pendiente del acta. El stock se descuenta al confirmar el acta firmada.</p>`;
      if (window.SAR_Imagenes) window.SAR_Imagenes.rellenar(body);
      const re = () => cargarPanel(body, true), $ = (s) => body.querySelector(s);
      let hg = []; $('#dp-g').addEventListener('input', (e) => { const bx = $('#dp-gres'); hg = buscarEnLista(vis, e.target.value); bx.hidden = norm(e.target.value).length < 2; bx.innerHTML = resHTML(hg); });
      $('#dp-gres').addEventListener('click', (e) => { const h = e.target.closest('.dis-hit'); if (!h) return; const r = hg[Number(h.dataset.k)]; if (!r) return; const mismo = r.distId === pDist; pDist = r.distId; pCi = r.ci; pBus = $('#dp-g').value; pSolo = false; if (mismo) re(); else cargarPanel(body); });
      $('#dp-d').addEventListener('change', (e) => { pDist = e.target.value; pCi = 0; cargarPanel(body); });
      body.querySelectorAll('[data-pc]').forEach(b => b.addEventListener('click', () => { pCi = Number(b.dataset.pc); re(); }));
      $('#dp-q').addEventListener('input', (e) => { pBus = e.target.value; const pos = e.target.selectionStart; re().then(() => { const n = body.querySelector('#dp-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }); });
      $('#dp-todo').addEventListener('click', () => { ce.lineas.forEach((l, i) => { const k = calc(pCi, l, i); if (k.puede > 0) pSel[d.id + '|' + pCi + ':' + i] = { on: true, qty: k.puede }; }); re(); });
      $('#dp-nada').addEventListener('click', () => { ce.lineas.forEach((l, i) => { pSel[d.id + '|' + pCi + ':' + i] = { on: false, qty: 0 }; }); re(); });
      body.querySelectorAll('.dis-prow[data-i]').forEach(tr => {
        const i = Number(tr.dataset.i), key = d.id + '|' + pCi + ':' + i, k = calc(pCi, ce.lineas[i], i), qty = tr.querySelector('.dp-q');
        const val = () => Math.max(0, Math.min(k.puede, Math.floor(num(qty.value))));
        const add = tr.querySelector('.dp-add'), del = tr.querySelector('.dp-del');
        if (add) add.addEventListener('click', () => { const v = val() || k.puede; pSel[key] = { on: true, qty: v }; re(); });
        if (del) del.addEventListener('click', () => { pSel[key] = { on: false, qty: 0 }; re(); });
        if (!add) qty.addEventListener('change', () => { const v = val(); pSel[key] = { on: v > 0, qty: v }; re(); });
      });
      body.querySelectorAll('.dp-vinc').forEach(b => b.addEventListener('click', async () => {
        const tr = b.closest('.dis-prow'), l = ce.lineas[Number(tr.dataset.i)], destino = b.dataset.n;
        if (!(await preg({ titulo: '¿Es el mismo producto?', texto: `«${esc(nombreDe(l))}» (ID ${esc(l.idCM || 's/i')}) y «${esc(destino)}» del stock. Se recordará para las próximas distribuciones y órdenes.`, si: 'Sí, es el mismo', no: 'No' }))) return;
        try { const f = fs(), id = String(l.idCM || l.descripcion || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).slice(0, 120);
          await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), id), { descripcion: l.descripcion, descripcion_lower: String(l.descripcion).toLowerCase(), codigoMP: l.idCM || '', insumoName: destino, actualizado: f.serverTimestamp() }, { merge: true });
          await cargarStock(); toast('Vinculado', 'Esa línea ahora usa el stock de «' + destino + '».', 'success'); cargarPanel(body, true);
        } catch (e) { toast('No se pudo vincular', (e && e.message) || String(e), 'error'); } }));
      $('#dp-armar').addEventListener('click', () => armarActa(d, pCi, ent, Object.fromEntries(Object.entries(pSel).filter(([kk]) => kk.startsWith(d.id + '|')).map(([kk, v]) => [kk.slice(d.id.length + 1), v]))));
      $('#dp-fotos').addEventListener('click', () => buscarFotos(ce, body));
    } catch (e) { body.innerHTML = '<p class="act-err">No se pudo cargar: ' + esc((e && e.message) || e) + '</p>'; }
  }
  /** Busca la foto de los productos del centro que no la tienen (por ID de Convenio Marco o por el nombre/equivalente). Quedan «por confirmar» y se muestran con marca. */
  function buscarFotos(ce, body) {
    const S = window.SAR_SeguimientoOC; if (!S || !S.buscarFotosFaltantes || !window.SAR_Progreso) { toast('Fotos', 'La búsqueda de fotos no está disponible.', 'warning'); return; }
    const bg = window.SAR_Progreso.segundoPlano('Buscando fotos'); toast('Buscando fotos', 'Sigue en segundo plano: puedes seguir armando el acta; te aviso al terminar.', 'info');
    const extras = ce.lineas.map(l => ({ nombre: nombreDe(l), codigo: digs(l.idCM) })).filter(x => x.nombre);
    S.buscarFotosFaltantes((t) => bg.paso(t), 40, extras).then(async (r) => {
      bg.listo(r.buscados ? `${r.encontrados} foto(s) hallada(s) de ${r.buscados}${r.encontrados ? ' · por confirmar en Catálogo' : ''}${r.pendientes ? ' · quedan ' + r.pendientes + ': vuelve a pulsar' : ''}` : 'Todos los productos ya tienen foto');
      if (window.SAR_Imagenes) await window.SAR_Imagenes.cargar(true).catch(() => {}); if (body.isConnected) cargarPanel(body, true);
    }).catch(e => bg.error((e && e.message) || String(e)));
  }

  function enlazar() {
    const el = root(); if (!el || el.dataset.ok) return; el.dataset.ok = '1';
    el.addEventListener('click', async (e) => {
      const t = e.target, b = (s) => t.closest(s);
      try {
        if (b('#dis-nueva')) { const n = await pedirTexto('Nombre de la distribución (ej: SDC 1122 · insumos de curación)', ''); if (!n) return; const m = (await preg({ titulo: '¿Tipo de compra?', texto: `Distribución <b>${esc(n)}</b>.`, si: 'Convenio Marco', no: 'No Marco' })) ? 'CONVENIO' : 'NO_MARCO'; act = await crear(n, m); ci = 0; entMap = {}; await guardar(true); await cargarOCs(); pintarDetalle(); }
        else if (b('.dis-hit')) { const h = hitsLista[Number(b('.dis-hit').dataset.k)]; if (!h) return; act = JSON.parse(JSON.stringify(lista.find(d => d.id === h.distId))); ci = h.ci; if (!stockIdx) await cargarStock(); await cargarOCs(); entMap = await cargarEntregas(act.id); pintarDetalle(); const tr = root().querySelector(`tr[data-i="${h.i}"]`); if (tr) { tr.classList.add('dis-foco'); tr.scrollIntoView({ block: 'center' }); } }
        else if (b('.dis-card')) { act = JSON.parse(JSON.stringify(lista.find(d => d.id === b('.dis-card').dataset.id))); ci = 0; if (!stockIdx) await cargarStock(); await cargarOCs(); entMap = await cargarEntregas(act.id); pintarDetalle(); }
        else if (b('#dis-volver')) { if (sucio && !(await preg({ titulo: 'Hay cambios sin guardar', texto: 'Si sales ahora se pierden.', si: 'Salir igual', no: 'Quedarme', peligro: true }))) return; await cargarLista(); pintarLista(); }
        else if (b('#dis-guardar')) { await guardar(); pintarDetalle(); }
        else if (b('#dis-xls')) descargar();
        else if (b('.dis-tab[data-ci]')) { ci = Number(b('.dis-tab').dataset.ci); pintarDetalle(); }
        else if (b('#dis-addc')) { const n = await pedirTexto('Nombre del centro', ''); if (!n) return; act.centros.push({ nombre: n, lineas: [] }); ci = act.centros.length - 1; sucio = true; pintarDetalle(); }
        else if (b('#dis-ren')) { const n = await pedirTexto('Nuevo nombre del centro', act.centros[ci].nombre); if (!n) return; act.centros[ci].nombre = n; sucio = true; pintarDetalle(); }
        else if (b('#dis-quitc')) { if (act.centros.length < 2) { toast('Centros', 'Debe quedar al menos un centro.', 'warning'); return; } if (!(await preg({ titulo: `¿Quitar «${act.centros[ci].nombre}»?`, texto: `Se quitan sus ${act.centros[ci].lineas.length} línea(s) de la distribución.`, si: 'Quitar', no: 'Cancelar', peligro: true }))) return; act.centros.splice(ci, 1); ci = 0; sucio = true; pintarDetalle(); }
        else if (b('#dis-addl')) { act.centros[ci].lineas.push({ descripcion: '', idCM: '', equivalente: '', presentacion: '', valor: 0, cantidad: 0, unidad: '', proyecto: '', referencia: '', entregado: 0 }); sucio = true; pintarDetalle(); }
        else if (b('.dis-del')) { act.centros[ci].lineas.splice(Number(b('tr').dataset.i), 1); sucio = true; pintarDetalle(); }
        else if (b('#dis-entregar')) entregar();
      } catch (err) { toast('Distribución', (err && err.message) || String(err), 'error'); }
    });
    el.addEventListener('input', (e) => { if (e.target.id !== 'dis-bus') return; const box = el.querySelector('#dis-res'); hitsLista = buscarEnLista(lista, e.target.value); box.hidden = norm(e.target.value).length < 2; box.innerHTML = resHTML(hitsLista); });
    el.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'dis-imp' && t.files[0]) { importar(t.files[0]); t.value = ''; return; }
      if (!act) return; sucio = true;
      if (t.id === 'dis-nom') act.nombre = t.value.trim() || act.nombre; else if (t.id === 'dis-sdc') act.sdc = t.value.trim(); else if (t.id === 'dis-oc') act.oc = t.value.trim();
      else if (t.id === 'dis-mod') { act.modalidad = t.value; pintarDetalle(); } else if (t.id === 'dis-est') act.estado = t.value;
      else if (t.dataset && t.dataset.k) {
        const tr = t.closest('tr'), l = act.centros[ci].lineas[Number(tr.dataset.i)], k = t.dataset.k; l[k] = ['valor', 'cantidad', 'entregado'].includes(k) ? num(t.value) : (k === 'idCM' ? digs(t.value) : t.value.trim());
        const tot = tr.querySelector('.dis-tot'); if (tot) tot.textContent = peso(num(l.valor) * num(l.cantidad));
        const gt = document.getElementById('dis-total'); if (gt) gt.textContent = peso(totalCentro(act.centros[ci]));
        if (['idCM', 'descripcion', 'equivalente', 'cantidad', 'entregado'].includes(k)) { const sc = tr.querySelector('.dis-stk'); if (sc) sc.innerHTML = stockHTML(l, Number(tr.dataset.i)); const pc = tr.querySelector('.dis-pend'); if (pc) pc.innerHTML = '<b>' + calcLinea(l, entMap[ci + ':' + tr.dataset.i], (stockDe(l) || {}).central).pend + '</b>'; }
      }
    });
    document.querySelectorAll('.menu-item[data-target="view-distribucion-centros"]').forEach(m => m.addEventListener('click', () => setTimeout(abrir, 50)));
    window.addEventListener('beforeunload', (e) => { if (sucio) { e.preventDefault(); e.returnValue = ''; } });
  }
  async function abrir() {
    const el = root(); if (!el) return; enlazar();
    if (act && sucio) { pintarDetalle(); return; }
    el.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando distribuciones…') : 'Cargando…';
    try { await cargarLista(); stockIdx = null; cargarStock().then(() => { if (act) pintarDetalle(); }); pintarLista(); }
    catch (e) { el.innerHTML = '<p class="act-err" style="padding:24px;">No se pudo cargar: ' + esc((e && e.message) || e) + '</p>'; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', enlazar); else enlazar();
  if (typeof module !== 'undefined' && module.exports) module.exports = { similares, buscarEnLista, parsearHoja, filasHoja, totalCentro, num, calcLinea, correlativo };
  window.SAR_Distribucion = { abrir, panelEn, parsearHoja, filasHoja };
})(typeof window !== 'undefined' ? window : {}, typeof document !== 'undefined' ? document : { querySelectorAll: () => [], getElementById: () => null, readyState: 'complete', addEventListener() {} });
