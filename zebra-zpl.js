/* ==========================================================================
   ZEBRA ZPL · GENERADOR PURO DE ETIQUETAS (v21.345, DECISIONES 4.375)
   100% puro y testeable en Node sin DOM. Soporta 203 dpi (Zebra ZD230) y 300 dpi,
   en formatos 100×60 mm (con QR + logo ^GFA + Code 128) y 50×30 mm (Code 128
   compacto sin QR, quiet zone >= 28 dots / 3,5 mm a 203 dpi), UTF-8 (^CI28),
   sanitización estricta de caracteres de control ZPL (^ y ~), copias (^PQ) y
   calibración fina (^LS / ^LT).
   ========================================================================== */
(function (w) {
  'use strict';

  const URL_APP = 'https://sarinventario.web.app/';

  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  /** Normaliza DPI soportados: 203 (ZD230 por defecto) o 300. */
  function normalizarDpi(dpi) {
    return Number(dpi) === 300 ? 300 : 203;
  }

  /** Normaliza formato de etiqueta: '100x60' (default) o '50x30'. */
  function normalizarFormato(fmt) {
    return String(fmt || '').trim().toLowerCase() === '50x30' ? '50x30' : '100x60';
  }

  /** Convierte milímetros a dots enteros exactos (a 203 dpi usa 8 dots/mm para 100x60 -> 800x480 y 50x30 -> 400x240). */
  function mmADots(mm, dpi) {
    const d = normalizarDpi(dpi);
    const factor = d === 300 ? (300 / 25.4) : 8;
    return Math.round(num(mm) * factor);
  }

  /** Dimensiones exactas de etiqueta (^PW y ^LL) en dots según formato y DPI. */
  function dimensiones(formato, dpi) {
    const fmt = normalizarFormato(formato);
    const d = normalizarDpi(dpi);
    if (fmt === '50x30') {
      return d === 300
        ? { pw: 591, ll: 354, quietZoneMinDots: 42 }
        : { pw: 400, ll: 240, quietZoneMinDots: 28 };
    }
    return d === 300
      ? { pw: 1181, ll: 709, quietZoneMinDots: 42 }
      : { pw: 800, ll: 480, quietZoneMinDots: 28 };
  }

  /** Sanitiza texto libre para ZPL: elimina ^, ~ y controles ASCII para impedir inyección o quiebre de comandos. */
  function limpiarZPL(txt, maxLen) {
    let s = String(txt == null ? '' : txt)
      .replace(/[\^~]/g, ' ')
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (maxLen && s.length > maxLen) {
      s = s.slice(0, Math.max(1, maxLen - 1)).trimEnd() + '…';
    }
    return s;
  }

  /** Sanitiza texto para código de barras Code 128 (ASCII imprimible sin ^ ni ~). */
  function limpiarCodigo(txt, maxLen) {
    let s = String(txt == null ? '' : txt)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[\^~]/g, '')
      .replace(/[^\x20-\x7E]/g, '')
      .trim();
    if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
    return s;
  }

  /** Formato fecha dd-mm-aaaa para lectura humana en bodega. */
  function fechaCL(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s || /^(N\/A|NA|S\/L|SL)$/i.test(s)) return '';
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    m = /^(\d{4})-(\d{2})$/.exec(s);
    if (m) return `${m[2]}/${m[1]}`;
    return s;
  }

  function fechaIngresoDe(b) {
    const f = String((b && (b.fechaRecepcion || b.fechaIngreso)) || '').trim();
    if (f) return fechaCL(f.slice(0, 10));
    const c = String((b && (b.creadoEn || b.en)) || '').trim();
    return c ? fechaCL(c.slice(0, 10)) : '';
  }

  /** Oscuridad / quemado térmico ZPL (~SD00 a ~SD30). Devuelve null si no se indicó explícitamente. */
  function clampOscuridad(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(30, Math.round(n)));
  }
  /** Velocidad de impresión ZPL (^PR2 a ^PR6 ips en Zebra ZD230; 2 ips = 5,0 cm/s). Devuelve null si no se indicó. */
  function clampVelocidad(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(2, Math.min(6, Math.round(n)));
  }
  function calidadZPL(o) {
    const osc = clampOscuridad(o && o.oscuridad);
    const vel = clampVelocidad(o && o.velocidad);
    return {
      osc,
      vel,
      sd: osc != null ? `~SD${String(osc).padStart(2, '0')}` : '',
      pr: vel != null ? `^PR${vel}` : ''
    };
  }

  function codigoSARValido(v) {
    const s = limpiarZPL(v, 24).toUpperCase();
    if (!s || /^(#N\/A|N\/A|NA|S\/C|SIN CODIGO|-|—)$/.test(s)) return '';
    return s;
  }

  function bodegaDe(b) {
    return limpiarZPL((b && (b.bodegaActual || b.bodega)) || '', 36);
  }

  function loteDe(b) {
    const t = limpiarZPL(b && b.lote, 40).toUpperCase();
    return (!t || /^(N\/A|NA|SL|S\/L|SIN LOTE)$/.test(t)) ? 'S/L' : t;
  }

  function esUnidad(b) {
    return !!(b && (b.nivel === 'unidad' || /^UNI-/i.test(String(b.folio || ''))));
  }

  function esInterior(b) {
    return !!(b && b.nivel === 'interior');
  }

  function clampOffset(v) {
    const n = Math.round(num(v));
    return Math.max(-120, Math.min(120, n));
  }

  function clampCopias(v) {
    const n = Math.floor(num(v));
    return Math.max(1, Math.min(999, n || 1));
  }

  /** Rasteriza el emblema institucional monocromo (assets/logo/marca-monocromo.svg: hexágono + cruz) en ^GFA.
   *  compacto = true: versión 24×24 dots (3 mm a 203 dpi) / 40×40 dots (300 dpi) para cabecera 50×30 mm. */
  const _logoCache = {};
  function logoGFA(dpi, compacto) {
    const d = normalizarDpi(dpi);
    const key = d + (compacto ? '_c' : '');
    if (_logoCache[key]) return _logoCache[key];
    const side = compacto ? (d === 300 ? 40 : 24) : (d === 300 ? 72 : 48); // múltiplo exacto de 8
    const bytesRow = side / 8;
    const totalBytes = bytesRow * side;
    const hexRows = [];
    // Polígono del SVG 200x200: hexágono regular vertical centrado en (100,100), R=88
    const dentroHex = (x, y) => {
      const dx = Math.abs(x - 100);
      const dy = Math.abs(y - 100);
      if (dx > 78 || dy > 90) return false;
      // Arista inclinada: dy <= 90 - (44 / 78) * dx
      return dy <= (90 - (44 / 78) * dx);
    };
    const dentroCruz = (x, y) => {
      const vBar = x >= 88 && x <= 112 && y >= 62 && y <= 138;
      const hBar = x >= 62 && x <= 138 && y >= 88 && y <= 112;
      return vBar || hBar;
    };
    for (let r = 0; r < side; r++) {
      let rowHex = '';
      const sy = ((r + 0.5) / side) * 200;
      for (let bx = 0; bx < bytesRow; bx++) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit++) {
          const c = bx * 8 + bit;
          const sx = ((c + 0.5) / side) * 200;
          const on = dentroHex(sx, sy) && !dentroCruz(sx, sy);
          if (on) byteVal |= (1 << (7 - bit));
        }
        rowHex += byteVal.toString(16).toUpperCase().padStart(2, '0');
      }
      hexRows.push(rowHex);
    }
    const gfa = `^GFA,${totalBytes},${totalBytes},${bytesRow},${hexRows.join('')}`;
    _logoCache[key] = { gfa, side, bytesRow, totalBytes };
    return _logoCache[key];
  }

  /** Estima módulos Code 128 Auto (Subset B + Subset C en pares numéricos) para calcular quiet zone real en dots. */
  function estimarModulosCode128(txt) {
    const s = limpiarCodigo(txt, 32);
    if (!s) return 35;
    let i = 0, modo = 'B', codigos = 1; // start
    while (i < s.length) {
      let dig = 0;
      while (i + dig < s.length && s[i + dig] >= '0' && s[i + dig] <= '9') dig++;
      if (modo === 'B' && dig >= 4) {
        codigos++; // switch C
        modo = 'C';
        const pares = Math.floor(dig / 2);
        codigos += pares;
        i += pares * 2;
      } else if (modo === 'C' && dig >= 2) {
        const pares = Math.floor(dig / 2);
        codigos += pares;
        i += pares * 2;
      } else {
        if (modo === 'C') { codigos++; modo = 'B'; }
        codigos++;
        i++;
      }
    }
    // +1 checksum (11 mod) + stop (13 mod)
    return (codigos + 1) * 11 + 13;
  }

  function lineaOrigen(b) {
    const p = [];
    const oc = limpiarZPL(b && b.oc, 28);
    const rec = limpiarZPL(b && b.rec, 24);
    const prov = limpiarZPL(b && b.proveedor, 48);
    if (oc) p.push('OC ' + oc);
    if (rec) p.push(rec);
    if (prov) p.push(prov);
    return p.join(' · ');
  }

  /** Genera comando ZPL completo para 1 etiqueta 100×60 mm. */
  function generarEtiqueta100x60(b, opc) {
    const o = opc || {};
    const dpi = normalizarDpi(o.dpi);
    const dim = dimensiones('100x60', dpi);
    const offX = clampOffset(o.offsetX);
    const offY = clampOffset(o.offsetY);
    const copias = clampCopias(o.copias);
    const sc = (v) => mmADots(v, dpi);
    const incBod = Boolean(o.incluirBodega || (b && b.incluirBodega === true));

    const folio = limpiarCodigo((b && b.folio) || 'BUL-2026-000001', 28);
    const nombre = limpiarZPL((b && b.nombre) || 'INSUMO SIN NOMBRE', 96).toUpperCase();
    const sar = codigoSARValido(b && b.codigoSAR);
    const lote = loteDe(b);
    const esSL = lote === 'S/L';
    const vence = fechaCL(b && b.vence);
    const fIng = fechaIngresoDe(b);
    const bodImp = incBod ? bodegaDe(b) : '';
    const cant = Math.max(0, Math.floor(num(b && (b.inicial != null ? b.inicial : b.contenido))));
    const interior = esInterior(b);
    const unidad = esUnidad(b);
    const abierta = String((b && b.estado) || '').toUpperCase() === 'ABIERTA';
    const nIdx = Math.max(1, Math.floor(num(b && b.n) || 1));
    const deIdx = Math.max(nIdx, Math.floor(num(b && b.de) || 1));
    const padreFol = limpiarCodigo(b && b.padre, 28);
    const padreN = Math.max(1, Math.floor(num(b && b.padreN) || 1));
    const padreDe = Math.max(padreN, Math.floor(num(b && b.padreDe) || 1));
    const ocTxt = limpiarZPL(b && b.oc, 24);
    const orgTxt = lineaOrigen(b);

    const etqTipo = unidad
      ? 'UNIDAD'
      : (interior
        ? `CAJA ${padreN}/${padreDe} · INT${abierta ? ' · ABIERTA' : ''}`
        : (abierta ? 'CAJA · ABIERTA' : 'CAJA'));
    const etqIndice = interior ? `INT ${nIdx}/${deIdx}` : `${nIdx} / ${deIdx}`;

    // Detalle derecho junto a cantidad grande
    let det1 = '', det2 = '';
    if (unidad) {
      det1 = padreFol ? (b && b.enCaja ? `Va dentro de ${padreFol}` : `De ${padreFol}`) : 'Unidad suelta (sin caja)';
      det2 = (fIng ? `Emitida ${fIng}` : '') + (bodImp ? (fIng ? ' · ' : '') + bodImp : '');
    } else if (interior) {
      det1 = `Va dentro de ${padreFol || 'caja madre'}${abierta ? ' (abierta)' : ''}`;
      det2 = `INT ${nIdx}/${deIdx}` + (bodImp ? ' · ' + bodImp : '');
    } else {
      if (b && b.estructuraTexto) det1 = '= ' + limpiarZPL(b.estructuraTexto, 40);
      else if (b && num(b.subcajas) > 0) det1 = `= ${Math.floor(num(b.subcajas))} int. x ${Math.floor(num(b.porSubcaja))} u.`;
      else det1 = `${Math.floor(num((b && b.porCaja) || cant))} u./caja · ${deIdx} caja${deIdx === 1 ? '' : 's'}`;
      const totG = Math.floor(num((b && b.totalGrupo) || cant));
      det2 = `Total: ${totG} u.` + (bodImp ? ' · ' + bodImp : '');
    }

    // Línea Lote / Vencimiento: si es S/L refuerza fecha de ingreso y OC para identificación
    const izqLote = esSL
      ? `Lote S/L${fIng ? ' · Ing ' + fIng : ''}${ocTxt ? ' · OC ' + ocTxt : ''}`
      : `Lote ${lote}`;
    const derVto = vence ? `Vence ${vence}` : 'Sin vencimiento';

    // Logo ^GFA (6x6 mm) en esquina superior izquierda
    const logo = logoGFA(dpi);

    // Code 128 nativo: quiet zone >= 28 dots (3.5 mm a 203 dpi; 42 dots a 300 dpi)
    const modEst = estimarModulosCode128(folio);
    const xBar = Math.max(dim.quietZoneMinDots, sc(4));
    const maxAnchoBar = sc(74) - dim.quietZoneMinDots; // deja espacio limpio antes del QR en x=79mm
    let by = Math.floor(maxAnchoBar / modEst);
    by = Math.max(dpi === 300 ? 2 : 2, Math.min(dpi === 300 ? 4 : 3, by));
    const hBar = sc(10.5);
    const qrMag = dpi === 300 ? 6 : 4;
    const qrUrl = `${URL_APP}#bulto=${folio}`;

    const nomTam = nombre.length > 48 ? sc(3.5) : sc(4.2);
    const cal = calidadZPL(o);
    const lineas = [
      cal.sd,
      '^XA',
      '^CI28',
      cal.pr,
      `^PW${dim.pw}`,
      `^LL${dim.ll}`,
      '^LH0,0',
      `^LS${offX}`,
      `^LT${offY}`,
      // Logo Visor + cabecera
      `^FO${sc(3)},${sc(1.8)}${logo.gfa}^FS`,
      sar
        ? `^FO${sc(11)},${sc(1.8)}^A0N,${sc(3.6)},${sc(3.6)}^FB${sc(54)},1,0,C,0^FD${sar}^FS`
        : `^FO${sc(11)},${sc(2.2)}^A0N,${sc(3.2)},${sc(3.2)}^FB${sc(54)},1,0,C,0^FDVISOR LOGISTICO SAR^FS`,
      fIng
        ? `^FO${sc(11)},${sc(6.0)}^A0N,${sc(2.7)},${sc(2.7)}^FB${sc(54)},1,0,C,0^FDRECIBIDO ${fIng}^FS`
        : '',
      `^FO${sc(64)},${sc(1.6)}^A0N,${sc(2.6)},${sc(2.6)}^FB${sc(33)},1,0,R,0^FD${limpiarZPL(etqTipo, 28)}^FS`,
      `^FO${sc(64)},${sc(5.0)}^A0N,${sc(4.4)},${sc(4.4)}^FB${sc(33)},1,0,R,0^FD${limpiarZPL(etqIndice, 16)}^FS`,
      `^FO${sc(3)},${sc(10.5)}^GB${sc(94)},${sc(0.4)},${sc(0.4)}^FS`,
      // Nombre del producto (máx 2 líneas)
      `^FO${sc(3)},${sc(12.2)}^A0N,${nomTam},${nomTam}^FB${sc(94)},2,${sc(0.5)},L,0^FD${nombre}^FS`,
      // Lote + Vencimiento
      `^FO${sc(3)},${sc(22.2)}^A0N,${sc(2.8)},${sc(2.8)}^FB${sc(66)},1,0,L,0^FD${limpiarZPL(izqLote, 54)}^FS`,
      `^FO${sc(69)},${sc(22.2)}^A0N,${sc(2.8)},${sc(2.8)}^FB${sc(28)},1,0,R,0^FD${limpiarZPL(derVto, 24)}^FS`,
      // Cantidad grande + detalle derecho
      `^FO${sc(3)},${sc(27.0)}^A0N,${sc(8.2)},${sc(8.2)}^FD${cant} u.^FS`,
      det1 ? `^FO${sc(36)},${sc(27.6)}^A0N,${sc(2.9)},${sc(2.9)}^FB${sc(61)},1,0,R,0^FD${limpiarZPL(det1, 44)}^FS` : '',
      det2 ? `^FO${sc(36)},${sc(31.6)}^A0N,${sc(2.8)},${sc(2.8)}^FB${sc(61)},1,0,R,0^FD${limpiarZPL(det2, 44)}^FS` : '',
      // Línea OC / REC / Proveedor
      orgTxt ? `^FO${sc(3)},${sc(36.8)}^A0N,${sc(2.6)},${sc(2.6)}^FB${sc(74)},1,0,L,0^FD${limpiarZPL(orgTxt, 56)}^FS` : '',
      // Code 128 nativo (auto Subset B/C) con quiet zone >= 28 dots
      `^FO${xBar},${sc(41.5)}^BY${by},2,${hBar}^BCN,${hBar},N,N,N,A^FD${folio}^FS`,
      `^FO${xBar},${sc(53.2)}^A0N,${sc(3.0)},${sc(3.0)}^FB${sc(72)},1,0,L,0^FD${folio}^FS`,
      // QR nativo derecha inferior
      `^FO${sc(79.5)},${sc(39.0)}^BQN,2,${qrMag}^FDLA,${limpiarCodigo(qrUrl, 120)}^FS`,
      `^PQ${copias},0,1,Y`,
      '^XZ'
    ].filter(Boolean);

    return {
      zpl: lineas.join('\n'),
      formato: '100x60',
      dpi,
      pw: dim.pw,
      ll: dim.ll,
      quietZoneDots: xBar,
      copias,
      folio
    };
  }

  /** Recorta limpiamente un texto para que nunca desborde las 2 líneas de ^FB en 50×30 mm (evita sobreimpresión ZPL). */
  function truncarNombre50(texto, maxChars) {
    const t = limpiarZPL(String(texto || '').toUpperCase(), 200);
    const lim = Math.max(12, Math.floor(num(maxChars) || 54));
    if (t.length <= lim) return t;
    const corte = t.slice(0, lim - 3);
    const ultEsp = corte.lastIndexOf(' ');
    const base = ultEsp > Math.floor(lim * 0.55) ? corte.slice(0, ultEsp) : corte;
    return base.trim() + '...';
  }

  /**
   * Genera comando ZPL completo para 1 etiqueta compacta 50×30 mm (Code 128 nativo, SIN QR).
   * v21.349: grilla vertical estricta en 4 bandas (Y fijo, separación >= 5 dots, fuentes críticas >= 18 dots a 203 dpi,
   * margen lateral simétrico 26 dots / 3,2 mm y pre-truncado a 2 líneas para cero solapamientos).
   */
  function generarEtiqueta50x30(b, opc) {
    const o = opc || {};
    const dpi = normalizarDpi(o.dpi);
    const dim = dimensiones('50x30', dpi);
    const offX = clampOffset(o.offsetX);
    const offY = clampOffset(o.offsetY);
    const copias = clampCopias(o.copias);
    const dt = (d203) => (dpi === 203 ? d203 : Math.round(d203 * dpi / 203));
    const incBod = Boolean(o.incluirBodega || (b && b.incluirBodega === true));

    const folio = limpiarCodigo((b && b.folio) || 'BUL-2026-000001', 28);
    const nombre = truncarNombre50((b && b.nombre) || 'INSUMO SIN NOMBRE', 54);
    const sar = codigoSARValido(b && b.codigoSAR);
    const lote = loteDe(b);
    const esSL = lote === 'S/L';
    const vence = fechaCL(b && b.vence);
    const fIng = fechaIngresoDe(b);
    const bodImp = incBod ? bodegaDe(b) : '';
    const cant = Math.max(0, Math.floor(num(b && (b.inicial != null ? b.inicial : b.contenido))));
    const interior = esInterior(b);
    const unidad = esUnidad(b);
    const nIdx = Math.max(1, Math.floor(num(b && b.n) || 1));
    const deIdx = Math.max(nIdx, Math.floor(num(b && b.de) || 1));
    const padreFol = limpiarCodigo(b && b.padre, 28);

    const cabIzq = sar || (unidad ? 'UNIDAD' : 'BULTO');
    const cabDer = interior
      ? `${cant} u. · INT ${nIdx}/${deIdx}`
      : (unidad ? '1 u. · UNI' : `${cant} u. · ${nIdx}/${deIdx}`);

    const izqMeta = esSL
      ? `S/L${fIng ? ' · ' + fIng : ''}${bodImp ? ' · ' + bodImp : ''}`
      : `L: ${lote}${bodImp ? ' · ' + bodImp : ''}`;
    const derMeta = vence ? `V: ${vence}` : 'Sin vto';
    const subInt = (interior || unidad) && padreFol ? `Va dentro de ${padreFol}` : '';

    // Code 128 a ancho completo respetando quiet zone >= 28 dots (3.5 mm a 203 dpi) a ambos lados
    const modEst = estimarModulosCode128(folio);
    const anchoUtil = dim.pw - 2 * dim.quietZoneMinDots;
    let by = Math.floor(anchoUtil / modEst);
    by = Math.max(1, Math.min(dpi === 300 ? 3 : 2, by));
    const anchoBar = modEst * by;
    const xBar = Math.max(dim.quietZoneMinDots, Math.floor((dim.pw - anchoBar) / 2));
    const qzReal = Math.min(xBar, dim.pw - (xBar + anchoBar));

    // Logo monocromo compacto (24×24 dots a 203 dpi = 3×3 mm) con margen lateral simétrico de 26 dots (3.25 mm)
    const logoC = logoGFA(dpi, true);
    const lhX = offX > 0 ? offX : 0;
    const lhY = offY > 0 ? offY : 0;
    const lsNeg = offX < 0 ? offX : 0;
    const ltNeg = offY < 0 ? offY : 0;
    const xMargen = dt(26);   // 26 dots a 203 dpi (margen derecho 400 - (26+348) = 26 dots)
    const wUtil = dt(348);

    // Banda 4 dinámica según presencia de "Va dentro de ..." (sin pisar código de barras, folio ni borde Y <= 232)
    const ySub = dt(113);
    const yBar = subInt ? dt(136) : dt(118);
    const hBar = subInt ? dt(62) : dt(78);
    const yFol = dt(204);
    const cal = calidadZPL(o);

    const lineas = [
      cal.sd,
      '^XA',
      '^CI28',
      cal.pr,
      `^PW${dim.pw}`,
      `^LL${dim.ll}`,
      `^LH${lhX},${lhY}`,
      `^LS${lsNeg}`,
      `^LT${ltNeg}`,
      // Banda 1 (Y 6..35): logo + SAR/tipo + badge de unidades (>= 20 dots)
      `^FO${xMargen},${dt(6)}${logoC.gfa}^FS`,
      `^FO${dt(56)},${dt(8)}^A0N,${dt(20)},${dt(20)}^FB${dt(152)},1,0,L,0^FD${limpiarZPL(cabIzq, 14)}^FS`,
      `^FO${dt(212)},${dt(8)}^A0N,${dt(20)},${dt(20)}^FB${dt(162)},1,0,R,0^FD${limpiarZPL(cabDer, 18)}^FS`,
      `^FO${xMargen},${dt(33)}^GB${wUtil},${dt(2)},${dt(2)}^FS`,
      // Banda 2 (Y 40..82): nombre pre-truncado estrictamente a máx. 2 líneas (gap 5 dots bajo regla)
      `^FO${xMargen},${dt(40)}^A0N,${dt(20)},${dt(19)}^FB${wUtil},2,${dt(2)},L,0^FD${nombre}^FS`,
      // Banda 3 (Y 88..107): Lote y Vencimiento en dos columnas con separación horizontal de 6 dots (>= 19 dots)
      `^FO${xMargen},${dt(88)}^A0N,${dt(19)},${dt(18)}^FB${dt(196)},1,0,L,0^FD${limpiarZPL(izqMeta, 21)}^FS`,
      `^FO${dt(228)},${dt(88)}^A0N,${dt(19)},${dt(18)}^FB${dt(146)},1,0,R,0^FD${limpiarZPL(derMeta, 14)}^FS`,
      // Banda 4a (Y 113..131, opcional): pertenencia a caja madre (>= 18 dots, gap 6 dots bajo Banda 3)
      subInt ? `^FO${xMargen},${ySub}^A0N,${dt(18)},${dt(16)}^FB${wUtil},1,0,L,0^FD${limpiarZPL(subInt, 32)}^FS` : '',
      // Banda 4b (Y 136..198 o 118..196): Code 128 nativo sin QR (gap >= 5 dots arriba y >= 6 dots abajo)
      `^FO${xBar},${yBar}^BY${by},2,${hBar}^BCN,${hBar},N,N,N,A^FD${folio}^FS`,
      // Banda 4c (Y 204..224 <= 232): folio humano centrado (>= 20 dots)
      `^FO0,${yFol}^A0N,${dt(20)},${dt(20)}^FB${dim.pw},1,0,C,0^FD${folio}^FS`,
      `^PQ${copias},0,1,Y`,
      '^XZ'
    ].filter(Boolean);

    return {
      zpl: lineas.join('\n'),
      formato: '50x30',
      dpi,
      pw: dim.pw,
      ll: dim.ll,
      quietZoneDots: Math.max(0, qzReal),
      copias,
      folio
    };
  }

  /** Genera ZPL para una sola etiqueta según formato ('100x60' o '50x30'). */
  function generarEtiqueta(b, opc) {
    const fmt = normalizarFormato(opc && opc.formato);
    return fmt === '50x30' ? generarEtiqueta50x30(b, opc) : generarEtiqueta100x60(b, opc);
  }

  /** Genera ZPL combinado para una lista de bultos del mismo formato. */
  function generarLote(lista, opc) {
    const o = opc || {};
    const fmt = normalizarFormato(o.formato);
    const dpi = normalizarDpi(o.dpi);
    const arr = Array.isArray(lista) ? lista.filter(Boolean) : [];
    if (!arr.length) throw new Error('No hay etiquetas para generar ZPL.');
    const items = arr.map(b => generarEtiqueta(b, { ...o, formato: fmt, dpi }));
    return {
      zpl: items.map(x => x.zpl).join('\n'),
      cantidad: items.length,
      formato: fmt,
      dpi,
      quietZoneDots: Math.min(...items.map(x => x.quietZoneDots))
    };
  }

  /** Genera etiqueta física de identificación para pegar encima de cada Zebra USB (S/N, tamaño de rollo y alias). */
  function generarEtiquetaIdentificacion(uid, opc) {
    const o = opc || {};
    const fmt = normalizarFormato(o.formato);
    const dpi = normalizarDpi(o.dpi);
    const dim = dimensiones(fmt, dpi);
    const offX = clampOffset(o.offsetX);
    const offY = clampOffset(o.offsetY);
    const sc = (v) => mmADots(v, dpi);
    const uidLimpio = limpiarCodigo(uid || 'ZEBRA-USB', 28);
    const alias = limpiarZPL(o.alias || (fmt === '50x30' ? 'Zebra Pequeña 50x30' : 'Zebra Grande 100x60'), 36);
    const rolloTxt = fmt === '50x30' ? 'ROLLO 50 x 30 mm' : 'ROLLO 100 x 60 mm';
    const modeloTxt = `ZEBRA ZD230 · ${dpi} dpi`;

    const cal = calidadZPL(o);
    if (fmt === '50x30') {
      const logoC = logoGFA(dpi, true);
      const modEst = estimarModulosCode128(uidLimpio);
      const by = Math.max(1, Math.min(2, Math.floor((dim.pw - 2 * dim.quietZoneMinDots) / modEst)));
      const xBar = Math.max(dim.quietZoneMinDots, Math.floor((dim.pw - modEst * by) / 2));
      const lhX = offX > 0 ? offX : 0;
      const lhY = offY > 0 ? offY : 0;
      const lsNeg = offX < 0 ? offX : 0;
      const ltNeg = offY < 0 ? offY : 0;
      const xMargen = sc(3.2);   // 26 dots a 203 dpi (margen izquierdo seguro simétrico)
      const wUtil = sc(43.6);    // 349 dots
      return [
        cal.sd,
        '^XA',
        '^CI28',
        cal.pr,
        `^PW${dim.pw}`,
        `^LL${dim.ll}`,
        `^LH${lhX},${lhY}`,
        `^LS${lsNeg}`,
        `^LT${ltNeg}`,
        `^FO${xMargen},${sc(0.9)}${logoC.gfa}^FS`,
        `^FO${sc(7.0)},${sc(1.3)}^A0N,${sc(2.4)},${sc(2.4)}^FB${sc(39.8)},1,0,L,0^FD${modeloTxt}^FS`,
        `^FO${xMargen},${sc(4.5)}^GB${wUtil},${sc(0.3)},${sc(0.3)}^FS`,
        `^FO${xMargen},${sc(5.3)}^A0N,${sc(2.9)},${sc(2.9)}^FB${wUtil},1,0,C,0^FD${rolloTxt}^FS`,
        `^FO${xMargen},${sc(9.2)}^A0N,${sc(2.4)},${sc(2.4)}^FB${wUtil},1,0,C,0^FD${alias}^FS`,
        `^FO${xMargen},${sc(12.2)}^A0N,${sc(2.4)},${sc(2.4)}^FB${wUtil},1,0,C,0^FDS/N: ${uidLimpio}^FS`,
        `^FO${xBar},${sc(16.0)}^BY${by},2,${sc(7.5)}^BCN,${sc(7.5)},N,N,N,A^FD${uidLimpio}^FS`,
        `^FO0,${sc(25.2)}^A0N,${sc(2.2)},${sc(2.2)}^FB${dim.pw},1,0,C,0^FDVISOR LOGISTICO SAR^FS`,
        '^PQ1,0,1,Y',
        '^XZ'
      ].filter(Boolean).join('\n');
    }

    const logo = logoGFA(dpi);
    const modEst = estimarModulosCode128(uidLimpio);
    const by = Math.max(2, Math.min(3, Math.floor((dim.pw - 2 * dim.quietZoneMinDots) / modEst)));
    const xBar = Math.max(dim.quietZoneMinDots, Math.floor((dim.pw - modEst * by) / 2));
    return [
      cal.sd,
      '^XA',
      '^CI28',
      cal.pr,
      `^PW${dim.pw}`,
      `^LL${dim.ll}`,
      '^LH0,0',
      `^LS${offX}`,
      `^LT${offY}`,
      `^FO${sc(3)},${sc(2.5)}${logo.gfa}^FS`,
      `^FO${sc(12)},${sc(3.0)}^A0N,${sc(3.8)},${sc(3.8)}^FB${sc(84)},1,0,L,0^FD${modeloTxt}^FS`,
      `^FO${sc(12)},${sc(7.6)}^A0N,${sc(2.8)},${sc(2.8)}^FB${sc(84)},1,0,L,0^FDVISOR LOGISTICO SAR · ETIQUETA DE IDENTIFICACION^FS`,
      `^FO${sc(3)},${sc(12.2)}^GB${sc(94)},${sc(0.4)},${sc(0.4)}^FS`,
      `^FO${sc(3)},${sc(15.0)}^A0N,${sc(6.0)},${sc(6.0)}^FB${sc(94)},1,0,C,0^FD${rolloTxt}^FS`,
      `^FO${sc(3)},${sc(23.5)}^A0N,${sc(4.4)},${sc(4.4)}^FB${sc(94)},1,0,C,0^FD${alias}^FS`,
      `^FO${sc(3)},${sc(30.5)}^A0N,${sc(4.0)},${sc(4.0)}^FB${sc(94)},1,0,C,0^FDS/N: ${uidLimpio}^FS`,
      `^FO${xBar},${sc(38.0)}^BY${by},2,${sc(11.0)}^BCN,${sc(11.0)},N,N,N,A^FD${uidLimpio}^FS`,
      `^FO0,${sc(51.5)}^A0N,${sc(3.0)},${sc(3.0)}^FB${dim.pw},1,0,C,0^FD${uidLimpio}^FS`,
      '^PQ1,0,1,Y',
      '^XZ'
    ].filter(Boolean).join('\n');
  }

  const API = {
    normalizarDpi,
    normalizarFormato,
    clampOscuridad,
    clampVelocidad,
    mmADots,
    dimensiones,
    limpiarZPL,
    limpiarCodigo,
    logoGFA,
    estimarModulosCode128,
    generarEtiqueta100x60,
    generarEtiqueta50x30,
    generarEtiqueta,
    generarLote,
    generarEtiquetaIdentificacion
  };

  w.SAR_ZebraZPL = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
