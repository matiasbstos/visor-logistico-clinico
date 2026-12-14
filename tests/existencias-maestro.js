/* Pruebas unitarias Bloque 1 WMS: existencias-maestro.js + propagación fechaIngreso/oc en traspasos.
   Uso: node tests/existencias-maestro.js */
'use strict';
const assert = require('assert');
const path = require('path');

globalThis.window = globalThis;
globalThis.document = { readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] };
const M = require(path.join('..', 'existencias-maestro.js'));
const T = require(path.join('..', 'traspaso-bodegas.js'));

let ok = 0;
const t = (nombre, fn) => {
  fn();
  ok++;
  console.log('OK   ', nombre);
};

// 1. Agrupación multi-bodega tipo SAR-000083 (Transitoria 20 + En tránsito 0 + CAM 390)
t('agrupa SAR-000083 en 1 fila con totales y oculta En tránsito en 0 por defecto', () => {
  const docs = [
    {
      id: 'd1',
      data: {
        codigoSAR: 'SAR-000083',
        name: 'APOSITO ABSORBENTE GASA TELA NO TEJIDA 10 X 20 CM',
        location: 'Bodega Transitoria',
        quantity: 20,
        batches: [{ batch: '4600002682', quantity: 20, expirationDate: '2031-03-01', provider: 'CRANBERRY' }]
      }
    },
    {
      id: 'd2',
      data: {
        codigoSAR: 'SAR-000083',
        name: 'APOSITO ABSORBENTE GASA TELA NO TEJIDA 10 X 20 CM',
        location: 'En tránsito',
        quantity: 0,
        batches: [{ batch: '4600002682', quantity: 0, expirationDate: '2031-03-01', provider: 'CRANBERRY' }]
      }
    },
    {
      id: 'd3',
      data: {
        codigoSAR: 'SAR-000083',
        name: 'APOSITO ABSORBENTE GASA TELA NO TEJIDA 10 X 20 CM',
        location: 'Bodega CAM',
        quantity: 390,
        batches: [{ batch: '4600002682', quantity: 390, expirationDate: '2031-03-01', provider: 'CRANBERRY' }]
      }
    }
  ];

  const res = M.agrupar(docs, { locFilter: 'all', statFilter: 'conStock' });
  assert.strictEqual(res.length, 1);
  const g = res[0];
  assert.strictEqual(g.codigoSAR, 'SAR-000083');
  assert.strictEqual(g.contableTotal, 410);
  assert.strictEqual(g.disponibleTotal, 410);
  assert.deepStrictEqual(g.bodegasActivas.sort(), ['Bodega CAM', 'Bodega Transitoria']);
  assert.strictEqual(g.lotesActivos, 2);
  assert.strictEqual(g.lotesEnCero, 1);

  const dOculto = M.construirDesglose(g, { incluirCeros: false });
  assert.strictEqual(dOculto.visibles.length, 2);
  assert.ok(dOculto.visibles.every(r => r.bodega !== 'En tránsito'));

  const dConCeros = M.construirDesglose(g, { incluirCeros: true });
  assert.strictEqual(dConCeros.visibles.length, 3);
  assert.ok(dConCeros.visibles[2].enCero);
  assert.strictEqual(dConCeros.visibles[2].bodega, 'En tránsito');
});

// 2. Precisión matemática: disponibleTotal = suma de disponibles por bodega (no max(0, contableTotal))
t('calcula disponibleTotal como suma del disponible de cada bodega (sobregiro en A no oculta B)', () => {
  const docs = [
    { id: 'a', data: { codigoSAR: 'SAR-000100', name: 'GUANTE N', location: 'Bodega Central', quantity: 0, sobregiro: 5, batches: [{ batch: 'L1', quantity: 0 }] } },
    { id: 'b', data: { codigoSAR: 'SAR-000100', name: 'GUANTE N', location: 'Bodega CAM', quantity: 10, sobregiro: 0, batches: [{ batch: 'L2', quantity: 10 }] } }
  ];
  const [g] = M.agrupar(docs);
  assert.strictEqual(g.contableTotal, 5);
  assert.strictEqual(g.disponibleTotal, 10);
  assert.strictEqual(g.sobregiroTotal, 5);
});

