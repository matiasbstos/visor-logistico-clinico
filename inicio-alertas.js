/* ==========================================================================
   INICIO: «Qué atender» (v21.355)
   Un solo panel de alertas en la portada. Antes había tres (Acción inmediata, tarjetas y dos tablas) y «stock crítico» marcaba 395 de 643
   fichas porque comparaba todo contra un mínimo de 50 que nadie definió. Ahora el stock se mide por CONSUMO REAL:
     · Sin stock       → se usó en el período y no queda nada disponible en ninguna bodega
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

  /** Puro: unidades por día de cada producto según los movimientos con consumo. El historial puede ser más corto que el período. */
  function consumoDiario(movs, hoy) {
    const h = new Date(hoy || Date.now()); h.setHours(0, 0, 0, 0);
    const usados = (movs || []).filter(m => m && m.consumo > 0 && m.clave && m.t >= +h - PERIODO * DIA), desde = usados.reduce((t, m) => Math.min(t, m.t), +h);
    const dias = Math.min(PERIODO, Math.max(14, Math.ceil((+h - desde) / DIA))), total = new Map(), porDia = new Map();
    usados.forEach(m => total.set(norm(m.clave), (total.get(norm(m.clave)) || 0) + m.consumo)); total.forEach((v, k) => porDia.set(k, v / dias));
    return { dias, total, porDia };
  }
  /** Puro. items = fichas de Insumos; movs = movimientos normalizados de SAR_Tendencias (null = sin permiso o aún cargando). */
  function calcular(items, movs, hoy) {
    const h = new Date(hoy || Date.now()); h.setHours(0, 0, 0, 0);
    const vencidos = new Map(), porVencer = new Map(), corregir = new Map(), stock = new Map();
    (items || []).forEach(it => {
      if (!it || it.fusionadoEn || it.estado === 'FUSIONADO') return;
      const nombre = String(it.name || it.nombre || '').trim(); if (!nombre) return;
      const bodega = String(it.location || it.bodegaNombre || 'Sin bodega').trim(), q = num(it.quantity), codigo = it.codigoMP || '';
      const clinico = !NO_CLINICO.test(norm(`${it.category || ''} ${it.tipoInsumo || ''}`));
      const k = norm(nombre), s = stock.get(k) || { nombre, codigo, clinico, disp: 0, bodegas: new Set(), minimo: 0 };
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
    const { dias, total: cons } = consumoDiario(movs, h);
    out.dias = dias; out.sinStock = []; out.pronto = [];
    stock.forEach((s, k) => {
      const c = cons.get(k) || 0, diario = c / dias, alcanza = diario > 0 ? s.disp / diario : null;
      const fila = { nombre: s.nombre, codigo: s.codigo, clinico: s.clinico, disp: s.disp, consumo: c, alcanza: alcanza == null ? null : Math.floor(alcanza), minimo: s.minimo, bodegas: [...s.bodegas] };
      if (s.disp <= 0) { if (c > 0 || s.minimo > 0) out.sinStock.push(fila); else out.cerosSinUso++; }
      else if ((alcanza != null && alcanza <= PRONTO) || (s.minimo > 0 && s.disp <= s.minimo)) out.pronto.push(fila);
    });
    const primeroClinico = (a, b) => (b.clinico ? 1 : 0) - (a.clinico ? 1 : 0);
    out.sinStock.sort((a, b) => primeroClinico(a, b) || b.consumo - a.consumo);
    out.pronto.sort((a, b) => primeroClinico(a, b) || (a.alcanza == null ? 999 : a.alcanza) - (b.alcanza == null ? 999 : b.alcanza));
    return out;
  }

  // ---------------- pantalla ----------------
  const st = { items: null, movs: null, estadoMovs: '', sel: '', todas: false, r: null };
  const TIPOS = [
    { k: 'sinStock', t: 'sin stock', i: 'ph-package', d: 'Se usan y no queda ninguno', h: 'Sin stock: hay que pedirlos', c: 'rojo' },
    { k: 'vencidos', t: 'vencidos', i: 'ph-calendar-x', d: 'con unidades en bodega', h: 'Vencidos: hay que sacarlos de bodega', c: 'rojo' },
    { k: 'pronto', t: 'se acaban pronto', i: 'ph-hourglass-medium', d: `alcanzan ${PRONTO} días o menos`, h: 'Se acaban pronto', c: 'ambar' },
    { k: 'porVencer', t: 'por vencer', i: 'ph-calendar-blank', d: 'en los próximos 6 meses', h: 'Por vencer: úsalos primero', c: 'ambar' },
    { k: 'corregir', t: 'fechas por corregir', i: 'ph-pencil-simple', d: 'año de vencimiento imposible', h: 'Fechas por corregir', c: 'gris' }];
  const plazo = (d) => d < 60 ? `${d} día${d === 1 ? '' : 's'}` : `${Math.round(d / 30)} meses`;
  const fechaCl = (f) => { const d = fechaDe(f); return d ? d.toLocaleDateString('es-CL') : String(f || ''); };

  const nom = (n) => (window.SAR_Id ? window.SAR_Id.nombre(n) : n);
  /** Una fila: producto y dónde | lo que apura (rojo si es ahora) | unidades | abrir la ficha. */
  function filaHtml(k, x) {
    let dato, sub, uni = null, tono = '';
    if (k === 'sinStock') { dato = 'No queda'; tono = 'rojo'; sub = x.consumo > 0 ? `Se usaron ${fmt(x.consumo)} en ${st.r.dias} días` : `Mínimo definido: ${fmt(x.minimo)}`; }
    else if (k === 'pronto') { dato = x.alcanza != null ? `Alcanza ${x.alcanza} día${x.alcanza === 1 ? '' : 's'}` : 'Bajo el mínimo'; tono = x.alcanza != null && x.alcanza <= 7 ? 'rojo' : ''; uni = x.disp; sub = `Se usaron ${fmt(x.consumo)} en ${st.r.dias} días${x.minimo ? `, mínimo ${fmt(x.minimo)}` : ''}`; }
    else if (k === 'corregir') { dato = `Dice ${(fechaDe(x.fecha) || new Date()).getFullYear()}`; uni = x.unidades; sub = `Lote ${x.lote}, ${x.bodega}`; }
    else { const v = x.dias < 0; dato = v ? `Venció hace ${plazo(-x.dias)}` : (x.dias === 0 ? 'Vence hoy' : `Vence en ${plazo(x.dias)}`); tono = v || x.dias <= 30 ? 'rojo' : ''; uni = x.unidades; sub = `Lote ${x.lote}, ${x.bodega}`; }
    const foto = window.SAR_Imagenes && window.SAR_Imagenes.thumb ? window.SAR_Imagenes.thumb(x.nombre, { codigo: x.codigo }) : '';
    return `<li class="ia-fila"><span class="ia-prod">${foto /* guardian-ok: SAR_Imagenes.thumb escapa nombre y código */}<span class="ia-txt"><b title="${esc(x.nombre)}">${esc(nom(x.nombre))}</b><small>${esc(sub)}${x.clinico ? '' : ', no clínico'}</small></span></span>
      <span class="ia-dato${tono ? ' ia-dato--' + esc(tono) : ''}">${esc(dato)}</span>
      <span class="ia-uni">${uni == null ? '' : `<b>${fmt(uni)}</b><small>unidades</small>`}</span>
      <button type="button" class="btn btn-outline btn-sm ia-ver" data-nombre="${esc(x.nombre)}" data-codigo="${esc(x.codigo)}" aria-label="Ver ficha de ${esc(x.nombre)}">Ver ficha</button></li>`;
  }
  function pintar() {
    const host = typeof document !== 'undefined' && document.getElementById ? document.getElementById('inicio-alertas') : null; if (!host) return;
    if (!st.items) { host.innerHTML = '<div class="home-empty">Cargando alertas…</div>'; return; }
    const r = st.r = calcular(st.items, st.movs), sinPermiso = st.estadoMovs === 'error';
    const vis = TIPOS.filter(t => !(t.k === 'corregir' && !r.corregir.length) && !(sinPermiso && r[t.k] == null));
    if (!vis.some(t => t.k === st.sel)) { const p = vis.find(t => r[t.k] && r[t.k].length); st.sel = (p || vis[0]).k; }
    const sel = vis.find(t => t.k === st.sel), lista = r[st.sel], ver = lista ? (st.todas ? lista : lista.slice(0, VER)) : [];
    const mosaico = vis.map(t => { const n = r[t.k] ? r[t.k].length : null;
      return `<button type="button" class="ia-tile ia-tile--${esc(n ? t.c : 'ok')}" data-ia="${esc(t.k)}" aria-pressed="${t.k === st.sel ? 'true' : 'false'}"><b>${n == null ? '…' : Number(n)}</b><span><strong>${esc(t.t)}</strong><small>${esc(t.d)}</small></span><span class="et-ico" aria-hidden="true"><i class="ph-bold ${esc(t.i)}"></i></span></button>`; }).join('');
    const cuerpo = !lista ? '<div class="home-empty">Calculando el consumo…</div>' : !lista.length ? '<p class="ia-nada">Nada pendiente aquí.</p>' : `<ul class="ia-lista">${ver.map(x => filaHtml(st.sel, x)).join('') /* guardian-ok: filaHtml escapa con esc() */}</ul>`;
    const accion = { sinStock: ['tend', 'Ver proyección de compra'], pronto: ['tend', 'Ver proyección de compra'], vencidos: ['descarte', 'Reporte de descarte'], porVencer: ['rotacion', 'Planificar rotación'] }[st.sel];
    const nota = (st.sel === 'sinStock' || st.sel === 'pronto') && r.dias ? `Según el consumo de los últimos ${Number(r.dias)} días.${st.sel === 'sinStock' && r.cerosSinUso ? ` Otros ${Number(r.cerosSinUso)} productos están en cero, pero nadie los usó.` : ''}` : (st.sel === 'corregir' ? 'Es un error al escribir la fecha: corrígela en la ficha del producto.' : '');
    host.innerHTML = `<div class="ia-tiles" role="group" data-n="${vis.length}" aria-label="Tipos de alerta">${mosaico /* guardian-ok: escapado arriba */}</div><div class="ia-det"><h3 class="ia-tit">${esc(sel.h)}</h3>${cuerpo /* guardian-ok: escapado arriba */}
      <div class="ia-pie"><small>${esc(nota)}</small><span>${lista && lista.length > VER ? `<button type="button" class="btn btn-outline btn-sm" data-ia-todas="1">${st.todas ? 'Ver menos' : `Ver las ${Number(lista.length)}`}</button>` : ''}${accion && lista && lista.length ? `<button type="button" class="btn btn-primary btn-sm" data-ia-acc="${esc(accion[0])}">${esc(accion[1])}</button>` : ''}</span></div></div>`;
  }
  async function leerConsumo() {
    if (st.estadoMovs) return; st.estadoMovs = 'cargando';
    try { if (!window.SAR_Tendencias) throw new Error('sin módulo'); st.movs = await window.SAR_Tendencias.leerMovs(PERIODO); st.estadoMovs = 'ok'; }
    catch (e) { st.estadoMovs = 'error'; }   /* p. ej. enfermería no lee el historial: ve solo los vencimientos */
    pintar();
  }
  function actualizar(items) { st.items = items || []; pintar(); leerConsumo(); try { window.dispatchEvent(new Event('sar-portada')); } catch (e) { /* sin eventos */ } }

  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('#inicio-alertas button') : null; if (!b) return;
    if (b.dataset.ia) { st.sel = b.dataset.ia; st.todas = false; pintar(); const f = document.querySelector(`#inicio-alertas [data-ia="${st.sel}"]`); if (f) f.focus(); }
    else if (b.dataset.iaTodas) { st.todas = !st.todas; pintar(); }
    else if (b.dataset.iaAcc === 'tend') { const m = document.querySelector('.menu-item[data-target="view-tendencias"]'); if (m) m.click(); }
    else if (b.dataset.iaAcc === 'descarte' && window.openReporteDescarteModal) window.openReporteDescarteModal();
    else if (b.dataset.iaAcc === 'rotacion' && window.handlePlanificarRotacion) window.handlePlanificarRotacion();
    else if (b.classList.contains('ia-ver') && window.SAR_Ficha) window.SAR_Ficha.abrir({ nombre: b.dataset.nombre, codigo: b.dataset.codigo });
  });

  const api = { calcular, consumoDiario, actualizar, pintar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  window.SAR_InicioAlertas = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : undefined);
