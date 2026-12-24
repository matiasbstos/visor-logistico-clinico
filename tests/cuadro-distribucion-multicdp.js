/* Pruebas unitarias del modelo de cuadro de distribución multi-CDP/SDC SAR en doble altura
   (DISTRIBUCIÓN 1298355-1045-AG26, v21.380, DECISIONES 4.419). */
'use strict';
const assert = require('assert');
global.window = global.window || global;
global.document = global.document || { readyState: 'complete', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, body: { dataset: {} } };

const L = require('../oc-lector.js');
const S = require('../seguimiento-oc.js');

let ok = 0, fallas = 0;
function p(nombre, fn) {
    try {
        fn();
        console.log('  ok ', nombre);
        ok++;
    } catch (e) {
        console.error('  FALLA', nombre, '\n   ', e.message);
        fallas++;
    }
}

/* Construye la matriz exacta de Hoja1 de DISTRIBUCIÓN 1298355-1045-AG26 (1).xlsx incluyendo celda residual H71 */
function construirFilas1045({ comoTexto = false } = {}) {
    const base = JSON.parse(JSON.stringify(require('./fixtures/dist-dea-1045.json')));
    if (comoTexto) {
        /* Simula celdas formateadas como texto con coma de miles US y asterisco (tal como se ve en vista previa) */
        base[8][2] = ' $59,904 ';
        base[8][4] = ' $119,808 *';
        base[12][8] = '239616*';
        base[15][9] = ' $1,211,858 ';
    }
    /* Rellena hasta fila 71 (índice 70) con celda residual H71 = $3,589,392 y otra fila suelta con texto para verificar corte en NETO/IVA/TOTAL */
    while (base.length < 70) base.push([null, null, null, null, null, null, null, null, null, null]);
    base.push([null, null, null, null, null, null, null, comoTexto ? ' $3,589,392 ' : 3589392, null, null]);
    base.push([null, 'Nota residual suelta debajo del pie', 999999, 10, 9999990, null, null, null, null, null]);
    return base;
}

console.log('Pruebas cuadro-distribucion-multicdp.js (v21.380)');

p('1. extraerDistribucionExcel lee el modelo 1298355-1045-AG26 completo e ignora H71 y filas tras NETO/IVA/TOTAL', () => {
    const d = L.extraerDistribucionExcel(construirFilas1045());
    assert.deepStrictEqual(d.avisos, []);
    assert.strictEqual(d.numeroOC, '1298355-1045-AG26');
    assert.strictEqual(d.columnas.length, 3);
    assert.strictEqual(d.lineas.length, 5, 'Debe detenerse al llegar a NETO/IVA/TOTAL e ignorar H71 y notas residuales');
    assert.strictEqual(d.totalGeneral, 1211858, 'Debe capturar el total general en J16');

    const [cSM, cSar38, cSar60] = d.columnas;
    assert.deepStrictEqual([cSM.memo, cSM.centro, cSM.cdp, cSM.financiamiento], ['76', 'CESFAM SAN MANUEL', '4362-5319', 'PERCAPITA']);
    assert.deepStrictEqual([cSar38.memo, cSar38.centro, cSar38.cdp, cSar38.financiamiento], ['38', 'SAR', '3568', 'MINSAL']);
    assert.deepStrictEqual([cSar60.memo, cSar60.centro, cSar60.cdp, cSar60.financiamiento], ['60', 'SAR', '4407', 'MINSAL']);

    /* Conteo exacto: San Manuel 2 + 2 = 4; SAR 4 adulto + (5 + 4) = 9 pediátricos = 13 totales */
    const sumKey = (k) => d.lineas.reduce((t, l) => t + (l.dist[k] || 0), 0);
    assert.strictEqual(sumKey(cSM.key), 4);
    assert.strictEqual(sumKey(cSar38.key), 9);
    assert.strictEqual(sumKey(cSar60.key), 4);
    assert.strictEqual(sumKey(cSar38.key) + sumKey(cSar60.key), 13, 'SAR debe acumular 4 adulto + 9 pediátricos = 13 u.');

    /* Contraparte técnica de R19 */
    assert.strictEqual(d.contraparte, 'Srta Ximena Paredes');
    assert.strictEqual(d.contacto, '+56972165125');
    assert.strictEqual(d.emailContacto, 'ximena.paredes@cormumel.cl');
    assert.strictEqual(d.direccionDespacho, 'Eleuterio Ramírez #387 Villa Manuel Rodriguez');
});

