/* ==========================================================================
   PANTALLA GUIADA DE MULTA EN 6 PASOS (v21.380, DECISIONES 4.419)
   Pantalla completa dentro de la ficha de la orden, con «Volver a la orden».
   - Una sola tarea por pantalla; el Visor busca en documentos, correos y Mercado Público.
   - Nunca envía correos (solo «Copiar correo»); reconoce correos enviados/recibidos en bitácora.
   - Solo un administrador escribe, siempre dentro de una transacción y sin pisar lo hecho a mano.
   ========================================================================== */
(function (window, document) {
    'use strict';

    const esc = (s) => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const peso = (n) => '$' + Math.round(num(n)).toLocaleString('es-CL');
    const fmtFecha = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const MI = () => window.SAR_MultaInvestiga;
    const S = () => window.SAR_SeguimientoOC;

    const estadoPorOrden = new Map();
    const DIEZ_MIN = 10 * 60 * 1000;

    function getEstado(ocId) {
        if (!estadoPorOrden.has(ocId)) {
            estadoPorOrden.set(ocId, {
                pasoVista: '',
                verTodosHitos: false,
                investigando: false,
                investigacion: null,
                correosOC: [],
                ultimaRevCorreoMs: 0,
                manualAbierto: ''
            });
        }
        return estadoPorOrden.get(ocId);
    }

    /** Lee adjuntos de correo y archivos de la orden reutilizando SAR_Bitacora y SAR_Lector.leerTDR. */
    async function cargarInvestigacion(oc, ctx, est) {
        if (!MI()) return;
        est.investigando = true;
        try {
            const B = window.SAR_Bitacora;
            const MP = window.SAR_MercadoPublico;
            const L = window.SAR_Lector;

            /* 1) Bitácora: si pasaron > 10 min desde la última revisión, pide una revisión nueva (actualizarDatosCache). */
            let datosBit = null;
            if (B) {
                const ahora = Date.now();
                const pedirAct = (ahora - est.ultimaRevCorreoMs) > DIEZ_MIN && typeof B.actualizarDatosCache === 'function';
                const rBit = pedirAct ? await B.actualizarDatosCache().catch(() => null) : (typeof B.leerDatosCache === 'function' ? await B.leerDatosCache().catch(() => null) : null);
                if (rBit && rBit.datos) {
                    datosBit = rBit.datos;
                    est.ultimaRevCorreoMs = ahora;
                } else if (typeof B.leerDatosCache === 'function') {
                    const r2 = await B.leerDatosCache().catch(() => null);
                    if (r2 && r2.datos) datosBit = r2.datos;
                }
            }
            const evs = datosBit && B && typeof B.buscarCorreosPrevios === 'function'
                ? (B.buscarCorreosPrevios(datosBit, { numeroOC: oc.numeroOC, memos: oc.memos || [] }).eventos || [])
                : [];
            est.correosOC = evs;

            /* 2) Mercado Público para fecha de aceptación (si falla, se informa y se continúa sin bloquear). */
            let resMP = null;
            if (MP && typeof MP.consultar === 'function' && oc.numeroOC) {
                resMP = await MP.consultar(oc.numeroOC, false).catch(e => ({ ok: false, error: String((e && e.message) || e), datos: null }));
            }

            /* 3) Documentos de la orden (archivos subidos) y adjuntos de correo (TDR y cotizaciones). */
            const documentos = [];
            const leidos = new Set();

            const leerFile = async (file, meta) => {
                if (!file || !L || typeof L.leerTDR !== 'function') {
                    documentos.push({ ...meta, texto: '', ilegible: true, error: 'No fue posible abrir el lector de documentos.' });
                    return;
                }
                try {
                    const r = await L.leerTDR(file);
                    const d = r && r.datos ? r.datos : {};
                    const orig = d.origenes || {};
                    const partes = [orig.plazoOfrecido, orig.plazoMaximo, orig.entregaDias, orig.entregaInmediata, orig.aceptada, d.multas, orig.proveedorContacto, orig.contraparte].filter(Boolean);
                    const txt = partes.join('\n');
                    if (txt.trim().length < 15 && !(r && r.textoLen >= 40)) {
                        documentos.push({ ...meta, texto: '', ilegible: true, error: 'No lo pude leer' });
                    } else {
                        documentos.push({ ...meta, texto: txt || (d.multas || ''), datosPreleidos: d, ilegible: false });
                    }
                } catch (e) {
                    documentos.push({ ...meta, texto: '', ilegible: true, error: String((e && e.message) || 'No lo pude leer') });
                }
            };

            /* Archivos ya guardados en la orden */
            const archOrden = Array.isArray(ctx.archivos) ? ctx.archivos : [];
            for (const a of archOrden) {
                const tipo = MI().clasificarDocumento(a.nombre, a.categoria);
                if (tipo !== 'TDR' && tipo !== 'COTIZACION') continue;
                const key = `${tipo}:${String(a.nombre || '').toLowerCase()}`;
                leidos.add(key);
                if (typeof ctx.obtenerFileArchivo === 'function') {
                    try {
                        const f = await ctx.obtenerFileArchivo(a);
                        await leerFile(f, { id: a.id, archivoId: a.id, nombre: a.nombre, tipo, origen: 'orden' });
                    } catch (e) {
                        documentos.push({ id: a.id, archivoId: a.id, nombre: a.nombre, tipo, origen: 'orden', texto: '', ilegible: true, error: 'No lo pude leer' });
                    }
                }
            }

            /* Adjuntos relevantes de los correos de la orden (TDR y cotizaciones) vía SAR_Bitacora.elegirAdjuntos + traerAdjunto */
            if (B && typeof B.traerAdjunto === 'function' && evs.length) {
                const eleg = typeof B.elegirAdjuntos === 'function' ? B.elegirAdjuntos(evs, oc.numeroOC) : { TDR: null };
                const candidatos = [];
                if (eleg && eleg.TDR) candidatos.push({ ...eleg.TDR, tipoDoc: 'TDR' });
                evs.forEach(e => (e.adjuntos || []).forEach(nombre => {
                    const tp = MI().clasificarDocumento(nombre, '');
                    if ((tp === 'TDR' || tp === 'COTIZACION') && /\.(pdf|jpe?g|png)$/i.test(nombre)) {
                        if (!candidatos.some(c => c.id === e.id && c.nombre === nombre)) {
                            candidatos.push({ id: e.id, nombre, tipoDoc: tp, gmailUrl: e.gmailUrl || '' });
                        }
                    }
                }));
                for (const c of candidatos.slice(0, 6)) {
                    const key = `${c.tipoDoc}:${String(c.nombre || '').toLowerCase()}`;
                    if (leidos.has(key)) continue;
                    leidos.add(key);
                    try {
                        const f = await B.traerAdjunto(c.id, c.nombre);
                        await leerFile(f, { id: `${c.id}:${c.nombre}`, correoId: c.id, nombre: c.nombre, tipo: c.tipoDoc, origen: 'correo', gmailUrl: c.gmailUrl || '' });
                    } catch (e) {
                        documentos.push({ id: `${c.id}:${c.nombre}`, correoId: c.id, nombre: c.nombre, tipo: c.tipoDoc, origen: 'correo', gmailUrl: c.gmailUrl || '', texto: '', ilegible: true, error: String((e && e.message) || 'No lo pude leer') });
                    }
                }
            }

            est.investigacion = MI().investigar({
                oc,
                mercadoPublico: resMP,
                correos: evs,
                documentos,
                hoy: hoyISO()
            });
        } finally {
            est.investigando = false;
        }
    }

    function textoCorreoParaCopiar(pl) {
        return [
            `Para: ${pl.para}`,
            pl.cc ? `Copia: ${pl.cc}` : '',
            `Asunto: ${pl.asunto}`,
            pl.adjuntos && pl.adjuntos.length ? `Adjuntar: ${pl.adjuntos.join(', ')}` : '',
            '',
            pl.cuerpo
        ].filter((x, i, a) => x !== '' || (i > 0 && a[i - 1] !== '')).join('\n');
    }

    async function copiarTexto(txt, titulo, toast) {
        try {
            await navigator.clipboard.writeText(txt);
            if (toast) toast(titulo || 'Correo copiado', /\[completar/.test(txt) ? 'Revisa lo que dice «[completar]» antes de enviarlo.' : 'Pégalo en tu correo, adjunta los archivos y envíalo tú.', 'success');
        } catch (e) {
            if (toast) toast('No se pudo copiar', 'El navegador no dio permiso para copiar.', 'error');
        }
    }

    function htmlCorreoBox(idBtn, titulo, pl) {
        return `<div class="mg-correo-box">
            <h3>${esc(titulo)}</h3>
            <dl class="mg-correo-meta">
                <dt>Para</dt><dd>${esc(pl.para)}</dd>
                ${pl.cc ? `<dt>Copia</dt><dd>${esc(pl.cc)}</dd>` : ''}
                <dt>Asunto</dt><dd>${esc(pl.asunto)}</dd>
                ${pl.adjuntos && pl.adjuntos.length ? `<dt>Adjuntar</dt><dd>${esc(pl.adjuntos.join(' · '))}</dd>` : ''}
            </dl>
            <pre class="mg-correo-pre">${esc(pl.cuerpo)}</pre>
            <div class="mg-acc">
                <button type="button" class="mg-btn mg-btn--pri" data-copiar="${esc(idBtn)}"><i class="ph-bold ph-copy" aria-hidden="true"></i> Copiar correo</button>
            </div>
        </div>`;
    }

    function htmlReconocido(campo, rec, guardado, admin) {
        if (guardado) {
            const fecha = typeof guardado === 'object' ? guardado.fecha : guardado;
            const frase = typeof guardado === 'object' ? guardado.frase : '';
            const orig = typeof guardado === 'object' ? guardado.origen : 'manual';
            const correoId = typeof guardado === 'object' ? guardado.correoId : '';
            const tit = orig === 'correo' ? `Según el correo del ${fmtFecha(fecha).slice(0, 5)}` : `Anotado el ${fmtFecha(fecha)}`;
            return `<div class="mg-aviso mg-aviso--ok">
                <strong>${esc(tit)}</strong>
                ${frase ? `<blockquote class="mg-cita">«${esc(frase)}»</blockquote>` : ''}
                ${admin ? `<div class="mg-acc"><button type="button" class="mg-btn mg-btn--discreto" data-deshacer="${esc(campo)}" data-cid="${esc(correoId || '')}">Deshacer</button></div>` : ''}
            </div>`;
        }
        if (rec && rec.requiereLectura) {
            return `<div class="mg-aviso mg-aviso--alerta">
                <strong>Correo encontrado el ${esc(fmtFecha(rec.fecha))} (requiere tu lectura)</strong>
                <p>${esc(rec.motivo || 'Léelo antes de confirmar este paso.')}</p>
                <blockquote class="mg-cita">«${esc(rec.frase)}»</blockquote>
                ${rec.adjuntos && rec.adjuntos.length ? `<p>Adjuntos: ${esc(rec.adjuntos.join(', '))}</p>` : ''}
                <div class="mg-acc">
                    ${rec.gmailUrl ? `<a class="mg-btn" target="_blank" rel="noopener" href="${esc(rec.gmailUrl)}">Ver correo</a>` : ''}
                </div>
            </div>`;
        }
        if (rec && rec.avanza) {
            return `<div class="mg-aviso mg-aviso--correo">
                <strong>Detectado según el correo del ${esc(rec.fechaCorto || fmtFecha(rec.fecha))}</strong>
                <blockquote class="mg-cita">«${esc(rec.frase)}»</blockquote>
                <div class="mg-acc">
                    ${admin ? `<button type="button" class="mg-btn mg-btn--ok" data-aplicar-correo="${esc(campo)}">Confirmar según este correo</button>` : ''}
                    ${rec.gmailUrl ? `<a class="mg-btn" target="_blank" rel="noopener" href="${esc(rec.gmailUrl)}">Ver correo</a>` : ''}
                </div>
            </div>`;
        }
        return '';
    }

    function htmlManual(clave, etiquetaLink, etiquetaBtn, abierto, admin, hoy) {
        if (!admin) return '';
        if (abierto !== clave) {
            return `<div class="mg-acc"><button type="button" class="mg-btn mg-btn--discreto" data-abrir-manual="${esc(clave)}">${esc(etiquetaLink)}</button></div>`;
        }
        return `<div class="mg-manual">
            <div class="mg-campo">
                <label for="mg-f-${esc(clave)}">Fecha</label>
                <input type="date" id="mg-f-${esc(clave)}" value="${esc(hoy)}" max="${esc(hoy)}">
            </div>
            <button type="button" class="mg-btn mg-btn--pri" data-guardar-manual="${esc(clave)}">${esc(etiquetaBtn)}</button>
            <button type="button" class="mg-btn mg-btn--discreto" data-cerrar-manual="1">Cancelar</button>
        </div>`;
    }

    /** Monta la pantalla completa de Multa Guiada dentro del contenedor de la ficha de la orden. */
    function montar(host, oc, ctx) {
        if (!host || !oc || !MI()) return;
        const est = getEstado(oc.id);
        const hoy = hoyISO();
        const pasoAuto = MI().pasoActualDe(oc, hoy);
        const pasos = MI().PASOS_GUIA;
        const pasoVista = est.pasoVista || pasoAuto.paso;
        const idxVista = Math.max(0, pasos.findIndex(x => x.id === pasoVista));
        const pasoObj = pasos[idxVista] || pasos[0];

        /* Si entramos por primera vez (o sin investigación previa), lanzar investigación automática */
        if (!est.investigacion && !est.investigando) {
            est.investigacion = MI().investigar({ oc, correos: est.correosOC, documentos: [], hoy });
            cargarInvestigacion(oc, ctx, est).then(() => {
                if (host.isConnected && host.dataset.mgOc === oc.id) montar(host, oc, ctx);
            });
        }
        host.dataset.mgOc = oc.id;

        const inv = est.investigacion || MI().investigar({ oc, correos: est.correosOC, documentos: [], hoy });
        const p = oc.multaProceso || {};
        const ign = Array.isArray(p.correosIgnorados) ? p.correosIgnorados : [];
        const entregas = MI().resumenLlegada(oc);
        const ultEntregaFecha = entregas.map(e => e.fecha).filter(Boolean).sort().pop() || '';
        const sumarH = (f, d) => (S() && S().sumarHabiles ? S().sumarHabiles(f, d) : '');

        /* Reconocimiento de correos para los pasos 3 a 6 */
        const recPaso = (pasoClave, despuesDe) => MI().reconocerCorreoPaso({
            oc, eventos: est.correosOC, paso: pasoClave, despuesDe, ignorados: ign
        });
        const recActa = recPaso('acta', ultEntregaFecha);
        const recFirma = recPaso('informe_firmado', (p.acta && (p.acta.fecha || p.acta)) || ultEntregaFecha);
        const recVB = recPaso('visto_bueno', (p.acta && (p.acta.fecha || p.acta)) || ultEntregaFecha);
        const recAviso = recPaso('aviso_proveedor', (p.vistoBueno && (p.vistoBueno.fecha || p.vistoBueno)) || ultEntregaFecha);
        const recDescargos = recPaso('descargos_proveedor', p.notificada || '');
        const recInfJur = recPaso('informe_juridica', p.notificada || '');
        const recResol = recPaso('resolucion_juridica', p.informe || p.notificada || '');
        const recCobro = recPaso('cobro_contabilidad', p.resolucion || '');

        const plantillas = {};
        const regPlant = (k, pl) => { plantillas[k] = pl; return k; };

        /* Cuerpo de UNA sola tarea según el paso visible */
        let cuerpoPaso = '';

        if (pasoObj.id === 'llegada') {
            cuerpoPaso = `<section class="mg-card" aria-labelledby="mg-h-paso">
                <h2 id="mg-h-paso">¿Llegó así?</h2>
                <p>Confirma solo lo que viste con tus ojos al recibir la mercadería. Si falta una guía o la cantidad no calza, corrígela en la recepción.</p>
                ${entregas.length ? `<ul class="mg-lista">${entregas.map(e => `<li class="mg-fila">
                    <div class="mg-fila__txt">
                        <strong>${esc(e.guia ? 'Guía ' + e.guia : e.recId)} · ${esc(fmtFecha(e.fecha))}</strong>
                        <span>${esc(e.texto)}</span>
                    </div>
                    <div class="mg-fila__acc">
                        <button type="button" class="mg-btn" data-ver-guia="${esc(e.recId)}" data-guia="${esc(e.guia)}">Ver la guía</button>
                        <button type="button" class="mg-btn" data-corregir-rec="${esc(e.recId)}">Corregir</button>
                    </div>
                </li>`).join('')}</ul>` : '<div class="mg-aviso mg-aviso--alerta"><strong>Aún no hay recepciones registradas en esta orden.</strong></div>'}
                <div class="mg-acc">
                    ${ctx.admin ? `<button type="button" class="mg-btn mg-btn--pri" id="mg-llegada-ok">${p.llegada ? 'Seguir a Revisión' : 'Sí, llegó así'}</button>` : '<p>Solo un administrador puede confirmar este paso.</p>'}
                </div>
            </section>`;
        } else if (pasoObj.id === 'revision') {
            const confs = inv.conflictos || [];
            const confAbiertos = confs.filter(c => !c.resuelto);
            const nc = inv.noCorresponde;
            const calc = inv.calculo || {};
            const filasAtrasadas = (calc.filas || []).filter(x => x.dias > 0);
            cuerpoPaso = `<section class="mg-card" aria-labelledby="mg-h-paso">
                <h2 id="mg-h-paso">Revisión del Visor</h2>
                <p>${est.investigando ? 'Buscando en Mercado Público, correos y archivos adjuntos de la orden…' : 'El Visor revisó la orden, Mercado Público, los correos y los documentos adjuntos. Lo que tú registras siempre manda.'}</p>
                <div class="mg-acc">
                    <button type="button" class="mg-btn" id="mg-reinvestigar"${est.investigando ? ' disabled' : ''}>${est.investigando ? 'Revisando…' : 'Volver a revisar documentos y correos'}</button>
                </div>
                <ul class="mg-lista">${inv.hallazgos.map(h => `<li class="mg-fila">
                    <div class="mg-fila__txt">
                        <strong>${esc(h.etiqueta)}: ${esc(h.valorTexto)}</strong>
                        <span>Fuente: ${esc(h.fuente)}</span>
                        ${h.frase ? `<blockquote class="mg-cita">«${esc(h.frase)}»</blockquote>` : ''}
                    </div>
                    <div class="mg-fila__acc">
                        ${h.enlace ? `<a class="mg-btn" target="_blank" rel="noopener" href="${esc(h.enlace)}">Ver fuente</a>` : ''}
                        ${h.archivo && h.archivo.archivoId ? `<button type="button" class="mg-btn" data-abrir-arch="${esc(h.archivo.archivoId)}">Abrir archivo</button>` : ''}
                    </div>
                </li>`).join('')}</ul>

                ${(inv.faltan || []).filter(x => x.ilegible).map(f => `<div class="mg-aviso mg-aviso--alerta">
                    <strong>No lo pude leer: ${esc(f.etiqueta)}</strong>
                    <p>${esc(f.detalle || 'El archivo no tiene texto legible. Ábrelo para revisarlo.')}</p>
                    <div class="mg-acc">
                        ${f.archivo && f.archivo.archivoId ? `<button type="button" class="mg-btn" data-abrir-arch="${esc(f.archivo.archivoId)}">Abrir archivo</button>` : ''}
                        ${f.archivo && f.archivo.gmailUrl ? `<a class="mg-btn" target="_blank" rel="noopener" href="${esc(f.archivo.gmailUrl)}">Ver correo</a>` : ''}
                    </div>
                </div>`).join('')}

                ${confs.map((c, idx) => {
                    const kCj = regPlant('cj-' + idx, c.consultaJuridica);
                    return `<div class="mg-aviso mg-aviso--alerta">
                        <strong>${esc(c.titulo)}</strong>
                        <p>El Visor eligió <strong>${esc(c.elegido)}</strong> (${esc(c.elegidoFuente)}). ${esc(c.razon)}</p>
                        <p>Con ${esc(c.elegido)}: <strong>${esc(c.montoElegido != null ? peso(c.montoElegido) : 'por calcular')}</strong> · Con ${esc(c.otro)} (${esc(c.otroFuente)}): <strong>${esc(c.montoOtro != null ? peso(c.montoOtro) : 'por calcular')}</strong>.</p>
                        <p>${c.resuelto ? 'Conflicto marcado como resuelto.' : 'Con este conflicto sin resolver no se puede pasar a Avisar.'}</p>
                        ${/* guardian-ok: htmlCorreoBox escapa todo con esc() */ htmlCorreoBox(kCj, 'Consulta lista para Jurídica', c.consultaJuridica)}
                        ${ctx.admin && !c.resuelto ? `<div class="mg-acc"><button type="button" class="mg-btn" data-resolver-conf="${esc(String(c.elegidoDias || ''))}">Ya respondió Jurídica: confirmar ${esc(c.elegido)}</button>${c.otroDias ? `<button type="button" class="mg-btn" data-resolver-conf="${esc(String(c.otroDias))}">Aplicar ${esc(c.otro)}</button>` : ''}</div>` : ''}
                    </div>`;
                }).join('')}

                ${nc ? `<div class="mg-aviso mg-aviso--ok">
                    <strong>El Visor propone: no corresponde multa</strong>
                    <p>${esc(nc.motivo)}</p>
                    ${nc.respaldo ? `<blockquote class="mg-cita">«${esc(nc.respaldo)}»</blockquote>` : ''}
                    <p>Fuente: ${esc(nc.fuente)}</p>
                    ${ctx.admin ? `<div class="mg-acc"><button type="button" class="mg-btn mg-btn--ok" id="mg-cerrar-nc">Confirmar cierre sin multa</button></div>` : ''}
                </div>` : ''}

                ${filasAtrasadas.some(x => x.neto == null) && ctx.admin ? `<div class="mg-sub">
                    <h3>Monto neto de las entregas atrasadas</h3>
                    <p>Se cobra sobre el neto de cada entrega atrasada (aparece en la guía o factura).</p>
                    <div class="mg-manual">${filasAtrasadas.map(e => `<div class="mg-campo">
                        <label for="mg-neto-${esc(e.id)}">Neto guía ${esc(e.guia || e.id)} (${esc(fmtFecha(e.fecha))})</label>
                        <input type="number" min="0" step="1" id="mg-neto-${esc(e.id)}" data-mg-neto="${esc(e.id)}" value="${esc(e.neto == null ? '' : e.neto)}">
                    </div>`).join('')}
                    <button type="button" class="mg-btn" id="mg-guardar-netos">Guardar montos</button></div>
                </div>` : ''}

                <div class="mg-acc">
                    ${ctx.admin && !nc ? `<button type="button" class="mg-btn mg-btn--pri" id="mg-revision-ok"${confAbiertos.length ? ' disabled' : ''}>Continuar a Acta e informe</button>` : ''}
                </div>
            </section>`;
        } else if (pasoObj.id === 'acta_informe') {
            const venceActa = ultEntregaFecha ? sumarH(ultEntregaFecha, MI().PLAZOS_PROTOCOLO.acta) : '';
            const fechaActa = p.acta ? (typeof p.acta === 'object' ? p.acta.fecha : p.acta) : '';
            const venceFirma = fechaActa ? sumarH(fechaActa, MI().PLAZOS_PROTOCOLO.aviso) : '';
            const kActa = regPlant('acta', MI().plantillaCorreo('acta', oc, inv));
            const kFirma = regPlant('firma', MI().plantillaCorreo('solicitar_firma', oc, inv));
            const listoAvisar = !!(p.acta && p.informeFirmado && p.vistoBueno) && !(inv.conflictos || []).some(c => !c.resuelto);

            cuerpoPaso = `<section class="mg-card" aria-labelledby="mg-h-paso">
                <h2 id="mg-h-paso">Acta e informe</h2>
                <p>Según el protocolo, primero va el acta con el atraso a Contabilidad (con copia a la Dirección de Salud), luego la firma de Mariel en el informe y el visto bueno escrito de la Dirección. La firma nunca la pone el sistema.</p>

                <div class="mg-sub">
                    <div class="mg-sub__cab">
                        <h3>1. Acta con atraso a Contabilidad</h3>
                        <span class="mg-tag ${p.acta ? 'mg-tag--ok' : ''}">${esc(p.acta ? 'Listo' : venceActa ? 'Plazo: ' + fmtFecha(venceActa) + ' (2 días hábiles)' : '2 días hábiles desde la entrega')}</span>
                    </div>
                    ${/* guardian-ok: htmlReconocido escapa todo */ htmlReconocido('acta', recActa, p.acta, ctx.admin)}
                    ${!p.acta ? `${/* guardian-ok: htmlCorreoBox escapa todo */ htmlCorreoBox(kActa, 'Correo para Contabilidad (cc Dirección de Salud)', plantillas[kActa])}${/* guardian-ok: htmlManual escapa todo */ htmlManual('acta', 'Ya lo envié', 'Guardar envío del acta', est.manualAbierto, ctx.admin, hoy)}` : ''}
                </div>

                <div class="mg-sub">
                    <div class="mg-sub__cab">
                        <h3>2. Informe firmado por Mariel</h3>
                        <span class="mg-tag ${p.informeFirmado ? 'mg-tag--ok' : ''}">${esc(p.informeFirmado ? 'Firmado' : venceFirma ? 'Plazo: ' + fmtFecha(venceFirma) + ' (1 día hábil)' : '1 día hábil desde el acta')}</span>
                    </div>
                    ${/* guardian-ok: htmlReconocido escapa todo */ htmlReconocido('informeFirmado', recFirma, p.informeFirmado, ctx.admin)}
                    ${!p.informeFirmado ? `${/* guardian-ok: htmlCorreoBox escapa todo */ htmlCorreoBox(kFirma, 'Correo para firma de Mariel y visto bueno de la Dirección', plantillas[kFirma])}${/* guardian-ok: htmlManual escapa todo */ htmlManual('informeFirmado', 'Ya llegó firmado', 'Guardar fecha de firma', est.manualAbierto, ctx.admin, hoy)}` : ''}
                </div>

                <div class="mg-sub">
                    <div class="mg-sub__cab">
                        <h3>3. Visto bueno escrito de la Dirección</h3>
                        <span class="mg-tag ${p.vistoBueno ? 'mg-tag--ok' : ''}">${esc(p.vistoBueno ? 'Aprobado' : 'Obligatorio antes de avisar')}</span>
                    </div>
                    ${/* guardian-ok: htmlReconocido escapa todo */ htmlReconocido('vistoBueno', recVB, p.vistoBueno, ctx.admin)}
                    ${!p.vistoBueno ? /* guardian-ok: htmlManual escapa todo */ htmlManual('vistoBueno', 'Ya llegó el visto bueno', 'Guardar visto bueno', est.manualAbierto, ctx.admin, hoy) : ''}
                </div>

                <div class="mg-acc">
                    <button type="button" class="mg-btn mg-btn--pri" id="mg-ir-avisar"${listoAvisar ? '' : ' disabled'}>Seguir a Avisar al proveedor</button>
                </div>
            </section>`;
        } else if (pasoObj.id === 'avisar') {
            const confAbiertos = (inv.conflictos || []).filter(c => !c.resuelto);
            const bloqueado = confAbiertos.length > 0 || !p.acta || !p.informeFirmado || !p.vistoBueno;
            const kAviso = regPlant('aviso', MI().plantillaCorreo('aviso_proveedor', oc, inv));
            cuerpoPaso = `<section class="mg-card" aria-labelledby="mg-h-paso">
                <h2 id="mg-h-paso">Avisar al proveedor</h2>
                <p>Envía el aviso («notificación») al proveedor con copia a Compras y Contabilidad. El Visor nunca envía correos: cópialo, revísalo y envíalo tú.</p>
                ${bloqueado ? `<div class="mg-aviso mg-aviso--alerta"><strong>Aún no puedes avisar al proveedor.</strong><p>${esc(confAbiertos.length ? 'Primero hay que resolver la contradicción entre documentos en Revisión.' : 'Faltan el acta enviada, el informe firmado por Mariel y el visto bueno escrito de la Dirección.')}</p></div>` : `
                    ${/* guardian-ok: htmlReconocido escapa todo */ htmlReconocido('notificada', recAviso, p.notificada ? (p.avisoInfo || p.notificada) : null, ctx.admin)}
                    ${!p.notificada ? `${/* guardian-ok: htmlCorreoBox escapa todo */ htmlCorreoBox(kAviso, 'Correo de aviso al proveedor (cc Compras y Contabilidad)', plantillas[kAviso])}${/* guardian-ok: htmlManual escapa todo */ htmlManual('notificada', 'Ya lo envié', 'Guardar fecha de aviso', est.manualAbierto, ctx.admin, hoy)}` : `<div class="mg-acc"><button type="button" class="mg-btn mg-btn--pri" id="mg-ir-resp">Ver paso de Respuesta</button></div>`}
                `}
            </section>`;
        } else if (pasoObj.id === 'respuesta') {
            const venceDesc = p.notificada ? sumarH(p.notificada, MI().PLAZOS_PROTOCOLO.descargos) : '';
            const venceInf = venceDesc ? sumarH(venceDesc, MI().PLAZOS_PROTOCOLO.informeJuridica) : '';
            const kJur = regPlant('jur', MI().plantillaCorreo('informe_juridica', oc, inv));
            cuerpoPaso = `<section class="mg-card" aria-labelledby="mg-h-paso">
                <h2 id="mg-h-paso">Respuesta del proveedor</h2>
                <p>El proveedor tiene 5 días hábiles desde el aviso para enviar sus descargos${venceDesc ? ` (hasta el ${fmtFecha(venceDesc)})` : ''}. Luego hay 2 días hábiles para enviar el informe a Jurídica${venceInf ? ` (hasta el ${fmtFecha(venceInf)})` : ''}, aunque el proveedor no responda.</p>
                ${recDescargos ? `<div class="mg-aviso mg-aviso--correo">
                    <strong>Llegó correo del proveedor el ${esc(fmtFecha(recDescargos.fecha))}</strong>
                    <blockquote class="mg-cita">«${esc(recDescargos.frase)}»</blockquote>
                    <p>${esc(recDescargos.adjuntos && recDescargos.adjuntos.length ? 'Trae adjuntos: ' + recDescargos.adjuntos.join(', ') : 'No trae archivos adjuntos.')}</p>
                    <p>Propuesta del Visor: registrar con descargos para incluirlos en el informe a Jurídica.</p>
                    <div class="mg-acc">
                        ${recDescargos.gmailUrl ? `<a class="mg-btn" target="_blank" rel="noopener" href="${esc(recDescargos.gmailUrl)}">Ver correo</a>` : ''}
                        ${ctx.admin && p.descargos !== 'con' ? '<button type="button" class="mg-btn mg-btn--ok" data-descargos="con">Confirmar descargos recibidos</button>' : ''}
                    </div>
                </div>` : ''}
                ${ctx.admin && !p.descargos ? `<div class="mg-acc">
                    <button type="button" class="mg-btn" data-descargos="con">Llegaron descargos</button>
                    <button type="button" class="mg-btn" data-descargos="sin">Venció sin descargos</button>
                </div>` : p.descargos ? `<div class="mg-aviso mg-aviso--ok"><strong>${esc(p.descargos === 'con' ? 'Descargos del proveedor registrados.' : 'Sin descargos dentro del plazo.')}</strong></div>` : ''}
                <div class="mg-sub">
                    <h3>Enviar informe a Jurídica (2 días hábiles)</h3>
                    ${/* guardian-ok: htmlReconocido escapa todo */ htmlReconocido('informe', recInfJur, p.informe ? (p.informeInfo || p.informe) : null, ctx.admin)}
                    ${!p.informe ? `${/* guardian-ok: htmlCorreoBox escapa todo */ htmlCorreoBox(kJur, 'Correo para Dirección Jurídica', plantillas[kJur])}${/* guardian-ok: htmlManual escapa todo */ htmlManual('informe', 'Ya lo envié', 'Guardar envío a Jurídica', est.manualAbierto, ctx.admin, hoy)}` : `<div class="mg-acc"><button type="button" class="mg-btn mg-btn--pri" id="mg-ir-dec">Ir a Decisión de Jurídica</button></div>`}
                </div>
            </section>`;
        } else {
            const venceRes = p.informe ? sumarH(p.informe, MI().PLAZOS_PROTOCOLO.resolucion) : '';
            const vencePago = p.resolucion ? sumarH(p.resolucion, MI().PLAZOS_PROTOCOLO.cobro) : '';
            const kCobro = regPlant('cobro', MI().plantillaCorreo('cobro_contabilidad', oc, inv));
            cuerpoPaso = `<section class="mg-card" aria-labelledby="mg-h-paso">
                <h2 id="mg-h-paso">Decisión de Jurídica</h2>
                ${pasoAuto.cerrada ? `<div class="mg-aviso mg-aviso--ok">
                    <strong>Proceso cerrado</strong>
                    <p>${esc(p.pago ? `Multa pagada o descontada el ${fmtFecha(p.pago)}.` : p.cerradaPorNoCorresponde ? `Cerrada sin multa: ${p.cerradaPorNoCorresponde.motivo || 'no corresponde'}.` : p.resultado === 'desestima' ? `Resolución del ${fmtFecha(p.resolucion)}: se desestimó la multa.` : 'Multa cerrada.')}</p>
                </div>` : `
                    <p>Jurídica tiene 3 días hábiles para resolver${venceRes ? ` (hasta el ${fmtFecha(venceRes)})` : ''}. Si aplica la multa y no se descuenta, el plazo de cobro es de 10 días hábiles.</p>
                    ${recResol && !p.resolucion ? `<div class="mg-aviso mg-aviso--correo">
                        <strong>Correo de Jurídica el ${esc(fmtFecha(recResol.fecha))}</strong>
                        <blockquote class="mg-cita">«${esc(recResol.frase)}»</blockquote>
                        ${recResol.gmailUrl ? `<div class="mg-acc"><a class="mg-btn" target="_blank" rel="noopener" href="${esc(recResol.gmailUrl)}">Ver correo</a></div>` : ''}
                    </div>` : ''}
                    ${!p.resolucion && ctx.admin ? `<div class="mg-manual">
                        <div class="mg-campo"><label for="mg-f-res">Fecha de la resolución</label><input type="date" id="mg-f-res" value="${esc(hoy)}" max="${esc(hoy)}"></div>
                        <button type="button" class="mg-btn mg-btn--pri" data-res="aplica">Aplica la multa</button>
                        <button type="button" class="mg-btn" data-res="desestima">La desestima (sin multa)</button>
                    </div>` : ''}
                    ${p.resolucion && p.resultado === 'aplica' && !p.pago ? `<div class="mg-sub">
                        <h3>Cobro o descuento (10 días hábiles${vencePago ? ` · hasta el ${fmtFecha(vencePago)}` : ''})</h3>
                        ${/* guardian-ok: htmlReconocido escapa todo */ htmlReconocido('pago', recCobro, null, ctx.admin)}
                        ${/* guardian-ok: htmlCorreoBox escapa todo */ htmlCorreoBox(kCobro, 'Correo para Contabilidad / Finanzas', plantillas[kCobro])}
                        ${/* guardian-ok: htmlManual escapa todo */ htmlManual('pago', 'Ya se pagó o descontó', 'Marcar pagada o descontada', est.manualAbierto, ctx.admin, hoy)}
                    </div>` : ''}
                `}
            </section>`;
        }

        /* Lateral: monto + Lo que llevamos (4 hitos y Ver todo) */
        const hitos = MI().hitosDe(oc);
        const hitosVis = est.verTodosHitos ? hitos : hitos.slice(0, 4);
        const calc = inv.calculo || {};
        const montoMostrar = inv.noCorresponde ? '$0 (sin multa)' : (!inv.reglaElegida || calc.falta) ? 'Por calcular' : peso(calc.total);
        const montoNota = inv.noCorresponde
            ? 'Propuesta: no corresponde multa.'
            : !inv.reglaElegida
                ? 'Falta leer la cláusula de multa.'
                : calc.falta
                    ? 'Falta el neto de una entrega atrasada.'
                    : `${num(inv.reglaElegida.pct).toLocaleString('es-CL')}% por día sobre el neto de cada entrega atrasada${calc.topada ? ' (tope aplicado)' : ''}.`;

        host.innerHTML = `<div class="mg-vista" id="mg-pantalla">
            <header class="mg-top">
                <div class="mg-top__izq">
                    <button type="button" class="mg-btn" id="mg-volver"><i class="ph-bold ph-arrow-left" aria-hidden="true"></i> Volver a la orden</button>
                    <div class="mg-top__tit">
                        <h1>Multa · OC ${esc(oc.numeroOC || '')}</h1>
                        <p>${esc(oc.proveedor || '')}</p>
                    </div>
                </div>
                <div class="mg-estado mg-estado--${esc(pasoAuto.estadoBanner)}" role="status">${esc(pasoAuto.etiquetaBanner)}</div>
            </header>

            <nav class="mg-pasos-wrap" aria-label="Pasos de la multa">
                <p class="mg-pasos-movil"><span>Paso ${num(pasoObj.num)} de 6: ${esc(pasoObj.titulo)}</span><span>${esc(pasoObj.responsable)}</span></p>
                <ol class="mg-pasos">${pasos.map((x, i) => {
                    const hecho = i < pasoAuto.indice || pasoAuto.cerrada;
                    const actual = x.id === pasoObj.id;
                    const cls = actual ? 'is-actual' : hecho ? 'is-hecho' : '';
                    const habilitado = i <= pasoAuto.indice || pasoAuto.cerrada;
                    return `<li><button type="button" class="mg-paso-btn ${esc(cls)}" data-ir-paso="${esc(x.id)}"${habilitado ? '' : ' disabled'}${actual ? ' aria-current="step"' : ''}><strong>${num(x.num)}. ${esc(x.titulo)}</strong><span>${esc(x.responsable)}</span></button></li>`;
                }).join('')}</ol>
            </nav>

            <div class="mg-grid">
                <div class="mg-main">${/* guardian-ok: cuerpoPaso escapa todos los datos con esc() */ cuerpoPaso}</div>
                <aside class="mg-aside" aria-label="Resumen de la multa">
                    <section class="mg-card">
                        <p class="mg-monto-lbl">Monto estimado</p>
                        <div class="mg-monto-val">${esc(montoMostrar)}</div>
                        <p>${esc(montoNota)}</p>
                    </section>
                    <section class="mg-card">
                        <h3>Lo que llevamos</h3>
                        ${hitosVis.length ? `<ul class="mg-hitos">${hitosVis.map(h => `<li><time>${esc(fmtFecha(h.fecha))}</time><span>${esc(h.texto)}</span></li>`).join('')}</ul>` : '<p>Todavía no se confirma el primer paso.</p>'}
                        ${hitos.length > 4 ? `<div class="mg-acc"><button type="button" class="mg-btn mg-btn--discreto" id="mg-ver-hitos">${est.verTodosHitos ? 'Ver menos' : `Ver todo (${num(hitos.length)})`}</button></div>` : ''}
                    </section>
                </aside>
            </div>
        </div>`;

        /* Eventos de la pantalla */
        const q = (sel) => host.querySelector(sel);
        const volver = q('#mg-volver');
        if (volver && typeof ctx.volver === 'function') volver.addEventListener('click', () => ctx.volver());

        host.querySelectorAll('[data-ir-paso]').forEach(b => b.addEventListener('click', () => {
            est.pasoVista = b.dataset.irPaso;
            est.manualAbierto = '';
            montar(host, oc, ctx);
        }));

        const bh = q('#mg-ver-hitos');
        if (bh) bh.addEventListener('click', () => { est.verTodosHitos = !est.verTodosHitos; montar(host, oc, ctx); });

        host.querySelectorAll('[data-copiar]').forEach(b => b.addEventListener('click', () => {
            const pl = plantillas[b.dataset.copiar];
            if (pl) copiarTexto(textoCorreoParaCopiar(pl), 'Correo copiado', ctx.toast);
        }));

        host.querySelectorAll('[data-abrir-manual]').forEach(b => b.addEventListener('click', () => {
            est.manualAbierto = b.dataset.abrirManual;
            montar(host, oc, ctx);
        }));
        const bcm = q('[data-cerrar-manual]');
        if (bcm) bcm.addEventListener('click', () => { est.manualAbierto = ''; montar(host, oc, ctx); });

        host.querySelectorAll('[data-ver-guia]').forEach(b => b.addEventListener('click', () => {
            if (typeof ctx.verGuia === 'function') ctx.verGuia(b.dataset.verGuia, b.dataset.guia);
        }));
        host.querySelectorAll('[data-corregir-rec]').forEach(b => b.addEventListener('click', () => {
            if (typeof ctx.editarRecepcion === 'function') ctx.editarRecepcion(b.dataset.corregirRec);
        }));
        host.querySelectorAll('[data-abrir-arch]').forEach(b => b.addEventListener('click', () => {
            if (typeof ctx.verArchivoPorId === 'function') ctx.verArchivoPorId(b.dataset.abrirArch);
        }));

        const reinv = q('#mg-reinvestigar');
        if (reinv) reinv.addEventListener('click', () => {
            est.ultimaRevCorreoMs = 0;
            cargarInvestigacion(oc, ctx, est).then(() => { if (host.isConnected) montar(host, oc, ctx); });
            montar(host, oc, ctx);
        });

        const subirArriba = () => {
            const mc = document && document.querySelector && document.querySelector('.main-content');
            if (mc) mc.scrollTop = 0;
            if (window.scrollTo) window.scrollTo(0, 0);
        };
        const guardarTx = async (fnCambios, texto, siguientePaso) => {
            if (!ctx.admin || typeof ctx.registrar !== 'function') return;
            try {
                await ctx.registrar(fnCambios, texto);
                if (siguientePaso) { est.pasoVista = siguientePaso; subirArriba(); }
                est.manualAbierto = '';
            } catch (e) {
                if (ctx.toast) ctx.toast('No se guardó', String((e && e.message) || e), 'error');
            }
        };

        const bLleg = q('#mg-llegada-ok');
        if (bLleg) bLleg.addEventListener('click', () => {
            if (p.llegada) { est.pasoVista = 'revision'; montar(host, oc, ctx); return; }
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                if (prev.llegada && prev.llegada.en) return { multaProceso: prev };
                return { multaProceso: { ...prev, llegada: { por: ctx.usuario || '', en: hoyISO() } } };
            }, 'Llegada de la mercadería confirmada para la revisión de multa.', 'revision');
        });

        const bNetos = q('#mg-guardar-netos');
        if (bNetos) bNetos.addEventListener('click', () => {
            const netos = { ...((oc.multaCalculo && oc.multaCalculo.netos) || {}) };
            host.querySelectorAll('[data-mg-neto]').forEach(inp => { if (inp.value !== '') netos[inp.dataset.mgNeto] = num(inp.value); });
            guardarTx((fresca) => {
                const mc = (fresca && fresca.multaCalculo) || {};
                return { multaCalculo: { ...mc, netos: { ...(mc.netos || {}), ...netos }, base: mc.base || 'entrega', regla: inv.reglaElegida || mc.regla || null } };
            }, 'Montos netos de entregas guardados para el cálculo de multa.');
        });

        host.querySelectorAll('[data-resolver-conf]').forEach(b => b.addEventListener('click', () => {
            const dias = num(b.dataset.resolverConf);
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                const mc = (fresca && fresca.multaCalculo) || {};
                return {
                    multaProceso: { ...prev, conflictoResuelto: { dias, en: hoyISO(), por: ctx.usuario || '' } },
                    multaCalculo: { ...mc, plazoConfirmado: dias || mc.plazoConfirmado || 0 }
                };
            }, `Plazo de entrega confirmado tras consulta a Jurídica (${dias} días hábiles).`);
        }));

        const bNc = q('#mg-cerrar-nc');
        if (bNc && inv.noCorresponde) bNc.addEventListener('click', () => {
            const nc = inv.noCorresponde;
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                return {
                    multaProceso: { ...prev, cerradaPorNoCorresponde: { codigo: nc.codigo, motivo: nc.motivo, en: hoyISO(), por: ctx.usuario || '' } },
                    multa: { ...((fresca && fresca.multa) || {}), estado: 'no_se_cursa', monto: 0, nota: nc.motivo }
                };
            }, `Cierre sin multa confirmado: ${nc.motivo}`, 'decision');
        });

        const bRevOk = q('#mg-revision-ok');
        if (bRevOk) bRevOk.addEventListener('click', () => {
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                const mc = (fresca && fresca.multaCalculo) || {};
                return {
                    multaProceso: { ...prev, revisionOk: prev.revisionOk || hoyISO() },
                    multaCalculo: { ...mc, base: mc.base || 'entrega', regla: mc.regla || inv.reglaElegida || null }
                };
            }, 'Revisión automática de multa confirmada.', 'acta_informe');
        });

        const bIrAv = q('#mg-ir-avisar');
        if (bIrAv) bIrAv.addEventListener('click', () => { est.pasoVista = 'avisar'; montar(host, oc, ctx); });
        const bIrRp = q('#mg-ir-resp');
        if (bIrRp) bIrRp.addEventListener('click', () => { est.pasoVista = 'respuesta'; montar(host, oc, ctx); });
        const bIrDc = q('#mg-ir-dec');
        if (bIrDc) bIrDc.addEventListener('click', () => { est.pasoVista = 'decision'; montar(host, oc, ctx); });

        /* Confirmar paso detectado por correo (sin pisar si ya fue anotado manualmente) */
        const mapaRec = { acta: recActa, informeFirmado: recFirma, vistoBueno: recVB, notificada: recAviso, informe: recInfJur, pago: recCobro };
        host.querySelectorAll('[data-aplicar-correo]').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.aplicarCorreo, r = mapaRec[k];
            if (!r) return;
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                if (prev[k] && (typeof prev[k] === 'string' || prev[k].origen === 'manual')) return { multaProceso: prev };
                const np = { ...prev };
                if (k === 'notificada') { np.notificada = r.fecha; np.avisoInfo = { fecha: r.fecha, origen: 'correo', correoId: r.id, frase: r.frase }; }
                else if (k === 'informe') { np.informe = r.fecha; if (!np.descargos) np.descargos = 'sin'; np.informeInfo = { fecha: r.fecha, origen: 'correo', correoId: r.id, frase: r.frase }; }
                else if (k === 'pago') { np.pago = r.fecha; }
                else { np[k] = { fecha: r.fecha, origen: 'correo', correoId: r.id, frase: r.frase }; }
                return { multaProceso: np };
            }, `Paso registrado según el correo del ${fmtFecha(r.fecha)}.`, k === 'notificada' ? 'respuesta' : k === 'informe' ? 'decision' : '');
        }));

        /* Deshacer un paso (si vino de correo, lo agrega a correosIgnorados) */
        host.querySelectorAll('[data-deshacer]').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.deshacer, cid = b.dataset.cid || '';
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                const np = { ...prev };
                delete np[k];
                if (k === 'notificada') delete np.avisoInfo;
                if (k === 'informe') delete np.informeInfo;
                if (cid) np.correosIgnorados = [...new Set([...(np.correosIgnorados || []), cid])];
                return { multaProceso: np };
            }, 'Registro del paso deshecho.');
        }));

        /* Guardar fecha manual («Ya lo envié») */
        host.querySelectorAll('[data-guardar-manual]').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.guardarManual;
            const inp = q(`#mg-f-${k}`);
            const fVal = inp ? inp.value : hoy;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(fVal) || fVal > hoy) {
                if (ctx.toast) ctx.toast('Revisa la fecha', 'Debe ser hoy o un día anterior.', 'warning');
                return;
            }
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                const np = { ...prev };
                if (k === 'notificada') { np.notificada = fVal; np.avisoInfo = { fecha: fVal, origen: 'manual' }; }
                else if (k === 'informe') { np.informe = fVal; if (!np.descargos) np.descargos = 'sin'; np.informeInfo = { fecha: fVal, origen: 'manual' }; }
                else if (k === 'pago') { np.pago = fVal; }
                else { np[k] = { fecha: fVal, origen: 'manual' }; }
                return { multaProceso: np };
            }, `Paso anotado con fecha ${fmtFecha(fVal)}.`, k === 'notificada' ? 'respuesta' : k === 'informe' ? 'decision' : '');
        }));

        /* Descargos del proveedor */
        host.querySelectorAll('[data-descargos]').forEach(b => b.addEventListener('click', () => {
            const val = b.dataset.descargos;
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                return { multaProceso: { ...prev, descargos: val, descargosInfo: { fecha: (recDescargos && recDescargos.fecha) || hoyISO(), origen: recDescargos ? 'correo' : 'manual' } } };
            }, val === 'con' ? 'Descargos del proveedor confirmados.' : 'Registrado sin descargos dentro del plazo.');
        }));

        /* Resolución de Jurídica */
        host.querySelectorAll('[data-res]').forEach(b => b.addEventListener('click', () => {
            const res = b.dataset.res;
            const inp = q('#mg-f-res');
            const fVal = inp ? inp.value : hoy;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(fVal) || fVal > hoy) {
                if (ctx.toast) ctx.toast('Revisa la fecha', 'Debe ser hoy o un día anterior.', 'warning');
                return;
            }
            const monto = !inv.noCorresponde && inv.reglaElegida && !calc.falta ? calc.total : 0;
            const txt = res === 'aplica' ? `Resolución del ${fmtFecha(fVal)}: aplica la multa.` : `Resolución del ${fmtFecha(fVal)}: se desestima la multa.`;
            guardarTx((fresca) => {
                const prev = (fresca && fresca.multaProceso) || {};
                return {
                    multaProceso: { ...prev, resolucion: fVal, resultado: res },
                    multa: { ...((fresca && fresca.multa) || {}), estado: res === 'aplica' ? 'cursada' : 'no_se_cursa', monto: res === 'aplica' ? monto : 0, nota: txt }
                };
            }, txt);
        }));
    }

    const api = { montar, _estadoPorOrden: estadoPorOrden };
    window.SAR_MultaGuiada = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
