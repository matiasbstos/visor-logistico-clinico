/* Copiado del simulador de B.A. (scratchpad/ba). Cambios: ignora subcolecciones (audit_logs) y lo sembrado por la prueba. */
// Auditor de cuadre por confirmación: todo cambio de quantity en Insumos/<id> debe venir, en la MISMA confirmación,
// con movimiento(s) que lo referencien por id y cuyo delta firmado sume exactamente el cambio.
const num = (v) => Number(v) || 0;
function efectos(h) {   // contrato propuesto: h.efectos=[{insumoId, delta}]; si no, lo que hoy se puede leer
  if (Array.isArray(h.efectos)) return h.efectos;
  const q = Math.abs(num(h.quantity)), o = h.idInsumoOrigen, d = h.idInsumoDestino, id = h.insumoId;
  if (o && d && o !== d) return [{ insumoId: o, delta: -q }, { insumoId: d, delta: q }];   // traspaso / cierre
  const quien = id || o || d; if (!quien) return [];
  if (h.delta == null) return [{ insumoId: quien, delta: NaN }];   // sin delta = no auditable
  return [{ insumoId: quien, delta: num(h.delta) }];
}
function instalar(F, etiqueta) {
  const fallas = [];
  F.db.auditar = (l, modo) => {
    if (F.db.sembrando) return;   // datos iniciales de la prueba (sin movimiento a propósito)
    const cambios = new Map(), movs = [];
    l.forEach(w => { const partes = w.path.split('/'); if (partes.length !== 2) return; const [c, id] = partes;
      if (c === 'Insumos') { const antes = num(w.antes && w.antes.quantity); const des = w.mode === 'delete' ? 0 : (F.todos('Insumos').find(x => x.id === id) || {}).quantity; const dq = num(des) - antes; if (dq || typeof des !== 'number' && w.mode !== 'delete') cambios.set(id, (cambios.get(id) || 0) + dq); }
      if (c === 'Historial_Movimientos') movs.push(w.data); });
    const suma = new Map(); movs.forEach(h => efectos(h).forEach(e => suma.set(e.insumoId, (suma.get(e.insumoId) || 0) + e.delta)));
    cambios.forEach((dq, id) => { const s = suma.get(id); if (s !== dq) fallas.push({ flujo: etiqueta(), id, cambioStock: dq, deltaMovs: s === undefined ? 'sin movimiento' : (isNaN(s) ? 'sin delta' : s), modo }); });
  };
  return fallas;
}
module.exports = { instalar, efectos };
