/* Regularización de ingresos y etiquetado de stock antiguo (regularizacion-ingresos.js, DECISIONES 4.328).
   Uso: node tests/regularizacion.js
   Reglas puras (pendiente, ratificado/excedente, anulación), movimientos que acepta SAR_Mov, grupo de bultos, y el guardado y la
   anulación completos contra un Firestore en memoria con transacciones optimistas (incluidas dos regularizaciones a la vez). */
'use strict';
const assert = require('assert'), path = require('path');
const { crearFirestore } = require('./firestore-memoria.js');

globalThis.window = globalThis;
const form = {};
globalThis.document = { getElementById: (id) => form[id] || null, createElement: () => ({ dataset: {}, appendChild() {}, setAttribute() {} }), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], readyState: 'complete', body: { dataset: { userRole: 'operador' } } };
const avisos = []; window.showToast = (t, m, tipo) => avisos.push({ t, m, tipo });

let n = 0, mal = 0; const pruebas = [];
const t = (nombre, f) => pruebas.push([nombre, f]);
const raiz = (f) => path.join(__dirname, '..', f);
function cargar(f) { delete require.cache[require.resolve(raiz(f))]; return require(raiz(f)); }

function entorno() {
  const fsm = crearFirestore();
  window.firebaseFirestore = fsm.F; window.firebaseDb = {}; window.firebaseAuth = { currentUser: { email: 'bodega@sar.cl' } };
  window.SAR_Cola = null;
  cargar('correlativos.js'); cargar('movimientos.js');
  const B = cargar('bultos.js');
  B.reservarTramo = async () => 0;   /* sin tramo sin internet en las pruebas */
  B.modalSeleccionImpresion = async () => ({ impreso: false });
  const R = cargar('regularizacion-ingresos.js');
  fsm.poner('Insumos', 'gasa', { name: 'GASA ESTERIL 10X10', quantity: 100, location: 'Bodega Central', batch: 'L1', expirationDate: '2030-01-31', batches: [{ batch: 'L1', quantity: 100, expirationDate: '2030-01-31' }], criticalLimit: 10 });
  fsm.poner('Contadores', 'correlativo-bultos-' + new Date().getFullYear(), { valor: 100 });
  return { fsm, B, R };
}
function llenar(o) {
  const v = (value, extra) => ({ value: String(value), checked: false, innerHTML: '', disabled: false, options: [], appendChild() {}, querySelector: () => null, querySelectorAll: () => [], classList: { toggle() {}, add() {}, remove() {} }, ...(extra || {}) });
  Object.keys(form).forEach(k => delete form[k]);
  Object.assign(form, {
    'reg-insumo': v(o.nombre || 'GASA ESTERIL 10X10'), 'reg-lote': v(o.lote || 'L1'), 'reg-sin-lote': v('', { checked: false }),
    'reg-vence': v(o.vence || '2030-01-31'), 'reg-sin-vence': v('', { checked: false }), 'reg-tipoInsumo': v('medico'),
    'reg-cantidad': v(o.cantidad), 'reg-u-interior': v(o.uInterior || 10), 'reg-categoria': v('General'), 'reg-proveedor': v(o.proveedor || ''),
    'reg-bodega': v(o.bodega || 'Bodega Central', { selectedOptions: [{ dataset: { id: '' } }] }), 'reg-oc': v(''), 'reg-codigoMP': v(''),
    'reg-tipoCompra': v('S/I'), 'reg-obs': v(o.obs || ''), 'reg-btn-submit': v('')
  });
}
const anio = new Date().getFullYear();
const movs = (fsm) => [...fsm.datos.entries()].filter(([k]) => k.startsWith('Historial_Movimientos/')).map(([k, d]) => ({ id: k.split('/')[1], ...d }));
const bultos = (fsm) => [...fsm.datos.entries()].filter(([k]) => k.startsWith('Contadores/bulto-')).map(([, d]) => d);

