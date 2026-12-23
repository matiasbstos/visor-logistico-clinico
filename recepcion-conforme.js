/* ==========================================================================
   RECEPCIÓN CONFORME (v20.44)
   --------------------------------------------------------------------------
   Cierra la recepción de una OC: genera el "Acta de recepción conforme" (PDF),
   toma la guía de despacho o factura del proveedor (PDF; el archivo se nombra
   con su número) y envía un correo con ambos adjuntos a quien paga/gestiona
   (Para: Paulina Carrasco; Cc: lista fija editable). Deja el resultado en la OC
   y en la bitácora para poder verificarlo después.

   No se guardan los PDF en la base de datos: solo tipo, número, fecha, quién
   recibe y el resultado del envío.
   ========================================================================== */
(function (window, document) {
    'use strict';

    const PDFLIB_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';
    const MAX_MB = 8;
    const DESTINATARIOS_BASE = {
        to: ['paulina.carrasco@cormumel.cl'],
        cc: ['daniela.medina@cormumel.cl', 'carolina.ortiz@cormumel.cl', 'nadia.sanchez@cormumel.cl', 'sar.melipilla@cormumel.cl', 'matias.bustos@cormumel.cl']
    };
    const CONTRAPARTE_BASE = 'Mariel Quintanilla L.';
    const FIRMA_BASE = { nombre: 'Matías Bustos Huerta', cargo: 'Encargado de insumos' };

    const fs = () => window.firebaseFirestore;
    const db = () => window.firebaseDb;
    const esc = (s) => (window.escapeHTML ? window.escapeHTML(String(s == null ? '' : s)) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const num = (v) => Number(v) || 0;
    const pad = (n) => String(n).padStart(2, '0');
    const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const emailValido = (e) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(e || '').trim());
    const lista = (s) => String(s || '').split(/[,\s;]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    const fmtLarga = (iso) => { const m = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']; const [y, mm, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} de ${m[mm - 1]} de ${y}`; };

    // ---------------------------------------------------------------
    // Puro
    // ---------------------------------------------------------------
    /** Guia_12345.pdf / Factura_9876.pdf (el número del documento es el nombre del archivo). */
    function nombreAdjunto(tipo, numero, ext) {
        const n = String(numero || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '').slice(0, 40);
        return `${tipo === 'FACTURA' ? 'Factura' : 'Guia'}_${n}.${ext || 'pdf'}`;
    }
    /** Recepciones activas (no anuladas) de una OC. */
    function recsActivas(oc) {
        return (Array.isArray(oc && oc.recepciones) ? oc.recepciones : []).filter(r => r && !r.anulada);
    }
    /** IDs de recepciones que ya tienen recepción conforme emitida/enviada (soporta historial y OC antiguas). */
    function idsRecepcionesCubiertas(oc) {
        const set = new Set(), activas = recsActivas(oc);
        activas.forEach(r => { if (r.conforme && r.conforme.enviada) set.add(r.recId); });
        const hist = Array.isArray(oc && oc.recepcionesConformes) ? oc.recepcionesConformes : [];
        hist.forEach(c => { if (c && Array.isArray(c.recIds)) c.recIds.forEach(id => { if (id) set.add(id); }); });
        if (!hist.length && oc && oc.recepcionConforme) {
            const rc = oc.recepcionConforme;
            if (Array.isArray(rc.recIds) && rc.recIds.length) {
                rc.recIds.forEach(id => { if (id) set.add(id); });
            } else if (!rc.parcial) {
                activas.forEach(r => set.add(r.recId));
            } else {
                const guiasRC = new Set([
                    ...String(rc.numeroDoc || '').split(/\s*[\/,;]\s*/),
                    ...(Array.isArray(rc.documentos) ? rc.documentos.map(x => x && x.numero) : [])
                ].map(x => String(x || '').trim()).filter(Boolean));
                let marco = false;
                if (guiasRC.size) {
                    activas.forEach(r => {
                        const gs = String(r.guia || '').split(/\s*[\/,;]\s*/).map(x => x.trim()).filter(Boolean);
                        if (gs.some(g => guiasRC.has(g))) { set.add(r.recId); marco = true; }
                    });
                }
                if (!marco && rc.fecha) {
                    const fRC = String(rc.fecha).slice(0, 10);
                    activas.forEach(r => { if (r.fecha && String(r.fecha).slice(0, 10) <= fRC) set.add(r.recId); });
                }
            }
        }
        return set;
    }
    /** Recepciones activas de la OC que aún no tienen recepción conforme con correo emitida. */
    function recsPendientesDeConforme(oc) {
        const cub = idsRecepcionesCubiertas(oc);
        return recsActivas(oc).filter(r => !cub.has(r.recId));
    }
    /** Nombre base correlativo del acta: RC<OC> (1.ª entrega), RC<OC>_02 (2.ª), etc. */
    function nombreBaseActa(oc, opts) {
        const limpio = String((oc && oc.numeroOC) || '').replace(/[^A-Za-z0-9-]+/g, '');
        let n = 1;
        if (opts && Number(opts.indice) > 0) {
            n = Math.floor(Number(opts.indice));
        } else if (opts && opts.rec) {
            const todas = Array.isArray(oc && oc.recepciones) ? oc.recepciones : [];
            const pos = todas.findIndex(r => r && r.recId === opts.rec.recId);
            if (pos >= 0) n = pos + 1;
            else {
                const id = String(opts.rec.recId || '');
                const m = id.match(/-(\d+)$/);
                n = /^REC-\d{4}-\d{5}$|^REC-P-/.test(id) ? (todas.length + 1) : Number((m && m[1]) || 1);
            }
        } else if (opts && opts.siguiente) {
            const hist = Array.isArray(oc && oc.recepcionesConformes) ? oc.recepcionesConformes : [];
            n = hist.length ? hist.length + 1 : (oc && oc.recepcionConforme ? 2 : 1);
        }
        const cand = (k) => `RC${limpio}${k > 1 ? '_' + String(k).padStart(2, '0') : ''}`;
        if (opts && (opts.rec || opts.siguiente || opts.evitarColision)) {
            const usados = new Set((Array.isArray(oc && oc.recepcionesConformes) ? oc.recepcionesConformes : []).map(c => String((c && c.nombreBase) || String((c && c.nombreArchivo) || '').replace(/\.pdf$/i, '')).toUpperCase()).filter(Boolean));
            if (!usados.size && oc && oc.recepcionConforme && opts.siguiente) usados.add(`RC${limpio}`.toUpperCase());
            while (usados.has(cand(n).toUpperCase())) n++;
        }
        return cand(n);
    }
    function nombreActa(oc, opts) { return `${nombreBaseActa(oc, opts)}.pdf`; }
    function columnasCentro(oc, centro) {
        const esProp = (c) => {
            const t = String((c && c.centro) || '').toUpperCase().trim();
            if (centro !== 'SAR') return t === String(centro || '').toUpperCase().trim();
            if (t === 'SAR' || (/(^|[^A-Z])SAR([^A-Z]|$)/.test(t) && !/CESFAM|POSTA|COSAM|CECOSF/i.test(t))) return true;
            return !t && /(^|[^A-Z])SAR([^A-Z]|$)/i.test(String((c && c.financiamiento) || ''));
        };
        const all = (oc && oc.columnas) || [];
        const colsProp = all.filter(esProp);
        return colsProp.length ? colsProp : all;
    }
    /** Líneas para el acta: lo recibido acumulado por el SAR en esta OC. */
    function lineasActa(oc, centro) {
        const cols = columnasCentro(oc, centro);
        const out = [];
        ((oc && oc.lineas) || []).forEach(l => {
            const p = cols.reduce((t, c) => t + num(l.dist && l.dist[c.key]), 0), r = cols.reduce((t, c) => t + num(l.recibido && l.recibido[c.key]), 0);
            if (p || r) out.push({ producto: l.descripcion, pedido: p, recibido: r });
        });
        return out;
    }
    /** Líneas únicamente de las recepciones seleccionadas (sin repetir entregas ya conformadas). */
    function lineasDeRecepciones(oc, recs, centro) {
        const listaRecs = (Array.isArray(recs) ? recs : []).filter(r => r && !r.anulada);
        if (!listaRecs.length) return lineasActa(oc, centro).filter(l => l.recibido > 0);
        const cols = columnasCentro(oc, centro);
        const keysCentro = new Set(cols.map(c => c.key));
        const multiCentro = ((oc && oc.columnas) || []).length > cols.length;
        const m = new Map();
        listaRecs.forEach(r => {
            (r.detalle || []).forEach(d => {
                if (multiCentro && d.columna && !keysCentro.has(d.columna)) return;
                const prod = String(d.descripcion || d.insumoName || '').trim();
                const cant = num(d.cantidad);
                if (!prod || !(cant > 0)) return;
                m.set(prod, (m.get(prod) || 0) + cant);
            });
        });
        const out = [...m.entries()].map(([producto, recibido]) => ({ producto, recibido }));
        return out.length ? out : lineasActa(oc, centro).filter(l => l.recibido > 0);
    }
    /** Guías únicas presentes únicamente en las recepciones seleccionadas. */
    function guiasDeRecepciones(oc, recs) {
        const l = [];
        const fuente = (Array.isArray(recs) && recs.length) ? recs.filter(r => r && !r.anulada) : recsActivas(oc);
        fuente.forEach(r => String(r.guia || '').split(/\s*[\/,;]\s*/).forEach(n => { n = n.trim(); if (n && !l.includes(n)) l.push(n); }));
        if (!l.length && (!Array.isArray(recs) || !recs.length) && oc && oc.ultimaGuia) l.push(String(oc.ultimaGuia).trim());
        if (!l.length) l.push('');
        return l.slice(0, 12);
    }
    function incidenciasAbiertas(oc) {
        return (oc && Array.isArray(oc.incidencias) ? oc.incidencias : []).filter(i => i && i.estado === 'ABIERTA');
    }
    /** En recepción parcial las incidencias FALTANTE no bloquean; en total o para incidencias no-faltante, sí bloquean. */
    function incidenciasBloqueantes(oc, parcial) {
        const ab = incidenciasAbiertas(oc);
        return parcial ? ab.filter(i => String(i.tipo || '').toUpperCase() !== 'FALTANTE') : ab;
    }
    function validar(oc, d, centro) {
        const err = [];
        /* v21.226: una orden puede llegar en varias guías o facturas (d.docs); sin d.docs, el formato de un solo documento */
        const docs = Array.isArray(d.docs) && d.docs.length ? d.docs : [{ tipo: d.tipoDoc, numero: d.numeroDoc, archivo: d.archivo }];
        docs.forEach((x, i) => { const cual = docs.length > 1 ? ` (documento ${i + 1})` : '';
            if (!x.numero || !String(x.numero).trim()) err.push('Falta el número de la guía o factura' + cual + '.');
            if (!x.archivo) err.push('Adjunta el PDF de la guía o factura' + cual + '.');
            else if (x.archivo.size > MAX_MB * 1024 * 1024) err.push(`El PDF${cual} pesa más de ${MAX_MB} MB.`); });
        const nums = docs.map(x => String(x.tipo || '') + '|' + String(x.numero || '').trim()).filter(x => !/\|$/.test(x));
        if (new Set(nums).size < nums.length) err.push('Hay un número de guía o factura repetido.');
        const total = docs.reduce((t, x) => t + ((x.archivo && x.archivo.size) || 0), 0); if (total > 18 * 1024 * 1024) err.push('Entre todos los PDF pasan de 18 MB: el correo no saldría. Comprime alguno.');
        if (!(d.to || []).length) err.push('Indica al menos un destinatario en "Para".');
        if ([...(d.to || []), ...(d.cc || [])].some(x => !emailValido(x))) err.push('Hay un correo con formato no válido.');
        const bloq = incidenciasBloqueantes(oc, !!d.parcial);
        if (bloq.length) {
            err.push(d.parcial
                ? `Hay ${bloq.length} incidencia(s) abierta(s) distinta(s) de faltante: resuélvelas antes de dar la recepción por conforme.`
                : `Hay ${bloq.length} incidencia(s) abierta(s): resuélvelas antes de dar la recepción por conforme.`);
        }
        const lin = lineasActa(oc, centro);
        if (!lin.some(l => l.recibido > 0)) err.push('Aún no hay unidades recibidas para el SAR en esta orden.');
        const pend = lin.reduce((t, l) => t + Math.max(0, l.pedido - l.recibido), 0);
        if (pend > 0 && !d.parcial) err.push(`Faltan ${pend} unidad(es) por recibir. Si igualmente das conforme lo recibido, marca "Recepción parcial".`);
        return err;
    }
    /** Correo tipo (modelo real enviado por Compras SAR): asunto = RC + N° de orden (+ _02 si es entrega posterior); cuerpo corto; firma con logo SAR. */
    const FIRMA_CORREO = { unidad: 'Compras SAR', cargo: 'Analista de compras y adquisiciones', direccion: 'Real audiencia #980, Melipilla', telefono: '2 2568 8652', web: 'www.corpomelipilla.cl', logo: 'https://sarinventario.web.app/assets/logo-sar.png' };
    function armarCorreo(oc, d, centro) {
        const rc = (d && d.nombreBase) ? String(d.nombreBase) : nombreBaseActa(oc, d && d.indice ? { indice: d.indice } : undefined);
        const prov = String(oc.proveedor || '').trim();
        const extra = (d.parcial
            ? '\n\nRecepción parcial: quedan unidades pendientes de entrega por el proveedor.'
            : (d.esComplemento ? '\n\nRecepción conforme final: corresponde al saldo pendiente recibido, completando en forma Total la orden de compra.' : ''))
            + (d.observaciones ? '\n\nObservaciones: ' + d.observaciones : '');
        const cuerpo = `Estimada:\n\nEspero se encuentre bien. Adjunto ${rc}${prov ? ' de ' + prov : ''}${extra}\n\nSaludos Cordiales.\n\n${d.firmaNombre || FIRMA_BASE.nombre}.`;
        const F = FIRMA_CORREO;
        const texto = `${cuerpo}\n\n${F.unidad}\n${F.cargo}\n${F.direccion}\n${F.telefono}\n${F.web}`;
        const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;white-space:pre-wrap">${esc(cuerpo)}</div>
<table style="margin-top:14px;font-family:Arial,sans-serif;border-collapse:collapse"><tr>
<td style="padding-right:14px;vertical-align:middle"><img src="${F.logo}" alt="SAR" width="150" style="display:block;border:0"></td>
<td style="vertical-align:middle;font-size:12px;color:#555;line-height:1.4"><b style="color:#1A3668;font-size:14px">${esc(F.unidad)}</b><br><b>${esc(F.cargo)}</b><br>${esc(F.direccion)}<br>${esc(F.telefono)}<br>${esc(F.web)}</td></tr></table>`;
        return { subject: rc, text: texto, html };
    }

    // ---------------------------------------------------------------
    // PDF del acta
    // ---------------------------------------------------------------
    let pdfLibPromesa = null;
    function cargarPDFLib() {
        if (window.PDFLib) return Promise.resolve(window.PDFLib);
        if (!pdfLibPromesa) pdfLibPromesa = new Promise((ok, mal) => {
            const s = document.createElement('script'); s.src = PDFLIB_URL; s.onload = () => ok(window.PDFLib);
            s.onerror = () => { pdfLibPromesa = null; mal(new Error('No se pudo cargar el generador de PDF (revisa tu conexión).')); };
            document.head.appendChild(s);
        });
        return pdfLibPromesa;
    }
    /** Firma y timbre de la contraparte técnica (imagen del modelo vigente de la Corporación). */
    async function cargarFirma() { try { const r = await fetch('assets/firma-contraparte-mariel.png'); if (!r.ok) return null; return new Uint8Array(await r.arrayBuffer()); } catch (e) { return null; } }
    async function cargarLogo() { try { const r = await fetch('assets/logo-corpo-melipilla.jpg'); if (!r.ok) return null; return new Uint8Array(await r.arrayBuffer()); } catch (e) { return null; } }

    /** Productos recibidos (acumulado del SAR) para el acta: descripción + cantidad. */
    function lineasRecibidas(oc, centro) { return lineasActa(oc, centro).filter(l => l.recibido > 0); }
    const miles = (n) => String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const fechaCorta = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };

    /** Reproduce "RECEPCIÓN CONFORME PRODUCTO O SERVICIO (PARCIAL)" del modelo de la Corporación. */
    async function generarActaPDF(oc, d, centro, { PDFLib, logoBytes, firmaBytes }) {
        const { PDFDocument, StandardFonts, rgb } = PDFLib;
        const doc = await PDFDocument.create();
        doc.setTitle(`Recepción conforme OC ${oc.numeroOC}`); doc.setAuthor('Corporación Municipal de Melipilla'); doc.setCreator('Sistema de inventario SAR');
        const F = await doc.embedFont(StandardFonts.Helvetica), FB = await doc.embedFont(StandardFonts.HelveticaBold);
        let firmaImg = null; if (firmaBytes && d.conFirma !== false && /quintanilla/i.test(d.contraparte || CONTRAPARTE_BASE)) { try { firmaImg = await doc.embedPng(firmaBytes); } catch (e) { firmaImg = null; } }
        let logo = null; if (logoBytes) { try { logo = await doc.embedJpg(logoBytes); } catch (e) { try { logo = await doc.embedPng(logoBytes); } catch (e2) { logo = null; } } }
        const W = 612, H = 792, ML = 84, MR = 552, negro = rgb(0, 0, 0);
        const seguro = (font, s) => { const set = font.getCharacterSet(); return Array.from(String(s == null ? '' : s).replace(/³/g, '3').replace(/²/g, '2').replace(/\s+/g, ' ')).map(c => set.includes(c.codePointAt(0)) ? c : '?').join(''); };
        let page = doc.addPage([W, H]);
        const T = (s, x, yy, size, bold) => page.drawText(seguro(bold ? FB : F, s), { x, y: H - yy, size, font: bold ? FB : F, color: negro });
        const ancho = (s, size, bold) => (bold ? FB : F).widthOfTextAtSize(seguro(bold ? FB : F, s), size);
        const envolver = (s, size, bold, maxW) => { const out = []; let cur = ''; for (const w of String(s).split(' ')) { const t = cur ? cur + ' ' + w : w; if (ancho(t, size, bold) <= maxW || !cur) cur = t; else { out.push(cur); cur = w; } } if (cur) out.push(cur); return out; };
        const centrar = (s, size, bold, yy, x0, x1) => T(s, (x0 + x1 - ancho(s, size, bold)) / 2, yy, size, bold);
        if (logo) { const h = 66, w = logo.width * h / logo.height; page.drawImage(logo, { x: ML, y: H - 62 - h, width: w, height: h }); }
        const titulo = 'RECEPCIÓN CONFORME PRODUCTO O SERVICIO' + (d.parcial ? ' PARCIAL' : ' TOTAL');
        centrar(titulo, 10, true, 100, ML + 90, MR + 20);
        let y = 150;
        T('DATOS DEL PROVEEDOR', 160, y, 10.5, true); y += 24;
        envolver('Nombre de la empresa: ' + (oc.proveedor || ''), 10.5, true, MR - ML + 8).forEach((t, i) => { T(t, ML, y, 10.5, true); y += i >= 0 ? 15 : 0; }); y += 7;
        T('RUT: ' + (oc.rutProveedor || ''), ML, y, 10.5, true); y += 22;
        T('Orden de Compra: ' + (oc.numeroOC || ''), ML, y, 10.5, true); y += 22;
        T(`Con fecha ${fechaCorta(d.fecha)}, en calidad de contraparte técnica, certifico lo siguiente:`, ML, y, 10.5, false); y += 22;
        // Caja con lo recibido (se parte en otra página si es muy larga)
        const items = (d.lineas && d.lineas.length ? d.lineas : lineasRecibidas(oc, centro)).map(l => envolver(`${String(l.producto).toUpperCase()} (CANTIDAD:${miles(l.recibido)})`, 10.5, false, MR - ML - 44));
        const encab = (d.encabezado && String(d.encabezado).trim()) || `Que se recibió conforme en forma ${d.parcial ? 'Parcial' : 'Total'} de los productos, donde se recibió lo siguiente:`;
        const caja = (x0, x1, yTop, yBot) => { const t = 0.8; [[x0, yTop, x1, yTop], [x0, yBot, x1, yBot], [x0, yTop, x0, yBot], [x1, yTop, x1, yBot]].forEach(([a, b, c, e]) => page.drawLine({ start: { x: a, y: H - b }, end: { x: c, y: H - e }, thickness: t, color: negro })); };
        let top = y, cy = y + 16; T(encab, ML + 6, cy, 8.5, false); cy += 16;
        items.forEach(ls => {
            const alto = ls.length * 13.5 + 8;
            if (cy + alto > H - 120) { caja(ML, MR, top, cy + 2); page = doc.addPage([W, H]); top = 60; cy = 76; T(`Recepción conforme OC ${oc.numeroOC} (continuación)`, ML + 6, cy, 8.5, true); cy += 16; }
            page.drawCircle({ x: ML + 26, y: H - cy + 3, size: 2.2, color: negro });
            ls.forEach((t, i) => T(t, ML + 40, cy + i * 13.5, 10.5, false)); cy += alto;
        });
        if (d.observaciones) { envolver('Observaciones: ' + d.observaciones, 8.5, false, MR - ML - 12).forEach(t => { T(t, ML + 6, cy, 8.5, false); cy += 11; }); cy += 4; }
        caja(ML, MR, top, cy + 2);
        let yf = cy + 80; if (yf > H - 90) { page = doc.addPage([W, H]); yf = 160; }
        if (firmaImg) { const w = 196, h = w * firmaImg.height / firmaImg.width; page.drawImage(firmaImg, { x: (W - w) / 2, y: H - yf - 4, width: w, height: h }); }
        else page.drawLine({ start: { x: 190, y: H - yf }, end: { x: 420, y: H - yf }, thickness: 0.8, color: negro });
        centrar('Firma contraparte técnica', 10.5, false, yf + 24, 0, W);
        centrar('Nombre Contraparte Técnica: ' + (d.contraparte || CONTRAPARTE_BASE), 10.5, false, yf + 46, 0, W);
        return await doc.save();
    }

    const aBase64 = (bytes) => { let s = ''; const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };

    /** Encabezado por defecto del acta según Total/Parcial y si corresponde al saldo de cierre (editable). */
    const encabezadoBase = (parcial, esComplemento) => {
        if (parcial) return 'Que se recibió conforme en forma Parcial de los productos, donde se recibió lo siguiente:';
        if (esComplemento) return 'Que se recibió conforme el saldo pendiente de los productos (completando en forma Total la orden de compra), donde se recibió lo siguiente:';
        return 'Que se recibió conforme en forma Total de los productos, donde se recibió lo siguiente:';
    };
    const escA = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    /** Tabla editable del detalle del acta: incluir, producto y cantidad. */
    function detalleHTML(lineas, pre) {
        return `<div class="rc-det" id="${pre}-det"><div class="rc-det-cab"><span></span><span>Producto (como saldrá en el acta)</span><span>Cantidad</span></div>${lineas.map((l, i) => `<div class="rc-det-fila"><input type="checkbox" class="${pre}-inc" checked title="Incluir en el acta"><input type="text" class="${pre}-prod" value="${escA(l.producto)}"><input type="number" min="0" class="${pre}-cant" value="${l.recibido}"></div>`).join('')}</div>`;
    }
    function leerDetalle(root, pre) {
        const inc = [...root.querySelectorAll('.' + pre + '-inc')], pr = [...root.querySelectorAll('.' + pre + '-prod')], ca = [...root.querySelectorAll('.' + pre + '-cant')];
        return inc.map((c, i) => ({ on: c.checked, producto: (pr[i].value || '').trim(), recibido: Math.max(0, Number(ca[i].value) || 0) })).filter(l => l.on && l.producto && l.recibido > 0).map(l => ({ producto: l.producto, recibido: l.recibido }));
    }
    function bajar(bytes, nombre) {
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
    }

    // ---------------------------------------------------------------
    // Interfaz
    // ---------------------------------------------------------------
    function abrir(ctx) {
        const { oc, modal, toast } = ctx; const centro = ctx.centroPropio || 'SAR';
        const cfg = (ctx.config && ctx.config.recepcionConforme) || {};
        const to = (cfg.to && cfg.to.length) ? cfg.to : DESTINATARIOS_BASE.to, cc = (cfg.cc && cfg.cc.length) ? cfg.cc : DESTINATARIOS_BASE.cc;
        const lin = lineasActa(oc, centro), pend = lin.reduce((t, l) => t + Math.max(0, l.pedido - l.recibido), 0);
        const activas = recsActivas(oc), pendConf = recsPendientesDeConforme(oc);
        const yaHuboConforme = !!((Array.isArray(oc.recepcionesConformes) && oc.recepcionesConformes.length) || oc.recepcionConforme);
        let recsSel = ctx.rec && !ctx.rec.anulada
            ? [ctx.rec]
            : (Array.isArray(ctx.recIds) && ctx.recIds.length
                ? activas.filter(r => ctx.recIds.includes(r.recId))
                : (pendConf.length ? pendConf : (activas.length ? [activas[activas.length - 1]] : [])));
        const esComplementoDe = (sel) => pend === 0 && (yaHuboConforme || activas.length > 1) && sel.length > 0 && sel.length < activas.length;
        const baseActaDe = (sel) => sel.length === 1 ? nombreBaseActa(oc, { rec: sel[0], evitarColision: true }) : nombreBaseActa(oc, { siguiente: true });
        const fechaDe = (sel) => {
            const ult = sel.filter(r => r && r.fecha).slice(-1)[0] || activas.filter(r => r && r.fecha).slice(-1)[0];
            return (ult && /^\d{4}-\d{2}-\d{2}/.test(String(ult.fecha)) ? String(ult.fecha).slice(0, 10) : '') || hoyISO();
        };
        const fechaRec = fechaDe(recsSel);
        const guiasIni = guiasDeRecepciones(oc, recsSel);
        const lineasIni = recsSel.length ? lineasDeRecepciones(oc, recsSel, centro) : lin.filter(l => l.recibido > 0);
        const esCompIni = esComplementoDe(recsSel);
        const faltantesAb = incidenciasAbiertas(oc).filter(i => String(i.tipo || '').toUpperCase() === 'FALTANTE');
        const noFaltantesAb = incidenciasAbiertas(oc).filter(i => String(i.tipo || '').toUpperCase() !== 'FALTANTE');
        const avisoIncHTML = (parcial) => {
            if (!faltantesAb.length && !noFaltantesAb.length) return '';
            if (parcial && faltantesAb.length && !noFaltantesAb.length) {
                return `<div class="cierre-hint" id="rc-inc-info" style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;margin:6px 0;color:#334155">Hay ${faltantesAb.length} incidencia(s) abierta(s) por <b>Faltante</b>. Puedes emitir esta recepción conforme parcial solo por lo recibido; el faltante seguirá abierto en la orden hasta que llegue el saldo pendiente.</div>`;
            }
            if (!parcial && faltantesAb.length) {
                return `<div class="cierre-hint" id="rc-inc-info" style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:8px 10px;margin:6px 0;color:#92400e">Hay ${faltantesAb.length} incidencia(s) abierta(s) por <b>Faltante</b>: para emitir recepción conforme Total debes recibir el saldo pendiente o resolverla(s) primero.</div>`;
            }
            return '';
        };
        const resumenAlcanceHTML = () => {
            if (!recsSel.length) return '';
            const etiquetas = recsSel.map(r => `${r.recId}${r.guia ? ' · guía ' + r.guia : ''} (${num(r.unidades)} u.)`).join(', ');
            const notaAislada = activas.length > recsSel.length ? ' Solo incluye lo recién llegado en esta entrega (sin repetir recepciones ya conformadas).' : '';
            const selectorMulti = (!ctx.rec && pendConf.length > 1)
                ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:8px">${pendConf.map(r => `<label class="soc-toggle" style="margin:0"><input type="checkbox" class="rc-rec-chk" value="${esc(r.recId)}"${recsSel.some(x => x.recId === r.recId) ? ' checked' : ''}> ${esc(r.recId)}${r.guia ? ' (guía ' + esc(r.guia) + ')' : ''}</label>`).join('')}</div>`
                : '';
            return `<div class="cierre-hint" id="rc-alcance" style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;margin:6px 0;color:#1e293b"><b>Alcance:</b> ${esc(etiquetas)}.${esc(notaAislada)} <span style="color:#64748b">Archivo: <b>${esc(baseActaDe(recsSel))}.pdf</b></span>${selectorMulti}</div>`;
        };
        const filaDoc = (tipo, num) => `<div class="rc-doc"><div class="soc-fila"><label>Documento<select class="rc-dt"><option value="GUIA"${tipo !== 'FACTURA' ? ' selected' : ''}>Guía de despacho</option><option value="FACTURA"${tipo === 'FACTURA' ? ' selected' : ''}>Factura</option></select></label><label>N° del documento<input type="text" class="rc-dn" value="${esc(num || '')}" autocomplete="off"></label></div><div class="rc-doc-f"><label>PDF<input type="file" class="rc-df" accept="application/pdf"></label><button type="button" class="btn btn-outline btn-sm rc-dq" aria-label="Quitar este documento"><i class="ph-bold ph-trash"></i> Quitar</button></div></div>`;
        const f = (id, et, v, tipo, extra) => `<label>${et}<input type="${tipo || 'text'}" id="${id}" value="${esc(v == null ? '' : v)}" ${extra || ''}></label>`;
        const ov = modal('Recepción conforme', `
            <p class="cierre-hint">Genera el acta de recepción conforme y envía el correo con el acta y la guía/factura. Revisa los destinatarios.</p>
            ${resumenAlcanceHTML()}
            <div class="rc-docs-cab"><b>Guías o facturas del proveedor</b><small>Si la entrega llegó en varias guías, agrega una por cada una con su PDF.</small></div>
            <div id="rc-docs">${guiasIni.map(n => filaDoc('GUIA', n)).join('')}</div>
            <button type="button" class="btn btn-outline btn-sm rc-doc-add" id="rc-doc-add"><i class="ph-bold ph-plus"></i> Agregar otra guía o factura</button>
            <div class="soc-fila">${f('rc-fec', '¿Con qué fecha se emite el acta?', fechaRec, 'date')}</div>
            <p class="cierre-hint" id="rc-fec-ayuda">${fechaRec !== hoyISO() ? `Se propone el <b>${fechaCorta(fechaRec)}</b>, día en que se registró la recepción de los productos (hoy es ${fechaCorta(hoyISO())}). ` : ''}Si los productos llegaron otro día, cambia la fecha: el acta llevará la fecha que indiques. <a href="#" id="rc-fec-hoy">Usar hoy</a></p>
            <label>Tipo de recepción<select id="rc-parcial"><option value="0"${pend > 0 ? '' : ' selected'}>${esCompIni ? 'Total (completa el saldo pendiente de la orden)' : 'Total'}</option><option value="1"${pend > 0 ? ' selected' : ''}>Parcial${pend > 0 ? ` (faltan ${pend} unidades)` : ''}</option></select></label>
            <div id="rc-inc-wrap">${avisoIncHTML(pend > 0)}</div>
            <label>Encabezado del acta (editable)<textarea id="rc-enc" rows="2">${escA(encabezadoBase(pend > 0, esCompIni))}</textarea></label>
            <p class="cierre-hint">Detalle del acta: quita, corrige o cambia cantidades. Se ve igual en el PDF.</p>
            <div id="rc-det-wrap">${detalleHTML(lineasIni, 'rc')}</div>
            ${f('rc-ct', 'Contraparte técnica (firma del acta)', CONTRAPARTE_BASE)}
            <p class="cierre-hint">El acta lleva siempre la firma y timbre de la contraparte técnica.</p>
            <div class="soc-fila">${f('rc-fn', 'Correo firmado por', FIRMA_BASE.nombre)}${f('rc-fc', 'Cargo', FIRMA_BASE.cargo)}</div>
            <label>Observaciones (opcional)<textarea id="rc-obs" rows="2"></textarea></label>
            <label class="soc-toggle"><input type="checkbox" id="rc-enviar" checked> Enviar correo con el acta y la guía/factura a la lista</label>
            <label>Para<input type="text" id="rc-to" value="${esc(to.join(', '))}"></label>
            <label>Cc<input type="text" id="rc-cc" value="${esc(cc.join(', '))}"></label>
            <div id="rc-error" class="cierre-error"></div>`, async (o) => {
            const g = (id) => (o.querySelector('#' + id) || {}).value || '';
            const docs = [...o.querySelectorAll('#rc-docs .rc-doc')].map(r => ({ tipo: r.querySelector('.rc-dt').value, numero: r.querySelector('.rc-dn').value.trim(), archivo: (r.querySelector('.rc-df').files || [])[0] || null }));
            const tipos = [...new Set(docs.map(x => x.tipo))];
            const recIdsSel = recsSel.map(r => r.recId).filter(Boolean);
            const esComp = esComplementoDe(recsSel);
            const baseActa = baseActaDe(recsSel);
            const nomPDF = `${baseActa}.pdf`;
            const d = { docs, tipoDoc: tipos.length === 1 ? tipos[0] : 'MIXTO', numeroDoc: docs.map(x => x.numero).filter(Boolean).join(', '), fecha: g('rc-fec') || hoyISO(), archivo: (docs[0] || {}).archivo || null, parcial: (o.querySelector('#rc-parcial') || {}).value === '1',
                esComplemento: esComp, nombreBase: baseActa, recIds: recIdsSel, alcance: recIdsSel.length ? 'RECEPCION' : 'OC',
                contraparte: g('rc-ct').trim() || CONTRAPARTE_BASE, conFirma: true, firmaNombre: g('rc-fn').trim() || FIRMA_BASE.nombre, firmaCargo: g('rc-fc').trim() || FIRMA_BASE.cargo, observaciones: g('rc-obs').trim(), to: lista(g('rc-to')), cc: lista(g('rc-cc')), encabezado: g('rc-enc').trim(), lineas: leerDetalle(o, 'rc') };
            const err = validar(oc, d, centro);
            if (!d.fecha) err.push('Indica la fecha del acta.');
            if (!d.lineas.length) err.push('El detalle del acta no puede quedar vacío.');
            if (!docs.length) err.push('Agrega al menos una guía o factura.');
            o.querySelector('#rc-error').innerHTML = err.map(e => `<div>${esc(e)}</div>`).join('');
            if (err.length) return false;
            /* v21.221: cuadro de carga mientras se arma el acta, se envía el correo y se guarda */
            const enviarSel = (o.querySelector('#rc-enviar') || {}).checked !== false;
            const prog = window.SAR_Progreso ? window.SAR_Progreso.iniciar('Registrando la recepción conforme…', ['Armando el acta en PDF…']) : null, paso = (t) => { if (prog) prog.paso(t); };
            o.style.visibility = 'hidden';
            try {
            const PDFLib = await cargarPDFLib(); const logoBytes = await cargarLogo(); const firmaBytes = await cargarFirma();
            const acta = await generarActaPDF(oc, d, centro, { PDFLib, logoBytes, firmaBytes });
            const usados = new Set(), docsB = [];
            for (const x of d.docs) { let nom = nombreAdjunto(x.tipo, x.numero), k = 2; while (usados.has(nom)) nom = nombreAdjunto(x.tipo, x.numero + '-' + (k++)); usados.add(nom); docsB.push({ ...x, nombre: nom, bytes: new Uint8Array(await x.archivo.arrayBuffer()) }); }
            const adj = [{ name: nomPDF, mime: 'application/pdf', base64: aBase64(acta) }, ...docsB.map(x => ({ name: x.nombre, mime: 'application/pdf', base64: aBase64(x.bytes) }))];
            const cualDocs = docsB.length > 1 ? `${docsB.length} documentos` : (d.tipoDoc === 'FACTURA' ? 'factura' : 'guía'), listaDocs = docsB.map(x => `${x.tipo === 'FACTURA' ? 'factura' : 'guía'} N° ${x.numero}`).join(', ');
            const enviar = enviarSel;
            if (enviar) paso(`Enviando el correo a ${d.to.length + d.cc.length} destinatario(s)…`);
            const correo = enviar ? await ctx.enviarCorreo(d.to, armarCorreo(oc, d, centro), { cc: d.cc, attachments: adj, respaldo: true }) : { estado: 'no_enviado', detalle: 'Se emitió sin enviar el correo.', destinatarios: [], cc: [] };
            paso(docsB.length > 1 ? `Guardando el acta y los ${docsB.length} documentos en la orden…` : 'Guardando el acta y la guía/factura en la orden…');
            if (ctx.guardarArchivo) {
                try {
                    const catActa = recIdsSel.length === 1 ? `Recepción conforme ${recIdsSel[0]}` : 'Recepción conforme';
                    if (ctx.eliminarCategoria && recIdsSel.length === 1) await ctx.eliminarCategoria(oc.id, catActa);
                    await ctx.guardarArchivo(oc.id, { nombre: nomPDF, categoria: catActa, bytes: acta });
                    for (const x of docsB) await ctx.guardarArchivo(oc.id, { nombre: x.nombre, categoria: x.tipo === 'FACTURA' ? 'Factura' : 'Guía de despacho', bytes: x.bytes });
                }
                catch (e) { toast('Archivos no guardados', e.message || String(e), 'warning'); }
            }
            if (!enviar) { bajar(acta, nomPDF); toast('Acta emitida', 'Quedó guardada en la orden. No se envió correo.', 'success'); }
            if (correo.estado === 'borrador') { bajar(acta, nomPDF); docsB.forEach(x => bajar(x.bytes, x.nombre)); toast('Adjunta los archivos', `El envío automático no está configurado: se descargaron el acta y ${docsB.length > 1 ? 'los ' + docsB.length + ' documentos' : 'la guía/factura'}; adjúntalos al borrador.`, 'warning'); }
            const resumen = { estado: correo.estado, to: correo.destinatarios || d.to, cc: correo.cc || d.cc, detalle: correo.detalle || '', fecha: hoyISO() };
            const confId = `rc-${Date.now()}`;
            const entrada = { id: confId, recIds: recIdsSel, nombreBase: baseActa, nombreArchivo: nomPDF, alcance: d.alcance, fecha: d.fecha, por: ctx.usuario, recibe: d.firmaNombre, contraparte: d.contraparte, conFirma: true, tipoDoc: d.tipoDoc, numeroDoc: d.numeroDoc, documentos: docsB.map(x => ({ tipo: x.tipo, numero: x.numero, archivo: x.nombre })), parcial: d.parcial, esComplemento: esComp, observaciones: d.observaciones, encabezado: d.encabezado, lineas: d.lineas, correo: resumen };
            const etqRecs = recIdsSel.length ? ` (${recIdsSel.join(', ')})` : '';
            const textoEv = `Recepción conforme registrada${etqRecs} (${listaDocs})${d.parcial ? ', parcial' : (esComp ? ', cierre de saldo pendiente' : '')}. Archivo: ${nomPDF}. Correo: ${correo.estado}${correo.detalle ? ' — ' + correo.detalle : ''}.`;
            paso('Registrando la recepción en la orden…');
            const ocRef = fs().doc(fs().collection(db(), 'Seguimiento_OC'), oc.id);
            const snapF = await fs().getDoc(ocRef);
            const fresca = (snapF && snapF.exists && snapF.exists()) ? snapF.data() : oc;
            const prevHist = Array.isArray(fresca.recepcionesConformes) ? fresca.recepcionesConformes.slice() : (fresca.recepcionConforme ? [{ id: 'rc-prev', ...fresca.recepcionConforme }] : []);
            const setSel = new Set(recIdsSel);
            const recsAct = (Array.isArray(fresca.recepciones) ? fresca.recepciones : []).map(r => {
                if (!r || !setSel.has(r.recId)) return r;
                return {
                    ...r,
                    conforme: {
                        ...(r.conforme || {}),
                        fecha: d.fecha, tipoDoc: d.tipoDoc, numeroDoc: d.numeroDoc, contraparte: d.contraparte,
                        parcial: d.parcial, conFirma: true, observaciones: d.observaciones, encabezado: d.encabezado,
                        alcance: 'RECEPCION', nombreBase: baseActa, nombreArchivo: nomPDF, conformidadId: confId,
                        enviada: true, correo: resumen,
                        ...(recIdsSel.length === 1 ? { lineas: d.lineas.map(l => ({ producto: l.producto, cantidad: l.recibido })) } : {})
                    }
                };
            });
            await fs().updateDoc(ocRef, { recepcionConforme: entrada, recepcionesConformes: [...prevHist, entrada], ...(recsAct.length ? { recepciones: recsAct } : {}), actualizadoEn: fs().serverTimestamp() });
            // v21.351: solo genera el Word/PDF de la(s) recepción(es) cubiertas por ESTA conformidad (sin pisar entregas previas)
            try {
                const R = window.SAR_RecepConf;
                if (R && R.guardarEnOrden && recIdsSel.length) {
                    const ocAct = { ...fresca, id: oc.id, recepcionConforme: entrada, recepciones: recsAct };
                    for (const rec of recsAct.filter(r => r && !r.anulada && setSel.has(r.recId))) {
                        await R.guardarEnOrden({ oc: ocAct, rec, guardarArchivo: ctx.guardarArchivo, eliminarCategoria: ctx.eliminarCategoria }, d.parcial, { alcance: 'RECEPCION', soloWord: recIdsSel.length === 1 });
                    }
                }
            } catch (e) { /* el acta PDF principal ya quedó guardada */ }
            paso('Dejando el registro en la bitácora…');
            await fs().setDoc(fs().doc(fs().collection(db(), 'Seguimiento_OC', oc.id, 'Eventos')), { tipo: 'CONFORME', texto: textoEv, autor: ctx.usuario, fecha: fs().serverTimestamp(), recIds: recIdsSel, nombreArchivo: nomPDF, parcial: d.parcial, correo: { estado: correo.estado, destinatarios: [...(correo.destinatarios || []), ...(correo.cc || [])], detalle: correo.detalle || '' } });
            if (correo.estado === 'enviado') toast('Correo enviado', `Acta ${nomPDF} y ${cualDocs} enviadas a ${(correo.destinatarios || []).length + (correo.cc || []).length} destinatario(s).`, 'success');
            else if (correo.estado === 'programado') toast('Correo programado', correo.detalle, 'info');
            else if (correo.estado !== 'borrador' && enviar) toast('Revisa el correo', correo.detalle || 'El correo no se pudo enviar.', 'error');
            if (prog) prog.listo('Recepción conforme registrada', { aviso: false });
            } catch (e) { if (prog) prog.error(); o.style.visibility = ''; throw e; }
        });
        try {
            const box = ov.querySelector('#rc-docs'), quitar = () => { const n = box.querySelectorAll('.rc-doc').length; box.querySelectorAll('.rc-dq').forEach(b => { b.hidden = n < 2; }); };
            ov.querySelector('#rc-doc-add').addEventListener('click', () => { if (box.querySelectorAll('.rc-doc').length >= 12) { toast('Máximo 12', 'Una recepción conforme admite hasta 12 guías o facturas.', 'warning'); return; } box.insertAdjacentHTML('beforeend', filaDoc('GUIA', '')); quitar(); const ult = box.lastElementChild.querySelector('.rc-dn'); if (ult) ult.focus(); });
            box.addEventListener('click', (ev) => { const b = ev.target.closest('.rc-dq'); if (b) { b.closest('.rc-doc').remove(); quitar(); } }); quitar();
            ov.querySelectorAll('.rc-rec-chk').forEach(chk => chk.addEventListener('change', () => {
                const elegidas = [...ov.querySelectorAll('.rc-rec-chk')].filter(c => c.checked).map(c => c.value);
                if (!elegidas.length) { chk.checked = true; return; }
                recsSel = pendConf.filter(r => elegidas.includes(r.recId));
                box.innerHTML = guiasDeRecepciones(oc, recsSel).map(n => filaDoc('GUIA', n)).join(''); quitar();
                const fecInp = ov.querySelector('#rc-fec'); if (fecInp) fecInp.value = fechaDe(recsSel);
                const dw = ov.querySelector('#rc-det-wrap'); if (dw) dw.innerHTML = detalleHTML(lineasDeRecepciones(oc, recsSel, centro), 'rc');
                const enc = ov.querySelector('#rc-enc'), selP = ov.querySelector('#rc-parcial');
                if (enc && selP) enc.value = encabezadoBase(selP.value === '1', esComplementoDe(recsSel));
            }));
        } catch (e) { /* sin documentos múltiples */ }
        try {
            const sel = ov.querySelector('#rc-parcial'), enc = ov.querySelector('#rc-enc'), incWrap = ov.querySelector('#rc-inc-wrap');
            let tocado = false; enc.addEventListener('input', () => { tocado = true; });
            sel.addEventListener('change', () => {
                const esP = sel.value === '1';
                if (!tocado) enc.value = encabezadoBase(esP, esComplementoDe(recsSel));
                if (incWrap) incWrap.innerHTML = avisoIncHTML(esP);
            });
        } catch (e) { /* sin sincronía */ }
        try { const h = ov && ov.querySelector('#rc-fec-hoy'); if (h) h.addEventListener('click', (ev) => { ev.preventDefault(); ov.querySelector('#rc-fec').value = hoyISO(); }); } catch (e) { /* sin atajo */ }
        return ov;
    }

    /** Rehace el acta de una recepción conforme ya registrada con el modelo vigente y la guarda en la orden. */
    async function regenerar(ctx) {
        const { oc, toast } = ctx; const centro = ctx.centroPropio || 'SAR', rc = oc.recepcionConforme;
        if (!rc) throw new Error('Esta orden aún no tiene recepción conforme registrada.');
        const lin = lineasActa(oc, centro), pend = lin.reduce((t, l) => t + Math.max(0, l.pedido - l.recibido), 0);
        const d = { fecha: rc.fecha || hoyISO(), parcial: typeof rc.parcial === 'boolean' ? rc.parcial : pend > 0, observaciones: rc.observaciones || '', contraparte: rc.contraparte || CONTRAPARTE_BASE, conFirma: true, encabezado: rc.encabezado || '', lineas: rc.lineas || null };
        const prog = window.SAR_Progreso.iniciar('Regenerando la recepción conforme…', ['Armando el documento con el modelo vigente…']);
        try {
        const PDFLib = await cargarPDFLib(); const logoBytes = await cargarLogo(); const firmaBytes = await cargarFirma();
        const acta = await generarActaPDF(oc, d, centro, { PDFLib, logoBytes, firmaBytes });
        bajar(acta, nombreActa(oc));
        if (ctx.guardarArchivo) await ctx.guardarArchivo(oc.id, { nombre: nombreActa(oc), categoria: 'Recepción conforme (modelo vigente)', bytes: acta });
        await fs().setDoc(fs().doc(fs().collection(db(), 'Seguimiento_OC', oc.id, 'Eventos')), { tipo: 'CONFORME', texto: 'Acta de recepción conforme regenerada con el modelo vigente (la versión anterior se conserva en los archivos).', autor: ctx.usuario || 'Usuario', fecha: fs().serverTimestamp() });
        prog.listo(`${nombreActa(oc)} regenerada y guardada en la orden`, { informe: true });
        } catch (e) { prog.error(); throw e; }
    }

    /** Edita los datos de una recepción conforme ya registrada (fecha, guía/factura, contraparte, parcial, observaciones, quien recibe),
     *  rehace el acta y reemplaza el archivo guardado en la orden. Los productos y cantidades siguen lo recibido en la orden. */
    async function editar(ctx) {
        const { oc, toast } = ctx, centro = ctx.centroPropio || 'SAR', rc = oc.recepcionConforme;
        if (!rc) { toast('Sin recepción conforme', 'Esta orden aún no tiene recepción conforme registrada.', 'warning'); return; }
        const e = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const ov = document.createElement('div'); ov.className = 'cierre-overlay';
        ov.innerHTML = `<div class="cierre-box" role="dialog" aria-modal="true"><h3>Editar recepción conforme</h3>
            <p class="cierre-hint">Al guardar se rehace el acta con estos datos y reemplaza el archivo de la orden. Puedes corregir encabezado, productos y cantidades.</p>
            <div class="soc-fila"><label>Fecha<input type="date" id="rce-fecha" value="${e(rc.fecha || hoyISO())}"></label><label>Documento<select id="rce-tipo"><option value="GUIA"${rc.tipoDoc !== 'FACTURA' ? ' selected' : ''}>Guía de despacho</option><option value="FACTURA"${rc.tipoDoc === 'FACTURA' ? ' selected' : ''}>Factura</option></select></label><label>N° del documento<input id="rce-num" value="${e(rc.numeroDoc || '')}"></label></div>
            <div class="soc-fila"><label>Contraparte técnica<input id="rce-ct" value="${e(rc.contraparte || CONTRAPARTE_BASE)}"></label><label>Quien recibe (firma del correo)<input id="rce-rec" value="${e(rc.recibe || '')}"></label></div>
            <label class="soc-toggle"><input type="checkbox" id="rce-par"${rc.parcial ? ' checked' : ''}> Recepción parcial</label>
            <label>Encabezado del acta<textarea id="rce-enc" rows="2">${e(rc.encabezado || encabezadoBase(!!rc.parcial))}</textarea></label>
            <p class="cierre-hint">Detalle del acta (corrige productos y cantidades):</p>
            ${detalleHTML((rc.lineas && rc.lineas.length) ? rc.lineas : lineasActa(oc, centro).filter(l => l.recibido > 0), 'rce')}
            <label>Observaciones<textarea id="rce-obs" rows="3">${e(rc.observaciones || '')}</textarea></label>
            <div class="cierre-acciones"><button type="button" class="btn btn-outline" id="rce-x">Cancelar</button><button type="button" class="btn btn-primary" id="rce-ok">Guardar y rehacer el acta</button></div></div>`;
        document.body.appendChild(ov);
        const q = (s) => ov.querySelector(s); q('#rce-x').addEventListener('click', () => ov.remove());
        { let t = false; q('#rce-enc').addEventListener('input', () => { t = true; }); q('#rce-par').addEventListener('change', () => { if (!t) q('#rce-enc').value = encabezadoBase(q('#rce-par').checked); }); }
        q('#rce-ok').addEventListener('click', async () => {
            const nuevo = { ...rc, fecha: q('#rce-fecha').value || rc.fecha, tipoDoc: q('#rce-tipo').value, numeroDoc: q('#rce-num').value.trim(), contraparte: q('#rce-ct').value.trim() || CONTRAPARTE_BASE, recibe: q('#rce-rec').value.trim(), parcial: q('#rce-par').checked, observaciones: q('#rce-obs').value.trim(), encabezado: q('#rce-enc').value.trim(), lineas: leerDetalle(ov, 'rce'), editadaPor: ctx.usuario, editadaEn: hoyISO() };
            if (!nuevo.lineas.length) { toast('Detalle vacío', 'El acta debe tener al menos un producto con cantidad.', 'warning'); return; }
            if (!nuevo.numeroDoc) { toast('Falta el número', 'Indica el N° de la guía o factura.', 'warning'); return; }
            ov.remove();
            const prog = window.SAR_Progreso.iniciar('Guardando los cambios de la recepción conforme…', ['Actualizando los datos de la orden…']);
            try {
                await fs().updateDoc(fs().doc(fs().collection(db(), 'Seguimiento_OC'), oc.id), { recepcionConforme: nuevo, actualizadoEn: fs().serverTimestamp() });
                prog.paso('Rehaciendo el acta de recepción conforme…');
                const d = { fecha: nuevo.fecha, parcial: nuevo.parcial, observaciones: nuevo.observaciones, contraparte: nuevo.contraparte, conFirma: true, tipoDoc: nuevo.tipoDoc, numeroDoc: nuevo.numeroDoc, firmaNombre: nuevo.recibe, encabezado: nuevo.encabezado, lineas: nuevo.lineas };
                const PDFLib = await cargarPDFLib(); const logoBytes = await cargarLogo(); const firmaBytes = await cargarFirma();
                const acta = await generarActaPDF({ ...oc, recepcionConforme: nuevo }, d, centro, { PDFLib, logoBytes, firmaBytes });
                bajar(acta, nombreActa(oc));
                prog.paso('Reemplazando el archivo guardado en la orden…');
                if (ctx.eliminarCategoria) { await ctx.eliminarCategoria(oc.id, 'Recepción conforme'); await ctx.eliminarCategoria(oc.id, 'Recepción conforme (modelo vigente)'); }
                if (ctx.guardarArchivo) await ctx.guardarArchivo(oc.id, { nombre: nombreActa(oc), categoria: 'Recepción conforme', bytes: acta });
                await fs().setDoc(fs().doc(fs().collection(db(), 'Seguimiento_OC', oc.id, 'Eventos')), { tipo: 'CONFORME', texto: `Recepción conforme editada (${nuevo.tipoDoc === 'FACTURA' ? 'factura' : 'guía'} N° ${nuevo.numeroDoc}${nuevo.parcial ? ', parcial' : ''}). Se rehizo el acta y reemplazó el archivo anterior.`, autor: ctx.usuario, fecha: fs().serverTimestamp() });
                prog.listo('Recepción conforme actualizada y archivo reemplazado', { informe: true });
            } catch (err) { prog.error(); toast('No se guardó', err.message || String(err), 'error'); }
        });
    }

    window.SAR_RecepcionConforme = { DESTINATARIOS_BASE, cargarPDFLib, cargarLogo, cargarFirma, bajar, fechaCorta, CONTRAPARTE_BASE, FIRMA_BASE, editar, regenerar, abrir, nombreAdjunto, nombreBaseActa, nombreActa, lineasActa, lineasDeRecepciones, guiasDeRecepciones, recsActivas, idsRecepcionesCubiertas, recsPendientesDeConforme, incidenciasAbiertas, incidenciasBloqueantes, encabezadoBase, validar, armarCorreo, generarActaPDF, DESTINATARIOS_BASE };
    if (typeof module !== 'undefined') module.exports = window.SAR_RecepcionConforme;
})(window, document);
