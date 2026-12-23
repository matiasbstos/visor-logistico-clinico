/* Avisos en el computador (v21.367 · DECISIONES 4.399). Sin red. Uso: node tests/avisos-pc.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), A = require('../avisos-pc.js'), IP = require('../inicio-pendientes.js');
let ok = 0, mal = 0; const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const c = (id, x) => ({ de: 'Proveedor Demo', asunto: 'Consulta OC', estado: 'RESPONDER', prioridad: 2, respondieron: false, ultimo: { id, dir: 'RECIBIDO' }, ...x });
t('la primera vez no avisa de lo antiguo: lo da por visto', () => { const r = A.porAnunciar([c('a'), c('b')], null); assert.deepStrictEqual(r.nuevos, []); assert.deepStrictEqual(r.dichos, ['a', 'b']); });
t('avisa una sola vez y solo lo que pide algo o responde; lo informativo y lo propio no', () => {
  const l = [c('a'), c('n1'), c('n2', { estado: 'ESPERANDO', respondieron: true }), c('i', { estado: 'INFORMATIVO' }), c('mio', { ultimo: { id: 'mio', dir: 'ENVIADO' } }), c('r', { estado: 'RESUELTO' })];
  const r = A.porAnunciar(l, ['a']); assert.deepStrictEqual(r.nuevos.map(x => x.ultimo.id), ['n1', 'n2']); assert.deepStrictEqual(A.porAnunciar(l, r.dichos).nuevos, []); });
t('un solo aviso aunque lleguen varios, sin el texto del correo', () => {
  assert.strictEqual(A.mensaje([]), null); assert.strictEqual(A.mensaje([c('a', { prioridad: 1, pide: 'SECRETO' })]).titulo, 'Para hoy: Proveedor Demo'); assert.strictEqual(A.mensaje([c('a', { respondieron: true })]).tab, 'RESPONDIERON');
  const m = A.mensaje([c('a', { prioridad: 1, pide: 'SECRETO' }), c('b'), c('d')]); assert.strictEqual(m.titulo, '3 correos nuevos por atender'); assert.ok(m.texto.startsWith('1 para hoy.') && !/SECRETO/.test(JSON.stringify(m))); });
t('Inicio: los correos tienen su número y, sin datos, «…» y no 0', () => { assert.ok(IP.filas({}).correos.every(x => x.n === null)); assert.deepStrictEqual(IP.filas({ correos: { hoy: 6, respondieron: 4, total: 22 } }).correos.map(x => x.n), [6, 4, 22]); });
t('minimizado solo se revisa si la persona lo activó, y sin cambios no se lee Firestore', () => { const s = fs.readFileSync(path.join(__dirname, '../correos-bandeja.js'), 'utf8'); assert.ok(/visibilityState !== 'visible'\) \{ if \(window\.SAR_AvisosPC && window\.SAR_AvisosPC\.encendido\(\)\) enFondo\(\); return; \}/.test(s)); assert.ok(/r\.ultima !== ultima\) await cargar/.test(s)); });
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
