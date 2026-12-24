/* Pruebas unitarias sin red de Multa Guiada e investigación automática (v21.380, DECISIONES 4.419).
   Todos los nombres, correos, órdenes y montos son inventados para pruebas. */
'use strict';
const assert = require('assert');
const L = require('../oc-lector.js');
const C = require('../correo-lectura.js');
const P = require('../plazos-oc.js');
const MI = require('../multa-investiga.js');

/* Días hábiles simples (lunes a viernes) para pruebas deterministas sin feriados externos */
function sumarHabiles(iso, dias) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return '';
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
    let n = Math.max(0, Number(dias) || 0);
    while (n > 0) {
        d.setUTCDate(d.getUTCDate() + 1);
        const w = d.getUTCDay();
        if (w !== 0 && w !== 6) n--;
    }
    return d.toISOString().slice(0, 10);
}
function habilesEntre(a, b) {
    if (!a || !b || b <= a) return 0;
    const da = new Date(a + 'T12:00:00Z'), db = new Date(b + 'T12:00:00Z');
    let n = 0;
    while (da < db) {
        da.setUTCDate(da.getUTCDate() + 1);
        const w = da.getUTCDay();
        if (w !== 0 && w !== 6) n++;
    }
    return n;
}

const deps = {
    extraerCorreo: L.extraerCorreo,
    prorrogaDe: C.prorrogaDe,
    novedades: C.novedades,
    sumarHabiles,
    habilesEntre,
    calcular: P.calcular
};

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

console.log('Pruebas multa-investiga.js (v21.380)');

p('1. extraerCorreo distingue plazo ofrecido vs máximo de bases, con/sin tilde, 1 (un) día, 24 horas e inmediata', () => {
    const r1 = L.extraerCorreo('PLAZO DE ENTREGA: 1 DIA');
    assert.strictEqual(r1.plazoOfrecido, 1);
    assert.strictEqual(r1.entregaDias, 1);

    const r2 = L.extraerCorreo('Plazo máximo de entrega 5 días hábiles desde la aceptación.\nPLAZO DE ENTREGA: 1 DIA');
    assert.strictEqual(r2.plazoMaximo, 5, 'Debe detectar el máximo de bases (5)');
    assert.strictEqual(r2.plazoOfrecido, 1, 'Debe detectar el plazo ofrecido (1)');
    assert.strictEqual(r2.entregaDias, 1, 'El ofrecido (1) debe primar sobre el máximo (5)');

    const r3 = L.extraerCorreo('Plazo de entrega: 1 (un) día');
    assert.strictEqual(r3.plazoOfrecido, 1);
    assert.strictEqual(r3.entregaDias, 1);

    const r4 = L.extraerCorreo('Plazo de entrega: 24 horas');
    assert.strictEqual(r4.plazoOfrecido, 1);
    assert.strictEqual(r4.plazoOfrecidoHoras, 24);

    const r5 = L.extraerCorreo('Plazo máximo de entrega: 5 días hábiles.\nPLAZO DE ENTREGA: INMEDIATA');
    assert.strictEqual(r5.entregaInmediata, true, 'Debe informar entrega inmediata');
    assert.strictEqual(r5.plazoOfrecido, undefined, 'Inmediata nunca se convierte en número');
    assert.strictEqual(r5.entregaDias, undefined, 'Inmediata no debe convertirse en número ni pisarse con el máximo');
    assert.strictEqual(r5.plazoMaximo, 5);
});

p('2. Términos en blanco + términos completados: usa la versión completada y conserva cláusula de multa', () => {
    const tdrBlanco = [
        'TERMINOS DE REFERENCIA — COMPRA DE PRUEBA',
        'Plazo máximo de entrega: 5 días hábiles.',
        'PLAZO DE ENTREGA: ____ días',
        'VIII. MULTAS Y SANCIONES:',
        '1 Incumplimiento en plazo de entrega 1% del valor neto por cada día hábil de atraso, tope 20%.',
        'IDENTIFICACIÓN DEL OFERENTE',
        'Razón social: ______'
    ].join('\n');
    const tdrLleno = [
        'TERMINOS DE REFERENCIA COMPLETADOS',
        'Plazo máximo de entrega: 5 días hábiles.',
        'PLAZO DE ENTREGA: 2 días hábiles',
        'VIII. MULTAS Y SANCIONES:',
        '1 Incumplimiento en plazo de entrega 1% del valor neto por cada día hábil de atraso, tope 20%.',
        'IDENTIFICACIÓN DEL OFERENTE',
        'Razón social: INSUMOS ALFA SPA',
        'Correo: ventas@alfa-ejemplo.cl'
    ].join('\n');
    const oc = {
        numeroOC: '1298355-101-AG26',
        proveedor: 'INSUMOS ALFA SPA',
        aceptada: '2026-08-03',
        recepciones: [{ recId: 'REC-1', guia: '501', fecha: '2026-08-10', unidades: 100, montoNeto: 200000 }],
        lineas: [{ descripcion: 'GUANTES', cantidad: 100, dist: { sar: 100 }, recibido: { sar: 100 } }]
    };
    const res = MI.investigar({
        oc,
        documentos: [
            { id: 'd1', nombre: 'TDR_en_blanco.pdf', tipo: 'TDR', origen: 'orden', texto: tdrBlanco },
            { id: 'd2', nombre: 'TDR_firmado_alfa.pdf', tipo: 'TDR', origen: 'correo', texto: tdrLleno }
        ],
        hoy: '2026-08-12',
        dependencias: deps
    });
    assert.strictEqual(res.plazoElegido.dias, 2, 'Debe elegir los 2 días del TDR completado');
    assert.strictEqual(res.plazoElegido.origen, 'tdr_completado');
    assert.strictEqual(res.conflictos.length, 0, 'Ofrecer 2 días bajo máximo de 5 no es contradicción');
    assert.strictEqual(res.resultado, 'corresponde');
});

