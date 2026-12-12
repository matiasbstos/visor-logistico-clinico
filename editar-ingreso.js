/* ==========================================================================
   EDITAR INGRESO DESDE EL HISTORIAL (v21.121)
   Un ingreso (INGRESO_PROVEEDOR) se puede corregir: cantidad, lote, vencimiento, proveedor, tipo de compra,
   documento, tipo de insumo, observaciones y fecha. En UNA transacción:
     · se deshace el efecto anterior sobre el lote del insumo y se aplica el nuevo (stock, contable y disponible salen de ahí),
     · v21.281: el movimiento original NO se toca; se agrega un CORRECCION_INGRESO (corrige: <movId>) con el delta y los valores nuevos,
     · queda un registro en la auditoría del insumo.
   No se permite dejar un lote con menos de lo que ya se entregó. Si el producto no existe en Existencias, se recrea.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const num = (v) => Number(v) || 0;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const up = (t) => String(t == null ? '' : t).trim().toUpperCase();
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+(sar)$/, '').trim();

  // ---------------- lógica pura ----------------
  /** Lotes del insumo (usa `batches`; si no hay, arma uno con los campos antiguos). */
  function lotesDe(d) {
    if (Array.isArray(d.batches) && d.batches.length) return d.batches.map(b => ({ batch: String(b.batch || 'S/L'), quantity: num(b.quantity), expirationDate: b.expirationDate || '', ...(b.provider ? { provider: b.provider } : {}), ...(b.codigoLote ? { codigoLote: b.codigoLote } : {}) }));
    return num(d.quantity) > 0 || d.batch ? [{ batch: String(d.batch || 'S/L'), quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : [];
  }
  const claveVence = (b) => (/^\d{4}-\d{2}-\d{2}/.test(b.expirationDate || '') ? b.expirationDate : '9999-99-99');
  /**
   * Aplica la edición de un ingreso sobre el insumo.
   * ant = {batch, quantity}   nuevo = {batch, quantity, expirationDate}
   * Devuelve { batches, quantity, batch, expirationDate } o lanza Error si el stock ya no alcanza.
   */
  function aplicarEdicion(insumo, ant, nuevo) {
    const lotes = lotesDe(insumo).map(b => ({ ...b })), qa = Math.max(0, Math.floor(num(ant.quantity))), qn = Math.floor(num(nuevo.quantity));
    if (!(qn >= 0) || qn !== num(nuevo.quantity)) throw new Error('La cantidad debe ser un número entero, 0 o mayor.');
    const la = up(ant.batch) || 'S/L', ln = up(nuevo.batch) || 'S/L';
    if (qa > 0) {
      const i = lotes.findIndex(b => up(b.batch) === la);
      if (i < 0) throw new Error(`No se encontró el lote ${la} en el stock. Corrígelo desde «Editar» en Existencias.`);
      if (lotes[i].quantity < qa) throw new Error(`Del lote ${la} ya se entregó parte: quedan ${lotes[i].quantity} y este ingreso era de ${qa}. No se puede reducir el lote por debajo de lo ya entregado.`);
      lotes[i].quantity -= qa;
    }
    if (qn > 0 || qa === 0) {
      const j = lotes.findIndex(b => up(b.batch) === ln);
      if (j >= 0) { lotes[j].quantity += qn; if (nuevo.expirationDate) lotes[j].expirationDate = nuevo.expirationDate; }
      else lotes.push({ batch: ln, quantity: qn, expirationDate: nuevo.expirationDate || '' });
    }
    const batches = lotes.filter(b => b.quantity > 0).sort((a, b) => claveVence(a).localeCompare(claveVence(b)));
    const quantity = Math.max(0, num(insumo.quantity) - qa + qn), p = batches[0];
    return { batches, quantity, batch: p ? p.batch : '', expirationDate: p ? p.expirationDate : '' };
  }

  // ---------------- datos ----------------
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || 'Usuario'; };
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
  const iso = (d) => { try { const x = d.toDate ? d.toDate() : new Date(d); return isNaN(x) ? '' : `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; } catch (_) { return ''; } };
  const soloFecha = (t) => { const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`; const d = window.SAR_Utils && window.SAR_Utils.parseDate ? window.SAR_Utils.parseDate(t) : null; return d && !isNaN(d) ? iso(d) : ''; };

  async function resolverInsumo(m) {
    const f = fs();
    if (m.insumoId) { const s = await f.getDoc(f.doc(db(), 'Insumos', m.insumoId)); if (s.exists() && !s.data().fusionadoEn) return { id: s.id, data: s.data() };
      if (s.exists() && window.SAR_Fusion) { const z = await window.SAR_Fusion.seguir(m.insumoId); if (z) return z; } }   /* fusión segura: ficha unida → la que quedó */
    const q = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('name', '==', m.insumoName || m.item || '')));
    const l = []; q.forEach(d => { if (!d.data().fusionadoEn) l.push({ id: d.id, data: d.data() }); });
    if (!l.length) {   // el producto pudo renombrarse después del ingreso: se busca por sus nombres anteriores
      try { const a = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('nombresAnteriores', 'array-contains', m.insumoName || m.item || ''))); a.forEach(d => l.push({ id: d.id, data: d.data() })); } catch (e) { /* sin índice */ }
    }
    if (!l.length) return null;
    const dest = norm(m.destination === 'Principal' ? 'Bodega Central' : m.destination);
    return l.find(x => norm(x.data.location || x.data.ubicacion || 'Bodega Central') === dest) || l[0];
  }

  /* v21.281: el historial no se reescribe nunca. Cada corrección es un movimiento NUEVO `CORRECCION_INGRESO` con id fijo
     `corr-<movId>-<n>` (n = 1, 2, …), con `corrige: <movId>`, el `delta` real sobre el stock y los valores vigentes en `despues`.
     El valor vigente de un ingreso = el `despues` de su última corrección (o el ingreso original si no tiene). */
  const MAX_CORR = 60;
  const refCorr = (movId, n) => fs().doc(db(), 'Historial_Movimientos', 'corr-' + movId + '-' + n);
  function vigenteDe(mOrig, ultima) {
    const d = ultima && ultima.despues ? ultima.despues : null;
    return d ? { ...mOrig, ...d, quantity: num(d.quantity), _corregido: true } : { ...mOrig, quantity: num(mOrig.quantity) };
  }
  /** Lee la cadena de correcciones: con `tx` (dentro de la transacción) o suelta. Devuelve { ultima, siguiente }. */
  async function cadena(movId, tx) {
    const f = fs(); let ultima = null, n = 1;
    for (; n <= MAX_CORR; n++) {
      const s = tx ? await tx.get(refCorr(movId, n)) : await f.getDoc(refCorr(movId, n));
      if (!s.exists()) break; ultima = s.data();
    }
    if (n > MAX_CORR) throw new Error('Este ingreso ya tiene demasiadas correcciones. Usa Ajustes / Desajustes.');
    return { ultima, siguiente: n };
  }

  async function guardar(m, ins, v, gob) {
    const f = fs(), quien = usuario();
    const nuevo = { quantity: Math.floor(num(v.quantity)), batch: up(v.batch) || 'S/L', expirationDate: v.expirationDate || '' };
    await f.runTransaction(db(), async (tx) => {
      const mRef = f.doc(db(), 'Historial_Movimientos', m.id), mSnap = await tx.get(mRef);
      if (!mSnap.exists()) throw new Error('El movimiento ya no existe.');
      const mOrig = mSnap.data(); if (mOrig.type !== 'INGRESO_PROVEEDOR') throw new Error('Solo se pueden editar ingresos de proveedor.');
      const { ultima, siguiente } = await cadena(m.id, tx);
      const mAct = vigenteDe(mOrig, ultima);
      const antReal = { quantity: num(mAct.quantity), batch: mAct.batch || 'S/L' };
      let insId = ins ? ins.id : null, res, q0 = 0;
      if (ins) {
        const iRef = f.doc(db(), 'Insumos', ins.id), iSnap = await tx.get(iRef);
        if (!iSnap.exists()) throw new Error('El producto ya no existe en Existencias. Cierra y vuelve a abrir.');
        const base = iSnap.data(); q0 = num(base.quantity); res = aplicarEdicion(base, antReal, nuevo);
        tx.update(iRef, { quantity: res.quantity, cantidad: res.quantity, batches: res.batches, batch: res.batch, lote: res.batch, expirationDate: res.expirationDate, vencimiento: res.expirationDate, tipoInsumo: v.tipoInsumo || base.tipoInsumo || 'medico', updatedAt: f.serverTimestamp() });
      } else {
        const nRef = f.doc(f.collection(db(), 'Insumos')); insId = nRef.id;
        const dest = (mOrig.destination && mOrig.destination !== 'Principal') ? mOrig.destination : 'Bodega Central';
        res = { quantity: nuevo.quantity, batches: nuevo.quantity > 0 ? [{ batch: nuevo.batch, quantity: nuevo.quantity, expirationDate: nuevo.expirationDate }] : [] };
        tx.set(nRef, { name: mOrig.insumoName || mOrig.item, name_lowercase: String(mOrig.insumoName || mOrig.item || '').toLowerCase(), category: 'General', quantity: res.quantity, batches: res.batches, batch: nuevo.batch, expirationDate: nuevo.expirationDate, provider: v.provider || 'S/I', purchaseType: v.purchaseType || 'S/I', tipoInsumo: v.tipoInsumo || 'medico', origenOC: true, location: dest, bodegaNombre: dest, createdAt: f.serverTimestamp(), updatedAt: f.serverTimestamp() });
      }
      const delta = num(res.quantity) - q0;
      const despues = { quantity: nuevo.quantity, batch: nuevo.batch, expirationDate: nuevo.expirationDate, provider: v.provider || 'S/I', purchaseType: v.purchaseType || 'S/I', document: v.document || 'S/N', observations: v.observations || '', tipoInsumo: v.tipoInsumo || 'medico', insumoId: insId, ...(v.fecha ? { fechaIngreso: v.fecha } : {}) };
      tx.set(refCorr(m.id, siguiente), {
        type: 'CORRECCION_INGRESO', corrige: m.id, correccionN: siguiente, insumoName: mOrig.insumoName || mOrig.item || '', item: mOrig.insumoName || mOrig.item || '', insumoId: insId,
        quantity: delta, delta, batch: nuevo.batch, dest: mOrig.destination || mOrig.dest || '', document: (gob && gob.codigo) || v.document || 'S/N',
        ...(gob ? { codigoSeguimiento: gob.codigo, motivo: gob.motivo || '', observacion: gob.nota || '' } : {}),
        antes: { quantity: antReal.quantity, batch: antReal.batch, expirationDate: mAct.expirationDate || '', provider: mAct.provider || '', purchaseType: mAct.purchaseType || '', document: mAct.document || '', tipoInsumo: mAct.tipoInsumo || '', observations: mAct.observations || '' },
        despues, user: quien, date: f.serverTimestamp()
      });
      tx.set(f.doc(f.collection(db(), 'Insumos', insId, 'audit_logs')), { action: 'ACTUALIZACION', origen: 'EDICION_INGRESO', movimiento: m.id, correccion: 'corr-' + m.id + '-' + siguiente, por: quien, en: new Date().toISOString(), antes: { quantity: antReal.quantity, batch: antReal.batch }, despues: { quantity: nuevo.quantity, batch: nuevo.batch, expirationDate: nuevo.expirationDate }, stockResultante: res.quantity });
    });
  }

  // ---------------- interfaz ----------------
  function cerrar() { const e = document.getElementById('ei-overlay'); if (e) e.remove(); }
  async function abrir(id) {
    const f = fs();
    try {
      const s = await f.getDoc(f.doc(db(), 'Historial_Movimientos', id)); if (!s.exists()) return toast('Historial', 'El movimiento ya no existe.', 'error');
      const m0 = { id, ...s.data() };
      if (m0.type !== 'INGRESO_PROVEEDOR') return toast('Historial', 'Por ahora solo se editan los ingresos de proveedor. Las entregas, traspasos y ajustes afectan actas y otras bodegas.', 'info');
      const corr = await cadena(id);   // v21.281: se edita sobre el valor vigente (última corrección)
      const m = { ...vigenteDe(m0, corr.ultima), id, ediciones: Array.from({ length: corr.siguiente - 1 }), editadoPor: corr.ultima ? corr.ultima.user : '' };
      if (m.type !== 'INGRESO_PROVEEDOR') return toast('Historial', 'Por ahora solo se editan los ingresos de proveedor. Las entregas, traspasos y ajustes afectan actas y otras bodegas.', 'info');
      const ins = await resolverInsumo(m);
      const stock = ins ? num(ins.data.quantity) : null;
      const fechaMov = m.fechaIngreso || iso(m.date) || iso(new Date());
      const campo = (id, etq, val, tipo, extra) => `<label class="form-label" for="${id}" style="margin-top:10px;">${etq}</label><input class="form-control" id="${id}" type="${tipo || 'text'}" value="${esc(val)}" ${extra || ''}>`;
      const ov = document.createElement('div'); ov.id = 'ei-overlay';
      ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:99990;display:flex;align-items:center;justify-content:center;padding:16px;';
      ov.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Editar ingreso" style="background:#fff;border-radius:14px;width:560px;max-width:100%;max-height:92vh;overflow:auto;padding:22px;">
        <h3 style="margin:0 0 4px;">Editar ingreso${m.codigoIngreso ? ' · ' + esc(m.codigoIngreso) : ''}</h3>
        <div style="font-weight:700;">${esc(m.insumoName || m.item)}</div>
        <p class="act-hint" style="margin:6px 0 10px;">${ins ? `Stock actual en Existencias: <b>${stock}</b>. Al guardar, el stock, el saldo contable y el disponible se ajustan solos.` : '<b>Este producto no está en Existencias.</b> Al guardar se creará con los datos de abajo.'}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 12px;">
          <div>${campo('ei-cant', 'Cantidad', num(m.quantity), 'number', 'min="0" step="1"')}</div>
          <div>${campo('ei-lote', 'Lote', m.batch || '', 'text')}</div>
          <div>${campo('ei-vence', 'Vencimiento', soloFecha(m.expirationDate), 'date')}</div>
          <div>${campo('ei-fecha', 'Fecha del ingreso', fechaMov, 'date')}</div>
          <div>${campo('ei-prov', 'Proveedor', m.provider || '', 'text')}</div>
          <div>${campo('ei-compra', 'Tipo de compra', m.purchaseType && m.purchaseType !== 'S/I' ? m.purchaseType : '', 'text')}</div>
          <div>${campo('ei-doc', 'N° de OC o documento (asócialo cuando lo identifiques)', m.document && m.document !== 'S/N' ? m.document : '', 'text')}</div>
          <div><label class="form-label" for="ei-tipo" style="margin-top:10px;">Tipo de insumo</label><select class="form-control" id="ei-tipo"><option value="medico">Insumos médicos</option><option value="aseo">Insumos de aseo</option><option value="oficina">Insumos de oficina</option></select></div>
        </div>
        ${campo('ei-obs', 'Observaciones', m.observations || '', 'text')}
        ${Array.isArray(m.ediciones) && m.ediciones.length ? `<p class="act-hint" style="margin-top:10px;">Editado ${m.ediciones.length} vez(es). Última: ${esc(m.editadoPor || '')}.</p>` : ''}
        <div id="ei-err" style="color:#b42318;margin-top:10px;font-weight:600;"></div>
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px;"><button type="button" class="btn btn-outline" id="ei-cancel">Cancelar</button><button type="button" class="btn btn-primary" id="ei-save">Guardar cambios</button></div></div>`;
      document.body.appendChild(ov);
      document.getElementById('ei-tipo').value = m.tipoInsumo || (ins && ins.data.tipoInsumo) || 'medico';
      document.getElementById('ei-cancel').onclick = cerrar;
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) cerrar(); });
      document.getElementById('ei-save').onclick = async () => {
        const g = (i) => document.getElementById(i).value, err = document.getElementById('ei-err'), b = document.getElementById('ei-save');
        const q = g('ei-cant');
        if (q === '' || !(Number(q) >= 0) || Math.floor(Number(q)) !== Number(q)) { err.textContent = 'La cantidad debe ser un número entero, 0 o mayor.'; return; }
        const G = window.SAR_Gobernanza; let gob = null;
        const cambiaStock = Math.floor(Number(q)) !== num(m.quantity) || (up(g('ei-lote')) || 'S/L') !== (m.batch || 'S/L') || (g('ei-vence') || '') !== soloFecha(m.expirationDate);
        if (G && cambiaStock) {
          b.disabled = true; err.textContent = 'Verificando…';
          try {
            const v = await G.puedeCorregir(m.insumoName || m.item, ins ? [ins.data.name].concat(ins.data.nombresAnteriores || []) : []);
            if (!v.ok) { err.textContent = v.motivo + ' Para cambiar cantidad, lote o vencimiento usa Ajustes / Desajustes.'; b.disabled = false; return; }
          } catch (e) { /* si no se puede verificar, se deja continuar con motivo */ }
          err.textContent = ''; b.disabled = false;
          const r = await G.pedirMotivo('¿Por qué corriges este ingreso?', esc(m.insumoName || m.item) + ': cantidad ' + num(m.quantity) + ' → ' + Math.floor(Number(q)) + '.');
          if (!r) return;
          gob = { ...r, codigo: await G.codigo('CAM') };
        }
        b.disabled = true; err.textContent = '';
        try {
          await guardar(m, ins, { quantity: q, batch: g('ei-lote'), expirationDate: g('ei-vence'), fecha: g('ei-fecha'), provider: g('ei-prov').trim(), purchaseType: g('ei-compra').trim(), document: g('ei-doc').trim(), tipoInsumo: g('ei-tipo'), observations: g('ei-obs').trim() }, gob);
          if (gob) await G.registrar({ nombre: m.insumoName || m.item, lote: up(g('ei-lote')), delta: Math.floor(Number(q)) - num(m.quantity), codigo: gob.codigo, motivo: gob.motivo, nota: gob.nota, origen: 'EDITAR_INGRESO', antes: { cantidad: num(m.quantity), lote: m.batch || '', vence: soloFecha(m.expirationDate) }, despues: { cantidad: Math.floor(Number(q)), lote: up(g('ei-lote')), vence: g('ei-vence') || '' }, insumoId: ins ? ins.id : '' });
          cerrar(); toast('Ingreso actualizado', gob ? 'Código de seguimiento: ' + gob.codigo : 'Se registró la corrección (el ingreso original no se modifica) y el stock quedó ajustado.', 'success');
          // El Historial se actualiza solo (escucha en tiempo real); Existencias se recarga aquí
          if (typeof window.loadFirstPage === 'function') window.loadFirstPage();
          document.dispatchEvent(new CustomEvent('sar:ingreso-editado', { detail: { id } }));
        } catch (e) { err.textContent = e.message || String(e); b.disabled = false; }
      };
    } catch (e) { toast('No se pudo abrir', e.message || String(e), 'error'); }
  }

  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('.btn-edit-mov') : null;
    if (b) { e.preventDefault(); abrir(b.dataset.id); }
  });

  const api = { abrir, aplicarEdicion, lotesDe, guardar, cadena, vigenteDe };
  if (typeof window !== 'undefined') window.SAR_EditarIngreso = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
