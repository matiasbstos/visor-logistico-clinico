/* ==========================================================================
   INGRESOS SIN OC — núcleo (v21.306, docs/DECISIONES.md 4.337)
   window.SAR_IngresosSinOC = { MOTIVOS, confirmar(rec, ctx), validar(rec), vencimiento(texto, hoy), norm, slug, … }
   La pantalla está en ingresos-sin-oc-ui.js; este archivo no toca el DOM (se prueba en Node: tests/ingresos-sin-oc.js).

   Una RECEPCIÓN = un motivo + su encabezado (centro / proveedor / donante, documento, destino) + una lista de productos.
   Se confirma con UN solo clic en UNA transacción (todo o nada):
     · Lecturas primero: marca de idempotencia Historial_Movimientos/ing-<opId>-0, cada N° de documento contra Seguimiento_OC
       (si es una OC cargada se bloquea: se recibe por la OC; excepción solo superadmin con motivo), cada ficha de Insumos UNA vez,
       el índice Contadores/gtin-<14> de cada código nuevo, el catálogo que se amplía y los préstamos otorgados que se devuelven.
     · Después las escrituras: las líneas del mismo producto se agrupan (dos lotes del mismo producto no pierden unidades),
       un movimiento por línea con SAR_Mov.registrar e id fijo ing-<opId>-<k> (un reintento no duplica), el pendiente de
       devolución del préstamo recibido, la devolución del préstamo otorgado (SAR_PrestamosOtorgados.aplicarRetorno, que registra
       su RETORNO_PRESTAMO con movId ing-<opId>-<k>-<préstamo> y NO toca Insumos: el stock lo suma este módulo, y no lo suma si esa línea ya
       figuraba en retornos[] del préstamo), el índice GTIN y el acta de la donación.
   Motivos: préstamo de otro centro (INGRESO_PRESTAMO, CENTRO:<centro> →), nos devuelven lo que prestamos (RETORNO_PRESTAMO),
   donación (INGRESO_DONACION, acta obligatoria), Cenabast o guía sin OC (INGRESO_PROVEEDOR). «Producto encontrado» NO pasa por
   aquí: es Regularización (regularizacion-ingresos.js).
   «Control al recibir» es solo un registro (controlRecepcion en el movimiento): el stock entra igual. La cuarentena por lote quedó
   pendiente por decisión del usuario (11-12).
   Sin internet: la recepción completa va a la cola (tipo 'ingreso-lote') con su mismo opId.
   ========================================================================== */
