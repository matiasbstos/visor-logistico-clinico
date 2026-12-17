/* Etiquetas al entregar (v21.314, DECISIONES 4.348).
   Al confirmar una entrega (Solicitudes recibidas, Actas de entrega, Transferencias) se indica cómo va empacado
   (cajas, u/caja, cajas interiores y sus u.) y se ofrece «Imprimir etiquetas»: abre el editor de Bultos (SAR_Bultos.etiquetar)
   PRELLENADO para corregir antes de imprimir. Aquí NO se toca el stock: solo etiquetas. Si el producto/lote ya tiene etiqueta
   activa, se avisa y no se duplica. Corregir lote/venc. en el editor usa el flujo 4.324 C4 (SAR_Bultos.crearEntrega → REASIGNA_LOTE). */
(function (window, document) {
  'use strict';
  const num = (v) => Number(v) || 0;
  const esc = (s) => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const loteN = (x) => { const t = String(x == null ? '' : x).trim().toUpperCase(); return !t || t === 'S/L' || t === 'SL' || t === 'SIN LOTE' || t === '-' ? 'S/L' : t; };
  const hoyISO = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const toast = (t, m, k) => { if (window.showToast) window.showToast(t, m, k); };

  /** Puro: líneas para el editor de etiquetas a partir de lo entregado.
   *  items: [{nombre, insumoId, codigoMP, lote, vence, cantidad, porCaja, subPor, bultos:[folios]}]
   *  ctx: {doc, tipo, origen, destino, fecha}. Junta las del mismo producto y lote. */
  function lineasEditor(items, ctx) {
    const c = ctx || {}, m = new Map();
    (items || []).forEach(i => {
      const q = Math.floor(num(i && i.cantidad)); if (!i || !i.nombre || q <= 0) return;
      const lote = loteN(i.lote), k = (i.insumoId || norm(i.nombre)) + '|' + lote, ya = m.get(k);
      if (ya) { ya.total += q; if (Array.isArray(i.bultos)) ya.bultos.push(...i.bultos); return; }
      const pc = Math.floor(num(i.porCaja)), sp = Math.floor(num(i.subPor));
      m.set(k, {
        nombre: String(i.nombre).trim(), insumoId: i.insumoId || '', codigoMP: i.codigoMP || '', lote, vence: String(i.vence || ''),
        total: q, porCaja: pc > 0 ? pc : 0, tieneSub: sp > 0, subPor: sp > 0 ? sp : 0,
        bodega: c.destino || '', proveedor: '', oc: '', rec: [c.doc, c.origen && c.destino ? `${c.origen} → ${c.destino}` : ''].filter(Boolean).join(' · '),
        fechaRecepcion: c.fecha || hoyISO(), entrega: { tipo: c.tipo || '', doc: c.doc || '', origen: c.origen || '', destino: c.destino || '' },
        _antes: { lote, vence: String(i.vence || '') }, bultos: Array.isArray(i.bultos) ? i.bultos.slice() : []
      });
    });
    return [...m.values()];
  }
  /** Puro: etiquetas ACTIVAS (caja grande no vacía ni anulada, no tag ni unidad) del mismo producto y lote. */
  function etiquetasActivas(bultos, l) {
    return (bultos || []).filter(b => b && b.nivel !== 'interior' && b.nivel !== 'unidad' && b.anulado !== true && !['ANULADA', 'ANULADO', 'VACIA'].includes(String(b.estado || '').toUpperCase()) && b.tipo !== 'tag-conteo'
      && ((l.insumoId && b.insumoId === l.insumoId) || norm(b.nombre) === norm(l.nombre)) && loteN(b.lote) === loteN(l.lote));
  }
  /** Puro: separa las líneas que ya tienen etiqueta activa (o cajas pistoleadas: ya venían etiquetadas) de las que no. */
  function separar(lineas, bultos) {
    const nuevas = [], conEtiqueta = [];
    (lineas || []).forEach(l => { const act = etiquetasActivas(bultos, l), fol = [...new Set(act.map(b => b.folio).concat(l.bultos || []))]; if (fol.length) conEtiqueta.push({ linea: l, folios: fol }); else nuevas.push(l); });
    return { nuevas, conEtiqueta };
  }
  /** Puro: con total y u/caja → cajas; con u/caja y u/interior → interiores por caja. */
  function calcEmpaque(total, porCaja, subPor) {
    const t = Math.max(0, Math.floor(num(total))), pc = Math.floor(num(porCaja)), sp = Math.floor(num(subPor));
    return { cajas: pc > 0 ? Math.ceil(t / pc) : 0, interiores: pc > 0 && sp > 0 ? Math.ceil(pc / sp) : 0 };
  }

  /** Ventana «¿Cómo va empacado?» y luego el editor de etiquetas prellenado. Devuelve una promesa que termina al cerrar. */
  async function ofrecer(ctx, items) {
    const B = window.SAR_Bultos; if (!B || !B.etiquetar) return;
    const lineas = lineasEditor(items, ctx); if (!lineas.length) return;
    let bultos = []; try { bultos = await B.listar(0); } catch (e) { /* sin lista: no se puede comprobar duplicados → se avisa */ }
    const { nuevas, conEtiqueta } = separar(lineas, bultos);
    const ov = document.createElement('div'); ov.className = 'bu-ov ee-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    const filaYa = (x) => `<tr class="ee-ya"><td><b>${esc(x.linea.nombre)}</b><small>Lote ${esc(x.linea.lote)} · ${num(x.linea.total)} u.</small></td><td colspan="5">Ya tiene etiqueta (${esc(x.folios.slice(0, 3).join(', '))}${x.folios.length > 3 ? ` y ${x.folios.length - 3} más` : ''}): no se duplica.</td></tr>`;
    const resumenFila = (l) => {
      if (B && B.resumenEmpaqueExplicito) {
        const pcRef = num(l.porCaja) || num(l.total);
        const permite3N = num(l.subPor) > 1 && num(l.subPor) < pcRef;
        const conUni = permite3N && !!l.etiquetarUnidades;
        const rE = B.resumenEmpaqueExplicito({ total: l.total, porCaja: pcRef, uInterior: l.subPor || 0, etiquetarUnidades: conUni });
        return { html: rE.resumenHtml || '', warn: rE.avisoIgualCaja || '', vol: rE.avisoVolumen || '', permite3N, conUni };
      }
      return { html: '', warn: '', vol: '', permite3N: false, conUni: false };
    };
    const fila = (l, k) => {
      const e = calcEmpaque(l.total, l.porCaja, l.subPor), rF = resumenFila(l);
      const card3 = (B && B.htmlTarjeta3erNivel)
        ? B.htmlTarjeta3erNivel({ dataWrap: 'data-3nw', dataChk: 'data-f="etqU"', checked: rF.conUni, oculto: !rF.permite3N, unidades: l.total, compacto: true })
        : `<label class="bu-chk emp-chk-3n" data-3nw${rF.permite3N ? '' : ' hidden'}><input type="checkbox" data-f="etqU"${rF.conUni ? ' checked' : ''}> Etiquetar unidades (3er nivel)</label>`;
      return `<tr data-k="${Number(k)}">
        <td><b>${esc(l.nombre)}</b><small>Lote ${esc(l.lote)}</small><span class="ee-res-lin" data-res>${rF.html}</span><small class="emp-warn-eq" data-warn${rF.warn ? '' : ' hidden'}>${esc(rF.warn)}</small><small class="emp-info-vol" data-vol${rF.vol ? '' : ' hidden'}>${esc(rF.vol)}</small>${card3}</td>
        <td><label class="ee-l"><span>Total u.</span><input type="number" min="1" inputmode="numeric" class="si-in" data-f="total" value="${num(l.total) || ''}"></label></td>
        <td><label class="ee-l"><span>Cajas</span><input type="number" min="0" inputmode="numeric" class="si-in" data-f="cajas" value="${e.cajas || ''}"></label></td>
        <td><label class="ee-l"><span>U. por caja</span><input type="number" min="1" inputmode="numeric" class="si-in" data-f="pc" value="${num(l.porCaja) || ''}"></label></td>
        <td><label class="ee-l"><span>U. por interior</span><input type="number" min="0" inputmode="numeric" class="si-in" data-f="sp" value="${num(l.subPor) || 0}"></label>
          <div class="emp-quick"><button type="button" class="emp-quick-btn${!(num(l.subPor) > 0) ? ' on' : ''}" data-q="0">Solo caja (0)</button><button type="button" class="emp-quick-btn${num(l.subPor) === 1 ? ' on' : ''}" data-q="1">1 por u. (1)</button></div>
        </td>
        <td><label class="ee-l"><span>Interiores/caja</span><input type="number" min="0" inputmode="numeric" class="si-in" data-f="int" value="${e.interiores || ''}"></label></td>
      </tr>`;
    };
    const guiasBar = (B && B.htmlGuiaEmpaque)
      ? `<div class="ee-guias-bar">
          <div class="ee-guia-card"><span>Cantidad de cajas iguales</span>${B.htmlGuiaEmpaque('cajas')}<small class="emp-ejemplo">${B.ejemploGuiaEmpaque ? B.ejemploGuiaEmpaque('cajas') : ''}</small></div>
          <div class="ee-guia-card"><span>Unidades por caja</span>${B.htmlGuiaEmpaque('porCaja')}<small class="emp-ejemplo">${B.ejemploGuiaEmpaque ? B.ejemploGuiaEmpaque('porCaja') : ''}</small></div>
          <div class="ee-guia-card"><span>Unidades por etiqueta interior</span>${B.htmlGuiaEmpaque('interior', { id: 'ee-guia-int', valor: 0 })}<small class="emp-ejemplo">${B.ejemploGuiaEmpaque ? B.ejemploGuiaEmpaque('interior') : ''}</small></div>
        </div>`
      : '';
    ov.innerHTML = `<div class="bu-c"><div class="bu-cab"><h3>¿Cómo va empacado? · ${esc(ctx.doc || '')}</h3><button type="button" class="fp-x bu-x" aria-label="Cerrar">×</button></div><div class="bu-b">
      <p class="si-v">${esc(ctx.origen || '')}${ctx.origen && ctx.destino ? ' → ' : ''}${esc(ctx.destino || '')}. Edita directamente unidades, cajas o interiores antes de continuar. <b>Aquí no cambia el stock.</b></p>
      ${guiasBar /* guardian-ok: htmlGuiaEmpaque devuelve SVG estático */}
      ${bultos.length || !nuevas.length ? '' : '<p class="si-v ee-av">No pude revisar las etiquetas existentes: confirma en Bultos y etiquetas que no estén ya etiquetadas.</p>'}
      <div class="fp-tw"><table class="si-tb ee-tb"><thead><tr><th>Producto</th><th>Total u.</th><th>Cajas</th><th>U. por caja</th><th>U. por interior</th><th>Interiores/caja</th></tr></thead><tbody>${nuevas.map(fila).join('') /* guardian-ok: fila escapa con esc() */}${conEtiqueta.map(filaYa).join('') /* guardian-ok: filaYa escapa con esc() */}</tbody></table></div>
      <div class="fp-facc"><button type="button" class="btn btn-secondary" id="ee-no">Ahora no</button><button type="button" class="btn btn-primary" id="ee-si"${nuevas.length ? '' : ' disabled'}><i class="ph-bold ph-printer" aria-hidden="true"></i> Imprimir etiquetas</button></div></div></div>`;
    document.body.appendChild(ov);
    return new Promise(fin => {
      const cerrar = () => { ov.remove(); fin(null); };
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('.bu-x') || e.target.id === 'ee-no') cerrar(); });
      const gIntGlobal = ov.querySelector('#ee-guia-int');
      ov.querySelectorAll('tr[data-k]').forEach(tr => {
        const l = nuevas[+tr.dataset.k], g = (f) => tr.querySelector(`[data-f="${f}"]`);
        const pintarRes = () => {
          const rF = resumenFila(l);
          const re = tr.querySelector('[data-res]'), rw = tr.querySelector('[data-warn]'), rv = tr.querySelector('[data-vol]');
          const w3 = tr.querySelector('[data-3nw]'), c3 = g('etqU');
          if (!rF.permite3N && c3) { c3.checked = false; l.etiquetarUnidades = false; }
          if (w3 && B && B.actualizarTarjeta3erNivel) {
            B.actualizarTarjeta3erNivel(w3, { visible: rF.permite3N, checked: !!l.etiquetarUnidades, unidades: l.total });
          } else if (w3) w3.hidden = !rF.permite3N;
          if (re) re.innerHTML = rF.html;   /* guardian-ok: resumenHtml escapa con esc()/Number() */
          if (rw) { rw.hidden = !rF.warn; rw.textContent = rF.warn; }
          if (rv) { rv.hidden = !rF.vol; rv.textContent = rF.vol; }
          tr.querySelectorAll('[data-q]').forEach(qb => qb.classList.toggle('on', Number(qb.dataset.q) === num(l.subPor)));
          if (gIntGlobal && B && B.actualizarGuiaInterior) B.actualizarGuiaInterior(gIntGlobal, l.subPor, !!l.etiquetarUnidades);
        };
        const al = (f) => { const v = Math.floor(num(g(f).value));
          if (f === 'total' && v > 0) { l.total = v; if (num(l.porCaja) > 0) g('cajas').value = calcEmpaque(l.total, l.porCaja).cajas || ''; }
          if (f === 'cajas' && v > 0) { l.porCaja = Math.ceil(l.total / v); g('pc').value = l.porCaja; }
          if (f === 'pc') { l.porCaja = v; g('cajas').value = calcEmpaque(l.total, v).cajas || ''; }
          if (f === 'int') { l.subPor = v > 0 && l.porCaja > 0 ? Math.ceil(l.porCaja / v) : 0; g('sp').value = l.subPor || 0; }
          if (f === 'sp') l.subPor = Math.max(0, v);
          if (f !== 'int') g('int').value = calcEmpaque(l.total, l.porCaja, l.subPor).interiores || '';
          l.tieneSub = l.subPor > 0;
          pintarRes(); };
        ['total', 'cajas', 'pc', 'int', 'sp'].forEach(f => { const inp = g(f); if (inp) inp.addEventListener('input', () => al(f)); });
        const c3i = g('etqU'); if (c3i) c3i.addEventListener('change', () => { l.etiquetarUnidades = c3i.checked; pintarRes(); });
        tr.querySelectorAll('[data-q]').forEach(qb => qb.addEventListener('click', () => { g('sp').value = qb.dataset.q; al('sp'); }));
      });
      ov.querySelector('#ee-si').onclick = () => {
        nuevas.forEach(l => { if (!(num(l.porCaja) > 0)) l.porCaja = l.total; l.tieneSub = num(l.subPor) > 0; l.etiquetarUnidades = !!(l.etiquetarUnidades && num(l.subPor) > 1 && num(l.subPor) < num(l.porCaja)); });
        ov.remove(); fin(B.etiquetar({ lineas: nuevas, encima: true, entrega: { tipo: ctx.tipo || '', doc: ctx.doc || '', origen: ctx.origen || '', destino: ctx.destino || '' } }));
      };
      if (!nuevas.length) toast('Etiquetas', 'Todo lo entregado ya tiene etiqueta: no se duplica.', 'info');
    });
  }

  window.SAR_EtqEntrega = { lineasEditor, etiquetasActivas, separar, calcEmpaque, ofrecer };
  if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_EtqEntrega;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
