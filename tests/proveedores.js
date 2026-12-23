/* Pruebas unitarias Parte 1 (lectura automática de correo v3) y Parte 2 (Directorio de Proveedores).
   Textos sintéticos institucionales SIN datos personales. Sin red.
   Uso: node tests/proveedores.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

globalThis.window = globalThis;
globalThis.document = { body: { dataset: {} }, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] };

const B = require(path.join('..', 'bitacora-oc.js'));
const P = require(path.join('..', 'proveedores.js'));

let ok = 0, mal = 0;
const p = (nombre, fn) => {
  try { fn(); ok++; console.log('ok   ' + nombre); }
  catch (e) { mal++; console.log('FALLA ' + nombre + '\n     ' + e.message); }
};

// ---------------- PARTE 1: SCRIPT_BITACORA v3 (incremental, LockService, sin consulta libre) ----------------
p('SCRIPT_BITACORA: sintaxis válida, cada 15 min, pasada diaria 10d, LockService, escritura condicional y accion actualizar', () => {
  const src = B.SCRIPT_BITACORA;
  assert.doesNotThrow(() => new Function(src), 'SCRIPT_BITACORA tiene error de sintaxis');
  assert.ok(/everyMinutes\(15\)/.test(src), 'falta disparador cada 15 minutos');
  assert.ok(/revisarDiario/.test(src) && /atHour\(3\)/.test(src), 'falta pasada diaria de madrugada');
  assert.ok(/deleteTrigger/.test(src), 'instalar debe borrar disparadores antiguos');
  assert.ok(/LockService\.getScriptLock\(\)/.test(src) && /lock\.releaseLock\(\)/.test(src), 'falta LockService');
  assert.ok(/if\s*\(huboCambios\)\s*\{\s*d\.ultima\s*=\s*ahora;\s*guardar_\(d\);/.test(src), 'debe escribir en Drive solo si hubo cambios');
  assert.ok(/p\.accion\s*===\s*'actualizar'/.test(src), 'falta acción actualizar');
  assert.ok(/MIN_ACTUALIZAR_MS\s*=\s*60000/.test(src) && /CORTE_ACTUALIZAR_MS\s*=\s*20000/.test(src), 'faltan topes 60s / 20s');
  assert.ok(/ARCHIVO\s*=\s*'visor_bitacora_oc_v2\.json'/.test(src), 'debe conservar visor_bitacora_oc_v2.json');
  assert.ok(/SCRIPT_VERSION\s*=\s*6/.test(src), 'falta marca scriptVersion 6');
  assert.ok(!/p\.query|p\.q\b|p\.consulta/.test(src), 'no debe aceptar consulta libre del cliente');
  const fullBit = fs.readFileSync(path.join(__dirname, '..', 'bitacora-oc.js'), 'utf8');
  assert.ok(!/07:00,\s*12:00\s*y\s*17:00/.test(fullBit), 'no deben quedar menciones a 07:00, 12:00 y 17:00');
});

p('extraerContactoCorreo: extrae teléfonos chilenos y cargo desde firma más allá de 450 caracteres y omite citas', () => {
  const relleno = 'Estimados, confirmamos la recepcion de la orden de compra y programacion de despacho institucional segun especificaciones tecnicas acordadas. '.repeat(5);
  assert.ok(relleno.length > 500, 'el cuerpo debe superar los 450 caracteres');
  const cuerpo = [
    relleno,
    '',
    'Atentamente,',
    'Area Comercial Norte',
    'Ejecutivo de Ventas Institucionales',
    'Tel: +56 2 2345 6789 · Cel: 9 8765 4321',
    'Oficina Valparaiso: +56 32 234 5678',
    '',
    'El 20-12-2026 compras.sar@cormumel.cl escribió:',
    '> Por favor confirmar despacho. Fono interno +56 9 1111 2222'
  ].join('\n');
  const c = B.extraerContactoCorreo({
    de: '"Comercial Insumos SpA" <ventas@insumos-ejemplo.cl>',
    cuerpo,
    fecha: '2026-12-21T14:00:00.000Z',
    ordenes: ['1298355-936-CM26']
  });
  assert.ok(c);
  assert.strictEqual(c.correo, 'ventas@insumos-ejemplo.cl');
  assert.strictEqual(c.nombre, 'Comercial Insumos SpA');
  assert.strictEqual(c.cargo, 'Ejecutivo de Ventas Institucionales');
  assert.deepStrictEqual(c.telefonos, ['+56 2 2345 6789', '+56 9 8765 4321', '+56 32 234 5678']);
  assert.strictEqual(c.cuerpo, undefined, 'no debe guardar el cuerpo del correo');
  assert.strictEqual(c.body, undefined);
});

p('extraerContactoCorreo: excluye dominios propios, noreply, mercadopublico y chilecompra', () => {
  const excluidos = [
    'compras.sar@cormumel.cl',
    'bodega@sub.cormumel.cl',
    'equipo@vivirsalud.cl',
    'no-reply@proveedor.cl',
    'noreply@proveedor.cl',
    'avisos@mercadopublico.cl',
    'sistema@chilecompra.cl'
  ];
  excluidos.forEach(correo => {
    assert.strictEqual(B.correoExcluido(correo), true, `debió excluir ${correo}`);
    assert.strictEqual(B.extraerContactoCorreo({ de: correo, cuerpo: 'Fono +56 9 9999 8888' }), null);
  });
  assert.strictEqual(B.correoExcluido('despacho@proveedor-clinico.cl'), false);
});

// ---------------- PARTE 2: PROVEEDORES (RUT, fusión segura, confirmar/corregir/descartar, directorio) ----------------
p('normalizarRut y formatearRut: normalizan RUTs válidos y rechazan inválidos', () => {
  assert.strictEqual(P.normalizarRut('76.506.381-k'), '76506381-K');
  assert.strictEqual(P.formatearRut('76506381-K'), '76.506.381-K');
  assert.strictEqual(P.normalizarRut('9.123.456-7'), '9123456-7');
  assert.strictEqual(P.formatearRut('9123456-7'), '9.123.456-7');
  assert.strictEqual(P.normalizarRut('123'), '');
  assert.strictEqual(P.normalizarRut(''), '');
});

p('fusionarDatosProveedor: agrega nuevos sin confirmar, nunca pisa confirmados/manuales y respeta descartados', () => {
  const existente = {
    rut: '76506381-K',
    rutFmt: '76.506.381-K',
    razonSocial: 'Insumos Clinicos Sur SpA',
    correos: [{ valor: 'confirmado@sur.cl', estado: 'confirmado', origen: 'manual', fecha: '2026-11-01' }],
    telefonos: [{ valor: '+56 2 2222 3333', estado: 'confirmado', origen: 'manual', fecha: '2026-11-01' }],
    contactos: [{ correo: 'confirmado@sur.cl', nombre: 'Mesa Central', cargo: 'Ventas', telefonos: ['+56 2 2222 3333'], estado: 'confirmado', origen: 'manual', fecha: '2026-11-01' }],
    descartados: ['correo:viejo@sur.cl', 'telefono:56944445555']
  };
  const descubiertos = {
    razonSocial: 'OTRO NOMBRE QUE NO DEBE PISAR',
    correos: [
      { valor: 'confirmado@sur.cl', origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' },
      { valor: 'viejo@sur.cl', origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' },
      { valor: 'noreply@sur.cl', origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' },
      { valor: 'despacho@sur.cl', origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' }
    ],
    telefonos: [
      { valor: '+56 9 4444 5555', origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' },
      { valor: '+56 9 7777 8888', origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' }
    ],
    contactos: [
      { correo: 'confirmado@sur.cl', nombre: 'Otro Nombre', cargo: 'Otro Cargo', telefonos: ['+56 9 1111 0000'], origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' },
      { correo: 'despacho@sur.cl', nombre: 'Despacho Sur', cargo: 'Coordinador Logistica', telefonos: ['+56 9 7777 8888'], origen: 'OC 1298355-936-CM26 · correo', fecha: '2026-12-20' }
    ]
  };
  const r1 = P.fusionarDatosProveedor(existente, descubiertos, { rut: '76506381-K' });
  assert.strictEqual(r1.cambios, true);
  assert.strictEqual(r1.doc.razonSocial, 'Insumos Clinicos Sur SpA', 'no debe pisar razón social existente');
  // Confirmado intacto
  const cConf = r1.doc.correos.find(x => x.valor === 'confirmado@sur.cl');
  assert.strictEqual(cConf.estado, 'confirmado');
  assert.strictEqual(cConf.origen, 'manual');
  // Nuevo agregado con estado 'nuevo'
  const cNuevo = r1.doc.correos.find(x => x.valor === 'despacho@sur.cl');
  assert.strictEqual(cNuevo.estado, 'nuevo');
  assert.strictEqual(cNuevo.origen, 'OC 1298355-936-CM26 · correo');
  // Descartados y noreply NO aparecen
  assert.strictEqual(r1.doc.correos.find(x => x.valor === 'viejo@sur.cl'), undefined);
  assert.strictEqual(r1.doc.correos.find(x => x.valor === 'noreply@sur.cl'), undefined);
  assert.strictEqual(r1.doc.telefonos.find(x => x.valor === '+56 9 4444 5555'), undefined);
  assert.ok(r1.doc.telefonos.find(x => x.valor === '+56 9 7777 8888' && x.estado === 'nuevo'));
  // Contacto confirmado intacto
  const contConf = r1.doc.contactos.find(x => x.correo === 'confirmado@sur.cl');
  assert.strictEqual(contConf.nombre, 'Mesa Central');
  assert.strictEqual(contConf.cargo, 'Ventas');

  // Segunda pasada idempotente: sin cambios
  const r2 = P.fusionarDatosProveedor(r1.doc, descubiertos, { rut: '76506381-K' });
  assert.strictEqual(r2.cambios, false);
});

p('aplicarAccionItem: confirmar, corregir y descartar (lo descartado nunca reaparece)', () => {
  let doc = P.fusionarDatosProveedor(null, {
    razonSocial: 'Distribuidora Norte Ltda.',
    correos: [{ valor: 'typo@norte.cl', origen: 'OC 1298355-901-AG26 · correo', fecha: '2026-12-19' }],
    telefonos: [{ valor: '+56 9 5555 6666', origen: 'OC 1298355-901-AG26 · correo', fecha: '2026-12-19' }]
  }, { rut: '77111222-3' }).doc;

  // Corregir correo -> nuevo confirmado manual + viejo descartado
  doc = P.aplicarAccionItem(doc, { tipo: 'correo', valor: 'typo@norte.cl', accion: 'corregir', nuevoValor: 'ventas@norte.cl', usuario: 'op@cormumel.cl', ahora: '2026-12-20T10:00:00Z' });
  assert.strictEqual(doc.correos.length, 1);
  assert.strictEqual(doc.correos[0].valor, 'ventas@norte.cl');
  assert.strictEqual(doc.correos[0].estado, 'confirmado');
  assert.strictEqual(doc.correos[0].origen, 'manual');
  assert.ok(doc.descartados.includes('correo:typo@norte.cl'));

  // Descartar teléfono -> eliminado y bloqueado en descartados
  doc = P.aplicarAccionItem(doc, { tipo: 'telefono', valor: '+56 9 5555 6666', accion: 'descartar', usuario: 'op@cormumel.cl' });
  assert.strictEqual(doc.telefonos.length, 0);
  assert.ok(doc.descartados.includes('telefono:56955556666'));

  // Re-fusión con los mismos correos antiguos: NO reaparece ni typo@norte.cl ni el teléfono descartado
  const re = P.fusionarDatosProveedor(doc, {
    correos: [{ valor: 'typo@norte.cl', origen: 'OC 1298355-901-AG26 · correo', fecha: '2026-12-21' }],
    telefonos: [{ valor: '9 5555 6666', origen: 'OC 1298355-901-AG26 · correo', fecha: '2026-12-21' }]
  }, { rut: '77111222-3' });
  assert.strictEqual(re.cambios, false);
  assert.strictEqual(re.doc.correos.length, 1);
  assert.strictEqual(re.doc.telefonos.length, 0);
});

p('construirDirectorio: cruza Seguimiento_OC con contactos por N° de orden, soporta OC sin RUT y enlaza último correo', () => {
  const ordenes = [
    { id: 'oc-1', numeroOC: '1298355-936-CM26', proveedor: 'Insumos Sur SpA', rutProveedor: '76.506.381-k', emitida: '2026-12-15', descripcion: 'Guantes' },
    { id: 'oc-2', numeroOC: '1298355-940-AG26', proveedor: 'Proveedor Sin Rut', rutProveedor: '', emitida: '2026-12-18', descripcion: 'Gasas' }
  ];
  const datosCorreo = {
    scriptVersion: 3,
    ocs: {
      '1298355-936-CM26': {
        eventos: [{ id: 'ev1', fecha: '2026-12-16T12:00:00Z', dir: 'RECIBIDO', de: 'ventas@sur.cl', asunto: 'Despacho OC 1298355-936-CM26', hilo: 'h55' }]
      }
    },
    contactos: {
      'ventas@sur.cl': { correo: 'ventas@sur.cl', nombre: 'Equipo Ventas Sur', cargo: 'Ejecutivo Comercial', telefonos: ['+56 9 6123 4567'], ordenes: ['1298355-936-CM26'], ultimaFecha: '2026-12-16T12:00:00Z' }
    }
  };
  const dir = P.construirDirectorio({ ordenes, datosCorreo, docsProveedores: [] });
  assert.strictEqual(dir.length, 2);
  const sur = dir.find(x => x.rut === '76506381-K');
  assert.ok(sur);
  assert.strictEqual(sur.rutFmt, '76.506.381-K');
  assert.strictEqual(sur.correos[0].valor, 'ventas@sur.cl');
  assert.strictEqual(sur.correos[0].estado, 'nuevo');
  assert.strictEqual(sur.telefonos[0].valor, '+56 9 6123 4567');
  assert.strictEqual(sur.contactos[0].cargo, 'Ejecutivo Comercial');
  assert.strictEqual(sur.ordenes.length, 1);
  assert.ok(sur.ultimoCorreo && /#all\/h55$/.test(sur.ultimoCorreo.gmailUrl));
  assert.strictEqual(sur.nuevosCount, 3);

  const sinRut = dir.find(x => !x.rut);
  assert.ok(sinRut && sinRut.razonSocial === 'Proveedor Sin Rut' && sinRut.rutFmt === 'Sin RUT');
});

p('firestore.rules incluye la regla Proveedores (isStaff lectura/escritura, isAdmin borrar)', () => {
  const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
  assert.ok(/match\s+\/Proveedores\/\{rutId\}\s*\{[\s\S]*?allow\s+read,\s*create,\s*update:\s*if\s+isStaff\(\);[\s\S]*?allow\s+delete:\s*if\s+isAdmin\(\);/.test(rules));
});

console.log(`\n${ok} ok, ${mal} con falla`);
process.exit(mal ? 1 : 0);