// 3. Físico vs Disponible con reservado > 0
t('muestra Físico y Reservado cuando difiere del Disponible', () => {
  const docs = [
    { id: 'r1', data: { codigoSAR: 'SAR-000200', name: 'JERINGA 10ML', location: 'Bodega Central', quantity: 20, reservado: 5, sobregiro: 0 } }
  ];
  const [g] = M.agrupar(docs);
  assert.strictEqual(g.contableTotal, 20);
  assert.strictEqual(g.disponibleTotal, 20);
  assert.strictEqual(g.fisicoTotal, 25);
  assert.strictEqual(g.reservadoTotal, 5);
  assert.strictEqual(g.mostrarFisico, true);
});

// 4. Exclusión absoluta de documentos FUSIONADO incluso con incluirCeros
t('excluye siempre documentos con estado FUSIONADO o fusionadoEn', () => {
  const docs = [
    { id: 'ok1', data: { codigoSAR: 'SAR-000050', name: 'TOALLA INTERFOLIADA', location: 'Bodega CAM', quantity: 50 } },
    { id: 'fu1', data: { codigoSAR: 'SAR-000050', name: 'TOALLA INTERFOLIADA', location: 'Bodega CAM', quantity: 0, estado: 'FUSIONADO' } },
    { id: 'fu2', data: { codigoSAR: 'SAR-000050', name: 'TOALLA INTERFOLIADA', location: 'Bodega Central', quantity: 10, fusionadoEn: 'ok1' } },
    { id: 'fu3', data: { codigoSAR: 'SAR-000050', name: 'TOALLA INTERFOLIADA', location: 'Bodega Transitoria', quantity: 0, status: 'FUSIONADO' } }
  ];
  const [g] = M.agrupar(docs, { statFilter: 'all' });
  assert.strictEqual(g.fichas.length, 1);
  assert.strictEqual(g.fichas[0].id, 'ok1');
  const desg = M.construirDesglose(g, { incluirCeros: true });
  assert.strictEqual(desg.todas.length, 1);
});

// 5. Filtro por bodega específica totaliza únicamente esa bodega
t('filtro por bodega específica refleja el total solo de esa bodega', () => {
  const docs = [
    { id: 'd1', data: { codigoSAR: 'SAR-000083', name: 'APOSITO', location: 'Bodega Transitoria', quantity: 20 } },
    { id: 'd2', data: { codigoSAR: 'SAR-000083', name: 'APOSITO', location: 'Bodega CAM', quantity: 390 } }
  ];
  const res = M.agrupar(docs, { locFilter: 'Bodega CAM' });
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].contableTotal, 390);
  assert.strictEqual(res[0].disponibleTotal, 390);
  assert.deepStrictEqual(res[0].bodegasActivas, ['Bodega CAM']);
});

// 6. Filtro Con stock aplica también cuando se busca texto
t('filtro conStock excluye productos en 0 incluso cuando hay búsqueda de texto', () => {
  const docs = [
    { id: 'p1', data: { codigoSAR: 'SAR-000050', name: 'TOALLA INTERFOLIADA OFICIAL', location: 'Bodega CAM', quantity: 0 } },
    { id: 'p2', data: { name: 'TOALLA INTERFOLIADA RM', location: 'Bodega Central', quantity: 391 } }
  ];
  const res = M.agrupar(docs, { statFilter: 'conStock', searchText: 'inter' });
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].name, 'TOALLA INTERFOLIADA RM');
  assert.strictEqual(res[0].disponibleTotal, 391);
});

// 7. Separación de #N/A con variantes menores de nombre frente a SAR-000050
t('no fusiona automáticamente un #N/A con nombre distinto de un producto oficial SAR', () => {
  const docs = [
    { id: 'na1', data: { name: 'TOALLA DE PAPEL ELITE INTERFOLIADA DOBLE HOJA 200 HOJAS 1 PAQUETE RM', location: 'Bodega Central', quantity: 391 } },
    { id: 'sar50', data: { codigoSAR: 'SAR-000050', name: 'TOALLA DE PAPEL ELITE PROFESSIONAL INTERFOLIADA DOBLE HOJA 200 1 PAQUETE', location: 'Bodega CAM', quantity: 10 } }
  ];
  const res = M.agrupar(docs, { statFilter: 'all' });
  assert.strictEqual(res.length, 2);
  const cods = res.map(x => x.codigoSAR).sort();
  assert.deepStrictEqual(cods, ['#N/A', 'SAR-000050']);
});

