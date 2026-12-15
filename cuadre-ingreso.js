/* ==========================================================================
   CUADRE AUTOMÁTICO DE LO ADEUDADO AL INGRESAR (v21.228)
   Regla del usuario: si un producto quedó «adeudado» (sobregiro: se entregó con acta sin stock en el sistema,
   porque había unidades que aún no estaban ingresadas), al ingresar unidades se descuenta primero lo adeudado.
   Se usa dentro de la MISMA transacción del ingreso (recepción de OC, ingreso manual, ingreso rápido):
   ajusta cantidad, lotes (FEFO) y sobregiro, y deja un movimiento CUADRE_SOBREGIRO por cada acta cubierta.
   ========================================================================== */
(function (window) {
  'use strict';
  const num = (v) => Number(v) || 0;
  /**
   * o = { ref, antes (datos del producto antes del ingreso o null), quantity y batches ya con el ingreso sumado,
   *       documento (REC-…, ING-…, INV-…), bodega, nombre, usuario }
   * Devuelve null si no hay nada que cuadrar, o { quantity, batches, sobregiro, sobregiroDetalle, cuadrado, cubiertas }.
   */
  function aplicar(f, db, tx, o) {
    const A = window.SAR_ActasEntrega;
    if (!o || !o.antes || !(num(o.antes.sobregiro) > 0) || !A || typeof A.cuadrar !== 'function') return null;
    /* v21.230: se cuadra a lo más lo que INGRESA ahora (no el stock que ya había), para que anular la recepción lo deshaga exacto */
    const ingresa = Math.max(0, num(o.quantity) - num(o.antes.quantity));
    const c = A.cuadrar({ ...o.antes, quantity: num(o.quantity), batches: o.batches || [] }, ingresa);
    if (!c || !(c.cuadrado > 0)) return null;
    /* 4.325: registro único. La bodega real entrega a CONSUMO lo que ya había salido con el acta (el libro por bodega baja aquí). */
    const colaL = (c.usados || []).map(u => ({ lote: String(u.batch || 'S/L'), vence: u.expirationDate || '', rem: num(u.used) })).filter(u => u.rem > 0);
    let idxL = 0;
    const lotesPara = (qObj) => {
      let falta = num(qObj); const resL = [];
      while (falta > 0 && idxL < colaL.length) {
        const u = colaL[idxL], toma = Math.min(falta, u.rem);
        if (toma > 0) { resL.push({ lote: u.lote, vence: u.vence, q: toma }); u.rem -= toma; falta -= toma; }
        if (u.rem <= 0) idxL++;
      }
      return resL;
    };
    (c.cubiertas || []).forEach(cu => {
      const lotesCu = lotesPara(cu.qty);
      window.SAR_Mov.registrar(tx, {
        type: 'CUADRE_SOBREGIRO', efecto: 'STOCK', insumoId: o.ref.id, insumoName: o.nombre || o.antes.name || o.antes.code || 'S/N', quantity: num(cu.qty), delta: -num(cu.qty), user: o.usuario || '',
        bodegaOrigen: String(o.antes.location || o.bodega || '').trim() || 'Bodega Central', bodegaDestino: 'CONSUMO', documento: o.documento || '',
        document: o.documento || '', batch: lotesCu.length === 1 ? lotesCu[0].lote : 'MULTI-LOTE', ...(lotesCu.length ? { lotes: lotesCu } : {}), idInsumoOrigen: o.ref.id,
        observacion: `Cuadre automático al ingresar (${o.documento || 'ingreso'}): ${cu.qty} u. entregadas antes con el acta ${cu.acta} sin stock en el sistema se descuentan de lo ingresado.`,
        actaId: cu.acta, automatico: true
      }, { f, db });
    });
    return { quantity: c.quantity, batches: c.batches, sobregiro: c.sobregiro, sobregiroDetalle: c.sobregiroDetalle, cuadrado: c.cuadrado, cubiertas: c.cubiertas, usados: (c.usados || []).map(u => ({ batch: u.batch, expirationDate: u.expirationDate || '', used: num(u.used) })) };
  }
  window.SAR_CuadreIngreso = { aplicar };
  if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_CuadreIngreso;
})(typeof window !== 'undefined' ? window : globalThis);
