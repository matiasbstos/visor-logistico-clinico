/* ==========================================================================
   LECTOR DE CÓDIGOS (v21.289, DECISIONES 4.331) — pistola y cámara en Transferencias, Actas de entrega y Solicitudes.
   window.SAR_LectorCodigos = { montar(contenedor, opc), interpretar(texto, ctx), elegirCantidadCaja, … }

   · Una barra por pantalla: campo para la pistola (lee con Enter, Tab o solo, cuando llega un folio completo) y botón de cámara
     (QR o código de barras, con SAR_Bultos.leerConCamara).
   · Reconoce el TIPO de etiqueta:
       - Caja (BUL-…): producto, lote y vencimiento salen de la etiqueta; pregunta «Caja completa (N u.)» o «Por unidades» y cuántas.
         Si son algunas unidades, la caja baja ese número y las unidades van al destino sin etiqueta propia.
       - Unidad (UNI-…): suma 1 directo, sin preguntar. Leer la misma unidad dos veces no suma dos.
       - Código del producto (código SAR, ID Mercado Público o código interno): pregunta cuántas unidades.
   · Caja que el sistema tiene en OTRA bodega: avisa dónde figura y ofrece «Está aquí: corregir ubicación y seguir». La corrección
     es un traspaso real (SAR_Traspaso.moverUno, un solo movimiento con la caja) desde la bodega donde figuraba hacia la bodega
     de trabajo; si allá no había stock de ese lote, solo se corrige la ubicación de la etiqueta y queda anotado.
   · No mueve stock por sí mismo (salvo esa corrección): entrega lo leído a la pantalla con opc.alLeer(r) y la pantalla lo suma a
     su lista; el stock y las cajas se descuentan al confirmar (Transferir, Emitir/confirmar acta, Entregar la solicitud), en la
     MISMA transacción del movimiento (SAR_Bultos.leerCajasTx).
   r = { tipo: 'caja'|'unidad'|'producto', insumoId, nombre, lote, vence, qty, caja: {folio, qty, entera, lote} | null, codigo }
   ========================================================================== */
