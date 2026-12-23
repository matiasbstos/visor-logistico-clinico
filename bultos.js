/* ==========================================================================
   BULTOS Y ETIQUETAS (v21.205 · por orden de compra y registro de impresión v21.223)
   Como en el retail (orden → despacho/recepción → bulto): una ORDEN DE COMPRA llega en una RECEPCIÓN (REC-…, la guía)
   y cada caja física es un BULTO con su propio folio BUL-AAAA-NNNNNN y «bulto 3 de 10».
   · Etiqueta Zebra 100×60 mm a página completa: logo Visor, producto, lote, vencimiento, proveedor, OC, recepción,
     fecha, bodega, unidades por caja / cajas / total, «BULTO n / N», QR (teléfono) y código de barras (pistola).
   · Escanear: con la cámara (QR o barras) o con una pistola (escribe el código + Enter).
       – Consultar: qué hay en la caja; abrirla, decir cuánto queda, marcarla vacía.
       – Contar (pistolear): caja cerrada suma sola sus unidades; caja abierta pregunta cuánto queda; no cuenta dos veces la misma.
   Datos (sin reglas nuevas): Contadores/bulto-<folio> (tipo 'bulto'), correlativo en Contadores/correlativo-bultos-AAAA,
   conteos en Contadores/conteo-bultos-<fecha>.
   v21.281: «Sacar unidades»: Contadores/bulto-UNI-AAAA-NNNNNN (nivel 'unidad', mismo contador), marca de idempotencia
   Contadores/saca-<id> y cada evento de la caja en Contadores/evbulto-<id> (tipo 'evento-bulto', delta 0). No mueve stock.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v) || 0;
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const usuario = () => { const a = window.firebaseAuth; return (a && a.currentUser && a.currentUser.email) || ''; };
  const toast = (t, m, k) => { if (typeof window.showToast === 'function') window.showToast(t, m, k || 'info'); };
  const hoyISO = () => new Date().toISOString().slice(0, 10);
  const fechaCL = (iso) => {
    const s = String(iso || '');
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    m = /^(\d{4})-(\d{2})$/.exec(s);
    if (m) return `${m[2]}/${m[1]}`;
    return s;
  };
  const URL_APP = 'https://sarinventario.web.app/';
  /** v21.281: etiqueta de UNIDAD (UNI-AAAA-NNNNNN): una unidad que se sacó de una caja. No es una caja: no suma, no se cuenta ni se despacha como caja. */
  const esUnidad = (b) => !!b && b.nivel === 'unidad';
  /** v21.286 + v21.340: etiqueta anulada (ANULADO / ANULADA / anulado: true): no es stock activo ni se lista. */
  const anulado = (b) => !!b && (b.anulado === true || ['ANULADO', 'ANULADA'].includes(String(b.estado || '').toUpperCase()));
  const mensajeAnulado = (b) => {
    const fo = (b && b.folio) || 'Etiqueta';
    const rep = b && b.reemplazadoPor ? ` · reemplazada por ${b.reemplazadoPor}` : '';
    const mot = b && b.motivoAnulacion ? ` (${b.motivoAnulacion})` : '';
    return `${fo} fue anulada y no se puede utilizar${rep}${mot}.`;
  };
  const esInteriorOUnidad = (b) => !!b && (b.nivel === 'interior' || b.nivel === 'unidad');
  const K_FMT_ETQ = 'sar_bultos_formato_etq';
  const normalizarFormato = (fmt) => (/50\s*[x×]\s*30|compact|intern/i.test(String(fmt || '')) ? '50x30' : '100x60');
  function formatoPreferido() {
    try { const v = localStorage.getItem(K_FMT_ETQ); return v ? normalizarFormato(v) : '100x60'; } catch (e) { return '100x60'; }
  }
  function guardarFormatoPreferido(fmt) {
    const f = normalizarFormato(fmt);
    try { localStorage.setItem(K_FMT_ETQ, f); } catch (e) { /* sin almacenamiento */ }
    return f;
  }
  function formatoSugeridoPara(lista, prefManual) {
    if (prefManual) return normalizarFormato(prefManual);
    const arr = Array.isArray(lista) ? lista.filter(Boolean) : [];
    if (arr.length) {
      if (arr.every(esInteriorOUnidad)) return '50x30';
      if (arr.every(b => !esInteriorOUnidad(b))) return '100x60';
    }
    return formatoPreferido();
  }
  function dividirPorFormato(lista) {
    const arr = Array.isArray(lista) ? lista.filter(Boolean) : [];
    return {
      maestras: arr.filter(b => !esInteriorOUnidad(b)),
      interiores: arr.filter(b => b.nivel === 'interior'),
      unidades: arr.filter(esUnidad)
    };
  }
  const C128_LOCAL = ["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];
  /** Code 128 automático (v21.340): alterna entre Subset B y Subset C para pares numéricos. */
  function code128Auto(texto) {
    if (window.SAR_Precintos && typeof window.SAR_Precintos.barrasAuto === 'function') {
      return window.SAR_Precintos.barrasAuto(texto);
    }
    const s = String(texto == null ? '' : texto).replace(/[^\x20-\x7E]/g, '');
    if (!s) return code128Auto('00');
    const digSeg = (pos) => { let n = 0; while (pos + n < s.length && s.charCodeAt(pos + n) >= 48 && s.charCodeAt(pos + n) <= 57) n++; return n; };
    const cods = []; let i = 0;
    const d0 = digSeg(0);
    let modoC = (d0 >= 4) || (d0 === s.length && d0 >= 2 && d0 % 2 === 0);
    cods.push(modoC ? 105 : 104);
    while (i < s.length) {
      if (modoC) {
        if (digSeg(i) >= 2) { cods.push(Number(s.slice(i, i + 2))); i += 2; }
        else { cods.push(100); modoC = false; }
      } else {
        const d = digSeg(i);
        if ((d >= 6) || (d >= 4 && i + d === s.length && d % 2 === 0)) { cods.push(99); modoC = true; }
        else if (d >= 5 && i + d === s.length && d % 2 === 1) { cods.push(s.charCodeAt(i) - 32); i++; cods.push(99); modoC = true; }
        else { cods.push(s.charCodeAt(i) - 32); i++; }
      }
    }
    let suma = cods[0];
    for (let k = 1; k < cods.length; k++) suma += cods[k] * k;
    cods.push(suma % 103, 106);
    return cods.map(c => C128_LOCAL[c]).join('').split('').map(Number);
  }
  function barrasSVGAuto(texto, alto) {
    const P = window.SAR_Precintos;
    if (P && typeof P.barrasSVG === 'function') return P.barrasSVG(texto, alto || 26, 'auto');
    const a = code128Auto(texto), total = a.reduce((x, y) => x + y, 0); let x = 0, r = '';
    a.forEach((w, i) => { if (i % 2 === 0) r += '<rect x="' + x + '" y="0" width="' + w + '" height="' + (alto || 26) + '"/>'; x += w; });
    return '<svg class="pr-bar" viewBox="0 0 ' + total + ' ' + (alto || 26) + '" preserveAspectRatio="none" aria-label="Código de barras ' + esc(texto) + '"><g fill="#000">' + r + '</g></svg>';
  }
  const bodegaActualDe = (b) => String((b && (b.bodegaActual || b.bodega)) || '').trim();
  const ubicacionActualDe = (b) => {
    const u = b && b.ubicacionActual;
    if (u && typeof u === 'object' && String(u.codigo || '').trim()) {
      return { codigo: String(u.codigo).trim(), ruta: String(u.ruta || u.codigo).trim() };
    }
    return null;
  };
  const codigoSARValido = (v) => {
    const s = String(v == null ? '' : v).trim().toUpperCase();
    return s && s !== '#N/A' && s !== 'N/A' ? s : '';
  };
  const normUbic = (u) => {
    if (u && typeof u === 'object' && String(u.codigo || '').trim()) {
      return { codigo: String(u.codigo).trim(), ruta: String(u.ruta || u.codigo).trim() };
    }
    if (typeof u === 'string' && u.trim()) return { codigo: u.trim(), ruta: u.trim() };
    return null;
  };
  /** v21.238: unidades que aporta una etiqueta al total (las cajas interiores ya están dentro de su caja grande; las UNI ya se restaron de su caja) */
  const uds = (b) => b && (b.nivel === 'interior' || b.nivel === 'unidad') ? 0 : num(b && b.inicial != null ? b.inicial : b && b.contenido);
  const grandes = (l) => (l || []).filter(b => b.nivel !== 'interior' && b.nivel !== 'unidad');

  // ---------------- lógica pura ----------------
  /** «CAJA X 100», «CAJA DE 50 UNIDADES», «X100», «CAJA 100 UNIDADES» → 100 (unidades por caja sugeridas). */
  function sugerirPorCaja(desc) {
    const t = String(desc || '').toUpperCase();
    const m = /CAJA\s*(?:X|DE|CON)?\s*(\d{1,5})/.exec(t) || /(?:^|\s)X\s*(\d{2,5})\s*(?:UN|UNIDADES|U\.?)?(?:\s|$)/.exec(t) || /(\d{2,5})\s*(?:UNIDADES|UN\.?|UDS?)\b/.exec(t);
    const n = m ? Number(m[1]) : 0; return n > 1 && n < 100000 ? n : 0;
  }
  /** Reparte el total en cajas: [50, 50, …, resto]. */
  function repartirCajas(total, porCaja) {
    const t = Math.max(0, Math.floor(num(total))), p = Math.max(1, Math.floor(num(porCaja))); if (!t) return [];
    const out = []; for (let r = t; r > 0; r -= p) out.push(Math.min(p, r)); return out;
  }
  /** Reparte el total en N cajas contadas (lo más parejo posible): 2200 en 10 → 10 × 220; 105 en 10 → 5 × 11 y 5 × 10. */
  function repartirEnCajas(total, cajas) {
    const t = Math.max(0, Math.floor(num(total))), c = Math.max(0, Math.floor(num(cajas))); if (!t || !c) return [];
    const n = Math.min(c, t), base = Math.floor(t / n), resto = t % n; return Array.from({ length: n }, (_, i) => base + (i < resto ? 1 : 0));
  }
  /** Folio ↔ código de barras (solo dígitos, Code 128 C): BUL-2026-000123 ↔ 2026000123. */
  const digitos = (folio) => String(folio || '').replace(/\D/g, '');
  /** Lo que se lee (QR con URL, texto del folio o dígitos de la pistola) → folio.
   *  v21.281: acepta UNI-AAAA-NNNNNN y quita el prefijo AIM que algunas pistolas anteponen (]C0, ]A0…).
   *  Con solo 10 dígitos devuelve BUL (BUL y UNI comparten contador: el mismo número es una u otra); leerLeido prueba las dos. */
  const sinAIM = (t) => String(t || '').trim().replace(/^\][A-Za-z]\d/, '');
  /* v21.306 (Ingresos sin OC, DECISIONES 4.337): la lectura COMPLETA tiene que ser un folio (anclado): BUL/UNI-AAAA-NNNNNN, 10 dígitos
     o el enlace del QR (…#bulto=…, …#t=… / #tag=… de los tags). Antes bastaba con 10 dígitos en cualquier parte (un GTIN, «REF 1234567890»,
     «123-456-7890» o «XBUL-2026-0001234» pasaban por folio). El año debe ser razonable (2024 al próximo). */
  const anioFolioOk = (a) => { const n = Number(a); return n >= 2024 && n <= new Date().getFullYear() + 1; };
  function folioDe(leido) {
    let t = sinAIM(leido); const q = /^\S*?[#?&](?:bulto|t|tag)=([A-Za-z0-9-]+)$/i.exec(t); if (q) t = q[1];
    const m = /^(BUL|UNI|INT)-?(\d{4})-?(\d{6})$/i.exec(t); if (m) return anioFolioOk(m[2]) ? `${m[1].toUpperCase()}-${m[2]}-${m[3]}` : '';
    return /^\d{10}$/.test(t) && anioFolioOk(t.slice(0, 4)) ? `BUL-${t.slice(0, 4)}-${t.slice(4)}` : '';
  }
  /** v21.281: folios que puede ser una lectura: con prefijo escrito, solo ese; con 10 dígitos, primero BUL y después UNI. */
  function foliosPosibles(leido) {
    const f = folioDe(leido); if (!f) return [];
    return /(BUL|UNI|INT)-?\d{4}-?\d{6}/i.test(sinAIM(leido)) ? [f] : [f, 'UNI-' + f.slice(4)];
  }
  /** Conteo por bultos: suma por producto|lote|bodega (cerrada = su contenido; abierta = lo que se informó). */
  function resumirConteo(leidos) {
    const m = new Map();
    (leidos || []).forEach(b => { const k = [norm(b.nombre), b.lote || 'S/L', b.bodega || ''].join('|'); const e = m.get(k) || { nombre: b.nombre, lote: b.lote || 'S/L', vence: b.vence || '', bodega: b.bodega || '', cajas: 0, abiertas: 0, unidades: 0, insumoId: b.insumoId || '' }; e.cajas++; if (b.estado === 'ABIERTA') e.abiertas++; e.unidades += num(b.contado != null ? b.contado : b.contenido); m.set(k, e); });
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  // ---------------- librerías (QR y PDF) ----------------
  let qrLib = null;
  function cargarQR() {
    if (window.qrcode) return Promise.resolve(window.qrcode); if (qrLib) return qrLib;
    const urls = ['https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js', 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js'];
    qrLib = new Promise((ok, mal) => { const prueba = (i) => { if (i >= urls.length) { qrLib = null; mal(new Error('No se pudo cargar el generador de QR (revisa la conexión).')); return; } const s = document.createElement('script'); s.src = urls[i]; s.onload = () => window.qrcode ? ok(window.qrcode) : prueba(i + 1); s.onerror = () => prueba(i + 1); document.head.appendChild(s); }; prueba(0); });
    return qrLib;
  }
  function matrizQR(texto) { const q = window.qrcode(0, 'M'); q.addData(texto); q.make(); const n = q.getModuleCount(), m = []; for (let r = 0; r < n; r++) { m.push([]); for (let c = 0; c < n; c++) m[r].push(q.isDark(r, c)); } return m; }
  let logoPNG = null;
  function cargarLogo() {
    if (logoPNG) return Promise.resolve(logoPNG);
    return new Promise(ok => { const im = new Image(); im.onload = () => { try { const c = document.createElement('canvas'); c.width = 560; c.height = 175; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); logoPNG = { d: c.toDataURL('image/jpeg', 0.92), r: 640 / 200 }; ok(logoPNG); } catch (e) { ok(null); } }; im.onerror = () => ok(null); im.src = 'assets/logo/horizontal.svg'; });
  }

  // ---------------- etiqueta PDF 100×60 (página completa) ----------------
  /** 4.343: fecha que se imprime como «RECIBIDO»: la de recepción; si no hay, la de creación de la etiqueta (o hoy). */
  const fechaEtiqueta = (b) => String((b && (b.fechaRecepcion || b.creadoEn || b.en)) || hoyISO()).slice(0, 10);
  /** 4.343: línea de origen bajo la cantidad: OC · REC · proveedor (los identificadores antes que el nombre largo). */
  const lineaOrigen = (b) => [b.oc ? 'OC ' + b.oc : '', b.rec, b.proveedor].filter(Boolean).join(' · ');
  async function pdf(lista, nombreArchivo, opc) {
    const J = window.jspdf && window.jspdf.jsPDF; if (!J) throw new Error('La librería de PDF aún no carga; intenta de nuevo en unos segundos.');
    const o = opc || {};
    const fmt = normalizarFormato(o.formato || '100x60');
    const incBod = Boolean(o.incluirBodega);
    const ajusta = (d, t, ancho) => {
      const s0 = String(t == null ? '' : t);
      if (d.getTextWidth(s0) <= ancho) return s0;
      let x = s0;
      while (x.length > 3 && d.getTextWidth(x.replace(/\s*$/, '') + '…') > ancho) x = x.slice(0, -1);
      return x.replace(/\s*$/, '') + '…';
    };

    if (fmt === '50x30') {
      /* v21.340: Etiqueta compacta/interna 50×30 mm horizontal (203 dpi) con Code 128 Auto Subset C, quiet zone >= 3.5 mm y SIN QR. */
      const d = new J({ orientation: 'landscape', unit: 'mm', format: [50, 30] });
      const QZ_MIN = 3.5, ANCHO_UTIL = 50 - 2 * QZ_MIN; // 43 mm útiles
      let minQZ = Infinity;
      lista.forEach((b, k) => {
        if (k) d.addPage([50, 30], 'landscape');
        d.setTextColor(0); d.setDrawColor(0);
        const interior = b.nivel === 'interior', unidad = esUnidad(b);
        const sar = codigoSARValido(b.codigoSAR);
        const cantU = num(b.inicial != null ? b.inicial : b.contenido);
        const bodImp = (incBod || b.incluirBodega === true) ? bodegaActualDe(b) : '';
        // Cabecera: emblema monocromo compacto Visor (3,1×3,1 mm) + codigoSAR izquierda + cantidad/índice derecha
        if (typeof d.lines === 'function' && typeof d.setFillColor === 'function') {
          const lx = 2.0, ly = 1.1, ls = 3.1;
          d.setFillColor(0);
          d.lines([
            [0.38 * ls, 0.22 * ls], [0, 0.44 * ls], [-0.38 * ls, 0.22 * ls],
            [-0.38 * ls, -0.22 * ls], [0, -0.44 * ls]
          ], lx + 0.50 * ls, ly + 0.06 * ls, [1, 1], 'F', true);
          d.setFillColor(255);
          d.lines([[0.12 * ls, 0], [0, 0.38 * ls], [-0.12 * ls, 0]], lx + 0.44 * ls, ly + 0.31 * ls, [1, 1], 'F', true);
          d.lines([[0.38 * ls, 0], [0, 0.12 * ls], [-0.38 * ls, 0]], lx + 0.31 * ls, ly + 0.44 * ls, [1, 1], 'F', true);
          d.setFillColor(0);
        }
        d.setFont('helvetica', 'bold');
        d.setFontSize(7.5);
        const cabIzq = sar || (interior ? 'INTERIOR' : (unidad ? 'UNIDAD' : 'BULTO'));
        d.text(ajusta(d, cabIzq, 21), 5.8, 3.8);
        d.setFontSize(7);
        const cabDer = interior
          ? `INT ${num(b.n)}/${num(b.de)} · ${cantU} u.`
          : unidad
            ? `UNI ${num(b.n)}/${num(b.de)} · ${cantU} u.`
            : `${cantU} u.${num(b.de) > 1 ? ` · ${num(b.n)}/${num(b.de)}` : ''}`;
        d.text(ajusta(d, cabDer, 21), 48, 3.8, { align: 'right' });
        d.setLineWidth(0.25); d.line(2, 5.0, 48, 5.0);
        // Centro: nombre máx. 2 líneas con truncado limpio
        const nomT = String(b.nombre || '').toUpperCase();
        let tam = 7.5; d.setFontSize(tam);
        let nom = d.splitTextToSize(nomT, 46);
        if (nom.length > 2) {
          tam = 6.8; d.setFontSize(tam);
          nom = d.splitTextToSize(nomT, 46);
          if (nom.length > 2) {
            nom = nom.slice(0, 2);
            nom[1] = ajusta(d, nom[1].replace(/\s*\S*$/, ''), 45.5);
          }
        }
        const paso = tam === 7.5 ? 3.1 : 2.85;
        d.text(nom, 2, 7.9);
        // Línea compacta Lote y Vto (sin logo, proveedor ni OC)
        d.setFontSize(6.5);
        const izqLote = `Lote ${b.lote || 'S/L'}${bodImp ? ' · ' + bodImp : ''}`;
        d.text(ajusta(d, izqLote, 28), 2, 14.8);
        d.text(`Vto ${b.vence ? fechaCL(b.vence) : '—'}`, 48, 14.8, { align: 'right' });
        // Pie a ancho completo: Code 128 Auto (Subset C para pares numéricos), quiet zone >= 3.5 mm por lado, SIN QR
        const folioTxt = String(b.folio || '').trim();
        const a = code128Auto(folioTxt || digitos(b.folio));
        const tot = a.reduce((s2, w) => s2 + w, 0) || 1;
        const mod = Math.min(0.375, ANCHO_UTIL / tot);
        const anchoBar = tot * mod;
        const x0 = (50 - anchoBar) / 2;
        if (x0 < minQZ) minQZ = x0;
        let xx = x0;
        a.forEach((w, i) => { if (i % 2 === 0) d.rect(xx, 16.4, w * mod, 9.0, 'F'); xx += w * mod; });
        d.setFont('helvetica', 'bold'); d.setFontSize(7);
        d.text(folioTxt, 25, 28.4, { align: 'center' });
      });
      const nom = nombreArchivo || ('bultos-50x30-' + lista[0].folio + (lista.length > 1 ? '_a_' + lista[lista.length - 1].folio : '') + '.pdf');
      const blob = d.output('blob');
      const meta50 = { bytes: blob.size, paginas: lista.length, formato: '50x30', sinQR: true, conLogo: true, quietZoneMm: Number((isFinite(minQZ) ? minQZ : QZ_MIN).toFixed(2)) };
      if (o.soloMeta) return { ...meta50, blob };
      if (o.soloBlob) return blob;
      const url = URL.createObjectURL(blob), w = window.open(url, '_blank');
      if (!w) d.save(nom); setTimeout(() => URL.revokeObjectURL(url), 120000);
      return meta50;
    }

    await cargarQR(); const logo = await cargarLogo(), P = window.SAR_Precintos;
    const d = new J({ orientation: 'landscape', unit: 'mm', format: [100, 60] });
    /* v21.238: etiqueta «tipo tienda»: descripción grande, cantidad grande y código de barras ancho para la pistola.
       Caja grande: «1000 u. = 20 cajas × 50». Caja interior: «50 u.» y a qué caja grande pertenece. */
    /* módulo entero de 5 puntos a 203 dpi (0,625 mm) y zona libre de 10 módulos a cada lado (la pistola láser la necesita) */
    const PUNTO = 25.4 / 203, MOD = 5 * PUNTO;
    const barras = (b, y, h) => { if (!(P && P.barras)) return 0; const a = P.barras(digitos(b.folio)), tot = a.reduce((s2, w) => s2 + w, 0), mod = Math.min(MOD, Math.max(1, Math.floor(66 / tot / PUNTO)) * PUNTO), x0 = Math.round((3 + 10 * mod) / PUNTO) * PUNTO;   /* v21.242: cada borde de barra cae justo en un punto de la impresora */ let xx = x0; a.forEach((w, i) => { if (i % 2 === 0) d.rect(xx, y, w * mod, h, 'F'); xx += w * mod; }); return (x0 + xx) / 2; };
    const qr = (b, x0, y0, lado) => { const m = matrizQR(URL_APP + '#bulto=' + b.folio), cel = lado / m.length; m.forEach((fila, r) => fila.forEach((on, c) => { if (on) d.rect(x0 + c * cel, y0 + r * cel, cel + 0.02, cel + 0.02, 'F'); })); };
    lista.forEach((b, k) => {
      if (k) d.addPage([100, 60], 'landscape');
      d.setTextColor(0); d.setDrawColor(0);
      const interior = b.nivel === 'interior', unidad = esUnidad(b);   /* v21.281: la UNI usa la MISMA plantilla (regla del usuario): solo cambian los textos */
      if (logo) d.addImage(logo.d, 'JPEG', 3, 2.2, 18, 18 / logo.r, 'logo', 'FAST');
      d.setFont('helvetica', 'bold'); d.setFontSize(7);
      const etqTipo = unidad ? 'UNIDAD' : interior
        ? `CAJA ${num(b.padreN)}/${num(b.padreDe)} · INTERIOR${b.estado === 'ABIERTA' ? ' · ABIERTA' : ''}`
        : (b.estado === 'ABIERTA' ? 'CAJA · ABIERTA' : 'CAJA');
      d.text(etqTipo, 97, 4.4, { align: 'right' });
      d.setFontSize(13); d.text(`${b.n} / ${b.de}`, 97, 9.4, { align: 'right' });
      /* Bloque 4 LPN: codigoSAR destacado en cabecera junto a fecha de recepción (siempre < y 11 y >= 7 pt en negrita) */
      const sar = codigoSARValido(b.codigoSAR);
      if (sar) {
        d.setFontSize(9); d.text(sar, 50, 5.1, { align: 'center' });
        d.setFontSize(7.5); d.text(`RECIBIDO ${fechaCL(fechaEtiqueta(b))}`, 50, 9.6, { align: 'center' });
      } else {
        d.setFontSize(9); d.text(`RECIBIDO ${fechaCL(fechaEtiqueta(b))}`, 50, 8.6, { align: 'center' });
      }
      d.setLineWidth(0.35); d.line(3, 11, 97, 11);
      // descripción grande (como etiqueta de tienda)
      const nomT = String(b.nombre || '').toUpperCase(); let tam = 12; d.setFontSize(tam); let nom = d.splitTextToSize(nomT, 94);
      if (nom.length > 2) { tam = 10; d.setFontSize(tam); nom = d.splitTextToSize(nomT, 94); if (nom.length > 3) { nom = nom.slice(0, 3); nom[2] = nom[2].replace(/\s*\S*$/, '') + '…'; } }
      const paso = tam === 12 ? 4.6 : 3.9; d.text(nom, 3, 16); let y = 16 + nom.length * paso;
      d.setFontSize(8.5);
      const izqLote = `Lote ${b.lote || 'S/L'}${b.elaboracion ? ' · Elab ' + fechaCL(b.elaboracion) : ''}`;
      d.text(izqLote, 3, y); d.text(`Vence ${b.vence ? fechaCL(b.vence) : '—'}`, 97, y, { align: 'right' }); y += 1.5;
      // cantidad grande
      const cant = `${num(b.inicial != null ? b.inicial : b.contenido)} u.`; d.setFontSize(24); d.text(cant, 3, y + 9); const finCant = 3 + d.getTextWidth(cant) + 4;
      d.setFontSize(7.5);   /* 4.343: todo en negrita (el trazo normal sale cortado en la térmica de 203 dpi); nada bajo 7 pt */
      /* Bloque 4 LPN: bodega actual desactivada por defecto; solo se imprime si opc.incluirBodega (o b.incluirBodega) es true */
      const bodImp = (incBod || b.incluirBodega === true) ? bodegaActualDe(b) : '';
      const det = unidad
        ? [b.padre ? `${b.enCaja ? 'Va dentro de' : 'de'} ${b.padre}${num(b.padreDe) ? ` · ${b.enCaja ? 'subcaja' : 'caja'} ${num(b.padreN)}/${num(b.padreDe)}` : ''}` : 'Unidad suelta (sin caja)', `Emitida ${fechaCL(String(b.creadoEn || b.en || '').slice(0, 10))}${bodImp ? ' · ' + bodImp : ''}`]
        : interior
        ? [`Va dentro de ${b.padre || 'la caja grande'}${b.estado === 'ABIERTA' ? ' (abierta)' : ''}`, bodImp || `Caja interior ${num(b.n)} de ${num(b.de)}`]
        : [b.estructuraTexto ? `= ${b.estructuraTexto}` : (b.subcajas ? `= ${num(b.subcajas)} cajas interiores × ${num(b.porSubcaja)} u.` : `${num(b.porCaja)} u. por caja · ${num(b.de)} caja${num(b.de) === 1 ? '' : 's'}`), `Total en cajas: ${num(b.totalGrupo)} u.${bodImp ? ' · ' + bodImp : ''}`];
      det.filter(Boolean).forEach((t, i) => d.text(ajusta(d, t, 97 - finCant), 97, y + 4.2 + i * 3.4, { align: 'right' }));
      y += 12;
      { const inf = lineaOrigen(b); if (inf) { d.setFontSize(7); d.text(ajusta(d, inf, y > 39.5 ? 77.5 : 94), 3, y); } }   /* con nombre de 3 líneas la línea baja hasta el QR (y 41,5): se recorta antes de él */   /* 4.324: la caja interior también lleva proveedor y OC, en la misma posición que la caja grande; 4.343: OC y REC primero (el proveedor largo es lo que se recorta) */
      // código de barras (pistola) + QR chico (teléfono)
      const cx = barras(b, 44, 10.5) || 40; qr(b, 81.5, 41.5, 15.5);
      d.setFont('helvetica', 'bold'); d.setFontSize(7.5); d.text(b.folio, cx, 57.6, { align: 'center' });
    });
    const nom = nombreArchivo || ('bultos-' + lista[0].folio + (lista.length > 1 ? '_a_' + lista[lista.length - 1].folio : '') + '.pdf');
    const blob = d.output('blob'); if (o.soloBlob) return blob;
    const url = URL.createObjectURL(blob), w = window.open(url, '_blank');
    if (!w) d.save(nom); setTimeout(() => URL.revokeObjectURL(url), 120000);
    return { bytes: blob.size, paginas: lista.length, formato: '100x60', sinQR: false };
  }

  // ---------------- datos ----------------
  const ref = (folio) => fs().doc(fs().collection(db(), 'Contadores'), 'bulto-' + folio);
  async function leer(folio) { const s = await fs().getDoc(ref(folio)); return s.exists() ? s.data() : null; }
  /** v21.249 (Howard): un tag «CONTADO» (estado TAG) usa un folio BUL pero aún no es una caja: no se cuenta ni se despacha. */
  const esTag = (b) => !!b && b.tipo === 'tag-conteo';
  const avisoTag = (folio) => `N° ${String(folio || '').slice(-6)} es un tag CONTADO: todavía no es una caja.`;
  async function guardar(b, cambios, accion, det) {
    /* v21.223: relee la caja antes de escribir (otro equipo pudo abrirla, contarla o imprimirla) para no pisar su historial */
    try { const fr = await Promise.race([leer(b.folio), new Promise(r => setTimeout(() => r(null), 2500))]); if (fr) Object.assign(b, fr); } catch (e) { /* sin conexión: sigue con lo local */ }
    if (typeof cambios === 'function') cambios = cambios(b);
    if (cambios.estado === 'ABIERTA' && !b.abiertaEn && !cambios.abiertaEn) cambios = { ...cambios, abiertaEn: new Date().toISOString(), abiertaPor: usuario() };   /* v21.281: «Abierta el … por …» */
    const h = (b.historial || []).concat([{ accion, por: usuario(), en: new Date().toISOString(), ...(cambios.contenido != null ? { contenido: cambios.contenido } : {}), ...(det || {}) }]).slice(-40);
    const x = { ...cambios, historial: h, actualizado: new Date().toISOString() };
    await Promise.race([fs().setDoc(ref(b.folio), x, { merge: true }), new Promise(r => setTimeout(r, 2500))]); Object.assign(b, x); invalidarCacheBultos(); return b;
  }
  /** Crea los bultos de un grupo (mismo producto, lote y vencimiento) con folios correlativos reservados de una vez. */
  /** v21.238: plan de cajas: [{q, hijos:[q…]}] (cajas grandes y, si se indica, sus cajas interiores). Puro. */
  function planCajas(g) {
    const cajas = num(g.cajas) > 0 ? repartirEnCajas(g.total, g.cajas) : repartirCajas(g.total, g.porCaja), sub = Math.floor(num(g.subPor));
    const permEq = !!(g && g.permitirSubIgualCaja);
    const conUni = !!(g && g.etiquetarUnidades) && sub > 1;
    return cajas.map(q => {
      const hijos = sub > 0 && (permEq ? sub <= q : sub < q) ? repartirCajas(q, sub) : [];
      const unidadesPorHijo = (conUni && hijos.length && sub < q) ? hijos.slice() : [];
      return { q, hijos, unidadesPorHijo };
    });
  }

  // ---------------- guías visuales SVG animadas de empaque y resumen explícito (v21.347 + 3 niveles v21.348) ----------------
  /** Puro: estado reactivo del diagrama SVG para «Unidades por etiqueta interior». */
  function estadoGuiaInterior(uInterior, etiquetarUnidades, porCaja) {
    const u = Math.floor(num(uInterior));
    const pc = Math.floor(num(porCaja));
    if (etiquetarUnidades && u > 1 && (!(pc > 0) || u < pc)) return '3niveles';
    if (u <= 0) return 'cero';
    if (u === 1) return 'uno';
    return 'grupo';
  }
  /** Puro: texto de ejemplo claro para cada uno de los 3 campos de empaque. */
  function ejemploGuiaEmpaque(tipo) {
    if (tipo === 'cajas') return 'Ej.: <code>9</code> si recibes 9 cajas cerradas (9 etiquetas grandes)';
    if (tipo === 'porCaja') return 'Ej.: <code>25</code> si cada caja trae 25 u. (no el total)';
    return 'Ej.: <code>1</code> = 1 etiqueta por unidad · <code>0</code> = solo caja grande';
  }
  /** Puro: diagrama SVG lineal + CSS puro (sin emojis, paleta clínica Visor) para empaque físico. */
  function htmlGuiaEmpaque(tipo, opc) {
    const o = opc || {};
    const idAttr = o.id ? ` id="${esc(o.id)}"` : '';
    if (tipo === 'cajas') {
      return `<div class="emp-guia emp-guia--cajas"${idAttr} aria-hidden="true">` +
        `<svg viewBox="0 0 132 48" fill="none" xmlns="http://www.w3.org/2000/svg">` +
        `<rect class="emp-svg-box-1" x="6" y="10" width="34" height="30" rx="3" fill="#ffffff" stroke="#94a3b8" stroke-width="1.6"/><line x1="6" y1="18" x2="40" y2="18" stroke="#94a3b8" stroke-width="1.2"/>` +
        `<rect class="emp-svg-tag-1" x="13" y="23" width="20" height="11" rx="1.8" fill="#e2e8f0" stroke="#64748b" stroke-width="1.2"/><line x1="16" y1="27" x2="30" y2="27" stroke="#ffffff" stroke-width="1.3"/><line x1="16" y1="30.5" x2="26" y2="30.5" stroke="#ffffff" stroke-width="1.1"/>` +
        `<rect class="emp-svg-box-2" x="49" y="10" width="34" height="30" rx="3" fill="#ffffff" stroke="#94a3b8" stroke-width="1.6"/><line x1="49" y1="18" x2="83" y2="18" stroke="#94a3b8" stroke-width="1.2"/>` +
        `<rect class="emp-svg-tag-2" x="56" y="23" width="20" height="11" rx="1.8" fill="#e2e8f0" stroke="#64748b" stroke-width="1.2"/><line x1="59" y1="27" x2="73" y2="27" stroke="#ffffff" stroke-width="1.3"/><line x1="59" y1="30.5" x2="69" y2="30.5" stroke="#ffffff" stroke-width="1.1"/>` +
        `<rect class="emp-svg-box-3" x="92" y="10" width="34" height="30" rx="3" fill="#ffffff" stroke="#94a3b8" stroke-width="1.6"/><line x1="92" y1="18" x2="126" y2="18" stroke="#94a3b8" stroke-width="1.2"/>` +
        `<rect class="emp-svg-tag-3" x="99" y="23" width="20" height="11" rx="1.8" fill="#e2e8f0" stroke="#64748b" stroke-width="1.2"/><line x1="102" y1="27" x2="116" y2="27" stroke="#ffffff" stroke-width="1.3"/><line x1="102" y1="30.5" x2="112" y2="30.5" stroke="#ffffff" stroke-width="1.1"/>` +
        `<text x="23" y="8" text-anchor="middle" font-size="7.5" font-weight="700" fill="#132c52">1</text>` +
        `<text x="66" y="8" text-anchor="middle" font-size="7.5" font-weight="700" fill="#132c52">2</text>` +
        `<text x="109" y="8" text-anchor="middle" font-size="7.5" font-weight="700" fill="#132c52">3</text>` +
        `</svg></div>`;
    }
    if (tipo === 'porCaja') {
      return `<div class="emp-guia emp-guia--porcaja"${idAttr} aria-hidden="true">` +
        `<svg viewBox="0 0 132 48" fill="none" xmlns="http://www.w3.org/2000/svg">` +
        `<path d="M28 11 L36 5 H96 L104 11" stroke="#94a3b8" stroke-width="1.5" stroke-linejoin="round"/>` +
        `<rect x="28" y="11" width="76" height="33" rx="3" fill="#ffffff" stroke="#132c52" stroke-width="1.6"/>` +
        `<rect class="emp-svg-in" x="35" y="16" width="13" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `<rect class="emp-svg-in" x="51" y="16" width="13" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `<rect class="emp-svg-in" x="67" y="16" width="13" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `<rect class="emp-svg-in" x="83" y="16" width="14" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `<rect class="emp-svg-in" x="35" y="29" width="13" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `<rect class="emp-svg-in" x="51" y="29" width="13" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `<rect class="emp-svg-in" x="67" y="29" width="13" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `<rect class="emp-svg-in" x="83" y="29" width="14" height="10" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.2"/>` +
        `</svg></div>`;
    }
    const est = estadoGuiaInterior(o.valor != null ? o.valor : 0, !!o.etiquetarUnidades, o.porCaja);
    return `<div class="emp-guia emp-guia--interior"${idAttr} data-emp-estado="${esc(est)}" aria-hidden="true">` +
      `<svg class="emp-st emp-st--cero" viewBox="0 0 132 48" fill="none" xmlns="http://www.w3.org/2000/svg">` +
      `<rect x="34" y="8" width="64" height="34" rx="3.5" fill="#ffffff" stroke="#132c52" stroke-width="1.6"/>` +
      `<line x1="34" y1="16" x2="98" y2="16" stroke="#94a3b8" stroke-width="1.2"/>` +
      `<rect x="46" y="21" width="40" height="14" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.3"/>` +
      `<line x1="51" y1="26" x2="81" y2="26" stroke="#132c52" stroke-width="1.5"/>` +
      `<line x1="51" y1="30.5" x2="71" y2="30.5" stroke="#64748b" stroke-width="1.2"/>` +
      `</svg>` +
      `<svg class="emp-st emp-st--uno" viewBox="0 0 132 48" fill="none" xmlns="http://www.w3.org/2000/svg">` +
      `<rect x="10" y="22" width="22" height="20" rx="2.5" fill="#ffffff" stroke="#132c52" stroke-width="1.4"/>` +
      `<rect class="emp-svg-m-1" x="12" y="8" width="18" height="10" rx="1.6" fill="#dbeafe" stroke="#64748b" stroke-width="1.2"/><line x1="21" y1="18" x2="21" y2="22" stroke="#2563eb" stroke-width="1.2"/>` +
      `<rect x="40" y="22" width="22" height="20" rx="2.5" fill="#ffffff" stroke="#132c52" stroke-width="1.4"/>` +
      `<rect class="emp-svg-m-2" x="42" y="8" width="18" height="10" rx="1.6" fill="#dbeafe" stroke="#64748b" stroke-width="1.2"/><line x1="51" y1="18" x2="51" y2="22" stroke="#2563eb" stroke-width="1.2"/>` +
      `<rect x="70" y="22" width="22" height="20" rx="2.5" fill="#ffffff" stroke="#132c52" stroke-width="1.4"/>` +
      `<rect class="emp-svg-m-3" x="72" y="8" width="18" height="10" rx="1.6" fill="#dbeafe" stroke="#64748b" stroke-width="1.2"/><line x1="81" y1="18" x2="81" y2="22" stroke="#2563eb" stroke-width="1.2"/>` +
      `<rect x="100" y="22" width="22" height="20" rx="2.5" fill="#ffffff" stroke="#132c52" stroke-width="1.4"/>` +
      `<rect class="emp-svg-m-4" x="102" y="8" width="18" height="10" rx="1.6" fill="#dbeafe" stroke="#64748b" stroke-width="1.2"/><line x1="111" y1="18" x2="111" y2="22" stroke="#2563eb" stroke-width="1.2"/>` +
      `</svg>` +
      `<svg class="emp-st emp-st--grupo" viewBox="0 0 132 48" fill="none" xmlns="http://www.w3.org/2000/svg">` +
      `<rect x="8" y="20" width="52" height="22" rx="3" fill="#f1f5f9" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="3 2"/>` +
      `<rect x="12" y="24" width="13" height="14" rx="2" fill="#ffffff" stroke="#132c52" stroke-width="1.2"/>` +
      `<rect x="27.5" y="24" width="13" height="14" rx="2" fill="#ffffff" stroke="#132c52" stroke-width="1.2"/>` +
      `<rect x="43" y="24" width="13" height="14" rx="2" fill="#ffffff" stroke="#132c52" stroke-width="1.2"/>` +
      `<rect class="emp-svg-grp-1" x="21" y="6" width="26" height="10" rx="1.8" fill="#dbeafe" stroke="#64748b" stroke-width="1.2"/><line x1="34" y1="16" x2="34" y2="20" stroke="#2563eb" stroke-width="1.2"/>` +
      `<rect x="72" y="20" width="52" height="22" rx="3" fill="#f1f5f9" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="3 2"/>` +
      `<rect x="76" y="24" width="13" height="14" rx="2" fill="#ffffff" stroke="#132c52" stroke-width="1.2"/>` +
      `<rect x="91.5" y="24" width="13" height="14" rx="2" fill="#ffffff" stroke="#132c52" stroke-width="1.2"/>` +
      `<rect x="107" y="24" width="13" height="14" rx="2" fill="#ffffff" stroke="#132c52" stroke-width="1.2"/>` +
      `<rect class="emp-svg-grp-2" x="85" y="6" width="26" height="10" rx="1.8" fill="#dbeafe" stroke="#64748b" stroke-width="1.2"/><line x1="98" y1="16" x2="98" y2="20" stroke="#2563eb" stroke-width="1.2"/>` +
      `</svg>` +
      `<svg class="emp-st emp-st--3niveles" viewBox="0 0 132 48" fill="none" xmlns="http://www.w3.org/2000/svg">` +
      `<rect x="6" y="13" width="56" height="31" rx="3" fill="#f8fafc" stroke="#132c52" stroke-width="1.4"/>` +
      `<rect class="emp-svg-grp-1" x="19" y="3" width="30" height="8" rx="1.5" fill="#dbeafe" stroke="#2563eb" stroke-width="1.1"/><line x1="34" y1="11" x2="34" y2="13" stroke="#2563eb" stroke-width="1.1"/>` +
      `<rect x="11" y="27" width="13" height="13" rx="1.8" fill="#ffffff" stroke="#132c52" stroke-width="1.1"/><rect class="emp-svg-m-1" x="12" y="18" width="11" height="6" rx="1" fill="#dbeafe" stroke="#64748b" stroke-width="1"/>` +
      `<rect x="27.5" y="27" width="13" height="13" rx="1.8" fill="#ffffff" stroke="#132c52" stroke-width="1.1"/><rect class="emp-svg-m-2" x="28.5" y="18" width="11" height="6" rx="1" fill="#dbeafe" stroke="#64748b" stroke-width="1"/>` +
      `<rect x="44" y="27" width="13" height="13" rx="1.8" fill="#ffffff" stroke="#132c52" stroke-width="1.1"/><rect class="emp-svg-m-3" x="45" y="18" width="11" height="6" rx="1" fill="#dbeafe" stroke="#64748b" stroke-width="1"/>` +
      `<rect x="70" y="13" width="56" height="31" rx="3" fill="#f8fafc" stroke="#132c52" stroke-width="1.4"/>` +
      `<rect class="emp-svg-grp-2" x="83" y="3" width="30" height="8" rx="1.5" fill="#dbeafe" stroke="#2563eb" stroke-width="1.1"/><line x1="98" y1="11" x2="98" y2="13" stroke="#2563eb" stroke-width="1.1"/>` +
      `<rect x="75" y="27" width="13" height="13" rx="1.8" fill="#ffffff" stroke="#132c52" stroke-width="1.1"/><rect class="emp-svg-m-2" x="76" y="18" width="11" height="6" rx="1" fill="#dbeafe" stroke="#64748b" stroke-width="1"/>` +
      `<rect x="91.5" y="27" width="13" height="13" rx="1.8" fill="#ffffff" stroke="#132c52" stroke-width="1.1"/><rect class="emp-svg-m-3" x="92.5" y="18" width="11" height="6" rx="1" fill="#dbeafe" stroke="#64748b" stroke-width="1"/>` +
      `<rect x="108" y="27" width="13" height="13" rx="1.8" fill="#ffffff" stroke="#132c52" stroke-width="1.1"/><rect class="emp-svg-m-4" x="109" y="18" width="11" height="6" rx="1" fill="#dbeafe" stroke="#64748b" stroke-width="1"/>` +
      `</svg></div>`;
  }
  /** Actualiza en vivo la clase/estado del SVG de «Unidades por etiqueta interior». */
  function actualizarGuiaInterior(el, valor, etiquetarUnidades, porCaja) {
    const est = estadoGuiaInterior(valor, etiquetarUnidades, porCaja);
    if (el) el.setAttribute('data-emp-estado', est);
    return est;
  }
  /** Puro (v21.349): tarjeta interactiva horizontal con animación SVG en cascada para el 3er nivel (Caja Grande -> Subcaja -> Unidades 50×30). */
  function htmlTarjeta3erNivel(opc) {
    const o = opc || {};
    const idWrap = o.idWrap ? ` id="${esc(o.idWrap)}"` : '';
    const idChk = o.idChk ? ` id="${esc(o.idChk)}"` : '';
    const dataWrap = o.dataWrap ? ` ${o.dataWrap}` : '';
    const dataChk = o.dataChk ? ` ${o.dataChk}` : '';
    const checked = !!o.checked;
    const oculto = !!o.oculto;
    const uTot = Math.max(0, Math.floor(num(o.unidades)));
    const subTxt = uTot > 0
      ? `Agrega ${uTot} etiqueta${uTot === 1 ? '' : 's'} individual${uTot === 1 ? '' : 'es'} de 1 u. en 50×30 mm`
      : 'Agrega 1 etiqueta individual (50×30 mm) por cada unidad dentro de las subcajas';
    const svg = `<svg class="emp-3n-svg" viewBox="0 0 144 46" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`
      + `<rect class="emp-3n-master" x="3" y="8" width="32" height="30" rx="3" fill="#ffffff" stroke="#132c52" stroke-width="1.5"/>`
      + `<rect x="7" y="12" width="24" height="5" rx="1.2" fill="#132c52"/>`
      + `<line x1="8" y1="22" x2="29" y2="22" stroke="#94a3b8" stroke-width="1.4" stroke-linecap="round"/>`
      + `<line x1="8" y1="28" x2="24" y2="28" stroke="#94a3b8" stroke-width="1.4" stroke-linecap="round"/>`
      + `<path class="emp-3n-arr-1" d="M39 23H48M45 19.5L48.5 23L45 26.5" stroke="#2563eb" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<rect class="emp-3n-sub" x="52" y="12" width="28" height="22" rx="2.5" fill="#eff6ff" stroke="#2563eb" stroke-width="1.5"/>`
      + `<rect x="56" y="16" width="20" height="4" rx="1" fill="#2563eb"/>`
      + `<line x1="56" y1="24" x2="72" y2="24" stroke="#64748b" stroke-width="1.3" stroke-linecap="round"/>`
      + `<line x1="56" y1="29" x2="68" y2="29" stroke="#64748b" stroke-width="1.3" stroke-linecap="round"/>`
      + `<path class="emp-3n-arr-2" d="M84 23H93M90 19.5L93.5 23L90 26.5" stroke="#2563eb" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<rect class="emp-3n-u1" x="97" y="6" width="43" height="10" rx="2" fill="#ffffff" stroke="#64748b" stroke-width="1.2"/><line x1="101" y1="11" x2="122" y2="11" stroke="#132c52" stroke-width="1.3" stroke-linecap="round"/><rect x="126" y="8.5" width="10" height="5" rx="0.8" fill="#132c52"/>`
      + `<rect class="emp-3n-u2" x="97" y="18" width="43" height="10" rx="2" fill="#ffffff" stroke="#64748b" stroke-width="1.2"/><line x1="101" y1="23" x2="122" y2="23" stroke="#132c52" stroke-width="1.3" stroke-linecap="round"/><rect x="126" y="20.5" width="10" height="5" rx="0.8" fill="#132c52"/>`
      + `<rect class="emp-3n-u3" x="97" y="30" width="43" height="10" rx="2" fill="#ffffff" stroke="#64748b" stroke-width="1.2"/><line x1="101" y1="35" x2="122" y2="35" stroke="#132c52" stroke-width="1.3" stroke-linecap="round"/><rect x="126" y="32.5" width="10" height="5" rx="0.8" fill="#132c52"/>`
      + `</svg>`;
    return `<label class="emp-card-3n${checked ? ' is-on' : ''}${o.compacto ? ' emp-card-3n--sm' : ''}"${idWrap}${dataWrap}${oculto ? ' hidden' : ''}>`
      + `<span class="emp-card-3n__izq">`
      + `<input type="checkbox"${idChk}${dataChk}${checked ? ' checked' : ''}>`
      + `<span class="emp-card-3n__txt">`
      + `<span class="emp-card-3n__head"><b>Etiquetar también cada unidad dentro de las subcajas</b><span class="emp-card-3n__badge" data-3n-badge>${checked ? '3er nivel activo' : '3er nivel'}</span></span>`
      + `<small data-3n-sub>${esc(subTxt)}</small>`
      + `</span></span>`
      + `<span class="emp-card-3n__svg">${svg}</span>`
      + `</label>`;
  }
  /** Actualiza en vivo el estado visual, badge y subtítulo de la tarjeta de 3er nivel. */
  function actualizarTarjeta3erNivel(wrapEl, opc) {
    if (!wrapEl) return;
    const o = opc || {};
    if (o.visible !== undefined) wrapEl.hidden = !o.visible;
    const chk = wrapEl.querySelector('input[type="checkbox"]');
    if (o.checked !== undefined && chk && chk.checked !== !!o.checked) chk.checked = !!o.checked;
    const on = !!(chk ? chk.checked : o.checked);
    wrapEl.classList.toggle('is-on', on);
    const bdg = wrapEl.querySelector('[data-3n-badge]');
    if (bdg) bdg.textContent = on ? '3er nivel activo' : '3er nivel';
    const sub = wrapEl.querySelector('[data-3n-sub]');
    if (sub && o.unidades !== undefined) {
      const uTot = Math.max(0, Math.floor(num(o.unidades)));
      sub.textContent = uTot > 0
        ? `Agrega ${uTot} etiqueta${uTot === 1 ? '' : 's'} individual${uTot === 1 ? '' : 'es'} de 1 u. en 50×30 mm`
        : 'Agrega 1 etiqueta individual (50×30 mm) por cada unidad dentro de las subcajas';
    }
  }
  /** Puro (v21.349): ordena subcajas y agrupa sus unidades hijas en secuencia correlativa (intercalado o paralelo). */
  function intercalarSubcajasYUnidades(subcajas, unidades) {
    if (window.SAR_ZebraPrint && typeof window.SAR_ZebraPrint.intercalarSubcajasYUnidades === 'function') {
      return window.SAR_ZebraPrint.intercalarSubcajasYUnidades(subcajas, unidades);
    }
    const numF = (b, k) => Number(b && b[k]) || 0;
    const cmpB = (a, b) => (numF(a, 'padreN') - numF(b, 'padreN'))
      || (numF(a, 'n') - numF(b, 'n'))
      || String((a && a.folio) || '').localeCompare(String((b && b.folio) || ''));
    const subs = (Array.isArray(subcajas) ? subcajas : []).filter(Boolean).slice().sort(cmpB);
    const unis = (Array.isArray(unidades) ? unidades : []).filter(Boolean);
    const porPadre = new Map();
    const folSubs = new Set(subs.map(s => String(s.folio || '')));
    const huerfanas = [];
    unis.forEach(u => {
      const p = String(u.padre || '');
      if (p && folSubs.has(p)) {
        if (!porPadre.has(p)) porPadre.set(p, []);
        porPadre.get(p).push(u);
      } else huerfanas.push(u);
    });
    const cmpU = (a, b) => (numF(a, 'n') - numF(b, 'n'))
      || String((a && a.folio) || '').localeCompare(String((b && b.folio) || ''));
    porPadre.forEach(arr => arr.sort(cmpU));
    huerfanas.sort((a, b) => String((a && a.padre) || '').localeCompare(String((b && b.padre) || '')) || cmpU(a, b));
    const intercalados = [], unidadesOrdenadas = [];
    subs.forEach(sub => {
      intercalados.push(sub);
      (porPadre.get(String(sub.folio || '')) || []).forEach(u => { intercalados.push(u); unidadesOrdenadas.push(u); });
    });
    huerfanas.forEach(u => { intercalados.push(u); unidadesOrdenadas.push(u); });
    return { intercalados, subcajasOrdenadas: subs, unidadesOrdenadas };
  }
  /** Puro: resumen explícito en negrita (2 y 3 niveles), aviso si interior>=caja y aviso suave si totalEtiquetas > 300. */
  function resumenEmpaqueExplicito(opc) {
    const o = opc || {};
    const uInt = Math.max(0, Math.floor(num(o.uInterior)));
    const modo = String(o.estadoCaja || 'CERRADA').toUpperCase();
    let cajas = [], porCajaRef = 0, total = 0;
    if (modo === 'ABIERTA') {
      total = Math.max(0, Math.floor(num(o.total != null ? o.total : o.porCaja)));
      if (total > 0) { cajas = [total]; porCajaRef = total; }
    } else if (num(o.total) > 0 && !(num(o.cajas) > 0 && num(o.porCaja) > 0 && Math.floor(num(o.cajas)) * Math.floor(num(o.porCaja)) === Math.floor(num(o.total)))) {
      total = Math.floor(num(o.total));
      if (num(o.porCaja) > 0) {
        cajas = repartirCajas(total, Math.floor(num(o.porCaja)));
        porCajaRef = Math.floor(num(o.porCaja));
      } else if (num(o.cajas) > 0) {
        cajas = repartirEnCajas(total, Math.floor(num(o.cajas)));
        porCajaRef = cajas.length ? Math.max(...cajas) : 0;
      }
    } else {
      const nc = Math.max(0, Math.floor(num(o.cajas)));
      const pc = Math.max(0, Math.floor(num(o.porCaja)));
      if (nc > 0 && pc > 0) {
        cajas = Array.from({ length: nc }, () => pc);
        porCajaRef = pc;
        total = nc * pc;
      }
    }
    if (!cajas.length || !(total > 0)) {
      return { totalUnidades: 0, nMaestras: 0, nInteriores: 0, nUnidades: 0, totalEtiquetas: 0, puede3erNivel: false, etiquetarUnidades: false, cajas: [], resumenTexto: '', resumenHtml: '', avisoIgualCaja: '', avisoVolumen: '' };
    }
    const nM = cajas.length;
    const iguales = cajas.every(q => q === cajas[0]);
    const interioresPorCaja = uInt > 0 ? cajas.map(q => repartirCajas(q, uInt).length) : cajas.map(() => 0);
    const nI = interioresPorCaja.reduce((s, x) => s + x, 0);
    const puede3erNivel = uInt > 1 && porCajaRef > 0 && uInt < porCajaRef;
    const etiquetarUnidades = !!(o.etiquetarUnidades && puede3erNivel);
    const nUnidades = etiquetarUnidades ? total : 0;
    const totalEtiquetas = nM + nI + nUnidades;
    const uRealPeq = uInt > 0 && porCajaRef > 0 ? Math.min(uInt, porCajaRef) : uInt;

    let resumenTexto = '', resumenHtml = '';
    if (etiquetarUnidades) {
      const descM = iguales ? `${nM} grande${nM === 1 ? '' : 's'} (${cajas[0]} u.)` : `${nM} grandes (${nM - 1} de ${cajas[0]} u. + 1 de ${cajas[nM - 1]} u.)`;
      resumenTexto = `${descM} + ${nI} subcaja${nI === 1 ? '' : 's'} (${uRealPeq} u.) + ${nUnidades} unidad${nUnidades === 1 ? '' : 'es'} (1 u.) · Total: ${totalEtiquetas} etiquetas`;
      resumenHtml = `<b>${esc(descM)} + ${Number(nI)} subcaja${nI === 1 ? '' : 's'} (${Number(uRealPeq)} u.) + ${Number(nUnidades)} unidad${nUnidades === 1 ? '' : 'es'} (1 u.)</b> · Total: <b>${Number(totalEtiquetas)} etiquetas</b>`;
    } else {
      const descGrandes = iguales
        ? `${nM} grande${nM === 1 ? '' : 's'} de ${cajas[0]} u.`
        : `${nM} grandes (${nM - 1} de ${cajas[0]} u. + 1 de ${cajas[nM - 1]} u.)`;
      const descPeq = nI > 0
        ? ` + ${nI} pequeña${nI === 1 ? '' : 's'} de ${uRealPeq} u.`
        : ' (sin etiquetas pequeñas)';
      resumenTexto = `${descGrandes}${descPeq}`;
      resumenHtml = `<b>${esc(descGrandes)}${nI > 0 ? ` + ${Number(nI)} pequeña${nI === 1 ? '' : 's'} de ${Number(uRealPeq)} u.` : ' (sin etiquetas pequeñas)'}</b>`;
    }
    const avisoIgualCaja = (uInt > 0 && porCajaRef > 0 && uInt >= porCajaRef)
      ? `Atención: «Unidades por etiqueta interior» (${uInt}) es ${uInt === porCajaRef ? 'igual' : 'mayor'} a «Unidades por caja» (${porCajaRef}), por lo que se generará solo 1 etiqueta pequeña por caja (${uRealPeq} u.). Si necesitas 1 por cada unidad, usa «1 por unidad (1)».`
      : '';
    const avisoVolumen = totalEtiquetas > 300
      ? `Aviso informativo: esta configuración generará ${totalEtiquetas} etiquetas. Verifica que el rollo tenga suficiente papel; la impresión Zebra se enviará automáticamente en bloques de 60 etiquetas.`
      : '';
    return { totalUnidades: total, nMaestras: nM, nInteriores: nI, nUnidades, totalEtiquetas, puede3erNivel, etiquetarUnidades, cajas, porCajaRef, uInterior: uInt, resumenTexto, resumenHtml, avisoIgualCaja, avisoVolumen };
  }
  /** Puro: preselecciona 50×30 mm en Etiquetas Interiores si existe una Zebra 50×30 configurada en sar-zebra-cfg. */
  function formatoInteriorPorDefecto(formatoSolicitado, cfgZebra) {
    const cfg = cfgZebra || (window.SAR_ZebraPrint && typeof window.SAR_ZebraPrint.leerConfig === 'function' ? window.SAR_ZebraPrint.leerConfig() : null);
    if (cfg && String(cfg.impresora50x30 || '').trim()) return '50x30';
    return normalizarFormato(formatoSolicitado || '100x60');
  }
  /** Puro: calcula plan con total fijo bloqueado (2 o 3 niveles, para «Editar desglose» sin alterar stock). */
  function calcularPlanDesgloseFijo(totalFijo, opc) {
    const o = opc || {};
    const tot = Math.max(0, Math.floor(num(totalFijo)));
    if (!(tot > 0)) return { ok: false, error: 'La tanda no tiene unidades activas para desglosar.' };
    const uInt = Math.max(0, Math.floor(num(o.uInterior)));
    let cajas = [];
    if (o.prioridad === 'cajas' && Math.floor(num(o.cajas)) > 0) {
      const nc = Math.min(tot, Math.max(1, Math.floor(num(o.cajas))));
      cajas = repartirEnCajas(tot, nc);
    } else if (Math.floor(num(o.porCaja)) > 0) {
      cajas = repartirCajas(tot, Math.floor(num(o.porCaja)));
    } else if (Math.floor(num(o.cajas)) > 0) {
      const nc = Math.min(tot, Math.max(1, Math.floor(num(o.cajas))));
      cajas = repartirEnCajas(tot, nc);
    } else {
      return { ok: false, error: 'Indica la cantidad de cajas o las unidades por caja.' };
    }
    const pcMax = Math.max(...cajas);
    const puede3 = uInt > 1 && uInt < pcMax;
    const conUni = !!(o.etiquetarUnidades && puede3);
    const plan = cajas.map(q => {
      const hijos = uInt > 0 ? repartirCajas(q, uInt) : [];
      const unidadesPorHijo = (conUni && hijos.length && uInt < q) ? hijos.slice() : [];
      return { q, hijos, unidadesPorHijo };
    });
    const nM = plan.length;
    const nI = plan.reduce((s, p) => s + p.hijos.length, 0);
    const nU = plan.reduce((s, p) => s + p.unidadesPorHijo.reduce((a, b) => a + b, 0), 0);
    const totalEtq = nM + nI + nU;
    const suma = cajas.reduce((s, q) => s + q, 0);
    if (suma !== tot) return { ok: false, error: 'El desglose no suma el total fijo de la tanda.' };
    if (nM > 300) return { ok: false, error: 'Demasiadas cajas maestras (máx. 300).' };
    const topeEtq = conUni ? 1500 : 600;
    if (totalEtq > topeEtq) return { ok: false, error: `Se generarían ${totalEtq} etiquetas (máx. ${topeEtq}). Aumenta «Unidades por etiqueta interior» o desactiva el 3er nivel.` };
    const res = resumenEmpaqueExplicito({ total: tot, cajas: nM, porCaja: pcMax, uInterior: uInt, etiquetarUnidades: conUni });
    return { ok: true, total: tot, cajas: nM, porCaja: pcMax, uInterior: uInt, etiquetarUnidades: conUni, puede3erNivel: puede3, plan, nMaestras: nM, nInteriores: nI, nUnidades: nU, totalEtiquetas: totalEtq, resumen: res };
  }
  /* v21.247: etiquetas sin internet. El folio va impreso y lo lee la pistola (10 dígitos), así que no puede ser provisional:
     con internet cada equipo reserva un tramo de folios BUL (60) del mismo contador; sin internet usa los de su tramo.
     Las cajas se guardan con setDoc (id = folio), que la copia local de Firestore sube sola al volver la conexión. Los folios
     reservados que no se usen quedan como hueco justificado (registro reserva-bul-…). */
  const RANGO = 'sar-bul-rango', TRAMO = 60;
  const equipo = () => { try { let e = localStorage.getItem('sar-equipo'); if (!e) { e = Math.random().toString(36).slice(2, 8); localStorage.setItem('sar-equipo', e); } return e; } catch (e) { return 'x'; } };
  function rangos() { try { const r = JSON.parse(localStorage.getItem(RANGO) || '[]'); return Array.isArray(r) ? r.filter(x => x.anio === new Date().getFullYear() && x.sig <= x.fin) : []; } catch (e) { return []; } }
  const guardarRangos = (r) => { try { localStorage.setItem(RANGO, JSON.stringify(r)); } catch (e) { /* sin almacenamiento */ } };
  const quedanReservados = () => rangos().reduce((t, x) => t + (x.fin - x.sig + 1), 0);
  /** Con internet: si quedan menos de 20 reservados, reserva otro tramo (una transacción sobre el contador de BUL). */
  async function reservarTramo(forzar) {
    if (!forzar && quedanReservados() >= 20) return quedanReservados();
    const f = fs(), anio = new Date().getFullYear(), rc = f.doc(f.collection(db(), 'Contadores'), 'correlativo-bultos-' + anio);
    const ini = await f.runTransaction(db(), async (tx) => { const s = await tx.get(rc), v = s.exists() ? num(s.data().valor) : 0; tx.set(rc, { valor: v + TRAMO, actualizado: new Date().toISOString() }); return v + 1; });
    /* v21.249 (Howard): leer y guardar los tramos dentro del mismo candado que tomarReservados (dos pestañas no se pisan) */
    const anotar = () => { const r = rangos(); r.push({ anio, ini, fin: ini + TRAMO - 1, sig: ini }); guardarRangos(r); };
    if (navigator.locks && navigator.locks.request) await navigator.locks.request('sar-bul', anotar); else anotar();
    try { await f.setDoc(f.doc(f.collection(db(), 'Contadores'), `reserva-bul-${equipo()}-${anio}-${ini}`), { tipo: 'reserva-bul', equipo: equipo(), anio, desde: ini, hasta: ini + TRAMO - 1, por: usuario(), en: new Date().toISOString() }); } catch (e) { /* el tramo ya quedó reservado en el contador */ }
    return quedanReservados();
  }
  /** Sin internet: toma n folios seguidos de un tramo reservado (o lanza error si no alcanzan). */
  function tomarReservados(n) {
    const r = rangos(), t = r.find(x => x.fin - x.sig + 1 >= n);
    if (!t) throw new Error(`Sin internet solo quedan ${Math.max(0, ...r.map(x => x.fin - x.sig + 1), 0)} folio(s) seguidos reservados en este equipo (necesitas ${n}). Pide menos folios o espera la conexión.`);
    const ini = t.sig; t.sig += n; guardarRangos(r); return ini;
  }
  /** v21.249: reserva n folios BUL seguidos (con internet: transacción sobre el contador; sin internet: del tramo del equipo,
   *  con navigator.locks para que dos pestañas no tomen el mismo). Lo usan las etiquetas de caja y los tags «CONTADO». */
  async function reservarFolios(n) {
    const f = fs(), anio = new Date().getFullYear(), rc = f.doc(f.collection(db(), 'Contadores'), 'correlativo-bultos-' + anio);
    const enLinea = !(window.SAR_Cola && typeof window.SAR_Cola.hayConexion === 'function' && !(await window.SAR_Cola.hayConexion()));
    const ini = enLinea ? await f.runTransaction(db(), async (tx) => { const s = await tx.get(rc), v = s.exists() ? num(s.data().valor) : 0; tx.set(rc, { valor: v + n, actualizado: new Date().toISOString() }); return v + 1; }) : (navigator.locks && navigator.locks.request ? await navigator.locks.request('sar-bul', () => tomarReservados(n)) : tomarReservados(n));   /* dos pestañas no toman el mismo folio */
    if (enLinea) reservarTramo().catch(() => {});   /* deja folios listos para la próxima vez sin internet */
    return { anio, ini, enLinea };
  }
  /** Puro (v21.282): construye los documentos de 1 Caja Principal + N Etiquetas Interiores ("Va dentro de BUL-…") con estado de impresión inicial. */
  function armarGrupoBultosCaja(g) {
    const ahora = g.ahora || new Date().toISOString();
    const cant = Math.max(1, Math.floor(num(g.cantidadContada != null ? g.cantidadContada : g.total)));
    const uInt = Math.max(1, Math.floor(num(g.uInterior || 1)));
    const partesInt = g.generarInteriores === false ? [] : repartirCajas(cant, uInt);
    const folioPadre = String(g.folioPadre || '').trim();
    const foliosHijos = Array.isArray(g.foliosHijos) ? g.foliosHijos.slice(0, partesInt.length) : [];
    const estadoCaja = g.estadoCaja === 'ABIERTA' ? 'ABIERTA' : 'CERRADA';
    const bodVal = g.bodega || '';
    const comun = {
      tipo: 'bulto',
      grupo: folioPadre,
      nombre: String(g.nombre || '').trim(),
      insumoId: g.insumoId || '',
      codigoSAR: codigoSARValido(g.codigoSAR),
      codigoMP: g.codigoMP || '',
      bodega: bodVal,
      bodegaActual: bodegaActualDe(g) || bodVal,
      ubicacionActual: normUbic(g.ubicacionActual),
      lote: g.lote || 'S/L',
      vence: g.vence || '',
      proveedor: g.proveedor || '',
      oc: g.oc || '',
      rec: g.rec || '',
      fechaRecepcion: g.fechaRecepcion || hoyISO(),
      creadoEn: ahora,
      creadoPor: g.usuario || usuario(),
      impresiones: 0,
      etiqueta_impresa: false,
      impresa_en: null,
      historial: [{ accion: 'CREADO', por: g.usuario || usuario(), en: ahora }],
      ...(g.origen ? { origen: g.origen } : {}),
      ...(g.regularizacionId ? { regularizacionId: g.regularizacionId } : {})
    };
    const conUni = !!(g.etiquetarUnidades && foliosHijos.length && uInt > 1 && uInt < cant);
    const foliosUniAll = Array.isArray(g.foliosUnidades) ? g.foliosUnidades.slice() : [];
    const padre = {
      ...comun,
      folio: folioPadre,
      estado: estadoCaja,
      n: num(g.n) || 1,
      de: num(g.de) || 1,
      contenido: cant,
      inicial: cant,
      porCaja: num(g.porCajaRef) > 0 ? Math.floor(num(g.porCajaRef)) : cant,
      totalGrupo: cant,
      ...(foliosHijos.length ? { hijos: foliosHijos, subcajas: foliosHijos.length, porSubcaja: uInt } : {}),
      ...(conUni && foliosUniAll.length ? { conUnidadesInternas: true } : {})
    };
    let uCursor = 0;
    const unidades = [];
    const interiores = foliosHijos.map((fh, j) => {
      const qSub = partesInt[j];
      const folsU = (conUni && foliosUniAll.length) ? foliosUniAll.slice(uCursor, uCursor + qSub) : [];
      uCursor += folsU.length;
      if (folsU.length) {
        folsU.forEach((fu, uIdx) => {
          unidades.push({
            ...comun,
            folio: fu,
            nivel: 'unidad',
            enCaja: true,
            estado: 'ETIQUETADA',
            padre: fh,
            abuelo: folioPadre,
            padreN: j + 1,
            padreDe: foliosHijos.length,
            n: uIdx + 1,
            de: qSub,
            contenido: 1,
            inicial: 1,
            porCaja: 1,
            totalGrupo: cant
          });
        });
      }
      return {
        ...comun,
        folio: fh,
        nivel: 'interior',
        estado: qSub < uInt ? 'ABIERTA' : 'CERRADA',
        padre: folioPadre,
        padreN: padre.n,
        padreDe: padre.de,
        n: j + 1,
        de: foliosHijos.length,
        contenido: qSub,
        inicial: qSub,
        porCaja: uInt,
        totalGrupo: cant,
        ...(folsU.length ? { hijos: folsU, subcajas: folsU.length, porSubcaja: 1, conUnidadesInternas: true } : {})
      };
    });
    return { padre, interiores, unidades, todos: [padre, ...interiores, ...unidades] };
  }
  /** Puro (v21.288): N etiquetas de UNIDAD para productos sueltos, sin caja (Regularización «Unidades sueltas»). Mismo formato que la
   *  UNI que se saca de una caja (nivel 'unidad', 1 u. cada una), pero sin `padre` y con `suelta: true`. */
  function armarUnidadesSueltas(g) {
    const ahora = g.ahora || new Date().toISOString(), por = g.usuario || usuario(), folios = Array.isArray(g.folios) ? g.folios : [];
    const bodVal = g.bodega || '', bodAct = bodegaActualDe(g) || bodVal, sar = codigoSARValido(g.codigoSAR), ub = normUbic(g.ubicacionActual);
    return folios.map((folio, k) => ({
      tipo: 'bulto', nivel: 'unidad', suelta: true, folio, grupo: folios[0] || folio, n: k + 1, de: folios.length,
      insumoId: g.insumoId || '', codigoSAR: sar, codigoMP: g.codigoMP || '', nombre: String(g.nombre || '').trim(), lote: g.lote || 'S/L', vence: g.vence || '',
      oc: g.oc || '', rec: g.rec || '', proveedor: g.proveedor || '', fechaRecepcion: g.fechaRecepcion || hoyISO(), bodega: bodVal, bodegaActual: bodAct, ubicacionActual: ub,
      estado: 'ETIQUETADA', contenido: 1, inicial: 1, impresiones: 0, impresa: false, creadoEn: ahora, creadoPor: por,
      historial: [{ accion: 'CREADO', por, en: ahora }],
      ...(g.origen ? { origen: g.origen } : {}), ...(g.regularizacionId ? { regularizacionId: g.regularizacionId } : {})
    }));
  }
  function buscarCodigoSAR(insumoId, nombre) {
    const lista = (Array.isArray(insumos) && insumos.length ? insumos : (Array.isArray(window.insumosDataCache) ? window.insumosDataCache : []));
    const hit = (insumoId && lista.find(x => x && x.id === insumoId && codigoSARValido(x.codigoSAR)))
      || (nombre && lista.find(x => x && norm(x.name) === norm(nombre) && codigoSARValido(x.codigoSAR)));
    return hit ? codigoSARValido(hit.codigoSAR) : '';
  }
  /** v21.348: escribe operaciones sobre Contadores/bulto-<folio> en writeBatch secuenciales de hasta 400 ops (supera límite de 500 por tx). */
  async function escribirBultosEnLotes(F, D, operaciones, tamLote) {
    const f = F || fs(), dbx = D || db(), ops = Array.isArray(operaciones) ? operaciones.filter(Boolean) : [];
    if (!ops.length) return { lotes: 0, operaciones: 0 };
    const tam = Math.max(1, Math.min(400, Math.floor(num(tamLote) || 400)));
    const colC = f.collection(dbx, 'Contadores');
    let lotes = 0;
    if (typeof f.writeBatch === 'function') {
      for (let i = 0; i < ops.length; i += tam) {
        const chunk = ops.slice(i, i + tam);
        const batch = f.writeBatch(dbx);
        chunk.forEach(op => {
          const rf = f.doc(colC, 'bulto-' + op.folio);
          if (op.merge) batch.set(rf, op.data, { merge: true });
          else batch.set(rf, op.data);
        });
        await batch.commit();
        lotes++;
      }
    } else {
      for (let i = 0; i < ops.length; i += 40) {
        const chunk = ops.slice(i, i + 40);
        await Promise.all(chunk.map(op => f.setDoc(f.doc(colC, 'bulto-' + op.folio), op.data, op.merge ? { merge: true } : undefined)));
        lotes++;
      }
    }
    invalidarCacheBultos();
    return { lotes, operaciones: ops.length };
  }
  /** v21.348: descubre recursivamente por BFS todos los descendientes (subcajas y unidades internas) de los folios indicados. */
  async function descubrirDescendientesBFS(foliosBase) {
    const vistos = new Set();
    const docsMap = new Map();
    const cola = [];
    (Array.isArray(foliosBase) ? foliosBase : [foliosBase]).forEach(x => {
      const fo = String(x || '').trim();
      if (fo && !vistos.has(fo)) { vistos.add(fo); cola.push(fo); }
    });
    while (cola.length) {
      const lote = cola.splice(0, 40);
      const leidos = await Promise.all(lote.map(fo => leer(fo).catch(() => null)));
      leidos.forEach((b, idx) => {
        const fo = lote[idx];
        if (!b) return;
        docsMap.set(fo, b);
        if (Array.isArray(b.hijos)) {
          b.hijos.forEach(h => {
            const hf = String(h || '').trim();
            if (hf && !vistos.has(hf)) { vistos.add(hf); cola.push(hf); }
          });
        }
      });
    }
    return { folios: [...vistos], docsMap };
  }

  async function crear(g) {
    const plan = planCajas(g), cajas = plan.map(p => p.q); if (!cajas.length) throw new Error('Indica el total de unidades y cuántas cajas son (o cuántas vienen por caja).');
    const nFol = plan.reduce((t, p) => t + 1 + p.hijos.length + (p.unidadesPorHijo || []).reduce((s, u) => s + u, 0), 0);
    const conUni = plan.some(p => p.unidadesPorHijo && p.unidadesPorHijo.length > 0);
    const topeFol = conUni ? 1500 : 600;
    if (cajas.length > 300) throw new Error('Son más de 300 cajas: revisa las unidades por caja.');
    if (nFol > topeFol) throw new Error(`Serían ${nFol} etiquetas (máx. ${topeFol}): revisa las unidades por caja interior.`);
    const f = fs(), { anio, ini, enLinea } = await reservarFolios(nFol);
    const ahora = new Date().toISOString();
    const folBul = (k) => `BUL-${anio}-${String(ini + k).padStart(6, '0')}`;
    const folUni = (k) => `UNI-${anio}-${String(ini + k).padStart(6, '0')}`;
    const grupo = folBul(0);
    const bodVal = g.bodega || '', sar = codigoSARValido(g.codigoSAR) || buscarCodigoSAR(g.insumoId, g.nombre);
    const comun = { tipo: 'bulto', grupo, estado: 'CERRADA', nombre: g.nombre, insumoId: g.insumoId || '', codigoSAR: sar, codigoMP: g.codigoMP || '', bodega: bodVal, bodegaActual: bodegaActualDe(g) || bodVal, ubicacionActual: normUbic(g.ubicacionActual), lote: g.lote || 'S/L', vence: g.vence || '', proveedor: g.proveedor || '', oc: g.oc || '', rec: g.rec || '', fechaRecepcion: g.fechaRecepcion || hoyISO(), creadoEn: ahora, creadoPor: usuario(), impresiones: 0, historial: [{ accion: 'CREADO', por: usuario(), en: ahora }], ...(g.origen ? { origen: g.origen } : {}) };
    const lista = []; let k = 0;
    const porCaja = num(g.cajas) > 0 ? Math.max(...cajas) : num(g.porCaja), totalGrupo = cajas.reduce((s, x) => s + x, 0);
    plan.forEach((p, i) => {
      const fp = folBul(k++);
      const hijos = p.hijos.map(() => folBul(k++));
      const tieneUniCaja = Array.isArray(p.unidadesPorHijo) && p.unidadesPorHijo.length > 0;
      lista.push({ ...comun, folio: fp, n: i + 1, de: cajas.length, contenido: p.q, inicial: p.q, porCaja, totalGrupo, ...(hijos.length ? { hijos, subcajas: hijos.length, porSubcaja: Math.floor(num(g.subPor)) } : {}), ...(tieneUniCaja ? { conUnidadesInternas: true } : {}) });
      p.hijos.forEach((q, j) => {
        const qU = tieneUniCaja ? num(p.unidadesPorHijo[j]) : 0;
        const folsU = qU > 0 ? Array.from({ length: qU }, () => folUni(k++)) : [];
        lista.push({ ...comun, folio: hijos[j], nivel: 'interior', padre: fp, padreN: i + 1, padreDe: cajas.length, n: j + 1, de: hijos.length, contenido: q, inicial: q, porCaja: Math.floor(num(g.subPor)), totalGrupo, ...(folsU.length ? { hijos: folsU, subcajas: folsU.length, porSubcaja: 1, conUnidadesInternas: true } : {}) });
        folsU.forEach((fu, uIdx) => {
          lista.push({ ...comun, folio: fu, nivel: 'unidad', enCaja: true, estado: 'ETIQUETADA', padre: hijos[j], abuelo: fp, padreN: j + 1, padreDe: hijos.length, n: uIdx + 1, de: qU, contenido: 1, inicial: 1, porCaja: 1, totalGrupo });
        });
      });
    });
    if (enLinea) {
      if (lista.length > 180) {
        await escribirBultosEnLotes(f, db(), lista.map(b => ({ folio: b.folio, data: b })), 400);
      } else {
        for (const b of lista) await f.setDoc(ref(b.folio), b);
      }
    }
    else { lista.forEach(b => { b.sinConexion = true; f.setDoc(ref(b.folio), b).catch(e => console.warn('[Bultos] se subirá al volver internet', b.folio, e)); }); }   /* sin internet: no se espera al servidor; la copia local la sube sola */
    invalidarCacheBultos();
    try { sessionStorage.removeItem('etq-pend'); } catch (e) { /* sin almacenamiento */ }
    return lista;
  }
  // ---------------- lectura paginada central sin truncamiento (v21.347) ----------------
  const CACHE_BULTOS_TTL = 20 * 1000;
  let _cacheBultos = { en: 0, docs: null, prom: null, dbRef: null };
  let cacheCajas = null, cacheEn = 0;
  function invalidarCacheBultos() {
    _cacheBultos = { en: 0, docs: null, prom: null, dbRef: null };
    cacheCajas = null;
    cacheEn = 0;
  }
  /** v21.347: lee TODOS los bultos de Contadores paginando con startAfter (tamPagina <= 3000) para evitar truncamiento en __name__ ASC.
   *  Devuelve [{ id, ref, data }]. Caché en memoria de 20 s invalidado en toda escritura; usar { forzar: true } para bypass. */
  async function consultarTodosBultos(opc) {
    const o = opc || {};
    const f = o.f || fs(), D = o.db || db();
    if (!f || !D) return [];
    const customCtx = !!(o.f || o.db);
    const forzar = !!o.forzar;
    const tamPagina = Math.min(9000, Math.max(1, Math.floor(num(o.tamPagina) || 3000)));
    const defaultPaginas = Math.max(12, Math.ceil(36000 / tamPagina));
    const maxPaginas = Math.min(120, Math.max(1, Math.floor(num(o.maxPaginas) || defaultPaginas)));
    const antesDePagina = typeof o.antesDePagina === 'function' ? o.antesDePagina : null;
    const alRecibirPagina = typeof o.alRecibirPagina === 'function' ? o.alRecibirPagina : null;
    const ahora = Date.now();
    if (!customCtx && !forzar && _cacheBultos.docs && _cacheBultos.dbRef === D && (ahora - _cacheBultos.en) < CACHE_BULTOS_TTL) {
      return _cacheBultos.docs.slice();
    }
    if (!customCtx && !forzar && _cacheBultos.prom && _cacheBultos.dbRef === D) {
      return (await _cacheBultos.prom).slice();
    }
    const ejecutar = async () => {
      const col = f.collection(D, 'Contadores');
      const todos = [];
      const vistos = new Set();
      let ultimoDoc = null;
      const puedePaginar = typeof f.startAfter === 'function';
      for (let pag = 0; pag < maxPaginas; pag++) {
        if (antesDePagina) await antesDePagina(pag);
        const conds = [f.where('tipo', '==', 'bulto')];
        if (ultimoDoc && puedePaginar) conds.push(f.startAfter(ultimoDoc));
        conds.push(f.limit(tamPagina));
        const sn = await f.getDocs(f.query(col, ...conds));
        const docs = Array.isArray(sn && sn.docs) ? sn.docs : (() => { const a = []; if (sn && sn.forEach) sn.forEach(d => a.push(d)); return a; })();
        if (alRecibirPagina) alRecibirPagina({ pag, sn, fromCache: !!(sn && sn.metadata && sn.metadata.fromCache), size: docs.length });
        for (const d of docs) {
          const data = typeof d.data === 'function' ? d.data() : d;
          const id = d.id || (data && data.folio ? 'bulto-' + data.folio : '');
          if (id && vistos.has(id)) continue;
          if (id) vistos.add(id);
          todos.push({ id, ref: d.ref || (id && typeof f.doc === 'function' ? f.doc(col, id) : null), data });
        }
        if (docs.length < tamPagina || !puedePaginar) break;
        const nuevoUltimo = docs[docs.length - 1];
        if (!nuevoUltimo || (ultimoDoc && nuevoUltimo.id === ultimoDoc.id)) break;
        ultimoDoc = nuevoUltimo;
      }
      if (!customCtx) {
        _cacheBultos = { en: Date.now(), docs: todos, prom: null, dbRef: D };
      }
      return todos;
    };
    if (!customCtx && !forzar) {
      const prom = ejecutar().catch(e => {
        if (_cacheBultos.prom === prom) _cacheBultos.prom = null;
        throw e;
      });
      _cacheBultos = { en: _cacheBultos.en, docs: _cacheBultos.docs, prom, dbRef: D };
      return (await prom).slice();
    }
    return (await ejecutar()).slice();
  }
  /** v21.281 / v21.347: las etiquetas de unidad (UNI) no son cajas: solo vienen si se piden ({unidades: true}).
   *  Lee TODAS las páginas antes de filtrar, ordenar descendente (creadoEn/folio desc) y recortar si el llamador pidió un tope visual. */
  async function listar(lim, opc) {
    const o = opc || {};
    const todos = await consultarTodosBultos({ forzar: !!o.forzar, tamPagina: o.tamPagina, maxPaginas: o.maxPaginas });
    const l = [];
    for (let i = 0; i < todos.length; i++) {
      const x = todos[i].data;
      if (!x) continue;
      if ((o.unidades || !esUnidad(x)) && (o.incluirAnulados || !anulado(x))) l.push(x);
    }
    l.sort((a, b) => {
      const ta = tsDe(a.creadoEn || a.fechaRecepcion), tb = tsDe(b.creadoEn || b.fechaRecepcion);
      if (tb !== ta) return tb - ta;
      return String(b.folio || '').localeCompare(String(a.folio || ''));
    });
    const tope = lim === 0 || lim === Infinity ? 0 : (lim != null ? Math.floor(num(lim)) : 0);
    return tope > 0 && l.length > tope ? l.slice(0, tope) : l;
  }

  // ---------------- últimos 15 ingresos (v21.278) ----------------
  const K_ULT_ING = 'sar_ultimo_ingreso_etq', K_ING_IMP = 'sar_ingresos_impresos_etq';
  const TIPOS_ING = new Set(['INGRESO_PROVEEDOR', 'INGRESO_OC', 'INGRESO_INVENTARIO', 'INGRESO_LEVANTAMIENTO', 'entrada', 'carga masiva']);

  function tsDe(v) {
    if (!v) return 0;
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (v instanceof Date) return isNaN(v) ? 0 : v.getTime();
    if (typeof v === 'object' && typeof v.seconds === 'number') return v.seconds * 1000;
    const d = new Date(v); return isNaN(d) ? 0 : d.getTime();
  }
  function isoFecha(v) {
    if (!v) return '';
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const t = tsDe(v); if (!t) return '';
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function extraerOC(docTxt) { const m = /\bOC\s+([A-Z0-9-]+)/i.exec(String(docTxt || '')); return m ? m[1] : ''; }
  function extraerREC(docTxt) { const m = /\b(REC-[A-Z0-9-]+)/i.exec(String(docTxt || '')); return m ? m[1] : ''; }
  function claveIngreso(x) {
    return x.id ? 'id:' + x.id : [norm(x.nombre), norm(x.lote || 'S/L'), x.fechaIngreso || '', num(x.cantidad), norm(x.bodega || '')].join('|');
  }
  /** Filtra movimientos a ingresos reales, ordena del más reciente al más antiguo y toma los últimos N (por defecto 15). */
  function ultimosIngresosDe(movs, lim) {
    const out = [];
    (movs || []).forEach(m => {
      if (!m) return;
      const tipo = String(m.type || m.tipo || '').trim();
      if (!TIPOS_ING.has(tipo) && !TIPOS_ING.has(tipo.toLowerCase())) return;
      const q = Math.abs(num(m.quantity));
      if (!(q > 0)) return;
      const nombre = String(m.insumoName || m.item || m.articleName || '').trim();
      if (!nombre) return;
      const ts = tsDe(m.creadoEl || m.date || m.timestamp || m.fechaDocumento || m.fecha);
      const fechaIngreso = isoFecha(m.creadoEl || m.date || m.timestamp || m.fechaDocumento || m.fecha) || hoyISO();
      const docTxt = String(m.document || m.codigoIngreso || '');
      const item = {
        id: m.id || '',
        nombre,
        codigoSAR: codigoSARValido(m.codigoSAR),
        codigoMP: String(m.codigoMP || '').trim(),
        insumoId: String(m.idInsumoDestino || m.insumoId || '').trim(),
        lote: String(m.batch || m.lote || 'S/L').trim() || 'S/L',
        vence: (m.expirationDate && m.expirationDate !== 'N/A') ? String(m.expirationDate).trim() : (m.vence && m.vence !== 'N/A' ? String(m.vence).trim() : ''),
        fechaIngreso,
        cantidad: q,
        bodega: String(m.destinoNombre || m.destination || m.dest || m.bodega || 'Bodega Central').trim(),
        proveedor: String(m.provider || '').trim(),
        oc: String(m.oc || extraerOC(docTxt)).trim(),
        rec: String(m.rec || extraerREC(docTxt)).trim(),
        documento: docTxt,
        ts
      };
      item.key = claveIngreso(item);
      out.push(item);
    });
    out.sort((a, b) => (b.ts || 0) - (a.ts || 0) || String(b.fechaIngreso).localeCompare(String(a.fechaIngreso)));
    return out.slice(0, lim || 15);
  }
  function registrarUltimoIngreso(ing) {
    if (!ing || !ing.nombre) return null;
    const normIng = {
      id: ing.id || '',
      nombre: String(ing.nombre).trim(),
      codigoSAR: codigoSARValido(ing.codigoSAR),
      codigoMP: String(ing.codigoMP || '').trim(),
      insumoId: String(ing.insumoId || '').trim(),
      lote: String(ing.lote || 'S/L').trim() || 'S/L',
      vence: (ing.vence && ing.vence !== 'N/A') ? String(ing.vence).trim() : '',
      fechaIngreso: ing.fechaIngreso || hoyISO(),
      cantidad: Math.abs(num(ing.cantidad || ing.total)),
      bodega: String(ing.bodega || 'Bodega Central').trim(),
      proveedor: String(ing.proveedor || '').trim(),
      oc: String(ing.oc || '').trim(),
      rec: String(ing.rec || '').trim(),
      documento: String(ing.documento || '').trim(),
      ts: Date.now()
    };
    normIng.key = claveIngreso(normIng);
    try { sessionStorage.setItem(K_ULT_ING, JSON.stringify(normIng)); } catch (_) { /* sin storage */ }
    return normIng;
  }
  function obtenerUltimoIngresoSesion() {
    try {
      const r = JSON.parse(sessionStorage.getItem(K_ULT_ING) || 'null');
      if (r && r.nombre && Date.now() - num(r.ts) < 4 * 60 * 60 * 1000) return r;
    } catch (_) { /* nada */ }
    return null;
  }
  function leerImpresosSesion() {
    try { const a = JSON.parse(sessionStorage.getItem(K_ING_IMP) || '[]'); return new Set(Array.isArray(a) ? a : []); } catch (_) { return new Set(); }
  }
  function marcarIngresoImpreso(key) {
    if (!key) return;
    const s = leerImpresosSesion(); s.add(key);
    try { sessionStorage.setItem(K_ING_IMP, JSON.stringify([...s].slice(-120))); } catch (_) { /* sin storage */ }
  }
  function coincideRecien(a, b) {
    if (!a || !b) return false;
    if (a.id && b.id && a.id === b.id) return true;
    return norm(a.nombre) === norm(b.nombre) && norm(a.lote) === norm(b.lote) && num(a.cantidad) === num(b.cantidad) && norm(a.bodega) === norm(b.bodega);
  }
  async function cargarUltimosIngresos(lim) {
    const f = fs(), max = lim || 15;
    let lista = [];
    try {
      const sn = await f.getDocs(f.query(f.collection(db(), 'Historial_Movimientos'), f.orderBy('date', 'desc'), f.limit(120)));
      const raw = []; sn.forEach(d => raw.push({ id: d.id, ...d.data() }));
      lista = ultimosIngresosDe(raw, max);
    } catch (_) { lista = []; }
    const rec = obtenerUltimoIngresoSesion();
    if (rec) {
      const idx = lista.findIndex(x => coincideRecien(x, rec));
      if (idx >= 0) {
        const [hit] = lista.splice(idx, 1);
        hit.recienIngresado = true;
        lista.unshift(hit);
      } else {
        lista.unshift({ ...rec, recienIngresado: true });
        lista = lista.slice(0, max);
      }
    }
    return lista;
  }
  /** Renderiza el bloque reutilizable «Últimos ingresos registrados» con filtro local, badges y carga en un clic. */
  function renderBloqueUltimosIngresos(host, opc) {
    if (!host) return;
    const o = opc || {};
    let items = [], filtroQ = '', cargando = true, errTxt = '';
    const pintar = () => {
      const impresos = leerImpresosSesion();
      const q = norm(filtroQ);
      const vis = items.filter(x => !q || norm([x.nombre, x.lote, x.bodega, x.proveedor, x.documento, x.codigoMP].join(' ')).includes(q));
      host.innerHTML = `<section class="bu-ult" aria-label="Últimos ingresos registrados">
        <div class="bu-ult-cab">
          <div>
            <h4><i class="ph-bold ph-clock-counter-clockwise" aria-hidden="true"></i> Últimos ingresos registrados</h4>
            <small>Últimos ${Number(items.length || 15)} ingresos en bodega. Haz clic en una fila para cargar todos los campos de la etiqueta.</small>
          </div>
          <div class="bu-ult-ctrl">
            <input type="search" id="bu-ult-q" class="si-in bu-ult-in" placeholder="Filtrar estos 15 ingresos…" value="${esc(filtroQ)}" autocomplete="off" aria-label="Filtrar últimos ingresos">
            <button type="button" class="btn btn-outline btn-sm" id="bu-ult-ref" title="Actualizar listado"><i class="ph-bold ph-arrows-clockwise" aria-hidden="true"></i></button>
          </div>
        </div>
        ${cargando ? '<p class="si-v">Cargando últimos ingresos…</p>' : errTxt ? `<p class="si-v">${esc(errTxt)}</p>` : vis.length ? `
          <div class="bu-ult-tw">
            <table class="si-tb bu-ult-tb">
              <thead><tr><th>Producto</th><th>Lote</th><th>Vencimiento</th><th>Ingreso</th><th style="text-align:right;">Cantidad</th><th>Bodega</th><th></th></tr></thead>
              <tbody>
                ${vis.map((x, idx) => {
                  const imp = impresos.has(x.key);
                  const activo = o.claveActiva && o.claveActiva() === x.key;
                  return `<tr class="bu-ult-row${x.recienIngresado ? ' bu-ult-row--new' : ''}${activo ? ' bu-ult-row--sel' : ''}" data-ui-i="${Number(idx)}" tabindex="0" role="button">
                    <td>
                      <div class="bu-ult-nom">
                        <b>${esc(x.nombre)}</b>
                        <span class="bu-ult-badges">
                          ${x.recienIngresado ? '<span class="bu-tag bu-tag--new">RECIÉN INGRESADO</span>' : ''}
                          ${imp ? '<span class="bu-tag bu-tag--imp">IMPRESA</span>' : ''}
                        </span>
                      </div>
                      ${x.codigoMP || x.documento ? `<small>${x.codigoMP ? 'ID ' + esc(x.codigoMP) : ''}${x.codigoMP && x.documento ? ' · ' : ''}${esc(x.documento)}</small>` : ''}
                    </td>
                    <td><b>${esc(x.lote)}</b></td>
                    <td>${x.vence ? esc(fechaCL(x.vence)) : '—'}</td>
                    <td>${esc(fechaCL(x.fechaIngreso))}</td>
                    <td style="text-align:right;"><b>${esc(x.cantidad.toLocaleString('es-CL'))}</b> u.</td>
                    <td>${esc(x.bodega)}${window.SAR_BodegaRecepcion ? window.SAR_BodegaRecepcion.badgeHtml(x.bodega, { corto: true }) : ''}</td><!-- guardian-ok: badgeHtml escapado en SAR_BodegaRecepcion -->
                    <td style="text-align:right;"><button type="button" class="btn btn-outline btn-sm bu-ult-btn" data-ui-i="${Number(idx)}"><i class="ph-bold ph-tag" aria-hidden="true"></i> Cargar etiqueta</button></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>` : `<p class="si-v">${q ? 'Ninguno de los últimos 15 ingresos coincide con el filtro.' : 'Aún no hay ingresos registrados.'}</p>`}
      </section>`;
      const iq = host.querySelector('#bu-ult-q');
      if (iq) iq.oninput = (e) => { const p = e.target.selectionStart; filtroQ = e.target.value; pintar(); const n = host.querySelector('#bu-ult-q'); if (n) { n.focus(); n.setSelectionRange(p, p); } };
      const br = host.querySelector('#bu-ult-ref');
      if (br) br.onclick = () => cargar();
      host.querySelectorAll('[data-ui-i]').forEach(el => {
        const elegir = (e) => {
          e.stopPropagation();
          const it = vis[Number(el.dataset.uiI)];
          if (it && o.onElegir) o.onElegir(it);
        };
        el.addEventListener('click', elegir);
        if (el.tagName === 'TR') el.addEventListener('keydown', (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); elegir(k); } });
      });
    };
    const cargar = async () => {
      cargando = true; errTxt = ''; pintar();
      try { items = await cargarUltimosIngresos(15); }
      catch (e) { errTxt = 'No se pudieron leer los últimos ingresos.'; }
      cargando = false; pintar();
    };
    cargar();
    return { refrescar: pintar, recargar: cargar };
  }

  /** SVG del QR real en vista previa (usa matrizQR cuando la librería qrcode está cargada; si no, muestra bloque limpio). */
  function qrSVG(folio, ladoPx) {
    const sz = Math.max(36, Math.floor(num(ladoPx) || 54));
    if (typeof window !== 'undefined' && window.qrcode) {
      try {
        const m = matrizQR(URL_APP + '#bulto=' + String(folio || 'BUL-2026-000001'));
        const n = m.length;
        const rects = [];
        for (let r = 0; r < n; r++) {
          for (let c = 0; c < n; c++) {
            if (m[r][c]) rects.push(`<rect x="${c}" y="${r}" width="1" height="1"/>`);
          }
        }
        return `<svg class="bu-lp-qr" viewBox="0 0 ${n} ${n}" width="${sz}" height="${sz}" aria-label="QR ${esc(folio)}"><rect width="${n}" height="${n}" fill="#fff"/><g fill="#111">${rects.join('')}</g></svg>`;
      } catch (e) { /* fallback abajo */ }
    }
    return `<div class="bu-lp-qr-ph" style="width:${sz}px;height:${sz}px;" aria-hidden="true">QR</div>`;
  }

  /** Emblema monocromo SVG compacto de Visor (mismo hexágono + cruz que ^GFA y PDF) para la cabecera de vista previa. */
  function logoMiniSVG(px) {
    const s = Math.max(12, Math.floor(num(px) || 14));
    return `<svg class="bu-lp-logo-mini" viewBox="0 0 200 200" width="${s}" height="${s}" aria-hidden="true"><polygon points="100,12 176.2,56 176.2,144 100,188 23.8,144 23.8,56" fill="#111111"/><path d="M88 62h24v26h26v24h-26v26H88v-26H62V88h26z" fill="#FFFFFF"/></svg>`;
  }

  /** Vista previa rápida de etiqueta LPN (100×60 mm con QR o 50×30 mm sin QR) + código de barras Code 128. */
  function htmlVistaPreviaEtiqueta(sel, opc) {
    if (!sel || !sel.nombre) return '';
    const incBod = Boolean((opc && opc.incluirBodega) || (sel && sel.incluirBodega));
    const fmt = normalizarFormato((opc && opc.formato) || (sel && sel.formato) || formatoPreferido());
    const sar = codigoSARValido(sel.codigoSAR);
    const bod = bodegaActualDe(sel);
    const code = String(sel.folio || 'BUL-2026-000001').trim().toUpperCase().slice(0, 18);
    const svg = barrasSVGAuto(code, fmt === '50x30' ? 22 : 26);
    const esInt = sel.nivel === 'interior';
    const esUni = esUnidad(sel);
    const cantNum = num(sel.inicial != null ? sel.inicial : (sel.contenido != null ? sel.contenido : (sel.total != null ? sel.total : sel.porCaja)));
    const loteTxt = String(sel.lote || 'S/L').trim() || 'S/L';
    const esSL = /^s\/?l$|^n\/?a$/i.test(loteTxt);
    const fRec = fechaCL(fechaEtiqueta(sel));
    if (fmt === '50x30') {
      const cantTxt = esInt
        ? `${cantNum || num(sel.subPor)} u. · INT ${num(sel.n) || 1}/${num(sel.de) || 1}`
        : (esUni
          ? '1 u. · UNI'
          : (num(sel.subPor) > 0 && sel.tieneSub
            ? `${num(sel.subPor)} u. · INT`
            : (num(sel.porCaja) > 0 ? `${num(sel.porCaja)} u.` : (cantNum ? `${cantNum} u.` : '—'))));
      return `<div class="bu-lp-wrap">
        <div class="bu-lp-head"><span>Vista previa etiqueta compacta (50 × 30 mm · Code 128 Subset C · sin QR)</span>${sel.recienIngresado ? '<span class="bu-tag bu-tag--new">RECIÉN INGRESADO</span>' : ''}</div>
        <div class="bu-lp-card bu-lp-card--50x30">
          <div class="bu-lp-top"><span class="bu-lp-brand">${logoMiniSVG(13)}<b>${esc(sar || (esUni ? 'UNIDAD' : 'BULTO'))}</b></span><span>${esc(cantTxt)}</span></div>
          <div class="bu-lp-nom bu-lp-nom--2l">${esc(String(sel.nombre).toUpperCase())}</div>
          <div class="bu-lp-meta bu-lp-meta--50"><span>${esSL ? 'S/L' + (fRec ? ' · ' + esc(fRec) : '') : 'L: ' + esc(loteTxt)}${incBod && bod ? ' · ' + esc(bod) : ''}</span><span>${sel.vence ? 'V: ' + esc(fechaCL(sel.vence)) : 'Sin vto'}</span></div>
          ${(esInt || (esUni && sel.enCaja)) && sel.padre ? `<div class="bu-lp-subint bu-lp-subint--50">Va dentro de ${esc(sel.padre)}</div>` : ''}
          <div class="bu-lp-bar bu-lp-bar--50x30">${svg}<small>${esc(code)}</small></div>
        </div>
      </div>`;
    }
    const derTop = esInt
      ? `${cantNum ? cantNum + ' u. · ' : ''}INT ${num(sel.n) || 1}/${num(sel.de) || 1}`
      : (esUni ? '1 u. · UNIDAD' : (cantNum ? cantNum + ' u.' : '—'));
    const qrHtml = qrSVG(code, 54);
    return `<div class="bu-lp-wrap">
      <div class="bu-lp-head"><span>Vista previa etiqueta LPN (100 × 60 mm · 203 dpi)</span>${sel.recienIngresado ? '<span class="bu-tag bu-tag--new">RECIÉN INGRESADO</span>' : ''}</div>
      <div class="bu-lp-card">
        <div class="bu-lp-top"><span class="bu-lp-brand">${logoMiniSVG(15)}<b>${esc(sar || 'VISOR LOGÍSTICO SAR')}</b></span><span class="bu-lp-rec">RECIBIDO ${esc(fRec)}</span><span>${esc(derTop)}${incBod && bod ? ' · ' + esc(bod) : ''}</span></div>
        <div class="bu-lp-nom">${esc(String(sel.nombre).toUpperCase())}</div>
        <div class="bu-lp-meta"><span>${esSL ? 'LOTE S/L · ING ' + esc(fRec) : 'LOTE ' + esc(loteTxt)}</span><span>VENCE ${sel.vence ? esc(fechaCL(sel.vence)) : '—'}</span></div>
        ${esInt && sel.padre ? `<div class="bu-lp-subint">Va dentro de ${esc(sel.padre)} · INT ${num(sel.n) || 1}/${num(sel.de) || 1}</div>` : (esUni && sel.enCaja && sel.padre ? `<div class="bu-lp-subint">Va dentro de ${esc(sel.padre)} · UNI ${num(sel.n) || 1}/${num(sel.de) || 1}</div>` : '')}
        ${lineaOrigen(sel) ? `<div class="bu-lp-org">${esc(lineaOrigen(sel))}</div>` : ''}
        <div class="bu-lp-foot-row"><div class="bu-lp-bar">${svg}<small>${esc(code)}</small></div>${qrHtml}</div>
      </div>
    </div>`;
  }

  // ---------------- v21.340: detección de tandas activas, interiores y anulación/reemplazo atómico ----------------
  const loteNormB = (v) => String(v == null ? '' : v).trim().toUpperCase() || 'S/L';
  /** Puro: bultos maestros activos (no anulados, no vacíos/entregados) del mismo producto + lote (+ bodega si se indica). */
  function buscarTandasActivas(sel, listaBultos) {
    if (!sel || (!sel.insumoId && !sel.nombre)) return [];
    const lt = loteNormB(sel.lote), bod = norm(bodegaActualDe(sel));
    const nomSel = norm(sel.nombre);
    return (listaBultos || []).filter(b => {
      if (!b || anulado(b) || esTag(b) || esUnidad(b) || b.nivel === 'interior') return false;
      if (['VACIA', 'ENTREGADA'].includes(String(b.estado || '').toUpperCase()) || !(num(b.contenido) > 0)) return false;
      const mismoProd = (sel.insumoId && b.insumoId && String(b.insumoId) === String(sel.insumoId))
        || (nomSel && norm(b.nombre) === nomSel);
      if (!mismoProd) return false;
      if (loteNormB(b.lote) !== lt) return false;
      if (bod && bodegaActualDe(b) && norm(bodegaActualDe(b)) !== bod) return false;
      return true;
    }).sort((a, b) => String(a.folio).localeCompare(String(b.folio)));
  }

  /** v21.340: agrega etiquetas interiores faltantes sobre un bulto maestro existente sin duplicar folio maestro ni tocar Insumos. */
  async function agregarInteriores(folioPadre, opc) {
    const o = opc || {}, f = fs(), D = db();
    const fo = String(folioPadre || '').trim();
    if (!fo) throw new Error('Falta el folio de la caja principal.');
    const prev = await leer(fo);
    if (!prev) throw new Error(`${fo} no existe en el sistema.`);
    if (anulado(prev)) throw new Error(mensajeAnulado(prev));
    if (esTag(prev)) throw new Error(avisoTag(fo));
    if (esUnidad(prev) || prev.nivel === 'interior') throw new Error(`${fo} no es una caja principal.`);
    if (['VACIA', 'ENTREGADA'].includes(String(prev.estado || '').toUpperCase()) || !(num(prev.contenido) > 0)) {
      throw new Error(`${fo} no tiene unidades activas para subdividir.`);
    }
    const cantPadre = num(prev.contenido);
    const existentes = Array.isArray(prev.hijos) ? prev.hijos.slice() : [];
    const hijosDocs = (await Promise.all(existentes.map(h => leer(h)))).filter(Boolean);
    const hijosActivos = hijosDocs.filter(h => !anulado(h) && !['VACIA', 'ENTREGADA'].includes(String(h.estado || '').toUpperCase()) && num(h.contenido) > 0);
    const cubierto = hijosActivos.reduce((s, h) => s + num(h.contenido), 0);
    const restante = Math.max(0, cantPadre - cubierto);
    if (restante <= 0) throw new Error(`${fo} ya tiene sus ${hijosActivos.length} etiquetas interiores cubriendo las ${cantPadre} u.`);

    let partes = [];
    if (num(o.subPor) > 0) partes = repartirCajas(restante, Math.floor(num(o.subPor)));
    else if (num(o.cantidadInteriores) > 0) partes = repartirEnCajas(restante, Math.floor(num(o.cantidadInteriores)));
    else throw new Error('Indica cuántas unidades trae cada etiqueta interior (o cuántas interiores generar).');
    if (!partes.length) throw new Error('No hay unidades suficientes para generar etiquetas interiores.');
    if (partes.length > 300) throw new Error(`Serían ${partes.length} etiquetas interiores: revisa la distribución.`);

    const { anio, ini } = await reservarFolios(partes.length);
    const nuevosFolios = partes.map((_, idx) => `BUL-${anio}-${String(ini + idx).padStart(6, '0')}`);
    const porSub = num(o.subPor) > 0 ? Math.floor(num(o.subPor)) : Math.max(...partes);
    const totalSub = hijosActivos.length + partes.length;

    const res = await f.runTransaction(D, async (tx) => {
      const sP = await tx.get(ref(fo));
      if (!sP.exists()) throw new Error(`${fo} ya no existe.`);
      const pa = { ...sP.data() };
      if (anulado(pa)) throw new Error(mensajeAnulado(pa));
      const ahora = new Date().toISOString(), por = usuario();
      const bod = bodegaActualDe(pa), ub = ubicacionActualDe(pa), sar = codigoSARValido(pa.codigoSAR);
      const baseN = hijosActivos.length;
      const nuevosDocs = nuevosFolios.map((fh, j) => ({
        tipo: 'bulto',
        grupo: pa.grupo || pa.folio,
        folio: fh,
        nivel: 'interior',
        padre: pa.folio,
        padreN: num(pa.n) || 1,
        padreDe: num(pa.de) || 1,
        n: baseN + j + 1,
        de: totalSub,
        estado: 'CERRADA',
        nombre: pa.nombre || '',
        insumoId: pa.insumoId || '',
        codigoSAR: sar,
        codigoMP: pa.codigoMP || '',
        bodega: bod,
        bodegaActual: bod,
        ubicacionActual: ub,
        lote: pa.lote || 'S/L',
        vence: pa.vence || '',
        proveedor: pa.proveedor || '',
        oc: pa.oc || '',
        rec: pa.rec || '',
        fechaRecepcion: pa.fechaRecepcion || hoyISO(),
        contenido: partes[j],
        inicial: partes[j],
        porCaja: porSub,
        totalGrupo: num(pa.totalGrupo || pa.inicial || pa.contenido),
        creadoEn: ahora,
        creadoPor: por,
        impresiones: 0,
        historial: [{ accion: 'CREADO_INTERIOR', por, en: ahora, padre: pa.folio }]
      }));
      const hijosActualizados = [...new Set([...(Array.isArray(pa.hijos) ? pa.hijos : []), ...nuevosFolios])];
      const estTxt = `${totalSub} interiores × ${porSub} u.`;
      const histP = (Array.isArray(pa.historial) ? pa.historial : []).concat([{ accion: 'AGREGA_INTERIORES', por, en: ahora, agregados: nuevosFolios.length, folios: nuevosFolios.slice(0, 20) }]).slice(-40);
      const padreAct = { ...pa, hijos: hijosActualizados, subcajas: totalSub, porSubcaja: porSub, estructuraTexto: estTxt, historial: histP, actualizado: ahora };
      tx.set(ref(fo), padreAct, { merge: true });
      nuevosDocs.forEach(h => tx.set(ref(h.folio), h));
      return { padre: padreAct, nuevosInteriores: nuevosDocs, todosInteriores: [...hijosActivos, ...nuevosDocs] };
    });
    invalidarCacheBultos();
    return res;
  }

  /** v21.340 / v21.348: anula uno o más bultos y TODOS sus descendientes por BFS (subcajas + unidades internas) sin tocar Insumos ni Historial_Movimientos. */
  async function anularBultos(folios, opc) {
    const o = opc || {}, f = fs(), D = db();
    const baseFolios = [...new Set((Array.isArray(folios) ? folios : [folios]).map(x => String(x || '').trim()).filter(Boolean))];
    if (!baseFolios.length) throw new Error('Indica al menos un folio a anular.');
    const motivo = String(o.motivo || 'Etiqueta mal generada').trim().slice(0, 180);
    const reemplazadoPor = String(o.reemplazadoPor || '').trim();

    const { folios: lista, docsMap } = await descubrirDescendientesBFS(baseFolios);
    const ahora = new Date().toISOString(), por = usuario();

    // Supera umbral seguro de tx (> 180): escribir en writeBatch secuenciales de 400 (no toca stock ni historial)
    if (lista.length > 180) {
      const ops = [], anulados = [];
      lista.forEach(fo => {
        const b = docsMap.get(fo);
        if (!b || anulado(b)) return;
        const hist = (Array.isArray(b.historial) ? b.historial : []).concat([{ accion: 'ANULADO', por, en: ahora, motivo, ...(reemplazadoPor ? { reemplazadoPor } : {}) }]).slice(-40);
        const upd = {
          estado: 'ANULADO', anulado: true, anuladoPor: por, anuladoEn: ahora,
          motivoAnulacion: motivo, ...(reemplazadoPor ? { reemplazadoPor } : {}),
          actualizado: ahora, historial: hist
        };
        ops.push({ folio: b.folio || fo, data: upd, merge: true });
        anulados.push({ ...b, ...upd });
      });
      await escribirBultosEnLotes(f, D, ops, 400);
      return { anulados, cantidad: anulados.length, motivo, reemplazadoPor };
    }

    const res = await f.runTransaction(D, async (tx) => {
      const snaps = await Promise.all(lista.map(fo => tx.get(ref(fo))));
      const anulados = [];
      snaps.forEach((sn, idx) => {
        if (!sn.exists()) return;
        const b = { ...sn.data() };
        if (anulado(b)) return;
        const fo = b.folio || lista[idx];
        const hist = (Array.isArray(b.historial) ? b.historial : []).concat([{ accion: 'ANULADO', por, en: ahora, motivo, ...(reemplazadoPor ? { reemplazadoPor } : {}) }]).slice(-40);
        const upd = {
          estado: 'ANULADO',
          anulado: true,
          anuladoPor: por,
          anuladoEn: ahora,
          motivoAnulacion: motivo,
          ...(reemplazadoPor ? { reemplazadoPor } : {}),
          actualizado: ahora,
          historial: hist
        };
        tx.set(ref(fo), upd, { merge: true });
        anulados.push({ ...b, ...upd });
      });
      return { anulados, cantidad: anulados.length, motivo, reemplazadoPor };
    });
    invalidarCacheBultos();
    return res;
  }

  /** v21.340 / v21.348: anula tanda anterior (BFS recursivo) y crea la nueva (2 o 3 niveles) sin tocar Insumos; usa writeBatch en bloques de 400 cuando > 180 ops. */
  async function reemplazarTanda(foliosAnteriores, datosNuevaTanda, opc) {
    const o = opc || {}, f = fs(), D = db(), g = datosNuevaTanda || {};
    const prevBase = [...new Set((Array.isArray(foliosAnteriores) ? foliosAnteriores : [foliosAnteriores]).map(x => String(x || '').trim()).filter(Boolean))];
    if (!prevBase.length) throw new Error('Indica la etiqueta o tanda anterior a reemplazar.');
    const plan = planCajas(g), cajas = plan.map(p => p.q);
    if (!cajas.length) throw new Error('Indica el total de unidades y las unidades por caja para la nueva tanda.');
    const conUni = plan.some(p => p.unidadesPorHijo && p.unidadesPorHijo.length > 0);
    const nFol = plan.reduce((t, p) => t + 1 + p.hijos.length + (p.unidadesPorHijo || []).reduce((s, u) => s + u, 0), 0);
    const topeFol = conUni ? 1500 : 600;
    if (cajas.length > 300 || nFol > topeFol) throw new Error(`Demasiadas etiquetas para el reemplazo (${nFol}, máx. ${topeFol}): revisa las unidades por caja.`);
    const motivo = String(o.motivo || 'Reetiquetado por corrección de presentación').trim().slice(0, 180);

    const { folios: prevLista, docsMap: prevDocsMap } = await descubrirDescendientesBFS(prevBase);
    const prevRef = [...prevDocsMap.values()].find(b => b && !anulado(b)) || [...prevDocsMap.values()][0] || {};

    const { anio, ini } = await reservarFolios(nFol);
    const folBul = (k) => `BUL-${anio}-${String(ini + k).padStart(6, '0')}`;
    const folUni = (k) => `UNI-${anio}-${String(ini + k).padStart(6, '0')}`;
    const nuevoGrupo = folBul(0);

    const armarNuevos = (ahora, por) => {
      const bodVal = g.bodega || prevRef.bodega || '', sar = codigoSARValido(g.codigoSAR || prevRef.codigoSAR) || buscarCodigoSAR(g.insumoId || prevRef.insumoId, g.nombre || prevRef.nombre);
      const porCaja = num(g.cajas) > 0 ? Math.max(...cajas) : num(g.porCaja);
      const totalGrupo = cajas.reduce((s, x) => s + x, 0);
      const ingresoOpId = g.ingresoOpId != null ? g.ingresoOpId : (prevRef.ingresoOpId || '');
      const regularizacionId = g.regularizacionId != null ? g.regularizacionId : (prevRef.regularizacionId || '');
      const fechaIngreso = g.fechaIngreso != null ? g.fechaIngreso : (prevRef.fechaIngreso || '');
      const origenVal = g.origen || prevRef.origen || '';
      const entregaVal = g.entrega || prevRef.entrega || null;
      const estadoCaja = g.estadoCaja === 'ABIERTA' ? 'ABIERTA' : 'CERRADA';
      const comun = {
        tipo: 'bulto', grupo: nuevoGrupo, estado: estadoCaja, nombre: g.nombre || prevRef.nombre || '',
        insumoId: g.insumoId || prevRef.insumoId || '', codigoSAR: sar, codigoMP: g.codigoMP || prevRef.codigoMP || '',
        bodega: bodVal, bodegaActual: bodegaActualDe(g) || bodegaActualDe(prevRef) || bodVal, ubicacionActual: normUbic(g.ubicacionActual !== undefined ? g.ubicacionActual : prevRef.ubicacionActual),
        lote: g.lote || prevRef.lote || 'S/L', vence: g.vence != null ? g.vence : (prevRef.vence || ''), proveedor: g.proveedor != null ? g.proveedor : (prevRef.proveedor || ''), oc: g.oc != null ? g.oc : (prevRef.oc || ''), rec: g.rec != null ? g.rec : (prevRef.rec || ''),
        fechaRecepcion: g.fechaRecepcion || prevRef.fechaRecepcion || hoyISO(), creadoEn: ahora, creadoPor: por, impresiones: 0,
        etiqueta_impresa: false, impresa_en: null,
        reemplazaA: prevBase,
        historial: [{ accion: 'CREADO_REEMPLAZO', por, en: ahora, reemplazaA: prevBase, motivo }],
        ...(origenVal ? { origen: origenVal } : {}),
        ...(ingresoOpId ? { ingresoOpId } : {}),
        ...(regularizacionId ? { regularizacionId } : {}),
        ...(fechaIngreso ? { fechaIngreso } : {}),
        ...(entregaVal ? { entrega: entregaVal } : {})
      };
      const nuevos = []; let k = 0;
      plan.forEach((p, i) => {
        const fp = folBul(k++);
        const hijos = p.hijos.map(() => folBul(k++));
        const tieneUniCaja = Array.isArray(p.unidadesPorHijo) && p.unidadesPorHijo.length > 0;
        nuevos.push({ ...comun, folio: fp, n: i + 1, de: cajas.length, contenido: p.q, inicial: p.q, porCaja, totalGrupo, ...(hijos.length ? { hijos, subcajas: hijos.length, porSubcaja: Math.floor(num(g.subPor)) } : {}), ...(tieneUniCaja ? { conUnidadesInternas: true } : {}) });
        p.hijos.forEach((q, j) => {
          const qU = tieneUniCaja ? num(p.unidadesPorHijo[j]) : 0;
          const folsU = qU > 0 ? Array.from({ length: qU }, () => folUni(k++)) : [];
          nuevos.push({ ...comun, folio: hijos[j], nivel: 'interior', padre: fp, padreN: i + 1, padreDe: cajas.length, n: j + 1, de: hijos.length, contenido: q, inicial: q, porCaja: Math.floor(num(g.subPor)), totalGrupo, ...(folsU.length ? { hijos: folsU, subcajas: folsU.length, porSubcaja: 1, conUnidadesInternas: true } : {}) });
          folsU.forEach((fu, uIdx) => {
            nuevos.push({ ...comun, folio: fu, nivel: 'unidad', enCaja: true, estado: 'ETIQUETADA', padre: hijos[j], abuelo: fp, padreN: j + 1, padreDe: hijos.length, n: uIdx + 1, de: qU, contenido: 1, inicial: 1, porCaja: 1, totalGrupo });
          });
        });
      });
      return nuevos;
    };

    // Supera umbral seguro de tx (> 180 escrituras): ejecutar en writeBatch secuenciales de 400 ops (no toca Insumos)
    if (prevLista.length + nFol > 180) {
      const ahora = new Date().toISOString(), por = usuario();
      const nuevos = armarNuevos(ahora, por);
      const ops = [], anulados = [];
      prevLista.forEach(fo => {
        const b = prevDocsMap.get(fo);
        if (!b || anulado(b)) return;
        const fReal = b.folio || fo;
        const hist = (Array.isArray(b.historial) ? b.historial : []).concat([{ accion: 'ANULADO', por, en: ahora, motivo, reemplazadoPor: nuevoGrupo }]).slice(-40);
        ops.push({ folio: fReal, data: { estado: 'ANULADO', anulado: true, anuladoPor: por, anuladoEn: ahora, motivoAnulacion: motivo, reemplazadoPor: nuevoGrupo, actualizado: ahora, historial: hist }, merge: true });
        anulados.push(fReal);
      });
      nuevos.forEach(nb => ops.push({ folio: nb.folio, data: nb, merge: false }));
      const batchRes = await escribirBultosEnLotes(f, D, ops, 400);
      try { sessionStorage.removeItem('etq-pend'); } catch (e) { /* sin almacenamiento */ }
      return { anulados, nuevos, nuevoGrupo, porLotes: true, lotes: batchRes.lotes };
    }

    const res = await f.runTransaction(D, async (tx) => {
      const snaps = await Promise.all(prevLista.map(fo => tx.get(ref(fo))));
      const ahora = new Date().toISOString(), por = usuario();
      const nuevos = armarNuevos(ahora, por);
      const anulados = [];
      snaps.forEach((sn, idx) => {
        if (!sn.exists()) return;
        const b = { ...sn.data() };
        if (anulado(b)) return;
        const fo = b.folio || prevLista[idx];
        const hist = (Array.isArray(b.historial) ? b.historial : []).concat([{ accion: 'ANULADO', por, en: ahora, motivo, reemplazadoPor: nuevoGrupo }]).slice(-40);
        tx.set(ref(fo), { estado: 'ANULADO', anulado: true, anuladoPor: por, anuladoEn: ahora, motivoAnulacion: motivo, reemplazadoPor: nuevoGrupo, actualizado: ahora, historial: hist }, { merge: true });
        anulados.push(fo);
      });
      nuevos.forEach(nb => tx.set(ref(nb.folio), nb));
      return { anulados, nuevos, nuevoGrupo };
    });
    invalidarCacheBultos();
    try { sessionStorage.removeItem('etq-pend'); } catch (e) { /* sin almacenamiento */ }
    return res;
  }

  /** v21.347 / v21.348: edita el desglose físico (2 o 3 niveles) manteniendo BLOQUEADO el total de unidades de la tanda. */
  async function editarDesgloseTanda(maestrasActuales, intsActuales, opc) {
    const o = opc || {};
    const ms = (Array.isArray(maestrasActuales) ? maestrasActuales : []).filter(b => b && !anulado(b) && b.nivel !== 'interior' && !esUnidad(b));
    if (!ms.length) throw new Error('No hay cajas maestras activas para editar el desglose.');
    const totalFijo = ms.reduce((s, b) => s + num(b.contenido), 0);
    const calc = calcularPlanDesgloseFijo(totalFijo, { cajas: o.cajas, porCaja: o.porCaja, uInterior: o.uInterior, prioridad: o.prioridad, etiquetarUnidades: !!o.etiquetarUnidades });
    if (!calc.ok) throw new Error(calc.error);
    const ref0 = ms[0];
    const foliosPrev = [...new Set([
      ...ms.map(b => b.folio),
      ...(Array.isArray(intsActuales) ? intsActuales : []).filter(h => h && !anulado(h)).map(h => h.folio),
      ...(Array.isArray(o.unidadesActuales) ? o.unidadesActuales : []).filter(u => u && !anulado(u)).map(u => u.folio)
    ].filter(Boolean))];
    const datosNueva = {
      nombre: ref0.nombre || '',
      insumoId: ref0.insumoId || '',
      codigoSAR: codigoSARValido(ref0.codigoSAR),
      codigoMP: ref0.codigoMP || '',
      bodega: ref0.bodega || bodegaActualDe(ref0),
      bodegaActual: bodegaActualDe(ref0),
      ubicacionActual: ubicacionActualDe(ref0),
      lote: ref0.lote || 'S/L',
      vence: ref0.vence || '',
      proveedor: ref0.proveedor || '',
      oc: ref0.oc || '',
      rec: ref0.rec || '',
      fechaRecepcion: ref0.fechaRecepcion || hoyISO(),
      fechaIngreso: ref0.fechaIngreso || '',
      ingresoOpId: ref0.ingresoOpId || '',
      regularizacionId: ref0.regularizacionId || '',
      origen: ref0.origen || '',
      entrega: ref0.entrega || null,
      estadoCaja: ms.length === 1 && calc.nMaestras === 1 && ref0.estado === 'ABIERTA' ? 'ABIERTA' : 'CERRADA',
      total: totalFijo,
      cajas: calc.cajas,
      porCaja: calc.porCaja,
      subPor: calc.uInterior,
      etiquetarUnidades: !!calc.etiquetarUnidades,
      permitirSubIgualCaja: true
    };
    const r = await reemplazarTanda(foliosPrev, datosNueva, { motivo: o.motivo || 'Edición de desglose de empaque' });
    const nuevasMaestras = r.nuevos.filter(b => b.nivel !== 'interior' && !esUnidad(b));
    const nuevosInteriores = r.nuevos.filter(b => b.nivel === 'interior');
    const nuevasUnidades = r.nuevos.filter(esUnidad);
    return { ...r, maestras: nuevasMaestras, interiores: nuevosInteriores, unidades: nuevasUnidades, totalUnidades: totalFijo, plan: calc };
  }

  /** Modal para agregar etiquetas internas (50×30 mm) a un bulto maestro existente sin duplicar folio maestro. */
  function modalModificarInteriores(padre, alListo) {
    if (!padre || !padre.folio) return null;
    const cant = num(padre.contenido);
    const yaHijos = Array.isArray(padre.hijos) ? padre.hijos.length : 0;
    const ov = ventana(`Agregar etiquetas internas · ${padre.folio}`, `
      <p class="si-v">Bulto maestro <b>${esc(padre.folio)}</b> · ${esc(padre.nombre || '')} · Lote <b>${esc(padre.lote || 'S/L')}</b> · <b>${num(cant)} u.</b>${yaHijos ? ` (ya tiene ${num(yaHijos)} interiores vinculadas)` : ''}.</p>
      <p class="si-v">Se conserva el mismo folio maestro y se generan solo las etiquetas internas faltantes en formato <b>50 × 30 mm</b>. El stock en Existencias no cambia.</p>
      <div class="bu-g3">
        <label class="bu-l">Unidades por etiqueta interior<input id="bu-mi-sub" type="number" min="1" max="${Math.max(1, cant)}" class="si-in" value="${cant > 1 ? 1 : 1}" inputmode="numeric"><small>Ej.: caja de 10 u. con 10 internas de 1 u.</small></label>
        <div class="bu-l"><span>Etiquetas internas a generar</span><b class="bu-cifra" id="bu-mi-cnt">${num(cant)}</b></div>
      </div>
      <div class="fp-facc">
        <button type="button" class="btn btn-secondary" id="bu-mi-x">Cancelar</button>
        <button type="button" class="btn btn-primary" id="bu-mi-ok">Generar e imprimir internas (50×30 mm)</button>
      </div>`, { encima: true });
    const inp = ov.querySelector('#bu-mi-sub'), cnt = ov.querySelector('#bu-mi-cnt'), okBtn = ov.querySelector('#bu-mi-ok');
    const calc = () => { const sp = Math.max(1, Math.floor(num(inp.value) || 1)); cnt.textContent = String(Math.ceil(Math.max(0, cant) / sp)); };
    inp.oninput = calc; calc();
    ov.querySelector('#bu-mi-x').onclick = () => ov.cerrar();
    okBtn.onclick = async () => {
      const sp = Math.max(1, Math.floor(num(inp.value) || 0));
      if (!(sp > 0)) { toast('Etiquetas internas', 'Indica las unidades por etiqueta interior.', 'warning'); return; }
      okBtn.disabled = true;
      try {
        const r = await agregarInteriores(padre.folio, { subPor: sp });
        ov.cerrar();
        toast('Etiquetas internas creadas', `${r.nuevosInteriores.length} etiqueta(s) internas vinculadas a ${padre.folio}.`, 'success');
        await modalSeleccionImpresion({
          titulo: `Imprimir internas de ${padre.folio}`,
          padre: r.padre,
          interiores: r.nuevosInteriores,
          preseleccionarPadre: false,
          preseleccionarInteriores: true
        });
        if (typeof alListo === 'function') alListo(r);
      } catch (e) {
        toast('No se pudieron crear', (e && e.message) || String(e), 'error');
        okBtn.disabled = false;
      }
    };
    return ov;
  }

  // ---------------- diálogo: crear o reimprimir etiquetas ----------------
  let insumos = null;
  async function cargarInsumos() { if (insumos) return insumos; const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(5000))), l = []; sn.forEach(d => l.push({ id: d.id, ...d.data() })); insumos = l; return l; }
  const lotesDe = (d) => (Array.isArray(d.batches) && d.batches.length ? d.batches : [{ batch: d.batch || 'S/L', quantity: d.quantity, expirationDate: d.expirationDate || '' }]).filter(b => num(b.quantity) > 0);

  function ventana(titulo, html, opc) {
    if (!(opc && opc.encima)) document.querySelectorAll('.bu-ov').forEach(x => (x.cerrar ? x.cerrar() : x.remove()));   /* cerrar: también apaga su cámara */
    const ov = document.createElement('div'); ov.className = 'bu-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = `<div class="bu-c"><div class="bu-cab"><h3>${esc(titulo)}</h3><button type="button" class="fp-x bu-x" aria-label="Cerrar">×</button></div><div class="bu-b">${html}</div></div>`;
    const cerrar = () => { ov.remove(); document.removeEventListener('keydown', tecla, true); if (ov._fin) ov._fin(); };
    const tecla = (e) => { if (e.key !== 'Escape') return; const v = document.querySelectorAll('.bu-ov'); if (v[v.length - 1] !== ov) return; e.stopPropagation(); cerrar(); };   /* con dos ventanas, Escape cierra solo la de arriba */
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('.bu-x')) cerrar(); }); document.addEventListener('keydown', tecla, true);
    document.body.appendChild(ov); ov.cerrar = cerrar; return ov;
  }

  /** pref: {nombre, insumoId, codigoMP, bodega, lote, vence, total, proveedor, oc, rec, fechaRecepcion, lineas:[…mismos campos], conteo}
   *  v21.238: cajas grandes con cajas interiores (subPor) y modo «conteo»: etiquetar stock que ya estaba en el sistema contándolo
   *  (si se cuenta más, se suma con un ajuste AJU; si se cuenta menos, queda en el informe de diferencias). */
  const textoDif = (dif, esSuper) => dif > 0 ? (esSuper ? 'Se sumará al stock (ajuste por conteo, con código).' : 'Quedará como solicitud de ajuste para el superadministrador.') : dif < 0 ? (esSuper ? 'Faltan unidades: se descontarán de este lote (ajuste por conteo, con código).' : 'Faltan unidades: quedará como solicitud de ajuste a la baja.') : dif === 0 ? 'Cuadra con el sistema.' : '';
  async function etiquetar(pref) {
    const p = pref || {}, lineas = Array.isArray(p.lineas) && p.lineas.length ? p.lineas : null, conteo = !!p.conteo;
    const ov = ventana(conteo ? 'Etiquetar stock existente (con conteo)' : 'Etiquetas de bulto', `<div class="bu-tabs"><button type="button" class="on" data-t="nueva">${conteo ? 'Contar y etiquetar' : 'Nuevas etiquetas'}</button><button type="button" data-t="re">Reimprimir existentes</button></div><div class="bu-pane" data-p="nueva"></div><div class="bu-pane" data-p="re" hidden></div>`, { encima: !!p.encima });
    ov.querySelectorAll('.bu-tabs button').forEach(b => b.onclick = () => { ov.querySelectorAll('.bu-tabs button').forEach(x => x.classList.toggle('on', x === b)); ov.querySelectorAll('.bu-pane').forEach(x => { x.hidden = x.dataset.p !== b.dataset.t; }); if (b.dataset.t === 're') pintarReimprimir(ov.querySelector('[data-p="re"]')); });
    const pane = ov.querySelector('[data-p="nueva"]');
    const formHost = document.createElement('div');
    const ultHost = document.createElement('div');
    pane.appendChild(formHost);
    if (!conteo) pane.appendChild(ultHost);
    let sel = lineas ? { ...lineas[0], idx: 0 } : { ...p }, totalManual = false;
    if (!sel.formato) sel.formato = p.formato ? normalizarFormato(p.formato) : formatoPreferido();
    if (!sel.nombre && !conteo && !lineas) {
      const rec = obtenerUltimoIngresoSesion();
      if (rec && p.preseleccionarReciente) sel = { ...sel, nombre: rec.nombre, insumoId: rec.insumoId, codigoMP: rec.codigoMP, bodega: rec.bodega, lote: rec.lote, vence: rec.vence, total: rec.cantidad, proveedor: rec.proveedor, oc: rec.oc, rec: rec.rec, fechaRecepcion: rec.fechaIngreso, _ingresoKey: rec.key, recienIngresado: true };
    }
    if (conteo) { sel.total = 0; sel.sistema = num(p.total) || null; }
    let ultCtrl = null, bultosActivosCache = null;
    const cargarActivos = async (forzar) => {
      if (!forzar && Array.isArray(bultosActivosCache)) return bultosActivosCache;
      try { bultosActivosCache = await listar(0, { forzar: !!forzar }); } catch (e) { bultosActivosCache = []; }
      return bultosActivosCache;
    };
    const refrescarAvisoDup = async (forzar) => {
      const host = formHost.querySelector('#bu-dup-host');
      if (!host || conteo || !sel.nombre) { if (host) host.innerHTML = ''; return []; }
      const listaAct = await cargarActivos(forzar);
      const tandas = buscarTandasActivas(sel, listaAct);
      if (!tandas.length) { host.innerHTML = ''; return []; }
      const totU = tandas.reduce((s, x) => s + num(x.contenido), 0);
      const foliosTxt = tandas.slice(0, 4).map(x => x.folio).join(', ') + (tandas.length > 4 ? '…' : '');
      host.innerHTML = `<div class="bu-dup-box" role="alert">
        <div><b>Este producto y lote ya tiene ${Number(tandas.length)} etiqueta${tandas.length === 1 ? '' : 's'} activa${tandas.length === 1 ? '' : 's'} (${Number(totU)} u.)</b><small>Folio(s): ${esc(foliosTxt)} · Para evitar tandas duplicadas, modifica el bulto vigente o anula la tanda anterior antes de reetiquetar.</small></div>
        <div class="bu-dup-acts">
          <button type="button" class="btn btn-secondary btn-sm" id="bu-dup-mod">Modificar bulto / agregar etiquetas internas</button>
          <button type="button" class="btn btn-outline btn-sm" id="bu-dup-reemp">Anular anterior y reetiquetar</button>
        </div>
      </div>`;
      const bm = host.querySelector('#bu-dup-mod');
      if (bm) bm.onclick = () => modalModificarInteriores(tandas[0], () => refrescarAvisoDup(true));
      const br = host.querySelector('#bu-dup-reemp');
      if (br) br.onclick = async () => {
        const gC0 = { ...sel, total: Math.max(0, num(sel.total)), subPor: sel.tieneSub ? sel.subPor : 0, origen: p.entrega ? 'entrega' : (sel.rec ? 'recepcion' : 'manual') };
        if (!planCajas(gC0).length) { toast('Reetiquetar', 'Indica primero el total de unidades y las unidades por caja.', 'warning'); return; }
        const P = window.SAR_Progreso;
        const mot = P && P.pedir ? await P.pedir({ titulo: 'Anular etiqueta anterior y reetiquetar', texto: `Se anularán ${tandas.length} bulto(s) activo(s) (${esc(foliosTxt)}) y se creará una tanda nueva en su lugar. El stock no cambia.`, valor: 'Corrección de presentación / cajas internas', si: 'Anular y reetiquetar', no: 'Cancelar' }) : window.prompt('Motivo de anulación:', 'Corrección de presentación');
        if (mot == null) return;
        br.disabled = true;
        try {
          const rr = await reemplazarTanda(tandas.map(x => x.folio), gC0, { motivo: mot });
          bultosActivosCache = null;
          toast('Tanda reemplazada', `${rr.anulados.length} etiqueta(s) anuladas · nueva tanda ${rr.nuevoGrupo}.`, 'success');
          await imprimirPostCreacion(rr.nuevos, sel);
          await refrescarAvisoDup(true);
        } catch (er) {
          toast('No se pudo reemplazar', (er && er.message) || String(er), 'error');
          br.disabled = false;
        }
      };
      return tandas;
    };
    const imprimirPostCreacion = async (l, selActual) => {
      if (!l || !l.length) return;
      const div = dividirPorFormato(l);
      const rMod = await modalSeleccionImpresion({
        titulo: div.maestras.length && (div.interiores.length || div.unidades.length)
          ? `${l.length} etiquetas creadas (${div.unidades.length ? '3 niveles' : 'cajas maestras + internas'})`
          : `${l.length} etiqueta${l.length === 1 ? '' : 's'} creada${l.length === 1 ? '' : 's'}`,
        padre: div.maestras[0] || null,
        maestras: div.maestras,
        interiores: div.interiores,
        unidades: div.unidades,
        formatoMaestra: '100x60',
        formatoInterior: formatoInteriorPorDefecto(selActual.formato || '100x60'),
        formatoUnidad: '50x30',
        incluirBodega: !!selActual.incluirBodega,
        preseleccionarPadre: div.maestras.length > 0,
        preseleccionarInteriores: div.interiores.length > 0,
        preseleccionarUnidades: div.unidades.length > 0
      });
      if (rMod && rMod.impreso && selActual._ingresoKey) marcarIngresoImpreso(selActual._ingresoKey);
      if (ultCtrl) ultCtrl.refrescar();
    };
    const totalDe = () => conteo && !totalManual ? num(sel.cajas) * num(sel.porCaja) + num(sel.sueltas) : num(sel.total);
    const pintar = () => {
      const sug = sugerirPorCaja(sel.nombre);
      if (sug && sel.tieneSub) { if (!num(sel.subPor)) sel.subPor = sug; if (num(sel.porCaja) === sug && sel._sugPc) { sel.porCaja = 0; sel._sugPc = false; } }
      else if (!num(sel.porCaja) && sug) { sel.porCaja = sug; sel._sugPc = true; }
      const esSuper = String(document.body && document.body.dataset.userRole || '').toLowerCase() === 'superadmin';
      if (conteo && !totalManual) sel.total = totalDe();
      const enCajas = Math.max(0, num(sel.total) - (conteo ? num(sel.sueltas) : 0));
      const uIntSel = sel.tieneSub ? Math.max(0, Math.floor(num(sel.subPor))) : 0;
      const resEmp = resumenEmpaqueExplicito({ total: enCajas, cajas: conteo ? sel.cajas : 0, porCaja: sel.porCaja, uInterior: uIntSel, etiquetarUnidades: !!sel.etiquetarUnidades });
      const plan = planCajas({ total: enCajas, porCaja: sel.porCaja, subPor: uIntSel, permitirSubIgualCaja: true, etiquetarUnidades: resEmp.etiquetarUnidades });
      const nG = plan.length;
      const dif = conteo && sel.sistema != null && sel.insumoId ? num(sel.total) - num(sel.sistema) - num(sel.reservado) : null;
      const fmtSel = normalizarFormato(sel.formato || formatoPreferido());
      formHost.innerHTML = `${p.agregar ? `<p class="si-v">Etiquetas nuevas para la ${sel.oc ? 'OC <b>' + esc(sel.oc) + '</b>' : 'misma recepción'}${sel.rec ? ' (' + esc(sel.rec) + ')' : ''}: escribe el <b>lote y vencimiento</b> de estas cajas.</p>` : ''}${p.entrega && !conteo ? `<p class="si-v bu-entrega">Entrega <b>${esc(p.entrega.doc || '')}</b>${p.entrega.origen || p.entrega.destino ? ` · ${esc(p.entrega.origen || '—')} → ${esc(p.entrega.destino || '—')}` : ''}. Revisa y corrige antes de imprimir: <b>el stock no cambia aquí</b>. Si corriges el lote o el vencimiento, se corrige también en Existencias (sin cambiar la cantidad).</p>` : ''}${conteo ? '<p class="si-v">Para productos que <b>ya están en el sistema</b> y no tienen etiqueta: cuenta lo que hay, compara con el sistema y crea las etiquetas. No es un ingreso nuevo.</p>' : ''}
        ${sel.recienIngresado ? `<div class="bu-rec-banner"><span class="bu-tag bu-tag--new">RECIÉN INGRESADO</span><span>Datos cargados del último ingreso registrado (${esc(sel.bodega || 'Bodega Central')}). Verifica las cajas y genera la etiqueta.</span></div>` : ''}
        <div id="bu-dup-host"></div>
        ${lineas ? `<label class="bu-l">Producto de esta ${p.entrega ? 'entrega' : 'recepción'}<select id="bu-lin" class="si-in">${lineas.map((l, i) => `<option value="${Number(i)}"${i === sel.idx ? ' selected' : ''}>${esc(l.nombre)} · ${num(l.total)} u.${l.lote ? ' · lote ' + esc(l.lote) : ''}${l.hecho ? ' (listo)' : ''}</option>`).join('')}</select></label>`
          : `<label class="bu-l">Producto${conteo ? ' (elige el lote que estás contando)' : ''}<input id="bu-q" class="si-in" placeholder="Busca por nombre o haz clic en un ingreso abajo…" value="${esc(sel.nombre || '')}" autocomplete="off"></label><div id="bu-sug" class="bu-sug"></div>`}
        ${!conteo && sel.insumoId && puedeFicha() ? `<label class="bu-l">Nombre del producto (si está mal escrito, se corrige en la ficha)<input id="bu-nomf" class="si-in" value="${esc(sel.nombre || '')}" autocomplete="off"><small>Cambiar el nombre o las unidades por caja actualiza el producto en Existencias (todas las bodegas). El stock no se toca.</small></label>` : ''}
        <div class="bu-g3"><label class="bu-l">Lote<input id="bu-lote" class="si-in" value="${esc(sel.lote || '')}"${conteo ? ' placeholder="S/L si no trae"' : ''}></label><label class="bu-l">Vence<input id="bu-vence" type="date" class="si-in" value="${esc(sel.vence || '')}"></label><label class="bu-l">Bodega<input id="bu-bod" class="si-in" value="${esc(sel.bodega || '')}"${conteo && sel.insumoId ? ' readonly title="Bodega del producto en el sistema"' : ''}></label></div>
        <div id="bu-recep-aviso" hidden></div>
        <h4 class="fp-sub">Empaque físico y desglose de etiquetas</h4>
        ${conteo ? '' : `<div class="bu-g3" style="margin-bottom:8px;"><label class="bu-l">Total de unidades<input id="bu-total" type="number" min="1" class="si-in" value="${num(sel.total) || ''}" inputmode="numeric"></label></div>`}
        <div class="bu-g3">
          <div class="emp-col">
            ${/* guardian-ok: htmlGuiaEmpaque genera SVG estático escapado */ htmlGuiaEmpaque('cajas')}
            <label class="bu-l">Cantidad de cajas iguales<input id="bu-cajas" type="number" min="${conteo ? '0' : '1'}" class="si-in" value="${conteo ? (num(sel.cajas) || '') : (nG || '')}" inputmode="numeric"></label>
            <small class="emp-ejemplo">${/* guardian-ok: texto estático */ ejemploGuiaEmpaque('cajas')}</small>
          </div>
          <div class="emp-col">
            ${/* guardian-ok: htmlGuiaEmpaque genera SVG estático escapado */ htmlGuiaEmpaque('porCaja')}
            <label class="bu-l">Unidades por caja<input id="bu-pc" type="number" min="1" class="si-in" value="${num(sel.porCaja) || ''}" inputmode="numeric"></label>
            <small class="emp-ejemplo">${sug && !sel.tieneSub && num(sel.porCaja) === sug ? 'Sugerido por descripción (caja x ' + num(sug) + ') · ' : ''}${/* guardian-ok: texto estático */ ejemploGuiaEmpaque('porCaja')}</small>
          </div>
          <div class="emp-col">
            ${/* guardian-ok: htmlGuiaEmpaque genera SVG estático escapado */ htmlGuiaEmpaque('interior', { id: 'bu-guia-int', valor: uIntSel, etiquetarUnidades: resEmp.etiquetarUnidades, porCaja: sel.porCaja })}
            <label class="bu-l">Unidades por etiqueta interior<input id="bu-sp" type="number" min="0" class="si-in" value="${Number(uIntSel)}" inputmode="numeric"></label>
            <div class="emp-quick">
              <button type="button" class="emp-quick-btn${uIntSel === 0 ? ' on' : ''}" id="bu-sp-q0">Solo caja (0)</button>
              <button type="button" class="emp-quick-btn${uIntSel === 1 ? ' on' : ''}" id="bu-sp-q1">1 por unidad (1)</button>
            </div>
            <small class="emp-ejemplo">${/* guardian-ok: texto estático */ ejemploGuiaEmpaque('interior')}</small>
          </div>
        </div>
        ${/* guardian-ok: htmlTarjeta3erNivel escapa texto con esc() */ htmlTarjeta3erNivel({ idWrap: 'bu-etq-u-w', idChk: 'bu-etq-u', checked: resEmp.etiquetarUnidades, oculto: !resEmp.puede3erNivel, unidades: enCajas })}
        <div id="bu-eq-warn" class="emp-warn-eq"${resEmp.avisoIgualCaja ? '' : ' hidden'}>${esc(resEmp.avisoIgualCaja)}</div>
        <div id="bu-vol-warn" class="emp-info-vol"${resEmp.avisoVolumen ? '' : ' hidden'}>${esc(resEmp.avisoVolumen)}</div>
        ${conteo ? `<div class="bu-g3" style="margin-top:8px;"><label class="bu-l">Unidades sueltas (sin caja)<input id="bu-sue" type="number" min="0" class="si-in" value="${num(sel.sueltas) || ''}" inputmode="numeric"><small>No llevan etiqueta.</small></label></div>` : ''}
        ${conteo ? `<div class="bu-g3"><label class="bu-l">Total contado (u.)<input id="bu-total" type="number" min="0" class="si-in" value="${num(sel.total) || ''}" inputmode="numeric"><small>${totalManual ? 'Escrito a mano. <button type="button" class="bu-lnk" id="bu-recalc">Volver a calcular</button>' : 'Se calcula solo: cajas × unidades + sueltas. Corrígelo si una caja no está completa.'}</small></label>
          <div class="bu-l"><span>En el sistema (este lote)</span><b class="bu-cifra" id="bu-sis">${sel.sistema == null ? '—' : num(sel.sistema) + num(sel.reservado)}</b>${sel.reservado ? `<small>Incluye ${num(sel.reservado)} reservadas para actas (siguen en el estante).</small>` : ''}${sel.deuda ? `<small>Deuda del producto: ${num(sel.deuda)} u. (si sobra, se salda y el stock queda igual a lo contado).</small>` : ''}${sel.etiquetadas && sel.etiquetadas.n ? `<small class="bu-av">Este lote ya tiene ${Number(sel.etiquetadas.n)} caja(s) etiquetada(s) con ${num(sel.etiquetadas.u)} u.: cuéntalas igual, pero no les crees etiqueta otra vez.</small>` : ''}</div>
          <div class="bu-l"><span>Diferencia</span><b id="bu-dif" class="bu-cifra ${esc(dif > 0 ? 'bu-mas' : dif < 0 ? 'bu-menos' : '')}">${dif == null ? '—' : (dif > 0 ? '+' : '') + Number(dif)}</b><small id="bu-difm">${esc(textoDif(dif, esSuper))}</small></div></div>` : ''}
        ${conteo ? '<details class="bu-opc"><summary>Datos opcionales para la etiqueta (proveedor, OC, fecha)</summary>' : ''}<div class="bu-g3" style="margin-top:8px;"><label class="bu-l">Proveedor<input id="bu-prov" class="si-in" value="${esc(sel.proveedor || '')}"></label><label class="bu-l">Orden de compra<input id="bu-oc" class="si-in" value="${esc(sel.oc || '')}"${p.ocFija ? ' readonly title="Las etiquetas nuevas quedan en esta orden"' : ''}></label><label class="bu-l">Fecha de recepción<input id="bu-fr" type="date" class="si-in" value="${esc(sel.fechaRecepcion || hoyISO())}"></label></div>${conteo ? '</details>' : ''}
        ${sel.rec ? `<p class="si-v">${p.entrega ? 'Documento' : 'Recepción'} ${esc(sel.rec)}</p>` : ''}
        <div class="bu-fmt-bar">
          <label class="bu-l">Formato de etiqueta (Zebra ZD230)
            <select id="bu-fmt" class="si-in">
              <option value="100x60"${fmtSel === '100x60' ? ' selected' : ''}>Caja 100 × 60 mm (Code 128 + QR)</option>
              <option value="50x30"${fmtSel === '50x30' ? ' selected' : ''}>Compacta / Interna 50 × 30 mm (Code 128 Subset C)</option>
            </select>
          </label>
          <label class="bu-chk" style="align-self:end;margin-bottom:6px;"><input type="checkbox" id="bu-inc-bod"${sel.incluirBodega ? ' checked' : ''}> Incluir bodega actual en etiqueta (solo informativo)</label>
        </div>
        <div id="bu-lp-live">${/* guardian-ok: htmlVistaPreviaEtiqueta escapa todos los textos con esc() */ htmlVistaPreviaEtiqueta(sel, { formato: fmtSel })}</div>
        <div class="bu-prev" id="bu-prevt">${nG ? `${/* guardian-ok: resumenHtml escapa con esc()/Number() */ resEmp.resumenHtml}${resEmp.etiquetarUnidades ? '' : ` · Total: <b>${num(enCajas)} u.</b>`}${conteo && num(sel.sueltas) ? ` + ${num(sel.sueltas)} sueltas` : ''}` : (conteo ? 'Indica las cajas y las unidades por caja (o el total contado).' : 'Indica el total y las unidades por caja.')}</div>
        <div class="fp-facc"><button type="button" class="btn btn-primary" id="bu-gen"${(nG || (conteo && num(sel.total) > 0)) ? '' : ' disabled'}><i class="ph-bold ph-${conteo ? 'check-circle' : 'tag'}"></i> ${conteo ? (nG ? 'Registrar conteo y crear etiquetas' : 'Registrar conteo') : 'Crear etiquetas'}</button></div>`;
      const v = (id) => (formHost.querySelector('#' + id) || {}).value;
      const leer2 = () => { if (formHost.querySelector('#bu-nomf')) sel.nombre = v('bu-nomf'); sel.lote = v('bu-lote'); sel.vence = v('bu-vence'); sel.bodega = v('bu-bod'); sel.porCaja = num(v('bu-pc')); sel.proveedor = v('bu-prov'); sel.oc = v('bu-oc'); sel.fechaRecepcion = v('bu-fr');
        if (formHost.querySelector('#bu-fmt')) sel.formato = normalizarFormato(v('bu-fmt'));
        const spVal = Math.max(0, Math.floor(num(v('bu-sp'))));
        sel.subPor = spVal; sel.tieneSub = spVal > 0;
        const c3 = formHost.querySelector('#bu-etq-u');
        sel.etiquetarUnidades = !!(c3 && c3.checked && spVal > 1 && spVal < num(sel.porCaja));
        if (conteo) { sel.cajas = num(v('bu-cajas')); sel.sueltas = num(v('bu-sue')); } else sel.total = num(v('bu-total')); };
      const actPrev = () => {
        const lp = formHost.querySelector('#bu-lp-live'); if (lp) lp.innerHTML = htmlVistaPreviaEtiqueta(sel, { formato: sel.formato });
        const ar = formHost.querySelector('#bu-recep-aviso');
        if (ar && window.SAR_BodegaRecepcion) {
          window.SAR_BodegaRecepcion.pintarAvisoEn(ar, sel.bodega || '', { contexto: 'Bultos y etiquetas', compacto: true, conAccionConsolidar: false });
        }
      };
      actPrev();
      /* v21.238: se recalcula mientras se escribe, sin redibujar (no se pierde el foco ni se cierra el teclado del teléfono) */
      const vivo = () => {
        if (conteo && !totalManual) { sel.total = totalDe(); const et = formHost.querySelector('#bu-total'); if (et) et.value = sel.total || ''; }
        const enC = Math.max(0, num(sel.total) - (conteo ? num(sel.sueltas) : 0)), spV = sel.tieneSub ? Math.max(0, Math.floor(num(sel.subPor))) : 0;
        const rE = resumenEmpaqueExplicito({ total: enC, cajas: conteo ? sel.cajas : 0, porCaja: sel.porCaja, uInterior: spV, etiquetarUnidades: !!sel.etiquetarUnidades });
        const c3w = formHost.querySelector('#bu-etq-u-w'), c3 = formHost.querySelector('#bu-etq-u');
        if (!rE.puede3erNivel && c3) { c3.checked = false; sel.etiquetarUnidades = false; }
        actualizarTarjeta3erNivel(c3w, { visible: rE.puede3erNivel, checked: !!(c3 && c3.checked), unidades: enC });
        const pl = planCajas({ total: enC, porCaja: sel.porCaja, subPor: spV, permitirSubIgualCaja: true, etiquetarUnidades: rE.etiquetarUnidades }), g = pl.length;
        const pv = formHost.querySelector('#bu-prevt'); if (pv) pv.innerHTML = g ? `${rE.resumenHtml}${rE.etiquetarUnidades ? '' : ` · Total: <b>${num(enC)} u.</b>`}${conteo && num(sel.sueltas) ? ` + ${num(sel.sueltas)} sueltas` : ''}` : 'Indica las cajas y las unidades por caja.';   /* guardian-ok: rE.resumenHtml escapa con esc()/Number() */
        const gEl = formHost.querySelector('#bu-guia-int'); if (gEl) actualizarGuiaInterior(gEl, spV, rE.etiquetarUnidades, sel.porCaja);
        const wEl = formHost.querySelector('#bu-eq-warn'); if (wEl) { wEl.hidden = !rE.avisoIgualCaja; wEl.textContent = rE.avisoIgualCaja; }
        const vEl = formHost.querySelector('#bu-vol-warn'); if (vEl) { vEl.hidden = !rE.avisoVolumen; vEl.textContent = rE.avisoVolumen; }
        const q0 = formHost.querySelector('#bu-sp-q0'), q1 = formHost.querySelector('#bu-sp-q1');
        if (q0) q0.classList.toggle('on', spV === 0);
        if (q1) q1.classList.toggle('on', spV === 1);
        const df = conteo && sel.sistema != null && sel.insumoId ? num(sel.total) - num(sel.sistema) - num(sel.reservado) : null, ed = formHost.querySelector('#bu-dif'), em = formHost.querySelector('#bu-difm');
        if (ed) { ed.textContent = df == null ? '—' : (df > 0 ? '+' : '') + df; ed.className = 'bu-cifra ' + (df > 0 ? 'bu-mas' : df < 0 ? 'bu-menos' : ''); } if (em) em.textContent = textoDif(df, esSuper);
        const bg = formHost.querySelector('#bu-gen'); if (bg) { bg.disabled = !(g || (conteo && num(sel.total) > 0)); bg.lastChild.textContent = ' ' + (conteo ? (g ? 'Registrar conteo y crear etiquetas' : 'Registrar conteo') : 'Crear etiquetas'); }
        actPrev();
      };
      ['bu-nomf', 'bu-pc', 'bu-sp', 'bu-sue', 'bu-lote', 'bu-vence', 'bu-bod', 'bu-fr'].concat(conteo ? ['bu-cajas'] : ['bu-total']).forEach(id => { const e = formHost.querySelector('#' + id); if (e) e.oninput = () => { leer2(); vivo(); }; });
      const bq0 = formHost.querySelector('#bu-sp-q0'), bq1 = formHost.querySelector('#bu-sp-q1'), iSp = formHost.querySelector('#bu-sp'), i3n = formHost.querySelector('#bu-etq-u');
      if (bq0 && iSp) bq0.onclick = () => { iSp.value = '0'; if (i3n) i3n.checked = false; leer2(); vivo(); };
      if (bq1 && iSp) bq1.onclick = () => { iSp.value = '1'; if (i3n) i3n.checked = false; leer2(); vivo(); };
      if (i3n) i3n.onchange = () => { leer2(); vivo(); };
      if (!conteo) {
        const elLote = formHost.querySelector('#bu-lote'); if (elLote) elLote.onchange = () => { leer2(); refrescarAvisoDup(false); };
        const elBod = formHost.querySelector('#bu-bod'); if (elBod) elBod.onchange = () => { leer2(); refrescarAvisoDup(false); };
      }
      if (conteo) { const et = formHost.querySelector('#bu-total'); if (et) et.oninput = () => { leer2(); const t = Math.max(0, Math.floor(num(et.value))); totalManual = t !== num(sel.cajas) * num(sel.porCaja) + num(sel.sueltas); sel.total = t; vivo(); }; }
      else { const ec = formHost.querySelector('#bu-cajas'); if (ec) ec.onchange = () => { leer2(); const n = Math.max(1, num(ec.value)); if (sel.total) sel.porCaja = Math.ceil(sel.total / n); pintar(); }; }
      const rc = formHost.querySelector('#bu-recalc'); if (rc) rc.onclick = () => { totalManual = false; leer2(); pintar(); };
      if (conteo) { const el = formHost.querySelector('#bu-lote'); if (el) el.onchange = () => { leer2(); const i = (insumos || []).find(x => x.id === sel.insumoId); if (i) { sel.sistema = enLote(i, sel.lote || 'S/L'); } pintar(); }; }
      const ib = formHost.querySelector('#bu-inc-bod'); if (ib) ib.onchange = () => { leer2(); sel.incluirBodega = ib.checked; actPrev(); };
      const fm = formHost.querySelector('#bu-fmt'); if (fm) fm.onchange = () => { leer2(); guardarFormatoPreferido(sel.formato); actPrev(); };
      const ls = formHost.querySelector('#bu-lin'); if (ls) ls.onchange = () => { const i = num(ls.value); sel = { ...lineas[i], idx: i, formato: sel.formato }; pintar(); };
      const q = formHost.querySelector('#bu-q'); if (q) q.oninput = async () => {
        const t = norm(q.value), box = formHost.querySelector('#bu-sug'); if (t.length < 2) { box.innerHTML = ''; return; }
        const l = (await cargarInsumos()).filter(i => i.status !== 'CUARENTENA' && t.split(' ').every(w => norm(i.name).includes(w))).slice(0, 8);
        box.innerHTML = l.map(i => (conteo ? lotesTodos(i).concat([{ batch: '', quantity: 0, expirationDate: '', nuevo: true }]) : lotesDe(i)).map(b => b.nuevo ? `<button type="button" class="bu-op bu-op-n" data-id="${esc(i.id)}" data-lote="" data-v="" data-q="0"><b>${esc(i.name)}</b><small>${esc(i.location || '')} · <u>otro lote</u> (lo escribes tú: no está en el sistema)</small></button>` : `<button type="button" class="bu-op" data-id="${esc(i.id)}" data-lote="${esc(b.batch || 'S/L')}" data-v="${esc(b.expirationDate || '')}" data-q="${num(b.quantity)}"><b>${esc(i.name)}</b><small>${esc(i.location || '')} · lote ${esc(b.batch || 'S/L')}${b.expirationDate ? ' · vence ' + esc(fechaCL(b.expirationDate)) : ''} · ${num(b.quantity)} u.</small></button>`).join('')).join('') || '<p class="si-v">Sin coincidencias.</p>';
        box.querySelectorAll('.bu-op').forEach(b => b.onclick = () => { const i = insumos.find(x => x.id === b.dataset.id);
          sel = { ...sel, nombre: i.name, insumoId: i.id, codigoSAR: codigoSARValido(i.codigoSAR), codigoMP: i.codigoMP || '', bodega: i.location || '', lote: b.dataset.lote, vence: b.dataset.v, porCaja: num(i.unidadesPorCaja) || 0, proveedor: sel.proveedor || i.provider || '', _ingresoKey: '', recienIngresado: false };
          if (conteo) { sel.sistema = num(b.dataset.q); sel.reservado = num(i.reservado); sel.deuda = num(i.sobregiro); sel.cajas = 0; sel.sueltas = 0; totalManual = false; sel.etiquetadas = null;
            listar(0).then(bs => { const m = bs.filter(x => x.nivel !== 'interior' && x.estado !== 'VACIA' && (x.insumoId === i.id || norm(x.nombre) === norm(i.name)) && (x.lote || 'S/L') === (sel.lote || 'S/L')); sel.etiquetadas = { n: m.length, u: m.reduce((t2, x) => t2 + num(x.contenido), 0) }; pintar(); }).catch(() => {}); }
          else sel.total = num(b.dataset.q);
          pintar(); });
      };
      formHost.querySelector('#bu-gen').onclick = async (e) => {
        leer2(); if (!sel.nombre) { toast('Etiquetas', 'Elige el producto.', 'warning'); return; }
        if (sel.tieneSub && !(num(sel.subPor) > 0)) { toast('Cajas interiores', 'Indica cuántas unidades trae cada caja interior.', 'warning'); return; }
        const btn = e.currentTarget; btn.disabled = true;
        try {
          let msgConteo = '';
          if (!conteo && sel.insumoId && puedeFicha() && sel.nombre) {   /* 4.357: nombre / u. por caja corregidos → ficha del producto (sin tocar stock) */
            const P2 = window.SAR_Progreso, pcSolo = sel._sugPc ? 0 : num(sel.porCaja);
            const rf = await actualizarFichaProducto(sel.insumoId, { nombre: sel.nombre, porCaja: pcSolo }, { confirmar: async (pl) => P2 && P2.confirmar ? P2.confirmar({ titulo: '¿Corregir la ficha del producto?', texto: '<b>Esto cambia el nombre en todas las bodegas</b>, no solo la etiqueta.', lineas: [pl.nombre ? `Nombre: <b>${esc(pl.nombre.antes)}</b> → <b>${esc(pl.nombre.despues)}</b>` : '', pl.porCaja ? `Unidades por caja: <b>${pl.porCaja.antes || '—'}</b> → <b>${pl.porCaja.despues}</b>` : '', `Se corrigen ${pl.hermanos.length} ficha${pl.hermanos.length === 1 ? '' : 's'} en Existencias.`, 'La cantidad no cambia. Queda en el historial como «Ficha corregida».'].filter(Boolean), si: 'Corregir ficha', no: 'Cancelar' }) : window.confirm('¿Cambiar el nombre/u. por caja en todas las bodegas? La cantidad no cambia.') });
            if (rf.cancelado) { btn.disabled = false; return; }
            if (rf.plan && lineas) lineas.forEach(x => { if (x.insumoId === sel.insumoId) { if (rf.plan.nombre) x.nombre = rf.plan.nombre.despues; if (rf.plan.porCaja) x.porCaja = rf.plan.porCaja.despues; } });
          }
          if (conteo) {
            if (!sel.insumoId) throw new Error('Elige el producto y lote desde la lista (debe existir en el sistema).');
            const dif = num(sel.total) - num(sel.sistema) - num(sel.reservado), P0 = window.SAR_Progreso;
            /* primero se valida que las etiquetas se puedan crear (si no, el ajuste quedaría hecho sin etiquetas) */
            const enC0 = Math.max(0, num(sel.total) - num(sel.sueltas)), g0 = { total: enC0, porCaja: sel.porCaja, cajas: num(sel.porCaja) > 0 ? 0 : sel.cajas, subPor: sel.tieneSub ? sel.subPor : 0, permitirSubIgualCaja: true, etiquetarUnidades: !!sel.etiquetarUnidades }, pl0 = enC0 > 0 ? planCajas(g0) : [];
            if (enC0 > 0 && !pl0.length) throw new Error('Indica las unidades por caja grande (o cuántas cajas son).');
            const totFol0 = pl0.reduce((t, x) => t + 1 + x.hijos.length + (x.unidadesPorHijo || []).reduce((a, u) => a + u, 0), 0);
            if (pl0.length > 300 || totFol0 > (sel.etiquetarUnidades ? 1500 : 600)) throw new Error('Serían demasiadas etiquetas: revisa las unidades por caja.');
            if (dif !== 0 && P0 && P0.confirmar && !(await P0.confirmar({ titulo: dif > 0 ? `¿Sumar ${dif} u. al stock?` : `¿Descontar ${-dif} u. (faltante)?`, texto: `<b>${esc(sel.nombre)}</b> · lote ${esc(sel.lote || 'S/L')}: sistema <b>${num(sel.sistema) + num(sel.reservado)}</b>, contado <b>${num(sel.total)}</b>.`, lineas: [esSuper ? `Se ${dif > 0 ? 'suman' : 'descuentan'} ${Math.abs(dif)} u. ${dif > 0 ? 'al' : 'del'} lote con un ajuste por conteo (código AJU).` : `Queda una solicitud de ajuste por ${dif > 0 ? '+' : ''}${dif} u. para el superadministrador.`, ...(dif < 0 ? ['Antes de confirmar un faltante, vuelve a contar ese lote.'] : [])], si: esSuper ? (dif > 0 ? 'Sumar y seguir' : 'Descontar y seguir') : 'Enviar solicitud y seguir', no: 'Revisar' }))) { btn.disabled = false; return; }
            msgConteo = await registrarConteo(sel);
          }
          const enC = Math.max(0, num(sel.total) - (conteo ? num(sel.sueltas) : 0));
          let l = [];
          const gC = { ...sel, total: enC, subPor: sel.tieneSub ? sel.subPor : 0, permitirSubIgualCaja: true, etiquetarUnidades: !!sel.etiquetarUnidades, cajas: conteo && !(num(sel.porCaja) > 0) ? sel.cajas : 0, origen: conteo ? 'conteo' : (p.entrega ? 'entrega' : (sel.rec ? 'recepcion' : 'manual')) };
          /* v21.340: si ya existe tanda activa para (producto, lote, bodega), evitar crear segunda tanda duplicada */
          if (enC > 0 && !conteo && !p.agregar && !p.entrega) {
            const tandasPrev = buscarTandasActivas(sel, await cargarActivos(true));
            if (tandasPrev.length) {
              const eleccion = await new Promise((resolve) => {
                const fols = tandasPrev.slice(0, 4).map(x => x.folio).join(', ') + (tandasPrev.length > 4 ? '…' : '');
                const md = ventana('Ya existen etiquetas activas para este lote', `
                  <p class="si-v"><b>${esc(sel.nombre)}</b> · lote <b>${esc(sel.lote || 'S/L')}</b> ya tiene <b>${Number(tandasPrev.length)}</b> bulto(s) activo(s): <b>${esc(fols)}</b>.</p>
                  <p class="si-v">Elige cómo proceder para no generar tandas duplicadas:</p>
                  <div class="bu-dup-modal-acts">
                    <button type="button" class="btn btn-primary" data-dup="mod">Modificar bulto / agregar etiquetas internas</button>
                    <button type="button" class="btn btn-secondary" data-dup="reemp">Anular etiqueta anterior y reetiquetar</button>
                    <button type="button" class="btn btn-outline" data-dup="nueva">Crear tanda adicional (solo si es stock nuevo)</button>
                    <button type="button" class="btn btn-outline" data-dup="cancel">Cancelar</button>
                  </div>`, { encima: true });
                let hecho = false;
                const fin = (val) => { if (hecho) return; hecho = true; md.cerrar(); resolve(val); };
                md._fin = () => { if (!hecho) { hecho = true; resolve('cancel'); } };
                md.querySelectorAll('[data-dup]').forEach(x => { x.onclick = () => fin(x.dataset.dup); });
              });
              if (eleccion === 'cancel') { btn.disabled = false; return; }
              if (eleccion === 'mod') { btn.disabled = false; modalModificarInteriores(tandasPrev[0], () => refrescarAvisoDup(true)); return; }
              if (eleccion === 'reemp') {
                const P = window.SAR_Progreso;
                const mot = P && P.pedir ? await P.pedir({ titulo: 'Motivo de anulación y reemplazo', texto: 'Se anularán las etiquetas anteriores y se generarán las nuevas en una sola transacción.', valor: 'Corrección de presentación / etiquetas internas', si: 'Anular y reetiquetar', no: 'Cancelar' }) : 'Reetiquetado';
                if (mot == null) { btn.disabled = false; return; }
                const rr = await reemplazarTanda(tandasPrev.map(x => x.folio), gC, { motivo: mot });
                l = rr.nuevos; bultosActivosCache = null;
              }
            }
          }
          if (!l.length && enC > 0 && !conteo && cambiaLoteEntrega(sel)) {   /* 4.348: corregir lote/venc. al etiquetar una entrega = flujo 4.324 C4 (REASIGNA_LOTE, sin tocar la cantidad) */
            const P1 = window.SAR_Progreso, a0 = sel._antes, okL = P1 && P1.confirmar ? await P1.confirmar({ titulo: '¿Cambiar el lote en Existencias?', texto: '<b>Esto cambia el lote en Existencias</b>, no solo la etiqueta.', lineas: [`Lote <b>${esc(loteN(a0.lote))}</b> → <b>${esc(loteN(sel.lote))}</b>${fechaN(a0.vence) !== fechaN(sel.vence) ? ` · vence ${esc(a0.vence ? fechaCL(a0.vence) : '—')} → <b>${esc(sel.vence ? fechaCL(sel.vence) : '—')}</b>` : ''}`, `Se mueven las unidades de estas etiquetas (${num(enC)} u.) al lote corregido.`, 'La cantidad total no cambia. Queda en el historial como «Lote reasignado» (REASIGNA_LOTE).'], si: 'Cambiar lote', no: 'Cancelar' }) : window.confirm('¿Cambiar el lote también en Existencias? La cantidad no cambia.');
            if (!okL) { btn.disabled = false; return; }
            const rE = await crearEntrega(gC); l = rE.l;
            if (rE.error) toast('No se cambió el lote', rE.error + ' Las etiquetas quedaron con el lote del sistema; corrígelas en Impresión de etiquetas.', 'warning');
          } else if (!l.length && enC > 0) {
            l = await crear(gC);
            bultosActivosCache = null;
          }
          if (lineas) { lineas[sel.idx].hecho = true; const sig = lineas.findIndex(x => !x.hecho); if (sig >= 0) { sel = { ...lineas[sig], idx: sig, formato: sel.formato }; } }
          if (l.length) {
            if (msgConteo && window.SAR_Progreso && window.SAR_Progreso.exito) toast('Conteo registrado', msgConteo.replace(/<[^>]+>/g, ''), 'success');
            await imprimirPostCreacion(l, sel);
          } else if (msgConteo && window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: 'Conteo registrado', texto: msgConteo });
          insumos = null; if (conteo) { sel = { fechaRecepcion: hoyISO(), formato: sel.formato }; totalManual = false; }
          pintar();
        } catch (er) { toast('No se completó', er.message || String(er), 'error'); btn.disabled = false; }
      };
      if (!conteo && sel.nombre) refrescarAvisoDup(false);
    };
    pintar();
    if (!conteo) {
      ultCtrl = renderBloqueUltimosIngresos(ultHost, {
        claveActiva: () => sel._ingresoKey || '',
        onElegir: (it) => {
          const sug = sugerirPorCaja(it.nombre);
          sel = {
            nombre: it.nombre, insumoId: it.insumoId, codigoSAR: it.codigoSAR || '', codigoMP: it.codigoMP,
            bodega: it.bodega, lote: it.lote, vence: it.vence,
            total: it.cantidad, porCaja: sug || it.cantidad, _sugPc: !!sug,
            proveedor: it.proveedor, oc: it.oc, rec: it.rec,
            fechaRecepcion: it.fechaIngreso || hoyISO(),
            formato: sel.formato || formatoPreferido(),
            _ingresoKey: it.key, recienIngresado: !!it.recienIngresado
          };
          pintar();
          if (ultCtrl) ultCtrl.refrescar();
          formHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
          toast('Etiqueta cargada', `${it.nombre} · lote ${it.lote} (${it.cantidad} u.).`, 'info');
        }
      });
    }
    return ov;
  }
  /** v21.238: compara lo contado con el sistema. Más → ajuste AJU «Conteo físico» (superadmin: directo; otros: solicitud). Menos → informe de diferencias. */
  /** v21.238: unidades del sistema en un lote (suma todas sus entradas: el mismo lote puede estar dos veces con distinto vencimiento). */
  const enLote = (d, lote) => { const l = Array.isArray(d.batches) && d.batches.length ? d.batches : [{ batch: d.batch || 'S/L', quantity: d.quantity }]; return l.filter(b => (b.batch || 'S/L') === (lote || 'S/L')).reduce((t, b) => t + num(b.quantity), 0); };
  /** Lotes del producto, también los de 0 (para etiquetar lo que el sistema no tiene). */
  const lotesTodos = (d) => { const l = Array.isArray(d.batches) && d.batches.length ? d.batches : [{ batch: d.batch || 'S/L', quantity: d.quantity, expirationDate: d.expirationDate || '' }]; const m = new Map(); l.forEach(b => { const k = b.batch || 'S/L'; const e = m.get(k) || { batch: k, quantity: 0, expirationDate: b.expirationDate || '' }; e.quantity += num(b.quantity); m.set(k, e); }); return [...m.values()]; };
  const idConteo = () => 'conteo-etq-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  /** v21.238: compara lo contado con el sistema. Más → ajuste AJU «Conteo físico» (superadmin: directo; otros: solicitud, una por lote). Menos → informe de diferencias.
   *  Lo reservado por actas sigue en el estante: se suma a lo esperado. Si hay deuda, el stock queda igual a lo contado y la deuda se salda (ver ejecutarAjusteDirecto). */
  async function registrarConteo(sel) {
    const f = fs(), sn = await f.getDoc(f.doc(f.collection(db(), 'Insumos'), sel.insumoId)); if (!sn.exists()) throw new Error('El producto ya no existe.');
    const d = sn.data(); if (d.status === 'CUARENTENA') throw new Error('El producto está en CUARENTENA: resuélvelo antes de contarlo.');
    const lote = sel.lote || 'S/L', sistema = enLote(d, lote), nLotes = lotesTodos(d).filter(b => b.quantity > 0).length, res = num(d.reservado);
    const conStock = lotesTodos(d).filter(b => b.quantity > 0);
    if (res > 0 && (nLotes > 1 || (conStock.length === 1 && conStock[0].batch !== lote))) throw new Error(`Este producto tiene ${res} u. reservadas para actas por confirmar y varios lotes: no se puede saber en qué lote están. Confirma o elimina esas actas antes de contarlo.`);
    const esperado = sistema + (res > 0 ? res : 0), contado = Math.max(0, Math.floor(num(sel.total))), dif = contado - esperado;
    const obs = `Conteo físico al etiquetar · lote ${lote} · sistema ${sistema}${res ? ` + ${res} reservadas` : ''}, contado ${contado}${num(sel.sueltas) ? ` (${num(sel.sueltas)} sueltas)` : ''}${num(d.sobregiro) > 0 ? ` · deuda ${num(d.sobregiro)} u.` : ''}`;
    const base = { tipo: 'conteo-etiquetado', insumoId: sel.insumoId, nombre: d.name, bodega: d.location || '', lote, sistema, reservado: res, contado, diferencia: dif, por: usuario(), en: new Date().toISOString() };
    if (dif === 0) { await f.setDoc(f.doc(f.collection(db(), 'Contadores'), idConteo()), { ...base, estado: 'CUADRA' }); return `Conteo cuadrado: ${contado} u.`; }
    const rol = String(document.body && document.body.dataset.userRole || '').toLowerCase(), G = window.SAR_Gobernanza, just = `[Conteo físico (toma de inventario)] ${obs}`;
    /* v21.238 (decisión del usuario): si falta, también se ajusta (a la baja, en ese lote) */
    if (dif < 0 && -dif > sistema) throw new Error(`Faltan ${-dif} u. pero el lote solo tiene ${sistema} en el sistema (el resto está reservado para actas): revisa las actas por confirmar.`);
    if (rol === 'superadmin' && typeof window.ejecutarAjusteDirecto === 'function') {
      const codigo = G && G.codigo ? await G.codigo('AJU').catch(() => '') : '';
      const r = await window.ejecutarAjusteDirecto(sel.insumoId, num(d.quantity), d.name, dif, just, codigo || null, { motivo: 'Conteo físico (toma de inventario)', observacion: obs, lote, vence: sel.vence || '', esperadoLote: sistema, saldarDeuda: true });
      try { if (G && G.registrar) G.registrar({ nombre: d.name, lote, delta: dif, codigo: r.codigoAjuste, motivo: 'Conteo físico (toma de inventario)', nota: obs, origen: 'CONTEO_ETIQUETAS', antes: { cantidad: num(d.quantity) }, despues: { cantidad: num(d.quantity) + dif }, insumoId: sel.insumoId }).catch(() => {}); } catch (e) { /* sin gobernanza */ }
      await f.setDoc(f.doc(f.collection(db(), 'Contadores'), idConteo()), { ...base, estado: dif > 0 ? 'SUMADO' : 'DESCONTADO', codigo: r.codigoAjuste });
      return dif > 0 ? `<b>+${dif} u.</b> sumadas al stock con el ajuste <b>${esc(r.codigoAjuste)}</b>.${num(d.sobregiro) > 0 ? ' La deuda del producto quedó saldada.' : ''}` : `<b>${dif} u.</b> descontadas del lote con el ajuste <b>${esc(r.codigoAjuste)}</b>.`;
    }
    /* una sola solicitud pendiente por producto y lote (un reintento no la duplica) */
    const ps = await f.getDocs(f.query(f.collection(db(), 'Solicitudes_Ajuste'), f.where('insumoId', '==', sel.insumoId), f.limit(200))); let pend = null;
    ps.forEach(x => { const y = x.data(); if (y.status === 'pendiente' && y.conteo && (y.lote || 'S/L') === lote) pend = y; });
    if (pend && num(pend.cantidad) === dif) return `Ya había una solicitud pendiente por <b>${dif > 0 ? '+' : ''}${dif} u.</b> para este lote (${esc(pend.code || '')}): no se duplicó.`;
    if (pend) throw new Error(`Ya hay una solicitud de ajuste pendiente para este lote (${pend.code || ''}) por ${num(pend.cantidad)} u. Pide al superadministrador que la rechace antes de volver a contar.`);
    const sref = f.doc(f.collection(db(), 'Solicitudes_Ajuste'));
    const codigo = G && G.codigo ? await G.codigo('AJU').catch(() => '') : '';
    await f.setDoc(sref, { code: codigo || ('AJU-' + Date.now()), insumoId: sel.insumoId, insumoName: d.name, cantidad: dif, justificacion: just, previousStock: num(d.quantity), projectedStock: num(d.quantity) + dif, motivo: 'Conteo físico (toma de inventario)', observacion: obs, lote, vence: sel.vence || '', loteSistema: sistema, conteo: true, status: 'pendiente', date: f.serverTimestamp(), requester: usuario() });
    await f.setDoc(f.doc(f.collection(db(), 'Contadores'), idConteo()), { ...base, estado: 'SOLICITADO', codigo });
    return `<b>${dif > 0 ? '+' : ''}${dif} u.</b> quedaron como solicitud de ajuste${codigo ? ' <b>' + esc(codigo) + '</b>' : ''} (la aprueba el superadministrador).`;
  }
  /** v21.238: «Diferencias de conteo»: lo registrado al etiquetar stock existente (faltantes, sobrantes y solicitudes). */
  async function diferencias() {
    const ov = ventana('Diferencias de conteo', '<p class="si-v">Cargando…</p>', { encima: true }), b = ov.querySelector('.bu-b');
    try {
      const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Contadores'), f.where('tipo', '==', 'conteo-etiquetado'), f.limit(1000))), l = []; sn.forEach(x => l.push(x.data()));
      l.sort((a, c) => String(c.en).localeCompare(String(a.en)));
      const est = { FALTANTE: 'Faltan', SUMADO: 'Sumado al stock', SOLICITADO: 'Solicitud de ajuste', CUADRA: 'Cuadra' };
      b.innerHTML = l.length ? `<p class="si-v">${l.filter(x => x.estado === 'FALTANTE').length} con faltante · ${l.filter(x => x.estado === 'SOLICITADO').length} solicitudes · ${l.filter(x => x.estado === 'SUMADO').length} sumados.</p><div class="fp-tw"><table class="si-tb"><thead><tr><th>Fecha</th><th>Producto</th><th>Lote</th><th>Sistema</th><th>Contado</th><th>Dif.</th><th>Estado</th><th>Por</th></tr></thead><tbody>${l.slice(0, 400).map(x => `<tr><td>${esc(fechaCL(String(x.en).slice(0, 10)))}</td><td>${esc(x.nombre)}<small class="si-v"> ${esc(x.bodega || '')}</small></td><td>${esc(x.lote)}</td><td>${num(x.sistema)}${num(x.reservado) ? ' + ' + num(x.reservado) + ' res.' : ''}</td><td>${num(x.contado)}</td><td class="${num(x.diferencia) < 0 ? 'si-poco' : ''}"><b>${num(x.diferencia) > 0 ? '+' : ''}${num(x.diferencia)}</b></td><td>${esc(est[x.estado] || x.estado || '')}${x.codigo ? ' · ' + esc(x.codigo) : ''}</td><td>${esc(x.por || '')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="si-v">Aún no hay conteos registrados.</p>';
    } catch (e) { b.innerHTML = '<p class="si-v">No pude leer los conteos.</p>'; }
    return ov;
  }
  /** Puro (v21.344): agrupa bultos activos y/o anulados en tandas lógicas (por ingresoOpId, regularizacionId o grupo + producto + lote + bodega). */
  function agruparTandasEtiquetas(listaBultos) {
    const todos = (Array.isArray(listaBultos) ? listaBultos : []).filter(b => b && !esTag(b) && b.tipo !== 'evento-bulto');
    const porFolio = new Map();
    todos.forEach(b => { if (b.folio) porFolio.set(String(b.folio), b); });
    const grupos = new Map();
    todos.forEach(b => {
      // Resolver ancestro raíz (Master) para agrupar Subcajas y Unidades internas en la misma tanda
      let refB = b;
      const vistosR = new Set([String(b.folio || '')]);
      while (refB && (refB.nivel === 'interior' || (esUnidad(refB) && refB.enCaja)) && (refB.abuelo || refB.padre)) {
        const nextF = String(refB.abuelo || refB.padre || '');
        if (!nextF || vistosR.has(nextF) || !porFolio.has(nextF)) break;
        vistosR.add(nextF);
        refB = porFolio.get(nextF);
      }
      const esAnul = anulado(b);
      const origenKey = refB.ingresoOpId
        ? 'ing:' + String(refB.ingresoOpId)
        : (refB.regularizacionId
          ? 'reg:' + String(refB.regularizacionId)
          : 'grp:' + String(refB.grupo || refB.padre || refB.folio || ''));
      const bod = bodegaActualDe(refB) || bodegaActualDe(b) || '';
      const lt = loteNormB(refB.lote || b.lote);
      const nom = String(refB.nombre || b.nombre || '').trim();
      const k = `${esAnul ? 'ANUL' : 'ACT'}|${origenKey}|${norm(nom)}|${lt}|${norm(bod)}`;
      if (!grupos.has(k)) {
        grupos.set(k, {
          id: k,
          anulada: esAnul,
          nombre: nom,
          codigoSAR: codigoSARValido(refB.codigoSAR) || codigoSARValido(b.codigoSAR),
          codigoMP: String(refB.codigoMP || b.codigoMP || '').trim(),
          insumoId: String(refB.insumoId || b.insumoId || '').trim(),
          lote: lt,
          vence: venceG(refB.vence || b.vence),
          bodega: bod,
          ubicacion: ubicacionActualDe(refB) || ubicacionActualDe(b) || null,
          proveedor: String(refB.proveedor || b.proveedor || '').trim(),
          oc: String(refB.oc || b.oc || '').trim(),
          rec: String(refB.rec || b.rec || '').trim(),
          fechaIngreso: String(refB.fechaRecepcion || b.fechaRecepcion || String(refB.creadoEn || b.creadoEn || '').slice(0, 10)).slice(0, 10),
          creadoEn: String(refB.creadoEn || b.creadoEn || ''),
          ingresoOpId: String(refB.ingresoOpId || '').trim(),
          regularizacionId: String(refB.regularizacionId || '').trim(),
          maestras: [],
          interiores: [],
          unidades: [],
          todos: []
        });
      }
      const g = grupos.get(k);
      if (!g.codigoSAR) g.codigoSAR = codigoSARValido(b.codigoSAR);
      if (!g.oc && b.oc) g.oc = String(b.oc).trim();
      if (!g.rec && b.rec) g.rec = String(b.rec).trim();
      if (!g.proveedor && b.proveedor) g.proveedor = String(b.proveedor).trim();
      if (!g.vence && venceG(b.vence)) g.vence = venceG(b.vence);
      if (b.creadoEn && (!g.creadoEn || String(b.creadoEn) > g.creadoEn)) g.creadoEn = String(b.creadoEn);
      g.todos.push(b);
      if (esUnidad(b)) g.unidades.push(b);
      else if (b.nivel === 'interior') g.interiores.push(b);
      else g.maestras.push(b);
    });
    const ordFol = (a, b) => String(a.folio || '').localeCompare(String(b.folio || ''));
    const out = [];
    grupos.forEach(g => {
      g.maestras.sort(ordFol);
      g.interiores.sort(ordFol);
      g.unidades.sort(ordFol);
      g.todos.sort(ordFol);
      const baseCant = g.maestras.length ? g.maestras : (g.interiores.length ? g.interiores : g.unidades);
      g.totalUnidades = baseCant.reduce((s, x) => s + Math.max(0, num(x.contenido != null ? x.contenido : x.inicial)), 0);
      g.impresionesMax = g.todos.reduce((m, x) => Math.max(m, num(x.impresiones)), 0);
      g.ultimaImpresion = g.todos.map(x => String(x.ultimaImpresion || '')).filter(Boolean).sort().pop() || '';
      if (g.anulada) {
        g.estado = { k: 'anulada', t: 'Anulada' };
        const refA = g.todos.find(x => x.anuladoEn || x.motivoAnulacion) || g.todos[0] || {};
        g.anuladoInfo = {
          por: String(refA.anuladoPor || '').trim(),
          en: String(refA.anuladoEn || refA.actualizado || '').trim(),
          motivo: String(refA.motivoAnulacion || '').trim(),
          reemplazadoPor: String(refA.reemplazadoPor || '').trim()
        };
      } else {
        const ests = g.todos.map(estadoImp);
        if (ests.includes('editada')) g.estado = { k: 'editada', t: 'Editada · reimprimir' };
        else if (ests.includes('sin')) g.estado = { k: 'sin', t: ests.every(x => x === 'sin') ? 'Pendiente' : 'Impresión parcial' };
        else if (ests.includes('reimpresa')) {
          const rVeces = Math.max(1, g.impresionesMax - 1);
          g.estado = { k: 'reimpresa', t: `Reimpresa ${rVeces} ${rVeces === 1 ? 'vez' : 'veces'}` };
        } else if (ests.includes('impresa')) g.estado = { k: 'impresa', t: 'Impresa' };
        else g.estado = { k: 'legado', t: 'Sin registro (anterior)' };
        g.anuladoInfo = null;
      }
      const foliosTxt = g.todos.map(x => x.folio || '').join(' ');
      const motTxt = g.anuladoInfo ? [g.anuladoInfo.motivo, g.anuladoInfo.por, g.anuladoInfo.reemplazadoPor].join(' ') : '';
      g.textoBusqueda = norm([
        g.nombre, g.codigoSAR, g.codigoMP, g.bodega, g.lote,
        g.lote === 'S/L' ? 'sin lote sl s/l' : '',
        !g.vence ? 'sin vencimiento' : fechaCL(g.vence),
        g.oc, g.rec, g.proveedor, g.fechaIngreso ? fechaCL(g.fechaIngreso) : '',
        foliosTxt, motTxt
      ].join(' '));
      out.push(g);
    });
    return out.sort((a, b) => {
      if (a.anulada !== b.anulada) return a.anulada ? 1 : -1;
      const fa = a.creadoEn || a.fechaIngreso || '';
      const fb = b.creadoEn || b.fechaIngreso || '';
      if (fb !== fa) return fb.localeCompare(fa);
      return String(a.nombre).localeCompare(String(b.nombre), 'es');
    });
  }

  /** v21.344: diálogo controlado para anular una tanda completa o folios específicos (con cascada automática a interiores). */
  function modalAnularTanda(tanda, alCompletar) {
    if (!tanda || tanda.anulada) return null;
    const maestras = Array.isArray(tanda.maestras) ? tanda.maestras : [];
    const interiores = Array.isArray(tanda.interiores) ? tanda.interiores : [];
    const unidades = Array.isArray(tanda.unidades) ? tanda.unidades : [];
    const elegibles = maestras.length ? maestras : (unidades.length ? unidades : interiores);
    const puedeEspecificos = elegibles.length > 1;
    const hijosPorPadre = new Map();
    interiores.forEach(h => {
      const pf = String(h.padre || '');
      if (!pf) return;
      hijosPorPadre.set(pf, (hijosPorPadre.get(pf) || 0) + 1);
    });
    const foliosTanda = [...new Set((tanda.todos || []).map(x => x.folio).filter(Boolean))];
    const resumenCant = maestras.length
      ? `${Number(maestras.length)} Caja${maestras.length === 1 ? '' : 's'} Principal${maestras.length === 1 ? '' : 'es'}${interiores.length ? ` + ${Number(interiores.length)} Interior${interiores.length === 1 ? '' : 'es'}` : ''}`
      : `${Number(elegibles.length)} etiqueta${elegibles.length === 1 ? '' : 's'}`;
    const listaFoliosHtml = puedeEspecificos ? `<div class="bu-anul-lista" id="bu-anul-esp-wrap" hidden>
      <div class="bu-anul-lista__head"><span>Selecciona los folios a anular (los interiores hijos se anulan en cascada)</span><button type="button" class="bu-lnk" id="bu-anul-sel-all">Seleccionar todos</button></div>
      <div class="bu-anul-lista__items">${elegibles.map(b => {
        const nh = hijosPorPadre.get(String(b.folio)) || (Array.isArray(b.hijos) ? b.hijos.length : 0);
        return `<label class="bu-anul-item"><input type="checkbox" data-af="${esc(b.folio)}"><span><b>${esc(b.folio)}</b> · ${num(b.contenido != null ? b.contenido : b.inicial)} u.${nh ? ` <small>(+ ${Number(nh)} interior${nh === 1 ? '' : 'es'} en cascada)</small>` : ''}</span></label>`;
      }).join('')}</div>
    </div>` : '';
    const ov = ventana('Anular etiquetas', `
      <div class="bu-anul-box">
        <div class="reg-print-meta">
          <b>${esc(tanda.nombre || '')}</b>
          <small>${tanda.codigoSAR ? esc(tanda.codigoSAR) + ' · ' : ''}Lote <b>${esc(tanda.lote || 'S/L')}</b> · ${tanda.vence ? 'Vence ' + esc(fechaCL(tanda.vence)) : 'Sin vencimiento'} · ${esc(tanda.bodega || 'Sin bodega')} · ${esc(resumenCant)}</small>
        </div>
        <p class="si-v" style="margin:8px 0 10px;">Las etiquetas quedarán en estado <b>ANULADO</b> y bloqueadas para escaneo en todo el sistema. El stock en Existencias no se modifica.</p>
        ${puedeEspecificos ? `<div class="bu-anul-alcance" role="radiogroup" aria-label="Alcance de la anulación">
          <label class="bu-anul-rad"><input type="radio" name="bu-anul-alc" value="tanda" checked><span><b>Anular tanda completa</b><small>Anula las ${Number(foliosTanda.length)} etiquetas (${esc(resumenCant)}) en una transacción.</small></span></label>
          <label class="bu-anul-rad"><input type="radio" name="bu-anul-alc" value="especificos"><span><b>Anular folios específicos</b><small>Elige qué cajas/folios anular; sus interiores se anularán automáticamente en cascada.</small></span></label>
        </div>` : ''}
        ${listaFoliosHtml}<!-- guardian-ok: listaFoliosHtml escapa todos los campos con esc() y Number()/num() -->
        <label class="bu-l" style="margin-top:10px;">Motivo de anulación (obligatorio)
          <input type="text" id="bu-anul-motivo" class="si-in" maxlength="180" placeholder="Ej.: etiqueta mal generada, error de lote o cambio de empaque" autocomplete="off">
        </label>
        <div class="fp-facc" style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
          <button type="button" class="btn btn-secondary" id="bu-anul-cancel">Cancelar</button>
          <button type="button" class="btn btn-primary" id="bu-anul-ok">Confirmar anulación</button>
        </div>
      </div>`, { encima: true });
    const wrapEsp = ov.querySelector('#bu-anul-esp-wrap');
    const radios = ov.querySelectorAll('input[name="bu-anul-alc"]');
    const inpMot = ov.querySelector('#bu-anul-motivo');
    const btnOk = ov.querySelector('#bu-anul-ok');
    const modoAlcance = () => {
      const r = ov.querySelector('input[name="bu-anul-alc"]:checked');
      return r ? r.value : 'tanda';
    };
    radios.forEach(r => r.addEventListener('change', () => {
      if (wrapEsp) wrapEsp.hidden = modoAlcance() !== 'especificos';
    }));
    const btnSelAll = ov.querySelector('#bu-anul-sel-all');
    if (btnSelAll && wrapEsp) {
      btnSelAll.onclick = () => {
        const chks = [...wrapEsp.querySelectorAll('[data-af]')];
        const todo = chks.every(c => c.checked);
        chks.forEach(c => { c.checked = !todo; });
        btnSelAll.textContent = todo ? 'Seleccionar todos' : 'Quitar selección';
      };
    }
    ov.querySelector('#bu-anul-cancel').onclick = () => ov.cerrar();
    btnOk.onclick = async () => {
      const motivo = String((inpMot && inpMot.value) || '').trim();
      if (motivo.length < 3) {
        toast('Falta el motivo', 'Escribe el motivo de anulación (al menos 3 caracteres).', 'warning');
        if (inpMot) inpMot.focus();
        return;
      }
      let foliosObjetivo = [];
      if (puedeEspecificos && modoAlcance() === 'especificos') {
        foliosObjetivo = [...ov.querySelectorAll('[data-af]:checked')].map(c => c.dataset.af).filter(Boolean);
        if (!foliosObjetivo.length) {
          toast('Sin selección', 'Marca al menos un folio para anular.', 'warning');
          return;
        }
      } else {
        foliosObjetivo = foliosTanda;
      }
      btnOk.disabled = true;
      try {
        const r = await anularBultos(foliosObjetivo, { motivo });
        toast('Etiquetas anuladas', `${r.cantidad} etiqueta(s) marcadas como ANULADO.`, 'info');
        ov.cerrar();
        if (typeof alCompletar === 'function') alCompletar(r);
      } catch (e) {
        btnOk.disabled = false;
        toast('No se pudo anular', (e && e.message) || String(e), 'error');
      }
    };
    if (inpMot) setTimeout(() => inpMot.focus(), 50);
    return ov;
  }

  /** v21.344: vista unificada «Etiquetas ya impresas» agrupada por tanda lógica, con Reimprimir (modalSeleccionImpresion) y Anular integrados. */
  async function renderEtiquetasAgrupadas(el, opc) {
    const o = opc || {};
    let todos = Array.isArray(o.bultos) ? o.bultos : null;
    if (!todos) {
      el.innerHTML = '<p class="si-v">Cargando etiquetas…</p>';
      try { todos = await listar(0, { incluirAnulados: true, unidades: true }); }
      catch (e) { el.innerHTML = '<p class="si-v">No pude leer las etiquetas.</p>'; return; }
    }
    let q = String(o.qInicial || ''), fl = String(o.filtroInicial != null ? o.filtroInicial : ''), bodFl = '';
    const recargar = async () => {
      try {
        todos = await listar(0, { incluirAnulados: true, unidades: true, forzar: true });
        if (typeof o.alCambiar === 'function') o.alCambiar(todos);
      } catch (e) { /* mantiene lista en memoria */ }
      pinta();
    };
    const pinta = () => {
      const tandas = agruparTandasEtiquetas(todos);
      const activas = tandas.filter(t => !t.anulada);
      const anuladas = tandas.filter(t => t.anulada);
      const PEND = ['sin', 'editada'];
      const bodegasUnicas = [...new Set(tandas.map(t => t.bodega).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
      const cTodas = activas.length;
      const cPend = activas.filter(t => PEND.includes(t.estado.k)).length;
      const cImp = activas.filter(t => t.estado.k === 'impresa').length;
      const cReimp = activas.filter(t => t.estado.k === 'reimpresa').length;
      const cAnul = anuladas.length;
      const qN = norm(q);
      const base = fl === 'anulada' ? anuladas : activas.filter(t => {
        if (!fl) return true;
        if (fl === 'pend') return PEND.includes(t.estado.k);
        return t.estado.k === fl;
      });
      const vis = base.filter(t => (!bodFl || t.bodega === bodFl) && (!qN || qN.split(' ').every(w => t.textoBusqueda.includes(w))));

      const cardsHtml = vis.slice(0, 150).map(t => {
        const cantResumen = t.maestras.length
          ? `${Number(t.maestras.length)} Caja${t.maestras.length === 1 ? '' : 's'} Principal${t.maestras.length === 1 ? '' : 'es'}${t.interiores.length ? ` + ${Number(t.interiores.length)} Interior${t.interiores.length === 1 ? '' : 'es'}` : ''}`
          : (t.unidades.length ? `${Number(t.unidades.length)} etiqueta${t.unidades.length === 1 ? '' : 's'} de unidad` : `${Number(t.interiores.length)} Interior${t.interiores.length === 1 ? '' : 'es'}`);
        const folRango = t.maestras.length > 1
          ? `${t.maestras[0].folio} … ${t.maestras[t.maestras.length - 1].folio}`
          : ((t.maestras[0] || t.todos[0] || {}).folio || '');
        const fechaTxt = t.fechaIngreso ? `Ingreso ${fechaCL(t.fechaIngreso)}` : '';
        const ocTxt = t.oc ? `OC ${t.oc}` : (t.rec ? t.rec : '');
        const metaLin2 = [fechaTxt, ocTxt, t.proveedor].filter(Boolean).join(' · ');
        const anulDet = t.anulada && t.anuladoInfo ? `<div class="bu-tanda-anul">
          <span><b>Anulada por:</b> ${esc(t.anuladoInfo.por || '—')}${t.anuladoInfo.en ? ' · ' + esc(fechaCL(t.anuladoInfo.en.slice(0, 10))) + ' ' + esc(new Date(t.anuladoInfo.en).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })) : ''}</span>
          <span><b>Motivo:</b> ${esc(t.anuladoInfo.motivo || 'Sin motivo registrado')}${t.anuladoInfo.reemplazadoPor ? ' · <b>Reemplazada por:</b> ' + esc(t.anuladoInfo.reemplazadoPor) : ''}</span>
        </div>` : '';
        const accHtml = t.anulada
          ? `<span class="bu-tanda-ro">Solo lectura</span>`
          : `<button type="button" class="btn btn-primary btn-sm" data-treimp="${esc(t.id)}"><i class="ph-bold ph-printer"></i> ${t.estado.k === 'sin' ? 'Imprimir' : 'Reimprimir'}</button>
             ${t.maestras.length === 1 && !t.interiores.length ? `<button type="button" class="btn btn-secondary btn-sm" data-tint="${esc(t.id)}">Agregar interiores</button>` : ''}
             <button type="button" class="btn btn-outline btn-sm" data-tanul="${esc(t.id)}">Anular</button>`;
        return `<article class="bu-tanda-card${t.anulada ? ' bu-tanda-card--anul' : ''}" data-tid="${esc(t.id)}">
          <div class="bu-tanda-head">
            <div class="bu-tanda-tit">
              ${foto(t.nombre, t.codigoMP) /* guardian-ok: SAR_Imagenes.thumb escapa atributos */}
              <div>
                <div class="bu-tanda-nom"><b>${esc(t.nombre)}</b>${t.codigoSAR ? `<span class="bu-sar-pill">${esc(t.codigoSAR)}</span>` : ''}</div>
                <div class="bu-tanda-meta">
                  <span>Lote <b>${esc(t.lote || 'S/L')}</b></span>
                  <span>${t.vence ? 'Vence ' + esc(fechaCL(t.vence)) : 'Sin vencimiento'}</span>
                  <span>${esc(t.bodega || 'Sin bodega')}${t.ubicacion && t.ubicacion.codigo ? ' (' + esc(t.ubicacion.codigo) + ')' : ''}</span>
                </div>
                ${metaLin2 ? `<div class="bu-tanda-sub">${esc(metaLin2)}</div>` : ''}
              </div>
            </div>
            <span class="bu-imp bu-imp-${esc(t.estado.k)}">${esc(t.estado.t)}</span>
          </div>
          <div class="bu-tanda-foot">
            <div class="bu-tanda-cant"><b>${esc(cantResumen)}</b> · ${num(t.totalUnidades)} u. <small>${esc(folRango)}</small></div>
            <div class="bu-tanda-acc">${accHtml}<!-- guardian-ok: accHtml solo interpola esc() --></div>
          </div>
          ${anulDet}<!-- guardian-ok: anulDet escapa todos los campos con esc() -->
        </article>`;
      }).join('');

      el.innerHTML = `<div class="bu-ocbar bu-ocbar--etq">
          <input class="si-in" id="bu-tanda-q" type="search" placeholder="Busca por producto, código SAR, bodega, lote / S/L, folio BUL/UNI u OC…" value="${esc(q)}" autocomplete="off">
          <select id="bu-tanda-bod" class="si-in bu-sel-fmt" aria-label="Filtrar por bodega" style="width:auto;min-width:170px;">
            <option value="">Todas las bodegas</option>
            ${bodegasUnicas.map(b => `<option value="${esc(b)}"${bodFl === b ? ' selected' : ''}>${esc(b)}</option>`).join('')}
          </select>
        </div>
        <div class="bu-chips" style="margin-bottom:10px;">
          ${[['', 'Todas', cTodas], ['pend', 'Pendientes', cPend], ['impresa', 'Impresas', cImp], ['reimpresa', 'Reimpresas', cReimp], ['anulada', 'Anuladas', cAnul]].map(([k, n, c]) => `<button type="button" class="bu-chip${fl === k ? ' on' : ''}" data-tfl="${esc(k)}">${esc(n)} <b>${Number(c)}</b></button>`).join('')}
        </div>
        ${qN || bodFl ? `<p class="si-v">${Number(vis.length)} tanda${vis.length === 1 ? '' : 's'} encontrada${vis.length === 1 ? '' : 's'}${qN ? ' para «' + esc(q) + '»' : ''}${bodFl ? ' en ' + esc(bodFl) : ''}</p>` : ''}
        <div class="bu-tandas">${cardsHtml || `<p class="si-v">${fl === 'anulada' ? 'No hay etiquetas anuladas registradas.' : (qN || bodFl ? 'Nada coincide con los filtros.' : 'Aún no hay etiquetas registradas.')}</p>`}<!-- guardian-ok: cardsHtml escapa todos los campos con esc() y Number()/num() --></div>
        ${vis.length > 150 ? `<p class="si-v">Mostrando las primeras 150 de ${Number(vis.length)} tandas. Usa el buscador o filtro de bodega para acotar.</p>` : ''}`;

      const inpQ = el.querySelector('#bu-tanda-q');
      if (inpQ) inpQ.oninput = () => { q = inpQ.value; const p0 = inpQ.selectionStart; pinta(); const j = el.querySelector('#bu-tanda-q'); if (j) { j.focus(); j.setSelectionRange(p0, p0); } };
      const selB = el.querySelector('#bu-tanda-bod');
      if (selB) selB.onchange = () => { bodFl = selB.value; pinta(); };
      el.querySelectorAll('[data-tfl]').forEach(b => b.onclick = () => { fl = b.dataset.tfl; pinta(); });
      const mapa = new Map(vis.map(t => [t.id, t]));
      el.querySelectorAll('[data-treimp]').forEach(b => b.onclick = async () => {
        const t = mapa.get(b.dataset.treimp); if (!t) return;
        const tituloMod = t.oc ? `OC ${t.oc} · Imprimir etiquetas` : (t.rec ? `${t.rec} · Imprimir etiquetas` : 'Imprimir etiquetas');
        const r = await modalSeleccionImpresion({
          titulo: tituloMod,
          subtitulo: t.nombre,
          padre: t.maestras[0] || null,
          maestras: t.maestras,
          interiores: t.interiores,
          unidades: t.unidades,
          formatoMaestra: '100x60',
          formatoInterior: formatoInteriorPorDefecto('100x60'),
          incluirBodega: false,
          preseleccionarPadre: t.maestras.length > 0,
          preseleccionarInteriores: !t.maestras.length || (t.interiores.length > 0 || t.unidades.length > 0),
          textoGuardar: 'Cerrar'
        });
        if (r && (r.impreso || r.desgloseEditado)) await recargar();
      });
      el.querySelectorAll('[data-tint]').forEach(b => b.onclick = () => {
        const t = mapa.get(b.dataset.tint);
        if (t && t.maestras[0]) modalModificarInteriores(t.maestras[0], () => recargar());
      });
      el.querySelectorAll('[data-tanul]').forEach(b => b.onclick = () => {
        const t = mapa.get(b.dataset.tanul);
        if (t) modalAnularTanda(t, () => recargar());
      });
      rellenarFotos(el);
    };
    pinta();
  }

  async function pintarReimprimir(el) {
    return renderEtiquetasAgrupadas(el, { compacto: true });
  }

  // ---------------- escanear: consultar y contar ----------------
  let lector = null;
  async function camara(el, alLeer) {
    if (!window.Html5Qrcode) { el.innerHTML = '<p class="si-v">La cámara no está disponible: usa la pistola o escribe el folio.</p>'; return; }
    const mio = new window.Html5Qrcode(el.id); lector = mio;
    try { await mio.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w, h) => ({ width: Math.min(w, h) * 0.8, height: Math.min(w, h) * 0.55 }) }, (txt) => alLeer(txt), () => {});
      /* v21.243: si la ventana se cerró mientras la cámara arrancaba (p. ej. aviso de permiso), se apaga aquí */
      if (!el.isConnected) { await pararCamara(mio); return null; } }
    catch (e) { el.innerHTML = '<p class="si-v">No se pudo abrir la cámara (permiso o equipo sin cámara). Usa la pistola o escribe el folio.</p>'; if (lector === mio) lector = null; return null; }
    return mio;
  }
  /** v21.243: abre la cámara del teléfono en una ventana y devuelve lo primero que lea (QR o código de barras de la etiqueta); null si se cierra. */
  let camAbierta = null;   /* una sola lectura a la vez: un doble toque devuelve la misma */
  function leerConCamara(titulo, acepta, ayuda) {   /* 4.344: acepta(texto) decide qué lectura sirve (por defecto, un folio BUL/UNI) */
    if (camAbierta) return camAbierta;
    camAbierta = new Promise((ok) => {
      let listo = false, mio = null; const id = 'bu-cam-' + Date.now();
      const fin = (v) => { if (listo) return; listo = true; Promise.resolve(arranque).then(() => pararCamara(mio)).finally(() => { if (ov.parentNode) ov.remove(); camAbierta = null; ok(v); }); };
      const ov = ventana(titulo || 'Leer la etiqueta con la cámara', `<div id="${id}" class="bu-cam"></div><p class="si-s">${esc(ayuda || 'Apunta al QR (o al código de barras) de la etiqueta de la caja.')}</p>`, { encima: true });
      ov._fin = () => fin(null);
      const arranque = camara(ov.querySelector('#' + id), (txt) => { if (acepta ? acepta(txt) : folioDe(txt)) { try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { /* sin vibración */ } fin(txt); } }).then(l => { mio = l; if (listo) pararCamara(l); });
    });
    return camAbierta;
  }
  /** Detiene un lector (el indicado, o el último abierto). */
  async function pararCamara(cual) { const l = cual && cual.stop ? cual : lector; if (!l) return; try { await l.stop(); } catch (e) { /* ya detenida */ } try { l.clear(); } catch (e) { /* nada */ } if (lector === l) lector = null; }

  const ESTADOS = { CERRADA: 'Cerrada', ABIERTA: 'Abierta', VACIA: 'Vacía', ETIQUETADA: 'Etiquetada', ENTREGADA: 'Entregada', ANULADO: 'Anulada', ANULADA: 'Anulada' };
  function fichaBulto(b) {
    const ab = abiertaInfo(b), em = num(b.unidadesEmitidas);
    const sar = codigoSARValido(b.codigoSAR), bod = bodegaActualDe(b), ub = ubicacionActualDe(b);
    /* v21.281 / Bloque 4: muestra codigoSAR, bodegaActual, ubicacionActual, lo que queda y cuántas salieron con UNI */
    return `<div class="bu-card"><div class="bu-card-h"><b>${esc(b.folio)}</b>${sar ? `<span class="bu-tag">${esc(sar)}</span>` : ''}<span class="bu-est bu-est-${esc(b.estado)}">${esc(ESTADOS[b.estado] || b.estado || '')}</span></div>
      <p class="bu-n">${esc(b.nombre)}</p><p class="si-v">${b.nivel === 'interior' ? `Caja interior ${num(b.n)} de ${num(b.de)} · dentro de la caja ${num(b.padreN)}/${num(b.padreDe)} (${esc(b.padre || '')})` : `Caja ${num(b.n)} de ${num(b.de)}${b.subcajas ? ` · ${num(b.subcajas)} cajas interiores de ${num(b.porSubcaja)} u.` : ''}`} · lote ${esc(b.lote)}${b.vence ? ' · vence ' + esc(fechaCL(b.vence)) : ''}</p>
      <p class="bu-q">${b.estado === 'CERRADA' ? '' : 'quedan '}<b>${num(b.contenido)}</b> u. <small>(${b.nivel === 'interior' ? 'caja interior' : num(b.porCaja) + ' por caja'} · llena traía ${num(b.inicial != null ? b.inicial : b.porCaja)} u.${em ? ` · ${em} sacada${em === 1 ? '' : 's'} con etiqueta` : ''})</small></p>
      ${ab ? `<p class="bu-abierta"><i class="ph-bold ph-box-arrow-up" aria-hidden="true"></i> Abierta el ${esc(fechaCL(String(ab.en || '').slice(0, 10)))}${ab.por ? ' por ' + esc(ab.por) : ''}</p>` : ''}
      <p class="si-v">Bodega actual: <b>${esc(bod || 'Sin bodega')}</b>${ub ? ` · Ubicación: <b>${esc(ub.ruta)}</b> (${esc(ub.codigo)})` : ''}${b.proveedor ? ' · ' + esc(b.proveedor) : ''}${b.oc ? ' · OC ' + esc(b.oc) : ''}${b.rec ? ' · ' + esc(b.rec) : ''}</p></div>`;
  }
  /** v21.281: ficha chica de una etiqueta de unidad (sin acciones de stock). */
  function fichaUnidad(u) {
    const sar = codigoSARValido(u.codigoSAR), bod = bodegaActualDe(u), ub = ubicacionActualDe(u);
    return `<div class="bu-card bu-card--uni"><div class="bu-card-h"><b>${esc(u.folio)}</b>${sar ? `<span class="bu-tag">${esc(sar)}</span>` : ''}<span class="bu-est bu-est-${esc(u.estado)}">${esc(ESTADOS[u.estado] || u.estado || '')}</span></div>
      <p class="bu-n">${esc(u.nombre)}</p><p class="si-v">Unidad ${num(u.n)} de ${num(u.de)} · de <b>${esc(u.padre || '')}</b>${num(u.padreDe) ? ` (caja ${num(u.padreN)}/${num(u.padreDe)})` : ''}</p>
      <p class="si-v">lote ${esc(u.lote || 'S/L')}${u.vence ? ' · vence ' + esc(fechaCL(u.vence)) : ''}${bod ? ' · ' + esc(bod) : ''}${ub ? ' (' + esc(ub.codigo) + ')' : ''}</p>
      <p class="si-v">Etiquetada el ${esc(fechaCL(String(u.creadoEn || u.en || '').slice(0, 10)))}${u.creadaPor ? ' por ' + esc(u.creadaPor) : ''} · ${esc(textoImp(u))}</p></div>`;
  }
  /** v21.238: tocar una caja interior (abrirla, vaciarla o pistolearla) significa que su caja grande está abierta. */
  function abrirPadre(b) { if (!b || !b.padre) return; leer(b.padre).then(pa => { if (pa && pa.estado === 'CERRADA') guardar(pa, { estado: 'ABIERTA' }, 'ABIERTA', { porInterior: b.folio }).catch(() => {}); }).catch(() => {}); }
  /** v21.243 (B.A.): cajas pistoleadas dentro de la MISMA transacción del movimiento de stock (Regla 7).
   *  leerCajasTx lee todas las cajas involucradas (y su caja grande / sus interiores) ANTES de cualquier escritura y
   *  devuelve una función que escribe. cajas = [{folio, qty}]; opc = {ref, destino} (destino: reposición → la caja entera cambia de bodega).
   *  Nunca baja más de lo que la caja tiene (si el sistema decía menos, queda anotado). */
  async function leerCajasTx(tx, F, D, cajas, opc) {
    const o = opc || {}, rf = (fo) => F.doc(D, 'Contadores', 'bulto-' + fo), mapa = new Map();
    const traer = async (fo) => { if (!fo || mapa.has(fo)) return mapa.get(fo); const sn = await tx.get(rf(fo)); const d = sn.exists() ? { ...sn.data() } : null; mapa.set(fo, d); return d; };
    const traerAncestros = async (b) => {
      const vis = new Set([b && b.folio]);
      let cur = b && b.padre;
      while (cur && !vis.has(cur)) {
        vis.add(cur);
        const pa = await traer(cur);
        cur = pa && pa.padre;
      }
    };
    const traerDescendientesBFS = async (b) => {
      const vis = new Set([b && b.folio]);
      const cola = Array.isArray(b && b.hijos) ? b.hijos.slice() : [];
      while (cola.length) {
        const h = cola.shift();
        if (!h || vis.has(h)) continue;
        vis.add(h);
        const hd = await traer(h);
        if (hd && Array.isArray(hd.hijos)) hd.hijos.forEach(nh => { if (nh && !vis.has(nh)) cola.push(nh); });
      }
    };
    const ancestrosEnMapa = (b) => {
      const out = [], vis = new Set([b && b.folio]);
      let cur = b && b.padre;
      while (cur && !vis.has(cur)) {
        vis.add(cur);
        const pa = mapa.get(cur);
        if (!pa) break;
        out.push(cur);
        cur = pa.padre;
      }
      return out;
    };
    const descendientesEnMapa = (b) => {
      const out = [], vis = new Set([b && b.folio]);
      const cola = Array.isArray(b && b.hijos) ? b.hijos.slice() : [];
      while (cola.length) {
        const h = cola.shift();
        if (!h || vis.has(h)) continue;
        vis.add(h);
        const hd = mapa.get(h);
        if (!hd) continue;
        out.push(h);
        if (Array.isArray(hd.hijos)) hd.hijos.forEach(nh => { if (nh && !vis.has(nh)) cola.push(nh); });
      }
      return out;
    };
    const plan = [];
    for (const c of (cajas || [])) {
      const b = await traer(c.folio); if (!b || esTag(b)) continue; if (anulado(b)) throw new Error(mensajeAnulado(b)); const q = Math.max(0, Math.floor(num(c.qty))); if (!q) continue;
      if (esUnidad(b)) {
        if (q > 1) throw new Error(`${b.folio} es una unidad etiquetada: sale de a 1.`);
        if (['ENTREGADA', 'VACIA'].includes(b.estado)) throw new Error(`${b.folio} ya salió (${b.estado === 'ENTREGADA' ? 'entregada' : 'vacía'}).`);
        if (b.enCaja === true && b.padre) await traerAncestros(b);
        plan.push({ b, q: 1, entera: true, unidad: true, enCaja: b.enCaja === true });
        continue;
      }
      const entera = q >= num(b.contenido) && num(b.contenido) > 0;
      if (b.padre) await traerAncestros(b);
      if (Array.isArray(b.hijos) && entera) await traerDescendientesBFS(b);
      plan.push({ b, q, entera, unidad: false, enCaja: false });
    }
    /* anti-doble-escaneo en toda la cadena de ancestros (Master+Subcaja, Subcaja+Unidad, Master+Unidad) */
    if (!o.soloTraslado) {
      const fs2 = new Set(plan.map(x => x.b.folio));
      for (const x of plan) {
        if (x.unidad && !x.enCaja) continue;
        const ancs = ancestrosEnMapa(x.b);
        if (x.b.abuelo && !ancs.includes(x.b.abuelo)) ancs.push(x.b.abuelo);
        if (ancs.some(a => fs2.has(a))) throw new Error('Se eligió una caja y también uno de sus contenidos (subcaja o unidad): quita uno de los dos.');
      }
    }
    return (extra) => {
      const ex = extra || {}, refFinal = ex.ref || o.ref || '', destInsumoId = ex.destinoInsumoId || o.destinoInsumoId || '';
      const ubicDestFinal = ex.ubicacionDestino !== undefined ? normUbic(ex.ubicacionDestino) : (o.ubicacionDestino !== undefined ? normUbic(o.ubicacionDestino) : null);
      const ahora = new Date().toISOString(), por = usuario(), cambios = new Map();
      const mod = (b, campos, accion, det) => { const prev = cambios.get(b.folio) || { ...b }; Object.assign(prev, campos); prev.historial = (prev.historial || b.historial || []).concat([{ accion, por, en: ahora, ...det }]).slice(-40); prev.actualizado = ahora; cambios.set(b.folio, prev); return prev; };
      const actual = (fo) => cambios.get(fo) || mapa.get(fo);
      const descontarAncestros = (b0, sale, origenFol) => {
        const vis = new Set([b0.folio]);
        let cur = b0.padre;
        while (cur && !vis.has(cur)) {
          vis.add(cur);
          const pa = actual(cur);
          if (!pa || anulado(pa)) break;
          const r = Math.max(0, num(pa.contenido) - sale);
          mod(pa, { contenido: r, estado: r > 0 ? 'ABIERTA' : 'VACIA' }, 'SALIDA', { qty: sale, ref: refFinal, porInterior: origenFol });
          cur = pa.padre;
        }
      };
      if (o.soloTraslado) {
        plan.forEach(({ b: b0 }) => {
          const b = actual(b0.folio), ubDe = ubicacionActualDe(b);
          if (b.bodega === 'En tránsito' && esUnidad(b)) { mod(b, { bodega: o.destino, bodegaActual: o.destino, ubicacionActual: ubicDestFinal, ...(destInsumoId ? { insumoId: destInsumoId } : {}) }, 'TRASLADO', { ref: refFinal, de: 'En tránsito', a: o.destino, ubicacionDe: ubDe, ubicacionA: ubicDestFinal, recibido: true }); return; }
          if (b.bodega === 'En tránsito') {
            mod(b, { bodega: o.destino, bodegaActual: o.destino, ubicacionActual: ubicDestFinal, ...(destInsumoId ? { insumoId: destInsumoId } : {}) }, 'TRASLADO', { ref: refFinal, de: 'En tránsito', a: o.destino, ubicacionDe: ubDe, ubicacionA: ubicDestFinal, recibido: true });
            descendientesEnMapa(b).forEach(h => {
              const hb = actual(h);
              if (hb && hb.bodega === 'En tránsito') mod(hb, { bodega: o.destino, bodegaActual: o.destino, ubicacionActual: ubicDestFinal, ...(destInsumoId ? { insumoId: destInsumoId } : {}) }, 'TRASLADO', { ref: refFinal, de: 'En tránsito', a: o.destino, ubicacionDe: ubicacionActualDe(hb), ubicacionA: ubicDestFinal, recibido: true });
            });
          }
        });
        cambios.forEach((x, fo) => tx.set(rf(fo), x, { merge: true })); if (cambios.size) invalidarCacheBultos(); return;
      }   /* recepción de una reposición: la caja llega a su bodega */
      /* v21.289 + Bloque 4 LPN + v21.348 (3 niveles recursivos) */
      const enViaje = o.directo ? o.destino : 'En tránsito', camino = o.directo ? { recibido: true } : { enCamino: true };
      const ubDestAplicada = o.directo ? ubicDestFinal : null;
      plan.forEach(({ b: b0, q, entera, unidad, enCaja }) => {
        if (unidad) {
          const u = actual(b0.folio), bodDeU = bodegaActualDe(u), ubDeU = ubicacionActualDe(u);
          if (o.destino) {
            mod(u, { bodega: enViaje, bodegaActual: enViaje, ubicacionActual: ubDestAplicada, ...(o.directo && destInsumoId ? { insumoId: destInsumoId } : {}), ...(enCaja && u.padre ? { padre: null, padreAntes: u.padre, enCaja: false } : {}) }, 'TRASLADO', { qty: 1, ref: refFinal, de: bodDeU, a: o.destino, ubicacionDe: ubDeU, ubicacionA: ubDestAplicada, ...camino });
          } else {
            mod(u, { contenido: 0, estado: 'ENTREGADA' }, 'SALIDA', { qty: 1, ref: refFinal });
          }
          if (enCaja && b0.padre) descontarAncestros(b0, 1, b0.folio);
          return;
        }
        const b = actual(b0.folio), tiene = num(b.contenido), sale = Math.min(q, tiene), bodDe = bodegaActualDe(b), ubDe = ubicacionActualDe(b);
        const det = { qty: sale, ref: refFinal, ...(q > tiene ? { pedido: q, nota: 'la caja tenía menos según el sistema' } : {}) };
        if (o.destino && entera) {
          mod(b, { bodega: enViaje, bodegaActual: enViaje, ubicacionActual: ubDestAplicada, ...(o.directo && destInsumoId ? { insumoId: destInsumoId } : {}), ...(b.padre ? { padre: null, padreAntes: b.padre } : {}) }, 'TRASLADO', { ...det, de: bodDe, a: o.destino, ubicacionDe: ubDe, ubicacionA: ubDestAplicada, ...camino });
        } else {
          /* Traspaso o salida parcial: mantiene bodegaActual, ubicacionActual e insumoId en origen */
          mod(b, { contenido: tiene - sale, estado: tiene - sale > 0 ? 'ABIERTA' : 'VACIA', ...(bodDe ? { bodegaActual: bodDe } : {}) }, 'SALIDA', { ...det, parcial: true, ...(o.destino ? { de: bodDe, destino: o.destino } : {}) });
        }
        if (b0.padre) descontarAncestros(b0, sale, b0.folio);
        if (entera) {
          descendientesEnMapa(b0).forEach(h => {
            const hb = actual(h);
            if (!hb || anulado(hb) || ['VACIA', 'ENTREGADA'].includes(hb.estado)) return;
            if (o.destino) {
              mod(hb, { bodega: enViaje, bodegaActual: enViaje, ubicacionActual: ubDestAplicada, ...(o.directo && destInsumoId ? { insumoId: destInsumoId } : {}) }, 'TRASLADO', { ref: refFinal, de: bodegaActualDe(hb) || bodDe, a: o.destino, ubicacionDe: ubicacionActualDe(hb) || ubDe, ubicacionA: ubDestAplicada, enCajaGrande: b.folio, ...camino });
            } else {
              mod(hb, { contenido: 0, estado: esUnidad(hb) ? 'ENTREGADA' : 'VACIA' }, 'SALIDA', { ref: refFinal, enCajaGrande: b.folio });
            }
          });
        }
      });
      cambios.forEach((x, fo) => tx.set(rf(fo), x, { merge: true }));
      if (cambios.size) invalidarCacheBultos();
    };
  }
  /** Busca folios de bultos LPN activos asociados a los insumoIds dados (para leerlos dentro de la transacción de salida/ajuste). */
  async function buscarFoliosActivosParaConciliar(F, D, insumoIds) {
    const f = F || fs(), dbx = D || db(), col = f && dbx ? f.collection(dbx, 'Contadores') : null;
    const ids = [...new Set((insumoIds || []).map(x => String(x || '').trim()).filter(Boolean))];
    const porId = {};
    if (!col || !ids.length) return porId;
    const vistos = new Set();
    for (let i = 0; i < ids.length; i += 10) {
      const ch = ids.slice(i, i + 10);
      const sn = await f.getDocs(f.query(col, f.where('insumoId', 'in', ch)));
      sn.forEach(d => {
        const b = d.data();
        if (!b || b.tipo !== 'bulto' || esUnidad(b) || esTag(b) || anulado(b) || ['VACIA', 'ENTREGADA'].includes(b.estado) || !(num(b.contenido) > 0)) return;
        const fo = b.folio || String(d.id || '').replace(/^bulto-/, '');
        if (!fo || vistos.has(fo)) return;
        vistos.add(fo);
        const iid = String(b.insumoId || '');
        if (!porId[iid]) porId[iid] = [];
        if (!porId[iid].includes(fo)) porId[iid].push(fo);
        if (Array.isArray(b.hijos)) b.hijos.forEach(h => { if (h && !porId[iid].includes(h)) porId[iid].push(h); });
      });
    }
    return porId;
  }
  /** Lee dentro de una transacción los bultos candidatos y devuelve un aplicador atómico que rebaja el excedente sobre `stockFisicoFinal`
   *  cuando una entrega por acta o un ajuste/merma sin escaneo de cajas reduce un lote por debajo del saldo de sus bultos activos. */
  async function leerCajasConciliacionTx(tx, F, D, folios) {
    const lista = [...new Set((folios || []).map(x => String(x || '').trim()).filter(Boolean))];
    if (!lista.length) return () => [];
    const rf = (fo) => F.doc(F.collection(D, 'Contadores'), 'bulto-' + fo), mapa = new Map();
    const snaps = await Promise.all(lista.map(fo => tx.get(rf(fo))));
    snaps.forEach((sn, k) => { if (sn.exists()) mapa.set(lista[k], { ...sn.data(), folio: sn.data().folio || lista[k] }); });
    return (demandas, opc) => {
      const o = opc || {}, ahora = new Date().toISOString(), por = usuario(), cambios = new Map(), tocados = [];
      const actual = (fo) => cambios.get(fo) || mapa.get(fo);
      const mod = (b, campos, det) => {
        const prev = cambios.get(b.folio) || { ...b };
        Object.assign(prev, campos);
        prev.historial = (prev.historial || b.historial || []).concat([{ accion: 'SALIDA', por, en: ahora, automatico: true, ...det }]).slice(-40);
        prev.actualizado = ahora;
        cambios.set(b.folio, prev);
        return prev;
      };
      (demandas || []).forEach(dem => {
        if (!dem || !dem.insumoId) return;
        const ltK = loteN(dem.lote), tope = Math.max(0, Math.floor(num(dem.stockFisicoFinal)));
        const prefs = new Set((dem.preferidos || []).map(x => String(x || '').trim()));
        const cands = [...mapa.keys()].map(actual).filter(b => b && b.nivel !== 'interior' && !esUnidad(b) && !esTag(b) && !anulado(b) && !['VACIA', 'ENTREGADA'].includes(b.estado) && num(b.contenido) > 0 && String(b.insumoId || '') === String(dem.insumoId) && loteN(b.lote) === ltK);
        const totalB = cands.reduce((s, b) => s + num(b.contenido), 0);
        let exc = totalB - tope;
        if (!(exc > 0)) return;
        cands.sort((a, b) => ((prefs.has(a.folio) ? 0 : 1) - (prefs.has(b.folio) ? 0 : 1))
          || ((a.estado === 'ABIERTA' ? 0 : 1) - (b.estado === 'ABIERTA' ? 0 : 1))
          || (num(a.contenido) - num(b.contenido))
          || String(a.folio).localeCompare(String(b.folio)));
        for (const b0 of cands) {
          if (exc <= 0) break;
          const b = actual(b0.folio), tiene = num(b.contenido), baja = Math.min(exc, tiene);
          if (!(baja > 0)) continue;
          const quedan = tiene - baja;
          mod(b, { contenido: quedan, estado: quedan > 0 ? 'ABIERTA' : 'VACIA' }, { qty: baja, quedan, contenido: quedan, ref: o.ref || '', ...(o.motivo ? { motivo: String(o.motivo).slice(0, 140) } : {}) });
          tocados.push({ folio: b.folio, baja, quedan });
          exc -= baja;
          if (Array.isArray(b.hijos) && b.hijos.length) {
            const hijosAct = b.hijos.map(actual).filter(h => h && !anulado(h) && !['VACIA', 'ENTREGADA'].includes(h.estado) && num(h.contenido) > 0);
            let excH = hijosAct.reduce((s, h) => s + num(h.contenido), 0) - quedan;
            if (excH > 0) {
              hijosAct.sort((a, c) => ((a.estado === 'ABIERTA' ? 0 : 1) - (c.estado === 'ABIERTA' ? 0 : 1)) || (num(a.contenido) - num(c.contenido)) || String(a.folio).localeCompare(String(c.folio)));
              for (const h0 of hijosAct) {
                if (excH <= 0) break;
                const h = actual(h0.folio), th = num(h.contenido), bh = Math.min(excH, th);
                if (!(bh > 0)) continue;
                const qh = th - bh;
                mod(h, { contenido: qh, estado: qh > 0 ? 'ABIERTA' : 'VACIA' }, { qty: bh, quedan: qh, contenido: qh, ref: o.ref || '', enCajaGrande: b.folio });
                excH -= bh;
                if (Array.isArray(h.hijos) && h.hijos.length) {
                  const uAct = h.hijos.map(actual).filter(u => u && esUnidad(u) && !anulado(u) && !['VACIA', 'ENTREGADA'].includes(u.estado) && num(u.contenido) > 0);
                  let excU = uAct.length - qh;
                  for (const u0 of uAct) {
                    if (excU <= 0) break;
                    mod(actual(u0.folio), { contenido: 0, estado: 'ENTREGADA' }, { qty: 1, quedan: 0, contenido: 0, ref: o.ref || '', enCajaGrande: h.folio });
                    excU--;
                  }
                }
              }
            }
          }
        }
      });
      cambios.forEach((x, fo) => tx.set(rf(fo), x, { merge: true }));
      if (cambios.size) invalidarCacheBultos();
      return tocados;
    };
  }
  /** v21.243 / v21.348: salida desde una caja pistoleada; propaga recursivamente hacia ancestros (Subcaja -> Master) y descendientes. */
  async function sacar(folio, qty, refDoc, cajasChicas) {
    const b = await leer(folio); if (!b) throw new Error(folio + ' no existe.'); if (esTag(b)) throw new Error(avisoTag(folio)); if (esUnidad(b)) throw new Error(`${folio} es una unidad etiquetada, no una caja.`); if (anulado(b)) throw new Error(folio + ' fue anulada y no tiene stock activo.'); const q = Math.max(0, Math.floor(num(qty))); if (!q) return b;
    const baja = (x, n) => { const r = Math.max(0, num(x.contenido) - n); return { contenido: r, estado: r > 0 ? 'ABIERTA' : 'VACIA' }; };
    await guardar(b, (x) => baja(x, q), 'SALIDA', { qty: q, ref: refDoc || '' });
    // Propagación recursiva hacia arriba (Subcaja -> Master -> ...)
    const visAnc = new Set([folio]);
    let curP = b.padre;
    while (curP && !visAnc.has(curP)) {
      visAnc.add(curP);
      const pa = await leer(curP);
      if (!pa) break;
      await guardar(pa, (x) => baja(x, q), 'SALIDA', { qty: q, ref: refDoc || '', porInterior: folio });
      curP = pa.padre;
    }
    if (!b.padre && Array.isArray(b.hijos) && num(cajasChicas) > 0) { let k = 0; for (const h of b.hijos) { if (k >= num(cajasChicas)) break; const hb = await leer(h); if (hb && hb.estado !== 'VACIA') { await guardar(hb, { contenido: 0, estado: 'VACIA' }, 'SALIDA', { qty: num(hb.contenido), ref: refDoc || '', enCajaGrande: folio }); k++; } } }
    return b;
  }
  // ---------------- sacar unidades de una caja (v21.281) ----------------
  /* Decisión del usuario (04-12): sacar unidades de una caja y etiquetarlas NO mueve stock (no se escribe en Insumos ni en
     Historial_Movimientos): solo baja el conteo interno de la caja. Cada unidad queda SIEMPRE como etiqueta UNI (trazabilidad);
     imprimirla es opcional. Cada evento de la caja (ABIERTA, SACA, QUEDAN, VACIA, CERRADA) queda en su historial y, en la misma
     transacción, en Contadores/evbulto-<id> (tipo 'evento-bulto', delta 0) para que la «Vida del producto» lo lea por producto. */
  const MAX_SACA = 300;
  const nuevoId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const limpiaId = (x) => String(x || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || nuevoId();
  const esControlado = (x) => !!x && x.controlado != null && x.controlado !== false && String(x.controlado).trim() !== '';
  const rolActual = () => String((document.body && document.body.dataset && document.body.dataset.userRole) || '').toLowerCase().trim();
  const esAdmin = () => ['admin', 'superadmin', 'administrador', 'global'].includes(rolActual());
  /** ¿Venció? vence 'AAAA-MM-DD' o 'AAAA-MM' (vence el último día del mes). Sin fecha: no. */
  function vencida(vence, hoy) {
    const s = String(vence || ''), h = hoy || hoyISO(); let lim = '';
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) lim = s.slice(0, 10);
    else if (/^\d{4}-\d{2}$/.test(s)) { const a = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)); lim = s + '-' + String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0'); }
    else return false;
    return lim < h;
  }
  /** Motivo por el que NO se pueden sacar n unidades de la caja b ('' = se puede). ins = el insumo (para controlado y cuarentena). */
  function rechazoSacar(b, n, ins, hoy) {
    if (!b) return 'La caja no existe en el sistema.';
    if (anulado(b)) return mensajeAnulado(b);
    if (esTag(b)) return avisoTag(b.folio);
    if (esUnidad(b)) return `${b.folio} es una unidad: ya está fuera de su caja.`;
    if (esControlado(b) || esControlado(ins)) return 'Medicamento controlado: no puede quedar como unidades sueltas.';
    if (ins && ins.status === 'CUARENTENA') return 'El producto está en CUARENTENA: no se sacan unidades.';
    if (b.estado === 'VACIA' || num(b.contenido) <= 0) return `${b.folio} figura vacía.`;
    if (vencida(b.vence, hoy)) return `${b.folio} está vencida (${fechaCL(b.vence)}): no se sacan unidades.`;
    /* revisión B.A./Amy: de una caja grande con interiores se saca pistoleando la interior; en tránsito las UNI quedarían trabadas */
    if (Array.isArray(b.hijos) && b.hijos.length) return `${b.folio} trae cajas interiores: pistolea la caja interior de la que sacas.`;
    if (b.bodega === 'En tránsito') return `${b.folio} va en tránsito: recíbela en su bodega antes de sacar unidades.`;
    const q = Math.floor(num(n));
    if (!(q >= 1)) return 'Indica cuántas unidades sacas (1 o más).';
    if (q > num(b.contenido)) return `La caja tiene ${num(b.contenido)} u.: no puedes sacar ${q}.`;
    if (q > MAX_SACA) return `Son más de ${MAX_SACA} unidades de una vez: sácalas en partes.`;
    return '';
  }
  /** Hasta cuánto puede volver a tener la caja: inicial − unidades ya etiquetadas (esas están fuera). */
  const topeCaja = (b) => Math.max(0, num(b && b.inicial != null ? b.inicial : b && b.porCaja) - num(b && b.unidadesEmitidas));
  /** «Abierta el … por …»: del campo nuevo o, en cajas anteriores, de su historial. */
  function abiertaInfo(b) {
    if (!b || b.estado === 'CERRADA') return null;
    if (b.abiertaEn) return { en: b.abiertaEn, por: b.abiertaPor || '' };
    const h = (b.historial || []).find(x => ['ABIERTA', 'QUEDAN', 'SACA', 'SALIDA', 'VACIA'].includes(x.accion));
    return h ? { en: h.en, por: h.por || '' } : null;
  }
  /** Fila del historial de la caja (todo lo que la «Vida del producto» necesita ver). */
  function filaEvento(b, accion, d, por, en) {
    return { accion, qty: num(d.qty), quedan: num(d.quedan), contenido: num(d.quedan), por, en, insumoId: b.insumoId || '', lote: b.lote || 'S/L', bodega: b.bodega || '', unis: d.unis || [], ...(d.motivo ? { motivo: String(d.motivo).slice(0, 200) } : {}), ...(d.porInterior ? { porInterior: d.porInterior } : {}) };
  }
  /** Documento Contadores/evbulto-<id>: el mismo evento, consultable por producto (evInsumo / evNombre) sin leer todas las cajas. delta 0: no mueve stock. */
  function docEvento(b, fila) {
    return { tipo: 'evento-bulto', evInsumo: b.insumoId || '', evNombre: b.nombre || '', insumoId: b.insumoId || '', nombre: b.nombre || '', lote: fila.lote, vence: b.vence || '', bodega: fila.bodega, folio: b.folio, accion: fila.accion, qty: fila.qty, quedan: fila.quedan, unis: fila.unis, por: fila.por, en: fila.en, delta: 0, ...(fila.motivo ? { motivo: fila.motivo } : {}) };
  }
  /** Documento de una etiqueta de unidad. k = correlativo de la unidad dentro de su caja. */
  function armarUnidad(b, folio, k, por, ahora) {
    const bod = bodegaActualDe(b), ub = ubicacionActualDe(b), sar = codigoSARValido(b.codigoSAR);
    return { tipo: 'bulto', nivel: 'unidad', folio, padre: b.folio, padreN: num(b.n), padreDe: num(b.de), insumoId: b.insumoId || '', codigoSAR: sar, codigoMP: b.codigoMP || '', nombre: b.nombre || '', lote: b.lote || 'S/L', vence: b.vence || '', ...(b.elaboracion ? { elaboracion: b.elaboracion } : {}), oc: b.oc || '', rec: b.rec || '', proveedor: b.proveedor || '', fechaRecepcion: b.fechaRecepcion || '', bodega: bod, bodegaActual: bod, ubicacionActual: ub, contenido: 1, inicial: 1, porCaja: 1, estado: 'ETIQUETADA', impresa: false, impresiones: 0, n: k, de: num(b.inicial != null ? b.inicial : b.porCaja), creadaPor: por, creadoPor: por, en: ahora, creadoEn: ahora, historial: [{ accion: 'CREADO', por, en: ahora, desde: b.folio }] };
  }
  async function leerInsumo(id) { if (!id) return null; const f = fs(), s = await f.getDoc(f.doc(f.collection(db(), 'Insumos'), id)); return s.exists() ? s.data() : null; }
  /** v21.281: lee lo pistoleado: con 10 dígitos prueba BUL y después UNI. → {folio, b} (b null si no existe). */
  async function leerLeido(leido) {
    const pos = foliosPosibles(leido);
    for (const fo of pos) { const b = await leer(fo); if (b) return { folio: fo, b }; }
    return { folio: pos[0] || '', b: null };
  }
  /** Saca n unidades de la caja (una transacción): baja su contenido (y el de su caja grande si es interior), crea n etiquetas UNI
   *  y deja el evento en el historial y en Contadores/evbulto-<idSaca>. idSaca hace la operación idempotente (doble clic, reintento). */
  async function sacarUnidades(folio, n, opc) {
    const o = opc || {}, f = fs(), D = db(), q = Math.floor(num(n)), idSaca = limpiaId(o.idSaca);
    const rS = f.doc(f.collection(D, 'Contadores'), 'saca-' + idSaca), rE = f.doc(f.collection(D, 'Contadores'), 'evbulto-' + idSaca), rA = f.doc(f.collection(D, 'Contadores'), 'evbulto-' + idSaca + '-abre');
    const repetido = async (d) => ({ ...d, repetido: true, unis: (await Promise.all((d.folios || []).map(leer))).filter(Boolean) });
    const prev = await f.getDoc(rS); if (prev.exists()) return repetido(prev.data());
    /* se valida antes de reservar folios (un rechazo no gasta números) */
    const b0 = await leer(folio), m0 = rechazoSacar(b0, q, b0 && b0.insumoId ? await leerInsumo(b0.insumoId) : null); if (m0) throw new Error(m0);
    if (window.SAR_Cola && window.SAR_Cola.hayConexion && !(await window.SAR_Cola.hayConexion())) throw new Error('Sacar unidades necesita internet (para no gastar folios sin conexión).');
    const { anio, ini } = await reservarFolios(q), folios = Array.from({ length: q }, (_, k) => `UNI-${anio}-${String(ini + k).padStart(6, '0')}`);
    const r = await f.runTransaction(D, async (tx) => {
      const sS = await tx.get(rS); if (sS.exists()) return { ...sS.data(), repetido: true };
      const sB = await tx.get(ref(folio)), b = sB.exists() ? { ...sB.data() } : null;
      let ins = null; if (b && b.insumoId) { const sI = await tx.get(f.doc(f.collection(D, 'Insumos'), b.insumoId)); ins = sI.exists() ? sI.data() : null; }
      const mal = rechazoSacar(b, q, ins); if (mal) throw new Error(mal);
      const ancestros = [];
      const visAnc = new Set([folio]);
      let curP = b && b.padre;
      while (curP && !visAnc.has(curP)) {
        visAnc.add(curP);
        const sP = await tx.get(ref(curP));
        if (!sP.exists()) break;
        const paDoc = { ...sP.data(), folio: curP };
        ancestros.push(paDoc);
        curP = paDoc.padre;
      }
      const ahora = new Date().toISOString(), por = usuario(), tenia = num(b.contenido), quedan = tenia - q, emit = num(b.unidadesEmitidas);
      const filas = [];
      if (b.estado === 'CERRADA') filas.push(filaEvento(b, 'ABIERTA', { qty: 0, quedan: tenia }, por, ahora));
      filas.push(filaEvento(b, 'SACA', { qty: q, quedan, unis: folios, motivo: o.motivo }, por, ahora));
      tx.set(ref(folio), { contenido: quedan, estado: quedan > 0 ? 'ABIERTA' : 'VACIA', ...(b.abiertaEn && b.estado !== 'CERRADA' ? {} : { abiertaEn: ahora, abiertaPor: por }), unidadesEmitidas: emit + q, historial: (b.historial || []).concat(filas).slice(-40), actualizado: ahora }, { merge: true });
      ancestros.forEach(pa => { const rp = Math.max(0, num(pa.contenido) - q); tx.set(ref(pa.folio), { contenido: rp, estado: rp > 0 ? 'ABIERTA' : 'VACIA', ...(pa.abiertaEn && pa.estado !== 'CERRADA' ? {} : { abiertaEn: ahora, abiertaPor: por }), unidadesEmitidas: num(pa.unidadesEmitidas) + q, historial: (pa.historial || []).concat([filaEvento(pa, 'SACA', { qty: q, quedan: rp, unis: folios, porInterior: folio }, por, ahora)]).slice(-40), actualizado: ahora }, { merge: true }); });   /* sin evbulto propio: el evento ya está en la caja origen */
      const unis = folios.map((fo, k) => armarUnidad(b, fo, emit + k + 1, por, ahora)); unis.forEach(u => tx.set(ref(u.folio), u));
      if (filas.length > 1) tx.set(rA, docEvento(b, filas[0]));
      tx.set(rE, docEvento(b, filas[filas.length - 1]));
      const marca = { tipo: 'saca', folio, qty: q, quedan, folios, por, en: ahora, imprimir: !!o.imprimir, ...(o.motivo ? { motivo: String(o.motivo).slice(0, 200) } : {}) };
      tx.set(rS, marca);
      return { ...marca, unis };
    });
    if (r.repetido) return repetido(r);
    invalidarCacheBultos(); return r;
  }
  /** Evento simple sobre una caja (QUEDAN, VACIA, CERRADA) en una transacción: caja + historial + Contadores/evbulto-<id>.
   *  calc(b) → {cambios, qty, quedan, motivo} o lanza error. */
  async function eventoCaja(folio, accion, calc, id) {
    const f = fs(), D = db(), rE = f.doc(f.collection(D, 'Contadores'), 'evbulto-' + limpiaId(id));
    const r = await f.runTransaction(D, async (tx) => {
      const sE = await tx.get(rE); if (sE.exists()) return { ...sE.data(), repetido: true };
      const sB = await tx.get(ref(folio)); if (!sB.exists()) throw new Error(folio + ' no existe en el sistema.');
      const b = { ...sB.data() }; if (esTag(b)) throw new Error(avisoTag(folio)); if (esUnidad(b)) throw new Error(`${folio} es una unidad, no una caja.`);
      const c = calc(b), ahora = new Date().toISOString(), por = usuario(), fila = filaEvento(b, accion, c, por, ahora);
      const cambios = { ...c.cambios, ...(c.cambios.estado === 'ABIERTA' && !b.abiertaEn ? { abiertaEn: ahora, abiertaPor: por } : {}) };
      tx.set(ref(folio), { ...cambios, historial: (b.historial || []).concat([fila]).slice(-40), actualizado: ahora }, { merge: true });
      const ev = docEvento(b, fila); tx.set(rE, ev); return { ...ev, caja: { ...b, ...cambios } };
    });
    invalidarCacheBultos(); return r;
  }
  /** «Corregir lo que queda»: número y motivo obligatorio (QUEDAN). No puede superar inicial − unidades etiquetadas. */
  function corregirQueda(folio, n, motivo, id) {
    const q = Math.floor(num(n)), m = String(motivo || '').trim();
    if (m.length < 3) return Promise.reject(new Error('Escribe el motivo de la corrección.'));
    return eventoCaja(folio, q > 0 ? 'QUEDAN' : 'VACIA', (b) => { const t = topeCaja(b); if (q < 0 || q > t) throw new Error(`No puede quedar más de ${t} u.${num(b.unidadesEmitidas) ? ` (${num(b.unidadesEmitidas)} ya se sacaron con etiqueta)` : ''}.`); return { cambios: { contenido: q, estado: q > 0 ? 'ABIERTA' : 'VACIA' }, qty: q - num(b.contenido), quedan: q, motivo: m }; }, id);
  }
  function marcarVacia(folio, id) { return eventoCaja(folio, 'VACIA', (b) => ({ cambios: { contenido: 0, estado: 'VACIA' }, qty: -num(b.contenido), quedan: 0 }), id); }
  /** Encargado: «Volver a cerrada (llena)». Con unidades etiquetadas no queda CERRADA: vuelve a inicial − emitidas, ABIERTA. */
  function volverACerrada(folio, motivo, id) {
    return eventoCaja(folio, 'CERRADA', (b) => { const t = topeCaja(b), e = num(b.unidadesEmitidas) > 0; return { cambios: { contenido: t, estado: e ? (t > 0 ? 'ABIERTA' : 'VACIA') : 'CERRADA', ...(e ? {} : { abiertaEn: null, abiertaPor: null }) }, qty: t - num(b.contenido), quedan: t, motivo: (motivo ? String(motivo).trim() + ' · ' : '') + (e ? `restablecida a ${t} u. (${num(b.unidadesEmitidas)} etiquetadas fuera)` : 'vuelta a cerrada') }; }, id);
  }
  /** FEFO: las otras cajas del mismo producto (en TODAS las bodegas), por vencimiento; «mejores» = abiertas o que vencen antes. */
  const venceK = (v) => { const s = String(v || ''); return /^\d{4}-\d{2}$/.test(s) ? s + '-31' : (s.slice(0, 10) || '9999-12-31'); };
  function fefo(b, todas, hoy) {
    const mismo = (x) => (b.insumoId && x.insumoId === b.insumoId) || norm(x.nombre) === norm(b.nombre);
    const otras = (todas || []).filter(x => x && x.folio !== b.folio && x.folio !== b.padre && x.tipo === 'bulto' && !esUnidad(x) && !esTag(x) && x.nivel !== 'interior' && !['VACIA', 'ENTREGADA'].includes(x.estado) && num(x.contenido) > 0 && x.bodega !== 'En tránsito' && !vencida(x.vence, hoy) && mismo(x))
      .sort((a, c) => venceK(a.vence).localeCompare(venceK(c.vence)) || (a.estado === 'ABIERTA' ? -1 : 0) - (c.estado === 'ABIERTA' ? -1 : 0) || String(a.folio).localeCompare(String(c.folio)));
    const mejores = otras.filter(x => x.estado === 'ABIERTA' || venceK(x.vence) < venceK(b.vence));
    return { otras, mejores };
  }
  async function todasCajas() { if (cacheCajas && Date.now() - cacheEn < 60000) return cacheCajas; cacheCajas = await listar(0); cacheEn = Date.now(); return cacheCajas; }

  async function escanear(modo) {
    const conteo = modo === 'conteo', leidos = [], vistos = new Set(), cubiertos = new Set(), abiertosPadre = new Set(), grandesCerradas = new Set();
    const ov = ventana(conteo ? 'Contar por bultos (pistolear)' : 'Escanear bulto', `
      <div id="bu-cam" class="bu-cam"></div>
      <div class="bu-man"><input id="bu-in" class="si-in" placeholder="Pistola: escanea aquí · o escribe el folio y Enter" autocomplete="off" inputmode="numeric"><button type="button" class="btn btn-secondary" id="bu-ok">Buscar</button></div>
      <div id="bu-res"></div>${conteo ? '<div id="bu-sum"></div>' : ''}`);
    ov._fin = pararCamara;
    const res = ov.querySelector('#bu-res'), inp = ov.querySelector('#bu-in'); let ocupado = false, ultimo = '', tUlt = 0;
    const pintarSuma = async () => {
      if (!conteo) return; const el = ov.querySelector('#bu-sum'), r = resumirConteo(leidos); let ins = []; try { ins = await cargarInsumos(); } catch (e) { /* sin datos */ }
      const sistema = (x) => { const d = ins.filter(i => (x.insumoId && i.id === x.insumoId) || (norm(i.name) === norm(x.nombre) && (i.location || '') === x.bodega)); let q = 0; d.forEach(i => lotesDe(i).forEach(b => { if ((b.batch || 'S/L') === x.lote) q += num(b.quantity); })); return d.length ? q : null; };
      el.innerHTML = r.length ? `<h4 class="fp-sub">Contado: ${leidos.length} caja(s)</h4><div class="fp-tw"><table class="si-tb"><thead><tr><th>Producto</th><th>Lote</th><th>Cajas</th><th>Contado</th><th>Sistema</th></tr></thead><tbody>${r.map(x => { const s = sistema(x); return `<tr><td>${esc(x.nombre)}<small class="si-v"> ${esc(x.bodega)}</small></td><td>${esc(x.lote)}</td><td>${x.cajas}${x.abiertas ? ` (${x.abiertas} abierta${x.abiertas > 1 ? 's' : ''})` : ''}</td><td><b>${x.unidades}</b></td><td class="${s != null && s !== x.unidades ? 'si-poco' : ''}">${s == null ? '—' : s}</td></tr>`; }).join('')}</tbody></table></div><p class="si-v">«Sistema» incluye todo el lote en esa bodega, también lo que no tiene etiqueta.</p><div class="fp-facc"><button type="button" class="btn btn-primary" id="bu-guardar">Guardar conteo</button></div>` : '<p class="si-v">Escanea las cajas: las cerradas suman solas; en las abiertas te pregunto cuánto queda.</p>';
      const g = el.querySelector('#bu-guardar'); if (g) g.onclick = async () => { const f = fs(), id = 'conteo-bultos-' + new Date().toISOString().replace(/[:.]/g, '-'); try { await Promise.race([f.setDoc(f.doc(f.collection(db(), 'Contadores'), id), { tipo: 'conteo-bultos', por: usuario(), en: new Date().toISOString(), cajas: leidos.map(b => ({ folio: b.folio, contado: num(b.contado != null ? b.contado : b.contenido) })), resumen: r }), new Promise(x => setTimeout(x, 2500))]); if (window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: 'Conteo guardado', texto: `${leidos.length} caja(s)` }); } catch (e) { toast('No se guardó', e.message, 'error'); } };
    };
    const pedirQueda = (b, ok) => {
      res.innerHTML = fichaBulto(b) + `<div class="bu-queda"><b>Caja abierta: ¿cuántas unidades quedan?</b><div class="bu-man"><button type="button" class="si-pnav" data-d="-1">−</button><input id="bu-qq" type="number" min="0" max="${b.inicial || b.porCaja}" class="si-in si-cn" value="${b.contenido}" inputmode="numeric"><button type="button" class="si-pnav" data-d="1">+</button><button type="button" class="btn btn-primary" id="bu-qok">Listo</button><button type="button" class="btn btn-secondary" id="bu-vac">Está vacía</button></div></div>`;
      const qq = res.querySelector('#bu-qq'); qq.focus(); qq.select();
      res.querySelectorAll('[data-d]').forEach(x => x.onclick = () => { qq.value = Math.max(0, num(qq.value) + num(x.dataset.d)); });
      const fin = async (n) => { const q = Math.max(0, Math.floor(n)); await guardar(b, q === 0 ? { contenido: 0, estado: 'VACIA' } : { contenido: q, estado: 'ABIERTA' }, q === 0 ? 'VACIA' : 'QUEDAN'); if (b.padre) abrirPadre(b); ok(q); };
      /* v21.238: si la pistola escribió aquí un folio (o una cifra mayor que lo que cabe), no es la cantidad */
      const valida = () => { const raw = String(qq.value || '').trim(), n = num(raw); if (raw.replace(/\D/g, '').length >= 7 || n > num(b.inicial || b.porCaja || b.contenido)) { qq.value = b.contenido; toast('Cantidad', folioDe(raw) ? 'Eso parece una etiqueta: primero indica cuánto queda en esta caja.' : `No puede quedar más de ${num(b.inicial || b.porCaja)} u.`, 'warning'); return false; } return true; };
      res.querySelector('#bu-qok').onclick = () => { if (valida()) fin(num(qq.value)); }; qq.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (valida()) fin(num(qq.value)); } };
      res.querySelector('#bu-vac').onclick = () => fin(0);
    };
    /* ---- v21.281: «Escanear bulto»: sacar N (acción principal), corregir lo que queda, vacía, reimprimir y «Más acciones» (encargado) ---- */
    const releer = (folio) => { ultimo = ''; procesar(folio); };
    const pintarUnidad = (u) => {
      res.innerHTML = fichaUnidad(u) + `<p class="si-v">Una unidad etiquetada no tiene acciones de stock: sale con la solicitud o el acta que la entregue.</p><div class="fp-facc"><button type="button" class="btn btn-secondary" data-a="origen"><i class="ph-bold ph-package" aria-hidden="true"></i> Ver caja de origen</button><button type="button" class="btn btn-secondary" data-a="re"><i class="ph-bold ph-printer" aria-hidden="true"></i> Reimprimir</button></div>`;
      res.querySelector('[data-a="origen"]').onclick = () => { if (u.padre) releer(u.padre); };
      res.querySelector('[data-a="re"]').onclick = () => imprimir([u], undefined, { formato: '50x30' }).then(() => leer(u.folio)).then(x => { if (x) pintarUnidad(x); }).catch(e => toast('No se pudo', e.message, 'error'));
    };
    const pintarVer = async (b, hecho) => {
      const folio = b.folio, idSaca = nuevoId(), cerrada = b.estado === 'CERRADA', max = num(b.contenido), vacia = b.estado === 'VACIA' || max <= 0;
      let ins = null; try { ins = await leerInsumo(b.insumoId); } catch (e) { /* sin conexión: se valida de nuevo al sacar */ }
      const bloqueo = vacia ? '' : rechazoSacar(b, 1, ins);
      const aviso = hecho ? `<div class="bu-hecho" role="status"><i class="ph-bold ph-check-circle" aria-hidden="true"></i><span>Sacaste <b>${num(hecho.qty)} u.</b> de ${esc(folio)} · quedan <b>${num(hecho.quedan)} u.</b><br><small>${esc((hecho.folios || [])[0] || '')}${(hecho.folios || []).length > 1 ? ' a ' + esc(hecho.folios[hecho.folios.length - 1]) : ''}${hecho.impresas ? ' · etiquetas enviadas a imprimir' : ' · etiquetas creadas sin imprimir'}</small></span>${hecho.impresas ? '' : '<button type="button" class="btn btn-secondary btn-sm" data-a="imp-unis">Imprimir ahora</button>'}</div>` : '';
      res.innerHTML = aviso + fichaBulto(b)
        + (vacia ? '' : bloqueo ? `<p class="bu-bloq"><i class="ph-bold ph-prohibit" aria-hidden="true"></i> ${esc(bloqueo)}</p>`
          : `<div class="bu-saca"><label class="bu-saca-t" for="bu-sn">¿Cuántas sacas?</label>
            <div class="bu-man bu-saca-f"><button type="button" class="si-pnav" data-d="-1" aria-label="Una menos">−</button><input id="bu-sn" type="number" min="1" max="${max}" class="si-in si-cn" value="1" inputmode="numeric" aria-label="Unidades que sacas"><button type="button" class="si-pnav" data-d="1" aria-label="Una más">+</button>
            <button type="button" class="btn btn-primary" id="bu-sok"><i class="ph-bold ph-hand-grabbing" aria-hidden="true"></i> ${cerrada ? 'Abrir y sacar' : 'Sacar'} <span id="bu-snn">1</span></button></div>
            <label class="bu-chk"><input type="checkbox" id="bu-simp" checked> Imprimir etiquetas de unidad</label>
            <small class="si-v">No cambia el stock de la bodega: solo baja lo que queda en esta caja. Cada unidad queda con su etiqueta UNI.</small>
            ${Array.isArray(b.hijos) && b.hijos.length ? '<small class="bu-av">Esta caja trae cajas interiores: si sacas de una de ellas, pistolea esa caja interior.</small>' : ''}
            <div id="bu-fefo"></div></div>`)
        + `<div class="fp-facc bu-sec">${vacia ? '' : '<button type="button" class="btn btn-secondary" data-a="corr"><i class="ph-bold ph-pencil-simple" aria-hidden="true"></i> Corregir lo que queda</button><button type="button" class="btn btn-secondary" data-a="vacia">Está vacía</button>'}${!vacia && b.nivel !== 'interior' ? '<button type="button" class="btn btn-secondary" data-a="add-int">Agregar interiores</button>' : ''}<button type="button" class="btn btn-secondary" data-a="re"><i class="ph-bold ph-printer" aria-hidden="true"></i> Reimprimir etiqueta</button>${esAdmin() ? '<button type="button" class="btn btn-secondary" data-a="mas" aria-expanded="false">Más acciones <i class="ph-bold ph-caret-down" aria-hidden="true"></i></button>' : ''}</div>
          <div id="bu-mas" class="bu-mas" hidden></div><div id="bu-corr"></div>
          <details class="bu-otras"><summary>Otras cajas de este producto (todas las bodegas)</summary><div id="bu-otl"><p class="si-v">Cargando…</p></div></details>`;
      const $ = (s2) => res.querySelector(s2);
      /* otras cajas, por vencimiento (FEFO): siempre se muestran */
      const pintarOtras = (l) => { const el = $('#bu-otl'); if (!el) return; el.innerHTML = l.length ? `<ul class="bu-ol">${l.slice(0, 40).map(x => `<li><button type="button" class="bu-lnk" data-ir="${esc(x.folio)}">${esc(x.folio)}</button> <span>${esc(x.bodega || '—')} · ${x.vence ? 'vence ' + esc(fechaCL(x.vence)) : 'sin vencimiento'} · ${x.estado === 'ABIERTA' ? 'abierta, quedan' : 'cerrada,'} ${num(x.contenido)} u.</span></li>`).join('')}</ul>` : '<p class="si-v">No hay otras cajas con unidades de este producto.</p>'; el.querySelectorAll('[data-ir]').forEach(x => x.onclick = () => releer(x.dataset.ir)); };
      todasCajas().then(l => pintarOtras(fefo(b, l).otras)).catch(() => { const el = $('#bu-otl'); if (el) el.innerHTML = '<p class="si-v">No pude leer las otras cajas.</p>'; });
      const iu = $('[data-a="imp-unis"]'); if (iu) iu.onclick = async () => { iu.disabled = true; try { await pdf(hecho.unis); await marcarImpresas(hecho.unis, ''); iu.textContent = 'Enviadas'; } catch (e) { iu.disabled = false; toast('No se pudo imprimir', e.message || String(e), 'error'); } };
      const sn = $('#bu-sn'), sok = $('#bu-sok');
      if (sn) {
        const val = () => Math.floor(num(sn.value)), pinta = () => { const n2 = Math.min(max, Math.max(1, val() || 1)); $('#bu-snn').textContent = String(n2); };
        res.querySelectorAll('[data-d]').forEach(x => x.onclick = () => { sn.value = Math.min(max, Math.max(1, val() + num(x.dataset.d))); pinta(); });
        /* si la pistola escribió aquí un folio, es una lectura nueva (no una cantidad) */
        const esLectura = () => { const raw = String(sn.value || '').trim(); if (raw.replace(/\D/g, '').length >= 7) { sn.value = '1'; pinta(); releer(raw); return true; } return false; };
        /* la pistola escribe carácter a carácter: se espera a que termine (300 ms) y solo es lectura si es un folio */
        let tSn = 0; sn.oninput = () => { clearTimeout(tSn); tSn = setTimeout(() => { const raw = String(sn.value || '').trim(); if (raw.replace(/\D/g, '').length >= 7 && folioDe(raw)) esLectura(); else pinta(); }, 300); };
        const correr = async (motivo) => {
          const n2 = val(); if (esLectura()) return;
          if (!(n2 >= 1) || n2 > max) { toast('Cantidad', `Indica entre 1 y ${max} u.`, 'warning'); return; }
          const imp = !!($('#bu-simp') || {}).checked; sok.disabled = true;
          const P = window.SAR_Progreso, prog = P && P.iniciar ? P.iniciar(`Sacando ${n2} u. de ${folio}…`, ['Registrando las unidades…']) : null;
          try {
            const r = await sacarUnidades(folio, n2, { idSaca, imprimir: imp, motivo });
            let impresas = false;
            if (imp && r.unis && r.unis.length) { if (prog) prog.paso('Armando las etiquetas…'); try { await pdf(r.unis); await marcarImpresas(r.unis, ''); impresas = true; } catch (e) { toast('Etiquetas', 'Las unidades quedaron registradas, pero no se pudo imprimir: ' + (e.message || e), 'warning'); } }
            if (prog) prog.listo(`${num(r.qty)} u. sacadas · quedan ${num(r.quedan)}`);
            const b2 = await leer(folio); await pintarVer(b2 || b, { ...r, impresas });
          } catch (e) { if (prog) prog.error(); sok.disabled = false; toast('No se sacaron', e.message || String(e), 'error'); }
        };
        sok.onclick = async () => {
          const n2 = val(); if (esLectura()) return; if (!(n2 >= 1) || n2 > max) { toast('Cantidad', `Indica entre 1 y ${max} u.`, 'warning'); return; }
          if (!cerrada) return correr('');
          /* FEFO: antes de abrir una caja cerrada, ¿hay una abierta o que vence antes? (avisa, no bloquea) */
          let alt = { mejores: [] }; try { alt = fefo(b, await todasCajas()); } catch (e) { /* sin lista: se abre igual */ }
          if (!alt.mejores.length) return correr('');
          const fe = $('#bu-fefo'), m1 = alt.mejores[0];
          fe.innerHTML = `<div class="bu-fefo" role="alert"><b>Conviene sacar de ${esc(m1.folio)}</b> <small>(${esc(m1.bodega || '—')} · ${m1.vence ? 'vence ' + esc(fechaCL(m1.vence)) : 'sin vencimiento'} · ${m1.estado === 'ABIERTA' ? 'abierta, ' : ''}quedan ${num(m1.contenido)} u.)</small>
            <ul class="bu-ol">${alt.mejores.slice(0, 8).map(x => `<li><button type="button" class="bu-lnk" data-ir="${esc(x.folio)}">Usar ${esc(x.folio)}</button> <span>${esc(x.bodega || '—')} · ${x.vence ? 'vence ' + esc(fechaCL(x.vence)) : 'sin vencimiento'} · ${x.estado === 'ABIERTA' ? 'abierta' : 'cerrada'} · ${num(x.contenido)} u.</span></li>`).join('')}</ul>
            <label class="bu-l">Si igual abres esta caja, ¿por qué?<input id="bu-fmot" class="si-in" maxlength="140" placeholder="Ej.: la otra está en otra bodega"></label>
            <div class="fp-facc"><button type="button" class="btn btn-secondary" id="bu-figual">Abrir esta igual</button></div></div>`;
          fe.querySelectorAll('[data-ir]').forEach(x => x.onclick = () => releer(x.dataset.ir));
          $('#bu-figual').onclick = () => { const m = String($('#bu-fmot').value || '').trim(); if (m.length < 3) { toast('Motivo', 'Escribe por qué abres esta caja y no la que vence antes.', 'warning'); $('#bu-fmot').focus(); return; } correr('FEFO: ' + m); };
          $('#bu-fmot').focus();
        };
        sn.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); sok.click(); } };
        setTimeout(() => { try { sn.focus(); sn.select(); } catch (e) { /* sin foco */ } }, 50);
      }
      res.querySelectorAll('.bu-sec [data-a]').forEach(x => x.onclick = async () => {
        const a = x.dataset.a;
        if (a === 're') { imprimir([b], undefined, { formato: formatoSugeridoPara([b]) }).catch(e => toast('No se pudo', e.message, 'error')); return; }
        if (a === 'add-int') { modalModificarInteriores(b, () => releer(folio)); return; }
        if (a === 'vacia') { const P = window.SAR_Progreso; if (P && P.confirmar && !(await P.confirmar({ titulo: '¿La caja está vacía?', texto: `${esc(folio)} quedará en 0 u. No cambia el stock de la bodega.`, si: 'Sí, está vacía', no: 'Volver' }))) return;
          try { await marcarVacia(folio, nuevoId()); if (b.padre) abrirPadre(b); releer(folio); } catch (e) { toast('No se guardó', e.message || String(e), 'error'); } return; }
        if (a === 'corr') { const el = $('#bu-corr'), t = topeCaja(b), idC = nuevoId();
          el.innerHTML = `<div class="bu-queda"><b>Corregir lo que queda en la caja</b><small>Solo si el conteo de la caja está mal (no es para sacar unidades). Queda en el historial con el motivo.</small>
            <div class="bu-g3"><label class="bu-l">Quedan (u.)<input id="bu-cq" type="number" min="0" max="${t}" class="si-in" value="${max}" inputmode="numeric"></label><label class="bu-l">Motivo (obligatorio)<input id="bu-cm" class="si-in" maxlength="140" placeholder="Ej.: se contó de nuevo"></label></div>
            <div class="fp-facc"><button type="button" class="btn btn-secondary" id="bu-cx">Cancelar</button><button type="button" class="btn btn-primary" id="bu-cok">Guardar</button></div></div>`;
          el.querySelector('#bu-cx').onclick = () => { el.innerHTML = ''; };
          el.querySelector('#bu-cok').onclick = async (e) => { const raw = String(el.querySelector('#bu-cq').value || '').trim(); if (raw.replace(/\D/g, '').length >= 7) { releer(raw); return; }
            e.currentTarget.disabled = true; try { await corregirQueda(folio, num(raw), el.querySelector('#bu-cm').value, idC); if (b.padre) abrirPadre(b); releer(folio); } catch (er) { e.currentTarget.disabled = false; toast('No se guardó', er.message || String(er), 'error'); } };
          el.querySelector('#bu-cq').focus(); return; }
        if (a === 'mas') { const m = $('#bu-mas'), ab = m.hidden; m.hidden = !ab; x.setAttribute('aria-expanded', String(ab)); const t = topeCaja(b), em = num(b.unidadesEmitidas);
          m.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" id="bu-vcer"><i class="ph-bold ph-arrow-counter-clockwise" aria-hidden="true"></i> ${em ? `Restablecer a ${Number(t)} u.` : 'Volver a cerrada (llena)'}</button><button type="button" class="btn btn-outline btn-sm" id="bu-anul-one">Anular etiqueta</button><small class="si-v">${em ? `Hay ${Number(em)} unidad${em === 1 ? '' : 'es'} etiquetada${em === 1 ? '' : 's'} fuera de la caja: no puede quedar cerrada.` : 'Solo si se abrió por error y está completa. Anular etiqueta la inhabilita sin tocar el stock.'}</small>`;
          m.querySelector('#bu-vcer').onclick = async () => { const P = window.SAR_Progreso, idV = nuevoId();
            const mot = P && P.pedir ? await P.pedir({ titulo: em ? `¿Restablecer ${folio} a ${t} u.?` : `¿Volver ${folio} a cerrada?`, texto: `Quedará con <b>${t} u.</b>${em ? ' (abierta)' : ' y cerrada'}. No cambia el stock de la bodega. ¿Por qué?`, valor: 'Se abrió por error', si: em ? 'Restablecer' : 'Volver a cerrada', no: 'Cancelar' }) : 'Se abrió por error';
            if (mot == null) return; try { await volverACerrada(folio, mot, idV); releer(folio); } catch (e) { toast('No se guardó', e.message || String(e), 'error'); } };
          m.querySelector('#bu-anul-one').onclick = async () => { const P = window.SAR_Progreso;
            const mot = P && P.pedir ? await P.pedir({ titulo: `Anular etiqueta ${folio}`, texto: 'La etiqueta (y sus interiores, si tiene) quedará marcada como ANULADO y bloqueada para pistoleo. El stock en Existencias no cambia.', valor: 'Etiqueta mal generada', si: 'Anular etiqueta', no: 'Cancelar' }) : window.prompt('Motivo de anulación:', 'Etiqueta mal generada');
            if (mot == null) return; try { await anularBultos([folio], { motivo: mot }); toast('Etiqueta anulada', `${folio} fue marcada como ANULADO.`, 'info'); releer(folio); } catch (e) { toast('No se pudo anular', e.message || String(e), 'error'); } };
        }
      });
    };
    const procesar = async (txt) => {
      const folio0 = folioDe(txt); if (!folio0) { res.innerHTML = `<p class="cfg-mal">«${esc(String(txt).slice(0, 40))}» no es una etiqueta de bulto.${/^\d{8}$|^\d{12,14}$/.test(sinAIM(txt).replace(/\D/g, '')) ? ' Parece el código del proveedor: pistolea la etiqueta BUL de la caja.' : ''}</p>`; return; }
      if (ocupado || (folio0 === ultimo && Date.now() - tUlt < 2500)) return; ultimo = folio0; tUlt = Date.now(); ocupado = true;
      try {
        const { folio, b } = await leerLeido(txt); if (!b) { res.innerHTML = `<p class="cfg-mal">${esc(folio)} no existe en el sistema.</p>`; return; }
        if (esTag(b)) { res.innerHTML = `<p class="cfg-mal">${esc(avisoTag(folio))}</p>`; return; }   /* escanear y contar por bultos */
        if (anulado(b)) {
          res.innerHTML = `<p class="cfg-mal">${esc(mensajeAnulado(b))}${b.reemplazadoPor ? ` <button type="button" class="bu-lnk" data-ir-rep="${esc(b.reemplazadoPor)}">Abrir reemplazo (${esc(b.reemplazadoPor)})</button>` : ''}</p>`;
          const br = res.querySelector('[data-ir-rep]'); if (br) br.onclick = () => releer(br.dataset.irRep);
          return;
        }
        try { if (window.SAR_Sonidos) window.SAR_Sonidos.tocar('ok'); } catch (e) { /* sin sonido */ }
        if (navigator.vibrate) navigator.vibrate(60);
        if (!conteo) { if (esUnidad(b)) pintarUnidad(b); else await pintarVer(b); return; }
        if (esUnidad(b)) { res.innerHTML = `<p class="si-v">${esc(folio)} es una unidad (de ${esc(b.padre || 'otra caja')}): no suma. Cuenta su caja de origen.</p>`; return; }
        if (vistos.has(folio)) { res.innerHTML = `<p class="si-v">${esc(folio)} ya estaba contado${cubiertos.has(folio) ? ' (va dentro de su caja grande, que se contó cerrada)' : ''}: no se suma dos veces.</p>`; return; }
        if (b.estado === 'VACIA') { res.innerHTML = fichaBulto(b) + '<p class="si-v">Esta caja figura vacía: no suma. Si tiene producto, ábrela desde «Escanear bulto».</p>'; return; }
        /* v21.238: niveles. Caja grande cerrada = todo su contenido (sus interiores quedan contadas); si la caja grande está abierta,
           se pistolean sus cajas interiores y se pregunta solo por las unidades sueltas dentro de ella. Pistolear una interior marca abierta su caja grande. */
        if (b.nivel === 'interior' && (b.padre || b.abuelo)) {
          if ((b.padre && grandesCerradas.has(b.padre)) || (b.abuelo && grandesCerradas.has(b.abuelo))) { res.innerHTML = `<p class="si-v">${esc(folio)} va dentro de ${esc(b.padre || b.abuelo)}, que ya se contó cerrada: no se suma dos veces.</p>`; return; }
          if (b.padre) abiertosPadre.add(b.padre);
          if (b.abuelo) abiertosPadre.add(b.abuelo);
          abrirPadre(b);
        }
        const grande = Array.isArray(b.hijos) && b.hijos.length;
        if (grande && (b.estado === 'ABIERTA' || abiertosPadre.has(folio))) {
          res.innerHTML = fichaBulto(b) + `<div class="bu-queda"><b>Caja grande abierta: pistolea sus cajas interiores.</b> ¿Cuántas unidades <u>sueltas</u> (fuera de cajas interiores) hay dentro?<div class="bu-man"><input id="bu-sq" type="number" min="0" class="si-in si-cn" value="0" inputmode="numeric"><button type="button" class="btn btn-primary" id="bu-sok">Listo</button></div></div>`;
          const sq = res.querySelector('#bu-sq'); sq.focus(); sq.select();
          const fin = () => { const raw = String(sq.value || '').trim(), q = Math.max(0, Math.floor(num(raw)));
            /* si la pistola escribió aquí un folio (o una cifra imposible), no son sueltas: se toma como lectura */
            if (q > num(b.inicial != null ? b.inicial : b.contenido) || raw.replace(/\D/g, '').length >= 7) { sq.value = '0'; if (folioDe(raw)) { fin(); setTimeout(() => procesar(raw), 0); } else toast('Sueltas', 'Esa cifra es mayor que lo que cabe en la caja: revísala.', 'warning'); return; }
            b.contado = q; vistos.add(folio); leidos.push(b); if (b.estado === 'CERRADA') guardar(b, { estado: 'ABIERTA' }, 'ABIERTA').catch(() => {}); res.innerHTML = `<p class="cfg-ok">✔ ${esc(folio)}: caja grande abierta · ${q} u. sueltas. Sigue con sus cajas interiores.</p>`; pintarSuma(); inp.focus(); };
          res.querySelector('#bu-sok').onclick = fin; sq.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); fin(); } };
          return;
        }
        if (b.estado === 'ABIERTA') { pedirQueda(b, (q) => { b.contado = q; vistos.add(folio); leidos.push(b); res.innerHTML = `<p class="cfg-ok">✔ ${esc(folio)}: ${q} u. (abierta)</p>`; pintarSuma(); inp.focus(); }); return; }
        b.contado = b.contenido; vistos.add(folio); leidos.push(b); if (grande) { grandesCerradas.add(folio); b.hijos.forEach(h => { vistos.add(h); cubiertos.add(h); }); }
        res.innerHTML = `<p class="cfg-ok">✔ ${esc(folio)} · ${esc(b.nombre)}: ${b.contenido} u. (cerrada${grande ? `, con sus ${b.hijos.length} cajas interiores` : ''})</p>`; pintarSuma();
      } catch (e) { res.innerHTML = `<p class="cfg-mal">No se pudo leer: ${esc(e.message || e)}</p>`; }
      finally { ocupado = false; }
    };
    /* v21.242: la pistola puede terminar con Enter, Tab o nada; sin nada, se toma cuando ya hay un folio completo y deja de escribir */
    let tmIn = null; const tomar = () => { clearTimeout(tmIn); const t = inp.value; inp.value = ''; procesar(t); };
    inp.onkeydown = (e) => { if (e.key === 'Enter' || (e.key === 'Tab' && inp.value.trim())) { e.preventDefault(); tomar(); } };
    inp.oninput = () => { clearTimeout(tmIn); if (folioDe(inp.value)) tmIn = setTimeout(tomar, 300); };
    ov.querySelector('#bu-ok').onclick = () => { const t = inp.value; inp.value = ''; procesar(t); };
    pintarSuma(); const camE = camara(ov.querySelector('#bu-cam'), procesar); ov._fin = () => camE.then(l => { if (l) pararCamara(l); }); setTimeout(() => inp.focus(), 200);
    return ov;
  }

  // ---------------- pantalla «Bultos y etiquetas» ----------------
  // ---------------- registro de impresión (v21.223) ----------------
  /** Estado de impresión de una etiqueta: sin | impresa | reimpresa | editada | legado (creada antes de llevar el registro). */
  function estadoImp(b) {
    if (!b || b.impresiones == null) return b && b.editadoTrasImprimir ? 'editada' : 'legado';
    if (b.editadoTrasImprimir) return 'editada';
    const n = num(b.impresiones); return n <= 0 ? 'sin' : n === 1 ? 'impresa' : 'reimpresa';
  }
  const ETQ_IMP = { sin: 'Sin imprimir', impresa: 'Impresa', reimpresa: 'Reimpresa', editada: 'Editada · reimprimir', legado: 'Sin registro (anterior)' };
  const textoImp = (b) => { const e = estadoImp(b); return e === 'reimpresa' ? `Reimpresa ${num(b.impresiones) - 1} ${num(b.impresiones) - 1 === 1 ? 'vez' : 'veces'}` : ETQ_IMP[e]; };
  const esImpresa = (b) => !!(b && (b.etiqueta_impresa === true || num(b.impresiones) > 0));
  /** Puro (v21.282): estado de impresión por Caja Principal y sus interiores activos (filtra vacíos y anulados). */
  function resumenImpresionCaja(padre, interiores) {
    const ints = Array.isArray(interiores) ? interiores : [];
    const activos = ints.filter(h => h && !h.anulado && h.estado !== 'ANULADA' && h.estado !== 'VACIA' && num(h.contenido) > 0);
    const pendientes = activos.filter(h => !esImpresa(h));
    const padreImp = esImpresa(padre);
    let textoEstado = '';
    if (!ints.length) {
      textoEstado = padreImp ? 'Caja impresa' : 'Caja sin imprimir';
    } else if (padreImp && pendientes.length > 0) {
      textoEstado = `Caja impresa · ${pendientes.length} interior${pendientes.length === 1 ? '' : 'es'} pendiente${pendientes.length === 1 ? '' : 's'}`;
    } else if (!padreImp && pendientes.length > 0) {
      textoEstado = `Caja sin imprimir · ${pendientes.length} interior${pendientes.length === 1 ? '' : 'es'} pendiente${pendientes.length === 1 ? '' : 's'}`;
    } else if (!padreImp && pendientes.length === 0) {
      textoEstado = 'Caja sin imprimir · interiores impresos';
    } else {
      textoEstado = 'Caja e interiores impresos';
    }
    const clase = (padreImp && pendientes.length === 0) ? 'impresa' : (!padreImp && pendientes.length === activos.length ? 'sin' : 'faltan');
    return { padreImpreso: padreImp, totalInteriores: ints.length, interioresActivos: activos, interioresPendientes: pendientes, textoEstado, clase };
  }
  /** Estado de toda una orden: lo más urgente primero. */
  function estadoOC(bultos, faltan) {
    const e = (bultos || []).filter(b => !esUnidad(b)).map(estadoImp), hay = (k) => e.includes(k);
    if (num(faltan) > 0) return { k: 'faltan', t: bultos && bultos.length ? 'Faltan etiquetas' : 'Sin etiquetas' };
    if (!e.length) return { k: 'vacia', t: 'Sin etiquetas (anterior)' };
    if (hay('editada')) return { k: 'editada', t: 'Cambios por reimprimir' };
    if (hay('sin')) return { k: 'sin', t: e.every(x => x === 'sin') ? 'Sin imprimir' : 'Impresión parcial' };
    if (e.every(x => x === 'legado')) return { k: 'legado', t: 'Sin registro (anterior)' };
    if (hay('reimpresa')) return { k: 'reimpresa', t: 'Reimpresa' };
    return { k: 'impresa', t: 'Impresa' };
  }
  /** Lo recibido en las recepciones de la orden que aún no tiene etiqueta (por producto). */
  function faltantesOC(oc, bultos, desde) {
    /* se compara por producto + lote tal como llegaron (nombreOrig/loteOrig: editar la etiqueta no crea faltantes falsos) */
    const rec = new Map(), et = new Map(), k = (n, l) => norm(n) + '|' + norm(l || 'S/L');
    (oc.recepciones || []).filter(r => r && !r.anulada && r.ingresoAStock && (!desde || String(r.fecha || '').slice(0, 10) >= desde)).forEach(r => (r.detalle || []).forEach(d => {
      const nombre = d.insumoName || d.descripcion || '', key = k(nombre, d.lote), x = rec.get(key) || { nombre, descripcion: d.descripcion || '', total: 0, lote: d.lote || 'S/L', vence: '', recs: [], bodega: r.bodega || '', fecha: '' };
      x.total += num(d.cantidad); if (d.vence) x.vence = d.vence; if (r.recId && !x.recs.includes(r.recId)) x.recs.push(r.recId); x.fecha = String(r.fecha || '').slice(0, 10) || x.fecha; if (r.bodega) x.bodega = r.bodega; rec.set(key, x);
    }));
    (bultos || []).forEach(b => { const key = k(b.nombreOrig || b.nombre, b.loteOrig || b.lote); et.set(key, (et.get(key) || 0) + uds(b)); });
    /* 1.º lo recibido con lote se cubre con etiquetas de ese lote; 2.º lo recibido sin lote (S/L) con cualquier etiqueta sobrante del mismo producto */
    const sobra = new Map(), sl = norm('S/L'), prod = (key) => key.slice(0, key.lastIndexOf('|')), loteK = (key) => key.slice(key.lastIndexOf('|') + 1);
    const falta = new Map();
    rec.forEach((x, key) => { if (loteK(key) === sl) return; const c = Math.min(x.total, et.get(key) || 0); falta.set(key, x.total - c); et.set(key, (et.get(key) || 0) - c); });
    et.forEach((v, key) => { if (v > 0) sobra.set(prod(key), (sobra.get(prod(key)) || 0) + v); });
    rec.forEach((x, key) => { if (loteK(key) !== sl) return; const p = prod(key), c = Math.min(x.total, sobra.get(p) || 0); falta.set(key, x.total - c); sobra.set(p, (sobra.get(p) || 0) - c); });
    /* 4.324 (B.A.): 3.º lo que aún falta de lotes con nombre se cubre con lo etiquetado de más del mismo producto en esta OC
       (p. ej. «Agregar etiquetas» con otro lote): si no, aparece un faltante falso y luego etiquetas duplicadas */
    rec.forEach((x, key) => { if (loteK(key) === sl) return; const p = prod(key), fl = falta.get(key) || 0, c = Math.min(fl, sobra.get(p) || 0); if (c > 0) { falta.set(key, fl - c); sobra.set(p, (sobra.get(p) || 0) - c); } });
    return [...rec.entries()].map(([key, x]) => ({ ...x, falta: Math.max(0, falta.get(key) || 0) })).filter(x => x.falta > 0)
      .map(x => ({ nombre: x.nombre, codigoMP: ((oc.lineas || []).find(l => l.descripcion === x.descripcion) || {}).codigoMP || '', total: x.falta, lote: x.lote, vence: x.vence, bodega: x.bodega, proveedor: oc.proveedor || '', oc: oc.numeroOC || '', rec: x.recs.join(' + '), fechaRecepcion: x.fecha || hoyISO() }));
  }
  /** Anota que se imprimieron (1.ª vez = impresa; siguientes = reimpresa) y limpia la marca de «editada». */
  /** v21.238: al reimprimir se pide el motivo (queda en el historial de la etiqueta). '' = ninguna es reimpresión · null = cancelado. */
  async function motivoReimp(lista) {
    const re = (lista || []).filter(b => num(b.impresiones) >= 1); if (!re.length) return '';
    const P = window.SAR_Progreso; if (!(P && P.pedir)) return 'Reimpresión';
    const m = await P.pedir({ titulo: `¿Por qué se reimprime${re.length === 1 ? '' : 'n'}?`, texto: `${re.length} etiqueta${re.length === 1 ? ' ya fue impresa' : 's ya fueron impresas'} (${re.slice(0, 3).map(b => esc(b.folio)).join(', ')}${re.length > 3 ? '…' : ''}). Ej.: etiqueta dañada, se cayó, se corrigieron datos, cambio de caja.`, valor: re.some(b => b.editadoTrasImprimir) ? 'Se corrigieron datos' : 'Etiqueta dañada o perdida', si: 'Reimprimir', no: 'Cancelar' });
    return m == null ? null : String(m).trim().slice(0, 140);
  }
  async function marcarImpresas(lista, motivo) {
    const ahora = new Date().toISOString();
    const r = await Promise.all((lista || []).map(b => guardar(b, (x) => ({ impresiones: num(x.impresiones) + 1, ultimaImpresion: ahora, primeraImpresion: x.primeraImpresion || ahora, editadoTrasImprimir: false, ...(num(x.impresiones) >= 1 && motivo ? { ultimoMotivoReimpresion: motivo } : {}) }), num(b.impresiones) >= 1 ? 'REIMPRESO' : 'IMPRESO', num(b.impresiones) >= 1 && motivo ? { motivo } : null).then(() => true, () => false)));
    try { sessionStorage.removeItem('etq-pend'); } catch (e) { /* sin almacenamiento */ }
    const mal = r.filter(x => !x).length; if (mal) toast('Impresión no registrada', `${mal} etiqueta(s) se imprimieron pero no se pudo anotar la impresión (revisa la conexión o tu sesión).`, 'warning');
  }
  async function imprimir(lista, nombre, opc) { if (!lista || !lista.length) return null; const mot = await motivoReimp(lista); if (mot === null) return null; const r = await pdf(lista, nombre, opc); await marcarImpresas(lista, mot); return r; }
  /** Puro (v21.344): subtítulo claro para el bloque de interiores en modalSeleccionImpresion (diferencia 1 caja madre vs múltiples cajas madres). */
  function subtituloInterioresModal(opc) {
    const o = opc || {};
    const maestras = Array.isArray(o.maestras) ? o.maestras : [];
    const padre = o.padre || maestras[0] || null;
    const intsPuros = Array.isArray(o.intsPuros) ? o.intsPuros : [];
    const unisActivas = Array.isArray(o.unisActivas) ? o.unisActivas : [];
    const intsPend = Array.isArray(o.intsPend) ? o.intsPend : [];
    const intsActivos = Array.isArray(o.intsActivos) ? o.intsActivos : [...intsPuros, ...unisActivas];
    const usarSoloPend = Array.isArray(o.usarSoloPend) ? o.usarSoloPend : intsActivos;
    const soloUnidades = !maestras.length && !intsPuros.length && unisActivas.length > 0;
    if (!usarSoloPend.length) return 'Esta tanda no tiene etiquetas de subcaja/interior. Puedes generarlas usando «Editar desglose» arriba.';
    if (soloUnidades) return `${Number(unisActivas.length)} etiqueta${unisActivas.length === 1 ? '' : 's'} de unidad suelta${unisActivas.length === 1 ? '' : 's'}`;
    let refPadre = '';
    if (!unisActivas.length && intsPuros.length) {
      if (maestras.length > 1) {
        const f0 = (maestras[0] && maestras[0].folio) || '';
        const fN = (maestras[maestras.length - 1] && maestras[maestras.length - 1].folio) || '';
        refPadre = f0 && fN ? ` («cada interior vinculado a su caja madre (${esc(f0)} a ${esc(fN)})»)` : ' («cada interior vinculado a su caja madre»)';
      } else if (padre && padre.folio) {
        refPadre = ` («Va dentro de ${esc(padre.folio)}»)`;
      }
    }
    return `${intsPuros.length ? `${Number(intsPuros.length)} interior${intsPuros.length === 1 ? '' : 'es'}` : ''}${intsPuros.length && unisActivas.length ? ' + ' : ''}${unisActivas.length ? `${Number(unisActivas.length)} de unidad` : ''}${refPadre}${intsPend.length && intsPend.length < intsActivos.length ? ` · ${Number(intsPend.length)} sin imprimir` : ''}`;
  }

  /** v21.345: modal compacto para detectar y asignar las 2 Zebra USB (100×60 y 50×30 mm), alias, DPI, offsets y prueba física. */
  function modalConfigurarZebras(alGuardar) {
    const ZP = window.SAR_ZebraPrint;
    if (!ZP) { toast('Módulo Zebra no disponible', 'Recarga la página para habilitar Zebra Browser Print.', 'warning'); return null; }
    const ov = ventana('Configurar impresoras Zebra (USB)', `<div id="zb-cfg-host"><p class="si-v">Detectando impresoras en Zebra Browser Print (https://localhost:9101)…</p></div>`, { encima: true });
    const host = ov.querySelector('#zb-cfg-host');
    let impresoras = [];
    let estadoCon = null;

    const pintar = () => {
      const cfg = ZP.leerConfig();
      const opciones = (valSel) => {
        const uids = new Map();
        impresoras.forEach(p => { const u = String(p.uid || p.name || '').trim(); if (u) uids.set(u, p); });
        let html = '<option value="">— Sin asignar —</option>';
        uids.forEach((p, u) => {
          const al = ZP.aliasDe(u, cfg);
          const lbl = `${al ? al + ' · ' : ''}${u} (${String(p.connection || 'usb').toUpperCase()})`;
          html += `<option value="${esc(u)}"${valSel === u ? ' selected' : ''}>${esc(lbl)}</option>`;
        });
        if (valSel && !uids.has(valSel)) {
          const al = ZP.aliasDe(valSel, cfg);
          html += `<option value="${esc(valSel)}" selected>${esc((al ? al + ' · ' : '') + valSel + ' (no detectada ahora)')}</option>`;
        }
        return html;
      };
      const bannerEst = estadoCon && estadoCon.ok
        ? `<div class="zb-est zb-est--ok"><span><b>Conectado a Zebra Browser Print</b> · ${Number(impresoras.length)} impresora${impresoras.length === 1 ? '' : 's'} detectada${impresoras.length === 1 ? '' : 's'}.</span><button type="button" class="btn btn-secondary btn-sm" id="zb-redet">Volver a detectar</button></div>`
        : `<div class="zb-est zb-est--warn"><div><b>${esc((estadoCon && estadoCon.motivo) || 'Zebra Browser Print no detectado')}</b><small>${esc((estadoCon && estadoCon.ayuda) || 'Inicia Zebra Browser Print y acepta https://localhost:9101/available en este navegador.')}</small></div><button type="button" class="btn btn-secondary btn-sm" id="zb-redet">Reintentar</button></div>`;
      const u100 = cfg.impresora100x60;
      const u50 = cfg.impresora50x30;
      const al100 = u100 ? (ZP.aliasDe(u100, cfg) || 'Zebra Grande 100x60') : '';
      const al50 = u50 ? (ZP.aliasDe(u50, cfg) || 'Zebra Pequeña 50x30') : '';
      const off100 = cfg.offset100x60 || { x: 0, y: 0 };
      const off50 = cfg.offset50x30 || { x: 0, y: 0 };
      const cal100 = cfg.calidad100x60 || { oscuridad: 30, velocidad: 2 };
      const cal50 = cfg.calidad50x30 || { oscuridad: 30, velocidad: 2 };
      const vels = Array.isArray(ZP.VELOCIDADES_ZD230) ? ZP.VELOCIDADES_ZD230 : [
        { ips: 2, cms: '5,0', desc: 'Máxima nitidez' },
        { ips: 3, cms: '7,6', desc: 'Equilibrada' },
        { ips: 4, cms: '10,2', desc: 'Rápida' },
        { ips: 5, cms: '12,7', desc: 'Muy rápida' },
        { ips: 6, cms: '15,2', desc: 'Máxima' }
      ];
      const opcionesVel = (selIps) => vels.map(v => `<option value="${Number(v.ips)}"${Number(selIps) === Number(v.ips) ? ' selected' : ''}>${Number(v.ips)} ips (${esc(v.cms)} cm/s · ${esc(v.desc)})</option>`).join('');

      host.innerHTML = `<div class="zb-cfg-box">
        ${bannerEst}<!-- guardian-ok: bannerEst escapa todos los campos con esc() y Number() -->
        <div class="zb-cfg-sec">
          <div class="zb-cfg-card">
            <div class="zb-cfg-row">
              <label class="bu-l">Zebra Grande (100 × 60 mm)
                <select id="zb-sel-100" class="si-in">${opciones(u100)}<!-- guardian-ok: opciones escapa todo con esc() --></select>
              </label>
              <label class="bu-l">Alias identificador
                <input type="text" id="zb-al-100" class="si-in" maxlength="36" placeholder="Ej.: Zebra Grande 100x60" value="${esc(al100)}" autocomplete="off">
              </label>
              <button type="button" class="btn btn-secondary btn-sm zb-btn-test" id="zb-test-100"${u100 ? '' : ' disabled'}>Imprimir prueba / ID</button>
            </div>
            <div class="zb-cfg-off">
              <label class="bu-l">Ajuste X 100×60 (mm)<input type="number" id="zb-offx-100" class="si-in" min="-5" max="5" step="0.5" value="${Number(off100.x || 0)}"></label>
              <label class="bu-l">Ajuste Y 100×60 (mm)<input type="number" id="zb-offy-100" class="si-in" min="-5" max="5" step="0.5" value="${Number(off100.y || 0)}"></label>
              <small class="zb-cfg-off-hint">Solo aplica a esta impresora 100×60 (-5 a +5 mm, paso 0.5).</small>
            </div>
            <div class="zb-cfg-qual">
              <label class="bu-l">Oscuridad (0–30)<input type="number" id="zb-osc-100" class="si-in" min="0" max="30" step="1" value="${Number(cal100.oscuridad)}"></label>
              <label class="bu-l">Velocidad de impresión
                <select id="zb-vel-100" class="si-in">${opcionesVel(cal100.velocidad)}<!-- guardian-ok: opcionesVel escapa con Number()/esc() --></select>
              </label>
              <small class="zb-cfg-off-hint">30 y 2 ips (5,0 cm/s) entregan el negro más intenso y nítido.</small>
            </div>
          </div>
          <div class="zb-cfg-card">
            <div class="zb-cfg-row">
              <label class="bu-l">Zebra Pequeña (50 × 30 mm)
                <select id="zb-sel-50" class="si-in">${opciones(u50)}<!-- guardian-ok: opciones escapa todo con esc() --></select>
              </label>
              <label class="bu-l">Alias identificador
                <input type="text" id="zb-al-50" class="si-in" maxlength="36" placeholder="Ej.: Zebra Pequeña 50x30" value="${esc(al50)}" autocomplete="off">
              </label>
              <button type="button" class="btn btn-secondary btn-sm zb-btn-test" id="zb-test-50"${u50 ? '' : ' disabled'}>Imprimir prueba / ID</button>
            </div>
            <div class="zb-cfg-off">
              <label class="bu-l">Ajuste X 50×30 (mm)<input type="number" id="zb-offx-50" class="si-in" min="-5" max="5" step="0.5" value="${Number(off50.x || 0)}"></label>
              <label class="bu-l">Ajuste Y 50×30 (mm)<input type="number" id="zb-offy-50" class="si-in" min="-5" max="5" step="0.5" value="${Number(off50.y || 0)}"></label>
              <small class="zb-cfg-off-hint">Solo aplica a esta impresora 50×30 (+X mueve a la derecha, sin afectar la 100×60).</small>
            </div>
            <div class="zb-cfg-qual">
              <label class="bu-l">Oscuridad (0–30)<input type="number" id="zb-osc-50" class="si-in" min="0" max="30" step="1" value="${Number(cal50.oscuridad)}"></label>
              <label class="bu-l">Velocidad de impresión
                <select id="zb-vel-50" class="si-in">${opcionesVel(cal50.velocidad)}<!-- guardian-ok: opcionesVel escapa con Number()/esc() --></select>
              </label>
              <small class="zb-cfg-off-hint">Si el código de barras 50×30 se engrosa al escanear, baja oscuridad a 26–28.</small>
            </div>
          </div>
        </div>
        <div class="zb-cfg-cal">
          <label class="bu-l">Resolución
            <select id="zb-dpi" class="si-in">
              <option value="203"${cfg.dpi === 203 ? ' selected' : ''}>203 dpi (ZD230)</option>
              <option value="300"${cfg.dpi === 300 ? ' selected' : ''}>300 dpi</option>
            </select>
          </label>
        </div>
        <p class="si-v" style="margin:6px 0 0;">Estas preferencias se guardan solo en este computador. Cada impresora mantiene su propia calibración X/Y, oscuridad y velocidad, y en tandas mixtas Visor envía ambas en paralelo.</p>
        <div class="fp-facc" style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
          <button type="button" class="btn btn-secondary" id="zb-cerrar">Cerrar</button>
          <button type="button" class="btn btn-primary" id="zb-guardar">Guardar configuración</button>
        </div>
      </div>`;

      const leerForm = () => {
        const s100 = (host.querySelector('#zb-sel-100') || {}).value || '';
        const s50 = (host.querySelector('#zb-sel-50') || {}).value || '';
        const a100 = String((host.querySelector('#zb-al-100') || {}).value || '').trim();
        const a50 = String((host.querySelector('#zb-al-50') || {}).value || '').trim();
        const aliasMap = { ...(ZP.leerConfig().aliasPorUid || {}) };
        if (s100 && a100) aliasMap[s100] = a100;
        if (s50 && a50) aliasMap[s50] = a50;
        const nVal = (sel, def) => {
          const el = host.querySelector(sel);
          if (!el || el.value === '') return def;
          const v = Number(el.value);
          return Number.isFinite(v) ? v : def;
        };
        return {
          impresora100x60: s100,
          impresora50x30: s50,
          aliasPorUid: aliasMap,
          dpi: Number((host.querySelector('#zb-dpi') || {}).value || 203),
          offset100x60: {
            x: nVal('#zb-offx-100', 0),
            y: nVal('#zb-offy-100', 0)
          },
          offset50x30: {
            x: nVal('#zb-offx-50', 0),
            y: nVal('#zb-offy-50', 0)
          },
          calidad100x60: {
            oscuridad: nVal('#zb-osc-100', 30),
            velocidad: nVal('#zb-vel-100', 2)
          },
          calidad50x30: {
            oscuridad: nVal('#zb-osc-50', 30),
            velocidad: nVal('#zb-vel-50', 2)
          }
        };
      };

      const syncBtnsTest = () => {
        const s100 = (host.querySelector('#zb-sel-100') || {}).value || '';
        const s50 = (host.querySelector('#zb-sel-50') || {}).value || '';
        const b100 = host.querySelector('#zb-test-100'), b50 = host.querySelector('#zb-test-50');
        if (b100) b100.disabled = !s100;
        if (b50) b50.disabled = !s50;
        const i100 = host.querySelector('#zb-al-100'), i50 = host.querySelector('#zb-al-50');
        if (s100 && i100 && !i100.value.trim()) i100.value = ZP.aliasDe(s100) || 'Zebra Grande 100x60';
        if (s50 && i50 && !i50.value.trim()) i50.value = ZP.aliasDe(s50) || 'Zebra Pequeña 50x30';
      };
      const elS100 = host.querySelector('#zb-sel-100'), elS50 = host.querySelector('#zb-sel-50');
      if (elS100) elS100.onchange = syncBtnsTest;
      if (elS50) elS50.onchange = syncBtnsTest;

      const correrPrueba = async (btn, fmt) => {
        const datos = leerForm();
        const uid = fmt === '50x30' ? datos.impresora50x30 : datos.impresora100x60;
        if (!uid) return;
        const cfgGuardada = ZP.guardarConfig(datos);
        btn.disabled = true;
        try {
          await ZP.imprimirPrueba(uid, fmt, { config: cfgGuardada });
          toast('Prueba enviada', `Etiqueta de identificación (${fmt} mm) enviada a ${ZP.etiquetaVisualImpresora(uid, cfgGuardada)}.`, 'success');
        } catch (e) {
          toast('No se pudo imprimir prueba', (e && e.message) || String(e), 'error');
        } finally {
          btn.disabled = false;
        }
      };
      const bt100 = host.querySelector('#zb-test-100'), bt50 = host.querySelector('#zb-test-50');
      if (bt100) bt100.onclick = () => correrPrueba(bt100, '100x60');
      if (bt50) bt50.onclick = () => correrPrueba(bt50, '50x30');

      const btnRedet = host.querySelector('#zb-redet');
      if (btnRedet) btnRedet.onclick = async () => {
        btnRedet.disabled = true;
        await detectar();
      };
      host.querySelector('#zb-cerrar').onclick = () => ov.cerrar();
      host.querySelector('#zb-guardar').onclick = () => {
        const saved = ZP.guardarConfig(leerForm());
        toast('Configuración guardada', 'Preferencias de impresoras Zebra guardadas en este equipo.', 'success');
        ov.cerrar();
        if (typeof alGuardar === 'function') alGuardar(saved, impresoras, estadoCon);
      };
    };

    const detectar = async () => {
      estadoCon = await ZP.listarImpresoras();
      impresoras = (estadoCon && estadoCon.impresoras) || [];
      pintar();
    };
    detectar();
    return ov;
  }

  /** Panel/modal compacto de selección de impresión tras guardar o desde Bultos y etiquetas (v21.282 + v21.345).
   *  Incluye previsualización visual en vivo (con QR en 100×60), envío directo ZPL a 2 Zebra USB y respaldo PDF.
   *  Marca etiqueta_impresa = true SOLO cuando el envío a Zebra o la generación del PDF resultó OK. */
  function modalSeleccionImpresion(opc) {
    const o = opc || {};
    let padre = o.padre || null;
    let maestras = Array.isArray(o.maestras) && o.maestras.length ? o.maestras.slice() : (padre ? [padre] : []);
    let intsTodos = Array.isArray(o.interiores) ? o.interiores.slice() : [];
    let unisTodos = Array.isArray(o.unidades) ? o.unidades.slice() : [];
    const derivarEstado = () => {
      padre = maestras[0] || padre || null;
      const intsPuros = intsTodos.filter(h => h && !anulado(h) && h.estado !== 'VACIA' && num(h.contenido) > 0);
      const unisActivas = unisTodos.filter(u => u && !anulado(u) && u.estado !== 'VACIA' && u.estado !== 'ENTREGADA');
      const intsPend = intsPuros.filter(h => !esImpresa(h));
      const unisPend = unisActivas.filter(u => !esImpresa(u));
      const intsUso = o.soloPendientes ? intsPend : intsPuros;
      const unisUso = o.soloPendientes ? unisPend : unisActivas;
      const intsActivos = [...intsPuros, ...unisActivas];
      const soloUnidades = !maestras.length && !intsPuros.length && unisActivas.length > 0;
      const refMeta = padre || maestras[0] || unisActivas[0] || intsPuros[0] || {};
      const padreImp = maestras.some(esImpresa);
      const totalUnidades = maestras.reduce((s, b) => s + num(b && b.contenido), 0);
      const tituloInt = `Etiquetas Interiores / Subcajas (${Number(intsUso.length)})`;
      const descInt = subtituloInterioresModal({ maestras, padre, intsPuros, unisActivas: [], intsPend, intsActivos: intsPuros, usarSoloPend: intsUso });
      const tituloUni = `Etiquetas de Unidad (${Number(unisUso.length)})`;
      const hayUniEnCaja = unisActivas.some(u => u && u.enCaja);
      const descUni = !unisUso.length
        ? 'Esta tanda no tiene etiquetas individuales de unidad. Activa el 3er nivel en «Editar desglose» si necesitas etiquetar cada unidad.'
        : (hayUniEnCaja
          ? `${Number(unisUso.length)} unidad${unisUso.length === 1 ? '' : 'es'} interna${unisUso.length === 1 ? '' : 's'} («Va dentro de» su subcaja)${unisPend.length && unisPend.length < unisActivas.length ? ` · ${Number(unisPend.length)} sin imprimir` : ''}`
          : `${Number(unisUso.length)} etiqueta${unisUso.length === 1 ? '' : 's'} de unidad suelta${unisUso.length === 1 ? '' : 's'}${unisPend.length && unisPend.length < unisActivas.length ? ` · ${Number(unisPend.length)} sin imprimir` : ''}`);
      return { intsPuros, unisActivas, intsActivos, intsPend, unisPend, intsUso, unisUso, soloUnidades, refMeta, padreImp, totalUnidades, tituloInt, descInt, tituloUni, descUni, hayUniEnCaja };
    };
    let st = derivarEstado();
    const chkPadreDef = maestras.length ? (o.preseleccionarPadre != null ? !!o.preseleccionarPadre : true) : false;
    const chkIntDef = st.intsUso.length ? (o.preseleccionarInteriores != null ? !!o.preseleccionarInteriores : false) : false;
    const chkUniDef = st.unisUso.length ? (o.preseleccionarUnidades != null ? !!o.preseleccionarUnidades : (st.soloUnidades || o.preseleccionarInteriores !== false)) : false;
    const ZP = window.SAR_ZebraPrint || null;
    const cfgInit = ZP ? ZP.leerConfig() : { modoSalida: 'pdf', impresora100x60: '', impresora50x30: '' };
    const fmtIntDef = formatoInteriorPorDefecto(o.formatoInterior || '100x60', cfgInit);
    const fmtUniDef = normalizarFormato(o.formatoUnidad || '50x30');
    const incBodDef = !!o.incluirBodega;
    let modoSalida = ZP ? cfgInit.modoSalida : 'pdf';
    let estadoZebra = { ok: false, comprobando: !!ZP, impresoras: [] };
    let prevGrupo = maestras.length ? 'maestra' : (st.intsUso.length ? 'interior' : 'unidad');
    let prevIdx = 0;
    let desgloseEditado = false;

    const uIntInicial = () => {
      if (st.intsPuros.length) return Math.max(1, Math.floor(num(st.intsPuros[0].contenido || st.intsPuros[0].porCaja || 1)));
      if (padre && num(padre.porSubcaja) > 0 && num(padre.subcajas) > 0) return Math.floor(num(padre.porSubcaja));
      return 0;
    };
    const metaSubHtml = () => `${maestras.length ? `Caja ${esc((padre && padre.folio) || (maestras[0] && maestras[0].folio) || '')}${maestras.length > 1 ? ` (${Number(maestras.length)} cajas maestras)` : ''}` : `${Number(st.unisActivas.length)} etiqueta(s) de unidad`} · Lote <b>${esc(st.refMeta.lote || 'S/L')}</b>${st.refMeta.vence ? ' · Vence ' + esc(fechaCL(st.refMeta.vence)) : ''}${maestras.length ? ` · <b>${num(st.totalUnidades)} u.</b>${maestras.length === 1 && padre && padre.estado === 'ABIERTA' ? ' (Caja abierta)' : ''}` : ''} · ${esc(st.refMeta.bodega || '')}`;
    const tabsHtml = () => `${maestras.length ? `<button type="button" class="bu-sel-prev__tab${prevGrupo === 'maestra' ? ' on' : ''}" data-pg="maestra">Caja Principal (${Number(maestras.length)})</button>` : ''}${st.intsUso.length ? `<button type="button" class="bu-sel-prev__tab${prevGrupo === 'interior' ? ' on' : ''}" data-pg="interior">Subcajas (${Number(st.intsUso.length)})</button>` : ''}${st.unisUso.length ? `<button type="button" class="bu-sel-prev__tab${prevGrupo === 'unidad' ? ' on' : ''}" data-pg="unidad">Unidades (${Number(st.unisUso.length)})</button>` : ''}`;

    return new Promise((resolve) => {
      const ov = ventana(o.titulo || 'Impresión de etiquetas generadas', `
        <div class="reg-print-box">
          <div class="reg-print-meta reg-print-meta-row">
            <div>
              <b>${esc(o.subtitulo || st.refMeta.nombre || '')}</b>
              <small id="bu-sel-meta-sub">${/* guardian-ok: metaSubHtml escapa con esc()/num()/Number() */ metaSubHtml()}</small>
            </div>
            ${maestras.length && o.permitirEditarDesglose !== false ? '<button type="button" class="btn btn-outline btn-sm" id="bu-btn-ed-desglose">Editar desglose</button>' : ''}
          </div>
          <div id="bu-ed-panel" class="bu-ed-panel" hidden>
            <div class="bu-ed-head">
              <strong>Editar desglose de empaque</strong>
              <span class="bu-ed-lock" id="bu-ed-lock">Total fijo: ${Number(st.totalUnidades)} u. (stock intacto)</span>
            </div>
            <div class="bu-ed-grid">
              <div class="emp-col">
                ${/* guardian-ok: htmlGuiaEmpaque genera SVG estático */ htmlGuiaEmpaque('cajas')}
                <label class="bu-l">Cantidad de cajas iguales<input id="bu-ed-cajas" type="number" min="1" step="1" class="si-in" value="${Number(maestras.length || 1)}" inputmode="numeric"></label>
                <small class="emp-ejemplo">${/* guardian-ok: texto estático */ ejemploGuiaEmpaque('cajas')}</small>
              </div>
              <div class="emp-col">
                ${/* guardian-ok: htmlGuiaEmpaque genera SVG estático */ htmlGuiaEmpaque('porCaja')}
                <label class="bu-l">Unidades por caja<input id="bu-ed-pc" type="number" min="1" step="1" class="si-in" value="${Number(maestras[0] ? num(maestras[0].contenido) : st.totalUnidades)}" inputmode="numeric"></label>
                <small class="emp-ejemplo">${/* guardian-ok: texto estático */ ejemploGuiaEmpaque('porCaja')}</small>
              </div>
              <div class="emp-col">
                ${/* guardian-ok: htmlGuiaEmpaque genera SVG estático */ htmlGuiaEmpaque('interior', { id: 'bu-ed-guia-int', valor: uIntInicial(), conUnidades: st.hayUniEnCaja })}
                <label class="bu-l">Unidades por etiqueta interior<input id="bu-ed-int" type="number" min="0" step="1" class="si-in" value="${Number(uIntInicial())}" inputmode="numeric"></label>
                <div class="emp-quick">
                  <button type="button" class="emp-quick-btn" id="bu-ed-q0">Solo caja (0)</button>
                  <button type="button" class="emp-quick-btn" id="bu-ed-q1">1 por unidad (1)</button>
                </div>
                <small class="emp-ejemplo">${/* guardian-ok: texto estático */ ejemploGuiaEmpaque('interior')}</small>
              </div>
            </div>
            ${/* guardian-ok: htmlTarjeta3erNivel escapa texto con esc() */ htmlTarjeta3erNivel({ idWrap: 'bu-ed-etq-u-w', idChk: 'bu-ed-etq-u', checked: st.hayUniEnCaja, oculto: true, unidades: st.totalUnidades })}
            <div id="bu-ed-res" class="bu-ed-res"></div>
            <div id="bu-ed-warn" class="emp-warn-eq" hidden></div>
            <div id="bu-ed-vol" class="emp-info-vol" hidden></div>
            <div class="bu-ed-acc">
              <button type="button" class="btn btn-secondary btn-sm" id="bu-ed-cancel">Cancelar</button>
              <button type="button" class="btn btn-primary btn-sm" id="bu-ed-aplicar">Aplicar nuevo desglose</button>
            </div>
          </div>
          <div class="bu-sel-prev" id="bu-sel-prev">
            <div class="bu-sel-prev__bar">
              <div class="bu-sel-prev__tabs" id="bu-sel-prev-tabs" role="tablist" aria-label="Tipo de etiqueta en vista previa">
                ${/* guardian-ok: tabsHtml usa Number() */ tabsHtml()}
              </div>
              <div class="bu-sel-prev__nav" id="bu-sel-prev-nav" hidden>
                <button type="button" class="btn btn-secondary btn-sm" id="bu-prev-ant" aria-label="Etiqueta anterior">&lt;</button>
                <span id="bu-prev-pos">1 / 1</span>
                <button type="button" class="btn btn-secondary btn-sm" id="bu-prev-sig" aria-label="Etiqueta siguiente">&gt;</button>
              </div>
            </div>
            <div id="bu-sel-prev-body"></div>
          </div>
          <div class="reg-print-opts">
            ${maestras.length ? `<label class="reg-print-opt">
              <input type="checkbox" id="bu-sel-padre"${chkPadreDef ? ' checked' : ''}>
              <span><b id="bu-sel-lbl-p">Etiqueta Caja Principal (${Number(maestras.length)})</b><small id="bu-sel-sub-p">${esc((padre && padre.folio) || (maestras[0] && maestras[0].folio) || '')}${maestras.length > 1 ? ' … ' + esc(maestras[maestras.length - 1].folio || '') : ` · ${num(padre && padre.contenido)} u.`}${st.padreImp ? ' · ya impresa (se reimprimirá)' : ' · pendiente de imprimir'}</small></span>
              <span id="bu-sel-fmt-m" class="bu-sel-fmt-fijo" data-fmt="100x60" title="La caja principal siempre se imprime en 100×60 mm">100×60 mm (Grande)</span>
            </label>` : ''}
            <label class="reg-print-opt${st.intsUso.length ? '' : ' reg-print-opt--dis'}" id="bu-sel-opt-i"${st.soloUnidades ? ' hidden' : ''}>
              <input type="checkbox" id="bu-sel-ints"${chkIntDef && st.intsUso.length ? ' checked' : ''}${st.intsUso.length ? '' : ' disabled'}>
              <span><b id="bu-sel-lbl-i">${st.tituloInt}</b><small id="bu-sel-sub-i">${st.descInt}</small></span><!-- guardian-ok: tituloInt y descInt usan Number() y esc() -->
              <select id="bu-sel-fmt-i" class="si-in bu-sel-fmt" aria-label="Formato etiquetas subcajas"${st.intsUso.length ? '' : ' disabled'}><option value="100x60"${fmtIntDef === '100x60' ? ' selected' : ''}>100×60 mm (Grande)</option><option value="50x30"${fmtIntDef === '50x30' ? ' selected' : ''}>50×30 mm (Pequeña)</option></select>
            </label>
            <label class="reg-print-opt${st.unisUso.length ? '' : ' reg-print-opt--dis'}" id="bu-sel-opt-u"${st.unisUso.length || maestras.length ? '' : ' hidden'}>
              <input type="checkbox" id="bu-sel-unis"${chkUniDef && st.unisUso.length ? ' checked' : ''}${st.unisUso.length ? '' : ' disabled'}>
              <span><b id="bu-sel-lbl-u">${st.tituloUni}</b><small id="bu-sel-sub-u">${st.descUni}</small></span><!-- guardian-ok: tituloUni y descUni usan Number() -->
              <select id="bu-sel-fmt-u" class="si-in bu-sel-fmt" aria-label="Formato etiquetas de unidad"${st.unisUso.length ? '' : ' disabled'}><option value="50x30"${fmtUniDef === '50x30' ? ' selected' : ''}>50×30 mm (Pequeña)</option><option value="100x60"${fmtUniDef === '100x60' ? ' selected' : ''}>100×60 mm (Grande)</option></select>
            </label>
            <label class="reg-print-sub bu-sel-intercalar" id="bu-sel-intercalar-w"${st.intsUso.length && st.unisUso.length ? '' : ' hidden'}>
              <input type="checkbox" id="bu-sel-intercalar" checked>
              <span><b>Intercalar por subcaja</b> (Subcaja → sus unidades → siguiente Subcaja)</span>
            </label>
            ${st.intsPend.length > 0 && st.intsPend.length < st.intsPuros.length && !o.soloPendientes ? `<label class="reg-print-sub" id="bu-sel-solopend-w"><input type="checkbox" id="bu-sel-solopend" checked> Imprimir únicamente las subcajas pendientes (${Number(st.intsPend.length)} de ${Number(st.intsPuros.length)} activas)</label>` : ''}
          </div>
          <label class="bu-chk" style="margin-top:8px;"><input type="checkbox" id="bu-sel-inc-bod"${incBodDef ? ' checked' : ''}> Incluir bodega actual en etiqueta (solo informativo)</label>
          <div class="zb-modo-bar" id="bu-zb-bar">
            <div class="zb-modo-seg" role="radiogroup" aria-label="Salida de impresión">
              <button type="button" class="zb-modo-btn${modoSalida === 'zebra' ? ' on' : ''}" data-zmodo="zebra"${ZP ? '' : ' disabled'}>Impresión directa Zebra (USB)</button>
              <button type="button" class="zb-modo-btn${modoSalida === 'pdf' ? ' on' : ''}" data-zmodo="pdf">Abrir PDF (respaldo)</button>
            </div>
            ${ZP ? '<button type="button" class="btn btn-outline btn-sm" id="bu-zb-cfg">Configurar Zebras</button>' : ''}
          </div>
          <div id="bu-zb-info" class="zb-info-line"></div>
          <div id="bu-sel-err-box" class="zb-err-box" hidden></div>
          <div class="fp-facc" id="bu-sel-btns" style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px;">
            <button type="button" class="btn btn-secondary" id="bu-sel-guardar">${esc(o.textoGuardar || 'Solo guardar (imprimir después)')}</button>
            <button type="button" class="btn btn-primary" id="bu-sel-imp-m" hidden style="display:none;"><i class="ph-bold ph-printer"></i> 1. Imprimir 100×60 mm</button>
            <button type="button" class="btn btn-secondary" id="bu-sel-imp-i" hidden style="display:none;"><i class="ph-bold ph-printer"></i> 2. Imprimir 50×30 mm</button>
            <button type="button" class="btn btn-primary" id="bu-sel-imp"><i class="ph-bold ph-printer"></i> Imprimir selección</button>
          </div>
        </div>`, { encima: true });

      let resuelto = false, impresasTot = 0;
      const fin = (val) => { if (resuelto) return; resuelto = true; ov.cerrar(); const out = { ...(val || {}), desgloseEditado }; if (typeof o.alCerrar === 'function') o.alCerrar(out); resolve(out); };
      ov._fin = () => { if (!resuelto) { resuelto = true; const r0 = { impreso: impresasTot > 0, cantidad: impresasTot, desgloseEditado }; if (typeof o.alCerrar === 'function') o.alCerrar(r0); resolve(r0); } };
      const cP = ov.querySelector('#bu-sel-padre'), cI = ov.querySelector('#bu-sel-ints'), cU = ov.querySelector('#bu-sel-unis'), cInter = ov.querySelector('#bu-sel-intercalar'), wInter = ov.querySelector('#bu-sel-intercalar-w'), cSP = ov.querySelector('#bu-sel-solopend'), cBod = ov.querySelector('#bu-sel-inc-bod');
      const sFI = ov.querySelector('#bu-sel-fmt-i'), sFU = ov.querySelector('#bu-sel-fmt-u');
      const bImp = ov.querySelector('#bu-sel-imp'), bImpM = ov.querySelector('#bu-sel-imp-m'), bImpI = ov.querySelector('#bu-sel-imp-i');
      const zbInfo = ov.querySelector('#bu-zb-info'), errBox = ov.querySelector('#bu-sel-err-box');
      const prevBody = ov.querySelector('#bu-sel-prev-body'), prevNav = ov.querySelector('#bu-sel-prev-nav'), prevPos = ov.querySelector('#bu-prev-pos'), prevTabs = ov.querySelector('#bu-sel-prev-tabs');
      const setVis = (el, mostrar) => { if (!el) return; el.hidden = !mostrar; el.style.display = mostrar ? '' : 'none'; };
      const getInt = () => (cSP && !cSP.disabled && cSP.checked) ? st.intsPend : st.intsUso;
      const getUni = () => st.unisUso;

      const enlazarTabsPrev = () => {
        ov.querySelectorAll('[data-pg]').forEach(t => t.onclick = () => { prevGrupo = t.dataset.pg; prevIdx = 0; pintarPreview(); });
      };

      const refrescarCabeceraYOpciones = () => {
        st = derivarEstado();
        const msEl = ov.querySelector('#bu-sel-meta-sub'); if (msEl) msEl.innerHTML = metaSubHtml();   /* guardian-ok: metaSubHtml escapa con esc()/num()/Number() */
        const lpEl = ov.querySelector('#bu-sel-lbl-p'); if (lpEl) lpEl.textContent = `Etiqueta Caja Principal (${maestras.length})`;
        const spEl = ov.querySelector('#bu-sel-sub-p');
        if (spEl && maestras.length) {
          spEl.textContent = `${(padre && padre.folio) || maestras[0].folio || ''}${maestras.length > 1 ? ' … ' + (maestras[maestras.length - 1].folio || '') : ` · ${num(padre && padre.contenido)} u.`}${st.padreImp ? ' · ya impresa (se reimprimirá)' : ' · pendiente de imprimir'}`;
        }
        const optI = ov.querySelector('#bu-sel-opt-i');
        const liEl = ov.querySelector('#bu-sel-lbl-i'), siEl = ov.querySelector('#bu-sel-sub-i');
        if (liEl) liEl.textContent = st.tituloInt;
        if (siEl) siEl.innerHTML = st.descInt;   /* guardian-ok: descInt escapa con esc()/Number() */
        const hayInt = st.intsUso.length > 0;
        if (optI) { optI.hidden = st.soloUnidades; optI.classList.toggle('reg-print-opt--dis', !hayInt); }
        if (cI) { cI.disabled = !hayInt; cI.checked = hayInt; }
        if (sFI) {
          sFI.disabled = !hayInt;
          if (hayInt) sFI.value = formatoInteriorPorDefecto(sFI.value, ZP ? ZP.leerConfig() : null);
        }
        const optU = ov.querySelector('#bu-sel-opt-u');
        const luEl = ov.querySelector('#bu-sel-lbl-u'), suEl = ov.querySelector('#bu-sel-sub-u');
        if (luEl) luEl.textContent = st.tituloUni;
        if (suEl) suEl.textContent = st.descUni;
        const hayUni = st.unisUso.length > 0;
        if (optU) { optU.hidden = !(hayUni || maestras.length > 0); optU.classList.toggle('reg-print-opt--dis', !hayUni); }
        if (cU) { cU.disabled = !hayUni; cU.checked = hayUni; }
        if (sFU) { sFU.disabled = !hayUni; if (hayUni && !sFU.value) sFU.value = '50x30'; }
        if (wInter) wInter.hidden = !(hayInt && hayUni);
        if (cInter && hayInt && hayUni) cInter.checked = true;
        const spWrap = ov.querySelector('#bu-sel-solopend-w');
        if (spWrap) { spWrap.hidden = true; if (cSP) { cSP.checked = false; cSP.disabled = true; } }
        if (prevTabs) { prevTabs.innerHTML = tabsHtml(); enlazarTabsPrev(); }   /* guardian-ok: tabsHtml usa Number() */
        if (prevGrupo === 'interior' && !hayInt) prevGrupo = maestras.length ? 'maestra' : (hayUni ? 'unidad' : 'maestra');
        if (prevGrupo === 'unidad' && !hayUni) prevGrupo = maestras.length ? 'maestra' : 'interior';
        prevIdx = 0;
        actualizarBtn();
      };

      const pintarPreview = () => {
        const listaInt = getInt(), listaUni = getUni();
        const arr = prevGrupo === 'maestra' ? maestras : (prevGrupo === 'interior' ? listaInt : listaUni);
        const activa = arr.length ? arr : (maestras.length ? maestras : (listaInt.length ? listaInt : listaUni));
        if (!activa.length) { prevBody.innerHTML = ''; setVis(prevNav, false); return; }
        if (prevIdx >= activa.length) prevIdx = activa.length - 1;
        if (prevIdx < 0) prevIdx = 0;
        const muestra = activa[prevIdx];
        const fmtPrev = prevGrupo === 'maestra'
          ? '100x60'
          : (prevGrupo === 'unidad'
            ? (sFU ? normalizarFormato(sFU.value) : '50x30')
            : (sFI ? normalizarFormato(sFI.value) : '100x60'));
        prevBody.innerHTML = htmlVistaPreviaEtiqueta(muestra, { formato: fmtPrev, incluirBodega: !!(cBod && cBod.checked) });
        if (activa.length > 1) {
          setVis(prevNav, true);
          if (prevPos) prevPos.textContent = `${prevIdx + 1} / ${activa.length}`;
        } else {
          setVis(prevNav, false);
        }
        ov.querySelectorAll('[data-pg]').forEach(t => t.classList.toggle('on', t.dataset.pg === prevGrupo));
      };

      const pintarEstadoZebra = () => {
        ov.querySelectorAll('[data-zmodo]').forEach(b => b.classList.toggle('on', b.dataset.zmodo === modoSalida));
        if (!zbInfo) return;
        if (!ZP) { zbInfo.innerHTML = '<small>Impresión en PDF lista.</small>'; return; }
        const cfg = ZP.leerConfig();
        if (modoSalida === 'pdf') {
          zbInfo.innerHTML = '<small>Modo respaldo PDF activo. Puedes cambiar a Zebra USB en cualquier momento.</small>';
          return;
        }
        if (estadoZebra.comprobando) {
          zbInfo.innerHTML = '<small>Detectando impresoras Zebra USB (localhost:9101)…</small>';
          return;
        }
        if (!estadoZebra.ok) {
          zbInfo.innerHTML = `<div class="zb-warn-inline"><b>Zebra Browser Print no responde en este equipo.</b> <small>${esc(estadoZebra.ayuda || 'Verifica que el servicio esté activo y el certificado en https://localhost:9101/available aceptado.')}</small> <button type="button" class="bu-lnk" id="bu-zb-usar-pdf">Cambiar a PDF (respaldo)</button></div>`;
          const bp = zbInfo.querySelector('#bu-zb-usar-pdf');
          if (bp) bp.onclick = () => { modoSalida = 'pdf'; ZP.guardarConfig({ modoSalida: 'pdf' }); actualizarBtn(); };
          return;
        }
        const u100 = cfg.impresora100x60, u50 = cfg.impresora50x30;
        const p100 = u100 ? `100×60: <b>${esc(ZP.etiquetaVisualImpresora(u100, cfg))}</b>` : '100×60: <b>Sin asignar</b>';
        const p50 = u50 ? `50×30: <b>${esc(ZP.etiquetaVisualImpresora(u50, cfg))}</b>` : '50×30: <b>Sin asignar</b>';
        zbInfo.innerHTML = `<small class="zb-ok-line">Zebra USB lista (${Number(estadoZebra.impresoras.length)} detectada${estadoZebra.impresoras.length === 1 ? '' : 's'}) · ${p100} · ${p50}</small>`; /* guardian-ok: p100 y p50 escapan con esc() */
      };

      const trabajosActuales = () => {
        const listaInt = getInt(), listaUni = getUni();
        const inc = !!(cBod && cBod.checked);
        const fi = sFI ? normalizarFormato(sFI.value) : '100x60';
        const fu = sFU ? normalizarFormato(sFU.value) : '50x30';
        const out = [];
        if (cP && cP.checked && maestras.length) {
          out.push({ id: 'maestras', etiqueta: 'Caja Principal', bultos: maestras, formato: '100x60', incluirBodega: inc });
        }
        if (cI && cI.checked && listaInt.length) {
          out.push({ id: 'interiores', etiqueta: 'Subcajas', bultos: listaInt, formato: fi, incluirBodega: inc });
        }
        if (cU && cU.checked && listaUni.length) {
          out.push({ id: 'unidades', etiqueta: 'Unidades', bultos: listaUni, formato: fu, incluirBodega: inc });
        }
        return out;
      };

      const actualizarBtn = () => {
        if (sFI) sFI.disabled = !(st.intsUso.length && cI && cI.checked);
        if (sFU) sFU.disabled = !(st.unisUso.length && cU && cU.checked);
        const trs = trabajosActuales();
        const tr100 = trs.filter(t => t.formato === '100x60');
        const tr50 = trs.filter(t => t.formato === '50x30');
        const n100 = tr100.reduce((s, t) => s + t.bultos.length, 0);
        const n50 = tr50.reduce((s, t) => s + t.bultos.length, 0);
        const tot = n100 + n50;
        const cfg = ZP ? ZP.leerConfig() : null;
        const dosZebrasListas = modoSalida === 'zebra' && ZP && estadoZebra.ok && cfg && cfg.impresora100x60 && cfg.impresora50x30;
        const separar = n100 > 0 && n50 > 0 && !dosZebrasListas;

        if (separar) {
          setVis(bImp, false);
          setVis(bImpM, true); bImpM.disabled = false;
          setVis(bImpI, true); bImpI.disabled = false;
          const suf = modoSalida === 'zebra' ? ' · Zebra' : ' · PDF';
          const lbl100 = tr100.map(t => t.etiqueta).join(' + ');
          const lbl50 = tr50.map(t => t.etiqueta).join(' + ');
          bImpM.innerHTML = `<i class="ph-bold ph-printer"></i> 1. ${esc(lbl100)} (${Number(n100)} · 100×60 mm${esc(suf)})`;
          bImpI.innerHTML = `<i class="ph-bold ph-printer"></i> 2. ${esc(lbl50)} (${Number(n50)} · 50×30 mm${esc(suf)})`;
        } else {
          setVis(bImpM, false);
          setVis(bImpI, false);
          setVis(bImp, true);
          bImp.disabled = tot === 0;
          let etqBtn = 'Selecciona qué imprimir';
          if (tot > 0) {
            if (dosZebrasListas && n100 > 0 && n50 > 0) {
              etqBtn = `Imprimir en 2 Zebras (${Number(n100)} · 100×60 + ${Number(n50)} · 50×30)`;
            } else {
              const modoTxt = modoSalida === 'zebra' ? 'Zebra' : 'PDF';
              const fmtU = n100 > 0 ? '100×60' : '50×30';
              etqBtn = trs.length > 1
                ? `Imprimir todas en ${modoTxt} (${Number(tot)} · ${fmtU} mm)`
                : `Imprimir ${esc(trs[0].etiqueta)} en ${modoTxt} (${Number(tot)} · ${fmtU} mm)`;
            }
          }
          bImp.innerHTML = `<i class="ph-bold ph-printer"></i> ${etqBtn}`;   /* guardian-ok: etqBtn usa Number() y esc() */
        }
        pintarEstadoZebra();
        pintarPreview();
      };

      // Panel «Editar desglose» dentro del mismo modal (total bloqueado; soporta 2 y 3 niveles; preserva metadatos e invalida caché)
      const bEdTog = ov.querySelector('#bu-btn-ed-desglose'), edPanel = ov.querySelector('#bu-ed-panel');
      if (bEdTog && edPanel) {
        const iCaj = ov.querySelector('#bu-ed-cajas'), iPc = ov.querySelector('#bu-ed-pc'), iInt = ov.querySelector('#bu-ed-int');
        const gInt = ov.querySelector('#bu-ed-guia-int'), rBox = ov.querySelector('#bu-ed-res'), wBox = ov.querySelector('#bu-ed-warn'), vBox = ov.querySelector('#bu-ed-vol');
        const cEdU = ov.querySelector('#bu-ed-etq-u'), wEdU = ov.querySelector('#bu-ed-etq-u-w');
        const bQ0 = ov.querySelector('#bu-ed-q0'), bQ1 = ov.querySelector('#bu-ed-q1');
        const bCan = ov.querySelector('#bu-ed-cancel'), bApl = ov.querySelector('#bu-ed-aplicar');
        let prioEd = 'porCaja';
        const pintarEd = () => {
          const tot = st.totalUnidades;
          const pcVal = Math.max(1, Math.floor(num(iPc && iPc.value)));
          const uI = Math.max(0, Math.floor(num(iInt && iInt.value)));
          const permite3N = uI > 1 && uI < pcVal;
          if (!permite3N && cEdU) cEdU.checked = false;
          const conUni = permite3N && !!(cEdU && cEdU.checked);
          actualizarTarjeta3erNivel(wEdU, { visible: permite3N, checked: conUni, unidades: tot });
          const calc = calcularPlanDesgloseFijo(tot, { cajas: iCaj && iCaj.value, porCaja: pcVal, uInterior: uI, etiquetarUnidades: conUni, prioridad: prioEd });
          if (gInt) actualizarGuiaInterior(gInt, uI, conUni);
          if (bQ0) bQ0.classList.toggle('on', uI === 0);
          if (bQ1) bQ1.classList.toggle('on', uI === 1);
          if (!calc.ok) {
            if (rBox) rBox.textContent = calc.error;
            if (wBox) { wBox.hidden = true; wBox.textContent = ''; }
            if (vBox) { vBox.hidden = true; vBox.textContent = ''; }
            if (bApl) bApl.disabled = true;
            return calc;
          }
          if (rBox) rBox.innerHTML = `${calc.resumen.resumenHtml} · Total fijo: <b>${Number(tot)} u.</b>${calc.resumen.etiquetarUnidades ? '' : ` (${Number(calc.totalEtiquetas)} etiqueta${calc.totalEtiquetas === 1 ? '' : 's'})`}`;   /* guardian-ok: resumenHtml escapa con esc()/Number() */
          if (wBox) { wBox.hidden = !calc.resumen.avisoIgualCaja; wBox.textContent = calc.resumen.avisoIgualCaja; }
          if (vBox) { vBox.hidden = !calc.resumen.avisoVolumen; vBox.textContent = calc.resumen.avisoVolumen; }
          if (bApl) bApl.disabled = false;
          return calc;
        };
        if (iCaj) iCaj.oninput = () => {
          prioEd = 'cajas';
          const nc = Math.max(1, Math.floor(num(iCaj.value)));
          if (st.totalUnidades > 0 && iPc) iPc.value = String(Math.ceil(st.totalUnidades / nc));
          pintarEd();
        };
        if (iPc) iPc.oninput = () => {
          prioEd = 'porCaja';
          const pc = Math.max(1, Math.floor(num(iPc.value)));
          if (st.totalUnidades > 0 && iCaj) iCaj.value = String(Math.ceil(st.totalUnidades / pc));
          pintarEd();
        };
        if (iInt) iInt.oninput = () => pintarEd();
        if (cEdU) cEdU.onchange = () => pintarEd();
        if (bQ0 && iInt) bQ0.onclick = () => { iInt.value = '0'; pintarEd(); };
        if (bQ1 && iInt) bQ1.onclick = () => { iInt.value = '1'; pintarEd(); };
        bEdTog.onclick = () => {
          const abrir = edPanel.hidden;
          edPanel.hidden = !abrir;
          bEdTog.textContent = abrir ? 'Ocultar editor' : 'Editar desglose';
          if (abrir) {
            const lk = ov.querySelector('#bu-ed-lock'); if (lk) lk.textContent = `Total fijo: ${st.totalUnidades} u. (stock intacto)`;
            if (iCaj) iCaj.value = String(maestras.length || 1);
            if (iPc) iPc.value = String(maestras[0] ? num(maestras[0].contenido) : st.totalUnidades);
            if (iInt) iInt.value = String(uIntInicial());
            if (cEdU) cEdU.checked = !!st.hayUniEnCaja;
            prioEd = 'porCaja';
            pintarEd();
          }
        };
        if (bCan) bCan.onclick = () => { edPanel.hidden = true; bEdTog.textContent = 'Editar desglose'; };
        if (bApl) bApl.onclick = async () => {
          const calc = pintarEd();
          if (!calc.ok) { toast('Desglose', calc.error, 'warning'); return; }
          const algunoImp = maestras.some(esImpresa) || st.intsActivos.some(esImpresa);
          if (algunoImp) {
            const P = window.SAR_Progreso;
            const conf = P && P.confirmar
              ? await P.confirmar({
                  titulo: '¿Anular folios ya impresos y aplicar nuevo desglose?',
                  texto: 'Esta tanda ya tiene etiquetas impresas. Al aplicar el nuevo desglose se <b>anularán los folios anteriores</b> y se generarán folios nuevos.',
                  lineas: [`Nuevo desglose: ${calc.resumen.resumenTexto}`, `Total inalterado: ${st.totalUnidades} u. (no toca stock ni historial).`],
                  si: 'Anular anteriores y aplicar', no: 'Cancelar', peligro: true
                })
              : window.confirm('Esta tanda ya tiene etiquetas impresas. Se anularán los folios anteriores y se crearán nuevos sin tocar stock. ¿Continuar?');
            if (!conf) return;
          }
          bApl.disabled = true;
          try {
            const rr = await editarDesgloseTanda(maestras, st.intsActivos, {
              cajas: calc.cajas, porCaja: calc.porCaja, uInterior: calc.uInterior, etiquetarUnidades: !!calc.etiquetarUnidades, prioridad: prioEd,
              unidadesActuales: st.unisActivas,
              motivo: algunoImp ? 'Edición de desglose sobre tanda ya impresa' : 'Edición de desglose antes de imprimir'
            });
            maestras = rr.maestras;
            intsTodos = rr.interiores;
            unisTodos = rr.unidades || [];
            desgloseEditado = true;
            edPanel.hidden = true;
            bEdTog.textContent = 'Editar desglose';
            if (typeof o.alEditarDesglose === 'function') o.alEditarDesglose(rr);
            refrescarCabeceraYOpciones();
            toast('Desglose actualizado', `${rr.plan.resumen.resumenTexto} (${rr.anulados.length} folio(s) anterior(es) anulados).`, 'success');
          } catch (err) {
            toast('No se pudo editar desglose', (err && err.message) || String(err), 'error');
            bApl.disabled = false;
          }
        };
      }

      enlazarTabsPrev();
      const bAnt = ov.querySelector('#bu-prev-ant'), bSig = ov.querySelector('#bu-prev-sig');
      if (bAnt) bAnt.onclick = () => { prevIdx--; pintarPreview(); };
      if (bSig) bSig.onclick = () => { prevIdx++; pintarPreview(); };
      ov.querySelectorAll('[data-zmodo]').forEach(b => b.onclick = () => {
        if (b.disabled) return;
        modoSalida = b.dataset.zmodo;
        if (ZP) ZP.guardarConfig({ modoSalida });
        if (errBox) { errBox.hidden = true; errBox.innerHTML = ''; }
        actualizarBtn();
      });
      const bCfg = ov.querySelector('#bu-zb-cfg');
      if (bCfg) bCfg.onclick = () => modalConfigurarZebras((saved, imps, est) => {
        if (est) estadoZebra = { ...est, comprobando: false };
        if (sFI && saved && saved.impresora50x30) sFI.value = '50x30';
        actualizarBtn();
      });

      [cP, cI, cU, cSP, cBod, sFI, sFU].forEach(el => { if (el) el.onchange = actualizarBtn; });
      actualizarBtn();

      // Carga QR para previsualización real en 100×60 y detecta Zebra Browser Print en segundo plano sin bloquear el modal
      cargarQR().then(() => pintarPreview()).catch(() => {});
      if (ZP) {
        ZP.listarImpresoras().then((est) => {
          estadoZebra = { ...est, comprobando: false };
          if (!est.ok && modoSalida === 'zebra') {
            modoSalida = 'pdf';
          }
          actualizarBtn();
        }).catch(() => {
          estadoZebra = { ok: false, comprobando: false, impresoras: [] };
          modoSalida = 'pdf';
          actualizarBtn();
        });
      }

      ov.querySelector('#bu-sel-guardar').onclick = () => fin({ impreso: impresasTot > 0, cantidad: impresasTot });

      const correrTandaPdf = async (btn, arr, fmt, cerrarAlFin) => {
        if (!arr.length) return;
        btn.disabled = true;
        try {
          const r = await imprimir(arr, `etiquetas-${fmt}-${(padre && padre.folio) || 'bulto'}.pdf`, { incluirBodega: !!(cBod && cBod.checked), formato: fmt });
          if (r === null) { actualizarBtn(); return; }
          impresasTot += arr.length;
          if (cerrarAlFin) fin({ impreso: true, cantidad: impresasTot, folios: arr.map(x => x.folio), formato: fmt, via: 'pdf' });
          else { toast('Tanda lista', `${arr.length} etiqueta(s) en ${fmt} enviadas a PDF.`, 'success'); actualizarBtn(); }
        } catch (e) {
          toast('No se pudo imprimir', e.message || String(e), 'error');
          actualizarBtn();
        }
      };

      const mostrarErrorParcialZebra = (exitosos, fallidos, motReimp) => {
        if (!errBox) return;
        const okTxt = exitosos.length
          ? `Impresas correctamente: ${exitosos.map(x => `${x.etiqueta} (${x.cantidad} · ${x.formato} mm)`).join(', ')}.`
          : 'Ningún grupo se envió a las impresoras.';
        const failTxt = fallidos.map(x => `<li><b>${esc(x.etiqueta)} (${Number(x.bultos.length)} · ${esc(x.formato)} mm):</b> ${esc(x.error)}</li>`).join('');
        errBox.hidden = false;
        errBox.innerHTML = `<div class="zb-err-tit">No se completó el envío directo en Zebra</div>
          <p class="si-v" style="margin:4px 0;">${esc(okTxt)}</p>
          <ul class="zb-err-list">${failTxt}<!-- guardian-ok: failTxt escapa con esc() y Number() --></ul>
          <div class="zb-err-acc">
            <button type="button" class="btn btn-secondary btn-sm" id="bu-zb-reint">Reintentar fallidas en Zebra</button>
            <button type="button" class="btn btn-primary btn-sm" id="bu-zb-pdf-fail">Abrir PDF de respaldo (solo fallidas)</button>
          </div>`;
        const bRe = errBox.querySelector('#bu-zb-reint');
        if (bRe) bRe.onclick = () => correrTrabajosZebra(bRe, fallidos, motReimp, true);
        const bPf = errBox.querySelector('#bu-zb-pdf-fail');
        if (bPf) bPf.onclick = async () => {
          bPf.disabled = true;
          try {
            for (const fTr of fallidos) {
              await pdf(fTr.bultos, `etiquetas-${fTr.formato}-${(padre && padre.folio) || 'bulto'}.pdf`, { incluirBodega: fTr.incluirBodega, formato: fTr.formato });
              await marcarImpresas(fTr.bultos, motReimp);
              impresasTot += fTr.bultos.length;
            }
            fin({ impreso: true, cantidad: impresasTot, via: 'pdf-respaldo' });
          } catch (e) {
            bPf.disabled = false;
            toast('No se pudo abrir PDF', (e && e.message) || String(e), 'error');
          }
        };
      };

      const correrTrabajosZebra = async (btn, trabajos, motPrevio, cerrarAlFin) => {
        const lista = (trabajos || []).filter(t => t && t.bultos && t.bultos.length);
        if (!lista.length) return;
        const todosBultos = lista.flatMap(t => t.bultos);
        const mot = motPrevio !== undefined ? motPrevio : await motivoReimp(todosBultos);
        if (mot === null) { actualizarBtn(); return; }
        btn.disabled = true;
        if (errBox) { errBox.hidden = true; errBox.innerHTML = ''; }
        try {
          const res = await ZP.imprimirLotesEnrutados(lista, {
            intercalarPorSubcaja: !!(cInter && !wInter.hidden && cInter.checked),
            onProgreso: (p) => {
              if (zbInfo && p && p.totalChunks > 1) {
                zbInfo.innerHTML = `<small class="zb-ok-line">Enviando bloque ${Number(p.chunk)}/${Number(p.totalChunks)} (${Number(p.enviadas)} de ${Number(p.total)} etiquetas · ${esc(p.formato || '')} mm)…</small>`;
              }
            }
          });
          // SOLO marcar IMPRESO/REIMPRESO en Firestore para los grupos cuyo envío a Zebra respondió OK
          if (res.exitosos && res.exitosos.length) {
            const bOk = res.exitosos.flatMap(x => x.bultos);
            await marcarImpresas(bOk, mot);
            impresasTot += bOk.length;
          }
          if (res.okTodos) {
            const det = res.exitosos.map(x => `${x.cantidad} (${x.formato})`).join(' + ');
            toast('Enviado a Zebra', `${det} enviada(s) por USB.`, 'success');
            if (cerrarAlFin) fin({ impreso: true, cantidad: impresasTot, via: 'zebra' });
            else actualizarBtn();
          } else {
            mostrarErrorParcialZebra(res.exitosos || [], res.fallidos || [], mot);
            actualizarBtn();
          }
        } catch (e) {
          toast('Error en Zebra', (e && e.message) || String(e), 'error');
          actualizarBtn();
        }
      };

      const combinarBultosPdf = (listaTr) => {
        const usarInter = !!(cInter && wInter && !wInter.hidden && cInter.checked);
        if (!usarInter) return listaTr.flatMap(t => t.bultos);
        const tI = listaTr.find(t => t.id === 'interiores'), tU = listaTr.find(t => t.id === 'unidades');
        if (tI && tU) {
          const ord = intercalarSubcajasYUnidades(tI.bultos, tU.bultos);
          const otros = listaTr.filter(t => t !== tI && t !== tU).flatMap(t => t.bultos);
          return [...otros, ...ord.intercalados];
        }
        if (tI && st.unisUso.length) {
          const ord = intercalarSubcajasYUnidades(tI.bultos, st.unisUso);
          return listaTr.flatMap(t => (t === tI ? ord.subcajasOrdenadas : t.bultos));
        }
        if (tU && st.intsUso.length) {
          const ord = intercalarSubcajasYUnidades(st.intsUso, tU.bultos);
          return listaTr.flatMap(t => (t === tU ? ord.unidadesOrdenadas : t.bultos));
        }
        return listaTr.flatMap(t => t.bultos);
      };

      bImpM.onclick = () => {
        const tr100 = trabajosActuales().filter(t => t.formato === '100x60');
        if (!tr100.length) return;
        if (modoSalida === 'zebra' && ZP) correrTrabajosZebra(bImpM, tr100, undefined, false);
        else correrTandaPdf(bImpM, combinarBultosPdf(tr100), '100x60', false);
      };
      bImpI.onclick = () => {
        const tr50 = trabajosActuales().filter(t => t.formato === '50x30');
        if (!tr50.length) return;
        if (modoSalida === 'zebra' && ZP) correrTrabajosZebra(bImpI, tr50, undefined, false);
        else correrTandaPdf(bImpI, combinarBultosPdf(tr50), '50x30', false);
      };
      bImp.onclick = () => {
        const trs = trabajosActuales();
        if (!trs.length) return;
        if (modoSalida === 'zebra' && ZP) {
          correrTrabajosZebra(bImp, trs, undefined, true);
        } else {
          const aImprimir = combinarBultosPdf(trs);
          const fmtU = trs[0].formato;
          correrTandaPdf(bImp, aImprimir, fmtU, true);
        }
      };
    });
  }

  // ---------------- etiquetas por orden de compra (v21.223) ----------------
  async function leerOCs() { const f = fs(), sn = await f.getDocs(f.query(f.collection(db(), 'Seguimiento_OC'), f.limit(1500))), l = []; sn.forEach(d => l.push({ id: d.id, ...d.data() })); return l; }
  const SIN_OC = '(sin orden de compra)', DESDE_ETQ = '2026-11-14';   /* las etiquetas por caja existen desde v21.205: lo recibido antes no cuenta como «falta etiquetar» */
  /** v21.232: foto del producto (catálogo / Mercado Público), igual que en Existencias */
  const foto = (nombre, codigo) => window.SAR_Imagenes && window.SAR_Imagenes.thumb ? window.SAR_Imagenes.thumb(nombre || '', { codigo: codigo || '' }) : '';
  const rellenarFotos = (el) => { const I = window.SAR_Imagenes; if (!I || !I.cargar) return; I.cargar().then(() => I.rellenar(el)).catch(() => {}); };
  /** 4.324 (C2): datos para «Agregar etiquetas» a una OC ya etiquetada: OC, proveedor, REC, fecha, producto y bodega de una etiqueta del grupo.
   *  Lote y vencimiento quedan en blanco (son de las cajas nuevas) y la OC queda fija, para que las nuevas queden dentro de esa orden. Puro. */
  function prefAgregar(a) {
    const x = a || {};
    return { nombre: x.nombre || '', insumoId: x.insumoId || '', codigoSAR: codigoSARValido(x.codigoSAR), codigoMP: x.codigoMP || '', bodega: bodegaActualDe(x), proveedor: x.proveedor || '', oc: x.oc || '', rec: x.rec || '', fechaRecepcion: x.fechaRecepcion || hoyISO(), lote: '', vence: '', porCaja: num(x.porCaja) || 0, ocFija: true, agregar: true };
  }
  async function porOC(opc) {
    /* opc.en: se dibuja en una página (menú «Impresión de etiquetas») en vez de una ventana */
    const en = opc && opc.en;
    if (en) en.innerHTML = `<div class="si-wrap si-ancho"><div class="si-cab"><div><h2 class="si-t">Impresión de etiquetas</h2><p class="si-s">Las etiquetas de bulto de cada orden de compra: imprime las que quedaron pendientes al recibir, reimprime o corrige datos.</p></div></div>
      <div class="etq-acc"><button type="button" class="bu-big" data-ex="conteo"><i class="ph-bold ph-list-checks"></i><b>Etiquetar stock existente</b><small>Lo que ya estaba en el sistema sin etiqueta: cuéntalo, compara y etiqueta</small></button><button type="button" class="bu-big" data-ex="nueva"><i class="ph-bold ph-tag"></i><b>Crear etiquetas</b><small>Para un producto y lote, con cajas interiores</small></button></div><p class="etq-dif"><button type="button" class="bu-lnk" data-ex="dif"><i class="ph-bold ph-scales"></i> Diferencias de conteo</button> · <button type="button" class="bu-lnk" data-ex="contar"><i class="ph-bold ph-barcode"></i> Contar por bultos (pistola)</button> · <button type="button" class="bu-lnk" data-ex="probar"><i class="ph-bold ph-scan"></i> Probar la pistola</button> · <button type="button" class="bu-lnk" data-ex="zebras"><i class="ph-bold ph-printer"></i> Configurar Zebras (USB)</button></p>
      <div class="bu-b etq-pag"><p class="si-v">Cargando órdenes y etiquetas…</p></div>
      <div id="etq-ult-ingresos" class="etq-ult-host"></div></div>`;
    if (en) {
      const ultHostPag = en.querySelector('#etq-ult-ingresos');
      renderBloqueUltimosIngresos(ultHostPag, {
        onElegir: (it) => {
          const sug = sugerirPorCaja(it.nombre);
          etiquetar({
            nombre: it.nombre, insumoId: it.insumoId, codigoSAR: codigoSARValido(it.codigoSAR), codigoMP: it.codigoMP,
            bodega: it.bodega, lote: it.lote, vence: it.vence,
            total: it.cantidad, porCaja: sug || it.cantidad,
            proveedor: it.proveedor, oc: it.oc, rec: it.rec,
            fechaRecepcion: it.fechaIngreso || hoyISO(),
            _ingresoKey: it.key, recienIngresado: !!it.recienIngresado
          }).then(ov2 => { if (ov2) { const o = ov2._fin; ov2._fin = () => { if (o) o(); porOC({ en }); }; } });
        }
      });
    }
    if (en) en.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => { const x = b.dataset.ex, re = (ov2) => { if (ov2) { const o = ov2._fin; ov2._fin = () => { if (o) o(); porOC({ en }); }; } };
      if (x === 'probar') probarPistola(); else if (x === 'zebras') modalConfigurarZebras(); else if (x === 'dif') diferencias(); else if (x === 'contar') escanear('conteo').then(re); else etiquetar(x === 'conteo' ? { conteo: true } : {}).then(re); });
    const ov = en || ventana('Etiquetas por orden de compra', '<p class="si-v">Cargando órdenes y etiquetas…</p>');
    const caja = ov.querySelector('.bu-b');
    let ocs = [], bultosTodos = [], bultos = [];
    const sincronizarActivos = (listaAll) => {
      bultosTodos = Array.isArray(listaAll) ? listaAll : [];
      bultos = bultosTodos.filter(b => !anulado(b) && !esUnidad(b));
    };
    try {
      const [ocsR, bulAll] = await Promise.all([leerOCs().catch(() => []), listar(0, { incluirAnulados: true, unidades: true })]);
      ocs = ocsR; sincronizarActivos(bulAll);
    } catch (e) { caja.innerHTML = '<p class="si-v">No pude leer las etiquetas.</p>'; return ov; }
    const filas = () => {
      const porNum = new Map(); bultos.forEach(b => { const k = String(b.oc || '').trim() || SIN_OC; if (!porNum.has(k)) porNum.set(k, []); porNum.get(k).push(b); });
      const l = ocs.filter(o => (o.recepciones || []).some(r => r && !r.anulada && r.ingresoAStock) || porNum.has(String(o.numeroOC || '').trim()))
        .map(o => { const bs = porNum.get(String(o.numeroOC || '').trim()) || [], fal = faltantesOC(o, bs, DESDE_ETQ); return { oc: o, num: o.numeroOC || o.id, prov: o.proveedor || '', bultos: bs, faltan: fal, est: estadoOC(bs, fal.reduce((t, x) => t + x.total, 0)), fecha: o.ultimaRecepcion || '' }; });
      const conocidas = new Set(l.map(x => String(x.num).trim()));
      porNum.forEach((bs, k) => { if (!conocidas.has(k)) l.push({ oc: { numeroOC: k === SIN_OC ? '' : k, proveedor: bs[0].proveedor || '' }, num: k, prov: bs[0].proveedor || '', bultos: bs, faltan: [], est: estadoOC(bs, 0), fecha: bs[0].fechaRecepcion || '' }); });
      const peso = { faltan: 0, editada: 1, sin: 2, legado: 3, reimpresa: 4, impresa: 5, vacia: 6 };
      return l.sort((a, b) => (peso[a.est.k] - peso[b.est.k]) || String(b.fecha).localeCompare(String(a.fecha)));
    };
    let q = '', filtro = '', modo = (opc && opc.modoInicial) || (en ? 'impresas' : 'oc');
    const PEND = ['faltan', 'editada', 'sin'], pasa = (k) => !filtro || k === filtro || (filtro === 'pend' && PEND.includes(k));
    const textoOC = (x) => norm([x.num, x.prov, ...x.bultos.map(b => b.nombre + ' ' + (b.nombreOrig || '') + ' ' + b.folio + ' ' + b.lote), ...(x.oc.lineas || []).map(l => l.descripcion), ...(x.oc.recepciones || []).flatMap(r => (r.detalle || []).map(d => (d.insumoName || '') + ' ' + (d.descripcion || '')))].join(' '));
    /** Vista por producto: cada grupo de etiquetas (producto + lote) y lo recibido que aún no tiene etiqueta. */
    const productos = (todas) => {
      const l = [];
      todas.forEach(x => {
        const g = new Map(); x.bultos.forEach(b => { const k = b.grupo || b.folio; if (!g.has(k)) g.set(k, []); g.get(k).push(b); });
        g.forEach((bs, k) => l.push({ x, k, cod: bs[0].codigoMP || '', nombre: bs[0].nombre, lote: bs[0].lote || 'S/L', vence: bs[0].vence || '', cajas: grandes(bs).length, u: bs.reduce((t, b) => t + uds(b), 0), est: estadoOC(bs, 0), txt: norm(bs.map(b => b.nombre + ' ' + (b.nombreOrig || '') + ' ' + b.folio + ' ' + b.lote).join(' ') + ' ' + x.num + ' ' + x.prov) }));
        x.faltan.forEach(f => l.push({ x, k: '', cod: f.codigoMP || '', nombre: f.nombre, lote: f.lote || 'S/L', vence: f.vence || '', cajas: 0, u: f.total, est: { k: 'faltan', t: 'Sin etiqueta' }, txt: norm(f.nombre + ' ' + f.lote + ' ' + x.num + ' ' + x.prov) }));
      });
      const peso = { faltan: 0, editada: 1, sin: 2, legado: 3, reimpresa: 4, impresa: 5 };
      return l.sort((a, b) => (peso[a.est.k] - peso[b.est.k]) || a.nombre.localeCompare(b.nombre, 'es'));
    };
    const lista = () => {
      const t = norm(q), todas = filas(); pintarBadge(todas);
      const tabsHtml = `<div class="bu-tabs bu-modo">
        <button type="button" class="${modo === 'impresas' ? 'on' : ''}" data-modo="impresas"><i class="ph-bold ph-printer"></i> Etiquetas ya impresas</button>
        <button type="button" class="${modo === 'oc' ? 'on' : ''}" data-modo="oc"><i class="ph-bold ph-clipboard-text"></i> Por orden de compra</button>
        <button type="button" class="${modo === 'prod' ? 'on' : ''}" data-modo="prod"><i class="ph-bold ph-pill"></i> Por producto</button>
      </div>`;
      if (modo === 'impresas') {
        caja.innerHTML = `<p class="si-v"${en ? ' hidden' : ''}>Tandas de etiquetas agrupadas por ingreso, producto, lote y bodega. Reimprime con el mismo selector de Ingreso o anula tandas y folios específicos.</p>
          ${tabsHtml}<!-- guardian-ok: tabsHtml estático sin datos de usuario -->
          <div id="bu-etq-impresas-host"></div>`;
        caja.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { modo = b.dataset.modo; lista(); });
        renderEtiquetasAgrupadas(caja.querySelector('#bu-etq-impresas-host'), {
          bultos: bultosTodos,
          alCambiar: (nuevos) => { sincronizarActivos(nuevos); pintarBadge(filas()); }
        });
        return;
      }
      const items = modo === 'oc' ? todas.map(x => ({ x, k: x.est.k })) : productos(todas).map(p => ({ p, k: p.est.k }));
      const cuenta = (k) => items.filter(y => y.k === k).length;
      const vis = modo === 'oc' ? todas.filter(x => pasa(x.est.k) && (!t || t.split(' ').every(w => textoOC(x).includes(w))))
        : productos(todas).filter(p => pasa(p.est.k) && (!t || t.split(' ').every(w => p.txt.includes(w))));
      caja.innerHTML = `<p class="si-v"${en ? ' hidden' : ''}>Cada orden con sus etiquetas de bulto: si ya se imprimieron, si se reimprimieron o si falta etiquetar algo. Entra a una orden para imprimir, reimprimir o corregir datos.</p>
        ${tabsHtml}<!-- guardian-ok: tabsHtml estático sin datos de usuario -->
        <div class="bu-ocbar"><input class="si-in" id="bu-oq" type="search" placeholder="${modo === 'oc' ? 'Busca por N° de orden, proveedor o producto…' : 'Busca el producto o medicamento (también lote, folio u OC)…'}" value="${esc(q)}" autocomplete="off">
        <div class="bu-chips">${[['', 'Todas', items.length], ['pend', 'Pendientes', items.filter(y => PEND.includes(y.k)).length], ['impresa', 'Impresas', cuenta('impresa')], ['reimpresa', 'Reimpresas', cuenta('reimpresa')]].map(([k, n, c]) => `<button type="button" class="bu-chip${filtro === k ? ' on' : ''}" data-fl="${k}">${n} <b>${c}</b></button>`).join('')}</div></div>
        ${t ? `<p class="si-v">${vis.length} resultado${vis.length === 1 ? '' : 's'} para «${esc(q)}»</p>` : ''}
        <div class="bu-ocs">${modo === 'oc' ? vis.slice(0, 200).map((x) => { const tot = x.bultos.length, imp = x.bultos.filter(b => ['impresa', 'reimpresa'].includes(estadoImp(b))).length, ft = x.faltan.reduce((s2, f) => s2 + f.total, 0);
          return `<button type="button" class="bu-oc" data-i="${todas.indexOf(x)}"><span class="bu-oc-n"><b>${esc(x.num === SIN_OC ? 'Sin orden de compra' : 'OC ' + x.num)}</b><small>${esc(x.prov)}${x.fecha ? ' · recibida ' + esc(fechaCL(String(x.fecha).slice(0, 10))) : ''}</small></span>
            <span class="bu-oc-c"><small>${tot} etiqueta${tot === 1 ? '' : 's'}${tot ? ` · ${imp} impresa${imp === 1 ? '' : 's'}` : ''}${ft ? ` · faltan ${ft} u.` : ''}</small><span class="bu-imp bu-imp-${x.est.k}">${esc(x.est.t)}</span></span><i class="ph-bold ph-caret-right"></i></button>`; }).join('')
          : vis.slice(0, 300).map((p) => `<button type="button" class="bu-oc bu-oc--foto" data-i="${todas.indexOf(p.x)}" data-g="${esc(p.k)}">${foto(p.nombre, p.cod)}<span class="bu-oc-n"><b>${esc(p.nombre)}</b><small>lote ${esc(p.lote)}${p.vence ? ' · vence ' + esc(fechaCL(p.vence)) : ''} · ${esc(p.x.num === SIN_OC ? 'sin orden de compra' : 'OC ' + p.x.num)}</small></span>
            <span class="bu-oc-c"><small>${p.cajas ? `${p.cajas} caja${p.cajas === 1 ? '' : 's'} · ` : ''}${p.u} u.</small><span class="bu-imp bu-imp-${p.est.k}">${esc(p.est.t)}</span></span><i class="ph-bold ph-caret-right"></i></button>`).join('')}
          ${vis.length ? '' : `<p class="si-v">${t ? 'Nada coincide con la búsqueda.' : 'Sin resultados.'}</p>`}</div>`;
      const i = caja.querySelector('#bu-oq'); i.oninput = () => { q = i.value; const p0 = i.selectionStart; lista(); const j2 = caja.querySelector('#bu-oq'); j2.focus(); j2.setSelectionRange(p0, p0); };
      caja.querySelectorAll('[data-fl]').forEach(b => b.onclick = () => { filtro = b.dataset.fl; lista(); });
      caja.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { modo = b.dataset.modo; lista(); });
      caja.querySelectorAll('.bu-oc').forEach(b => b.onclick = () => detalle(todas[Number(b.dataset.i)], b.dataset.g));
      rellenarFotos(caja);
    };
    const detalle = (x, foco) => {
      const marcados = new Set();
      const pinta = () => {
        const fila = filas().find(y => y.num === x.num) || x; x = fila;
        const bs = x.bultos.slice().sort((a, b) => String(a.folio).localeCompare(String(b.folio))), grupos = new Map();
        bs.forEach(b => { const k = b.grupo || b.folio; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(b); });
        const pend = bs.filter(b => ['sin', 'editada'].includes(estadoImp(b))), ft = x.faltan.reduce((t, f) => t + f.total, 0);
        /* v21.232: cabecera ordenada (volver, datos de la orden, cifras), faltantes en lista legible y estado vacío claro */
        const recibido = x.bultos.reduce((t, b) => t + uds(b), 0) + ft;
        const corto = (t) => { const c = String(t || '').split(/\s+-\s+|\.\s+-/)[0].trim(); return c.length > 90 ? c.slice(0, 88) + '…' : c; };
        const recs = [...new Set((x.oc.recepciones || []).filter(r => r && !r.anulada && r.ingresoAStock).map(r => r.recId).filter(Boolean))];
        caja.innerHTML = `<div class="bu-det-top"><button type="button" class="bu-volver" id="bu-vol"><i class="ph-bold ph-arrow-left"></i> Órdenes</button></div>
          <section class="bu-det-cab">
            <div class="bu-det-tit"><div><span class="bu-det-k">${x.num === SIN_OC ? 'Etiquetas' : 'Orden de compra'}</span><h4>${esc(x.num === SIN_OC ? 'Sin orden de compra' : x.num)}</h4><p>${esc(x.prov || '—')}${x.fecha ? ' · recibida ' + esc(fechaCL(String(x.fecha).slice(0, 10))) : ''}${recs.length ? ' · ' + esc(recs.join(', ')) : ''}</p></div><span class="bu-imp bu-imp-${x.est.k}">${esc(x.est.t)}</span></div>
            <div class="bu-det-cifras"><div><b>${recibido}</b><small>unidades recibidas</small></div><div><b>${bs.length}</b><small>etiqueta${bs.length === 1 ? '' : 's'} creada${bs.length === 1 ? '' : 's'}</small></div><div class="${pend.length ? 'bu-c-warn' : ''}"><b>${pend.length}</b><small>por imprimir</small></div><div class="${ft ? 'bu-c-warn' : ''}"><b>${ft}</b><small>u. sin etiqueta</small></div></div>
          </section>
          ${ft ? `<section class="bu-falta2"><header><div><h5><i class="ph-bold ph-tag"></i> Falta etiquetar ${ft} u.</h5><small>Productos recibidos que aún no tienen etiqueta de bulto.</small></div><button type="button" class="btn btn-primary btn-sm" id="bu-crea"><i class="ph-bold ph-plus"></i> Crear las que faltan</button></header>
            <ul>${x.faltan.map(f => `<li title="${esc(f.nombre)}">${foto(f.nombre, f.codigoMP)}<span class="bu-f-n">${esc(corto(f.nombre))}</span><span class="bu-f-m">${f.lote && f.lote !== 'S/L' ? 'lote ' + esc(f.lote) : 'sin lote'}${f.vence ? ' · vence ' + esc(fechaCL(f.vence)) : ''}</span><span class="bu-f-q">${f.total} u.</span></li>`).join('')}</ul></section>` : ''}
          <div class="fp-facc bu-ocacc"${bs.length ? '' : ' style="display:none"'}><button type="button" class="btn btn-primary" id="bu-pend"${pend.length ? '' : ' disabled'}><i class="ph-bold ph-printer"></i> Imprimir pendientes${pend.length ? ' (' + num(pend.length) + ')' : ''}</button><button type="button" class="btn btn-secondary" id="bu-sel"${marcados.size ? '' : ' disabled'}><i class="ph-bold ph-arrows-clockwise"></i> Reimprimir seleccionadas${marcados.size ? ' (' + num(marcados.size) + ')' : ''}</button><button type="button" class="btn btn-secondary btn-sm" id="bu-todas">${marcados.size === bs.length && bs.length ? 'Quitar selección' : 'Seleccionar todas'}</button><select id="bu-oc-fmt" class="si-in bu-sel-fmt" aria-label="Formato de etiqueta" style="width:auto;margin-left:6px;"><option value="auto" selected>Formato automático (100×60 / 50×30)</option><option value="100x60">Forzar 100×60 mm</option><option value="50x30">Forzar 50×30 mm</option></select><label class="bu-chk" style="margin:0 0 0 8px;"><input type="checkbox" id="bu-oc-inc-bod"> Incluir bodega actual en etiqueta (solo informativo)</label></div>
          ${[...grupos.values()].map(g => { const a = g[0], gm = grandes(g); return `<div class="bu-grp${foco && (a.grupo || a.folio) === foco ? ' bu-grp--foco' : ''}" data-grp="${esc(a.grupo || a.folio)}"><div class="bu-grp-h">${foto(a.nombre, a.codigoMP) /* guardian-ok: SAR_Imagenes.thumb escapa atributos */}<span class="bu-grp-t"><b>${esc(a.nombre)}</b><small>lote ${esc(a.lote || 'S/L')}${a.vence ? ' · vence ' + esc(fechaCL(a.vence)) : ''} · ${Number(gm.length)} caja${gm.length === 1 ? '' : 's'}${g.length > gm.length ? ' + ' + Number(g.length - gm.length) + ' interiores' : ''} · ${Number(g.reduce((t, b) => t + uds(b), 0))} u.${a.rec ? ' · ' + esc(a.rec) : ''}</small></span><span class="bu-grp-acc"><button type="button" class="btn btn-secondary btn-sm" data-sg="${esc(a.grupo || a.folio)}" aria-pressed="${g.every(b => marcados.has(b.folio)) ? 'true' : 'false'}"><i class="ph-bold ph-check-square"></i> ${g.every(b => marcados.has(b.folio)) ? `Quitar las ${Number(g.length)}` : `Seleccionar las ${Number(g.length)} de este producto`}</button><button type="button" class="btn btn-secondary btn-sm" data-ag="${esc(a.grupo || a.folio)}"><i class="ph-bold ph-plus"></i> Agregar etiquetas</button>${gm.length ? `<button type="button" class="btn btn-secondary btn-sm" data-ig="${esc(a.grupo || a.folio)}">Agregar interiores</button>` : ''}<button type="button" class="btn btn-secondary btn-sm" data-eg="${esc(a.grupo || a.folio)}"><i class="ph-bold ph-pencil-simple"></i> Editar datos</button><button type="button" class="btn btn-outline btn-sm" data-anulg="${esc(a.grupo || a.folio)}">Anular tanda</button></span></div>
            ${g.map(b => `<label class="bu-fila bu-et"><input type="checkbox" data-f="${esc(b.folio)}"${marcados.has(b.folio) ? ' checked' : ''}><span><b>${esc(b.folio)}</b> · ${b.nivel === 'interior' ? `↳ interior ${num(b.n)}/${num(b.de)} de la caja ${num(b.padreN)}` : `bulto ${num(b.n)}/${num(b.de)}${b.subcajas ? ` (${num(b.subcajas)} interiores)` : ''}`} · ${num(b.contenido)} u.<small>${b.ultimaImpresion ? 'Última impresión ' + esc(fechaCL(b.ultimaImpresion.slice(0, 10))) + ' ' + esc(new Date(b.ultimaImpresion).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })) : ''}</small></span><span class="bu-imp bu-imp-${estadoImp(b)}">${esc(textoImp(b))}</span><button type="button" class="bu-ed" data-eb="${esc(b.folio)}" aria-label="Editar etiqueta ${esc(b.folio)}"><i class="ph-bold ph-pencil-simple"></i></button></label>`).join('')}</div>`; }).join('') || `<div class="bu-vacio"><i class="ph-bold ph-tag-simple"></i><b>Esta orden aún no tiene etiquetas</b><small>${ft ? 'Usa «Crear las que faltan»: indicas cuántas cajas son y se imprimen.' : 'No hay productos recibidos por etiquetar.'}</small></div>`}`;
        caja.querySelector('#bu-vol').onclick = lista;
        rellenarFotos(caja);
        caja.querySelectorAll('[data-f]').forEach(c => c.onchange = () => { if (c.checked) marcados.add(c.dataset.f); else marcados.delete(c.dataset.f); pinta(); });
        caja.querySelector('#bu-todas').onclick = () => { if (marcados.size === bs.length) marcados.clear(); else bs.forEach(b => marcados.add(b.folio)); pinta(); };
        const correr = async (btn, l, txt) => {
          const incBod = !!(caja.querySelector('#bu-oc-inc-bod') && caja.querySelector('#bu-oc-inc-bod').checked);
          const fmtSel = (caja.querySelector('#bu-oc-fmt') && caja.querySelector('#bu-oc-fmt').value) || 'auto';
          const div = dividirPorFormato(l);
          if (fmtSel === 'auto' && div.maestras.length && (div.interiores.length || div.unidades.length)) {
            await modalSeleccionImpresion({
              titulo: 'Imprimir etiquetas de la orden',
              padre: div.maestras[0], maestras: div.maestras, interiores: div.interiores, unidades: div.unidades,
              formatoInterior: '100x60', formatoUnidad: '50x30', incluirBodega: incBod,
              preseleccionarPadre: true, preseleccionarInteriores: div.interiores.length > 0, preseleccionarUnidades: div.unidades.length > 0
            });
            try { sincronizarActivos(await listar(0, { incluirAnulados: true, unidades: true, forzar: true })); } catch (e) { /* queda */ }
            marcados.clear(); pinta(); return;
          }
          const mot = await motivoReimp(l); if (mot === null) return;
          const fmtU = fmtSel === 'auto' ? formatoSugeridoPara(l) : normalizarFormato(fmtSel);
          btn.disabled = true; const prog = window.SAR_Progreso ? window.SAR_Progreso.iniciar(txt, ['Armando el PDF de etiquetas…']) : null;
          try { await pdf(l, undefined, { incluirBodega: incBod, formato: fmtU }); if (prog) prog.paso('Registrando la impresión…'); await marcarImpresas(l, mot); if (prog) prog.listo(`${l.length} etiqueta${l.length === 1 ? '' : 's'} (${fmtU}) para imprimir`); marcados.clear(); pinta(); }
          catch (e) { if (prog) prog.error(); toast('No se pudo', e.message || String(e), 'error'); btn.disabled = false; }
        };
        caja.querySelector('#bu-pend').onclick = (e) => correr(e.currentTarget, pend, 'Imprimiendo etiquetas pendientes…');
        caja.querySelector('#bu-sel').onclick = (e) => correr(e.currentTarget, bs.filter(b => marcados.has(b.folio)), 'Reimprimiendo etiquetas…');
        caja.querySelectorAll('[data-eg]').forEach(b => b.onclick = () => editar(bs.filter(y => (y.grupo || y.folio) === b.dataset.eg), false, pinta));
        caja.querySelectorAll('[data-ig]').forEach(b => b.onclick = () => {
          const g = bs.filter(y => (y.grupo || y.folio) === b.dataset.ig), gm = grandes(g);
          if (gm.length) modalModificarInteriores(gm[0], async () => { try { sincronizarActivos(await listar(0, { incluirAnulados: true, unidades: true, forzar: true })); } catch (e) { /* queda */ } pinta(); });
        });
        caja.querySelectorAll('[data-anulg]').forEach(b => b.onclick = async () => {
          const g = bs.filter(y => (y.grupo || y.folio) === b.dataset.anulg);
          const P = window.SAR_Progreso;
          const mot = P && P.pedir ? await P.pedir({ titulo: `Anular tanda (${g.length} etiqueta(s))`, texto: `Las etiquetas de <b>${esc(g[0] && g[0].nombre)}</b> (lote ${esc(g[0] && g[0].lote)}) quedarán en estado ANULADO y bloqueadas para escaneo. El stock en Existencias no cambia.`, valor: 'Tanda mal generada', si: 'Anular tanda', no: 'Cancelar' }) : window.prompt('Motivo de anulación:', 'Tanda mal generada');
          if (mot == null) return;
          try { await anularBultos(g.map(y => y.folio), { motivo: mot }); toast('Tanda anulada', `${g.length} etiqueta(s) marcadas como ANULADO.`, 'info'); sincronizarActivos(await listar(0, { incluirAnulados: true, unidades: true, forzar: true })); marcados.clear(); pinta(); }
          catch (e) { toast('No se pudo anular', (e && e.message) || String(e), 'error'); }
        });
        /* 4.324 (C3): seleccionar solo las etiquetas de este producto y lote, para imprimir solo esas */
        caja.querySelectorAll('[data-sg]').forEach(b => b.onclick = () => { const g = bs.filter(y => (y.grupo || y.folio) === b.dataset.sg), todas = g.every(y => marcados.has(y.folio)); g.forEach(y => { if (todas) marcados.delete(y.folio); else marcados.add(y.folio); }); pinta(); });
        /* 4.324 (C2): más etiquetas en esta misma OC (p. ej. otro lote que venía en otra caja): «Crear etiquetas» con la OC, proveedor, REC, producto y bodega cargados */
        caja.querySelectorAll('[data-ag]').forEach(b => b.onclick = async () => {
          const g = bs.filter(y => (y.grupo || y.folio) === b.dataset.ag), ve = await etiquetar({ ...prefAgregar(g[0]), encima: true });
          if (ve) ve._fin = async () => { try { sincronizarActivos(await listar(0, { incluirAnulados: true, unidades: true, forzar: true })); } catch (e) { /* queda lo que había */ } pinta(); };
        });
        caja.querySelectorAll('[data-eb]').forEach(b => b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const un = bs.find(y => y.folio === b.dataset.eb); editar(bs.filter(y => (y.grupo || y.folio) === (un.grupo || un.folio)), un, pinta); });
        const cr = caja.querySelector('#bu-crea'); if (cr) cr.onclick = async () => {   /* abre «Nuevas etiquetas» con lo que falta: ahí se indican las cajas de cada producto */
          const ve = await etiquetar({ lineas: x.faltan.map(f => ({ ...f })), encima: true });
          if (ve) ve._fin = async () => { try { sincronizarActivos(await listar(0, { incluirAnulados: true, unidades: true, forzar: true })); } catch (e) { /* queda lo que había */ } pinta(); };
        };
      };
      pinta();
      if (foco) { const g = [...caja.querySelectorAll('[data-grp]')].find(e => e.dataset.grp === foco); if (g && g.scrollIntoView) g.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      else if (foco === '' && x.faltan.length) { const fz = caja.querySelector('.bu-falta'); if (fz && fz.scrollIntoView) fz.scrollIntoView({ block: 'center' }); }
    };
    lista();
    return ov;
  }
  /** Cantidad de órdenes con etiquetas pendientes (faltan, sin imprimir o editadas) en el menú lateral. */
  function pintarBadge(l) { if (!Array.isArray(l)) return; const n = l.filter(x => ['faltan', 'editada', 'sin'].includes(x.est.k)).length; try { sessionStorage.setItem('etq-pend', JSON.stringify({ n, en: Date.now() })); } catch (e) { /* sin almacenamiento */ } ponerBadge(n); }
  function ponerBadge(n) { const b = document.getElementById('etq-badge'); if (!b) return; b.style.display = n ? '' : 'none'; b.textContent = n > 99 ? '99+' : String(n); b.title = n ? `${n} orden(es) con etiquetas pendientes` : ''; }
  /** Al entrar al sistema: cuenta las órdenes con etiquetas pendientes (una vez cada 30 min por pestaña) para el aviso del menú. */
  function contarAlIniciar() {
    let k = 0; const t = setInterval(async () => {
      k++; const rol = String((document.body && document.body.dataset.userRole) || '').toLowerCase(); if (!(usuario() && fs() && db() && rol) && k < 40) return; clearInterval(t);
      if (!rol || ['enfermero', 'solicitante', 'transitoria'].includes(rol)) return;
      try { const c = JSON.parse(sessionStorage.getItem('etq-pend') || 'null'); if (c && Date.now() - c.en < 30 * 60 * 1000) { ponerBadge(c.n); return; } } catch (e) { /* sigue */ }
      try { const [ocs, bs] = await Promise.all([leerOCs(), listar(0)]), porNum = new Map(); bs.forEach(b => { const kk = String(b.oc || '').trim(); if (!porNum.has(kk)) porNum.set(kk, []); porNum.get(kk).push(b); });
        pintarBadge(ocs.map(o => { const l = porNum.get(String(o.numeroOC || '').trim()) || []; return { est: estadoOC(l, faltantesOC(o, l, '2026-11-14').reduce((s2, x) => s2 + x.total, 0)) }; }).concat((porNum.get('') || []).length ? [{ est: estadoOC(porNum.get(''), 0) }] : []));
      } catch (e) { /* sin aviso */ }
    }, 3000);
  }
  /** Página del menú «Impresión de etiquetas». */
  function abrirEtiquetas() { const r = document.getElementById('etq-root'); if (r) return porOC({ en: r }); }
  // ---------------- 4.324 (C4): cambiar lote o vencimiento en la etiqueta → también en Existencias ----------------
  /** Lote normalizado: mayúsculas; vacío, «N/A» y «S/L» son lo mismo (S/L). */
  const SIN = ['', 'N/A', 'NA', 'S/L', 'SL', 'SIN LOTE'];
  const loteN = (x) => { const t = String(x == null ? '' : x).trim().toUpperCase(); return SIN.includes(t) ? 'S/L' : t; };
  /** Vencimiento normalizado para comparar la fecha completa: AAAA-MM-DD (o AAAA-MM si solo trae mes); vacío, «N/A» y «S/L» = ''. */
  const fechaN = (v) => { const t = String(v == null ? '' : v).trim().toUpperCase(); if (SIN.includes(t)) return ''; let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); if (m) return `${m[1]}-${m[2]}-${m[3]}`; m = /^(\d{4})-(\d{2})$/.exec(t); if (m) return `${m[1]}-${m[2]}`;
    m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(t); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; m = /^(\d{1,2})[/-](\d{4})$/.exec(t); if (m) return `${m[2]}-${m[1].padStart(2, '0')}`; return t; };
  const mesV = (v) => fechaN(v).slice(0, 7);
  /** Vencimiento tal como se guarda: el escrito, o '' si es vacío / N/A / S/L. */
  const venceG = (v) => fechaN(v) ? String(v).trim() : '';
  const esISO = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
  /** Unidades que hay físicamente en estas etiquetas: el contenido de cada caja sin doble/triple conteo en 2 o 3 niveles
   *  (excluye UNI, tags, vacías/entregadas y cualquier interior cuyo padre o abuelo esté activo en la lista). Puro. */
  function unidadesEtiquetas(l) {
    const arr = (l || []).filter(b => b && !esTag(b) && !anulado(b) && !['VACIA', 'ENTREGADA'].includes(b.estado));
    const porFolio = new Map(arr.map(b => [b.folio, b]));
    const tieneAncestro = (b) => {
      const vis = new Set([b.folio]);
      let cur = b.padre;
      while (cur && !vis.has(cur)) {
        vis.add(cur);
        if (porFolio.has(cur)) return true;
        cur = null;
      }
      return !!(b.abuelo && porFolio.has(b.abuelo));
    };
    return arr.filter(b => !esUnidad(b) && !tieneAncestro(b)).reduce((t, b) => t + Math.max(0, num(b.contenido)), 0);
  }
  /** Mueve n unidades del lote `antes` ({lote, vence}) al lote `despues` dentro de `batches` (copia; no toca la cantidad total).
   *  Se compara la fecha completa. Saca primero de la entrada con el mismo vencimiento, luego del mismo mes y luego del resto del lote.
   *  Si una entrada pasa entera y no hay destino, se renombra en su lugar; si la entrada destino (mismo lote y fecha) existe, suma ahí.
   *  Solo se quitan las entradas que el movimiento dejó en 0: las negativas, las en 0 y sus datos quedan como estaban. Puro.
   *  → {batches, movidas, hay, total} */
  function moverLote(lotes, antes, despues, n) {
    const L = (lotes || []).map(b => ({ ...b })), de = loteN(antes && antes.lote), a = loteN(despues && despues.lote), va = venceG(despues && despues.vence);
    const fA = fechaN(antes && antes.vence), esDestino = (b) => loteN(b.batch) === a && fechaN(b.expirationDate) === fechaN(va);
    const peso = (b) => fechaN(b.expirationDate) === fA ? 2 : mesV(b.expirationDate) === mesV(fA) ? 1 : 0;
    const idx = L.map((b, i) => i).filter(i => loteN(L[i].batch) === de && num(L[i].quantity) > 0 && !esDestino(L[i])).sort((i, j) => (peso(L[j]) - peso(L[i])) || i - j);
    const hay = idx.reduce((t, i) => t + num(L[i].quantity), 0), movidas = Math.min(Math.max(0, Math.floor(num(n))), hay);
    if (!movidas) return { batches: L, movidas: 0, hay, total: false };
    let falta = movidas, dest = L.findIndex(esDestino), sobra = 0, molde = null; const vacias = new Set();
    for (const i of idx) {
      if (!falta) break; const q = num(L[i].quantity), t = Math.min(q, falta); falta -= t; molde = molde || L[i];
      if (t === q && dest < 0) { L[i] = { ...L[i], batch: a, expirationDate: va, quantity: q }; dest = i; }   /* la entrada entera pasa al lote nuevo: se renombra en su lugar */
      else { L[i] = { ...L[i], quantity: q - t }; sobra += t; if (q - t === 0) vacias.add(i); }
    }
    if (sobra) { if (dest >= 0) L[dest] = { ...L[dest], quantity: num(L[dest].quantity) + sobra }; else L.push({ ...molde, batch: a, expirationDate: va, quantity: sobra }); }
    return { batches: L.filter((b, i) => !vacias.has(i)), movidas, hay, total: movidas === hay };
  }
  /** Lotes de la ficha (si no tiene lista de lotes, su stock queda como su lote o S/L). */
  const lotesFicha = (d) => Array.isArray(d.batches) && d.batches.length ? d.batches : (num(d.quantity) > 0 ? [{ batch: d.batch || 'S/L', quantity: num(d.quantity), expirationDate: d.expirationDate || '' }] : []);
  /** El lote que sale primero (FEFO) entre los que tienen stock: es el `batch`/`expirationDate` que muestra la ficha. */
  function primeroFEFO(l) {
    const c = (l || []).filter(b => num(b.quantity) > 0); if (!c.length) return null;
    const cmp = typeof window.fefoCompare === 'function' ? window.fefoCompare : (x, y) => { const fx = fechaN(x.expirationDate) || '9999', fy = fechaN(y.expirationDate) || '9999'; return fx < fy ? -1 : fx > fy ? 1 : 0; };
    return c.slice().sort(cmp)[0];
  }
  /** Unidades reservadas por actas en el lote `lote` de este producto (lee las actas dentro de la transacción). Sin detalle de lotes = cuenta. */
  async function reservasDelLote(tx, f, d, insumoId, lote) {
    const res = Object.entries(d.reservas || {}).filter(([, q]) => num(q) > 0); if (!(num(d.reservado) > 0) && !res.length) return { qty: 0, actas: [] };
    if (!res.length) return { qty: num(d.reservado), actas: ['(sin detalle)'] };
    let qty = 0; const actas = [];
    for (const [numero, q] of res) {
      const sn = await tx.get(f.doc(f.collection(db(), 'Actas_Entrega'), numero)); let u = 0, conDetalle = false;
      if (sn.exists()) (sn.data().items || []).filter(it => it && it.reserva && num(it.reserva.qty) > 0 && (it.id === insumoId || norm(it.nombre) === norm(d.name))).forEach(it => {
        conDetalle = true; const ls = Array.isArray(it.reserva.lotes) && it.reserva.lotes.length ? it.reserva.lotes : [{ batch: 'S/L', used: it.reserva.qty }];
        ls.forEach(x => { if (loteN(x.batch) === lote) u += num(x.used != null ? x.used : x.quantity); });
      });
      if (!conDetalle) u = num(q);   /* acta sin el detalle de lotes: no se sabe en qué lote está, se asume este */
      if (u > 0) { qty += u; actas.push(numero); }
    }
    return { qty, actas };
  }
  /** Cambia el lote y/o vencimiento de estas etiquetas y, en la MISMA transacción, mueve sus unidades al lote nuevo en la ficha de Insumos
   *  (solo esas: si el lote tiene más, el resto queda en el lote anterior) y registra REASIGNA_LOTE (delta 0) en Historial_Movimientos.
   *  No toca `quantity`. opc.idMov: id del movimiento (repetir el mismo no lo aplica dos veces) · opc.antes {lote, vence}: lo que vio el
   *  usuario (si otro equipo ya lo cambió, se rechaza) · opc.contenidos {folio: n}: unidades nuevas de una caja editada en el mismo guardado. */
  async function reasignarLote(folios, nuevo, opc) {
    const f = fs(), o = opc || {}, lista = [...new Set((folios || []).filter(Boolean))]; if (!lista.length) throw new Error('No hay etiquetas que cambiar.');
    const nl = loteN(nuevo && nuevo.lote), nv = venceG(nuevo && nuevo.vence), idMov = o.idMov || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
    const movRef = f.doc(f.collection(db(), 'Historial_Movimientos'), 'rlote-' + idMov), ahora = new Date().toISOString(), por = usuario();
    return f.runTransaction(db(), async (tx) => {
      const cajas = [];
      for (const fo of lista) { const sn = await tx.get(ref(fo)); if (!sn.exists()) throw new Error(`La etiqueta ${fo} ya no existe.`); cajas.push({ ...sn.data(), folio: fo }); }
      if (cajas.some(b => esUnidad(b))) throw new Error('El lote de una unidad se cambia desde su caja.');
      if (cajas.some(b => esTag(b))) throw new Error('Un tag CONTADO no cambia de lote: todavía no es una caja.');
      const antes = { lote: loteN(cajas[0].lote), vence: venceG(cajas[0].vence) };
      if (cajas.some(b => loteN(b.lote) !== antes.lote || fechaN(b.vence) !== fechaN(antes.vence))) throw new Error('Las etiquetas elegidas tienen distinto lote o vencimiento: edítalas por separado.');
      if (o.antes && (loteN(o.antes.lote) !== antes.lote || fechaN(o.antes.vence) !== fechaN(antes.vence))) throw new Error(`La etiqueta cambió en otro equipo (ahora lote ${antes.lote}${antes.vence ? ', vence ' + fechaCL(antes.vence) : ''}): vuelve a abrirla.`);
      const ids = [...new Set(cajas.map(b => b.insumoId).filter(Boolean))];
      if (ids.length !== 1) throw new Error(ids.length ? 'Las etiquetas son de productos distintos: edítalas por separado.' : 'Estas etiquetas no están ligadas a un producto de Existencias.');
      if (antes.lote === nl && fechaN(antes.vence) === fechaN(nv)) return { sinCambio: true, movidas: 0 };
      const iref = f.doc(f.collection(db(), 'Insumos'), ids[0]), is = await tx.get(iref); if (!is.exists()) throw new Error('El producto ya no existe en Existencias.');
      const ms = await tx.get(movRef); if (ms.exists()) { const e = new Error('Este cambio de lote ya estaba aplicado.'); e.ya = true; throw e; }
      const d = is.data(); if (d.status === 'CUARENTENA') throw new Error('El producto está en CUARENTENA: resuélvelo antes de cambiar el lote.');
      /* lo reservado por actas por confirmar sigue en el estante (dentro de estas cajas) pero salió de `batches` con su lote: si el lote cambiara,
         al liberar o confirmar el acta volvería al lote viejo. Se bloquea hasta que esas actas se confirmen o eliminen. */
      const rv = await reservasDelLote(tx, f, d, ids[0], antes.lote);
      if (rv.qty > 0) throw new Error(`Tiene ${rv.qty} u. reservadas por actas (${rv.actas.join(', ')}): confírmalas o elimínalas antes de cambiar el lote.`);
      const cont = o.contenidos || {}, enCajas = unidadesEtiquetas(cajas.map(b => cont[b.folio] != null ? { ...b, contenido: num(cont[b.folio]) } : b));
      const base = lotesFicha(d), r = moverLote(base, antes, { lote: nl, vence: nv }, enCajas);
      const suma = (l) => l.reduce((t, b) => t + num(b.quantity), 0);
      if (suma(r.batches) !== suma(base)) throw new Error('El cambio de lote alteraría la cantidad: no se aplicó.');
      const prox = r.movidas > 0 ? primeroFEFO(r.batches) : null;
      if (r.movidas > 0) tx.update(iref, { batches: r.batches, ...(prox ? { batch: prox.batch, expirationDate: prox.expirationDate || '' } : {}), lastUpdated: f.serverTimestamp() });
      const bodega = d.location || d.bodegaNombre || '', parcial = r.movidas > 0 && !r.total;
      const obs = r.movidas ? `${parcial ? `${r.movidas} de ${r.hay} u.` : `Lote completo (${r.movidas} u.)`} del lote ${antes.lote}${antes.vence ? ' (vence ' + fechaCL(antes.vence) + ')' : ''} pasan al lote ${nl}${nv ? ' (vence ' + fechaCL(nv) + ')' : ''} al corregir ${lista.length === 1 ? 'la etiqueta ' + lista[0] : lista.length + ' etiquetas'}. La cantidad total no cambia.`
        : `Etiqueta corregida: el lote ${antes.lote} no tenía stock en la ficha de ${bodega || 'esta bodega'}; no se movieron unidades.`;
      tx.set(movRef, { type: 'REASIGNA_LOTE', delta: 0, quantity: r.movidas, insumoName: d.name || cajas[0].nombre || '', item: d.name || cajas[0].nombre || '', insumoId: ids[0], idInsumoOrigen: ids[0], bodega, origin: bodega, dest: bodega, ...(d.bodegaId ? { bodegaId: d.bodegaId } : {}),
        batch: nl, expirationDate: nv, loteAntes: antes.lote, loteDespues: nl, venceAntes: antes.vence, venceDespues: nv, unidadesCajas: enCajas, unidadesLoteAntes: r.hay, parcial,
        etiquetas: lista, document: lista.length === 1 ? lista[0] : `${lista[0]} (+${lista.length - 1})`, user: por, date: f.serverTimestamp(), observacion: obs });
      const det = { loteAntes: antes.lote, loteDespues: nl, venceAntes: antes.vence, venceDespues: nv, movidas: r.movidas, mov: 'rlote-' + idMov };
      const campos = [...(antes.lote !== nl ? ['lote'] : []), ...(fechaN(antes.vence) !== fechaN(nv) ? ['vence'] : [])];
      cajas.forEach(b => tx.set(ref(b.folio), { lote: nl, vence: nv, ...(b.loteOrig == null && antes.lote !== nl ? { loteOrig: b.lote || 'S/L' } : {}), editadoTrasImprimir: estadoImp(b) !== 'sin', historial: (b.historial || []).concat([{ accion: 'EDITADO', por, en: ahora, campos, reasigna: det }]).slice(-40), actualizado: ahora }, { merge: true }));
      return { ...det, hay: r.hay, total: r.total, parcial, cajas: enCajas, insumoId: ids[0], bodega };
    }).then(res => { invalidarCacheBultos(); return res; });
  }

  /** v21.314 (4.348): ¿el usuario corrigió el lote o vencimiento que traía la entrega? (solo si la línea está ligada a Existencias) */
  function cambiaLoteEntrega(sel) { const a = sel && sel._antes; return !!(a && sel.insumoId && (loteN(sel.lote) !== loteN(a.lote) || fechaN(sel.vence) !== fechaN(a.vence))); }
  /** v21.314 (4.348): etiquetas de una entrega con el lote/venc. corregido. Se crean con el lote que tiene el sistema y luego se corrigen con
   *  reasignarLote (misma transacción para ficha + historial, REASIGNA_LOTE delta 0, resguardos de 4.324 C4). No toca `quantity`.
   *  Si la corrección falla, las etiquetas quedan con el lote del sistema y se devuelve {error}. */
  async function crearEntrega(g) {
    if (!cambiaLoteEntrega(g)) return { l: await crear(g) };
    const a = g._antes, l = await crear({ ...g, lote: loteN(a.lote), vence: venceG(a.vence) });
    try {
      const r = await reasignarLote(l.filter(b => !esUnidad(b)).map(b => b.folio), { lote: loteN(g.lote), vence: venceG(g.vence) }, { antes: { lote: loteN(a.lote), vence: venceG(a.vence) } });
      l.forEach(b => { b.lote = loteN(g.lote); b.vence = venceG(g.vence); });
      return { l, reasigna: r };
    } catch (e) { return { l, error: (e && e.message) || String(e) }; }
  }

  /** v21.325 (4.357): corregir en el editor de etiquetas el NOMBRE y las U/CAJA del producto actualiza la ficha (Insumos de todas las bodegas con ese
   *  nombre + Catalogo_Productos). Solo admin/operador. Nunca toca quantity/batches. Registra EDITA_FICHA (delta 0, INFO). Si el nombre nuevo ya es de
   *  otro producto, lanza error (no deja duplicar). opc.confirmar(plan) → false cancela. Devuelve {cancelado}|{sinCambio}|{plan, mov}. */
  const puedeFicha = () => ['admin', 'superadmin', 'operador', 'administrador', 'global'].includes(rolActual());
  async function actualizarFichaProducto(insumoId, datos, opc) {
    if (!puedeFicha()) throw new Error('Solo administrador u operador puede corregir la ficha del producto.');
    const f = fs(), o = opc || {}, id = String(insumoId || ''); if (!id) throw new Error('El producto no está ligado a Existencias.');
    const nuevoN = String((datos && datos.nombre) || '').replace(/\s+/g, ' ').trim(), pcN = Math.floor(num(datos && datos.porCaja));
    const s0 = await f.getDoc(f.doc(f.collection(db(), 'Insumos'), id)); if (!s0.exists()) throw new Error('El producto ya no existe en Existencias.');
    const d0 = s0.data(), viejo = String(d0.name || '').trim(), nombreCambia = !!nuevoN && nuevoN !== viejo, pcViejo = Math.floor(num(d0.unidadesPorCaja)), pcCambia = pcN > 0 && pcN !== pcViejo;
    if (!nombreCambia && !pcCambia) return { sinCambio: true };
    const todos = await f.getDocs(f.query(f.collection(db(), 'Insumos'), f.limit(5000))), hermanos = [];
    todos.forEach(x => { const n = norm(x.data().name); if (x.id === id || n === norm(viejo)) hermanos.push(x.id);
      else if (nombreCambia && norm(nuevoN) !== norm(viejo) && n === norm(nuevoN)) throw new Error(`Ya existe otro producto llamado «${x.data().name}». Si es el mismo, únelos desde «Revisar productos parecidos»; no se cambió nada.`); });
    const plan = { insumoId: id, hermanos: [...new Set(hermanos)], nombre: nombreCambia ? { antes: viejo, despues: nuevoN } : null, porCaja: pcCambia ? { antes: pcViejo, despues: pcN } : null };
    if (o.confirmar && !(await o.confirmar(plan))) return { cancelado: true };
    const mp = String(d0.codigoMP || '').replace(/\D/g, ''), idCat = mp || norm(viejo).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    const idMov = o.idMov || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7)), movRef = f.doc(f.collection(db(), 'Historial_Movimientos'), 'ficha-' + idMov), por = usuario();
    return f.runTransaction(db(), async (tx) => {
      const docs = []; for (const h of plan.hermanos) { const r = f.doc(f.collection(db(), 'Insumos'), h), sn = await tx.get(r); if (sn.exists()) docs.push({ r, d: sn.data() }); }
      const cr = idCat ? f.doc(f.collection(db(), 'Catalogo_Productos'), idCat) : null, cs = cr ? await tx.get(cr) : null;
      docs.forEach(({ r, d }) => tx.update(r, { ...(plan.nombre ? { name: nuevoN, nombresAnteriores: [...new Set([...(Array.isArray(d.nombresAnteriores) ? d.nombresAnteriores : []), String(d.name || viejo).trim()])].filter(x => x && x !== nuevoN).slice(-20) } : {}), ...(plan.porCaja ? { unidadesPorCaja: pcN } : {}), lastUpdated: f.serverTimestamp() }));
      if (plan.nombre && cs && cs.exists()) tx.update(cr, { descripcion: nuevoN, descripcion_lower: nuevoN.toLowerCase(), insumoName: nuevoN, actualizado: f.serverTimestamp() });
      const partes = [plan.nombre ? `nombre «${viejo}» → «${nuevoN}»` : '', plan.porCaja ? `u./caja ${pcViejo || '—'} → ${pcN}` : ''].filter(Boolean).join(' · ');
      tx.set(movRef, { type: 'EDITA_FICHA', delta: 0, quantity: 0, insumoName: nuevoN || viejo, item: nuevoN || viejo, insumoId: id, idInsumoOrigen: id, bodega: d0.location || '', origin: d0.location || '', dest: d0.location || '', ...(d0.bodegaId ? { bodegaId: d0.bodegaId } : {}),
        document: 'EDITOR-ETIQUETAS', antes: { nombre: viejo, unidadesPorCaja: pcViejo }, despues: { nombre: nuevoN || viejo, unidadesPorCaja: pcCambia ? pcN : pcViejo }, fichas: docs.length, user: por, date: f.serverTimestamp(), observacion: `Ficha corregida desde el editor de etiquetas (${docs.length} ficha${docs.length === 1 ? '' : 's'}, todas las bodegas): ${partes}. La cantidad no cambia.` });
      return { plan, mov: 'ficha-' + idMov, fichas: docs.length };
    });
  }

  /** Corrige los datos impresos de una etiqueta o de todo su grupo (mismo producto y lote). No cambia el stock. */
  function editar(grupo, uno, alGuardar) {
    const a = uno || grupo[0], unaSola = !!uno, puedeCant = unaSola && a.estado === 'CERRADA' && a.nivel !== 'interior' && !a.subcajas;   /* v21.238: con cajas interiores la cantidad sale de ellas */
    const ov = ventana(unaSola ? `Editar etiqueta ${a.folio}` : `Editar ${grupo.length} etiqueta${grupo.length === 1 ? '' : 's'}`, `
      <p class="si-v">Cambia lo que dice la etiqueta, no la cantidad. Si cambias el lote o el vencimiento, también cambia en Existencias (se confirma antes). ${unaSola ? '' : 'Se aplica a todas las cajas de este producto y lote. '}Después queda marcada «Editada · reimprimir».</p>
      <label class="bu-l">Producto (como sale en la etiqueta)<input id="be-nom" class="si-in" value="${esc(a.nombre || '')}"></label>
      <div class="bu-g3"><label class="bu-l">Lote<input id="be-lote" class="si-in" value="${esc(a.lote || '')}"></label><label class="bu-l">Vence<input id="be-vence" type="date" class="si-in" value="${esc(a.vence || '')}"></label><label class="bu-l">Bodega<input id="be-bod" class="si-in" value="${esc(bodegaActualDe(a))}"></label></div>
      <div class="bu-g3"><label class="bu-l">Proveedor<input id="be-prov" class="si-in" value="${esc(a.proveedor || '')}"></label><label class="bu-l">Fecha de recepción<input id="be-fr" type="date" class="si-in" value="${esc(a.fechaRecepcion || '')}"></label>${puedeCant ? `<label class="bu-l">Unidades en esta caja<input id="be-cant" type="number" min="1" class="si-in" inputmode="numeric" value="${num(a.contenido)}"></label>` : ''}</div>
      ${unaSola && !puedeCant ? `<p class="si-v">${a.estado !== 'CERRADA' ? 'La caja ya está abierta: su cantidad se cambia al escanearla.' : 'Esta caja tiene cajas interiores (o es una): su cantidad no se edita aquí.'}</p>` : ''}
      <div class="fp-facc"><button type="button" class="btn btn-secondary" id="be-x">Cancelar</button><button type="button" class="btn btn-primary" id="be-ok">Guardar cambios</button></div>`, { encima: true });
    const v = (id) => { const e = ov.querySelector('#' + id); return e ? e.value.trim() : null; };
    ov.querySelector('#be-x').onclick = () => ov.cerrar();
    ov.querySelector('#be-ok').onclick = async (e) => {
      /* 4.324: lote en mayúsculas (vacío = S/L). Si el vencimiento guardado no es AAAA-MM-DD, el campo de fecha sale vacío: se conserva el guardado. */
      const nuevo = { nombre: v('be-nom'), lote: loteN(v('be-lote')), vence: v('be-vence') || (esISO(a.vence) ? '' : String(a.vence || '')), bodega: v('be-bod'), proveedor: v('be-prov'), fechaRecepcion: v('be-fr') };
      if (!nuevo.nombre) { toast('Etiqueta', 'El producto no puede quedar vacío.', 'warning'); return; }
      const cant = puedeCant ? Math.floor(num(v('be-cant'))) : null; if (puedeCant && cant < 1) { toast('Etiqueta', 'Indica las unidades de la caja (1 o más).', 'warning'); return; }
      const igual = (k, x, y) => k === 'lote' ? loteN(x) === loteN(y) : k === 'vence' ? fechaN(x) === fechaN(y) : String(x || '') === String(y || '');
      const objetivo = unaSola ? [a] : grupo, cambiosDe = (b) => { const c = {}; Object.keys(nuevo).forEach(k => { const prevV = k === 'bodega' ? bodegaActualDe(b) : b[k]; if (!igual(k, prevV, nuevo[k])) c[k] = nuevo[k]; }); if (c.bodega != null) c.bodegaActual = c.bodega; if (cant != null && b === a && cant !== num(b.contenido)) { c.contenido = cant; c.inicial = cant; } return c; };
      let conCambios = objetivo.map(b => [b, cambiosDe(b)]).filter(([, c]) => Object.keys(c).length);
      if (!conCambios.length) { ov.cerrar(); return; }
      /* 4.324 (C4): si cambia el lote o el vencimiento, también cambia en Existencias (una transacción, con REASIGNA_LOTE). Una caja grande arrastra sus interiores. */
      if (conCambios.some(([, c]) => c.lote != null || c.vence != null)) {
        if (objetivo.some(b => esUnidad(b))) { toast('Etiqueta de unidad', 'El lote de una unidad se cambia desde su caja.', 'warning'); return; }
        const hijos = new Set(objetivo.flatMap(b => Array.isArray(b.hijos) ? b.hijos : [])), cajasT = objetivo.concat(grupo.filter(b => hijos.has(b.folio) && !objetivo.includes(b))).filter(b => !esUnidad(b) && !esTag(b));
        /* solo las cajas ligadas a un producto de Existencias cambian el lote del sistema; las demás solo cambian su etiqueta (se avisa) */
        const cajasL = cajasT.filter(b => b.insumoId), sueltas = cajasT.length - cajasL.length;
        const contenidos = cant != null && cant !== num(a.contenido) ? { [a.folio]: cant } : null, conCant = (l) => l.map(b => contenidos && contenidos[b.folio] != null ? { ...b, contenido: contenidos[b.folio] } : b);
        const P = window.SAR_Progreso, pregunta = (o) => P && P.confirmar ? P.confirmar(o) : Promise.resolve(window.confirm([o.titulo, o.texto, ...(o.lineas || [])].join('\n').replace(/<[^>]+>/g, '')));
        if (cajasL.length) {
          let pv = null; try { const sn = await fs().getDoc(fs().doc(fs().collection(db(), 'Insumos'), cajasL[0].insumoId)); if (sn.exists()) pv = { d: sn.data(), r: moverLote(lotesFicha(sn.data()), { lote: a.lote, vence: a.vence }, nuevo, unidadesEtiquetas(conCant(cajasL))) }; } catch (er) { /* sin vista previa: la transacción calcula igual */ }
          const ok = await pregunta({ titulo: '¿Cambiar el lote en Existencias?', texto: '<b>Esto cambia el lote en Existencias</b>, no solo la etiqueta.', lineas: [
            `Lote <b>${esc(loteN(a.lote))}</b> → <b>${esc(nuevo.lote)}</b>${String(a.vence || '') !== nuevo.vence ? ` · vence ${esc(a.vence ? fechaCL(a.vence) : '—')} → <b>${esc(nuevo.vence ? fechaCL(nuevo.vence) : '—')}</b>` : ''}`,
            pv ? (pv.r.movidas ? (pv.r.total ? `Se renombra el lote completo: ${pv.r.movidas} u. en ${esc(pv.d.location || 'la bodega')}.` : `Se mueven <b>${pv.r.movidas} de ${pv.r.hay} u.</b> (las de ${cajasL.length === 1 ? 'esta caja' : 'estas cajas'}); quedan ${pv.r.hay - pv.r.movidas} u. en el lote ${esc(loteN(a.lote))}.`) : `El lote ${esc(loteN(a.lote))} no tiene stock en la ficha: solo cambia la etiqueta.`) : `Se mueven las unidades de ${cajasL.length === 1 ? 'esta caja' : 'estas cajas'} (${unidadesEtiquetas(cajasL)} u.).`,
            'La cantidad total no cambia. Queda en el historial como «Lote reasignado» (REASIGNA_LOTE).', ...(sueltas ? [`${sueltas} etiqueta${sueltas === 1 ? '' : 's'} sin producto de Existencias: solo cambia${sueltas === 1 ? '' : 'n'} su etiqueta.`] : [])], si: 'Cambiar lote', no: 'Cancelar' });
          if (!ok) return;
          e.target.disabled = true;
          try { await reasignarLote(cajasL.map(b => b.folio), { lote: nuevo.lote, vence: nuevo.vence }, { antes: { lote: a.lote, vence: a.vence }, ...(contenidos ? { contenidos } : {}) }); }
          catch (er) { toast('No se cambió el lote', er.message || String(er), 'error'); e.target.disabled = false; return; }
          cajasL.forEach(b => { b.editadoTrasImprimir = estadoImp(b) !== 'sin'; if (b.loteOrig == null && loteN(b.lote) !== nuevo.lote) b.loteOrig = b.lote; b.lote = nuevo.lote; b.vence = venceG(nuevo.vence); });
          conCambios = objetivo.map(b => [b, cambiosDe(b)]).filter(([, c]) => Object.keys(c).length);
          if (!conCambios.length) { if (window.SAR_Progreso && window.SAR_Progreso.exito) window.SAR_Progreso.exito({ titulo: 'Lote cambiado', texto: 'Etiqueta y Existencias actualizadas · queda para reimprimir.' }); else toast('Lote cambiado', 'Etiqueta y Existencias actualizadas.', 'success'); ov.cerrar(); if (alGuardar) alGuardar(); return; }
        } else if (!(await pregunta({ titulo: 'Solo cambia la etiqueta', texto: 'Esta etiqueta no está ligada a un producto de Existencias: el lote del sistema no se cambia.', si: 'Cambiar la etiqueta', no: 'Cancelar' }))) return;
      }
      e.target.disabled = true; const prog = window.SAR_Progreso ? window.SAR_Progreso.iniciar('Guardando los cambios de la etiqueta…', ['Actualizando ' + conCambios.length + ' etiqueta(s)…']) : null;
      try {
        const orig = (b, c) => ({ ...(c.nombre != null && b.nombreOrig == null ? { nombreOrig: b.nombre } : {}), ...(c.lote != null && b.loteOrig == null ? { loteOrig: b.lote } : {}) });
        await Promise.all(conCambios.map(([b, c]) => guardar(b, (x) => { if (c.contenido != null && x.estado !== 'CERRADA') throw new Error(`La caja ${x.folio} ya se abrió en otro equipo: su cantidad se cambia al escanearla.`); return { ...c, ...orig(x, c), editadoTrasImprimir: estadoImp(x) !== 'sin' }; }, 'EDITADO', { campos: Object.keys(c) })));
        if (cant != null && conCambios.some(([, c]) => c.contenido != null)) {   // el total del lote y las unidades por caja salen en todas las etiquetas del grupo
          const tot = grupo.reduce((t, b) => t + uds(b), 0), pc = Math.max(...grandes(grupo).map(b => uds(b)));
          await Promise.all(grupo.filter(b => num(b.totalGrupo) !== tot || (b.nivel !== 'interior' && num(b.porCaja) !== pc)).map(b => guardar(b, { totalGrupo: tot, ...(b.nivel === 'interior' ? {} : { porCaja: pc }), editadoTrasImprimir: estadoImp(b) !== 'sin' }, 'EDITADO', { campos: ['totalGrupo'] })));
        }
        if (prog) prog.listo('Etiqueta corregida · queda para reimprimir'); ov.cerrar(); if (alGuardar) alGuardar();
      } catch (er) { if (prog) prog.error(); toast('No se guardó', er.message || String(er), 'error'); e.target.disabled = false; }
    };
    return ov;
  }

  async function abrir() {
    const r = document.getElementById('bu-root'); if (!r) return;
    r.innerHTML = `<div class="si-wrap si-ancho"><div class="si-cab"><div><h2 class="si-t">Bultos y etiquetas</h2><p class="si-s">Cada caja con su etiqueta: producto, lote, vencimiento, cuántas unidades trae y «bulto 3 de 10». Se lee con el teléfono (QR) o con pistola (código de barras).</p></div></div>
      <div class="bu-acc"><button type="button" class="bu-big" data-x="oc"><i class="ph-bold ph-clipboard-text"></i><b>Etiquetas por orden de compra</b><small>Estado de impresión, reimprimir o corregir datos</small></button><button type="button" class="bu-big" data-x="nueva"><i class="ph-bold ph-tag"></i><b>Crear etiquetas</b><small>Para un producto y lote (o reimprimir)</small></button><button type="button" class="bu-big" data-x="existente"><i class="ph-bold ph-list-checks"></i><b>Etiquetar stock existente</b><small>Contar lo que ya estaba en el sistema y etiquetarlo</small></button><button type="button" class="bu-big" data-x="ver"><i class="ph-bold ph-scan"></i><b>Escanear bulto</b><small>Ver qué tiene, abrir la caja, cuánto queda</small></button><button type="button" class="bu-big" data-x="contar"><i class="ph-bold ph-barcode"></i><b>Contar por bultos</b><small>Pistolea las cajas: las cerradas suman solas</small></button></div>
      <h3 class="si-h">Etiquetas ya impresas y registradas</h3><div id="bu-tab"><p class="si-v">Cargando…</p></div></div>`;
    r.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { const x = b.dataset.x; if (x === 'oc') porOC({ modoInicial: 'oc' }).then(ov => { if (ov) { const o = ov._fin; ov._fin = () => { if (o) o(); abrir(); }; } }); else if (x === 'nueva') etiquetar({}).then(ov => { if (ov) { const o = ov._fin; ov._fin = () => { if (o) o(); abrir(); }; } }); else if (x === 'existente') etiquetar({ conteo: true }).then(ov => { if (ov) { const o = ov._fin; ov._fin = () => { if (o) o(); abrir(); }; } }); else escanear(x === 'contar' ? 'conteo' : 'ver').then(ov => { if (ov) { const o = ov._fin; ov._fin = () => { o(); abrir(); }; } }); });
    renderEtiquetasAgrupadas(r.querySelector('#bu-tab'));
  }

  /** Después de una recepción: ofrece etiquetar sus productos (espera a que no haya otra ventana abierta). */
  function ofrecerRecepcion(o) {
    let n = 0; const t = setInterval(async () => {
      n++; if (document.querySelector('.modal-overlay, .sar-conf, .r-prog, .bu-ov, .sar-ok') && n < 120) return; clearInterval(t);
      const P = window.SAR_Progreso; const si = P && P.confirmar ? await P.confirmar({ titulo: '¿Etiquetar los bultos?', texto: `Recepción <b>${esc(o.rec || '')}</b>: imprime una etiqueta por caja con lote, vencimiento y cantidad.`, si: 'Etiquetar', no: 'Ahora no' }) : false;
      if (si) etiquetar({ lineas: o.lineas });
    }, 1000);
  }
  /** Al terminar una recepción: los productos con cajas contadas generan sus etiquetas solas (un PDF con todas);
      los que quedaron sin cajas se ofrecen para etiquetar después. */
  async function desdeRecepcion(o) {
    const con = (o.lineas || []).filter(l => num(l.cajas) > 0 && num(l.total) > 0), sin = (o.lineas || []).filter(l => !(num(l.cajas) > 0) && num(l.total) > 0);
    if (con.length) {
      const bg = window.SAR_Progreso && window.SAR_Progreso.segundoPlano ? window.SAR_Progreso.segundoPlano('Etiquetas de bultos') : null, todas = [];
      try {
        for (const [k, l] of con.entries()) { if (bg) bg.paso(`${k + 1} de ${con.length}: ${String(l.nombre).slice(0, 40)} (${l.cajas} cajas)`); todas.push(...await crear(l)); }
        if (bg) bg.listo(`${todas.length} etiqueta(s) creadas: ${todas[0].folio}${todas.length > 1 ? ' a ' + todas[todas.length - 1].folio : ''}`);
        const P = window.SAR_Progreso, ok = P && P.confirmar ? await P.confirmar({ titulo: `${todas.length} etiqueta${todas.length === 1 ? '' : 's'} lista${todas.length === 1 ? '' : 's'}`, texto: `Una por caja de la recepción <b>${esc(o.rec || '')}</b>.`, lineas: con.map(l => `${esc(l.nombre)} · <b>${l.cajas}</b> caja(s) · ${num(l.total)} u.`), si: 'Imprimir ahora', no: 'Después' }) : true;
        if (ok) await imprimir(todas, `bultos-${String(o.rec || '').replace(/[^A-Za-z0-9-]+/g, '_')}.pdf`);
        else toast('Etiquetas guardadas', 'Quedan «sin imprimir» en Bultos y etiquetas → Etiquetas por orden de compra.', 'info');
      } catch (e) { if (bg) bg.error(e.message || String(e)); toast('Etiquetas', e.message || String(e), 'error'); }
    }
    if (sin.length) ofrecerRecepcion({ rec: o.rec, lineas: sin });
  }
  /** Al abrir el visor desde el QR de una etiqueta (#bulto=BUL-…). */
  function revisarHash() { const m = /bulto=([A-Z0-9-]+)/i.exec(window.location.hash || ''); if (!m) return; const folio = folioDe(m[1]); history.replaceState(null, '', window.location.pathname + '#view-bultos'); let k = 0; const t = setInterval(() => { k++; if (!(usuario() && fs() && db()) && k < 60) return; clearInterval(t); escanear('ver').then(ov => { const i = ov && ov.querySelector('#bu-in'); if (i) { i.value = folio; ov.querySelector('#bu-ok').click(); } }); }, 1000); }
  if (typeof module === 'undefined' && typeof window.addEventListener === 'function' && document.getElementById) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', contarAlIniciar); else contarAlIniciar(); }
  if (typeof module === 'undefined' && typeof window.addEventListener === 'function') { window.addEventListener('hashchange', revisarHash); if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', revisarHash); else revisarHash(); }

  // ---------------- prueba de la pistola (v21.242) ----------------
  /* Hoja con el mismo número en varios tipos y grosores de código de barras, para ver cuál lee la pistola.
     Cada variante lleva un número distinto (999000000N) para saber cuál se leyó. */
  const C39 = { '0': '000110100', '1': '100100001', '2': '001100001', '3': '101100000', '4': '000110001', '5': '100110000', '6': '001110000', '7': '000100101', '8': '100100100', '9': '001100100', '*': '010010100' };
  /** Code 39 → anchos en «puntos» (n = angosto, w = ancho), con 1 angosto entre caracteres. */
  function code39(txt, n, w) { const r = []; ('*' + txt + '*').split('').forEach((ch, k, arr) => { (C39[ch] || '').split('').forEach(b => r.push(b === '1' ? w : n)); if (k < arr.length - 1) r.push(n); }); return r; }
  const I25 = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010'];
  /** Interleaved 2 of 5 (cantidad par de dígitos) → anchos en puntos. */
  function i2de5(dig, n, w) { const r = [n, n, n, n]; for (let i = 0; i + 1 < dig.length; i += 2) { const a = I25[+dig[i]], b = I25[+dig[i + 1]]; for (let k = 0; k < 5; k++) { r.push(a[k] === '1' ? w : n, b[k] === '1' ? w : n); } } r.push(w, n, n); return r; }
  const PRUEBAS = [
    { id: 'A', t: 'Code 128 · grosor actual (5 puntos)', txt: '9990000001', anchos: (P) => P.barras('9990000001').map(x => x * 5), alto: 10.5 },
    { id: 'B', t: 'Code 128 · 4 puntos, más alto', txt: '9990000002', anchos: (P) => P.barras('9990000002').map(x => x * 4), alto: 14 },
    { id: 'C', t: 'Code 128 · corto (3 puntos)', txt: '9990000003', anchos: (P) => P.barras('9990000003').map(x => x * 3), alto: 12 },
    { id: 'D', t: 'Code 39 · el más compatible', txt: '9990000004', anchos: () => code39('9990000004', 2, 5), alto: 12 },
    { id: 'E', t: 'Code 128 con letras', txt: 'PRUEBA-E', anchos: (P) => P.barrasB('PRUEBA-E').map(x => x * 4), alto: 12 },
    { id: 'F', t: 'Interleaved 2 de 5 (14 dígitos)', txt: '99900000000006', anchos: () => i2de5('99900000000006', 3, 8), alto: 12 }];   /* muchas pistolas solo leen I2of5 de 14 */
  async function hojaPrueba() {
    const J = window.jspdf && window.jspdf.jsPDF, P = window.SAR_Precintos; if (!J || !P) throw new Error('La librería de PDF aún no carga; intenta de nuevo en unos segundos.');
    const d = new J({ orientation: 'landscape', unit: 'mm', format: [100, 60] }), PUNTO = 25.4 / 203;
    const dibujar = (v, y) => { const a = v.anchos(P), tot = a.reduce((s2, w) => s2 + w, 0) * PUNTO, x0 = Math.round(((100 - tot) / 2) / PUNTO) * PUNTO; let xx = x0;
      a.forEach((w, i) => { if (i % 2 === 0) d.rect(xx, y, w * PUNTO, v.alto, 'F'); xx += w * PUNTO; });
      d.setFont('helvetica', 'bold'); d.setFontSize(9); d.text(`${v.id}`, 3, y - 1.2); d.setFont('helvetica', 'normal'); d.setFontSize(7); d.text(`${v.t} · ${v.txt} · ${tot.toFixed(1)} mm`, 7, y - 1.2); };
    for (let k = 0; k < PRUEBAS.length; k += 2) {
      if (k) d.addPage([100, 60], 'landscape');
      dibujar(PRUEBAS[k], 6); dibujar(PRUEBAS[k + 1], 6 + PRUEBAS[k].alto + 8);
      /* regla: si al imprimir no mide 50 mm, la impresora está escalando la hoja y las barras salen deformes */
      d.setLineWidth(0.3); d.line(25, 55.5, 75, 55.5); d.line(25, 54, 25, 57); d.line(75, 54, 75, 57); d.setFontSize(6.5); d.text('Esta línea debe medir 50 mm (imprimir a tamaño real, sin «ajustar»)', 50, 59, { align: 'center' });
    }
    const url = URL.createObjectURL(d.output('blob')), w = window.open(url, '_blank'); if (!w) d.save('prueba-pistola.pdf'); setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
  /** Ventana: descargar la hoja, escanear cada código y ver cuál leyó (y qué texto escribió la pistola). */
  function probarPistola() {
    const ov = ventana('Probar la pistola', `<p class="si-s">1) Imprime la hoja de prueba en la Zebra a <b>tamaño real</b> (100 × 60 mm, sin «ajustar a la página»). 2) Mide la línea de abajo: debe medir 50 mm. 3) Pistolea cada código aquí abajo.</p>
      <p><button type="button" class="btn btn-secondary" id="bu-hp"><i class="ph-bold ph-printer" aria-hidden="true"></i> Hoja de prueba (PDF)</button></p>
      <div class="bu-man"><input id="bu-pin" class="si-in" placeholder="Pistolea aquí cada código de la hoja" autocomplete="off"></div>
      <div id="bu-pres" aria-live="polite"></div>`);
    const inp = ov.querySelector('#bu-pin'), res = ov.querySelector('#bu-pres'), leidas = new Map();
    ov.querySelector('#bu-hp').onclick = () => hojaPrueba().catch(e => alert(e.message));
    const pintar = (ultimo, vu) => { res.innerHTML = `<table class="si-tb"><thead><tr><th></th><th>Código</th><th>¿Lo leyó?</th></tr></thead><tbody>${PRUEBAS.map(v => { const l = leidas.get(v.id); return `<tr><td><b>${v.id}</b></td><td>${esc(v.t)}</td><td>${l ? (l === v.txt ? '<b style="color:#4D7C0F">Sí</b>' : `Sí, pero escribió «${esc(l)}» (revisar idioma del teclado de la pistola)`) : '—'}</td></tr>`; }).join('')}</tbody></table>${ultimo ? `<p class="si-s">Último leído: «${esc(ultimo)}»${vu ? ` (prueba ${vu.id})` : ' (no es de la hoja de prueba)'}${sufijo && sufijo !== 'Enter' ? ` · La pistola termina con <b>${sufijo === 'Tab' ? 'Tab' : 'nada'}</b> en vez de Enter: el Visor ya lo acepta en esta prueba, pero conviene configurarla con Enter (sufijo CR) desde su manual.` : ''}</p>` : ''}`; };
    const buscarV = (t) => PRUEBAS.find(x => x.txt === t) || PRUEBAS.find(x => x.txt.replace(/\D/g, '') && x.txt.replace(/\D/g, '') === t.replace(/\D/g, '')) || (/PRUEBA/i.test(t) ? PRUEBAS[4] : null);
    let tm = null, sufijo = '';
    const registrar = (como) => { clearTimeout(tm); const t = inp.value.trim(); inp.value = ''; if (!t) return; if (!sufijo) sufijo = como; const v = buscarV(t); if (v) leidas.set(v.id, t); pintar(t, v); };
    /* la pistola termina con Enter, con Tab o sin nada: se aceptan los tres (sin nada = deja de escribir 250 ms) */
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); registrar(e.key === 'Enter' ? 'Enter' : 'Tab'); } });
    inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => registrar('nada'), 250); });
    pintar(''); setTimeout(() => inp.focus(), 50); return ov;
  }
  window.SAR_Bultos = { consultarTodosBultos, invalidarCacheBultos, escribirBultosEnLotes, descubrirDescendientesBFS, intercalarSubcajasYUnidades, htmlTarjeta3erNivel, actualizarTarjeta3erNivel, estadoGuiaInterior, ejemploGuiaEmpaque, htmlGuiaEmpaque, actualizarGuiaInterior, resumenEmpaqueExplicito, formatoInteriorPorDefecto, calcularPlanDesgloseFijo, editarDesgloseTanda, bodegaActualDe, ubicacionActualDe, codigoSARValido, normalizarFormato, formatoPreferido, guardarFormatoPreferido, formatoSugeridoPara, dividirPorFormato, code128Auto, barrasSVGAuto, qrSVG, esAnulado: anulado, mensajeAnulado, buscarTandasActivas, agregarInteriores, anularBultos, reemplazarTanda, modalModificarInteriores, agruparTandasEtiquetas, subtituloInterioresModal, modalAnularTanda, modalConfigurarZebras, actualizarFichaProducto, crearEntrega, cambiaLoteEntrega, armarGrupoBultosCaja, armarUnidadesSueltas, esImpresa, anulado, resumenImpresionCaja, modalSeleccionImpresion, prefAgregar, reasignarLote, moverLote, unidadesEtiquetas, esTag, avisoTag, esUnidad, uds, foliosPosibles, leerLeido, sacarUnidades, eventoCaja, corregirQueda, marcarVacia, volverACerrada, topeCaja, rechazoSacar, fefo, vencida, armarUnidad, filaEvento, docEvento, abiertaInfo, fechaEtiqueta, lineaOrigen, htmlVistaPreviaEtiqueta, reservarFolios, reservarTramo, quedanReservados, leerCajasTx, buscarFoliosActivosParaConciliar, leerCajasConciliacionTx, leerConCamara, leer, sacar, probarPistola, hojaPrueba, code39, i2de5, planCajas, registrarConteo, diferencias, enLote, porOC, abrirEtiquetas, editar, imprimir, marcarImpresas, estadoImp, estadoOC, faltantesOC, desdeRecepcion, repartirEnCajas, cargarQR, matrizQR, abrir, etiquetar, escanear, ofrecerRecepcion, pdf, crear, listar, sugerirPorCaja, repartirCajas, folioDe, digitos, resumirConteo, ultimosIngresosDe, cargarUltimosIngresos, registrarUltimoIngreso, marcarIngresoImpreso, renderBloqueUltimosIngresos };
  if (typeof module !== 'undefined' && module.exports) module.exports = window.SAR_Bultos;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : { body: null, addEventListener() {} });
