/* ==========================================================================
   OXÍGENO · ETIQUETAS (PRECINTOS) DE CADA CILINDRO (v21.376, decisión 4.413)
   Lo mismo que se puede hacer con las etiquetas de cajas: ver cuál está vigente, reimprimirla,
   anularla con motivo y cambiarla por una nueva. Un folio anulado nunca se vuelve a usar.
   El código de barras lleva el N° de serie del cilindro; el folio PO impreso dice qué etiqueta vale.
   Datos: Contadores/pin-<PO-…> (tipo 'precinto-oxigeno'), historial en Equipos_Oxigeno/<id>/Eventos.
   No toca el diseño impreso, que vive en precintos-inventario.js.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TIPO = 'precinto-oxigeno', LOTE = 40;
  const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || 'Usuario'; };
  const toast = (t, m, k) => { if (window.showToast) window.showToast(t, m, k); };
  const clave = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const anulada = (p) => !!p && (p.anulado === true || p.estado === 'ANULADO');
  const fCL = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
  const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const diaDe = (iso) => { const d = new Date(iso || ''); return isNaN(d) ? '' : fCL(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); };
  const orden = (a, b) => String(b.folio).localeCompare(String(a.folio), 'es', { numeric: true });
  /* las etiquetas anteriores a la v21.376 no guardaban esto: se cuentan como impresas una vez */
  const vecesImpresa = (p) => p.impresiones === undefined ? 1 : Number(p.impresiones) || 0;
  const refPin = (folio) => fs().doc(fs().collection(db(), 'Contadores'), 'pin-' + folio);
  const refEq = (id) => fs().doc(fs().collection(db(), 'Equipos_Oxigeno'), id);
  const refEv = (id) => fs().doc(fs().collection(db(), 'Equipos_Oxigeno', id, 'Eventos'));

  /* ---------- puro ---------- */
  /** Qué etiqueta vale para cada cilindro. La más nueva sin anular es la vigente; otras sin anular del mismo cilindro son repetidas. */
  function cruzar(etiquetas, equipos) {
    const porId = new Map(), porSerie = new Map(), porFolio = new Map(), filas = new Map();
    (equipos || []).forEach(e => { porId.set(e.id, e); porSerie.set(clave(e.serie), e); if (e.precintoFolio) porFolio.set(String(e.precintoFolio), e); filas.set(e.id, { equipo: e, vigente: null, repetidas: [] }); });
    const anuladas = [], sueltas = [];
    (etiquetas || []).slice().sort(orden).forEach(p => {
      const e = (p.equipoId && porId.get(p.equipoId)) || porFolio.get(String(p.folio)) || porSerie.get(clave(p.serie));
      if (anulada(p)) { anuladas.push({ etiqueta: p, equipo: e || null }); return; }
      if (!e) { sueltas.push(p); return; }
      const f = filas.get(e.id); if (f.vigente) f.repetidas.push(p); else f.vigente = p;
    });
    return { filas: [...filas.values()], anuladas, sueltas };
  }
  /** Lo que hay que mirar de una etiqueta vigente. nivel 'revisar' la manda al filtro Por revisar. */
  function avisoDe(f) {
    if (!f.vigente) return null; const e = f.equipo, p = f.vigente;
    if (f.repetidas.length) return { nivel: 'revisar', texto: `Tiene otra etiqueta sin anular: ${f.repetidas.map(x => x.folio).join(', ')}. Anula la que ya no esté pegada.` };
    if (clave(p.serie) !== clave(e.serie)) return { nivel: 'revisar', texto: `La etiqueta dice N° ${p.serie || '—'} y el cilindro es N° ${e.serie}. Cámbiala por una nueva.` };
    const a = String(p.fechaCarga || '').slice(0, 10), b = String(e.ultimaRecarga || '').slice(0, 10);
    if (a && b && a < b) return { nivel: 'nota', texto: `Impresa con la carga del ${fCL(a)}. La última es del ${fCL(b)}.` };
    return null;
  }

  /* ---------- datos ---------- */
  let cache = null, leyendo = null;
  /** Lee todas las etiquetas. Si falla, avisa con error: sin saber cuáles existen no se debe crear otra. */
  async function cargar(forzar) {
    if (cache && !forzar) return cache; if (leyendo && !forzar) return leyendo;
    const f = fs(), mia = f.getDocs(f.query(f.collection(db(), 'Contadores'), f.where('tipo', '==', TIPO))).then(q => { const l = []; q.forEach(x => { const v = x.data(); if (v.folio) l.push(v); }); cache = l; return l; }).finally(() => { if (leyendo === mia) leyendo = null; });
    leyendo = mia; return mia;
  }
  const olvidar = () => { cache = null; };
  const evento = (tx, id, o) => tx.set(refEv(id), { fecha: hoy(), usuario: usuario(), creadoEn: fs().serverTimestamp(), ...o });
  const marcaAnulada = (p, motivo, ahora, por, nuevo) => ({ estado: 'ANULADO', anulado: true, anuladoPor: por, anuladoEn: ahora, motivoAnulacion: motivo, ...(nuevo ? { reemplazadoPor: nuevo } : {}), updatedAt: fs().serverTimestamp(), historial: (Array.isArray(p.historial) ? p.historial : []).concat([{ accion: 'ANULADO', por, en: ahora, motivo, ...(nuevo ? { reemplazadoPor: nuevo } : {}) }]).slice(-40) });
  const datosDe = (e) => ({ serie: e.serie || '', gas: e.gas || 'Oxígeno medicinal', capacidad: e.capacidad || '', proveedor: e.proveedor || '', fechaCarga: e.ultimaRecarga || '' });

  /** Anula una o más etiquetas. No cambia el cilindro ni su stock. */
  async function anular(folios, o) {
    const lista = [...new Set([].concat(folios || []).map(x => String(x || '').trim()).filter(Boolean))], motivo = String((o || {}).motivo || '').trim().slice(0, 180), equipos = (o || {}).equipos || [];
    if (!lista.length) throw new Error('Elige al menos una etiqueta.'); if (!motivo) throw new Error('Escribe el motivo.');
    const hechas = [];
    for (let i = 0; i < lista.length; i += LOTE) {
      const parte = lista.slice(i, i + LOTE);
      const r = await fs().runTransaction(db(), async (tx) => {
        const ahora = new Date().toISOString(), por = usuario(), pines = [];
        for (const fo of parte) { const s = await tx.get(refPin(fo)); if (s.exists() && s.data().tipo === TIPO && !anulada(s.data())) pines.push(s.data()); }
        const eqs = new Map(), eqPorFolio = new Map();
        for (const p of pines) {
          const id = p.equipoId || (equipos.find(e => e.precintoFolio === p.folio) || equipos.find(e => clave(e.serie) === clave(p.serie)) || {}).id;
          if (!id) continue;
          if (!eqs.has(id)) { const s = await tx.get(refEq(id)); eqs.set(id, s.exists() ? s.data() : null); }
          eqPorFolio.set(p.folio, id);
        }
        pines.forEach(p => {
          tx.set(refPin(p.folio), marcaAnulada(p, motivo, ahora, por), { merge: true });
          const id = eqPorFolio.get(p.folio), e = id && eqs.get(id); if (!e) return;
          if (e.precintoFolio === p.folio) tx.set(refEq(id), { precintoFolio: '', updatedAt: fs().serverTimestamp() }, { merge: true });
          evento(tx, id, { tipo: 'PRECINTO_ANULADO', detalle: `Etiqueta ${p.folio} anulada: ${motivo}` });
        });
        return pines.map(p => p.folio);
      });
      hechas.push(...r); olvidar();
    }
    if (!hechas.length) throw new Error('Esa etiqueta ya estaba anulada.');
    return { anuladas: hechas };
  }

  /** Deja una etiqueta lista para imprimir por cilindro. nueva=false: reusa el folio vigente o crea el primero. nueva=true: anula la vigente (con motivo) y crea otra. Devuelve los equipos con su folio, en el mismo orden. */
  async function preparar(equipos, o) {
    const { nueva = false, motivo = '', alGuardar } = o || {}, mot = String(motivo).trim().slice(0, 180);
    const unicos = [], vistos = new Set();
    (equipos || []).forEach(e => { if (e && e.id && !vistos.has(e.id)) { vistos.add(e.id); unicos.push(e); } });
    const etActuales = await cargar(true), todas = cruzar(etActuales, unicos).filas, conocidas = new Map(todas.map(x => [x.equipo.id, [x.vigente, ...x.repetidas].filter(Boolean).map(p => p.folio)]));
    if (nueva && !mot && [...conocidas.values()].some(l => l.length)) throw new Error('Escribe el motivo del cambio.');
    const anio = new Date().getFullYear(), reAnio = new RegExp(`^PO-${anio}-(\\d+)$`);
    const maxExistente = etActuales.reduce((mx, p) => { const m = reAnio.exec(String(p.folio || '')); return m ? Math.max(mx, Number(m[1])) : mx; }, 0);
    const porIdRes = new Map();
    for (let i = 0; i < unicos.length; i += LOTE) {
      const parte = unicos.slice(i, i + LOTE);
      const r = await fs().runTransaction(db(), async (tx) => {
        const f = fs(), rc = f.doc(f.collection(db(), 'Contadores'), 'precinto-oxi-' + anio), ahora = new Date().toISOString(), por = usuario();
        const sc = await tx.get(rc); let ult = Math.max(sc.exists() ? Number(sc.data().ultimo) || 0 : 0, maxExistente); const antes = sc.exists() ? Number(sc.data().ultimo) || 0 : 0, plan = [];
        for (const e of parte) {
          const se = await tx.get(refEq(e.id)), eq = se.exists() ? se.data() : null, folios = [...new Set([...(conocidas.get(e.id) || []), eq && eq.precintoFolio].filter(Boolean))], vivas = [];
          for (const fo of folios) { const s = await tx.get(refPin(fo)); if (s.exists() && !anulada(s.data())) vivas.push(s.data()); }
          vivas.sort(orden); plan.push({ e: eq ? { ...e, ...eq, id: e.id } : e, eq, vivas });
        }
        if (nueva && !mot && plan.some(x => x.vivas.length)) throw new Error('Escribe el motivo del cambio.');
        /* Pre-reservar folios verificando en lectura que ningún pin-<folio> exista ya (ni anulado ni vigente) */
        const foliosNuevos = new Map();
        for (let k = 0; k < plan.length; k++) {
          if (!nueva && plan[k].vivas.length) continue;
          let folio = '', intentos = 0;
          while (intentos < 50) {
            ult += 1; intentos += 1;
            const cand = window.SAR_Folio ? window.SAR_Folio.formato('PO', anio, ult) : `PO-${anio}-${String(ult).padStart(4, '0')}`;
            const sp = await tx.get(refPin(cand));
            if (!sp.exists()) { folio = cand; break; }
          }
          if (!folio) throw new Error('No se pudo asignar un folio libre para la etiqueta.');
          foliosNuevos.set(k, folio);
        }
        const listas = plan.map(({ e, eq, vivas }, k) => {
          const base = parte[k], guardaEq = (folio) => { if (eq && eq.precintoFolio !== folio) tx.set(refEq(e.id), { precintoFolio: folio, updatedAt: f.serverTimestamp() }, { merge: true }); };
          if (!nueva && vivas.length) {
            const p = vivas[0]; tx.set(refPin(p.folio), { ...datosDe(e), equipoId: e.id, updatedAt: f.serverTimestamp() }, { merge: true });
            guardaEq(p.folio); return { ...base, ...datosDe(e), folio: p.folio };
          }
          const folio = foliosNuevos.get(k), m = mot || 'Etiqueta nueva';
          vivas.forEach(p => { tx.set(refPin(p.folio), marcaAnulada(p, m, ahora, por, folio), { merge: true }); if (eq) evento(tx, e.id, { tipo: 'PRECINTO_ANULADO', detalle: `Etiqueta ${p.folio} anulada: ${m}. La reemplaza ${folio}` }); });
          tx.set(refPin(folio), { tipo: TIPO, folio, equipoId: e.id, ...datosDe(e), estado: 'VIGENTE', impresiones: 0, porImprimir: true, ...(vivas.length ? { reemplazaA: vivas.map(p => p.folio) } : {}), creadoPor: por, creadoEn: ahora, updatedAt: f.serverTimestamp() });
          guardaEq(folio); if (eq) evento(tx, e.id, { tipo: 'PRECINTO_NUEVO', detalle: `Etiqueta ${folio}` });
          return { ...base, ...datosDe(e), folio };
        });
        if (ult > antes) tx.set(rc, { ultimo: ult, tipo: 'contador-precinto-oxigeno', updatedAt: f.serverTimestamp() }, { merge: true });
        return listas;
      });
      r.forEach(x => porIdRes.set(x.id, x)); olvidar(); if (alGuardar) alGuardar(r);
    }
    return (equipos || []).map(e => (e && porIdRes.get(e.id)) || e);
  }

  /** Anota si las etiquetas ya salieron de la impresora. si=false: quedan en «Por imprimir», para sacarlas después o desde otro computador. */
  async function anotarImpresion(folios, si) {
    const l = [...new Set((folios || []).map(x => String(x || '').trim()).filter(Boolean))], ahora = new Date().toISOString();
    for (let i = 0; i < l.length; i += LOTE) await fs().runTransaction(db(), async (tx) => {
      const pines = [];
      for (const fo of l.slice(i, i + LOTE)) {
        const s = await tx.get(refPin(fo));
        if (s.exists() && s.data().tipo === TIPO && s.data().folio && !anulada(s.data())) pines.push(s.data());
      }
      pines.forEach(p => tx.set(refPin(p.folio), si ? { porImprimir: false, impresiones: vecesImpresa(p) + 1, ultimaImpresion: ahora, impresoPor: usuario(), updatedAt: fs().serverTimestamp() } : { porImprimir: true, updatedAt: fs().serverTimestamp() }, { merge: true }));
    });
    olvidar();
  }

  /* ---------- pantalla ---------- */
  const FILTROS = [['VIGENTES', 'Vigentes'], ['IMPRIMIR', 'Por imprimir'], ['REVISAR', 'Por revisar'], ['SIN', 'Sin etiqueta'], ['ANULADAS', 'Anuladas'], ['TODAS', 'Registro completo']];
  let filtro = 'VIGENTES', busca = '', marcados = new Set(), ocupado = false;
  /** Puro: las filas de cada filtro. La clave es el folio, o el id del cilindro si no tiene etiqueta. */
  function listas(cr) {
    const con = cr.filas.filter(f => f.vigente), L = { IMPRIMIR: [], TODAS: [], VIGENTES: con.map(f => ({ k: f.vigente.folio, p: f.vigente, e: f.equipo, aviso: avisoDe(f) })), REVISAR: [], SIN: cr.filas.filter(f => !f.vigente).map(f => ({ k: 'eq:' + f.equipo.id, p: null, e: f.equipo })), ANULADAS: cr.anuladas.map(x => ({ k: x.etiqueta.folio, p: x.etiqueta, e: x.equipo })) };
    con.forEach(f => { const a = avisoDe(f); if (a && a.nivel === 'revisar') { L.REVISAR.push({ k: f.vigente.folio, p: f.vigente, e: f.equipo, aviso: a }); f.repetidas.forEach(p => L.REVISAR.push({ k: p.folio, p, e: f.equipo, repetida: true, aviso: { nivel: 'revisar', texto: `Repetida. La más nueva de este cilindro es ${f.vigente.folio}.` } })); } });
    cr.sueltas.forEach(p => L.REVISAR.push({ k: p.folio, p, e: null, aviso: { nivel: 'revisar', texto: 'Su número de serie no está entre los cilindros registrados.' } }));
    L.IMPRIMIR = L.VIGENTES.filter(x => x.p.porImprimir === true);
    const una = new Map(); [...L.VIGENTES, ...L.REVISAR, ...L.ANULADAS].forEach(x => { if (!una.has(x.k)) una.set(x.k, x); }); L.TODAS = [...una.values()].sort((a, b) => orden(a.p, b.p));
    return L;
  }
  const coincide = (x, q) => !q || clave(`${x.p ? x.p.folio + ' ' + x.p.serie : ''} ${x.e ? x.e.serie : ''}`).includes(clave(q)) || `${(x.e || x.p || {}).proveedor || ''} ${(x.e || {}).ubicacion || ''} ${(x.p || {}).motivoAnulacion || ''}`.toLowerCase().includes(q.toLowerCase());
  const boton = (a, k, t, x) => `<button type="button" class="btn btn-outline${x ? ' oxp-peligro' : ''}" data-oxp="${a}" data-k="${esc(k)}">${esc(t)}</button>`;
  function filaHTML(x) {
    const d = x.e || x.p || {}, p = x.p, an = anulada(p), serie = x.e ? x.e.serie : p.serie;
    const linea = [d.capacidad, d.gas, d.proveedor].filter(Boolean).map(esc).join(' · ');
    const cuando = !p ? '' : an ? `Anulada${p.anuladoEn ? ' el ' + diaDe(p.anuladoEn) : ''}${p.anuladoPor ? ' por ' + esc(p.anuladoPor) : ''}: ${esc(p.motivoAnulacion || 'sin motivo escrito')}${p.reemplazadoPor ? `. La reemplazó <b>${esc(p.reemplazadoPor)}</b>` : ''}`
      : `${p.creadoEn ? 'Creada el ' + diaDe(p.creadoEn) : 'Fecha de creación no registrada'}${p.porImprimir ? '. <b>Falta imprimirla</b>' : vecesImpresa(p) > 1 ? `. Impresa ${Number(vecesImpresa(p))} veces, la última el ${diaDe(p.ultimaImpresion)}` : p.ultimaImpresion ? `. Impresa el ${diaDe(p.ultimaImpresion)}` : ''}`;
    const acc = an ? '' : !p ? boton('crear', x.k, 'Crear etiqueta') : `${x.e && !x.repetida ? boton('reimprimir', x.k, p.porImprimir ? 'Imprimir' : 'Reimprimir') + boton('cambiar', x.k, 'Cambiar por una nueva') : ''}${boton('anular', x.k, 'Anular', true)}`;
    const sinCk = an || filtro === 'TODAS';
    return `<li class="oxp-fila${an ? ' oxp-fila--an' : ''}${sinCk ? ' oxp-fila--sin' : ''}">${sinCk ? '' : `<label class="oxp-ck"><input type="checkbox" data-oxp-ck="${esc(x.k)}"${marcados.has(x.k) ? ' checked' : ''} aria-label="Elegir ${esc(p ? p.folio : 'cilindro ' + serie)}"></label>`}
      <div class="oxp-datos"><strong>N° ${esc(serie || '—')}</strong> <span class="oxp-folio">${p ? esc(p.folio) : 'Sin etiqueta'}</span><small>${linea}</small>${cuando ? `<small>${cuando}</small>` : ''}${x.aviso ? `<small class="oxp-aviso oxp-aviso--${x.aviso.nivel}">${esc(x.aviso.texto)}</small>` : ''}</div>
      <div class="oxp-acc">${acc}</div></li>`;
  }
  const VACIO = { VIGENTES: 'Ningún cilindro tiene etiqueta todavía. Créalas en «Sin etiqueta».', REVISAR: 'No hay etiquetas por revisar.', SIN: 'Todos los cilindros tienen su etiqueta.', ANULADAS: 'No hay etiquetas anuladas.', IMPRIMIR: 'No hay etiquetas por imprimir.', TODAS: 'Todavía no hay etiquetas.' };

  async function montar(cont, equipos, alCambiar) {
    if (!cont) return;
    cont.innerHTML = '<p class="act-hint" role="status">Leyendo las etiquetas…</p>';
    let L; try { L = listas(cruzar(await cargar(), equipos)); } catch (e) { console.warn('[Etiquetas oxígeno]', e); cont.innerHTML = '<p class="act-err" role="alert">No se pudieron leer las etiquetas. Revisa la conexión.</p><button type="button" class="btn btn-outline" data-oxp="releer">Intentar de nuevo</button>'; cont.onclick = (ev) => { if (ev.target.closest('[data-oxp="releer"]')) montar(cont, equipos, alCambiar); }; return; }
    if (!cont.isConnected) return;
    const visibles = () => L[filtro].filter(x => coincide(x, busca.trim()));
    const pinta = () => {
      const v = visibles(), claves = new Set(v.map(x => x.k)); marcados = new Set([...marcados].filter(k => claves.has(k))); const n = marcados.size, sin = filtro === 'SIN', an = filtro === 'ANULADAS' || filtro === 'TODAS', todos = v.length && n === v.length;
      cont.querySelector('#oxp-filtros').innerHTML = FILTROS.map(([k, t]) => `<button type="button" class="oxi-cap${filtro === k ? ' oxi-on' : ''}" aria-pressed="${filtro === k}" data-oxp-f="${k}">${t} (${L[k].length})</button>`).join(''); /* guardian-ok: textos fijos de FILTROS y números */
      cont.querySelector('#oxp-lote').innerHTML = an || !v.length ? '' : `<label class="oxp-todos"><input type="checkbox" id="oxp-todos"${todos ? ' checked' : ''}> ${v.length === 1 ? 'Elegir' : 'Elegir los ' + v.length}</label>${n ? `<span class="oxp-n">${n} ${n === 1 ? 'elegido' : 'elegidos'}</span>${sin ? boton('crear', '', 'Crear etiquetas') : `${filtro === 'VIGENTES' ? boton('reimprimir', '', 'Reimprimir') + boton('cambiar', '', 'Cambiar por nuevas') : filtro === 'IMPRIMIR' ? boton('reimprimir', '', 'Imprimir') : ''}${boton('anular', '', 'Anular', true)}`}` : ''}`; /* guardian-ok: boton() escapa con esc() y n es un número */
      cont.querySelector('#oxp-lista').innerHTML = v.length ? `<ul class="oxp-lista">${v.map(filaHTML).join('')}</ul>` : `<p class="act-hint">${esc(busca.trim() ? 'Nada coincide con esa búsqueda.' : VACIO[filtro])}</p>`; /* guardian-ok: filaHTML() escapa con esc() */
    };
    cont.innerHTML = `<p class="sub-text oxp-intro">Cada cilindro lleva una etiqueta con su folio PO. Si se rompe, se pierde o quedó mal, cámbiala: la anterior queda anulada y no se puede volver a usar. Las que dejes para después quedan en «Por imprimir» y las puedes sacar desde cualquier computador que entre al Visor.</p>
      <div class="oxi-barra"><input id="oxp-buscar" type="search" autocomplete="off" placeholder="Buscar por N° de serie o folio PO…" aria-label="Buscar etiqueta" value="${esc(busca)}"></div>
      <div class="oxi-caps" id="oxp-filtros" role="group" aria-label="Qué etiquetas ver"></div><div class="oxp-lote" id="oxp-lote"></div><div id="oxp-lista"></div>`;
    pinta();
    cont.querySelector('#oxp-buscar').addEventListener('input', (e) => { busca = e.target.value; pinta(); });
    cont.onchange = (e) => { const t = e.target; if (t.id === 'oxp-todos') { marcados = t.checked ? new Set(visibles().map(x => x.k)) : new Set(); pinta(); } else if (t.dataset.oxpCk) { const k = t.dataset.oxpCk; t.checked ? marcados.add(k) : marcados.delete(k); pinta(); const otro = [...cont.querySelectorAll('[data-oxp-ck]')].find(c => c.dataset.oxpCk === k); if (otro) otro.focus(); } };
    cont.onclick = async (e) => {
      const fb = e.target.closest('[data-oxp-f]'); if (fb) { filtro = fb.dataset.oxpF; marcados = new Set(); pinta(); return; }
      const b = e.target.closest('[data-oxp]'); if (!b || ocupado) return;
      const a = b.dataset.oxp, k = b.dataset.k, xs = visibles().filter(x => k ? x.k === k : marcados.has(x.k)); if (!xs.length) return;
      ocupado = true;
      try { if (await hacer(a, xs, equipos)) { marcados = new Set(); if (alCambiar) await alCambiar(); } }
      catch (err) { console.error('[Etiquetas oxígeno]', err); toast('Etiquetas', err && err.message && !err.code ? err.message : 'No se pudo guardar. Revisa la conexión e inténtalo de nuevo.', 'error'); }
      finally { ocupado = false; }
    };
  }
  const pideMotivo = (o) => window.SAR_Progreso.pedir({ placeholder: 'Ej. Se despegó, quedó mal impresa', no: 'Volver', ...o });
  /** Hace la acción y dice si cambió algo. */
  async function hacer(a, xs, equipos) {
    const P = window.SAR_Precintos, n = xs.length, folios = xs.map(x => x.p && x.p.folio).filter(Boolean), cuales = n === 1 ? (folios[0] || '') : `${n} etiquetas`, eqs = xs.map(x => x.e).filter(Boolean);
    if (a === 'anular') {
      const m = await pideMotivo({ titulo: `Anular ${cuales}`, texto: 'El folio queda guardado como anulado y no se vuelve a usar. El cilindro no cambia. Despega la etiqueta.', si: 'Anular', peligro: true }); if (!m) return false;
      const r = await anular(folios, { motivo: m, equipos }); toast('Etiquetas', r.anuladas.length === 1 ? `${r.anuladas[0]} quedó anulada.` : `${r.anuladas.length} etiquetas quedaron anuladas.`, 'success'); return true;
    }
    if (!P || !P.abrirOxigeno) throw new Error('El módulo de impresión aún no carga. Inténtalo de nuevo.');
    if (a === 'cambiar') {
      const m = await pideMotivo({ titulo: n === 1 ? `Cambiar ${cuales} por una nueva` : `Cambiar ${cuales} por nuevas`, texto: 'La anterior queda anulada y se crea otra con un folio nuevo, lista para imprimir.', si: n === 1 ? 'Crear la nueva' : 'Crear las nuevas' }); if (!m) return false;
      const l = await preparar(eqs, { nueva: true, motivo: m }); toast('Etiquetas', n === 1 ? `${l[0].folio} reemplaza a ${folios[0]}.` : `${n} etiquetas nuevas.`, 'success'); P.abrirOxigeno(l, { listas: true }); return true;
    }
    P.abrirOxigeno(eqs, { marcadas: true }); return false;   /* el folio se asigna al imprimir o al dejarla para después */
  }

  /** Escribe el folio vigente en los espacios [data-precinto] de la lista de cilindros, sin volver a pintarla. */
  async function marcar(r, equipos) {
    const l = [...r.querySelectorAll('[data-precinto]')], tab = r.querySelector('.oxi-tab[data-tab="etiquetas"]');
    try {
      const cr = cruzar(await cargar(), equipos), m = new Map(cr.filas.map(f => [f.equipo.id, f])), n = listas(cr).IMPRIMIR.length;
      l.forEach(el => { const f = m.get(el.dataset.precinto); if (f) el.textContent = !f.vigente ? ' · sin etiqueta' : ` · etiqueta ${f.vigente.folio}${f.vigente.porImprimir ? ' por imprimir' : ''}`; });
      if (tab) tab.textContent = n ? `Etiquetas (${n} por imprimir)` : 'Etiquetas';
    } catch (e) { console.warn('[Etiquetas oxígeno] no se pudo leer', e); }
  }

  const api = { clave, anulada, cruzar, avisoDe, listas, anular, preparar, anotarImpresion, cargar, olvidar, montar, marcar };
  if (typeof window !== 'undefined') window.SAR_OxiPrecintos = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
