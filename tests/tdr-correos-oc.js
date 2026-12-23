/* Pruebas unitarias Fase 1: TDR (extraerCorreo), correos previos (buscarCorreosPrevios / extraerPropuestasDeCorreos)
   y propuestas/recalculo fechaLimite en armarOCdesdeRevision (v21.359).
   Textos sintéticos institucionales SIN datos personales. Sin red.
   Uso: node tests/tdr-correos-oc.js */
'use strict';
const assert = require('assert');
const path = require('path');

globalThis.window = globalThis;
globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] };

const L = require(path.join('..', 'oc-lector.js'));
const B = require(path.join('..', 'bitacora-oc.js'));
const SO = require(path.join('..', 'seguimiento-oc.js'));

let ok = 0, mal = 0;
const p = (nombre, fn) => {
  try { fn(); ok++; console.log('ok   ' + nombre); }
  catch (e) { mal++; console.log('FALLA ' + nombre + '\n     ' + e.message); }
};

// ---------------- 1. SAR_Lector.extraerCorreo (TDR y correos, sin datos personales) ----------------
p('extraerCorreo: extrae plazos de aceptación y entrega en días hábiles desde TDR con texto de origen', () => {
  const tdr = [
    'TERMINOS DE REFERENCIA — ADQUISICION DE INSUMOS CLINICOS',
    '4. ACEPTACION DE LA ORDEN: El proveedor adjudicado debera aceptar la orden de compra dentro de las 48 horas siguientes a su emision.',
    '5. PLAZO DE ENTREGA: El plazo maximo de entrega sera de 5 (cinco) dias habiles contados desde la aceptacion de la orden.',
    '6. RECEPCION: Horario de recepcion: Lunes a viernes de 08:30 a 16:30 hrs.'
  ].join('\n');
  const r = L.extraerCorreo(tdr);
  assert.strictEqual(r.aceptarHoras, 48);
  assert.strictEqual(r.entregaDias, 5);
  assert.strictEqual(r.horario, 'Lunes a viernes de 08:30 a 16:30 hrs.');
  assert.ok(r.origenes && /48 horas/i.test(r.origenes.aceptarHoras));
  assert.ok(r.origenes && /5 \(cinco\) dias habiles/i.test(r.origenes.entregaDias));
});

p('extraerCorreo: extrae cláusula de multas, porcentaje y tope desde TDR sin inventar estado', () => {
  const tdr = [
    '8. MULTAS Y SANCIONES:',
    'En caso de incumplimiento en la fecha comprometida, se aplicara una multa del 1,5% por cada dia habil de atraso sobre el valor neto de los bienes no entregados, con un tope maximo del 15% del monto total de la orden.'
  ].join('\n');
  const r = L.extraerCorreo(tdr);
  assert.ok(r.multas && /1,5%/.test(r.multas));
  assert.strictEqual(r.multaPct, '1,5%');
  assert.strictEqual(r.multaTope, '15%');
  assert.ok(r.origenes && /tope maximo del 15%/i.test(r.origenes.multas));
  assert.strictEqual(r.estado, undefined);
});

p('extraerCorreo: días corridos queda solo informativo y no sobreescribe entregaDias (hábiles)', () => {
  const tdr = 'PLAZO DE DESPACHO: La entrega de los insumos se realizara en un plazo maximo de 10 dias corridos desde la emision.';
  const r = L.extraerCorreo(tdr);
  assert.strictEqual(r.entregaDias, undefined);
  assert.strictEqual(r.entregaDiasCorridos, 10);
  assert.ok(r.origenes && /10 dias corridos/i.test(r.origenes.entregaDiasCorridos));
});

p('extraerCorreo: detecta fecha de aceptación en formatos ISO, DD-MM-AAAA y español largo; rechaza fechas imposibles', () => {
  const r1 = L.extraerCorreo('Notificacion: Orden de compra aceptada por el proveedor el 15-12-2026.');
  assert.strictEqual(r1.aceptada, '2026-12-15');
  assert.ok(r1.origenes && /15-12-2026/.test(r1.origenes.aceptada));

  const r2 = L.extraerCorreo('Fecha de aceptacion: 3 de noviembre de 2026. Entrega en 4 dias habiles.');
  assert.strictEqual(r2.aceptada, '2026-11-03');
  assert.strictEqual(r2.entregaDias, 4);

  const rMal = L.extraerCorreo('Fecha de aceptacion: 31-02-2026.');
  assert.strictEqual(rMal.aceptada, undefined);
});