(function (window) {
  'use strict';
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const limpio = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  /** Nombre normalizado para comparar: sin tildes, minúsculas y espacios simples («GASA ESTÉRIL» = «gasa esteril»). */
  const norm = (t) => limpio(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const normBod = (t) => norm(t).replace(/\s+sar$/, '').trim();
  const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const txt = (v) => typeof v === 'string' && v.trim() !== '';
  const F = (ctx) => (ctx && ctx.f) || window.firebaseFirestore;
  const D = (ctx) => (ctx && ctx.db) || window.firebaseDb;
  const sesion = () => { const a = window.firebaseAuth || window.auth; return (a && a.currentUser && a.currentUser.email) || ''; };
  const rolDe = (ctx) => String((ctx && ctx.rol) || (typeof document !== 'undefined' && document.body && document.body.dataset && document.body.dataset.userRole) || '').toLowerCase().trim();
  /** Controlados: no existe un rol «químico farmacéutico» en el sistema; quedan para los administradores. */
  const ROLES_CONTROLADOS = ['admin', 'administrador', 'global', 'superadmin'];
  const MAX_LINEAS = 50;
  function error(msg, code, extra) { const e = new Error(msg); e.code = code || 'sar/ingreso-sin-oc'; if (extra) Object.assign(e, extra); return e; }

  /** Motivos de un ingreso sin OC. campos: lo que pide el encabezado. */
  const MOTIVOS = {
    prestamo: { nombre: 'Préstamo de otro centro', corto: 'Préstamo', tipo: 'INGRESO_PRESTAMO', origenTipo: 'prestamo_otro_centro', etiquetaOrigen: 'Centro que presta', etiquetaDoc: 'Memo o guía', docObligatorio: false },
    devolucion: { nombre: 'Nos devuelven lo que prestamos', corto: 'Devolución', tipo: 'RETORNO_PRESTAMO', origenTipo: 'retorno_prestamo', etiquetaOrigen: 'Centro que devuelve', etiquetaDoc: '', docObligatorio: false },
    donacion: { nombre: 'Donación', corto: 'Donación', tipo: 'INGRESO_DONACION', origenTipo: 'donacion', etiquetaOrigen: 'Donante', etiquetaDoc: 'N° de acta de donación', docObligatorio: true },
    cenabast: { nombre: 'Cenabast o guía sin OC', corto: 'Guía sin OC', tipo: 'INGRESO_PROVEEDOR', origenTipo: 'guia_sin_oc', etiquetaOrigen: 'Proveedor / Origen', etiquetaDoc: 'Orden de compra o documento', docObligatorio: false, origenObligatorio: false },
    encontrado: { nombre: 'Producto encontrado (no se contó)', corto: 'Encontrado', regularizacion: true }
  };

  // ---------------- puro ----------------
  const ultimoDia = (a, m) => new Date(a, m, 0).getDate();
  const iso = (a, m, d) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  /** Vencimiento escrito (MM/AAAA, día opcional) → { iso (AAAA-MM-DD; sin día = último del mes), dias, nivel } | { vacio } | { error }.
   *  nivel: 'vencido' (se rechaza), 'urgente' (≤ 30 días: pide motivo), 'aviso' (< 90 días), 'ok'. */
  function vencimiento(texto, hoy) {
    const s = limpio(texto).replace(/\s/g, ''); if (!s) return { vacio: true };
    let a, m, d = 0, x;
    if ((x = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s))) { a = +x[1]; m = +x[2]; d = x[3] ? +x[3] : 0; }
    else if ((x = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(s))) { d = +x[1]; m = +x[2]; a = +x[3]; }
    else if ((x = /^(\d{1,2})[/.-](\d{4}|\d{2})$/.exec(s))) { m = +x[1]; a = +x[2]; }
    else if ((x = /^(\d{2})(\d{4})$/.exec(s))) { m = +x[1]; a = +x[2]; }
    else if ((x = /^(\d{2})(\d{2})(\d{4})$/.exec(s))) { d = +x[1]; m = +x[2]; a = +x[3]; }
    else return { error: 'Escribe el vencimiento como mes/año (08/2027) o día/mes/año.' };
    if (a < 100) a += 2000;
    if (m < 1 || m > 12 || a < 2000 || a > 2100) return { error: 'El vencimiento no es una fecha válida.' };
    const ult = ultimoDia(a, m); if (!d) d = ult; if (d < 1 || d > ult) return { error: 'Ese día no existe en ese mes.' };
    const h = new Date((hoy || new Date()).getTime()); h.setHours(0, 0, 0, 0);
    const dias = Math.round((new Date(a, m - 1, d) - h) / 86400000);
    return { iso: iso(a, m, d), dias, nivel: dias < 0 ? 'vencido' : dias <= 30 ? 'urgente' : dias < 90 ? 'aviso' : 'ok' };
  }
  const MAX_ETQ_SUELTAS = 300;
  function normalizarEmpaque(l) {
    if (!l || typeof l !== 'object') return '';
    const e = String(l.empaque || '').toUpperCase().trim();
    if (e === 'CERRADA' || e === 'ABIERTA' || e === 'SUELTAS') return e;
    return '';
  }
  /** Cantidad total de una línea: empaque físico (CERRADA / ABIERTA / SUELTAS) o modo legado (cajas / unidades). */
  function cantidadDe(l) {
    if (!l) return 0;
    const emp = normalizarEmpaque(l);
    if (emp === 'CERRADA') {
      const nc = Math.max(0, Math.floor(num(l.cajas || 1)));
      const pc = Math.max(0, Math.floor(num(l.porCaja)));
      return nc * pc;
    }
    if (emp === 'ABIERTA' || emp === 'SUELTAS') {
      return Math.max(0, Math.floor(num(l.cantidad)));
    }
    if (l.modo === 'cajas') return Math.max(0, Math.floor(num(l.cajas))) * Math.max(0, Math.floor(num(l.porCaja))) + Math.max(0, Math.floor(num(l.sueltas)));
    return Math.floor(num(l.cantidad));
  }
  /** Puro (v21.343): calcula cuántas etiquetas BUL/INT/Unidad generará una línea según su empaque físico. */
  function planEtiquetasLinea(l) {
    const emp = normalizarEmpaque(l);
    const totalUnidades = cantidadDe(l);
    if (!emp || !(totalUnidades > 0)) {
      return { modoEmpaque: emp, totalUnidades, cajasPrincipales: 0, interioresPorCaja: 0, totalInteriores: 0, etiquetasUnidad: 0, totalEtiquetas: 0, uInterior: 0, resumenTexto: totalUnidades > 0 ? `${totalUnidades} u.` : 'Sin unidades' };
    }
    const uInt = Math.max(0, Math.floor(num(l.uInterior)));
    if (emp === 'CERRADA') {
      const nc = Math.max(1, Math.floor(num(l.cajas || 1)));
      const pc = Math.max(1, Math.floor(num(l.porCaja)));
      const uIntEf = (uInt > 0 && uInt < pc) ? uInt : 0;
      const intPorCaja = uIntEf > 0 ? Math.ceil(pc / uIntEf) : 0;
      const totInt = nc * intPorCaja;
      const conUni = !!(l && l.etiquetarUnidades) && uIntEf > 1 && uIntEf < pc;
      const etqU = conUni ? totalUnidades : 0;
      const txtCaja = nc === 1
        ? `1 Caja Principal (${pc} u. · Cerrada)`
        : `${nc} Cajas Principales (${pc} u. c/u · Cerradas)`;
      const txtInt = totInt > 0 ? ` + ${totInt} ${conUni ? 'Subcaja' : 'Interior'}${totInt === 1 ? '' : (conUni ? 's' : 'es')} (${uIntEf} u. c/u)` : ' (solo Caja Principal)';
      const txtUni = etqU > 0 ? ` + ${etqU} Unidad${etqU === 1 ? '' : 'es'} (1 u.)` : '';
      return { modoEmpaque: emp, totalUnidades, cajasPrincipales: nc, porCaja: pc, interioresPorCaja: intPorCaja, totalInteriores: totInt, etiquetasUnidad: etqU, etiquetarUnidades: conUni, totalEtiquetas: nc + totInt + etqU, uInterior: uIntEf, resumenTexto: txtCaja + txtInt + txtUni };
    }
    if (emp === 'ABIERTA') {
      const uIntEf = (uInt > 0 && uInt < totalUnidades) ? uInt : 0;
      const totInt = uIntEf > 0 ? Math.ceil(totalUnidades / uIntEf) : 0;
      const conUni = !!(l && l.etiquetarUnidades) && uIntEf > 1 && uIntEf < totalUnidades;
      const etqU = conUni ? totalUnidades : 0;
      const txtInt = totInt > 0 ? ` + ${totInt} ${conUni ? 'Subcaja' : 'Interior'}${totInt === 1 ? '' : (conUni ? 's' : 'es')} (${uIntEf} u. c/u)` : ' (solo Caja Principal)';
      const txtUni = etqU > 0 ? ` + ${etqU} Unidad${etqU === 1 ? '' : 'es'} (1 u.)` : '';
      return { modoEmpaque: emp, totalUnidades, cajasPrincipales: 1, porCaja: totalUnidades, interioresPorCaja: totInt, totalInteriores: totInt, etiquetasUnidad: etqU, etiquetarUnidades: conUni, totalEtiquetas: 1 + totInt + etqU, uInterior: uIntEf, resumenTexto: `1 Caja Principal (${totalUnidades} u. · Abierta)` + txtInt + txtUni };
    }
    // SUELTAS
    const gen = l.generarEtiquetasSueltas === true;
    const etqU = gen ? totalUnidades : 0;
    return {
      modoEmpaque: emp, totalUnidades, cajasPrincipales: 0, porCaja: 0, interioresPorCaja: 0, totalInteriores: 0,
      etiquetasUnidad: etqU, totalEtiquetas: etqU, uInterior: 0,
      resumenTexto: gen ? `${etqU} etiqueta${etqU === 1 ? '' : 's'} de unidad (sueltas)` : `Sin etiquetas (${totalUnidades} u. sueltas)`
    };
  }
  const esMedico = (l) => !l || !l.tipoInsumo || l.tipoInsumo === 'medico';
  /** Revisa una línea. → lista de errores (vacía si está bien). hoy opcional.
   *  Soporta los dos checkboxes independientes: sinLote y sinVencimiento (las 4 combinaciones). */
  function validarLinea(l, hoy) {
    const e = [], q = cantidadDe(l), emp = normalizarEmpaque(l);
    if (!txt(l && l.nombre)) e.push('Falta el producto.');
    else if (limpio(l.nombre).length > 200) e.push('El nombre del producto es demasiado largo.');
    if (!(q > 0)) e.push('Indica la cantidad (mayor que 0).'); else if (q > 1000000) e.push('La cantidad es demasiado grande.');
    if (emp === 'CERRADA') {
      if (!(Math.floor(num(l.cajas)) > 0)) e.push('Indica la cantidad de cajas iguales (al menos 1).');
      if (!(Math.floor(num(l.porCaja)) > 0)) e.push('Indica las unidades por caja (mayor que 0).');
      if (num(l.uInterior) < 0) e.push('Las unidades por etiqueta interior no pueden ser negativas.');
      const planE = planEtiquetasLinea(l);
      const maxEtq = planE.etiquetarUnidades ? 1500 : 500;
      if (planE.totalEtiquetas > maxEtq) e.push(`Se generarían ${planE.totalEtiquetas} etiquetas para este producto (máx. ${maxEtq} por línea). Aumenta las unidades por etiqueta interior o divide en más líneas.`);
    } else if (emp === 'ABIERTA') {
      if (num(l.uInterior) < 0) e.push('Las unidades por etiqueta interior no pueden ser negativas.');
      const planE = planEtiquetasLinea(l);
      const maxEtq = planE.etiquetarUnidades ? 1500 : 500;
      if (planE.totalEtiquetas > maxEtq) e.push(`Se generarían ${planE.totalEtiquetas} etiquetas para este producto (máx. ${maxEtq} por línea).`);
    } else if (emp === 'SUELTAS') {
      if (l.generarEtiquetasSueltas === true && q > MAX_ETQ_SUELTAS) e.push(`Para etiquetas de unidad sueltas el máximo es ${MAX_ETQ_SUELTAS} por línea (ingresa sin etiquetas o en cajas).`);
    } else if (l && l.modo === 'cajas' && (!(num(l.cajas) > 0) || !(num(l.porCaja) > 0))) {
      e.push('Indica el N° de cajas y las unidades por caja.');
    }
    const sinLote = !!(l && l.sinLote) || !esMedico(l);
    const sinVenc = (l && typeof l.sinVencimiento === 'boolean') ? (l.sinVencimiento || !esMedico(l)) : sinLote;
    if (!sinLote && !txt(l && l.lote)) e.push('Falta el lote (o marca «Producto sin lote (S/L)»).');
    const v = sinVenc ? { vacio: true } : vencimiento(l && l.vence, hoy);
    if (v.error) e.push(v.error);
    else if (v.vacio) { if (!sinVenc) e.push('Falta el vencimiento (o marca «Sin vencimiento»).'); }
    else if (v.nivel === 'vencido') e.push('Ese lote ya venció: no se ingresa.');
    else if (v.nivel === 'urgente' && !(limpio(l.vencMotivo).length >= 5)) e.push(`Vence en ${v.dias} días: escribe por qué se recibe igual.`);
    if (l && l.control && l.control.conforme === false && !(limpio(l.control.reparo).length >= 3)) e.push('Describe el problema que encontraste al recibir.');
    return e;
  }
  /** Revisa la recepción completa (sin leer nada). → lista de errores. */
  function validar(rec, hoy) {
    const e = [], r = rec || {}, M = MOTIVOS[r.motivo];
    if (!M) { e.push('Elige por qué entra.'); return e; }
    if (M.regularizacion) { e.push('Un producto encontrado se ingresa por Regularización.'); return e; }
    if (!txt(r.destino && r.destino.nombre)) e.push('Elige el destino en bodega.');
    if (r.motivo !== 'devolucion' && M.origenObligatorio !== false && !txt(r.origen)) e.push(`Falta: ${M.etiquetaOrigen.toLowerCase()}.`);
    if (M.docObligatorio && !txt(r.documento)) e.push(`Falta: ${M.etiquetaDoc}.`);
    if (r.motivo === 'donacion' && !(r.acta && txt(r.acta.nombre))) e.push('Adjunta el archivo del acta de donación.');
    const ls = Array.isArray(r.lineas) ? r.lineas : [];
    if (!ls.length) e.push('Aún no agregas productos.');
    if (ls.length > MAX_LINEAS) e.push(`Una recepción lleva hasta ${MAX_LINEAS} productos: confirma estos y sigue en otra.`);
    ls.forEach((l, i) => {
      validarLinea(l, hoy).forEach(x => e.push(`Producto ${i + 1} (${limpio(l.nombre) || 'sin nombre'}): ${x}`));
      if (r.motivo === 'devolucion' && !txt(l.prestamoId)) e.push(`Producto ${i + 1}: elige el préstamo que te devuelven.`);
    });
    gtinRepetidos(ls).forEach(x => e.push(`El código ${x.gtin14} está en dos productos distintos (${x.nombres.join(' y ')}): cada código es de un solo producto. Revisa cuál corresponde.`));
    if (r.excepcionOC && !(limpio(r.excepcionOC.motivo).length >= 10)) e.push('La excepción a la OC cargada necesita un motivo (10 caracteres o más).');
    return e;
  }
  /** Lote y vencimiento como se guardan: lote en mayúsculas o 'S/L'; vencimiento AAAA-MM-DD o 'N/A' (independientes). */
  function loteVence(l) {
    const sinL = !!(l && l.sinLote);
    const sinV = (l && typeof l.sinVencimiento === 'boolean') ? l.sinVencimiento : false;
    const v = sinV ? { vacio: true } : vencimiento(l && l.vence);
    return {
      lote: sinL ? 'S/L' : (limpio(l && l.lote).toUpperCase().slice(0, 80) || 'S/L'),
      vence: sinV ? 'N/A' : (v.iso || 'N/A')
    };
  }
  /** Suma lotes a una ficha (mismo lote y vencimiento se acumulan). Puro. → { batches, quantity } */
  function mezclar(datos, ingresos) {
    let lotes = Array.isArray(datos && datos.batches) ? datos.batches.map(b => ({ ...b, quantity: num(b.quantity) })) : [];
    if (!lotes.length && datos && num(datos.quantity) > 0) lotes = [{ batch: datos.batch || 'S/L', quantity: num(datos.quantity), expirationDate: datos.expirationDate || 'N/A' }];
    const vN = (v) => { const t = limpio(v); return /^(n\/?a|s\/v|-)?$/i.test(t) ? '' : t; };
    let total = 0;
    ingresos.forEach(g => {
      total += g.q;
      const fechaIng = g.fechaIngreso || new Date().toISOString().slice(0, 10);
      const ex = lotes.find(b => limpio(b.batch).toUpperCase() === g.lote && vN(b.expirationDate) === vN(g.vence));
      if (ex) { ex.quantity += g.q; if (g.porCaja > 0 && !(num(ex.porCaja) > 0)) ex.porCaja = g.porCaja; if (!ex.codigoLote && g.codigoLote) ex.codigoLote = g.codigoLote; if (!ex.fechaIngreso) ex.fechaIngreso = fechaIng; }
      else lotes.push({ batch: g.lote, quantity: g.q, expirationDate: g.vence, fechaIngreso: fechaIng, provider: g.proveedor || 'S/I', ...(g.porCaja > 0 ? { porCaja: g.porCaja } : {}), ...(g.codigoLote ? { codigoLote: g.codigoLote } : {}) });
    });
    if (typeof window.fefoCompare === 'function') lotes.sort(window.fefoCompare);
    return { batches: lotes, quantity: num(datos && datos.quantity) + total };
  }
  /** Los N° de documento que podrían ser una OC cargada (Seguimiento_OC/<slug>). */
  const documentosOC = (rec) => [...new Set([rec.oc, rec.documento].map(limpio).filter(Boolean))];
  const idFichaNueva = (nombre, destino) => `ing_${slug(nombre)}__${slug(destino)}`;
  const esCuarentena = (x) => !!x && x.status === 'CUARENTENA';
  /** Id estable de cada línea (B.A. 11-12): el que trae la pantalla (l.id) o, si no trae, uno derivado del contenido (sin la cantidad:
   *  corregir la cantidad tras un corte no crea otra línea). Dos líneas iguales sin id se distinguen por su orden de aparición. Puro. */
  function idsLinea(lineas) {
    const vistos = new Map();
    return lineas.map(l => {
      const propio = String(l.id == null ? '' : l.id).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
      let base = propio;
      if (!base) { const t = [norm(l.nombre), limpio(l.lote).toUpperCase(), limpio(l.vence), limpio(l.insumoId), limpio(l.prestamoId), l.sinLote ? 1 : 0].join('|'); let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; base = 'h' + h.toString(36); }
      const n = vistos.get(base) || 0; vistos.set(base, n + 1);
      return n ? `${base}x${n}` : base;
    });
  }
  /** Mismo código del fabricante en dos productos distintos de una recepción. Puro. → [{ gtin14, nombres }] */
  function gtinRepetidos(lineas) {
    const m = new Map();
    (lineas || []).forEach(l => { const g = l && l.gtin && String(l.gtin.gtin14 || ''); if (!/^\d{14}$/.test(g)) return; const s = m.get(g) || new Map(); s.set(norm(l.nombre), limpio(l.nombre)); m.set(g, s); });
    return [...m.entries()].filter(([, s]) => s.size > 1).map(([gtin14, s]) => ({ gtin14, nombres: [...s.values()] }));
  }
  /** ¿El nombre de una ficha nueva se parece a un controlado existente? (misma primera palabra del controlado, sin tildes ni espacios) → ficha o null */
  function controladoParecido(lista, nombre) {
    const compacto = norm(nombre).replace(/[^a-z0-9]/g, '');
    return (lista || []).find(i => {
      if (!i || i.controlado == null || i.controlado === false || String(i.controlado).trim() === '') return false;
      const pal = (norm(i.name).match(/[a-z]{4,}/) || [])[0];
      return !!pal && compacto.includes(pal);
    }) || null;
  }

  // ---------------- fichas (antes de la transacción) ----------------
  /** Busca la ficha de cada línea por nombre NORMALIZADO y bodega (sin tildes ni mayúsculas; también nombres anteriores). Una ficha en
   *  CUARENTENA no recibe lo que entra. Si la lista en memoria no está o no la tiene, lee Insumos. → Map(k → {id, nueva}) */
  async function resolverFichas(rec, ctx) {
    const f = F(ctx), out = new Map(), destino = limpio(rec.destino && rec.destino.nombre) || 'Bodega Central';
    let lista = Array.isArray(ctx && ctx.cache) ? ctx.cache : (Array.isArray(window.insumosDataCache) ? window.insumosDataCache : null), fresca = false;
    const leerTodo = async () => { const s = await f.getDocs(f.collection(D(ctx), 'Insumos')); const l = []; s.forEach(d => l.push({ id: d.id, ...d.data() })); fresca = true; return l; };
    const buscar = (l, nombre) => { const k = norm(nombre); return (l || []).find(i => i && !esCuarentena(i) && (norm(i.name) === k || (Array.isArray(i.nombresAnteriores) && i.nombresAnteriores.some(a => norm(a) === k))) && normBod(i.location || i.bodegaNombre || i.ubicacion || 'Bodega Central') === normBod(destino)); };
    if (!lista) lista = await leerTodo();
    /* Leslie (fase A): con SAR_BuscarFicha, «¿Es este producto?» (ID MP → código de barras → nombre → alias → parecido) en la bodega destino */
    const BF = ctx && ctx.buscarFicha !== undefined ? ctx.buscarFicha : window.SAR_BuscarFicha, decididas = new Map();
    const sarValido = (d) => { if (!d || d.fusionadoEn || d.status === 'CUARENTENA' || String(d.estado || '').toUpperCase() === 'FUSIONADO') return ''; const s = limpio(d.codigoSAR).toUpperCase(); return (s && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(s)) ? s : ''; };
    /* mismo criterio que la ficha (buscar-ficha.js): el ID MP solo no basta; sin ese módulo, solo el mismo nombre */
    const heredarSAR = (l) => {
      const H = window.SAR_BuscarFicha; if (H && H.heredarSAR) return H.heredarSAR(lista, l);
      const kNom = norm(l.nombre), hit = (lista || []).find(i => sarValido(i) && norm(i.name) === kNom);
      return hit ? sarValido(hit) : '';
    };
    for (const [k, l] of rec.lineas.entries()) {
      const sarH = heredarSAR(l);
      if (txt(l.insumoId)) { out.set(k, { id: l.insumoId, nueva: false, fija: true, ...(sarH ? { codigoSAR: sarH } : {}) }); continue; }
      let motivo = '';
      /* decidido antes de encolar sin conexión (prepararFichas): al reenviar no se vuelve a preguntar */
      if (txt(l.fichaElegida)) { out.set(k, { id: l.fichaElegida, nueva: false, ...(sarH ? { codigoSAR: sarH } : {}) }); continue; }
      if (txt(l.motivoNueva)) motivo = limpio(l.motivoNueva).slice(0, 300);
      else if (BF && BF.resolver) {
        const q = { nombre: l.nombre, codigoMP: l.codigoMP, gtin: l.gtin && l.gtin.gtin14, bodega: destino, interactivo: !(ctx && ctx.interactivo === false) };
        if (!BF.candidatos(lista, q).length && !fresca) { try { lista = await leerTodo(); } catch (e) { /* sin red: con la lista en memoria */ } }
        const kd = BF.compacto(l.nombre) + '|' + String(l.codigoMP || '') + '|' + String((l.gtin && l.gtin.gtin14) || '');
        if (!decididas.has(kd)) decididas.set(kd, await BF.resolver({ ...q, lista }, ctx));
        const r = decididas.get(kd);
        if (r.cancelado) throw error(`«${l.nombre}»: elige el producto que ya existe o explica por qué es distinto.`, 'sar/ficha-sin-decidir');
        if (r.ficha) { out.set(k, { id: r.ficha.id, nueva: false, ...(sarValido(r.ficha) || sarH ? { codigoSAR: sarValido(r.ficha) || sarH } : {}) }); continue; }
        motivo = r.motivo || '';
      } else {
        let x = buscar(lista, l.nombre);
        if (!x && !fresca) { try { lista = await leerTodo(); x = buscar(lista, l.nombre); } catch (e) { /* sin red: ficha por nombre */ } }
        if (x) { out.set(k, { id: x.id, nueva: false, ...(sarValido(x) || sarH ? { codigoSAR: sarValido(x) || sarH } : {}) }); continue; }
      }
      /* ficha nueva: si su id fijo ya existe (p. ej. quedó en CUARENTENA), se usa el siguiente libre: <id>__2, __3… (determinista) */
      const base = idFichaNueva(l.nombre, destino); let id = base;
      /* con «Es un producto distinto» (motivo) nunca se reutiliza un id existente: sería sumar a la ficha rechazada */
      for (let n = 2; (lista || []).some(i => i && i.id === id && (!!motivo || esCuarentena(i) || i.status === 'FUSIONADO' || !!i.fusionadoEn || norm(i.name) !== norm(l.nombre))); n++) id = `${base}__${n}`;
      const pc = controladoParecido(lista, l.nombre);
      out.set(k, { id, nueva: true, ...(sarH ? { codigoSAR: sarH } : {}), ...(pc ? { pareceControlado: pc.name || '' } : {}), ...(motivo ? { motivo } : {}) });
    }
    return out;
  }

  /** Sin conexión, ANTES de encolar: decide la ficha de cada línea («¿Es este producto?») con lo que haya en memoria y lo deja en la
   *  línea (fichaElegida | motivoNueva) para que el reenvío desde la cola no pregunte. Cancelar lanza error; sin datos, la línea queda igual. */
  async function prepararFichas(rec, ctx) {
    const fichas = await resolverFichas(rec, ctx);
    rec.lineas.forEach((l, k) => { const fi = fichas.get(k); if (!fi || fi.fija) return; if (!fi.nueva) l.fichaElegida = fi.id; else if (fi.motivo) l.motivoNueva = fi.motivo; });
    return rec;
  }

  // ---------------- confirmar (UNA transacción) ----------------
  /** rec = { opId, folio?, motivo, origen (centro / proveedor / donante), documento, oc?, acta?: {nombre, partes}, excepcionOC?: {motivo},
   *          destino: {nombre, id}, lineas: [{nombre, insumoId?, tipoInsumo, categoria, lote, vence, sinLote, vencMotivo, modo, cantidad,
   *          cajas, porCaja, sueltas, control: {conforme, reparo, embalaje, producto, frio}, gtin?: {gtin14, nivel, porEnvase},
   *          codigoMP, purchaseType, observaciones, docNombre, prestamoId?}], sinConexion?, en?, folioProvisional? }
   *  ctx (opcional) = { f, db, rol, usuario, cache, alFolio(folio) }
   *  → { repetido, folio, movimientos, fichas: [ids], unidades } */
  async function confirmar(rec, ctx) {
    ctx = ctx || {};
    const f = F(ctx), db = D(ctx), M = MOTIVOS[rec && rec.motivo], SM = window.SAR_Mov;
    if (!f || !db) throw error('Firestore no está listo.');
    if (!SM || !SM.registrar) throw error('Falta el registro de movimientos (movimientos.js).');
    const errores = validar(rec); if (errores.length) throw error(errores.join('\n'), 'sar/ingreso-incompleto', { errores });
    if (!txt(rec.opId)) throw error('Falta el identificador de la recepción (opId).');
    const rol = rolDe(ctx), user = (ctx && ctx.usuario) || sesion(); if (!user) throw error('No hay sesión.');
    const PO = window.SAR_PrestamosOtorgados;
    if (rec.motivo === 'devolucion' && !(PO && PO.leerParaRetorno && PO.aplicarRetorno)) throw error('Disponible al publicar préstamos otorgados.', 'sar/sin-prestamos-otorgados');
    const destino = limpio(rec.destino.nombre), destinoId = limpio(rec.destino.id), origen = limpio(rec.origen);
    const tipoCompraCab = limpio(rec.tipoCompra || rec.purchaseType || '');
    const obsCab = limpio(rec.observaciones || rec.observations || '');
    const idsL = idsLinea(rec.lineas);
    const lineas = rec.lineas.map((l, k) => ({ ...l, k, idL: idsL[k], q: cantidadDe(l), ...loteVence(l), nombre: limpio(l.nombre).toUpperCase(), planEtq: planEtiquetasLinea(l) }));

    // --- antes de la transacción: fichas, códigos SAR y de lote, folio ING y reserva de folios de bultos (si aplica) ---
    const ref = (c, id) => f.doc(f.collection(db, c), id);
    const marcaDe = (l) => ref('Historial_Movimientos', `ing-${rec.opId}-${l.idL}`);
    // Pre-chequeo de idempotencia antes de reservar correlativos nuevos (evita gastar folios si es reintento de recepción ya aplicada)
    let yaPreAplicadas = new Set();
    if (rec.motivo !== 'devolucion') {
      try {
        const preSnaps = await Promise.all(lineas.map(l => f.getDoc(marcaDe(l))));
        preSnaps.forEach((s, idx) => { if (s && s.exists()) yaPreAplicadas.add(lineas[idx].k); });
        if (yaPreAplicadas.size === lineas.length) {
          let bultosPrev = { maestras: [], interiores: [], unidades: [], todos: [] };
          try {
            const recSnap = await f.getDoc(ref('Contadores', 'ing-rec-' + rec.opId));
            if (recSnap.exists()) {
              const rd = recSnap.data();
              const fols = [...(rd.bultosPrincipales || []), ...(rd.bultosInteriores || []), ...(rd.bultosUnidades || [])];
              const bSnaps = await Promise.all(fols.map(fo => f.getDoc(ref('Contadores', 'bulto-' + fo)).catch(() => null)));
              const bDocs = bSnaps.filter(x => x && x.exists()).map(x => x.data());
              bultosPrev = {
                maestras: bDocs.filter(b => b.nivel !== 'interior' && b.nivel !== 'unidad'),
                interiores: bDocs.filter(b => b.nivel === 'interior'),
                unidades: bDocs.filter(b => b.nivel === 'unidad'),
                todos: bDocs
              };
            }
          } catch (_) { /* opcional */ }
          return { repetido: true, folio: limpio(rec.folio), movimientos: 0, fichas: [], unidades: 0, yaEstaban: lineas.map(l => l.nombre), bultos: bultosPrev };
        }
      } catch (_) { /* si falla la lectura previa, la tx garantiza idempotencia */ }
    }

    /* No entra stock a una bodega archivada (bodega-recepcion.js). Devolución: la ficha del préstamo manda; si era de una recepción ya
       archivada, vuelve a la ficha equivalente de su bodega principal. */
    const BR = ctx.recepcion !== undefined ? ctx.recepcion : window.SAR_BodegaRecepcion, cBR = { f, db }, conBR = !!(BR && BR.exigirBodegaActiva);
    if (conBR && rec.motivo !== 'devolucion') await BR.exigirBodegaActiva({ nombre: destino, id: destinoId }, cBR);   /* antes de gastar folios */
    const fichas = await resolverFichas({ ...rec, lineas }, ctx);
    const redir = conBR ? await BR.redirigirFichasArchivadas([...fichas.values()].filter(x => x.fija).map(x => x.id), cBR) : new Map();
    fichas.forEach((fi, k) => { const r = fi.fija && redir.get(fi.id); if (r && (r.redirigida || r.error)) fichas.set(k, { ...fi, id: r.id, original: fi.id, ...(r.error ? { errorBodega: r.error } : {}) }); });
    const CS = window.SAR_CodigoSAR, codSAR = new Map(), codLote = new Map();
    if (CS && CS.asignar) for (const l of lineas) {
      try { if (!codSAR.has(l.nombre)) codSAR.set(l.nombre, await CS.asignar(l.nombre)); if (CS.asignarLote) codLote.set(l.k, await CS.asignarLote(l.nombre, l.lote, l.vence === 'N/A' ? '' : l.vence)); } catch (e) { /* sin código: se asigna después */ }
    }
    for (const l of lineas) {
      const fi = fichas.get(l.k);
      if (!codSAR.get(l.nombre) && fi && fi.codigoSAR) codSAR.set(l.nombre, fi.codigoSAR);
    }
    let folio = limpio(rec.folio);
    if (!folio && window.SAR_Gobernanza && window.SAR_Gobernanza.codigo) { try { folio = await window.SAR_Gobernanza.codigo('ING'); if (folio && ctx.alFolio) ctx.alFolio(folio); } catch (e) { folio = ''; } }
    const docTexto = [folio, rec.documento ? `${M.etiquetaDoc || 'Documento'} ${limpio(rec.documento)}` : '', rec.oc ? 'OC ' + limpio(rec.oc).toUpperCase() : ''].filter(Boolean).join(' · ') + (rec.folioProvisional ? ` (hecho sin conexión: ${rec.folioProvisional})` : '');

    // Reservar folios BUL-... / UNI-... en bloque para las líneas con empaque físico (mismo motor que Regularización)
    const B = window.SAR_Bultos;
    const puedeBultos = !!(B && B.reservarFolios && B.armarGrupoBultosCaja && B.armarUnidadesSueltas);
    const totalFoliosBultos = puedeBultos ? lineas.filter(l => !yaPreAplicadas.has(l.k)).reduce((s, l) => s + num(l.planEtq && l.planEtq.totalEtiquetas), 0) : 0;
    let cursorFolio = null;
    if (totalFoliosBultos > 0) {
      const tr = await B.reservarFolios(totalFoliosBultos);
      cursorFolio = { anio: tr.anio, sig: tr.ini };
    }
    const tomarFolio = (pref) => {
      if (!cursorFolio) return '';
      const n = cursorFolio.sig++;
      return `${pref}-${cursorFolio.anio}-${String(n).padStart(6, '0')}`;
    };

    const grupos = new Map();   /* id de ficha → { id, ref, nueva, lineas[] } */
    lineas.forEach(l => { const fi = fichas.get(l.k); const g = grupos.get(fi.id) || { id: fi.id, ref: ref('Insumos', fi.id), nueva: fi.nueva, fija: !!fi.fija, pareceControlado: fi.pareceControlado, motivo: fi.motivo || '', lineas: [], originales: new Set(), errorBodega: null }; g.lineas.push(l); if (fi.original) g.originales.add(fi.original); if (fi.errorBodega) g.errorBodega = fi.errorBodega; grupos.set(fi.id, g); });
    const conGtin = lineas.filter(l => l.gtin && /^\d{14}$/.test(String(l.gtin.gtin14 || '')));
    const idCat = (l) => l.codigoMP ? String(l.codigoMP).replace(/\D/g, '') : (slug(l.nombre) || 'manual');
    const usarLotesBultos = totalFoliosBultos > 180 && !!(B && B.escribirBultosEnLotes);
    let opsBultosPostTx = [];
    let res = { repetido: false, folio, movimientos: 0, fichas: [...grupos.keys()], unidades: lineas.reduce((t, l) => t + l.q, 0), bultos: { maestras: [], interiores: [], unidades: [], todos: [] } };

    await f.runTransaction(db, async (tx) => {
      res = { ...res, repetido: false, movimientos: 0, yaEstaban: [] };
      opsBultosPostTx = [];
      // ===== LECTURAS =====
      const ya = new Set();   /* k de las líneas que ya quedaron grabadas en un intento anterior */
      if (rec.motivo !== 'devolucion') { for (const l of lineas) if ((await tx.get(marcaDe(l))).exists()) ya.add(l.k); if (ya.size === lineas.length) { res.repetido = true; return; } }
      for (const n of documentosOC(rec)) {
        const so = await tx.get(ref('Seguimiento_OC', slug(n)));
        if (so.exists()) {
          const exc = rec.excepcionOC && rol === 'superadmin' && limpio(rec.excepcionOC.motivo).length >= 10;
          if (!exc) throw error(`El N° ${n} es una orden de compra cargada en el Visor (${so.data().numeroOC || n}): recíbela por la OC.`, 'sar/oc-cargada', { ocId: so.id, numeroOC: so.data().numeroOC || n });
        }
      }
      const snaps = new Map(); for (const g of grupos.values()) snaps.set(g.id, await tx.get(g.ref));
      const gtinSnaps = new Map(); for (const l of conGtin) if (!gtinSnaps.has(l.gtin.gtin14)) gtinSnaps.set(l.gtin.gtin14, await tx.get(ref('Contadores', 'gtin-' + l.gtin.gtin14)));
      const catSnaps = new Map(); for (const l of conGtin) if (!catSnaps.has(idCat(l))) catSnaps.set(idCat(l), await tx.get(ref('Catalogo_Productos', idCat(l))));
      const retornos = new Map(); if (rec.motivo === 'devolucion') for (const l of lineas) if (!retornos.has(l.prestamoId)) retornos.set(l.prestamoId, await PO.leerParaRetorno(tx, l.prestamoId, { f, db }));

      const guardias = new Map();   /* id de ficha → error de su bodega (archivada), leída en esta misma transacción */
      if (conBR) for (const g of grupos.values()) {
        const s = snaps.get(g.id), bod = g.fija ? (s.exists() ? { nombre: s.data().location || s.data().bodegaNombre } : null) : { nombre: destino, id: destinoId };
        try { await BR.exigirBodegaActiva(bod, { ...cBR, tx, soloRecepcion: g.fija }); } catch (e) { if (e.code !== 'sar/bodega-archivada') throw e; guardias.set(g.id, e); }
      }

      // ===== REVISIONES con lo leído (antes de escribir nada) =====
      for (const g of grupos.values()) {
        const s = snaps.get(g.id), d = s.exists() ? s.data() : null;
        if (d && esCuarentena(d) && !g.fija) throw error(`La ficha de ${g.lineas[0].nombre} en ${destino} está en cuarentena: avisa al administrador.`, 'sar/ficha-cuarentena');
        if (g.nueva && !g.fija && d && g.lineas.some(l => !ya.has(l.k)) && (g.motivo || norm(d.name) !== norm(g.lineas[0].nombre))) throw error(`${g.lineas[0].nombre}: el código interno de la ficha nueva ya es de otro producto. Vuelve a confirmar.`, 'sar/id-ocupado');
        if (g.fija && !d) throw error(`${g.lineas[0].nombre}: la ficha del préstamo ya no existe en Existencias.`, 'sar/sin-ficha');
        const controlado = d && d.controlado != null && d.controlado !== false && String(d.controlado).trim() !== '';
        if (controlado && !ROLES_CONTROLADOS.includes(rol)) throw error(`${d.name || g.lineas[0].nombre} es medicamento controlado: solo un administrador lo ingresa en esta pantalla.`, 'sar/controlado');
        if (!d && g.pareceControlado != null && !ROLES_CONTROLADOS.includes(rol) && g.lineas.some(l => !ya.has(l.k))) throw error(`${g.lineas[0].nombre} se parece a un medicamento controlado (${g.pareceControlado}): solo un administrador crea esa ficha en esta pantalla.`, 'sar/controlado', { parecido: g.pareceControlado });
      }
      for (const l of conGtin) {
        const s = gtinSnaps.get(l.gtin.gtin14); if (!s.exists()) continue;
        const x = s.data(), cs = codSAR.get(l.nombre) || '', mismo = (x.codigoSAR && cs) ? x.codigoSAR === cs : norm(x.nombre) === norm(l.nombre);
        if (!mismo) throw error(`El código ${l.gtin.gtin14} ya está asociado a «${x.nombre || x.codigoSAR}». No se cambia: revisa el producto o quita el código.`, 'sar/gtin-de-otro', { gtin14: l.gtin.gtin14 });
      }
      /* devolución: la marca de idempotencia es el retorno ya anotado en el préstamo (retornos[].op = <opId>-<idLinea>-0); esa línea no vuelve a sumar stock */
      const yaRet = ya;
      for (const l of lineas) if (rec.motivo === 'devolucion') {
        const e = retornos.get(l.prestamoId); if (!e || !e.existe) throw error('El préstamo que te devuelven ya no existe.', 'sar/sin-prestamo');
        const pid = e.datos && e.datos.insumoId; if (pid && ![...grupos.values()].some(g => g.id === pid || g.originales.has(pid))) throw error('La línea no corresponde a la ficha del préstamo.', 'sar/prestamo-ficha');
        if ((Array.isArray(e.datos.retornos) ? e.datos.retornos : []).some(x => x && x.op === `${rec.opId}-${l.idL}-0`)) yaRet.add(l.k);
      }
      if (rec.motivo === 'devolucion' && yaRet.size === lineas.length) { res.repetido = true; return; }
      for (const g of grupos.values()) if (g.lineas.some(l => !ya.has(l.k))) {
        const e = g.errorBodega || guardias.get(g.id); if (e) throw error(e.message, e.code);
        if (g.originales.size && snaps.get(g.id).exists() && (esCuarentena(snaps.get(g.id).data()) || snaps.get(g.id).data().fusionadoEn)) throw error(`${g.lineas[0].nombre}: su ficha cambió mientras se confirmaba. Vuelve a confirmar.`, 'sar/ficha-cambio');
      }
      res.yaEstaban = lineas.filter(l => ya.has(l.k)).map(l => l.nombre);
      res.unidades = lineas.filter(l => !ya.has(l.k)).reduce((t, l) => t + l.q, 0);

      // ===== ESCRITURAS =====
      const ahora = new Date().toISOString(), cuadra = window.SAR_CuadreIngreso;
      const bultosCreados = { maestras: [], interiores: [], unidades: [], todos: [] };
      const lineasResumenRec = [];
      for (const g0 of grupos.values()) {
        const g = { ...g0, lineas: g0.lineas.filter(l => !yaRet.has(l.k)) }; if (!g.lineas.length) continue;
        const s = snaps.get(g.id), antes = s.exists() ? s.data() : null, l0 = g.lineas[0];
        const ingresos = g.lineas.map(l => ({ q: l.q, lote: l.lote, vence: l.vence, fechaIngreso: ahora.slice(0, 10), porCaja: (l.modo === 'cajas' || normalizarEmpaque(l) === 'CERRADA') ? Math.floor(num(l.porCaja)) : 0, codigoLote: codLote.get(l.k) || '', proveedor: origen }));
        const m = mezclar(antes, ingresos);
        const cq = antes && cuadra && cuadra.aplicar ? cuadra.aplicar({ doc: f.doc, collection: f.collection, serverTimestamp: f.serverTimestamp }, db, tx, { ref: g.ref, antes, quantity: m.quantity, batches: m.batches, documento: folio || 'Ingreso sin OC', bodega: antes.location || destino, nombre: antes.name, usuario: user }) : null;
        const sarAnt = antes && antes.codigoSAR && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(limpio(antes.codigoSAR).toUpperCase()) ? limpio(antes.codigoSAR).toUpperCase() : '';
        const pc = (ingresos.find(x => x.porCaja > 0) || {}).porCaja || 0, cs = sarAnt || codSAR.get(l0.nombre) || '';
        const prox = (cq ? cq.batches : m.batches)[0];
        const comun = { quantity: cq ? cq.quantity : m.quantity, batches: cq ? cq.batches : m.batches, ...(cq ? { sobregiro: cq.sobregiro, sobregiroDetalle: cq.sobregiroDetalle } : {}),
          batch: prox ? prox.batch : 'S/L', expirationDate: prox ? prox.expirationDate : 'N/A', ...(pc && !(antes && num(antes.unidadesPorCaja) > 0) ? { unidadesPorCaja: pc } : {}), updatedAt: f.serverTimestamp() };
        if (antes) {
          tx.update(g.ref, { ...comun, provider: origen || antes.provider || 'S/I', ...(!sarAnt && cs ? { codigoSAR: cs } : {}), ...(!antes.codigoMP && l0.codigoMP ? { codigoMP: String(l0.codigoMP).replace(/\D/g, '') } : {}),
            ...((!antes.category || antes.category === 'General') && txt(l0.categoria) && l0.categoria !== 'General' ? { category: limpio(l0.categoria) } : {}), tipoInsumo: antes.tipoInsumo || (['medico', 'aseo', 'oficina'].includes(l0.tipoInsumo) ? l0.tipoInsumo : 'medico') });
        } else {
          tx.set(g.ref, { ...comun, name: l0.nombre, name_lowercase: l0.nombre.toLowerCase(), provider: origen || 'S/I', purchaseType: limpio(l0.purchaseType) || tipoCompraCab || M.nombre, tipoInsumo: ['medico', 'aseo', 'oficina'].includes(l0.tipoInsumo) ? l0.tipoInsumo : 'medico',
            category: limpio(l0.categoria) || 'General', location: destino, bodegaNombre: destino, ...(destinoId ? { bodegaId: destinoId } : {}), ...(cs ? { codigoSAR: cs } : {}), ...(l0.codigoMP ? { codigoMP: String(l0.codigoMP).replace(/\D/g, '') } : {}),
            origenOC: true, criticalLimit: 50, creadoPor: user, creadoEnISO: ahora, ...(g.motivo ? { creadoConMotivo: g.motivo } : {}), createdAt: f.serverTimestamp() });
        }
        /* un movimiento por línea, con el saldo corrido de la ficha (lo adeudado que se cuadró baja el saldo después) */
        let saldo = num(antes && antes.quantity), cuadPend = cq ? num(cq.cuadrado) : 0;
        const bodegaReal = limpio(antes && (antes.location || antes.bodegaNombre)) || destino;
        const nombreReal = (antes && antes.name) || l0.nombre;
        for (const l of g.lineas) {
          const tome = Math.min(cuadPend, saldo + l.q), despues = saldo + l.q - tome; cuadPend -= tome;
          const control = l.control && l.control.conforme === false ? { conforme: false, reparo: limpio(l.control.reparo).slice(0, 500), embalaje: l.control.embalaje !== false, producto: l.control.producto !== false, ...(l.control.frio === false ? { frio: false } : {}) } : { conforme: true };

          // Generar etiquetas BUL / INT / UNI atómicamente si la línea trae empaque físico configurado
          const foliosLineaPrincipales = [];
          const pe = l.planEtq;
          if (puedeBultos && cursorFolio && pe && pe.totalEtiquetas > 0) {
            const metaComun = {
              nombre: nombreReal,
              insumoId: g.id,
              codigoSAR: cs,
              codigoMP: String(l.codigoMP || (antes && antes.codigoMP) || '').replace(/\D/g, ''),
              bodega: bodegaReal,
              lote: l.lote,
              vence: l.vence === 'N/A' ? '' : l.vence,
              proveedor: origen || '',
              oc: limpio(rec.oc || rec.documento || ''),
              rec: folio || rec.opId,
              fechaRecepcion: ahora.slice(0, 10),
              origen: 'ingreso_sin_oc',
              ahora,
              usuario: user
            };
            if (pe.modoEmpaque === 'CERRADA' || pe.modoEmpaque === 'ABIERTA') {
              const nCajas = pe.cajasPrincipales;
              const uPorCaja = pe.modoEmpaque === 'CERRADA' ? pe.porCaja : pe.totalUnidades;
              const estadoCaja = pe.modoEmpaque === 'ABIERTA' ? 'ABIERTA' : 'CERRADA';
              for (let cIdx = 0; cIdx < nCajas; cIdx++) {
                const folioPadre = tomarFolio('BUL');
                const foliosHijos = Array.from({ length: pe.interioresPorCaja }, () => tomarFolio('BUL'));
                const foliosUnidades = pe.etiquetarUnidades ? Array.from({ length: uPorCaja }, () => tomarFolio('UNI')) : [];
                const grp = B.armarGrupoBultosCaja({
                  ...metaComun,
                  folioPadre,
                  foliosHijos,
                  foliosUnidades,
                  estadoCaja,
                  n: cIdx + 1,
                  de: nCajas,
                  cantidadContada: uPorCaja,
                  porCajaRef: uPorCaja,
                  uInterior: pe.uInterior > 0 ? pe.uInterior : 1,
                  generarInteriores: pe.uInterior > 0,
                  etiquetarUnidades: !!pe.etiquetarUnidades
                });
                grp.todos.forEach((bDoc) => {
                  bDoc.ingresoOpId = rec.opId;
                  if (usarLotesBultos) opsBultosPostTx.push({ folio: bDoc.folio, data: bDoc });
                  else tx.set(ref('Contadores', 'bulto-' + bDoc.folio), bDoc);
                });
                bultosCreados.maestras.push(grp.padre);
                bultosCreados.interiores.push(...grp.interiores);
                if (grp.unidades && grp.unidades.length) bultosCreados.unidades.push(...grp.unidades);
                bultosCreados.todos.push(...grp.todos);
                foliosLineaPrincipales.push(folioPadre);
              }
            } else if (pe.modoEmpaque === 'SUELTAS' && pe.etiquetasUnidad > 0) {
              const folsU = Array.from({ length: pe.etiquetasUnidad }, () => tomarFolio('UNI'));
              const uDocs = B.armarUnidadesSueltas({ ...metaComun, folios: folsU });
              uDocs.forEach((uDoc) => {
                uDoc.ingresoOpId = rec.opId;
                if (usarLotesBultos) opsBultosPostTx.push({ folio: uDoc.folio, data: uDoc });
                else tx.set(ref('Contadores', 'bulto-' + uDoc.folio), uDoc);
              });
              bultosCreados.unidades.push(...uDocs);
              bultosCreados.todos.push(...uDocs);
              foliosLineaPrincipales.push(...folsU.slice(0, 50));
            }
          }

          lineasResumenRec.push({
            nombre: nombreReal, insumoId: g.id, lote: l.lote, vence: l.vence, q: l.q,
            empaque: normalizarEmpaque(l) || l.modo || 'unidades',
            bultos: foliosLineaPrincipales.slice(0, 20)
          });

          const obsLinea = [limpio(l.observaciones), obsCab].filter(Boolean).join(' · ').slice(0, 1000);
          if (rec.motivo === 'devolucion') {
            const r = PO.aplicarRetorno(tx, retornos.get(l.prestamoId), { cantidad: l.q, lote: l.lote, venc: l.vence === 'N/A' ? '' : l.vence, bodegaDestino: bodegaReal, insumoId: g.id, insumoName: nombreReal, user, opId: `${rec.opId}-${l.idL}`, k: 0, movId: `ing-${rec.opId}-${l.idL}-${l.prestamoId}`, documento: docTexto || '' }, { f, db });
            if (r && r.yaAplicado) throw error('La devolución cambió mientras se confirmaba: vuelve a intentarlo.', 'sar/retorno-cambio');   /* nunca stock sin su movimiento */
            res.movimientos++;
          } else {
            SM.registrar(tx, {
              ref: marcaDe(l), type: M.tipo, efecto: 'STOCK', insumoId: g.id, idInsumoDestino: g.id, insumoName: nombreReal,
              quantity: l.q, delta: l.q, bodegaOrigen: rec.motivo === 'prestamo' ? SM.centro(origen) : 'PROVEEDOR', bodegaDestino: bodegaReal, saldoAntes: saldo, saldoDespues: despues,
              ...(folio ? { codigoIngreso: folio } : {}), ...(codLote.get(l.k) ? { codigoLote: codLote.get(l.k) } : {}), ...(cs ? { codigoSAR: cs } : {}),
              batch: l.lote, lotes: [{ lote: l.lote, vence: l.vence === 'N/A' ? '' : l.vence, q: l.q }], expirationDate: l.vence === 'N/A' ? '' : l.vence, destination: destino,
              provider: origen || 'S/I', purchaseType: limpio(l.purchaseType) || tipoCompraCab || M.nombre, motivoIngreso: rec.motivo, origenTipo: M.origenTipo, ...(rec.motivo === 'prestamo' ? { origenCentro: origen } : {}),
              tipoInsumo: ['medico', 'aseo', 'oficina'].includes(l.tipoInsumo) ? l.tipoInsumo : 'medico', observations: obsLinea,
              document: docTexto || 'Ingreso sin OC', documento: docTexto || 'Ingreso sin OC', ...(rec.oc ? { oc: limpio(rec.oc).toUpperCase() } : {}), ...(rec.motivo === 'cenabast' && rec.documento ? { guia: limpio(rec.documento) } : {}),
              ...(rec.motivo === 'donacion' ? { actaDonacion: limpio(rec.documento) } : {}), controlRecepcion: control, ...(limpio(l.vencMotivo) ? { motivo: 'Vence pronto: ' + limpio(l.vencMotivo) } : {}),
              ...(foliosLineaPrincipales.length ? { bultos: foliosLineaPrincipales.slice(0, 50) } : {}),
              ...(l.gtin && l.gtin.gtin14 ? { gtin: String(l.gtin.gtin14) } : {}), ...(rec.excepcionOC ? { excepcionOC: limpio(rec.excepcionOC.motivo).slice(0, 300) } : {}),
              ingresoOpId: rec.opId,
              user, ...(rec.sinConexion ? { sinConexion: true, hechoEn: rec.en || '' } : {})
            }, { f, db });
            res.movimientos++;
          }
          if (rec.motivo === 'prestamo') {
            tx.set(ref('Contadores', `prestamo-ing-${rec.opId}-${l.idL}`), { tipo: 'prestamo-recibido', estado: 'PENDIENTE', centro: origen || 'S/I', insumoId: g.id, insumoName: nombreReal, batch: l.lote,
              cantidad: l.q, devuelto: 0, documento: limpio(rec.documento), ingreso: folio || '', creadoPor: user, fecha: f.serverTimestamp(), updatedAt: f.serverTimestamp() });
          }
          saldo = despues;
        }
      }
      if (bultosCreados.todos.length) {
        tx.set(ref('Contadores', 'ing-rec-' + rec.opId), {
          tipo: 'ingreso-sin-oc', opId: rec.opId, folio: folio || '', motivo: rec.motivo, bodega: destino,
          origen: origen || '', documento: limpio(rec.documento), oc: limpio(rec.oc), tipoCompra: tipoCompraCab,
          observaciones: obsCab, creadoEnISO: ahora, creadoPor: user, unidades: res.unidades,
          bultosPrincipales: bultosCreados.maestras.map(b => b.folio),
          bultosInteriores: bultosCreados.interiores.map(b => b.folio),
          bultosUnidades: bultosCreados.unidades.map(b => b.folio),
          lineas: lineasResumenRec
        });
      }
      res.bultos = bultosCreados;
      /* código del fabricante: índice (solo si no existía) y catálogo del producto */
      for (const l of conGtin.filter(x => !ya.has(x.k))) {
        const s = gtinSnaps.get(l.gtin.gtin14), cs = codSAR.get(l.nombre) || '', fichaId = fichas.get(l.k).id;
        const alta = { gtin14: String(l.gtin.gtin14), nivel: l.gtin.nivel === 'caja' ? 'caja' : 'unidad', porEnvase: Math.max(1, Math.floor(num(l.gtin.porEnvase)) || 1), alta: ahora, por: user };
        if (!s.exists()) tx.set(ref('Contadores', 'gtin-' + l.gtin.gtin14), { tipo: 'gtin', ...alta, codigoSAR: cs, insumoId: fichaId, nombre: l.nombre, nombreNorm: norm(l.nombre) });
        const c = catSnaps.get(idCat(l)), cd = c.exists() ? c.data() : {}, lista = Array.isArray(cd.gtins) ? cd.gtins : [];
        if (!lista.some(x => x && x.gtin14 === alta.gtin14)) {
          const nueva = lista.concat([alta]); cd.gtins = nueva; catSnaps.set(idCat(l), { exists: () => true, data: () => cd });   /* dos líneas con el mismo producto: se acumulan */
          tx.set(c.ref || ref('Catalogo_Productos', idCat(l)), { descripcion: l.nombre, descripcion_lower: l.nombre.toLowerCase(), insumoName: l.nombre, ...(cs ? { codigoSAR: cs } : {}), gtins: nueva, gtinsPlano: nueva.map(x => x.gtin14), actualizado: f.serverTimestamp() }, { merge: true });
        }
      }
      if (rec.motivo === 'donacion' && rec.acta) {
        tx.set(ref('Contadores', 'acta-donacion-' + rec.opId), { tipo: 'acta-donacion', numero: limpio(rec.documento), donante: origen, nombre: limpio(rec.acta.nombre).slice(0, 200), mime: limpio(rec.acta.mime).slice(0, 100), tamano: num(rec.acta.tamano), partes: num(rec.acta.partes), ingreso: folio || '', opId: rec.opId, por: user, fecha: f.serverTimestamp() });
      }
    });
    if (!res.repetido) {
      if (usarLotesBultos && opsBultosPostTx.length && B && B.escribirBultosEnLotes) {
        await B.escribirBultosEnLotes(f, db, opsBultosPostTx, 400);
      }
      if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) window.SAR_Bultos.invalidarCacheBultos();
      /* todo producto ingresado queda en el catálogo (sin código del fabricante no hace falta leerlo; se mezcla) */
      for (const l of lineas.filter(x => !conGtin.includes(x))) { try { await f.setDoc(ref('Catalogo_Productos', idCat(l)), { descripcion: l.nombre, descripcion_lower: l.nombre.toLowerCase(), insumoName: l.nombre, codigoMP: l.codigoMP ? String(l.codigoMP).replace(/\D/g, '') : '', ...(l.codigoMP ? {} : { sinOrden: true, origen: 'INGRESO' }), ...(codSAR.get(l.nombre) ? { codigoSAR: codSAR.get(l.nombre) } : {}), actualizado: f.serverTimestamp() }, { merge: true }); } catch (e) { /* catálogo opcional */ } }
    }
    return res;
  }

  /** Archivo del acta de donación: se guarda en partes (Contadores/acta-donacion-<opId>-pNNN) ANTES de la transacción; ids fijos por opId
   *  (un reintento sobrescribe las mismas partes). bytes = Uint8Array. → { nombre, mime, tamano, partes } */
  const MAX_ACTA = 5 * 1024 * 1024, TROZO = 700000;
  async function subirActa(opId, archivo, bytes, ctx) {
    const f = F(ctx), db = D(ctx), u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (!u.length) throw error('El archivo del acta está vacío.'); if (u.length > MAX_ACTA) throw error('El acta pesa más de 5 MB: escanéala con menos resolución.');
    let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    const b64 = (typeof btoa === 'function' ? btoa(bin) : Buffer.from(u).toString('base64')), partes = [];
    for (let i = 0; i < b64.length; i += TROZO) partes.push(b64.slice(i, i + TROZO));
    for (let i = 0; i < partes.length; i++) await f.setDoc(f.doc(f.collection(db, 'Contadores'), `acta-donacion-${opId}-p${String(i).padStart(3, '0')}`), { tipo: 'acta-donacion-parte', opId, n: i, b64: partes[i] });
    return { nombre: limpio(archivo && archivo.name).slice(0, 200) || 'acta', mime: limpio(archivo && archivo.type) || 'application/octet-stream', tamano: u.length, partes: partes.length };
  }

  /* Cola sin internet: la recepción completa con su mismo opId (un reintento o dos pestañas no duplican). La cola antigua 'ingreso' sigue en script.js. */
  function registrarCola() {
    const C = window.SAR_Cola; if (!C || !C.registrar) return false;
    C.registrar('ingreso-lote', async (d, op) => {
      const r = await confirmar({ ...d, opId: d.opId || (op && op.id), sinConexion: true }, { interactivo: false, alFolio: (fo) => { if (C.actualizar && op) C.actualizar(op.id, { folio: fo }); } });
      if (Array.isArray(window.insumosDataCache)) (r.fichas || []).forEach(id => { if (!window.insumosDataCache.some(x => x.id === id)) { const l = d.lineas.find(Boolean); if (l) window.insumosDataCache.push({ id, name: String(l.nombre || '').toUpperCase(), location: d.destino && d.destino.nombre }); } });
    });
    return true;
  }
  if (typeof window.document !== 'undefined' || typeof document !== 'undefined') { if (!registrarCola()) { let n = 0; const t = setInterval(() => { if (registrarCola() || ++n > 40) clearInterval(t); }, 500); if (t && t.unref) t.unref(); } }

  const nuevoOpId = () => 'is' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const api = { MOTIVOS, MAX_LINEAS, MAX_ETQ_SUELTAS, ROLES_CONTROLADOS, norm, normBod, slug, vencimiento, normalizarEmpaque, cantidadDe, planEtiquetasLinea, validarLinea, validar, loteVence, mezclar, documentosOC, idFichaNueva, idsLinea, gtinRepetidos, controladoParecido, resolverFichas, prepararFichas, confirmar, subirActa, registrarCola, nuevoOpId };
  window.SAR_IngresosSinOC = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
