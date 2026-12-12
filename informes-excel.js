/* ==========================================================================
   INFORMES EN EXCEL (v21.329, DECISIONES 4.360) — libro del contable y el disponible.
   window.SAR_Informes = { hojas(filas), libroSemanal(datos, XL), descargarXlsx(datos, nombre), CAB }
   · hojas(filas) es PURA: arma las hojas «Contable» y «Disponible» (encabezados en español, subtotal por bodega y total al pie)
     desde las filas de SAR_Saldos.fila(id, insumo). Sin datos de pacientes.
   · libroSemanal(datos, XL) arma el libro (workbook de SheetJS) con esas hojas y, si vienen, «Recepciones OC», «Por recibir»
     y «Por entregar». Lo usa la descarga de Auditoría y lo usará el envío semanal por correo (mismo libro).
   ========================================================================== */
(function (window) {
  'use strict';
  const num = (v) => Number(v) || 0;
  const ETIQ = { SIN_RESPALDO: 'Sin respaldo', LISTO: 'Listo para cuadrar', PROVISIONAL: 'Provisional', OK: 'OK' };
  const CAB = {
    Contable: ['Bodega', 'Insumo', 'ID producto', 'En sistema', 'Sobregiro', 'Saldo contable', 'Precio unitario', 'Valor contable', 'Estado', 'Actas con sobregiro (unidades)'],
    Disponible: ['Bodega', 'Insumo', 'ID producto', 'En sistema', 'Sobregiro', 'Disponible', 'Precio unitario', 'Valor disponible', 'Estado', 'Actas con sobregiro (unidades)']
  };
  const actasTxt = (r) => (r.actas || []).map(a => `${a.acta} (${a.qty})`).join(', ');

  /** Puro: { Contable: aoa, Disponible: aoa, resumen } con una fila por insumo, subtotal por bodega y TOTAL al pie. */
  function hojas(filas) {
    const lista = (filas || []).slice().sort((a, b) => String(a.bodega || '').localeCompare(String(b.bodega || ''), 'es') || String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'));
    const una = (tipo) => {
      const cont = tipo === 'Contable', out = [CAB[tipo]];
      const linea = (r) => [r.bodega || 'Sin bodega', r.nombre, r.codigo || '', num(r.q), num(r.sg), cont ? num(r.contable) : num(r.disp), num(r.pu), cont ? num(r.valContable) : num(r.valDisp), ETIQ[r.estado] || r.estado || '', actasTxt(r)];
      const suma = (rs, nom) => [nom, '', '', rs.reduce((s, r) => s + num(r.q), 0), rs.reduce((s, r) => s + num(r.sg), 0), rs.reduce((s, r) => s + (cont ? num(r.contable) : num(r.disp)), 0), '', rs.reduce((s, r) => s + (cont ? num(r.valContable) : num(r.valDisp)), 0), '', ''];
      let grupo = [], actual = null;
      const cerrar = () => { if (grupo.length) out.push(suma(grupo, `Subtotal ${actual || 'Sin bodega'}`)); grupo = []; };
      lista.forEach(r => { const b = r.bodega || 'Sin bodega'; if (actual !== null && b !== actual) cerrar(); actual = b; grupo.push(r); out.push(linea(r)); });
      cerrar();
      out.push(suma(lista, 'TOTAL'));
      return out;
    };
    const bodegas = new Set(lista.map(r => r.bodega || 'Sin bodega'));
    return { Contable: una('Contable'), Disponible: una('Disponible'), resumen: { productos: lista.length, bodegas: bodegas.size, valorContable: lista.reduce((s, r) => s + num(r.valContable), 0), valorDisponible: lista.reduce((s, r) => s + num(r.valDisp), 0) } };
  }

  /** Puro: hojas extra (solo las que traen datos). */
  function extras(datos) {
    const out = {}, recs = (datos && datos.recs) || [], porRec = (datos && datos.porRecibir) || [], grp = (datos && datos.grupos) || [];
    if (recs.length) out['Recepciones OC'] = [['ID recepción', 'Orden', 'Fecha', 'Hora', 'Guía', 'Bodega', 'Producto', 'Unidades', 'Lote', 'Vence', 'Registró', 'Estado', 'Recepción conforme'],
      ...recs.flatMap(x => (x.detalle || []).map(d => [x.recId || '', x.numeroOC || '', x.fecha || '', x.hora || '', x.guia || '', x.bodega || '', d.insumoName || d.descripcion || '', num(d.cantidad), d.lote || 'S/L', d.vence || 'N/A', x.usuario || '', x.anulada ? 'ANULADA' : '', x.tipoConforme || '']))];
    if (porRec.length) out['Por recibir'] = [['Orden', 'Proveedor', 'Producto', 'ID producto', 'Pedido', 'Recibido', 'Falta recibir', 'Tipo'],
      ...porRec.flatMap(o => (o.lineas || []).map(l => [o.numeroOC || '', o.proveedor || '', l.producto || '', l.codigoMP || '', num(l.pedido), num(l.recibido), num(l.pendiente), o.parcial ? 'Recepción parcial' : 'Sin recibir']))];
    if (grp.length) out['Por entregar'] = [['Centro', 'Producto', 'ID producto', 'Pendiente', 'Disponible en stock', 'Se puede entregar'],
      ...grp.flatMap(g => (g.items || []).map(p => [g.centro || '', p.nombre || '', p.codigo || '', num(p.pendiente), num(p.disponible), num(p.entregable)]))];
    return out;
  }

  const ANCHOS = { Bodega: 22, Insumo: 44, 'Actas con sobregiro (unidades)': 30, Producto: 40, Proveedor: 28 };
  /** Libro (SheetJS) con «Contable» y «Disponible» primero. datos = { filas, recs?, porRecibir?, grupos? }. XL = window.XLSX. */
  function libroSemanal(datos, XL) {
    XL = XL || window.XLSX; if (!XL || !XL.utils) throw new Error('El generador de Excel aún no carga. Intenta de nuevo en unos segundos.');
    const h = hojas((datos && datos.filas) || []), todas = { Contable: h.Contable, Disponible: h.Disponible, ...extras(datos) };
    const wb = XL.utils.book_new();
    Object.keys(todas).forEach(nom => {
      const aoa = todas[nom], ws = XL.utils.aoa_to_sheet(aoa);
      ws['!cols'] = aoa[0].map(c => ({ wch: ANCHOS[c] || Math.max(10, String(c).length + 2) }));
      XL.utils.book_append_sheet(wb, ws, nom);
    });
    return { wb, hojas: todas, resumen: h.resumen };
  }

  function descargarXlsx(datos, nombre) {
    const XL = window.XLSX, r = libroSemanal(datos, XL);
    XL.writeFile(r.wb, nombre || `Contable_y_disponible_${new Date().toISOString().slice(0, 10)}.xlsx`);
    return r;
  }

  const api = { hojas, extras, libroSemanal, descargarXlsx, CAB, ETIQ };
  window.SAR_Informes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