// ---------------- puras ----------------
t('ratificado/excedente: min(contado, pendiente) y el resto es excedente', () => {
  const { R } = entorno();
  assert.deepStrictEqual(R.calcularRatificacionYExcedente(60, 100), { cantidad_contada: 60, cantidad_ratificada: 60, cantidad_excedente: 0 });
  assert.deepStrictEqual(R.calcularRatificacionYExcedente(130, 100), { cantidad_contada: 130, cantidad_ratificada: 100, cantidad_excedente: 30 });
  assert.deepStrictEqual(R.calcularRatificacionYExcedente(5, 0), { cantidad_contada: 5, cantidad_ratificada: 0, cantidad_excedente: 5 });
});
t('bultos activos: la caja principal no se suma con sus interiores; anuladas y vacías no cuentan', () => {
  const { R } = entorno(), b = (o) => ({ tipo: 'bulto', nombre: 'GASA', lote: 'L1', bodega: 'Bodega Central', estado: 'CERRADA', contenido: 10, ...o });
  const l = [b({ folio: 'P', contenido: 30 }), b({ folio: 'H1', nivel: 'interior', padre: 'P' }), b({ folio: 'H2', nivel: 'interior', padre: 'X' }), b({ folio: 'A', anulado: true }), b({ folio: 'V', estado: 'VACIA' })];
  assert.deepStrictEqual(R.sumarBultosActivosLote(l, { nombre: 'gasa', lote: 'l1', bodega: 'Bodega Central' }), { sumaUnidades: 40, cajasPrincipales: 1, interioresHuerfanos: 1 });
});
t('anulación: revierte solo el excedente; con reubicación devuelve lo ratificado al origen', () => {
  const { R } = entorno();
  assert.deepStrictEqual(R.calcularReversionAnulacion({ cantidad_excedente: 20, cantidad_ratificada: 40, modoBodega: 'misma' }), { descontarEnDestino: 20, devolverAOrigen: 0, deltaGlobal: -20, reubicado: false });
  assert.deepStrictEqual(R.calcularReversionAnulacion({ cantidad_excedente: 5, cantidad_ratificada: 40, modoBodega: 'reubicar', bodegaOrigenReubicacion: 'Transitoria' }), { descontarEnDestino: 45, devolverAOrigen: 40, deltaGlobal: -5, reubicado: true });
  assert.ok(!R.puedeAnularRegularizacion({ estado: 'ACTIVA' }, [{ folio: 'B', contenido: 9, inicial: 10 }]).ok);
  assert.ok(R.puedeAnularRegularizacion({ estado: 'ACTIVA' }, [{ folio: 'B', contenido: 10, inicial: 10, historial: [{ accion: 'CREADO' }] }]).ok);
});
t('movimientos: SAR_Mov.armar acepta REGULARIZACION (misma bodega y reubicación) y ANULACION_REGULARIZACION, con ≤ 45 campos', () => {
  const { R } = entorno(), M = window.SAR_Mov;
  const base = { folioReg: 'REG-2026-00001', ctx: { nom: 'GASA', lote: 'L1', vence: '2030-01-31', categoria: 'General', bodega: 'Bodega Central', uInterior: 10, rectificaciones: { vence: { anterior: '2029-01-31', nuevo: '2030-01-31' } } },
    re: { cantidad_contada: 130, cantidad_ratificada: 100, cantidad_excedente: 30 }, insumoDestinoId: 'gasa', folioPadre: 'BUL-2026-000101', foliosHijos: ['BUL-2026-000102'], totalEtiquetas: 2, user: 'bodega@sar.cl', observaciones: 'x'.repeat(5000) };
  const a = M.armar(R.armarMovRegularizacion(base));
  assert.strictEqual(a.delta, 30); assert.strictEqual(a.bodegaOrigen, 'AJUSTE'); assert.strictEqual(a.bodegaDestino, 'Bodega Central'); assert.ok(Object.keys(a).length + 1 <= M.MAX_CAMPOS);
  assert.ok(a.observacion.length <= 3000 && a.observations.length <= 3000);
  assert.deepStrictEqual(M.porBodega(a), [{ bodega: 'Bodega Central', delta: 30 }]);
  const b = M.armar(R.armarMovRegularizacion({ ...base, reubica: true, insumoOrigenId: 'gasa-t', bodegaOrigenReubicacion: 'Transitoria' }));
  assert.deepStrictEqual(M.porBodega(b), [{ bodega: 'Transitoria', delta: -100 }, { bodega: 'Bodega Central', delta: 130 }]);
  const reg = { folio: 'REG-2026-00001', insumoId: 'gasa', nombre: 'GASA', lote: 'L1', bodega: 'Bodega Central', cantidad_contada: 130, cantidad_ratificada: 100, cantidad_excedente: 30, modoBodega: 'reubicar', bodegaOrigenReubicacion: 'Transitoria' };
  const c = M.armar(R.armarMovAnulacion(reg, R.calcularReversionAnulacion(reg), 'bodega@sar.cl'));
  assert.strictEqual(c.delta, -30); assert.strictEqual(c.revierteA, 'reg-REG-2026-00001');
  assert.deepStrictEqual(M.porBodega(c), [{ bodega: 'Bodega Central', delta: -130 }, { bodega: 'Transitoria', delta: 100 }]);
  const d = M.armar(R.armarMovAnulacion({ ...reg, modoBodega: 'misma' }, R.calcularReversionAnulacion({ ...reg, modoBodega: 'misma' }), 'bodega@sar.cl'));
  assert.deepStrictEqual(M.porBodega(d), [{ bodega: 'Bodega Central', delta: -30 }]);
});
t('bultos: armarGrupoBultosCaja arma 1 caja + interiores; la última interior incompleta queda ABIERTA', () => {
  const { B } = entorno();
  const g = B.armarGrupoBultosCaja({ folioPadre: 'BUL-2026-000001', foliosHijos: ['BUL-2026-000002', 'BUL-2026-000003', 'BUL-2026-000004'], nombre: 'GASA', cantidadContada: 25, uInterior: 10, estadoCaja: 'ABIERTA', regularizacionId: 'REG-2026-00001', usuario: 'b@sar.cl' });
  assert.strictEqual(g.todos.length, 4); assert.strictEqual(g.padre.estado, 'ABIERTA'); assert.strictEqual(g.padre.contenido, 25);
  assert.deepStrictEqual(g.interiores.map(x => [x.contenido, x.estado, x.padre]), [[10, 'CERRADA', 'BUL-2026-000001'], [10, 'CERRADA', 'BUL-2026-000001'], [5, 'ABIERTA', 'BUL-2026-000001']]);
  assert.ok(g.todos.every(x => x.regularizacionId === 'REG-2026-00001'));
  assert.ok(B.anulado({ estado: 'ANULADA' }) && !B.anulado({ estado: 'CERRADA' }));
});

