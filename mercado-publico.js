/* ==========================================================================
   MERCADO PÚBLICO — CONSULTA Y CONTRASTE DE ÓRDENES DE COMPRA (v21.365 · DECISIONES 4.396)
   Solo lógica pura y llamada al Apps Script (acción 'mercado', parámetro único oc validado).
   No pinta interfaz ni escribe en Firestore; nunca conoce ni maneja el ticket MP_TICKET.
   window.SAR_MercadoPublico = { consultar(oc, forzar), diferencias(ocVisor, datosMP) }
   ========================================================================== */
(function (window) {
    'use strict';
    const RE_OC = /^1298355-\d{1,5}-[A-Z]{2}\d{2}$/;
    const ESTADOS = {
        4: 'enviada',
        5: 'en proceso',
        6: 'aceptada',
        9: 'cancelada',
        12: 'recepción conforme',
        13: 'pendiente de recepcionar',
        14: 'recepcionada parcialmente',
        15: 'recepción conforme incompleta'
    };
    const TIMEOUT_MS = 20000;

    let cfgCache = null;

    const limpiarError = (e) => String((e && e.message) || e || 'error').replace(/ticket=[^&\s'"]+/gi, 'ticket=***');

    /** Normaliza una fecha ISO/ChileCompra a AAAA-MM-DD (o '' si está vacía o inválida). */
    function fechaIso(v) {
        const s = String(v || '').trim();
        if (!s || /^0001-01-01/.test(s)) return '';
        const mIso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
        if (mIso) return `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
        const mCl = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
        if (mCl) return `${mCl[3]}-${mCl[2].padStart(2, '0')}-${mCl[1].padStart(2, '0')}`;
        const d = new Date(s);
        if (isNaN(d)) return '';
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    }

    /** Normaliza un RUT chileno a NNNNNNNN-D sin puntos ni espacios (o '' si está vacío). */
    function normalizarRut(raw) {
        const s = String(raw || '').toUpperCase().replace(/[^0-9K]/g, '');
        if (s.length < 7 || s.length > 10) return '';
        return s.slice(0, -1).replace(/^0+/, '') + '-' + s.slice(-1);
    }

    function montoPositivo(v) {
        if (v == null || v === '') return null;
        const n = Number(typeof v === 'string' ? v.replace(/[^\d.-]/g, '') : v);
        return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    }

    function estadoVisorDe(oc) {
        const hayRec = (oc.lineas || []).some(l => Object.values((l && l.recibido) || {}).some(v => Number(v) > 0));
        const rc = oc.recepcionConforme || null;
        const rcCompleta = !!(rc && rc.enviada && !rc.parcial);
        const rcParcial = !!(rc && rc.enviada && rc.parcial);
        if (oc.cerrada) return { codigo: 'CERRADA', texto: 'cerrada', hayRec, rcCompleta, rcParcial };
        if (rcCompleta) return { codigo: 'CONFORME', texto: 'recepción conforme', hayRec, rcCompleta, rcParcial };
        if (rcParcial) return { codigo: 'PARCIAL', texto: 'recepción parcial', hayRec, rcCompleta, rcParcial };
        if (oc.aceptada || hayRec) return { codigo: 'ACEPTADA', texto: 'aceptada', hayRec, rcCompleta, rcParcial };
        return { codigo: 'POR_ACEPTAR', texto: 'por aceptar', hayRec, rcCompleta, rcParcial };
    }

    async function leerConfigScript() {
        if (cfgCache && cfgCache.url && cfgCache.token) return cfgCache;
        const fs = window.firebaseFirestore, db = window.firebaseDb;
        if (!fs || !db) return { url: '', token: '' };
        try {
            const sn = await fs.getDoc(fs.doc(fs.collection(db, 'Contadores'), 'config-bitacora'));
            if (sn && sn.exists()) {
                cfgCache = { url: String(sn.data().url || '').trim(), token: String(sn.data().token || '').trim() };
                return cfgCache;
            }
        } catch (e) { /* sin configuración disponible */ }
        return { url: '', token: '' };
    }

    /**
     * Consulta una orden en Mercado Público a través del Apps Script (acción 'mercado').
     * Solo acepta códigos con formato estricto 1298355-NNNNN-XX26. Nunca escribe en Firestore ni pinta UI.
     */
    async function consultar(oc, forzar, opts) {
        const codigo = String(oc || '').trim().toUpperCase();
        if (!RE_OC.test(codigo)) return { ok: false, error: 'oc_invalida', datos: null };
        const o = opts || {};
        const cfg = (o.config && o.config.url && o.config.token) ? o.config : await leerConfigScript();
        if (!cfg || !cfg.url || !cfg.token) return { ok: false, error: 'sin_configurar', datos: null };
        const fetchFn = typeof o.fetchFn === 'function' ? o.fetchFn : (typeof fetch === 'function' ? fetch : null);
        if (!fetchFn) return { ok: false, error: 'sin_fetch', datos: null };
        try {
            const resp = await Promise.race([
                fetchFn(cfg.url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify({ token: cfg.token, accion: 'mercado', oc: codigo, forzar: !!forzar })
                }),
                new Promise((_, rej) => setTimeout(() => rej(new Error('tiempo_agotado')), Number(o.timeoutMs) || TIMEOUT_MS))
            ]);
            const j = await resp.json();
            if (!j || !j.ok) {
                return { ok: false, error: limpiarError((j && j.error) || 'respuesta_invalida'), datos: null };
            }
            if (!(Number(j.scriptVersion) >= 5) || !j.datos) {
                return { ok: false, error: 'script_antiguo', scriptAntiguo: true, datos: null };
            }
            return {
                ok: true,
                desdeCache: !!j.desdeCache,
                minimoEspera: !!j.minimoEspera,
                scriptVersion: Number(j.scriptVersion),
                datos: j.datos
            };
        } catch (e) {
            return { ok: false, error: limpiarError(e), datos: null };
        }
    }

    /**
     * Puro: compara una orden del Visor con los datos devueltos por Mercado Público.
     * Revisa: aceptación, emisión, total neto, RUT del proveedor y estado.
     * No muta argumentos ni escribe en Firestore.
     */
    function diferencias(ocVisor, datosMP) {
        if (!ocVisor || !datosMP) return { hayDiferencias: false, total: 0, diferencias: [], porCampo: {} };
        const lista = [];
        const add = (campo, tipo, etiqueta, visor, mp, detalle) => {
            lista.push({ campo, tipo, etiqueta, visor, mp, detalle });
        };

        // 1) Fecha de aceptación
        const aceV = fechaIso(ocVisor.aceptada);
        const aceMP = fechaIso(datosMP.fechas && datosMP.fechas.aceptacion);
        if (!aceV && aceMP) {
            add('aceptacion', 'falta_en_visor', 'Fecha de aceptación', '', aceMP, `Mercado Público registra aceptación el ${aceMP} y falta en el Visor.`);
        } else if (aceV && !aceMP) {
            add('aceptacion', 'falta_en_mp', 'Fecha de aceptación', aceV, '', `El Visor registra aceptación el ${aceV}, pero Mercado Público aún no la informa.`);
        } else if (aceV && aceMP && aceV !== aceMP) {
            add('aceptacion', 'no_coincide', 'Fecha de aceptación', aceV, aceMP, `Aceptación distinta: Visor ${aceV} vs. Mercado Público ${aceMP}.`);
        }

        // 2) Fecha de emisión (acepta coincidencia con fecha de envío o de creación en MP)
        const emiV = fechaIso(ocVisor.emitida || ocVisor.fechaEmision);
        const envMP = fechaIso(datosMP.fechas && datosMP.fechas.envio);
        const creMP = fechaIso(datosMP.fechas && datosMP.fechas.creacion);
        const emiMP = envMP || creMP;
        if (!emiV && emiMP) {
            add('emision', 'falta_en_visor', 'Fecha de emisión', '', emiMP, `Falta la fecha de emisión en el Visor (Mercado Público: ${emiMP}).`);
        } else if (emiV && !emiMP) {
            add('emision', 'falta_en_mp', 'Fecha de emisión', emiV, '', `El Visor indica emisión ${emiV}, sin fecha equivalente en Mercado Público.`);
        } else if (emiV && emiMP && emiV !== envMP && emiV !== creMP) {
            add('emision', 'no_coincide', 'Fecha de emisión', emiV, emiMP, `Emisión distinta: Visor ${emiV} vs. Mercado Público ${emiMP}.`);
        }

        // 3) Monto total neto
        const netoV = montoPositivo((ocVisor.datos && ocVisor.datos.totalNeto != null) ? ocVisor.datos.totalNeto : ocVisor.totalNeto);
        const netoMP = montoPositivo(datosMP.totalNeto);
        if (netoV == null && netoMP != null) {
            add('neto', 'falta_en_visor', 'Total neto', null, netoMP, `Falta el monto neto en el Visor (Mercado Público: ${netoMP}).`);
        } else if (netoV != null && netoMP == null) {
            add('neto', 'falta_en_mp', 'Total neto', netoV, null, `El Visor registra neto ${netoV}, sin total neto en Mercado Público.`);
        } else if (netoV != null && netoMP != null && Math.abs(netoV - netoMP) > 1) {
            add('neto', 'no_coincide', 'Total neto', netoV, netoMP, `Total neto distinto: Visor ${netoV} vs. Mercado Público ${netoMP}.`);
        }

        // 4) RUT del proveedor
        const rutV = normalizarRut(ocVisor.rutProveedor || (ocVisor.datos && ocVisor.datos.rutProveedor));
        const rutMP = normalizarRut(datosMP.proveedor && datosMP.proveedor.rut);
        if (!rutV && rutMP) {
            add('rut', 'falta_en_visor', 'RUT proveedor', '', rutMP, `Falta el RUT del proveedor en el Visor (Mercado Público: ${rutMP}).`);
        } else if (rutV && !rutMP) {
            add('rut', 'falta_en_mp', 'RUT proveedor', rutV, '', `El Visor tiene RUT ${rutV}, pero Mercado Público no trae RUT.`);
        } else if (rutV && rutMP && rutV !== rutMP) {
            add('rut', 'no_coincide', 'RUT proveedor', rutV, rutMP, `RUT distinto: Visor ${rutV} vs. Mercado Público ${rutMP}.`);
        }

        // 5) Estado de la orden
        const codMP = Number(datosMP.codigoEstado) || 0;
        const estMP = ESTADOS[codMP] || String(datosMP.estado || '').trim().toLowerCase();
        if (codMP || estMP) {
            const ev = estadoVisorDe(ocVisor);
            let contradice = false;
            let det = '';
            if (codMP === 9 && !ocVisor.cerrada) {
                contradice = true;
                det = 'Mercado Público indica que la orden está cancelada, pero en el Visor sigue abierta.';
            } else if (codMP === 4 && (ocVisor.aceptada || ev.rcCompleta || ocVisor.cerrada)) {
                contradice = true;
                det = `En el Visor figura «${ev.texto}», pero en Mercado Público sigue «enviada».`;
            } else if ((codMP === 5 || codMP === 6) && !ocVisor.aceptada && !ev.hayRec && !ocVisor.cerrada) {
                contradice = true;
                det = `Mercado Público informa «${estMP}», mientras en el Visor sigue «por aceptar».`;
            } else if (codMP === 12 && !ocVisor.cerrada && !ev.rcCompleta) {
                contradice = true;
                det = `Mercado Público informa «recepción conforme», mientras en el Visor figura «${ev.texto}».`;
            } else if ((codMP === 13 || codMP === 14 || codMP === 15) && ocVisor.cerrada && ev.rcCompleta) {
                contradice = true;
                det = `En el Visor figura cerrada/conforme completa, pero en Mercado Público sigue «${estMP}».`;
            }
            if (contradice) {
                add('estado', 'no_coincide', 'Estado', ev.texto, estMP || String(codMP), det);
            }
        }

        const porCampo = {};
        lista.forEach(x => { porCampo[x.campo] = x; });
        return { hayDiferencias: lista.length > 0, total: lista.length, diferencias: lista, porCampo };
    }

    const api = { consultar, diferencias };
    window.SAR_MercadoPublico = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
