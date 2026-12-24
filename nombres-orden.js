/* ==========================================================================
   NOMBRES SEGÚN LA ORDEN DE COMPRA (v21.382, decisión 4.421)
   Lista de SOLO LECTURA para revisar qué fichas del inventario tienen un nombre
   distinto al de la orden de compra más reciente. No escribe en Firestore,
   no cambia nombres, no une fichas y no mueve stock.
   Reutiliza partes(), comparar(), clave() e indice() de nombres-parecidos.js
   y esOCGenerica() de oc-lector.js sin duplicarlos.
   ========================================================================== */
(function (window) {
  'use strict';

  const getNP = () => {
    if (window.SAR_NombresParecidos) return window.SAR_NombresParecidos;
    if (typeof require === 'function') { try { return require('./nombres-parecidos.js'); } catch (e) { /* noop */ } }
    return null;
  };
  const getLector = () => {
    if (window.SAR_Lector) return window.SAR_Lector;
    if (typeof require === 'function') { try { return require('./oc-lector.js'); } catch (e) { /* noop */ } }
    return null;
  };

  const clave = (s) => {
    const NP = getNP();
    if (NP && NP.clave) return NP.clave(s);
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  };
  const normBodega = (b) => clave(b);
  const limpiarCod = (c) => {
    const d = String(c == null ? '' : c).replace(/\D/g, '');
    return d.length >= 5 ? d : '';
  };
  const dif1 = (a, b) => {
    if (a === b) return true;
    if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
    return x - i <= 1 && y - i <= 1;
  };
  const mismoSet = (A, B) => A.length === B.length && A.every(x => B.includes(x));

  /** Palabras que pertenecen a rasgos explícitos y se evalúan aparte para detectar contradicciones C (NO_TOCAR). */
  const PALABRAS_RASGO = new Set([
    'sin', 'aguja', 'adulto', 'adulta', 'pediatrico', 'pediatrica', 'infantil', 'nino', 'neonatal',
    'hoja', 'doble', 'simple', 'nitrilo', 'latex', 'vinilo', 'silicona', 'esteril', 'no'
  ]);

  /** Puro: determina si una orden de Seguimiento_OC está anulada o cancelada (no cuenta). */
  function esOrdenAnulada(oc) {
    if (!oc || typeof oc !== 'object') return true;
    if (oc.anulada || oc.eliminada || oc.cancelada) return true;
    const est = clave(oc.estado || oc.status || oc.estadoMP || '');
    if (/^(?:anulad[ao]|cancelad[ao]|eliminad[ao])$/.test(est)) return true;
    if (oc.mp && (Number(oc.mp.codigoEstado) === 9 || /cancelad/.test(clave(oc.mp.estado || '')))) return true;
    return false;
  }

  /** Puro: determina si una OC tiene descripción genérica (reutiliza SAR_Lector.esOCGenerica). */
  function esGenerica(oc) {
    const L = getLector();
    if (L && typeof L.esOCGenerica === 'function') return L.esOCGenerica(oc);
    const ls = Array.isArray(oc && oc.lineas) ? oc.lineas : [];
    if (ls.length !== 1) return false;
    if (Number(ls[0].cantidad) !== 1) return false;
    const d = clave(ls[0].descripcion || '');
    return /terminos\s+de\s+referencia|cotizacion|segun\s+(?:anexo|detalle|nomina|listado)|productos\s+senalados|nomina\s+adjunta|listado\s+adjunto/.test(d);
  }

  /** Puro: fecha comparable ISO AAAA-MM-DD a partir de oc.emitida. */
  function fechaEmitida(oc) {
    const raw = String((oc && oc.emitida) || '').trim();
    const mIso = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
    if (mIso) return mIso[1];
    const mCL = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw);
    if (mCL) return `${mCL[3]}-${mCL[2].padStart(2, '0')}-${mCL[1].padStart(2, '0')}`;
    return '';
  }

  /** Puro: extrae rasgos clínicos/operativos que distinguen productos apoyándose en SAR_NombresParecidos.partes(). */
  function rasgos(nombre) {
    const NP = getNP();
    const p = NP ? NP.partes(nombre) : { med: new Set(), env: new Set(), marca: new Set(), que: [] };
    const raw = ' ' + clave(nombre) + ' ';
    const t = ' ' + clave(nombre).replace(/[«»"'´`°ª(),;:/.-]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';

    let aguja = '';
    if (/\b(?:sin|s\s*\/)\s*agujas?\b/.test(raw)) aguja = 'sin aguja';
    else if (/\b(?:con|c\s*\/)\s*agujas?\b/.test(raw)) aguja = 'con aguja';

    let etapa = '';
    if (/\bpediatric[oa]s?\b|\binfantil(?:es)?\b|\bninos?\b/.test(t)) etapa = 'pediátrico';
    else if (/\bneonatal(?:es)?\b|\brecien\s+nacido\b/.test(t)) etapa = 'neonatal';
    else if (/\badult[oa]s?\b/.test(t)) etapa = 'adulto';

    let hoja = '';
    if (/\bdoble\s+hoja\b|\bhoja\s+doble\b|\b2\s+hojas?\b/.test(t)) hoja = 'doble hoja';
    else if (/\bhoja\s+simple\b|\bsimple\s+hoja\b|\b1\s+hoja\b|\buna\s+hoja\b/.test(t)) hoja = '1 hoja';

    let material = '';
    if (/\bnitrilo\b/.test(t)) material = 'nitrilo';
    else if (/\blatex\b/.test(t)) material = 'látex';
    else if (/\bvinilo\b/.test(t)) material = 'vinilo';
    else if (/\bsilicona\b/.test(t)) material = 'silicona';

    let esteril = '';
    if (/\bno\s+esteril(?:es)?\b/.test(t)) esteril = 'no estéril';
    else if (/\besteril(?:es)?\b/.test(t)) esteril = 'estéril';

    const tallas = [...p.med].filter(m => /^talla\s/.test(m)).sort();
    const medidas = [...p.med].filter(m => {
      if (/^talla\s/.test(m)) return false;
      if (hoja === '1 hoja' && m === '1') return false;
      if (hoja === 'doble hoja' && m === '2') return false;
      return true;
    }).sort();

    const nucleo = p.que.filter(w => !PALABRAS_RASGO.has(w));
    return { nombre: String(nombre || '').trim(), clave: clave(nombre), p, nucleo, tallas, medidas, aguja, etapa, hoja, material, esteril, marcas: [...p.marca].sort() };
  }

  /** Puro: verifica si dos rasgos tienen contradicción en talla, medida, material, tipo, aguja, hoja, estéril o marca. */
  function detectarContradicciones(A, B) {
    const out = [];
    if (A.tallas.length && B.tallas.length && !mismoSet(A.tallas, B.tallas)) out.push(`talla (${A.tallas.join(', ')} vs ${B.tallas.join(', ')})`);
    if (A.medidas.length && B.medidas.length && !mismoSet(A.medidas, B.medidas)) out.push(`medida (${A.medidas.join(', ')} vs ${B.medidas.join(', ')})`);
    if (A.material && B.material && A.material !== B.material) out.push(`material (${A.material} vs ${B.material})`);
    if (A.etapa && B.etapa && A.etapa !== B.etapa) out.push(`tipo (${A.etapa} vs ${B.etapa})`);
    if (A.aguja && B.aguja && A.aguja !== B.aguja) out.push(`aguja (${A.aguja} vs ${B.aguja})`);
    if (A.hoja && B.hoja && A.hoja !== B.hoja) out.push(`hoja (${A.hoja} vs ${B.hoja})`);
    if (A.esteril && B.esteril && A.esteril !== B.esteril) out.push(`esterilidad (${A.esteril} vs ${B.esteril})`);
    else if (A.esteril === 'estéril' && !B.esteril) out.push('esterilidad (la ficha dice estéril y la orden no)');
    else if (A.esteril === 'no estéril' && B.esteril === 'estéril') out.push('esterilidad (no estéril vs estéril)');
    if (A.marcas.length && B.marcas.length && !mismoSet(A.marcas, B.marcas)) out.push(`marca (${A.marcas.join(', ')} vs ${B.marcas.join(', ')})`);
    return out;
  }

  /** Puro: verifica si dos líneas de órdenes nombran el mismo producto (para agrupar catálogo de órdenes). */
  function sonMismoProductoOrden(rA, codA, rB, codB) {
    if (rA.clave === rB.clave) return true;
    if (detectarContradicciones(rA, rB).length) return false;
    // Ninguno puede aportar un rasgo ausente en el otro que cambie el producto (ej. 1 hoja vs sin hoja, talla S vs sin talla)
    if (rA.tallas.length !== rB.tallas.length || rA.medidas.length !== rB.medidas.length) return false;
    if (rA.aguja !== rB.aguja || rA.etapa !== rB.etapa || rA.hoja !== rB.hoja || rA.material !== rB.material || rA.esteril !== rB.esteril) return false;

    const NP = getNP();
    const cmp = NP ? NP.comparar(rA.p, rB.p) : null;
    if (cmp && cmp.nivel === 'mismo') return true;

    // Mismo codigoMP SOLO si además el nombre es compatible (el codigoMP puede ser compartido entre productos distintos)
    if (codA && codB && codA === codB) {
      if (cmp && (cmp.nivel === 'mismo' || cmp.nivel === 'probable')) return true;
      const comun = rA.nucleo.filter(x => rB.nucleo.some(y => dif1(x, y))).length;
      const minN = Math.min(rA.nucleo.length, rB.nucleo.length);
      if (minN > 0 && comun / minN >= 0.5) return true;
    }
    return false;
  }

  /**
   * Puro: construye el catálogo canónico de productos desde Seguimiento_OC.
   * Excluye órdenes anuladas y genéricas; agrupa órdenes del mismo producto y toma el nombre de la más reciente (`emitida`).
   */
  function construirCatalogoOrdenes(ordenes) {
    const menciones = [];
    (ordenes || []).forEach(oc => {
      if (esOrdenAnulada(oc) || esGenerica(oc)) return;
      const fecha = fechaEmitida(oc);
      const numeroOC = String(oc.numeroOC || oc.id || '').trim();
      (Array.isArray(oc.lineas) ? oc.lineas : []).forEach(l => {
        const desc = String((l && l.descripcion) || '').replace(/\s+/g, ' ').trim();
        if (!desc || desc.length < 3) return;
        const r = rasgos(desc);
        if (!r.p.que.length) return;
        menciones.push({
          nombre: desc,
          codigoMP: limpiarCod(l.codigoMP || l.codigo || l.id),
          numeroOC,
          fecha,
          rasgos: r
        });
      });
    });

    // Ordenar de más reciente a más antigua para que la cabeza de cada grupo sea la orden más reciente
    menciones.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')) || String(b.numeroOC || '').localeCompare(String(a.numeroOC || '')));

    const grupos = [];
    menciones.forEach(m => {
      let hit = null;
      for (let i = 0; i < grupos.length; i++) {
        const g = grupos[i];
        if (g.menciones.some(x => sonMismoProductoOrden(x.rasgos, x.codigoMP, m.rasgos, m.codigoMP))) {
          hit = g;
          break;
        }
      }
      if (!hit) {
        grupos.push({ menciones: [m] });
      } else {
        hit.menciones.push(m);
      }
    });

    return grupos.map((g, idx) => {
      const principal = g.menciones[0];
      const vistos = new Set([principal.rasgos.clave]);
      const anteriores = [];
      const codigos = new Set();
      g.menciones.forEach(x => {
        if (x.codigoMP) codigos.add(x.codigoMP);
        if (!vistos.has(x.rasgos.clave)) {
          vistos.add(x.rasgos.clave);
          anteriores.push({ nombre: x.nombre, numeroOC: x.numeroOC, fecha: x.fecha });
        }
      });
      return {
        id: 'po-' + (idx + 1),
        nombre: principal.nombre,
        numeroOC: principal.numeroOC,
        fecha: principal.fecha,
        codigoMP: principal.codigoMP || [...codigos][0] || '',
        codigos: [...codigos],
        rasgos: principal.rasgos,
        anteriores,
        todasClaves: [...vistos],
        totalOrdenes: new Set(g.menciones.map(x => x.numeroOC).filter(Boolean)).size
      };
    });
  }

  /** Puro: evalúa relación entre una ficha y un producto de orden. Devuelve null si no guardan relación. */
  function evaluarFichaContraProducto(fR, fCod, prod) {
    const oR = prod.rasgos;
    const NP = getNP();
    const cmp = NP ? NP.comparar(fR.p, oR.p) : null;

    // 1) Coincidencia de núcleo semántico (palabras del producto que no son rasgos)
    const fNuc = fR.nucleo.length ? fR.nucleo : fR.p.que;
    const oNuc = oR.nucleo.length ? oR.nucleo : oR.p.que;
    if (!fNuc.length || !oNuc.length) return null;

    const comunNuc = fNuc.filter(x => oNuc.some(y => dif1(x, y)));
    const extraEnFicha = fNuc.filter(x => !oNuc.some(y => dif1(x, y)));
    const cobFicha = comunNuc.length / fNuc.length;
    const marcaComun = fR.marcas.some(m => oR.marcas.includes(m));
    const codIgual = !!(fCod && prod.codigos.includes(fCod));

    // ¿Hablan del mismo producto base?
    let relacionado = false;
    if (fR.clave === oR.clave) {
      relacionado = true;
    } else if (cmp) {
      relacionado = true;
    } else if (comunNuc.length >= 2 && cobFicha >= 0.6) {
      relacionado = true;
    } else if (comunNuc.length >= 1 && cobFicha >= 0.6) {
      // Un solo término núcleo (ej. "INTERFOLIADA ELITE", "GUANTE NITRILO", "GUANTE LATEX TALLA S")
      const apoya = marcaComun || codIgual || !!(fR.material && oR.material) || !!(fR.tallas.length && oR.tallas.length) || !!(fR.medidas.length && oR.medidas.length) || !!(fR.etapa && oR.etapa) || !!(fR.aguja && oR.aguja) || (fNuc.length === 1 && comunNuc[0].length >= 5);
      if (apoya) relacionado = true;
    }
    if (!relacionado) return null;

    // 2) Contradicciones (C: NO_TOCAR)
    const contradicciones = detectarContradicciones(fR, oR);
    if (contradicciones.length) {
      return { tipo: 'CONTRADICCION', prod, contradicciones, comun: comunNuc.length, cobFicha };
    }

    // 3) Datos que distinguen y faltan en la ficha (B: PREGUNTAR)
    const faltantes = [];
    if (!fR.tallas.length && oR.tallas.length) faltantes.push('talla');
    if (!fR.medidas.length && oR.medidas.length) faltantes.push('medida');
    if (!fR.hoja && oR.hoja) faltantes.push('hoja');
    if (!fR.aguja && oR.aguja) faltantes.push('aguja');
    if (!fR.etapa && oR.etapa) faltantes.push('tipo');
    if (!fR.material && oR.material) faltantes.push('material');
    if (!fR.esteril && oR.esteril) faltantes.push('esterilidad');

    // Si la ficha tiene marca o detalle extra que no figura en el nombre de la orden, no puede ser SEGURO
    const faltaEnOrden = [];
    if (fR.marcas.length && !oR.marcas.length) faltaEnOrden.push('marca');
    if (extraEnFicha.length) faltaEnOrden.push('detalle');

    if (faltantes.length || faltaEnOrden.length) {
      return { tipo: 'PREGUNTAR', prod, faltantes, faltaEnOrden, comun: comunNuc.length, cobFicha, codIgual };
    }

    return { tipo: 'SEGURO', prod, faltantes: [], faltaEnOrden: [], comun: comunNuc.length, cobFicha, codIgual, exacto: fR.clave === oR.clave };
  }

  function listarPalabras(arr) {
    const u = [...new Set((arr || []).filter(Boolean))];
    if (!u.length) return '';
    if (u.length === 1) return u[0];
    return `${u.slice(0, -1).join(', ')} y ${u[u.length - 1]}`;
  }

  /** Puro: decide si una pareja ficha ↔ producto fue marcada DISTINTO en nombre-relacion. */
  function marcadaDistinta(fichaNombre, prod, relIdx) {
    if (!relIdx || !relIdx.de) return false;
    if (relIdx.de(fichaNombre, prod.nombre) === 'DISTINTO') return true;
    return (prod.anteriores || []).some(a => relIdx.de(fichaNombre, a.nombre) === 'DISTINTO');
  }

  /** Puro: clasifica una ficha individual contra el catálogo de órdenes. */
  function clasificarFicha(ficha, catalogo, relIdx) {
    const nombreActual = String((ficha && (ficha.name || ficha.nombre)) || '').trim();
    const fCod = limpiarCod(ficha && (ficha.codigoMP || ficha.codigo));
    const fR = rasgos(nombreActual);
    if (!nombreActual || !fR.p.que.length) {
      return { categoria: 'SIN_ORDEN', prod: null, motivo: 'Sin coincidencia en órdenes', yaIgual: false, opciones: [] };
    }

    const compatibles = [], contradictorios = [];
    (catalogo || []).forEach(prod => {
      if (marcadaDistinta(nombreActual, prod, relIdx)) return;
      const ev = evaluarFichaContraProducto(fR, fCod, prod);
      if (!ev) return;
      if (ev.tipo === 'CONTRADICCION') contradictorios.push(ev);
      else compatibles.push(ev);
    });

    if (compatibles.length === 1) {
      const c = compatibles[0];
      if (c.tipo === 'SEGURO') {
        const yaIgual = fR.clave === c.prod.rasgos.clave;
        return {
          categoria: 'SEGURO',
          prod: c.prod,
          yaIgual,
          motivo: yaIgual ? 'Ya coincide con la orden más reciente' : (c.codIgual ? 'Mismo código y nombre compatible' : 'Calza con una sola orden sin contradicciones'),
          opciones: [c.prod]
        };
      }
      const motivo = c.faltantes.length
        ? `Falta indicar ${listarPalabras(c.faltantes)}`
        : 'La ficha trae un detalle que no aparece en la orden';
      return { categoria: 'PREGUNTAR', prod: c.prod, yaIgual: false, motivo, faltantes: c.faltantes, opciones: [c.prod] };
    }

    if (compatibles.length > 1) {
      // Si la ficha YA coincide exactamente con una orden (y solo con una), es la misma ficha que esa orden
      const exactos = compatibles.filter(c => c.exacto);
      if (exactos.length === 1) {
        return { categoria: 'SEGURO', prod: exactos[0].prod, yaIgual: true, motivo: 'Ya coincide con la orden más reciente', opciones: [exactos[0].prod] };
      }
      // Recopilar qué distingue a las opciones (talla, hoja, medida, material, tipo, aguja)
      const difs = new Set();
      compatibles.forEach(c => (c.faltantes || []).forEach(x => difs.add(x)));
      const ordenados = compatibles.slice().sort((a, b) => (b.comun - a.comun) || String(b.prod.fecha || '').localeCompare(String(a.prod.fecha || '')));
      const prods = ordenados.map(c => c.prod);
      const faltaTxt = difs.size ? ` (falta ${listarPalabras([...difs])})` : '';
      return {
        categoria: 'PREGUNTAR',
        prod: prods[0],
        yaIgual: false,
        motivo: `Calza con ${prods.length} productos de órdenes${faltaTxt}`,
        faltantes: [...difs],
        opciones: prods
      };
    }

    if (contradictorios.length > 0) {
      contradictorios.sort((a, b) => (b.comun - a.comun) || (a.contradicciones.length - b.contradicciones.length) || String(b.prod.fecha || '').localeCompare(String(a.prod.fecha || '')));
      const top = contradictorios[0];
      return {
        categoria: 'NO_TOCAR',
        prod: top.prod,
        yaIgual: false,
        motivo: `Cambia ${listarPalabras(top.contradicciones)}`,
        contradicciones: top.contradicciones,
        opciones: [top.prod]
      };
    }

    return { categoria: 'SIN_ORDEN', prod: null, yaIgual: false, motivo: 'Ninguna orden lo nombra', opciones: [] };
  }

  /**
   * Puro: analiza todo el inventario (excluyendo FUSIONADO) contra Seguimiento_OC y nombre-relacion.
   * Devuelve { filas, seguros, preguntar, noTocar, yaIguales, sinOrden, catalogo, resumen }.
   */
  function analizar(fichas, ordenes, relaciones) {
    const NP = getNP();
    const relIdx = NP && NP.indice ? NP.indice(relaciones || []) : { de: () => '' };
    const catalogo = construirCatalogoOrdenes(ordenes || []);

    const activas = (fichas || []).filter(f => {
      if (!f) return false;
      if (f.fusionadoEn || f.estado === 'FUSIONADO' || f.status === 'FUSIONADO') return false;
      return !!String(f.name || f.nombre || '').trim();
    });

    // Índice de fichas existentes por bodega + clave de nombre para detectar doble ficha en la misma bodega
    const porBodegaYNombre = new Map();
    activas.forEach((f, idx) => {
      const id = String(f.id || ('f-' + idx));
      const nom = String(f.name || f.nombre || '').trim();
      const bod = normBodega(f.bodegaNombre || f.location || f.bodega || '');
      const k = `${bod}|${clave(nom)}`;
      if (!porBodegaYNombre.has(k)) porBodegaYNombre.set(k, []);
      porBodegaYNombre.get(k).push(id);
    });

    const resultados = activas.map((f, idx) => {
      const id = String(f.id || ('f-' + idx));
      const nombreActual = String(f.name || f.nombre || '').trim();
      const bodega = String(f.bodegaNombre || f.location || f.bodega || '').trim();
      const stockRaw = f.quantity != null ? f.quantity : (f.qty != null ? f.qty : null);
      const stock = (stockRaw === null || stockRaw === '' || !Number.isFinite(Number(stockRaw))) ? null : Number(stockRaw);
      const res = clasificarFicha(f, catalogo, relIdx);
      const prod = res.prod;
      return {
        id,
        categoria: res.categoria,
        yaIgual: !!res.yaIgual,
        nombreActual,
        codigoActual: limpiarCod(f.codigoMP || f.codigo),
        nombreOrden: prod ? prod.nombre : '',
        anteriores: prod ? prod.anteriores : [],
        numeroOC: prod ? prod.numeroOC : '',
        fechaOrden: prod ? prod.fecha : '',
        stock,
        bodega,
        motivo: res.motivo,
        opciones: res.opciones || [],
        dobleEnBodega: false,
        avisoDoble: ''
      };
    });

    // Detectar «Hay dos fichas: contar antes de juntar» cuando en la MISMA bodega ya existe otra ficha
    // con el nombre propuesto de la orden (o más de una ficha apunta al mismo nombre de orden en esa bodega).
    const destinoPorBodega = new Map();
    resultados.forEach(r => {
      if (!r.nombreOrden || (r.categoria !== 'SEGURO' && r.categoria !== 'PREGUNTAR')) return;
      const k = `${normBodega(r.bodega)}|${clave(r.nombreOrden)}`;
      if (!destinoPorBodega.has(k)) destinoPorBodega.set(k, new Set());
      destinoPorBodega.get(k).add(r.id);
    });
    resultados.forEach(r => {
      if (!r.nombreOrden || (r.categoria !== 'SEGURO' && r.categoria !== 'PREGUNTAR')) return;
      const k = `${normBodega(r.bodega)}|${clave(r.nombreOrden)}`;
      const yaExistentes = (porBodegaYNombre.get(k) || []).filter(id => id !== r.id);
      const otrosAlMismo = [...(destinoPorBodega.get(k) || [])].filter(id => id !== r.id);
      if (yaExistentes.length > 0 || otrosAlMismo.length > 0) {
        r.dobleEnBodega = true;
        r.avisoDoble = 'Hay dos fichas: contar antes de juntar';
      }
    });

    const ordenFilas = (a, b) => (b.dobleEnBodega - a.dobleEnBodega) || String(a.nombreActual).localeCompare(String(b.nombreActual), 'es');
    const seguros = resultados.filter(r => r.categoria === 'SEGURO' && !r.yaIgual).sort(ordenFilas);
    const yaIguales = resultados.filter(r => r.categoria === 'SEGURO' && r.yaIgual);
    const preguntar = resultados.filter(r => r.categoria === 'PREGUNTAR').sort(ordenFilas);
    const noTocar = resultados.filter(r => r.categoria === 'NO_TOCAR').sort(ordenFilas);
    const sinOrden = resultados.filter(r => r.categoria === 'SIN_ORDEN');
    const filas = [...seguros, ...preguntar, ...noTocar];

    return {
      filas,
      seguros,
      preguntar,
      noTocar,
      yaIguales,
      sinOrden,
      catalogo,
      resumen: {
        totalFichas: activas.length,
        seguros: seguros.length,
        preguntar: preguntar.length,
        noTocar: noTocar.length,
        yaIguales: yaIguales.length,
        sinOrden: sinOrden.length,
        doblesEnBodega: filas.filter(r => r.dobleEnBodega).length
      }
    };
  }

  const api = { esOrdenAnulada, esGenerica, rasgos, construirCatalogoOrdenes, clasificarFicha, analizar };
  window.SAR_NombresOrden = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
