/* Extrae el texto de una función de script.js (que es un módulo del navegador) para probarla en Node con Firestore en memoria.
   extraer(src, marca) → texto desde la marca hasta la llave que cierra el cuerpo de la función. */
function cierre(src, i) {   // i = índice de la '{' que abre; devuelve el índice de la '}' que la cierra
  let dep = 0; const pila = [];   // pila de contextos de plantilla
  for (let k = i; k < src.length; k++) {
    const c = src[k], n = src[k + 1];
    if (c === '/' && n === '/') { k = src.indexOf('\n', k); if (k < 0) return -1; continue; }
    if (c === '/' && n === '*') { k = src.indexOf('*/', k + 2) + 1; continue; }
    if (c === '"' || c === "'") { for (k++; k < src.length && src[k] !== c; k++) if (src[k] === '\\') k++; continue; }
    if (c === '`') { k = plantilla(src, k + 1); continue; }
    if (c === '/' && /[=(,:;!&|?{}\n]\s*$/.test(src.slice(Math.max(0, k - 20), k))) {   // literal de expresión regular
      let clase = false; for (k++; k < src.length; k++) { const x = src[k]; if (x === '\\') { k++; continue; } if (x === '[') clase = true; else if (x === ']') clase = false; else if (x === '/' && !clase) break; }
      continue;
    }
    if (c === '{') dep++;
    else if (c === '}') { dep--; if (dep === 0) return k; }
  }
  return -1;
  function plantilla(s, k) {   // k = primer carácter dentro de la plantilla; devuelve el índice de la ` que cierra
    for (; k < s.length; k++) {
      if (s[k] === '\\') { k++; continue; }
      if (s[k] === '`') return k;
      if (s[k] === '$' && s[k + 1] === '{') { const fin = cierre(s, k + 1); k = fin; }
    }
    return k;
  }
}
function extraer(src, marca) {
  src = src.replace(/\r\n/g, '\n');
  marca = marca.replace(/\r\n/g, '\n');
  const ini = src.indexOf(marca); if (ini < 0) throw new Error('No encontré: ' + marca.slice(0, 60));
  let k = src.indexOf('(', ini), dep = 0;
  for (; k < src.length; k++) { if (src[k] === '(') dep++; else if (src[k] === ')') { dep--; if (dep === 0) break; } }
  const abre = src.indexOf('{', k); const fin = cierre(src, abre);
  if (fin < 0) throw new Error('Sin cierre: ' + marca.slice(0, 60));
  return src.slice(ini, fin + 1);
}
module.exports = { extraer, cierre };
