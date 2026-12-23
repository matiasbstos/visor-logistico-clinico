/* ==========================================================================
   OXÍGENO · RECEPCIÓN CONFORME Y SU CORREO (v21.376, decisión 4.414)
   Mismo formato de las recepciones que ya se mandan por la OC 1298355-684-AG26:
   - el acta lleva solo los cilindros LLENOS que llegaron, en una línea: «Oxígeno 1M3 (12 UNIDADES)»;
   - el correo va a la misma lista de los demás insumos, con el acta y la guía o factura adjuntas.
   El PDF del acta lo arma oxigeno-facturacion.js. Los archivos quedan en Seguimiento_OC/oxigeno-<documento>/Archivos,
   en partes, igual que los de las órdenes (la bodega de archivos de Firebase no está activada).
   ========================================================================== */
(function (window) {
    'use strict';
    const fs = () => window.firebaseFirestore, db = () => window.firebaseDb, S = () => window.SAR_SeguimientoOC, RC = () => window.SAR_RecepcionConforme;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => Number(v) || 0;
    const fCL = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const correos = (t) => [...new Set(String(t || '').split(/[,\s;]+/).map(x => x.trim().toLowerCase()).filter(Boolean))];
    const correoOk = (e) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e);

    /* ---------------- puro ---------------- */
    /** «1 m³» → «1M3», como lo escribe el proveedor y como va en las actas anteriores. */
    const envase = (cap) => String(cap || '').replace(/\s+/g, '').replace(/³/g, '3').toUpperCase();
    const nombreGas = (gas) => { const g = String(gas || ''); return !g || /ox[ií]geno/i.test(g) ? 'Oxígeno' : g.replace(/\s+medicinal$/i, ''); };
    /** Solo los que llegaron llenos: es lo único que va en el acta. */
    const llenos = (doc) => (((doc || {}).envases || {}).llegan || []).filter(x => x && String(x.estado || '').toUpperCase() === 'LLENO');
    /** true si el documento tiene hoja de envases con llegadas anotadas (aunque ninguna haya venido llena). */
    const tieneEnvases = (doc) => Array.isArray(((doc || {}).envases || {}).llegan) && doc.envases.llegan.length > 0;
    /** Una línea por tipo de envase: [{titulo, sublineas}]. Los códigos van debajo solo si se piden. */
    function detalle(lista, conCodigos) {
        const g = new Map();
        (lista || []).forEach(x => { const k = `${nombreGas(x.gas)} ${envase(x.capacidad)}`.trim(); if (!g.has(k)) g.set(k, []); g.get(k).push(String(x.serie || '')); });
        return [...g.entries()].map(([k, s]) => ({ titulo: `${k} (${s.length} ${s.length === 1 ? 'UNIDAD' : 'UNIDADES'})`, sublineas: conCodigos ? [`Códigos: ${s.filter(Boolean).join(', ')}`] : [] }));
    }
    /** ¿Lo que dice la guía o factura calza con los llenos anotados? '' si calza o no se puede saber. */
    function descuadre(doc) {
        const n = llenos(doc).length, its = ((doc || {}).items || []).filter(i => /ox[ií]geno|aire/i.test(String(i.descripcion || '')) && num(i.cantidad) > 0); if (!n || !its.length) return '';
        const t = its.reduce((a, i) => a + num(i.cantidad), 0); return t === n ? '' : `El documento dice ${t} y anotaste ${n} ${n === 1 ? 'lleno' : 'llenos'}. Revísalo antes de guardar.`;
    }
    const nombreActa = (doc) => 'RC' + String((doc || {}).numeroOC || (doc || {}).folio || 'Oxigeno').replace(/[^A-Za-z0-9-]+/g, '');
    /** El correo de siempre: «RECEPCION CONFORME <orden>». No dice que falten unidades: esta orden se va gastando por recargas. */
    function correoDe(doc, proveedor, firmaNombre, observaciones) {
        const m = RC().armarCorreo({ numeroOC: doc.numeroOC, proveedor: (proveedor || {}).razonSocial || '' }, { nombreBase: nombreActa(doc), parcial: false, observaciones: observaciones || '', firmaNombre });
        return { ...m, subject: `RECEPCION CONFORME ${doc.numeroOC || doc.folio}` };
    }
    const LISTO = ['enviado', 'programado'];
    /** Cómo quedó el correo, para la lista y la ficha. */
    function estadoCorreo(rc) {
        const c = (rc || {}).correo; if (!rc || !rc.emitida) return null; if (!c) return { ok: false, texto: 'Correo sin enviar' };
        return c.estado === 'enviado' ? { ok: true, texto: `Enviada el ${fCL(c.fecha)}` } : c.estado === 'programado' ? { ok: true, texto: 'El correo sale en el próximo horario hábil' } : { ok: false, texto: 'El correo no salió' };
    }

    /* ---------------- archivos ---------------- */
    const carpeta = (id) => 'oxigeno-' + id, CAT = 'Guía o factura', CAT_ACTA = 'Recepción conforme';
    const bytesDe = async (file) => new Uint8Array(await file.arrayBuffer());
    async function guardar(id, categoria, a) { try { if (S().eliminarArchivosCategoria) await S().eliminarArchivosCategoria(carpeta(id), categoria); } catch (e) { /* borrar es de administrador: queda el anterior y vale el más nuevo */ } return S().guardarArchivo(carpeta(id), { nombre: a.nombre, categoria, bytes: a.bytes, mime: a.mime }); }
    /** El documento del proveedor que se guardó al ingresarlo: {nombre, mime, bytes} o null. */
    async function documentoDe(id) {
        const f = fs(), base = ['Seguimiento_OC', carpeta(id), 'Archivos'], q = await f.getDocs(f.query(f.collection(db(), ...base), f.where('categoria', '==', CAT))); const seg = (x) => { const t = x.data().fecha; return t && t.toMillis ? t.toMillis() : 0; }; let d = null; q.forEach(x => { if (!d || seg(x) > seg(d)) d = x; }); if (!d) return null;
        const p = await f.getDocs(f.collection(db(), ...base, d.id, 'Partes')), l = []; p.forEach(x => l.push(x.data())); if (!l.length || l.length !== num(d.data().partes)) return null;
        const t = atob(l.sort((a, b) => a.n - b.n).map(x => x.b64).join('')), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return { nombre: d.data().nombre, mime: d.data().mime || 'application/pdf', bytes: u };
    }
    /** Al ingresar la guía o factura: guarda el archivo para no pedirlo de nuevo. No interrumpe si falla. */
    async function guardarDocumento(id, file) { if (!id || !file || !S() || !S().guardarArchivo || /\.xml$/i.test(file.name || '')) return false; try { await guardar(id, CAT, { nombre: file.name || 'documento.pdf', mime: file.type || 'application/pdf', bytes: await bytesDe(file) }); return true; } catch (e) { console.warn('[RC oxígeno] no se guardó el documento', e); return false; } }

    /* ---------------- pantalla ---------------- */
    /** Trozo del formulario: a quién va y qué lleva. Devuelve {html, enlazar(ov) → {leer()}}. */
    function seccion(doc) {
        const rc = doc.recepcionConforme || {}, ya = !!rc.correo && LISTO.includes(rc.correo.estado), n = llenos(doc).length, d = descuadre(doc), tipo = (rc.tipoDocumento || doc.tipoDocumento) === 'GUIA_DESPACHO' ? 'guía' : 'factura';
        const B = (RC() && RC().DESTINATARIOS_BASE) || { to: [], cc: [] }, cf = (S() && S().configActual && S().configActual().recepcionConforme) || {}, para = cf.to && cf.to.length ? cf.to : B.to, cc = cf.cc && cf.cc.length ? cf.cc : B.cc;
        return {
            detalle: n ? `<p class="oxc-nota">Se llenó con ${n === 1 ? 'el cilindro lleno que anotaste' : `los ${n} cilindros llenos que anotaste`}. Los vacíos no van en el acta.</p><label class="soc-toggle"><input type="checkbox" id="oxc-cod"> Agregar los códigos de los cilindros</label>${d ? `<p class="oxc-ojo" role="alert">${esc(d)}</p>` : ''}` : '<p class="oxc-nota">Este documento no tiene cilindros anotados, así que el detalle salió de la guía o factura. Deja solo los llenos.</p>',
            correo: `<fieldset class="oxc"><legend>Correo de recepción conforme</legend>
                <label class="soc-toggle"><input type="checkbox" id="oxc-enviar"${ya ? '' : ' checked'}> ${ya ? `Enviar de nuevo (ya salió el ${esc(fCL(rc.correo.fecha))})` : 'Enviar el correo al guardar'}</label>
                <div id="oxc-campos"><label class="act-l">Para<input id="oxc-to" type="text" value="${esc(para.join(', '))}" autocomplete="off"></label><label class="act-l">Con copia<input id="oxc-cc" type="text" value="${esc(cc.join(', '))}" autocomplete="off"></label>
                <label class="act-l">Firma<input id="oxc-firma" type="text" value="${esc(((RC() || {}).FIRMA_BASE || {}).nombre || '')}" autocomplete="off"></label>
                <label class="act-l">PDF de la ${tipo}<input id="oxc-file" type="file" accept="application/pdf,image/*"></label><p class="oxc-nota" id="oxc-doc" role="status">Buscando la ${tipo} guardada…</p></div></fieldset>`,
            enlazar(ov, op) {
                const q = (s) => ov.querySelector(s), st = { guardado: null };
                const ver = () => { q('#oxc-campos').hidden = !q('#oxc-enviar').checked; if (op && op.boton) op.boton(q('#oxc-enviar').checked); }; q('#oxc-enviar').addEventListener('change', ver); ver();
                const txt = () => { const f = q('#oxc-file').files[0]; q('#oxc-doc').textContent = f ? `Va adjunto: ${f.name}` : st.guardado ? `Va adjunto el que guardaste: ${st.guardado.nombre}` : `Falta el PDF de la ${tipo}: elígelo para enviar el correo.`; }; q('#oxc-file').addEventListener('change', txt);
                documentoDe(doc.id).then(a => { st.guardado = a; }).catch(() => {}).finally(() => { if (ov.isConnected) txt(); });
                const c = q('#oxc-cod'); if (c) c.addEventListener('change', () => op.detalle(detalle(llenos(doc), c.checked)));
                return {
                    async leer() {
                        if (!q('#oxc-enviar').checked) return null;
                        const to = correos(q('#oxc-to').value), copia = correos(q('#oxc-cc').value), malo = to.concat(copia).find(x => !correoOk(x)); if (!to.length) throw new Error('Indica a quién va el correo.'); if (malo) throw new Error(`Revisa esta dirección: ${malo}`);
                        const f = q('#oxc-file').files[0], a = f ? { nombre: f.name, mime: f.type || 'application/pdf', bytes: await bytesDe(f), nuevo: true } : st.guardado; if (!a) throw new Error(`Falta el PDF de la ${tipo}. Elígelo o desmarca «Enviar el correo».`);
                        return { to, cc: copia, firma: q('#oxc-firma').value.trim(), archivo: a };
                    }
                };
            }
        };
    }
    const b64 = (u) => { let b = ''; for (let i = 0; i < u.length; i += 0x8000) b += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(b); };
    const enviando = new Set();
    /** Manda el acta y la guía o factura, guarda ambos archivos y deja anotado cómo quedó. Protegido contra doble envío simultáneo. */
    async function enviar(doc, proveedor, actaBytes, d) {
        if (!doc || !doc.id) throw new Error('Falta el documento para enviar el correo.');
        if (enviando.has(doc.id)) throw new Error('Ya se está enviando este correo.');
        enviando.add(doc.id);
        try {
            const rc = doc.recepcionConforme || {}, tipo = rc.tipoDocumento === 'GUIA_DESPACHO' ? 'GUIA' : 'FACTURA', ext = (/\.([a-z0-9]{2,4})$/i.exec(d.archivo.nombre || '') || [, 'pdf'])[1].toLowerCase(), nomDoc = RC().nombreAdjunto(tipo, rc.numeroDoc || doc.folio, ext), nomActa = nombreActa(doc) + '.pdf';
            const docRef = fs().doc(fs().collection(db(), 'oxigeno_facturas'), doc.id);
            /* Respaldar archivos antes de enviar para que si falla el correo el usuario no pierda el PDF al reintentar */
            try { await guardar(doc.id, CAT_ACTA, { nombre: nomActa, mime: 'application/pdf', bytes: actaBytes }); if (d.archivo.nuevo) await guardar(doc.id, CAT, d.archivo); } catch (e) { console.warn('[RC oxígeno] archivos', e); }
            if (S().cargarConfig) await S().cargarConfig();
            let r;
            try {
                r = await S().enviarCorreo(d.to, correoDe(doc, proveedor, d.firma, rc.observaciones), { cc: d.cc, respaldo: true, attachments: [{ name: nomActa, mime: 'application/pdf', base64: b64(actaBytes) }, { name: nomDoc, mime: d.archivo.mime, base64: b64(d.archivo.bytes) }] });
            } catch (err) {
                const fallo = { estado: 'error', to: d.to, cc: d.cc, detalle: String((err && err.message) || err || 'No se pudo enviar'), fecha: hoy(), adjuntos: [nomActa, nomDoc] };
                try { await fs().updateDoc(docRef, { 'recepcionConforme.correo': fallo }); } catch (e2) { console.warn('[RC oxígeno] estado error', e2); }
                return fallo;
            }
            const correo = { estado: r.estado, to: r.destinatarios || d.to, cc: r.cc || d.cc, detalle: r.detalle || '', fecha: hoy(), adjuntos: [nomActa, nomDoc] };
            try { await fs().updateDoc(docRef, { 'recepcionConforme.correo': correo }); } catch (e2) { console.warn('[RC oxígeno] anotar correo', e2); }
            return correo;
        } finally {
            enviando.delete(doc.id);
        }
    }
    /** Lo que se le dice a la persona según cómo quedó el correo. */
    function mensaje(c) {
        const n = (c.to || []).length + (c.cc || []).length;
        return c.estado === 'enviado' ? ['Recepción conforme enviada', `Salió a ${n} direcciones con el acta y el documento.`, 'success'] : c.estado === 'programado' ? ['Correo programado', c.detalle || 'Sale en el próximo horario hábil.', 'info'] : c.estado === 'borrador' ? ['Falta enviar el correo', 'El envío automático no está configurado. Se abrió un borrador: adjunta el acta y el documento.', 'warning'] : ['El correo no salió', c.detalle || 'El acta quedó guardada. Ábrela y envía de nuevo.', 'error'];
    }

    /** Aviso interno de lo que llegó y se fue, con el mismo diseño de los demás avisos. */
    function avisarLlegada(r, proveedor, documento) {
        if (!window.SAR_Avisos || !r) return null; const lista = r.llegan || [], vac = lista.filter(x => x.estado !== 'LLENO'), filas = [];
        const linea = (l, extra) => detalle(l).forEach(b => { const m = /^(.*) \((\d+) /.exec(b.titulo); filas.push({ nombre: m[1], cantidad: Number(m[2]), extra }); });
        linea(lista.filter(x => x.estado === 'LLENO'), 'Llegaron llenos'); linea(vac, 'Llegaron vacíos'); linea(r.seVan || [], 'Se los llevó el proveedor');
        const cod = (l) => l.map(x => x.serie).join(', '), notas = []; if (lista.length) notas.push(`Llegaron: ${cod(lista)}.`); if ((r.seVan || []).length) notas.push(`Se fueron: ${cod(r.seVan)}.`); if (r.control) notas.push(`Control de envases N° ${r.control}.`);
        return window.SAR_Avisos.avisar({ id: `aviso-oxi-${Date.now()}`, evento: 'oxigeno-llegada', titulo: 'Llegada de cilindros de oxígeno', sujeto: documento || proveedor || '', asunto: `[Visor SAR] Llegada de cilindros de oxígeno${documento ? ' · ' + documento : ''}${proveedor ? ' · ' + proveedor : ''}`, intro: `${lista.length} ${lista.length === 1 ? 'llegó' : 'llegaron'} y ${(r.seVan || []).length} se ${(r.seVan || []).length === 1 ? 'fue' : 'fueron'}${proveedor ? `, con ${proveedor}` : ''}, el ${fCL(r.fecha)}.`, filas, notas });
    }

    window.SAR_OxiConforme = { envase, llenos, tieneEnvases, detalle, descuadre, nombreActa, correoDe, estadoCorreo, seccion, enviar, mensaje, guardarDocumento, documentoDe, avisarLlegada };
    if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_OxiConforme;
})(typeof window !== 'undefined' ? window : globalThis);
