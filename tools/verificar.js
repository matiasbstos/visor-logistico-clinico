#!/usr/bin/env node
/* tools/verificar.js — abre una pantalla real del Visor con Firebase simulado y deja evidencia (capturas, consola, errores, 404,
   scroll horizontal). Es la herramienta común de Sherlock/Lestrade/Watson (docs/EQUIPO_AGENTES.md, «Baker Street»): nadie arma
   su propio simulador. No se publica (tools/** está en hosting.ignore).

   Uso local (app servida por un servidor propio con las mismas exclusiones que Hosting):
     node tools/verificar.js --vista <id | #hash | título del menú> [--ancho 1280|390] [--rol superadmin|operador|enfermero|contador]
                             [--pasos pasos.json] [--salida carpeta] [--datos tests/fixtures/otro.json] [--solo-pantalla] [--listar] [--con-internet]
   --con-internet: responde 204 a firestore.googleapis.com, así la prueba de conexión de la cola (SAR_Cola.hayConexion) da «hay internet»
   y los flujos se aplican en el Firebase simulado en vez de quedar «en cola» (sin la opción, la app se ve como sin internet). v21.306.
   Producción (solo lectura, sin sesión):
     node tools/verificar.js --prod [--salida carpeta]

   pasos.json = lista (o { "pasos": [...] }) de acciones; cada una deja una captura:
     { "accion": "click", "selector": "text=Escanear bulto" }       { "accion": "escribir", "selector": "#buscar", "texto": "gasa" }
     { "accion": "enter", "selector": "#buscar" }                   { "accion": "pistola", "selector": "#bu-in", "folio": "@anio004019" }
     { "accion": "touch-scroll", "selector": ".tabla", "dy": 600 }  { "accion": "esperar", "ms": 800 } | { "accion": "esperar", "selector": "#x" }
     { "accion": "vista", "vista": "#view-historial" }              { "accion": "captura", "nombre": "final" }
     { "accion": "evaluar", "js": "window.insumosDataCache.length" }  → el resultado queda en resumen.json (pasos[n].resultado)
   Opcionales en cada paso: "nombre", "espera" (ms después del paso, 600 por defecto), "captura": false.
   «@anio» en textos y folios se reemplaza por el año actual.
   Salida: capturas NN-nombre.png, consola.log y resumen.json en --salida; el resumen JSON va también a stdout (el progreso, a stderr).
   Código de salida: 0 sin problemas, 1 con problemas, 2 si no se pudo correr (p. ej. sin red hacia producción). */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { execSync } = require('child_process');
const { chromium } = require(process.env.PW_PATH || 'playwright');
const { leerIgnore, excluidoPor } = require('./apoyo/hosting.js');

const RAIZ = path.resolve(__dirname, '..');
const PROD = 'https://sarinventario.web.app';
const ROLES = ['superadmin', 'operador', 'enfermero', 'contador'];
const log = (...a) => console.error('[verificar]', ...a);

// ---------------- argumentos ----------------
function args(argv) {
  const o = { ancho: 1280, rol: 'superadmin', datos: 'tests/fixtures/verificar-datos.json' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], sig = () => { const v = argv[++i]; if (v === undefined) throw new Error('Falta el valor de ' + a); return v; };
    if (a === '--vista') o.vista = sig(); else if (a === '--ancho') o.ancho = Number(sig()); else if (a === '--alto') o.alto = Number(sig());
    else if (a === '--rol') o.rol = sig().toLowerCase(); else if (a === '--pasos') o.pasos = sig(); else if (a === '--salida') o.salida = sig();
    else if (a === '--datos') o.datos = sig(); else if (a === '--prod') o.prod = true; else if (a === '--solo-pantalla') o.soloPantalla = true;
    else if (a === '--listar') o.listar = true; else if (a === '--con-internet') o.conInternet = true; else if (a === '-h' || a === '--help' || a === '--ayuda') o.ayuda = true;
    else throw new Error('Opción desconocida: ' + a);
  }
  if (!Number.isFinite(o.ancho) || o.ancho < 200) throw new Error('--ancho debe ser un número (p. ej. 1280 o 390)');
  if (!ROLES.includes(o.rol)) throw new Error('--rol debe ser uno de: ' + ROLES.join(', '));
  return o;
}

