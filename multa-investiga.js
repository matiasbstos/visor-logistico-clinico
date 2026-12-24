/* ==========================================================================
   INVESTIGACIÓN AUTOMÁTICA DE MULTAS (v21.380, DECISIONES 4.419)
   Módulo puro (sin DOM ni escrituras en Firestore):
   - Reúne hallazgos desde la orden, Mercado Público, correos de la bitácora y documentos (TDR, cotización, guías).
   - Distingue plazo ofrecido vs máximo de bases, detecta TDR en blanco vs completado, contradicciones y casos donde no corresponde multa.
   - Principio conservador: ante cualquier duda, negación, pregunta o contacto no registrado, NUNCA propone avanzar; muestra el correo como «Léelo tú».
   - Reconoce correos enviados y recibidos solo contra contactos registrados en el directorio del Visor (sin correos personales en el código).
   ========================================================================== */
(function (window) {
    'use strict';

    /* Tabla única de roles del protocolo (sin correos de personas, sin vacaciones ni reemplazos escritos en el código).
       Los correos se cargan del directorio del Visor (Config_Correo/principal.multaDestinatarios y Proveedores). */
    const DESTINATARIOS = {
        contabilidad: { clave: 'contabilidad', etiqueta: 'Contabilidad', correo: '' },
        direccion: { clave: 'direccion', etiqueta: 'Dirección de Salud', correo: '' },
        mariel: { clave: 'mariel', etiqueta: 'Mariel (firma técnica)', correo: '' },
        compras: { clave: 'compras', etiqueta: 'Compras', correo: '' },
        juridica: { clave: 'juridica', etiqueta: 'Dirección Jurídica', correo: '' },
        finanzas: { clave: 'finanzas', etiqueta: 'Finanzas', correo: '' }
    };

    /* Plazos del protocolo del 15-12-2026 (en días hábiles). */
    const PLAZOS_PROTOCOLO = {
        acta: 2,
        aviso: 1,
        descargos: 5,
        informeJuridica: 2,
        resolucion: 3,
        cobro: 10
    };

    /* Barra de 6 pasos con su responsable debajo. */
    const PASOS_GUIA = [
        { id: 'llegada', num: 1, titulo: 'Llegada', responsable: 'Tú' },
        { id: 'revision', num: 2, titulo: 'Revisión', responsable: 'El Visor' },
        { id: 'acta_informe', num: 3, titulo: 'Acta e informe', responsable: 'Mariel y la Dirección' },
        { id: 'avisar', num: 4, titulo: 'Avisar', responsable: 'Tú' },
        { id: 'respuesta', num: 5, titulo: 'Respuesta', responsable: 'El proveedor' },
        { id: 'decision', num: 6, titulo: 'Decisión', responsable: 'Jurídica' }
    ];

    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const peso = (n) => '$' + Math.round(num(n)).toLocaleString('es-CL');
    const fmtFecha = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const fmtCorto = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}-${m[2]}` : ''; };
    const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
    const emailValido = (e) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/.test(String(e || '').trim());

    function claveOC(raw) {
        const m = /(\d{4,8})\s*-\s*(\d{1,5})\s*-\s*([A-Z]{2}\d{2})/i.exec(String(raw || ''));
        return m ? `${m[1]}-${parseInt(m[2], 10)}-${m[3].toUpperCase()}` : '';
    }

    function diaChile(iso) {
        if (!iso) return '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
        const d = new Date(iso);
        if (isNaN(d)) return '';
        try {
            return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
        } catch (e) {
            return d.toISOString().slice(0, 10);
        }
    }

    function sumarHabilesFallback(iso, dias) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
        if (!m) return '';
        const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
        let rest = Math.max(0, Math.floor(num(dias)));
        while (rest > 0) {
            d.setUTCDate(d.getUTCDate() + 1);
            const w = d.getUTCDay();
            if (w !== 0 && w !== 6) rest--;
        }
        return d.toISOString().slice(0, 10);
    }

    function habilesEntreFallback(a, b) {
        if (!a || !b || b <= a) return 0;
        const da = new Date(a.slice(0, 10) + 'T12:00:00Z'), db = new Date(b.slice(0, 10) + 'T12:00:00Z');
        let n = 0;
        while (da < db) {
            da.setUTCDate(da.getUTCDate() + 1);
            const w = da.getUTCDay();
            if (w !== 0 && w !== 6) n++;
        }
        return n;
    }

    function depsDe(d) {
        const x = d || {};
        const S = window.SAR_SeguimientoOC || {};
        const P = window.SAR_PlazosOC || {};
        const L = window.SAR_Lector || {};
        const C = window.SAR_CorreoLectura || {};
        const B = window.SAR_Bitacora || {};
        return {
            sumarHabiles: x.sumarHabiles || S.sumarHabiles || sumarHabilesFallback,
            habilesEntre: x.habilesEntre || S.habilesEntre || habilesEntreFallback,
            extraerCorreo: x.extraerCorreo || L.extraerCorreo || (() => ({})),
            prorrogaDe: x.prorrogaDe || C.prorrogaDe || (() => ({ aceptada: null, pendiente: null })),
            novedades: x.novedades || C.novedades || (() => []),
            extraerPropuestasDeCorreos: x.extraerPropuestasDeCorreos || B.extraerPropuestasDeCorreos || ((evs, fn) => {
                const out = [];
                (evs || []).forEach(ev => {
                    const ex = fn([ev.asunto || '', ev.resumen || ''].join('\n')) || {};
                    if (ex.aceptada) out.push({ campo: 'aceptada', valor: ex.aceptada, origen: (ex.origenes && ex.origenes.aceptada) || ev.resumen || '', fecha: ev.fecha || '', gmailUrl: ev.gmailUrl || '' });
                });
                return out;
            }),
            calcular: x.calcular || P.calcular,
            entregasDe: x.entregasDe || P.entregasDe,
            netoOrden: x.netoOrden || P.netoOrden,
            reglaDe: x.reglaDe || P.reglaDe
        };
    }

    /** Extrae solo el texto nuevo escrito en el correo, descartando reenvíos e historial citado. */
    function textoNuevoDeCorreo(raw) {
        const s = String(raw || '').split('[[REENVIADO]]')[0] || '';
        const lineas = s.split(/\r?\n/);
        const limpias = [];
        for (let i = 0; i < lineas.length; i++) {
            const l = lineas[i].trim();
            if (/^>/.test(l)) break;
            if (/^(?:el|on)\s+.+(?:escribi[oó]|wrote)\s*:?\s*$/i.test(l)) break;
            if (/^-{2,}\s*(?:mensaje\s+original|original\s+message|forwarded\s+message|mensaje\s+reenviado)/i.test(l)) break;
            if (/^_{4,}$/.test(l)) break;
            if (/^\*?(?:de|from)\s*:/i.test(l) && lineas.slice(i + 1, i + 4).some(sig => /^\*?(?:enviado|enviada|sent|fecha|date|para|to)\s*:/i.test(sig.trim()))) break;
            limpias.push(lineas[i]);
        }
        return limpias.join('\n').trim();
    }

    /** Extrae todos los correos electrónicos en minúsculas de un campo De/Para/CC. */
    function extraerEmails(texto) {
        const out = [];
        const re = /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi;
        let m;
        while ((m = re.exec(String(texto || ''))) !== null) {
            const e = m[1].toLowerCase();
            if (!out.includes(e)) out.push(e);
        }
        return out;
    }

    /** Combina los destinatarios base con los guardados en el directorio del Visor (sin hardcodear correos). */
    function combinarDestinatarios(override) {
        const out = {};
        Object.keys(DESTINATARIOS).forEach(k => {
            const base = DESTINATARIOS[k];
            const ov = override && override[k];
            const correo = typeof ov === 'string' ? ov.trim() : (ov && typeof ov.correo === 'string' ? ov.correo.trim() : base.correo);
            out[k] = { ...base, correo };
        });
        if (override && override.proveedor) {
            const p = override.proveedor;
            out.proveedor = { clave: 'proveedor', etiqueta: 'Proveedor', correo: typeof p === 'string' ? p.trim() : String((p && p.correo) || '').trim() };
        }
        return out;
    }

    /** Devuelve los correos registrados para un rol desde el directorio (vacío si no está registrado). */
    function correosRegistradosDe(rolClave, dest, oc) {
        if (rolClave === 'proveedor') {
            const bruto = [
                dest && dest.proveedor && dest.proveedor.correo,
                oc && oc.datos && oc.datos.proveedorCorreo,
                oc && oc.proveedorCorreo
            ].filter(Boolean).join(', ');
            return extraerEmails(bruto);
        }
        const cfg = dest && dest[rolClave];
        return extraerEmails(cfg && cfg.correo ? cfg.correo : '');
    }

    /** Clasifica el tipo de documento para investigación de multas (sin cambiar bitacora-oc.js). */
    function clasificarDocumento(nombre, categoria) {
        const c = norm(categoria || '');
        if (/cotizaci/.test(c)) return 'COTIZACION';
        if (/termino|tdr|base/.test(c)) return 'TDR';
        if (/guia/.test(c)) return 'GUIA';
        if (/factura/.test(c)) return 'FACTURA';
        if (/orden/.test(c)) return 'OC';
        const n = norm(nombre || '');
        if (/cotizaci|\bcot[\s_-]?\d|presupuesto|oferta/.test(n)) return 'COTIZACION';
        if (/termino|\btdr\b|referencia|bases/.test(n)) return 'TDR';
        if (/guia|\bgde\b/.test(n)) return 'GUIA';
        if (/factura|^fact?[\s_-]?\d/.test(n)) return 'FACTURA';
        if (/\d{7}\s?-\s?\d{1,5}\s?-\s?[a-z]{2}\d{2}|orden.{0,4}compra|^oc[\s_-]?\d/.test(n)) return 'OC';
        return 'OTRO';
    }

    /** Distingue unos Términos de Referencia completados por el proveedor de la versión en blanco de las bases. */
    function esTDRCompletado(texto, ex, nombre) {
        const t = String(texto || ''), n = norm(nombre || '');
        const tieneBlanco = /(?:raz[oó]n\s+social|rut|nombre|plazo\s+de\s+entrega)\s*[:\-]?\s*(?:_{3,}|\.{4,}|\[\s*completar)/i.test(t);
        const tieneOferenteLleno = /identificaci[oó]n\s+del\s+oferente[\s\S]{0,600}(?:raz[oó]n\s+social\s*[:\-]\s*[a-záéíóúñ0-9]{3,}|[\w.+-]+@[\w-]+\.[a-z]{2,}|\d{1,2}\.?\d{3}\.?\d{3}-[\dkK])/i.test(t);
        const tienePlazoOfr = (ex && (ex.plazoOfrecido != null || ex.entregaInmediata)) ? true : false;
        const tieneContacto = !!(ex && (ex.proveedorContacto || ex.proveedorCorreo));
        const nombreDiceLleno = /firmad|completad|llenad|oferente|proveedor|aceptad/.test(n);
        const nombreDiceBlanco = /en[\s_-]?blanco|plantilla|formato|modelo|vacio/.test(n);
        if (nombreDiceBlanco && !tienePlazoOfr && !tieneOferenteLleno) return false;
        if (tienePlazoOfr || tieneOferenteLleno || tieneContacto) return true;
        if (nombreDiceLleno && !tieneBlanco) return true;
        return false;
    }

    function calcularLocal({ entregas, regla, base, netoTotal, parcial }) {
        const pct = num(regla && regla.pct) / 100;
        const dd = (d) => num(regla && regla.topeDias) ? Math.min(d, num(regla.topeDias)) : d;
        const filas = (entregas || []).map(e => ({ ...e, multa: base === 'orden' ? null : (e.neto == null && e.dias > 0 ? null : Math.round(num(e.neto) * pct * dd(e.dias))) }));
        const falta = base !== 'orden' && filas.some(x => x.dias > 0 && x.multa == null);
        const atraso = base === 'orden' ? Math.round(num(netoTotal) * pct * dd(Math.max(0, ...filas.map(x => x.dias)))) : filas.reduce((t, x) => t + num(x.multa), 0);
        const porParcial = parcial && num(regla && regla.parcialPct) && filas.length > 1 ? Math.round(num(netoTotal) * num(regla.parcialPct) / 100) : 0;
        const conIva = /i\.?\s?v\.?\s?a/i.test((regla && regla.texto) || '');
        const tope = num(regla && regla.topePct) && num(netoTotal) ? Math.round(num(netoTotal) * (conIva ? 1.19 : 1) * num(regla.topePct) / 100) : null;
        const bruta = atraso + porParcial;
        const total = tope != null ? Math.min(bruta, tope) : bruta;
        return { filas, atraso, porParcial, tope, total, topada: tope != null && bruta > tope, falta };
    }

    function hayPendiente(oc) {
        const cols = oc.columnas || [];
        return (oc.lineas || []).some(l => {
            if (!l) return false;
            const keys = cols.length ? cols.map(c => c.key) : Object.keys(l.dist || {});
            return keys.some(k => num(l.dist && l.dist[k]) > num(l.recibido && l.recibido[k]));
        });
    }

    function calcularConPlazo(oc, aceptada, plazoDias, regla, deps, prorrogaFecha) {
        const limBase = aceptada && num(plazoDias) > 0 ? deps.sumarHabiles(aceptada, num(plazoDias)) : (oc.fechaLimite || '');
        const lim = prorrogaFecha && (!limBase || prorrogaFecha > limBase) ? prorrogaFecha : limBase;
        const ocSim = {
            ...oc,
            aceptada: aceptada || oc.aceptada || '',
            plazoDiasHabiles: num(plazoDias) || num(oc.plazoDiasHabiles),
            fechaLimite: lim,
            multaCalculo: { ...(oc.multaCalculo || {}), regla: regla || (oc.multaCalculo && oc.multaCalculo.regla) || null }
        };
        const mc = ocSim.multaCalculo || {};
        const netos = mc.netos || {};
        const corr = !!(regla && regla.habiles === false);
        const rs = (oc.recepciones || []).filter(r => r && !r.anulada && r.fecha);
        const netoTot = deps.netoOrden ? deps.netoOrden(ocSim) : num(oc.datos && oc.datos.totalNeto);
        const corridos = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
        const entregas = rs.map(r => {
            const dias = lim && r.fecha > lim ? (corr ? corridos(lim, r.fecha) : deps.habilesEntre(lim, r.fecha)) : 0;
            let neto = null;
            if (netos[r.recId] != null) neto = num(netos[r.recId]);
            else if (r.montoNeto != null && num(r.montoNeto) > 0) neto = num(r.montoNeto);
            else if (rs.length === 1 && netoTot > 0 && !hayPendiente(oc)) neto = netoTot;
            return { id: r.recId, guia: r.guia || '', fecha: r.fecha, dias, neto };
        });
        const base = mc.base || 'entrega';
        const calcFn = deps.calcular || calcularLocal;
        const c = regla && num(regla.pct) > 0
            ? calcFn({ entregas, regla, base, netoTotal: netoTot, parcial: !!mc.parcial })
            : { filas: entregas.map(e => ({ ...e, multa: null })), atraso: 0, porParcial: 0, tope: null, total: 0, topada: false, falta: true };
        return { limite: lim, limiteBase: limBase, entregas, base, netoTotal: netoTot, calculo: c };
    }

    /** Resumen en palabras de cada recepción no anulada (para el paso 1 «¿Llegó así?»).
        En entregas parciales (múltiples recepciones) usa «llegaron X de Y, quedaban Z por llegar». */
    function resumenLlegada(oc) {
        const rs = (oc && oc.recepciones ? oc.recepciones : []).filter(r => r && !r.anulada);
        let totalPedido = 0;
        (oc && oc.lineas ? oc.lineas : []).forEach(l => {
            const dist = l && l.dist ? Object.values(l.dist) : [];
            totalPedido += dist.length ? dist.reduce((a, x) => a + num(x), 0) : num(l && l.cantidad);
        });
        let acum = 0;
        return rs.map((r, idx) => {
            const rec = num(r.unidades);
            acum += rec;
            const falta = Math.max(0, totalPedido - acum);
            let texto = '';
            if (totalPedido > 0) {
                if (rs.length === 1) {
                    texto = falta > 0 ? `${rec.toLocaleString('es-CL')} de ${totalPedido.toLocaleString('es-CL')}, faltaron ${falta.toLocaleString('es-CL')}`
                        : rec > totalPedido ? `${rec.toLocaleString('es-CL')} de ${totalPedido.toLocaleString('es-CL')}, llegaron ${(rec - totalPedido).toLocaleString('es-CL')} de más`
                            : `${rec.toLocaleString('es-CL')} de ${totalPedido.toLocaleString('es-CL')}, completo`;
                } else {
                    if (falta > 0) {
                        texto = idx === 0
                            ? `llegaron ${rec.toLocaleString('es-CL')} de ${totalPedido.toLocaleString('es-CL')}, quedaban ${falta.toLocaleString('es-CL')} por llegar`
                            : `llegaron ${rec.toLocaleString('es-CL')} (${acum.toLocaleString('es-CL')} de ${totalPedido.toLocaleString('es-CL')}), quedaban ${falta.toLocaleString('es-CL')} por llegar`;
                    } else if (acum > totalPedido) {
                        texto = `llegaron ${rec.toLocaleString('es-CL')} (${acum.toLocaleString('es-CL')} de ${totalPedido.toLocaleString('es-CL')}, ${(acum - totalPedido).toLocaleString('es-CL')} de más)`;
                    } else {
                        texto = `llegaron ${rec.toLocaleString('es-CL')} (${acum.toLocaleString('es-CL')} de ${totalPedido.toLocaleString('es-CL')}, completo)`;
                    }
                }
            } else {
                texto = `llegaron ${rec.toLocaleString('es-CL')} unidades`;
            }
            return { recId: r.recId, guia: r.guia || '', fecha: r.fecha || '', unidades: rec, pedido: totalPedido, falta, texto, archivoId: r.archivoId || r.guiaArchivoId || '' };
        });
    }

    function textoConsultaJuridica(oc, conf, destOverride) {
        const d = combinarDestinatarios(destOverride);
        const para = (d.juridica && d.juridica.correo) || '[completar: correo de Dirección Jurídica]';
        const cc = (d.direccion && d.direccion.correo) || '[completar: correo de Dirección de Salud]';
        const asunto = `Consulta sobre plazo de entrega — OC N° ${oc.numeroOC || '[completar]'} — ${oc.proveedor || '[completar]'}`;
        const m1 = conf.montoElegido != null ? peso(conf.montoElegido) : 'por calcular (falta neto de entrega)';
        const m2 = conf.montoOtro != null ? peso(conf.montoOtro) : 'por calcular (falta neto de entrega)';
        const cuerpo = [
            'Estimado equipo de Dirección Jurídica:',
            '',
            `Antes de avisar una multa por la Orden de Compra N° ${oc.numeroOC || '[completar]'} (${oc.proveedor || '[completar]'}), necesitamos confirmar qué plazo de entrega corresponde aplicar porque los documentos de la compra se contradicen:`,
            '',
            `1. ${conf.elegidoFuente}: indica ${conf.elegido}. Con este plazo, la multa estimada sería de ${m1}.`,
            `2. ${conf.otroFuente}: indica ${conf.otro}. Con este plazo, la multa estimada sería de ${m2}.`,
            '',
            `Criterio preliminar: ${conf.razon}`,
            '',
            'Adjuntamos ambos documentos y el respaldo de las entregas para su revisión e indicación antes de continuar.',
            '',
            'Saludos cordiales.'
        ].join('\n');
        return { para, cc, asunto, cuerpo, adjuntos: [conf.elegidoFuente, conf.otroFuente], rolesRequeridos: ['juridica', 'direccion'] };
    }

    /** Verdadero solo si el correo listo para copiar NO contiene marcadores «[completar». */
    function puedeCopiarCorreo(pl) {
        if (!pl) return false;
        const todo = [pl.para, pl.cc, pl.asunto, pl.cuerpo].join('\n');
        return !/\[completar/i.test(todo);
    }

    /** Comprueba si el plazo de 5 días hábiles de descargos sigue abierto en la fecha indicada. */
    function estadoPlazoDescargos(oc, fechaEval, depsOverride) {
        const deps = depsDe(depsOverride);
        const p = (oc && oc.multaProceso) || {};
        if (!p.notificada) return { plazoAbierto: false, venceDescargos: '', aviso: '' };
        const dias = (oc && oc.multaCalculo && oc.multaCalculo.regla && num(oc.multaCalculo.regla.descargosDias)) || PLAZOS_PROTOCOLO.descargos;
        const vence = deps.sumarHabiles(p.notificada, dias);
        const evalF = fechaEval || hoyISO();
        const abierto = !!(vence && evalF <= vence && p.descargos !== 'con');
        return {
            plazoAbierto: abierto,
            venceDescargos: vence,
            aviso: abierto ? `El plazo de ${dias} días hábiles para descargos sigue abierto hasta el ${fmtFecha(vence)}: no se anotará «sin descargos».` : ''
        };
    }

    /**
     * FUNCIÓN PURA PRINCIPAL:
     * Reúne hallazgos, detecta conflictos, faltantes obligatorios para Acta, fuerza mayor invocada y noCorresponde.
     */
    function investigar(entrada) {
        const inp = entrada || {};
        const oc = inp.oc || {};
        const mp = inp.mercadoPublico || null;
        const correos = Array.isArray(inp.correos) ? inp.correos : [];
        const docsRaw = Array.isArray(inp.documentos) ? inp.documentos : [];
        const hoy = inp.hoy || hoyISO();
        const deps = depsDe(inp.dependencias);

        const hallazgos = [];
        const conflictos = [];
        const faltan = [];
        let noCorresponde = null;
        let fuerzaMayorInvocada = null;

        /* 1) Analizar cada documento recibido (TDR, cotización, etc.) sin inventar nada si es ilegible. */
        const tdrCompletados = [];
        const tdrBlancos = [];
        const cotizaciones = [];
        let reglaDoc = null, reglaDocFuente = '', reglaDocEnlace = '', reglaDocArchivo = null;
        let primerTdrLegible = null;

        docsRaw.forEach(doc => {
            if (!doc) return;
            const tipo = doc.tipo || clasificarDocumento(doc.nombre, doc.categoria);
            const fuenteDoc = `${doc.nombre || tipo}${doc.origen === 'correo' ? ' (adjunto de correo)' : doc.origen === 'orden' ? ' (archivo de la orden)' : ''}`;
            const txt = String(doc.texto || '').trim();
            if (doc.ilegible || doc.error || txt.length < 15) {
                faltan.push({
                    campo: tipo === 'TDR' ? 'tdr' : tipo === 'COTIZACION' ? 'cotizacion' : 'documento',
                    etiqueta: doc.nombre || 'Archivo adjunto',
                    motivo: 'No lo pude leer',
                    detalle: doc.error || 'El archivo no tiene texto legible.',
                    archivo: doc,
                    ilegible: true
                });
                return;
            }
            const ex = deps.extraerCorreo(txt) || {};
            const item = { doc, tipo, fuente: fuenteDoc, ex, texto: txt };
            if (tipo === 'TDR') {
                if (!primerTdrLegible) primerTdrLegible = doc;
                if (esTDRCompletado(txt, ex, doc.nombre)) tdrCompletados.push(item);
                else tdrBlancos.push(item);
            } else if (tipo === 'COTIZACION') {
                cotizaciones.push(item);
            }
            if (!reglaDoc && ex.multaRegla && num(ex.multaRegla.pct) > 0) {
                reglaDoc = ex.multaRegla;
                reglaDocFuente = fuenteDoc;
                reglaDocEnlace = doc.gmailUrl || '';
                reglaDocArchivo = doc;
            }
        });

        /* 2) Cuándo aceptó el proveedor (lo registrado por una persona siempre manda; luego Mercado Público; luego correos). */
        let aceptacion = { fecha: '', fuente: '', frase: '', enlace: '', registradaPorPersona: false };
        const mpOk = !!(mp && mp.ok && mp.datos);
        const mpAcept = mpOk && mp.datos.fechas ? diaChile(mp.datos.fechas.aceptacion) : '';
        const propsCorreo = deps.extraerPropuestasDeCorreos(correos, deps.extraerCorreo) || [];
        const propAcep = propsCorreo.filter(x => x.campo === 'aceptada').sort((a, b) => String(a.valor).localeCompare(String(b.valor)))[0] || null;

        if (oc.aceptada && !oc.aceptadaCorreo) {
            aceptacion = { fecha: oc.aceptada, fuente: 'Registrada en la orden', frase: `Aceptada el ${fmtFecha(oc.aceptada)} (confirmada en la ficha).`, enlace: '', registradaPorPersona: true };
        } else if (mpAcept) {
            aceptacion = { fecha: mpAcept, fuente: 'Mercado Público', frase: `Estado ${mp.datos.estado || 'Aceptada'} · fecha de aceptación ${fmtFecha(mpAcept)}.`, enlace: '', registradaPorPersona: false };
        } else if (propAcep) {
            aceptacion = { fecha: propAcep.valor, fuente: `Correo del ${fmtFecha(diaChile(propAcep.fecha)) || 'historial'}`, frase: propAcep.origen || propAcep.asunto || '', enlace: propAcep.gmailUrl || '', registradaPorPersona: false };
        } else if (oc.aceptada) {
            aceptacion = { fecha: oc.aceptada, fuente: 'Propuesta desde correo en la orden', frase: (oc.aceptadaCorreo && oc.aceptadaCorreo.frase) || `Aceptada el ${fmtFecha(oc.aceptada)}.`, enlace: '', registradaPorPersona: false };
        }

        if (aceptacion.fecha) {
            let notaMP = '';
            if (mp && !mp.ok) notaMP = ' (Mercado Público no respondió; se usó el respaldo disponible)';
            else if (mpAcept && aceptacion.registradaPorPersona && mpAcept !== aceptacion.fecha) notaMP = ` (Mercado Público indica ${fmtFecha(mpAcept)}; manda lo registrado en la orden)`;
            hallazgos.push({ campo: 'aceptacion', etiqueta: 'Cuándo aceptó', valor: aceptacion.fecha, valorTexto: fmtFecha(aceptacion.fecha), fuente: aceptacion.fuente + notaMP, frase: aceptacion.frase, enlace: aceptacion.enlace, estado: 'ok' });
        } else {
            const mot = mp && !mp.ok ? 'Mercado Público no respondió y no aparece fecha de aceptación en la orden ni en los correos.' : 'No se encontró la fecha de aceptación en la orden, Mercado Público ni correos.';
            faltan.push({ campo: 'aceptacion', etiqueta: 'Fecha de aceptación', motivo: mot, ilegible: false });
            hallazgos.push({ campo: 'aceptacion', etiqueta: 'Cuándo aceptó', valor: null, valorTexto: 'No lo pude leer', fuente: mp && !mp.ok ? 'Mercado Público sin respuesta' : 'Sin respaldo', frase: mot, enlace: '', estado: 'falta' });
        }

        /* 3) Plazo de entrega: orden estricto -> Términos completados > Cotización > Máximo de las bases. */
        const candidatosPlazo = [];
        const addCand = (prioridad, origenTipo, fuente, dias, frase, extra) => {
            candidatosPlazo.push({ prioridad, origenTipo, fuente, dias, frase: frase || '', ...(extra || {}) });
        };

        tdrCompletados.forEach(item => {
            const ex = item.ex, orig = ex.origenes || {};
            if (ex.entregaInmediata && ex.plazoOfrecido == null) addCand(1, 'tdr_completado', item.fuente, null, orig.entregaInmediata || 'Entrega inmediata', { inmediata: true, doc: item.doc });
            else if (ex.plazoOfrecido != null) addCand(1, 'tdr_completado', item.fuente, ex.plazoOfrecido, orig.plazoOfrecido || orig.entregaDias || '', { horas: ex.plazoOfrecidoHoras || 0, doc: item.doc });
            else if (ex.entregaDias != null) addCand(1, 'tdr_completado', item.fuente, ex.entregaDias, orig.entregaDias || '', { doc: item.doc });
            if (ex.plazoMaximo != null) addCand(3, 'bases_maximo', item.fuente + ' (máximo de bases)', ex.plazoMaximo, orig.plazoMaximo || '', { esMaximo: true, doc: item.doc });
        });

        cotizaciones.forEach(item => {
            const ex = item.ex, orig = ex.origenes || {};
            if (ex.entregaInmediata && ex.plazoOfrecido == null) addCand(2, 'cotizacion', item.fuente, null, orig.entregaInmediata || 'Entrega inmediata', { inmediata: true, doc: item.doc });
            else if (ex.plazoOfrecido != null) addCand(2, 'cotizacion', item.fuente, ex.plazoOfrecido, orig.plazoOfrecido || orig.entregaDias || '', { horas: ex.plazoOfrecidoHoras || 0, doc: item.doc });
            else if (ex.entregaDias != null) addCand(2, 'cotizacion', item.fuente, ex.entregaDias, orig.entregaDias || '', { doc: item.doc });
        });

        tdrBlancos.forEach(item => {
            const ex = item.ex, orig = ex.origenes || {};
            const dMax = ex.plazoMaximo != null ? ex.plazoMaximo : ex.entregaDias;
            if (dMax != null) addCand(3, 'bases_maximo', item.fuente + ' (bases en blanco)', dMax, orig.plazoMaximo || orig.entregaDias || '', { esMaximo: true, doc: item.doc });
        });

        const plazoPersona = oc.multaCalculo && num(oc.multaCalculo.plazoConfirmado) > 0 ? num(oc.multaCalculo.plazoConfirmado) : 0;
        const plazoOrden = num(oc.plazoDiasHabiles) > 0 ? num(oc.plazoDiasHabiles) : 0;
        if (plazoOrden > 0) addCand(3.5, 'orden_bases', 'Orden de compra (ficha)', plazoOrden, `Plazo anotado en la orden: ${pl(plazoOrden, 'día hábil', 'días hábiles')}.`, { esOrden: true });

        const fechaEntregaOC = diaChile((oc.datos && oc.datos.fechaEntrega) || oc.fechaEntrega || '');
        candidatosPlazo.sort((a, b) => a.prioridad - b.prioridad);
        const ganador = plazoPersona
            ? { prioridad: 0, origenTipo: 'persona', fuente: 'Confirmado por el administrador', dias: plazoPersona, frase: `Plazo confirmado manualmente: ${pl(plazoPersona, 'día hábil', 'días hábiles')}.`, inmediata: false, horas: 0 }
            : (candidatosPlazo[0] || null);

        /* 4) Cláusula de multa y tope (% y días). */
        const reglaOC = deps.reglaDe ? deps.reglaDe(oc) : ((oc.multaCalculo && oc.multaCalculo.regla) || (oc.datos && oc.datos.multaRegla) || null);
        let reglaCorreo = null, reglaCorreoFuente = '', reglaCorreoEnlace = '';
        for (const ev of correos) {
            const r = deps.extraerCorreo(textoNuevoDeCorreo(ev.resumen || '')).multaRegla;
            if (r && num(r.pct) > 0) {
                reglaCorreo = r;
                reglaCorreoFuente = `Correo del ${fmtFecha(diaChile(ev.fecha))}`;
                reglaCorreoEnlace = ev.gmailUrl || '';
                break;
            }
        }
        const reglaElegida = (reglaOC && num(reglaOC.pct) > 0) ? reglaOC : (reglaDoc || reglaCorreo || null);
        const reglaFuente = (reglaOC && num(reglaOC.pct) > 0) ? 'Registrada en la orden' : (reglaDoc ? reglaDocFuente : reglaCorreoFuente);
        const reglaEnlace = (reglaOC && num(reglaOC.pct) > 0) ? '' : (reglaDoc ? reglaDocEnlace : reglaCorreoEnlace);

        /* 5) Nuevo plazo (prórroga). */
        const prCorreos = deps.prorrogaDe(correos, deps.sumarHabiles) || { aceptada: null, pendiente: null };
        const prAceptada = (oc.prorroga && oc.prorroga.fecha && !oc.prorroga.porConfirmar)
            ? { fecha: oc.prorroga.fecha, fuente: 'Nuevo plazo registrado en la orden', frase: (oc.prorroga.respuesta && oc.prorroga.respuesta.frase) || oc.prorroga.motivo || `Nuevo plazo aceptado hasta el ${fmtFecha(oc.prorroga.fecha)}.`, enlace: '', confirmada: true }
            : (prCorreos.aceptada
                ? { fecha: prCorreos.aceptada.fecha, fuente: `Correo del ${fmtFecha(prCorreos.aceptada.respuesta && prCorreos.aceptada.respuesta.fecha)}`, frase: (prCorreos.aceptada.respuesta && prCorreos.aceptada.respuesta.frase) || '', enlace: '', hilo: (prCorreos.aceptada.respuesta && prCorreos.aceptada.respuesta.hilo) || '', confirmada: false, pedido: prCorreos.aceptada.pedido, respuesta: prCorreos.aceptada.respuesta }
                : null);

        /* 6) Detección de contradicciones en plazo de entrega. */
        const ofrecidos = candidatosPlazo.filter(c => c.origenTipo === 'tdr_completado' || c.origenTipo === 'cotizacion');
        const maxBases = candidatosPlazo.find(c => c.origenTipo === 'bases_maximo') || null;
        const conflictosRaw = [];
        if (ganador && !plazoPersona) {
            for (const otro of ofrecidos) {
                if (otro === ganador) continue;
                const distinto = (ganador.inmediata !== otro.inmediata) || (ganador.dias !== otro.dias);
                if (distinto) {
                    const razon = ganador.origenTipo === 'tdr_completado'
                        ? 'Se elige el plazo de los términos completados por el proveedor antes que la cotización.'
                        : 'Hay dos documentos con plazos ofrecidos distintos; se toma el primero según el orden de prioridad.';
                    conflictosRaw.push({ ganador, otro, razon });
                    break;
                }
            }
            if (!conflictosRaw.length && !ganador.inmediata && ganador.dias != null && maxBases && maxBases.dias != null && ganador.dias > maxBases.dias) {
                conflictosRaw.push({
                    ganador,
                    otro: maxBases,
                    razon: `El plazo ofrecido (${pl(ganador.dias, 'día', 'días')}) supera el máximo de las bases (${pl(maxBases.dias, 'día', 'días')}).`
                });
            }
        }

        const prFecha = prAceptada ? prAceptada.fecha : '';
        const calcElegido = calcularConPlazo(oc, aceptacion.fecha, ganador && !ganador.inmediata ? ganador.dias : 0, reglaElegida, deps, prFecha);

        if (ganador) {
            const valTxt = ganador.inmediata
                ? 'Entrega inmediata (no se convierte en número; confirmar con Jurídica)'
                : ganador.horas
                    ? `${ganador.horas} horas (${pl(ganador.dias, 'día hábil', 'días hábiles')})`
                    : pl(ganador.dias, 'día hábil', 'días hábiles');
            const corrob = fechaEntregaOC ? ` · La orden indica entrega el ${fmtFecha(fechaEntregaOC)} (corroboración).` : '';
            const notaBlanco = tdrCompletados.length && tdrBlancos.length ? ' · Se usó la versión completada y se descartó la versión en blanco.' : '';
            hallazgos.push({
                campo: 'plazo', etiqueta: 'Cuánto tenía para entregar', valor: ganador.inmediata ? 'inmediata' : ganador.dias,
                valorTexto: valTxt + (calcElegido.limite ? ` (vencía el ${fmtFecha(calcElegido.limite)})` : ''),
                fuente: ganador.fuente + notaBlanco, frase: (ganador.frase || '') + corrob,
                enlace: ganador.doc && ganador.doc.gmailUrl ? ganador.doc.gmailUrl : '', archivo: ganador.doc || null, estado: ganador.inmediata ? 'alerta' : 'ok'
            });
            if (ganador.inmediata) {
                faltan.push({ campo: 'plazo_inmediata', etiqueta: 'Entrega inmediata', motivo: 'El documento dice «inmediata» y no se convierte en número: revisa con Jurídica antes de cobrar.', ilegible: false });
            }
        } else {
            faltan.push({ campo: 'plazo', etiqueta: 'Plazo de entrega', motivo: 'No lo pude leer en los documentos ni en la orden.', ilegible: false });
            hallazgos.push({ campo: 'plazo', etiqueta: 'Cuánto tenía para entregar', valor: null, valorTexto: 'No lo pude leer', fuente: 'Sin respaldo', frase: 'Falta el plazo comprometido en los términos o cotización.', enlace: '', estado: 'falta' });
        }

        const resueltoPorPersona = !!(oc.multaProceso && oc.multaProceso.conflictoResuelto);
        conflictosRaw.forEach(c => {
            const calcOtro = calcularConPlazo(oc, aceptacion.fecha, c.otro && !c.otro.inmediata ? c.otro.dias : 0, reglaElegida, deps, prFecha);
            const m1 = reglaElegida && !calcElegido.calculo.falta && !c.ganador.inmediata ? calcElegido.calculo.total : null;
            const m2 = reglaElegida && !calcOtro.calculo.falta && !c.otro.inmediata ? calcOtro.calculo.total : null;
            const confObj = {
                campo: 'plazo', titulo: 'Los documentos dan plazos de entrega distintos',
                elegido: c.ganador.inmediata ? 'inmediata' : pl(c.ganador.dias, 'día hábil', 'días hábiles'),
                elegidoDias: c.ganador.dias, elegidoFuente: c.ganador.fuente, elegidoFrase: c.ganador.frase,
                otro: c.otro.inmediata ? 'inmediata' : pl(c.otro.dias, 'día hábil', 'días hábiles'),
                otroDias: c.otro.dias, otroFuente: c.otro.fuente, otroFrase: c.otro.frase,
                razon: c.razon, montoElegido: m1, montoOtro: m2, diferenciaMonto: (m1 != null && m2 != null) ? (m1 - m2) : null,
                resuelto: resueltoPorPersona
            };
            confObj.consultaJuridica = textoConsultaJuridica(oc, confObj, inp.destinatarios);
            conflictos.push(confObj);
        });

        /* Cláusula y topes (muestra TANTO tope en % COMO tope en días si ambos existen; punto 10 y punto 5). */
        let clausulaNoReconocida = false;
        if (reglaElegida) {
            const topes = [];
            if (num(reglaElegida.topeDias)) topes.push(`tope ${num(reglaElegida.topeDias)} días`);
            if (num(reglaElegida.topePct)) topes.push(`tope ${num(reglaElegida.topePct).toLocaleString('es-CL')}%`);
            const topeTxt = topes.length ? `, ${topes.join(' y ')}` : '';
            hallazgos.push({
                campo: 'clausula', etiqueta: 'Cláusula y tope', valor: reglaElegida,
                valorTexto: `${num(reglaElegida.pct).toLocaleString('es-CL')}% por día ${reglaElegida.habiles === false ? 'corrido' : 'hábil'}${topeTxt}`,
                fuente: reglaFuente || 'Términos de referencia', frase: reglaElegida.texto || '',
                enlace: reglaEnlace, archivo: reglaDocArchivo, estado: 'ok'
            });
        } else if (primerTdrLegible) {
            /* Punto 5: NO proponer «no corresponde»; informar que se leyó el TDR pero no se reconoció la cláusula. */
            clausulaNoReconocida = true;
            hallazgos.push({
                campo: 'clausula', etiqueta: 'Cláusula y tope', valor: null,
                valorTexto: 'Leí los términos y no reconocí la cláusula: revísala',
                fuente: primerTdrLegible.nombre || 'Términos de referencia',
                frase: 'Abre los términos para revisar si tienen cláusula de multa y escríbela si corresponde.',
                enlace: primerTdrLegible.gmailUrl || '',
                archivo: primerTdrLegible,
                clausulaNoReconocida: true,
                estado: 'alerta'
            });
            faltan.push({
                campo: 'clausula', etiqueta: 'Cláusula de multa',
                motivo: 'Leí los términos y no reconocí la cláusula: revísala',
                archivo: primerTdrLegible, ilegible: false, clausulaNoReconocida: true
            });
        } else {
            hallazgos.push({
                campo: 'clausula', etiqueta: 'Cláusula y tope', valor: null, valorTexto: 'No lo pude leer',
                fuente: 'Sin términos legibles', frase: 'No se encontró un TDR legible con la cláusula de multa.',
                enlace: '', estado: 'falta'
            });
            faltan.push({ campo: 'clausula', etiqueta: 'Cláusula de multa', motivo: 'No se encontró un TDR legible con la cláusula de multa.', ilegible: false });
        }

        /* Si pidió más plazo */
        if (prAceptada) {
            hallazgos.push({ campo: 'prorroga', etiqueta: 'Si pidió más plazo', valor: prAceptada.fecha, valorTexto: `Sí, nuevo plazo aceptado hasta el ${fmtFecha(prAceptada.fecha)}`, fuente: prAceptada.fuente, frase: prAceptada.frase, enlace: prAceptada.enlace || '', estado: 'ok' });
        } else if (prCorreos.pendiente) {
            const pd = prCorreos.pendiente;
            hallazgos.push({ campo: 'prorroga', etiqueta: 'Si pidió más plazo', valor: pd.fecha, valorTexto: pd.rechazada ? `Pidió hasta el ${fmtFecha(pd.fecha)} y se respondió que no` : `Pidió hasta el ${fmtFecha(pd.fecha)} (sin respuesta aceptada)`, fuente: `Correo del ${fmtFecha(pd.pedido && pd.pedido.fecha)}`, frase: (pd.pedido && pd.pedido.frase) || '', enlace: '', estado: 'alerta' });
        } else {
            hallazgos.push({ campo: 'prorroga', etiqueta: 'Si pidió más plazo', valor: null, valorTexto: 'No hay pedido de nuevo plazo registrado', fuente: correos.length ? 'Correos de la orden' : 'Sin correos revisados', frase: '', enlace: '', estado: 'ok' });
        }

        /* Base de cálculo */
        const baseTexto = calcElegido.base === 'orden' ? 'Sobre el neto total de la orden' : 'Sobre el neto de cada entrega atrasada (por defecto)';
        hallazgos.push({
            campo: 'base', etiqueta: 'Sobre qué se cobra', valor: calcElegido.base,
            valorTexto: baseTexto + (!calcElegido.calculo.falta && reglaElegida ? ` · estimado ${peso(calcElegido.calculo.total)}` : ''),
            fuente: (oc.multaCalculo && oc.multaCalculo.base) ? 'Configurado en la orden' : 'Regla por defecto del protocolo',
            frase: calcElegido.calculo.falta ? 'Falta el monto neto de una entrega atrasada (está en la guía).' : '',
            enlace: '', estado: calcElegido.calculo.falta ? 'alerta' : 'ok'
        });

        /* Punto 6: Fuerza mayor mencionada por el proveedor -> invocada, la evalúa Jurídica (NUNCA acreditada ni cierre propuesto). */
        const evFuerzaMayor = correos.find(e => e && e.dir !== 'ENVIADO' && /\b(?:fuerza\s+mayor|caso\s+fortuito)\b/i.test(textoNuevoDeCorreo(e.resumen || '') + ' ' + String(e.asunto || '')));
        if (evFuerzaMayor) {
            fuerzaMayorInvocada = {
                invocada: true,
                etiqueta: 'Fuerza mayor invocada por el proveedor',
                texto: 'Invocada por el proveedor, la evalúa Jurídica (no cierra la multa automáticamente).',
                fuente: `Correo del ${fmtFecha(diaChile(evFuerzaMayor.fecha))}`,
                frase: textoNuevoDeCorreo(evFuerzaMayor.resumen || '').slice(0, 220),
                adjuntos: Array.isArray(evFuerzaMayor.adjuntos) ? evFuerzaMayor.adjuntos.slice() : [],
                enlace: evFuerzaMayor.gmailUrl || ''
            };
            hallazgos.push({
                campo: 'fuerza_mayor', etiqueta: 'Fuerza mayor', valor: 'invocada',
                valorTexto: 'Invocada por el proveedor, la evalúa Jurídica',
                fuente: fuerzaMayorInvocada.fuente, frase: fuerzaMayorInvocada.frase,
                enlace: fuerzaMayorInvocada.enlace, estado: 'alerta'
            });
        }

        /* Punto 7: Orden modificada SOLO si figura en la ficha de la orden o en el estado oficial de Mercado Público (nunca por un correo). */
        const novs = deps.novedades(correos) || [];
        const fallida = novs.find(x => x.tipo === 'ENTREGA_FALLIDA');
        const fechaFallida = oc.entregaFallida || (fallida ? diaChile(fallida.fecha) : '');
        const entAtrasadas = calcElegido.entregas.filter(e => e.dias > 0);
        const hayOrdenMod = !!(oc.modificada || oc.anulada || (mpOk && Number(mp.datos.codigoEstado) === 9));

        if (prAceptada && calcElegido.entregas.length > 0 && entAtrasadas.length === 0) {
            noCorresponde = {
                codigo: 'nuevo_plazo_cumplido',
                motivo: `Hay un nuevo plazo aceptado hasta el ${fmtFecha(prAceptada.fecha)} y las entregas llegaron a tiempo.`,
                respaldo: prAceptada.frase, fuente: prAceptada.fuente, enlace: prAceptada.enlace || ''
            };
        } else if (hayOrdenMod) {
            noCorresponde = {
                codigo: 'orden_modificada',
                motivo: 'La orden figura modificada o cancelada: no corresponde aplicar multa sobre el plazo original.',
                respaldo: (mpOk && Number(mp.datos.codigoEstado) === 9) ? `Mercado Público informa estado: ${mp.datos.estado || 'Cancelada'}.` : 'Registrada como modificada o anulada en la ficha de la orden.',
                fuente: (mpOk && Number(mp.datos.codigoEstado) === 9) ? 'Mercado Público' : 'Ficha de la orden',
                enlace: ''
            };
        } else if (fechaFallida && calcElegido.limite && fechaFallida <= calcElegido.limite) {
            noCorresponde = {
                codigo: 'causa_nuestra',
                motivo: `El proveedor intentó entregar el ${fmtFecha(fechaFallida)} (dentro de plazo) y no pudimos recibir.`,
                respaldo: (fallida && fallida.texto) || `Entrega fallida registrada el ${fmtFecha(fechaFallida)}.`,
                fuente: fallida ? `Correo del ${fmtFecha(diaChile(fallida.fecha))}` : 'Registro de la orden',
                enlace: ''
            };
        }

        /* Punto 10: Lista explícita de datos obligatorios que faltan antes de pasar a Acta e informe. */
        const conflictosAbiertos = conflictos.filter(c => !c.resuelto);
        const faltanParaActa = [];
        if (!aceptacion.fecha) faltanParaActa.push('fecha de aceptación');
        if (!ganador || ganador.inmediata || !(ganador.dias > 0)) faltanParaActa.push('plazo de entrega en días');
        if (!reglaElegida || !(num(reglaElegida.pct) > 0)) faltanParaActa.push('cláusula de multa');
        if (calcElegido.calculo.falta) faltanParaActa.push('monto neto de cada entrega atrasada');
        if (conflictosAbiertos.length) faltanParaActa.push('resolver la contradicción de plazos');

        let resultado = 'corresponde';
        if (noCorresponde) resultado = 'no_corresponde';
        else if (conflictosAbiertos.length) resultado = 'conflicto';
        else if (faltanParaActa.length || faltan.some(f => f.ilegible)) resultado = 'faltan_datos';

        const puedePasarAActa = !noCorresponde && faltanParaActa.length === 0;
        const puedeAvisar = puedePasarAActa && !!(oc.multaProceso && oc.multaProceso.acta && oc.multaProceso.informeFirmado && oc.multaProceso.vistoBueno);

        return {
            hallazgos,
            conflictos,
            faltan,
            faltanParaActa,
            clausulaNoReconocida,
            fuerzaMayorInvocada,
            noCorresponde,
            aceptacionElegida: aceptacion,
            plazoElegido: ganador ? {
                dias: ganador.inmediata ? null : ganador.dias,
                inmediata: !!ganador.inmediata,
                horas: ganador.horas || 0,
                origen: ganador.origenTipo,
                fuente: ganador.fuente,
                frase: ganador.frase,
                fechaLimite: calcElegido.limite,
                fechaEntregaOC
            } : null,
            reglaElegida,
            prorroga: { aceptada: prAceptada, pendiente: prCorreos.pendiente || null },
            calculo: { ...calcElegido.calculo, base: calcElegido.base, netoTotal: calcElegido.netoTotal, limite: calcElegido.limite },
            mercadoPublicoOk: mpOk,
            mercadoPublicoError: mp && !mp.ok ? (mp.error || 'sin_respuesta') : '',
            puedePasarAActa,
            puedeAvisar,
            resultado,
            hoy
        };
    }

    /* ---------------- Reconocimiento conservador de correos (Puntos 1, 2, 3, 4) ---------------- */
    const RE_NEGACION = /\b(?:no|nunca|tampoco|jam[aá]s|sin|a[uú]n\s+sin|todav[ií]a\s+sin|falta|pendiente\s+de|no\s+se\s+puede|no\s+puedo|no\s+podemos|no\s+est[aá]|todav[ií]a\s+no|a[uú]n\s+no)\b[^.\n]{0,50}\b(?:aprueb\w*|aprobad\w*|autoriz\w*|visto\s+bueno|v\s*[°º]?\s*b\s*[°º]?|\bvb\b|firmad\w*|firma|proceder|cursar|notificar|avisar|conforme|pagad\w*|descontad\w*)\b|\b(?:rechaz[oa]\w*|rechazad[oa]|denieg\w*|denegad[oa]|desaprueb\w*|devuelvo|con\s+correcciones|con\s+observaciones|corregir\s+antes|modificar\s+antes|no\s+dar[eé]|no\s+doy|sin\s+firma|no\s+corresponde)\b/i;
    const RE_ACUSE = /\b(?:recibid[oa]|acus[eo]\s+de?\s+recibo|lo\s+reviso|lo\s+revisar[eé]|en\s+revisi[oó]n|estamos\s+revisando|lo\s+ver[eé]|lo\s+vemos|gracias\s+por\s+enviar|enterad[oa]|tomo\s+conocimiento|ok\s+recibido)\b/i;
    const RE_DUDOSO = /\b(?:siempre\s+que|siempre\s+y\s+cuando|sujeto\s+a|condicionad\w*|pendiente\s+de|falta\s+revisar|debo\s+consultar|lo\s+consultar[eé]|con\s+observaciones|antes\s+de\s+aprobar|revisar\s+el\s+monto|no\s+estoy\s+segur\w*|tengo\s+duda|hay\s+que\s+ver)\b|\?/i;
    const RE_VB_CLARO = /\b(?:(?:doy|otorg\w*|env[ií]o|confirmo|con)\s+(?:el\s+|mi\s+)?visto\s+bueno|visto\s+bueno\s+(?:otorgado|aprobado|para|ok)|v\s*[°º]?\s*b\s*[°º]?\s*(?:ok|aprobado|para|listo)|\bvb\b\s*(?:ok|aprobado|para)|apruebo\b|aprobad[oa]\b|autorizo\b|autorizad[oa]\b|proceder\s+con\s+(?:la\s+multa|el\s+aviso|la\s+notificaci[oó]n)|conforme\s+para\s+(?:notificar|avisar|cursar))\b/i;
    const RE_FIRMA_CLARO = /\b(?:adjunto\s+(?:el\s+)?informe\s+firmado|env[ií]o\s+(?:el\s+)?informe\s+firmado|informe\s+ya\s+(?:est[aá]\s+)?firmado|qued[oó]\s+firmad[oa]|ya\s+lo\s+firm[eé]|firmado\s+y\s+listo|te\s+env[ií]o\s+firmad[oa])\b/i;
    const RE_PAGO_CLARO = /\b(?:multa\s+(?:pagada|descontada|cobrada)|se\s+(?:descont[oó]|pag[oó]|cobr[oó])\s+(?:la\s+)?multa|descuento\s+(?:aplicado|efectuado|realizado)|comprobante\s+de\s+(?:pago|descuento)|ya\s+fue\s+(?:descontada|pagada)|confirmamos\s+(?:el\s+)?(?:pago|descuento)\s+de\s+la\s+multa)\b/i;

    function coincideOrdenEvento(ev, kOC) {
        if (!ev || !kOC) return false;
        const txt = [ev.asunto, ev.resumen, ev.motivo, ...(ev.adjuntos || [])].join(' ');
        const halladas = [];
        const re = /(\d{4,8})\s*-\s*(\d{1,5})\s*-\s*([A-Z]{2}\d{2})/gi;
        let m;
        while ((m = re.exec(txt)) !== null) halladas.push(claveOC(m[0]));
        if (halladas.length) return halladas.includes(kOC);
        return false;
    }

    /**
     * Busca en la bitácora si ya ocurrió un correo de un paso específico.
     * - Punto 1: evalúa SOLO texto nuevo (sin historial citado) y detecta negaciones («no apruebo», «sin visto bueno», etc.).
     * - Punto 2: exige correo exacto registrado en el directorio para el rol; si falta en directorio, no propone nada automático.
     * - Punto 3: un PDF adjunto por sí solo NO cuenta como firmado; negaciones/correcciones nunca avanzan.
     * - Punto 4: cobro_pedido (ENVIADO a Contabilidad) ≠ pago_confirmado (RECIBIDO de Contabilidad).
     */
    function reconocerCorreoPaso({ oc, eventos, paso, despuesDe, destinatarios, ignorados }) {
        const kOC = claveOC((oc && oc.numeroOC) || '');
        if (!kOC) return null;
        const ign = new Set(Array.isArray(ignorados) ? ignorados : []);
        const dest = combinarDestinatarios(destinatarios);
        const minFecha = despuesDe ? diaChile(despuesDe) : '';

        const specs = {
            acta: { dir: 'ENVIADO', rol: 'contabilidad', reTipo: /\b(?:acta|recepcion\s+conforme)\b[\s\S]{0,160}\b(?:atraso|multa|fuera\s+de\s+plazo|incumplimiento)|\b(?:atraso|multa)\b[\s\S]{0,160}\b(?:acta|recepcion\s+conforme)\b/i },
            informe_firmado: { dir: 'RECIBIDO', rol: 'mariel', reTipo: /\b(?:informe|multa|firma\w*|correccion\w*|devuelvo|archivo|adjunto)\b/i, exigeConfirmacion: 'firma' },
            visto_bueno: { dir: 'RECIBIDO', rol: 'direccion', reTipo: /\b(?:multa|atraso|informe|visto\s+bueno|\bvb\b|notific\w*|avisar|aprueb\w*|autoriz\w*|rechaz\w*|recibid\w*|reviso)\b/i, exigeConfirmacion: 'vb' },
            aviso_proveedor: { dir: 'ENVIADO', rol: 'proveedor', reTipo: /\b(?:notificacion\s+de\s+multa|aviso\s+de\s+multa|incumplimiento\s+de\s+plazo|descargos|multa\s+por\s+atraso)\b/i },
            descargos_proveedor: { dir: 'RECIBIDO', rol: 'proveedor', reTipo: /\b(?:descargos?|apelacion|reposicion|justificacion|fuerza\s+mayor|respuesta\s+a\s+(?:notificacion|multa)|en\s+respuesta\s+a\s+la\s+multa)\b/i, siempreLeer: true },
            informe_juridica: { dir: 'ENVIADO', rol: 'juridica', reTipo: /\b(?:informe\s+tecnico|antecedentes\s+de\s+multa|resolucion\s+de\s+multa|solicita\s+resolucion|informe\s+de\s+multa)\b/i },
            resolucion_juridica: { dir: 'RECIBIDO', rol: 'juridica', reTipo: /\b(?:resolucion|decreto|aplica\s+multa|desestima|acoge\s+descargos|rechaza\s+descargos|se\s+cursa)\b/i, siempreLeer: true },
            cobro_pedido: { dir: 'ENVIADO', rol: 'contabilidad', reTipo: /\b(?:descuento\s+de\s+multa|cobro\s+de\s+multa|descontar\s+multa|pago\s+de\s+multa|cobro\s+o\s+descuento)\b/i },
            pago_confirmado: { dir: 'RECIBIDO', rol: 'contabilidad', reTipo: /\b(?:multa|descuento|pago|cobro|comprobante|descontad\w*|pagad\w*)\b/i, exigeConfirmacion: 'pago' }
        };
        const sp = specs[paso];
        if (!sp) return null;
        if (!Array.isArray(eventos) || !eventos.length) return null;

        /* Filtrar primero por esta OC y dirección/fecha: un correo de otra OC siempre devuelve null. */
        const candidatosOC = eventos.filter(ev => {
            if (!ev || !ev.id || ign.has(ev.id)) return false;
            if (ev.dir !== sp.dir) return false;
            if (!coincideOrdenEvento(ev, kOC)) return false;
            const fechaEv = diaChile(ev.fecha);
            if (minFecha && fechaEv && fechaEv < minFecha) return false;
            return true;
        }).sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));

        if (!candidatosOC.length) return null;

        /* Punto 2: exigir contacto registrado en el directorio; si falta, no proponer nada automático. */
        const registrados = correosRegistradosDe(sp.rol, dest, oc);
        if (!registrados.length) {
            const et = (dest[sp.rol] && dest[sp.rol].etiqueta) || sp.rol;
            return { avanza: false, requiereLectura: false, sinContacto: true, rol: sp.rol, etiqueta: et, motivo: `Registra el correo de ${et} en el directorio para reconocerlo automáticamente.` };
        }

        let pendienteLectura = null;

        for (const ev of candidatosOC) {
            const fechaEv = diaChile(ev.fecha);
            const campoPersona = sp.dir === 'ENVIADO' ? `${ev.para || ''} ${ev.cc || ''}` : (ev.de || '');
            const mailsEv = extraerEmails(campoPersona);
            if (!mailsEv.some(m => registrados.includes(m))) continue;

            /* El asunto + texto nuevo identifican si el correo trata de este paso;
               pero la confirmación / negación (Punto 1 y 3) se evalúa SOLO sobre el texto nuevo (sin historial citado ni asunto). */
            const nuevoTxt = textoNuevoDeCorreo(ev.resumen || '');
            if (!sp.reTipo.test(norm(`${ev.asunto || ''}\n${nuevoTxt}`))) continue;

            const frase = (nuevoTxt || ev.asunto || '').trim().slice(0, 220);
            const adj = Array.isArray(ev.adjuntos) ? ev.adjuntos.slice() : [];

            if (sp.exigeConfirmacion) {
                const negado = RE_NEGACION.test(nuevoTxt);
                const dudoso = RE_DUDOSO.test(nuevoTxt);
                const acuse = RE_ACUSE.test(nuevoTxt);
                let confirma = false;
                if (sp.exigeConfirmacion === 'vb') confirma = RE_VB_CLARO.test(nuevoTxt);
                else if (sp.exigeConfirmacion === 'firma') confirma = RE_FIRMA_CLARO.test(nuevoTxt);
                else if (sp.exigeConfirmacion === 'pago') confirma = RE_PAGO_CLARO.test(nuevoTxt);

                if (negado || dudoso || !confirma || (acuse && !confirma)) {
                    const motivo = negado
                        ? 'Léelo tú: el correo indica rechazo, negación o pendiente (no avanza).'
                        : dudoso
                            ? 'Léelo tú: respuesta con condiciones o pregunta (no avanza).'
                            : sp.exigeConfirmacion === 'firma'
                                ? 'Léelo tú: un adjunto por sí solo no confirma la firma.'
                                : 'Léelo tú: parece un acuse de recibo o no confirma claramente el paso.';
                    pendienteLectura = {
                        avanza: false,
                        requiereLectura: true,
                        rechazado: negado,
                        motivo,
                        id: ev.id, fecha: fechaEv, fechaCorto: fmtCorto(fechaEv), de: ev.de || '', para: ev.para || '',
                        asunto: ev.asunto || '', frase, adjuntos: adj, gmailUrl: ev.gmailUrl || ''
                    };
                    continue;
                }
            }

            return {
                avanza: !sp.siempreLeer,
                requiereLectura: !!sp.siempreLeer,
                id: ev.id, fecha: fechaEv, fechaCorto: fmtCorto(fechaEv), de: ev.de || '', para: ev.para || '',
                asunto: ev.asunto || '', frase, adjuntos: adj, gmailUrl: ev.gmailUrl || ''
            };
        }
        return pendienteLectura;
    }

    /** Determina el paso activo de la barra de 6, preservando compatibilidad con multaProceso ya empezados. */
    function pasoActualDe(oc, hoy) {
        hoy = hoy || hoyISO();
        const p = (oc && oc.multaProceso) || {};
        const est = (oc && oc.multa && oc.multa.estado) || 'por_evaluar';
        const cerrada = est === 'no_se_cursa' || !!p.pago || !!(p.resolucion && p.resultado === 'desestima') || !!p.cerradaPorNoCorresponde || (est === 'cursada' && !p.notificada && !p.resolucion);
        if (cerrada) return { paso: 'decision', indice: 5, cerrada: true, estadoBanner: 'cerrada', etiquetaBanner: 'Cerrada' };
        if (p.resolucion || p.informe) return { paso: 'decision', indice: 5, cerrada: false, estadoBanner: 'esperando', etiquetaBanner: p.resolucion ? (p.cobroPedido ? 'Esperando confirmación de Contabilidad' : 'Esperando el pago o descuento') : 'Esperando a Jurídica' };
        if (p.notificada) {
            const conDesc = p.descargos === 'con';
            return { paso: 'respuesta', indice: 4, cerrada: false, estadoBanner: conDesc ? 'tuyo' : 'esperando', etiquetaBanner: conDesc ? 'Te toca a ti' : 'Esperando al proveedor' };
        }
        if (p.acta && p.informeFirmado && p.vistoBueno) return { paso: 'avisar', indice: 3, cerrada: false, estadoBanner: 'tuyo', etiquetaBanner: 'Te toca a ti' };
        if (p.revisionOk || p.acta || p.informeFirmado || p.vistoBueno) return { paso: 'acta_informe', indice: 2, cerrada: false, estadoBanner: p.acta && (!p.informeFirmado || !p.vistoBueno) ? 'esperando' : 'tuyo', etiquetaBanner: p.acta && (!p.informeFirmado || !p.vistoBueno) ? 'Esperando a Mariel y la Dirección' : 'Te toca a ti' };
        if (p.llegada && p.llegada.en) return { paso: 'revision', indice: 1, cerrada: false, estadoBanner: 'tuyo', etiquetaBanner: 'Te toca a ti' };
        return { paso: 'llegada', indice: 0, cerrada: false, estadoBanner: 'tuyo', etiquetaBanner: 'Te toca a ti' };
    }

    /** Hitos ordenados del más reciente al más antiguo («Lo que llevamos»). */
    function hitosDe(oc) {
        const p = (oc && oc.multaProceso) || {}, out = [];
        const add = (fecha, texto) => { if (fecha) out.push({ fecha: diaChile(fecha), texto }); };
        if (p.llegada && p.llegada.en) add(p.llegada.en, 'Llegada confirmada');
        if (p.revisionOk) add(p.revisionOk, 'Revisión completada');
        if (p.acta) add(typeof p.acta === 'object' ? p.acta.fecha : p.acta, 'Acta con atraso enviada');
        if (p.informeFirmado) add(typeof p.informeFirmado === 'object' ? p.informeFirmado.fecha : p.informeFirmado, 'Informe firmado por Mariel');
        if (p.vistoBueno) add(typeof p.vistoBueno === 'object' ? p.vistoBueno.fecha : p.vistoBueno, 'Visto bueno de la Dirección');
        if (p.notificada) add(p.notificada, 'Aviso enviado al proveedor');
        if (p.descargos === 'con') add((p.descargosInfo && p.descargosInfo.fecha) || p.notificada, 'Llegaron descargos del proveedor');
        if (p.descargos === 'sin') add(p.informe || p.notificada, 'Sin descargos dentro de plazo');
        if (p.informe) add(p.informe, 'Informe enviado a Jurídica');
        if (p.resolucion) add(p.resolucion, p.resultado === 'desestima' ? 'Resolución: sin multa' : 'Resolución: aplica multa');
        if (p.cobroPedido) add(typeof p.cobroPedido === 'object' ? p.cobroPedido.fecha : p.cobroPedido, 'Cobro pedido a Contabilidad');
        if (p.pago) add(p.pago, 'Multa pagada o descontada');
        if (p.cerradaPorNoCorresponde) add(p.cerradaPorNoCorresponde.en || '', `Cerrada sin multa: ${p.cerradaPorNoCorresponde.motivo || ''}`);
        return out.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    }

    /** Plantillas de correo listas para copiar (el Visor NUNCA envía correos). */
    function plantillaCorreo(tipo, oc, inv, destOverride) {
        const d = combinarDestinatarios(destOverride);
        const mail = (k) => (d[k] && d[k].correo) || `[completar: correo de ${(d[k] && d[k].etiqueta) || k}]`;
        const provRegs = correosRegistradosDe('proveedor', d, oc);
        const provMail = provRegs[0] || '[completar: correo del proveedor]';
        const ocNum = (oc && oc.numeroOC) || '[completar: N° de orden]';
        const prov = (oc && oc.proveedor) || '[completar: proveedor]';
        const calc = (inv && inv.calculo) || {};
        const montoTxt = (!calc.falta && num(calc.total) > 0) ? peso(calc.total) : '[completar: monto estimado]';
        const entregasTxt = (calc.filas || []).map(e => `- Guía ${e.guia || e.id}, recibida el ${fmtFecha(e.fecha)}: ${e.dias ? pl(e.dias, 'día hábil', 'días hábiles') + ' de atraso' : 'a tiempo'}${e.neto != null ? `, neto ${peso(e.neto)}` : ''}${e.multa != null ? `, multa ${peso(e.multa)}` : ''}.`).join('\n') || '- [completar: entregas y guías]';

        if (tipo === 'acta') {
            return {
                para: mail('contabilidad'), cc: mail('direccion'),
                asunto: `Acta de recepción con atraso — OC N° ${ocNum} — ${prov}`,
                adjuntos: ['Acta de recepción conforme con el atraso anotado', 'Guía(s) de despacho'],
                rolesRequeridos: ['contabilidad', 'direccion'],
                cuerpo: `Estimado equipo de Contabilidad:\n\nAdjunto el acta de recepción de la Orden de Compra N° ${ocNum} (${prov}), dejando constancia del atraso registrado en la entrega:\n\n${entregasTxt}\n\nSe remite con copia a la Dirección de Salud según el protocolo vigente.\n\nSaludos cordiales.`
            };
        }
        if (tipo === 'solicitar_firma') {
            return {
                para: mail('mariel'), cc: mail('compras'),
                asunto: `Informe técnico para firma por atraso — OC N° ${ocNum} — ${prov}`,
                adjuntos: ['Informe técnico para firma de Mariel', 'Acta con atraso anotado', 'Términos de referencia y respaldos'],
                rolesRequeridos: ['mariel', 'compras'],
                cuerpo: `Estimada Mariel:\n\nAdjunto el informe técnico de atraso correspondiente a la Orden de Compra N° ${ocNum} (${prov}), con monto estimado de ${montoTxt}.\n\n${entregasTxt}\n\nSolicito tu firma en el informe técnico para luego pedir el visto bueno de la Dirección.\n\nSaludos cordiales.`
            };
        }
        if (tipo === 'solicitar_vb') {
            return {
                para: mail('direccion'), cc: mail('compras'),
                asunto: `Solicitud de visto bueno por atraso — OC N° ${ocNum} — ${prov}`,
                adjuntos: ['Informe técnico firmado por Mariel', 'Acta con atraso anotado'],
                rolesRequeridos: ['direccion', 'compras'],
                cuerpo: `Estimada Dirección de Salud:\n\nAdjunto el informe técnico firmado y el acta con atraso de la Orden de Compra N° ${ocNum} (${prov}), con monto estimado de ${montoTxt}.\n\nSolicitamos su visto bueno escrito para poder avisar al proveedor.\n\nSaludos cordiales.`
            };
        }
        if (tipo === 'aviso_proveedor') {
            const limTxt = inv && inv.plazoElegido && inv.plazoElegido.fechaLimite ? fmtFecha(inv.plazoElegido.fechaLimite) : '[completar: fecha límite]';
            const acepTxt = inv && inv.aceptacionElegida && inv.aceptacionElegida.fecha ? fmtFecha(inv.aceptacionElegida.fecha) : '[completar: fecha de aceptación]';
            const clausula = (inv && inv.reglaElegida && inv.reglaElegida.texto) || '[completar: cláusula de multa de los términos]';
            return {
                para: provMail, cc: `${mail('compras')}; ${mail('contabilidad')}`,
                asunto: `Aviso de multa («notificación») — OC N° ${ocNum} — ${prov}`,
                adjuntos: ['Informe técnico firmado', 'Acta con atraso', 'Respaldo de guías'],
                rolesRequeridos: ['proveedor', 'compras', 'contabilidad'],
                cuerpo: `Estimado proveedor (${prov}):\n\nPor medio de este correo efectuamos el aviso formal («notificación») por atraso en la entrega de la Orden de Compra N° ${ocNum}, aceptada el ${acepTxt} y con vencimiento el ${limTxt}.\n\nDetalle de entregas:\n${entregasTxt}\n\nCláusula aplicable:\n«${clausula}»\n\nMonto estimado: ${montoTxt}.\n\nCuenta con ${PLAZOS_PROTOCOLO.descargos} días hábiles desde este aviso para enviar sus descargos y respaldos respondiendo a este mismo correo. Vencido ese plazo, el expediente pasará a Dirección Jurídica para su resolución.\n\nSaludos cordiales.`
            };
        }
        if (tipo === 'informe_juridica') {
            const p = (oc && oc.multaProceso) || {};
            const estDesc = estadoPlazoDescargos(oc, (inv && inv.hoy) || hoyISO());
            const descTxt = p.descargos === 'con'
                ? 'El proveedor presentó descargos dentro de plazo (se adjuntan con su evaluación).'
                : estDesc.plazoAbierto
                    ? `Plazo de descargos aún abierto hasta el ${fmtFecha(estDesc.venceDescargos)}.`
                    : 'Venció el plazo de 5 días hábiles sin que el proveedor presentara descargos.';
            return {
                para: mail('juridica'), cc: mail('direccion'),
                asunto: `Informe de multa para resolución — OC N° ${ocNum} — ${prov}`,
                adjuntos: ['Informe técnico firmado', 'Aviso enviado al proveedor', 'Descargos del proveedor (si los hubo)', 'Acta y guías de despacho'],
                rolesRequeridos: ['juridica', 'direccion'],
                cuerpo: `Estimado equipo de Dirección Jurídica:\n\nRemito los antecedentes de la Orden de Compra N° ${ocNum} (${prov}) para dictar la resolución correspondiente dentro del plazo del protocolo (3 días hábiles).\n\n1. Aviso al proveedor: ${p.notificada ? fmtFecha(p.notificada) : '[completar: fecha de aviso]'}.\n2. Respuesta del proveedor: ${descTxt}\n3. Entregas y atraso:\n${entregasTxt}\n4. Monto estimado: ${montoTxt}.\n\nQuedamos atentos a la resolución.\n\nSaludos cordiales.`
            };
        }
        if (tipo === 'cobro_contabilidad') {
            return {
                para: mail('contabilidad'), cc: mail('finanzas'),
                asunto: `Cobro o descuento de multa resuelta — OC N° ${ocNum} — ${prov}`,
                adjuntos: ['Resolución de Dirección Jurídica', 'Informe técnico'],
                rolesRequeridos: ['contabilidad', 'finanzas'],
                cuerpo: `Estimado equipo de Contabilidad:\n\nCon fecha ${(oc && oc.multaProceso && oc.multaProceso.resolucion) ? fmtFecha(oc.multaProceso.resolucion) : '[completar]'} se dictó resolución aplicando multa a ${prov} por la Orden de Compra N° ${ocNum} por un monto de ${montoTxt}.\n\nSolicitamos gestionar el cobro o el descuento correspondiente (plazo de pago: ${PLAZOS_PROTOCOLO.cobro} días hábiles).\n\nSaludos cordiales.`
            };
        }
        return { para: '', cc: '', asunto: '', cuerpo: '', adjuntos: [], rolesRequeridos: [] };
    }

    const api = {
        DESTINATARIOS,
        PLAZOS_PROTOCOLO,
        PASOS_GUIA,
        claveOC,
        emailValido,
        textoNuevoDeCorreo,
        extraerEmails,
        combinarDestinatarios,
        correosRegistradosDe,
        clasificarDocumento,
        esTDRCompletado,
        resumenLlegada,
        calcularConPlazo,
        investigar,
        reconocerCorreoPaso,
        pasoActualDe,
        hitosDe,
        plantillaCorreo,
        puedeCopiarCorreo,
        estadoPlazoDescargos,
        textoConsultaJuridica
    };

    window.SAR_MultaInvestiga = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
