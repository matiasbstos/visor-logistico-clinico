/* ==========================================================================
   LECTOR DE DOCUMENTOS (v20.39) — "Orden de compra de Mercado Público" (PDF)
   --------------------------------------------------------------------------
   Cada tipo de documento tiene su propio lector, porque cada emisor (Mercado Público,
   cada proveedor para guías y facturas) distribuye la información distinto. Un lector:
     1. reconoce el documento (`reconoce(texto)`),
     2. extrae los datos (`extraer(items)`) y
     3. NUNCA guarda nada solo: el resultado se muestra en una pantalla de revisión
        donde la persona corrige y confirma.
   Hoy: OC_MP (orden de compra de Mercado Público). Guías/facturas se agregan después
   como nuevos lectores en `LECTORES`.

   Entrada de `extraer`: elementos de texto del PDF [{str, x, y}] con y creciente hacia abajo
   (así los entrega `leerArchivo`, que usa pdf.js desde cdnjs).
   ========================================================================== */
(function (window, document) {
    'use strict';

    const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
    const TOL = 3.5;                       // tolerancia vertical para considerar "la misma línea"
    const monto = (s) => { const t = String(s == null ? '' : s).replace(/[^\d,.-]/g, ''); if (!t) return 0; return Number(t.replace(/\./g, '').replace(',', '.')) || 0; };
    const limpiar = (s) => String(s || '').replace(/\s+/g, ' ').trim();

    /** Agrupa elementos en líneas de texto [{y, x, texto, items}] ordenadas. */
    function lineas(items) {
        const orden = [...items].filter(i => limpiar(i.str)).sort((a, b) => a.y - b.y || a.x - b.x);
        const out = [];
        for (const it of orden) {
            const l = out.find(o => Math.abs(o.y - it.y) <= TOL);
            if (l) { l.items.push(it); } else out.push({ y: it.y, items: [it] });
        }
        out.forEach(l => { l.items.sort((a, b) => a.x - b.x); l.x = l.items[0].x; l.texto = limpiar(l.items.map(i => i.str).join(' ')); });
        return out.sort((a, b) => a.y - b.y);
    }
    const fechaISO = (dmy) => { const m = /(\d{2})-(\d{2})-(\d{4})/.exec(dmy || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const MESES_ES = {
        enero: '01', ene: '01', febrero: '02', feb: '02', marzo: '03', mar: '03',
        abril: '04', abr: '04', mayo: '05', may: '05', junio: '06', jun: '06',
        julio: '07', jul: '07', agosto: '08', ago: '08', septiembre: '09', setiembre: '09', sep: '09', sept: '09',
        octubre: '10', oct: '10', noviembre: '11', nov: '11', diciembre: '12', dic: '12'
    };
    const fechaFlexibleISO = (s) => {
        const t = String(s || '').trim(); let m;
        if ((m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
        if ((m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        const norm = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if ((m = /(\d{1,2})\s+(?:de\s+)?([a-z]{3,10})\s+(?:del?\s+)?(\d{4})/.exec(norm))) {
            const mm = MESES_ES[m[2]];
            if (mm) return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
        }
        return '';
    };
    /** Convierte montos chilenos tolerando errores típicos de OCR (ej. "8.900.00", "'195.000", "2.O82.084"). */
    function montoOCR(s) {
        let t = String(s == null ? '' : s).trim();
        if (!t) return 0;
        t = t.replace(/^['"`]+|['"`]+$/g, '').replace(/[Oo]/g, '0').replace(/[lI¡í]/g, '1').replace(/[^\d.,]/g, '');
        if (!t) return 0;
        if (/,\d{1,2}$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.')) || 0;
        if (/\.\d{2}$/.test(t) && !/\.\d{3}$/.test(t)) return Number(t.replace(/\.(?=\d{3}\b)/g, '')) || 0;
        return Number(t.replace(/\./g, '').replace(',', '.')) || 0;
    }

    // ------------------------------------------------------------------
    // Lector: Orden de compra de Mercado Público
    // ------------------------------------------------------------------
    function reconoceOC(texto) {
        const t = String(texto || '');
        if (/FACTU[RH]A\s+(?:(?:NO\s+AFECTA\s+O\s+)?EXENTA\s+)?ELECT[RB][OÓ]NICA/i.test(t)) return false;
        if (reconoceGuiaEnsus(t) || reconoceGuiaSII(t)) return false;
        return /ORDEN DE COMPRA/i.test(t) && /N°\s*:?\s*\d+-\d+-[A-Z]{2}\d{2}/.test(t) && /Cantidad/.test(t);
    }

    function extraerOC(items) {
        const L = lineas(items), T = L.map(l => l.texto), todo = T.join('\n');
        const dato = (re) => { const m = re.exec(todo); return m ? limpiar(m[1]) : ''; };
        const r = { tipo: 'OC_MP', avisos: [] };
        r.numeroOC = dato(/N°\s*:?\s*(\d+-\d+-[A-Z]{2}\d{2})/);
        const iProv = T.findIndex(t => /SEÑOR\s*\(ES\)/i.test(t));
        r.proveedor = iProv >= 0 ? limpiar(T[iProv].replace(/^.*SEÑOR\s*\(ES\)\s*:?/i, '')) : '';
        const rutProv = iProv >= 0 ? /(\d{1,2}\.\d{3}\.\d{3}-[\dkK])/.exec(T.slice(iProv + 1, iProv + 5).join(' ')) : null;
        r.rutProveedor = rutProv ? rutProv[1] : '';
        const fe = /Fecha\s*Envio\s*OC\.?\s*:?\s*(\d{2}-\d{2}-\d{4})(?:\s+(\d{2}:\d{2})(?::\d{2})?)?/i.exec(todo);
        r.emitida = fe ? fechaISO(fe[1]) : ''; r.emitidaHora = fe && fe[2] ? fe[2] : '';
        r.estadoMP = dato(/Estado\s*:\s*([^\n]+)/);
        r.unidadCompra = dato(/Unidad de Compra\s*:\s*([^\n]+)/);
        r.direccionDespacho = dato(/DIRECCION DE DESPACHO\s*:\s*([^\n]+)/);
        r.formaPago = dato(/FORMA DE PAGO\s*:\s*([^\n]+)/);
        r.emailFactura = dato(/EMAIL ENVIO FACTURA\s*:\s*(\S+@\S+)/);
        r.fuenteFinanciamiento = dato(/Fuente Financiamento\s*:\s*(\S+)/);
        // "MEMO N°36-68-5 - COMPRA DE INSUMOS…" o "MEMO°38 - ...": puede traer varios memos y a veces está en la 2.ª hoja
        const mm = /MEMO\s*(?:N\s*)?[°º#]?\s*(\d+(?:\s*[-,/y]\s*\d+)*)(?:\s*-\s*([^\n]+))?/i.exec(todo);
        r.memos = mm ? mm[1].split(/\s*[-,/y]\s*/).filter(Boolean) : [];
        r.memo = r.memos.join('-');
        r.descripcion = mm && mm[2] ? limpiar(mm[2]) : '';
        r.contraparte = dato(/CONTRAPARTE TECNICA\s*:\s*([^\n]+)/);
        r.contacto = dato(/CONTACTO\s*:\s*([^\n]+)/);
        r.horario = dato(/HORARIO\s*:\s*([^\n]+)/);
        r.convenioMarco = /convenio marco/i.test(todo) || /-CM\d{2}$/.test(r.numeroOC);
        // Totales (líneas "Neto $ 620.650", "Total $ 738.562")
        const tot = (palabra) => {
            const re = new RegExp('^' + palabra + '$', 'i');
            for (const l of L) { const k = l.items.findIndex(i => i.x > 380 && re.test(limpiar(i.str))); if (k >= 0) { const resto = l.items.slice(k + 1).map(i => limpiar(i.str)).filter(t => /^[\d.,]+$/.test(t)); if (resto.length) return monto(resto[resto.length - 1]); } }
            return 0;
        };
        r.totalNeto = tot('Neto'); r.iva = tot('19% IVA'); r.total = tot('Total');
        if (!r.iva && r.total && r.totalNeto) r.iva = r.total - r.totalNeto;

        // --- Tabla de productos: columnas según el encabezado ---
        const h = (re) => { for (const l of L) for (const i of l.items) if (re.test(limpiar(i.str))) return i; return null; };
        const hProd = h(/^Producto$/), hCant = h(/^Cantidad(\s*\/)?$/);
        const hEsp = L.flatMap(l => l.items).filter(i => /^Especificaciones$/.test(limpiar(i.str)) && hCant && Math.abs(i.y - hCant.y) <= TOL).sort((a, b) => a.x - b.x);
        const hPrecio = h(/^Precio$/), hTotal = h(/Valor Total/);
        if (!hProd || !hCant || !hPrecio || !hTotal) { r.avisos.push('No se reconoció la tabla de productos: ingrésalos a mano.'); r.lineas = []; return r; }
        const yH = Math.max(hCant.y, hPrecio.y, hTotal.y) + 18;          // bajo las dos líneas del encabezado
        const finTabla = L.find(l => l.y > yH && l.items.some(i => /^Orden de Compra/.test(limpiar(i.str)) && i.x > 250));
        const finNeto = L.find(l => l.y > yH && l.items.some(i => /^Neto$/i.test(limpiar(i.str)) && i.x > 380));   // formato "compra ágil": sin pie "Orden de Compra…"
        const yFin = finTabla ? finTabla.y - 1 : finNeto ? finNeto.y - 2 : Infinity;
        const xProd = hProd.x, xCant = hCant.x, xEspC = hEsp[0] ? hEsp[0].x : xCant + 45, xPrecio = hPrecio.x - 12;
        const enTabla = items.filter(i => i.y >= yH - 12 && i.y < yFin && limpiar(i.str));
        // Filas: cada cantidad entera en la columna "Cantidad" inicia un producto
        const starts = enTabla.filter(i => i.x >= xCant - 6 && i.x < xEspC - 6 && /^\d+(\s+[A-Za-zÁÉÍÓÚáéíóú.]+)?$/.test(limpiar(i.str)) && i.y >= yH - 12).sort((a, b) => a.y - b.y);
        r.lineas = starts.map((s, k) => {
            const y0 = s.y - TOL, y1 = k + 1 < starts.length ? starts[k + 1].y - TOL : yFin;
            const fila = enTabla.filter(i => i.y >= y0 && i.y < y1);
            const col = (xa, xb) => fila.filter(i => i.x >= xa && i.x < xb).sort((a, b) => a.y - b.y || a.x - b.x);
            const xEspP = hEsp[1] ? hEsp[1].x : xEspC + 93;
            const comprador = limpiar(col(xEspC - 4, xEspP - 4).map(i => i.str).join(' '));
            const col0 = col(0, xProd - 4).map(i => limpiar(i.str));
            const cod = /^\((\d{4,9})\)\s*/.exec(comprador);
            const nums = fila.filter(i => i.x >= xPrecio && Math.abs(i.y - s.y) <= TOL + 1).sort((a, b) => a.x - b.x).map(i => limpiar(i.str)).filter(t => /^[\d.,]+$/.test(t));
            const producto = limpiar(col(xProd - 4, xCant - 4).map(i => i.str).join(' '));
            const recorte = (t) => limpiar(String(t).replace(/\s*(PRESUPUESTO\s+(M[AÁ]XIMO|DISPONIBLE)|\*\s*EL PROVEEDOR).*$/i, ''));   // quita las notas de presupuesto de la compra ágil
            const desc = recorte(limpiar(comprador.replace(/^\(\d+\)\s*/, ''))) || producto;
            const cantidad = Number(limpiar(s.str).split(/\s+/)[0]);
            const precio = monto(nums[0]), valor = monto(nums[nums.length - 1]);
            const linea = { descripcion: desc, codigoMP: cod ? cod[1] : '', licitacion: col0.find(t => /^\d+-\d+-[A-Z]+\d+$/.test(t)) || '', cantidad, valorNeto: precio, totalLinea: valor };
            if (precio && valor && Math.round(precio * cantidad) !== Math.round(valor)) r.avisos.push(`Línea "${desc.slice(0, 40)}": cantidad × precio (${Math.round(precio * cantidad).toLocaleString('es-CL')}) no coincide con el valor total (${valor.toLocaleString('es-CL')}). Revísala.`);
            return linea;
        });
        if (!r.lineas.length) r.avisos.push('No se detectaron productos: ingrésalos a mano.');
        const suma = r.lineas.reduce((t, l) => t + (l.totalLinea || 0), 0);
        if (r.totalNeto && suma && suma !== r.totalNeto) r.avisos.push(`La suma de las líneas (${suma.toLocaleString('es-CL')}) no coincide con el neto de la orden (${r.totalNeto.toLocaleString('es-CL')}).`);
        ['numeroOC', 'proveedor', 'emitida'].forEach(k => { if (!r[k]) r.avisos.push(`No se encontró: ${({ numeroOC: 'N° de orden', proveedor: 'proveedor', emitida: 'fecha de envío' })[k]}.`); });
        return r;
    }


    // ------------------------------------------------------------------
    // Lector: "Cuadro de distribución" de la orden (PDF, tabla apaisada)  — v20.55
    // Columnas = memo/centro (cada una con su financiamiento y CDP). Se leen por posición:
    // las columnas de cantidades salen del encabezado "CANTIDAD"; las filas de datos, de las etiquetas
    // de la izquierda (FINANCIAMIENTO, CDP, NETO, IVA, TOTAL, DIRECCIÓN, CONTRAPARTE, CONTACTO, CORREO, HORARIO).
    // ------------------------------------------------------------------
    const entero = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || 0;
    /** Normaliza el nombre del centro leído del encabezado del cuadro de distribución. */
    function normalizarCentro(raw) {
        let c = limpiar(String(raw || '').replace(/^[\s\-–:]+|[\s\-–:]+$/g, '').replace(/^CENTRO\s+/i, '')).toUpperCase();
        if (/(^|[^A-Z])SAR([^A-Z]|$)/.test(c) && !/CESFAM|POSTA|COSAM|CECOSF/i.test(c)) c = 'SAR';
        return c;
    }
    /** Separa financiamiento/programa (ej. "MINSAL - MAS SALUD EN COMUNIDAD") y centro (ej. "SAR", "CESFAM BORIS", "POMAIRE") desde el encabezado del memo. */
    const RE_FINANC_CAB = /^(?:MINSAL|PER\s*C[AÁ]PITA|PERCAPITA|PROPIO|PRAPS|APS|CONVENIO|SERVICIO|FONASA|MUNICIPAL|PROGRAMA|SUBVENCI[OÓ]N)\b/i;
    function separarFinanciamientoYCentro(raw) {
        const limpio = limpiar(String(raw || '').replace(/^[\s\-–:]+|[\s\-–:]+$/g, ''));
        const partes = limpio.split(/\s*[-–]\s*/).map(p => limpiar(p)).filter(Boolean);
        if (partes.length >= 2 && RE_FINANC_CAB.test(partes[0])) {
            const centro = normalizarCentro(partes[partes.length - 1]);
            const financiamiento = partes.slice(0, -1).map(p => p.toUpperCase()).join(' - ');
            return { centro, financiamiento };
        }
        return { centro: normalizarCentro(limpio), financiamiento: '' };
    }
    /** Calibra centros y límites de columnas usando el ancho real (i.w de pdf.js) o una estimación proporcional al paso entre columnas. */
    function geometriaColumnas(fila, xTotalOpt) {
        const ord = [...fila].sort((a, b) => a.x - b.x);
        const pasoRaw = ord.length > 1 ? (ord[ord.length - 1].x - ord[0].x) / (ord.length - 1) : 90;
        const conW = ord.filter(i => Number(i.w) > 0);
        const anchoCant = conW.length ? conW.reduce((s, i) => s + Number(i.w), 0) / conW.length : Math.min(38, pasoRaw * 0.72);
        const charW = anchoCant / 8;
        const centros = ord.map(i => i.x + (Number(i.w) > 0 ? Number(i.w) / 2 : anchoCant / 2));
        const paso = centros.length > 1 ? (centros[centros.length - 1] - centros[0]) / (centros.length - 1) : 90;
        const xTotal = xTotalOpt != null ? xTotalOpt : centros[centros.length - 1] + paso / 2;
        const lim = centros.map((c, k) => k === 0 ? c - paso / 2 : (centros[k - 1] + c) / 2);
        lim.push(xTotal);
        const anchoItem = (i) => Number(i.w) > 0 ? Number(i.w) : limpiar(i.str).length * charW;
        const xRef = (i) => {
            const w = anchoItem(i);
            return w > paso * 1.45 ? i.x + Math.min(anchoCant / 2, paso * 0.25) : i.x + w / 2;
        };
        const banda = (x) => { for (let k = 0; k < centros.length; k++) if (x >= lim[k] && x < lim[k + 1]) return k; return -1; };
        const bandaItem = (i) => banda(xRef(i));
        return { centros, paso, lim, xTotal, banda, bandaItem, xRef };
    }
    /** Si una columna absorbió 2+ «MEMO N°…» (por texto ancho o pegado por pdf.js) y la vecina quedó sin memo, los reparte. */
    function repartirMemosEncabezado(cabs) {
        const out = cabs.map(c => limpiar(c));
        const tieneMemo = (t) => /MEMO\s*N\s*[°º]?\s*\d+/i.test(t);
        const reSep = /(?=MEMO\s*N\s*[°º]?\s*\d+)/i;
        for (let pass = 0; pass < out.length; pass++) {
            for (let k = 0; k < out.length - 1; k++) {
                const partes = out[k].split(reSep).map(limpiar).filter(Boolean);
                if (partes.length > 1 && !tieneMemo(out[k + 1])) {
                    out[k] = partes[0];
                    out[k + 1] = limpiar(partes.slice(1).join(' ') + ' ' + out[k + 1]);
                }
            }
            for (let k = out.length - 1; k > 0; k--) {
                const partes = out[k].split(reSep).map(limpiar).filter(Boolean);
                if (partes.length > 1 && !tieneMemo(out[k - 1])) {
                    out[k - 1] = limpiar(out[k - 1] + ' ' + partes[0]);
                    out[k] = partes.slice(1).join(' ');
                }
            }
            for (let k = 1; k < out.length; k++) {
                if (!tieneMemo(out[k]) && /^N\s*[°º]?\s*\d+/i.test(out[k]) && /\bMEMO$/i.test(out[k - 1])) {
                    out[k - 1] = limpiar(out[k - 1].replace(/\bMEMO$/i, ''));
                    out[k] = 'MEMO ' + out[k];
                }
            }
        }
        return out;
    }
    function reconoceDistribucion(texto) { return /MEMO\s*N\s*[°º]?\s*\d+/i.test(texto) && /\bCDP\b/.test(texto) && /CANTIDAD/i.test(texto) && (/FINANCIAMIENTO/i.test(texto) || (/PRESUPUESTO/i.test(texto) && /SALDO/i.test(texto))); }
    function extraerDistribucion(items) {
        const r = { tipo: 'DIST_OC', avisos: [], columnas: [], lineas: [] };
        const its = items.filter(i => limpiar(i.str));
        // 1) columnas de cantidades: los "CANTIDAD" de una misma fila; el que va solo (con "TOTAL" debajo) es el total
        // v21.176: las posiciones se calibran con el encabezado «VALOR NETO» (el cuadro puede venir corrido a la izquierda según el emisor)
        const vn = its.find(i => /^VALOR\s*NETO$/i.test(limpiar(i.str))), xMinCant = vn ? Math.min(330, vn.x + 30) : 330, xPrecio = vn ? Math.min(330, vn.x - 20) : 330;
        const xIzqMin = vn ? Math.min(230, vn.x - 25) : 230;
        const cants = its.filter(i => /^CANTIDAD$/i.test(limpiar(i.str)) && i.x > xMinCant);
        const porY = []; cants.forEach(i => { const g = porY.find(o => Math.abs(o.y - i.y) <= TOL); if (g) g.items.push(i); else porY.push({ y: i.y, items: [i] }); });
        const gCols = porY.sort((a, b) => b.items.length - a.items.length)[0];
        if (!gCols || gCols.items.length < 1) { r.avisos.push('No encontré las columnas de cantidades (encabezado "CANTIDAD").'); return r; }
        const total = cants.filter(i => !gCols.items.includes(i)).sort((a, b) => b.x - a.x)[0];
        const xTotalOpt = total ? total.x - 6 : null;
        const { centros, lim, xTotal, bandaItem, xRef } = geometriaColumnas(gCols.items, xTotalOpt);
        const yEnc = gCols.y;
        // 2) etiquetas de la izquierda
        const ETQ = [['financiamiento', /^FINANCIAMIENTO$/i], ['cdp', /^CDP$/], ['neto', /^NETO$/], ['iva', /^IVA$/], ['total', /^TOTAL$/], ['direccion', /^DIRECCI[OÓ]N/i], ['contraparte', /^CONTRAPARTE/i], ['contacto', /^CONTACTO$/i], ['correo', /^(CORREO|EMAIL|E-MAIL)/i], ['horario', /^HORARIO/i]];
        const etiquetas = []; ETQ.forEach(([k, re]) => { const it = its.filter(i => i.x < lim[0] - 12 && i.x > xIzqMin && re.test(limpiar(i.str)) && (k === 'cdp' ? i.y < yEnc : k === 'financiamiento' ? true : i.y > yEnc)).sort((a, b) => a.y - b.y)[0]; if (it) etiquetas.push({ k, y0: it.y, y1: it.y }); });
        etiquetas.sort((a, b) => a.y0 - b.y0);
        // etiquetas de dos líneas ("DIRECCION DE / DESPACHO"): su extensión llega hasta la última palabra de esa columna antes de la siguiente
        const izq = its.filter(i => i.x > xIzqMin && i.x < lim[0] - 12 && i.y > yEnc);
        etiquetas.forEach((e, n) => { const sig = etiquetas[n + 1]; izq.forEach(i => { if (i.y > e.y1 && (!sig || i.y < sig.y0 - 3) && i.y - e.y1 < 20) e.y1 = i.y; }); });
        const sec = {};
        etiquetas.forEach((e, n) => {
            const ant = etiquetas[n - 1], sig = etiquetas[n + 1];
            let desde;
            if (ant && (ant.y1 < yEnc) === (e.y0 < yEnc) && e.y0 - ant.y1 < 45) {
                desde = (ant.y1 + e.y0) / 2;
            } else if (e.k === 'financiamiento' && e.y0 < yEnc) {
                const sigSup = sig && sig.y0 < yEnc ? sig : null;
                const refH = sigSup ? (sigSup.y0 - e.y1) / 2 : (yEnc - e.y1) / 2;
                desde = e.y0 - Math.min(16, Math.max(6.5, refH * 1.05));
            } else if (e.k === 'cdp' && e.y0 < yEnc) {
                const refH = (yEnc - e.y1) * 0.78;
                desde = e.y0 - Math.min(18, Math.max(8, refH));
            } else {
                desde = e.y0 - (e.k === 'neto' ? 9 : 18);
            }
            const hasta = sig ? (e.y1 + sig.y0) / 2 : e.y1 + 25;
            const cdpHasta = Math.min(hasta, yEnc - Math.min(8, Math.max(3, (yEnc - e.y1) * 0.4)));
            sec[e.k] = [e.k === 'cdp' ? Math.max(desde, (ant ? ant.y1 + e.y0 : 0) / 2) : desde, e.k === 'cdp' ? cdpHasta : hasta];
        });
        const hastaEnc = [sec.financiamiento, sec.cdp].filter(Boolean).map(x => x[0]).filter(y => y < yEnc), encabezadoHasta = hastaEnc.length ? Math.min(...hastaEnc) : yEnc - 60;   // financiamiento puede ir arriba o al pie
        const texto = (k, y0, y1, junta) => { const v = its.filter(i => i.y >= y0 && i.y < y1 && bandaItem(i) === k).sort((a, b) => a.y - b.y || a.x - b.x).map(i => limpiar(i.str)); return limpiar(junta === '' ? v.join('').replace(/-\s+/g, '-') : v.join(' ')); };
        // 3) columnas
        const cabs = repartirMemosEncabezado(centros.map((_, k) => texto(k, 0, encabezadoHasta)));
        const cols = centros.map((c, k) => {
            const cab = cabs[k]; // "MEMO N°68 CESFAM BORIS SOLER"
            const m = /MEMO\s*N\s*[°º]?\s*(\d+)\s*(.*)$/i.exec(cab);
            const col = { memo: m ? m[1] : '', centro: m ? normalizarCentro(m[2]) : '', _k: k };
            col.financiamiento = sec.financiamiento ? texto(k, sec.financiamiento[0], sec.financiamiento[1]) : '';
            if (!col.centro && /(^|[^A-Z])SAR([^A-Z]|$)/i.test(col.financiamiento)) col.centro = 'SAR';
            const cdpTxt = sec.cdp ? texto(k, sec.cdp[0], sec.cdp[1], '') : '';
            col.cdps = (cdpTxt.match(/\d+/g) || []); col.cdp = col.cdps.join('-');
            ['neto', 'iva', 'total'].forEach(n => { col[n] = sec[n] ? entero(its.filter(i => i.y >= sec[n][0] && i.y < sec[n][1] && bandaItem(i) === k && /\d/.test(i.str)).map(i => i.str).join('')) : 0; });
            col.direccion = sec.direccion ? texto(k, sec.direccion[0], sec.direccion[1]) : '';
            col.contraparte = sec.contraparte ? texto(k, sec.contraparte[0], sec.contraparte[1]) : '';
            col.contacto = sec.contacto ? texto(k, sec.contacto[0], sec.contacto[1]) : '';
            col.correo = sec.correo ? texto(k, sec.correo[0], sec.correo[1], '') : '';
            col.horario = sec.horario ? texto(k, sec.horario[0], sec.horario[1]) : '';
            return col;
        });
        // celdas combinadas (dirección, contraparte… de dos columnas del mismo centro; el horario suele abarcar todo): se heredan
        cols.forEach((c, k) => { if (k) ['direccion', 'contraparte', 'contacto', 'correo', 'horario'].forEach(f => { const p = cols[k - 1]; if (!c[f] && p[f] && (f === 'horario' || p.centro === c.centro)) c[f] = p[f]; }); });
        cols.forEach(c => { if (!c.memo) r.avisos.push(`No se leyó el memo de la columna ${c._k + 1}.`); c.key = `${slug(c.centro) || 'col' + (c._k + 1)}-${c.memo || c._k + 1}`; });
        // 4) filas de productos: cada ID (código MP) ancla una fila; el resto del texto se asigna a la fila más cercana
        const ids = its.filter(i => i.x < 100 && /^\d{5,9}$/.test(limpiar(i.str)) && i.y > yEnc + 8 && (!etiquetas[0] || i.y < (sec.neto ? sec.neto[0] : 1e9))).sort((a, b) => a.y - b.y);
        const yFinTabla = sec.neto ? sec.neto[0] : Infinity;
        const cercana = (y) => { let b = 0, d = Infinity; ids.forEach((x, n) => { const dd = Math.abs(x.y - y); if (dd < d) { d = dd; b = n; } }); return b; };
        const zona = its.filter(i => i.y > yEnc + 8 && i.y < yFinTabla);
        r.lineas = ids.map(() => ({ id: '', descripcion: [], valorNeto: 0, dist: {}, totalDeclarado: null }));
        ids.forEach((x, n) => { r.lineas[n].id = limpiar(x.str); });
        const xDesc = (ids.length ? Math.max(...ids.map(x => x.x)) : 75) + 25;
        zona.filter(i => i.x >= Math.min(100, xDesc) && i.x < xPrecio).sort((a, b) => a.y - b.y).forEach(i => { if (ids.length) r.lineas[cercana(i.y)].descripcion.push(limpiar(i.str)); });
        zona.filter(i => i.x >= xPrecio && i.x < lim[0] - 4 && /\d/.test(i.str)).forEach(i => { if (ids.length && !r.lineas[cercana(i.y)].valorNeto) r.lineas[cercana(i.y)].valorNeto = entero(i.str); });
        zona.filter(i => /^\d+$/.test(limpiar(i.str)) && xRef(i) >= lim[0] - 4).forEach(i => {
            if (!ids.length) return; const l = r.lineas[cercana(i.y)], q = Number(limpiar(i.str)), k = bandaItem(i);
            if (k >= 0) l.dist[cols[k].key] = (l.dist[cols[k].key] || 0) + q; else if (xRef(i) >= xTotal) l.totalDeclarado = q;
        });
        r.lineas.forEach(l => { l.descripcion = limpiar(l.descripcion.join(' ')); });
        r.columnas = cols.map(({ _k, ...c }) => c);
        // 5) controles
        if (!r.columnas.length) r.avisos.push('No se detectaron columnas de memo/centro.');
        if (!r.lineas.length) r.avisos.push('No se detectaron productos en el cuadro.');
        r.lineas.forEach(l => { const s = Object.values(l.dist).reduce((t, x) => t + x, 0); if (l.totalDeclarado != null && s !== l.totalDeclarado) r.avisos.push(`"${l.descripcion.slice(0, 40)}": las columnas suman ${s} y el cuadro declara ${l.totalDeclarado}.`); });
        r.columnas.forEach(c => {
            const calc = r.lineas.reduce((t, l) => t + (l.dist[c.key] || 0) * l.valorNeto, 0);
            if (c.neto && calc && Math.abs(calc - c.neto) > 1) r.avisos.push(`Memo ${c.memo}: cantidades × precio = ${calc.toLocaleString('es-CL')} y el cuadro indica neto ${c.neto.toLocaleString('es-CL')}.`);
            if (!c.cdp) r.avisos.push(`Memo ${c.memo}: no se leyó el CDP.`);
        });
        return r;
    }

    // ------------------------------------------------------------------
    // Cuadro de distribución, variante B (v20.65): memo y CDP en el encabezado de la columna
    // ("MEMO N°54 SAR CDP N°4387"), código MP entre paréntesis al inicio de cada producto y pie con
    // NETO / IVA / TOTAL / PRESUPUESTO / SALDO. Mismo resultado que la variante A (+ presupuesto y saldo).
    // ------------------------------------------------------------------
    function extraerDistribucionB(items) {
        const r = { tipo: 'DIST_OC', avisos: [], columnas: [], lineas: [], variante: 'B' };
        const its = items.filter(i => limpiar(i.str));
        const cants = its.filter(i => /^CANTIDAD$/i.test(limpiar(i.str)) && i.x > 200);
        if (!cants.length) { r.avisos.push('No encontré las columnas de cantidades (encabezado "CANTIDAD").'); return r; }
        const yEnc = cants.sort((a, b) => b.y - a.y).filter(i => Math.abs(i.y - cants[0].y) <= TOL).length ? cants[0].y : cants[0].y;
        const fila = cants.filter(i => Math.abs(i.y - yEnc) <= TOL).sort((a, b) => a.x - b.x);
        const hTotal = its.find(i => /^TOTAL$/i.test(limpiar(i.str)) && Math.abs(i.y - yEnc) <= TOL && i.x > fila[fila.length - 1].x);
        const { centros, lim, xTotal, bandaItem, xRef } = geometriaColumnas(fila, hTotal ? hTotal.x - 6 : null);
        const unir = (arr, junta) => limpiar(arr.sort((a, b) => a.y - b.y || a.x - b.x).map(i => limpiar(i.str)).join(junta === '' ? '' : ' '));
        // pie: etiquetas de la izquierda (x < primera columna)
        const xIzq = lim[0] - 15;
        const ETQ = [['neto', /^NETO$/i], ['iva', /^IVA$/i], ['total', /^TOTAL$/i], ['presupuesto', /^PRESUPUESTO$/i], ['saldo', /^SALDO$/i], ['direccion', /^DIRECCI[OÓ]N/i], ['contraparte', /^CONTRAPARTE/i], ['contacto', /^CONTACTO$/i], ['correo', /^CORREO$/i], ['horario', /^HORARIO$/i]];
        const etq = []; ETQ.forEach(([k, re]) => { const it = its.filter(i => i.x < xIzq && i.y > yEnc + 20 && re.test(limpiar(i.str))).sort((a, b) => b.y - a.y)[0]; if (it) etq.push({ k, y: it.y }); });
        etq.sort((a, b) => a.y - b.y);
        const yNeto = (etq.find(e => e.k === 'neto') || { y: Infinity }).y;
        // columnas: encabezado = texto sobre la fila "CANTIDAD"
        const cabsB = repartirMemosEncabezado(centros.map((_, k) => unir(its.filter(i => i.y < yEnc - 2 && bandaItem(i) === k))));
        const cols = centros.map((c, k) => {
            const cab = cabsB[k];
            const m = /MEMO\s*N\s*[°º]?\s*(\d+)\s*(.*?)\s*CDP\s*N?\s*[°º]?\s*([\d\s\-–y,]+)/i.exec(cab) || /MEMO\s*N\s*[°º]?\s*(\d+)\s*(.*)$/i.exec(cab);
            const sep = m ? separarFinanciamientoYCentro(m[2]) : { centro: '', financiamiento: '' };
            const col = { memo: m ? m[1] : '', centro: sep.centro, financiamiento: sep.financiamiento, _k: k };
            col.cdps = m && m[3] ? (String(m[3]).match(/\d+/g) || []) : []; col.cdp = col.cdps.join('-');
            etq.forEach((e, n) => {
                const sig = etq[n + 1], ant = etq[n - 1];
                const y0 = ant ? (ant.y + e.y) / 2 : e.y - 8, y1 = sig ? (e.y + sig.y) / 2 : e.y + 25;
                const zona = its.filter(i => i.y >= y0 && i.y < y1 && bandaItem(i) === k);
                if (['neto', 'iva', 'total', 'presupuesto', 'saldo'].includes(e.k)) col[e.k] = entero(zona.filter(i => /\d/.test(i.str)).map(i => i.str).join(''));
                else col[e.k] = unir(zona, e.k === 'correo' ? '' : ' ');
            });
            return col;
        });
        cols.forEach((c, k) => { if (k) ['direccion', 'contraparte', 'contacto', 'correo', 'horario'].forEach(f => { const pr = cols[k - 1]; if (!c[f] && pr[f] && (f === 'horario' || pr.centro === c.centro)) c[f] = pr[f]; }); });
        cols.forEach(c => { if (!c.memo) r.avisos.push(`No se leyó el memo de la columna ${c._k + 1}.`); c.key = `${slug(c.centro) || 'col' + (c._k + 1)}-${c.memo || c._k + 1}`; });
        // productos: cada "(código) descripción" ancla una fila
        const anc = its.filter(i => i.x < 100 && /^\(\d{5,9}\)/.test(limpiar(i.str)) && i.y > yEnc && i.y < yNeto).sort((a, b) => a.y - b.y);
        r.lineas = anc.map((a, n) => {
            const y0 = n ? a.y - 8 : yEnc, y1 = anc[n + 1] ? anc[n + 1].y - 8 : yNeto - 3;   // la cantidad de una fila de 1 línea queda ~6 pt sobre el código
            const zona = its.filter(i => i.y >= y0 && i.y < y1);
            const id = (/^\((\d+)\)/.exec(limpiar(a.str)) || [])[1];
            const desc = zona.filter(i => i.x < 300).sort((x, y) => x.y - y.y || x.x - y.x).map(i => limpiar(i.str)).join(' ').replace(/^\(\d+\)\s*/, '');
            const pr = zona.filter(i => i.x >= 290 && i.x < lim[0] - 4 && /\d/.test(i.str)).map(i => entero(i.str))[0] || 0;
            const l = { id, descripcion: limpiar(desc), valorNeto: pr, dist: {}, totalDeclarado: null };
            zona.filter(i => /^\d+$/.test(limpiar(i.str)) && xRef(i) >= lim[0] - 4).forEach(i => { const k = bandaItem(i), q = Number(limpiar(i.str)); if (k >= 0) l.dist[cols[k].key] = (l.dist[cols[k].key] || 0) + q; else if (xRef(i) >= xTotal) l.totalDeclarado = q; });
            return l;
        });
        r.columnas = cols.map(({ _k, ...c }) => c);
        if (!r.columnas.length) r.avisos.push('No se detectaron columnas de memo/centro.');
        if (!r.lineas.length) r.avisos.push('No se detectaron productos en el cuadro.');
        r.lineas.forEach(l => { const sm = Object.values(l.dist).reduce((t, x) => t + x, 0); if (l.totalDeclarado != null && sm !== l.totalDeclarado) r.avisos.push(`"${l.descripcion.slice(0, 40)}": las columnas suman ${sm} y el cuadro indica ${l.totalDeclarado}.`); });
        r.columnas.forEach(c => {
            const calc = r.lineas.reduce((t, l) => t + (l.dist[c.key] || 0) * l.valorNeto, 0);
            if (c.neto && calc && Math.abs(calc - c.neto) > 1) r.avisos.push(`Memo ${c.memo}: cantidades × precio = ${calc.toLocaleString('es-CL')} y el cuadro indica neto ${c.neto.toLocaleString('es-CL')}.`);
            if (!c.cdp) r.avisos.push(`Memo ${c.memo}: no se leyó el CDP.`);
        });
        return r;
    }
    /** Montos de cada columna coherentes: IVA = 19 % del neto y total = neto + IVA. Si lo leído no cuadra (celdas pegadas), se corrige y se avisa. */
    function cuadrarTotales(r) {
        (r.columnas || []).forEach(c => {
            if (!c.neto) return;
            const iva = Math.round(c.neto * 0.19), tot = c.neto + iva;
            if (Math.abs((c.iva || 0) - iva) > 2) { if (c.iva) r.avisos.push(`Memo ${c.memo} ${c.centro}: el IVA leído (${c.iva.toLocaleString('es-CL')}) no cuadra; se usó ${iva.toLocaleString('es-CL')}.`); c.iva = iva; }
            if (Math.abs((c.total || 0) - tot) > 2) { if (c.total) r.avisos.push(`Memo ${c.memo} ${c.centro}: el total leído (${c.total.toLocaleString('es-CL')}) no cuadra con neto + IVA; se usó ${tot.toLocaleString('es-CL')}.`); c.total = tot; }
        });
        return r;
    }
    /** Elige la variante del cuadro según lo que trae el documento. */
    function extraerDistribucionAuto(items) { const t = items.map(i => i.str).join(' '); return cuadrarTotales(/FINANCIAMIENTO/i.test(t) ? extraerDistribucion(items) : extraerDistribucionB(items)); }

    /** Cruza el cuadro con las líneas de la OC (por código MP, o por parecido de la descripción).
     *  Devuelve {columnas, dist:[{key:cant}…] (una por línea de la OC), avisos}. Puro. */
    function unirDistribucion(oc, dist) {
        const avisos = [], usada = new Set();
        const toks = (t) => new Set(String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length > 1));
        const descExacta = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        // Parecido entre la descripción de la orden (suele ser larga) y la del cuadro (suele ser corta): se mide qué parte de la más corta está contenida en la otra,
        // y se refuerza con el precio neto y la cantidad total (así «CARRETE 40 m» y «CARRETE 20 m» no se confunden).
        const sim = (a, b) => { const A = toks(a), B = toks(b); let i = 0; A.forEach(x => { if (B.has(x)) i++; }); const u = A.size + B.size - i, mn = Math.min(A.size, B.size); return { jac: u ? i / u : 0, cont: mn ? i / mn : 0, comun: i }; };
        const distLineas = dist.lineas.map((d, n) => ({ d, n }));
        const sumaD = (d) => Object.values(d.dist).reduce((t, x) => t + x, 0);
        const lineasOC = oc.lineas || [], asign = new Array(lineasOC.length).fill(null);
        lineasOC.forEach((l, i) => { const h = distLineas.find(x => !usada.has(x.n) && l.codigoMP && x.d.id === String(l.codigoMP)); if (h) { asign[i] = h; usada.add(h.n); } });
        const pares = [];
        lineasOC.forEach((l, i) => { if (asign[i]) return; distLineas.forEach(x => {
            if (usada.has(x.n)) return; const q = sim(l.descripcion, x.d.descripcion);
            const mismoPrecio = Number(l.valorNeto) > 0 && Math.abs(Number(l.valorNeto) - Number(x.d.valorNeto || 0)) < 1, mismaCant = Number(l.cantidad) === sumaD(x.d);
            const exacta = descExacta(l.descripcion) && descExacta(l.descripcion) === descExacta(x.d.descripcion);
            let sc = Math.max(q.jac, q.cont * 0.9) + (mismoPrecio ? 0.35 : 0) + (mismaCant ? 0.15 : 0) + (exacta ? 0.2 : 0);
            if (q.comun < 1 && !mismoPrecio) return;
            if (sc >= 0.5) pares.push({ i, x, sc });
        }); });
        pares.sort((p, q) => q.sc - p.sc);
        pares.forEach(p => { if (asign[p.i] || usada.has(p.x.n)) return; asign[p.i] = p.x; usada.add(p.x.n); });
        const out = lineasOC.map((l, i) => {
            const hit = asign[i];
            if (!hit) { avisos.push(`"${String(l.descripcion).slice(0, 50)}" no aparece en el cuadro de distribución.`); return {}; }
            const distMerged = { ...hit.d.dist };
            let sum = sumaD(hit.d);
            /* Si el mismo producto aparece en dos filas del cuadro (ej. dos SDC/CDP del mismo centro SAR) y la OC lo trae consolidado,
             * solo se acumula si la descripción normalizada coincide palabra por palabra (incluidas tallas, medidas y números) y, si hay códigos, son iguales. */
            if (sum < Number(l.cantidad)) {
                const baseDesc = descExacta(hit.d.descripcion);
                const idHit = String(hit.d.id || '').trim();
                const codOC = String(l.codigoMP || '').trim();
                distLineas.forEach(x => {
                    if (usada.has(x.n) || sum >= Number(l.cantidad)) return;
                    const extraDesc = descExacta(x.d.descripcion);
                    if (!baseDesc || extraDesc !== baseDesc) return;
                    const idExtra = String(x.d.id || '').trim();
                    if (idHit && idExtra && idHit !== idExtra) return;
                    if (codOC && idExtra && idExtra !== codOC) return;
                    const mismoPrecio = !(Number(hit.d.valorNeto) > 0 && Number(x.d.valorNeto) > 0) || Math.abs(Number(hit.d.valorNeto) - Number(x.d.valorNeto)) < 1;
                    const sExtra = sumaD(x.d);
                    if (mismoPrecio && sExtra > 0 && sum + sExtra <= Number(l.cantidad)) {
                        usada.add(x.n);
                        Object.entries(x.d.dist).forEach(([k, v]) => { distMerged[k] = (distMerged[k] || 0) + v; });
                        sum += sExtra;
                    }
                });
            }
            if (sum !== Number(l.cantidad)) avisos.push(`"${String(l.descripcion).slice(0, 40)}": la orden dice ${l.cantidad} y el cuadro reparte ${sum}.`);
            return distMerged;
        });
        distLineas.forEach(x => { if (!usada.has(x.n)) avisos.push(`El cuadro trae un producto que no está en la orden: ${x.d.descripcion}.`); });
        const omemos = oc.memos || [];
        if (omemos.length) dist.columnas.forEach(c => { if (c.memo && !omemos.includes(c.memo)) avisos.push(`El memo ${c.memo} del cuadro no figura en las observaciones de la orden (${omemos.join('-')}).`); });
        return { columnas: dist.columnas, dist: out, avisos };
    }

    /** Extrae una oración o línea acotada alrededor de una coincidencia para mostrar el texto de origen. */
    function extractoOrigen(texto, idx, len, max) {
        const s = String(texto || '');
        if (!s || idx < 0) return '';
        let ini = Math.max(0, idx - 60);
        const salAntes = Math.max(s.lastIndexOf('\n', idx), s.lastIndexOf('.', Math.max(0, idx - 1)));
        if (salAntes >= ini) ini = salAntes + 1;
        let fin = Math.min(s.length, idx + (len || 0) + 140);
        const salDesp = s.indexOf('\n', idx + (len || 0));
        if (salDesp > idx && salDesp < fin) fin = salDesp;
        const ptoDesp = s.indexOf('.', idx + (len || 0) + 12);
        if (ptoDesp > idx && ptoDesp < fin) fin = ptoDesp + 1;
        return limpiar(s.slice(ini, fin)).slice(0, max || 260);
    }

    /** Valida fecha ISO real (evita fechas imposibles como 2026-02-31). */
    function fechaValidaISO(raw) {
        const iso = fechaFlexibleISO(raw);
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
        if (!m) return '';
        const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        if (y < 2020 || y > 2035 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
        const dt = new Date(y, mo - 1, d);
        return (dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d) ? iso : '';
    }

    /** Regla de multa por atraso, con su texto literal: porcentaje por día, tipo de día, topes, entregas parciales y plazos. null si no hay un porcentaje por día.
        Se busca primero bajo el título «MULTAS Y SANCIONES:» (en los TDR de la Corporación, el mismo tema aparece antes en «forma de pago»). */
    function reglaMultas(texto) {
        const t = String(texto || ''), i = t.search(/(?:^|\n)\s*(?:[IVX]{1,5}\.|\d{1,2}[.)])?\s*MULTAS(?:\s+Y\s+SANCIONES)?\s*:/), sec = i >= 0 ? t.slice(i, i + 6000) : t;
        const n = (x) => Number(String(x).replace(',', '.'));
        /* Dos órdenes posibles: «1% … por cada día hábil» y «por cada día de atraso … 1%». La cola corta antes de la fila siguiente de la tabla (« 2 Por incumplimiento…»). */
        const cola = '(?:(?!\\s\\d{1,2}\\s+(?:Por|Incumpl|Realiz|Entreg|Atras)\\b)(?:[^.;\\n]|\\.(?=\\d))){0,110}', N = '(\\d+(?:[.,]\\d+)?)\\s*%';
        const d = new RegExp(N + '(?:[^%.;\\n]|\\.(?=\\d)){0,90}?(?:por\\s+cada\\s+d[ií]a|por\\s+d[ií]a|diari[oa])' + cola, 'i').exec(sec)
            || new RegExp('por\\s+cada\\s+d[ií]a(?:[^%.;\\n]|\\.(?=\\d)){0,140}?' + N + cola, 'i').exec(sec);
        if (!d || !(n(d[1]) > 0 && n(d[1]) <= 20)) return null;
        const r = { pct: n(d[1]), pctTxt: d[1], habiles: !/corrid/i.test(d[0]), topeDias: 0, topePct: 0, parcialPct: 0, base: /neto/i.test(d[0]) ? 'neto' : '', descargosDias: 0, pagoDias: 0, texto: '' };
        const td = /tope\s+(?:m[aá]ximo\s+)?(?:de\s+)?(\d{1,3})\s+d[ií]as/i.exec(d[0]); if (td) r.topeDias = Number(td[1]);
        const resto = sec.slice(0, d.index) + ' '.repeat(d[0].length) + sec.slice(d.index + d[0].length);
        const tp = /(?:no\s+podr[aá]n?\s+exceder|tope(?:\s+m[aá]ximo)?|m[aá]ximo)[^%\n]{0,70}?(\d+(?:[.,]\d+)?)\s*%(?:[^.\n]|\.(?=\w\.?)){0,75}/i.exec(resto) || /(?:tope(?:\s+m[aá]ximo)?|m[aá]ximo)[^%\n]{0,40}?(\d+(?:[.,]\d+)?)\s*%/i.exec(d[0]); if (tp) r.topePct = n(tp[1]);
        const pa = /entregas?\s+parcial[^%\n]{0,120}?(\d+(?:[.,]\d+)?)\s*%/i.exec(sec) || /(\d+(?:[.,]\d+)?)\s*%[^%\n]{0,80}entregas?\s+parcial/i.exec(sec); if (pa) r.parcialPct = n(pa[1]);
        const de = /(\d{1,2})\s+d[ií]as\s+h[aá]biles[^.\n]{0,40}descargos/i.exec(t); if (de) r.descargosDias = Number(de[1]);
        const pg = /multas?\s+deber[aá]n?\s+ser\s+pagadas?[^.\n]{0,60}?(\d{1,2})\s+d[ií]as/i.exec(t); if (pg) r.pagoDias = Number(pg[1]);
        r.texto = [limpiar(d[0]), tp && !d[0].includes(tp[0]) ? limpiar(tp[0]) : ''].filter(Boolean).join(' […] ').slice(0, 400);
        return r;
    }

    /** Lee correo pegado, correos previos o PDF de Términos de Referencia (TDR): plazos, aceptación, multas, contraparte y horario, con su texto de origen. Dato no encontrado = vacío, nunca inventado. */
    function extraerCorreo(texto) {
        const crudo = String(texto || ''), out = {}, origenes = {};
        /* El PDF corta las frases en varias líneas: se unen (1 carácter por 1, para no mover posiciones) si la siguiente sigue en minúscula, cifra o paréntesis. */
        const t = crudo.replace(/([^\n.:;])\n(?=[a-záéíóúñ0-9(%])/g, '$1 ');
        const n = t.replace(/\((\s*\d{1,3}\s*)\)/g, ' $1 ');   // «tres (3) días» → «tres  3  días», mismo largo
        const reg = (campo, val, match) => {
            out[campo] = val;
            if (match && typeof match.index === 'number') origenes[campo] = extractoOrigen(t, match.index, match[0].length);
        };
        let m = /plazo\s+para\s+aceptar[^:\n]{0,40}:\s*(\d{1,3})\s*(?:horas?|hrs?\.?)/i.exec(n)
            || /plazo\s+(?:m[aá]ximo\s+)?(?:de|para)\s+aceptaci[oó]n[^.\n]{0,60}?(\d{1,3})\s*(?:\([^)]*\)\s*)?(?:horas?|hrs?\.?)/i.exec(n)
            || /aceptar\s+(?:la\s+)?(?:orden(?:\s+de\s+compra)?|oc)[^.\n]{0,70}?(\d{1,3})\s*(?:\([^)]*\)\s*)?(?:horas?|hrs?\.?)/i.exec(n)
            || /(\d{1,3})\s*(?:horas?|hrs?\.?)\s*(?:h[aá]biles|corridas)?\s*(?:para\s+(?:aceptar|la\s+aceptaci[oó]n)|contadas\s+desde\s+la\s+emisi[oó]n[^.\n]{0,30}?acept)/i.exec(n);
        if (m) {
            const h = Number(m[1]);
            if (h >= 1 && h <= 720) reg('aceptarHoras', h, m);
        }

        /* Primera coincidencia que hable de la entrega de la orden: no de la reposición por rechazo ni de facturas o pagos. */
        const deEntrega = (fuentes) => {
            for (const f of fuentes) {
                const re = new RegExp(f, 'gi'); let x;
                while ((x = re.exec(n)) !== null) {
                    const frase = extractoOrigen(t, x.index, x[0].length);
                    if (!/rechaz|reemplaz|reposici|repon|devoluci|canje/i.test(frase) && !/factur|pago/i.test(x[0])) return x;
                    if (re.lastIndex === x.index) re.lastIndex++;
                }
            }
            return null;
        };
        const N = '(\\d{1,3})\\s*(?:\\([^)]*\\)\\s*)?d[ií]as?\\s*';
        m = deEntrega(['(?:d[ií]as\\s+de\\s+entrega)[^:\\n]{0,35}:\\s*' + N + 'h[aá]biles?',
            'plazo\\s+(?:m[aá]ximo\\s+)?(?:de\\s+)?(?:entrega|despacho)[^.\\n]{0,80}?' + N + 'h[aá]biles?',
            '(?:entrega|despacho|entregar[aá]?|despachar[aá]?)[^.\\n]{0,60}?' + N + 'h[aá]biles?']);
        if (m) {
            const d = Number(m[1]);
            if (d >= 1 && d <= 180) reg('entregaDias', d, m);
        } else {
            const mc = deEntrega(['(?:plazo\\s+(?:m[aá]ximo\\s+)?(?:de\\s+)?(?:entrega|despacho)|entrega|despacho)[^.\\n]{0,70}?' + N + 'corridos?']);
            if (mc) {
                const dc = Number(mc[1]);
                if (dc >= 1 && dc <= 365) reg('entregaDiasCorridos', dc, mc);
            }
        }

        const reF = '(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[\\/\\-.]\\d{1,2}[\\/\\-.]\\d{4}|\\d{1,2}\\s+de\\s+[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1]{3,10}\\s+(?:del?\\s+)?\\d{4})';
        const mAc = new RegExp('(?:fecha\\s+(?:de\\s+)?aceptaci[oó]n(?:\\s+(?:de\\s+la\\s+)?(?:oc|orden(?:\\s+de\\s+compra)?))?|orden\\s+(?:de\\s+compra\\s+)?aceptada(?:\\s+por\\s+el\\s+proveedor)?(?:\\s+el|\\s+con\\s+fecha)?|aceptada\\s+(?:por\\s+el\\s+proveedor\\s+)?(?:el|con\\s+fecha))\\s*[:\\-]?\\s*' + reF, 'i').exec(t);
        if (mAc && !/\b(?:no|sin|a[uú]n|todav[ií]a|rechazada)\b[^.\n]{0,30}$/i.test(t.slice(Math.max(0, mAc.index - 40), mAc.index))) {
            const iso = fechaValidaISO(mAc[1]);
            if (iso) reg('aceptada', iso, mAc);
        }

        const regla = reglaMultas(t);
        if (regla) { out.multas = regla.texto; origenes.multas = regla.texto; out.multaRegla = regla; out.multaPct = regla.pctTxt + '%'; delete regla.pctTxt; if (regla.topePct) out.multaTope = regla.topePct + '%'; }
        else {
            const mMul = /(?:multas?|sanci[oó]n(?:es)?\s+por\s+atraso|penalidad(?:es)?)[^.\n]{0,220}?(?:\d+(?:[.,]\d+)?\s*%|\b(?:utm|uf)\b|por\s+cada\s+d[ií]a|tope\s+(?:m[aá]ximo)?|atraso|incumplimiento)(?:[^.\n]|\.(?=\d)){0,220}/i.exec(t);
            if (mMul) {
                const sig = /^[.\s]{1,3}[^.\n]{0,60}\b(?:tope|m[aá]ximo)[^.\n]{0,60}\d+(?:[.,]\d+)?\s*%/i.exec(t.slice(mMul.index + mMul[0].length));   // el tope suele venir en la frase siguiente
                const txtM = extractoOrigen(t, mMul.index, mMul[0].length + (sig ? sig[0].length : 0), 400);
                if (txtM) {
                    out.multas = txtM; origenes.multas = txtM;
                    const mPct = /(\d+(?:[.,]\d+)?\s*%)\s*(?:por\s+cada\s+d[ií]a|diari[oa]|del\s+(?:valor|monto|neto|total))/i.exec(txtM) || /(\d+(?:[.,]\d+)?\s*%)/i.exec(txtM);
                    if (mPct) out.multaPct = mPct[1].replace(/\s+/g, '');
                    const mTop = /(?:tope(?:\s+m[aá]ximo)?|m[aá]ximo|hasta\s+un)\s*(?:del?\s+(?:un\s+)?)?(\d+(?:[.,]\d+)?\s*%)/i.exec(txtM);
                    if (mTop) out.multaTope = mTop[1].replace(/\s+/g, '');
                }
            }
        }

        m = /contraparte\s+t[eé]cnica\s*:?\s*([^\n.]+)/i.exec(t);
        if (m) {
            let v = limpiar(m[1]);
            const q = /contraparte\s+t[eé]cnica[^.\n]{0,160}?\bser[aá]\s+(?:el\s+|la\s+)?([A-ZÁÉÍÓÚÑ][^,.;\n]{2,60}?)(?=\s+(?:director|encargad|jef[ea]|coordinador|contacto|correo|fono)|[,.;\n])/.exec(t);   // «…será Nombre Apellido directora técnica…»
            if (q) v = limpiar(q[1]);
            if (v && v.length <= 90) reg('contraparte', v, m);
        }
        m = /horario(?:\s+de\s+(?:recepci[oó]n|atenci[oó]n|entrega))?\s*:?\s*([^\n]+)/i.exec(t); if (m) { const hr = limpiar(m[1].split(/\s*(?:\bsaludos\b|\batte\b|\batentamente\b|\bcordialmente\b|\bquedo atent|\s--)/i)[0]).replace(/[\s,;-]+$/, ''); if (/\d/.test(hr)) reg('horario', hr, m); }   /* sin la despedida del correo */
        /* «Identificación del oferente», al pie del TDR firmado: el contacto directo del proveedor */
        const iOf = t.search(/identificaci[oó]n\s+del\s+oferente/i);
        if (iOf >= 0) {
            const of = t.slice(iOf, iOf + 1200), co = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(of), te = /(?:tel[eé]fono|fono|celular)\s*:?\s*(\+?[\d][\d\s()-]{6,16}\d)/i.exec(of);
            const partes = []; if (co) { out.proveedorCorreo = co[0].toLowerCase(); partes.push(out.proveedorCorreo); } if (te) { out.proveedorTelefono = te[1].replace(/[^\d+]/g, ''); partes.push(out.proveedorTelefono); }
            if (partes.length) { out.proveedorContacto = partes.join(' / '); origenes.proveedorContacto = 'Identificación del oferente: ' + partes.join(' / '); }
        }
        if (Object.keys(origenes).length) out.origenes = origenes;
        return out;
    }

    // ------------------------------------------------------------------
    // Hojas de Excel (v20.88) y tablas HTML/texto del correo (v21.381).
    // Entrada: filas ya convertidas a arreglos (XLSX.utils.sheet_to_json con header:1, o filasDesdeTabla).
    // ------------------------------------------------------------------
    const celda = (v) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
    /** Convierte números de cuadros chilenos: 20,649 / 20.649 / $ 20,649 -> 20649; 1 o 2 cifras al final son decimales. Puro. */
    function parsearNumeroCuadro(v) {
        if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
        const s = String(v == null ? '' : v).replace(/[^\d,.-]/g, '');
        if (!s || !/\d/.test(s)) return 0;
        if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(s)) return Number(s.replace(/,/g, '')) || 0;
        if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.')) || 0;
        if (/^-?\d+[.,]\d{1,2}$/.test(s)) return Number(s.replace(',', '.')) || 0;
        if (/^-?\d+$/.test(s)) return Number(s) || 0;
        return Number(s.replace(/\./g, '').replace(',', '.')) || 0;
    }
    /** Extrae lista de CDP desde texto (ej. "5370-5371", "4433", "4092 a 4095" -> expande rangos cortos "a/al"). Puro. */
    function parsearCDPsTexto(raw) {
        const s = String(raw || ''), out = [];
        const add = (n) => { const k = String(n); if (k && !out.includes(k)) out.push(k); };
        const limpio = s.replace(/(\d{3,6})\s+(?:a|al)\s+(\d{3,6})/gi, (_, a, b) => {
            const n1 = Number(a), n2 = Number(b);
            if (n2 > n1 && n2 - n1 <= 20) {
                for (let k = n1; k <= n2; k++) add(k);
                return '';
            }
            add(a); add(b); return '';
        });
        (limpio.match(/\d+/g) || []).forEach(add);
        return out;
    }
    const ENTIDADES_HTML = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", deg: '°', ordm: 'º', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', ndash: '–', mdash: '—' };
    const decodificarEntidades = (s) => String(s || '')
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => { const n = parseInt(h, 16); return Number.isFinite(n) ? String.fromCodePoint(n) : ''; })
        .replace(/&#(\d+);/g, (_, d) => { const n = parseInt(d, 10); return Number.isFinite(n) ? String.fromCodePoint(n) : ''; })
        .replace(/&([a-z]+);/gi, (m, k) => (k in ENTIDADES_HTML ? ENTIDADES_HTML[k] : (k.toLowerCase() in ENTIDADES_HTML ? ENTIDADES_HTML[k.toLowerCase()] : m)));
    /** Normaliza el contenido de una celda de tabla de correo: junta saltos de línea y pasa "ID 2229652 CATETER" a "(2229652) CATETER". */
    const normalizarCeldaTabla = (raw) => {
        const t = String(raw == null ? '' : raw).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        if (!t) return null;
        return t.replace(/^ID\s*[:#°º.]?\s*(\d{5,9})\s*[-–:]?\s+(.+)$/i, '($1) $2');
    };
    const RE_TABLA_CUADRO = /(?:\bmemo\s*n(?:[°º.\s\d]|$)|\bsdc(?:[°º#\s\d]|$))/i;
    /** Convierte una tabla HTML (vía DOMParser inerte, jamás innerHTML) o texto con tabuladores a filas como las del Excel. Puro. */
    function filasDesdeTabla(entrada, opts) {
        const raw = String(entrada == null ? '' : entrada);
        if (!raw.trim()) return [];
        if (/<(?:table|tr)\b/i.test(raw)) {
            const html = /<table\b/i.test(raw) ? raw : `<table>${raw}</table>`;
            const Parser = (opts && typeof opts.DOMParser === 'function') ? opts.DOMParser : (typeof DOMParser === 'function' ? DOMParser : null);
            if (Parser) {
                const doc = new Parser().parseFromString(html, 'text/html');
                const BLOQUES = new Set(['BR', 'P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR']);
                const IGNORAR = /^(SCRIPT|STYLE|NOSCRIPT|SVG|IFRAME|OBJECT|EMBED|IMG|TEMPLATE)$/;
                const textoNodo = (nd) => {
                    if (!nd) return '';
                    if (nd.nodeType === 3) return nd.nodeValue || '';
                    if (nd.nodeType !== 1) return '';
                    const tag = String(nd.tagName || '').toUpperCase();
                    if (IGNORAR.test(tag)) return '';
                    if (tag === 'BR') return ' ';
                    let s = '';
                    for (let ch = nd.firstChild; ch; ch = ch.nextSibling) s += textoNodo(ch);
                    return BLOQUES.has(tag) ? (' ' + s + ' ') : s;
                };
                const todas = [...doc.querySelectorAll('table')];
                const hojas = todas.filter(t => !t.querySelector('table'));
                const elegida = hojas.find(t => RE_TABLA_CUADRO.test(textoNodo(t))) || hojas.find(t => t.querySelector('tr')) || todas[0];
                if (!elegida) return [];
                const grid = [];
                let maxCols = 0;
                [...elegida.querySelectorAll('tr')].forEach((tr, r) => {
                    if (!grid[r]) grid[r] = [];
                    let c = 0;
                    const celdas = [...tr.children].filter(el => /^(TD|TH)$/i.test(el.tagName || ''));
                    celdas.forEach(el => {
                        while (grid[r][c] !== undefined) c++;
                        const cs = Math.max(1, Math.min(50, parseInt(el.getAttribute('colspan') || '1', 10) || 1));
                        const rs = Math.max(1, Math.min(50, parseInt(el.getAttribute('rowspan') || '1', 10) || 1));
                        grid[r][c] = normalizarCeldaTabla(textoNodo(el));
                        for (let dr = 0; dr < rs; dr++) {
                            for (let dc = 0; dc < cs; dc++) {
                                if (dr === 0 && dc === 0) continue;
                                if (!grid[r + dr]) grid[r + dr] = [];
                                grid[r + dr][c + dc] = null;
                            }
                        }
                        c += cs;
                        if (c > maxCols) maxCols = c;
                    });
                });
                return grid.map(f => { const row = f || []; while (row.length < maxCols) row.push(null); return row.map(x => x === undefined ? null : x); });
            }
            // Respaldo puro para entornos sin DOMParser (ej. pruebas Node sin navegador): nunca usa innerHTML ni ejecuta código
            const limpio = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*\/?>/gi, '');
            const reTbl = /<(\/?)table(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>/gi, pila = [], hojas = [];
            let mt;
            while ((mt = reTbl.exec(limpio)) !== null) {
                if (!mt[1]) { if (pila.length) pila[pila.length - 1].hija = true; pila.push({ ini: mt.index, hija: false }); }
                else if (pila.length) { const top = pila.pop(); if (!top.hija) hojas.push(limpio.slice(top.ini, mt.index + mt[0].length)); }
            }
            const textoPlano = (frag) => decodificarEntidades(String(frag || '').replace(/<br\s*\/?>/gi, ' ').replace(/<\/?(?:p|div|li|h[1-6]|hr)\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, ''));
            const tbl = hojas.find(h => RE_TABLA_CUADRO.test(textoPlano(h))) || hojas[0] || limpio;
            const grid = []; let maxCols = 0, r = 0;
            const reTr = /<tr(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>([\s\S]*?)(?:<\/tr\s*>|(?=<tr\b|<\/tbody|<\/thead|<\/tfoot|<\/table|$))/gi;
            let mtr;
            while ((mtr = reTr.exec(tbl)) !== null) {
                const bodyTr = mtr[1];
                const reTd = /<(t[dh])((?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?)>([\s\S]*?)(?:<\/\1\s*>|(?=<t[dh]\b|<\/tr|$))/gi;
                const celdas = []; let mtd;
                while ((mtd = reTd.exec(bodyTr)) !== null) celdas.push({ attrs: mtd[2] || '', inner: mtd[3] || '' });
                if (!celdas.length) continue;
                if (!grid[r]) grid[r] = [];
                let c = 0;
                celdas.forEach(cl => {
                    while (grid[r][c] !== undefined) c++;
                    const mCs = /\bcolspan\s*=\s*(?:"(\d{1,2})"|'(\d{1,2})'|(\d{1,2}))/i.exec(cl.attrs);
                    const mRs = /\browspan\s*=\s*(?:"(\d{1,2})"|'(\d{1,2})'|(\d{1,2}))/i.exec(cl.attrs);
                    const cs = Math.max(1, Math.min(50, Number(mCs && (mCs[1] || mCs[2] || mCs[3])) || 1));
                    const rs = Math.max(1, Math.min(50, Number(mRs && (mRs[1] || mRs[2] || mRs[3])) || 1));
                    grid[r][c] = normalizarCeldaTabla(textoPlano(cl.inner));
                    for (let dr = 0; dr < rs; dr++) {
                        for (let dc = 0; dc < cs; dc++) {
                            if (dr === 0 && dc === 0) continue;
                            if (!grid[r + dr]) grid[r + dr] = [];
                            grid[r + dr][c + dc] = null;
                        }
                    }
                    c += cs;
                    if (c > maxCols) maxCols = c;
                });
                r++;
            }
            return grid.map(f => { const row = f || []; while (row.length < maxCols) row.push(null); return row.map(x => x === undefined ? null : x); });
        }
        // Texto plano con tabuladores (copiado desde Gmail / Excel / Sheets)
        if (!raw.includes('\t')) return [];
        const rows = []; let row = [], cur = '', enCom = false;
        for (let i = 0; i < raw.length; i++) {
            const ch = raw[i];
            if (enCom) {
                if (ch === '"' && raw[i + 1] === '"') { cur += '"'; i++; }
                else if (ch === '"') enCom = false;
                else cur += ch;
            } else if (ch === '"' && !cur) {
                enCom = true;
            } else if (ch === '\t') {
                row.push(normalizarCeldaTabla(cur)); cur = '';
            } else if (ch === '\r' || ch === '\n') {
                if (ch === '\r' && raw[i + 1] === '\n') i++;
                row.push(normalizarCeldaTabla(cur)); cur = '';
                if (row.some(x => x !== null)) rows.push(row);
                row = [];
            } else {
                cur += ch;
            }
        }
        if (cur || row.length) {
            row.push(normalizarCeldaTabla(cur));
            if (row.some(x => x !== null)) rows.push(row);
        }
        const maxCols = rows.reduce((m, f) => Math.max(m, f.length), 0);
        return rows.map(f => { while (f.length < maxCols) f.push(null); return f; });
    }
    /** Firma normalizada de un cuadro para quitar tablas repetidas en respuestas y reenvíos. Puro. */
    function firmaTablaFilas(filas) {
        return (filas || []).map(f => (f || []).map(c => celda(c).toUpperCase()).join('\t')).filter(Boolean).join('\n');
    }
    /** Quita tablas repetidas (mismas filas normalizadas). Cuando un cuadro se repite en respuestas/reenvíos, conserva el correo ORIGINAL (el más antiguo con fecha). Puro. */
    function deduplicarTablas(items) {
        const porSig = new Map(), orden = [];
        (items || []).forEach(it => {
            const filas = Array.isArray(it) ? it : (it && it.filas);
            const sig = firmaTablaFilas(filas);
            if (!sig) return;
            if (!porSig.has(sig)) {
                porSig.set(sig, it);
                orden.push(sig);
            } else {
                const prev = porSig.get(sig);
                const fPrev = prev && prev.fecha ? String(prev.fecha) : '';
                const fAct = it && it.fecha ? String(it.fecha) : '';
                if (fAct && (!fPrev || fAct < fPrev)) porSig.set(sig, it);
            }
        });
        return orden.map(sig => porSig.get(sig));
    }
    function extraerDistribucionExcel(filas) {
        const r = { tipo: 'DIST_OC', avisos: [], columnas: [], lineas: [], variante: 'EXCEL' };
        const iCab = filas.findIndex((f, n) => n < 15 && (f || []).some(c => /(?:MEMO|SDC)\s*(?:N\s*[°º.]?|[°º#])|\bSDC\s+\d/i.test(celda(c))));
        { const f0 = filas.slice(0, Math.max(5, iCab >= 0 ? iCab + 1 : 5)).map(f => (f || []).map(celda).join(' ')).join(' '), mo = /(\d{3,8}-\d{1,5}-[A-Z]{2}\d{2})/.exec(f0); if (mo) r.numeroOC = mo[1]; }
        if (iCab < 0) { r.avisos.push('No encontré las columnas "MEMO N° …" o "SDC° …" en el Excel.'); return r; }
        const cab = filas[iCab] || [];
        const grupos = [];                       // una columna por memo/SDC+centro; si el centro trae varios CDP (columnas) se juntan
        const RE_TIT_DESC = /^(?:descripci|productos?$|solicitado$|detalle|insumos?$|art[ií]culos?$|[ií]tem$|nombre|glosa)/i;
        const iTit = filas.findIndex((f, n) => n >= iCab && (f || []).some(c => RE_TIT_DESC.test(celda(c))));
        const tit0 = filas[iTit >= 0 ? iTit : iCab + 1] || [];
        const cDesc0 = Math.max(0, tit0.findIndex(c => RE_TIT_DESC.test(celda(c))));
        const sigFila = filas[iCab + 1] || null;
        const subCab = (sigFila && (iTit > iCab || !celda(sigFila[cDesc0]))) ? sigFila : null;
        let usoSubCab = false;
        cab.forEach((c, i) => {
            const t = celda(c);
            let m = /MEMO\s*(?:N\s*[°º.]?|#)\s*(\d+)\s*(.*?)\s*(?:CDP\s*(?:N\s*[°º.]?|[°º#])?\s*(\d+(?:\s*(?:[-–/,]|y|al?)\s*\d+)*))?$/i.exec(t);
            let centro = '', financiamiento = '', cdps = [];
            if (m) {
                let medio = String(m[2] || '').replace(/^[\s\-–:]+/, '');
                if (!m[3]) {
                    const mc = /\bCDP\s*(?:N\s*[°º.]?|[°º#])?\s*(\d+(?:\s*(?:[-–/,]|y|al?)\s*\d+)*)/i.exec(medio);
                    if (mc) { cdps = parsearCDPsTexto(mc[1]); medio = limpiar(medio.slice(0, mc.index) + ' ' + medio.slice(mc.index + mc[0].length)); }
                } else {
                    cdps = parsearCDPsTexto(m[3]);
                }
                const sep = separarFinanciamientoYCentro(medio);
                centro = sep.centro; financiamiento = sep.financiamiento;
            } else {
                // Formato "SDC°76 CDP°4362-5319 Cesfam San Manuel (PERCAPITA)"
                m = /SDC\s*(?:N\s*[°º.]?|[°º#])?\s*(\d+)\s*(?:CDP\s*(?:N\s*[°º.]?|[°º#])?\s*(\d+(?:\s*(?:[-–/,]|y|al?)\s*\d+)*))?\s*(.*)$/i.exec(t);
                if (!m) return;
                cdps = m[2] ? parsearCDPsTexto(m[2]) : [];
                let resto = limpiar(m[3] || '');
                const mFin = /\(([^)]+)\)\s*$/.exec(resto);
                if (mFin) {
                    financiamiento = mFin[1].trim().toUpperCase();
                    resto = limpiar(resto.slice(0, mFin.index));
                }
                const sep = separarFinanciamientoYCentro(resto);
                centro = sep.centro;
                if (!financiamiento && sep.financiamiento) financiamiento = sep.financiamiento;
            }
            const memo = m[1];
            // Si el MEMO tiene colspan sobre centros en la fila siguiente (ej. MEMO N° 66 -> SAR | IMAGENES), abrir una columna por centro
            if (!centro && subCab) {
                const esSubCentro = (txt) => txt && !/^(?:cant|total|monto|cdp|valor|precio|descripci|producto|solicitado|financiamiento|percapita|minsal|presupuesto)/i.test(txt) && !/^[\d$.,\s-]+$/.test(txt);
                const subCols = [];
                for (let j = i; j < cab.length; j++) {
                    if (j > i && celda(cab[j])) break;
                    const st = celda(subCab[j]);
                    if (esSubCentro(st)) subCols.push({ j, st });
                }
                if (subCols.length >= 1) {
                    usoSubCab = true;
                    subCols.forEach(({ j, st }) => {
                        const sepSub = separarFinanciamientoYCentro(st);
                        const ct = sepSub.centro || normalizarCentro(st);
                        let gSub = grupos.find(x => x.memo === memo && x.centro === ct);
                        if (!gSub) { gSub = { memo, centro: ct, financiamiento: financiamiento || sepSub.financiamiento, cdps: [...cdps], idx: [], key: `${slug(ct) || 'col' + (grupos.length + 1)}-${memo}` }; grupos.push(gSub); }
                        gSub.idx.push(j);
                    });
                    return;
                }
            }
            let g = grupos.find(x => x.memo === memo && x.centro === centro);
            if (!g) { g = { memo, centro, financiamiento, cdps: [], idx: [], key: `${slug(centro) || 'col' + (grupos.length + 1)}-${memo}` }; grupos.push(g); }
            else if (!g.financiamiento && financiamiento) g.financiamiento = financiamiento;
            cdps.forEach(d => { if (!g.cdps.includes(d)) g.cdps.push(d); }); g.idx.push(i);
        });
        if (!grupos.length) { r.avisos.push('No se leyó ningún memo o SDC en el encabezado del Excel.'); return r; }
        // fila de títulos (DESCRIPCION / PRODUCTOS / SOLICITADO / PROVEEDOR / VALOR NETO / CANTIDAD…)
        const tit = filas[iTit >= 0 ? iTit : iCab + 1] || [];
        const esCant = (i) => /^cant/i.test(celda(tit[i])), esTot = (i) => /^(?:total|monto)$/i.test(celda(tit[i])) || /^monto$/i.test(celda(cab[i]));
        grupos.forEach(g => { g.idx = g.idx.map(i => esCant(i) ? i : (esTot(i) && esCant(i - 1)) ? i - 1 : esCant(i + 1) ? i + 1 : i); });
        const cDesc = Math.max(0, tit.findIndex(c => RE_TIT_DESC.test(celda(c))));
        const cId = tit.findIndex(c => /^(?:id|c[oó]digo(?:\s*mp)?)$/i.test(celda(c)));
        const cProv = tit.findIndex(c => /^proveedor/i.test(celda(c)));
        let cNeto = tit.findIndex(c => /valor\s*neto|precio|neto\s*unit|v\.?\s*unit/i.test(celda(c)));
        if (cNeto < 0) cNeto = tit.findIndex((c, idx) => idx > cDesc && idx < Math.min(...grupos.map(g => g.idx[0])) && /^monto$/i.test(celda(c)));
        const cTot = tit.findIndex(c => /cantidad\s*total/i.test(celda(c)));
        const num = parsearNumeroCuadro;
        const ETQ = { NETO: 'neto', IVA: 'iva', TOTAL: 'total', 'TOTAL IVA INCLUIDO': 'total', 'TOTAL CON IVA': 'total', 'TOTAL C/IVA': 'total', PRESUPUESTO: 'presupuesto', 'PRESUPUESTO POR CENTRO': 'presupuesto', SALDO: 'saldo' };
        const normEtq = (v) => celda(v).toUpperCase().replace(/[:.\s]+$/g, '').replace(/\s+/g, ' ');
        const pie = {}, pares = grupos.some(g => esTot(g.idx[0] + 1)), desp = pares ? 1 : 0, iPrim = Math.min(...grupos.map(g => g.idx[0]));   /* formato «CANTIDAD | TOTAL/MONTO» por memo: los montos del pie están en la columna derecha */
        // Fila "CDP" debajo del encabezado (entre iCab e iTit, o justo debajo de iTit): une sus números al memo de cada columna
        const esFilaCDP = (f) => {
            if (!f) return false;
            const izq = f.slice(0, Math.max(1, iPrim)).map(celda).filter(Boolean);
            return izq.some(t => /^(?:n\s*[°º.]?\s*)?cdp(?:\s*(?:n\s*[°º.]?|[°º#]))?[:.]?$/i.test(t));
        };
        const absorberFilaCDP = (f) => {
            grupos.forEach(g => {
                g.idx.forEach(i => {
                    const raw = celda(f[i]) || (pares ? celda(f[i + 1]) : '');
                    if (!raw) return;
                    parsearCDPsTexto(raw).forEach(d => { if (!g.cdps.includes(d)) g.cdps.push(d); });
                });
            });
        };
        if (iTit > iCab + 1) {
            for (let k = iCab + 1; k < iTit; k++) { if (esFilaCDP(filas[k])) absorberFilaCDP(filas[k]); }
        }
        const provConteo = new Map();
        let enPie = false;
        const iInicioDatos = Math.max(iTit >= 0 ? iTit : iCab + 1, usoSubCab ? iCab + 1 : iCab) + 1;
        for (let n = iInicioDatos; n < filas.length; n++) {
            const f = filas[n] || [];
            if (!r.lineas.length && !enPie && esFilaCDP(f)) { absorberFilaCDP(f); continue; }
            const d = celda(f[cDesc]), e = ETQ[normEtq(f[cDesc + 1])] || ETQ[normEtq(d)] || (!d ? ETQ[(f.slice(0, iPrim).map(normEtq).find(x => ETQ[x]) || '')] : undefined);
            if (e && (!d || ETQ[normEtq(d)])) { pie[e] = f; enPie = true; continue; }
            const txtFila = f.map(celda).filter(Boolean).join(' ');
            if (!d && /contra\s*parte\s*t[eé]cnica|direcci[oó]n\s*de\s*despacho/i.test(txtFila)) {
                r.notaDespacho = txtFila;
                const mc = /contra\s*parte\s*t[eé]cnica(?:\s+para[^:\n]*?)?\s*(?:\bes\b|:|;)\s*([^,;:\n]+?)(?=\s+contacto|\s+correo|\s*,|$)/i.exec(txtFila);
                if (mc) r.contraparte = limpiar(mc[1]);
                const mt = /contacto\s*[:;]?\s*([+\d][\d\s-]{6,15}\d)/i.exec(txtFila);
                if (mt) r.contacto = limpiar(mt[1]);
                const me = /correo(?:\s+electr[oó]nico)?\s*[:;]?\s*(\S+@\S+)/i.exec(txtFila);
                if (me) r.emailContacto = me[1].replace(/[,.;]+$/, '');
                const md = /direcci[oó]n\s*de\s*despacho\s*[:;]?\s*([^,]+?)(?=\s*,?\s*favor\b|$)/i.exec(txtFila);
                if (md) r.direccionDespacho = limpiar(md[1]);
                continue;
            }
            if (d && /^despacho\b/i.test(d) && !(cNeto >= 0 && num(f[cNeto]) > 0)) { r.notaDespacho = d; continue; }
            if (enPie) continue;   /* al llegar a NETO/IVA/TOTAL se detiene la lectura de ítems e ignora celdas sueltas inferiores (ej. H71) */
            if (!d || (cNeto >= 0 && f[cNeto] != null && typeof f[cNeto] !== 'number' && num(f[cNeto]) === 0)) continue;
            const idCol = (cId >= 0 && cId !== cDesc) ? ((/^(?:ID\s*[:#°º.]?\s*)?(\d{5,9})$/i.exec(celda(f[cId])) || [])[1] || '') : '';
            const id = (/^\((\d{5,9})\)/.exec(d) || /^ID\s*[:#°º.]?\s*(\d{5,9})\b/i.exec(d) || [])[1] || idCol;
            const provFila = cProv >= 0 ? celda(f[cProv]) : '';
            if (provFila) provConteo.set(provFila, (provConteo.get(provFila) || 0) + 1);
            const l = { id, descripcion: limpiar(d.replace(/^\(\d+\)\s*/, '').replace(/^ID\s*[:#°º.]?\s*\d{5,9}\s*[-–:]?\s*/i, '')), ...(provFila ? { proveedor: provFila } : {}), valorNeto: cNeto >= 0 ? num(f[cNeto]) : 0, dist: {}, totalDeclarado: cTot >= 0 && f[cTot] != null && f[cTot] !== '' ? num(f[cTot]) : null };
            grupos.forEach(g => { const q = g.idx.reduce((t, i) => t + num(f[i]), 0); if (q > 0) l.dist[g.key] = q; });
            if (Object.keys(l.dist).length || l.valorNeto) r.lineas.push(l);
        }
        if (provConteo.size) r.proveedor = [...provConteo.entries()].sort((a, b) => b[1] - a[1])[0][0];
        r.columnas = grupos.map(g => { const c = { memo: g.memo, centro: g.centro, financiamiento: g.financiamiento || '', cdps: g.cdps, cdp: g.cdps.join('-'), key: g.key }; Object.keys(ETQ).forEach(k => { const v = pie[ETQ[k]]; if (v) c[ETQ[k]] = Math.round(g.idx.reduce((t, i) => t + num(v[i + desp]), 0)); }); return c; });
        const totalesLeidos = new Map();
        r.columnas.forEach(c => { if (c.total) totalesLeidos.set(c.key, c.total); });
        if (pie.total) {
            const ultCol = Math.max(...grupos.flatMap(g => g.idx)) + desp;
            for (let j = ultCol + 1; j < pie.total.length; j++) {
                const tg = Math.round(num(pie.total[j]));
                if (tg > 0) { r.totalGeneral = tg; break; }
            }
        }
        cuadrarTotales(r);
        if (!r.lineas.length) r.avisos.push('No se detectaron productos en el Excel.');
        r.lineas.forEach(l => { const sm = Object.values(l.dist).reduce((t, x) => t + x, 0); if (l.totalDeclarado != null && sm !== l.totalDeclarado) r.avisos.push(`"${l.descripcion.slice(0, 40)}": las columnas suman ${sm} y el cuadro indica ${l.totalDeclarado}.`); });
        r.columnas.forEach(c => {
            const calc = r.lineas.reduce((t, l) => t + (l.dist[c.key] || 0) * l.valorNeto, 0);
            const totCalc = Math.round(calc * 1.19);
            const totCuadro = totalesLeidos.get(c.key) || c.total || 0;
            if (c.neto && calc && Math.abs(calc - c.neto) > 1) r.avisos.push(`Memo ${c.memo} ${c.centro}: cantidades × precio = ${Math.round(calc).toLocaleString('es-CL')} y el cuadro indica neto ${c.neto.toLocaleString('es-CL')}.`);
            if (totCuadro && calc > 0 && Math.abs(totCalc - totCuadro) > 2) r.avisos.push(`Memo ${c.memo} ${c.centro}: cantidades × precio + 19% IVA = ${totCalc.toLocaleString('es-CL')} y el cuadro indica total ${totCuadro.toLocaleString('es-CL')}.`);
            if (!c.neto && calc > 0 && totCuadro) { c.neto = Math.round(calc); c.iva = Math.round(calc * 0.19); }
            if (!c.cdp) r.avisos.push(`Memo ${c.memo} ${c.centro}: no se leyó el CDP.`);
        });
        return r;
    }
    /** Orden de compra en Excel (lectura genérica: busca el N° de orden y la tabla Producto/Cantidad/Precio). */
    function extraerOCExcel(filas) {
        const r = { tipo: 'OC_MP', avisos: ['Orden leída desde Excel: revisa cada dato.'], lineas: [], memos: [] };
        const todo = filas.map(f => (f || []).map(celda).join(' | ')).join('\n');
        r.numeroOC = ((/(\d{3,8}-\d{1,5}-[A-Z]{2}\d{2})/.exec(todo)) || [])[1] || '';
        const dato = (re) => { const m = re.exec(todo); return m ? limpiar(m[1]) : ''; };
        r.proveedor = dato(/(?:SE[ÑN]OR\s*\(ES\)|PROVEEDOR)\s*:?\s*\|?\s*([^|\n]+)/i);
        r.rutProveedor = ((/(\d{1,2}\.\d{3}\.\d{3}-[\dkK])/.exec(todo)) || [])[1] || '';
        const fe = /(\d{2}-\d{2}-\d{4})/.exec(dato(/FECHA\s*(?:ENV[IÍ]O|EMISI[OÓ]N)[^|\n]*\|?\s*([^|\n]+)/i)); r.emitida = fe ? fechaISO(fe[1]) : '';
        const mm = /MEMO\s*N\s*[°º]?\s*(\d+(?:\s*[-,/y]\s*\d+)*)(?:\s*-\s*([^|\n]+))?/i.exec(todo);
        r.memos = mm ? mm[1].split(/\s*[-,/y]\s*/).filter(Boolean) : []; r.memo = r.memos.join('-'); r.descripcion = mm && mm[2] ? limpiar(mm[2]) : '';
        const iH = filas.findIndex(f => { const t = (f || []).map(celda).join('|'); return /producto|descripci/i.test(t) && /cantidad/i.test(t) && /precio|valor|neto/i.test(t); });
        if (iH < 0) { r.avisos.push('No encontré la tabla de productos (Producto / Cantidad / Precio): ingrésalos a mano.'); return r; }
        const h = (filas[iH] || []).map(celda), col = (re) => h.findIndex(c => re.test(c));
        const cD = col(/descripci|producto|especificaciones\s*comprador/i), cQ = col(/^cantidad/i), cP = col(/precio|neto\s*unit|valor\s*neto/i), cT = col(/valor\s*total|^total/i), cC = col(/c[oó]digo|^id$/i);
        const nm = (v) => typeof v === 'number' ? v : (Number(String(v == null ? '' : v).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')) || 0);
        for (let n = iH + 1; n < filas.length; n++) {
            const f = filas[n] || [], d = celda(f[cD]), q = nm(f[cQ]); if (!d && !q) { if (r.lineas.length) break; else continue; } if (!d || !(q > 0) || /^(neto|total|iva|subtotal)/i.test(d)) { if (r.lineas.length) break; else continue; }
            const cod = /^\((\d{4,9})\)/.exec(d);
            r.lineas.push({ descripcion: limpiar(d.replace(/^\(\d+\)\s*/, '')), codigoMP: cod ? cod[1] : '', licitacion: '', cantidad: q, valorNeto: nm(f[cP]), totalLinea: cT >= 0 ? nm(f[cT]) : 0 });
        }
        if (!r.lineas.length) r.avisos.push('No se detectaron productos: ingrésalos a mano.');
        ['numeroOC', 'proveedor'].forEach(k => { if (!r[k]) r.avisos.push(`No se encontró: ${k === 'numeroOC' ? 'N° de orden' : 'proveedor'}.`); });
        return r;
    }
    // ------------------------------------------------------------------
    // Lector: Orden de compra escaneada / foto (v21.234)
    // Dos vías complementarias:
    //   1) IA visual (Apps Script accion "ordenCompra"): para PDF escaneado
    //      sin texto, escaneo con OCR ruidoso o fotografía directa de la OC.
    //      Descarta automáticamente hojas en blanco (escaneos a doble cara).
    //   2) OCR embebido local (OC_MP_OCR): respaldo instantáneo sin red ni script
    //      cuando el escáner incrustó capa de texto con errores típicos de OCR.
    // ------------------------------------------------------------------
    const recorteNota = (t) => limpiar(String(t || '').replace(/\s*(PRESUPUESTO\s+(M[AÁ]XIMO|DISPONIBLE)|\*\s*EL PROVEEDOR).*$/i, ''));

    /** Normaliza y valida el JSON de una OC devuelto por IA visual (puro, testeable). */
    function normalizarOCEscaneada(j) {
        const o = j && typeof j === 'object' ? j : {};
        const r = { tipo: 'OC_MP', origenLectura: 'ESCANEADA_IA', avisos: ['Orden leída desde documento escaneado / foto (IA): revisa cada dato antes de ingresar.'] };
        const ocMatch = /(\d{3,8}-\d{1,5}-[A-Z]{2}\d{2})/i.exec(String(o.numeroOC || ''));
        r.numeroOC = ocMatch ? ocMatch[1].toUpperCase() : limpiar(o.numeroOC).toUpperCase();
        r.proveedor = limpiar(o.proveedor);
        const rutM = /(\d{1,2}\.?\d{3}\.?\d{3}-[\dkK])/.exec(String(o.rutProveedor || ''));
        r.rutProveedor = rutM ? rutM[1].toUpperCase() : limpiar(o.rutProveedor);
        r.emitida = fechaFlexibleISO(o.emitida);
        const hm = /(\d{2}:\d{2})/.exec(String(o.emitidaHora || o.emitida || ''));
        r.emitidaHora = hm ? hm[1] : '';
        r.fechaEntrega = fechaFlexibleISO(o.fechaEntrega);
        r.estadoMP = limpiar(o.estadoMP);
        r.unidadCompra = limpiar(o.unidadCompra);
        r.direccionDespacho = limpiar(o.direccionDespacho);
        r.formaPago = limpiar(o.formaPago);
        r.emailFactura = limpiar(o.emailFactura);
        r.fuenteFinanciamiento = limpiar(o.fuenteFinanciamiento);
        const rawMemos = Array.isArray(o.memos) ? o.memos.map(x => String(x || '').replace(/\D/g, '')).filter(Boolean) : [];
        if (!rawMemos.length && o.memo) {
            String(o.memo).split(/\s*[-,/y]\s*/).map(x => x.replace(/\D/g, '')).filter(Boolean).forEach(x => rawMemos.push(x));
        }
        if (!rawMemos.length && o.observaciones) {
            const mm = /MEMO\s*N\s*[°º"'.,]?\s*(\d+(?:\s*[-,/y]\s*\d+)*)(?:\s*-\s*([^\n]+))?/i.exec(String(o.observaciones));
            if (mm) {
                mm[1].split(/\s*[-,/y]\s*/).filter(Boolean).forEach(x => rawMemos.push(x));
                if (!o.descripcion && mm[2]) o.descripcion = mm[2];
            }
        }
        r.memos = [...new Set(rawMemos)];
        r.memo = r.memos.join('-');
        r.descripcion = limpiar(o.descripcion);
        r.contraparte = limpiar(o.contraparte);
        r.contacto = limpiar(o.contacto);
        r.horario = limpiar(o.horario);
        r.convenioMarco = Boolean(o.convenioMarco) || /-CM\d{2}$/i.test(r.numeroOC);
        r.totalNeto = typeof o.totalNeto === 'number' ? Math.round(o.totalNeto) : montoOCR(o.totalNeto);
        r.iva = typeof o.iva === 'number' ? Math.round(o.iva) : montoOCR(o.iva);
        r.total = typeof o.total === 'number' ? Math.round(o.total) : montoOCR(o.total);
        if (!r.iva && r.total && r.totalNeto) r.iva = r.total - r.totalNeto;

        r.lineas = (Array.isArray(o.lineas) ? o.lineas : []).map(l => {
            const rawDesc = limpiar(l && (l.descripcion || l.especificaciones || l.producto));
            const codEnDesc = /^\((\d{4,9})\)\s*/.exec(rawDesc);
            const desc = recorteNota(rawDesc.replace(/^\(\d{4,9}\)\s*/, ''));
            // Solo se guarda codigoMP si viene como ID de Convenio Marco entre paréntesis (no el código ONU genérico de 8 dígitos)
            const codExplicito = l && l.codigoMP && r.convenioMarco ? String(l.codigoMP).replace(/\D/g, '') : '';
            const codigoMP = codEnDesc ? codEnDesc[1] : (/^\d{4,9}$/.test(codExplicito) ? codExplicito : '');
            const cantidad = typeof (l && l.cantidad) === 'number' ? Math.round(l.cantidad) : Math.round(montoOCR(l && l.cantidad));
            const valorNeto = typeof (l && l.valorNeto) === 'number' ? l.valorNeto : montoOCR(l && (l.valorNeto != null ? l.valorNeto : l.precioUnitario));
            const totalLinea = typeof (l && l.totalLinea) === 'number' ? l.totalLinea : montoOCR(l && (l.totalLinea != null ? l.totalLinea : l.valorTotal));
            const lic = limpiar(l && l.licitacion);
            const linea = {
                descripcion: desc,
                codigoMP,
                licitacion: /^\d+-\d+-[A-Z]+\d+$/.test(lic) ? lic : '',
                cantidad,
                valorNeto,
                totalLinea: totalLinea || (cantidad && valorNeto ? Math.round(cantidad * valorNeto) : 0)
            };
            if (valorNeto && totalLinea && Math.round(valorNeto * cantidad) !== Math.round(totalLinea)) {
                r.avisos.push(`Línea "${desc.slice(0, 40)}": cantidad × precio (${Math.round(valorNeto * cantidad).toLocaleString('es-CL')}) no coincide con el valor total (${Math.round(totalLinea).toLocaleString('es-CL')}). Revísala.`);
            }
            return linea;
        }).filter(l => l.descripcion && l.cantidad > 0);

        if (!r.lineas.length) r.avisos.push('No se detectaron productos: ingrésalos a mano.');
        const suma = r.lineas.reduce((t, l) => t + (l.totalLinea || 0), 0);
        if (r.totalNeto && suma && Math.abs(suma - r.totalNeto) > 2) {
            r.avisos.push(`La suma de las líneas (${Math.round(suma).toLocaleString('es-CL')}) no coincide con el neto de la orden (${Math.round(r.totalNeto).toLocaleString('es-CL')}).`);
        }
        ['numeroOC', 'proveedor', 'emitida'].forEach(k => {
            if (!r[k]) r.avisos.push(`No se encontró: ${({ numeroOC: 'N° de orden', proveedor: 'proveedor', emitida: 'fecha de envío' })[k]}.`);
        });
        return r;
    }

    /** Reconoce una OC de Mercado Público con capa de texto OCR ruidosa (ej. "N\": 1298355-995-AG26"). */
    function reconoceOC_OCR(texto) {
        const t = String(texto || '');
        if (/FACTU[RH]A\s+(?:(?:NO\s+AFECTA\s+O\s+)?EXENTA\s+)?ELECT[RB][OÓ]NICA/i.test(t)) return false;
        const tieneOC = /\b\d{4,8}-\d{1,5}-(?:AG|CM|SE|LE|LP|TD)\d{2}\b/i.test(t);
        const tieneMarca = /ORDEN\s+DE\s+COMPRA/i.test(t) || (/SE[ÑN]OR\s*\(?ES\)?/i.test(t) && /DESPACHO|CANTIDAD|UN[ILÑ]DAD|NETO/i.test(t));
        return tieneOC && tieneMarca;
    }

    /** Extrae datos y productos desde un PDF escaneado con capa de texto OCR ruidosa (respaldo local). */
    function extraerOC_OCR(items) {
        const TOL_OCR = 6;
        const orden = [...(items || [])].filter(i => limpiar(i.str)).sort((a, b) => a.y - b.y || a.x - b.x);
        const L = [];
        for (const it of orden) {
            const l = L.find(o => Math.abs(o.y - it.y) <= TOL_OCR);
            if (l) l.items.push(it); else L.push({ y: it.y, items: [it] });
        }
        L.forEach(l => { l.items.sort((a, b) => a.x - b.x); l.x = l.items[0].x; l.texto = limpiar(l.items.map(i => i.str).join(' ')); });
        L.sort((a, b) => a.y - b.y);
        const T = L.map(l => l.texto), todo = T.join('\n');

        const r = { tipo: 'OC_MP', origenLectura: 'ESCANEADA_OCR', avisos: ['Orden leída desde texto OCR del escáner: revisa tildes, descripciones y montos antes de ingresar.'] };
        const ocExplicit = /N\s*[°º"'.,o]?\s*[:;|]?\s*(\d{4,8}-\d{1,5}-(?:AG|CM|SE|LE|LP|TD)\d{2})/i.exec(todo);
        const ocAny = /\b(\d{4,8}-\d{1,5}-(?:AG|CM|SE|LE|LP|TD)\d{2})\b/i.exec(todo);
        r.numeroOC = (ocExplicit ? ocExplicit[1] : ocAny ? ocAny[1] : '').toUpperCase();

        // Proveedor (en la misma línea de SEÑOR(ES) o en la siguiente; ignora "CORP. MUNICIPAL MELIPILLA" si es el comprador en una guía adjunta)
        const esComprador = (s) => /CORP\.?\s*(?:MUNICIPAL|ÑIUN|MUN\s*C)|MELIPILLA\s+PARA\s+LA/i.test(String(s || ''));
        const idxsProv = T.map((t, idx) => (/SE[ÑN]OR\s*\(?ES\)?/i.test(t) ? idx : -1)).filter(idx => idx >= 0);
        r.proveedor = ''; r.rutProveedor = '';
        for (const iProv of idxsProv) {
            let prov = limpiar(T[iProv].replace(/^.*SE[ÑN]OR\s*\(?ES\)?\s*[:;|]?/i, ''));
            if (!prov && T[iProv + 1] && !/^RUT\b/i.test(T[iProv + 1])) prov = limpiar(T[iProv + 1]);
            if (esComprador(prov)) continue;
            r.proveedor = prov.toUpperCase();
            const rutM = /(\d{1,2}\.\d{3}\.\d{3}-[\dkK])/.exec(T.slice(iProv, iProv + 6).join(' '));
            r.rutProveedor = (rutM && rutM[1] !== '71.293.900-1') ? rutM[1].toUpperCase() : '';
            if (r.proveedor) break;
        }

        const fe = /Fecha\s*Env[ií¡]o\s*OC[^0-9\n]{0,10}(\d{2}[-/]\d{2}[-/]\d{4})(?:[^\d\n]{1,5}(\d{2}:\d{2})(?::\d{2})?)?/i.exec(todo);
        r.emitida = fe ? fechaFlexibleISO(fe[1]) : '';
        r.emitidaHora = fe && fe[2] ? fe[2] : '';
        const fent = /FECHA\s*ENTREGA\s*PRODUCTOS[^0-9\n]{0,10}(\d{2}[-/]\d{2}[-/]\d{4})/i.exec(todo);
        r.fechaEntrega = fent ? fechaFlexibleISO(fent[1]) : '';
        const dato = (re) => { const m = re.exec(todo); return m ? limpiar(m[1]) : ''; };
        r.estadoMP = dato(/Estado\s*[:;|]\s*([^\n]+)/i);
        r.unidadCompra = dato(/Unidad\s*de\s*Compra\s*[:;|]\s*([^\n]+)/i);
        const iDir = T.findIndex(t => /DIRECCI[OÓ]N\s*DE\s*DESPACHO/i.test(t));
        if (iDir >= 0) {
            let dir = limpiar(T[iDir].replace(/^.*DIRECCI[OÓ]N\s*DE\s*DESPACHO\s*[:;|]?/i, ''));
            if (T[iDir + 1] && !/^(METODO|FORMA|DIRECCI[OÓ]N|C[OÓ]D|PRODUCTO)/i.test(T[iDir + 1])) dir = limpiar(dir + ' ' + T[iDir + 1]);
            r.direccionDespacho = dir;
        } else r.direccionDespacho = '';
        r.formaPago = dato(/FORMA\s*DE\s*PAGO\s*[:;|]\s*([^\n]+)/i);
        r.emailFactura = dato(/EMAIL\s*ENV[IÍ¡]O\s*FACTURA\s*[:;|]\s*(\S+@\S+)/i);
        r.fuenteFinanciamiento = dato(/Fuente\s*Financ[i¡]am[ei]nto\s*[:;|]\s*([^\n]+)/i).replace(/['\s]+/g, '');
        const mm = /MEMO\s*(?:N\s*)?[°º"'.,#]?\s*([0-9í¡lI]+(?:\s*[-,/y]\s*[0-9í¡lI]+)*)(?:\s*-\s*([^\n]+))?/i.exec(todo);
        r.memos = mm ? mm[1].replace(/[í¡lI]/g, '1').split(/\s*[-,/y]\s*/).filter(Boolean) : [];
        r.memo = r.memos.join('-');
        r.descripcion = mm && mm[2] ? limpiar(mm[2]) : '';
        r.contraparte = dato(/CONTRAPARTE\s*T[EÉ]CNICA\s*[:;|]\s*([^\n]+)/i);
        r.contacto = dato(/CONTACTO\s*[:;|]\s*([^\n]+)/i);
        r.horario = dato(/HORARIO\s*[:;|]\s*([^\n]+)/i);
        r.convenioMarco = /convenio\s*marco/i.test(todo) || /-CM\d{2}$/i.test(r.numeroOC);

        // Totales (soporta formato en línea "Neto $ 1.749.650" o en bloque apilado OCR "Neto\n...\nTotal $\n1.749.650")
        const totLinea = (re) => {
            for (const t of T) {
                if (re.test(t)) {
                    const nums = t.match(/['"]?\d[\d.,OolI]{2,}/g);
                    if (nums && nums.length) return montoOCR(nums[nums.length - 1]);
                }
            }
            return 0;
        };
        r.totalNeto = totLinea(/^Neto\b/i) || totLinea(/\bSubtotal\b/i);
        r.iva = totLinea(/19%\s*IVA/i);
        r.total = totLinea(/^Total\b/i);
        if (!r.totalNeto) {
            const iNeto = T.findIndex(t => /^Neto\b/i.test(t));
            if (iNeto >= 0) {
                const numsBloque = T.slice(iNeto, iNeto + 20).map(t => limpiar(t)).filter(t => /^['"]?[\d.,OolI]{1,}$/.test(t) && /\d/.test(t));
                if (numsBloque.length) {
                    const grandes = numsBloque.map(montoOCR).filter(v => v > 0);
                    if (grandes.length) r.totalNeto = grandes[0];
                    if (grandes.length >= 2) r.total = grandes[grandes.length - 1];
                }
            }
        }
        if (r.totalNeto && (!r.iva || Math.abs(r.iva - Math.round(r.totalNeto * 0.19)) > Math.max(5, r.totalNeto * 0.02))) {
            r.iva = Math.round(r.totalNeto * 0.19);
        }
        if (r.totalNeto && (!r.total || Math.abs(r.total - (r.totalNeto + r.iva)) > Math.max(5, r.totalNeto * 0.02))) {
            r.total = r.totalNeto + r.iva;
        }

        // --- Extracción de filas de productos tolerante a OCR (soporta 1D secuencial y 2D con columnas reales) ---
        const esInicioProducto = (t) => {
            const m = /^(\d[\d',.]{5,11})\s+(.+)$/.exec(t);
            if (!m) return false;
            if (/[.,]\d{2}$/.test(m[1])) return false;                // evita precios tipo "39.000,00" o "8.900.00"
            const digs = m[1].replace(/\D/g, '');
            if (digs.length < 7 || digs.length > 9) return false;
            if (/^\d{1,2}\.\d{3}\.\d{3}/.test(m[1])) return false;    // evita RUT
            return /[A-Za-zÁÉÍÓÚáéíóúÑñ]{3,}/.test(m[2]);             // una fila de producto siempre trae texto
        };
        const esFinTabla = (t) => /^(NOMBRE\s+ORDEN|FECHA\s+ENTREGA|DIRECCI[OÓ]N\s+DE|METODO\s+DE|FORMA\s+DE|D[i¡]sponib|Fuente\s+Financ|Observaciones|Derechos\s+del|Neto\b)/i.test(t);
        const reCuatroNums = /(\d[\d.,]*)\s+(\d[\d.,]*)\s+(\d[\d.,]*)\s+(['"]?\d[\d.,]*)\s*$/;
        const reCantUnidad = /\b(\d{1,6})\s+(C["'a-zA-Z]{1,3}ja|Cajas?|U[nñl][i¡l]d\w*|Unid\w*|Paquetes?|Sobres?|Frascos?|Rollos?|Bolsas?|Pares?|Par|Kits?|Litros?|Metros?|Ampollas?|Tubos?|Botellas?|Tarros?|Envases?|Displays?|Sets?|Bl[ií]ster\w*|Gal[oó]n(?:es)?|Bid[oó]n(?:es)?|Resmas?|Packs?|Piezas?)\b/gi;

        const bloques = [];
        let actual = null;
        for (const l of L) {
            const t = l.texto;
            if (esFinTabla(t)) { if (actual) { bloques.push(actual); actual = null; } continue; }
            if (esInicioProducto(t)) {
                if (actual) bloques.push(actual);
                actual = [l];
                continue;
            }
            if (actual) {
                actual.push(l);
                if (!reCuatroNums.test(actual[0].texto) && reCuatroNums.test(t)) { bloques.push(actual); actual = null; }
            }
        }
        if (actual) bloques.push(actual);

        // Detectar coordenadas 2D de columnas si el PDF tiene encabezados de tabla ("Especificaciones" / "Precio")
        const todosItems = L.flatMap(l => l.items);
        const maxX = todosItems.reduce((m, i) => Math.max(m, i.x || 0), 0);
        const hProdItem = todosItems.find(i => /^Producto$/i.test(limpiar(i.str)) && i.x > 40 && i.x < 160);
        const hCantItem = todosItems.find(i => /^Cant[i¡]dad/i.test(limpiar(i.str)) && i.x > 90 && i.x < 230);
        const hEspItems = todosItems.filter(i => /Espec[i¡]f/i.test(limpiar(i.str)) && i.x > 130 && i.x < 370).sort((a, b) => a.x - b.x);
        const hEspItem = hEspItems[0] || null;
        const hPreItem = todosItems.find(i => /^(Pr?l?ecio|PlEcio|Precio)$/i.test(limpiar(i.str)) && i.x > 300 && (!hEspItem || i.x > hEspItem.x + 60));

        // --- Modo 2D tolerante a inclinación del escáner (PDF con OCR o Tesseract en navegador) ---
        const extraerLineas2D = () => {
            if (maxX < 350) return [];
            const anclas = [];
            for (const l of L) {
                if (esFinTabla(l.texto)) continue;
                const izq = l.items.filter(it => it.x < 95).sort((a, b) => a.x - b.x);
                if (!izq.length) continue;
                const codTxt = limpiar(izq[0].str);
                if (/[.,]\d{2}$/.test(codTxt) || /^\d{1,2}\.\d{3}\.\d{3}/.test(codTxt)) continue;
                const digs = codTxt.replace(/\D/g, '');
                if (digs.length >= 7 && digs.length <= 9) {
                    const resto = l.items.filter(it => it.x >= 55).map(it => it.str).join(' ');
                    if (/[A-Za-zÁÉÍÓÚáéíóúÑñ]{3,}/.test(resto)) anclas.push({ y: izq[0].y, cod: digs });
                }
            }
            if (!anclas.length) return [];
            anclas.sort((a, b) => a.y - b.y);

            const xProd = hProdItem ? hProdItem.x - 10 : 65;
            const xCant = hCantItem ? hCantItem.x - 12 : 132;
            const xEsp = hEspItem ? hEspItem.x - 12 : 182;
            const xPre = hPreItem ? hPreItem.x - 18 : 358;
            const lFin = L.find(l => l.y > anclas[anclas.length - 1].y + 8 && esFinTabla(l.texto));
            const yFinTabla = lFin ? lFin.y - 4 : Infinity;

            const out2D = [];
            for (let k = 0; k < anclas.length; k++) {
                const y0 = anclas[k].y - 10;
                // Evita invadir otra página/sección (NOMBRE ORDEN, Neto, Observaciones) entre dos anclas
                const finIntermedio = L.find(l => l.y > anclas[k].y + 8 && (k + 1 >= anclas.length || l.y < anclas[k + 1].y - 10) && esFinTabla(l.texto));
                const y1 = finIntermedio ? finIntermedio.y - 4 : (k + 1 < anclas.length ? anclas[k + 1].y - 8 : yFinTabla);
                const fila = todosItems.filter(it => it.y >= y0 && it.y < y1);
                const colTxt = (xa, xb) => limpiar(fila.filter(it => it.x >= xa && it.x < xb).sort((a, b) => a.y - b.y || a.x - b.x).map(it => it.str).join(' '));

                const cantStr = colTxt(xCant, xEsp);
                const mCant = /\b(\d{1,6})\b/.exec(cantStr);
                const cantidad = mCant ? Number(mCant[1]) : 0;
                if (!(cantidad > 0)) continue;

                const prodCat = colTxt(xProd, xCant);
                const comprador = colTxt(xEsp, xPre);
                // Números en la banda derecha (>= xPre), agrupados por y cercano al ancla (tolera inclinación hasta ±22 pt)
                const numItems = fila.filter(it => it.x >= xPre && Math.abs(it.y - anclas[k].y) <= 22 && /\d/.test(it.str)).sort((a, b) => a.x - b.x);
                const nums = numItems.map(it => limpiar(it.str)).filter(t => /^['"]?[\d.,OolI]+$/.test(t) && /\d/.test(t));
                const precio = nums.length ? montoOCR(nums[0]) : 0;
                const valor = nums.length >= 2 ? montoOCR(nums[nums.length - 1]) : (precio ? Math.round(precio * cantidad) : 0);

                const cod = /^\((\d{4,9})\)\s*/.exec(comprador);
                const desc = recorteNota(limpiar(comprador.replace(/^\(\d{4,9}\)\s*/, ''))) || prodCat;
                if (!desc) continue;
                out2D.push({
                    descripcion: desc,
                    codigoMP: cod ? cod[1] : '',
                    licitacion: '',
                    cantidad,
                    valorNeto: precio,
                    totalLinea: valor || (precio ? Math.round(cantidad * precio) : 0)
                });
            }
            return out2D;
        };

        const lineas2D = extraerLineas2D();
        if (lineas2D.length) {
            r.lineas = lineas2D;
            r.lineas.forEach(l => {
                if (l.valorNeto && l.totalLinea && Math.round(l.valorNeto * l.cantidad) !== Math.round(l.totalLinea)) {
                    r.avisos.push(`Línea "${l.descripcion.slice(0, 40)}": cantidad × precio (${Math.round(l.valorNeto * l.cantidad).toLocaleString('es-CL')}) no coincide con el valor total (${Math.round(l.totalLinea).toLocaleString('es-CL')}). Revísala.`);
                }
            });
        } else {
            r.lineas = bloques.map(b => {
                const firstText = b[0].texto;
                const firstHasNums = reCuatroNums.test(firstText);
                const full = limpiar(b.map(l => l.texto).join(' '));
                // Si los 4 números están en la 1.ª línea (PDF 2D real), extraer de ahí y anexar continuación de Especificaciones
                const baseText = firstHasNums ? firstText : full;
                const sinCod = limpiar(baseText.replace(/^\d[\d',.]{5,11}\s+/, ''));
                const mNums = reCuatroNums.exec(sinCod);
                const precio = mNums ? montoOCR(mNums[1]) : 0;
                const valor = mNums ? montoOCR(mNums[4]) : 0;
                const cuerpo = mNums ? limpiar(sinCod.slice(0, mNums.index)) : sinCod;

                // Buscar el mejor par "<cantidad> <unidad>": prioriza el que cumple cantidad × precio === valor
                const matches = [];
                let mc; reCantUnidad.lastIndex = 0;
                while ((mc = reCantUnidad.exec(cuerpo)) !== null) {
                    matches.push({ cant: Number(mc[1]), idx: mc.index, fin: mc.index + mc[0].length });
                }
                const elegido = matches.find(m => precio > 0 && valor > 0 && Math.round(m.cant * precio) === Math.round(valor)) || matches[0];
                if (!elegido || !(elegido.cant > 0)) return null;

                const prodCat = limpiar(cuerpo.slice(0, elegido.idx));
                let comprador = limpiar(cuerpo.slice(elegido.fin));

                // Anexar líneas de continuación de la columna Especificaciones Comprador en PDFs 2D
                if (firstHasNums && b.length > 1) {
                    const xMinDesc = hEspItem ? hEspItem.x - 14 : 175;
                    const xMaxDesc = hPreItem ? hPreItem.x - 10 : 370;
                    const extraDesc = b.slice(1).map(l =>
                        limpiar(l.items.filter(it => it.x >= xMinDesc && it.x < xMaxDesc).map(it => it.str).join(' '))
                    ).filter(Boolean).join(' ');
                    if (extraDesc) comprador = limpiar(`${comprador} ${extraDesc}`);
                }

                const cod = /^\((\d{4,9})\)\s*/.exec(comprador);
                const desc = recorteNota(limpiar(comprador.replace(/^\(\d{4,9}\)\s*/, ''))) || prodCat;
                const linea = {
                    descripcion: desc,
                    codigoMP: cod ? cod[1] : '',
                    licitacion: '',
                    cantidad: elegido.cant,
                    valorNeto: precio,
                    totalLinea: valor || (precio ? Math.round(elegido.cant * precio) : 0)
                };
                if (precio && valor && Math.round(precio * elegido.cant) !== Math.round(valor)) {
                    r.avisos.push(`Línea "${desc.slice(0, 40)}": cantidad × precio (${Math.round(precio * elegido.cant).toLocaleString('es-CL')}) no coincide con el valor total (${Math.round(valor).toLocaleString('es-CL')}). Revísala.`);
                }
                return linea;
            }).filter(Boolean);
        }

        if (!r.lineas.length) r.avisos.push('No se detectaron productos en el texto OCR: ingrésalos a mano.');
        const suma = r.lineas.reduce((t, l) => t + (l.totalLinea || 0), 0);
        if (r.totalNeto && suma && Math.abs(suma - r.totalNeto) > 2) {
            r.avisos.push(`La suma de las líneas (${Math.round(suma).toLocaleString('es-CL')}) no coincide con el neto de la orden (${Math.round(r.totalNeto).toLocaleString('es-CL')}).`);
        }
        ['numeroOC', 'proveedor', 'emitida'].forEach(k => {
            if (!r[k]) r.avisos.push(`No se encontró: ${({ numeroOC: 'N° de orden', proveedor: 'proveedor', emitida: 'fecha de envío' })[k]}.`);
        });
        return r;
    }

    // ------------------------------------------------------------------
    // Lector: Factura Electrónica / Guía REUTTER S.A. → rellena campos de OC (v21.258)
    // Soporta PDF digital o escaneado con capa OCR (incluso rotado 180°) con sublíneas L:;C:;V:
    // ------------------------------------------------------------------
    const RE_SUB_REUTTER = /\bL\s*[:;i¡l]\s*([A-Za-z0-9 ]{4,18}?)\s*[;i¡,]\s*C\s*[:;r¡i]\s*([0-9lIoO]{1,6})\s*[;i¡,r]\s*V\s*[:;r¡i]\s*([^\n]{6,22})/i;
    function reconoceFacturaReutter(texto) {
        const t = String(texto || '');
        const esReutter = /\bREUTTER\b/i.test(t) || /81\.210\.400-4/.test(t) || /reutt[e€]r\.cl/i.test(t);
        const tieneSub = RE_SUB_REUTTER.test(t);
        return (esReutter && (/DETALLE|CANTIDAD|PRECIO|FACTU[RH]A/i.test(t) || tieneSub)) || (tieneSub && /SUBTOTAL|MONTO\s*NETO/i.test(t));
    }
    function extraerFacturaReutter(items) {
        const TOL_R = 5;
        const orden = [...(items || [])].filter(i => limpiar(i.str)).sort((a, b) => a.y - b.y || a.x - b.x);
        const L = [];
        for (const it of orden) {
            const l = L.find(o => Math.abs(o.y - it.y) <= TOL_R);
            if (l) l.items.push(it); else L.push({ y: it.y, items: [it] });
        }
        L.forEach(l => { l.items.sort((a, b) => a.x - b.x); l.x = l.items[0].x; l.texto = limpiar(l.items.map(i => i.str).join(' ')); });
        L.sort((a, b) => a.y - b.y);
        const T = L.map(l => l.texto), todo = T.join('\n');

        const mNumDoc = /N\s*[°º'":.]\s*0*(\d{4,10})\b/i.exec(todo);
        const docNum = mNumDoc ? mNumDoc[1] : '';
        const r = {
            tipo: 'OC_MP',
            origenLectura: 'FACTURA_REUTTER',
            avisos: [`Datos rellenados desde Factura Electrónica REUTTER S.A.${docNum ? ' N° ' + docNum : ''}: revisa los campos y confirma antes de ingresar.`]
        };

        // Referencia OC ("oc 18-11-2026 1 298355- 1 002-CM26")
        const mOC = /\b(\d[\d ]{3,8}-\s*[\d ]{1,6}-(?:AG|CM|SE|LE|LP|TD)\d{2})\b/i.exec(todo);
        r.numeroOC = mOC ? mOC[1].replace(/\s+/g, '').toUpperCase() : '';
        r.proveedor = (/\bREUTTER\b/i.test(todo) || /81\.210\.400-4/.test(todo)) ? 'REUTTER S.A.' : '';
        const mRut = /R\.?U\.?T\.?\s*[:;|]?\s*(81\.210\.400-4|\d{1,2}\.\d{3}\.\d{3}-[\dkK])/i.exec(todo);
        r.rutProveedor = mRut ? mRut[1].toUpperCase() : (r.proveedor === 'REUTTER S.A.' ? '81.210.400-4' : '');

        // Fecha: prioriza FEC. REF de la OC (ej. "oc 18-11-2026 ..."); respaldo FECHA EMISION ("20/11t2026")
        const fechaLimpia = (raw) => {
            if (!raw) return '';
            const s = String(raw).replace(/[lI¡í|]/g, '1').replace(/[Oo]/g, '0').replace(/\s*[-/.',t]\s*/gi, '-');
            return fechaFlexibleISO(s);
        };
        const lRef = T.find(t => /\bOC\b/i.test(t) && /\d{2}[-/.]\d{2}[-/.]20\d{2}/.test(t));
        const mRefF = lRef && /(\d{2}[-/.]\d{2}[-/.]20\d{2})/.exec(lRef);
        const lEmi = T.find(t => /FECHA\s+EMISI[OÓ]N/i.test(t));
        const mEmiF = lEmi && /FECHA\s+EMISI[OÓ]N[^0-9]{0,12}([0-9lIoO]{1,2}\s*[-/.',t]\s*[0-9lIoO]{1,2}\s*[-/.',t]\s*20\d{2})/i.exec(lEmi);
        r.emitida = (mRefF && fechaLimpia(mRefF[1])) || (mEmiF && fechaLimpia(mEmiF[1])) || '';
        r.emitidaHora = '';

        const lDesp = T.find(t => /DESPACHA[DO0]{2}\s+A\b/i.test(t));
        r.direccionDespacho = lDesp ? limpiar(lDesp.replace(/^.*DESPACHA[DO0]{2}\s+A\s*[:;|]?/i, '').replace(/SANfIAGO/gi, 'SANTIAGO').replace(/l\\\.4ELlPlLLA|MEL\|PTLLA|IVELIPILLA/gi, 'MELIPILLA')) : '';
        const lPago = T.find(t => /FORMA\s+DE\s+PAGO/i.test(t));
        r.formaPago = lPago ? limpiar(lPago.replace(/^.*FORMA\s+DE\s+PAGO\s*[:;|]?/i, '').replace(/d[¡i]as/gi, 'días')) : '';
        r.memo = ''; r.memos = []; r.descripcion = docNum ? `Factura REUTTER S.A. N° ${docNum}` : '';
        r.contraparte = ''; r.contacto = ''; r.horario = ''; r.emailFactura = '';
        r.convenioMarco = /-CM\d{2}$/i.test(r.numeroOC);

        // Totales (SUBTOTAL / MONTO NETO, IVA 19%, TOTAL)
        const numFinalLinea = (re) => {
            const l = L.find(x => re.test(x.texto));
            if (!l) return 0;
            const txtNum = l.items.filter(it => it.x > 500 && /[\d]/.test(it.str)).map(it => it.str).join('');
            if (txtNum) return montoOCR(txtNum.replace(/\s+/g, ''));
            const m = /([\d.\s]{3,14})\s*$/.exec(l.texto);
            return m ? montoOCR(m[1].replace(/\s+/g, '')) : 0;
        };
        r.totalNeto = numFinalLinea(/MONTO\s*NETO/i) || numFinalLinea(/\bSUBTOTAL\b/i);
        r.iva = numFinalLinea(/19%/i);
        r.total = numFinalLinea(/\bTOTAL\b/i);
        if (r.totalNeto && !r.iva) r.iva = Math.round(r.totalNeto * 0.19);
        if (r.totalNeto && (!r.total || Math.abs(r.total - (r.totalNeto + r.iva)) > Math.max(5, r.totalNeto * 0.02))) r.total = r.totalNeto + r.iva;

        // Columnas de tabla (CODIGO | CANTIDAD | DETALLE | CLAS | UN MED | PRECIO UN. | TOTAL)
        const lEnc = L.find(l => /DETALLE/i.test(l.texto) && /CANTIDAD|PRECIO/i.test(l.texto));
        const itEnc = (re) => lEnc && lEnc.items.find(i => re.test(limpiar(i.str)));
        const hCant = itEnc(/CANTIDAD/i), hClas = itEnc(/CLAS/i), hUn = itEnc(/UN\s*MED/i), hPrec = itEnc(/PRECIO/i), hTot = itEnc(/TO[TF]AL/i);
        const xMinDesc = hCant ? hCant.x + 40 : 116;
        const xMaxDesc = hClas ? hClas.x - 8 : (hUn ? hUn.x - 16 : (hPrec ? hPrec.x - 50 : 398));
        const xMinPrec = hPrec ? hPrec.x - 12 : 460;
        const xMinTot = hTot ? hTot.x - 12 : 535;

        const cleanDesc = (s) => limpiar(String(s || '')
            .replace(/\bfRANSPARENTE\b/g, 'TRANSPARENTE')
            .replace(/\blOCM\b/g, '10CM')
            .replace(/\b1OO\b/g, '100')
            .replace(/\bORAOUADA\b/gi, 'GRADUADA')
            .replace(/\bNASOGASTBICA\b/gi, 'NASOGASTRICA'));

        r.lineas = [];
        for (let i = 0; i < L.length; i++) {
            const mSub = RE_SUB_REUTTER.exec(L[i].texto);
            if (!mSub) continue;
            const cantSub = Number(mSub[2].replace(/[lI¡]/g, '1').replace(/[Oo]/g, '0')) || 0;
            const prev = i > 0 ? L[i - 1] : null;
            if (!prev || Math.abs(L[i].y - prev.y) > 24 || RE_SUB_REUTTER.test(prev.texto)) continue;

            let desc = '', cantLinea = 0, precio = 0, totalLinea = 0;
            if (prev.items.length > 1) {
                const cantIt = prev.items.find(it => it.x >= (hCant ? hCant.x - 5 : 70) && it.x < xMinDesc);
                if (cantIt) cantLinea = Number(limpiar(cantIt.str).replace(/^['"]/, '').replace(/[lI¡]/g, '1').replace(/[OoAa]/g, '0').replace(/\D/g, '')) || 0;
                desc = cleanDesc(prev.items.filter(it => it.x >= xMinDesc && it.x < xMaxDesc).map(it => it.str).join(' '));
                const pIt = prev.items.filter(it => it.x >= xMinPrec && it.x < xMinTot && /\d/.test(it.str)).map(it => it.str).join('');
                const tIt = prev.items.filter(it => it.x >= xMinTot && /\d/.test(it.str)).map(it => it.str).join('');
                precio = pIt ? montoOCR(pIt) : 0;
                totalLinea = tIt ? montoOCR(tIt) : 0;
            } else {
                const numsEnd = /(\d[\d.,]*)\s+(\d[\d.,]*)\s*$/.exec(prev.texto);
                if (numsEnd) { precio = montoOCR(numsEnd[1]); totalLinea = montoOCR(numsEnd[2]); }
                const limpio = prev.texto.replace(/^[A-Z0-9]{5,12}\s+/, '').replace(/\s+(?:DM|OM|RM|MT|INF)\s+(?:CJ|UN|PQ|FR)\b.*$/i, '');
                const mC = /^'?(\d{1,5})\s+(.+)$/.exec(limpio);
                if (mC) { cantLinea = Number(mC[1]) || 0; desc = cleanDesc(mC[2]); }
                else desc = cleanDesc(limpio);
            }
            const cantidad = cantSub || cantLinea;
            if (!precio && totalLinea && cantidad > 0) precio = Math.round(totalLinea / cantidad);
            if (!totalLinea && precio && cantidad > 0) totalLinea = Math.round(precio * cantidad);
            if (desc && cantidad > 0) {
                r.lineas.push({
                    descripcion: desc,
                    codigoMP: '',
                    licitacion: '',
                    cantidad,
                    valorNeto: precio,
                    totalLinea,
                    lote: mSub[1].replace(/\s+/g, '').toUpperCase()
                });
            }
        }

        if (!r.lineas.length) r.avisos.push('No se detectaron productos en la factura Reutter: ingrésalos a mano.');
        const suma = r.lineas.reduce((t, l) => t + (l.totalLinea || 0), 0);
        if (r.totalNeto && suma && Math.abs(suma - r.totalNeto) > 10) {
            r.avisos.push(`La suma de las líneas (${Math.round(suma).toLocaleString('es-CL')}) no coincide con el neto de la factura (${Math.round(r.totalNeto).toLocaleString('es-CL')}).`);
        }
        ['numeroOC', 'proveedor', 'emitida'].forEach(k => {
            if (!r[k]) r.avisos.push(`No se encontró: ${({ numeroOC: 'N° de orden', proveedor: 'proveedor', emitida: 'fecha de envío' })[k]}.`);
        });
        return r;
    }

    // ------------------------------------------------------------------
    // Lector: Factura Electrónica SII / DTE (estándar chileno: Portal SII,
    // Bsale, Defontana, Nubox, Softland, LibreDTE, etc.) → rellena campos de OC (v21.272)
    // ------------------------------------------------------------------
    const RE_TIT_FACT_SII = /FACTU[RH]A\s+(?:(?:NO\s+AFECTA\s+O\s+)?EXENTA\s+)?ELECT[RB][OÓ]NICA/i;
    function reconoceFacturaSII(texto) {
        const t = String(texto || '');
        if (!RE_TIT_FACT_SII.test(t)) return false;
        if (reconoceFacturaReutter(t)) return false;
        const tieneEstructura = /S\.?\s*I\.?\s*I\.?|TIMBRE\s+ELECTR|MONTO\s+(?:NETO|EXENTO)|I\.?\s*V\.?\s*A\.?\s*19|R\.?\s*U\.?\s*T\.?\s*[:;|]?\s*\d{1,2}\.\d{3}\.\d{3}\s*-\s*[\dkK]/i.test(t);
        const tieneTabla = /DESCRIPCI[OÓ]N|DETALLE|CANTIDAD|CANT\.|PRECIO|VALOR|SUBTOTAL|TOTAL/i.test(t);
        return tieneEstructura && tieneTabla;
    }

    function extraerFacturaSII(items) {
        const TOL_F = 4.5;
        const agrupar = (arr) => {
            const ord = [...(arr || [])].filter(i => limpiar(i.str)).sort((a, b) => a.y - b.y || a.x - b.x);
            const out = [];
            for (const it of ord) {
                const l = out.find(o => Math.abs(o.y - it.y) <= TOL_F);
                if (l) l.items.push(it); else out.push({ y: it.y, items: [it] });
            }
            out.forEach(l => { l.items.sort((a, b) => a.x - b.x); l.x = l.items[0].x; l.texto = limpiar(l.items.map(i => i.str).join(' ')); });
            return out.sort((a, b) => a.y - b.y);
        };

        // Descartar hoja 2 duplicada "CEDIBLE" (Ley 19.983) cuando la página 1 ya trae totales/timbre
        let itemsBase = [...(items || [])].filter(i => limpiar(i.str));
        let L = agrupar(itemsBase);
        const encFacts = L.filter(l => RE_TIT_FACT_SII.test(l.texto));
        if (encFacts.length >= 2 && encFacts[1].y - encFacts[0].y > 250) {
            const p1Foot = L.filter(l => l.y < encFacts[1].y - 80 && /(?:Timbre\s+Electr|Verifique\s+documento|TOTAL\b|I\.?\s*V\.?\s*A\.?\s*19|MONTO\s+(?:NETO|EXENTO))/i.test(l.texto));
            if (p1Foot.length) {
                const yFinP1 = p1Foot[p1Foot.length - 1].y;
                const txtP1 = L.filter(l => l.y <= yFinP1 + 15).map(l => l.texto).join('\n');
                const txtP2 = L.filter(l => l.y > yFinP1 + 15).map(l => l.texto).join('\n');
                const f1 = /N\s*[°º"'.,]?\s*0*(\d{1,10})\b/i.exec(txtP1);
                const f2 = /N\s*[°º"'.,]?\s*0*(\d{1,10})\b/i.exec(txtP2);
                if (/\bCEDIBLE\b|Ley\s*19\.983/i.test(txtP2) || (f1 && f2 && f1[1] === f2[1])) {
                    itemsBase = itemsBase.filter(i => i.y <= yFinP1 + 15);
                    L = agrupar(itemsBase);
                }
            }
        }

        const T = L.map(l => l.texto), todo = T.join('\n');
        const maxX = itemsBase.reduce((m, i) => Math.max(m, i.x || 0), 0);
        const esExenta = /FACTU[RH]A\s+(?:NO\s+AFECTA\s+O\s+)?EXENTA/i.test(todo);

        const iSenor = L.findIndex(l => /SE[ÑN]OR\s*\(?ES\)?|RAZ[OÓ]N\s+SOCIAL\s+RECEPTOR|CLIENTE\s*:/i.test(l.texto));
        const ySenor = iSenor >= 0 ? L[iSenor].y : 220;
        const itFact = itemsBase.find(i => i.y <= ySenor + 40 && /FACTU[RH]A/i.test(i.str));
        const itRutTop = itemsBase.find(i => i.y <= ySenor - 5 && i.x > 250 && /R\.?\s*U\.?\s*T\.?/i.test(i.str));
        const xCaja = (itFact && itFact.x > 250) ? Math.min(itFact.x, itRutTop ? itRutTop.x : itFact.x) - 18 : Infinity;

        // Recuadro rojo superior derecho (RUT emisor, tipo, folio N°, SII)
        const yFactRef = itFact ? itFact.y : 100;
        const txtCaja = agrupar(itemsBase.filter(i =>
            i.y >= yFactRef - 70 && i.y <= yFactRef + 85 && (xCaja < Infinity ? i.x >= xCaja - 25 : true)
        )).map(l => l.texto).join('\n');

        const mFolio = /(?:N\s*[°º"'.,]|FOLIO\s*[:;|]?)\s*0*(\d{1,10})\b/i.exec(txtCaja)
            || /(?:N\s*[°º]|FOLIO\s*[:;|]?)\s*0*(\d{1,10})\b/i.exec(T.slice(0, Math.min(18, T.length)).join('\n'));
        const docNum = mFolio ? mFolio[1] : '';

        // RUTs: identificar RUT receptor (y excluir siempre el RUT de la Corporación) para no confundirlo con el emisor
        const normRut = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();
        const rutsComprador = new Set(['71.293.900-1']);
        if (iSenor >= 0) {
            const bloqueRec = L.slice(iSenor, iSenor + 6).map(l =>
                l.items.filter(it => it.x < xCaja).map(it => it.str).join(' ')
            ).join(' ');
            const mRec = bloqueRec.match(/\d{1,2}\.\d{3}\.\d{3}\s*-\s*[\dkK]/g) || [];
            mRec.forEach(x => rutsComprador.add(normRut(x)));
        }
        const buscarRutEmisor = (fuente) => {
            const ms = String(fuente || '').match(/\d{1,2}\.\d{3}\.\d{3}\s*-\s*[\dkK]/g) || [];
            for (const x of ms) { const n = normRut(x); if (!rutsComprador.has(n)) return n; }
            return '';
        };
        const rutProveedor = buscarRutEmisor(txtCaja) || buscarRutEmisor(todo);

        // Bloque superior izquierdo: razón social del proveedor + correo/teléfono de contacto (excluye "S.I.I. - ..." del recuadro derecho)
        const LTopIzq = agrupar(itemsBase.filter(i => i.y < ySenor - 3 && i.x < xCaja && !/^S\.?\s*I\.?\s*I\.?\b/i.test(limpiar(i.str))));
        const topIzqText = LTopIzq.map(l => l.texto).join('\n');
        const RE_NOISE_TOP = /^(?:R\.?\s*U\.?\s*T\.?|FACTU[RH]A|N\s*[°º]|FOLIO|S\.?\s*I\.?\s*I\.?|FECHA|CEDIBLE|P[AÁ]GINA|GIRO\s*:|CASA\s+MATRIZ|DIRECCI[OÓ]N|SUCURSAL|COMUNA|CIUDAD|E-?MAIL|CORREO|TEL[EÉ]FONO|FONO|WEB|WWW\.|HTTP|TIPO\s+DE\s+VENTA)/i;
        const RE_STOP_PROV = /^(?:GIRO\b|CASA\s+MATRIZ|DIRECCI[OÓ]N|SUCURSAL|E-?MAIL|CORREO|TEL[EÉ]FONO|FONO|TIPO\s+DE\s+VENTA|AV\.|AVDA\.|CALLE\b|PASAJE\b|PSJE\.)/i;
        const provPartes = [];
        let lastProvY = -Infinity;
        for (const l of LTopIzq) {
            const txt = l.texto;
            if (!provPartes.length) {
                if (RE_NOISE_TOP.test(txt) || /@|www\./i.test(txt) || !/[A-Za-zÁÉÍÓÚáéíóúÑñ]{2,}/.test(txt)) continue;
                provPartes.push(txt);
                lastProvY = l.y;
            } else {
                if (provPartes.length >= 2 || (l.y - lastProvY) > 16 || RE_STOP_PROV.test(txt) || RE_NOISE_TOP.test(txt) || /@|www\.|\b\d{2,5}\b/i.test(txt)) break;
                provPartes.push(txt);
                lastProvY = l.y;
            }
        }
        const proveedor = limpiar(provPartes.join(' '));
        const mEmailProv = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i.exec(topIzqText);
        const mTelProv = /(?:Tel[eé]fono|Fono|Cel(?:ular)?)\s*[:;|]?\s*([+\d][\d -]{5,15}\d)/i.exec(topIzqText);
        const contactoProv = [mEmailProv ? mEmailProv[1].toLowerCase() : '', mTelProv ? limpiar(mTelProv[1]) : ''].filter(Boolean).join(' · ');

        const r = {
            tipo: 'OC_MP',
            origenLectura: 'FACTURA_SII',
            numeroFactura: docNum,
            avisos: []
        };

        // Referencia a Orden de Compra (prioriza línea "Orden Compra" / "OC", ignorando "Proceso Chilecompra -COT26")
        const RE_OC_CODE = /\b(\d[\d ]{3,8}-\s*[\d ]{1,6}-(?:AG|CM|SE|LE|LP|TD|CC|MC|R1|CA|D1|C1|F3|G1|FG)\d{2})\b/i;
        const lRefOC = L.find(l => /(?:Orden\s*(?:de\s*)?Compra|\bO\.?\s*C\.?\b)/i.test(l.texto) && !/Proceso\s+Chilecompra|Cotizaci[oó]n/i.test(l.texto) && RE_OC_CODE.test(l.texto));
        let mOC = lRefOC ? RE_OC_CODE.exec(lRefOC.texto) : RE_OC_CODE.exec(todo);
        if (!mOC) {
            const lRefGen = L.find(l => /(?:Orden\s*(?:de\s*)?Compra|\bO\.?\s*C\.?\b)/i.test(l.texto) && !/Proceso\s+Chilecompra|Cotizaci[oó]n/i.test(l.texto));
            if (lRefGen) mOC = /(?:Orden\s*(?:de\s*)?Compra|\bO\.?\s*C\.?)\s*(?:N\s*[°º.]?|#|:)?\s*([A-Z0-9-]{4,24})/i.exec(lRefGen.texto);
        }
        r.numeroOC = mOC ? mOC[1].replace(/\s+/g, '').toUpperCase() : '';
        r.proveedor = proveedor;
        r.rutProveedor = rutProveedor;

        // Fecha: prioriza fecha de la referencia Orden Compra ("del 2026-09-29"); respaldo Fecha Emisión ("11 de Noviembre del 2026")
        const fechaRefOC = lRefOC ? fechaFlexibleISO(lRefOC.texto.replace(r.numeroOC, '')) : '';
        let fechaEmision = '';
        const iEmi = L.findIndex(l => /Fecha\s*(?:de\s+)?Emisi[oó]n/i.test(l.texto));
        if (iEmi >= 0) {
            const tras = L[iEmi].texto.replace(/^.*Fecha\s*(?:de\s+)?Emisi[oó]n\s*[:;|]?/i, '');
            fechaEmision = fechaFlexibleISO(tras) || (L[iEmi + 1] ? fechaFlexibleISO(L[iEmi + 1].texto) : '');
        }
        if (!fechaEmision) {
            const mLarga = /\b(\d{1,2}\s+de\s+[a-záéíóúñ]{3,10}\s+del?\s+20\d{2})\b/i.exec(todo);
            if (mLarga) fechaEmision = fechaFlexibleISO(mLarga[1]);
        }
        r.emitida = fechaRefOC || fechaEmision || '';
        r.emitidaHora = '';

        // Forma de pago, dirección de despacho/receptor y contacto
        const mPago = /(?:Forma|Condici[oó]n)\s*(?:de\s+)?Pago\s*[:;|]?\s*([^\n]+)/i.exec(todo);
        r.formaPago = mPago ? limpiar(mPago[1].replace(/\s*(?:MONTO|NETO|SUBTOTAL|TOTAL|I\.?V\.?A\.?|VENCIMIENTO|FECHA)\b.*$/i, '')) : '';

        const lDesp = L.find(l => /(?:DESPACHADO\s+A|DIRECCI[OÓ]N\s+(?:DE\s+)?DESPACHO|LUGAR\s+(?:DE\s+)?ENTREGA)/i.test(l.texto));
        if (lDesp) {
            r.direccionDespacho = limpiar(lDesp.texto.replace(/^.*(?:DESPACHADO\s+A|DIRECCI[OÓ]N\s+(?:DE\s+)?DESPACHO|LUGAR\s+(?:DE\s+)?ENTREGA)\s*[:;|]?/i, ''));
        } else {
            const lDirRec = L.find(l => l.y >= ySenor && /\bDIRECCI[OÓ]N\s*[:;|]/i.test(l.texto));
            const txtDir = lDirRec ? limpiar(lDirRec.items.filter(it => it.x < xCaja).map(it => it.str).join(' ')) : '';
            r.direccionDespacho = txtDir ? limpiar(txtDir.replace(/^.*DIRECCI[OÓ]N\s*[:;|]?/i, '').replace(/\s*(?:COMUNA|CIUDAD|FECHA)\s*[:;|]?.*$/i, '')) : '';
        }

        const lContRec = L.find(l => l.y >= ySenor && /\bCONTACTO\s*[:;|]/i.test(l.texto));
        const contRec = lContRec ? limpiar(lContRec.items.filter(it => it.x < xCaja).map(it => it.str).join(' ').replace(/^.*CONTACTO\s*[:;|]?/i, '').replace(/\s*(?:FECHA|TIPO\s+DE)\b.*$/i, '')) : '';
        r.contacto = contRec || contactoProv;
        r.memo = ''; r.memos = [];
        r.descripcion = docNum ? `Factura ${esExenta ? 'Exenta ' : ''}Electrónica N° ${docNum}` : '';
        r.contraparte = ''; r.horario = ''; r.emailFactura = '';
        r.convenioMarco = /-CM\d{2}$/i.test(r.numeroOC);

        // --- Detección de encabezado de tabla de productos ---
        const estW = (it) => (it && it.w > 0 ? it.w : limpiar(it ? it.str : '').length * 5.2);
        const colMatch = (l) => {
            const its = l.items;
            const pick = (re, skipSet) => {
                for (let k = 0; k < its.length; k++) {
                    if (skipSet && skipSet.has(k)) continue;
                    const t1 = limpiar(its[k].str);
                    if (re.test(t1)) return { ...its[k], idx: k, w: estW(its[k]) };
                    if (k + 1 < its.length && (!skipSet || !skipSet.has(k + 1))) {
                        const t2 = limpiar(t1 + ' ' + its[k + 1].str);
                        if (re.test(t2)) return { str: t2, x: its[k].x, y: its[k].y, idx: k, w: (its[k + 1].x - its[k].x) + estW(its[k + 1]) };
                    }
                }
                return null;
            };
            const used = new Set();
            const hCod = pick(/^(?:C[oó]d(?:igo)?\.?|SKU|ID|[IÍ]tem)$/i, used); if (hCod) used.add(hCod.idx);
            const hDesc = pick(/^(?:Descripci[oó]n|Detalle|Producto|Glosa|Art[ií]culo|Concepto|Servicio)s?$/i, used); if (hDesc) used.add(hDesc.idx);
            const hCant = pick(/^(?:Cant(?:idad)?\.?|Cantidad\/Unidad)$/i, used); if (hCant) used.add(hCant.idx);
            const hUnid = pick(/^(?:Unid(?:ad)?\.?|U\.?M\.?|Un\.?\s*Med\.?)$/i, used); if (hUnid) used.add(hUnid.idx);
            const hPrec = pick(/^(?:Precio(?:\s*Unit(?:ario)?\.?|\s*Neto)?|P\.?\s*Unit\.?|Valor\s*Unit(?:ario)?\.?|V\.?\s*Unit\.?|Unitario)$/i, used); if (hPrec) used.add(hPrec.idx);
            const hImpto = pick(/^(?:%?\s*Impt?o\.?(?:\s*Adic\.?\*?)?|Imp\.?\s*Adic\.?)$/i, used); if (hImpto) used.add(hImpto.idx);
            const hDescPct = pick(/^(?:%?\s*Desc(?:uento)?\.?|Dcto\.?)$/i, used); if (hDescPct) used.add(hDescPct.idx);
            const hVal = pick(/^(?:Valor(?:\s*Total)?|Total(?:\s*L[ií]nea|\s*Neto)?|Sub\s*total|Monto(?:\s*Neto)?)$/i, used); if (hVal) used.add(hVal.idx);
            const hits = [hDesc, hCant, hPrec, hVal].filter(Boolean).length;
            return hits >= 2 ? { hCod, hDesc, hCant, hUnid, hPrec, hImpto, hDescPct, hVal } : null;
        };

        let iEnc = -1, cols = null;
        for (let i = 0; i < L.length; i++) {
            const c = colMatch(L[i]);
            if (c) { iEnc = i; cols = c; break; }
        }
        const yEnc = iEnc >= 0 ? L[iEnc].y : ySenor + 40;
        let yDataStart = yEnc + 4;
        if (iEnc >= 0 && iEnc + 1 < L.length && L[iEnc + 1].y - L[iEnc].y <= 14) {
            const cont = L[iEnc + 1];
            const soloCont = cont.items.every(it => /^(?:Adic\.?\*?|Unit(?:ario)?\.?|Total|Neto|Med\.?|%|U\.?M\.?|Desc\.?)$/i.test(limpiar(it.str)));
            if (soloCont) yDataStart = cont.y + 4;
        }

        const RE_FIN_TABLA = /^(?:Referencias?\b|Forma\s+de\s+Pago|Condici[oó]n\s+de\s+Pago|MONTO\s+NETO|MONTO\s+EXENTO|SUBTOTAL\b|NETO\b|I\.?\s*V\.?\s*A\.?\s*19|EXENTO\b|IMPUESTO\s+ADIC|TOTAL\b|SON\s*:|Timbre\s+Electr|Res\.\s*\d+\s+de|Observaciones\s*:|CEDIBLE\b)/i;
        const lFin = L.find(l => l.y > yDataStart && RE_FIN_TABLA.test(l.texto));
        const yFin = lFin ? lFin.y - 2 : Infinity;
        const LTabla = L.filter(l => l.y >= yDataStart && l.y < yFin);

        // --- Totales (MONTO NETO / EXENTO, IVA 19%, TOTAL) ---
        const totFact = (re, exRe) => {
            for (const l of L) {
                if (l.y <= yEnc) continue;
                if (!re.test(l.texto) || (exRe && exRe.test(l.texto))) continue;
                const der = maxX > 300 ? l.items.filter(it => it.x >= maxX * 0.42) : l.items;
                const fuente = (der.length ? der : l.items).map(it => it.str).join(' ').replace(/\b19(?:[.,]00)?\s*%/g, ' ');
                const nums = fuente.match(/\d[\d.,OolI]*/g);
                if (nums && nums.length) return montoOCR(nums[nums.length - 1]);
            }
            return 0;
        };
        const mNeto = totFact(/MONTO\s*NETO|\bNETO\b|\bSUBTOTAL\b|\bAFECTO\b/i, /EXENTO|VALOR\s+NETO/i);
        const mExento = totFact(/MONTO\s*EXENTO|\bEXENTO\b/i, /FACTURA/i);
        const mIva = totFact(/I\.?\s*V\.?\s*A\.?/i, /IMPUESTO\s+ADIC/i);
        const mTotal = totFact(/\bTOTAL\b/i, /SUBTOTAL|VALOR\s+TOTAL|TOTAL\s+L[IÍ]NEA/i);

        if (esExenta || (mExento > 0 && !mNeto)) {
            r.totalNeto = mExento;
            r.iva = 0;
            r.total = mTotal || mExento;
        } else {
            r.totalNeto = mNeto + mExento;
            r.iva = mIva;
            r.total = mTotal;
            if (r.totalNeto && !r.iva && r.total > r.totalNeto) r.iva = r.total - r.totalNeto;
            if (r.totalNeto && !r.total) r.total = r.totalNeto + r.iva;
        }

        // --- Extracción 2D de filas por puntos medios de columnas ---
        r.lineas = [];
        const extraer2D = () => {
            if (!cols || !cols.hCant || (!cols.hPrec && !cols.hVal) || maxX <= 300) return [];
            const { hCod, hDesc, hCant, hPrec, hImpto, hDescPct, hVal } = cols;
            const layoutB = !!(hDesc && hCant.x < hDesc.x);
            const mkCol = (key, it) => it ? { key, x: it.x, cx: it.x + estW(it) / 2 } : null;
            const out = [];
            let pendDesc = '', lastItemY = -Infinity;

            const asignarNumCols = (its, numCols) => {
                const acc = { cant: '', prec: '', impto: '', descPct: '', val: '' };
                for (const it of its) {
                    const s = limpiar(it.str);
                    if (!/\d/.test(s) || /^%$/.test(s)) continue;
                    const ix = it.x + estW(it) / 2;
                    let best = numCols[0], bestD = Infinity;
                    for (const c of numCols) {
                        const d = Math.abs(ix - c.cx);
                        if (d < bestD) { bestD = d; best = c; }
                    }
                    if (best) acc[best.key] = acc[best.key] ? `${acc[best.key]} ${s}` : s;
                }
                return acc;
            };
            const parseNum = (s) => {
                const m = /(\d[\d.,OolI]*)/.exec(String(s || ''));
                return m ? montoOCR(m[1]) : 0;
            };

            const numColsA = [mkCol('cant', hCant), mkCol('prec', hPrec), mkCol('impto', hImpto), mkCol('descPct', hDescPct), mkCol('val', hVal)].filter(Boolean).sort((a, b) => a.cx - b.cx);
            const numColsB = [mkCol('prec', hPrec), mkCol('impto', hImpto), mkCol('descPct', hDescPct), mkCol('val', hVal)].filter(Boolean).sort((a, b) => a.cx - b.cx);
            const xCantMin = hCant.x - 16;
            const xDescMinB = hCant.x + estW(hCant) + 6;
            const xPrecMinB = (hPrec ? hPrec.x : hVal.x) - 18;

            for (const l of LTabla) {
                let desc = '', cant = 0, prec = 0, descPct = 0, val = 0;
                if (!layoutB) {
                    const izq = l.items.filter(it => it.x < xCantMin);
                    const der = l.items.filter(it => it.x >= xCantMin);
                    if (hCod && hCod.x < xCantMin - 40 && izq.length >= 2 && izq[0].x <= hCod.x + 28 && /^(?:-|—|–|\d{1,12}|[A-Z0-9._/-]{1,14})$/i.test(limpiar(izq[0].str))) {
                        desc = limpiar(izq.slice(1).map(i => i.str).join(' '));
                    } else {
                        desc = limpiar(izq.map(i => i.str).join(' ')).replace(/^[-—–]\s+/, '');
                    }
                    const nums = asignarNumCols(der, numColsA);
                    cant = parseNum(nums.cant);
                    prec = parseNum(nums.prec);
                    descPct = parseNum(nums.descPct);
                    val = parseNum(nums.val);
                } else {
                    const cantStr = l.items.filter(it => it.x >= xCantMin && it.x < xDescMinB).map(i => i.str).join(' ');
                    desc = limpiar(l.items.filter(it => it.x >= xDescMinB && it.x < xPrecMinB).map(i => i.str).join(' '));
                    const der = l.items.filter(it => it.x >= xPrecMinB);
                    const nums = asignarNumCols(der, numColsB);
                    cant = parseNum(cantStr);
                    prec = parseNum(nums.prec);
                    descPct = parseNum(nums.descPct);
                    val = parseNum(nums.val);
                }

                if (cant > 0 || val > 0) {
                    if (!cant && prec > 0 && val > 0) cant = Math.round((val / prec) * 100) / 100;
                    if (!prec && val > 0 && cant > 0) prec = Math.round((val / cant) * 100) / 100;
                    if (!val && prec > 0 && cant > 0) val = Math.round(prec * cant * (descPct > 0 && descPct < 100 ? (1 - descPct / 100) : 1));
                    const fullDesc = limpiar((pendDesc ? pendDesc + ' ' : '') + desc);
                    pendDesc = '';
                    if (fullDesc && cant > 0) {
                        out.push({ descripcion: fullDesc, codigoMP: '', licitacion: '', cantidad: cant, valorNeto: prec, totalLinea: val, _descPct: descPct });
                        lastItemY = l.y;
                    }
                } else if (desc) {
                    if (out.length && l.y - lastItemY <= 22) {
                        out[out.length - 1].descripcion = limpiar(`${out[out.length - 1].descripcion} ${desc}`);
                        lastItemY = l.y;
                    } else if (!out.length) {
                        pendDesc = limpiar(`${pendDesc} ${desc}`);
                    }
                }
            }
            return out;
        };

        const extraer1D = () => {
            const out = [];
            for (const l of LTabla) {
                const t = l.texto;
                let m = /^(.+?)\s+(\d[\d.,]*)\s+(\d[\d.,]*)\s+(\d[\d.,]*)\s*$/.exec(t);
                let desc = '', cant = 0, prec = 0, val = 0;
                if (m) {
                    desc = m[1]; cant = montoOCR(m[2]); prec = montoOCR(m[3]); val = montoOCR(m[4]);
                } else if ((m = /^(.+?)\s+(\d[\d.,]*)\s+(\d[\d.,]*)\s*$/.exec(t))) {
                    desc = m[1]; cant = montoOCR(m[2]); val = montoOCR(m[3]); prec = cant > 0 ? Math.round((val / cant) * 100) / 100 : 0;
                }
                desc = limpiar(desc.replace(/^(?:[-—–]|(?=[A-Z0-9._/-]*\d)[A-Z0-9._/-]{1,14})\s+/i, ''));
                if (desc && cant > 0 && /[A-Za-zÁÉÍÓÚáéíóúÑñ]{2,}/.test(desc)) {
                    out.push({ descripcion: desc, codigoMP: '', licitacion: '', cantidad: cant, valorNeto: prec, totalLinea: val || Math.round(cant * prec) });
                }
            }
            return out;
        };

        const lineasLeidas = extraer2D();
        r.lineas = (lineasLeidas.length ? lineasLeidas : extraer1D()).map(l => {
            const { _descPct, ...limpia } = l;
            if (!_descPct && limpia.valorNeto && limpia.totalLinea && Math.abs(Math.round(limpia.valorNeto * limpia.cantidad) - Math.round(limpia.totalLinea)) > Math.max(5, limpia.totalLinea * 0.01)) {
                r.avisos.push(`Línea "${limpia.descripcion.slice(0, 40)}": cantidad × precio (${Math.round(limpia.valorNeto * limpia.cantidad).toLocaleString('es-CL')}) no coincide con el valor (${Math.round(limpia.totalLinea).toLocaleString('es-CL')}). Revísala.`);
            }
            return limpia;
        });

        if (!r.lineas.length) r.avisos.push('No se detectaron productos en la factura: ingrésalos a mano.');
        const suma = r.lineas.reduce((t, l) => t + (l.totalLinea || 0), 0);
        if (r.totalNeto && suma && Math.abs(suma - r.totalNeto) > 10) {
            r.avisos.push(`La suma de las líneas (${Math.round(suma).toLocaleString('es-CL')}) no coincide con el neto de la factura (${Math.round(r.totalNeto).toLocaleString('es-CL')}).`);
        }
        ['numeroOC', 'proveedor', 'emitida'].forEach(k => {
            if (!r[k]) r.avisos.push(`No se encontró: ${({ numeroOC: 'N° de orden', proveedor: 'proveedor', emitida: 'fecha de envío' })[k]}.`);
        });
        return r;
    }

    // ------------------------------------------------------------------
    // Lector: Guía de Despacho Electrónica ENSUS / GDExpress (INGENIERIA, SOPORTE Y CADENA DE SUMINISTRO SPA)
    // y Guía de Despacho Electrónica SII general → aporta el detalle de productos a una OC genérica (v21.276)
    // ------------------------------------------------------------------
    const RE_TIT_GUIA_SII = /GU[IÍ1]A\s+DE\s+DESPAC[HN][O0.\s]*ELECT[RB][OÓUÜ]N[I1]C/i;
    const RE_SUB_ENSUS = /\bC\s*[:;r.]?\s*([\d.,]+)\s*[,;.]?\s*[L1I]\s*[:;r.]?\s*([A-Za-z0-9][A-Za-z0-9-]{2,18})\s*[,;.\s]+([0-9lIoO]{1,2}\s*[-/.{]\s*[0-9lIoO]{1,2}\s*[-/.']\s*[0-9lIoOc]{2,4})/gi;

    /** Convierte fecha DD-MM-AA o DD-MM-AAAA (incluso con ruido OCR leve como 15{8-28, 09-01-3c) a YYYY-MM-DD. */
    function fechaEnsusISO(raw) {
        if (!raw) return '';
        let s = String(raw).trim()
            .replace(/[lI¡|]/g, '1').replace(/[Oo]/g, '0').replace(/(\d)c\b/gi, '$10')
            .replace(/\s*[-/.',{}\s]+\s*/g, '-').replace(/^-+|-+$/g, '');
        const m = /(\d{1,2})-(\d{1,2})-(\d{2,4})/.exec(s);
        if (!m) return '';
        const dd = Number(m[1]), mm = Number(m[2]), yy = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yy < 2000 || yy > 2099) return '';
        return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }

    /** Extrae todos los lotes (C: <cant>, L: <lote>, <DD-MM-AA>) de una sublínea ENSUS (soporta múltiples lotes separados por "/"). */
    function parsearSublineaEnsus(txt) {
        const s = String(txt || '');
        const out = [];
        const re = new RegExp(RE_SUB_ENSUS.source, 'gi');
        let m;
        while ((m = re.exec(s)) !== null) {
            const cant = Math.round(montoOCR(m[1])) || 0;
            const lote = limpiar(m[2]).replace(/\s+/g, '').toUpperCase();
            const vence = fechaEnsusISO(m[3]);
            if (lote) out.push({ cantidad: cant, lote, vence });
        }
        return out;
    }

    /** Detecta si una OC trae una sola línea genérica ("según Términos de Referencia / Cotización"). */
    function esOCGenerica(oc) {
        const ls = Array.isArray(oc && oc.lineas) ? oc.lineas : [];
        if (ls.length !== 1) return false;
        const l0 = ls[0];
        if (Number(l0.cantidad) !== 1) return false;
        const d = String(l0.descripcion || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
        if (/TERMINOS\s+DE\s+REFERENCIA|COTIZACION|SEGUN\s+(?:ANEXO|DETALLE|NOMINA|LISTADO)|PRODUCTOS\s+SENALADOS|NOMINA\s+ADJUNTA|LISTADO\s+ADJUNTO/.test(d)) return true;
        return d.length >= 130 && Number(oc.totalNeto) > 0 && Math.abs(Number(l0.valorNeto || 0) - Number(oc.totalNeto)) <= 5;
    }

    /** Reconoce Guía de Despacho Electrónica ENSUS / GDExpress (INGENIERIA, SOPORTE Y CADENA DE SUMINISTRO SPA). */
    function reconoceGuiaEnsus(texto) {
        const t = String(texto || '');
        const idxOC = t.search(/ORDEN\s+DE\s+COMPRA\s*N/i);
        const head = idxOC > 120 ? t.slice(0, idxOC) : t;
        const esEnsus = /\bENSUS\b|contacto@ensus\.cl|DESPACHO[,\s]+ENSUS|GDExpress|77\.?[0OüS]2[5§]\.?3'?[1i]6/i.test(head)
            || (/INGENIERIA[,\s]+SOPORTE\s+Y\s+CADENA\s+DE\s+SUMINISTRO/i.test(head) && (RE_TIT_GUIA_SII.test(head) || /Documentos\s+Referenciados|Nota\s+de\s+Pedido|Total\s*Neto/i.test(head)));
        if (!esEnsus) return false;
        const tieneGuia = RE_TIT_GUIA_SII.test(head) || /Documentos\s+Referenciados|Nota\s+de\s+Pedido|GLJTA|GUIA\s+DE\s+DESPAC/i.test(head) || parsearSublineaEnsus(head).length > 0;
        const esSoloOC = /NOMBRE\s+ORDEN\s+DE\s+COMPRA/i.test(head) && !RE_TIT_GUIA_SII.test(head) && !/\bENSUS\b|contacto@ensus\.cl|GDExpress/i.test(head);
        return tieneGuia && !esSoloOC;
    }

    /** Extrae un posible folio de guía (4 a 7 dígitos) desde el nombre del archivo si el OCR no pudo leer el recuadro N°. */
    function folioDesdeNombreArchivo(nombre) {
        const s = String(nombre || '').replace(/\.[^.]+$/, '');
        if (!s) return '';
        const sinOC = s.replace(/\d{4,8}-\d{1,5}-[A-Z]{2}\d{2}/gi, ' ').replace(/\b(?:20\d{2}|19\d{2})\b/g, ' ');
        const mPref = /(?:GU[IÍ]A|GD|GDE|DOC|FOLIO|N[°º]?)\s*[-_.\s#]*0*(\d{4,7})\b/i.exec(sinOC);
        if (mPref) return mPref[1];
        const mSolo = /\b0*(\d{4,7})\b/.exec(sinOC);
        return mSolo ? mSolo[1] : '';
    }

    /** Cuenta distorsiones típicas de OCR corrupto (corchetes/símbolos dentro de texto, mezcla de minúsculas en MAYÚSCULAS o letras sueltas partidas). */
    function contarRuidoOCR(texto) {
        const s = String(texto || '');
        if (!s) return 0;
        const simb = (s.match(/[\[\]{}§¡¦]/g) || []).length;
        const mix = (s.match(/(?:[a-z][A-Z]{2,}|[A-Z]{2,}[a-z][A-Z])/g) || []).length;
        const part = (s.match(/\b(?:C\s+NTA|REACT\s+VA|O\s+L|H\s+DROGEL|DIG\s+TAL|POV\s+DONA|OSTEOCLIS\s+S|STOMAHES\s+VE|P\/P\s+EL)\b/gi) || []).length;
        return simb + mix + part * 2;
    }

    /** Sanea errores sistemáticos de OCR en descripciones de insumos clínicos (ENSUS / Reutter / guías escaneadas). */
    function limpiarDescripcionOCR(desc) {
        let s = limpiar(desc);
        if (!s) return '';
        const reglas = [
            [/\b(?:d?oL|o[lL1])c?HLOREXAN\b/gi, 'DICHLOREXAN'],
            [/\bNOVA\[4E[OD]\b/gi, 'NOVAMED'],
            [/\bO\s+L\b/g, 'OIL'],
            [/\bC\s+NTA\b/gi, 'CINTA'],
            [/\bREACT\s+VA\b/gi, 'REACTIVA'],
            [/\bF[lI1]OOU\b/gi, 'F100U'],
            [/\b1O\b/g, '10'],
            [/\bUR-1OG\b/gi, 'UR-10G'],
            [/\bsoNDA\b/g, 'SONDA'],
            [/\bSrL\.?\s*2V\b/gi, 'SIL. 2V'],
            [/\bSrL\./g, 'SIL.'],
            [/C\/BALO\[,?/gi, 'C/BALON'],
            [/\bIROCAR\b/gi, 'TROCAR'],
            [/OSTEOCLIS\s+S\b/gi, 'OSTEOCLISIS'],
            [/PEDIATR\]CO/gi, 'PEDIATRICO'],
            [/\bADUL[Ttfo]o\b/gi, 'ADULTO'],
            [/\b(?:r5c|15c)\b/gi, '15G'],
            [/\b(?:IV1[IT]|rr'?lT)\b/g, 'MT'],
            [/\bcuT[ti\[][mr]?ED\b/gi, 'CUTIMED'],
            [/\bSoRBACT\b/g, 'SORBACT'],
            [/STOMAHES\s+VE/gi, 'STOMAHESIVE'],
            [/COLOSTO\[[¡i]?\s*A/gi, 'COLOSTOMIA'],
            [/P\/P\s+EL\b/gi, 'P/PIEL'],
            [/\{S\s+N\s+ARDOR\)/gi, '(SIN ARDOR)'],
            [/\bH\s+DROGEL\b/gi, 'HIDROGEL'],
            [/\bDIG\s+TAL\b/gi, 'DIGITAL'],
            [/AL[lI1]{2,}v[lI1]{2,}N\s+O/gi, 'ALUMINIO'],
            [/2Cñl\b/gi, '2CM.'],
            [/\bPOV\s+DONA\b/gi, 'POVIDONA'],
            [/\bTOpTCA\b/gi, 'TOPICA'],
            [/\b(?:DtEErrl|DTFEM|DtFEM)\b/gi, 'DIFEM'],
            [/\brL\./g, '1L.'],
            [/(\d{1,3})\s*(?:r[¡i]1|r,¡1|N41)\.?(?=\s|$|[.,;)])/gi, '$1ML.'],
            [/\((\d{3})\](\d{2})\)/g, '($11$2)'],
            [/\b7OOO13\b/g, '700043']
        ];
        reglas.forEach(([re, rep]) => { s = s.replace(re, rep); });
        return limpiar(s);
    }

    /** Verifica si la capa de texto extraída de una guía PDF es limpia y cuadra con el neto (si no, conviene re-leer la imagen con OCR fresco). */
    function guiaConTextoConfiable(g, rawTxt) {
        if (!g || !Array.isArray(g.lineas) || !g.lineas.length) return false;
        if (!g.numeroGuia) return false;
        const suma = g.lineas.reduce((s, l) => s + (Number(l.totalLinea) || (Number(l.cantidad) || 0) * (Number(l.valorNeto) || 0)), 0);
        if (g.totalNeto > 0 && Math.abs(suma - g.totalNeto) > Math.max(50, g.totalNeto * 0.02)) return false;
        const textoDesc = g.lineas.map(l => l.descripcion).join(' ');
        if (contarRuidoOCR(textoDesc) > 0) return false;
        if (/CanUdad|HLHCTRON|DESPACN|GLJTA|Descripcj|NOVA\[4|oLcHLOR/i.test(String(rawTxt || ''))) return false;
        return true;
    }

    /** Puntúa dos lecturas de la misma guía para elegir la más completa, cuadrada y limpia. */
    function puntajeGuia(g) {
        if (!g) return -1;
        const ls = Array.isArray(g.lineas) ? g.lineas : [];
        let sc = ls.length * 10;
        if (g.numeroGuia) sc += 25;
        if (g.numeroOC) sc += 10;
        const suma = ls.reduce((s, l) => s + (Number(l.totalLinea) || (Number(l.cantidad) || 0) * (Number(l.valorNeto) || 0)), 0);
        if (g.totalNeto > 0 && suma > 0) {
            const errRel = Math.abs(suma - g.totalNeto) / g.totalNeto;
            if (errRel <= 0.01) sc += 120;
            else if (errRel <= 0.05) sc += 60;
            else sc -= Math.round(errRel * 40);
        }
        const ruido = contarRuidoOCR(ls.map(l => l.descripcion).join(' '));
        sc -= ruido * 22;
        return sc;
    }

    /** Fusiona dos lecturas de la misma guía: toma los números cuadrados de la mejor y las descripciones más limpias de la otra. */
    function fusionarGuiasOCR(a, b) {
        if (!a) return b;
        if (!b) return a;
        const mejor = puntajeGuia(b) >= puntajeGuia(a) ? b : a;
        const otra = mejor === b ? a : b;
        const out = { ...mejor, lineas: (mejor.lineas || []).map(l => ({ ...l })) };
        if (!out.numeroGuia && otra.numeroGuia) out.numeroGuia = otra.numeroGuia;
        if (!out.numeroOC && otra.numeroOC) out.numeroOC = otra.numeroOC;
        if ((otra.lineas || []).length === out.lineas.length) {
            out.lineas = out.lineas.map((l, i) => {
                const ol = otra.lineas[i];
                if (!ol) return l;
                const mismoItem = (l.cantidad === ol.cantidad) || (l.valorNeto && ol.valorNeto && Math.abs(l.valorNeto - ol.valorNeto) <= 5);
                if (mismoItem && contarRuidoOCR(ol.descripcion) < contarRuidoOCR(l.descripcion)) {
                    return { ...l, descripcion: ol.descripcion, ...((!l.lotes || !l.lotes.length) && ol.lotes && ol.lotes.length ? { lotes: ol.lotes } : {}) };
                }
                return l;
            });
        }
        return out;
    }

    /** Extrae cabecera, referencia OC y productos con lotes de una Guía de Despacho Electrónica ENSUS / GDExpress. */
    function extraerGuiaEnsus(items, nombreArchivo) {
        const TOL_E = 5;
        const agrupar = (arr) => {
            const ord = [...(arr || [])].filter(i => limpiar(i.str)).sort((a, b) => a.y - b.y || a.x - b.x);
            const out = [];
            for (const it of ord) {
                const l = out.find(o => Math.abs(o.y - it.y) <= TOL_E);
                if (l) l.items.push(it); else out.push({ y: it.y, items: [it] });
            }
            out.forEach(l => { l.items.sort((a, b) => a.x - b.x); l.x = l.items[0].x; l.texto = limpiar(l.items.map(i => i.str).join(' ')); });
            return out.sort((a, b) => a.y - b.y);
        };

        // Si el PDF escaneado trae hojas extra (ej. copia de la OC en pág. 3 o página CEDIBLE), quedarse solo con la guía
        let itemsBase = [...(items || [])].filter(i => limpiar(i.str));
        let L = agrupar(itemsBase);
        const lFinGuia = L.find(l => l.y > 420 && /(?:ORDEN\s+DE\s+COMPRA\s*N|Derechos\s+del\s+Proveedor|NOMBRE\s+ORDEN\s+DE\s+COMPRA)/i.test(l.texto));
        if (lFinGuia) {
            itemsBase = itemsBase.filter(i => i.y < lFinGuia.y - 15);
            L = agrupar(itemsBase);
        } else {
            const guiasTit = L.filter(l => RE_TIT_GUIA_SII.test(l.texto));
            if (guiasTit.length >= 2 && guiasTit[1].y - guiasTit[0].y > 300) {
                itemsBase = itemsBase.filter(i => i.y < guiasTit[1].y - 40);
                L = agrupar(itemsBase);
            }
        }

        const T = L.map(l => l.texto), todo = T.join('\n');
        const maxX = itemsBase.reduce((m, i) => Math.max(m, (i.x || 0) + (i.w || 0)), 0);

        const yTop = L.length ? L[0].y : 0;
        const txtCaja = agrupar(itemsBase.filter(i => i.y <= yTop + 180 && (maxX > 250 ? i.x >= maxX * 0.52 : true))).map(l => l.texto).join('\n');
        const mFolio = /N\s*[°º"'o.]?\s*0*(\d{4,9})\b/i.exec(txtCaja)
            || /(?:GU[IÍ1]A\s+DE\s+DESPAC[^\n]{0,40}\n[\s\S]{0,40}?)N\s*[°º"'o.]?\s*0*(\d{4,9})\b/i.exec(todo);
        const numeroGuia = (mFolio ? mFolio[1] : '') || folioDesdeNombreArchivo(nombreArchivo);

        const normOCocr = (s) => String(s || '').replace(/S/g, '9').replace(/[Oo]/g, '0').replace(/[lI]/g, '1').replace(/[\s,._]+/g, '-').toUpperCase();
        const lRefOC = L.find(l => /Orden\s+de\s+Compra/i.test(l.texto) || /\b\d[\dS]{5,7}[\s,-]+\d{2,5}[\s,-]+(?:AG|CM|SE|LE|LP|TD)\d{2}\b/i.test(l.texto));
        const mOC = /\b(\d[\dS]{3,7}[\s,-]+\d{1,5}[\s,-]+(?:AG|CM|SE|LE|LP|TD|CC|MC)\d{2})\b/i.exec(lRefOC ? lRefOC.texto : todo);
        const numeroOC = mOC ? normOCocr(mOC[1]) : '';
        const mPed = /\b(P[-\s,]?\d{4,8})\b/i.exec(todo);
        const notaPedido = mPed ? mPed[1].replace(/[\s,]+/g, '-').toUpperCase() : '';

        const fechaRefOC = lRefOC ? (fechaFlexibleISO(lRefOC.texto.replace(mOC ? mOC[0] : '', '')) || fechaEnsusISO(lRefOC.texto.replace(mOC ? mOC[0] : '', ''))) : '';
        const lFec = L.find(l => /Fecha\s*Emisi/i.test(l.texto));
        const fechaGuia = lFec ? (fechaFlexibleISO(lFec.texto.replace(/^.*Fecha\s*Emisi[^\d:]*[:;|]?/i, '')) || fechaEnsusISO(lFec.texto)) : '';

        const lDir = L.find(l => /Direcci[oó]n\s+de\s+Destino/i.test(l.texto));
        const direccionDespacho = lDir ? limpiar(lDir.texto.replace(/^.*Direcci[oó]n\s+de\s+Destino\s*[:;|]?\s*/i, '').replace(/\s*Regi[oó]n\s+de\s+destino.*$/i, '')) : '';
        const mPago = /Cond\.?\s*de\s*Venta\s*[:;|]?\s*([^\n]+)/i.exec(todo);
        const formaPago = mPago ? limpiar(mPago[1].replace(/\s*(?:Fecha|Vendedor|Contacto).*$/i, '')) : '';
        const mCont = /Contacto\s*[:;|]?\s*([^\n]+)/i.exec(todo);
        const contacto = mCont ? limpiar(mCont[1].replace(/\s*(?:Ind\.|Regi[oó]n|Operaci).*$/i, '')) : 'contacto@ensus.cl';

        const iEnc = L.findIndex(l => /Descr/i.test(l.texto) && /Can[tUli1]/i.test(l.texto));
        const yEnc = iEnc >= 0 ? L[iEnc].y : 260;
        const lFinTab = L.find(l => l.y > yEnc + 10 && /^(?:Sant\s*ago\s*,|Santiago\s*,|Descuen[tl]o\b|Neto\b|Nelo\b|Son\s*[:r]|Timbre\s+Electr|T\s*mbre|ALMACENAR\s+EN)/i.test(l.texto));
        const yFinTab = lFinTab ? lFinTab.y - 2 : Infinity;
        const LTabla = L.filter(l => l.y > yEnc + 4 && l.y < yFinTab);

        // Limpiador numérico tolerante a ruido OCR en guías ENSUS (ej. "2A"→20, "'12"→12, "347 _224"→347224, "60 0c0"→60000, "27 -AAO"→27000, "35.01.1"→35011)
        const montoEnsus = (s) => {
            let t = String(s == null ? '' : s).trim();
            if (!t) return 0;
            t = t.replace(/^['"`´]+|['"`´]+$/g, '')
                .replace(/[Oo]/g, '0').replace(/[lI¡í]/g, '1')
                .replace(/(?<=\d)[cC](?=\d)/g, '0')
                .replace(/([0-9])\s*[_-]\s*([0-9Aa])/g, '$1.$2')
                .replace(/([0-9.])([Aa]+)/g, (_, p, a) => p + '0'.repeat(a.length))
                .replace(/(\d)\s+(\d{3}\b)/g, '$1$2')
                .replace(/(\d+)\.(\d{2})\.(\d)\b/g, '$1$2$3');
            const m = /(\d[\d.,]*)/.exec(t);
            return m ? montoOCR(m[1]) : 0;
        };

        const totPie = (re, exRe) => {
            for (const l of L) {
                if (l.y <= yEnc) continue;
                if (!re.test(l.texto) || (exRe && exRe.test(l.texto))) continue;
                const der = maxX > 300 ? l.items.filter(it => it.x >= maxX * 0.55) : l.items;
                const fuente = (der.length ? der : l.items).map(it => it.str).join(' ').replace(/\b19(?:[.,]00)?\s*%/g, ' ').replace(/[_]/g, '.');
                const nums = fuente.match(/\d[\d.,OolIA\s]*/g);
                if (nums && nums.length) {
                    const v = montoEnsus(nums[nums.length - 1]);
                    if (v > 0) return v;
                }
            }
            return 0;
        };
        const totalNeto = totPie(/\b(?:Neto|Nelo)\b/i, /Total\s*Neto/i);
        const iva = totPie(/19%\s*[Ilt]?VA|\bIVA\b/i, null);
        const total = totPie(/\bTotal\b/i, /Total\s*Neto|Subtotal/i) || (totalNeto + iva);

        const RE_COD_ENSUS = /^[¡!A-Z0-9]{4,7}[-.,_ ]?[A-Z0-9]{4,10}$/i;
        const esSublineaLote = (txt) => parsearSublineaEnsus(txt).length > 0 || /^\s*C\s*[:;r.]?\s*[\d.,A]+\s*[,;.]?\s*[L1I]\s*[:;r.]/i.test(txt) || /^\s*\d{2}[-/.]\d{2}[-/.]\d{2,4}\s*$/.test(txt);
        const sanearTriplete = (cant, prec, val) => {
            if (!cant && prec > 0 && val > 0) cant = Math.round(val / prec);
            if (!prec && val > 0 && cant > 0) prec = Math.round(val / cant);
            if (!val && prec > 0 && cant > 0) val = Math.round(cant * prec);
            if (cant > 0 && prec > 0 && val > 0 && Math.abs(cant * prec - val) > 0) {
                if (val % cant === 0 && (Math.abs((val / cant) - prec) / Math.max(prec, 1) < 0.4 || String(val / cant).startsWith(String(prec)))) prec = val / cant;
                else if (val % prec === 0 && Math.abs((val / prec) - cant) / Math.max(cant, 1) < 0.4) cant = val / prec;
                else if (Math.abs(cant * prec - val) / Math.max(val, 1) < 0.05) val = Math.round(cant * prec);
            }
            return { cant, prec, val };
        };

        const lineasOut = [];
        const extraer2D = () => {
            if (iEnc < 0 || maxX <= 300) return [];
            const encIts = L[iEnc].items;
            const pick = (re) => encIts.find(it => re.test(limpiar(it.str)));
            const hCod = pick(/C[oó0]d/i), hDesc = pick(/Descr/i), hCant = pick(/Can[tUli1]/i), hUnid = pick(/Un[i1]d/i), hPrec = pick(/Unitario|^P\.?$/i), hVal = pick(/Total|Neto/i);
            // Proporciones estándar del formulario GDExpress/ENSUS como respaldo si el OCR rompió alguna columna del encabezado
            const xCodMin = hCod ? hCod.x - 22 : maxX * 0.08;
            const xDescMin = hDesc ? Math.min(hDesc.x - 20, hCod ? hCod.x + 55 : hDesc.x - 20) : (hCod ? hCod.x + 65 : maxX * 0.23);
            const xCantMin = hCant ? hCant.x - 18 : maxX * 0.61;
            const xUnidMin = hUnid ? hUnid.x - 10 : (hCant ? hCant.x + 34 : maxX * 0.69);
            const xPrecMin = hPrec ? hPrec.x - 18 : maxX * 0.76;
            const xValMin = hVal ? hVal.x - 18 : maxX * 0.86;
            const out = [];

            for (const l of LTabla) {
                const codTxt = limpiar(l.items.filter(it => it.x >= xCodMin && it.x < xDescMin).map(it => it.str).join(' ')).replace(/^\d{1,2}\s+/, '').replace(/^[¡!]/, 'I');
                const descTxt = limpiar(l.items.filter(it => it.x >= xDescMin && it.x < xCantMin).map(it => it.str).join(' '));
                const cantTxt = limpiar(l.items.filter(it => it.x >= xCantMin && it.x < xUnidMin).map(it => it.str).join(' '));
                const unidTxt = limpiar(l.items.filter(it => it.x >= xUnidMin && it.x < xPrecMin).map(it => it.str).join(' '));
                const precTxt = limpiar(l.items.filter(it => it.x >= xPrecMin && it.x < xValMin).map(it => it.str).join(' '));
                const valTxt = limpiar(l.items.filter(it => it.x >= xValMin).map(it => it.str).join(' '));

                let cant = montoEnsus(cantTxt), prec = montoEnsus(precTxt), val = montoEnsus(valTxt);
                const esLote = esSublineaLote(descTxt) || esSublineaLote(l.texto);

                if (!esLote && (cant > 0 || val > 0 || (codTxt && RE_COD_ENSUS.test(codTxt) && descTxt))) {
                    const fix = sanearTriplete(cant, prec, val);
                    cant = fix.cant; prec = fix.prec; val = fix.val;
                    if (descTxt && (cant > 0 || val > 0)) {
                        out.push({
                            descripcion: descTxt,
                            codigoMP: '',
                            codigoProveedor: codTxt.replace(/[\s,]+/g, '-').toUpperCase(),
                            unidad: limpiar(unidTxt).toUpperCase() || 'UN',
                            licitacion: '',
                            cantidad: cant,
                            valorNeto: prec,
                            totalLinea: val,
                            lotes: []
                        });
                    }
                } else if (out.length) {
                    const ult = out[out.length - 1];
                    const lots = parsearSublineaEnsus(descTxt || l.texto);
                    if (lots.length) {
                        lots.forEach(lt => ult.lotes.push(lt));
                    } else if (esLote) {
                        const fExtra = fechaEnsusISO(descTxt || l.texto);
                        if (fExtra && ult.lotes.length && !ult.lotes[ult.lotes.length - 1].vence) ult.lotes[ult.lotes.length - 1].vence = fExtra;
                    } else if (descTxt && !/^\d{1,2}$/.test(descTxt)) {
                        ult.descripcion = limpiar(`${ult.descripcion} ${descTxt}`);
                    }
                }
            }
            return out;
        };

        const extraer1D = () => {
            const out = [];
            for (const l of LTabla) {
                const t = l.texto;
                if (esSublineaLote(t)) {
                    if (out.length) {
                        const lots = parsearSublineaEnsus(t);
                        if (lots.length) lots.forEach(lt => out[out.length - 1].lotes.push(lt));
                    }
                    continue;
                }
                const m = /^(?:\d{1,2}\s+)?([¡!A-Z0-9]{4,7}[-,\s][A-Z0-9]{4,10})\s+(.+?)\s+('?\d[\d.,A]*)\s+([A-Z]\d{0,4}|c4a|UN|CJ|PQ|FR)\s+([\d._,\-A ]{2,14})\s+([\d._,cA ]{2,14})\s*$/i.exec(t);
                if (m) {
                    const fix = sanearTriplete(montoEnsus(m[3]), montoEnsus(m[5]), montoEnsus(m[6]));
                    out.push({
                        descripcion: limpiar(m[2]),
                        codigoMP: '',
                        codigoProveedor: m[1].replace(/^[¡!]/, 'I').replace(/[\s,]+/g, '-').toUpperCase(),
                        unidad: m[4].toUpperCase(),
                        licitacion: '',
                        cantidad: fix.cant,
                        valorNeto: fix.prec,
                        totalLinea: fix.val,
                        lotes: []
                    });
                } else if (out.length && /^[A-ZÁÉÍÓÚÑ][A-Z0-9ÁÉÍÓÚÑ .()-]{2,}$/i.test(t) && !/^(?:Santiago|Descuento|Neto|Total|Son)/i.test(t)) {
                    out[out.length - 1].descripcion = limpiar(`${out[out.length - 1].descripcion} ${t}`);
                }
            }
            return out;
        };

        const l2d = extraer2D();
        const finalLineas = (l2d.length ? l2d : extraer1D()).map(x => ({ ...x, descripcion: limpiarDescripcionOCR(x.descripcion) }));
        finalLineas.forEach(x => lineasOut.push(x));

        const avisos = [];
        if (!lineasOut.length) avisos.push('No se detectaron productos en la guía ENSUS.');
        const suma = lineasOut.reduce((s, x) => s + (x.totalLinea || 0), 0);
        if (totalNeto && suma && Math.abs(suma - totalNeto) > 10) {
            avisos.push(`Guía ${numeroGuia || 's/n'}: la suma de líneas (${Math.round(suma).toLocaleString('es-CL')}) difiere del neto (${Math.round(totalNeto).toLocaleString('es-CL')}).`);
        }

        return {
            tipo: 'GUIA_OC',
            origenLectura: 'GUIA_ENSUS',
            numeroGuia,
            fechaGuia,
            notaPedido,
            numeroOC,
            proveedor: 'INGENIERIA, SOPORTE Y CADENA DE SUMINISTRO SPA',
            rutProveedor: '77.025.316-0',
            emitida: fechaRefOC || fechaGuia || '',
            emitidaHora: '',
            direccionDespacho,
            formaPago,
            contacto,
            memo: '',
            memos: [],
            descripcion: numeroGuia ? `Guía de Despacho N° ${numeroGuia}` : '',
            contraparte: '',
            horario: '',
            emailFactura: '',
            convenioMarco: /-CM\d{2}$/i.test(numeroOC),
            totalNeto: totalNeto || Math.round(suma),
            iva: iva || Math.round((totalNeto || suma) * 0.19),
            total: total || Math.round((totalNeto || suma) * 1.19),
            lineas: lineasOut,
            avisos
        };
    }

    /** Reconoce Guía de Despacho Electrónica SII general (cuando no es Reutter ni ENSUS). */
    function reconoceGuiaSII(texto) {
        const t = String(texto || '');
        if (!RE_TIT_GUIA_SII.test(t)) return false;
        if (reconoceFacturaReutter(t) || reconoceGuiaEnsus(t)) return false;
        const tieneEstructura = /S\.?\s*I\.?\s*I\.?|TIMBRE\s+ELECTR|MONTO\s+NETO|I\.?\s*V\.?\s*A\.?\s*19|R\.?\s*U\.?\s*T\.?\s*[:;|]?\s*\d{1,2}\.\d{3}\.\d{3}\s*-\s*[\dkK]/i.test(t);
        const tieneTabla = /DESCRIPCI[OÓ]N|DETALLE|CANTIDAD|CANT\.|PRECIO|VALOR|TOTAL/i.test(t);
        return tieneEstructura && tieneTabla;
    }

    /** Extrae Guía de Despacho Electrónica SII general reutilizando el extractor tabular SII. */
    function extraerGuiaSII(items, nombreArchivo) {
        const base = extraerFacturaSII(items);
        const folio = base.numeroFactura || folioDesdeNombreArchivo(nombreArchivo);
        return {
            ...base,
            tipo: 'GUIA_OC',
            origenLectura: 'GUIA_SII',
            numeroGuia: folio,
            descripcion: folio ? `Guía de Despacho Electrónica N° ${folio}` : ''
        };
    }

    /** Puro: consolida productos de una o varias Guías de Despacho / Facturas para reemplazar una OC genérica. */
    function consolidarGuiasEnOC(oc, guias) {
        const avisos = [];
        const vistas = new Set();
        const guiasUnicas = [];
        const ocNorm = String((oc && oc.numeroOC) || '').trim().toUpperCase();

        (guias || []).forEach((g) => {
            if (!g) return;
            const folio = String(g.numeroGuia || g.numeroFactura || '').trim();
            if (folio && vistas.has(folio)) return;
            if (folio) vistas.add(folio);
            guiasUnicas.push(g);
            const gOC = String(g.numeroOC || '').trim().toUpperCase();
            if (ocNorm && gOC && gOC !== ocNorm) {
                avisos.push(`Guía ${folio || 's/n'} referencia OC ${gOC}, distinta a la orden actual (${ocNorm}).`);
            }
        });

        const mapa = new Map();
        const lineas = [];
        const normKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

        guiasUnicas.forEach((g) => {
            (g.lineas || []).forEach((l) => {
                const desc = limpiar(l.descripcion);
                const cant = Number(l.cantidad) || 0;
                const prec = Number(l.valorNeto) || 0;
                if (!desc || !(cant > 0)) return;
                const cod = String(l.codigoProveedor || l.codigoMP || '').trim().toUpperCase();
                const k = `${cod || normKey(desc)}|${Math.round(prec)}`;
                if (mapa.has(k)) {
                    const ex = mapa.get(k);
                    ex.cantidad = Math.round((ex.cantidad + cant) * 100) / 100;
                    ex.totalLinea = Math.round((ex.totalLinea + (Number(l.totalLinea) || cant * prec)) * 100) / 100;
                    if (Array.isArray(l.lotes) && l.lotes.length) ex.lotes = [...(ex.lotes || []), ...l.lotes];
                } else {
                    const item = {
                        descripcion: desc,
                        codigoMP: l.codigoMP || '',
                        ...(cod ? { codigoProveedor: cod } : {}),
                        ...(l.unidad ? { unidad: l.unidad } : {}),
                        licitacion: l.licitacion || '',
                        cantidad: cant,
                        valorNeto: prec,
                        totalLinea: Number(l.totalLinea) || Math.round(cant * prec),
                        ...(Array.isArray(l.lotes) && l.lotes.length ? { lotes: l.lotes.slice() } : {})
                    };
                    mapa.set(k, item);
                    lineas.push(item);
                }
            });
        });

        const sumaNetoGuias = guiasUnicas.reduce((s, g) => s + (Number(g.totalNeto) || (g.lineas || []).reduce((t, x) => t + (Number(x.totalLinea) || (Number(x.cantidad) || 0) * (Number(x.valorNeto) || 0)), 0)), 0);
        const netoOC = Number((oc && oc.totalNeto) || 0);
        const diferenciaNeto = netoOC > 0 ? Math.round(netoOC - sumaNetoGuias) : 0;

        if (netoOC > 0 && Math.abs(diferenciaNeto) > 10) {
            if (diferenciaNeto > 0) {
                avisos.push(`Las ${guiasUnicas.length} guía(s) suman $${Math.round(sumaNetoGuias).toLocaleString('es-CL')} neto; faltan $${diferenciaNeto.toLocaleString('es-CL')} neto respecto de la OC ($${Math.round(netoOC).toLocaleString('es-CL')}). Puede haber otra guía pendiente.`);
            } else {
                avisos.push(`Las ${guiasUnicas.length} guía(s) suman $${Math.round(sumaNetoGuias).toLocaleString('es-CL')} neto, superando el neto de la OC ($${Math.round(netoOC).toLocaleString('es-CL')}) por $${Math.abs(diferenciaNeto).toLocaleString('es-CL')}.`);
            }
        }

        return { lineas, guiasUnicas, sumaNetoGuias: Math.round(sumaNetoGuias), netoOC: Math.round(netoOC), diferenciaNeto, avisos };
    }

    /** Dice qué parece ser un texto que no se reconoció (para un mensaje útil). */
    function parecidoA(texto) {
        const t = String(texto || '');
        if (/RECEPCI[OÓ]N\s+CONFORME/i.test(t) && !/FORMA\s+DE\s+PAGO.*RECEPCI[OÓ]N\s+CONFORME/i.test(t)) return 'una Recepción conforme (se sube en la propia orden, no al ingresarla)';
        if (/GU[IÍ]A\s+DE\s+DESPACHO/i.test(t)) return 'una guía de despacho (se sube al recibir la mercadería)';
        // Evitar falso positivo por "DIRECCION DE ENVIO FACTURA" o "contra la recepción conforme de la factura" dentro de una OC
        const sinRefOC = t.replace(/(?:DIRECCI[OÓ]N|EMAIL)\s+DE?\s*ENV[IÍ¡]O\s+FAC[TF]URA|CONFORME\s+DE\s+LA\s+FACTURA/gi, '');
        if (/FACTURA/i.test(sinRefOC)) return 'una factura';
        if (/ACTA\s+DE\s+ENTREGA/i.test(t)) return 'un acta de entrega';
        return '';
    }
    function leerHoja(filas) {
        const d = extraerDistribucionExcel(filas);
        if (d.columnas.length && d.lineas.length) return d;
        const o = extraerOCExcel(filas); if (o.lineas.length || o.numeroOC) return o;
        throw new Error('No reconozco este Excel. Busco un cuadro de distribución (columnas "MEMO N° … CDP N° …") o una orden de compra (tabla Producto / Cantidad / Precio).');
    }
    const slug = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const LECTORES = {
        OC_MP: { nombre: 'Orden de compra (Mercado Público)', reconoce: reconoceOC, extraer: extraerOC },
        DIST_OC: { nombre: 'Cuadro de distribución de la orden', reconoce: reconoceDistribucion, extraer: extraerDistribucionAuto },
        FACT_REUTTER: { nombre: 'Factura Electrónica REUTTER S.A.', reconoce: reconoceFacturaReutter, extraer: extraerFacturaReutter },
        GUIA_ENSUS: { nombre: 'Guía de Despacho Electrónica ENSUS', reconoce: reconoceGuiaEnsus, extraer: extraerGuiaEnsus },
        GUIA_SII: { nombre: 'Guía de Despacho Electrónica (SII)', reconoce: reconoceGuiaSII, extraer: extraerGuiaSII },
        FACT_SII: { nombre: 'Factura Electrónica (SII)', reconoce: reconoceFacturaSII, extraer: extraerFacturaSII },
        OC_MP_OCR: { nombre: 'Orden de compra escaneada (OCR)', reconoce: reconoceOC_OCR, extraer: extraerOC_OCR }
    };
    function detectar(items) { const txt = lineas(items).map(l => l.texto).join('\n'); return Object.keys(LECTORES).find(k => LECTORES[k].reconoce(txt)) || null; }
    function leer(items) {
        const k = detectar(items);
        if (!k) { const p = parecidoA(lineas(items).map(l => l.texto).join('\n')); throw new Error(p ? `Este archivo parece ${p}. Aquí va la orden de compra de Mercado Público (o su cuadro de distribución).` : 'No reconozco este documento. Leo órdenes de compra de Mercado Público y cuadros de distribución; puedes ingresar los datos a mano.'); }
        return LECTORES[k].extraer(items);
    }

    // ------------------------------------------------------------------
    // Navegador: carga de pdf.js, extracción de texto y render de escaneos
    // ------------------------------------------------------------------
    let pdfjsP = null;
    function cargarPdfJs() {
        if (window.pdfjsLib) { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return Promise.resolve(window.pdfjsLib); }
        if (!pdfjsP) pdfjsP = new Promise((ok, mal) => {
            const s = document.createElement('script'); s.src = PDFJS_URL;
            s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; ok(window.pdfjsLib); };
            s.onerror = () => { pdfjsP = null; mal(new Error('No se pudo cargar el lector de PDF (revisa tu conexión).')); };
            document.head.appendChild(s);
        });
        return pdfjsP;
    }
    async function itemsDePDF(buffer, maxPaginas) {
        const lib = await cargarPdfJs();
        const pdf = await lib.getDocument({ data: buffer.slice(0) }).promise;
        const out = []; let offset = 0;
        const limite = Math.min(pdf.numPages, Number(maxPaginas) > 0 ? Number(maxPaginas) : 12);
        for (let p = 1; p <= limite; p++) {
            const page = await pdf.getPage(p), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
            const m = vp.transform;
            tc.items.forEach(i => {
                if (i.str && i.str.trim()) {
                    const tx = i.transform[4], ty = i.transform[5];
                    const vx = m ? (m[0] * tx + m[2] * ty + m[4]) : tx;
                    const vy = m ? (m[1] * tx + m[3] * ty + m[5]) : (vp.height - ty);
                    out.push({ str: i.str, x: vx, y: offset + vy, w: Number(i.width) || 0, h: Math.abs(i.transform[3] || i.height || 0) });
                }
            });
            offset += vp.height + 20;
        }
        return out;
    }
    const esExcel = (f) => /\.(xlsx|xls|xlsm)$/i.test(f.name || '') || /spreadsheet|excel/i.test(f.type || '');
    const esImagen = (f) => /^image\//i.test(f.type || '') || /\.(jpe?g|png|webp|bmp|gif|avif)$/i.test(f.name || '');

    /** Detecta si una página renderizada en canvas tiene contenido real (descarta hojas en blanco de escaneos doble cara). */
    function paginaConContenido(canvas) {
        try {
            const w = canvas.width, h = canvas.height;
            if (!w || !h) return false;
            const mx = Math.floor(w * 0.04), my = Math.floor(h * 0.04);
            const rw = Math.max(1, w - mx * 2), rh = Math.max(1, h - my * 2);
            const data = canvas.getContext('2d').getImageData(mx, my, rw, rh).data;
            let oscuros = 0, total = 0;
            for (let i = 0; i < data.length; i += 32) { // muestrea 1 de cada 8 píxeles (4 canales × 8)
                const lum = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
                if (lum < 225) oscuros++;
                total++;
            }
            return total > 0 && (oscuros / total) >= 0.0015;
        } catch (e) { return true; }
    }

    /** Convierte una foto o PDF escaneado en páginas JPEG base64 (descartando hojas en blanco; máx. 6 útiles de hasta 12). */
    async function paginasDeArchivo(file, bufferOpt) {
        const aJpeg = (c) => c.toDataURL('image/jpeg', 0.85).split(',')[1];
        if (esImagen(file)) {
            const url = URL.createObjectURL(file);
            try {
                return [await new Promise((ok, mal) => {
                    const im = new Image();
                    im.onload = () => {
                        const k = Math.min(1, 1800 / Math.max(im.naturalWidth, im.naturalHeight));
                        const c = document.createElement('canvas');
                        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
                        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
                        ok(aJpeg(c));
                    };
                    im.onerror = () => mal(new Error('No se pudo abrir la imagen.'));
                    im.src = url;
                })];
            } finally { URL.revokeObjectURL(url); }
        }
        const lib = await cargarPdfJs();
        const data = bufferOpt ? bufferOpt.slice(0) : await file.arrayBuffer();
        const pdf = await lib.getDocument({ data }).promise;
        const out = []; let primera = null;
        for (let p = 1; p <= Math.min(pdf.numPages, 12) && out.length < 6; p++) {
            const pg = await pdf.getPage(p), vp = pg.getViewport({ scale: 1.6 });
            const c = document.createElement('canvas');
            c.width = Math.round(vp.width); c.height = Math.round(vp.height);
            await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
            const jpg = aJpeg(c);
            if (!primera) primera = jpg;
            if (paginaConContenido(c)) out.push(jpg);
        }
        return out.length ? out : (primera ? [primera] : []);
    }

    /** Lee una OC escaneada o fotografiada enviando sus páginas con contenido al Apps Script (accion: "ordenCompra"). */
    async function leerOCEscaneada(file, cfg, onProgreso, bufferOpt) {
        if (!cfg || !cfg.webhookUrl || !cfg.token) throw new Error('SIN_SCRIPT');
        if (onProgreso) onProgreso('Preparando páginas del documento escaneado (omitiendo hojas en blanco)…');
        const pags = await paginasDeArchivo(file, bufferOpt);
        if (!pags.length) throw new Error('No se encontraron páginas legibles en el archivo.');
        if (onProgreso) onProgreso(`Leyendo ${pags.length} página${pags.length === 1 ? '' : 's'} de la orden escaneada con IA…`);
        const r = await fetch(cfg.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ token: cfg.token, accion: 'ordenCompra', paginas: pags })
        });
        const j = await r.json();
        if (!j.ok) {
            throw new Error(j.error === 'sin_clave' ? 'SIN_CLAVE'
                : (j.error === 'token' ? 'El token del script no coincide.'
                : (j.error === 'accion' || j.error === undefined || /destinatarios/i.test(String(j.error)) ? 'SCRIPT_VIEJO' : String(j.error))));
        }
        return normalizarOCEscaneada(j);
    }

    async function filasDeExcel(file) {
        if (typeof XLSX === 'undefined') throw new Error('No cargó la librería de Excel.');
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        for (const n of wb.SheetNames) { const filas = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: null }); try { return leerHoja(filas); } catch (e) { /* prueba la hoja siguiente */ } }
        throw new Error('No reconozco este Excel. Busco un cuadro de distribución (columnas "MEMO N° … CDP N° …") o una orden de compra (tabla Producto / Cantidad / Precio).');
    }

    /** Convierte la salida de Tesseract.js (words/lines/text) al mismo formato 2D [{str,x,y,w,h}] de pdf.js (puro). */
    function itemsDeTesseract(res, scale = 1, offset = 0) {
        const sc = Number(scale) > 0 ? Number(scale) : 1;
        const data = res && res.data ? res.data : {};
        const out = [];
        if (Array.isArray(data.words) && data.words.length) {
            data.words.forEach(w => {
                const str = limpiar(w && w.text);
                if (!str || !w.bbox) return;
                out.push({ str, x: w.bbox.x0 / sc, y: offset + (w.bbox.y0 / sc), w: (w.bbox.x1 - w.bbox.x0) / sc, h: (w.bbox.y1 - w.bbox.y0) / sc });
            });
            if (out.length) return out;
        }
        if (Array.isArray(data.lines) && data.lines.length) {
            data.lines.forEach(l => {
                if (Array.isArray(l.words) && l.words.length) {
                    l.words.forEach(w => {
                        const str = limpiar(w && w.text);
                        if (!str || !w.bbox) return;
                        out.push({ str, x: w.bbox.x0 / sc, y: offset + (w.bbox.y0 / sc), w: (w.bbox.x1 - w.bbox.x0) / sc, h: (w.bbox.y1 - w.bbox.y0) / sc });
                    });
                } else {
                    const str = limpiar(l && l.text);
                    if (str && l.bbox) out.push({ str, x: l.bbox.x0 / sc, y: offset + (l.bbox.y0 / sc), w: (l.bbox.x1 - l.bbox.x0) / sc, h: (l.bbox.y1 - l.bbox.y0) / sc });
                }
            });
            if (out.length) return out;
        }
        if (typeof data.text === 'string' && data.text.trim()) {
            data.text.split(/\r?\n/).map(limpiar).filter(Boolean).forEach((str, i) => {
                out.push({ str, x: 10, y: offset + i * 14, w: 0, h: 10 });
            });
        }
        return out;
    }

    let tesseractP = null;
    function cargarTesseract() {
        if (window.Tesseract && typeof window.Tesseract.createWorker === 'function') return Promise.resolve(window.Tesseract);
        if (!tesseractP) tesseractP = new Promise((ok, mal) => {
            const s = document.createElement('script'); s.src = TESSERACT_URL;
            s.onload = () => { if (window.Tesseract) ok(window.Tesseract); else { tesseractP = null; mal(new Error('No se pudo inicializar el motor OCR.')); } };
            s.onerror = () => { tesseractP = null; mal(new Error('No se pudo cargar el motor OCR local (revisa tu conexión).')); };
            document.head.appendChild(s);
        });
        return tesseractP;
    }

    function rotarCanvas180(src) {
        const c = document.createElement('canvas');
        c.width = src.width; c.height = src.height;
        const ctx = c.getContext('2d');
        ctx.translate(c.width, c.height);
        ctx.rotate(Math.PI);
        ctx.drawImage(src, 0, 0);
        return c;
    }

    /** Mejora contraste en escala de grises antes de Tesseract (aclara fondo gris del escáner y refuerza texto negro). */
    function prepararCanvasOCR(src) {
        try {
            const c = document.createElement('canvas');
            c.width = src.width; c.height = src.height;
            const ctx = c.getContext('2d');
            ctx.drawImage(src, 0, 0);
            const img = ctx.getImageData(0, 0, c.width, c.height);
            const d = img.data;
            for (let i = 0; i < d.length; i += 4) {
                const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                // Estiramiento de contraste suave: fondo >= 205 pasa a blanco puro; trazos oscuros <= 135 se refuerzan
                const v = lum >= 205 ? 255 : (lum <= 115 ? 0 : Math.round(((lum - 115) / 90) * 255));
                d[i] = d[i + 1] = d[i + 2] = v;
            }
            ctx.putImageData(img, 0, 0);
            return c;
        } catch (_) {
            return src;
        }
    }

    /** Renderiza páginas útiles (sin hojas en blanco) como canvases para OCR local en navegador. */
    async function canvasesDeArchivo(file, bufferOpt, scale = 2.0) {
        if (esImagen(file)) {
            const url = URL.createObjectURL(file);
            try {
                return [await new Promise((ok, mal) => {
                    const im = new Image();
                    im.onload = () => {
                        const k = Math.min(1, 2000 / Math.max(im.naturalWidth, im.naturalHeight));
                        const c = document.createElement('canvas');
                        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
                        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
                        const normScale = c.width > 0 ? (c.width / 612) : 1;
                        ok({ canvas: c, scale: normScale, heightPt: c.height / normScale });
                    };
                    im.onerror = () => mal(new Error('No se pudo abrir la imagen.'));
                    im.src = url;
                })];
            } finally { URL.revokeObjectURL(url); }
        }
        const lib = await cargarPdfJs();
        const data = bufferOpt ? bufferOpt.slice(0) : await file.arrayBuffer();
        const pdf = await lib.getDocument({ data }).promise;
        const out = []; let primera = null;
        for (let p = 1; p <= Math.min(pdf.numPages, 12) && out.length < 6; p++) {
            const pg = await pdf.getPage(p), vp = pg.getViewport({ scale });
            const c = document.createElement('canvas');
            c.width = Math.round(vp.width); c.height = Math.round(vp.height);
            await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
            const entry = { canvas: c, scale, heightPt: vp.height / scale };
            if (!primera) primera = entry;
            if (paginaConContenido(c)) out.push(entry);
        }
        return out.length ? out : (primera ? [primera] : []);
    }

    /** Ejecuta OCR local en el navegador con Tesseract.js (100% gratis, sin clave API) sobre escaneos/fotos. */
    async function leerConOCRBrowser(file, onProgreso, bufferOpt, opts) {
        const comoGuia = !!(opts && opts.comoGuia);
        if (onProgreso) onProgreso('Preparando páginas del escaneo para OCR local (omitiendo hojas en blanco)…');
        const pags = await canvasesDeArchivo(file, bufferOpt, comoGuia ? 2.5 : 2.0);
        if (!pags.length) throw new Error('No se encontraron páginas legibles en el archivo.');
        if (onProgreso) onProgreso('Cargando motor OCR en el navegador…');
        const T = await cargarTesseract();
        let pagActual = 0;
        const worker = await T.createWorker('spa', 1, {
            logger: (m) => {
                if (!onProgreso || !m) return;
                if (m.status === 'loading language traineddata') {
                    onProgreso('Descargando idioma español para OCR local (solo la primera vez)…');
                } else if (m.status === 'recognizing text') {
                    const pct = Math.round((Number(m.progress) || 0) * 100);
                    onProgreso(`Leyendo página ${pagActual + 1} de ${pags.length} con OCR local (${pct}%)…`);
                }
            }
        });
        const ocrItems = [];
        let offset = 0;
        try {
            const rePalabrasDoc = /ORDEN|COMPRA|PROVEEDOR|CANTIDAD|PRECIO|TOTAL|NETO|FACTURA|REUTTER|RUT|DESPACHO|SE[ÑN]OR/i;
            for (let i = 0; i < pags.length; i++) {
                pagActual = i;
                if (onProgreso) onProgreso(`Leyendo página ${i + 1} de ${pags.length} con OCR local…`);
                const canvasPrep = comoGuia ? prepararCanvasOCR(pags[i].canvas) : pags[i].canvas;
                let res = await worker.recognize(canvasPrep);
                const txtP = (res && res.data && res.data.text) || '';
                if (!rePalabrasDoc.test(txtP)) {
                    // Intenta rotar 180° por si la hoja fue escaneada al revés
                    const res180 = await worker.recognize(rotarCanvas180(canvasPrep));
                    const txt180 = (res180 && res180.data && res180.data.text) || '';
                    if (rePalabrasDoc.test(txt180) || txt180.length > txtP.length * 1.3) res = res180;
                }
                const pageItems = itemsDeTesseract(res, pags[i].scale, offset);
                pageItems.forEach(it => ocrItems.push(it));
                offset += pags[i].heightPt + 20;
                // Si la pág. 1 ya es una Guía completa (con timbre/totales), no perder tiempo ni mezclar copias de OC en pág. 2-6
                const txtPFinal = (res && res.data && res.data.text) || '';
                if (i === 0 && (reconoceGuiaEnsus(txtPFinal) || reconoceGuiaSII(txtPFinal)) && /Timbre|Neto|Total|CLIENTE/i.test(txtPFinal)) break;
            }
        } finally {
            await worker.terminate().catch(() => {});
        }
        if (!ocrItems.length) throw new Error('El OCR local no logró detectar texto en este documento. Intenta con una imagen más nítida o ingresa los datos a mano.');
        const txt = lineas(ocrItems).map(l => l.texto).join('\n');
        const fname = file && file.name ? file.name : '';
        let r = null;
        if (reconoceFacturaReutter(txt)) {
            r = extraerFacturaReutter(ocrItems);
        } else if (reconoceGuiaEnsus(txt)) {
            r = extraerGuiaEnsus(ocrItems, fname);
        } else if (reconoceGuiaSII(txt)) {
            r = extraerGuiaSII(ocrItems, fname);
        } else if (reconoceFacturaSII(txt)) {
            r = extraerFacturaSII(ocrItems);
        } else if (reconoceOC_OCR(txt)) {
            r = extraerOC_OCR(ocrItems);
        } else if (reconoceOC(txt)) {
            r = extraerOC(ocrItems);
        } else {
            const p = parecidoA(txt);
            if (p) throw new Error(`Este escaneo parece ${p}. Aquí va la orden de compra de Mercado Público.`);
            r = extraerOC_OCR(ocrItems);
        }
        if (r.tipo === 'OC_MP') {
            r.origenLectura = 'ESCANEADA_OCR_NAV';
            r.avisos = ['Orden leída con OCR local en el navegador (sin clave de IA): revisa cada dato, código y monto antes de ingresar.', ...(r.avisos || []).filter(a => !/^Orden leída desde texto OCR/i.test(a))];
        } else {
            r.viaOCR = true;
        }
        return r;
    }

    /** PDF (digital o escaneado), foto o Excel: devuelve la orden (OC_MP), el cuadro (DIST_OC) o la guía (GUIA_OC). */
    async function leerArchivo(file, opts) {
        const cfg = opts && opts.configCorreo;
        const comoGuia = !!(opts && opts.comoGuia);
        const onProgreso = opts && typeof opts.onProgreso === 'function' ? opts.onProgreso : null;
        const fname = file && file.name ? file.name : '';
        if (esExcel(file)) return filasDeExcel(file);
        if (esImagen(file)) {
            if (!comoGuia && cfg && cfg.webhookUrl && cfg.token) {
                try { return await leerOCEscaneada(file, cfg, onProgreso); }
                catch (e) { /* sin clave IA o script viejo: pasa automáticamente a OCR local en el navegador */ }
            }
            return leerConOCRBrowser(file, onProgreso, null, { comoGuia });
        }
        const buffer = await file.arrayBuffer();
        const items = await itemsDePDF(buffer);
        const txt = lineas(items).map(l => l.texto).join('\n');

        // 1) Intento rápido: PDF digital (Cuadro, Guía ENSUS/SII, OC Mercado Público o Factura Electrónica)
        if (reconoceDistribucion(txt)) return extraerDistribucionAuto(items);
        if (reconoceFacturaReutter(txt)) {
            const reutter = extraerFacturaReutter(items);
            if (reutter.lineas && reutter.lineas.length > 0) return reutter;
        }
        let respaldoGuia = null;
        if (reconoceGuiaEnsus(txt)) {
            const ensus = extraerGuiaEnsus(items, fname);
            if (guiaConTextoConfiable(ensus, txt)) return ensus;
            respaldoGuia = ensus;
        } else if (reconoceGuiaSII(txt)) {
            const guiaSii = extraerGuiaSII(items, fname);
            if (guiaConTextoConfiable(guiaSii, txt)) return guiaSii;
            respaldoGuia = guiaSii;
        }
        if (respaldoGuia) {
            // La capa OCR incrustada por el escáner estaba corrupta o incompleta: re-leer la imagen nítida con Tesseract alta resolución y fusionar lo mejor
            try {
                if (onProgreso) onProgreso('Capa OCR del escáner con ruido; re-leyendo imagen en alta resolución…');
                const ocrFresh = await leerConOCRBrowser(file, onProgreso, buffer, { comoGuia: true });
                return fusionarGuiasOCR(respaldoGuia, ocrFresh);
            } catch (_) {
                return respaldoGuia;
            }
        }
        if (reconoceOC(txt)) {
            const digital = extraerOC(items);
            if (digital.lineas && digital.lineas.length > 0) return digital;
        }
        if (reconoceFacturaSII(txt)) {
            const factSii = extraerFacturaSII(items);
            if ((factSii.lineas && factSii.lineas.length > 0) || factSii.numeroOC || factSii.proveedor) return factSii;
        }

        // Si trae texto digital claro de otro documento (Recepción conforme, Acta, Factura) y NO de una OC/Guía, avisar al tiro
        const tieneOCR = reconoceOC_OCR(txt);
        const esOtroDoc = txt.length > 80 && !tieneOCR && !/ORDEN\s+DE\s+COMPRA/i.test(txt) && parecidoA(txt);
        if (esOtroDoc) {
            throw new Error(`Este archivo parece ${esOtroDoc}. Aquí va la orden de compra de Mercado Público (o su cuadro de distribución).`);
        }

        // 2) PDF escaneado: si se sube como guía, priorizar OCR local (Guía ENSUS/SII); si es OC, intentar IA visual si está conectada
        if (!comoGuia && cfg && cfg.webhookUrl && cfg.token) {
            try {
                return await leerOCEscaneada(file, cfg, onProgreso, buffer);
            } catch (errIA) {
                if (tieneOCR) return extraerOC_OCR(items);
                // Sin clave ANTHROPIC_API_KEY, script viejo o fallo remoto: ejecutar OCR local gratuito en el navegador
                if (items.length < 15 || errIA.message === 'SIN_CLAVE' || errIA.message === 'SCRIPT_VIEJO') {
                    return leerConOCRBrowser(file, onProgreso, buffer, { comoGuia });
                }
                throw new Error('No se pudo leer la orden escaneada: ' + (errIA.message || errIA) + '. Puedes ingresar los datos a mano.');
            }
        }

        // 3) Sin Apps Script configurado (o lectura directa de guía): usar capa OCR embebida o OCR local en navegador
        if (tieneOCR && !comoGuia) return extraerOC_OCR(items);
        if (items.length < 15 || comoGuia) return leerConOCRBrowser(file, onProgreso, buffer, { comoGuia });
        return leer(items);
    }
    async function leerDistribucion(file) { const r = await leerArchivo(file); if (r.tipo === 'OC_MP') throw new Error('Ese archivo es una orden de compra: súbelo en el primer recuadro (el cuadro va aquí).'); if (r.tipo !== 'DIST_OC') throw new Error('Ese archivo no es un cuadro de distribución (busco columnas "MEMO N° …", FINANCIAMIENTO y CDP).'); return r; }

    /** Lee un PDF o imagen de Términos de Referencia (TDR) usando pdf.js (y OCR local si viene escaneado) y propone plazos/multas con extraerCorreo. */
    async function leerTDR(file, opts) {
        if (!file) throw new Error('Falta el archivo de Términos de Referencia.');
        const onProgreso = opts && typeof opts.onProgreso === 'function' ? opts.onProgreso : null;
        let texto = '', modo = 'PDF', paginas = 0;
        const avisos = [];
        const buf = await file.arrayBuffer();
        if (!esImagen(file)) {
            if (onProgreso) onProgreso('Leyendo texto del PDF de Términos de Referencia…');
            try {
                const items = await itemsDePDF(buf, 20);
                texto = lineas(items).map(l => l.texto).join('\n');
            } catch (e) {
                avisos.push('No se pudo leer la capa de texto del PDF; intentando OCR local.');
            }
        }
        if (texto.trim().length < 80) {
            modo = 'OCR';
            if (onProgreso) onProgreso('TDR escaneado o imagen: ejecutando OCR local en el navegador…');
            const pags = await canvasesDeArchivo(file, buf, 2.0);
            paginas = pags.length;
            if (!pags.length) throw new Error('No se encontraron páginas legibles en el archivo TDR.');
            const T = await cargarTesseract();
            const worker = await T.createWorker('spa', 1, {
                logger: (m) => {
                    if (!onProgreso || !m) return;
                    if (m.status === 'recognizing text') {
                        onProgreso(`Leyendo TDR con OCR local (${Math.round((Number(m.progress) || 0) * 100)}%)…`);
                    }
                }
            });
            const partes = [];
            try {
                for (let i = 0; i < pags.length; i++) {
                    if (onProgreso) onProgreso(`Leyendo página ${i + 1} de ${pags.length} del TDR con OCR local…`);
                    const res = await worker.recognize(pags[i].canvas);
                    const tx = (res && res.data && res.data.text) || '';
                    if (tx.trim()) partes.push(tx);
                }
            } finally {
                await worker.terminate().catch(() => {});
            }
            texto = partes.join('\n');
        }
        const datos = extraerCorreo(texto);
        const encontrados = ['aceptarHoras', 'entregaDias', 'entregaDiasCorridos', 'aceptada', 'multas', 'proveedorContacto', 'contraparte', 'horario'].filter(k => datos[k] != null && datos[k] !== '');
        if (!encontrados.length) avisos.push('No se detectaron plazos, aceptación ni cláusula de multas explícitas en este TDR. El archivo igual quedará adjunto a la orden.');
        return { tipo: 'TDR_OC', modo, paginas, textoLen: texto.length, datos, avisos };
    }

    window.SAR_Lector = { cargarPdfJs, cargarTesseract, leerHoja, extraerDistribucionExcel, extraerOCExcel, filasDesdeTabla, deduplicarTablas, firmaTablaFilas, parsearNumeroCuadro, parsearCDPsTexto, esExcel, esImagen, leer, leerArchivo, leerDistribucion, leerTDR, leerOCEscaneada, leerConOCRBrowser, itemsDeTesseract, normalizarOCEscaneada, separarFinanciamientoYCentro, esOCGenerica, parsearSublineaEnsus, folioDesdeNombreArchivo, contarRuidoOCR, limpiarDescripcionOCR, guiaConTextoConfiable, puntajeGuia, fusionarGuiasOCR, reconoceGuiaEnsus, extraerGuiaEnsus, reconoceGuiaSII, extraerGuiaSII, consolidarGuiasEnOC, reconoceOC_OCR, extraerOC_OCR, reconoceFacturaReutter, extraerFacturaReutter, reconoceFacturaSII, extraerFacturaSII, paginaConContenido, paginasDeArchivo, canvasesDeArchivo, montoOCR, fechaFlexibleISO, extraerDistribucion, extraerDistribucionB, unirDistribucion, detectar, extraerOC, extraerCorreo, reglaMultas, lineas, LECTORES };
    if (typeof module !== 'undefined') module.exports = window.SAR_Lector;
})(typeof window !== 'undefined' ? window : globalThis, typeof document !== 'undefined' ? document : {});
