/* ==========================================================================
   INGRESOS SIN OC — pantalla (#view-movimientos, v21.343)
   Paso 1 «¿Por qué entra?» (motivo + cabecera común: Bodega destino, Proveedor,
   Tipo de compra, Documento/OC y Observaciones) → paso 2 «Agregar producto»
   (pistola, producto, talla, categoría, ID MP, lote y vencimiento independientes,
   empaque físico Caja cerrada / Caja abierta / Unidades sueltas + vista previa
   de etiquetas BUL/INT, control al recibir) → paso 3 carrito → Confirmar.
   Al confirmar genera las etiquetas atómicamente y abre el mismo modal de
   selección e impresión (SAR_Bultos.modalSeleccionImpresion) que Regularización.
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
  const vacio = () => ({
    opId: '', folio: '', motivo: '', origen: '', tipoCompra: '', documento: '', oc: '',
    observaciones: '', centroDev: '', destino: { nombre: '', id: '' }, acta: null, excepcionOC: null, lineas: [], creado: ''
  });
  let rec = vacio(), actaArchivo = null, gtinPendiente = null, ultimoQuitado = null, ocupado = false, lector = null, pendientesPO = [];
  let empaqueActual = 'CERRADA';
  const guardar = () => { guardarLS(CLAVE, rec); };
  function asegurarOp() { if (!rec.opId) { rec.opId = I() ? I().nuevoOpId() : 'is' + Date.now().toString(36); rec.creado = new Date().toISOString(); } }

  // ---------------- paso 1: motivo y cabecera común ----------------
  const hayPO = () => !!(window.SAR_PrestamosOtorgados && window.SAR_PrestamosOtorgados.leerParaRetorno && window.SAR_PrestamosOtorgados.aplicarRetorno);
  function pintarAvisoRecepcion() {
    const box = $('ing-recep-aviso'), sel = $('movimiento-destino'), BR = window.SAR_BodegaRecepcion;
    if (!box || !BR) return;
    if (rec.motivo === 'devolucion') { box.innerHTML = ''; box.hidden = true; box.dataset.clave = ''; return; }
    const destNom = (sel && sel.value) || (rec.destino && rec.destino.nombre) || '';
    /* v21.354: si nada cambió no se repinta: al salir de otro campo se reemplazaba el botón y el primer clic se perdía */
    const recPrev = BR.recepcionDe ? BR.recepcionDe(destNom) : null, clave = destNom + '|' + ((recPrev && recPrev.name) || '');
    if (destNom && box.dataset.clave === clave && !box.hidden && box.innerHTML) return;
    box.dataset.clave = clave;
    const esRec = BR.pintarAvisoEn(box, destNom, {
      contexto: 'Destino de ingreso', compacto: true, conAccionConsolidar: false
    });
    if (esRec || !destNom) return;
    /* 4.384: sugerir la bodega de recepción transitoria activa de la principal (sin forzar) */
    const recSug = BR.recepcionDe ? BR.recepcionDe(destNom) : null;
    if (!recSug || !recSug.name) return;
    box.innerHTML = `<div class="brt-banner brt-banner--compact" role="status"><div class="brt-banner__body"><div class="brt-banner__head"><span class="brt-pill">RECEPCIÓN SUGERIDA</span><strong class="brt-banner__title">${esc(destNom)} tiene bodega de recepción activa: ${esc(recSug.name)}</strong></div><p class="brt-banner__text">Ingresar en ${esc(recSug.name)} evita que lo adeudado (sobregiro) de ${esc(destNom)} absorba este stock mientras se completa su inventario.</p></div><div class="brt-banner__actions"><button type="button" class="btn btn-primary btn-sm brt-btn-usar-recep" data-brt-dest="${esc(recSug.name)}">Ingresar en ${esc(recSug.name)}</button></div></div>`;
    box.hidden = false;
    const btnUsar = box.querySelector('.brt-btn-usar-recep');
    if (btnUsar) {
      btnUsar.addEventListener('click', () => {
        if (!sel) return;
        if (![...sel.options].some(o => o.value === recSug.name)) {
          const opN = document.createElement('option');
          opN.value = recSug.name;
          opN.textContent = recSug.name;
          if (recSug.id) opN.dataset.id = recSug.id;
          sel.appendChild(opN);
        }
        sel.value = recSug.name;
        leerEncabezado();
      });
    }
  }
  function pintarMotivos() {
    document.querySelectorAll('#ing-motivos [data-motivo]').forEach(b => {
      const m = b.dataset.motivo, off = m === 'devolucion' && !hayPO();
      b.setAttribute('aria-checked', String(rec.motivo === m)); b.classList.toggle('on', rec.motivo === m);
      b.setAttribute('aria-disabled', String(off)); b.classList.toggle('ing-chip--off', off);
      if (off) b.title = 'Disponible al publicar préstamos otorgados'; else b.removeAttribute('title');
    });
    const M = I() && I().MOTIVOS[rec.motivo];
    const ver = (id, si) => { const e = $(id); if (e) e.hidden = !si; };
    const esDev = rec.motivo === 'devolucion';
    const esDon = rec.motivo === 'donacion';
    ver('ing-f-destino', !esDev);
    ver('ing-f-origen', !esDev);
    ver('ing-f-tipocompra', !esDev);
    ver('ing-f-doc', !esDev);
    ver('ing-f-oc', false);
    ver('ing-f-acta', esDon);
    ver('ing-f-centro-dev', esDev);

    const lblProv = $('lbl-ingreso-proveedor');
    const pv = $('movimiento-proveedor');
    const lblDoc = $('ing-lbl-doc');
    const inpDoc = $('ing-doc-motivo');
    const nota = $('ing-motivo-nota');
    if (M) {
      if (lblProv) lblProv.innerHTML = esc(M.etiquetaOrigen || 'Proveedor / Origen') + (M.origenObligatorio === false ? ' <small>(opcional)</small>' : '');
      if (pv) pv.placeholder = rec.motivo === 'prestamo' ? 'Ej.: Hospital San José de Melipilla' : esDon ? 'Ej.: Rotary Club Melipilla' : 'Ej.: Cenabast, Bodega Corp (opcional)';
      if (lblDoc) lblDoc.innerHTML = esc(M.etiquetaDoc || 'Orden de compra o documento') + (M.docObligatorio ? '' : ' <small>(opcional)</small>');
      if (inpDoc) inpDoc.placeholder = esDon ? 'Ej.: Acta AD-2026-015' : rec.motivo === 'prestamo' ? 'Ej.: Memo 112 o Guía 450 (opcional)' : 'Ej.: Guía 4512 o 1298355-936-CM26 (opcional)';
      if (nota) {
        nota.hidden = false;
        nota.textContent = rec.motivo === 'prestamo' ? 'El préstamo queda pendiente de devolución.'
          : esDev ? 'Eliges el préstamo pendiente del centro; vuelve a la bodega de la que salió. No pide otro documento.'
            : esDon ? 'El acta de donación es obligatoria (N° y archivo).' + (rec.acta && rec.acta.nombre && !actaArchivo && !num(rec.acta.partes) ? ' Vuelve a adjuntar el archivo.' : '')
              : 'Los datos de cabecera aplican a todos los productos del carrito. Si el N° corresponde a una OC cargada, se bloqueará para recibirla por Seguimiento de OC.';
      }
    } else {
      if (lblProv) lblProv.innerHTML = 'Proveedor / Origen <small>(opcional)</small>';
      if (lblDoc) lblDoc.innerHTML = 'Orden de compra o documento <small>(opcional)</small>';
      if (nota) nota.hidden = true;
    }
    pintarAvisoRecepcion();
    const av = $('ing-motivo-aviso'); if (av) av.hidden = true;
    pintarAvisoRecepcion();
    pintarResumen();
  }
  async function elegirMotivo(m) {
    if (m === 'encontrado') {
      toast('Producto encontrado', 'Se registra en Regularización, con su motivo (diferencia de inventario).', 'info');
      window.location.hash = 'view-regularizacion'; if (window.SAR_Regularizacion) window.SAR_Regularizacion.activarModo('regularizacion'); return;
    }
    if (m === 'devolucion' && !hayPO()) { const a = $('ing-motivo-aviso'); a.textContent = 'Disponible al publicar préstamos otorgados.'; a.hidden = false; return; }
    if (m === rec.motivo) return;
    const cambiaDev = (m === 'devolucion') !== (rec.motivo === 'devolucion');
    if (rec.lineas.length && cambiaDev && !window.confirm('Al cambiar a este motivo se quitan los productos ya agregados. ¿Seguir?')) return;
    if (cambiaDev) rec.lineas = [];
    rec.motivo = m; asegurarOp(); guardar(); pintarMotivos(); pintarLista();
    if (m === 'devolucion') cargarCentrosDev();
    modoDevolucion();
  }
  function leerEncabezado() {
    const pv = $('movimiento-proveedor'), tc = $('movimiento-tipoCompra'), doc = $('ing-doc-motivo'), oc = $('ingreso-n-oc'), obs = $('movimiento-observaciones');
    rec.origen = pv ? limpio(pv.value) : '';
    rec.tipoCompra = tc ? limpio(tc.value) : '';
    rec.documento = doc ? limpio(doc.value) : '';
    rec.oc = oc ? limpio(oc.value) : '';
    rec.observaciones = obs ? limpio(obs.value) : '';
    const d = $('movimiento-destino'), op = d && d.selectedOptions && d.selectedOptions[0];
    if (rec.motivo !== 'devolucion') rec.destino = { nombre: d && d.value ? d.value : '', id: (op && op.dataset.id) || '' };
    guardar(); pintarAvisoRecepcion(); pintarResumen();
  }
  function ponerEncabezado() {
    if ($('movimiento-proveedor')) $('movimiento-proveedor').value = rec.origen || '';
    if ($('movimiento-tipoCompra')) $('movimiento-tipoCompra').value = rec.tipoCompra || '';
    if ($('ing-doc-motivo')) $('ing-doc-motivo').value = rec.documento || '';
    if ($('ingreso-n-oc')) $('ingreso-n-oc').value = rec.oc || '';
    if ($('movimiento-observaciones')) $('movimiento-observaciones').value = rec.observaciones || '';
    const d = $('movimiento-destino');
    if (d && rec.destino && rec.destino.nombre && [...d.options].some(o => o.value === rec.destino.nombre)) d.value = rec.destino.nombre;
    pintarAvisoRecepcion();
  }

  // ---------------- devolución de préstamos otorgados ----------------
  async function cargarCentrosDev() {
    const s = $('ing-centro-dev'); if (!s || !hayPO()) return;
    try { pendientesPO = await window.SAR_PrestamosOtorgados.pendientes(); } catch (e) { pendientesPO = []; }
    const centros = [...new Set(pendientesPO.map(p => p.centro).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    s.innerHTML = centros.length ? '<option value="">Elige el centro…</option>' + centros.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('') : '<option value="">No hay préstamos pendientes de devolución</option>';
    if (rec.centroDev && centros.includes(rec.centroDev)) s.value = rec.centroDev;
    modoDevolucion();
  }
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
  function aFechaInput(v) {
    const r = I() && I().vencimiento ? I().vencimiento(v) : { iso: '' };
    return r && r.iso ? r.iso : '';
  }
  function fechaCL(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}-${m[2]}-${m[1]}` : (iso || 'Sin venc.');
  }
  function elegirPrestamo() {
    const p = pendientesPO.find(x => x.id === $('ing-prestamo-sel').value); if (!p) return;
    $('ingreso-insumo').value = p.insumoName; $('ingreso-insumo').dataset.prestamo = p.id; $('ingreso-insumo').dataset.insumoId = p.insumoId;
    const loteVal = p.lote && p.lote !== 'MULTI-LOTE' ? p.lote : '';
    $('movimiento-lote').value = loteVal;
    if ($('ing-sin-lote')) { $('ing-sin-lote').checked = !loteVal || loteVal === 'S/L'; $('ing-sin-lote').dispatchEvent(new Event('change')); }
    const vIso = aFechaInput(p.venc);
    $('movimiento-fechaVto').value = vIso;
    if ($('ing-sin-vencimiento')) { $('ing-sin-vencimiento').checked = !vIso; $('ing-sin-vencimiento').dispatchEvent(new Event('change')); }
    seleccionarEmpaque('SUELTAS');
    $('movimiento-cantidad').value = p.pendiente; $('movimiento-cantidad').max = p.pendiente;
    rec.destino = { nombre: p.bodegaOrigen || 'Bodega Central', id: '' }; guardar(); pintarAvisoRecepcion(); pintarResumen(); actualizarPreviewEmpaque();
    setTimeout(() => $('movimiento-lote').focus(), 20);
  }

  // ---------------- paso 2: producto y empaque físico ----------------
  const cache = () => Array.isArray(window.insumosDataCache) ? window.insumosDataCache : [];
  function fichaPorNombre(nombre) {
    const k = I().norm(nombre), d = I().normBod((rec.destino && rec.destino.nombre) || 'Bodega Central');
    const l = cache().filter(x => x && I().norm(x.name) === k && x.status !== 'CUARENTENA' && !x.fusionadoEn && String(x.estado || '').toUpperCase() !== 'FUSIONADO');
    return l.find(x => I().normBod(x.location || x.bodegaNombre || 'Bodega Central') === d) || l[0] || null;
  }
  const esControlado = (x) => !!x && x.controlado != null && x.controlado !== false && String(x.controlado).trim() !== '';
  const refrigerado = (x) => !!x && (x.refrigerado === true || /refriger|2\s*°?\s*(a|-)\s*8|cadena de fr/i.test(String(x.conservacion || x.almacenamiento || '')));
  function separarTalla() {
    const ins = $('ingreso-insumo'), m = /^(.*?)\s+TALLA\s+([A-Z0-9.,/-]{1,12})$/i.exec(limpio(ins.value)); if (!m) return;
    const t = m[2].toUpperCase(), s = $('movimiento-talla'), o = $('movimiento-talla-otra');
    ins.value = m[1]; if ([...s.options].some(x => x.value === t)) { s.value = t; o.hidden = true; o.value = ''; } else { s.value = '__otra'; o.hidden = false; o.value = t; }
  }
  const nombreCompleto = () => {
    let n = limpio($('ingreso-insumo').value).toUpperCase();
    const s = $('movimiento-talla').value, t = s === '__otra' ? limpio($('movimiento-talla-otra').value).toUpperCase() : s;
    if (n && t && !/\bTALLA\s+\S+$/i.test(n)) n += ' TALLA ' + t;
    return n;
  };
  function alElegirProducto() {
    const ins = $('ingreso-insumo'); if (rec.motivo !== 'devolucion') { delete ins.dataset.insumoId; delete ins.dataset.prestamo; }
    const x = fichaPorNombre(nombreCompleto()) || fichaPorNombre(ins.value); separarTalla();
    const frio = $('ing-c-frio-w'); if (frio) frio.hidden = !refrigerado(x);
    if (x) {
      const t = $('movimiento-tipoInsumo'); if (x.tipoInsumo && t.value !== x.tipoInsumo) { t.value = x.tipoInsumo; t.dispatchEvent(new Event('change')); delete t.dataset.manual; }
      const c = $('movimiento-categoria'); if (c && x.category && [...c.options].some(o => o.value === x.category)) c.value = x.category;
      const mp = $('movimiento-codigoMP'); if (mp && x.codigoMP && !limpio(mp.value)) mp.value = String(x.codigoMP).replace(/\D/g, '');
      if (esControlado(x) && !I().ROLES_CONTROLADOS.includes(rol())) mostrarLectura(`${x.name} es medicamento controlado: solo un administrador lo ingresa en esta pantalla.`, 'mal');
    }
    const pc = num((leerLS(CLAVE_PC, {}) || {})[I().norm(nombreCompleto())]) || num(x && x.unidadesPorCaja);
    if (pc && $('ing-u-caja') && !$('ing-u-caja').value) { $('ing-u-caja').value = pc; actualizarPreviewEmpaque(); }
  }
  function categoriaPorTipo() {
    const c = $('movimiento-categoria'), t = $('movimiento-tipoInsumo').value; if (!c) return;
    const quiere = t === 'aseo' ? ['Aseo'] : t === 'oficina' ? ['Oficina', 'General'] : ['Insumo Médico', 'Insumos médicos'];
    const op = [...c.options].find(o => quiere.some(q => I().norm(q) === I().norm(o.value))); if (op && (!c.value || c.value === 'General' || c.dataset.auto === '1')) { c.value = op.value; c.dataset.auto = '1'; }
  }
  function vencAviso() {
    const sinV = !!($('ing-sin-vencimiento') && $('ing-sin-vencimiento').checked);
    const a = $('ing-venc-aviso'), fm = $('ing-f-venc-motivo');
    a.hidden = true; fm.hidden = true; a.classList.remove('ing-nota--mal');
    if (sinV) return;
    const v = I().vencimiento($('movimiento-fechaVto').value);
    if (v.error) { a.textContent = v.error; a.hidden = false; a.classList.add('ing-nota--mal'); }
    else if (v.nivel === 'vencido') { a.textContent = 'Ese lote ya venció: no se ingresa.'; a.hidden = false; a.classList.add('ing-nota--mal'); }
    else if (v.nivel === 'urgente') { a.textContent = `Vence en ${v.dias} días: escribe por qué se recibe igual.`; a.hidden = false; fm.hidden = false; }
    else if (v.nivel === 'aviso') { a.textContent = `Vence en ${v.dias} días (menos de 3 meses).`; a.hidden = false; }
  }

  // Empaque físico (Caja cerrada | Caja abierta | Unidades sueltas)
  function seleccionarEmpaque(modoEmp) {
    empaqueActual = ['CERRADA', 'ABIERTA', 'SUELTAS'].includes(modoEmp) ? modoEmp : 'CERRADA';
    const setBtn = (id, on) => {
      const b = $(id); if (!b) return;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('btn-primary', on);
      b.classList.toggle('btn-outline', !on);
    };
    setBtn('ing-emp-cerrada', empaqueActual === 'CERRADA');
    setBtn('ing-emp-abierta', empaqueActual === 'ABIERTA');
    setBtn('ing-emp-sueltas', empaqueActual === 'SUELTAS');

    if ($('ing-g-cerrada')) $('ing-g-cerrada').hidden = empaqueActual !== 'CERRADA';
    if ($('ing-f-cantidad')) $('ing-f-cantidad').hidden = empaqueActual === 'CERRADA';
    if ($('ing-g-uint')) $('ing-g-uint').hidden = empaqueActual === 'SUELTAS';
    if ($('ing-g-sueltas-opt')) $('ing-g-sueltas-opt').hidden = empaqueActual !== 'SUELTAS';
    const lblQ = $('ing-lbl-cantidad');
    if (lblQ) lblQ.textContent = empaqueActual === 'ABIERTA' ? 'Cantidad contada en la caja (u.)' : 'Cantidad total (u.)';
    actualizarPreviewEmpaque();
  }
  function datosEmpaqueActual() {
    if (empaqueActual === 'CERRADA') {
      const pc = Math.max(0, Math.floor(num($('ing-u-caja') && $('ing-u-caja').value)));
      const uI = Math.max(0, Math.floor(num($('ing-u-interior') && $('ing-u-interior').value)));
      const conUni = uI > 1 && uI < pc && !!($('ing-etq-u') && $('ing-etq-u').checked);
      return {
        empaque: 'CERRADA',
        modo: 'cajas',
        cajas: Math.max(0, Math.floor(num($('ing-n-cajas') && $('ing-n-cajas').value))),
        porCaja: pc,
        uInterior: uI,
        etiquetarUnidades: conUni,
        cantidad: 0,
        sueltas: 0
      };
    }
    if (empaqueActual === 'ABIERTA') {
      const qA = Math.max(0, Math.floor(num($('movimiento-cantidad') && $('movimiento-cantidad').value)));
      const uI = Math.max(0, Math.floor(num($('ing-u-interior') && $('ing-u-interior').value)));
      const conUni = uI > 1 && uI < qA && !!($('ing-etq-u') && $('ing-etq-u').checked);
      return {
        empaque: 'ABIERTA',
        modo: 'unidades',
        cantidad: qA,
        uInterior: uI,
        etiquetarUnidades: conUni,
        cajas: 1,
        porCaja: 0,
        sueltas: 0
      };
    }
    return {
      empaque: 'SUELTAS',
      modo: 'unidades',
      cantidad: Math.max(0, Math.floor(num($('movimiento-cantidad') && $('movimiento-cantidad').value))),
      generarEtiquetasSueltas: !!($('ing-sueltas-etq') && $('ing-sueltas-etq').checked),
      uInterior: 0,
      etiquetarUnidades: false,
      cajas: 0,
      porCaja: 0,
      sueltas: 0
    };
  }
  function montarGuiasEmpaque() {
    const B = window.SAR_Bultos; if (!B || !B.htmlGuiaEmpaque) return;
    const put = (id, html) => { const el = $(id); if (el && !el.dataset.ok) { el.innerHTML = html; el.dataset.ok = '1'; } };   /* guardian-ok: htmlGuiaEmpaque devuelve SVG estático */
    put('ing-guia-cajas', B.htmlGuiaEmpaque('cajas'));
    put('ing-guia-pc', B.htmlGuiaEmpaque('porCaja'));
    put('ing-guia-cant', B.htmlGuiaEmpaque('porCaja'));
    put('ing-guia-int', B.htmlGuiaEmpaque('interior', { id: 'ing-guia-int-svg', valor: num($('ing-u-interior') && $('ing-u-interior').value), conUnidades: !!($('ing-etq-u') && $('ing-etq-u').checked) }));
    const slot3 = $('ing-etq-u-slot');
    if (slot3 && !slot3.dataset.ok && B.htmlTarjeta3erNivel) {
      slot3.innerHTML = B.htmlTarjeta3erNivel({ idWrap: 'ing-etq-u-w', idChk: 'ing-etq-u', oculto: true, unidades: 0 });   /* guardian-ok: htmlTarjeta3erNivel escapa con esc() */
      slot3.dataset.ok = '1';
      const chk3 = $('ing-etq-u');
      if (chk3) chk3.addEventListener('change', actualizarPreviewEmpaque);
    }
  }
  function actualizarPreviewEmpaque() {
    montarGuiasEmpaque();
    const prev = $('ing-etq-preview'), av = $('ing-etq-aviso'), vol = $('ing-etq-vol');
    const uWrap = $('ing-etq-u-w'), uChk = $('ing-etq-u');
    const emp = datosEmpaqueActual();
    const porCajaRef = empaqueActual === 'ABIERTA' ? emp.cantidad : emp.porCaja;
    const permite3N = empaqueActual !== 'SUELTAS' && emp.uInterior > 1 && emp.uInterior < porCajaRef;
    if (!permite3N && uChk) { uChk.checked = false; emp.etiquetarUnidades = false; }
    const B = window.SAR_Bultos;
    const plan = (I() && I().planEtiquetasLinea) ? I().planEtiquetasLinea(emp) : { totalUnidades: 0, resumenTexto: '' };
    if (uWrap && B && B.actualizarTarjeta3erNivel) {
      B.actualizarTarjeta3erNivel(uWrap, { visible: permite3N, checked: !!emp.etiquetarUnidades, unidades: plan.totalUnidades });
    } else if (uWrap) {
      uWrap.hidden = !permite3N;
    }
    const gInt = $('ing-guia-int-svg');
    if (gInt && B && B.actualizarGuiaInterior) B.actualizarGuiaInterior(gInt, emp.uInterior, !!emp.etiquetarUnidades);
    const b0 = $('ing-btn-int-0'), b1 = $('ing-btn-int-1');
    if (b0) b0.classList.toggle('on', emp.uInterior === 0);
    if (b1) b1.classList.toggle('on', emp.uInterior === 1);
    if (!prev || !I() || !I().planEtiquetasLinea) return;
    if (!(plan.totalUnidades > 0)) {
      prev.textContent = empaqueActual === 'CERRADA'
        ? 'Indica cajas iguales y unidades por caja para ver el desglose'
        : 'Indica las unidades para ver el desglose';
      if (av) { av.hidden = true; av.textContent = ''; }
      if (vol) { vol.hidden = true; vol.textContent = ''; }
      return;
    }
    if (empaqueActual !== 'SUELTAS' && B && B.resumenEmpaqueExplicito) {
      const rE = B.resumenEmpaqueExplicito({
        estadoCaja: empaqueActual,
        cajas: emp.cajas,
        porCaja: porCajaRef,
        total: empaqueActual === 'ABIERTA' ? emp.cantidad : 0,
        uInterior: emp.uInterior,
        etiquetarUnidades: !!emp.etiquetarUnidades
      });
      prev.innerHTML = `${rE.resumenHtml} · Total stock: <b>${fmt(rE.totalUnidades)} u.</b>`;   /* guardian-ok: resumenHtml escapa con esc()/Number() */
      if (av) { av.hidden = !rE.avisoIgualCaja; av.textContent = rE.avisoIgualCaja; }
      if (vol) { vol.hidden = !rE.avisoVolumen; vol.textContent = rE.avisoVolumen; }
      return;
    }
    prev.innerHTML = `<b>${esc(plan.resumenTexto)}</b> · Total: <b>${esc(fmt(plan.totalUnidades))} u.</b>`;
    if (av) { av.hidden = true; av.textContent = ''; }
    if (vol) { vol.hidden = true; vol.textContent = ''; }
  }

  function controlAviso() {
    const ok = $('ing-c-embalaje').checked && $('ing-c-producto').checked && ($('ing-c-frio-w').hidden || $('ing-c-frio').checked);
    $('ing-f-reparo').hidden = ok; if (ok) $('ing-reparo').value = '';
  }
  function lineaDelFormulario() {
    const ins = $('ingreso-insumo'), emp = datosEmpaqueActual(), frioVis = !$('ing-c-frio-w').hidden;
    const conforme = $('ing-c-embalaje').checked && $('ing-c-producto').checked && (!frioVis || $('ing-c-frio').checked);
    const cat = $('movimiento-categoria').value;
    const archEl = $('ingreso-archivo-respaldo'), arch = archEl && archEl.files && archEl.files[0];
    const sinLote = !!($('ing-sin-lote') && $('ing-sin-lote').checked);
    const sinVencimiento = !!($('ing-sin-vencimiento') && $('ing-sin-vencimiento').checked);
    return {
      id: Math.random().toString(36).slice(2, 9),
      nombre: nombreCompleto(),
      tipoInsumo: $('movimiento-tipoInsumo').value,
      categoria: cat && cat !== '__nueva__' ? cat : 'General',
      lote: sinLote ? '' : limpio($('movimiento-lote').value).toUpperCase(),
      vence: sinVencimiento ? '' : limpio($('movimiento-fechaVto').value),
      sinLote,
      sinVencimiento,
      vencMotivo: sinVencimiento ? '' : limpio($('ing-venc-motivo').value),
      ...emp,
      control: conforme ? { conforme: true } : { conforme: false, embalaje: $('ing-c-embalaje').checked, producto: $('ing-c-producto').checked, ...(frioVis ? { frio: $('ing-c-frio').checked } : {}), reparo: limpio($('ing-reparo').value) },
      ...(gtinPendiente ? { gtin: { gtin14: gtinPendiente.gtin14, nivel: emp.empaque === 'CERRADA' ? 'caja' : 'unidad', porEnvase: emp.empaque === 'CERRADA' ? Math.floor(num(emp.porCaja)) || 1 : 1 } } : {}),
      ...(ins.dataset.insumoId ? { insumoId: ins.dataset.insumoId } : {}),
      ...(ins.dataset.prestamo ? { prestamoId: ins.dataset.prestamo } : {}),
      codigoMP: limpio($('movimiento-codigoMP').value).replace(/\D/g, ''),
      purchaseType: rec.tipoCompra || '',
      observaciones: '',
      docNombre: arch ? arch.name : ''
    };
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
    if (l.empaque === 'CERRADA' && l.porCaja > 0) { const m = leerLS(CLAVE_PC, {}) || {}; m[I().norm(l.nombre)] = l.porCaja; guardarLS(CLAVE_PC, m); }
    try { const mem = (leerLS('sar_nombres_ingreso', []) || []).filter(n => String(n).toLowerCase() !== l.nombre.toLowerCase()); mem.unshift(l.nombre); guardarLS('sar_nombres_ingreso', mem.slice(0, 300)); } catch (e) { /* sin almacenamiento */ }
    if (window.SAR_LectorCodigos && window.SAR_LectorCodigos.agregado) window.SAR_LectorCodigos.agregado({ modo: 'cantidad', texto: `${l.nombre} · ${fmt(I().cantidadDe(l))} u.` });
    limpiarProducto(); pintarLista(); pintarResumen();
    const p = $('ingreso-pistola'); if (p) p.focus({ preventScroll: true });
  }
  function primerFaltante(msg) {
    const ir = (id) => { const e = $(id); if (e && !e.hidden && !e.disabled) { e.focus(); return true; } return false; };
    if (/producto|controlado|préstamo/i.test(msg)) ir(rec.motivo === 'devolucion' ? 'ing-prestamo-sel' : 'ingreso-insumo');
    else if (/lote/i.test(msg) && !/venc/i.test(msg)) ir('movimiento-lote');
    else if (/venc|venció|día|fecha/i.test(msg)) ir(/por qué/.test(msg) ? 'ing-venc-motivo' : 'movimiento-fechaVto');
    else if (/cajas iguales/i.test(msg)) ir('ing-n-cajas');
    else if (/unidades por caja/i.test(msg)) ir('ing-u-caja');
    else if (/etiqueta interior/i.test(msg)) ir('ing-u-interior');
    else if (/cantidad/i.test(msg)) ir(empaqueActual === 'CERRADA' ? 'ing-u-caja' : 'movimiento-cantidad');
    else if (/problema/i.test(msg)) ir('ing-reparo');
  }
  /** Limpia solo los campos del producto; conserva la cabecera de recepción (motivo, bodega destino, proveedor, tipo compra, documento y observaciones). */
  function limpiarProducto() {
    ['ingreso-insumo', 'movimiento-lote', 'movimiento-fechaVto', 'movimiento-cantidad', 'ing-u-caja', 'ing-venc-motivo', 'ing-reparo', 'movimiento-codigoMP', 'movimiento-talla-otra'].forEach(id => { const e = $(id); if (e) e.value = ''; });
    if ($('ing-n-cajas')) $('ing-n-cajas').value = '1';
    if ($('ing-u-interior')) $('ing-u-interior').value = '0';
    if ($('ing-etq-u')) $('ing-etq-u').checked = false;
    if ($('ing-etq-u-w') && window.SAR_Bultos && window.SAR_Bultos.actualizarTarjeta3erNivel) {
      window.SAR_Bultos.actualizarTarjeta3erNivel($('ing-etq-u-w'), { visible: false, checked: false, unidades: 0 });
    } else if ($('ing-etq-u-w')) $('ing-etq-u-w').hidden = true;
    if ($('ing-sueltas-etq')) $('ing-sueltas-etq').checked = false;
    $('movimiento-talla').value = ''; $('movimiento-talla-otra').hidden = true;
    if ($('ing-sin-lote')) { $('ing-sin-lote').checked = false; $('ing-sin-lote').dispatchEvent(new Event('change')); }
    if ($('ing-sin-vencimiento')) { $('ing-sin-vencimiento').checked = false; $('ing-sin-vencimiento').dispatchEvent(new Event('change')); }
    ['ing-c-embalaje', 'ing-c-producto', 'ing-c-frio'].forEach(id => { if ($(id)) $(id).checked = true; });
    if ($('ing-c-frio-w')) $('ing-c-frio-w').hidden = true;
    controlAviso();
    if ($('ingreso-archivo-respaldo')) $('ingreso-archivo-respaldo').value = '';
    const ins = $('ingreso-insumo'); delete ins.dataset.insumoId; delete ins.dataset.prestamo;
    const ps = $('ing-prestamo-sel'); if (ps) ps.value = '';
    $('ing-venc-aviso').hidden = true; $('ing-f-venc-motivo').hidden = true;
    if ($('lbl-simulacion-stock')) $('lbl-simulacion-stock').textContent = '';
    gtinPendiente = null; mostrarLectura('');
    const t = $('movimiento-tipoInsumo'); delete t.dataset.manual;
    seleccionarEmpaque('CERRADA');
  }

  // ---------------- pistola (SAR_LectorCodigos) ----------------
  function mostrarLectura(texto, tipo) { const e = $('ing-lectura'); if (!e) return; e.hidden = !texto; e.textContent = texto || ''; e.className = 'ing-lectura' + (tipo ? ' ing-lectura--' + tipo : ''); }
  async function leerCodigo(texto, c) {
    if (!rec.motivo) { toast('Falta el motivo', 'Primero elige por qué entra (paso 1).', 'warning'); return; }
    const f = window.firebaseFirestore, db = window.firebaseDb, ins = $('ingreso-insumo'), lote = $('movimiento-lote'), venc = $('movimiento-fechaVto');
    const foco = () => {
      const sinL = !!($('ing-sin-lote') && $('ing-sin-lote').checked);
      const sinV = !!($('ing-sin-vencimiento') && $('ing-sin-vencimiento').checked);
      const id = !limpio(lote.value) && !sinL ? 'movimiento-lote' : !limpio(venc.value) && !sinV ? 'movimiento-fechaVto' : (empaqueActual === 'CERRADA' ? 'ing-u-caja' : 'movimiento-cantidad');
      const el = $(id); if (el) el.focus();
    };
    if (c.clase === 'gs1' || c.clase === 'gtin') {
      if (c.lote) {
        if ($('ing-sin-lote')) { $('ing-sin-lote').checked = false; $('ing-sin-lote').dispatchEvent(new Event('change')); }
        lote.value = c.lote;
      }
      if (c.vence) {
        if ($('ing-sin-vencimiento')) { $('ing-sin-vencimiento').checked = false; $('ing-sin-vencimiento').dispatchEvent(new Event('change')); }
        venc.value = aFechaInput(c.vence);
        vencAviso();
      }
      let ix = null; try { const s = await f.getDoc(f.doc(f.collection(db, 'Contadores'), 'gtin-' + c.gtin14)); if (s.exists()) ix = s.data(); } catch (e) { /* sin conexión */ }
      if (ix) {
        const x = cache().find(i => ix.codigoSAR && i.codigoSAR === ix.codigoSAR) || cache().find(i => I().norm(i.name) === I().norm(ix.nombre));
        ins.value = (x && x.name) || ix.nombre; gtinPendiente = null; alElegirProducto();
        if (ix.nivel === 'caja' && num(ix.porEnvase) > 1) { seleccionarEmpaque('CERRADA'); $('ing-u-caja').value = ix.porEnvase; actualizarPreviewEmpaque(); }
        mostrarLectura(`Código ${c.gtin14} → ${(x && x.name) || ix.nombre}${ix.nivel === 'caja' ? ` (caja de ${num(ix.porEnvase)})` : ''}.`, 'ok'); foco(); return;
      }
      gtinPendiente = { gtin14: c.gtin14 };
      mostrarLectura(`Código nuevo ${c.gtin14}: escribe o elige el producto; al agregarlo queda asociado a él.`, 'nuevo'); ins.focus(); return;
    }
    if (c.clase === 'folio') {
      const B = window.SAR_Bultos; let b = null; try { b = B && B.leerLeido ? (await B.leerLeido(texto)).b : null; } catch (e) { b = null; }
      if (!b) { mostrarLectura(`${c.folios[0]} no existe en el sistema.`, 'mal'); return; }
      ins.value = b.nombre || '';
      if (b.lote && b.lote !== 'S/L') { if ($('ing-sin-lote')) { $('ing-sin-lote').checked = false; $('ing-sin-lote').dispatchEvent(new Event('change')); } lote.value = b.lote; }
      const vIso = aFechaInput(b.vence);
      if (vIso) { if ($('ing-sin-vencimiento')) { $('ing-sin-vencimiento').checked = false; $('ing-sin-vencimiento').dispatchEvent(new Event('change')); } venc.value = vIso; }
      alElegirProducto(); vencAviso();
      mostrarLectura(`Etiqueta ${b.folio} (${b.nombre}, en ${b.bodegaActual || b.bodega || 'sin bodega'}): esa caja ya está registrada; revisa que no sea un ingreso repetido.`, 'nuevo'); foco(); return;
    }
    let p = window.SAR_LectorCodigos && window.SAR_LectorCodigos.buscarPorCodigo ? window.SAR_LectorCodigos.buscarPorCodigo(c.codigo, cache()) : null;
    if (!p) {
      const k = String(c.codigo || '').trim().toUpperCase();
      for (const [campo, v] of [['codigoMP', k.replace(/\D/g, '')], ['codigoSAR', k]]) { if (p || !v) continue; try { const sn = await f.getDocs(f.query(f.collection(db, 'Insumos'), f.where(campo, '==', v), f.limit(5))); sn.forEach(d => { if (!p && d.data().status !== 'CUARENTENA') p = { id: d.id, ...d.data() }; }); } catch (e) { /* sin conexión */ } }
    }
    if (p) { ins.value = p.name || p.nombre || ''; alElegirProducto(); mostrarLectura(`Código ${c.codigo} → ${ins.value}.`, 'ok'); foco(); return; }
    mostrarLectura(`No reconozco «${String(c.codigo).slice(0, 40)}». Si es el código del proveedor, escribe el producto (por ahora solo se asocian códigos del fabricante EAN/GS1).`, 'mal'); ins.focus();
  }

  // ---------------- paso 3: lista del carrito ----------------
  function pintarLista() {
    const box = $('ing-lista'); if (!box) return; const n = rec.lineas.length;
    const fila = (l, i) => {
      const q = I().cantidadDe(l);
      const lvObj = I().loteVence(l);
      const plan = I().planEtiquetasLinea ? I().planEtiquetasLinea(l) : null;
      const lv = `Lote ${esc(lvObj.lote)} · ${lvObj.vence === 'N/A' ? 'Sin vencimiento' : 'Vence ' + esc(fechaCL(lvObj.vence))}`;
      const etqTxt = plan && plan.modoEmpaque ? plan.resumenTexto : (l.modo === 'cajas' ? `${num(l.cajas)} × ${num(l.porCaja)}${num(l.sueltas) ? ' + ' + num(l.sueltas) : ''}` : '');
      return `<li class="ing-item"><div class="ing-item__d"><b>${esc(l.nombre)}</b><span>${lv}${l.gtin ? ' · código ' + esc(l.gtin.gtin14) : ''}</span>
        ${etqTxt ? `<span class="ing-item__etq">${esc(etqTxt)}</span>` : ''}
        <span class="${l.control && l.control.conforme === false ? 'ing-mal' : 'ing-ok'}">${l.control && l.control.conforme === false ? 'Con reparo: ' + esc(l.control.reparo) : 'Conforme'}</span></div>
        <div class="ing-item__q"><b>${fmt(q)} u.</b>${plan && plan.totalEtiquetas ? `<small>${Number(plan.totalEtiquetas)} etq.</small>` : ''}</div>
        <button type="button" class="ing-quitar" data-quitar="${num(i)}" aria-label="Quitar ${esc(l.nombre)}"><i class="ph-bold ph-x" aria-hidden="true"></i></button></li>`;
    };
    box.innerHTML = (ultimoQuitado ? `<div class="ing-deshacer" role="status">Quitaste ${esc(ultimoQuitado.l.nombre)}. <button type="button" class="ing-link" data-deshacer="1">Deshacer</button></div>` : '')
      + (n ? `<ul class="ing-items">${rec.lineas.map(fila).join('')}</ul>` : '<div class="ing-vacio"><i class="ph-bold ph-package" aria-hidden="true"></i><p>Aún no agregas productos.</p><small>Pistolea un código o escribe el producto en el paso 2.</small></div>');   // guardian-ok: fila() escapa cada dato con esc() y Number()
  }
  function pintarResumen() {
    const M = I() && I().MOTIVOS[rec.motivo], n = rec.lineas.length, u = rec.lineas.reduce((t, l) => t + I().cantidadDe(l), 0);
    const totEtq = rec.lineas.reduce((t, l) => t + (I() && I().planEtiquetasLinea ? I().planEtiquetasLinea(l).totalEtiquetas : 0), 0);
    const dl = $('ing-resumen'); if (!dl) return;
    const fila = (t, v, apagado) => `<dt>${esc(t)}</dt><dd${apagado ? ' class="ing-apagado"' : ''}>${esc(v)}</dd>`;
    dl.innerHTML = fila('Motivo', M ? M.nombre : 'Sin elegir', !M)
      + fila('Bodega destino', (rec.destino && rec.destino.nombre) || 'Falta', !(rec.destino && rec.destino.nombre))
      + (rec.motivo && rec.motivo !== 'devolucion' ? fila(M.etiquetaOrigen || 'Proveedor / Origen', rec.origen || (M.origenObligatorio === false ? 'Opcional' : 'Falta'), !rec.origen) : '')
      + (rec.motivo === 'devolucion' ? fila('Centro', rec.centroDev || 'Falta', !rec.centroDev) : '')
      + (rec.tipoCompra ? fila('Tipo de compra', rec.tipoCompra) : '')
      + (rec.documento ? fila(M && M.etiquetaDoc ? M.etiquetaDoc : 'Documento', rec.documento) : '')
      + fila('Productos', n ? `${n} · ${fmt(u)} u.${totEtq ? ` · ${totEtq} etiqueta${totEtq === 1 ? '' : 's'}` : ''}` : 'Ninguno', !n);
    const b = $('ing-confirmar'); b.textContent = n ? `Confirmar recepción (${n} producto${n === 1 ? '' : 's'})` : 'Confirmar recepción'; b.disabled = ocupado;
    const bar = $('ing-barra'); if (bar) { bar.hidden = !n && !rec.motivo; $('ing-barra-n').textContent = `${n} producto${n === 1 ? '' : 's'} · ${fmt(u)} u.`; $('ing-barra-sub').textContent = M ? `${M.corto}${rec.origen || rec.centroDev ? ' · ' + (rec.origen || rec.centroDev) : ''}` : 'Elige por qué entra'; $('ing-confirmar-movil').disabled = ocupado; }
  }

  // ---------------- abrir modal unificado de impresión (mismo que Regularización) ----------------
  async function abrirModalEtiquetasBultos(bultos, titulo, subtitulo) {
    const B = window.SAR_Bultos;
    if (!B || !B.modalSeleccionImpresion || !bultos || !bultos.todos || !bultos.todos.length) return;
    await B.modalSeleccionImpresion({
      titulo: titulo || 'Imprimir etiquetas generadas',
      subtitulo: subtitulo || '',
      padre: bultos.maestras[0] || null,
      maestras: bultos.maestras || [],
      interiores: bultos.interiores || [],
      unidades: bultos.unidades || [],
      preseleccionarPadre: !!(bultos.maestras && bultos.maestras.length),
      preseleccionarInteriores: !!(bultos.interiores && bultos.interiores.length),
      preseleccionarUnidades: !!(bultos.unidades && bultos.unidades.length),
      textoGuardar: 'Solo guardar (imprimir después)'
    });
  }

  async function abrirImpresionReciente(info) {
    const f = window.firebaseFirestore, db = window.firebaseDb, B = window.SAR_Bultos;
    if (!f || !db || !B || !B.modalSeleccionImpresion) { toast('Etiquetas', 'El módulo de etiquetas aún no carga.', 'warning'); return; }
    const opId = limpio(info && info.opId);
    let folios = Array.isArray(info && info.bultos) ? info.bultos.filter(Boolean) : [];
    let titulo = `Etiquetas · ${limpio(info && info.folio) || 'Ingreso sin OC'}`;
    let subtitulo = limpio(info && info.nombre);
    try {
      let maestras = [], interiores = [], unidades = [];
      if (opId) {
        const rs = await f.getDoc(f.doc(f.collection(db, 'Contadores'), 'ing-rec-' + opId));
        if (rs.exists()) {
          const rd = rs.data();
          if (rd.folio) titulo = `Ingreso ${rd.folio} · Imprimir etiquetas`;
          const fM = Array.isArray(rd.bultosPrincipales) ? rd.bultosPrincipales : [];
          const fI = Array.isArray(rd.bultosInteriores) ? rd.bultosInteriores : [];
          const fU = Array.isArray(rd.bultosUnidades) ? rd.bultosUnidades : [];
          const leerTodos = async (arr) => (await Promise.all(arr.map(fo => f.getDoc(f.doc(f.collection(db, 'Contadores'), 'bulto-' + fo)).then(s => s.exists() ? s.data() : null).catch(() => null)))).filter(Boolean);
          [maestras, interiores, unidades] = await Promise.all([leerTodos(fM), leerTodos(fI), leerTodos(fU)]);
          // Si los bultos originales fueron anulados por «Editar desglose», cargar la tanda activa vigente de este ingresoOpId
          if (B.esAnulado && maestras.length && maestras.every(B.esAnulado) && B.listar) {
            const act = (await B.listar(0, { unidades: true })).filter(x => x && x.ingresoOpId === opId);
            if (act.length) {
              maestras = act.filter(x => x.nivel !== 'interior' && x.nivel !== 'unidad');
              interiores = act.filter(x => x.nivel === 'interior');
              unidades = act.filter(x => x.nivel === 'unidad');
            }
          }
        }
      }
      if (!maestras.length && !interiores.length && !unidades.length && folios.length) {
        const docs = (await Promise.all(folios.map(fo => f.getDoc(f.doc(f.collection(db, 'Contadores'), 'bulto-' + fo)).then(s => s.exists() ? s.data() : null).catch(() => null)))).filter(Boolean);
        maestras = docs.filter(d => d.nivel !== 'interior' && d.nivel !== 'unidad');
        unidades = docs.filter(d => d.nivel === 'unidad');
        const hijosFolios = [...new Set(maestras.flatMap(m => Array.isArray(m.hijos) ? m.hijos : []))];
        interiores = docs.filter(d => d.nivel === 'interior');
        if (hijosFolios.length && !interiores.length) {
          interiores = (await Promise.all(hijosFolios.map(fo => f.getDoc(f.doc(f.collection(db, 'Contadores'), 'bulto-' + fo)).then(s => s.exists() ? s.data() : null).catch(() => null)))).filter(Boolean);
        }
      }
      const todos = [...maestras, ...interiores, ...unidades];
      if (!todos.length) { toast('Sin etiquetas', 'Esta recepción no generó etiquetas registradas en el sistema.', 'info'); return; }
      await abrirModalEtiquetasBultos({ maestras, interiores, unidades, todos }, titulo, subtitulo);
    } catch (e) {
      toast('Etiquetas', (e && e.message) || 'No se pudieron cargar las etiquetas de esta recepción.', 'error');
    }
  }

  // ---------------- confirmar ----------------
  function armar() {
    leerEncabezado();
    return {
      opId: rec.opId, folio: rec.folio, motivo: rec.motivo,
      origen: rec.motivo === 'devolucion' ? rec.centroDev : rec.origen,
      tipoCompra: rec.tipoCompra,
      documento: rec.documento,
      oc: rec.oc,
      observaciones: rec.observaciones,
      destino: rec.destino,
      ...(rec.motivo === 'donacion' ? { acta: rec.acta || (actaArchivo ? { nombre: actaArchivo.name, mime: actaArchivo.type, tamano: actaArchivo.size } : null) } : {}),
      ...(rec.excepcionOC ? { excepcionOC: rec.excepcionOC } : {}),
      lineas: rec.lineas.map(l => ({ ...l, purchaseType: l.purchaseType || rec.tipoCompra || '' }))
    };
  }
  function errores(lista) { const e = $('ing-errores'); if (!e) return; e.hidden = !lista.length; e.innerHTML = lista.length ? `<b>Antes de confirmar:</b><ul>${lista.slice(0, 6).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''; }
  async function confirmar() {
    if (ocupado) return; asegurarOp();
    const r = armar(), errs = I().validar(r); errores(errs);
    if (errs.length) { toast('Falta información', errs[0], 'warning'); if (!rec.motivo) $('ing-motivos').scrollIntoView({ block: 'center' }); return; }
    ocupado = true; pintarResumen(); const P = window.SAR_Progreso, prog = P && P.iniciar ? P.iniciar('Confirmando la recepción…', ['Grabando stock y etiquetas']) : null;
    try {
      const C = window.SAR_Cola, enLinea = !C || !C.hayConexion || await C.hayConexion();
      if (rec.motivo === 'donacion' && !num(rec.acta && rec.acta.partes)) {
        if (!enLinea) throw new Error('La donación necesita internet para subir el acta. Vuelve a confirmar con conexión (la lista queda guardada).');
        if (!actaArchivo) throw new Error('Vuelve a adjuntar el archivo del acta de donación.');
        rec.acta = await I().subirActa(rec.opId, actaArchivo, new Uint8Array(await actaArchivo.arrayBuffer())); guardar(); r.acta = rec.acta;
      }
      if (!enLinea && C && C.encolar) {
        try { await I().prepararFichas(r, { cache: Array.isArray(window.insumosDataCache) ? window.insumosDataCache : null }); }
        catch (e) { if (e && e.code === 'sar/ficha-sin-decidir') throw e; console.warn('[Ingresos sin OC] sin datos para revisar parecidos antes de encolar:', e); }
        const fol = window.SAR_Folio ? window.SAR_Folio.provisional('ING') : 'ING-P';
        C.encolar({ tipo: 'ingreso-lote', titulo: `Ingreso sin OC ${fol} · ${r.lineas.length} producto(s) → ${r.destino.nombre}`, datos: { ...r, folioProvisional: fol, en: new Date().toISOString() } });
        toast('Sin internet: recepción en cola', `${fol}: ${r.lineas.length} producto(s) se ingresan apenas vuelva la conexión (mantén el Visor abierto).`, 'info');
        await terminar(null); return;
      }
      const res = await I().confirmar(r, { alFolio: (fo) => { rec.folio = fo; guardar(); } });
      const ya = Array.isArray(res.yaEstaban) ? res.yaEstaban : [];
      const nEtq = (res.bultos && res.bultos.todos) ? res.bultos.todos.length : 0;
      toast(res.repetido ? 'Ya estaba confirmada' : 'Recepción confirmada', res.repetido ? 'Esta recepción ya había quedado grabada (no se duplicó).' : `${res.folio || 'Ingreso'}: ${r.lineas.length - ya.length} producto(s), ${fmt(res.unidades)} u. en ${r.destino.nombre}${nEtq ? ` · ${nEtq} etiqueta(s) generadas` : ''}.` + (ya.length ? ` Ya estaban grabados (no se duplicaron): ${ya.join(', ')}.` : ''), 'success');
      if (prog && prog.cerrar) prog.cerrar();
      await terminar(res, r);
    } catch (e) {
      console.error('[Ingresos sin OC]', e);
      if (e && e.code === 'sar/oc-cargada') return ocCargada(e);
      const red = /unavailable|offline|network|failed to fetch|deadline/i.test(String((e && (e.code || '')) + ' ' + (e && e.message)));
      errores([red ? 'Se cortó la conexión. Vuelve a tocar Confirmar: la recepción no se duplica.' : ((e && e.message) || String(e))]);
      toast('No se confirmó', red ? 'Se cortó la conexión: vuelve a confirmar (no se duplica).' : ((e && e.message) || String(e)).split('\n')[0], 'error');
    } finally { ocupado = false; if (prog && prog.cerrar) prog.cerrar(); pintarResumen(); }
  }
  async function terminar(res, r) {
    const bultos = (res && res.bultos && res.bultos.todos && res.bultos.todos.length) ? res.bultos : null;
    const folioRes = (res && res.folio) || 'Ingreso sin OC';
    const subTitulo = r && r.lineas && r.lineas.length > 1 ? `${r.lineas.length} productos · ${fmt(res ? res.unidades : 0)} u.` : ((r && r.lineas && r.lineas[0] && r.lineas[0].nombre) || '');
    const destino = rec.destino, motivo = rec.motivo, origen = rec.origen, tipoCompra = rec.tipoCompra;
    rec = vacio(); rec.motivo = motivo; rec.origen = origen; rec.tipoCompra = tipoCompra; rec.destino = destino;
    actaArchivo = null; ultimoQuitado = null; guardar(); errores([]);
    ['ing-doc-motivo', 'ingreso-n-oc', 'movimiento-observaciones'].forEach(id => { if ($(id)) $(id).value = ''; });
    if ($('ing-acta-archivo')) $('ing-acta-archivo').value = '';
    pintarMotivos(); pintarLista(); pintarResumen(); limpiarProducto();
    if (typeof window.__recargarNombresIngreso === 'function') window.__recargarNombresIngreso();
    if (typeof window.loadFirstPage === 'function') try { window.loadFirstPage(); } catch (e) { /* sin tabla */ }
    if (bultos) {
      await abrirModalEtiquetasBultos(bultos, `Ingreso ${folioRes} · Imprimir etiquetas`, subTitulo);
    }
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
    const main = document.querySelector('.main-content'); if (main) main.scrollTop = 0; try { window.scrollTo(0, 0); } catch (e) { /* sin ventana */ }
    setTimeout(() => { const p = $('ingreso-pistola'); if (p && !document.querySelector('.sar-conf, .modal-overlay[style*="flex"]')) p.focus({ preventScroll: true }); if (main) main.scrollTop = 0; }, 60);
    if (window.SAR_BodegaRecepcion && window.SAR_BodegaRecepcion.cargarBodegas) {
      window.SAR_BodegaRecepcion.cargarBodegas().then(pintarAvisoRecepcion).catch(() => {});
    }
    pintarMotivos(); if (rec.motivo === 'devolucion') cargarCentrosDev();
  }
  function enlazar() {
    $('ing-motivos').addEventListener('click', (e) => { const b = e.target.closest('[data-motivo]'); if (b) elegirMotivo(b.dataset.motivo); });
    $('ing-motivos').addEventListener('keydown', (e) => { if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return; const bs = [...$('ing-motivos').querySelectorAll('[data-motivo]')], i = bs.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length].focus(); });
    ['movimiento-proveedor', 'movimiento-tipoCompra', 'ing-doc-motivo', 'ingreso-n-oc', 'movimiento-destino', 'movimiento-observaciones'].forEach(id => {
      const el = $(id); if (!el) return;
      el.addEventListener('change', leerEncabezado);
      el.addEventListener('input', leerEncabezado);
    });
    if ($('ing-acta-archivo')) $('ing-acta-archivo').addEventListener('change', () => { const f = $('ing-acta-archivo').files[0]; actaArchivo = f || null; rec.acta = f ? { nombre: f.name, mime: f.type, tamano: f.size } : null; guardar(); pintarMotivos(); });
    if ($('ing-centro-dev')) $('ing-centro-dev').addEventListener('change', () => { rec.centroDev = $('ing-centro-dev').value; guardar(); modoDevolucion(); pintarResumen(); });
    if ($('ing-ir-oc')) $('ing-ir-oc').addEventListener('click', (e) => { e.preventDefault(); const m = document.querySelector('.menu-item[data-target="view-seguimiento-oc"]'); if (m) m.click(); else window.location.hash = 'view-seguimiento-oc'; });
    if ($('ing-ir-lev')) $('ing-ir-lev').addEventListener('click', (e) => { e.preventDefault(); const m = document.querySelector('.menu-item[data-target="view-tags-conteo"]'); if (m) m.click(); else window.location.hash = 'view-tags-conteo'; });
    const ins = $('ingreso-insumo'); ins.addEventListener('change', alElegirProducto);
    $('movimiento-tipoInsumo').addEventListener('change', categoriaPorTipo);
    $('movimiento-categoria').addEventListener('change', () => { delete $('movimiento-categoria').dataset.auto; });
    $('movimiento-fechaVto').addEventListener('input', () => { if ($('ing-venc-aviso').classList.contains('ing-nota--mal')) $('ing-venc-aviso').hidden = true; });
    $('movimiento-fechaVto').addEventListener('change', vencAviso); $('movimiento-fechaVto').addEventListener('blur', vencAviso);
    if ($('ing-sin-vencimiento')) $('ing-sin-vencimiento').addEventListener('change', vencAviso);

    if ($('ing-emp-cerrada')) $('ing-emp-cerrada').addEventListener('click', () => { seleccionarEmpaque('CERRADA'); if ($('ing-u-caja')) $('ing-u-caja').focus(); });
    if ($('ing-emp-abierta')) $('ing-emp-abierta').addEventListener('click', () => { seleccionarEmpaque('ABIERTA'); if ($('movimiento-cantidad')) $('movimiento-cantidad').focus(); });
    if ($('ing-emp-sueltas')) $('ing-emp-sueltas').addEventListener('click', () => { seleccionarEmpaque('SUELTAS'); if ($('movimiento-cantidad')) $('movimiento-cantidad').focus(); });
    ['ing-n-cajas', 'ing-u-caja', 'ing-u-interior', 'movimiento-cantidad'].forEach(id => { const el = $(id); if (el) el.addEventListener('input', actualizarPreviewEmpaque); });
    if ($('ing-btn-int-0')) $('ing-btn-int-0').addEventListener('click', () => { if ($('ing-u-interior')) $('ing-u-interior').value = '0'; actualizarPreviewEmpaque(); });
    if ($('ing-btn-int-1')) $('ing-btn-int-1').addEventListener('click', () => { if ($('ing-u-interior')) $('ing-u-interior').value = '1'; actualizarPreviewEmpaque(); });
    if ($('ing-etq-u')) $('ing-etq-u').addEventListener('change', actualizarPreviewEmpaque);
    if ($('ing-sueltas-etq')) $('ing-sueltas-etq').addEventListener('change', actualizarPreviewEmpaque);
    montarGuiasEmpaque();

    ['ing-c-embalaje', 'ing-c-producto', 'ing-c-frio'].forEach(id => { if ($(id)) $(id).addEventListener('change', () => { controlAviso(); if (!$('ing-f-reparo').hidden) $('ing-reparo').focus(); }); });
    const form = $('form-movimiento'); form.addEventListener('submit', agregar);
    form.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || e.target.tagName === 'TEXTAREA') return;
      const id = e.target.id;
      const sinL = !!($('ing-sin-lote') && $('ing-sin-lote').checked);
      const sinV = !!($('ing-sin-vencimiento') && $('ing-sin-vencimiento').checked);
      const sigCant = () => (empaqueActual === 'CERRADA' ? 'ing-n-cajas' : 'movimiento-cantidad');
      const sigue = {
        'ingreso-insumo': () => (sinL ? (sinV ? sigCant() : 'movimiento-fechaVto') : 'movimiento-lote'),
        'ing-prestamo-sel': () => (sinL ? (sinV ? sigCant() : 'movimiento-fechaVto') : 'movimiento-lote'),
        'movimiento-talla-otra': () => (sinL ? (sinV ? sigCant() : 'movimiento-fechaVto') : 'movimiento-lote'),
        'movimiento-lote': () => (sinV ? sigCant() : 'movimiento-fechaVto'),
        'movimiento-fechaVto': () => (!$('ing-f-venc-motivo').hidden ? 'ing-venc-motivo' : sigCant()),
        'ing-venc-motivo': sigCant,
        'ing-n-cajas': 'ing-u-caja',
        'ing-u-caja': 'ing-u-interior'
      };
      if (id === 'movimiento-cantidad' || id === 'ing-u-interior') return;
      e.preventDefault(); if (id === 'movimiento-fechaVto') vencAviso(); if (id === 'ingreso-insumo') alElegirProducto();
      let s = sigue[id]; if (typeof s === 'function') s = s();
      const el = s && $(s); if (el && !el.hidden && !el.disabled) el.focus();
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
    restaurar(); enlazar(); seleccionarEmpaque('CERRADA'); controlAviso(); pintarMotivos(); pintarLista(); pintarResumen(); modoDevolucion();
    if (!montarLector()) { let n = 0; const t = setInterval(() => { if (montarLector() || ++n > 40) clearInterval(t); }, 500); }
    const dest = $('movimiento-destino');
    if (dest) new MutationObserver(() => { ponerEncabezado(); if (!rec.destino.nombre && dest.value) leerEncabezado(); pintarAvisoRecepcion(); }).observe(dest, { childList: true });
    const cat = $('movimiento-categoria'); if (cat) new MutationObserver(() => categoriaPorTipo()).observe(cat, { childList: true });
    if ((window.location.hash || '').replace('#', '') === 'view-movimientos') alAbrir();
    return true;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();

  window.SAR_IngresosSinOCUI = { estado: () => JSON.parse(JSON.stringify(rec)), leerCodigo, agregar, confirmar, alAbrir, pintarAvisoRecepcion, seleccionarEmpaque, abrirImpresionReciente };
})(window, document);
