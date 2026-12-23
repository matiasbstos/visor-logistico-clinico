/* Tendencias de consumo y Excel del contable/disponible (tendencias-consumo.js, informes-excel.js; DECISIONES 4.360).
   Uso: node tests/tendencias-consumo.js
   Consumo total y promedio diario con SAR_Mov.consumoDe (retornos restan, mermas no cuentan); serie semanal; «dura en promedio»
   desde la carga hasta el conteo en 0 o la siguiente reposición (cargas del mismo día = una); proyección de compra con seguridad,
   disponible y en camino; tabla ordenada por cobertura; libro Excel con hojas Contable y Disponible, subtotal por bodega y total;
   lectura de Historial_Movimientos por tipo y caché por período. */
'use strict';
const assert = require('assert'), path = require('path');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const F = crear();
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: {} } };
window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = { currentUser: { email: 'k@sar.cl' } }; window.showToast = () => {};
require(R + 'movimientos.js');
const T = require(R + 'tendencias-consumo.js'), I = require(R + 'informes-excel.js');
const DIA = 864e5, HOY = new Date(2026, 11, 12, 10).getTime(), d = (n) => new Date(HOY - n * DIA);

let n = 0, mal = 0; const pruebas = []; const t = (nombre, f) => pruebas.push([nombre, f]);
const mv = (x) => T.normalizar(x);

t('consumo: suma salidas y conteos de ubicación, resta retornos, ignora merma y traspaso; promedio = total ÷ días', () => {
  const ms = [
    mv({ type: 'CONSUMO_UBICACION', insumoName: 'LIMPIADOR PISO', quantity: 4, date: d(2), bodegaOrigen: 'Aseo', bodegaDestino: 'CONSUMO', ubicacion: 'ASE-M01', ubicacionRuta: 'Bodega Aseo · Mueble 1', contado: 0 }),
    mv({ type: 'SALIDA_SOLICITUD', insumoName: 'Limpiador  piso', quantity: 10, date: d(9), bodegaOrigen: 'Bodega Central', bodegaDestino: 'SERVICIO:ASEO' }),
    mv({ type: 'RETORNO_BANDEJA', insumoName: 'LIMPIADOR PISO', quantity: 2, date: d(9), bodegaOrigen: 'BANDEJA:1', bodegaDestino: 'Bodega Central' }),
    mv({ type: 'merma_inventario', insumoName: 'LIMPIADOR PISO', quantity: 50, date: d(3), bodegaOrigen: 'Aseo', bodegaDestino: 'MERMA' }),
    mv({ type: 'traspaso', insumoName: 'LIMPIADOR PISO', quantity: 6, date: d(5), bodegaOrigen: 'Bodega Central', bodegaDestino: 'Bodega Aseo', ubicacion: 'ASE-M01', ubicacionRuta: 'Bodega Aseo · Mueble 1', delta: 0, deltaOrigen: -6, deltaDestino: 6 })
  ];
  assert.strictEqual(ms[1].clave, 'LIMPIADOR PISO');
  assert.strictEqual(ms[0].zona, 'Bodega Aseo');
  const r = T.resumenConsumo(ms, { dias: 30, hasta: HOY });
  assert.strictEqual(r.total, 12); assert.strictEqual(r.promedioDiario, 0.4); assert.strictEqual(r.movimientos, 3);
  assert.ok(r.semanas.length >= 5 && r.semanas.reduce((s, x) => s + x.q, 0) === 12);
  assert.strictEqual(T.filtrar(ms, { bodega: 'Bodega Central' }).filter(m => m.consumo).length, 2);
});

t('4.417: la proyección cuenta solo lo que usa el SAR; lo entregado a otros centros y a la Corporación queda aparte', () => {
  const M = window.SAR_Mov, q = (x) => M.paraQuien(x);
  assert.deepStrictEqual([q({ type: 'ENTREGA_ACTA', dest: 'UAPO' }), q({ type: 'ENTREGA_ACTA', bodegaDestino: 'CENTRO:BODEGA CENTRAL CORPO' }), q({ type: 'ENTREGA_ACTA', bodegaDestino: 'CENTRO:SAR Elsa Romo' }), q({ type: 'SALIDA_SOLICITUD' }), q({ type: 'CONSUMO_UBICACION' }), q({ type: 'ANULACION_ACTA', bodegaOrigen: 'CENTRO:BODEGA CENTRAL CORPO', bodegaDestino: 'Bodega Central' })], ['CENTRO', 'CORPO', 'SAR', 'SAR', 'SAR', 'CORPO']);
  const g = (type, quantity, x) => mv({ type, insumoName: 'GASA', quantity, date: d(3), bodegaOrigen: 'Bodega Central', ...x });
  const ms = [g('SALIDA_SOLICITUD', 50, { bodegaDestino: 'SERVICIO:Box' }), g('ENTREGA_ACTA', 450, { bodegaDestino: 'CENTRO:BODEGA CENTRAL CORPO' }), g('ENTREGA_ACTA', 30, { dest: 'UAPO' }), g('ANULACION_ACTA', 10, { bodegaOrigen: 'CENTRO:UAPO', bodegaDestino: 'Bodega Central' })];
  const o = { dias: 30, horizonte: 30, seguridadDias: 0 }, s = T.tabla(ms, new Map(), new Map(), { ...o, quien: 'SAR' })[0], a = T.tabla(ms, new Map(), new Map(), { ...o, quien: 'TODO' })[0];
  assert.deepStrictEqual([s.consumo, s.fuera, s.sugerido], [50, 470, 50]); assert.deepStrictEqual([a.consumo, a.fuera, a.sugerido], [520, 470, 520]); assert.deepStrictEqual(T.fueraDe(ms), { centros: 20, corpo: 450 });
});

