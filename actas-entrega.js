/* ==========================================================================
   ACTAS DE ENTREGA (v20.37)
   --------------------------------------------------------------------------
   Se elige la bodega de origen, se agregan productos desde su stock, se indica el
   centro de destino (y opcionalmente productos pendientes y documentos asociados:
   SDC, OC, factura...) y se genera el acta en PDF y Word con el formato oficial.

   - Borrador: vive en este navegador, no toca el stock.
   - Emitir: toma un correlativo único (AE-AAAA-NNNN), descuenta el stock de la bodega
     de origen (FEFO por lote) y deja cada movimiento en el historial con el N° de acta,
     todo en UNA transacción (o se hace todo o no se hace nada).
   - Anular (solo administrador): devuelve el stock y deja el acta marcada ANULADA;
     el número no se reutiliza.
   No se guardan datos de pacientes.
   ========================================================================== */
(function (window, document) {
    'use strict';

    const fs = () => window.firebaseFirestore;
    const db = () => window.firebaseDb;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const rol = () => String(document.body.dataset.userRole || '').toLowerCase();
    const esAdmin = () => ['admin', 'administrador', 'global', 'superadmin'].includes(rol());
    const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
    const num = (v) => Number(v) || 0;
    const MAX_ITEMS = 60;
    const BORRADOR_KEY = 'sar_acta_borrador_v1';
    const FIRMA_KEY = 'sar_acta_firma_v1';
    const CENTROS = ['CESFAM San Manuel', 'CESFAM Elgueta', 'UAPO', 'Antumalen', 'Posta Pahuilmo', 'Pomaire', 'CECOSF Obispo Lizama', 'Anexo Dental', 'Anides'];
    const TIPOS_DOC = ['SDC', 'OC', 'Factura', 'Guía de despacho', 'Memo', 'Otro'];
    const PDFLIB_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';

    // ---------------------------------------------------------------
    // Lógica pura (testeable)
    // ---------------------------------------------------------------
    function lotesDeDoc(d) {
        if (Array.isArray(d.batches) && d.batches.length) return d.batches.map(b => ({ ...b, batch: b.batch || 'S/L', quantity: num(b.quantity), expirationDate: b.expirationDate || '', ...(num(b.porCaja) > 0 ? { porCaja: Math.floor(num(b.porCaja)) } : {}), ...(b.provider ? { provider: b.provider } : {}) }));
        const q = num(d.quantity);
        return q > 0 ? [{ batch: d.batch || 'S/L', quantity: q, expirationDate: d.expirationDate || '', ...(num(d.unidadesPorCaja) > 0 ? { porCaja: Math.floor(num(d.unidadesPorCaja)) } : {}) }] : [];
    }
    const normLoteKey = (b) => String(b == null ? 'S/L' : b).trim().toUpperCase() || 'S/L';
    /** v21.281: prioriza el lote elegido por el usuario antes del orden FEFO (retrocompatible si no se indica). */
    function ordenarLotesConPreferido(lotes, lotePreferido) {
        const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
        const base = (lotes || []).slice().sort(cmp);
        if (!lotePreferido || !lotePreferido.batch) return base;
        const bPref = normLoteKey(lotePreferido.batch), vPref = String(lotePreferido.expirationDate || '').trim();
        const esPref = (l) => normLoteKey(l.batch) === bPref && (!vPref || String(l.expirationDate || '').trim() === vPref);
        return [...base.filter(esPref), ...base.filter(l => !esPref(l))];
    }
    /** v21.281: calcula cajas y unidades sueltas para mostrar en el acta y en el documento PDF/Word. */
    function calcularCajas(cantidad, porCaja) {
        const q = Math.max(0, Math.floor(num(cantidad))), uc = Math.max(0, Math.floor(num(porCaja)));
        if (!(q > 0 && uc > 0)) return { cajasExactas: '', cajasEnteras: 0, sueltas: q, porCaja: uc, texto: '' };
        const cj = Math.floor(q / uc), rest = q % uc;
        const texto = cj > 0
            ? (rest === 0 ? `${cj} ${cj === 1 ? 'caja' : 'cajas'} de ${uc} u.` : `${cj} ${cj === 1 ? 'caja' : 'cajas'} de ${uc} u. + ${rest} u.`)
            : `${q} u. (caja de ${uc} u.)`;
        return { cajasExactas: rest === 0 ? cj : '', cajasEnteras: cj, sueltas: rest, porCaja: uc, texto };
    }
    /** Descuenta `cantidad` por FEFO. Devuelve {usados, batches, quantity} o lanza si no alcanza. */
    function descontarFEFO(d, cantidad) {
        const q = num(d.quantity), c = num(cantidad);
        if (!(c > 0) || c !== Math.floor(c)) throw new Error('La cantidad debe ser un entero mayor que 0.');
        if (c > q) throw new Error(`Stock insuficiente de ${d.name}: hay ${q} y se piden ${c}.`);
        const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
        const lotes = lotesDeDoc(d).sort(cmp);
        const usados = []; let falta = c;
        for (const l of lotes) {
            if (falta <= 0) break;
            const u = Math.min(l.quantity, falta);
            if (u > 0) { usados.push({ batch: l.batch, used: u, expirationDate: l.expirationDate, ...(Number(l.porCaja) > 0 ? { porCaja: Number(l.porCaja) } : {}), ...(l.provider ? { provider: l.provider } : {}), ...(l.fechaIngreso ? { fechaIngreso: l.fechaIngreso } : {}), ...(l.oc ? { oc: l.oc } : {}), ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}) }); l.quantity -= u; falta -= u; }
        }
        // stock sin lote registrado
        if (falta > 0) usados.push({ batch: 'S/L', used: falta, expirationDate: '' });
        return { usados, batches: lotes.filter(l => l.quantity > 0), quantity: q - c };
    }
    /** v21.289: lotes de las cajas pistoleadas primero (el stock baja del mismo lote que la etiqueta que salió); el resto por FEFO. */
    function ordenarConPref(lotes, pref, cmp) {
        const fnCmp = cmp || (typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0);
        if (!pref) return (lotes || []).slice().sort(fnCmp);
        if (!Array.isArray(pref) && pref.batch) return ordenarLotesConPreferido(lotes, pref);
        const listaCajas = Array.isArray(pref) ? pref : (pref.cajas || []);
        const elegido = (!Array.isArray(pref) && pref.elegido && pref.elegido.batch) ? pref.elegido : null;
        const p = new Set(listaCajas.map(x => normLoteKey(x)).filter(Boolean));
        const bEl = elegido ? normLoteKey(elegido.batch) : '', vEl = elegido ? String(elegido.expirationDate || '').trim() : '';
        const peso = (l) => p.has(normLoteKey(l.batch)) ? 2 : (bEl && normLoteKey(l.batch) === bEl && (!vEl || String(l.expirationDate || '').trim() === vEl) ? 1 : 0);
        return (lotes || []).slice().sort((a, b) => (peso(b) - peso(a)) || fnCmp(a, b));
    }
    const lotesCajas = (i) => (i && Array.isArray(i.cajas) ? i.cajas.map(c => c.lote).filter(Boolean) : []).concat(i && Array.isArray(i.lotesLeidos) ? i.lotesLeidos : []);   /* lotesLeidos: unidades leídas sin etiqueta propia (v21.291) */
    const prefDeItem = (i) => ({ cajas: lotesCajas(i), elegido: (i && i.loteElegido && i.loteElegido.batch) ? i.loteElegido : null });
    /** Descuenta `n` unidades por FEFO sobre `lotes` (se modifica) y las anota en `usados`. */
    function quitarFEFO(lotes, n, usados) {
        let falta = n;
        for (const l of lotes) {
            if (falta <= 0) break;
            const u = Math.min(l.quantity, falta);
            if (u > 0) { usados.push({ batch: l.batch, used: u, expirationDate: l.expirationDate, ...(Number(l.porCaja) > 0 ? { porCaja: Number(l.porCaja) } : {}), ...(l.provider ? { provider: l.provider } : {}), ...(l.fechaIngreso ? { fechaIngreso: l.fechaIngreso } : {}), ...(l.oc ? { oc: l.oc } : {}), ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}) }); l.quantity -= u; falta -= u; }
        }
        if (falta > 0) usados.push({ batch: 'S/L', used: falta, expirationDate: '' });
    }
    /** Detalle del sobregiro por acta [{acta, qty}] (el más antiguo primero); cuadra con `sobregiro`. */
    function detalleDe(d) {
        const det = (Array.isArray(d.sobregiroDetalle) ? d.sobregiroDetalle : []).map(x => ({ acta: x.acta, qty: num(x.qty) })).filter(x => x.qty > 0);
        const dif = num(d.sobregiro) - det.reduce((t, x) => t + x.qty, 0);
        if (dif > 0) det.unshift({ acta: '(sin acta)', qty: dif });
        return det;
    }
    /** Consume `n` unidades del detalle (FIFO). Devuelve {det, cubiertas:[{acta,qty}]}. */
    function consumirDetalle(det, n) {
        let falta = n; const cubiertas = [], rest = [];
        for (const x of det) {
            if (falta > 0) { const u = Math.min(x.qty, falta); if (u > 0) cubiertas.push({ acta: x.acta, qty: u }); falta -= u; if (x.qty - u > 0) rest.push({ acta: x.acta, qty: x.qty - u }); }
            else rest.push({ ...x });
        }
        return { det: rest, cubiertas };
    }
    /**
     * Entrega con sobregiro. 1) Cuadra: si ya entró stock al sistema y hay unidades entregadas antes sin respaldo
     * (sobregiro), se descuentan primero. 2) Entrega lo que alcance. 3) Lo que falte queda como sobregiro nuevo
     * asociado al acta. Saldo contable = quantity − sobregiro (puede ser negativo). quantity nunca baja de 0.
     */
    function planificar(d, cantidad, acta, pref) {
        const c = num(cantidad);
        if (!(c > 0) || c !== Math.floor(c)) throw new Error('La cantidad debe ser un entero mayor que 0.');
        let q = num(d.quantity), sg = num(d.sobregiro);
        let det = detalleDe(d), cubiertas = [];
        const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
        const lotes = ordenarConPref(lotesDeDoc(d), pref, cmp);
        const cuadrado = Math.min(sg, q), cuadreUsados = [];
        if (cuadrado > 0) { quitarFEFO(lotes, cuadrado, cuadreUsados); q -= cuadrado; sg -= cuadrado; const r = consumirDetalle(det, cuadrado); det = r.det; cubiertas = r.cubiertas; }
        const take = Math.min(c, q), usados = [];
        if (take > 0) { quitarFEFO(lotes, take, usados); q -= take; }
        const faltante = c - take; sg += faltante;
        if (faltante > 0) det.push({ acta: acta || '(sin acta)', qty: faltante });
        return { usados, cuadreUsados, batches: lotes.filter(l => l.quantity > 0), quantity: q, sobregiro: sg, sobregiroDetalle: det, cubiertas, faltante, cuadrado };
    }
    /** Cuadre explícito (sin entrega): descuenta del stock lo ya entregado sin respaldo. */
    function cuadrar(d, max) {   /* v21.230: max = tope (p. ej. solo lo que ingresa ahora) */
        const q = num(d.quantity), sg = num(d.sobregiro), n = Math.min(q, sg, max == null ? Infinity : Math.max(0, num(max)));
        if (!(n > 0)) return { cuadrado: 0, batches: lotesDeDoc(d), quantity: q, sobregiro: sg, sobregiroDetalle: detalleDe(d), cubiertas: [], usados: [] };
        const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
        const lotes = lotesDeDoc(d).sort(cmp), usados = [];
        quitarFEFO(lotes, n, usados);
        const r = consumirDetalle(detalleDe(d), n);
        return { cuadrado: n, batches: lotes.filter(l => l.quantity > 0), quantity: q - n, sobregiro: sg - n, sobregiroDetalle: r.det, cubiertas: r.cubiertas, usados };
    }
    /** v21.235 / v21.281: reserva de stock al emitir un acta. Saca del disponible (quantity − sobregiro − `menos`) priorizando `lotePreferido` o FEFO.
     *  Devuelve {r, usados, batches, quantity}: lo reservado ya no está en quantity (nadie más lo puede usar) y queda en `reservado` del producto. */
    function reservarEn(d, cantidad, menos, pref) {
        const disp = Math.max(0, num(d.quantity) - num(d.sobregiro) - num(menos)), r = Math.min(Math.max(0, Math.floor(num(cantidad))), disp);
        const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
        const lotes = ordenarConPref(lotesDeDoc(d), pref, cmp), usados = [];
        if (r > 0) quitarFEFO(lotes, r, usados);
        return { r, usados, batches: lotes.filter(l => l.quantity > 0), quantity: num(d.quantity) - r };
    }
    /** Mapa de reservas sin el acta `numero`. */
    const sinReserva = (reservas, numero) => { const o = { ...(reservas || {}) }; delete o[numero]; return o; };
    function validarReservaActa(d, qty, opc) {
        if (window.SAR_Reservas && typeof window.SAR_Reservas.validarConsumoContraReserva === 'function') {
            return window.SAR_Reservas.validarConsumoContraReserva(d, qty, opc);
        }
        const o = opc || {}, ex = String(o.excluirFolio || '').trim(), resM = (d && d.reservas) || {};
        const propio = ex ? Math.max(0, num(resM[ex])) : 0, rv = Math.max(0, num(d && d.reservado) - propio);
        if (rv <= 0) return { ok: true };
        const disp = Math.max(0, num(d && d.quantity) - Math.max(0, num(d && d.sobregiro)));
        const fols = Object.keys(resM).filter(k => k !== ex && num(resM[k]) > 0).join(', ') || 'acta(s) por confirmar';
        const op = o.operacion ? ` en ${o.operacion}` : '', nm = o.nombre ? `${o.nombre}: ` : '';
        if (disp <= 0) { const err = new Error(`${nm}Operación bloqueada${op}: 0 u. disponibles y ${rv} u. reservadas (${fols}). Confirma o anula el flujo dueño de la reserva antes de operar.`); err.code = 'sar/stock-reservado'; throw err; }
        if (num(qty) > disp) { const err = new Error(`${nm}Tope por reserva${op}: solo hay ${disp} u. disponibles (${rv} u. reservadas en ${fols}). No puedes consumir ni mover ${num(qty)} u.`); err.code = 'sar/stock-reservado'; throw err; }
        return { ok: true };
    }
    const notificarReservas = (numero, accion) => {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
            window.dispatchEvent(new window.CustomEvent('sar:reservas-actualizadas', { detail: { numero, accion } }));
        }
    };
    /** Anulación: devuelve lo descontado y retira del sobregiro lo que nunca salió del sistema. */
    function restaurarConSobregiro(d, usados, sinRespaldo, acta) {
        const res = restaurarLotes(d, usados);
        const sr = num(sinRespaldo), sg = num(d.sobregiro);
        const det = detalleDe(d).map(x => ({ ...x }));
        const e = det.find(x => x.acta === acta) || det.find(x => x.acta === '(sin acta)');
        const quita = Math.min(e ? e.qty : 0, sr, sg), resto = sr - quita;
        if (e) e.qty -= quita;
        let batches = res.batches, quantity = res.quantity;
        if (resto > 0) { batches = batches.concat([{ batch: 'S/L', quantity: resto, expirationDate: '' }]); quantity += resto; }
        return { batches, quantity, sobregiro: sg - quita, sobregiroDetalle: det.filter(x => x.qty > 0) };
    }
    /** Devuelve a un doc los lotes usados (anulación). */
    function restaurarLotes(d, usados) {
        const arr = lotesDeDoc(d).map(b => ({ ...b }));
        let total = 0;
        for (const u of usados || []) {
            total += num(u.used);
            const ex = arr.find(b => b.batch === u.batch && (b.expirationDate || '') === (u.expirationDate || ''));
            if (ex) {
                ex.quantity += num(u.used);
                if (!ex.provider && u.provider) ex.provider = u.provider;
                if (!ex.fechaIngreso && u.fechaIngreso) ex.fechaIngreso = u.fechaIngreso;
                if (!ex.oc && u.oc) ex.oc = u.oc;
                if (!ex.codigoLote && u.codigoLote) ex.codigoLote = u.codigoLote;
            } else {
                arr.push({ batch: u.batch, quantity: num(u.used), expirationDate: u.expirationDate || '', ...(num(u.porCaja) > 0 ? { porCaja: num(u.porCaja) } : {}), ...(u.provider ? { provider: u.provider } : {}), ...(u.fechaIngreso ? { fechaIngreso: u.fechaIngreso } : {}), ...(u.oc ? { oc: u.oc } : {}), ...(u.codigoLote ? { codigoLote: u.codigoLote } : {}) });
            }
        }
        return { batches: arr, quantity: num(d.quantity) + total };
    }
    /* 4.338: acta de PRÉSTAMO a otro centro (motivo 'PRESTAMO'; las de oxígeno también llevan ese motivo pero tienen su propio flujo) */
    const esPrestamo = (a) => !!a && a.motivo === 'PRESTAMO' && a.tipo !== 'OXIGENO';
    const PO = () => { const P = window.SAR_PrestamosOtorgados; if (!P) throw new Error('Falta el módulo de préstamos otorgados (prestamos-otorgados.js): recarga la página.'); return P; };
    /** Reglas propias del préstamo (también se revisan dentro de la transacción). */
    function erroresPrestamo(b) {
        const e = [];
        if (b.oc || (b.dist && b.dist.id)) e.push('Un préstamo no sale de una orden de compra ni de una distribución: usa «Entrega».');
        if ((b.pendientes || []).length) e.push('Un préstamo no lleva productos pendientes de entrega.');
        (b.items || []).forEach(i => {
            if (!i.id || i.manual) e.push(`${i.nombre}: un préstamo solo lleva productos con stock en el sistema (no manuales).`);
            else if (!(num(i.cantidad) > 0)) e.push(`${i.nombre}: indica cuánto prestas (el préstamo no deja pendientes de entrega).`);
            else if (i.stock != null && num(i.cantidad) > num(i.stock)) e.push(`${i.nombre}: no hay stock suficiente para prestar (disponible ${num(i.stock)}).`);
        });
        return e;
    }
    const numeroActa = (anio, n) => (window.SAR_Folio ? window.SAR_Folio.formato('AE', anio, n) : `AE-${anio}-${String(n).padStart(4, '0')}`);   // 5 dígitos desde 2027 (estándar de correlativos)
    /** v21.276: Bodega propia del ítem (o la bodega de origen por defecto para actas antiguas). */
    function bodegaDe(item, origenFallback) {
        return String((item && item.bodega) || origenFallback || '').trim();
    }
    /** v21.276: Lista única y texto legible de las bodegas de origen que participan en un acta. */
    function resumenBodegas(items, origenFallback) {
        const lista = [];
        (items || []).forEach(i => { const b = bodegaDe(i, origenFallback); if (b && !lista.includes(b)) lista.push(b); });
        if (!lista.length && origenFallback) lista.push(String(origenFallback).trim());
        return { lista, texto: lista.join(' + ') };
    }
    function validarBorrador(b) {
        const errores = [];
        if (!String(b.centro || '').trim()) errores.push('Indica a qué centro se entrega.');
        if (!b.origen && !(b.items || []).some(i => i.bodega)) errores.push('Elige la bodega de origen.');
        if (!b.items.length) errores.push('Agrega al menos un producto.');
        else if (!b.items.some(i => num(i.cantidad) > 0 || num(i.solicitado) > 0)) errores.push('Indica cantidad a entregar, o 0 con la cantidad pedida para dejarlo pendiente del centro.');
        if (b.items.length > MAX_ITEMS) errores.push(`Máximo ${MAX_ITEMS} productos por acta.`);
        if (b.motivo === 'PRESTAMO') erroresPrestamo(b).forEach(x => errores.push(x));
        b.items.forEach(i => { const enCajas = (Array.isArray(i.cajas) ? i.cajas : []).reduce((t, c) => t + num(c.qty), 0); if (enCajas > num(i.cantidad)) errores.push(`${i.nombre}: la cantidad (${num(i.cantidad)}) es menor que lo pistoleado de sus cajas (${enCajas}). Sube la cantidad o quita el producto y vuelve a pistolear.`); });
        b.items.forEach(i => { if (!bodegaDe(i, b.origen)) errores.push(`${i.nombre}: falta indicar su bodega de origen.`); else if (!(num(i.cantidad) > 0 || (num(i.cantidad) === 0 && num(i.solicitado) > 0)) || num(i.cantidad) !== Math.floor(num(i.cantidad))) errores.push(`Cantidad inválida en ${i.nombre}.`); else if (!String(i.nombre || '').trim() || (i.manual && String(i.nombre).trim().length < 3)) errores.push('Un producto manual necesita nombre.'); else if (i.controlado && num(i.cantidad) > num(i.stock)) errores.push(`${i.nombre}: es medicamento controlado, no puede entregarse sin stock en sistema (requiere folio DAU en registro separado).`); });
        return errores;
    }

    // ---------------------------------------------------------------
    // Estado
    // ---------------------------------------------------------------
    const vacio = () => ({ origen: null, motivo: '', centro: '', dist: null, historica: null, items: [], pendientes: [], documentos: [], recibe: { nombre: '', cargo: '' } });
    let borrador = vacio();
    let stock = [];           // docs de la bodega elegida
    let ocupado = false;      // v21.233: un cambio de origen en curso (evita doble clic)
    let global = [];          // v21.229: productos con stock en todas las bodegas {n, nombre, cod, bodega, q}
    let bodegas = [];
    let historial = [];
    let busqueda = '';
    let centrosGuardados = [];
    let catalogo = [], catCargado = false;   // Catalogo_Productos: nombre <-> ID del producto (Mercado Público)
    const slugC = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    const normN = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const codDe = (nombre) => { const n = normN(nombre); const c = catalogo.find(x => x.codigoMP && (normN(x.insumoName) === n || normN(x.descripcion) === n)); return c ? String(c.codigoMP) : ''; };
    async function cargarCatalogo() {
        if (catCargado) return; catCargado = true;
        try { const sn = await (window.SAR_CatalogoVivo ? window.SAR_CatalogoVivo.leer() : fs().getDocs(fs().query(fs().collection(db(), 'Catalogo_Productos'), fs().limit(5000)))); catalogo = []; sn.forEach(d => catalogo.push({ id: d.id, ...d.data() })); } catch (e) { catCargado = false; return; }
        // Otros lugares donde puede haber quedado registrado un producto (otras bodegas, órdenes de compra, actas anteriores): se suman a la búsqueda
        const f = fs(), vistoN = new Set(catalogo.map(c => normN(c.descripcion || c.insumoName))), vistoC = new Set(catalogo.map(c => String(c.codigoMP || '')).filter(Boolean));
        const sumar = (nombre, cod, origen, imagen) => {
            const nom = String(nombre || '').trim(); if (nom.length < 3) return; const c = cod ? String(cod).replace(/\D/g, '') : '', nn = normN(nom);
            if (vistoN.has(nn) || (c && vistoC.has(c))) return; vistoN.add(nn); if (c) vistoC.add(c);
            catalogo.push({ id: null, descripcion: nom, insumoName: nom, codigoMP: c, derivado: origen, ...(imagen ? { imagen } : {}) });
        };
        try { const sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(4000))); sn.forEach(d => { const x = d.data(); sumar(x.name, x.codigoMP, 'otra bodega'); }); } catch (e) { /* sin permiso o sin conexión */ }
        try { const sn = await f.getDocs(f.query(f.collection(db(), 'Seguimiento_OC'), f.limit(400))); sn.forEach(d => (d.data().lineas || []).forEach(l => sumar(l.descripcion, l.codigoMP, 'orden de compra'))); } catch (e) { /* idem */ }
        try { const sn = await f.getDocs(f.query(f.collection(db(), 'Actas_Entrega'), f.orderBy('creadoEn', 'desc'), f.limit(150))); sn.forEach(d => { const a = d.data(); (a.items || []).forEach(i => sumar(i.nombre, i.codigoMP, 'acta anterior')); (a.pendientes || []).forEach(i => sumar(i.nombre, i.codigoMP, 'acta anterior')); }); } catch (e) { /* idem */ }
    }
    let pdfLibPromesa = null, logoPromesa = null;

    const usuarioEmail = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || 'Usuario'; };
    function leerFirma() { try { return JSON.parse(localStorage.getItem(FIRMA_KEY)) || null; } catch (e) { return null; } }
    function guardarFirma(f) { try { localStorage.setItem(FIRMA_KEY, JSON.stringify(f)); } catch (e) { /* sin storage */ } }
    function guardarBorrador() { try { localStorage.setItem(BORRADOR_KEY, JSON.stringify(borrador)); } catch (e) { /* sin storage */ } }
    function cargarBorrador() { try { const b = JSON.parse(localStorage.getItem(BORRADOR_KEY)); if (b && Array.isArray(b.items)) return { ...vacio(), ...b }; } catch (e) { /* nada */ } return vacio(); }
    let firma = { nombre: 'Matias Bustos Huerta', cargo: 'Encargado de insumos' };

    // ---------------------------------------------------------------
    // Datos
    // ---------------------------------------------------------------
    async function cargarBodegas() {
        const snap = await fs().getDocs(fs().collection(db(), 'Bodegas'));
        bodegas = []; snap.forEach(d => { const b = { id: d.id, ...d.data() }; if (b.name && b.isActive !== false) bodegas.push(b); });
        // También aparecen las bodegas que tienen stock (p. ej. donde ingresó una recepción) y la Central, aunque no tengan ficha en Bodegas
        try {
            const ins = await fs().getDocs(fs().query(fs().collection(db(), 'Insumos'), fs().limit(10000)));
            const ya = new Set(bodegas.map(x => String(x.name).toLowerCase()));
            /* v21.229: stock de TODAS las bodegas, para avisar «hay X en otra bodega» en vez de agregar como provisional sin stock */
            global = []; ins.forEach(d => { const x = d.data(), q = num(x.quantity), l = String(x.location || '').trim(); if (q > 0 && l && x.status !== 'CUARENTENA') global.push({ id: d.id, n: normN(x.name), nombre: x.name || '', cod: String(x.codigoMP || ''), bodega: l, q }); });
            ins.forEach(d => { const l = String(d.data().location || '').trim(); if (l && !ya.has(l.toLowerCase())) { ya.add(l.toLowerCase()); bodegas.push({ id: 'loc_' + l, name: l, derivada: true }); } });
        } catch (e) { /* solo las fichas */ }
        if (!bodegas.some(x => /central/i.test(String(x.name)))) bodegas.push({ id: 'loc_central', name: 'Bodega Central', derivada: true });
        const central = (b) => /central/i.test(String(b.name || ''));
        bodegas.sort((a, b) => (central(b) - central(a)) || String(a.name).localeCompare(String(b.name), 'es'));
    }
    // Centros a los que se entrega: los de siempre + los que se agregan (quedan guardados en Centros_Entrega) + los de actas anteriores
    const normC = (t) => String(t || '').trim().replace(/\s+/g, ' ');
    function listaCentros() {
        const m = new Map(); [...CENTROS, ...centrosGuardados, ...historial.map(a => a.centro)].forEach(c => { const n = normC(c); if (n && !m.has(n.toLowerCase())) m.set(n.toLowerCase(), n); });
        return [...m.values()].sort((a, b) => a.localeCompare(b, 'es'));
    }
    async function cargarCentros() {
        try { const sn = await fs().getDocs(fs().collection(db(), 'Centros_Entrega')); centrosGuardados = []; sn.forEach(d => { if (d.data().nombre) centrosGuardados.push(d.data().nombre); }); } catch (e) { /* sin lista guardada */ }
    }
    async function guardarCentro(nombre) {
        const n = normC(nombre); if (!n) return false;
        if (listaCentros().some(c => c.toLowerCase() === n.toLowerCase()) && centrosGuardados.some(c => c.toLowerCase() === n.toLowerCase())) return false;
        const id = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'centro';
        await fs().setDoc(fs().doc(fs().collection(db(), 'Centros_Entrega'), id), { nombre: n, creadoPor: usuarioEmail(), creadoEn: fs().serverTimestamp() }, { merge: true });
        centrosGuardados.push(n); return true;
    }
    // Actas emitidas que aún esperan el acta firmada: su stock sigue en bodega pero está comprometido (reservado)
    let pendConf = [];
    async function cargarPendConf() {
        const f = fs();
        try { const sn = await f.getDocs(f.query(f.collection(db(), 'Actas_Entrega'), f.where('confirmacion.estado', '==', 'PENDIENTE'), f.limit(300))); pendConf = []; sn.forEach(d => { const a = d.data(); if (a.estado === 'EMITIDA') pendConf.push({ id: d.id, ...a }); }); } catch (e) { pendConf = []; }
    }
    /* v21.235: las actas emitidas desde esta versión ya sacaron su stock (campo `reservado` del producto); solo se descuentan aquí las antiguas */
    const reservadoItem = (id, nombre) => pendConf.reduce((t, a) => t + (a.items || []).filter(i => (id && i.id === id) || (!i.id && nombre && normN(i.nombre) === normN(nombre))).reduce((s2, i) => s2 + Math.max(0, num(i.cantidad) - (a.reservaStock && i.reserva ? num(i.reserva.qty) : 0)), 0), 0);   /* v21.235: lo ya reservado en el producto no se cuenta dos veces */
    const reservadoOC = (ocId, key, ocI) => pendConf.filter(a => a.oc && a.oc.id === ocId && a.oc.columna === key).reduce((t, a) => t + (a.items || []).filter(i => i.ocI === ocI).reduce((s2, i) => s2 + num(i.cantidad), 0), 0);
    /** v21.229 / v21.276: dónde más hay stock de un producto (otras bodegas distintas de la suya), por nombre normalizado o ID de Mercado Público. */
    function enOtras(nombre, codigo, excluirBodega) {
        const n = normN(nombre), c = String(codigo || ''), m = new Map();
        const excl = String(excluirBodega != null ? excluirBodega : (borrador.origen || '')).trim();
        global.filter(g => g.bodega !== excl && (g.n === n || (c && /^\d{5,}$/.test(c) && g.cod === c))).forEach(g => m.set(g.bodega, (m.get(g.bodega) || 0) + g.q));
        return [...m.entries()].map(([bodega, q]) => ({ bodega, q })).sort((a, b) => b.q - a.q);
    }
    /* v21.233: confirmaciones con la ventana del sitio (al centro, con la marca), nunca el cuadro de Chrome */
    const preg = (o) => (window.SAR_Progreso && window.SAR_Progreso.confirmar ? window.SAR_Progreso.confirmar(o) : Promise.resolve(window.confirm(String(o.titulo || '') + '\n\n' + String(o.texto || '').replace(/<[^>]+>/g, ''))));
    const pedirTx = (o) => (window.SAR_Progreso && window.SAR_Progreso.pedir ? window.SAR_Progreso.pedir(o) : Promise.resolve(window.prompt(String(o.titulo || ''), o.valor || '')));
    const otrasHTML = (o, idx) => o.length ? `<span class="act-otra"><i class="ph-bold ph-warning"></i> Hay ${o.map(x => `<b>${x.q}</b> en ${esc(x.bodega)}`).join(', ')}</span> ` + o.map(x => `<button type="button" class="btn btn-outline btn-sm act-cambia" data-cambia="${esc(x.bodega)}"${idx != null ? ` data-k="${idx}"` : ''}>Usar ${esc(x.bodega)}</button>`).join(' ') : '';
    async function cargarStock() {
        stock = [];
        await cargarPendConf();
        if (!borrador.origen) return;
        await cargarCatalogo();
        stock = await leerStock(borrador.origen);
    }
    /** Stock disponible de una bodega, sin tocar el borrador (v21.233: para decidir el cambio automático de origen con lo realmente disponible). */
    async function leerStock(origen) {
        const f = fs(), stock = [];
        const snap = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('location', '==', origen), f.limit(1500)));
        snap.forEach(d => { const x = d.data(); if (x.status !== 'CUARENTENA' && !x.fusionadoEn) stock.push({ id: d.id, codigo: String(x.codigoMP || '') || codDe(x.name), name: x.name || '', quantity: num(x.quantity), sobregiro: num(x.sobregiro), reserv: reservadoItem(d.id, x.name) + num(x.reservado), disp: Math.max(0, num(x.quantity) - num(x.sobregiro) - reservadoItem(d.id, x.name)), controlado: !!x.controlado, provisional: !!x.provisional, unidadesPorCaja: Math.floor(num(x.unidadesPorCaja)), batches: lotesDeDoc(x) }); });
        stock.sort((a, b) => (b.disp > 0) - (a.disp > 0) || a.name.localeCompare(b.name, 'es'));
        return stock;
    }
    async function cargarHistorial() {
        const f = fs();
        const snap = await f.getDocs(f.query(f.collection(db(), 'Actas_Entrega'), f.orderBy('creadoEn', 'desc'), f.limit(40)));
        historial = []; snap.forEach(d => historial.push({ id: d.id, ...d.data() }));
        if (window.SAR_HistoricoCentro && window.SAR_HistoricoCentro.invalidarCache) window.SAR_HistoricoCentro.invalidarCache();
    }


    /* ---- v21.235: reserva de stock de las actas por confirmar ---- */
    /** Lee (dentro de la transacción) los productos con stock del acta: Map id → {ref, d}. */
    async function leerReserva(tx, items) {
        const f = fs(), m = new Map();
        for (const i of items) if (i.id && num(i.cantidad) > 0 && !m.has(i.id)) { const ref = f.doc(f.collection(db(), 'Insumos'), i.id), sn = await tx.get(ref); m.set(i.id, { ref, d: sn.exists() ? sn.data() : null }); }
        return m;
    }
    /** Calcula la reserva de cada línea (el mismo producto en dos líneas se reserva sobre lo que va quedando; cada ítem respeta su propia bodega). */
    function planReserva(rs, items, origen, numero, legadoDe) {
        const vivo = new Map(), porItem = items.map(() => null);
        items.forEach((i, k) => {
            const e = i.id && rs.get(i.id); if (!e || !e.d) return;
            const d = vivo.get(i.id) || e.d, bod = bodegaDe(i, origen);
            if ((d.location || '') !== bod) throw new Error(`${i.nombre} ya no está en ${bod}: actualiza la pantalla.`);
            if (d.status === 'CUARENTENA') throw new Error(`${i.nombre} está en CUARENTENA.`);
            validarReservaActa(d, i.cantidad, { excluirFolio: numero, operacion: 'nueva reserva', nombre: i.nombre });
            const rr = reservarEn(d, i.cantidad, vivo.has(i.id) ? 0 : (legadoDe ? legadoDe(i) : 0), prefDeItem(i));
            if (d.controlado && rr.r < num(i.cantidad)) throw new Error(`${i.nombre} es medicamento controlado: no puede entregarse sin stock en sistema.`);
            vivo.set(i.id, { ...d, quantity: rr.quantity, batches: rr.batches, reservado: num(d.reservado) + rr.r, reservas: { ...(d.reservas || {}), [numero]: num((d.reservas || {})[numero]) + rr.r } });
            if (rr.r > 0) porItem[k] = { qty: rr.r, lotes: rr.usados };
        });
        return { vivo, porItem };
    }
    function escribirReserva(tx, plan, items, numero, origen, centro, usuario) {
        const f = fs(), hechos = new Set();
        items.forEach((i, k) => {
            const res = plan.porItem[k]; if (!res) return;
            const dVivo = plan.vivo.get(i.id), bod = String((dVivo && dVivo.location) || bodegaDe(i, origen) || '').trim() || 'Bodega Central';
            /* 4.325: registro único. efecto RESERVA: sale del disponible (quantity) y queda reservado; el físico no cambia. */
            window.SAR_Mov.registrar(tx, { type: 'RESERVA_ACTA', efecto: 'RESERVA', insumoId: i.id, insumoName: i.nombre || 'S/N', quantity: res.qty, delta: -res.qty, bodegaOrigen: bod, bodegaDestino: window.SAR_Mov.centro(centro), user: usuario, document: numero, documento: numero, actaId: numero,
                batch: String(res.lotes.length === 1 ? res.lotes[0].batch : 'MULTI-LOTE'), lotes: res.lotes, idInsumoOrigen: i.id, observacion: `Reservado para el acta ${numero} desde ${bod} (por confirmar con el acta firmada)` });
            if (hechos.has(i.id)) return; hechos.add(i.id);
            const d = dVivo, prox = (d.batches || [])[0], limite = num(d.criticalLimit || d.stock_minimo || 50);
            tx.update(f.doc(f.collection(db(), 'Insumos'), i.id), { quantity: d.quantity, batches: d.batches, reservado: d.reservado, reservas: d.reservas, isCritical: d.quantity <= limite, ...(prox ? { batch: prox.batch, expirationDate: prox.expirationDate || '' } : {}), updatedAt: f.serverTimestamp() });
        });
    }
    /** Actas por confirmar emitidas antes de v21.235 (su stock no estaba reservado): reserva el stock de cada una, la más antigua primero. */
    async function reservarAntiguas(usuario) {
        await cargarPendConf();
        const lista = pendConf.filter(a => !a.reservaStock && a.tipo !== 'OXIGENO').sort((x, y) => String(x.numero).localeCompare(String(y.numero)));
        const f = fs(); let ok = 0, unidades = 0; const errores = [];
        for (const a0 of lista) {
            try {
                const r = await f.runTransaction(db(), async (tx) => {
                    const ref = f.doc(f.collection(db(), 'Actas_Entrega'), a0.numero), sn = await tx.get(ref); if (!sn.exists()) return 0;
                    const a = sn.data(); if (a.estado !== 'EMITIDA' || !a.confirmacion || a.confirmacion.estado !== 'PENDIENTE' || a.reservaStock) return 0;
                    const items = (a.items || []).map(i => ({ ...i, cantidad: num(i.cantidad) }));
                    const rs = await leerReserva(tx, items), plan = planReserva(rs, items, a.bodegaOrigen, a.numero, null);
                    escribirReserva(tx, plan, items, a.numero, a.bodegaOrigen, a.centro || '', usuario);
                    tx.update(ref, { reservaStock: true, items: items.map((i, k) => plan.porItem[k] ? { ...i, reserva: plan.porItem[k] } : i), reservadaEn: f.serverTimestamp() });
                    return plan.porItem.reduce((t, x) => t + (x ? x.qty : 0), 0);
                });
                ok++; unidades += r;
            } catch (e) { errores.push(`${a0.numero}: ${e.message || e}`); }
        }
        await cargarPendConf();
        return { ok, unidades, errores, total: lista.length };
    }
    /** Emite el acta SIN descontar stock: queda "por confirmar" hasta subir el acta firmada (el stock solo se reserva). */
    async function emitirDiferido(b, usuario, opc) {
        const f = fs(), marcaRef = opc && opc.opId ? f.doc(f.collection(db(), 'Contadores'), 'cola-ae-' + opc.opId) : null;   /* v21.248: acta hecha sin internet: un reintento no emite dos actas */
        const prest = b.motivo === 'PRESTAMO';
        if (prest) { const ep = erroresPrestamo({ ...b, items: b.items.map(i => ({ ...i, stock: null })) }); if (ep.length) throw new Error(ep[0]); PO(); }
        const soloPend = b.items.filter(i => num(i.cantidad) === 0 && num(i.solicitado) > 0);
        if (soloPend.length) b = { ...b, items: b.items.filter(i => num(i.cantidad) > 0), pendientes: [...(b.pendientes || []), ...soloPend.map(i => ({ nombre: i.nombre, cantidad: num(i.solicitado), ...(i.codigo ? { codigoMP: String(i.codigo) } : {}) }))] };
        const anio = new Date().getFullYear(), ctrRef = f.doc(f.collection(db(), 'Contadores'), `acta-${anio}`), fecha = new Date().toISOString().slice(0, 10);
        const items = b.items.map(i => ({ ...i }));
        await cargarPendConf();
        const resultado = await f.runTransaction(db(), async (tx) => {
            if (marcaRef) { const mk = await tx.get(marcaRef); if (mk.exists()) return { yaHecha: true, numero: mk.data().numero }; }
            const cs = await tx.get(ctrRef); const n = (cs.exists() ? num(cs.data().ultimo) : 0) + 1; const numero = numeroActa(anio, n);
            let ocLineas = null, autoPend = [];
            if (b.oc) {
                const ocRef = f.doc(f.collection(db(), 'Seguimiento_OC'), b.oc.id), ocSnap = await tx.get(ocRef);
                if (!ocSnap.exists()) throw new Error('La orden de compra ya no existe.');
                ocLineas = ocSnap.data().lineas || [];
                items.forEach(i => {
                    const l = ocLineas[i.ocI]; if (!l) throw new Error(`${i.nombre}: la línea de la orden no existe.`);
                    const ent = num(l.entregado && l.entregado[b.oc.key]), disp = num(l.ingresado && l.ingresado[b.oc.key]) - ent - reservadoOC(b.oc.id, b.oc.key, i.ocI);
                    if (num(i.cantidad) > disp) throw new Error(`${i.nombre}: solo quedan ${Math.max(0, disp)} u. por entregar de esta orden (hay actas por confirmar o alguien entregó antes). Actualiza la pantalla.`);
                    i.solicitado = num(l.dist && l.dist[b.oc.key]); i.entregadoTotal = ent + num(i.cantidad);
                });
                const yaEn = new Set(items.map(i => i.ocI));
                autoPend = ocLineas.map((l, idx) => ({ l, idx, p: num(l.dist && l.dist[b.oc.key]) - num(l.entregado && l.entregado[b.oc.key]) - items.filter(i => i.ocI === idx).reduce((t, i) => t + num(i.cantidad), 0) }))
                    .filter(x => !yaEn.has(x.idx) && x.p > 0).map(x => ({ nombre: String(x.l.descripcion || '').toUpperCase(), cantidad: x.p }));
            }
            /* v21.235: el stock del acta queda RESERVADO al emitir: sale de lo disponible (por lote que vence primero) y nadie más lo puede usar
               hasta confirmar la entrega con el acta firmada (ahí se cierra) o anular el acta (ahí vuelve). Todo en esta misma transacción. */
            const rs = await leerReserva(tx, items);
            const plan = planReserva(rs, items, b.origen, numero, (i) => reservadoItem(i.id, i.nombre));
            /* 4.338: un préstamo sale entero con stock en sistema (cada línea queda pendiente de devolución): todo debe quedar reservado */
            if (prest) items.forEach((i, k) => { const r = plan.porItem[k] ? plan.porItem[k].qty : 0; if (r < num(i.cantidad)) throw new Error(`${i.nombre}: solo hay ${r} u. disponibles para prestar (pides ${num(i.cantidad)}).`); });
            const resBod = resumenBodegas(items, b.origen);
            const itemsActa = items.map((i, k) => {
                const cjInf = calcularCajas(i.cantidad, i.porCaja);
                const cajasPist = Array.isArray(i.cajas) && i.cajas.length ? i.cajas.map(c => ({ folio: c.folio, qty: num(c.qty), lote: c.lote || '' })) : null;
                const numCj = cjInf.cajasExactas !== '' ? cjInf.cajasExactas : (cjInf.cajasEnteras > 0 ? cjInf.cajasEnteras : 0);
                return {
                    ...(plan.porItem[k] ? { reserva: plan.porItem[k] } : {}),
                    ...(cajasPist ? { cajas: cajasPist } : {}),
                    ...(numCj > 0 ? { cajasContadas: numCj } : {}),
                    id: i.id || null,
                    nombre: String(i.nombre || '').toUpperCase() === i.nombre ? i.nombre : i.nombre,
                    bodega: bodegaDe(i, b.origen),
                    cantidad: num(i.cantidad),
                    ...(i.loteElegido && i.loteElegido.batch ? { loteElegido: { batch: String(i.loteElegido.batch), expirationDate: String(i.loteElegido.expirationDate || '') } } : {}),
                    ...(num(i.porCaja) > 0 ? { porCaja: Math.floor(num(i.porCaja)) } : {}),
                    ...(cjInf.texto ? { detalleCajas: cjInf.texto } : {}),
                    ...(i.manual && !i.id ? { manual: true } : {}),
                    ...(i.codigo ? { codigoMP: String(i.codigo) } : {}),
                    ...(!b.oc && num(i.solicitado) > num(i.cantidad) ? { solicitado: num(i.solicitado), entregadoTotal: num(i.cantidad) } : {}),
                    ...(i.fisico && normN(i.fisico) !== normN(i.nombre) ? { entregaFisica: { nombre: String(i.fisico).trim().toUpperCase(), ...(codDe(i.fisico) ? { codigoMP: codDe(i.fisico) } : {}) } } : {}),
                    ...(b.oc ? { ocI: i.ocI, solicitado: i.solicitado, entregadoTotal: i.entregadoTotal } : {}),
                    ...(i.distI != null ? { distI: i.distI } : {})
                };
            });
            tx.set(ctrRef, { ultimo: n, anio, updatedAt: f.serverTimestamp() });
            escribirReserva(tx, plan, items, numero, b.origen, b.centro.trim(), usuario);
            const acta = {
                numero, fecha, centro: b.centro.trim(), bodegaOrigen: resBod.texto, ...(resBod.lista.length > 1 ? { bodegasOrigen: resBod.lista } : {}), estado: 'EMITIDA', stockDescontado: false, conSobregiro: false, reservaStock: true, ...(prest ? { motivo: 'PRESTAMO' } : {}),
                confirmacion: { estado: 'PENDIENTE' },
                items: itemsActa, pendientes: [...b.pendientes.map(p => ({ nombre: p.nombre, cantidad: num(p.cantidad), ...(p.codigoMP ? { codigoMP: String(p.codigoMP) } : {}) })), ...autoPend],
                documentos: b.documentos.map(d => ({ tipo: d.tipo, numero: d.numero, detalle: d.detalle || '' })),
                entrega: b.entrega && b.entrega.nombre ? { nombre: b.entrega.nombre, cargo: b.entrega.cargo || '' } : { nombre: firma.nombre, cargo: firma.cargo }, recibe: { nombre: (b.recibe && b.recibe.nombre) || '', cargo: (b.recibe && b.recibe.cargo) || '' },
                creadoPor: usuario, creadoEn: f.serverTimestamp()
            };
            if (b.oc) acta.oc = { id: b.oc.id, numeroOC: b.oc.numeroOC || '', columna: b.oc.key, memo: b.oc.memo || '', cdp: b.oc.cdp || '' };
            if (b.dist && b.dist.id) acta.distribucion = { id: b.dist.id, correlativo: b.dist.correlativo || '', centro: b.dist.centro || '', ci: b.dist.ci == null ? null : b.dist.ci };
            if (b.folioProvisional) { acta.folioProvisional = b.folioProvisional; acta.hechaSinConexion = true; }
            tx.set(f.doc(f.collection(db(), 'Actas_Entrega'), numero), acta);
            if (marcaRef) tx.set(marcaRef, { tipo: 'cola-ae', numero, provisional: b.folioProvisional || '', en: new Date().toISOString() });
            return { ...acta, creadoEn: new Date().toISOString() };
        });
        for (const i of [...items, ...soloPend].filter(x => x.manual || x.codigoNuevo || x.imagen)) {
            try {
                const cod = String(i.codigo || '').trim(), id = slugC(cod || i.nombre) || 'manual';
                await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), id), { descripcion: i.nombre, descripcion_lower: String(i.nombre).toLowerCase(), codigoMP: cod, insumoName: i.nombre, ...(i.imagen ? { imagen: i.imagen } : {}), ...(i.manual ? { sinOrden: true, origen: 'MANUAL', creadoEn: f.serverTimestamp(), creadoPor: usuario } : {}), actualizado: f.serverTimestamp() }, { merge: true });
                catCargado = false;
            } catch (e) { /* el acta ya se emitió */ }
        }
        buscarFotosEnSegundoPlano([...items, ...soloPend]);
        await cargarPendConf();
        notificarReservas(resultado && resultado.numero, 'RESERVA_ACTA');
        return resultado;
    }

    // Respaldo (acta firmada escaneada): se guarda en partes en Contadores (colección ya abierta al personal) y, si el acta viene de una orden, también en los archivos de la OC
    const TROZO_R = 700000, MAX_R = 6 * 1024 * 1024;
    async function guardarRespaldo(numero, file, usuario, ocId) {
        const f = fs(); if (!file) throw new Error('Falta el archivo del acta firmada.');
        if (!/^(application\/pdf|image\/)/.test(file.type || '')) throw new Error('El respaldo debe ser PDF o una foto/imagen.');
        if (file.size > MAX_R) throw new Error('El archivo pesa más de 6 MB. Reduce la calidad del escaneo.');
        const u = new Uint8Array(await file.arrayBuffer()); let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        const b64 = btoa(bin), partes = []; for (let i = 0; i < b64.length; i += TROZO_R) partes.push(b64.slice(i, i + TROZO_R));
        for (let i = 0; i < partes.length; i++) await f.setDoc(f.doc(f.collection(db(), 'Contadores'), `respaldo-${numero}-${String(i).padStart(3, '0')}`), { tipo: 'respaldo-acta', actaId: numero, n: i, b64: partes[i], mime: file.type, updatedAt: f.serverTimestamp() });
        if (ocId && window.SAR_SeguimientoOC && window.SAR_SeguimientoOC.guardarArchivo) { try { await window.SAR_SeguimientoOC.guardarArchivo(ocId, { nombre: file.name, categoria: 'Acta firmada ' + numero, bytes: u, mime: file.type }); } catch (e) { /* queda igual en el acta */ } }
        return { nombre: file.name, mime: file.type, tamano: u.length, partes: partes.length, subidoPor: usuario, fecha: new Date().toISOString() };
    }
    async function verRespaldo(a, bajar) {
        const f = fs(), r = a.respaldo; if (!r) return;
        const bs = []; for (let i = 0; i < r.partes; i++) { const d = await f.getDoc(f.doc(f.collection(db(), 'Contadores'), `respaldo-${a.numero}-${String(i).padStart(3, '0')}`)); if (!d.exists()) throw new Error('Falta una parte del archivo.'); bs.push(d.data().b64); }
        const bin = atob(bs.join('')), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([u], { type: r.mime || 'application/pdf' }));
        if (bajar) { const l = document.createElement('a'); l.href = url; l.download = r.nombre || `${a.numero}-firmada`; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); }
        else window.open(url, '_blank');
    }
    /** Confirma la entrega: sube el acta firmada y recién ahí se descuenta el stock (misma lógica de lotes, sobregiro, historial y orden de compra). */
    async function confirmarEntrega(a, file, usuario) {
        const f = fs();
        const resp = await guardarRespaldo(a.numero, file, usuario, a.oc && a.oc.id);
        const origDef = (Array.isArray(a.bodegasOrigen) && a.bodegasOrigen[0]) || a.bodegaOrigen;
        const b = { origen: origDef, centro: a.centro, motivo: esPrestamo(a) ? 'PRESTAMO' : '', pendientes: a.pendientes || [], documentos: a.documentos || [], recibe: a.recibe || {}, oc: a.oc && a.oc.id ? { id: a.oc.id, key: a.oc.columna, numeroOC: a.oc.numeroOC, memo: a.oc.memo, cdp: a.oc.cdp } : null,
            items: (a.items || []).map(i => ({ id: i.id || null, manual: !i.id, nombre: i.nombre, bodega: i.bodega || origDef, codigo: i.codigoMP || '', cantidad: num(i.cantidad), ...(Array.isArray(i.cajas) && i.cajas.length ? { cajas: i.cajas } : {}), ...(i.loteElegido ? { loteElegido: i.loteElegido } : {}), ...(num(i.porCaja) > 0 ? { porCaja: Math.floor(num(i.porCaja)) } : {}), ...(a.reservaStock && i.reserva && num(i.reserva.qty) > 0 ? { reserva: i.reserva } : {}), solicitado: num(i.solicitado), ocI: i.ocI, ...(i.distI != null ? { distI: i.distI } : {}), fisico: i.entregaFisica ? i.entregaFisica.nombre : '' })), dist: a.distribucion || null };
        return emitir(b, usuario, { numero: a.numero, respaldo: resp });
    }
    async function subirFirmada(a, file, usuario) {
        const resp = await guardarRespaldo(a.numero, file, usuario, a.oc && a.oc.id);
        await fs().updateDoc(fs().doc(fs().collection(db(), 'Actas_Entrega'), a.numero), { respaldo: resp, respaldoEn: fs().serverTimestamp() });
        // Actas de oxígeno: cada balón queda con su acta firmada marcada (panel «Prestados a otros centros»)
        if (a.tipo === 'OXIGENO') for (const it of a.items || []) { try { await fs().updateDoc(fs().doc(fs().collection(db(), 'Equipos_Oxigeno'), it.id), { 'prestamo.actaFirmada': { nombre: resp.nombre, mime: resp.mime, partes: resp.partes, actaNumero: a.numero, subidoPor: resp.subidoPor, fecha: resp.fecha } }); } catch (e) { /* el acta quedó guardada igual */ } }
        return resp;
    }
    const pedirArchivo = () => new Promise((ok) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'application/pdf,image/*'; i.onchange = () => ok(i.files && i.files[0] || null); i.oncancel = () => ok(null); i.click(); });

    /** Emite el acta: correlativo + descuento + sobregiro + historial en una sola transacción. */
    async function emitir(b, usuario, opc) {
        const f = fs(); opc = opc || {};
        // Productos con cantidad 0 y pedido: no se entregan, quedan como pendientes del centro (y su nombre/ID/foto van al catálogo)
        const soloPend = b.items.filter(i => num(i.cantidad) === 0 && num(i.solicitado) > 0);
        if (soloPend.length) b = { ...b, items: b.items.filter(i => num(i.cantidad) > 0), pendientes: [...(b.pendientes || []), ...soloPend.map(i => ({ nombre: i.nombre, cantidad: num(i.solicitado), ...(i.codigo ? { codigoMP: String(i.codigo) } : {}) }))] };
        const anio = new Date().getFullYear();
        const ctrRef = f.doc(f.collection(db(), 'Contadores'), `acta-${anio}`);
        const fecha = opc.historica ? opc.historica.fecha : new Date().toISOString().slice(0, 10);
        const numHist = opc.historica ? 'HIS-' + String(opc.historica.folio || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') : '';
        if (opc.historica && (numHist === 'HIS-' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha))) throw new Error('Indica el N° de tu acta anterior y su fecha original.');
        if (b.motivo === 'PRESTAMO' && !opc.numero) { const ep = erroresPrestamo({ ...b, items: b.items.map(i => ({ ...i, stock: null })) }); if (ep.length) throw new Error(ep[0]); PO(); }
        // Productos manuales: si ya existe uno con ese nombre en su bodega se usa; si no, se crea como PROVISIONAL en esa bodega.
        const items = b.items.map(i => ({ ...i, bodega: bodegaDe(i, b.origen) }));
        /* v21.228 / v21.276: se compara el nombre sin tildes, mayúsculas ni espacios de más contra los productos de la bodega de cada ítem */
        const localesPorBod = new Map(); const nn = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
        for (const i of items) {
            if (i.id || !i.manual) continue;
            const nombre = String(i.nombre || '').trim().replace(/\s+/g, ' ').toUpperCase(), bod = bodegaDe(i, b.origen);
            if (!localesPorBod.has(bod)) { const loc = []; try { const sl = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('location', '==', bod), f.limit(5000))); sl.forEach(x => loc.push({ id: x.id, d: x.data() })); } catch (e) { /* sigue con la búsqueda exacta */ } localesPorBod.set(bod, loc); }
            const locales = localesPorBod.get(bod) || [];
            const igual = locales.filter(x => nn(x.d.name) === nn(nombre) && x.d.status !== 'CUARENTENA' && !x.d.fusionadoEn).sort((a, c) => (Number(c.d.quantity) || 0) - (Number(a.d.quantity) || 0) || (a.d.provisional ? 1 : 0) - (c.d.provisional ? 1 : 0))[0];
            if (igual) { i.id = igual.id; i.nombre = igual.d.name || nombre; i.bodega = igual.d.location || bod; continue; }
            const vig = (sn) => { const d = sn.docs.filter(x => !x.data().fusionadoEn).slice(0, 1); return { empty: !d.length, docs: d }; };   /* fusión segura: no caer en una ficha unida */
            const q = vig(await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('name_lowercase', '==', nombre.toLowerCase()), f.where('location', '==', bod), f.limit(5))));
            let q2 = null; if (q.empty && i.codigo) q2 = vig(await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('codigoMP', '==', String(i.codigo)), f.where('location', '==', bod), f.limit(5))));
            if (!q.empty) { i.id = q.docs[0].id; i.nombre = q.docs[0].data().name || nombre; i.bodega = q.docs[0].data().location || bod; }
            else if (q2 && !q2.empty) { i.id = q2.docs[0].id; i.nombre = q2.docs[0].data().name || nombre; i.bodega = q2.docs[0].data().location || bod; }
            else { i.nuevo = true; i.nombre = nombre; i.bodega = bod; }
        }
        /* v21.230: el mismo producto puede venir en dos líneas (p. ej. dos líneas de una OC con el mismo insumo): se planifica en orden
           sobre el stock que va quedando y se escribe UNA vez por producto con el resultado acumulado (antes un descuento pisaba al otro). */
        const claveIt = (i) => i.nuevo ? 'n:' + bodegaDe(i, b.origen).toLowerCase() + ':' + String(i.nombre || '').toLowerCase().replace(/\s+/g, ' ').trim() : 'i:' + i.id, refPorClave = new Map();
        const refs = items.map(i => ({ i, clave: claveIt(i), ref: refPorClave.get(claveIt(i)) || (refPorClave.set(claveIt(i), i.nuevo ? f.doc(f.collection(db(), 'Insumos')) : f.doc(f.collection(db(), 'Insumos'), i.id)), refPorClave.get(claveIt(i))), hist: f.doc(f.collection(db(), 'Historial_Movimientos')), histC: f.doc(f.collection(db(), 'Historial_Movimientos')) }));
        /* 4.355: asignaciones (ubicaciones) de las fichas que salen; la tx relee cada una y las baja junto con el stock */
        const UA = window.SAR_Ubicar, idsA = UA && UA.idsAsignaciones ? await UA.idsAsignaciones(refs.filter(r => !r.i.nuevo).map(r => r.ref.id)) : {};
        const concIds = refs.filter(r => !r.i.nuevo && !(Array.isArray(r.i.cajas) && r.i.cajas.length)).map(r => r.ref.id);
        const mapaFoliosConc = concIds.length && window.SAR_Bultos && window.SAR_Bultos.buscarFoliosActivosParaConciliar ? await window.SAR_Bultos.buscarFoliosActivosParaConciliar(f, db(), concIds) : {};
        const foliosConc = [...new Set(Object.values(mapaFoliosConc).flat())];
        const resultado = await f.runTransaction(db(), async (tx) => {
            let n = 0, numero = opc.numero || numHist, prest = !opc.numero && b.motivo === 'PRESTAMO';
            if (!numero) { const cs = await tx.get(ctrRef); n = (cs.exists() ? num(cs.data().ultimo) : 0) + 1; numero = numeroActa(anio, n); }
            const actaRef = f.doc(f.collection(db(), 'Actas_Entrega'), numero);
            if (opc.historica) { const h0 = await tx.get(actaRef); if (h0.exists()) throw new Error(`Ya existe el acta histórica ${numero}. Usa otro N°.`); }
            if (opc.numero) { const as0 = await tx.get(actaRef); const c0 = as0.exists() && as0.data().confirmacion; if (!c0 || c0.estado !== 'PENDIENTE' || as0.data().estado !== 'EMITIDA') throw new Error('Esta acta ya no está pendiente de confirmar.');
                /* v21.235: la reserva se toma del acta recién leída (no de la copia en pantalla: otra persona pudo reservarla recién) */
                const fr = as0.data(), lin = fr.reservaStock ? (fr.items || []) : [];
                prest = esPrestamo(fr);   /* 4.338: el motivo se toma del acta recién leída */
                if (prest) { PO(); if (refs.some(r => r.i.nuevo || !r.i.id)) throw new Error('Un préstamo solo lleva productos con stock en el sistema.'); }
                refs.forEach((r, k) => { const li = lin[k]; r.i.reserva = li && li.reserva && num(li.reserva.qty) > 0 && (!li.id || li.id === r.i.id) ? li.reserva : null; }); }
            const snaps = [];
            for (const r of refs) snaps.push(r.i.nuevo ? null : await tx.get(r.ref));
            // Entrega desde una orden de compra (v20.55): se valida y se actualiza lo entregado de cada línea
            let ocSnap = null, ocRef = null, ocLineas = null, autoPend = [];
            if (b.oc) {
                ocRef = f.doc(f.collection(db(), 'Seguimiento_OC'), b.oc.id); ocSnap = await tx.get(ocRef);
                if (!ocSnap.exists()) throw new Error('La orden de compra ya no existe.');
                ocLineas = (ocSnap.data().lineas || []).map(l => ({ ...l, entregado: { ...(l.entregado || {}) } }));
                items.forEach(i => {
                    const l = ocLineas[i.ocI]; if (!l) throw new Error(`${i.nombre}: la línea de la orden no existe.`);
                    const disp = num(l.ingresado && l.ingresado[b.oc.key]) - num(l.entregado[b.oc.key]);
                    if (num(i.cantidad) > disp) throw new Error(`${i.nombre}: solo quedan ${Math.max(0, disp)} u. por entregar de esta orden (alguien más pudo entregar antes). Actualiza la pantalla.`);
                    l.entregado[b.oc.key] = num(l.entregado[b.oc.key]) + num(i.cantidad);
                    i.solicitado = num(l.dist && l.dist[b.oc.key]); i.entregadoTotal = l.entregado[b.oc.key];
                });
                // Lo solicitado que aún no se entrega (no llegó o queda fuera de esta acta) figura como pendiente en el acta
                const yaEn = new Set(items.map(i => i.ocI));
                autoPend = ocLineas.map((l, idx) => ({ idx, l, p: num(l.dist && l.dist[b.oc.key]) - num(l.entregado[b.oc.key]) }))
                    .filter(x => !yaEn.has(x.idx) && x.p > 0).map(x => ({ nombre: String(x.l.descripcion || '').toUpperCase(), cantidad: x.p }));
            }
            /* v21.289: cajas y unidades pistoleadas: se leen ANTES de escribir y bajan en esta misma transacción (cuando el stock sale) */
            const cajasActa = []; refs.forEach(r => (Array.isArray(r.i.cajas) ? r.i.cajas : []).forEach(c => { if (c && c.folio && num(c.qty) > 0) cajasActa.push({ folio: c.folio, qty: num(c.qty) }); }));
            const cajasW = cajasActa.length && window.SAR_Bultos && window.SAR_Bultos.leerCajasTx ? await window.SAR_Bultos.leerCajasTx(tx, f, db(), cajasActa, { ref: numero }) : null;
            const concW = foliosConc.length && window.SAR_Bultos && window.SAR_Bultos.leerCajasConciliacionTx ? await window.SAR_Bultos.leerCajasConciliacionTx(tx, f, db(), foliosConc) : null;
            const asgA = {}; for (const id of Object.keys(idsA)) if (idsA[id].length) asgA[id] = await UA.leerAsignacionesTx(tx, idsA[id]);
            const base = (r) => ({ ...(r.i.codigo ? { codigoMP: String(r.i.codigo) } : {}), name: r.i.nombre, name_lowercase: String(r.i.nombre).toLowerCase(), location: bodegaDe(r.i, b.origen), quantity: 0, batches: [], sobregiro: 0, provisional: true, category: 'Provisional', criticalLimit: 50, isCritical: true, unitPrice: 0, status: 'ACTIVO', createdAt: f.serverTimestamp(), createdBy: usuario });
            const datos = refs.map((r, k) => {
                if (r.i.nuevo) return base(r);
                if (!snaps[k].exists()) throw new Error(`${r.i.nombre} ya no existe en la bodega.`);
                const d = snaps[k].data(), bod = bodegaDe(r.i, b.origen);
                if ((d.location || '') !== bod) throw new Error(`${r.i.nombre} cambió de bodega (se esperaba ${bod}, figura en ${d.location || 'sin bodega'}).`);
                if (d.status === 'CUARENTENA') throw new Error(`${r.i.nombre} está en CUARENTENA.`);
                return d;
            });
            const vivo = new Map(), ultimo = new Map(); refs.forEach((r, k) => ultimo.set(r.clave, k));
            /* v21.235: al confirmar, lo reservado al emitir ya salió del disponible: se cierra la reserva y solo se descuenta lo que faltó reservar */
            if (opc.numero) { const ya = new Set(); refs.forEach((r, k) => { if (r.i.nuevo || !datos[k] || ya.has(r.clave)) return; ya.add(r.clave); const tieneR = !!(datos[k].reservas && num(datos[k].reservas[numero]) > 0), lineaR = refs.some(x => x.clave === r.clave && x.i.reserva);
                if (lineaR && !tieneR) throw new Error(`${r.i.nombre}: no se encontró la reserva del acta ${numero} en el producto (¿se unificó o cerró la bodega?). Revisa el producto antes de confirmar.`);
                if (!lineaR && tieneR) throw new Error(`${r.i.nombre}: el producto tiene stock reservado para ${numero} pero el acta no lo indica. Actualiza la pantalla e intenta de nuevo.`); }); }
            const calc = refs.map((r, k) => {
                const d0 = vivo.get(r.clave) || datos[k];
                const rv = opc.numero && r.i.reserva ? num(r.i.reserva.qty) : 0, resto = num(r.i.cantidad) - rv;
                if (!opc.numero && num(d0.reservado) > 0) {
                    validarReservaActa(d0, num(r.i.cantidad), { operacion: 'entrega directa', nombre: r.i.nombre });
                } else if (opc.numero && resto > 0 && (num(d0.reservado) - rv) > 0) {
                    validarReservaActa(d0, resto, { excluirFolio: opc.numero, operacion: 'confirmar entrega', nombre: r.i.nombre });
                }
                const p = resto > 0 ? planificar({ ...d0, name: datos[k].name }, resto, numero, prefDeItem(r.i))
                    : { usados: [], cuadreUsados: [], batches: lotesDeDoc(d0), quantity: num(d0.quantity), sobregiro: num(d0.sobregiro), sobregiroDetalle: detalleDe(d0), cubiertas: [], faltante: 0, cuadrado: 0 };
                const conRes = rv > 0 || !!(d0._tocaReserva);
                const reservado = Math.max(0, num(d0.reservado) - rv), reservas = rv > 0 ? sinReserva(d0.reservas, numero) : (d0.reservas || {});
                vivo.set(r.clave, { ...d0, quantity: p.quantity, batches: p.batches, sobregiro: p.sobregiro, sobregiroDetalle: p.sobregiroDetalle, reservado, reservas, _tocaReserva: conRes });
                if (datos[k].controlado && p.faltante > 0) throw new Error(`${r.i.nombre} es medicamento controlado: no puede entregarse sin stock en sistema.`);
                if (prest && (p.faltante > 0 || r.i.nuevo)) throw new Error(`${r.i.nombre}: un préstamo solo puede salir con stock en sistema (faltan ${p.faltante} u.).`);
                return { ...p, rv, resto, usadosTot: [...(rv > 0 ? (r.i.reserva.lotes || []) : []), ...p.usados], reservado, reservas, conRes };
            });
            const itemsActa = refs.map((r, k) => {
                const pcIt = Math.floor(num(r.i.porCaja) || num(datos[k].unidadesPorCaja) || 0);
                const cjInf = calcularCajas(r.i.cantidad, pcIt);
                const cajasPist = Array.isArray(r.i.cajas) && r.i.cajas.length ? r.i.cajas.map(c => ({ folio: c.folio, qty: num(c.qty), lote: c.lote || '' })) : null;
                const numCj = cjInf.cajasExactas !== '' ? cjInf.cajasExactas : (cjInf.cajasEnteras > 0 ? cjInf.cajasEnteras : 0);
                return {
                    ...(cajasPist ? { cajas: cajasPist } : {}),
                    ...(numCj > 0 ? { cajasContadas: numCj } : {}),
                    id: r.ref.id,
                    nombre: r.i.nombre,
                    bodega: datos[k].location || bodegaDe(r.i, b.origen),
                    cantidad: num(r.i.cantidad),
                    lotes: calc[k].usadosTot,
                    sinRespaldo: calc[k].faltante,
                    ...(r.i.loteElegido && r.i.loteElegido.batch ? { loteElegido: { batch: String(r.i.loteElegido.batch), expirationDate: String(r.i.loteElegido.expirationDate || '') } } : {}),
                    ...(pcIt > 0 ? { porCaja: pcIt } : {}),
                    ...(cjInf.texto ? { detalleCajas: cjInf.texto } : {}),
                    ...(datos[k].codigoMP || r.i.codigo ? { codigoMP: String(datos[k].codigoMP || r.i.codigo) } : {}),
                    ...(!b.oc && num(r.i.solicitado) > num(r.i.cantidad) ? { solicitado: num(r.i.solicitado), entregadoTotal: num(r.i.cantidad) } : {}),
                    ...(r.i.nuevo ? { provisional: true } : {}),
                    ...(r.i.fisico && normN(r.i.fisico) !== normN(r.i.nombre) ? { entregaFisica: { nombre: String(r.i.fisico).trim().toUpperCase(), ...(codDe(r.i.fisico) ? { codigoMP: codDe(r.i.fisico) } : {}) } } : {}),
                    ...(b.oc ? { ocI: r.i.ocI, solicitado: r.i.solicitado, entregadoTotal: r.i.entregadoTotal } : {}),
                    ...(r.i.distI != null ? { distI: r.distI } : {})
                };
            });
            refs.forEach((r, k) => {
                const d = datos[k], c = calc[k], bod = d.location || bodegaDe(r.i, b.origen);
                const limite = num(d.criticalLimit || d.stock_minimo || 50);
                const prox = c.batches[0];
                const cambios = { ...(r.i.codigoNuevo && r.i.codigo && !d.codigoMP ? { codigoMP: String(r.i.codigo) } : {}), quantity: c.quantity, batches: c.batches, sobregiro: c.sobregiro, sobregiroDetalle: c.sobregiroDetalle, ...(c.conRes ? { reservado: c.reservado, reservas: c.reservas } : {}), isCritical: c.quantity <= limite, ...(prox ? { batch: prox.batch, expirationDate: prox.expirationDate || '' } : {}), updatedAt: f.serverTimestamp() };
                if (ultimo.get(r.clave) === k) { if (r.i.nuevo) tx.set(r.ref, { ...d, ...cambios }); else tx.update(r.ref, cambios); }   // una escritura por producto, con lo acumulado
                const bodMov = String(bod || b.origen || '').trim() || 'Bodega Central';
                const ubicA = asgA[r.ref.id] ? UA.bajarAsignacionesTx(tx, asgA[r.ref.id], c.usadosTot.map(u => ({ lote: u.batch, vence: u.expirationDate, q: num(u.used != null ? u.used : u.qty) })), { op: r.hist.id, ubicacion: r.i.ubicacion }) : [];
                /* 4.325: registro único. Si el adeudado es de esta misma acta va a su centro; si es de otra, a CONSUMO. */
                const colaCu = (c.cuadreUsados || []).map(u => ({ lote: String(u.batch || 'S/L'), vence: u.expirationDate || '', rem: num(u.used) })).filter(u => u.rem > 0);
                let idxCu = 0;
                const lotesCu = (qObj) => {
                    let falta = num(qObj); const resL = [];
                    while (falta > 0 && idxCu < colaCu.length) {
                        const u = colaCu[idxCu], toma = Math.min(falta, u.rem);
                        if (toma > 0) { resL.push({ lote: u.lote, vence: u.vence, q: toma }); u.rem -= toma; falta -= toma; }
                        if (u.rem <= 0) idxCu++;
                    }
                    return resL;
                };
                c.cubiertas.forEach(cu => {
                    const ls = lotesCu(cu.qty);
                    window.SAR_Mov.registrar(tx, { efecto: 'STOCK', insumoId: r.ref.id, bodegaOrigen: bodMov, bodegaDestino: cu.acta === numero ? window.SAR_Mov.centro(b.centro) : 'CONSUMO', documento: numero, insumoName: d.name || r.i.nombre || 'S/N', quantity: num(cu.qty), type: 'CUADRE_SOBREGIRO', delta: -num(cu.qty), user: usuario, document: numero, batch: ls.length === 1 ? ls[0].lote : 'MULTI-LOTE', ...(ls.length ? { lotes: ls } : {}), idInsumoOrigen: r.ref.id, observacion: `Cuadre automático al ${opc.numero ? 'confirmar' : 'emitir'} ${numero}: ${cu.qty} u. del acta ${cu.acta} ya estaban entregadas sin respaldo`, actaId: cu.acta, cuadradoPor: numero });
                });
                /* 4.338: préstamo a otro centro: cada línea deja su pendiente de devolución en esta misma transacción */
                const prId = prest ? PO().crear(tx, { acta: numero, k, centro: b.centro, fecha, bodegaOrigen: bodMov, insumoId: r.ref.id, insumoName: d.name || r.i.nombre, codigoMP: d.codigoMP || r.i.codigo || '', lotes: c.usadosTot, cantidad: num(r.i.cantidad), user: usuario }) : '';
                /* 4.325: registro único. Bodega → CENTRO:<centro>; delta = lo que baja ahora (lo reservado ya bajó; lo sin respaldo baja con el cuadre). */
                window.SAR_Mov.registrar(tx, {
                    ref: r.hist, efecto: 'STOCK', insumoId: r.ref.id, bodegaOrigen: bodMov, bodegaDestino: window.SAR_Mov.centro(b.centro), documento: numero,
                    insumoName: d.name || r.i.nombre || 'S/N', quantity: num(r.i.cantidad), type: prest ? 'PRESTAMO_OTORGADO' : 'ENTREGA_ACTA', ...(prest ? { prestamoId: prId, centro: b.centro.trim(), motivoActa: 'PRESTAMO' } : {}), delta: -(c.resto - num(c.faltante)) || 0, ...(c.rv > 0 ? { reservaPrevia: c.rv } : {}), user: usuario, document: numero,
                    batch: String(c.usadosTot.length === 1 ? c.usadosTot[0].batch : (c.usadosTot.length ? 'MULTI-LOTE' : 'SIN-RESPALDO')), lotes: c.usadosTot, ...(opc.historica ? { fechaDocumento: fecha, historica: true } : {}),
                    idInsumoOrigen: r.ref.id, sinRespaldo: c.faltante, ...(ubicA.length ? { ubicaciones: ubicA } : {}),
                    observacion: `${prest ? `Préstamo a ${b.centro.trim()} (por devolver) · ` : ''}${opc.historica ? 'Acta histórica (anterior al sistema, del ' + fecha + ') ' : (prest ? 'Acta de préstamo ' : 'Acta de entrega ')}${numero}${c.rv > 0 ? ` · ${c.rv} u. ya estaban reservadas desde la emisión` : ''}${c.faltante > 0 ? ` · ${c.faltante} u. sin respaldo en sistema (sobregiro)` : ''}${r.i.nuevo ? ' · insumo provisional' : ''}`, actaId: numero
                });
            });
            if (concW) {
                const demConc = [], vistoDem = new Set();
                refs.forEach((r, k) => {
                    if (r.i.nuevo || (Array.isArray(r.i.cajas) && r.i.cajas.length)) return;
                    const c = calc[k], finD = vivo.get(r.clave) || c;
                    (c.usadosTot || []).forEach(u => {
                        const lt = String((u && u.batch) || 'S/L').trim().toUpperCase() || 'S/L';
                        const dk = `${r.ref.id}|${lt}`;
                        if (vistoDem.has(dk)) return;
                        vistoDem.add(dk);
                        const stockLote = (finD.batches || []).filter(bt => (String(bt.batch || 'S/L').trim().toUpperCase() || 'S/L') === lt).reduce((s, bt) => s + num(bt.quantity), 0);
                        demConc.push({ insumoId: r.ref.id, bodega: bodegaDe(r.i, b.origen), lote: lt, stockFisicoFinal: stockLote + num(finD.reservado) });
                    });
                });
                if (demConc.length) concW(demConc, { ref: numero, motivo: prest ? 'Préstamo por acta' : 'Entrega por acta sin escaneo de bulto' });
            }
            if (!opc.numero && !opc.historica) tx.set(ctrRef, { ultimo: n, anio, updatedAt: f.serverTimestamp() });
            const resBod = resumenBodegas(itemsActa, b.origen);
            const acta = {
                numero, fecha, centro: b.centro.trim(), bodegaOrigen: resBod.texto, ...(resBod.lista.length > 1 ? { bodegasOrigen: resBod.lista } : {}), estado: 'EMITIDA', stockDescontado: true, ...(prest ? { motivo: 'PRESTAMO' } : {}),
                conSobregiro: itemsActa.some(i => i.sinRespaldo > 0),
                items: itemsActa, pendientes: [...b.pendientes.map(p => ({ nombre: p.nombre, cantidad: num(p.cantidad), ...(p.codigoMP ? { codigoMP: String(p.codigoMP) } : {}) })), ...autoPend],
                documentos: b.documentos.map(d => ({ tipo: d.tipo, numero: d.numero, detalle: d.detalle || '' })),
                entrega: { nombre: firma.nombre, cargo: firma.cargo }, recibe: { nombre: (b.recibe && b.recibe.nombre) || '', cargo: (b.recibe && b.recibe.cargo) || '' },
                creadoPor: usuario, creadoEn: f.serverTimestamp(),
                ...(opc.historica ? { historica: true, folioOriginal: String(opc.historica.folio).trim(), confirmacion: { estado: 'CONFIRMADA', fecha, por: usuario, historica: true }, confirmadaEn: f.serverTimestamp() } : {})
            };
            if (b.oc) acta.oc = { id: b.oc.id, numeroOC: b.oc.numeroOC || '', columna: b.oc.key, memo: b.oc.memo || '', cdp: b.oc.cdp || '' };
            if (b.dist && b.dist.id) acta.distribucion = { id: b.dist.id, correlativo: b.dist.correlativo || '', centro: b.dist.centro || '', ci: b.dist.ci == null ? null : b.dist.ci };
            if (opc.numero) tx.update(actaRef, { items: itemsActa, bodegaOrigen: acta.bodegaOrigen, ...(acta.bodegasOrigen ? { bodegasOrigen: acta.bodegasOrigen } : {}), stockDescontado: true, conSobregiro: acta.conSobregiro, confirmacion: { estado: 'CONFIRMADA', fecha: fecha, por: usuario, ...(opc.respaldo ? { respaldo: opc.respaldo } : {}) }, respaldo: opc.respaldo || null, confirmadaEn: f.serverTimestamp() });
            else tx.set(actaRef, acta);
            if (b.oc) {
                tx.update(ocRef, { lineas: ocLineas, actualizadoEn: f.serverTimestamp() });
                tx.set(f.doc(f.collection(db(), 'Seguimiento_OC', b.oc.id, 'Eventos')), { tipo: 'ENTREGA', texto: `Acta ${numero} a ${b.centro.trim()}${b.oc.memo ? ' (memo ' + b.oc.memo + ')' : ''}:\n` + itemsActa.map(i => `- ${i.nombre}: ${i.cantidad} un.`).join('\n'), autor: usuario, fecha: f.serverTimestamp(), columna: b.oc.key, actaId: numero });
            }
            if (cajasW) cajasW();
            return { ...acta, creadoEn: new Date().toISOString() };
        });
        // Productos que no venían de ninguna orden: quedan en el catálogo (nombre + ID) para reconocerlos la próxima vez y asociarlos a una orden
        for (const i of [...items, ...soloPend].filter(x => x.nuevo || x.manual || x.codigoNuevo || x.imagen)) {
            try {
                const cod = String(i.codigo || '').trim(), id = slugC(cod || i.nombre) || 'manual';
                await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), id), { descripcion: i.nombre, descripcion_lower: String(i.nombre).toLowerCase(), codigoMP: cod, insumoName: i.nombre, ...(i.imagen ? { imagen: i.imagen } : {}), ...((i.nuevo || i.manual) ? { sinOrden: true, origen: 'MANUAL', creadoEn: f.serverTimestamp(), creadoPor: usuario } : {}), actualizado: f.serverTimestamp() }, { merge: true });
                catCargado = false;
            } catch (e) { /* el acta ya se emitió */ }
        }
        buscarFotosEnSegundoPlano([...items, ...soloPend]);   // sin esperar: el acta ya quedó emitida
        if (opc && opc.numero) notificarReservas(opc.numero, 'ENTREGA_ACTA');
        return resultado;
    }

    /** Tras emitir: si un producto del acta no tiene foto, la busca (por ID o, si no hay, por su descripción) y la deja "por confirmar" en el catálogo. */
    async function buscarFotosEnSegundoPlano(items) {
        try {
            const IM = window.SAR_Imagenes, f = fs(); if (!IM || !IM.buscarFoto) return;
            const faltan = items.filter(i => !(IM.buscar(i.nombre, i.codigo) || (IM.buscarConCandidata && IM.buscarConCandidata(i.nombre, i.codigo)))).slice(0, 10); if (!faltan.length) return;
            const sn = await f.getDoc(f.doc(f.collection(db(), 'Config_Correo'), 'principal')); const cfg = sn.exists() ? sn.data() : null;
            if (!(cfg && cfg.webhookUrl && cfg.token)) return;
            let n = 0;
            for (const i of faltan) {
                const cod = String(i.codigo || '').trim();
                const r = cod ? await IM.buscarFoto(cod, cfg) : await IM.buscarPorDescripcion(i.nombre, cfg);
                if (!(r && r.archivo)) continue;
                const prev = catalogo.find(c => (cod && String(c.codigoMP || '') === cod) || normN(c.descripcion) === normN(i.nombre));
                await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), prev ? prev.id : (slugC(cod || i.nombre) || 'manual')), { descripcion: i.nombre, descripcion_lower: String(i.nombre).toLowerCase(), codigoMP: cod, imagenMP: r.archivo, fotoEstado: r.origen === 'semilla' ? 'confirmada' : 'por_confirmar', ...(r.titulo ? { fotoTitulo: r.titulo } : {}), actualizado: f.serverTimestamp() }, { merge: true }); n++;
            }
            if (n) { catCargado = false; if (IM.recargar) IM.recargar(); toast('Fotos', `${n} foto(s) encontrada(s) para productos del acta: confírmalas en Catálogo de productos.`, 'info'); }
        } catch (e) { /* la foto es un extra: nunca debe afectar al acta */ }
    }

    /** Anula un acta emitida: devuelve el stock a la bodega de origen de forma atómica e idempotente. */
    async function anular(numero, motivo, usuario) {
        const f = fs();
        const actaRef = f.doc(f.collection(db(), 'Actas_Entrega'), numero);
        /* lo que salió de una recepción ya archivada vuelve a la ficha equivalente de su bodega principal (bodega-recepcion.js) */
        const BR = window.SAR_BodegaRecepcion, cBR = { f, db: db() }, conBR = !!(BR && BR.redirigirFichasArchivadas);
        const a0 = conBR ? await f.getDoc(actaRef) : null;
        const redir = a0 && a0.exists() ? await BR.redirigirFichasArchivadas((a0.data().items || []).map(i => i.id), cBR) : new Map();
        const resTx = await f.runTransaction(db(), async (tx) => {
            const as = await tx.get(actaRef);
            if (!as.exists()) throw new Error('El acta no existe.');
            const a = as.data();
            if (a.estado === 'ANULADA' || a.reservaLiberada) throw new Error('El acta ya estaba anulada.');
            if (a.confirmacion && a.confirmacion.estado === 'PENDIENTE') {   // nunca se entregó: si tenía stock reservado (v21.235), vuelve al disponible
                const conR = a.reservaStock ? (a.items || []).filter(i => i.id && i.reserva && num(i.reserva.qty) > 0) : [];
                const leidos = new Map();
                for (const i of conR) if (!leidos.has(i.id)) { const ref = f.doc(f.collection(db(), 'Insumos'), i.id), sn = await tx.get(ref); leidos.set(i.id, { ref, d: sn.exists() ? sn.data() : null }); }
                const movRefs = conR.map((_, idx) => f.doc(f.collection(db(), 'Historial_Movimientos'), `lib-${numero}-${idx}`));
                const movSnaps = [];
                for (const mr of movRefs) movSnaps.push(await tx.get(mr));
                const vivoL = new Map();
                const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
                conR.forEach((i, idx) => {
                    if (movSnaps[idx] && movSnaps[idx].exists()) return;
                    const e = leidos.get(i.id); if (!e || !e.d) return;   /* el producto ya no existe (se borró): no hay a dónde devolver; el acta igual se elimina */
                    const d = vivoL.get(i.id) || e.d;
                    const cantItem = num(i.reserva.qty), resDoc = Math.max(0, num(d.reservado));
                    const tieneMapa = d.reservas && Object.prototype.hasOwnProperty.call(d.reservas, numero);
                    const resFolio = tieneMapa ? Math.max(0, num(d.reservas[numero])) : cantItem;
                    const cantLiberar = Math.min(cantItem, resDoc, resFolio);
                    if (!(cantLiberar > 0)) return;
                    const lotesOrig = Array.isArray(i.reserva.lotes) && i.reserva.lotes.length
                        ? i.reserva.lotes.map(l => ({ batch: String(l.batch || l.lote || 'S/L'), used: num(l.used != null ? l.used : l.q), expirationDate: String(l.expirationDate || l.vence || ''), ...(num(l.porCaja) > 0 ? { porCaja: num(l.porCaja) } : {}), ...(l.provider ? { provider: l.provider } : {}), ...(l.fechaIngreso ? { fechaIngreso: l.fechaIngreso } : {}), ...(l.oc ? { oc: l.oc } : {}), ...(l.codigoLote ? { codigoLote: l.codigoLote } : {}) }))
                        : [{ batch: 'S/L', used: cantItem, expirationDate: '' }];
                    let lotesRest = lotesOrig;
                    if (cantLiberar < cantItem) {
                        let falta = cantLiberar;
                        lotesRest = [];
                        for (const l of lotesOrig) { if (falta <= 0) break; const u = Math.min(num(l.used), falta); if (u > 0) { lotesRest.push({ ...l, used: u }); falta -= u; } }
                    }
                    const res = restaurarLotes(d, lotesRest);
                    const nuevasRes = { ...(d.reservas || {}) };
                    if (tieneMapa) {
                        const quedaFolio = Math.max(0, num(nuevasRes[numero]) - cantLiberar);
                        if (quedaFolio > 0) nuevasRes[numero] = quedaFolio; else delete nuevasRes[numero];
                    }
                    vivoL.set(i.id, { ...d, quantity: res.quantity, batches: res.batches, reservado: Math.max(0, resDoc - cantLiberar), reservas: nuevasRes });
                    const lotesMov = lotesRest.map(l => ({ lote: String(l.batch || 'S/L'), vence: String(l.expirationDate || ''), q: num(l.used), batch: String(l.batch || 'S/L'), expirationDate: String(l.expirationDate || ''), used: num(l.used) }));
                    /* 4.325 + 4.368: registro único e idempotente (`lib-<acta>-<idx>`). efecto RESERVA: lo reservado vuelve al disponible. */
                    window.SAR_Mov.registrar(tx, { ref: movRefs[idx], type: 'LIBERA_RESERVA', efecto: 'RESERVA', insumoId: i.id, insumoName: d.name || i.nombre || 'S/N', quantity: cantLiberar, delta: cantLiberar, bodegaOrigen: window.SAR_Mov.centro(a.centro), bodegaDestino: String(d.location || i.bodega || a.bodegaOrigen || '').trim() || 'Bodega Central', user: usuario, document: numero, documento: numero, actaId: numero,
                        batch: String(lotesMov.length === 1 ? lotesMov[0].lote : 'MULTI-LOTE'), lotes: lotesMov, idInsumoDestino: i.id, motivo, observacion: `Acta ${numero} eliminada antes de entregarse: vuelve al stock lo reservado. Motivo: ${motivo}` });
                });
                vivoL.forEach((d, id) => {
                    const limite = num(d.criticalLimit || d.stock_minimo || 50);
                    const ord = (d.batches || []).filter(b => num(b.quantity) > 0).sort(cmp);
                    const prox = ord[0] || (d.batches || [])[0];
                    tx.update(leidos.get(id).ref, { quantity: d.quantity, batches: d.batches, reservado: d.reservado, reservas: d.reservas, isCritical: d.quantity <= limite, ...(prox ? { batch: prox.batch || 'S/L', expirationDate: prox.expirationDate || '' } : {}), updatedAt: f.serverTimestamp() });
                });
                tx.update(actaRef, { estado: 'ANULADA', reservaLiberada: true, stockDescontado: false, confirmacion: { ...(a.confirmacion || {}), estado: 'ANULADA' }, anuladaEn: f.serverTimestamp(), anuladaPor: usuario, anulacionMotivo: motivo });
                return { liberada: true, conReserva: conR.length > 0 };
            }
            const refs = a.items.map(i0 => { const rd = redir.get(i0.id); if (rd && rd.error) throw rd.error; return rd && rd.redirigida ? { ...i0, id: rd.id, redirigida: rd } : i0; }).map(i => ({ i, ref: f.doc(f.collection(db(), 'Insumos'), i.id), hist: f.doc(f.collection(db(), 'Historial_Movimientos')) }));
            const snaps = []; for (const r of refs) snaps.push(await tx.get(r.ref));
            if (conBR) for (const [k, r] of refs.entries()) if (snaps[k].exists()) {
                const dx = snaps[k].data(); await BR.exigirBodegaActiva(dx.location || dx.bodegaNombre, { ...cBR, tx, soloRecepcion: true });
                if (r.i.redirigida && (dx.fusionadoEn || dx.status === 'CUARENTENA')) throw new Error(`${r.i.nombre}: su ficha en ${r.i.redirigida.hacia} cambió mientras se anulaba. Vuelve a intentarlo.`);
            }
            let ocRef = null, ocLineas = null;
            if (a.oc && a.oc.id) {                  // devuelve lo entregado a la orden
                ocRef = f.doc(f.collection(db(), 'Seguimiento_OC'), a.oc.id); const os = await tx.get(ocRef);
                if (os.exists()) { ocLineas = (os.data().lineas || []).map(l => ({ ...l, entregado: { ...(l.entregado || {}) } })); a.items.forEach(i => { const l = ocLineas[i.ocI]; if (l) l.entregado[a.oc.columna] = Math.max(0, num(l.entregado[a.oc.columna]) - num(i.cantidad)); }); }
            }
            /* 4.338: acta de préstamo ya entregada: sus pendientes se leen aquí (antes de escribir) y quedan ANULADOS; si ya volvió algo, no se elimina */
            const prest = esPrestamo(a), estP = prest ? await PO().leerDeActa(tx, numero, a.items.length) : [];
            if (prest) PO().anularEnTx({ update() {} }, estP, {});   /* solo valida (sin escribir) antes de la primera escritura */
            const vivoA = new Map(), ultimoA = new Map(); refs.forEach((r, k) => ultimoA.set(r.i.id, k));   /* v21.230: mismo producto en dos líneas: se devuelve acumulado */
            refs.forEach((r, k) => {
                if (!snaps[k].exists()) throw new Error(`${r.i.nombre} ya no existe: no se puede devolver el stock.`);
                const d = vivoA.get(r.i.id) || snaps[k].data(), res = restaurarConSobregiro(d, r.i.lotes, r.i.sinRespaldo, numero);
                vivoA.set(r.i.id, { ...d, quantity: res.quantity, batches: res.batches, sobregiro: res.sobregiro, sobregiroDetalle: res.sobregiroDetalle });
                const limite = num(d.criticalLimit || d.stock_minimo || 50);
                if (ultimoA.get(r.i.id) === k) tx.update(r.ref, { quantity: res.quantity, batches: res.batches, sobregiro: res.sobregiro, sobregiroDetalle: res.sobregiroDetalle, isCritical: res.quantity <= limite, updatedAt: f.serverTimestamp() });
                /* 4.325: registro único. Movimiento inverso de la entrega: CENTRO:<centro> → bodega. */
                window.SAR_Mov.registrar(tx, {
                    ref: r.hist, efecto: 'STOCK', insumoId: r.i.id, bodegaOrigen: window.SAR_Mov.centro(a.centro), bodegaDestino: String(d.location || r.i.bodega || a.bodegaOrigen || '').trim() || 'Bodega Central', documento: numero, motivo,
                    insumoName: d.name || r.i.nombre || 'S/N', quantity: num(r.i.cantidad), type: prest ? 'ANULACION_PRESTAMO' : 'ANULACION_ACTA', ...(prest ? { prestamoId: estP[k] ? estP[k].id : '', centro: a.centro || '', motivoActa: 'PRESTAMO' } : {}), devueltoStock: res.quantity - num(d.quantity), delta: res.quantity - num(d.quantity), user: usuario, document: numero,
                    batch: 'MULTI-LOTE', lotes: r.i.lotes || [], idInsumoDestino: r.i.id, saldoAntes: num(d.quantity), saldoDespues: res.quantity,
                    observacion: `Anulación de acta ${numero}: ${motivo}${r.i.redirigida ? ` (salió de ${r.i.redirigida.desde}, archivada: vuelve a ${r.i.redirigida.hacia})` : ''}`, actaId: numero
                });
            });
            if (ocLineas) {
                tx.update(ocRef, { lineas: ocLineas, actualizadoEn: f.serverTimestamp() });
                tx.set(f.doc(f.collection(db(), 'Seguimiento_OC', a.oc.id, 'Eventos')), { tipo: 'ANULACION_ENTREGA', texto: `Acta ${numero} anulada: lo entregado vuelve a quedar pendiente. Motivo: ${motivo}`, autor: usuario, fecha: f.serverTimestamp(), columna: a.oc.columna, actaId: numero });
            }
            if (prest) PO().anularEnTx(tx, estP, { motivo, user: usuario });
            tx.update(actaRef, { estado: 'ANULADA', stockDescontado: false, anuladaEn: f.serverTimestamp(), anuladaPor: usuario, anulacionMotivo: motivo });
            return { liberada: false };
        });
        if (resTx && resTx.liberada) notificarReservas(numero, 'LIBERA_RESERVA');
        return resTx;
    }

    // ---------------------------------------------------------------
    // Descarga
    // ---------------------------------------------------------------
    function cargarPDFLib() {
        if (window.PDFLib) return Promise.resolve(window.PDFLib);
        if (!pdfLibPromesa) pdfLibPromesa = new Promise((ok, mal) => {
            const s = document.createElement('script'); s.src = PDFLIB_URL; s.onload = () => ok(window.PDFLib);
            s.onerror = () => { pdfLibPromesa = null; mal(new Error('No se pudo cargar el generador de PDF (revisa tu conexión).')); };
            document.head.appendChild(s);
        });
        return pdfLibPromesa;
    }
    function cargarLogo() {
        if (!logoPromesa) logoPromesa = fetch('assets/logo-acta.png').then(r => { if (!r.ok) throw new Error('logo'); return r.arrayBuffer(); }).then(b => new Uint8Array(b)).catch(() => { logoPromesa = null; return null; });
        return logoPromesa;
    }
    function bajar(bytes, nombre, mime) {
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
    }
    async function descargar(acta, formato, opc) {
        const D = window.SAR_ActaDoc; if (!D) throw new Error('Módulo de documentos no cargado.');
        const logoBytes = await cargarLogo();
        if (formato === 'pdf') {
            const PDFLib = await cargarPDFLib();
            const bytes = await D.generarPDF(acta, { PDFLib, logoBytes });
            if (!(opc && opc.sinBajar)) bajar(bytes, D.nombreArchivo(acta, 'pdf'), 'application/pdf');
            return { bytes, nombre: D.nombreArchivo(acta, 'pdf') };
        } else {
            bajar(D.generarDOCX(acta, { logoBytes }), D.nombreArchivo(acta, 'docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        }
    }
    const actaParaDoc = (a) => ({
        ...a,
        items: (a.items || []).map(i => ({
            nombre: i.nombre,
            cantidad: i.cantidad,
            solicitado: i.solicitado,
            entregadoTotal: i.entregadoTotal,
            ...(Array.isArray(i.lotes) && i.lotes.length ? { lotes: i.lotes } : (i.reserva && Array.isArray(i.reserva.lotes) && i.reserva.lotes.length ? { lotes: i.reserva.lotes } : {})),
            ...(i.loteElegido ? { loteElegido: i.loteElegido } : {}),
            ...(num(i.porCaja) > 0 ? { porCaja: Math.floor(num(i.porCaja)) } : {}),
            ...(!Array.isArray(i.cajas) && num(i.cajas) > 0 ? { cajas: Math.floor(num(i.cajas)) } : (num(i.cajasContadas) > 0 ? { cajas: Math.floor(num(i.cajasContadas)) } : {})),
            ...(i.detalleCajas ? { detalleCajas: i.detalleCajas } : {})
        }))
    });

    // ---------------------------------------------------------------
    // Interfaz · Lotes y cajas en Actas de entrega (v21.281)
    // ---------------------------------------------------------------
    const root = () => document.getElementById('act-root');
    let tab = 'emitir';
    let editLoteIdx = null;   // índice del ítem del borrador cuyo editor de lote/cajas está abierto
    const TABS = [['emitir', 'ph-file-plus', 'Emitir acta'], ['emitidas', 'ph-files', 'Actas emitidas'], ['centros', 'ph-buildings', 'Histórico por centro'], ['prestamos', 'ph-handshake', 'Préstamos otorgados']];
    const pdLote = (v) => { try { return window.SAR_Utils && window.SAR_Utils.parseDate ? window.SAR_Utils.parseDate(v) : null; } catch (e) { return null; } };
    const fmtFechaLote = (v) => { const d = pdLote(v); if (d && !isNaN(d)) return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`; const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(String(v || '')); return m ? (m[3] ? `${m[3]}-${m[2]}-${m[1]}` : `${m[2]}-${m[1]}`) : ''; };
    const fechaISOLote = (v) => { const d = pdLote(v); if (d && !isNaN(d)) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? `${m[1]}-${m[2]}-${m[3]}` : ''; };
    const claveLoteOpt = (b) => `${normLoteKey(b && b.batch)}|${String((b && b.expirationDate) || '').trim()}`;
    const sugerirPorCajaActa = (nombre, stockDoc) => {
        const u0 = Math.floor(num(stockDoc && stockDoc.unidadesPorCaja));
        if (u0 > 0) return u0;
        return (window.SAR_Bultos && window.SAR_Bultos.sugerirPorCaja) ? window.SAR_Bultos.sugerirPorCaja(nombre || '') : 0;
    };
    function lotesDisponiblesDe(item) {
        const sLive = item && item.id ? stock.find(x => x.id === item.id) : null;
        const raw = (sLive && Array.isArray(sLive.batches) && sLive.batches.length)
            ? sLive.batches
            : (Array.isArray(item && item.lotesDisponibles) ? item.lotesDisponibles : []);
        const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
        return raw.filter(b => num(b.quantity) > 0).map(b => ({ batch: b.batch || 'S/L', quantity: num(b.quantity), expirationDate: b.expirationDate || '', ...(num(b.porCaja) > 0 ? { porCaja: Math.floor(num(b.porCaja)) } : {}) })).sort(cmp);
    }
    function armarMetaStockItem(s, c) {
        const lotesDisp = (Array.isArray(s && s.batches) ? s.batches : []).filter(b => num(b.quantity) > 0).map(b => ({ batch: b.batch || 'S/L', quantity: num(b.quantity), expirationDate: b.expirationDate || '', ...(num(b.porCaja) > 0 ? { porCaja: Math.floor(num(b.porCaja)) } : {}) }));
        const primero = lotesDisp[0] || null;
        const porCaja = Math.floor(num(primero && primero.porCaja) || num(s && s.unidadesPorCaja) || sugerirPorCajaActa(s && s.name, s) || 0);
        const cj = calcularCajas(c, porCaja);
        return {
            lotesDisponibles: lotesDisp,
            ...(primero ? { loteElegido: { batch: primero.batch, expirationDate: primero.expirationDate || '' } } : {}),
            ...(porCaja > 0 ? { porCaja } : {}),
            ...(cj.cajasExactas !== '' ? { cajasContadas: cj.cajasExactas } : {})
        };
    }
    /** Guarda la corrección de lote, vencimiento y unidades/caja directamente en Firestore (Insumos + Historial_Movimientos en una transacción). */
    async function guardarEdicionLoteEnStock(item, loteOriginalKey, nuevoLote, nuevoVence, nuevoPorCaja) {
        if (!item || !item.id) throw new Error('Solo los productos con registro en inventario pueden editar su lote.');
        const f = fs(), insRef = f.doc(f.collection(db(), 'Insumos'), item.id);
        const histRef = f.doc(f.collection(db(), 'Historial_Movimientos'));
        const origKey = normLoteKey(loteOriginalKey && loteOriginalKey.batch);
        const origVence = String((loteOriginalKey && loteOriginalKey.expirationDate) || '').trim();
        const nomLote = normLoteKey(nuevoLote);
        const venceLimpio = String(nuevoVence || '').trim();
        const pc = Math.max(0, Math.floor(num(nuevoPorCaja)));
        const usuario = usuarioEmail();
        let batchesFinales = [];
        await f.runTransaction(db(), async (tx) => {
            const sn = await tx.get(insRef);
            if (!sn.exists()) throw new Error('El producto ya no existe en inventario.');
            const d = sn.data();
            const bs = lotesDeDoc(d).map(b => ({ ...b }));
            let tocado = false;
            bs.forEach(b => {
                const matchNom = normLoteKey(b.batch) === origKey;
                const matchVen = !origVence || String(b.expirationDate || '').trim() === origVence;
                if (matchNom && matchVen) {
                    b.batch = nomLote;
                    b.expirationDate = venceLimpio;
                    if (pc > 0) b.porCaja = pc; else delete b.porCaja;
                    tocado = true;
                }
            });
            if (!tocado && bs.length === 1) {
                bs[0].batch = nomLote;
                bs[0].expirationDate = venceLimpio;
                if (pc > 0) bs[0].porCaja = pc; else delete bs[0].porCaja;
            }
            const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0;
            const ord = bs.slice().sort(cmp), primero = ord[0];
            const conUc = bs.find(b => num(b.porCaja) > 0);
            batchesFinales = bs;
            tx.update(insRef, {
                batches: bs,
                ...(primero ? { batch: primero.batch, expirationDate: primero.expirationDate || '' } : {}),
                ...(conUc ? { unidadesPorCaja: Math.floor(num(conUc.porCaja)) } : (pc === 0 && num(d.unidadesPorCaja) > 0 ? { unidadesPorCaja: 0 } : {})),
                updatedAt: f.serverTimestamp()
            });
            const bodEd = String(d.location || item.bodega || '').trim() || 'Bodega Central';
            window.SAR_Mov.registrar(tx, {
                ref: histRef,
                type: 'REASIGNA_LOTE',
                efecto: 'INFO',
                delta: 0,
                quantity: 0,
                insumoId: item.id,
                insumoName: d.name || item.nombre || 'S/N',
                bodegaOrigen: bodEd,
                bodegaDestino: bodEd,
                user: usuario,
                document: 'EDICION-LOTE',
                batch: String(nomLote || 'S/L'),
                loteAntes: String(origKey || 'S/L'),
                loteDespues: String(nomLote || 'S/L'),
                venceAntes: origVence,
                venceDespues: venceLimpio,
                ...(pc > 0 ? { porCaja: pc } : {}),
                idInsumoOrigen: item.id,
                observacion: `Corrección de lote/cajas desde Actas de entrega: ${origKey} -> ${nomLote}${venceLimpio ? ' (vence ' + venceLimpio + ')' : ''}${pc > 0 ? ' · ' + pc + ' u./caja' : ''}`
            });
        });
        item.lotesDisponibles = batchesFinales.filter(b => num(b.quantity) > 0);
        item.loteElegido = { batch: nomLote, expirationDate: venceLimpio };
        item.porCaja = pc;
        const sLive = stock.find(x => x.id === item.id);
        if (sLive) { sLive.batches = batchesFinales; if (pc > 0) sLive.unidadesPorCaja = pc; }
        guardarBorrador();
    }

    function pintar() {
        const r = root(); if (!r) return;
        if (modalCierre) modalCierre();
        const q = busqueda.trim().toLowerCase();
        const lista = stock.filter(s => !q || s.name.toLowerCase().includes(q) || String(s.codigo || '').includes(q)).slice(0, 80);
        const yaEsta = (id) => borrador.items.some(i => i.id === id);
        // Productos del catálogo (p. ej. ingresados a mano antes) que no están en el stock de esta bodega: también aparecen al buscar
        const enCat = (!borrador.origen || q.length < 2) ? [] : (() => {
            const vistos = new Set(stock.map(x => normN(x.name))), codS = new Set(stock.map(x => String(x.codigo || '')).filter(Boolean)), out = [];
            catalogo.forEach((c, ci) => {
                const nom = String(c.descripcion || c.insumoName || '').toUpperCase(), cod = c.codigoMP ? String(c.codigoMP) : '', nn = normN(nom);
                if (!nom || vistos.has(nn) || (cod && codS.has(cod))) return;
                if (!(nom.toLowerCase().includes(q) || cod.includes(q))) return;
                vistos.add(nn); out.push({ ci, nombre: nom, codigo: cod, imagen: c.imagen || '', derivado: c.derivado || '' });
            });
            global.forEach(g => { if (vistos.has(g.n) || g.bodega === String(borrador.origen || '').trim() || !(g.nombre.toLowerCase().includes(q) || g.cod.includes(q))) return; vistos.add(g.n); out.push({ ci: -1, gi: out.length, nombre: String(g.nombre).toUpperCase(), codigo: g.cod, imagen: '', derivado: '' }); });   /* v21.229: también lo que está en otras bodegas */
            return out.slice(0, 20);
        })();
        const yaCat = (x) => { const o = enOtras(x.nombre, x.codigo, borrador.origen), bodObj = o.length ? o[0].bodega : borrador.origen; return borrador.items.some(i => bodegaDe(i, borrador.origen) === bodObj && (normN(i.nombre) === normN(x.nombre) || (x.codigo && i.codigo === x.codigo))); };
        const esCero = (i) => num(i.cantidad) === 0 && num(i.solicitado) > 0;   // no se entrega nada: queda pendiente del centro
        const pares = borrador.items.map((i, k) => [i, k]);
        const entregan = pares.filter(([i]) => !esCero(i)), enCero = pares.filter(([i]) => esCero(i));
        const resBodBorr = resumenBodegas(borrador.items, borrador.origen);
        const bodConteo = (() => { const m = new Map(); entregan.forEach(([i]) => { const b = bodegaDe(i, borrador.origen); if (b) m.set(b, (m.get(b) || 0) + 1); }); return [...m.entries()]; })();
        const chipsLotesStock = (s) => {
            const ls = (Array.isArray(s.batches) ? s.batches : []).filter(b => num(b.quantity) > 0);
            if (!ls.length) return '';
            return `<div class="act-lotes-chips">${ls.slice(0, 4).map(b => {
                const cj = calcularCajas(b.quantity, b.porCaja || s.unidadesPorCaja);
                return `<span class="act-lote-chip"><b>${esc(b.batch || 'S/L')}</b> · ${num(b.quantity)} u.${cj.texto ? ' (' + esc(cj.texto) + ')' : ''}${b.expirationDate && fmtFechaLote(b.expirationDate) ? ' · vence ' + esc(fmtFechaLote(b.expirationDate)) : ''}</span>`;
            }).join('')}${ls.length > 4 ? `<span class="act-lote-chip">+${num(ls.length - 4)} lotes</span>` : ''}</div>`;
        };
        const filaItem = (i, k) => {
            const bod = bodegaDe(i, borrador.origen);
            const lotesDisp = lotesDisponiblesDe(i);
            const claveSel = i.loteElegido && i.loteElegido.batch ? claveLoteOpt(i.loteElegido) : '';
            const loteAct = claveSel ? (lotesDisp.find(b => claveLoteOpt(b) === claveSel) || lotesDisp.find(b => normLoteKey(b.batch) === normLoteKey(i.loteElegido.batch))) : (lotesDisp[0] || null);
            const pcSug = Math.floor(num(i.porCaja) || num(loteAct && loteAct.porCaja) || sugerirPorCajaActa(i.nombre, null) || 0);
            const cjCalc = calcularCajas(i.cantidad, pcSug);
            const edAbierto = editLoteIdx === k;
            const excedeLote = loteAct && claveSel && num(i.cantidad) > num(loteAct.quantity);
            const pistTxt = Array.isArray(i.cajas) && i.cajas.length ? `<small class="act-hint act-pist"> · pistoleado: ${esc(i.cajas.map(c => c.folio + ' (' + num(c.qty) + ')').join(', '))}</small>` : '';
            const movTxt = `Moviendo: <b>${claveSel ? 'Lote ' + esc(i.loteElegido.batch) : (loteAct ? 'Auto FEFO (' + esc(loteAct.batch) + ')' : 'Sin lote')}</b> · <b>${num(i.cantidad)} u.</b>${cjCalc.texto ? ` · <b>${esc(cjCalc.texto)}</b>` : ''}`;
            return `<div class="act-fila act-fila--det"><div class="act-fn">${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(i.nombre, { codigo: i.codigo }) : ''}${esc(i.nombre)}${pistTxt}${i.manual ? ' <small>(manual · provisional)</small>' : ''}<small>${bod ? `<span class="act-bod-tag">${esc(bod)}</span>${window.SAR_BodegaRecepcion ? window.SAR_BodegaRecepcion.badgeHtml(bod, { corto: true }) : ''} ` : ''}${i.codigo ? '<b>ID ' + esc(i.codigo) + '</b> · ' : (i.manual ? '' : `<input class="act-cod" data-k="${num(k)}" inputmode="numeric" placeholder="Sin ID: escríbelo aquí (opcional)" aria-label="ID de Mercado Público"> `)}Disponible: ${num(i.stock)}${num(i.solicitado) > num(i.cantidad) ? ` · pedido ${num(i.solicitado)} · <b>pendiente ${num(i.solicitado) - num(i.cantidad)}</b>` : ''}${num(i.cantidad) > num(i.stock) ? ` · <span class="act-sin">sin respaldo: ${num(i.cantidad) - num(i.stock)}</span>` : ''}${num(i.cantidad) > num(i.stock) ? (() => { const o = enOtras(i.nombre, i.codigo, bod); return o.length ? '<br>' + otrasHTML(o, k) : ''; })() : ''}</small>
                <div class="act-lote-bar">
                  <label class="act-lote-lbl"><span>Lote a mover (${num(lotesDisp.length)} disp.)</span>
                    <select class="act-lote-sel" data-k="${num(k)}" aria-label="Elegir lote a mover de ${esc(i.nombre)}">
                      <option value="">Automático (FEFO · vence primero)</option>
                      ${lotesDisp.map(b => {
                        const cl = claveLoteOpt(b), cjB = calcularCajas(b.quantity, b.porCaja || pcSug);
                        return `<option value="${esc(cl)}"${cl === claveSel ? ' selected' : ''}>${esc(b.batch)} · ${num(b.quantity)} u.${cjB.texto ? ' (' + esc(cjB.texto) + ')' : ''}${b.expirationDate && fmtFechaLote(b.expirationDate) ? ' · vence ' + esc(fmtFechaLote(b.expirationDate)) : ''}</option>`;
                      }).join('')}
                    </select>
                  </label>
                  ${i.id ? `<button type="button" class="btn btn-outline btn-sm act-edl-btn" data-k="${num(k)}">${edAbierto ? 'Cerrar editor' : 'Editar lote / cajas'}</button>` : ''}
                </div>
                ${edAbierto && i.id ? `<div class="act-edl-box" data-k="${num(k)}">
                  <small class="act-edl-h">Editar lote en inventario (${esc(bod)}) — se guarda con auditoría sin cambiar stock:</small>
                  <div class="act-edl-grid">
                    <label><span>Lote</span><input type="text" class="form-control act-edl-b" value="${esc((loteAct && loteAct.batch) || (i.loteElegido && i.loteElegido.batch) || 'S/L')}" placeholder="Ej: 4600002756"></label>
                    <label><span>Vencimiento</span><input type="date" class="form-control act-edl-v" value="${esc(fechaISOLote((loteAct && loteAct.expirationDate) || (i.loteElegido && i.loteElegido.expirationDate) || ''))}"></label>
                    <label><span>U. por caja</span><input type="number" min="0" step="1" inputmode="numeric" class="form-control act-edl-uc" value="${pcSug > 0 ? num(pcSug) : ''}" placeholder="Ej: 100"></label>
                  </div>
                  <div class="act-edl-acc"><button type="button" class="btn btn-primary btn-sm act-edl-save" data-k="${num(k)}">Guardar lote y cajas</button><button type="button" class="btn btn-outline btn-sm act-edl-cancel" data-k="${num(k)}">Cancelar</button></div>
                </div>` : ''}
                <div class="act-mov-cajas">
                  <label class="act-mc-f"><span>Cajas</span><input type="number" min="0" step="1" inputmode="numeric" value="${cjCalc.cajasExactas === '' ? '' : num(cjCalc.cajasExactas)}" placeholder="${cjCalc.cajasEnteras > 0 ? num(cjCalc.cajasEnteras) + '+' + num(cjCalc.sueltas) : 'Cajas'}" class="act-qty act-cj-edit" data-k="${num(k)}" aria-label="Cantidad de cajas a mover"></label>
                  <label class="act-mc-f"><span>U./caja</span><input type="number" min="0" step="1" inputmode="numeric" value="${pcSug > 0 ? num(pcSug) : ''}" placeholder="U/caja" class="act-qty act-uc-edit" data-k="${num(k)}" aria-label="Unidades por caja"></label>
                  <label class="act-mc-f"><span>Unidades</span><input type="number" min="0" value="${num(i.cantidad)}" class="act-qty act-edit" data-k="${num(k)}" aria-label="Cantidad a entregar en unidades"></label>
                  <label class="act-mc-f"><span>Pedido</span><input type="number" min="0" value="${num(i.solicitado) > num(i.cantidad) ? num(i.solicitado) : ''}" class="act-qty act-sedit" data-k="${num(k)}" placeholder="Opcional" aria-label="Cantidad pedida"></label>
                  <button type="button" class="btn btn-outline act-del" data-k="${num(k)}" aria-label="Quitar">✕</button>
                </div>
                <div class="act-mov-res">${movTxt /* guardian-ok: movTxt escapado con esc() y num() */}${excedeLote ? ` · <span class="act-sin">este lote tiene ${num(loteAct.quantity)} u.; las ${num(i.cantidad) - num(loteAct.quantity)} u. restantes saldrán por FEFO</span>` : ''}</div>
                ${fotoDe(i, k)}<small class="act-fis-w"><input class="act-fis" data-k="${num(k)}" list="act-fisl" value="${esc(i.fisico || '')}" placeholder="¿Entregas físicamente otro similar? Escríbelo (solo interno, no sale en el acta)" aria-label="Producto que se entrega físicamente"></small></div></div>`;
        };
        const errores = validarBorrador(borrador);
        r.innerHTML = `
        <div class="page-header mb-24"><div class="page-title"><h2>Actas de entrega</h2>
            <p>Arma el acta sumando productos de una o varias bodegas. Al emitirla queda con su número; el stock sale de cada bodega al subir el acta firmada.</p></div>
</div>
        <nav class="act-tabs" role="tablist" aria-label="Secciones de actas de entrega"${tab === 'seguimiento' ? ' hidden' : ''}>${TABS.map(t => `<button type="button" role="tab" class="act-tab${t[0] === tab ? ' active' : ''}" data-tab="${t[0]}" aria-selected="${t[0] === tab}"><i class="ph-bold ${t[1]}"></i><span>${t[2]}</span>${t[0] === 'emitidas' ? `<em>${historial.length}</em>` : ''}${t[0] === 'prestamos' && window.SAR_PrestamosOtorgados && window.SAR_PrestamosOtorgados.cuantos() ? `<em>${num(window.SAR_PrestamosOtorgados.cuantos())}</em>` : ''}</button>`).join('')}</nav>${'' /* guardian-ok: TABS son constantes del código; el contador pasa por num() */}
        <div data-act-tab="emitir"${tab === 'emitir' ? '' : ' hidden'}>
        <div id="act-dist-host" class="act-dist-host"></div>
        <div class="act-grid">
          <div class="act-col">
            <h3 class="act-h">1 · Stock disponible</h3>
            <label class="act-l">Bodega a consultar <small style="font-weight:400;color:var(--text-muted);">(puedes cambiar de bodega para agregar productos de varias a la misma acta)</small>
              <select id="act-origen"><option value="">— elegir —</option>${bodegas.map(b => `<option value="${esc(b.name)}"${b.name === borrador.origen ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
            ${borrador.origen && window.SAR_BodegaRecepcion ? window.SAR_BodegaRecepcion.bannerHtml(borrador.origen, { contexto: 'Despacho por acta', compacto: true, conAccionConsolidar: false }) : ''}<!-- guardian-ok: bannerHtml escapado en SAR_BodegaRecepcion -->
            ${borrador.autoOrigen && borrador.autoOrigen.bodega === borrador.origen ? `<div class="act-auto" role="status"><i class="ph-bold ph-arrows-left-right" aria-hidden="true"></i><span>Origen elegido automáticamente: <b>${esc(borrador.origen)}</b> tiene el stock de ${esc(borrador.autoOrigen.producto)}.</span><span class="act-auto-b"><button type="button" class="btn btn-outline btn-sm act-auto-ok">Correcto</button>${borrador.autoOrigen.previa ? `<button type="button" class="btn btn-outline btn-sm act-auto-volver" data-volver="${esc(borrador.autoOrigen.previa)}">Volver a ${esc(borrador.autoOrigen.previa)}</button>` : ''}</span></div>` : ''}
            ${borrador.origen ? '<div id="act-lector"></div>' : ''}
            <input id="act-buscar" type="search" placeholder="Buscar por nombre o ID del producto…" value="${esc(busqueda)}" autocomplete="off">
            <details class="act-det act-manual"${(manualAbierto || borrador.items.some(i => i.manual)) ? ' open' : ''}><summary>¿No está en el sistema? Ingreso manual</summary>
              <p class="act-hint">Se asume que lo tienes físicamente. Queda como insumo provisional y como <b>sobregiro</b> (saldo contable negativo) hasta que ingrese la OC/SDC y se cuadre.</p>
              <div class="act-fila act-docs"><input id="act-mn" list="act-mnl" placeholder="Nombre del insumo" autocomplete="off"><datalist id="act-mnl">${catalogo.slice(0, 1500).map(c => `<option value="${esc(String(c.descripcion || c.insumoName || '').toUpperCase())}">`).join('')}</datalist><input id="act-mid" inputmode="numeric" placeholder="ID del producto (Mercado Público)" autocomplete="off"></div>
              <div class="act-fila act-docs act-mfoto"><label class="btn btn-outline btn-sm"><i class="ph-bold ph-camera"></i> Cargar foto del producto (opcional)<input type="file" accept="image/*,.webp,.jpg,.jpeg,.png,.gif,.bmp,.avif" id="act-mimg" hidden></label><span id="act-mimg-v">${vistaMImg()}</span></div>
              <div class="act-fila act-docs"><input id="act-ms" type="number" min="0" class="act-qty" placeholder="Pedido" aria-label="Cantidad pedida (opcional)"><input id="act-mq" type="number" min="0" value="1" class="act-qty" aria-label="Cantidad a entregar"><button type="button" class="btn btn-outline" id="act-madd">Agregar</button></div>
              <p class="act-hint">Pedido = lo solicitado en total (opcional); el segundo número es lo que entregas ahora. Lo que falte queda como pendiente en el acta; si no tienes nada para entregar, pon 0 y el pedido: todo queda pendiente para el centro. El nombre y el ID quedan guardados en el catálogo.</p>
              <label class="act-l act-chk"><input type="checkbox" id="act-mc"> Es medicamento controlado (no se permite sin stock)</label></details>
            ${(() => { const d = window.SAR_Unificar && borrador.origen ? window.SAR_Unificar.detectar(stock.map(s => ({ id: s.id, data: { name: s.name, codigoMP: /^\d{5,}$/.test(String(s.codigo || '')) ? s.codigo : '' } }))) : []; return d.length ? `<div class="act-aviso-dup"><span>Hay <b>${d.length}</b> producto${d.length === 1 ? '' : 's'} repetido${d.length === 1 ? '' : 's'} en esta bodega.</span> <button type="button" class="btn btn-outline btn-sm" data-unificar-bodega="${esc(borrador.origen)}">Unificar repetidos</button></div>` : ''; })()}
            <div class="act-stock">${!borrador.origen ? '<p class="act-hint">Elige una bodega para ver su stock.</p>' : !lista.length ? '<p class="act-hint">Sin resultados. Si no está en el sistema, agrégalo a mano abajo.</p>' : lista.map(s => `
              <div class="act-fila${yaEsta(s.id) ? ' act-ya' : ''}"><div class="act-fn">${/* guardian-ok: thumb y chipsLotesStock devuelven HTML escapado con esc() */ window.SAR_Imagenes ? window.SAR_Imagenes.thumb(s.name, { codigo: s.codigo }) : ''}${esc(s.name)}${s.controlado ? ' <small>(controlado)</small>' : ''}${s.provisional ? ' <small>(provisional)</small>' : ''}<small>${s.codigo ? '<b>ID ' + esc(s.codigo) + '</b> · ' : '<span class="act-sin">sin ID</span> · '}${s.disp > 0 ? 'Disponible: ' + num(s.disp) + (s.reserv > 0 ? ' · reservado en actas por confirmar: ' + num(s.reserv) : '') : '<span class="act-sin">Sin stock en sistema</span>'}${s.sobregiro > 0 ? ' · sobregiro: ' + num(s.sobregiro) : ''}</small>${chipsLotesStock(s)}</div>
                ${yaEsta(s.id) ? '<span class="act-chip">agregado</span>' : `<input type="number" min="0" class="act-qty" data-sid="${esc(s.id)}" placeholder="Pedido" aria-label="Cantidad pedida (opcional)"><input type="number" min="1" value="1" class="act-qty" data-qid="${esc(s.id)}" aria-label="Cantidad a entregar"><button type="button" class="btn btn-outline act-add" data-id="${esc(s.id)}">Agregar</button>`}</div>`).join('')}
              ${enCat.length ? '<p class="act-hint"><b>Sin stock en esta bodega</b> (del catálogo, registrados antes o en otras bodegas). Si está en otra bodega, al agregarlo se toma automáticamente desde esa bodega sin alterar los demás productos del acta; si no hay en ninguna, queda como manual · provisional (deuda):</p>' + enCat.map(x => `
              <div class="act-fila${yaCat(x) ? ' act-ya' : ''}"><div class="act-fn">${/* guardian-ok: thumb y otrasHTML devuelven HTML escapado con esc() */ window.SAR_Imagenes ? window.SAR_Imagenes.thumb(x.nombre, { codigo: x.codigo }) : ''}${esc(x.nombre)} <small>(${x.derivado ? 'registrado en ' + esc(x.derivado) : 'catálogo'})</small><small>${x.codigo ? '<b>ID ' + esc(x.codigo) + '</b>' : '<span class="act-sin">sin ID</span>'} · <span class="act-sin">Sin stock en esta bodega</span>${(() => { const o = enOtras(x.nombre, x.codigo, borrador.origen); return o.length ? '<br>' + otrasHTML(o) : ''; })()}</small></div>
                ${yaCat(x) ? '<span class="act-chip">agregado</span>' : (() => { const k = x.ci < 0 ? 'g' + x.gi : x.ci, dat = x.ci < 0 ? `data-gi="${x.gi}" data-gn="${esc(x.nombre)}" data-gc="${esc(x.codigo)}"` : `data-ci="${x.ci}"`; return `<input type="number" min="0" class="act-qty" data-csid="${k}" placeholder="Pedido" aria-label="Cantidad pedida (opcional)"><input type="number" min="0" value="1" class="act-qty" data-cqid="${k}" aria-label="Cantidad a entregar"><button type="button" class="btn btn-outline act-addcat" ${dat}>Agregar</button>`; })()}</div>`).join('') : ''}
              ${stock.filter(s => !q || s.name.toLowerCase().includes(q) || String(s.codigo || '').includes(q)).length > 80 ? '<p class="act-hint">Hay más resultados: afina la búsqueda.</p>' : ''}</div>
          </div>
          <div class="act-col">
            <h3 class="act-h">2 · Acta</h3>
            ${(() => { const pr = borrador.motivo === 'PRESTAMO', bloq = !!(borrador.oc || (borrador.dist && borrador.dist.id)); return `<fieldset class="act-motivo"><legend class="act-l">Motivo</legend>
              <label class="act-mot${pr ? '' : ' on'}"><input type="radio" name="act-motivo" value=""${pr ? '' : ' checked'}><span><b>Entrega</b><small>Sale del SAR y cuenta como consumo del centro</small></span></label>
              <label class="act-mot${pr ? ' on' : ''}${bloq ? ' act-mot-off' : ''}"${bloq ? ' title="Un acta que sale de una orden de compra o de una distribución no puede ser préstamo"' : ''}><input type="radio" name="act-motivo" value="PRESTAMO"${pr ? ' checked' : ''}${bloq ? ' disabled' : ''}><span><b>Préstamo a otro centro</b><small>Cada producto queda pendiente de devolución; no es consumo</small></span></label></fieldset>
              ${pr ? '<p class="act-hint act-mot-nota">Préstamo: solo productos con stock en sistema y sin pendientes de entrega. Al confirmar la entrega (acta firmada) cada línea queda <b>por devolver</b> en «Préstamos otorgados»; la devolución se registra en Ingresos sin OC.</p>' : ''}`; })()}
            <label class="act-l">${borrador.motivo === 'PRESTAMO' ? 'Centro al que se presta (obligatorio)' : 'Centro al que se entrega'}
              <input id="act-centro" list="act-centros" value="${esc(borrador.centro)}" placeholder="Ej: Pomaire"><datalist id="act-fisl">${stock.slice(0, 400).map(x => `<option value="${esc(x.name)}">`).join('')}</datalist><datalist id="act-centros">${listaCentros().map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
              <div class="act-centro-acc"><button type="button" class="btn btn-outline btn-sm" id="act-centro-add">+ Guardar este centro en la lista</button>${String(borrador.centro || '').trim() ? `<button type="button" class="btn btn-outline btn-sm" id="act-centro-hist"><i class="ph-bold ph-clock-counter-clockwise"></i> Ver histórico de este centro</button>` : ''}</div>
            <h4 class="act-h4">Productos entregados (${entregan.length})</h4>
            ${bodConteo.length > 1 ? `<div class="act-auto" role="status"><i class="ph-bold ph-warehouse" aria-hidden="true"></i><span><b>Acta multi-bodega:</b> ${bodConteo.map(([b, c]) => `${esc(b)} (${num(c)})`).join(' · ')}. Cada producto reservará y descontará de su propia bodega.</span></div>` : ''}
            ${entregan.length ? entregan.map(([i, k]) => filaItem(i, k)).join('') : '<p class="act-hint">Aún no agregas productos que se entreguen.</p>'}
            <details class="act-det"${(borrador.pendientes.length || enCero.length) ? ' open' : ''}><summary>Productos pendientes de entrega${enCero.length ? ` (${enCero.length} sin stock, entrega 0)` : ' (opcional)'}</summary>
              ${enCero.map(([i, k]) => filaItem(i, k)).join('')}
              ${borrador.pendientes.map((p, k) => `<div class="act-fila"><div class="act-fn">${esc(p.nombre)}</div><input type="number" min="1" value="${p.cantidad}" class="act-qty act-pedit" data-k="${k}"><button type="button" class="btn btn-outline act-pdel" data-k="${k}">✕</button></div>`).join('')}
              <div class="act-fila"><input id="act-pn" placeholder="Nombre del producto pendiente"><input id="act-pq" type="number" min="1" value="1" class="act-qty"><button type="button" class="btn btn-outline" id="act-padd">Añadir</button></div></details>
            <details class="act-det"${borrador.documentos.length ? ' open' : ''}><summary>Documentos asociados: SDC, OC, factura… (opcional)</summary>
              ${borrador.documentos.map((d, k) => `<div class="act-fila"><div class="act-fn">${esc(d.tipo)} N° ${esc(d.numero)}${d.detalle ? ' — ' + esc(d.detalle) : ''}</div><button type="button" class="btn btn-outline act-ddel" data-k="${k}">✕</button></div>`).join('')}
              <div class="act-fila act-docs"><select id="act-dt">${TIPOS_DOC.map(t => `<option>${esc(t)}</option>`).join('')}</select><input id="act-dn" placeholder="Número"><input id="act-dd" placeholder="Detalle (opcional)"><button type="button" class="btn btn-outline" id="act-dadd">Añadir</button></div></details>
            <details class="act-det"${borrador.historica && borrador.historica.on ? ' open' : ''}><summary>Acta anterior al sistema (histórica)</summary>
              <label class="soc-toggle"><input type="checkbox" id="act-hist-on"${borrador.historica && borrador.historica.on ? ' checked' : ''}> Esta acta ya se entregó antes de usar el sistema: registrarla y descontar el stock</label>
              ${borrador.historica && borrador.historica.on ? `<div class="act-fila act-docs"><input id="act-hist-folio" value="${esc(borrador.historica.folio || '')}" placeholder="N° de tu acta anterior (ej. 45)" aria-label="N° del acta anterior"><input type="date" id="act-hist-fecha" value="${esc(borrador.historica.fecha || '')}" aria-label="Fecha original del acta"></div><p class="act-hint">Queda como <b>HIS-N°</b>, con la fecha original, y el stock se descuenta de inmediato (por lote que vence primero). Después puedes subirle el acta firmada desde «Actas emitidas».</p>` : ''}</details>
            <details class="act-det"><summary>Firmas</summary>
              <div class="act-fila act-docs"><input id="act-en" value="${esc(firma.nombre)}" placeholder="Entrega: nombre"><input id="act-ec" value="${esc(firma.cargo)}" placeholder="Entrega: cargo"></div>
              <div class="act-fila act-docs"><input id="act-rn" value="${esc(borrador.recibe.nombre)}" placeholder="Recibe: nombre (opcional)"><input id="act-rc" value="${esc(borrador.recibe.cargo)}" placeholder="Recibe: cargo (opcional)"></div></details>
            ${errores.length && (borrador.items.length || borrador.centro) ? `<ul class="act-err">${errores.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
            <div class="act-acc"><button type="button" class="btn btn-outline" id="act-limpiar">Vaciar borrador</button>
              <button type="button" class="btn btn-primary" id="act-emitir"${errores.length ? ' disabled' : ''}>${borrador.historica && borrador.historica.on ? 'Registrar acta histórica y descontar stock' : (borrador.motivo === 'PRESTAMO' ? 'Emitir acta de préstamo' : 'Emitir acta y descontar stock')}</button></div>${'' /* guardian-ok: textos fijos del botón */}
            <div class="act-prueba"><b>Probar el formato</b><span>Genera el acta con los productos elegidos para comparar con el modelo. <u>No descuenta stock</u> ni se numera; queda registrada como "ACTA_PRUEBA" en el historial (informes contable y disponible).</span>
              <div class="act-acc"><button type="button" class="btn btn-outline" id="act-prueba-pdf"${borrador.items.length ? '' : ' disabled'}>Acta de prueba · PDF</button><button type="button" class="btn btn-outline" id="act-prueba-docx"${borrador.items.length ? '' : ' disabled'}>Acta de prueba · Word</button></div></div>
          </div>
        </div></div>
        <div data-act-tab="emitidas"${tab === 'emitidas' ? '' : ' hidden'}>
        <h3 class="act-h">Actas emitidas</h3>
        ${(() => { const viejas = pendConf.filter(a => !a.reservaStock && a.tipo !== 'OXIGENO' && (a.items || []).some(i => i.id)); return viejas.length && esAdmin() ? `<div class="act-aviso-dup act-res-aviso"><span><b>${viejas.length}</b> acta${viejas.length === 1 ? '' : 's'} por confirmar ${viejas.length === 1 ? 'fue emitida' : 'fueron emitidas'} antes de la reserva de stock (${viejas.slice(0, 4).map(a => esc(a.numero)).join(', ')}${viejas.length > 4 ? '…' : ''}): su stock todavía se puede usar en otros movimientos.</span> <button type="button" class="btn btn-primary btn-sm" id="act-reservar">Reservar su stock ahora</button></div>` : ''; })()}
        ${(() => { const c = { firmada: 0, porfirmar: 0, pend: 0 }; historial.forEach(a => { const e = estadoFirma(a); if (e === 'firmada') c.firmada++; if (e === 'porfirmar') c.porfirmar++; if (e !== 'anulada' && a.tipo !== 'OXIGENO' && pendDeActa(a).length) c.pend++; }); const b = (k, ic, tx, n, cls) => `<button type="button" class="act-ind ${cls}${filtroActas === k ? ' on' : ''}" data-f="${k}" aria-pressed="${filtroActas === k}"><i class="ph-bold ${ic}"></i><span>${tx}</span><b>${n}</b></button>`; return `<div class="act-inds" role="group" aria-label="Filtrar actas">${b('porfirmar', 'ph-signature', 'Pendientes por firmar', c.porfirmar, 'act-ind-pen')}${b('firmada', 'ph-seal-check', 'Firmadas', c.firmada, 'act-ind-ok')}${b('pend', 'ph-hourglass-medium', 'Con productos pendientes', c.pend, 'act-ind-prod')}${b('todas', 'ph-list', 'Todas', historial.length, '')}</div>`; })()}
        <div class="act-busq"><input type="search" id="act-bq" class="form-control" placeholder="Buscar acta: número, centro, producto, fecha, estado…" aria-label="Buscar en actas emitidas"><small id="act-bq-n"></small></div>
        <div class="act-hist">${historial.length ? historial.map(a => {
            const pend = a.estado === 'EMITIDA' && a.tipo !== 'OXIGENO' && a.confirmacion && a.confirmacion.estado === 'PENDIENTE', n = esc(a.numero), ox = a.tipo === 'OXIGENO';
            const chip = a.estado === 'ANULADA' ? '<span class="act-chip act-c-anu">Anulada</span>' : pend ? `<span class="act-chip act-c-pen"${a.reservaStock ? ' title="El stock de esta acta está reservado: no se puede usar en otro movimiento hasta confirmar la entrega o eliminar el acta"' : ''}>${a.reservaStock ? 'Por confirmar · stock reservado' : 'Por confirmar'}</span>` : (a.respaldo ? '<span class="act-chip act-c-ok">Firmada</span>' : '<span class="act-chip act-c-sin">Sin acta firmada</span>');
            const q = norm2([a.numero, a.centro, a.fecha, a.creadoPor, a.bodegaOrigen, pend ? 'por confirmar' : '', a.respaldo ? 'firmada' : 'sin firmar', a.estado === 'ANULADA' ? 'anulada' : '', a.conSobregiro ? 'sobregiro' : '', esPrestamo(a) ? 'prestamo' : '', (a.items || []).map(i => i.nombre).join(' ')].join(' '));
            return `<div class="act-hrow${a.estado === 'ANULADA' ? ' act-anulada' : ''}" data-ver="${n}" data-q="${esc(q)}" data-est="${estadoFirma(a)}" data-pend="${!ox && a.estado !== 'ANULADA' && pendDeActa(a).length ? 1 : 0}" role="button" tabindex="0" aria-label="Ver el acta ${n}"><div class="act-hinfo"><div class="act-htit"><strong>${n}</strong><span>${esc(a.centro)}</span>${esPrestamo(a) ? '<span class="act-chip act-c-pres">Préstamo</span>' : ''}${chip}${a.conSobregiro ? '<span class="act-chip act-c-sin" title="Parte de lo entregado no tenía respaldo en el sistema">Con sobregiro</span>' : ''}</div><small>${esc(a.fecha)} · ${ox ? 'oxígeno · ' : ''}${(a.items || []).length} ${ox ? 'balones' : 'productos'} · ${esc(a.bodegaOrigen)} · ${esc(a.creadoPor || '')}</small></div>${'' /* guardian-ok: n = esc(a.numero); estadoFirma y chip son constantes */}
            <div class="act-hbtns">${ox ? '' : `<button type="button" class="btn btn-outline act-pickrow" data-n="${n}" aria-label="Hoja de picking del acta ${n}"><i class="ph-bold ph-list-checks"></i> Picking</button>`}${ox || a.estado === 'ANULADA' ? '' : `<button type="button" class="btn btn-outline act-etqrow" data-n="${n}" aria-label="Etiquetar bultos del acta ${n}"><i class="ph-bold ph-tag"></i> Etiquetar</button>`}${ox || a.estado === 'ANULADA' ? '' : (pendDeActa(a).length ? `<button type="button" class="btn btn-outline act-pendrow" data-n="${n}" aria-label="Ver productos pendientes del acta ${n}"><i class="ph-bold ph-hourglass-medium"></i> Pendientes (${Number(pendDeActa(a).length)})</button>` : `<button type="button" class="btn btn-outline act-pendrow" disabled title="Este centro no tiene productos pendientes en esta acta"><i class="ph-bold ph-hourglass-medium"></i> Pendientes</button>`)}<span class="btn btn-primary act-verbtn"><i class="ph-bold ph-eye"></i> Ver acta</span></div></div>`; }).join('') : '<div class="act-hint">Todavía no hay actas emitidas. <button type="button" class="btn btn-primary act-ir-emitir">Emitir la primera acta</button></div>'}</div></div>${'' /* guardian-ok: n = esc(a.numero) */}
        <div data-act-tab="centros" id="act-centros-root"${tab === 'centros' ? '' : ' hidden'}></div>
        <div data-act-tab="prestamos" id="po-root"${tab === 'prestamos' ? '' : ' hidden'}></div>
        <div data-act-tab="seguimiento" id="seg-root"${tab === 'seguimiento' ? '' : ' hidden'}></div>`;
        r.querySelectorAll('.act-tab').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; pintar(); }));
        if (tab === 'centros' && window.SAR_HistoricoCentro) { const hc = r.querySelector('#act-centros-root'); if (hc) window.SAR_HistoricoCentro.render(hc); }
        if (tab === 'prestamos' && window.SAR_PrestamosOtorgados) { const ph = r.querySelector('#po-root'); if (ph) window.SAR_PrestamosOtorgados.pintarEn(ph); }
        const irA = (t) => { tab = t; pintar(); const h = root() && root().querySelector('h2'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } };
        r.querySelectorAll('.act-goseg').forEach(b => b.addEventListener('click', () => irA('seguimiento')));
        r.querySelectorAll('.act-volver').forEach(b => b.addEventListener('click', () => irA('emitidas')));
        const bq = r.querySelector('#act-bq');
        if (bq) { const filas = [...r.querySelectorAll('.act-hrow[data-q]')], cuenta = r.querySelector('#act-bq-n'), vacio = document.createElement('p'); vacio.className = 'act-hint'; vacio.textContent = 'Ninguna acta coincide con la búsqueda.'; vacio.hidden = true; if (filas.length) filas[filas.length - 1].parentNode.appendChild(vacio);
            const filtrar = () => { const t = norm2(bq.value).split(' ').filter(Boolean); let n = 0; filas.forEach(f => { const okF = filtroActas === 'todas' || (filtroActas === 'pend' ? f.dataset.pend === '1' : f.dataset.est === filtroActas); const ok = okF && t.every(x => f.dataset.q.includes(x)); f.hidden = !ok; if (ok) n++; }); vacio.hidden = n > 0 || !t.length; if (cuenta) cuenta.textContent = (t.length || filtroActas !== 'todas') ? `${n} de ${filas.length}` : ''; };
            r.querySelectorAll('.act-ind').forEach(b => b.addEventListener('click', () => { filtroActas = (filtroActas === b.dataset.f && b.dataset.f !== 'todas') ? 'todas' : b.dataset.f; r.querySelectorAll('.act-ind').forEach(x => { const on = x.dataset.f === filtroActas; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }); filtrar(); }));
            bq.addEventListener('input', filtrar); bq.value = busquedaActas; filtrar(); bq.addEventListener('input', () => { busquedaActas = bq.value; }); }
        r.querySelectorAll('.act-pendrow').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); const a = historial.find(x => x.numero === b.dataset.n); if (a && window.SAR_Pendientes && window.SAR_Pendientes.pendientesActa) window.SAR_Pendientes.pendientesActa(a); }));
        r.querySelectorAll('.act-pickrow').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); const a = historial.find(x => x.numero === b.dataset.n); if (a && window.SAR_Pendientes && window.SAR_Pendientes.pickingActa) window.SAR_Pendientes.pickingActa(a); }));
        r.querySelectorAll('.act-etqrow').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); etiquetarActa(b.dataset.n); }));
        r.querySelectorAll('.act-hrow[data-ver]').forEach(f => { const ir = () => verActa(f.dataset.ver); f.addEventListener('click', ir); f.addEventListener('keydown', (k) => { if (k.target !== f) return; if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); ir(); } }); });
        r.querySelectorAll('.act-ir-emitir').forEach(b => b.addEventListener('click', () => irA('emitir')));
        { const br = r.querySelector('#act-reservar'); if (br) br.addEventListener('click', async () => {
            const viejas = pendConf.filter(a => !a.reservaStock && a.tipo !== 'OXIGENO' && (a.items || []).some(i => i.id));
            if (!(await preg({ titulo: 'Reservar el stock de las actas por confirmar', texto: 'Para cada acta (la más antigua primero) se saca del disponible de su bodega lo que se entregará; queda reservado hasta confirmar la entrega con el acta firmada o eliminar el acta. Lo que no tenga stock queda igual que hoy (se cuadra al confirmar).', lineas: viejas.slice(0, 10).map(a => `${esc(a.numero)} · ${esc(a.centro || '')} · ${esc(a.bodegaOrigen || '')}`).concat(viejas.length > 10 ? [`y ${viejas.length - 10} más…`] : []), si: 'Reservar', no: 'Ahora no' }))) return;
            br.disabled = true; const prog = window.SAR_Progreso.iniciar('Reservando el stock…', ['Revisando cada acta por confirmar…']);
            try { const res = await reservarAntiguas(usuarioEmail()); await Promise.all([cargarStock(), cargarHistorial()]); pintar();
                if (res.errores.length) { prog.error(); toast('Algunas actas no se reservaron', res.errores.slice(0, 3).join(' · '), 'warning'); }
                else prog.listo(`${res.ok} acta(s) con su stock reservado · ${res.unidades} unidades`, { informe: true }); }
            catch (e) { prog.error(); toast('No se reservó', e.message || String(e), 'error'); br.disabled = false; }
        }); }
        r.addEventListener('click', (e) => r.querySelectorAll('.act-mas[open]').forEach(d => { if (!d.contains(e.target) || e.target.closest('.act-mas-m button')) d.open = false; }));
        r.addEventListener('keydown', (e) => { if (e.key === 'Escape') r.querySelectorAll('.act-mas[open]').forEach(d => { d.open = false; const sm = d.querySelector('summary'); if (sm) sm.focus(); }); });
        if (window.SAR_Saldos && window.SAR_Saldos.pintarSeg) window.SAR_Saldos.pintarSeg();
        enlazar();
    }

    /** Foto del producto: desplegable en cada fila del acta (si aún no tiene foto en el sistema). */
    function fotoDe(i, k) {
        if (i.imagen) return `<div class="act-foto-ok"><img src="${esc(i.imagen)}" alt=""><small>Foto cargada (se guarda en el catálogo)</small><button type="button" class="btn btn-outline btn-sm act-img-quitar" data-k="${k}">Quitar</button></div>`;
        const IM = window.SAR_Imagenes; let tiene = false;
        try { tiene = !!(IM && (IM.buscar(i.nombre, i.codigo) || (IM.buscarConCandidata && IM.buscarConCandidata(i.nombre, i.codigo)))); } catch (e) { tiene = false; }
        if (tiene) return '';
        return `<details class="act-foto"><summary>Agregar foto del producto</summary><input type="file" accept="image/*,.webp,.jpg,.jpeg,.png,.gif,.bmp,.avif" class="act-img" data-k="${k}" aria-label="Foto del producto"></details>`;
    }
    function reducirFoto(file) {
        return new Promise((ok, mal) => {
            const img = new Image(), url = URL.createObjectURL(file);
            img.onload = () => { const k = Math.min(1, 220 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.8)); };
            img.onerror = () => { URL.revokeObjectURL(url); mal(new Error('No se pudo leer la imagen.')); }; img.src = url;
        });
    }
    function leerCampos() {
        const g = (id) => { const e = document.getElementById(id); return e ? e.value : null; };
        const c = g('act-centro'); if (c !== null) borrador.centro = c;
        if (g('act-rn') !== null) borrador.recibe = { nombre: g('act-rn'), cargo: g('act-rc') };
        if (borrador.historica && borrador.historica.on) { const hf = g('act-hist-folio'), hd = g('act-hist-fecha'); if (hf !== null) borrador.historica.folio = hf; if (hd !== null) borrador.historica.fecha = hd; }
        if (g('act-en') !== null) { firma = { nombre: g('act-en'), cargo: g('act-ec') }; guardarFirma(firma); }
    }

    function enlazar() {
        const r = root(), $ = (s) => r.querySelector(s), $$ = (s) => r.querySelectorAll(s);
        const refrescar = () => { leerCampos(); guardarBorrador(); pintar(); };
        /* v21.289: pistola o cámara: la caja pregunta completa o por unidades; la unidad suma 1; el código del producto pregunta cuántas */
        const hostL = document.getElementById('act-lector');
        if (hostL && window.SAR_LectorCodigos) {
            const lec = window.SAR_LectorCodigos.montar(hostL, {
                placeholder: 'Pistolea la caja, la unidad o el código del producto para agregarlo al acta…',
                bodega: () => borrador.origen || '',
                productos: () => stock.map(x => ({ id: x.id, nombre: x.name, codigoMP: x.codigo, codigoSAR: x.codigoSAR })),
                leidos: () => { const m = new Map(); borrador.items.forEach(i => (i.cajas || []).forEach(c => m.set(c.folio, (m.get(c.folio) || 0) + num(c.qty)))); return m; },
                alCorregir: async () => { await cargarStock(); },
                alLeer: async (rl) => {
                    const s = stock.find(x => x.id === rl.insumoId) || stock.find(x => normN(x.name) === normN(rl.nombre));
                    if (!s) { toast('Sin stock en el sistema', `${rl.nombre} no tiene stock registrado en ${borrador.origen}.`, 'warning'); return false; }
                    const it = borrador.items.find(i => i.id === s.id || normN(i.nombre) === normN(s.name));
                    const total = num(it ? it.cantidad : 0) + rl.qty;
                    if (s.controlado && total > s.disp) { toast('Medicamento controlado', `${s.name}: solo hay ${s.disp} disponibles; no puede entregarse sin stock en sistema.`, 'error'); return false; }
                    if (!it && borrador.items.length >= MAX_ITEMS) { toast('Límite', `Máximo ${MAX_ITEMS} productos por acta.`, 'warning'); return false; }
                    const caja = rl.caja ? { folio: rl.caja.folio, qty: rl.caja.qty, lote: rl.caja.lote || '' } : null;
                    const lotL = !caja && rl.lote ? [rl.lote] : [];
                    if (it) { it.cantidad = total; if (caja) it.cajas = (it.cajas || []).concat([caja]); if (lotL.length && !(it.lotesLeidos || []).includes(rl.lote)) it.lotesLeidos = (it.lotesLeidos || []).concat(lotL); }
                    else borrador.items.push({ id: s.id, nombre: s.name, codigo: s.codigo || '', cantidad: rl.qty, solicitado: 0, stock: s.disp, controlado: s.controlado, ...(caja ? { cajas: [caja] } : {}), ...(lotL.length ? { lotesLeidos: lotL } : {}) });
                    if (total > s.disp) toast('Más que lo disponible', `${s.name}: en el acta van ${total} y hay ${s.disp} disponibles; lo que falte quedará sin respaldo (sobregiro).`, 'warning');
                    refrescar(); const n = document.querySelector('#act-lector .lc-in'); if (n) n.focus(); return true;
                }
            });
            void lec;
        }
        $('#act-origen').addEventListener('change', async (e) => {
            leerCampos();
            // v21.276: cambiar la bodega del panel izquierdo NO borra los productos ya agregados (cada ítem recuerda su propia bodega)
            borrador.origen = e.target.value || null; borrador.autoOrigen = null;
            try { await cargarStock(); } catch (x) { toast('Error', 'No se pudo cargar el stock: ' + x.message, 'error'); }
            guardarBorrador(); pintar();
        });
        $('#act-buscar').addEventListener('input', (e) => { busqueda = e.target.value; leerCampos(); const pos = e.target.selectionStart; pintar(); const n = document.getElementById('act-buscar'); n.focus(); n.setSelectionRange(pos, pos); });
        const bca = document.getElementById('act-centro-add'); if (bca) bca.addEventListener('click', async () => {
            leerCampos(); const n = normC(borrador.centro); if (!n) { toast('Falta el centro', 'Escribe el nombre del centro y luego guárdalo.', 'warning'); return; }
            try { const nuevo = await guardarCentro(n); toast(nuevo ? 'Centro guardado' : 'Ya estaba en la lista', n, nuevo ? 'success' : 'info'); pintar(); } catch (e) { toast('No se guardó el centro', e.message || String(e), 'error'); }
        });
        const bch = document.getElementById('act-centro-hist'); if (bch) bch.addEventListener('click', () => {
            leerCampos(); const n = normC(borrador.centro); if (!n) return;
            if (window.SAR_HistoricoCentro) window.SAR_HistoricoCentro.seleccionarCentro(n);
            tab = 'centros'; pintar();
        });
        { const dh = document.getElementById('act-dist-host'); if (dh && window.SAR_Distribucion) window.SAR_Distribucion.panelEn(dh); }
        /* 4.338: motivo del acta (Entrega o Préstamo a otro centro) */
        r.querySelectorAll('input[name="act-motivo"]').forEach(x => x.addEventListener('change', () => { if (!x.checked) return; leerCampos(); borrador.motivo = x.value === 'PRESTAMO' ? 'PRESTAMO' : ''; guardarBorrador(); pintar(); }));
        const hon = document.getElementById('act-hist-on'); if (hon) hon.addEventListener('change', () => { leerCampos(); borrador.historica = hon.checked ? { on: true, folio: '', fecha: '' } : null; guardarBorrador(); pintar(); });
        ['act-centro', 'act-rn', 'act-rc', 'act-en', 'act-ec', 'act-hist-folio', 'act-hist-fecha'].forEach(id => { const e = document.getElementById(id); if (e) e.addEventListener('change', () => { leerCampos(); guardarBorrador(); if (id === 'act-centro') pintar(); }); });
        /* v21.229: usar como origen la bodega donde sí hay stock; lo ya agregado se vuelve a buscar en esa bodega */
        /* Cambia el origen a otra bodega y vuelve a buscar ahí lo ya agregado. Si no se puede leer el stock de la nueva bodega, no cambia nada (v21.233). */
        const buscaEn = (lista, nombre, codigo) => lista.find(x => normN(x.name) === normN(nombre) || (codigo && /^\d{5,}$/.test(String(codigo)) && String(x.codigo) === String(codigo)));
        /* v21.276: cambia la bodega de vista en el panel izquierdo SIN perder ni reasignar los productos ya agregados al acta */
        const cambiarVistaBodega = async (nueva) => {
            if (ocupado) return null;
            ocupado = true;
            try {
                leerCampos();
                let nuevo;
                try { await cargarPendConf(); await cargarCatalogo(); nuevo = await leerStock(nueva); }
                catch (x) { toast('No se cambió la bodega', 'No se pudo leer el stock de ' + nueva + ': ' + (x.message || x), 'error'); return null; }
                borrador.origen = nueva; stock = nuevo; borrador.autoOrigen = null;
                const sel = document.getElementById('act-origen'); if (sel) sel.value = nueva;
                guardarBorrador(); pintar();
                toast('Mostrando stock de ' + nueva, 'Tus productos ya agregados conservan su bodega.', 'info');
                return nuevo;
            } finally { ocupado = false; }
        };
        /* v21.276: asigna una bodega específica SOLO al producto k del acta, sin tocar los demás productos */
        const asignarBodegaItem = async (k, nueva) => {
            if (ocupado) return;
            const it = borrador.items[k]; if (!it) return;
            ocupado = true;
            try {
                leerCampos();
                let cand;
                try { await cargarPendConf(); await cargarCatalogo(); cand = await leerStock(nueva); }
                catch (x) { toast('Sin conexión', 'No se pudo leer el stock de ' + nueva + ': ' + (x.message || x), 'error'); return; }
                const s = buscaEn(cand, it.nombre, it.codigo);
                if (!s || !(num(s.disp) > 0)) { toast('Sin stock disponible', `En ${nueva} no queda stock libre de ${it.nombre}.`, 'warning'); return; }
                if (borrador.items.some((x, j) => j !== k && x.id && x.id === s.id)) { toast('Ya está en el acta', `«${s.name}» ya está agregado desde ${nueva}. Ajusta su cantidad en esa fila.`, 'warning'); return; }
                if (s.controlado && num(it.cantidad) > num(s.disp)) { toast('Medicamento controlado', `En ${nueva} hay ${s.disp} disponibles: no puede entregarse sin stock en sistema.`, 'error'); return; }
                borrador.items[k] = { ...it, id: s.id, manual: false, bodega: nueva, nombre: s.name, codigo: s.codigo || it.codigo || '', stock: s.disp, controlado: s.controlado, ...armarMetaStockItem(s, it.cantidad) };
                guardarBorrador(); pintar();
                toast('Bodega asignada: ' + nueva, `«${s.name}» ahora descuenta de ${nueva} (disponible: ${s.disp}). Los demás productos mantienen su bodega.`, 'success');
            } finally { ocupado = false; }
        };
        $$('.act-cambia').forEach(b => b.addEventListener('click', () => {
            if (b.dataset.k != null) asignarBodegaItem(+b.dataset.k, b.dataset.cambia);
            else cambiarVistaBodega(b.dataset.cambia);
        }));
        const vAuto = r.querySelector('.act-auto-volver'); if (vAuto) vAuto.addEventListener('click', () => cambiarVistaBodega(vAuto.dataset.volver));
        const vAutoOk = r.querySelector('.act-auto-ok'); if (vAutoOk) vAutoOk.addEventListener('click', () => { borrador.autoOrigen = null; guardarBorrador(); pintar(); });
        $$('.act-addcat').forEach(b => b.addEventListener('click', async () => {
            if (ocupado) return;
            const gi = b.dataset.gi != null, c0 = gi ? null : catalogo[+b.dataset.ci]; if (!gi && !c0) return;
            const key = gi ? 'g' + b.dataset.gi : b.dataset.ci;
            const nom = gi ? String(b.dataset.gn || '').toUpperCase() : String(c0.descripcion || c0.insumoName || '').toUpperCase(), cod = gi ? String(b.dataset.gc || '') : (c0.codigoMP ? String(c0.codigoMP) : '');
            const c = Math.floor(num((r.querySelector(`.act-qty[data-cqid="${key}"]`) || {}).value)), solC = Math.floor(num((r.querySelector(`.act-qty[data-csid="${key}"]`) || {}).value));
            if (!(c > 0 || (c === 0 && solC > 0))) { toast('Cantidad', 'Indica una cantidad mayor que 0 (o 0 con el pedido, para dejarlo pendiente).', 'warning'); return; }
            if (borrador.items.length >= MAX_ITEMS) { toast('Límite', `Máximo ${MAX_ITEMS} productos por acta.`, 'warning'); return; }
            const item = (extra) => ({ id: null, manual: true, bodega: borrador.origen, nombre: nom, codigo: cod, cantidad: c, solicitado: solC > c ? solC : 0, stock: 0, ...(c0 && c0.imagen ? { imagen: c0.imagen } : {}), ...(extra || {}) });
            const o = enOtras(nom, cod, borrador.origen);
            if (!o.length) {
                if (borrador.items.some(i => bodegaDe(i, borrador.origen) === borrador.origen && normN(i.nombre) === normN(nom))) { toast('Ya está en el acta', 'Ese producto ya está agregado en esta bodega: cambia su cantidad en la lista del acta.', 'warning'); return; }
                borrador.items.push(item()); refrescar(); return;
            }
            /* v21.276: el producto tiene stock en otra bodega -> se agrega directamente desde esa bodega sin alterar ni perder el origen de los demás productos */
            ocupado = true; b.disabled = true;
            try {
                const nueva = o[0].bodega;
                let cand; try { await cargarPendConf(); cand = await leerStock(nueva); } catch (x) { toast('Sin conexión', 'No se pudo revisar el stock de ' + nueva + ': no se agregó. Intenta de nuevo.', 'error'); return; }
                const s0 = buscaEn(cand, nom, cod), dispN = s0 ? num(s0.disp) : 0;
                const sinStockAqui = `queda como provisional sin stock (deuda en ${esc(borrador.origen)})`;
                if (dispN <= 0) {
                    if (await preg({ titulo: 'Sin stock disponible', texto: `<b>${esc(nom)}</b>: lo que hay en ${esc(nueva)} ya está reservado en actas por confirmar. Si lo agregas, ${sinStockAqui}.`, si: 'Agregar sin stock', no: 'Cancelar' })) { borrador.items.push(item()); refrescar(); }
                    return;
                }
                if (s0.controlado && c > dispN) { toast('Medicamento controlado', `En ${nueva} hay ${dispN} disponibles: no puede entregarse sin stock en sistema.`, 'error'); return; }
                if (s0.id && borrador.items.some(i => i.id === s0.id)) { toast('Ya está en el acta', `«${s0.name}» ya está agregado desde ${nueva}: cambia su cantidad en la lista del acta.`, 'warning'); return; }
                borrador.items.push({ id: s0.id, nombre: s0.name, bodega: nueva, codigo: s0.codigo || cod, cantidad: c, solicitado: solC > c ? solC : 0, stock: dispN, controlado: s0.controlado, ...armarMetaStockItem(s0, c) });
                refrescar();
                toast('Agregado desde ' + nueva, `«${s0.name}» quedó asignado a ${nueva} (${dispN} disponibles${dispN < c ? `, faltan ${c - dispN} sin respaldo` : ''}). Los demás productos mantienen su bodega.`, dispN < c ? 'warning' : 'success');
            } finally { ocupado = false; b.disabled = false; }
        }));
        $$('.act-add').forEach(b => b.addEventListener('click', () => {
            const s = stock.find(x => x.id === b.dataset.id); const inp = r.querySelector(`.act-qty[data-qid="${CSS.escape(b.dataset.id)}"]`);
            const c = Math.floor(num(inp && inp.value));
            const solS = Math.floor(num((r.querySelector(`.act-qty[data-sid="${CSS.escape(b.dataset.id)}"]`) || {}).value));
            if (!s || !(c > 0 || (c === 0 && solS > 0))) { toast('Cantidad', 'Indica una cantidad mayor que 0 (o 0 con el pedido, para dejarlo pendiente).', 'warning'); return; }
            if (borrador.items.length >= MAX_ITEMS) { toast('Límite', `Máximo ${MAX_ITEMS} productos por acta.`, 'warning'); return; }
            if (s.controlado && c > s.disp) { toast('Medicamento controlado', 'No puede entregarse sin stock en sistema.', 'error'); return; }
            const sp = r.querySelector(`.act-qty[data-sid="${CSS.escape(b.dataset.id)}"]`), sol = Math.floor(num(sp && sp.value));
            if (borrador.items.some(i => (i.id && i.id === s.id) || (bodegaDe(i, borrador.origen) === borrador.origen && normN(i.nombre) === normN(s.name)))) { toast('Ya está en el acta', 'Ese producto ya está agregado desde esta bodega: cambia su cantidad en la lista del acta.', 'warning'); return; }
            borrador.items.push({ id: s.id, nombre: s.name, bodega: borrador.origen, codigo: s.codigo || '', cantidad: c, solicitado: sol > c ? sol : 0, stock: s.disp, controlado: s.controlado, ...armarMetaStockItem(s, c) }); refrescar();
        }));
        // Sugerencias con foto: al escribir una letra aparece el nombre sugerido, su ID y su fotografía (stock de la bodega + catálogo, incluidos los ingresados manualmente)
        const fuenteSug = () => {
            const a = stock.map(x => ({ nombre: x.name, codigo: x.codigo, nota: x.provisional ? 'manual · provisional' : `disp. ${x.disp}` }));
            const b = catalogo.map(c => ({ nombre: String(c.descripcion || c.insumoName || '').toUpperCase(), codigo: c.codigoMP ? String(c.codigoMP) : '', nota: c.derivado ? 'registrado en ' + c.derivado : 'catálogo' })).filter(x => x.nombre);
            return a.concat(b);
        };
        if (window.SAR_Sugerir) {
            window.SAR_Sugerir.enlazar($('#act-mn'), fuenteSug, (x) => { const m = $('#act-mid'); if (m && x.codigo && !m.value) m.value = x.codigo; });
            window.SAR_Sugerir.enlazar($('#act-pn'), fuenteSug, null);
            $$('.act-fis').forEach(i => window.SAR_Sugerir.enlazar(i, fuenteSug, null));
        }
        $$('.act-fis').forEach(i => i.addEventListener('change', () => { const it = borrador.items[+i.dataset.k]; if (it) { it.fisico = i.value.trim(); guardarBorrador(); } }));
        $$('.act-lote-sel').forEach(selEl => selEl.addEventListener('change', () => {
            const it = borrador.items[+selEl.dataset.k]; if (!it) return;
            const val = String(selEl.value || '');
            if (!val) { delete it.loteElegido; }
            else {
                const lotesDisp = lotesDisponiblesDe(it);
                const hit = lotesDisp.find(b => claveLoteOpt(b) === val);
                if (hit) {
                    it.loteElegido = { batch: hit.batch, expirationDate: hit.expirationDate || '' };
                    if (num(hit.porCaja) > 0) it.porCaja = Math.floor(num(hit.porCaja));
                }
            }
            refrescar();
        }));
        $$('.act-edl-btn').forEach(btn => btn.addEventListener('click', () => {
            const k = +btn.dataset.k;
            editLoteIdx = editLoteIdx === k ? null : k;
            pintar();
        }));
        $$('.act-edl-cancel').forEach(btn => btn.addEventListener('click', () => { editLoteIdx = null; pintar(); }));
        $$('.act-edl-save').forEach(btn => btn.addEventListener('click', async () => {
            const k = +btn.dataset.k, it = borrador.items[k], box = btn.closest('.act-edl-box');
            if (!it || !box) return;
            const bIn = box.querySelector('.act-edl-b'), vIn = box.querySelector('.act-edl-v'), uIn = box.querySelector('.act-edl-uc');
            const lotesDisp = lotesDisponiblesDe(it);
            const orig = (it.loteElegido && it.loteElegido.batch) ? it.loteElegido : (lotesDisp[0] || { batch: 'S/L', expirationDate: '' });
            btn.disabled = true;
            try {
                await guardarEdicionLoteEnStock(it, orig, bIn ? bIn.value : orig.batch, vIn ? vIn.value : '', uIn ? uIn.value : 0);
                editLoteIdx = null;
                toast('Lote actualizado', `${it.nombre}: lote ${it.loteElegido.batch}${num(it.porCaja) > 0 ? ' · ' + it.porCaja + ' u./caja' : ''} guardado en inventario.`, 'success');
                pintar();
            } catch (er) {
                toast('No se guardó el lote', er.message || String(er), 'error');
                btn.disabled = false;
            }
        }));
        $$('.act-cj-edit').forEach(inp => inp.addEventListener('change', () => {
            const it = borrador.items[+inp.dataset.k]; if (!it) return;
            const cj = Math.max(0, Math.floor(num(inp.value)));
            const pc = Math.floor(num(it.porCaja) || sugerirPorCajaActa(it.nombre, null) || 0);
            if (cj > 0 && pc > 0) { it.cajas = cj; it.porCaja = pc; it.cantidad = cj * pc; }
            else if (cj === 0) { delete it.cajas; }
            else { toast('Unidades por caja', 'Indica cuántas unidades trae cada caja para calcular el total.', 'info'); }
            refrescar();
        }));
        $$('.act-uc-edit').forEach(inp => inp.addEventListener('change', () => {
            const it = borrador.items[+inp.dataset.k]; if (!it) return;
            const pc = Math.max(0, Math.floor(num(inp.value)));
            it.porCaja = pc;
            if (pc > 0 && num(it.cajas) > 0) it.cantidad = Math.floor(num(it.cajas)) * pc;
            refrescar();
        }));
        $$('.act-edit').forEach(i => i.addEventListener('change', () => {
            const it = borrador.items[+i.dataset.k]; if (!it) return;
            it.cantidad = Math.max(0, Math.floor(num(i.value)));
            const cj = calcularCajas(it.cantidad, it.porCaja);
            if (cj.cajasExactas !== '') it.cajas = cj.cajasExactas; else delete it.cajas;
            refrescar();
        }));
        $$('.act-img').forEach(i => i.addEventListener('change', async () => { const it = borrador.items[+i.dataset.k], file = i.files && i.files[0]; if (!it || !file) return; try { it.imagen = await reducirFoto(file); refrescar(); } catch (e) { toast('Foto', e.message || 'No se pudo leer la foto.', 'error'); } }));
        $$('.act-img-quitar').forEach(b => b.addEventListener('click', () => { const it = borrador.items[+b.dataset.k]; if (it) { delete it.imagen; refrescar(); } }));
        $$('.act-cod').forEach(i => i.addEventListener('change', () => { const it = borrador.items[+i.dataset.k]; const v = String(i.value || '').replace(/\D/g, ''); if (!it || !v) return; it.codigo = v; it.codigoNuevo = true; refrescar(); }));
        $$('.act-sedit').forEach(i => i.addEventListener('change', () => { const it = borrador.items[+i.dataset.k]; const v = Math.floor(num(i.value)); it.solicitado = v > num(it.cantidad) ? v : 0; refrescar(); }));
        // Manual: al elegir un nombre del catálogo se completa el ID, y al escribir un ID conocido se completa el nombre
        const mn = document.getElementById('act-mn'), mid = document.getElementById('act-mid');
        if (mn && mid) {
            mn.addEventListener('change', () => { if (!mid.value.trim()) { const c = codDe(mn.value); if (c) mid.value = c; } });
            mid.addEventListener('change', () => { const v = mid.value.replace(/\D/g, ''); mid.value = v; const c = v && catalogo.find(x => String(x.codigoMP) === v); if (c && !mn.value.trim()) mn.value = String(c.descripcion || c.insumoName || '').toUpperCase(); });
        }
        $$('.act-del').forEach(b => b.addEventListener('click', () => { borrador.items.splice(+b.dataset.k, 1); refrescar(); }));
        $$('.act-pedit').forEach(i => i.addEventListener('change', () => { borrador.pendientes[+i.dataset.k].cantidad = Math.floor(num(i.value)) || 1; refrescar(); }));
        $$('.act-pdel').forEach(b => b.addEventListener('click', () => { borrador.pendientes.splice(+b.dataset.k, 1); refrescar(); }));
        $$('.act-ddel').forEach(b => b.addEventListener('click', () => { borrador.documentos.splice(+b.dataset.k, 1); refrescar(); }));
        const detM = $('.act-manual'); if (detM) detM.addEventListener('toggle', () => { manualAbierto = detM.open; });
        const ligarQuitar = () => { const q = $('#act-mimg-q'); if (q) q.addEventListener('click', () => { manualImg = ''; $('#act-mimg-v').innerHTML = vistaMImg(); }); };
        const mi = $('#act-mimg'); if (mi) mi.addEventListener('change', async () => { const file = mi.files && mi.files[0]; if (!file) return; try { manualImg = await reducirFoto(file); $('#act-mimg-v').innerHTML = vistaMImg(); ligarQuitar(); } catch (e) { toast('Foto', e.message || 'No se pudo leer la foto.', 'error'); } });
        ligarQuitar();
        $('#act-madd').addEventListener('click', async () => {
            const n = $('#act-mn').value.trim().toUpperCase(); const c = Math.floor(num($('#act-mq').value)); const solM = Math.floor(num($('#act-ms').value));
            if (n.length < 3 || !(c > 0 || (c === 0 && solM > 0))) { toast('Ingreso manual', 'Escribe el nombre del insumo y la cantidad a entregar (si no la tienes, pon 0 y anota el pedido: queda como pendiente).', 'warning'); return; }
            if ($('#act-mc').checked) { toast('Medicamento controlado', 'No se permite sin stock en sistema: use el circuito con folio DAU.', 'error'); return; }
            if (borrador.items.length >= MAX_ITEMS) { toast('Límite', `Máximo ${MAX_ITEMS} productos por acta.`, 'warning'); return; }
            const cod = String(($('#act-mid').value || '').replace(/\D/g, ''));
            const par = stock.find(x => x.name.toLowerCase() === n.toLowerCase() || (cod && x.codigo === cod));
            if (par) { toast('Ya existe', `"${par.name}" ya está en esta bodega: agrégalo desde la lista.`, 'warning'); return; }
            if (!cod && !(await preg({ titulo: '¿Agregar sin ID?', texto: 'No indicaste el ID del producto (Mercado Público). Sirve para asociar la foto y la orden de compra después.', si: 'Agregar sin ID', no: 'Volver' }))) return;
            const sol = Math.floor(num($('#act-ms').value));
            if (borrador.items.some(i => bodegaDe(i, borrador.origen) === borrador.origen && normN(i.nombre) === normN(n))) { toast('Ya está en el acta', 'Ese producto ya está agregado en esta bodega: cambia su cantidad en la lista del acta.', 'warning'); return; } borrador.items.push({ id: null, manual: true, bodega: borrador.origen, nombre: n, codigo: cod, cantidad: c, solicitado: sol > c ? sol : 0, stock: 0, ...(manualImg ? { imagen: manualImg } : {}) }); manualImg = ''; refrescar();
        });
        $('#act-padd').addEventListener('click', () => {
            const n = $('#act-pn').value.trim(); const c = Math.floor(num($('#act-pq').value));
            if (!n || !(c > 0)) { toast('Pendiente', 'Escribe el producto y una cantidad.', 'warning'); return; }
            borrador.pendientes.push({ nombre: n.toUpperCase(), cantidad: c }); refrescar();
        });
        $('#act-dadd').addEventListener('click', () => {
            const n = $('#act-dn').value.trim(); if (!n) { toast('Documento', 'Escribe el número del documento.', 'warning'); return; }
            borrador.documentos.push({ tipo: $('#act-dt').value, numero: n, detalle: $('#act-dd').value.trim() }); refrescar();
        });
        $('#act-limpiar').addEventListener('click', async () => { if (!(await preg({ titulo: '¿Vaciar el borrador?', texto: 'Se quitan los productos, pendientes y documentos del acta en preparación.', si: 'Vaciar', no: 'Cancelar', peligro: true }))) return; borrador = { ...vacio(), origen: borrador.origen }; guardarBorrador(); pintar(); });
        $('#act-emitir').addEventListener('click', onEmitir);
        ['pdf', 'docx'].forEach(fm => { const bt = document.getElementById('act-prueba-' + fm); if (bt) bt.addEventListener('click', async () => { bt.disabled = true; try { await probarActa(fm); } finally { bt.disabled = false; } }); });
        accionesActa($$);
    }

    /** Acciones de un acta (confirmar, subir firmada, ver firmada, descargar, editar, eliminar) sobre los botones que entregue el selector. */
    /** Puro (v21.340): construye líneas prellenadas para SAR_Bultos.etiquetar desde un acta (EMITIDA o confirmada). */
    function prepararLineasBultosActa(a, stockLista) {
        if (!a || !Array.isArray(a.items)) return [];
        const listaStock = Array.isArray(stockLista) ? stockLista : stock;
        const sarOk = (v) => { const s = String(v || '').trim().toUpperCase(); return s && s !== '#N/A' && s !== 'N/A' ? s : ''; };
        const ocActa = (a.oc && (a.oc.numeroOC || a.oc.numero)) || '';
        const out = [];
        (a.items || []).forEach(i => {
            if (!i) return;
            const ficha = (i.id && listaStock.find(x => x.id === i.id))
                || listaStock.find(x => normN(x.name) === normN(i.nombre) && normN(x.location) === normN(i.bodega || a.bodegaOrigen))
                || null;
            const lotesRes = (i.reserva && Array.isArray(i.reserva.lotes) && i.reserva.lotes.length) ? i.reserva.lotes : null;
            const ls = Array.isArray(i.lotes) && i.lotes.length
                ? i.lotes
                : (lotesRes || [{ batch: (i.loteElegido || {}).batch || 'S/L', used: i.cantidad, expirationDate: (i.loteElegido || {}).expirationDate || '' }]);
            ls.forEach(b => {
                const qty = num(b.used != null ? b.used : (b.qty != null ? b.qty : (b.quantity != null ? b.quantity : i.cantidad)));
                if (!(qty > 0)) return;
                const lt = String(b.batch || b.lote || 'S/L').trim() || 'S/L';
                const batchFicha = ficha && Array.isArray(ficha.batches)
                    ? ficha.batches.find(x => String(x.batch || 'S/L').trim().toUpperCase() === lt.toUpperCase())
                    : null;
                out.push({
                    nombre: i.nombre || (ficha && ficha.name) || '',
                    insumoId: i.id || (ficha && ficha.id) || '',
                    codigoSAR: sarOk(i.codigoSAR) || sarOk(ficha && ficha.codigoSAR),
                    codigoMP: String(i.codigoMP || i.codigo || (ficha && ficha.codigoMP) || '').trim(),
                    bodega: String(i.bodega || a.bodegaOrigen || (ficha && ficha.location) || '').trim(),
                    lote: lt,
                    vence: String(b.expirationDate || b.vence || (batchFicha && batchFicha.expirationDate) || '').trim(),
                    total: qty,
                    porCaja: num(b.porCaja) || num(i.porCaja) || num(ficha && ficha.unidadesPorCaja) || 0,
                    proveedor: String(b.provider || i.proveedor || (batchFicha && batchFicha.provider) || (ficha && ficha.provider) || '').trim(),
                    oc: String(b.oc || i.oc || (batchFicha && batchFicha.oc) || ocActa || '').trim(),
                    rec: String(a.numero || ''),
                    bultos: (Array.isArray(i.cajas) ? i.cajas : []).filter(c => String(c.lote || '').toUpperCase() === lt.toUpperCase()).map(c => c.folio)
                });
            });
        });
        return out;
    }
    /** v21.340: abre directamente el modal unificado SAR_Bultos.etiquetar (disponible al emitir EMITIDA y tras confirmar). */
    function etiquetarActa(numero, actaDirecta) {
        const a = actaDirecta || historial.find(x => x.numero === numero);
        if (!a || a.tipo === 'OXIGENO' || a.estado === 'ANULADA') return null;
        const lineas = prepararLineasBultosActa(a);
        if (!lineas.length) { toast('Etiquetar acta', 'Esta acta no tiene líneas con cantidad para etiquetar.', 'warning'); return null; }
        const B = window.SAR_Bultos;
        if (B && typeof B.etiquetar === 'function') {
            return B.etiquetar({
                lineas,
                encima: true,
                entrega: { tipo: 'acta', doc: a.numero || '', origen: a.bodegaOrigen || '', destino: a.centro || '' }
            });
        }
        const E = window.SAR_EtqEntrega;
        if (E && typeof E.ofrecer === 'function') {
            return E.ofrecer({ tipo: 'acta', doc: a.numero, origen: a.bodegaOrigen || '', destino: a.centro || '' }, lineas.map(l => ({ ...l, cantidad: l.total }))).catch(e => console.warn('[Actas] etiquetas', e));
        }
        return null;
    }
    function accionesActa($$) {
        $$('.act-conf').forEach(b => b.addEventListener('click', async () => {
            const a = historial.find(x => x.numero === b.dataset.n); if (!a) return;
            if (!(await preg({ titulo: `Confirmar la entrega ${a.numero}`, texto: `A <b>${esc(a.centro)}</b>. Vas a subir el acta firmada (PDF o foto). Al guardarla se <b>descuentan</b> del stock de ${esc(a.bodegaOrigen)} los ${(a.items || []).length} productos del acta.`, si: 'Subir acta firmada', no: 'Cancelar' }))) return;
            const file = await pedirArchivo(); if (!file) return;
            const prog = window.SAR_Progreso.iniciar('Confirmando la entrega…', ['Subiendo el acta firmada y descontando el stock…']);
            try { await confirmarEntrega(a, file, usuarioEmail()); if (window.SAR_Avisos) file.arrayBuffer().then(buf => window.SAR_Avisos.avisarActa('confirmacion', a, { firmada: { bytes: new Uint8Array(buf), mime: file.type, nombre: file.name } })).then(av => { if (av && av.estado === 'enviado') toast('Correo enviado', `Aviso de la entrega ${a.numero} enviado con el acta firmada.`, 'success'); else if (av && av.estado !== 'sin_configurar') toast('Correo no enviado', av.detalle || 'No se pudo enviar el aviso.', 'warning'); }).catch(() => {}); await Promise.all([cargarStock(), cargarHistorial()]); pintar(); prog.listo(`Entrega ${a.numero} confirmada · stock descontado`, { informe: true }); etiquetarActa(a.numero); }
            catch (e) { prog.error(); toast('No se confirmó', e.message || String(e), 'error'); }
        }));
        $$('.act-firm').forEach(b => b.addEventListener('click', async () => {
            const a = historial.find(x => x.numero === b.dataset.n); if (!a) return;
            const file = await pedirArchivo(); if (!file) return;
            const prog = window.SAR_Progreso.iniciar('Guardando el acta firmada…', ['Subiendo el respaldo…']);
            try { await subirFirmada(a, file, usuarioEmail()); if (window.SAR_Avisos) file.arrayBuffer().then(buf => window.SAR_Avisos.avisarActa('firmada', a, { firmada: { bytes: new Uint8Array(buf), mime: file.type, nombre: file.name } })).catch(() => {}); await cargarHistorial(); pintar(); prog.listo(`Acta firmada de ${a.numero} guardada (el stock no cambia)`, { informe: false }); }
            catch (e) { prog.error(); toast('No se guardó', e.message || String(e), 'error'); }
        }));
        $$('.act-verr').forEach(b => b.addEventListener('click', async () => { const a = historial.find(x => x.numero === b.dataset.n); try { await verRespaldo(a); } catch (e) { toast('Acta firmada', e.message || String(e), 'error'); } }));
        $$('.act-dlr').forEach(b => b.addEventListener('click', async () => { const a = historial.find(x => x.numero === b.dataset.n); try { await verRespaldo(a, true); } catch (e) { toast('Acta firmada', e.message || String(e), 'error'); } }));
        $$('.act-etq').forEach(b => b.addEventListener('click', () => etiquetarActa(b.dataset.n)));
        $$('.act-dl').forEach(b => b.addEventListener('click', async () => {
            const a = historial.find(x => x.numero === b.dataset.n); if (!a) return;
            b.disabled = true; try { await descargar(actaParaDoc(a), b.dataset.f); } catch (e) { toast('Descarga', e.message, 'error'); } finally { b.disabled = false; }
        }));
        $$('.act-ed').forEach(b => b.addEventListener('click', () => {
            const a = historial.find(x => x.numero === b.dataset.n); if (!a || !window.SAR_ActaEdicion) return;
            window.SAR_ActaEdicion.abrir(a, { centros: listaCentros(), refrescar: async () => { await Promise.all([cargarHistorial(), cargarStock()]); pintar(); } });
        }));
        $$('.act-an').forEach(b => b.addEventListener('click', async () => {
            const motivo = String((await pedirTx({ titulo: `Eliminar el acta ${b.dataset.n}`, texto: 'Se borra su archivo, el stock vuelve a la bodega de origen y lo entregado vuelve a quedar pendiente en la orden. Queda el registro en el historial.<br><b>Motivo:</b>', valor: 'Acta mal generada', si: 'Eliminar acta', no: 'Cancelar', peligro: true })) || '').trim();
            if (!motivo) return;
            const prog = window.SAR_Progreso.iniciar('Anulando el acta…', ['Devolviendo el stock a la bodega de origen…']);
            try {
                const a = historial.find(x => x.numero === b.dataset.n);
                await anular(b.dataset.n, motivo, usuarioEmail());
                if (a && window.SAR_Avisos) window.SAR_Avisos.avisarActa('anulacion', a, { motivo }).catch(() => {});
                prog.paso('Quitando el archivo de la orden…');
                let arch = 0; if (a && a.oc && a.oc.id && window.SAR_SeguimientoOC && window.SAR_SeguimientoOC.eliminarArchivosActa) { try { arch = await window.SAR_SeguimientoOC.eliminarArchivosActa(a.oc.id, a.numero); } catch (e2) { toast('Archivo no eliminado', 'El stock se devolvió, pero el archivo de la orden no se pudo borrar: ' + (e2.message || e2), 'warning'); } }
                prog.listo(`Acta ${b.dataset.n} anulada (su N° queda registrado): stock devuelto${arch ? ' y archivo borrado de la orden' : ''}`, { informe: true }); await Promise.all([cargarHistorial(), cargarStock()]); borrador.items = []; guardarBorrador(); pintar(); }
            catch (e) { prog.error(); toast('No se anuló', e.message, 'error'); }
        }));
    }


    // ---------------------------------------------------------------
    // Ver un acta (sin descargarla) + bitácora del acta
    // ---------------------------------------------------------------
    let filtroActas = 'todas';
    const pendDeActa = (a) => { const l = []; ((a && a.pendientes) || []).forEach(x => { if (x && x.nombre && num(x.cantidad) > 0) l.push(x); }); ((a && a.items) || []).forEach(i => { if (i.solicitado != null && num(i.solicitado) - num(i.cantidad) > 0 && !l.some(x => normN(x.nombre) === normN(i.nombre))) l.push({ nombre: i.nombre, cantidad: num(i.solicitado) - num(i.cantidad) }); }); return l; };
    const estadoFirma = (a) => a.estado === 'ANULADA' ? 'anulada' : (a.respaldo ? 'firmada' : 'porfirmar');
    let busquedaActas = '', modalCierre = null;
    const norm2 = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const tsDe = (v) => { try { if (v && v.toDate) return v.toDate(); if (typeof v === 'string' && v) return new Date(v.length === 10 ? v + 'T12:00:00' : v); } catch (e) { /* sin fecha */ } return null; };
    const fh = (d) => d ? d.toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    async function bitacoraActa(a) {
        const f = fs(), ev = [];
        ev.push({ d: tsDe(a.creadoEn) || tsDe(a.fecha), t: 'Acta emitida', x: `Por ${a.creadoPor || '—'} · ${(a.items || []).length} productos para ${a.centro}.` });
        if (a.confirmacion && a.confirmacion.estado === 'PENDIENTE') ev.push({ d: null, t: 'Entrega por confirmar', x: 'El stock sigue en bodega (reservado) hasta subir el acta firmada.', pend: true });
        try {
            const sn = await f.getDocs(f.query(f.collection(db(), 'Historial_Movimientos'), f.where('actaId', '==', a.numero), f.limit(200)));
            let ent = 0, fEnt = null; const otros = [];
            sn.forEach(d => { const m = d.data(), dt = tsDe(m.date); if (m.type === 'ENTREGA_ACTA' || m.type === 'PRESTAMO_OTORGADO') { ent++; /* 4.338: el préstamo también descuenta stock */ if (!fEnt || (dt && dt > fEnt)) fEnt = dt; } else if (m.type === 'EDICION_ACTA') otros.push({ d: dt, t: 'Acta modificada', x: `${m.user || ''}: ${m.observacion || ''}` }); else if (m.type === 'ANULACION_ACTA') otros.push({ d: dt, t: 'Stock devuelto por anulación', x: `${m.insumoName || ''} (${m.quantity || 0} u.)` }); });
            if (ent && a.confirmacion && a.confirmacion.estado === 'CONFIRMADA') ev.push({ d: tsDe(a.confirmadaEn) || fEnt, t: 'Entrega confirmada · stock descontado', x: `Por ${a.confirmacion.por || '—'} · ${ent} movimiento${ent > 1 ? 's' : ''} de stock.` });
            else if (ent) ev.push({ d: fEnt, t: 'Stock descontado', x: `${ent} movimiento${ent > 1 ? 's' : ''} de stock registrados al emitir.` });
            otros.forEach(o => ev.push(o));
        } catch (e) { ev.push({ d: null, t: 'No se pudo leer el historial de movimientos', x: String(e.message || e) }); }
        if (window.SAR_Avisos) {
            try {
                const avs = await window.SAR_Avisos.avisosDeActa(a.numero), dest = (v) => `${v.titulo || ''} · a ${(v.destinatarios || []).join(', ')}${(v.adjuntos || []).length ? ' · adjunto: ' + v.adjuntos.join(', ') : ''}`;
                avs.forEach(v => {
                    if (v.estado === 'enviado') ev.push({ d: tsDe(v.enviadoEn) || tsDe(v.fecha), t: 'Correo de respaldo enviado', x: dest(v) });
                    else if (v.estado === 'programado') ev.push({ d: tsDe(v.fecha), t: 'Correo pendiente de envío', x: `${dest(v)} · saldrá en el próximo horario hábil (lunes a viernes, 8:00 a 17:00)`, pend: true });
                    else if (v.estado === 'sin_configurar') ev.push({ d: tsDe(v.fecha), t: 'Correo no enviado (envío automático sin configurar)', x: dest(v) });
                    else ev.push({ d: tsDe(v.fecha), t: 'Correo de respaldo NO enviado', x: `${dest(v)}${v.detalle ? ' · ' + v.detalle : ''}`, pend: true });
                });
                if (a.estado === 'EMITIDA' && !avs.some(v => v.evento === 'emision')) ev.push({ d: null, t: 'Correo de emisión: sin registro', x: 'No consta que el correo de esta acta se haya enviado ni quedado en cola.', pend: true });
            } catch (e) { /* sin permiso */ }
        }
        if (a.respaldo) ev.push({ d: tsDe(a.respaldo.fecha), t: 'Acta firmada subida', x: `${a.respaldo.nombre || ''} · por ${a.respaldo.subidoPor || '—'}` });
        if (a.estado === 'ANULADA') ev.push({ d: tsDe(a.anuladaEn), t: 'Acta eliminada (anulada)', x: `Por ${a.anuladaPor || '—'}. Motivo: ${a.anulacionMotivo || '—'}` });
        return ev.sort((x, y) => (x.d ? x.d.getTime() : Infinity) - (y.d ? y.d.getTime() : Infinity));
    }
    async function verActa(numero, actaDirecta) {
        const a = actaDirecta || historial.find(x => x.numero === numero); if (!a) return;
        if (modalCierre) modalCierre();
        const n = esc(a.numero), pend = a.estado === 'EMITIDA' && a.tipo !== 'OXIGENO' && a.confirmacion && a.confirmacion.estado === 'PENDIENTE', ox = a.tipo === 'OXIGENO';
        const estado = a.estado === 'ANULADA' ? '<span class="act-chip act-c-anu">Anulada</span>' : pend ? `<span class="act-chip act-c-pen"${a.reservaStock ? ' title="El stock de esta acta está reservado: no se puede usar en otro movimiento hasta confirmar la entrega o eliminar el acta"' : ''}>${a.reservaStock ? 'Por confirmar · stock reservado' : 'Por confirmar'}</span>` : (a.respaldo ? '<span class="act-chip act-c-ok">Firmada</span>' : '<span class="act-chip act-c-sin">Sin acta firmada</span>');
        const prim = a.estado !== 'EMITIDA' || !esAdmin() ? '' : pend ? `<button type="button" class="btn btn-primary act-conf" data-n="${n}"><i class="ph-bold ph-seal-check"></i> Confirmar entrega</button>` : (a.respaldo ? '' : `<button type="button" class="btn btn-primary act-firm" data-n="${n}"><i class="ph-bold ph-upload-simple"></i> Subir firmada</button>`);
        const verf = a.respaldo ? `<button type="button" class="btn btn-outline act-verr" data-n="${n}">Ver acta firmada</button><button type="button" class="btn btn-outline act-dlr" data-n="${n}">Descargar firmada</button>` : '';
        const mas = (esAdmin() && a.estado === 'EMITIDA') || (esAdmin() && a.estado !== 'ANULADA' && !ox) ? `<details class="act-mas"><summary class="btn btn-outline" aria-haspopup="menu" aria-label="Más acciones">⋯</summary><div class="act-mas-m">${esAdmin() && a.estado === 'EMITIDA' ? `<button type="button" class="act-ed" data-n="${n}">Editar</button>` : ''}${esAdmin() && a.estado !== 'ANULADA' && !ox ? `<button type="button" class="act-an act-peligro" data-n="${n}">Eliminar acta</button>` : ''}</div></details>` : '';
        const o = document.createElement('div'); o.className = 'bit-modal act-vmodal'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'act-vt');
        o.innerHTML = `<div class="act-vc" tabindex="-1">
          <div class="act-vh"><div><h3 id="act-vt">${n} · ${esc(a.centro)}${esPrestamo(a) ? ' <span class="act-chip act-c-pres">Préstamo</span>' : ''}</h3><small>${esc(a.fecha)} · ${esc(a.bodegaOrigen)} · ${(a.items || []).length} ${ox ? 'balones' : 'productos'}</small> ${estado}</div>${'' /* guardian-ok: n = esc(a.numero); estado es HTML fijo */}
            <div class="act-vb">${ox ? '' : `<button type="button" class="btn btn-outline act-pick" data-n="${n}"><i class="ph-bold ph-list-checks"></i> Hoja de picking</button>`}${ox || a.estado === 'ANULADA' ? '' : `<button type="button" class="btn btn-outline act-etq" data-n="${n}"><i class="ph-bold ph-tag"></i> Etiquetar</button>`}<details class="act-mas"><summary class="btn btn-outline" aria-haspopup="menu"><i class="ph-bold ph-download-simple"></i> Descargar ▾</summary><div class="act-mas-m"><button type="button" class="act-dl" data-n="${n}" data-f="pdf">PDF</button><button type="button" class="act-dl" data-n="${n}" data-f="docx">Word</button></div></details>${prim}${verf}${mas}<button type="button" class="btn btn-outline" id="act-vx" aria-label="Cerrar">✕</button></div></div>${'' /* guardian-ok: n = esc(a.numero); prim, verf y mas usan n ya escapado */}
          <div class="act-vcuerpo"><div class="act-vdoc"><p class="act-hint" id="act-vcarga">Preparando el acta…</p></div>
            <aside class="act-vbit"><h4>Bitácora del acta</h4><ol class="act-vtl" id="act-vtl"><li class="act-hint">Cargando…</li></ol></aside></div></div>`;
        document.body.appendChild(o); document.body.style.overflow = 'hidden';
        let urlPdf = null;
        const cerrar = () => { document.removeEventListener('keydown', tec); document.body.style.overflow = ''; if (urlPdf) URL.revokeObjectURL(urlPdf); o.remove(); modalCierre = null; };
        const tec = (k) => { if (k.key === 'Escape') cerrar(); };
        document.addEventListener('keydown', tec); modalCierre = cerrar;
        const bpk = o.querySelector('.act-pick'); if (bpk) bpk.addEventListener('click', () => { if (window.SAR_Pendientes && window.SAR_Pendientes.pickingActa) window.SAR_Pendientes.pickingActa(a); });
        o.querySelector('#act-vx').addEventListener('click', cerrar); o.addEventListener('mousedown', (e) => { if (e.target === o) cerrar(); });
        o.addEventListener('click', (e) => { o.querySelectorAll('.act-mas[open]').forEach(d => { if (!d.contains(e.target) || e.target.closest('.act-mas-m button')) d.open = false; }); });
        accionesActa((sel) => o.querySelectorAll(sel));
        o.querySelector('#act-vx').focus();
        descargar(actaParaDoc(a), 'pdf', { sinBajar: true }).then((r) => {
            if (!document.body.contains(o)) return;
            urlPdf = URL.createObjectURL(new Blob([r.bytes], { type: 'application/pdf' }));
            o.querySelector('.act-vdoc').innerHTML = `<iframe class="act-vpdf" src="${urlPdf}#toolbar=0&navpanes=0" title="Acta ${n}"></iframe><a class="act-vabrir" href="${urlPdf}" target="_blank" rel="noopener">Abrir en una pestaña nueva</a>`;
        }).catch((e) => { const c = o.querySelector('#act-vcarga'); if (c) c.textContent = 'No se pudo mostrar el acta: ' + (e.message || e) + '. Puedes descargarla con el botón Descargar.'; });
        bitacoraActa(a).then((ev) => { const l = o.querySelector('#act-vtl'); if (l) l.innerHTML = ev.map(x => `<li${x.pend ? ' class="pend"' : ''}><b>${esc(x.t)}</b><small>${x.d ? esc(fh(x.d)) : 'pendiente'}</small><span>${esc(x.x)}</span></li>`).join(''); });
    }

    /** Acta de prueba: arma el documento como si se emitiera, sin tocar stock ni órdenes. */
    async function probarActa(formato) {
        leerCampos();
        const b = borrador; if (!b.items.length) { toast('Acta de prueba', 'Agrega al menos un producto.', 'warning'); return; }
        const f = fs(), usuario = usuarioEmail(), hoy = new Date();
        const numero = 'PRUEBA-' + hoy.toISOString().slice(0, 19).replace(/\D/g, '').slice(2);
        let items = b.items.map(i => {
            const cjInf = calcularCajas(i.cantidad, i.porCaja);
            return {
                id: i.id || '', nombre: i.nombre, cantidad: num(i.cantidad),
                ...(i.loteElegido ? { loteElegido: i.loteElegido } : {}),
                ...(num(i.porCaja) > 0 ? { porCaja: Math.floor(num(i.porCaja)) } : {}),
                ...(cjInf.texto ? { detalleCajas: cjInf.texto } : {}),
                ...(b.oc ? { ocI: i.ocI } : {})
            };
        });
        let pendientes = b.pendientes.map(p => ({ nombre: p.nombre, cantidad: num(p.cantidad) }));
        if (b.oc) {
            try {
                const os = await f.getDoc(f.doc(f.collection(db(), 'Seguimiento_OC'), b.oc.id));
                if (os.exists()) {
                    const ls = os.data().lineas || [];
                    items = items.map(i => { const l = ls[i.ocI]; if (!l) return i; const ent = num(l.entregado && l.entregado[b.oc.key]); return { ...i, solicitado: num(l.dist && l.dist[b.oc.key]), entregadoTotal: ent + i.cantidad }; });
                    const yaEn = new Set(items.map(i => i.ocI));
                    ls.forEach((l, idx) => { const p = num(l.dist && l.dist[b.oc.key]) - num(l.entregado && l.entregado[b.oc.key]); if (!yaEn.has(idx) && p > 0) pendientes.push({ nombre: String(l.descripcion || '').toUpperCase(), cantidad: p }); });
                }
            } catch (e) { /* sin la orden: se arma con lo elegido */ }
        }
        const resBodP = resumenBodegas(b.items, b.origen);
        const acta = { numero, fecha: hoy.toISOString().slice(0, 10), centro: (b.centro || '').trim() || 'CENTRO (prueba)', bodegaOrigen: resBodP.texto || '', estado: 'PRUEBA', ...(b.motivo === 'PRESTAMO' ? { motivo: 'PRESTAMO' } : {}), items, pendientes,
            documentos: b.documentos.map(d => ({ tipo: d.tipo, numero: d.numero, detalle: d.detalle || '' })), entrega: { nombre: firma.nombre, cargo: firma.cargo }, recibe: { nombre: (b.recibe && b.recibe.nombre) || '', cargo: (b.recibe && b.recibe.cargo) || '' } };
        const prog = window.SAR_Progreso.iniciar('Generando el acta de prueba…', [`Armando el documento ${formato.toUpperCase()}…`]);
        try { await descargar(actaParaDoc(acta), formato); }
        catch (e) { prog.error(); toast('Acta de prueba', 'No se pudo generar: ' + (e.message || e), 'error'); return; }
        prog.paso('Registrando la prueba en el historial…');
        try {
            await f.runTransaction(db(), async (tx) => {
                window.SAR_Mov.registrar(tx, { type: 'ACTA_PRUEBA', efecto: 'INFO', insumoId: numero, insumoName: 'ACTA DE PRUEBA (sin efecto en stock)', delta: 0, quantity: items.reduce((s, i) => s + num(i.cantidad), 0), bodegaOrigen: String(resBodP.lista[0] || b.origen || '').trim() || 'Bodega Central', bodegaDestino: window.SAR_Mov.centro(acta.centro), user: usuario, document: numero, batch: 'N/A', actaId: numero, sinEfectoStock: true,
                    observacion: `Acta de prueba ${numero} (${formato.toUpperCase()}): ${items.map(i => i.nombre + ' x' + i.cantidad).join('; ')}`.slice(0, 900) }, { f, db: db() });
            });
            prog.listo(`Acta de prueba ${numero} generada (sin descontar stock)`, { informe: true });
        } catch (e) { prog.error(); toast('Acta de prueba', 'Se generó el documento, pero no se pudo registrar en el historial: ' + (e.message || e), 'warning'); }
    }

    let emitiendo = false;
    /** Acta de antes del sistema: queda como HIS-N°, con su fecha original, y descuenta el stock de inmediato. */
    async function emitirHistorica() {
        const h = borrador.historica || {};
        if (!String(h.folio || '').trim()) { toast('Falta el N° del acta', 'Escribe el número de tu acta anterior.', 'warning'); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(h.fecha || '')) { toast('Falta la fecha', 'Indica la fecha original del acta.', 'warning'); return; }
        if (h.fecha > new Date().toISOString().slice(0, 10)) { toast('Fecha futura', 'La fecha original no puede ser posterior a hoy.', 'warning'); return; }
        const total = borrador.items.reduce((s, i) => s + num(i.cantidad), 0);
        const resBodH = resumenBodegas(borrador.items, borrador.origen);
        if (!(await preg({ titulo: `¿Registrar el acta histórica ${String(h.folio)}?`, texto: `Del ${esc(h.fecha)} para <b>${esc(borrador.centro.trim())}</b>: ${borrador.items.length} productos (${total} unidades).<br>El stock de <b>${esc(resBodH.texto)}</b> <b>se descuenta ahora</b> (por lote que vence primero), porque esa entrega ya ocurrió.`, si: 'Registrar', no: 'Cancelar' }))) return;
        emitiendo = true; const btn = document.getElementById('act-emitir'); if (btn) btn.disabled = true;
        const prog = window.SAR_Progreso.iniciar('Registrando el acta histórica…', ['Descontando el stock…']);
        try {
            const centroNuevo = borrador.centro;
            const acta = await emitir(borrador, usuarioEmail(), { historica: { folio: String(h.folio).trim(), fecha: h.fecha } });
            guardarCentro(centroNuevo).catch(() => {});
            borrador = { ...vacio(), origen: borrador.origen, centro: '' }; guardarBorrador();
            await Promise.all([cargarStock(), cargarHistorial()]);
            pintar();
            toast('Acta histórica registrada', `${acta.numero} · stock descontado. Puedes subirle el acta firmada desde «Actas emitidas».`, 'success');
            prog.listo(`Acta histórica ${acta.numero} registrada y stock descontado`, { informe: true });
        } catch (e) { prog.error(); toast('No se registró', e.message, 'error'); if (btn) btn.disabled = false; }
        finally { emitiendo = false; }
    }

    async function onEmitir() {
        if (emitiendo) return;
        leerCampos();
        const errores = validarBorrador(borrador);
        if (errores.length) { toast('Revisa el acta', errores[0], 'warning'); return; }
        if (borrador.historica && borrador.historica.on) return emitirHistorica();
        const total = borrador.items.reduce((s, i) => s + num(i.cantidad), 0);
        const resBodE = resumenBodegas(borrador.items, borrador.origen);
        const sin = borrador.items.map(i => ({ n: i.nombre, f: Math.max(0, num(i.cantidad) - num(i.stock)) })).filter(x => x.f > 0);
        const avisoSin = sin.length ? `<span class="sar-conf__aviso"><b>Sin respaldo en sistema</b> (${sin.length}): quedan como sobregiro hasta cuadrar con la OC/SDC.</span>` : '';
        const prE = borrador.motivo === 'PRESTAMO', notaPr = prE ? '<br><b>Préstamo:</b> al confirmar la entrega cada producto queda pendiente de devolución (no cuenta como consumo).' : '';
        if (!(await preg({ titulo: prE ? '¿Emitir el acta de préstamo?' : '¿Emitir el acta?', texto: `${prE ? 'Préstamo a' : 'Para'} <b>${esc(borrador.centro.trim())}</b> con ${borrador.items.length} productos (${total} unidades) desde <b>${esc(resBodE.texto)}</b>.<br>El stock <b>no se descuenta ahora</b>: queda reservado en cada bodega hasta que subas el acta firmada (en «Actas emitidas»).${notaPr}${avisoSin}`, lineas: sin.map(x => `${esc(x.n)}: <b>${x.f}</b> u. sin respaldo`), si: 'Emitir acta', no: 'Revisar' }))) return;
        /* v21.248: sin internet el acta queda en la cola del teléfono con folio provisional AE-P y PDF provisional para firmar;
           al volver la conexión se emite con su AE definitivo y reserva el stock (lo que falte queda como sobregiro, igual que con internet). */
        if (window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) {
            if (borrador.oc) { toast('Sin internet', 'Las actas de una orden de compra necesitan internet (validan lo recibido de la orden). Emítela al volver la conexión; el borrador queda guardado.', 'warning'); return; }
            const fol = window.SAR_Folio ? window.SAR_Folio.provisional('AE') : 'AE-P-' + Date.now().toString(36).toUpperCase(), b = JSON.parse(JSON.stringify({ ...borrador, folioProvisional: fol, entrega: { nombre: firma.nombre, cargo: firma.cargo } }));   /* la misma firma del PDF provisional */
            (b.items || []).forEach(i => { delete i.imagen; if (!i.bodega) i.bodega = borrador.origen; });   /* las fotos no viajan en la cola (espacio del teléfono) */
            try { window.SAR_Cola.encolar({ tipo: 'acta-emitir', titulo: `Acta ${fol} · ${String(borrador.centro).trim()} · ${total} u.`, datos: { b, usuario: usuarioEmail(), en: new Date().toISOString() } }); }
            catch (e) { toast('No se guardó en el teléfono', (e.message || e) + ' El borrador sigue aquí: libera espacio o espera la conexión.', 'error'); return; }
            guardarCentro(borrador.centro).catch(() => {});
            const local = { numero: `${fol} (PROVISIONAL)`, fecha: new Date().toISOString().slice(0, 10), ...(borrador.motivo === 'PRESTAMO' ? { motivo: 'PRESTAMO' } : {}), centro: borrador.centro.trim(), bodegaOrigen: resBodE.texto, estado: 'EMITIDA', items: borrador.items.map(i => { const cjInf = calcularCajas(i.cantidad, i.porCaja); return { id: i.id || null, nombre: i.nombre, bodega: bodegaDe(i, borrador.origen), cantidad: num(i.cantidad), ...(i.loteElegido ? { loteElegido: i.loteElegido } : {}), ...(num(i.porCaja) > 0 ? { porCaja: Math.floor(num(i.porCaja)) } : {}), ...(cjInf.texto ? { detalleCajas: cjInf.texto } : {}), ...(i.codigo ? { codigo: i.codigo } : {}), ...(i.solicitado != null ? { solicitado: num(i.solicitado) } : {}) }; }), pendientes: (borrador.pendientes || []).map(p => ({ nombre: p.nombre, cantidad: num(p.cantidad) })), documentos: (borrador.documentos || []).map(d => ({ tipo: d.tipo, numero: d.numero, detalle: d.detalle || '' })), entrega: { nombre: firma.nombre, cargo: firma.cargo }, recibe: { nombre: (borrador.recibe && borrador.recibe.nombre) || '', cargo: (borrador.recibe && borrador.recibe.cargo) || '' }, creadoEn: new Date().toISOString() };
            borrador = { ...vacio(), origen: borrador.origen, centro: '' }; guardarBorrador(); pintar();
            toast('Sin internet: acta en cola', `${fol}: se emitirá con su número AE definitivo apenas vuelva la conexión (mantén el Visor abierto). Puedes imprimir el PDF provisional para firmar.`, 'info');
            try { await descargar(actaParaDoc(local), 'pdf'); } catch (e) { toast('PDF provisional', 'No se pudo generar sin internet: ' + (e.message || e), 'warning'); }
            return;
        }
        emitiendo = true; const btn = document.getElementById('act-emitir'); if (btn) btn.disabled = true;
        const prog = window.SAR_Progreso.iniciar('Emitiendo el acta de entrega…', ['Numerando el acta…']);
        try {
            const centroNuevo = borrador.centro;
            const acta = await emitirDiferido(borrador, usuarioEmail());
            prog.paso('Generando el documento PDF…');
            guardarCentro(centroNuevo).catch(() => {});
            toast('Acta emitida', `${acta.numero} · el stock sale al subir el acta firmada.`, 'success');
            borrador = { ...vacio(), origen: borrador.origen, centro: '' }; guardarBorrador();
            await Promise.all([cargarStock(), cargarHistorial()]);
            pintar();
            try {
                const r = await descargar(actaParaDoc(acta), 'pdf');
                if (r && window.SAR_Avisos) window.SAR_Avisos.avisarActa('emision', acta, { pdf: r }).then(av => { if (av.estado === 'enviado') toast('Correo enviado', 'Aviso del acta enviado a los 3 correos con el PDF adjunto.', 'success'); else if (av.estado === 'programado') toast('Correo programado', av.detalle, 'info'); else if (av.estado !== 'sin_configurar') toast('Correo no enviado', av.detalle || 'No se pudo enviar el aviso del acta.', 'warning'); });
                if (r && acta.oc && acta.oc.id && window.SAR_SeguimientoOC && window.SAR_SeguimientoOC.guardarArchivo) {   // queda adosada a la orden
                    try { await window.SAR_SeguimientoOC.guardarArchivo(acta.oc.id, { nombre: r.nombre, categoria: 'Acta de entrega ' + acta.numero, bytes: r.bytes }); toast('Acta guardada en la orden', `Quedó en los archivos de la OC ${acta.oc.numeroOC || ''}.`, 'success'); }
                    catch (e2) { toast('Acta no guardada en la orden', e2.message || String(e2), 'warning'); }
                }
            } catch (e) { toast('Descarga', 'El acta se emitió, pero el PDF no se pudo generar: ' + e.message + ' Descárgalo desde "Actas emitidas".', 'warning'); }
            prog.listo(`Acta ${acta.numero} emitida · pendiente de confirmar la entrega`, { informe: true });
            if (window.SAR_Bultos && typeof window.SAR_Bultos.etiquetar === 'function' && acta.tipo !== 'OXIGENO') {
                setTimeout(async () => {
                    try {
                        const siEtq = await preg({ titulo: `¿Etiquetar bultos del acta ${acta.numero}?`, texto: `El acta para <b>${esc(acta.centro)}</b> ya está emitida. Puedes etiquetar sus cajas (100×60 o 50×30 mm) antes de despachar y confirmar la entrega.`, si: 'Etiquetar ahora', no: 'Más tarde' });
                        if (siEtq) etiquetarActa(acta.numero, acta);
                    } catch (e2) { /* cierre */ }
                }, 450);
            }
        } catch (e) { prog.error(); toast('No se emitió', e.message, 'error'); if (btn) btn.disabled = false; }
        finally { emitiendo = false; }
    }

    if (window.SAR_Cola && window.SAR_Cola.registrar) window.SAR_Cola.registrar('acta-emitir', async (d, op) => {
        const a = await emitirDiferido(d.b, d.usuario || usuarioEmail(), { opId: op.id });
        if (a && !a.yaHecha) { toast('Acta emitida (hecha sin internet)', `${d.b.folioProvisional} quedó como ${a.numero}. Descarga el PDF definitivo desde «Actas emitidas».`, 'success'); try { await Promise.all([cargarStock(), cargarHistorial()]); pintar(); } catch (e) { /* pantalla cerrada */ } }
    });
    async function abrir() {
        const r = root(); if (!r) return;
        const f = leerFirma(); if (f) firma = f;
        borrador = cargarBorrador();
        r.innerHTML = (window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando las actas y el stock…') : 'Cargando las actas y el stock…');
        try {
            if (window.SAR_Imagenes) window.SAR_Imagenes.cargar().catch(() => {});
            await Promise.all([cargarCatalogo(), cargarBodegas(), cargarCentros(), cargarHistorial().catch(() => { historial = []; }), window.SAR_PrestamosOtorgados ? window.SAR_PrestamosOtorgados.pendientes().catch(() => []) : null]);
            if (!borrador.origen) { const c = bodegas.find(b => /central/i.test(b.name)); if (c) borrador.origen = c.name; }
            else if (!bodegas.some(b => b.name === borrador.origen)) { const c = bodegas.find(b => /central/i.test(b.name)); borrador.origen = c ? c.name : null; }
            if (borrador.origen) (borrador.items || []).forEach(i => { if (!i.bodega) i.bodega = borrador.origen; });
            await cargarStock();
            (borrador.items || []).forEach(it => {
                if (!it.id) return;
                const sLive = stock.find(x => x.id === it.id);
                if (sLive) {
                    it.lotesDisponibles = (sLive.batches || []).filter(b => num(b.quantity) > 0);
                    if (!it.porCaja && num(sLive.unidadesPorCaja) > 0) it.porCaja = Math.floor(num(sLive.unidadesPorCaja));
                }
            });
            if (precarga) {   // viene de "Pendientes por entregar": el acta queda lista con lo que hay en stock
                const pc = precarga; precarga = null; borrador.centro = pc.centro; borrador.items = []; borrador.dist = pc.dist || null;
                pc.lista.forEach(p => {
                    const s = stock.find(x => (p.codigo && String(x.codigo).replace(/\D/g, '') === String(p.codigo).replace(/\D/g, '')) || normN(x.name) === normN(p.nombre));
                    const dI = p.distI != null ? { distI: p.distI } : {};
                    if (!s || !(s.disp > 0)) { if (p.sinStock) borrador.items.push({ id: null, manual: true, bodega: borrador.origen, nombre: String(p.nombre || '').toUpperCase(), codigo: p.codigo || '', cantidad: 0, solicitado: num(p.pendiente), stock: 0, ...dI }); return; }
                    const c = Math.min(num(p.entregable), s.disp); borrador.items.push({ id: s.id, nombre: s.name, bodega: borrador.origen, codigo: s.codigo || p.codigo || '', cantidad: c, solicitado: num(p.pendiente) > c ? num(p.pendiente) : 0, stock: s.disp, controlado: s.controlado, ...armarMetaStockItem(s, c), ...dI });
                });
                guardarBorrador(); if (!borrador.items.length) toast('Pendientes', 'No encontré esos productos en la bodega de origen elegida.', 'warning');
            }
        } catch (e) { r.innerHTML = `<p class="act-err" style="padding:24px;">No se pudo cargar: ${esc(e.message)}</p>`; return; }
        pintar();
    }

    let precarga = null, manualImg = '', manualAbierto = false;
    const vistaMImg = () => manualImg ? `<img src="${esc(manualImg)}" alt="" class="act-mimg-v"><button type="button" class="btn btn-outline btn-sm" id="act-mimg-q">Quitar</button>` : '<small>WEBP, JPG, PNG… (queda en el catálogo)</small>';
    function precargar(centro, lista, dist) { precarga = { centro, lista: lista || [], dist: dist || null }; if (window.location.hash === '#view-actas-entrega') abrir(); else window.location.hash = 'view-actas-entrega'; }
    window.SAR_ActasEntrega = { precargar, recargarStock: async () => { await cargarStock(); if (typeof pintar === 'function') pintar(); }, ver: verActa, verPorNumero: async (n) => { let a = historial.find(x => x.numero === n); if (!a) { await cargarHistorial(); a = historial.find(x => x.numero === n); } if (!a) { try { const sn = await fs().getDoc(fs().doc(fs().collection(db(), 'Actas_Entrega'), n)); if (sn.exists()) a = { id: sn.id, ...sn.data() }; } catch (e) { /* sin lectura */ } } return verActa(n, a); }, prepararLineasBultosActa, etiquetarActa, avisarFirmada: (a, file) => file.arrayBuffer().then(buf => window.SAR_Avisos && window.SAR_Avisos.avisarActa('firmada', a, { firmada: { bytes: new Uint8Array(buf), mime: file.type, nombre: file.name } })), listaCentros, abrir, bodegaDe, resumenBodegas, calcularCajas, ordenarLotesConPreferido, ordenarConPref, planReserva, planificar, cuadrar, restaurarConSobregiro, detalleDe, descargarActa: (a, f) => descargar(actaParaDoc(a), f), descontarFEFO, restaurarLotes, numeroActa, validarBorrador, emitir, emitirDiferido, anular, reservarEn, reservarAntiguas, confirmarEntrega, lotesDeDoc, subirFirmada, verRespaldo, descargarRespaldo: (a) => verRespaldo(a, true) };
    if (typeof module !== 'undefined') module.exports = window.SAR_ActasEntrega;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : { body: { dataset: {} } });