t('lote → nombre: encuentra el producto por lote sin importar guiones/espacios, filtra por mes de vencimiento y mira las etiquetas', () => {
  const { R } = entorno();
  const ins = [
    { id: 'a', name: 'GASA ESTERIL 10X10', location: 'Bodega Central', batches: [{ batch: 'L-2451 B', quantity: 40, expirationDate: '2030-01-31' }] },
    { id: 'b', name: 'COMPRESA GASA 10 X 10', location: 'Transitoria', batches: [{ batch: 'L2451B', quantity: 5, expirationDate: '2031-05-31' }] },
    { id: 'c', name: 'GUANTE NITRILO M', location: 'Bodega Central', batches: [{ batch: 'X1', quantity: 9, expirationDate: '2030-01-15' }] }
  ];
  const bul = [{ tipo: 'bulto', nombre: 'APOSITO TRANSPARENTE', lote: 'AP-77', vence: '2029-03-31', bodega: 'Bodega Central', insumoId: 'd', estado: 'CERRADA', contenido: 3 },
    { tipo: 'bulto', nombre: 'ANULADO', lote: 'AP-77', estado: 'ANULADA' }];
  assert.deepStrictEqual(R.buscarProductoPorLote('l2451b', '', ins, bul).map(x => x.nombre), ['GASA ESTERIL 10X10', 'COMPRESA GASA 10 X 10']);
  assert.deepStrictEqual(R.buscarProductoPorLote('L 2451-B', '2031-05-10', ins, bul).map(x => x.nombre), ['COMPRESA GASA 10 X 10'], 'con vencimiento: solo el del mismo mes');
  assert.deepStrictEqual(R.buscarProductoPorLote('ap77', '', ins, bul).map(x => x.nombre), ['APOSITO TRANSPARENTE'], 'también desde etiquetas, sin las anuladas');
  assert.deepStrictEqual(R.buscarProductoPorLote('', '2030-01-01', ins, bul).map(x => x.nombre).sort(), ['GASA ESTERIL 10X10', 'GUANTE NITRILO M'], 'sin lote: por mes de vencimiento');
  assert.deepStrictEqual(R.buscarProductoPorLote('S/L', '', ins, bul), []);
  assert.deepStrictEqual(R.buscarProductoPorLote('NOEXISTE', '', ins, bul), []);
});
t('guardar con otro nombre un lote que ya existe: pregunta antes de crear el duplicado; si se cancela no escribe nada', async () => {
  const { fsm, R } = entorno(); let pregunta = null; window.SAR_Progreso = { confirmar: async (o) => { pregunta = o; return false; } };
  llenar({ nombre: 'COMPRESA DE GASA 10X10', lote: 'l1', cantidad: 10 });
  await R._pruebas.recargar(); await R._pruebas.guardar();
  assert.ok(pregunta && /GASA ESTERIL 10X10/.test(pregunta.texto));
  assert.strictEqual([...fsm.datos.keys()].filter(k => k.startsWith('Insumos/')).length, 1); assert.strictEqual(movs(fsm).length, 0); assert.strictEqual(bultos(fsm).length, 0);
  delete window.SAR_Progreso;
});