p('extraerCorreo: dato no encontrado queda vacío y nunca inventa valores', () => {
  const vacio = L.extraerCorreo('Documento general de especificaciones tecnicas de guantes de nitrilo sin polvo, caja de 100 unidades.');
  assert.strictEqual(vacio.aceptarHoras, undefined);
  assert.strictEqual(vacio.entregaDias, undefined);
  assert.strictEqual(vacio.aceptada, undefined);
  assert.strictEqual(vacio.multas, undefined);
  assert.strictEqual(vacio.origenes, undefined);
});

p('extraerCorreo: mantiene compatibilidad con correos de Convenio Marco existentes', () => {
  const txt = 'Plazo para aceptar la orden: 24 horas\nDias de entrega: 3 dias habiles\nContraparte tecnica: Unidad de Abastecimiento\nHorario: 08:00 a 16:00';
  const r = L.extraerCorreo(txt);
  assert.strictEqual(r.aceptarHoras, 24);
  assert.strictEqual(r.entregaDias, 3);
  assert.strictEqual(r.contraparte, 'Unidad de Abastecimiento');
  assert.strictEqual(r.horario, '08:00 a 16:00');
});

// ---------------- 2. SAR_Bitacora.buscarCorreosPrevios y extraerPropuestasDeCorreos ----------------
const datosBitacora = {
  ultima: '2026-12-22T12:00:00.000Z',
  completo: true,
  ocs: {
    '1298355-936-CM26': {
      eventos: [
        { id: 'm1', fecha: '2026-12-14T10:00:00.000Z', dir: 'ENVIADO', de: 'compras.sar@cormumel.cl', para: 'ventas@proveedor.test', asunto: 'Envio OC 1298355-936-CM26', resumen: 'Plazo para aceptar: 48 horas. Dias de entrega: 5 dias habiles.', adjuntos: ['OC_936.pdf', 'TDR_936.pdf'], hilo: 'h100', clase: 'oc_enviada', refs: { memo: ['41'], sdc: [], cdp: ['4390'] }, porHilo: false },
        { id: 'm2', fecha: '2026-12-15T15:30:00.000Z', dir: 'RECIBIDO', de: 'ventas@proveedor.test', para: 'compras.sar@cormumel.cl', asunto: 'Re: Envio OC 1298355-936-CM26', resumen: 'Orden de compra aceptada por el proveedor el 15-12-2026. Despacharemos el jueves.', adjuntos: [], hilo: 'h100', clase: 'oc_enviada', refs: { memo: [], sdc: [], cdp: [] }, porHilo: true }
      ]
    },
    '1298355-999-AG26': {
      eventos: [
        { id: 'm9', fecha: '2026-12-10T09:00:00.000Z', dir: 'RECIBIDO', de: 'otro@proveedor.test', para: 'compras.sar@cormumel.cl', asunto: 'Otra orden 1298355-999-AG26', resumen: 'No relacionada.', adjuntos: [], hilo: 'h999', clase: 'otro', refs: { memo: ['88'], sdc: [], cdp: ['9999'] }, porHilo: false }
      ]
    }
  },
  sueltos: [
    { id: 's1', fecha: '2026-12-12T11:00:00.000Z', dir: 'RECIBIDO', de: 'abastecimiento@cormumel.cl', para: 'compras.sar@cormumel.cl', asunto: 'Memo 041 insumos', resumen: 'Adjunto TDR y cotizacion para memo 41.', adjuntos: ['Cuadro_M41.xlsx'], hilo: 'h200', clase: 'otro', refs: { memo: ['041'], sdc: [], cdp: [] } },
    { id: 's2', fecha: '2026-12-11T16:00:00.000Z', dir: 'RECIBIDO', de: 'finanzas@cormumel.cl', para: 'compras.sar@cormumel.cl', asunto: 'CDP 4390 y SDC 76 aprobados', resumen: 'Disponibilidad presupuestaria confirmada.', adjuntos: ['CDP_4390.pdf'], hilo: 'h201', clase: 'otro', refs: { memo: [], sdc: ['76'], cdp: ['4390'] } },
    { id: 'm1', fecha: '2026-12-14T10:00:00.000Z', dir: 'ENVIADO', de: 'compras.sar@cormumel.cl', para: 'ventas@proveedor.test', asunto: 'Duplicado de m1', resumen: 'Debe deduplicarse por id.', adjuntos: [], hilo: 'h100', clase: 'oc_enviada', refs: { memo: ['41'], sdc: [], cdp: [] } },
    { id: 's3', fecha: '2026-12-13T10:00:00.000Z', dir: 'RECIBIDO', de: 'otro@cormumel.cl', para: 'compras.sar@cormumel.cl', asunto: 'Memo 777 otro centro', resumen: 'No debe aparecer.', adjuntos: [], hilo: 'h202', clase: 'otro', refs: { memo: ['777'], sdc: ['500'], cdp: ['8888'] } }
  ]
};

