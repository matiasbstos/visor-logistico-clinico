/* Manual del Visor (v21.366 · DECISIONES 4.397): que siga siendo corto, claro y sin enlaces rotos. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const R = path.join(__dirname, '..'), { AREAS, GUIAS, PUESTA } = require('../manual/guias.js'), M = require('../manual/manual.js');
const html = fs.readFileSync(path.join(R, 'index.html'), 'utf8'), vista = v => v === 'view-regularizacion' || html.includes(`id="${v}"`);
let ok = 0, mal = 0;
const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
t('la portada tiene 6 áreas o menos y ninguna queda vacía', () => { assert.ok(AREAS.length <= 6); AREAS.forEach(a => assert.ok(GUIAS.some(g => g.categoria === a.n), a.n)); GUIAS.forEach(g => assert.ok(AREAS.some(a => a.n === g.categoria), g.id)); });
t('cada guía dice qué ofrece (2 o 3 frases), tiene hasta 6 pasos y textos cortos', () => GUIAS.forEach(g => {
  assert.ok(Array.isArray(g.ofrece) && g.ofrece.length >= 2 && g.ofrece.length <= 3, g.id + ': ofrece'); assert.ok(g.resumen.length <= 90, g.id + ': resumen'); assert.ok(g.pasos.length >= 2 && g.pasos.length <= 6, g.id + ': pasos');
  g.pasos.forEach(p => { assert.ok(p.t.length <= 50, g.id + ': ' + p.t); assert.ok(p.x.length <= 260, `${g.id}: «${p.t}» tiene ${p.x.length} letras`); }); }));
t('sin palabras técnicas en lo que se lee (van en «claves»)', () => { const mala = /\b(at[oó]mic\w*|idempotente|SKUs?|LPN|kardex|Firestore|script v\d|hu[eé]rfan\w*|multi-\w+|transacci[oó]n|sobregiros?)\b/i;
  GUIAS.forEach(g => [g.titulo, g.resumen, ...g.ofrece, ...g.pasos.map(p => p.t + ' ' + p.x)].forEach(x => { const m = mala.exec(x.replace('«Rectificar sobregiro»', '')); assert.ok(!m, g.id + ': ' + (m && m[0])); })); });
t('todas las pantallas e imágenes citadas existen', () => { GUIAS.forEach(g => { [g.vistaPrincipal, ...(g.vistas || [])].filter(Boolean).forEach(v => assert.ok(vista(v), g.id + ' → ' + v)); g.pasos.forEach(p => [p.img, p.img390].filter(Boolean).forEach(i => assert.ok(fs.existsSync(path.join(R, 'manual/img', i)), i))); }); });
t('Seguimiento, Correos, Proveedores y Bitácora abren su propia guía', () => [['view-seguimiento-oc', 'seguimiento-oc'], ['view-correos', 'correos-por-atender'], ['view-proveedores', 'proveedores-correo'], ['view-bitacora-oc', 'conectar-correo']].forEach(([v, id]) => assert.strictEqual(M.resolverPorVista(v, GUIAS).principal.id, id)));
t('los términos técnicos se siguen encontrando', () => [['kardex', 'kardex-trazable'], ['LPN', 'etiqueta-recepcion'], ['sobregiro', 'rectificar-sobregiro'], ['cascada', 'etiquetas-impresas-anular'], ['token', 'conectar-correo']].forEach(([q, id]) => assert.ok(M.filtrarGuias(GUIAS, q).some(g => g.id === id), q)));
t('puesta en marcha: tareas con guía y pantalla válidas, y el avance se cuenta bien', () => { const T = PUESTA.etapas.flatMap(e => e.t); assert.ok(T.length <= 6); assert.strictEqual(new Set(T.map(x => x.id)).size, T.length); T.forEach(x => { assert.ok(vista(x.vista), x.vista); assert.ok(GUIAS.some(g => g.id === x.guia), x.guia); });
  assert.deepStrictEqual([M.avancePuesta(PUESTA, []).hechas, M.avancePuesta(PUESTA, []).siguiente.id], [0, T[0].id]); const f = M.avancePuesta(PUESTA, T.map(x => x.id).concat('otra')); assert.deepStrictEqual([f.hechas, f.siguiente], [T.length, null]); assert.strictEqual(M.avancePuesta(PUESTA, null).hechas, 0); });
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
