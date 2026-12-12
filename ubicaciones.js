/* ==========================================================================
   UBICACIONES Y ETIQUETAS (v21.307, DECISIONES 4.344) — Bodegas → «Ubicaciones y etiquetas».
   window.SAR_Ubicaciones = { parseCodigo, planContenedor, planHijos, … , montar(), pdf() }

   · Árbol editable por bodega o zona de uso (p. ej. «Enfermería», tipo uso, sin stock obligatorio):
       Contenedor (Mueble M o Estante E, nombre, n°) → nivel (Repisa R o Cajón C) → Bandeja B → Espacio E.
   · Código estable y automático: ENF-M01, ENF-M01-R2, ENF-M01-C1, ENF-M01-R2-B3, ENF-M01-R2-B3-E1 (E01 = estante).
     Compatible con los códigos antiguos de estantes (BS-A01, BS-A01-2): nunca se pisa un código que ya existe
     (activo o archivado) y la numeración nunca retrocede. Prefijos reservados: BUL, UNI, SAR, PI, MP y los que empiezan
     con número (se confundirían con folios, productos o precintos).
   · Se guarda en Bodegas/{id}/Ubicaciones/{codigo} {codigo, tipo, nombre, padre, ruta, nivelTipo, orden, archivada}.
     Lo que se quita se ARCHIVA (con sus hijos), nunca se borra. Sin colecciones nuevas (regla ya publicada: admin escribe).
   · Etiquetas Zebra 100×60 (jsPDF, todo en negrita ≥ 7 pt, misma estructura que la etiqueta de bulto): ruta legible grande,
     código grande y Code 128 con zona libre de 10 módulos a cada lado. Una, un contenedor con todos sus hijos, o las marcadas.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const ent = (v, max) => Math.max(0, Math.min(max || 1e9, Math.floor(num(v))));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const pad2 = (n) => String(n).padStart(2, '0');
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
  const usuario = () => (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '';
  const ROLES_ADMIN = ['admin', 'administrador', 'global', 'superadmin'];
  const esAdmin = () => ROLES_ADMIN.includes(String((document.body && document.body.dataset && document.body.dataset.userRole) || '').toLowerCase());

  // ---------------- lógica pura ----------------
  const RESERVADOS = ['BUL', 'UNI', 'SAR', 'PI', 'MP'];
  /** Prefijo reservado: folios (BUL, UNI), código SAR, precintos (PI), Mercado Público (MP) o que empiece con número. */
  const prefijoReservado = (p) => { const x = String(p || '').trim().toUpperCase(); return RESERVADOS.includes(x) || /^\d/.test(x); };
  /** Prefijo para el editor: 1 a 4 letras/números, empieza con letra, no reservado. */
  const prefijoValido = (p) => /^[A-Z][A-Z0-9]{0,3}$/.test(String(p || '')) && !prefijoReservado(p);
  /** Sugerencia de prefijo desde el nombre: «Enfermería» → ENF. */
  function sugerirPrefijo(nombre) {
    const t = String(nombre || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/^BODEGA\s+/, '').replace(/[^A-Z0-9 ]/g, '');
    let p = t.replace(/\s+/g, '').slice(0, 3); if (!/^[A-Z]/.test(p) || prefijoReservado(p)) p = ('U' + p).slice(0, 3);
    return p || 'UB';
  }
  const CLASES = {
    mueble: { L: 'M', nom: 'Mueble', nivel: 'contenedor', ancho: 2 },
    estante: { L: 'E', nom: 'Estante', nivel: 'contenedor', ancho: 2 },
    repisa: { L: 'R', nom: 'Repisa', nivel: 'nivel' },
    cajon: { L: 'C', nom: 'Cajón', nivel: 'nivel' },
    puerta: { L: 'P', nom: 'Puerta', nivel: 'puerta', letra: true },   /* 4.346: Puerta A, B… (código P1, P2) */
    estanten: { L: 'S', nom: 'Estante', nivel: 'nivel' },               /* 4.346: estante 1, 2… dentro de un mueble o puerta (código S1) */
    bandeja: { L: 'B', nom: 'Bandeja', nivel: 'bandeja' },
    espacio: { L: 'E', nom: 'Espacio', nivel: 'espacio' }
  };
  /* 4.352: un cajón o gaveta puede dividirse en espacios (ENF-M01-C1-E2) */
  const HIJOS = { contenedor: ['repisa', 'cajon', 'puerta', 'estanten'], puerta: ['estanten', 'repisa', 'cajon', 'bandeja'], nivel: ['bandeja', 'espacio'], bandeja: ['espacio'], espacio: [] };
  const letra = (n) => (n >= 1 && n <= 26 ? String.fromCharCode(64 + n) : String(n));
  /** Código de un nodo: contenedor = PREFIJO-M01; los demás = código del padre + -R2 / -C1 / -B3 / -E1.
   *  4.352 (fórmula del asistente): la repisa con letra lleva -RA, -RB… (`conLetra`). */
  const codigoDe = (base, tipo, n, conLetra) => { const c = CLASES[tipo]; return `${base}-${c.L}${c.ancho ? pad2(n) : (conLetra ? letra(n) : n)}`; };

  /** Lo leído (pistola con o sin guion, con prefijo AIM, cámara, QR con #u/bodega/código) → {codigo, prefijo, bodegaId} o null. */
  function parseCodigo(texto) {
    let t = String(texto == null ? '' : texto).trim().replace(/^\][A-Za-z]\d/, ''), bodegaId = '';
    const mu = /#u\/([^/]+)\/([^/?#\s]+)/.exec(t);
    if (mu) { try { bodegaId = decodeURIComponent(mu[1]); t = decodeURIComponent(mu[2]); } catch (e) { return null; } }
    t = t.toUpperCase().replace(/\s+/g, '');
    if (!t || t.length > 24) return null;
    const fin = (pre, partes) => (prefijoReservado(pre) ? null : { codigo: [pre].concat(partes.filter(Boolean)).join('-'), prefijo: pre, bodegaId });
    let m = /^([A-Z][A-Z0-9]{0,3})-([ME]\d{2})(?:-(P\d{1,2}))?(?:-(R[A-Z]|[RCS]\d{1,2}))?(?:-(B\d{1,2}))?(?:-(E\d{1,2}))?$/.exec(t);   /* 4.346: puerta (P) y estante (S); 4.352: repisa con letra (RB) */
    if (m) return fin(m[1], m.slice(2));
    m = /^([A-Z][A-Z0-9]{0,3})-([A-J]\d{2})(?:-(\d{1,2}))?$/.exec(t);   // antiguos: BS-A01, BS-A01-2
    if (m) return fin(m[1], m.slice(2));
    if (t.includes('-')) return null;
    m = /^([A-Z][A-Z0-9]{0,3}?)([ME]\d{2})(P\d{1,2})?(R[A-Z]|[RCS]\d{1,2})?(B\d{1,2})?(E\d{1,2})?$/.exec(t);   // sin guion (pistola configurada sin «-»)
    if (m) return fin(m[1], m.slice(2));
    m = /^([A-Z][A-Z0-9]{0,3}?)([A-J]\d{2})(\d)?$/.exec(t);
    if (m) return fin(m[1], m.slice(2));
    return null;
  }
  const activa = (u) => u && u.archivada !== true && u.activo !== false;
  const esArbol = (u) => !!u && u.modelo === 'arbol';
  /** Siguiente número libre de ese tipo bajo ese padre: nunca retrocede (cuenta los archivados) y salta códigos ya usados. */
  function siguiente(existentes, padre, tipo, base, conLetra) {
    const usados = new Set((existentes || []).map(u => u.codigo));
    let n = (existentes || []).filter(u => (u.padre || '') === (padre || '') && u.tipo === tipo).reduce((m, u) => Math.max(m, num(u.n)), 0) + 1;
    while (usados.has(codigoDe(base, tipo, n, conLetra))) n++;
    return n;
  }
  function nodo(o) {
    const c = CLASES[o.tipo], nombre = String(o.nombre || '').trim().replace(/\s+/g, ' ').slice(0, 60) || `${c.nom} ${c.letra ? letra(o.n) : o.n}`;
    return { codigo: o.codigo, tipo: o.tipo, nivelTipo: c.nivel, nombre, n: o.n, orden: o.n, padre: o.padre || '', ruta: o.rutaPadre ? `${o.rutaPadre} · ${nombre}` : nombre,
      archivada: false, activo: true, bodegaId: o.bodegaId || '', prefijo: o.prefijo || '', modelo: 'arbol' };
  }
  /** Puro: `cantidad` hijos de `tipo` bajo `padre` (un nodo; null = contenedores de la bodega, base = prefijo). */
  /*  4.352: `palabra` (Puerta, Repisa, Gaveta…) nombra «Palabra N»; la fórmula del asistente (`formula: 2`, heredada del padre) numera las
   *  puertas (Puerta 1, 2) y, si el padre tiene `repisasLetra`, las repisas van con letra (Repisa A, código RA). */
  function planHijos({ padre, tipo, cantidad, existentes, prefijo, bodegaId, nombre, palabra, letras }) {
    if (!CLASES[tipo]) throw new Error('Tipo de ubicación desconocido.');
    if (padre ? !HIJOS[padre.nivelTipo].includes(tipo) : CLASES[tipo].nivel !== 'contenedor') throw new Error(`Un ${padre ? CLASES[padre.tipo].nom.toLowerCase() : 'nivel'} no puede llevar ${CLASES[tipo].nom.toLowerCase()}.`);
    const base = padre ? padre.codigo : prefijo, todos = (existentes || []).slice(), out = [], f2 = !!(padre && padre.formula === 2);
    const conLetra = tipo === 'repisa' && (letras != null ? !!letras : !!(padre && padre.repisasLetra));
    const pal = String(palabra || (f2 ? CLASES[tipo].nom : '')).trim().slice(0, 20);
    for (let k = 0; k < ent(cantidad, 50); k++) {
      const n = siguiente(todos, padre ? padre.codigo : '', tipo, base, conLetra);
      if (conLetra && n > 26) throw new Error('Con letras caben 26 repisas (A a Z) por mueble o puerta.');
      const nom = k === 0 && nombre ? nombre : (pal ? `${pal} ${conLetra ? letra(n) : n}` : '');
      const d = nodo({ tipo, n, codigo: codigoDe(base, tipo, n, conLetra), padre: padre ? padre.codigo : '', rutaPadre: padre ? padre.ruta : '', bodegaId, prefijo, nombre: nom });
      if (f2 || palabra) d.formula = 2;
      todos.push(d); out.push(d);
    }
    return out;
  }
  /* ---------- 4.352 asistente: fórmula de nombres y plan completo ---------- */
  /** Qué puede ser el lugar: tipo guardado (mueble M / estante E) y nombre sugerido. */
  const QUE = {
    bajo: { tipo: 'mueble', nom: 'Mueble bajo', icono: 'ph-door', txt: 'Con puertas abajo, sobre el piso o bajo el mesón' },
    superior: { tipo: 'mueble', nom: 'Mueble superior', icono: 'ph-door-open', txt: 'Aéreo, colgado en la pared, con puertas' },
    estante: { tipo: 'estante', nom: 'Estante', icono: 'ph-rows', txt: 'Abierto, con repisas y bandejas' },
    cajonera: { tipo: 'mueble', nom: 'Cajonera', icono: 'ph-archive', txt: 'Gavetas o cajones que se abren' },
    otro: { tipo: 'mueble', nom: 'Mueble', icono: 'ph-dots-three-outline', txt: 'Carro, vitrina u otro con o sin puertas' }
  };
  /** Fórmula por defecto: puertas, bandejas, gavetas y espacios con número; repisas con letra. Espacios con número (no con letra
   *  minúscula) porque la pistola y el código de barras no distinguen «a» de «A». Las palabras se pueden cambiar; las letras del código no. */
  const FORMULA = { puerta: 'Puerta', repisa: 'Repisa', bandeja: 'Bandeja', gaveta: 'Gaveta', cajon: 'Cajón', espacio: 'Espacio', repisaLetra: true };
  const formulaDe = (f) => { const o = { ...FORMULA, ...(f || {}) }; Object.keys(FORMULA).forEach(k => { if (k !== 'repisaLetra') o[k] = String(o[k] || FORMULA[k]).trim().replace(/\s+/g, ' ').slice(0, 20) || FORMULA[k]; }); o.repisaLetra = o.repisaLetra !== false; return o; };
  /** Nombre sugerido del lugar: «Mueble bajo 2» si ya hay un «Mueble bajo 1» en la bodega. */
  function nombreSugerido(clase, existentes) {
    const base = (QUE[clase] || QUE.otro).nom, re = new RegExp('(?:^|· )' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' (\\d+)$', 'i');
    const n = (existentes || []).filter(u => !u.padre).reduce((m, u) => { const x = re.exec(String(u.nombre || '')); return x ? Math.max(m, num(x[1])) : m; }, 0) + 1;
    return `${base} ${n}`;
  }
  /** Puro: todo lo que crea el asistente (contenedor primero, en orden de recorrido). o = {prefijo, bodegaId, existentes, clase, nombre,
   *  puertas, iguales, interiores:[{repisas, cajones, bandejas, espacios, divisiones}], niveles, bandejas, espacios, gavetas, divisiones, formula}. */
  function planAsistente(o) {
    if (!prefijoValido(o.prefijo)) throw new Error('Prefijo no válido o reservado.');
    const q = QUE[o.clase] || QUE.otro, F = formulaDe(o.formula), todos = (o.existentes || []).slice(), out = [];
    const suma = (l) => { l.forEach(x => { todos.push(x); out.push(x); }); return l; };
    const hijos = (padre, tipo, cantidad, palabra, letras) => suma(planHijos({ padre, tipo, cantidad: ent(cantidad, 30), existentes: todos, prefijo: o.prefijo, bodegaId: o.bodegaId, palabra, letras }));
    const nombre = String(o.nombre || '').trim().replace(/\s+/g, ' ').slice(0, 60) || nombreSugerido(o.clase, o.existentes);
    const [c] = suma(planHijos({ padre: null, tipo: q.tipo, cantidad: 1, existentes: todos, prefijo: o.prefijo, bodegaId: o.bodegaId, nombre }));
    c.formula = 2; c.clase = QUE[o.clase] ? o.clase : 'otro';
    const interior = (padre, d) => {
      const x = d || {}; if (ent(x.repisas, 26)) padre.repisasLetra = F.repisaLetra;
      const rep = hijos(padre, 'repisa', ent(x.repisas, 26), F.repisa, F.repisaLetra), caj = hijos(padre, 'cajon', x.cajones, F.cajon);
      rep.forEach(r => hijos(r, 'bandeja', x.bandejas, F.bandeja).forEach(b => hijos(b, 'espacio', x.espacios, F.espacio)));
      caj.forEach(k => hijos(k, 'espacio', x.divisiones, F.espacio));
    };
    const ints = Array.isArray(o.interiores) && o.interiores.length ? o.interiores : [{}];
    if (c.clase === 'estante') interior(c, { repisas: o.niveles, bandejas: o.bandejas, espacios: o.espacios });
    else if (c.clase === 'cajonera') hijos(c, 'cajon', o.gavetas, F.gaveta).forEach(g => hijos(g, 'espacio', o.divisiones, F.espacio));
    else {
      const ps = hijos(c, 'puerta', ent(o.puertas, 8), F.puerta);
      if (!ps.length) interior(c, ints[0]); else ps.forEach((p, i) => interior(p, o.iguales === false ? (ints[i] || ints[0]) : ints[0]));
    }
    if (out.length > 400) throw new Error(`Son ${out.length} ubicaciones de una vez (máximo 400): baja repisas, bandejas o espacios.`);
    return out;
  }
  /** Puro: un contenedor completo: repisas y cajones, bandejas por nivel y espacios por bandeja (0 = ninguno). */
  function planContenedor({ prefijo, bodegaId, tipo, nombre, repisas, cajones, bandejas, espacios, existentes }) {
    if (!prefijoValido(prefijo)) throw new Error('Prefijo no válido o reservado.');
    const todos = (existentes || []).slice(), out = [], suma = (l) => { l.forEach(x => { todos.push(x); out.push(x); }); return l; };
    const [c] = suma(planHijos({ padre: null, tipo: tipo === 'estante' ? 'estante' : 'mueble', cantidad: 1, existentes: todos, prefijo, bodegaId, nombre }));
    const niveles = suma(planHijos({ padre: c, tipo: 'repisa', cantidad: ent(repisas, 30), existentes: todos, prefijo, bodegaId }))
      .concat(suma(planHijos({ padre: c, tipo: 'cajon', cantidad: ent(cajones, 30), existentes: todos, prefijo, bodegaId })));
    niveles.forEach(nv => suma(planHijos({ padre: nv, tipo: 'bandeja', cantidad: ent(bandejas, 30), existentes: todos, prefijo, bodegaId }))
      .forEach(b => suma(planHijos({ padre: b, tipo: 'espacio', cantidad: ent(espacios, 30), existentes: todos, prefijo, bodegaId }))));
    if (out.length > 400) throw new Error('Son más de 400 ubicaciones de una vez: crea menos niveles o bandejas.');
    return out;
  }
  /** Puro: el nodo y todos sus descendientes (por código). */
  function descendientes(todos, codigo) {
    const out = [], pila = [codigo];
    while (pila.length) { const c = pila.pop(); (todos || []).forEach(u => { if (u.padre === c) { out.push(u); pila.push(u.codigo); } }); }
    return out;
  }
  /** Puro: renombrar → [{codigo, nombre?, ruta}] del nodo y de sus descendientes (la ruta legible cambia con el nombre). */
  function renombrar(todos, codigo, nombreNuevo) {
    const mapa = new Map((todos || []).map(u => [u.codigo, { ...u }])), raiz = mapa.get(codigo); if (!raiz) throw new Error('No existe ' + codigo);
    raiz.nombre = String(nombreNuevo || '').trim().replace(/\s+/g, ' ').slice(0, 60) || `${CLASES[raiz.tipo].nom} ${raiz.n}`;
    const padre = mapa.get(raiz.padre); raiz.ruta = padre ? `${padre.ruta} · ${raiz.nombre}` : raiz.nombre;
    const out = [{ codigo, nombre: raiz.nombre, ruta: raiz.ruta }];
    descendientes(todos, codigo).forEach(u0 => { const u = mapa.get(u0.codigo), p = mapa.get(u.padre); u.ruta = `${p.ruta} · ${u.nombre}`; out.push({ codigo: u.codigo, ruta: u.ruta }); });
    return out;
  }
  /** Puro: qué se archiva al quitar (el nodo y sus descendientes activos). */
  const aArchivar = (todos, codigo) => [codigo].concat(descendientes(todos, codigo).filter(activa).map(u => u.codigo));
  const ORD_T = { mueble: 0, estante: 1, puerta: -1, repisa: 0, estanten: 1, cajon: 2, bandeja: 0, espacio: 0 };
  const ordenar = (l) => l.slice().sort((a, b) => (ORD_T[a.tipo] - ORD_T[b.tipo]) || (num(a.n) - num(b.n)));
  /** Puro: árbol de lo activo [{...nodo, hijos:[…]}]. */
  function arbol(todos) {
    const act = (todos || []).filter(u => esArbol(u) && activa(u)), por = new Map();
    act.forEach(u => { const k = u.padre || ''; if (!por.has(k)) por.set(k, []); por.get(k).push(u); });
    const armar = (k) => ordenar(por.get(k) || []).map(u => ({ ...u, hijos: armar(u.codigo) }));
    return armar('');
  }
  /** Ruta legible completa para la etiqueta y la pantalla Ubicar: «Enfermería · Mueble 1 · Repisa 2 · Bandeja 3». */
  const rutaLegible = (bodegaNombre, u) => [String(bodegaNombre || '').trim(), String((u && (u.ruta || u.codigo)) || '').trim()].filter(Boolean).join(' · ');

  // ---------------- datos ----------------
  async function cargar(bodegaId) {
    const f = fs(), sn = await f.getDocs(f.collection(db(), 'Bodegas', bodegaId, 'Ubicaciones')), out = [];
    sn.forEach(d => out.push({ id: d.id, ...d.data(), codigo: d.data().codigo || d.id }));
    return out;
  }
  /** Escribe varios documentos de ubicación en una sola confirmación (transacción: hasta 500 escrituras). */
  async function escribir(bodegaId, cambios) {
    const f = fs(), D = db(), col = f.collection(D, 'Bodegas', bodegaId, 'Ubicaciones');
    for (let i = 0; i < cambios.length; i += 450) {
      const tramo = cambios.slice(i, i + 450);
      await f.runTransaction(D, async (tx) => { tramo.forEach(([codigo, datos, merge]) => tx.set(f.doc(col, codigo), datos, merge ? { merge: true } : undefined)); });
    }
  }
  async function crear(bodegaId, plan) {
    const ahora = new Date().toISOString(), por = usuario();
    await escribir(bodegaId, plan.map(u => [u.codigo, { ...u, bodegaId, creadoEn: ahora, creadoPor: por }]));
    return plan.length;
  }
  async function archivar(bodegaId, todos, codigo) {
    const lista = aArchivar(todos, codigo), ahora = new Date().toISOString(), por = usuario();
    await escribir(bodegaId, lista.map(c => [c, { archivada: true, activo: false, archivadaEn: ahora, archivadaPor: por }, true]));
    return lista;
  }
  async function guardarNombre(bodegaId, todos, codigo, nombre) {
    const cambios = renombrar(todos, codigo, nombre), ahora = new Date().toISOString();
    await escribir(bodegaId, cambios.map(c => [c.codigo, { ...c, actualizadoEn: ahora }, true]));
    return cambios;
  }
  /** Zona de uso «Enfermería» (tipo uso, sin stock obligatorio). Si ya existe una bodega con ese nombre, la devuelve. */
  async function asegurarEnfermeria() {
    const f = fs(), D = db(), sn = await f.getDocs(f.collection(D, 'Bodegas')); let ya = null;
    sn.forEach(d => { if (!ya && norm(d.data().name) === 'enfermeria') ya = { id: d.id, ...d.data() }; });
    if (ya) return ya;
    const datos = { name: 'Enfermería', type: 'uso', tipoZona: 'uso', stockObligatorio: false, isActive: true, usaEstantes: true, prefijo: 'ENF', managerName: 'Enfermería', managerId: 'enfermeria', createdAt: f.serverTimestamp(), creadaPor: usuario() };
    await f.setDoc(f.doc(f.collection(D, 'Bodegas'), 'zona-enfermeria'), datos);
    return { id: 'zona-enfermeria', ...datos };
  }

  /** Puro (4.346): prefijo libre para una zona nueva: sugerido por el nombre y, si ya lo usa otra bodega, iniciales o un número. */
  function prefijoLibre(nombre, usados) {
    const u = new Set((usados || []).map(x => String(x || '').toUpperCase())), base = sugerirPrefijo(nombre);
    const ini = String(nombre || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(/\s+/).filter(w => w.length > 2).map(w => w[0]).join('').slice(0, 4);
    const cands = [base, ini].concat([2, 3, 4, 5, 6, 7, 8, 9].map(n => base.slice(0, 3) + n));
    return cands.find(p => prefijoValido(p) && !u.has(p)) || base;
  }
  /** Zona de uso con nombre libre (4.346): «Estación de enfermería», «Sala de procedimientos»… Es una bodega de tipo uso con su propio
   *  stock; `abasteceId` = bodega que la repone (por defecto la Bodega Transitoria). Si ya existe una con ese nombre, la devuelve. */
  async function crearZona(nombre, opc) {
    const n = String(nombre || '').trim().replace(/\s+/g, ' ').slice(0, 60); if (n.length < 3) throw new Error('Escribe el nombre de la zona (3 letras o más).');
    const f = fs(), D = db(), sn = await f.getDocs(f.collection(D, 'Bodegas')), todas = []; let ya = null;
    sn.forEach(d => { const x = { id: d.id, ...d.data() }; todas.push(x); if (!ya && norm(x.name) === norm(n)) ya = x; });
    if (ya) return ya;
    const o = opc || {}, ab = todas.find(b => b.id === o.abasteceId) || todas.find(b => /transitoria/.test(norm(b.name))) || todas.find(b => norm(b.name) === 'bodega central') || null;
    const id = 'zona-' + (norm(n).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'uso');
    const datos = { name: n, type: 'uso', tipoZona: 'uso', stockObligatorio: false, isActive: true, usaEstantes: true, prefijo: prefijoLibre(n, todas.map(b => b.prefijo)), managerName: n, managerId: id,
      ...(ab ? { abasteceId: ab.id, abasteceNombre: String(ab.name || '') } : {}), createdAt: f.serverTimestamp(), creadaPor: usuario() };
    await f.setDoc(f.doc(f.collection(D, 'Bodegas'), id), datos);
    return { id, ...datos };
  }

  // ---------------- etiqueta Zebra 100×60 ----------------
  const PUNTO = 25.4 / 203;   // un punto de la Zebra ZD230 (203 dpi)
  /** Puro: módulo y posición del Code 128 para que quepa con 10 módulos libres a cada lado en `ancho` mm (bordes en puntos de la impresora). */
  function medidasBarras(modulos, ancho, margen) {
    /* la zona libre es papel en blanco hasta el borde: se usa casi todo el ancho (98 mm, 1 mm de borde) */
    const A = ancho || 98, M = margen == null ? 1 : margen;
    const med = (pts) => { const mod = pts * PUNTO, w = modulos * mod, x0 = M + Math.ceil(((A - w) / 2) / PUNTO) * PUNTO; return { mod, puntos: pts, x0, ancho: w, libreIzq: (x0 - M) / mod, libreDer: (M + A - x0 - w) / mod }; };
    let pts = Math.max(1, Math.min(5, Math.floor(A / (modulos + 20) / PUNTO))), r = med(pts);
    while (pts > 1 && (r.libreIzq < 10 || r.libreDer < 10)) r = med(--pts);
    return r;
  }
  /** Una etiqueta por ubicación: {codigo, ruta (legible completa), tipoTxt}. lista ya ordenada. */
  function etiquetas(bodegaNombre, nodos) {
    return (nodos || []).map(u => ({ codigo: u.codigo, ruta: rutaLegible(bodegaNombre, u), tipoTxt: `${(CLASES[u.tipo] ? CLASES[u.tipo].nom : 'Ubicación').toUpperCase()}${u.n ? ' ' + u.n : ''}`, bodega: String(bodegaNombre || '') }));
  }
  let logoPNG = null;
  function cargarLogo() {
    if (logoPNG || typeof Image === 'undefined') return Promise.resolve(logoPNG);
    return new Promise(ok => { const im = new Image(); im.onload = () => { try { const c = document.createElement('canvas'); c.width = 560; c.height = 175; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); logoPNG = { d: c.toDataURL('image/jpeg', 0.92), r: 640 / 200 }; ok(logoPNG); } catch (e) { ok(null); } }; im.onerror = () => ok(null); im.src = 'assets/logo/horizontal.svg'; });
  }
  /** PDF de etiquetas 100×60 (una por página). Misma plantilla que la etiqueta de bulto: logo, línea, texto grande y barras abajo. */
  async function pdf(lista, nombreArchivo, opc) {
    const J = window.jspdf && window.jspdf.jsPDF, P = window.SAR_Precintos;
    if (!J) throw new Error('La librería de PDF aún no carga; intenta de nuevo en unos segundos.');
    if (!P || !P.barrasB) throw new Error('El generador de código de barras aún no carga.');
    if (!lista || !lista.length) throw new Error('No hay etiquetas que imprimir.');
    const logo = await cargarLogo().catch(() => null), d = new J({ orientation: 'landscape', unit: 'mm', format: [100, 60] });
    lista.forEach((e, k) => {
      if (k) d.addPage([100, 60], 'landscape');
      d.setTextColor(0); d.setDrawColor(0); d.setFillColor(0);
      if (logo) d.addImage(logo.d, 'JPEG', 3, 2.2, 18, 18 / logo.r, 'logo', 'FAST');
      d.setFont('helvetica', 'bold'); d.setFontSize(7); d.text('UBICACIÓN', 97, 4.4, { align: 'right' });
      d.setFontSize(13); d.text(e.tipoTxt, 97, 9.4, { align: 'right' });
      d.setLineWidth(0.35); d.line(3, 11, 97, 11);
      // ruta legible grande (hasta 3 líneas)
      const rt = String(e.ruta || '').toUpperCase(); let tam = 15; d.setFontSize(tam); let lin = d.splitTextToSize(rt, 94);
      if (lin.length > 2) { tam = 12; d.setFontSize(tam); lin = d.splitTextToSize(rt, 94); if (lin.length > 3) { lin = lin.slice(0, 3); lin[2] = lin[2].replace(/\s*\S*$/, '') + '…'; } }
      d.text(lin, 3, 17.5);
      // código grande
      d.setFontSize(20); d.text(e.codigo, 3, 37.2);
      // Code 128 (juego B, con guion): módulo entero de la impresora y 10 módulos libres a cada lado
      const a = P.barrasB(e.codigo), tot = a.reduce((s, w) => s + w, 0), m = medidasBarras(tot); let x = m.x0;
      a.forEach((w, i) => { if (i % 2 === 0) d.rect(x, 40.2, w * m.mod, 12.5, 'F'); x += w * m.mod; });
      d.setFontSize(8); d.text(e.codigo, 50, 57.4, { align: 'center' });
    });
    const blob = d.output('blob'); if (opc && opc.soloBlob) return { blob, doc: d };
    const nom = nombreArchivo || ('ubicaciones-' + lista[0].codigo + (lista.length > 1 ? '_' + lista.length : '') + '.pdf');
    try { const url = URL.createObjectURL(blob), w = window.open(url, '_blank'); if (!w) d.save(nom); setTimeout(() => URL.revokeObjectURL(url), 120000); } catch (e) { d.save(nom); }
    return { paginas: lista.length, bytes: blob.size };
  }
  /** Vista previa en pantalla (misma disposición que el PDF). */
  function previaHTML(e) {
    const P = window.SAR_Precintos, a = P && P.barrasB ? P.barrasB(e.codigo) : [], tot = a.reduce((x, y) => x + y, 0); let x = 10, r = '';
    a.forEach((w, i) => { if (i % 2 === 0) r += `<rect x="${Number(x)}" y="0" width="${Number(w)}" height="40"/>`; x += w; });   // 10 módulos libres a cada lado
    const svg = tot ? `<svg viewBox="0 0 ${Number(tot + 20)} 40" preserveAspectRatio="none" aria-hidden="true"><g fill="#000">${r}</g></svg>` : '';
    return `<div class="ubi-etq" role="img" aria-label="Etiqueta ${esc(e.codigo)}"><div class="ubi-etq__cab"><img src="assets/logo/horizontal.svg" alt="" class="ubi-etq__logo"><span class="ubi-etq__tipo"><small>UBICACIÓN</small><b>${esc(e.tipoTxt)}</b></span></div>
      <div class="ubi-etq__ruta">${esc(String(e.ruta).toUpperCase())}</div><div class="ubi-etq__cod">${esc(e.codigo)}</div><div class="ubi-etq__bar">${svg}</div><div class="ubi-etq__pie">${esc(e.codigo)}</div></div>`;   // guardian-ok: barrasSVG solo dibuja rectángulos y escapa el texto
  }

  // ---------------- pantalla (Bodegas → Ubicaciones y etiquetas) ----------------
  const est = { bodegas: [], bodegaId: '', nodos: [], sel: new Set(), cargando: false };
  const raiz = () => document.getElementById('ubi-root');
  const bodegaActual = () => est.bodegas.find(b => b.id === est.bodegaId) || null;
  const nombreBod = (b) => String((b && (b.name || b.nombre)) || '').trim();
  async function cargarBodegas() {
    const f = fs(), sn = await f.getDocs(f.collection(db(), 'Bodegas')), l = [];
    sn.forEach(d => { const x = d.data(); if (x.isActive !== false && nombreBod(x)) l.push({ id: d.id, ...x }); });
    est.bodegas = l.sort((a, b) => nombreBod(a).localeCompare(nombreBod(b), 'es'));
    if (!est.bodegas.some(b => b.id === est.bodegaId)) { const enf = est.bodegas.find(b => norm(b.name) === 'enfermeria'); est.bodegaId = (enf || est.bodegas[0] || {}).id || ''; }
  }
  async function recargar() { est.nodos = est.bodegaId ? await cargar(est.bodegaId) : []; est.sel.forEach(c => { if (!est.nodos.some(u => u.codigo === c && activa(u))) est.sel.delete(c); }); }
  function filaHTML(u, admin) {
    const c = CLASES[u.tipo], hijos = HIJOS[u.nivelTipo] || [];
    const sumar = admin && hijos.length ? `<span class="ubi-add"><input type="number" class="form-control ubi-num" min="1" max="30" value="1" aria-label="Cuántos agregar" data-num="${esc(u.codigo)}">${hijos.length > 1 ? `<select class="form-control ubi-sel-t" data-tipo="${esc(u.codigo)}" aria-label="Qué agregar">${hijos.map(h => `<option value="${h}">${esc(CLASES[h].nom)}</option>`).join('')}</select>` : ''}<button type="button" class="btn btn-outline btn-sm" data-agregar="${esc(u.codigo)}" data-hijo="${hijos[0]}"><i class="ph-bold ph-plus" aria-hidden="true"></i> ${hijos.length > 1 ? 'Agregar' : esc(CLASES[hijos[0]].nom === 'Bandeja' ? 'Bandejas' : 'Espacios')}</button></span>` : '';
    return `<div class="ubi-fila ubi-fila--${esc(u.nivelTipo)}">
      <label class="ubi-chk"><input type="checkbox" data-sel="${esc(u.codigo)}"${est.sel.has(u.codigo) ? ' checked' : ''} aria-label="Marcar ${esc(u.codigo)}"></label>
      <code class="ubi-cod">${esc(u.codigo)}</code>
      ${admin ? `<input type="text" class="form-control ubi-nom" maxlength="60" value="${esc(u.nombre)}" data-ren="${esc(u.codigo)}" aria-label="Nombre de ${esc(u.codigo)}" title="${esc(c ? c.nom : '')}">` : `<span class="ubi-nom-t">${esc(u.nombre)}</span>`}
      <span class="ubi-acc">${sumar}<button type="button" class="btn btn-outline btn-sm" data-etq="${esc(u.codigo)}" title="${u.nivelTipo === 'contenedor' ? 'Etiquetas de todo el ' + esc(c.nom.toLowerCase()) : 'Etiqueta de esta ubicación'}"><i class="ph-bold ph-printer" aria-hidden="true"></i><span>${u.nivelTipo === 'contenedor' ? 'Etiquetas' : 'Etiqueta'}</span></button>${admin ? `<button type="button" class="btn btn-outline btn-sm ubi-quitar" data-quitar="${esc(u.codigo)}" aria-label="Quitar ${esc(u.codigo)}"><i class="ph-bold ph-archive" aria-hidden="true"></i></button>` : ''}</span>
    </div>`;
  }
  function ramaHTML(n, admin) { return `<div class="ubi-rama ubi-rama--${esc(n.nivelTipo)}">${filaHTML(n, admin)}${n.hijos.length ? `<div class="ubi-hijos">${n.hijos.map(h => ramaHTML(h, admin)).join('')}</div>` : ''}</div>`; }
  function pintar() {
    const el = raiz(); if (!el) return; const admin = esAdmin(), b = bodegaActual(), tree = arbol(est.nodos), pre = String((b && b.prefijo) || '').toUpperCase();
    const hayEnf = est.bodegas.some(x => norm(x.name) === 'enfermeria'), activos = est.nodos.filter(u => esArbol(u) && activa(u)).length, arch = est.nodos.filter(u => esArbol(u) && !activa(u)).length;
    el.innerHTML = `<div class="erp-card ubi-card">
      <div class="ubi-cab"><div><h3><i class="ph-bold ph-map-pin-area" aria-hidden="true"></i> Ubicaciones y etiquetas</h3><p class="act-hint">Muebles y estantes con sus repisas, cajones, bandejas y espacios. Cada uno tiene un código fijo y su etiqueta para la pistola; después usa <a href="#view-ubicar">Ubicar</a> para dejar productos en ellos.</p></div></div>
      <div class="ubi-barra"><label class="ubi-lab">Bodega o zona<select id="ubi-bod" class="form-control">${est.bodegas.map(x => `<option value="${esc(x.id)}"${x.id === est.bodegaId ? ' selected' : ''}>${esc(nombreBod(x))}${x.prefijo ? ' · ' + esc(x.prefijo) : ''}</option>`).join('')}</select></label>
        ${admin && !hayEnf ? '<button type="button" class="btn btn-outline" id="ubi-enf"><i class="ph-bold ph-first-aid-kit" aria-hidden="true"></i> Crear zona Enfermería</button>' : ''}</div>
      ${admin ? `<form class="ubi-zona" id="ubi-zona" autocomplete="off"><strong>Nueva zona de uso</strong><small>Cualquier lugar fuera de las bodegas (estación de enfermería, sala de procedimientos…): tiene su propio stock, se cuenta y se repone.</small>
        <label class="ubi-lab">Nombre<input class="form-control" name="nombre" maxlength="60" placeholder="Estación de enfermería" required></label>
        <label class="ubi-lab">La repone<select class="form-control" name="abastece">${est.bodegas.filter(x => x.type !== 'uso').map(x => `<option value="${esc(x.id)}"${/transitoria/.test(norm(x.name)) ? ' selected' : ''}>${esc(nombreBod(x))}</option>`).join('')}</select></label>
        <button type="submit" class="btn btn-primary"><i class="ph-bold ph-plus" aria-hidden="true"></i> Crear zona</button></form>` : ''}
      ${!b ? '<p class="ubi-vacio">No hay bodegas activas.</p>' : `
      ${!prefijoValido(pre) ? `<div class="ubi-pre">${admin ? `<label class="ubi-lab">Prefijo de los códigos<input type="text" id="ubi-prefijo" class="form-control" maxlength="4" value="${esc(prefijoValido(pre) ? pre : sugerirPrefijo(nombreBod(b)))}"></label><button type="button" class="btn btn-primary" id="ubi-pre-ok">Guardar prefijo</button><small>1 a 4 letras o números, empieza con letra. No se usan BUL, UNI, SAR, PI ni MP.</small>` : '<p class="ubi-vacio">Esta bodega aún no tiene prefijo de códigos. Pídeselo a un administrador.</p>'}</div>` : ''}
      ${admin && prefijoValido(pre) ? `<form class="ubi-nuevo" id="ubi-nuevo" autocomplete="off"><strong>Agregar</strong>
        <label class="ubi-lab">Tipo<select class="form-control" name="tipo"><option value="mueble">Mueble</option><option value="estante">Estante</option></select></label>
        <label class="ubi-lab">Nombre<input class="form-control" name="nombre" maxlength="60" placeholder="Opcional (Mueble 1)"></label>
        <label class="ubi-lab">Repisas<input class="form-control" type="number" name="repisas" min="0" max="30" value="3"></label>
        <label class="ubi-lab">Cajones<input class="form-control" type="number" name="cajones" min="0" max="30" value="0"></label>
        <label class="ubi-lab">Bandejas por nivel<input class="form-control" type="number" name="bandejas" min="0" max="30" value="0"></label>
        <label class="ubi-lab">Espacios por bandeja<input class="form-control" type="number" name="espacios" min="0" max="30" value="0"></label>
        <button type="submit" class="btn btn-primary"><i class="ph-bold ph-plus" aria-hidden="true"></i> Crear</button><small id="ubi-prev" class="ubi-prev"></small></form>` : ''}
      <div class="ubi-herr"><span>${Number(activos)} ubicacion${activos === 1 ? '' : 'es'}${arch ? ` · ${Number(arch)} archivada${arch === 1 ? '' : 's'}` : ''}</span>
        <button type="button" class="btn btn-outline btn-sm" id="ubi-etq-sel"${est.sel.size ? '' : ' disabled'}><i class="ph-bold ph-printer" aria-hidden="true"></i> Etiquetas marcadas (${est.sel.size})</button></div>
      <div class="ubi-arbol">${tree.length ? tree.map(n => ramaHTML(n, admin)).join('') : `<p class="ubi-vacio">${prefijoValido(pre) ? 'Aún no hay muebles ni estantes en esta bodega.' : ''}</p>`}</div>`}
    </div>`;
    const prev = el.querySelector('#ubi-prev'), form = el.querySelector('#ubi-nuevo');
    if (form && prev) { const upd = () => { try { const p = planDesdeForm(form); prev.textContent = `Se crearán ${p.length} ubicaciones: ${p[0].codigo}${p.length > 1 ? ' … ' + p[p.length - 1].codigo : ''}`; } catch (e) { prev.textContent = e.message; } }; form.addEventListener('input', upd); upd(); }
  }
  function planDesdeForm(form) {
    const b = bodegaActual(), v = (n) => form.elements[n].value;
    return planContenedor({ prefijo: String(b.prefijo || '').toUpperCase(), bodegaId: b.id, tipo: v('tipo'), nombre: v('nombre'), repisas: v('repisas'), cajones: v('cajones'), bandejas: v('bandejas'), espacios: v('espacios'), existentes: est.nodos });
  }
  async function previsualizar(nodos) {
    const b = bodegaActual(), lista = etiquetas(nombreBod(b), nodos); if (!lista.length) { toast('Sin etiquetas', 'Marca al menos una ubicación.', 'warning'); return; }
    const ov = document.createElement('div'); ov.className = 'lc-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Vista previa de etiquetas');
    ov.innerHTML = `<div class="lc-c ubi-prevc"><div class="lc-cab"><h3>Vista previa · ${lista.length} etiqueta${lista.length === 1 ? '' : 's'} 100×60</h3><button type="button" class="lc-x" aria-label="Cerrar">×</button></div>
      <div class="ubi-prevlista">${lista.slice(0, 60).map(previaHTML).join('')}</div><!-- guardian-ok: previaHTML escapa cada dato -->${lista.length > 60 ? `<p class="act-hint">Se muestran 60 de ${Number(lista.length)}; el PDF lleva todas.</p>` : ''}
      <div class="lc-ops lc-ops--fila"><button type="button" class="btn btn-outline" data-x="cerrar">Cerrar</button><button type="button" class="btn btn-primary" data-x="pdf"><i class="ph-bold ph-printer" aria-hidden="true"></i> Imprimir (PDF Zebra 100×60)</button></div></div>`;   // guardian-ok: previaHTML escapa cada dato
    document.body.appendChild(ov);
    ov.addEventListener('click', async (e) => {
      if (e.target === ov || e.target.closest('.lc-x') || e.target.closest('[data-x="cerrar"]')) { ov.remove(); return; }
      const bt = e.target.closest('[data-x="pdf"]'); if (!bt) return; bt.disabled = true;
      try { await pdf(lista); } catch (er) { toast('No se generó el PDF', er.message || String(er), 'error'); } finally { bt.disabled = false; }
    });
  }
  const conProgreso = async (titulo, fn) => { const P = window.SAR_Progreso, pr = P && P.iniciar ? P.iniciar(titulo, [titulo]) : null; try { const r = await fn(); if (pr) pr.listo(typeof r === 'string' ? r : 'Listo'); return r; } catch (e) { if (pr) pr.error(); toast('No se guardó', (e && e.message) || String(e), 'error'); return null; } };
  const confirmar = async (o) => (window.SAR_Progreso && window.SAR_Progreso.confirmar ? window.SAR_Progreso.confirmar(o) : window.confirm(o.titulo));
  function enlazar(el) {
    if (el.dataset.ubiOk) return; el.dataset.ubiOk = '1';
    el.addEventListener('change', async (e) => {
      const t = e.target;
      if (t.id === 'ubi-bod') { est.bodegaId = t.value; est.sel.clear(); await recargar().catch(() => { est.nodos = []; }); pintar(); return; }
      if (t.dataset.sel) { if (t.checked) est.sel.add(t.dataset.sel); else est.sel.delete(t.dataset.sel); const bt = el.querySelector('#ubi-etq-sel'); if (bt) { bt.disabled = !est.sel.size; bt.innerHTML = `<i class="ph-bold ph-printer" aria-hidden="true"></i> Etiquetas marcadas (${est.sel.size})`; } return; }
      if (t.dataset.ren) {
        const u = est.nodos.find(x => x.codigo === t.dataset.ren); if (!u || t.value.trim() === u.nombre) return;
        const r = await conProgreso('Guardando el nombre…', async () => { await guardarNombre(est.bodegaId, est.nodos, u.codigo, t.value); return `${u.codigo}: «${t.value.trim()}»`; });
        if (r) { await recargar(); pintar(); }
      }
    });
    el.addEventListener('submit', async (e) => {
      if (e.target.id === 'ubi-zona') { e.preventDefault(); const fz = e.target, nom = fz.elements.nombre.value, abId = fz.elements.abastece ? fz.elements.abastece.value : '';
        const r = await conProgreso('Creando la zona…', async () => { const b = await crearZona(nom, { abasteceId: abId }); est.bodegaId = b.id; return `${b.name} lista (prefijo ${b.prefijo})`; }); if (r) { await cargarBodegas(); await recargar(); pintar(); } return; }
      if (e.target.id !== 'ubi-nuevo') return; e.preventDefault();
      await recargar(); let plan; try { plan = planDesdeForm(e.target); } catch (er) { toast('Revisa los datos', er.message, 'warning'); return; }
      const r = await conProgreso('Creando ubicaciones…', async () => { await crear(est.bodegaId, plan); return `${plan[0].nombre} (${plan[0].codigo}): ${plan.length} ubicaciones`; });
      if (r) { plan.forEach(u => est.sel.add(u.codigo)); await recargar(); pintar(); }
    });
    el.addEventListener('click', async (e) => {
      const q = (s) => e.target.closest(s);
      if (q('#ubi-enf')) { const r = await conProgreso('Creando la zona Enfermería…', async () => { const b = await asegurarEnfermeria(); est.bodegaId = b.id; return 'Zona Enfermería lista (prefijo ENF)'; }); if (r) { await cargarBodegas(); await recargar(); pintar(); } return; }
      if (q('#ubi-pre-ok')) {
        const p = String((el.querySelector('#ubi-prefijo') || {}).value || '').trim().toUpperCase();
        if (!prefijoValido(p)) { toast('Prefijo no válido', prefijoReservado(p) ? `«${p}» está reservado (BUL, UNI, SAR, PI, MP o empieza con número).` : 'Usa de 1 a 4 letras o números, empezando con letra.', 'warning'); return; }
        if (est.bodegas.some(x => x.id !== est.bodegaId && String(x.prefijo || '').toUpperCase() === p)) { toast('Prefijo repetido', `Otra bodega ya usa «${p}».`, 'warning'); return; }
        const r = await conProgreso('Guardando el prefijo…', async () => { await fs().setDoc(fs().doc(fs().collection(db(), 'Bodegas'), est.bodegaId), { prefijo: p, usaEstantes: true }, { merge: true }); return 'Prefijo ' + p; });
        if (r) { await cargarBodegas(); pintar(); } return;
      }
      const ag = q('[data-agregar]');
      if (ag) {
        const cod = ag.dataset.agregar, padre = est.nodos.find(u => u.codigo === cod); if (!padre) return;
        const n = ent((el.querySelector(`[data-num="${CSS.escape(cod)}"]`) || {}).value || 1, 30) || 1, sel = el.querySelector(`[data-tipo="${CSS.escape(cod)}"]`), tipo = sel ? sel.value : ag.dataset.hijo;
        await recargar(); const pa = est.nodos.find(u => u.codigo === cod);
        let plan; try { plan = planHijos({ padre: pa, tipo, cantidad: n, existentes: est.nodos, prefijo: pa.prefijo, bodegaId: est.bodegaId }); } catch (er) { toast('No se puede', er.message, 'warning'); return; }
        const r = await conProgreso('Agregando…', async () => { await crear(est.bodegaId, plan); return `${plan.length} nueva${plan.length === 1 ? '' : 's'}: ${plan.map(u => u.codigo).join(', ')}`; });
        if (r) { plan.forEach(u => est.sel.add(u.codigo)); await recargar(); pintar(); } return;
      }
      const qt = q('[data-quitar]');
      if (qt) {
        const cod = qt.dataset.quitar, lista = aArchivar(est.nodos, cod);
        if (!(await confirmar({ titulo: `¿Quitar ${cod}?`, texto: `Se archivan ${lista.length} ubicación(es) (${esc(lista.slice(0, 6).join(', '))}${lista.length > 6 ? '…' : ''}). Sus códigos no se vuelven a usar y lo que ya se ubicó ahí queda en el historial.`, si: 'Quitar', peligro: true }))) return;
        const r = await conProgreso('Archivando…', async () => { await archivar(est.bodegaId, est.nodos, cod); return `${lista.length} archivada(s)`; });
        if (r) { await recargar(); pintar(); } return;
      }
      const et = q('[data-etq]');
      if (et) { const u = est.nodos.find(x => x.codigo === et.dataset.etq); if (!u) return; previsualizar(u.nivelTipo === 'contenedor' ? [u].concat(orden(descendientes(est.nodos, u.codigo).filter(activa))) : [u]); return; }
      if (q('#ubi-etq-sel')) previsualizar(orden(est.nodos.filter(u => est.sel.has(u.codigo) && activa(u))));
    });
  }
  /** Orden de impresión: recorrido del árbol (contenedor, sus repisas con sus bandejas…). */
  function orden(nodos) {
    const cods = new Set(nodos.map(u => u.codigo)), out = [];
    const rec = (l) => l.forEach(n => { if (cods.has(n.codigo)) out.push(est.nodos.find(u => u.codigo === n.codigo) || n); rec(n.hijos); });
    rec(arbol(est.nodos)); return out;
  }
  async function montar() {
    const el = raiz(); if (!el || est.cargando) return; est.cargando = true;
    el.innerHTML = window.SAR_Progreso && window.SAR_Progreso.cargando ? window.SAR_Progreso.cargando('Cargando ubicaciones…') : '';
    try { await cargarBodegas(); await recargar(); pintar(); enlazar(el); }
    catch (e) { el.innerHTML = `<p class="ubi-vacio">No se pudieron leer las ubicaciones (${esc((e && e.message) || e)}).</p>`; }
    finally { est.cargando = false; }
  }
  function iniciar() {
    if (!document.getElementById) return;
    const en = () => window.location && window.location.hash === '#view-bodegas';
    const ir = () => { const esperar = (k) => { if (window.firebaseFirestore && window.firebaseDb) montar(); else if (k < 40) setTimeout(() => esperar(k + 1), 300); }; esperar(0); };
    window.addEventListener('hashchange', () => { if (en()) ir(); });
    if (en()) setTimeout(ir, 300);
    document.querySelectorAll('.menu-item[data-target="view-bodegas"]').forEach(m => m.addEventListener('click', () => setTimeout(ir, 80)));
  }
  if (typeof document !== 'undefined' && document.readyState) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar(); }

  const api = { RESERVADOS, CLASES, QUE, FORMULA, formulaDe, nombreSugerido, planAsistente, prefijoReservado, prefijoValido, sugerirPrefijo, codigoDe, parseCodigo, siguiente, planHijos, planContenedor, descendientes, renombrar, aArchivar, arbol, rutaLegible, activa, esArbol,
    cargar, crear, archivar, guardarNombre, asegurarEnfermeria, crearZona, prefijoLibre, etiquetas, medidasBarras, pdf, previaHTML, montar };
  window.SAR_Ubicaciones = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