p('3. Cotización contradictoria: elige según orden, calcula ambos montos, redacta consulta a Jurídica y bloquea Avisar', () => {
    const tdrLleno = [
        'TERMINOS DE REFERENCIA',
        'PLAZO DE ENTREGA: 1 DIA',
        'VIII. MULTAS Y SANCIONES:',
        '1% del valor neto por cada día hábil de atraso, tope máximo 20%.',
        'IDENTIFICACIÓN DEL OFERENTE',
        'Razón social: INSUMOS BETA SPA'
    ].join('\n');
    const cotiz = 'COTIZACION N° 44 — INSUMOS BETA SPA\nPLAZO DE ENTREGA: 4 días hábiles.';
    const oc = {
        numeroOC: '1298355-102-AG26',
        proveedor: 'INSUMOS BETA SPA',
        aceptada: '2026-08-03',
        multaProceso: { acta: '2026-08-12', informeFirmado: '2026-08-13', vistoBueno: '2026-08-13' },
        recepciones: [{ recId: 'REC-1', guia: '601', fecha: '2026-08-11', unidades: 50, montoNeto: 500000 }],
        lineas: [{ descripcion: 'MASCARILLAS', cantidad: 50, dist: { sar: 50 }, recibido: { sar: 50 } }]
    };
    const res = MI.investigar({
        oc,
        documentos: [
            { id: 't1', nombre: 'TDR_completado.pdf', tipo: 'TDR', origen: 'correo', texto: tdrLleno },
            { id: 'c1', nombre: 'Cotizacion_44.pdf', tipo: 'COTIZACION', origen: 'correo', texto: cotiz }
        ],
        hoy: '2026-08-14',
        dependencias: deps
    });
    assert.strictEqual(res.conflictos.length, 1, 'Debe detectar contradicción entre TDR (1) y Cotización (4)');
    const conf = res.conflictos[0];
    assert.strictEqual(conf.elegidoDias, 1, 'TDR completado prima sobre Cotización');
    assert.strictEqual(conf.otroDias, 4);
    assert.strictEqual(conf.montoElegido, 25000, 'Con 1 día (vence 04-08, llega 11-08 = 5 hábiles × 1% × 500.000)');
    assert.strictEqual(conf.montoOtro, 10000, 'Con 4 días (vence 07-08, llega 11-08 = 2 hábiles × 1% × 500.000)');
    assert.ok(conf.consultaJuridica.cuerpo.includes('TDR_completado.pdf') && conf.consultaJuridica.cuerpo.includes('Cotizacion_44.pdf'), 'La consulta debe nombrar ambos documentos');
    assert.strictEqual(res.puedeAvisar, false, 'Con conflicto sin resolver NO se puede pasar a Avisar');
    assert.strictEqual(res.resultado, 'conflicto');
});

