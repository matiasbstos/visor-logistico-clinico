#!/usr/bin/env node
/* tools/guardian.js — chequeos automáticos de la lista «Listo para publicar» (docs/EQUIPO_AGENTES.md, «Baker Street») sobre la rama
   actual contra origin/main. Cada chequeo da OK / AVISO / FALLA con archivo:línea. No se publica (tools/** está en hosting.ignore).

   Uso:  node tools/guardian.js [--base origin/main] [--sin-pruebas] [--sin-fetch] [--json] [--ci]
   --ci: lo usa .github/workflows/verificar.yml en cada PR (omite «commits sin push»).
   Se corre desde la carpeta del repositorio (o desde una copia: usa la raíz git de la carpeta actual).
   Código de salida: 0 = todo OK o solo avisos · 1 = algún chequeo FALLA · 2 = no se pudo correr.

   a. Versión igual en sw.js (CACHE_NAME), index.html (APP_VERSION y todos los ?v=) y solicitar.html; mayor que la de la base si
      hay cambios en archivos que publica Hosting. Una diferencia que ya estaba igual en la base se informa como AVISO (heredada).
   b. docs/DECISIONES.md sin números «### 4.NNN» repetidos.
   c. Líneas agregadas: plantillas `${…}` que llegan a innerHTML / outerHTML / insertAdjacentHTML sin esc(, escapeHTML(, __esc(,
      num( o Number( (heurística: reporta la línea para revisión).
   d. Líneas agregadas: updateDoc / setDoc / addDoc / deleteDoc sobre Insumos o Historial_Movimientos (fuera de runTransaction /
      writeBatch) y addDoc(collection(db, 'Historial_Movimientos') directo en vez de SAR_Mov.registrar.
   e. Todo .js nuevo de la app (no excluido de Hosting) está cargado en index.html o solicitar.html y en el precache de sw.js.
   f. node --check de los .js tocados.
   f2. CSS tocado con llaves y comentarios cerrados.
   g. Corre las suites tests/*.js que no necesitan red (las que abren la app reciben un servidor local en VISOR_URL).
   h. Sin cambios sin commit ni commits sin push.
   i. La rama no está detrás de la base (rebasada sobre origin/main).
   Una línea revisada a mano que la heurística (c, d) marca igual se acepta con el comentario «guardian-ok» en esa misma línea. */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { execFileSync, spawn, spawnSync } = require('child_process');
const { leerIgnore, excluidoPor } = require('./apoyo/hosting.js');

// ---------------- argumentos y git ----------------
const O = { base: 'origin/main', pruebas: true, fetch: true, json: false, ci: false };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--base') O.base = process.argv[++i]; else if (a === '--sin-pruebas') O.pruebas = false; else if (a === '--sin-fetch') O.fetch = false;
  else if (a === '--json') O.json = true; else if (a === '--ci') O.ci = true; else if (a === '-h' || a === '--help' || a === '--ayuda') { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\* ?/, '')); process.exit(0); }
  else { console.error('Opción desconocida: ' + a); process.exit(2); }
}
function git(args, opc) {
  try { return { ok: true, out: execFileSync('git', args, { cwd: (opc && opc.cwd) || RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: (opc && opc.timeout) || 60000, maxBuffer: 64 * 1024 * 1024 }) }; }
  catch (e) { return { ok: false, out: String(e.stdout || ''), err: String(e.stderr || e.message || '') }; }
}
let RAIZ = process.cwd();
{ const r = git(['rev-parse', '--show-toplevel'], { cwd: process.cwd() }); RAIZ = path.resolve(r.ok ? r.out.trim() : path.resolve(__dirname, '..')); }
const leer = (rel) => { try { return fs.readFileSync(path.join(RAIZ, rel), 'utf8'); } catch (e) { return null; } };
const enBase = (ref, rel) => { const r = git(['show', `${ref}:${rel}`]); return r.ok ? r.out : null; };
const lineaDe = (txt, idx) => txt.slice(0, idx).split('\n').length;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------- resultados ----------------
const R = [];
function chequeo(id, titulo) { const c = { id, titulo, estado: 'OK', resumen: '', detalles: [] }; R.push(c); return c; }
const falla = (c, donde, texto) => { c.detalles.push({ nivel: 'FALLA', donde, texto }); };
const aviso = (c, donde, texto) => { c.detalles.push({ nivel: 'AVISO', donde, texto }); };
function cerrar(c) { if (c.estado === 'OMITIDO') return; c.estado = c.detalles.some(d => d.nivel === 'FALLA') ? 'FALLA' : c.detalles.some(d => d.nivel === 'AVISO') ? 'AVISO' : 'OK'; }