// ---------------- utilidades ----------------
const pad = (n) => String(n).padStart(2, '0');
const hoyMas = (d) => { const x = new Date(); x.setHours(10, 0, 0, 0); x.setDate(x.getDate() + d); return x; };
const fechaLocal = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
/** Macros de los datos de ejemplo: @anio, @fecha±N, @mes±N, @iso±N. */
function macros(v) {
  if (typeof v === 'string') {
    let m;
    if ((m = /^@fecha([+-]\d+)?$/.exec(v))) return fechaLocal(hoyMas(Number(m[1] || 0)));
    if ((m = /^@mes([+-]\d+)?$/.exec(v))) { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() + Number(m[1] || 0)); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}`; }
    if ((m = /^@iso([+-]\d+)?$/.exec(v))) return hoyMas(Number(m[1] || 0)).toISOString();
    return v.replace(/@anio/g, String(new Date().getFullYear()));
  }
  if (Array.isArray(v)) return v.map(macros);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[macros(k)] = macros(x); return o; }
  return v;
}
function git(cmd) { try { return execSync('git ' + cmd, { cwd: RAIZ, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { return ''; } }
function versiones(sw, index) {
  const cache = (/CACHE_NAME\s*=\s*['"][^'"]*?v?(\d+\.\d+)['"]/.exec(sw || '') || [])[1] || null;
  const app = (/const APP_VERSION\s*=\s*['"]([\d.]+)['"]/.exec(index || '') || [])[1] || null;
  const v = {}; (String(index || '').match(/\?v=[\d.]+/g) || []).forEach(x => { const k = x.slice(3); v[k] = (v[k] || 0) + 1; });
  return { CACHE_NAME: cache, APP_VERSION: app, parametrosV: v };
}
/** Vistas del menú: data-target → títulos. */
function vistasDelMenu() {
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8'), m = new Map();
  for (const x of html.matchAll(/data-target="(view-[^"]+)"\s+data-title="([^"]*)"/g)) { if (!m.has(x[1])) m.set(x[1], []); m.get(x[1]).push(x[2]); }
  for (const x of html.matchAll(/id="(view-[a-z0-9-]+)"/g)) if (!m.has(x[1])) m.set(x[1], []);
  return m;
}
const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
function resolverVista(v) {
  if (!v) return { pagina: 'index.html', hash: '' };
  if (/\.html/.test(v)) { const [p, h] = v.split('#'); return { pagina: p.replace(/^\//, ''), hash: h || '' }; }
  const menu = vistasDelMenu(), id = v.replace(/^#/, '');
  if (menu.has(id)) return { pagina: 'index.html', hash: id };
  if (menu.has('view-' + id)) return { pagina: 'index.html', hash: 'view-' + id };
  const t = sinTildes(v); for (const [k, tit] of menu) if (tit.some(x => sinTildes(x) === t)) return { pagina: 'index.html', hash: k };
  if (/^[a-z]\/|^view-/.test(id)) return { pagina: 'index.html', hash: id };   // p. ej. #b/ID (QR de bodega)
  throw new Error(`No reconozco la vista «${v}». Usa --listar para ver las disponibles.`);
}

// ---------------- servidor local con las exclusiones de Hosting ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.gif': 'image/gif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.xml': 'application/xml' };
function servidor() {
  const reglas = leerIgnore(RAIZ), motivos = new Map();
  const srv = http.createServer((req, res) => {
    let rel; try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, ''); } catch (e) { res.writeHead(400); return res.end(); }
    if (!rel) rel = 'index.html';
    const abs = path.resolve(RAIZ, rel);
    if (!abs.startsWith(RAIZ + path.sep)) { res.writeHead(403); return res.end(); }
    const excl = excluidoPor(rel, reglas);
    let existe = false; try { existe = fs.statSync(abs).isFile(); } catch (e) { existe = false; }
    if (existe && !excl) { res.writeHead(200, { 'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' }); return fs.createReadStream(abs).pipe(res); }
    if (!path.extname(rel)) { res.writeHead(200, { 'Content-Type': MIME['.html'] }); return fs.createReadStream(path.join(RAIZ, 'index.html')).pipe(res); }   // rewrite ** → index.html
    const motivo = existe ? `existe en el repo pero Hosting lo excluye («${excl}» en hosting.ignore)` : 'no existe';
    motivos.set('/' + rel, motivo); res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 ' + motivo);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, puerto: srv.address().port, motivos })));
}

// ---------------- Firebase simulado ----------------
/** Nombres que la app importa de cada módulo del SDK (para exportarlos todos, aunque alguno no esté simulado). */
function importsFirebase() {
  const out = {}; let archivos = git('ls-files -- "*.js" "*.html"').split('\n').filter(Boolean);
  if (!archivos.length) archivos = fs.readdirSync(RAIZ).filter(f => /\.(js|html)$/.test(f));
  for (const f of archivos) {
    if (/^(tests|tools|functions|backups|\.rollbacks)\//.test(f)) continue;
    let s; try { s = fs.readFileSync(path.join(RAIZ, f), 'utf8'); } catch (e) { continue; }
    for (const m of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']https:\/\/www\.gstatic\.com\/firebasejs\/[^/]+\/firebase-([a-z-]+)\.js["']/g)) {
      const mod = m[2]; out[mod] = out[mod] || new Set();
      m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean).forEach(n => out[mod].add(n));
    }
  }
  return out;
}
function clavesSimuladas(fsmemSrc, falsoSrc) {
  const w = { __FBF_CONFIG: {} }, mod = { exports: {} };
  new Function('module', 'setImmediate', fsmemSrc)(mod, setImmediate); w.__FSMEM = mod.exports;
  const ss = { getItem: () => null, setItem() {}, removeItem() {} };
  new Function('window', 'sessionStorage', falsoSrc)(w, ss);
  const k = {}; for (const m of ['app', 'auth', 'firestore', 'storage']) k[m] = Object.keys(w.__FBF[m]); return k;
}
function moduloFalso(mod, nombres) {
  const lado = { app: 'app', auth: 'auth', firestore: 'firestore', storage: 'storage' }[mod];
  const lineas = [`const F = (window.__FBF && window.__FBF[${JSON.stringify(lado || '')}]) || {};`,
    `const __falta = (n) => (...a) => { throw new Error('[verificar] firebase-${mod}: ' + n + ' no está simulado (tools/apoyo/firebase-falso.js)'); };`];
  [...nombres].sort().forEach(n => lineas.push(`export const ${n} = F.${n} !== undefined ? F.${n} : __falta(${JSON.stringify(n)});`));
  return lineas.join('\n');
}

// ---------------- revisión de una página ----------------
async function desborde(page) {
  return page.evaluate(() => {
    const w = window.innerWidth, sw = document.documentElement.scrollWidth, hay = sw > w + 1;
    if (!hay) return { hay: false, scrollWidth: sw, innerWidth: w, culpables: [] };
    const sel = (e) => e.id ? '#' + e.id : e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    const l = [];
    for (const e of document.querySelectorAll('body *')) {
      const r = e.getBoundingClientRect(); if (!r.width || r.right <= w + 1) continue;
      const cs = getComputedStyle(e); if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none') continue;
      let p = e.parentElement, recortado = false; while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'hidden' || o === 'auto' || o === 'scroll' || o === 'clip') { recortado = true; break; } p = p.parentElement; }
      if (!recortado) l.push({ sel: sel(e), derecha: Math.round(r.right), ancho: Math.round(r.width) });
    }
    l.sort((a, b) => b.derecha - a.derecha);
    return { hay: true, scrollWidth: sw, innerWidth: w, culpables: l.slice(0, 5) };
  });
}

async function local(o) {
  const salida = path.resolve(o.salida || path.join(os.tmpdir(), `verificar-${Date.now()}`)); fs.mkdirSync(salida, { recursive: true });
  const destino = resolverVista(o.vista);
  const datosRuta = path.resolve(RAIZ, o.datos), datos = macros(JSON.parse(fs.readFileSync(datosRuta, 'utf8')).colecciones || {});
  const email = `${o.rol}@verificar.test`;
  if (!datos.Usuarios || !datos.Usuarios[email]) { datos.Usuarios = datos.Usuarios || {}; datos.Usuarios[email] = { email, rol: o.rol }; }
  const fsmemSrc = fs.readFileSync(path.join(RAIZ, 'tests/apoyo/fsmem.js'), 'utf8'), falsoSrc = fs.readFileSync(path.join(__dirname, 'apoyo/firebase-falso.js'), 'utf8');
  const usados = importsFirebase(), simulados = clavesSimuladas(fsmemSrc, falsoSrc), modulos = {};
  for (const m of new Set([...Object.keys(usados), ...Object.keys(simulados)])) modulos[m] = moduloFalso(m, new Set([...(usados[m] || []), ...(simulados[m] || [])]));
  const noSimulados = Object.entries(usados).flatMap(([m, s]) => [...s].filter(n => !(simulados[m] || []).includes(n)).map(n => `firebase-${m}.${n}`));
  if (noSimulados.length) log('Aviso: la app importa funciones que el simulador no implementa (fallarán si se llaman): ' + noSimulados.join(', '));
  const sw = fs.readFileSync(path.join(RAIZ, 'sw.js'), 'utf8'), idx = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8'), ver = versiones(sw, idx);

  const { srv, puerto, motivos } = await servidor(), base = `http://127.0.0.1:${puerto}`;
  log(`Servidor local en ${base} (mismas exclusiones que Hosting). Salida: ${salida}`);
  const r = { herramienta: 'verificar', modo: 'local', fecha: new Date().toISOString(), rama: git('rev-parse --abbrev-ref HEAD'), commit: git('rev-parse --short HEAD'), version: ver,
    vista: o.vista || '', conInternet: !!o.conInternet, pagina: destino.pagina, hash: destino.hash, vistaFinal: null, ancho: o.ancho, alto: null, rol: o.rol, usuario: email, datos: path.relative(RAIZ, datosRuta),
    pasos: [], consola: { errores: [], avisos: 0 }, erroresPagina: [], erroresPorCdnBloqueado: [], recursos404: [], externosBloqueados: [], scrollHorizontal: false,
    escrituras: [], noSimulados, problemas: [], ok: false, salida };
  const alto = o.alto || (o.ancho <= 500 ? 844 : 900); r.alto = alto;
  const browser = await chromium.launch();
  const lineasConsola = [];
  try {
    const movil = o.ancho <= 500;
    const ctx = await browser.newContext({ viewport: { width: o.ancho, height: alto }, deviceScaleFactor: 1, hasTouch: movil, isMobile: movil, serviceWorkers: 'block', locale: 'es-CL', timezoneId: 'America/Santiago' });
    const externos = new Set();
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith(base) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
      const fb = /^https:\/\/www\.gstatic\.com\/firebasejs\/[^/]+\/firebase-([a-z-]+)\.js/.exec(u);
      if (fb) return route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: modulos[fb[1]] || moduloFalso(fb[1], new Set()) });
      if (o.conInternet && /^https:\/\/firestore\.googleapis\.com\//.test(u)) return route.fulfill({ status: 204, body: '' });   /* --con-internet: la cola ve conexión */
      externos.add(u.split('?')[0]); return route.abort('blockedbyclient');
    });
    const corrida = Date.now().toString(36);
    await ctx.addInitScript({ content: [
      `window.__FBF_CONFIG = ${JSON.stringify({ datos, usuario: { email, rol: o.rol, uid: 'uid-' + o.rol }, corrida })};`,
      `try { if (!localStorage.getItem('APP_VERSION') && ${JSON.stringify(ver.APP_VERSION)}) localStorage.setItem('APP_VERSION', ${JSON.stringify(ver.APP_VERSION)}); } catch (e) {}`,
      `(function(){ var module = { exports: {} }; var setImmediate = function (f) { return setTimeout(f, 0); };\n${fsmemSrc}\n;window.__FSMEM = module.exports; })();`,
      falsoSrc].join('\n') });
    const page = await ctx.newPage();
    const esExterno = (t, loc) => /ERR_BLOCKED_BY_CLIENT|net::ERR_FAILED/.test(t) || (loc && loc.url && !loc.url.startsWith(base) && /^https?:/.test(loc.url));
    page.on('console', (m) => {
      const t = m.type(), loc = m.location(), txt = m.text(); lineasConsola.push(`[${t}] ${txt}${loc && loc.url ? `  (${loc.url.replace(base, '')}:${loc.lineNumber})` : ''}`);
      if (t === 'error') { if (!esExterno(txt, loc) && !/Failed to load resource: the server responded with a status of 404/.test(txt)) r.consola.errores.push({ texto: txt.slice(0, 500), donde: loc && loc.url ? `${loc.url.replace(base, '')}:${loc.lineNumber}` : '' }); }
      else if (t === 'warning') r.consola.avisos++;
    });
    const CDN = /\b(Chart|XLSX|jspdf|jsPDF|Html5Qrcode|qrcode|QRCode|html5QrCode|phosphor)\b/;
    page.on('pageerror', (e) => { const x = { mensaje: String(e.message).slice(0, 500), pila: String(e.stack || '').split('\n').slice(0, 3).join(' | ').replace(new RegExp(base, 'g'), '') }; (CDN.test(x.mensaje) ? r.erroresPorCdnBloqueado : r.erroresPagina).push(x); lineasConsola.push('[pageerror] ' + x.mensaje); });
    page.on('response', (resp) => { const u = resp.url(); if (u.startsWith(base) && resp.status() >= 400) { const p = u.replace(base, '').split('?')[0]; r.recursos404.push({ url: u.replace(base, ''), status: resp.status(), motivo: motivos.get(p) || '' }); } });
    page.on('requestfailed', (q) => { const u = q.url(); if (u.startsWith(base)) r.recursos404.push({ url: u.replace(base, ''), status: 0, motivo: (q.failure() || {}).errorText || 'falló' }); });

    // --- abrir la vista ---
    await page.goto(`${base}/${destino.pagina}`, { waitUntil: 'load' });
    if (destino.pagina === 'index.html') {
      await page.waitForFunction(() => { const m = document.getElementById('main-app'); return location.pathname.endsWith('solicitar.html') || (m && getComputedStyle(m).display !== 'none' && document.body.dataset.userRole); }, null, { timeout: 20000 }).catch(() => log('Aviso: la app no mostró el panel principal en 20 s (¿login?).'));
      if (destino.hash && page.url().includes('index.html')) { await page.evaluate((h) => { if (location.hash !== '#' + h) location.hash = h; }, destino.hash); }
    } else if (destino.hash) await page.evaluate((h) => { location.hash = h; }, destino.hash);
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1800);
    r.vistaFinal = await page.evaluate(() => (location.pathname.split('/').pop() || 'index.html') + location.search + location.hash);
    if (destino.hash && !r.vistaFinal.endsWith('#' + destino.hash)) r.problemas.push(`Se pidió #${destino.hash} pero quedó en ${r.vistaFinal} (¿el rol ${o.rol} no tiene acceso?)`);

    // --- pasos ---
    let pasos = [{ accion: 'captura', nombre: 'vista' }];
    if (o.pasos) { const j = JSON.parse(fs.readFileSync(path.resolve(o.pasos), 'utf8')); pasos = pasos.concat(Array.isArray(j) ? j : (j.pasos || [])); }
    let n = 0;
    for (const p0 of pasos) {
      const p = macros(p0), acc = String(p.accion || p.tipo || '').toLowerCase(), t0 = Date.now();
      const nombre = String(p.nombre || acc).replace(/[^\w-]+/g, '-').slice(0, 40);
      const reg = { n: n, accion: acc, detalle: p.selector || p.texto || p.folio || p.vista || (p.ms ? p.ms + ' ms' : ''), ok: true, error: null, captura: null, scrollHorizontal: false, desborde: [] };
      const errAntes = r.erroresPagina.length;
      try {
        const loc = p.selector ? page.locator(p.selector).first() : null;
        switch (acc) {
          case 'captura': break;
          case 'click': await loc.click({ timeout: 8000 }); break;
          case 'escribir': if (loc) { await loc.click({ timeout: 8000 }); await loc.fill(''); } await page.keyboard.type(String(p.texto || ''), { delay: 20 }); break;
          case 'elegir': if (loc) await loc.selectOption({ label: String(p.texto || '') }); break;   /* <select>: elige la opción por su texto */
          case 'enter': if (loc) await loc.focus(); await page.keyboard.press('Enter'); break;
          case 'pistola': { if (loc) await loc.focus({ timeout: 8000 }); const sufijo = p.sufijo === undefined ? 'Enter' : p.sufijo; await page.keyboard.type(String(p.folio || p.texto || ''), { delay: 3 }); if (sufijo) await page.keyboard.press(sufijo); break; }
          case 'touch-scroll': case 'scroll': {
            const dy = Number(p.dy != null ? p.dy : 500), dx = Number(p.dx || 0);
            let x = o.ancho / 2, y = alto / 2; if (loc) { await loc.scrollIntoViewIfNeeded().catch(() => {}); const b = await loc.boundingBox(); if (b) { x = b.x + b.width / 2; y = b.y + Math.min(b.height / 2, alto / 2); } }
            const medir = () => page.evaluate(() => { window.__vfScroll = window.__vfScroll || new Map(); const m = { ventana: [window.scrollX, window.scrollY] }; let k = 0;
              document.querySelectorAll('*').forEach(e => { if ((e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1) && e.clientHeight > 0) { if (!e.__vfId) e.__vfId = 'e' + (++k) + Math.random().toString(36).slice(2, 6); const sel = e.id ? '#' + e.id : e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/)[0] : ''); m[e.__vfId] = [e.scrollLeft, e.scrollTop, sel]; } });
              return m; });
            const antes = await medir();
            if (movil) {   /* dedo real: touchStart → touchMove (20 pasos) → touchEnd; el gesto sintético de CDP no desplaza en headless */
              const cdp = await ctx.newCDPSession(page), maxY = alto * 0.6, maxX = o.ancho * 0.6;
              const vueltas = Math.max(1, Math.ceil(Math.abs(dy) / maxY), Math.ceil(Math.abs(dx) / maxX));
              const cx = Math.min(Math.max(x, 20), o.ancho - 20), cy = Math.min(Math.max(y, 20), alto - 20);
              for (let v = 0; v < vueltas; v++) {
                const sx = dx / vueltas, sy = dy / vueltas, x0 = Math.min(Math.max(cx + sx / 2, 5), o.ancho - 5), y0 = Math.min(Math.max(cy + sy / 2, 5), alto - 5);
                const pt = (k) => [{ x: Math.round(x0 - sx * k / 20), y: Math.round(y0 - sy * k / 20) }];
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(0) });
                for (let k = 1; k <= 20; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(k) }); await page.waitForTimeout(16); }
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(120);
              }
              await cdp.detach().catch(() => {});
            } else { await page.mouse.move(x, y); await page.mouse.wheel(dx, dy); }
            await page.waitForTimeout(300); const despues = await medir();
            reg.desplazado = Object.keys(despues).filter(k => antes[k] && (despues[k][0] !== antes[k][0] || despues[k][1] !== antes[k][1])).map(k => ({ elemento: k === 'ventana' ? 'ventana' : despues[k][2], dx: despues[k][0] - antes[k][0], dy: despues[k][1] - antes[k][1] }));
            if (!reg.desplazado.length) reg.aviso = 'el gesto no desplazó nada (¿no hay más contenido o el contenedor no responde al toque?)';
            break;
          }
          case 'esperar': if (p.selector) await page.waitForSelector(p.selector, { timeout: Number(p.ms) || 10000, state: p.estado || 'visible' }); else await page.waitForTimeout(Number(p.ms) || 500); break;
          case 'evaluar': { const v = await page.evaluate((js) => { try { return JSON.parse(JSON.stringify((0, eval)(js))); } catch (e) { return { error: String(e && e.message || e) }; } }, String(p.js || '')); reg.resultado = v; log('evaluar → ' + JSON.stringify(v).slice(0, 400)); break; }   /* v21.306: lee el estado de la página (solo para diagnosticar) */
          case 'vista': { const d = resolverVista(p.vista); await page.evaluate((h) => { location.hash = h; }, d.hash); break; }
          default: throw new Error('Acción desconocida: ' + acc);
        }
        await page.waitForTimeout(p.espera != null ? Number(p.espera) : (acc === 'captura' ? 0 : 600));
      } catch (e) { reg.ok = false; reg.error = String(e.message || e).split('\n')[0].slice(0, 300); r.problemas.push(`Paso ${n} (${acc} ${reg.detalle}): ${reg.error}`); }
      const d = await desborde(page).catch(() => ({ hay: false, culpables: [] }));
      reg.scrollHorizontal = d.hay; reg.desborde = d.culpables; if (d.hay) { reg.anchoContenido = d.scrollWidth; r.scrollHorizontal = true; }
      if (p.captura !== false) { const f = `${pad(n)}-${nombre}.png`; await page.screenshot({ path: path.join(salida, f), fullPage: !o.soloPantalla }).catch(e => { reg.error = reg.error || 'captura: ' + e.message; }); reg.captura = f; }
      reg.erroresNuevos = r.erroresPagina.length - errAntes; reg.ms = Date.now() - t0;
      r.pasos.push(reg); log(`paso ${n} ${acc} ${reg.detalle || ''} → ${reg.ok ? 'ok' : 'FALLA: ' + reg.error}${reg.scrollHorizontal ? ' · SCROLL HORIZONTAL' : ''}`); n++;
    }
    r.escrituras = await page.evaluate(() => (window.__FBF ? window.__FBF.escrituras.slice(-200) : [])).catch(() => []);
    r.externosBloqueados = [...new Set([...externos].map(u => new URL(u).host))].sort();
    r.externosDetalle = [...externos].sort();
  } finally { await browser.close(); srv.close(); }
  fs.writeFileSync(path.join(salida, 'consola.log'), lineasConsola.join('\n') + '\n');
  const vistos = new Set(); r.recursos404 = r.recursos404.filter(x => { const k = x.url + x.status; if (vistos.has(k)) return false; vistos.add(k); return true; });
  if (r.erroresPagina.length) r.problemas.push(`${r.erroresPagina.length} error(es) de página (JavaScript)`);
  if (r.consola.errores.length) r.problemas.push(`${r.consola.errores.length} error(es) en consola`);
  if (r.recursos404.length) r.problemas.push(`${r.recursos404.length} recurso(s) local(es) con error: ${r.recursos404.map(x => x.url).slice(0, 5).join(', ')}`);
  if (r.scrollHorizontal) r.problemas.push('Hay scroll horizontal de página en ' + r.pasos.filter(p => p.scrollHorizontal).map(p => 'paso ' + p.n).join(', '));
  r.ok = !r.problemas.length;
  return r;
}