// 8. Orden del desglose (FEFO -> FIFO -> ceros) y resolución de ubicaciones
t('ordena desglose FEFO luego FIFO y resuelve ubicaciones (asignación, estante, Sin asignar)', () => {
  const [g] = M.agrupar([
    {
      id: 'f1',
      data: {
        codigoSAR: 'SAR-000300',
        name: 'SUERO FISIOLOGICO 500ML',
        location: 'Bodega Central',
        quantity: 30,
        batches: [
          { batch: 'L-MAR', quantity: 10, expirationDate: '2028-06-01', fechaIngreso: '2026-03-01', provider: 'PROV B' },
          { batch: 'L-ENE', quantity: 10, expirationDate: '2028-06-01', fechaIngreso: '2026-01-15', provider: 'PROV A' },
          { batch: 'L-PRONTO', quantity: 10, expirationDate: '2027-02-01', fechaIngreso: '2026-04-01', provider: 'PROV C' },
          { batch: 'L-CERO', quantity: 0, expirationDate: '2026-12-01', fechaIngreso: '2025-11-01' }
        ]
      }
    },
    {
      id: 'f2',
      data: {
        codigoSAR: 'SAR-000300',
        name: 'SUERO FISIOLOGICO 500ML',
        location: 'Bodega Transitoria',
        ubicacionEstante: 'EST-04',
        quantity: 5,
        batches: [{ batch: 'L-TR', quantity: 5, expirationDate: '2029-01-01', fechaIngreso: '2026-05-01' }]
      }
    }
  ], { statFilter: 'all' });

  const asigMap = new Map([
    ['f1', [{ codigo: 'BC-E01-R2', ruta: 'Estante 1 > Repisa 2', lote: 'L-PRONTO', cantidad: 10 }]]
  ]);

  const d = M.construirDesglose(g, { incluirCeros: true, asignacionesMap: asigMap });
  assert.deepStrictEqual(
    d.visibles.map(x => [x.lote, x.ubicacion]),
    [
      ['L-PRONTO', 'BC-E01-R2'],
      ['L-ENE', 'Sin asignar'],
      ['L-MAR', 'Sin asignar'],
      ['L-TR', 'EST-04'],
      ['L-CERO', 'Sin asignar']
    ]
  );
});

// 9. Reparto de sobregiro por lote cuadra exactamente con la bodega
t('reparte el sobregiro por lote en FEFO cuadrando exactamente con Contable y Disponible de la bodega', () => {
  const [g] = M.agrupar([
    {
      id: 's1',
      data: {
        codigoSAR: 'SAR-000400',
        name: 'ALCOHOL GEL',
        location: 'Bodega Central',
        quantity: 10,
        sobregiro: 14,
        batches: [
          { batch: 'L1', quantity: 4, expirationDate: '2027-01-01' },
          { batch: 'L2', quantity: 6, expirationDate: '2028-01-01' }
        ]
      }
    }
  ]);
  const d = M.construirDesglose(g, { incluirCeros: true });
  const sumCont = d.visibles.reduce((s, r) => s + r.contable, 0);
  const sumDisp = d.visibles.reduce((s, r) => s + r.disponible, 0);
  assert.strictEqual(sumCont, -4);
  assert.strictEqual(sumDisp, 0);
});

// 10. Propagación de fechaIngreso y oc en traspaso-bodegas.js
t('traspaso-bodegas propaga fechaIngreso y oc conservando la llegada más antigua (FIFO)', () => {
  const orig = {
    quantity: 10,
    batches: [
      { batch: 'L1', quantity: 10, expirationDate: '2028-05-01', fechaIngreso: '2026-02-10', oc: '1234-56-AG26', provider: 'PROV' }
    ]
  };
  const sal = T.sacarFEFO(orig, 4);
  assert.strictEqual(sal.movidos[0].fechaIngreso, '2026-02-10');
  assert.strictEqual(sal.movidos[0].oc, '1234-56-AG26');

  const dest = T.juntarLotes(
    [{ batch: 'L1', quantity: 3, expirationDate: '2028-05-01', fechaIngreso: '2026-03-01' }],
    sal.movidos
  );
  assert.strictEqual(dest[0].quantity, 7);
  assert.strictEqual(dest[0].fechaIngreso, '2026-02-10');
  assert.strictEqual(dest[0].oc, '1234-56-AG26');
});

console.log(`\n${ok} OK · 0 con falla`);
