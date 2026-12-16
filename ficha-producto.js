/* ==========================================================================
   FICHA DE PRODUCTO (v21.190)
   Clic en un producto del Catálogo: foto, stock total, stock por bodega/estante/lote/vencimiento,
   cuándo y cómo ingresó, último movimiento y los movimientos recientes (Historial_Movimientos).
   v21.306 (4.339): «Llegadas por lote» = cuándo llegó cada lote y con qué OC (primer movimiento de llegada del lote, o la etiqueta
   BUL si no hay movimiento); la OC abre la orden en Seguimiento de OC cuando existe. Primer y último ingreso muestran su OC.
   Se abre desde el Catálogo y desde Existencias (botón «Detalle del producto»).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v) || 0;
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const soloDig = (t) => String(t || '').replace(/\D/g, '');
  const TIPOS = { REGULARIZACION: 'Regularización de stock', ANULACION_REGULARIZACION: 'Anulación de regularización', INGRESO_PROVEEDOR: 'Ingreso de proveedor', INGRESO_PRESTAMO: 'Préstamo recibido de otro centro', INGRESO_DONACION: 'Ingreso por donación', INGRESO_INVENTARIO: 'Ingreso de inventario', RECEPCION_OC: 'Recepción de orden', INGRESO: 'Ingreso', EGRESO: 'Salida', SALIDA: 'Salida', TRASPASO: 'Traspaso', traspaso: 'Traspaso', TRANSFERENCIA: 'Transferencia', AJUSTE: 'Ajuste', ACTA_ENTREGA: 'Acta de entrega', ENTREGA_ACTA: 'Acta de entrega', PRESTAMO_OTORGADO: 'Prestado a otro centro', RETORNO_PRESTAMO: 'Devolución de préstamo otorgado', TRANSITORIA_FALTANTE: 'Usado (inventario de bodega de uso)', SALIDA_SOLICITUD: 'Entrega por solicitud', CUADRE_SOBREGIRO: 'Cuadre de sobregiro', MERMA: 'Merma', REASIGNA_LOTE: 'Lote reasignado' };
  const tipoTxt = (t) => TIPOS[t] || String(t || '—').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
  const esIngreso = (t) => /INGRESO|RECEP/i.test(String(t || ''));

  // ---------------- lógica pura ----------------
  /** Fecha de un movimiento (Timestamp de Firestore, Date, número o texto) → Date | null. */
  function fechaDe(v) { if (!v) return null; if (typeof v.toDate === 'function') return v.toDate(); if (typeof v.seconds === 'number') return new Date(v.seconds * 1000); const d = new Date(v); return isNaN(d) ? null : d; }
  /** Filas de stock por bodega · estante · lote · vencimiento, ordenadas por vencimiento (lo que vence antes, primero). */
  function filasStock(docs) {
    const out = [];
    (docs || []).forEach(d => {
      const lotes = (d.batches || []).filter(b => num(b.quantity) > 0);
      if (lotes.length) lotes.forEach(b => out.push({ bodega: d.location || 'Sin bodega', estante: d.ubicacionEstante || '', lote: b.batch || 'S/L', vence: b.expirationDate || '', cantidad: num(b.quantity), id: d.id }));
      else if (num(d.quantity) > 0) out.push({ bodega: d.location || 'Sin bodega', estante: d.ubicacionEstante || '', lote: 'S/L', vence: '', cantidad: num(d.quantity), id: d.id });
    });
    return out.sort((a, b) => (a.vence || '9999').localeCompare(b.vence || '9999') || a.bodega.localeCompare(b.bodega));
  }
  /** Resumen de movimientos: primer ingreso, último ingreso, último movimiento (lista ya ordenada del más nuevo al más viejo). */
  function resumenMovs(movs) {
    /* 4.339: con existencias-busqueda.js cargado, «ingreso» = llegada real (no correcciones ni anulaciones de recepción) */
    const E = window.SAR_ExistBusq, ing = movs.filter(m => E ? E.esLlegada(m) : esIngreso(m.type));
    return { primerIngreso: ing[ing.length - 1] || null, ultimoIngreso: ing[0] || null, ultimo: movs[0] || null };
  }
  /** ¿Este documento de Insumos es el mismo producto? por código MP o por nombre. */
  const coincide = (d, nombre, codigo) => (soloDig(codigo) && soloDig(d.codigoMP || d.code) === soloDig(codigo)) || norm(d.name) === norm(nombre);

  // ---------------- fotos del producto (v21.199) ----------------
  // Foto principal (caja/envase) en `imagen`; fotos extra de cómo es el producto (p. ej. el catéter fuera de la caja) en `fotosExtra`.
  const slugF = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  function reducir(file, max, q) {
    return new Promise((ok, mal) => { const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', q || 0.72)); };
      img.onerror = () => { URL.revokeObjectURL(url); mal(new Error('No se pudo leer la imagen.')); }; img.src = url; });
  }
  /** Documento del catálogo de este producto (por código, nombre de inventario o descripción); si no existe, el id que tendría. */
  async function docCatalogo(nombre, codigo) {
    const f = fs(), col = f.collection(db(), 'Catalogo_Productos');
    for (const [campo, v] of [['codigoMP', codigo], ['insumoName', nombre], ['descripcion', nombre]]) { if (!v) continue; try { const sn = await f.getDocs(f.query(col, f.where(campo, '==', campo === 'codigoMP' ? String(v) : v), f.limit(1))); if (!sn.empty) return { id: sn.docs[0].id, data: sn.docs[0].data(), existe: true }; } catch (e) { /* sigue */ } }
    return { id: slugF(String(codigo || nombre)).slice(0, 120), data: {}, existe: false };
  }
  async function guardarCat(cat, nombre, codigo, cambios) {
    const f = fs(), base = cat.existe ? {} : { descripcion: nombre, descripcion_lower: String(nombre).toLowerCase(), insumoName: nombre, ...(codigo ? { codigoMP: String(codigo) } : {}), sinOrden: true };
    await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), cat.id), { ...base, ...cambios, actualizado: f.serverTimestamp() }, { merge: true });
    cat.existe = true; cat.data = { ...cat.data, ...base, ...cambios };
    if (window.SAR_Imagenes) await window.SAR_Imagenes.cargar(true).catch(() => {});
    if (window.SAR_CatalogoVista) window.SAR_CatalogoVista.recargar();
  }
  function pintarFotos(el, cat, nombre, codigo) {
    /* v21.241: una ficha guardada por v21.240 (fotos al revés o como texto) se pasa primero al modelo de la casa, sin perder fotos */
    if (cat.existe && window.SAR_FotosTel && window.SAR_FotosTel.porMigrar && window.SAR_FotosTel.porMigrar(cat.data)) { el.innerHTML = '<p class="fp-v">Ordenando las fotos…</p>'; window.SAR_FotosTel.migrarFicha(cat.id, cat.data).then(nd => { cat.data = nd; pintarFotos(el, cat, nombre, codigo); }).catch(() => { el.innerHTML = '<p class="fp-v">No se pudieron ordenar las fotos de este producto. Vuelve a abrirlo con internet.</p>'; }); return; }
    const d = cat.data || {}, IM = window.SAR_Imagenes, extras = Array.isArray(d.fotosExtra) ? d.fotosExtra : [];
    const prin = d.imagen ? `<img src="${esc(d.imagen)}" alt="">` : (d.fotoEstado !== 'descartada' && d.imagenMP && IM ? `<img src="${esc(IM.urlMP(d.imagenMP, 400))}" alt="" referrerpolicy="no-referrer">` : (d.fotoEstado !== 'descartada' && d.imagenWeb ? `<img src="${esc(d.imagenWeb)}" alt="">` : ''));
    el.innerHTML = `<div class="fp-fotos">
        <figure class="fp-foto">${prin ? `<span class="prod-img prod-img--g${!d.imagen && d.fotoEstado === 'por_confirmar' ? ' prod-img--pend' : ''}" data-img-name="${esc(nombre)}">${prin}</span>` : '<span class="fp-vacia"><i class="ph-bold ph-image"></i></span>'}<figcaption>Caja / envase${!d.imagen && d.fotoEstado === 'por_confirmar' ? ' · <b>por confirmar</b>' : d.imagen ? ' · foto propia' : ''}</figcaption></figure>
        ${extras.map((x, i) => `<figure class="fp-foto"><span class="prod-img prod-img--g${x.porConfirmar ? ' prod-img--pend' : ''}" data-img-name="${esc(nombre)}"><img src="${esc(typeof x === 'string' ? x : x.img)}" alt="${esc(x.tipo || 'foto')}"></span><figcaption>${esc(x.tipo === 'producto' ? 'Cómo es el producto' : x.tipo)}${x.porConfirmar ? ' · <b>por confirmar</b> <button type="button" class="fp-ok" data-pc="' + i + '" aria-label="Es correcta">✔</button>' : ''} <button type="button" class="fp-quitar" data-q="${i}" aria-label="${x.porConfirmar ? 'No es: quitar' : 'Quitar foto'}">✕</button></figcaption></figure>`).join('')}
        ${extras.some(x => x.tipo === 'producto') ? '' : '<figure class="fp-foto"><span class="fp-vacia"><i class="ph-bold ph-package"></i></span><figcaption>Cómo es el producto · falta</figcaption></figure>'}
      </div>
      <div class="fp-facc">
        <label class="btn btn-primary btn-sm"><input type="file" accept="image/*" capture="environment" hidden data-f="caja"><i class="ph-bold ph-camera"></i> ${prin ? 'Cambiar foto de la caja' : 'Foto de la caja'}</label>
        <label class="btn btn-primary btn-sm"><input type="file" accept="image/*" capture="environment" hidden data-f="producto"><i class="ph-bold ph-camera"></i> ${extras.length ? 'Otra foto del producto' : 'Foto del producto (cómo es)'}</label>
        <button type="button" class="btn btn-secondary btn-sm" data-buscar="1"><i class="ph-bold ph-magnifying-glass"></i> Buscar en internet</button>
        ${!d.imagen && d.fotoEstado === 'por_confirmar' ? '<button type="button" class="btn btn-secondary btn-sm" data-conf="1">✔ Es correcta</button><button type="button" class="btn btn-secondary btn-sm" data-desc="1">✖ No es</button>' : ''}
      </div><div class="fp-cand"></div>`;
    const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); }, rehacer = () => pintarFotos(el, cat, nombre, codigo);
    el.querySelectorAll('input[data-f]').forEach(inp => inp.addEventListener('change', async () => {
      const file = inp.files && inp.files[0]; if (!file) return;
      try {
        if (inp.dataset.f === 'caja') await guardarCat(cat, nombre, codigo, { imagen: await reducir(file, 320, 0.75) });
        else { if (extras.length >= 4) { toast('Fotos', 'Máximo 4 fotos extra: quita una antes.', 'warning'); return; } await guardarCat(cat, nombre, codigo, { fotosExtra: extras.concat([{ tipo: 'producto', img: await reducir(file, 640, 0.7), por: (window.firebaseAuth && window.firebaseAuth.currentUser || {}).email || '', en: new Date().toISOString() }]) }); }
        rehacer(); if (window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: 'Foto guardada', texto: esc(nombre) });
      } catch (e) { toast('No se guardó la foto', e.message || String(e), 'error'); }
    }));
    el.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', async () => { const x = extras[+b.dataset.q]; if (!x.porConfirmar && !confirm('¿Quitar esta foto?')) return; const l = extras.slice(); l.splice(+b.dataset.q, 1);
      await guardarCat(cat, nombre, codigo, { fotosExtra: l, ...(x.porConfirmar && !l.some(y => y.tipo === 'producto') ? { fotoProdDescartada: true } : {}) }).catch(e => toast('No se pudo', e.message, 'error')); rehacer(); }));
    el.querySelectorAll('[data-pc]').forEach(b => b.addEventListener('click', async () => { const l = extras.map((x, i) => i === +b.dataset.pc ? { ...x, porConfirmar: false } : x); await guardarCat(cat, nombre, codigo, { fotosExtra: l }).catch(e => toast('No se pudo', e.message, 'error')); rehacer(); }));
    const bc = el.querySelector('[data-conf]'), bd = el.querySelector('[data-desc]');
    if (bc) bc.onclick = async () => { await guardarCat(cat, nombre, codigo, { fotoEstado: 'confirmada' }); rehacer(); };
    if (bd) bd.onclick = async () => { await guardarCat(cat, nombre, codigo, { fotoEstado: 'descartada' }); rehacer(); };
    const bb = el.querySelector('[data-buscar]'); if (bb) bb.onclick = async () => {
      const cand = el.querySelector('.fp-cand'); bb.disabled = true; cand.innerHTML = '<p class="fp-v">Buscando en la tienda de Convenio Marco y en internet (la caja y el producto)… puede tardar 20–40 s.</p>';
      const google = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(nombre)}`;
      // «el producto en sí»: la descripción sin palabras de envase (caja, unidades, x100…)
      const qProd = String(nombre).replace(/\b(caja|cajas|unidad(es)?|und|uds?|envase|frasco|paquete|bolsa|display|blister|sobre)\b/gi, ' ').replace(/\bx\s*\d+\b/gi, ' ').replace(/\s+/g, ' ').trim();
      let cfg = {}, cm = null, web = {}, errWeb = '';
      try { const f = fs(), cs = await f.getDoc(f.doc(f.collection(db(), 'Config_Correo'), 'principal')); cfg = cs.exists() ? cs.data() : {}; } catch (e) { /* sin config */ }
      await Promise.all([
        (async () => { try { if (codigo && IM) { const x = await IM.buscarFoto(codigo, cfg); if (x && x.archivo) cm = { archivo: x.archivo, titulo: 'Convenio Marco · mismo código' }; } if (!cm && IM) { const x = await IM.buscarPorDescripcion(nombre, cfg); if (x && x.archivo) cm = { archivo: x.archivo, titulo: 'Convenio Marco · ' + (x.titulo || '') }; } } catch (e) { /* sin resultado */ } })(),
        (async () => { try { web = await IM.buscarWeb([{ k: 'caja', q: nombre + ' caja', n: 6 }, { k: 'prod', q: qProd, n: 6 }], cfg); } catch (e) { errWeb = e.message; } })()
      ]);
      bb.disabled = false;
      const opciones = []; if (cm) opciones.push({ src: IM.urlMP(cm.archivo, 300), titulo: cm.titulo, mp: cm.archivo, grupo: 'caja' });
      (web.caja || []).forEach(x => opciones.push({ src: x.data, titulo: x.titulo, grupo: 'caja' })); (web.prod || []).forEach(x => opciones.push({ src: x.data, titulo: x.titulo, grupo: 'prod' }));
      const grid = (g) => opciones.map((o, i) => o.grupo === g ? `<button type="button" class="fp-op" data-op="${i}" title="${esc(o.titulo)}"><img src="${esc(o.src)}" alt="" referrerpolicy="no-referrer"></button>` : '').join('');
      cand.innerHTML = opciones.length
        ? `<p class="fp-v">Toca una foto y elige si es la <b>caja</b> o el <b>producto</b>. Si ninguna sirve, sácale foto con los botones de arriba.</p>
           ${grid('caja') ? `<h4 class="fp-sub">Caja / envase</h4><div class="fp-ops">${grid('caja')}</div>` : ''}${grid('prod') ? `<h4 class="fp-sub">El producto</h4><div class="fp-ops">${grid('prod')}</div>` : ''}
           <div class="fp-elegir" hidden><img alt=""><div><small></small><div class="fp-facc"><button type="button" class="btn btn-primary btn-sm" data-como="caja">Usar como caja</button><button type="button" class="btn btn-primary btn-sm" data-como="producto">Usar como producto</button></div></div></div>
           <p class="fp-v"><a target="_blank" rel="noopener" href="${google}">Ver más en Google Imágenes</a></p>`
        : `<p class="fp-v">${errWeb === 'SCRIPT_ANTIGUO' || /buscarWeb|token/.test(errWeb) ? 'Para buscar en internet falta actualizar el script (Configurar correo → copiar código nuevo → nueva implementación). ' : 'No encontré fotos. '}Sácale una foto a la caja y al producto con los botones de arriba, o búscala en <a target="_blank" rel="noopener" href="${google}">Google Imágenes</a>.</p>`;
      let sel = null; const panel = cand.querySelector('.fp-elegir');
      cand.querySelectorAll('[data-op]').forEach(b => b.onclick = () => { sel = opciones[+b.dataset.op]; cand.querySelectorAll('.fp-op').forEach(x => x.classList.toggle('on', x === b)); panel.hidden = false; panel.querySelector('img').src = sel.src; panel.querySelector('small').textContent = sel.titulo || ''; });
      cand.querySelectorAll('[data-como]').forEach(b => b.onclick = async () => {
        if (!sel) return; b.disabled = true;
        try {
          if (b.dataset.como === 'caja') await guardarCat(cat, nombre, codigo, sel.mp ? { imagenMP: sel.mp, fotoEstado: 'confirmada', imagen: '', fotoTitulo: sel.titulo || '' } : { imagen: await reducir(await (await fetch(sel.src)).blob(), 320, 0.75), fotoEstado: 'confirmada', fotoFuente: 'internet', fotoTitulo: sel.titulo || '' });
          else { if (extras.length >= 4) { toast('Fotos', 'Máximo 4 fotos del producto: quita una antes.', 'warning'); b.disabled = false; return; } const blob = sel.mp ? null : await (await fetch(sel.src)).blob(); if (!blob) { toast('Fotos', 'Esa foto es de la tienda: úsala como caja.', 'info'); b.disabled = false; return; } await guardarCat(cat, nombre, codigo, { fotosExtra: extras.concat([{ tipo: 'producto', img: await reducir(blob, 640, 0.7), fuente: 'internet', por: (window.firebaseAuth && window.firebaseAuth.currentUser || {}).email || '', en: new Date().toISOString() }]) }); }
          rehacer(); if (window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: 'Foto guardada', texto: esc(nombre) });
        } catch (e) { toast('No se guardó la foto', e.message || String(e), 'error'); b.disabled = false; }
      });
    };
    if (IM) IM.rellenar(el);
  }

  // ---------------- pantalla ----------------
  const fmtF = (d) => d ? d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '—';
  const fmtV = (v) => { if (!v) return '—'; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v); return m ? `${m[3]}-${m[2]}-${m[1]}` : esc(v); };
  const venceClase = (v) => { if (!v) return ''; const d = new Date(v), dias = (d - new Date()) / 864e5; return dias < 0 ? 'fp-venc' : dias < 90 ? 'fp-prox' : ''; };
  const comoTxt = (m) => [tipoTxt(m.type), m.document, m.provider ? 'Proveedor ' + m.provider : '', m.origin && !/^Inventario inicial$/i.test(m.origin) ? 'desde ' + m.origin : ''].filter(Boolean).map(esc).join(' · ');

  // ---------------- llegadas y OC (4.339) ----------------
  const EB = () => window.SAR_ExistBusq;
  /** N° de OC como enlace (si se conoce el id en Seguimiento de OC) o como texto que se resuelve después. Todo escapado. */
  const ocHTML = (oc, ocId) => ocId
    ? `<button type="button" class="fp-oc-link" data-ocid="${esc(ocId)}" data-ocnum="${esc(oc)}" title="Abrir la OC ${esc(oc)} en Seguimiento de OC">${esc(oc)}</button>`
    : `<span class="fp-oc" data-ocnum="${esc(oc)}">${esc(oc)}</span>`;
  /** «OC …» / «Sin OC (motivo)» / «OC —» de un movimiento de ingreso. */
  function ocDeIngresoHTML(m) {
    const E = EB(); if (!E || !m) return '';
    if (!E.esLlegada(m)) return '';
    const o = E.ocDeMov(m);
    if (o.oc) return `<small class="fp-oc-l">OC ${ocHTML(o.oc, m.ocId || '')}</small>`;
    const por = E.origenSinOC(m);
    return `<small class="fp-oc-l">${por ? 'Sin OC (' + esc(por) + ')' : 'OC —'}${o.doc ? ' · doc. ' + esc(o.doc) : ''}</small>`;
  }
  /** Una línea de «Llegadas por lote». */
  function llegadaHTML(x) {
    const E = EB(), partes = [];
    if (x.fecha) partes.push(`Llegó el <b>${esc(E.fmtDia(x.fecha))}</b>`); else partes.push(x.fuente === 'ninguna' ? 'Sin registro de llegada' : 'Fecha de llegada sin registro');
    if (x.oc) partes.push(`OC ${ocHTML(x.oc, x.ocId)}${x.ocDesde === 'etiqueta' || x.fuente === 'bulto' ? ' <small>(según etiqueta BUL)</small>' : ''}`);
    else if (x.fuente !== 'ninguna') partes.push(x.origen ? `Sin OC (${esc(x.origen)})` : 'OC —');
    if (x.proveedor) partes.push((/^proveedor\b/i.test(x.proveedor) ? '' : 'Proveedor ') + esc(x.proveedor));
    if (num(x.cantidad) > 0) partes.push(`${num(x.cantidad).toLocaleString('es-CL')} u.`);
    const otras = (x.otrasOC || []).length ? `<small class="fp-lleg-otras">Volvió a llegar con: ${x.otrasOC.map(o => ocHTML(o, '')).join(', ')}</small>` : '';
    return `<li><div class="fp-lleg-cab"><b>Lote ${esc(x.lote || 'S/L')}</b><span class="fp-lleg-st${num(x.enStock) > 0 ? '' : ' fp-lleg-st--0'}">${num(x.enStock) > 0 ? num(x.enStock).toLocaleString('es-CL') + ' u. en stock' : 'sin stock hoy'}</span></div><div class="fp-lleg-det">${partes.join(' · ')}</div>${otras}</li>`;
  }
  /** Los N° de OC que quedaron como texto pasan a enlace si la OC está en Seguimiento de OC (consulta exacta por N°). */
  async function enlazarOCs(cuerpo) {
    const E = EB(); if (!E || !cuerpo) return;
    const nums = [...new Set([...cuerpo.querySelectorAll('.fp-oc[data-ocnum]')].map(x => x.dataset.ocnum))].slice(0, 8);
    for (const n of nums) {
      const id = await E.idDeOC(n); if (!id) continue;
      cuerpo.querySelectorAll('.fp-oc[data-ocnum]').forEach(sp => { if (sp.dataset.ocnum !== n) return; const t = document.createElement('template'); t.innerHTML = ocHTML(n, id); sp.replaceWith(t.content.firstChild); });
    }
  }

  async function abrir(p, opc) {
    const o = opc || {}, nombre = p.nombre || p.descripcion || '', codigo = p.codigo || p.codigoMP || '';
    const lista = Array.isArray(o.lista) ? o.lista : null, idx = Number.isInteger(o.idx) ? o.idx : -1;
    document.querySelectorAll('.fp-ov').forEach(x => x.remove());
    const ov = document.createElement('div'); ov.className = 'fp-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Ficha de ' + nombre);
    if (o.sinAnim) ov.classList.add('fp-ov--quieto');
    ov.innerHTML = `<div class="fp-c">${lista ? `<div class="fp-nav"><small>${idx + 1} de ${lista.length} · ↑ ↓ recorre · Esc cierra</small><button type="button" class="si-pnav" data-fnav="-1" aria-label="Anterior"${idx <= 0 ? ' disabled' : ''}>▲</button><button type="button" class="si-pnav" data-fnav="1" aria-label="Siguiente"${idx >= lista.length - 1 ? ' disabled' : ''}>▼</button></div>` : ''}<button type="button" class="fp-x" aria-label="Cerrar">×</button><div class="fp-body">${window.SAR_Progreso ? window.SAR_Progreso.cargando('Buscando stock, lotes y movimientos…') : 'Cargando…'}</div></div>`;
    const cerrar = () => { ov.remove(); document.removeEventListener('keydown', tecla, true); };
    const ir = (d) => { const j = idx + d; if (!lista || j < 0 || j >= lista.length) return; cerrar(); abrir(lista[j], { lista, idx: j, sinAnim: true }); };
    const tecla = (e) => { if (document.querySelector('.prod-zoom') || /INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '')) return; if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } else if (lista && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); e.stopPropagation(); ir(e.key === 'ArrowDown' ? 1 : -1); } };
    ov.addEventListener('click', (e) => { const n = e.target.closest('[data-fnav]'); if (n) { ir(+n.dataset.fnav); return; }
      const oc = e.target.closest('[data-ocid]'); if (oc && EB()) { cerrar(); EB().abrirOC(oc.dataset.ocid); return; }   /* 4.339: la OC se abre en Seguimiento de OC */
      if (e.target === ov || e.target.closest('.fp-x')) cerrar(); });
    document.addEventListener('keydown', tecla, true); document.body.appendChild(ov);
    const cuerpo = ov.querySelector('.fp-body'), f = fs();
    try {
      const sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(5000))), docs = [];
      sn.forEach(d => { const x = { id: d.id, ...d.data() }; if (coincide(x, nombre, codigo)) docs.push(x); });
      const nombres = [...new Set([nombre, ...docs.map(d => d.name), ...docs.flatMap(d => Array.isArray(d.nombresAnteriores) ? d.nombresAnteriores : []) /* 4.357 */].filter(Boolean))].slice(0, 6), movs = [], vistos = new Set();
      const sumar = (hs) => hs.forEach(d => { if (vistos.has(d.id)) return; vistos.add(d.id); const m = d.data(); if (m.sinEfectoStock) return; movs.push({ ...m, _f: fechaDe(m.date || m.timestamp || m.fecha) }); });
      for (const n of nombres) { sumar(await f.getDocs(f.query(f.collection(db(), 'Historial_Movimientos'), f.where('insumoName', '==', n), f.limit(300)))); }
      /* 4.339: las llegadas aparte (un producto con mucho movimiento puede tener su primer ingreso fuera de los 300 de arriba) */
      const TL = EB() ? EB().TIPOS_LLEGADA : null, bultos = [];
      if (TL) for (const n of nombres) {
        try { sumar(await f.getDocs(f.query(f.collection(db(), 'Historial_Movimientos'), f.where('insumoName', '==', n), f.where('type', 'in', TL), f.limit(300)))); } catch (e) { /* sin índice o sin permiso: quedan los de arriba */ }
        try { const bs = await f.getDocs(f.query(f.collection(db(), 'Contadores'), f.where('nombre', '==', n), f.limit(200))); bs.forEach(d => { const b = d.data(); if (b && b.tipo === 'bulto') bultos.push(b); }); } catch (e) { /* sin etiquetas */ }
      }
      movs.sort((a, b) => (b._f || 0) - (a._f || 0));
      const filas = filasStock(docs), total = docs.reduce((t, d) => t + num(d.quantity), 0), r = resumenMovs(movs);
      /* 4.344: ubicación por ficha + lote (Asignaciones_Ubicacion, desde «Ubicar») */
      const asg = window.SAR_Ubicar && window.SAR_Ubicar.asignacionesDe ? await window.SAR_Ubicar.asignacionesDe(docs.map(d => d.id)).catch(() => new Map()) : new Map();
      const ubicTxt = (x) => (asg.get(x.id) || []).filter(a => String(a.lote || 'S/L').toUpperCase() === String(x.lote || 'S/L').toUpperCase()).map(a => `${a.codigo} (${a.ruta || ''}) · ${num(a.cantidad)}`).join(' / ');
      /* 4.355: «ubicado sin respaldo»: lo ubicado de un lote supera su stock en esa bodega (solo aviso; no se corrige solo) */
      const sinResp = window.SAR_Ubicar && window.SAR_Ubicar.sinRespaldo ? docs.flatMap(d => window.SAR_Ubicar.sinRespaldo(d, asg.get(d.id) || []).map(x => ({ ...x, bodega: d.location || '' }))) : [];
      const lleg = EB() ? EB().llegadasPorLote(movs, filas, { bultos }) : [];
      const porBod = {}; filas.forEach(x => { porBod[x.bodega] = (porBod[x.bodega] || 0) + x.cantidad; });
      const BR = window.SAR_BodegaRecepcion;
      if (BR && typeof BR.cargarBodegas === 'function') await BR.cargarBodegas().catch(() => {});
      const bannersRec = BR ? Object.keys(porBod).map(b => BR.bannerHtml(b, { compacto: true, conAccionConsolidar: false })).filter(Boolean).join('') : '';
      const cat = (docs.find(d => d.category && d.category !== 'General') || docs[0] || {}).category || '';
      cuerpo.innerHTML = `<div class="fp-cab">${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(nombre, { codigo, grande: true }) : ''}<div><h2 class="fp-t">${esc(nombre)}</h2><p class="fp-s">${codigo ? 'Cód. MP ' + esc(codigo) + ' · ' : ''}${cat ? esc(cat) + ' · ' : ''}${docs.length} registro(s) en inventario</p>
          <div class="fp-kpis"><div><b>${total.toLocaleString('es-CL')}</b><span>unidades en stock</span></div><div><b>${Object.keys(porBod).length}</b><span>bodega(s)</span></div><div><b>${filas.length ? fmtV(filas[0].vence) : '—'}</b><span>próximo vencimiento</span></div></div></div></div>
        <h3 class="fp-h">Fotos</h3><div id="fp-fotos-c"><p class="fp-v">Cargando fotos…</p></div>
        <h3 class="fp-h">Dónde está y por lote</h3>
        ${bannersRec}<!-- guardian-ok: bannersRec escapado en SAR_BodegaRecepcion -->
        ${sinResp.length ? `<div class="fp-alerta" role="status">${sinResp.map(x => `<p class="fp-v"><i class="ph-bold ph-warning" aria-hidden="true"></i> <b>Ubicado sin respaldo</b> · ${esc(x.bodega)}, lote ${esc(x.lote)}: ubicadas ${esc(x.asignado)} u. (${esc(x.ubicaciones.join(', '))}) y el stock tiene ${esc(x.stock)}. Revisa el stock o recuenta la ubicación.</p>`).join('')}</div>` : ''}
        ${filas.length ? `<div class="fp-tw"><table class="fp-tb"><thead><tr><th>Bodega</th><th>Ubicación</th><th>Lote</th><th>Vence</th><th>Cantidad</th></tr></thead><tbody>${filas.map(x => `<tr><td>${esc(x.bodega)}${BR ? BR.badgeHtml(x.bodega, { corto: true }) : ''}</td><td>${esc(x.estante || ubicTxt(x) || '—')}</td><td>${esc(x.lote)}</td><td class="${venceClase(x.vence)}">${fmtV(x.vence)}</td><td><b>${x.cantidad.toLocaleString('es-CL')}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="fp-v">Sin stock en ninguna bodega.</p>'}<!-- guardian-ok: venceClase/fmtV dan clase y fecha fijas; cantidad es número; badgeHtml escapa -->
        ${EB() ? `<h3 class="fp-h">Llegadas por lote</h3>${lleg.length ? `<ul class="fp-lleg">${lleg.map(llegadaHTML).join('')}</ul><p class="fp-v">Fecha y OC del primer ingreso de cada lote. Los ingresos antiguos sin N° de OC muestran «—».</p>` : '<p class="fp-v">Sin lotes ni ingresos registrados.</p>'}` : ''}<!-- guardian-ok: llegadaHTML/ocDeIngresoHTML escapan cada dato; fmtF da una fecha -->
        <h3 class="fp-h">Ingresos y movimientos</h3>
        <div class="fp-res">
          <div><span>Primer ingreso</span><b>${r.primerIngreso ? fmtF(r.primerIngreso._f) : '—'}</b><small>${r.primerIngreso ? comoTxt(r.primerIngreso) + ' · ' + num(r.primerIngreso.quantity) + ' u.' : 'Sin registro de ingreso'}</small>${ocDeIngresoHTML(r.primerIngreso)}</div><!-- guardian-ok: llegadaHTML/ocDeIngresoHTML escapan cada dato; fmtF da una fecha -->
          <div><span>Último ingreso</span><b>${r.ultimoIngreso ? fmtF(r.ultimoIngreso._f) : '—'}</b><small>${r.ultimoIngreso ? comoTxt(r.ultimoIngreso) + ' · ' + num(r.ultimoIngreso.quantity) + ' u.' : ''}</small>${ocDeIngresoHTML(r.ultimoIngreso)}</div><!-- guardian-ok: llegadaHTML/ocDeIngresoHTML escapan cada dato; fmtF da una fecha -->
          <div><span>Último movimiento</span><b>${r.ultimo ? fmtF(r.ultimo._f) : '—'}</b><small>${r.ultimo ? comoTxt(r.ultimo) + ' · ' + num(r.ultimo.quantity) + ' u.' + (r.ultimo.user ? ' · ' + esc(r.ultimo.user) : '') : 'Sin movimientos'}</small></div>
        </div>
        ${movs.length ? `<div class="fp-tw"><table class="fp-tb"><thead><tr><th>Fecha</th><th>Movimiento</th><th>Cant.</th><th>Lote</th><th>Desde → hacia</th><th>Documento</th><th>OC</th><th>Usuario</th></tr></thead><tbody>${movs.slice(0, 25).map(m => `<tr><td>${fmtF(m._f)}</td><td>${esc(tipoTxt(m.type))}</td><td>${num(m.quantity)}</td><td>${esc(m.batch || '—')}</td><td>${esc([m.origin, m.destination || m.dest].filter(Boolean).join(' → ') || '—')}</td><td>${esc(m.document || m.actaId || '—')}</td><td>${EB() && EB().ocDeMov(m).oc ? ocHTML(EB().ocDeMov(m).oc, m.ocId || '') : '—'}</td><td>${esc(m.user || '—')}</td></tr>`).join('')}</tbody></table></div>${movs.length > 25 ? `<p class="fp-v">Mostrando los 25 más recientes de ${movs.length}. El detalle completo está en Historial.</p>` : ''}` : '<p class="fp-v">Sin movimientos registrados.</p>'}`;   /* guardian-ok: ocHTML escapa; fmtF y num son fechas y números */
      if (window.SAR_Imagenes) window.SAR_Imagenes.rellenar(cuerpo);
      enlazarOCs(cuerpo).catch(() => { /* las OC quedan como texto */ });
      const fc = cuerpo.querySelector('#fp-fotos-c'); if (fc) docCatalogo(nombre, codigo).then(cat => pintarFotos(fc, cat, nombre, codigo)).catch(() => { fc.innerHTML = '<p class="fp-v">No se pudieron leer las fotos.</p>'; });
    } catch (e) { cuerpo.innerHTML = `<p class="fp-v">No pude leer la información (${esc(e.message || e)}).</p>`; }
  }

  window.SAR_Ficha = { abrir, filasStock, resumenMovs, fechaDe };
  if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_Ficha;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
