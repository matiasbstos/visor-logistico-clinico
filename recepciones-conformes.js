/* ==========================================================================
   RECEPCIONES CONFORMES POR RECEPCIÓN (v21.29)
   Cada recepción registrada en una OC (REC-xxxx) tiene su propio documento de
   "Recepción conforme": se arma con lo que llegó en ESA recepción (productos y
   cantidades), con el mismo modelo de la Corporación, en PDF y en Word. Se puede
   editar (fecha, N° de guía/factura, contraparte, total/parcial, observaciones y las
   líneas del documento) sin tocar el stock: es solo el documento. Los cambios se
   guardan en la recepción (recepciones[].conforme) y los archivos se rehacen al
   descargarlos, así que siempre salen con los datos vigentes.
   ========================================================================== */
(function (window, document) {
    'use strict';
    const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => Number(v) || 0;
    const hoyISO = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
    const RC = () => window.SAR_RecepcionConforme, AD = () => window.SAR_ActaDoc;

    /** Líneas del documento: las editadas, o lo recibido en esa recepción (agrupado por producto). */
    function lineasDe(rec) {
        if (rec.conforme && Array.isArray(rec.conforme.lineas)) return rec.conforme.lineas.map(l => ({ producto: l.producto, recibido: num(l.cantidad) }));
        const m = new Map();
        (rec.detalle || []).forEach(d => { const k = String(d.descripcion || ''); if (!k) return; m.set(k, (m.get(k) || 0) + num(d.cantidad)); });
        return [...m.entries()].map(([producto, recibido]) => ({ producto, recibido })).filter(l => l.recibido > 0);
    }
    /** ¿Queda algo por recibir de SAR en esa orden? (para proponer Parcial/Total). */
    function hayPendiente(oc) {
        return RC().lineasActa(oc, 'SAR').some(l => num(l.pedido) > num(l.recibido));
    }
    /** Total = todo lo recibido de la orden hasta ahora; Parcial = solo lo que llegó en esa recepción. */
    function acumulado(oc) { return RC().lineasActa(oc, 'SAR').filter(l => num(l.recibido) > 0).map(l => ({ producto: l.producto, recibido: num(l.recibido) })); }
    function esMultiEntrega(oc, rec) {
        const activas = (oc && Array.isArray(oc.recepciones) ? oc.recepciones : []).filter(r => r && !r.anulada);
        if (activas.length > 1) return true;
        if (rec && rec.recId && activas.length >= 1 && !activas.some(r => r.recId === rec.recId)) return true;
        return false;
    }
    function datos(oc, rec, parcialPorDefecto, opts) {
        const c = (rec && rec.conforme) || {};
        const multi = esMultiEntrega(oc, rec);
        const alcance = (opts && opts.alcance) || c.alcance || (multi ? 'RECEPCION' : null);
        const parcial = typeof c.parcial === 'boolean' ? c.parcial : !!parcialPorDefecto;
        const d = {
            fecha: c.fecha || (rec && rec.fecha) || hoyISO(), tipoDoc: c.tipoDoc || 'GUIA', numeroDoc: c.numeroDoc != null ? c.numeroDoc : ((rec && rec.guia) || ''),
            contraparte: c.contraparte || RC().CONTRAPARTE_BASE, parcial,
            observaciones: c.observaciones || '', conFirma: c.conFirma !== false, lineas: null,
            encabezado: (c.encabezado && String(c.encabezado).trim())
                || (!parcial && multi && alcance !== 'ACUMULADO'
                    ? 'Que se recibió conforme el saldo pendiente de los productos (completando en forma Total la orden de compra), donde se recibió lo siguiente:'
                    : '')
        };
        if (alcance === 'ACUMULADO') d.lineas = acumulado(oc);
        else d.lineas = Array.isArray(c.lineas) ? lineasDe(rec) : ((d.parcial || multi) ? lineasDe(rec) : acumulado(oc));
        if (!d.lineas.length) d.lineas = lineasDe(rec);
        return d;
    }
    /** Mismo nombre del modelo: RC1298355-744-AG26.pdf (la 2.ª recepción de la orden en adelante lleva _02, _03…). */
    const nombreBase = (oc, rec) => {
        if (rec && rec.conforme && rec.conforme.nombreBase) return String(rec.conforme.nombreBase);
        const id = String((rec && rec.recId) || ''), todas = (oc && Array.isArray(oc.recepciones)) ? oc.recepciones : [];
        const pos = todas.findIndex(r => r && r.recId === id);
        const n = /^REC-\d{4}-\d{5}$|^REC-P-/.test(id)
            ? (pos >= 0 ? pos + 1 : (todas.length + 1))
            : Number(id.match(/-(\d+)$/)?.[1] || (pos >= 0 ? pos + 1 : 1));   /* folio nuevo REC-AAAA-NNNNN: _02, _03 según el orden de la recepción en la OC */
        return `RC${String((oc && oc.numeroOC) || '').replace(/[^A-Za-z0-9-]+/g, '')}${n > 1 ? '_' + String(n).padStart(2, '0') : ''}`;
    };

    async function pdf(oc, rec, parcial, opts) {
        const [PDFLib, logoBytes, firmaBytes] = await Promise.all([RC().cargarPDFLib(), RC().cargarLogo(), RC().cargarFirma()]);
        return RC().generarActaPDF(oc, datos(oc, rec, parcial, opts), 'SAR', { PDFLib, logoBytes, firmaBytes });
    }
    // El logo de la Corporación es JPG: Word lo necesita como PNG dentro del paquete.
    async function logoPNG() {
        try {
            const bytes = await RC().cargarLogo(); if (!bytes) return null;
            const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = URL.createObjectURL(new Blob([bytes])); });
            const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
            const blob = await new Promise(r => c.toBlob(r, 'image/png')); return { bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
        } catch (e) { return null; }
    }
    function cuerpoWord(oc, d, logo, firma) {
        const A = AD(), { run, par } = A, fc = RC().fechaCorta, cont = [];
        if (logo) {
            const w = Math.round(1.1 * 914400 * 1.0), h = Math.round(w * logo.h / logo.w);
            cont.push(par(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="1" name="Logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, { despues: 120 }));
        }
        cont.push(par(run('RECEPCIÓN CONFORME PRODUCTO O SERVICIO' + (d.parcial ? ' PARCIAL' : ' TOTAL'), { b: true, sz: 22 }), { jc: 'center', despues: 360 }));
        cont.push(par(run('DATOS DEL PROVEEDOR', { b: true, sz: 21 }), { jc: 'center', despues: 200 }));
        cont.push(par(run('Nombre de la empresa: ' + (oc.proveedor || ''), { b: true, sz: 21 }), { despues: 120 }));
        cont.push(par(run('RUT: ' + (oc.rutProveedor || ''), { b: true, sz: 21 }), { despues: 120 }));
        cont.push(par(run('Orden de Compra: ' + (oc.numeroOC || ''), { b: true, sz: 21 }), { despues: 120 }));
        cont.push(par(run(`Con fecha ${fc(d.fecha)}, en calidad de contraparte técnica, certifico lo siguiente:`, { sz: 21 }), { despues: 160 }));
        const celdaTxt = (t, o) => par(run(t, o), { despues: 60 });
        const items = d.lineas.map(l => par(run('• ' + String(l.producto).toUpperCase() + ` (CANTIDAD:${String(Math.round(num(l.recibido))).replace(/\B(?=(\d{3})+(?!\d))/g, '.')})`, { sz: 21 }), { ind: { left: 360, hanging: 240 }, despues: 60 })).join('');
        const encabTxt = (d.encabezado && String(d.encabezado).trim()) || `Que se recibió conforme en forma ${d.parcial ? 'Parcial' : 'Total'} de los productos, donde se recibió lo siguiente:`;
        const encab = celdaTxt(encabTxt, { sz: 17 });
        const obs = d.observaciones ? celdaTxt('Observaciones: ' + d.observaciones, { sz: 17 }) : '';
        cont.push(`<w:tbl><w:tblPr><w:tblW w:w="8640" w:type="dxa"/><w:tblBorders>${A.borde}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="8640"/></w:tblGrid><w:tr>${A.celda(8640, encab + items + obs)}</w:tr></w:tbl>`);
        cont.push(par('', { antes: 700, despues: 0 }));
        if (firma) {
            const w = Math.round(2.4 * 914400), h = Math.round(w * firma.h / firma.w);
            cont.push(par(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="2" name="Firma y timbre"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="firma.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdFirma"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, { jc: 'center', despues: 0 }));
        } else cont.push(par(run('________________________________', { sz: 21 }), { jc: 'center', despues: 40 }));
        cont.push(par(run('Firma contraparte técnica', { sz: 21 }), { jc: 'center', despues: 120 }));
        cont.push(par(run('Nombre Contraparte Técnica: ' + (d.contraparte || ''), { sz: 21 }), { jc: 'center', despues: 0 }));
        return cont;
    }
    async function docx(oc, rec, parcial, opts) {
        const logo = await logoPNG(), d = datos(oc, rec, parcial, opts);
        let firma = null;
        if (d.conFirma !== false && /quintanilla/i.test(d.contraparte || '')) {
            try { const b = await RC().cargarFirma(); if (b && b.length > 24) firma = { bytes: b, w: ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0, h: ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0 }; } catch (e) { firma = null; }
            if (firma && (!firma.w || !firma.h)) firma = null;
        }
        return AD().empaquetar(cuerpoWord(oc, d, logo, firma), logo ? logo.bytes : null, firma ? [{ id: 'rIdFirma', nombre: 'firma.png', bytes: firma.bytes }] : []);
    }
    function bajarArchivo(bytes, nombre, mime) {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: mime })); a.download = nombre; document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    }
    const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    async function descargar(oc, rec, tipo, toast, opts) {
        const prog = window.SAR_Progreso ? window.SAR_Progreso.iniciar(`Preparando la recepción conforme ${rec.recId}…`, [tipo === 'docx' ? 'Armando el documento Word…' : 'Armando el PDF…']) : null;
        try {
            const parcial = hayPendiente(oc), base = nombreBase(oc, rec);
            if (tipo === 'docx') bajarArchivo(await docx(oc, rec, parcial, opts), base + '.docx', MIME_DOCX); else bajarArchivo(await pdf(oc, rec, parcial, opts), base + '.pdf', 'application/pdf');
            if (prog) prog.listo(`${base}.${tipo} listo y descargado`, { informe: false, ms: 4000 });
        } catch (e) { if (prog) prog.error(); if (toast) toast('No se pudo generar', e.message || String(e), 'error'); }
    }

    const categoriaDe = (rec) => 'Recepción conforme ' + rec.recId;
    /** Deja el PDF y el Word de la recepción conforme dentro de los archivos de la orden (reemplaza los anteriores de esa recepción). */
    async function guardarEnOrden(ctx, parcial, opts) {
        const { oc, rec } = ctx; if (!ctx.guardarArchivo) return false;
        const base = nombreBase(oc, rec), cat = categoriaDe(rec);
        const p = parcial == null ? hayPendiente(oc) : parcial;
        if (opts && opts.soloWord) {
            const w = await docx(oc, rec, p, opts);
            await ctx.guardarArchivo(oc.id, { nombre: base + '.docx', categoria: cat, bytes: w, mime: MIME_DOCX });
            return true;
        }
        const [a, w] = [await pdf(oc, rec, p, opts), await docx(oc, rec, p, opts)];
        if (ctx.eliminarCategoria) await ctx.eliminarCategoria(oc.id, cat);
        await ctx.guardarArchivo(oc.id, { nombre: base + '.pdf', categoria: cat, bytes: a, mime: 'application/pdf' });
        await ctx.guardarArchivo(oc.id, { nombre: base + '.docx', categoria: cat, bytes: w, mime: MIME_DOCX });
        return true;
    }
    /** Fija Parcial/Total (y alcance opcional) de una recepción en la orden (solo el documento). */
    async function fijarTipo(ctx, parcial, alcance) {
        const f = fs(), ref = f.doc(f.collection(db(), 'Seguimiento_OC'), ctx.oc.id), snap = await f.getDoc(ref);
        const patch = { parcial, ...(alcance ? { alcance } : {}) };
        const recs = (snap.data().recepciones || []).map(r => r.recId === ctx.rec.recId ? { ...r, conforme: { ...(r.conforme || {}), ...patch } } : r);
        await f.updateDoc(ref, { recepciones: recs, actualizadoEn: f.serverTimestamp() });
        ctx.rec = { ...ctx.rec, conforme: { ...(ctx.rec.conforme || {}), ...patch } };
    }

    /** Ventana para editar el documento de una recepción conforme (no toca el stock). */
    function editar(ctx) {
        const { oc, rec, toast } = ctx, d = datos(oc, rec, hayPendiente(oc));
        const ov = document.createElement('div'); ov.className = 'cierre-overlay';
        const filaL = (l) => `<div class="soc-fila rce-l"><label>Producto<input class="rce-p" value="${esc(l.producto)}"></label><label>Cantidad<input class="rce-c" type="number" min="1" value="${num(l.recibido)}"></label><button type="button" class="btn btn-outline btn-sm rce-q" aria-label="Quitar">✕</button></div>`;
        ov.innerHTML = `<div class="cierre-box" role="dialog" aria-modal="true"><h3>Editar recepción conforme ${esc(rec.recId)}</h3>
            <p class="cierre-hint">Cambia solo el documento (no mueve el stock). Al guardar puedes descargar el PDF y el Word con estos datos.</p>
            <div class="soc-fila"><label>Fecha<input type="date" id="rcx-fecha" value="${esc(d.fecha)}"></label><label>Documento<select id="rcx-tipo"><option value="GUIA"${d.tipoDoc !== 'FACTURA' ? ' selected' : ''}>Guía de despacho</option><option value="FACTURA"${d.tipoDoc === 'FACTURA' ? ' selected' : ''}>Factura</option></select></label><label>N° documento<input id="rcx-num" value="${esc(d.numeroDoc)}"></label></div>
            <label>Contraparte técnica<input id="rcx-ct" value="${esc(d.contraparte)}"></label>
            <label class="soc-toggle"><input type="checkbox" id="rcx-par"${d.parcial ? ' checked' : ''}> Recepción parcial</label>
            <label class="soc-toggle"><input type="checkbox" id="rcx-firma"${d.conFirma ? ' checked' : ''}> Incluir firma de la contraparte en el PDF</label>
            <h4>Productos del documento</h4><div id="rcx-ls">${d.lineas.map(filaL).join('')}</div>
            <button type="button" class="btn btn-outline btn-sm" id="rcx-add">+ Agregar línea</button> <button type="button" class="btn btn-outline btn-sm" id="rcx-orden">Incluir los productos de la orden (cantidad pedida)</button>
            <label>Observaciones<textarea id="rcx-obs" rows="2">${esc(d.observaciones)}</textarea></label>
            <div class="cierre-acciones"><button type="button" class="btn btn-outline" id="rcx-x">Cancelar</button><button type="button" class="btn btn-primary" id="rcx-ok">Guardar cambios</button></div></div>`;
        document.body.appendChild(ov);
        const q = (s) => ov.querySelector(s);
        q('#rcx-x').addEventListener('click', () => ov.remove());
        q('#rcx-add').addEventListener('click', () => q('#rcx-ls').insertAdjacentHTML('beforeend', filaL({ producto: '', recibido: 1 })));
        q('#rcx-orden').addEventListener('click', () => {
            const ya = new Set([...ov.querySelectorAll('.rce-p')].map(i => i.value.trim().toUpperCase()));
            RC().lineasActa(oc, 'SAR').filter(l => num(l.pedido) > 0 && !ya.has(String(l.producto).trim().toUpperCase())).forEach(l => q('#rcx-ls').insertAdjacentHTML('beforeend', filaL({ producto: l.producto, recibido: num(l.pedido) })));
            toast('Productos incluidos', 'Se agregaron los productos de la orden con la cantidad pedida. Ajusta las cantidades si llegó menos.', 'info');
        });
        ov.addEventListener('click', (e) => { const b = e.target.closest('.rce-q'); if (b) b.closest('.rce-l').remove(); });
        q('#rcx-ok').addEventListener('click', async () => {
            const lineas = [...ov.querySelectorAll('.rce-l')].map(r => ({ producto: r.querySelector('.rce-p').value.trim(), cantidad: Math.floor(num(r.querySelector('.rce-c').value)) })).filter(l => l.producto && l.cantidad > 0);
            if (!lineas.length) { toast('Sin productos', 'El documento debe tener al menos un producto con cantidad.', 'warning'); return; }
            const conforme = { fecha: q('#rcx-fecha').value || d.fecha, tipoDoc: q('#rcx-tipo').value, numeroDoc: q('#rcx-num').value.trim(), contraparte: q('#rcx-ct').value.trim() || RC().CONTRAPARTE_BASE, parcial: q('#rcx-par').checked, conFirma: q('#rcx-firma').checked, observaciones: q('#rcx-obs').value.trim(), lineas, editadoPor: ctx.usuario || '', editadoEn: hoyISO() };
            const prog = window.SAR_Progreso ? window.SAR_Progreso.iniciar('Guardando la recepción conforme…', ['Guardando los cambios en la orden…']) : null;
            try {
                ov.remove();
                const f = fs(), ref = f.doc(f.collection(db(), 'Seguimiento_OC'), oc.id), snap = await f.getDoc(ref);
                const recs = (snap.data().recepciones || []).map(r => r.recId === rec.recId ? { ...r, conforme } : r);
                await f.updateDoc(ref, { recepciones: recs, actualizadoEn: f.serverTimestamp() });
                await f.setDoc(f.doc(f.collection(db(), 'Seguimiento_OC', oc.id, 'Eventos')), { tipo: 'CONFORME', texto: `Recepción conforme ${rec.recId} editada (${conforme.tipoDoc === 'FACTURA' ? 'factura' : 'guía'} N° ${conforme.numeroDoc || 's/n'}${conforme.parcial ? ', parcial' : ''}).`, autor: ctx.usuario || 'Usuario', fecha: f.serverTimestamp() });
                if (prog) prog.paso('Actualizando los archivos de la orden…');
                try { await guardarEnOrden({ ...ctx, rec: { ...rec, conforme } }, conforme.parcial); } catch (e) { toast('Archivos no actualizados', e.message || String(e), 'warning'); }
                if (prog) prog.listo(`Recepción conforme ${rec.recId} actualizada y guardada en los archivos de la orden.`, { informe: false, ms: 6000 });
            } catch (e) { if (prog) prog.error(); toast('No se guardó', e.message || String(e), 'error'); }
        });
    }

    /** Ventana que aparece al terminar de guardar una recepción: ofrece sus documentos. */
    function ofrecer(ctx) {
        const { oc, toast } = ctx; let rec = ctx.rec; const auto = hayPendiente(oc), multi = esMultiEntrega(oc, rec);
        const ov = document.createElement('div'); ov.className = 'cierre-overlay';
        ov.innerHTML = `<div class="cierre-box" role="dialog" aria-modal="true"><h3>Recepción conforme · ${esc(rec.recId)}</h3>
            <p class="cierre-hint">${ctx.desdeOrden ? 'Documentos de la última recepción registrada de la orden.' : 'Quedó cargada.'} Aquí están los documentos de la recepción conforme, listos para descargar y enviar; también quedan en los archivos de la orden y en "Recepciones y recepción conforme", donde se pueden editar.</p>
            <label>Tipo de recepción conforme<select id="rco-tipo"></select></label>
            <div id="rco-est" class="cierre-hint">Guardando en los archivos de la orden…</div>
            <ul class="soc-arch"><li><i class="ph-bold ph-file-pdf"></i><div><strong>Recepción conforme (PDF)</strong><small>${num(rec.unidades)} unidades en esta recepción · modelo de la Corporación</small></div><button type="button" class="btn btn-primary btn-sm" id="rco-pdf">Descargar PDF</button></li>
            <li><i class="ph-bold ph-file-doc"></i><div><strong>Recepción conforme (Word)</strong><small>Editable</small></div><button type="button" class="btn btn-outline btn-sm" id="rco-docx">Descargar Word</button></li></ul>
            <div class="cierre-acciones"><button type="button" class="btn btn-outline" id="rco-ed">Editar datos</button><button type="button" class="btn btn-outline" id="rco-x">Cerrar</button></div></div>`;
        document.body.appendChild(ov);
        const q = (s) => ov.querySelector(s);
        const selTipo = q('#rco-tipo');
        const listaOpt = (multi && !auto)
            ? [
                { v: 'rec_final', t: 'Solo esta recepción — cierre total de la orden (sin repetir entregas anteriores)', s: true },
                { v: '1', t: 'Parcial — solo lo que llegó en esta recepción', s: false },
                { v: 'acum', t: 'Acumulado completo — todas las recepciones de la orden', s: false }
            ]
            : [
                { v: '1', t: 'Parcial — solo lo que llegó en esta recepción' + (auto ? ' (el sistema detecta que aún falta mercadería)' : ''), s: auto },
                { v: '0', t: 'Total — todo lo recibido de la orden' + (auto ? '' : ' (el sistema detecta que no falta nada)'), s: !auto }
            ];
        listaOpt.forEach(op => { const el = document.createElement('option'); el.value = op.v; el.textContent = op.t; if (op.s) el.selected = true; selTipo.appendChild(el); });
        const modoSel = () => {
            const v = q('#rco-tipo').value;
            if (v === 'rec_final') return { parcial: false, alcance: 'RECEPCION' };
            if (v === 'acum') return { parcial: false, alcance: 'ACUMULADO' };
            if (v === '1') return { parcial: true, alcance: 'RECEPCION' };
            return { parcial: false, alcance: multi ? 'RECEPCION' : 'ACUMULADO' };
        };
        const est = (t) => { q('#rco-est').textContent = t; };
        const guardar = async () => {
            est('Guardando en los archivos de la orden…');
            try { const m = modoSel(), c = { ...ctx, oc, rec }; await guardarEnOrden(c, m.parcial, { alcance: m.alcance }); est('Guardada en los archivos de la orden (PDF y Word).'); }
            catch (e) { est('No se pudo guardar en los archivos de la orden: ' + (e.message || e) + '. Puedes descargarla igual.'); }
        };
        q('#rco-x').addEventListener('click', () => ov.remove());
        q('#rco-tipo').addEventListener('change', async () => { try { const m = modoSel(), c = { ...ctx, oc, rec }; await fijarTipo(c, m.parcial, m.alcance); rec = c.rec; } catch (e) { /* se usa solo para este documento */ } guardar(); });
        q('#rco-pdf').addEventListener('click', () => { const m = modoSel(); descargar(oc, { ...rec, conforme: { ...(rec.conforme || {}), parcial: m.parcial, alcance: m.alcance } }, 'pdf', toast, { alcance: m.alcance }); });
        q('#rco-docx').addEventListener('click', () => { const m = modoSel(); descargar(oc, { ...rec, conforme: { ...(rec.conforme || {}), parcial: m.parcial, alcance: m.alcance } }, 'docx', toast, { alcance: m.alcance }); });
        q('#rco-ed').addEventListener('click', () => { const m = modoSel(); ov.remove(); editar({ ...ctx, oc, rec: { ...rec, conforme: { ...(rec.conforme || {}), parcial: m.parcial, alcance: m.alcance } } }); });
        guardar();
    }
    window.SAR_RecepConf = { guardarEnOrden, fijarTipo, ofrecer, editar, descargar, lineasDe, datos, cuerpoWord, hayPendiente, nombreBase, esMultiEntrega };
    if (typeof module !== 'undefined') module.exports = window.SAR_RecepConf;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
