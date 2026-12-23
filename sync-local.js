/* ==========================================================================
   DATOS LOCALES SIEMPRE AL DÍA (v21.379, DECISIONES 4.418)
   Al abrir el visor, al volver internet y cada 30 minutos con conexión, descarga a este equipo (caché de Firestore)
   todo lo que bodega necesita para trabajar sin internet, y sube lo hecho sin conexión (cola de SAR_Cola; las
   escrituras normales las sube Firestore solo). La insignia de arriba («Nube…») muestra el estado y al tocarla sincroniza.
   La pantalla abierta va primero: la descarga cede el paso cuando hay esqueleto visible (.sar-cargando) o cambio de
   pantalla reciente (< 4 s, tope 20 s), pagina de a 500 con startAfter y al abrir reutiliza la copia completa del mismo
   usuario si tiene menos de 30 minutos (solo enciende los oyentes en vivo y sube la cola).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || ''; };
  const rol = () => String((document && document.body && document.body.getAttribute && document.body.getAttribute('data-user-role')) || '').toLowerCase();
  const CLAVE = 'sar-sync-ult', CLAVE_USR = 'sar-sync-usr', CLAVE_CONT = 'sar-sync-cont', CLAVE_VIVO = 'sar-sync-vivo';
  const MIN_ENTRE = 10 * 60 * 1000, RECIENTE_ABRIR = 30 * 60 * 1000;
  const TAM_PAGINA = 500, MAX_PAGINAS_BULTOS = 72; // 72 * 500 = 36.000 cajas
  const GRACIA_VISTA_MS = 4000, TOPE_ESPERA_MS = 20000, TOPE_ACUMULADO_MS = 90000, POLL_ESPERA_MS = 250, PAUSA_PAGINA_MS = 120;
  // [colección, etiqueta, límite, ordenar por fecha desc]
  const PARTES_STAFF = [['Insumos', 'Inventario', 5000], ['Bodegas', 'Bodegas', 200], ['Asignaciones_Ubicacion', 'Ubicaciones', 5000], ['Catalogo_Productos', 'Catálogo', 3000],
    ['Solicitudes_Insumos', 'Solicitudes', 1000], ['Solicitudes_Ajuste', 'Solicitudes de ajuste', 500], ['Actas_Entrega', 'Actas', 800], ['Seguimiento_OC', 'Órdenes', 400], ['Contadores', 'Distribuciones y contadores', 2000],
    ['Centros_Entrega', 'Centros', 500], ['Historial_Movimientos', 'Movimientos recientes', 3000, 'date']];
  const PARTES_BASICO = [['Insumos', 'Inventario', 5000], ['Bodegas', 'Bodegas', 200], ['Asignaciones_Ubicacion', 'Ubicaciones', 5000]];
  let corriendo = false, oyentes = [], vivoStaff = null, vivoUsuario = '', completaHecha = false;
  let ultimoCambioVista = 0;
  /* lo que escuchan los oyentes en vivo no se vuelve a bajar entero en cada descarga periódica (ahorra lecturas) */
  const VIVAS = new Set(['Insumos', 'Bodegas', 'Solicitudes_Insumos']);

  const esc = (s) => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const hora = (iso) => iso ? new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '';
  function badge(estado, txt) {
    const b = document && document.querySelector ? document.querySelector('.status-badge') : null; if (!b) return;
    if (!b.dataset.sync) { b.dataset.sync = '1'; b.style.cursor = 'pointer'; b.setAttribute('role', 'button'); b.tabIndex = 0; b.title = 'Toca para descargar y subir ahora'; b.addEventListener('click', () => sincronizar({ forzar: true, aviso: true })); }
    const ico = { ok: 'ph-cloud-check', sin: 'ph-cloud-slash', bajando: 'ph-cloud-arrow-down' }[estado] || 'ph-cloud-check';
    b.classList.toggle('status-badge--sin', estado === 'sin'); b.classList.toggle('status-badge--bajando', estado === 'bajando');
    b.innerHTML = `<i class="ph-fill ${esc(ico)}"></i><span>${esc(txt)}</span>`;
  }
  const ultimo = () => { try { return localStorage.getItem(CLAVE) || ''; } catch (e) { return ''; } };
  const ultimoUsr = () => { try { return String(localStorage.getItem(CLAVE_USR) || '').trim().toLowerCase(); } catch (e) { return ''; } };
  const guardarMarca = (usr, ahoraMs, contadores) => {
    try {
      const uNorm = String(usr || '').trim().toLowerCase();
      localStorage.setItem(CLAVE, new Date(ahoraMs || Date.now()).toISOString());
      if (uNorm) localStorage.setItem(CLAVE_USR, uNorm);
      if (contadores && uNorm) {
        const dato = { usr: uNorm };
        if (Number.isFinite(Number(contadores.sinFoto))) dato.sinFoto = Number(contadores.sinFoto);
        if (Number.isFinite(Number(contadores.fotosPorConfirmar))) dato.fotosPorConfirmar = Number(contadores.fotosPorConfirmar);
        localStorage.setItem(CLAVE_CONT, JSON.stringify(dato));
      }
    } catch (e) { /* sin almacenamiento */ }
  };
  const invalidarMarcaUsuario = () => {
    try { localStorage.removeItem(CLAVE_USR); } catch (e) { /* sin almacenamiento */ }
  };
  const restaurarContadores = (usr) => {
    try {
      const raw = localStorage.getItem(CLAVE_CONT);
      if (!raw) return;
      const c = JSON.parse(raw);
      const uNorm = String(usr || '').trim().toLowerCase();
      if (!c || (c.usr && uNorm && String(c.usr).toLowerCase() !== uNorm)) return;
      if (c.sinFoto != null && Number.isFinite(Number(c.sinFoto))) window.SAR_SinFoto = Number(c.sinFoto);
      if (c.fotosPorConfirmar != null && Number.isFinite(Number(c.fotosPorConfirmar))) window.SAR_FotosPorConfirmar = Number(c.fotosPorConfirmar);
    } catch (e) { /* JSON inválido o sin almacenamiento */ }
  };
  function esPermisoDenegado(e) {
    const cod = String((e && e.code) || '').toLowerCase();
    const msg = String((e && e.message) || '').toLowerCase();
    return cod === 'permission-denied' || cod.endsWith('/permission-denied') || msg.includes('permission-denied') || msg.includes('missing or insufficient permissions');
  }
  /** Verdadero si la última copia completa es del MISMO usuario y tiene menos de limiteMs. */
  function copiaReciente(usr, ahoraMs, limiteMs) {
    const u = ultimo(), uUsr = ultimoUsr(), act = String(usr || '').trim().toLowerCase();
    if (!u || !uUsr || !act || uUsr !== act) return false;
    const t = Date.parse(u);
    if (!Number.isFinite(t)) return false;
    const diff = (ahoraMs != null ? ahoraMs : Date.now()) - t;
    return diff >= 0 && diff < (limiteMs || RECIENTE_ABRIR);
  }
  function pintarReposo() {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    const u = ultimo();
    badge(!online ? 'sin' : 'ok', !online ? `Sin conexión${u ? ' · datos de las ' + hora(u) : ''}` : `${oyentes.length ? 'En vivo' : 'Nube actualizada'}${u ? ' · ' + hora(u) : ''}`);
  }

  /** Comprueba si un elemento de carga sigue visible (y no dentro de una sección oculta con display:none). */
  function esVisible(el) {
    if (!el || el.isConnected === false) return false;
    let cur = el;
    while (cur && cur !== document) {
      if (cur.hidden === true) return false;
      if (cur.style && (cur.style.display === 'none' || cur.style.visibility === 'hidden')) return false;
      if (typeof window.getComputedStyle === 'function' && cur.nodeType === 1) {
        try {
          const cs = window.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        } catch (e) { /* entorno sin getComputedStyle real */ }
      }
      cur = cur.parentElement || cur.parentNode;
    }
    return true;
  }
  function hayEsqueletoVisible() {
    if (!document || typeof document.querySelectorAll !== 'function') return false;
    const nodos = document.querySelectorAll('.sar-cargando, .sp-carga');
    for (let i = 0; i < nodos.length; i++) {
      if (esVisible(nodos[i])) return true;
    }
    return false;
  }
  function marcarCambioVista(ahoraMs) { ultimoCambioVista = ahoraMs != null ? ahoraMs : Date.now(); }
  function pantallaOcupada(ahoraMs, graciaMs) {
    if (hayEsqueletoVisible()) return true;
    const t = ahoraMs != null ? ahoraMs : Date.now();
    return ultimoCambioVista > 0 && (t - ultimoCambioVista) >= 0 && (t - ultimoCambioVista) < (graciaMs != null ? graciaMs : GRACIA_VISTA_MS);
  }
  const dormirReal = (ms) => new Promise(r => setTimeout(r, ms));

  /** Cede el paso a la pantalla abierta mientras haya esqueleto visible o cambio de vista reciente (< 4 s), con tope de 20 s por espera y 90 s acumulados por sincronización. */
  async function esperarTurno(opc) {
    const o = opc || {};
    const ahora = typeof o.ahora === 'function' ? o.ahora : Date.now;
    const dormir = typeof o.dormir === 'function' ? o.dormir : dormirReal;
    const graciaMs = o.graciaMs != null ? o.graciaMs : GRACIA_VISTA_MS;
    const topeMs = o.topeEsperaMs != null ? o.topeEsperaMs : TOPE_ESPERA_MS;
    const topeAcumMs = o.topeAcumuladoMs != null ? o.topeAcumuladoMs : TOPE_ACUMULADO_MS;
    const pollMs = o.pollMs != null ? o.pollMs : POLL_ESPERA_MS;
    const est = o._estado || null;
    if (est && est.esperaUsadaMs >= topeAcumMs) return 0;
    const restanteAcum = est ? Math.max(0, topeAcumMs - est.esperaUsadaMs) : topeMs;
    const limiteEstaVez = Math.min(topeMs, restanteAcum);
    if (limiteEstaVez <= 0) return 0;
    const inicio = ahora();
    let ciclos = 0;
    while (pantallaOcupada(ahora(), graciaMs)) {
      const transcurrido = ahora() - inicio;
      if (transcurrido >= limiteEstaVez) break;
      const espera = Math.min(pollMs, Math.max(1, limiteEstaVez - transcurrido));
      await dormir(espera);
      ciclos++;
      if (ciclos > 2000) break; // resguardo si un reloj simulado no avanza
    }
    const usado = Math.max(0, ahora() - inicio);
    if (est) est.esperaUsadaMs += usado;
    return usado;
  }

  /** Baja una colección completa por páginas de tamPagina (500) usando startAfter, respetando lim total y cediendo entre páginas. */
  async function descargarColeccion(col, lim, ord, opc) {
    const o = opc || {}, f = fs(), D = db();
    const tamPagina = Math.max(1, Math.floor(Number(o.tamPagina) || TAM_PAGINA));
    const pausaMs = o.pausaPaginaMs != null ? o.pausaPaginaMs : PAUSA_PAGINA_MS;
    const dormir = typeof o.dormir === 'function' ? o.dormir : dormirReal;
    const puedePaginar = typeof f.startAfter === 'function';
    const colRef = f.collection(D, col);
    const vistos = new Set();
    let ultimoDoc = null, total = 0, sinFoto = 0, desdeCache = false;
    const contarFoto = col === 'Catalogo_Productos' && window.SAR_CatalogoVista && typeof window.SAR_CatalogoVista.faltaFoto === 'function';
    const maxPags = Math.max(1, Math.ceil(lim / tamPagina) + 1);
    for (let pag = 0; pag < maxPags && total < lim; pag++) {
      if (pag > 0 && pausaMs > 0) await dormir(pausaMs);
      await esperarTurno(o);
      const pedir = puedePaginar ? Math.min(tamPagina, lim - total) : lim;
      const conds = [];
      if (ord) conds.push(f.orderBy(ord, 'desc'));
      if (ultimoDoc && puedePaginar) conds.push(f.startAfter(ultimoDoc));
      conds.push(f.limit(pedir));
      const sn = await f.getDocs(f.query(colRef, ...conds));
      if (sn && sn.metadata && sn.metadata.fromCache) {
        desdeCache = true;
        if (o._estado) o._estado.incompleta = true;
      }
      const docs = Array.isArray(sn && sn.docs) ? sn.docs : (() => { const a = []; if (sn && sn.forEach) sn.forEach(d => a.push(d)); return a; })();
      let nuevos = 0;
      for (const d of docs) {
        const id = d && d.id != null ? String(d.id) : '';
        if (id && vistos.has(id)) continue;
        if (id) vistos.add(id);
        total++; nuevos++;
        if (contarFoto) {
          const data = typeof d.data === 'function' ? d.data() : d;
          if (window.SAR_CatalogoVista.faltaFoto(data)) sinFoto++;
        }
        if (total >= lim) break;
      }
      if (!puedePaginar || docs.length < pedir || total >= lim || nuevos === 0) break;
      const nuevoUlt = docs[docs.length - 1];
      if (!nuevoUlt || (ultimoDoc && nuevoUlt.id != null && nuevoUlt.id === ultimoDoc.id)) break;
      ultimoDoc = nuevoUlt;
    }
    if (contarFoto && !desdeCache) window.SAR_SinFoto = sinFoto;
    return total;
  }

  /** Descarga todo a local y sube lo pendiente. opc: {forzar, aviso, alAbrir} */
  async function sincronizar(opc) {
    const o = opc || {}; if (corriendo || !usuario() || !fs() || !db()) return;
    const ahora = typeof o.ahora === 'function' ? o.ahora : Date.now;
    const dormir = typeof o.dormir === 'function' ? o.dormir : dormirReal;
    const usrActual = usuario();
    if (!o.forzar && !o.alAbrir && copiaReciente(usrActual, ahora(), MIN_ENTRE)) return pintarReposo();
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    const red = window.SAR_Cola ? await window.SAR_Cola.hayConexion() : online;
    if (!red) { pintarReposo(); if (o.aviso && window.showToast) window.showToast('Sin conexión', 'Se sincronizará solo al volver internet.', 'warning'); return; }
    corriendo = true;
    const f = fs(), partes = ['admin', 'superadmin', 'operador'].includes(rol()) ? PARTES_STAFF : PARTES_BASICO;
    const estado = { incompleta: false, esperaUsadaMs: 0 };
    const ctx = Object.assign({}, o, { _estado: estado });
    let n = 0, k = 0;
    try {
      /* La cola SAR_Cola sube de inmediato, sin esperar a la pantalla ni a la copia reciente */
      if (window.SAR_Cola) { badge('bajando', 'Subiendo lo hecho sin conexión…'); await window.SAR_Cola.procesar().catch(() => {}); }
      /* Al abrir: si la copia completa del MISMO usuario tiene menos de 30 min, no vuelve a bajar todo;
         enciende oyentes en vivo, restaura contadores de la campana y mantiene reserva de folios e imágenes cediendo a la pantalla */
      if (o.alAbrir && !o.forzar && copiaReciente(usrActual, ahora(), RECIENTE_ABRIR)) {
        restaurarContadores(usrActual);
        vivo(partes === PARTES_STAFF);
        completaHecha = true;
        if (partes === PARTES_STAFF && window.SAR_Bultos && window.SAR_Bultos.reservarTramo) {
          await esperarTurno(ctx);
          await window.SAR_Bultos.reservarTramo().catch(() => {});
        }
        if (window.SAR_Imagenes && typeof window.SAR_Imagenes.cargar === 'function') {
          await esperarTurno(ctx);
          await window.SAR_Imagenes.cargar().catch(() => {});
        }
        if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') window.dispatchEvent(new Event('sar-avisos'));
        return;
      }
      const vivos = oyentes.length > 0 && completaHecha && vivoUsuario === usrActual;
      const aBajar = partes.filter(p => !(vivos && VIVAS.has(p[0])));
      for (const [col, txt, lim, ord] of aBajar) {
        badge('bajando', `Descargando ${txt} (${++k}/${aBajar.length})`);
        try { n += await descargarColeccion(col, lim, ord, ctx); } catch (e) { if (!esPermisoDenegado(e)) estado.incompleta = true; }
      }
      if (partes === PARTES_STAFF) {
        try {
          badge('bajando', 'Descargando etiquetas de cajas…');
          const tamPag = Math.max(1, Math.floor(Number(o.tamPagina) || TAM_PAGINA));
          const maxPags = Math.max(MAX_PAGINAS_BULTOS, Math.ceil(36000 / tamPag));
          const pausaMs = o.pausaPaginaMs != null ? o.pausaPaginaMs : PAUSA_PAGINA_MS;
          const antesDePagina = async (pag) => { if (pag > 0 && pausaMs > 0) await dormir(pausaMs); await esperarTurno(ctx); };
          const alRecibirPagina = (info) => { if (info && info.fromCache) estado.incompleta = true; };
          const B = window.SAR_Bultos;
          if (B && typeof B.consultarTodosBultos === 'function') {
            const todosB = await B.consultarTodosBultos({ forzar: true, tamPagina: tamPag, maxPaginas: maxPags, antesDePagina, alRecibirPagina });
            n += todosB.length;
          } else {
            const colC = f.collection(db(), 'Contadores'), puedePaginar = typeof f.startAfter === 'function', vistosB = new Set();
            let ultB = null;
            for (let pag = 0; pag < maxPags; pag++) {
              await antesDePagina(pag);
              const conds = [f.where('tipo', '==', 'bulto')];
              if (ultB && puedePaginar) conds.push(f.startAfter(ultB));
              conds.push(f.limit(tamPag));
              const sb = await f.getDocs(f.query(colC, ...conds));
              if (sb && sb.metadata && sb.metadata.fromCache) estado.incompleta = true;
              const docsB = Array.isArray(sb && sb.docs) ? sb.docs : (() => { const a = []; if (sb && sb.forEach) sb.forEach(d => a.push(d)); return a; })();
              for (const d of docsB) { const id = d && d.id ? d.id : ''; if (id && vistosB.has(id)) continue; if (id) vistosB.add(id); n++; }
              if (docsB.length < tamPag || !puedePaginar) break;
              const nuevoUlt = docsB[docsB.length - 1];
              if (!nuevoUlt || (ultB && nuevoUlt.id === ultB.id)) break;
              ultB = nuevoUlt;
            }
          }
        } catch (e) { if (!esPermisoDenegado(e)) estado.incompleta = true; }
      }   /* v21.347 / v21.379: todas las cajas paginadas de a 500 con startAfter (hasta 36.000) cediendo a la pantalla */
      vivo(partes === PARTES_STAFF);
      if (partes === PARTES_STAFF && window.SAR_Bultos && window.SAR_Bultos.reservarTramo) window.SAR_Bultos.reservarTramo().catch(() => {});   /* v21.247: folios de etiquetas listos para usar sin internet */
      if (window.SAR_Solicitudes && window.SAR_Solicitudes.publicarCatalogo && partes === PARTES_STAFF) { await esperarTurno(ctx); await window.SAR_Solicitudes.publicarCatalogo().catch(() => {}); }
      if (window.SAR_Imagenes && typeof window.SAR_Imagenes.cargar === 'function') { await esperarTurno(ctx); await window.SAR_Imagenes.cargar(true).catch(() => {}); }
      if (partes === PARTES_STAFF) {
        try {
          await esperarTurno(ctx);
          const pc = await f.getDocs(f.query(f.collection(db(), 'Catalogo_Productos'), f.where('fotoEstado', '==', 'por_confirmar'), f.limit(2000)));
          if (pc && pc.metadata && pc.metadata.fromCache) estado.incompleta = true;
          else window.SAR_FotosPorConfirmar = pc.size;
        } catch (e) { if (!esPermisoDenegado(e)) estado.incompleta = true; }
      }
      completaHecha = !estado.incompleta;
      if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') window.dispatchEvent(new Event('sar-avisos'));
      if (!estado.incompleta) {
        guardarMarca(usrActual, ahora(), { sinFoto: window.SAR_SinFoto, fotosPorConfirmar: window.SAR_FotosPorConfirmar });
        if (o.aviso && window.showToast) window.showToast('Sincronizado', `${n} registros guardados en este equipo y cambios subidos.`, 'success');
      } else {
        invalidarMarcaUsuario();
        if (o.aviso && window.showToast) window.showToast('Sincronización incompleta', 'No llegaron todos los datos del servidor; se volverá a intentar en la próxima apertura.', 'warning');
      }
    } finally { corriendo = false; pintarReposo(); }
  }

  /* v21.244: además de la descarga completa, escucha en vivo lo que más cambia: cada cambio baja solo (se paga solo lo que cambió)
     y queda en la copia local, así que sin internet se trabaja con lo último que se vio. */
  function cortar() { oyentes.forEach(o => { try { o.u(); } catch (e) { /* ya cerrado */ } }); oyentes = []; vivoStaff = null; vivoUsuario = ''; completaHecha = false; }
  function vivo(staff) {
    if (vivoStaff === staff && vivoUsuario === usuario() && oyentes.length) return; cortar(); vivoStaff = staff; vivoUsuario = usuario();
    const f = fs(); if (!f || !f.onSnapshot || !usuario() || !staff) return;   /* básicos: solo la descarga periódica (menos lecturas en su teléfono) */
    const ABIERTAS = ['NUEVA', 'PREPARACION', 'LISTA'];
    const q = [f.query(f.collection(db(), 'Insumos'), f.limit(5000)), f.query(f.collection(db(), 'Bodegas'), f.limit(200)),
      f.query(f.collection(db(), 'Solicitudes_Insumos'), f.where('estado', 'in', ABIERTAS), f.limit(500))];   /* v21.347: bultos se bajan completos paginados en sincronizar() sin corte ascendente */
    q.forEach(x => { const o = {}; try { o.u = f.onSnapshot(x, { includeMetadataChanges: false }, (sn) => {
        if (sn && sn.metadata && (sn.metadata.fromCache || sn.metadata.hasPendingWrites)) return;   /* solo lo que de verdad llegó del servidor */
        try { localStorage.setItem(CLAVE_VIVO, new Date().toISOString()); } catch (e) { /* sin almacenamiento */ } pintarReposo(); },
        () => { oyentes = oyentes.filter(y => y !== o); pintarReposo(); });   /* caído (sin permiso): sale de la lista; la descarga periódica lo cubre */
      oyentes.push(o); } catch (e) { /* sin onSnapshot */ } });
  }
  /* cambio de usuario (cerrar sesión sin recargar): se cortan los oyentes y se vuelve a sincronizar con el nuevo */
  let ultimoUsuario = '', primeraVez = true;
  function vigilarUsuario() { const u = usuario(); if (primeraVez) { if (u) { primeraVez = false; ultimoUsuario = u; } return; }   /* el primer ingreso lo atiende arrancar() */
    if (u === ultimoUsuario) return; ultimoUsuario = u; cortar(); if (u) setTimeout(() => sincronizar({ forzar: true }), 3000); pintarReposo(); }
  function observarVistas() {
    if (typeof window.addEventListener === 'function') window.addEventListener('hashchange', () => marcarCambioVista());
    if (typeof MutationObserver === 'function' && document && document.body) {
      try {
        new MutationObserver(() => marcarCambioVista()).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
      } catch (e) { /* sin MutationObserver */ }
    }
  }
  if (typeof module === 'undefined' && typeof document.addEventListener === 'function') {   // solo en el navegador
    const arrancar = () => {
      observarVistas();
      let i = 0; const t = setInterval(() => { i++; if (usuario() || i > 90) { clearInterval(t); if (usuario()) setTimeout(() => sincronizar({ alAbrir: true }), 15000); } }, 2000);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();
    window.addEventListener('online', () => { pintarReposo(); if (window.SAR_Cola) window.SAR_Cola.procesar().catch(() => {}); setTimeout(() => sincronizar(), 3000); });   /* v21.244: la cola sube al tiro; la descarga completa respeta los 10 min (la señal va y viene) */
    window.addEventListener('offline', pintarReposo);
    setInterval(() => sincronizar({ forzar: true }), 30 * 60 * 1000);
    setInterval(vigilarUsuario, 5000);
    /* al volver a la pestaña o al teléfono: sube lo pendiente y refresca si pasaron 10 min */
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (window.SAR_Cola) window.SAR_Cola.procesar().catch(() => {}); sincronizar(); } });
    setInterval(() => { if (window.SAR_Cola && window.SAR_Cola.pendientes().length && navigator.onLine !== false) window.SAR_Cola.procesar().catch(() => {}); }, 60 * 1000);   /* la cola se intenta cada minuto */
  }
  const api = {
    sincronizar, cortar, marcarCambioVista,
    _esperarTurno: esperarTurno, _descargarColeccion: descargarColeccion, _copiaReciente: copiaReciente,
    _hayEsqueletoVisible: hayEsqueletoVisible, _oyentes: () => oyentes.length, _completaHecha: () => completaHecha,
    _resetEstado: () => { cortar(); corriendo = false; ultimoCambioVista = 0; }
  };
  window.SAR_Sync = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : { body: null });
