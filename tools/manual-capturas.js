#!/usr/bin/env node
/* tools/manual-capturas.js — genera las imágenes del Manual del Visor (manual/img/*.webp, ≤ 120 KB c/u; DECISIONES 4.350).
   Uso:  node tools/manual-capturas.js --capturar [carpeta]   corre tools/verificar.js con los pasos tests/fixtures/pasos/*.json (datos de ejemplo)
         node tools/manual-capturas.js --convertir [carpeta]  convierte a webp las capturas elegidas en MAPA (necesita ImageMagick `convert`; sin red)
   Para una función nueva: agrega pasos en tests/fixtures/pasos/manual-*.json, una corrida en CORRIDAS y sus pantallas en MAPA, y su guía en manual/guias.js. */
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const RAIZ = path.resolve(__dirname, '..'), SAL = path.join(RAIZ, 'manual', 'img');
// [nombre de carpeta, vista, pasos, ancho]
const CORRIDAS = [
  ['isoc', 'view-movimientos', 'ingresos-sin-oc', 1280], ['reg', 'view-regularizacion', 'manual-regularizacion', 1280],
  ['ubi', 'view-bodegas', 'ubicar', 1280], ['ubi390', 'view-bodegas', 'ubicar', 390],
  ['pdu', 'view-bodegas', 'punto-de-uso', 1280], ['pdu390', 'view-bodegas', 'punto-de-uso', 390],
  ['prest', 'view-actas-entrega', 'actas-prestamo', 1280], ['exist', 'view-inventario', 'existencias-lote-oc', 1280],
  ['otra', 'view-seguimiento-oc', 'manual-otra-guia', 1280], ['ent', 'view-solicitudes-insumos', 'manual-entrega-etiquetas', 1280],
  ['bul', 'view-bultos', 'bultos-pistola', 1280], ['bul2', 'view-bultos', 'manual-etiqueta-recepcion', 1280],
  ['sol', 'solicitar.html', 'manual-pedir-unidad', 390]];
