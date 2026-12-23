/* ==========================================================================
   EXISTENCIAS: FICHA CON FORMA DE ETIQUETA (v21.356)
   La tabla muestra lo que se decide de un vistazo (producto, disponible, vence primero, alcanza para) y el producto elegido se abre al
   costado (escritorio) o desde abajo (teléfono) con la forma de la etiqueta 100×60: dónde está y qué se puede hacer con él.
   Los botones de la ficha NO repiten lógica: aprietan el botón que ya existe en la fila (mover, editar, kardex, reservas, desglose, eliminar),
   así los permisos y los bloqueos por reserva son los mismos.
   window.SAR_ExistenciasEtiqueta = { ordenar, textoBodegas, vence, trasPintar }
   ========================================================================== */
(function (window, document) {
  'use strict';
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const fmt = (n) => num(n).toLocaleString('es-CL');
  const I = () => window.SAR_Id || { nombre: (x) => x, fechaCorta: (x) => x, alcance: (d) => d + ' días' };
  const pl = (n, s) => `${fmt(n)} ${s}${n === 1 ? '' : 's'}`;

  // ---------------- puro ----------------
  /** «2 bodegas y 3 lotes» · «Bodega Central, 1 lote» · «Sin unidades en ninguna bodega» */
  function textoBodegas(m) {
    const b = (m && m.bodegasActivas) || [], l = num(m && m.lotesActivos);
    if (!b.length) return 'Sin unidades en ninguna bodega';
    return b.length === 1 ? `${b[0]}, ${pl(l, 'lote')}` : `${pl(b.length, 'bodega')} y ${pl(l, 'lote')}`;
  }
  function vence(m) { const p = m && m.proxVencimiento, v = p && p.vencimiento && p.vencimiento !== 'N/A' ? p.vencimiento : ''; return { fecha: v ? I().fechaCorta(v) : '', lote: (p && p.lote) || '', nivel: (p && p.alerta && p.alerta.nivel) || '', aviso: (p && p.alerta && p.alerta.texto) || '' }; }
  /** Ordena los productos ya filtrados sin tocar la lista original. */
  function ordenar(lista, orden) {
    const l = (lista || []).slice(), nom = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es');
    if (orden === 'nombre') return l.sort(nom);
    if (orden === 'menos') return l.sort((a, b) => num(a.disponibleTotal) - num(b.disponibleTotal) || nom(a, b));
    if (orden === 'vence') {
      const P = window.SAR_ExistenciasMaestro && window.SAR_ExistenciasMaestro.parseFechaMs;
      const t = (m) => { if (!(num(m.enSistemaTotal) > 0)) return Infinity; const f = m.proxVencimiento && m.proxVencimiento.vencimiento, x = f && P ? P(f) : Date.parse(f || ''); return Number.isFinite(x) && x > 0 ? x : Infinity; };
      const c = new Map(l.map(m => [m, t(m)]));
      return l.sort((a, b) => { const x = c.get(a), y = c.get(b); return x === y ? nom(a, b) : x - y; });
    }
    return l;   /* 'reciente': como viene de SAR_ExistenciasMaestro.agrupar */
  }
  /** Texto de «Alcanza para». consumo = { dias, porDia: Map(nombre → unidades/día) } o null si no se puede leer el historial. */
  function alcanza(m, consumo, filtrada) {
    const d = num(m && m.disponibleTotal);
    if (d <= 0) return num(m && m.reservadoTotal) > 0 ? { t: 'Todo reservado', c: 'poco' } : { t: 'Sin stock', c: 'cero' };
    if (filtrada) return { t: '—', c: '', ayuda: 'Se calcula con todas las bodegas: quita el filtro de ubicación.' };
    if (!consumo) return { t: '—', c: '' };
    const dia = num(consumo.porDia.get(norm(m.name))); if (!(dia > 0)) return { t: `Sin uso en ${consumo.dias} días`, c: 'suave' };
    const x = Math.floor(d / dia); return { t: I().alcance(x), c: x <= 15 ? 'poco' : '', dias: x };
  }
  const puro = { ordenar, textoBodegas, vence, alcanza };
  if (typeof module !== 'undefined' && module.exports) module.exports = puro;
  if (!document || !document.addEventListener) { window.SAR_ExistenciasEtiqueta = puro; return; }

  // ---------------- pantalla ----------------
  const ANCHO = '(min-width: 1180px)', ancha = () => !!(window.matchMedia && window.matchMedia(ANCHO).matches);
  const st = { key: '', consumo: undefined, abierta: false, vuelve: null };
  const panel = () => document.getElementById('exl-ficha'), tbody = () => document.getElementById('inventory-table-body');
  const maestro = (k) => (window.__desgloseDatos || {})[k] || null;
  const filas = () => [...(tbody() ? tbody().querySelectorAll(':scope > tr[data-master-key]') : [])];
  const fila = (k) => filas().find(t => t.dataset.masterKey === k) || null;
  const filtrada = () => { const s = document.getElementById('inv-filter-location'); return !!(s && s.value && s.value !== 'all'); };
  const visible = (b) => !!b && window.getComputedStyle(b).display !== 'none' && window.getComputedStyle(b).visibility !== 'hidden';

  async function leerConsumo() {
    if (st.consumo !== undefined) return; st.consumo = null;
    try { const A = window.SAR_InicioAlertas, T = window.SAR_Tendencias; if (A && A.consumoDiario && T) { st.consumo = A.consumoDiario(await T.leerMovs(60), undefined, A.delSar); pintarAlcance(); } }
    catch (e) { /* sin permiso para el historial (enfermería): la columna queda con «—» */ }
  }
  function pintarAlcance() {
    filas().forEach(tr => {
      const td = tr.querySelector('.exl-alc'), m = maestro(tr.dataset.masterKey); if (!td || !m) return;
      const a = alcanza(m, st.consumo, filtrada()); td.textContent = ''; const s = document.createElement('span'); s.className = 'exl-alc-t' + (a.c ? ' exl-alc--' + a.c : ''); s.textContent = a.t; if (a.ayuda) s.title = a.ayuda; td.appendChild(s);
    });
  }

  /** Botón de la ficha que aprieta el de la fila. Si en la fila no se ve (sin permiso) no aparece; si está bloqueado, se ve bloqueado. */
  const ACC = [['btn-mover-bodega', 'Mover de bodega', 'pri', 'ph-arrows-left-right'], ['btn-desglose', 'Ver lotes y bodegas', '', 'ph-stack'], ['btn-ficha-producto', 'Cuándo llegó y con qué OC', '', 'ph-clipboard-text'], ['btn-kardex', 'Movimientos', '', 'ph-chart-line-up'], ['btn-edit-insumo', 'Editar o ajustar', '', 'ph-pencil-simple'], ['btn-ver-reservas', 'Ver reservas', '', 'ph-lock-key'], ['btn-delete-insumo', 'Eliminar', 'rojo', 'ph-trash']];
  function botones(tr) {
    return ACC.map(([c, t, tono, ico]) => {
      const b = [...tr.querySelectorAll('button.' + c)].pop(); if (!b || (c !== 'btn-desglose' && !visible(b))) return '';
      const abierto = c === 'btn-desglose' && b.getAttribute('aria-expanded') === 'true';
      return `<button type="button" class="exl-b${tono ? ' exl-b--' + tono : ''}" data-exl="${esc(c)}"${b.disabled ? ` disabled title="${esc(b.title)}"` : ''}><i class="ph-bold ${esc(ico)}" aria-hidden="true"></i>${esc(abierto ? 'Ocultar lotes y bodegas' : t)}</button>`;
    }).join('');
  }
  function pintarFicha() {
    const p = panel(), tr = st.key && fila(st.key), m = st.key && maestro(st.key); if (!p) return;
    filas().forEach(x => { const s = x === tr; x.classList.toggle('exl-sel', s && (ancha() || st.abierta)); x.setAttribute('aria-selected', String(s)); });
    if (!tr || !m) { p.hidden = true; p.textContent = ''; document.body.classList.remove('exl-hoja'); return; }
    const v = vence(m), img = window.SAR_Imagenes ? window.SAR_Imagenes.thumb(m.name, { codigo: m.codigoMP, grande: true }) : '';
    const sar = m.codigoSAR && m.codigoSAR !== '#N/A' ? m.codigoSAR : '', sub = [I().nombre(m.category), m.codigoMP ? 'ID ' + m.codigoMP : '', sar].filter(Boolean).join(', ');
    const bod = m.fichas.filter(f => num(f.enSistema) > 0 || num(f.sobregiro) > 0 || num(f.reservado) > 0).map(f => `<tr data-exl-doc="${esc(f.id)}"><th scope="row">${esc(f.bodega)}</th><td class="exl-ub"></td><td class="exl-n">${fmt(f.disponible)}${num(f.sobregiro) > 0 ? `<small>adeuda ${fmt(f.sobregiro)}</small>` : ''}${num(f.reservado) > 0 ? `<small>${fmt(f.reservado)} reservadas</small>` : ''}</td></tr>`).join('');
    const par = (t1, v1, t2, v2) => `<div class="exl-r"><div class="exl-c"><span>${esc(t1)}</span><b>${esc(fmt(v1))}</b></div><div class="exl-c"><span>${esc(t2)}</span><b>${esc(fmt(v2))}</b></div></div>`;
    const saldos = (num(m.reservadoTotal) > 0 ? par('Reservado', m.reservadoTotal, 'En bodega', m.fisicoTotal) : '') + (num(m.sobregiroTotal) > 0 ? par('Adeudado', m.sobregiroTotal, 'Contable', m.contableTotal) : '');
    p.innerHTML = `<div class="exl-cab"><span>Producto elegido</span><button type="button" class="exl-x" data-exl-cerrar aria-label="Cerrar la ficha">Cerrar</button></div>
      <div class="exl-etq${num(m.disponibleTotal) <= 0 ? ' exl-etq--cero' : ''}">
        <div class="exl-nom"><h2 title="${esc(m.name)}">${esc(I().nombre(m.name))}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
        <div class="exl-r"><div class="exl-c"><span>Disponible</span><b class="exl-g">${fmt(m.disponibleTotal)}</b></div><div class="exl-c exl-foto">${img /* guardian-ok: SAR_Imagenes.thumb escapa nombre y código */}</div></div>
        <div class="exl-r"><div class="exl-c"><span>Vence primero</span><b>${esc(v.fecha || 'Sin fecha')}</b></div><div class="exl-c"><span>Lote</span><b>${esc(v.lote || 'S/L')}</b></div></div>
        ${saldos /* guardian-ok: par() escapa con esc() */}
      </div>
      ${v.aviso ? `<p class="exl-aviso exl-aviso--${esc(v.nivel)}">${esc(v.aviso.toLowerCase().replace(/ d$/, ' días'))}</p>` : ''}
      <h3>Dónde está</h3>${bod ? `<table class="exl-donde"><tbody>${bod /* guardian-ok: escapado arriba */}</tbody></table>` : '<p class="exl-nada">No queda en ninguna bodega.</p>'}
      ${num(m.unitPrice) > 0 ? `<p class="exl-valor">Vale $${esc(fmt(Math.round(m.valorDisponible)))} en total, $${esc(fmt(Math.round(m.unitPrice)))} cada unidad.</p>` : ''}
      <div class="exl-acc">${botones(tr) /* guardian-ok: escapado en botones() */}</div>`;
    p.hidden = !(ancha() || st.abierta); document.body.classList.toggle('exl-hoja', !ancha() && st.abierta);
    ubicaciones(st.key);
  }
  async function ubicaciones(k) {   /* mueble o estante de cada bodega, si está asignado */
    try {
      const U = window.SAR_Ubicar; if (!U || !U.mapaAsignaciones) return; const mapa = await U.mapaAsignaciones(); if (st.key !== k) return;
      panel().querySelectorAll('[data-exl-doc]').forEach(tr => { const l = [...new Set((mapa.get(tr.dataset.exlDoc) || []).map(a => a.codigo))]; tr.querySelector('.exl-ub').textContent = l.slice(0, 3).join(', ') + (l.length > 3 ? ` y ${l.length - 3} más` : ''); });
    } catch (e) { /* sin asignaciones */ }
  }
  function elegir(tr, abrir) { st.key = tr.dataset.masterKey; if (abrir) { st.abierta = true; st.vuelve = tr; } pintarFicha(); if (abrir && !ancha()) { const x = panel().querySelector('.exl-x'); if (x) x.focus(); } }
  function cerrar() { if (!st.abierta) return; st.abierta = false; pintarFicha(); if (st.vuelve && st.vuelve.isConnected) st.vuelve.focus({ preventScroll: true }); }
  /** La llama script.js cada vez que termina de pintar la página de la tabla. */
  function trasPintar() {
    const l = filas(); l.forEach(tr => { tr.tabIndex = 0; });
    if (!l.some(t => t.dataset.masterKey === st.key)) { st.key = l.length ? l[0].dataset.masterKey : ''; st.abierta = false; }
    pintarFicha(); pintarAlcance(); leerConsumo();
  }

  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null; if (!t) return;
    if (t.closest('[data-exl-cerrar]') || t.id === 'exl-fondo') { cerrar(); return; }
    const b = t.closest('#exl-ficha [data-exl]');
    if (b) {
      const tr = fila(st.key), r = tr && [...tr.querySelectorAll('button.' + b.dataset.exl)].pop(); if (!r) return;
      const desg = b.dataset.exl === 'btn-desglose'; if (!ancha()) { st.abierta = false; pintarFicha(); }
      r.click(); if (desg) { pintarFicha(); const d = tr.nextElementSibling; if (d && d.classList.contains('desglose-row')) d.scrollIntoView({ block: 'nearest' }); }
      return;
    }
    const tr = t.closest('#inventory-table-body > tr[data-master-key]'); if (tr && !t.closest('button, a, input, select, label, .prod-img img')) elegir(tr, true);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && st.abierta && !ancha()) { cerrar(); return; }
    const tr = e.target && e.target.matches && e.target.matches('#inventory-table-body > tr[data-master-key]') ? e.target : null; if (!tr) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); elegir(tr, true); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const l = filas(), n = l[l.indexOf(tr) + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) { e.preventDefault(); n.focus(); if (ancha()) elegir(n, false); } }
  });
  if (window.matchMedia) { const q = window.matchMedia(ANCHO); const f = () => { st.abierta = false; pintarFicha(); }; if (q.addEventListener) q.addEventListener('change', f); }
  window.SAR_ExistenciasEtiqueta = { ...puro, trasPintar };
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : null);