// ---------------- producción (solo lectura) ----------------
async function produccion(o) {
  const salida = path.resolve(o.salida || path.join(os.tmpdir(), `verificar-prod-${Date.now()}`)); fs.mkdirSync(salida, { recursive: true });
  const r = { herramienta: 'verificar', modo: 'prod', fecha: new Date().toISOString(), url: PROD, sinRed: false, version: null, versionRepo: {}, recursos404: [], consola: { errores: [] }, erroresPagina: [], noDebenServirse: [], problemas: [], ok: false, salida };
  const prox = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch(prox ? { proxy: { server: prox } } : {});
  try {
    const ctx = await browser.newContext({ viewport: { width: o.ancho || 1280, height: 900 }, serviceWorkers: 'block', ignoreHTTPSErrors: false });
    const get = async (p) => { const resp = await ctx.request.get(PROD + p + (p.includes('?') ? '&' : '?') + '_v=' + Date.now(), { timeout: 15000, failOnStatusCode: false, maxRedirects: 3 }); return { status: resp.status(), tipo: resp.headers()['content-type'] || '', texto: await resp.text() }; };
    let sw;
    try { sw = await get('/sw.js'); } catch (e) { r.sinRed = true; r.problemas.push(`SIN RED: este entorno no llega a ${PROD} (${String(e.message).split('\n')[0]}). No se verificó producción.`); return r; }
    if (sw.status === 403 && !/javascript/.test(sw.tipo)) { r.sinRed = true; r.problemas.push(`SIN RED: el proxy de este entorno bloquea ${PROD} (HTTP 403). No se verificó producción.`); return r; }
    const idx = await get('/index.html'), sol = await get('/solicitar.html');
    r.version = { ...versiones(sw.texto, idx.texto), solicitar: versiones('', sol.texto).parametrosV };
    for (const ref of ['HEAD', 'origin/main']) { const s = git(`show ${ref}:sw.js`), i = git(`show ${ref}:index.html`); if (s) r.versionRepo[ref] = versiones(s, i); }
    const m = r.versionRepo['origin/main'];
    if (m && m.CACHE_NAME && r.version.CACHE_NAME !== m.CACHE_NAME) r.problemas.push(`Producción sirve ${r.version.CACHE_NAME} y origin/main tiene ${m.CACHE_NAME}`);
    const vs = Object.keys(r.version.parametrosV); if (vs.length > 1) r.version.avisoParametrosV = `index.html servido mezcla versiones en ?v=: ${vs.join(', ')}`;
    // archivos que NO deben servirse (Hosting reescribe lo inexistente a index.html: eso cuenta como «no servido»)
    for (const p of ['/reset-pwd.js', '/tools/verificar.js', '/tools/guardian.js', '/tools/auditoria-ux.js', '/tests/humo.js', '/firebase.json', '/firestore.rules', '/AGENTS.md', '/docs/DECISIONES.md', '/package.json', '/publish-release.js', '/serviceAccountKey.json']) {
      const x = await get(p).catch(e => ({ status: 0, tipo: '', texto: '', error: e.message }));
      const servido = x.status === 200 && !/text\/html/.test(x.tipo);
      r.noDebenServirse.push({ ruta: p, status: x.status, tipo: x.tipo.split(';')[0], servido });
      if (servido) r.problemas.push(`Producción SIRVE ${p} (debe estar en hosting.ignore)`);
    }
    // carga de la página (sin sesión: pantalla de ingreso)
    const page = await ctx.newPage();
    page.on('console', (mm) => { if (mm.type() === 'error') r.consola.errores.push(mm.text().slice(0, 400)); });
    page.on('pageerror', (e) => r.erroresPagina.push(String(e.message).slice(0, 400)));
    page.on('response', (resp) => { if (resp.status() >= 400) r.recursos404.push({ url: resp.url(), status: resp.status() }); });
    await page.goto(PROD + '/', { waitUntil: 'load', timeout: 30000 }); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1500);
    r.version.cargadaEnPagina = await page.evaluate(() => { const el = document.querySelector('script[src*="ingreso-rapido.js?v="]'); return el ? (el.getAttribute('src').match(/v=([\d.]+)/) || [])[1] : null; }).catch(() => null);
    await page.screenshot({ path: path.join(salida, 'prod-inicio.png'), fullPage: false }).catch(() => {});
    if (r.recursos404.length) r.problemas.push(`${r.recursos404.length} recurso(s) con error en producción`);
    if (r.erroresPagina.length) r.problemas.push(`${r.erroresPagina.length} error(es) de página en producción`);
    if (r.consola.errores.length) r.problemas.push(`${r.consola.errores.length} error(es) de consola en producción`);
  } finally { await browser.close(); }
  r.ok = !r.problemas.length;
  return r;
}

// ---------------- principal ----------------
(async () => {
  let o; try { o = args(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (o.ayuda) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\* ?/, '')); return; }
  if (o.listar) { for (const [k, t] of vistasDelMenu()) console.log(k.padEnd(28) + t.join(' · ')); return; }
  let r;
  try { r = o.prod ? await produccion(o) : await local(o); }
  catch (e) { console.error('[verificar] No se pudo completar: ' + (e.stack || e.message)); process.exit(2); }
  try { fs.writeFileSync(path.join(r.salida, 'resumen.json'), JSON.stringify(r, null, 2)); } catch (e) { /* sin carpeta */ }
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.sinRed ? 2 : (r.ok ? 0 : 1));
})();
