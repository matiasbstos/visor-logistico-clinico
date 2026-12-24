/* ==========================================================================
   DIRECTORIO DE PROVEEDORES (v21.360 · DECISIONES 4.391)
   Cruza Seguimiento_OC (proveedor, rutProveedor, N° de orden) con los contactos
   externos extraídos por el script de correo (bitacora-oc.js) y los combina con
   la colección Firestore Proveedores/{rutNormalizado}.
   Reglas de integridad:
   - Un correo/teléfono/contacto nuevo se agrega marcado "nuevo, sin confirmar"
     con su origen y fecha; nunca pisa ni borra datos confirmados o manuales.
   - Lo descartado queda en descartados[] y nunca reaparece.
   - Si las reglas de Proveedores aún no están publicadas en producción, la vista
     lo informa y sigue funcionando en solo lectura sin fallar.
   window.SAR_Proveedores = { abrir, abrirProveedor, pintarBloqueOC,
     normalizarRut, formatearRut, claveDescartado, fusionarDatosProveedor,
     aplicarAccionItem, construirDirectorio }
   ========================================================================== */
(function (window, document) {
    'use strict';
    const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || 'usuario'; };
    const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
    const root = () => document.getElementById('prv-root');

    const DOMINIOS_EXCL = ['cormumel.cl', 'vivirsalud.cl', 'mercadopublico.cl', 'chilecompra.cl'];
    const RE_NOREPLY = /^(?:no[-_.]?reply|no[-_.]?responder|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|notificaci|notifications?|avisos?|sistema|bounce|auto)/i;

    /** Normaliza RUT chileno a ID de documento: "76.506.381-k" -> "76506381-K". Devuelve "" si no es válido. */
    function normalizarRut(raw) {
        const s = String(raw || '').toUpperCase().replace(/[^0-9K]/g, '');
        if (s.length < 8 || s.length > 9) return '';
        const cuerpo = s.slice(0, -1).replace(/^0+/, ''), dv = s.slice(-1);
        if (!/^\d{7,8}$/.test(cuerpo) || !/^[0-9K]$/.test(dv)) return '';
        return `${cuerpo}-${dv}`;
    }

    /** Formatea RUT normalizado para lectura: "76506381-K" -> "76.506.381-K". */
    function formatearRut(raw) {
        const n = normalizarRut(raw);
        if (!n) return String(raw || '').trim();
        const [cuerpo, dv] = n.split('-');
        return cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + dv;
    }

    function correoExcluido(email) {
        if (window.SAR_Bitacora && typeof window.SAR_Bitacora.correoExcluido === 'function') {
            return window.SAR_Bitacora.correoExcluido(email);
        }
        const e = String(email || '').trim().toLowerCase(), p = e.split('@');
        if (p.length !== 2 || !p[0] || !p[1]) return true;
        if (RE_NOREPLY.test(p[0])) return true;
        return DOMINIOS_EXCL.some(dom => p[1] === dom || p[1].endsWith('.' + dom));
    }

    function normalizarTel(raw) {
        if (window.SAR_Bitacora && typeof window.SAR_Bitacora.normalizarTelefonoCL === 'function') {
            const t = window.SAR_Bitacora.normalizarTelefonoCL(raw);
            if (t) return t;
        }
        let d = String(raw || '').replace(/\D/g, '');
        if (d.startsWith('0056')) d = d.slice(2);
        if (d.startsWith('56') && d.length === 11) d = d.slice(2);
        if (d.length === 9) {
            if (d[0] === '9') return `+56 9 ${d.slice(1, 5)} ${d.slice(5)}`;
            if (d[0] === '2') return `+56 2 ${d.slice(1, 5)} ${d.slice(5)}`;
            if (/^[3-7]/.test(d[0])) return `+56 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
        }
        return String(raw || '').trim();
    }

    function claveOC(t) {
        if (window.SAR_Bitacora && typeof window.SAR_Bitacora.claveOC === 'function') return window.SAR_Bitacora.claveOC(t);
        const m = /(\d{4})\s?-?\s?(\d{3})\s?-\s?(\d{1,5})\s?-\s?([A-Za-z]{1,3}\d{2})/.exec(String(t || ''));
        return m ? `${m[1]}${m[2]}-${parseInt(m[3], 10)}-${m[4].toUpperCase()}` : '';
    }

    /** Clave canónica usada en descartados[] para evitar que un dato descartado reaparezca. */
    function claveDescartado(tipo, valor) {
        const v = String(valor || '').trim();
        if (!v) return '';
        if (tipo === 'correo' || tipo === 'contacto') return `${tipo}:${v.toLowerCase()}`;
        if (tipo === 'telefono') {
            const n = normalizarTel(v);
            return `telefono:${n.replace(/\D/g, '') || v.toLowerCase()}`;
        }
        return `${tipo}:${v.toLowerCase()}`;
    }

    const clonar = (o) => JSON.parse(JSON.stringify(o));

    /**
     * Puro: fusiona descubrimientos automáticos (desde correos/OC) sobre un documento de Proveedores/{rut}.
     * - Nunca pisa ni borra datos con estado === 'confirmado' o origen === 'manual'.
     * - Nunca reincorpora datos presentes en descartados[].
     * - Agrega datos nuevos marcados con estado: 'nuevo' junto con su origen y fecha.
     */
    function fusionarDatosProveedor(docExistente, descubiertos, meta) {
        const m = meta || {};
        const base = docExistente ? clonar(docExistente) : {
            rut: normalizarRut(m.rut || (descubiertos && descubiertos.rut) || ''),
            rutFmt: '',
            razonSocial: String((descubiertos && descubiertos.razonSocial) || m.razonSocial || '').trim(),
            correos: [],
            telefonos: [],
            contactos: [],
            descartados: []
        };
        if (!base.rutFmt && base.rut) base.rutFmt = formatearRut(base.rut);
        base.correos = Array.isArray(base.correos) ? base.correos : [];
        base.telefonos = Array.isArray(base.telefonos) ? base.telefonos : [];
        base.contactos = Array.isArray(base.contactos) ? base.contactos : [];
        base.descartados = Array.isArray(base.descartados) ? base.descartados : [];

        const descSet = new Set(base.descartados);
        let cambios = !docExistente;
        const d = descubiertos || {};

        if (!base.razonSocial && d.razonSocial) {
            base.razonSocial = String(d.razonSocial).trim();
            cambios = true;
        }

        // Correos
        const correosExist = new Map(base.correos.map(x => [String(x.valor || '').toLowerCase(), x]));
        (d.correos || []).forEach(item => {
            const val = String(item && item.valor || '').trim().toLowerCase();
            if (!val || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val) || correoExcluido(val)) return;
            if (descSet.has(claveDescartado('correo', val))) return;
            if (correosExist.has(val)) return;
            const nuevo = { valor: val, estado: 'nuevo', origen: String(item.origen || 'correo').slice(0, 140), fecha: String(item.fecha || '') };
            base.correos.push(nuevo);
            correosExist.set(val, nuevo);
            cambios = true;
        });

        // Teléfonos
        const telsExist = new Map(base.telefonos.map(x => [claveDescartado('telefono', x.valor), x]));
        (d.telefonos || []).forEach(item => {
            const val = normalizarTel(item && item.valor);
            if (!val || val.replace(/\D/g, '').length < 8) return;
            const k = claveDescartado('telefono', val);
            if (descSet.has(k) || telsExist.has(k)) return;
            const nuevo = { valor: val, estado: 'nuevo', origen: String(item.origen || 'correo').slice(0, 140), fecha: String(item.fecha || '') };
            base.telefonos.push(nuevo);
            telsExist.set(k, nuevo);
            cambios = true;
        });

        // Contactos (personas/ejecutivos)
        const contExist = new Map(base.contactos.map(x => [String(x.correo || '').toLowerCase() || norm(x.nombre), x]));
        (d.contactos || []).forEach(item => {
            const cor = String(item && item.correo || '').trim().toLowerCase();
            const nom = String(item && item.nombre || '').trim().slice(0, 90);
            if (cor && correoExcluido(cor)) return;
            const k = cor || norm(nom);
            if (!k) return;
            if (cor && descSet.has(claveDescartado('contacto', cor))) return;
            if (contExist.has(k)) {
                const ex = contExist.get(k);
                // No pisar datos confirmados ni manuales; solo completar campos vacíos de un contacto aún no confirmado
                if (ex.estado !== 'confirmado' && ex.origen !== 'manual') {
                    if (!ex.nombre && nom) { ex.nombre = nom; cambios = true; }
                    if (!ex.cargo && item.cargo) { ex.cargo = String(item.cargo).trim().slice(0, 80); cambios = true; }
                    const telsNuevo = (item.telefonos || []).map(normalizarTel).filter(t => t && !descSet.has(claveDescartado('telefono', t)));
                    ex.telefonos = Array.isArray(ex.telefonos) ? ex.telefonos : [];
                    telsNuevo.forEach(t => { if (!ex.telefonos.includes(t) && ex.telefonos.length < 6) { ex.telefonos.push(t); cambios = true; } });
                }
                return;
            }
            const tels = (item.telefonos || []).map(normalizarTel).filter(t => t && !descSet.has(claveDescartado('telefono', t)));
            const nuevo = {
                correo: cor,
                nombre: nom,
                cargo: String(item.cargo || '').trim().slice(0, 80),
                telefonos: tels.slice(0, 6),
                estado: 'nuevo',
                origen: String(item.origen || 'correo').slice(0, 140),
                fecha: String(item.fecha || '')
            };
            base.contactos.push(nuevo);
            contExist.set(k, nuevo);
            cambios = true;
        });

        return { doc: base, cambios };
    }

    /**
     * Puro: aplica acción humana sobre un ítem (confirmar, corregir, descartar o agregar manual).
     */
    function aplicarAccionItem(docActual, opts) {
        const o = opts || {};
        const doc = clonar(docActual || { rut: '', rutFmt: '', razonSocial: '', correos: [], telefonos: [], contactos: [], descartados: [] });
        doc.correos = Array.isArray(doc.correos) ? doc.correos : [];
        doc.telefonos = Array.isArray(doc.telefonos) ? doc.telefonos : [];
        doc.contactos = Array.isArray(doc.contactos) ? doc.contactos : [];
        doc.descartados = Array.isArray(doc.descartados) ? doc.descartados : [];

        const tipo = o.tipo;
        const ahora = o.ahora || new Date().toISOString();
        const por = o.usuario || 'usuario';
        const lista = tipo === 'correo' ? doc.correos : (tipo === 'telefono' ? doc.telefonos : doc.contactos);
        const matchItem = (x, ref) => {
            if (tipo === 'correo') return String(x.valor || '').toLowerCase() === String(ref || '').toLowerCase();
            if (tipo === 'telefono') return claveDescartado('telefono', x.valor) === claveDescartado('telefono', ref);
            return (String(x.correo || '').toLowerCase() || norm(x.nombre)) === (String(ref || '').toLowerCase() || norm(ref));
        };

        if (o.accion === 'confirmar') {
            const it = lista.find(x => matchItem(x, o.valor));
            if (it) { it.estado = 'confirmado'; it.confirmadoPor = por; it.confirmadoEn = ahora; }
            return doc;
        }
        if (o.accion === 'descartar') {
            const idx = lista.findIndex(x => matchItem(x, o.valor));
            if (idx >= 0) lista.splice(idx, 1);
            const kDesc = claveDescartado(tipo, o.valor);
            if (kDesc && !doc.descartados.includes(kDesc)) doc.descartados.push(kDesc);
            return doc;
        }
        if (o.accion === 'corregir') {
            const nuevo = tipo === 'correo'
                ? String(o.nuevoValor || '').trim().toLowerCase()
                : (tipo === 'telefono' ? normalizarTel(o.nuevoValor) : String(o.nuevoValor || '').trim());
            if (!nuevo) return doc;
            const idx = lista.findIndex(x => matchItem(x, o.valor));
            const kViejo = claveDescartado(tipo, o.valor), kNuevo = claveDescartado(tipo, nuevo);
            if (kViejo && kViejo !== kNuevo && !doc.descartados.includes(kViejo)) doc.descartados.push(kViejo);
            doc.descartados = doc.descartados.filter(x => x !== kNuevo);
            if (idx >= 0) {
                if (tipo === 'contacto') {
                    lista[idx].nombre = String(o.nombre != null ? o.nombre : lista[idx].nombre).trim().slice(0, 90);
                    lista[idx].cargo = String(o.cargo != null ? o.cargo : lista[idx].cargo).trim().slice(0, 80);
                    if (o.correo != null) lista[idx].correo = String(o.correo).trim().toLowerCase();
                } else {
                    lista[idx].valor = nuevo;
                }
                lista[idx].estado = 'confirmado';
                lista[idx].origen = 'manual';
                lista[idx].confirmadoPor = por;
                lista[idx].confirmadoEn = ahora;
            }
            return doc;
        }
        if (o.accion === 'agregar') {
            if (tipo === 'correo') {
                const val = String(o.valor || '').trim().toLowerCase();
                if (!val || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val)) return doc;
                doc.descartados = doc.descartados.filter(x => x !== claveDescartado('correo', val));
                const ex = lista.find(x => matchItem(x, val));
                if (ex) { ex.estado = 'confirmado'; ex.origen = 'manual'; ex.confirmadoPor = por; ex.confirmadoEn = ahora; }
                else lista.push({ valor: val, estado: 'confirmado', origen: 'manual', fecha: ahora, confirmadoPor: por, confirmadoEn: ahora });
            } else if (tipo === 'telefono') {
                const val = normalizarTel(o.valor);
                if (!val || val.replace(/\D/g, '').length < 8) return doc;
                doc.descartados = doc.descartados.filter(x => x !== claveDescartado('telefono', val));
                const ex = lista.find(x => matchItem(x, val));
                if (ex) { ex.estado = 'confirmado'; ex.origen = 'manual'; ex.confirmadoPor = por; ex.confirmadoEn = ahora; }
                else lista.push({ valor: val, estado: 'confirmado', origen: 'manual', fecha: ahora, confirmadoPor: por, confirmadoEn: ahora });
            } else if (tipo === 'contacto') {
                const cor = String(o.correo || '').trim().toLowerCase();
                const nom = String(o.nombre || '').trim().slice(0, 90);
                const cargo = String(o.cargo || '').trim().slice(0, 80);
                const tel = o.telefono ? normalizarTel(o.telefono) : '';
                if (!nom && !cor) return doc;
                if (cor) doc.descartados = doc.descartados.filter(x => x !== claveDescartado('contacto', cor));
                lista.push({ correo: cor, nombre: nom, cargo, telefonos: tel ? [tel] : [], estado: 'confirmado', origen: 'manual', fecha: ahora, confirmadoPor: por, confirmadoEn: ahora });
            }
            return doc;
        }
        return doc;
    }

    /**
     * Puro: construye el directorio cruzando Seguimiento_OC + contactos/correos de bitacora-oc + colección Proveedores.
     */
    function construirDirectorio({ ordenes, datosCorreo, docsProveedores }) {
        const ocs = Array.isArray(ordenes) ? ordenes : [];
        const dc = datosCorreo || {};
        const ocsCorreo = dc.ocs || {};
        const contactosCorreo = dc.contactos || {};
        const guardados = new Map();
        (Array.isArray(docsProveedores) ? docsProveedores : []).forEach(d => {
            const k = normalizarRut(d.id || d.rut);
            if (k) guardados.set(k, { ...d, rut: k });
        });

        // Índice de contactos del script por N° de OC
        const contactosPorOC = new Map();
        Object.values(contactosCorreo).forEach(c => {
            if (!c || !c.correo || correoExcluido(c.correo)) return;
            (c.ordenes || []).forEach(oc => {
                const k = claveOC(oc); if (!k) return;
                if (!contactosPorOC.has(k)) contactosPorOC.set(k, []);
                contactosPorOC.get(k).push(c);
            });
        });

        // Agrupar OC por RUT normalizado (o por nombre normalizado si la OC no trae RUT)
        const grupos = new Map();
        const asegurarGrupo = (key, rut, razonSocial) => {
            if (!grupos.has(key)) {
                grupos.set(key, {
                    key,
                    rut: rut || '',
                    rutFmt: rut ? formatearRut(rut) : '',
                    razonSocial: String(razonSocial || '').trim(),
                    ordenes: [],
                    ultimoCorreo: null,
                    descubiertos: { correos: [], telefonos: [], contactos: [] }
                });
            }
            const g = grupos.get(key);
            if (!g.razonSocial && razonSocial) g.razonSocial = String(razonSocial).trim();
            return g;
        };

        // Incluir proveedores ya guardados en Firestore aunque todavía no tengan OC en memoria
        guardados.forEach((doc, rut) => { asegurarGrupo(rut, rut, doc.razonSocial); });

        ocs.forEach(oc => {
            if (!oc) return;
            const rut = normalizarRut(oc.rutProveedor);
            const nom = String(oc.proveedor || '').trim();
            if (!rut && !nom) return;
            const key = rut || ('sin-rut:' + norm(nom));
            const g = asegurarGrupo(key, rut, nom);
            const kOC = claveOC(oc.numeroOC);
            g.ordenes.push({ id: oc.id || '', numeroOC: oc.numeroOC || kOC, emitida: oc.emitida || '', descripcion: oc.descripcion || '', cerrada: !!oc.cerrada });

            // 1) Contactos estructurados extraídos por SCRIPT_BITACORA v3
            const cList = kOC ? (contactosPorOC.get(kOC) || []) : [];
            cList.forEach(c => {
                const origen = `OC ${kOC} · correo`;
                g.descubiertos.correos.push({ valor: c.correo, origen, fecha: c.ultimaFecha || c.primeraFecha || '' });
                (c.telefonos || []).forEach(t => g.descubiertos.telefonos.push({ valor: t, origen, fecha: c.ultimaFecha || '' }));
                g.descubiertos.contactos.push({ correo: c.correo, nombre: c.nombre || '', cargo: c.cargo || '', telefonos: c.telefonos || [], origen, fecha: c.ultimaFecha || '' });
            });

            // 2) Eventos de correo asociados a la OC (respaldo si el script está en v2 y para último correo)
            const evs = (kOC && ocsCorreo[kOC] && Array.isArray(ocsCorreo[kOC].eventos)) ? ocsCorreo[kOC].eventos : [];
            evs.forEach(ev => {
                if (!ev) return;
                if (ev.fecha && (!g.ultimoCorreo || String(ev.fecha) > String(g.ultimoCorreo.fecha))) {
                    g.ultimoCorreo = {
                        fecha: ev.fecha,
                        asunto: ev.asunto || '',
                        dir: ev.dir || 'RECIBIDO',
                        de: ev.de || '',
                        oc: kOC,
                        gmailUrl: ev.hilo ? `https://mail.google.com/mail/?authuser=${encodeURIComponent('compras.sar@cormumel.cl')}#all/${encodeURIComponent(ev.hilo)}` : ''
                    };
                }
                if (ev.dir === 'RECIBIDO' && ev.de) {
                    const m = /([^<>\s,;"]+@[^<>\s,;"]+\.[a-z]{2,})/i.exec(ev.de);
                    if (m && !correoExcluido(m[1])) {
                        const cor = m[1].toLowerCase();
                        let nombreRem = ev.de.replace(m[0], '').replace(/[<>"]/g, '').replace(/\s+/g, ' ').trim();
                        if (nombreRem.includes('@') || nombreRem.length < 2) nombreRem = '';
                        const origen = `OC ${kOC} · correo`;
                        g.descubiertos.correos.push({ valor: cor, origen, fecha: ev.fecha || '' });
                        if (nombreRem) g.descubiertos.contactos.push({ correo: cor, nombre: nombreRem, cargo: '', telefonos: [], origen, fecha: ev.fecha || '' });
                    }
                }
            });

            // 3) Contacto textual de la propia OC (si trae correo o teléfono externo)
            const txtCont = [oc.datos && oc.datos.contacto, oc.datos && oc.datos.emailFactura].filter(Boolean).join(' ');
            if (txtCont) {
                const ems = txtCont.match(/[^<>\s,;"]+@[^<>\s,;"]+\.[a-z]{2,}/gi) || [];
                ems.forEach(e => { if (!correoExcluido(e)) g.descubiertos.correos.push({ valor: e.toLowerCase(), origen: `OC ${kOC || oc.numeroOC}`, fecha: oc.emitida || '' }); });
                const ts = txtCont.match(/(?:\+?56[\s.\-()]*)?(?:9[\s.\-]*\d{4}[\s.\-]*\d{4}|2[\s.\-]*\d{4}[\s.\-]*\d{4})/g) || [];
                ts.forEach(t => g.descubiertos.telefonos.push({ valor: t, origen: `OC ${kOC || oc.numeroOC}`, fecha: oc.emitida || '' }));
            }
        });

        const lista = [...grupos.values()].map(g => {
            const docGuardado = g.rut ? (guardados.get(g.rut) || null) : null;
            const { doc, cambios } = fusionarDatosProveedor(docGuardado, { razonSocial: g.razonSocial, ...g.descubiertos }, { rut: g.rut, razonSocial: g.razonSocial });
            g.ordenes.sort((a, b) => String(b.emitida).localeCompare(String(a.emitida)));
            const nuevosCount = doc.correos.filter(x => x.estado === 'nuevo').length
                + doc.telefonos.filter(x => x.estado === 'nuevo').length
                + doc.contactos.filter(x => x.estado === 'nuevo').length;
            const tieneContacto = doc.correos.length + doc.telefonos.length + doc.contactos.length > 0;
            return {
                key: g.key,
                rut: g.rut,
                rutFmt: g.rutFmt || 'Sin RUT',
                razonSocial: doc.razonSocial || g.razonSocial || 'Proveedor sin nombre',
                correos: doc.correos,
                telefonos: doc.telefonos,
                contactos: doc.contactos,
                descartados: doc.descartados,
                ordenes: g.ordenes,
                ultimoCorreo: g.ultimoCorreo,
                nuevosCount,
                tieneContacto,
                persistido: !!docGuardado,
                cambiosPendientes: !!(g.rut && cambios),
                doc
            };
        });

        lista.sort((a, b) => (b.nuevosCount > 0 ? 1 : 0) - (a.nuevosCount > 0 ? 1 : 0)
            || b.ordenes.length - a.ordenes.length
            || String(a.razonSocial).localeCompare(String(b.razonSocial), 'es'));
        return lista;
    }

    // ---------------------------------------------------------------
    // Estado, carga y persistencia en Firestore (colección Proveedores)
    // ---------------------------------------------------------------
    const st = {
        lista: [],
        ordenes: [],
        docsProveedores: [],
        datosCorreo: null,
        filtro: 'TODOS',
        texto: '',
        selKey: '',
        reglasPendientes: false,
        cargando: false,
        actualizandoCorreo: false,
        scriptAntiguo: false
    };

    const esPermisoDenegado = (e) => {
        const c = String((e && e.code) || '').toLowerCase(), m = String((e && e.message) || e || '').toLowerCase();
        return c.includes('permission-denied') || m.includes('missing or insufficient permissions') || m.includes('permission');
    };

    async function cargarProveedoresFS() {
        st.reglasPendientes = false;
        try {
            const sn = await fs().getDocs(fs().query(fs().collection(db(), 'Proveedores'), fs().limit(500)));
            const out = [];
            sn.forEach(d => out.push({ id: d.id, ...d.data() }));
            st.docsProveedores = out;
        } catch (e) {
            if (esPermisoDenegado(e)) st.reglasPendientes = true;
            st.docsProveedores = [];
        }
    }

    async function guardarProveedorDoc(rut, doc) {
        if (!rut) return false;
        if (st.reglasPendientes) {
            toast('Reglas pendientes', 'La colección Proveedores aún no tiene reglas publicadas en Firebase.', 'warning');
            return false;
        }
        try {
            const payload = {
                rut,
                rutFmt: formatearRut(rut),
                razonSocial: String(doc.razonSocial || '').trim().slice(0, 180),
                correos: (doc.correos || []).slice(0, 25),
                telefonos: (doc.telefonos || []).slice(0, 20),
                contactos: (doc.contactos || []).slice(0, 30),
                descartados: (doc.descartados || []).slice(0, 120),
                actualizadoPor: usuario(),
                updatedAt: fs().serverTimestamp()
            };
            await fs().setDoc(fs().doc(fs().collection(db(), 'Proveedores'), rut), payload, { merge: true });
            const idx = st.docsProveedores.findIndex(x => normalizarRut(x.id || x.rut) === rut);
            if (idx >= 0) st.docsProveedores[idx] = { id: rut, ...payload };
            else st.docsProveedores.push({ id: rut, ...payload });
            return true;
        } catch (e) {
            if (esPermisoDenegado(e)) {
                st.reglasPendientes = true;
                pintar();
                toast('Reglas pendientes', 'Falta publicar las reglas de Proveedores en Firebase para guardar cambios.', 'warning');
            } else {
                toast('No se guardó', String((e && e.message) || e), 'error');
            }
            return false;
        }
    }

    /** Sincroniza silenciosamente en Firestore los datos nuevos descubiertos (estado: 'nuevo') sin pisar nada confirmado. */
    async function sincronizarNuevosEnFondo() {
        if (st.reglasPendientes) return;
        const pendientes = st.lista.filter(p => p.rut && p.cambiosPendientes && (p.correos.length || p.telefonos.length || p.contactos.length));
        for (const p of pendientes.slice(0, 15)) {
            const ok = await guardarProveedorDoc(p.rut, p.doc);
            if (!ok && st.reglasPendientes) break;
            p.cambiosPendientes = false;
            p.persistido = true;
        }
    }

    function recomponer() {
        st.lista = construirDirectorio({ ordenes: st.ordenes, datosCorreo: st.datosCorreo, docsProveedores: st.docsProveedores });
        if (st.selKey && !st.lista.some(x => x.key === st.selKey)) st.selKey = st.lista[0] ? st.lista[0].key : '';
        if (!st.selKey && st.lista.length) st.selKey = st.lista[0].key;
    }

    async function cargarTodo({ refrescarCorreo = false } = {}) {
        st.cargando = true;
        pintar();
        try {
            const [snOC] = await Promise.all([
                fs().getDocs(fs().query(fs().collection(db(), 'Seguimiento_OC'), fs().limit(500))),
                cargarProveedoresFS()
            ]);
            const ocs = [];
            snOC.forEach(d => ocs.push({ id: d.id, ...d.data() }));
            st.ordenes = ocs;
            const B = window.SAR_Bitacora;
            if (B && B.leerDatosCache) {
                const r = await B.leerDatosCache({ forzar: false });
                if (r && r.ok && r.datos) st.datosCorreo = r.datos;
                const verBit = Number(r && r.datos && r.datos.scriptVersion) || 0;
                st.scriptAntiguo = verBit > 0 ? verBit < 3 : !!(r && r.scriptAntiguo);
            }
        } catch (e) {
            toast('Error al cargar proveedores', String((e && e.message) || e), 'error');
        }
        st.cargando = false;
        recomponer();
        pintar();
        sincronizarNuevosEnFondo();

        // Refresco incremental con "actualizar" en segundo plano
        const B = window.SAR_Bitacora;
        if (B && B.actualizarDatosCache && (refrescarCorreo || !st.scriptAntiguo)) {
            st.actualizandoCorreo = true;
            pintarBarraEstado();
            const r2 = await B.actualizarDatosCache();
            st.actualizandoCorreo = false;
            if (r2 && r2.ok && r2.datos) {
                st.datosCorreo = r2.datos;
                const verBit2 = Number(r2 && r2.datos && r2.datos.scriptVersion) || 0;
                st.scriptAntiguo = verBit2 > 0 ? verBit2 < 3 : !!r2.scriptAntiguo;
                recomponer();
                pintar();
                sincronizarNuevosEnFondo();
            } else {
                pintarBarraEstado();
            }
        }
    }

    // ---------------------------------------------------------------
    // Interfaz (docs/IDENTIDAD_VISUAL.md · punto medio, sin emojis)
    // ---------------------------------------------------------------
    const fmtFecha = (iso) => {
        if (!iso) return '—';
        const d = new Date(iso);
        return isNaN(d) ? String(iso) : d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
    };

    function pintarBarraEstado() {
        const el = document.getElementById('prv-act-btn');
        if (!el) return;
        el.disabled = st.actualizandoCorreo;
        el.innerHTML = `<i class="ph-bold ph-arrows-clockwise"></i> ${st.actualizandoCorreo ? 'Actualizando correo…' : 'Actualizar desde correo'}`;
    }

    function coincide(p, q) {
        if (!q) return true;
        const h = norm([
            p.razonSocial, p.rut, p.rutFmt,
            ...p.correos.map(x => x.valor),
            ...p.telefonos.map(x => x.valor),
            ...p.contactos.map(x => `${x.nombre} ${x.cargo} ${x.correo}`),
            ...p.ordenes.map(o => o.numeroOC)
        ].join(' '));
        return h.includes(q);
    }

    function pintar() {
        const r = root(); if (!r) return;
        if (st.cargando && !st.lista.length) {
            r.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando directorio de proveedores…') : '<p class="cierre-hint">Cargando proveedores…</p>';
            return;
        }
        const q = norm(st.texto);
        const totalNuevos = st.lista.filter(p => p.nuevosCount > 0).length;
        const totalCon = st.lista.filter(p => p.tieneContacto).length;
        const totalSin = st.lista.filter(p => !p.tieneContacto).length;
        const filtrada = st.lista.filter(p => {
            if (st.filtro === 'NUEVOS' && !(p.nuevosCount > 0)) return false;
            if (st.filtro === 'CON' && !p.tieneContacto) return false;
            if (st.filtro === 'SIN' && p.tieneContacto) return false;
            return coincide(p, q);
        });
        const sel = filtrada.find(x => x.key === st.selKey) || filtrada[0] || null;
        if (sel && st.selKey !== sel.key) st.selKey = sel.key;

        const chips = [
            ['TODOS', 'Todos', st.lista.length],
            ['NUEVOS', 'Por confirmar', totalNuevos],
            ['CON', 'Con contacto', totalCon],
            ['SIN', 'Sin contacto', totalSin]
        ];

        r.innerHTML = `
        <div class="page-header mb-24">
            <div class="page-title">
                <h1>Proveedores</h1>
                <p>Directorio de contacto armado desde órdenes de compra y correos. Los datos nuevos del correo quedan marcados sin confirmar hasta que los valides.</p>
            </div>
            <div class="page-actions">
                <button type="button" class="btn btn-outline" id="prv-act-btn"${st.actualizandoCorreo ? ' disabled' : ''}><i class="ph-bold ph-arrows-clockwise"></i> ${st.actualizandoCorreo ? 'Actualizando correo…' : 'Actualizar desde correo'}</button>
            </div>
        </div>
        ${st.reglasPendientes ? `<div class="soc-prev soc-prev--warn mb-16" role="status"><div class="soc-prev__head"><span class="soc-dot soc-dot--warn" aria-hidden="true"></span><i class="ph-bold ph-shield-warning" aria-hidden="true"></i><h4>Reglas de Proveedores pendientes de publicación</h4></div><p class="cierre-hint">La colección <code>Proveedores</code> aún no tiene reglas publicadas en Firebase. Puedes consultar los contactos armados desde las OC y correos; para guardar confirmaciones o correcciones, el administrador debe publicar <code>firestore.rules</code>.</p></div>` : ''}
        ${st.scriptAntiguo ? `<div class="soc-prev soc-prev--muted mb-16" role="status"><div class="soc-prev__head"><span class="soc-dot soc-dot--info" aria-hidden="true"></span><i class="ph-bold ph-envelope-simple" aria-hidden="true"></i><h4>Script de correo en versión anterior</h4></div><p class="cierre-hint">Para extraer teléfonos y cargos desde las firmas de los correos, actualiza el script en <b>Bitácora de órdenes → Configurar</b>.</p></div>` : ''}
        <div class="prv-barra">
            <input type="search" id="prv-q" class="form-control" value="${esc(st.texto)}" placeholder="Buscar por razón social, RUT, correo, teléfono, contacto o N° de OC" aria-label="Buscar proveedor">
            <div class="prv-chips" role="group" aria-label="Filtrar proveedores">${chips.map(([k, t, n]) => `<button type="button" class="prv-chip${st.filtro === k ? ' is-on' : ''}" data-pf="${esc(k)}">${esc(t)} <em>${Number(n)}</em></button>`).join('')}</div>
        </div>
        <div class="prv-grid">
            <div class="prv-lista" role="listbox" aria-label="Lista de proveedores">${filtrada.length ? filtrada.map(p => `
                <button type="button" class="prv-row${sel && sel.key === p.key ? ' is-sel' : ''}" data-pk="${esc(p.key)}" aria-selected="${sel && sel.key === p.key ? 'true' : 'false'}">
                    <div class="prv-row__top">
                        <strong>${esc(p.razonSocial)}</strong>
                        ${p.nuevosCount > 0 ? `<span class="prv-pill prv-pill--nuevo"><span class="soc-dot soc-dot--warn" aria-hidden="true"></span>${Number(p.nuevosCount)} por confirmar</span>` : ''}
                    </div>
                    <div class="prv-row__sub"><span>${esc(p.rutFmt)}</span> · <span>${Number(p.ordenes.length)} OC</span>${p.ultimoCorreo ? ` · <span>Últ. correo ${esc(fmtFecha(p.ultimoCorreo.fecha))}</span>` : ''}</div>
                    <div class="prv-row__dato">${p.correos[0] ? esc(p.correos[0].valor) : (p.telefonos[0] ? esc(p.telefonos[0].valor) : '<span class="prv-vacio">Sin datos de contacto</span>')}</div>
                </button>`).join('') : '<p class="cierre-hint" style="padding:16px;">No hay proveedores que coincidan con la búsqueda.</p>'}</div>
            <div class="prv-ficha" id="prv-ficha"></div>
        </div>`;
        const fEl = r.querySelector('#prv-ficha');
        if (fEl) fEl.innerHTML = sel ? fichaHTML(sel) : '<div class="soc-prev soc-prev--muted"><p class="cierre-hint">Selecciona un proveedor para ver sus correos, teléfonos, contactos y órdenes.</p></div>';

        const qi = r.querySelector('#prv-q');
        if (qi) qi.addEventListener('input', () => { const pos = qi.selectionStart; st.texto = qi.value; pintar(); const n = root().querySelector('#prv-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
        r.querySelectorAll('[data-pf]').forEach(b => b.addEventListener('click', () => { st.filtro = b.dataset.pf; pintar(); }));
        r.querySelectorAll('[data-pk]').forEach(b => b.addEventListener('click', () => { st.selKey = b.dataset.pk; pintar(); }));
        const ba = r.querySelector('#prv-act-btn');
        if (ba) ba.addEventListener('click', () => cargarTodo({ refrescarCorreo: true }));
        enlazarFicha(r, sel);
    }

    function itemDatoHTML(tipo, it, idx, editable) {
        const esNuevo = it.estado === 'nuevo';
        const val = tipo === 'contacto' ? (it.correo || it.nombre) : it.valor;
        return `<li class="prv-item${esNuevo ? ' is-nuevo' : ''}">
            <div class="prv-item__main">
                <div class="prv-item__val">${tipo === 'contacto'
                    ? `<strong>${esc(it.nombre || it.correo)}</strong>${it.cargo ? ` <span class="prv-cargo">${esc(it.cargo)}</span>` : ''}${it.correo && it.nombre ? `<small class="prv-subline">${esc(it.correo)}</small>` : ''}${(it.telefonos || []).length ? `<small class="prv-subline">${it.telefonos.map(esc).join(' · ')}</small>` : ''}`
                    : `<strong>${esc(it.valor)}</strong>`}</div>
                <span class="prv-pill ${esNuevo ? 'prv-pill--nuevo' : 'prv-pill--ok'}"><span class="soc-dot ${esNuevo ? 'soc-dot--warn' : 'soc-dot--ok'}" aria-hidden="true"></span>${esNuevo ? 'Nuevo, sin confirmar' : 'Confirmado'}</span>
            </div>
            <div class="prv-item__meta">
                <span>${esc(it.origen === 'manual' ? 'Ingresado a mano' : (it.origen || 'Correo'))}${it.fecha ? ' · ' + esc(fmtFecha(it.fecha)) : ''}</span>
                ${editable ? `<span class="prv-item__acc">
                    ${esNuevo ? `<button type="button" class="btn btn-primary btn-sm" data-prv-act="confirmar" data-prv-tipo="${esc(tipo)}" data-prv-val="${esc(val)}">Confirmar</button>` : ''}
                    ${tipo !== 'contacto' ? `<button type="button" class="btn btn-outline btn-sm" data-prv-act="corregir" data-prv-tipo="${esc(tipo)}" data-prv-val="${esc(val)}">Corregir</button>` : ''}
                    <button type="button" class="btn btn-outline btn-sm" data-prv-act="descartar" data-prv-tipo="${esc(tipo)}" data-prv-val="${esc(val)}">Descartar</button>
                </span>` : ''}
            </div>
        </li>`;
    }

    function fichaHTML(p) {
        const editable = !!(p.rut && !st.reglasPendientes);
        return `<section class="soc-prev prv-card" aria-label="Ficha de proveedor">
            <div class="prv-card__head">
                <div>
                    <h2>${esc(p.razonSocial)}</h2>
                    <p class="prv-card__rut">RUT ${esc(p.rutFmt)}${!p.rut ? ' · <span class="cierre-hint">Asigna RUT en la OC para persistir cambios</span>' : ''}</p>
                </div>
                ${p.ultimoCorreo ? `<div class="prv-ult"><small>Último correo: ${esc(fmtFecha(p.ultimoCorreo.fecha))}</small>${p.ultimoCorreo.gmailUrl ? `<a class="soc-prev__gm" target="_blank" rel="noopener" href="${esc(p.ultimoCorreo.gmailUrl)}">Abrir en Gmail</a>` : ''}</div>` : ''}
            </div>

            <div class="prv-sec">
                <div class="prv-sec__h"><h3><i class="ph-bold ph-envelope-simple" aria-hidden="true"></i> Correos (${Number(p.correos.length)})</h3>${editable ? '<button type="button" class="btn btn-outline btn-sm" data-prv-add="correo">+ Agregar</button>' : ''}</div>
                ${p.correos.length ? `<ul class="prv-ul">${p.correos.map((x, i) => itemDatoHTML('correo', x, i, editable)).join('')}</ul>` : '<p class="cierre-hint">Sin correos registrados.</p>'}
            </div>

            <div class="prv-sec">
                <div class="prv-sec__h"><h3><i class="ph-bold ph-phone" aria-hidden="true"></i> Teléfonos (${Number(p.telefonos.length)})</h3>${editable ? '<button type="button" class="btn btn-outline btn-sm" data-prv-add="telefono">+ Agregar</button>' : ''}</div>
                ${p.telefonos.length ? `<ul class="prv-ul">${p.telefonos.map((x, i) => itemDatoHTML('telefono', x, i, editable)).join('')}</ul>` : '<p class="cierre-hint">Sin teléfonos registrados.</p>'}
            </div>

            <div class="prv-sec">
                <div class="prv-sec__h"><h3><i class="ph-bold ph-user-circle" aria-hidden="true"></i> Contactos (${Number(p.contactos.length)})</h3>${editable ? '<button type="button" class="btn btn-outline btn-sm" data-prv-add="contacto">+ Agregar</button>' : ''}</div>
                ${p.contactos.length ? `<ul class="prv-ul">${p.contactos.map((x, i) => itemDatoHTML('contacto', x, i, editable)).join('')}</ul>` : '<p class="cierre-hint">Sin contactos identificados todavía.</p>'}
            </div>

            <div class="prv-sec">
                <div class="prv-sec__h"><h3><i class="ph-bold ph-clipboard-text" aria-hidden="true"></i> Órdenes de compra (${Number(p.ordenes.length)})</h3></div>
                ${p.ordenes.length ? `<ul class="prv-ocs">${p.ordenes.slice(0, 20).map(o => `<li><button type="button" class="prv-oc-btn" data-prv-oc="${esc(o.id)}"><strong>${esc(o.numeroOC)}</strong><span>${esc(fmtFecha(o.emitida))}${o.descripcion ? ' · ' + esc(o.descripcion.slice(0, 70)) : ''}</span></button></li>`).join('')}</ul>` : '<p class="cierre-hint">Sin órdenes asociadas.</p>'}
            </div>
        </section>`;
    }

    function pedirDatoModal(titulo, campos, onOk) {
        const o = document.createElement('div');
        o.className = 'cierre-overlay';
        o.setAttribute('role', 'dialog');
        o.setAttribute('aria-modal', 'true');
        o.innerHTML = `<div class="cierre-box"><h3>${esc(titulo)}</h3>
            ${campos.map(c => `<label>${esc(c.label)}<input type="${esc(c.tipo || 'text')}" id="${esc(c.id)}" value="${esc(c.valor || '')}" placeholder="${esc(c.placeholder || '')}"></label>`).join('')}
            <div class="cierre-acciones"><button type="button" class="btn btn-outline" data-m-no>Cancelar</button><button type="button" class="btn btn-primary" data-m-ok>Guardar</button></div></div>`;
        document.body.appendChild(o);
        const cerrar = () => { document.removeEventListener('keydown', onK); o.remove(); };
        const onK = (e) => { if (e.key === 'Escape') cerrar(); };
        document.addEventListener('keydown', onK);
        o.querySelector('[data-m-no]').addEventListener('click', cerrar);
        o.querySelector('[data-m-ok]').addEventListener('click', async () => {
            const vals = {};
            campos.forEach(c => { vals[c.id] = (o.querySelector('#' + c.id).value || '').trim(); });
            const ok = await onOk(vals);
            if (ok !== false) cerrar();
        });
        const first = o.querySelector('input');
        if (first) first.focus();
    }

    function enlazarFicha(r, p) {
        if (!p) return;
        r.querySelectorAll('[data-prv-oc]').forEach(b => b.addEventListener('click', () => {
            const id = b.dataset.prvOc;
            const m = document.querySelector('.menu-item[data-target="view-seguimiento-oc"]');
            if (m) m.click();
            if (window.SAR_SeguimientoOC && window.SAR_SeguimientoOC.abrirCuando && id) window.SAR_SeguimientoOC.abrirCuando(id);
        }));
        r.querySelectorAll('[data-prv-act]').forEach(b => b.addEventListener('click', async () => {
            const accion = b.dataset.prvAct, tipo = b.dataset.prvTipo, valor = b.dataset.prvVal;
            if (accion === 'corregir') {
                pedirDatoModal(tipo === 'correo' ? 'Corregir correo' : 'Corregir teléfono', [
                    { id: 'prv-nv', label: tipo === 'correo' ? 'Correo corregido' : 'Teléfono corregido', tipo: tipo === 'correo' ? 'email' : 'tel', valor }
                ], async ({ 'prv-nv': nuevoValor }) => {
                    if (!nuevoValor) { toast('Falta el dato', 'Ingresa el valor corregido.', 'warning'); return false; }
                    const upd = aplicarAccionItem(p.doc, { tipo, valor, accion: 'corregir', nuevoValor, usuario: usuario() });
                    const ok = await guardarProveedorDoc(p.rut, upd);
                    if (ok) { recomponer(); pintar(); toast('Guardado', 'Dato corregido y confirmado.', 'success'); }
                });
                return;
            }
            const upd = aplicarAccionItem(p.doc, { tipo, valor, accion, usuario: usuario() });
            const ok = await guardarProveedorDoc(p.rut, upd);
            if (ok) {
                recomponer();
                pintar();
                toast(accion === 'confirmar' ? 'Confirmado' : 'Descartado', accion === 'confirmar' ? 'El dato quedó confirmado.' : 'Descartado: no volverá a aparecer desde el correo.', 'success');
            }
        }));
        r.querySelectorAll('[data-prv-add]').forEach(b => b.addEventListener('click', () => {
            const tipo = b.dataset.prvAdd;
            if (tipo === 'contacto') {
                pedirDatoModal('Agregar contacto', [
                    { id: 'c-nom', label: 'Nombre', placeholder: 'Nombre del ejecutivo o área' },
                    { id: 'c-car', label: 'Cargo (opcional)', placeholder: 'Ej.: Ejecutiva de Ventas' },
                    { id: 'c-cor', label: 'Correo', tipo: 'email', placeholder: 'contacto@proveedor.cl' },
                    { id: 'c-tel', label: 'Teléfono (opcional)', tipo: 'tel', placeholder: '+56 9 1234 5678' }
                ], async (v) => {
                    if (!v['c-nom'] && !v['c-cor']) { toast('Faltan datos', 'Ingresa al menos nombre o correo.', 'warning'); return false; }
                    const upd = aplicarAccionItem(p.doc, { tipo: 'contacto', accion: 'agregar', nombre: v['c-nom'], cargo: v['c-car'], correo: v['c-cor'], telefono: v['c-tel'], usuario: usuario() });
                    const ok = await guardarProveedorDoc(p.rut, upd);
                    if (ok) { recomponer(); pintar(); toast('Contacto agregado', 'Quedó guardado como confirmado.', 'success'); }
                });
                return;
            }
            pedirDatoModal(tipo === 'correo' ? 'Agregar correo' : 'Agregar teléfono', [
                { id: 'c-val', label: tipo === 'correo' ? 'Correo electrónico' : 'Teléfono chileno', tipo: tipo === 'correo' ? 'email' : 'tel', placeholder: tipo === 'correo' ? 'ventas@proveedor.cl' : '+56 9 1234 5678' }
            ], async (v) => {
                if (!v['c-val']) { toast('Falta el dato', 'Ingresa un valor válido.', 'warning'); return false; }
                const upd = aplicarAccionItem(p.doc, { tipo, accion: 'agregar', valor: v['c-val'], usuario: usuario() });
                const ok = await guardarProveedorDoc(p.rut, upd);
                if (ok) { recomponer(); pintar(); toast('Guardado', 'Quedó confirmado en la ficha del proveedor.', 'success'); }
            });
        }));
    }

    /** Navega a la vista Proveedores y selecciona directamente la ficha por RUT o nombre. */
    function abrirProveedor(rutONombre) {
        const rut = normalizarRut(rutONombre);
        st.selKey = rut || ('sin-rut:' + norm(rutONombre));
        st.filtro = 'TODOS';
        st.texto = '';
        const sec = document.getElementById('view-proveedores');
        const yaActiva = !!(sec && sec.classList.contains('active'));
        const m = document.querySelector('.menu-item[data-target="view-proveedores"]');
        if (!yaActiva && m) { m.click(); return; }
        if (!yaActiva) window.location.hash = 'view-proveedores';
        if (st.lista.some(x => x.key === st.selKey)) pintar();
        else abrir();
    }

    /** Bloque compacto de contacto del proveedor dentro de la ficha de una OC en seguimiento-oc.js. */
    async function pintarBloqueOC(el, oc) {
        if (!el || !oc) return;
        const rut = normalizarRut(oc.rutProveedor);
        const key = rut || ('sin-rut:' + norm(oc.proveedor || ''));
        if (!rut && !oc.proveedor) { el.innerHTML = ''; return; }

        let docGuardado = null;
        if (rut && fs() && db()) {
            try {
                const sn = await fs().getDoc(fs().doc(fs().collection(db(), 'Proveedores'), rut));
                if (sn.exists()) docGuardado = { id: sn.id, ...sn.data() };
            } catch (e) { /* si las reglas aún no están publicadas, sigue con datos de OC y correo */ }
        }
        let datosCorreo = st.datosCorreo;
        if (!datosCorreo && window.SAR_Bitacora && window.SAR_Bitacora.leerDatosCache) {
            const r = await window.SAR_Bitacora.leerDatosCache({ forzar: false });
            if (r && r.ok && r.datos) datosCorreo = r.datos;
        }
        const dir = construirDirectorio({ ordenes: [oc], datosCorreo, docsProveedores: docGuardado ? [docGuardado] : [] });
        const p = dir.find(x => x.key === key) || dir[0] || null;
        if (!p) { el.innerHTML = ''; return; }

        const cors = p.correos.slice(0, 3), tels = p.telefonos.slice(0, 3), conts = p.contactos.slice(0, 2);
        el.innerHTML = `<div class="soc-prev soc-prov-oc" aria-label="Contacto del proveedor">
            <div class="soc-prev__head">
                <span class="soc-dot ${p.tieneContacto ? 'soc-dot--ok' : ''}" aria-hidden="true"></span>
                <i class="ph-bold ph-address-book" aria-hidden="true"></i>
                <h4>Contacto del proveedor</h4>
                <button type="button" class="btn btn-outline btn-sm soc-prov-oc__btn" data-ir-prov="${esc(p.rut || p.razonSocial)}">Ver ficha del proveedor</button>
            </div>
            <div class="soc-prov-oc__body">
                <div><strong>${esc(p.razonSocial)}</strong>${p.rut ? ` <span class="soc-prev__chip">RUT ${esc(p.rutFmt)}</span>` : ''}${p.nuevosCount > 0 ? ` <span class="prv-pill prv-pill--nuevo">${Number(p.nuevosCount)} por confirmar</span>` : ''}</div>
                ${p.tieneContacto ? `<div class="soc-prov-oc__datos">
                    ${cors.map(c => `<span class="soc-prev__adj"><i class="ph-bold ph-envelope-simple" aria-hidden="true"></i> ${esc(c.valor)}${c.estado === 'nuevo' ? ' <em>(nuevo)</em>' : ''}</span>`).join('')}
                    ${tels.map(t => `<span class="soc-prev__adj"><i class="ph-bold ph-phone" aria-hidden="true"></i> ${esc(t.valor)}${t.estado === 'nuevo' ? ' <em>(nuevo)</em>' : ''}</span>`).join('')}
                    ${conts.map(c => `<span class="soc-prev__adj"><i class="ph-bold ph-user" aria-hidden="true"></i> ${esc(c.nombre || c.correo)}${c.cargo ? ' · ' + esc(c.cargo) : ''}</span>`).join('')}
                </div>` : '<p class="cierre-hint">Sin correos ni teléfonos detectados aún para este proveedor.</p>'}
            </div>
        </div>`;
        const b = el.querySelector('[data-ir-prov]');
        if (b) b.addEventListener('click', () => abrirProveedor(b.dataset.irProv));
    }

    function abrir() { cargarTodo({ refrescarCorreo: false }); }

    window.SAR_Proveedores = {
        abrir, abrirProveedor, pintarBloqueOC,
        normalizarRut, formatearRut, claveDescartado,
        fusionarDatosProveedor, aplicarAccionItem, construirDirectorio
    };
    if (typeof module !== 'undefined') module.exports = window.SAR_Proveedores;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
