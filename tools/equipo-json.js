#!/usr/bin/env node
/* tools/equipo-json.js — genera agentes/equipo.json (lo que lee la vista «Equipo de agentes» del Visor, solo superadmin) desde:
   .claude/agents/*.md (nombre, rol, «pídele cuando…», modelo) · docs/EQUIPO_AGENTES.md (equipo y personaje) · docs/BITACORA_AGENTES.json (últimas tareas).
   Uso: node tools/equipo-json.js [--revisar]   (--revisar no escribe: sale con 1 si el archivo está desactualizado).
   tools/ y .claude/ no se publican; agentes/equipo.json sí (no tiene secretos). No va al precache del service worker. */
'use strict';
const fs = require('fs'), path = require('path');
const RAIZ = path.resolve(__dirname, '..');
const leer = (r) => fs.readFileSync(path.join(RAIZ, r), 'utf8').replace(/\r\n/g, '\n');
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
const RANGO = { wiggins: 'coordinador', mycroft: 'coordinador', hannibal: 'coordinador', leonard: 'coordinador', sherlock: 'fiscalizador', lestrade: 'fiscalizador', watson: 'fiscalizador', hudson: 'apoyo', irene: 'apoyo', molly: 'fiscalizador' };
const EJEMPLOS = {
  wiggins: 'Wiggins, ¿qué agentes y qué modelo uso para este pedido, sin gastar de más?', hannibal: 'Hannibal, arma el plan para agregar préstamos entre centros.', face: 'Face, revisa que la pantalla nueva se vea igual que el resto.',
  ba: 'Convoca a B.A. para revisar que Ingresos sin OC no duplique stock.', murdock: 'Murdock, busca cómo otros hospitales rotulan las cajas de sueros.', decker: 'Decker, ataca la página pública de solicitudes antes de publicar.',
  frankie: 'Frankie, ¿qué se pierde si se corta el internet en medio del conteo?', amy: 'Amy, revisa el cambio completo antes de publicar.', leonard: 'Leonard, reparte el cambio de ubicaciones entre el equipo Big Bang.',
  sheldon: 'Sheldon, ¿el código de barras del fabricante sirve para la trazabilidad por lote?', howard: 'Howard, la pistola no lee esta etiqueta: ¿qué cambiamos?', raj: 'Raj, calcula el stock mínimo de guantes para el invierno.',
  penny: 'Penny, ¿cuántos toques toma contar una ubicación con guantes?', bernadette: 'Bernadette, revisa FEFO y vencimientos del carro de paro.', stuart: 'Stuart, busca productos duplicados en el catálogo de guantes.',
  fowler: 'Fowler, revisa que el ajuste por conteo cuadre con el contable.', mycroft: 'Mycroft, ¿cómo está el tablero: ramas, versiones y trabajo sin subir?', sherlock: 'Sherlock, reproduce el error de scroll en Ingresos y muéstrame capturas.',
  lestrade: 'Lestrade, compara mi pedido con lo entregado: ¿publicamos?', watson: 'Watson, confirma que la versión nueva ya está en sarinventario.web.app.', hudson: 'Hudson, ¿qué errores se repitieron esta semana y cómo los automatizamos?',
  irene: 'Irene, deja la guía de Ubicar al día con la función nueva.', kripke: 'Kripke, ¿cuántos días dura el limpiador de piso en la bodega de aseo y cuánto pido para 60 días?',
  leslie: 'Leslie, ¿estos dos guantes son el mismo producto? Si lo son, únelos sin perder stock.', molly: 'Molly, evalúa a los agentes de hoy: ¿cumplieron el encargo con evidencia?',
  tawnia: 'Tawnia, busca cómo muestran otros las alertas de vencimiento y guárdalo en el tablero.'
};
const PALABRAS = {
  wiggins: 'tokens ahorro presupuesto modelo encargo límite sesión', hannibal: 'plan pasos riesgos cambio grande decisiones', face: 'diseño ux ui pantalla visual botón identidad solape teléfono', ba: 'stock inventario descuento doble transacción movimiento carrera duplicar',
  murdock: 'investigar web norma referencia fuente gs1 iso sap', decker: 'seguridad reglas xss firestore página pública datos expuestos', frankie: 'internet conexión cola caché service worker borrador offline', amy: 'revisión diff publicar sintaxis lógica',
  leonard: 'bodega proceso recepción ubicación picking despacho devolución logística', sheldon: 'norma trazabilidad gs1 lote vencimiento código correlativo barras', howard: 'pistola lector zebra etiqueta impresión código barras qr datamatrix',
  raj: 'consumo mínimo reposición pedido compra campaña invierno abc cobertura desabastecimiento', penny: 'terreno bodega guantes pasos toques teléfono rápido orden físico', bernadette: 'medicamento farmacia fefo vencimiento frío controlado dau carro de paro bandeja suero',
  stuart: 'catálogo producto duplicado categoría unidad empaque caja foto nombre mercado público', fowler: 'auditoría conteo toma ajuste conciliación contable saldo exactitud', mycroft: 'tablero ramas pr versión pendientes estado choques duplicado',
  sherlock: 'reproducir error captura prueba playwright demostrar funciona bug', lestrade: 'cumplimiento pedido entregado publicar lista oc decisiones reglas versión', watson: 'producción despliegue sitio versión acta publicado',
  hudson: 'lecciones errores repetidos guardian mapa funciones regla automática', irene: 'manual guía capturas pasos texto bodega ayuda', kripke: 'tendencia consumo proyección compra frecuencia rotación días dura excel semanal',
  leslie: 'duplicado repetido unir fusionar ficha producto igual catálogo crear', molly: 'evaluar agente veredicto evidencia presupuesto aprobado rechazado',
  tawnia: 'pinterest referencia inspiración tablero visual identidad diseño estilo'
};
function construir() {
  const doc = leer('docs/EQUIPO_AGENTES.md'), equipos = {}, personajes = {}, orden = [];
  let eq = '';
  doc.split('\n').forEach(l => {
    const h = l.match(/^# Equipo (?:de agentes: |logístico: |fiscalizador: )(.+)$/);
    if (h) { eq = h[1].trim(); return; }
    const m = l.match(/^\| \*\*([^*]+)\*\* \| ([^|]+) \|/);
    if (m && eq) { const k = norm(m[1]).replace(/^mrs/, ''); equipos[k] = eq; personajes[k] = m[2].trim(); orden.push(k); }
  });
  const bit = JSON.parse(leer('docs/BITACORA_AGENTES.json')).agentes || {};
  const ids = fs.readdirSync(path.join(RAIZ, '.claude/agents')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).sort();
  const agentes = ids.map(id => {
    const t = leer('.claude/agents/' + id + '.md'), fm = (t.match(/^---\n([\s\S]*?)\n---/) || [, ''])[1];
    const g = (k) => ((fm.match(new RegExp('^' + k + ':\\s*(.+)$', 'm')) || [, ''])[1]).trim();
    const d = g('description'), nom = (d.match(/«([^»]+)»/) || [, id])[1];
    const m = d.match(/—\s*(.*?)\.?\s+((?:Úsal[oa]|Úsalo)\b.*)$/);
    const rol = (m ? m[1] : d.replace(/^«[^»]+»\s*(\([^)]*\)\s*)?—\s*/, '')).trim();
    const pide = (m ? m[2] : '').replace(/^Úsal[oa]\s+/, '').replace(/\s*También al .*$/, '').trim();
    const per = personajes[id] || ((d.match(/»\s*\(([^)]+)\)/) || [, ''])[1]);
    const todas = (bit[id] || []).slice().sort((a, b) => b.fecha.localeCompare(a.fecha)), tareas = todas.slice(0, 10);
    const revisiones = { aprobado: 0, observado: 0, rechazado: 0 }; todas.forEach(t => { if (revisiones[t.resultado] != null) revisiones[t.resultado]++; });   /* veredicto de Molly */
    return { id, nombre: nom, personaje: per, equipo: equipos[id] || 'Generales', rango: RANGO[id] || 'especialista', rol, pideleCuando: pide, ejemplo: EJEMPLOS[id] || '', palabras: PALABRAS[id] || '', modelo: g('model') || 'según la tarea', tareas, revisiones };
  });
  agentes.sort((a, b) => { const i = (x) => orden.indexOf(x.id); return (i(a) < 0 ? 999 : i(a)) - (i(b) < 0 ? 999 : i(b)) || a.id.localeCompare(b.id); });
  const fechas = [].concat(...Object.values(bit)).map(x => x.fecha).sort();
  return { version: 1, actualizado: fechas.length ? fechas[fechas.length - 1] : '', agentes };
}
function aTexto(o) { return JSON.stringify(o, null, 1) + '\n'; }
module.exports = { construir, aTexto };
if (require.main === module) {
  const destino = path.join(RAIZ, 'agentes/equipo.json'), nuevo = aTexto(construir());
  if (process.argv.includes('--revisar')) { let a = ''; try { a = fs.readFileSync(destino, 'utf8').replace(/\r\n/g, '\n'); } catch (e) { /* falta */ } process.exit(a === nuevo ? 0 : 1); }
  fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, nuevo); console.log('agentes/equipo.json: ' + JSON.parse(nuevo).agentes.length + ' agentes');
}