p('4. Nuevo plazo aceptado y cumplido propone no corresponde multa', () => {
    const oc = {
        numeroOC: '1298355-103-AG26',
        proveedor: 'PROVEEDOR GAMMA LTDA',
        aceptada: '2026-08-03',
        plazoDiasHabiles: 2,
        datos: { multaRegla: { pct: 1, habiles: true, topePct: 20, texto: '1% por día hábil' } },
        recepciones: [{ recId: 'REC-1', guia: '701', fecha: '2026-08-10', unidades: 20, montoNeto: 100000 }]
    };
    const correos = [
        { id: 'm1', hilo: 'h1', fecha: '2026-08-04T14:00:00Z', dir: 'RECIBIDO', de: 'ventas@gamma-ejemplo.cl', asunto: 'OC 1298355-103-AG26', resumen: 'Solicitamos ampliar el plazo de entrega hasta el 10/08/2026 por quiebre de stock.' },
        { id: 'm2', hilo: 'h1', fecha: '2026-08-04T16:00:00Z', dir: 'ENVIADO', de: 'compras@ejemplo.cl', asunto: 'RE: OC 1298355-103-AG26', resumen: 'Se autoriza el nuevo plazo de entrega hasta el 10/08/2026.' }
    ];
    const res = MI.investigar({ oc, correos, hoy: '2026-08-12', dependencias: deps });
    assert.ok(res.noCorresponde, 'Debe proponer que no corresponde multa');
    assert.strictEqual(res.noCorresponde.codigo, 'nuevo_plazo_cumplido');
    assert.strictEqual(res.resultado, 'no_corresponde');
});

p('5. TDR legible sin cláusula reconocida NO propone «no corresponde»: pide revisar los términos', () => {
    const oc = {
        numeroOC: '1298355-104-AG26',
        proveedor: 'PROVEEDOR DELTA SPA',
        aceptada: '2026-08-03',
        recepciones: [{ recId: 'REC-1', guia: '801', fecha: '2026-08-14', unidades: 10, montoNeto: 80000 }]
    };
    const tdrSinMulta = 'TERMINOS DE REFERENCIA SIMPLES\nPLAZO DE ENTREGA: 2 días hábiles.\nLugar de entrega: Bodega central.\nIDENTIFICACIÓN DEL OFERENTE\nRazón social: PROVEEDOR DELTA SPA';
    const res = MI.investigar({
        oc,
        documentos: [{ id: 'd1', archivoId: 'tdr-1', nombre: 'TDR_simple.pdf', tipo: 'TDR', origen: 'orden', texto: tdrSinMulta }],
        hoy: '2026-08-15',
        dependencias: deps
    });
    assert.strictEqual(res.noCorresponde, null, 'Nunca debe proponer no corresponde solo por no reconocer la cláusula');
    assert.strictEqual(res.clausulaNoReconocida, true);
    const hCl = res.hallazgos.find(h => h.campo === 'clausula');
    assert.ok(hCl && hCl.valorTexto.includes('Leí los términos y no reconocí la cláusula: revísala'));
    assert.strictEqual(hCl.archivo.archivoId, 'tdr-1');
    assert.strictEqual(res.puedePasarAActa, false);
});

p('6. Adjunto ilegible devuelve «No lo pude leer» y nunca inventa un 0 ni datos', () => {
    const oc = {
        numeroOC: '1298355-105-AG26',
        proveedor: 'PROVEEDOR EPSILON SPA',
        aceptada: '2026-08-03',
        recepciones: [{ recId: 'REC-1', guia: '901', fecha: '2026-08-12', unidades: 10 }]
    };
    const res = MI.investigar({
        oc,
        documentos: [{ id: 'bad1', archivoId: 'a99', nombre: 'TDR_escaneado_borroso.pdf', tipo: 'TDR', origen: 'orden', texto: '', ilegible: true }],
        hoy: '2026-08-13',
        dependencias: deps
    });
    const falt = res.faltan.find(f => f.ilegible);
    assert.ok(falt, 'Debe registrar el adjunto ilegible en faltan');
    assert.strictEqual(falt.motivo, 'No lo pude leer');
    assert.strictEqual(falt.archivo.archivoId, 'a99');
    assert.strictEqual(res.plazoElegido, null, 'Nunca debe inventar un plazo ni devolver 0');
    assert.strictEqual(res.resultado, 'faltan_datos');
});

p('7. Mercado Público caído no falla: informa y continúa con respaldo de correos/orden', () => {
    const oc = {
        numeroOC: '1298355-106-AG26',
        proveedor: 'PROVEEDOR ZETA SPA',
        plazoDiasHabiles: 3,
        datos: { multaRegla: { pct: 1, habiles: true, topePct: 20, texto: '1% por día hábil' } },
        recepciones: [{ recId: 'REC-1', guia: '950', fecha: '2026-08-12', unidades: 10, montoNeto: 100000 }]
    };
    const correos = [
        { id: 'c1', fecha: '2026-08-03T15:00:00Z', dir: 'RECIBIDO', de: 'ventas@zeta-ejemplo.cl', asunto: 'OC 1298355-106-AG26', resumen: 'Orden de compra aceptada el 03-08-2026.' }
    ];
    const res = MI.investigar({
        oc,
        mercadoPublico: { ok: false, error: 'tiempo_agotado', datos: null },
        correos,
        hoy: '2026-08-13',
        dependencias: deps
    });
    assert.strictEqual(res.mercadoPublicoOk, false);
    assert.strictEqual(res.aceptacionElegida.fecha, '2026-08-03', 'Debe usar la aceptación del correo si Mercado Público cayó');
    const hAcep = res.hallazgos.find(h => h.campo === 'aceptacion');
    assert.ok(hAcep && /Mercado Público no respondió/i.test(hAcep.fuente));
});

