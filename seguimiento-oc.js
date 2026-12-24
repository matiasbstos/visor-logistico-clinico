/* ==========================================================================
   SEGUIMIENTO DE ÓRDENES DE COMPRA (v20.36)
   --------------------------------------------------------------------------
   Para órdenes de compra de Mercado Público que reúnen varios memos / CDP de
   distintos centros (ej. 1298355-840-AG26): se ingresa la OC con su cuadro de
   distribución, se registran las recepciones, se ven las discrepancias (pedido vs
   recibido y plazo vencido), se dejan notas y, cada vez que se registra una
   notificación, se envía un correo a la lista de destinatarios.

   Datos (no se guardan datos de pacientes):
   - Seguimiento_OC/{id}              la OC, sus columnas (memo/CDP por centro), líneas y recibido.
   - Seguimiento_OC/{id}/Eventos/*    bitácora INMUTABLE (notas, recepciones, multa, correos).
   - Config_Correo/principal          URL + token del envío de correo y destinatarios base.
   Envío de correo: Google Apps Script propio (sin plan Blaze); si no está configurado,
   se abre un borrador en el correo del usuario.
   ========================================================================== */
(function (window, document) {
    'use strict';

    const fs = () => window.firebaseFirestore;
    const db = () => window.firebaseDb;
    const esc = (s) => (window.escapeHTML ? window.escapeHTML(String(s == null ? '' : s)) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const rol = () => String(document.body.dataset.userRole || '').toLowerCase();
    const esAdmin = () => ['admin', 'administrador', 'global', 'superadmin'].includes(rol());
    const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
    const num = (v) => Number(v) || 0;
    const slug = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    const peso = (n) => '$' + Math.round(num(n)).toLocaleString('es-CL');
    const CENTRO_PROPIO = 'SAR';
    const esCentroPropio = (c) => {
        const t = String((c && c.centro) || '').toUpperCase().trim();
        if (t === CENTRO_PROPIO) return true;
        if (/(^|[^A-Z])SAR([^A-Z]|$)/.test(t) && !/CESFAM|POSTA|COSAM|CECOSF/i.test(t)) return true;
        return !t && /(^|[^A-Z])SAR([^A-Z]|$)/i.test(String((c && c.financiamiento) || ''));
    };
    const columnasPropias = (oc) => {
        const all = oc && Array.isArray(oc.columnas) ? oc.columnas : [];
        const propias = all.filter(esCentroPropio);
        return propias.length ? propias : all;
    };

    // ---------------------------------------------------------------
    // Días hábiles (lunes a viernes sin feriados). Feriados de Chile 2026 verificados;
    // los de otros años se agregan en Configuración de correo/feriados (feriadosExtra).
    // ---------------------------------------------------------------
    const FERIADOS_BASE = ['2026-01-01', '2026-04-03', '2026-04-04', '2026-05-01', '2026-05-21', '2026-06-20', '2026-06-29', '2026-07-16',
        '2026-08-15', '2026-09-18', '2026-09-19', '2026-10-12', '2026-10-31', '2026-11-01', '2026-12-08', '2026-12-25',
        // 2027: solo feriados que caen de lunes a viernes (los de fin de semana no cambian los días hábiles)
        '2027-01-01', '2027-03-26', '2027-05-21', '2027-06-28', '2027-07-16', '2027-10-11', '2027-11-01', '2027-12-08'];
    let feriados = new Set(FERIADOS_BASE);
    function setFeriadosExtra(lista) { feriados = new Set([...FERIADOS_BASE, ...(Array.isArray(lista) ? lista : [])]); }
    const pad = (n) => String(n).padStart(2, '0');
    const aISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const deISO = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1, 12); };
    const hoyISO = () => aISO(new Date());
    function esHabil(d) { const w = d.getDay(); return w !== 0 && w !== 6 && !feriados.has(aISO(d)); }
    /** Fecha en que vence un plazo de `n` días hábiles contados desde el día siguiente a `desdeISO`. */
    function sumarHabiles(desdeISO, n) {
        const d = deISO(desdeISO); let c = 0;
        while (c < n) { d.setDate(d.getDate() + 1); if (esHabil(d)) c++; }
        return aISO(d);
    }
    /** Días hábiles en el tramo (desde, hasta]. Negativo si hasta < desde. */
    function habilesEntre(desdeISO, hastaISO) {
        if (hastaISO === desdeISO) return 0;
        const sg = hastaISO > desdeISO ? 1 : -1;
        let a = deISO(desdeISO), b = deISO(hastaISO), c = 0;
        if (sg < 0) [a, b] = [b, a];
        while (a < b) { a.setDate(a.getDate() + 1); if (esHabil(a)) c++; }
        return sg * c;
    }

    // ---------------------------------------------------------------
    // Cálculos de la OC (puros)
    // ---------------------------------------------------------------
    function centrosDe(oc) {
        const m = {};
        (oc.columnas || []).forEach(c => { const nm = esCentroPropio(c) ? CENTRO_PROPIO : (c.centro || 'Sin centro'); (m[nm] = m[nm] || { centro: nm, columnas: [] }).columnas.push(c); });
        return Object.values(m);
    }
    function totalesPorCentro(oc) {
        return centrosDe(oc).map(ce => {
            let pedido = 0, recibido = 0, netoPend = 0, netoTotal = 0;
            (oc.lineas || []).forEach(l => ce.columnas.forEach(c => {
                const p = num(l.dist && l.dist[c.key]), r = num(l.recibido && l.recibido[c.key]);
                pedido += p; recibido += Math.min(p, r); netoTotal += p * num(l.valorNeto); netoPend += Math.max(0, p - r) * num(l.valorNeto);
            }));
            return { centro: ce.centro, pedido, recibido, pendiente: Math.max(0, pedido - recibido), netoPend, netoTotal, completo: pedido > 0 && recibido >= pedido };
        });
    }
    /** Entregas por columna (centro/memo): pedido, recibido, en stock, entregado y lo que falta. Puro. */
    function estadoEntregas(oc) {
        return (oc.columnas || []).map(c => {
            let pedido = 0, recibido = 0, ingresado = 0, entregado = 0, entregable = 0;
            (oc.lineas || []).forEach(l => {
                const p = num(l.dist && l.dist[c.key]), r = num(l.recibido && l.recibido[c.key]), g = num(l.ingresado && l.ingresado[c.key]), e = num(l.entregado && l.entregado[c.key]);
                pedido += p; recibido += r; ingresado += g; entregado += e; entregable += Math.max(0, g - e);
            });
            const estado = pedido > 0 && entregado >= pedido ? 'ENTREGADO' : entregado > 0 ? 'PARCIAL' : entregable > 0 ? 'EN_STOCK' : recibido > 0 ? 'RECIBIDO' : 'SIN_RECIBIR';
            return { key: c.key, centro: c.centro, memo: c.memo, cdp: c.cdp, pedido, recibido, ingresado, entregado, entregable, pendiente: Math.max(0, pedido - entregado), estado };
        });
    }
    const ETIQ_ENTREGA = { ENTREGADO: 'Entregado completo', PARCIAL: 'Entrega parcial', EN_STOCK: 'En bodega, listo para entregar', RECIBIDO: 'Recibido (sin ingresar a stock)', SIN_RECIBIR: 'Aún no llega' };
    function estadoLinea(pedido, recibido) {
        if (pedido <= 0 && recibido <= 0) return 'sin';
        if (recibido <= 0) return 'pendiente';
        if (recibido > pedido) return 'exceso';
        return recibido === pedido ? 'completo' : 'parcial';
    }
    /** Estado del plazo respecto de hoy. */
    function estadoPlazo(oc, hoy) {
        hoy = hoy || hoyISO();
        const recibida = (oc.lineas || []).some(l => Object.values(l.recibido || {}).some(v => num(v) > 0));   // si ya llegó mercadería, la orden fue aceptada de hecho
        const limite = oc.fechaLimite || (oc.aceptada ? sumarHabiles(oc.aceptada, num(oc.plazoDiasHabiles) || 5) : (recibida && oc.emitida ? sumarHabiles(oc.emitida, num(oc.plazoDiasHabiles) || 5) : ''));
        const tot = totalesPorCentro(oc);
        const pendiente = tot.some(t => t.pendiente > 0);
        if (oc.cerrada) return { codigo: 'CERRADA', limite, texto: 'Seguimiento cerrado', atraso: 0 };
        if (!pendiente && tot.length) return { codigo: 'COMPLETA', limite, texto: 'Recibida completa', atraso: 0 };
        if (!oc.aceptada && !recibida && !oc.prorroga) {   /* un nuevo plazo aceptado por correo implica que la orden sigue en pie */
            const lim = oc.aceptarLimite || '';
            if (lim && hoy > lim) return { codigo: 'ACEPT_VENCIDA', limite: lim, texto: 'Aceptación vencida: el proveedor no ha aceptado', atraso: 0 };
            return { codigo: 'POR_ACEPTAR', limite: lim, texto: lim ? `Por aceptar hasta el ${fmtFecha(lim)}` : 'Por aceptar', atraso: 0 };
        }
        if (!limite) return { codigo: 'EN_PLAZO', limite: '', restan: null, texto: 'Sin fecha de entrega' };   /* llegó mercadería sin fecha de emisión ni aceptación: no se puede calcular el plazo (antes salía «Atrasada» con días sin sentido) */
        if (hoy > limite) { const a = habilesEntre(limite, hoy); return { codigo: 'ATRASADA', limite, atraso: a, texto: `Atrasada ${a} día${a === 1 ? '' : 's'} hábil${a === 1 ? '' : 'es'}` }; }
        const r = habilesEntre(hoy, limite);
        return { codigo: 'EN_PLAZO', limite, restan: r, texto: r === 0 ? 'Vence hoy' : `Vence en ${r} día${r === 1 ? '' : 's'} hábil${r === 1 ? '' : 'es'}` };
    }
    /** Lista de discrepancias a revisar (nivel: alto / medio / info). */
    function discrepancias(oc, hoy) {
        const out = [], pl = estadoPlazo(oc, hoy), tot = totalesPorCentro(oc);
        if (pl.codigo === 'ACEPT_VENCIDA') out.push({ nivel: 'alto', tipo: 'aceptacion', texto: `El proveedor no aceptó la orden dentro del plazo (hasta el ${fmtFecha(pl.limite)}). Revisa en Mercado Público o contáctalo.` });
        (oc.incidencias || []).filter(i => i.estado === 'ABIERTA').forEach(i => out.push({ nivel: 'alto', tipo: 'incidencia', texto: `Incidencia abierta (${INCIDENCIAS[i.tipo] || i.tipo}) — ${i.producto}${i.detalle ? ': ' + i.detalle : ''}.` }));
        if (pl.codigo === 'ATRASADA') {
            const pend = tot.filter(t => t.pendiente > 0);
            out.push({ nivel: 'alto', tipo: 'atraso', texto: `Plazo vencido el ${fmtFecha(pl.limite)}: ${pl.texto}. Sin recibir completo: ${pend.map(t => `${t.centro} (${t.pendiente} un.)`).join(', ')}.` });
        }
        (oc.lineas || []).forEach(l => (oc.columnas || []).forEach(c => {
            const p = num(l.dist && l.dist[c.key]), r = num(l.recibido && l.recibido[c.key]);
            const e = estadoLinea(p, r);
            if (e === 'exceso') out.push({ nivel: 'alto', tipo: 'exceso', texto: `Llegó de más — ${c.centro}: ${l.descripcion} (pedido ${p}, recibido ${r}).` });
            else if (e === 'parcial') out.push({ nivel: 'medio', tipo: 'parcial', texto: `Recepción parcial — ${c.centro}: ${l.descripcion} (${r} de ${p}).` });
        }));
        (oc.lineas || []).forEach(l => {
            if (l.totalDeclarado != null) {
                const s = (oc.columnas || []).reduce((t, c) => t + num(l.dist && l.dist[c.key]), 0);
                if (s !== num(l.totalDeclarado)) out.push({ nivel: 'medio', tipo: 'cuadro', texto: `El cuadro no cuadra — ${l.descripcion}: suma por centro ${s}, total declarado ${l.totalDeclarado}.` });
            }
        });
        return out;
    }

    // ---------------------------------------------------------------
    // Lista por categorías (DECISIONES 4.326). Categorías excluyentes, asignadas en este orden:
    //   1 atencion    ACEPT_VENCIDA, ATRASADA o discrepancia de nivel alto (incluye una COMPLETA con incidencia abierta o que llegó de más)
    //   2 por_aceptar POR_ACEPTAR
    //   3 en_camino   EN_PLAZO sin nada recibido
    //   4 parcial     EN_PLAZO con algo recibido
    //   5 recibidas   COMPLETA y CERRADA (incluidas las históricas): el archivo
    // ---------------------------------------------------------------
    const CATEGORIAS_OC = [
        { k: 'atencion', t: 'Requiere atención', ico: 'ph-warning-circle' },
        { k: 'por_aceptar', t: 'Por aceptar', ico: 'ph-hourglass-medium' },
        { k: 'en_camino', t: 'En camino', ico: 'ph-truck' },
        { k: 'parcial', t: 'Recepción parcial', ico: 'ph-package' },
        { k: 'recibidas', t: 'Recibidas', ico: 'ph-archive' }];
    const EN_CURSO = ['atencion', 'por_aceptar', 'en_camino', 'parcial'];
    const diasCorridos = (desde, hasta) => Math.round((deISO(hasta) - deISO(desde)) / 864e5);
    const fechaCorta = (iso) => iso ? fmtFecha(iso).slice(0, 5) : '';
    /* Memoria por orden: estadoPlazo, discrepancias y lo demás de la tarjeta no se recalculan con cada tecla del buscador.
       Clave: el objeto de la OC (cada cambio en tiempo real trae uno nuevo) + su actualizadoEn/updatedAt + el día + los feriados. */
    const memoOC = typeof WeakMap === 'function' ? new WeakMap() : null;
    const sello = (v) => { try { return v && v.toMillis ? v.toMillis() : v && v.seconds != null ? v.seconds + '.' + (v.nanoseconds || 0) : v instanceof Date ? v.getTime() : String(v == null ? '' : v); } catch (e) { return ''; } };
    /** Categoría de una orden y los textos de su tarjeta (con memoria por OC). Pura (hoy = 'AAAA-MM-DD'). */
    function clasificarOC(oc, hoy) {
        hoy = hoy || hoyISO();
        const clave = `${sello(oc.actualizadoEn)}|${sello(oc.updatedAt)}|${hoy}|${feriados.size}`, m = memoOC && oc && typeof oc === 'object' ? memoOC.get(oc) : null;
        if (m && m.clave === clave) return m.r;
        const r = clasificarOCsinMemo(oc, hoy);
        if (memoOC && oc && typeof oc === 'object') memoOC.set(oc, { clave, r });
        return r;
    }
    function clasificarOCsinMemo(oc, hoy) {
        const pl = estadoPlazo(oc, hoy), disc = discrepancias(oc, hoy), tot = totalesPorCentro(oc);
        const mio = tot.find(t => t.centro === CENTRO_PROPIO) || tot[0] || null;
        const recibido = (oc.lineas || []).some(l => Object.values(l.recibido || {}).some(v => num(v) > 0));
        const alto = disc.some(d => d.nivel === 'alto'), incidencia = disc.some(d => d.tipo === 'incidencia');
        /* discrepancias de la mercadería (el atraso y la aceptación ya los dice el estado); lo parcial cuenta solo si el plazo venció */
        const nDisc = disc.filter(d => d.tipo === 'incidencia' || d.tipo === 'exceso' || d.tipo === 'cuadro' || (d.tipo === 'parcial' && pl.codigo === 'ATRASADA')).length;
        let cat;
        if (pl.codigo === 'CERRADA') cat = 'recibidas';
        else if (pl.codigo === 'COMPLETA') cat = alto ? 'atencion' : 'recibidas';
        else if (pl.codigo === 'ACEPT_VENCIDA' || pl.codigo === 'ATRASADA' || alto) cat = 'atencion';
        else if (pl.codigo === 'POR_ACEPTAR') cat = 'por_aceptar';
        else cat = recibido ? 'parcial' : 'en_camino';
        const motivo = incidencia ? 'Incidencia abierta' : 'Llegó de más', masCierre = 'Llegó de más: cierra el seguimiento';
        let estado = '', plazo = '';
        if (pl.codigo === 'ACEPT_VENCIDA') { const d = Math.max(1, diasCorridos(pl.limite, hoy)); estado = `Aceptación vencida hace ${d} día${d === 1 ? '' : 's'}`; plazo = `Reclamar al proveedor · aceptaba hasta el ${fechaCorta(pl.limite)}`; }
        else if (pl.codigo === 'ATRASADA') { estado = pl.texto; plazo = `Debía llegar el ${fechaCorta(pl.limite)}`; }
        else if (pl.codigo === 'POR_ACEPTAR') { estado = cat === 'atencion' ? motivo : 'Por aceptar'; plazo = !pl.limite ? 'Sin fecha límite de aceptación' : pl.limite === hoy ? `Acepta hasta hoy ${fechaCorta(pl.limite)}` : `Acepta hasta el ${fechaCorta(pl.limite)}`; }
        else if (pl.codigo === 'EN_PLAZO') { estado = cat === 'atencion' ? motivo : recibido ? 'Recepción parcial' : 'En camino'; plazo = !pl.limite ? 'Sin fecha de entrega' : pl.restan === 0 ? `Vence hoy · ${fechaCorta(pl.limite)}` : `${pl.texto} · ${fechaCorta(pl.limite)}`; }
        else if (pl.codigo === 'COMPLETA') { estado = cat !== 'atencion' ? 'Recibida completa' : incidencia ? motivo : masCierre; plazo = cat !== 'atencion' ? '' : incidencia ? 'Recibida completa: falta resolver la incidencia' : 'Recibida completa'; }
        else estado = 'Cerrada';
        const semana = (pl.codigo === 'POR_ACEPTAR' || pl.codigo === 'EN_PLAZO') && !!pl.limite && pl.limite >= hoy && pl.limite <= sumarDias(hoy, 6);   /* de hoy a 6 días más: 7 días corridos */
        const fechaArchivo = oc.ultimaRecepcion || (oc.recepcionHistorica && oc.recepcionHistorica.fecha) || pl.limite || oc.emitida || '';
        const busca = norm([oc.numeroOC, oc.proveedor, oc.descripcion, estado, ...(oc.lineas || []).map(l => `${l.descripcion || ''} ${l.codigoMP || ''}`)].join(' '));
        /* aviso de la tarjeta: una COMPLETA que llegó de más queda en «Requiere atención» hasta cerrar el seguimiento, y el aviso lo dice */
        const aviso = !nDisc ? '' : pl.codigo === 'COMPLETA' && cat === 'atencion' && !incidencia ? masCierre : `${nDisc} discrepancia${nDisc === 1 ? '' : 's'}`;
        return { oc, pl, cat, mio, recibido, nDisc, aviso, estado, plazo, semana, limite: pl.limite || '', fechaArchivo, busca, historica: !!oc.historica, cerrada: pl.codigo === 'CERRADA' };
    }
    /** Clasifica, filtra (texto, solo con discrepancias, vencen esta semana) y ordena. Pura.
     *  Pendientes: por plazo ascendente (sin fecha al final). Recibidas: la más reciente primero. */
    function agruparOC(ordenes, hoy, filtro) {
        filtro = filtro || {}; hoy = hoy || hoyISO();
        const todas = (ordenes || []).map(oc => clasificarOC(oc, hoy));
        const palabras = norm(filtro.q || '').split(' ').filter(Boolean);
        const vis = todas.filter(x => palabras.every(w => x.busca.includes(w)) && (!filtro.disc || x.nDisc > 0) && (!filtro.semana || x.semana));
        const porPlazo = (a, b) => (a.limite ? 0 : 1) - (b.limite ? 0 : 1) || a.limite.localeCompare(b.limite) || String(a.oc.numeroOC || '').localeCompare(String(b.oc.numeroOC || ''), 'es', { numeric: true });
        const grupos = {}; CATEGORIAS_OC.forEach(c => { grupos[c.k] = []; });
        vis.forEach(x => grupos[x.cat].push(x));
        EN_CURSO.forEach(k => grupos[k].sort(porPlazo));
        grupos.recibidas.sort((a, b) => String(b.fechaArchivo).localeCompare(String(a.fechaArchivo)) || String(b.oc.numeroOC || '').localeCompare(String(a.oc.numeroOC || ''), 'es', { numeric: true }));
        const enCurso = todas.filter(x => x.cat !== 'recibidas');
        return {
            grupos, total: vis.length,
            cuenta: Object.fromEntries([['curso', EN_CURSO.reduce((t, k) => t + grupos[k].length, 0)], ...CATEGORIAS_OC.map(c => [c.k, grupos[c.k].length])]),
            /* los indicadores no dependen del buscador */
            kpi: { atencion: todas.filter(x => x.cat === 'atencion').length, porRecibir: pendientesDeRecepcion(enCurso.map(x => x.oc)).reduce((t, x) => t + x.pendiente, 0), semana: todas.filter(x => x.semana).length }
        };
    }

    // ---------------------------------------------------------------
    // Lectura del "Cuadro de distribución" (filas de la hoja ya convertidas a arreglos)
    // ---------------------------------------------------------------
    function parsearCuadro(filas) {
        if (!Array.isArray(filas) || filas.length < 3) throw new Error('El archivo no tiene el formato del cuadro de distribución.');
        const cab = filas[0] || [];
        const columnas = [];
        for (let i = 2; i < cab.length; i++) {
            const t = cab[i]; if (!t) continue;
            const m = String(t).replace(/\s+/g, ' ').match(/MEMO\s*N[°º]?\s*(\d+)\s+(.*?)\s+CDP\s*N[°º]?\s*(\d+)/i);
            if (!m) continue;
            columnas.push({ idx: i, memo: m[1], centro: m[2].trim().toUpperCase(), cdp: m[3], key: `${slug(m[2])}-${m[3]}` });
        }
        if (columnas.length) {
            const idxTotal = (filas[1] || []).findIndex(x => /cantidad\s+total/i.test(String(x || '')));
            const lineas = [];
            for (let r = 2; r < filas.length; r++) {
                const f = filas[r] || [];
                if (!f[0] || typeof f[1] !== 'number') { if (lineas.length) break; else continue; }
                const dist = {};
                columnas.forEach(c => { const v = num(f[c.idx]); if (v > 0) dist[c.key] = v; });
                lineas.push({ descripcion: String(f[0]).replace(/\s+/g, ' ').trim(), valorNeto: f[1], dist, recibido: {}, totalDeclarado: idxTotal >= 0 && f[idxTotal] != null ? num(f[idxTotal]) : null });
            }
            if (lineas.length) return { columnas: columnas.map(({ idx, ...c }) => c), lineas };
        }
        /* Modelos modernos de cuadro Excel (MEMO #, SDC°/CDP° multi-columna, encabezados en doble altura y contraparte) */
        const L = window.SAR_Lector;
        if (L && typeof L.extraerDistribucionExcel === 'function') {
            const d = L.extraerDistribucionExcel(filas);
            if (d && d.columnas && d.columnas.length && d.lineas && d.lineas.length) {
                return {
                    columnas: d.columnas,
                    lineas: d.lineas.map(l => ({ ...l, recibido: {} })),
                    numeroOC: d.numeroOC || '',
                    contraparte: d.contraparte || '',
                    contacto: d.contacto || '',
                    emailContacto: d.emailContacto || '',
                    direccionDespacho: d.direccionDespacho || '',
                    notaDespacho: d.notaDespacho || '',
                    totalGeneral: d.totalGeneral || 0,
                    avisos: d.avisos || []
                };
            }
            throw new Error((d && d.avisos && d.avisos[0]) || 'No encontré columnas ni productos válidos en el cuadro de distribución.');
        }
        throw new Error('No encontré las columnas "MEMO N° … CDP N° …" ni "SDC° …" en el Excel.');
    }

    // ---------------------------------------------------------------
    // Correo
    // ---------------------------------------------------------------
    function fmtFecha(iso) { if (!iso) return '—'; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}-${m}-${y}`; }
    function fmtFechaHora(ts) {
        try { const d = ts && ts.toDate ? ts.toDate() : new Date(ts); if (isNaN(d)) return ''; return d.toLocaleDateString('es-CL') + ' ' + d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; }
    }
    function resumenTexto(oc, hoy) {
        const pl = estadoPlazo(oc, hoy), tot = totalesPorCentro(oc);
        return [`OC ${oc.numeroOC}${oc.proveedor ? ' — ' + oc.proveedor : ''}`,
            `Aceptada el ${fmtFecha(oc.aceptada)} · plazo ${num(oc.plazoDiasHabiles) || 5} días hábiles · vence el ${fmtFecha(pl.limite)} · ${pl.texto}.`,
            ...tot.map(t => `- ${t.centro}: recibido ${t.recibido} de ${t.pedido} unidades${t.pendiente ? ` (pendiente ${t.pendiente})` : ' (completo)'}`)].join('\n');
    }
    function armarCorreo(oc, titulo, texto, autor, hoy) {
        const cuerpo = `${texto}\n\n— Estado de la orden —\n${resumenTexto(oc, hoy)}\n\nCORREO DE RESPALDO: informa solamente el registro de esta acción en el sistema (por ejemplo, la recepción de los productos). Generado automáticamente por el sistema Visor Logístico SAR (registrado por ${autor}). No requiere respuesta.`;
        const plano = '<div style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap">' + esc(cuerpo) + '</div>';
        let html = plano;
        try {   // versión con la identidad visual del SAR (si el módulo no está, sale el texto de siempre)
            if (window.SAR_CorreoHTML) { const pl = estadoPlazo(oc, hoy); html = window.SAR_CorreoHTML.armar({ titulo, texto, autor, orden: { numeroOC: oc.numeroOC, proveedor: oc.proveedor || '', plazo: oc.aceptada ? `Aceptada el ${fmtFecha(oc.aceptada)}, con ${num(oc.plazoDiasHabiles) || 5} días hábiles de plazo: vence el ${fmtFecha(pl.limite)}. ${pl.texto}` : `Sin fecha de aceptación registrada. ${pl.texto}`, centros: totalesPorCentro(oc).map(t => ({ centro: t.centro, recibido: t.recibido, pedido: t.pedido, pendiente: t.pendiente })) } }); }
        } catch (e) { html = plano; }
        return { subject: `OC ${oc.numeroOC} · ${titulo}`, text: cuerpo, html };
    }
    const INCIDENCIAS = { DANADO: 'Dañado / defectuoso', VENCIMIENTO_CORTO: 'Vencimiento corto', DISTINTO: 'Producto distinto al pedido', FALTANTE: 'Faltante', OTRO: 'Otro' };
    const emailValido = (e) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(e || '').trim());

    let configCorreo = { webhookUrl: '', token: '', destinatariosBase: [], feriadosExtra: [] };
    async function cargarConfig() {
        try {
            const s = await fs().getDoc(fs().doc(fs().collection(db(), 'Config_Correo'), 'principal'));
            if (s.exists()) { configCorreo = { ...configCorreo, ...s.data() }; setFeriadosExtra(configCorreo.feriadosExtra); }
        } catch (e) { /* sin permiso o sin configurar: se usa borrador */ }
        return configCorreo;
    }
    /** Envía el correo por el Apps Script; si no está configurado, abre un borrador. Nunca lanza. */
    async function enviarCorreoAhora(destinatarios, correo, extra) {
        const to = (destinatarios || []).filter(emailValido);
        const cc = ((extra && extra.cc) || []).filter(emailValido), adj = (extra && extra.attachments) || [];
        if (!to.length) return { estado: 'sin_destinatarios', destinatarios: [] };
        if (!configCorreo.webhookUrl || !configCorreo.token) {
            try { window.open(`mailto:${encodeURIComponent(to.join(','))}?${cc.length ? 'cc=' + encodeURIComponent(cc.join(',')) + '&' : ''}subject=${encodeURIComponent(correo.subject)}&body=${encodeURIComponent(correo.text)}`, '_blank'); } catch (e) { /* bloqueado */ }
            return { estado: 'borrador', destinatarios: to, cc };
        }
        try {
            const r = await fetch(configCorreo.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({ token: configCorreo.token, to, cc, subject: correo.subject, text: correo.text, html: correo.html, attachments: adj }) });
            const j = await r.json();
            if (j && j.ok && adj.length && num(j.adjuntos) !== adj.length) return { estado: 'sin_adjuntos', destinatarios: to, cc, detalle: 'El correo salió SIN adjuntos: el script de Apps Script no está actualizado. Pega el código nuevo en "Configurar correo" y vuelve a implementar.' };
            return j && j.ok ? { estado: 'enviado', destinatarios: to, cc } : { estado: 'error', destinatarios: to, cc, detalle: String((j && j.error) || 'respuesta no válida') };
        } catch (e) { return { estado: 'error', destinatarios: to, cc, detalle: String((e && e.message) || e) }; }
    }

    // ---------------------------------------------------------------
    // Horario de TODOS los correos notificatorios (v21.94 → reforzado v21.256):
    // Lunes a viernes, 08:00 a 17:00 (hora de Chile, sin feriados).
    // Todo proceso posterior a las 17:00 o en fin de semana/feriado queda en cola
    // (Contadores/cola-correo-*) y sale de forma escalonada desde las 08:00 del
    // siguiente día hábil (tandas de máx. 3 correos cada 5 min, con 15 s entre envíos).
    // ---------------------------------------------------------------
    const HORA_DESDE = 8, HORA_HASTA = 17;
    const MAX_CORREOS_POR_TANDA = 3, PAUSA_ESCALONADA_MS = 15000;
    const HORARIO_CORREO = { desde: HORA_DESDE, hasta: HORA_HASTA, maxPorTanda: MAX_CORREOS_POR_TANDA, pausaMs: PAUSA_ESCALONADA_MS };
    const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    function partesChile(d) {
        try {
            const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(d).forEach(x => { p[x.type] = x.value; });
            return { iso: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) % 24, min: Number(p.minute) || 0, sem: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
        } catch (e) { return { iso: aISO(d), hora: d.getHours(), min: d.getMinutes(), sem: d.getDay() }; }
    }
    /** true si en ese instante se pueden enviar correos notificatorios (L-V 08:00–17:00 Chile, sin feriados). */
    function enHorarioCorreo(d) {
        const p = partesChile(d || new Date());
        return p.sem >= 1 && p.sem <= 5 && !feriados.has(p.iso) && p.hora >= HORA_DESDE && p.hora < HORA_HASTA;
    }
    /** Calcula el próximo día hábil desde las 08:00 para informar cuándo saldrá un correo encolado. */
    function proximoHorarioHabil(d) {
        const base = d || new Date(), p0 = partesChile(base);
        const esHabil = (iso, sem) => sem >= 1 && sem <= 5 && !feriados.has(iso);
        // Si ya es día hábil antes de las 08:00, sale hoy mismo desde las 08:00
        if (esHabil(p0.iso, p0.sem) && p0.hora < HORA_DESDE) {
            return { iso: p0.iso, dia: NOMBRES_DIA[p0.sem], etiqueta: `hoy ${NOMBRES_DIA[p0.sem]} ${fmtFecha(p0.iso)} desde las 08:00` };
        }
        // En cualquier otro caso (después de las 17:00, fin de semana o feriado), buscar el siguiente día hábil
        const [y, m, day] = p0.iso.split('-').map(Number);
        for (let k = 1; k <= 14; k++) {
            const cand = new Date(Date.UTC(y, m - 1, day + k, 12, 0, 0));
            const iso = cand.toISOString().slice(0, 10), sem = cand.getUTCDay();
            if (esHabil(iso, sem)) {
                const pref = k === 1 ? 'mañana ' : 'el ';
                return { iso, dia: NOMBRES_DIA[sem], etiqueta: `${pref}${NOMBRES_DIA[sem]} ${fmtFecha(iso)} desde las 08:00` };
            }
        }
        return { iso: p0.iso, dia: '', etiqueta: 'el próximo día hábil desde las 08:00' };
    }
    async function encolarCorreo(destinatarios, correo, extra, motivo) {
        const carga = JSON.stringify({ destinatarios, correo, extra });
        let guardar = carga, nota = '';
        if (carga.length > 900000) { guardar = JSON.stringify({ destinatarios, correo, extra: Object.assign({}, extra, { attachments: [] }) }); nota = ' (sin adjuntos por tamaño)'; }
        const prox = proximoHorarioHabil();
        const ahoraMs = Date.now();
        try {
            const id = 'cola-correo-' + ahoraMs + '-' + String(Math.floor(Math.random() * 1e4)).padStart(4, '0');
            await fs().setDoc(fs().doc(fs().collection(db(), 'Contadores'), id), { tipo: 'cola-correo', estado: 'pendiente', asunto: String(correo.subject || ''), carga: guardar, creadoEnMs: ahoraMs, programadoPara: prox.iso + ' 08:00', creadoPor: (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '', updatedAt: fs().serverTimestamp() });
            return { estado: 'programado', destinatarios: (destinatarios || []).filter(emailValido), cc: ((extra && extra.cc) || []).filter(emailValido), detalle: (motivo || `Fuera del horario de envío (lunes a viernes hasta las 17:00). Quedó en cola y saldrá de forma escalonada ${prox.etiqueta}`) + nota + '.' };
        } catch (e) { return { estado: 'error', detalle: 'No se pudo dejar el correo en cola: ' + String((e && e.message) || e) }; }
    }
    /** v21.122: cuando un correo de la cola sale, el aviso del acta (Contadores/aviso-<acta>-<evento>) pasa a «enviado» con la hora real. */
    const EVENTO_POR_TITULO = [['Acta de entrega emitida', 'emision'], ['Entrega confirmada', 'confirmacion'], ['Acta firmada guardada', 'firmada'], ['Acta de entrega eliminada', 'anulacion'], ['Acta de entrega anulada', 'anulacion']];
    async function marcarAvisoEnviado(item, r) {
        let id = '';
        try { id = (JSON.parse(item.carga).extra || {}).avisoId || ''; } catch (e) { /* sin carga */ }
        if (!id) {   // colas anteriores a v21.122: se deduce del asunto «[Visor SAR] <título> · AE-2026-00NN · centro»
            const m = /\] (.+?) · (AE-\d{4}-\d+)/.exec(String(item.asunto || '')), ev = m && (EVENTO_POR_TITULO.find(t => m[1].indexOf(t[0]) === 0) || [])[1];
            if (m && ev) id = `aviso-${m[2]}-${ev}`;
        }
        if (!id) return;
        const f = fs();
        await f.updateDoc(f.doc(f.collection(db(), 'Contadores'), id), { estado: 'enviado', detalle: '', enviadoEn: new Date().toISOString(), updatedAt: f.serverTimestamp() });
    }
    let vaciando = false;
    async function vaciarCola(opts) {
        const pausaMs = opts && typeof opts.pausaMs === 'number' ? opts.pausaMs : PAUSA_ESCALONADA_MS;
        const maxTanda = opts && typeof opts.maxTanda === 'number' ? opts.maxTanda : MAX_CORREOS_POR_TANDA;
        if (vaciando || !enHorarioCorreo() || !configCorreo.webhookUrl || !configCorreo.token) return 0;
        vaciando = true; let n = 0;
        try {
            const f = fs(), q = await f.getDocs(f.query(f.collection(db(), 'Contadores'), f.where('tipo', '==', 'cola-correo')));
            const pend = [], ahoraMs = Date.now();
            q.forEach(x => {
                const d = x.data() || {};
                const lockStale = d.estado === 'enviando' && d.tomadoEnMs && (ahoraMs - Number(d.tomadoEnMs) > 600000);
                if (d.estado === 'pendiente' || lockStale) pend.push(x);
            });
            // Orden estrictamente cronológico (FIFO) para despachar de forma escalonada desde las 08:00
            pend.sort((a, b) => (Number(a.data().creadoEnMs) || 0) - (Number(b.data().creadoEnMs) || 0) || a.id.localeCompare(b.id));
            const lote = pend.slice(0, maxTanda);
            for (let idx = 0; idx < lote.length; idx++) {
                // Re-validar horario antes de cada correo para no exceder nunca las 17:00
                if (!enHorarioCorreo()) break;
                if (idx > 0 && pausaMs > 0) {
                    await new Promise(ok => setTimeout(ok, pausaMs));
                    if (!enHorarioCorreo()) break;
                }
                const x = lote[idx], ref = f.doc(f.collection(db(), 'Contadores'), x.id);
                const tomado = await f.runTransaction(db(), async (tx) => {
                    const s = await tx.get(ref);
                    if (!s.exists()) return false;
                    const sd = s.data() || {};
                    const stale = sd.estado === 'enviando' && sd.tomadoEnMs && (Date.now() - Number(sd.tomadoEnMs) > 600000);
                    if (sd.estado !== 'pendiente' && !stale) return false;
                    tx.update(ref, { estado: 'enviando', tomadoEnMs: Date.now(), updatedAt: f.serverTimestamp() });
                    return true;
                });
                if (!tomado) continue;
                let r; try { const c = JSON.parse(x.data().carga); r = await enviarCorreoAhora(c.destinatarios, c.correo, c.extra); } catch (e) { r = { estado: 'error', detalle: String((e && e.message) || e) }; }
                /* v21.237: lo enviado ya no guarda la carga (adjuntos en base64: la cola se lee cada 5 min); tras 30 intentos fallidos se deja de reintentar */
                const ok = r.estado === 'enviado' || r.estado === 'sin_adjuntos', intentos = (Number(x.data().intentos) || 0) + 1;
                await f.updateDoc(ref, { estado: ok ? 'enviado' : (intentos >= 30 ? 'fallido' : 'pendiente'), intentos, detalleEnvio: r.detalle || '', enviadoEn: r.estado === 'enviado' ? new Date().toISOString() : '', ...(ok ? { carga: '' } : {}), updatedAt: f.serverTimestamp() });
                if (r.estado === 'enviado' || r.estado === 'sin_adjuntos') { n++; await marcarAvisoEnviado(x.data(), r).catch(() => {}); }
            }
        } catch (e) { console.warn('[Correo] cola', e); }
        vaciando = false; return n;
    }
    /** Envía cualquier correo notificatorio respetando SIEMPRE el corte L-V 08:00–17:00 (Chile, sin feriados).
     *  Fuera de horario (post 17:00, madrugada, fin de semana o feriado) queda en cola para envío escalonado desde las 08:00. */
    async function enviarCorreo(destinatarios, correo, extra) {
        const usaWebhook = !!(configCorreo.webhookUrl && configCorreo.token);
        if (usaWebhook && !enHorarioCorreo()) return encolarCorreo(destinatarios, correo, extra);
        let r = await enviarCorreoAhora(destinatarios, correo, extra);
        if (usaWebhook && r.estado === 'error') {
            if (/fuera_de_horario/i.test(String(r.detalle || ''))) return encolarCorreo(destinatarios, correo, extra);
            // v21.122: un reintento y, si sigue fallando, queda en cola (antes se perdía)
            await new Promise(ok => setTimeout(ok, 2500));
            if (!enHorarioCorreo()) return encolarCorreo(destinatarios, correo, extra);
            r = await enviarCorreoAhora(destinatarios, correo, extra);
            if (r.estado === 'error') {
                const q = await encolarCorreo(destinatarios, correo, extra, 'No se pudo enviar (' + (r.detalle || 'error de red') + '). Quedó en cola y se reintentará de forma escalonada en horario hábil (L-V 08:00–17:00)');
                if (q.estado === 'programado') return q;
            }
        }
        return r;
    }
    setInterval(() => { vaciarCola(); }, 300000);
    setTimeout(() => { vaciarCola(); }, 20000);

    // ---------------------------------------------------------------
    // Interfaz
    // ---------------------------------------------------------------
    let lista = [], unsubLista = null, unsubEventos = null, ocActual = null, eventos = [];
    const root = () => document.getElementById('soc-root');
    /* Lista y ficha conviven (v21.363): en pantalla ancha la orden se abre al lado y la lista sigue a la vista; en pantalla angosta la ficha ocupa el lugar de la lista
       y al volver se recupera el punto donde estaba. */
    const panel = (cual) => { const r = root(); if (!r) return null; if (!r.querySelector(':scope > .soc-doble')) r.innerHTML = '<div class="soc-doble"><div class="soc-izq"></div><div class="soc-der" role="region" aria-label="Ficha de la orden" hidden></div></div>'; return r.querySelector(cual === 'der' ? '.soc-der' : '.soc-izq'); };
    let scrollLista = 0; const desplazable = () => { const m = document.querySelector('.main-content'); return m && m.scrollHeight > m.clientHeight + 2 && getComputedStyle(m).overflowY !== 'visible' ? m : document.scrollingElement || document.documentElement; };
    function mostrarFicha(on) {
        const d = root() && root().querySelector(':scope > .soc-doble'); if (!d) return; const antes = d.classList.contains('abierta'), sc = desplazable();
        if (on && !antes) scrollLista = sc.scrollTop;
        d.classList.toggle('abierta', !!on); d.querySelector('.soc-der').hidden = !on; if (!on) d.querySelector('.soc-der').innerHTML = '';
        d.querySelectorAll('.soc-izq [data-oc]').forEach(b => { if (on && ocActual && b.dataset.oc === ocActual.id) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
        if (!on && antes) sc.scrollTop = scrollLista;
    }
    function cerrarFicha() { guardarBorrador(); const id = ocActual && ocActual.id; ocActual = null; if (unsubEventos) { try { unsubEventos(); } catch (e) { /* noop */ } unsubEventos = null; } pintarLista(); mostrarFicha(false); const b = id && root().querySelector(`.soc-izq [data-oc="${CSS.escape(id)}"]`); if (b) b.focus({ preventScroll: true }); }
    const usuario = () => (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || 'Usuario';
    const ETIQ = { EN_PLAZO: 'En plazo', ATRASADA: 'Atrasada', COMPLETA: 'Completa', CERRADA: 'Cerrada' };

    async function abrir() {
        if (!root()) return; guardarBorrador();
        root().innerHTML = (window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando las órdenes…') : 'Cargando las órdenes…');   // primero la carga visible, luego los datos (v21.75)
        await cargarConfig();
        if (window.SAR_CDP) await window.SAR_CDP.cargar();
        if (unsubLista) { try { unsubLista(); } catch (e) { /* noop */ } }
        unsubLista = fs().onSnapshot(fs().collection(db(), 'Seguimiento_OC'), (snap) => {
            lista = []; snap.forEach(d => lista.push({ id: d.id, ...d.data() }));
            lista.sort((a, b) => String(b.aceptada || '').localeCompare(String(a.aceptada || '')));
            if (!ocActual) { const sc = desplazable(), y = root().querySelector('#soc-cuerpo') ? sc.scrollTop : null; pintarLista(); mostrarFicha(false); if (y != null) sc.scrollTop = y; }   /* un cambio en tiempo real no lleva la lista al inicio */
            else {
                if (!root().querySelector('#soc-cuerpo')) pintarLista(); else { pintarCuerpo(); refrescarPendiente(); }   /* al volver a la vista, «Cargando…» reemplazó la lista */
                const nueva = lista.find(x => x.id === ocActual.id), pintada = root().querySelector('.soc-der #soc-volver');
                if (!nueva) { toast('La orden ya no está', `OC ${ocActual.numeroOC || ''} fue eliminada.`, 'info'); cerrarFicha(); return; }
                const igual = pintada && JSON.stringify(nueva) === JSON.stringify(ocActual); ocActual = nueva; mostrarFicha(true); if (!igual) pintarDetalle();   /* un cambio en otra orden no toca lo que se está escribiendo aquí */
            }
        }, (e) => { root().innerHTML = `<div class="home-empty">No se pudo leer el seguimiento: ${esc(e.code || e.message)}</div>`; });
    }

    function chip(pl) { return `<span class="soc-chip soc-chip--${pl.codigo.toLowerCase()}">${esc(pl.texto)}</span>`; }

    /** Stock pendiente de recepción (lo pedido al SAR que aún no llega), de las órdenes abiertas. */
    function pendientesDeRecepcion(ordenes) {
        const out = [];
        (ordenes || []).filter(o => !o.cerrada).forEach(oc => {
            const pl = estadoPlazo(oc);
            columnasPropias(oc).forEach(c => (oc.lineas || []).forEach(l => {
                const p = num(l.dist && l.dist[c.key]), r = num(l.recibido && l.recibido[c.key]);
                if (p > r) out.push({ ocId: oc.id, numeroOC: oc.numeroOC, proveedor: oc.proveedor, producto: l.descripcion, pendiente: p - r, pedido: p, codigo: pl.codigo, limite: pl.limite, aceptada: !!oc.aceptada });
            }));
        });
        return out.sort((a, b) => String(a.limite || '9999').localeCompare(String(b.limite || '9999')));
    }
    function pendienteHTML() {
        const pend = pendientesDeRecepcion(lista);
        if (!pend.length) return '';
        const unidades = pend.reduce((t, x) => t + x.pendiente, 0), por = new Map();
        pend.forEach(x => { const g = por.get(x.ocId) || { ...x, pendiente: 0, productos: 0 }; g.pendiente += x.pendiente; g.productos++; por.set(x.ocId, g); });
        return `<details class="erp-card soc-pend soc-det"><summary><h3>Stock pendiente de recepción <span class="soc-n">${unidades} un.</span></h3></summary>
            <div class="soc-tabla"><table><thead><tr><th>Orden</th><th>Productos</th><th>Unidades pend.</th><th>Estado</th></tr></thead><tbody>${[...por.values()].map(x => { const pl = estadoPlazo(lista.find(o => o.id === x.ocId) || {});
                return `<tr data-oc="${esc(x.ocId)}" class="soc-pend__fila"><td><strong>${esc(x.numeroOC)}</strong><br><small>${esc(x.proveedor || '')}</small></td><td>${x.productos}</td><td><strong>${x.pendiente}</strong></td><td>${chip(pl)}</td></tr>`; }).join('')}</tbody></table></div></details>`;
    }

    const enlazarPendiente = (r) => r.querySelectorAll('.soc-pend [data-oc]').forEach(b => b.addEventListener('click', () => abrirDetalle(b.dataset.oc)));
    /** Con una ficha abierta la lista no se rehace entera: este bloque se actualiza aparte y conserva si estaba desplegado. */
    function refrescarPendiente() {
        const v = root().querySelector('.soc-lat > .soc-pend'), c = root().querySelector('#soc-cuerpo'), t = document.createElement('template'); t.innerHTML = /* guardian-ok: pendienteHTML() escapa cada dato */ pendienteHTML(); const n = t.content.firstElementChild;
        if (n && v) n.open = v.open; if (v) v.remove(); if (n && c) { c.after(n); enlazarPendiente(root().querySelector('.soc-lat')); }
    }
    /* Estado de la lista (se conserva al volver de una orden y cuando llegan cambios en tiempo real) */
    const vista = { tab: 'curso', q: '', disc: false, semana: false, topeArch: 60, cerrados: new Set() };   /* cerrados: grupos que el usuario plegó */
    let menuOtrasListo = false;
    const fmtN = (n) => num(n).toLocaleString('es-CL');
    function tarjetaOC(x) {
        const m = x.mio, pct = m && m.pedido ? Math.min(100, Math.round(m.recibido * 100 / m.pedido)) : 0;
        return `<button type="button" class="soc-ocard" data-oc="${esc(x.oc.id)}">
            <span class="soc-ocard__n">${esc(x.oc.numeroOC || 'Sin número')}</span>
            <span class="soc-estado soc-cat--${x.cat}">${esc(x.estado)}</span>
            <span class="soc-ocard__prov">${esc(x.oc.proveedor || 'Proveedor sin indicar')}</span>
            ${x.plazo ? `<span class="soc-ocard__plazo">${esc(x.plazo)}</span>` : ''}
            ${m && m.recibido > 0 ? `<span class="soc-barra" aria-hidden="true"><span style="width:${pct}%"></span></span><small class="soc-ocard__rec">${esc(m.centro)}: ${fmtN(m.recibido)} de ${fmtN(m.pedido)} u.</small>` : ''}
            ${x.aviso ? `<small class="soc-ocard__disc"><i class="ph-bold ph-warning" aria-hidden="true"></i> ${esc(x.aviso)}</small>` : ''}
        </button>`;
    }
    function filaArchivo(x) {
        const m = x.mio, det = x.cerrada && m && m.pendiente > 0 ? `Cerrada con ${fmtN(m.pendiente)} u. sin recibir` : m ? `${fmtN(m.recibido)} de ${fmtN(m.pedido)} u.` : '—';
        return `<button type="button" class="soc-arch-fila" data-oc="${esc(x.oc.id)}">
            <b class="soc-arch-fila__n">${esc(x.oc.numeroOC || 'Sin número')}</b>
            <span class="soc-arch-fila__prov">${esc(x.oc.proveedor || 'Proveedor sin indicar')}${x.historica ? ' <small class="soc-tag">Histórica</small>' : ''}</span>
            <span class="soc-arch-fila__f">${esc(fmtFecha(x.fechaArchivo))}</span>
            <span class="soc-arch-fila__u${x.cerrada && m && m.pendiente > 0 ? ' soc-arch-fila__u--falta' : ''}">${esc(det)}</span></button>`;
    }
    function pintarCuerpo() {
        const host = root() && root().querySelector('#soc-cuerpo'); if (!host) return;
        const g = agruparOC(lista, hoyISO(), vista), nombre = (k) => k === 'curso' ? 'En curso' : CATEGORIAS_OC.find(c => c.k === k).t;
        const seg = root().querySelector('#soc-seg');
        seg.innerHTML = [['curso', 'En curso'], ...CATEGORIAS_OC.map(c => [c.k, c.t])].map(([k, t]) =>
            `<button type="button" role="tab" id="soc-tab-${k}" aria-controls="soc-cuerpo" aria-selected="${vista.tab === k}" tabindex="${vista.tab === k ? 0 : -1}" data-tab="${k}">${k === 'curso' ? '' : `<span class="soc-dot soc-cat--${k}" aria-hidden="true"></span>`}${t} <b>${g.cuenta[k]}</b></button>`).join('');
        host.setAttribute('aria-labelledby', 'soc-tab-' + vista.tab);
        const kp = root().querySelector('#soc-kpis');
        kp.innerHTML = `<button type="button" class="soc-kpi" data-kpi="atencion"><b class="${g.kpi.atencion ? 'soc-kpi__rojo' : ''}">${fmtN(g.kpi.atencion)}</b><span>Requieren atención</span></button>
            <button type="button" class="soc-kpi" data-kpi="curso"><b>${fmtN(g.kpi.porRecibir)}</b><span>Unidades por recibir</span></button>
            <button type="button" class="soc-kpi${vista.semana ? ' on' : ''}" data-kpi="semana" aria-pressed="${vista.semana}"><b>${fmtN(g.kpi.semana)}</b><span>Vencen esta semana</span></button>`;
        const q = String(vista.q || '').trim();
        if (!lista.length) { host.innerHTML = '<div class="home-empty">Aún no hay órdenes en seguimiento. Usa «Ingresar desde PDF».</div>'; return; }
        if (!g.total) { host.innerHTML = `<div class="soc-vacio"><i class="ph-bold ph-magnifying-glass" aria-hidden="true"></i><p>${q ? `Sin resultados para «${esc(q)}»` : 'Ninguna orden cumple los filtros'}${vista.disc || vista.semana ? ' con los filtros marcados' : ''}.</p></div>`; return; }
        if (vista.tab === 'recibidas') {
            const r = g.grupos.recibidas;
            host.innerHTML = r.length ? `<div class="soc-arch-lista">${r.slice(0, vista.topeArch).map(filaArchivo).join('')}</div>${r.length > vista.topeArch ? `<button type="button" class="btn btn-outline soc-mas-arch" data-mas-arch="1">Ver ${Math.min(60, r.length - vista.topeArch)} más (${r.length - vista.topeArch} restantes)</button>` : ''}`
                : vacioTab('recibidas', g, q);
            marcarElegida(); return;
        }
        const ks = vista.tab === 'curso' ? EN_CURSO : [vista.tab];
        const html = ks.map(k => { const xs = g.grupos[k]; if (!xs.length) return '';
            return `<details class="soc-grupo" data-grupo="${k}"${vista.cerrados.has(k) ? '' : ' open'}><summary><span class="soc-dot soc-cat--${k}" aria-hidden="true"></span>${nombre(k)} <small>${xs.length}</small></summary><div class="soc-ocards">${xs.map(tarjetaOC).join('')}</div></details>`; }).join('');
        host.innerHTML = html || vacioTab(vista.tab, g, q);
        marcarElegida();
    }
    function marcarElegida() { const b = ocActual && root() && root().querySelector(`#soc-cuerpo [data-oc="${CSS.escape(ocActual.id)}"]`); if (b) b.setAttribute('aria-current', 'true'); }
    /** Pestaña vacía: si lo buscado está en otra categoría, se ofrece ir ahí. */
    function vacioTab(tab, g, q) {
        const otras = [...(tab === 'curso' ? [] : [['curso', 'En curso']]), ...CATEGORIAS_OC.map(c => [c.k, c.t])].filter(([k]) => k !== tab && !(tab === 'curso' && EN_CURSO.includes(k)) && g.cuenta[k] > 0);
        const base = q || vista.disc || vista.semana ? 'Nada aquí con ese filtro' : tab === 'recibidas' ? 'Aún no hay órdenes recibidas' : 'Nada pendiente en esta categoría';
        return `<div class="soc-vacio"><i class="ph-bold ph-check-circle" aria-hidden="true"></i><p>${base}.</p>${otras.length && (q || vista.disc || vista.semana) ? `<p class="soc-vacio__ir">Está en: ${otras.map(([k, t]) => `<button type="button" class="soc-link" data-tab="${k}">${t} (${g.cuenta[k]})</button>`).join(' · ')}</p>` : ''}</div>`;
    }
    function pintarLista() {
        const izq = panel('izq'); if (!izq) return;
        const ae = document.activeElement, conFoco = ae && ae.id === 'soc-buscar', sel = conFoco ? [ae.selectionStart, ae.selectionEnd] : null;
        const menuAbierto = !!(root() && root().querySelector('#soc-otras-menu:not([hidden])'));   /* un cambio en tiempo real no cierra «Otras formas» */
        izq.innerHTML = `
            <div class="page-header mb-24"><div class="page-title"><h1>Seguimiento de órdenes de compra</h1>
                <p>Lo pendiente arriba, ordenado por plazo. Lo recibido queda en «Recibidas».</p></div>
                <div class="soc-acc"><button type="button" class="btn btn-primary" id="soc-pdf"><i class="ph-bold ph-file-pdf"></i> Ingresar desde PDF</button>
                <div class="soc-otras"><button type="button" class="btn btn-outline" id="soc-otras" aria-haspopup="menu" aria-expanded="false" aria-controls="soc-otras-menu">Otras formas <i class="ph-bold ph-caret-down" aria-hidden="true"></i></button>
                    <div class="soc-otras__menu" id="soc-otras-menu" role="menu" hidden>
                        <button type="button" role="menuitem" id="soc-nueva"><i class="ph-bold ph-microsoft-excel-logo" aria-hidden="true"></i><span><b>Con cuadro Excel</b><small>Cuadro de distribución por centro</small></span></button>
                        <button type="button" role="menuitem" id="soc-catalogo"><i class="ph-bold ph-images" aria-hidden="true"></i><span><b>Catálogo de productos</b><small>Fotos y nombres de lo comprado</small></span></button>
                    </div></div></div></div>
            <div class="soc-kpis" id="soc-kpis" aria-label="Resumen de las órdenes"></div>
            <div class="soc-lat"><div class="soc-fija">
                <div class="soc-filtros"><label class="soc-buscar"><i class="ph-bold ph-magnifying-glass" aria-hidden="true"></i><input type="search" id="soc-buscar" placeholder="Buscar OC, proveedor o producto" aria-label="Buscar orden, proveedor o producto, en todas las categorías (también en Recibidas)" title="Busca en todas las categorías, también en Recibidas" autocomplete="off"></label>
                    <label class="soc-check"><input type="checkbox" id="soc-f-disc"> Solo con discrepancias</label>
                    <label class="soc-check"><input type="checkbox" id="soc-f-sem"> Vencen esta semana</label></div>
                <div class="soc-seg" id="soc-seg" role="tablist" aria-label="Categorías de órdenes"></div>
            </div>
            <div id="soc-cuerpo" role="tabpanel" aria-live="polite"></div>
            ${pendienteHTML()}
            ${window.SAR_CDP ? `<details class="soc-det soc-det--cdp"><summary>Presupuesto por CDP (opcional)</summary>${/* guardian-ok: cardHTML escapa sus datos (sin cambios en esta versión) */ window.SAR_CDP.cardHTML(lista)}</details>` : ''}</div>`;
        if (window.SAR_CDP) window.SAR_CDP.enlazar(root(), lista, modal, toast, pintarLista);
        const r = izq, bus = r.querySelector('#soc-buscar'), fDisc = r.querySelector('#soc-f-disc'), fSem = r.querySelector('#soc-f-sem');
        const menu = r.querySelector('#soc-otras-menu'), btnOtras = r.querySelector('#soc-otras');
        const cerrarMenu = () => { menu.hidden = true; btnOtras.setAttribute('aria-expanded', 'false'); };
        btnOtras.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btnOtras.setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) menu.querySelector('button').focus(); });
        menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { cerrarMenu(); btnOtras.focus(); } });
        if (!menuOtrasListo) {   /* un solo escuchador: cierra «Otras formas» al hacer clic afuera */
            menuOtrasListo = true;
            document.addEventListener('click', (e) => { const m = document.getElementById('soc-otras-menu'); if (m && !m.hidden && !(e.target.closest && e.target.closest('.soc-otras'))) { m.hidden = true; const b = document.getElementById('soc-otras'); if (b) b.setAttribute('aria-expanded', 'false'); } });
        }
        r.querySelector('#soc-catalogo').addEventListener('click', () => { cerrarMenu(); formCatalogo().catch(e => toast('No se pudo abrir el catálogo', e.message || String(e), 'error')); });
        r.querySelector('#soc-nueva').addEventListener('click', () => { cerrarMenu(); formNueva(); });
        r.querySelector('#soc-pdf').addEventListener('click', formDesdePDF);
        enlazarPendiente(r);
        bus.value = vista.q; fDisc.checked = vista.disc; fSem.checked = vista.semana;
        bus.addEventListener('input', () => { vista.q = bus.value; vista.topeArch = 60; pintarCuerpo(); });
        fDisc.addEventListener('change', () => { vista.disc = fDisc.checked; pintarCuerpo(); });
        fSem.addEventListener('change', () => { vista.semana = fSem.checked; if (vista.semana && vista.tab === 'recibidas') vista.tab = 'curso'; pintarCuerpo(); });
        const irTab = (k, foco) => { vista.tab = k; pintarCuerpo(); const b = r.querySelector(`#soc-tab-${k}`); if (b) { b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); if (foco) b.focus(); } };
        const seg = r.querySelector('#soc-seg');
        seg.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) irTab(b.dataset.tab); });
        seg.addEventListener('keydown', (e) => {   /* flechas entre pestañas (patrón de pestañas WAI-ARIA) */
            const ks = ['curso', ...CATEGORIAS_OC.map(c => c.k)], i = ks.indexOf(vista.tab);
            const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ks.length - 1 : null;
            if (j == null) return; e.preventDefault(); irTab(ks[(j + ks.length) % ks.length], true);
        });
        r.querySelector('#soc-kpis').addEventListener('click', (e) => { const b = e.target.closest('[data-kpi]'); if (!b) return;
            if (b.dataset.kpi === 'semana') { vista.semana = !vista.semana; fSem.checked = vista.semana; if (vista.tab === 'recibidas') vista.tab = 'curso'; pintarCuerpo(); return; }
            vista.semana = false; vista.disc = false; fSem.checked = false; fDisc.checked = false;   /* «Requieren atención» y «Unidades por recibir» muestran todo lo de esa categoría */
            irTab(b.dataset.kpi); r.querySelector('#soc-cuerpo').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
        r.querySelector('#soc-cuerpo').addEventListener('toggle', (e) => {   /* «toggle» no burbujea: se escucha en captura */
            const d = e.target; if (!d || !d.dataset || !d.dataset.grupo) return;
            if (d.open) vista.cerrados.delete(d.dataset.grupo); else vista.cerrados.add(d.dataset.grupo);
        }, true);
        r.querySelector('#soc-cuerpo').addEventListener('click', (e) => {
            const t = e.target.closest('[data-tab]'); if (t) { irTab(t.dataset.tab); return; }
            if (e.target.closest('[data-mas-arch]')) { vista.topeArch += 60; pintarCuerpo(); return; }
            const o = e.target.closest('[data-oc]'); if (o) abrirDetalle(o.dataset.oc);
        });
        const fija = r.querySelector('.soc-fija'), tb = document.querySelector('.topbar');   /* en el teléfono el buscador queda fijo bajo la barra superior */
        if (fija && tb) fija.style.setProperty('--soc-fija-top', tb.offsetHeight + 'px');
        if (fija) fija.style.setProperty('--soc-borde', (parseFloat(getComputedStyle(r).paddingLeft) || 0) + 'px');   /* el fondo fijo llega de borde a borde */
        pintarCuerpo();
        marcarMigas(!!ocActual);
        if (menuAbierto) { menu.hidden = false; btnOtras.setAttribute('aria-expanded', 'true'); }
        if (conFoco) { bus.focus(); try { bus.setSelectionRange(sel[0], sel[1]); } catch (e) { /* noop */ } }
    }

    /** Abre la ficha de una orden recién creada apenas llegue en la lista (tiempo real). */
    function abrirCuando(id, n) { n = n || 0; if (lista.some(x => x.id === id)) { abrirDetalle(id); return; } if (n < 15) setTimeout(() => abrirCuando(id, n + 1), 300); }
    function abrirDetalle(id) {
        ocActual = lista.find(x => x.id === id); if (!ocActual) return;
        if (unsubEventos) { try { unsubEventos(); } catch (e) { /* noop */ } }
        eventos = [];
        unsubEventos = fs().onSnapshot(fs().query(fs().collection(db(), 'Seguimiento_OC', id, 'Eventos'), fs().orderBy('fecha', 'desc'), fs().limit(100)), (snap) => {
            eventos = []; snap.forEach(d => eventos.push({ id: d.id, ...d.data() })); if (ocActual) pintarBitacora();
        }, () => { /* sin permiso: no se muestra bitácora */ });
        if (unsubArchivos) { try { unsubArchivos(); } catch (e) { /* noop */ } }
        archivos = [];
        unsubArchivos = fs().onSnapshot(fs().query(fs().collection(db(), 'Seguimiento_OC', id, 'Archivos'), fs().orderBy('fecha', 'desc'), fs().limit(100)), (snap) => {
            archivos = []; snap.forEach(d => archivos.push({ id: d.id, ...d.data() })); if (ocActual) { pintarArchivos(); pintarBitacora(); }
        }, () => { /* sin permiso */ });
        if (!root().querySelector('#soc-cuerpo')) pintarLista();
        mostrarFicha(true); pintarDetalle();
        const der = panel('der'), fila = root().querySelector('.soc-izq [aria-current="true"]'), lat = root().querySelector('.soc-lat'), tope = (document.querySelector('.topbar') || {}).offsetHeight || 0;
        const fr = fila && fila.getBoundingClientRect(), lr = lat && lat.getBoundingClientRect();
        if (fr && lat.scrollHeight > lat.clientHeight + 2 && (fr.top < lr.top || fr.bottom > lr.bottom)) lat.scrollTop += fila.getBoundingClientRect().top - lat.getBoundingClientRect().top - lat.clientHeight / 3;   /* la orden elegida queda a la vista en la lista */
        const y = der.getBoundingClientRect().top; if (y < tope || y > window.innerHeight * .6) desplazable().scrollTop += y - tope - 14;
    }

    // ---------------------------------------------------------------
    // Catálogo de productos (v20.76): se alimenta solo con cada orden ingresada y aprende el
    // nombre del inventario que se usó al recibir. Clave: código de Mercado Público (o la descripción).
    // ---------------------------------------------------------------
    const catId = (l) => slug(String(l.codigoMP || l.descripcion || '').trim()).slice(0, 120);
    let diagFotos = { sinCodigo: 0, yaTenian: 0, encontradas: 0, noEncontradas: 0, motivos: {} };
    async function registrarCatalogo(oc, onPaso) {
        const f = fs(); let n = 0; let vistos = 0; diagFotos = { sinCodigo: 0, yaTenian: 0, encontradas: 0, noEncontradas: 0, motivos: {} };
        const previos = await cargarCatalogo().catch(() => new Map());
        const nd = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
        const total = (oc.lineas || []).filter(l => catId(l) && String(l.descripcion || '').trim()).length;
        if (onPaso) onPaso(`Revisando ${total} producto(s) de la orden…`);
        for (const l of (oc.lineas || [])) {
            const id = catId(l); if (!id || !String(l.descripcion || '').trim()) continue;
            const antes = { ...diagFotos }; vistos++;
            try {
                const prev = previos.get(id);
                // ¿la misma descripción ya existe con otro código? Se avisa y la foto no se da por buena sin mirarla en la tienda.
                const parecido = [...previos.values()].find(x => x.id !== id && nd(x.descripcion) === nd(l.descripcion) && String(x.codigoMP || '') !== String(l.codigoMP || ''));
                let foto = {};
                if (!l.codigoMP && !(prev && (prev.imagenMP || prev.fotoEstado))) {
                    try {
                        const r = window.SAR_Imagenes && await window.SAR_Imagenes.buscarPorDescripcion(l.descripcion, configCorreo);
                        if (r && r.archivo) { diagFotos.porDescripcion = (diagFotos.porDescripcion || 0) + 1; foto = { imagenMP: r.archivo, fotoEstado: 'por_confirmar', fotoTitulo: r.titulo || '' }; }
                        else diagFotos.sinCodigo++;
                    } catch (e) { diagFotos.sinCodigo++; }
                } else if (!l.codigoMP) diagFotos.yaTenian++;
                else if (prev && (prev.imagenMP || prev.fotoEstado)) diagFotos.yaTenian++;
                if (l.codigoMP && window.SAR_Imagenes && !(prev && (prev.imagenMP || prev.fotoEstado))) {
                    try { const r = await window.SAR_Imagenes.buscarFoto(l.codigoMP, configCorreo); if (r.archivo) diagFotos.encontradas++; else { diagFotos.noEncontradas++; const m = String(r.motivo || 'no_en_tiendas').split(':')[0]; diagFotos.motivos[m] = (diagFotos.motivos[m] || 0) + 1; if (r.motivo && r.motivo.includes(':')) diagFotos.detalle = r.motivo; } if (r.archivo) foto = { imagenMP: r.archivo, fotoEstado: (r.origen === 'semilla' && !parecido) ? 'confirmada' : 'por_confirmar' }; } catch (e) { foto = {}; }
                }
                await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), id), { descripcion: l.descripcion, descripcion_lower: String(l.descripcion).toLowerCase(), codigoMP: l.codigoMP || '', proveedor: oc.proveedor || '', ultimaOC: oc.numeroOC || '', sinOrden: false, valorNeto: num(l.valorNeto), ...foto, ...(parecido && !prev ? { avisoCodigo: `Misma descripción que el producto con código ${parecido.codigoMP || '(sin código)'}: confirma que es el mismo antes de usar su foto.` } : {}), actualizado: f.serverTimestamp() }, { merge: true }); n++;
            } catch (e) { /* el catálogo nunca debe frenar el ingreso de la orden */ }
            if (onPaso) {
                const d = diagFotos, res = d.encontradas > antes.encontradas ? '✔ foto encontrada (por confirmar)' : d.porDescripcion > (antes.porDescripcion || 0) ? '✔ foto hallada por descripción (por confirmar)' : d.yaTenian > antes.yaTenian ? 'ya tenía foto' : '✖ sin foto';
                onPaso(`${vistos} de ${total} · ${String(l.descripcion).slice(0, 55)}… → ${res}`);
            }
        }
        return n;
    }
    /** Registra los productos en el catálogo y busca sus fotos SIN detener el ingreso: avanza en segundo plano con la insignia de arriba y avisa al terminar. */
    function catalogoEnSegundoPlano(oc) {
        const bg = window.SAR_Progreso && window.SAR_Progreso.segundoPlano ? window.SAR_Progreso.segundoPlano('Fotos de la orden ' + (oc.numeroOC || '')) : null;
        registrarCatalogo(oc, bg ? (t) => bg.paso(t) : undefined)
            .then(() => buscarFotosFaltantes(bg ? (t) => bg.paso('Caja y producto · ' + t) : undefined, 40, (oc.lineas || []).map(l => ({ nombre: l.descripcion, codigo: l.codigoMP || '' }))).catch(() => {}))   // v21.203: llegan las dos fotos (caja y producto)
            .then(() => { if (bg) bg.listo(`Catálogo y fotos de la orden ${oc.numeroOC || ''} listos: confírmalas en Catálogo`); if (window.SAR_Imagenes) window.SAR_Imagenes.cargar(true).catch(() => {}); }).catch(e => { if (bg) bg.error((e && e.message) || String(e)); });
    }
    async function aprenderNombres(oc, det) {
        const f = fs();
        for (const d of det) {
            const l = (oc.lineas || [])[d.i], nombre = String(d.insumoName || '').trim(); if (!l || !nombre) continue;
            const id = catId(l); if (!id) continue;
            try { await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), id), { descripcion: l.descripcion, descripcion_lower: String(l.descripcion).toLowerCase(), codigoMP: l.codigoMP || '', insumoName: nombre, actualizado: f.serverTimestamp() }, { merge: true }); } catch (e) { /* noop */ }
        }
    }
    async function cargarCatalogo() {
        const m = new Map(); try { const sn = await (window.SAR_CatalogoVivo ? window.SAR_CatalogoVivo.leer() : fs().getDocs(fs().query(fs().collection(db(), 'Catalogo_Productos'), fs().limit(3000)))); sn.forEach(d => m.set(d.id, { id: d.id, ...d.data() })); } catch (e) { /* sin catálogo */ }
        return m;
    }
    /** Reduce la foto a ~220 px (JPEG) para guardarla dentro del producto. */
    function reducirImagen(file, max) {
        const lado = max || 220;
        return new Promise((ok, mal) => {
            const img = new Image(), url = URL.createObjectURL(file);
            img.onload = () => { const k = Math.min(1, lado / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.8)); };
            img.onerror = () => { URL.revokeObjectURL(url); mal(new Error('No se pudo leer la imagen.')); }; img.src = url;
        });
    }
    /** Busca fotos de los productos que no tienen (catálogo + inventario). Las halladas quedan «por confirmar». Máx. 40 por vez. */
    async function buscarFotosFaltantes(onPaso, tope, extras) {
        const f = fs(), IM = window.SAR_Imagenes; if (!IM) return { buscados: 0, encontrados: 0, pendientes: 0 };
        await cargarConfig(); await IM.cargar(true).catch(() => {});
        const cat = await cargarCatalogo(), nd = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
        const cola = [], vistos = new Set();
        const REINTENTO = 2 * 864e5;   // v21.204: lo que no se encontró se vuelve a buscar a los 2 días (antes 7)
        const reciente = (c) => c.fotoIntento && (Date.now() - new Date(c.fotoIntento).getTime()) < REINTENTO;
        const sinFoto = (c) => !c.imagen && !c.imagenMP && !c.imagenWeb && !c.fotoEstado && !reciente(c);
        // v21.203: cada producto lleva DOS fotos: la caja/envase y cómo es el producto. Falta la del producto si no hay ninguna en fotosExtra.
        const recienteProd = (c) => c.fotoProdIntento && (Date.now() - new Date(c.fotoProdIntento).getTime()) < REINTENTO;
        const sinProd = (c) => !(Array.isArray(c.fotosExtra) && c.fotosExtra.some(x => x.tipo === 'producto')) && !c.fotoProdDescartada && !recienteProd(c);
        cat.forEach(c => { const nc = sinFoto(c), np = sinProd(c); if ((nc || np) && !vistos.has(c.id)) { vistos.add(c.id); cola.push({ id: c.id, nombre: c.insumoName || c.descripcion, desc: c.descripcion || c.insumoName, codigo: c.codigoMP || '', nuevo: false, caja: nc, prod: np, extras: c.fotosExtra || [] }); } });
        try {
            const sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(5000))); const porNombre = new Set();
            sn.forEach(d => { const x = d.data(), nombre = String(x.name || '').trim(); if (!nombre || porNombre.has(nd(nombre)) || x.provisional) return; porNombre.add(nd(nombre));
                const id = catId({ codigoMP: x.codigoMP, descripcion: nombre }); if (!id || vistos.has(id)) return;
                const ya = cat.get(id); if (ya) return;   // ya está en el catálogo: se revisó arriba
                const tieneCaja = !!IM.buscar(nombre, x.codigoMP);
                vistos.add(id); cola.push({ id, nombre, desc: nombre, codigo: x.codigoMP || '', nuevo: true, tieneNombre: false, caja: !tieneCaja, prod: true, extras: [] }); });
        } catch (e) { /* sin inventario */ }
        (extras || []).forEach(x => {   // productos de una distribución a centros (equivalente + ID Convenio Marco)
            const nombre = String(x.nombre || '').trim(); if (!nombre) return;
            const id = catId({ codigoMP: x.codigo, descripcion: nombre }); if (!id) return; const ya = cat.get(id);
            if (vistos.has(id)) { const k = cola.findIndex(c => c.id === id); if (k > 0) cola.unshift(cola.splice(k, 1)[0]); return; }   // ya en cola: pasa adelante
            const tieneCaja = !!(IM.buscar(nombre, x.codigo) || (IM.buscarConCandidata && IM.buscarConCandidata(nombre, x.codigo)));
            if (ya && !sinFoto(ya) && !sinProd(ya)) return;
            vistos.add(id); cola.unshift({ id, nombre, desc: nombre, codigo: x.codigo || '', nuevo: !ya, tieneNombre: !!(ya && ya.insumoName), caja: ya ? sinFoto(ya) : !tieneCaja, prod: !ya || sinProd(ya), extras: (ya && ya.fotosExtra) || [] });
        });
        const lote = cola.slice(0, tope || 40); let enc = 0, i = 0;
        for (const p of lote) {
            i++; let foto = null, prodFoto = null;
            if (p.caja !== false) try {
                if (p.codigo) { const r = await IM.buscarFoto(p.codigo, configCorreo); if (r.archivo) foto = { imagenMP: r.archivo, fotoEstado: 'por_confirmar', fotoTitulo: '' }; }
                else { const r = await IM.buscarPorDescripcion(p.desc, configCorreo); if (r && r.archivo) foto = { imagenMP: r.archivo, fotoEstado: 'por_confirmar', fotoTitulo: r.titulo || '' }; }
            } catch (e) { /* sigue con el siguiente */ }
            if (!foto && p.caja !== false) {   // no está en Convenio Marco: se busca en internet por la descripción (v21.200; requiere el script actualizado)
                try { const w = await IM.buscarWeb([{ k: 'a', q: String(p.desc || p.nombre).slice(0, 140), n: 1 }], configCorreo), x = w && w.a && w.a[0];
                    if (x && x.data) { const b = await (await fetch(x.data)).blob(); foto = { imagenWeb: await reducirImagen(b), fotoEstado: 'por_confirmar', fotoTitulo: x.titulo || '', fotoFuente: 'internet' }; } } catch (e) { /* script antiguo o sin resultado */ }
            }
            if (p.prod) {   // cómo es el producto: la descripción sin palabras de envase, en internet
                const q = String(p.desc || p.nombre).replace(/\b(caja|cajas|unidad(es)?|und|uds?|envase|frasco|paquete|bolsa|display|blister|sobre)\b/gi, ' ').replace(/\bx\s*\d+\b/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
                try { const w = await IM.buscarWeb([{ k: 'p', q, n: 1 }], configCorreo), x = w && w.p && w.p[0];
                    if (x && x.data) { const b = await (await fetch(x.data)).blob(); prodFoto = { tipo: 'producto', img: await reducirImagen(b, 480), fuente: 'internet', titulo: x.titulo || '', porConfirmar: true, en: new Date().toISOString() }; } } catch (e) { /* script antiguo o sin resultado */ }
            }
            if (foto || prodFoto) enc++;
            try {
                const base = { actualizado: f.serverTimestamp(), ...(foto || {}) };
                if (prodFoto) base.fotosExtra = (p.extras || []).concat([prodFoto]); else if (p.prod) base.fotoProdIntento = new Date().toISOString();
                if (p.nuevo) { base.descripcion = p.desc; base.descripcion_lower = String(p.desc).toLowerCase(); base.codigoMP = p.codigo; base.insumoName = p.nombre; base.sinOrden = true; }
                else if (!p.tieneNombre && p.nombre && !cat.get(p.id)?.insumoName) base.insumoName = p.nombre;
                if (!foto && p.caja !== false) base.fotoIntento = new Date().toISOString();
                await f.setDoc(f.doc(f.collection(db(), 'Catalogo_Productos'), p.id), base, { merge: true });
            } catch (e) { /* noop */ }
            if (onPaso) onPaso(`${i} de ${lote.length} · ${String(p.nombre).slice(0, 55)} → ${[p.caja !== false ? (foto ? '✔ caja' : '✖ caja') : '', p.prod ? (prodFoto ? '✔ producto' : '✖ producto') : ''].filter(Boolean).join(' · ')}`);
        }
        return { buscados: lote.length, encontrados: enc, pendientes: Math.max(0, cola.length - lote.length) };
    }
    async function formCatalogo() {
        if (window.SAR_Imagenes) await window.SAR_Imagenes.cargar(true).catch(() => {});
        const items = [...(await cargarCatalogo()).values()].sort((a, b) => String(a.descripcion || '').localeCompare(String(b.descripcion || '')));
        const fila = (c) => `<li data-id="${esc(c.id)}" data-t="${esc((c.descripcion || '') + ' ' + (c.insumoName || '') + ' ' + (c.codigoMP || '') + ' ' + (c.proveedor || '')).toLowerCase()}">
            <span class="cat-img">${(() => { const e = window.SAR_Imagenes && window.SAR_Imagenes.buscar(c.descripcion, c.codigoMP); const h = e ? window.SAR_Imagenes.imgHTML(e, 120, c.descripcion) : ''; return h || '<i class="ph-bold ph-image"></i>'; })()}</span>
            <div><strong>${esc(c.descripcion || '')}</strong><small>${c.codigoMP ? 'Cód. MP ' + esc(c.codigoMP) + ' · ' : ''}${esc(c.proveedor || 's/proveedor')}${c.insumoName ? ' · Inventario: ' + esc(c.insumoName) : ''}${num(c.valorNeto) ? ' · ' + peso(c.valorNeto) + ' neto' : ''}</small></div>
            <span class="cat-acc"><a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(String(c.descripcion || '').replace(/\b(IGUAL O SUPERIOR A|RM)\b/gi, '').replace(/[,]/g, ' '))}">Buscar foto</a><button type="button" class="btn btn-outline btn-sm cat-pegar" title="Copia una imagen (clic derecho → Copiar imagen) y pégala aquí">Pegar</button><label class="btn btn-outline btn-sm cat-foto">Subir<input type="file" accept="image/*,.webp,.jpg,.jpeg,.png,.gif,.bmp,.avif" hidden></label></span></li>`;
        const porConf = items.filter(c => c.fotoEstado === 'por_confirmar' && c.imagenMP && window.SAR_Imagenes);
        const confirmar = porConf.length ? `<div class="cat-conf"><strong>Fotos por confirmar (${porConf.length})</strong><small>Abre la tienda, compara con la descripción y confirma. Hasta entonces la foto no se muestra en el sistema.</small>
            <ul class="soc-arch">${porConf.map(c => `<li data-cid="${esc(c.id)}"><span class="cat-img"><img src="${esc(window.SAR_Imagenes.urlMP(c.imagenMP, 120))}" alt="" referrerpolicy="no-referrer"></span>
              <div><strong>${esc(c.descripcion || '')}</strong><small>Cód. MP ${esc(c.codigoMP || '')}${c.avisoCodigo ? ' · <b>' + esc(c.avisoCodigo) + '</b>' : ''}</small></div>
              <span class="cat-acc"><a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="https://conveniomarco.mercadopublico.cl/aseo3/catalogsearch/result/?q=${encodeURIComponent(c.codigoMP || '')}">Ver en la tienda</a><button type="button" class="btn btn-primary btn-sm cat-ok">Es este producto</button><button type="button" class="btn btn-outline btn-sm cat-no">No es</button></span></li>`).join('')}</ul></div>` : '';
        const ov = modal('Catálogo de productos', `${confirmar}<p class="cierre-hint">Se completa solo con cada orden que ingresas. Agrega una foto para reconocer cada producto.</p>
            <div class="soc-arch-acc"><button type="button" class="btn btn-outline btn-sm" id="cat-sync"><i class="ph-bold ph-arrows-clockwise"></i> Cargar productos y fotos de las órdenes ya ingresadas</button></div>
                        <input type="search" id="cat-q" placeholder="Buscar por nombre, código o proveedor…" autocomplete="off">
            <ul class="soc-arch cat-lista" id="cat-l">${items.length ? items.map(fila).join('') : '<li>Aún no hay productos. Aparecerán al ingresar la próxima orden.</li>'}</ul>`, async () => true, { ancho: true, ok: 'Cerrar' });
        ov.querySelector('#cat-sync').addEventListener('click', async (e) => {
            const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Cargando…';
            const prog = window.SAR_Progreso.iniciar('Actualizando el catálogo…', ['Leyendo los productos de las órdenes y buscando sus fotos…']);
            try { let n = 0; for (const oc of lista) n += await registrarCatalogo(oc); prog.listo(`Catálogo actualizado: ${n} producto(s) de ${lista.length} orden(es)`); ov.remove(); formCatalogo(); }
            catch (err) { prog.error(); toast('No se pudo actualizar', err.message || String(err), 'error'); btn.disabled = false; }
        });
        ov.querySelectorAll('.cat-conf li[data-cid]').forEach(li => {
            const marcar = async (estado, extra, msg) => { try { await fs().setDoc(fs().doc(fs().collection(db(), 'Catalogo_Productos'), li.dataset.cid), { fotoEstado: estado, ...extra, confirmadaPor: usuario(), actualizado: fs().serverTimestamp() }, { merge: true }); toast('Foto ' + msg, 'Quedó registrado en el catálogo.', 'success'); ov.remove(); formCatalogo(); } catch (e) { toast('No se pudo guardar', e.message || String(e), 'error'); } };
            li.querySelector('.cat-ok').addEventListener('click', () => marcar('confirmada', { avisoCodigo: '' }, 'confirmada'));
            li.querySelector('.cat-no').addEventListener('click', () => marcar('descartada', { imagenMP: '' }, 'descartada'));
        });
        ov.querySelector('#cat-q').addEventListener('input', (e) => { const t = e.target.value.trim().toLowerCase(); ov.querySelectorAll('#cat-l li[data-id]').forEach(li => { li.hidden = !!t && !li.dataset.t.includes(t); }); });
        const guardarFoto = async (li, blob) => { const img = await reducirImagen(blob); await fs().setDoc(fs().doc(fs().collection(db(), 'Catalogo_Productos'), li.dataset.id), { imagen: img, actualizado: fs().serverTimestamp() }, { merge: true }); li.querySelector('.cat-img').innerHTML = `<img src="${img}" alt="">`; toast('Foto guardada', 'La imagen quedó en el producto.', 'success'); };
        ov.querySelectorAll('.cat-pegar').forEach(b => b.addEventListener('click', async () => {
            const li = b.closest('li');
            try {
                const its = await navigator.clipboard.read(); let blob = null;
                for (const it of its) { const t = it.types.find(x => x.startsWith('image/')); if (t) { blob = await it.getType(t); break; } }
                if (!blob) { toast('No hay imagen copiada', 'Busca la foto, clic derecho → "Copiar imagen" y vuelve a pulsar Pegar.', 'warning'); return; }
                await guardarFoto(li, blob);
            } catch (e) { toast('No se pudo pegar', (e && e.name === 'NotAllowedError') ? 'El navegador no dio permiso para leer el portapapeles: usa "Subir".' : (e.message || String(e)), 'error'); }
        }));
        ov.querySelectorAll('.cat-foto input').forEach(inp => inp.addEventListener('change', async () => {
            const li = inp.closest('li'), file = inp.files[0]; if (!file) return;
            try { const img = await reducirImagen(file); await fs().setDoc(fs().doc(fs().collection(db(), 'Catalogo_Productos'), li.dataset.id), { imagen: img, actualizado: fs().serverTimestamp() }, { merge: true }); li.querySelector('.cat-img').innerHTML = `<img src="${img}" alt="">`; toast('Foto guardada', 'La imagen quedó en el catálogo.', 'success'); }
            catch (e) { toast('No se guardó la foto', e.message || String(e), 'error'); }
        }));
    }

    // ---------------------------------------------------------------
    // Archivos de la orden (v20.75): quedan guardados en la propia orden (Firestore, en partes
    // de ~700 KB) y se pueden volver a abrir desde la ficha. No se modifican ni se borran.
    // ---------------------------------------------------------------
    const TROZO = 700000, MAX_ARCHIVO = 8 * 1024 * 1024;
    const b64De = (bytes) => { let s = ''; const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    async function guardarArchivo(ocId, { nombre, categoria, bytes, mime, nota }) {
        const f = fs(); const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        if (u.length > MAX_ARCHIVO) throw new Error(`"${nombre}" pesa más de 8 MB.`);
        const b64 = b64De(u), partes = []; for (let i = 0; i < b64.length; i += TROZO) partes.push(b64.slice(i, i + TROZO));
        const ref = f.doc(f.collection(db(), 'Seguimiento_OC', ocId, 'Archivos'));
        await f.setDoc(ref, { nombre, categoria: categoria || 'Documento', mime: mime || 'application/pdf', tamano: u.length, partes: partes.length, nota: nota || '', subidoPor: usuario(), fecha: f.serverTimestamp() });
        for (let i = 0; i < partes.length; i++) await f.setDoc(f.doc(f.collection(db(), 'Seguimiento_OC', ocId, 'Archivos', ref.id, 'Partes'), String(i).padStart(3, '0')), { n: i, b64: partes[i] });
        return ref.id;
    }
    /** Borra de la orden los archivos de un acta de entrega (al eliminar el acta). Devuelve cuántos quitó. */
    const eliminarArchivosActa = (ocId, numero) => eliminarArchivosCategoria(ocId, 'Acta de entrega ' + numero);
    async function eliminarArchivosCategoria(ocId, categoria) {
        const f = fs(); let n = 0;
        const sn = await f.getDocs(f.query(f.collection(db(), 'Seguimiento_OC', ocId, 'Archivos'), f.where('categoria', '==', categoria)));
        for (const d of sn.docs) {
            const ps = await f.getDocs(f.collection(db(), 'Seguimiento_OC', ocId, 'Archivos', d.id, 'Partes'));
            for (const p of ps.docs) await f.deleteDoc(p.ref);
            await f.deleteDoc(d.ref); n++;
        }
        return n;
    }
    /** Guarda un File del navegador sin interrumpir el flujo si falla. */
    async function guardarFile(ocId, file, categoria, nota) {
        if (!file) return false;
        try { return await guardarArchivo(ocId, { nombre: file.name, categoria, bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'application/octet-stream', nota }); }
        catch (e) { toast('Archivo no guardado', `${file.name}: ${e.message || e}`, 'warning'); return false; }
    }
    /** Muestra un Excel dentro del sitio (solo lectura), una pestaña por hoja; con botón para descargar. */
    function verExcel(a, u) {
        const wb = window.XLSX.read(u, { type: 'array' }), hojas = wb.SheetNames.slice(0, 12);
        const tabla = n => { const f = window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: false }).slice(0, 500).filter(r => r.some(c => String(c).trim() !== '')); const w = Math.min(40, Math.max(0, ...f.map(r => r.length)));
            return f.length ? '<table class="vx-t"><tbody>' + f.map((r, i) => '<tr>' + Array.from({ length: w }, (_, j) => (i === 0 ? '<th>' : '<td>') + esc(r[j] == null ? '' : r[j]) + (i === 0 ? '</th>' : '</td>')).join('') + '</tr>').join('') + '</tbody></table>' + (f.length >= 500 ? '<p class="cierre-hint">Se muestran las primeras 500 filas; descarga el archivo para ver todo.</p>' : '') : '<p class="cierre-hint">Hoja vacía.</p>'; };
        const o = document.createElement('div'); o.className = 'vx-ov'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
        o.innerHTML = `<div class="vx-box"><header><strong>${esc(a.nombre)}</strong><span>Solo lectura</span><button type="button" class="btn btn-outline btn-sm" data-dl>Descargar</button><button type="button" class="btn btn-primary btn-sm" data-x>Cerrar</button></header><nav>${hojas.map((n, i) => `<button type="button" data-h="${i}" class="${i ? '' : 'on'}">${esc(n)}</button>`).join('')}</nav><div class="vx-body">${tabla(hojas[0])}</div></div>`;
        document.body.appendChild(o);
        const cerrar = () => { o.remove(); document.removeEventListener('keydown', k); }, k = e => { if (e.key === 'Escape') cerrar(); };
        document.addEventListener('keydown', k);
        o.querySelector('[data-x]').addEventListener('click', cerrar); o.addEventListener('click', e => { if (e.target === o) cerrar(); });
        o.querySelectorAll('nav [data-h]').forEach(b => b.addEventListener('click', () => { o.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b)); o.querySelector('.vx-body').innerHTML = tabla(hojas[+b.dataset.h]); }));
        o.querySelector('[data-dl]').addEventListener('click', () => { const url = URL.createObjectURL(new Blob([u])); const l = document.createElement('a'); l.href = url; l.download = a.nombre; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); });
        o.querySelector('[data-x]').focus();
    }
    async function verArchivo(a) {
        const f = fs(); const snap = await f.getDocs(f.query(f.collection(db(), 'Seguimiento_OC', ocActual.id, 'Archivos', a.id, 'Partes'), f.orderBy('n')));
        let b64 = ''; snap.forEach(d => { b64 += d.data().b64; });
        if (!b64) throw new Error('El archivo no tiene contenido.');
        const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        if (/\.(xlsx|xls|csv)$/i.test(a.nombre || '') && window.XLSX) { try { return verExcel(a, u); } catch (e) { console.warn('Vista Excel falló, se descarga', e); } }
        const url = URL.createObjectURL(new Blob([u], { type: a.mime || 'application/pdf' }));
        const w = window.open(url, '_blank');
        if (!w) { const l = document.createElement('a'); l.href = url; l.download = a.nombre; document.body.appendChild(l); l.click(); l.remove(); }
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    /** Agrega a la orden un archivo que se cargó antes (orden de compra, cuadro, guía, factura…). */
    function formAgregarArchivo() {
        const cats = ['Orden de compra', 'Cuadro de distribución', 'Términos de referencia', 'Guía de despacho', 'Factura', 'Recepción conforme', 'Otro'];
        modal('Agregar archivo a la orden', `<p class="cierre-hint">Queda guardado en esta orden y se puede abrir cuando se necesite. Máximo 8 MB.</p>
            <label>Tipo de documento<select id="aa-cat">${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
            <label>Archivo (PDF, Excel o imagen)<input type="file" id="aa-file" accept="application/pdf,.xlsx,.xls,image/*"></label>
            <label>Comentario (opcional, queda en la bitácora)<textarea id="aa-nota" rows="2" maxlength="500" placeholder="Ej.: guía corregida enviada por el proveedor"></textarea></label>`, async (o) => {
            const file = (o.querySelector('#aa-file').files || [])[0]; if (!file) { toast('Falta el archivo', 'Elige el archivo.', 'warning'); return false; }
            const cat = o.querySelector('#aa-cat').value, nota = o.querySelector('#aa-nota').value.trim();
            const ok = await guardarFile(ocActual.id, file, cat, nota);
            if (!ok) return false;
            try { await registrarEvento(ocActual, { tipo: 'ARCHIVO', texto: `Archivo agregado: ${file.name} (${cat})${nota ? ' — ' + nota : ''}`, extra: { archivoIds: [ok] } }); } catch (e) { /* el archivo ya quedó guardado */ }
            toast('Archivo guardado', `${file.name} quedó en la orden.`, 'success');
        }, { ok: 'Guardar archivo' });
    }
    let archivos = [], unsubArchivos = null;
    function pintarArchivos() {
        const host = root() && root().querySelector('#soc-archivos'); if (!host) return;
        const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
        host.innerHTML = archivos.length ? '<ul class="soc-arch">' + archivos.map(a => `<li><i class="ph-bold ${/\.(xlsx|xls|csv)$/i.test(a.nombre || '') ? 'ph-file-xls' : 'ph-file-pdf'}"></i><div><strong>${esc(a.nombre)}</strong><small>${esc(a.categoria)} · ${kb(a.tamano || 0)} · ${a.fecha && a.fecha.toDate ? fmtFecha(a.fecha.toDate().toISOString().slice(0, 10)) : ''} · ${esc(a.subidoPor || '')}</small></div><button type="button" class="btn btn-outline btn-sm" data-arch="${esc(a.id)}">Ver</button></li>`).join('') + '</ul>'
            : '<p class="bodega-estantes__hint">Aún no hay archivos. Los PDF que cargues en esta orden (orden, distribución, guía, acta) quedarán aquí.</p>';
        host.querySelectorAll('[data-arch]').forEach(b => b.addEventListener('click', () => { const a = archivos.find(x => x.id === b.dataset.arch); if (a) verArchivo(a).catch(e => toast('No se pudo abrir', e.message || String(e), 'error')); }));
    }

    /** Puro. La orden tal como queda contando la recepción conforme que se envió desde Gmail (4.407): cubre las recepciones sin acta hechas hasta el día del correo. Devuelve la misma orden si no hay nada que sumar. */
    function conConformeDeCorreo(oc, m) {
        if (!oc || !m || !m.fecha) return oc; const cubre = recsPendientesDeConforme(oc).filter(r => r.recId && r.fecha && String(r.fecha) <= m.fecha);
        if (!cubre.length) {   /* el acta ya está registrada, pero sin correo enviado desde el Visor: si se mandó desde Gmail, queda como enviada (4.412) */
            const h = Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length ? oc.recepcionesConformes : (oc.recepcionConforme ? [oc.recepcionConforme] : []), u = h[h.length - 1]; if (!u || (u.correo || {}).estado === 'enviado' || String(u.fecha || '') > m.fecha) return oc;
            const c = { ...(u.correo || {}), estado: 'enviado', origen: 'gmail', fecha: m.fecha, cuando: m.cuando || '', hilo: m.hilo || '' }, n = { ...u, correo: c }, ids = new Set(u.recIds || []);
            return { ...oc, recepcionConforme: n, ...(Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length ? { recepcionesConformes: [...h.slice(0, -1), n] } : { recepcionesConformes: [n] }), recepciones: (oc.recepciones || []).map(r => r && ids.has(r.recId) && r.conforme ? { ...r, conforme: { ...r.conforme, correo: c } } : r) };
        }
        const ids = new Set(cubre.map(r => r.recId)), parcial = pendientesDe(oc).some(x => x.pendiente > 0), guias = [...new Set(cubre.map(r => String(r.guia || '').trim()).filter(Boolean))], correo = { estado: 'enviado', origen: 'gmail', fecha: m.fecha, cuando: m.cuando || '', hilo: m.hilo || '' };
        const entrada = { id: `rc-gmail-${m.hilo || m.fecha}`, recIds: [...ids], fecha: m.fecha, parcial, tipoDoc: 'GUIA', numeroDoc: guias[0] || '', documentos: guias.map(n => ({ tipo: 'GUIA', numero: n })), correo };
        const prev = Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length ? oc.recepcionesConformes : (oc.recepcionConforme ? [{ id: 'rc-prev', ...oc.recepcionConforme }] : []);
        return { ...oc, recepcionConforme: entrada, recepcionesConformes: [...prev, entrada], recepciones: oc.recepciones.map(r => r && ids.has(r.recId) ? { ...r, conforme: { ...(r.conforme || {}), fecha: m.fecha, parcial, enviada: true, correo } } : r) };
    }
    /* Lo leído en los correos de cada orden: { conforme, aceptada, prorroga, regla, fallida }. Se conoce unos segundos después de abrir la ficha. */
    const leidoCorreo = new Map();
    /** Lee los correos de la orden (sin red: ya vienen de la Bitácora) y saca lo que mueve las fechas. */
    function leerCorreos(oc, evs, conforme) {
        const L = window.SAR_CorreoLectura, B = window.SAR_Bitacora, X = window.SAR_Lector, primera = (oc.recepciones || []).filter(r => r && !r.anulada && r.fecha).map(r => String(r.fecha)).sort()[0] || '9999', P = window.SAR_PlazosOC;
        const props = B && B.extraerPropuestasDeCorreos && X && X.extraerCorreo ? B.extraerPropuestasDeCorreos(evs, X.extraerCorreo) : [], ac = props.filter(x => x.campo === 'aceptada' && x.valor <= primera && (!oc.emitida || x.valor >= oc.emitida)).sort((a, b) => String(a.valor).localeCompare(String(b.valor)))[0];
        let regla = null; if (P && !P.reglaDe(oc) && X && X.extraerCorreo) for (const e of evs) { const r = X.extraerCorreo(String(e.resumen || '')).multaRegla; if (r && num(r.pct) > 0) { regla = r; break; } }
        const fal = L.novedades(evs).find(n => n.tipo === 'ENTREGA_FALLIDA');
        return { conforme, aceptada: ac ? { fecha: ac.valor, frase: String(ac.origen || '').slice(0, 240) } : null, prorroga: L.prorrogaDe(evs, sumarHabiles), regla, fallida: fal ? L.dia(fal.fecha) : '' };
    }
    /** Puro. La orden con lo leído en los correos, solo para mostrar y calcular: lo registrado por una persona siempre manda. Un pedido de más tiempo cambia el plazo solo si fue aceptado. */
    function conLecturaDeCorreo(oc, l) {
        if (!oc || !l || oc.historica) return oc; let v = oc; const limDe = (o) => o.fechaLimite || (o.aceptada ? sumarHabiles(o.aceptada, num(o.plazoDiasHabiles) || 5) : '');
        if (!oc.aceptada && l.aceptada) v = { ...v, aceptada: l.aceptada.fecha, aceptadaCorreo: l.aceptada, fechaLimite: oc.prorroga ? oc.fechaLimite : sumarHabiles(l.aceptada.fecha, num(oc.plazoDiasHabiles) || 5) };
        const a = l.prorroga && l.prorroga.aceptada, q = l.prorroga && l.prorroga.pendiente && !(oc.prorroga && oc.prorroga.registrada && l.prorroga.pendiente.pedido && l.prorroga.pendiente.pedido.fecha <= oc.prorroga.registrada) ? l.prorroga.pendiente : null, lim = limDe(v);
        if (a && !oc.prorroga && (!lim || a.fecha > lim)) v = { ...v, fechaLimite: a.fecha, prorroga: { ...a, original: lim, porConfirmar: true } };
        if (q && !(v.prorroga && q.fecha <= v.prorroga.fecha)) v = { ...v, prorrogaPedida: q };
        if (l.regla) v = { ...v, datos: { ...(v.datos || {}), multaRegla: l.regla } };
        if (l.fallida) v = { ...v, entregaFallida: l.fallida };
        return conConformeDeCorreo(v, l.conforme);
    }
    /** Fechas que debe cumplir la orden y el respaldo del nuevo plazo, bajo el recorrido. */
    function fechasHTML(v) {
        const P = window.SAR_PlazosOC; if (!P || !P.fechasClave) return ''; const l = P.fechasClave(v), N = window.SAR_NovedadesOC, pr = v.prorroga && v.prorroga.pedido ? v.prorroga : null, q = !pr && v.prorrogaPedida && pendientesDe(v).some(x => x.pendiente > 0) ? v.prorrogaPedida : null, x = pr || q;
        const cita = (c, quien) => c ? `<div><b>${esc(quien)}</b> <small>${esc(c.de)}, ${esc(fmtFecha(c.fecha))}</small><p>«${esc(c.frase)}»</p>${c.hilo && N ? `<a target="_blank" rel="noopener" href="${esc(N.urlCorreo(c.hilo))}">Ver correo</a>` : ''}</div>` : '';
        return (l.length ? `<dl class="soc-fch">${l.map(c => `<div class="${c.tono ? 'soc-fch--' + esc(c.tono) : ''}"><dt>${esc(c.t)}</dt><dd>${esc(c.fecha ? fmtFecha(c.fecha) : c.monto != null ? peso(c.monto) : c.texto)}</dd>${c.nota ? `<small>${esc(c.nota)}</small>` : ''}</div>`).join('')}</dl>` : '')
            + (x ? `<div class="soc-resp"><h3>${pr ? 'Respaldo del nuevo plazo' : x.rechazada ? 'Pidieron más tiempo y se respondió que no' : 'Pidieron más tiempo'}</h3><div class="soc-resp__l">${cita(x.pedido, 'Lo que pidieron')}${cita(x.respuesta, 'Lo que se respondió')}</div>${pr && pr.porConfirmar ? '<button type="button" class="btn btn-outline btn-sm" id="soc-prorroga">Confirmar nuevo plazo</button>' : q && !q.rechazada ? '<button type="button" class="btn btn-outline btn-sm" id="soc-prorroga">Aceptar nuevo plazo</button>' : ''}</div>` : '');
    }
    /** Franja de la recepción conforme ya enviada: cuándo, con qué guía y desde dónde. No sale nada si aún no se envía. */
    function conformeHTML(oc, v) {
        const l = Array.isArray(v.recepcionesConformes) && v.recepcionesConformes.length ? v.recepcionesConformes : [v.recepcionConforme].filter(Boolean); if (!l.length) return '';
        const rc = l[l.length - 1], c = rc.correo || {}, ok = c.estado === 'enviado', docs = (rc.documentos || []).length ? rc.documentos : rc.numeroDoc ? [{ tipo: rc.tipoDoc, numero: rc.numeroDoc }] : [], sinAnotar = v.recepcionConforme !== oc.recepcionConforme, m = (leidoCorreo.get(oc.id) || {}).conforme;
        const hilo = c.hilo || (ok && m && m.fecha >= String(c.fecha || rc.fecha || '') ? m.hilo : ''), hora = c.cuando ? new Date(c.cuando).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }) : '', par = rc.parcial ? ' parcial' : '';
        const tit = ok ? `Recepción conforme${par} enviada el ` : c.estado === 'programado' ? `Recepción conforme${par} lista: el correo está en cola` : `Recepción conforme${par} lista: el correo no se ha enviado`;
        const det = [docs.length ? `Con ${docs.map(d => `${d.tipo === 'FACTURA' ? 'la factura' : 'la guía'} ${d.numero}`).join(', ')}` : '', hora ? `a las ${hora}` : '', c.origen === 'gmail' ? 'desde Gmail' : ''].filter(Boolean).join(', '), antes = l.length > 1 ? ` Antes ${l.length === 2 ? 'hubo otra' : `hubo otras ${l.length - 1}`}.` : '';
        return `<div class="soc-conf soc-conf--${ok ? 'ok' : 'ojo'}"><i class="ph-bold ${ok ? 'ph-seal-check' : 'ph-clock'}" aria-hidden="true"></i><div><b>${esc(tit)}${ok ? `<span>${esc(fmtFecha(c.fecha || rc.fecha))}</span>` : ''}</b>${det || antes ? `<p>${esc((det ? det.charAt(0).toUpperCase() + det.slice(1) + '.' : '') + antes)}</p>` : ''}</div>${hilo && window.SAR_NovedadesOC ? `<a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="${esc(window.SAR_NovedadesOC.urlCorreo(hilo))}">Ver correo</a>` : ''}${sinAnotar ? '<button type="button" class="btn btn-outline btn-sm" id="soc-conf-anotar">Anotar en la orden</button>' : ''}</div>`;
    }
    /** Deja en la orden la recepción conforme enviada desde Gmail, para que tampoco la pidan la lista, la campana ni los informes. Se recalcula con los datos frescos. */
    async function anotarConforme() {
        const oc = ocActual, m = oc && (leidoCorreo.get(oc.id) || {}).conforme, b = root().querySelector('#soc-conf-anotar'); if (!m) return; if (b) b.disabled = true;
        try {
            await registrarEvento(oc, { tipo: 'CONFORME', texto: `Recepción conforme enviada desde Gmail el ${fmtFecha(m.fecha)}${m.adjuntos.length ? ` (${m.adjuntos.join(', ')})` : ''}.`, notificar: false, extra: { hilo: m.hilo || '' },
                cambiosOC: (f) => { const v = conConformeDeCorreo(f, m); if (v === f) throw new Error('Esta recepción conforme ya estaba anotada.'); return { recepcionConforme: v.recepcionConforme, recepcionesConformes: v.recepcionesConformes, recepciones: v.recepciones }; } });
            toast('Anotada', 'La recepción conforme quedó registrada en la orden.', 'success');
        } catch (e) { toast('No se anotó', e.message || String(e), 'error'); if (b) b.disabled = false; }
    }

    /** Puro. Recorrido de la orden en 5 pasos con su fecha. estado: hecho | ahora | alerta | falta. «—» si el dato no se conoce. */
    function etapasOC(oc, pl) {
        const f = (x) => x ? fmtFecha(x) : '—', tot = totalesPorCentro(oc), t = tot.find(x => x.centro === CENTRO_PROPIO) || tot[0] || { pedido: 0, recibido: 0 }, vivas = (oc.recepciones || []).filter(r => r && !r.anulada && r.fecha);
        const rcs = Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length ? oc.recepcionesConformes : (oc.recepcionConforme ? [oc.recepcionConforme] : []), rc = rcs[rcs.length - 1];
        const completa = t.pedido > 0 && t.recibido >= t.pedido, algo = t.recibido > 0, atras = pl.codigo === 'ATRASADA', ultima = vivas.map(r => String(r.fecha)).sort().pop(), conf = rc && !rc.parcial;
        const l = [
            { t: 'Enviada', d: f(oc.emitida), ok: true },
            { t: 'Aceptada', d: oc.aceptada ? f(oc.aceptada) : algo || oc.prorroga ? 'falta la fecha' : oc.aceptarLimite ? 'hasta el ' + f(oc.aceptarLimite) : 'sin fecha', ok: !!oc.aceptada || algo || !!oc.prorroga, mal: pl.codigo === 'ACEPT_VENCIDA' },
            { t: completa ? 'Recibida' : algo ? 'Recibida en parte' : 'Por recibir', d: completa ? (ultima ? f(ultima) : 'completa') : (algo ? `${num(t.recibido).toLocaleString('es-CL')} de ${num(t.pedido).toLocaleString('es-CL')} u.` : oc.aceptada && pl.limite ? 'vence el ' + f(pl.limite) : 'sin plazo aún'), ok: completa, mal: atras && !completa },
            { t: 'Recepción conforme', d: rc ? f(rc.fecha) + (rc.parcial ? ', parcial' : '') : 'falta enviar', ok: !!conf },
            { t: 'Cerrada', d: oc.cerrada ? 'sí' : 'abierta', ok: !!oc.cerrada }
        ];
        let actual = false; return l.map(e => { const estado = e.ok || oc.cerrada ? 'hecho' : actual ? 'falta' : (actual = true, e.mal ? 'alerta' : 'ahora'); return { t: e.t, d: oc.cerrada && !e.ok ? (e.d === 'falta enviar' ? 'sin registro' : e.d) : e.d, estado }; });
    }
    let verTodos = false, verPedido = false, histVista = { id: '', filtro: 'todo', todos: false };
    const ETAPAS = ['En proceso', 'Aceptada', 'Despachada', 'En tránsito', 'Recibida parcial', 'Recibida', 'Con inconveniente', 'Reclamo al proveedor'];
    /* Lo escrito y no guardado en la ficha (comentario, etapa, montos de la multa) sobrevive a un cambio en tiempo real y a mirar otra orden. */
    const borradores = new Map();
    function guardarBorrador() {
        const d = root() && root().querySelector('.soc-der'), id = d && d.dataset.oc; if (!id || !d.querySelector('#soc-volver')) return null; const m = {};
        d.querySelectorAll('textarea[id], input[id]:not([type=file]):not([type=checkbox]), select[id]').forEach(e => { const base = e.tagName === 'SELECT' ? ((([...e.options].find(o => o.defaultSelected)) || e.options[0] || {}).value) : e.defaultValue; if (e.value !== base) m[e.id] = e.value; });
        d.querySelectorAll('[data-neto]').forEach(e => { if (e.value !== e.defaultValue) m['neto:' + e.dataset.neto] = e.value; });
        if (Object.keys(m).length) borradores.set(id, m); else borradores.delete(id);
        const f = d.querySelector('#soc-nota-file'), a = document.activeElement; return { id, archivos: f && f.files && f.files.length ? f.files : null, foco: a && d.contains(a) && a.id ? [a.id, a.selectionStart, a.selectionEnd] : null };
    }
    function reponerBorrador(id, prev) {
        const d = root().querySelector('.soc-der'), m = borradores.get(id) || {};
        Object.entries(m).forEach(([k, v]) => { const e = k.startsWith('neto:') ? [...d.querySelectorAll('[data-neto]')].find(x => x.dataset.neto === k.slice(5)) : d.querySelector('#' + CSS.escape(k)); if (e && !e.disabled) e.value = v; });
        if (!prev || prev.id !== id) return; const f = d.querySelector('#soc-nota-file'); if (f && prev.archivos) { try { f.files = prev.archivos; pintarAdjuntos(); } catch (e) { /* el navegador no lo permite */ } }
        if (prev.foco) { const e = d.querySelector('#' + CSS.escape(prev.foco[0])); if (e) { e.focus({ preventScroll: true }); try { e.setSelectionRange(prev.foco[1], prev.foco[2]); } catch (x) { /* no es de texto */ } } }
    }
    function pintarDetalle() {
        const previo = guardarBorrador(); pintarFicha(); if (ocActual && root().querySelector('.soc-der')) { root().querySelector('.soc-der').dataset.oc = ocActual.id; reponerBorrador(ocActual.id, previo); }
    }
    function pintarFicha() {
        const oc = ocActual; if (!oc) return;
        const v = conLecturaDeCorreo(oc, leidoCorreo.get(oc.id)), pl = estadoPlazo(v), tot = totalesPorCentro(oc), disc = discrepancias(oc);
        const cols = verTodos ? (oc.columnas || []) : columnasPropias(oc);
        const colsVis = cols.length ? cols : (oc.columnas || []), paso = pasoActual(v);   /* v: la orden contando lo que dicen los correos; solo para mostrar */
        panel('der').innerHTML = `
            <header class="soc-cab"><div class="soc-cab__t"><h1>OC ${esc(oc.numeroOC)}</h1><p>${esc(oc.proveedor || '')}${oc.descripcion ? ', ' + esc(oc.descripcion) : ''}</p></div>
                ${/* guardian-ok: accionesHTML escapa los textos */ accionesHTML(paso)}
                <button type="button" class="btn btn-outline soc-cab__x" id="soc-volver" aria-label="Cerrar ficha"><span class="soc-v-angosto">← Órdenes</span><i class="ph-bold ph-x soc-v-ancho" aria-hidden="true"></i></button></header>
            <div class="erp-card soc-ruta">${/* guardian-ok: veredictoHTML escapa los textos */ veredictoHTML(v, oc)}${/* guardian-ok: conformeHTML escapa los textos */ conformeHTML(oc, v)}<div class="soc-ruta__top"><h2>Recorrido de la orden</h2>${/* guardian-ok: chip escapa el texto */ chip(pl)}</div>
                <ol>${etapasOC(v, pl).map(e => `<li class="soc-ruta--${esc(e.estado)}"${e.estado === 'ahora' || e.estado === 'alerta' ? ' aria-current="step"' : ''}><b>${esc(e.t)}</b><span>${esc(e.d)}</span></li>`).join('')}</ol>
                ${/* guardian-ok: fechasHTML escapa los textos */ fechasHTML(v)}<p>${esc(paso.txt)}</p></div>
            <section class="erp-card soc-hist" aria-label="Historial de la orden"><div id="soc-nov-host"></div>
                <div class="soc-esc"><textarea id="soc-texto" rows="2" maxlength="1500" aria-label="Comentario" placeholder="Escribe un comentario: qué dijo el proveedor, qué falta, qué se acordó…"></textarea>
                    <div id="soc-adj" class="soc-esc__adj" hidden></div>
                    <div class="soc-esc__b"><label class="btn btn-outline soc-esc__clip"><i class="ph-bold ph-paperclip" aria-hidden="true"></i> Adjuntar<input type="file" id="soc-nota-file" multiple accept="application/pdf,.xlsx,.xls,image/*"></label>
                        <select id="soc-etapa" aria-label="Etapa de la orden"><option value="">Sin etapa</option>${ETAPAS.map(x => `<option>${esc(x)}</option>`).join('')}</select>
                        <label class="soc-esc__av"${(oc.destinatarios || []).length ? ` title="${esc(oc.destinatarios.join(', '))}"` : ' title="Esta orden no tiene destinatarios"'}><input type="checkbox" id="soc-correo"${(oc.destinatarios || []).length ? '' : ' disabled'}> ${(oc.destinatarios || []).length ? `Avisar por correo a ${num(oc.destinatarios.length)}` : 'Sin destinatarios de correo'}</label>
                        <button type="button" class="btn btn-primary" id="soc-guardar-nota">Comentar</button></div></div>
                <div id="soc-bitacora" class="nov-hist"></div></section>
            <div id="soc-plazos-host"></div>
            <div id="soc-prov-contacto"></div>
            ${(oc.otrosCentros || []).length && !verTodos ? `<p class="soc-card__sub">La orden también incluye productos de ${esc(oc.otrosCentros.map(c => c.centro + ' (memo ' + c.memo + ')').join(', '))}: no se muestran aquí.</p>` : ''}
            <details class="erp-card soc-det soc-ped" id="soc-ped"${verPedido ? ' open' : ''}><summary><h3>Pedido y recibido</h3><span class="soc-n">${(tot.find(t => t.centro === CENTRO_PROPIO) || tot[0] || { recibido: 0, pedido: 0 }).recibido} de ${(tot.find(t => t.centro === CENTRO_PROPIO) || tot[0] || { pedido: 0 }).pedido} un. recibidas</span></summary><div class="soc-sub">
                ${(oc.columnas || []).length > 1 ? `<label class="soc-toggle"><input type="checkbox" id="soc-todos" ${verTodos ? 'checked' : ''}> Ver otros centros</label>` : ''}
                <button type="button" class="btn btn-outline btn-sm" id="soc-fotos"><i class="ph-bold ph-images"></i> Buscar fotos de esta orden</button>
                ${hayRecibido(oc) ? `<button type="button" class="btn btn-outline btn-sm" id="soc-lotes"><i class="ph-bold ph-barcode"></i> Lotes y vencimientos</button>
                <button type="button" class="btn btn-outline btn-sm" id="soc-pend"><i class="ph-bold ph-file-csv"></i> Descargar pendientes</button>` : ''}</div>
                ${(() => {
                    const hist = Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length ? oc.recepcionesConformes : (oc.recepcionConforme ? [oc.recepcionConforme] : []);
                    if (!hist.length) return '';
                    const estTxt = { enviado: 'enviado', programado: 'programado', borrador: 'borrador abierto', error: 'NO se envió', sin_adjuntos: 'enviado SIN adjuntos', sin_destinatarios: 'sin destinatarios', no_enviado: 'sin correo' };
                    const docTxt = (rc) => (rc.documentos || []).length > 1 ? rc.documentos.map(x => (x.tipo === 'FACTURA' ? 'factura ' : 'guía ') + x.numero).join(', ') : ((rc.tipoDoc === 'FACTURA' ? 'factura' : 'guía') + ' ' + (rc.numeroDoc || 's/n'));
                    if (hist.length === 1) {
                        const rc = hist[0];
                        return `<p class="soc-card__sub">Recepción conforme registrada el ${esc(fmtFecha(rc.fecha))} (${esc(docTxt(rc))}${rc.parcial ? ', parcial' : ''}). Correo: ${esc(estTxt[(rc.correo || {}).estado] || '—')}.</p>`;
                    }
                    return `<p class="soc-card__sub">${num(hist.length)} recepciones conformes registradas: ${hist.map((rc, idx) => `#${num(idx + 1)} ${esc(fmtFecha(rc.fecha))} (${esc(docTxt(rc))}${rc.parcial ? ', parcial' : ', final'} · correo: ${esc(estTxt[(rc.correo || {}).estado] || '—')})`).join(' · ')}.</p>`;
                })()}
                <div class="soc-tabla"><table><thead><tr><th>Producto</th><th>Neto</th>${colsVis.map(c => `<th>${esc(c.centro)}<br><small>memo ${esc(c.memo)} · CDP ${esc(c.cdp)}</small></th>`).join('')}</tr></thead><tbody>
                ${(oc.lineas || []).filter(l => colsVis.some(c => num(l.dist && l.dist[c.key]) || num(l.recibido && l.recibido[c.key]))).map(l => `<tr><td>${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(l.descripcion, { codigo: l.codigoMP, candidata: true }) : ''}${esc(l.descripcion)}${l.codigoMP ? `<small class="soc-id">ID ${esc(l.codigoMP)}</small>` : ''}</td><td>${peso(l.valorNeto)}</td>${colsVis.map(c => {
                    const p = num(l.dist && l.dist[c.key]), r = num(l.recibido && l.recibido[c.key]); if (!p && !r) return '<td class="soc-vacio">—</td>';
                    return `<td class="soc-est--${estadoLinea(p, r)}"><strong>${r}</strong> / ${p}</td>`; }).join('')}</tr>`).join('')}
                </tbody></table></div>
                <div class="soc-resumen">${tot.filter(t => verTodos || t.centro === CENTRO_PROPIO).map(t => `<span><strong>${esc(t.centro)}</strong>: pendiente ${t.pendiente} un. · ${peso(t.netoPend)} neto de ${peso(t.netoTotal)}</span>`).join('')}</div></details>
            ${(oc.recepciones || []).length ? (() => { const cub = (window.SAR_RecepcionConforme && window.SAR_RecepcionConforme.idsRecepcionesCubiertas) ? window.SAR_RecepcionConforme.idsRecepcionesCubiertas(v) : new Set(); return `<details class="erp-card soc-det" id="soc-recs" open><summary><h3>Recepciones y recepción conforme</h3><span class="soc-n">${num(oc.recepciones.length)}</span></summary>
                <ul class="soc-arch">${oc.recepciones.map(r => `<li class="${r.anulada ? 'soc-rec-anul' : ''}"><i class="ph-bold ph-truck"></i><div><strong>${esc(r.recId)}</strong>${r.anulada ? ' · <b>ANULADA</b>' : ''}${!r.anulada && cub.has(r.recId) ? ' <span class="soc-chip soc-chip--completa">Conforme enviada</span>' : ''}<small>${esc(fmtFecha(r.fecha))} ${esc(r.hora || '')} · ${num(r.unidades)} u.${r.guia ? ' · guía ' + esc(r.guia) : ''}${r.ingresoAStock ? ' · ingresó a ' + esc(r.bodega || 'bodega') : ' · sin ingreso a stock'} · ${esc(r.usuario || '')}${r.anulada ? ' · motivo: ' + esc(r.anuladaMotivo || '') : ''}</small></div>${!r.anulada ? `<span class="soc-rc-bts">${!cub.has(r.recId) ? `<button type="button" class="btn btn-primary btn-sm" data-rc-enviar="${esc(r.recId)}">Enviar conforme</button>` : ''}<button type="button" class="btn btn-outline btn-sm" data-rc-pdf="${esc(r.recId)}">PDF</button><button type="button" class="btn btn-outline btn-sm" data-rc-docx="${esc(r.recId)}">Word</button><button type="button" class="btn btn-outline btn-sm" data-rc-ed="${esc(r.recId)}">Editar</button></span>` : ''}${esAdmin() && !r.anulada ? `<button type="button" class="btn btn-outline btn-sm" data-anular-rec="${esc(r.recId)}">Anular</button>` : ''}</li>`).join('')}</ul></details>`; })() : ''}
            ${(() => { const pe = pendientesDe(oc).filter(x => x.pendiente > 0), rc = pendientesDe(oc).reduce((t, x) => t + x.recibido, 0); if (!pe.length || !rc) return ''; const un = pe.reduce((t, x) => t + x.pendiente, 0);
                return `<details class="erp-card soc-det soc-porrec" id="soc-porrec" open><summary><h3>Pendiente de recibir (recepción parcial) <span class="soc-n">${un} un.</span></h3></summary>
                <p class="act-hint">Lo que aún no llega de esta orden. Cada línea baja o desaparece sola cuando registras su recepción, y aparece en la campana mientras falte.</p>
                <div class="soc-tabla"><table><thead><tr><th>Producto</th><th>ID</th><th>Pedido</th><th>Recibido</th><th>Falta</th></tr></thead><tbody>${pe.map(x => `<tr><td>${esc(x.producto)}</td><td>${esc(x.codigoMP || '')}</td><td>${x.pedido}</td><td>${x.recibido}</td><td><strong>${x.pendiente}</strong></td></tr>`).join('')}</tbody></table></div></details>`; })()}
            ${disc.length ? `<div class="erp-card"><h3>Diferencias por revisar <span class="soc-n">${num(disc.length)}</span></h3>
                <ul class="soc-disc">${disc.map(d => `<li class="soc-disc--${esc(d.nivel)}">${esc(d.texto)}</li>`).join('')}</ul>
                ${(oc.incidencias || []).filter(i => i.estado === 'ABIERTA').map(i => `<button type="button" class="btn btn-outline btn-sm" data-resolver="${esc(i.id)}">Resolver: ${esc(i.producto.slice(0, 30))}</button>`).join(' ')}</div>` : ''}
            <details class="erp-card soc-det"><summary><h3>Datos de la orden, memos y distribución</h3></summary>
            ${oc.datos ? `<div class="erp-card soc-datos"><h3>Datos de la orden</h3><div class="soc-datos__g">
                ${[['Despacho', oc.datos.direccionDespacho], ['Contraparte técnica', oc.datos.contraparte], ['Contacto', oc.datos.contacto], ['Horario', oc.datos.horario], ['Forma de pago', oc.datos.formaPago], ['Factura a', oc.datos.emailFactura], ['Memo', oc.datos.memo ? 'N° ' + oc.datos.memo + (oc.descripcion ? ' · ' + oc.descripcion : '') : ''], ['Contacto del proveedor', oc.datos.proveedorContacto], ['Cláusula de multas (TDR)', oc.datos.clausulaMultas], ['Total (con IVA)', oc.datos.total ? peso(oc.datos.total) : '']].filter(x => x[1]).map(x => `<div><small>${esc(x[0])}</small><span>${esc(x[1])}</span></div>`).join('')}</div></div>` : ''}
            ${memosCDPHTML(oc)}${entregasHTML(oc)}
            </details>
            <details class="erp-card soc-det" open><summary><h3>Archivos de la orden</h3></summary>
                <div class="soc-arch-acc"><button type="button" class="btn btn-outline btn-sm" id="soc-arch-add"><i class="ph-bold ph-paperclip"></i> Agregar archivo</button>
                ${oc.recepcionConforme ? '<button type="button" class="btn btn-outline btn-sm" id="soc-rc-edit"><i class="ph-bold ph-pencil-simple"></i> Editar recepción conforme</button> <button type="button" class="btn btn-outline btn-sm" id="soc-rc-regen"><i class="ph-bold ph-arrows-clockwise"></i> Regenerar recepción conforme (modelo vigente)</button>' : ''}</div>
                <div id="soc-archivos"></div></details>
            <div class="soc-pie">${esAdmin() ? '<button type="button" class="btn btn-outline btn-sm" id="soc-multa">Registrar decisión de multa</button> <button type="button" class="btn btn-outline btn-sm" id="soc-config">Configurar correo</button> <button type="button" class="btn btn-outline btn-sm soc-elim" id="soc-elim"><i class="ph-bold ph-trash"></i> Eliminar orden</button>' : ''}</div>`;
        const q = (s) => root().querySelector(s);
        if (window.SAR_NovedadesOC) { if (histVista.id !== oc.id) histVista = { id: oc.id, filtro: 'todo', todos: false }; histVista.alLeer = (evs, conforme) => { const l = leerCorreos(oc, evs, conforme), firma = JSON.stringify(l); if ((leidoCorreo.get(oc.id) || {}).firma === firma) return; const antes = JSON.stringify(conLecturaDeCorreo(oc, leidoCorreo.get(oc.id))); leidoCorreo.set(oc.id, { ...l, firma }); if (JSON.stringify(conLecturaDeCorreo(oc, l)) !== antes) setTimeout(() => { if (ocActual && ocActual.id === oc.id) pintarDetalle(); }, 0); }; window.SAR_NovedadesOC.montar(q('#soc-nov-host'), q('#soc-bitacora'), oc, pl.codigo === 'COMPLETA' || !!oc.cerrada, histVista); }
        if (window.SAR_Proveedores && window.SAR_Proveedores.pintarBloqueOC) window.SAR_Proveedores.pintarBloqueOC(q('#soc-prov-contacto'), oc);
        q('#soc-volver').addEventListener('click', cerrarFicha);
        if (window.SAR_PlazosOC && window.SAR_PlazosOC.montar && !(v.prorroga && v.prorroga.porConfirmar)) window.SAR_PlazosOC.montar(q('#soc-plazos-host'), oc, { admin: esAdmin(), toast, registrar: async (cambios, texto) => { await registrarEvento(oc, { tipo: 'MULTA', texto, cambiosOC: cambios }); toast('Registrado', texto, 'success'); } });
        marcarMigas(true);
        const ped = q('#soc-ped'); if (ped) ped.addEventListener('toggle', () => { verPedido = ped.open; });
        const tdo = q('#soc-todos'); if (tdo) tdo.addEventListener('change', (e) => { verTodos = e.target.checked; pintarDetalle(); });
        const bs = q('#soc-sig'); if (bs) bs.addEventListener('click', () => { window.location.hash = bs.dataset.go.slice(1); });
        const bft = q('#soc-fotos'); if (bft) bft.addEventListener('click', async () => {
            bft.disabled = true;
            try {
                await window.SAR_Progreso.correr('Buscando las fotos de esta orden…', async (prog) => { await registrarCatalogo({ ...ocActual, id: ocActual.id }, (t) => prog.paso(t)); if (window.SAR_Imagenes) await window.SAR_Imagenes.recargar(); }, 'Fotos buscadas');
                const dg = diagFotos, partes = [];
                if (dg.porDescripcion) partes.push(`${dg.porDescripcion} foto(s) halladas por la descripción (sin código): revísalas en Catálogo de productos`);
                if (dg.sinCodigo) partes.push(`${dg.sinCodigo} producto(s) sin código y sin coincidencia clara por descripción: pega o sube la foto a mano`);
                if (dg.yaTenian) partes.push(`${dg.yaTenian} ya tenían foto o estaban por confirmar`);
                if (dg.encontradas) partes.push(`${dg.encontradas} foto(s) encontrada(s): confírmalas en Catálogo de productos`);
                if (dg.noEncontradas) {
                    const mt = dg.motivos || {};
                    partes.push(`${dg.noEncontradas} sin foto: ` + [mt.no_en_tiendas ? 'el script no la encontró en ninguna tienda de Convenio Marco' : '', mt.sin_script ? 'falta configurar el script (Configurar correo)' : '', mt.script_rechazo ? 'el script rechazó la consulta (revisa la clave)' : '', mt.script_inaccesible ? 'no se pudo conectar con el script' : ''].filter(Boolean).join('; ') + (dg.detalle ? ` [${dg.detalle}]` : ''));
                }
                toast((dg.encontradas || dg.porDescripcion) ? 'Fotos buscadas' : 'No se encontraron fotos nuevas', partes.join(' · ') || 'Sin cambios.', (dg.encontradas || dg.porDescripcion) ? 'success' : 'warning');
                pintarDetalle();
            } catch (e) { toast('No se pudo buscar', e.message || String(e), 'error'); } finally { bft.disabled = false; }
        });
        const bre = q('#soc-recep'); if (bre) bre.addEventListener('click', () => { formRecepcion().catch(e => toast('No se pudo abrir la recepción', e.message || String(e), 'error')); });
        const brx = q('#soc-recep-extra'); if (brx) brx.addEventListener('click', () => { formRecepcion({ adicional: true }).catch(e => toast('No se pudo abrir la recepción', e.message || String(e), 'error')); });   /* 4.345 */
        const bpe = q('#soc-pend'); if (bpe) bpe.addEventListener('click', () => { if (!pendientesDe(ocActual).some(x => x.pendiente > 0)) { toast('Sin pendientes', 'Todo lo de SAR ya fue recibido.', 'success'); return; } descargarPendientes(ocActual); });
        const blo = q('#soc-lotes'); if (blo) blo.addEventListener('click', formLotes);
        root().querySelectorAll('[data-anular-rec]').forEach(b => b.addEventListener('click', async () => {
            const recId = b.dataset.anularRec;
            const motivo = String((await window.SAR_Progreso.pedir({ titulo: `Anular la recepción ${recId}`, texto: `Lo recibido vuelve a quedar «por recibir» y, si ingresó a stock, se retira de la bodega. Queda el registro en la bitácora y en el historial.${ocActual.recepcionConforme ? '<span class="sar-conf__aviso">La recepción conforme ya emitida no cambia sola: edítala o regenérala después.</span>' : ''}<br><b>Motivo:</b>`, valor: 'Recepción mal registrada', si: 'Anular recepción', no: 'Cancelar', peligro: true })) || '').trim();
            if (!motivo) return;
            const prog = window.SAR_Progreso.iniciar('Anulando la recepción…', ['Preparando la anulación…']);
            try { await anularRecepcion(ocActual, recId, motivo, (t) => prog.paso(t)); prog.listo(`Recepción ${recId} anulada: stock y cantidades revertidos`, { informe: true }); }
            catch (e) { prog.error(); toast('No se anuló la recepción', e.message || String(e), 'error'); }
        }));
        const rcDe = (id) => (ocActual.recepciones || []).find(r => r.recId === id);
        root().querySelectorAll('[data-rc-enviar]').forEach(b => b.addEventListener('click', () => {
            const rec = rcDe(b.dataset.rcEnviar); if (!rec || !window.SAR_RecepcionConforme) return;
            window.SAR_RecepcionConforme.abrir({ oc: ocActual, rec, modal, toast, enviarCorreo, guardarArchivo, eliminarCategoria: eliminarArchivosCategoria, config: configCorreo, usuario: usuario(), fmtFecha, peso, totalesPorCentro, centroPropio: CENTRO_PROPIO });
        }));
        root().querySelectorAll('[data-rc-pdf],[data-rc-docx],[data-rc-ed]').forEach(b => b.addEventListener('click', () => {
            if (!window.SAR_RecepConf) { toast('No disponible', 'El módulo de recepciones conformes no está cargado.', 'warning'); return; }
            const id = b.dataset.rcPdf || b.dataset.rcDocx || b.dataset.rcEd, rec = rcDe(id); if (!rec) return;
            if (b.dataset.rcEd) window.SAR_RecepConf.editar({ oc: ocActual, rec, toast, usuario: usuario(), guardarArchivo, eliminarCategoria: eliminarArchivosCategoria });
            else window.SAR_RecepConf.descargar(ocActual, rec, b.dataset.rcDocx ? 'docx' : 'pdf', toast);
        }));
        const bdesc = q('#soc-rc-desc'); if (bdesc) bdesc.addEventListener('click', () => {
            const rs = (ocActual.recepciones || []).filter(r => !r.anulada), rec = rs[rs.length - 1]; if (!rec || !window.SAR_RecepConf) return;
            window.SAR_RecepConf.ofrecer({ oc: ocActual, rec, toast, usuario: usuario(), guardarArchivo, eliminarCategoria: eliminarArchivosCategoria, desdeOrden: true });
        });
        const baa = q('#soc-arch-add'); if (baa) baa.addEventListener('click', formAgregarArchivo);
        const brEd = q('#soc-rc-edit'); if (brEd) brEd.addEventListener('click', () => {
            if (!window.SAR_RecepcionConforme || !window.SAR_RecepcionConforme.editar) { toast('No disponible', 'El módulo de recepción conforme no está cargado.', 'warning'); return; }
            window.SAR_RecepcionConforme.editar({ oc: ocActual, toast, guardarArchivo, eliminarCategoria: eliminarArchivosCategoria, centroPropio: CENTRO_PROPIO, usuario: usuario() });
        });
        const brg = q('#soc-rc-regen'); if (brg) brg.addEventListener('click', () => {
            if (!window.SAR_RecepcionConforme || !window.SAR_RecepcionConforme.regenerar) { toast('No disponible', 'El módulo de recepción conforme no está cargado.', 'warning'); return; }
            brg.disabled = true;
            window.SAR_RecepcionConforme.regenerar({ oc: ocActual, toast, guardarArchivo, centroPropio: CENTRO_PROPIO, usuario: usuario() }).catch(e => toast('No se pudo regenerar', e.message || String(e), 'error')).finally(() => { brg.disabled = false; });
        });
        const bco = q('#soc-conforme'); if (bco) bco.addEventListener('click', () => { if (window.SAR_RecepcionConforme) window.SAR_RecepcionConforme.abrir({ oc: ocActual, modal, toast, enviarCorreo, guardarArchivo, eliminarCategoria: eliminarArchivosCategoria, config: configCorreo, usuario: usuario(), fmtFecha, peso, totalesPorCentro, centroPropio: CENTRO_PROPIO }); });
        root().querySelectorAll('[data-acta]').forEach(b => b.addEventListener('click', () => formActaCentro(b.dataset.acta)));
        const ac = q('#soc-acepta'); if (ac) ac.addEventListener('click', formAceptacion);
        const pg = q('#soc-prorroga'); if (pg) pg.addEventListener('click', () => { const x = v.prorroga && v.prorroga.pedido ? v.prorroga : v.prorrogaPedida; formProrroga(x); }); const pm = q('#soc-prorroga-mas'); if (pm) pm.addEventListener('click', () => formProrroga(null));
        root().querySelectorAll('[data-resolver]').forEach(b => b.addEventListener('click', () => formResolver(b.dataset.resolver)));
        q('#soc-guardar-nota').addEventListener('click', guardarNota);
        q('#soc-nota-file').addEventListener('change', pintarAdjuntos);
        q('#soc-bitacora').addEventListener('click', (e) => { const b = e.target.closest('[data-barch]'), a = b && archivos.find(x => x.id === b.dataset.barch); if (a) verArchivo(a).catch(er => toast('No se pudo abrir', er.message || String(er), 'error')); });
        const an = q('#soc-conf-anotar'); if (an) an.addEventListener('click', anotarConforme);
        const vm = q('#soc-ver-multa'); if (vm) vm.addEventListener('click', () => { const d = q('#soc-plazos'); if (d) { d.open = true; d.scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
        const mm = q('#soc-mas'); if (mm) mm.addEventListener('click', (e) => { if (e.target.closest('button')) mm.open = false; });
        const m = q('#soc-multa'); if (m) m.addEventListener('click', formMulta);
        const el = q('#soc-elim'); if (el) el.addEventListener('click', () => eliminarOrden(ocActual));
        const c = q('#soc-cerrar'); if (c) c.addEventListener('click', alternarCierre);
        const cf = q('#soc-config'); if (cf) cf.addEventListener('click', formConfig);
        pintarDestinatarios(); pintarBitacora(); pintarArchivos();
    }

    /** Banner con el siguiente paso según el estado de la orden. */
    /** El título de la ruta superior ("Seguimiento de OC") vuelve a la lista cuando hay una ficha abierta. */
    function marcarMigas(on) { const bc = document.getElementById('erp-breadcrumb-current'); if (bc) { bc.classList.toggle('soc-bc-link', !!on); bc.title = on ? 'Volver a la lista de órdenes' : ''; } }
    document.addEventListener('click', (e) => { if (ocActual && e.target.closest && e.target.closest('#erp-breadcrumb-current.soc-bc-link')) cerrarFicha(); });
    /** Elimina una orden ingresada por error (solo administrador). No toca el stock: si ya hubo recepciones con ingreso a bodega, primero hay que anularlas. */
    async function eliminarOrden(oc) {
        if (!oc || !esAdmin()) return; const f = fs();
        const recs = (oc.recepciones || []).filter(r => !r.anulada);
        if (recs.length || hayRecibido(oc)) { toast('No se puede eliminar', 'Esta orden ya tiene recepciones (' + recs.length + '). Anúlalas primero para devolver el stock y luego elimínala.', 'warning'); return; }
        const t = await window.SAR_Progreso.pedir({ titulo: `Eliminar la orden ${oc.numeroOC}`, texto: 'No tiene recepciones: no hay stock que revertir. <b>Esto no se puede deshacer.</b><br>Escribe el N° de la orden para confirmar:', placeholder: String(oc.numeroOC), si: 'Eliminar orden', no: 'Cancelar', peligro: true });
        if (t == null) return; if (String(t).trim().toUpperCase() !== String(oc.numeroOC).trim().toUpperCase()) { toast('No coincide', 'El número escrito no coincide: no se eliminó nada.', 'warning'); return; }
        const prog = window.SAR_Progreso.iniciar('Eliminando la orden…', ['Borrando los archivos de la orden…']);
        try {
            const ar = await f.getDocs(f.collection(db(), 'Seguimiento_OC', oc.id, 'Archivos'));
            for (const d of ar.docs) { const ps = await f.getDocs(f.collection(db(), 'Seguimiento_OC', oc.id, 'Archivos', d.id, 'Partes')); for (const p of ps.docs) await f.deleteDoc(p.ref); await f.deleteDoc(d.ref); }
            prog.paso('Borrando la orden…'); await f.deleteDoc(f.doc(f.collection(db(), 'Seguimiento_OC'), oc.id));
            prog.listo(`Orden ${oc.numeroOC} eliminada`); lista = lista.filter(x => x.id !== oc.id); cerrarFicha();
        } catch (e) { prog.error(); toast('No se pudo eliminar', (e && e.message) || String(e), 'error'); }
    }
    const hayRecibido = (oc) => (oc.lineas || []).some(l => Object.values(l.recibido || {}).some(v => num(v) > 0));
    /** Recepciones activas que aún no tienen recepción conforme con correo emitida (soporta OC antiguas sin recepciones[]). */
    function recsPendientesDeConforme(oc) {
        if (!oc) return [];
        const activas = (Array.isArray(oc.recepciones) ? oc.recepciones : []).filter(r => r && !r.anulada);
        if (!activas.length) return (!oc.recepcionConforme && hayRecibido(oc)) ? [{ legacy: true }] : [];
        if (window.SAR_RecepcionConforme && typeof window.SAR_RecepcionConforme.recsPendientesDeConforme === 'function') {
            return window.SAR_RecepcionConforme.recsPendientesDeConforme(oc);
        }
        const cub = new Set();
        activas.forEach(r => { if (r.conforme && r.conforme.enviada) cub.add(r.recId); });
        (Array.isArray(oc.recepcionesConformes) ? oc.recepcionesConformes : []).forEach(c => { if (c && Array.isArray(c.recIds)) c.recIds.forEach(id => cub.add(id)); });
        if (!cub.size && oc.recepcionConforme && !(oc.recepcionesConformes && oc.recepcionesConformes.length) && !oc.recepcionConforme.parcial) return [];
        return activas.filter(r => !cub.has(r.recId));
    }
    /** Puro. Qué toca ahora en la orden: { txt, principal, otras }. El botón principal cambia solo a medida que avanza (4.406). */
    function pasoActual(oc) {
        const A = (id, t, go) => ({ id, t, go: go || '' }), hayRec = (oc.recepciones || []).some(r => !r.anulada), otras = [];
        if (hayRec) otras.push(A('soc-rc-desc', 'Descargar recepción conforme'));
        /* 4.345: llegó otra guía de una orden cerrada o completa → se recibe sin reabrirla */
        if (oc.cerrada) { if (!oc.historica) otras.push(A('soc-recep-extra', 'Recibir otra guía')); return { txt: oc.historica ? 'Orden cerrada.' : 'Orden cerrada. Si llega otra guía, usa «Recibir otra guía»: entra al stock y la orden sigue cerrada.', principal: null, otras }; }
        const pend = pendientesDe(oc).filter(x => x.pendiente > 0).length > 0;
        const pendOtros = !pend && totalesPorCentro(oc).some(t => t.pendiente > 0);
        const hayStock = (oc.lineas || []).some(l => Object.keys(l.ingresado || {}).some(k => num(l.ingresado[k]) > num(l.entregado && l.entregado[k])));
        const pendConf = recsPendientesDeConforme(oc), faltaConforme = pendConf.length > 0;
        const tieneConforme = !!((Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length) || oc.recepcionConforme);
        let txt, principal;
        if (pend) {
            const algo = hayRecibido(oc);
            txt = algo ? (faltaConforme ? 'Falta mercadería por recibir. Regístrala cuando llegue, o envía la recepción conforme de lo que ya llegó.' : 'Falta mercadería por recibir. La recepción conforme de lo que llegó ya está enviada.')
                : 'Cuando llegue la mercadería, regístrala; puede ser por partes.';
            principal = A('soc-recep', algo ? 'Recibir lo que falta' : 'Recibir mercadería');
            if (algo && faltaConforme) otras.unshift(A('soc-conforme', 'Recepción conforme parcial'));
            if (hayStock) txt += ' Lo ya recibido se entrega desde Actas de entrega.';
        } else if (faltaConforme) {
            const idsPend = pendConf.map(r => r && r.recId).filter(Boolean).join(', ');
            txt = pendOtros ? 'Lo del SAR ya está recibido; falta lo de otros centros. Puedes recibirlo o enviar la recepción conforme.'
                : tieneConforme && idsPend ? `Todo recibido. Falta la recepción conforme de ${idsPend}, lo último que llegó.` : 'Todo recibido. Falta la recepción conforme con la guía o factura.';
            principal = A('soc-conforme', tieneConforme ? 'Recepción conforme del saldo' : 'Recepción conforme');
            if (pendOtros) otras.unshift(A('soc-recep', 'Recibir mercadería'));
        } else {
            txt = hayStock ? 'Recepción conforme lista. Falta entregar a los centros desde las actas.' : 'Recepción conforme lista. Ya puedes cerrar la orden.';
            principal = hayStock ? A('soc-sig', 'Ir a Actas de entrega', '#view-actas-entrega') : null;
        }
        if (!pend && !pendOtros) otras.push(A('soc-recep-extra', 'Recibir otra guía'));
        otras.push(A('soc-prorroga-mas', oc.prorroga && !oc.prorroga.porConfirmar ? 'Cambiar el nuevo plazo' : 'Registrar un nuevo plazo'));
        return { txt, principal, otras };
    }
    /** Botón del paso actual y «Más», al lado del número de la orden. Cerrar y reabrir son del administrador, como antes. */
    function accionesHTML(p) {
        const oc = ocActual, l = p.otras.slice(); let pri = p.principal; const cierre = esAdmin() && oc && !oc.historica ? { id: 'soc-cerrar', t: oc.cerrada ? 'Reabrir la orden' : 'Cerrar la orden' } : null;
        if (cierre) { if (!pri && !oc.cerrada) pri = cierre; else l.push(cierre); }
        if (!pri && l.length === 1) pri = { ...l.pop(), suave: true };
        const b = (x, c) => `<button type="button" class="${esc(c)}" id="${esc(x.id)}"${x.go ? ` data-go="${esc(x.go)}"` : ''}>${esc(x.t)}</button>`;
        return `<div class="soc-cab__a">${pri ? b(pri, pri.suave ? 'btn btn-outline' : 'btn btn-primary') : ''}${l.length ? `<details class="soc-mas" id="soc-mas"><summary class="btn btn-outline">${pri ? 'Más' : 'Acciones'} <i class="ph-bold ph-caret-down" aria-hidden="true"></i></summary><div>${l.map(x => b(x, '')).join('')}</div></details>` : ''}</div>`;
    }
    document.addEventListener('click', (e) => { const m = document.getElementById('soc-mas'); if (m && m.open && !(e.target.closest && e.target.closest('#soc-mas'))) m.open = false; });
    document.addEventListener('keydown', (e) => { const m = e.key === 'Escape' && document.getElementById('soc-mas'); if (m && m.open) { m.open = false; m.querySelector('summary').focus(); } });
    /** El resultado de la orden en una frase (plazos-oc.js), con el botón de lo que falta para resolverlo. */
    function veredictoHTML(oc, real) {
        const P = window.SAR_PlazosOC; if (!P || !P.veredicto) return ''; const v = P.veredicto(oc), ico = { bien: 'ph-check-circle', ojo: 'ph-warning', mal: 'ph-warning-octagon', info: 'ph-info' }[v.nivel];
        const verMulta = ['NOTIFICAR', 'DESCARGOS', 'INFORME', 'RESOLUCION', 'PAGO'].includes(P.estadoMulta(real).paso) && !(oc.prorroga && oc.prorroga.porConfirmar);   /* con fechas sin confirmar no se abre la multa: primero se confirma */
        return `<div class="soc-ver soc-ver--${esc(v.nivel)}" role="status"><i class="ph-bold ${esc(ico)}" aria-hidden="true"></i><div><b>${esc(v.titulo)}</b><p>${esc(v.texto)}</p></div>${verMulta ? '<button type="button" class="btn btn-outline btn-sm" id="soc-ver-multa">Ver la multa</button>' : !real.aceptada && !real.cerrada ? `<button type="button" class="btn btn-outline btn-sm" id="soc-acepta">${oc.aceptadaCorreo ? 'Confirmar aceptación' : 'Registrar aceptación'}</button>` : ''}</div>`;
    }
    /** Archivos elegidos para el comentario, con la opción de quitarlos antes de guardar. */
    function pintarAdjuntos() {
        const f = root() && root().querySelector('#soc-nota-file'), h = root() && root().querySelector('#soc-adj'); if (!f || !h) return; const l = Array.from(f.files || []);
        h.hidden = !l.length; h.innerHTML = l.map((x, i) => `<span>${esc(x.name)} <button type="button" data-qa="${num(i)}" aria-label="Quitar ${esc(x.name)}">×</button></span>`).join('');
        h.querySelectorAll('[data-qa]').forEach(b => b.addEventListener('click', () => { const d = new DataTransfer(); l.forEach((x, i) => { if (i !== Number(b.dataset.qa)) d.items.add(x); }); f.files = d.files; pintarAdjuntos(); }));
    }
    function memosCDPHTML(oc) {
        const cols = oc.columnas || []; if (!cols.length) return '';
        const hayExtra = cols.some(c => c.financiamiento || c.cdp || c.total);
        const memos = (oc.memos && oc.memos.length) ? oc.memos : [...new Set(cols.map(c => c.memo).filter(Boolean))];
        if (!hayExtra && !memos.length) return '';
        return `<div class="erp-card"><h3>Memos y CDP <span class="soc-n">${memos.length ? 'memo N° ' + esc(memos.join('-')) : ''}</span></h3>
            <div class="soc-tabla"><table><thead><tr><th>Memo</th><th>Centro</th><th>Financiamiento</th><th>CDP</th><th>Neto</th><th>IVA</th><th>Total</th><th>Despacho · contraparte · contacto</th></tr></thead><tbody>${cols.map(c => `<tr><td>${esc(c.memo)}</td><td>${esc(c.centro)}</td><td>${esc(c.financiamiento || '—')}</td><td>${esc(c.cdp || '—')}</td><td>${c.neto ? peso(c.neto) : '—'}</td><td>${c.iva ? peso(c.iva) : '—'}</td><td>${c.total ? peso(c.total) : '—'}</td>
                <td><small>${[c.direccion, c.contraparte, [c.contacto, c.correo].filter(Boolean).join(' · '), c.horario].filter(Boolean).map(esc).join('<br>')}</small></td></tr>`).join('')}</tbody></table></div>
            ${oc.descripcion ? `<p class="soc-card__sub">${esc(oc.descripcion)}</p>` : ''}</div>`;
    }
    function entregasHTML(oc) {
        const est = estadoEntregas(oc), cols = oc.columnas || []; if (!est.length || est.every(e => e.centro === CENTRO_PROPIO)) return '';
        const globalPed = est.reduce((t, e) => t + e.pedido, 0), globalEnt = est.reduce((t, e) => t + e.entregado, 0), globalRec = est.reduce((t, e) => t + e.recibido, 0);
        return `<div class="erp-card"><h3>Distribución y entregas por centro <span class="soc-n">${globalEnt} de ${globalPed} entregadas · ${globalRec} recibidas</span></h3>
            ${est.map(e => {
                const c = cols.find(x => x.key === e.key), propio = e.centro === CENTRO_PROPIO;
                return `<div class="soc-entrega"><div class="soc-sub"><strong>${esc(e.centro)}</strong> <small>memo ${esc(e.memo)}${e.cdp ? ' · CDP ' + esc(e.cdp) : ''}</small>
                    <span class="soc-chip soc-chip--${e.estado === 'ENTREGADO' ? 'completa' : e.estado === 'SIN_RECIBIR' ? 'en_plazo' : 'cerrada'}">${esc(ETIQ_ENTREGA[e.estado])}</span>
                    ${!propio && e.entregable > 0 ? `<button type="button" class="btn btn-primary btn-sm" data-acta="${esc(e.key)}"><i class="ph-bold ph-file-text"></i> Generar acta (${e.entregable} un.)</button>` : ''}</div>
                    <div class="soc-tabla"><table><thead><tr><th>Producto</th><th>Pedido</th><th>Recibido</th><th>En bodega</th><th>Entregado</th><th>Pendiente</th></tr></thead><tbody>${(oc.lineas || []).map(l => {
                        const p = num(l.dist && l.dist[e.key]); if (!p) return '';
                        const r = num(l.recibido && l.recibido[e.key]), g = num(l.ingresado && l.ingresado[e.key]), en = num(l.entregado && l.entregado[e.key]);
                        return `<tr><td>${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(l.descripcion, { codigo: l.codigoMP, candidata: true }) : ''}${esc(l.descripcion)}${l.codigoMP ? `<small class="soc-id">ID ${esc(l.codigoMP)}</small>` : ''}</td><td>${p}</td><td>${r}</td><td>${Math.max(0, g - en)}</td><td>${en}</td><td class="${p - en > 0 ? 'soc-est--parcial' : 'soc-est--ok'}"><strong>${Math.max(0, p - en)}</strong></td></tr>`; }).join('')}</tbody></table></div></div>`; }).join('')}
            <p class="bodega-estantes__hint">"Recibido" = lo registrado en Recibir mercadería · "En bodega" = ingresado al stock y aún sin entregar · "Entregado" = en actas emitidas desde esta orden. Cada acta descuenta el stock y deja el saldo pendiente actualizado.</p></div>`;
    }
    /** Acta de entrega a un centro con lo que ya llegó a bodega y aún no se entrega. */
    async function formActaCentro(key) {
        const oc = ocActual, c = (oc.columnas || []).find(x => x.key === key); if (!c || !window.SAR_ActasEntrega) { toast('No disponible', 'El módulo de actas no está cargado.', 'warning'); return; }
        let bodegas = [];
        try { const bs = await fs().getDocs(fs().collection(db(), 'Bodegas')); bs.forEach(d => { const b = d.data(); if (b.isActive !== false && b.name) bodegas.push(b.name); }); } catch (e) { /* sin lista */ }
        bodegas.sort((a, b) => (/central/i.test(b) - /central/i.test(a)) || a.localeCompare(b, 'es'));
        if (!bodegas.length) bodegas = ['Bodega Central'];
        const filas = (oc.lineas || []).map((l, i) => ({ i, l, disp: Math.max(0, num(l.ingresado && l.ingresado[key]) - num(l.entregado && l.entregado[key])) })).filter(x => x.disp > 0);
        if (!filas.length) { toast('Nada por entregar', 'No hay unidades en bodega para este centro. Registra la recepción con "Ingresar al stock".', 'warning'); return; }
        modal(`Acta de entrega · ${c.centro} (memo ${c.memo})`, `
            <div class="soc-fila"><label>Bodega de origen<select id="a-bod">${bodegas.map(b => `<option>${esc(b)}</option>`).join('')}</select></label><label>Centro que recibe<input type="text" id="a-centro" value="${esc(c.centro)}"></label></div>
            <div class="soc-fila"><label>Recibe (nombre)<input type="text" id="a-rn" value="${esc(c.contraparte || '')}"></label><label>Cargo<input type="text" id="a-rc"></label></div>
            <div class="soc-tabla"><table><thead><tr><th>Producto</th><th>En bodega</th><th>Entregar ahora</th></tr></thead><tbody>${filas.map(x => `<tr data-i="${x.i}"><td>${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(x.l.descripcion, { codigo: x.l.codigoMP }) : ''}${esc(x.l.insumoName || x.l.descripcion)}${x.l.codigoMP ? `<small class="soc-id">ID ${esc(x.l.codigoMP)}</small>` : ''}</td><td>${x.disp}</td><td><input type="number" min="0" max="${x.disp}" class="a-c" value="${x.disp}"></td></tr>`).join('')}</tbody></table></div>
            <small>Se emite el acta con el mismo formato de siempre, se descuenta el stock de la bodega (FEFO) y la orden queda con lo entregado y lo pendiente. Si entregas menos, el resto queda para otra acta.</small>`, async (o) => {
            const origen = o.querySelector('#a-bod').value, items = [];
            for (const tr of o.querySelectorAll('tr[data-i]')) {
                const i = Number(tr.dataset.i), cant = num(tr.querySelector('.a-c').value), l = oc.lineas[i], x = filas.find(f => f.i === i);
                if (cant > x.disp) { toast('Cantidad inválida', `${l.descripcion}: máximo ${x.disp}.`, 'warning'); return false; }
                if (cant > 0) {
                    const nombre = String(l.insumoName || l.descripcion).trim(); let id = null;
                    const q = await fs().getDocs(fs().query(fs().collection(db(), 'Insumos'), fs().where('name', '==', nombre), fs().limit(10)));
                    q.forEach(d => { if (!id && d.data().location === origen && !d.data().fusionadoEn) id = d.id; });
                    if (!id) { const t = await fs().getDoc(fs().doc(db(), 'Insumos', `tras_${slug(nombre)}__${slug(origen)}`)); if (t.exists()) { id = t.id; if (t.data().fusionadoEn && window.SAR_Fusion) { const v = await window.SAR_Fusion.seguir(t.id); id = v ? v.id : null; } } }   /* ficha unida: la que quedó */
                    items.push(id ? { id, nombre, cantidad: cant, ocI: i } : { manual: true, nombre, cantidad: cant, ocI: i });
                }
            }
            if (!items.length) { toast('Sin cantidades', 'Indica cuántas unidades se entregan.', 'warning'); return false; }
            const A = window.SAR_ActasEntrega, borrador = { origen, centro: o.querySelector('#a-centro').value.trim(), items, pendientes: [], documentos: [{ tipo: 'OC', numero: oc.numeroOC, detalle: `memo ${c.memo}` }], recibe: { nombre: o.querySelector('#a-rn').value.trim(), cargo: o.querySelector('#a-rc').value.trim() }, oc: { id: oc.id, numeroOC: oc.numeroOC, key, memo: c.memo, cdp: c.cdp } };
            const err = A.validarBorrador(borrador); if (err.length) { toast('Revisa el acta', err[0], 'warning'); return false; }
            const total = items.reduce((t, x) => t + x.cantidad, 0);
            if (!(await confirmar('Emitir acta', `Se emitirá el acta para ${borrador.centro} (${total} unidades) y se descontará de ${origen}.`, 'Emitir acta'))) return false;
            const acta = await A.emitir(borrador, usuario());
            toast('Acta emitida', `${acta.numero} · stock descontado y orden actualizada.`, 'success');
            try { await A.descargarActa(acta, 'pdf'); } catch (e) { toast('Descarga', 'El acta se emitió; descárgala desde "Actas emitidas": ' + e.message, 'warning'); }
        });
    }

    function pintarDestinatarios() {
        const host = root().querySelector('#soc-dest'); if (!host || !ocActual) return;
        const dest = ocActual.destinatarios || [];
        host.innerHTML = `<div class="soc-chips">${dest.length ? dest.map((d, i) => `<span class="bodega-estantes__chip">${esc(d)} <button type="button" class="soc-x" data-quitar="${i}" aria-label="Quitar ${esc(d)}">×</button></span>`).join('') : '<small>Aún no hay destinatarios.</small>'}</div>
            <div class="soc-add"><input type="email" id="soc-nuevo-mail" placeholder="correo@dominio.cl" autocomplete="off"><button type="button" class="btn btn-outline btn-sm" id="soc-add-mail">Agregar</button>
            ${(configCorreo.destinatariosBase || []).length ? '<button type="button" class="btn btn-outline btn-sm" id="soc-base">Agregar lista base</button>' : ''}</div>
            <small class="bodega-estantes__hint">${configCorreo.webhookUrl ? 'Envío automático configurado.' : 'El envío automático aún no está configurado: se abrirá un borrador en tu correo.'}</small>`;
        const guardar = async (arr) => { try { await fs().updateDoc(fs().doc(fs().collection(db(), 'Seguimiento_OC'), ocActual.id), { destinatarios: arr }); } catch (e) { toast('Error', 'No se guardó la lista: ' + (e.code || e.message), 'error'); } };
        host.querySelectorAll('[data-quitar]').forEach(b => b.addEventListener('click', () => guardar(dest.filter((_, i) => i !== Number(b.dataset.quitar)))));
        host.querySelector('#soc-add-mail').addEventListener('click', () => {
            const v = host.querySelector('#soc-nuevo-mail').value.trim().toLowerCase();
            if (!emailValido(v)) { toast('Correo no válido', 'Revisa la dirección.', 'warning'); return; }
            if (!dest.includes(v)) guardar([...dest, v]);
        });
        const b = host.querySelector('#soc-base'); if (b) b.addEventListener('click', () => guardar([...new Set([...dest, ...configCorreo.destinatariosBase])]));
    }

    const DESTINO_RECEPCION = ['mariel.quintanilla@cormumel.cl', 'compras.sar@cormumel.cl', 'matias.bustos@cormumel.cl'];   // correo de cada recepción: siempre estos tres
    const ICONOS = { LOTE: 'Lote y vencimiento', CONFORME: 'Recepción conforme', INCIDENCIA: 'Incidencia', ACEPTACION: 'Aceptación', PRORROGA: 'Nuevo plazo', NOTA: 'Comentario', ARCHIVO: 'Archivo', RECEPCION: 'Recepción', RECEPCION_ANULADA: 'Recepción anulada', MULTA: 'Multa', ESTADO: 'Estado', CREACION: 'Ingreso' };
    /** Texto del aviso por correo de un registro. */
    const avisoDe = (c) => !c ? '' : ({ enviado: `Correo enviado a ${(c.destinatarios || []).length} destinatario(s)`, programado: 'Correo en cola: sale desde las 08:00 del próximo día hábil', borrador: 'Borrador de correo abierto', error: 'El correo no se pudo enviar' + (c.detalle ? ': ' + c.detalle : ''), sin_destinatarios: 'Sin destinatarios: no se envió correo' })[c.estado] || '';
    /** Lo registrado en la orden se muestra en «Todo lo que ha pasado», junto a los correos (novedades-oc.js). */
    function pintarBitacora() {
        if (!ocActual || !window.SAR_NovedadesOC) return;
        window.SAR_NovedadesOC.hitos(ocActual.id, eventos.map(e => ({ id: e.id, tipo: e.tipo, titulo: ICONOS[e.tipo] || e.tipo, texto: e.texto || '', autor: e.autor || '', fecha: e.fecha && e.fecha.toDate ? e.fecha.toDate().toISOString() : typeof e.fecha === 'string' ? e.fecha : '',
            etapa: e.etapa || '', archivos: (e.archivoIds || []).map(id => archivos.find(x => x.id === id)).filter(Boolean).map(a => ({ id: a.id, nombre: a.nombre || 'Archivo' })), aviso: avisoDe(e.correo), avisoMal: !!(e.correo && e.correo.estado === 'error') })));
    }

    /** Registra un evento (con correo opcional). El evento se escribe una sola vez, con el resultado del envío. */
    async function registrarEvento(oc, { tipo, texto, titulo, notificar, extra, cambiosOC }) {
        let correo = null;
        if (notificar) {
            const aplicado = cambiosOC ? (typeof cambiosOC === 'function' ? cambiosOC(oc) : cambiosOC) : {};
            const mail = armarCorreo({ ...oc, ...aplicado }, titulo || ICONOS[tipo] || 'Aviso', texto, usuario());
            correo = await enviarCorreo(oc.destinatarios || [], mail);
        }
        const f = fs();
        const evRef = f.doc(f.collection(db(), 'Seguimiento_OC', oc.id, 'Eventos'));
        const ocRef = f.doc(f.collection(db(), 'Seguimiento_OC'), oc.id);
        const ev = { tipo, texto, autor: usuario(), fecha: f.serverTimestamp(), ...(correo ? { correo } : {}), ...(extra || {}) };
        await f.runTransaction(db(), async (tx) => {
            if (cambiosOC) {
                const s = await tx.get(ocRef); if (!s.exists()) throw new Error('La orden ya no existe.');
                tx.update(ocRef, { ...(typeof cambiosOC === 'function' ? cambiosOC(s.data()) : cambiosOC), actualizadoEn: f.serverTimestamp() });
            }
            tx.set(evRef, ev);
        });
        return correo;
    }

    async function guardarNota() {
        const oc = ocActual; if (!oc) return;   /* la orden queda fija al empezar: si abren otra mientras suben los adjuntos, el comentario va a la correcta */
        const t = root().querySelector('#soc-texto').value.trim(), notificar = root().querySelector('#soc-correo').checked;
        if (!t) { toast('Falta el texto', 'Escribe la nota o el aviso.', 'warning'); return; }
        const btn = root().querySelector('#soc-guardar-nota'); btn.disabled = true;
        try {
            const etapa = root().querySelector('#soc-etapa').value, fl = Array.from(root().querySelector('#soc-nota-file').files || []), ids = [];
            for (const file of fl) { const id = await guardarFile(oc.id, file, 'Adjunto a comentario', t.slice(0, 120)); if (id) ids.push(id); }
            const c = await registrarEvento(oc, { tipo: 'NOTA', texto: t, titulo: 'Aviso de seguimiento', notificar, extra: { ...(etapa ? { etapa } : {}), ...(ids.length ? { archivoIds: ids } : {}) } });
            borradores.delete(oc.id); if (ocActual && ocActual.id === oc.id) { const tx = root().querySelector('#soc-texto'), fi = root().querySelector('#soc-nota-file'), et = root().querySelector('#soc-etapa'); if (tx) tx.value = ''; if (fi) { fi.value = ''; pintarAdjuntos(); } if (et) et.value = ''; }
            toast('Registrado', c ? ({ enviado: 'Nota guardada y correo enviado.', borrador: 'Nota guardada; se abrió un borrador de correo.', error: 'Nota guardada, pero el correo no se pudo enviar.', sin_destinatarios: 'Nota guardada. No hay destinatarios para el correo.' })[c.estado] : 'Nota guardada.', c && c.estado === 'error' ? 'warning' : 'success');
        } catch (e) { toast('No se guardó', (e.code || '') + ' ' + e.message, 'error'); }
        btn.disabled = false;
    }

    /** Aviso de confirmación con la identidad visual del sitio (reemplaza window.confirm). */
    function confirmar(titulo, texto, ok) {
        return new Promise((res) => {
            const ov = document.createElement('div'); ov.className = 'cierre-overlay';
            ov.innerHTML = `<div class="cierre-box cierre-box--aviso" role="alertdialog" aria-modal="true" aria-label="${esc(titulo)}"><h3>${esc(titulo)}</h3><p class="cierre-hint" style="white-space:pre-line">${esc(texto)}</p><div class="cierre-acciones"><button type="button" class="btn btn-outline" data-x>Cancelar</button><button type="button" class="btn btn-primary" data-ok>${esc(ok || 'Aceptar')}</button></div></div>`;
            document.body.appendChild(ov);
            const fin = (v) => { ov.remove(); res(v); };
            ov.querySelector('[data-x]').addEventListener('click', () => fin(false));
            ov.querySelector('[data-ok]').addEventListener('click', () => fin(true));
            ov.addEventListener('click', (e) => { if (e.target === ov) fin(false); });
            ov.querySelector('[data-ok]').focus();
        });
    }

    // --- ventanas de formulario simples ---
    function modal(titulo, html, onListo, opts) {
        opts = opts || {};
        const ov = document.createElement('div'); ov.className = 'cierre-overlay';
        ov.innerHTML = `<div class="cierre-box${opts.ancho ? ' cierre-box--ancho' : ''}" role="dialog" aria-modal="true" aria-label="${esc(titulo)}"><h3>${esc(titulo)}</h3>${html}<div class="cierre-acciones"><button type="button" class="btn btn-outline" data-x>Cancelar</button><button type="button" class="btn btn-primary" data-ok>${esc(opts.ok || 'Guardar')}</button></div></div>`;
        document.body.appendChild(ov);
        const cerrar = () => ov.remove();
        ov.querySelector('[data-x]').addEventListener('click', cerrar);
        ov.querySelector('[data-ok]').addEventListener('click', async (e) => { e.target.disabled = true; try { const r = await onListo(ov); if (r !== false) cerrar(); else e.target.disabled = false; } catch (err) { toast('Error', (err.code || '') + ' ' + err.message, 'error'); e.target.disabled = false; } });
        return ov;
    }

    /** Unidades ingresadas al stock sin lote/vencimiento, aún por completar (recepciones menos asignaciones ya hechas). */
    function lotesPendientes(oc, evs) {
        const m = new Map();
        const k = (i, desc) => `${i}|${desc}`;
        evs.filter(e => e.tipo === 'RECEPCION' && e.ingresoAStock).forEach(e => (e.detalle || []).forEach(d => {
            if (d.lote || d.vence) return;
            const nombre = d.insumoName || ((oc.lineas || []).find(l => l.descripcion === d.descripcion) || {}).insumoName || d.descripcion;
            const bodega = d.bodega || e.bodegaDestino || 'Bodega Central', key = k(nombre + '@' + bodega, d.descripcion), x = m.get(key) || { insumoName: nombre, descripcion: d.descripcion, bodega, cantidad: 0 };
            x.cantidad += num(d.cantidad); m.set(key, x);
        }));
        evs.filter(e => e.tipo === 'LOTE').forEach(e => (e.detalle || []).forEach(d => {
            const x = m.get(k(d.insumoName + '@' + (d.bodega || 'Bodega Central'), d.descripcion)); if (x) x.cantidad -= num(d.cantidad);
        }));
        return [...m.values()].filter(x => x.cantidad > 0);
    }
    async function formLotes() {
        const oc = ocActual, pend = lotesPendientes(oc, eventos);
        if (!pend.length) { toast('Todo al día', 'No hay unidades recibidas sin lote o vencimiento.', 'info'); return; }
        const ov = modal('Lotes y vencimientos', `<p class="cierre-hint">Completa el lote y el vencimiento de lo que ya ingresó al stock. Puedes asignar solo una parte de las unidades.</p>
            <div class="soc-tabla"><table><thead><tr><th>Producto</th><th>Bodega</th><th>Sin lote</th><th>Unidades</th><th>Lote</th><th>Vence</th></tr></thead><tbody>${pend.map((x, n) => `<tr data-n="${n}"><td>${esc(x.insumoName)}</td><td>${esc(x.bodega)}</td><td>${x.cantidad}</td><td><input type="number" class="l-c" min="0" max="${x.cantidad}" value="${x.cantidad}" aria-label="Unidades"></td><td><input class="l-l" placeholder="Lote" aria-label="Lote"></td><td><input type="date" class="l-v" aria-label="Vencimiento"></td></tr>`).join('')}</tbody></table></div>`, async (o) => {
            const cambios = [];
            o.querySelectorAll('tr[data-n]').forEach(tr => {
                const x = pend[+tr.dataset.n], c = num(tr.querySelector('.l-c').value), l = tr.querySelector('.l-l').value.trim().toUpperCase(), v = tr.querySelector('.l-v').value;
                if (c > 0 && (l || v)) cambios.push({ ...x, asignar: c, lote: l || 'S/L', vence: v || 'N/A' });
            });
            if (!cambios.length) { toast('Sin cambios', 'Indica lote o vencimiento en al menos una fila.', 'warning'); return false; }
            if (cambios.some(c => !Number.isInteger(c.asignar) || c.asignar > c.cantidad)) { toast('Cantidad no válida', 'Las unidades deben ser enteras y no superar las que no tienen lote.', 'warning'); return false; }
            if (cambios.some(c => c.vence !== 'N/A' && c.vence < hoyISO())) { toast('Vencimiento pasado', 'Hay una fecha anterior a hoy. Revísala.', 'warning'); return false; }
            await asignarLotes(oc, cambios);
            toast('Lotes actualizados', 'El stock quedó con los lotes y vencimientos indicados.', 'success');
        }, { ancho: true, ok: 'Guardar' });
        return ov;
    }
    async function asignarLotes(oc, cambios) {
        const f = fs();
        const refs = [];
        for (const c of cambios) {
            const snap = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('name', '==', c.insumoName), f.limit(10)));
            let ref = null; snap.forEach(x => { const l = x.data().location; if (!ref && (l === c.bodega || !l) && !x.data().fusionadoEn) ref = f.doc(f.collection(db(), 'Insumos'), x.id); });
            if (!ref) throw new Error(`No se encontró "${c.insumoName}" en ${c.bodega}.`);
            refs.push(ref);
        }
        await f.runTransaction(db(), async (tx) => {
            const docs = new Map();
            for (const r of refs) if (!docs.has(r.path)) docs.set(r.path, { ref: r, data: (await tx.get(r)).data() });
            cambios.forEach((c, n) => {
                const d = docs.get(refs[n].path), lotes = (Array.isArray(d.data.batches) ? d.data.batches : []).map(b => ({ ...b }));
                const sin = lotes.find(b => (b.batch || 'S/L') === 'S/L' && (b.expirationDate || 'N/A') === 'N/A');
                if (!sin || num(sin.quantity) < c.asignar) throw new Error(`"${c.insumoName}": ya no hay ${c.asignar} unidades sin lote en el stock.`);
                sin.quantity = num(sin.quantity) - c.asignar;
                const ex = lotes.find(b => b.batch === c.lote && (b.expirationDate || 'N/A') === c.vence);
                if (ex) ex.quantity = num(ex.quantity) + c.asignar; else lotes.push({ batch: c.lote, quantity: c.asignar, expirationDate: c.vence });
                d.data.batches = lotes.filter(b => num(b.quantity) > 0);
            });
            docs.forEach(d => { const b = d.data.batches; if (typeof window.fefoCompare === 'function') b.sort(window.fefoCompare); const prox = b[0]; tx.update(d.ref, { batches: b, batch: prox ? prox.batch : '', expirationDate: prox ? prox.expirationDate : 'N/A' }); });
        });
        await registrarEvento(oc, { tipo: 'LOTE', texto: 'Lote/vencimiento asignado:\n' + cambios.map(c => `- ${c.insumoName} (${c.bodega}): ${c.asignar} un. · lote ${c.lote} · vence ${c.vence === 'N/A' ? 's/v' : fmtFecha(c.vence)}`).join('\n'), extra: { detalle: cambios.map(c => ({ bodega: c.bodega, insumoName: c.insumoName, descripcion: c.descripcion, cantidad: c.asignar, lote: c.lote, vence: c.vence })) } });
    }

    function formNueva() {
        let cuadro = null;
        const ov = modal('Ingresar orden de compra (cuadro Excel)', `
            <label>N° de orden (Mercado Público)<input type="text" id="n-num" placeholder="1298355-840-AG26" autocomplete="off"></label>
            <label>Proveedor<input type="text" id="n-prov" placeholder="Nombre del proveedor"></label>
            <label>Descripción<input type="text" id="n-desc" placeholder="Ej.: productos para monitoreo de pacientes"></label>
            <div class="soc-fila"><label>Emitida<input type="date" id="n-emi"></label><label>Aceptada por el proveedor<input type="date" id="n-ace"></label><label>Plazo (días hábiles)<input type="number" id="n-plazo" min="1" max="60" value="5"></label></div>
            <label>Cuadro de distribución (Excel)<input type="file" id="n-file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"></label>
            <div id="n-prev" class="cierre-hint">Sube el Excel con las columnas "MEMO N° … CDP N° …" para cargar los productos y la distribución por centro.</div>`,
            async (o) => {
                const q = (s) => o.querySelector(s);
                const numero = q('#n-num').value.trim().toUpperCase(), ace = q('#n-ace').value;
                if (!numero) { toast('Falta el número', 'Escribe el N° de la orden.', 'warning'); return false; }
                if (!ace) { toast('Falta la fecha', 'Indica cuándo aceptó la orden el proveedor (desde ahí corre el plazo).', 'warning'); return false; }
                if (!cuadro) { toast('Falta el cuadro', 'Sube el Excel del cuadro de distribución.', 'warning'); return false; }
                const id = slug(numero);
                const ref = fs().doc(fs().collection(db(), 'Seguimiento_OC'), id);
                if ((await fs().getDoc(ref)).exists()) { toast('Ya existe', 'Esa orden ya está en seguimiento.', 'warning'); return false; }
                const plazo = num(q('#n-plazo').value) || 5;
                const datosExtra = (cuadro.contraparte || cuadro.contacto || cuadro.direccionDespacho || cuadro.emailContacto || cuadro.totalGeneral)
                    ? { contraparte: cuadro.contraparte || '', contacto: [cuadro.contacto, cuadro.emailContacto].filter(Boolean).join(' · '), direccionDespacho: cuadro.direccionDespacho || '', ...(cuadro.totalGeneral ? { total: cuadro.totalGeneral } : {}) }
                    : null;
                const oc = { numeroOC: numero, proveedor: q('#n-prov').value.trim(), descripcion: q('#n-desc').value.trim(), emitida: q('#n-emi').value || '', aceptada: ace,
                    plazoDiasHabiles: plazo, fechaLimite: sumarHabiles(ace, plazo), columnas: cuadro.columnas, lineas: cuadro.lineas, ...(datosExtra ? { datos: datosExtra } : {}), destinatarios: [...(configCorreo.destinatariosBase || [])],
                    multa: { estado: 'por_evaluar' }, cerrada: false, creadoPor: usuario(), creadoEn: fs().serverTimestamp() };
                await fs().runTransaction(db(), async (tx) => {
                    tx.set(ref, oc);
                    tx.set(fs().doc(fs().collection(db(), 'Seguimiento_OC', id, 'Eventos')), { tipo: 'CREACION', texto: `Orden ingresada: ${cuadro.lineas.length} productos, ${cuadro.columnas.length} memos/CDP. Vence el ${fmtFecha(oc.fechaLimite)}.`, autor: usuario(), fecha: fs().serverTimestamp() });
                });
                catalogoEnSegundoPlano({ ...oc, id });
                await guardarFile(id, q('#n-file').files[0], 'Cuadro de distribución');
                toast('Orden ingresada', `Vence el ${fmtFecha(oc.fechaLimite)}.`, 'success');
            });
        ov.querySelector('#n-file').addEventListener('change', async (e) => {
            const prev = ov.querySelector('#n-prev'); cuadro = null;
            try {
                if (typeof XLSX === 'undefined') throw new Error('No cargó la librería de Excel.');
                const f = e.target.files[0]; if (!f) return;
                const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
                cuadro = parsearCuadro(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null }));
                const nNum = ov.querySelector('#n-num');
                if (cuadro.numeroOC && nNum && !nNum.value.trim()) nNum.value = cuadro.numeroOC;
                const aviso = cuadro.lineas.filter(l => l.totalDeclarado != null && Object.values(l.dist).reduce((a, b) => a + b, 0) !== l.totalDeclarado).length;
                prev.innerHTML = `<strong>${cuadro.lineas.length}</strong> productos · <strong>${cuadro.columnas.length}</strong> memos/CDP (${[...new Set(cuadro.columnas.map(c => c.centro))].map(esc).join(', ')})${aviso ? ` · <span class="cierre-error">${aviso} línea(s) no cuadran con el total del archivo</span>` : ''}`;
            } catch (err) { prev.innerHTML = `<span class="cierre-error">${esc(err.message)}</span>`; }
        });
    }

    // ---------------------------------------------------------------
    // Ingreso de una OC desde el PDF de Mercado Público (con pantalla de revisión)
    // ---------------------------------------------------------------
    const sumarDias = (iso, n) => { const d = deISO(iso); d.setDate(d.getDate() + n); return aISO(d); };
    const memosDe = (v) => (String(v.memo || '').trim() ? String(v.memo).split(/\s*[-,/y]\s*/).filter(Boolean) : (v.memos || []));
    /** Puro (4.420): extrae claves normalizadas de OC presentes en un texto (ej. 1298355-1092-CM26). */
    function clavesOCEnTexto(t) {
        const out = new Set(), re = /(\d{4})\s?-?\s?(\d{3})\s?-\s?(\d{1,5})\s?-\s?([A-Za-z]{1,3}\d{2})/g;
        let m;
        while ((m = re.exec(String(t || ''))) !== null) out.add(`${m[1]}${m[2]}-${parseInt(m[3], 10)}-${m[4].toUpperCase()}`);
        return [...out];
    }
    /**
     * Puro (4.421): ordena los correos donde buscar el cuadro (sin usar e.motivo):
     * A) adjuntan el PDF/OC de esta orden (más antiguo primero);
     * B) su ASUNTO nombra esta orden (más antiguo primero);
     * C) su RESUMEN nombra esta orden (más nuevo primero);
     * D) el resto (más nuevo primero).
     * Un correo que nombra otra orden y no esta se descarta. Uno que nombra varias órdenes y también esta va al final de su grupo.
     */
    function elegirCorreosCuadro(eventos, numeroOC, max) {
        const tope = Math.max(1, Number(max) || 8);
        const kOC = clavesOCEnTexto(numeroOC)[0] || String(numeroOC || '').trim().toUpperCase();
        const B = window.SAR_Bitacora;
        const esAdjTipoOC = (nombre) => {
            if (B && typeof B.clasificarAdjunto === 'function') return B.clasificarAdjunto(nombre) === 'OC';
            const n = String(nombre || '').toLowerCase();
            if (/distribuci|\bcuadro\b|terminos|\btdr\b|referencia|factura|^fact?[\s_-]?\d|guia|\bgde\b/.test(n)) return false;
            return /\d{7}\s?-\s?\d{1,5}\s?-\s?[a-z]{2}\d{2}/.test(n) || /orden.{0,4}compra|^oc[\s_-]?\d/.test(n);
        };
        const vistos = new Set(), cand = [];
        (eventos || []).forEach(e => {
            const id = String((e && e.id) || '').trim();
            if (!/^[0-9a-f]{8,32}$/i.test(id) || vistos.has(id)) return;
            vistos.add(id);
            const adjs = Array.isArray(e.adjuntos) ? e.adjuntos : [];
            const ocsAsunto = clavesOCEnTexto(e.asunto || '');
            const ocsResumen = clavesOCEnTexto(e.resumen || '');
            const ocsAdj = [];
            let tieneAdjOC = false;
            adjs.forEach(nombre => {
                const ks = clavesOCEnTexto(nombre);
                ks.forEach(k => { if (!ocsAdj.includes(k)) ocsAdj.push(k); });
                if (kOC && esAdjTipoOC(nombre) && ks.includes(kOC)) tieneAdjOC = true;
            });
            const todas = new Set([...ocsAsunto, ...ocsResumen, ...ocsAdj]);
            const nombraEsta = !!(kOC && todas.has(kOC));
            if (kOC && todas.size > 0 && !nombraEsta) return;
            const enAsunto = !!(kOC && ocsAsunto.includes(kOC));
            const enResumen = !!(kOC && ocsResumen.includes(kOC));
            const grupo = tieneAdjOC ? 0 : enAsunto ? 1 : enResumen ? 2 : 3;
            const varias = todas.size > 1 ? 1 : 0;
            cand.push({ ...e, _grupo: grupo, _varias: varias });
        });
        cand.sort((a, b) => {
            if (a._grupo !== b._grupo) return a._grupo - b._grupo;
            if (a._varias !== b._varias) return a._varias - b._varias;
            // Grupos A y B: del más antiguo al más nuevo; grupos C y D: del más nuevo al más antiguo
            const fa = String(a.fecha || ''), fb = String(b.fecha || '');
            return a._grupo <= 1 ? fa.localeCompare(fb) : fb.localeCompare(fa);
        });
        return cand.slice(0, tope);
    }
    /**
     * Busca el cuadro en tandas paralelas de `tamTanda` (4) correos (Promise.all), máximo `maxTotal` (8).
     * Si la primera tanda encuentra un cuadro que calza con la orden, termina sin lanzar la segunda.
     * Un fallo no marca el correo como consultado para que pueda reintentarse.
     */
    async function buscarCuadroEnTandas({ eventos, numeroOC, ocRef, traerCuadro, consultados, tamTanda = 4, maxTotal = 8, debeDetener } = {}) {
        const Lec = window.SAR_Lector;
        if (!traerCuadro || !Lec || !Lec.filasDesdeTabla || !Lec.extraerDistribucionExcel) {
            return { estado: 'sin_lector', elegido: null, avisoVarias: '', exitos: 0, fallos: 0, antiguo: false };
        }
        const vistos = consultados instanceof Set ? consultados : new Set();
        const restantes = Math.max(0, maxTotal - vistos.size);
        if (!restantes) return { estado: 'no_encontrado', elegido: null, avisoVarias: '', exitos: 0, fallos: 0, antiguo: false };
        const ordenados = elegirCorreosCuadro(eventos, numeroOC, maxTotal + vistos.size);
        const cola = ordenados.filter(e => !vistos.has(e.id)).slice(0, restantes);
        if (!cola.length) return { estado: 'no_encontrado', elegido: null, avisoVarias: '', exitos: 0, fallos: 0, antiguo: false };

        const hallazgos = [];
        let exitos = 0, fallos = 0, antiguo = false;
        for (let off = 0; off < cola.length; off += tamTanda) {
            if (debeDetener && debeDetener()) return { estado: 'detenido', elegido: null, avisoVarias: '', exitos, fallos, antiguo };
            const lote = cola.slice(off, off + tamTanda);
            const resps = await Promise.all(lote.map(async (ev) => {
                try { return { ok: true, ev, r: await traerCuadro(ev.id) }; }
                catch (err) { return { ok: false, ev, err }; }
            }));
            if (debeDetener && debeDetener()) return { estado: 'detenido', elegido: null, avisoVarias: '', exitos, fallos, antiguo };
            resps.forEach(item => {
                if (!item.ok) {
                    if (item.err && item.err.antiguo) { antiguo = true; return; }
                    fallos++;
                    return;   // un fallo NO cuenta como correo ya consultado
                }
                vistos.add(item.ev.id);
                exitos++;
                ((item.r && item.r.tablas) || []).forEach(tbl => {
                    const filas = Lec.filasDesdeTabla(tbl);
                    if (!filas.length) return;
                    const d = Lec.extraerDistribucionExcel(filas);
                    if (d.columnas.length && d.lineas.length) {
                        hallazgos.push({ filas, dist: d, fecha: item.ev.fecha || (item.r && item.r.fecha) || '', gmailUrl: item.ev.gmailUrl || '', asunto: item.ev.asunto || '', id: item.ev.id });
                    }
                });
            });
            if (antiguo) return { estado: 'antiguo', elegido: null, avisoVarias: '', exitos, fallos, antiguo: true };
            if (hallazgos.length) {
                const sel = seleccionarCuadroDeResultados(hallazgos, ocRef);
                if (sel.elegido) {
                    return { estado: 'encontrado', elegido: sel.elegido, distintos: sel.distintos, avisoVarias: sel.avisoVarias, exitos, fallos, antiguo: false };
                }
            }
        }
        return { estado: fallos > 0 ? 'error' : 'no_encontrado', elegido: null, avisoVarias: '', exitos, fallos, antiguo: false };
    }
    /** Puro (4.420): deduplica tablas repetidas conservando el correo ORIGINAL (más antiguo) y elige por CALCE con la orden (productos y cantidades); en empate, el más nuevo. */
    function seleccionarCuadroDeResultados(hallazgos, oc) {
        const Lec = window.SAR_Lector;
        const dedup = (Lec && Lec.deduplicarTablas) ? Lec.deduplicarTablas(hallazgos || []) : (hallazgos || []).slice();
        const lineasOC = (oc && Array.isArray(oc.lineas)) ? oc.lineas.filter(l => String(l.descripcion || '').trim() && num(l.cantidad) > 0) : [];
        let candidatos = dedup;
        if (lineasOC.length && Lec && Lec.unirDistribucion) {
            const evaluados = dedup.map(it => {
                const dist = it.dist || (Lec.extraerDistribucionExcel ? Lec.extraerDistribucionExcel(it.filas || []) : null);
                if (!dist || !(dist.columnas || []).length || !(dist.lineas || []).length) return null;
                const u = Lec.unirDistribucion({ lineas: lineasOC, memos: (oc && oc.memos) || [] }, dist);
                let calzadas = 0, cantExactas = 0;
                lineasOC.forEach((l, i) => {
                    const m = (u.dist && u.dist[i]) || {};
                    const vals = Object.values(m);
                    if (vals.length) {
                        calzadas++;
                        if (vals.reduce((t, x) => t + num(x), 0) === num(l.cantidad)) cantExactas++;
                    }
                });
                if (calzadas === 0) return null;   // ningún producto está en la orden: es de otra orden
                const avProd = (u.avisos || []).filter(a => !/memo .* no figura/i.test(a));
                const calceCompleto = calzadas === lineasOC.length && cantExactas === lineasOC.length && avProd.length === 0 ? 1 : 0;
                const sinErrIva = !(dist.avisos || []).some(a => /19% IVA|indica neto/i.test(a)) ? 1 : 0;
                return { it, calceCompleto, cantExactas, calzadas, sinErrIva };
            }).filter(Boolean);
            evaluados.sort((a, b) =>
                (b.calceCompleto - a.calceCompleto)
                || (b.cantExactas - a.cantExactas)
                || (b.calzadas - a.calzadas)
                || (b.sinErrIva - a.sinErrIva)
                || String(b.it.fecha || '').localeCompare(String(a.it.fecha || ''))
            );
            candidatos = evaluados.map(x => x.it);
        } else {
            candidatos = dedup.slice().sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
        }
        return {
            elegido: candidatos[0] || null,
            distintos: candidatos.length,
            avisoVarias: candidatos.length > 1 ? `Se encontraron ${candidatos.length} cuadros distintos que calzan con la orden: se cargó el mejor calce.` : ''
        };
    }
    /** Puro (4.420): formatea el aviso breve de CDP faltante para los memos marcados. */
    function textoFaltaCDP(memos) {
        const uniq = [...new Set((memos || []).map(x => String(x || '').trim()).filter(Boolean))];
        if (!uniq.length) return '';
        if (uniq.length === 1) return `Falta el CDP del memo ${uniq[0]}.`;
        return `Falta el CDP de los memos ${uniq.slice(0, -1).join(', ')} y ${uniq[uniq.length - 1]}.`;
    }
    /** Puro (4.420): decide si corresponde mostrar el aviso corto cuando falta script v7 y no hay cuadro cargado. */
    function debeAvisarScriptAntiguoCuadro({ cuadroAntiguo, bitacoraRes, tieneDist }) {
        if (tieneDist) return false;
        if (cuadroAntiguo) return true;
        const ver = Number((bitacoraRes && bitacoraRes.datos && bitacoraRes.datos.scriptVersion) || 0);
        if (bitacoraRes && bitacoraRes.ok) return ver > 0 ? ver < 7 : !!bitacoraRes.scriptAntiguo;
        return false;
    }
    /** Arma un .xlsx real en memoria desde las filas convertidas de una tabla de correo. */
    function filasAXlsxFile(filas, numeroOC) {
        const X = window.XLSX;
        if (!X || !X.utils || !X.write) throw new Error('No cargó la librería de Excel.');
        const wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(filas), 'Distribucion');
        const bytes = X.write(wb, { bookType: 'xlsx', type: 'array' });
        const numLim = String(numeroOC || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'SIN-OC';
        return new File([bytes], `DISTRIBUCION OC ${numLim} (leido del correo).xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    function armarOCdesdeRevision(v) {
        const numero = String(v.numeroOC || '').trim().toUpperCase();
        if (!numero) throw new Error('Falta el N° de la orden.');
        if (!v.emitida) throw new Error('Falta la fecha de envío de la orden.');
        const lineas = (v.lineas || []).filter(l => String(l.descripcion || '').trim() && num(l.cantidad) > 0);
        if (!lineas.length) throw new Error('Agrega al menos un producto con cantidad.');
        const horas = num(v.aceptarHoras) || 48, dias = num(v.entregaDias != null && v.entregaDias !== '' ? v.entregaDias : v.plazoDiasHabiles) || 2;
        const aceptada = /^\d{4}-\d{2}-\d{2}$/.test(String(v.aceptada || '').trim()) ? String(v.aceptada).trim() : '';
        const fechaLimite = aceptada ? sumarHabiles(aceptada, dias) : '';
        // cuadro por centro tomado de la compra ágil: solo si calza con las líneas (misma cantidad)
        let cuadro0 = v.cuadro;
        if (v.distrib && window.SAR_Lector) {           // cuadro de distribución en PDF (v20.55): manda sobre la compra ágil
            const u = window.SAR_Lector.unirDistribucion({ lineas, memos: memosDe(v) }, v.distrib);
            cuadro0 = { columnas: u.columnas, dist: u.dist, compra: v.cuadro && v.cuadro.compra, desdePDF: true };
        }
        const cuadro = (cuadro0 && cuadro0.dist && cuadro0.dist.length === lineas.length
            && lineas.every((l, i) => Object.values(cuadro0.dist[i] || {}).reduce((t, x) => t + num(x), 0) === num(l.cantidad))) ? cuadro0 : null;
        if (v.distrib && !cuadro) throw new Error('El cuadro de distribución no calza con los productos de la orden (revisa los avisos). Corrige las cantidades o quita el cuadro.');
        // v21.177: SAR puede tener VARIOS memos/CDP en el mismo cuadro (ej. memos 55, 37, 36 y 9): se conservan todos; solo se omiten los de otros centros.
        const propias = cuadro && cuadro.columnas ? cuadro.columnas.filter(c => Array.isArray(v.memosSel) ? v.memosSel.includes(c.key) : esCentroPropio(c)) : [], propia = propias.find(esCentroPropio) || propias[0] || null;
        if (cuadro && Array.isArray(v.memosSel) && !propias.length) throw new Error('Elige al menos un memo para cargar en la orden.');
        // v20.65: del cuadro solo importa lo que dice SAR; lo de otros centros se omite (queda anotado cuáles).
        let cuadroF = cuadro; const otrosCentros = [];
        if (cuadro && propias.length && cuadro.columnas.length > propias.length) {
            cuadro.columnas.filter(c => !propias.includes(c)).forEach(c => otrosCentros.push({ centro: c.centro, memo: c.memo }));
            const claves = propias.map(c => c.key);
            cuadroF = { ...cuadro, columnas: propias, dist: cuadro.dist.map(d => { const o = {}; claves.forEach(k => { if (k in d) o[k] = d[k]; }); return o; }) };
        }
        const clausulaMultas = String(v.clausulaMultas || '').trim().slice(0, 400);
        return {
            numeroOC: numero, proveedor: String(v.proveedor || '').trim(), rutProveedor: String(v.rutProveedor || '').trim(), descripcion: String(v.descripcion || '').trim(),
            emitida: v.emitida, emitidaHora: v.emitidaHora || '', aceptarHoras: horas, aceptarLimite: sumarDias(v.emitida, Math.ceil(horas / 24)), aceptada,
            plazoDiasHabiles: dias, fechaLimite, origen: v.origen || 'MANUAL',
            columnas: cuadroF ? cuadroF.columnas : [{ memo: String(v.memo || '').trim() || 's/n', centro: CENTRO_PROPIO, cdp: '', key: 'sar' }],
            lineas: lineas.map((l, i) => ({ descripcion: String(l.descripcion).trim(), codigoMP: l.codigoMP || '', licitacion: l.licitacion || '', valorNeto: num(l.valorNeto), dist: cuadroF ? { ...cuadroF.dist[i] } : { sar: num(l.cantidad) }, recibido: {}, entregado: {}, ingresado: {} })),
            ...(cuadroF && cuadroF.compra ? { compraAgil: cuadroF.compra } : {}),
            ...(cuadroF && cuadroF.desdePDF ? { distribucionPDF: true } : {}),
            ...(otrosCentros.length ? { otrosCentros } : {}),
            memos: memosDe(v),
            datos: { direccionDespacho: v.direccionDespacho || (propia && propia.direccion) || '', contraparte: v.contraparte || (propia && propia.contraparte) || '', contacto: v.contacto || (propia && propia.contacto) || '', horario: v.horario || (propia && propia.horario) || '', formaPago: v.formaPago || '', emailFactura: v.emailFactura || '', memo: v.memo || '', ...(clausulaMultas ? { clausulaMultas, ...(v.multaRegla ? { multaRegla: v.multaRegla } : {}) } : {}), ...(String(v.proveedorContacto || '').trim() ? { proveedorContacto: String(v.proveedorContacto).trim().slice(0, 160) } : {}), total: num(v.total), totalNeto: num(v.totalNeto) },
            incidencias: [], multa: { estado: 'por_evaluar' }, cerrada: false
        };
    }
    function formDesdePDF() {
        let rev = { lineas: [], guiasDetalle: [], aceptarHoras: 48, entregaDias: 2, aceptada: '', clausulaMultas: '', tdrFile: null, origen: 'MANUAL' };
        let bitacoraRes = null, bitacoraCargando = false, bitacoraActualizando = false, bitacoraRefrescada = false, bitacoraVerTodos = false, bitacoraTimer = null;
        let propsTDR = [], propsCorreoPegado = [], propsCorreosPrevios = [];
        const propsAplicadas = new Map(); let avisosRev = [];
        const campo = (id, et, v, tipo) => `<label>${et}<input type="${tipo || 'text'}" id="${id}" value="${esc(v == null ? '' : v)}"></label>`;
        const ov = modal('Ingresar orden de compra', `
            <div id="p-adj"></div>
            <label>Orden de compra (Mercado Público) o Factura Electrónica: PDF (digital o escaneado), foto o Excel<input type="file" id="p-file" accept="application/pdf,image/*,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"></label>
            <label>Guías de despacho / Facturas de detalle (opcional, puedes subir varias a la vez): reemplazan una OC genérica por los productos reales<input type="file" id="p-guias" multiple accept="application/pdf,image/*"></label>
            <div id="p-guias-est" class="cierre-hint"></div>
            <label>Cuadro de distribución (PDF o Excel, opcional): lee memos, CDP, cantidades por centro y montos<input type="file" id="p-dist" accept="application/pdf,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"></label>
            <div class="soc-dist-acc"><button type="button" class="btn btn-outline btn-sm" id="p-dist-pegar">Pegar cuadro del correo</button><span id="p-dist-busq" class="cierre-hint" aria-live="polite"></span><span id="p-dist-antiguo" class="cierre-hint" hidden>Si el cuadro viene dentro del correo, usa Pegar cuadro del correo</span></div>
            <div id="p-dist-pegar-box" class="soc-pegar-box" hidden>
                <p class="cierre-hint">Copia la tabla en Gmail y pégala aquí (Ctrl+V).</p>
                <textarea id="p-dist-pegar-in" rows="3" placeholder="Haz clic aquí y pega la tabla con Ctrl+V…"></textarea>
                <div class="soc-dist-acc"><button type="button" class="btn btn-primary btn-sm" id="p-dist-pegar-ok">Leer tabla pegada</button><button type="button" class="btn btn-outline btn-sm" id="p-dist-pegar-cer">Cerrar</button></div>
                <div id="p-dist-pegar-err" class="cierre-hint"></div>
            </div>
            <div id="p-dist-est" class="cierre-hint"></div>
            <label>Términos de referencia (PDF o escaneo, opcional): propone plazos y cláusula de multas con texto de origen<input type="file" id="p-tdr" accept="application/pdf,image/*"></label>
            <div id="p-tdr-est" class="cierre-hint"></div>
            <label class="soc-hist-chk"><input type="checkbox" id="p-hist"> <b>Orden histórica</b>: ya se recibió y procesó antes; se carga solo para trazabilidad (no suma ni descuenta stock)</label>
            <div id="p-hist-box" hidden class="soc-hist">
                <div class="soc-fila"><label>Fecha de recepción<input type="date" id="p-hist-fecha"></label><label>Guía / factura N°<input type="text" id="p-hist-doc"></label></div>
                <label>Recepción conforme (PDF, opcional)<input type="file" id="p-hist-rc" accept="application/pdf,image/*"></label>
                <label>Acta de entrega a centros (PDF, opcional)<input type="file" id="p-hist-acta" accept="application/pdf,image/*"></label>
            </div>
            <label>Correo del despacho (opcional: pega el texto para proponer plazos o aceptación)<textarea id="p-correo" rows="3" placeholder="Pega aquí el correo con el plazo de aceptación, días de entrega o fecha de aceptación"></textarea></label>
            <div id="p-estado" class="cierre-hint">Sube el PDF y revisa lo que se leyó. También puedes completar todo a mano.</div>
            <div id="p-propuestas"></div>
            <div id="p-correos-previos"></div>
            <div id="p-rev"></div>`, async (o) => {
            leerRev(o);
            const conTiempo = (p, ms, msg) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error(msg || 'Tiempo de espera agotado.')), ms))]);
            let prog = progresoRecepcion(o, ['Validando la orden de compra…']);
            let usoCuadro = null, oc = null, id = '';
            try {
            if (window.SAR_ComprasAgiles && String(rev.numeroOC || '').trim() && !rev.distrib) {
                prog.paso('Buscando compra ágil asociada…');
                rev.cuadro = null;
                const r = await conTiempo(window.SAR_ComprasAgiles.cuadroParaOC(String(rev.numeroOC).trim().toUpperCase(), rev.lineas.filter(l => String(l.descripcion || '').trim() && num(l.cantidad) > 0)), 8000).catch(() => ({ error: 'sin compra ágil' }));
                if (r && !r.error) { rev.cuadro = r; usoCuadro = r; } else if (r && r.error && r.error !== 'sin compra ágil') toast('Cuadro por centro', `No se usó el de la compra ágil ${r.compra}: ${r.error} Se ingresó todo al SAR; revisa el cuadro.`, 'warning');
            }
            oc = armarOCdesdeRevision(rev);
            id = slug(oc.numeroOC);
            const ref = fs().doc(fs().collection(db(), 'Seguimiento_OC'), id);
            prog.paso('Verificando si la orden ya existe…');
            let yaExiste = lista.some(x => x.id === id);
            if (!yaExiste) {
                const snEx = await conTiempo(fs().getDoc(ref), 12000).catch(() => null);
                if (snEx && snEx.exists()) yaExiste = true;
            }
            if (yaExiste) { prog.cerrar(); toast('Ya existe', 'Esa orden ya está en seguimiento.', 'warning'); return false; }
            if (window.SAR_CDP) {                       // presupuesto CDP (opcional): avisa si esta orden lo sobregira
                prog.paso('Revisando presupuesto CDP…');
                const al = await conTiempo(window.SAR_CDP.alertaNuevaOC({ ...oc, id }, lista), 8000).catch(() => []);
                if (al.length) {
                    prog.cerrar();
                    if (!(await confirmar('Atención con el presupuesto', al.join('\n') + '\n\n¿Ingresar la orden de todos modos?', 'Ingresar igual'))) return false;
                    prog = progresoRecepcion(o, ['Guardando la orden de compra…']);
                }
            }
            oc.destinatarios = [...(configCorreo.destinatariosBase || [])]; oc.creadoPor = usuario(); oc.creadoEn = fs().serverTimestamp();
            const hist = !!(o.querySelector('#p-hist') || {}).checked, hFecha = hist ? o.querySelector('#p-hist-fecha').value : '';
            if (hist) {
                if (!hFecha) { prog.cerrar(); toast('Falta la fecha', 'Indica cuándo se recibió esta orden histórica.', 'warning'); return false; }
                oc.historica = true; oc.cerrada = true; oc.aceptada = hFecha; oc.fechaLimite = hFecha; oc.recepcionHistorica = { fecha: hFecha, documento: o.querySelector('#p-hist-doc').value.trim() };
                oc.lineas.forEach(l => { (oc.columnas || []).forEach(c => { if (Number(l.dist && l.dist[c.key]) > 0) l.recibido = { ...(l.recibido || {}), [c.key]: Number(l.dist[c.key]) }; }); });
            }
            prog.paso('Guardando la orden de compra…');
            await conTiempo(fs().runTransaction(db(), async (tx) => {
                tx.set(ref, oc);
                if (hist) tx.set(fs().doc(fs().collection(db(), 'Seguimiento_OC', id, 'Eventos')), { tipo: 'ESTADO', texto: `Orden HISTÓRICA cargada para trazabilidad: recibida el ${fmtFecha(hFecha)}${oc.recepcionHistorica.documento ? ' (' + oc.recepcionHistorica.documento + ')' : ''}. No movió stock.`, autor: usuario(), fecha: fs().serverTimestamp() });
                const plazoTxt = oc.aceptada ? `Aceptada el ${fmtFecha(oc.aceptada)}; entrega hasta el ${fmtFecha(oc.fechaLimite)} (${oc.plazoDiasHabiles} días hábiles).` : `El proveedor debe aceptarla hasta el ${fmtFecha(oc.aceptarLimite)}; entrega en ${oc.plazoDiasHabiles} días hábiles desde la aceptación.`;
                tx.set(fs().doc(fs().collection(db(), 'Seguimiento_OC', id, 'Eventos')), { tipo: 'CREACION', texto: `Orden ingresada${oc.origen === 'OC_MP' ? ' desde el PDF' : ''}: ${oc.lineas.length} producto(s). ${plazoTxt}`, autor: usuario(), fecha: fs().serverTimestamp() });
            }), 25000, 'La conexión con la base de datos tardó demasiado. Revisa tu internet o cierra otras pestañas del Visor e intenta de nuevo.');
            if (usoCuadro) window.SAR_ComprasAgiles.vincularOC(usoCuadro.id, oc.numeroOC);
            prog.paso('Buscando fotos y catálogo en segundo plano…');
            catalogoEnSegundoPlano({ ...oc, id });
            prog.paso('Guardando los archivos de la orden…');
            actualizarNombreArchivoCuadro();
            const fOC = (o.querySelector('#p-file') || {}).files, fDist = (o.querySelector('#p-dist') || {}).files;
            const catDocPrincipal = (rev.origenLectura === 'FACTURA_SII' || rev.origenLectura === 'FACTURA_REUTTER') ? 'Factura' : 'Orden de compra';
            await guardarFile(id, fOC && fOC[0], catDocPrincipal); await guardarFile(id, fDist && fDist[0], 'Cuadro de distribución');
            if (rev.tdrFile) await guardarFile(id, rev.tdrFile, 'Términos de referencia');
            for (const g of (rev.guiasDetalle || [])) {
                if (g && g._file) await guardarFile(id, g._file, `Guía de despacho${g.numeroGuia ? ' N° ' + g.numeroGuia : ''}`);
            }
            if (hist) { const fr = o.querySelector('#p-hist-rc').files[0], fa = o.querySelector('#p-hist-acta').files[0]; if (fr) await guardarFile(id, fr, 'Recepción conforme'); if (fa) await guardarFile(id, fa, 'Acta de entrega'); }
            prog.listo(`Orden ${oc.numeroOC} ingresada`, true); await new Promise(r => setTimeout(r, 1300)); prog.error();
            } catch (e) { prog.error(); throw e; }
            abrirCuando(id);
            toast('Orden ingresada', `${oc.aceptada ? 'Vence el ' + fmtFecha(oc.fechaLimite) : 'Acepta hasta el ' + fmtFecha(oc.aceptarLimite)}.${oc.distribucionPDF ? ' Distribución por centro leída del PDF.' : ''}${usoCuadro && !oc.distribucionPDF ? ' Cuadro por centro tomado de la compra ágil ' + usoCuadro.compra + '.' : ''}`, 'success');
        }, { ok: 'Ingresar orden' });
        const q = (s) => ov.querySelector(s);
        const calcLimite = () => {
            const ac = String(rev.aceptada || '').trim();
            const d = num(rev.entregaDias);
            return (/^\d{4}-\d{2}-\d{2}$/.test(ac) && d > 0) ? sumarHabiles(ac, d) : '';
        };
        const actualizarLimiteUI = () => {
            const el = q('#v-fechaLimite-txt'); if (!el) return;
            const lim = calcLimite();
            el.textContent = lim ? fmtFecha(lim) : '— (sin fecha de aceptación)';
        };
        const sdcsEn = (txt) => {
            const out = [], re = /\bsdc\s*(?:n(?:°|º|ro\.?)?\s*)?[:#.\-]?\s*(\d{1,6})/gi; let m;
            while ((m = re.exec(String(txt || ''))) !== null) out.push(m[1]);
            return out;
        };
        const criteriosCorreos = () => {
            const distCols = (rev.distrib && Array.isArray(rev.distrib.columnas)) ? rev.distrib.columnas : [];
            const memos = [...memosDe(rev), ...distCols.map(c => c.memo).filter(Boolean)];
            const cdps = distCols.map(c => c.cdp).filter(Boolean);
            const sdcs = [...sdcsEn(rev.memo), ...sdcsEn(rev.descripcion), ...distCols.flatMap(c => sdcsEn(c.memo))];
            return { numeroOC: rev.numeroOC || '', memos, sdcs, cdps };
        };
        const armarPropuestasDeDatos = (datos, fuente, extra) => {
            if (!datos) return [];
            const org = datos.origenes || {}, list = [], ex = extra || {};
            if (datos.aceptarHoras) list.push({ campo: 'aceptarHoras', valor: datos.aceptarHoras, origen: org.aceptarHoras || '', fuente, ...ex });
            if (datos.entregaDias) list.push({ campo: 'entregaDias', valor: datos.entregaDias, origen: org.entregaDias || '', fuente, ...ex });
            if (datos.entregaDiasCorridos && !datos.entregaDias) list.push({ campo: 'entregaDiasCorridos', valor: datos.entregaDiasCorridos, origen: org.entregaDiasCorridos || '', fuente, soloAviso: true, ...ex });
            if (datos.aceptada) list.push({ campo: 'aceptada', valor: datos.aceptada, origen: org.aceptada || '', fuente, ...ex });
            if (datos.multas) list.push({ campo: 'multas', valor: datos.multas, origen: org.multas || datos.multas, fuente, nota: 'Solo referencia en datos de la orden; el estado de multa sigue en «Por evaluar».', regla: datos.multaRegla || null, ...ex });
            if (datos.proveedorContacto) list.push({ campo: 'proveedorContacto', valor: datos.proveedorContacto, origen: org.proveedorContacto || '', fuente, ...ex });
            if (datos.contraparte) list.push({ campo: 'contraparte', valor: datos.contraparte, origen: org.contraparte || '', fuente, ...ex });
            if (datos.horario) list.push({ campo: 'horario', valor: datos.horario, origen: org.horario || '', fuente, ...ex });
            return list;
        };
        const ETIQ_PROP = {
            aceptarHoras: ['Plazo para aceptar', (v) => `${v} horas`],
            entregaDias: ['Plazo de entrega', (v) => `${v} días hábiles`],
            entregaDiasCorridos: ['Plazo en días corridos (informativo)', (v) => `${v} días corridos`],
            aceptada: ['Fecha de aceptación', (v) => fmtFecha(v)],
            multas: ['Cláusula de multas (referencia)', (v) => String(v).slice(0, 140) + (String(v).length > 140 ? '…' : '')],
            proveedorContacto: ['Contacto del proveedor', (v) => String(v)],
            contraparte: ['Contraparte técnica', (v) => String(v)],
            horario: ['Horario de recepción', (v) => String(v)]
        };
        /* 4.410: lo leído del TDR y de los correos se completa solo en los campos vacíos (o con el valor de fábrica). Nunca pisa lo que trae el PDF ni lo escrito a mano, y nada se guarda hasta «Ingresar orden». */
        const DE_FABRICA = { aceptarHoras: '48', entregaDias: '2' }, delPDF = new Set(), deshechas = new Set(), claveDe = (p) => p.campo === 'multas' ? 'clausulaMultas' : p.campo;
        function completarSolo(unicas) {
            const listas = unicas.filter(p => !p.soloAviso && !deshechas.has(p._id)); if (!listas.length) return false; leerRev(ov); let hubo = false; const tomadas = new Set([...propsAplicadas.values()].map(x => x.claveRev));
            listas.forEach(p => {
                const k = claveDe(p), act = String(rev[k] == null ? '' : rev[k]).trim(); if (tomadas.has(k) || delPDF.has(k) || (act && act !== DE_FABRICA[k])) return;
                propsAplicadas.set(p._id, { claveRev: k, antes: rev[k], valor: p.valor }); rev[k] = p.valor; if (p.campo === 'multas') rev.multaRegla = p.regla || null; tomadas.add(k); hubo = true;
            });
            if (hubo) pintarRev(avisosRev); return hubo;
        }
        function pintarPropuestas() {
            const host = q('#p-propuestas'); if (!host) return;
            const todas = [...propsTDR, ...propsCorreoPegado, ...propsCorreosPrevios];
            const unicas = [], vistas = new Set();
            todas.forEach(p => {
                const k = `${p.campo}|${String(p.valor)}|${p.fuente}`;
                if (vistas.has(k)) return;
                vistas.add(k);
                unicas.push({ ...p, _id: k });
            });
            if (!unicas.length) { host.innerHTML = ''; return; }
            completarSolo(unicas); const nApl = unicas.filter(p => propsAplicadas.has(p._id)).length;
            host.innerHTML = `<section class="soc-prev soc-prop-box" aria-label="Datos leídos">
                <div class="soc-prev__head">
                    <span class="soc-dot soc-dot--info" aria-hidden="true"></span>
                    <i class="ph-bold ph-list-checks" aria-hidden="true"></i>
                    <h4>${nApl ? `${nApl === 1 ? 'Se completó 1 dato' : `Se completaron ${num(nApl)} datos`} con lo leído` : 'Datos leídos'}</h4>
                    <small>Revísalos antes de ingresar la orden y deshaz el que no corresponda. No se cambia lo que trae el PDF ni lo que escribiste.</small>
                </div>
                <ul class="soc-prop-lista">${unicas.map((p, idx) => {
                    const meta = ETIQ_PROP[p.campo] || [p.campo, (v) => String(v)];
                    const apl = propsAplicadas.has(p._id);
                    return `<li class="soc-prop-it${apl ? ' is-applied' : ''}">
                        <div class="soc-prop-it__top">
                            <span class="soc-prop-it__campo">${esc(meta[0])}: <strong>${esc(meta[1](p.valor))}</strong></span>
                            <span class="soc-prev__chip">${esc(p.fuente)}${p.archivo ? ' · ' + esc(p.archivo) : ''}${p.fecha ? ' · ' + esc(fmtFecha(String(p.fecha).slice(0, 10))) : ''}</span>
                        </div>
                        ${p.origen && String(p.origen) !== String(p.valor) ? (apl ? `<details class="soc-prop__ver"><summary>Ver de dónde sale</summary><blockquote class="soc-prop__cita">«${esc(p.origen)}»</blockquote></details>` : `<blockquote class="soc-prop__cita">«${esc(p.origen)}»</blockquote>`) : ''}
                        ${p.nota && !apl ? `<p class="cierre-hint">${esc(p.nota)}</p>` : ''}
                        <div class="soc-prop-it__acc">
                            ${p.soloAviso
                                ? '<span class="cierre-hint">Solo informativo: el plazo de la orden usa días hábiles.</span>'
                                : (apl
                                    ? `<span class="soc-prev__ok"><i class="ph-bold ph-check-circle"></i> Completado</span><button type="button" class="btn btn-outline btn-sm" data-prop-undo="${Number(idx)}">Deshacer</button>`
                                    : `<button type="button" class="btn btn-outline btn-sm" data-prop-ok="${Number(idx)}">Usar este dato</button>`)}
                            ${p.gmailUrl ? `<a class="soc-prev__gm" target="_blank" rel="noopener" href="${esc(p.gmailUrl)}">Abrir en Gmail</a>` : ''}
                        </div>
                    </li>`;
                }).join('')}</ul>
            </section>`;
            host.querySelectorAll('[data-prop-ok]').forEach(btn => btn.addEventListener('click', () => {
                const p = unicas[Number(btn.dataset.propOk)]; if (!p) return;
                leerRev(ov);
                const claveRev = p.campo === 'multas' ? 'clausulaMultas' : p.campo;
                let antes = rev[claveRev];
                propsAplicadas.forEach((x, k) => { if (x.claveRev === claveRev) { antes = x.antes; propsAplicadas.delete(k); } });   // una sola propuesta vigente por campo
                rev[claveRev] = p.valor;
                if (p.campo === 'multas') rev.multaRegla = p.regla || null;
                deshechas.delete(p._id); propsAplicadas.set(p._id, { claveRev, antes, valor: p.valor });
                pintarRev(avisosRev);
                pintarPropuestas();
            }));
            host.querySelectorAll('[data-prop-undo]').forEach(btn => btn.addEventListener('click', () => {
                const p = unicas[Number(btn.dataset.propUndo)]; if (!p) return;
                const prev = propsAplicadas.get(p._id); if (!prev) return;
                leerRev(ov);
                if (String(rev[prev.claveRev]) === String(prev.valor)) rev[prev.claveRev] = prev.antes;   // si se corrigió a mano, se respeta
                if (prev.claveRev === 'clausulaMultas') rev.multaRegla = null;
                propsAplicadas.delete(p._id); unicas.filter(x => claveDe(x) === prev.claveRev).forEach(x => deshechas.add(x._id));   // deshecho: no se vuelve a completar solo
                pintarRev(avisosRev);
                pintarPropuestas();
            }));
        }
        function pintarCorreosPrevios() {
            const host = q('#p-correos-previos'); if (!host) return;
            const crit = criteriosCorreos();
            const tieneCrit = !!(crit.numeroOC.trim() || crit.memos.length || crit.sdcs.length || crit.cdps.length);
            if (!tieneCrit) { propsCorreosPrevios = []; host.innerHTML = ''; pintarPropuestas(); return; }
            if (bitacoraCargando) {
                host.innerHTML = `<section class="soc-prev" aria-live="polite"><div class="soc-prev__head"><span class="soc-dot soc-dot--info" aria-hidden="true"></span><i class="ph-bold ph-envelope-simple" aria-hidden="true"></i><h4>Correos previos</h4></div><div class="soc-prev__skel"><span class="r-prog__spin r-prog__spin--s"></span> Buscando correos previos en la bitácora…</div></section>`;
                return;
            }
            if (!bitacoraRes) return;
            if (bitacoraRes.estado === 'sin_configurar') {
                propsCorreosPrevios = [];
                host.innerHTML = `<section class="soc-prev soc-prev--muted"><div class="soc-prev__head"><span class="soc-dot" aria-hidden="true"></span><i class="ph-bold ph-envelope-simple" aria-hidden="true"></i><h4>Correos previos</h4></div><p class="cierre-hint">Bitácora de correo no configurada; puedes ingresar la orden normalmente.</p></section>`;
                pintarPropuestas();
                return;
            }
            if (!bitacoraRes.ok || !bitacoraRes.datos) {
                propsCorreosPrevios = [];
                host.innerHTML = `<section class="soc-prev soc-prev--warn"><div class="soc-prev__head"><span class="soc-dot soc-dot--warn" aria-hidden="true"></span><i class="ph-bold ph-warning-circle" aria-hidden="true"></i><h4>Correos previos no disponibles</h4><button type="button" class="btn btn-outline btn-sm" id="p-bit-reintentar">Reintentar</button></div><p class="cierre-hint">No se pudo leer la bitácora (${esc(bitacoraRes.error || 'sin conexión')}). Puedes ingresar la orden igual.</p></section>`;
                const br = host.querySelector('#p-bit-reintentar');
                if (br) br.addEventListener('click', () => consultarCorreosPrevios(true));
                pintarPropuestas();
                return;
            }
            const B = window.SAR_Bitacora;
            const res = B && B.buscarCorreosPrevios ? B.buscarCorreosPrevios(bitacoraRes.datos, crit) : { total: 0, eventos: [], ultima: '' };
            propsCorreosPrevios = B && B.extraerPropuestasDeCorreos && window.SAR_Lector
                ? B.extraerPropuestasDeCorreos(res.eventos, window.SAR_Lector.extraerCorreo)
                : [];
            pintarPropuestas(); buscarAdjuntos(res.eventos);
            const fHora = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
            if (!res.total) {
                host.innerHTML = `<section class="soc-prev"><div class="soc-prev__head"><span class="soc-dot" aria-hidden="true"></span><i class="ph-bold ph-envelope-simple" aria-hidden="true"></i><h4>Correos previos encontrados (0)</h4></div><p class="cierre-hint">No hay coincidencias exactas por OC, memo, SDC o CDP en la última revisión${res.ultima ? ' (' + esc(fHora(res.ultima)) + ')' : ''}.</p></section>`;
                return;
            }
            const visibles = bitacoraVerTodos ? res.eventos : res.eventos.slice(0, 4);
            const rest = res.eventos.length - visibles.length;
            host.innerHTML = `<section class="soc-prev" aria-label="Correos previos encontrados">
                <div class="soc-prev__head">
                    <span class="soc-dot soc-dot--ok" aria-hidden="true"></span>
                    <i class="ph-bold ph-envelope-simple" aria-hidden="true"></i>
                    <h4>Correos previos encontrados (${num(res.total)})</h4>
                    ${bitacoraActualizando ? '<small><span class="r-prog__spin r-prog__spin--s"></span> Buscando correos nuevos…</small>' : (res.ultima ? `<small>Revisión del correo: ${esc(fHora(res.ultima))}</small>` : '')}
                </div>
                <ul class="soc-prev__lista">${visibles.map(ev => `<li class="soc-prev__item">
                    <div class="soc-prev__meta">
                        <span class="soc-prev__dir ${ev.dir === 'ENVIADO' ? 'is-env' : 'is-rec'}">${esc(ev.dir === 'ENVIADO' ? (ev.reenviado ? 'Reenviado' : 'Enviado') : 'Recibido')}</span>
                        <b>${esc(ev.claseTxt || 'Correo')}</b>
                        <span class="soc-prev__chip">${esc(ev.motivo || '')}</span>
                        <small>${esc(fHora(ev.fecha))}</small>
                    </div>
                    <div class="soc-prev__asunto">${esc(ev.asunto || '(Sin asunto)')}</div>
                    <small class="soc-prev__quien">${ev.dir === 'ENVIADO' ? 'Para: ' + esc(ev.para || '—') : 'De: ' + esc(ev.de || '—')}</small>
                    ${ev.resumen ? `<p class="soc-prev__ext">${esc(String(ev.resumen).replace(/\s*\[\[REENVIADO\]\]\s*/g, ' '))}</p>` : ''}
                    <div class="soc-prev__pie">
                        ${(ev.adjuntos || []).length ? `<span class="soc-prev__adjs">${ev.adjuntos.map(a => `<span class="soc-prev__adj"><i class="ph-bold ph-paperclip" aria-hidden="true"></i> ${esc(a)}</span>`).join('')}</span>` : ''}
                        ${ev.gmailUrl ? `<a class="soc-prev__gm" target="_blank" rel="noopener" href="${esc(ev.gmailUrl)}">Abrir en Gmail</a>` : ''}
                    </div>
                </li>`).join('')}</ul>
                ${rest > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="p-bit-mas">Ver los ${num(rest)} correos restantes</button>` : ''}
            </section>`;
            const bm = host.querySelector('#p-bit-mas');
            if (bm) bm.addEventListener('click', () => { bitacoraVerTodos = true; pintarCorreosPrevios(); });
        }
        /* 4.411: con un archivo o el N° de orden, busca los demás en los correos y los pone en su recuadro. Solo en recuadros vacíos; siempre se puede quitar, cambiar o cargar a mano. */
        const RECUADRO = { OC: ['#p-file', 'Orden de compra', '#p-estado'], DIST: ['#p-dist', 'Cuadro de distribución', '#p-dist-est'], TDR: ['#p-tdr', 'Términos de referencia', '#p-tdr-est'], GUIA: ['#p-guias', 'Guía', '#p-guias-est'], FACTURA: ['#p-guias', 'Factura', '#p-guias-est'] };
        const adj = new Map(); let adjOcupado = false, adjAntiguo = false;
        let cuadroBuscado = false, cuadroBuscando = false, cuadroAntiguo = false, cargaProgramaticaDist = false;
        let cuadroEstado = '', ultimosEvsCuadro = [];
        const cuadroIdsConsultados = new Set(), cdpEditables = new Set();
        const ocupado = (t) => t === 'OC' ? !!(q('#p-file').files.length || rev.origen === 'OC_MP' || rev.lineas.some(l => String(l.descripcion || '').trim())) : t === 'DIST' ? !!(q('#p-dist').files.length || rev.distrib) : t === 'TDR' ? !!q('#p-tdr').files.length : true;
        function pintarEstadoCuadro() {
            const el = q('#p-dist-busq');
            if (!el) return;
            if (ocupado('DIST') || adj.has('DIST') || cuadroAntiguo) { el.innerHTML = ''; return; }
            if (cuadroEstado === 'buscando') {
                el.innerHTML = '<span class="r-prog__spin r-prog__spin--s"></span> Buscando el cuadro en el correo…';
            } else if (cuadroEstado === 'no_encontrado') {
                el.textContent = 'No encontré el cuadro en los correos. Puedes usar Pegar cuadro del correo';
            } else if (cuadroEstado === 'error') {
                el.innerHTML = 'El correo no respondió <button type="button" class="btn btn-outline btn-sm" id="p-dist-reintentar">Buscar de nuevo</button>';
                const btn = el.querySelector('#p-dist-reintentar');
                if (btn) btn.addEventListener('click', () => buscarCuadroEnCorreos(ultimosEvsCuadro));
            } else {
                el.innerHTML = '';
            }
        }
        function actualizarAvisoScriptAntiguo() {
            const el = q('#p-dist-antiguo');
            if (el) el.hidden = !debeAvisarScriptAntiguoCuadro({ cuadroAntiguo, bitacoraRes, tieneDist: ocupado('DIST') || adj.has('DIST') });
            pintarEstadoCuadro();
        }
        function actualizarNombreArchivoCuadro() {
            const numOC = String(rev.numeroOC || '').trim();
            const inp = q('#p-dist');
            if (!numOC || !rev.distribFilas || !inp || !inp.files || !inp.files[0]) return;
            if (!/\bSIN-OC\b/i.test(inp.files[0].name || '')) return;
            try {
                const fNuevo = filasAXlsxFile(rev.distribFilas, numOC);
                const dt = new DataTransfer();
                dt.items.add(fNuevo);
                inp.files = dt.files;
            } catch (e) { /* mantiene archivo actual si falla SheetJS */ }
        }
        function ponerCuadroComoArchivo(filas, numeroOC, origen) {
            const f = filasAXlsxFile(filas, numeroOC || rev.numeroOC);
            rev.distribOrigen = origen || null;
            rev.distribFilas = filas;
            cargaProgramaticaDist = true;
            try {
                const dt = new DataTransfer(), i = q('#p-dist');
                dt.items.add(f); i.files = dt.files;
                i.dispatchEvent(new Event('change', { bubbles: true }));
            } finally { cargaProgramaticaDist = false; }
        }
        async function buscarCuadroEnCorreos(evs) {
            const B = window.SAR_Bitacora, Lec = window.SAR_Lector;
            if (Array.isArray(evs) && evs.length) ultimosEvsCuadro = evs;
            if (!B || !B.traerCuadro || !Lec || !Lec.filasDesdeTabla || !Lec.extraerDistribucionExcel) return;
            if (cuadroBuscado || cuadroBuscando || cuadroAntiguo || ocupado('DIST') || adj.has('DIST') || q('#p-hist').checked) return;
            // Espera a que la orden tenga productos leídos antes de buscar (no gastar los intentos sin poder validar calce)
            const lineasOC = rev.lineas.filter(l => String(l.descripcion || '').trim() && num(l.cantidad) > 0);
            if (!lineasOC.length) return;
            const restantes = Math.max(0, 8 - cuadroIdsConsultados.size);
            if (!restantes) return;
            const hayNuevos = elegirCorreosCuadro(ultimosEvsCuadro, rev.numeroOC, 8 + cuadroIdsConsultados.size).some(e => !cuadroIdsConsultados.has(e.id));
            if (!hayNuevos) return;
            cuadroBuscando = true;
            cuadroEstado = 'buscando';
            pintarEstadoCuadro();
            try {
                const ocRef = { lineas: lineasOC, memos: memosDe(rev) };
                const res = await buscarCuadroEnTandas({
                    eventos: ultimosEvsCuadro,
                    numeroOC: rev.numeroOC,
                    ocRef,
                    traerCuadro: B.traerCuadro,
                    consultados: cuadroIdsConsultados,
                    tamTanda: 4,
                    maxTotal: 8,
                    debeDetener: () => !ov.isConnected || ocupado('DIST') || adj.has('DIST')
                });
                if (!ov.isConnected || ocupado('DIST') || adj.has('DIST')) return;
                if (res.antiguo) { cuadroAntiguo = true; cuadroEstado = ''; return; }
                if (res.estado === 'encontrado' && res.elegido) {
                    cuadroBuscado = true;
                    cuadroEstado = '';
                    ponerCuadroComoArchivo(res.elegido.filas, rev.numeroOC || res.elegido.dist.numeroOC, {
                        tipo: 'correo', fecha: res.elegido.fecha, gmailUrl: res.elegido.gmailUrl, avisoVarias: res.avisoVarias
                    });
                } else if (res.estado === 'error') {
                    cuadroEstado = 'error';
                } else if (res.estado === 'no_encontrado') {
                    cuadroEstado = 'no_encontrado';
                }
            } finally { cuadroBuscando = false; actualizarAvisoScriptAntiguo(); }
        }
        function pintarAdj() {
            const h = q('#p-adj'), l = [...adj.values()]; if (!h) return; if (!l.length) { h.innerHTML = ''; return; } const n = l.filter(x => x.est === 'listo').length;
            h.innerHTML = `<section class="soc-adjs" aria-live="polite"><h4><i class="ph-bold ph-envelope-simple" aria-hidden="true"></i> ${adjAntiguo ? 'Hay archivos en el correo' : n ? `${n === 1 ? 'Se cargó 1 archivo' : `Se cargaron ${num(n)} archivos`} desde el correo` : 'Archivos encontrados en el correo'}</h4>
                ${adjAntiguo ? '<p>Para traerlos solos falta pegar en Google el código nuevo del script (Bitácora, «Configurar»). Mientras tanto, súbelos a mano.</p>' : ''}
                <ul>${l.map((x, i) => `<li><div><b>${esc(RECUADRO[x.tipo][1])}</b> <span>${esc(x.nombre)}</span><small>${esc({ espera: 'Por cargar', trae: 'Trayendo…', listo: 'Cargado', quitado: 'Quitado', hay: 'Ya hay un archivo en ese recuadro', mano: 'Disponible', error: x.error || 'No se pudo cargar' }[x.est])}${x.fecha ? `, correo del ${esc(fmtFecha(String(x.fecha).slice(0, 10)))}` : ''}</small></div>
                    ${x.est === 'listo' && x.tipo !== 'GUIA' && x.tipo !== 'FACTURA' ? `<button type="button" class="btn btn-outline btn-sm" data-adj-q="${num(i)}">Quitar</button>` : ['quitado', 'hay', 'mano', 'error'].includes(x.est) && !adjAntiguo ? `<button type="button" class="btn btn-outline btn-sm" data-adj-c="${num(i)}">${x.est === 'hay' ? 'Usar este' : 'Cargar'}</button>` : ''}</li>`).join('')}</ul></section>`;
            h.querySelectorAll('[data-adj-c]').forEach(b => b.addEventListener('click', () => { const x = l[Number(b.dataset.adjC)]; x.est = 'espera'; x.fuerza = true; procesarAdj(); }));
            h.querySelectorAll('[data-adj-q]').forEach(b => b.addEventListener('click', () => { const x = l[Number(b.dataset.adjQ)], i = q(RECUADRO[x.tipo][0]); x.est = 'quitado'; i.value = ''; if (x.tipo === 'OC') { rev.origen = 'MANUAL'; q('#p-estado').textContent = 'Archivo quitado. Los datos leídos quedan abajo: corrígelos o borra lo que no corresponda.'; } else i.dispatchEvent(new Event('change', { bubbles: true })); pintarAdj(); }));
        }
        async function procesarAdj() {
            if (adjOcupado || adjAntiguo) return; adjOcupado = true; const hechos = [];
            try {
                for (;;) {
                    const x = [...adj.values()].find(y => y.est === 'espera'); if (!x || !ov.isConnected) break; const [sel, nom, est] = RECUADRO[x.tipo];
                    if (!x.fuerza && ocupado(x.tipo)) { x.est = 'hay'; pintarAdj(); continue; } x.est = 'trae'; pintarAdj();
                    try {
                        const f = await window.SAR_Bitacora.traerAdjunto(x.id, x.nombre); if (!ov.isConnected) return; if (!x.fuerza && ocupado(x.tipo)) { x.est = 'hay'; continue; }
                        const dt = new DataTransfer(), i = q(sel); dt.items.add(f); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true }));
                        for (let k = 0; k < 240 && ov.isConnected; k++) { await new Promise(r => setTimeout(r, 250)); if (!q(est).querySelector('.r-prog__spin')) break; }   // un archivo a la vez: cada lectura cambia la revisión
                        const er = q(est) && q(est).querySelector(':scope > .cierre-error:not(ul)'); x.est = er ? 'error' : 'listo'; x.error = er ? er.textContent : ''; if (!er) hechos.push(nom.toLowerCase());
                    } catch (e) { if (e.antiguo) { adjAntiguo = true; adj.forEach(y => { if (['espera', 'trae'].includes(y.est)) y.est = 'mano'; }); break; } x.est = 'error'; x.error = e.message || 'No se pudo cargar'; }
                    pintarAdj();
                }
            } finally { adjOcupado = false; if (ov.isConnected) pintarAdj(); }
            if (hechos.length) toast('Archivos cargados desde el correo', `${hechos.join(', ')}. Revísalos antes de ingresar la orden.`, 'success');
        }
        function buscarAdjuntos(eventos) {
            const B = window.SAR_Bitacora, L = window.SAR_CorreoLectura; if (!B || !B.elegirAdjuntos || q('#p-hist').checked) return;
            const evs = (eventos || []).filter(e => !/^(memo|SDC|CDP)/.test(e.motivo || '') || !rev.numeroOC || !L || !L.claves(`${e.asunto} ${e.resumen}`).length), r = B.elegirAdjuntos(evs, rev.numeroOC); let nuevos = false;
            ['OC', 'DIST', 'TDR'].forEach(t => {
                const x = r[t]; if (!x || [...adj.values()].some(y => y.tipo === t)) return;
                const vieneDeTabla = t === 'DIST' && rev.distribOrigen && rev.distribOrigen.tipo === 'correo';
                adj.set(t, { ...x, est: (ocupado(t) && !vieneDeTabla) ? 'hay' : 'espera', ...(vieneDeTabla ? { fuerza: true } : {}) }); nuevos = true;
            });
            r.detalle.forEach(x => { const k = x.id + x.nombre; if (!adj.has(k)) { adj.set(k, { ...x, est: 'mano' }); nuevos = true; } });
            if (nuevos) { pintarAdj(); procesarAdj(); }
            actualizarAvisoScriptAntiguo();
            if (!r.DIST && !adj.has('DIST') && !ocupado('DIST')) buscarCuadroEnCorreos(evs);
        }
        async function consultarCorreosPrevios(forzar) {
            const crit = criteriosCorreos();
            if (!(crit.numeroOC.trim() || crit.memos.length || crit.sdcs.length || crit.cdps.length)) { pintarCorreosPrevios(); return; }
            if (!forzar && bitacoraRes) { pintarCorreosPrevios(); return; }
            const B = window.SAR_Bitacora;
            if (!B || !B.leerDatosCache) { bitacoraRes = { ok: false, estado: 'sin_configurar', datos: null }; pintarCorreosPrevios(); return; }
            bitacoraCargando = true;
            pintarCorreosPrevios();
            try { bitacoraRes = await B.leerDatosCache({ forzar: !!forzar }); }
            catch (e) { bitacoraRes = { ok: false, estado: 'error', error: String((e && e.message) || e), datos: null }; }
            bitacoraCargando = false;
            pintarCorreosPrevios();
            actualizarAvisoScriptAntiguo();
            // Muestra al tiro lo guardado y refresca en segundo plano con la acción incremental "actualizar" (compatible con script v3..v6+)
            const verBit = Number((bitacoraRes && bitacoraRes.datos && bitacoraRes.datos.scriptVersion) || 0);
            if (bitacoraRes && bitacoraRes.ok && (verBit >= 3 || !bitacoraRes.scriptAntiguo) && (!bitacoraRefrescada || forzar) && B.actualizarDatosCache) {
                bitacoraRefrescada = true;
                bitacoraActualizando = true;
                pintarCorreosPrevios();
                try {
                    const rAct = await B.actualizarDatosCache();
                    if (rAct && rAct.ok && rAct.datos) bitacoraRes = rAct;
                } catch (e) { /* mantiene lo guardado */ }
                bitacoraActualizando = false;
                if (ov.isConnected) pintarCorreosPrevios();
            }
        }
        const programarCorreosPrevios = () => { clearTimeout(bitacoraTimer); bitacoraTimer = setTimeout(() => { leerRev(ov); consultarCorreosPrevios(false); }, 300); };

        function leerRev(o) {
            const g = (id) => { const e = o.querySelector('#' + id); return e ? e.value : ''; };
            ['numeroOC', 'proveedor', 'rutProveedor', 'emitida', 'emitidaHora', 'aceptarHoras', 'entregaDias', 'aceptada', 'memo', 'descripcion', 'direccionDespacho', 'contraparte', 'contacto', 'horario', 'formaPago', 'emailFactura', 'clausulaMultas', 'proveedorContacto'].forEach(k => { if (o.querySelector('#v-' + k)) rev[k] = g('v-' + k); });
            rev.lineas = [...o.querySelectorAll('[data-fila]')].map(tr => ({ ...(rev.lineas[Number(tr.dataset.fila)] || {}), descripcion: tr.querySelector('.v-d').value, cantidad: num(tr.querySelector('.v-c').value), valorNeto: num(tr.querySelector('.v-v').value) }));
        }
        function pintarRev(avisos) {
            avisosRev = avisos || [];
            const lim = calcLimite();
            q('#p-rev').innerHTML = `${(avisos || []).length ? '<ul class="cierre-error">' + avisos.map(a => `<li>${esc(a)}</li>`).join('') + '</ul>' : ''}
                <div class="soc-fila">${campo('v-numeroOC', 'N° de orden', rev.numeroOC)}${campo('v-proveedor', 'Proveedor', rev.proveedor)}${campo('v-rutProveedor', 'RUT proveedor', rev.rutProveedor)}</div>
                <div class="soc-fila">${campo('v-emitida', 'Orden enviada el', rev.emitida, 'date')}${campo('v-emitidaHora', 'Hora', rev.emitidaHora, 'time')}${campo('v-aceptarHoras', 'Plazo para aceptar (horas)', rev.aceptarHoras, 'number')}${campo('v-entregaDias', 'Entrega (días hábiles desde aceptación)', rev.entregaDias, 'number')}</div>
                <div class="soc-fila">${campo('v-aceptada', 'Fecha de aceptación (opcional)', rev.aceptada, 'date') /* guardian-ok: campo() escapa el valor con esc() */}<label>Fecha límite de entrega (calculada)<span id="v-fechaLimite-txt" class="soc-calc-val">${esc(lim ? fmtFecha(lim) : '— (sin fecha de aceptación)')}</span></label></div>
                <div class="soc-fila">${campo('v-memo', 'Memo N°', rev.memo)}${campo('v-descripcion', 'Descripción', rev.descripcion)}</div>
                ${rev.clausulaMultas ? `<div class="soc-fila">${campo('v-clausulaMultas', 'Cláusula de multas (referencia TDR · estado sigue en «Por evaluar»)', rev.clausulaMultas) /* guardian-ok: campo() escapa el valor con esc() */}</div>` : ''}
                ${rev.proveedorContacto ? `<div class="soc-fila">${campo('v-proveedorContacto', 'Contacto del proveedor', rev.proveedorContacto) /* guardian-ok: campo() escapa el valor con esc() */}</div>` : ''}
                <div class="soc-fila">${campo('v-direccionDespacho', 'Dirección de despacho', rev.direccionDespacho)}${campo('v-contraparte', 'Contraparte técnica', rev.contraparte)}</div>
                <div class="soc-fila">${campo('v-contacto', 'Contacto', rev.contacto)}${campo('v-horario', 'Horario de recepción', rev.horario)}</div>
                <div class="soc-fila">${campo('v-formaPago', 'Forma de pago', rev.formaPago)}${campo('v-emailFactura', 'Email envío factura', rev.emailFactura)}</div>
                <div class="soc-tabla soc-apilar"><table><thead><tr><th>Producto</th><th>Cant.</th><th>Neto unit.</th><th></th></tr></thead><tbody>${rev.lineas.map((l, i) => `<tr data-fila="${i}"><td data-l="Producto"><input class="v-d" value="${esc(l.descripcion || '')}"></td><td data-l="Cantidad"><input class="v-c" type="number" min="0" value="${esc(l.cantidad || '')}"></td><td data-l="Neto unitario"><input class="v-v" type="number" min="0" value="${esc(l.valorNeto || '')}"></td><td><button type="button" class="btn btn-outline btn-sm" data-del="${i}">✕</button></td></tr>`).join('')}</tbody></table></div>
                <button type="button" class="btn btn-outline btn-sm" id="v-add">+ Producto</button>${rev.totalNeto ? ` <small>Neto de la orden: ${peso(rev.totalNeto)} · Total con IVA: ${peso(rev.total)}</small>` : ''}`;
            q('#v-add').addEventListener('click', () => { leerRev(ov); rev.lineas.push({ descripcion: '', cantidad: 0, valorNeto: 0 }); pintarRev(avisos); });
            ov.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { leerRev(ov); rev.lineas.splice(Number(b.dataset.del), 1); pintarRev(avisos); }));
            ['#v-aceptada', '#v-entregaDias'].forEach(sel => { const el = q(sel); if (el) el.addEventListener('input', () => { leerRev(ov); actualizarLimiteUI(); }); });
            ['#v-numeroOC', '#v-memo'].forEach(sel => { const el = q(sel); if (el) el.addEventListener('input', programarCorreosPrevios); });
        }
        pintarRev([]);
        q('#p-hist').addEventListener('change', (e) => { q('#p-hist-box').hidden = !e.target.checked; });
        q('#p-tdr').addEventListener('change', async (e) => {
            const f = e.target.files && e.target.files[0], est = q('#p-tdr-est');
            rev.tdrFile = f || null;
            propsTDR = [];
            if (!f) { est.textContent = ''; pintarPropuestas(); return; }
            est.innerHTML = '<span class="r-prog__spin r-prog__spin--s"></span> Leyendo Términos de referencia…';
            try {
                if (!window.SAR_Lector || !window.SAR_Lector.leerTDR) throw new Error('El lector de TDR no está cargado.');
                const res = await window.SAR_Lector.leerTDR(f, {
                    onProgreso: (msg) => { est.innerHTML = `<span class="r-prog__spin r-prog__spin--s"></span> ${esc(msg)}`; }
                });
                propsTDR = armarPropuestasDeDatos(res.datos, 'TDR', { archivo: f.name });
                est.innerHTML = `<strong>TDR leído${res.modo === 'OCR' ? ' (OCR local)' : ''}:</strong> ${esc(f.name)} · ${num(propsTDR.length)} propuesta${propsTDR.length === 1 ? '' : 's'} para confirmar.${res.avisos && res.avisos.length ? ' <span class="cierre-hint">' + esc(res.avisos.join(' ')) + '</span>' : ''}`;
                pintarPropuestas();
            } catch (err) {
                est.innerHTML = `<span class="cierre-error">${esc(err.message || err)}</span>`;
                pintarPropuestas();
            }
        });
        q('#p-file').addEventListener('change', async (e) => {
            const f = e.target.files[0]; if (!f) return;
            const est = q('#p-estado'); est.innerHTML = '<span class="r-prog__spin r-prog__spin--s"></span> Leyendo el archivo…';
            try {
                if (!window.SAR_Lector) throw new Error('El lector de documentos no está cargado.');
                if (!configCorreo.webhookUrl) await cargarConfig().catch(() => {});
                const r = await window.SAR_Lector.leerArchivo(f, {
                    configCorreo,
                    onProgreso: (msg) => { est.innerHTML = `<span class="r-prog__spin r-prog__spin--s"></span> ${esc(msg)}`; }
                });
                if (r.tipo === 'DIST_OC') {             // pusieron el cuadro en el recuadro de la orden: se acomoda solo
                    leerRev(ov); rev.distrib = r; mostrarDist(r); q('#p-file').value = '';
                    est.innerHTML = '<strong>Ese archivo es el cuadro de distribución</strong>: lo puse en el recuadro del cuadro. Falta subir la orden de compra.';
                    consultarCorreosPrevios(false);
                    return;
                }
                if (r.tipo === 'GUIA_OC') {             // subieron una guía en el primer recuadro: la suma a las guías de detalle
                    leerRev(ov);
                    agregarGuiaDetalle(r, f);
                    q('#p-file').value = '';
                    est.innerHTML = `<strong>Guía${r.numeroGuia ? ' N° ' + esc(r.numeroGuia) : ''} agregada al detalle</strong> (${r.lineas.length} producto(s)). Puedes subir más guías arriba o cargar el PDF de la orden de compra.`;
                    consultarCorreosPrevios(false);
                    return;
                }
                const c = window.SAR_Lector.extraerCorreo(q('#p-correo').value);
                propsCorreoPegado = armarPropuestasDeDatos(c, 'Correo pegado');
                const guiasPrev = Array.isArray(rev.guiasDetalle) ? rev.guiasDetalle : [];
                const tdrPrev = rev.tdrFile || null;
                rev = { ...rev, ...r, guiasDetalle: guiasPrev, tdrFile: tdrPrev, origen: 'OC_MP' }; ['aceptarHoras', 'entregaDias'].forEach(k => { if (r[k]) delPDF.add(k); });
                const esGen = !!(window.SAR_Lector.esOCGenerica && window.SAR_Lector.esOCGenerica(r));
                const modo = r.origenLectura === 'ESCANEADA_IA' ? ' (escaneada · IA)' : (r.origenLectura === 'ESCANEADA_OCR_NAV' ? ' (escaneada · OCR local)' : (r.origenLectura === 'ESCANEADA_OCR' ? ' (escaneada · OCR)' : (r.origenLectura === 'FACTURA_REUTTER' ? ' (Factura REUTTER)' : (r.origenLectura === 'FACTURA_SII' ? ` (Factura Electrónica${r.numeroFactura ? ' N° ' + r.numeroFactura : ''})` : ''))));
                if (guiasPrev.length && esGen) {
                    aplicarGuiasDetalle();
                    est.innerHTML = `<strong>Leído${modo}:</strong> ${esc(r.numeroOC || '—')} (línea genérica reemplazada por ${rev.lineas.length} producto(s) de ${guiasPrev.length} guía(s)).`;
                } else {
                    est.innerHTML = `<strong>Leído${modo}:</strong> ${esc(r.numeroOC || '—')} · ${r.lineas.length} producto(s).${esGen ? ' <b>Esta OC tiene descripción genérica:</b> sube las guías de despacho arriba para cargar el detalle real de productos.' : ' Revisa cada dato antes de guardar.'}`;
                    pintarRev(r.avisos);
                }
                actualizarNombreArchivoCuadro();
                if (rev.distrib) mostrarDist(rev.distrib);
                pintarPropuestas();
                consultarCorreosPrevios(false);
            } catch (err) { est.innerHTML = `<span class="cierre-error">${esc(err.message)}</span>`; }
        });
        function agregarGuiaDetalle(g, file) {
            if (!Array.isArray(rev.guiasDetalle)) rev.guiasDetalle = [];
            const folio = String(g.numeroGuia || g.numeroFactura || '').trim();
            if (folio && rev.guiasDetalle.some(x => String(x.numeroGuia || x.numeroFactura || '').trim() === folio)) {
                rev.guiasDetalle = rev.guiasDetalle.map(x => String(x.numeroGuia || x.numeroFactura || '').trim() === folio ? { ...g, _file: file } : x);
            } else {
                rev.guiasDetalle.push({ ...g, _file: file });
            }
            if (!rev.numeroOC && g.numeroOC) rev.numeroOC = g.numeroOC;
            if ((!rev.proveedor || /CORP\.?\s*(?:MUNICIPAL|ÑIUN|MUN\s*C)|MELIPILLA/i.test(rev.proveedor)) && g.proveedor) rev.proveedor = g.proveedor;
            if (!rev.rutProveedor && g.rutProveedor) rev.rutProveedor = g.rutProveedor;
            if (!rev.emitida && g.emitida) rev.emitida = g.emitida;
            if (!rev.direccionDespacho && g.direccionDespacho) rev.direccionDespacho = g.direccionDespacho;
            if (!rev.formaPago && g.formaPago) rev.formaPago = g.formaPago;
            if (!rev.contacto && g.contacto) rev.contacto = g.contacto;
            if (rev.origen === 'MANUAL') rev.origen = 'OC_MP';
            aplicarGuiasDetalle();
        }
        function aplicarGuiasDetalle() {
            const box = q('#p-guias-est');
            const gs = Array.isArray(rev.guiasDetalle) ? rev.guiasDetalle : [];
            if (!gs.length) { if (box) box.innerHTML = ''; return; }
            const cons = window.SAR_Lector.consolidarGuiasEnOC(rev, gs);
            if (cons.lineas.length) rev.lineas = cons.lineas;
            if (!rev.totalNeto && cons.sumaNetoGuias) {
                rev.totalNeto = cons.sumaNetoGuias;
                rev.total = Math.round(cons.sumaNetoGuias * 1.19);
            }
            const difTxt = cons.netoOC > 0
                ? (Math.abs(cons.diferenciaNeto) <= 10
                    ? ` · <b style="color:#15803d;">Cuadra 100% con el neto de la OC (${peso(cons.netoOC)})</b>`
                    : (cons.diferenciaNeto > 0
                        ? ` · <b style="color:#b45309;">Falta ${peso(cons.diferenciaNeto)} neto respecto de la OC (${peso(cons.netoOC)})</b>`
                        : ` · <b style="color:#dc2626;">Supera el neto de la OC por ${peso(Math.abs(cons.diferenciaNeto))}</b>`))
                : '';
            if (box) {
                box.innerHTML = `<strong>Guías de detalle (${gs.length}):</strong> ${cons.lineas.length} producto(s) · Suma neta ${peso(cons.sumaNetoGuias)}${difTxt}
                    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${gs.map((g, i) => { const etq = g.numeroGuia || g.numeroFactura || (g._file && g._file.name ? g._file.name.replace(/\.[^.]+$/, '') : '#' + (i + 1)); return `<span style="display:inline-flex;align-items:center;gap:6px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:3px 8px;font-size:.82rem;"><b>Guía ${esc(etq)}</b> · ${(g.lineas || []).length} prod. · ${peso(g.totalNeto)} <button type="button" class="p-guia-del" data-gi="${i}" style="border:0;background:none;cursor:pointer;color:#64748b;font-weight:700;" title="Quitar guía">✕</button></span>`; }).join('')}</div>
                    ${cons.avisos.length ? '<ul class="cierre-error" style="margin-top:6px;">' + cons.avisos.map(a => `<li>${esc(a)}</li>`).join('') + '</ul>' : ''}`;
                box.querySelectorAll('.p-guia-del').forEach(b => b.addEventListener('click', () => {
                    leerRev(ov);
                    rev.guiasDetalle.splice(Number(b.dataset.gi), 1);
                    aplicarGuiasDetalle();
                    if (!rev.guiasDetalle.length) pintarRev([]);
                }));
            }
            pintarRev([]);
            if (rev.distrib) mostrarDist(rev.distrib);
        }
        q('#p-guias').addEventListener('change', async (e) => {
            const files = [...(e.target.files || [])]; if (!files.length) return;
            const box = q('#p-guias-est');
            leerRev(ov);
            try {
                if (!window.SAR_Lector) throw new Error('El lector de documentos no está cargado.');
                if (!configCorreo.webhookUrl) await cargarConfig().catch(() => {});
                for (let i = 0; i < files.length; i++) {
                    const f = files[i];
                    box.innerHTML = `<span class="r-prog__spin r-prog__spin--s"></span> Leyendo guía ${i + 1} de ${files.length} (${esc(f.name)})…`;
                    const g = await window.SAR_Lector.leerArchivo(f, {
                        configCorreo,
                        comoGuia: true,
                        onProgreso: (msg) => { box.innerHTML = `<span class="r-prog__spin r-prog__spin--s"></span> Guía ${i + 1}/${files.length}: ${esc(msg)}`; }
                    });
                    if (g && (g.lineas || []).length) agregarGuiaDetalle(g, f);
                    else toast('Sin productos', `No se pudieron leer líneas de ${f.name}.`, 'warning');
                }
                aplicarGuiasDetalle();
            } catch (err) {
                box.innerHTML = `<span class="cierre-error">${esc(err.message || err)}</span>`;
            } finally {
                e.target.value = '';
            }
        });
        q('#p-dist').addEventListener('change', async (e) => {
            const origenActual = cargaProgramaticaDist ? rev.distribOrigen : null;
            if (!cargaProgramaticaDist) { rev.distribOrigen = null; rev.distribFilas = null; }
            const f = e.target.files[0], est = q('#p-dist-est'); rev.distrib = null; if (!f) { rev.distribOrigen = null; rev.distribFilas = null; est.textContent = ''; actualizarAvisoScriptAntiguo(); pintarCorreosPrevios(); return; }
            est.innerHTML = '<span class="r-prog__spin r-prog__spin--s"></span> Leyendo el cuadro…';
            try {
                if (!window.SAR_Lector) throw new Error('El lector de documentos no está cargado.');
                leerRev(ov);
                const d = await window.SAR_Lector.leerDistribucion(f);
                cdpEditables.clear();
                d.columnas.forEach(c => { if (!c.cdp) cdpEditables.add(c.key); });
                rev.distrib = d; rev.distribOrigen = origenActual; mostrarDist(d);
                actualizarAvisoScriptAntiguo();
                consultarCorreosPrevios(false);
            } catch (err) { rev.distrib = null; rev.distribOrigen = null; rev.distribFilas = null; actualizarAvisoScriptAntiguo(); est.innerHTML = `<span class="cierre-error">${esc(err.message)}</span>`; }
        });
        function cargarTablaPegada(entrada) {
            const errBox = q('#p-dist-pegar-err'), Lec = window.SAR_Lector;
            if (errBox) errBox.textContent = '';
            try {
                if (!Lec || !Lec.filasDesdeTabla || !Lec.extraerDistribucionExcel) throw new Error('El lector de tablas no está cargado.');
                const filas = Lec.filasDesdeTabla(entrada);
                if (!filas.length) throw new Error('No se detectó una tabla. Copia las filas desde Gmail y vuelve a pegar.');
                const d = Lec.extraerDistribucionExcel(filas);
                if (!d.columnas.length || !d.lineas.length) throw new Error(d.avisos[0] || 'No se encontraron columnas MEMO/SDC ni productos.');
                ponerCuadroComoArchivo(filas, rev.numeroOC || d.numeroOC, { tipo: 'pegado', fecha: '', gmailUrl: '', avisoVarias: '' });
                q('#p-dist-pegar-in').value = '';
                q('#p-dist-pegar-box').hidden = true;
            } catch (err) {
                if (errBox) errBox.innerHTML = `<span class="cierre-error">${esc(err.message || err)}</span>`;
            }
        }
        q('#p-dist-pegar').addEventListener('click', () => {
            const box = q('#p-dist-pegar-box');
            box.hidden = !box.hidden;
            if (!box.hidden) { q('#p-dist-pegar-err').textContent = ''; q('#p-dist-pegar-in').focus(); }
        });
        q('#p-dist-pegar-cer').addEventListener('click', () => { q('#p-dist-pegar-box').hidden = true; });
        q('#p-dist-pegar-ok').addEventListener('click', () => { cargarTablaPegada(q('#p-dist-pegar-in').value); });
        q('#p-dist-pegar-in').addEventListener('paste', (e) => {
            const cd = e.clipboardData;
            const html = cd ? cd.getData('text/html') : '';
            const txt = cd ? cd.getData('text/plain') : '';
            if (html && /<(?:table|tr)\b/i.test(html)) { e.preventDefault(); cargarTablaPegada(html); }
            else if (txt && txt.includes('\t')) { e.preventDefault(); cargarTablaPegada(txt); }
        });
        function mostrarDist(d) {
            const est = q('#p-dist-est');
            {
                const lineasOk = rev.lineas.filter(l => String(l.descripcion || '').trim() && num(l.cantidad) > 0);
                const u = lineasOk.length ? window.SAR_Lector.unirDistribucion({ lineas: lineasOk, memos: memosDe(rev) }, d) : { avisos: [] };
                const keys = d.columnas.map(c => c.key); if (!Array.isArray(rev.memosSel) || rev.memosSel.some(k => !keys.includes(k))) { const sar = d.columnas.filter(esCentroPropio).map(c => c.key); rev.memosSel = sar.length ? sar : keys; }
                const sel = rev.memosSel;
                const hayFin = d.columnas.some(c => String(c.financiamiento || '').trim() !== '');
                const problemasCuadre = [...(d.avisos || []).filter(a => !/no se ley[oó] el CDP/i.test(a)), ...(u.avisos || [])];
                const estadoHtml = () => {
                    const marcados = Array.isArray(rev.memosSel) ? rev.memosSel : keys;
                    const memosSinCdp = d.columnas.filter(c => marcados.includes(c.key) && !String(c.cdp || '').trim()).map(c => c.memo);
                    const cdpLine = memosSinCdp.length ? `<div class="cierre-hint">${esc(textoFaltaCDP(memosSinCdp))}</div>` : '';
                    if (problemasCuadre.length) {
                        return `<div class="cierre-error">Requiere revisión: revisa los avisos antes de guardar.</div><ul class="cierre-error">${problemasCuadre.map(a => `<li>${esc(a)}</li>`).join('')}</ul>${cdpLine}`;
                    }
                    if (!lineasOk.length) {
                        return `<div class="cierre-hint">Sube primero el PDF de la orden para cruzar los productos.</div>${cdpLine}`;
                    }
                    return `<span class="soc-prev__ok">Cuadra con la orden</span>${cdpLine}`;
                };
                const orig = rev.distribOrigen;
                const esCorreo = orig && orig.tipo === 'correo';
                const gmOk = esCorreo && /^https:\/\/mail\.google\.com\//i.test(orig.gmailUrl || '');
                const tituloDist = esCorreo
                    ? `<strong>Cuadro leído del correo</strong>${orig.fecha ? ` <small>(${esc(fmtFecha(String(orig.fecha).slice(0, 10)))})</small>` : ''}${gmOk ? ` <a class="soc-prev__gm" target="_blank" rel="noopener" href="${esc(orig.gmailUrl)}">Abrir en Gmail</a>` : ''}`
                    : (orig && orig.tipo === 'pegado' ? '<strong>Cuadro pegado del correo:</strong>' : '<strong>Cuadro leído:</strong>');
                est.innerHTML = `<div class="soc-dist-head">${tituloDist /* guardian-ok: texto y URL escapados con esc() */} <span>${num(d.columnas.length)} columna(s) · ${num(d.lineas.length)} producto(s)</span></div>
                    ${esCorreo && orig.avisoVarias ? `<div class="cierre-hint">${esc(orig.avisoVarias)}</div>` : ''}
                    <div class="soc-tabla"><table><thead><tr><th><label title="Seleccionar todos"><input type="checkbox" id="p-mc-todos"${sel.length === d.columnas.length ? ' checked' : ''}> Cargar</label></th><th>Memo</th><th>Centro</th>${hayFin ? '<th>Financiamiento</th>' : ''}<th>CDP</th><th>Neto</th><th>Total</th></tr></thead><tbody>${d.columnas.map(c => `<tr><td><input type="checkbox" class="p-mc" data-key="${esc(c.key)}"${sel.includes(c.key) ? ' checked' : ''} aria-label="Cargar memo ${esc(c.memo)}"></td><td>${esc(c.memo)}</td><td>${esc(c.centro)}</td>${hayFin ? `<td>${esc(c.financiamiento)}</td>` : ''}<td>${cdpEditables.has(c.key) || !c.cdp ? `<input type="text" class="p-cdp-in" data-key="${esc(c.key)}" value="${esc(c.cdp || '')}" placeholder="Completar CDP" aria-label="CDP memo ${esc(c.memo)}">` : esc(c.cdp)}</td><td>${esc(peso(c.neto))}</td><td>${esc(peso(c.total))}</td></tr>`).join('')}</tbody></table></div>
                    <div id="p-dist-avisos">${estadoHtml() /* guardian-ok: cada aviso escapado con esc() */}</div>`;
                const cajas = [...est.querySelectorAll('.p-mc')], todos = est.querySelector('#p-mc-todos');
                const refrescarAvisos = () => { const boxAv = est.querySelector('#p-dist-avisos'); if (boxAv) boxAv.innerHTML = estadoHtml(); /* guardian-ok: cada aviso escapado con esc() */ };
                const guardarSel = () => { rev.memosSel = cajas.filter(c => c.checked).map(c => c.dataset.key); if (todos) todos.checked = cajas.length > 0 && cajas.every(c => c.checked); refrescarAvisos(); };
                cajas.forEach(c => c.addEventListener('change', guardarSel));
                if (todos) todos.addEventListener('change', () => { cajas.forEach(c => { c.checked = todos.checked; }); guardarSel(); });
                est.querySelectorAll('.p-cdp-in').forEach(inp => inp.addEventListener('input', () => {
                    const col = d.columnas.find(c => c.key === inp.dataset.key);
                    if (!col) return;
                    const vals = (window.SAR_Lector && window.SAR_Lector.parsearCDPsTexto) ? window.SAR_Lector.parsearCDPsTexto(inp.value) : (inp.value.match(/\d+/g) || []);
                    col.cdps = vals;
                    col.cdp = vals.length ? vals.join('-') : inp.value.trim();
                    refrescarAvisos();
                }));
            }
        }
        q('#p-correo').addEventListener('change', () => {
            const c = window.SAR_Lector && window.SAR_Lector.extraerCorreo(q('#p-correo').value);
            propsCorreoPegado = armarPropuestasDeDatos(c, 'Correo pegado');
            pintarPropuestas();
        });
    }

    function formAceptacion() {
        const oc = ocActual, l = leidoCorreo.get(oc.id) || {}, c = l.aceptada, dias = num(oc.plazoDiasHabiles) || 5;
        modal('Registrar aceptación del proveedor', `<p class="cierre-hint">Desde la fecha de aceptación corren los ${num(dias)} días hábiles de entrega.${oc.prorroga ? ` Se mantiene el nuevo plazo hasta el ${esc(fmtFecha(oc.prorroga.fecha))}.` : ''}</p>
            ${c ? `<p class="cierre-hint">Según el correo: «${esc(c.frase)}»</p>` : ''}
            <label>Fecha de aceptación<input type="date" id="a-fecha" value="${esc(c ? c.fecha : hoyISO())}"></label>
            <label class="soc-toggle"><input type="checkbox" id="a-correo"${c ? '' : ' checked'}> Avisar por correo a la lista</label>`, async (o) => {
            const f = o.querySelector('#a-fecha').value; if (!f) { toast('Falta la fecha', 'Indica la fecha de aceptación.', 'warning'); return false; }
            const limite = sumarHabiles(f, dias), cambios = (d) => d.prorroga && d.prorroga.fecha ? { aceptada: f, prorroga: { ...d.prorroga, original: limite } } : { aceptada: f, fechaLimite: limite };
            await registrarEvento(oc, { tipo: 'ACEPTACION', texto: `El proveedor aceptó la orden el ${fmtFecha(f)}. Plazo de entrega: ${dias} días hábiles, hasta el ${fmtFecha(limite)}.${oc.prorroga ? ` Rige el nuevo plazo: ${fmtFecha(oc.prorroga.fecha)}.` : ''}`, titulo: 'Orden aceptada', notificar: o.querySelector('#a-correo').checked, cambiosOC: cambios });
            toast('Aceptación registrada', `Entrega hasta el ${fmtFecha(oc.prorroga ? oc.prorroga.fecha : limite)}.`, 'success');
        });
    }
    /** Nuevo plazo de entrega aceptado (4.408). Cambia la fecha límite de la orden, así lo consideran la lista, la campana y la multa. Guarda la fecha original y los correos de respaldo. */
    function formProrroga(x) {
        const oc = ocActual, act = oc.prorroga || null, cita = (c, t) => c ? `<p class="cierre-hint"><b>${esc(t)}</b> (${esc(c.de)}, ${esc(fmtFecha(c.fecha))}): «${esc(c.frase)}»</p>` : '';
        modal('Nuevo plazo de entrega', `<p class="cierre-hint">Úsalo cuando el proveedor pidió más tiempo y se le aceptó. El atraso y la multa se cuentan desde esta fecha.</p>${x ? cita(x.pedido, 'Pidieron') + cita(x.respuesta, 'Se respondió') : ''}
            <label>Nueva fecha límite<input type="date" id="pr-fecha" value="${esc(x ? x.fecha : act ? act.fecha : '')}"></label>${x && x.otra ? `<p class="cierre-hint">Contando los días hábiles que pidieron sería el ${esc(fmtFecha(x.otra))}. Elige la que se acordó.</p>` : ''}
            <label>Motivo y quién lo aceptó<input type="text" id="pr-motivo" maxlength="300" value="${esc(act ? act.motivo || '' : '')}" placeholder="Ej.: productos de fabricación; lo aceptó Contabilidad"></label>`, async (o) => {
            const f = o.querySelector('#pr-fecha').value, motivo = o.querySelector('#pr-motivo').value.trim(); if (!f) { toast('Falta la fecha', 'Indica hasta cuándo se le dio plazo.', 'warning'); return false; } if (oc.emitida && f <= oc.emitida) { toast('Revisa la fecha', 'Debe ser posterior a la emisión de la orden.', 'warning'); return false; }
            if (!motivo && !(x && x.respuesta)) { toast('Falta el motivo', 'Sin un correo de respaldo, escribe por qué y quién lo aceptó.', 'warning'); return false; }
            const pr = { fecha: f, motivo, por: usuario(), registrada: hoyISO(), ...(x && x.pedido ? { pedido: x.pedido } : act && act.pedido ? { pedido: act.pedido } : {}), ...(x && x.respuesta ? { respuesta: x.respuesta } : act && act.respuesta ? { respuesta: act.respuesta } : {}) };
            await registrarEvento(oc, { tipo: 'PRORROGA', texto: `Nuevo plazo de entrega: ${fmtFecha(f)}.${motivo ? ' ' + motivo + '.' : ''}${pr.respuesta ? ` Respaldo: correo de ${pr.respuesta.de} del ${fmtFecha(pr.respuesta.fecha)}.` : ''}`, notificar: false,
                cambiosOC: (d) => ({ fechaLimite: f, prorroga: { ...pr, original: d.prorroga ? d.prorroga.original || '' : d.fechaLimite || (d.aceptada ? sumarHabiles(d.aceptada, num(d.plazoDiasHabiles) || 5) : '') } }) });
            toast('Nuevo plazo registrado', `La orden vence el ${fmtFecha(f)}.`, 'success');
        });
    }

    function formResolver(idInc) {
        const oc = ocActual, inc = (oc.incidencias || []).find(i => i.id === idInc); if (!inc) return;
        modal('Resolver incidencia', `<p class="cierre-hint">${esc(INCIDENCIAS[inc.tipo] || inc.tipo)} — ${esc(inc.producto)}${inc.detalle ? ': ' + esc(inc.detalle) : ''}</p>
            <label>¿Cómo se resolvió? (obligatorio)<input type="text" id="x-res" maxlength="300" placeholder="Ej.: proveedor repuso 2 cajas el 10-11"></label>
            <label class="soc-toggle"><input type="checkbox" id="x-correo" checked> Avisar por correo a la lista</label>`, async (o) => {
            const res = o.querySelector('#x-res').value.trim(); if (!res) { toast('Falta la resolución', 'Escribe cómo se resolvió.', 'warning'); return false; }
            await registrarEvento(oc, { tipo: 'INCIDENCIA', texto: `Incidencia resuelta — ${inc.producto}: ${res}`, titulo: 'Incidencia resuelta', notificar: o.querySelector('#x-correo').checked,
                cambiosOC: (d) => ({ incidencias: (d.incidencias || []).map(i => i.id === idInc ? { ...i, estado: 'RESUELTA', resolucion: res, resueltaPor: usuario(), resueltaEn: hoyISO() } : i) }) });
            toast('Incidencia resuelta', 'Quedó registrada en la bitácora.', 'success');
        });
    }

    // ---------------------------------------------------------------
    // Recepción: lo recibido, incidencias y (opcional) ingreso al stock de Bodega Central
    // ---------------------------------------------------------------
    const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    /** Suma lotes recibidos a un doc de Insumos (mismo lote y vencimiento se acumulan). Puro. */
    function mezclarIngreso(doc, ingresos) {
        let lotes = Array.isArray(doc && doc.batches) ? doc.batches.map(b => ({ ...b })) : [];
        if (!lotes.length && doc && num(doc.quantity) > 0) lotes = [{ batch: doc.batch || 'S/L', quantity: num(doc.quantity), expirationDate: doc.expirationDate || 'N/A' }];
        let total = 0;
        ingresos.forEach(g => {
            total += g.cantidad;
            const fechaIng = g.fechaIngreso || hoyISO();
            const ex = lotes.find(b => b.batch === g.lote && (b.expirationDate || 'N/A') === g.vence);
            if (ex) { ex.quantity = num(ex.quantity) + g.cantidad; if (g.porCaja > 0 && !(num(ex.porCaja) > 0)) ex.porCaja = g.porCaja; if (!ex.fechaIngreso && fechaIng) ex.fechaIngreso = fechaIng; if (!ex.oc && g.oc) ex.oc = g.oc; if ((!ex.provider || /^s\/?i$/i.test(ex.provider)) && g.proveedor) ex.provider = g.proveedor; }
            else lotes.push({ batch: g.lote, quantity: g.cantidad, expirationDate: g.vence, fechaIngreso: fechaIng, ...(g.oc ? { oc: g.oc } : {}), ...(g.proveedor ? { provider: g.proveedor } : {}), ...(g.porCaja > 0 ? { porCaja: g.porCaja } : {}) });
        });
        if (typeof window.fefoCompare === 'function') lotes.sort(window.fefoCompare);
        const pc = (ingresos.find(g => g.porCaja > 0) || {}).porCaja || 0;
        return { batches: lotes, quantity: num(doc && doc.quantity) + total, ingresado: total, ...(pc ? { porCaja: pc } : {}) };
    }
    /** Aplica lo recibido a las líneas de la OC (admite detalle multi-columna vía d.columna, renombres y cierre automático de FALTANTE al llegar el saldo a 0). Puro. */
    function aplicarRecepcion(data, key, det, incidencias, extra, ingresaStock, renombres, opts) {
        const lineas = (data.lineas || []).map(l => ({ ...l, recibido: { ...(l.recibido || {}) }, ingresado: { ...(l.ingresado || {}) }, entregado: { ...(l.entregado || {}) } }));
        if (renombres && typeof renombres === 'object') {
            Object.entries(renombres).forEach(([idxStr, nuevoNom]) => {
                const l = lineas[Number(idxStr)], nom = String(nuevoNom || '').trim();
                if (!l || !nom) return;
                if (nom !== l.descripcion) {
                    if (!l.descripcionOriginal) l.descripcionOriginal = l.descripcion;
                    l.descripcion = nom;
                }
                l.insumoName = nom;
            });
        }
        const recibidasIdx = new Set();
        (det || []).forEach(d => {
            const k = d.columna || key, l = lineas[d.i]; if (!l) return;
            l.recibido[k] = num(l.recibido[k]) + d.cantidad;
            if (ingresaStock) l.ingresado[k] = num(l.ingresado[k]) + d.cantidad;
            if (d.insumoName) l.insumoName = d.insumoName;
            if (num(d.cantidad) > 0) recibidasIdx.add(d.i);
        });
        const nuevasFaltantesNorm = new Set((incidencias || []).filter(n => n && String(n.tipo || '').toUpperCase() === 'FALTANTE').map(n => norm(n.producto)));
        const colsProp = columnasPropias(data);
        const keysPropias = colsProp.map(c => c.key);
        const resueltasAuto = [];
        const recIdTxt = (opts && opts.recId) ? String(opts.recId) : '';
        const guiaTxt = (opts && opts.guia) ? String(opts.guia) : '';
        const prevInc = (data.incidencias || []).map(inc => {
            if (!inc || inc.estado !== 'ABIERTA' || String(inc.tipo || '').toUpperCase() !== 'FALTANTE') return inc;
            const nProd = norm(inc.producto);
            if (nuevasFaltantesNorm.has(nProd)) return inc;
            let idxMatch = -1;
            if (inc.lineaIdx != null && recibidasIdx.has(Number(inc.lineaIdx))) {
                idxMatch = Number(inc.lineaIdx);
            } else {
                for (const idx of recibidasIdx) {
                    const l = lineas[idx];
                    if (!l) continue;
                    if (nProd && (nProd === norm(l.descripcion) || nProd === norm(l.descripcionOriginal) || nProd === norm(l.insumoName))) {
                        idxMatch = idx; break;
                    }
                }
            }
            if (idxMatch < 0) return inc;
            const l = lineas[idxMatch];
            const keysRev = keysPropias.length ? keysPropias : Object.keys(l.dist || {});
            const pendL = keysRev.reduce((t, k) => t + Math.max(0, num(l.dist && l.dist[k]) - num(l.recibido && l.recibido[k])), 0);
            if (pendL > 0) return inc;
            const resolucion = `Saldo completado automáticamente${recIdTxt ? ' en ' + recIdTxt : ''}${guiaTxt ? ' (guía N° ' + guiaTxt + ')' : ''}.`;
            resueltasAuto.push({ id: inc.id, producto: inc.producto, tipo: inc.tipo, recId: recIdTxt, guia: guiaTxt });
            return { ...inc, estado: 'RESUELTA', resolucion, resueltaPor: (opts && opts.usuario) || 'sistema', resueltaEn: (opts && opts.fecha) || hoyISO(), resueltaAutomaticamente: true, ...(recIdTxt ? { resueltaConRecId: recIdTxt } : {}) };
        });
        return { lineas, incidencias: [...prevInc, ...(incidencias || []).map((n, k) => ({ id: `inc-${Date.now()}-${k}`, ...n, estado: 'ABIERTA', fecha: (opts && opts.fecha) || hoyISO(), ...(extra || {}) }))], incidenciasResueltas: resueltasAuto };
    }
    /** Fila de una guía de despacho en «Recibir productos» (v21.226: se pueden agregar varias). */
    function filaGuiaR() { return `<div class="rc-doc"><div class="soc-fila"><label>N° guía o factura<input type="text" class="r-gn" autocomplete="off"></label><label>Foto o PDF de la guía o factura<input type="file" class="r-gf" accept="application/pdf,image/*"></label></div><div class="rc-doc-f"><button type="button" class="btn btn-outline btn-sm rc-dq" aria-label="Quitar este documento"><i class="ph-bold ph-trash"></i> Quitar</button></div></div>`; }
    /* v21.245 / v21.252: recepción hecha sin internet → UNA operación unificada con todos sus memos (y retrocompatible con cola anterior). */
    if (window.SAR_Cola && window.SAR_Cola.registrar) window.SAR_Cola.registrar('recepcion-oc', async (d, op) => {
        const f = fs(), sn = await f.getDoc(f.doc(f.collection(db(), 'Seguimiento_OC'), d.ocId)); if (!sn.exists()) throw new Error('La orden ya no existe.');
        const oc = { id: d.ocId, ...sn.data() };
        if (d.unificada) {
            let recId = d.recFinal;
            if (!recId) { recId = window.SAR_Folio ? await window.SAR_Folio.siguiente('REC', { estricto: true }) : d.recP; if (window.SAR_Cola.actualizar) window.SAR_Cola.actualizar(op.id, { recFinal: recId }); }
            const nota = `\n(Hecha sin conexión el ${new Date(d.en || Date.now()).toLocaleString('es-CL')}; folio provisional ${d.recP || ''}.)`;
            const txt = String(d.textoBase || '').split('§REC§').join(recId) + nota;
            if ((d.extras || []).length && (oc.lineas || []).length === d.baseN) oc.lineas = [...(oc.lineas || []), ...d.extras];
            await recepcionConStock(oc, { provDoc: d.provDoc, extras: d.extras || [], baseN: d.baseN, onPaso: null, recId, hora: d.hora, key: d.key, columnas: d.columnas, det: d.det || [], incidencias: d.incidencias || [], renombres: d.renombres || null, guia: d.guia, fecha: d.fecha, obs: d.obs, notificar: false, ingresaStock: d.ingresaStock, central: d.central, texto: txt, titulo: d.titulo, textoCorreo: '' });
            oc.lineas = aplicarRecepcion(oc, d.key, d.det || [], [], null, d.ingresaStock, d.renombres || null).lineas;
            if (d.notificar && !d.correoEnviado) {
                try { await cargarConfig(); } catch (e) { /* sin configuración: se intenta igual */ }
                const r = await enviarCorreo(DESTINO_RECEPCION, armarCorreo(oc, d.titulo, txt, usuario()), { respaldo: true });
                if (!r || !['enviado', 'programado'].includes(r.estado)) throw new Error('sin conexión: el correo de la recepción no salió; se reintenta (la recepción ya quedó guardada)');
                if (window.SAR_Cola.actualizar) window.SAR_Cola.actualizar(op.id, { correoEnviado: true });
            }
            return;
        }
        const memos = d.memos || [];
        let ids = d.recFinales; if (!ids) { ids = window.SAR_Folio ? await window.SAR_Folio.varios('REC', memos.length, { estricto: true }) : memos.map(m => m.recP); ids = [].concat(ids); if (window.SAR_Cola.actualizar) window.SAR_Cola.actualizar(op.id, { recFinales: ids }); }
        const nota = `\n(Hecha sin conexión el ${new Date(d.en || Date.now()).toLocaleString('es-CL')}; folios provisionales ${memos.map(m => m.recP).join(', ')}.)`;
        const poner = (t) => { let x = String(t || ''); memos.forEach((m, n) => { x = x.split('§REC' + n + '§').join(ids[n]); }); return x; };
        for (const [n, m] of memos.entries()) {
            /* la línea agregada en la recepción solo existe en la orden después del primer memo: la copia local la incluye para los índices */
            if (n === 0 && (d.extras || []).length && (oc.lineas || []).length === d.baseN) oc.lineas = [...(oc.lineas || []), ...d.extras];
            await recepcionConStock(oc, { provDoc: d.provDoc, extras: n === 0 ? (d.extras || []) : [], baseN: d.baseN, onPaso: null, recId: ids[n], hora: d.hora, key: m.key, det: m.det, incidencias: m.incidencias || [], guia: d.guia, fecha: d.fecha, obs: d.obs, notificar: false, ingresaStock: d.ingresaStock, central: d.central, texto: poner(m.textoBase) + nota, titulo: d.titulo, textoCorreo: '' });
            oc.lineas = aplicarRecepcion(oc, m.key, m.det, [], null, d.ingresaStock).lineas;
        }
        if (d.notificar && !d.correoEnviado) {
            try { await cargarConfig(); } catch (e) { /* sin configuración: se intenta igual */ }
            const r = await enviarCorreo(DESTINO_RECEPCION, armarCorreo(oc, d.titulo, poner(d.textoCorreo) + nota, usuario()), { respaldo: true });
            if (!r || !['enviado', 'programado'].includes(r.estado)) throw new Error('sin conexión: el correo de la recepción no salió; se reintenta (la recepción ya quedó guardada)');
            if (window.SAR_Cola.actualizar) window.SAR_Cola.actualizar(op.id, { correoEnviado: true });
        }
    });
    async function recepcionConStock(oc, { provDoc, extras, baseN, onPaso, recId, hora, key, columnas, det, incidencias, renombres, guia, fecha, obs, notificar, ingresaStock, central, texto, titulo, textoCorreo, adicional, interactivo }) {
        const f = fs(); const paso = (t) => { if (onPaso) onPaso(t); };
        const aplicadoLocal = aplicarRecepcion(oc, key, det, incidencias, null, ingresaStock, renombres);
        let correo = null;
        const ocRef = f.doc(f.collection(db(), 'Seguimiento_OC'), oc.id);
        const evRef = f.doc(f.collection(db(), 'Seguimiento_OC', oc.id, 'Eventos'));
        const evRef2 = adicional ? f.doc(f.collection(db(), 'Seguimiento_OC', oc.id, 'Eventos')) : null;
        // Productos del inventario (Bodega Central): se buscan por nombre antes de la transacción
        const grupos = new Map();
        if (ingresaStock) {
            paso(`Buscando los productos en ${central}…`);
            if (det.some(d => !String(d.insumoName || '').trim())) throw new Error('Indica el producto del inventario de cada línea recibida.');
            /* 4.359: la ficha de cada línea se busca a la vez (antes, una tras otra); los grupos se arman después, en el mismo orden */
            const busca = new Map(), BF = window.SAR_BuscarFicha, decide = new Map();   /* decide: clave → {nombre de la ficha elegida, motivo de la ficha nueva} */
            const refDe = BF && BF.resolver ? null : (d) => { const nombre = String(d.insumoName || '').trim(), cod = String((oc.lineas[d.i] || {}).codigoMP || '').trim(), k = nombre + '\u0001' + cod;
                if (!busca.has(k)) busca.set(k, (async () => {
                const snap = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('name', '==', nombre), f.limit(10)));
                /* v21.228: si hay repetidos con el mismo nombre, se suma al de esa bodega con más stock (antes: al primero, que podía ser un provisional en 0) */
                let ref = null, mejor = -1; snap.forEach(x => { const dx = x.data(), l = String(dx.location || '').trim(), p = (l === String(central).trim() ? 1e9 : 0) + num(dx.quantity); if ((l === String(central).trim() || (!l && !String(dx.bodegaNombre || '').trim())) && dx.status !== 'CUARENTENA' && !dx.fusionadoEn && p > mejor) { mejor = p; ref = f.doc(f.collection(db(), 'Insumos'), x.id); } });
                // Si el producto ya estaba en el sistema con ese ID (p. ej. ingresado a mano en un acta), se suma a ese mismo insumo
                if (!ref && cod) { const s2 = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('codigoMP', '==', cod), f.limit(10))); s2.forEach(x => { const l = x.data().location; if (!ref && (l === central || !l)) ref = f.doc(f.collection(db(), 'Insumos'), x.id); }); }
                return ref; })());
                return busca.get(k); };
            let refsDet;
            if (!refDe) {
                /* Leslie (fase A): la bodega se lee una vez; cada producto, uno tras otro: ID MP → código de barras → nombre normalizado → alias → parecido.
                   Exacta y única: se usa sin preguntar; si no, «¿Es este producto?» (en la cola sin conexión: la mejor exacta, o ficha nueva). */
                const lista = await BF.leerBodega(central);
                refsDet = [];
                for (const d of det) {
                    const nombre = String(d.insumoName || '').trim(), cod = String((oc.lineas[d.i] || {}).codigoMP || '').trim(), k = nombre + '\u0001' + cod;
                    if (!busca.has(k)) {
                        const r = await BF.resolver({ lista, nombre, codigoMP: cod, bodega: central, interactivo: !!interactivo });
                        if (r.cancelado) throw new Error(`«${nombre}»: elige el producto que ya existe o explica por qué es distinto. No se guardó la recepción.`);
                        /* fichas antiguas sin location ni bodegaNombre (la búsqueda por bodega no las ve): solo si no hubo candidatas ni «distinto»,
                           solo por nombre exacto y nunca una en cuarentena o fusionada (B.A.) */
                        let sinBodega = null;
                        if (!r.ficha && !r.candidatos && !r.motivo) {
                            const s0 = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('name', '==', nombre), f.limit(10)));
                            s0.forEach(x => { const z = x.data(); if (!sinBodega && !z.location && !z.bodegaNombre && !BF.excluida({ id: x.id, ...z })) sinBodega = x.id; });
                        }
                        let ref = r.ficha ? f.doc(f.collection(db(), 'Insumos'), r.ficha.id) : (sinBodega ? f.doc(f.collection(db(), 'Insumos'), sinBodega) : null), nueva = false;
                        if (!ref) {   /* ficha nueva: el id fijo ocupado por otro nombre, en cuarentena o fusionado (o cualquiera, si dijo «distinto») salta a __2 */
                            const id = await BF.idLibre(`tras_${slug(nombre)}__${slug(central)}`, async (x) => { const s1 = await f.getDoc(f.doc(f.collection(db(), 'Insumos'), x)); return s1.exists() ? s1.data() : null; }, nombre, !!r.motivo);
                            ref = f.doc(f.collection(db(), 'Insumos'), id); nueva = true;
                        }
                        busca.set(k, ref);
                        decide.set(k, { nombre: r.ficha ? String(r.ficha.name || nombre) : '', motivo: r.motivo || '', nueva });
                    }
                    refsDet.push(busca.get(k));
                }
            } else refsDet = await Promise.all(det.map(refDe));
            for (const [jd, d] of det.entries()) {
                const nombre0 = String(d.insumoName || '').trim(), cod = String((oc.lineas[d.i] || {}).codigoMP || '').trim(); let ref = refsDet[jd];
                const dec = decide.get(nombre0 + '\u0001' + cod) || {}, nombre = dec.nombre || nombre0;
                if (!ref) ref = f.doc(f.collection(db(), 'Insumos'), `tras_${slug(nombre)}__${slug(central)}`);
                const g = grupos.get(ref.path) || { ref, nombre, codigo: cod, ingresos: [], lineas: [], ...(dec.motivo ? { motivo: dec.motivo } : {}), ...(dec.nueva ? { nueva: true } : {}) };
                g.ingresos.push({ cantidad: d.cantidad, lote: (d.lote || '').trim().toUpperCase() || 'S/L', vence: d.vence || 'N/A', fechaIngreso: fecha || hoyISO(), ...(oc.numeroOC ? { oc: String(oc.numeroOC) } : {}), ...(oc.proveedor || provDoc ? { proveedor: oc.proveedor || provDoc } : {}), porCaja: (() => { const pc = num(d.cajas) > 0 && d.cantidad % num(d.cajas) === 0 ? d.cantidad / num(d.cajas) : 0; if (!pc) return 0;
                    /* «Cajas o bultos»: si el producto ya tiene unidades por caja (o el nombre lo dice, «CAJA 50») y no calza, eran bultos: no se guarda */
                    const conocido = num(g.unidadesPorCaja) || (window.SAR_Bultos && window.SAR_Bultos.sugerirPorCaja ? num(window.SAR_Bultos.sugerirPorCaja(g.nombre || d.insumoName || '')) : 0);
                    return !conocido || conocido === pc ? pc : 0; })() });   /* v21.236: unidades por caja al lote (se ven en Editar insumo) */ g.lineas.push(d); d._ref = ref.id; grupos.set(ref.path, g);
            }
            const sarValOC = (d) => { const s = String((d && d.codigoSAR) || '').trim().toUpperCase(); return s && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(s) && !d.fusionadoEn && d.status !== 'CUARENTENA' && String(d.estado || '').toUpperCase() !== 'FUSIONADO' ? s : ''; };
            const normOC = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
            /* el ID MP es compartido: hereda solo si además el nombre coincide o se parece (buscar-ficha.js); sin ese módulo, solo el mismo nombre */
            const heredar = (lista, g) => { const H = window.SAR_BuscarFicha; if (H && H.heredarSAR) return H.heredarSAR(lista, { nombre: g.nombre, codigoMP: g.codigo }); const x = lista.find(y => sarValOC(y) && normOC(y.name) === normOC(g.nombre)); return x ? sarValOC(x) : ''; };
            await Promise.all([...grupos.values()].map(async g => {
                g.codigoSAR = heredar(Array.isArray(window.insumosDataCache) ? window.insumosDataCache : [], g);
                if (g.codigoSAR) return;
                try {
                    const por = async (campo, v) => (v ? (await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where(campo, '==', v), f.limit(10)))).docs.map(x => ({ id: x.id, ...x.data() })) : []);
                    g.codigoSAR = heredar((await Promise.all([por('codigoMP', g.codigo), por('name', g.nombre)])).flat(), g);
                } catch (e) { /* herencia opcional */ }
            }));
        }
        paso(`Guardando la recepción ${recId} y subiendo ${det.reduce((t, d) => t + d.cantidad, 0)} unidades al stock…`);
        let yaRegistrada = false, intentoPropio = false;
        const colsList = Array.isArray(columnas) && columnas.length > 1 ? columnas : null;
        /* no entra stock a una bodega archivada: se ubica aquí y se lee dentro de la transacción */
        const BR = window.SAR_BodegaRecepcion, guardia = ingresaStock && BR && BR.exigirBodegaActiva ? await BR.localizarBodega(central, { f, db: db() }) : null;
        await f.runTransaction(db(), async (tx) => {
            /* 4.359: la orden y todas las fichas se leen a la vez */
            const [os, lecturas] = await Promise.all([tx.get(ocRef), Promise.all([...grupos.values()].map(async g => [g, await tx.get(g.ref)]))]);
            if (!os.exists()) throw new Error('La orden ya no existe.');
            const fresca = os.data();
            /* v21.230: si esta recepción (mismo N° REC) ya quedó guardada —reintento tras un corte—, no se vuelve a ingresar */
            if ((fresca.recepciones || []).some(r => r && r.recId === recId)) { yaRegistrada = true; return; }
            if (guardia) await BR.exigirBodegaActiva(guardia, { f, db: db(), tx });
            intentoPropio = true;   // si Firestore reintenta tras confirmar, la vuelta siguiente la ve registrada pero el correo igual debe salir
            if (extras && extras.length) {   // productos agregados en la recepción: se suman a las líneas de la orden
                if ((fresca.lineas || []).length !== baseN) throw new Error('La orden cambió mientras recibías. Cierra la ventana y vuelve a abrir la recepción.');
                fresca.lineas = [...(fresca.lineas || []), ...extras.map(l => ({ ...l, agregadaPor: usuario(), agregadaEn: hoyISO() }))];
            }
            const porColLinea = new Map();
            det.forEach(d => { const k = d.columna || key, ck = d.i + '|' + k; porColLinea.set(ck, (porColLinea.get(ck) || 0) + d.cantidad); });
            /* 4.345: guía adicional (orden cerrada o completa): la misma guía no se suma dos veces; lo que supere lo pedido se acepta y queda marcado */
            const guiasDe = (g) => String(g || '').split(/\s*[\/,;]\s*/).map(x => x.trim()).filter(Boolean), deMas = [];
            if (adicional) {
                const nuevas = guiasDe(guia); if (!nuevas.length) throw new Error('Falta el N° de la guía de despacho.');
                const previa = (fresca.recepciones || []).find(r => r && !r.anulada && guiasDe(r.guia).some(g => nuevas.includes(g)));
                if (previa) throw new Error(`La guía N° ${guiasDe(previa.guia).filter(g => nuevas.includes(g)).join(', ')} ya se recibió en esta orden (${previa.recId}). No se volvió a sumar al stock.`);
            }
            porColLinea.forEach((cant, ck) => { const [iStr, k] = ck.split('|'), l = (fresca.lineas || [])[Number(iStr)] || {}, pe = num(l.dist && l.dist[k]) - num(l.recibido && l.recibido[k]); if (adicional) { const ex = cant - Math.max(0, pe); if (ex > 0) deMas.push({ descripcion: String(l.descripcion || ''), columna: k, pedido: num(l.dist && l.dist[k]), recibidoAntes: num(l.recibido && l.recibido[k]), llega: cant, deMas: ex }); return; } if (cant > Math.max(0, pe)) throw new Error(`"${String(l.descripcion || '').slice(0, 40)}": solo quedan ${Math.max(0, pe)} por recibir (otra recepción se registró antes). Cierra y vuelve a abrir.`); });
            const apTx = aplicarRecepcion(fresca, key, det, incidencias, null, ingresaStock, renombres, { recId, guia, fecha, usuario: usuario() });
            tx.update(ocRef, { lineas: apTx.lineas, incidencias: apTx.incidencias, ...(guia ? { ultimaGuia: guia } : {}), ultimaRecepcion: fecha, recepciones: [...(fresca.recepciones || []), { recId, fecha, hora, guia: guia || '', columna: key, ...(colsList ? { columnas: colsList } : {}), ...(adicional ? { adicional: true, conOrden: fresca.cerrada ? 'cerrada' : 'completa', ...(deMas.length ? { deMas } : {}) } : {}), bodega: ingresaStock ? central : '', ingresoAStock: !!ingresaStock, usuario: usuario(), unidades: det.reduce((t, d) => t + d.cantidad, 0), detalle: det.map(d => ({ descripcion: (renombres && renombres[d.i]) || oc.lineas[d.i].descripcion, insumoName: d.insumoName || '', cantidad: d.cantidad, lote: d.lote || '', vence: d.vence || '', ...(d.columna ? { columna: d.columna } : {}) })) }], actualizadoEn: f.serverTimestamp() });
            const cuadresEv = [];   /* v21.228: lo adeudado que se descontó al ingresar (para poder anular la recepción sin perder unidades) */
            lecturas.forEach(([g, snap]) => {
                const actual = snap.exists() ? snap.data() : null, m = mezclarIngreso(actual, g.ingresos);
                if (g.nueva && actual && (g.motivo || window.SAR_BuscarFicha.excluida(actual) || window.SAR_BuscarFicha.compacto(actual.name) !== window.SAR_BuscarFicha.compacto(g.nombre)))
                    throw new Error(`«${g.nombre}»: el código interno de la ficha nueva ya es de otro producto. Vuelve a guardar la recepción.`);
                const limite = num(actual && (actual.criticalLimit || actual.stock_minimo)) || 50;
                const prox = m.batches[0];
                /* v21.228: lo adeudado (entregado antes sin stock en el sistema) se descuenta primero de lo que ingresa */
                const cq = window.SAR_CuadreIngreso ? window.SAR_CuadreIngreso.aplicar(f, db(), tx, { ref: g.ref, antes: actual, quantity: m.quantity, batches: m.batches, documento: `${recId} · OC ${oc.numeroOC}`, bodega: central, nombre: g.nombre, usuario: usuario() }) : null;
                if (cq) { m.quantity = cq.quantity; m.batches = cq.batches; cuadresEv.push({ idInsumo: g.ref.id, nombre: g.nombre, cuadrado: cq.cuadrado, cubiertas: cq.cubiertas, usados: cq.usados }); }
                const prox2 = m.batches[0];
                const sarAct = actual && actual.codigoSAR && !['#N/A', 'N/A', 'S/I', 'SIN CODIGO'].includes(String(actual.codigoSAR).trim().toUpperCase()) ? String(actual.codigoSAR).trim().toUpperCase() : '';
                const sarFinal = sarAct || g.codigoSAR || '';
                const base = { origenOC: true, ...(sarFinal && !sarAct ? { codigoSAR: sarFinal } : {}), ...(m.porCaja && !(num(actual && actual.unidadesPorCaja) > 0) ? { unidadesPorCaja: m.porCaja } : {}), ...(g.codigo ? { codigoMP: g.codigo } : {}), quantity: m.quantity, batches: m.batches, isCritical: m.quantity <= limite, batch: prox2 ? prox2.batch : '', expirationDate: prox2 ? prox2.expirationDate : 'N/A', provider: oc.proveedor || provDoc || (actual && actual.provider) || 'S/I', ...(cq ? { sobregiro: cq.sobregiro, sobregiroDetalle: cq.sobregiroDetalle } : {}), ...(actual && !actual.location && !actual.bodegaNombre ? { location: central, bodegaNombre: central } : {}), updatedAt: f.serverTimestamp() };
                if (actual) tx.update(g.ref, base); else tx.set(g.ref, { name: g.nombre, name_lowercase: String(g.nombre).toLowerCase(), location: central, criticalLimit: 50, creadoPor: usuario(), creadoEnISO: new Date().toISOString(), ...(g.motivo ? { creadoConMotivo: g.motivo } : {}), ...base });
                /* 4.325: registro único. PROVEEDOR → bodega de recepción, con delta, OC, REC y lotes; saldo corrido de la ficha. */
                let saldoOC = num(actual && actual.quantity), cuadPend = cq ? num(cq.cuadrado) : 0;   /* 4.325: el saldo descuenta lo adeudado cuadrado */
                g.ingresos.forEach(ing => { const q = num(ing.cantidad), tome = Math.min(cuadPend, saldoOC + q), despOC = saldoOC + q - tome; cuadPend -= tome; const docOC = `${recId} · OC ${oc.numeroOC}${guia ? ' · guía ' + guia : ''}`;
                    window.SAR_Mov.registrar(tx, {
                        type: 'INGRESO_OC', efecto: 'STOCK', insumoId: g.ref.id, insumoName: g.nombre, delta: q, quantity: q, bodegaOrigen: 'PROVEEDOR', bodegaDestino: String(central || '').trim() || 'Bodega Central',
                        batch: ing.lote, expirationDate: ing.vence, lotes: [{ lote: String(ing.lote || 'S/L'), vence: ing.vence && ing.vence !== 'N/A' ? ing.vence : '', q }], destination: central,
                        provider: oc.proveedor || provDoc || 'S/I', proveedor: oc.proveedor || provDoc || 'S/I', user: usuario(), document: docOC, documento: docOC, oc: String(oc.numeroOC || ''), recId, observacion: obs || '', ocId: oc.id, idInsumoDestino: g.ref.id,
                        saldoAntes: saldoOC, saldoDespues: despOC, ...(sarFinal ? { codigoSAR: sarFinal } : {}), ...(guia ? { guia: String(guia) } : {}) });
                    saldoOC = despOC; });
            });
            tx.set(evRef, { tipo: 'RECEPCION', ...(cuadresEv.length ? { cuadres: cuadresEv } : {}), texto, autor: usuario(), fecha: f.serverTimestamp(), ...(correo ? { correo } : {}), columna: key, ...(colsList ? { columnas: colsList } : {}), guia, recId, horaLlegada: hora, bodegaDestino: central, fechaRecepcion: fecha, ingresoAStock: !!ingresaStock, detalle: det.map(d => ({ i: d.i, ...(d._ref ? { idInsumo: d._ref } : {}), ...(d.columna ? { columna: d.columna } : {}), bodega: central, insumoName: d.insumoName || '', descripcion: oc.lineas[d.i].descripcion, cantidad: d.cantidad, lote: d.lote || '', vence: d.vence || '' })), incidencias: incidencias.map(n => ({ producto: n.producto, tipo: n.tipo, detalle: n.detalle })) });
            if (apTx.incidenciasResueltas && apTx.incidenciasResueltas.length) {
                const evIncRef = f.doc(f.collection(db(), 'Seguimiento_OC', oc.id, 'Eventos'));
                tx.set(evIncRef, { tipo: 'INCIDENCIA', texto: `Incidencia(s) de faltante resuelta(s) automáticamente al completar recepción ${recId}${guia ? ' (guía N° ' + guia + ')' : ''}: ` + apTx.incidenciasResueltas.map(x => x.producto).join('; '), autor: usuario(), fecha: f.serverTimestamp(), recId, resueltaAutomaticamente: true, incidenciaIds: apTx.incidenciasResueltas.map(x => x.id) });
            }
            if (adicional) tx.set(evRef2, { tipo: 'ESTADO', texto: `Guía N° ${guia} recibida con la orden ${fresca.cerrada ? 'cerrada' : 'completa'} (${recId}).${deMas.length ? ' Recibido de más: ' + deMas.map(x => `${x.descripcion.slice(0, 60)} +${x.deMas} u. (pedido ${x.pedido})`).join('; ') + '.' : ''}`, autor: usuario(), fecha: f.serverTimestamp(), recId, guia, guiaAdicional: true, ...(deMas.length ? { deMas } : {}) });   /* 4.345: bitácora de la OC */
        });
        if (yaRegistrada && !intentoPropio) return null;
        if (notificar) { paso('Enviando el aviso por correo…'); try { correo = await enviarCorreo(DESTINO_RECEPCION, armarCorreo({ ...oc, ...aplicadoLocal }, titulo, textoCorreo || texto, usuario())); } catch (e) { toast('Recepción guardada', 'No se pudo preparar el correo: ' + e.message, 'warning'); } }
        return correo;
    }

    /** Anula una recepción de mercadería (solo administradores): devuelve lo recibido a "por recibir" y retira del stock lo que ingresó.
     *  Se bloquea si ese stock ya se usó (acta de entrega u otro movimiento): primero hay que eliminar esas actas. */
    async function anularRecepcion(oc, recId, motivo, onPaso) {
        const f = fs(), paso = (t) => { if (onPaso) onPaso(t); };
        const rec = (oc.recepciones || []).find(r => r.recId === recId);
        if (!rec) throw new Error('No se encontró la recepción.');
        if (rec.anulada) throw new Error('Esa recepción ya estaba anulada.');
        paso('Leyendo el detalle de la recepción…');
        const evs = await f.getDocs(f.query(f.collection(db(), 'Seguimiento_OC', oc.id, 'Eventos'), f.where('recId', '==', recId)));
        let ev = null; evs.forEach(d => { if (!ev && d.data().tipo === 'RECEPCION') ev = d.data(); });
        if (!ev || !Array.isArray(ev.detalle) || !ev.detalle.length) throw new Error('Esta recepción es anterior al registro detallado: no se puede anular automáticamente.');
        const key = rec.columna, central = rec.bodega || ev.bodegaDestino || '', conStock = !!rec.ingresoAStock;
        const ocRef = f.doc(f.collection(db(), 'Seguimiento_OC'), oc.id);
        const grupos = new Map(), viejoDe = {};   /* id que quedó → id unido al que entró la recepción */
        if (conStock) {
            paso(`Buscando los productos en ${central}…`);
            /* 4.359: las búsquedas de todas las líneas a la vez; los errores y grupos, en el mismo orden */
            const refsAn = await Promise.all(ev.detalle.map(async d => {
                const nombre = String(d.insumoName || '').trim();
                const cod = String(((oc.lineas || [])[d.i] || {}).codigoMP || '').trim();
                let ref = d.idInsumo ? f.doc(f.collection(db(), 'Insumos'), d.idInsumo) : null;   /* v21.228: el mismo registro al que entró */
                if (ref && window.SAR_Fusion) { const v = await window.SAR_Fusion.seguir(d.idInsumo); if (v && v.id !== d.idInsumo) { viejoDe[v.id] = d.idInsumo; ref = f.doc(f.collection(db(), 'Insumos'), v.id); } }   /* recepción sobre una ficha unida después: se anula en la que quedó */
                if (!ref) { let mejor = -1; const s1 = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('name', '==', nombre), f.limit(10)));
                  s1.forEach(x => { const dx = x.data(), l = String(dx.location || '').trim(), p = (l === String(central).trim() ? 1e9 : 0) + num(dx.quantity); if ((l === String(central).trim() || !l) && p > mejor) { mejor = p; ref = f.doc(f.collection(db(), 'Insumos'), x.id); } }); }
                if (!ref && cod) { const s2 = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.where('codigoMP', '==', cod), f.limit(10))); s2.forEach(x => { const l = x.data().location; if (!ref && (l === central || !l)) ref = f.doc(f.collection(db(), 'Insumos'), x.id); }); }
                return ref;
            }));
            for (const [jd, d] of ev.detalle.entries()) {
                const nombre = String(d.insumoName || '').trim(), ref = refsAn[jd];
                if (!ref) throw new Error(`No se encontró "${nombre}" en ${central}.`);
                const g = grupos.get(ref.path) || { ref, nombre, quitar: [] };
                g.quitar.push(d); grupos.set(ref.path, g);
            }
        }
        paso('Revirtiendo el stock y las cantidades de la orden…');
        await f.runTransaction(db(), async (tx) => {
            const os = await tx.get(ocRef); if (!os.exists()) throw new Error('La orden ya no existe.');
            const fresca = os.data();
            const r0 = (fresca.recepciones || []).find(r => r.recId === recId); if (!r0 || r0.anulada) throw new Error('Esa recepción ya estaba anulada.');
            /* 4.359: fichas y actas se leen a la vez (antes, una tras otra) */
            const lecturas = await Promise.all([...grupos.values()].map(async g => [g, await tx.get(g.ref)]));
            /* v21.230: estado actual de las actas cuya deuda se cuadró al recibir (una anulada no vuelve a ser deuda) */
            const estadoActa = {}; await Promise.all([...new Set((Array.isArray(ev.cuadres) ? ev.cuadres : []).flatMap(c => (c.cubiertas || []).map(x => x.acta)).filter(x => x && x !== '(sin acta)'))].map(async a => { try { const sa = await tx.get(f.doc(f.collection(db(), 'Actas_Entrega'), a)); estadoActa[a] = sa.exists() ? (sa.data().estado || 'EMITIDA') : 'EMITIDA'; } catch (e) { estadoActa[a] = 'EMITIDA'; } }));
            const lineas = (fresca.lineas || []).map(l => ({ ...l, recibido: { ...(l.recibido || {}) }, ingresado: { ...(l.ingresado || {}) }, entregado: { ...(l.entregado || {}) } }));
            ev.detalle.forEach(d => {
                const k = d.columna || key, l = lineas[d.i]; if (!l) throw new Error('Una línea de la recepción ya no existe en la orden.');
                if (num(l.recibido[k]) < d.cantidad) throw new Error(`"${String(l.descripcion || '').slice(0, 40)}": lo recibido ya es menor a lo que se quiere anular.`);
                if (conStock && num(l.ingresado[k]) - d.cantidad < num(l.entregado[k])) throw new Error(`"${String(l.descripcion || '').slice(0, 40)}": ya se entregaron ${num(l.entregado[k])} u. con actas. Elimina esas actas antes de anular la recepción.`);
                l.recibido[k] = num(l.recibido[k]) - d.cantidad; if (conStock) l.ingresado[k] = Math.max(0, num(l.ingresado[k]) - d.cantidad);
            });
            const nuevas = [];
            lecturas.forEach(([g, snap]) => {
                if (!snap.exists()) throw new Error(`"${g.nombre}" ya no existe en el stock.`);
                const d = snap.data(); let lotes = (Array.isArray(d.batches) ? d.batches : []).map(b => ({ ...b }));
                if (!lotes.length && num(d.quantity) > 0) lotes = [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || 'N/A' }];
                /* v21.230: si al recibir se descontó lo adeudado, se deshace exacto: vuelven a los MISMOS lotes las unidades cuadradas
                   (de actas aún vigentes), vuelven a quedar como adeudadas, y luego se retira todo lo que entró con la recepción. */
                const cu = (Array.isArray(ev.cuadres) ? ev.cuadres : []).filter(c => c.idInsumo === g.ref.id || (viejoDe[g.ref.id] && c.idInsumo === viejoDe[g.ref.id]));
                const vigentes = cu.flatMap(c => (c.cubiertas || []).filter(x => (estadoActa[x.acta] || 'EMITIDA') === 'EMITIDA').map(x => ({ acta: x.acta, qty: num(x.qty) })));
                let porVolver = vigentes.reduce((t, x) => t + x.qty, 0); const cuad = porVolver;
                cu.flatMap(c => c.usados || []).forEach(u => { const k = Math.min(porVolver, num(u.used)); if (!(k > 0)) return; porVolver -= k;
                    const ex = lotes.find(b => b.batch === u.batch && (b.expirationDate || '') === (u.expirationDate || '')); if (ex) ex.quantity = num(ex.quantity) + k; else lotes.push({ batch: u.batch, quantity: k, expirationDate: u.expirationDate || '' }); });
                if (porVolver > 0) { const sl = lotes.find(b => b.batch === 'S/L'); if (sl) sl.quantity = num(sl.quantity) + porVolver; else lotes.push({ batch: 'S/L', quantity: porVolver, expirationDate: 'N/A' }); porVolver = 0; }
                g.quitar.forEach(q => {
                    let falta = q.cantidad;
                    const sacar = (b) => { const t = Math.min(falta, num(b.quantity)); b.quantity = num(b.quantity) - t; falta -= t; };
                    lotes.filter(b => b.batch === ((q.lote || '').trim().toUpperCase() || 'S/L') && (b.expirationDate || 'N/A') === (q.vence || 'N/A')).forEach(b => { if (falta > 0) sacar(b); });
                    if (falta > 0) lotes.filter(b => b.batch === 'S/L').forEach(b => { if (falta > 0) sacar(b); });
                    if (falta > 0) [...lotes].sort(typeof window.fefoCompare === 'function' ? window.fefoCompare : () => 0).reverse().forEach(b => { if (falta > 0) sacar(b); });
                    if (falta > 0) throw new Error(`"${g.nombre}": en la bodega ya no quedan ${q.cantidad} u. de esta recepción (se usaron en otros movimientos). Revisa o corrige esos movimientos primero.`);
                });
                lotes = lotes.filter(b => num(b.quantity) > 0);
                const total = lotes.reduce((t, b) => t + num(b.quantity), 0), prox = lotes[0];
                const devuelve = cuad > 0 ? { sobregiro: num(d.sobregiro) + cuad, sobregiroDetalle: (Array.isArray(d.sobregiroDetalle) ? d.sobregiroDetalle : []).concat(vigentes) } : {};
                nuevas.push([g, { quantity: total, batches: lotes, ...devuelve, isCritical: total <= (num(d.criticalLimit || d.stock_minimo) || 50), batch: prox ? prox.batch : '', expirationDate: prox ? prox.expirationDate : 'N/A', updatedAt: f.serverTimestamp() }, cuad]);
            });
            const incAnul = (fresca.incidencias || []).map(i => (i && i.resueltaAutomaticamente && i.resueltaConRecId === recId) ? { ...i, estado: 'ABIERTA', resolucion: '', resueltaPor: '', resueltaEn: '', resueltaAutomaticamente: false, resueltaConRecId: '' } : i);
            tx.update(ocRef, { lineas, ...(incAnul.length ? { incidencias: incAnul } : {}), recepciones: (fresca.recepciones || []).map(r => r.recId === recId ? { ...r, anulada: true, anuladaPor: usuario(), anuladaMotivo: motivo, anuladaFecha: hoyISO() } : r), actualizadoEn: f.serverTimestamp() });
            tx.set(f.doc(f.collection(db(), 'Seguimiento_OC', oc.id, 'Eventos')), { tipo: 'RECEPCION_ANULADA', texto: `Recepción ${recId} ANULADA (${r0.unidades} u.). Motivo: ${motivo}`, autor: usuario(), fecha: f.serverTimestamp(), recId, columna: key });
            nuevas.forEach(([g, cambios, cuadG]) => { const x = { cuad: num(cuadG) };
                tx.update(g.ref, cambios);
                if (x.cuad > 0) tx.set(f.doc(f.collection(db(), 'Historial_Movimientos')), { insumoName: g.nombre, item: g.nombre, quantity: x.cuad, delta: x.cuad, type: 'REVERSA_CUADRE', batch: 'MULTI-LOTE', document: ev.recId || '', idInsumoDestino: g.ref.id, user: usuario(), date: f.serverTimestamp(), observacion: `Anulación de ${ev.recId || 'la recepción'}: ${x.cuad} u. que se habían descontado de lo adeudado vuelven al stock y quedan otra vez como adeudadas.` });
                g.quitar.forEach(q => tx.set(f.doc(f.collection(db(), 'Historial_Movimientos')), { insumoName: g.nombre, item: g.nombre, quantity: q.cantidad, type: 'ANULACION_RECEPCION', delta: -num(q.cantidad), batch: (q.lote || '').trim().toUpperCase() || 'S/L', expirationDate: q.vence || 'N/A', origin: central, user: usuario(), date: f.serverTimestamp(), document: `${recId} · OC ${oc.numeroOC}`, observacion: `Recepción ${recId} anulada: ${motivo}`, ocId: oc.id, idInsumoOrigen: g.ref.id }));
            });
        });
    }

    /** Unidades pendientes de recibir por producto (solo columnas de SAR). Puro. */
    function pendientesDe(oc) {
        const out = [];
        columnasPropias(oc).forEach(c => (oc.lineas || []).forEach(l => {
            const p = num(l.dist && l.dist[c.key]), r = num(l.recibido && l.recibido[c.key]);
            if (p) out.push({ producto: l.descripcion, codigoMP: l.codigoMP || '', memo: c.memo, pedido: p, recibido: r, pendiente: Math.max(0, p - r), valorNeto: num(l.valorNeto) });
        }));
        return out;
    }
    function descargarPendientes(oc) {
        const filas = pendientesDe(oc).filter(x => x.pendiente > 0), celda = (v) => { const t = String(v == null ? '' : v); return /[;"\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
        const csv = [[`Pendientes de recibir · OC ${oc.numeroOC} · ${oc.proveedor || ''}`], [], ['Producto', 'Código MP', 'Memo', 'Pedido', 'Recibido', 'Pendiente', 'Neto pendiente']]
            .concat(filas.map(x => [x.producto, x.codigoMP, x.memo, x.pedido, x.recibido, x.pendiente, x.pendiente * x.valorNeto])).concat([[], ['Total unidades pendientes', '', '', '', '', filas.reduce((t, x) => t + x.pendiente, 0)]]);
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv.map(r => r.map(celda).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        a.download = `Pendientes_${oc.numeroOC}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }

    /** Accesos rápidos: "Ingresar orden de compra (PDF)" abre Seguimiento de OC y el ingreso desde PDF. */
    document.addEventListener('click', (e) => {
        const b = e.target.closest && e.target.closest('[data-oc-accion="pdf"]'); if (!b) return;
        const m = document.querySelector('.menu-item[data-target="view-seguimiento-oc"]'); if (m) m.click();
        let n = 0; const t = setInterval(() => { const x = document.getElementById('soc-pdf'); if (x) { clearInterval(t); x.click(); } else if (++n > 20) clearInterval(t); }, 250);
    });
    /** Crea una bodega desde la recepción (misma colección que la sección Bodegas). */
    function formNuevaBodega(alCrear) {
        const rol = String(document.body.dataset.userRole || '').toLowerCase();
        if (rol !== 'admin' && rol !== 'superadmin') { toast('Solo administradores', 'Pide a un administrador que cree la bodega.', 'warning'); return; }
        modal('Nueva bodega', `
            <label>Nombre de la bodega<input type="text" id="nb-n" placeholder="Ej. Bodega Insumos" autocomplete="off"></label>
            <label>Tipo<select id="nb-t"><option value="principal">Bodega principal</option><option value="transitoria">Bodega transitoria (stock de turno)</option><option value="satelite">Bodega satélite</option><option value="despacho">Farmacia / despacho</option><option value="externa">Centro externo</option></select></label>
            <label class="soc-toggle"><input type="checkbox" id="nb-e"> Usa estantes y ubicaciones (por ahora solo la bodega transitoria)</label>`, async (o) => {
            const nombre = o.querySelector('#nb-n').value.trim();
            if (!nombre) { toast('Falta el nombre', 'Escribe el nombre de la bodega.', 'warning'); return false; }
            const f = fs();
            const ya = await f.getDocs(f.collection(db(), 'Bodegas')); let existe = false; ya.forEach(d => { if (norm(d.data().name) === norm(nombre)) existe = true; });
            if (existe) { toast('Ya existe', 'Hay una bodega con ese nombre. Elígela en la lista.', 'warning'); return false; }
            await f.setDoc(f.doc(f.collection(db(), 'Bodegas')), { name: nombre, type: o.querySelector('#nb-t').value, managerId: '', capacityMetrics: '', prefijo: '', usaEstantes: o.querySelector('#nb-e').checked, isActive: true, createdAt: f.serverTimestamp() });
            toast('Bodega creada', `${nombre} ya aparece en Bodegas.`, 'success');
            alCrear(nombre);
        }, { ok: 'Crear bodega' });
    }
    /** Panel de avance dentro de la ventana de recepción: qué se está haciendo y cuándo terminó. */
    function progresoRecepcion(ov, inicial) {
        const P = window.SAR_Progreso.iniciar('Procesando…', inicial, ov);
        return { paso: P.paso, listo: (txt, sinInforme) => P.listo(txt, { informe: !sinInforme, ms: 60000, aviso: false }), error: () => P.error(), cerrar: () => P.cerrar ? P.cerrar() : P.error() };
    }
    async function formRecepcion(opc) {
        const adicional = !!(opc && opc.adicional), estadoOC = ocActual && ocActual.cerrada ? 'cerrada' : 'completa';   /* 4.345: otra guía con la orden cerrada o completa */
        // Copia de trabajo: si se agregan productos que el lector no leyó, solo se guardan al confirmar la recepción
        const oc0 = ocActual; const oc = { ...oc0, lineas: [...(oc0.lineas || [])] }; const baseN = oc0.lineas.length, extras = []; const cols = oc.columnas || [];
        let central = 'Bodega Central', nombresInv = [], bodegasLista = [], catalogo = new Map();
        cargarCatalogo().then(m => { catalogo = m; const lv = ov && ov.querySelector('#r-lineas'); if (lv) lv.querySelectorAll('tr[data-i] .r-n').forEach(inp => { const c = catalogo.get(catId(oc.lineas[+inp.closest('tr').dataset.i] || {})); if (c && c.insumoName && inp.value === (oc.lineas[+inp.closest('tr').dataset.i] || {}).descripcion) inp.value = c.insumoName; }); const dl = ov && ov.querySelector('#r-inv'); if (dl) dl.innerHTML = nombresAuto().map(n => `<option value="${esc(n)}">`).join(''); }).catch(() => {});
        const nombresAuto = () => [...new Set([...nombresInv, ...[...catalogo.values()].map(c => c.insumoName).filter(Boolean)])];
        const cargaNombres = async () => { try { const ins = await fs().getDocs(fs().query(fs().collection(db(), 'Insumos'), fs().where('location', '==', central), fs().limit(1500))); const set = new Set(); ins.forEach(d => { if (d.data().name) set.add(d.data().name); }); nombresInv = [...set].sort((a, b) => a.localeCompare(b, 'es')); } catch (e) { nombresInv = []; } };
        const propia = (key) => { const c = cols.find(x => x.key === key); return !!c && esCentroPropio(c); };
        const cargaInv = (async () => {
            try {
                const bs = await fs().getDocs(fs().collection(db(), 'Bodegas')); bs.forEach(d => { const b = d.data(); if (b.name && b.isActive !== false) bodegasLista.push(b.name); if (/central/i.test(String(b.name || '')) && b.isActive !== false) central = b.name; });
            } catch (e) { /* sin lista de bodegas: queda la central */ }
            await cargaNombres();
        })();
        let docLeido = null;
        const ov = modal(adicional ? 'Recibir otra guía' : 'Recibir mercadería', `${adicional ? `<div class="r-aviso r-aviso--warning"><b>${esc('La orden está ' + estadoOC + '.')}</b> ${esc('Registra la nueva guía de despacho: lo que llegue entra al stock con su recepción conforme y la orden sigue ' + estadoOC + '. Si supera lo pedido, queda marcado como recibido de más.')}</div>` : ''}
            <div class="r-mcs"${cols.length === 1 ? ' hidden' : ''}><div class="r-mcs-h"><span class="r-mcs-t">¿Qué memos se recibieron? <small>Marca los que llegan juntos: una sola recepción, una sola guía.</small></span>${cols.length > 1 ? `<label class="r-mc-todos"><input type="checkbox" id="r-mc-todos"> Todos</label>` : ''}</div><div class="r-mcs-g">${cols.map((c, n) => `<label class="r-mc-f"><input type="checkbox" class="r-mc" data-key="${esc(c.key)}"${n === 0 ? ' checked' : ''}><span class="r-mc-tx"><b>${esc(c.centro)} · memo ${esc(c.memo)}</b>${c.cdp ? `<small>CDP ${esc(c.cdp)}</small>` : ''}</span></label>`).join('')}</div></div>
            <div hidden><select id="r-col">${cols.map(c => `<option value="${esc(c.key)}">${esc(c.centro)} · memo ${esc(c.memo)}${c.cdp ? ' · CDP ' + esc(c.cdp) : ''}</option>`).join('')}</select></div>
            <div class="rc-docs-cab"><b>Guías de despacho</b><small>Si los productos llegaron en varias guías, agrega una por cada guía con su foto o PDF (opcional: queda guardada en la orden y se leen lote y vencimiento).</small></div>
            <div id="r-guias">${filaGuiaR()}</div>
            <button type="button" class="btn btn-outline btn-sm rc-doc-add" id="r-guia-add"><i class="ph-bold ph-plus"></i> Agregar otra guía</button>
            <div class="soc-fila"><label>Fecha<input type="date" id="r-fecha" value="${hoyISO()}"></label></div>
            <div id="r-doc" class="r-doc" hidden></div>
            <div class="soc-barra-rec"><button type="button" class="btn btn-outline btn-sm" id="r-total"><i class="ph-bold ph-checks"></i> Marcar todo recibido</button><button type="button" class="btn btn-outline btn-sm" id="r-nada">Limpiar</button><span id="r-resumen" class="soc-resumen-rec"></span></div>
            <div id="r-lineas"></div>
            <div class="r-extra"><button type="button" class="btn btn-outline btn-sm" id="r-add"><i class="ph-bold ph-plus"></i> Agregar producto</button>
              <div id="r-add-f" class="r-add-f" hidden><small>Agrega el producto y recíbelo como cualquier otro (lote y vencimiento los puedes completar ahora o después).</small>
                <div class="soc-fila"><label>Producto (descripción)<input type="text" id="ra-n" autocomplete="off" placeholder="Escribe una o más letras para ver sugerencias"></label><label>ID Mercado Público (opcional)<input type="text" id="ra-c" inputmode="numeric" autocomplete="off"></label></div>
                <div class="soc-fila"><label>Pedido según el documento<input type="number" id="ra-p" min="1" placeholder="Opcional: si no lo sabes, igual a lo que llega"></label><label>Llega ahora<input type="number" id="ra-q" min="0" value="0"></label></div>
                <button type="button" class="btn btn-primary btn-sm" id="ra-ok">Agregar a la lista</button></div></div>
            <label class="soc-toggle"><input type="checkbox" id="r-lv"> Anotar lote y vencimiento ahora (también se puede hacer después)</label>
            <label>Bodega de destino<span class="r-dest-fila"><select id="r-dest"><option>${esc(central)}</option></select><button type="button" class="btn btn-outline btn-sm" id="r-nueva-b" data-solo-admin>+ Nueva bodega</button></span></label>
            <div id="r-dest-recep-aviso" hidden></div>
            <label class="soc-toggle" id="r-stock-w"><input type="checkbox" id="r-stock" checked> Ingresar lo recibido al stock de ${esc(central)} (así se descuenta al entregarlo por acta)</label>
            <label class="soc-toggle"><input type="checkbox" id="r-renombrar-oc" checked> Si cambio «Producto en inventario», corregir también el nombre en esta orden y en la Recepción Conforme</label>
            <label>Observación (opcional)<input type="text" id="r-obs" maxlength="300"></label>
            <label class="soc-toggle"><input type="checkbox" id="r-correo" checked> Avisar por correo a la lista</label>
            <div id="r-aviso" class="r-aviso" hidden></div>
            <datalist id="r-inv">${nombresAuto().map(n => `<option value="${esc(n)}">`).join('')}</datalist>`,
            async (o) => {
                // Los avisos también se escriben dentro de la ventana (los toasts podían quedar tapados por ella)
                const toast = (t, m, tipo) => { window.showToast && window.showToast(t, m, tipo || 'info'); if (tipo === 'warning' || tipo === 'error') { const b = o.querySelector('#r-aviso'); if (b) { b.hidden = false; b.className = 'r-aviso r-aviso--' + tipo; b.innerHTML = `<b>${esc(t)}</b> ${esc(m)}`; b.scrollIntoView({ block: 'center', behavior: 'smooth' }); } } };
                const q = (s) => o.querySelector(s), ingresaStock = q('#r-stock').checked; central = q('#r-dest').value || central;
                const keysS = keysSel(), porKey = new Map(keysS.map(k => [k, { det: [], incidencias: [] }]));
                const renombrarOC = !!(q('#r-renombrar-oc') && q('#r-renombrar-oc').checked);
                const renombres = { ...renombresManual };
                o.querySelectorAll('tr[data-i]').forEach(tr => {
                    const k = tr.dataset.k || keysS[0], g = porKey.get(k) || porKey.get(keysS[0]); if (!g) return;
                    const v = num(tr.querySelector('.r-c').value), tipo = tr.querySelector('.r-t').value, i = Number(tr.dataset.i);
                    const inpNom = tr.querySelector('.r-n'), nomEdit = inpNom ? inpNom.value.trim() : '';
                    const nomBase = String((oc.lineas[i] && oc.lineas[i].descripcion) || '').trim();
                    if (renombrarOC && nomEdit && nomEdit !== nomBase) renombres[i] = nomEdit;
                    if (v > 0) { const venc = tr.querySelector('.r-v'); g.det.push({ i, columna: k, cantidad: v, lote: tr.querySelector('.r-l') ? tr.querySelector('.r-l').value : '', vence: venc && venc.value ? venc.value : '', cajas: tr.querySelector('.r-cj') ? Math.max(0, Math.floor(num(tr.querySelector('.r-cj').value))) : 0, insumoName: nomEdit }); }
                    if (tipo) g.incidencias.push({ producto: renombres[i] || oc.lineas[i].descripcion, tipo, detalle: tr.querySelector('.r-td').value.trim(), lineaIdx: i });
                });
                Object.entries(renombres).forEach(([idxStr, nuevo]) => { const l = oc.lineas[Number(idxStr)]; if (l && nuevo) { if (!l.descripcionOriginal) l.descripcionOriginal = l.descripcion; l.descripcion = nuevo; l.insumoName = nuevo; } });
                const activos = keysS.filter(k => porKey.get(k).det.length || porKey.get(k).incidencias.length);
                if (!activos.length) { toast('Sin datos', 'Indica una cantidad recibida o una incidencia.', 'warning'); return false; }
                const allDet = activos.flatMap(k => porKey.get(k).det);
                const allInc = activos.flatMap(k => porKey.get(k).incidencias);
                // Producto agregado sin pedido: lo que se digita en "Llega ahora" pasa a ser su pedido; si no se digita nada, hay que quitarlo o indicar las unidades
                const key0 = keysS[0];
                const sinU = extras.find(l => !num(l.dist && l.dist[key0]) && !allDet.some(d => oc.lineas[d.i] === l));
                if (sinU) { toast('Falta la cantidad', `Indica en "Llega ahora" cuántas unidades llegan de "${String(sinU.descripcion).slice(0, 40)}".`, 'warning'); return false; }
                activos.forEach(k => porKey.get(k).det.forEach(d => { const l = oc.lineas[d.i]; if (l && l.agregada && !num(l.dist && l.dist[k])) l.dist = { ...(l.dist || {}), [k]: d.cantidad }; }));
                for (const k of activos) {
                    const mal = porKey.get(k).det.find(d => !Number.isInteger(d.cantidad) || !adicional && d.cantidad > Math.max(0, num(oc.lineas[d.i].dist && oc.lineas[d.i].dist[k]) - num(oc.lineas[d.i].recibido && oc.lineas[d.i].recibido[k])));
                    if (mal) { toast('Cantidad no válida', `"${String(oc.lineas[mal.i].descripcion).slice(0, 40)}": indica un número entero que no supere lo pendiente.`, 'warning'); return false; }
                }
                if (adicional) allDet.forEach(d => { const k = d.columna || activos[0], l = oc.lineas[d.i]; d.deMas = Math.max(0, d.cantidad - Math.max(0, num(l.dist && l.dist[k]) - num(l.recibido && l.recibido[k]))); });
                const vencida = allDet.find(d => d.vence && d.vence < hoyISO());
                if (vencida) { toast('Vencimiento pasado', `"${String(oc.lineas[vencida.i].descripcion).slice(0, 40)}" tiene un vencimiento anterior a hoy. Revisa la fecha.`, 'warning'); return false; }
                const filasG = [...o.querySelectorAll('#r-guias .rc-doc')].map(r => ({ n: r.querySelector('.r-gn').value.trim(), file: (r.querySelector('.r-gf').files || [])[0] || null }));
                const guiasN = [...new Set(filasG.map(x => x.n).filter(Boolean))];   /* v21.226: varias guías en una misma recepción */
                const guia = guiasN.join(' / '), fecha = q('#r-fecha').value || hoyISO(), obs = q('#r-obs').value.trim();
                if (ingresaStock && allDet.some(d => !d.insumoName)) { toast('Falta el producto', 'Indica el producto del inventario de cada línea que recibes.', 'warning'); return false; }
                const avisos = [], conoce = new Set(nombresInv.map(norm));
                if (ingresaStock) {
                    const nuevos = allDet.filter(d => !conoce.has(norm(d.insumoName))).map(d => d.insumoName);
                    if (nuevos.length) avisos.push(`${nuevos.length} producto(s) no existen en el inventario y se crearían como nuevos: ${nuevos.slice(0, 3).join(', ')}${nuevos.length > 3 ? '…' : ''}`);
                }
                const yaGuias = new Set(eventos.filter(e => e.tipo === 'RECEPCION').flatMap(e => String(e.guia || '').split(/\s*[\/,;]\s*/).map(x => x.trim()).filter(Boolean)));
                if (adicional && !guiasN.length) { toast('Falta el N° de guía', 'Escribe el número de la guía de despacho que llegó: queda asociada a la orden.', 'warning'); return false; }
                const repetidas = guiasN.filter(n => yaGuias.has(n));
                if (adicional && repetidas.length) { toast('Guía ya registrada', `La guía N° ${repetidas.join(', ')} ya se recibió en esta orden: no se vuelve a sumar al stock.`, 'warning'); return false; }
                if (repetidas.length) avisos.push(`${repetidas.length === 1 ? 'la guía N° ' + repetidas[0] + ' ya se registró' : 'las guías N° ' + repetidas.join(', ') + ' ya se registraron'} en esta orden`);
                if (filasG.filter(x => x.n).length !== guiasN.length) avisos.push('hay un N° de guía repetido en esta recepción');
                const firma = avisos.join('|');
                if (avisos.length && o.dataset.aviso !== firma) { o.dataset.aviso = firma; toast('Revisa antes de guardar', avisos.join('. ') + '. Si es correcto, pulsa Guardar recepción otra vez.', 'warning'); return false; }
                const nRec0 = eventos.filter(e => e.tipo === 'RECEPCION').length, hora = new Date().toTimeString().slice(0, 5), base = `REC-${String(oc.numeroOC).replace(/[^A-Za-z0-9-]+/g, '')}`;
                const idDe = (n) => `${base}-${String(nRec0 + 1 + n).padStart(2, '0')}`;
                const textoDe = (k, recId) => { const col = cols.find(c => c.key === k) || {}, g = porKey.get(k), det = g.det, incidencias = g.incidencias; const etqCol = [col.centro || 'SAR', col.memo ? 'memo ' + col.memo : '', col.cdp ? 'CDP ' + col.cdp : ''].filter(Boolean).join(' · '); return `${recId} · Recepción en ${etqCol} el ${fmtFecha(fecha)} a las ${hora}${guia ? ' · guía N° ' + guia : ''}:\n` +
                    (det.length ? det.map(d => `- ${oc.lineas[d.i].descripcion}${oc.lineas[d.i].agregada ? ' (agregado en la recepción)' : ''}: ${d.cantidad} un.${d.lote ? ' · lote ' + d.lote : ''}${d.vence ? ' · vence ' + fmtFecha(d.vence) : ''}`).join('\n') : '- (sin unidades recibidas)') +
                    (incidencias.length ? '\nINCIDENCIAS:\n' + incidencias.map(n => `- ${n.producto}: ${INCIDENCIAS[n.tipo]}${n.detalle ? ' — ' + n.detalle : ''}`).join('\n') : '') + (obs ? '\nObs.: ' + obs : '') + (ingresaStock ? `\nIngresado al stock de ${central}.` : ''); };
                const textoUnificado = (recId) => activos.map(k => textoDe(k, recId)).join('\n\n');
                /* v21.252: varios memos que llegan en la misma guía se registran en UNA SOLA recepción (un solo REC- y una sola Recepción Conforme). */
                const fGuiasN = filasG.filter(x => x.file).length, unidadesOff = allDet.reduce((t, d) => t + d.cantidad, 0);
                const tituloRec = (allInc.length ? 'Recepción con incidencias' : 'Recepción') + (activos.length > 1 ? ` unificada (${activos.length} memos)` : ` en ${(cols.find(c => c.key === activos[0]) || {}).centro || 'SAR'}`);
                if (adicional && window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) { toast('Sin internet', 'La guía adicional de una orden cerrada se registra con conexión. Inténtalo cuando vuelva internet.', 'warning'); return false; }
                if (window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) {
                    if (window.SAR_Cola.pendientes().some(x => x.tipo === 'recepcion-oc' && x.datos && x.datos.ocId === oc.id)) { toast('Ya hay una recepción en cola', `La OC ${oc.numeroOC} tiene una recepción esperando internet: recibe lo demás cuando se aplique, para no sumar dos veces.`, 'warning'); return false; }
                    const recP = window.SAR_Folio ? window.SAR_Folio.provisional('REC') : 'REC-P-' + Date.now().toString(36);
                    window.SAR_Cola.encolar({ tipo: 'recepcion-oc', titulo: `Recepción ${recP} · OC ${oc.numeroOC} · ${unidadesOff} u.`, datos: { ocId: oc.id, unificada: true, recP, key: activos[0], columnas: activos, det: allDet.map(d => ({ ...d })), incidencias: allInc, renombres, textoBase: textoUnificado('§REC§'), provDoc: (docLeido && docLeido.empresa) || '', extras, baseN, hora, guia, fecha, obs, notificar: q('#r-correo').checked, ingresaStock, central, titulo: tituloRec, en: new Date().toISOString() } });
                    toast('Sin internet: recepción en cola', `OC ${oc.numeroOC}: ${unidadesOff} u.${ingresaStock ? ' entrarán a ' + central : ''} apenas vuelva la conexión (mantén el Visor abierto).${fGuiasN ? ' Las guías escaneadas adjúntalas después desde la orden.' : ''}`, 'info');
                    return;
                }
                const firmaRec = activos.join('|'); if (!o._recId || o._recFirma !== firmaRec) { o._recId = window.SAR_Folio ? await window.SAR_Folio.siguiente('REC') : idDe(0); o._recFirma = firmaRec; }   /* v21.252: un solo folio REC para todos los memos recibidos juntos */
                const recId = o._recId, unidades = allDet.reduce((t, d) => t + d.cantidad, 0);
                const textoFinal = textoUnificado(recId);
                const prog = progresoRecepcion(o, ['Validando la recepción…']);
                let recNueva = null;
                try {
                const fGuias = filasG.filter(x => x.file);
                await recepcionConStock(oc, { provDoc: (docLeido && docLeido.empresa) || '', extras, baseN, onPaso: prog.paso, recId, hora, key: activos[0], columnas: activos, det: allDet, incidencias: allInc, renombres, guia, fecha, obs, notificar: q('#r-correo').checked, ingresaStock, central, texto: textoFinal, titulo: tituloRec, textoCorreo: textoFinal, adicional, interactivo: true });
                if (ingresaStock) await aprenderNombres(oc, allDet);
                else { const ex = extras.map(l => ({ i: oc.lineas.indexOf(l), insumoName: l.descripcion })).filter(d => d.i >= 0); if (ex.length) await aprenderNombres(oc, ex); }
                recNueva = { recId, fecha, hora, guia: guia || '', columna: activos[0], ...(activos.length > 1 ? { columnas: activos } : {}), unidades, usuario: usuario(), ingresoAStock: !!ingresaStock, bodega: ingresaStock ? central : '', detalle: allDet.map(d => ({ descripcion: renombres[d.i] || oc.lineas[d.i].descripcion, cantidad: d.cantidad, ...(d.columna ? { columna: d.columna } : {}) })) };
                oc.lineas = aplicarRecepcion(oc, activos[0], allDet, [], null, ingresaStock, renombres).lineas;
                for (const [n, x] of fGuias.entries()) { prog.paso(fGuias.length > 1 ? `Guardando la guía ${n + 1} de ${fGuias.length} en la orden…` : 'Guardando la guía en la orden…'); await guardarFile(oc.id, x.file, 'Guía de despacho' + (x.n ? ' N° ' + x.n : '') + ' · ' + recId); }
                } catch (err) { prog.error(err); throw err; }
                prog.listo(`Listo: ${recId} · ${unidades} unidades${ingresaStock ? ` en ${central}` : ''}. Quedó registrada en Auditoría y en los informes contable y disponible.`);
                await new Promise(r => setTimeout(r, 1400));
                try {
                    const ocDoc = { ...oc, recepciones: [...(oc.recepciones || []), recNueva] };
                    if (window.SAR_Bultos && ingresaStock) window.SAR_Bultos.desdeRecepcion({ rec: recId, lineas: allDet.map(d => ({ nombre: d.insumoName || oc.lineas[d.i].descripcion, codigoMP: oc.lineas[d.i].codigoMP || '', total: d.cantidad, cajas: d.cajas || 0, lote: d.lote || 'S/L', vence: d.vence || '', bodega: central, proveedor: oc.proveedor || '', oc: oc.numeroOC || '', rec: recId, fechaRecepcion: fecha || hoyISO() })) });   // v21.208: una etiqueta por caja contada al recibir
                    if (window.SAR_RecepConf && recNueva) setTimeout(() => window.SAR_RecepConf.ofrecer({ oc: ocDoc, rec: recNueva, toast, usuario: usuario(), guardarArchivo, eliminarCategoria: eliminarArchivosCategoria }), 300);
                } catch (e) { /* los documentos se pueden descargar después desde la lista de recepciones */ }
                const quedan = pendientesDe(oc).reduce((t, x) => t + x.pendiente, 0);
                if (adicional) {   /* 4.345 */
                    const deMas = allDet.filter(d => d.deMas > 0);
                    toast(`Guía N° ${guia} recibida`, `La orden sigue ${estadoOC}. Quedó en su bitácora.`, 'success');
                    if (deMas.length) toast('Recibido de más', deMas.map(d => `${String(oc.lineas[d.i].descripcion).slice(0, 40)}: +${d.deMas} u. sobre lo pedido`).join(' · ') + '. Queda como discrepancia en la orden.', 'warning');
                } else if (quedan > 0) toast('Recepción parcial', `Quedan ${quedan} unidades por recibir de esta orden. Las verás en "Pendiente de recibir" de la orden y en la campana.`, 'info');
                else toast('Orden completa', 'Ya se recibió todo lo pedido para SAR en esta orden.', 'success');
                if (window.SAR_Pendientes && window.SAR_Pendientes.refrescar) window.SAR_Pendientes.refrescar();
                if (ingresaStock && typeof window.loadFirstPage === 'function') window.loadFirstPage();   // Existencias al día
                toast('Recepción cargada', ingresaStock ? `${recId}: ${unidades} unidades ingresadas a ${central}. Registrada en los informes contable y disponible (Auditoría). Entrégalas a los centros desde Actas de entrega.` : `${recId}: se actualizó lo recibido.`, 'success');
            }, { ancho: true, ok: 'Guardar recepción' });
        const renombresManual = {};
        const borradoresNom = {}, borr = {};   /* lo ya escrito en cada fila (producto + memo): dibujar de nuevo la tabla no puede borrarlo */
        const CAMPOS = ['r-c', 'r-cj', 'r-t', 'r-td', 'r-l', 'r-v'], idFila = tr => tr.dataset.i + '|' + tr.dataset.k;
        const keysSel = () => { const k = [...ov.querySelectorAll('.r-mc')].filter(c => c.checked).map(c => c.dataset.key); return k.length ? k : [cols[0].key]; };
        const sincronizarMemo = () => { const sel = ov.querySelector('#r-col'); if (sel) sel.value = keysSel()[0]; const t = ov.querySelector('#r-mc-todos'); if (t) t.checked = [...ov.querySelectorAll('.r-mc')].every(c => c.checked); };
        const fuenteSugerirInv = () => [
            ...nombresInv.map(n => ({ nombre: n, codigo: '', nota: 'inventario' })),
            ...[...catalogo.values()].map(c => ({ nombre: String(c.insumoName || c.descripcion || '').toUpperCase(), codigo: c.codigoMP ? String(c.codigoMP) : '', nota: 'catálogo' })).filter(x => x.nombre)
        ];
        const pintar = () => {
            // Preservar nombres ya editados si el usuario activa Lote/Vence o agrega un producto
            ov.querySelectorAll('tr[data-i] .r-n').forEach(inp => { const tr = inp.closest('tr'); if (tr && inp.value.trim()) borradoresNom[tr.dataset.i] = inp.value; });
            ov.querySelectorAll('#r-lineas tr[data-i]').forEach(tr => { const b = borr[idFila(tr)] = borr[idFila(tr)] || {}; CAMPOS.forEach(c => { const e = tr.querySelector('.' + c); if (e) b[c] = e.value; }); });
            const keys = keysSel(), st = ov.querySelector('#r-stock').checked, lv = ov.querySelector('#r-lv').checked;
            ov.querySelector('#r-lineas').innerHTML = '<div class="soc-tabla"><table><thead><tr><th>Producto</th><th>Pedido</th><th>Recibido</th><th>Pendiente</th><th>Llega ahora</th>' + (st ? '<th>Producto en inventario</th>' + (lv ? '<th>Lote</th><th>Vence</th>' : '') + '<th title="Cuántas cajas o bultos llegaron de este producto: se imprime una etiqueta por caja">Cajas</th>' : '') + '<th>Incidencia</th></tr></thead><tbody>' +
                keys.map((key, kn) => (keys.length > 1 ? `<tr class="r-mh"><td colspan="9">${esc((cols.find(c => c.key === key) || {}).centro || '')} · memo ${esc((cols.find(c => c.key === key) || {}).memo || '')}${(cols.find(c => c.key === key) || {}).cdp ? ' · CDP ' + esc(cols.find(c => c.key === key).cdp) : ''}</td></tr>` : '') + oc.lineas.map((l, i) => { const p = num(l.dist && l.dist[key]), ya = num(l.recibido && l.recibido[key]), pe = Math.max(0, p - ya); const descVis = renombresManual[i] || l.descripcion; const valInv = borradoresNom[i] != null ? borradoresNom[i] : (renombresManual[i] || l.insumoName || ((catalogo.get(catId(l)) || {}).insumoName) || l.descripcion); return (p || (l.agregada && kn === 0)) ? `<tr data-i="${i}" data-k="${esc(key)}" data-pe="${pe}"${l.agregada && !p ? ' data-nuevo="1"' : ''}><td class="r-prod" data-l="Producto">${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(descVis, { codigo: l.codigoMP, candidata: true }) : ''}<span class="r-prod-txt">${esc(descVis)}</span><button type="button" class="btn btn-outline btn-sm r-prod-edit" title="Editar o corregir el nombre de este producto" aria-label="Editar nombre">✎</button>${l.codigoMP ? `<small class="soc-id">ID ${esc(l.codigoMP)}</small>` : ''}</td><td data-l="Pedido">${p}</td><td data-l="Recibido">${ya}</td><td data-l="Pendiente"><strong>${pe}</strong></td><td class="r-celda" data-l="Llega ahora"><input type="number" min="0"${adicional ? '' : ` max="${pe}"`} class="r-c" value="" aria-label="Unidades que llegaron"><button type="button" class="btn btn-outline btn-sm r-ok" title="Llegó completo"${pe ? '' : ' disabled'}>✔ ${pe || 'listo'}</button></td>` +
                    (st ? `<td data-l="Producto en inventario"><input class="r-n" list="r-inv" aria-label="Producto en inventario" title="${esc(valInv)}" value="${esc(valInv)}" placeholder="Escribe para buscar o corregir el nombre…"></td>` + (lv ? `<td data-l="Lote"><input class="r-l" aria-label="Lote" placeholder="S/L"></td><td data-l="Vence"><input type="date" class="r-v" aria-label="Fecha de vencimiento"></td>` : '') + `<td data-l="Cajas"><input type="number" min="0" class="r-cj" inputmode="numeric" aria-label="Cajas o bultos recibidos" placeholder="${(window.SAR_Bultos && window.SAR_Bultos.sugerirPorCaja(descVis)) ? '≈' + Math.max(1, Math.ceil(pe / window.SAR_Bultos.sugerirPorCaja(descVis))) : 'N°'}" title="Cuenta las cajas físicas: se imprime una etiqueta por caja"></td>` : '') +
                    `<td data-l="Incidencia"><select class="r-t" aria-label="Incidencia"><option value="">Sin incidencia</option>${Object.entries(INCIDENCIAS).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select><input class="r-td" aria-label="Detalle de la incidencia" placeholder="Detalle"></td></tr>` : ''; }).join('')).join('') + '</tbody></table></div>';
            ov.querySelectorAll('#r-lineas tr[data-i]').forEach(tr => { const b = borr[idFila(tr)]; if (b) CAMPOS.forEach(c => { const e = tr.querySelector('.' + c); if (e && b[c]) e.value = b[c]; }); });
            if (window.SAR_Sugerir) {
                ov.querySelectorAll('tr[data-i] .r-n').forEach(inp => {
                    window.SAR_Sugerir.enlazar(inp, fuenteSugerirInv, (x) => {
                        const tr = inp.closest('tr');
                        inp.value = x.nombre;
                        inp.title = x.nombre;
                        if (tr) {
                            borradoresNom[tr.dataset.i] = x.nombre;
                            if (ov.querySelector('#r-renombrar-oc') && ov.querySelector('#r-renombrar-oc').checked) {
                                const sp = tr.querySelector('.r-prod-txt');
                                if (sp) sp.textContent = x.nombre;
                            }
                        }
                    });
                });
            }
        };
        ov.querySelector('#r-add').addEventListener('click', () => { const f = ov.querySelector('#r-add-f'); f.hidden = !f.hidden; if (!f.hidden) ov.querySelector('#ra-n').focus(); });
        if (window.SAR_Sugerir) window.SAR_Sugerir.enlazar(ov.querySelector('#ra-n'), () => [...nombresInv.map(n => ({ nombre: n, codigo: '', nota: 'inventario' })), ...[...catalogo.values()].map(c => ({ nombre: String(c.descripcion || c.insumoName || '').toUpperCase(), codigo: c.codigoMP ? String(c.codigoMP) : '', nota: 'catálogo' })).filter(x => x.nombre)], (x) => { const c = ov.querySelector('#ra-c'); if (c && x.codigo && !c.value) c.value = x.codigo; });
        ov.querySelector('#ra-ok').addEventListener('click', () => {
            const nombre = ov.querySelector('#ra-n').value.trim().toUpperCase(), cod = ov.querySelector('#ra-c').value.replace(/\D/g, ''), q = Math.floor(num(ov.querySelector('#ra-q').value));
            const ped = Math.floor(num(ov.querySelector('#ra-p').value)) || q;
            if (!nombre) { toast('Falta el producto', 'Escribe el nombre del producto.', 'warning'); return; }
            if (q > ped) { toast('Cantidad no válida', 'Lo que llega ahora no puede superar el pedido.', 'warning'); return; }
            const key = ov.querySelector('#r-col').value;
            const l = { descripcion: nombre, codigoMP: cod, licitacion: '', valorNeto: 0, dist: ped > 0 ? { [key]: ped } : {}, recibido: {}, ingresado: {}, entregado: {}, agregada: true };
            oc.lineas.push(l); extras.push(l); pintar();
            const tr = ov.querySelector(`tr[data-i="${oc.lineas.length - 1}"]`); if (tr && q > 0) tr.querySelector('.r-c').value = q;
            ov.querySelector('#r-add-f').hidden = true; if (tr) { tr.scrollIntoView({ block: 'center' }); const c = tr.querySelector('.r-c'); if (c && !c.value) c.focus(); }
            ['#ra-n', '#ra-c', '#ra-p'].forEach(i => { ov.querySelector(i).value = ''; }); ov.querySelector('#ra-q').value = '0'; resumen();
            toast('Producto agregado', `${nombre} quedó en la lista de esta recepción. Digita en “Llega ahora” las unidades que vienen y completa lote y vencimiento si corresponde.`, 'success');
        });
        const resumen = () => {
            let pe = 0, lleg = 0, sobra = 0; ov.querySelectorAll('tr[data-i]').forEach(tr => { const v = num(tr.querySelector('.r-c').value); pe += num(tr.dataset.pe); lleg += Math.min(num(tr.dataset.pe), v); if (!tr.dataset.nuevo) { sobra += Math.max(0, v - num(tr.dataset.pe)); tr.classList.toggle('r-sobra', v > num(tr.dataset.pe)); } });
            const el = ov.querySelector('#r-resumen'); if (el) el.innerHTML = `Pendiente: <b>${pe}</b> un. · llegan ahora: <b>${lleg}</b> · quedarían pendientes: <b>${Math.max(0, pe - lleg)}</b>${sobra ? ` · <span class="cierre-error">${sobra} de más</span>` : ''}`;
        };
        ov.addEventListener('input', (e) => {
            if (e.target.classList && e.target.classList.contains('r-c')) resumen();
            if (e.target.classList && e.target.classList.contains('r-n')) {
                const tr = e.target.closest('tr');
                e.target.title = e.target.value;
                if (tr) {
                    borradoresNom[tr.dataset.i] = e.target.value;
                    if (ov.querySelector('#r-renombrar-oc') && ov.querySelector('#r-renombrar-oc').checked && e.target.value.trim()) {
                        const sp = tr.querySelector('.r-prod-txt');
                        if (sp) sp.textContent = e.target.value.trim();
                    }
                }
            }
        });
        ov.addEventListener('click', (e) => {
            const ed = e.target.closest('.r-prod-edit');
            if (ed) {
                const tr = ed.closest('tr'), idx = Number(tr.dataset.i), cur = renombresManual[idx] || (oc.lineas[idx] && oc.lineas[idx].descripcion) || '';
                const inpN = tr.querySelector('.r-n');
                if (inpN) { inpN.focus(); inpN.select(); return; }
                const nv = window.prompt('Corregir nombre del producto en la orden:', cur);
                if (nv && nv.trim()) {
                    renombresManual[idx] = nv.trim();
                    borradoresNom[idx] = nv.trim();
                    const sp = tr.querySelector('.r-prod-txt');
                    if (sp) sp.textContent = nv.trim();
                }
                return;
            }
            const ok = e.target.closest('.r-ok'); if (ok) { const tr = ok.closest('tr'); const c = tr.querySelector('.r-c'); c.value = c.value && num(c.value) === num(tr.dataset.pe) ? '' : tr.dataset.pe; resumen(); }
            if (e.target.closest('#r-total')) { ov.querySelectorAll('tr[data-i]').forEach(tr => { if (num(tr.dataset.pe)) tr.querySelector('.r-c').value = tr.dataset.pe; }); resumen(); }
            if (e.target.closest('#r-nada')) { ov.querySelectorAll('.r-c').forEach(i => { i.value = ''; }); resumen(); }
        });
        const cajaG = ov.querySelector('#r-guias'), quitarG = () => { const n = cajaG.querySelectorAll('.rc-doc').length; cajaG.querySelectorAll('.rc-dq').forEach(b => { b.hidden = n < 2; }); };
        ov.querySelector('#r-guia-add').addEventListener('click', () => { if (cajaG.querySelectorAll('.rc-doc').length >= 12) { toast('Máximo 12', 'Una recepción admite hasta 12 guías.', 'warning'); return; } cajaG.insertAdjacentHTML('beforeend', filaGuiaR()); quitarG(); const u = cajaG.lastElementChild.querySelector('.r-gn'); if (u) u.focus(); });
        cajaG.addEventListener('click', (e) => { const b = e.target.closest('.rc-dq'); if (b) { b.closest('.rc-doc').remove(); quitarG(); } }); quitarG();
        cajaG.addEventListener('change', async (e) => {
            if (!e.target.classList || !e.target.classList.contains('r-gf')) return;
            const filaG = e.target.closest('.rc-doc');
            const file = (e.target.files || [])[0], box = ov.querySelector('#r-doc'); docLeido = null; if (!file) { box.hidden = true; return; }
            const G = window.SAR_GuiaLector; if (!G) return;
            box.hidden = false; box.className = 'r-doc'; box.textContent = 'Leyendo el documento (lote, vencimiento y empresa)…';
            try {
                if (!configCorreo.webhookUrl) await cargarConfig().catch(() => {});
                const r = await G.leer(file, configCorreo); docLeido = r;
                const m = G.emparejar(oc.lineas, r.lineas), key = ov.querySelector('#r-col').value;
                const lv = ov.querySelector('#r-lv'); if (!lv.checked) { lv.checked = true; if (!ov.querySelector('#r-stock').checked) ov.querySelector('#r-stock').checked = true; pintar(); resumen(); }
                let n = 0; m.pares.forEach(p => { const tr = ov.querySelector(`tr[data-i="${p.i}"]`); if (!tr) return; const L = tr.querySelector('.r-l'), V = tr.querySelector('.r-v'), C = tr.querySelector('.r-c'); if (L && p.doc.lote) L.value = p.doc.lote; if (V && p.doc.vence) V.value = p.doc.vence; if (C && !C.value && p.doc.cantidad > 0) C.value = Math.min(p.doc.cantidad, num(tr.dataset.pe)); n++; });
                const g = filaG && filaG.querySelector('.r-gn'); if (g && !g.value && r.numero) g.value = r.numero;
                const f = ov.querySelector('#r-fecha'); if (f && r.fecha && r.fecha <= hoyISO() && f.value === hoyISO()) f.value = r.fecha;
                resumen();
                const aparte = m.extras.map(x => `${x.descripcion}: lote ${x.lote || '—'}${x.vence ? ' vence ' + x.vence : ''} (${x.cantidad} u.)`);
                const notaOCR = r.origenLectura === 'LOCAL_REUTTER_OCR' ? ' (leído con OCR del escáner: verifica cada lote y vencimiento)' : '';
                box.className = 'r-doc r-doc--ok';
                box.innerHTML = `<b>Documento leído${esc(notaOCR)}.</b> ${r.empresa ? 'Empresa: <b>' + esc(r.empresa) + '</b>. ' : ''}${r.numero ? 'Doc. N° <b>' + esc(r.numero) + '</b>. ' : ''}${(r.lineas || []).some(x => x.lote || x.vence) ? `${esc(n)} producto${n === 1 ? '' : 's'} con lote y vencimiento completados. Revísalos antes de guardar.` : `${esc(n)} producto${n === 1 ? '' : 's'} reconocido${n === 1 ? '' : 's'} con su cantidad. El documento no trae lote ni vencimiento: anótalos a mano.`}` + (r.numeroOC && oc.numeroOC && String(r.numeroOC).replace(/\s+/g, '').toUpperCase() !== String(oc.numeroOC).replace(/\s+/g, '').toUpperCase() ? `<br><b>Ojo:</b> el documento referencia la OC ${esc(r.numeroOC)}, no la ${esc(oc.numeroOC)}.` : '') + (m.sinPar.length ? `<br>Sin coincidir con la orden: ${esc(m.sinPar.map(x => x.descripcion).join('; '))}.` : '') + (aparte.length ? `<br>Otros lotes del mismo producto (anótalos con «Agregar producto» o después en «Lotes y vencimientos»): ${esc(aparte.join('; '))}.` : '');
            } catch (err) {
                box.className = 'r-doc r-doc--aviso';
                box.textContent = err.message === 'SIN_SCRIPT' ? 'Para leer el documento solo falta conectar el script en «Configurar correo». Puedes anotar lote y vencimiento a mano.' : err.message === 'SIN_CLAVE' ? 'Falta la clave de lectura en el Apps Script. Puedes anotar lote y vencimiento a mano.' : err.message === 'SCRIPT_VIEJO' ? 'El Apps Script aún no tiene la lectura de documentos: hay que pegar la versión nueva (Configurar correo → ver código) y publicarla. Mientras, anota lote y vencimiento a mano.' : 'No se pudo leer el documento: ' + (err.message || err) + '. Puedes anotar lote y vencimiento a mano.';
            }
        });
        ov.querySelector('#r-nueva-b').addEventListener('click', () => formNuevaBodega((nombre) => {
            bodegasLista.push(nombre); const sel = ov.querySelector('#r-dest'); sel.insertAdjacentHTML('beforeend', `<option>${esc(nombre)}</option>`); sel.value = nombre; sel.dispatchEvent(new Event('change'));
        }));
        const pintarAvisoDestOC = () => {
            const box = ov.querySelector('#r-dest-recep-aviso');
            const BR = window.SAR_BodegaRecepcion;
            if (!box || !BR) return;
            const conStock = !!(ov.querySelector('#r-stock') && ov.querySelector('#r-stock').checked);
            const esRec = BR.pintarAvisoEn(box, central, { contexto: 'Recepción OC', compacto: true, conAccionConsolidar: false });
            if (esRec || !conStock) return;
            /* 4.384: sugerir la bodega de recepción transitoria activa de la principal (sin forzar) */
            const recSug = BR.recepcionDe ? BR.recepcionDe(central) : null;
            if (!recSug || !recSug.name) return;
            box.innerHTML = `<div class="brt-banner brt-banner--compact" role="status"><div class="brt-banner__body"><div class="brt-banner__head"><span class="brt-pill">RECEPCIÓN SUGERIDA</span><strong class="brt-banner__title">${esc(central)} tiene bodega de recepción activa: ${esc(recSug.name)}</strong></div><p class="brt-banner__text">Ingresar en ${esc(recSug.name)} evita que lo adeudado (sobregiro) de ${esc(central)} absorba este stock mientras se completa su inventario.</p></div><div class="brt-banner__actions"><button type="button" class="btn btn-primary btn-sm brt-btn-usar-recep" data-brt-dest="${esc(recSug.name)}">Ingresar en ${esc(recSug.name)}</button></div></div>`;
            box.hidden = false;
            const btnUsar = box.querySelector('.brt-btn-usar-recep');
            if (btnUsar) {
                btnUsar.addEventListener('click', () => {
                    const selD = ov.querySelector('#r-dest'); if (!selD) return;
                    if (!bodegasLista.includes(recSug.name)) bodegasLista.push(recSug.name);
                    if (![...selD.options].some(o => o.value === recSug.name)) {
                        const opN = document.createElement('option'); opN.value = recSug.name; opN.textContent = recSug.name; selD.appendChild(opN);
                    }
                    selD.value = recSug.name;
                    selD.dispatchEvent(new Event('change'));
                });
            }
        };
        ov.querySelector('#r-dest').addEventListener('change', async (e) => {
            central = e.target.value; await cargaNombres();
            const dl = ov.querySelector('#r-inv'); if (dl) dl.innerHTML = nombresAuto().map(n => `<option value="${esc(n)}">`).join('');
            const w = ov.querySelector('#r-stock-w'); if (w && w.lastChild) w.lastChild.textContent = ` Ingresar lo recibido al stock de ${central} (así se descuenta al entregarlo por acta)`;
            pintarAvisoDestOC();
        });
        ov.querySelectorAll('.r-mc').forEach(c => c.addEventListener('change', () => { sincronizarMemo(); pintar(); resumen(); })); { const t = ov.querySelector('#r-mc-todos'); if (t) t.addEventListener('change', () => { ov.querySelectorAll('.r-mc').forEach(c => { c.checked = t.checked; }); sincronizarMemo(); pintar(); resumen(); }); } ov.querySelector('#r-stock').addEventListener('change', () => { pintar(); resumen(); pintarAvisoDestOC(); }); ov.querySelector('#r-lv').addEventListener('change', () => { pintar(); resumen(); });
        const sel = ov.querySelector('#r-col'); const iPropia = cols.findIndex(esCentroPropio); if (iPropia > 0) { sel.selectedIndex = iPropia; ov.querySelectorAll('.r-mc').forEach((c, n) => { c.checked = n === iPropia; }); }
        sincronizarMemo(); pintar(); resumen();
        cargaInv.then(() => {
            const dl = ov.querySelector('#r-inv'); if (dl) dl.innerHTML = nombresAuto().map(n => `<option value="${esc(n)}">`).join('');
            const sel = ov.querySelector('#r-dest'); if (sel) { const opts = [...new Set([central, ...bodegasLista])].sort((a, b) => (/central/i.test(b) - /central/i.test(a)) || a.localeCompare(b, 'es')); sel.innerHTML = opts.map(b => `<option${b === central ? ' selected' : ''}>${esc(b)}</option>`).join(''); }
            const w = ov.querySelector('#r-stock-w'); if (w && w.lastChild) w.lastChild.textContent = ` Ingresar lo recibido al stock de ${central} (así se descuenta al entregarlo por acta)`;
            if (window.SAR_BodegaRecepcion && window.SAR_BodegaRecepcion.cargarBodegas) window.SAR_BodegaRecepcion.cargarBodegas().then(pintarAvisoDestOC).catch(() => {});
            else pintarAvisoDestOC();
        });
    }

    function formMulta() {
        const m = ocActual.multa || {};
        modal('Decisión sobre la multa', `
            <label>Estado<select id="m-est"><option value="por_evaluar">Por evaluar</option><option value="no_se_cursa">No se cursa</option><option value="cursada">Cursada</option></select></label>
            <label>Monto (opcional, $)<input type="number" id="m-monto" min="0" value="${num(m.monto) || ''}"></label>
            <label>Fundamento<input type="text" id="m-nota" maxlength="300" placeholder="Ej.: monto menor a $100.000, el trámite cuesta más que la multa"></label>
            <label class="soc-toggle"><input type="checkbox" id="m-correo" checked> Avisar por correo a la lista</label>`,
            async (o) => {
                const est = o.querySelector('#m-est').value, monto = num(o.querySelector('#m-monto').value), nota = o.querySelector('#m-nota').value.trim();
                if (!nota) { toast('Falta el fundamento', 'Escribe por qué se decide así.', 'warning'); return false; }
                const nombre = { por_evaluar: 'por evaluar', no_se_cursa: 'no se cursa', cursada: 'cursada' }[est];
                await registrarEvento(ocActual, { tipo: 'MULTA', texto: `Multa ${nombre}${monto ? ' (' + peso(monto) + ')' : ''}. ${nota}`, titulo: 'Decisión sobre multa', notificar: o.querySelector('#m-correo').checked, cambiosOC: { multa: { estado: est, monto, nota } } });
                toast('Registrado', 'Decisión guardada.', 'success');
            }).querySelector('#m-est').value = m.estado || 'por_evaluar';
    }

    async function alternarCierre() {
        const nuevo = !ocActual.cerrada;
        const pu = pendientesDe(ocActual).reduce((t, x) => t + x.pendiente, 0);
        if (!(await confirmar(nuevo ? 'Cerrar seguimiento' : 'Reabrir seguimiento', nuevo ? (pu ? `Quedan ${pu} unidades sin recibir y dejarán de aparecer como pendientes.` : 'La orden dejará de aparecer entre las activas.') : 'La orden volverá a estar en seguimiento.', nuevo ? 'Cerrar' : 'Reabrir'))) return;
        try { await registrarEvento(ocActual, { tipo: 'ESTADO', texto: nuevo ? `Seguimiento cerrado${pu ? ` con ${pu} unidades sin recibir` : ''}.` : 'Seguimiento reabierto.', notificar: false, cambiosOC: { cerrada: nuevo } }); }
        catch (e) { toast('Error', e.message, 'error'); }
    }

    const SCRIPT_GAS = `// Pega este código en script.google.com (proyecto nuevo) y publícalo como "Aplicación web".
// Ejecutar como: Yo · Quién tiene acceso: Cualquier persona. Luego copia la URL en "Configurar correo".
const TOKEN = 'CAMBIA-ESTE-TOKEN-POR-UNA-CLAVE-LARGA';
const DOMINIOS = ['cormumel.cl', 'vivirsalud.cl'];   // solo se envía a estos dominios
function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.token !== TOKEN) return salida({ ok: false, error: 'token' });
    if (d.accion === 'foto') return salida(leerFotos(d.fotos));
    if (d.accion === 'documento') return salida(leerDocumento(d.paginas));
    if (d.accion === 'ordenCompra') return salida(leerOrdenCompra(d.paginas));
    if (d.accion === 'buscarWeb') { const o = {}; (d.items || []).slice(0, 4).forEach(it => { o[it.k] = imagenesWeb(it.q, Math.min(Number(it.n) || 6, 8)); }); return salida({ ok: true, fotos: o }); }
    if (d.accion === 'porDescripcion') { const o = {}; (d.items || []).slice(0, 25).forEach(it => { o[it.k] = fotoPorDescripcion(it.q); }); return salida({ ok: true, fotos: o }); }
    if (d.accion === 'imagenes') {   // foto de producto en la tienda de Convenio Marco (por el código entre paréntesis)
      const out = {}; (d.codigos || []).slice(0, 60).forEach(c => { out[c] = imagenDe(String(c).replace(/\\D/g, '')); });
      return salida({ ok: true, imagenes: out });
    }
    const ok = (l) => (l || []).filter(m => DOMINIOS.some(x => String(m).toLowerCase().endsWith('@' + x)));
    // Resguardo de horario en servidor (L-V 08:00 a 17:00 hora Chile; fuera de horario el cliente lo deja en cola escalonada)
    const diaCL = Number(Utilities.formatDate(new Date(), 'America/Santiago', 'u'));   // 1=lun .. 7=dom
    const horaCL = Number(Utilities.formatDate(new Date(), 'America/Santiago', 'HH'));
    if (diaCL > 5 || horaCL < 8 || horaCL >= 17) return salida({ ok: false, error: 'fuera_de_horario' });
    const to = ok(d.to), cc = ok(d.cc);
    if (!to.length) return salida({ ok: false, error: 'sin destinatarios permitidos' });
    const adj = (d.attachments || []).slice(0, 5).map(a => Utilities.newBlob(Utilities.base64Decode(a.base64), a.mime || 'application/pdf', String(a.name).slice(0, 120)));
    const op = { to: to.join(','), subject: String(d.subject).slice(0, 200), body: String(d.text), htmlBody: String(d.html), name: 'Compras SAR', replyTo: 'compras.sar@cormumel.cl' };
    if (cc.length) op.cc = cc.join(',');
    if (adj.length) op.attachments = adj;
    MailApp.sendEmail(op);
    return salida({ ok: true, enviados: to.length + cc.length, adjuntos: adj.length });
  } catch (err) { return salida({ ok: false, error: String(err) }); }
}
const BASE = 'https://conveniomarco.mercadopublico.cl/';
const TIENDAS_FIJAS = ['insumos2', 'aseo3', 'escritorio3'];   // tiendas de Convenio Marco (insumos médicos, aseo, escritorio)
function tiendas() {   // lista fija: la portada no las publica
  return TIENDAS_FIJAS.slice();
}
function tiendasAuto() {   // (sin uso) descubrimiento desde la portada
  const cache = CacheService.getScriptCache(), g = cache.get('tiendas');
  if (g) return JSON.parse(g);
  let lista = TIENDAS_FIJAS.slice();
  try {
    const h = UrlFetchApp.fetch(BASE, { muteHttpExceptions: true, followRedirects: true }).getContentText();
    const sin = ['media', 'static', 'skin', 'customer', 'checkout', 'catalogsearch', 'catalog', 'js', 'css', 'pub', 'cms', 'contact', 'sales'];
    const set = {}; TIENDAS_FIJAS.forEach(t => { set[t] = 1; });
    const re = /conveniomarco\\.mercadopublico\\.cl\\/([a-z0-9_-]{3,40})\\//gi; let m;
    while ((m = re.exec(h)) !== null) { const t = m[1].toLowerCase(); if (sin.indexOf(t) < 0) set[t] = 1; }
    lista = Object.keys(set).slice(0, 25);
  } catch (e) { /* usa el respaldo */ }
  cache.put('tiendas', JSON.stringify(lista), 21600);
  return lista;
}
function imagenDe(c) {   // busca el código en todas las tiendas y devuelve la ruta de la foto (o vacío)
  if (!c) return '';
  const cache = CacheService.getScriptCache(), k = 'im2' + c, g = cache.get(k);
  if (g !== null) return g;
  const reqs = tiendas().map(t => ({ url: BASE + t + '/catalogsearch/result/?q=' + c, muteHttpExceptions: true, followRedirects: true }));
  let r = '';
  try {
    const res = UrlFetchApp.fetchAll(reqs);
    for (let i = 0; i < res.length && !r; i++) {
      try { const m = res[i].getContentText().match(/property="og:image"\\s+content="[^"]*media\\/catalog\\/product\\/(\\d\\/\\d\\/[^"?]+)/); if (m) r = m[1]; } catch (e) { /* sigue */ }
    }
  } catch (e) { /* sin red */ }
  cache.put(k, r, 21600);
  return r;
}
function salida(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function leerFotos(fotos) {   // lee fotos de cajas con la API de Claude (la clave va en Propiedades de la secuencia de comandos)
  const clave = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!clave) return { ok: false, error: 'sin_clave' };
  const content = [];
  (fotos || []).slice(0, 6).forEach(f => content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: String(f) } }));
  if (!content.length) return { ok: false, error: 'sin_fotos' };
  content.push({ type: 'text', text: 'Eres un asistente de bodega de un servicio de salud en Chile. Mira las fotografias de cajas de insumos medicos. Responde SOLO con un arreglo JSON (sin texto adicional): un objeto por producto distinto (si varias fotos son del mismo producto y lote, unelas) con estas claves: nombre (descripcion completa como esta impresa, con marca, medida, talla y esterilidad), art (codigo del fabricante, por ejemplo AACOMP10; vacio si no hay), barras (numero bajo el codigo de barras; vacio si no hay), contenido (por ejemplo 20 cajas x 50 sobres, 30 unidades), lote (numero de lote tal cual), vence (fecha de VENCIMIENTO en formato AAAA-MM-DD; si solo hay mes y anio usa el ultimo dia del mes; nunca uses la fecha de fabricacion ni de esterilizacion; vacio si no se ve), cajas (numero de cajas de ese producto y lote que se ven en las fotos; 0 si no se puede saber), dudas (texto breve con lo que no se lee bien; vacio si todo esta claro). No inventes datos: deja vacio lo que no se vea.' });
  const r = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01' }, payload: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 3000, messages: [{ role: 'user', content: content }] }) });
  const j = JSON.parse(r.getContentText());
  if (r.getResponseCode() !== 200) return { ok: false, error: 'api:' + ((j.error && j.error.message) || r.getResponseCode()) };
  const t = (j.content || []).map(x => x.text || '').join(''), a = t.indexOf('['), b = t.lastIndexOf(']');
  if (a < 0 || b < a) return { ok: false, error: 'respuesta_ilegible' };
  return { ok: true, productos: JSON.parse(t.slice(a, b + 1)) };
}
function leerDocumento(paginas) {   // guia de despacho o factura: empresa, N° y lineas con lote y vencimiento (API de Claude)
  const clave = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!clave) return { ok: false, error: 'sin_clave' };
  const content = [];
  (paginas || []).slice(0, 4).forEach(f => content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: String(f) } }));
  if (!content.length) return { ok: false, error: 'sin_paginas' };
  content.push({ type: 'text', text: 'Eres un asistente de bodega de un servicio de salud en Chile. Lee esta guia de despacho o factura de insumos medicos. Responde SOLO con un objeto JSON (sin texto adicional) con estas claves: empresa (razon social de quien despacha o factura), numero (N° de la guia o factura), fecha (AAAA-MM-DD), lineas (arreglo con un objeto por cada producto y lote: descripcion tal como esta impresa, cantidad (numero de unidades), lote (tal cual; vacio si no aparece), vence (fecha de VENCIMIENTO AAAA-MM-DD; si solo hay mes y anio usa el ultimo dia del mes; vacio si no aparece)). No inventes datos: si algo no se lee, dejalo vacio.' });
  const r = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01' }, payload: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 4000, messages: [{ role: 'user', content: content }] }) });
  const j = JSON.parse(r.getContentText());
  if (r.getResponseCode() !== 200) return { ok: false, error: 'api:' + ((j.error && j.error.message) || r.getResponseCode()) };
  const t = (j.content || []).map(x => x.text || '').join(''), a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) return { ok: false, error: 'respuesta_ilegible' };
  const o = JSON.parse(t.slice(a, b + 1)); o.ok = true; return o;
}
function leerOrdenCompra(paginas) {   // orden de compra de Mercado Publico escaneada o fotografiada (API de Claude)
  const clave = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!clave) return { ok: false, error: 'sin_clave' };
  const content = [];
  (paginas || []).slice(0, 6).forEach(f => content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: String(f) } }));
  if (!content.length) return { ok: false, error: 'sin_paginas' };
  content.push({ type: 'text', text: 'Eres un asistente de abastecimiento de un servicio de salud en Chile. Lee esta Orden de Compra de Mercado Publico escaneada o fotografiada (puede tener varias paginas). Responde SOLO con un objeto JSON (sin texto adicional) con estas claves: numeroOC (el N° de la Orden de Compra, ej. 1298355-995-AG26; NO uses el numero de cotizacion -COT), proveedor (razon social junto a SEÑOR (ES)), rutProveedor (RUT del proveedor bajo SEÑOR (ES), ej. 76.506.381-7; NO uses el RUT del demandante 71.293.900-1), emitida (Fecha Envio OC en formato AAAA-MM-DD), emitidaHora (hora HH:MM de Fecha Envio OC; vacio si no aparece), fechaEntrega (FECHA ENTREGA PRODUCTOS en formato AAAA-MM-DD; vacio si no aparece), estadoMP (Estado, ej. Aceptada), unidadCompra (Unidad de Compra), direccionDespacho (DIRECCION DE DESPACHO completa), formaPago (FORMA DE PAGO), emailFactura (EMAIL ENVIO FACTURA si existe), fuenteFinanciamiento (Fuente Financiamiento), memos (arreglo de strings con los numeros de MEMO en Observaciones, ej. ["41"] de MEMO N°41), descripcion (texto descriptivo tras el MEMO en Observaciones, ej. COMPRA DE INSUMOS MEDICOS - MINSAL 2026 SAR), contraparte (CONTRAPARTE TECNICA si aparece), contacto (CONTACTO si aparece), horario (HORARIO si aparece), convenioMarco (true si es Convenio Marco o termina en -CM, si no false), totalNeto (numero entero del Neto/Subtotal sin puntos ni $), iva (numero entero del 19% IVA), total (numero entero del Total), lineas (arreglo con un objeto por cada fila de producto de todas las paginas: descripcion (texto completo de la columna Especificaciones Comprador; si viene vacia usa la columna Producto; si trae codigo entre parentesis al inicio en Convenio Marco conservalo), cantidad (numero entero de Cantidad), unidad (Caja, Unidad, Paquete, etc.), valorNeto (numero del Precio Unitario neto sin puntos de miles), totalLinea (numero del Valor Total de la linea sin puntos de miles)). No inventes datos: deja vacio lo que no se vea.' });
  const r = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01' }, payload: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 4500, messages: [{ role: 'user', content: content }] }) });
  const j = JSON.parse(r.getContentText());
  if (r.getResponseCode() !== 200) return { ok: false, error: 'api:' + ((j.error && j.error.message) || r.getResponseCode()) };
  const t = (j.content || []).map(x => x.text || '').join(''), a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) return { ok: false, error: 'respuesta_ilegible' };
  const o = JSON.parse(t.slice(a, b + 1)); o.ok = true; return o;
}
function normT(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' '); }
function fotoPorDescripcion(desc) {   // busca por descripcion en todas las tiendas y elige el resultado mas parecido (siempre queda "por confirmar")
  const PAR = { de: 1, del: 1, la: 1, el: 1, los: 1, las: 1, con: 1, para: 1, por: 1, igual: 1, o: 1, y: 1, a: 1, en: 1, superior: 1, un: 1, una: 1, unidades: 1, unidad: 1, formato: 1 };
  const toks = normT(desc).split(/\\s+/).filter(w => w && !PAR[w] && (w.length > 2 || /\\d/.test(w)));
  if (toks.length < 2) return null;
  const cache = CacheService.getScriptCache(), k = 'ds2' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, toks.join(' '))).slice(0, 20), g = cache.get(k);
  if (g !== null) return g ? JSON.parse(g) : null;
  const q = encodeURIComponent(toks.slice(0, 7).join(' '));
  let mejor = null;
  try {
    const res = UrlFetchApp.fetchAll(tiendas().map(t => ({ url: BASE + t + '/catalogsearch/result/?q=' + q, muteHttpExceptions: true, followRedirects: true })));
    res.forEach(r => {
      let h = ''; try { h = r.getContentText(); } catch (e) { return; }
      h.split(/class="[^"]*product-item-info/).slice(1, 25).forEach(b => {
        const im = b.match(/media\\/catalog\\/product\\/(\\d\\/\\d\\/[^"'?\\s]+)/), t = b.match(/product-item-link[^>]*>\\s*([^<]+?)\\s*</);
        if (!im || !t) return;
        const tt = ' ' + normT(t[1]) + ' ', ok = toks.filter(w => tt.indexOf(' ' + w + ' ') >= 0).length, p = ok / toks.length;
        if (!mejor || p > mejor.puntaje) mejor = { archivo: im[1], titulo: t[1].slice(0, 160), puntaje: Math.round(p * 100) / 100 };
      });
    });
  } catch (e) { /* sin red */ }
  if (mejor && mejor.puntaje < 0.6) mejor = null;
  cache.put(k, mejor ? JSON.stringify(mejor) : '', 21600);
  return mejor;
}
function imagenesWeb(q, n) {   // busca la descripcion en imagenes de internet (Bing) y devuelve miniaturas listas para guardar (v21.200)
  const cache = CacheService.getScriptCache(), k = 'web:' + Utilities.base64Encode(String(q)).slice(0, 200), g = cache.get(k);
  if (g) return JSON.parse(g);
  const out = [];
  try {
    const h = UrlFetchApp.fetch('https://www.bing.com/images/search?form=HDRSC2&first=1&q=' + encodeURIComponent(q), { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept-Language': 'es-CL,es;q=0.9' } }).getContentText();
    const re = /\\sm="(\\{[^"]*\\})"/g; let m;
    while ((m = re.exec(h)) && out.length < n) {
      try {
        const j = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
        if (!j.turl) continue;
        const r = UrlFetchApp.fetch(j.turl, { muteHttpExceptions: true }); if (r.getResponseCode() !== 200) continue;
        const b = r.getBlob(), mime = b.getContentType() || 'image/jpeg'; if (!/^image\\//.test(mime)) continue;
        out.push({ titulo: String(j.t || '').slice(0, 140), url: String(j.murl || ''), pagina: String(j.purl || ''), data: 'data:' + mime + ';base64,' + Utilities.base64Encode(b.getBytes()) });
      } catch (e2) { /* sigue con la siguiente */ }
    }
  } catch (e) { /* sin resultado */ }
  try { cache.put(k, JSON.stringify(out), 21600); } catch (e3) { /* muy grande para la cache */ }
  return out;
}`;

    /** v21.204: la configuración del script vive en Configuración → «Script y correo» (antes en un modal de Seguimiento de OC). */
    function formConfig() {
        window.location.hash = 'view-configuracion';
        setTimeout(() => { const t = document.querySelector('.config-tab[data-tab="script"]'); if (t) t.click(); }, 350);
    }
    async function pantallaConfig(el) {
        if (!el) return; await cargarConfig(); const c = configCorreo;
        el.innerHTML = `<div class="cfg-scr">
          <h3>Script de Google (Apps Script)</h3>
          <p class="cierre-hint">Un solo script hace todo esto: <b>envía los correos</b> (actas, recepciones, órdenes), <b>lee órdenes de compra escaneadas/fotos, fotos de cajas y guías/facturas</b>, <b>busca fotos</b> de productos en Convenio Marco y <b>en internet</b> (caja y producto). <b>Horario de corte de correos:</b> lunes a viernes de 08:00 a 17:00 (hora Chile, sin feriados); todo proceso posterior o de fin de semana queda en cola y se despacha de forma escalonada desde las 08:00 del siguiente día hábil (máx. 3 correos por tanda cada 5 min, con 15 s entre envíos).</p>
          <ol class="cfg-pasos"><li>Copia el código con el botón de abajo.</li><li>Abre <a href="https://script.google.com" target="_blank" rel="noopener">script.google.com</a>, entra a tu proyecto, borra el código anterior y pega este.</li><li>En la línea <code>const TOKEN = …</code> deja <b>la misma clave</b> que tienes abajo.</li><li><b>Implementar → Administrar implementaciones → Editar (lápiz) → Versión: Nueva versión → Implementar</b>. Así la URL no cambia.</li><li>Vuelve aquí y aprieta <b>Probar conexión</b>.</li></ol>
          <div class="cfg-fila"><button type="button" class="btn btn-primary btn-sm" id="c-copiar"><i class="ph-bold ph-copy"></i> Copiar código del script</button><button type="button" class="btn btn-secondary btn-sm" id="c-ver">Ver código</button><button type="button" class="btn btn-secondary btn-sm" id="c-probar"><i class="ph-bold ph-plugs-connected"></i> Probar conexión</button></div>
          <div id="c-diag"></div>
          <textarea id="c-script" rows="12" readonly hidden style="font-family:monospace;font-size:11px;width:100%">${esc(SCRIPT_GAS)}</textarea>
          <h3>Conexión</h3>
          <label class="cfg-l">URL de la aplicación web<input class="form-control" type="text" id="c-url" value="${esc(c.webhookUrl || '')}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off"></label>
          <label class="cfg-l">Clave (la misma del script)<input class="form-control" type="password" id="c-token" value="${esc(c.token || '')}" autocomplete="off"><button type="button" class="btn btn-secondary btn-sm" id="c-vertok">Mostrar</button></label>
          <h3>Correos</h3>
          <div class="soc-dest-fijos"><b>Quién recibe cada correo</b><br><span>Recepción de mercadería:</span> ${DESTINO_RECEPCION.map(esc).join(', ')}<br><span>Recepción conforme:</span> Para ${((window.SAR_RecepcionConforme && window.SAR_RecepcionConforme.DESTINATARIOS_BASE.to) || []).map(esc).join(', ')}</div>
          <label class="cfg-l">Lista base de destinatarios (separados por coma)<input class="form-control" type="text" id="c-base" value="${esc((c.destinatariosBase || []).join(', '))}"></label>
          <label class="cfg-l">Feriados adicionales (AAAA-MM-DD, separados por coma)<input class="form-control" type="text" id="c-fer" value="${esc((c.feriadosExtra || []).join(', '))}" placeholder="Cargados 2026 y los hábiles de 2027"></label>
          <div class="cfg-fila"><button type="button" class="btn btn-primary" id="c-guardar"><i class="ph ph-floppy-disk"></i> Guardar</button></div></div>`;
        const $ = (q) => el.querySelector(q);
        $('#c-copiar').onclick = async () => { try { await navigator.clipboard.writeText(SCRIPT_GAS); toast('Copiado', 'Código del script copiado. Pégalo en script.google.com.', 'success'); } catch (e) { $('#c-script').hidden = false; $('#c-script').select(); } };
        $('#c-ver').onclick = () => { $('#c-script').hidden = !$('#c-script').hidden; };
        $('#c-vertok').onclick = () => { const t = $('#c-token'); t.type = t.type === 'password' ? 'text' : 'password'; $('#c-vertok').textContent = t.type === 'password' ? 'Mostrar' : 'Ocultar'; };
        $('#c-guardar').onclick = async () => {
            const lst = (x) => x.split(/[,\s;]+/).map(y => y.trim()).filter(Boolean);
            const base = lst($('#c-base').value).map(x => x.toLowerCase()), fer = lst($('#c-fer').value);
            if (base.some(x => !emailValido(x))) { toast('Correo no válido', 'Revisa la lista base.', 'warning'); return; }
            if (fer.some(x => !/^\d{4}-\d{2}-\d{2}$/.test(x))) { toast('Fecha no válida', 'Usa el formato AAAA-MM-DD.', 'warning'); return; }
            const nueva = { webhookUrl: $('#c-url').value.trim(), token: $('#c-token').value.trim(), destinatariosBase: base, feriadosExtra: fer };
            try { await fs().setDoc(fs().doc(fs().collection(db(), 'Config_Correo'), 'principal'), nueva, { merge: true }); configCorreo = { ...configCorreo, ...nueva }; setFeriadosExtra(fer);
                if (window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: 'Configuración guardada' }); else toast('Guardado', 'Configuración actualizada.', 'success'); }
            catch (e) { toast('No se guardó', e.message || String(e), 'error'); }
        };
        $('#c-probar').onclick = async () => {
            const d = $('#c-diag'), url = $('#c-url').value.trim(), token = $('#c-token').value.trim(); if (!url || !token) { d.innerHTML = '<p class="cfg-mal">Falta la URL o la clave.</p>'; return; }
            d.innerHTML = '<p class="cierre-hint">Probando… (hasta 30 s)</p>';
            const llamar = async (cuerpo) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, ...cuerpo }) }); return r.json(); };
            const fila = (ok, t, s2) => `<li class="${ok ? 'cfg-ok' : 'cfg-mal'}">${ok ? '✔' : '✖'} <b>${t}</b>${s2 ? ' · ' + s2 : ''}</li>`;
            let out = '';
            try { const j = await llamar({ accion: 'imagenes', codigos: [] }); out += fila(j.ok, 'Conexión y clave', j.ok ? 'el script responde' : (j.error === 'token' ? 'la clave no coincide con la del script' : esc(j.error || 'respuesta no válida')));
                if (j.ok) { const w = await llamar({ accion: 'buscarWeb', items: [{ k: 'a', q: 'guante nitrilo caja', n: 1 }] }); out += fila(!!(w.ok && w.fotos), 'Búsqueda de fotos en internet', w.ok && w.fotos ? ((w.fotos.a || []).length ? 'funciona' : 'responde, pero no trajo resultados ahora') : 'el script es una versión antigua: cópialo de nuevo y crea una nueva versión'); } }
            catch (e) { out += fila(false, 'Conexión', 'no se pudo llegar al script (' + esc(e.message || e) + '). Revisa la URL y que esté implementado para «Cualquier persona».'); }
            d.innerHTML = `<ul class="cfg-diag">${out}</ul>`;
        };
    }
    if (typeof document.addEventListener === 'function') document.addEventListener('click', (e) => {
        const t = e.target.closest && e.target.closest('.config-tab'); if (!t) return;
        const form = document.getElementById('form-config-global'); if (form) form.style.display = t.dataset.tab === 'script' ? 'none' : '';
        if (t.dataset.tab === 'script') setTimeout(() => pantallaConfig(document.getElementById('cfg-script')), 0);
    });

    window.SAR_SeguimientoOC = { configActual: () => configCorreo, FERIADOS_BASE, etapasOC, clasificarOC, agruparOC, CATEGORIAS_OC, buscarFotosFaltantes, enHorarioCorreo, proximoHorarioHabil, HORARIO_CORREO, vaciarCola, abrirCuando, anularRecepcion, eliminarArchivosCategoria, eliminarArchivosActa, formCatalogo, registrarCatalogo, guardarArchivo, abrir, pendientesDe, estadoEntregas, pendientesDeRecepcion, armarOCdesdeRevision, elegirCorreosCuadro, buscarCuadroEnTandas, seleccionarCuadroDeResultados, textoFaltaCDP, debeAvisarScriptAntiguoCuadro, filasAXlsxFile, mezclarIngreso, aplicarRecepcion, recepcionConStock, recsPendientesDeConforme, conConformeDeCorreo, conLecturaDeCorreo, leerCorreos, pasoActual, _setOcActual: (o) => { ocActual = o; }, sumarHabiles, habilesEntre, estadoPlazo, estadoLinea, totalesPorCentro, discrepancias, parsearCuadro, armarCorreo, resumenTexto, setFeriadosExtra, emailValido, enviarCorreo, cargarConfig, configurado: () => !!(configCorreo.webhookUrl && configCorreo.token), _setConfig: (c) => { configCorreo = { ...configCorreo, ...c }; } };
    if (typeof module !== 'undefined') module.exports = window.SAR_SeguimientoOC;
})(window, document);
