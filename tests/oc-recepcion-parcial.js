/* 4.381 Flujo completo de Recepción Conforme Parcial Secuencial (v21.351). Uso: node tests/oc-recepcion-parcial.js
   Prueba en memoria (fsmem.js) el ciclo completo:
   REC-1 (90/140 + FALTANTE) -> Conforme parcial 1 permitida -> OC abierta esperando ->
   REC-2 (50/140 nueva guía) -> cierre automático de FALTANTE + evento en bitácora ->
   Conforme 2 aislada solo por 50 u. (_02, PDF/Word/correo) -> cuadre sin discrepancias en bitacora-oc.js. */
'use strict';
const path = require('path'), assert = require('assert');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');

const F = crear();
globalThis.window = globalThis;
globalThis.document = {
  readyState: 'complete',
  addEventListener() {},
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  body: { dataset: { userRole: 'admin' }, getAttribute: () => 'admin' },
  dispatchEvent() {}
};
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
window.firebaseFirestore = F;
window.firebaseDb = F.db;
window.firebaseAuth = { currentUser: { email: 'admin@sar.cl', uid: 'u1' } };
window.addEventListener = () => {};
window.showToast = () => {};
window.showAlertCenter = () => {};
const almacen = {};
globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

require(R + 'movimientos.js');
const RC = require(R + 'recepcion-conforme.js');
const RCF = require(R + 'recepciones-conformes.js');
const SO = require(R + 'seguimiento-oc.js');
const BIT = require(R + 'bitacora-oc.js');
const { doc, getDoc, setDoc, updateDoc } = F, db = F.db;

let n = 0, mal = 0;
async function t(nombre, fn) {
  try { await fn(); n++; console.log('ok  ' + nombre); }
  catch (e) { mal++; console.log('MAL ' + nombre + '\n    ' + (e && e.stack || e)); }
}