p('8. Respuesta «recibido, lo reviso» NO cuenta como visto bueno y se muestra para leer (con contacto registrado)', () => {
    const oc = { numeroOC: '1298355-107-AG26', proveedor: 'PROVEEDOR ETA SPA' };
    const dest = { direccion: 'dir.salud@ejemplo.cl' };
    const evs = [
        { id: 'e1', fecha: '2026-08-14T15:00:00Z', dir: 'RECIBIDO', de: 'Direccion Salud <dir.salud@ejemplo.cl>', para: 'compras@ejemplo.cl', asunto: 'RE: Informe multa OC 1298355-107-AG26', resumen: 'Recibido, lo reviso durante la tarde.' }
    ];
    const rec = MI.reconocerCorreoPaso({ oc, eventos: evs, paso: 'visto_bueno', despuesDe: '2026-08-13', destinatarios: dest });
    assert.ok(rec, 'Debe mostrar el correo para que la persona lo lea');
    assert.strictEqual(rec.avanza, false, 'Un acuse de recibo NUNCA puede hacer avanzar el paso');
    assert.strictEqual(rec.requiereLectura, true);

    /* En cambio, un visto bueno claro del contacto registrado sí avanza */
    const evsOk = evs.concat([
        { id: 'e2', fecha: '2026-08-14T18:00:00Z', dir: 'RECIBIDO', de: 'Direccion Salud <dir.salud@ejemplo.cl>', para: 'compras@ejemplo.cl', asunto: 'RE: Informe multa OC 1298355-107-AG26', resumen: 'Doy visto bueno para proceder con el aviso de la multa.' }
    ]);
    const recOk = MI.reconocerCorreoPaso({ oc, eventos: evsOk, paso: 'visto_bueno', despuesDe: '2026-08-13', destinatarios: dest });
    assert.strictEqual(recOk.avanza, true);
    assert.strictEqual(recOk.id, 'e2');
});

p('9. Correo de otra orden NO hace avanzar ningún paso', () => {
    const oc = { numeroOC: '1298355-108-AG26', proveedor: 'PROVEEDOR THETA SPA' };
    const evs = [
        { id: 'otro1', fecha: '2026-08-14T16:00:00Z', dir: 'ENVIADO', de: 'compras@ejemplo.cl', para: 'ventas@theta-ejemplo.cl', asunto: 'Notificación de multa OC 1298355-999-AG26', resumen: 'Se notifica multa por atraso de la OC 1298355-999-AG26.' }
    ];
    const rec = MI.reconocerCorreoPaso({ oc, eventos: evs, paso: 'aviso_proveedor', despuesDe: '2026-08-10' });
    assert.strictEqual(rec, null, 'Un correo que corresponde a otra OC jamás debe hacer avanzar esta orden');
});

p('10. Multa antigua a medio camino (multaProceso existente) abre en el paso que le toca sin perder datos', () => {
    const ocNot = { numeroOC: '1298355-109-AG26', multaProceso: { notificada: '2026-08-10' } };
    const pNot = MI.pasoActualDe(ocNot, '2026-08-12');
    assert.strictEqual(pNot.paso, 'respuesta', 'Con notificada previa debe abrir en Respuesta (paso 5)');
    assert.strictEqual(pNot.estadoBanner, 'esperando');

    const ocInf = { numeroOC: '1298355-109-AG26', multaProceso: { notificada: '2026-08-10', descargos: 'sin', informe: '2026-08-18' } };
    const pInf = MI.pasoActualDe(ocInf, '2026-08-19');
    assert.strictEqual(pInf.paso, 'decision', 'Con informe previo debe abrir en Decisión (paso 6)');
    assert.strictEqual(MI.hitosDe(ocInf).length, 3, 'Debe conservar todos los hitos previos');
});

