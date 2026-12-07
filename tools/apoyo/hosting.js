/* Qué publica Firebase Hosting según firebase.json (hosting.public = "." y hosting.ignore). Lo usan tools/verificar.js y tools/guardian.js.
   No se publica (tools/** está en hosting.ignore). */
'use strict';
const fs = require('fs'), path = require('path');

/** Patrón glob de Hosting (estilo minimatch) → RegExp sobre la ruta relativa con «/». */
function globARegex(g) {
  let r = '', i = 0;
  while (i < g.length) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { if (g[i + 2] === '/') { r += '(?:.*/)?'; i += 3; } else { r += '.*'; i += 2; } continue; }
    if (c === '*') { r += '[^/]*'; i++; continue; }
    if (c === '?') { r += '[^/]'; i++; continue; }
    r += /[\\^$.|+()[\]{}]/.test(c) ? '\\' + c : c; i++;
  }
  return new RegExp('^' + r + '$');
}

function leerIgnore(raiz, texto) {
  const cfg = JSON.parse(texto != null ? texto : fs.readFileSync(path.join(raiz, 'firebase.json'), 'utf8'));
  const h = Array.isArray(cfg.hosting) ? cfg.hosting[0] : cfg.hosting;
  return ((h && h.ignore) || []).map(p => ({ patron: p, re: globARegex(p.replace(/^\.\//, '')) }));
}

/** Devuelve el patrón que excluye la ruta (o null si Hosting la publica). Una carpeta excluida excluye todo su contenido. */
function excluidoPor(rel, reglas) {
  const p = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  const partes = p.split('/');
  for (let k = 1; k <= partes.length; k++) {
    const pre = partes.slice(0, k).join('/');
    for (const r of reglas) if (r.re.test(pre)) return r.patron;
  }
  return null;
}

module.exports = { globARegex, leerIgnore, excluidoPor };
