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
    let bultos = []; try { bultos = await B.listar(5000); } catch (e) { /* sin lista: no se puede comprobar duplicados → se avisa */ }
    const { nuevas, conEtiqueta } = separar(lineas, bultos);
    const ov = document.createElement('div'); ov.className = 'bu-ov ee-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    const filaYa = (x) => `<tr class="ee-ya"><td><b>${esc(x.linea.nombre)}</b><small>Lote ${esc(x.linea.lote)} · ${num(x.linea.total)} u.</small></td><td colspan="4">Ya tiene etiqueta (${esc(x.folios.slice(0, 3).join(', '))}${x.folios.length > 3 ? ` y ${x.folios.length - 3} más` : ''}): no se duplica.</td></tr>`;
    const fila = (l, k) => { const e = calcEmpaque(l.total, l.porCaja, l.subPor); return `<tr data-k="${k}"><td><b>${esc(l.nombre)}</b><small>Lote ${esc(l.lote)} · <b>${num(l.total)} u.</b></small></td>
      <td><label class="ee-l"><span>Cajas</span><input type="number" min="0" inputmode="numeric" class="si-in" data-f="cajas" value="${e.cajas || ''}"></label></td>
      <td><label class="ee-l"><span>U. por caja</span><input type="number" min="1" inputmode="numeric" class="si-in" data-f="pc" value="${num(l.porCaja) || ''}"></label></td>
      <td><label class="ee-l"><span>Interiores por caja</span><input type="number" min="0" inputmode="numeric" class="si-in" data-f="int" value="${e.interiores || ''}"></label></td>
      <td><label class="ee-l"><span>U. por interior</span><input type="number" min="0" inputmode="numeric" class="si-in" data-f="sp" value="${num(l.subPor) || ''}"></label></td></tr>`; };
    ov.innerHTML = `<div class="bu-c"><div class="bu-cab"><h3>¿Cómo va empacado? · ${esc(ctx.doc || '')}</h3><button type="button" class="fp-x bu-x" aria-label="Cerrar">×</button></div><div class="bu-b">
      <p class="si-v">${esc(ctx.origen || '')}${ctx.origen && ctx.destino ? ' → ' : ''}${esc(ctx.destino || '')}. Indica las cajas y lo que trae cada una (la ficha propone las u. por caja). Luego se abre la etiqueta con los datos puestos para revisarla e imprimirla. <b>Aquí no cambia el stock.</b></p>
      ${bultos.length || !nuevas.length ? '' : '<p class="si-v ee-av">No pude revisar las etiquetas existentes: confirma en Bultos y etiquetas que no estén ya etiquetadas.</p>'}
      <div class="fp-tw"><table class="si-tb ee-tb"><thead><tr><th>Producto</th><th>Cajas</th><th>U. por caja</th><th>Interiores</th><th>U. por interior</th></tr></thead><tbody>${nuevas.map(fila).join('') /* guardian-ok: fila escapa con esc() */}${conEtiqueta.map(filaYa).join('') /* guardian-ok: filaYa escapa con esc() */}</tbody></table></div>
      <div class="fp-facc"><button type="button" class="btn btn-secondary" id="ee-no">Ahora no</button><button type="button" class="btn btn-primary" id="ee-si"${nuevas.length ? '' : ' disabled'}><i class="ph-bold ph-printer" aria-hidden="true"></i> Imprimir etiquetas</button></div></div></div>`;
    document.body.appendChild(ov);
    return new Promise(fin => {
      const cerrar = () => { ov.remove(); fin(null); };
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('.bu-x') || e.target.id === 'ee-no') cerrar(); });
      ov.querySelectorAll('tr[data-k]').forEach(tr => {
        const l = nuevas[+tr.dataset.k], g = (f) => tr.querySelector(`[data-f="${f}"]`);
        const al = (f) => { const v = Math.floor(num(g(f).value));
          if (f === 'cajas' && v > 0) { l.porCaja = Math.ceil(l.total / v); g('pc').value = l.porCaja; }
          if (f === 'pc') { l.porCaja = v; g('cajas').value = calcEmpaque(l.total, v).cajas || ''; }
          if (f === 'int') { l.subPor = v > 0 && l.porCaja > 0 ? Math.ceil(l.porCaja / v) : 0; g('sp').value = l.subPor || ''; }
          if (f === 'sp') l.subPor = v;
          if (f !== 'int') g('int').value = calcEmpaque(l.total, l.porCaja, l.subPor).interiores || '';
          l.tieneSub = l.subPor > 0; };
        ['cajas', 'pc', 'int', 'sp'].forEach(f => { g(f).addEventListener('input', () => al(f)); });
      });
      ov.querySelector('#ee-si').onclick = () => {
        nuevas.forEach(l => { if (!(num(l.porCaja) > 0)) l.porCaja = l.total; l.tieneSub = num(l.subPor) > 0; });
        ov.remove(); fin(B.etiquetar({ lineas: nuevas, encima: true, entrega: { tipo: ctx.tipo || '', doc: ctx.doc || '', origen: ctx.origen || '', destino: ctx.destino || '' } }));
      };
      if (!nuevas.length) toast('Etiquetas', 'Todo lo entregado ya tiene etiqueta: no se duplica.', 'info');
    });
  }

  window.SAR_EtqEntrega = { lineasEditor, etiquetasActivas, separar, calcEmpaque, ofrecer };
  if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_EtqEntrega;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