p('11. Cálculo exacto: 1% por día sobre dos entregas de $401.200 con 4 días y $321.101 con 11 días = $51.369', () => {
    /* Aceptación 2026-08-03 (lunes), plazo 2 días hábiles -> vence 2026-08-05 (miércoles).
       +4 días hábiles -> 2026-08-11 (martes).
       +11 días hábiles -> 2026-08-20 (jueves). */
    const oc = {
        numeroOC: '1298355-110-AG26',
        proveedor: 'PROVEEDOR IOTA SPA',
        aceptada: '2026-08-03',
        plazoDiasHabiles: 2,
        datos: { totalNeto: 722301, multaRegla: { pct: 1, habiles: true, topePct: 20, texto: '1% del valor neto por cada día hábil de atraso, tope 20%' } },
        multaCalculo: { base: 'entrega', netos: { 'REC-1': 401200, 'REC-2': 321101 } },
        recepciones: [
            { recId: 'REC-1', guia: '1001', fecha: '2026-08-11', unidades: 100 },
            { recId: 'REC-2', guia: '1002', fecha: '2026-08-20', unidades: 80 }
        ]
    };
    const res = MI.investigar({ oc, hoy: '2026-08-21', dependencias: deps });
    assert.strictEqual(res.calculo.filas[0].dias, 4);
    assert.strictEqual(res.calculo.filas[1].dias, 11);
    assert.strictEqual(res.calculo.filas[0].multa, 16048);
    assert.strictEqual(res.calculo.filas[1].multa, 35321);
    assert.strictEqual(res.calculo.total, 51369, 'La suma exacta de ambas entregas debe ser $51.369');
});

p('12. Resumen de llegada en palabras y bloqueo de avisar sin acta/firma/visto bueno', () => {
    const oc = {
        numeroOC: '1298355-111-AG26',
        proveedor: 'PROVEEDOR KAPPA SPA',
        aceptada: '2026-08-03',
        plazoDiasHabiles: 2,
        datos: { multaRegla: { pct: 1, habiles: true, topePct: 20, texto: '1% por día hábil' } },
        lineas: [{ descripcion: 'JERINGAS', cantidad: 350, dist: { sar: 350 }, recibido: { sar: 340 } }],
        recepciones: [{ recId: 'REC-1', guia: '1201', fecha: '2026-08-10', unidades: 340, montoNeto: 100000 }],
        multaProceso: { acta: '2026-08-11', informeFirmado: '2026-08-12' } /* falta vistoBueno */
    };
    const lleg = MI.resumenLlegada(oc);
    assert.strictEqual(lleg[0].texto, '340 de 350, faltaron 10');
    const res = MI.investigar({ oc, hoy: '2026-08-13', dependencias: deps });
    assert.strictEqual(res.puedeAvisar, false, 'Sin visto bueno escrito no se puede avisar al proveedor');
});

/* ---------------- Pruebas nuevas de correcciones (Puntos 1 al 8 y 10) ---------------- */

p('13. (Punto 1) Visto bueno con negaciones, preguntas e historial citado NUNCA avanza', () => {
    const oc = { numeroOC: '1298355-201-AG26', proveedor: 'PROVEEDOR UNO SPA' };
    const dest = { direccion: 'dir.salud@ejemplo.cl' };
    const frasesBloqueadas = [
        'No apruebo esta multa porque falta revisar la guía.',
        'La multa no está autorizada todavía.',
        'No puedo dar visto bueno mientras no aclaren el plazo.',
        'Aún sin visto bueno, te confirmo mañana.',
        'Rechazo el cobro de esta multa.',
        '¿Doy el visto bueno hoy o esperamos a Jurídica?',
        'Te confirmo luego.\n\nEl 13-08-2026 Compras escribió:\n> Solicito doy visto bueno para proceder con la multa.'
    ];
    frasesBloqueadas.forEach((resumen, idx) => {
        const evs = [{ id: 'neg-' + idx, fecha: '2026-08-14T12:00:00Z', dir: 'RECIBIDO', de: 'dir.salud@ejemplo.cl', para: 'compras@ejemplo.cl', asunto: 'RE: Multa OC 1298355-201-AG26', resumen }];
        const rec = MI.reconocerCorreoPaso({ oc, eventos: evs, paso: 'visto_bueno', despuesDe: '2026-08-13', destinatarios: dest });
        assert.strictEqual(rec && rec.avanza, false, 'NO debe avanzar con: ' + resumen);
        if (rec) assert.strictEqual(rec.requiereLectura, true, 'Debe quedar como Léelo tú: ' + resumen);
    });
});

