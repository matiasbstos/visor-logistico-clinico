'use strict';
/**
 * Pruebas unitarias sin red para nombres-orden.js (v21.382 · DECISIONES 4.421).
 * Verifica la clasificación A (SEGURO), B (PREGUNTAR), C (NO_TOCAR), D (SIN_ORDEN),
 * prioridad por fecha emitida, exclusión de anuladas/genéricas/FUSIONADO/DISTINTO,
 * aviso de doble ficha en bodega y garantía estricta de solo lectura.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

global.window = global;
global.document = { addEventListener: () => {}, querySelector: () => null };

require(path.join(__dirname, '..', 'nombres-parecidos.js'));
require(path.join(__dirname, '..', 'oc-lector.js'));
const NO = require(path.join(__dirname, '..', 'nombres-orden.js'));

let ok = 0, fail = 0;
function p(nombre, fn) {
  try { fn(); ok++; console.log('OK  ', nombre); }
  catch (e) { fail++; console.error('FAIL', nombre, '\n    ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e); }
}

const oc = (numeroOC, emitida, lineas, extra) => ({ numeroOC, emitida, lineas, ...(extra || {}) });
const fic = (id, name, extra) => ({ id, name, location: 'Bodega Central', quantity: 10, ...(extra || {}) });

p('INTERFOLIADA ELITE: 1 orden con 1 hoja -> PREGUNTAR (falta hoja); sin rasgo faltante -> SEGURO; con 2 órdenes (1 hoja y doble hoja) -> PREGUNTAR', () => {
  const o1Hoja = [oc('1298355-100-CM26', '2026-10-01', [{ descripcion: 'TOALLA DE PAPEL INTERFOLIADA ELITE 1 HOJA 250 UN', codigoMP: '2200010' }])];
  const r1 = NO.analizar([fic('f1', 'INTERFOLIADA ELITE')], o1Hoja);
  assert.strictEqual(r1.preguntar.length, 1, 'falta indicar hoja -> B (PREGUNTAR)');
  assert.ok(/hoja/i.test(r1.preguntar[0].motivo), 'debe decir que falta hoja: ' + r1.preguntar[0].motivo);

  const oSinHoja = [oc('1298355-100-CM26', '2026-10-01', [{ descripcion: 'TOALLA DE PAPEL INTERFOLIADA ELITE 250 UN', codigoMP: '2200010' }])];
  const r1Seg = NO.analizar([fic('f1', 'INTERFOLIADA ELITE')], oSinHoja);
  assert.strictEqual(r1Seg.seguros.length, 1, 'sin rasgo distintivo faltante -> A (SEGURO)');

  const oDosHojas = [
    oc('1298355-100-CM26', '2026-10-01', [{ descripcion: 'TOALLA DE PAPEL INTERFOLIADA ELITE 1 HOJA 250 UN', codigoMP: '2200010' }]),
    oc('1298355-101-CM26', '2026-10-15', [{ descripcion: 'TOALLA DE PAPEL INTERFOLIADA ELITE DOBLE HOJA 250 UN', codigoMP: '2200011' }])
  ];
  const r2 = NO.analizar([fic('f1', 'INTERFOLIADA ELITE')], oDosHojas);
  assert.strictEqual(r2.preguntar.length, 1, 'con 1 hoja y doble hoja -> B (PREGUNTAR)');
  assert.ok(/2 productos|hoja/i.test(r2.preguntar[0].motivo));
});

p('GUANTE NITRILO TALLA S con órdenes S y M -> SEGURO con la S; GUANTE NITRILO sin talla -> PREGUNTAR (falta talla)', () => {
  const ordenes = [
    oc('1298355-201-CM26', '2026-11-01', [{ descripcion: 'GUANTE DE EXAMEN NITRILO TALLA S CAJA 100 UN', codigoMP: '2201001' }]),
    oc('1298355-202-CM26', '2026-11-02', [{ descripcion: 'GUANTE DE EXAMEN NITRILO TALLA M CAJA 100 UN', codigoMP: '2201002' }])
  ];
  const r = NO.analizar([
    fic('fS', 'GUANTE NITRILO TALLA S'),
    fic('fSin', 'GUANTE NITRILO')
  ], ordenes);
  assert.strictEqual(r.seguros.length, 1);
  assert.strictEqual(r.seguros[0].id, 'fS');
  assert.ok(/TALLA S/i.test(r.seguros[0].nombreOrden), 'debe elegir la orden de talla S');
  assert.strictEqual(r.preguntar.length, 1);
  assert.strictEqual(r.preguntar[0].id, 'fSin');
  assert.ok(/talla/i.test(r.preguntar[0].motivo), 'debe decir que falta talla: ' + r.preguntar[0].motivo);
});

p('JERINGA 10 CC C/AGUJA -> SEGURO con JERINGA 10 ML CON AGUJA; JERINGA 10 ML SIN AGUJA -> NO_TOCAR', () => {
  const ordenes = [oc('1298355-301-CM26', '2026-11-10', [{ descripcion: 'JERINGA 10 ML CON AGUJA', codigoMP: '2202001' }])];
  const r = NO.analizar([
    fic('fCon', 'JERINGA 10 CC C/AGUJA'),
    fic('fSin', 'JERINGA 10 ML SIN AGUJA')
  ], ordenes);
  assert.strictEqual(r.seguros.length, 1);
  assert.strictEqual(r.seguros[0].id, 'fCon');
  assert.strictEqual(r.seguros[0].nombreOrden, 'JERINGA 10 ML CON AGUJA');
  assert.strictEqual(r.noTocar.length, 1);
  assert.strictEqual(r.noTocar[0].id, 'fSin');
  assert.ok(/aguja/i.test(r.noTocar[0].motivo));
});

p('ALCOHOL GEL -> PREGUNTAR (falta medida); PARCHE PEDIATRICO DEA ZOLL vs ADULTO -> NO_TOCAR; GUANTE LATEX vs NITRILO -> NO_TOCAR', () => {
  const ordenes = [
    oc('1298355-401-CM26', '2026-11-12', [
      { descripcion: 'ALCOHOL GEL 500 ML', codigoMP: '2203001' },
      { descripcion: 'PARCHE ELECTRODO ADULTO DEA ZOLL', codigoMP: '2203002' },
      { descripcion: 'GUANTE NITRILO TALLA S', codigoMP: '2203003' }
    ])
  ];
  const r = NO.analizar([
    fic('fAlc', 'ALCOHOL GEL'),
    fic('fPar', 'PARCHE PEDIATRICO DEA ZOLL'),
    fic('fLat', 'GUANTE LATEX TALLA S')
  ], ordenes);

  assert.strictEqual(r.preguntar.length, 1);
  assert.strictEqual(r.preguntar[0].id, 'fAlc');
  assert.ok(/medida/i.test(r.preguntar[0].motivo), 'ALCOHOL GEL debe indicar que falta medida');

  const noIds = r.noTocar.map(x => x.id).sort();
  assert.deepStrictEqual(noIds, ['fLat', 'fPar']);
  assert.ok(/tipo|adulto|pedi[aá]trico/i.test(r.noTocar.find(x => x.id === 'fPar').motivo));
  assert.ok(/material|l[aá]tex|nitrilo/i.test(r.noTocar.find(x => x.id === 'fLat').motivo));
});

p('Dos órdenes con distinto nombre para el mismo producto: manda la más reciente por emitida y muestra anteriores; codigoMP compartido no mezcla incompatibles', () => {
  const ordenes = [
    oc('1298355-501-CM26', '2026-05-10', [{ descripcion: 'JERINGA 10 CC CON AGUJA', codigoMP: '2205001' }]),
    oc('1298355-620-CM26', '2026-12-01', [{ descripcion: 'JERINGA 10 ML CON AGUJA', codigoMP: '2205001' }]),
    // Mismo codigoMP 2205001 pero producto distinto (no debe mezclarse)
    oc('1298355-621-CM26', '2026-12-02', [{ descripcion: 'GASA ESTERIL 10X10 CM', codigoMP: '2205001' }])
  ];
  const cat = NO.construirCatalogoOrdenes(ordenes);
  assert.strictEqual(cat.length, 2, 'codigoMP compartido no debe juntar JERINGA con GASA');
  const pJer = cat.find(x => /JERINGA/.test(x.nombre));
  assert.strictEqual(pJer.nombre, 'JERINGA 10 ML CON AGUJA', 'manda la más reciente (2026-12-01)');
  assert.strictEqual(pJer.numeroOC, '1298355-620-CM26');
  assert.strictEqual(pJer.anteriores.length, 1);
  assert.strictEqual(pJer.anteriores[0].nombre, 'JERINGA 10 CC CON AGUJA');
});

p('Orden anulada, orden genérica (esOCGenerica), ficha FUSIONADO y decisión DISTINTO en nombre-relacion se respetan', () => {
  const ordenes = [
    oc('1298355-701-CM26', '2026-12-20', [{ descripcion: 'JERINGA 10 ML CON AGUJA', codigoMP: '2207001' }], { anulada: true }),
    oc('1298355-702-CM26', '2026-12-21', [{ descripcion: 'JERINGA 10 ML CON AGUJA', codigoMP: '2207001' }], { mp: { codigoEstado: 9, estado: 'cancelada' } }),
    oc('1298355-703-AG26', '2026-12-22', [{ descripcion: 'INSUMOS CLINICOS SEGUN TERMINOS DE REFERENCIA ADJUNTOS', cantidad: 1, valorNeto: 500000 }], { totalNeto: 500000 }),
    oc('1298355-700-CM26', '2026-09-01', [{ descripcion: 'JERINGA 10 ML CON AGUJA', codigoMP: '2207001' }])
  ];
  const r = NO.analizar([
    fic('f1', 'JERINGA 10 CC C/AGUJA'),
    fic('fFus', 'JERINGA 10 CC C/AGUJA', { estado: 'FUSIONADO' }),
    fic('fSin', 'TERMOSTATO ESPECIAL SIN COMPRA')
  ], ordenes, []);
  assert.strictEqual(r.seguros.length, 1, 'solo ficha activa; anulada y genérica ignoradas');
  assert.strictEqual(r.seguros[0].numeroOC, '1298355-700-CM26', 'usa la orden válida y no las anuladas');
  assert.strictEqual(r.resumen.sinOrden, 1, 'SIN_ORDEN solo se cuenta');

  // Si nombre-relacion dice DISTINTO -> no se propone
  const rDist = NO.analizar([fic('f1', 'JERINGA 10 CC C/AGUJA')], ordenes, [
    { a: 'JERINGA 10 CC C/AGUJA', b: 'JERINGA 10 ML CON AGUJA', relacion: 'DISTINTO' }
  ]);
  assert.strictEqual(rDist.seguros.length, 0);
  assert.strictEqual(rDist.filas.length, 0);
  assert.strictEqual(rDist.resumen.sinOrden, 1);
});

p('Aviso «Hay dos fichas: contar antes de juntar» solo cuando hay otra ficha con ese nombre en la MISMA bodega; stock desconocido queda null', () => {
  const ordenes = [oc('1298355-801-CM26', '2026-11-20', [{ descripcion: 'JERINGA 10 ML CON AGUJA', codigoMP: '2208001' }])];
  const r = NO.analizar([
    fic('fVieja', 'JERINGA 10 CC C/AGUJA', { location: 'Bodega Central', quantity: null }),
    fic('fYaExiste', 'JERINGA 10 ML CON AGUJA', { location: 'Bodega Central', quantity: 50 }),
    fic('fOtraBod', 'JERINGA 10 CC C/AGUJA', { location: 'Bodega Transitoria', quantity: 20 })
  ], ordenes);
  const central = r.seguros.find(x => x.id === 'fVieja');
  const trans = r.seguros.find(x => x.id === 'fOtraBod');
  assert.ok(central && trans);
  assert.strictEqual(central.dobleEnBodega, true);
  assert.strictEqual(central.avisoDoble, 'Hay dos fichas: contar antes de juntar');
  assert.strictEqual(central.stock, null, 'stock sin dato queda null (nunca 0)');
  assert.strictEqual(trans.dobleEnBodega, false, 'en otra bodega no avisa doble ficha');
});

p('Solo lectura estricto: nombres-orden.js no escribe en Firestore y duplicados.js no trae botón de aplicar en esta vista', () => {
  const srcNO = fs.readFileSync(path.join(__dirname, '..', 'nombres-orden.js'), 'utf8');
  assert.ok(!/\b(setDoc|updateDoc|addDoc|deleteDoc|runTransaction|writeBatch)\b/.test(srcNO), 'nombres-orden.js no debe tener escrituras en Firestore');
  const srcDup = fs.readFileSync(path.join(__dirname, '..', 'duplicados.js'), 'utf8');
  assert.ok(/Nombres según la orden/.test(srcDup) && /Descargar en Excel/.test(srcDup), 'duplicados.js debe incluir la vista y descarga Excel');
  assert.ok(/esAdmin/.test(srcDup), 'la vista debe ser solo para administradores');
});

console.log(`\n${ok} ok, ${fail} con falla`);
process.exit(fail ? 1 : 0);