(async () => {
  const ID = 'oc-parcial-seq';
  const NUM_OC = '1298355-999-AG26';
  const BC = 'Bodega Central';
  const PROD_A = 'GUANTE NITRILO M CAJA 100';
  const PROD_B = 'APOSITO ESTERIL 10X20';
  const leerOC = async () => ({ id: ID, ...(await getDoc(doc(db, 'Seguimiento_OC', ID))).data() });
  const eventos = () => F.todos('Seguimiento_OC/' + ID + '/Eventos');
  const stockDe = (nom) => F.todos('Insumos').filter(i => i.name === nom).reduce((a, i) => a + (Number(i.quantity) || 0), 0);
  const pdfFake = { size: 12000, name: 'guia.pdf' };
  const baseDatosRC = (numDoc, parcial) => ({
    docs: [{ tipo: 'GUIA', numero: numDoc, archivo: pdfFake }],
    tipoDoc: 'GUIA', numeroDoc: numDoc, archivo: pdfFake,
    to: ['paulina.carrasco@cormumel.cl'], cc: ['matias.bustos@cormumel.cl'],
    parcial
  });

  // Crear OC con 2 productos: PROD_A (40 u.) y PROD_B (100 u.) = 140 u. totales
  await setDoc(doc(db, 'Seguimiento_OC', ID), {
    numeroOC: NUM_OC,
    proveedor: 'PROVEEDOR CLINICO SPA',
    rutProveedor: '76.111.222-3',
    emitida: '2026-12-10',
    aceptada: '2026-12-11',
    plazoDiasHabiles: 5,
    columnas: [{ key: 'sar', centro: 'SAR', memo: '41', cdp: '1001' }],
    lineas: [
      { descripcion: PROD_A, dist: { sar: 40 }, recibido: {}, ingresado: {}, entregado: {} },
      { descripcion: PROD_B, dist: { sar: 100 }, recibido: {}, ingresado: {}, entregado: {} }
    ],
    incidencias: [],
    recepciones: [],
    cerrada: false
  });

  // 1. REC-1: llegan 40 u. de PROD_A y 50 u. de PROD_B (90 de 140 u.), con incidencia FALTANTE por 50 u. de PROD_B
  await t('REC-1 parcial (90/140 u., guía 1193) con incidencia FALTANTE abierta permite Recepción Conforme Parcial', async () => {
    await SO.recepcionConStock(await leerOC(), {
      key: 'sar',
      det: [
        { i: 0, cantidad: 40, insumoName: PROD_A, lote: 'LA1', vence: '2028-06' },
        { i: 1, cantidad: 50, insumoName: PROD_B, lote: 'LB1', vence: '2028-06' }
      ],
      incidencias: [{ producto: PROD_B, tipo: 'FALTANTE', detalle: 'Faltaron 50 u.', lineaIdx: 1 }],
      recId: 'REC-2026-00032',
      hora: '10:00',
      fecha: '2026-12-15',
      guia: '1193',
      ingresaStock: true,
      central: BC,
      texto: 'Recepción parcial 1',
      titulo: 'Recepción parcial 1',
      notificar: false
    });

    const oc = await leerOC();
    assert.strictEqual(stockDe(PROD_A), 40);
    assert.strictEqual(stockDe(PROD_B), 50);
    assert.strictEqual(oc.incidencias.filter(i => i.estado === 'ABIERTA').length, 1);

    // Regla 1: parcial con FALTANTE abierto -> 0 errores
    const errParcial = RC.validar(oc, baseDatosRC('1193', true), 'SAR');
    assert.deepStrictEqual(errParcial, [], 'Con FALTANTE abierto y parcial=true NO debe bloquear');

    // Regla 1b: total con FALTANTE abierto -> sí bloquea
    const errTotal = RC.validar(oc, baseDatosRC('1193', false), 'SAR');
    assert.ok(errTotal.some(e => /incidencia/i.test(e)), 'En total=true el faltante sigue bloqueando');

    // Regla 1c: parcial con incidencia no-faltante (DANADO) -> sí bloquea
    const ocDanado = { ...oc, incidencias: [...oc.incidencias, { id: 'inc-dan', producto: PROD_A, tipo: 'DANADO', estado: 'ABIERTA' }] };
    const errDanado = RC.validar(ocDanado, baseDatosRC('1193', true), 'SAR');
    assert.ok(errDanado.some(e => /distinta\(s\) de faltante/i.test(e)), 'DANADO sigue bloqueando incluso en parcial');

    // Banner y pendientes de conforme antes de emitir RC-1
    const pendConf = SO.recsPendientesDeConforme(oc);
    assert.deepStrictEqual(pendConf.map(r => r.recId), ['REC-2026-00032']);
    const banner = SO.bannerSiguiente(oc, SO.estadoPlazo(oc, '2026-12-15'));
    assert.ok(banner.includes('id="soc-conforme"'), 'Debe mostrar botón de recepción conforme parcial');
    assert.ok(banner.includes('id="soc-recep"'), 'Debe mostrar botón Recibir lo que falta');

    // Correo 1 declara PARCIAL y archivo es RC<OC>.pdf
    const rec1 = oc.recepciones[0];
    assert.strictEqual(RC.nombreActa(oc, { rec: rec1, evitarColision: true }), `RC${NUM_OC}.pdf`);
    const mail1 = RC.armarCorreo(oc, { parcial: true, nombreBase: `RC${NUM_OC}` }, 'SAR');
    assert.strictEqual(mail1.subject, `RC${NUM_OC}`);
    assert.ok(/parcial/i.test(mail1.text), 'Correo 1 debe indicar recepción parcial');
  });

  // 2. Persistir emisión de Conforme Parcial 1 y comprobar que OC queda abierta sin pedir reenviar REC-1
  await t('Tras emitir Conforme Parcial 1 (REC-1), la OC queda abierta con faltante visible y sin reenviar REC-1', async () => {
    const oc0 = await leerOC();
    const rec1 = oc0.recepciones[0];
    const conf1 = {
      id: 'rc-1',
      recIds: ['REC-2026-00032'],
      nombreBase: `RC${NUM_OC}`,
      nombreArchivo: `RC${NUM_OC}.pdf`,
      alcance: 'RECEPCION',
      fecha: '2026-12-15',
      tipoDoc: 'GUIA',
      numeroDoc: '1193',
      parcial: true,
      lineas: RC.lineasDeRecepciones(oc0, [rec1], 'SAR'),
      correo: { estado: 'enviado', to: ['paulina.carrasco@cormumel.cl'], cc: [], fecha: '2026-12-15' }
    };
    const recsAct = oc0.recepciones.map(r => r.recId === rec1.recId ? { ...r, conforme: { ...(r.conforme || {}), parcial: true, enviada: true, alcance: 'RECEPCION', nombreBase: conf1.nombreBase, conformidadId: conf1.id } } : r);
    await updateDoc(doc(db, 'Seguimiento_OC', ID), { recepcionConforme: conf1, recepcionesConformes: [conf1], recepciones: recsAct });

    const oc = await leerOC();
    assert.strictEqual(oc.cerrada, false);
    assert.strictEqual(SO.pendientesDe(oc).reduce((s, x) => s + x.pendiente, 0), 50);
    assert.strictEqual(oc.incidencias.filter(i => i.estado === 'ABIERTA' && i.tipo === 'FALTANTE').length, 1);
    assert.deepStrictEqual(SO.recsPendientesDeConforme(oc), []);

    const banner = SO.bannerSiguiente(oc, SO.estadoPlazo(oc, '2026-12-16'));
    assert.ok(banner.includes('id="soc-recep"'), 'Debe mantener Recibir lo que falta');
    assert.ok(!banner.includes('id="soc-conforme"'), 'No debe pedir reenviar REC-1 ya conformada');

    // Bitácora tras REC-1 + correo parcial: estado PARCIAL sin discrepancia
    const caso1 = BIT.calcularCaso(oc, [
      { id: 'm1', fecha: '2026-12-15T12:00:00Z', dir: 'ENVIADO', clase: 'recepcion_conforme', declara: 'PARCIAL' }
    ], new Date('2026-12-16T12:00:00Z').getTime());
    assert.strictEqual(caso1.estado, 'PARCIAL');
    assert.strictEqual(caso1.falta, 50);
  });

  // 3. REC-2: llegan las 50 u. faltantes de PROD_B con nueva guía 1250
  await t('REC-2 (50 u., guía 1250) resuelve automáticamente el FALTANTE, habilita Conforme 2 y aísla ítems/guía/_02', async () => {
    await SO.recepcionConStock(await leerOC(), {
      key: 'sar',
      det: [{ i: 1, cantidad: 50, insumoName: PROD_B, lote: 'LB2', vence: '2028-09' }],
      incidencias: [],
      recId: 'REC-2026-00033',
      hora: '15:20',
      fecha: '2026-12-21',
      guia: '1250',
      ingresaStock: true,
      central: BC,
      texto: 'Recepción faltante 2',
      titulo: 'Recepción faltante 2',
      notificar: false
    });

    const oc = await leerOC();
    assert.strictEqual(stockDe(PROD_A), 40);
    assert.strictEqual(stockDe(PROD_B), 100);
    assert.strictEqual(SO.pendientesDe(oc).reduce((s, x) => s + x.pendiente, 0), 0);

    // Incidencia FALTANTE cerrada automáticamente + evento en bitácora
    assert.strictEqual(oc.incidencias.filter(i => i.estado === 'ABIERTA').length, 0, 'FALTANTE debe quedar RESUELTA');
    const incRes = oc.incidencias[0];
    assert.strictEqual(incRes.estado, 'RESUELTA');
    assert.strictEqual(incRes.resueltaAutomaticamente, true);
    assert.strictEqual(incRes.resueltaConRecId, 'REC-2026-00033');
    assert.ok(/REC-2026-00033/.test(incRes.resolucion) && /1250/.test(incRes.resolucion));
    assert.ok(eventos().some(e => e.tipo === 'INCIDENCIA' && e.resueltaAutomaticamente && e.recId === 'REC-2026-00033'), 'Debe quedar evento INCIDENCIA en bitácora');

    // Solo REC-2 queda pendiente de conformidad -> banner vuelve a mostrar #soc-conforme
    const pendConf = SO.recsPendientesDeConforme(oc);
    assert.deepStrictEqual(pendConf.map(r => r.recId), ['REC-2026-00033']);
    const banner = SO.bannerSiguiente(oc, SO.estadoPlazo(oc, '2026-12-21'));
    assert.ok(banner.includes('id="soc-conforme"'), 'Debe habilitar botón de Recepción conforme para REC-2');
    assert.ok(banner.includes('REC-2026-00033'));

    // Alcance aislado para REC-2 en recepcion-conforme.js (guía, ítems, nombre _02, correo TOTAL)
    const rec2 = pendConf[0];
    assert.deepStrictEqual(RC.guiasDeRecepciones(oc, [rec2]), ['1250'], 'No debe arrastrar guía 1193 de REC-1');
    const lin2 = RC.lineasDeRecepciones(oc, [rec2], 'SAR');
    assert.deepStrictEqual(lin2, [{ producto: PROD_B, recibido: 50 }], 'Solo debe incluir las 50 u. de REC-2 sin repetir REC-1');
    const nom2 = RC.nombreActa(oc, { rec: rec2, evitarColision: true });
    assert.strictEqual(nom2, `RC${NUM_OC}_02.pdf`);
    assert.deepStrictEqual(RC.validar(oc, baseDatosRC('1250', false), 'SAR'), [], 'Conforme 2 con parcial=false debe pasar sin errores');

    const mail2 = RC.armarCorreo(oc, { parcial: false, esComplemento: true, nombreBase: `RC${NUM_OC}_02` }, 'SAR');
    assert.strictEqual(mail2.subject, `RC${NUM_OC}_02`);
    assert.strictEqual(BIT.claveOC(mail2.subject), NUM_OC, 'Bitácora reconoce la clave OC desde RC<OC>_02');
    assert.ok(!/parcial/i.test(mail2.text), 'Correo 2 no debe decir parcial');
    assert.ok(/total|completa/i.test(mail2.text), 'Correo 2 debe declarar cierre total');

    // Alcance aislado para REC-2 en recepciones-conformes.js (PDF/Word)
    assert.strictEqual(RCF.nombreBase(oc, rec2), `RC${NUM_OC}_02`);
    const dWord2 = RCF.datos(oc, rec2, false);
    assert.strictEqual(dWord2.parcial, false);
    assert.deepStrictEqual(dWord2.lineas, [{ producto: PROD_B, recibido: 50 }], 'PDF/Word de REC-2 NO debe repetir REC-1');
    assert.ok(/saldo pendiente/i.test(dWord2.encabezado));
    // Opción explícita ACUMULADO sigue disponible bajo demanda
    const dAcum = RCF.datos(oc, rec2, false, { alcance: 'ACUMULADO' });
    assert.strictEqual(dAcum.lineas.length, 2);

    // Simular cierre de Conforme 2 y validar Bitácora (0 discrepancias)
    const conf2 = { id: 'rc-2', recIds: ['REC-2026-00033'], nombreBase: `RC${NUM_OC}_02`, nombreArchivo: nom2, parcial: false, tipoDoc: 'GUIA', numeroDoc: '1250', fecha: '2026-12-21', lineas: lin2 };
    const recsFin = oc.recepciones.map(r => r.recId === rec2.recId ? { ...r, conforme: { ...(r.conforme || {}), parcial: false, enviada: true, alcance: 'RECEPCION', nombreBase: conf2.nombreBase, conformidadId: conf2.id } } : r);
    await updateDoc(doc(db, 'Seguimiento_OC', ID), { recepcionConforme: conf2, recepcionesConformes: [...oc.recepcionesConformes, conf2], recepciones: recsFin });

    const ocFin = await leerOC();
    assert.deepStrictEqual(SO.recsPendientesDeConforme(ocFin), []);
    const bannerFin = SO.bannerSiguiente(ocFin, SO.estadoPlazo(ocFin, '2026-12-21'));
    assert.ok(bannerFin.includes('Recepción conforme lista'), 'Al conformar REC-2 pasa a Recepción conforme lista');

    const caso2 = BIT.calcularCaso(ocFin, [
      { id: 'm1', fecha: '2026-12-15T12:00:00Z', dir: 'ENVIADO', clase: 'recepcion_conforme', declara: 'PARCIAL' },
      { id: 'm2', fecha: '2026-12-21T16:00:00Z', dir: 'ENVIADO', clase: 'recepcion_conforme', declara: 'TOTAL' }
    ], new Date('2026-12-21T17:00:00Z').getTime());
    assert.strictEqual(caso2.estado, 'COMPLETA', 'Bitácora debe quedar COMPLETA sin DISCREPANCIA');
    assert.strictEqual(caso2.conformes, 2);
    assert.strictEqual(caso2.alertas.length, 0);
  });

  // 4. Anular REC-2 revierte el stock y reabre la incidencia FALTANTE cerrada automáticamente
  await t('Anular REC-2 revierte stock y reabre la incidencia FALTANTE resuelta automáticamente', async () => {
    await SO.anularRecepcion(await leerOC(), 'REC-2026-00033', 'Error de guía');
    const oc = await leerOC();
    assert.strictEqual(stockDe(PROD_B), 50);
    assert.strictEqual(oc.incidencias[0].estado, 'ABIERTA', 'FALTANTE debe reabrirse al anular REC-2');
    assert.strictEqual(SO.pendientesDe(oc).reduce((s, x) => s + x.pendiente, 0), 50);
  });

  // 5. Retrocompatibilidad: OC antigua con solo oc.recepcionConforme (parcial, sin recepcionesConformes[])
  await t('Retrocompatibilidad: OC previa con recepcionConforme parcial detecta REC-2 nueva como pendiente', async () => {
    const ocLegacy = {
      numeroOC: '1298355-555-AG26',
      recepcionConforme: { fecha: '2026-12-15', parcial: true, tipoDoc: 'GUIA', numeroDoc: '1193' },
      recepciones: [
        { recId: 'REC-2026-00010', fecha: '2026-12-15', guia: '1193', unidades: 90, detalle: [{ descripcion: PROD_B, cantidad: 90 }] },
        { recId: 'REC-2026-00011', fecha: '2026-12-21', guia: '1250', unidades: 50, detalle: [{ descripcion: PROD_B, cantidad: 50 }] }
      ]
    };
    const pend = RC.recsPendientesDeConforme(ocLegacy);
    assert.deepStrictEqual(pend.map(r => r.recId), ['REC-2026-00011']);
    assert.strictEqual(RC.nombreActa(ocLegacy, { rec: pend[0], evitarColision: true }), 'RC1298355-555-AG26_02.pdf');
  });

  console.log(`\n${n} ok, ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