p('2. extraerDistribucionExcel tolera montos formateados como texto "$59,904" y "$1,211,858"', () => {
    const d = L.extraerDistribucionExcel(construirFilas1045({ comoTexto: true }));
    assert.deepStrictEqual(d.avisos, []);
    assert.strictEqual(d.lineas[0].valorNeto, 59904);
    assert.strictEqual(d.totalGeneral, 1211858);
    assert.strictEqual(d.lineas.length, 5);
});

p('3. SAR_SeguimientoOC.parsearCuadro soporta el modelo multi-CDP SAR y acumula 13 u. SAR en totalesPorCentro', () => {
    const cuadro = S.parsearCuadro(construirFilas1045());
    assert.strictEqual(cuadro.numeroOC, '1298355-1045-AG26');
    assert.strictEqual(cuadro.columnas.length, 3);
    assert.strictEqual(cuadro.lineas.length, 5);
    assert.strictEqual(cuadro.totalGeneral, 1211858);
    assert.strictEqual(cuadro.contraparte, 'Srta Ximena Paredes');

    const tot = S.totalesPorCentro({ columnas: cuadro.columnas, lineas: cuadro.lineas });
    const tSar = tot.find(x => x.centro === 'SAR');
    const tSM = tot.find(x => x.centro === 'CESFAM SAN MANUEL');
    assert.ok(tSar && tSM);
    assert.strictEqual(tSar.pedido, 13, 'totalesPorCentro debe acumular ambas columnas SAR (SDC°38 + SDC°60 = 13 u.)');
    assert.strictEqual(tSM.pedido, 4, 'Cesfam San Manuel debe sumar 2 + 2 = 4 u.');
    assert.strictEqual(tSar.netoTotal, 539136 + 239616, 'Neto acumulado SAR = $778.752');
});

p('4. unirDistribucion consolida producto repetido entre dos SDC/CDP SAR cuando la OC lo trae en una sola línea (9 u.)', () => {
    const d = L.extraerDistribucionExcel(construirFilas1045());
    const ocConsolidada = {
        memos: [],
        lineas: [
            { descripcion: 'Electrodo parche desfibrilador externo automático adulto, compatible con DEA ZOLL PLUS', cantidad: 2, valorNeto: 59904 },
            { descripcion: 'Electrodo parche desfibrilador externo automático pediátrico sólo compatible con DEA ZOLL PLUS', cantidad: 2, valorNeto: 59904 },
            { descripcion: 'Parches de DEA adulto, deben ser compatibles con Modelo AED plus marca zoll medical', cantidad: 4, valorNeto: 59904 },
            { descripcion: 'Parches de DEA pediátricos, deben ser compatibles con Modelo AED plus marca zoll medical', cantidad: 9, valorNeto: 59904 }
        ]
    };
    const u = L.unirDistribucion(ocConsolidada, d);
    assert.deepStrictEqual(u.avisos, [], 'No debe generar avisos al consolidar 5 (SDC°38) + 4 (SDC°60) = 9 u.');
    assert.deepStrictEqual(u.dist[3], { 'sar-38': 5, 'sar-60': 4 }, 'Debe preservar ambas columnas SAR con sus SDC/CDP');
});

p('5. Sin regresión en formatos previos: parsearCuadro legacy (MEMO N° en fila 0) y modelos Excel anteriores', () => {
    const legacy = [
        ['PRODUCTO', 'VALOR NETO', 'MEMO N° 10 SAR CDP N° 1001', 'MEMO N° 11 CESFAM NORTE CDP N° 1002'],
        ['', '', 'CANTIDAD', 'CANTIDAD', 'CANTIDAD TOTAL'],
        ['GUANTE NITRILO M', 3500, 10, 5, 15],
        ['GASA ESTERIL', 1200, 20, 0, 20]
    ];
    const rLeg = S.parsearCuadro(legacy);
    assert.strictEqual(rLeg.columnas.length, 2);
    assert.strictEqual(rLeg.lineas.length, 2);
    assert.strictEqual(rLeg.lineas[0].dist['sar-1001'], 10);

    const dElec = L.extraerDistribucionExcel(require('./fixtures/dist-electricos.json'));
    assert.deepStrictEqual(dElec.avisos, []);
    assert.strictEqual(dElec.lineas.length, 18);

    const d988 = L.extraerDistribucionExcel(require('./fixtures/dist-insumos-electronicos-988.json'));
    assert.deepStrictEqual(d988.avisos, []);
});

console.log(`\nResultado cuadro-distribucion-multicdp.js: ${ok} ok, ${fallas} fallas`);
process.exit(fallas ? 1 : 0);