t('dura en promedio: carga → conteo en 0 = agotado; carga → carga = repuesto; dos cargas el mismo día cuentan como una', () => {
  const U = { ubicacion: 'ASE-M01', ubicacionRuta: 'Bodega Aseo · Mueble 1', insumoName: 'LIMPIADOR PISO' };
  const ms = [
    { ...U, type: 'UBICACION', quantity: 3, date: new Date(HOY - 20 * DIA) },
    { ...U, type: 'traspaso', quantity: 2, date: new Date(HOY - 20 * DIA + 3600e3) },          // misma reposición
    { ...U, type: 'CONSUMO_UBICACION', quantity: 3, contado: 2, date: new Date(HOY - 18 * DIA) }, // queda algo: no cierra
    { ...U, type: 'CONSUMO_UBICACION', quantity: 2, contado: 0, date: new Date(HOY - 17 * DIA) }, // se agotó: 3 días
    { ...U, type: 'UBICACION', quantity: 5, date: new Date(HOY - 10 * DIA) },
    { ...U, type: 'traspaso', quantity: 5, date: new Date(HOY - 5 * DIA) },                       // repuesto a los 5 días
    { ...U, insumoName: 'GUANTES M', type: 'UBICACION', quantity: 100, date: new Date(HOY - 4 * DIA) }
  ].map(mv);
  const r = T.duraciones(ms), lp = r.find(x => x.clave === 'LIMPIADOR PISO');
  assert.deepStrictEqual(lp.ciclos.map(c => [c.dias, c.fin]), [[3, 'agotado'], [5, 'repuesto']]);
  assert.strictEqual(lp.promedio, 4); assert.strictEqual(lp.agotados, 1); assert.ok(lp.abierto);
  const g = r.find(x => x.clave === 'GUANTES M'); assert.strictEqual(g.promedio, null);
});

t('proyección: diario × horizonte + seguridad − disponible − en camino; nunca negativa; cobertura en días', () => {
  assert.deepStrictEqual(T.proyeccion({ diario: 2, horizonte: 30, seguridadDias: 7, disponible: 20, enCamino: 10 }),
    { necesidad: 60, seguridad: 14, disponible: 20, enCamino: 10, sugerido: 44, cobertura: 10 });
  assert.strictEqual(T.proyeccion({ diario: 0.4, horizonte: 60, seguridadDias: 7, disponible: 1, enCamino: 0 }).sugerido, 26);  // 24 + 2,8 − 1 = 25,8 → 26
  assert.strictEqual(T.proyeccion({ diario: 1, horizonte: 30, seguridadDias: 7, disponible: 500 }).sugerido, 0);
  assert.strictEqual(T.proyeccion({ diario: 0, horizonte: 30, disponible: 5 }).cobertura, null);
});

t('tabla: stock por producto (y por bodega), en camino por ID o nombre, orden por cobertura con «sin consumo» al final', () => {
  const stock = [{ nombre: 'Limpiador piso', bodega: 'Bodega Central', disp: 4, codigo: '111' }, { nombre: 'LIMPIADOR PISO', bodega: 'Bodega Aseo', disp: 2, codigo: '' },
    { nombre: 'GUANTES M', bodega: 'Bodega Central', disp: 300, codigo: '' }, { nombre: 'GASA', bodega: 'Bodega Central', disp: 9, codigo: '' }];
  const sm = T.stockMap(stock, ''), cam = T.enCaminoMap([{ lineas: [{ producto: 'Limpiador de piso 1L', codigoMP: '111', pendiente: 12 }, { producto: 'guantes m', pendiente: 100 }] }], sm);
  assert.strictEqual(sm.get('LIMPIADOR PISO').disp, 6); assert.strictEqual(T.stockMap(stock, 'Bodega Aseo').get('LIMPIADOR PISO').disp, 2);
  assert.strictEqual(cam.get('LIMPIADOR PISO'), 12); assert.strictEqual(cam.get('GUANTES M'), 100);
  const ms = [{ type: 'SALIDA_SOLICITUD', insumoName: 'LIMPIADOR PISO', quantity: 30, date: d(1) }, { type: 'SALIDA_SOLICITUD', insumoName: 'GUANTES M', quantity: 60, date: d(1) }].map(mv);
  const filas = T.ordenar(T.tabla(ms, sm, cam, { dias: 30, horizonte: 30, seguridadDias: 7 }), 'cobertura', true);
  assert.deepStrictEqual(filas.map(f => [f.nombre, f.cobertura, f.sugerido]), [['Limpiador piso', 6, 19], ['GUANTES M', 150, 0], ['GASA', null, 0]]);
  assert.strictEqual(T.ordenar(filas, 'sugerido', false)[0].nombre, 'Limpiador piso');
});