p('14. (Punto 2) Solo vale el contacto registrado en el directorio: otro centro (direccion.otrocentro@) o directorio vacío NO avanzan', () => {
    const oc = { numeroOC: '1298355-202-AG26', proveedor: 'PROVEEDOR DOS SPA' };
    const evOtroCentro = [{ id: 'c1', fecha: '2026-08-14T12:00:00Z', dir: 'RECIBIDO', de: 'Direccion Otro Centro <direccion.otrocentro@ejemplo.cl>', para: 'compras@ejemplo.cl', asunto: 'RE: OC 1298355-202-AG26', resumen: 'Doy visto bueno para proceder con la multa.' }];

    /* Sin contacto registrado en directorio -> pide registrarlo y no propone nada */
    const rSinDir = MI.reconocerCorreoPaso({ oc, eventos: evOtroCentro, paso: 'visto_bueno', despuesDe: '2026-08-13', destinatarios: {} });
    assert.strictEqual(rSinDir.avanza, false);
    assert.strictEqual(rSinDir.sinContacto, true);

    /* Con contacto oficial registrado -> direccion.otrocentro@ queda ignorado */
    const rOtro = MI.reconocerCorreoPaso({ oc, eventos: evOtroCentro, paso: 'visto_bueno', despuesDe: '2026-08-13', destinatarios: { direccion: 'dir.salud@ejemplo.cl' } });
    assert.strictEqual(rOtro, null, 'Un correo de otro centro NO debe reconocerse como Dirección de Salud');
});

p('15. (Punto 3) Informe firmado: negaciones, devoluciones con PDF o PDF solo NO cuentan como firmado', () => {
    const oc = { numeroOC: '1298355-203-AG26', proveedor: 'PROVEEDOR TRES SPA' };
    const dest = { mariel: 'jefatura.sar@ejemplo.cl' };
    const casosNo = [
        { resumen: 'Todavía no está firmado, lo veo mañana.', adjuntos: ['informe.pdf'] },
        { resumen: 'Falta la firma en la hoja 2.', adjuntos: ['informe_oc.pdf'] },
        { resumen: 'Te devuelvo el informe con correcciones.', adjuntos: ['informe_revisado.pdf'] },
        { resumen: 'Adjunto el documento para que lo revises.', adjuntos: ['informe_multa.pdf'] },
        { resumen: '¿Quedó listo?\n\n> Adjunto el informe firmado.', adjuntos: ['informe.pdf'] }
    ];
    casosNo.forEach((c, i) => {
        const ev = { id: 'f-' + i, fecha: '2026-08-14T13:00:00Z', dir: 'RECIBIDO', de: 'jefatura.sar@ejemplo.cl', para: 'compras@ejemplo.cl', asunto: 'RE: Informe OC 1298355-203-AG26', resumen: c.resumen, adjuntos: c.adjuntos };
        const rec = MI.reconocerCorreoPaso({ oc, eventos: [ev], paso: 'informe_firmado', despuesDe: '2026-08-13', destinatarios: dest });
        assert.strictEqual(rec && rec.avanza, false, 'NO debe dar por firmado: ' + c.resumen);
    });

    /* Confirmación afirmativa clara sin negación ni pregunta sí avanza */
    const evSi = { id: 'f-ok', fecha: '2026-08-14T15:00:00Z', dir: 'RECIBIDO', de: 'jefatura.sar@ejemplo.cl', para: 'compras@ejemplo.cl', asunto: 'RE: Informe OC 1298355-203-AG26', resumen: 'Adjunto el informe firmado para continuar.', adjuntos: ['informe_firmado.pdf'] };
    const recSi = MI.reconocerCorreoPaso({ oc, eventos: [evSi], paso: 'informe_firmado', despuesDe: '2026-08-13', destinatarios: dest });
    assert.strictEqual(recSi.avanza, true);
    assert.strictEqual(recSi.id, 'f-ok');
});

p('16. (Punto 4) Pago: correo ENVIADO a Contabilidad solo es «cobro_pedido»; «pago_confirmado» exige correo RECIBIDO de Contabilidad', () => {
    const oc = { numeroOC: '1298355-204-AG26', proveedor: 'PROVEEDOR CUATRO SPA' };
    const dest = { contabilidad: 'contabilidad@ejemplo.cl' };
    const evEnviado = { id: 'cob1', fecha: '2026-08-20T12:00:00Z', dir: 'ENVIADO', de: 'compras@ejemplo.cl', para: 'contabilidad@ejemplo.cl', asunto: 'Cobro o descuento de multa OC 1298355-204-AG26', resumen: 'Solicitamos gestionar el descuento de multa resuelta.' };

    const recPedido = MI.reconocerCorreoPaso({ oc, eventos: [evEnviado], paso: 'cobro_pedido', despuesDe: '2026-08-19', destinatarios: dest });
    assert.strictEqual(recPedido.avanza, true);

    const recPagoSoloEnv = MI.reconocerCorreoPaso({ oc, eventos: [evEnviado], paso: 'pago_confirmado', despuesDe: '2026-08-19', destinatarios: dest });
    assert.strictEqual(recPagoSoloEnv, null, 'El correo ENVIADO pidiendo cobro NUNCA puede confirmar pago');

    const evContNeg = { id: 'pag0', fecha: '2026-08-21T12:00:00Z', dir: 'RECIBIDO', de: 'contabilidad@ejemplo.cl', para: 'compras@ejemplo.cl', asunto: 'RE: Cobro multa OC 1298355-204-AG26', resumen: 'Todavía no ha sido descontada la multa, queda para el próximo pago.' };
    const recPagoNeg = MI.reconocerCorreoPaso({ oc, eventos: [evEnviado, evContNeg], paso: 'pago_confirmado', despuesDe: '2026-08-19', destinatarios: dest });
    assert.strictEqual(recPagoNeg.avanza, false, 'Negación de Contabilidad no confirma pago');

    const evContOk = { id: 'pag1', fecha: '2026-08-22T12:00:00Z', dir: 'RECIBIDO', de: 'contabilidad@ejemplo.cl', para: 'compras@ejemplo.cl', asunto: 'RE: Cobro multa OC 1298355-204-AG26', resumen: 'Confirmamos que la multa ya fue descontada de la factura.' };
    const recPagoOk = MI.reconocerCorreoPaso({ oc, eventos: [evEnviado, evContOk], paso: 'pago_confirmado', despuesDe: '2026-08-19', destinatarios: dest });
    assert.strictEqual(recPagoOk.avanza, true);
    assert.strictEqual(recPagoOk.id, 'pag1');
});