// ---------------- diff de la rama ----------------
function cambios(mb) {
  const out = [], r = git(['diff', '--name-status', '-M', mb, '--']);
  r.out.split('\n').filter(Boolean).forEach(l => { const p = l.split('\t'); const e = p[0][0]; out.push({ estado: e, ruta: e === 'R' || e === 'C' ? p[2] : p[1], antes: e === 'R' ? p[1] : null }); });
  git(['ls-files', '--others', '--exclude-standard']).out.split('\n').filter(Boolean).forEach(f => out.push({ estado: 'A', ruta: f, sinSeguimiento: true }));
  return out;
}
/** Números de línea agregados en el archivo (respecto de mb). Sin seguimiento = todas. */
function lineasAgregadas(mb, c) {
  const s = new Set();
  if (c.sinSeguimiento || c.estado === 'A') { const t = leer(c.ruta); if (t != null) t.split('\n').forEach((_, i) => s.add(i + 1)); if (c.sinSeguimiento) return s; }
  const r = git(['diff', '-U0', '--no-color', '-M', mb, '--', ...(c.antes ? [c.antes] : []), c.ruta]); if (!r.ok) return s;
  let n = 0;
  for (const l of r.out.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l); if (h) { n = Number(h[1]); continue; }
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) { s.add(n); n++; } else if (l.startsWith(' ')) n++;
  }
  return s;
}

