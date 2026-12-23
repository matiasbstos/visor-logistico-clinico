/* ==========================================================================
   Lectura de correos de compras (v21.362): qué piden, para cuándo y a quién le toca responder. Todo puro, sin red ni pantalla.
   La usan «Correos por atender» (correos-bandeja.js) y las novedades de la ficha de la orden (novedades-oc.js).
   Son reglas escritas, no inteligencia artificial: por eso cada resultado muestra la frase original del correo y nunca un resumen inventado.
   window.SAR_CorreoLectura = { pedidoDe, plazoDe, temaDe, analizarHilo, ordenar, novedades, claves, coincide, fechaAnunciada, prorrogaDe }
   ========================================================================== */
(function (window) {
    'use strict';
    const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const dia = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); };
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const RE_RELLENO = /antes de imprimir|medio ambiente|^(estimad|junto con saludar|buenos dias|buenas tardes|saludos|atentamente|atte|cordialmente|muchas gracias|gracias)\b[^?]{0,60}$|cualquier (consulta|duda)|quedo atent[ao]s?( a sus comentarios)?\.?$|espero que se encuentre|no (requiere|es necesario) respond|no responder/;
    const RE_CIERRE = /\b(acuso recibo|acusamos recibo|recibido conforme|dejar sin efecto|no es necesario|para su conocimiento|psi\b|psc\b|muchas gracias|gracias por)\b/;
    const RE_PIDE = [
        [/\?/, 4],
        [/\b(le|les|te) (pido|pedimos|solicito|solicitamos|agradeceria)\b|\bresponder a mas tardar\b/, 4],
        [/\bagradecer(e|ia|emos|iamos)\b.{0,40}\b[a-z]+(ar|er|ir|arnos|ernos|irnos|arme|erme|irme)\b/, 3],
        [/\b(favor|por favor)\b.{0,30}\b[a-z]+(ar|er|ir|arnos|ernos|irnos|arme|erme|irme)\b/, 3],
        [/\b(solicito|solicitamos|se solicita|necesito|necesitamos|requerimos|debera|deberan|deben|falta enviar)\b/, 3],
        [/\b(podria|podrian|puede|pueden|podrias)\b.{0,30}\b(confirmar|enviar|indicar|informar|revisar|ayudar|coordinar|gestionar)/, 3],
        [/\bpara (su|tu) (revision|evaluacion|aprobacion|visto bueno|v b)\b|\bdar vb|\bsu ayuda\b/, 3],
        [/\bquedo atent[ao] a (su|tu|la) (respuesta|confirmacion)\b/, 2]
    ];
    const RE_URGE = /\burgente\b|a la brevedad|lo antes posible|chofer|esta cerrado|estaba cerrado|no (hay|habia) nadie|contraloria|solo podemos esperar|ultimo plazo|plazo es muy breve/;

    /** Frases del texto, sin cortar en «N°», «Atte.», montos ni códigos. El salto de línea simple es del ancho del correo; la línea en blanco separa párrafos. */
    function frases(t) {
        return String(t || '').replace(/\[\[REENVIADO\]\]/g, '\n\n').split(/\n\s*\n/).flatMap(p => p.replace(/\s*\n\s*/g, ' ').split(/(?<=[^\s.]{2,}[.]|[!?])(?<!\b(?:[Pp]ob|POB|[Aa]v|AV|[Aa]vda|AVDA|[Dd]e?pto|DPTO|[Oo]f|OF|[Ss]ra?|[Dd]ra?|[Nn]ro|NRO|[Cc]od|[Ll]tda|LTDA|[Aa]tte|[Aa]rt|[Tt]el)\.)\s+(?=[A-ZÁÉÍÓÚÑ¿¡])/)).map(x => x.replace(/\*/g, '').replace(/\s+/g, ' ').trim()).filter(x => x.length > 3);
    }
    /** La frase que pide algo, tal como viene en el correo. '' si no pide nada. */
    function pedidoDe(texto) {
        let mejor = '', max = 0;
        frases(texto).forEach(f => { const n = norm(f); if (RE_RELLENO.test(n)) return; const p = RE_PIDE.reduce((t, [re, x]) => t + (re.test(n) ? x : 0), 0) + (p2(n)); if (p > max && RE_PIDE.some(([re]) => re.test(n))) { max = p; mejor = f; } });
        return mejor.length > 260 ? mejor.slice(0, 257).replace(/\s\S*$/, '') + '…' : mejor;
    }
    const p2 = (n) => (RE_URGE.test(n) ? 1 : 0) + (/\bmas tardar\b/.test(n) ? 1 : 0);
    /** Fecha límite escrita en el texto (AAAA-MM-DD) o ''. Solo con palabras de plazo delante: una fecha suelta no es un plazo. */
    function plazoDe(texto, fechaCorreo) {
        const n = norm(texto), base = dia(fechaCorreo) || dia(new Date().toISOString()), anio = Number(base.slice(0, 4));
        const arma = (a, m, d) => { m = Number(m); d = Number(d); if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return ''; let y = a ? Number(a) : anio; if (y < 100) y += 2000; let f = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; if (!a && f < base && Number(base.slice(5, 7)) - m > 6) f = `${y + 1}${f.slice(4)}`; return f; };
        const PRE = '(?:a mas tardar|plazo (?:maximo |hasta )?|antes del|hasta el|finaliza|vence|para el)[^.\\n]{0,40}?';
        let m = new RegExp(PRE + '\\b(\\d{1,2}) de (' + MESES.join('|') + ')(?: (?:de|del) (\\d{4}))?').exec(n);
        if (m) return arma(m[3], MESES.indexOf(m[2]) + 1, m[1]);
        m = new RegExp(PRE + '\\b(\\d{1,2})[/-](\\d{1,2})(?:[/-](\\d{2,4}))?\\b').exec(n);
        if (m) return arma(m[3], m[2], m[1]);
        return /\b(a mas tardar|para|antes de) (hoy|el dia de hoy)\b/.test(n) ? base : '';
    }
    const TEMAS = [
        ['multa', 'Multa', /\bmultas?\b|descargos|contraloria|incumplimiento/], ['atraso', 'Atraso o problema', /atraso|retras|no (han|ha) llegado|sin stock|quiebre|pendientes? de (entrega|despacho)|cerrado|rechaz|no cuenta con|faltante/],
        ['oferta', 'Oferta por revisar', /oferta admisible|cotizacion admisible|unica oferta|adjunto cotizacion|envio (oferta|cotizacion)|aumento de/], ['conforme', 'Recepción conforme', /recepcion(es)? conforme|\brc\b/],
        ['despacho', 'Despacho', /despach|chilexpress|starken|transporte|entrega|chofer|en camino/], ['factura', 'Factura y pago', /factur|\bpago\b|devengar|nota de credito/],
        ['orden', 'Orden de compra', /orden de compra|\boc\b/], ['compra', 'Compra ágil', /compra agil|segundo llamado|publicacion/]
    ];
    function temaDe(texto) { const n = norm(texto), t = TEMAS.find(x => x[2].test(n)); return t ? { id: t[0], txt: t[1] } : { id: 'otro', txt: 'Otro' }; }
    function claves(texto) { const s = new Set(), re = /(\d{4})\s?-?\s?(\d{3})\s?-\s?(\d{1,5})\s?-\s?([A-Za-z]{2}\d{2})(?!\d)/g; let m; while ((m = re.exec(String(texto || ''))) !== null) s.add(`${m[1]}${m[2]}-${parseInt(m[3], 10)}-${m[4].toUpperCase()}`); return [...s]; }
    const habilesDesde = (a, b) => { if (!a || !b || b <= a) return 0; let n = 0; const d = new Date(a + 'T12:00:00Z'); while (n < 400) { d.setUTCDate(d.getUTCDate() + 1); const x = d.toISOString().slice(0, 10); if (x > b) break; if (![0, 6].includes(d.getUTCDay())) n++; } return n; };
    const nombreDe = (de) => { const s = String(de || ''), n = s.replace(/<[^>]*>/g, '').replace(/"/g, '').trim(); return n && !n.includes('@') ? n : (/([^<>\s]+@[^<>\s]+)/.exec(s) || ['', s])[1]; };

    /** Estado de un hilo. h = { hilo, asunto, mensajes:[{ id, fecha, dir, de, para, cc, texto, adjuntos }] }; marca = lo que decidió la persona.
        Una marca vale solo hasta que llega un correo nuevo en el hilo: así nada queda enterrado por haberlo resuelto antes. */
    function analizarHilo(h, ahora, marca, op) { return conPrioridad(clasificar(h, ahora, marca, op), ahora, marca, op); }
    function clasificar(h, ahora, marca, op) {
        const hoy = dia(ahora || new Date().toISOString()), ms = (h.mensajes || []).slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))), ult = ms[ms.length - 1] || {}, rec = [...ms].reverse().find(m => m.dir !== 'ENVIADO') || ult;
        const todo = [h.asunto, ...ms.map(m => m.texto)].join('\n'), propio = String(rec.texto || ''), nProp = norm(propio), pide = pedidoDe(propio), plazo = plazoDe(propio, rec.fecha), tema = temaDe([h.asunto, propio].join('\n'));
        const dias = op && op.entre ? op.entre(dia(ult.fecha), hoy) : habilesDesde(dia(ult.fecha), hoy), publi = /oferta(s)? (navidena|imperdible|cm)|ver ofertas|catalogo (convenio|flexing|\d{4})|disponible en convenio marco|unsubscribe|darse de baja/.test(norm(h.asunto + ' ' + propio));
        const paraMi = /compras\.sar@/i.test(rec.para || '') || /@?compras sar\b|\bmatias\b/.test(nProp), aProveedor = /^\s*estimad[oa]s? proveedor/.test(nProp), urge = RE_URGE.test(norm(h.asunto + ' ' + propio));
        const vencePronto = plazo && plazo <= sumaDia(hoy, 1), vencido = plazo && plazo < hoy;
        const base = { hilo: h.hilo, asunto: h.asunto || '(sin asunto)', ultimo: ult, recibido: rec, de: nombreDe(rec.de), pide, plazo, vencido: !!vencido, tema, ocs: claves(todo), dias, paraMi, urgente: false, mensajes: ms, nota: (marca && marca.nota) || '' };
        const vale = marca && marca.hastaMsg === ult.id;
        if (vale && marca.estado === 'RESUELTO') return { ...base, estado: 'RESUELTO', porque: 'Lo marcaste resuelto' };
        if (vale && marca.estado === 'ESPERANDO') return { ...base, estado: 'ESPERANDO', porque: marca.nota || 'Esperas a otra persona' };
        if (vale && marca.estado === 'POSPUESTO' && marca.fecha > hoy) return { ...base, estado: 'ESPERANDO', porque: 'Pospuesto', vuelve: marca.fecha };
        if (ult.dir === 'ENVIADO') { const pedi = pedidoDe(ult.texto) || /\?/.test(ult.texto || ''); return pedi ? { ...base, estado: 'ESPERANDO', pide: typeof pedi === 'string' ? pedi : '', porque: dias >= 2 ? `Preguntaste hace ${dias} días hábiles y no responden` : 'Preguntaste y falta la respuesta', insistir: dias >= 2, plazo: '', vencido: false } : { ...base, estado: 'AL_DIA', porque: 'Tú escribiste el último correo' }; }
        if (publi) return { ...base, estado: 'INFORMATIVO', pide: '', porque: 'Publicidad' };
        if (!pide && urge && !aProveedor && !RE_CIERRE.test(nProp)) return { ...base, estado: 'RESPONDER', urgente: true, porque: 'Dice que es urgente: ábrelo' };
        if (!pide || aProveedor || (RE_CIERRE.test(nProp) && !/\?/.test(pide) && !plazo && !urge)) return { ...base, estado: 'INFORMATIVO', pide: '', porque: aProveedor ? 'Le escriben al proveedor' : 'No pide nada' };
        if (!paraMi && !urge && !vencePronto) return { ...base, estado: 'INFORMATIVO', porque: 'Va dirigido a otra persona; estás en copia' };
        return { ...base, estado: 'RESPONDER', urgente: !!(urge || vencePronto), porque: vencido ? 'El plazo ya pasó' : vencePronto ? (plazo === hoy ? 'Vence hoy' : 'Vence mañana') : urge ? 'Urgente' : paraMi ? 'Te lo piden a ti' : 'Estás en copia' };
    }
    function sumaDia(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
    /* Matriz de Eisenhower llevada a una lista: importante × urgente = 4 grupos, cada uno con su tiempo de revisión en días hábiles desde el último correo.
       Importante es lo que cuesta plata, plazo legal o deja al centro sin insumos; urgente es lo que vence hoy o mañana o lo dice el correo. */
    const PRIORIDADES = [
        { n: 1, id: 'ahora', t: 'Ahora', x: 'Urgente e importante: hoy mismo', dias: 0 }, { n: 2, id: 'fecha', t: 'Con fecha', x: 'Importante: dale un día, máximo 2 hábiles', dias: 2 },
        { n: 3, id: 'rapido', t: 'Respuesta rápida', x: 'Urgente pero simple: contesta o deriva en 1 día hábil', dias: 1 }, { n: 4, id: 'espera', t: 'Puede esperar', x: 'Sin apuro: hasta 5 días hábiles', dias: 5 }
    ];
    const IMPORTA = new Set(['multa', 'atraso', 'conforme', 'oferta']);
    const masHabiles = (iso, n) => { let d = iso; for (let k = 0; n > 0 && k < 60; k++) { d = sumaDia(d, 1); if (habilesDesde(sumaDia(d, -1), d)) n--; } return d; };
    /** Agrega: prioridad (1 a 4), manual, revisar (AAAA-MM-DD), atrasado, y respondieron (llegó respuesta a algo que esperabas y aún no la abres). */
    function conPrioridad(c, ahora, marca, op) {
        const hoy = dia(ahora || new Date().toISOString()), m = marca || {}, manual = Number(m.prioridad) >= 1 && Number(m.prioridad) <= 4 ? Number(m.prioridad) : 0;
        const urge = c.urgente || c.vencido, imp = IMPORTA.has(c.tema.id), n = manual || (imp && urge ? 1 : imp ? 2 : urge ? 3 : 4), sumar = (op && op.sumar) || masHabiles;
        let revisar = ''; if (c.estado === 'RESPONDER') { const base = manual && /^\d{4}-\d{2}-\d{2}$/.test(m.desde || '') && m.desde > dia(c.ultimo.fecha) ? m.desde : dia(c.ultimo.fecha) || hoy; revisar = sumar(base, PRIORIDADES[n - 1].dias); if (c.plazo && c.plazo < revisar) revisar = c.plazo; if (m.revisar && /^\d{4}-\d{2}-\d{2}$/.test(m.revisar)) revisar = m.revisar; }
        const ms = c.mensajes, i = ms.length - 1, ult = ms[i], previo = ult && ult.dir !== 'ENVIADO' ? [...ms.slice(0, i)].reverse().find(x => x.dir === 'ENVIADO') : null, entre = previo ? ms.slice(ms.indexOf(previo) + 1) : [];
        const esperaba = !!(previo && pedidoDe(previo.texto)) || (m.estado === 'ESPERANDO' && !!m.hastaMsg && ult && ult.id !== m.hastaMsg), reciente = ult && dia(ult.fecha) >= sumaDia(hoy, -7);
        const respondieron = !!(ult && ult.dir !== 'ENVIADO' && esperaba && reciente && m.visto !== ult.id && !(m.hastaMsg === ult.id && m.estado === 'RESUELTO') && (entre.length || m.estado === 'ESPERANDO'));
        return { ...c, prioridad: n, manual: !!manual, revisar, atrasado: !!(revisar && revisar < hoy), paraHoy: !!(revisar && revisar <= hoy), respondieron };
    }
    /** Lo que debe sonar en la campana, sin repetir un hilo en dos grupos. */
    function avisosDe(casos) {
        const respondieron = casos.filter(c => c.respondieron), ya = new Set(respondieron.map(c => c.hilo)), responder = casos.filter(c => c.estado === 'RESPONDER' && !ya.has(c.hilo) && (c.prioridad === 1 || c.paraHoy)), insistir = casos.filter(c => c.estado === 'ESPERANDO' && c.insistir);
        return { responder: ordenar(responder), respondieron, insistir, total: responder.length + respondieron.length + insistir.length };
    }
    /** Primero lo urgente, luego por plazo y luego lo que lleva más tiempo esperando. */
    const ordenar = (l) => l.slice().sort((a, b) => ((a.prioridad || 9) - (b.prioridad || 9)) || (b.urgente - a.urgente) || (!!b.insistir - !!a.insistir) || String(a.revisar || a.plazo || '9999').localeCompare(String(b.revisar || b.plazo || '9999')) || (a.estado === 'RESPONDER' ? String(a.ultimo.fecha).localeCompare(String(b.ultimo.fecha)) : String(b.ultimo.fecha).localeCompare(String(a.ultimo.fecha))));
    /** Búsqueda sin acentos: todas las palabras deben aparecer en el asunto, las personas, el texto, los adjuntos o las órdenes. */
    function coincide(c, q) { const p = norm(q).split(' ').filter(Boolean); if (!p.length) return true; const t = norm([c.asunto, c.tema.txt, c.ocs.join(' '), ...c.mensajes.flatMap(m => [m.de, m.para, m.cc, m.texto, (m.adjuntos || []).join(' ')])].join(' ')); return p.every(x => t.includes(x)); }

    const AVISOS = [
        ['ENTREGA_FALLIDA', 'No pudieron entregar', 'alto', /(chofer|transportista|despach|entrega).{0,120}(cerrado|no (hay|habia) nadie|no (se )?pudo|rechaz)|(cerrado|no (hay|habia) nadie).{0,80}(despach|entreg)/],
        ['SIN_STOCK', 'Sin stock o quiebre', 'alto', /sin stock|quiebre|no (contamos|disponemos|tenemos) (con )?(stock|disponib)|agotad|descontinuad/],
        ['ATRASO', 'Avisan un atraso', 'alto', /\b(atraso|retraso|retrasad|atrasad|demora|reprogram|nueva fecha de (entrega|despacho)|tardan? \d+ dias|no alcanz)/],
        ['CAMBIO', 'Proponen un cambio', 'medio', /reemplaz|sustitu|cambio de (marca|producto|formato|codigo)|producto (similar|alternativo|equivalente)/],
        ['RECHAZO', 'Orden rechazada o cancelada', 'alto', /(orden|oc)\b.{0,60}(rechazad|cancelad|anulad)|solicita(mos)? (la )?(cancelacion|anulacion)/],
        ['DESPACHADA', 'Despachada', 'bien', /(fue|ha sido|esta|va|sera) (despachad|enviad)a?|en (camino|ruta|transito)|numero de (seguimiento|orden de transporte)|n(°|º|ro)? de seguimiento|despachad[ao] (a traves|por|via)/],
        ['EN_GESTION', 'En preparación', 'medio', /en gestion para ser despachad|en preparacion|en proceso de despacho|sera despachad/],
        ['MULTA', 'Trámite de multa', 'medio', /\bmultas?\b|descargos/]
    ];
    /** Lo que han avisado por correo sobre una orden: el último aviso de cada tipo, con la frase original. Un correo propio o una pregunta no son avisos. */
    function novedades(eventos) {
        const out = new Map();
        (eventos || []).slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).forEach(e => {
            if (e.dir === 'ENVIADO') return;
            frases([e.asunto && /^(re|rv|fwd?)\s*:/i.test(e.asunto) ? '' : e.asunto, e.texto || e.resumen].filter(Boolean).join('\n\n')).forEach(f => {
                const n = norm(f); if (/\b(si|existe) (existe )?algun|ya fueron despachad|\bno (hay|existe|presenta) (atraso|retraso|demora)/.test(n)) return;
                const a = AVISOS.find(x => x[3].test(n)); if (!a || out.has(a[0]) || (/\?/.test(f) && a[0] !== 'ENTREGA_FALLIDA')) return;
                out.set(a[0], { tipo: a[0], titulo: a[1], nivel: a[2], frase: f.length > 240 ? f.slice(0, 237).replace(/\s\S*$/, '') + '…' : f, fecha: e.fecha, de: nombreDe(e.de), hilo: e.hilo || '', id: e.id });
            });
        });
        const l = [...out.values()], des = out.get('DESPACHADA');
        return l.map(x => ({ ...x, superada: !!(des && x.fecha < des.fecha && ['ATRASO', 'SIN_STOCK', 'EN_GESTION'].includes(x.tipo)) })).filter(x => !x.superada || x.tipo !== 'EN_GESTION').sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    }
    /* ---- Fechas que se mueven por correo (4.408) ----
       Un proveedor pide más tiempo («tardan 15 días hábiles, ¿pueden esperar?») y alguien del equipo lo acepta o no. Reglas escritas: cada resultado lleva la frase y el correo de respaldo. */
    const RE_ENTREGA = /entreg|despach|llega|arrib|tarda|demora|fabricacion|esper(ar|en)|prorrog|nuev[ao] (fecha|plazo)|reprogram|disponible|(?:ampli|exten)(?:ar|acion|der|sion)\b.{0,25}\bplazo/;
    /** Fecha de entrega que dice una frase (AAAA-MM-DD) o ''. Cuenta desde el día del correo. Nunca devuelve una fecha pasada: «entregados el 30 de noviembre» no es un anuncio. */
    function fechaAnunciada(frase, fechaCorreo, habiles) {
        const n = norm(frase), base = dia(fechaCorreo); if (!base || !RE_ENTREGA.test(n) || (/plazo (maximo )?(de|para) (la )?(entrega|despacho|aceptacion)/.test(n) && !/ampli|exten|prorrog|reprogram|nuev[ao]/.test(n)) || /terminos de referencia|\btdr\b|horario|garantia|validez|vigencia|cotizacion/.test(n) || (/\b(pago|factura(cion)?)\b/.test(n) && !/entreg|despach|llega|tarda/.test(n))) return '';
        const paso = /\b(?:entregad|despachad|enviad|recibid|llegad)[oa]s?\b|\b(?:llego|llegaron|(?:entregamos|despachamos)(?! en )|se despacho|se entrego)\b/.test(n) && !/\b(?:sera|seran|siendo|estaria|estara|estarian|quedara) |\bmanana\b/.test(n);   /* cuenta algo que ya ocurrió */
        const tope = sumaDia(base, 150), vale = (f) => f >= base && f <= tope && !isNaN(new Date(f + 'T12:00:00Z')) && new Date(f + 'T12:00:00Z').toISOString().slice(0, 10) === f ? f : '', anio = Number(base.slice(0, 4)), arma = (a, m, d) => { m = Number(m); d = Number(d); if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return ''; let y = a ? Number(a) : anio; if (y < 100) y += 2000; const x = (z) => `${z}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return !a && x(y) < base && Number(base.slice(5, 7)) - m > 6 ? x(y + 1) : x(y); };
        let m = new RegExp('\\b(\\d{1,2}) de (' + MESES.join('|') + ')(?: (?:de|del) (\\d{4}))?').exec(n); if (m) return vale(arma(m[3], MESES.indexOf(m[2]) + 1, m[1]));
        const limpio = n.replace(/\d{4,}[\d-]*-[a-z]{2}\d{2}/g, ' '); m = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b(?![/-]?\d)(?! ?(?:dias?|horas?|hrs?)\b)/.exec(limpio) || /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b(?!\.\d)/.exec(limpio); if (m) return vale(arma(m[3], m[2], m[1]));
        if (paso) return '';
        m = /(?<!hace )(?<!hace unos )\b(\d{1,2})(?:\s*\([a-z]+\))?(?:\s?\)?\s?(?:a|o|y|-)\s?(\d{1,2})(?:\s*\([a-z]+\))?)?\)? dias?( habiles| corridos)?/.exec(n); if (m) { const d = Number(m[2] || m[1]); return d >= 1 && d <= 90 ? vale(/habiles/.test(m[3] || '') && habiles ? habiles(base, d) : sumaDia(base, d)) : ''; }
        m = /\b(?:el|este|proximo|dia) (?:dia )?(lunes|martes|miercoles|jueves|viernes)\b/.exec(n); if (m) { const q = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes'].indexOf(m[1]) + 1, h = new Date(base + 'T12:00:00Z').getUTCDay(); return sumaDia(base, ((q - h + 7) % 7) || 7); }
        return /(entreg|despach|llega)[^.]{0,40}(?<!la )\bmanana\b|(?<!la )\bmanana\b[^.]{0,30}(entreg|despach|llega)/.test(n) ? sumaDia(base, 1) : '';
    }
    /* Respuesta del equipo a un pedido de más tiempo. Ante la duda no se da por aceptado: un «no», un «siempre que» o una frase que no habla del plazo no cambian la fecha. */
    const RE_SI = /\bse (?:podria|puede|podra) (?:aceptar|esperar|recibir)|\bpodemos (?:esperar|recibir)|\b(?:se acepta|aceptamos|se autoriza|autorizamos|autorizad[oa]|se aprueba|aprobamos|aprobad[oa]|se otorga|otorgamos|se concede|concedemos)\b.{0,60}(?:plazo|fecha|prorroga|entrega|despacho|extension|ampliacion)|(?:plazo|fecha|prorroga|extension).{0,40}\b(?:aceptad|autorizad|aprobad)[oa]\b|\b(?:no hay|sin) (?:problema|inconveniente)s?.{0,60}(?:plazo|fecha|esper|entreg|despach|recib)|\bde acuerdo con (?:la|el) (?:nueva|nuevo|fecha|plazo)|\bpueden? (?:entregar|despachar) (?:el|en esa|ese)|\besperamos (?:la entrega|el despacho|hasta)\b/;
    const RE_NO = /\b(?:no|tampoco|nunca|imposible|rechaza\w*)\b(?! hay (?:problema|inconveniente))[^.]{0,45}(?:acept|acuerdo|autoriz|aprob|posible|esper|recib|conced|exten|ampli|otorg)|\bimposible\b|\brechaza|\bdenegad|\bno ha lugar\b/;
    const RE_DEPENDE = /\b(?:siempre que|siempre y cuando|solo si|sujeto a|previa|en caso de que|lo consultare|debo consultar|hay que ver si|lo (?:estamos revisando|veremos|consultaremos)|si se (?:aprueba|acepta|autoriza|otorga)|(?:aun|todavia) no (?:podemos|se puede) confirmar)\b/;
    /** Puro. ¿Pidieron más tiempo y qué se respondió? Devuelve { aceptada, pendiente }: la última prórroga aceptada y el último pedido sin respuesta (o rechazado), cada uno con sus respaldos.
        Lo que va después de «[[REENVIADO]]» lo escribió otra persona: así un reenvío interno no se confunde con la respuesta. */
    function prorrogaDe(eventos, habiles) {
        const partes = []; (eventos || []).filter(e => e && e.fecha && e.clase !== 'oc_enviada').slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).forEach(e => {
            const t = String(e.texto || e.resumen || '').split('[[REENVIADO]]'), interno = e.dir === 'ENVIADO' || /@cormumel\.cl/i.test(e.de || '');
            t.forEach((x, i) => frases(x).forEach(f => partes.push({ interno: i === 0 && interno, frase: f, fecha: e.fecha, hilo: e.hilo || '', de: i === 0 ? nombreDe(e.de) : 'Proveedor', n: norm(f) })));
        });
        const resp = partes.filter(p => p.interno && !/\?/.test(p.frase)), corta = (p) => ({ frase: p.frase.length > 240 ? p.frase.slice(0, 237).replace(/\s\S*$/, '') + '…' : p.frase, fecha: dia(p.fecha), de: p.de, hilo: p.hilo }); let aceptada = null, pendiente = null;
        partes.filter(p => !p.interno).forEach(p => {
            const nueva = fechaAnunciada(p.frase, p.fecha, habiles); if (!nueva) return; const r = resp.filter(x => String(x.fecha) >= String(p.fecha) && (!x.hilo || !p.hilo || x.hilo === p.hilo) && !RE_DEPENDE.test(x.n) && (RE_NO.test(x.n) || RE_SI.test(x.n))).pop();   /* manda la última respuesta de esa conversación */
            if (r && !RE_NO.test(r.n)) { const dicha = fechaAnunciada(r.frase, r.fecha, habiles); aceptada = { fecha: dicha || nueva, otra: dicha && dicha !== nueva ? nueva : '', pedido: corta(p), respuesta: corta(r) }; pendiente = null; }
            else if (r) { aceptada = aceptada && aceptada.respuesta.fecha < corta(r).fecha && aceptada.pedido.frase === corta(p).frase ? null : aceptada; pendiente = { fecha: nueva, pedido: corta(p), respuesta: corta(r), rechazada: true }; }
            else if (!aceptada || nueva !== aceptada.fecha) pendiente = { fecha: nueva, pedido: corta(p), respuesta: null, rechazada: false };
        });
        return { aceptada, pendiente };
    }
    const api = { fechaAnunciada, prorrogaDe, PRIORIDADES, avisosDe, pedidoDe, plazoDe, temaDe, analizarHilo, ordenar, novedades, claves, coincide, frases, dia, sumaDia, nombreDe };
    window.SAR_CorreoLectura = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