p('17. (Punto 6) Fuerza mayor mencionada por proveedor (aun con adjunto) es «invocada, la evalúa Jurídica» y NUNCA cierra', () => {
    const oc = {
        numeroOC: '1298355-206-AG26', proveedor: 'PROVEEDOR SEIS SPA', aceptada: '2026-08-03', plazoDiasHabiles: 2,
        datos: { multaRegla: { pct: 1, habiles: true, topePct: 20, texto: '1% por día hábil' } },
        recepciones: [{ recId: 'REC-1', guia: '600', fecha: '2026-08-14', unidades: 10, montoNeto: 100000 }]
    };
    const correos = [{
        id: 'fm1', fecha: '2026-08-12T15:00:00Z', dir: 'RECIBIDO', de: 'ventas@seis-ejemplo.cl',
        asunto: 'OC 1298355-206-AG26', resumen: 'Invocamos fuerza mayor acreditada por corte de ruta, adjuntamos certificado.', adjuntos: ['certificado_ruta.pdf']
    }];
    const res = MI.investigar({ oc, correos, hoy: '2026-08-15', dependencias: deps });
    assert.strictEqual(res.noCorresponde, null, 'Fuerza mayor invocada por proveedor NUNCA propone cierre automático');
    assert.ok(res.fuerzaMayorInvocada && res.fuerzaMayorInvocada.invocada === true);
    assert.ok(/la eval[uú]a Jur[ií]dica/i.test(res.fuerzaMayorInvocada.texto));
});

p('18. (Punto 7) Orden modificada: pregunta o mención en correo NO basta; exige Mercado Público o ficha de la orden', () => {
    const ocBase = {
        numeroOC: '1298355-207-AG26', proveedor: 'PROVEEDOR SIETE SPA', aceptada: '2026-08-03', plazoDiasHabiles: 2,
        datos: { multaRegla: { pct: 1, habiles: true, topePct: 20, texto: '1% por día hábil' } },
        recepciones: [{ recId: 'REC-1', guia: '700', fecha: '2026-08-14', unidades: 10, montoNeto: 100000 }]
    };
    const correosSoloMencion = [{
        id: 'mod1', fecha: '2026-08-10T12:00:00Z', dir: 'RECIBIDO', de: 'ventas@siete-ejemplo.cl',
        asunto: 'OC 1298355-207-AG26', resumen: '¿La orden de compra modificada ya fue emitida o se modificó la orden?'
    }];
    const rCorreo = MI.investigar({ oc: ocBase, correos: correosSoloMencion, hoy: '2026-08-15', dependencias: deps });
    assert.strictEqual(rCorreo.noCorresponde, null, 'Una pregunta o mención en correo NO debe dar la orden por modificada');

    const rMP = MI.investigar({ oc: ocBase, mercadoPublico: { ok: true, datos: { codigoEstado: 9, estado: 'Cancelada', fechas: { aceptacion: '2026-08-03' } } }, hoy: '2026-08-15', dependencias: deps });
    assert.ok(rMP.noCorresponde && rMP.noCorresponde.codigo === 'orden_modificada');

    const rFicha = MI.investigar({ oc: { ...ocBase, modificada: true }, hoy: '2026-08-15', dependencias: deps });
    assert.ok(rFicha.noCorresponde && rFicha.noCorresponde.codigo === 'orden_modificada');
});