// ---------------- a. versión ----------------
const cmpVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
function versiones(get) {
  const sw = get('sw.js'), out = { cache: null, entradas: [] };
  if (sw) { const m = /const\s+CACHE_NAME\s*=\s*['"][^'"]*?v?(\d+(?:\.\d+)+)['"]/.exec(sw); if (m) out.cache = { valor: m[1], linea: lineaDe(sw, m.index) }; }
  for (const arch of ['index.html', 'sw.js', 'solicitar.html']) {
    const t = get(arch); if (!t) continue;
    t.split('\n').forEach((l, i) => {
      if (arch === 'index.html') { const a = /const\s+APP_VERSION\s*=\s*['"]([\d.]+)['"]/.exec(l); if (a) out.entradas.push({ archivo: arch, linea: i + 1, clave: 'APP_VERSION', valor: a[1] }); }
      for (const m of l.matchAll(/([\w./-]*)\?v=(\d+(?:\.\d+)*)/g)) out.entradas.push({ archivo: arch, linea: i + 1, clave: (m[1] || '').replace(/^\.\//, '') + '?v=', valor: m[2] });
    });
  }
  return out;
}
function chequeoVersion(lista, esApp) {
  const c = chequeo('a', 'Versión igual en sw.js, index.html y solicitar.html, y mayor que ' + O.base);
  const cur = versiones(leer), base = versiones((f) => enBase(O.base, f));
  if (!cur.cache) { falla(c, 'sw.js', 'no encontré CACHE_NAME con versión'); return cerrar(c); }
  const v = cur.cache.valor, heredadas = new Set(base.entradas.filter(e => base.cache && e.valor !== base.cache.valor).map(e => `${e.archivo}|${e.clave}|${e.valor}`));
  let nAvisos = 0;
  cur.entradas.filter(e => e.valor !== v).forEach(e => {
    const k = `${e.archivo}|${e.clave}|${e.valor}`;
    if (heredadas.has(k)) { nAvisos++; aviso(c, `${e.archivo}:${e.linea}`, `${e.clave} = ${e.valor} (CACHE_NAME es ${v}); ya estaba así en ${O.base}`); }
    else falla(c, `${e.archivo}:${e.linea}`, `${e.clave} = ${e.valor}, distinto de CACHE_NAME ${v} (sw.js:${cur.cache.linea})`);
  });
  if (!cur.entradas.some(e => e.archivo === 'solicitar.html')) aviso(c, 'solicitar.html', 'no tiene parámetros ?v=');
  const app = lista.filter(x => x.estado !== 'D' && esApp(x.ruta));
  if (!base.cache) aviso(c, 'sw.js', `no pude leer la versión de ${O.base}`);
  else if (app.length) {
    if (cmpVer(v, base.cache.valor) <= 0) falla(c, `sw.js:${cur.cache.linea}`, `hay ${app.length} archivo(s) de la app cambiados (${app.slice(0, 4).map(x => x.ruta).join(', ')}${app.length > 4 ? '…' : ''}) y la versión ${v} no es mayor que la de ${O.base} (${base.cache.valor})`);
  } else if (cmpVer(v, base.cache.valor) !== 0) aviso(c, `sw.js:${cur.cache.linea}`, `sin cambios en archivos de la app, pero la versión ${v} difiere de ${O.base} (${base.cache.valor}): la rama no está al día`);
  c.resumen = `CACHE_NAME ${v} · ${O.base} ${base.cache ? base.cache.valor : '?'} · ${app.length} archivo(s) de la app cambiados${nAvisos ? ` · ${nAvisos} diferencia(s) heredada(s)` : ''}`;
  cerrar(c);
}

// ---------------- b. DECISIONES ----------------
function chequeoDecisiones() {
  const c = chequeo('b', 'docs/DECISIONES.md sin números 4.NNN repetidos'), t = leer('docs/DECISIONES.md');
  if (t == null) { c.estado = 'OMITIDO'; c.resumen = 'no existe docs/DECISIONES.md'; return; }
  const m = new Map();
  t.split('\n').forEach((l, i) => { const x = /^#{2,4}\s*(4\.\d+)\b/.exec(l); if (x) { if (!m.has(x[1])) m.set(x[1], []); m.get(x[1]).push(i + 1); } });
  for (const [n, ls] of m) if (ls.length > 1) falla(c, `docs/DECISIONES.md:${ls[1]}`, `${n} repetido (también en la línea ${ls.filter((_, k) => k !== 1).join(', ')})`);
  const nums = [...m.keys()].map(x => Number(x.split('.')[1])); c.resumen = `${m.size} entradas 4.x, la mayor es 4.${Math.max(0, ...nums)}`;
  cerrar(c);
}

// ---------------- c. innerHTML sin escape ----------------
/** Plantillas `…${expr}…` de un trozo de código, con sus interpolaciones y las plantillas anidadas en ellas. Heurístico. */
function plantillas(src, ini, fin) {
  const out = [];
  for (let k = ini; k < fin; k++) {
    const c = src[k], n = src[k + 1];
    if (c === '/' && n === '/') { const e = src.indexOf('\n', k); if (e < 0 || e >= fin) break; k = e; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', k + 2); if (e < 0) break; k = e + 1; continue; }
    if (c === '"' || c === "'") { for (k++; k < fin && src[k] !== c && src[k] !== '\n'; k++) if (src[k] === '\\') k++; continue; }
    if (c === '`') { const t = plantilla(src, k); out.push(t); k = t.fin; continue; }
    if (c === '/' && /(^|[=(,:;!&|?{}[\n]|\breturn)\s*$/.test(src.slice(Math.max(0, k - 20), k))) { let cl = false; for (k++; k < fin && src[k] !== '\n'; k++) { const x = src[k]; if (x === '\\') { k++; continue; } if (x === '[') cl = true; else if (x === ']') cl = false; else if (x === '/' && !cl) break; } continue; }
  }
  return out;
}
function plantilla(src, k) {
  const t = { ini: k, fin: src.length, partes: [] };
  for (let j = k + 1; j < src.length; j++) {
    if (src[j] === '\\') { j++; continue; }
    if (src[j] === '`') { t.fin = j; return t; }
    if (src[j] === '$' && src[j + 1] === '{') { const a = j + 2, b = finExpr(src, a); t.partes.push({ ini: a, fin: b, expr: src.slice(a, b), hijas: plantillas(src, a, b) }); j = b; }
  }
  return t;
}
function finExpr(src, a) {
  let d = 1;
  for (let k = a; k < src.length; k++) {
    const c = src[k];
    if (c === '"' || c === "'") { for (k++; k < src.length && src[k] !== c && src[k] !== '\n'; k++) if (src[k] === '\\') k++; continue; }
    if (c === '`') { k = plantilla(src, k).fin; continue; }
    if (c === '{') d++; else if (c === '}') { d--; if (!d) return k; }
  }
  return src.length;
}
const SEGURO = /(\b(esc|escapeHTML|escapeHtml|escHTML|num|Number|encodeURIComponent)|__esc)\s*\(/;
function esSeguro(e) {
  const x = e.trim();
  if (SEGURO.test(x)) return true;
  if (/^-?\d+(\.\d+)?$/.test(x) || /^(['"])[^'"]*\1$/.test(x)) return true;                     // literal
  if (/\.length$|\.toFixed\(\d*\)$|\.size$/.test(x)) return true;                                // número
  const lit = `(?:'[^']*'|"[^"]*"|\`[^\`$]*\`|-?\\d+(?:\\.\\d+)?)`;
  if (new RegExp(`^[^?]+\\?\\s*${lit}\\s*:\\s*${lit}$`).test(x)) return true;                   // cond ? 'a' : 'b'
  if (new RegExp(`^[^&|?]+&&\\s*${lit}$`).test(x)) return true;                                   // cond && 'a'
  return false;
}
function regionesScript(arch, t) {
  if (!/\.html?$/.test(arch)) return [[0, t.length]];
  const out = []; for (const m of t.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) { const a = m.index + m[0].indexOf('>') + 1; out.push([a, a + m[1].length]); } return out;
}
function chequeoInnerHTML(mb, lista, esApp) {
  const c = chequeo('c', 'innerHTML / insertAdjacentHTML con ${} sin escape en líneas agregadas (heurística)'); let revisadas = 0;
  for (const x of lista) {
    if (x.estado === 'D' || !/\.(js|mjs|html?)$/.test(x.ruta) || !esApp(x.ruta)) continue;
    const t = leer(x.ruta); if (t == null) continue;
    const agr = lineasAgregadas(mb, x); if (!agr.size) continue;
    const lineas = t.split('\n'), vistos = new Set();
    const revisar = (tp, enSumidero) => tp.partes.forEach(p => {
      if (p.hijas.length) { p.hijas.forEach(h => revisar(h, enSumidero)); return; }
      if (!enSumidero) return;
      const ln = lineaDe(t, p.ini); if (!agr.has(ln) || /guardian-ok/.test(lineas[ln - 1] || '')) return; revisadas++;
      if (esSeguro(p.expr)) return;
      const k = ln + '|' + p.expr; if (vistos.has(k)) return; vistos.add(k);
      falla(c, `${x.ruta}:${ln}`, '${' + p.expr.replace(/\s+/g, ' ').trim().slice(0, 70) + '} llega a HTML sin esc()/escapeHTML()');
    });
    for (const [a, b] of regionesScript(x.ruta, t)) {
      let tps; try { tps = plantillas(t, a, b); } catch (e) { aviso(c, x.ruta, 'no pude analizar el archivo: ' + e.message); continue; }
      for (const tp of tps) {
        const antes = t.slice(Math.max(a, tp.ini - 300), tp.ini), corte = antes.slice(antes.lastIndexOf(';') + 1);
        const sumidero = /(innerHTML|outerHTML)\s*\+?=[^;]*$|insertAdjacentHTML\s*\([^;]*$/.test(corte);
        revisar(tp, sumidero);
      }
    }
  }
  c.resumen = `${revisadas} interpolación(es) agregadas que llegan a HTML, revisadas`; cerrar(c);
}

// ---------------- d. escrituras de stock fuera de transacción ----------------
function chequeoEscrituras(mb, lista, esApp) {
  const c = chequeo('d', 'Insumos / Historial_Movimientos: sin updateDoc/setDoc/addDoc/deleteDoc sueltos y sin addDoc directo al historial');
  const COLS = /['"`](Insumos|Historial_Movimientos)['"`]/;
  for (const x of lista) {
    if (x.estado === 'D' || !/\.(js|mjs|html?)$/.test(x.ruta) || !esApp(x.ruta)) continue;
    const t = leer(x.ruta); if (t == null) continue;
    const agr = lineasAgregadas(mb, x), lineas = t.split('\n');
    for (const ln of agr) {
      const l = lineas[ln - 1] || ''; if (/guardian-ok/.test(l)) continue;
      for (const m of l.matchAll(/\b(updateDoc|setDoc|addDoc|deleteDoc)\s*\(/g)) {
        const resto = l.slice(m.index + m[0].length); let col = null;
        const primero = resto.split(/,(?![^(]*\))/)[0];                                   // primer argumento (aprox.)
        const lit = COLS.exec(primero) || COLS.exec(resto.slice(0, 160)); if (lit) col = lit[1];
        if (!col) { const id = /^\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(resto); if (id) { for (let k = ln - 1; k >= Math.max(1, ln - 40) && !col; k--) { const d = new RegExp(`\\b${escRe(id[1])}\\s*=\\s*[^;\\n]*['"\`](Insumos|Historial_Movimientos)['"\`]`).exec(lineas[k - 1] || ''); if (d) col = d[1]; } } }
        if (!col) continue;
        if (m[1] === 'addDoc' && col === 'Historial_Movimientos') falla(c, `${x.ruta}:${ln}`, 'addDoc directo a Historial_Movimientos: usar SAR_Mov.registrar dentro de la transacción del stock (DECISIONES 4.325)');
        else falla(c, `${x.ruta}:${ln}`, `${m[1]} sobre ${col} fuera de runTransaction/writeBatch: el stock y su movimiento van en la misma transacción`);
      }
      if (x.ruta !== 'movimientos.js' && /Historial_Movimientos/.test(l) && /\.(set|update)\s*\(/.test(l) && !/SAR_Mov/.test(l)) aviso(c, `${x.ruta}:${ln}`, 'escritura directa a Historial_Movimientos en transacción/lote: preferir SAR_Mov.registrar (4.325)');
    }
  }
  cerrar(c);
}

// ---------------- e. .js nuevos cargados y en el precache ----------------
function chequeoNuevos(lista, esApp) {
  const c = chequeo('e', 'Todo .js nuevo de la app está en index.html o solicitar.html y en el precache de sw.js');
  const idx = leer('index.html') || '', sol = leer('solicitar.html') || '', sw = leer('sw.js') || '';
  const nuevos = lista.filter(x => (x.estado === 'A' || x.estado === 'R') && /\.m?js$/.test(x.ruta) && fs.existsSync(path.join(RAIZ, x.ruta)));
  let app = 0;
  for (const x of nuevos) {
    if (!esApp(x.ruta)) continue; app++;
    const r = escRe(x.ruta), ref = new RegExp(`(^|[\\s"'\`(=/])(\\./)?${r}(\\?v=[^"'\`\\s)]*)?["'\`)]`, 'm');
    const cargado = ref.test(idx) || ref.test(sol) ||
      fs.readdirSync(RAIZ).filter(f => /\.m?js$/.test(f) && f !== x.ruta).some(f => new RegExp(`(from|import)\\s*\\(?\\s*['"]\\./${r}(\\?v=[^'"]*)?['"]`).test(leer(f) || ''));
    const enSw = new RegExp(`['"\`](\\./|/)?${r}(\\?v=[^'"\`]*)?['"\`]`).test(sw);
    if (!cargado) falla(c, `${x.ruta}:1`, 'archivo nuevo que Hosting publica, pero no se carga en index.html ni solicitar.html (si no es de la app, agrégalo a hosting.ignore en firebase.json)');
    if (!enSw) falla(c, `${x.ruta}:1`, 'no está en el precache de sw.js (sin internet no abriría)');
  }
  c.resumen = `${nuevos.length} .js nuevo(s), ${app} de la app`; cerrar(c);
}

// ---------------- f. node --check ----------------
function chequeoSintaxis(lista) {
  const c = chequeo('f', 'node --check de los .js tocados'); let n = 0;
  for (const x of lista) {
    if (x.estado === 'D' || !/\.(js|mjs|cjs)$/.test(x.ruta) || !fs.existsSync(path.join(RAIZ, x.ruta))) continue; n++;
    const r = spawnSync(process.execPath, ['--check', x.ruta], { cwd: RAIZ, encoding: 'utf8', timeout: 30000 });
    if (r.status !== 0) { const e = String(r.stderr || r.error || ''); const ln = (new RegExp(escRe(x.ruta) + ':(\\d+)').exec(e) || [])[1]; falla(c, `${x.ruta}:${ln || 1}`, (e.split('\n').find(l => /Error/.test(l)) || e.split('\n')[0] || 'error de sintaxis').trim()); }
  }
  c.resumen = `${n} archivo(s) revisado(s)`; cerrar(c);
}

// ---------------- f2. CSS: llaves y comentarios cerrados (4.340: un @media sin cerrar dejó 500 líneas de style.css sin aplicar) ----------------
function balanceCss(texto) {
  let linea = 1, enCom = false, inicioCom = 0, enStr = '', pila = [], sobran = [];
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (ch === '\n') linea++;
    if (enCom) { if (ch === '*' && texto[i + 1] === '/') { enCom = false; i++; } continue; }
    if (enStr) { if (ch === '\\') { i++; continue; } if (ch === enStr) enStr = ''; continue; }
    if (ch === '/' && texto[i + 1] === '*') { enCom = true; inicioCom = linea; i++; continue; }
    if (ch === '"' || ch === "'") { enStr = ch; continue; }
    if (ch === '{') pila.push(linea);
    else if (ch === '}') { if (pila.length) pila.pop(); else sobran.push(linea); }
  }
  return { abiertos: pila, sobran, comentarioAbierto: enCom ? inicioCom : 0 };
}
function chequeoCss(lista) {
  const c = chequeo('f2', 'CSS con llaves y comentarios cerrados'); let n = 0;
  for (const x of lista) {
    if (x.estado === 'D' || !/\.css$/.test(x.ruta) || !fs.existsSync(path.join(RAIZ, x.ruta))) continue; n++;
    const b = balanceCss(fs.readFileSync(path.join(RAIZ, x.ruta), 'utf8'));
    for (const l of b.abiertos) falla(c, `${x.ruta}:${l}`, 'llave { sin cerrar: todo lo que sigue queda dentro de este bloque');
    for (const l of b.sobran) falla(c, `${x.ruta}:${l}`, 'llave } que no cierra nada');
    if (b.comentarioAbierto) falla(c, `${x.ruta}:${b.comentarioAbierto}`, 'comentario /* sin cerrar');
  }
  c.resumen = `${n} archivo(s) .css revisado(s)`; cerrar(c);
}

// ---------------- g. suites de pruebas ----------------
function servidorEstatico() {
  const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const srv = http.createServer((q, s) => { let rel; try { rel = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html'; } catch (e) { s.writeHead(400); return s.end(); }
    const abs = path.resolve(RAIZ, rel); if (!abs.startsWith(RAIZ + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream' }); fs.createReadStream(abs).pipe(s); });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(srv)));
}
function correr(archivo, env) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [archivo], { cwd: RAIZ, env: { ...process.env, ...env } }); let out = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); out += '\n(tiempo agotado: 240 s)'; }, 240000);
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('close', (code) => { clearTimeout(t); ok({ code, out }); });
  });
}
async function chequeoPruebas() {
  const c = chequeo('g', 'Suites tests/*.js sin red');
  if (!O.pruebas) { c.estado = 'OMITIDO'; c.resumen = '--sin-pruebas'; return; }
  const dir = path.join(RAIZ, 'tests'); if (!fs.existsSync(dir)) { c.estado = 'OMITIDO'; c.resumen = 'no hay carpeta tests/'; return; }
  const res = []; let srv = null;
  for (const f of fs.readdirSync(dir).filter(f => /\.js$/.test(f)).sort()) {
    const rel = 'tests/' + f, t = leer(rel) || '';
    if (/module\.exports\s*=|\bexports\.\w+\s*=/.test(t)) continue;                                   // apoyo, no suite
    if (/\b(fetch|https?\.get|request\.get|goto)\s*\(\s*['"`]https?:\/\/(?!localhost|127\.0\.0\.1)/.test(t)) { res.push({ f, estado: 'omitida (necesita red)' }); continue; }
    const env = {};
    if (/VISOR_URL|localhost:\d+/.test(t)) { srv = srv || await servidorEstatico(); env.VISOR_URL = `http://127.0.0.1:${srv.address().port}/index.html`; }
    const r = await correr(rel, env);
    const malas = r.out.split('\n').filter(l => /^\s*FALLA/.test(l));
    res.push({ f, estado: r.code === 0 ? 'ok' : 'falla', code: r.code, malas, cola: r.out.trim().split('\n').slice(-2).join(' | ') });
  }
  if (srv) srv.close();
  res.forEach(x => { if (x.estado === 'falla') falla(c, `tests/${x.f}`, `salió con código ${x.code}${x.malas.length ? ': ' + x.malas.slice(0, 3).map(l => l.trim().slice(0, 120)).join(' · ') : ' · ' + x.cola.slice(0, 200)}`); else if (x.estado !== 'ok') aviso(c, `tests/${x.f}`, x.estado); });
  c.resumen = res.map(x => `${x.f} ${x.estado === 'ok' ? 'ok' : x.estado === 'falla' ? 'FALLA' : x.estado}`).join(' · ') || 'sin suites';
  cerrar(c);
}

// ---------------- h, i. trabajo guardado y rama al día ----------------
function chequeoGit() {
  const c = chequeo('h', 'Sin cambios sin commit ni commits sin push');
  const st = git(['status', '--porcelain']).out.split('\n').filter(Boolean);
  if (st.length) falla(c, '(árbol de trabajo)', `${st.length} archivo(s) sin commit: ${st.slice(0, 6).map(l => l.slice(3)).join(', ')}${st.length > 6 ? '…' : ''}`);
  const rama = git(['rev-parse', '--abbrev-ref', 'HEAD']).out.trim(), up = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (O.ci) c.resumen = 'en GitHub (--ci): el push no aplica';   /* en el PR la copia es la del propio GitHub: no hay upstream que comparar */
  else if (!up.ok) falla(c, rama, `la rama no tiene upstream: git push -u origin ${rama}`);
  else {
    const u = up.out.trim(), ad = Number(git(['rev-list', '--count', `${u}..HEAD`]).out.trim() || 0), at = Number(git(['rev-list', '--count', `HEAD..${u}`]).out.trim() || 0);
    if (ad) falla(c, rama, `${ad} commit(s) sin push a ${u}`);
    if (at) aviso(c, rama, `${u} tiene ${at} commit(s) que esta copia no tiene (git pull --rebase)`);
    c.resumen = `${rama} → ${u}`;
  }
  cerrar(c);
  const d = chequeo('i', `Rama al día con ${O.base} (rebasada)`), atras = Number(git(['rev-list', '--count', `HEAD..${O.base}`]).out.trim() || 0);
  if (atras) falla(d, rama, `la rama está ${atras} commit(s) detrás de ${O.base}: git fetch && git rebase ${O.base}`);
  d.resumen = atras ? '' : `incluye todo ${O.base}`; cerrar(d);
}

// ---------------- j. agentes/equipo.json al día (solo AVISO) ----------------
{
  const c = chequeo('j', 'agentes/equipo.json al día respecto de .claude/agents/ (solo AVISO)');
  try {
    const E = require('./equipo-json.js'); const actual = leer('agentes/equipo.json');
    if (actual === null) aviso(c, 'agentes/equipo.json', 'no existe: corre node tools/equipo-json.js');
    else if (actual.replace(/\r\n/g, '\n') !== E.aTexto(E.construir())) aviso(c, 'agentes/equipo.json', 'desactualizado respecto de .claude/agents/, docs/EQUIPO_AGENTES.md o docs/BITACORA_AGENTES.json: corre node tools/equipo-json.js');
  } catch (e) { aviso(c, 'tools/equipo-json.js', 'no se pudo comprobar: ' + e.message); }
  cerrar(c);
}

// ---------------- principal ----------------
(async () => {
  const notas = [];
  if (O.fetch) { const f = git(['fetch', '--quiet', 'origin'], { timeout: 30000 }); if (!f.ok) notas.push(`No se pudo actualizar origin (${(f.err || '').split('\n')[0].slice(0, 120)}): se compara con la copia local de ${O.base}.`); }
  if (!git(['rev-parse', '--verify', '--quiet', O.base + '^{commit}']).ok) { console.error(`No existe la referencia ${O.base}.`); process.exit(2); }
  const mb = git(['merge-base', 'HEAD', O.base]).out.trim(); if (!mb) { console.error('No hay base común con ' + O.base); process.exit(2); }
  let reglas; try { reglas = leerIgnore(RAIZ); } catch (e) { console.error('No pude leer firebase.json: ' + e.message); process.exit(2); }
  const esApp = (rel) => !excluidoPor(rel, reglas);
  const lista = cambios(mb);
  chequeoVersion(lista, esApp); chequeoDecisiones(); chequeoInnerHTML(mb, lista, esApp); chequeoEscrituras(mb, lista, esApp);
  chequeoNuevos(lista, esApp); chequeoSintaxis(lista); chequeoCss(lista); await chequeoPruebas(); chequeoGit();
  const rama = git(['rev-parse', '--abbrev-ref', 'HEAD']).out.trim(), cuenta = (e) => R.filter(c => c.estado === e).length;
  const salida = { herramienta: 'guardian', raiz: RAIZ, rama, base: O.base, mergeBase: mb.slice(0, 9), archivosCambiados: lista.length, notas, chequeos: R, falla: cuenta('FALLA') > 0 };
  if (O.json) console.log(JSON.stringify(salida, null, 2));
  else {
    const L = [`Guardián · ${rama} contra ${O.base} (base común ${mb.slice(0, 9)}, ${lista.length} archivo(s) cambiados)`]; notas.forEach(n => L.push('  nota: ' + n));
    for (const c of R) {
      L.push(`${('[' + c.estado + ']').padEnd(10)}${c.id}. ${c.titulo}${c.resumen ? ' — ' + c.resumen : ''}`);
      c.detalles.slice(0, 40).forEach(d => L.push(`          ${d.nivel === 'AVISO' ? 'aviso ' : '✗ '}${d.donde}  ${d.texto}`));
      if (c.detalles.length > 40) L.push(`          … y ${c.detalles.length - 40} más (usa --json)`);
    }
    L.push(`Resultado: ${cuenta('OK')} OK · ${cuenta('AVISO')} AVISO · ${cuenta('FALLA')} FALLA${cuenta('OMITIDO') ? ' · ' + cuenta('OMITIDO') + ' omitido(s)' : ''} → ${cuenta('FALLA') ? 'NO LISTO' : 'listo (revisa los avisos)'}`);
    console.log(L.join('\n'));
  }
  process.exit(cuenta('FALLA') ? 1 : 0);
})().catch(e => { console.error('[guardian] error interno: ' + (e.stack || e.message)); process.exit(2); });
