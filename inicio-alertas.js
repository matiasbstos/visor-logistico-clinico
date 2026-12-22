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
    const usados = movs.filter(m => m && m.consumo > 0 && m.clave && m.t >= +h - PERIODO * DIA), desde = usados.reduce((t, m) => Math.min(t, m.t), +h);
    const dias = Math.min(PERIODO, Math.max(14, Math.ceil((+h - desde) / DIA))), cons = new Map();   /* el historial puede ser más corto que el período */
    usados.forEach(m => cons.set(norm(m.clave), (cons.get(norm(m.clave)) || 0) + m.consumo));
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
    { k: 'sinStock', t: 'Sin stock', d: 'se usan y no queda', i: 'ph-package', c: 'rojo' },
    { k: 'vencidos', t: 'Vencidos', d: 'con unidades en bodega', i: 'ph-calendar-x', c: 'rojo' },
    { k: 'pronto', t: 'Se acaba pronto', d: `alcanza ${PRONTO} días o menos`, i: 'ph-hourglass-medium', c: 'ambar' },
    { k: 'porVencer', t: 'Por vencer', d: 'en los próximos 6 meses', i: 'ph-calendar-blank', c: 'ambar' },
    { k: 'corregir', t: 'Fecha por corregir', d: 'año de vencimiento imposible', i: 'ph-pencil-simple', c: 'gris' }];
  const plazo = (d) => d < 60 ? `${d} día${d === 1 ? '' : 's'}` : `${Math.round(d / 30)} meses`;
  const fechaCl = (f) => { const d = fechaDe(f); return d ? d.toLocaleDateString('es-CL') : String(f || ''); };

  function filaHtml(k, x) {
    let dato, nota, sub, tono = '';
    if (k === 'sinStock') { dato = '0'; nota = 'unidades'; tono = 'rojo'; sub = x.consumo > 0 ? `Se usaron ${fmt(x.consumo)} en ${st.r.dias} días` : `Mínimo definido: ${fmt(x.minimo)}`; }
    else if (k === 'pronto') { dato = x.alcanza != null ? String(x.alcanza) : fmt(x.disp); nota = x.alcanza != null ? (x.alcanza === 1 ? 'día' : 'días') : 'unidades'; tono = x.alcanza != null && x.alcanza <= 7 ? 'rojo' : 'ambar'; sub = `Quedan ${fmt(x.disp)} · se usaron ${fmt(x.consumo)} en ${st.r.dias} días${x.minimo ? ` · mínimo ${fmt(x.minimo)}` : ''}`; }
    else if (k === 'corregir') { dato = String((fechaDe(x.fecha) || new Date()).getFullYear()); nota = 'año'; tono = 'gris'; sub = `Lote ${x.lote} · ${fmt(x.unidades)} u. · ${x.bodega}`; }
    else { const v = x.dias < 0; dato = plazo(Math.abs(x.dias)).split(' ')[0]; nota = plazo(Math.abs(x.dias)).split(' ')[1]; tono = v || x.dias <= 30 ? 'rojo' : 'ambar'; sub = `${v ? 'Venció' : 'Vence'} el ${fechaCl(x.fecha)} · lote ${x.lote} · ${fmt(x.unidades)} u. · ${x.bodega}`; if (v) nota = `hace ${dato} ${nota}`, dato = 'Vencido'; }
    return `<li class="ia-fila"><span class="ia-dato ia-dato--${esc(tono)}${dato === 'Vencido' ? ' ia-dato--txt' : ''}"><b>${esc(dato)}</b><small>${esc(nota)}</small></span>
      <span class="ia-txt"><b>${esc(x.nombre)}</b><small>${esc(sub)}${x.clinico ? '' : ' · no clínico'}</small></span>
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
      return `<button type="button" class="ia-tile ia-tile--${esc(n ? t.c : 'ok')}" data-ia="${esc(t.k)}" aria-pressed="${t.k === st.sel ? 'true' : 'false'}"><i class="ph-bold ${esc(t.i)}" aria-hidden="true"></i><span><b>${n == null ? '…' : Number(n)}</b><strong>${esc(t.t)}</strong><small>${esc(t.d)}</small></span></button>`; }).join('');
    const cuerpo = !lista ? '<div class="home-empty">Calculando el consumo…</div>' : !lista.length ? `<div class="home-empty"><i class="ph-fill ph-check-circle" style="color:var(--sar-green);font-size:24px"></i><br>Nada en «${esc(sel.t)}».</div>` : `<ul class="ia-lista">${ver.map(x => filaHtml(st.sel, x)).join('') /* guardian-ok: filaHtml escapa con esc() */}</ul>`;
    const accion = { sinStock: ['tend', 'Ver proyección de compra'], pronto: ['tend', 'Ver proyección de compra'], vencidos: ['descarte', 'Reporte de descarte'], porVencer: ['rotacion', 'Planificar rotación'] }[st.sel];
    const nota = (st.sel === 'sinStock' || st.sel === 'pronto') && r.dias ? `Según el consumo de los últimos ${Number(r.dias)} días.${st.sel === 'sinStock' && r.cerosSinUso ? ` Otros ${Number(r.cerosSinUso)} productos están en cero, pero nadie los usó.` : ''}` : (st.sel === 'corregir' ? 'Es un error al escribir la fecha: corrígela en la ficha del producto.' : '');
    host.innerHTML = `<div class="ia-tiles" role="group" aria-label="Tipos de alerta">${mosaico /* guardian-ok: escapado arriba */}</div>${cuerpo /* guardian-ok: escapado arriba */}
      <div class="ia-pie"><small>${esc(nota)}</small><span>${lista && lista.length > VER ? `<button type="button" class="btn btn-outline btn-sm" data-ia-todas="1">${st.todas ? 'Ver menos' : `Ver las ${Number(lista.length)}`}</button>` : ''}${accion && lista && lista.length ? `<button type="button" class="btn btn-primary btn-sm" data-ia-acc="${esc(accion[0])}">${esc(accion[1])}</button>` : ''}</span></div>`;
  }
  async function leerConsumo() {
    if (st.estadoMovs) return; st.estadoMovs = 'cargando';
    try { if (!window.SAR_Tendencias) throw new Error('sin módulo'); st.movs = await window.SAR_Tendencias.leerMovs(PERIODO); st.estadoMovs = 'ok'; }
    catch (e) { st.estadoMovs = 'error'; }   /* p. ej. enfermería no lee el historial: ve solo los vencimientos */
    pintar();
  }
  function actualizar(items) { st.items = items || []; pintar(); leerConsumo(); }

  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('#inicio-alertas button') : null; if (!b) return;
    if (b.dataset.ia) { st.sel = b.dataset.ia; st.todas = false; pintar(); const f = document.querySelector(`#inicio-alertas [data-ia="${st.sel}"]`); if (f) f.focus(); }
    else if (b.dataset.iaTodas) { st.todas = !st.todas; pintar(); }
    else if (b.dataset.iaAcc === 'tend') { const m = document.querySelector('.menu-item[data-target="view-tendencias"]'); if (m) m.click(); }
    else if (b.dataset.iaAcc === 'descarte' && window.openReporteDescarteModal) window.openReporteDescarteModal();
    else if (b.dataset.iaAcc === 'rotacion' && window.handlePlanificarRotacion) window.handlePlanificarRotacion();
    else if (b.classList.contains('ia-ver') && window.SAR_Ficha) window.SAR_Ficha.abrir({ nombre: b.dataset.nombre, codigo: b.dataset.codigo });
  });

  const api = { calcular, actualizar, pintar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  window.SAR_InicioAlertas = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : undefined);
