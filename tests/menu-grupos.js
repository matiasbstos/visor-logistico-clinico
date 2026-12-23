/* Menú lateral por tarea (v21.370 · DECISIONES 4.402). Uso: node tests/menu-grupos.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), M = require('../menu-grupos.js'), G = require('../manual/guias.js');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), a = html.indexOf('id="app-sidebar"'), barra = html.slice(a, html.indexOf('</aside>', a));
const grupos = [...barra.matchAll(/data-grupo="([^"]+)">\s*<button[^>]*data-title="([^"]+)"/g)].map(m => ({ id: m[1], t: m[2] }));
let ok = 0, mal = 0; const t = (n, f) => { try { f(); ok++; console.log('OK   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
t('ocho grupos, y los seis del Manual se llaman igual', () => { assert.strictEqual(grupos.length, 8); G.AREAS.forEach(x => assert.ok(grupos.some(g => g.t === x.n), x.n)); });
t('ningún grupo muestra más de 7 opciones', () => barra.split('data-grupo="').slice(1).forEach(b => { const n = (b.split('</div></div>')[0].match(/<a [^>]*class="menu-item[^>]*>/g) || []).filter(x => !/data-pausa|solicitud-insumos"/.test(x)).length; assert.ok(n >= 2 && n <= 7, b.slice(0, 12) + ' ' + n); }));
t('no se perdió ninguna opción y ninguna está dos veces', () => {
  const v = [...barra.matchAll(/data-target="([^"]+)"(?![^>]*erp-panel)/g)].map(m => m[1]).filter(x => x !== 'view-erp-adquisiciones'); assert.deepStrictEqual(v.filter((x, i) => v.indexOf(x) !== i), []);
  'view-panel view-inventario view-salud-inventario view-toma-inventario view-tendencias view-donde-esta view-inventario-semanal view-bultos view-fotos view-etiquetas view-tags-conteo view-bodegas view-movimientos view-regularizacion view-transferencias view-ubicar view-punto-uso view-actas-entrega view-distribucion-centros view-pendientes-entrega view-solicitud-insumos view-solicitudes-insumos view-transitoria view-bitacora-oc view-sustituciones view-duplicados view-oxigeno view-ajustes view-historial view-auditoria view-bandejas view-compras view-ingreso-rapido view-compras-agiles view-correos view-seguimiento-oc view-proveedores view-adquisiciones view-informes view-usuarios view-manual view-errores view-equipo-agentes view-configuracion'.split(' ').forEach(x => assert.ok(v.includes(x), x));
  assert.strictEqual((barra.match(/data-erp-panel=/g) || []).length, 5); });
t('«Accesos» sale del menú: cada uno existe en la barra', () => { assert.ok(M.ACCESOS.length <= 10); M.ACCESOS.forEach(s => { const m = /^#(.+)$|data-target="([^"]+)"/.exec(s); assert.ok(barra.includes(m[1] ? `id="${m[1]}"` : `data-target="${m[2]}"`), s); }); assert.ok(/id="quick-access-menu"[^>]*><\/div>/.test(html), 'sin una segunda lista escrita a mano'); });
t('suma de avisos', () => assert.deepStrictEqual([M.sumar(['4', ' 1 ', '', 'x']), M.sumar(['9+']), M.sumar([])], [5, 9, 0]));
console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
