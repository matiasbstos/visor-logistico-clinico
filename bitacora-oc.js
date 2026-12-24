/* ==========================================================================
   Bitácora de órdenes de compra (v21.360) — estilo "casos/tickets".
   Un script de Apps Script, instalado con la cuenta compras.sar@cormumel.cl, revisa el correo
   automáticamente cada 15 minutos (solo lo nuevo desde la última revisión con margen de 1 día,
   más una pasada completa de 10 días cada madrugada), agrupa los correos por N° de orden
   (1298355-NNN-XX26), extrae contactos externos de proveedores (sin guardar cuerpos) y los
   clasifica (OC, despacho, guía, factura, reclamo, recepción conforme…). Esta vista los cruza
   con Seguimiento_OC (pedido / recibido) y arma un caso por orden: estado, faltante, último
   movimiento y línea de tiempo.
   Configuración (URL + token del script) en Contadores/config-bitacora (sin reglas nuevas).
   ========================================================================== */
(function (window, document) {
    'use strict';
    const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => Number(v) || 0;
    const root = () => document.getElementById('bit-root');
    const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
    const CUENTA = 'compras.sar@cormumel.cl';
    const DIAS_SIN_GESTION = 7;

    /** Clave única de una orden: "1298355-936-CM26" (acepta 1298-355-936-CM26, con espacios, etc.). */
    function claveOC(t) {
        const m = /(\d{4})\s?-?\s?(\d{3})\s?-\s?(\d{1,5})\s?-\s?([A-Za-z]{1,3}\d{2})/.exec(String(t || ''));
        return m ? `${m[1]}${m[2]}-${parseInt(m[3], 10)}-${m[4].toUpperCase()}` : '';
    }
    const TIPOS = { CM: 'Convenio Marco', AG: 'Compra Ágil', SE: 'Sin emisión automática', CC: 'Compra Coordinada', MC: 'Microcompra', R1: 'Menor a 3 UTM', CA: 'Sin resolución', D1: 'Trato directo', C1: 'Trato directo', F3: 'Trato directo', G1: 'Trato directo', FG: 'Trato directo', TL: 'Tienda de libros' };
    const tipoDe = (k) => { const m = /-([A-Z]{1,3})\d{2}$/.exec(k || ''); return m ? (TIPOS[m[1]] || m[1]) : ''; };

    const CLASES = {
        oc_enviada: ['ph-file-text', 'Orden / aceptación'], despacho: ['ph-truck', 'Despacho'], guia: ['ph-receipt', 'Guía de despacho'], factura: ['ph-invoice', 'Factura'],
        recepcion_conforme: ['ph-seal-check', 'Recepción conforme'], reclamo: ['ph-warning', 'Reclamo / atraso'], otro: ['ph-envelope-simple', 'Correo']
    };
    const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const digs = (t) => (String(t || '').match(/\d{1,6}/g) || []).map(x => String(parseInt(x, 10)));
    const GENERICAS = new Set(['cesfam', 'cecosf', 'posta', 'comunal', 'salud', 'rural', 'centro', 'familiar', 'sapu', 'sar', 'dir', 'direccion', 'departamento', 'depto', 'municipal', 'corporacion', 'melipilla']);
    const ETIQ_ENT = { ENTREGADO: 'Entregado completo', PARCIAL: 'Entrega parcial', EN_STOCK: 'En bodega, por entregar', RECIBIDO: 'Recibido, sin ingresar', SIN_RECIBIR: 'Aún no llega' };
    const ESTADOS = {
        DISCREPANCIA: { n: 0, cls: 'bit-e-disc', txt: 'Discrepancia', ico: 'ph-warning-octagon' }, SIN_GESTION: { n: 1, cls: 'bit-e-sin', txt: 'Sin gestión', ico: 'ph-clock' }, PARCIAL: { n: 2, cls: 'bit-e-par', txt: 'Parcial', ico: 'ph-chart-pie-slice' },
        GESTION: { n: 3, cls: 'bit-e-ges', txt: 'En gestión', ico: 'ph-chat-circle' }, COMPLETA: { n: 4, cls: 'bit-e-ok', txt: 'Completa', ico: 'ph-check-circle' }, CERRADA: { n: 5, cls: 'bit-e-cer', txt: 'Cerrada', ico: 'ph-lock-simple' }, SOLO_CORREO: { n: 2, cls: 'bit-e-cor', txt: 'Solo en correo', ico: 'ph-envelope-simple', tip: 'Aparece en el correo pero no está ingresada en el Visor' }
    };

    /** Lógica pura: orden del Visor (o null) + correos → caso con estado, faltante y alertas. */
    function calcularCaso(oc, eventos, ahora) {
        ahora = ahora || Date.now();
        const ev = (eventos || []).slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
        const SO = window.SAR_SeguimientoOC;
        const lin = oc && SO && SO.pendientesDe ? SO.pendientesDe(oc) : [];
        const pedido = lin.reduce((t, x) => t + x.pedido, 0), recibido = lin.reduce((t, x) => t + Math.min(x.pedido, x.recibido), 0), falta = Math.max(0, pedido - recibido);
        const dias = (iso) => iso ? Math.floor((ahora - new Date(iso).getTime()) / 86400000) : null;
        const ultimo = ev[0] || null, diasSin = ultimo ? dias(ultimo.fecha) : (oc && oc.creadoEn && oc.creadoEn.toMillis ? Math.floor((ahora - oc.creadoEn.toMillis()) / 86400000) : null);
        const conformes = ev.filter(e => e.clase === 'recepcion_conforme' && e.dir === 'ENVIADO'), ultimaConf = conformes[0] || null;
        const despachos = ev.filter(e => e.clase === 'guia' || e.clase === 'despacho').length;
        const alertas = [];
        const centros = oc && SO && SO.estadoEntregas ? SO.estadoEntregas(oc) : [];
        const otros = centros.filter(x => x.centro !== 'SAR' && (x.entregable > 0 || x.recibido > x.entregado));
        otros.forEach(x => alertas.push(`Para ${x.centro}${x.memo ? ' (memo ' + x.memo + ')' : ''}: ${x.recibido} u. recibidas, ${x.entregado} entregadas${x.entregable > 0 ? ' y ' + x.entregable + ' u. en bodega esperando entrega a ese centro' : ''}. No son stock del SAR.`));
        let estado;
        if (!oc) estado = 'SOLO_CORREO';
        else if (oc.cerrada) estado = 'CERRADA';
        else if (ultimaConf && ultimaConf.declara === 'TOTAL' && falta > 0) { estado = 'DISCREPANCIA'; alertas.push(`El correo de recepción conforme del ${fecha(ultimaConf.fecha)} dice TOTAL, pero en el Visor faltan ${falta} u. por recibir.`); }
        else if (ultimaConf && ultimaConf.declara === 'PARCIAL' && falta === 0 && pedido > 0) { estado = 'DISCREPANCIA'; alertas.push(`El correo de recepción conforme del ${fecha(ultimaConf.fecha)} dice PARCIAL, pero el Visor ya tiene todo recibido: revisa si faltó informar la recepción total.`); }
        else if (pedido > 0 && falta === 0) { estado = 'COMPLETA'; if (!ultimaConf) alertas.push('Está todo recibido, pero no hay correo de recepción conforme enviado.'); }
        else if (recibido > 0) estado = 'PARCIAL';
        else if (!ev.length || (diasSin != null && diasSin > DIAS_SIN_GESTION)) estado = 'SIN_GESTION';
        else estado = 'GESTION';
        if (estado === 'PARCIAL' && diasSin != null && diasSin > DIAS_SIN_GESTION) alertas.push(`Faltan ${falta} u. y no hay movimientos hace ${diasSin} días.`);
        if (estado === 'SIN_GESTION' && !ev.length) alertas.push('No hay ningún correo asociado a esta orden.');
        if (despachos > 1) alertas.push(`El proveedor la despachó en ${despachos} envíos (guías/despachos): el pedido llegó fragmentado.`);
        return { estado, otros: otros.reduce((t, x) => t + Math.max(x.entregable, x.recibido - x.entregado, 0), 0), centros, pedido, recibido, falta, ultimo, diasSin, conformes: conformes.length, ultimaConf, despachos, alertas, eventos: ev, productos: lin.filter(x => x.pendiente > 0) };
    }
    function fecha(iso) { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
    function fechaHora(iso) { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    const hace = (d) => d == null ? 'sin datos' : d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`;

    // ---------------------------------------------------------------
    // Datos
    // ---------------------------------------------------------------
    let verMas = false, cfg = { url: '', token: '' }, ordenes = [], correos = null, casos = [], filtro = 'TODOS', texto = '', abierto = null, cargando = false, error = '', scriptAntiguo = false, scriptVersionLeida = 0;
    const SCRIPT_VERSION_ACTUAL = 7;   /* v21.381: sube con cada cambio del código de Google; así el Visor avisa si falta pegar el nuevo */
    const SCRIPT_VERSION_MIN_ACTUALIZAR = 3;   /* v3+ soporta acción incremental actualizar y contactos */
    const marcarVersionScript = (res) => { if (res && res.ok) { scriptVersionLeida = Number(res.scriptVersion) || 0; scriptAntiguo = !(scriptVersionLeida >= SCRIPT_VERSION_ACTUAL); } return res; };
    const refCfg = () => fs().doc(fs().collection(db(), 'Contadores'), 'config-bitacora');
    async function cargarCfg() { try { const s = await (window.SAR_PerfilRol ? window.SAR_PerfilRol.leerDoc(fs(), db(), refCfg()) : fs().getDoc(refCfg())); cfg = s.exists() ? { url: s.data().url || '', token: s.data().token || '' } : { url: '', token: '' }; } catch (e) { /* sin config */ } }
    async function cargarOrdenes() { const sn = await fs().getDocs(fs().query(fs().collection(db(), 'Seguimiento_OC'), fs().limit(500))); ordenes = []; sn.forEach(d => ordenes.push({ id: d.id, ...d.data() })); }
    async function llamar(accion, extra) {
        if (!cfg.url || !cfg.token) throw new Error('Falta configurar el script de la bitácora.');
        const r = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...(extra || {}), token: cfg.token, accion }) });
        const j = await r.json(); if (!j || !j.ok) throw new Error((j && j.error) === 'token' ? 'El token no coincide con el del script.' : ((j && j.error) || 'El script no respondió bien.'));
        return j;
    }
    function armarCasos() {
        const porClave = new Map(); ordenes.forEach(o => { const k = claveOC(o.numeroOC); if (k) porClave.set(k, o); });
        const conocidos = [...new Set(ordenes.flatMap(o => (o.columnas || []).map(c => c.centro)).filter(x => x && x !== 'SAR'))].map(n => ({ n, t: norm(n).split(' ').filter(w => w.length >= 4 && !GENERICAS.has(w)) })).filter(x => x.t.length);
        const cor = (correos && correos.ocs) || {}, sueltos = (correos && correos.sueltos) || [], claves = new Set([...porClave.keys(), ...Object.keys(cor)]);
        casos = [...claves].map(k => {
            const oc = porClave.get(k) || null; let evs = ((cor[k] && cor[k].eventos) || []).map(e => ({ ...e }));
            if (oc) {
                const memos = new Set((oc.columnas || []).flatMap(c => digs(c.memo))), cdps = new Set((oc.columnas || []).flatMap(c => digs(c.cdp))), ya = new Set(evs.map(e => e.id));
                sueltos.forEach(e => { if (ya.has(e.id)) return; const r = e.refs || {}, m = (r.memo || []).find(x => memos.has(String(parseInt(x, 10)))), c = (r.cdp || []).concat(r.sdc || []).find(x => cdps.has(String(parseInt(x, 10)))); if (m || c) evs.push({ ...e, vinculo: m ? 'memo ' + m : 'CDP/SDC ' + c }); });
            }
            evs.forEach(e => { const tx = norm([e.asunto, e.resumen, e.para, e.cc, e.de, (e.adjuntos || []).join(' ')].join(' ')); const m = conocidos.filter(x => x.t.some(w => tx.includes(w))).map(x => x.n); if (m.length) e.centros = m; else delete e.centros; });
            const c = calcularCaso(oc, evs); const an = analizar({ ...c, oc, clave: k }); return { clave: k, oc, ...c, ...an };
        });
        casos.sort((a, b) => ESTADOS[a.estado].n - ESTADOS[b.estado].n || b.falta - a.falta || String(b.ultimo ? b.ultimo.fecha : '').localeCompare(String(a.ultimo ? a.ultimo.fecha : '')));
    }

    // ---------------------------------------------------------------
    // Interfaz
    // ---------------------------------------------------------------
    // Filtros por característica (no por estado): conformes enviadas, falta la conforme, compra compartida entre centros
    const FILTROS = {
        OTROS: (c) => c.otros > 0,
        COMPARTIDA: (c) => !!c.dividida,
        CONFORME: (c) => c.conformes > 0,
        SINCONF: (c) => c.conformes === 0 && ((c.pedido > 0 && c.falta === 0) || (c.eventos || []).some(e => e.clase === 'guia' || e.clase === 'despacho'))
    };
    function pintar() {
        const r = root(); if (!r) return;
        const conteo = (e) => casos.filter(c => c.estado === e).length;
        const q = texto.trim().toLowerCase();
        const lista = casos.filter(c => (filtro === 'TODOS' || (FILTROS[filtro] ? FILTROS[filtro](c) : c.estado === filtro)) && (!q || c.clave.toLowerCase().includes(q) || String((c.oc && c.oc.proveedor) || '').toLowerCase().includes(q)));
        const chips = [['TODOS', 'Todas', casos.length], ['DISCREPANCIA', 'Discrepancia', conteo('DISCREPANCIA')], ['SIN_GESTION', 'Sin gestión', conteo('SIN_GESTION')], ['PARCIAL', 'Parciales', conteo('PARCIAL')], ['GESTION', 'En gestión', conteo('GESTION')], ['OTROS', 'Para otros centros', casos.filter(FILTROS.OTROS).length], ['COMPARTIDA', 'Compra compartida', casos.filter(FILTROS.COMPARTIDA).length], ['CONFORME', 'Con conforme', casos.filter(FILTROS.CONFORME).length], ['SINCONF', 'Falta conforme', casos.filter(FILTROS.SINCONF).length], ['COMPLETA', 'Completas', conteo('COMPLETA')], ['SOLO_CORREO', 'Solo en correo', conteo('SOLO_CORREO')]];
        r.innerHTML = `
        <div class="page-header mb-24"><div class="page-title"><h2>Bitácora de órdenes</h2>
            <p>Cada orden como un caso: qué falta, qué se ha gestionado por correo y desde cuándo. ${correos && correos.ultima ? 'Última revisión del correo: <b>' + esc(fechaHora(correos.ultima)) + '</b> (revisión automática cada 15 min).' : ''}</p></div>
            <div class="page-actions"><button type="button" class="btn btn-outline" id="bit-cfg" data-solo-admin><i class="ph-bold ph-gear"></i> Configurar</button><button type="button" class="btn btn-primary" id="bit-act"${cargando ? ' disabled' : ''}><i class="ph-bold ph-arrows-clockwise"></i> ${cargando ? 'Revisando…' : 'Revisar el correo ahora'}</button></div></div>
        ${error ? `<div class="bit-aviso" role="alert">${esc(error)}</div>` : ''}
        ${scriptAntiguo ? '<div class="bit-aviso">El script de correo está en una versión anterior: un administrador debe abrir «Configurar» y copiar el código nuevo para activar la revisión automática cada 15 min y los contactos de proveedores.</div>' : ''}
        ${correos && correos.completo === false ? '<div class="bit-aviso">La primera revisión del correo todavía está en curso (es larga): se completa sola en las próximas pasadas automáticas cada 15 min, o aprieta "Revisar el correo ahora" otra vez.</div>' : ''}
        ${!correos && !error ? '<div class="bit-aviso">Aún no hay datos del correo. Un administrador lo conecta en «Configurar». Mientras tanto se muestran las órdenes del Visor.</div>' : ''}
        <div class="bit-barra bit-barra-q"><input type="search" id="bit-q" class="form-control" placeholder="Buscar por N° de orden o proveedor" value="${esc(texto)}" aria-label="Buscar orden"></div>
        <div class="bit-chips" role="group" aria-label="Filtrar por estado">${chips.map(c => `<button type="button" class="bit-chip${filtro === c[0] ? ' on' : ''}" data-f="${c[0]}">${c[1]} <em>${c[2]}</em></button>`).join('')}</div>
        <p class="bit-ley">Sin gestión = sin correos o más de ${DIAS_SIN_GESTION} días sin movimiento. Discrepancia = la recepción conforme enviada no coincide con lo que el Visor tiene recibido.</p>
        <div class="bit-doble"><div class="bit-lista">${lista.length ? lista.map(c => { const e = ESTADOS[c.estado], pct = c.pedido ? Math.round(c.recibido * 100 / c.pedido) : 0; return `
          <button type="button" class="bit-fila" data-k="${esc(c.clave)}">
            <span class="bit-f1"><strong>${esc(c.clave)}</strong><small>${esc(tipoDe(c.clave))}${c.oc && c.oc.proveedor ? ' · ' + esc(c.oc.proveedor) : ''}</small></span>
            <span class="bit-f2"><span class="bit-est ${e.cls}" ${e.tip ? 'title="' + esc(e.tip) + '"' : ''}><i class="ph-bold ${e.ico}"></i> ${e.txt}</span></span>
            <span class="bit-f3">${c.pedido ? `<span class="bit-barra-av" aria-hidden="true"><i style="width:${pct}%"></i></span><small>${c.recibido}/${c.pedido} u. · ${c.falta ? 'faltan ' + c.falta : 'completo'}</small>` : `<small>Etapa: ${esc(c.etapaActual)}</small>${c.dividida ? '<small class="bit-avf">Posible compra compartida</small>' : ''}`}</span>
            <span class="bit-f4"><small>${c.ultimo ? esc(hace(c.diasSin)) + ' · ' + esc((CLASES[c.ultimo.clase] || CLASES.otro)[1]) : 'Sin correos todavía'}</small>${c.alertas.length ? `<small class="bit-avf"><i class="ph-bold ph-warning-circle"></i> ${c.alertas.length} alerta${c.alertas.length > 1 ? 's' : ''}</small>` : ''}</span></button>`; }).join('') : '<p class="act-hint" style="padding:16px;">No hay órdenes en este filtro.</p>'}</div>
        <div id="bit-panel"></div></div>`;
        r.querySelectorAll('.bit-chip').forEach(b => b.addEventListener('click', () => { filtro = b.dataset.f; pintar(); }));
        const qi = r.querySelector('#bit-q'); if (qi) qi.addEventListener('input', () => { texto = qi.value; const pos = qi.selectionStart; pintar(); const n = root().querySelector('#bit-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
        r.querySelectorAll('.bit-fila').forEach(b => b.addEventListener('click', () => { window.__bitOrigen = b; abierto = b.dataset.k; vistaCron = false; panel(); }));
        r.querySelector('#bit-cfg').addEventListener('click', configurar);
        r.querySelector('#bit-act').addEventListener('click', () => actualizar(true));
        if (abierto && !document.querySelector('.bit-full')) panel();
    }
    // ---------------------------------------------------------------
    // Análisis profundo: etapas, concordancias y discrepancias
    // ---------------------------------------------------------------
    const ETAPAS = [
        { id: 'orden', t: 'Orden', ico: 'ph-file-text' }, { id: 'despacho', t: 'Despacho y guías', ico: 'ph-truck' }, { id: 'recepcion', t: 'Recepción en bodega', ico: 'ph-package' },
        { id: 'conforme', t: 'Recepción conforme', ico: 'ph-seal-check' }, { id: 'factura', t: 'Factura', ico: 'ph-invoice' }, { id: 'distribucion', t: 'Distribución a centros', ico: 'ph-share-network' }
    ];
    const ETAPA_DE = { oc_enviada: 'orden', despacho: 'despacho', guia: 'despacho', recepcion_conforme: 'conforme', factura: 'factura', reclamo: 'consultas', otro: 'consultas' };
    const etapaDeEv = (ev) => ETAPA_DE[ev.clase] || 'consultas';
    const RE_DIVIDE = /distribu|reparti|dividi|divisi[oó]n|entre (los )?centros|para (los )?centros|cada centro|destino|corresponde(n)? a/i;

    /** Etapas del ciclo de vida + hallazgos (concordancias / discrepancias). Puro: usa solo el caso ya calculado. */
    function analizar(c) {
        const ev = c.eventos || [], oc = c.oc, ahora = Date.now();
        const asc = ev.slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        const de = (cl) => asc.filter(e => cl.includes(e.clase));
        const primera = (arr) => arr[0] ? arr[0].fecha : null, ultima = (arr) => arr.length ? arr[arr.length - 1].fecha : null;
        const guias = de(['guia', 'despacho']), conformes = de(['recepcion_conforme']).filter(e => e.dir === 'ENVIADO'), facturas = de(['factura']), ordenes = de(['oc_enviada']);
        const memosCorreo = [...new Set(ev.flatMap(e => ((e.refs && e.refs.memo) || []).map(x => String(parseInt(x, 10)))))];
        const memosVisor = oc ? [...new Set((oc.columnas || []).flatMap(x => digs(x.memo)))] : [];
        const centrosCorreo = [...new Set(ev.flatMap(e => e.centros || []))];
        const centrosVisor = oc ? [...new Set((oc.columnas || []).map(x => x.centro).filter(x => x && x !== 'SAR'))] : [];
        const textoDivide = ev.filter(e => RE_DIVIDE.test([e.asunto, e.resumen].join(' ')));
        const dividida = memosCorreo.length > 1 || centrosCorreo.length > 0 || centrosVisor.length > 0 || textoDivide.length > 0;
        const dias = (iso) => iso ? Math.floor((ahora - new Date(iso).getTime()) / 86400000) : null;

        // ---- etapas
        const et = {};
        et.orden = { estado: ordenes.length || ev.length || oc ? 'hecho' : 'nd', fecha: primera(ordenes) || primera(asc), det: ordenes.length ? `${ordenes.length} correo${ordenes.length > 1 ? 's' : ''} de la orden` : (oc ? 'Registrada en el Visor' : 'Inferida de los correos') };
        et.despacho = { estado: guias.length ? 'hecho' : (c.estado === 'COMPLETA' ? 'nd' : 'pend'), fecha: primera(guias), det: guias.length ? `${guias.length} guía${guias.length > 1 ? 's' : ''}/despacho${guias.length > 1 ? 's' : ''}${guias.length > 1 ? ' · llegó fragmentado' : ''}` : 'Sin guía ni aviso de despacho' };
        if (oc && c.pedido) et.recepcion = { estado: c.falta === 0 ? 'hecho' : (c.recibido > 0 ? 'curso' : 'pend'), fecha: null, det: `${c.recibido}/${c.pedido} u. recibidas${c.falta ? ' · faltan ' + c.falta : ''}` };
        else et.recepcion = { estado: 'nd', fecha: null, det: oc ? 'Sin líneas del SAR' : 'No está cargada en el Visor' };
        et.conforme = { estado: conformes.length ? (c.estado === 'DISCREPANCIA' ? 'alerta' : 'hecho') : ((c.falta === 0 && c.pedido) || guias.length ? 'pend' : 'nd'), fecha: primera(conformes), det: conformes.length ? `${conformes.length} enviada${conformes.length > 1 ? 's' : ''}${conformes[conformes.length - 1].declara ? ' · declara ' + conformes[conformes.length - 1].declara : ''}` : 'Aún no se envía' };
        et.factura = { estado: facturas.length ? 'hecho' : 'pend', fecha: primera(facturas), det: facturas.length ? `${facturas.length} correo${facturas.length > 1 ? 's' : ''} de factura` : 'Sin factura en el correo' };
        const cs = c.centros || [];
        if (cs.length > 1) { const tot = cs.reduce((t, x) => t + x.pedido, 0), ent = cs.reduce((t, x) => t + x.entregado, 0); et.distribucion = { estado: tot && ent >= tot ? 'hecho' : (ent > 0 ? 'curso' : 'pend'), fecha: null, det: `${cs.length} centros/memos · ${ent}/${tot} u. entregadas` }; }
        else if (dividida) et.distribucion = { estado: 'curso', fecha: null, det: `Posible compra compartida${centrosCorreo.length ? ': ' + centrosCorreo.length + ' centro(s) en los correos' : (memosCorreo.length > 1 ? ': ' + memosCorreo.length + ' memos' : '')}` };
        else et.distribucion = { estado: 'nd', fecha: null, det: 'Sin señales de división' };
        const etapas = ETAPAS.map(x => ({ ...x, ...et[x.id] }));

        // ---- hallazgos
        const H = [], add = (nivel, titulo, detalle, evid) => H.push({ nivel, titulo, detalle, evid: (evid || []).slice(0, 4) });
        if (!oc) add('warn', 'La orden no está cargada en Seguimiento de OC', 'Sin cuadro de distribución no se puede comprobar qué corresponde al SAR y qué a otros centros. Ingrésala para cruzar productos y cantidades.', []);
        if (memosCorreo.length > 1) add('warn', `Los correos citan ${memosCorreo.length} memos distintos (${memosCorreo.join(', ')})`, 'Una misma orden con varios memos suele ser una compra a nombre del SAR con productos para distintos centros.', ev.filter(e => (e.refs && e.refs.memo || []).length));
        if (oc && memosVisor.length) {
            const faltan = memosCorreo.filter(m => !memosVisor.includes(m)), sinCorreo = memosVisor.filter(m => !memosCorreo.includes(m));
            if (memosCorreo.length && !faltan.length) add('ok', 'Concordancia de memos', `Los memos de los correos (${memosCorreo.join(', ')}) están en el cuadro de distribución del Visor.`, []);
            if (faltan.length) add('bad', `Memo${faltan.length > 1 ? 's' : ''} ${faltan.join(', ')} aparece${faltan.length > 1 ? 'n' : ''} en los correos pero no en el cuadro del Visor`, 'Puede haber productos o centros de esta orden que el Visor no está contando.', ev.filter(e => (e.refs && e.refs.memo || []).some(m => faltan.includes(String(parseInt(m, 10))))));
            if (sinCorreo.length && ev.length) add('info', `Memo${sinCorreo.length > 1 ? 's' : ''} ${sinCorreo.join(', ')} del Visor sin ninguna mención en el correo`, 'No hay correos que respalden la gestión de esos memos.', []);
        }
        if (centrosCorreo.length) {
            const fuera = oc ? centrosCorreo.filter(x => !centrosVisor.includes(x)) : [];
            add(fuera.length ? 'bad' : 'warn', `Los correos mencionan ${centrosCorreo.length} centro${centrosCorreo.length > 1 ? 's' : ''}: ${centrosCorreo.join(', ')}`, fuera.length ? `${fuera.join(', ')} no figura${fuera.length > 1 ? 'n' : ''} en el cuadro de distribución del Visor.` : 'Lo comprado a nombre del SAR podría ser para esos centros: confirma qué parte corresponde a cada uno antes de ingresarlo a stock.', ev.filter(e => (e.centros || []).length));
        }
        if (textoDivide.length) add('info', 'Correos que hablan de repartir o destinar lo comprado', 'Las frases que mencionan distribución, reparto o destino a centros están marcadas en la bitácora.', textoDivide);
        (c.otros > 0 && oc) && add('bad', `${c.otros} u. recibidas para otros centros siguen en bodega`, 'No son stock del SAR: deben entregarse con acta al centro de destino.', []);
        if (guias.length && !conformes.length) add('warn', 'Hay guía o despacho, pero no se ha enviado la recepción conforme', `Primer aviso hace ${dias(primera(guias))} día(s).`, guias);
        if (guias.length > conformes.length && conformes.length) add('warn', `${guias.length} guías/despachos y solo ${conformes.length} recepción(es) conforme(s)`, 'Si la orden llegó fragmentada, cada entrega debería tener su recepción conforme.', guias);
        if (guias.length > 1) add('info', `Llegó fragmentada en ${guias.length} envíos`, guias.map(g => fecha(g.fecha)).join(' · '), guias);
        if (c.ultimaConf && c.ultimaConf.declara) {
            if (oc && c.estado === 'DISCREPANCIA') add('bad', `La recepción conforme dice ${c.ultimaConf.declara}, pero el Visor no coincide`, c.alertas[0] || '', [c.ultimaConf]);
            else if (oc && c.pedido) add('ok', `La recepción conforme (${c.ultimaConf.declara}) coincide con el Visor`, `${c.recibido}/${c.pedido} u. recibidas.`, [c.ultimaConf]);
            else add('info', `La recepción conforme declara ${c.ultimaConf.declara}`, 'Sin datos del Visor para verificarlo.', [c.ultimaConf]);
        }
        if (conformes.length && guias.length && new Date(primera(conformes)) < new Date(primera(guias))) add('warn', 'La recepción conforme es anterior a la primera guía', 'Revisa si se informó antes de recibir o si falta el correo de la guía.', conformes);
        const ult = asc[asc.length - 1];
        if (ult && ult.clase === 'reclamo') add('bad', 'El último correo es un reclamo o aviso de atraso', `Hace ${dias(ult.fecha)} día(s) y sin movimientos posteriores.`, [ult]);
        else if (ult && ult.dir === 'RECIBIDO' && dias(ult.fecha) >= 3 && c.estado !== 'COMPLETA' && c.estado !== 'CERRADA') add('warn', 'Último correo recibido sin respuesta enviada', `Hace ${dias(ult.fecha)} día(s).`, [ult]);
        const adj = ev.flatMap(e => e.adjuntos || []), pdf = adj.filter(x => /\.pdf$/i.test(x)).length, xml = adj.filter(x => /\.xml$/i.test(x)).length;
        if (adj.length) add('info', `Documentos adjuntos: ${adj.length}`, `${pdf} PDF${xml ? ', ' + xml + ' XML (DTE)' : ''}${adj.length - pdf - xml ? ', ' + (adj.length - pdf - xml) + ' otros' : ''}.`, []);
        const orden = { bad: 0, warn: 1, info: 2, ok: 3 }; H.sort((x, y) => orden[x.nivel] - orden[y.nivel]);
        const actual = [...etapas].reverse().find(x => x.estado === 'hecho' || x.estado === 'curso' || x.estado === 'alerta');
        return { etapas, hallazgos: H, etapaActual: actual ? actual.t : 'Sin datos', dividida, memosCorreo, centrosCorreo };
    }

    const NIVEL = { bad: ['ph-x-circle', 'Discrepancia'], warn: ['ph-warning', 'Revisar'], info: ['ph-info', 'Información'], ok: ['ph-check-circle', 'Concordancia'] };
        // Ruta animada del ciclo (v21.61): barra con marcador que avanza hasta la última etapa lograda (CSS puro, respeta reduced-motion)
    function rutaHTML(et) {
        let ult = -1; et.forEach((x, i) => { if (x.estado === 'hecho' || x.estado === 'curso' || x.estado === 'alerta') ult = i; });
        const n = et.length, pct = ult < 0 ? 0 : Math.round((ult / (n - 1)) * 100);
        const mk = et.map((x, i) => `<i class="bit-rp bit-rp-${x.estado}" style="left:${Math.round(i / (n - 1) * 100)}%"></i>`).join('');
        return `<div class="bit-route" role="img" aria-label="Avance del ciclo: etapa ${ult + 1} de ${n}"><div class="bit-rl"><span class="bit-rf" data-pct="${pct}"></span>${mk}<b class="bit-rb" data-pct="${pct}"><i class="ph-bold ph-package"></i></b></div></div>`;
    }
    function animarRuta(root) {
        const f = root.querySelector('.bit-rf'), b = root.querySelector('.bit-rb'); if (!f) return;
        const go = () => { f.style.width = f.dataset.pct + '%'; b.style.left = b.dataset.pct + '%'; };
        (window.requestAnimationFrame || setTimeout)(() => (window.requestAnimationFrame || setTimeout)(go));
    }
    function evHTML(ev, etapaTxt) {
        const cl = CLASES[ev.clase] || CLASES.otro, r = ev.refs || {}, ch = [];
        (r.memo || []).forEach(x => ch.push('memo ' + x)); (r.sdc || []).forEach(x => ch.push('SDC ' + x)); (r.cdp || []).forEach(x => ch.push('CDP ' + x));
        const marca = RE_DIVIDE.test([ev.asunto, ev.resumen].join(' '));
        return `<li class="bit-ev bit-${esc(ev.clase || 'otro')}" id="ev-${esc(ev.id)}"><span class="bit-ico"><i class="ph-bold ${cl[0]}"></i></span>
          <div class="bit-evc"><div class="bit-evh"><b>${cl[1]}</b>${ev.declara ? `<span class="bit-tag">declara ${esc(ev.declara)}</span>` : ''}<span class="bit-dir ${ev.dir === 'ENVIADO' ? 'env' : 'rec'}">${ev.dir === 'ENVIADO' ? (ev.reenviado ? 'Reenviado' : 'Enviado') : 'Recibido'}</span>${etapaTxt ? `<span class="bit-etp">${esc(etapaTxt)}</span>` : ''}<small>${esc(fechaHora(ev.fecha))}</small></div>
          <div class="bit-asunto">${esc(ev.asunto)}</div><small class="bit-qs">${ev.dir === 'ENVIADO' ? 'Para: ' + esc(ev.para) : 'De: ' + esc(ev.de)}</small>
          ${(ch.length || ev.vinculo || ev.porHilo || (ev.centros || []).length || marca) ? `<div class="bit-adj">${ch.map(x => `<span>${esc(x)}</span>`).join('')}${ev.vinculo ? `<span class="bit-vin">vinculado por ${esc(ev.vinculo)}</span>` : ''}${ev.porHilo ? '<span class="bit-vin">del mismo hilo</span>' : ''}${(ev.centros || []).map(x => `<span class="bit-cen">menciona: ${esc(x)}</span>`).join('')}${marca ? '<span class="bit-cen">habla de repartir/destinar</span>' : ''}</div>` : ''}
          ${ev.resumen ? `<details class="bit-res"><summary>Ver extracto</summary><p>${esc(sinMarca(ev.resumen))}</p></details>` : ''}
          ${(ev.adjuntos || []).length ? `<div class="bit-adj">${ev.adjuntos.map(a => `<span><i class="ph-bold ph-paperclip"></i> ${esc(a)}</span>`).join('')}</div>` : ''}
          ${ev.hilo ? `<a class="bit-gm" target="_blank" rel="noopener" href="https://mail.google.com/mail/?authuser=${encodeURIComponent(CUENTA)}#all/${encodeURIComponent(ev.hilo)}">Abrir en Gmail</a>` : ''}</div></li>`;
    }
    const REDUCE = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    let vistaCron = false, soltarTeclas = null;
    function panel() {
        const c = casos.find(x => x.clave === abierto), p = document.getElementById('bit-panel'); if (!c || !p) return;
        const acoplada = !!(window.matchMedia && window.matchMedia('(min-width: 1200px)').matches);   /* en pantalla ancha la ficha va al lado de la lista, no encima (v21.363) */
        const e = ESTADOS[c.estado], ev = c.eventos; if (soltarTeclas) soltarTeclas();
        const porEtapa = [...ETAPAS.map(x => ({ id: x.id, t: x.t, ico: x.ico })), { id: 'consultas', t: 'Consultas, reclamos y otros', ico: 'ph-chat-circle' }].map(x => ({ ...x, evs: ev.filter(y => etapaDeEv(y) === x.id) }));
        const EST = { hecho: ['ph-check-circle', 'Listo'], curso: ['ph-circle-half', 'En curso'], pend: ['ph-clock', 'Pendiente'], alerta: ['ph-warning-octagon', 'Revisar'], nd: ['ph-minus-circle', 'Sin datos'] };
        const hall = ['bad', 'warn', 'info', 'ok'].map(n => ({ n, items: c.hallazgos.filter(h => h.nivel === n) })).filter(g => g.items.length);
        p.innerHTML = `<div class="bit-full" ${/* guardian-ok: constante */ acoplada ? 'role="region"' : 'role="dialog" aria-modal="true"'} aria-labelledby="bit-h3" tabindex="-1">
          <header class="bit-fh"><button type="button" class="btn btn-outline" id="bit-x"><i class="ph-bold ph-${/* guardian-ok: constante */ acoplada ? 'x' : 'arrow-left'}"></i> ${/* guardian-ok: constante */ acoplada ? 'Cerrar ficha' : 'Volver a la lista'}</button>
            <div class="bit-ft"><h3 id="bit-h3">${esc(c.clave)}</h3><small>${esc(tipoDe(c.clave))}${c.oc && c.oc.proveedor ? ' · ' + esc(c.oc.proveedor) : ''}</small></div>
            <span class="bit-est ${e.cls}"><i class="ph-bold ${e.ico}"></i> ${e.txt}</span>${(() => { const g = c.hallazgos.filter(h => h.nivel === 'bad').length, w = c.hallazgos.filter(h => h.nivel === 'warn').length; return g || w ? `<span class="bit-etp">${g} discrepancia${g === 1 ? '' : 's'} · ${w} por revisar</span>` : ''; })()}
            ${c.oc ? '<button type="button" class="btn btn-outline" id="bit-ir"><i class="ph-bold ph-arrow-square-out"></i> Abrir en Seguimiento de OC</button>' : ''}</header>
          <nav class="bit-fnav" aria-label="Secciones"><a href="#bit-s-ciclo">Ciclo de vida</a><a href="#bit-s-hall">Hallazgos (${c.hallazgos.length})</a><a href="#bit-s-bit">Bitácora (${ev.length})</a><a href="#bit-s-prod">Productos y centros</a></nav>
          <div class="bit-fb">
            <section id="bit-s-ciclo" aria-label="Ciclo de vida"><h4 class="bit-h">Ciclo de vida</h4>${rutaHTML(c.etapas)}<ol class="bit-steps">${c.etapas.map((x, i) => `<li class="bit-st bit-st-${x.estado}"><span class="bit-sti"><i class="ph-bold ${EST[x.estado][0]}"></i></span><b>${i + 1}. ${esc(x.t)}</b><small class="bit-stv">${EST[x.estado][1]}${x.fecha ? ' · ' + esc(fecha(x.fecha)) : ''}</small><small>${esc(x.det)}</small></li>`).join('')}</ol>
              <div class="bit-kpis bit-kpis4"><div><b>${c.pedido || '—'}</b><small>pedido (SAR)</small></div><div><b>${c.pedido ? c.recibido : '—'}</b><small>recibido</small></div><div class="${c.falta ? 'bit-falta' : ''}"><b>${c.pedido ? c.falta : '—'}</b><small>faltan</small></div><div class="${c.otros ? 'bit-falta' : ''}"><b>${c.oc ? c.otros : '—'}</b><small>en bodega para otros centros</small></div></div></section>
            <section id="bit-s-hall" aria-label="Hallazgos"><h4 class="bit-h">Hallazgos del análisis</h4>${hall.length ? hall.map(g => `<div class="bit-hg bit-hg-${g.n}"><h5><i class="ph-bold ${NIVEL[g.n][0]}"></i> ${NIVEL[g.n][1]} (${g.items.length})</h5>${g.items.map(h => `<div class="bit-hi"><b>${esc(h.titulo)}</b>${h.detalle ? `<p>${esc(h.detalle)}</p>` : ''}${h.evid.length ? `<div class="bit-evl">${h.evid.map(x => `<a href="#ev-${esc(x.id)}" data-ev="${esc(x.id)}">${esc(fecha(x.fecha))} · ${esc((CLASES[x.clase] || CLASES.otro)[1])}</a>`).join('')}</div>` : ''}</div>`).join('')}</div>`).join('') : '<p class="act-hint">Sin hallazgos todavía.</p>'}</section>
            <section id="bit-s-bit" aria-label="Bitácora"><div class="bit-bh"><h4 class="bit-h">Bitácora (${ev.length} correos)</h4><div class="bit-seg" role="group" aria-label="Vista"><button type="button" aria-pressed="${!vistaCron}" class="${vistaCron ? '' : 'on'}" data-v="etapa">Por etapa</button><button type="button" aria-pressed="${vistaCron}" class="${vistaCron ? 'on' : ''}" data-v="cron">Cronológica</button></div></div>
              ${vistaCron ? `<ol class="bit-tl">${ev.length ? ev.map(x => evHTML(x, (ETAPAS.find(y => y.id === etapaDeEv(x)) || { t: 'Consultas' }).t)).join('') : '<li class="act-hint">Sin correos todavía.</li>'}</ol>`
                : porEtapa.map(g => `<details class="bit-grp" ${g.evs.length ? 'open' : ''}><summary><i class="ph-bold ${g.ico}"></i> ${esc(g.t)} <em>${g.evs.length}</em></summary>${g.evs.length ? `<ol class="bit-tl">${g.evs.map(x => evHTML(x)).join('')}</ol>` : '<p class="act-hint">Sin correos en esta etapa.</p>'}</details>`).join('')}</section>
            <section id="bit-s-prod" aria-label="Productos y centros"><h4 class="bit-h">Productos y centros</h4>
              ${c.centros.length ? `<div class="bit-sc" tabindex="0" role="region" aria-label="Tabla de detalle"><table class="bit-tabla"><thead><tr><th scope="col">Centro</th><th scope="col">Memo</th><th scope="col">Pedido</th><th scope="col">Recibido</th><th scope="col">En bodega</th><th scope="col">Entregado</th><th scope="col">Estado</th></tr></thead><tbody>${c.centros.map(x => `<tr${x.centro !== 'SAR' && x.entregable > 0 ? ' class="bit-otro"' : ''}><td>${esc(x.centro)}</td><td>${esc(x.memo || '—')}</td><td>${x.pedido}</td><td>${x.recibido}</td><td>${x.entregable}</td><td>${x.entregado}</td><td>${esc(ETIQ_ENT[x.estado] || x.estado)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="act-hint">Esta orden no está en el Visor: no hay cuadro de distribución para comparar.</p>'}
              ${c.productos.length ? `<h5 class="bit-h5">Qué falta recibir al SAR (${c.productos.length})</h5><div class="bit-sc" tabindex="0" role="region" aria-label="Tabla de detalle"><table class="bit-tabla"><thead><tr><th scope="col">Producto</th><th scope="col">Pedido</th><th scope="col">Recibido</th><th scope="col">Falta</th></tr></thead><tbody>${c.productos.map(x => `<tr><td>${esc(x.producto)}</td><td>${x.pedido}</td><td>${x.recibido}</td><td><b>${x.pendiente}</b></td></tr>`).join('')}</tbody></table></div>` : ''}</section>
          </div></div>`;
        animarRuta(p);
        const dr = p.querySelector('.bit-full'), origen = window.__bitOrigen || null; document.body.style.overflow = acoplada ? '' : 'hidden'; const doble = p.closest('.bit-doble'); if (doble) { doble.classList.toggle('abierta', acoplada); doble.querySelectorAll('.bit-fila').forEach(b => { if (b.dataset.k === abierto) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }); }
        const cerrar = () => { document.removeEventListener('keydown', teclas); document.body.style.overflow = ''; abierto = null; p.innerHTML = ''; if (doble) { doble.classList.remove('abierta'); doble.querySelectorAll('[aria-current]').forEach(b => b.removeAttribute('aria-current')); } if (origen && document.contains(origen)) origen.focus(); };
        const teclas = (k) => {
            if (!document.contains(dr)) { document.removeEventListener('keydown', teclas); return; }
            if (k.key === 'Escape') { if (dr.offsetParent === null || document.querySelector('.bit-modal')) return; cerrar(); return; }
            if (k.key !== 'Tab' || acoplada) return;
            const fs2 = [...dr.querySelectorAll('button, a[href], summary, input')].filter(el => el.offsetParent !== null); if (!fs2.length) return;
            const a0 = fs2[0], z = fs2[fs2.length - 1];
            if (k.shiftKey && (document.activeElement === a0 || document.activeElement === dr)) { k.preventDefault(); z.focus(); } else if (!k.shiftKey && document.activeElement === z) { k.preventDefault(); a0.focus(); }
        };
        document.addEventListener('keydown', teclas); soltarTeclas = () => { document.removeEventListener('keydown', teclas); soltarTeclas = null; };
        p.querySelector('#bit-x').addEventListener('click', cerrar);
        p.querySelectorAll('.bit-seg button').forEach(b => b.addEventListener('click', () => { vistaCron = b.dataset.v === 'cron'; const y = dr.querySelector('.bit-fb').scrollTop; document.removeEventListener('keydown', teclas); panel(); const n = document.querySelector('.bit-fb'); if (n) n.scrollTop = y; const nb = document.querySelector('.bit-seg button.on'); if (nb) nb.focus(); }));
        p.querySelectorAll('.bit-fnav a').forEach(a => a.addEventListener('click', (k) => { k.preventDefault(); const t = p.querySelector(a.getAttribute('href')); if (t) t.scrollIntoView({ behavior: REDUCE() ? 'auto' : 'smooth', block: 'start' }); }));
        p.querySelectorAll('[data-ev]').forEach(a => a.addEventListener('click', (k) => { k.preventDefault(); const t = document.getElementById('ev-' + a.dataset.ev); if (t) { const g = t.closest('details'); if (g) g.open = true; t.tabIndex = -1; t.focus({ preventScroll: true }); t.scrollIntoView({ behavior: REDUCE() ? 'auto' : 'smooth', block: 'center' }); t.classList.add('bit-flash'); setTimeout(() => t.classList.remove('bit-flash'), 1800); } }));
        const ir = p.querySelector('#bit-ir'); if (ir) ir.addEventListener('click', () => { const so = window.SAR_SeguimientoOC; const m = document.querySelector('.menu-item[data-target="view-seguimiento-oc"]'); cerrar(); if (m) m.click(); if (so && so.abrirCuando) so.abrirCuando(c.oc.id); });
        if (!acoplada) p.querySelector('#bit-x').focus();
    }

    // ---------------------------------------------------------------
    // Configuración + código del script
    // ---------------------------------------------------------------
    const SCRIPT_BITACORA = String.raw`// Bitácora de órdenes de compra, contactos, Mercado Público y avisos · Visor Logístico SAR (v7)
// 1) Entra a script.google.com CON LA CUENTA compras.sar@cormumel.cl y abre (o crea) el proyecto.
// 2) Pega este código, deja el mismo TOKEN largo que pusiste en el Visor.
// 3) (Opcional Mercado Público) Configuración del proyecto > Propiedades de la secuencia de comandos > agrega MP_TICKET con tu ticket (NUNCA lo pegues en el código).
// 4) Resumen diario de correos pendientes (08:30, días hábiles): sale desde compras.sar a las direcciones de CORREO_AVISOS. Para apagarlo, déjalo vacío: ''.
// 5) Ejecuta la función "instalar" y acepta los permisos. Borra disparadores antiguos y programa: correo cada 15 min, pasada 10d a las 03:00, Mercado Público 07/12/17 h y avisos 08:30 días hábiles.
// 6) Para ver cómo llega el resumen, ejecuta "probarResumen": lo envía solo a compras.sar, sin esperar a mañana.
// 7) Implementar > Administrar implementaciones > Editar > Nueva versión > Implementar (mantiene la misma URL).
const TOKEN = 'CAMBIA-ESTE-TOKEN-POR-UNA-CLAVE-LARGA';
const TOKEN_BANDEJA = 'SIN-ACTIVAR';     // clave aparte de «Correos por atender»: solo la conoce el administrador del Visor
const CORREO_AVISOS = 'matias.bustos@cormumel.cl,compras.sar@cormumel.cl,mariel.quintanilla@cormumel.cl';   // vacío = apagado
const CORREOS_AVISOS_PERMITIDOS = ['compras.sar@cormumel.cl', 'matias.bustos@cormumel.cl', 'mariel.quintanilla@cormumel.cl'];   // cualquier otra dirección detiene el envío
const FERIADOS_CL = [];                  // el Visor los pone al copiar el código
const URL_CORREOS_VISOR = 'https://sarinventario.web.app/#view-correos';
const URL_LOGO = 'https://sarinventario.web.app/assets/logo-acta.png';
const SCRIPT_VERSION = 7;
const UNIDAD = '1298355';                 // unidad de compra: las órdenes son 1298355-NNN-XX26
const DIAS_PRIMERA_VEZ = 150;             // cuánto hacia atrás mira la primera vez
const DIAS_PASADA_DIARIA = 10;            // pasada completa de madrugada
const ARCHIVO = 'visor_bitacora_oc_v2.json';   // conserva todos los datos ya guardados y suma contactos{}
const ARCHIVO_MERCADO = 'visor_mercado_v1.json';
const ZONA = 'America/Santiago';
const MIN_ACTUALIZAR_MS = 60000;          // mínimo 60 s entre revisiones incrementales desde el Visor
const CORTE_ACTUALIZAR_MS = 20000;        // corte seguro (20 s) para la acción "actualizar"
const DIAS_CONTACTOS_ATRAS = 730;         // contactos de proveedores: hasta 2 años atrás
const CORTE_FONDO_MS = 270000;            // corte de seguridad (4,5 min) para disparadores en segundo plano
const CACHE_MP_MS = 6 * 60 * 60 * 1000;   // caché de 6 horas para Mercado Público
const MIN_FORZAR_MP_MS = 60 * 1000;       // mínimo 60 s cuando llega forzar: true
const MP_DIAS_VENTANA = 90;               // solo órdenes no cerradas de los últimos 90 días
const MP_MAX_PASADA = 150;                // máximo 150 consultas por pasada programada
const MP_PAUSA_MS = 300;                  // 300 ms entre consultas a Mercado Público
const RE_OC = new RegExp(UNIDAD.slice(0, 4) + '-?' + UNIDAD.slice(4) + '-(\\d{1,5})-([A-Za-z]{1,3}\\d{2})', 'g');
const RE_OC_MP = /^1298355-\d{1,5}-[A-Z]{2}\d{2}$/;
const MP_ESTADOS = {
  4: 'enviada',
  5: 'en proceso',
  6: 'aceptada',
  9: 'cancelada',
  12: 'recepción conforme',
  13: 'pendiente de recepcionar',
  14: 'recepcionada parcialmente',
  15: 'recepción conforme incompleta'
};
const MP_CERRADAS = { 9: 1, 12: 1 };
const DOMINIOS_EXCLUIDOS = ['cormumel.cl', 'vivirsalud.cl', 'mercadopublico.cl', 'chilecompra.cl'];
const RE_NOREPLY = /^(?:no[-_.]?reply|no[-_.]?responder|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|notificaci|notifications?|avisos?|sistema|bounce|auto)/i;

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    const fn = t.getHandlerFunction();
    if (fn === 'revisar' || fn === 'revisarDiario' || fn === 'revisarIncremental' || fn === 'revisarMercado' || fn === 'resumenPendientes' || fn === 'enviarResumenPendientes') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisar').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('revisarDiario').timeBased().everyDays(1).atHour(3).inTimezone(ZONA).create();
  [7, 12, 17].forEach(function (h) {
    ScriptApp.newTrigger('revisarMercado').timeBased().everyDays(1).atHour(h).inTimezone(ZONA).create();
  });
  ScriptApp.newTrigger('enviarResumenPendientes').timeBased().everyDays(1).atHour(8).nearMinute(30).inTimezone(ZONA).create();
  revisarDiario();   // relee los últimos 10 días: completa los correos reenviados
  revisar();
}
function revisar() {
  const t0 = Date.now(), d = revisar_({ completo10d: false, maxMs: CORTE_FONDO_MS });
  if (bandejaActiva_()) { try { bandeja_(); } catch (e) { console.error(e); } }
  try { contactosAtras_(Math.min(120000, CORTE_FONDO_MS - (Date.now() - t0))); } catch (e) { console.error(e); }
  return d;
}
function revisarDiario() { return revisar_({ completo10d: true, maxMs: CORTE_FONDO_MS }); }
function archivo_() { const it = DriveApp.getFilesByName(ARCHIVO); return it.hasNext() ? it.next() : DriveApp.createFile(ARCHIVO, '{"ultima":"","ocs":{},"sueltos":[],"contactos":{}}', 'application/json'); }
function leer_() {
  try {
    const d = JSON.parse(archivo_().getBlob().getDataAsString());
    d.ocs = d.ocs || {}; d.sueltos = d.sueltos || []; d.contactos = d.contactos || {};
    return d;
  } catch (e) { return { ultima: '', ocs: {}, sueltos: [], contactos: {} }; }
}
function guardar_(d) { archivo_().setContent(JSON.stringify(d)); }
function sinAcentos_(t) { return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
function clavesEn_(texto) {
  const out = {}; let m; RE_OC.lastIndex = 0;
  while ((m = RE_OC.exec(texto)) !== null) { out[UNIDAD + '-' + parseInt(m[1], 10) + '-' + m[2].toUpperCase()] = 1; }
  return Object.keys(out);
}
const RE_REF = {
  memo: /memo(?:rando|randum)?\s*(?:n(?:°|º|ro\.?|o\.?|um(?:ero)?\.?)?\s*)?[:#.\-]?\s*(\d{1,6})/gi,
  sdc: /\bsdc\s*(?:n(?:°|º|ro\.?)?\s*)?[:#.\-]?\s*(\d{1,6})/gi,
  cdp: /\bcdp\s*(?:n(?:°|º|ro\.?)?\s*)?[:#.\-]?\s*(\d{1,6})/gi
};
function refsEn_(t, o) {   // memo / SDC / CDP mencionados en el texto (se suman a "o")
  o = o || { memo: [], sdc: [], cdp: [] };
  Object.keys(RE_REF).forEach(function (k) { const re = RE_REF[k]; re.lastIndex = 0; let m; while ((m = re.exec(t)) !== null) { if (o[k].indexOf(m[1]) < 0 && o[k].length < 8) o[k].push(m[1]); } });
  return o;
}
function clasificar_(asunto, cuerpo) {
  const t = sinAcentos_(asunto + ' ' + String(cuerpo).slice(0, 3000));
  if (/recepcion conforme|\brec-?\s?\d{7}|acta de recepcion/.test(t)) return 'recepcion_conforme';
  if (/guia de despacho|guia n|\bgd\b/.test(t)) return 'guia';
  if (/factura|\bdte\b/.test(t)) return 'factura';
  if (/reclamo|incumplimiento|atraso|retraso|multa|no han llegado|no hemos recibido|faltante/.test(t)) return 'reclamo';
  if (/despach|coordinar (la )?entrega|fecha de entrega|ruta de entrega|en camino|retiro/.test(t)) return 'despacho';
  if (/orden de compra|\boc\b|aceptacion de orden|orden aceptada/.test(t)) return 'oc_enviada';
  return 'otro';
}
function lineasSinCita_(c) {
  const lineas = String(c || '').split(/\r?\n/), out = [];
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i].trim();
    if (/^>/.test(l) || /^(el|on) .+(escribi|wrote)/i.test(l) || /^-{2,}\s*(mensaje|forwarded|original)/i.test(l) || (/^de:\s/i.test(l) && out.length > 2)) break;
    if (l) out.push(l);
  }
  return out;
}
function esReenvio_(asunto) { return /^\s*(fwd?|rv|reenv)\s*:/i.test(String(asunto || '')); }
function limpiar_(c, reenvio) {   // conserva los párrafos y, en un reenvío, deja lugar al correo original: ahí suele venir lo importante. Sin enlaces
  const p = textoBandeja_(c, reenvio).split('[[REENVIADO]]');
  return p.length > 1 && p[1].trim() ? (p[0].trim().slice(0, 250) + '\n[[REENVIADO]]\n' + p[1].trim().slice(0, 650)).trim() : p[0].trim().slice(0, 700);
}
function correoExcluido_(email) {
  const e = String(email || '').trim().toLowerCase();
  const p = e.split('@'); if (p.length !== 2 || !p[0] || !p[1]) return true;
  if (RE_NOREPLY.test(p[0])) return true;
  for (let i = 0; i < DOMINIOS_EXCLUIDOS.length; i++) {
    const dom = DOMINIOS_EXCLUIDOS[i];
    if (p[1] === dom || p[1].slice(-(dom.length + 1)) === '.' + dom) return true;
  }
  return false;
}
function parseRemitente_(raw) {
  const s = String(raw || '').trim();
  const m = /([^<>\s,;"]+@[^<>\s,;"]+\.[a-z]{2,})/i.exec(s);
  if (!m) return { correo: '', nombre: '' };
  const correo = m[1].toLowerCase();
  let nombre = s.replace(m[0], '').replace(/[<>"]/g, '').replace(/\s+/g, ' ').trim();
  if (nombre.indexOf('@') >= 0 || nombre.length < 2) nombre = '';
  return { correo: correo, nombre: nombre.slice(0, 90) };
}
function normalizarTelefonoCL_(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.indexOf('0056') === 0) d = d.slice(2);
  if (d.indexOf('56') === 0 && d.length === 11) d = d.slice(2);
  if (d.length !== 9) return '';
  if (d[0] === '9') return '+56 9 ' + d.slice(1, 5) + ' ' + d.slice(5);
  if (d[0] === '2') return '+56 2 ' + d.slice(1, 5) + ' ' + d.slice(5);
  if (/^[3-7]/.test(d[0])) return '+56 ' + d.slice(0, 2) + ' ' + d.slice(2, 5) + ' ' + d.slice(5);
  return '';
}
function telefonosEn_(texto) {
  const out = [], vistos = {};
  const add = function (r) { const t = normalizarTelefonoCL_(r); if (t && !vistos[t] && out.length < 6) { vistos[t] = 1; out.push(t); } };
  const re56 = /(?:\+?56[\s.\-()]*)?(?:\(?0?9\)?[\s.\-]*\d{4}[\s.\-]*\d{4}|\(?0?2\)?[\s.\-]*\d{4}[\s.\-]*\d{4})/g;
  let m;
  while ((m = re56.exec(texto)) !== null) {
    const raw = m[0];
    const tiene56 = /\+?56/.test(raw);
    const ctx = texto.slice(Math.max(0, m.index - 22), m.index);
    if (!tiene56 && !/(?:tel|fono|cel|m[oó]vil|whats|wsp|contacto|llamar|mesa|central|anexo|\(\d\)|\s\d{4}[\s.\-]\d{4})/i.test(ctx + raw)) continue;
    add(raw);
  }
  const reReg = /\+56[\s.\-()]*([3-7]\d)[\s.\-)]*(\d{3,4})[\s.\-]*(\d{4})/g;
  while ((m = reReg.exec(texto)) !== null) add('56' + m[1] + m[2] + m[3]);
  return out;
}
function cargoEn_(lineas) {
  const cola = lineas.slice(Math.max(0, lineas.length - 18));
  const reTit = /\b(ejecutiv[oa]|jef[ea]|coordinador[a]?|asistente|gerente|vendedor[a]?|encargad[oa]|key\s+account|\bkam\b|analista|supervisor[a]?|representante|director[a]?|administrativ[oa])\b/i;
  const reArea = /\b(despacho|facturaci[oó]n|cobranza|log[ií]stica|licitaciones|ventas|comercial|atenci[oó]n\s+a\s+clientes?)\b/i;
  let area = '';
  for (let i = 0; i < cola.length; i++) {
    const l = cola[i].replace(/^[\s\-–•|·]+|[\s\-–•|·]+$/g, '');
    if (!l || l.length < 4 || l.length > 80 || /@|https?:\/\/|www\.|\d{7,}/i.test(l)) continue;
    if (/^(saludos|atentamente|atte|estimad|gracias|favor|adjunto|env[ií]o|re:|fwd?:)/i.test(l)) continue;
    if (reTit.test(l)) return l;
    if (!area && reArea.test(l)) area = l;
  }
  return area;
}
function registrarContacto_(d, m, cuerpo, ordenes, atras) {   // atras: correo antiguo, sus órdenes van al final y no desplazan a las recientes
  const rem = parseRemitente_(m.getFrom() || '');
  if (!rem.correo || correoExcluido_(rem.correo)) return false;
  const lineas = lineasSinCita_(cuerpo);
  const textoCompleto = lineas.join('\n');
  const tels = telefonosEn_(textoCompleto);
  const cargo = cargoEn_(lineas);
  const fecha = m.getDate().toISOString();
  const prev = d.contactos[rem.correo];
  let cambio = false;
  if (!prev) {
    d.contactos[rem.correo] = { correo: rem.correo, nombre: rem.nombre, cargo: cargo, telefonos: tels, ordenes: (ordenes || []).slice(0, 40), primeraFecha: fecha, ultimaFecha: fecha };
    return true;
  }
  if (!prev.nombre && rem.nombre) { prev.nombre = rem.nombre; cambio = true; }
  if (!prev.cargo && cargo) { prev.cargo = cargo; cambio = true; }
  prev.telefonos = prev.telefonos || [];
  tels.forEach(function (t) { if (prev.telefonos.indexOf(t) < 0 && prev.telefonos.length < 6) { prev.telefonos.push(t); cambio = true; } });
  prev.ordenes = prev.ordenes || [];
  (ordenes || []).forEach(function (oc) { if (prev.ordenes.indexOf(oc) < 0) { if (atras) { if (prev.ordenes.length < 40) { prev.ordenes.push(oc); cambio = true; } return; } prev.ordenes.unshift(oc); if (prev.ordenes.length > 40) prev.ordenes.pop(); cambio = true; } });
  if (!prev.ultimaFecha || fecha > prev.ultimaFecha) { prev.ultimaFecha = fecha; cambio = true; }
  if (!prev.primeraFecha || fecha < prev.primeraFecha) { prev.primeraFecha = fecha; cambio = true; }
  return cambio;
}
function consultaIncremental_(d, completo10d) {
  if (!d.completo) return 'newer_than:' + DIAS_PRIMERA_VEZ + 'd';
  if (completo10d) return 'newer_than:' + DIAS_PASADA_DIARIA + 'd';
  const ms = Date.parse(d.ultima || '');
  if (!isFinite(ms)) return 'newer_than:2d';
  const desde = new Date(ms - 86400000);   // margen de 1 día para respuestas en hilos
  return 'after:' + Utilities.formatDate(desde, ZONA, 'yyyy/MM/dd');
}
function revisar_(opts) {
  opts = opts || {};
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return leer_();
  try {
    const t0 = Date.now(), maxMs = Number(opts.maxMs) || CORTE_FONDO_MS;
    const d = leer_(), yo = Session.getEffectiveUser().getEmail().toLowerCase();
    const consulta = consultaIncremental_(d, !!opts.completo10d);
    let corto = false, huboCambios = false;
    const vistos = {}, porReleer = {};   // v6: los correos guardados antes perdían el texto reenviado; se releen una vez si la búsqueda los alcanza
    const anotar = function (e) { if (e.v >= 2) vistos[e.id] = 1; else (porReleer[e.id] = porReleer[e.id] || []).push(e); };
    Object.keys(d.ocs).forEach(function (k) { d.ocs[k].eventos.forEach(anotar); });
    d.sueltos.forEach(anotar);
    for (let ini = 0; ini < 2000; ini += 100) {
      if (Date.now() - t0 > maxMs) { corto = true; break; }
      const hilos = GmailApp.search(consulta, ini, 100);
      if (!hilos.length) break;
      const grupos = GmailApp.getMessagesForThreads(hilos);
      for (let i = 0; i < grupos.length; i++) {
        if (Date.now() - t0 > maxMs) { corto = true; break; }
        const msgs = grupos[i]; if (msgs.every(function (m) { return vistos[m.getId()]; })) continue;
        const asuntoHilo = hilos[i].getFirstMessageSubject() || '';
        const info = msgs.map(function (m) {
          const asunto = m.getSubject() || '', cuerpo = (m.getPlainBody() || '').slice(0, 20000), adj = m.getAttachments({ includeInlineImages: false }).map(function (a) { return a.getName(); });
          return { m: m, asunto: asunto, cuerpo: cuerpo, adj: adj, texto: asuntoHilo + '\n' + asunto + '\n' + cuerpo + '\n' + adj.join('\n') };
        });
        const claves = {}, refs = { memo: [], sdc: [], cdp: [] };
        info.forEach(function (x) { clavesEn_(x.texto).forEach(function (k) { claves[k] = 1; }); refsEn_(x.texto, refs); });
        const listaClaves = Object.keys(claves), hayRefs = refs.memo.length + refs.sdc.length + refs.cdp.length > 0;
        if (!listaClaves.length && !hayRefs) continue;
        info.forEach(function (x) {
          const m = x.m, id = m.getId();
          if (registrarContacto_(d, m, x.cuerpo, listaClaves)) huboCambios = true;
          if (vistos[id]) return;
          if (porReleer[id]) { const nuevo = limpiar_(x.cuerpo, esReenvio_(x.asunto)); porReleer[id].forEach(function (e) { e.resumen = nuevo; e.v = 2; }); vistos[id] = 1; huboCambios = true; return; }
          const de = m.getFrom() || '', clase = clasificar_(x.asunto, x.cuerpo), tx = sinAcentos_(x.asunto + ' ' + x.cuerpo.slice(0, 3000));
          const ev = { id: id, v: 2, fecha: m.getDate().toISOString(), dir: sinAcentos_(de).indexOf(yo) >= 0 ? 'ENVIADO' : 'RECIBIDO', reenviado: esReenvio_(x.asunto), de: de, para: m.getTo() || '', cc: m.getCc() || '', asunto: x.asunto.slice(0, 200), resumen: limpiar_(x.cuerpo, esReenvio_(x.asunto)), adjuntos: x.adj.slice(0, 8), hilo: hilos[i].getId(), clase: clase, refs: refs, porHilo: clavesEn_(x.texto).length === 0 && listaClaves.length > 0, declara: clase === 'recepcion_conforme' ? (/parcial/.test(tx) ? 'PARCIAL' : (/total|completa|integra/.test(tx) ? 'TOTAL' : '')) : '' };
          if (listaClaves.length) listaClaves.forEach(function (k) { (d.ocs[k] = d.ocs[k] || { eventos: [] }).eventos.push(ev); });
          else { d.sueltos.push(ev); if (d.sueltos.length > 4000) d.sueltos.shift(); }
          vistos[id] = 1; huboCambios = true;
        });
      }
      if (corto) break;
    }
    const ahora = new Date().toISOString();
    const props = PropertiesService.getScriptProperties();
    props.setProperty('ULTIMA_REV_ISO', ahora);
    props.setProperty('ULTIMA_ACT_MS', String(Date.now()));
    if (!corto && !d.completo) { d.completo = true; huboCambios = true; }
    if (huboCambios) { d.ultima = ahora; guardar_(d); }
    return d;
  } finally { lock.releaseLock(); }
}
// ---------- Contactos de proveedores en correos antiguos: una sola vez, de a poco en cada revisión de 15 min, del más nuevo al más antiguo ----------
function contactosAtras_(maxMs) {
  const props = PropertiesService.getScriptProperties(), POR_VUELTA = 25; let c = {};
  try { c = JSON.parse(props.getProperty('CONTACTOS_ATRAS') || '{}') || {}; } catch (e) { c = {}; }
  if (c.listo || !(maxMs > 15000)) return c;
  const lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return c;
  try {
    const t0 = Date.now();
    if (!c.antes) c = { antes: Utilities.formatDate(new Date(t0 + 86400000), ZONA, 'yyyy/MM/dd'), ini: 0, listo: false };   // fecha fija: los correos nuevos no corren la cuenta
    const d = leer_(), consulta = UNIDAD + ' newer_than:' + DIAS_CONTACTOS_ATRAS + 'd before:' + c.antes;
    const viejos = {}, juntar = function (e) { if (!(e.v >= 2)) (viejos[e.id] = viejos[e.id] || []).push(e); };   // v6: de paso completa los correos guardados sin el texto reenviado (ahí van los plazos que pide el proveedor)
    Object.keys(d.ocs).forEach(function (k) { d.ocs[k].eventos.forEach(juntar); }); d.sueltos.forEach(juntar);
    while (Date.now() - t0 < maxMs) {
      const hilos = GmailApp.search(consulta, c.ini, POR_VUELTA); let cambio = false;
      GmailApp.getMessagesForThreads(hilos).forEach(function (msgs, i) {
        const asunto = hilos[i].getFirstMessageSubject() || '', claves = {}, info = msgs.map(function (m) { return { m: m, cuerpo: (m.getPlainBody() || '').slice(0, 20000) }; });
        info.forEach(function (x) { clavesEn_(asunto + '\n' + x.cuerpo).forEach(function (k) { claves[k] = 1; }); });
        info.forEach(function (x) { let id = '', rv = false; try { id = x.m.getId(); if (viejos[id]) rv = esReenvio_(x.m.getSubject ? x.m.getSubject() : ''); } catch (e) { return; } if (viejos[id]) { const nuevo = limpiar_(x.cuerpo, rv); viejos[id].forEach(function (e) { e.resumen = nuevo; e.v = 2; }); delete viejos[id]; cambio = true; } });
        const l = Object.keys(claves); if (!l.length) return;
        info.reverse().forEach(function (x) { try { if (registrarContacto_(d, x.m, x.cuerpo, l, true)) cambio = true; } catch (e) { console.error(e); } });   // un correo raro no detiene el resto
      });
      if (cambio) guardar_(d);
      c.ini += hilos.length; c.listo = hilos.length < POR_VUELTA;
      props.setProperty('CONTACTOS_ATRAS', JSON.stringify(c));   // se guarda en cada vuelta: si se corta, sigue desde aquí
      if (c.listo) break;
    }
    return c;
  } finally { lock.releaseLock(); }
}
// ---------- «Correos por atender»: hilos recientes de la bandeja y de los enviados (solo lectura) ----------
const ARCHIVO_BANDEJA = 'visor_bandeja_v1.json', DIAS_BANDEJA = 30, MAX_HILOS_BANDEJA = 150, MAX_MSJ_BANDEJA = 6;
const CONSULTA_BANDEJA = 'newer_than:' + DIAS_BANDEJA + 'd {in:inbox in:sent} -from:datosgestionsaraera@gmail.com -category:promotions -category:social -in:chats';
function bandejaActiva_() { return TOKEN_BANDEJA.length >= 24; }
function archivoBandeja_() { const it = DriveApp.getFilesByName(ARCHIVO_BANDEJA); return it.hasNext() ? it.next() : DriveApp.createFile(ARCHIVO_BANDEJA, '{"ms":0,"hilos":[]}', 'application/json'); }
function leerBandeja_() { try { const d = JSON.parse(archivoBandeja_().getBlob().getDataAsString()); return { ms: Number(d.ms) || 0, hilos: d.hilos || [] }; } catch (e) { return { ms: 0, hilos: [] }; } }
// Texto propio del correo (sin las citas) y, si es un reenvío, también el correo reenviado: ahí suele venir la pregunta. Sin enlaces: pueden traer claves de acceso.
function textoBandeja_(cuerpo, reenvio) {
  const cita = function (l) { return /^>/.test(l) || /^(el|on) .+(escribi|wrote)/i.test(l) || /^(el|on) (lun|mar|mi[eé]|jue|vie|s[aá]b|dom|mon|tue|wed|thu|fri|sat|sun)[a-z.]*,? .*\d{4}/i.test(l); };
  const outlook = function (n) { return /^\*?(de|from):/i.test(lineas[n].trim()) && /^\*?(enviado|enviada|fecha|sent|date)\b.*:/im.test(lineas.slice(n + 1, n + 4).map(function (x) { return x.trim(); }).join('\n')); };   // Outlook no pone guiones: «De: … Enviado: …»
  const corte = /^-{2,}\s*(mensaje|forwarded|original)/i, lineas = String(cuerpo || '').split(/\r?\n/), propio = [], reenv = [];
  let i = 0;
  for (; i < lineas.length; i++) { const l = lineas[i].trim(); if (corte.test(l) || cita(l) || outlook(i)) break; propio.push(l); }
  if (i < lineas.length && (corte.test(lineas[i].trim()) || (reenvio && outlook(i)))) {   // en una respuesta, lo citado no es un reenvío
    for (i++; i < lineas.length && !lineas[i].trim(); i++) { /* líneas en blanco */ }
    for (; i < lineas.length && lineas[i].trim(); i++) { /* encabezado del reenvío: De, Fecha, Asunto, Para */ }
    for (; i < lineas.length; i++) { const l = lineas[i].trim(); if (corte.test(l) || cita(l) || outlook(i)) break; reenv.push(l); }
  }
  const limpio = function (a) { return a.join('\n').replace(/<?https?:\/\/\S+/gi, '').replace(/\[(image|cid)[^\]]*\]/gi, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(); };
  const r = limpio(reenv);
  return (limpio(propio).slice(0, 1500) + (r ? '\n[[REENVIADO]]\n' + r.slice(0, 1200) : '')).trim();
}
// Marcas de las personas (resuelto, en espera, prioridad): las manda el Visor de un administrador. Aquí solo sirven para no repetir en el resumen lo ya resuelto.
const ARCHIVO_MARCAS = 'visor_marcas_v1.json';
function archivoMarcas_() { const it = DriveApp.getFilesByName(ARCHIVO_MARCAS); return it.hasNext() ? it.next() : DriveApp.createFile(ARCHIVO_MARCAS, '{}', 'application/json'); }
function leerMarcas_() { try { const m = JSON.parse(archivoMarcas_().getBlob().getDataAsString()); return m && typeof m === 'object' ? m : {}; } catch (e) { return {}; } }
function guardarMarcas_(m) {
  const out = {}, t = function (v, n) { return String(v == null ? '' : v).slice(0, n); };
  Object.keys(m || {}).slice(0, 400).forEach(function (k) { const x = m[k]; if (/^[A-Za-z0-9_-]{6,40}$/.test(k) && x && typeof x === 'object') out[k] = { estado: t(x.estado, 12), hastaMsg: t(x.hastaMsg, 40), fecha: t(x.fecha, 10), prioridad: Number(x.prioridad) || 0, revisar: t(x.revisar, 10), desde: t(x.desde, 10), visto: t(x.visto, 40) }; });
  archivoMarcas_().setContent(JSON.stringify(out)); return Object.keys(out).length;
}
function bandeja_() {
  const prev = leerBandeja_(); if (Date.now() - prev.ms < MIN_ACTUALIZAR_MS) return prev;
  const lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return prev;
  try {
    const t0 = Date.now(), yo = Session.getEffectiveUser().getEmail().toLowerCase(), antes = {}, out = [];
    prev.hilos.forEach(function (h) { antes[h.hilo] = h; });
    for (let ini = 0; ini < MAX_HILOS_BANDEJA; ini += 50) {
      const lote = GmailApp.search(CONSULTA_BANDEJA, ini, 50); if (!lote.length) break;
      for (let k = 0; k < lote.length; k++) {
        const t = lote[k], id = t.getId(), n = t.getMessageCount(), f = t.getLastMessageDate().toISOString(), a = antes[id];
        if (a && a.n === n && a.f === f) { out.push(a); continue; }
        if (Date.now() - t0 > 120000) { if (a) out.push(a); continue; }   // lo que no alcanzó se lee en la próxima pasada
        out.push({ hilo: id, n: n, f: f, asunto: (t.getFirstMessageSubject() || '').slice(0, 200), mensajes: t.getMessages().slice(-MAX_MSJ_BANDEJA).map(function (m) {
          const de = m.getFrom() || '';
          return { id: m.getId(), fecha: m.getDate().toISOString(), dir: sinAcentos_(de).indexOf(yo) >= 0 ? 'ENVIADO' : 'RECIBIDO', de: de.slice(0, 160), para: (m.getTo() || '').slice(0, 400), cc: (m.getCc() || '').slice(0, 400), texto: textoBandeja_((m.getPlainBody() || '').slice(0, 30000), esReenvio_(m.getSubject())), adjuntos: m.getAttachments({ includeInlineImages: false }).slice(0, 10).map(function (x) { return x.getName(); }) };
        }) });
      }
      if (lote.length < 50) break;
    }
    const d = { ms: Date.now(), hilos: out }; archivoBandeja_().setContent(JSON.stringify(d)); return d;
  } finally { lock.releaseLock(); }
}
// ---------- Mercado Público (v5): consulta oficial con ticket en PropertiesService y caché en Drive ----------
function archivoMercado_() { const it = DriveApp.getFilesByName(ARCHIVO_MERCADO); return it.hasNext() ? it.next() : DriveApp.createFile(ARCHIVO_MERCADO, '{"ordenes":{}}', 'application/json'); }
function leerMercado_() {
  try { const d = JSON.parse(archivoMercado_().getBlob().getDataAsString()); return { ordenes: (d && d.ordenes) || {} }; }
  catch (e) { return { ordenes: {} }; }
}
function guardarMercado_(m) { archivoMercado_().setContent(JSON.stringify(m)); }
function ticketMP_() {
  try { return String(PropertiesService.getScriptProperties().getProperty('MP_TICKET') || '').trim(); }
  catch (e) { return ''; }
}
function limpiarErrorMP_(err) {
  return String(err || 'error').replace(/ticket=[^&\s'"]+/gi, 'ticket=***').slice(0, 220);
}
function limpiarFechaMP_(v) {
  const s = String(v || '').trim();
  if (!s || /^0001-01-01/.test(s)) return '';
  return s;
}
function proyectarMercado_(rec) {
  if (!rec) return null;
  return {
    codigo: rec.codigo || '',
    codigoEstado: Number(rec.codigoEstado) || 0,
    estado: rec.estado || '',
    estadoProveedor: rec.estadoProveedor || '',
    fechas: {
      creacion: (rec.fechas && rec.fechas.creacion) || '',
      envio: (rec.fechas && rec.fechas.envio) || '',
      aceptacion: (rec.fechas && rec.fechas.aceptacion) || '',
      cancelacion: (rec.fechas && rec.fechas.cancelacion) || '',
      ultimaModificacion: (rec.fechas && rec.fechas.ultimaModificacion) || ''
    },
    totalNeto: Number(rec.totalNeto) || 0,
    proveedor: {
      nombre: (rec.proveedor && rec.proveedor.nombre) || '',
      rut: (rec.proveedor && rec.proveedor.rut) || '',
      contacto: (rec.proveedor && rec.proveedor.contacto) || '',
      cargo: (rec.proveedor && rec.proveedor.cargo) || ''
    },
    items: Array.isArray(rec.items) ? rec.items.map(function (it) {
      return { cantidad: Number(it.cantidad) || 0, precioNeto: Number(it.precioNeto) || 0, especificacion: String(it.especificacion || '') };
    }) : [],
    historialEstados: Array.isArray(rec.historialEstados) ? rec.historialEstados.slice() : [],
    consultadoEn: rec.consultadoEn || ''
  };
}
function normalizarOCMercado_(oc, raw, prev, ahoraIso) {
  const codEst = Number(raw.CodigoEstado) || 0;
  const est = MP_ESTADOS[codEst] || String(raw.Estado || '').trim().toLowerCase();
  const f = raw.Fechas || {};
  const pr = raw.Proveedor || {};
  const rawItems = raw.Items && Array.isArray(raw.Items.Listado) ? raw.Items.Listado : (Array.isArray(raw.Items) ? raw.Items : []);
  const hist = (prev && Array.isArray(prev.historialEstados)) ? prev.historialEstados.slice() : [];
  if (!hist.length || hist[hist.length - 1].codigoEstado !== codEst) {
    hist.push({ codigoEstado: codEst, estado: est, detectadoEn: ahoraIso });
  }
  return {
    codigo: String(raw.Codigo || oc).trim().toUpperCase(),
    codigoEstado: codEst,
    estado: est,
    estadoProveedor: String(raw.EstadoProveedor || '').trim(),
    fechas: {
      creacion: limpiarFechaMP_(f.FechaCreacion),
      envio: limpiarFechaMP_(f.FechaEnvio),
      aceptacion: limpiarFechaMP_(f.FechaAceptacion),
      cancelacion: limpiarFechaMP_(f.FechaCancelacion),
      ultimaModificacion: limpiarFechaMP_(f.FechaUltimaModificacion)
    },
    totalNeto: Number(raw.TotalNeto) || 0,
    proveedor: {
      nombre: String(pr.Nombre || '').trim().slice(0, 180),
      rut: String(pr.RutSucursal || pr.Rut || '').trim().slice(0, 24),
      contacto: String(pr.NombreContacto || '').trim().slice(0, 120),
      cargo: String(pr.CargoContacto || '').trim().slice(0, 100)
    },
    items: rawItems.slice(0, 200).map(function (it) {
      return {
        cantidad: Number(it.Cantidad) || 0,
        precioNeto: Number(it.PrecioNeto) || 0,
        especificacion: String(it.EspecificacionComprador || it.EspecificacionProveedor || it.Producto || '').trim().slice(0, 300)
      };
    }),
    historialEstados: hist.slice(-40),
    consultadoEn: ahoraIso,
    consultadoMs: Date.now()
  };
}
function fetchOCMercado_(oc, ticket) {
  const url = 'https://api.mercadopublico.cl/servicios/v1/publico/ordenesdecompra.json?codigo=' + encodeURIComponent(oc) + '&ticket=' + encodeURIComponent(ticket);
  let resp;
  try { resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true }); }
  catch (e) { return { ok: false, error: 'mp_red' }; }
  const code = resp.getResponseCode();
  if (code !== 200) return { ok: false, error: 'mp_http_' + code };
  let j;
  try { j = JSON.parse(resp.getContentText() || '{}'); }
  catch (e) { return { ok: false, error: 'mp_json_invalido' }; }
  const lista = j && Array.isArray(j.Listado) ? j.Listado : [];
  if (!lista.length) return { ok: false, error: 'oc_no_encontrada' };
  return { ok: true, raw: lista[0] };
}
function consultarMercado_(ocRaw, forzar) {
  const oc = String(ocRaw || '').trim().toUpperCase();
  if (!RE_OC_MP.test(oc)) return { ok: false, error: 'oc_invalida' };
  const mp0 = leerMercado_(), prev0 = mp0.ordenes[oc];
  const ahoraMs = Date.now();
  if (prev0 && Number(prev0.consultadoMs) > 0) {
    const edad = ahoraMs - Number(prev0.consultadoMs);
    if (!forzar && edad < CACHE_MP_MS) return { ok: true, scriptVersion: SCRIPT_VERSION, desdeCache: true, datos: proyectarMercado_(prev0) };
    if (forzar && edad < MIN_FORZAR_MP_MS) return { ok: true, scriptVersion: SCRIPT_VERSION, desdeCache: true, minimoEspera: true, datos: proyectarMercado_(prev0) };
  }
  const ticket = ticketMP_();
  if (!ticket) return { ok: false, error: 'sin_ticket_mp' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return prev0 ? { ok: true, scriptVersion: SCRIPT_VERSION, desdeCache: true, datos: proyectarMercado_(prev0) } : { ok: false, error: 'ocupado' };
  }
  try {
    const mp = leerMercado_(), prev = mp.ordenes[oc], ahora2 = Date.now();
    if (prev && Number(prev.consultadoMs) > 0) {
      const edad2 = ahora2 - Number(prev.consultadoMs);
      if (!forzar && edad2 < CACHE_MP_MS) return { ok: true, scriptVersion: SCRIPT_VERSION, desdeCache: true, datos: proyectarMercado_(prev) };
      if (forzar && edad2 < MIN_FORZAR_MP_MS) return { ok: true, scriptVersion: SCRIPT_VERSION, desdeCache: true, minimoEspera: true, datos: proyectarMercado_(prev) };
    }
    const r = fetchOCMercado_(oc, ticket);
    if (!r.ok) return { ok: false, error: r.error };
    const nuevo = normalizarOCMercado_(oc, r.raw, prev, new Date().toISOString());
    mp.ordenes[oc] = nuevo;
    guardarMercado_(mp);
    return { ok: true, scriptVersion: SCRIPT_VERSION, desdeCache: false, datos: proyectarMercado_(nuevo) };
  } finally { lock.releaseLock(); }
}
function revisarMercado() {
  const ticket = ticketMP_();
  if (!ticket) return { ok: false, motivo: 'sin_ticket_mp', revisadas: 0 };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, motivo: 'ocupado', revisadas: 0 };
  try {
    const t0 = Date.now(), limiteMs = t0 - MP_DIAS_VENTANA * 86400000;
    const d = leer_(), mp = leerMercado_(), candidatas = [];
    Object.keys(d.ocs || {}).forEach(function (k) {
      if (!RE_OC_MP.test(k)) return;
      const evs = (d.ocs[k] && d.ocs[k].eventos) || [];
      let maxMs = 0;
      for (let i = 0; i < evs.length; i++) { const ms = Date.parse(evs[i].fecha || ''); if (isFinite(ms) && ms > maxMs) maxMs = ms; }
      if (!maxMs || maxMs < limiteMs) return;
      const prev = mp.ordenes[k];
      if (prev && MP_CERRADAS[Number(prev.codigoEstado)]) return;
      if (prev && (t0 - Number(prev.consultadoMs || 0)) < MIN_FORZAR_MP_MS) return;
      candidatas.push({ oc: k, prevMs: Number((prev && prev.consultadoMs) || 0) });
    });
    candidatas.sort(function (a, b) { return a.prevMs - b.prevMs; });
    let revisadas = 0, huboCambios = false;
    const tope = Math.min(candidatas.length, MP_MAX_PASADA);
    for (let i = 0; i < tope; i++) {
      if (Date.now() - t0 > CORTE_FONDO_MS) break;
      const oc = candidatas[i].oc;
      const r = fetchOCMercado_(oc, ticket);
      if (r.ok) {
        mp.ordenes[oc] = normalizarOCMercado_(oc, r.raw, mp.ordenes[oc], new Date().toISOString());
        huboCambios = true;
      }
      revisadas++;
      if (i + 1 < tope) Utilities.sleep(MP_PAUSA_MS);
    }
    if (huboCambios) guardarMercado_(mp);
    return { ok: true, revisadas: revisadas, pendientes: Math.max(0, candidatas.length - revisadas) };
  } finally { lock.releaseLock(); }
}

// ---------- Clasificación compartida con el Visor (incrustada desde correo-lectura.js) ----------
// __CORREO_LECTURA_INCRUSTADO__

// ---------- Avisos diarios de «Correos por atender» (08:30 días hábiles, solo a direcciones de la lista fija) ----------
function destinoAvisosValido_(correo) {
  const l = String(correo || '').toLowerCase().split(',').map(function (x) { return x.trim(); }).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
  return l.length && l.every(function (x) { return CORREOS_AVISOS_PERMITIDOS.indexOf(x) >= 0; }) ? l.join(',') : '';
}
function diaSemanaCL_(fecha) {
  return new Intl.DateTimeFormat('en-US', { timeZone: ZONA, weekday: 'short' }).format(fecha);
}
function diaIsoCL_(fecha) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha);
}
function escHtml_(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function unaLinea_(t, n) { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1).replace(/\s\S*$/, '') + '…' : x; }
function fechaTexto_(iso, conDia) {   // 2026-12-23 -> miércoles 23 de diciembre
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); if (!m) return '';
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  return (conDia ? dias[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()] + ' ' : '') + Number(m[3]) + ' de ' + meses[Number(m[2]) - 1];
}
function plazoTexto_(c, hoy) {
  if (!c.plazo) return null;
  const man = new Date(hoy + 'T12:00:00Z'); man.setUTCDate(man.getUTCDate() + 1);
  if (c.vencido) return { t: 'Venció el ' + fechaTexto_(c.plazo), nivel: 'mal' };
  if (c.plazo === hoy) return { t: 'Vence hoy', nivel: 'mal' };
  if (c.plazo === man.toISOString().slice(0, 10)) return { t: 'Vence mañana', nivel: 'ojo' };
  return { t: 'Vence el ' + fechaTexto_(c.plazo), nivel: 'normal' };
}
/** Arma el resumen en dos formas: con el diseño del Visor (html) y en texto simple. Una idea por correo: qué es para hoy y por quién empezar.
    Un renglón por persona, 5 como tope; lo demás es solo un número y se revisa en el Visor. Todo lo que viene de un correo pasa por escHtml_. */
function armarResumen_(pend, insistir, hoy) {
  const TOPE = 5, una = function (n, a, b) { return n + ' ' + (n === 1 ? a : b); };
  const man = new Date(hoy + 'T12:00:00Z'); man.setUTCDate(man.getUTCDate() + 1);
  const manana = man.toISOString().slice(0, 10), esHoy = function (c) { return c.prioridad === 1 || !!(c.plazo && c.plazo <= manana); };   // lo que vence mañana se contesta hoy
  const paraHoy = pend.filter(esHoy), otros = pend.filter(function (c) { return !esHoy(c); });
  const limpia = function (t) { return unaLinea_(String(t || '').replace(/^\s*(?:(?:estimad[oa]s?|hola)[^:,.]{0,60}[:,.]\s*)?(?:buen(?:os|as) (?:d[ií]as|tardes)[,.:]?\s*)?(?:junto con saludar(?:l[eo]s?|la)?[,.:]?\s*)?/i, ''), 130); };
  const mayus = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };
  const grupos = [], porDe = {};
  paraHoy.forEach(function (c) {
    const de = unaLinea_(c.de || 'Sin remitente', 60), k = sinAcentos_(de);
    if (!porDe[k]) { porDe[k] = { de: de, casos: [] }; grupos.push(porDe[k]); }
    porDe[k].casos.push(c);
  });
  grupos.forEach(function (g) {
    const conPlazo = g.casos.filter(function (c) { return c.plazo; }).sort(function (x, y) { return x.plazo < y.plazo ? -1 : 1; });
    const guia = conPlazo[0] || g.casos.filter(function (c) { return c.pide; })[0] || g.casos[0];
    g.orden = conPlazo.length ? conPlazo[0].plazo : '9999'; g.dias = Math.max.apply(null, g.casos.map(function (c) { return Number(c.dias) || 0; }));
    g.plazo = conPlazo.length ? plazoTexto_(conPlazo[0], hoy) : null;
    g.linea = guia.pide ? '«' + mayus(limpia(guia.pide)) + '»' : unaLinea_(String(guia.asunto || '').replace(/^((re|rv|fw|fwd)\s*:\s*)+/i, ''), 110) || 'Sin asunto';
  });
  grupos.sort(function (x, y) { return x.orden < y.orden ? -1 : x.orden > y.orden ? 1 : y.dias - x.dias; });
  const visibles = grupos.slice(0, TOPE), ocultos = grupos.slice(TOPE), n = paraHoy.length;
  const titular = n ? 'Hoy: ' + una(n, 'correo', 'correos') + ' de ' + una(grupos.length, 'persona', 'personas') : 'Hoy no hay nada urgente';
  const bajada = !otros.length ? (n ? 'Es todo lo que falta responder.' : '') : n ? 'Y ' + una(otros.length, 'correo más', 'correos más') + ' por responder.' : (otros.length === 1 ? 'Queda 1 correo' : 'Quedan ' + otros.length + ' correos') + ' por responder.';
  const lim = new Date(hoy + 'T12:00:00Z'); lim.setUTCDate(lim.getUTCDate() + 7);
  const en7 = lim.toISOString().slice(0, 10), cuenta = { atrasado: 0, corta: 0, plazo: 0, resto: 0 };   // cada correo cuenta una sola vez, en lo más apremiante
  otros.forEach(function (c) { cuenta[c.atrasado ? 'atrasado' : c.prioridad === 3 ? 'corta' : c.plazo && c.plazo <= en7 ? 'plazo' : 'resto']++; });
  const pie = [['Atrasados', cuenta.atrasado], ['Respuesta corta, hoy o mañana', cuenta.corta], ['Con plazo en los próximos 7 días', cuenta.plazo], ['Pueden esperar', cuenta.resto], ['No nos han respondido', insistir.length]].filter(function (x) { return x[1] > 0; });

  const F = 'font-family:Barlow,Arial,Helvetica,sans-serif;', TINTA = '#10244A', GRIS = '#45536D', AZUL = '#1A3668', LINEA = '#DCE3EF';
  const chip = { mal: 'background:#CC1B23;color:#FFFFFF;', ojo: 'background:#FFF3C4;color:#6B4E00;', normal: 'background:#E8EEF8;color:#1A3668;' };
  const fila = function (g) {
    return '<tr><td style="padding:14px 0;border-top:1px solid ' + LINEA + ';' + F + 'color:' + TINTA + ';">'
      + '<div style="font-size:17px;line-height:24px;"><b>' + escHtml_(g.de) + '</b>' + (g.casos.length > 1 ? ' <span style="font-size:15px;color:' + GRIS + ';">' + g.casos.length + ' correos</span>' : '')
      + (g.plazo ? ' &nbsp;<span style="' + chip[g.plazo.nivel] + 'padding:2px 8px;border-radius:5px;font-size:14px;font-weight:700;white-space:nowrap;">' + escHtml_(g.plazo.t) + '</span>' : '') + '</div>'
      + '<div style="font-size:16px;line-height:22px;color:' + GRIS + ';">' + escHtml_(g.linea) + '</div></td></tr>';
  };
  const mas = ocultos.length ? '<tr><td style="padding:12px 0;border-top:1px solid ' + LINEA + ';' + F + 'font-size:15px;line-height:21px;color:' + GRIS + ';">También hoy: ' + escHtml_(ocultos.slice(0, 4).map(function (g) { return g.de; }).join(', ')) + (ocultos.length > 4 ? ' y ' + (ocultos.length - 4) + ' más' : '') + '.</td></tr>' : '';
  const renglonPie = function (x) { return '<tr><td style="padding:7px 0;' + F + 'font-size:15px;line-height:20px;color:' + GRIS + ';">' + escHtml_(x[0]) + '</td><td align="right" style="padding:7px 0;' + F + 'font-size:15px;line-height:20px;font-weight:700;color:' + TINTA + ';">' + Number(x[1]) + '</td></tr>'; };
  const primero = visibles[0], avance = primero ? 'Empieza por ' + primero.de + (primero.plazo ? ': ' + primero.plazo.t.toLowerCase() : '') + '. ' + bajada : bajada;
  const html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background:#F1F4F9;">'
    + '<div style="display:none;max-height:0;overflow:hidden;">' + escHtml_(avance) + '</div>'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F1F4F9;"><tr><td align="center" style="padding:20px 10px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid #D3DCEA;border-radius:16px 16px 16px 0;">'
    + '<tr><td style="padding:14px 24px;border-bottom:1px solid ' + LINEA + ';"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
    + '<td width="84" valign="middle"><img src="' + URL_LOGO + '" width="72" alt="SAR Elsa Romo" style="display:block;border:0;width:72px;height:auto;' + F + 'font-size:14px;color:' + AZUL + ';"></td>'
    + '<td valign="middle" style="' + F + 'font-size:15px;line-height:20px;color:' + GRIS + ';"><b style="color:' + TINTA + ';">Correos por atender</b><br>' + escHtml_(mayus(fechaTexto_(hoy, true))) + '</td></tr></table></td></tr>'
    + '<tr><td style="padding:22px 24px 16px;' + F + '"><div style="font-size:26px;line-height:32px;font-weight:700;color:' + TINTA + ';">' + escHtml_(titular) + '</div>' + (bajada ? '<div style="font-size:16px;line-height:22px;color:' + GRIS + ';">' + escHtml_(bajada) + '</div>' : '') + '</td></tr>'
    + (visibles.length ? '<tr><td style="padding:0 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + visibles.map(fila).join('') + mas + '</table></td></tr>' : '')
    + '<tr><td style="padding:8px 24px 22px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="background:' + AZUL + ';border-radius:10px 10px 10px 0;"><a href="' + URL_CORREOS_VISOR + '" style="display:block;padding:14px 20px;' + F + 'font-size:17px;line-height:22px;font-weight:700;color:#FFFFFF;text-decoration:none;">Abrir en el Visor</a></td></tr></table></td></tr>'
    + (pie.length ? '<tr><td style="padding:10px 24px 14px;background:#F6F8FC;border-top:1px solid ' + LINEA + ';border-radius:0 0 16px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + pie.map(renglonPie).join('') + '</table></td></tr>' : '')
    + '</table></td></tr></table></body></html>';
  const texto = [mayus(fechaTexto_(hoy, true)), '', titular, bajada, ''];
  visibles.forEach(function (g) { texto.push('- ' + g.de + (g.casos.length > 1 ? ' (' + g.casos.length + ' correos)' : '') + (g.plazo ? '. ' + g.plazo.t : ''), '  ' + g.linea); });
  if (ocultos.length) texto.push('- También hoy: ' + ocultos.map(function (g) { return g.de; }).join(', '));
  if (pie.length) { texto.push(''); pie.forEach(function (x) { texto.push(x[0] + ': ' + x[1]); }); }
  texto.push('', 'Abrir en el Visor:', URL_CORREOS_VISOR);
  return { asunto: 'Visor SAR · ' + titular, texto: texto.join('\n'), html: html, urgentes: n };
}
function resumenPendientes_(ahoraOpt, prueba) {   // prueba: solo a compras.sar, cualquier día y sin gastar el envío de hoy
  const rawDest = prueba ? 'compras.sar@cormumel.cl' : String(CORREO_AVISOS || '').trim();
  const destino = destinoAvisosValido_(rawDest);
  if (!destino) return { enviado: false, motivo: rawDest ? 'destinatario_no_permitido' : 'apagado' };
  const ahora = ahoraOpt ? new Date(ahoraOpt) : new Date();
  const wd = diaSemanaCL_(ahora);
  if (!prueba && (wd === 'Sat' || wd === 'Sun')) return { enviado: false, motivo: 'fin_de_semana' };
  const hoyCL = diaIsoCL_(ahora);
  const props = PropertiesService.getScriptProperties();
  if (!prueba && FERIADOS_CL.indexOf(hoyCL) >= 0) return { enviado: false, motivo: 'feriado' };
  if (!prueba && props.getProperty('AVISO_ULTIMO_DIA') === hoyCL) return { enviado: false, motivo: 'ya_enviado_hoy' };
  const L = (typeof SAR_CorreoLectura !== 'undefined' && SAR_CorreoLectura) || (typeof globalThis !== 'undefined' && globalThis.SAR_CorreoLectura) || null;
  if (!L || !L.analizarHilo || !L.ordenar) return { enviado: false, motivo: 'sin_clasificador' };
  const b = bandeja_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { enviado: false, motivo: 'ocupado' };
  try {
    if (!prueba && props.getProperty('AVISO_ULTIMO_DIA') === hoyCL) return { enviado: false, motivo: 'ya_enviado_hoy' };
    const ahoraIso = ahora.toISOString();
    const hilos = (b && Array.isArray(b.hilos)) ? b.hilos : [];
    const marcas = leerMarcas_();   // lo que ya resolvieron o dejaron en espera en el Visor no se repite
    const casos = L.ordenar(hilos.filter(function (h) { return h && Array.isArray(h.mensajes) && h.mensajes.length; }).map(function (h) { return L.analizarHilo(h, ahoraIso, marcas[h.hilo]); }));
    const pend = casos.filter(function (c) { return c.estado === 'RESPONDER'; }), insistir = casos.filter(function (c) { return c.estado === 'ESPERANDO' && c.insistir; });
    if (!pend.length && !insistir.length) return { enviado: false, motivo: 'sin_pendientes', total: 0 };
    const m = armarResumen_(pend, insistir, hoyCL);
    MailApp.sendEmail(destino, (prueba ? 'Prueba · ' : '') + m.asunto, m.texto, { htmlBody: m.html, name: 'Visor SAR' });
    if (!prueba) props.setProperty('AVISO_ULTIMO_DIA', hoyCL);
    return { enviado: true, destino: destino, total: pend.length, urgentes: m.urgentes };
  } finally { lock.releaseLock(); }
}
function enviarResumenPendientes() { return resumenPendientes_(); }
function probarResumen() { const r = resumenPendientes_(null, true); console.log(r.enviado ? 'Prueba enviada a ' + r.destino : 'No se envió: ' + r.motivo); return r; }

function salida_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function doGet() { return salida_({ ok: true, servicio: 'bitacora', scriptVersion: SCRIPT_VERSION }); }
// Entrega un archivo adjunto de un correo que ya está en la bitácora. Solo PDF, Excel o imagen, de un mensaje conocido y con el nombre exacto: no permite leer cualquier correo.
const MAX_ADJUNTO = 12 * 1024 * 1024;
function adjunto_(id, nombre) {
  id = String(id || ''); nombre = String(nombre || '');
  if (!/^[0-9a-f]{8,32}$/i.test(id) || !/\.(pdf|xlsx?|jpe?g|png)$/i.test(nombre)) return { ok: false, error: 'archivo no permitido' };
  const d = leer_(), es = function (e) { return e.id === id && (e.adjuntos || []).indexOf(nombre) >= 0; };
  if (!d.sueltos.some(es) && !Object.keys(d.ocs).some(function (k) { return d.ocs[k].eventos.some(es); })) return { ok: false, error: 'ese archivo no está en la bitácora' };
  const m = GmailApp.getMessageById(id), a = m ? m.getAttachments({ includeInlineImages: false }).filter(function (x) { return x.getName() === nombre; })[0] : null;
  if (!a) return { ok: false, error: 'el correo ya no tiene ese archivo' };
  if (a.getSize() > MAX_ADJUNTO) return { ok: false, error: 'el archivo pesa más de 12 MB' };
  return { ok: true, scriptVersion: SCRIPT_VERSION, nombre: nombre, mime: a.getContentType() || '', datos: Utilities.base64Encode(a.getBytes()) };
}
// Extrae SOLO las tablas más internas del cuerpo de un correo conocido que contengan «MEMO N» o «SDC»,
// sin atributos salvo colspan y rowspan y máximo 200 KB. Nunca entrega el resto del correo.
const MAX_CUADRO_BYTES = 200 * 1024;
function limpiarTablaCuadro_(tbl) {
  var s = String(tbl || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|noscript|svg|iframe|object|embed|head|title)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<(img|input|link|meta|col|colgroup|base|source|track|area|hr)\b(?:"[^"]*"|'[^']*'|[^>"'])*\/?>/gi, '');
  s = s.replace(/<(\/?)([a-z][a-z0-9:-]*)((?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?)\/?\s*>/gi, function (m, cierre, tag, attrs) {
    var t = String(tag || '').toLowerCase();
    if (!/^(table|thead|tbody|tfoot|tr|th|td|br|p|div)$/.test(t)) return '';
    if (cierre) return '</' + t + '>';
    if (t === 'br') return '<br>';
    if ((t === 'td' || t === 'th') && attrs) {
      var keep = '', re = /\b(colspan|rowspan)\s*=\s*(?:"(\d{1,2})"|'(\d{1,2})'|(\d{1,2}))/gi, mm;
      while ((mm = re.exec(attrs)) !== null) {
        var n = Number(mm[2] || mm[3] || mm[4]);
        if (n >= 1 && n <= 99) keep += ' ' + mm[1].toLowerCase() + '="' + n + '"';
      }
      return '<' + t + keep + '>';
    }
    return '<' + t + '>';
  });
  return s.trim();
}
function extraerTablasCuadro_(html) {
  var src = String(html || '');
  if (!src) return [];
  src = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '');
  var re = /<(\/?)table(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>/gi, pila = [], hojas = [], m;
  while ((m = re.exec(src)) !== null) {
    if (!m[1]) {
      if (pila.length) pila[pila.length - 1].hija = true;
      pila.push({ ini: m.index, hija: false });
    } else if (pila.length) {
      var top = pila.pop();
      if (!top.hija) hojas.push(src.slice(top.ini, m.index + m[0].length));
    }
  }
  var out = [], bytes = 0;
  for (var i = 0; i < hojas.length; i++) {
    var limpia = limpiarTablaCuadro_(hojas[i]);
    var plano = limpia.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&deg;|&#176;|&#x0*b0;/gi, '°').replace(/&ordm;|&#186;|&#x0*ba;/gi, 'º').replace(/\s+/g, ' ').trim();
    if (!/(?:\bmemo\s*n(?:[°º.\s\d]|$)|\bsdc(?:[°º#\s\d]|$))/i.test(plano)) continue;
    var tam = (typeof Utilities !== 'undefined' && Utilities.newBlob) ? Utilities.newBlob(limpia).getBytes().length : (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(limpia).length : limpia.length);
    if (tam > MAX_CUADRO_BYTES || bytes + tam > MAX_CUADRO_BYTES) continue;
    out.push(limpia);
    bytes += tam;
  }
  return out;
}
function cuadro_(id) {
  id = String(id || '');
  if (!/^[0-9a-f]{8,32}$/i.test(id)) return { ok: false, error: 'correo no permitido' };
  const d = leer_(), es = function (e) { return e.id === id; };
  if (!d.sueltos.some(es) && !Object.keys(d.ocs).some(function (k) { return d.ocs[k].eventos.some(es); })) return { ok: false, error: 'ese correo no está en la bitácora' };
  const m = GmailApp.getMessageById(id);
  if (!m) return { ok: false, error: 'el correo ya no está disponible' };
  const tablas = extraerTablasCuadro_(m.getBody() || '');
  return { ok: true, scriptVersion: SCRIPT_VERSION, tablas: tablas, fecha: (m.getDate && m.getDate()) ? m.getDate().toISOString() : '' };
}
function doPost(e) {
  try {
    const p = JSON.parse(e.postData.contents);
    if (p.accion === 'bandeja' || p.accion === 'bandeja-leer' || p.accion === 'bandeja-marcas') {
      if (!bandejaActiva_() || p.token !== TOKEN_BANDEJA) return salida_({ ok: false, error: 'token' });
      if (p.accion === 'bandeja-marcas') return salida_({ ok: true, guardadas: guardarMarcas_(p.marcas) });
      const b = p.accion === 'bandeja' ? bandeja_() : leerBandeja_();
      return salida_({ ok: true, scriptVersion: SCRIPT_VERSION, ultima: b.ms ? new Date(b.ms).toISOString() : '', hilos: b.hilos });
    }
    if (p.token !== TOKEN) return salida_({ ok: false, error: 'token' });
    if (p.accion === 'mercado') {
      return salida_(consultarMercado_(p.oc, !!p.forzar));
    }
    if (p.accion === 'adjunto') return salida_(adjunto_(p.id, p.nombre));
    if (p.accion === 'cuadro') return salida_(cuadro_(p.id));
    const props = PropertiesService.getScriptProperties();
    let d;
    if (p.accion === 'revisar') {
      d = revisar_({ completo10d: true, maxMs: CORTE_FONDO_MS });
    } else if (p.accion === 'actualizar') {
      const ultMs = Number(props.getProperty('ULTIMA_ACT_MS') || 0);
      d = (Date.now() - ultMs >= MIN_ACTUALIZAR_MS) ? revisar_({ completo10d: false, maxMs: CORTE_ACTUALIZAR_MS }) : leer_();
    } else {
      d = leer_();
    }
    const ocs = {};
    Object.keys(d.ocs).forEach(function (k) { ocs[k] = { eventos: d.ocs[k].eventos.sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; }).slice(0, 120) }; });
    const ultRev = props.getProperty('ULTIMA_REV_ISO') || d.ultima || '';
    return salida_({ ok: true, scriptVersion: SCRIPT_VERSION, ultima: ultRev, completo: !!d.completo, ocs: ocs, sueltos: d.sueltos.slice(-800), contactos: d.contactos || {} });
  } catch (err) { return salida_({ ok: false, error: limpiarErrorMP_(err) }); }
}
`;
    let srcCorreoLectura = '';
    /** Lee correo-lectura.js desde el propio sitio para incrustar las mismas reglas de clasificación en el Apps Script sin duplicarlas. */
    async function cargarCorreoLectura(fetchFn) {
        if (srcCorreoLectura) return srcCorreoLectura;
        const fn = typeof fetchFn === 'function' ? fetchFn : (typeof fetch === 'function' ? fetch : null);
        if (!fn) return '';
        let url = './correo-lectura.js';
        try {
            const sc = document && document.querySelector && document.querySelector('script[src*="correo-lectura.js"]');
            if (sc && sc.getAttribute('src')) url = sc.getAttribute('src');
        } catch (e) { /* sin DOM */ }
        try {
            const r = await fn(url, { cache: 'no-store' });
            if (!r || !r.ok) return '';
            const txt = await r.text();
            if (txt && txt.includes('SAR_CorreoLectura')) { srcCorreoLectura = txt.trim(); return srcCorreoLectura; }
        } catch (e) { /* sin red o entorno de prueba */ }
        return '';
    }
    /** El código que se copia ya trae las claves y las reglas de correo-lectura.js: así no hay que buscarlas ni duplicar código. JSON.stringify la escribe como texto: una clave con espacios, tildes, comillas o símbolos también queda bien y no puede salirse de las comillas. */
    function codigoConClaves(tok, tokBandeja, srcLectura) {
        const sano = (x) => { const s = String(x || ''); return s.length >= 8 && s.length <= 300 && !/[\u0000-\u001f\u2028\u2029]/.test(s); }; let c = SCRIPT_BITACORA;
        if (sano(tok)) c = c.replace("'CAMBIA-ESTE-TOKEN-POR-UNA-CLAVE-LARGA'", () => JSON.stringify(String(tok)));
        if (sano(tokBandeja)) c = c.replace("'SIN-ACTIVAR'", () => JSON.stringify(String(tokBandeja)));
        const fer = ((window.SAR_SeguimientoOC && window.SAR_SeguimientoOC.FERIADOS_BASE) || []).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)); if (fer.length) c = c.replace('const FERIADOS_CL = [];', () => `const FERIADOS_CL = ${JSON.stringify(fer)};`);
        const inc = (typeof srcLectura === 'string' && srcLectura.trim()) ? srcLectura.trim() : srcCorreoLectura;
        if (inc && inc.includes('SAR_CorreoLectura')) c = c.replace('// __CORREO_LECTURA_INCRUSTADO__', () => inc);
        return c;
    }
    function configurar() {
        const o = document.createElement('div'); o.className = 'bit-modal'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
        o.innerHTML = `<div class="bit-mc"><h3>Configurar la bitácora</h3>
          ${scriptAntiguo ? '<div class="bit-aviso">Tu script en Google está en una versión anterior: copia este código nuevo, pégalo en script.google.com, ejecuta <b>instalar</b> y publica una <b>Nueva versión</b> para activar la revisión cada 15 min y los contactos de proveedores.</div>' : ''}
          <ol class="bit-pasos"><li>Entra a <b>script.google.com</b> con la cuenta <b>${esc(CUENTA)}</b> y abre (o crea) tu proyecto.</li><li>Reemplaza todo el código por el que copia el botón de abajo. Ya trae el token y las claves: no las cambies.</li><li>Ejecuta la función <b>instalar</b> y acepta los permisos (lectura del correo y de Drive). Borra los disparadores antiguos, revisa cada 15 minutos y hace una pasada completa de 10 días cada madrugada.</li><li>Implementar › Administrar implementaciones › Editar › <b>Nueva versión</b> › Implementar (o Nueva implementación · Ejecutar como: <b>Yo</b> · Acceso: <b>Cualquier persona</b>). Copia la URL acá.</li></ol>
          <button type="button" class="btn btn-outline" id="bit-copy">Copiar el código del script</button>
          <label class="bit-lbl">URL de la aplicación web<input id="bit-url" class="form-control" value="${esc(cfg.url)}" placeholder="https://script.google.com/macros/s/…/exec"></label>
          <label class="bit-lbl">Token (el mismo del script)<input id="bit-tok" type="password" class="form-control" value="${esc(cfg.token)}" autocomplete="off"></label>
          <div class="bit-mb"><button type="button" class="btn btn-outline" id="bit-no">Cancelar</button><button type="button" class="btn btn-primary" id="bit-ok">Guardar y revisar</button></div></div>`;
        document.body.appendChild(o);
        const cerrar = () => o.remove();
        o.querySelector('#bit-no').addEventListener('click', cerrar);
        o.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrar(); });
        cargarCorreoLectura();
        o.querySelector('#bit-copy').addEventListener('click', async (ev) => { const bt = ev.currentTarget, tk = o.querySelector('#bit-tok').value.trim(); if (tk.length < 12) { toast('Falta el token', 'Escríbelo antes de copiar (al menos 12 caracteres): el código lo lleva adentro.', 'warning'); return; } bt.disabled = true; bt.textContent = 'Copiando…'; try { const [tb, srcL] = await Promise.all([window.SAR_CorreosBandeja ? window.SAR_CorreosBandeja.claveParaScript() : Promise.resolve(''), cargarCorreoLectura()]); if (window.SAR_CorreosBandeja && !tb) { toast('No se copió', 'No se pudo leer la clave de Correos por atender. Recarga la página y vuelve a intentarlo.', 'warning'); return; } await navigator.clipboard.writeText(codigoConClaves(tk, tb, srcL)); toast('Código copiado', 'Pégalo en el proyecto de Apps Script.', 'success'); } catch (e) { toast('No se pudo copiar', 'Recarga la página y vuelve a intentarlo.', 'warning'); } finally { bt.disabled = false; bt.textContent = 'Copiar el código del script'; } });
        o.querySelector('#bit-ok').addEventListener('click', async () => {
            const url = o.querySelector('#bit-url').value.trim(), token = o.querySelector('#bit-tok').value.trim();
            if (!/^https:\/\/script\.google\.com\//.test(url) || token.length < 12) { toast('Revisa los datos', 'La URL debe ser de script.google.com y el token de al menos 12 caracteres.', 'warning'); return; }
            try { await fs().setDoc(refCfg(), { url, token, actualizado: fs().serverTimestamp(), por: (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '' }, { merge: true }); } catch (e) { toast('No se guardó', e.message || String(e), 'error'); return; }
            if (window.SAR_CorreosBandeja && window.SAR_CorreosBandeja.guardarUrl) await window.SAR_CorreosBandeja.guardarUrl(url);
            cfg = { url, token }; cerrar(); actualizar(false);
        });
        o.querySelector('#bit-url').focus();
    }

    let lecturaPromesa = null, lecturaEn = 0, actPromesa = null;
    const VIGENCIA_LECTURA = 10 * 60 * 1000;   // la bitácora puede cambiar con la pestaña abierta: se vuelve a leer pasado este tiempo
    const diaChile = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); };
    /** Lee una sola vez la acción "leer" de la bitácora y la reutiliza en el ingreso de OC sin bloquear si falla o falta config. */
    async function leerDatosCache(opts) {
        const forzar = !!(opts && opts.forzar);
        if (!forzar && correos && Date.now() - lecturaEn < VIGENCIA_LECTURA) return { ok: true, estado: 'ok', scriptAntiguo, scriptVersion: scriptVersionLeida, datos: correos };
        if (!forzar && lecturaPromesa) return lecturaPromesa;
        lecturaPromesa = (async () => {
            try {
                if (!cfg.url || !cfg.token) await cargarCfg();
                if (!cfg.url || !cfg.token) return { ok: false, estado: 'sin_configurar', datos: null };
                const res = marcarVersionScript(await Promise.race([
                    llamar('leer'),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('Tiempo de espera agotado al consultar la bitácora.')), 12000))
                ]));
                correos = res; lecturaEn = Date.now();
                return { ok: true, estado: 'ok', scriptAntiguo, scriptVersion: scriptVersionLeida, datos: res };
            } catch (e) {
                return { ok: false, estado: 'error', error: String((e && e.message) || e), datos: null };
            } finally {
                lecturaPromesa = null;
            }
        })();
        return lecturaPromesa;
    }
    /** Refresca en segundo plano con la acción incremental "actualizar" (compatible con el script antiguo: cae a leer sin fallar). */
    async function actualizarDatosCache() {
        if (actPromesa) return actPromesa;
        actPromesa = (async () => {
            try {
                if (!cfg.url || !cfg.token) await cargarCfg();
                if (!cfg.url || !cfg.token) return { ok: false, estado: 'sin_configurar', datos: null };
                if (scriptVersionLeida > 0 && scriptVersionLeida < SCRIPT_VERSION_MIN_ACTUALIZAR) return leerDatosCache({ forzar: false });
                const res = marcarVersionScript(await Promise.race([
                    llamar('actualizar'),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('Tiempo de espera agotado al actualizar la bitácora.')), 25000))
                ]));
                correos = res; lecturaEn = Date.now();
                return { ok: true, estado: 'ok', scriptAntiguo, scriptVersion: scriptVersionLeida, datos: res };
            } catch (e) {
                return { ok: false, estado: 'error', error: String((e && e.message) || e), datos: correos };
            } finally {
                actPromesa = null;
            }
        })();
        return actPromesa;
    }

    /** Puro (espejo de SCRIPT_BITACORA): extrae contacto externo desde un correo completo (sin guardar el cuerpo). */
    const DOMINIOS_EXCL = ['cormumel.cl', 'vivirsalud.cl', 'mercadopublico.cl', 'chilecompra.cl'];
    const RE_NO_REP = /^(?:no[-_.]?reply|no[-_.]?responder|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|notificaci|notifications?|avisos?|sistema|bounce|auto)/i;
    function correoExcluido(email) {
        const e = String(email || '').trim().toLowerCase(), p = e.split('@');
        if (p.length !== 2 || !p[0] || !p[1]) return true;
        if (RE_NO_REP.test(p[0])) return true;
        return DOMINIOS_EXCL.some(dom => p[1] === dom || p[1].endsWith('.' + dom));
    }
    function normalizarTelefonoCL(raw) {
        let d = String(raw || '').replace(/\D/g, '');
        if (d.startsWith('0056')) d = d.slice(2);
        if (d.startsWith('56') && d.length === 11) d = d.slice(2);
        if (d.length !== 9) return '';
        if (d[0] === '9') return `+56 9 ${d.slice(1, 5)} ${d.slice(5)}`;
        if (d[0] === '2') return `+56 2 ${d.slice(1, 5)} ${d.slice(5)}`;
        if (/^[3-7]/.test(d[0])) return `+56 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
        return '';
    }
    function extraerContactoCorreo(msg) {
        if (!msg) return null;
        const s = String(msg.de || msg.from || '').trim();
        const m = /([^<>\s,;"]+@[^<>\s,;"]+\.[a-z]{2,})/i.exec(s);
        if (!m) return null;
        const correo = m[1].toLowerCase();
        if (correoExcluido(correo)) return null;
        let nombre = s.replace(m[0], '').replace(/[<>"]/g, '').replace(/\s+/g, ' ').trim();
        if (nombre.includes('@') || nombre.length < 2) nombre = '';
        const lineas = [];
        for (const rawL of String(msg.cuerpo || msg.body || '').split(/\r?\n/)) {
            const l = rawL.trim();
            if (/^>/.test(l) || /^(el|on) .+(escribi|wrote)/i.test(l) || /^-{2,}\s*(mensaje|forwarded|original)/i.test(l) || (/^de:\s/i.test(l) && lineas.length > 2)) break;
            if (l) lineas.push(l);
        }
        const texto = lineas.join('\n'), telefonos = [], vistos = new Set();
        const addTel = (r) => { const t = normalizarTelefonoCL(r); if (t && !vistos.has(t) && telefonos.length < 6) { vistos.add(t); telefonos.push(t); } };
        const re56 = /(?:\+?56[\s.\-()]*)?(?:\(?0?9\)?[\s.\-]*\d{4}[\s.\-]*\d{4}|\(?0?2\)?[\s.\-]*\d{4}[\s.\-]*\d{4})/g;
        let mt;
        while ((mt = re56.exec(texto)) !== null) {
            const raw = mt[0], tiene56 = /\+?56/.test(raw), ctx = texto.slice(Math.max(0, mt.index - 22), mt.index);
            if (!tiene56 && !/(?:tel|fono|cel|m[oó]vil|whats|wsp|contacto|llamar|mesa|central|anexo|\(\d\)|\s\d{4}[\s.\-]\d{4})/i.test(ctx + raw)) continue;
            addTel(raw);
        }
        const reReg = /\+56[\s.\-()]*([3-7]\d)[\s.\-)]*(\d{3,4})[\s.\-]*(\d{4})/g;
        while ((mt = reReg.exec(texto)) !== null) addTel('56' + mt[1] + mt[2] + mt[3]);
        const cola = lineas.slice(Math.max(0, lineas.length - 18));
        const reTit = /\b(ejecutiv[oa]|jef[ea]|coordinador[a]?|asistente|gerente|vendedor[a]?|encargad[oa]|key\s+account|\bkam\b|analista|supervisor[a]?|representante|director[a]?|administrativ[oa])\b/i;
        const reArea = /\b(despacho|facturaci[oó]n|cobranza|log[ií]stica|licitaciones|ventas|comercial|atenci[oó]n\s+a\s+clientes?)\b/i;
        let cargo = '', area = '';
        for (const rawL of cola) {
            const l = rawL.replace(/^[\s\-–•|·]+|[\s\-–•|·]+$/g, '');
            if (!l || l.length < 4 || l.length > 80 || /@|https?:\/\/|www\.|\d{7,}/i.test(l)) continue;
            if (/^(saludos|atentamente|atte|estimad|gracias|favor|adjunto|env[ií]o|re:|fwd?:)/i.test(l)) continue;
            if (reTit.test(l)) { cargo = l; break; }
            if (!area && reArea.test(l)) area = l;
        }
        if (!cargo) cargo = area;
        return { correo, nombre: nombre.slice(0, 90), cargo, telefonos, fecha: msg.fecha || '', ordenes: Array.isArray(msg.ordenes) ? msg.ordenes.slice() : [] };
    }

    /** Puro: busca coincidencias exactas por OC, memo, SDC y CDP dentro del JSON ya devuelto por accion:"leer" (ocs + sueltos). */
    function buscarCorreosPrevios(datosBitacora, criterios) {
        const d = datosBitacora || {}, ocs = d.ocs || {}, sueltos = Array.isArray(d.sueltos) ? d.sueltos : [];
        const c = criterios || {};
        const kOC = claveOC(c.numeroOC || '');
        const aSetNum = (v) => {
            const arr = Array.isArray(v) ? v : (v == null ? [] : [v]);
            const s = new Set();
            arr.forEach(x => digs(x).forEach(n => { if (n && n !== '0') s.add(n); }));
            return s;
        };
        const memos = aSetNum(c.memos), sdcs = aSetNum(c.sdcs), cdps = aSetNum(c.cdps);
        const hayRef = memos.size + sdcs.size + cdps.size > 0;
        if (!kOC && !hayRef) return { total: 0, eventos: [], ultima: d.ultima || '', completo: !!d.completo, clavesUsadas: { oc: '', memos: [], sdcs: [], cdps: [] } };

        const vistos = new Map();
        const urlGmail = (hilo) => hilo ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(CUENTA)}#all/${encodeURIComponent(hilo)}` : '';
        const pushEv = (ev, motivo, prioridad) => {
            if (!ev || !ev.id) return;
            const prev = vistos.get(ev.id);
            if (prev && prev._prio <= prioridad) return;
            const cl = CLASES[ev.clase] || CLASES.otro;
            vistos.set(ev.id, {
                id: ev.id,
                fecha: ev.fecha || '',
                dir: ev.dir || 'RECIBIDO',
                reenviado: !!ev.reenviado,
                de: ev.de || '',
                para: ev.para || '',
                cc: ev.cc || '',
                asunto: ev.asunto || '',
                resumen: ev.resumen || '',
                adjuntos: Array.isArray(ev.adjuntos) ? ev.adjuntos.slice() : [],
                hilo: ev.hilo || '',
                gmailUrl: urlGmail(ev.hilo),
                clase: ev.clase || 'otro',
                claseTxt: cl[1],
                claseIco: cl[0],
                declara: ev.declara || '',
                refs: ev.refs || {},
                porHilo: !!ev.porHilo,
                motivo,
                _prio: prioridad
            });
        };

        if (kOC && ocs[kOC] && Array.isArray(ocs[kOC].eventos)) {
            ocs[kOC].eventos.forEach(ev => pushEv(ev, ev.porHilo ? `OC ${kOC} (mismo hilo)` : `OC ${kOC}`, 1));
        }
        if (hayRef) {
            const matchRef = (ev) => {
                const r = (ev && ev.refs) || {};
                const m = (r.memo || []).find(x => memos.has(String(parseInt(x, 10))));
                if (m) return 'memo ' + String(parseInt(m, 10));
                const s = (r.sdc || []).find(x => sdcs.has(String(parseInt(x, 10))));
                if (s) return 'SDC ' + String(parseInt(s, 10));
                const p = (r.cdp || []).find(x => cdps.has(String(parseInt(x, 10))));
                if (p) return 'CDP ' + String(parseInt(p, 10));
                return '';
            };
            sueltos.forEach(ev => {
                const mot = matchRef(ev);
                if (mot) pushEv(ev, mot, 2);
            });
            if (!kOC) {
                Object.keys(ocs).forEach(k => {
                    const evs = (ocs[k] && ocs[k].eventos) || [];
                    evs.forEach(ev => {
                        const mot = matchRef(ev);
                        if (mot) pushEv(ev, `${mot} (${k})`, 3);
                    });
                });
            }
        }
        const eventos = [...vistos.values()]
            .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))
            .map(({ _prio, ...rest }) => rest);
        return {
            total: eventos.length,
            eventos,
            ultima: d.ultima || '',
            completo: !!d.completo,
            clavesUsadas: { oc: kOC, memos: [...memos], sdcs: [...sdcs], cdps: [...cdps] }
        };
    }

    /** Puro. Qué documento es, por su nombre: OC, DIST (cuadro de distribución), TDR, GUIA, FACTURA o ''. El acta de recepción conforme no se usa al ingresar. */
    function clasificarAdjunto(nombre) {
        const n = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); if (!/\.(pdf|xlsx?|jpe?g|png)$/.test(n) || /^rc[\s_-]?\d{5}|recepcion/.test(n)) return '';
        if (/distribuci|\bcuadro\b/.test(n)) return 'DIST'; if (/terminos|\btdr\b|referencia/.test(n)) return 'TDR'; if (/factura|^fact?[\s_-]?\d/.test(n)) return 'FACTURA'; if (/guia|\bgde\b/.test(n)) return 'GUIA';
        return /\d{4}\d{3}\s?-\s?\d{1,5}\s?-\s?[a-z]{2}\d{2}/.test(n) || /orden.{0,4}compra|^oc[\s_-]?\d/.test(n) ? 'OC' : '';
    }
    /** Puro. De los correos de la orden, el archivo más nuevo de cada tipo y las guías o facturas. Un archivo que nombra otra orden no se toma. */
    function elegirAdjuntos(eventos, numeroOC) {
        const deNombre = (t) => { const m = /(\d{7})\s?-\s?(\d{1,5})\s?-\s?([a-z]{2}\d{2})/i.exec(String(t || '')); return m ? claveOC(`${m[1]}-${m[2]}-${m[3]}`) : ''; }, out = { OC: null, DIST: null, TDR: null, detalle: [] }, l = [], vistos = new Set();
        (eventos || []).slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).forEach(e => (e.adjuntos || []).forEach(nombre => { const tipo = clasificarAdjunto(nombre); if (tipo && !(tipo === 'TDR' && /\.xlsx?$/i.test(nombre))) l.push({ id: e.id, nombre, tipo, fecha: e.fecha || '', clave: deNombre(nombre) }); }));
        let k = claveOC(numeroOC || ''); if (!k) { const u = [...new Set(l.map(x => x.clave).filter(Boolean))]; if (u.length === 1) k = u[0]; else if (u.length > 1) return out; }
        l.forEach(x => { if (x.clave && k && x.clave !== k) return; if (x.tipo === 'OC' && !x.clave) return; const v = x.nombre.replace(/\s*\(\d+\)(?=\.\w+$)/, '').toLowerCase(); if (x.tipo === 'GUIA' || x.tipo === 'FACTURA') { if (!vistos.has(v)) { vistos.add(v); out.detalle.push(x); } } else if (!out[x.tipo]) out[x.tipo] = x; });
        out.detalle = out.detalle.slice(0, 6); return out;
    }
    /** Trae un adjunto del correo como archivo. Con un script antiguo la respuesta no trae el archivo: se avisa qué falta. */
    async function traerAdjunto(id, nombre) {
        if (!cfg.url || !cfg.token) await cargarCfg(); const r = await Promise.race([llamar('adjunto', { id, nombre }), new Promise((_, rej) => setTimeout(() => rej(new Error('El correo tardó demasiado en responder.')), 45000))]);
        if (!r.datos) { const e = new Error('Falta pegar en Google el código nuevo del script (Bitácora → Configurar).'); e.antiguo = true; throw e; }
        const b = atob(r.datos), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); const ext = nombre.split('.').pop().toLowerCase();
        return new File([u], nombre, { type: { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', png: 'image/png' }[ext] || 'image/jpeg' });
    }
    /** Trae solo las tablas de cuadro de distribución de un correo conocido (acción 'cuadro', script v7+). Con script v6 avisa sin romper lo demás. */
    async function traerCuadro(id) {
        if (!cfg.url || !cfg.token) await cargarCfg();
        const r = await Promise.race([llamar('cuadro', { id }), new Promise((_, rej) => setTimeout(() => rej(new Error('El correo tardó demasiado en responder.')), 25000))]);
        if (!Array.isArray(r.tablas)) { const e = new Error('Falta pegar en Google el código nuevo del script (Bitácora → Configurar).'); e.antiguo = true; throw e; }
        return { tablas: r.tablas, fecha: r.fecha || '', scriptVersion: Number(r.scriptVersion) || SCRIPT_VERSION_ACTUAL };
    }
    const sinMarca = (t) => String(t || '').replace(/\s*\[\[REENVIADO\]\]\s*/g, '\n\n');
    /** Puro: extrae propuestas (plazos, aceptación, multas) desde correos previos ya filtrados, siempre con texto de origen. */
    function extraerPropuestasDeCorreos(eventos, extraerFn) {
        const fn = typeof extraerFn === 'function' ? extraerFn : (window.SAR_Lector && window.SAR_Lector.extraerCorreo);
        if (!fn || !Array.isArray(eventos) || !eventos.length) return [];
        const out = [], vistos = new Set();
        const add = (campo, valor, origen, ev, nota) => {
            const k = `${campo}|${String(valor)}`;
            if (vistos.has(k)) return;
            vistos.add(k);
            out.push({ campo, valor, origen: origen || sinMarca(ev.resumen) || ev.asunto || '', fuente: 'Correo previo', fecha: ev.fecha || '', asunto: ev.asunto || '', gmailUrl: ev.gmailUrl || '', nota: nota || '' });
        };
        /* Solo hechos: «deberá ser aceptada», «una vez aceptada», «la factura fue aceptada», «no ha sido aceptada» o «¿fue aceptada?» no confirman nada (4.412). */
        const reConfirmaAcep = /\b(?:orden(?:\s+de\s+compra)?\s+aceptada|aceptada\s+por\s+el\s+proveedor|oc\s+aceptada|(?:ha\s+sido|fue)\s+aceptada|(?:hemos|he)\s+aceptado\s+(?:la\s+)?(?:orden|oc))\b/i;
        const reNoConfirma = /\b(?:para\s+aceptar|por\s+aceptar|pendiente\s+de\s+aceptaci[oó]n|debe\s+aceptar|plazo\s+(?:de|para)\s+aceptar|rechazad[ao])\b|\b(?:no|sin|a[uú]n|todav[ií]a|tampoco|si|cuando|una\s+vez|deber[aá]n?|deben?|tiene\s+que|debiera|sea|ser|luego\s+de|despu[eé]s\s+de|desde\s+que)\b[^.\n]{0,60}acept|factura[^.\n]{0,40}acept|acept[^.\n]{0,60}\?/i;
        const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
        /** La frase que afirma la aceptación y, si la dice, su fecha: «fue aceptada el lunes 13/07/2026», «el 05.10.2026». null si ninguna frase lo afirma. */
        const aceptacionEn = (texto, anio) => {
            for (const fr of String(texto || '').replace(/(\d)\.(?=\d)/g, '$1/').split(/(?<=[.!?])\s+|\n{2,}/)) {
                const f = fr.replace(/\s+/g, ' ').trim(), m = reConfirmaAcep.exec(f); if (!m || reNoConfirma.test(f)) continue;
                const r = f.slice(m.index, m.index + 110), x = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/.exec(r), y = x ? null : new RegExp('\\b(\\d{1,2}) de (' + MES.join('|') + ')(?: (?:de|del) (\\d{4}))?', 'i').exec(r), d = x || y; if (!d || /entreg|despach|lleg/i.test(r.slice(0, d.index))) return { frase: f, fecha: '' };
                let a = Number(d[3] || anio); if (a < 100) a += 2000; const mm = x ? Number(x[2]) : MES.indexOf(y[2].toLowerCase()) + 1, iso = `${a}-${String(mm).padStart(2, '0')}-${String(Number(d[1])).padStart(2, '0')}`; return { frase: f, fecha: mm >= 1 && mm <= 12 && Number(d[1]) <= 31 ? iso : '' };
            }
            return null;
        };
        eventos.forEach(ev => {
            const res = sinMarca(ev.resumen), txt = [ev.asunto || '', res].filter(Boolean).join('\n');
            const ex = fn(txt) || {}, org = ex.origenes || {};
            if (ex.aceptarHoras) add('aceptarHoras', ex.aceptarHoras, org.aceptarHoras, ev);
            if (ex.entregaDias) add('entregaDias', ex.entregaDias, org.entregaDias, ev);
            if (ex.aceptada) add('aceptada', ex.aceptada, org.aceptada, ev);
            else if (ev.fecha) {
                const iso = diaChile(ev.fecha), ac = aceptacionEn(txt, iso.slice(0, 4)), interno = ev.dir === 'ENVIADO' || /@cormumel\.cl/i.test(ev.de || '');
                /* Con fecha escrita, esa vale. Sin fecha, solo si lo dice el proveedor: ese correo es el aviso. Un comentario interno sin fecha no dice cuándo fue. */
                if (ac && ac.fecha && ac.fecha <= iso) add('aceptada', ac.fecha, ac.frase.slice(0, 240), ev, 'Fecha escrita en el correo');
                else if (ac && !ac.fecha && !interno && /^\d{4}-\d{2}-\d{2}$/.test(iso)) add('aceptada', iso, ac.frase.slice(0, 240), ev, 'Fecha del correo que confirma la aceptación');
            }
            if (ex.multas) add('multas', ex.multas, org.multas, ev);
            if (ex.contraparte) add('contraparte', ex.contraparte, org.contraparte, ev);
            if (ex.horario) add('horario', ex.horario, org.horario, ev);
        });
        return out;
    }

    async function actualizar(forzar) {
        if (cargando) return;
        cargando = true; error = ''; pintar();
        try {
            await cargarOrdenes();
            if (cfg.url && cfg.token) {
                correos = marcarVersionScript(await llamar(forzar ? 'revisar' : 'leer'));
                lecturaEn = Date.now();
            }
        } catch (e) { error = 'No se pudo leer el correo: ' + (e.message || e); }
        cargando = false; armarCasos(); pintar();
    }
    async function abrir() {
        const r = root(); if (!r) return;
        r.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando la bitácora…') : 'Cargando…';
        await cargarCfg(); cargando = false; error = '';
        try {
            await cargarOrdenes();
            if (cfg.url && cfg.token) {
                correos = marcarVersionScript(await llamar('leer'));
                lecturaEn = Date.now();
            }
        } catch (e) { error = 'No se pudo leer el correo: ' + (e.message || e); }
        armarCasos(); pintar();
    }
    window.SAR_Bitacora = { abrir, codigoConClaves, cargarCorreoLectura, configurar, urlScript: async () => { if (!cfg.url) await cargarCfg(); return cfg.url; }, calcularCaso, analizar, claveOC, buscarCorreosPrevios, extraerPropuestasDeCorreos, clasificarAdjunto, elegirAdjuntos, traerAdjunto, traerCuadro, leerDatosCache, actualizarDatosCache, extraerContactoCorreo, correoExcluido, normalizarTelefonoCL, esScriptAntiguo: () => scriptAntiguo, SCRIPT_VERSION: SCRIPT_VERSION_ACTUAL, SCRIPT_BITACORA };
    if (typeof module !== 'undefined') module.exports = window.SAR_Bitacora;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