// destino (sin extensión) → [carpeta, captura sin número ni .png, recorte opcional 'AxB+X+Y']
const MAPA = {
  'ingresos-sin-oc-1': ['isoc', 'motivo-cenabast'], 'ingresos-sin-oc-2': ['isoc', 'encabezado-listo'], 'ingresos-sin-oc-3': ['isoc', 'pistola-gtin-nuevo'],
  'ingresos-sin-oc-4': ['isoc', 'producto-1-lleno'], 'ingresos-sin-oc-5': ['isoc', 'producto-2-con-reparo'], 'ingresos-sin-oc-6': ['isoc', 'lista-con-2'], 'ingresos-sin-oc-7': ['isoc', 'confirmado'],
  'regularizacion-1': ['reg', 'vista'], 'regularizacion-2': ['reg', 'producto-lote'], 'regularizacion-3': ['reg', 'unidades-sueltas'], 'regularizacion-4': ['reg', 'cantidad-contada'],
  'ubicaciones-etiquetas-1': ['pdu', 'form-zona'], 'ubicaciones-etiquetas-2': ['ubi', 'form-mueble'], 'ubicaciones-etiquetas-3': ['ubi', 'repisa2-4-bandejas'], 'ubicaciones-etiquetas-4': ['ubi', 'bandeja1-2-espacios'], 'ubicaciones-etiquetas-5': ['ubi', 'vista-previa-etiquetas'],
  'ubicar-1': ['ubi', 'ubicar-inicio'], 'ubicar-2': ['ubi', 'leer-ubicacion'], 'ubicar-3': ['ubi', 'leer-gasa-origen'], 'ubicar-4': ['ubi', 'gasa-agregada'], 'ubicar-5': ['ubi', 'ubicado'],
  'ubicar-1-m': ['ubi390', 'ubicar-inicio'], 'ubicar-2-m': ['ubi390', 'leer-ubicacion'], 'ubicar-3-m': ['ubi390', 'leer-gasa-origen'], 'ubicar-4-m': ['ubi390', 'gasa-agregada'], 'ubicar-5-m': ['ubi390', 'ubicado'],
  'contar-reponer-1': ['pdu', 'contar-inicio'], 'contar-reponer-2': ['pdu', 'contado-9'], 'contar-reponer-3': ['pdu', 'revisar'], 'contar-reponer-4': ['pdu', 'consumo-y-borrador'],
  'contar-reponer-1-m': ['pdu390', 'contar-inicio'], 'contar-reponer-2-m': ['pdu390', 'contado-9'], 'contar-reponer-3-m': ['pdu390', 'revisar'], 'contar-reponer-4-m': ['pdu390', 'consumo-y-borrador'],
  'prestamos-otorgados-1': ['prest', 'emitir-entrega'], 'prestamos-otorgados-2': ['prest', 'motivo-prestamo'], 'prestamos-otorgados-3': ['prest', 'centro'], 'prestamos-otorgados-4': ['prest', 'prestamos-pendientes'],
  'existencias-lote-oc-1': ['exist', 'vista'], 'existencias-lote-oc-2': ['exist', 'modo-lote-sf-8'], 'existencias-lote-oc-3': ['exist', 'modo-oc-1030'], 'existencias-lote-oc-4': ['exist', 'ficha-gasa'], 'existencias-lote-oc-5': ['exist', 'ficha-llegadas'],
  'otra-guia-1': ['otra', 'orden-abierta'], 'otra-guia-2': ['otra', 'boton-otra-guia'], 'otra-guia-3': ['otra', 'ventana-recepcion'],
  'unidad-etiquetas-entrega-1-m': ['sol', 'elegir-cajas'], 'unidad-etiquetas-entrega-2': ['ent', 'compuerta'], 'unidad-etiquetas-entrega-3': ['ent', 'como-va-empacado'],
  'etiqueta-recepcion-1': ['bul', 'vista'], 'etiqueta-recepcion-2': ['bul2', 'vista-previa', '740x190+280+120']
};
const lista = (d, n) => { const f = fs.readdirSync(d).filter(x => x.endsWith('.png') && x.replace(/^\d+-/, '') === n + '.png').sort(); return f[f.length - 1]; };
const modo = process.argv[2], dir = path.resolve(process.argv[3] || path.join(RAIZ, '.manual-raw'));
if (modo === '--capturar') {
  fs.mkdirSync(dir, { recursive: true });
  for (const [n, v, p, a] of CORRIDAS) { console.error('captura', n); spawnSync('node', [path.join(__dirname, 'verificar.js'), '--vista', v, '--pasos', path.join(RAIZ, 'tests/fixtures/pasos', p + '.json'), '--salida', path.join(dir, n), '--ancho', String(a), '--con-internet'], { stdio: ['ignore', 'ignore', 'inherit'] }); }
} else if (modo === '--convertir') {
  fs.mkdirSync(SAL, { recursive: true }); let total = 0;
  for (const [dest, [c, n, rec]] of Object.entries(MAPA)) {
    const f = fs.existsSync(path.join(dir, c)) && lista(path.join(dir, c), n); if (!f) { console.error('FALTA', dest, c, n); continue; }
    const out = path.join(SAL, dest + '.webp'); let q = 82;
    for (; q >= 40; q -= 8) { execFileSync('convert', [path.join(dir, c, f), ...(rec ? ['-crop', rec, '+repage'] : []), '-strip', '-quality', String(q), '-define', 'webp:method=6', out]); if (fs.statSync(out).size <= 120 * 1024) break; }
    total += fs.statSync(out).size;
  }
  console.log('imágenes:', Object.keys(MAPA).length, '· peso total KB:', Math.round(total / 1024));
} else { console.error('Uso: --capturar [carpeta] | --convertir [carpeta]'); process.exit(2); }