p('buscarCorreosPrevios: coincide exactamente por OC, memo, SDC y CDP, deduplica por id y arma enlace a Gmail', () => {
  const res = B.buscarCorreosPrevios(datosBitacora, { numeroOC: '1298-355-936-cm26', memos: ['41'], sdcs: ['76'], cdps: ['4390'] });
  assert.strictEqual(res.total, 4);
  assert.deepStrictEqual(res.eventos.map(e => e.id), ['m2', 'm1', 's1', 's2']);
  assert.strictEqual(res.eventos[1].motivo, 'OC 1298355-936-CM26');
  assert.strictEqual(res.eventos[0].motivo, 'OC 1298355-936-CM26 (mismo hilo)');
  assert.strictEqual(res.eventos[2].motivo, 'memo 41');
  assert.strictEqual(res.eventos[3].motivo, 'SDC 76');
  assert.strictEqual(res.eventos[0].gmailUrl, 'https://mail.google.com/mail/?authuser=compras.sar%40cormumel.cl#all/h100');
  assert.deepStrictEqual(res.eventos[1].adjuntos, ['OC_936.pdf', 'TDR_936.pdf']);
});

p('buscarCorreosPrevios: sin criterios o sin coincidencias devuelve 0 sin errores', () => {
  assert.strictEqual(B.buscarCorreosPrevios(datosBitacora, {}).total, 0);
  assert.strictEqual(B.buscarCorreosPrevios(datosBitacora, { numeroOC: '1298355-111-CM26', memos: ['999'] }).total, 0);
  assert.strictEqual(B.buscarCorreosPrevios(null, { numeroOC: '1298355-936-CM26' }).total, 0);
});

p('extraerPropuestasDeCorreos: propone plazos y fecha de aceptación con texto de origen y no confunde recordatorio de plazo', () => {
  const res = B.buscarCorreosPrevios(datosBitacora, { numeroOC: '1298355-936-CM26' });
  const props = B.extraerPropuestasDeCorreos(res.eventos, L.extraerCorreo);
  const pH = props.find(x => x.campo === 'aceptarHoras');
  const pD = props.find(x => x.campo === 'entregaDias');
  const pA = props.find(x => x.campo === 'aceptada');
  assert.strictEqual(pH && pH.valor, 48);
  assert.strictEqual(pD && pD.valor, 5);
  assert.strictEqual(pA && pA.valor, '2026-12-15');
  assert.ok(pA && /15-12-2026/.test(pA.origen));

  // Un correo que solo dice "plazo para aceptar" NO debe proponer fecha de aceptación
  const soloRecordatorio = [{ id: 'x1', fecha: '2026-12-14T10:00:00.000Z', asunto: 'Orden enviada · pendiente de aceptacion', resumen: 'Plazo para aceptar: 48 horas desde emision.' }];
  const propsRec = B.extraerPropuestasDeCorreos(soloRecordatorio, L.extraerCorreo);
  assert.strictEqual(propsRec.find(x => x.campo === 'aceptada'), undefined);
  assert.strictEqual(propsRec.find(x => x.campo === 'aceptarHoras').valor, 48);
});

// ---------------- 3. SAR_SeguimientoOC.armarOCdesdeRevision (campos existentes + recálculo + multa intacta) ----------------
p('armarOCdesdeRevision: recalcula fechaLimite con sumarHabiles al cambiar aceptación o plazo y nunca altera multa.estado', () => {
  const base = {
    numeroOC: '1298355-936-CM26',
    proveedor: 'Proveedor Institucional SpA',
    emitida: '2026-12-14',
    aceptarHoras: 48,
    entregaDias: 5,
    aceptada: '2026-12-15',
    clausulaMultas: 'Multa del 1,5% por dia habil de atraso, tope 15%.',
    lineas: [{ descripcion: 'Guante nitrilo M', cantidad: 100, valorNeto: 500 }]
  };
  const oc1 = SO.armarOCdesdeRevision(base);
  assert.strictEqual(oc1.aceptarHoras, 48);
  assert.strictEqual(oc1.plazoDiasHabiles, 5);
  assert.strictEqual(oc1.aceptada, '2026-12-15');
  assert.strictEqual(oc1.fechaLimite, SO.sumarHabiles('2026-12-15', 5));
  assert.strictEqual(oc1.multa.estado, 'por_evaluar');
  assert.strictEqual(oc1.datos.clausulaMultas, base.clausulaMultas);

  // Cambio de plazo recalcula fechaLimite
  const oc2 = SO.armarOCdesdeRevision({ ...base, entregaDias: 10 });
  assert.strictEqual(oc2.plazoDiasHabiles, 10);
  assert.strictEqual(oc2.fechaLimite, SO.sumarHabiles('2026-12-15', 10));
  assert.notStrictEqual(oc2.fechaLimite, oc1.fechaLimite);

  // Sin fecha de aceptación queda vacío y no inventa fechaLimite
  const oc3 = SO.armarOCdesdeRevision({ ...base, aceptada: '' });
  assert.strictEqual(oc3.aceptada, '');
  assert.strictEqual(oc3.fechaLimite, '');
  assert.strictEqual(oc3.multa.estado, 'por_evaluar');
});

