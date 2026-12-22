/* ==========================================================================
   SOLICITUDES DE INSUMOS (v21.189)
   · Quien pide (rol «solicitante» o cualquier usuario): elige la bodega, marca productos de la lista (sin ver stock) o escribe lo que no encuentra, y envía.
     Si no hay internet, queda guardada en el teléfono y se envía sola al volver la conexión.
   · Quien gestiona (bodega): bandeja con las solicitudes, el stock y la ubicación de cada producto, estados, texto para picking y
     «Descargar para usar sin internet».
   Datos (sin reglas nuevas): colección Solicitudes_Ajuste con tipo 'SOLICITUD_INSUMOS' (sin campo `date`, así la pantalla de ajustes no las muestra).
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const COL_ANT = 'Solicitudes_Ajuste', COL = 'Solicitudes_Insumos', TIPO = 'SOLICITUD_INSUMOS', ID_PUB = 'catalogo-publico';
  // Página pública (solicitar.html, sin cuenta): no puede leer el inventario; usa el catálogo público que publica bodega.
  const publica = () => !!window.SAR_SOLICITUD_PUBLICA;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v) || 0;
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || ''; };
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
  const rolActual = () => String((document.body && document.body.getAttribute('data-user-role')) || '').toLowerCase();
  const esGestor = () => ['admin', 'superadmin', 'operador'].includes(rolActual());
  // Tipo de pedido (v21.209): quien pide elige primero médicos, aseo u oficina y ve solo esos productos.
  const CATS = [
    { k: 'medico', t: 'Insumos médicos', s: 'Curaciones, jeringas, catéteres, guantes de procedimiento…', ej: 'Ej: Catéter venoso periférico 22G con alas', ic: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 4 41.3 14v20L24 44 6.7 34V14z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M20.5 15h7v5.5H33v7h-5.5V33h-7v-5.5H15v-7h5.5z" fill="currentColor"/></svg>' },
    { k: 'aseo', t: 'Aseo', s: 'Limpieza, papel higiénico, toallas, bolsas, jabón…', ej: 'Ej: Cloro gel 900 ml', ic: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M18 6h10v6h-4l8 4" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 12h12l3 8v20a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V20z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M14 26h18" stroke="currentColor" stroke-width="3"/><circle cx="38" cy="10" r="2" fill="currentColor"/><circle cx="42" cy="15" r="1.6" fill="currentColor"/><circle cx="37" cy="17" r="1.4" fill="currentColor"/></svg>' },
    { k: 'oficina', t: 'Oficina', s: 'Resmas, lápices, carpetas, tóner, corchetes…', ej: 'Ej: Resma papel carta 75 g', ic: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M12 6h17l9 9v27H12z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M29 6v9h9" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M18 24h14M18 30h14M18 36h9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>' }
  ];
  const catDe = (k) => CATS.find(c => c.k === k) || null;
  // Mismas palabras que usa el ingreso para proponer el tipo (script.js); lo marcado como aseo u oficina en el producto manda.
  const RX_ASEO = /\b(cloro|detergente|desinfectante|lavaloza|jab[oó]n|toalla\s+(de\s+)?(papel|nova)|papel\s+higi[eé]nico|bolsa\s+(de\s+)?(basura|residuo)|escobill|trapero|paño|pa[nñ]o\s+de\s+limpieza|limpia|ambientador|alcohol\s+gel|sanitizante|virutilla|esponja|basurero|guante\s+(de\s+)?(aseo|goma|dom[eé]stico)|dispensador)/i;
  const RX_OFI = /\b(l[aá]piz|lapicera|bol[ií]grafo|resma|carpeta|archivador|cuaderno|corchete|grapa|post[\s-]?it|plum[oó]n|tinta|toner|t[oó]ner|sobre|cinta\s+adhesiva|cartulina|regla|tijera\s+de\s+oficina)\b/i;
  function tipoDe(i) { const t = String((i && (i.tipoInsumo || i.t)) || ''); if (t === 'aseo' || t === 'oficina') return t; const n = String((i && (i.name || i.nombre)) || ''); return RX_ASEO.test(n) ? 'aseo' : RX_OFI.test(n) ? 'oficina' : 'medico'; }
  const ESTADOS = { NUEVA: 'Enviada', PREPARACION: 'Procesando', LISTA: 'Procesada', ENTREGADA: 'Cerrada', ANULADA: 'Anulada' };
  // Recorrido que ven ambas partes (v21.211): Enviada → Procesando → Procesada (bodega movió el stock) → Cerrada (entregada)
  const PASOS = ['NUEVA', 'PREPARACION', 'LISTA', 'ENTREGADA'], AV_EST = { NUEVA: 'enviada', PREPARACION: 'procesando', LISTA: 'procesada', ENTREGADA: 'cerrada', ANULADA: 'anulada' };
  function recorridoHTML(estado) {
    if (estado === 'ANULADA') return '<div class="si-rec si-rec--anulada"><span class="si-rec-p on">Anulada</span></div>';
    const k = estado === 'ENTREGADA' ? PASOS.length : Math.max(0, PASOS.indexOf(estado === 'POR_ENVIAR' ? 'NUEVA' : estado));   // cerrada: todos los pasos hechos, nada late
    return `<ol class="si-rec" aria-label="Estado: ${esc(ESTADOS[estado] || 'Por enviar')}">${PASOS.map((p, i) => `<li class="si-rec-p${i < k ? ' hecho' : i === k ? ' on' : ''}"><i aria-hidden="true"></i><span>${ESTADOS[p]}</span></li>`).join('')}</ol>`;
  }
  const avisar = (o) => { const P = window.SAR_Progreso; if (P && P.aviso) P.aviso(o); else toast(o.titulo, o.texto || '', 'info'); };

  // ---------------- datos que vienen de Firestore: se limpian antes de mostrarlos o usarlos (v21.212) ----------------
  // Quien pide escribe sin cuenta: nada de lo que manda se pinta sin escapar, los números se fuerzan a enteros y las
  // decisiones de bodega (estado de línea, lotes, movido…) en una solicitud aún «Enviada» se descartan: solo bodega las escribe.
  const FOTO_OK = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  const ent = (v, max) => Math.max(0, Math.min(max || 1e6, Math.floor(num(v))));
  const CAMPOS_BODEGA = ['estado', 'entregar', 'seleccion', 'movido', 'movidos', 'recibido', 'recibidos', 'transito', 'asociado', 'asociadoPor', 'insumoIdOrig', 'revisadoPor', 'revisadoEn', 'grupos', 'aliasContado'];
  function limpiarSol(x, id) {
    if (!x || typeof x !== 'object') return x; const s = { ...x }; if (id) s.numero = id;
    const nueva = s.estado === 'NUEVA';
    s.lineas = (Array.isArray(s.lineas) ? s.lineas : []).slice(0, 200).map(l0 => {
      const l = { ...(l0 && typeof l0 === 'object' ? l0 : {}) };
      if (nueva && !l.soloConteo) CAMPOS_BODEGA.forEach(k => { delete l[k]; });
      l.nombre = String(l.nombre || '').slice(0, 300); l.cantidad = ent(l.cantidad); if ('entregar' in l) l.entregar = ent(l.entregar); if ('reiterado' in l) l.reiterado = ent(l.reiterado, 365);
      if ('aliasComun' in l) { l.aliasComun = String(l.aliasComun || '').replace(/\s+/g, ' ').trim().slice(0, 90); if (!l.aliasComun) delete l.aliasComun; }
      l.foto = FOTO_OK.test(String(l.foto || '')) ? l.foto : ''; if (!l.foto) delete l.foto;
      if (l.unidad === 'caja') l.cajas = Math.max(1, ent(l.cajas, 9999)); else { delete l.unidad; delete l.cajas; }   /* 4.348 */
      if ('porCaja' in l) { l.porCaja = ent(l.porCaja, 1e5); if (!l.porCaja) delete l.porCaja; }
      if (l.estado && !['pendiente', 'ok', 'parcial', 'no_hay'].includes(l.estado)) delete l.estado;
      if (Array.isArray(l.seleccion)) l.seleccion = l.seleccion.map(z => ({ ...z, qty: ent(z.qty), lote: String(z.lote || ''), bodega: String(z.bodega || ''), clave: String(z.clave || ''), vence: String(z.vence || ''), insumoId: String(z.insumoId || ''), ...(Array.isArray(z.bultos) ? { bultos: z.bultos.slice(0, 50).map(c => ({ folio: String(c.folio || '').slice(0, 20), qty: ent(c.qty), sub: ent(c.sub) })) } : {}) })); else delete l.seleccion;
      return l;
    });
    ['solicitante', 'correo', 'servicio', 'nota', 'bodega', 'bodegaSolicitada', 'bodegaConfirmada', 'bodegaConfirmadaId', 'destino', 'requester'].forEach(k => { if (k in s) s[k] = String(s[k] == null ? '' : s[k]).slice(0, 300); });
    if (nueva) { delete s.bodegaConfirmada; delete s.bodegaConfirmadaId; delete s.reasignadaBodega; }
    if (s.correlativo && !/^SOL-\d{4}-\d{4,6}$/.test(String(s.correlativo))) delete s.correlativo;
    if (!ESTADOS[s.estado]) s.estado = 'NUEVA';
    if (s.conteo && typeof s.conteo === 'object') {
      const c = { ...s.conteo };
      c.items = (Array.isArray(c.items) ? c.items : []).slice(0, 500).map(i => ({ k: String(i.k || ''), n: String(i.n || '').slice(0, 300), sis: ent(i.sis), obj: ent(i.obj), contado: ent(i.contado), ...(i.recontado !== undefined ? { recontado: ent(i.recontado) } : {}) }));
      ['descontado', 'sobrantes'].forEach(k => { c[k] = (Array.isArray(c[k]) ? c[k] : []).map(z => ({ nombre: String(z.nombre || ''), sistema: ent(z.sistema), contado: ent(z.contado), usado: ent(z.usado), sobrante: ent(z.sobrante) })); });
      if (nueva && c.estado && !['reconteo', 'recontado', 'aplicado'].includes(c.estado)) delete c.estado;
      c.reconteo = (Array.isArray(c.reconteo) ? c.reconteo : []).map(String); s.conteo = c;
    }
    return s;
  }

  // ---------------- lógica pura ----------------
  /** Código de la solicitud: SI-AAAAMMDD-HHMM-XXX (se calcula en el teléfono, sirve sin internet). */
  function numeroSolicitud(d, azar) { const p = (n) => String(n).padStart(2, '0'); return `SI-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}-${azar !== undefined ? String(azar).padStart(3, '0') : String(azarSeguro()).padStart(6, '0')}`; }
  /** 6 dígitos al azar (antes 3: dos teléfonos en el mismo minuto podían chocar y la segunda se perdía). */
  function azarSeguro() { try { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % 1000000; } catch (e) { return Math.floor(Math.random() * 1000000); } }
  /** Agrega o suma una línea; las líneas manuales se juntan por nombre. */
  function agregarLinea(lineas, n) {
    const k = norm(n.nombre); if (!k) return lineas;
    const al = String(n.aliasComun || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    const x = lineas.find(l => norm(l.nombre) === k && !!l.manual === !!n.manual);
    if (x) { fijarCant(x, cantVisible(x) + Math.max(1, Math.floor(num(n.cantidad) || 1))); if (al) x.aliasComun = al; }
    else lineas.push({ nombre: String(n.nombre).trim(), cantidad: Math.max(1, Math.floor(num(n.cantidad) || 1)), manual: !!n.manual, ...(al ? { aliasComun: al } : {}) });
    return lineas;
  }
  /** v21.314 (4.348): quien pide elige Unidades o Cajas. `cantidad` sigue en UNIDADES (reparto y stock); con cajas se guarda además
   *  `cajas` (lo pedido) y `porCaja` (u/caja de la ficha, si se conoce). Sin u/caja en la ficha, `cantidad` = cajas y lo ajusta bodega. */
  function cantVisible(l) { return l && l.unidad === 'caja' ? Math.max(1, Math.floor(num(l.cajas) || 1)) : Math.max(1, Math.floor(num(l && l.cantidad) || 1)); }
  function fijarCant(l, n) { const v = Math.max(1, Math.min(9999, Math.floor(num(n) || 1))); if (l.unidad === 'caja') { const pc = Math.floor(num(l.porCaja)); l.cajas = v; l.cantidad = pc > 0 ? v * pc : v; } else l.cantidad = v; return l; }
  function fijarUnidad(l, unidad) { if (!l) return l; const v = cantVisible(l); if (unidad === 'caja') l.unidad = 'caja'; else { delete l.unidad; delete l.cajas; } return fijarCant(l, v); }
  function textoPide(l) { if (!l || l.unidad !== 'caja') return ''; const c = cantVisible(l), pc = Math.floor(num(l.porCaja)), cj = `${c} caja${c === 1 ? '' : 's'}`; return pc > 0 ? `${cj} = ${c * pc} u. (${pc} u./caja)` : `${cj} (la ficha no dice cuántas u. trae la caja)`; }
  function ponerPorCaja(l) { const it = (insumos || []).find(x => x.id === l.insumoId), pc = Math.floor(num(it && it.unidadesPorCaja)); if (pc > 0) { l.porCaja = pc; fijarCant(l, cantVisible(l)); } }
  function equivUnidad(l) { const pc = Math.floor(num(l && l.porCaja)); return l && l.unidad === 'caja' ? textoPide(l) : (pc > 0 ? `1 caja = ${pc} u.` : ''); }
  /** Texto para pegar en WhatsApp / picking. */
  function textoPicking(s, info) {
    const L = (s.lineas || []).map((l, i) => { if (l.soloConteo) return null; const x = info && info[i]; return `${i + 1}. ${l.nombre} × ${l.cantidad}${l.unidad === 'caja' ? ` (${textoPide(l)})` : ''}${x && x.ubicacion ? ` · ${x.ubicacion}` : ''}${x && x.stock != null ? ` (hay ${x.stock})` : ''}`; });
    return `Solicitud ${s.correlativo || s.numero}${catDe(s.categoria) ? ' · ' + catDe(s.categoria).t : ''} · ${s.bodega || ''}\nPide: ${s.solicitante || s.requester}${s.correo ? ' <' + s.correo + '>' : ''}${s.servicio ? ' (' + s.servicio + ')' : ''}\n${L.filter(Boolean).join('\n')}${s.nota ? '\nNota: ' + s.nota : ''}`;
  }
  /** Stock y ubicación de una línea a partir de los insumos leídos: coincide por id o por nombre. */
  function infoLinea(l, insumos, bodega) {
    const k = norm(l.asociado || l.nombre), docs = insumos.filter(i => (l.insumoId && i.id === l.insumoId) || norm(i.name) === k);
    if (!docs.length) return { stock: null, ubicacion: '', otras: [] };
    const enBod = docs.filter(d => !bodega || d.location === bodega), pool = enBod.length ? enBod : docs;
    const otras = [...new Set(docs.filter(d => num(d.quantity) > 0 && d.location !== bodega).map(d => `${d.location}: ${num(d.quantity)}`))];
    const est = (pool.find(d => d.ubicacionEstante) || {}).ubicacionEstante;
    return { stock: pool.reduce((t, d) => t + num(d.quantity), 0), ubicacion: [pool[0].location, est].filter(Boolean).join(' · '), otras };
  }

  // ---------------- datos ----------------
  let insumos = [], bodegas = [], bodegasActivas = [], cargado = false;
  /** v21.280: infiere bodega destino sugerida por categoría (aseo, oficina, médico) sobre todas las bodegas activas. */
  function inferirDestinosPorDefecto(listaBodegas, explicito) {
    const out = { ...(explicito || {}) };
    const activas = (Array.isArray(listaBodegas) ? listaBodegas : []).filter(b => b && b.isActive !== false && !b.archivada && String(b.name || b.nombre || '').trim());
    const nomDe = (b) => String(b.name || b.nombre || '').trim().replace(/\s+/g, ' ');
    if (!out.aseo) { const b = activas.find(x => /\baseo\b/.test(norm(nomDe(x)))); if (b) out.aseo = nomDe(b); }
    if (!out.oficina) { const b = activas.find(x => /\boficina\b/.test(norm(nomDe(x)))); if (b) out.oficina = nomDe(b); }
    if (!out.medico) { const b = activas.find(x => x.type === 'transitoria' || /\btransitoria\b/.test(norm(nomDe(x)))); if (b) out.medico = nomDe(b); }
    return out;
  }
  /** v21.227: si no se pudo leer el inventario, avisarlo (antes se callaba y todo aparecía sin stock). */
  function errorBase(e) { console.error('[Solicitudes] inventario no leído', e); toast('No pude leer el inventario', 'El stock que ves puede no estar al día: ' + ((e && e.message) || e) + '. Recarga la página.', 'error'); }
  async function cargarBase() {
    if (publica()) {
      const f = fs(), d = await f.getDoc(f.doc(f.collection(db(), COL), ID_PUB)); if (!d.exists()) throw new Error('Bodega aún no publica la lista de productos.');
      const x = d.data(); window.SAR_CatalogoPublico = x; bodegas = x.bodegas || []; insumos = [];
      const rawDest = Array.isArray(x.bodegasDestino) && x.bodegasDestino.length ? x.bodegasDestino : bodegas.map(nm => ({ id: '', name: nm }));
      bodegasActivas = rawDest.map(b => (typeof b === 'string' ? { id: '', name: b } : { id: String(b.id || ''), name: String(b.name || b.nombre || '').trim().replace(/\s+/g, ' '), type: String(b.type || '') })).filter(b => b.name && b.name !== 'En tránsito').sort((a, b) => a.name.localeCompare(b.name, 'es'));
      destinosStaff = inferirDestinosPorDefecto(bodegasActivas, x.destinos || {});
      Object.keys(x.productos || {}).forEach(b => (x.productos[b] || []).forEach(p => insumos.push({
        id: p.i || '', name: p.n, location: b, codigoMP: p.c || '', ...(p.pc ? { unidadesPorCaja: p.pc } : {}),
        ...(p.t ? { tipoInsumo: p.t } : {}),
        ...(Array.isArray(p.al) && p.al.length ? { aliases: p.al } : {}),
        ...(p.ap ? { alias_principal: p.ap } : {})
      })));
      if (window.SAR_AliasInsumos) window.SAR_AliasInsumos.hidratarLista(insumos);
      if (window.SAR_Imagenes && window.SAR_Imagenes.sumarIndice && x.fotos) window.SAR_Imagenes.sumarIndice(x.fotos);
      cargado = true; return;
    }
    // todos los productos y la ubicación aunque venga solo como bodegaNombre (v21.214). v21.227: Firestore admite máximo 10.000 por consulta
    // (con 20.000 la lectura fallaba y la bandeja veía todo «sin stock» y el catálogo público no se actualizaba)
    const f = fs(), a = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(10000))), l = []; a.forEach(d => { const x = d.data(); if (x.fusionadoEn) return; l.push({ id: d.id, ...x, location: String(x.location || x.bodegaNombre || '').trim().replace(/\s+/g, ' ') }); }); insumos = l;   /* v21.228: nombre de bodega sin espacios de más */
    if (window.SAR_AliasInsumos) window.SAR_AliasInsumos.hidratarLista(insumos);
    try {
      const b = await f.getDocs(f.collection(db(), 'Bodegas')), n = [], act = [], exp = {};
      b.forEach(d => {
        const x = d.data(), nm = String(x.nombre || x.name || d.id).trim().replace(/\s+/g, ' ');
        if (!nm) return;
        n.push(nm);
        if (x.isActive !== false && !x.archivada && nm !== 'En tránsito') {
          act.push({ id: d.id, name: nm, type: String(x.type || ''), pedidos: x.pedidos });
          if (x.pedidos === 'medico' || x.pedidos === 'aseo' || x.pedidos === 'oficina') { if (!exp[x.pedidos]) exp[x.pedidos] = nm; }
          else if (x.type === 'transitoria' && x.pedidos !== '' && x.pedidos !== false && !exp.medico) exp.medico = nm;
        }
      });
      bodegasActivas = act.sort((x, y) => x.name.localeCompare(y.name, 'es'));
      destinosStaff = inferirDestinosPorDefecto(bodegasActivas, exp);
      bodegas = n.filter(Boolean).sort();
    } catch (e) { bodegas = []; bodegasActivas = []; destinosStaff = {}; }
    // también las ubicaciones que tienen productos aunque no estén en Bodegas (antes esos productos no salían en la lista pública)
    bodegas = [...new Set(bodegas.concat(insumos.map(i => i.location)).filter(b => b && b !== 'En tránsito'))].sort();
    cargado = true;
  }
  const aliasDeItem = (i) => {
    if (window.SAR_AliasInsumos) return window.SAR_AliasInsumos.obtener(i);
    return { aliases: Array.isArray(i && i.aliases) ? i.aliases : [], alias_principal: String((i && i.alias_principal) || '') };
  };
  const subAliasHTML = (x) => {
    const A = window.SAR_AliasInsumos;
    const txt = A ? A.textoEtiqueta({ name: x.nombre || x.name, aliases: x.aliases, alias_principal: x.alias_principal })
      : [x.alias_principal, ...(Array.isArray(x.aliases) ? x.aliases : [])].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    return txt ? `<small class="sar-alias-sub">También conocido como: ${esc(txt)}</small>` : '';
  };
  const listaDe = (bodega, cat) => { const m = new Map(); insumos.filter(i => i.location === bodega && i.status !== 'CUARENTENA').forEach(i => { const k = norm(i.name), t = tipoDe(i); if (!k || (!(!cat || cat === '*' || t === cat))) return; const al = aliasDeItem(i); if (!m.has(k)) m.set(k, { nombre: i.name, id: i.id, codigo: i.codigoMP || i.codigoSAR || i.code || '', tipo: t, aliases: al.aliases, alias_principal: al.alias_principal, pc: Math.floor(num(i.unidadesPorCaja)) || 0 }); else { const ex = m.get(k); if ((!ex.aliases || !ex.aliases.length) && al.aliases && al.aliases.length) { ex.aliases = al.aliases; ex.alias_principal = al.alias_principal; } } }); return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')); };

  // ---------------- catálogo público para quien pide ----------------
  // Quien pide sin cuenta no puede leer Insumos ni el Catálogo. Al abrir la bandeja (cada 6 h) o «Descargar para usar sin internet»,
  // bodega publica en Solicitudes_Insumos/catalogo-publico: bodegas, nombres de productos por bodega (SIN stock) y fotos confirmadas.
  async function publicarCatalogo(forzar) {
    try { const ult = Number(localStorage.getItem('si-pub') || 0); if (!forzar && Date.now() - ult < 3600e3) return; /* cada 1 h (antes 6): lo recién ingresado aparece pronto */ } catch (e) { /* sigue */ }
    const f = fs(); if (!cargado || forzar) await cargarBase();   // forzar: relee Bodegas (destinos por tipo recién cambiados)
    const c = {}, n = {};
    try {
      const sn = await (window.SAR_CatalogoVivo ? window.SAR_CatalogoVivo.leer() : f.getDocs(f.query(f.collection(db(), 'Catalogo_Productos'), f.limit(3000))));
      const mini = (src) => new Promise(ok => { const im = new Image(); im.onload = () => { const k = Math.min(1, 96 / Math.max(im.width, im.height)), cv = document.createElement('canvas'); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); try { ok(cv.toDataURL('image/jpeg', 0.6)); } catch (e) { ok(''); } }; im.onerror = () => ok(''); im.src = src; });
      let peso = 0; const docs = []; sn.forEach(d => docs.push(d.data()));
      for (const x of docs) {
        if (x.fotoEstado === 'descartada') continue;
        const propia = x.imagen || x.imagenWeb || '', arch = x.imagenMP || ''; if (!propia && !arch) continue;
        if (x.codigoMP && arch && !x.imagen) { c[String(x.codigoMP)] = arch; continue; }
        // foto propia o de internet (guardada en el producto): miniatura de 96 px para que la lista pública no pase el límite de tamaño
        let v = null; if (x.imagen && /^https?:/.test(x.imagen)) v = { i: x.imagen }; else if (propia && peso < 700000) { const m = await mini(propia); if (m) { v = { i: m }; peso += m.length; } } else if (arch) v = { a: arch };
        if (v) [x.descripcion, x.insumoName].forEach(t => { const k = norm(t); if (k) n[k] = v; });
      }
    } catch (e) { /* sin fotos */ }
    const productos = {}; bodegas.forEach(b => { const l = listaDe(b); if (l.length) productos[b] = l.map(p => ({ n: p.nombre, i: p.id, ...(p.codigo ? { c: String(p.codigo) } : {}), ...(p.tipo !== 'medico' ? { t: p.tipo } : {}), ...(Array.isArray(p.aliases) && p.aliases.length ? { al: p.aliases.slice(0, 8) } : {}), ...(p.alias_principal ? { ap: p.alias_principal } : {}), ...(p.pc > 0 ? { pc: p.pc } : {}) })); });
    const bodegasDestino = bodegasActivas.map(b => ({ id: b.id, name: b.name, ...(b.type ? { type: b.type } : {}) }));
    await f.setDoc(f.doc(f.collection(db(), COL), ID_PUB), { tipo: 'CATALOGO_PUBLICO', bodegas: Object.keys(productos).sort(), bodegasDestino, productos, fotos: { c, n }, destinos: destinosStaff, actualizado: new Date().toISOString() });
    try { localStorage.setItem('si-pub', String(Date.now())); } catch (e) { /* sin almacenamiento */ }
  }

  // ---------------- pantalla de quien pide ----------------
  let manualAbierto = false, catSel = '', bodegaSel = '', lineas = [], busca = '', form = { solicitante: '', correo: '', servicio: '', nota: '' }, manual = { nombre: '', cantidad: 1, foto: '' }, enviando = false, editando = null, misDatos = {};
  const rootPide = () => document.getElementById('si-pide');
  /** Primer paso: ¿qué necesitas pedir? */
  const correoOk = (c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c || '').trim());
  let cambiandoQuien = false;
  /** Paso 0 (v21.211): quien pide se identifica al entrar; todas sus solicitudes quedan a su nombre y correo. */
  function pintarQuien(r) {
    const cat = catDe(catSel);
    r.innerHTML = `<div class="si-wrap">${cat ? `<div class="si-catsel si-cat--${cat.k}"><span class="si-cat-ic">${cat.ic}</span><span><small>Vas a pedir</small><b>${cat.t}</b></span><button type="button" class="btn btn-secondary btn-sm" id="si-volver">Volver</button></div>` : ''}<h2 class="si-t">¿Quién pide?</h2><p class="si-s">No necesitas usuario: solo tu nombre y correo. Tus solicitudes quedan a tu nombre y aquí verás cuando bodega las procese.</p>
      <label class="si-l">Tu nombre<input id="si-q-nom" class="si-in" value="${esc(form.solicitante)}" placeholder="Nombre y apellido" autocomplete="name"></label>
      <label class="si-l">Tu correo<input id="si-q-cor" class="si-in" type="email" value="${esc(form.correo)}" placeholder="nombre@cormumel.cl" autocomplete="email" inputmode="email"></label>
      <button type="button" class="btn btn-primary si-env" id="si-q-ok">Continuar</button><div id="si-mias"></div></div>`;
    pintarMias();
  }
  const quienHTML = () => `<div class="si-quien"><span>Pidiendo como <b>${esc(form.solicitante)}</b><small>${esc(form.correo)}</small></span><button type="button" class="btn btn-secondary btn-sm" id="si-q-x">Cambiar</button></div>`;
  // Sesión con usuario: solo para quien hace inventario de una bodega de uso (rol transitoria). Quien solo pide no la necesita.
  let sesForm = false, sesEntrando = false;
  function sesionHTML() {
    const S = window.SAR_Sesion; if (!S) return ''; const u = S.usuario();
    if (u) return `<div class="si-ses"><span>Sesión de <b>${esc(u)}</b>${window.SAR_Rol ? ' · ' + esc(window.SAR_Rol) : ''}</span><button type="button" class="btn btn-secondary btn-sm" id="si-ses-x">Cerrar sesión</button></div>`;
    if (!sesForm) return '<button type="button" class="si-ses-link" id="si-ses-in">¿Haces el inventario de una bodega? Ingresa con tu usuario</button>';
    return `<form class="si-ses-f" id="si-ses-f" autocomplete="on"><b>Ingresar con tu usuario</b><label class="si-l">Correo<input id="si-ses-c" class="si-in" type="email" autocomplete="username" inputmode="email" required></label><label class="si-l">Contraseña<input id="si-ses-p" class="si-in" type="password" autocomplete="current-password" required></label>
      <div class="si-lb"><button type="button" class="btn btn-secondary btn-sm" id="si-ses-cancel">Cancelar</button><button type="submit" class="btn btn-primary btn-sm"${sesEntrando ? ' disabled' : ''}>${sesEntrando ? 'Ingresando…' : 'Ingresar'}</button></div></form>`;
  }
  // Inicio (v21.213): dos botones principales. «Pedir insumos» se despliega en médicos/aseo/oficina y recién ahí se piden
  // nombre y correo (sin usuario). «Inventario» es lo único que pide usuario y contraseña.
  let pedirAbierto = false, vista = '';
  const IC_PEDIR = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 14h32l-3 24a4 4 0 0 1-4 3.5H15A4 4 0 0 1 11 38z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M17 14a7 7 0 0 1 14 0" fill="none" stroke="currentColor" stroke-width="3"/><path d="M20.5 24h7v4.5H32v7h-4.5V40" fill="none"/><path d="M21 22h6v5h5v6h-5v5h-6v-5h-5v-6h5z" fill="currentColor"/></svg>';
  const IC_INV = '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="10" y="8" width="28" height="34" rx="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 8V5h12v3" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="m17 24 4 4 9-9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 35h14" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="38" cy="40" r="3" fill="#8CC63F"/></svg>';
  const conUsuario = () => !!(window.SAR_Sesion && window.SAR_Sesion.usuario());
  function pintarCategorias(r) {
    const u = conUsuario();
    r.innerHTML = `<div class="si-wrap"><h2 class="si-t">¿Qué necesitas hacer?</h2>
      <div class="si-home">
        <button type="button" class="si-hbtn" id="si-h-pedir" aria-expanded="${pedirAbierto}"><span class="si-hic">${IC_PEDIR}</span><span class="si-cat-tx"><b>Pedir insumos</b><small>Médicos, aseo u oficina · no necesitas usuario</small></span><i aria-hidden="true">${pedirAbierto ? '▴' : '▾'}</i></button>
        ${pedirAbierto ? `<div class="si-cats si-cats--sub">${CATS.map(c => `<button type="button" class="si-cat si-cat--${c.k}" data-cat="${c.k}"><span class="si-cat-ic">${c.ic}</span><span class="si-cat-tx"><b>${c.t}</b><small>${c.s}</small></span><i aria-hidden="true">›</i></button>`).join('')}</div>` : ''}
        <button type="button" class="si-hbtn si-hbtn--inv" id="si-h-inv"><span class="si-hic">${IC_INV}</span><span class="si-cat-tx"><b>Inventario de bodega</b><small>${u ? 'Sesión de ' + esc(window.SAR_Sesion.usuario()) : 'Para encargadas de bodega · con tu usuario'}</small></span><i aria-hidden="true">›</i></button>
        ${window.SAR_Lev ? `<button type="button" class="si-hbtn si-hbtn--inv" id="si-h-lev"><span class="si-hic">${IC_INV}</span><span class="si-cat-tx"><b>Levantamiento (contar cajas)</b><small>Con tag «CONTADO» · con tu usuario</small></span><i aria-hidden="true">›</i></button>` : ''}
      </div>
      ${u ? `<div id="si-inv"></div><div id="si-ses">${sesionHTML()}</div>` : ''}<div id="si-mias"></div></div>`;
    if (u && window.SAR_InvMovil) window.SAR_InvMovil.boton(document.getElementById('si-inv'), { soloAvisos: true });
    pintarMias();
  }
  /** Ingreso con usuario, solo para el inventario. */
  function pintarLogin(r) {
    sesForm = true;
    r.innerHTML = `<div class="si-wrap"><div class="si-catsel si-cat--inv"><span class="si-cat-ic">${IC_INV}</span><span><small>Inventario de bodega</small><b>Ingresa con tu usuario</b></span><button type="button" class="btn btn-secondary btn-sm" id="si-volver">Volver</button></div>
      <p class="si-s">El inventario mueve el stock, por eso necesita tu usuario (el mismo del Visor). Pedir insumos no lo necesita.</p>${sesionHTML()}</div>`;
    const c = document.getElementById('si-ses-c'); if (c) setTimeout(() => c.focus(), 50);
  }
  function abrirInventario() {
    const I = window.SAR_InvMovil, rolOk = /^(transitoria|admin|superadmin|operador|administrador|global)$/i.test(String(window.SAR_Rol || ''));
    if (!conUsuario()) { vista = 'login'; pintarPide(); return; }
    if (/^contador$/i.test(String(window.SAR_Rol || '')) && window.SAR_Lev) { vista = ''; window.SAR_Lev.abrir(); return; }   /* v21.249: el contador hace el levantamiento */
    if (!rolOk) { toast('Sin inventario asignado', 'Tu usuario no tiene una bodega para inventariar. Avísale a bodega.', 'warning'); return; }
    vista = ''; if (I && I.abrir) I.abrir();
  }
  // Ícono de cámara con el trazo del Visor (reemplaza el emoji).
  const IC_CAM = '<svg class="si-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.3l1.4-2h5.6l1.4 2h2.3A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="10" r="1" fill="#8CC63F"/></svg>';
  /** Productos del tipo elegido en todas las bodegas, sin repetir (quien pide no elige bodega). */
  function listaTodos() { const m = new Map(); bodegas.forEach(b => listaDe(b, '*').forEach(p => { const k = norm(p.nombre); if (!m.has(k)) m.set(k, { ...p, bodega: b }); })); return [...m.values()]; }
  let eligiendo = '';
  function listaCat() { const m = new Map(); bodegas.forEach(b => listaDe(b, catSel).forEach(p => { const k = norm(p.nombre); if (!m.has(k)) m.set(k, { ...p, bodega: b }); })); return [...m.values()].sort((x, y) => x.nombre.localeCompare(y.nombre, 'es')); }
  /** Búsqueda por palabras: cada palabra escrita debe estar en el nombre (en cualquier orden, «cat 22» encuentra «Catéter … 22G»). */
  // Búsqueda tolerante (v21.218): sin tildes ni guiones, letras repetidas cuentan como una («D-DIMMER» = «d dimer»)
  // y cada palabra acepta una letra de diferencia («dímero» encuentra «DIMMER»; dos si la palabra es larga).
  const plano = (t) => norm(t).replace(/[^a-z0-9]+/g, ' ').replace(/([a-z])\1+/g, '$1').trim();
  function dist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1; let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) { const cur = [i]; let min = i; for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < min) min = cur[j]; } if (min > max) return max + 1; prev = cur; } return prev[b.length];
  }
  function calzaPalabra(w, nombrePlano, palabras) {
    if (nombrePlano.includes(w)) return true; if (w.length < 4) return false; const max = w.length >= 8 ? 2 : 1;
    return palabras.some(p => dist(w, p, max) <= max || (p.length > w.length && dist(w, p.slice(0, w.length), max) <= max));
  }
  function coincide(nombre, texto) { const n = plano(nombre), ps = n.split(' '), t = plano(texto).split(' ').filter(Boolean); return t.length > 0 && t.every(w => calzaPalabra(w, n, ps)); }
  function coincideProducto(p, texto) {
    const nz = (window.SAR_AliasInsumos && window.SAR_AliasInsumos.normalizarTexto) || norm;
    const q = nz(texto); if (!q) return false;
    const ws = q.split(' ').filter(Boolean);
    const cod = nz(p && (p.codigo || p.sku || p.codigoMP || p.code || ''));
    const al = aliasDeItem({ name: p && p.nombre, aliases: p && p.aliases, alias_principal: p && p.alias_principal });
    const listaAl = [al.alias_principal, ...(al.aliases || [])].filter(Boolean);
    const blobExacto = `${nz(p && p.nombre)} ${cod} ${listaAl.map(nz).join(' ')}`.trim();
    if (ws.every(w => blobExacto.includes(w))) return true;
    if (coincide(p && p.nombre, texto)) return true;
    return listaAl.some(a => coincide(a, texto));
  }
  function puntajeBusqueda(p, q0) {
    const nz = (window.SAR_AliasInsumos && window.SAR_AliasInsumos.normalizarTexto) || norm;
    const al = aliasDeItem({ name: p && p.nombre, aliases: p && p.aliases, alias_principal: p && p.alias_principal });
    const als = [al.alias_principal, ...(al.aliases || [])].filter(Boolean).map(nz);
    if (als.some(a => a === q0)) return 4;
    if (als.some(a => a.startsWith(q0))) return 3;
    if (nz(p && p.nombre).startsWith(q0)) return 2;
    if (nz(p && p.codigo).startsWith(q0)) return 1;
    return 0;
  }
  function buscarEn(lista, texto) { const nz = (window.SAR_AliasInsumos && window.SAR_AliasInsumos.normalizarTexto) || norm; const t = nz(texto).split(' ').filter(Boolean); if (!t.length) return []; return lista.filter(p => coincideProducto(p, texto)).sort((x, y) => puntajeBusqueda(y, t[0]) - puntajeBusqueda(x, t[0]) || String(x.nombre || '').localeCompare(String(y.nombre || ''), 'es')); }
  /** Bodega a la que va la solicitud: la que tiene más de los productos pedidos; si son todos a mano, la que tiene más productos de ese tipo. */
  /** Bodegas destino sugeridas por categoría (v21.280): infiere sobre todas las bodegas activas de Firestore. */
  let destinosStaff = {};
  function destinoDe(cat) {
    const d = inferirDestinosPorDefecto(bodegasActivas, (window.SAR_CatalogoPublico && window.SAR_CatalogoPublico.destinos) || destinosStaff);
    return (d && d[cat]) || '';
  }
  function opcionesBodegasDestino(extra) {
    const mapa = new Map();
    (bodegasActivas.length ? bodegasActivas : bodegas.map(nm => ({ id: '', name: nm }))).forEach(b => {
      const nm = String((b && (b.name || b.nombre)) || b || '').trim().replace(/\s+/g, ' ');
      if (!nm || nm === 'En tránsito') return;
      const k = norm(nm);
      if (!mapa.has(k)) mapa.set(k, { id: String((b && b.id) || ''), name: nm, type: String((b && b.type) || '') });
    });
    if (extra) {
      const nm = String(extra).trim().replace(/\s+/g, ' ');
      if (nm && nm !== 'En tránsito' && !mapa.has(norm(nm))) mapa.set(norm(nm), { id: '', name: nm, type: '' });
    }
    return [...mapa.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }
  function buscarIdBodega(nombre) {
    const k = norm(nombre); if (!k) return '';
    const f = bodegasActivas.find(b => norm(b.name) === k);
    return f ? String(f.id || '') : '';
  }
  /** Resuelve la bodega destino solicitada de forma retrocompatible (v21.280), corrigiendo pedidos de Aseo históricos asignados a Bodega Central. */
  function resolverBodegaSolicitada(s, mapaCustom) {
    if (!s || typeof s !== 'object') return '';
    const map = mapaCustom || inferirDestinosPorDefecto(bodegasActivas, destinosStaff);
    const explicita = String(s.bodegaSolicitada || '').trim().replace(/\s+/g, ' ');
    if (explicita) return explicita;
    const bod = String(s.bodega || '').trim().replace(/\s+/g, ' ');
    if (s.destino === 'bodega' || s.destino === 'transitoria' || s.origen === 'transitoria') {
      if (bod) return bod;
      return (s.categoria && map[s.categoria]) || '';
    }
    if (s.categoria === 'aseo') {
      if (!bod || norm(bod) === 'bodega central' || !/\baseo\b/.test(norm(bod))) return map.aseo || 'Bodega de Aseo';
      return bod;
    }
    if (s.categoria === 'oficina' && (!bod || norm(bod) === 'bodega central')) return map.oficina || bod;
    if (s.categoria === 'medico' && (!bod || norm(bod) === 'bodega central')) return map.medico || bod;
    return bod || (s.categoria && map[s.categoria]) || '';
  }
  function bodegaAuto() {
    const c = {}; lineas.forEach(l => { const i = l.insumoId && insumos.find(x => x.id === l.insumoId) || insumos.find(x => norm(x.name) === norm(l.nombre)); if (i && i.location) c[i.location] = (c[i.location] || 0) + 1; });
    const top = Object.keys(c).sort((x, y) => c[y] - c[x])[0]; if (top) return top;
    return bodegas.slice().sort((x, y) => listaDe(y, catSel).length - listaDe(x, catSel).length)[0] || '';
  }
  function pintarPide() {
    const r = rootPide(); if (!r) return;
    if (!editando && vista === 'login') { if (conUsuario()) vista = ''; else { pintarLogin(r); return; } }
    if (!catSel && !editando && window.SAR_Lev && window.SAR_Lev.enCurso()) { window.SAR_Lev.pintar(r); return; }   /* v21.249: levantamiento (contar cajas) */
    if (!catSel && !editando) { if (window.SAR_InvMovil && window.SAR_InvMovil.enCurso()) { window.SAR_InvMovil.pintar(r); return; } pintarCategorias(r); return; }
    if (!editando && (cambiandoQuien || !form.solicitante.trim() || !correoOk(form.correo))) { pintarQuien(r); return; }
    const cat = catDe(catSel);
    const sugBod = destinoDe(catSel);
    if (!bodegaSel) bodegaSel = sugBod || (opcionesBodegasDestino()[0] && opcionesBodegasDestino()[0].name) || bodegaAuto();
    const opsBod = opcionesBodegasDestino(bodegaSel);
    r.innerHTML = `<div class="si-wrap">
      ${editando ? `<div class="si-edit"><span>Modificando <b>${esc(editando.ver)}</b>: agrega, quita o cambia cantidades y guarda.</span><button type="button" class="btn btn-secondary btn-sm" id="si-edit-x">Cancelar</button></div>` : ''}
      ${cat ? `<div class="si-catsel si-cat--${cat.k}"><span class="si-cat-ic">${cat.ic}</span><span><small>Estás pidiendo</small><b>${cat.t}</b></span>${editando ? '' : '<button type="button" class="btn btn-secondary btn-sm" id="si-cat-x">Cambiar</button>'}</div>` : ''}
      <h2 class="si-t">Solicitud de ${cat ? esc(cat.t.toLowerCase()) : 'insumos'}</h2><p class="si-s">Busca lo que necesitas, elige la bodega destino y envía. Bodega confirmará de dónde sale el stock.</p>
      ${quienHTML()}
      <label class="si-l">Bodega de destino solicitada<select id="si-bod-dest" class="si-in" aria-label="Bodega de destino solicitada">${opsBod.map(b => `<option value="${esc(b.name)}"${norm(b.name) === norm(bodegaSel) ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
      <div class="si-busca">${manualAbierto ? '' : `<label class="si-l">Agregar producto<input id="si-bus" class="si-in" value="${esc(busca)}" placeholder="Escribe las primeras palabras… (${esc((cat || CATS[0]).ej.replace(/^Ej: /, 'ej: '))})" autocomplete="off" enterkeyhint="search"></label><div id="si-res"></div>`}
        ${manualAbierto ? `<div class="si-manbox"><div class="si-cab"><b>Agregar a mano</b><button type="button" class="btn btn-secondary btn-sm" id="si-man-x">Volver a buscar</button></div><small>Escribe el <b>nombre completo</b> (qué es, marca, medida o tamaño). Si puedes, <b>agrega una foto</b> (cámara o galería): de la caja, la etiqueta o uno igual. Si no tienes cómo, describe para qué se usa.</small>
          <label class="si-l">Nombre del producto<input id="si-mt" class="si-in" placeholder="${esc((cat || CATS[0]).ej)}" value="${esc(manual.nombre)}" autocomplete="off"></label>
          <div class="si-pq si-pq--man"><span>Cantidad</span><button type="button" class="si-pqb" data-mq="-1" aria-label="Uno menos">−</button><input id="si-mc" class="si-qn" type="number" min="1" value="${manual.cantidad}" inputmode="numeric" aria-label="Cantidad"><button type="button" class="si-pqb" data-mq="1" aria-label="Uno más">+</button></div>
          <div id="si-sug"></div>
          <div class="si-man"><label class="btn btn-secondary si-fbtn${manual.foto ? ' si-fbtn--ok' : ''}"><input type="file" accept="image/*" hidden id="si-mf">${manual.foto ? '<img src="' + manual.foto + '" alt="">Cambiar foto' : IC_CAM + 'Foto (opcional)'}</label><button type="button" class="btn btn-primary" id="si-ma">Agregar</button></div>
        </div>` : ''}</div>
      <h3 class="si-h">Tu solicitud (${lineas.length})</h3>
      <div class="si-car">${lineas.map((l, i) => `<div class="si-fila si-fila--al">${l.foto ? `<img class="si-lfoto" src="${esc(l.foto)}" alt="">` : ''}<div class="si-fn"><span>${esc(l.nombre)}${l.manual ? ' <em>escrito a mano</em>' : ''}</span><span class="si-uni" role="group" aria-label="Pides ${esc(l.nombre)} en"><button type="button" data-un="${Number(i)}" data-v="u" aria-pressed="${l.unidad === 'caja' ? 'false' : 'true'}"${l.unidad !== 'caja' ? ' class="on"' : ''}>Unidades</button><button type="button" data-un="${Number(i)}" data-v="caja" aria-pressed="${l.unidad === 'caja' ? 'true' : 'false'}"${l.unidad === 'caja' ? ' class="on"' : ''}>Cajas</button>${equivUnidad(l) ? `<small class="si-eq">${esc(equivUnidad(l))}</small>` : ''}</span>${l.manual ? '' : `<input type="text" class="si-in si-in--alias" data-al="${Number(i)}" maxlength="80" value="${esc(l.aliasComun || '')}" placeholder="Nombre común / cómo lo conoces (opcional)" autocomplete="off" aria-label="Nombre común opcional de ${esc(l.nombre)}">`}</div><span class="si-q"><button type="button" data-m="${Number(i)}" aria-label="Uno menos">−</button><input class="si-qn" type="number" min="1" inputmode="numeric" value="${Number(cantVisible(l))}" data-qn="${Number(i)}" aria-label="${l.unidad === 'caja' ? 'Cajas' : 'Unidades'} de ${esc(l.nombre)}"><button type="button" data-p="${Number(i)}" aria-label="Uno más">+</button></span><button type="button" class="si-x" data-x="${Number(i)}" aria-label="Quitar">✕</button></div>`).join('') || '<p class="si-v">Aún no agregas nada.</p>'}</div>
      <label class="si-l">Nota (opcional)<input id="si-not" class="si-in" value="${esc(form.nota)}" placeholder="Ej: urgente para hoy"></label>
      <button type="button" class="btn btn-primary si-env" id="si-env"${enviando ? ' disabled' : ''}>${editando ? 'Guardar cambios' : 'Enviar solicitud'}</button>
      <p class="si-v" id="si-red"></p><div id="si-mias"></div></div>`;
    estadoRed(); if (window.SAR_Imagenes) window.SAR_Imagenes.rellenar(r); pintarRes(); pintarSug(); pintarMias();
  }
  /** Coincidencias mientras se escribe; al final, «No está en la lista» abre el ingreso a mano con foto. */
  /** Coincidencias mientras se escribe. Al tocar una, aparece el recuadro de cantidad y «Agregar».
   *  Si no hay en el tipo elegido, se buscan en los otros tipos (puede estar clasificado distinto) antes de «No está». */
  function pintarRes() {
    const el = document.getElementById('si-res'); if (!el) return; const q = busca.trim();
    if (q.length < 2) { el.innerHTML = ''; return; }
    let exacto = buscarEn(listaCat(), q), otros = false;
    if (!exacto.length && catSel && catSel !== '*') { const o = buscarEn(listaTodos(), q); if (o.length) { exacto = o; otros = true; } }
    const res = exacto.length ? exacto : parecidos(q, listaCat(), 8), vis = res.slice(0, 12), cat = catDe(catSel);
    const fila = (x) => {
      const on = eligiendo === norm(x.nombre), ot = otros && x.tipo !== catSel ? catDe(x.tipo) : null;
      return `<div class="si-pr${on ? ' on' : ''}"><button type="button" class="si-p" data-elige="${esc(x.nombre)}" data-id="${esc(x.id)}" aria-expanded="${on}">${window.SAR_Imagenes ? window.SAR_Imagenes.thumb(x.nombre, { codigo: x.codigo }) : ''}<span class="si-p-txt"><span>${esc(x.nombre)}</span>${subAliasHTML(x)}${ot ? `<small class="si-otro">está en ${esc(ot.t)}</small>` : ''}</span><b>${on ? '' : '+'}</b></button>
        ${on ? `<div class="si-pq-box"><div class="si-pq"><span>Cantidad</span><button type="button" class="si-pqb" data-pq="-1" aria-label="Uno menos">−</button><input id="si-pq-in" class="si-qn" type="number" min="1" value="1" inputmode="numeric" enterkeyhint="done" aria-label="Cantidad de ${esc(x.nombre)}"><button type="button" class="si-pqb" data-pq="1" aria-label="Uno más">+</button><button type="button" class="btn btn-primary" data-add="${esc(x.nombre)}" data-id="${esc(x.id)}">Agregar</button></div><label class="si-alias-opt"><span>Nombre común / cómo lo conoces (opcional)</span><input id="si-pq-alias" class="si-in si-in--alias" type="text" maxlength="80" placeholder="Ej: pato, bránula rosada…" autocomplete="off"></label></div>` : ''}</div>`;
    };
    el.innerHTML = `<div class="si-drop">${otros ? `<p class="si-v">No está en ${esc(cat ? cat.t : 'este tipo')}, pero sí en otro tipo:</p>` : !exacto.length && vis.length ? '<p class="si-v">No hay uno exacto. ¿Es alguno de estos?</p>' : ''}${vis.map(fila).join('')}
      ${res.length > vis.length ? `<p class="si-v">Hay ${res.length - vis.length} más: escribe otra palabra para afinar.</p>` : ''}
      ${vis.length ? '' : '<p class="si-v">No encontré productos con esas palabras.</p>'}
      <button type="button" class="si-noesta" id="si-noesta"><span>${IC_CAM}</span><span><b>No está en la lista</b><small>Agrégalo a mano (foto opcional)</small></span><i aria-hidden="true">›</i></button></div>`;
    if (window.SAR_Imagenes) window.SAR_Imagenes.rellenar(el);
    const dispararAdd = (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = el.querySelector('.si-pr.on [data-add]'); if (b) b.click(); } };
    const qi = el.querySelector('#si-pq-in'); if (qi) qi.addEventListener('keydown', dispararAdd);
    const ai = el.querySelector('#si-pq-alias'); if (ai) ai.addEventListener('keydown', dispararAdd);
  }
  /** «¿Es alguno de estos?»: productos de la lista parecidos a lo que se escribe a mano. */
  function parecidos(texto, lista, max) {
    const nz = (window.SAR_AliasInsumos && window.SAR_AliasInsumos.normalizarTexto) || norm;
    const t = nz(texto).split(' ').filter(w => w.length > 2); if (!t.length) return [];
    return lista.map(p => { const al = aliasDeItem({ name: p.nombre, aliases: p.aliases, alias_principal: p.alias_principal }); const n = `${nz(p.nombre)} ${nz([al.alias_principal, ...(al.aliases || [])].filter(Boolean).join(' '))}`; return { p, sc: t.filter(w => n.includes(w)).length / t.length }; }).filter(x => x.sc >= 0.5).sort((a, b) => b.sc - a.sc).slice(0, max || 5).map(x => x.p);
  }
  function pintarSug() {
    const el = document.getElementById('si-sug'); if (!el) return; const txt = manual.nombre || '';
    const l = txt.trim().length >= 3 ? parecidos(txt, listaCat(), 5) : [];
    el.innerHTML = l.length ? `<p class="si-v">¿Es alguno de estos? Tócalo para agregarlo:</p><div class="si-lista si-lista--sug">${l.map(x => `<button type="button" class="si-p" data-sug="${esc(x.nombre)}" data-id="${esc(x.id)}">${/* guardian-ok: thumb y subAliasHTML usan esc() */ window.SAR_Imagenes ? window.SAR_Imagenes.thumb(x.nombre, { codigo: x.codigo }) : ''}<span class="si-p-txt"><span>${esc(x.nombre)}</span>${subAliasHTML(x)}</span><b>+</b></button>`).join('')}</div>` : '';
    if (window.SAR_Imagenes) window.SAR_Imagenes.rellenar(el);
  }
  function reducirFoto(file, max) {
    return new Promise((ok, mal) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.7)); };
      img.onerror = () => { URL.revokeObjectURL(url); mal(new Error('No se pudo leer la foto.')); }; img.src = url;
    });
  }
  /** Las últimas solicitudes hechas desde este teléfono y en qué estado van (bodega las va moviendo). */
  /** Lo que bodega no tenía (no hay / parcial), para que quien pidió lo vea de un vistazo. */
  function resumenNoHay(x) { const l = (x.lineas || []).filter(y => !y.soloConteo && (y.estado === 'no_hay' || y.estado === 'parcial')); if (!l.length || x.estado === 'NUEVA') return ''; return `<p class="si-nohay"><b>No disponible:</b> ${l.map(y => `${esc(y.nombre)} (${y.estado === 'no_hay' ? y.cantidad : y.cantidad - num(y.entregar)} u.)`).join(' · ')}</p>`; }
  const miaHTML = (x, k) => `<details class="si-mia"${k === 0 ? ' open' : ''}><summary><span class="si-fn"><b>${x.correlativo ? esc(x.correlativo) : 'N° oficial en camino'}</b><br><small>${esc(x.bodega || '')}${x.creadoEn ? ' · ' + esc(new Date(x.creadoEn).toLocaleString('es-CL')) : ''}</small></span><span class="si-est si-e-${esc(x.estado)}">${esc(x.estado === 'POR_ENVIAR' || x._pend ? 'Por enviar (sin internet)' : (ESTADOS[x.estado] || x.estado))}</span></summary>${recorridoHTML(x._pend ? 'POR_ENVIAR' : x.estado)}${resumenNoHay(x)}
      ${x.conteo ? `<div class="si-mia-l"><span>Inventario ${x.conteo.bodega ? esc(x.conteo.bodega) : ''}</span><span class="si-le si-le-${x.conteo.estado === 'aplicado' ? 'ok' : x.conteo.estado === 'reconteo' ? 'parcial' : 'pendiente'}">${x.conteo.estado === 'aplicado' ? '✔ Aceptado por bodega' : x.conteo.estado === 'reconteo' ? 'Recontar: bodega lo pidió' : x.conteo.estado === 'recontado' ? 'Reconteo enviado' : 'Bodega lo revisa'}</span></div>` : ''}${(x.lineas || []).filter(l => !l.soloConteo).map(l => `<div class="si-mia-l"><span>${esc(l.nombre)} × ${l.cantidad}${num(l.reiterado) > 1 ? ' <em class="si-reit">sigue faltando</em>' : ''}</span>${chipL(l)}</div>`).join('')}${x.estado === 'LISTA' && esRepo(x) && /transitoria/i.test(String(window.SAR_Rol || '')) ? (x.recibidoSolicitado ? '<p class="si-v">Marcaste recibido: bodega lo registra en un momento.</p>' : `<div class="si-lb"><small>¿Ya llegó a ${esc(x.bodega)}?</small><button type="button" class="btn btn-primary btn-sm" data-recibi="${esc(x.numero)}">Recibido</button></div>`) : ''}${x.estado === 'NUEVA' && !x.conteo && misDatos[x.numero] ? `<div class="si-lb"><small>Mientras bodega no empiece a prepararla puedes cambiarla.</small><button type="button" class="btn btn-primary btn-sm" data-mod="${esc(x.numero)}">Modificar</button></div>` : ''}</details>`;
  // Quien pide (página pública): sus solicitudes en vivo (solo las de este teléfono), buscador y aviso cuando cambian de estado (v21.211)
  let misSub = null, misLista = [], misQ = '', misUid = '';
  /** Al entrar o salir con usuario cambia el uid: se vuelve a escuchar lo de esa cuenta. */
  function reiniciarMias() { if (typeof misSub === 'function') { try { misSub(); } catch (e) { /* ya cerrada */ } } misSub = null; misLista = []; misDatos = {}; }
  if (typeof window.addEventListener === 'function') window.addEventListener('sar-rol', () => { const au = window.firebaseAuth && window.firebaseAuth.currentUser; if (!au || au.uid !== misUid) reiniciarMias(); });
  const TXT_AV = { PREPARACION: 'Bodega la está revisando.', LISTA: 'Bodega ya preparó tus productos. Revisa el detalle.', ENTREGADA: 'Solicitud cerrada: entregada.', ANULADA: 'Bodega la anuló.' };
  function vigilarMias() {
    if (misSub) return true; const f = fs(), au = window.firebaseAuth && window.firebaseAuth.currentUser; if (!au || !f.onSnapshot) return false;
    try {
      misUid = au.uid;   // con metadatos: al confirmar el servidor, «Por enviar» cambia solo (v21.212)
      misSub = f.onSnapshot(f.query(f.collection(db(), COL), f.where('uid', '==', au.uid)), { includeMetadataChanges: true }, (sn) => {
        const l = []; sn.forEach(d => { if (d.data().tipo === TIPO) l.push({ ...limpiarSol(d.data(), d.id), _col: COL, _pend: !!(d.metadata && d.metadata.hasPendingWrites) }); });
        misLista = l.sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn))); misDatos = {}; misLista.forEach(x => { misDatos[x.numero] = x; });
        let vistos = {}; try { vistos = JSON.parse(localStorage.getItem('si-estados') || '{}'); } catch (e) { vistos = {}; }
        misLista.forEach(x => { const antes = vistos[x.numero]; if (antes && antes !== x.estado && TXT_AV[x.estado]) avisar({ titulo: `Solicitud ${x.correlativo || x.numero} ${String(ESTADOS[x.estado]).toLowerCase()}`, texto: TXT_AV[x.estado], estado: AV_EST[x.estado], boton: 'Ver', alTocar: () => { misQ = x.correlativo || x.numero; pintarMiasLista(); const e = document.getElementById('si-mias'); if (e) e.scrollIntoView({ behavior: 'smooth' }); } }); vistos[x.numero] = x.estado; });
        try { localStorage.setItem('si-estados', JSON.stringify(vistos)); } catch (e) { /* sin almacenamiento */ }
        pintarMiasLista(); if (window.SAR_InvMovil) { const e = document.getElementById('si-inv'); if (e) window.SAR_InvMovil.boton(e); }
      }, () => { misSub = null; });
      return true;
    } catch (e) { misSub = null; return false; }
  }
  function pintarMiasLista() {
    const el = document.getElementById('si-mias'); if (!el) return;
    if (!misLista.length) { el.innerHTML = ''; return; }
    if (!el.querySelector('#si-mq')) el.innerHTML = `<div class="si-cab"><h3 class="si-h">Tus solicitudes</h3><small class="si-v">${misLista.length} en total</small></div><input id="si-mq" class="si-in" type="search" value="${esc(misQ)}" placeholder="Buscar por N° de solicitud (SOL-…) o producto" autocomplete="off" aria-label="Buscar tus solicitudes"><div id="si-mias-l" class="si-car"></div>`;
    const q = el.querySelector('#si-mq'); if (q && q.value !== misQ && document.activeElement !== q) q.value = misQ;
    const l = misLista.filter(x => coincideSol(x, misQ)).slice(0, misQ ? 30 : 8);
    const c = el.querySelector('#si-mias-l'); c.innerHTML = l.map((x, k) => miaHTML(x, misQ ? 0 : k)).join('') || '<p class="si-v">No encontré solicitudes con eso.</p>';
    c.querySelectorAll('[data-mod]').forEach(b => b.onclick = () => editar(b.dataset.mod));
    c.querySelectorAll('[data-recibi]').forEach(b => b.onclick = async () => {
      const x = misDatos[b.dataset.recibi]; if (!x) return; const P = window.SAR_Progreso, ok = P && P.confirmar ? await P.confirmar({ titulo: '¿Llegó todo?', texto: `${esc(x.correlativo || x.numero)} a ${esc(x.bodega)}.`, lineas: (x.lineas || []).filter(l => !l.soloConteo && num(l.entregar) > 0).map(l => `${esc(l.asociado || l.nombre)} · <b>${num(l.entregar)}</b>`), si: 'Recibido' }) : confirm('¿Recibido?'); if (!ok) return;
      b.disabled = true; const f = fs(), ahora = new Date().toISOString(), yo = (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || form.correo; try { const sn = await f.getDoc(f.doc(f.collection(db(), COL), x.numero)); await f.updateDoc(f.doc(f.collection(db(), COL), x.numero), { recibidoSolicitado: { por: yo, en: ahora }, historial: (sn.data().historial || []).concat([{ estado: 'LISTA', por: yo, en: ahora, nota: 'Recibido en ' + x.bodega }]) }); avisar({ titulo: 'Recibido', texto: 'Bodega lo registra en tu bodega en un momento.', estado: 'cerrada' }); } catch (e) { b.disabled = false; toast('No se pudo', esc(e.message || e), 'error'); }
    });
  }
  async function pintarMias() {
    const el = document.getElementById('si-mias'); if (!el) return;
    if (publica() && vigilarMias()) { pintarMiasLista(); return; }
    let l = [];
    try { l = JSON.parse(localStorage.getItem('si-mias') || '[]'); } catch (e) { l = []; } if (!l.length) { el.innerHTML = ''; return; }
    const f = fs(); misDatos = {}; const filas = await Promise.all(l.slice(0, 6).map(async (n) => { try { let d = await f.getDoc(f.doc(f.collection(db(), COL), n)); if (!d.exists() && !publica()) d = await f.getDoc(f.doc(f.collection(db(), COL_ANT), n)).catch(() => d); if (d.exists()) { const x = { ...limpiarSol(d.data(), d.id), _col: d.ref && d.ref.parent ? d.ref.parent.id : COL }; misDatos[n] = x; return x; } return { numero: n, estado: 'POR_ENVIAR' }; } catch (e) { return { numero: n, estado: 'POR_ENVIAR' }; } }));
    el.innerHTML = `<div class="si-cab"><h3 class="si-h">Tus últimas solicitudes</h3><button type="button" class="btn btn-secondary btn-sm" id="si-mias-act">Actualizar</button></div><div class="si-car">${filas.map(miaHTML).join('')}</div>`;
    el.querySelectorAll('[data-mod]').forEach(b => b.onclick = () => editar(b.dataset.mod));
    const ac = document.getElementById('si-mias-act'); if (ac) ac.onclick = () => pintarMias();
  }
  /** Carga una solicitud propia (aún «Nueva») en el formulario para cambiarla. */
  function editar(n) {
    const x = misDatos[n]; if (!x || x.estado !== 'NUEVA') { toast('Solicitud', 'Bodega ya empezó a prepararla: no se puede cambiar.', 'warning'); return; }
    editando = { numero: n, col: x._col || COL, ver: x.correlativo || n, historial: x.historial || [] };
    catSel = x.categoria || '*'; bodegaSel = resolverBodegaSolicitada(x) || x.bodega || ''; lineas = (x.lineas || []).map(l => ({ nombre: l.nombre, cantidad: l.cantidad, manual: !!l.manual, ...(l.insumoId ? { insumoId: l.insumoId } : {}), ...(l.foto ? { foto: l.foto } : {}), ...(l.aliasComun ? { aliasComun: l.aliasComun } : {}), ...(l.unidad === 'caja' ? { unidad: 'caja', cajas: l.cajas } : {}), ...(num(l.porCaja) > 0 ? { porCaja: l.porCaja } : {}) }));
    form.nota = x.nota || ''; form.servicio = x.servicio || form.servicio; busca = ''; pintarPide(); window.scrollTo && window.scrollTo(0, 0);
  }
  function registrarAliasesDeLineas(ls) {
    if (typeof window.registrarAliasCandidato !== 'function') return;
    (ls || []).forEach(l => {
      const ac = String(l && l.aliasComun || '').trim();
      if (!ac || l.manual || l.soloConteo) return;
      window.registrarAliasCandidato(l.insumoId || l.nombre, ac, { nombreOficial: l.nombre }).catch(() => { });
    });
  }
  function estadoRed() { const e = document.getElementById('si-red'); if (e) e.textContent = navigator.onLine === false ? 'Sin internet: se guardará en este teléfono y se enviará sola al volver la conexión.' : ''; }
  function leerCampos() { const g = (id) => { const e = document.getElementById(id); return e ? e.value : null; }; const n = g('si-nom'), s = g('si-ser'), o = g('si-not'), c = g('si-cor'), bd = g('si-bod-dest'); if (c !== null) form.correo = c; if (n !== null) form.solicitante = n; if (s !== null) form.servicio = s; if (o !== null) form.nota = o; if (bd !== null && bd.trim()) bodegaSel = bd.trim(); }
  async function enviar() {
    leerCampos();
    if (!lineas.length) { toast('Solicitud', 'Agrega al menos un producto.', 'warning'); return; }
    if (!form.solicitante.trim()) { toast('Solicitud', 'Escribe tu nombre.', 'warning'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.correo.trim())) { toast('Solicitud', 'Escribe tu correo (ej: nombre@cormumel.cl).', 'warning'); return; }
    try { localStorage.setItem('si-yo', JSON.stringify({ n: form.solicitante.trim(), c: form.correo.trim(), s: form.servicio.trim() })); } catch (e) { /* sin almacenamiento */ }
    const lineasEnvio = lineas.map(l => { const copia = { ...l }; if (copia.aliasComun) copia.aliasComun = String(copia.aliasComun).replace(/\s+/g, ' ').trim().slice(0, 90); if (!copia.aliasComun) delete copia.aliasComun; return copia; });
    const bodElegida = String(bodegaSel || destinoDe(catSel) || bodegaAuto() || '').trim().replace(/\s+/g, ' ');
    enviando = true; pintarPide();
    if (editando) {   // guardar cambios de una solicitud propia aún «Nueva»
      const f = fs(), ed = editando, cambios = { lineas: lineasEnvio, nota: form.nota.trim(), servicio: form.servicio.trim(), solicitante: form.solicitante.trim(), correo: form.correo.trim().toLowerCase(), ...(bodElegida ? { bodega: bodElegida, destino: 'bodega' } : {}), editadoEn: new Date().toISOString(), historial: ed.historial.concat([{ estado: 'MODIFICADA', por: form.correo.trim().toLowerCase(), en: new Date().toISOString() }]) };
      const p = f.updateDoc(f.doc(f.collection(db(), ed.col), ed.numero), cambios);
      const r = await Promise.race([p.then(() => 'ok'), new Promise(res => setTimeout(() => res('cola'), 2500))]).catch(e => 'error:' + (e.message || e));
      enviando = false;
      if (String(r).startsWith('error')) { toast('No se guardó', /permission/i.test(r) ? 'Bodega ya empezó a prepararla: no se puede cambiar.' : String(r).slice(6), 'error'); pintarPide(); return; }
      p.catch(() => { }); editando = null; lineas = []; busca = ''; form.nota = ''; bodegaSel = ''; catSel = ''; manualAbierto = false; pintarPide();
      if (window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: r === 'ok' ? 'Cambios guardados' : 'Guardado en el teléfono', texto: esc(ed.ver) + (r === 'ok' ? '' : '<br>Se enviará solo al volver internet.') });
      return;
    }
    const ahora = new Date(), numero = numeroSolicitud(ahora), f = fs(); bodegaSel = bodElegida;
    const au = window.firebaseAuth && window.firebaseAuth.currentUser, data = { tipo: TIPO, numero, estado: 'NUEVA', uid: (au && au.uid) || '', requester: (au && au.email) || form.correo.trim().toLowerCase(), solicitante: form.solicitante.trim(), correo: form.correo.trim().toLowerCase(), servicio: form.servicio.trim(), bodega: bodegaSel, destino: 'bodega', ...(catDe(catSel) ? { categoria: catSel } : {}), nota: form.nota.trim(), lineas: lineasEnvio, creadoEn: ahora.toISOString(), historial: [{ estado: 'NUEVA', por: usuario(), en: ahora.toISOString() }] };
    // v21.219: con internet, el N° oficial SOL sale al tiro (contador + solicitud en una sola transacción, validada por las reglas);
    // sin internet (o si las reglas aún no se publican) se guarda como antes y bodega le asigna el N° al recibirla.
    let p, r, corr = '';
    try { corr = await Promise.race([crearConCorrelativo(numero, data), new Promise((_, x) => setTimeout(() => x(new Error('lento')), 6000))]); r = 'ok'; }
    catch (e) { p = f.setDoc(f.doc(f.collection(db(), COL), numero), data); r = await Promise.race([p.then(() => 'ok'), new Promise(res => setTimeout(() => res('cola'), 2500))]).catch(er => 'error:' + (er.message || er)); }
    enviando = false;
    if (String(r).startsWith('error')) { toast('No se envió', String(r).slice(6) || 'Revisa tu conexión e intenta de nuevo.', 'error'); pintarPide(); return; }
    if (p) p.catch(() => { /* se reintenta sola al volver internet */ });
    registrarAliasesDeLineas(lineasEnvio);
    try { const m = JSON.parse(localStorage.getItem('si-mias') || '[]'); m.unshift(numero); localStorage.setItem('si-mias', JSON.stringify(m.slice(0, 20))); } catch (e) { /* sin almacenamiento */ }
    lineas = []; busca = ''; form.nota = ''; bodegaSel = ''; catSel = ''; manualAbierto = false; pintarPide();
    if (window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: r === 'ok' ? 'Solicitud enviada' : 'Guardada en el teléfono', texto: corr ? `N° ${corr}. Bodega ya la puede ver.` : r === 'ok' ? 'Bodega ya la puede ver. Abajo verás cómo avanza.' : 'Se enviará sola cuando haya internet.' });
    const r2 = rootPide(); if (r2) r2.insertAdjacentHTML('afterbegin', `<div class="si-ok"><b>${r === 'ok' ? 'Solicitud enviada' : 'Solicitud guardada en el teléfono'}</b><br>${corr ? `Tu número es <b>${esc(corr)}</b>. La ves abajo en «Tus solicitudes».` : r === 'ok' ? 'Bodega le asigna el N° oficial (SOL-…) al recibirla. La ves abajo en «Tus solicitudes».' : 'Se enviará sola cuando haya internet.'}</div>`);
    window.scrollTo && window.scrollTo(0, 0);
  }
  async function cambiarCategoria() {
    if (lineas.length) {
      const P = window.SAR_Progreso, ok = P && P.confirmar ? await P.confirmar({ titulo: '¿Cambiar el tipo de pedido?', texto: `Se quitarán los <b>${lineas.length}</b> producto(s) que ya agregaste.`, si: 'Cambiar' }) : confirm('Se quitarán los productos agregados. ¿Cambiar?');
      if (!ok) return;
    }
    lineas = []; bodegaSel = ''; busca = ''; manual = { nombre: '', cantidad: 1, foto: '' }; catSel = ''; manualAbierto = false; pintarPide(); window.scrollTo && window.scrollTo(0, 0);
  }
  function enlazarPide() {
    const r = rootPide(); if (!r || r.dataset.ok) return; r.dataset.ok = '1';
    r.addEventListener('change', async (e) => {
      if (e.target.id === 'si-bod-dest') { bodegaSel = String(e.target.value || '').trim(); return; }
      if (e.target.id !== 'si-mf') return; const fl = e.target.files && e.target.files[0]; if (!fl) return;
      try { manual.foto = await reducirFoto(fl, 480); const t = document.getElementById('si-mt'), c = document.getElementById('si-mc'); if (t) manual.nombre = t.value; if (c) manual.cantidad = Math.max(1, Math.floor(num(c.value) || 1)); leerCampos(); pintarPide(); }
      catch (er) { toast('Foto', er.message || 'No se pudo leer la foto.', 'error'); }
    });
    r.addEventListener('input', (e) => {
      if (e.target.id === 'si-mt') { manual.nombre = e.target.value; pintarSug(); return; }
      if (e.target.id === 'si-bus') { busca = e.target.value; eligiendo = ''; pintarRes(); }
      if (e.target.id === 'si-mq') { misQ = e.target.value; pintarMiasLista(); }
      if (e.target.dataset && e.target.dataset.qn !== undefined) { const l = lineas[+e.target.dataset.qn]; if (l) { fijarCant(l, e.target.value); const eq = e.target.closest('.si-fila') && e.target.closest('.si-fila').querySelector('.si-eq'); if (eq) eq.textContent = equivUnidad(l); } }
      if (e.target.dataset && e.target.dataset.al !== undefined) { const l = lineas[+e.target.dataset.al]; if (l) { const v = String(e.target.value || '').slice(0, 90); if (v.trim()) l.aliasComun = v; else delete l.aliasComun; } }
    });
    r.addEventListener('submit', async (e) => {
      if (e.target.id !== 'si-ses-f') return; e.preventDefault(); const c = document.getElementById('si-ses-c'), p = document.getElementById('si-ses-p'); if (!window.SAR_Sesion || sesEntrando) return;
      sesEntrando = true; const correo = c.value, clave = p.value; const btn = e.target.querySelector('[type=submit]'); if (btn) { btn.disabled = true; btn.textContent = 'Ingresando…'; }
      try { await window.SAR_Sesion.entrar(correo, clave); sesForm = false; if (vista === 'login') { vista = ''; window.__abrirInvTrasLogin = true; } toast('Sesión iniciada', 'Abriendo el inventario…', 'success'); }
      catch (er) { const m = String(er && er.code || ''); toast('No se pudo ingresar', /wrong-password|invalid-credential|user-not-found|invalid-email/.test(m) ? 'Correo o contraseña incorrectos.' : /network/.test(m) ? 'Sin internet: para ingresar se necesita conexión.' : m === 'pendientes' ? esc(er.message) : 'Intenta de nuevo (' + esc(m) + ').', 'error'); }
      sesEntrando = false; pintarPide();
    });
    r.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return; leerCampos();
      if (b.dataset.elige) { const k = norm(b.dataset.elige); eligiendo = eligiendo === k ? '' : k; pintarRes(); const i = document.getElementById('si-pq-in'); if (i) { i.focus({ preventScroll: true }); i.select(); i.closest('.si-pr').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } return; }
      if (b.dataset.mq) { const i = document.getElementById('si-mc'); if (i) { i.value = Math.max(1, Math.floor(num(i.value) || 1) + Number(b.dataset.mq)); manual.cantidad = Number(i.value); } return; }
      if (b.dataset.pq) { const i = document.getElementById('si-pq-in'); if (i) i.value = Math.max(1, Math.floor(num(i.value) || 1) + Number(b.dataset.pq)); return; }
      if (b.dataset.add) { const qi = document.getElementById('si-pq-in'), ai = document.getElementById('si-pq-alias'), cant = Math.max(1, Math.min(9999, Math.floor(num(qi && qi.value) || 1))), alTxt = String((ai && ai.value) || '').replace(/\s+/g, ' ').trim(); eligiendo = ''; agregarLinea(lineas, { nombre: b.dataset.add, cantidad: cant, ...(alTxt ? { aliasComun: alTxt } : {}) }); if (lineas.length) { const l = lineas.find(x => norm(x.nombre) === norm(b.dataset.add)); if (l && b.dataset.id) { l.insumoId = b.dataset.id; ponerPorCaja(l); } } busca = ''; pintarPide(); const sb = document.getElementById('si-bus'); if (sb) sb.focus({ preventScroll: true }); toast('Agregado', `${cant} × ${esc(b.dataset.add)}`, 'success'); }
      else if (b.id === 'si-noesta') { manualAbierto = true; manual.nombre = manual.nombre || busca.trim(); busca = ''; pintarPide(); const t = document.getElementById('si-mt'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
      else if (b.id === 'si-man-x') { manualAbierto = false; manual = { nombre: '', cantidad: 1, foto: '' }; pintarPide(); const t = document.getElementById('si-bus'); if (t) t.focus(); }
      else if (b.id === 'si-ma') {
        const t = document.getElementById('si-mt'), c = document.getElementById('si-mc'); manual.nombre = t ? t.value : manual.nombre; manual.cantidad = Math.max(1, Math.floor(num(c && c.value) || 1));
        const nom = manual.nombre.trim();
        if (nom.split(/\s+/).length < 2 || nom.length < 8) { toast('Nombre completo', 'Escribe el nombre completo del producto (qué es, medida o tamaño).', 'warning'); return; }
        if (!manual.foto && (nom.split(/\s+/).length < 3 || nom.length < 15)) { toast('Más detalle', 'Sin foto, describe un poco más: qué es, marca, medida o para qué se usa.', 'warning'); return; }
        lineas.push({ nombre: nom, cantidad: manual.cantidad, manual: true, foto: manual.foto }); manual = { nombre: '', cantidad: 1, foto: '' }; manualAbierto = false; pintarPide();
      }
      else if (b.dataset.sug) { agregarLinea(lineas, { nombre: b.dataset.sug, cantidad: manual.cantidad || 1 }); const l = lineas.find(x => norm(x.nombre) === norm(b.dataset.sug)); if (l && b.dataset.id) { l.insumoId = b.dataset.id; ponerPorCaja(l); } manual = { nombre: '', cantidad: 1, foto: '' }; manualAbierto = false; pintarPide(); }
      else if (b.dataset.un !== undefined) { fijarUnidad(lineas[+b.dataset.un], b.dataset.v); pintarPide(); }
      else if (b.dataset.p !== undefined) { const l = lineas[+b.dataset.p]; fijarCant(l, cantVisible(l) + 1); pintarPide(); }
      else if (b.dataset.m !== undefined) { const l = lineas[+b.dataset.m]; fijarCant(l, cantVisible(l) - 1); pintarPide(); }
      else if (b.dataset.x !== undefined) { lineas.splice(+b.dataset.x, 1); pintarPide(); }
      else if (b.id === 'si-env') enviar();
      else if (b.id === 'si-q-ok') {
        const n = document.getElementById('si-q-nom'), c = document.getElementById('si-q-cor'); const nn = n ? n.value.trim() : '', cc = c ? c.value.trim() : '';
        if (nn.split(/\s+/).length < 2) { toast('Tu nombre', 'Escribe tu nombre y apellido.', 'warning'); return; } if (!correoOk(cc)) { toast('Tu correo', 'Escribe un correo válido (ej: nombre@cormumel.cl).', 'warning'); return; }
        form.solicitante = nn; form.correo = cc; cambiandoQuien = false; try { const y = JSON.parse(localStorage.getItem('si-yo') || '{}'); localStorage.setItem('si-yo', JSON.stringify({ ...y, n: nn, c: cc })); } catch (e) { /* sin almacenamiento */ } pintarPide();
      }
      else if (b.id === 'si-q-x') { cambiandoQuien = true; pintarPide(); }
      else if (b.id === 'si-h-pedir') { pedirAbierto = !pedirAbierto; pintarPide(); }
      else if (b.id === 'si-h-inv') abrirInventario();
      else if (b.id === 'si-h-lev') { vista = ''; if (window.SAR_Lev) window.SAR_Lev.abrir(); }
      else if (b.id === 'si-volver') { vista = ''; sesForm = false; cambiandoQuien = false; catSel = ''; pintarPide(); window.scrollTo && window.scrollTo(0, 0); }
      else if (b.id === 'si-ses-in') { sesForm = true; pintarPide(); const c = document.getElementById('si-ses-c'); if (c) c.focus(); }
      else if (b.id === 'si-ses-cancel') { sesForm = false; vista = ''; pintarPide(); }
      else if (b.id === 'si-ses-x') { if (window.SAR_Sesion) window.SAR_Sesion.salir().then(() => { sesForm = false; toast('Sesión cerrada', 'Sigues pudiendo pedir sin usuario.', 'info'); }); }
      else if (b.id === 'si-edit-x') { editando = null; lineas = []; bodegaSel = ''; catSel = ''; form.nota = ''; pintarPide(); }
      else if (b.dataset.cat) { catSel = b.dataset.cat; bodegaSel = ''; busca = ''; pintarPide(); window.scrollTo && window.scrollTo(0, 0); }
      else if (b.id === 'si-cat-x') { cambiarCategoria(); }
    });
    window.addEventListener('online', () => { estadoRed(); if (publica()) { cargado = false; cargarBase().then(() => { const a = document.activeElement; if (a && /INPUT|TEXTAREA/.test(a.tagName)) return; leerCampos(); pintarPide(); }).catch(() => { }); } });   // no borra lo que se está escribiendo   // al volver internet: lista y estados al día
    window.addEventListener('offline', estadoRed);
  }
  async function abrirPide() {
    const r = rootPide(); if (!r) return; enlazarPide();
    try { const y = JSON.parse(localStorage.getItem('si-yo') || 'null'); if (y && !form.solicitante) { form.solicitante = y.n || ''; form.correo = y.c || ''; form.servicio = ''; } /* v21.215: sin «Servicio / unidad» */ } catch (e) { /* sin almacenamiento */ }
    if (window.SAR_Imagenes && !publica()) window.SAR_Imagenes.cargar().catch(() => {});
    if (!cargado) {
      if (window.SAR_SplashEstado) window.SAR_SplashEstado('Cargando catálogo de insumos…');
      const htmlCarga = window.SAR_Progreso && window.SAR_Progreso.cargandoMarca
        ? window.SAR_Progreso.cargandoMarca('Cargando catálogo de insumos…', 'Sincronizando disponibilidad con bodega · SAR Elsa Romo')
        : (window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando la lista de productos…') : '');
      r.innerHTML = '<div class="si-wrap">' + htmlCarga + '</div>';
      try { await cargarBase(); } catch (e) { r.innerHTML = '<div class="home-empty">No pude cargar la lista. Si no tienes internet, ábrela una vez con conexión para dejarla guardada.</div>'; return; }
    }
    pintarPide();
  }

  // ---------------- correlativo SOL-AAAA-NNNN ----------------
  // Quien pide no puede numerar (no accede a Contadores): el número oficial lo pone bodega al recibirla, en orden de llegada.
  let asignando = false;
  /** Crea la solicitud con su N° SOL-AAAA-NNNN en una transacción con el contador del año. Lanza si no hay conexión. */
  async function crearConCorrelativo(numero, data) {
    const f = fs(); if (!f.runTransaction) throw new Error('sin transacciones');
    const anio = String(new Date(data.creadoEn || Date.now()).getFullYear()), refC = f.doc(f.collection(db(), 'Contadores'), 'correlativo-solicitudes-' + anio), refS = f.doc(f.collection(db(), COL), numero);
    let corr = '';
    await f.runTransaction(db(), async (tx) => {
      const c = await tx.get(refC), v = (c.exists() ? num(c.data().valor) : 0) + 1; corr = window.SAR_Folio ? window.SAR_Folio.formato('SOL', anio, v, data.creadoEn) : `SOL-${anio}-${String(v).padStart(4, '0')}`;
      tx.set(refC, { valor: v, actualizado: new Date().toISOString(), ultima: numero }); tx.set(refS, { ...data, correlativo: corr, correlativoN: v, correlativoAnio: anio });
    });
    return corr;
  }
  async function asignarCorrelativos(lista) {
    if (asignando) return; const sin = (lista || solicitudes).filter(x => !x.correlativo && x._col === COL).sort((a, b) => String(a.creadoEn).localeCompare(String(b.creadoEn))); if (!sin.length) return;
    asignando = true; const f = fs();
    try {
      for (const x of sin) {
        const anio = new Date(x.creadoEn || Date.now()).getFullYear(), refC = f.doc(f.collection(db(), 'Contadores'), 'correlativo-solicitudes-' + anio), refS = f.doc(f.collection(db(), COL), x.numero);
        await f.runTransaction(db(), async (tx) => {
          const s1 = await tx.get(refS); if (!s1.exists() || s1.data().correlativo) return; const c = await tx.get(refC), v = (c.exists() ? num(c.data().valor) : 0) + 1;
          tx.set(refC, { valor: v, actualizado: new Date().toISOString(), ultima: x.numero }); tx.update(refS, { correlativo: window.SAR_Folio ? window.SAR_Folio.formato('SOL', anio, v, x.creadoEn) : `SOL-${anio}-${String(v).padStart(4, '0')}`, correlativoN: v, correlativoAnio: String(anio) });
        });
      }
    } catch (e) { console.warn('[Solicitudes] correlativo pendiente:', e && e.message); }
    finally { asignando = false; }
  }

  // ---------------- bandeja de bodega ----------------
  let solicitudes = [], desuscribir = null, filtro = 'ABIERTAS', bq = '';
  const coincideSol = (s, q) => { const t = norm(q).split(' ').filter(Boolean); if (!t.length) return true; const h = norm([s.correlativo, s.numero, s.solicitante, s.correo, s.servicio, s.bodega, ...(s.lineas || []).map(l => l.nombre + ' ' + (l.asociado || ''))].join(' ')); return t.every(w => h.includes(w)); };
  const rootBandeja = () => document.getElementById('si-bandeja');
  // ---- checklist por producto: lotes candidatos (bodega · estante · lote · vence) y reparto FEFO ----
  const lotesDeDoc = (d) => (Array.isArray(d.batches) && d.batches.length ? d.batches : (num(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : []));
  /** Lotes con saldo de este producto en cualquier bodega. Primero la bodega a la que se pidió (no hay que mover), luego lo que vence antes. */
  function lotesCandidatos(l, lista, bodegaPedida, sinDestino) {
    const k = norm(l.asociado || l.nombre), bp = norm(bodegaPedida), out = [];
    lista.filter(i => ((l.insumoId && i.id === l.insumoId) || norm(i.name) === k) && i.status !== 'CUARENTENA' && i.location !== TRANSITO && !(sinDestino && bp && norm(i.location) === bp)).forEach(i => lotesDeDoc(i).forEach(b => { const disp = num(b.quantity); if (disp > 0) out.push({ insumoId: i.id, bodega: i.location || '', estante: i.ubicacionEstante || '', clave: String(b.batch || 'S/L') + '|' + String(b.expirationDate || ''), lote: b.batch || 'S/L', vence: b.expirationDate || '', disp }); }));
    return out.sort((a, b) => ((bp && norm(a.bodega) === bp ? 0 : 1) - (bp && norm(b.bodega) === bp ? 0 : 1)) || (a.vence || '9999').localeCompare(b.vence || '9999'));
  }
  /** Reparte lo pedido entre los lotes en ese orden. Devuelve [cantidad por lote]. */
  function repartir(cands, pide) { let falta = Math.max(0, num(pide)); return cands.map(c => { const q = Math.min(c.disp, falta); falta -= q; return q; }); }
  /** Estado de una línea según lo que bodega confirmó. */
  function estadoLinea(pide, entregar, noHay) { if (noHay) return 'no_hay'; const e = num(entregar); return e <= 0 ? 'pendiente' : e >= num(pide) ? 'ok' : 'parcial'; }
  /** v21.280: Todas las solicitudes se estandarizan como traspaso entre bodegas (origen multibodega → En tránsito → bodega destino confirmada). */
  const esRepo = (s) => s.origen === 'transitoria' || s.destino === 'transitoria' || s.destino === 'bodega' || s.categoria === 'aseo' || !!resolverBodegaSolicitada(s);
  const TRANSITO = 'En tránsito';
  const grupoDe = (x) => `${x.insumoId}|${x.clave}`;
  const gruposDe = (l) => (l.seleccion || []).filter(x => num(x.qty) > 0).map(grupoDe);
  // l.movido === true: solicitud de una versión anterior (v21.211 o antes) ya traída a su bodega: cuenta como movida y recibida
  const tocadaL = (l) => l.movido === true || (l.movidos || []).length > 0;
  const movidaL = (l) => l.movido === true || l.estado === 'no_hay' || l.soloConteo || (gruposDe(l).length > 0 && gruposDe(l).every(k => (l.movidos || []).includes(k)));
  const recibidaL = (l) => l.movido === true || l.estado === 'no_hay' || l.soloConteo || !(l.movidos || []).length || (l.movidos || []).every(k => (l.recibidos || []).includes(k));
  /** Solicitudes ya procesadas antes de v21.212 (sin marcas por lote): no se vuelve a mover nada; solo se pueden cerrar. */
  const legado = (s) => (s.estado === 'LISTA' || s.estado === 'ENTREGADA') && !(s.lineas || []).some(l => Array.isArray(l.movidos)) && String(s.creadoEn || '') < '2026-11-16';
  const ocupado = new Set();   // solicitudes procesándose en esta sesión: el botón queda bloqueado
  const candDe = (l, s) => lotesCandidatos(l, insumos, resolverBodegaSolicitada(s), esRepo(s));
  /** Planifica cada lote pendiente de ingresar a la bodega destino confirmada en la compuerta de cierre (v21.280). */
  function planificarTareasCierre(s) {
    const out = [];
    if (!s || legado(s)) return out;
    (s.lineas || []).forEach((l, i) => {
      if (!l || l.soloConteo || l.estado === 'no_hay' || l.movido === true) return;
      (l.seleccion || []).filter(x => num(x.qty) > 0).forEach(x => {
        const g = grupoDe(x);
        if ((l.recibidos || []).includes(g)) return;
        const yaMov = (l.movidos || []).includes(g);
        const tid = (l.transito && l.transito[g]) || '';
        const modo = yaMov ? (tid ? 'desde_transito' : 'ya_descontado') : 'directo_origen';
        out.push({ l, i, g, x, tid, modo });
      });
    });
    return out;
  }
  /** Detecta solicitudes bajo categoría Aseo cuyos lotes fueron descontados en origen sin haber sido acreditados en Bodega de Aseo (dry-run). */
  function detectarSolicitudesAseoSinIngreso(lista) {
    const casos = [];
    let totalUnidades = 0, totalLotes = 0;
    (Array.isArray(lista) ? lista : []).forEach(s => {
      if (!s || s.categoria !== 'aseo' || s.estado === 'ANULADA' || legado(s)) return;
      const tareas = planificarTareasCierre(s).filter(t => t.modo === 'ya_descontado');
      if (!tareas.length) return;
      const unidades = tareas.reduce((acc, t) => acc + num(t.x.qty), 0);
      totalUnidades += unidades;
      totalLotes += tareas.length;
      casos.push({ solicitud: s, tareas, unidades });
    });
    return { casos, totalUnidades, totalLotes };
  }
  const EST_L = { pendiente: 'Pendiente', ok: 'Confirmado', parcial: 'Parcial', no_hay: 'No hay' };
  const chipL = (l) => { const e = l.estado || 'pendiente'; return (l.enCola ? '<span class="si-le si-le-cola" title="Guardado en este teléfono: se sube solo al volver internet"><i class="ph-bold ph-cloud-slash" aria-hidden="true"></i> en cola</span> ' : '') + `<span class="si-le si-le-${e}">${e === 'ok' ? '✔ ' + num(l.entregar) + ' confirmado' + (num(l.entregar) === 1 ? '' : 's') : e === 'parcial' ? `Parcial: ${num(l.entregar)} de ${l.cantidad}` : EST_L[e]}</span>`; };
  const fmtV = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : (v || '—'); };
  // ---- asociar lo pedido (nombre escrito por quien pide) a un producto del inventario (v21.210) ----
  let asoc = null, alias = {}; const ALIAS_ID = 'solicitudes-alias';
  const aliasDe = (l) => { const a = alias[norm(l.nombre)]; return a && insumos.some(i => norm(i.name) === norm(a)) ? a : ''; };
  function productosInv(q) { const t = norm(q).split(' ').filter(Boolean); if (!t.length) return []; const m = new Map(); insumos.forEach(i => { if (i.status === 'CUARENTENA') return; const k = norm(i.name); const al = aliasDeItem(i); if (!coincideProducto({ nombre: i.name, codigo: i.codigoMP || i.codigoSAR || i.code || '', aliases: al.aliases, alias_principal: al.alias_principal }, q)) return; const e = m.get(k) || { nombre: i.name, id: i.id, total: 0, bods: new Set(), aliases: al.aliases, alias_principal: al.alias_principal }; e.total += num(i.quantity); if (num(i.quantity) > 0 && i.location) e.bods.add(i.location); m.set(k, e); }); return [...m.values()].sort((a, b) => b.total - a.total).slice(0, 10); }
  function resAsoc(q) { if (norm(q).length < 2) return '<p class="si-v">Escribe parte del nombre como está en el inventario.</p>'; const l = productosInv(q); return l.length ? l.map(p => `<button type="button" class="si-p" data-asocsi="${asoc ? asoc.i : ''}" data-nom="${esc(p.nombre)}"><span class="si-p-txt"><span>${esc(p.nombre)}</span>${subAliasHTML(p)}<small>${p.total} u. · ${esc([...p.bods].join(', ') || 'sin stock')}</small></span><b>✓</b></button>`).join('') : '<p class="si-v">Sin coincidencias.</p>'; }
  async function cargarAlias() { try { const d = await fs().getDoc(fs().doc(fs().collection(db(), 'Contadores'), ALIAS_ID)); alias = d.exists() ? (d.data().items || {}) : {}; } catch (e) { alias = {}; } }
  async function asociar(n, i, nombreInv) {
    const s = solicitudes.find(x => x.numero === n); if (!s) return; const f = fs(), lin = (s.lineas || []).map(x => ({ ...x })), l = lin[i];
    if (tocadaL(l)) { toast('Ya movido', 'Este producto ya salió de su bodega: no se puede cambiar la asociación.', 'warning'); return; }
    if (nombreInv) { const destS = resolverBodegaSolicitada(s); const d = insumos.find(x => norm(x.name) === norm(nombreInv) && x.location !== destS && x.location !== TRANSITO) || insumos.find(x => norm(x.name) === norm(nombreInv)); lin[i] = { ...l, asociado: nombreInv, ...(d ? { insumoId: d.id } : {}), insumoIdOrig: l.insumoIdOrig !== undefined ? l.insumoIdOrig : (l.insumoId || ''), asociadoPor: usuario() }; delete lin[i].estado; delete lin[i].seleccion; delete lin[i].entregar; }
    else { const x = { ...l }; delete x.asociado; delete x.asociadoPor; if (x.insumoIdOrig) x.insumoId = x.insumoIdOrig; else delete x.insumoId; delete x.insumoIdOrig; delete x.estado; delete x.seleccion; delete x.entregar; lin[i] = x; }
    asoc = null; s.lineas = lin; pintarBandeja();
    try { const c = await guardarLinea(s, i, lin[i], { nombreOrig: l.nombre }); Object.assign(s, c); pintarBandeja(); } catch (e) { toast('No se guardó', esc(e.message || String(e)), 'error'); return; }
    if (nombreInv && norm(l.nombre) !== norm(nombreInv)) { alias[norm(l.nombre)] = nombreInv; f.setDoc(f.doc(f.collection(db(), 'Contadores'), ALIAS_ID), { tipo: 'alias-solicitudes', items: alias, actualizado: new Date().toISOString() }).catch(() => { }); }
    toast('Asociado', nombreInv ? `Se moverá y descontará como «${esc(nombreInv)}».` : 'Asociación quitada.', 'success');
  }
  const escritas = {};   // lo que bodega va escribiendo en «Sacar»: sobrevive a las actualizaciones en vivo
  /* v21.243: cajas pistoleadas por línea (numero|i → [{folio, insumoId, clave, lote, qty, sub, txt}]) y la caja que se está preguntando */
  const cajasL = {}; let pist = null;
  const keyL = (n, i) => n + '|' + i;
  /** Reparte lo pistoleado en los «Sacar» de la línea: lo pistoleado manda; los demás lotes quedan en 0. */
  function aplicarCajas(n, i, cands) { const cs = cajasL[keyL(n, i)] || [];
    if (!cs.length) { Object.keys(escritas).forEach(k => { if (k.startsWith(n + '|' + i + '|')) delete escritas[k]; }); return; }   /* sin cajas: vuelve el reparto por vencimiento */ cands.forEach(c => { escritas[`${n}|${i}|${c.insumoId}|${c.clave}`] = String(cs.filter(x => x.insumoId === c.insumoId && x.clave === c.clave).reduce((t, x) => t + x.qty, 0)); }); }
  /** v21.289: lector general de la solicitud: lo leído se ubica solo en su producto (la línea pendiente de ese producto) y sigue el
   *  flujo de esa línea (caja completa, cajas pequeñas o unidades; la unidad UNI suma 1). Un código de producto indica la línea. */
  async function lectorGeneral(n, txt) {
    const s = solicitudes.find(x => x.numero === n), B = window.SAR_Bultos; if (!s || !B || !String(txt || '').trim()) return;
    const pend = (s.lineas || []).map((l, i) => ({ l, i })).filter(({ l }) => !l.soloConteo && (!l.estado || l.estado === 'pendiente'));
    const delProd = (insId, nombre) => pend.filter(({ l }) => candDe(l, s).some(c => (insId && c.insumoId === insId) || norm((insumos.find(x => x.id === c.insumoId) || {}).name) === norm(nombre)));
    if (B.folioDe(txt)) {
      let b = null; try { b = (await B.leerLeido(txt)).b; } catch (e) { b = null; }
      if (!b) { toast('Lector', 'Ese folio no existe en el sistema.', 'warning'); return; }
      const cand = delProd(b.insumoId, b.nombre);
      if (!cand.length) { toast('No está en la solicitud', `${b.folio} es de «${b.nombre}», que no se pide (o ya está confirmado) en esta solicitud.`, 'warning'); return; }
      const ya = (x) => (cajasL[keyL(n, x.i)] || []).reduce((t, c) => t + c.qty, 0), elegida = cand.find(x => ya(x) < num(x.l.cantidad)) || cand[0];
      try { if (window.SAR_Sonidos) window.SAR_Sonidos.tocar('leido'); } catch (e) { /* sin sonido */ }
      return leerCaja(n, elegida.i, txt);
    }
    const P = window.SAR_LectorCodigos, k = String(txt).trim();
    const ins = P ? P.buscarPorCodigo(k, insumos.map(x => ({ id: x.id, nombre: x.name, codigoSAR: x.codigoSAR, codigoMP: x.codigoMP, codigo: x.code }))) : null;
    const cand = ins ? delProd(ins.id, ins.nombre) : [];
    if (!cand.length) { toast('No reconozco el código', `«${k.slice(0, 40)}» no es una etiqueta de caja/unidad ni un producto pendiente de esta solicitud.`, 'warning'); return; }
    toast('Producto de la solicitud', `${ins.nombre}: pistolea su caja o unidad, o escribe cuánto sacar en «Sacar» y confirma.`, 'info');
    const card = rootBandeja() && rootBandeja().querySelector(`.si-card[data-n="${CSS.escape(n)}"] .si-ln[data-i="${cand[0].i}"]`); if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  /** Lo leído por la pistola → la caja y el lote de la línea que le corresponde (o un aviso). */
  async function leerCaja(n, i, txt) {
    const s = solicitudes.find(x => x.numero === n), l = s && (s.lineas || [])[i], B = window.SAR_Bultos; if (!l || !B || !B.leer) return;
    let folio = B.folioDe(txt); pist = { n, i };
    if (!folio) { pist.msg = `«${String(txt).slice(0, 30)}» no es una etiqueta de caja (BUL).`; return pintarBandeja(); }
    const yaCs = cajasL[keyL(n, i)] || [];
    /* B.A.: una caja física sale una sola vez: no puede estar en otra línea ni en otra solicitud sin procesar */
    if (yaCs.some(x => x.folio === folio) && !/^UNI-/.test(folio)) { pist.msg = `${folio} ya está pistoleada en este producto.`; return pintarBandeja(); }
    let b; try { if (B.leerLeido) { const x = await B.leerLeido(txt); b = x.b; folio = x.folio || folio; } else b = await B.leer(folio); } catch (e) { pist.msg = 'No pude leer la caja: ' + (e.message || e); return pintarBandeja(); }   /* v21.281: 10 dígitos pueden ser una caja (BUL) o una unidad (UNI) */
    /* v21.291 (pedido del usuario): la misma etiqueta de UNIDAD leída otra vez = otra unidad física igual: suma 1 del mismo lote, sin etiqueta */
    if (b && B.esUnidad && B.esUnidad(b) && yaCs.some(x => x.folio === folio)) {
      const x0 = yaCs.find(x => x.folio === folio), c0 = candDe(l, s).find(c => c.insumoId === x0.insumoId && c.clave === x0.clave);
      const usado = yaCs.filter(x => x.insumoId === x0.insumoId && x.clave === x0.clave).reduce((t, x) => t + x.qty, 0);
      if (!c0 || usado + 1 > c0.disp) { pist.msg = `El lote ${x0.lote} no tiene más unidades disponibles en el sistema (${c0 ? c0.disp : 0}).`; return pintarBandeja(); }
      const suelta = yaCs.find(x => !x.folio && x.insumoId === x0.insumoId && x.clave === x0.clave);
      if (suelta) { suelta.qty += 1; suelta.txt = `${suelta.qty} u. más del mismo lote (sin etiqueta)`; }
      else yaCs.push({ folio: '', insumoId: x0.insumoId, clave: x0.clave, lote: x0.lote, qty: 1, sub: 0, txt: '1 u. más del mismo lote (sin etiqueta)' });
      cajasL[keyL(n, i)] = yaCs; aplicarCajas(n, i, candDe(l, s)); pist = null; if (window.SAR_LectorCodigos) window.SAR_LectorCodigos.agregado({ modo: 'unidad', texto: `${b.nombre} · lote ${x0.lote} · +1 u.` }); else toast('+1 unidad', `Lote ${x0.lote}: sumada 1 u. más.`, 'info'); return pintarBandeja();
    }
    if (b && yaCs.some(x => x.folio === folio)) { pist.msg = `${folio} ya está pistoleada en este producto.`; return pintarBandeja(); }
    if (!b) { pist.msg = `${folio} no existe en el sistema.`; return pintarBandeja(); }
    try { if (window.SAR_Sonidos) window.SAR_Sonidos.tocar('leido'); } catch (e) { /* sin sonido */ }   /* v21.291: la etiqueta se reconoció */
    if (B.esTag && B.esTag(b)) { pist.msg = B.avisoTag(folio); return pintarBandeja(); }   /* v21.249: un tag CONTADO aún no es una caja */
    if ((B.esAnulado && B.esAnulado(b)) || b.anulado || ['ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase())) { pist.msg = B.mensajeAnulado ? B.mensajeAnulado(b) : `${folio} fue anulada y no se puede utilizar.`; return pintarBandeja(); }
    /* B.A.: la caja, su caja grande y sus cajas pequeñas son la misma mercadería: ninguna puede estar elegida en otra línea u otra solicitud sin procesar */
    const uni = !!(B.esUnidad && B.esUnidad(b));   /* v21.281: una unidad UNI ya se restó de su caja: no es «la misma mercadería» que su caja de origen */
    const familia = new Set(uni ? [folio] : [folio, b.padre, ...(Array.isArray(b.hijos) ? b.hijos : [])].filter(Boolean));
    const otraL = Object.entries(cajasL).find(([k, a]) => k !== keyL(n, i) && a.some(x => familia.has(x.folio)));
    const enSol = solicitudes.find(x => x.estado !== 'ANULADA' && x.estado !== 'ENTREGADA' && (x.lineas || []).some((l2, i2) => !(x.numero === n && i2 === i) && (l2.seleccion || []).some(z => (z.bultos || []).some(bx => familia.has(bx.folio)) && !(l2.movidos || []).includes(grupoDe(z)))));
    if (otraL || enSol) { pist.msg = `${folio} (o su caja grande / sus cajas pequeñas) ya está elegida en ${enSol ? 'la solicitud ' + (enSol.correlativo || enSol.numero) : 'otro producto'}: una caja sale una sola vez.`; return pintarBandeja(); }
    if (!uni && b.padre && yaCs.some(x => x.folio === b.padre)) { pist.msg = `${folio} va dentro de ${b.padre}, que ya pistoleaste: no se cuenta dos veces.`; return pintarBandeja(); }
    if (Array.isArray(b.hijos) && yaCs.some(x => b.hijos.includes(x.folio))) { pist.msg = `Ya pistoleaste una caja pequeña de ${folio}: sigue con sus cajas pequeñas.`; return pintarBandeja(); }
    try { if (window.SAR_Sonidos) window.SAR_Sonidos.tocar('ok'); } catch (e) { /* sin sonido */ }
    const cands = candDe(l, s), lote = String(b.lote || 'S/L');
    const delProd = cands.filter(c => (b.insumoId && c.insumoId === b.insumoId) || norm((insumos.find(x => x.id === c.insumoId) || {}).name) === norm(b.nombre));
    if (!delProd.length) { pist.msg = `Esa caja es de «${b.nombre}», no de lo que se pide aquí.`; return pintarBandeja(); }
    if (b.estado === 'VACIA' || b.estado === 'ENTREGADA' || num(b.contenido) <= 0) { pist.msg = `${folio} ${b.estado === 'ENTREGADA' ? 'ya se entregó' : 'figura vacía'}.`; return pintarBandeja(); }
    const mismos = delProd.filter(c => String(c.lote) === lote && (!b.vence || !c.vence || String(c.vence).slice(0, 7) === String(b.vence).slice(0, 7)));
    const c = mismos.find(x => !b.bodega || x.bodega === b.bodega);   /* no se adivina: la caja está en una bodega concreta */
    if (!c && mismos.length && new Set(mismos.map(x => x.bodega)).size === 1 && window.SAR_LectorCodigos && window.SAR_LectorCodigos.reubicarEtiqueta) { pist.msg = `La caja dice ${b.bodega}, pero el lote ${lote} tiene su stock en ${mismos[0].bodega}. Si la caja está físicamente ahí, corrige la etiqueta y sigue.`; pist.corrige = { folio, a: mismos[0].bodega, txt }; return pintarBandeja(); }
    if (!c && mismos.length) { pist.msg = `La caja dice ${b.bodega}, pero el lote ${lote} tiene stock en ${[...new Set(mismos.map(x => x.bodega))].join(', ')}. Corrige la bodega de la caja (Escanear bulto) o mueve el stock.`; return pintarBandeja(); }
    if (!c) { pist.msg = `El lote ${lote} de esta caja no tiene stock en el sistema${b.bodega ? ' en ' + b.bodega : ''}. Revisa el lote o haz un ajuste.`; return pintarBandeja(); }
    pist = { n, i, caja: b, insumoId: c.insumoId, clave: c.clave }; pintarBandeja();
  }
  /** Lo que se pregunta al pistolear: cajas pequeñas, la caja completa o unidades. */
  function pistHTML(s, l, i, cands) {
    const k = keyL(s.numero, i), cs = cajasL[k] || [], activo = pist && pist.n === s.numero && pist.i === i, ya = cs.reduce((t, x) => t + x.qty, 0), falta = Math.max(0, num(l.cantidad) - ya);
    let h = cs.length ? `<ul class="si-cajas">${cs.map((x, q) => `<li><i class="ph-bold ph-package" aria-hidden="true"></i> <b>${esc(x.folio || 'Sin etiqueta')}</b> · lote ${esc(x.lote)} · ${esc(x.txt)} <button type="button" class="si-pq-x" data-pquita="${i}" data-q="${q}" aria-label="Quitar ${esc(x.folio)}">✕</button></li>`).join('')}</ul>` : '';
    if (!activo) return h + `<button type="button" class="btn btn-secondary btn-sm si-pbtn" data-pist="${i}"><i class="ph-bold ph-barcode" aria-hidden="true"></i> ${cs.length ? 'Otra caja (pistola o QR)' : 'Pistolear o leer QR de la caja'}</button>`;
    if (!pist.caja) return h + `<div class="si-pist"><input class="si-in si-pist-in" data-i="${i}" placeholder="Pistolea la etiqueta de la caja (BUL)" autocomplete="off" aria-label="Pistolear caja">${window.SAR_Bultos.leerConCamara ? `<button type="button" class="btn btn-secondary btn-sm" data-pcam="${i}"><i class="ph-bold ph-camera" aria-hidden="true"></i> Cámara (QR)</button>` : ''}${pist.msg ? `<p class="si-pmsg">${esc(pist.msg)}</p>${pist.corrige ? `<button type="button" class="btn btn-primary btn-sm" data-pcorr="${i}">Está en ${esc(pist.corrige.a)}: corregir etiqueta y seguir</button>` : ''}` : '<small>Pistolea la caja, o lee su QR con la cámara del teléfono: se descuenta de su lote.</small>'}<button type="button" class="btn btn-secondary btn-sm" data-pcan="1">Listo</button></div>`;
    const b = pist.caja, c = cands.find(x => x.insumoId === pist.insumoId && x.clave === pist.clave);
    if (!c) return h + `<div class="si-pist"><p class="si-pmsg">El lote de ${esc(b.folio)} ya no tiene stock disponible (se movió mientras tanto). Pistolea otra caja.</p><button type="button" class="btn btn-secondary btn-sm" data-pcan="1">Listo</button></div>`;
    const chicas = Array.isArray(b.hijos) && b.hijos.length && num(b.porSubcaja) > 0, cont = num(b.contenido), ps = num(b.porSubcaja);
    const quedaLote = c.disp - cs.filter(x => x.insumoId === c.insumoId && x.clave === c.clave).reduce((t, x) => t + x.qty, 0);
    const def = chicas ? Math.max(1, Math.min(b.hijos.length, Math.ceil((falta || ps) / ps))) : Math.min(cont, falta || cont);
    /* lo elegido y lo escrito viven en `pist`: sobreviven a las actualizaciones en vivo de la bandeja */
    const grande = Array.isArray(b.hijos) && b.hijos.length > 0;
    /* B.A.: de una caja grande sale ENTERA (con sus cajas pequeñas) o se pistolea cada caja pequeña que sale; así el sistema sabe cuáles salieron */
    const modo = grande ? 'entera' : (pist.modo || (cont <= (falta || cont) ? 'entera' : 'unid')), val = modo === 'entera' ? cont : (pist.v != null ? pist.v : Math.min(cont, falta || cont));
    return h + `<div class="si-pist si-pist--q"><p><b>${esc(b.folio)}</b> · ${esc(b.nombre)} · lote <b>${esc(b.lote || 'S/L')}</b>${b.vence ? ' · vence ' + esc(fmtV(b.vence)) : ''}${b.bodega ? ' · ' + esc(b.bodega) : ''}<br><small>${b.nivel === 'interior' ? `Caja pequeña ${b.n} de ${b.de} (dentro de ${esc(b.padre)})` : 'Caja ' + (b.n || 1) + ' de ' + (b.de || 1)} · tiene <b>${cont}</b> u.${chicas ? ` en <b>${b.hijos.length}</b> cajas pequeñas de ${ps} u.` : ''} · ${esc(String(b.estado || '').toLowerCase())} · al lote le quedan ${quedaLote} u. · faltan ${falta} de lo pedido</small></p>
      <fieldset class="si-pq"><legend>¿Qué vas a sacar de esta caja?</legend>
        ${grande ? (b.estado === 'CERRADA' ? `<label><input type="radio" name="si-pq" value="entera" checked> La caja grande completa (${cont} u., con sus ${b.hijos.length} cajas pequeñas)</label>` : '') + `<small class="si-pq-nota">${b.estado === 'CERRADA' ? 'Si sacas solo algunas cajas pequeñas, pistolea cada caja pequeña en vez de la grande.' : 'Esta caja grande ya está abierta: pistolea cada caja pequeña que sacas.'}</small>` : `<label><input type="radio" name="si-pq" value="entera"${modo === 'entera' ? ' checked' : ''}> ${b.estado === 'ABIERTA' ? `Todo lo que queda en la caja abierta (${cont} u.): la caja queda vacía` : `La caja completa (${cont} u.)`}</label><label><input type="radio" name="si-pq" value="unid"${modo === 'unid' ? ' checked' : ''}> ${b.estado === 'ABIERTA' ? 'Solo algunas unidades: la caja sigue abierta con el resto' : 'Algunas unidades: la caja queda abierta con el resto'}</label>`}</fieldset>
      <div class="bu-man"><input type="number" min="1" class="si-in si-pq-n" value="${esc(val)}"${modo === 'entera' ? ' disabled' : ''} inputmode="numeric" aria-label="Cantidad"><span class="si-pq-u">${modo === 'chicas' ? 'cajas pequeñas' : 'unidades'}</span>${grande && b.estado !== 'CERRADA' ? '' : `<button type="button" class="btn btn-primary btn-sm" data-pusar="${i}">Sacar de esta caja</button>`}<button type="button" class="btn btn-secondary btn-sm" data-pcan="1">Cancelar</button></div></div>`;
  }
  function usarCaja(n, i, card) {
    const s = solicitudes.find(x => x.numero === n), l = s && (s.lineas || [])[i]; if (!l || !pist || !pist.caja) return;
    const cands = candDe(l, s), c = cands.find(x => x.insumoId === pist.insumoId && x.clave === pist.clave), b = pist.caja; if (!c) { pist = { n, i, msg: 'El lote ya no está disponible.' }; return pintarBandeja(); }
    const grandeB = Array.isArray(b.hijos) && b.hijos.length > 0;
    if (grandeB && b.estado !== 'CERRADA') { toast('Caja grande abierta', 'Pistolea cada caja pequeña que sacas.', 'warning'); return; }
    const modo = grandeB ? 'entera' : ((card.querySelector('input[name="si-pq"]:checked') || {}).value || 'unid'), v = Math.max(0, Math.floor(num((card.querySelector('.si-pq-n') || {}).value))), ps = num(b.porSubcaja), cont = num(b.contenido);
    const qty = modo === 'entera' ? cont : v, sub = 0;
    if (!qty) { toast('Cantidad', 'Indica cuánto sacas de la caja.', 'warning'); return; }
    if (qty > cont) { toast('Cantidad', `La caja ${b.folio} tiene ${cont} u. según el sistema: saca el resto de otra caja.`, 'warning'); return; }
    const k = keyL(n, i), cs = cajasL[k] || (cajasL[k] = []), usado = cs.filter(x => x.insumoId === c.insumoId && x.clave === c.clave).reduce((t, x) => t + x.qty, 0);
    if (usado + qty > c.disp) { toast('Cantidad', `Al lote ${c.lote} le quedan ${c.disp - usado} u. en el sistema.`, 'warning'); return; }
    cs.push({ folio: b.folio, insumoId: c.insumoId, clave: c.clave, lote: c.lote, qty, sub, txt: grandeB ? `caja grande completa = ${qty} u.` : modo === 'entera' ? `caja completa = ${qty} u.` : `${qty} u. sueltas` });
    if (window.SAR_LectorCodigos) window.SAR_LectorCodigos.agregado({ modo: qty === 1 && !!(window.SAR_Bultos && window.SAR_Bultos.esUnidad && window.SAR_Bultos.esUnidad(b)) ? 'unidad' : 'cantidad', texto: `${b.nombre} · lote ${c.lote} · +${qty} u.` });   /* v21.291: confirmación visual */
    aplicarCajas(n, i, cands); pist = { n, i }; pintarBandeja();
  }
  const revs = {};   // revisión de inventarios por solicitud
  async function cargarRevision(s) { const ver = String((s.conteo || {}).recontadoEn || (s.conteo || {}).fin || ''); revs[s.numero] = { estado: 'cargando', ver }; try { const F = await window.SAR_Transitoria.revisar(s); const pre = new Set(F.filter(x => x.usado > 0 && x.alContar > 0 && x.usado / x.alContar >= 0.3).map(x => x.k)); revs[s.numero] = { estado: 'ok', filas: F, sel: pre, ver }; } catch (e) { revs[s.numero] = { estado: 'error', error: e.message || String(e), ver }; } pintarBandeja(); }
  let abiertoL = {}, sel = '';   // sel: solicitud abierta en el panel lateral ('' = la primera; null = cerrado)   // numero|i → mostrar lotes aunque ya esté decidida

  /** Lo que está en la cola del teléfono se ve en pantalla aunque la copia local aún no lo tenga. */
  function aplicarColaLocal() { if (!window.SAR_Cola) return; window.SAR_Cola.pendientes().filter(op => op.tipo === 'solicitud-linea' && op.datos).forEach(op => { const s = solicitudes.find(x => x.numero === op.datos.numero), l = s && (s.lineas || [])[op.datos.i]; if (l && !l.enCola) { s.lineas = s.lineas.slice(); s.lineas[op.datos.i] = { ...l, ...op.datos.nueva, enCola: true }; if (s.estado === 'NUEVA') s.estado = 'PREPARACION'; } }); }
  function pintarBandeja() {
    const r = rootBandeja(); if (!r) return; aplicarColaLocal();
    if (pist && !pist.caja) queueMicrotask(() => { const x = r.querySelector('.si-pist-in'); if (x && document.activeElement !== x) x.focus(); });
    if (pist && pist.caja && !pist.enfocado) { pist.enfocado = true; queueMicrotask(() => { const x = r.querySelector('.si-pq-n'); if (x && !x.disabled) { x.focus(); x.select(); } }); }
    if (asoc) queueMicrotask(() => { const x = r.querySelector('.si-asoc-in'); if (x && document.activeElement !== x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } });
    const ab = (s) => s.estado !== 'ENTREGADA' && s.estado !== 'ANULADA', vis = solicitudes.filter(s => (bq.trim() ? true : filtro === 'TODAS' ? true : filtro === 'ABIERTAS' ? ab(s) : s.estado === filtro) && coincideSol(s, bq));
    const enfocado = document.activeElement && document.activeElement.id === 'si-bq';
    if (enfocado) queueMicrotask(() => { const x = r.querySelector('#si-bq'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } });
    const IM = window.SAR_Imagenes;
    // «Costado»: en pantallas anchas la lista queda a la izquierda y el detalle se abre al lado, sin perder la lista
    const costado = window.innerWidth >= 1000;
    if (costado && (!sel || !vis.some(x => x.numero === sel)) && sel !== null) sel = vis.length ? vis[0].numero : '';
    const asocHTML = (s, l, i) => {
      if (l.asociado) return `<div class="si-asoc si-asoc--ok"><small>${l.manual ? 'Pedido como «' + esc(l.nombre) + '» · ' : ''}asociado a <b>${esc(l.asociado)}</b></small><button type="button" class="btn btn-secondary btn-sm" data-desasoc="${i}">Quitar asociación</button></div>`;
      const ali = aliasDe(l), abierto = asoc && asoc.n === s.numero && asoc.i === i;
      if (!l.manual && !abierto && candDe(l, s).length) return '';
      return `<div class="si-asoc">${ali ? `<button type="button" class="btn btn-primary btn-sm" data-asocsi="${i}" data-nom="${esc(ali)}">¿Es «${esc(ali)}»? Asociar (ya lo asociaste antes)</button>` : ''}
        ${abierto ? `<input class="si-in si-asoc-in" data-i="${i}" value="${esc(asoc.q)}" placeholder="Buscar en el inventario (nombre del fabricante)…" autocomplete="off" aria-label="Buscar producto para asociar"><div class="si-asoc-res">${resAsoc(asoc.q)}</div>` : `<button type="button" class="btn btn-secondary btn-sm" data-asoc="${i}">Asociar a producto del inventario</button>`}</div>`;
    };
    const cuadreHTML = (s) => {
      const c = s.conteo, us = (c.descontado || []).reduce((t, x) => t + num(x.usado), 0);
      /* 4.355: borrador de un conteo de ubicaciones (punto de uso): el consumo ya se descontó al contar; bodega puede pedir reconteo (no toca stock) */
      if (s.origen === 'punto-de-uso') { const rc = s.reconteo || {}, ubs = [...new Set((c.items || []).map(i => String(i.k || '').split('|')[0]).filter(Boolean))];
        return `<div class="si-cuadre ${rc.estado === 'pedido' ? 'si-cuadre--esp' : 'si-cuadre--ok'}"><b>Conteo de ubicaciones</b> · ${ubs.map(esc).join(', ') || '—'} · el consumo ya se descontó al contar.${rc.estado === 'pedido' ? ` <b>Reconteo pedido</b> de ${(rc.ubicaciones || []).map(esc).join(', ')}${rc.por ? ' por ' + esc(rc.por) : ''}: aparece como aviso al leer esa ubicación en «Contar y reponer».` : rc.estado === 'hecho' ? ' Reconteo hecho.' : ''}${s.estado === 'NUEVA' && rc.estado !== 'pedido' ? `<div class="si-lb"><small>¿Algo no cuadra? Pide volver a contar (no cambia el stock).</small><button type="button" class="btn btn-secondary btn-sm" data-pdureconteo="1">Pedir reconteo</button></div>` : ''}</div>`; }
      if (c.estado === 'aplicado') return `<div class="si-cuadre si-cuadre--ok"><b>Inventario aceptado</b> · se descontaron <b>${us}</b> u. usadas en ${(c.descontado || []).length} producto(s)${c.aplicadoPor ? ' · ' + esc(c.aplicadoPor) : ''}${(c.sobrantes || []).length ? ` · sobran: ${c.sobrantes.map(x => esc(x.nombre) + ' +' + x.sobrante).join(', ')} (no se suman solos)` : ''}<details><summary>Ver detalle</summary>${(c.descontado || []).map(x => `<div>${esc(x.nombre)}: sistema ${x.sistema} · contado ${x.contado} · <b>usado ${x.usado}</b></div>`).join('') || 'Sin diferencias.'}</details></div>`;
      if (c.estado === 'reconteo') return `<div class="si-cuadre si-cuadre--esp"><b>Reconteo pedido</b> de ${(c.reconteo || []).length} producto(s)${c.reconteoPedidoEn ? ' · ' + esc(new Date(c.reconteoPedidoEn).toLocaleString('es-CL')) : ''}. Cuando lo envíen, lo revisas aquí.</div>`;
      const ver = String(c.recontadoEn || c.fin || ''); let rv = revs[s.numero]; if (rv && rv.ver !== ver) { delete revs[s.numero]; rv = null; }
      if (!rv || rv.estado === 'cargando') { if (!rv) cargarRevision(s); return '<div class="si-cuadre">Calculando lo usado por producto…</div>'; }
      if (rv.estado === 'error') return `<div class="si-cuadre si-cuadre--mal"><b>No pude revisar el inventario:</b> ${esc(rv.error)} <button type="button" class="btn btn-secondary btn-sm" data-rev="1">Reintentar</button></div>`;
      const F = rv.filas, us2 = F.reduce((t, x) => t + x.usado, 0), dif = F.filter(x => x.usado > 0 || x.sobra > 0).length;
      return `<div class="si-cuadre si-cuadre--rev"><b>Inventario por revisar${c.estado === 'recontado' ? ' · ya recontado' : ''}</b><small>Usado = lo que había al contar − lo contado. Lo que entró o salió de ${esc(s.bodega)} después del conteo ya está descontado del cálculo.</small>
        <div class="fp-tw"><table class="si-tb si-rv"><thead><tr><th><span class="sr-only">Recontar</span></th><th>Producto</th><th title="Lo que había según el sistema al momento de contar">Sistema</th><th>Contó</th><th>Usado</th></tr></thead><tbody>${F.map(x => `<tr class="${x.usado > 0 ? 'si-rv-u' : x.sobra > 0 ? 'si-rv-s' : ''}"><td><input type="checkbox" class="si-rc" data-k="${esc(x.k)}"${rv.sel.has(x.k) ? ' checked' : ''} aria-label="Pedir reconteo de ${esc(x.nombre)}"></td><td>${esc(x.nombre)}${x.recontado ? ' <em class="si-tag">recontado</em>' : ''}${x.movPost ? ` <small>(${x.movPost > 0 ? '+' : ''}${x.movPost} movido después)</small>` : ''}</td><td>${x.alContar}</td><td>${x.contado}</td><td><b>${x.usado}</b>${x.sobra ? ` <small>sobran ${x.sobra}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>
        <div class="si-lb"><small>${us2} u. usadas · ${dif} con diferencia</small><button type="button" class="btn btn-secondary btn-sm" data-reconteo="1">Pedir reconteo (${rv.sel.size})</button><button type="button" class="btn btn-primary btn-sm" data-aceptar="1">Aceptar y descontar</button></div></div>`;
    };
    const esAdmin = ['admin', 'superadmin'].includes(rolActual());
    const regAseo = esAdmin ? detectarSolicitudesAseoSinIngreso(solicitudes) : { casos: [], totalUnidades: 0, totalLotes: 0 };
    const cardHTML = (s) => {
      const destSol = resolverBodegaSolicitada(s), destConf = String(s.bodegaConfirmada || '').trim();
      const reasig = !!s.reasignadaBodega || (!!destConf && !!destSol && norm(destConf) !== norm(destSol));
      const destLabel = destConf
        ? ` · ingresada en <b>${esc(destConf)}</b>${reasig ? ` (solicitada: ${esc(destSol)})<span class="si-chip-reasig">Reasignada</span>` : ''}`
        : ` · destino solicitado: <b>${esc(destSol || s.bodega)}</b>`;
      return `<article class="si-card" data-n="${esc(s.numero)}"><header><b>${esc(s.correlativo || s.numero)}</b>${s.correlativo ? '' : ' <small>(asignando N°…)</small>'}<span class="si-est si-e-${esc(s.estado)}">${esc(ESTADOS[s.estado] || s.estado)}</span></header>
        <p class="si-m">${esc(s.solicitante || s.requester)}${s.correo ? ` (<a href="mailto:${esc(s.correo)}">${esc(s.correo)}</a>)` : ''}${s.servicio ? ' · ' + esc(s.servicio) : ''}${catDe(s.categoria) ? ' · <b>' + esc(catDe(s.categoria).t) + '</b>' : ''}${destLabel} · ${esc(new Date(s.creadoEn).toLocaleString('es-CL'))}</p>
        ${s.nota ? `<p class="si-m">Nota: ${esc(s.nota)}</p>` : ''}${s.conteo ? cuadreHTML(s) : ''}
        ${ab(s) && window.SAR_Bultos && window.SAR_Bultos.leer && !(s.conteo && s.conteo.estado !== 'aplicado') && (s.lineas || []).some(l => !l.soloConteo && (!l.estado || l.estado === 'pendiente')) ? `<div class="lc-barra si-lec"><i class="ph-bold ph-barcode lc-ico" aria-hidden="true"></i><input type="text" class="form-control lc-in si-lec-in" placeholder="Pistolea la caja o la unidad: se ubica sola en su producto…" autocomplete="off" aria-label="Lectura con pistola para esta solicitud">${window.SAR_Bultos.leerConCamara ? '<button type="button" class="btn btn-outline lc-cam" data-lcam="1" aria-label="Leer con la cámara"><i class="ph-bold ph-camera" aria-hidden="true"></i><span>Cámara</span></button>' : ''}</div>` : ''}
        <div class="si-lns">${(s.lineas || []).map((l, i) => {
        if (l.soloConteo) return ''; const cands = candDe(l, s), decid = l.estado && l.estado !== 'pendiente', ver = (!decid || abiertoL[s.numero + '|' + i]) && !tocadaL(l) && !(s.conteo && s.conteo.estado !== 'aplicado');
        const pre = (l.seleccion && l.seleccion.length) ? cands.map(c => { const x = l.seleccion.find(y => y.insumoId === c.insumoId && y.clave === c.clave); return x ? x.qty : 0; }) : repartir(cands, l.cantidad), hay = cands.reduce((t, c) => t + c.disp, 0);
        const tieneTransito = l.transito && Object.keys(l.transito).length > 0;
        const estadoMovTxt = tocadaL(l)
          ? (recibidaL(l)
            ? ` · <b>ingresado en ${esc(destConf || destSol || s.bodega)}</b>`
            : (tieneTransito
              ? ` · <b>en camino a ${esc(destSol || s.bodega)}</b>`
              : ` · <b>descontado en origen · pendiente ingreso a ${esc(destSol || s.bodega)}</b>`))
          : '';
        return `<div class="si-ln${decid ? ' si-ln--ok' : ''}" data-i="${num(i)}"><div class="si-lh">${l.foto ? `<span class="prod-img"><img src="${esc(l.foto)}" alt="${esc(l.nombre)}"></span>` : IM ? IM.thumb(l.nombre, { codigo: (insumos.find(x => x.id === l.insumoId) || {}).codigoMP || '' }) : ''}<div class="si-ln-t"><b>${esc(l.nombre)}</b>${l.manual ? ' <em>escrito a mano</em>' : ''}${num(l.reiterado) > 1 ? ` <em class="si-reit">Sigue faltando · ${num(l.reiterado)}.º día</em>` : ''}<small>Pide <b>${l.unidad === 'caja' ? esc(textoPide(l)) : num(l.cantidad)}</b> · hay ${num(hay)} en otras bodegas${estadoMovTxt /* guardian-ok: escapado */}</small></div>${chipL(l) /* guardian-ok: chipL escapa */}</div>
            ${ab(s) && ver ? (cands.length ? `<table class="si-tb si-lt"><thead><tr><th>Sale de (origen)</th><th>Lote</th><th>Vence</th><th>Hay</th><th>Sacar</th></tr></thead><tbody>${cands.map((c, j) => `<tr${(cajasL[keyL(s.numero, i)] || []).some(x => x.insumoId === c.insumoId && x.clave === c.clave) ? ' class="si-tr-caja" title="Lote de la caja pistoleada"' : ''}><td>${esc(c.bodega)}${c.estante ? ' · ' + esc(c.estante) : ''}</td><td>${esc(c.lote)}<small class="si-vm"> · vence ${esc(fmtV(c.vence))}</small></td><td>${esc(fmtV(c.vence))}</td><td>${num(c.disp)}</td><td><input type="number" min="0" max="${num(c.disp)}" value="${escritas[s.numero + '|' + i + '|' + c.insumoId + '|' + c.clave] !== undefined ? esc(escritas[s.numero + '|' + i + '|' + c.insumoId + '|' + c.clave]) : num(pre[j])}" class="si-q-in" data-j="${num(j)}" data-g="${esc(s.numero + '|' + i + '|' + c.insumoId + '|' + c.clave)}" inputmode="numeric" aria-label="Cantidad a sacar del lote ${esc(c.lote)}"></td></tr>`).join('')}</tbody></table>` : '<p class="si-v">No está en el inventario con ese nombre: asócialo al producto que corresponde.</p>') + asocHTML(s, l, i)
            + (window.SAR_Bultos && window.SAR_Bultos.leer && window.SAR_Bultos.sacar && cands.length ? pistHTML(s, l, i, cands) : '')
            + `<div class="si-lb"><button type="button" class="btn btn-primary btn-sm" data-ok="${num(i)}"${cands.length ? '' : ' disabled'}>Confirmar</button><button type="button" class="btn btn-secondary btn-sm" data-nh="${num(i)}">No hay</button></div>`
            : (ab(s) && !(s.conteo && s.conteo.estado !== 'aplicado') ? `<div class="si-lb"><small>${(l.seleccion || []).filter(x => x.qty > 0).map(x => `Sale de ${esc(x.bodega)} · ${esc(x.lote)}: ${num(x.qty)}`).join(' · ')}</small>${tocadaL(l) ? (movidaL(l) ? '' : `<button type="button" class="btn btn-secondary btn-sm" data-solomov="${num(i)}" title="Un lote no se pudo mover: deja la línea solo con lo que sí salió">Quedarse con lo movido</button>`) : `<button type="button" class="btn btn-secondary btn-sm" data-ver="${num(i)}">Cambiar</button>`}</div>` : '')}</div>`;
      }).join('')}</div>
        ${recorridoHTML(s.estado)}<footer>${(() => {
          const L = (s.lineas || []).filter(l => !l.soloConteo), faltan = L.filter(l => !l.estado || l.estado === 'pendiente').length, inv = s.conteo && s.conteo.estado !== 'aplicado', busy = ocupado.has(s.numero), repo = esRepo(s);
          const tocada = L.some(tocadaL), viejo = legado(s), todoMov = viejo || L.every(movidaL), todoRec = viejo || L.every(recibidaL), pendCierre = planificarTareasCierre(s); let h = '';
          const colaS = enColaSol('solicitud-procesar', s.numero) || enColaSol('solicitud-recibir', s.numero);
          if (colaS) h += '<span class="si-cola"><i class="ph-bold ph-cloud-slash" aria-hidden="true"></i> En cola: se hará solo al volver internet</span>';
          else if (s.estado === 'NUEVA' || s.estado === 'PREPARACION') h += `<button class="btn btn-primary" data-procesar="1"${faltan || inv || busy ? ' disabled' : ''} title="${inv ? 'Primero acepta el inventario' : faltan ? 'Confirma o marca «No hay» en cada producto' : ''}">${busy ? 'Procesando…' : inv ? 'Procesar (acepta el inventario)' : faltan ? `Procesar (faltan ${faltan})` : repo ? `Procesar: enviar a ${esc(destSol || s.bodega)}` : 'Procesar: entregar'}</button>`;
          if (!colaS && s.estado === 'LISTA' && !todoMov) h += `<button class="btn btn-primary" data-procesar="1"${busy ? ' disabled' : ''}>Reintentar lo que no se movió</button>`;
          if (!colaS && s.estado === 'LISTA' && todoMov && (pendCierre.length > 0 || !todoRec || (!viejo && !s.bodegaConfirmada))) {
            h += `<button class="btn btn-primary" data-compuerta="1"${busy ? ' disabled' : ''}>${s.recibidoSolicitado ? 'Confirmar entrega y bodega destino (marcado por ' + esc(s.recibidoSolicitado.por || 'la encargada') + ')' : 'Confirmar entrega y bodega destino'}</button>`;
          } else if (!colaS && s.estado === 'LISTA' && todoMov && todoRec) {
            h += '<button class="btn btn-primary" data-e="ENTREGADA">Cerrar solicitud (entregada)</button>';
          }
          if (s.estado !== 'ANULADA' && L.some(l => (l.seleccion || []).some(x => num(x.qty) > 0))) h += '<button class="btn btn-secondary" data-etq-sol="1">Etiquetar</button>';
          h += '<button class="btn btn-secondary" data-c="1">Copiar para WhatsApp</button>';
          if (ab(s) && !tocada && !colaS) h += '<button class="btn btn-secondary si-peligro" data-e="ANULADA">Anular</button>';
          return h;
        })()}</footer></article>`;
    };
    const bannerRegHTML = regAseo.casos.length ? `<div class="si-reg-banner"><div><b>Regularización pendiente de Aseo (${regAseo.casos.length} solicitud(es) · ${regAseo.totalUnidades} u.)</b><small>Stock descontado en bodega de origen sin ingreso acreditado en ${esc(destinoDe('aseo') || 'Bodega de Aseo')}. Revisa la vista previa antes de acreditar.</small></div><button type="button" class="btn btn-primary btn-sm" id="si-btn-reg-aseo">Revisar y acreditar a ${esc(destinoDe('aseo') || 'Bodega de Aseo')}</button></div>` : '';
    r.innerHTML = `<div class="si-wrap si-ancho${costado ? ' si-wrap--costado' : ''}"><div class="si-cab"><div><h2 class="si-t">Solicitudes de insumos</h2><p class="si-s">Revisa cada producto: foto, dónde hay y de qué lote sacar. Al confirmar entrega se valida la bodega de destino y se registra la trazabilidad completa.</p></div>
      <div class="si-acc"><input id="si-bq" class="si-in si-bq" type="search" value="${esc(bq)}" placeholder="Buscar N° (SOL-…), nombre, correo o producto" autocomplete="off" aria-label="Buscar solicitud"><select id="si-fil" class="si-in">${[['ABIERTAS', 'Abiertas'], ['NUEVA', 'Enviadas'], ['PREPARACION', 'Procesando'], ['LISTA', 'Procesadas'], ['ENTREGADA', 'Cerradas'], ['TODAS', 'Todas']].map(([v, t]) => `<option value="${v}"${v === filtro ? ' selected' : ''}>${t}</option>`).join('')}</select>
</div></div><p class="si-v" id="si-offm">${esc(estadoCopia())}</p>${/* guardian-ok: bannerRegHTML escapa sus textos con esc() */ bannerRegHTML}
      ${costado ? `<div class="si-costado"><div class="si-lsol" role="listbox" aria-label="Solicitudes">${vis.map(s => `<button type="button" role="option" class="si-fsol${s.numero === sel ? ' on' : ''}" data-sel="${esc(s.numero)}" aria-selected="${s.numero === sel}"><span><b>${esc(s.correlativo || s.numero)}</b><small>${esc(s.solicitante || '')}${s.servicio ? ' · ' + esc(s.servicio) : ''} · ${(s.lineas || []).length} prod.</small></span><span class="si-est si-e-${esc(s.estado)}">${esc(ESTADOS[s.estado] || s.estado)}</span></button>`).join('') || '<div class="home-empty">No hay solicitudes en este filtro.</div>'}</div>
        <section class="si-panel" aria-live="polite">${vis.find(s => s.numero === sel) ? `<div class="si-pcab"><small>↑ ↓ recorre · Esc cierra</small><button type="button" class="si-pnav" data-nav="-1" aria-label="Anterior">▲</button><button type="button" class="si-pnav" data-nav="1" aria-label="Siguiente">▼</button><button type="button" class="si-pnav" data-cerrar="1" aria-label="Cerrar">✕</button></div>` + cardHTML(vis.find(s => s.numero === sel)) : '<div class="si-pvacio">Elige una solicitud de la lista para ver el detalle.</div>'}</section></div>`
        : vis.map(cardHTML).join('') || '<div class="home-empty">No hay solicitudes en este filtro.</div>'}</div>`;
    if (IM) IM.rellenar(r);
  }
  /** Guarda el resultado de una línea (y pasa la solicitud a «En preparación» o «Lista» según corresponda). */
  /** Guarda UNA línea leyendo la solicitud en una transacción: no pisa las marcas de movimiento de las demás líneas
   *  ni lo que otra sesión hizo entre medio. Sin internet (las transacciones no funcionan) guarda como antes. */
  async function guardarLinea(s, i, nueva, opc) {
    /* v21.244: sin internet la línea queda en la cola del teléfono (se guarda con su transacción al volver la conexión) y se ve como «en cola» */
    if (!(opc && opc.desdeCola) && window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) {
      window.SAR_Cola.encolar({ tipo: 'solicitud-linea', titulo: `${s.correlativo || s.numero} · ${String(nueva.nombre || '').slice(0, 40)}`, datos: { numero: s.numero, i, nueva, opc: opc && opc.permitirTocada ? { permitirTocada: true } : {} } });
      const L = (s.lineas || []).map(y => ({ ...y })); L[i] = { ...L[i], ...nueva, enCola: true }; toast('Sin internet: quedó en cola', 'Se guardará solo al volver la conexión. Mantén el Visor abierto cuando tengas internet.', 'info'); return { lineas: L, ...(s.estado === 'NUEVA' ? { estado: 'PREPARACION' } : {}) };
    }
    const f = fs(), ref = f.doc(f.collection(db(), s._col || COL), s.numero), ahora = new Date().toISOString();
    const aplicar = (x) => {
      const L = (x.lineas || []).map(y => ({ ...y })), act = L[i]; if (!act || norm(act.nombre) !== norm((opc && opc.nombreOrig) || nueva.nombre)) throw new Error('La solicitud cambió: actualiza y vuelve a intentar.');
      if (tocadaL(act) && !(opc && opc.permitirTocada)) throw new Error('Este producto ya salió de su bodega: no se puede cambiar.');
      L[i] = { ...nueva, ...(act.movidos ? { movidos: act.movidos } : {}), ...(act.recibidos ? { recibidos: act.recibidos } : {}), ...(act.transito ? { transito: act.transito } : {}) };
      const cambios = { lineas: L }; if (x.estado === 'NUEVA') { cambios.estado = 'PREPARACION'; cambios.historial = (x.historial || []).concat([{ estado: 'PREPARACION', por: usuario(), en: ahora }]); } return cambios;
    };
    try { let c; await f.runTransaction(db(), async (tx) => { const sn = await tx.get(ref); if (!sn.exists()) throw new Error('La solicitud ya no existe.'); c = aplicar(sn.data()); tx.update(ref, c); }); return c; }
    catch (e) {
      if (opc && opc.desdeCola) throw e; if (!/offline|unavailable|network|failed to get/i.test(String(e && (e.code || '') + ' ' + (e.message || '')))) throw e;
      /* v21.230: sin conexión NO se guarda con la copia local: al volver internet reemplazaría las líneas y borraría las marcas de lo ya movido
         (y el stock podría moverse dos veces). */
      throw new Error('Sin conexión: no se guardó el cambio. Vuelve a intentarlo cuando haya internet.');
    }
  }
  /** Guarda el resultado de una línea (y pasa la solicitud a «Procesando»). */
  async function decidirLinea(n, i, noHay, cards) {
    const s = solicitudes.find(x => x.numero === n); if (!s) return; const l = (s.lineas || [])[i]; if (!l) return;
    const cands = candDe(l, s); if (tocadaL(l)) { toast('Ya movido', 'Este producto ya salió de su bodega: no se puede cambiar.', 'warning'); return; }
    const qs = cards ? [...cards.querySelectorAll('.si-q-in')].map(x => Math.max(0, Math.floor(num(x.value)))) : [];
    const mal = cands.find((c, j) => qs[j] > c.disp); if (mal) { toast('Cantidad', `El lote ${mal.lote} solo tiene ${mal.disp}.`, 'warning'); return; }
    const prev = (l.seleccion || []), cs = cajasL[keyL(n, i)] || (prev.some(z => (z.bultos || []).length) ? prev.flatMap(z => (z.bultos || []).map(bx => ({ ...bx, insumoId: z.insumoId, clave: z.clave }))) : []);   /* «Cambiar» sin tocar las cajas: se conservan */
    const corto = noHay ? null : cands.find((c, j) => { const sum = cs.filter(x => x.insumoId === c.insumoId && x.clave === c.clave).reduce((t, x) => t + num(x.qty), 0); return sum > 0 && (qs[j] || 0) < sum; });
    if (corto) { toast('Cajas', `En el lote ${corto.lote} pistoleaste más de lo que pusiste en «Sacar». Quita la caja (✕) o corrige la cantidad.`, 'warning'); return; }
    const sel = noHay ? [] : cands.map((c, j) => { const bx = cs.filter(x => x.folio && x.insumoId === c.insumoId && x.clave === c.clave).map(x => ({ folio: x.folio, qty: x.qty, sub: x.sub }));   /* las unidades sin etiqueta (v21.291) solo suman a «Sacar» */ return { insumoId: c.insumoId, bodega: c.bodega, clave: c.clave, lote: c.lote, vence: c.vence, qty: qs[j] || 0, ...(bx.length ? { bultos: bx } : {}) }; }).filter(x => x.qty > 0);
    const entregar = sel.reduce((t, x) => t + x.qty, 0);
    if (!noHay && entregar <= 0) noHay = true;   // dejar todo en 0 = no tenemos: queda «No hay» en la solicitud
    const nueva = { ...l, estado: estadoLinea(l.cantidad, entregar, noHay), entregar, seleccion: sel, revisadoPor: usuario(), revisadoEn: new Date().toISOString() }; delete nueva.movido;
    try { const c = await guardarLinea(s, i, nueva); Object.keys(escritas).forEach(k => { if (k.startsWith(n + '|' + i + '|')) delete escritas[k]; }); delete abiertoL[n + '|' + i]; delete cajasL[keyL(n, i)]; if (pist && pist.n === n && pist.i === i) pist = null; Object.assign(s, c); pintarBandeja(); }   /* B.A.: lo pistoleado se borra solo si se guardó */
    catch (e) { toast('No se pudo guardar', esc(e.message || String(e)), 'error'); }
  }
  /** Línea con un lote movido y otro que falló: queda solo con lo que sí salió (lo demás se informa como no entregado). */
  async function soloMovido(n, i) {
    const s = solicitudes.find(x => x.numero === n), l = s && (s.lineas || [])[i]; if (!l) return;
    const sel = (l.seleccion || []).filter(x => (l.movidos || []).includes(grupoDe(x))), e = sel.reduce((t, x) => t + num(x.qty), 0);
    try { const c = await guardarLinea(s, i, { ...l, seleccion: sel, entregar: e, estado: estadoLinea(l.cantidad, e, e === 0), revisadoPor: usuario(), revisadoEn: new Date().toISOString() }, { permitirTocada: true }); Object.assign(s, c); pintarBandeja(); toast('Listo', 'La línea quedó con lo que sí se movió.', 'success'); }
    catch (er) { toast('No se pudo', esc(er.message || er), 'error'); }
  }
  /** Procesar (v21.212): con todos los productos decididos y con internet, mueve cada lote elegido.
   *  · Reposición de una bodega de uso: sale de su bodega y queda «En tránsito» hasta que se marque recibido.
   *  · Pedido de una persona sin bodega de uso: salida por lote (se descuenta del stock).
   *  Cada lote movido queda anotado en la línea dentro de la misma transacción: reintentar o procesar desde dos
   *  sesiones nunca mueve dos veces. La solicitud pasa a «Procesada» solo si todo se movió. */
  /** Devuelve {hecho} o {reintentar} (sin red, ocupada o módulo sin cargar: la cola lo intenta de nuevo) o {mal} (lotes que fallaron: quedan «para revisar»). */
  async function procesar(n, sDoc, opc) {
    const desdeCola = !!(opc && opc.desdeCola);
    const s = sDoc || solicitudes.find(x => x.numero === n); if (!s) return { hecho: true }; if (ocupado.has(n)) return { reintentar: 'ocupada' }; const T = window.SAR_Traspaso, P = window.SAR_Progreso;
    if (!T || !T.moverVarios || !T.salidaVarios) { if (!desdeCola) toast('Procesar', 'El módulo de traspasos aún no carga. Espera un momento.', 'warning'); return { reintentar: 'módulo sin cargar' }; }
    if (s.conteo && s.conteo.estado !== 'aplicado') { toast('Inventario', 'Primero acepta el inventario (o espera el reconteo).', 'warning'); return { mal: 'Falta aceptar el inventario de la solicitud.' }; }
    if (!desdeCola && window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) { if (!sDoc) encolarSol('solicitud-procesar', n, `Procesar ${s.correlativo || n}`); return; }   /* v21.244: sin internet queda en cola y se procesa sola al volver */
    const repo = esRepo(s), destSol = resolverBodegaSolicitada(s) || String(s.bodega || '').trim(), tareas = [];
    if (legado(s)) { toast('Procesar', 'Esta solicitud se procesó con la versión anterior: ciérrala directamente.', 'info'); return { hecho: true }; }
    (s.lineas || []).forEach((l, i) => { if (l.soloConteo || l.estado === 'no_hay' || l.movido === true) return; (l.seleccion || []).filter(x => num(x.qty) > 0 && !(l.movidos || []).includes(grupoDe(x))).forEach(x => tareas.push({ l, i, x })); });
    const L = (s.lineas || []).filter(l => !l.soloConteo), ok = L.filter(l => l.estado === 'ok').length, par = L.filter(l => l.estado === 'parcial').length, nh = L.filter(l => l.estado === 'no_hay').length, u = tareas.reduce((t, z) => t + num(z.x.qty), 0);
    if (!sDoc) { const si = P && P.confirmar ? await P.confirmar({ titulo: `¿Procesar ${esc(s.correlativo || n)}?`, texto: `Para <b>${esc(s.solicitante || s.requester)}</b>${s.servicio ? ' · ' + esc(s.servicio) : ''}.`, lineas: [`${ok} completo(s)${par ? ` · ${par} parcial(es)` : ''}${nh ? ` · ${nh} sin stock (quedan avisados)` : ''}`, u ? (repo ? `Salen <b>${u}</b> u. de sus bodegas de origen y quedan <b>en camino</b> hacia <b>${esc(destSol)}</b> hasta confirmar entrega y bodega destino.` : `Se entregan <b>${u}</b> u.: salen del stock por lote.`) : 'No hay nada que mover.', 'Quien pidió verá la solicitud como «Procesada».'], si: 'Procesar' }) : confirm('¿Procesar?'); if (!si) return; }
    let deRed = 0; ocupado.add(n); pintarBandeja(); const folioTra = repo && tareas.length && window.SAR_Folio ? await window.SAR_Folio.siguiente('TRA') : ''; const nota = `Solicitud ${s.correlativo || n}`, prog = P && tareas.length ? P.iniciar('Procesando la solicitud…', []) : null; let mal = 0; const errs = [];
    /* 4.359: todas las líneas en lote (una transacción cada ~20 lotes; antes, una operación completa por lote, en serie) */
    const lineasP = tareas.map(t => ({ id: t.x.insumoId, desde: t.x.bodega, ...(repo ? { hasta: TRANSITO } : {}), sel: [{ clave: t.x.clave, qty: num(t.x.qty) }], nota: repo ? nota + ' · en camino a ' + destSol : nota + ' · entregado a ' + (s.solicitante || '') + (s.servicio ? ' (' + s.servicio + ')' : ''),
      marca: { numero: n, i: t.i, grupo: grupoDe(t.x), campo: 'movidos', nombre: t.l.nombre, transito: repo, ...(destSol ? { bodegaSolicitada: destSol } : {}), ...(folioTra ? { folio: folioTra } : {}), ...(Array.isArray(t.x.bultos) && t.x.bultos.length ? { cajas: t.x.bultos.map(bx => ({ folio: bx.folio, qty: num(bx.qty) })), ...(repo ? { destinoCaja: destSol } : {}) } : {}) } }));   /* v21.243: cajas en la misma transacción */
    const tocadosP = new Set(lineasP.map(x => x.id));
    const rsP = lineasP.length ? await (repo ? T.moverVarios : T.salidaVarios)(lineasP, { alPaso: (k, N) => { if (prog) prog.paso(`${k} de ${N} lotes…`); } }) : [];
    rsP.forEach((r, k) => { if (r.ok) { if (r.destinoId) tocadosP.add(r.destinoId); return; } const e = r.error || {}; if (!e.ya) { mal++; errs.push(`${tareas[k].l.nombre}: ${e.message || e}`); if (/unavailable|offline|network|failed to fetch|deadline|timeout|sin conexi/i.test(String((e && (e.code || '')) + ' ' + (e && e.message)))) deRed++; } });
    try {
      const f = fs(), sn = await f.getDoc(f.doc(f.collection(db(), COL), n)), x = sn.exists() ? limpiarSol(sn.data(), n) : null;
      if (x && (x.lineas || []).filter(l => !l.soloConteo).every(movidaL) && x.estado !== 'LISTA' && x.estado !== 'ENTREGADA') { const ahora = new Date().toISOString(); await f.updateDoc(f.doc(f.collection(db(), COL), n), { estado: 'LISTA', ...(destSol && !x.bodegaSolicitada ? { bodegaSolicitada: destSol } : {}), historial: (x.historial || []).concat([{ estado: 'LISTA', por: usuario(), en: ahora }]) }); }
    } catch (e) { mal++; errs.push(e.message || String(e)); }
    ocupado.delete(n); if (prog) { if (mal) prog.error(); else prog.listo(repo ? `En camino a ${destSol}` : 'Entregado', { aviso: false }); }
    if (!mal) avisar({ titulo: `Solicitud ${s.correlativo || n} procesada`, texto: repo ? `${u} u. en camino a ${esc(destSol)}.` : `${esc(s.solicitante || '')} ya lo ve.`, estado: 'procesada' });   /* 4.359: el aviso antes de releer */
    await refrescarTocados([...tocadosP]); pintarBandeja();
    if (mal) { if (deRed === mal && desdeCola) return { reintentar: 'sin conexión' }; toast('Procesar', `${mal} lote(s) no se movieron: ${esc(errs.slice(0, 2).join(' · '))}. Revisa y toca «Reintentar».`, 'error'); return { mal: errs.slice(0, 3).join(' · ') }; }
    try { const f = fs(), sn = await f.getDoc(f.doc(f.collection(db(), COL), n)); if (sn.exists() && sn.data().estado === 'LISTA') correoSolicitud(limpiarSol(sn.data(), n), 'procesada'); } catch (e) { /* el correo es secundario */ }
    return { hecho: true };
  }
  /** Compuerta de Confirmación obligatoria al cierre / entrega (v21.280): elige o reasigna la bodega destino entre todas las activas. */
  function pedirBodegaConfirmacionModal({ titulo, subtitulo, bodegaSolicitada, tareas, textoBoton }) {
    return new Promise((resolve) => {
      const ops = opcionesBodegasDestino(bodegaSolicitada);
      const porOrigen = new Map();
      (tareas || []).forEach(t => {
        const b = String((t.x && t.x.bodega) || 'Origen').trim();
        porOrigen.set(b, (porOrigen.get(b) || 0) + num(t.x && t.x.qty));
      });
      const txtModo = (m) => m === 'desde_transito' ? 'Desde tránsito → destino' : m === 'ya_descontado' ? 'Ya descontado en origen → acreditar destino' : 'Descontar origen → destino';
      const ov = document.createElement('div');
      ov.className = 'fp-ov si-gate-ov';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.innerHTML = `<div class="fp-c si-gate-card">
        <div class="si-gate-head">
          <div><h3>${esc(titulo || 'Confirmar entrega y bodega de destino')}</h3><small>${esc(subtitulo || '')}</small></div>
          <button type="button" class="fp-x" data-g-cancel="1" aria-label="Cerrar">✕</button>
        </div>
        ${porOrigen.size ? `<div class="si-gate-sec"><span class="si-gate-lbl">Descuento por bodega de origen</span><div class="si-gate-origs">${[...porOrigen.entries()].map(([b, q]) => `<span class="si-gate-orig-chip"><b>${esc(b)}</b>${window.SAR_BodegaRecepcion ? window.SAR_BodegaRecepcion.badgeHtml(b, { corto: true }) : ''}: ${num(q)} u.</span>`).join('')}</div>${window.SAR_BodegaRecepcion ? [...porOrigen.keys()].map(b => window.SAR_BodegaRecepcion.bannerHtml(b, { contexto: 'Origen de solicitud', compacto: true, conAccionConsolidar: false })).filter(Boolean).join('') : ''}</div>` : ''}<!-- guardian-ok: badgeHtml y bannerHtml escapados en SAR_BodegaRecepcion -->
        ${(tareas || []).length ? `<div class="si-gate-sec"><span class="si-gate-lbl">Detalle de lotes a ingresar (${tareas.length})</span><div class="si-gate-tw"><table class="si-tb"><thead><tr><th>Producto</th><th>Origen</th><th>Lote</th><th>Cant.</th><th>Operación</th></tr></thead><tbody>${tareas.map(t => `<tr><td>${esc((t.l && (t.l.asociado || t.l.nombre)) || '')}</td><td>${esc((t.x && t.x.bodega) || '—')}</td><td>${esc((t.x && t.x.lote) || 'S/L')}</td><td><b>${num(t.x && t.x.qty)}</b></td><td><small>${esc(txtModo(t.modo))}</small></td></tr>`).join('')}</tbody></table></div></div>` : '<p class="si-v">Esta solicitud no tiene lotes pendientes de ingreso; solo se registrará la bodega destino confirmada y se cerrará.</p>'}
        <div class="si-gate-sec si-gate-dest-box">
          <label class="si-l" for="si-gate-dest">Bodega destino donde ingresarán los insumos <span class="si-req">*</span>
            <select id="si-gate-dest" class="si-in" required>
              <option value="">Selecciona una bodega activa…</option>
              ${ops.map(b => `<option value="${esc(b.name)}" data-bid="${esc(b.id)}"${bodegaSolicitada && norm(b.name) === norm(bodegaSolicitada) ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}
            </select>
          </label>
          <small>Solicitada originalmente: <b>${esc(bodegaSolicitada || 'Sin especificar')}</b>. Puedes mantenerla o reasignarla libremente.</small>
          <div id="si-gate-reasig" class="si-gate-reasig" hidden></div>
          <div id="si-gate-recep-aviso" hidden></div>
        </div>
        <div class="si-gate-foot">
          <button type="button" class="btn btn-secondary" data-g-cancel="1">Cancelar</button>
          <button type="button" class="btn btn-primary" id="si-gate-ok">${esc(textoBoton || 'Confirmar movimiento y cerrar')}</button>
        </div>
      </div>`;
      document.body.appendChild(ov);
      const selEl = ov.querySelector('#si-gate-dest'), okBtn = ov.querySelector('#si-gate-ok'), reasigEl = ov.querySelector('#si-gate-reasig');
      const actualizar = () => {
        const val = String((selEl && selEl.value) || '').trim();
        if (okBtn) okBtn.disabled = !val;
        const cambia = !!val && !!bodegaSolicitada && norm(val) !== norm(bodegaSolicitada);
        if (reasigEl) {
          reasigEl.hidden = !cambia;
          if (cambia) reasigEl.innerHTML = `Reasignación de bodega: el historial registrará <b>Solicitada: ${esc(bodegaSolicitada)} → Ingresada en: ${esc(val)}</b>.`;
        }
        const avRec = ov.querySelector('#si-gate-recep-aviso');
        if (avRec && window.SAR_BodegaRecepcion) {
          window.SAR_BodegaRecepcion.pintarAvisoEn(avRec, val, { contexto: 'Destino de solicitud', compacto: true, conAccionConsolidar: false });
        }
      };
      const cerrar = (res) => { document.removeEventListener('keydown', onKey); ov.remove(); resolve(res); };
      const onKey = (e) => { if (e.key === 'Escape') cerrar(null); };
      document.addEventListener('keydown', onKey);
      if (selEl) selEl.addEventListener('change', actualizar);
      ov.addEventListener('click', (e) => {
        if (e.target === ov || e.target.closest('[data-g-cancel]')) { cerrar(null); return; }
        if (e.target.closest('#si-gate-ok')) {
          const destino = String((selEl && selEl.value) || '').trim();
          if (!destino) { toast('Bodega obligatoria', 'Selecciona la bodega destino antes de confirmar.', 'warning'); return; }
          const opt = selEl.options[selEl.selectedIndex];
          const destinoId = (opt && opt.dataset && opt.dataset.bid) || buscarIdBodega(destino);
          cerrar({ destino, destinoId, reasignada: !!bodegaSolicitada && norm(destino) !== norm(bodegaSolicitada) });
        }
      });
      actualizar();
      if (selEl) selEl.focus();
    });
  }
  async function ejecutarTareasHaciaDestino(s, tareas, destinoConfirmado, destinoId, bodegaSolicitada, opc) {
    const T = window.SAR_Traspaso, n = s.numero, notaBase = (opc && opc.nota) || `Solicitud ${s.correlativo || n} · ingreso confirmado`, prog = opc && opc.prog;
    const folioOp = tareas.length && window.SAR_Folio ? await window.SAR_Folio.siguiente('TRA') : '';
    let mal = 0, deRed = 0; const errs = [], tocados = new Set();
    const fallo = (t, e) => { if (e && e.ya) return; mal++; errs.push(`${t.l.nombre}: ${(e && e.message) || e}`); if (/unavailable|offline|network|failed to fetch|deadline|timeout|sin conexi/i.test(String((e && (e.code || '')) + ' ' + (e && e.message)))) deRed++; };
    const marcaDe = (t) => ({
      numero: n, i: t.i, grupo: t.g, nombre: t.l.nombre,
      bodegaSolicitada: bodegaSolicitada || destinoConfirmado,
      ...(destinoId ? { destinoBodegaId: destinoId } : {}),
      ...(folioOp ? { folio: folioOp } : {}),
      ...(Array.isArray(t.x.bultos) && t.x.bultos.length ? { cajas: t.x.bultos.map(bx => ({ folio: bx.folio, qty: num(bx.qty) })), destinoCaja: destinoConfirmado, soloTraslado: t.modo === 'desde_transito' } : {})
    });
    /* 4.359: traspasos en lote (una transacción cada ~20 lotes, barra real «k de N»); lo ya descontado en origen (regularización) sigue de a uno */
    const mov = tareas.filter(t => t.modo !== 'ya_descontado'), yaD = tareas.filter(t => t.modo === 'ya_descontado');
    const lineas = mov.map(t => (t.modo === 'desde_transito'
      ? { id: t.tid, desde: TRANSITO, hasta: destinoConfirmado, sel: [{ clave: t.x.clave, qty: num(t.x.qty) }], nota: notaBase, marca: { ...marcaDe(t), campo: 'recibidos' } }
      : { id: t.x.insumoId, desde: t.x.bodega, hasta: destinoConfirmado, sel: [{ clave: t.x.clave, qty: num(t.x.qty) }], nota: notaBase, marca: { ...marcaDe(t), campos: ['movidos', 'recibidos'] } }));
    const rs = lineas.length ? await T.moverVarios(lineas, { alPaso: (k) => { if (prog) prog.paso(`Ingresando ${k} de ${tareas.length}…`); } }) : [];
    rs.forEach((r, j) => { tocados.add(lineas[j].id); if (r.ok) { if (r.destinoId) tocados.add(r.destinoId); } else fallo(mov[j], r.error); });
    for (const [j, t] of yaD.entries()) {
      if (prog) prog.paso(`Ingresando ${lineas.length + j + 1} de ${tareas.length}…`);
      try {
        const catFallback = s.categoria === 'aseo' ? 'ASEO' : s.categoria === 'oficina' ? 'OFICINA' : 'GENERAL';
        const r = await T.acreditarDestinoYaDescontado(t.x.insumoId, { name: t.l.asociado || t.l.nombre, category: catFallback, tipoInsumo: s.categoria || 'aseo' }, destinoConfirmado, t.x, notaBase, { ...marcaDe(t), campo: 'recibidos' });
        if (r && r.destinoId) tocados.add(r.destinoId);
      } catch (e) { fallo(t, e); }
    }
    return { mal, deRed, errs, tocados: [...tocados] };
  }
  /** 4.359: tras confirmar, relee SOLO las fichas tocadas (antes: todo Insumos, hasta 10.000 documentos). Sin base cargada o en la vista pública, la carga completa de siempre. */
  async function refrescarTocados(ids) {
    const lista = [...new Set((ids || []).filter(Boolean))];
    if (!cargado || publica() || !lista.length) { try { await cargarBase(); } catch (e) { errorBase(e); } return; }
    try {
      const f = fs(), sns = await Promise.all(lista.map(id => f.getDoc(f.doc(f.collection(db(), 'Insumos'), id))));
      const nuevos = [];
      sns.forEach((sn, k) => { const id = lista[k], pos = insumos.findIndex(x => x.id === id); if (!sn.exists()) { if (pos >= 0) insumos.splice(pos, 1); return; } const x = sn.data(), it = { id, ...x, location: String(x.location || x.bodegaNombre || '').trim().replace(/\s+/g, ' ') }; if (pos >= 0) insumos[pos] = it; else insumos.push(it); nuevos.push(it); });
      if (window.SAR_AliasInsumos && nuevos.length) window.SAR_AliasInsumos.hidratarLista(nuevos);
    } catch (e) { try { await cargarBase(); } catch (e2) { errorBase(e2); } }
  }
  /** Compuerta de cierre/entrega: valida bodega destino obligatoria, mueve/acredita stock y cierra la solicitud con trazabilidad completa. */
  async function abrirCompuertaDestino(n) {
    const s = solicitudes.find(x => x.numero === n); if (!s) return;
    if (ocupado.has(n)) return;
    const T = window.SAR_Traspaso, P = window.SAR_Progreso;
    if (!T || !T.moverVarios || !T.acreditarDestinoYaDescontado) { toast('Traspasos', 'El módulo de traspasos aún no carga. Intenta nuevamente.', 'warning'); return; }
    if (!bodegasActivas.length) { try { await cargarBase(); } catch (e) { /* sigue con lo que haya */ } }
    const bodegaSolicitada = resolverBodegaSolicitada(s) || String(s.bodega || '').trim();
    const tareas = planificarTareasCierre(s);
    const eleccion = await pedirBodegaConfirmacionModal({
      titulo: `Confirmar entrega · ${s.correlativo || n}`,
      subtitulo: `${s.solicitante || s.requester || ''}${catDe(s.categoria) ? ' · ' + catDe(s.categoria).t : ''}`,
      bodegaSolicitada,
      tareas,
      textoBoton: 'Confirmar ingreso y cerrar solicitud'
    });
    if (!eleccion) return;
    ocupado.add(n); pintarBandeja();
    const prog = P && tareas.length ? P.iniciar(`Ingresando en ${eleccion.destino}…`, []) : null;
    const { mal, errs, tocados } = await ejecutarTareasHaciaDestino(s, tareas, eleccion.destino, eleccion.destinoId, bodegaSolicitada, { nota: `Solicitud ${s.correlativo || n} · entrega confirmada`, prog });
    try {
      const f = fs(), refS = f.doc(f.collection(db(), s._col || COL), n), sn = await f.getDoc(refS), x = sn.exists() ? limpiarSol(sn.data(), n) : null;
      const pendRest = x ? planificarTareasCierre(x) : [];
      if (x && !pendRest.length && x.estado !== 'ENTREGADA') {
        const ahora = new Date().toISOString();
        const notaHist = eleccion.reasignada
          ? `Ingresada en ${eleccion.destino} (solicitada originalmente: ${bodegaSolicitada})`
          : `Ingresada en ${eleccion.destino}`;
        await f.updateDoc(refS, {
          estado: 'ENTREGADA',
          recibidoEn: ahora,
          bodegaSolicitada: bodegaSolicitada || eleccion.destino,
          bodegaConfirmada: eleccion.destino,
          ...(eleccion.destinoId ? { bodegaConfirmadaId: eleccion.destinoId } : {}),
          reasignadaBodega: !!eleccion.reasignada,
          historial: (x.historial || []).concat([{ estado: 'ENTREGADA', por: usuario(), en: ahora, bodegaSolicitada: bodegaSolicitada || eleccion.destino, bodegaConfirmada: eleccion.destino, reasignadaBodega: !!eleccion.reasignada, nota: notaHist }])
        });
      }
    } catch (e) { errs.push(e.message || String(e)); }
    ocupado.delete(n);
    if (prog) { if (mal) prog.error(); else prog.listo(`Ingresado en ${eleccion.destino}`, { aviso: false }); }
    if (mal || errs.length) { await refrescarTocados(tocados); pintarBandeja(); toast('Cierre incompleto', `${errs.slice(0, 2).join(' · ')}. Puedes reintentar sin duplicar lotes ya ingresados.`, 'error'); return; }
    /* 4.359: «cerrada» se avisa al tiro; después se releen solo las fichas tocadas */
    avisar({ titulo: `Solicitud ${s.correlativo || n} cerrada`, texto: eleccion.reasignada ? `Ingresada en ${esc(eleccion.destino)} (solicitada: ${esc(bodegaSolicitada)}).` : `Ingresada en ${esc(eleccion.destino)}.`, estado: 'cerrada' });
    await refrescarTocados(tocados); pintarBandeja();
    try { const f = fs(), sn = await f.getDoc(f.doc(f.collection(db(), s._col || COL), n)); if (sn.exists() && sn.data().estado === 'ENTREGADA') correoSolicitud(limpiarSol(sn.data(), n), 'cerrada'); } catch (e) { /* secundario */ }
    etiquetarEntrega(s, tareas, eleccion.destino);
  }
  /** v21.340: abre directamente el modal unificado SAR_Bultos.etiquetar (sin ventana intermedia; 100×60 y 50×30 mm). */
  function etiquetarEntrega(s, tareas, destino) {
    if (!s || !tareas || !tareas.length) return;
    const B = window.SAR_Bultos;
    const sarOk = (v) => { const x = String(v || '').trim().toUpperCase(); return x && x !== '#N/A' && x !== 'N/A' ? x : ''; };
    const lineas = tareas.map(t => {
      const orig = insumos.find(i => i.id === t.x.insumoId) || {};
      const dest = insumos.find(i => i.location === destino && norm(i.name) === norm(orig.name || t.l.nombre)) || {};
      const batchO = (Array.isArray(orig.batches) ? orig.batches : []).find(b => String(b.batch || 'S/L') === String(t.x.lote || 'S/L')) || {};
      return {
        nombre: orig.name || t.l.nombre,
        insumoId: dest.id || t.x.insumoId || '',
        codigoSAR: sarOk(dest.codigoSAR) || sarOk(orig.codigoSAR),
        codigoMP: dest.codigoMP || orig.codigoMP || '',
        bodega: destino || t.x.bodega || orig.location || '',
        lote: t.x.lote || 'S/L',
        vence: t.x.vence || batchO.expirationDate || '',
        total: num(t.x.qty),
        porCaja: num(dest.unidadesPorCaja) || num(orig.unidadesPorCaja) || num(t.l.porCaja) || 0,
        proveedor: String(batchO.provider || orig.provider || '').trim(),
        oc: String(batchO.oc || '').trim(),
        rec: String(s.correlativo || s.numero || ''),
        bultos: (t.x.bultos || []).map(c => c.folio)
      };
    }).filter(x => x.total > 0);
    if (!lineas.length) return;
    const origen = [...new Set(tareas.map(t => t.x.bodega).filter(Boolean))].join(', ');
    if (B && typeof B.etiquetar === 'function') {
      setTimeout(() => B.etiquetar({ lineas, encima: true, entrega: { tipo: 'solicitud', doc: s.correlativo || s.numero, origen, destino } }), 300);
      return;
    }
    const E = window.SAR_EtqEntrega;
    if (E && typeof E.ofrecer === 'function') {
      setTimeout(() => E.ofrecer({ tipo: 'solicitud', doc: s.correlativo || s.numero, origen, destino }, lineas.map(x => ({ ...x, cantidad: x.total }))).catch(e => console.warn('[Solicitudes] etiquetas', e)), 400);
    }
  }
  /** Vista previa (Dry-Run) y regularización idempotente de solicitudes de Aseo ya descontadas en origen sin ingreso a Bodega de Aseo (v21.280). */
  async function abrirModalRegularizarAseo() {
    if (!['admin', 'superadmin'].includes(rolActual())) { toast('Permisos', 'Solo administradores pueden regularizar solicitudes de Aseo.', 'warning'); return; }
    const diag = detectarSolicitudesAseoSinIngreso(solicitudes);
    if (!diag.casos.length) { toast('Regularización Aseo', 'No hay solicitudes de Aseo pendientes de acreditar.', 'info'); return; }
    const destSug = destinoDe('aseo') || 'Bodega de Aseo';
    const tareasVista = diag.casos.flatMap(c => c.tareas.map(t => ({ ...t, l: { ...t.l, nombre: `${c.solicitud.correlativo || c.solicitud.numero} · ${t.l.asociado || t.l.nombre}`, asociado: `${c.solicitud.correlativo || c.solicitud.numero} · ${t.l.asociado || t.l.nombre}` } })));
    const eleccion = await pedirBodegaConfirmacionModal({
      titulo: `Regularización Aseo (vista previa · ${diag.casos.length} solicitud(es))`,
      subtitulo: `Se acreditarán ${diag.totalUnidades} u. (${diag.totalLotes} lote(s)) ya descontados en origen sin volver a descontar el stock de origen.`,
      bodegaSolicitada: destSug,
      tareas: tareasVista,
      textoBoton: `Acreditar ${diag.totalUnidades} u. en bodega seleccionada`
    });
    if (!eleccion) return;
    const P = window.SAR_Progreso, prog = P ? P.iniciar(`Acreditando en ${eleccion.destino}…`, []) : null;
    let totalOk = 0, totalErr = 0; const errs = [];
    for (const c of diag.casos) {
      const s = c.solicitud;
      const bodSol = resolverBodegaSolicitada(s) || destSug;
      const { mal, errs: eCas } = await ejecutarTareasHaciaDestino(s, c.tareas, eleccion.destino, eleccion.destinoId, bodSol, { nota: `Regularización Aseo · ${s.correlativo || s.numero}` });
      if (mal) { totalErr += mal; errs.push(...eCas); } else totalOk += c.tareas.length;
      try {
        const f = fs(), refS = f.doc(f.collection(db(), s._col || COL), s.numero), sn = await f.getDoc(refS);
        if (sn.exists()) {
          const x = limpiarSol(sn.data(), s.numero), ahora = new Date().toISOString();
          await f.updateDoc(refS, {
            bodegaSolicitada: bodSol,
            bodegaConfirmada: eleccion.destino,
            ...(eleccion.destinoId ? { bodegaConfirmadaId: eleccion.destinoId } : {}),
            reasignadaBodega: norm(bodSol) !== norm(eleccion.destino),
            historial: (x.historial || []).concat([{ estado: x.estado, por: usuario(), en: ahora, bodegaSolicitada: bodSol, bodegaConfirmada: eleccion.destino, nota: `Regularización Aseo: ${c.unidades} u. acreditadas en ${eleccion.destino}` }])
          });
        }
      } catch (e) { errs.push(e.message || String(e)); }
    }
    if (prog) { if (totalErr) prog.error(); else prog.listo(`Acreditado en ${eleccion.destino}`, { aviso: false }); }
    try { await cargarBase(); } catch (e) { errorBase(e); }
    pintarBandeja();
    if (totalErr || errs.length) toast('Regularización parcial', `${totalOk} lote(s) acreditados · ${totalErr} con error: ${errs.slice(0, 2).join(' · ')}`, 'warning');
    else toast('Regularización completada', `${diag.totalUnidades} u. acreditadas en ${esc(eleccion.destino)} con trazabilidad en historial.`, 'success');
  }
  /** Recibido (automático cuando la encargada marca «Recibido» en móvil): ingresa lo que está «En tránsito» a la bodega solicitada y cierra. */
  async function recibir(n, sDoc, opc) {
    const desdeCola = !!(opc && opc.desdeCola);
    const s = sDoc || solicitudes.find(x => x.numero === n); if (!s) return { hecho: true }; if (ocupado.has(n)) return { reintentar: 'ocupada' }; const T = window.SAR_Traspaso, P = window.SAR_Progreso;
    if (!T || !T.moverVarios) return { reintentar: 'módulo sin cargar' };
    const destSol = resolverBodegaSolicitada(s) || String(s.bodega || '').trim().replace(/\s+/g, ' ');
    if (!desdeCola && window.SAR_Cola && !(await window.SAR_Cola.hayConexion())) { if (!sDoc) encolarSol('solicitud-recibir', n, `Recibir ${s.correlativo || n} en ${destSol}`); return; }
    if (!sDoc && !desdeCola) { await abrirCompuertaDestino(n); return { hecho: true }; }
    const tareas = []; (s.lineas || []).forEach((l, i) => (l.movidos || []).filter(g => !(l.recibidos || []).includes(g)).forEach(g => { const x = (l.seleccion || []).find(y => grupoDe(y) === g), tid = (l.transito || {})[g]; if (x && tid) tareas.push({ l, i, g, x, tid, modo: 'desde_transito' }); }));
    ocupado.add(n); pintarBandeja();
    const destId = buscarIdBodega(destSol);
    const { mal, deRed, tocados } = await ejecutarTareasHaciaDestino(s, tareas, destSol, destId, destSol, { nota: `Solicitud ${s.correlativo || n} · recibido` });
    try {
      const f = fs(), sn = await f.getDoc(f.doc(f.collection(db(), COL), n)), x = sn.exists() ? limpiarSol(sn.data(), n) : null;
      if (x && (x.lineas || []).every(recibidaL) && x.estado === 'LISTA') { const ahora = new Date().toISOString(); await f.updateDoc(f.doc(f.collection(db(), COL), n), { estado: 'ENTREGADA', recibidoEn: ahora, bodegaSolicitada: destSol, bodegaConfirmada: destSol, ...(destId ? { bodegaConfirmadaId: destId } : {}), reasignadaBodega: false, historial: (x.historial || []).concat([{ estado: 'ENTREGADA', por: usuario(), en: ahora, bodegaSolicitada: destSol, bodegaConfirmada: destSol, reasignadaBodega: false, nota: 'Recibido en ' + destSol }]) }); }
    } catch (e) { /* reintento */ }
    ocupado.delete(n);
    if (!mal) avisar({ titulo: `Solicitud ${s.correlativo || n} cerrada`, texto: `Recibido en ${esc(destSol)}.`, estado: 'cerrada' });   /* 4.359: el aviso antes de releer */
    await refrescarTocados(tocados); pintarBandeja();
    if (!mal) { try { const f = fs(), sn = await f.getDoc(f.doc(f.collection(db(), COL), n)); if (sn.exists() && sn.data().estado === 'ENTREGADA') correoSolicitud(limpiarSol(sn.data(), n), 'cerrada'); } catch (e) { /* secundario */ } }
    if (mal) return deRed === mal && desdeCola ? { reintentar: 'sin conexión' } : { mal: mal + ' lote(s) no se recibieron' };
    return { hecho: true };
  }
  async function cambiarEstado(n, e, callado) {
    const f = fs(), s = solicitudes.find(x => x.numero === n); if (!s) return;
    if (e === 'ENTREGADA' && !legado(s) && (planificarTareasCierre(s).length > 0 || !s.bodegaConfirmada)) {
      return abrirCompuertaDestino(n);
    }
    if (e === 'ANULADA') { if ((s.lineas || []).some(tocadaL)) { toast('Anular', 'Ya se movió stock de esta solicitud: no se puede anular.', 'warning'); return; } const P = window.SAR_Progreso, ok = P && P.confirmar ? await P.confirmar({ titulo: `¿Anular ${esc(s.correlativo || n)}?`, texto: 'Quien pidió la verá como «Anulada».', si: 'Anular' }) : confirm('¿Anular esta solicitud?'); if (!ok) return; }
    const hist = (s.historial || []).concat([{ estado: e, por: usuario(), en: new Date().toISOString() }]);
    try { await Promise.race([f.updateDoc(f.doc(f.collection(db(), s._col || COL), n), { estado: e, historial: hist }), new Promise(res => setTimeout(res, 2500))]); if (e === 'ENTREGADA' || e === 'ANULADA') correoSolicitud({ ...s, estado: e }, e === 'ENTREGADA' ? 'cerrada' : 'anulada'); if (!callado) avisar({ titulo: `Solicitud ${s.correlativo || n} ${String(ESTADOS[e]).toLowerCase()}`, texto: esc(s.solicitante || ''), estado: AV_EST[e] }); } catch (err) { toast('No se pudo', err.message || String(err), 'error'); }
  }
  // ---- v21.244: sin internet todo queda en cola (se aplica solo al volver la conexión); la copia local se mantiene sola (sync-local.js) ----
  const enColaSol = (tipo, n) => !!(window.SAR_Cola && window.SAR_Cola.pendientes().some(op => op.tipo === tipo && op.datos && op.datos.numero === n));
  function encolarSol(tipo, n, titulo) {
    if (!window.SAR_Cola) { toast('Sin internet', 'Vuelve a intentar cuando haya conexión.', 'warning'); return; }
    if (!enColaSol(tipo, n)) window.SAR_Cola.encolar({ tipo, titulo, datos: { numero: n } });
    toast('Sin internet: quedó en cola', `${esc(titulo)} se hará solo apenas vuelva la conexión. Mantén el Visor abierto (o ábrelo) cuando tengas internet y no cierres sesión.`, 'info'); pintarBandeja();
  }
  async function leerSolDoc(n) { const f = fs(); for (const c of [COL, COL_ANT]) { const sn = await f.getDoc(f.doc(f.collection(db(), c), n)); if (sn.exists()) return { ...limpiarSol(sn.data(), n), _col: c }; } return null; }
  if (window.SAR_Cola && window.SAR_Cola.registrar) {
    /* la operación sale de la cola SOLO si se hizo: sin red / ocupada → sigue pendiente; lotes con error → «para revisar» */
    const resultado = (r) => { if (r && r.reintentar) throw new Error('sin conexión: ' + r.reintentar); if (r && r.mal) throw new Error(String(r.mal)); };
    window.SAR_Cola.registrar('solicitud-procesar', async (d) => { if (!cargado) await cargarBase(); const s = await leerSolDoc(d.numero); if (!s || s.estado === 'ANULADA' || s.estado === 'ENTREGADA') return; resultado(await procesar(d.numero, s, { desdeCola: true })); });
    window.SAR_Cola.registrar('solicitud-recibir', async (d) => { if (!cargado) await cargarBase(); const s = await leerSolDoc(d.numero); if (!s || s.estado === 'ANULADA' || s.estado === 'ENTREGADA') return; resultado(await recibir(d.numero, s, { desdeCola: true })); });
    window.SAR_Cola.registrar('solicitud-linea', async (d) => { const s = await leerSolDoc(d.numero); if (!s) return; await guardarLinea(s, d.i, d.nueva, { ...(d.opc || {}), desdeCola: true }); });
  }
  function estadoCopia() {
    let u = ''; try { u = localStorage.getItem('sar-sync-ult') || ''; } catch (e) { /* sin almacenamiento */ } const en = window.SAR_Cola ? window.SAR_Cola.pendientes().length : 0;
    return `${navigator.onLine === false ? 'Sin internet: trabajas con la copia de este equipo' : 'Copia para trabajar sin internet: se actualiza sola'}${u ? ' · última ' + new Date(u).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}${en ? ` · ${en} cambio(s) esperando internet` : ''}`;
  }

  function moverSel(d) {
    const ab = (x) => x.estado !== 'ENTREGADA' && x.estado !== 'ANULADA', vis = solicitudes.filter(x => filtro === 'TODAS' ? true : filtro === 'ABIERTAS' ? ab(x) : x.estado === filtro);
    if (!vis.length) return; const i = Math.max(0, vis.findIndex(x => x.numero === sel)); sel = vis[Math.min(vis.length - 1, Math.max(0, i + d))].numero; pintarBandeja();
    const on = document.querySelector('.si-fsol.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  if (typeof document.addEventListener === 'function') document.addEventListener('keydown', (e) => {
    const r = rootBandeja(); if (!r || !r.offsetParent || window.innerWidth < 1000 || /INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '') || document.querySelector('.sar-conf, .fp-ov, .r-prog')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moverSel(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Escape' && sel) { sel = null; pintarBandeja(); }
  });
  if (typeof window.addEventListener === 'function') window.addEventListener('resize', () => { const r = rootBandeja(); if (r && r.offsetParent) { clearTimeout(window.__siRz); window.__siRz = setTimeout(pintarBandeja, 200); } });
  /** Aceptar (descuenta lo usado y ajusta lo que se pide) o pedir reconteo de los productos marcados. */
  async function revisarAccion(n, aceptar, btn) {
    const s = solicitudes.find(x => x.numero === n), rv = revs[n], T = window.SAR_Transitoria, P = window.SAR_Progreso; if (!s || !rv || rv.estado !== 'ok' || !T) return;
    if (!aceptar) {
      if (!rv.sel.size) { toast('Reconteo', 'Marca los productos que quieres que vuelvan a contar.', 'warning'); return; }
      const ok = P && P.confirmar ? await P.confirmar({ titulo: '¿Pedir reconteo?', texto: `${esc(s.solicitante || '')} verá en su teléfono que debe volver a contar:`, lineas: rv.filas.filter(x => rv.sel.has(x.k)).map(x => `${esc(x.nombre)} (contó ${x.contado}, había ${x.alContar})`), si: 'Pedir reconteo' }) : confirm('¿Pedir reconteo?');
      if (!ok) return; btn.disabled = true; try { await T.pedirReconteo(s, [...rv.sel]); correoSolicitud(s, 'reconteo', { filas: rv.filas.filter(x => rv.sel.has(x.k)), sufijo: String(Date.now()) }); delete revs[n]; avisar({ titulo: 'Reconteo pedido', texto: `${rv.sel.size} producto(s) a ${esc(s.solicitante || '')}.`, estado: 'procesando' }); } catch (e) { toast('No se pudo', esc(e.message || e), 'error'); btn.disabled = false; } return;
    }
    // lo que se pide = dotación − contado − lo que ya viene en camino o está pedido sin procesar para esa bodega (no se pide dos veces)
    const pend = {}; solicitudes.filter(x => x.numero !== n && x.bodega === s.bodega && esRepo(x) && x.estado !== 'ANULADA' && x.estado !== 'ENTREGADA').forEach(x => (x.lineas || []).forEach(l => { if (l.soloConteo || l.estado === 'no_hay') return; const k = norm(l.asociado || l.nombre), q = l.estado ? (recibidaL(l) && tocadaL(l) ? 0 : num(l.entregar)) : num(l.cantidad); pend[k] = (pend[k] || 0) + q; }));
    const viejas = new Map((s.lineas || []).filter(l => l.k).map(l => [l.k, l]));
    let lineas = rv.filas.map(x => { const q = Math.max(0, x.objetivo - x.contado - (pend[norm(x.nombre)] || 0)); if (!q) return null; const v = viejas.get(x.k) || {}; return { nombre: x.nombre, cantidad: q, k: x.k, ...(v.insumoId ? { insumoId: v.insumoId } : {}), ...(v.reiterado ? { reiterado: v.reiterado } : {}) }; }).filter(Boolean);
    const us = rv.filas.reduce((t, x) => t + x.usado, 0), pedidos = lineas.length;
    if (!lineas.length) lineas = [{ nombre: 'Inventario completo: sin reposición', cantidad: 0, soloConteo: true }];
    const ok = P && P.confirmar ? await P.confirmar({ titulo: '¿Aceptar el inventario?', texto: `${esc(s.bodega)} · ${esc(s.solicitante || '')}.`, lineas: [`Se descuentan <b>${us}</b> u. usadas (por lote, el que vence primero).`, pedidos ? `Quedan <b>${pedidos}</b> producto(s) para reponer${Object.keys(pend).length ? ' (ya restado lo que viene en camino)' : ''}.` : 'No hay nada que reponer.'], si: 'Aceptar y descontar' }) : confirm('¿Aceptar?');
    if (!ok) return; btn.disabled = true;
    try { await T.aceptarConteo(s, rv.filas, lineas); correoSolicitud(s, 'aceptado', { filas: rv.filas, pedidos }); delete revs[n]; avisar({ titulo: 'Inventario aceptado', texto: `${us} u. descontadas · ${pedidos} producto(s) por reponer.`, estado: 'procesada' }); try { await cargarBase(); } catch (e) { /* sigue */ } pintarBandeja(); }
    catch (e) { toast('No se aceptó', esc(e.message || e), 'error'); btn.disabled = false; }
  }
  function enlazarBandeja() {
    const r = rootBandeja(); if (!r || r.dataset.ok) return; r.dataset.ok = '1';
    /* v21.244: el estado de la copia local y de la cola se repinta solo */
    const repintar = () => { const x = document.getElementById('si-offm'); if (x) x.textContent = estadoCopia(); if (rootBandeja() && rootBandeja().offsetParent !== null && !document.activeElement?.matches?.('.si-q-in, .si-pist-in, .si-pq-n, #si-bq, .si-asoc-in')) pintarBandeja(); };
    window.addEventListener('sar-avisos', repintar); window.addEventListener('online', repintar); window.addEventListener('offline', repintar);
    r.addEventListener('change', (e) => { if (e.target.id === 'si-fil') { filtro = e.target.value; pintarBandeja(); return; } if (e.target.classList.contains('si-rc')) { const c = e.target.closest('.si-card'), rv = c && revs[c.dataset.n]; if (rv && rv.sel) { if (e.target.checked) rv.sel.add(e.target.dataset.k); else rv.sel.delete(e.target.dataset.k); pintarBandeja(); } } });
    /* v21.243: pistola en la línea (termina con Enter, Tab o nada) */
    let tmP = null; const tomarP = (x) => { clearTimeout(tmP); const c = x.closest('.si-card'), t = x.value; x.value = ''; if (c && t.trim()) leerCaja(c.dataset.n, +x.dataset.i, t); };
    r.addEventListener('keydown', (e) => { const x = e.target; if (x.classList && x.classList.contains('si-lec-in') && (e.key === 'Enter' || (e.key === 'Tab' && x.value.trim()))) { e.preventDefault(); const t = x.value; x.value = ''; const card = x.closest('.si-card'); if (card) lectorGeneral(card.dataset.n, t); return; }
      if (x.classList && x.classList.contains('si-pist-in') && (e.key === 'Enter' || (e.key === 'Tab' && x.value.trim()))) { e.preventDefault(); tomarP(x); }
      else if (x.classList && x.classList.contains('si-pq-n') && e.key === 'Enter') { e.preventDefault(); const c = x.closest('.si-card'), ln = x.closest('.si-ln'); if (c && ln && pist) usarCaja(c.dataset.n, pist.i, ln); }
      else if (e.key === 'Escape' && pist) { pist = null; pintarBandeja(); } });
    r.addEventListener('change', (e) => { if (e.target.name === 'si-pq') { if (pist) { pist.modo = e.target.value; pist.v = null; } const ln = e.target.closest('.si-ln'), u = ln && ln.querySelector('.si-pq-u'), q = ln && ln.querySelector('.si-pq-n'); if (u) u.textContent = e.target.value === 'chicas' ? 'cajas pequeñas' : 'unidades'; if (q) { q.disabled = e.target.value === 'entera'; if (e.target.value === 'entera' && pist && pist.caja) q.value = num(pist.caja.contenido); } } });
    r.addEventListener('input', (e) => { if (e.target.classList.contains('si-pq-n')) { if (pist) pist.v = e.target.value; return; }
      if (e.target.classList.contains('si-lec-in')) { clearTimeout(tmP); const x = e.target; if (window.SAR_Bultos && window.SAR_Bultos.folioDe(x.value)) tmP = setTimeout(() => { const t = x.value; x.value = ''; const card = x.closest('.si-card'); if (card) lectorGeneral(card.dataset.n, t); }, 300); return; }
      if (e.target.classList.contains('si-pist-in')) { clearTimeout(tmP); const x = e.target; if (window.SAR_Bultos && window.SAR_Bultos.folioDe(x.value)) tmP = setTimeout(() => tomarP(x), 300); return; }
      if (e.target.classList.contains('si-q-in') && e.target.dataset.g) { escritas[e.target.dataset.g] = e.target.value; return; } if (e.target.id === 'si-bq') { bq = e.target.value; clearTimeout(window.__siBq); window.__siBq = setTimeout(pintarBandeja, 150); return; } if (!e.target.classList.contains('si-asoc-in') || !asoc) return; asoc.q = e.target.value; const res = e.target.parentElement.querySelector('.si-asoc-res'); if (res) res.innerHTML = resAsoc(asoc.q);
    });
    r.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return; const card = b.closest('.si-card');
      if (b.id === 'si-btn-reg-aseo') return abrirModalRegularizarAseo();
      if (b.dataset.sel) { sel = b.dataset.sel; return pintarBandeja(); }
      if (b.dataset.cerrar) { sel = null; return pintarBandeja(); }
      if (b.dataset.nav) return moverSel(+b.dataset.nav);
      if (!card) return; const n = card.dataset.n;
      if (b.dataset.pist !== undefined) { pist = { n, i: +b.dataset.pist }; return pintarBandeja(); }
      if (b.dataset.pcan) { pist = null; return pintarBandeja(); }
      if (b.dataset.pcorr !== undefined && pist && pist.corrige) { const cg = pist.corrige, i = +b.dataset.pcorr; b.disabled = true; try { await window.SAR_LectorCodigos.reubicarEtiqueta(cg.folio, cg.a, `Corrección al despachar la solicitud ${n}: la caja está en ${cg.a}`); toast('Etiqueta corregida', `${cg.folio} ahora figura en ${cg.a}.`, 'success'); return leerCaja(n, i, cg.txt); } catch (e2) { b.disabled = false; toast('No se pudo corregir', (e2 && e2.message) || String(e2), 'error'); return; } }
      if (b.dataset.lcam !== undefined) { const t = await window.SAR_Bultos.leerConCamara('Leer la etiqueta'); if (t) return lectorGeneral(n, t); return; }
      if (b.dataset.pcam !== undefined) { const i = +b.dataset.pcam, t = await window.SAR_Bultos.leerConCamara('Leer la caja con la cámara'); if (t) return leerCaja(n, i, t); const x = r.querySelector('.si-pist-in'); if (x) x.focus(); return; }
      if (b.dataset.pusar !== undefined) return usarCaja(n, +b.dataset.pusar, b.closest('.si-ln'));
      if (b.dataset.pquita !== undefined) { const i = +b.dataset.pquita, s = solicitudes.find(x => x.numero === n), l = s && s.lineas[i], cs = cajasL[keyL(n, i)] || []; cs.splice(+b.dataset.q, 1); if (l) aplicarCajas(n, i, candDe(l, s)); return pintarBandeja(); }
      if (b.dataset.ok !== undefined) return decidirLinea(n, +b.dataset.ok, false, b.closest('.si-ln'));
      if (b.dataset.nh !== undefined) return decidirLinea(n, +b.dataset.nh, true, null);
      if (b.dataset.ver !== undefined) {
        const i = +b.dataset.ver, s = solicitudes.find(x => x.numero === n), l = s && s.lineas[i]; abiertoL[n + '|' + i] = true;
        if (l && !cajasL[keyL(n, i)]) { const cs = (l.seleccion || []).flatMap(z => (z.bultos || []).map(bx => ({ folio: bx.folio, insumoId: z.insumoId, clave: z.clave, lote: z.lote, qty: num(bx.qty), sub: 0, txt: `${num(bx.qty)} u.` }))); if (cs.length) { cajasL[keyL(n, i)] = cs; (l.seleccion || []).forEach(z => { escritas[`${n}|${i}|${z.insumoId}|${z.clave}`] = String(z.qty); }); } }   /* «Cambiar» vuelve a mostrar las cajas */
        return pintarBandeja();
      }
      if (b.dataset.procesar) return procesar(n);
      if (b.dataset.solomov !== undefined) return soloMovido(n, +b.dataset.solomov);
      if (b.dataset.compuerta) return abrirCompuertaDestino(n);
      if (b.dataset.recibir) return recibir(n);
      if (b.dataset.rev) { const s = solicitudes.find(x => x.numero === n); if (s) cargarRevision(s); return; }
      if (b.dataset.aceptar || b.dataset.reconteo) return revisarAccion(n, !!b.dataset.aceptar, b);
      if (b.dataset.pdureconteo) { const PU = window.SAR_PuntoUso; if (!PU || !PU.pedirReconteo) return; b.disabled = true; try { await PU.pedirReconteo(n); toast('Reconteo pedido', 'Quien cuenta lo verá al leer la ubicación.', 'success'); try { await cargarBase(); } catch (e) { /* sigue */ } pintarBandeja(); } catch (e) { toast('No se pudo', esc(e.message || e), 'error'); b.disabled = false; } return; }
      if (b.dataset.asoc !== undefined) { asoc = { n, i: +b.dataset.asoc, q: '' }; pintarBandeja(); const x = r.querySelector('.si-asoc-in'); if (x) x.focus(); return; }
      if (b.dataset.asocsi !== undefined && b.dataset.nom) return asociar(n, +b.dataset.asocsi, b.dataset.nom);
      if (b.dataset.desasoc !== undefined) return asociar(n, +b.dataset.desasoc, '');
      if (b.dataset.etqSol) {
        const s = solicitudes.find(x => x.numero === n); if (!s) return;
        const ts = [];
        (s.lineas || []).forEach(l => (l.seleccion || []).forEach(x => { if (num(x.qty) > 0) ts.push({ l, x }); }));
        if (!ts.length) { toast('Etiquetar solicitud', 'Primero confirma al menos una línea con lote.', 'warning'); return; }
        etiquetarEntrega(s, ts, s.bodegaConfirmada || resolverBodegaSolicitada(s) || s.bodega || '');
        return;
      }
      if (b.dataset.e) return cambiarEstado(n, b.dataset.e);
      if (b.dataset.c) { const s = solicitudes.find(x => x.numero === n), t = textoPicking(s, (s.lineas || []).map(l => infoLinea(l, insumos, s.bodega))); try { await navigator.clipboard.writeText(t); toast('Copiado', 'Pégalo en WhatsApp.', 'success'); } catch (er) { window.prompt('Copia este texto:', t); } }
    });
  }
  async function abrirBandeja() {
    const r = rootBandeja(); if (!r) return; enlazarBandeja();
    if (!cargado) { r.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando solicitudes…') : 'Cargando…'; try { await cargarBase(); } catch (e) { errorBase(e); } }
    cargarAlias().then(() => pintarBandeja()).catch(() => { });
    publicarCatalogo().catch((e) => console.warn('[Solicitudes] catálogo público no publicado:', e && e.message));
    if (desuscribir) { try { desuscribir(); } catch (e) { /* ya cerradas */ } }
    const f = fs(), por = { [COL]: [], [COL_ANT]: [] };
    const juntar = () => { solicitudes = por[COL].concat(por[COL_ANT].filter(x => !por[COL].some(y => y.numero === x.numero))).sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn))); pintarBandeja(); asignarCorrelativos(); const nu = solicitudes.filter(s => s.estado === 'NUEVA').length; const ins = document.getElementById('si-badge'); if (ins) { ins.textContent = nu || ''; ins.style.display = nu ? '' : 'none'; } };
    const oir = (col) => f.onSnapshot(f.query(f.collection(db(), col), f.where('tipo', '==', TIPO)), (sn) => { const l = []; sn.forEach(d => l.push({ ...limpiarSol(d.data(), d.id), _col: col })); por[col] = l; juntar(); }, () => { por[col] = []; juntar(); });
    const u1 = oir(COL), u2 = oir(COL_ANT); desuscribir = () => { u1(); u2(); };
  }

  // ---------------- informes contable y disponible (Auditoría) ----------------
  /** Lógica pura: lo comprometido por solicitudes confirmadas y aún no entregadas, por producto y bodega de origen. */
  function comprometido(lista) {
    const m = new Map();
    (lista || []).filter(s => s.estado !== 'ENTREGADA' && s.estado !== 'ANULADA').forEach(s => (s.lineas || []).forEach(l => (l.seleccion || []).forEach(x => { if (!(x.qty > 0)) return; const k = norm(l.nombre) + '|' + x.bodega; const e = m.get(k) || { nombre: l.nombre, bodega: x.bodega, qty: 0, sols: [] }; e.qty += x.qty; const id = s.correlativo || s.numero; if (!e.sols.includes(id)) e.sols.push(id); m.set(k, e); })));
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  /** Filas para el CSV: cada producto de cada solicitud. */
  function filasInforme(lista) {
    const out = [];
    (lista || []).slice().sort((a, b) => String(a.creadoEn).localeCompare(String(b.creadoEn))).forEach(s => (s.lineas || []).forEach(l => out.push([s.correlativo || s.numero, (s.creadoEn || '').slice(0, 10), s.solicitante || '', s.correo || '', s.servicio || '', s.bodega || '', ESTADOS[s.estado] || s.estado, l.nombre, l.cantidad, num(l.entregar), EST_L[l.estado || 'pendiente'], (l.seleccion || []).map(x => `${x.lote} ${x.bodega}: ${x.qty}`).join(' · ')])));
    return out;
  }
  const CAB_INFORME = ['N° solicitud', 'Fecha', 'Solicitante', 'Correo', 'Servicio', 'Bodega pedida', 'Estado', 'Producto', 'Pedido', 'Confirmado', 'Estado del producto', 'Lotes elegidos'];
  async function leerTodas() { const f = fs(), l = []; for (const c of [COL, COL_ANT]) { try { const sn = await f.getDocs(f.query(f.collection(db(), c), f.where('tipo', '==', TIPO))); sn.forEach(d => l.push({ ...limpiarSol(d.data(), d.id), _col: c })); } catch (e) { /* sin permiso */ } } return l; }
  async function pintarAuditoria(el, tipo) {
    if (!el) return; el.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Cargando solicitudes…') : '';
    const l = await leerTodas(), comp = comprometido(l), ab = l.filter(s => s.estado !== 'ENTREGADA' && s.estado !== 'ANULADA'), ent = l.filter(s => s.estado === 'ENTREGADA');
    const csvBtn = '<button type="button" class="btn btn-outline btn-sm" data-sol-csv="1"><i class="ph ph-download-simple"></i> Solicitudes (Excel)</button>';
    el.innerHTML = tipo === 'disp'
      ? `<h3 class="si-h">Solicitudes de insumos</h3><p class="act-hint">${ab.length} abierta(s). <b>Comprometido</b> = lo que bodega ya confirmó para una solicitud y aún no se entrega: sigue en stock, pero ya tiene destino. ${csvBtn}</p>
        ${comp.length ? `<div class="fp-tw"><table class="si-tb"><thead><tr><th>Producto</th><th>Bodega</th><th>Comprometido</th><th>Solicitudes</th></tr></thead><tbody>${comp.map(c => `<tr><td>${esc(c.nombre)}</td><td>${esc(c.bodega)}</td><td><b>${c.qty}</b></td><td>${esc(c.sols.join(', '))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="act-hint">Nada comprometido por solicitudes.</p>'}`
      : `<h3 class="si-h">Solicitudes de insumos (historial)</h3><p class="act-hint">${l.length} solicitud(es): ${ent.length} entregada(s), ${ab.length} abierta(s). ${csvBtn}</p>
        <div class="fp-tw"><table class="si-tb"><thead><tr><th>N°</th><th>Fecha</th><th>Pide</th><th>Bodega</th><th>Estado</th><th>Productos</th></tr></thead><tbody>${l.sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn))).slice(0, 60).map(s => `<tr><td>${esc(s.correlativo || s.numero)}</td><td>${esc(new Date(s.creadoEn).toLocaleDateString('es-CL'))}</td><td>${esc(s.solicitante || '')}${s.servicio ? ' · ' + esc(s.servicio) : ''}</td><td>${esc(s.bodega || '')}</td><td>${esc(ESTADOS[s.estado] || s.estado)}</td><td>${(s.lineas || []).map(x => `${esc(x.nombre)} ${num(x.entregar) || 0}/${x.cantidad}`).join(' · ')}</td></tr>`).join('')}</tbody></table></div>`;
    const b = el.querySelector('[data-sol-csv]'); if (b) b.onclick = () => {
      const celda = (v) => { let t = String(v == null ? '' : v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[;"\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };   /* v21.281: neutraliza fórmulas */
      const txt = '\ufeff' + [CAB_INFORME, ...filasInforme(l), [], ['COMPROMETIDO POR SOLICITUDES (confirmado y no entregado)'], ['Producto', 'Bodega', 'Comprometido', 'Solicitudes'], ...comp.map(c => [c.nombre, c.bodega, c.qty, c.sols.join(', ')])].map(x => x.map(celda).join(';')).join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = `solicitudes-insumos-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
  }

  // ---------------- correos de cada gestión (v21.217) ----------------
  // Misma identidad visual y mismo horario que los demás avisos (lunes a viernes 8:00–17:00 sin feriados; fuera de
  // horario quedan en cola). Van a quien pidió (si su correo es del dominio permitido) y a bodega. Un solo correo por
  // solicitud y gestión aunque haya varias sesiones abiertas: se reserva Contadores/aviso-sol-<N°>-<gestión> antes de enviar.
  const CORREO_DESDE = '2026-11-15T23:00:00Z';   // las solicitudes anteriores a esta versión no generan correo de «enviada»
  const correoPermitido = (c) => /@(cormumel|vivirsalud)\.cl$/i.test(String(c || '').trim());
  const TIT_CORREO = { enviada: 'Solicitud recibida', inventario: 'Inventario recibido', procesada: 'Solicitud procesada', cerrada: 'Solicitud cerrada', anulada: 'Solicitud anulada', aceptado: 'Inventario aceptado', reconteo: 'Reconteo pedido' };
  async function correoSolicitud(s, evento, extra) {
    const A = window.SAR_Avisos, f = fs(); if (!A || !A.avisar || !s || publica()) return;
    const id = `aviso-sol-${s.numero}-${evento}${extra && extra.sufijo ? '-' + extra.sufijo : ''}`, ref = f.doc(f.collection(db(), 'Contadores'), id);
    try { const libre = await f.runTransaction(db(), async (tx) => { const d = await tx.get(ref); if (d.exists()) return false; tx.set(ref, { tipo: 'aviso-correo', evento, solicitud: s.numero, estado: 'enviando', creadoEn: new Date().toISOString() }); return true; }); if (!libre) return; } catch (e) { return; }
    const N = s.correlativo || s.numero, cat = catDe(s.categoria), L = (s.lineas || []).filter(l => !l.soloConteo), repo = esRepo(s);
    const quien = `${s.solicitante || 'Sin nombre'}${s.correo ? ' (' + s.correo + ')' : ''}`;
    let intro = '', filas = [], notas = [];
    if (evento === 'enviada' || evento === 'inventario') {
      intro = evento === 'inventario' ? `${quien} envió el inventario de ${s.bodega}. Bodega lo revisa: acepta (se descuenta lo usado) o pide reconteo.` : `${quien} pidió ${cat ? cat.t.toLowerCase() : 'insumos'}${repo ? ' para ' + s.bodega : ''}. Bodega lo revisa y te avisa por aquí cuando esté procesada.`;
      filas = L.map(l => ({ nombre: l.nombre, cantidad: l.cantidad, extra: [l.manual ? 'escrito a mano' : '', num(l.reiterado) > 1 ? 'sigue faltando · ' + num(l.reiterado) + '.º día' : ''].filter(Boolean).join(' · ') }));
      if (s.nota) notas.push('Nota: ' + s.nota);
    } else if (evento === 'procesada' || evento === 'cerrada') {
      intro = evento === 'procesada' ? (repo ? `Bodega preparó tu solicitud: lo entregado va en camino a ${s.bodega}.` : 'Bodega preparó tu solicitud.') : (repo ? `Recibido en ${s.bodega}. La solicitud quedó cerrada.` : 'La solicitud quedó cerrada (entregada).');
      filas = L.map(l => ({ nombre: l.asociado || l.nombre, cantidad: l.estado === 'no_hay' ? 0 : num(l.entregar), extra: l.estado === 'no_hay' ? `no hay stock (pedido ${l.cantidad})` : l.estado === 'parcial' ? `parcial (pedido ${l.cantidad})` : 'completo' }));
      const nh = L.filter(l => l.estado === 'no_hay' || l.estado === 'parcial'); if (nh.length) notas.push(`${nh.length} producto(s) sin stock completo: quedan registrados en la solicitud.`);
    } else if (evento === 'anulada') { intro = `Bodega anuló la solicitud de ${quien}.`; filas = L.map(l => ({ nombre: l.nombre, cantidad: l.cantidad, extra: 'anulado' })); }
    else if (evento === 'aceptado') { intro = `Bodega aceptó el inventario de ${s.bodega}: se descontó lo usado (por lote, el que vence primero).`; filas = ((extra && extra.filas) || []).filter(x => x.usado > 0).map(x => ({ nombre: x.nombre, cantidad: x.usado, extra: `usado · había ${x.alContar}, contado ${x.contado}` })); notas.push((extra && extra.pedidos) ? `Quedan ${extra.pedidos} producto(s) para reponer.` : 'No hay nada que reponer.'); }
    else if (evento === 'reconteo') { intro = `Bodega pidió volver a contar ${((extra && extra.filas) || []).length} producto(s) del inventario de ${s.bodega}. Ábrelo en «Pedir insumos» → Inventario.`; filas = ((extra && extra.filas) || []).map(x => ({ nombre: x.nombre, cantidad: x.contado, extra: `contado · el sistema decía ${x.alContar}` })); }
    const destinos = [...new Set([...(correoPermitido(s.correo) ? [String(s.correo).toLowerCase()] : []), ...A.DESTINOS])];
    await A.avisar({ id, evento: 'solicitud-' + evento, titulo: TIT_CORREO[evento] || 'Solicitud', sujeto: `${N}${cat ? ' · ' + cat.t : ''}`, asunto: `[Visor SAR] ${TIT_CORREO[evento] || 'Solicitud'} · ${N}${s.bodega ? ' · ' + s.bodega : ''}`, intro, filas, notas, destinos }).catch(() => { });
  }
  const ingiriendoAlias = new Set();
  async function ingerirAliasesPendientes(lista) {
    if (!esGestor() || typeof window.registrarAliasCandidato !== 'function') return;
    const f = fs(); if (!f || !f.runTransaction) return;
    for (const s of (lista || [])) {
      if (!s || s._col !== COL || ingiriendoAlias.has(s.numero)) continue;
      const pend = (s.lineas || []).some(l => l && l.aliasComun && !l.aliasContado && !l.manual && !l.soloConteo);
      if (!pend) continue;
      ingiriendoAlias.add(s.numero);
      try {
        const refS = f.doc(f.collection(db(), COL), s.numero);
        let aRegistrar = [];
        await f.runTransaction(db(), async (tx) => {
          const sn = await tx.get(refS); if (!sn.exists()) return;
          const d = sn.data(), ls = Array.isArray(d.lineas) ? d.lineas.map(x => ({ ...x })) : [];
          const lote = [];
          ls.forEach(l => {
            if (l && l.aliasComun && !l.aliasContado && !l.manual && !l.soloConteo) {
              lote.push({ id: l.insumoId || l.asociado || l.nombre, texto: l.aliasComun, oficial: l.asociado || l.nombre });
              l.aliasContado = true;
            }
          });
          if (lote.length) { aRegistrar = lote; tx.update(refS, { lineas: ls }); }
        });
        for (const item of aRegistrar) {
          await window.registrarAliasCandidato(item.id, item.texto, { nombreOficial: item.oficial }).catch(() => { });
        }
      } catch (e) { /* secundario */ }
      finally { setTimeout(() => ingiriendoAlias.delete(s.numero), 30000); }
    }
  }
  function correosLlegados(l) { l.filter(x => x.correlativo && String(x.creadoEn || '') >= CORREO_DESDE).forEach(x => correoSolicitud(x, x.conteo ? 'inventario' : 'enviada')); }
  // ---------------- «Recibido» marcado por la encargada en su teléfono: la sesión de bodega mueve lo que estaba en camino (v21.212) ----------------
  const recibiendo = new Set();
  function recibirMarcados(l) { l.filter(x => x.recibidoSolicitado && x.estado === 'LISTA' && !recibiendo.has(x.numero) && (x.lineas || []).every(movidaL) && !(x.lineas || []).every(recibidaL)).forEach(x => { recibiendo.add(x.numero); recibir(x.numero, x).finally(() => setTimeout(() => recibiendo.delete(x.numero), 60000)); }); }
  // ---------------- aviso en la campana: solicitudes nuevas (solo bodega) ----------------
  if (typeof module === 'undefined' && typeof document.addEventListener === 'function' && !window.SAR_SOLICITUD_PUBLICA) {
    let n = 0; const t = setInterval(() => {
      n++; const u = usuario(); if (!(u && esGestor() && fs() && db()) && n < 90) return; clearInterval(t); if (!(u && esGestor())) return;
      try {
        const f = fs(); f.onSnapshot(f.query(f.collection(db(), COL), f.where('estado', '==', 'NUEVA')), (sn) => {
          const l = []; sn.forEach(d => { if (d.data().tipo === TIPO) l.push({ ...limpiarSol(d.data(), d.id), _col: COL }); }); asignarCorrelativos(l); correosLlegados(l); ingerirAliasesPendientes(l); window.SAR_SolicitudesNuevas = l.sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn)));
          const b = document.getElementById('si-badge'); if (b) { b.textContent = l.length || ''; b.style.display = l.length ? '' : 'none'; }
          if (l.length > (window.__solNuevasAntes || 0) && window.__solNuevasAntes !== undefined) avisar({ titulo: l[0].conteo ? `Inventario por revisar · ${esc(l[0].bodega || '')}` : `Solicitud enviada${l[0].correlativo ? ' · ' + l[0].correlativo : ''}`, texto: `${esc(l[0].solicitante || '')}${l[0].servicio ? ' · ' + esc(l[0].servicio) : ''}: ${(l[0].lineas || []).filter(x => !x.soloConteo).length} producto(s).`, estado: 'enviada', boton: 'Ver solicitud', alTocar: () => { location.hash = 'view-solicitudes-insumos'; } });
          window.__solNuevasAntes = l.length; window.dispatchEvent(new Event('sar-avisos'));
        }, () => { /* sin permiso */ });
        f.onSnapshot(f.query(f.collection(db(), COL), f.where('estado', '==', 'LISTA')), (sn) => { const l = []; sn.forEach(d => { if (d.data().tipo === TIPO) l.push({ ...limpiarSol(d.data(), d.id), _col: COL }); }); recibirMarcados(l); }, () => { /* sin permiso */ });
      } catch (e) { /* sin conexión */ }
    }, 2000);
  }

  function recordarMia(n) { try { const m = JSON.parse(localStorage.getItem('si-mias') || '[]'); m.unshift(n); localStorage.setItem('si-mias', JSON.stringify(m.slice(0, 20))); } catch (e) { /* sin almacenamiento */ } }
  window.SAR_Solicitudes = { _prueba: { procesar, recibir, correoSolicitud, coincide, coincideProducto, buscarEn, limpiarSol, movidaL, recibidaL, inferirDestinosPorDefecto, resolverBodegaSolicitada, planificarTareasCierre, detectarSolicitudesAseoSinIngreso, set solicitudes(v) { solicitudes = v; } }, repintar: () => pintarPide(), recordarMia, misSolicitudes: () => misLista.slice(), limpiarSol, TIPO, COL, abrirPide, abrirBandeja, publicarCatalogo, numeroSolicitud, agregarLinea, cantVisible, fijarCant, fijarUnidad, textoPide, equivUnidad, textoPicking, infoLinea, lotesCandidatos, repartir, estadoLinea, comprometido, filasInforme, parecidos, CAB_INFORME, leerTodas, pintarAuditoria };
  if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_Solicitudes;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : { body: null });
