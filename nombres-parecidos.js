/* ==========================================================================
   NOMBRES DISTINTOS DEL MISMO PRODUCTO (v21.377, decisión 4.416)
   Un producto puede entrar como «GUANTES … TALLA L PAR RM» y salir como «GUANTES … TALLA L PAR»: el stock queda en un nombre y
   la salida en otro, y el Visor avisa un quiebre que no existe. Aquí se comparan por partes (qué es, medida, envase, marca) y
   se PROPONE; la persona decide. Nunca se junta solo: un número distinto es otro producto (4x4 no es 10x10).
   La decisión queda en Contadores/nombre-rel-<huella> (tipo 'nombre-relacion'): MISMO suma el stock; DISTINTO no se vuelve a preguntar.
   No une fichas ni mueve stock: para eso está «Revisar productos parecidos».
   ========================================================================== */
(function (window) {
  'use strict';
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb, TIPO = 'nombre-relacion';
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const clave = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();   /* la misma de inicio-alertas.js */
  /* Palabras que no dicen qué producto es */
  const SOBRA = new Set('de del la el los las con para por en y a al un una rm caja bolsa paquete pack sobre set envase botella bidon unidad unidades uni cu und professional profesional pro despachar sar'.split(' '));
  const MARCAS = new Set('cranberry elite virutex impeke winkler igenix venotek nascare cegamed madegom health kit tremex quix cif arom killer maxipack aileda excell clorox reutter braun nipro terumo bd aallav3p scm 3m urgo hartmann colgate ansell'.split(' '));
  const SINONIMO = [[/\btoallitas?\s+(?:impregnadas?\s+)?(?:de|con|en)\s+alcohol\b/g, 'alcohol pad'], [/\btorundas?\b/g, 'torula'], [/\bc\/\s*/g, 'con '], [/\bs\/\s*(?=[a-z])/g, 'sin ']];
  const UNI = { cc: 'ml', ml: 'ml', gr: 'g', grs: 'g', g: 'g', mg: 'mg', kg: 'kg', l: 'l', lt: 'l', lts: 'l', litro: 'l', litros: 'l', m: 'm', mt: 'm', mts: 'm', metro: 'm', metros: 'm', cm: 'cm', mm: 'mm', fr: 'fr' };

  /** Puro: separa el nombre en medida, envase, marca y palabras que dicen qué es. */
  function partes(nombre) {
    let t = ' ' + clave(nombre).replace(/[«»"'´`°ª()]/g, ' ') + ' '; const med = new Set(), env = new Set(), marca = new Set(), que = [];
    t = t.replace(/\b[dp]\s*-\s*\d{2,4}\s*(?:\/\s*\d{0,2})?/g, ' ').replace(/(\d),(\d)/g, '$1.$2'); SINONIMO.forEach(([a, b]) => { t = t.replace(a, b); });
    t = t.replace(/\b1\s+paquete\b/g, ' ').replace(/\bhojas?\s+(\d+)\b(?!\s*(?:m|mt|mts|metros?|cm|rollos?)\b)/g, 'hoja $1 hojas');
    t = t.replace(/(?:\bx\s*)?(\d+)\s*(unidades|unidad|uni|un|rollos?|hojas|sobres)\b/g, (_, n, u) => { env.add((/^rollo/.test(u) ? 'rollos' : u === 'hojas' ? 'hojas' : 'un') + n); return ' '; });
    t = t.replace(/(\d+(?:\.\d+)?)\s*(?:cm|mm|m)?\s*x\s*(\d+(?:\.\d+)?)\s*(cm|mm|m|mts?)?\b/g, (_, a, b) => { med.add(`${Number(a)}x${Number(b)}`); return ' '; });
    t = t.replace(/\btalla\s*(xs|s|m|l|xl|xxl)\b/g, (_, x) => { med.add('talla ' + x); return ' '; });
    t = t.replace(/(\d+(?:\.\d+)?)\s*(cc|ml|grs?|g|mg|kg|lts?|litros?|l|mts?|metros?|m|cm|mm|fr|%)(?![a-z0-9])/g, (_, n, u) => { const k = UNI[u] || u; med.add(k === 'l' ? `${Number(n) * 1000} ml` : k === 'kg' ? `${Number(n) * 1000} g` : `${Number(n)} ${k}`); return ' '; });
    t.replace(/[^a-z0-9.]+/g, ' ').split(' ').forEach(w => {
      w = w.replace(/^\.+|\.+$/g, ''); if (!w) return; if (MARCAS.has(w)) { marca.add(w); return; } if (/^\d+(\.\d+)?$/.test(w)) { med.add(String(Number(w))); return; }
      if (SOBRA.has(w) || w === 'x' || (w.length < 2)) return; if (/\d/.test(w)) { med.add(w); return; } w = w.length > 4 ? w.replace(/(?:es|s)$/, '') : w; if (!que.includes(w)) que.push(w);
    });
    return { med, env, marca, que };
  }
  function dif1(a, b) {   /* ¿una sola letra de diferencia? (tipeo o lectura) */
    if (a === b) return true; if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++; let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; } return x - i <= 1 && y - i <= 1;
  }
  const igual = (A, B) => A.size === B.size && [...A].every(x => B.has(x));
  /** Puro: compara dos nombres. → null (no se parecen) | {nivel, cambia}. nivel: 'mismo' (solo cambia cómo se escribió) | 'probable' (a uno le falta la marca o el envase) | 'otra' (otra marca, envase o detalle: sirve de alternativa, no es el mismo). */
  function comparar(a, b) {
    const A = typeof a === 'string' ? partes(a) : a, B = typeof b === 'string' ? partes(b) : b; if (!A.que.length || !B.que.length) return null;
    const sinMed = !A.med.size !== !B.med.size; if (!igual(A.med, B.med) && !sinMed) return null;   /* un número distinto es otro producto */
    const solo = (P, Q) => P.que.filter(x => !Q.que.some(y => dif1(x, y))), sa = solo(A, B), sb = solo(B, A), comun = A.que.length - sa.length;
    if (!comun || comun / Math.min(A.que.length, B.que.length) < 0.6 || comun / Math.max(A.que.length, B.que.length) < 0.5) return null; if ((!A.med.size || sinMed) && comun < 2) return null; if (sinMed && (sa.length || sb.length)) return null;
    const faltaM = !A.marca.size !== !B.marca.size, otraM = A.marca.size && B.marca.size && !igual(A.marca, B.marca), faltaE = !A.env.size !== !B.env.size, otroE = A.env.size && B.env.size && !igual(A.env, B.env);
    const cambia = sa.concat(sb); if (otraM) cambia.push('marca'); if (otroE) cambia.push('envase'); if (sinMed) cambia.push('uno no dice la medida');
    if (cambia.length) return { nivel: 'otra', cambia }; return { nivel: faltaM || faltaE ? 'probable' : 'mismo', cambia: [faltaM ? 'marca' : '', faltaE ? 'envase' : ''].filter(Boolean) };
  }

  const huella = (s) => { let h = 5381, g = 52711; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h = (h * 33) ^ c; g = (g * 33) ^ c; } return (h >>> 0).toString(36) + (g >>> 0).toString(36); };
  const par = (a, b) => [clave(a), clave(b)].sort().join(' || '), idDe = (a, b) => 'nombre-rel-' + huella(par(a, b));
  /** Puro: decisiones → { de(a, b): 'MISMO'|'DISTINTO'|'', raiz(clave) }. Lo marcado MISMO se suma como un solo producto. */
  function indice(rel) {
    const m = new Map(), padre = new Map(), raiz = (k) => { let r = k, n = 0; while (padre.has(r) && padre.get(r) !== r && n++ < 50) r = padre.get(r); return r; };
    (rel || []).forEach(r => { if (!r || !r.relacion) return; m.set(par(r.a, r.b), r.relacion); if (r.relacion === 'MISMO') { const x = raiz(clave(r.a)), y = raiz(clave(r.b)); if (x !== y) padre.set(x, y); } });
    return { de: (a, b) => m.get(par(a, b)) || '', raiz };
  }
  const CORPO = /^(?:centro:)?bodega (?:central )?corpo\b/;
  /** Puro: ¿la salida fue un envío a la bodega de la Corporación? Es un traslado, no un uso del SAR. */
  const esCorpo = (destino) => CORPO.test(clave(destino));
  /** Puro: para quién salió ('SAR', 'CENTRO', 'CORPO'): lo dice movimientos.js; sin ese dato, solo se reconoce la bodega de la Corporación. */
  const para = (m) => (m && m.para) || (esCorpo(m && m.destino) ? 'CORPO' : 'SAR');
  /** Puro: ordena los «sin stock» en cuatro: faltan (se ingresó y se acabó), nombre (hay stock con un nombre casi igual), sinIngreso (salió sin
   *  haberse ingresado: no se sabe cuánto queda) y centros (todo lo que salió fue a otros centros o a la bodega de la Corporación; el SAR no lo usó y no tiene mínimo). conStock = [{nombre, codigo, disp, bodegas}] */
  function clasificar(sinStock, conStock, movs, rel) {
    const I = indice(rel), P = new Map(), pt = (n) => { if (!P.has(n)) P.set(n, partes(n)); return P.get(n); }, porClave = new Map(), out = { faltan: [], nombre: [], sinIngreso: [], centros: [] }, vacio = () => ({ total: 0, corpo: 0, fuera: 0, sin: 0, destinos: new Map() });
    (movs || []).forEach(m => { if (!m || !(m.consumo > 0) || !m.clave) return; const k = I.raiz(clave(m.clave)), x = porClave.get(k) || vacio(), q = para(m); x.total += m.consumo; if (q === 'CORPO') x.corpo += m.consumo; if (q !== 'SAR') { x.fuera += m.consumo; const d = String(m.destino || '').replace(/^CENTRO:/, '').trim(); if (d) x.destinos.set(clave(d), d); } x.sin += num(m.sinRespaldo); porClave.set(k, x); });
    (sinStock || []).forEach(s => {
      const k = I.raiz(clave(s.nombre)), mv = porClave.get(k) || vacio(), f = { ...s, sinRespaldo: mv.sin, destinos: [...mv.destinos.values()], opciones: [], alternativa: null };
      if (mv.total > 0 && mv.corpo >= mv.total) { out.centros.push(f); return; }
      const c = (conStock || []).filter(x => x.disp > 0 && I.raiz(clave(x.nombre)) !== k && I.de(s.nombre, x.nombre) !== 'DISTINTO').map(x => ({ ...x, ...(comparar(pt(s.nombre), pt(x.nombre)) || {}) })).filter(x => x.nivel).sort((a, b) => 'mismo probable otra'.indexOf(a.nivel) - 'mismo probable otra'.indexOf(b.nivel) || a.cambia.length - b.cambia.length || b.disp - a.disp);
      f.opciones = c.filter(x => x.nivel !== 'otra').slice(0, 2); f.alternativa = c.find(x => x.nivel === 'otra') || null; (f.opciones.length ? out.nombre : mv.total > 0 && mv.sin >= mv.total - mv.corpo ? out.sinIngreso : mv.total > 0 && mv.fuera >= mv.total && !(s.minimo > 0) ? out.centros : out.faltan).push(f);
    });
    return out;
  }

  /* ---------------- datos ---------------- */
  let cache = null;
  async function leer(forzar) { if (cache && !forzar) return cache; const f = fs(), l = [], q = await f.getDocs(f.query(f.collection(db(), 'Contadores'), f.where('tipo', '==', TIPO))); q.forEach(d => l.push({ id: d.id, ...d.data() })); cache = l; return l; }
  /** relacion: 'MISMO' | 'DISTINTO' | '' (deshacer). */
  async function decidir(a, b, relacion) {
    if (!['MISMO', 'DISTINTO', ''].includes(relacion) || par(a, b).startsWith(' ||') || clave(a) === clave(b)) throw new Error('No se pudo reconocer los productos.');
    const f = fs(), id = idDe(a, b), ref = f.doc(f.collection(db(), 'Contadores'), id), au = window.firebaseAuth, por = (au && au.currentUser && au.currentUser.email) || 'Usuario', en = new Date().toISOString();
    await f.runTransaction(db(), async (tx) => { const s = await tx.get(ref), p = s.exists() ? s.data() : {}; tx.set(ref, { tipo: TIPO, a: String(a), b: String(b), relacion, por, en, historial: (Array.isArray(p.historial) ? p.historial : []).concat([{ relacion: relacion || 'DESHECHO', por, en }]).slice(-20), updatedAt: f.serverTimestamp() }); });
    cache = null; return id;
  }

  const api = { clave, partes, comparar, indice, esCorpo, para, clasificar, idDe, leer, decidir };
  window.SAR_NombresParecidos = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