// ---------------- guardado y anulación completos ----------------
t('guardar: 60 contadas de un lote con 100 en sistema → ratifica 60, el stock NO cambia, 1 caja + 6 interiores, REG y movimiento', async () => {
  const { fsm, R } = entorno(); llenar({ cantidad: 60 });
  await R._pruebas.recargar(); await R._pruebas.guardar();
  const ins = fsm.leer('Insumos', 'gasa'); assert.strictEqual(ins.quantity, 100); assert.strictEqual(ins.batches[0].quantity, 100);
  assert.strictEqual(bultos(fsm).length, 7);
  const reg = fsm.leer('Contadores', `reg-REG-${anio}-00001`); assert.ok(reg, avisos.map(a => a.m).join(' | '));
  assert.strictEqual(reg.cantidad_ratificada, 60); assert.strictEqual(reg.cantidad_excedente, 0);
  const m = movs(fsm); assert.strictEqual(m.length, 1); assert.strictEqual(m[0].id, `reg-REG-${anio}-00001`); assert.strictEqual(m[0].type, 'REGULARIZACION'); assert.strictEqual(m[0].delta, 0); assert.strictEqual(m[0].user, 'bodega@sar.cl');
});
t('después de guardar, el formulario queda en blanco para el siguiente producto (se conserva la bodega)', async () => {
  const { R } = entorno(); llenar({ cantidad: 60, obs: 'caja rota', proveedor: 'MEDIPLEX', bodega: 'Bodega de Oxigeno' });
  form['reg-oc'].value = '1298355-9-CM26'; form['reg-u-interior'].value = '12'; form['reg-sin-vence'].checked = true;
  await R._pruebas.recargar(); await R._pruebas.guardar();
  ['reg-insumo', 'reg-lote', 'reg-vence', 'reg-cantidad', 'reg-obs', 'reg-oc', 'reg-proveedor', 'reg-codigoMP', 'reg-tipoCompra'].forEach(id => assert.strictEqual(form[id].value, '', id + ' quedó con «' + form[id].value + '»'));
  assert.strictEqual(form['reg-u-interior'].value, '1'); assert.strictEqual(form['reg-sin-vence'].checked, false); assert.strictEqual(form['reg-sin-lote'].checked, false);
  assert.strictEqual(form['reg-bodega'].value, 'Bodega de Oxigeno');
});
t('unidades sueltas (sin caja): solo etiquetas de UNIDAD, sin Caja Principal; cuentan como etiquetado y se pueden anular', async () => {
  const { fsm, R } = entorno(); window.SAR_Progreso = { confirmar: async () => false };
  llenar({ cantidad: 3 }); R._pruebas.estadoCaja('SUELTA');
  await R._pruebas.recargar(); await R._pruebas.guardar();
  const bs = bultos(fsm); assert.strictEqual(bs.length, 3, avisos.map(a => a.m).join(' | '));
  assert.ok(bs.every(b => b.nivel === 'unidad' && b.suelta === true && !b.padre && b.contenido === 1 && b.estado === 'ETIQUETADA' && /^UNI-\d{4}-\d{6}$/.test(b.folio)));
  assert.deepStrictEqual(bs.map(b => b.n).sort(), [1, 2, 3]); assert.ok(bs.every(b => b.de === 3));
  const reg = fsm.leer('Contadores', `reg-REG-${anio}-00001`); assert.strictEqual(reg.bultoPadre, ''); assert.strictEqual(reg.bultosInteriores.length, 3); assert.strictEqual(reg.unidadesSueltas, true);
  assert.strictEqual(reg.cantidad_ratificada, 3); assert.strictEqual(fsm.leer('Insumos', 'gasa').quantity, 100);
  assert.strictEqual(movs(fsm)[0].estadoCaja, 'SUELTA');
  // las 3 unidades cuentan como ya etiquetadas: 100 contadas después → ratifica 97 y +3 de excedente
  window.SAR_Progreso = { confirmar: async () => true };   // 4.358: el lote ya tiene 3 u. etiquetadas → «¿Es stock adicional?» → sí
  llenar({ cantidad: 100 }); R._pruebas.estadoCaja('CERRADA'); await R._pruebas.guardar();
  const r2 = fsm.leer('Contadores', `reg-REG-${anio}-00002`); assert.strictEqual(r2.cantidad_ratificada, 97); assert.strictEqual(r2.cantidad_excedente, 3);
  // anular la primera (sueltas)
  window.SAR_Progreso = { confirmar: async () => true };
  await R._pruebas.anular(`REG-${anio}-00001`);
  assert.ok(bultos(fsm).filter(b => b.nivel === 'unidad').every(b => b.estado === 'ANULADA'));
  delete window.SAR_Progreso;
});
t('una unidad ya entregada no cuenta como etiquetada y bloquea la anulación', () => {
  const { R } = entorno();
  const u = (o) => ({ tipo: 'bulto', nivel: 'unidad', nombre: 'GASA', lote: 'L1', bodega: 'Bodega Central', estado: 'ETIQUETADA', contenido: 1, inicial: 1, ...o });
  assert.strictEqual(R.sumarBultosActivosLote([u({ folio: 'U1' }), u({ folio: 'U2', estado: 'ENTREGADA' })], { nombre: 'GASA', lote: 'L1', bodega: 'Bodega Central' }).sumaUnidades, 1);
  assert.ok(!R.puedeAnularRegularizacion({ estado: 'ACTIVA' }, [u({ folio: 'U2', estado: 'ENTREGADA' })]).ok);
});
t('guardar dos veces: la 2.ª caja de 60 solo ratifica los 40 pendientes y suma 20 de excedente (100 → 120)', async () => {
  const { fsm, R } = entorno(); llenar({ cantidad: 60 });
  await R._pruebas.recargar(); await R._pruebas.guardar();
  llenar({ cantidad: 60 }); await R._pruebas.guardar();
  const ins = fsm.leer('Insumos', 'gasa'); assert.strictEqual(ins.quantity, 120); assert.strictEqual(ins.batches.find(b => b.batch === 'L1').quantity, 120);
  const r2 = fsm.leer('Contadores', `reg-REG-${anio}-00002`); assert.strictEqual(r2.cantidad_ratificada, 40); assert.strictEqual(r2.cantidad_excedente, 20);
  assert.strictEqual(movs(fsm).find(x => x.id === `reg-REG-${anio}-00002`).delta, 20);
});
t('a la vez: dos personas regularizan 70 del mismo lote (100 en sistema) → se ratifica 100 en total, excedente 40, stock 140', async () => {
  const { fsm } = entorno(); llenar({ cantidad: 70 });
  const R1 = cargar('regularizacion-ingresos.js'), R2 = cargar('regularizacion-ingresos.js');
  await Promise.all([R1._pruebas.recargar(), R2._pruebas.recargar()]);
  await Promise.all([R1._pruebas.guardar(), R2._pruebas.guardar()]);
  const regs = [1, 2].map(k => fsm.leer('Contadores', `reg-REG-${anio}-0000${k}`)); assert.ok(regs.every(Boolean), avisos.map(a => a.m).join(' | '));
  assert.strictEqual(regs[0].cantidad_ratificada + regs[1].cantidad_ratificada, 100);
  assert.strictEqual(regs[0].cantidad_excedente + regs[1].cantidad_excedente, 40);
  assert.strictEqual(fsm.leer('Insumos', 'gasa').quantity, 140);
  assert.strictEqual(movs(fsm).reduce((s, m) => s + m.delta, 0), 40);
});
t('producto nuevo (hallazgo): crea la ficha con todo como excedente', async () => {
  const { fsm, R } = entorno(); llenar({ nombre: 'APOSITO NUEVO', lote: 'Z9', cantidad: 12, uInterior: 12 });
  await R._pruebas.recargar(); await R._pruebas.guardar();
  const id = [...fsm.datos.keys()].find(k => k.startsWith('Insumos/ing_')); assert.ok(id, avisos.map(a => a.m).join(' | '));
  const d = fsm.datos.get(id); assert.strictEqual(d.quantity, 12); assert.strictEqual(d.batches[0].batch, 'Z9'); assert.strictEqual(d.origenOC, true, 'visible con la fase «solo OC»');
  assert.strictEqual(movs(fsm)[0].delta, 12); assert.strictEqual(movs(fsm)[0].bodegaOrigen, 'AJUSTE');
});
t('anular: revierte solo el excedente, deja las etiquetas ANULADAS y un movimiento inverso; no se puede anular dos veces', async () => {
  const { fsm, R } = entorno(); window.SAR_Progreso = { confirmar: async () => true };
  llenar({ cantidad: 130 }); await R._pruebas.recargar(); await R._pruebas.guardar();
  assert.strictEqual(fsm.leer('Insumos', 'gasa').quantity, 130);
  await R._pruebas.anular(`REG-${anio}-00001`);
  assert.strictEqual(fsm.leer('Insumos', 'gasa').quantity, 100);
  assert.ok(bultos(fsm).every(b => b.estado === 'ANULADA' && b.contenido === 0));
  const inv = movs(fsm).find(x => x.id === `anul-REG-${anio}-00001`); assert.strictEqual(inv.delta, -30); assert.strictEqual(inv.revierteA, `reg-REG-${anio}-00001`);
  avisos.length = 0; await R._pruebas.anular(`REG-${anio}-00001`);
  assert.ok(avisos.some(a => /ya fue anulada/.test(a.m))); assert.strictEqual(fsm.leer('Insumos', 'gasa').quantity, 100);
  delete window.SAR_Progreso;
});
t('anular: si una etiqueta ya tuvo salida, no se anula y el stock no cambia', async () => {
  const { fsm, R } = entorno(); window.SAR_Progreso = { confirmar: async () => true };
  llenar({ cantidad: 130 }); await R._pruebas.recargar(); await R._pruebas.guardar();
  const k = `bulto-BUL-${anio}-000101`, b = fsm.leer('Contadores', k); fsm.poner('Contadores', k, { ...b, contenido: b.contenido - 5 });
  avisos.length = 0; await R._pruebas.anular(`REG-${anio}-00001`);
  assert.ok(avisos.some(a => /egresos/.test(a.m))); assert.strictEqual(fsm.leer('Insumos', 'gasa').quantity, 130);
  delete window.SAR_Progreso;
});

(async () => {
  for (const [nombre, f] of pruebas) {
    try { avisos.length = 0; await f(); n++; console.log('OK    ' + nombre); }
    catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); }
  }
  console.log(`\n${n} OK · ${mal} con falla`);
  process.exit(mal ? 1 : 0);
})();
