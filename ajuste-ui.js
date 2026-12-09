/* ==========================================================================
   AJUSTES DE STOCK · VISTA DE PRODUCTOS, LOTES Y CAJAS (v21.281)
   Pedido del usuario: en las coincidencias ver el nombre completo, la foto, el stock y los lotes
   disponibles con su vencimiento; y al elegir un lote (incluso S/L cuando ya pasó la ventana
   directa de ingreso) poder editar inmediatamente el lote, vencimiento y cajas × u./caja igual
   que en Existencias, sincronizado con la cantidad a ajustar y auditado en la misma transacción.
   ========================================================================== */
(function (window, document) {
    'use strict';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => Number(v) || 0;
    const ent = (v) => Math.max(0, Math.floor(num(v)));
    const pd = (v) => { try { return window.SAR_Utils && window.SAR_Utils.parseDate ? window.SAR_Utils.parseDate(v) : null; } catch (e) { return null; } };
    /* Fechas en cualquier formato del sistema (Regla 5): se muestran DD-MM-AAAA */
    const fecha = (v) => { const d = pd(v); if (d && !isNaN(d)) return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`; const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(String(v || '')); return m ? (m[3] ? `${m[3]}-${m[2]}-${m[1]}` : `${m[2]}-${m[1]}`) : (String(v || '') === 'N/A' ? '' : String(v || '')); };
    const fechaISO = (v) => { const d = pd(v); if (d && !isNaN(d)) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? `${m[1]}-${m[2]}-${m[3]}` : ''; };
    const diasA = (v) => { const d0 = pd(v); if (d0 && !isNaN(d0)) return Math.floor((d0 - new Date()) / 86400000); const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(String(v || '')); if (!m) return null; const d = new Date(+m[1], +m[2] - 1, m[3] ? +m[3] : 28); return Math.floor((d - new Date()) / 86400000); };
    const lotesDe = (op) => { try { return JSON.parse(op.dataset.lotes || '[]'); } catch (e) { return []; } };
    const foto = (nombre, codigo) => window.SAR_Imagenes && window.SAR_Imagenes.thumb ? window.SAR_Imagenes.thumb(nombre || '', { codigo: codigo || '' }) : '';
    const rellenar = (el) => { const I = window.SAR_Imagenes; if (I && I.cargar) I.cargar().then(() => I.rellenar(el)).catch(() => {}); };
    const textoCajas = (qty, porCaja) => {
        const q = Math.abs(Math.floor(num(qty))), uc = ent(porCaja);
        if (!(q > 0 && uc > 0)) return '';
        const cj = Math.floor(q / uc), rest = q % uc;
        if (cj > 0 && rest === 0) return `${cj} ${cj === 1 ? 'caja' : 'cajas'} de ${uc} u.`;
        if (cj > 0) return `${cj} ${cj === 1 ? 'caja' : 'cajas'} de ${uc} u. + ${rest} u.`;
        return `${q} u. (caja de ${uc} u.)`;
    };
    const chipLote = (l) => {
        const d = diasA(l.vence), cl = d == null ? '' : d < 0 ? ' aj-venc' : d <= 90 ? ' aj-pronto' : '';
        const cjTxt = textoCajas(l.q, l.porCaja);
        return `<span class="aj-chip${cl}"><b>${esc(l.lote)}</b> · ${num(l.q)} u.${cjTxt ? ' (' + esc(cjTxt) + ')' : ''}${l.vence && fecha(l.vence) ? ' · vence ' + esc(fecha(l.vence)) : ''}</span>`;
    };

    /** Lógica pura: compara datos originales del lote con la edición del usuario (nombre, vencimiento y cajas). */
    function calcularMetaLote(loteBase, edicion, delta) {
        const origLote = String((loteBase && loteBase.lote) || 'S/L').trim().toUpperCase() || 'S/L';
        const origVence = fechaISO(loteBase && loteBase.vence);
        const origPorCaja = ent(loteBase && loteBase.porCaja);
        const nuevoLote = String((edicion && edicion.lote != null ? edicion.lote : origLote)).trim().toUpperCase() || 'S/L';
        const nuevoVence = edicion && edicion.vence != null ? String(edicion.vence).trim() : origVence;
        const porCajaFinal = edicion && edicion.porCaja != null ? ent(edicion.porCaja) : origPorCaja;
        const baseQ = ent(loteBase && loteBase.q);
        const totalProyectado = baseQ + num(delta);
        const cambioLote = !!(loteBase && !loteBase.nuevo && !loteBase.fefo && nuevoLote !== origLote);
        const cambioVence = !!(loteBase && !loteBase.nuevo && !loteBase.fefo && nuevoVence !== origVence);
        const cambioPorCaja = !!(loteBase && !loteBase.fefo && porCajaFinal !== origPorCaja);
        const cambioMeta = cambioLote || cambioVence || cambioPorCaja;
        const cajasFinal = porCajaFinal > 0 && totalProyectado > 0 && totalProyectado % porCajaFinal === 0 ? totalProyectado / porCajaFinal : '';
        return {
            origLote, origVence, origPorCaja,
            loteFinal: nuevoLote, venceFinal: nuevoVence, porCajaFinal,
            cajasFinal, totalProyectado,
            cambioLote, cambioVence, cambioPorCaja, cambioMeta,
            textoCajas: textoCajas(totalProyectado, porCajaFinal)
        };
    }

    let elegidoLote = null, lotesAct = [], sugeridoPorCaja = 0;
    const existe = (nom, excluir) => lotesAct.find(x => {
        const k = String(x.lote).trim().toUpperCase();
        return k === String(nom).trim().toUpperCase() && (!excluir || k !== String(excluir).trim().toUpperCase());
    });

    /** Tarjetas con foto, nombre completo, bodega, stock y lotes (bajo el buscador). */
    function lista(sel) {
        let box = document.getElementById('ajuste-lista');
        if (!box) { box = document.createElement('div'); box.id = 'ajuste-lista'; box.className = 'aj-lista'; box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', 'Coincidencias'); sel.parentNode.insertBefore(box, sel); }
        sel.classList.add('aj-oculto');
        const ops = [...sel.options].filter(o => o.value && !o.disabled);
        box.innerHTML = ops.length ? ops.map(o => { const l = lotesDe(o), rv = num(o.dataset.reservado);
            return `<button type="button" class="aj-item${sel.value === o.value ? ' on' : ''}" data-v="${esc(o.value)}" role="option" aria-selected="${sel.value === o.value}">${foto(o.dataset.nombre, o.dataset.codigo)}<span class="aj-txt"><b>${esc(o.dataset.nombre)}</b><small>${esc(o.dataset.bodega || 'Sin bodega')}${o.dataset.codigo ? ' · ID ' + esc(o.dataset.codigo) : ''}</small><span class="aj-chips">${l.filter(x => x.q > 0).map(chipLote).join('') || '<span class="aj-chip">sin lotes con stock</span>'}</span></span><span class="aj-stock"><b>${num(o.dataset.stock)}</b><small>u.${rv ? ` + ${rv} res.` : ''}</small></span></button>`; }).join('')
            : `<p class="aj-vacio">${esc((sel.options[0] && sel.options[0].textContent) || 'Sin coincidencias.')}</p>`;
        box.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { sel.value = b.dataset.v; sel.dispatchEvent(new Event('change')); box.querySelectorAll('.aj-item').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', String(on)); }); const c = document.getElementById('ajuste-cantidad'); if (c && window.innerWidth > 900) c.focus(); });
        rellenar(box);
    }

    function inicializarEleccion(loteObj) {
        const baseQ = ent(loteObj.q);
        const pc = ent(loteObj.porCaja) || 0;
        return {
            ...loteObj,
            origLote: loteObj.nuevo ? '' : String(loteObj.lote || 'S/L').trim().toUpperCase(),
            origVence: loteObj.nuevo ? '' : fechaISO(loteObj.vence),
            origPorCaja: pc,
            loteEdit: loteObj.nuevo ? '' : String(loteObj.lote || 'S/L'),
            venceEdit: loteObj.nuevo ? '' : fechaISO(loteObj.vence),
            porCajaEdit: pc,
            cajasEdit: pc > 0 && baseQ > 0 && baseQ % pc === 0 ? baseQ / pc : ''
        };
    }

    function setCantidadAjuste(delta) {
        const inp = document.getElementById('ajuste-cantidad');
        if (!inp) return;
        inp.value = delta === 0 ? '0' : String(delta);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
    }

    /** Lotes del producto elegido, para decidir a cuál va el ajuste + edición directa de lote, vencimiento y cajas. */
    function lotes(op) {
        elegidoLote = null; lotesAct = lotesDe(op);
        sugeridoPorCaja = ent(op.dataset.porCaja) || (window.SAR_Bultos && window.SAR_Bultos.sugerirPorCaja ? window.SAR_Bultos.sugerirPorCaja(op.dataset.nombre || '') : 0);
        const info = document.getElementById('lbl-insumo-seleccionado-lotes'); if (!info) return;
        let box = document.getElementById('ajuste-lotes');
        if (!box) { box = document.createElement('div'); box.id = 'ajuste-lotes'; box.className = 'aj-lotes'; info.parentNode.parentNode.insertBefore(box, info.parentNode.nextSibling); }
        const l = lotesDe(op).filter(x => x.q > 0), stock = num(op.dataset.stock), sumaL = l.reduce((a, x) => a + num(x.q), 0);
        const fefo = stock > sumaL;   /* los lotes no cuadran con el stock: se puede restar sin lote (el sistema elige) */
        if (l.length === 1 && !fefo) elegidoLote = inicializarEleccion(l[0]);
        const pinta = () => {
            const cantAct = num((document.getElementById('ajuste-cantidad') || {}).value);
            const mostrarEditor = elegidoLote && !elegidoLote.fefo;
            const totalMostrar = mostrarEditor ? Math.max(0, (elegidoLote.nuevo ? 0 : ent(elegidoLote.q)) + cantAct) : 0;
            const pcMostrar = mostrarEditor ? ent(elegidoLote.porCajaEdit) : 0;
            const cjPlaceholder = pcMostrar > 0 && totalMostrar > 0 ? `${Math.floor(totalMostrar / pcMostrar)} + ${totalMostrar % pcMostrar} u.` : 'Cajas';
            box.innerHTML = `<div class="aj-lot-h"><span class="form-label" style="margin:0">¿A qué lote va el ajuste?</span>${foto(op.dataset.nombre, op.dataset.codigo)}</div>
              <div class="aj-lot-g" role="radiogroup" aria-label="Lote a ajustar">${l.map((x, i) => {
                const cjTx = textoCajas(x.q, x.porCaja);
                return `<label class="aj-lot${elegidoLote && !elegidoLote.nuevo && !elegidoLote.fefo && elegidoLote.origLote === String(x.lote || 'S/L').trim().toUpperCase() ? ' on' : ''}"><input type="radio" name="aj-lote" value="${Number(i)}"${elegidoLote && !elegidoLote.nuevo && !elegidoLote.fefo && elegidoLote.origLote === String(x.lote || 'S/L').trim().toUpperCase() ? ' checked' : ''}><span><b>${esc(x.lote)}</b><small>${num(x.q)} u.${cjTx ? ' · ' + esc(cjTx) : ''}${x.vence && fecha(x.vence) ? ' · vence ' + esc(fecha(x.vence)) : ''}</small></span></label>`;
              }).join('')}
              ${fefo ? `<label class="aj-lot${elegidoLote && elegidoLote.fefo ? ' on' : ''}"><input type="radio" name="aj-lote" value="f"${elegidoLote && elegidoLote.fefo ? ' checked' : ''}><span><b>Sin lote específico</b><small>${stock - sumaL} u. sin lote registrado · el sistema elige</small></span></label>` : ''}
              <label class="aj-lot${elegidoLote && elegidoLote.nuevo ? ' on' : ''}"><input type="radio" name="aj-lote" value="n"${elegidoLote && elegidoLote.nuevo ? ' checked' : ''}><span><b>Lote nuevo</b><small>agregar lote con cajas</small></span></label></div>
              ${mostrarEditor ? `<div class="aj-edl">
                <div class="aj-edl-tit"><span>${elegidoLote.nuevo ? 'Datos del lote nuevo' : `Editar lote seleccionado (${esc(elegidoLote.origLote)}) y cajas`}</span>${!elegidoLote.nuevo ? '<small>Puedes corregir S/L, vencimiento y cajas aquí mismo (con o sin cambiar el stock)</small>' : ''}</div>
                <div class="aj-edl-cab" aria-hidden="true"><span>Lote</span><span>Vencimiento</span><span>Cajas</span><span>U. por caja</span><span>Total lote (u.)</span></div>
                <div class="aj-edl-fila">
                  <input id="aj-ed-lote" type="text" class="form-control" value="${esc(elegidoLote.loteEdit)}" placeholder="Ej: L2405 o S/L" aria-label="Código de lote">
                  <input id="aj-ed-vence" type="date" class="form-control" value="${esc(elegidoLote.venceEdit)}" aria-label="Fecha de vencimiento">
                  <input id="aj-ed-cajas" type="number" min="0" step="1" inputmode="numeric" class="form-control" value="${elegidoLote.cajasEdit === '' || elegidoLote.cajasEdit == null ? '' : Number(elegidoLote.cajasEdit)}" placeholder="${esc(cjPlaceholder)}" aria-label="Cantidad de cajas">
                  <input id="aj-ed-uc" type="number" min="0" step="1" inputmode="numeric" class="form-control" value="${pcMostrar > 0 ? Number(pcMostrar) : ''}" placeholder="${esc(sugeridoPorCaja ? sugeridoPorCaja + '?' : 'U/caja')}" aria-label="Unidades por caja">
                  <input id="aj-ed-total" type="number" min="0" step="1" inputmode="numeric" class="form-control aj-edl-q" value="${Number(totalMostrar)}" aria-label="Total proyectado en unidades">
                </div>
                <small class="aj-edl-ayuda">Escribe cuántas cajas son y cuántas unidades trae cada caja: el total en unidades y la cantidad a ajustar se calculan solos. Si solo corriges lote/vencimiento/cajas sin cambiar el stock, deja la cantidad a ajustar en 0.</small>
              </div>` : ''}
              <p class="aj-proy" id="aj-proy"></p>`;
            box.querySelectorAll('input[name="aj-lote"]').forEach(r => r.onchange = () => {
                elegidoLote = r.value === 'n' ? inicializarEleccion({ lote: '', vence: '', q: 0, porCaja: sugeridoPorCaja || 0, nuevo: true })
                    : r.value === 'f' ? { lote: '', vence: '', q: stock - sumaL, fefo: true }
                    : inicializarEleccion(l[Number(r.value)]);
                pinta(); proyectar();
            });
            const elL = box.querySelector('#aj-ed-lote'), elV = box.querySelector('#aj-ed-vence'), elCj = box.querySelector('#aj-ed-cajas'), elUc = box.querySelector('#aj-ed-uc'), elTot = box.querySelector('#aj-ed-total');
            if (elL) elL.oninput = () => { elegidoLote.loteEdit = elL.value; elegidoLote.lote = elL.value.trim().toUpperCase(); proyectar(); };
            if (elV) elV.onchange = () => { elegidoLote.venceEdit = elV.value; elegidoLote.vence = elV.value; proyectar(); };
            const recalcDesdeCajas = () => {
                const cj = elCj.value === '' ? '' : ent(elCj.value);
                const uc = ent(elUc.value);
                elegidoLote.cajasEdit = cj;
                elegidoLote.porCajaEdit = uc;
                if (cj !== '' && cj > 0 && uc > 0) {
                    const tot = cj * uc;
                    if (elTot) elTot.value = tot;
                    const base = elegidoLote.nuevo ? 0 : ent(elegidoLote.q);
                    setCantidadAjuste(tot - base);
                } else {
                    proyectar();
                }
            };
            if (elCj) elCj.oninput = recalcDesdeCajas;
            if (elUc) elUc.oninput = recalcDesdeCajas;
            if (elTot) elTot.oninput = () => {
                const tot = ent(elTot.value), base = elegidoLote.nuevo ? 0 : ent(elegidoLote.q), uc = ent(elegidoLote.porCajaEdit);
                elegidoLote.cajasEdit = uc > 0 && tot > 0 && tot % uc === 0 ? tot / uc : '';
                if (elCj) elCj.value = elegidoLote.cajasEdit;
                setCantidadAjuste(tot - base);
            };
            rellenar(box); proyectar();
        };
        pinta();
    }

    function proyectar() {
        const p = document.getElementById('aj-proy'); if (!p) return;
        const c = num((document.getElementById('ajuste-cantidad') || {}).value);
        if (!elegidoLote) { p.textContent = 'Elige el lote.'; return; }
        if (elegidoLote.fefo) { p.textContent = c ? `Sin lote específico: ${c > 0 ? 'suma' : 'resta'} ${Math.abs(c)} u. (el sistema elige el lote que vence antes).` : 'Sin lote específico.'; return; }
        const meta = calcularMetaLote(
            { lote: elegidoLote.origLote, vence: elegidoLote.origVence, porCaja: elegidoLote.origPorCaja, q: elegidoLote.q, nuevo: elegidoLote.nuevo, fefo: elegidoLote.fefo },
            { lote: elegidoLote.loteEdit, vence: elegidoLote.venceEdit, porCaja: elegidoLote.porCajaEdit },
            c
        );
        const elTot = document.getElementById('aj-ed-total'), elCj = document.getElementById('aj-ed-cajas');
        if (elTot && document.activeElement !== elTot) elTot.value = Math.max(0, meta.totalProyectado);
        if (elCj && document.activeElement !== elCj && meta.porCajaFinal > 0) elCj.value = meta.cajasFinal;
        const ya = (elegidoLote.nuevo || meta.cambioLote) && meta.loteFinal && existe(meta.loteFinal, elegidoLote.nuevo ? '' : elegidoLote.origLote);
        if (ya) { p.innerHTML = `Ese lote ya existe (<b>${esc(ya.lote)}</b>, ${num(ya.q)} u.): elígelo en la lista o usa otro código.`; return; }
        const base = elegidoLote.nuevo ? 0 : num(elegidoLote.q), r = base + c;
        const cjTxt = meta.textoCajas ? ` · <b>${esc(meta.textoCajas)}</b>` : '';
        const tags = [];
        if (meta.cambioLote) tags.push(`lote ${esc(meta.origLote)} → <b>${esc(meta.loteFinal)}</b>`);
        if (meta.cambioVence) tags.push(`vence ${esc(fecha(meta.venceFinal) || 'sin fecha')}`);
        if (meta.cambioPorCaja) tags.push(meta.porCajaFinal > 0 ? `${meta.porCajaFinal} u./caja` : 'sin u./caja');
        const modTxt = tags.length ? ` · <span class="aj-meta-tag">Actualiza: ${tags.join(' · ')}</span>` : '';
        p.innerHTML = c
            ? `Lote <b>${esc(meta.loteFinal || '(nuevo)')}</b>: ${num(base)} → <b class="${r < 0 ? 'aj-neg' : ''}">${num(r)}</b> u.${r < 0 ? ' · no alcanza' : ''}${/* guardian-ok: cjTxt y modTxt construidos con esc() */ cjTxt}${modTxt}`
            : `Lote <b>${esc(meta.loteFinal || '(nuevo)')}</b>: ${num(base)} u.${/* guardian-ok: cjTxt y modTxt construidos con esc() */ cjTxt}${modTxt}`;
    }

    /** Lote elegido + metadatos editados (lote, vencimiento, porCaja, cajas). null si falta o repite otro lote existente. */
    function elegido() {
        if (!elegidoLote) return null;
        if (elegidoLote.fefo) return { ...elegidoLote };
        const c = num((document.getElementById('ajuste-cantidad') || {}).value);
        const meta = calcularMetaLote(
            { lote: elegidoLote.origLote, vence: elegidoLote.origVence, porCaja: elegidoLote.origPorCaja, q: elegidoLote.q, nuevo: elegidoLote.nuevo, fefo: elegidoLote.fefo },
            { lote: elegidoLote.loteEdit, vence: elegidoLote.venceEdit, porCaja: elegidoLote.porCajaEdit },
            c
        );
        if (elegidoLote.nuevo) {
            const ya = existe(meta.loteFinal);
            if (ya) { proyectar(); return null; }
            return {
                ...elegidoLote,
                lote: meta.loteFinal,
                vence: meta.venceFinal,
                porCaja: meta.porCajaFinal,
                cajas: meta.cajasFinal,
                textoCajas: meta.textoCajas,
                cambioMeta: false
            };
        }
        if (meta.cambioLote && existe(meta.loteFinal, elegidoLote.origLote)) { proyectar(); return null; }
        return {
            ...elegidoLote,
            lote: elegidoLote.origLote,
            vence: meta.venceFinal,
            porCaja: meta.porCajaFinal,
            cajas: meta.cajasFinal,
            textoCajas: meta.textoCajas,
            cambioMeta: meta.cambioMeta,
            editarLote: meta.cambioMeta ? {
                loteOriginal: elegidoLote.origLote,
                nuevoLote: meta.loteFinal,
                nuevoVence: meta.venceFinal,
                porCaja: meta.porCajaFinal,
                ...(meta.cajasFinal !== '' ? { cajas: meta.cajasFinal } : {})
            } : null
        };
    }

    /** Borra la elección y la caja de lotes (tras ajustar o al volver a buscar). */
    function limpiar() { elegidoLote = null; lotesAct = []; sugeridoPorCaja = 0; const b = document.getElementById('ajuste-lotes'); if (b) b.innerHTML = ''; }
    if (document && document.addEventListener) document.addEventListener('input', (e) => { if (e.target && e.target.id === 'ajuste-cantidad') proyectar(); });
    window.SAR_AjusteUI = { lista, lotes, elegido, limpiar, calcularMetaLote, textoCajas };
    if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_AjusteUI;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
