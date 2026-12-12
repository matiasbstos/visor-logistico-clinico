/* ==========================================================================
   INGRESOS SIN OC — pantalla (#view-movimientos, v21.306, docs/DECISIONES.md 4.337)
   Paso 1 «¿Por qué entra?» (motivo, su encabezado y el destino) → paso 2 «Agregar producto» (pistola #ingreso-pistola con
   SAR_LectorCodigos, producto, lote, vencimiento MM/AAAA, unidades o cajas, control al recibir) → paso 3 lista → UN Confirmar.
   La recepción (opId, motivo, encabezado y lista) se guarda en este equipo (localStorage) y se borra solo cuando quedó confirmada
   o en la cola sin internet: un doble clic, un corte o recargar la página no duplican ni pierden lo armado.
   El núcleo (validación y transacción) está en ingresos-sin-oc.js.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const CLAVE = 'sar-ingreso-sin-oc-v1', CLAVE_PC = 'sar-ingreso-porcaja-v1';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const limpio = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const I = () => window.SAR_IngresosSinOC;
  const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
  const rol = () => String((document.body && document.body.dataset.userRole) || '').toLowerCase();
  const fmt = (n) => num(n).toLocaleString('es-CL');
  const leerLS = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const guardarLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };

  // ---------------- borrador (la recepción en curso) ----------------
  const vacio = () => ({ opId: '', folio: '', motivo: '', origen: '', documento: '', oc: '', centroDev: '', destino: { nombre: '', id: '' }, acta: null, excepcionOC: null, lineas: [], creado: '' });
  let rec = vacio(), actaArchivo = null, gtinPendiente = null, ultimoQuitado = null, ocupado = false, lector = null, pendientesPO = [];
  const guardar = () => { guardarLS(CLAVE, rec); };
  function asegurarOp() { if (!rec.opId) { rec.opId = I() ? I().nuevoOpId() : 'is' + Date.now().toString(36); rec.creado = new Date().toISOString(); } }

  // ---------------- paso 1: motivo ----------------
  const hayPO = () => !!(window.SAR_PrestamosOtorgados && window.SAR_PrestamosOtorgados.leerParaRetorno && window.SAR_PrestamosOtorgados.aplicarRetorno);
  function pintarMotivos() {
    document.querySelectorAll('#ing-motivos [data-motivo]').forEach(b => {
      const m = b.dataset.motivo, off = m === 'devolucion' && !hayPO();
      b.setAttribute('aria-checked', String(rec.motivo === m)); b.classList.toggle('on', rec.motivo === m);
      b.setAttribute('aria-disabled', String(off)); b.classList.toggle('ing-chip--off', off);
      if (off) b.title = 'Disponible al publicar préstamos otorgados'; else b.removeAttribute('title');
    });
    const M = I() && I().MOTIVOS[rec.motivo], campos = $('ing-motivo-campos'); if (!campos) return;
    campos.hidden = !M;
    const ver = (id, si) => { const e = $(id); if (e) e.hidden = !si; };
    if (M) {
      $('lbl-ingreso-proveedor').textContent = M.etiquetaOrigen || 'Proveedor';
      const pv = $('movimiento-proveedor'); pv.placeholder = rec.motivo === 'prestamo' ? 'Ej.: Hospital San José de Melipilla' : rec.motivo === 'donacion' ? 'Ej.: Rotary Club Melipilla' : 'Ej.: Cenabast';
      ver('ing-f-origen', rec.motivo !== 'devolucion');
      ver('ing-f-doc', !!M.etiquetaDoc); $('ing-lbl-doc').innerHTML = esc(M.etiquetaDoc) + (M.docObligatorio ? '' : ' <small>(opcional)</small>');
      ver('ing-f-oc', rec.motivo === 'cenabast'); ver('ing-f-acta', rec.motivo === 'donacion'); ver('ing-f-centro-dev', rec.motivo === 'devolucion'); ver('ing-f-destino', rec.motivo !== 'devolucion');
      $('ing-motivo-nota').textContent = rec.motivo === 'prestamo' ? 'El préstamo queda pendiente de devolución.' : rec.motivo === 'devolucion' ? 'Eliges el préstamo pendiente del centro; vuelve a la bodega de la que salió. No pide otro documento: el acta de préstamo ya existe.'
        : rec.motivo === 'donacion' ? 'El acta de donación es obligatoria (N° y archivo).' + (rec.acta && rec.acta.nombre && !actaArchivo && !num(rec.acta.partes) ? ' Vuelve a adjuntar el archivo.' : '') : 'Si el N° es una OC cargada en el Visor, se bloquea y te lleva a recibirla por la OC.';
    }
    $('ing-motivo-aviso').hidden = true;
    pintarDatos();
  }
  async function elegirMotivo(m) {
    if (m === 'encontrado') {   /* 4.337: un producto que ya estaba y no se contó es Regularización, no un ingreso */
      toast('Producto encontrado', 'Se registra en Regularización, con su motivo (diferencia de inventario).', 'info');
      window.location.hash = 'view-regularizacion'; if (window.SAR_Regularizacion) window.SAR_Regularizacion.activarModo('regularizacion'); return;
    }
    if (m === 'devolucion' && !hayPO()) { const a = $('ing-motivo-aviso'); a.textContent = 'Disponible al publicar préstamos otorgados.'; a.hidden = false; return; }
    if (m === rec.motivo) return;
    const cambiaDev = (m === 'devolucion') !== (rec.motivo === 'devolucion');
    if (rec.lineas.length && cambiaDev && !window.confirm('Al cambiar a este motivo se quitan los productos ya agregados. ¿Seguir?')) return;
    if (cambiaDev) rec.lineas = [];
    rec.motivo = m; asegurarOp(); guardar(); pintarMotivos(); pintarLista();
    if (m === 'devolucion') cargarCentrosDev(); else setTimeout(() => { const pv = $('movimiento-proveedor'); if (pv && !pv.value) pv.focus(); }, 30);
    modoDevolucion();
  }
  function leerEncabezado() {
    rec.origen = limpio($('movimiento-proveedor').value); rec.documento = limpio($('ing-doc-motivo').value); rec.oc = limpio($('ingreso-n-oc').value);
    const d = $('movimiento-destino'), op = d && d.selectedOptions && d.selectedOptions[0];
    if (rec.motivo !== 'devolucion') rec.destino = { nombre: d && d.value ? d.value : '', id: (op && op.dataset.id) || '' };
    guardar(); pintarDatos(); pintarResumen();
  }
  function ponerEncabezado() {
    $('movimiento-proveedor').value = rec.origen || ''; $('ing-doc-motivo').value = rec.documento || ''; $('ingreso-n-oc').value = rec.oc || '';
    const d = $('movimiento-destino'); if (d && rec.destino && rec.destino.nombre && [...d.options].some(o => o.value === rec.destino.nombre)) d.value = rec.destino.nombre;
  }
  function pintarDatos() {
    const o = $('ing-dato-origen'), d = $('ing-dato-destino'); if (!o || !d) return;
    o.textContent = rec.motivo === 'devolucion' ? (rec.centroDev || '—') : (rec.origen || '—');
    d.textContent = (rec.destino && rec.destino.nombre) || '—';
  }

  // ---------------- devolución de préstamos otorgados (trabajo B) ----------------
  async function cargarCentrosDev() {
    const s = $('ing-centro-dev'); if (!s || !hayPO()) return;
    try { pendientesPO = await window.SAR_PrestamosOtorgados.pendientes(); } catch (e) { pendientesPO = []; }
    const centros = [...new Set(pendientesPO.map(p => p.centro).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    s.innerHTML = centros.length ? '<option value="">Elige el centro…</option>' + centros.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('') : '<option value="">No hay préstamos pendientes de devolución</option>';
    if (rec.centroDev && centros.includes(rec.centroDev)) s.value = rec.centroDev;
    modoDevolucion();
  }
  /** En «Nos devuelven…» el producto se elige de los préstamos pendientes del centro (no se escribe). */
  function modoDevolucion() {
    const dev = rec.motivo === 'devolucion', ins = $('ingreso-insumo'); if (!ins) return;
    let sel = $('ing-prestamo-sel');
    if (dev) {
      if (!sel) { sel = document.createElement('select'); sel.id = 'ing-prestamo-sel'; sel.className = 'form-control'; sel.setAttribute('aria-label', 'Préstamo que devuelven'); ins.insertAdjacentElement('afterend', sel); sel.addEventListener('change', elegirPrestamo); }
      const l = pendientesPO.filter(p => !rec.centroDev || I().norm(p.centro) === I().norm(rec.centroDev));
      sel.innerHTML = '<option value="">Elige el préstamo pendiente…</option>' + l.map(p => `<option value="${esc(p.id)}">${esc(p.insumoName)} · lote ${esc(p.lote || 'S/L')} · ${num(p.pendiente)} u. por devolver · ${esc(p.acta)}</option>`).join('');
      ins.hidden = true; sel.hidden = false;
    } else { ins.hidden = false; if (sel) sel.hidden = true; }
  }
  function elegirPrestamo() {
    const p = pendientesPO.find(x => x.id === $('ing-prestamo-sel').value); if (!p) return;
    $('ingreso-insumo').value = p.insumoName; $('ingreso-insumo').dataset.prestamo = p.id; $('ingreso-insumo').dataset.insumoId = p.insumoId;
    $('movimiento-lote').value = p.lote && p.lote !== 'MULTI-LOTE' ? p.lote : ''; $('movimiento-fechaVto').value = mesAno(p.venc);
    $('movimiento-cantidad').value = p.pendiente; $('movimiento-cantidad').max = p.pendiente;
    rec.destino = { nombre: p.bodegaOrigen || 'Bodega Central', id: '' }; guardar(); pintarDatos();
    setTimeout(() => $('movimiento-lote').focus(), 20);
  }
  const mesAno = (iso) => { const m = /^(\d{4})-(\d{2})/.exec(String(iso || '')); return m ? `${m[2]}/${m[1]}` : ''; };

  // ---------------- paso 2: producto ----------------
  const cache = () => Array.isArray(window.insumosDataCache) ? window.insumosDataCache : [];
  function fichaPorNombre(nombre) { const k = I().norm(nombre), d = I().normBod(rec.destino && rec.destino.nombre || 'Bodega Central'); const l = cache().filter(x => x && I().norm(x.name) === k && x.status !== 'CUARENTENA'); return l.find(x => I().normBod(x.location || x.bodegaNombre || 'Bodega Central') === d) || l[0] || null; }
  const esControlado = (x) => !!x && x.controlado != null && x.controlado !== false && String(x.controlado).trim() !== '';
  const refrigerado = (x) => !!x && (x.refrigerado === true || /refriger|2\s*°?\s*(a|-)\s*8|cadena de fr/i.test(String(x.conservacion || x.almacenamiento || '')));
  /** «GUANTE NITRILO TALLA M» → nombre «GUANTE NITRILO» y talla M (o «Otra» escrita). */
  function separarTalla() {
    const ins = $('ingreso-insumo'), m = /^(.*?)\s+TALLA\s+([A-Z0-9.,/-]{1,12})$/i.exec(limpio(ins.value)); if (!m) return;
    const t = m[2].toUpperCase(), s = $('movimiento-talla'), o = $('movimiento-talla-otra');
    ins.value = m[1]; if ([...s.options].some(x => x.value === t)) { s.value = t; o.hidden = true; o.value = ''; } else { s.value = '__otra'; o.hidden = false; o.value = t; }
  }
  const nombreCompleto = () => { let n = limpio($('ingreso-insumo').value).toUpperCase(); const s = $('movimiento-talla').value, t = s === '__otra' ? limpio($('movimiento-talla-otra').value).toUpperCase() : s; if (n && t && !/\bTALLA\s+\S+$/i.test(n)) n += ' TALLA ' + t; return n; };
  /** Al elegir el producto: tipo, categoría, controlado, cadena de frío y unidades por caja salen de la ficha. */
  function alElegirProducto() {
    const ins = $('ingreso-insumo'); if (rec.motivo !== 'devolucion') { delete ins.dataset.insumoId; delete ins.dataset.prestamo; }
    const x = fichaPorNombre(nombreCompleto()) || fichaPorNombre(ins.value); separarTalla();
    const frio = $('ing-c-frio-w'); if (frio) frio.hidden = !refrigerado(x);
    if (x) {
      const t = $('movimiento-tipoInsumo'); if (x.tipoInsumo && t.value !== x.tipoInsumo) { t.value = x.tipoInsumo; t.dispatchEvent(new Event('change')); delete t.dataset.manual; }
      const c = $('movimiento-categoria'); if (c && x.category && [...c.options].some(o => o.value === x.category)) c.value = x.category;
      if (esControlado(x) && !I().ROLES_CONTROLADOS.includes(rol())) mostrarLectura(`${x.name} es medicamento controlado: solo un administrador lo ingresa en esta pantalla.`, 'mal');
    }
    const pc = num((leerLS(CLAVE_PC, {}) || {})[I().norm(nombreCompleto())]) || num(x && x.unidadesPorCaja);
    if (pc && !$('ing-u-caja').value) $('ing-u-caja').value = pc;
  }
  function categoriaPorTipo() {
    const c = $('movimiento-categoria'), t = $('movimiento-tipoInsumo').value; if (!c) return;
    const quiere = t === 'aseo' ? ['Aseo'] : t === 'oficina' ? ['Oficina', 'General'] : ['Insumo Médico', 'Insumos médicos'];
    const op = [...c.options].find(o => quiere.some(q => I().norm(q) === I().norm(o.value))); if (op && (!c.value || c.value === 'General' || c.dataset.auto === '1')) { c.value = op.value; c.dataset.auto = '1'; }
  }
  function vencAviso() {
    const v = I().vencimiento($('movimiento-fechaVto').value), a = $('ing-venc-aviso'), fm = $('ing-f-venc-motivo');
    a.hidden = true; fm.hidden = true; a.classList.remove('ing-nota--mal');
    if (v.error) { a.textContent = v.error; a.hidden = false; a.classList.add('ing-nota--mal'); }
    else if (v.nivel === 'vencido') { a.textContent = 'Ese lote ya venció: no se ingresa.'; a.hidden = false; a.classList.add('ing-nota--mal'); }
    else if (v.nivel === 'urgente') { a.textContent = `Vence en ${v.dias} días: escribe por qué se recibe igual.`; a.hidden = false; fm.hidden = false; }
    else if (v.nivel === 'aviso') { a.textContent = `Vence en ${v.dias} días (menos de 3 meses).`; a.hidden = false; }
  }
  // cajas
  const modoCajas = () => !$('ing-cajas').hidden;
  function modo(cajas) {
    $('ing-cajas').hidden = !cajas; $('ing-f-cantidad').hidden = cajas;
    $('ing-modo-caja').setAttribute('aria-pressed', String(cajas)); $('ing-modo-un').setAttribute('aria-pressed', String(!cajas)); calcular();
  }
  function calcular() {
    const tot = $('ing-total-cajas'), q = $('movimiento-cantidad');
    if (!modoCajas()) { tot.textContent = ''; return; }
    const t = I().cantidadDe({ modo: 'cajas', cajas: $('ing-n-cajas').value, porCaja: $('ing-u-caja').value, sueltas: $('ing-sueltas').value });
    tot.textContent = `= ${fmt(t)} unidades`; q.value = t || ''; q.dispatchEvent(new Event('input'));
  }
  function controlAviso() {
    const ok = $('ing-c-embalaje').checked && $('ing-c-producto').checked && ($('ing-c-frio-w').hidden || $('ing-c-frio').checked);
    $('ing-f-reparo').hidden = ok; if (ok) $('ing-reparo').value = '';
  }
  function lineaDelFormulario() {
    const ins = $('ingreso-insumo'), cajas = modoCajas(), frioVis = !$('ing-c-frio-w').hidden;
    const conforme = $('ing-c-embalaje').checked && $('ing-c-producto').checked && (!frioVis || $('ing-c-frio').checked);
    const cat = $('movimiento-categoria').value, arch = $('ingreso-archivo-respaldo').files && $('ingreso-archivo-respaldo').files[0];
    return { id: Math.random().toString(36).slice(2, 9), nombre: nombreCompleto(), tipoInsumo: $('movimiento-tipoInsumo').value, categoria: cat && cat !== '__nueva__' ? cat : 'General',
      lote: limpio($('movimiento-lote').value).toUpperCase(), vence: limpio($('movimiento-fechaVto').value), sinLote: $('ing-sin-lote').checked, vencMotivo: limpio($('ing-venc-motivo').value),
      modo: cajas ? 'cajas' : 'unidades', cantidad: cajas ? 0 : Math.floor(num($('movimiento-cantidad').value)), cajas: cajas ? Math.floor(num($('ing-n-cajas').value)) : 0, porCaja: cajas ? Math.floor(num($('ing-u-caja').value)) : 0, sueltas: cajas ? Math.floor(num($('ing-sueltas').value)) : 0,
      control: conforme ? { conforme: true } : { conforme: false, embalaje: $('ing-c-embalaje').checked, producto: $('ing-c-producto').checked, ...(frioVis ? { frio: $('ing-c-frio').checked } : {}), reparo: limpio($('ing-reparo').value) },
      ...(gtinPendiente ? { gtin: { gtin14: gtinPendiente.gtin14, nivel: cajas ? 'caja' : 'unidad', porEnvase: cajas ? Math.floor(num($('ing-u-caja').value)) || 1 : 1 } } : {}),
      ...(ins.dataset.insumoId ? { insumoId: ins.dataset.insumoId } : {}), ...(ins.dataset.prestamo ? { prestamoId: ins.dataset.prestamo } : {}),
      codigoMP: limpio($('movimiento-codigoMP').value).replace(/\D/g, ''), purchaseType: limpio($('movimiento-tipoCompra').value), observaciones: limpio($('movimiento-observaciones').value), docNombre: arch ? arch.name : '' };
  }
  function agregar(ev) {
    if (ev) ev.preventDefault();
    if (!rec.motivo) { toast('Falta el motivo', 'Elige por qué entra (paso 1).', 'warning'); $('ing-motivos').querySelector('[data-motivo]').focus(); return; }
    if ($('movimiento-talla').value === '__otra' && !limpio($('movimiento-talla-otra').value)) { toast('Falta la talla', 'Escribe la talla o elige «Sin talla».', 'warning'); $('movimiento-talla-otra').focus(); return; }
    const l = lineaDelFormulario(), errs = I().validarLinea(l);
    if (rec.motivo === 'devolucion' && !l.prestamoId) errs.push('Elige el préstamo que te devuelven.');
    const x = fichaPorNombre(l.nombre); if (x && esControlado(x) && !I().ROLES_CONTROLADOS.includes(rol())) errs.push(`${x.name} es medicamento controlado: solo un administrador lo ingresa en esta pantalla.`);
    if (rec.lineas.length >= I().MAX_LINEAS) errs.push(`Una recepción lleva hasta ${I().MAX_LINEAS} productos: confirma estos y sigue en otra.`);
    if (errs.length) { toast('Revisa el producto', errs[0], 'warning'); primerFaltante(errs[0]); return; }
    asegurarOp(); rec.lineas.push(l); guardar();
    if (l.modo === 'cajas' && l.porCaja > 0) { const m = leerLS(CLAVE_PC, {}) || {}; m[I().norm(l.nombre)] = l.porCaja; guardarLS(CLAVE_PC, m); }
    try { const mem = (leerLS('sar_nombres_ingreso', []) || []).filter(n => String(n).toLowerCase() !== l.nombre.toLowerCase()); mem.unshift(l.nombre); guardarLS('sar_nombres_ingreso', mem.slice(0, 300)); } catch (e) { /* sin almacenamiento */ }
    if (window.SAR_LectorCodigos && window.SAR_LectorCodigos.agregado) window.SAR_LectorCodigos.agregado({ modo: 'cantidad', texto: `${l.nombre} · ${fmt(I().cantidadDe(l))} u.` });
    limpiarProducto(); pintarLista(); pintarResumen();
    const p = $('ingreso-pistola'); if (p) p.focus({ preventScroll: true });
  }
  function primerFaltante(msg) {
    const ir = (id) => { const e = $(id); if (e && !e.hidden) { e.focus(); return true; } return false; };
    if (/producto|controlado|préstamo/i.test(msg)) ir(rec.motivo === 'devolucion' ? 'ing-prestamo-sel' : 'ingreso-insumo');
    else if (/lote/i.test(msg) && !/venc/i.test(msg)) ir('movimiento-lote');
    else if (/venc|venció|día|fecha/i.test(msg)) ir(/por qué/.test(msg) ? 'ing-venc-motivo' : 'movimiento-fechaVto');
    else if (/cajas/i.test(msg)) ir('ing-n-cajas');
    else if (/cantidad/i.test(msg)) ir(modoCajas() ? 'ing-n-cajas' : 'movimiento-cantidad');
    else if (/problema/i.test(msg)) ir('ing-reparo');
  }
  /** Lo que queda entre productos: motivo y su encabezado, proveedor y destino. Lo demás se limpia. */
  function limpiarProducto() {
    ['ingreso-insumo', 'movimiento-lote', 'movimiento-fechaVto', 'movimiento-cantidad', 'ing-n-cajas', 'ing-u-caja', 'ing-venc-motivo', 'ing-reparo', 'movimiento-codigoMP', 'movimiento-tipoCompra', 'movimiento-observaciones', 'movimiento-talla-otra'].forEach(id => { const e = $(id); if (e) e.value = ''; });
    $('ing-sueltas').value = '0'; $('movimiento-talla').value = ''; $('movimiento-talla-otra').hidden = true; $('ing-sin-lote').checked = false; $('ing-sin-lote').dispatchEvent(new Event('change'));
    ['ing-c-embalaje', 'ing-c-producto', 'ing-c-frio'].forEach(id => { $(id).checked = true; }); $('ing-c-frio-w').hidden = true; controlAviso();
    $('ingreso-archivo-respaldo').value = ''; const ins = $('ingreso-insumo'); delete ins.dataset.insumoId; delete ins.dataset.prestamo; const ps = $('ing-prestamo-sel'); if (ps) ps.value = '';
    $('ing-venc-aviso').hidden = true; $('ing-f-venc-motivo').hidden = true; $('lbl-simulacion-stock').textContent = ''; gtinPendiente = null; mostrarLectura('');
    const t = $('movimiento-tipoInsumo'); delete t.dataset.manual; modo(false);
  }

  // ---------------- pistola (SAR_LectorCodigos) ----------------
  function mostrarLectura(texto, tipo) { const e = $('ing-lectura'); if (!e) return; e.hidden = !texto; e.textContent = texto || ''; e.className = 'ing-lectura' + (tipo ? ' ing-lectura--' + tipo : ''); }
  /** Orden: GS1 → GTIN → etiqueta BUL/UNI → código interno o del producto → «asociar a producto». Tras un código conocido, foco a Lote. */
  async function leerCodigo(texto, c) {
    if (!rec.motivo) { toast('Falta el motivo', 'Primero elige por qué entra (paso 1).', 'warning'); return; }
    const f = window.firebaseFirestore, db = window.firebaseDb, ins = $('ingreso-insumo'), lote = $('movimiento-lote'), venc = $('movimiento-fechaVto');
    const foco = () => { const id = !limpio(lote.value) && !$('ing-sin-lote').checked ? 'movimiento-lote' : !limpio(venc.value) && !$('ing-sin-lote').checked ? 'movimiento-fechaVto' : (modoCajas() ? 'ing-n-cajas' : 'movimiento-cantidad'); $(id).focus(); };
    if (c.clase === 'gs1' || c.clase === 'gtin') {
      if (c.lote) lote.value = c.lote; if (c.vence) { const ult = new Date(+c.vence.slice(0, 4), +c.vence.slice(5, 7), 0).getDate(); venc.value = Number(c.vence.slice(8)) === ult ? mesAno(c.vence) : `${c.vence.slice(8)}/${c.vence.slice(5, 7)}/${c.vence.slice(0, 4)}`; vencAviso(); }
      let ix = null; try { const s = await f.getDoc(f.doc(f.collection(db, 'Contadores'), 'gtin-' + c.gtin14)); if (s.exists()) ix = s.data(); } catch (e) { /* sin conexión: se trata como nuevo */ }
      if (ix) {
        const x = cache().find(i => ix.codigoSAR && i.codigoSAR === ix.codigoSAR) || cache().find(i => I().norm(i.name) === I().norm(ix.nombre));
        ins.value = (x && x.name) || ix.nombre; gtinPendiente = null; alElegirProducto();
        if (ix.nivel === 'caja' && num(ix.porEnvase) > 1) { modo(true); $('ing-u-caja').value = ix.porEnvase; calcular(); }
        mostrarLectura(`Código ${c.gtin14} → ${(x && x.name) || ix.nombre}${ix.nivel === 'caja' ? ` (caja de ${num(ix.porEnvase)})` : ''}.`, 'ok'); foco(); return;
      }
      gtinPendiente = { gtin14: c.gtin14 };
      mostrarLectura(`Código nuevo ${c.gtin14}: escribe o elige el producto; al agregarlo queda asociado a él.`, 'nuevo'); ins.focus(); return;
    }
    if (c.clase === 'folio') {
      const B = window.SAR_Bultos; let b = null; try { b = B && B.leerLeido ? (await B.leerLeido(texto)).b : null; } catch (e) { b = null; }
      if (!b) { mostrarLectura(`${c.folios[0]} no existe en el sistema.`, 'mal'); return; }
      ins.value = b.nombre || ''; lote.value = b.lote || ''; venc.value = mesAno(b.vence); alElegirProducto(); vencAviso();
      mostrarLectura(`Etiqueta ${b.folio} (${b.nombre}, en ${b.bodega || 'sin bodega'}): esa caja ya está registrada; revisa que no sea un ingreso repetido.`, 'nuevo'); foco(); return;
    }
    let p = window.SAR_LectorCodigos && window.SAR_LectorCodigos.buscarPorCodigo ? window.SAR_LectorCodigos.buscarPorCodigo(c.codigo, cache()) : null;
    if (!p) {   /* la lista en memoria puede no estar cargada: ID Mercado Público o código SAR en Insumos */
      const k = String(c.codigo || '').trim().toUpperCase();
      for (const [campo, v] of [['codigoMP', k.replace(/\D/g, '')], ['codigoSAR', k]]) { if (p || !v) continue; try { const sn = await f.getDocs(f.query(f.collection(db, 'Insumos'), f.where(campo, '==', v), f.limit(5))); sn.forEach(d => { if (!p && d.data().status !== 'CUARENTENA') p = { id: d.id, ...d.data() }; }); } catch (e) { /* sin conexión */ } }
    }
    if (p) { ins.value = p.name || p.nombre || ''; alElegirProducto(); mostrarLectura(`Código ${c.codigo} → ${ins.value}.`, 'ok'); foco(); return; }
    mostrarLectura(`No reconozco «${String(c.codigo).slice(0, 40)}». Si es el código del proveedor, escribe el producto (por ahora solo se asocian códigos del fabricante EAN/GS1).`, 'mal'); ins.focus();
  }

  // ---------------- paso 3: lista ----------------
  function pintarLista() {
    const box = $('ing-lista'); if (!box) return; const n = rec.lineas.length;
    const fila = (l, i) => { const q = I().cantidadDe(l), v = I().vencimiento(l.vence), lv = `${l.sinLote || (!l.lote && l.tipoInsumo !== 'medico') ? 'Sin lote' : esc(l.lote)}${v.iso ? ' · ' + esc(mesAno(v.iso)) : ''}`;
      return `<li class="ing-item"><div class="ing-item__d"><b>${esc(l.nombre)}</b><span>${lv}${l.gtin ? ' · código ' + esc(l.gtin.gtin14) : ''}</span>
        <span class="${l.control && l.control.conforme === false ? 'ing-mal' : 'ing-ok'}">${l.control && l.control.conforme === false ? 'Con reparo: ' + esc(l.control.reparo) : 'Conforme'}</span></div>
        <div class="ing-item__q"><b>${fmt(q)} u.</b>${l.modo === 'cajas' ? `<small>${num(l.cajas)} × ${num(l.porCaja)}${num(l.sueltas) ? ' + ' + num(l.sueltas) : ''}</small>` : ''}</div>
        <button type="button" class="ing-quitar" data-quitar="${num(i)}" aria-label="Quitar ${esc(l.nombre)}"><i class="ph-bold ph-x" aria-hidden="true"></i></button></li>`; };
    box.innerHTML = (ultimoQuitado ? `<div class="ing-deshacer" role="status">Quitaste ${esc(ultimoQuitado.l.nombre)}. <button type="button" class="ing-link" data-deshacer="1">Deshacer</button></div>` : '')
      + (n ? `<ul class="ing-items">${rec.lineas.map(fila).join('')}</ul>` : '<div class="ing-vacio"><i class="ph-bold ph-package" aria-hidden="true"></i><p>Aún no agregas productos.</p><small>Pistolea un código o escribe el producto en el paso 2.</small></div>');   // guardian-ok: fila() escapa cada dato con esc()
  }
  function pintarResumen() {
    const M = I() && I().MOTIVOS[rec.motivo], n = rec.lineas.length, u = rec.lineas.reduce((t, l) => t + I().cantidadDe(l), 0), dl = $('ing-resumen'); if (!dl) return;
    const fila = (t, v, apagado) => `<dt>${esc(t)}</dt><dd${apagado ? ' class="ing-apagado"' : ''}>${esc(v)}</dd>`;
    dl.innerHTML = fila('Motivo', M ? M.nombre : 'Sin elegir', !M) + (rec.motivo && rec.motivo !== 'devolucion' ? fila(M.etiquetaOrigen, rec.origen || 'Falta', !rec.origen) : '') + (rec.motivo === 'devolucion' ? fila('Centro', rec.centroDev || 'Falta', !rec.centroDev) : '')
      + (M && M.etiquetaDoc ? fila(M.etiquetaDoc, rec.documento || (M.docObligatorio ? 'Falta' : 'Sin documento (opcional)'), !rec.documento) : '') + (rec.oc ? fila('N° OC', rec.oc) : '')
      + fila('Destino', (rec.destino && rec.destino.nombre) || 'Falta', !(rec.destino && rec.destino.nombre)) + fila('Productos', n ? `${n} · ${fmt(u)} unidades` : 'Ninguno', !n);
    const b = $('ing-confirmar'); b.textContent = n ? `Confirmar recepción (${n} producto${n === 1 ? '' : 's'})` : 'Confirmar recepción'; b.disabled = ocupado;
    const bar = $('ing-barra'); if (bar) { bar.hidden = !n && !rec.motivo; $('ing-barra-n').textContent = `${n} producto${n === 1 ? '' : 's'} · ${fmt(u)} u.`; $('ing-barra-sub').textContent = M ? `${M.corto}${rec.origen || rec.centroDev ? ' · ' + (rec.origen || rec.centroDev) : ''}` : 'Elige por qué entra'; $('ing-confirmar-movil').disabled = ocupado; }
  }

  // ---------------- confirmar ----------------
  function armar() {
    leerEncabezado();
    return { opId: rec.opId, folio: rec.folio, motivo: rec.motivo, origen: rec.motivo === 'devolucion' ? rec.centroDev : rec.origen, documento: rec.documento, oc: rec.motivo === 'cenabast' ? rec.oc : '',
      destino: rec.destino, ...(rec.motivo === 'donacion' ? { acta: rec.acta || (actaArchivo ? { nombre: actaArchivo.name, mime: actaArchivo.type, tamano: actaArchivo.size } : null) } : {}), ...(rec.excepcionOC ? { excepcionOC: rec.excepcionOC } : {}),
      lineas: rec.lineas.map(l => ({ ...l })) };   /* l.id viaja: es la marca de idempotencia de cada línea (tras un corte se puede agregar o quitar productos) */
  }
  function errores(lista) { const e = $('ing-errores'); if (!e) return; e.hidden = !lista.length; e.innerHTML = lista.length ? `<b>Antes de confirmar:</b><ul>${lista.slice(0, 6).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''; }
  async function confirmar() {
    if (ocupado) return; asegurarOp();
    const r = armar(), errs = I().validar(r); errores(errs);
    if (errs.length) { toast('Falta información', errs[0], 'warning'); if (!rec.motivo) $('ing-motivos').scrollIntoView({ block: 'center' }); return; }
    ocupado = true; pintarResumen(); const P = window.SAR_Progreso, prog = P && P.iniciar ? P.iniciar('Confirmando la recepción…', ['Revisando la lista']) : null;
    try {
      const C = window.SAR_Cola, enLinea = !C || !C.hayConexion || await C.hayConexion();
      if (rec.motivo === 'donacion' && !num(rec.acta && rec.acta.partes)) {
        if (!enLinea) throw new Error('La donación necesita internet para subir el acta. Vuelve a confirmar con conexión (la lista queda guardada).');
        if (!actaArchivo) throw new Error('Vuelve a adjuntar el archivo del acta de donación.');
        rec.acta = await I().subirActa(rec.opId, actaArchivo, new Uint8Array(await actaArchivo.arrayBuffer())); guardar(); r.acta = rec.acta;
      }
      if (!enLinea && C && C.encolar) {
        /* B.A.: «¿Es este producto?» se pregunta ANTES de encolar (con lo que hay en memoria); la cola reenvía sin preguntar */
        try { await I().prepararFichas(r, { cache: Array.isArray(window.insumosDataCache) ? window.insumosDataCache : null }); }
        catch (e) { if (e && e.code === 'sar/ficha-sin-decidir') throw e; console.warn('[Ingresos sin OC] sin datos para revisar parecidos antes de encolar:', e); }
        const fol = window.SAR_Folio ? window.SAR_Folio.provisional('ING') : 'ING-P';
        C.encolar({ tipo: 'ingreso-lote', titulo: `Ingreso sin OC ${fol} · ${r.lineas.length} producto(s) → ${r.destino.nombre}`, datos: { ...r, folioProvisional: fol, en: new Date().toISOString() } });
        toast('Sin internet: recepción en cola', `${fol}: ${r.lineas.length} producto(s) se ingresan apenas vuelva la conexión (mantén el Visor abierto).`, 'info');
        terminar(null); return;
      }
      const res = await I().confirmar(r, { alFolio: (fo) => { rec.folio = fo; guardar(); } });
      const ya = Array.isArray(res.yaEstaban) ? res.yaEstaban : [];
      toast(res.repetido ? 'Ya estaba confirmada' : 'Recepción confirmada', res.repetido ? 'Esta recepción ya había quedado grabada (no se duplicó).' : `${res.folio || 'Ingreso'}: ${r.lineas.length - ya.length} producto(s), ${fmt(res.unidades)} unidades en ${r.destino.nombre}.` + (ya.length ? ` Ya estaban grabados (no se duplicaron): ${ya.join(', ')}.` : ''), 'success');
      terminar(res, r);
    } catch (e) {
      console.error('[Ingresos sin OC]', e);
      if (e && e.code === 'sar/oc-cargada') return ocCargada(e);
      const red = /unavailable|offline|network|failed to fetch|deadline/i.test(String((e && (e.code || '')) + ' ' + (e && e.message)));
      errores([red ? 'Se cortó la conexión. Vuelve a tocar Confirmar: la recepción no se duplica.' : ((e && e.message) || String(e))]);
      toast('No se confirmó', red ? 'Se cortó la conexión: vuelve a confirmar (no se duplica).' : ((e && e.message) || String(e)).split('\n')[0], 'error');
    } finally { ocupado = false; if (prog && prog.cerrar) prog.cerrar(); pintarResumen(); }
  }
  function terminar(res, r) {
    const cajas = r && res && !res.repetido ? r.lineas.filter(l => l.modo === 'cajas' && num(l.porCaja) > 0) : [];
    const destino = rec.destino, motivo = rec.motivo, origen = rec.origen;
    rec = vacio(); rec.motivo = motivo; rec.origen = origen; rec.destino = destino; actaArchivo = null; ultimoQuitado = null; guardar(); errores([]);
    ['ing-doc-motivo', 'ingreso-n-oc'].forEach(id => { $(id).value = ''; }); $('ing-acta-archivo').value = '';
    pintarMotivos(); pintarLista(); pintarResumen(); limpiarProducto();
    if (typeof window.__recargarNombresIngreso === 'function') window.__recargarNombresIngreso(); if (typeof window.loadFirstPage === 'function') try { window.loadFirstPage(); } catch (e) { /* sin tabla */ }
    if (cajas.length && window.SAR_Bultos && window.SAR_Bultos.ofrecerRecepcion) window.SAR_Bultos.ofrecerRecepcion({ rec: res.folio || 'Ingreso sin OC', lineas: cajas.map(l => ({ nombre: l.nombre, total: I().cantidadDe(l), lote: l.lote || 'S/L', vence: I().vencimiento(l.vence).iso || '', porCaja: l.porCaja, bodega: destino.nombre, proveedor: origen })) });
  }
  function ocCargada(e) {
    const ov = document.createElement('div'); ov.className = 'sar-conf'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Orden de compra cargada');
    const sup = rol() === 'superadmin';
    ov.innerHTML = `<div class="sar-conf__c"><h3 class="sar-conf__t">Esa orden de compra ya está en el Visor</h3><p class="sar-conf__x">El N° <b>${esc(e.numeroOC)}</b> es una OC cargada. Recíbela por la OC para que su seguimiento, la recepción conforme y el pago queden al día.</p>
      ${sup ? '<label class="ing-f"><span>Excepción (superadmin): por qué se ingresa aquí</span><input type="text" class="form-control" id="ing-exc-motivo" maxlength="300" placeholder="Al menos 10 caracteres"></label>' : ''}
      <div class="sar-conf__b"><button type="button" class="btn btn-secondary" data-x="1">Volver</button>${sup ? '<button type="button" class="btn btn-outline" data-exc="1">Ingresar igual</button>' : ''}<button type="button" class="btn btn-primary" data-oc="1">Recibir por la OC</button></div></div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (ev.target === ov || (b && b.dataset.x)) { ov.remove(); return; } if (!b) return;
      if (b.dataset.oc) { ov.remove(); const m = document.querySelector('.menu-item[data-target="view-seguimiento-oc"]'); if (m) m.click(); else window.location.hash = 'view-seguimiento-oc'; const so = window.SAR_SeguimientoOC; if (so && so.abrirCuando) so.abrirCuando(e.ocId); }
      if (b.dataset.exc) { const m = limpio(ov.querySelector('#ing-exc-motivo').value); if (m.length < 10) { toast('Falta el motivo', 'Explica la excepción (10 caracteres o más).', 'warning'); return; } rec.excepcionOC = { motivo: m }; guardar(); ov.remove(); confirmar(); }
    });
    errores([`El N° ${e.numeroOC} es una OC cargada: recíbela por la OC.`]);
  }

  // ---------------- al abrir y enlaces ----------------
  function alAbrir() {
    /* el título no queda tapado: la vista abre arriba y la pistola toma el foco sin desplazar */
    const main = document.querySelector('.main-content'); if (main) main.scrollTop = 0; try { window.scrollTo(0, 0); } catch (e) { /* sin ventana */ }
    setTimeout(() => { const p = $('ingreso-pistola'); if (p && !document.querySelector('.sar-conf, .modal-overlay[style*="flex"]')) p.focus({ preventScroll: true }); if (main) main.scrollTop = 0; }, 60);
    pintarMotivos(); if (rec.motivo === 'devolucion') cargarCentrosDev();
  }
  function enlazar() {
    $('ing-motivos').addEventListener('click', (e) => { const b = e.target.closest('[data-motivo]'); if (b) elegirMotivo(b.dataset.motivo); });
    $('ing-motivos').addEventListener('keydown', (e) => { if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return; const bs = [...$('ing-motivos').querySelectorAll('[data-motivo]')], i = bs.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length].focus(); });
    ['movimiento-proveedor', 'ing-doc-motivo', 'ingreso-n-oc', 'movimiento-destino'].forEach(id => { $(id).addEventListener('change', leerEncabezado); $(id).addEventListener('input', leerEncabezado); });
    $('ing-acta-archivo').addEventListener('change', () => { const f = $('ing-acta-archivo').files[0]; actaArchivo = f || null; rec.acta = f ? { nombre: f.name, mime: f.type, tamano: f.size } : null; guardar(); pintarMotivos(); });
    $('ing-centro-dev').addEventListener('change', () => { rec.centroDev = $('ing-centro-dev').value; guardar(); modoDevolucion(); pintarDatos(); pintarResumen(); });
    document.querySelectorAll('#view-movimientos [data-cambiar]').forEach(b => b.addEventListener('click', () => { const e = $(b.dataset.cambiar); if (e) { e.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => e.focus({ preventScroll: true }), 250); } }));
    $('ing-ir-oc').addEventListener('click', (e) => { e.preventDefault(); const m = document.querySelector('.menu-item[data-target="view-seguimiento-oc"]'); if (m) m.click(); else window.location.hash = 'view-seguimiento-oc'; });
    $('ing-ir-lev').addEventListener('click', (e) => { e.preventDefault(); const m = document.querySelector('.menu-item[data-target="view-tags-conteo"]'); if (m) m.click(); else window.location.hash = 'view-tags-conteo'; });
    const ins = $('ingreso-insumo'); ins.addEventListener('change', alElegirProducto);
    $('movimiento-tipoInsumo').addEventListener('change', categoriaPorTipo);
    $('movimiento-categoria').addEventListener('change', () => { delete $('movimiento-categoria').dataset.auto; });
    $('movimiento-fechaVto').addEventListener('input', () => { if ($('ing-venc-aviso').classList.contains('ing-nota--mal')) $('ing-venc-aviso').hidden = true; });
    $('movimiento-fechaVto').addEventListener('change', vencAviso); $('movimiento-fechaVto').addEventListener('blur', vencAviso);
    $('ing-modo-un').addEventListener('click', () => modo(false)); $('ing-modo-caja').addEventListener('click', () => { modo(true); $('ing-n-cajas').focus(); });
    ['ing-n-cajas', 'ing-u-caja', 'ing-sueltas'].forEach(id => $(id).addEventListener('input', calcular));
    ['ing-c-embalaje', 'ing-c-producto', 'ing-c-frio'].forEach(id => $(id).addEventListener('change', () => { controlAviso(); if (!$('ing-f-reparo').hidden) $('ing-reparo').focus(); }));
    const form = $('form-movimiento'); form.addEventListener('submit', agregar);
    /* Enter: en Lote y Vencimiento pasa al siguiente; solo agrega desde la cantidad (o las sueltas) con lo obligatorio lleno */
    form.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || e.target.tagName === 'TEXTAREA') return;
      const id = e.target.id, sigue = { 'ingreso-insumo': 'movimiento-lote', 'ing-prestamo-sel': 'movimiento-lote', 'movimiento-talla-otra': 'movimiento-lote', 'movimiento-lote': 'movimiento-fechaVto', 'movimiento-fechaVto': () => (!$('ing-f-venc-motivo').hidden ? 'ing-venc-motivo' : (modoCajas() ? 'ing-n-cajas' : 'movimiento-cantidad')), 'ing-venc-motivo': () => (modoCajas() ? 'ing-n-cajas' : 'movimiento-cantidad'), 'ing-n-cajas': 'ing-u-caja', 'ing-u-caja': 'ing-sueltas' };
      if (id === 'movimiento-cantidad' || id === 'ing-sueltas') return;   /* submit normal → agregar() valida */
      e.preventDefault(); if (id === 'movimiento-fechaVto') vencAviso(); if (id === 'ingreso-insumo') alElegirProducto();
      let s = sigue[id]; if (typeof s === 'function') s = s(); if ((s === 'movimiento-lote' || s === 'movimiento-fechaVto') && $('ing-sin-lote').checked) s = modoCajas() ? 'ing-n-cajas' : 'movimiento-cantidad';
      const el = s && $(s); if (el) el.focus();
    });
    $('ing-lista').addEventListener('click', (e) => {
      const q = e.target.closest('[data-quitar]'), d = e.target.closest('[data-deshacer]');
      if (q) { const i = Number(q.dataset.quitar); ultimoQuitado = { l: rec.lineas[i], i }; rec.lineas.splice(i, 1); guardar(); pintarLista(); pintarResumen(); clearTimeout(ultimoQuitado.t); ultimoQuitado.t = setTimeout(() => { ultimoQuitado = null; pintarLista(); }, 10000); }
      if (d && ultimoQuitado) { rec.lineas.splice(Math.min(ultimoQuitado.i, rec.lineas.length), 0, ultimoQuitado.l); clearTimeout(ultimoQuitado.t); ultimoQuitado = null; guardar(); pintarLista(); pintarResumen(); }
    });
    $('ing-confirmar').addEventListener('click', confirmar); $('ing-confirmar-movil').addEventListener('click', confirmar);
    window.addEventListener('hashchange', () => { if ((window.location.hash || '').replace('#', '') === 'view-movimientos') alAbrir(); });
  }
  function montarLector() {
    const host = $('ing-lector'); if (!host || $('ingreso-pistola')) return !!$('ingreso-pistola');
    const L = window.SAR_LectorCodigos; if (!L || !L.montar) return false;
    lector = L.montar(host, { id: 'ingreso-pistola', etiqueta: 'Pistolea el código de barras', placeholder: 'Listo para leer: código del fabricante o etiqueta BUL…', procesar: leerCodigo });
    return true;
  }
  function restaurar() {
    const g = leerLS(CLAVE, null); if (!g || typeof g !== 'object') return;
    rec = { ...vacio(), ...g, lineas: Array.isArray(g.lineas) ? g.lineas : [] };
    ponerEncabezado();
    if (rec.lineas.length) {
      const a = $('ing-borrador-aviso'); a.hidden = false;
      a.innerHTML = `<i class="ph-bold ph-clock-counter-clockwise" aria-hidden="true"></i><span>Recuperamos una recepción sin confirmar: <b>${num(rec.lineas.length)} producto(s)</b>. Revísala y confirma, o descártala.</span><button type="button" class="ing-link" id="ing-descartar">Descartar</button>`;
      $('ing-descartar').addEventListener('click', () => { if (!window.confirm('¿Descartar la recepción sin confirmar? Los productos de la lista se borran.')) return; rec = vacio(); guardar(); a.hidden = true; ponerEncabezado(); pintarMotivos(); pintarLista(); pintarResumen(); modoDevolucion(); });
    }
  }
  function iniciar() {
    if (!$('view-movimientos') || !$('ing-motivos') || !I()) return false;
    restaurar(); enlazar(); modo(false); controlAviso(); pintarMotivos(); pintarLista(); pintarResumen(); modoDevolucion();
    if (!montarLector()) { let n = 0; const t = setInterval(() => { if (montarLector() || ++n > 40) clearInterval(t); }, 500); }
    /* destinos y categorías los llena script.js: cuando llegan, se repone lo guardado */
    const dest = $('movimiento-destino'); new MutationObserver(() => { ponerEncabezado(); if (!rec.destino.nombre && dest.value) leerEncabezado(); pintarDatos(); }).observe(dest, { childList: true });
    const cat = $('movimiento-categoria'); new MutationObserver(() => categoriaPorTipo()).observe(cat, { childList: true });
    if ((window.location.hash || '').replace('#', '') === 'view-movimientos') alAbrir();
    return true;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();

  window.SAR_IngresosSinOCUI = { estado: () => JSON.parse(JSON.stringify(rec)), leerCodigo, agregar, confirmar, alAbrir };
})(window, document);
