/* Precintos de inventario (v21.80): etiqueta 100×60 mm horizontal para Zebra ZD230 (térmica, monocroma),
   con folio correlativo. Se imprime directo (@page 100×60) o se baja en PDF. Cada folio queda registrado en
   Contadores/pin-<folio>. Basado en el manual del precinto de oxígeno. */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
  const hoy = () => new Date().toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || ''; };
  const nombreDe = (e) => String(e || '').split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const folio = (anio, n) => (window.SAR_Folio ? window.SAR_Folio.formato('PI', anio, n) : 'PI-' + anio + '-' + String(n).padStart(4, '0'));
  const ESTADOS = ['Conteo completo', 'Reconteo requerido', 'Con diferencia', 'Caja abierta / dañada', 'Verificado 2.ª persona'];
  let lote = [];

  // Código de barras Code 128 (juego B) del folio: barras y espacios alternados, empezando por barra
  const C128 = ["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];
  function barras(num) {
    // Juego C (pares de dígitos): el folio PI-2026-0001 se codifica como 20260001 (79 módulos, legible a 203 dpi)
    const d = String(num).replace(/\D/g, ''); const cods = [105]; let suma = 105;
    let pos = 0;
    for (let i = 0; i + 1 < d.length; i += 2) { const v = Number(d.slice(i, i + 2)); cods.push(v); suma += v * ++pos; }
    if (d.length % 2) { cods.push(100); suma += 100 * ++pos; const v = d.charCodeAt(d.length - 1) - 32; cods.push(v); suma += v * ++pos; }   /* v21.248: dígito impar (PI-2027-00123) → cambio a juego B; antes se perdía el último dígito */
    cods.push(suma % 103, 106);
    return cods.map(c => C128[c]).join('').split('').map(Number); /* [barra, espacio, barra, …] en módulos */
  }
  const digitos = (f) => String(f).replace(/\D/g, '');
  function barrasB(texto) {
    const cods = [104]; let suma = 104, i = 0;
    String(texto).split('').forEach((ch) => { const v = ch.charCodeAt(0) - 32; if (v < 0 || v > 95) return; i++; cods.push(v); suma += v * i; });
    cods.push(suma % 103, 106);
    return cods.map(c => C128[c]).join('').split('').map(Number);
  }
  /** Code 128 automático (v21.340): alterna óptimamente entre Subset B y Subset C para pares numéricos. */
  function barrasAuto(texto) {
    const s = String(texto == null ? '' : texto).replace(/[^\x20-\x7E]/g, '');
    if (!s) return barras('00');
    const digSeguidos = (pos) => {
      let n = 0;
      while (pos + n < s.length && s.charCodeAt(pos + n) >= 48 && s.charCodeAt(pos + n) <= 57) n++;
      return n;
    };
    const cods = [];
    let i = 0;
    const d0 = digSeguidos(0);
    let modoC = (d0 >= 4) || (d0 === s.length && d0 >= 2 && d0 % 2 === 0);
    cods.push(modoC ? 105 : 104);
    while (i < s.length) {
      if (modoC) {
        const d = digSeguidos(i);
        if (d >= 2) {
          cods.push(Number(s.slice(i, i + 2)));
          i += 2;
        } else {
          cods.push(100); // cambio C -> B
          modoC = false;
        }
      } else {
        const d = digSeguidos(i);
        const convieneC = (d >= 6) || (d >= 4 && i + d === s.length && d % 2 === 0);
        if (convieneC) {
          cods.push(99); // cambio B -> C
          modoC = true;
        } else if (d >= 5 && i + d === s.length && d % 2 === 1) {
          // 1 dígito en B y luego pares pares en C hasta el final (óptimo)
          cods.push(s.charCodeAt(i) - 32);
          i++;
          cods.push(99);
          modoC = true;
        } else {
          cods.push(s.charCodeAt(i) - 32);
          i++;
        }
      }
    }
    let suma = cods[0];
    for (let k = 1; k < cods.length; k++) suma += cods[k] * k;
    cods.push(suma % 103, 106);
    return cods.map(c => C128[c]).join('').split('').map(Number);
  }
  function barrasSVG(texto, alto, juegoB) {
    const a = juegoB === 'auto' ? barrasAuto(texto) : (juegoB ? barrasB(texto) : barras(digitos(texto))), total = a.reduce((x, y) => x + y, 0); let x = 0, r = '';
    a.forEach((w, i) => { if (i % 2 === 0) r += '<rect x="' + x + '" y="0" width="' + w + '" height="' + alto + '"/>'; x += w; });
    return '<svg class="pr-bar" viewBox="0 0 ' + total + ' ' + alto + '" preserveAspectRatio="none" aria-label="Código de barras ' + esc(texto) + '"><g fill="#000">' + r + '</g></svg>';
  }

  /** Texto de cada precinto (un solo lugar para pantalla, impresión y PDF). */
  function campos(p) {
    return [['Bodega', p.bodega], ['Ubicación', p.ubicacion], ['Categoría', p.categoria], ['Conteo N°', p.conteo], ['Fecha', p.fecha], ['Responsable', p.responsable]];
  }
  function etiquetaHTML(p) {
    return '<section class="precinto"><header class="pr-cab"><img src="assets/logo-sar.png" alt="SAR" class="pr-logo"><div class="pr-tit">PRECINTO DE INVENTARIO</div><div class="pr-folio">' + esc(p.folio) + '</div></header>' +
      '<div class="pr-cuerpo"><div class="pr-izq">' + campos(p).map(c => '<div class="pr-campo"><span>' + esc(c[0]) + ':</span> <b>' + esc(c[1] || '—') + '</b></div>').join('') +
      '<div class="pr-campo"><span>Contado:</span> <i class="pr-linea"></i> un.</div></div>' +
      '<div class="pr-der">' + ESTADOS.map(e => '<div class="pr-chk"><i></i>' + esc(e) + '</div>').join('') + barrasSVG(p.folio, 10) + '</div></div>' +
      '<footer class="pr-pie"><div><span>Reporta incid.:</span> <i class="pr-linea l2"></i></div><div><span>Motivo:</span> <i class="pr-linea l3"></i></div></footer></section>';
  }

  async function reservar(n, anio) {
    const f = fs(), ref = f.doc(f.collection(db(), 'Contadores'), 'precinto-' + anio);
    return f.runTransaction(db(), async (tx) => { const s = await tx.get(ref); const ult = s.exists() ? Number(s.data().ultimo) || 0 : 0; tx.set(ref, { ultimo: ult + n, tipo: 'contador-precinto', updatedAt: f.serverTimestamp() }, { merge: true }); return ult + 1; });
  }
  /** Folios PO-AAAA-NNNN para precintos de oxígeno; cada etiqueta física lleva su correlativo. */
  async function foliosOxiExistentes() {
    const f = fs(), m = {};
    try { const q = await f.getDocs(f.query(f.collection(db(), 'Contadores'), f.where('tipo', '==', 'precinto-oxigeno'))); q.forEach(x => { const v = x.data(); if (v.serie && v.folio && (!m[v.serie] || v.folio > m[v.serie])) m[v.serie] = v.folio; }); } catch (e) { console.warn('[Precintos] sin historial de folios', e); }
    return m;
  }
  async function reservarOxi(equipos, reutilizar) {
    const f0 = fs(), prev = reutilizar ? await foliosOxiExistentes() : {}, nuevos = equipos.filter(e => !prev[e.serie]);
    const base = nuevos.length ? await reservarOxiNuevos(nuevos) : [];
    const porSerie = {}; base.forEach(b => { porSerie[b.serie] = b; });
    const out = [];
    for (const e of equipos) {
      if (porSerie[e.serie]) { out.push(porSerie[e.serie]); continue; }
      const folioOxi = prev[e.serie]; out.push(Object.assign({}, e, { folio: folioOxi }));
      await f0.setDoc(f0.doc(f0.collection(db(), 'Contadores'), 'pin-' + folioOxi), { tipo: 'precinto-oxigeno', folio: folioOxi, serie: e.serie || '', gas: e.gas || 'Oxígeno medicinal', capacidad: e.capacidad || '', proveedor: e.proveedor || '', fechaCarga: e.ultimaRecarga || '', creadoPor: usuario(), updatedAt: f0.serverTimestamp() });
    }
    return out;
  }
  async function reservarOxiNuevos(equipos) {
    const anio = new Date().getFullYear(), f = fs(), n = equipos.length, ref = f.doc(f.collection(db(), 'Contadores'), 'precinto-oxi-' + anio);
    const primero = await f.runTransaction(db(), async (tx) => { const s = await tx.get(ref); const ult = s.exists() ? Number(s.data().ultimo) || 0 : 0; tx.set(ref, { ultimo: ult + n, tipo: 'contador-precinto-oxigeno', updatedAt: f.serverTimestamp() }, { merge: true }); return ult + 1; });
    const out = [];
    for (let i = 0; i < n; i++) {
      const e = equipos[i], folioOxi = window.SAR_Folio ? window.SAR_Folio.formato('PO', anio, primero + i) : 'PO-' + anio + '-' + String(primero + i).padStart(4, '0');
      out.push(Object.assign({}, e, { folio: folioOxi }));
      await f.setDoc(f.doc(f.collection(db(), 'Contadores'), 'pin-' + folioOxi), { tipo: 'precinto-oxigeno', folio: folioOxi, serie: e.serie || '', gas: e.gas || 'Oxígeno medicinal', capacidad: e.capacidad || '', proveedor: e.proveedor || '', fechaCarga: e.ultimaRecarga || '', creadoPor: usuario(), updatedAt: f.serverTimestamp() });
    }
    return out;
  }
  async function generar(datos, copias) {
    const anio = new Date().getFullYear(), f = fs();
    const primero = await reservar(copias, anio);
    const out = [];
    for (let i = 0; i < copias; i++) {
      const p = Object.assign({}, datos, { folio: folio(anio, primero + i), fecha: hoy() });
      out.push(p);
      await f.setDoc(f.doc(f.collection(db(), 'Contadores'), 'pin-' + p.folio), Object.assign({ tipo: 'precinto-inventario', creadoPor: usuario(), updatedAt: f.serverTimestamp() }, p));
    }
    return out;
  }

  function imprimir() { if (lote.length) imprimirHtml(lote.map(etiquetaHTML)); }
  function imprimirHtml(arr) {
    let zona = document.getElementById('precinto-print');
    if (!zona) { zona = document.createElement('div'); zona.id = 'precinto-print'; document.body.appendChild(zona); }
    zona.innerHTML = arr.join('');
    document.body.classList.add('imprimiendo-precinto');
    const fin = () => { document.body.classList.remove('imprimiendo-precinto'); window.removeEventListener('afterprint', fin); };
    window.addEventListener('afterprint', fin);
    setTimeout(() => window.print(), 80);
  }

  function cargarLogo() {
    return new Promise((ok) => { const im = new Image(); im.onload = () => { try { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0); ok({ d: c.toDataURL('image/png'), r: im.naturalWidth / im.naturalHeight }); } catch (e) { ok(null); } }; im.onerror = () => ok(null); im.src = 'assets/logo-sar.png'; });
  }
  async function pdf() {
    if (!lote.length) return;
    const J = window.jspdf && window.jspdf.jsPDF; if (!J) { toast('PDF', 'La librería de PDF aún no carga; intenta de nuevo.', 'error'); return; }
    const logo = await cargarLogo();
    const d = new J({ orientation: 'landscape', unit: 'mm', format: [100, 60] });
    lote.forEach((p, k) => {
      if (k) d.addPage([100, 60], 'landscape');
      d.setDrawColor(0); d.setTextColor(0); d.setLineWidth(0.4); d.rect(1.5, 1.5, 97, 57);
      if (logo) { const h = 7, w = Math.min(h * logo.r, 22); d.addImage(logo.d, 'PNG', 3, 3, w, w / logo.r); }
      d.setFont('helvetica', 'bold'); d.setFontSize(9); d.text('PRECINTO DE INVENTARIO', 27, 7);
      d.setFontSize(13); d.text(p.folio, 97, 8, { align: 'right' });
      d.setLineWidth(0.3); d.line(3, 11.5, 97, 11.5);
      d.setFontSize(7.5); let y = 15.5;
      campos(p).forEach(c => { d.setFont('helvetica', 'normal'); d.text(c[0] + ':', 3, y); d.setFont('helvetica', 'bold'); d.text(String(c[1] || '—').slice(0, 26), 22, y); y += 4.3; });
      d.setFont('helvetica', 'normal'); d.text('Contado:', 3, y); d.line(18, y, 38, y); d.text('un.', 39, y);
      d.setLineWidth(0.3); d.line(56, 13, 56, 45);
      ESTADOS.forEach((e, i) => { const yy = 16 + i * 4.6; d.rect(58, yy - 2.6, 3, 3); d.setFont('helvetica', 'bold'); d.setFontSize(7); d.text(e, 63, yy); });
      { const a = barras(digitos(p.folio)), tot = a.reduce((x, y) => x + y, 0), mod = 38 / tot; let xx = 58; a.forEach((w, i) => { if (i % 2 === 0) d.rect(xx, 40, w * mod, 5, 'F'); xx += w * mod; }); }
      d.line(3, 46, 97, 46); d.setFont('helvetica', 'normal'); d.setFontSize(7.5);
      d.text('Reporta incid.:', 3, 51); d.line(25, 51, 97, 51); d.text('Motivo:', 3, 56); d.line(17, 56, 97, 56);
    });
    d.save('precintos-' + lote[0].folio + (lote.length > 1 ? '_a_' + lote[lote.length - 1].folio : '') + '.pdf');
  }

  // ---- Precinto de control de oxígeno (modelo «Precinto Zebra Oxígeno 100×60»): el N° de serie sale solo ----
  const fechaCL = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
  const tituloGas = (e) => /^aire/i.test(String(e.gas || '')) ? 'CONTROL DE AIRE COMPRIMIDO' : 'CONTROL DE OXÍGENO';
  const gasTxt = (e) => String(e.gas || 'Oxígeno medicinal');
  const OXI_ESTADOS = ['LLENO / NUEVO', 'EN USO', 'VACÍO', 'FUERA DE SERVICIO'];
  function etiquetaOxiHTML(e) {
    return '<section class="precinto pr-oxi"><div class="po-izq"><img src="assets/logo-sar.png" alt="SAR" class="po-logo"><div class="po-tit">' + esc(tituloGas(e)) + '</div>' +
      '<div class="po-serie"><span>N° SERIE</span> ' + esc(e.serie) + '</div>' + '<div class="po-cap">' + esc(gasTxt(e)) + (e.capacidad ? ' · ' + esc(e.capacidad) : '') + '</div>' +
      '<div class="po-c">Proveedor: ' + (e.proveedor ? '<b>' + esc(e.proveedor) + '</b>' : '<i></i>') + '</div><div class="po-c">Fecha carga: ' + (fechaCL(e.ultimaRecarga) ? '<b>' + fechaCL(e.ultimaRecarga) + '</b>' : '<i class="s">__/__/20__</i>') + '</div><div class="po-c">Revisado por: <i></i></div><div class="po-c">Reporta incid.: <i></i></div><div class="po-fol">' + (e.folio ? 'Folio <b>' + esc(e.folio) + '</b>' : 'Folio: se asigna al imprimir') + '</div></div>' +
      '<div class="po-der">' + OXI_ESTADOS.map(x => '<div class="pr-chk"><i></i>' + x + '</div>').join('') + '<div class="po-mot">Motivo F. Servicio:<i></i><i></i></div>' + barrasSVG(e.serie, 10, true) + '</div></section>';
  }
  async function pdfOxigeno(equipos) {
    const J = window.jspdf && window.jspdf.jsPDF; if (!J) { toast('PDF', 'La librería de PDF aún no carga; intenta de nuevo.', 'error'); return; }
    const logo = await cargarLogo(), d = new J({ orientation: 'landscape', unit: 'mm', format: [100, 60] });
    equipos.forEach((e, k) => {
      if (k) d.addPage([100, 60], 'landscape');
      d.setDrawColor(0); d.setTextColor(0);
      if (logo) { const h = 12, w = Math.min(h * logo.r, 30); d.addImage(logo.d, 'PNG', 2.5, 2.5, w, w / logo.r); }
      d.setFont('helvetica', 'bold'); d.setFontSize(11.5); d.text(tituloGas(e), 2.5, 19.5);
      d.setFontSize(8.5); d.setFont('helvetica', 'normal'); d.text('N° SERIE', 2.5, 25); d.setFont('helvetica', 'bold'); d.setFontSize(17); d.text(String(e.serie).slice(0, 12), 18.5, 25.5);
      d.setFontSize(8.5); d.text(gasTxt(e) + (e.capacidad ? ' · ' + e.capacidad : ''), 2.5, 30);
      d.setFontSize(9.5);
      [['Proveedor:', e.proveedor || '', 52], ['Fecha carga:', fechaCL(e.ultimaRecarga) || '__/__/20__', null], ['Revisado por:', '', 52], ['Reporta incid.:', '', 52]].forEach((c, i) => { const y = 35.5 + i * 5.2; d.setFont('helvetica', 'normal'); d.text(c[0], 2.5, y); const x0 = d.getTextWidth(c[0]) + 4.5; if (c[1]) { d.setFont('helvetica', 'bold'); d.text(String(c[1]).slice(0, 20), x0, y); } else if (c[2]) { d.setLineWidth(0.3); d.line(x0, y, c[2], y); } });
      d.setFontSize(8.5); d.setFont('helvetica', 'normal'); d.text('Folio', 2.5, 57); d.setFont('helvetica', 'bold'); d.setFontSize(11); d.text(e.folio || '—', 13, 57);
      d.setLineWidth(0.35); d.line(56, 3, 56, 57);
      d.setFontSize(9); OXI_ESTADOS.forEach((x, i) => { const y = 8.5 + i * 7; d.setLineWidth(0.4); d.rect(58.5, y - 3.3, 4, 4); d.setFont('helvetica', 'bold'); d.text(x, 64.5, y); });
      d.setFont('helvetica', 'normal'); d.setFontSize(9); d.text('Motivo F. Servicio:', 58.5, 38); d.setLineWidth(0.35); d.line(58.5, 43.5, 97.5, 43.5); d.line(58.5, 49, 97.5, 49);
      const a = barrasB(e.serie), tot = a.reduce((x, y) => x + y, 0), mod = Math.min(39 / tot, 0.5); let xx = 58.5; a.forEach((w, i) => { if (i % 2 === 0) d.rect(xx, 50.8, w * mod, 6.5, 'F'); xx += w * mod; });
    });
    d.save('precintos-oxigeno-' + (equipos.length === 1 ? String(equipos[0].serie).replace(/[^\w-]+/g, '_') : equipos.length + '-balones') + '.pdf');
  }
  function abrirOxigeno(equipos) {
    if (!equipos || !equipos.length) { toast('Precinto', 'No hay balones para imprimir.', 'error'); return; }
    const unico = equipos.length === 1, marc = new Set(unico ? [equipos[0].id] : []), asig = new Map();
    let m = document.getElementById('modal-precinto'); if (!m) { m = document.createElement('div'); m.id = 'modal-precinto'; m.className = 'modal-overlay'; document.body.appendChild(m); }
    const elegidos = () => equipos.filter(e => marc.has(e.id));
    m.innerHTML = '<div class="modal-content pr-modal"><div class="modal-header"><div><span class="text-primary font-bold text-sm">OXÍGENO PORTÁTIL</span><h2>Precinto de control</h2></div><button type="button" class="btn btn-icon close-modal-btn" data-pr="cerrar"><i class="ph ph-x"></i></button></div>' +
      '<div class="modal-body"><p class="sub-text"><b>Elige qué balones imprimir.</b> El N° de serie sale solo; el folio correlativo se asigna al imprimir o descargar. Formato 100×60 mm para la Zebra.</p>' +
      (unico ? '' : '<div class="pr-sel-barra"><button type="button" class="btn btn-outline" data-pr="todos">Marcar todos</button><button type="button" class="btn btn-outline" data-pr="ninguno">Quitar todos</button><span id="pr-cuenta"></span></div>') +
      '<div class="pr-sel-lista">' + equipos.map(e => '<label class="pr-sel"><input type="checkbox" class="pr-ck" data-id="' + esc(e.id) + '"' + (marc.has(e.id) ? ' checked' : '') + '> <b>N° ' + esc(e.serie) + '</b> <small>' + esc(gasTxt(e)) + (e.capacidad ? ' · ' + esc(e.capacidad) : '') + (e.proveedor ? ' · ' + esc(e.proveedor) : '') + '</small></label>').join('') + '</div>' +
      '<label class="pr-reuso"><input type="checkbox" id="pr-reuso" checked> Si el balón ya tiene precinto, reimprimirlo con su mismo folio y el diseño actual</label><div class="pr-vista" id="pr-vista-oxi"></div></div>' +
      '<div class="modal-footer pr-pie-m"><button type="button" class="btn btn-outline" data-pr="cerrar">Cerrar</button><button type="button" class="btn btn-outline" data-pr="pdf"><i class="ph-bold ph-file-pdf"></i> Descargar PDF</button><button type="button" class="btn btn-primary" data-pr="imprimir"><i class="ph-bold ph-printer"></i> Imprimir</button></div></div>';
    m.classList.add('active');
    const refrescar = () => {
      const l = elegidos(), v = m.querySelector('#pr-vista-oxi'), c = m.querySelector('#pr-cuenta');
      if (c) c.textContent = l.length + ' de ' + equipos.length + ' marcados';
      v.innerHTML = l.length ? etiquetaOxiHTML(asig.get(l[0].id) || l[0]) + (l.length > 1 ? '<p class="sub-text">Vista previa del primero (' + l.length + ' etiquetas).</p>' : '') : '<p class="sub-text">Marca al menos un balón para ver y imprimir su precinto.</p>';
      m.querySelectorAll('[data-pr="pdf"],[data-pr="imprimir"]').forEach(b => { b.disabled = !l.length; });
      const bi = m.querySelector('[data-pr="imprimir"]'); if (bi) bi.innerHTML = '<i class="ph-bold ph-printer"></i> Imprimir' + (l.length ? ' (' + l.length + ')' : '');
    };
    refrescar();
    const asignar = async () => {
      const l = elegidos(), faltan = l.filter(e => !asig.has(e.id)); const ch = m.querySelector('#pr-reuso');
      if (faltan.length) { const nuevos = await reservarOxi(faltan, !ch || ch.checked); nuevos.forEach((x, i) => asig.set(faltan[i].id, x)); }
      return l.map(e => asig.get(e.id));
    };
    m.onchange = (e) => { const c = e.target.closest && e.target.closest('.pr-ck'); if (!c) return; c.checked ? marc.add(c.dataset.id) : marc.delete(c.dataset.id); refrescar(); };
    m.onclick = async (e) => {
      const b = e.target.closest('[data-pr]'); if (!b) return; const a = b.dataset.pr;
      if (a === 'cerrar') { m.classList.remove('active'); return; }
      if (a === 'todos' || a === 'ninguno') { equipos.forEach(x => a === 'todos' ? marc.add(x.id) : marc.delete(x.id)); m.querySelectorAll('.pr-ck').forEach(c => { c.checked = marc.has(c.dataset.id); }); refrescar(); return; }
      if (b.disabled || !elegidos().length) return;
      b.disabled = true;
      try { const L = await asignar(); if (a === 'imprimir') imprimirHtml(L.map(etiquetaOxiHTML)); else if (a === 'pdf') await pdfOxigeno(L); refrescar(); }
      catch (err) { console.error('[Precintos]', err); toast('Precinto', 'No se pudo reservar el folio (código PI-02). Revisa la conexión.', 'error'); b.disabled = false; }
    };
  }

  async function bodegasNombres() {
    try { const f = fs(); const s = await f.getDocs(f.collection(db(), 'Bodegas')); const l = []; s.forEach(d => { const n = d.data().name; if (n) l.push(n); }); return l.sort((a, b) => a.localeCompare(b, 'es')); } catch (e) { return []; }
  }
  async function abrir() {
    let m = document.getElementById('modal-precinto');
    if (!m) { m = document.createElement('div'); m.id = 'modal-precinto'; m.className = 'modal-overlay'; document.body.appendChild(m); }
    const bod = await bodegasNombres();
    m.innerHTML = '<div class="modal-content pr-modal"><div class="modal-header"><div><span class="text-primary font-bold text-sm">TOMA DE INVENTARIO</span><h2>Precinto de conteo</h2></div><button type="button" class="btn btn-icon close-modal-btn" data-pr="cerrar"><i class="ph ph-x"></i></button></div>' +
      '<div class="modal-body"><div class="pr-form">' +
      '<label>Bodega<select id="pr-bodega">' + bod.map(b => '<option>' + esc(b) + '</option>').join('') + '</select></label>' +
      '<label>Ubicación / estante<input id="pr-ubic" placeholder="Ej. Estante 3, nivel B"></label>' +
      '<label>Categoría<input id="pr-cat" placeholder="Ej. Fármacos (opcional)"></label>' +
      '<label>Conteo<select id="pr-conteo"><option>1.° conteo</option><option>2.° conteo</option><option>3.° conteo</option></select></label>' +
      '<label>Responsable<input id="pr-resp" value="' + esc(nombreDe(usuario())) + '"></label>' +
      '<label>Cantidad de etiquetas<input id="pr-n" type="number" min="1" max="60" value="1"></label></div>' +
      '<button type="button" class="btn btn-primary" data-pr="generar"><i class="ph-bold ph-tag"></i> Generar folios</button>' +
      '<div id="pr-vista" class="pr-vista"></div></div>' +
      '<div class="modal-footer pr-pie-m"><button type="button" class="btn btn-outline" data-pr="cerrar">Cerrar</button><button type="button" class="btn btn-outline" data-pr="pdf" disabled><i class="ph-bold ph-file-pdf"></i> Descargar PDF</button><button type="button" class="btn btn-primary" data-pr="imprimir" disabled><i class="ph-bold ph-printer"></i> Imprimir</button></div></div>';
    lote = []; m.classList.add('active');
    m.onclick = async (e) => {
      const b = e.target.closest('[data-pr]'); if (!b) return; const a = b.dataset.pr;
      if (a === 'cerrar') m.classList.remove('active');
      else if (a === 'imprimir') imprimir(); else if (a === 'pdf') pdf();
      else if (a === 'generar') {
        const v = (id) => (m.querySelector(id) || {}).value || '';
        const n = Math.max(1, Math.min(60, parseInt(v('#pr-n'), 10) || 1));
        if (!v('#pr-bodega')) { toast('Falta la bodega', 'Elige la bodega que se está contando.', 'error'); return; }
        b.disabled = true; const vista = m.querySelector('#pr-vista'); vista.innerHTML = window.SAR_Progreso ? window.SAR_Progreso.cargando('Reservando folios…') : 'Reservando folios…';
        try {
          lote = await generar({ bodega: v('#pr-bodega'), ubicacion: v('#pr-ubic').trim(), categoria: v('#pr-cat').trim(), conteo: v('#pr-conteo'), responsable: v('#pr-resp').trim() }, n);
          vista.innerHTML = '<p class="sub-text">' + lote.length + ' precinto(s): ' + esc(lote[0].folio) + (lote.length > 1 ? ' a ' + esc(lote[lote.length - 1].folio) : '') + '. Se imprimen a 100×60 mm.</p>' + etiquetaHTML(lote[0]);
          m.querySelectorAll('[data-pr="pdf"],[data-pr="imprimir"]').forEach(x => x.disabled = false);
          toast('Folios listos', lote.length + ' precinto(s) registrados.', 'success');
        } catch (err) { console.error('[Precintos]', err); vista.innerHTML = '<p class="sub-text">No se pudieron reservar los folios (código PI-01). Revisa la conexión.</p>'; }
        b.disabled = false;
      }
    };
  }

  function montarBoton() {
    if (document.getElementById('btn-precinto-abrir')) return;
    const h = document.querySelector('#view-toma-inventario .page-tabs__spacer'); if (!h) return;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'btn-precinto-abrir'; b.className = 'btn btn-outline'; b.innerHTML = '<i class="ph-bold ph-tag"></i> Precinto de conteo';
    b.addEventListener('click', abrir); h.insertAdjacentElement('afterend', b);
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('DOMContentLoaded', montarBoton);
  const api = { barrasB, barrasAuto, barrasSVG, etiquetaOxiHTML, abrirOxigeno, barras, digitos, folio, etiquetaHTML, campos, abrir, imprimir, pdf, ESTADOS };
  if (typeof window !== 'undefined') window.SAR_Precintos = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : {}, typeof document !== 'undefined' ? document : {});
