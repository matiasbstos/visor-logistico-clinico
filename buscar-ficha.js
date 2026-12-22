/* ==========================================================================
   ¿Es este producto? (Leslie, fase A de duplicados) — antes de crear una ficha nueva en Insumos se buscan las que podrían ser
   el mismo producto en la bodega destino, de la más segura a la menos:
     1. mismo ID de Mercado Público (codigoMP)       2. mismo código de barras (GTIN)
     3. mismo nombre (sin tildes, mayúsculas, espacios ni signos)
     4. nombre anterior (nombresAnteriores) o alias  5. nombre parecido (criterio de duplicados.js: Levenshtein ≤ 6 %)
   En TODOS los niveles los números y las medidas/tallas del nombre deben coincidir: «250 mL» y «200 mL», «talla M» y «talla L»
   nunca son candidatas. Las fichas fusionadas o en cuarentena no se ofrecen.
   Si hay una sola coincidencia exacta (ID MP, nombre o nombre anterior) se usa sin preguntar; si hay candidatas, se pregunta:
   elegir una (el ingreso se suma a esa) o «Es un producto distinto» con motivo escrito (≥ 10 caracteres) que queda en la ficha.
   ========================================================================== */
(function (window) {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v) || 0;
  /* mismo norm que duplicados.js: sin tildes, minúsculas, todo lo que no es letra o número es espacio */
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const compacto = (t) => norm(t).replace(/\s+/g, '');
  const normBod = (t) => norm(t).replace(/\s+sar$/, '').trim();
  const digitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');
  const gtin14 = (v) => { const d = digitos(v); return d.length >= 8 && d.length <= 14 ? d.padStart(14, '0') : ''; };
  const MOTIVO_MIN = 10;

  function lev(a, b, tope) {
    if (Math.abs(a.length - b.length) > tope) return tope + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let min = i;
      for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < min) min = cur[j]; }
      if (min > tope) return tope + 1; prev = cur;
    }
    return prev[b.length];
  }
  /* números, unidades y tallas del nombre («500mg» → 500 + mg; «talla M» → m): deben ser iguales para ser candidatas */
  const UNIDADES = new Set(['mg', 'g', 'gr', 'kg', 'mcg', 'ug', 'ml', 'l', 'lt', 'cc', 'ui', 'cm', 'mm', 'm', 'fr', 'ch', 'xs', 's', 'xl', 'xxl', 'xxxl', 'mt', 'mts', 'mmol', 'meq', 'oz']);
  const medidas = (t) => norm(t).replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').split(' ')
    .filter(w => /^\d+$/.test(w) || UNIDADES.has(w)).map(w => /^\d+$/.test(w) ? String(Number(w)) : w).sort().join(',');

  /* con el MISMO código SAR solo separan los números y la talla; la unidad escrita distinta («500 ML»/«500 CC», «10X10»/«10X10 CM») es el mismo producto */
  const numerosYTalla = (t) => { const n = norm(t), tl = (n.match(/\btalla\s+([a-z]{1,4}|\d+)\b/) || [])[1] || (n.match(/\b(xs|xl|xxl|xxxl)\b/) || [])[1] || ''; return (n.match(/\d+/g) || []).map(Number).sort((x, y) => x - y).join(',') + '|' + tl; };

  const excluida = (i) => !i || i.status === 'FUSIONADO' || i.estado === 'FUSIONADO' || !!i.fusionadoEn || i.status === 'CUARENTENA';
  const bodegaDe = (i) => i.location || i.bodegaNombre || i.ubicacion || 'Bodega Central';
  const gtinsDe = (i) => {
    const s = new Set(), add = (v) => { const g = gtin14(v && typeof v === 'object' ? v.gtin14 : v); if (g) s.add(g); };
    [i.gtin, i.gtin14, i.barcode, i.codigoBarras].forEach(add);
    [i.gtins, i.gtinsPlano].forEach(a => { if (Array.isArray(a)) a.forEach(add); });
    return s;
  };
  const RAZON = { 0: 'Mismo código SAR', 1: 'Mismo ID de Mercado Público', 2: 'Mismo código de barras', 3: 'Mismo nombre', 4: 'Nombre anterior o alias', 5: 'Nombre parecido' };

  /** Puro. lista = fichas de Insumos [{id, name, codigoMP, quantity, location, …}]; q = {nombre, codigoSAR, codigoMP, gtin, gtinInsumoId, bodega}.
   *  → [{ficha, id, nombre, codigoMP, bodega, stock, nivel, razon, exacta}] ordenadas por nivel y stock (una por ficha, su mejor nivel). */
  function candidatos(lista, q) {
    q = q || {};
    const n = norm(q.nombre), c = compacto(q.nombre), med = medidas(q.nombre), mp = digitos(q.codigoMP), g = gtin14(q.gtin), bq = q.bodega ? normBod(q.bodega) : '';
    const sarQ = String(q.codigoSAR || '').trim().toUpperCase();
    const sarValido = sarQ && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(sarQ) ? sarQ : '';
    if (!n && !mp && !g && !sarValido) return [];
    const out = new Map();
    for (const i of (lista || [])) {
      if (excluida(i) || !i.id) continue;
      if (bq && normBod(bodegaDe(i)) !== bq) continue;
      const nombre = String(i.name || '');
      const ci = compacto(nombre), mi = medidas(nombre);
      const choca = !!(med && mi && med !== mi);   /* tallas/medidas distintas nunca son candidatas (ni con el mismo ID MP o código) */
      /* relación de nombres: igual (sin tildes/espacios/signos) · anterior (nombresAnteriores) · alias · parecido (≤ 6 %, mismas medidas) */
      let rel = '';
      if (c && ci === c) rel = 'igual';
      else if (c && Array.isArray(i.nombresAnteriores) && i.nombresAnteriores.some(a => compacto(a) === c)) rel = 'anterior';
      else if (c && [i.alias_principal, ...(Array.isArray(i.aliases) ? i.aliases : [])].some(a => a && compacto(a) === c)) rel = 'alias';
      else if (c && ci && mi === med && ci.slice(0, 2) === c.slice(0, 2)) { const tope = Math.max(1, Math.floor(Math.min(c.length, ci.length) * 0.06)); if (lev(c, ci, tope) <= tope) rel = 'parecido'; }
      const porNombre = rel === 'igual' || rel === 'anterior';
      let nivel = -1, exacta = false;
      const sarI = String(i.codigoSAR || '').trim().toUpperCase();
      /* Bloque 2 WMS: coincidencia prioritaria por codigoSAR oficial */
      if (sarValido && sarI === sarValido && (!choca || numerosYTalla(nombre) === numerosYTalla(q.nombre || ''))) { nivel = 0; exacta = true; }
      /* B.A.: un ID MP puede ser compartido (glucosado/fisiológico 500, nitrilo/látex): solo es exacta si además el nombre coincide o se parece */
      else if (!choca && mp.length >= 4 && digitos(i.codigoMP) === mp) { nivel = 1; exacta = porNombre || rel === 'parecido'; }
      else if (!choca && g && (gtinsDe(i).has(g) || (q.gtinInsumoId && i.id === q.gtinInsumoId))) nivel = 2;
      else if (rel === 'igual') { nivel = 3; exacta = true; }
      else if (rel === 'anterior') { nivel = 4; exacta = true; }
      else if (rel === 'alias') nivel = 4;
      else if (rel === 'parecido') nivel = 5;
      if (nivel < 0) continue;
      const prev = out.get(i.id);
      if (!prev || nivel < prev.nivel) out.set(i.id, { ficha: i, id: i.id, nombre, codigoMP: digitos(i.codigoMP), bodega: bodegaDe(i), stock: num(i.quantity), nivel, razon: RAZON[nivel] + (nivel === 1 && !exacta ? ' (otro nombre)' : ''), exacta, porNombre });
    }
    return [...out.values()].sort((a, b) => a.nivel - b.nivel || b.stock - a.stock);
  }

  /** Puro. → la ficha a usar sin preguntar (una sola coincidencia exacta) o null. */
  function automatica(cands) {
    const ex = (cands || []).filter(x => x.exacta);
    return ex.length === 1 ? ex[0] : null;
  }

  /** Puro. Código SAR oficial que hereda una ficha nueva o sin código, de otra ficha (de cualquier bodega) del MISMO producto, o ''.
   *  El ID de Mercado Público es compartido: solo vale si además el nombre coincide o se parece (el glucosado no toma el SAR del
   *  fisiológico). Primero la de igual nombre. lista = [{id, name, codigoSAR, codigoMP, …}]; q = {nombre, codigoMP}. */
  function heredarSAR(lista, q) {
    const sarDe = (i) => { const s = String((i && i.codigoSAR) || '').trim().toUpperCase(); return s && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(s) ? s : ''; };
    const c = candidatos((lista || []).filter(sarDe), { nombre: q && q.nombre, codigoMP: q && q.codigoMP }).filter(x => x.exacta), h = c.find(x => x.porNombre) || c[0];
    return h ? sarDe(h.ficha) : '';
  }

  const F = (ctx) => (ctx && ctx.f) || window.firebaseFirestore;
  const D = (ctx) => (ctx && ctx.db) || window.firebaseDb;
  /** Lee las fichas de Insumos de una bodega (por location y por bodegaNombre). */
  async function leerBodega(bodega, ctx) {
    const f = F(ctx), db = D(ctx); if (!f || !db) throw new Error('Firestore no está listo.');
    const m = new Map();
    for (const campo of ['location', 'bodegaNombre']) {
      const s = await f.getDocs(f.query(f.collection(db, 'Insumos'), f.where(campo, '==', String(bodega || '').trim())));
      s.forEach(d => { if (!m.has(d.id)) m.set(d.id, { id: d.id, ...d.data() }); });
    }
    return [...m.values()];
  }
  /** GTIN registrado (Contadores/gtin-<14>) → id de la ficha, o ''. */
  async function insumoDeGtin(g, ctx) {
    const f = F(ctx), db = D(ctx); g = gtin14(g); if (!f || !db || !g) return '';
    try { const s = await f.getDoc(f.doc(f.collection(db, 'Contadores'), 'gtin-' + g)); return s.exists() ? String(s.data().insumoId || '') : ''; } catch (e) { return ''; }
  }
  /** Async: lee la bodega destino (o usa q.lista) y devuelve las candidatas. */
  async function buscar(q, ctx) {
    q = q || {};
    const lista = Array.isArray(q.lista) ? q.lista : await leerBodega(q.bodega, ctx);
    const gtinInsumoId = q.gtinInsumoId || (q.gtin ? await insumoDeGtin(q.gtin, ctx) : '');
    return candidatos(lista, { ...q, gtinInsumoId });
  }

  /** Modal «¿Es este producto?». → Promise<{ficha} | {nueva: true, motivo} | {cancelado: true}> */
  function preguntar(q, cands) {
    return new Promise((resolve) => {
      if (typeof document === 'undefined' || !document.createElement || !document.body || !document.body.appendChild) { resolve({ cancelado: true }); return; }
      const ov = document.createElement('div');
      ov.className = 'sar-conf'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', '¿Es este producto?');
      const btn = 'min-height:44px;width:100%;text-align:left;white-space:normal;';
      ov.innerHTML = `<div class="sar-conf__c" style="text-align:left;align-items:stretch">
        <h3 class="sar-conf__t">¿Es este producto?</h3>
        <p class="sar-conf__x">Vas a ingresar <b>${esc(q.nombre)}</b>${q.bodega ? ` en <b>${esc(q.bodega)}</b>` : ''}. Ya existe${cands.length > 1 ? 'n' : ''} ${cands.length > 1 ? 'estos productos parecidos' : 'este producto parecido'}: si es el mismo, tócalo y el ingreso se suma a esa ficha.</p>
        <div class="bf-lista" style="display:flex;flex-direction:column;gap:8px;max-height:45vh;overflow:auto">
          ${cands.slice(0, 8).map((x, k) => `<button type="button" class="btn btn-outline-primary" data-k="${num(k)}" style="${esc(btn)}">
            <b>${esc(x.nombre)}</b><br><small>${x.codigoMP ? 'ID MP ' + esc(x.codigoMP) + ' · ' : ''}${esc(x.bodega)} · stock ${esc(num(x.stock).toLocaleString('es-CL'))} u. · <i>${esc(x.razon)}</i></small></button>`).join('')}
        </div>
        <div class="bf-distinto" hidden style="margin-top:10px">
          <label for="bf-motivo" style="font-weight:600;display:block;margin-bottom:4px">¿Por qué es un producto distinto?</label>
          <textarea id="bf-motivo" class="form-control" rows="3" maxlength="300" placeholder="Ej.: otra concentración, otra presentación, otro fabricante (al menos ${num(MOTIVO_MIN)} caracteres)"></textarea>
        </div>
        <div class="sar-conf__b sar-conf__b--3">
          <button type="button" class="btn btn-secondary" data-a="cancelar" style="min-height:44px">Cancelar</button>
          <button type="button" class="btn btn-warning" data-a="distinto" style="min-height:44px">Es un producto distinto</button>
          <button type="button" class="btn btn-danger" data-a="crear" hidden disabled style="min-height:44px">Crear producto nuevo</button>
        </div></div>`;
      const fin = (r) => { document.removeEventListener('keydown', tecla, true); ov.remove(); resolve(r); };
      const tecla = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fin({ cancelado: true }); } };
      const txt = ov.querySelector('#bf-motivo'), crear = ov.querySelector('[data-a="crear"]');
      txt.addEventListener('input', () => { crear.disabled = String(txt.value || '').trim().length < MOTIVO_MIN; });
      ov.addEventListener('click', (e) => {
        const b = e.target && e.target.closest ? e.target.closest('button') : null; if (!b) return;
        if (b.dataset.k != null) return fin({ ficha: cands[Number(b.dataset.k)].ficha });
        if (b.dataset.a === 'cancelar') return fin({ cancelado: true });
        if (b.dataset.a === 'distinto') { ov.querySelector('.bf-distinto').hidden = false; b.hidden = true; crear.hidden = false; txt.focus(); return; }
        if (b.dataset.a === 'crear') { const m = String(txt.value || '').trim(); if (m.length >= MOTIVO_MIN) fin({ nueva: true, motivo: m.slice(0, 300) }); }
      });
      document.addEventListener('keydown', tecla, true);
      document.body.appendChild(ov);
      const b0 = ov.querySelector('[data-k="0"]'); if (b0) b0.focus();
    });
  }

  /** Decide la ficha antes de crear una nueva. q = {lista?, nombre, codigoMP, gtin, bodega, interactivo (por defecto true), confirmarNombre}.
   *  → {ficha, auto} | {nueva: true, motivo, candidatos} | {cancelado: true}
   *  Sin candidatas: nueva sin motivo. confirmarNombre: si la automática tiene otro nombre, se pregunta (no se cambia el nombre en silencio).
   *  Sin pantalla (cola sin conexión, B.A.): solo una ficha con el mismo nombre o nombre anterior; si hay más de una, o solo coincide el
   *  ID MP o el código, ficha nueva (no se adivina). */
  async function resolver(q, ctx) {
    q = q || {};
    const cands = await buscar(q, ctx);
    if (!cands.length) return { nueva: true, motivo: '', candidatos: 0 };
    if (q.interactivo === false) { const pn = cands.filter(x => x.porNombre); return pn.length === 1 ? { ficha: pn[0].ficha, auto: true } : { nueva: true, motivo: '', candidatos: cands.length }; }
    const a = automatica(cands);
    if (a && !(q.confirmarNombre && compacto(a.nombre) !== compacto(q.nombre))) return { ficha: a.ficha, auto: true };
    const r = await api.preguntar(q, cands);   /* api.preguntar: reemplazable en pruebas */
    return r.nueva ? { ...r, candidatos: cands.length } : r;
  }

  /** Id libre para una ficha nueva: base, base__2, base__3… Salta el id que ya existe con otro nombre, en cuarentena o fusionado y,
   *  si la persona dijo «Es un producto distinto» (distinto = true), cualquier id que ya exista. leer(id) → datos o null (puede ser async). */
  async function idLibre(base, leer, nombre, distinto) {
    let id = base;
    for (let n = 2; n < 50; n++) {
      const d = await leer(id);
      if (!d || (!distinto && !excluida(d) && compacto(d.name) === compacto(nombre))) return id;
      id = `${base}__${n}`;
    }
    return id;
  }

  const api = { norm, compacto, medidas, excluida, candidatos, automatica, heredarSAR, leerBodega, buscar, resolver, preguntar, idLibre, MOTIVO_MIN };
  window.SAR_BuscarFicha = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
