/* 4.368 · Trazabilidad interactiva, validación operativa y desbloqueo de stock reservado (v21.338). */
(function (window) {
  'use strict';

  const num = (v) => (isFinite(Number(v)) ? Number(v) : 0);
  const limpio = (v) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
  const esc = (s) => {
    if (typeof window.escapeHTML === 'function') return window.escapeHTML(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  };
  const bodegaDe = (d) => limpio((d && (d.location || d.bodegaNombre || d.bodega)) || '') || 'Bodega Central';

  function foliosActivosDe(d) {
    const r = (d && d.reservas && typeof d.reservas === 'object') ? d.reservas : {};
    return Object.keys(r).filter((k) => num(r[k]) > 0);
  }

  function estadoBloqueoFicha(docData) {
    const d = docData || {};
    const enSistema = num(d.quantity !== undefined ? d.quantity : d.cantidad);
    const sobregiro = Math.max(0, num(d.sobregiro));
    const reservado = Math.max(0, num(d.reservado));
    const contable = enSistema - sobregiro;
    const disponible = Math.max(0, contable);
    const fisico = enSistema + reservado;
    const folios = foliosActivosDe(d);
    return {
      enSistema,
      sobregiro,
      reservado,
      contable,
      disponible,
      fisico,
      folios,
      bloqueoTotal: disponible <= 0 && reservado > 0,
      disponibilidadParcial: disponible > 0 && reservado > 0
    };
  }

  function estadoBloqueoMaestro(maestro) {
    const m = maestro || {};
    const fichas = Array.isArray(m.fichas) ? m.fichas : [];
    const disponible = m.disponibleTotal !== undefined
      ? num(m.disponibleTotal)
      : fichas.reduce((t, f) => t + estadoBloqueoFicha(f.data || f).disponible, 0);
    const reservado = m.reservadoTotal !== undefined
      ? num(m.reservadoTotal)
      : fichas.reduce((t, f) => t + estadoBloqueoFicha(f.data || f).reservado, 0);
    const fisico = m.fisicoTotal !== undefined
      ? num(m.fisicoTotal)
      : fichas.reduce((t, f) => t + estadoBloqueoFicha(f.data || f).fisico, 0);
    const foliosSet = new Set();
    fichas.forEach((f) => foliosActivosDe(f.data || f).forEach((k) => foliosSet.add(k)));
    return {
      disponible,
      reservado,
      fisico,
      folios: [...foliosSet],
      bloqueoTotal: disponible <= 0 && reservado > 0,
      disponibilidadParcial: disponible > 0 && reservado > 0
    };
  }

  /**
   * Valida en transacción que una salida/movimiento/ajuste negativo no consuma ni toque unidades reservadas.
   * opc: { excluirFolio?, operacion?, nombre? }
   */
  function validarConsumoContraReserva(docData, qty, opc) {
    const d = docData || {};
    const o = opc || {};
    const excluir = String(o.excluirFolio || '').trim();
    const resMap = (d.reservas && typeof d.reservas === 'object') ? d.reservas : {};
    const propio = excluir ? Math.max(0, num(resMap[excluir])) : 0;
    const reservadoTotal = Math.max(0, num(d.reservado));
    const reservadoAjeno = Math.max(0, reservadoTotal - propio);
    const enSistema = num(d.quantity !== undefined ? d.quantity : d.cantidad);
    const sobregiro = Math.max(0, num(d.sobregiro));
    const disponible = Math.max(0, enSistema - sobregiro);
    const q = Math.max(0, num(qty));

    if (reservadoAjeno <= 0) {
      return { ok: true, disponible, reservado: 0 };
    }

    const foliosAjenos = foliosActivosDe(d).filter((k) => k !== excluir);
    const foliosTxt = foliosAjenos.length ? foliosAjenos.join(', ') : 'acta(s) por confirmar';
    const nomTxt = o.nombre ? `${limpio(o.nombre)}: ` : '';
    const opTxt = o.operacion ? ` en ${limpio(o.operacion)}` : '';

    if (disponible <= 0) {
      const err = new Error(`${nomTxt}Operación bloqueada${opTxt}: 0 u. disponibles y ${reservadoAjeno} u. reservadas (${foliosTxt}). Confirma o anula el flujo dueño de la reserva antes de operar.`);
      err.code = 'sar/stock-reservado';
      err.disponible = 0;
      err.reservado = reservadoAjeno;
      err.folios = foliosAjenos;
      throw err;
    }

    if (q > disponible) {
      const err = new Error(`${nomTxt}Tope por reserva${opTxt}: solo hay ${disponible} u. disponibles (${reservadoAjeno} u. reservadas en ${foliosTxt}). No puedes consumir ni mover ${q} u.`);
      err.code = 'sar/stock-reservado';
      err.disponible = disponible;
      err.reservado = reservadoAjeno;
      err.folios = foliosAjenos;
      throw err;
    }

    return { ok: true, disponible, reservado: reservadoAjeno };
  }

  function fmtFecha(v) {
    if (!v) return '';
    if (typeof v === 'object') {
      if (typeof v.toDate === 'function') v = v.toDate();
      else if (typeof v.seconds === 'number') v = new Date(v.seconds * 1000);
    }
    if (v instanceof Date && !isNaN(v.getTime())) {
      return v.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
    const s = String(v).trim();
    if (!s) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return s;
  }

  function extraerLotesDeActa(acta, insumoId) {
    const items = Array.isArray(acta && acta.items) ? acta.items : [];
    const out = [];
    items.forEach((it) => {
      if (!it || it.id !== insumoId) return;
      const lista = (it.reserva && Array.isArray(it.reserva.lotes) && it.reserva.lotes.length)
        ? it.reserva.lotes
        : (Array.isArray(it.lotes) ? it.lotes : []);
      lista.forEach((l) => {
        if (!l) return;
        const batch = limpio(l.batch || l.lote || 'S/L') || 'S/L';
        const q = num(l.used != null ? l.used : (l.q != null ? l.q : l.cantidad));
        const exp = limpio(l.expirationDate || l.vence || '');
        if (batch || q > 0) out.push({ lote: batch, q, vence: exp });
      });
    });
    return out;
  }

  function actaPendienteActiva(a) {
    return !!(a && a.estado === 'EMITIDA' && a.confirmacion && a.confirmacion.estado === 'PENDIENTE');
  }

  /**
   * Resuelve reservas activas de una ficha Insumos (mapa explícito + fallback legacy + detección huérfana).
   */
  async function resolverReservasFicha(insumoId, docData, opc) {
    const o = opc || {};
    const f = o.f || window.firebaseFirestore;
    const D = o.db || window.firebaseDb;
    let d = docData || null;

    if ((!d || (!d.name && d.quantity == null && d.reservado == null)) && insumoId && f && D && f.getDoc) {
      try {
        const sn = await f.getDoc(f.doc(D, 'Insumos', String(insumoId)));
        if (sn.exists()) d = sn.data();
      } catch (_) { /* sin lectura adicional */ }
    }
    d = d || {};

    const bodega = bodegaDe(d);
    const totalReservado = Math.max(0, num(d.reservado));
    const resMap = (d.reservas && typeof d.reservas === 'object') ? d.reservas : {};
    const foliosMap = foliosActivosDe(d);
    const items = [];
    const resueltos = new Set();
    let sumResuelto = 0;

    if (totalReservado <= 0 && foliosMap.length === 0) {
      return { insumoId: String(insumoId || ''), bodega, totalReservado: 0, items: [], tieneHuerfanas: false };
    }

    if (f && D && f.getDoc) {
      for (const folio of foliosMap) {
        const cant = num(resMap[folio]);
        if (cant <= 0) continue;
        if (/^SOL-/i.test(folio)) {
          try {
            const ss = await f.getDoc(f.doc(D, 'Solicitudes_Insumos', folio));
            if (ss.exists()) {
              const s = ss.data();
              const est = String(s.estado || '').toUpperCase();
              if (!['ANULADA', 'CERRADA', 'RECHAZADA', 'ENTREGADA', 'DESPACHADA'].includes(est)) {
                items.push({
                  tipo: 'Solicitud',
                  folio,
                  destinatario: limpio(s.unidad || s.centro || s.solicitante || 'Solicitud activa'),
                  bodega,
                  fecha: fmtFecha(s.creadaEn || s.fecha),
                  lotes: [],
                  cantidad: cant,
                  insumoId: String(insumoId || ''),
                  navegable: true,
                  huerfana: false,
                  origen: 'mapa'
                });
                resueltos.add(folio);
                sumResuelto += cant;
              }
            }
          } catch (_) { /* sigue con fallback */ }
          continue;
        }

        try {
          const sa = await f.getDoc(f.doc(D, 'Actas_Entrega', folio));
          if (sa.exists()) {
            const a = sa.data();
            if (actaPendienteActiva(a)) {
              items.push({
                tipo: 'Acta de Entrega',
                folio,
                destinatario: limpio(a.centro || 'Sin destinatario'),
                bodega,
                fecha: fmtFecha(a.fecha || a.emitidaEn || a.creadaEn),
                lotes: extraerLotesDeActa(a, insumoId),
                cantidad: cant,
                insumoId: String(insumoId || ''),
                navegable: true,
                huerfana: false,
                origen: 'mapa'
              });
              resueltos.add(folio);
              sumResuelto += cant;
            }
          }
        } catch (_) { /* sigue con fallback */ }
      }
    }

    // Fallback legacy: si reservado > resuelto (ej. reservas{} vacío en fichas antiguas)
    if (totalReservado > sumResuelto && insumoId && f && D && f.getDocs && f.query && f.where) {
      try {
        const q = f.query(f.collection(D, 'Actas_Entrega'), f.where('estado', '==', 'EMITIDA'), f.limit(500));
        const sn = await f.getDocs(q);
        (sn.docs || []).forEach((docSnap) => {
          const folio = docSnap.id;
          if (resueltos.has(folio)) return;
          const a = docSnap.data();
          if (!actaPendienteActiva(a)) return;
          const matchItems = (Array.isArray(a.items) ? a.items : []).filter((it) => it && it.id === insumoId);
          if (!matchItems.length) return;
          const qtyMatch = matchItems.reduce((t, it) => {
            if (it.reserva && num(it.reserva.qty) > 0) return t + num(it.reserva.qty);
            if (a.reservaStock !== false) return t + num(it.cantidad);
            return t;
          }, 0);
          if (qtyMatch <= 0) return;
          items.push({
            tipo: 'Acta de Entrega',
            folio,
            destinatario: limpio(a.centro || 'Sin destinatario'),
            bodega,
            fecha: fmtFecha(a.fecha || a.emitidaEn || a.creadaEn),
            lotes: extraerLotesDeActa(a, insumoId),
            cantidad: qtyMatch,
            insumoId: String(insumoId || ''),
            navegable: true,
            huerfana: false,
            origen: 'legacy'
          });
          resueltos.add(folio);
          sumResuelto += qtyMatch;
        });
      } catch (_) { /* sin consulta */ }
    }

    if (totalReservado > sumResuelto) {
      items.push({
        tipo: 'Reserva sin respaldo',
        folio: '',
        destinatario: 'Reserva sin documento activo (auditar)',
        bodega,
        fecha: '',
        lotes: [],
        cantidad: totalReservado - sumResuelto,
        insumoId: String(insumoId || ''),
        navegable: false,
        huerfana: true,
        origen: 'huerfana'
      });
    }

    return {
      insumoId: String(insumoId || ''),
      bodega,
      totalReservado,
      items,
      tieneHuerfanas: items.some((x) => x.huerfana)
    };
  }

  async function resolverReservasMaestro(maestro, opc) {
    const fichas = Array.isArray(maestro && maestro.fichas) ? maestro.fichas : [];
    const listas = [];
    let totalReservado = 0;
    for (const fItem of fichas) {
      const id = fItem.id;
      const d = fItem.data || fItem;
      const est = estadoBloqueoFicha(d);
      if (est.reservado <= 0 && est.folios.length === 0) continue;
      totalReservado += est.reservado;
      const res = await resolverReservasFicha(id, d, opc);
      res.items.forEach((it) => listas.push(it));
    }
    return {
      totalReservado,
      items: listas,
      tieneHuerfanas: listas.some((x) => x.huerfana)
    };
  }

  function cerrarModal() {
    const el = document.getElementById('modal-reservas-detalle');
    if (el) el.remove();
  }

  async function irAFlujo(reserva) {
    cerrarModal();
    if (!reserva || !reserva.navegable || !reserva.folio) return;
    if (reserva.tipo === 'Solicitud') {
      if (typeof window !== 'undefined' && window.location) window.location.hash = 'view-solicitudes-insumos';
      return;
    }
    if (typeof window !== 'undefined' && window.location) window.location.hash = 'view-actas-entrega';
    const A = window.SAR_ActasEntrega;
    if (A && typeof A.verPorNumero === 'function') {
      setTimeout(() => { A.verPorNumero(reserva.folio); }, 80);
    }
  }

  function textoLotes(lotes) {
    if (!Array.isArray(lotes) || !lotes.length) return 'Por definir';
    return lotes.map((l) => `${l.lote || 'S/L'}${l.q ? ' (' + l.q + ')' : ''}`).join(', ');
  }

  async function abrirModalReservas(params) {
    const p = params || {};
    cerrarModal();
    if (typeof document === 'undefined' || !document.body) return;

    const ov = document.createElement('div');
    ov.id = 'modal-reservas-detalle';
    ov.className = 'res-modal-overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = `<div class="res-modal-box">
      <div class="res-modal-head">
        <div>
          <h3>Detalle de stock reservado</h3>
          <p class="res-modal-sub">${esc(p.nombre || 'Insumo')}${p.bodega ? ' · ' + esc(p.bodega) : ''}</p>
        </div>
        <button type="button" class="btn btn-icon res-modal-cerrar" aria-label="Cerrar"><i class="ph ph-x"></i></button>
      </div>
      <div class="res-modal-body">
        <p class="res-modal-loading">Consultando flujos activos con reserva...</p>
      </div>
    </div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', (e) => {
      if (e.target === ov || e.target.closest('.res-modal-cerrar')) cerrarModal();
    });

    const body = ov.querySelector('.res-modal-body');
    let resultado;
    try {
      if (p.maestro) resultado = await resolverReservasMaestro(p.maestro);
      else resultado = await resolverReservasFicha(p.docId, p.docData);
    } catch (e) {
      body.innerHTML = `<p class="res-modal-empty">No se pudieron cargar las reservas: ${esc((e && e.message) || e)}</p>`;
      return;
    }

    if (!resultado.items.length) {
      body.innerHTML = '<p class="res-modal-empty">No se encontraron reservas activas para este producto.</p>';
      return;
    }

    const filas = resultado.items.map((it, idx) => {
      const folioHtml = it.folio ? `<strong>${esc(it.folio)}</strong>` : '<span class="res-huerfana-tag">Sin folio</span>';
      const estadoOrig = it.origen === 'legacy' ? '<br><small class="exm-sub">Reconstruido (acta activa)</small>' : '';
      const destHtml = it.huerfana
        ? `<span class="res-huerfana-tag">${esc(it.destinatario)}</span>`
        : `${esc(it.destinatario)}`;
      const btnAccion = it.navegable
        ? `<button type="button" class="btn btn-primary btn-sm res-ir-flujo" data-idx="${Number(idx)}">Ir al acta</button>`
        : '<span class="res-huerfana-hint">Revisar en Auditoría</span>';
      return `<tr class="${it.huerfana ? 'res-huerfana-row' : ''}">
        <td>${esc(it.tipo)}<br>${folioHtml}${estadoOrig}</td><!-- guardian-ok: folioHtml y estadoOrig escapados con esc() -->
        <td>${destHtml}<!-- guardian-ok: destHtml escapado con esc() --></td>
        <td>${esc(it.bodega || '—')}</td>
        <td>${esc(it.fecha || '—')}</td>
        <td>${esc(textoLotes(it.lotes))}</td>
        <td style="text-align:right;"><b>${Number(it.cantidad).toLocaleString('es-CL')}</b></td>
        <td style="text-align:right;">${btnAccion}<!-- guardian-ok: btnAccion escapado con Number() --></td>
      </tr>`;
    }).join('');

    body.innerHTML = `
      <div class="res-modal-resumen">Total reservado activo: <b>${Number(resultado.totalReservado).toLocaleString('es-CL')} u.</b> · Las unidades reservadas permanecen físicamente en bodega y están protegidas contra traspasos, mermas o ajustes a la baja.</div>
      <div class="table-wrapper">
        <table class="table exm-desglose-table">
          <thead><tr><th>Flujo / Folio</th><th>Destinatario / Unidad</th><th>Bodega</th><th>Fecha</th><th>Lote</th><th style="text-align:right;">Cant.</th><th style="text-align:right;">Acción</th></tr></thead>
          <tbody>${filas}<!-- guardian-ok: filas escapado con esc() y Number() --></tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:12px;">
        <button type="button" class="btn btn-outline res-modal-cerrar">Cerrar</button>
      </div>`;

    body.querySelectorAll('.res-ir-flujo').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = resultado.items[Number(btn.dataset.idx)];
        irAFlujo(item);
      });
    });
  }

  const api = {
    estadoBloqueoFicha,
    estadoBloqueoMaestro,
    validarConsumoContraReserva,
    resolverReservasFicha,
    resolverReservasMaestro,
    abrirModalReservas,
    irAFlujo,
    cerrarModal
  };

  window.SAR_Reservas = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
