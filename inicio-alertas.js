/* ==========================================================================
   INICIO: «Qué atender» (v21.355)
   Un solo panel de alertas en la portada. Antes había tres (Acción inmediata, tarjetas y dos tablas) y «stock crítico» marcaba 395 de 643
   fichas porque comparaba todo contra un mínimo de 50 que nadie definió. Ahora el stock se mide por CONSUMO REAL:
     · Sin stock       → se usó en el período y no queda nada disponible en ninguna bodega. Desde v21.377 se separan los que faltan de verdad
                         de los que pueden estar con otro nombre, los que salieron sin haberse ingresado y los que solo pasaron a la Corporación
                         (nombres-parecidos.js, decisión 4.416)
     · Se acaba pronto → lo disponible alcanza para 15 días o menos (o está bajo un mínimo propio, distinto de 50)
     · Vencidos / Por vencer (hasta 6 meses) → por lote con unidades
     · Fecha por corregir → año de vencimiento imposible (p. ej. 1928): es un error de digitación, no un vencido
   window.SAR_InicioAlertas = { calcular, actualizar, pintar }   (calcular es pura). No escribe nada.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const DIA = 86400000, PRONTO = 15, POR_VENCER = 180, PERIODO = 60, VER = 6;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const fmt = (n) => num(n).toLocaleString('es-CL');
  const NO_CLINICO = /aseo|oficina|cocina|escritorio|limpieza/;
  const fechaDe = (v) => { if (!v) return null; const m = String(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : (window.SAR_Utils && window.SAR_Utils.parseDate ? window.SAR_Utils.parseDate(v) : null); return d && !isNaN(d.getTime()) ? d : null; };

  /** Puro: unidades por día de cada producto según los movimientos con consumo. El historial puede ser más corto que el período: los días se miden con
   *  todas las salidas, pero solo suman las que acepta `vale` (p. ej. lo que usó el SAR). */
  function consumoDiario(movs, hoy, vale) {
    const h = new Date(hoy || Date.now()); h.setHours(0, 0, 0, 0);
    const usados = (movs || []).filter(m => m && m.consumo > 0 && m.clave && m.t >= +h - PERIODO * DIA), desde = usados.reduce((t, m) => Math.min(t, m.t), +h);
    const dias = Math.min(PERIODO, Math.max(14, Math.ceil((+h - desde) / DIA))), total = new Map(), porDia = new Map();
    usados.filter(m => !vale || vale(m)).forEach(m => total.set(norm(m.clave), (total.get(norm(m.clave)) || 0) + m.consumo)); total.forEach((v, k) => porDia.set(k, v / dias));
    return { dias, total, porDia };
  }
  const delSar = (m) => { const N = window.SAR_NombresParecidos; return N && N.para ? N.para(m) === 'SAR' : !m.para || m.para === 'SAR'; };
  /** Puro. items = fichas de Insumos; movs = movimientos normalizados de SAR_Tendencias (null = sin permiso o aún cargando); rel = nombres que alguien marcó como el mismo producto. */
  function calcular(items, movs, hoy, rel) {
    const NP = window.SAR_NombresParecidos, I = NP ? NP.indice(rel) : { raiz: (k) => k };
    const h = new Date(hoy || Date.now()); h.setHours(0, 0, 0, 0);
    const vencidos = new Map(), porVencer = new Map(), corregir = new Map(), stock = new Map();
    (items || []).forEach(it => {
      if (!it || it.fusionadoEn || it.estado === 'FUSIONADO') return;
      const nombre = String(it.name || it.nombre || '').trim(); if (!nombre) return;
      const bodega = String(it.location || it.bodegaNombre || 'Sin bodega').trim(), q = num(it.quantity), codigo = it.codigoMP || '';
      const clinico = !NO_CLINICO.test(norm(`${it.category || ''} ${it.tipoInsumo || ''}`));
      const k = I.raiz(norm(nombre)), s = stock.get(k) || { nombre, codigo, clinico, disp: 0, bodegas: new Set(), minimo: 0 };
      s.disp += Math.max(0, q - num(it.sobregiro)); if (q > 0) s.bodegas.add(bodega); if (!s.codigo) s.codigo = codigo;
      const lim = num(it.criticalLimit); if (lim > 0 && lim !== 50) s.minimo += lim;   /* 50 es el valor por defecto de todas las fichas: no es una decisión */
      stock.set(k, s);
      if (it.status === 'CUARENTENA') return;
      const lotes = Array.isArray(it.batches) && it.batches.length ? it.batches : [{ batch: it.batch, expirationDate: it.expirationDate, quantity: q }];
      lotes.forEach(l => {
        const u = num(l.quantity); if (!(u > 0)) return;
        const f = fechaDe(l.expirationDate); if (!f) return;
        const dias = Math.ceil((f - h) / DIA), anio = f.getFullYear(), lote = String(l.batch || 'S/L');
        const destino = anio < 2015 || anio > h.getFullYear() + 20 ? corregir : (dias < 0 ? vencidos : (dias <= POR_VENCER ? porVencer : null));
        if (!destino) return;
        const id = [k, lote, l.expirationDate, bodega].join('|'), x = destino.get(id) || { nombre, codigo, clinico, bodega, lote, fecha: String(l.expirationDate), dias, unidades: 0 };
        x.unidades += u; destino.set(id, x);
      });
    });
    const out = { sinStock: null, pronto: null, vencidos: [...vencidos.values()].sort((a, b) => a.dias - b.dias), porVencer: [...porVencer.values()].sort((a, b) => a.dias - b.dias), corregir: [...corregir.values()], dias: 0, cerosSinUso: 0 };
    if (!Array.isArray(movs)) return out;
    const unidos = movs.map(m => m && m.clave ? { ...m, clave: I.raiz(norm(m.clave)) } : m), todos = consumoDiario(unidos, h);
    const { dias, total: cons } = consumoDiario(unidos, h, delSar);   /* 4.417: lo entregado a otros centros o a la Corporación no es uso del SAR */
    out.dias = dias; out.sinStock = []; out.pronto = [];
    stock.forEach((s, k) => {
      const c = cons.get(k) || 0, diario = c / dias, alcanza = diario > 0 ? s.disp / diario : null;
      const fila = { nombre: s.nombre, codigo: s.codigo, clinico: s.clinico, disp: s.disp, consumo: c, alcanza: alcanza == null ? null : Math.floor(alcanza), minimo: s.minimo, bodegas: [...s.bodegas] };
      if (s.disp <= 0) { const ct = todos.total.get(k) || 0; if (c > 0 || ct > 0 || s.minimo > 0) out.sinStock.push({ ...fila, consumo: ct || c, uso: c }); else out.cerosSinUso++; }
      else if ((alcanza != null && alcanza <= PRONTO) || (s.minimo > 0 && s.disp <= s.minimo)) out.pronto.push(fila);
    });
    const primeroClinico = (a, b) => (b.clinico ? 1 : 0) - (a.clinico ? 1 : 0);
    if (NP) { const g = NP.clasificar(out.sinStock, [...stock.values()].filter(s => s.disp > 0).map(s => ({ nombre: s.nombre, codigo: s.codigo, disp: s.disp, bodegas: [...s.bodegas] })), movs, rel); out.sinStock = g.faltan; out.aclarar = { nombre: g.nombre, sinIngreso: g.sinIngreso, centros: g.centros }; Object.values(out.aclarar).forEach(l => l.sort((a, b) => (b.clinico ? 1 : 0) - (a.clinico ? 1 : 0) || b.consumo - a.consumo)); }
    out.sinStock.sort((a, b) => primeroClinico(a, b) || b.consumo - a.consumo);
    out.pronto.sort((a, b) => primeroClinico(a, b) || (a.alcanza == null ? 999 : a.alcanza) - (b.alcanza == null ? 999 : b.alcanza));
    return out;
  }

  // ---------------- pantalla ----------------
  const st = { rel: [], grupo: 'faltan', items: null, movs: null, estadoMovs: '', sel: '', todas: false, r: null };
  const TIPOS = [
    { k: 'sinStock', t: 'sin stock', i: 'ph-package', d: 'Se usan y no queda ninguno', h: 'Sin stock', c: 'rojo' },
    { k: 'vencidos', t: 'vencidos', i: 'ph-calendar-x', d: 'con unidades en bodega', h: 'Vencidos: hay que sacarlos de bodega', c: 'rojo' },
    { k: 'pronto', t: 'se acaban pronto', i: 'ph-hourglass-medium', d: `alcanzan ${PRONTO} días o menos`, h: 'Se acaban pronto', c: 'ambar' },
    { k: 'porVencer', t: 'por vencer', i: 'ph-calendar-blank', d: 'en los próximos 6 meses', h: 'Por vencer: úsalos primero', c: 'ambar' },
    { k: 'corregir', t: 'fechas por corregir', i: 'ph-pencil-simple', d: 'año de vencimiento imposible', h: 'Fechas por corregir', c: 'gris' }];
  const plazo = (d) => d < 60 ? `${d} día${d === 1 ? '' : 's'}` : `${Math.round(d / 30)} meses`;
  const fechaCl = (f) => { const d = fechaDe(f); return d ? d.toLocaleDateString('es-CL') : String(f || ''); };

  const GRUPOS = [['faltan', 'Faltan', 'El SAR los usa y no queda ninguno.'], ['nombre', 'Con otro nombre', 'Hay stock con un nombre casi igual. Dinos si es el mismo y el Visor los suma. No se une ninguna ficha.'], ['sinIngreso', 'Salieron sin ingreso', 'Se entregaron sin haberse ingresado, así que el Visor no sabe cuánto queda. Cuéntalos e ingrésalos en Regularización.'], ['centros', 'Entregados a otros', 'Llegaron y se entregaron completos a otros centros o a la bodega de la Corporación. El SAR no los usó: no son un quiebre.'], ['decididos', 'Ya decididos', 'Lo que respondiste sobre los nombres. Si te equivocaste, deshazlo aquí.']];
  const PALABRA = { marca: 'uno no dice la marca', envase: 'uno no dice el envase' };
  /** «¿Es este?»: el candidato, cuánto hay y dónde, qué cambia y los dos botones. */
  function opcionHtml(x, o) {
    const cambia = o.nivel === 'probable' ? o.cambia.map(c => PALABRA[c] || c).join(' y ') : o.cambia.length ? 'cambia: ' + o.cambia.join(', ') : 'solo cambia cómo está escrito', d = `data-a="${esc(x.nombre)}" data-b="${esc(o.nombre)}"`;
    return `<div class="ia-op"><span><b>${esc(nom(o.nombre))}</b><small>${o.nivel === 'otra' ? 'Parecido, no igual. ' : ''}Quedan ${fmt(o.disp)} en ${esc((o.bodegas || []).slice(0, 2).join(' y ') || 'bodega')}${(o.bodegas || []).length > 2 ? ' y otras' : ''}; ${esc(cambia)}</small></span><span class="ia-op-b"><button type="button" class="btn ${o.nivel === 'otra' ? 'btn-outline' : 'btn-primary'} btn-sm" data-ia-rel="MISMO" ${d}>Es el mismo</button><button type="button" class="btn btn-outline btn-sm" data-ia-rel="DISTINTO" ${d}>No es</button></span></div>`;   /* guardian-ok: d y cambia escapados con esc() */
  }
  const nom = (n) => (window.SAR_Id ? window.SAR_Id.nombre(n) : n);
  /** Una fila: producto y dónde | lo que apura (rojo si es ahora) | unidades | abrir la ficha. */
  function filaHtml(k, x) {
    let dato, sub, uni = null, tono = '';
    if (k === 'sinStock') { const g = st.grupo, sale = g === 'faltan' ? 'Se usaron' : 'Salieron'; dato = { faltan: 'No queda', nombre: 'Por aclarar', sinIngreso: 'Sin ingreso', centros: 'Entregado' }[g]; tono = g === 'faltan' ? 'rojo' : ''; const n = g === 'faltan' ? x.uso : x.consumo, ds = x.destinos || []; sub = g === 'centros' ? `Salieron ${fmt(n)}${ds.length ? ` a ${ds[0]}${ds.length > 1 ? ` y ${ds.length - 1} más` : ''}` : ''}` : n > 0 ? `${sale} ${fmt(n)} en ${st.r.dias} días${x.sinRespaldo ? `, ${x.sinRespaldo >= x.consumo ? 'todos' : fmt(x.sinRespaldo)} sin ingreso previo` : ''}` : `Mínimo definido: ${fmt(x.minimo)}`; }
    else if (k === 'pronto') { dato = x.alcanza != null ? `Alcanza ${x.alcanza} día${x.alcanza === 1 ? '' : 's'}` : 'Bajo el mínimo'; tono = x.alcanza != null && x.alcanza <= 7 ? 'rojo' : ''; uni = x.disp; sub = `Se usaron ${fmt(x.consumo)} en ${st.r.dias} días${x.minimo ? `, mínimo ${fmt(x.minimo)}` : ''}`; }
    else if (k === 'corregir') { dato = `Dice ${(fechaDe(x.fecha) || new Date()).getFullYear()}`; uni = x.unidades; sub = `Lote ${x.lote}, ${x.bodega}`; }
    else { const v = x.dias < 0; dato = v ? `Venció hace ${plazo(-x.dias)}` : (x.dias === 0 ? 'Vence hoy' : `Vence en ${plazo(x.dias)}`); tono = v || x.dias <= 30 ? 'rojo' : ''; uni = x.unidades; sub = `Lote ${x.lote}, ${x.bodega}`; }
    const foto = window.SAR_Imagenes && window.SAR_Imagenes.thumb ? window.SAR_Imagenes.thumb(x.nombre, { codigo: x.codigo }) : '';
    return `<li class="ia-fila"><span class="ia-prod">${foto /* guardian-ok: SAR_Imagenes.thumb escapa nombre y código */}<span class="ia-txt"><b title="${esc(x.nombre)}">${esc(nom(x.nombre))}</b><small>${esc(sub)}${x.clinico ? '' : ', no clínico'}</small></span></span>
      <span class="ia-dato${tono ? ' ia-dato--' + esc(tono) : ''}">${esc(dato)}</span>
      <span class="ia-uni">${uni == null ? '' : `<b>${fmt(uni)}</b><small>unidades</small>`}</span>
      <button type="button" class="btn btn-outline btn-sm ia-ver" data-nombre="${esc(x.nombre)}" data-codigo="${esc(x.codigo)}" aria-label="Ver ficha de ${esc(x.nombre)}">Ver ficha</button>${k === 'sinStock' && st.grupo !== 'centros' ? (x.opciones || []).concat(x.alternativa ? [x.alternativa] : []).slice(0, 2).map(o => opcionHtml(x, o)).join('') : ''}</li>`;   /* guardian-ok: opcionHtml escapa con esc() */
  }
  const decididos = () => (st.rel || []).filter(r => r && r.relacion).sort((a, b) => String(b.en).localeCompare(String(a.en)));
  const decididoHtml = (r) => `<li class="ia-op ia-op--dec"><span><b>${esc(nom(r.a))}</b><small>${r.relacion === 'MISMO' ? 'es el mismo que' : 'no es el mismo que'} <b>${esc(nom(r.b))}</b>. ${esc(String(r.por || '').split('@')[0])}, ${esc(fechaCl(String(r.en || '').slice(0, 10)))}</small></span><span class="ia-op-b"><button type="button" class="btn btn-outline btn-sm" data-ia-rel="" data-a="${esc(r.a)}" data-b="${esc(r.b)}">Deshacer</button></span></li>`;
  function pintar() {
    const host = typeof document !== 'undefined' && document.getElementById ? document.getElementById('inicio-alertas') : null; if (!host) return;
    if (!st.items) { host.innerHTML = '<div class="home-empty">Cargando alertas…</div>'; return; }
    const r = st.r = calcular(st.items, st.movs, undefined, st.rel), sinPermiso = st.estadoMovs === 'error';
    const vis = TIPOS.filter(t => !(t.k === 'corregir' && !r.corregir.length) && !(sinPermiso && r[t.k] == null));
    if (!st.tocado || !vis.some(t => t.k === st.sel)) { const p = vis.find(t => (r[t.k] && r[t.k].length) || (t.k === 'sinStock' && r.aclarar && r.aclarar.nombre.length)); st.sel = (p || vis[0]).k; }
    const ac = r.aclarar || null, nAc = ac ? ac.nombre.length + ac.sinIngreso.length : 0, listaDe = (g) => g === 'decididos' ? decididos() : g === 'faltan' ? r.sinStock || [] : ac ? ac[g] : [];
    if (st.sel === 'sinStock' && ac && !listaDe(st.grupo).length) st.grupo = (GRUPOS.find(g => listaDe(g[0]).length) || GRUPOS[0])[0];
    const sel = vis.find(t => t.k === st.sel), lista = st.sel === 'sinStock' && ac ? listaDe(st.grupo) : r[st.sel], ver = lista ? (st.todas ? lista : lista.slice(0, VER)) : [];
    const mosaico = vis.map(t => { const n = r[t.k] ? r[t.k].length : null;
      return `<button type="button" class="ia-tile ia-tile--${esc(n ? t.c : 'ok')}" data-ia="${esc(t.k)}" aria-pressed="${t.k === st.sel ? 'true' : 'false'}"><b>${n == null ? '…' : Number(n)}</b><span><strong>${esc(t.t)}</strong><small>${esc(t.k === 'sinStock' && nAc ? `y ${nAc} por aclarar` : t.d)}</small></span><span class="et-ico" aria-hidden="true"><i class="ph-bold ${esc(t.i)}"></i></span></button>`; }).join('');
    const cuerpo = !lista ? '<div class="home-empty">Calculando el consumo…</div>' : !lista.length ? '<p class="ia-nada">Nada pendiente aquí.</p>' : `<ul class="ia-lista">${ver.map(x => st.sel === 'sinStock' && st.grupo === 'decididos' ? decididoHtml(x) : filaHtml(st.sel, x)).join('') /* guardian-ok: filaHtml y decididoHtml escapan con esc() */}</ul>`;
    const accion = { sinStock: ['tend', 'Ver proyección de compra'], pronto: ['tend', 'Ver proyección de compra'], vencidos: ['descarte', 'Reporte de descarte'], porVencer: ['rotacion', 'Planificar rotación'] }[st.sel];
    const nota = (st.sel === 'sinStock' || st.sel === 'pronto') && r.dias ? `Según lo que usó el SAR en los últimos ${Number(r.dias)} días.${st.sel === 'sinStock' && r.cerosSinUso ? ` Otros ${Number(r.cerosSinUso)} productos están en cero, pero nadie los usó.` : ''}` : (st.sel === 'corregir' ? 'Es un error al escribir la fecha: corrígela en la ficha del producto.' : '');
    const g = GRUPOS.find(x => x[0] === st.grupo), segm = st.sel === 'sinStock' && ac ? `<div class="ia-seg" role="group" aria-label="Por qué aparecen sin stock">${GRUPOS.filter(x => x[0] !== 'decididos' || listaDe('decididos').length).map(x => `<button type="button" data-ia-g="${esc(x[0])}" aria-pressed="${x[0] === st.grupo ? 'true' : 'false'}">${esc(x[1])} <b>${Number(listaDe(x[0]).length)}</b></button>`).join('')}</div><p class="ia-expl">${esc(g[2])}</p>` : '';
    host.innerHTML = `<div class="ia-tiles" role="group" data-n="${vis.length}" aria-label="Tipos de alerta">${mosaico /* guardian-ok: escapado arriba */}</div><div class="ia-det"><h3 class="ia-tit">${esc(sel.h)}</h3>${segm /* guardian-ok: escapado arriba */}${cuerpo /* guardian-ok: escapado arriba */}
      <div class="ia-pie"><small>${esc(nota)}</small><span>${lista && lista.length > VER ? `<button type="button" class="btn btn-outline btn-sm" data-ia-todas="1">${st.todas ? 'Ver menos' : `Ver las ${Number(lista.length)}`}</button>` : ''}${accion && lista && lista.length ? `<button type="button" class="btn btn-primary btn-sm" data-ia-acc="${esc(accion[0])}">${esc(accion[1])}</button>` : ''}</span></div></div>`;
  }
  async function leerConsumo() {
    if (st.estadoMovs) return; st.estadoMovs = 'cargando';
    try { if (!window.SAR_Tendencias) throw new Error('sin módulo'); st.movs = await window.SAR_Tendencias.leerMovs(PERIODO); if (window.SAR_NombresParecidos) st.rel = await window.SAR_NombresParecidos.leer().catch(() => []); st.estadoMovs = 'ok'; }
    catch (e) { st.estadoMovs = 'error'; }   /* p. ej. enfermería no lee el historial: ve solo los vencimientos */
    pintar();
  }
  function actualizar(items) { st.items = items || []; pintar(); leerConsumo(); try { window.dispatchEvent(new Event('sar-portada')); } catch (e) { /* sin eventos */ } }

  /** Guarda la decisión y vuelve a calcular. Se puede deshacer desde el mismo aviso. */
  async function decidir(b) {
    const N = window.SAR_NombresParecidos, P = window.SAR_Progreso, { a, b: otro, iaRel } = b.dataset, aviso = (t, x, k) => { if (window.showToast) window.showToast(t, x, k); };
    const cerca = b.closest('.ia-op'); cerca.querySelectorAll('button').forEach(x => { x.disabled = true; });
    try {
      await N.decidir(a, otro, iaRel); st.rel = await N.leer(); pintar();
      if (!iaRel) { aviso('Deshecho', 'Se volverá a preguntar por estos nombres.', 'success'); return; }
      const titulo = iaRel === 'MISMO' ? 'Se suman como un solo producto' : 'No se volverá a preguntar';
      if (P && P.aviso) P.aviso({ titulo, texto: esc(nom(a)), estado: 'info', boton: 'Deshacer', ms: 9000, alTocar: async () => { try { await N.decidir(a, otro, ''); st.rel = await N.leer(); pintar(); } catch (e) { aviso('No se pudo deshacer', 'Revisa la conexión.', 'error'); } } }); else aviso(titulo, nom(a), 'success');
    } catch (e) { console.warn('[Inicio] nombres', e); cerca.querySelectorAll('button').forEach(x => { x.disabled = false; }); aviso('No se guardó', 'Revisa la conexión e inténtalo de nuevo.', 'error'); }
  }

  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('#inicio-alertas button') : null; if (!b) return;
    if (b.dataset.ia) { st.tocado = true; st.sel = b.dataset.ia; st.todas = false; pintar(); const f = document.querySelector(`#inicio-alertas [data-ia="${st.sel}"]`); if (f) f.focus(); }
    else if (b.dataset.iaG) { st.grupo = b.dataset.iaG; st.todas = false; pintar(); const f = document.querySelector(`#inicio-alertas [data-ia-g="${st.grupo}"]`); if (f) f.focus(); }
    else if (b.dataset.iaRel != null) decidir(b);
    else if (b.dataset.iaTodas) { st.todas = !st.todas; pintar(); }
    else if (b.dataset.iaAcc === 'tend') { const m = document.querySelector('.menu-item[data-target="view-tendencias"]'); if (m) m.click(); }
    else if (b.dataset.iaAcc === 'descarte' && window.openReporteDescarteModal) window.openReporteDescarteModal();
    else if (b.dataset.iaAcc === 'rotacion' && window.handlePlanificarRotacion) window.handlePlanificarRotacion();
    else if (b.classList.contains('ia-ver') && window.SAR_Ficha) window.SAR_Ficha.abrir({ nombre: b.dataset.nombre, codigo: b.dataset.codigo });
  });

  const api = { calcular, consumoDiario, delSar, actualizar, pintar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  window.SAR_InicioAlertas = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : undefined);
