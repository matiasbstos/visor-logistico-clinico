/* ==========================================================================
   INICIO: «Por recibir» y «Por entregar» (v21.356)
   Siete conteos con enlace directo a donde se resuelven. No lee nada propio: usa lo que ya leyeron la campana (SAR_Pendientes), la lista de
   solicitudes nuevas y las fichas de la portada. Un número que todavía no se conoce se muestra «…», nunca 0.
   window.SAR_InicioPendientes = { filas, pintar }   (filas es pura)
   ========================================================================== */
(function (window, document) {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** Puro. d = { resumen (SAR_Pendientes.resumen() o null), enRecepcion (número o null), solicitudes (número o null) } */
  function filas(d) {
    const r = (d && d.resumen) || null, v = (x) => (x == null ? null : Number(x) || 0);
    return {
      recibir: [
        { t: 'Órdenes fuera de plazo o con multa detenida', n: v(d && d.fueraPlazo), ir: 'view-seguimiento-oc', alto: true },
        { t: 'Órdenes en camino', n: r ? v(r.enCamino) : null, ir: 'view-seguimiento-oc' },
        { t: 'Productos esperando en recepción', n: v(d && d.enRecepcion), ir: 'view-inventario' },
        { t: 'Órdenes sin recepción conforme', n: r ? v(r.sinConforme) : null, ir: 'view-seguimiento-oc' }],
      entregar: [
        { t: 'Solicitudes sin preparar', n: v(d && d.solicitudes), ir: 'view-solicitudes-insumos' },
        { t: 'Productos adeudados a los centros', n: r ? v(r.productosAdeudados) : null, ir: 'view-pendientes-entrega' },
        { t: 'Actas sin confirmar', n: r ? v(r.sinConfirmar) : null, ir: 'view-actas-entrega' }]
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { filas };
  if (!document || !document.addEventListener) return;

  /** Fichas con unidades en una bodega de recepción transitoria activa. null si todavía no se conocen las bodegas. */
  function enRecepcion() {
    const B = window.SAR_BodegaRecepcion, items = window.insumosDataCache; if (!B || !B.avisoDe || !Array.isArray(items) || !items.length || !(window.__sarBodegasCache || []).length) return null;
    const memo = new Map(), es = (n) => { if (!memo.has(n)) memo.set(n, !!B.avisoDe(n)); return memo.get(n); };
    return items.filter(i => Number(i.quantity) > 0 && !i.fusionadoEn && String(i.estado || i.status || '').toUpperCase() !== 'FUSIONADO' && es(i.location || i.bodegaNombre || '')).length;
  }
  const col = (t, ico, l) => `<section class="ip-col"><h3><span class="et-ico" aria-hidden="true"><i class="ph-bold ${esc(ico)}"></i></span>${esc(t)}</h3>${l.map(x => `<button type="button" class="ip-fila" data-go="${esc(x.ir)}"><span>${esc(x.t)}</span><b${x.n == null ? ' class="ip-esp"' : (x.n ? (x.alto ? ' class="ip-alto"' : '') : ' class="ip-cero"')}>${x.n == null ? '…' : Number(x.n).toLocaleString('es-CL')}</b><i class="ph-bold ph-caret-right" aria-hidden="true"></i></button>`).join('')}</section>`;
  function pintar() {
    const h = document.getElementById('inicio-pendientes'); if (!h) return; const P = window.SAR_Pendientes;
    const f = filas({ resumen: P && P.resumen ? P.resumen() : null, enRecepcion: enRecepcion(), fueraPlazo: window.SAR_PlazosOC && window.SAR_OrdenesVivas ? window.SAR_PlazosOC.avisos(window.SAR_OrdenesVivas).filter(a => a.n === 1).length : null, solicitudes: Array.isArray(window.SAR_SolicitudesNuevas) ? window.SAR_SolicitudesNuevas.length : null });
    h.innerHTML = col('Por recibir', 'ph-arrow-line-down', f.recibir) + col('Por entregar', 'ph-truck', f.entregar);   /* guardian-ok: col() escapa con esc() */
  }
  ['sar-pendientes', 'sar-avisos', 'sar-portada'].forEach(ev => window.addEventListener(ev, pintar));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pintar); else pintar();
  window.SAR_InicioPendientes = { filas, pintar };
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