p('19. (Punto 8) Destinatarios desde directorio y bloqueo de Copiar mientras quede «[completar»', () => {
    const oc = { numeroOC: '1298355-208-AG26', proveedor: 'PROVEEDOR OCHO SPA' };
    const invMin = { calculo: { filas: [{ id: 'R1', guia: '10', fecha: '2026-08-14', dias: 4, neto: 100000, multa: 4000 }], total: 4000, falta: false } };
    const plIncompleta = MI.plantillaCorreo('acta', oc, invMin, {});
    assert.strictEqual(MI.puedeCopiarCorreo(plIncompleta), false, 'Con [completar] el botón Copiar debe quedar desactivado');

    const plCompleta = MI.plantillaCorreo('acta', oc, invMin, { contabilidad: 'contabilidad@ejemplo.cl', direccion: 'dir.salud@ejemplo.cl' });
    assert.strictEqual(MI.puedeCopiarCorreo(plCompleta), true, 'Con destinatarios del directorio y datos completos debe permitir copiar');
});

p('20. (Punto 10) Faltantes obligatorios para Acta, descargos abiertos antes de 5 días, parciales en palabras y tope en días + %', () => {
    /* 10a) Faltan datos obligatorios para pasar a Acta y dice cuáles */
    const ocIncomp = { numeroOC: '1298355-210-AG26', proveedor: 'PROVEEDOR DIEZ SPA', recepciones: [{ recId: 'R1', guia: '1', fecha: '2026-08-14', unidades: 10 }] };
    const rInc = MI.investigar({ oc: ocIncomp, hoy: '2026-08-15', dependencias: deps });
    assert.strictEqual(rInc.puedePasarAActa, false);
    assert.ok(rInc.faltanParaActa.includes('fecha de aceptación'));
    assert.ok(rInc.faltanParaActa.includes('plazo de entrega en días'));
    assert.ok(rInc.faltanParaActa.includes('cláusula de multa'));

    /* 10b) Informe a Jurídica antes de vencer 5 días hábiles de descargos */
    const ocDesc = { numeroOC: '1298355-210-AG26', multaProceso: { notificada: '2026-08-10' } }; /* vence 2026-08-17 */
    const estAbierto = MI.estadoPlazoDescargos(ocDesc, '2026-08-13', deps);
    assert.strictEqual(estAbierto.plazoAbierto, true);
    assert.ok(/sigue abierto/i.test(estAbierto.aviso));
    const estVencido = MI.estadoPlazoDescargos(ocDesc, '2026-08-18', deps);
    assert.strictEqual(estVencido.plazoAbierto, false);

    /* 10c) Entregas parciales en palabras: «llegaron 340 de 730, quedaban 390 por llegar» */
    const ocPar = {
        lineas: [{ descripcion: 'INSUMO X', cantidad: 730, dist: { sar: 730 } }],
        recepciones: [
            { recId: 'R1', guia: '201', fecha: '2026-08-10', unidades: 340 },
            { recId: 'R2', guia: '202', fecha: '2026-08-14', unidades: 390 }
        ]
    };
    const llegPar = MI.resumenLlegada(ocPar);
    assert.strictEqual(llegPar[0].texto, 'llegaron 340 de 730, quedaban 390 por llegar');

    /* 10d) Tope en días además de tope en % (como términos de la 784: tope 20 días y 20%) */
    const tdr784 = 'VIII. MULTAS Y SANCIONES:\n1 Incumplimiento en plazo de entrega: 1% del valor neto por cada día hábil de atraso, con un tope de 20 días.\nCon todo, las multas no podrán exceder del 20% del monto total.';
    const ex784 = L.extraerCorreo(tdr784);
    assert.strictEqual(ex784.multaRegla.topeDias, 20);
    assert.strictEqual(ex784.multaRegla.topePct, 20);
    const r784 = MI.investigar({
        oc: { numeroOC: '1298355-784-AG26', aceptada: '2026-08-03', plazoDiasHabiles: 2, recepciones: [{ recId: 'R1', guia: '1', fecha: '2026-08-12', unidades: 10, montoNeto: 100000 }] },
        documentos: [{ id: 't784', nombre: 'TDR_784.pdf', tipo: 'TDR', origen: 'orden', texto: 'PLAZO DE ENTREGA: 2 días hábiles\n' + tdr784 }],
        hoy: '2026-08-13',
        dependencias: deps
    });
    const hCl784 = r784.hallazgos.find(h => h.campo === 'clausula');
    assert.ok(hCl784 && hCl784.valorTexto.includes('tope 20 días') && hCl784.valorTexto.includes('tope 20%'), hCl784 && hCl784.valorTexto);
});

console.log(`\nResultado multa-investiga.js: ${ok} ok, ${fallas} fallas`);
process.exit(fallas ? 1 : 0);