p('TDR real: «tres (3) días», frases cortadas en dos líneas y tope en la frase siguiente', () => {
  assert.strictEqual(L.extraerCorreo('El plazo de entrega será de tres (3) días hábiles contados desde la aceptación.').entregaDias, 3);
  assert.strictEqual(L.extraerCorreo('El plazo de entrega de los productos será de\n3 días hábiles contados desde la aceptación.').entregaDias, 3);
  assert.strictEqual(L.extraerCorreo('El proveedor deberá aceptar la orden de compra dentro de las\n48 horas siguientes a su emisión.').aceptarHoras, 48);
  const m = L.extraerCorreo('Por cada día de atraso se aplicará una multa\nequivalente al 0.5% del valor neto. Tope máximo 20%.');
  assert.strictEqual(m.multaPct, '0.5%'); assert.strictEqual(m.multaTope, '20%'); assert.ok(/equivalente al 0\.5%/.test(m.multas));
});

p('el plazo de reposición por rechazo no es el plazo de entrega', () => {
  assert.strictEqual(L.extraerCorreo('En caso de rechazo, la entrega de los productos de reemplazo será en 3 días hábiles.').entregaDias, undefined);
  assert.strictEqual(L.extraerCorreo('La entrega de productos rechazados se repone en 3 días hábiles.\nPlazo de entrega: 5 días hábiles.').entregaDias, 5);
});

p('aceptación: solo frases afirmativas, y la fecha del correo en hora de Chile', () => {
  const de = (resumen, fecha) => B.extraerPropuestasDeCorreos([{ id: '1', fecha: fecha || '2026-12-20T15:00:00.000Z', asunto: 'RE: OC', resumen }], L.extraerCorreo).filter(x => x.campo === 'aceptada').map(x => x.valor);
  ['La orden no ha sido aceptada por el proveedor', 'Aún no figura como orden aceptada', 'Una vez que la orden de compra sea aceptada por el proveedor, coordinar', '¿Fue aceptada por el proveedor?', 'Solicito aceptación de la orden', 'Orden rechazada']
    .forEach(t => assert.deepStrictEqual(de(t), [], t));
  assert.deepStrictEqual(de('La orden de compra ha sido aceptada'), ['2026-12-20']);
  assert.deepStrictEqual(de('Orden aceptada', '2026-12-23T01:30:00.000Z'), ['2026-12-22']);
});

p('TDR con el formato de la Corporación: tabla de multas, topes, plazos y contacto del oferente', () => {
  const t = ['II. CONTRAPARTE TÉCNICA:', 'La contraparte técnica para coordinar la entrega de los productos, certificar su cumplimiento técnico y', 'la recepción conforme, será Persona Ejemplo directora técnica del centro, contacto 220000000', 'IV. PRESUPUESTO Y PLAZOS:', '- Plazo de entrega: 5 días hábiles desde la aceptación de la OC',
    'Pago en caso de aplicación de multas y sanciones; En caso que la presente contratación cuente con detección de incumplimientos (con tope del', '20% del total de la contratación) se procederá así:',
    'VIII. MULTAS Y SANCIONES:', 'N° INCUMPLIMIENTO MONTO', '1 Incumplimiento en plazo de entrega de los productos 1% de la contratación, por cada día', 'hábil de atraso, con tope 20 días', '2 Por incumplimiento de cualquier requerimiento indicado 5% del total de la contratación',
    'Con todo, la aplicación de las multas al proveedor no podrá exceder del 20% del monto total de la', 'contratación (I.V.A incluido).', 'A contar de la notificación, el proveedor tiene un plazo de 5 días hábiles para efectuar sus descargos por escrito.', 'Las multas deberán ser pagadas en el plazo máximo de 10 días hábiles contados desde la notificación.',
    'IDENTIFICACIÓN DEL OFERENTE', 'Razón social : EJEMPLO SPA', 'Teléfono     : 9 1234 5678', 'Correo electrónico: ventas@ejemplo.cl'].join('\n');
  const r = L.extraerCorreo(t), m = r.multaRegla;
  assert.strictEqual(r.entregaDias, 5); assert.strictEqual(r.contraparte, 'Persona Ejemplo'); assert.strictEqual(r.proveedorContacto, 'ventas@ejemplo.cl / 912345678');
  assert.deepStrictEqual([m.pct, m.habiles, m.topeDias, m.topePct, m.descargosDias, m.pagoDias], [1, true, 20, 20, 5, 10]);
  assert.ok(/^1% de la contratación, por cada día hábil de atraso, con tope 20 días/.test(r.multas), r.multas);
});