t('Excel: hojas Contable y Disponible con encabezados en español, subtotal por bodega y TOTAL; extras solo si hay datos', () => {
  const filas = [
    { nombre: 'GASA', bodega: 'Bodega Central', q: 10, sg: 0, contable: 10, disp: 10, pu: 100, valContable: 1000, valDisp: 1000, estado: 'OK', codigo: '1', actas: [] },
    { nombre: 'ALCOHOL', bodega: 'Bodega Central', q: 0, sg: 3, contable: -3, disp: 0, pu: 50, valContable: -150, valDisp: 0, estado: 'SIN_RESPALDO', codigo: '', actas: [{ acta: 'AE-2026-0001', qty: 3 }] },
    { nombre: '=CMD()', bodega: 'Bodega Aseo', q: 4, sg: 0, contable: 4, disp: 4, pu: 10, valContable: 40, valDisp: 40, estado: 'OK', codigo: '', actas: [] }
  ];
  const h = I.hojas(filas);
  assert.deepStrictEqual(h.Contable[0].slice(0, 6), ['Bodega', 'Insumo', 'ID producto', 'En sistema', 'Sobregiro', 'Saldo contable']);
  assert.strictEqual(h.Disponible[0][5], 'Disponible');
  assert.deepStrictEqual(h.Contable.map(r => r[0]), ['Bodega', 'Bodega Aseo', 'Subtotal Bodega Aseo', 'Bodega Central', 'Bodega Central', 'Subtotal Bodega Central', 'TOTAL']);
  assert.strictEqual(h.Contable[3][1], 'ALCOHOL'); assert.strictEqual(h.Contable[3][9], 'AE-2026-0001 (3)');
  assert.deepStrictEqual(h.Contable[5].slice(3, 8), [10, 3, 7, '', 850]);
  assert.deepStrictEqual(h.Disponible[6].slice(3, 8), [14, 3, 14, '', 1040]);
  const hojasHechas = [], XL = { utils: { book_new: () => ({ SheetNames: [], Sheets: {} }), aoa_to_sheet: (a) => ({ aoa: a }), book_append_sheet: (wb, ws, n) => { wb.SheetNames.push(n); wb.Sheets[n] = ws; hojasHechas.push(n); } } };
  const r = I.libroSemanal({ filas, porRecibir: [{ numeroOC: '1-2-SE26', proveedor: 'X', lineas: [{ producto: 'GASA', pedido: 5, recibido: 0, pendiente: 5 }] }] }, XL);
  assert.deepStrictEqual(r.wb.SheetNames, ['Contable', 'Disponible', 'Por recibir']);
  assert.strictEqual(r.wb.Sheets.Contable['!cols'][1].wch, 44); assert.strictEqual(r.resumen.productos, 3);
  assert.throws(() => I.libroSemanal({ filas }, {}), /Excel/);
});

t('lectura: Historial_Movimientos por tipos de consumo y cargas; caché sirve un período más corto sin volver a leer', async () => {
  await F.setDoc(F.doc(F.db, 'Historial_Movimientos', 'a'), { type: 'SALIDA_SOLICITUD', insumoName: 'GASA', quantity: 3, date: d(2), bodegaOrigen: 'Bodega Central', bodegaDestino: 'SERVICIO:X' });
  await F.setDoc(F.doc(F.db, 'Historial_Movimientos', 'b'), { type: 'INGRESO_OC', insumoName: 'GASA', quantity: 30, date: d(2), bodegaOrigen: 'PROVEEDOR', bodegaDestino: 'Bodega Central' });
  const l = await T.leerMovs(90);
  assert.deepStrictEqual(l.map(x => [x.tipo, x.consumo]), [['SALIDA_SOLICITUD', 3]]);
  await F.setDoc(F.doc(F.db, 'Historial_Movimientos', 'c'), { type: 'SALIDA_SOLICITUD', insumoName: 'GASA', quantity: 1, date: d(1), bodegaOrigen: 'Bodega Central', bodegaDestino: 'SERVICIO:X' });
  assert.strictEqual((await T.leerMovs(30)).length, 1, 'el período de 30 días sale de la caché de 90');
  assert.ok(T.TIPOS.length <= 30);
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); n++; console.log('OK    ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); } }
  console.log(`\n${n} OK, ${mal} FALLA`); process.exit(mal ? 1 : 0);
})();
