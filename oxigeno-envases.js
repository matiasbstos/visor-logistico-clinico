/* ==========================================================================
   OXÍGENO · CILINDROS QUE LLEGAN Y QUE SE VAN (v21.375, DECISIONES 4.409)
   La hoja «Control de envases» del proveedor dentro del ingreso de la guía o factura: códigos llenos que llegan y vacíos que se van.
   Un solo guardado: el documento, el estado de cada cilindro y su historial van en la misma transacción. O queda todo, o no queda nada.
   También se puede usar sin factura, desde «Balones y Préstamos» → «Llegada de cilindros».
   Datos: Equipos_Oxigeno/{id} (+ propio, ultimoDocumento) y su bitácora Eventos; Contadores/oxi-envases-<proveedor>-<N° control> evita guardar la misma hoja dos veces.
   window.SAR_OxiEnvases = { leerCodigos, clave, planificar, panel, preparar, abrir, alTerminar }   (las tres primeras son puras)
   ========================================================================== */
(function (window, document) {
    'use strict';
    const fs = () => window.firebaseFirestore, db = () => window.firebaseDb, O = () => window.SAR_Oxigeno;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v) => Number(v) || 0;
    const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
    const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || 'Usuario'; };
    const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const slug = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    const SEDE = 'SAR', TOPE = 60;

    // ---------------- lógica pura ----------------
    /** El mismo cilindro aunque se escriba con guion, espacio o minúsculas: «HG 2897-07» = «hg289707». */
    const clave = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    /** Letras y números que se confunden al copiar a mano: O/0, I/1, S/5, B/8, Z/2. */
    const parecida = (t) => clave(t).replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
    /** Uno por línea, o separados por coma o punto y coma. */
    function leerCodigos(texto) {
        const v = new Set(), out = []; String(texto || '').split(/[\n\r\t,;]+/).map(x => x.trim().toUpperCase().replace(/\s+/g, ' ')).forEach(x => { const k = clave(x); if (k.length >= 3 && !v.has(k)) { v.add(k); out.push(x); } }); return out;
    }
    const TXT = { LLENO: 'lleno en el SAR', VACIO: 'vacío en el SAR', EN_RECARGA: 'en recarga', FUERA_SERVICIO: 'fuera de servicio' };
    /** Qué pasará con cada código, según cómo figura hoy. fila = { codigo, estado: 'LLENO'|'VACIO', propio }. nivel: ok | nuevo | aviso | error. Con un error no se guarda nada. */
    function planificar(equipos, llegan, seVan) {
        const idx = new Map(), par = new Map(); (equipos || []).forEach(e => { const k = clave(e.serie); if (!idx.has(k)) idx.set(k, e); const p = parecida(e.serie); if (!par.has(p)) par.set(p, e); });
        const dentro = new Set((llegan || []).map(x => clave(x.codigo))), fuera = new Set((seVan || []).map(x => clave(x.codigo))), usadas = new Set();
        const una = (f, sale) => {
            const k = clave(f.codigo), e = idx.get(k) || null, est = e ? e.estado : '', base = { k, sale, codigo: f.codigo, estado: f.estado === 'VACIO' ? 'VACIO' : 'LLENO', propio: !!f.propio, gas: f.gas || '', capacidad: f.capacidad || '', equipo: e };
            const mal = (texto) => ({ ...base, nivel: 'error', texto }), clv = (sale ? 'S' : 'L') + k; if (usadas.has(clv)) return mal('Está repetido.'); usadas.add(clv);
            if (dentro.has(k) && fuera.has(k)) return mal('Está en las dos listas: llega y se va.');
            if (e && est === 'PRESTADO') return mal(`Figura entregado a ${e.prestadoA || e.ubicacion || 'otro centro'}. Registra primero su devolución.`);
            if (e && est === 'FUERA_SERVICIO') return mal('Figura fuera de servicio. Revísalo antes.');
            if (!e) { const o = par.get(parecida(f.codigo)); const dud = o && !dentro.has(clave(o.serie)) && !fuera.has(clave(o.serie)) ? ` ¿Será ${o.serie}, que ya existe?` : ''; return { ...base, nivel: dud ? 'aviso' : 'nuevo', accion: sale ? 'ALTA_Y_SALE' : 'ALTA', texto: (sale ? 'No estaba en el registro: se anota y sale.' : 'Nuevo: se agrega al registro.') + dud }; }
            if (sale) return est === 'EN_RECARGA' ? mal('Ya figura en recarga, no en el SAR.') : { ...base, nivel: 'ok', accion: 'SALE', texto: `Figura ${TXT[est] || est}: pasa a recarga.` };
            if (base.estado === 'VACIO') return est === 'EN_RECARGA' ? { ...base, nivel: 'aviso', accion: 'VUELVE_VACIO', texto: 'Estaba en recarga y vuelve vacío.' } : mal(`Ya figura ${TXT[est] || est}.`);
            return est === 'LLENO' ? { ...base, nivel: 'aviso', accion: 'LLEGA', texto: 'Ya figura lleno en el SAR: faltó anotar su salida. Se registra la recarga.' } : { ...base, nivel: 'ok', accion: 'LLEGA', texto: `Figura ${TXT[est] || est}: queda lleno en el SAR.` };
        };
        const filas = (llegan || []).map(f => una(f, false)).concat((seVan || []).map(f => una(f, true)));
        return { filas, errores: filas.filter(f => f.nivel === 'error').length, llegan: (llegan || []).length, seVan: (seVan || []).length };
    }
    /** Puro. Cambios y eventos de una fila ya planificada. */
    function efectos(f, d) {
        const doc = { proveedor: d.proveedor || '', documento: d.documento || '', control: d.control || '' }, e = f.equipo || {}, pie = [d.documento ? d.documento : '', d.control ? `control de envases ${d.control}` : ''].filter(Boolean).join(', '), det = (t) => pie ? `${t} (${pie})` : t;
        const ev = (tipo, detalle, a, b, lugar) => ({ tipo, fecha: d.fecha, detalle: det(detalle), ...doc, estadoAnterior: a, estadoNuevo: b, ubicacion: lugar }), prov = d.proveedor || 'Proveedor', comun = { ultimoDocumento: d.documento || '', ...(f.propio ? { propio: true } : {}), ...(d.proveedor && !f.propio ? { proveedor: d.proveedor } : {}), ...(f.equipo && !f.equipo.capacidad && (f.capacidad || d.capacidad) ? { capacidad: f.capacidad || d.capacidad } : {}) };
        const nuevo = (estado, ubicacion) => ({ serie: f.codigo, tipo: 'Oxígeno portátil', gas: f.gas || d.gas, capacidad: f.capacidad || d.capacidad, estado, ubicacion, prestadoA: '', recargas: 0, ultimaRecarga: estado === 'LLENO' ? d.fecha : '', proveedor: d.proveedor || '', observacion: '', propio: !!f.propio, ultimoDocumento: d.documento || '' });
        if (f.accion === 'ALTA') return { nuevo: nuevo(f.estado, SEDE), eventos: [ev('ALTA', `Llegó ${f.estado === 'LLENO' ? 'lleno' : 'vacío'}`, '', f.estado, SEDE)] };
        if (f.accion === 'ALTA_Y_SALE') return { nuevo: nuevo('EN_RECARGA', prov), eventos: [ev('ALTA', 'Estaba en el SAR sin registrar', '', f.estado, SEDE), ev('ENVIO_RECARGA', `Se fue ${f.estado === 'LLENO' ? 'lleno' : 'vacío'}`, f.estado, 'EN_RECARGA', prov)] };
        if (f.accion === 'SALE') return { cambios: { estado: 'EN_RECARGA', ubicacion: prov, prestadoA: '', ...comun }, eventos: [ev('ENVIO_RECARGA', `Se fue ${f.estado === 'LLENO' ? 'lleno' : 'vacío'}`, e.estado, 'EN_RECARGA', prov)] };
        if (f.accion === 'VUELVE_VACIO') return { cambios: { estado: 'VACIO', ubicacion: SEDE, prestadoA: '', ...comun }, eventos: [ev('LLEGA_VACIO', 'Volvió vacío', e.estado, 'VACIO', SEDE)] };
        return { cambios: { estado: 'LLENO', ubicacion: SEDE, prestadoA: '', ultimaRecarga: d.fecha, recargas: num(e.recargas) + 1, ...comun }, eventos: [ev('RECARGA_OK', e.estado === 'LLENO' ? 'Llegó lleno; no estaba anotada su salida' : 'Llegó lleno', e.estado, 'LLENO', SEDE)] };
    }

    // ---------------- guardado ----------------
    async function traerEquipos() { const f = fs(), l = [], sn = await f.getDocs(f.collection(db(), 'Equipos_Oxigeno')); sn.forEach(x => l.push({ id: x.id, ...x.data() })); return l; }
    /** Prepara el guardado para usarlo dentro de una transacción: primero leer(tx), después escribir(tx). Vuelve a calcular con los datos del momento: si otra persona movió un cilindro, avisa y no guarda nada. */
    function preparar(d) {
        const f = fs(), col = f.collection(db(), 'Equipos_Oxigeno'), plan = planificar(d.equipos, d.llegan, d.seVan), total = plan.filas.length; if (!total) return null;
        if (plan.errores) throw new Error('Hay cilindros con problemas: corrígelos o quítalos.'); if (total > TOPE) throw new Error(`Son ${total} cilindros. Guarda hasta ${TOPE} por vez.`);
        const sinCap = plan.filas.find(x => /^ALTA/.test(x.accion) && !x.capacidad && !d.capacidad); if (sinCap) throw new Error(`Indica qué envase es el cilindro ${sinCap.codigo}: falta la capacidad.`);
        const ctrClave = clave(d.control).toLowerCase();
        const ctrRef = ctrClave ? f.doc(f.collection(db(), 'Contadores'), `oxi-envases-${slug(d.proveedor).slice(0, 30)}-${ctrClave}`) : null;
        const ocupados = new Set((d.equipos || []).map(e => e && e.id).filter(Boolean));
        const idLibre = (cod) => { const b = (slug(cod) || clave(cod).toLowerCase()).slice(0, 56); if (!ocupados.has(b)) return b; let k = 2; while (ocupados.has(`${b}-${k}`)) k++; return `${b}-${k}`; };
        const refs = plan.filas.map(x => {
            const id = x.equipo ? x.equipo.id : idLibre(x.codigo); ocupados.add(id);
            const altId = !x.equipo ? clave(x.codigo).toLowerCase().slice(0, 60) : '';
            const altRef = altId && altId !== id && !ocupados.has(altId) ? f.doc(col, altId) : null;
            return { id, ref: f.doc(col, id), altId, altRef };
        }); let fin = null;
        const enResumen = (x) => ({ serie: x.equipo ? x.equipo.serie : x.codigo, estado: x.estado, propio: x.propio, capacidad: (x.equipo && x.equipo.capacidad) || x.capacidad || d.capacidad || '', gas: (x.equipo && x.equipo.gas) || x.gas || d.gas || '' });
        return {
            async leer(tx) {
                if (ctrRef) { const c = await tx.get(ctrRef); if (c.exists()) throw new Error(`El control de envases ${d.control} ya está registrado (${(c.data() || {}).documento || 'sin documento'}).`); }
                const vivos = [], vistos = new Set();
                for (let i = 0; i < refs.length; i++) {
                    const r = refs[i], pf = plan.filas[i], esNuevo = pf.accion === 'ALTA' || pf.accion === 'ALTA_Y_SALE';
                    const s = await tx.get(r.ref);
                    if (s.exists()) {
                        const dt = s.data() || {};
                        if (esNuevo && clave(dt.serie) !== pf.k) throw new Error(`El cilindro ${pf.codigo} no se puede guardar en ${r.id} porque ya existe ${dt.serie || r.id}. Recarga la lista e inténtalo de nuevo.`);
                        if (!vistos.has(r.id)) { vivos.push({ id: r.id, ...dt }); vistos.add(r.id); }
                    }
                    if (r.altRef) {
                        const a = await tx.get(r.altRef);
                        if (a.exists() && clave((a.data() || {}).serie) === pf.k && !vistos.has(r.altId)) { vivos.push({ id: r.altId, ...a.data() }); vistos.add(r.altId); }
                    }
                }
                fin = planificar(vivos, d.llegan, d.seVan);
                const m = fin.filas.find((x, i) => x.nivel === 'error' || x.accion !== plan.filas[i].accion);
                if (m) throw new Error(`El cilindro ${m.codigo} cambió mientras llenabas esto: ${m.texto} Revisa la lista y guarda de nuevo.`);
                if (d.documento) {
                    const docK = clave(d.documento);
                    const dup = fin.filas.find(x => !x.sale && x.equipo && x.equipo.estado === 'LLENO' && x.equipo.ultimoDocumento && clave(x.equipo.ultimoDocumento) === docK);
                    if (dup) throw new Error(`El cilindro ${dup.codigo} ya fue registrado en ${d.documento}.`);
                }
            },
            escribir(tx) {
                fin.filas.forEach((x, i) => {
                    const r = efectos(x, d); if (r.nuevo) tx.set(refs[i].ref, { ...r.nuevo, creadoPor: usuario(), creadoEn: f.serverTimestamp() }); else tx.update(refs[i].ref, { ...r.cambios, updatedAt: f.serverTimestamp() });
                    r.eventos.forEach(e => tx.set(f.doc(f.collection(db(), 'Equipos_Oxigeno', refs[i].id, 'Eventos')), { ...e, usuario: usuario(), creadoEn: f.serverTimestamp() }));
                });
                if (ctrRef) tx.set(ctrRef, { tipo: 'oxi-envases', control: d.control, proveedor: d.proveedor || '', documento: d.documento || '', fecha: d.fecha, llegan: plan.llegan, seVan: plan.seVan, usuario: usuario(), updatedAt: f.serverTimestamp() });
            },
            resumen: { control: d.control || '', fecha: d.fecha, llegan: plan.filas.filter(x => !x.sale).map(enResumen), seVan: plan.filas.filter(x => x.sale).map(enResumen) },
            proveedor: d.proveedor || '', documento: d.documento || '',
            etiquetas: plan.filas.map((x, i) => ({ x, i })).filter(o => !o.x.sale).map(({ x, i }) => ({ id: refs[i].id, serie: x.equipo ? x.equipo.serie : x.codigo, gas: (x.equipo && x.equipo.gas) || x.gas || d.gas, capacidad: (x.equipo && x.equipo.capacidad) || x.capacidad || d.capacidad, proveedor: d.proveedor || '', estado: x.estado, ultimaRecarga: x.estado === 'LLENO' ? d.fecha : ((x.equipo && x.equipo.ultimaRecarga) || '') }))
        };
    }

    // ---------------- pantalla ----------------
    const CAPS = ['0,5 m³', '1 m³', '2 m³', '3 m³', '5 m³', '6 m³', '10 m³'];
    /** Dibuja el apartado dentro de host. Devuelve { listo, datos(extra), hay() }. */
    function panel(host, op) {
        op = op || {}; const st = { llegan: [], seVan: [], equipos: [], cargado: false, error: '' }, q = (s) => host.querySelector(s), gases = [...new Set(((O() && O().GASES) || ['Oxígeno medicinal']).concat(['Nitrógeno', 'CO2', 'Argón', 'Acetileno', 'Gas MIG']))];
        host.innerHTML = `<div class="oxe"><div class="oxe-cab"><div><h4>Cilindros que llegan y que se van</h4><p>Copia los códigos de la hoja «Control de envases». Si no hubo cilindros, déjalo vacío.</p></div><b class="oxe-tot" id="oxe-tot" aria-live="polite"></b></div>
            <div class="oxe-datos"><label class="act-l">N° de control de envases<input id="oxe-control" autocomplete="off" inputmode="numeric" placeholder="Ej: 020042"></label><label class="act-l">Fecha<input id="oxe-fecha" type="date" value="${esc(hoy())}" max="${esc(hoy())}"></label>
                </div>
            <div class="oxe-env"><b>¿Qué envase es?</b><label class="act-l">Gas<select id="oxe-gas">${gases.map(g => `<option>${esc(g)}</option>`).join('')}</select></label><label class="act-l">Capacidad<input id="oxe-cap" list="oxe-caps" autocomplete="off" placeholder="Ej: 6 m³"><datalist id="oxe-caps">${CAPS.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label><p>Vale para todos los cilindros nuevos. Si uno es distinto, cámbialo en su línea.</p></div>
            <div class="oxe-cols">${[['llegan', 'Llegan', 'LLENO', 'ph-arrow-down'], ['seVan', 'Se van', 'VACIO', 'ph-arrow-up']].map(([k, t, e, i]) => `<section class="oxe-col" data-lado="${esc(k)}"><h5><i class="ph-bold ${esc(i)}" aria-hidden="true"></i> ${esc(t)} <b data-n></b><label>Cantidad en la hoja<input data-cant type="number" min="0" max="60" step="1" inputmode="numeric"></label></h5><p class="oxe-cuadra" data-cuadra></p>
                <div class="oxe-add"><input data-cod autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Código de un cilindro: ${esc(t)}" placeholder="Escribe o escanea el código"><button type="button" class="btn btn-outline" data-agregar="${esc(e)}">Agregar</button></div><div data-rapidos></div><ul data-lista></ul></section>`).join('')}</div></div>`;
        const col = (k) => host.querySelector(`[data-lado="${k}"]`), capDe = (t) => (O() && O().normCap ? O().normCap(t) : String(t || '').trim());
        /** Compara lo anotado con la cantidad que dice la hoja. { ok, texto } */
        const cuadra = (k) => { const v = col(k).querySelector('[data-cant]').value, n = st[k].length; if (v === '') return { ok: true, texto: '' }; const h = Number(v); return h === n ? { ok: true, texto: n ? `Cuadra con la hoja: ${n}.` : '' } : { ok: false, texto: h > n ? `La hoja dice ${h}: ${h - n === 1 ? 'falta 1' : `faltan ${h - n}`} por anotar.` : `La hoja dice ${h} y anotaste ${n}: ${n - h === 1 ? 'sobra 1' : `sobran ${n - h}`}.` }; };
        const pintarCuadra = (k) => { const r = cuadra(k), e = col(k).querySelector('[data-cuadra]'); e.textContent = r.texto; e.className = `oxe-cuadra ${r.ok ? 'oxe-cuadra--ok' : 'oxe-cuadra--mal'}`; };
        const opcs = (l, v) => [...new Set(l.concat(v).filter(Boolean))].map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('');
        function pintar() {
            const p = planificar(st.equipos, st.llegan, st.seVan), n = (x, a, b) => `${Number(x)} ${x === 1 ? a : b}`;
            q('#oxe-tot').textContent = p.filas.length ? `${n(p.llegan, 'llega', 'llegan')}, ${n(p.seVan, 'se va', 'se van')}` : '';
            ['llegan', 'seVan'].forEach(k => {
                const c = col(k), l = p.filas.filter(f => f.sale === (k === 'seVan')); c.querySelector('[data-n]').textContent = l.length || '';
                c.querySelector('[data-lista]').innerHTML = l.map((f, i) => `<li class="oxe-f oxe-f--${esc(f.nivel)}"><div class="oxe-f1"><b>${esc(f.equipo ? f.equipo.serie : f.codigo)}</b>
                    <select data-est="${Number(i)}" aria-label="Estado de ${esc(f.codigo)}"><option value="LLENO"${f.estado === 'LLENO' ? ' selected' : ''}>Lleno</option><option value="VACIO"${f.estado === 'VACIO' ? ' selected' : ''}>Vacío</option></select>
                    <label><input type="checkbox" data-propio="${Number(i)}"${f.propio ? ' checked' : ''}> Del SAR</label><button type="button" data-quitar="${Number(i)}" aria-label="Quitar ${esc(f.codigo)}">×</button></div>${f.equipo ? `<span class="oxe-e">${esc([f.equipo.gas || 'Oxígeno medicinal', f.equipo.capacidad].filter(Boolean).join(', '))}</span>` : st.cargado && f.nivel !== 'error' ? `<div class="oxe-e"><select data-gas="${Number(i)}" aria-label="Gas de ${esc(f.codigo)}">${/* guardian-ok: opcs escapa */ opcs(gases, f.gas || q('#oxe-gas').value)}</select><select data-cap="${Number(i)}" aria-label="Capacidad de ${esc(f.codigo)}"><option value="">¿Capacidad?</option>${/* guardian-ok: opcs escapa */ opcs(CAPS, f.capacidad || capDe(q('#oxe-cap').value))}</select></div>` : ''}<small>${st.cargado ? esc(f.texto) : esc(st.error || 'Buscando en el registro…')}</small></li>`).join(''); pintarCuadra(k);
            });
            const en = new Set(st.llegan.concat(st.seVan).map(x => clave(x.codigo))), vac = st.equipos.filter(e => e.estado === 'VACIO' && !en.has(clave(e.serie))).slice(0, 30);
            col('seVan').querySelector('[data-rapidos]').innerHTML = vac.length ? `<div class="oxe-rap"><span>Vacíos en el SAR:</span>${vac.map(e => `<button type="button" data-rapido="${esc(e.id)}">${esc(e.serie)}</button>`).join('')}</div>` : '';
        }
        const agregar = (k, texto, estado) => {
            const l = leerCodigos(texto), ya = new Set(st[k].map(x => clave(x.codigo))), rep = []; if (!l.length) { if (String(texto || '').trim()) toast('Código muy corto', 'Escribe al menos 3 letras o números.', 'warning'); return false; }
            l.forEach(c => { const id = clave(c); if (ya.has(id)) { rep.push(c); return; } ya.add(id); const e = st.equipos.find(x => clave(x.serie) === id); st[k].push({ codigo: c, estado, propio: !!(e && e.propio) }); });
            if (rep.length) toast('Ya estaba en la lista', rep.join(', '), 'info'); pintar(); return true;
        };
        ['llegan', 'seVan'].forEach(k => {
            const c = col(k), inp = c.querySelector('[data-cod]'), est = c.querySelector('[data-agregar]').dataset.agregar, ok = () => { if (agregar(k, inp.value, est)) inp.value = ''; inp.focus(); };
            c.querySelector('[data-agregar]').addEventListener('click', ok); inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
            inp.addEventListener('paste', (e) => { const t = (e.clipboardData || { getData: () => '' }).getData('text'); if (/[\n\t,;]/.test(t)) { e.preventDefault(); agregar(k, t, est); inp.value = ''; } });
            c.addEventListener('change', (e) => { const s = e.target; if (s.dataset.est != null) { st[k][s.dataset.est].estado = s.value; pintar(); } else if (s.dataset.propio != null) st[k][s.dataset.propio].propio = s.checked; else if (s.dataset.gas != null) st[k][s.dataset.gas].gas = s.value; else if (s.dataset.cap != null) st[k][s.dataset.cap].capacidad = s.value; });
            c.querySelector('[data-cant]').addEventListener('input', () => pintarCuadra(k));
            c.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.quitar != null) { st[k].splice(Number(b.dataset.quitar), 1); pintar(); } else if (b.dataset.rapido) { const x = st.equipos.find(y => y.id === b.dataset.rapido); if (x) agregar(k, x.serie, 'VACIO'); } });
        });
        async function cargar() { try { st.equipos = await (op.traer || traerEquipos)(); st.cargado = true; st.error = ''; st.llegan.concat(st.seVan).forEach(f => { const e = st.equipos.find(x => clave(x.serie) === clave(f.codigo)); if (e && e.propio) f.propio = true; }); } catch (e) { st.cargado = false; st.error = 'No se pudo leer el registro de cilindros.'; } pintar(); }
        ['#oxe-gas', '#oxe-cap'].forEach(x => q(x).addEventListener('change', pintar));
        pintar(); const listo = cargar();
        return {
            listo, recargar: cargar, hay: () => st.llegan.length + st.seVan.length > 0,
            /** Datos listos para preparar(). Si quedó un código escrito sin agregar, lo dice: no se pierde en silencio. */
            datos(extra) {
                const suelto = [...host.querySelectorAll('[data-cod]')].map(i => i.value.trim()).find(Boolean); if (suelto) throw new Error(`Falta agregar el código ${suelto} (o bórralo).`);
                if (!this.hay()) { const c0 = ['llegan', 'seVan'].map(cuadra).find(r => !r.ok); if (c0) throw new Error(`Cilindros: ${c0.texto}`); if (q('#oxe-control').value.trim()) throw new Error('Escribiste el N° de control de envases, pero ningún cilindro.'); return null; }
                if (!st.cargado) throw new Error('No se pudo leer el registro de cilindros. Revisa la conexión e inténtalo de nuevo.');
                [['llegan', 'que llegan'], ['seVan', 'que se van']].forEach(([k, t]) => { const r = cuadra(k); if (!r.ok) throw new Error(`Cilindros ${t}: ${r.texto} Complétalos o corrige la cantidad.`); });
                const fecha = q('#oxe-fecha').value; if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoy()) throw new Error('Revisa la fecha de los cilindros: debe ser hoy o antes.');
                return { equipos: st.equipos, llegan: st.llegan.map(x => ({ ...x })), seVan: st.seVan.map(x => ({ ...x })), control: q('#oxe-control').value.trim(), fecha, gas: q('#oxe-gas').value, capacidad: capDe(q('#oxe-cap').value), ...(extra || {}) };
            }
        };
    }
    function ventana(titulo, html) {
        const ov = document.createElement('div'); ov.className = 'cierre-overlay oxf-overlay';
        ov.innerHTML = `<div class="cierre-box oxf-modal oxf-modal-xl" role="dialog" aria-modal="true" aria-label="${esc(titulo)}"><div class="oxf-m-head"><h3>${esc(titulo)}</h3><button type="button" class="btn btn-outline btn-sm" data-x aria-label="Cerrar">✕</button></div><div class="oxf-m-body">${html}</div></div>`;   /* guardian-ok: html lo arma este archivo con esc() */
        document.body.appendChild(ov); ov.querySelector('[data-x]').addEventListener('click', () => ov.remove()); return ov;
    }
    /** Lo que sigue después de guardar: etiquetas de los que llegaron y, si viene de una factura, la recepción conforme. */
    function alTerminar(p, otra) {
        if (O() && O().recargar) O().recargar(); if (window.SAR_OxiConforme) window.SAR_OxiConforme.avisarLlegada(p.resumen, p.proveedor, p.documento); const l = p.etiquetas, s = p.resumen.seVan.length, n = l.length;
        const ov = ventana('Cilindros registrados', `<p class="oxe-fin">${n === 1 ? 'Llegó 1 cilindro' : `Llegaron ${Number(n)} cilindros`} y ${s === 1 ? 'se fue 1' : `se fueron ${Number(s)}`}.</p><div class="cierre-acciones"><button type="button" class="btn btn-outline" data-fin>Cerrar</button>${otra ? `<button type="button" class="btn btn-outline" data-otra>${esc(otra.t)}</button>` : ''}${n ? `<button type="button" class="btn btn-primary" data-etq>Etiquetas: imprimir o dejar para después</button>` : ''}</div>`);
        ov.firstElementChild.classList.replace('oxf-modal-xl', 'oxe-corta'); ov.querySelector('[data-fin]').addEventListener('click', () => ov.remove()); const b = ov.querySelector('[data-otra]'); if (b) b.addEventListener('click', () => { otra.f(); });
        const e = ov.querySelector('[data-etq]'); if (e) { e.focus(); e.addEventListener('click', () => { const P = window.SAR_Precintos; if (!P || !P.abrirOxigeno) { toast('Etiquetas', 'El módulo de precintos aún no carga. Inténtalo de nuevo.', 'warning'); return; } P.abrirOxigeno(l, { marcadas: true }); const mp = document.getElementById('modal-precinto'), t = null; if (mp) mp.style.zIndex = String((Number(getComputedStyle(ov).zIndex) || 10000) + 1); if (t) t.click(); }); }
    }
    /** Sin factura: la hoja sola, para cuando el documento llega después. */
    function abrir() {
        const ov = ventana('Llegada de cilindros', `<div class="oxe-datos"><label class="act-l">Proveedor<input id="oxe-prov" list="oxe-provs" autocomplete="off" placeholder="Quién trae y retira los cilindros"><datalist id="oxe-provs"></datalist></label><label class="act-l">Guía o factura (si ya la tienes)<input id="oxe-doc" autocomplete="off" placeholder="Ej: 956"></label></div><div id="oxe-host"></div><p class="cierre-error" id="oxe-err"></p><div class="cierre-acciones"><button type="button" class="btn btn-outline" data-no>Cancelar</button><button type="button" class="btn btn-primary" data-ok>Guardar cilindros</button></div>`), q = (s) => ov.querySelector(s);
        let eq = []; const pn = panel(q('#oxe-host'), { traer: async () => { eq = await traerEquipos(); q('#oxe-provs').innerHTML = [...new Set(eq.map(e => e.proveedor).filter(Boolean))].map(p => `<option value="${esc(p)}">`).join(''); return eq; } });
        q('[data-no]').addEventListener('click', () => ov.remove());
        q('[data-ok]').addEventListener('click', async () => {
            const b = q('[data-ok]'), er = q('#oxe-err'); er.textContent = ''; b.disabled = true;
            try {
                const prov = q('#oxe-prov').value.trim(), doc = q('#oxe-doc').value.trim(); if (!prov) throw new Error('Indica el proveedor.'); const d = pn.datos({ proveedor: prov, documento: doc ? `Documento ${doc}` : '' }); if (!d) throw new Error('Agrega al menos un cilindro.');
                const p = preparar(d); await fs().runTransaction(db(), async (tx) => { await p.leer(tx); p.escribir(tx); }); ov.remove(); toast('Cilindros registrados', `${p.resumen.llegan.length} llegaron y ${p.resumen.seVan.length} se fueron.`, 'success'); alTerminar(p);
            } catch (e) { er.textContent = e.message || String(e); b.disabled = false; if (/cambió mientras/.test(er.textContent)) pn.recargar(); }
        });
    }
    window.SAR_OxiEnvases = { leerCodigos, clave, parecida, planificar, efectos, panel, preparar, abrir, alTerminar };
    if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_OxiEnvases;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