p('archivos del correo: reconoce cada uno por su nombre y no toma los de otra orden (4.411)', () => {
  const C = B.clasificarAdjunto; assert.deepStrictEqual(['1298355-901-AG26 (5).pdf', 'DISTRIBUCIÓN 1298355-901-AG26.xlsx', 'TÉRMINOS DE REFERENCIA - INSUMOS.pdf', 'Guía 51.pdf', 'Factura 20744.pdf', 'RC1298355-901-AG26.pdf', 'firma.png', 'virus.exe', 'acta recepcion conforme.pdf'].map(C), ['OC', 'DIST', 'TDR', 'GUIA', 'FACTURA', '', '', '', '']);
  const ev = (id, fecha, ...adjuntos) => ({ id, fecha, adjuntos }), l = [ev('a1', '2026-12-01', '1298355-901-AG26.pdf', 'TDR gasas.pdf'), ev('a2', '2026-12-03', '1298355-901-AG26 (5).pdf', 'Guía 51.pdf'), ev('a3', '2026-12-04', '1298355-902-LE26.pdf', 'Guía 51 (1).pdf')], r = B.elegirAdjuntos(l, '1298355-901-AG26');
  assert.deepStrictEqual([r.OC.id, r.TDR.nombre, r.DIST, r.detalle.length], ['a2', 'TDR gasas.pdf', null, 1]);
  assert.strictEqual(B.elegirAdjuntos(l, '').OC, null, 'con dos órdenes posibles no adivina'); assert.strictEqual(B.elegirAdjuntos(l.slice(0, 2), '').OC.id, 'a2'); assert.deepStrictEqual(B.elegirAdjuntos([], 'x').detalle, []);
});

p('aceptación en correos: la nota estándar y otras frases no confirman; la fecha escrita manda (4.412, frases con la forma de las reales)', () => {
  const E = (resumen, x) => B.extraerPropuestasDeCorreos([{ id: '1', fecha: '2026-11-30T18:56:58Z', asunto: 'orden de compra generada', de: 'Compras <a@cormumel.cl>', dir: 'RECIBIDO', resumen, ...x }], L.extraerCorreo).filter(p => p.campo === 'aceptada').map(p => p.valor), ext = { de: 'Ventas <v@prov.cl>' };
  ['*NOTA: Orden de Compra deberá ser aceptada por el proveedor dentro de un plazo máximo de 48 horas.', 'La factura fue aceptada para su tramitación debido a que contaba con respaldo.', 'Días de entrega: 2 días hábiles una vez aceptada la orden de compra.', 'La OC no ha sido aceptada por el proveedor.', 'Según los antecedentes, la OC fue aceptada con atraso.'].forEach(t => { assert.deepStrictEqual(E(t), [], t); });
  assert.deepStrictEqual(E('*NOTA: Orden de Compra deberá ser aceptada por el proveedor en 48 horas.', ext), []);
  assert.deepStrictEqual(E('Considerando que la OC fue aceptada el 05.10.2026, el plazo para la recepción se cumplió.'), ['2026-10-05']); assert.deepStrictEqual(E('Revisando la OC fue aceptada el lunes 13/07/2026. Lo solicitado va en camino.', ext), ['2026-07-13']);
  assert.deepStrictEqual(E('Estimados Orden aceptada y será entregada lunes 26 de octubre Saludos', { ...ext, fecha: '2026-10-22T13:00:00Z' }), ['2026-10-22']); assert.deepStrictEqual(E('Estimados: orden aceptada. Gracias.', ext), ['2026-11-30']);
});

console.log(`\n${ok} ok, ${mal} con falla`);
process.exit(mal ? 1 : 0);