(function (window, document) {
  'use strict';
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const esc = (s) => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const normBod = (t) => norm(t).replace(/\s+sar$/, '').trim();
  const toast = (t, m, tipo) => { if (typeof window.showToast === 'function') window.showToast(t, m, tipo || 'info'); };
  const sonar = (k) => { try { if (window.SAR_Sonidos) window.SAR_Sonidos.tocar(k); } catch (e) { /* sin sonido */ } try { if (navigator.vibrate) navigator.vibrate(k === 'error' ? [80, 60, 80] : k === 'agregado' ? [40, 40, 90] : 35); } catch (e) { /* sin vibración */ } };
  const B = () => window.SAR_Bultos;
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;

  // ---------------- puro ----------------
  /** Puro: qué dice lo leído. → {clase: 'folio', folios:[…]} | {clase: 'codigo', codigo} | {clase: 'vacio'}. Un QR de etiqueta trae la URL con #bulto=BUL-…. */
  function clasificar(texto) {
    const t = String(texto == null ? '' : texto).trim(); if (!t) return { clase: 'vacio' };
    /* 4.344: la etiqueta de un mueble, estante, repisa, cajón, bandeja o espacio (ENF-M01-R2, BS-A01; con o sin guion, sin AIM) va primero */
    const ub = window.SAR_Ubicaciones && window.SAR_Ubicaciones.parseCodigo ? window.SAR_Ubicaciones.parseCodigo(t) : null;
    if (ub) return { clase: 'ubicacion', codigo: ub.codigo, bodegaId: ub.bodegaId, texto: t };
    const fol = B() && B().foliosPosibles ? B().foliosPosibles(t) : [];
    if (fol.length) return { clase: 'folio', folios: fol };
    const c = t.replace(/^\][A-Za-z]\d/, '').trim();   // prefijo AIM de algunas pistolas
    return { clase: 'codigo', codigo: c };
  }
  /** Puro: producto de la lista por código (código SAR, ID Mercado Público, código interno; sin guiones ni espacios). */
  function buscarPorCodigo(codigo, productos) {
    const k = String(codigo || '').toUpperCase().replace(/[\s-]/g, ''); if (!k) return null;
    const cmp = (v) => v != null && String(v).toUpperCase().replace(/[\s-]/g, '') === k;
    return (productos || []).find(p => cmp(p.codigoSAR) || cmp(p.codigoMP) || cmp(p.codigo) || cmp(p.code)) || null;
  }
  /** Puro: ¿la etiqueta sirve para sacar stock? → '' si sí, o el motivo. */
  function rechazo(b) {
    if (!b) return 'Ese folio no existe en el sistema.';
    if (b.tipo === 'tag-conteo' || (B() && B().esTag && B().esTag(b))) return `${b.folio} es un tag de conteo, no la etiqueta de una caja.`;
    if (b.anulado === true || ['ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase())) {
      const rep = b.reemplazadoPor ? ` · reemplazada por ${b.reemplazadoPor}` : '';
      return `${b.folio} fue anulada y no se puede utilizar${rep}.`;
    }
    if (b.estado === 'ENTREGADA') return `${b.folio} ya salió (entregada).`;
    if (b.estado === 'VACIA' || !(num(b.contenido) > 0)) return `${b.folio} está vacía según el sistema.`;
    const bodB = b.bodegaActual || b.bodega || '';
    if (bodB === 'En tránsito' || b.bodega === 'En tránsito') {
      const h = Array.isArray(b.historial) ? b.historial : [];
      const ult = [...h].reverse().find(x => x && (x.enCamino || x.a === 'En tránsito' || x.accion === 'TRASLADO') && x.ref) || null;
      const ref = String(b.transitoRef || b.ref || (ult && ult.ref) || '').trim();
      const dest = String((ult && ult.a && ult.a !== 'En tránsito' ? ult.a : '') || '').trim();
      const con = ref ? ` (${ref}${dest ? ' hacia ' + dest : ''})` : '';
      return `${b.folio} está «En tránsito»${con}: recíbela primero en su bodega.`;
    }
    return '';
  }
  const esUnidad = (b) => !!b && b.nivel === 'unidad';
  /** Puro: ¿la etiqueta figura en otra bodega? (sin bodega de trabajo no se compara). */
  const otraBodega = (b, bodega) => { const bodB = (b && (b.bodegaActual || b.bodega)) || ''; return !!(bodega && bodB && normBod(bodB) !== normBod(bodega)); };

  /* ---------------- códigos del fabricante (v21.306, Ingresos sin OC, DECISIONES 4.337) ----------------
     GTIN (EAN-8, UPC-A, EAN-13, GTIN-14) con dígito verificador, y GS1 (GS1-128 / DataMatrix / QR) con los identificadores
     (01) GTIN, (17) vencimiento AAMMDD (DD 00 = último día del mes), (10) lote y (21) serie. Puro: no lee Firestore. */
  const AIM_GS1 = /^\](?:C1|d2|Q3|e0|J1)/;
  /** ¿Dígitos de un GTIN válido (8, 12, 13 o 14 con dígito verificador GS1)? */
  function gtinValido(d) {
    const t = String(d == null ? '' : d).trim(); if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(t)) return false;
    const c = t.split('').map(Number), v = c.pop(); let suma = 0;
    for (let i = c.length - 1, k = 0; i >= 0; i--, k++) suma += c[i] * (k % 2 === 0 ? 3 : 1);
    return (10 - (suma % 10)) % 10 === v;
  }
  /** GTIN válido → 14 dígitos (con ceros a la izquierda); si no es válido, ''. */
  const gtin14 = (d) => gtinValido(d) ? String(d).trim().padStart(14, '0') : '';
  /** AAMMDD (GS1) → AAAA-MM-DD; día 00 = último día del mes. '' si no es fecha. */
  function fechaGS1(aammdd) {
    const m = /^(\d{2})(\d{2})(\d{2})$/.exec(String(aammdd || '')); if (!m) return '';
    const a = 2000 + Number(m[1]), mes = Number(m[2]); let d = Number(m[3]); if (mes < 1 || mes > 12) return '';
    const ult = new Date(a, mes, 0).getDate(); if (d === 0) d = ult; if (d > ult) return '';
    return `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const AI_FIJO = { '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 };
  const AI_VAR = ['10', '21', '22', '30', '37', '90', '91', '92', '93', '240', '241'];
  /** Lee un GS1 (con paréntesis «(01)…(17)…(10)…» o en bruto con separador GS \x1d). → {gtin14, vence, lote, serie} o null. */
  function leerGS1(texto) {
    let t = String(texto == null ? '' : texto).trim(); const conAIM = AIM_GS1.test(t); t = t.replace(/^\][A-Za-z]\d/, '');
    const ai = {};
    if (/^\(\d{2,4}\)/.test(t)) {
      const re = /\((\d{2,4})\)([^(]*)/g; let m; while ((m = re.exec(t))) ai[m[1]] = m[2].replace(/\x1d/g, '').trim();
    } else {
      if (!conAIM && !/^01\d{14}/.test(t)) return null;
      let i = 0;
      while (i < t.length) {
        if (t[i] === '\x1d') { i++; continue; }
        const dos = t.slice(i, i + 2), tres = t.slice(i, i + 3);
        if (AI_FIJO[dos]) { ai[dos] = t.slice(i + 2, i + 2 + AI_FIJO[dos]); i += 2 + AI_FIJO[dos]; continue; }
        const k = AI_VAR.includes(tres) ? tres : (AI_VAR.includes(dos) ? dos : ''); if (!k) break;
        let j = t.indexOf('\x1d', i + k.length); if (j < 0) j = t.length;
        ai[k] = t.slice(i + k.length, j); i = j;
      }
    }
    const g = gtin14(ai['01'] || ai['02'] || ''); if (!g) return null;
    return { gtin14: g, vence: ai['17'] ? fechaGS1(ai['17']) : '', lote: String(ai['10'] || '').trim().toUpperCase().slice(0, 40), serie: String(ai['21'] || '').trim().slice(0, 40) };
  }
  /** Qué se leyó, en el orden de Ingresos: sin AIM → GS1 → GTIN válido → folio BUL/UNI → otro código (del proveedor o interno).
   *  → {clase: 'gs1', gtin14, vence, lote, serie} | {clase: 'gtin', gtin14} | {clase: 'folio', folios} | {clase: 'codigo', codigo} | {clase: 'vacio'} */
  function clasificarCodigo(texto) {
    const t0 = String(texto == null ? '' : texto).trim(); if (!t0) return { clase: 'vacio' };
    const g = leerGS1(t0); if (g) return { clase: 'gs1', ...g };
    const t = t0.replace(/^\][A-Za-z]\d/, '').trim();
    if (/^\d+$/.test(t) && gtinValido(t)) return { clase: 'gtin', gtin14: gtin14(t) };
    const fol = B() && B().foliosPosibles ? B().foliosPosibles(t0) : [];
    if (fol.length) return { clase: 'folio', folios: fol };
    return { clase: 'codigo', codigo: t };
  }

  // ---------------- ventanas ----------------
  function ventana(titulo, html) {
    const ov = document.createElement('div'); ov.className = 'lc-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', titulo);
    ov.innerHTML = `<div class="lc-c"><div class="lc-cab"><h3>${esc(titulo)}</h3><button type="button" class="lc-x" aria-label="Cerrar">×</button></div><div class="lc-b">${html}</div></div>`;   // guardian-ok: html lo arman las funciones de este módulo con esc()
    document.body.appendChild(ov); return ov;
  }
  /** Caja leída: «Caja completa» o «Por unidades» y cuántas. → {qty, entera} o null (cancelado). */
  function elegirCantidadCaja(b, opc) {
    const o = opc || {}, max = Math.max(1, Math.floor(num(b.contenido))), abierta = b.estado === 'ABIERTA' || !!o.yaEnLista;
    const grande = Array.isArray(b.hijos) && b.hijos.length > 0;   // caja grande con cajas interiores etiquetadas
    return new Promise((fin) => {
      if (grande && b.estado !== 'CERRADA') { toast('Caja grande abierta', `${b.folio} tiene cajas interiores con su propia etiqueta: pistolea la caja interior de la que sacas.`, 'warning'); sonar('error'); return fin(null); }
      const bodB = (b.bodegaActual || b.bodega || '');
      const ubB = b.ubicacionActual && (b.ubicacionActual.ruta || b.ubicacionActual.codigo) ? (b.ubicacionActual.ruta || b.ubicacionActual.codigo) : '';
      const sarB = b.codigoSAR && b.codigoSAR !== '#N/A' ? b.codigoSAR : '';
      const ov = ventana(abierta ? 'Caja abierta leída' : 'Caja leída', `
        <p class="lc-prod">${sarB ? `<span class="bu-tag">${esc(sarB)}</span> ` : ''}<b>${esc(b.nombre)}</b></p>
        <p class="lc-det">${esc(b.folio)} · Lote <b>${esc(b.lote || 'S/L')}</b>${b.vence ? ' · Vence ' + esc(b.vence) : ''}${bodB ? ' · ' + esc(bodB) : ''}${ubB ? ' (' + esc(ubB) + ')' : ''}</p>
        <p class="lc-det">La caja tiene <b>${num(max)} u.</b>${b.estado === 'ABIERTA' ? ' (abierta)' : ''}${o.yaEnLista ? ` · ya agregaste <b>${num(o.yaEnLista)} u.</b> de esta caja` : ''}</p>
        <div class="lc-ops">
          <button type="button" class="btn btn-primary lc-big" data-lc="toda"><i class="ph-bold ph-package" aria-hidden="true"></i> ${abierta ? `Todo lo que queda · ${num(max)} u.` : `Caja completa · ${num(max)} u.`}</button>
          ${grande ? `<small class="lc-ayuda">Tiene ${num(b.hijos.length)} cajas interiores con etiqueta: sale completa. Si sacas solo algunas, pistolea cada caja interior.</small>` : `<div class="lc-uni"><span>${abierta ? 'Solo algunas unidades (la caja sigue abierta con el resto)' : 'Algunas unidades (la caja queda abierta con el resto)'}</span><div class="lc-step"><button type="button" class="btn btn-outline" data-lc="menos" aria-label="Una menos">−</button>
            <input type="number" class="form-control lc-n" min="1" max="${num(max)}" value="1" inputmode="numeric" aria-label="Unidades a sacar de la caja">
            <button type="button" class="btn btn-outline" data-lc="mas" aria-label="Una más">+</button></div>
            <button type="button" class="btn btn-secondary lc-big" data-lc="unid">Agregar unidades</button></div>`}
        </div>
        <small class="lc-ayuda">${abierta ? 'Elegir «Todo lo que queda» deja la caja vacía.' : ''} Si sacas algunas unidades, la caja queda con el resto y esas unidades van al destino sin etiqueta propia.</small>`);
      const inp = ov.querySelector('.lc-n');
      const cerrar = (v) => { ov.remove(); document.removeEventListener('keydown', tecla, true); fin(v); };
      const tecla = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(null); } else if (e.key === 'Enter' && document.activeElement === inp) { e.preventDefault(); ov.querySelector('[data-lc="unid"]').click(); } };
      document.addEventListener('keydown', tecla, true);
      ov.addEventListener('click', (e) => {
        if (e.target === ov || e.target.closest('.lc-x')) return cerrar(null);
        const a = e.target.closest('[data-lc]'); if (!a) return;
        const v = inp ? (Math.floor(num(inp.value)) || 1) : max;
        if (a.dataset.lc === 'menos') inp.value = String(Math.max(1, v - 1));
        else if (a.dataset.lc === 'mas') inp.value = String(Math.min(max, v + 1));
        else if (a.dataset.lc === 'toda') cerrar({ qty: max, entera: true });
        else if (a.dataset.lc === 'unid') { const q = Math.min(max, Math.max(1, v)); cerrar({ qty: q, entera: q >= max }); }
      });
      setTimeout(() => { try { ov.querySelector('[data-lc="toda"]').focus(); } catch (e) { /* sin foco */ } }, 30);
    });
  }
  /** Código de producto: cuántas unidades. → número o null. */
  function pedirCantidad(prod) {
    return new Promise((fin) => {
      const ov = ventana('Producto leído', `<p class="lc-prod"><b>${esc(prod.nombre)}</b></p><p class="lc-det">Código ${esc(prod.codigo || '')}</p>
        <div class="lc-uni"><span>¿Cuántas unidades?</span><div class="lc-step"><button type="button" class="btn btn-outline" data-lc="menos" aria-label="Una menos">−</button>
        <input type="number" class="form-control lc-n" min="1" value="1" inputmode="numeric" aria-label="Unidades"><button type="button" class="btn btn-outline" data-lc="mas" aria-label="Una más">+</button></div>
        <button type="button" class="btn btn-primary lc-big" data-lc="ok">Agregar</button></div>`);
      const inp = ov.querySelector('.lc-n');
      const cerrar = (v) => { ov.remove(); document.removeEventListener('keydown', tecla, true); fin(v); };
      const tecla = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(null); } else if (e.key === 'Enter') { e.preventDefault(); ov.querySelector('[data-lc="ok"]').click(); } };
      document.addEventListener('keydown', tecla, true);
      ov.addEventListener('click', (e) => {
        if (e.target === ov || e.target.closest('.lc-x')) return cerrar(null);
        const a = e.target.closest('[data-lc]'); if (!a) return; const v = Math.floor(num(inp.value)) || 1;
        if (a.dataset.lc === 'menos') inp.value = String(Math.max(1, v - 1)); else if (a.dataset.lc === 'mas') inp.value = String(v + 1); else cerrar(Math.max(1, v));
      });
      setTimeout(() => { try { inp.select(); inp.focus(); } catch (e) { /* sin foco */ } }, 30);
    });
  }
  /** Caja en otra bodega: ¿está aquí? → true (corregir y seguir) o false. */
  function preguntarOtraBodega(b, bodega) {
    return new Promise((fin) => {
      const bodB = (b.bodegaActual || b.bodega || '');
      const ov = ventana('La etiqueta figura en otra bodega', `<p class="lc-prod"><b>${esc(b.nombre)}</b> · ${esc(b.folio)}</p>
        <p class="lc-det">El sistema la tiene en <b>${esc(bodB)}</b>, pero estás trabajando en <b>${esc(bodega)}</b>.</p>
        <p class="lc-det">Si físicamente está aquí, se corrige: ${esUnidad(b) ? 'la unidad' : `las ${num(b.contenido)} u. de la caja`} (lote ${esc(b.lote || 'S/L')}) pasan de ${esc(bodB)} a ${esc(bodega)} con un traspaso de corrección, y sigues.</p>
        <div class="lc-ops lc-ops--fila"><button type="button" class="btn btn-outline" data-lc="no">Cancelar</button><button type="button" class="btn btn-primary" data-lc="si">Está aquí: corregir y seguir</button></div>`);
      const cerrar = (v) => { ov.remove(); fin(v); };
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('.lc-x')) return cerrar(false); const a = e.target.closest('[data-lc]'); if (a) cerrar(a.dataset.lc === 'si'); });
    });
  }

  // ---------------- confirmación visual (v21.291, pedido del usuario) ----------------
  /** Lo leído quedó agregado: sonido «agregado» y degradado verde en el borde de la pantalla; si fue una unidad, además el aviso
   *  grande al centro («✓ Agregado»). No bloquea: se va solo y no recibe clics. */
  function agregado(o) {
    const x = o || {};
    setTimeout(() => sonar('agregado'), 160);   // después del «leído», para que se distingan
    try {
      document.querySelectorAll('.lc-ok-borde').forEach(e => e.remove());
      const bd = document.createElement('div'); bd.className = 'lc-ok-borde'; bd.setAttribute('aria-hidden', 'true'); document.body.appendChild(bd); setTimeout(() => bd.remove(), 1400);
      if (x.modo === 'unidad') {
        document.querySelectorAll('.lc-ok-centro').forEach(e => e.remove());
        const d = document.createElement('div'); d.className = 'lc-ok-centro'; d.setAttribute('role', 'status'); d.setAttribute('aria-live', 'polite');
        d.innerHTML = `<i class="ph-bold ph-check-circle" aria-hidden="true"></i><b>Agregado</b><span>${esc(x.texto || '')}</span>`;
        document.body.appendChild(d); setTimeout(() => d.classList.add('lc-sale'), 900); setTimeout(() => d.remove(), 1300);
      } else {
        if (x.texto) { const st = document.createElement('div'); st.className = 'sr-only'; st.setAttribute('role', 'status'); st.textContent = 'Agregado: ' + x.texto; document.body.appendChild(st); setTimeout(() => st.remove(), 1500); }
      }
    } catch (e) { /* sin DOM (pruebas) */ }
  }

  // ---------------- corrección de ubicación ----------------
  /** La etiqueta está físicamente en `bodega` pero el sistema la tiene en b.bodega: se traslada (stock + etiqueta) en un solo movimiento. */
  async function corregirUbicacion(b, bodega) {
    const F = fs(), D = db(), T = window.SAR_Traspaso, q = esUnidad(b) ? 1 : Math.floor(num(b.contenido)), bodOrig = (b.bodegaActual || b.bodega || '');
    // ficha del producto en la bodega donde figura la etiqueta
    let ficha = null;
    if (b.insumoId) { const s = await F.getDoc(F.doc(D, 'Insumos', b.insumoId)); if (s.exists() && normBod(s.data().location) === normBod(bodOrig)) ficha = { id: s.id, d: s.data() }; }
    if (!ficha && b.nombre) { const s = await F.getDocs(F.query(F.collection(D, 'Insumos'), F.where('name', '==', b.nombre), F.where('location', '==', bodOrig), F.limit(5))); (s.docs || []).forEach(x => { if (!ficha && x.data().status !== 'CUARENTENA') ficha = { id: x.id, d: x.data() }; }); }
    const lotes = ficha ? (Array.isArray(ficha.d.batches) && ficha.d.batches.length ? ficha.d.batches : [{ batch: ficha.d.batch || 'S/L', quantity: ficha.d.quantity, expirationDate: ficha.d.expirationDate || '' }]) : [];
    const lote = lotes.find(l => String(l.batch || 'S/L').toUpperCase() === String(b.lote || 'S/L').toUpperCase() && num(l.quantity) > 0);
    const mover = lote ? Math.min(q, Math.floor(num(lote.quantity))) : 0;
    const nota = `Corrección de ubicación: ${b.folio} figuraba en ${bodOrig} y está en ${bodega}`;
    if (mover > 0 && T && T.moverUno) {
      await T.moverUno(ficha.id, bodOrig, bodega, [{ clave: String(lote.batch || 'S/L') + '|' + String(lote.expirationDate || ''), qty: mover }], nota,
        { cajas: [{ folio: b.folio, qty: q }], destinoCaja: bodega, directo: true });
      return { movido: mover, faltaba: q - mover };
    }
    // sin stock de ese lote donde figuraba: solo se corrige la ubicación de la etiqueta (queda anotado en su historial)
    await reubicarEtiqueta(b.folio, bodega, `${nota} (sin stock del lote en ${bodOrig || 'esa bodega'})`);
    return { movido: 0, faltaba: q };
  }
  /** Solo la etiqueta (sin mover stock): cuando el stock ya está en `bodega` y la etiqueta decía otra. Propaga por BFS a subcajas y unidades internas (3 niveles). */
  async function reubicarEtiqueta(folio, bodega, nota) {
    const F = fs(), D = db(), ref = (fo) => F.doc(F.collection(D, 'Contadores'), 'bulto-' + fo), ahora = new Date().toISOString(), por = (window.firebaseAuth && window.firebaseAuth.currentUser && window.firebaseAuth.currentUser.email) || '';
    // Descubrir descendientes por BFS (subcajas + unidades internas) fuera de la tx si superan el umbral seguro
    const s0 = await F.getDoc(ref(folio));
    if (!s0.exists()) throw new Error(folio + ' ya no existe.');
    const x0 = s0.data(), bodOrig = x0.bodegaActual || x0.bodega || '';
    const vistos = new Set([folio]);
    const cola = Array.isArray(x0.hijos) ? x0.hijos.slice() : [];
    const descDocs = [];
    while (cola.length) {
      const lote = cola.splice(0, 40).filter(h => h && !vistos.has(h));
      lote.forEach(h => vistos.add(h));
      const snaps = await Promise.all(lote.map(h => F.getDoc(ref(h)).catch(() => null)));
      snaps.forEach(sx => {
        if (!sx || !sx.exists()) return;
        const dx = sx.data();
        if ((dx.bodegaActual || dx.bodega || '') === bodOrig) {
          descDocs.push(dx);
          if (Array.isArray(dx.hijos)) dx.hijos.forEach(nh => { if (nh && !vistos.has(nh)) cola.push(nh); });
        }
      });
    }
    const fila = (d) => (Array.isArray(d.historial) ? d.historial : []).concat([{ accion: 'UBICACION', por, en: ahora, de: d.bodegaActual || d.bodega || '', a: bodega, nota: String(nota || 'Corrección de ubicación').slice(0, 200) }]).slice(-40);
    const totalOps = 1 + descDocs.length;
    if (totalOps > 180 && window.SAR_Bultos && typeof window.SAR_Bultos.escribirBultosEnLotes === 'function') {
      const ops = [{ folio, data: { bodega, bodegaActual: bodega, ubicacionActual: null, historial: fila(x0), actualizado: ahora }, merge: true }]
        .concat(descDocs.map(dx => ({ folio: dx.folio, data: { bodega, bodegaActual: bodega, ubicacionActual: null, historial: fila(dx), actualizado: ahora }, merge: true })));
      await window.SAR_Bultos.escribirBultosEnLotes(F, D, ops, 400);
      return;
    }
    await F.runTransaction(D, async (tx) => {
      const s = await tx.get(ref(folio)); if (!s.exists()) throw new Error(folio + ' ya no existe.');
      const x = s.data(), sh = [];
      for (const dx of descDocs) { const sx = await tx.get(ref(dx.folio)); if (sx.exists() && (sx.data().bodegaActual || sx.data().bodega || '') === (x.bodegaActual || x.bodega || '')) sh.push(sx); }
      tx.set(ref(folio), { bodega, bodegaActual: bodega, ubicacionActual: null, historial: fila(x), actualizado: ahora }, { merge: true });
      sh.forEach(sx => tx.set(ref(sx.data().folio), { bodega, bodegaActual: bodega, ubicacionActual: null, historial: fila(sx.data()), actualizado: ahora }, { merge: true }));
    });
    if (window.SAR_Bultos && window.SAR_Bultos.invalidarCacheBultos) window.SAR_Bultos.invalidarCacheBultos();
  }

  // ---------------- interpretar lo leído ----------------
  /** ctx = { bodega(): string, productos(): [{id, nombre/name, codigoSAR, codigoMP, codigo}], leidos: Map(folio → qty ya en la lista) }
   *  → r (ver arriba) o null si se canceló o no se reconoció (ya avisó). */
  async function interpretar(texto, ctx) {
    const c = clasificar(texto); if (c.clase === 'vacio') return null;
    const bodega = ctx && ctx.bodega ? ctx.bodega() : '';
    if (c.clase === 'ubicacion') {
      if (ctx && ctx.alUbicacion) { sonar('leido'); await ctx.alUbicacion(c); return null; }
      sonar('error'); toast('Etiqueta de ubicación', `${c.codigo} es la etiqueta de un mueble o estante, no de un producto. Para dejar productos ahí usa Encontrar y ordenar → Ubicar.`, 'warning'); return null;
    }
    if (c.clase === 'folio') {
      if (!B() || !B().leerLeido) { toast('Lector', 'El módulo de etiquetas aún no carga. Intenta de nuevo.', 'warning'); return null; }
      const leido = await B().leerLeido(texto), folio = leido.folio; let b = leido.b;
      const mal = rechazo(b ? { ...b, folio: b.folio || folio } : null); if (mal) { sonar('error'); toast('No se puede usar', mal, 'warning'); return null; }
      sonar('leido');   // la etiqueta se reconoció (antes de cualquier pregunta)
      const leidos = (ctx && ctx.leidos) || new Map();
      const bodB = (b && (b.bodegaActual || b.bodega)) || '';
      const ubB = (b && b.ubicacionActual && b.ubicacionActual.codigo) ? { codigo: String(b.ubicacionActual.codigo).trim(), ruta: String(b.ubicacionActual.ruta || b.ubicacionActual.codigo).trim() } : null;
      const ubTxt = ubB ? (ubB.ruta || ubB.codigo) : '';
      const sarB = b && b.codigoSAR && b.codigoSAR !== '#N/A' ? String(b.codigoSAR).trim() : '';
      /* v21.291 (pedido del usuario): volver a leer una etiqueta ya leída = hay OTRA unidad física igual. Suma del mismo lote, sin volver a
         ligarla a la etiqueta (la etiqueta sale una vez; las demás unidades salen del stock del lote sin etiqueta propia). */
      const mismoLote = { insumoId: b.insumoId || '', nombre: b.nombre || '', lote: b.lote || 'S/L', vence: b.vence || '', codigo: b.codigoMP || '', codigoSAR: sarB, bodegaActual: bodB, ubicacionActual: ubB };
      let origenResuelto = null;
      if (ctx && ctx.origenPorEtiqueta && typeof ctx.validarBulto === 'function') {
        const val = await ctx.validarBulto(b);
        if (val === false) return null;
        if (typeof val === 'string' && val) { sonar('error'); toast('No se puede agregar', val, 'warning'); return null; }
        if (val && typeof val === 'object') {
          if (val.ok === false) { if (val.mensaje) { sonar('error'); toast('No se puede agregar', val.mensaje, 'warning'); } return null; }
          origenResuelto = val;
        }
      }
      if (esUnidad(b) && leidos.has(b.folio)) { return { ...mismoLote, tipo: 'producto', modo: 'unidad', qty: 1, caja: null, ...(origenResuelto ? { _resuelto: origenResuelto } : {}) }; }
      if (!(ctx && ctx.origenPorEtiqueta) && otraBodega(b, bodega)) {
        if (ctx && ctx.strictBodega) {
          sonar('error');
          toast('Bulto en otra bodega', `${b.folio} se encuentra realmente en ${bodB}${ubTxt ? ' (' + ubTxt + ')' : ''}. No puedes mezclarlo en un traspaso desde ${bodega}.`, 'warning');
          return null;
        }
        if (!(await preguntarOtraBodega(b, bodega))) return null;
        try { const r = await corregirUbicacion(b, bodega); toast('Ubicación corregida', r.movido ? `${r.movido} u. pasaron a ${bodega}.${r.faltaba ? ` En ${bodB} faltaban ${r.faltaba} u. de ese lote: revisa el stock.` : ''}` : `${b.folio} ahora figura en ${bodega}. En ${bodB} no había stock de ese lote: revisa el stock.`, r.faltaba ? 'warning' : 'success'); }
        catch (e) { sonar('error'); toast('No se pudo corregir la ubicación', (e && e.message) || String(e), 'error'); return null; }
        b = (await B().leerLeido(b.folio)).b; if (!b) return null;
        if (ctx && ctx.alCorregir) await ctx.alCorregir(b);
      }
      const bodFin = (origenResuelto && origenResuelto.origen) || (b && (b.bodegaActual || b.bodega)) || '';
      const ubFin = (b && b.ubicacionActual && b.ubicacionActual.codigo) ? { codigo: String(b.ubicacionActual.codigo).trim(), ruta: String(b.ubicacionActual.ruta || b.ubicacionActual.codigo).trim() } : null;
      const base = { insumoId: (origenResuelto && origenResuelto.ficha && origenResuelto.ficha.id) || b.insumoId || '', nombre: b.nombre || '', lote: b.lote || 'S/L', vence: b.vence || '', codigo: b.codigoMP || '', codigoSAR: (b.codigoSAR && b.codigoSAR !== '#N/A' ? String(b.codigoSAR).trim() : ''), bodegaActual: bodFin, ubicacionActual: ubFin, ...(origenResuelto ? { _resuelto: origenResuelto } : {}) };
      if (esUnidad(b)) { return { ...base, tipo: 'unidad', modo: 'unidad', qty: 1, caja: { folio: b.folio, qty: 1, entera: true, lote: base.lote } }; }
      const ya = num(leidos.get(b.folio));
      if (ya >= num(b.contenido)) {   // la caja ya va completa: lo que se lee de nuevo son unidades sueltas del mismo lote
        const q = await pedirCantidad({ nombre: `${b.nombre} · lote ${b.lote || 'S/L'}`, codigo: `${b.folio} ya va completa (${num(b.contenido)} u.): ¿cuántas unidades más del mismo lote?` }); if (!q) return null;
        return { ...mismoLote, tipo: 'producto', modo: 'cantidad', qty: q, caja: null, ...(origenResuelto ? { _resuelto: origenResuelto } : {}) };
      }
      const elec = await elegirCantidadCaja({ ...b, contenido: num(b.contenido) - ya }, { yaEnLista: ya }); if (!elec) return null;
      return { ...base, tipo: 'caja', modo: 'cantidad', qty: elec.qty, caja: { folio: b.folio, qty: elec.qty, entera: elec.entera && !ya, lote: base.lote } };
    }
    const prods = ctx && ctx.productos ? ctx.productos() : [];
    let p = buscarPorCodigo(c.codigo, prods);
    if (!p && ctx && ctx.origenPorEtiqueta && typeof ctx.buscarProducto === 'function') {
      const hallado = await ctx.buscarProducto(c.codigo);
      if (hallado === false) return null;
      p = hallado || null;
    }
    if (!p) { sonar('error'); toast('No reconozco el código', `«${String(c.codigo).slice(0, 40)}» no es una etiqueta de caja ni el código de un producto de ${bodega || 'esta bodega'}.`, 'warning'); return null; }
    const nombre = p.nombre || p.name || '';
    const extraP = { ...(p.bodega || p.location ? { bodegaActual: p.bodega || p.location } : {}), ...(p.codigoSAR ? { codigoSAR: p.codigoSAR } : {}), ...(p._resuelto ? { _resuelto: p._resuelto } : {}) };
    sonar('leido');
    if (ctx && ctx.sinCantidad) return { tipo: 'producto', modo: 'cantidad', insumoId: p.id || '', nombre, lote: '', vence: '', qty: 1, caja: null, codigo: c.codigo, ...extraP };   /* 4.344: la pantalla pregunta origen y cantidad */
    const q = await pedirCantidad({ nombre, codigo: c.codigo }); if (!q) return null;
    return { tipo: 'producto', modo: 'cantidad', insumoId: p.id || '', nombre, lote: '', vence: '', qty: q, caja: null, codigo: c.codigo, ...extraP };
  }

  // ---------------- barra ----------------
  /** Pone la barra de lectura en `contenedor`. opc = { placeholder, bodega(), productos(), leidos() → Map, alLeer(r), alCorregir(b), deshabilitada(),
   *  id, etiqueta (aria-label), procesar(texto, clasificarCodigo(texto)) (v21.306: la pantalla procesa la lectura a su modo, sin interpretar) }.
   *  Devuelve { foco(), destruir() }. */
  function montar(contenedor, opc) {
    if (!contenedor) return null; const o = opc || {};
    contenedor.innerHTML = `<div class="lc-barra" role="group" aria-label="Lector de códigos">
      <i class="ph-bold ph-barcode lc-ico" aria-hidden="true"></i>
      <input type="text" class="form-control lc-in"${o.id ? ` id="${esc(o.id)}"` : ''} placeholder="${esc(o.placeholder || 'Pistolea la etiqueta (caja o unidad) o el código del producto…')}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${esc(o.etiqueta || 'Lectura con pistola')}">
      <button type="button" class="btn btn-outline lc-cam" aria-label="Leer con la cámara"><i class="ph-bold ph-camera" aria-hidden="true"></i><span>Cámara</span></button>
    </div>`;
    const inp = contenedor.querySelector('.lc-in'); let ocupado = false, tm = null;
    const procesar = async (t) => {
      t = String(t || '').trim(); if (!t || ocupado) return;
      if (o.deshabilitada && o.deshabilitada()) { toast('Lector', o.deshabilitada(), 'warning'); return; }
      ocupado = true; inp.disabled = true;
      try {
        /* v21.306: una pantalla puede procesar la lectura a su modo (Ingresos sin OC: GTIN, GS1, folio o código del proveedor) */
        if (o.procesar) { await o.procesar(t, clasificarCodigo(t)); return; }
        const r = await interpretar(t, { bodega: o.bodega, productos: o.productos, leidos: o.leidos ? o.leidos() : new Map(), alCorregir: o.alCorregir, alUbicacion: o.alUbicacion, sinCantidad: !!o.sinCantidad, strictBodega: !!o.strictBodega, origenPorEtiqueta: !!o.origenPorEtiqueta, validarBulto: o.validarBulto, buscarProducto: o.buscarProducto });
        if (r && o.alLeer) { const ok = await o.alLeer(r); if (ok !== false) agregado({ modo: r.modo, texto: `${r.nombre}${r.lote ? ' · lote ' + r.lote : ''} · +${r.qty} u.` }); }
      }
      catch (e) { sonar('error'); toast('Lector', (e && e.message) || String(e), 'error'); }
      finally { ocupado = false; inp.disabled = false; inp.value = ''; try { const a = document.activeElement; if (!a || a === document.body || a === inp) inp.focus(); } catch (e) { /* sin foco */ } }   /* v21.306: si la pantalla movió el foco (Ingresos → Lote), no se lo quita */
    };
    const tomar = () => { clearTimeout(tm); const t = inp.value; inp.value = ''; procesar(t); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || (e.key === 'Tab' && inp.value.trim())) { e.preventDefault(); tomar(); } });
    /* algunas pistolas no mandan Enter: con un folio completo se toma solo */
    inp.addEventListener('input', () => { clearTimeout(tm); if (B() && B().folioDe && B().folioDe(inp.value)) tm = setTimeout(tomar, 300); });
    /* 4.344: la cámara acepta folios BUL/UNI, etiquetas de ubicación y, con opc.camaraLibre, cualquier código de producto */
    const acepta = (t) => { const x = String(t || '').trim(); return !!((B() && B().folioDe && B().folioDe(x)) || (window.SAR_Ubicaciones && window.SAR_Ubicaciones.parseCodigo(x)) || (o.camaraLibre && x.length >= 4)); };
    const camara = async () => {
      if (o.deshabilitada && o.deshabilitada()) { toast('Lector', o.deshabilitada(), 'warning'); return; }
      if (!B() || !B().leerConCamara) return; const t = await B().leerConCamara('Leer la etiqueta o el código', acepta, 'Apunta al código de barras o al QR de la etiqueta.'); if (t) procesar(t);
    };
    contenedor.querySelector('.lc-cam').addEventListener('click', camara);
    return { foco: () => { try { inp.focus(); } catch (e) { /* sin foco */ } }, destruir: () => { contenedor.innerHTML = ''; }, leer: (t) => procesar(t), camara };
  }

  const api = { montar, agregado, interpretar, clasificar, clasificarCodigo, leerGS1, gtinValido, gtin14, fechaGS1, buscarPorCodigo, rechazo, otraBodega, elegirCantidadCaja, pedirCantidad, corregirUbicacion, reubicarEtiqueta };
  window.SAR_LectorCodigos = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
