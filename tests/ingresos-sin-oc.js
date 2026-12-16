/* Pruebas de «Ingresos sin OC» (v21.306, docs/DECISIONES.md 4.337). Uso: node tests/ingresos-sin-oc.js
   Corre el CÓDIGO REAL (ingresos-sin-oc.js, lector-codigos.js, bultos.js, movimientos.js) sobre un Firestore en memoria con
   concurrencia optimista (tests/apoyo/fsmem.js, de B.A.). El auditor (tests/apoyo/auditor.js) revisa cada confirmación: todo cambio
   de `quantity` en Insumos debe venir, en la misma confirmación, con movimientos cuyo `delta` sume exactamente ese cambio.
   Casos de «Pruebas que deben fallar hoy» del spec (contra v21.294 fallaban: ver docs/DECISIONES.md 4.337). */
'use strict';
const path = require('path'), assert = require('assert');
const R = path.join(__dirname, '..') + '/';
const { crear } = require('./apoyo/fsmem.js');
const A = require('./apoyo/auditor.js');

// ---------- entorno de navegador mínimo ----------
globalThis.window = globalThis;
globalThis.document = { readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { dataset: { userRole: 'operador' } } };
const almacen = {}; globalThis.localStorage = { getItem: (k) => almacen[k] ?? null, setItem: (k, v) => { almacen[k] = String(v); }, removeItem: (k) => { delete almacen[k]; } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
window.addEventListener = () => {}; window.showToast = () => {};
window.SAR_Utils = { parseDate: (s) => { if (!s) return null; const d = new Date(String(s).length === 7 ? s + '-01' : s); return isNaN(d) ? null : d; } };
window.fefoCompare = (a, b) => { const t = x => { const d = window.SAR_Utils.parseDate(x && x.expirationDate); return d ? d.getTime() : 9e15; }; return t(a) - t(b); };

const B = require(R + 'bultos.js');
const L = require(R + 'lector-codigos.js');

const pruebas = []; let ok = 0, mal = 0;
const t = (nombre, f) => pruebas.push([nombre, f]);

// ================= lecturas de la pistola (puro) =================
t('folioDe: la lectura completa tiene que ser un folio (antes bastaban 10 dígitos en cualquier parte)', () => {
  const anio = String(new Date().getFullYear());
  assert.strictEqual(B.folioDe(anio + '000123'), `BUL-${anio}-000123`);
  assert.strictEqual(B.folioDe(']C1' + anio + '000123'), `BUL-${anio}-000123`);
  assert.strictEqual(B.folioDe('bul' + anio + '000123'), `BUL-${anio}-000123`);
  assert.strictEqual(B.folioDe(`https://sarinventario.web.app/#bulto=UNI-${anio}-004120`), `UNI-${anio}-004120`);
  assert.strictEqual(B.folioDe(`https://sarinventario.web.app/solicitar.html#t=${anio}000845`), `BUL-${anio}-000845`, 'tag de conteo (QR)');
  // lo que antes pasaba por folio sin serlo
  for (const x of ['AB-12-3456-7890', 'REF 1234567890', 'K1234567890X', '123-456-7890', '1001234567', 'XBUL-2026-0001234', '7801234567894', '07801234567894', ']E07801234567890', 'BUL-1999-000123', '0107801234567894172701311026A15'])
    assert.strictEqual(B.folioDe(x), '', x + ' no es folio');
});
t('GTIN: dígito verificador, 14 dígitos y orden de clasificación (GS1 → GTIN → folio → código)', () => {
  assert.ok(L.gtinValido('7801234567894') && L.gtinValido('96385074') && L.gtinValido('036000291452') && L.gtinValido('07801234567894'));
  assert.ok(!L.gtinValido('7801234567891') && !L.gtinValido('123') && !L.gtinValido('2026000123'));
  assert.strictEqual(L.gtin14('7801234567894'), '07801234567894'); assert.strictEqual(L.gtin14('96385074'), '00000096385074'); assert.strictEqual(L.gtin14('7801234567891'), '');
  assert.deepStrictEqual(L.clasificarCodigo('7801234567894'), { clase: 'gtin', gtin14: '07801234567894' });
  assert.strictEqual(L.clasificarCodigo(new Date().getFullYear() + '000123').clase, 'folio');
  assert.deepStrictEqual(L.clasificarCodigo('GAS-10'), { clase: 'codigo', codigo: 'GAS-10' });
  assert.deepStrictEqual(L.clasificarCodigo('7801234567891'), { clase: 'codigo', codigo: '7801234567891' }, 'GTIN con verificador malo = código cualquiera');
  assert.deepStrictEqual(L.clasificarCodigo(''), { clase: 'vacio' });
});
t('GS1: (01)+(17)+(10) con paréntesis, en bruto con separador GS y con prefijo AIM; día 00 = último del mes', () => {
  assert.deepStrictEqual(L.leerGS1('(01)07801234567894(17)270100(10)LOTE7'), { gtin14: '07801234567894', vence: '2027-01-31', lote: 'LOTE7', serie: '' });
  assert.deepStrictEqual(L.leerGS1(']C101078012345678941727013110LOTE7'), { gtin14: '07801234567894', vence: '2027-01-31', lote: 'LOTE7', serie: '' });
  assert.deepStrictEqual(L.leerGS1('0107801234567894172701311026a15\x1d21SER9'), { gtin14: '07801234567894', vence: '2027-01-31', lote: '26A15', serie: 'SER9' });
  assert.strictEqual(L.leerGS1(']d2010780123456789417280200').vence, '2028-02-29', 'bisiesto');
  assert.strictEqual(L.leerGS1('(01)07801234567891(10)X'), null, 'GTIN con verificador malo');
  assert.strictEqual(L.leerGS1('7801234567894'), null, 'un EAN solo no es GS1');
  assert.strictEqual(L.clasificarCodigo('(01)07801234567894(10)L1').clase, 'gs1');
});

// ================= vencimiento y validación (puro) =================
const I0 = () => require(R + 'ingresos-sin-oc.js');
t('vencimiento MM/AAAA → último día del mes (lotes-alertas lo reconoce); día opcional; avisos y rechazo', () => {
  const I = I0(), hoy = new Date(2026, 11, 7);
  assert.strictEqual(I.vencimiento('08/2027', hoy).iso, '2027-08-31'); assert.strictEqual(I.vencimiento('02/2028', hoy).iso, '2028-02-29'); assert.strictEqual(I.vencimiento('2/28', hoy).iso, '2028-02-29');
  assert.strictEqual(I.vencimiento('082027', hoy).iso, '2027-08-31'); assert.strictEqual(I.vencimiento('15/06/2028', hoy).iso, '2028-06-15'); assert.strictEqual(I.vencimiento('2027-08', hoy).iso, '2027-08-31');
  assert.ok(I.vencimiento('31/02/2027', hoy).error); assert.ok(I.vencimiento('13/2027', hoy).error); assert.ok(I.vencimiento('mañana', hoy).error); assert.ok(I.vencimiento('', hoy).vacio);
  assert.strictEqual(I.vencimiento('11/2026', hoy).nivel, 'vencido'); assert.strictEqual(I.vencimiento('12/2026', hoy).nivel, 'urgente'); assert.strictEqual(I.vencimiento('02/2027', hoy).nivel, 'aviso'); assert.strictEqual(I.vencimiento('08/2027', hoy).nivel, 'ok');
  const LA = require(R + 'lotes-alertas.js'), d = LA.parseFecha(I.vencimiento('08/2027', hoy).iso); assert.strictEqual(d.getDate(), 31);
  const l = { nombre: 'X', lote: 'L', cantidad: 5 };
  assert.ok(I.validarLinea({ ...l, vence: '11/2026' }, hoy).some(e => /venció/.test(e)));
  assert.ok(I.validarLinea({ ...l, vence: '12/2026' }, hoy).some(e => /por qué/.test(e))); assert.deepStrictEqual(I.validarLinea({ ...l, vence: '12/2026', vencMotivo: 'urgencia de stock' }, hoy), []);
  assert.ok(I.validarLinea({ nombre: 'X', vence: '08/2027', cantidad: 1 }, hoy).some(e => /lote/.test(e))); assert.deepStrictEqual(I.validarLinea({ nombre: 'X', sinLote: true, cantidad: 1 }, hoy), []);
  assert.deepStrictEqual(I.validarLinea({ nombre: 'Cloro', tipoInsumo: 'aseo', cantidad: 2 }, hoy), [], 'aseo: lote y vencimiento opcionales');
  assert.strictEqual(I.cantidadDe({ modo: 'cajas', cajas: 10, porCaja: 100, sueltas: 20 }), 1020);
  assert.ok(I.validarLinea({ ...l, vence: '08/2027', control: { conforme: false, reparo: '' } }, hoy).some(e => /problema/.test(e)));
  assert.deepStrictEqual(I.validar({ lineas: [] }), ['Elige por qué entra.']);
  assert.ok(I.validar({ motivo: 'encontrado' })[0].includes('Regularización'));
  assert.ok(I.validar({ motivo: 'donacion', origen: 'Rotary', documento: '', destino: { nombre: 'Bodega Central' }, lineas: [{ ...l, vence: '08/2027' }] }).some(e => /acta/.test(e)));
  assert.ok(I.validar({ motivo: 'prestamo', origen: 'H', destino: { nombre: 'B' }, lineas: Array.from({ length: 51 }, () => ({ ...l, vence: '08/2027' })) }).some(e => /hasta 50/.test(e)));
  assert.strictEqual(I.norm('  GASA   ESTÉRIL '), 'gasa esteril');
});

// ================= transacción (Firestore en memoria) =================
const EMAIL = 'ba@sar.cl';
function entorno(rol) {
  const F = crear(); const auth = { currentUser: { email: EMAIL, uid: 'u1' } };
  window.firebaseFirestore = F; window.firebaseDb = F.db; window.firebaseAuth = auth; document.body.dataset.userRole = rol || 'operador';
  window.insumosDataCache = undefined; delete window.SAR_PrestamosOtorgados;
  const colas = {}; window.SAR_Cola = { registrar: (tipo, fn) => { colas[tipo] = fn; }, actualizar() {} };
  for (const m of ['movimientos.js', 'ingresos-sin-oc.js']) delete require.cache[require.resolve(R + m)];
  require(R + 'movimientos.js'); const I = require(R + 'ingresos-sin-oc.js');
  const fallas = A.instalar(F, () => 'ingreso-sin-oc');
  const sembrar = async (c, id, d) => { F.db.sembrando = true; await F.setDoc(F.doc(F.collection(F.db, c), id), d); F.db.sembrando = false; };
  const stock = (id) => (F.todos('Insumos').find(x => x.id === id) || {}).quantity;
  const movs = () => F.todos('Historial_Movimientos');
  return { F, I, fallas, sembrar, stock, movs, colas };
}
const linea = (nombre, q, lote, vence, extra) => ({ nombre, cantidad: q, lote, vence, tipoInsumo: 'medico', ...(extra || {}) });
const rec = (o) => ({ opId: 'op1', motivo: 'cenabast', origen: 'CENABAST', documento: 'G-77', destino: { nombre: 'Bodega Central', id: 'bod-central' }, lineas: [], ...o });
const nada = (E) => { assert.strictEqual(E.movs().length, 0, 'sin movimientos'); };

t('A: se corta la respuesta y se vuelve a tocar Confirmar (misma recepción) → el stock sube una sola vez', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'g1', { name: 'GUANTE NITRILO TALLA M', location: 'Bodega Central', quantity: 100, batches: [{ batch: 'A', quantity: 100, expirationDate: '2028-01-01' }] });
  const r = rec({ lineas: [linea('Guante nitrilo talla M', 500, 'NT-8812', '03/2028')] });
  E.F.db.cortarRespuesta = true; await assert.rejects(() => E.I.confirmar(r), /unavailable/);
  const r2 = await E.I.confirmar(r); assert.ok(r2.repetido, 'el segundo clic ve la marca ing-<opId>-0');
  assert.strictEqual(E.stock('g1'), 600); assert.strictEqual(E.movs().length, 1); assert.deepStrictEqual(E.fallas, []);
  await Promise.all([E.I.confirmar({ ...r, opId: 'op2' }), E.I.confirmar({ ...r, opId: 'op2' })]);   // doble clic simultáneo
  assert.strictEqual(E.stock('g1'), 1100); assert.strictEqual(E.movs().length, 2);
});
t('B: la línea 3 de 5 falla → no se graba nada; se corrige y el reintento graba todo una vez', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'mor', { name: 'MORFINA 10 MG', location: 'Bodega Central', quantity: 4, controlado: 'estupefaciente', batches: [] });
  window.insumosDataCache = [{ id: 'mor', name: 'MORFINA 10 MG', location: 'Bodega Central', controlado: 'estupefaciente' }];
  const ls = [linea('SUERO 500 ML', 48, 'SF1', '11/2027'), linea('GASA 10X10', 20, 'G1', '01/2029'), linea('JERINGA 5 ML', -5, 'J1', '01/2029'), linea('ALCOHOL 70', 10, 'AL', '01/2029'), linea('VENDA', 5, 'V', '01/2029')];
  await assert.rejects(() => E.I.confirmar(rec({ lineas: ls })), /Producto 3/); nada(E); assert.strictEqual(E.F.todos('Insumos').length, 1);
  ls[2] = linea('MORFINA 10 MG', 30, 'M1', '01/2029');   // ahora falla DENTRO de la transacción (controlado, operador)
  await assert.rejects(() => E.I.confirmar(rec({ lineas: ls })), /controlado/); nada(E); assert.strictEqual(E.F.todos('Insumos').length, 1, 'ninguna ficha nueva');
  ls[2] = linea('JERINGA 5 ML', 30, 'J1', '01/2029');
  await E.I.confirmar(rec({ lineas: ls })); await E.I.confirmar(rec({ lineas: ls }));
  assert.strictEqual(E.movs().length, 5); assert.strictEqual(E.F.todos('Insumos').find(x => x.name === 'SUERO 500 ML').quantity, 48); assert.deepStrictEqual(E.fallas, []);
});
t('C: tres lotes del mismo producto en una recepción → 10 + 5 + 7 = 22 con tres lotes', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'p1', { name: 'PARACETAMOL', location: 'Bodega Central', quantity: 10, batches: [{ batch: 'L0', quantity: 10, expirationDate: '2027-01-01' }] });
  const r = await E.I.confirmar(rec({ lineas: [linea('Paracetamol', 5, 'L1', '01/2028'), linea('PARACETAMOL', 7, 'l2', '02/2028')] }));
  const p = E.F.todos('Insumos').find(x => x.id === 'p1'); assert.strictEqual(p.quantity, 22); assert.deepStrictEqual(p.batches.map(b => b.batch).sort(), ['L0', 'L1', 'L2']);
  const ms = E.movs().sort((a, b) => a.saldoAntes - b.saldoAntes); assert.deepStrictEqual(ms.map(m => [m.saldoAntes, m.saldoDespues]), [[10, 15], [15, 22]]); assert.strictEqual(r.movimientos, 2); assert.deepStrictEqual(E.fallas, []);
});
t('D: nombre con otra tilde y sin lista en memoria → suma a la ficha que ya existe (no crea otra)', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'abc', { name: 'GASA ESTÉRIL', name_lowercase: 'gasa estéril', location: 'Bodega Central', quantity: 40, batches: [] });
  await E.I.confirmar(rec({ lineas: [linea('gasa esteril', 10, 'GE', '01/2029')] }));
  assert.strictEqual(E.stock('abc'), 50); assert.strictEqual(E.F.todos('Insumos').length, 1);
});
t('E: una ficha en CUARENTENA no recibe el ingreso (va a una ficha disponible)', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'q1', { name: 'SUERO RINGER', location: 'Bodega Central', status: 'CUARENTENA', quantity: 12, batches: [{ batch: 'MALO', quantity: 12 }] });
  window.insumosDataCache = [{ id: 'q1', name: 'SUERO RINGER', location: 'Bodega Central', status: 'CUARENTENA' }];
  await E.I.confirmar(rec({ lineas: [linea('SUERO RINGER', 48, 'BUENO', '01/2028')] }));
  assert.strictEqual(E.stock('q1'), 12); const n = E.F.todos('Insumos').find(x => x.id !== 'q1'); assert.strictEqual(n.quantity, 48); assert.ok(!n.status);
});
t('OC cargada entre que se armó la recepción y Confirmar → se bloquea (leída dentro de la transacción); superadmin con motivo pasa', async () => {
  const E = entorno(); const r = rec({ oc: '1298355-936-CM26', lineas: [linea('GASA 10X10', 20, 'G1', '01/2029')] });
  await E.sembrar('Seguimiento_OC', E.I.slug('1298355-936-CM26'), { numeroOC: '1298355-936-CM26' });
  await assert.rejects(() => E.I.confirmar(r), (e) => e.code === 'sar/oc-cargada' && e.ocId === '1298355-936-cm26'); nada(E);
  await assert.rejects(() => E.I.confirmar({ ...r, documento: '1298355-936-CM26', oc: '' }), (e) => e.code === 'sar/oc-cargada', 'también si se escribió en el N° de guía');
  await assert.rejects(() => E.I.confirmar({ ...r, excepcionOC: { motivo: 'la OC no corresponde a esta guía' } }), (e) => e.code === 'sar/oc-cargada', 'el operador no tiene excepción');
  document.body.dataset.userRole = 'superadmin';
  await E.I.confirmar({ ...r, excepcionOC: { motivo: 'la OC no corresponde a esta guía' } }); assert.strictEqual(E.movs()[0].excepcionOC, 'la OC no corresponde a esta guía'); assert.strictEqual(E.movs()[0].oc, '1298355-936-CM26');
});
t('GTIN: uno nuevo crea el índice y lo suma al catálogo; uno de OTRO producto aborta sin sobrescribir', async () => {
  const E = entorno();
  await E.I.confirmar(rec({ lineas: [linea('GASA 10X10', 20, 'G1', '01/2029', { gtin: { gtin14: '07801234567894', nivel: 'caja', porEnvase: 50 } })] }));
  const ix = E.F.todos('Contadores').find(x => x.id === 'gtin-07801234567894'); assert.strictEqual(ix.nombre, 'GASA 10X10'); assert.strictEqual(ix.nivel, 'caja'); assert.strictEqual(ix.porEnvase, 50);
  const cat = E.F.todos('Catalogo_Productos').find(x => x.id === 'gasa-10x10'); assert.deepStrictEqual(cat.gtinsPlano, ['07801234567894']); assert.strictEqual(E.movs()[0].gtin, '07801234567894');
  await assert.rejects(() => E.I.confirmar(rec({ opId: 'op2', lineas: [linea('SUERO 500 ML', 5, 'S', '01/2029', { gtin: { gtin14: '07801234567894' } })] })), (e) => e.code === 'sar/gtin-de-otro');
  assert.strictEqual(E.F.todos('Contadores').find(x => x.id === 'gtin-07801234567894').nombre, 'GASA 10X10', 'no se sobrescribe'); assert.strictEqual(E.movs().length, 1); assert.ok(!E.F.todos('Insumos').some(x => x.name === 'SUERO 500 ML'));
  await E.I.confirmar(rec({ opId: 'op3', lineas: [linea('Gasa 10x10', 3, 'G2', '01/2029', { gtin: { gtin14: '07801234567894' } })] }));   // el mismo producto: sigue
  assert.strictEqual(E.movs().length, 2);
});
t('Préstamo de otro centro → INGRESO_PRESTAMO desde CENTRO:<centro> y pendiente de devolución (motivo, no texto libre)', async () => {
  const E = entorno(); await E.I.confirmar(rec({ motivo: 'prestamo', origen: 'Hospital San José', documento: 'Memo 112', lineas: [linea('SUERO 500 ML', 48, 'SF1', '11/2027')] }));
  const m = E.movs()[0]; assert.strictEqual(m.type, 'INGRESO_PRESTAMO'); assert.strictEqual(m.bodegaOrigen, 'CENTRO:Hospital San José'); assert.strictEqual(m.motivoIngreso, 'prestamo');
  const p = E.F.todos('Contadores').filter(x => x.tipo === 'prestamo-recibido'); assert.strictEqual(p.length, 1); assert.strictEqual(p[0].cantidad, 48); assert.strictEqual(p[0].centro, 'Hospital San José'); assert.strictEqual(p[0].estado, 'PENDIENTE');
  assert.strictEqual(window.SAR_Mov.clase(m), 'prestamo'); assert.ok(!window.SAR_Mov.esConsumo(m)); assert.deepStrictEqual(E.fallas, []);
});
t('Donación: INGRESO_DONACION con acta (número y archivo) registrada en la misma transacción', async () => {
  const E = entorno(); const acta = await E.I.subirActa('opD', { name: 'acta.pdf', type: 'application/pdf' }, new Uint8Array([37, 80, 68, 70]));
  await E.I.confirmar(rec({ opId: 'opD', motivo: 'donacion', origen: 'Rotary Melipilla', documento: 'AD-15', acta, lineas: [linea('MASCARILLA', 100, 'M1', '01/2029')] }));
  const m = E.movs()[0]; assert.strictEqual(m.type, 'INGRESO_DONACION'); assert.strictEqual(m.origenTipo, 'donacion'); assert.strictEqual(m.bodegaOrigen, 'PROVEEDOR'); assert.strictEqual(m.actaDonacion, 'AD-15');
  const a = E.F.todos('Contadores').find(x => x.id === 'acta-donacion-opD'); assert.strictEqual(a.numero, 'AD-15'); assert.strictEqual(a.partes, 1); assert.ok(E.F.todos('Contadores').some(x => x.id === 'acta-donacion-opD-p000'));
});
t('Nos devuelven lo que prestamos: cierra el pendiente en la misma transacción y no crea deuda nueva', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'g1', { name: 'GASA 10X10', location: 'Bodega Central', quantity: 80, batches: [{ batch: 'G1', quantity: 80, expirationDate: '2029-01-31' }] });
  await E.sembrar('Contadores', 'prestamo-otorgado-AE-2026-0040-0', { tipo: 'prestamo-otorgado', estado: 'PENDIENTE', centro: 'CESFAM Elgueta', insumoId: 'g1', insumoName: 'GASA 10X10', lote: 'G1', cantidad: 20, devuelto: 0, acta: 'AE-2026-0040', retornos: [] });
  await assert.rejects(() => E.I.confirmar(rec({ motivo: 'devolucion', origen: '', lineas: [linea('GASA 10X10', 20, 'G1', '01/2029', { insumoId: 'g1', prestamoId: 'prestamo-otorgado-AE-2026-0040-0' })] })), /préstamos otorgados/, 'sin el módulo B: deshabilitado');
  window.SAR_PrestamosOtorgados = PO();
  const r = rec({ motivo: 'devolucion', origen: '', lineas: [linea('GASA 10X10', 12, 'G1', '01/2029', { insumoId: 'g1', prestamoId: 'prestamo-otorgado-AE-2026-0040-0' }), linea('GASA 10X10', 8, 'G9', '03/2029', { insumoId: 'g1', prestamoId: 'prestamo-otorgado-AE-2026-0040-0' })] });
  await E.I.confirmar(r); await E.I.confirmar(r);
  const p = E.F.todos('Contadores').find(x => x.id === 'prestamo-otorgado-AE-2026-0040-0'); assert.strictEqual(p.devuelto, 20); assert.strictEqual(p.estado, 'DEVUELTO');
  assert.strictEqual(E.stock('g1'), 100); assert.strictEqual(E.movs().filter(m => m.type === 'RETORNO_PRESTAMO').length, 2); assert.ok(E.F.db.__store.has(`Historial_Movimientos/ing-op1-${E.I.idsLinea(r.lineas)[0]}-prestamo-otorgado-AE-2026-0040-0`), 'movId único por préstamo'); assert.ok(!E.F.todos('Contadores').some(x => x.tipo === 'prestamo-recibido'), 'no queda como préstamo recibido');
  await assert.rejects(() => E.I.confirmar({ ...r, opId: 'op9', lineas: [r.lineas[0]] }), /pendiente|devolver/i, 'no se devuelve más de lo prestado'); assert.strictEqual(E.stock('g1'), 100); assert.deepStrictEqual(E.fallas, []);
});
t('Controlados: bloqueados para el operador; el administrador sí; «Producto encontrado» va a Regularización', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'mor', { name: 'MORFINA 10 MG', location: 'Bodega Central', quantity: 4, controlado: 'estupefaciente', batches: [] });
  const r = rec({ lineas: [linea('MORFINA 10 MG', 10, 'M1', '01/2029')] });
  await assert.rejects(() => E.I.confirmar(r), (e) => e.code === 'sar/controlado'); assert.strictEqual(E.stock('mor'), 4); nada(E);
  document.body.dataset.userRole = 'admin'; await E.I.confirmar(r); assert.strictEqual(E.stock('mor'), 14);
  await assert.rejects(() => E.I.confirmar({ ...r, opId: 'x', motivo: 'encontrado' }), /Regularización/);
});
t('Control al recibir: «Hay un problema» guarda el reparo en el movimiento y el stock entra igual (cuarentena pendiente)', async () => {
  const E = entorno(); await E.I.confirmar(rec({ lineas: [linea('SUERO 500 ML', 48, 'SF-1207', '11/2027', { control: { conforme: false, embalaje: false, reparo: 'caja dañada' } }), linea('GASA 10X10', 5, 'G', '01/2029')] }));
  const ms = E.movs(); assert.deepStrictEqual(ms.find(m => m.batch === 'SF-1207').controlRecepcion, { conforme: false, reparo: 'caja dañada', embalaje: false, producto: true });
  assert.deepStrictEqual(ms.find(m => m.batch === 'G').controlRecepcion, { conforme: true }); assert.strictEqual(E.F.todos('Insumos').find(x => x.name === 'SUERO 500 ML').quantity, 48);
  assert.ok(!E.F.todos('Insumos').some(x => x.status === 'CUARENTENA'));
});
t('Cola sin internet («ingreso-lote»): aplicar dos veces la misma operación no duplica; usa el opId de la recepción', async () => {
  const E = entorno(); const d = rec({ opId: 'opCola', lineas: [linea('VENDA', 5, 'V', '01/2029')] });
  assert.ok(E.colas['ingreso-lote'], 'ejecutor registrado'); await E.colas['ingreso-lote'](d, { id: 'op-cola-1' }); await E.colas['ingreso-lote'](d, { id: 'op-cola-1' });
  assert.strictEqual(E.movs().length, 1); assert.strictEqual(E.movs()[0].sinConexion, true);
  assert.ok(E.F.db.__store.has(`Historial_Movimientos/ing-opCola-${E.I.idsLinea(d.lineas)[0]}`), 'id fijo con el opId de la recepción');
});

/** Préstamos otorgados (trabajo B). Si prestamos-otorgados.js ya está en el repositorio se usa el real; si no, un doble con su contrato. */
// ================= B.A. 11-12: fallas tras un corte, GTIN repetido, controlado con otro nombre, cuarentena =================
t('Devolución: tras un corte el usuario quita una línea y reconfirma → no se re-suma el otro préstamo (id estable por línea)', async () => {
  const E = entorno(); window.SAR_PrestamosOtorgados = PO();
  await E.sembrar('Insumos', 'g1', { name: 'GASA 10X10', location: 'Bodega Central', quantity: 80, batches: [{ batch: 'G1', quantity: 80, expirationDate: '2029-01-31' }] });
  for (const [id, q] of [['prestamo-otorgado-AE-1-0', 10], ['prestamo-otorgado-AE-2-0', 30]]) await E.sembrar('Contadores', id, { tipo: 'prestamo-otorgado', estado: 'PENDIENTE', centro: 'CESFAM', insumoId: 'g1', insumoName: 'GASA 10X10', lote: 'G1', cantidad: q, devuelto: 0, acta: id, retornos: [] });
  const L0 = linea('GASA 10X10', 10, 'G1', '01/2029', { id: 'a1', insumoId: 'g1', prestamoId: 'prestamo-otorgado-AE-1-0' }), L1 = linea('GASA 10X10', 10, 'G1', '01/2029', { id: 'b2', insumoId: 'g1', prestamoId: 'prestamo-otorgado-AE-2-0' });
  const r = rec({ motivo: 'devolucion', origen: '', lineas: [L0, L1] });
  E.F.db.cortarRespuesta = true; await E.I.confirmar(r).catch(() => {}); assert.strictEqual(E.stock('g1'), 100);
  const rr = await E.I.confirmar({ ...r, lineas: [L1] }); assert.strictEqual(rr.repetido, true);
  assert.strictEqual(E.stock('g1'), 100); assert.strictEqual(E.F.todos('Contadores').find(x => x.id === 'prestamo-otorgado-AE-2-0').devuelto, 10); assert.deepStrictEqual(E.fallas, []);
});
t('Tras un corte, agregar un producto a la MISMA recepción graba solo el nuevo e informa cuáles ya estaban', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'g1', { name: 'GUANTE M', location: 'Bodega Central', quantity: 100, batches: [] });
  const r = rec({ lineas: [linea('GUANTE M', 500, 'NT', '03/2028', { id: 'l1' })] });
  E.F.db.cortarRespuesta = true; await E.I.confirmar(r).catch(() => {});
  const res = await E.I.confirmar({ ...r, lineas: [...r.lineas, linea('SUERO 500 ML', 48, 'SF', '11/2027', { id: 'l2' })] });
  assert.strictEqual(res.repetido, false); assert.deepStrictEqual(res.yaEstaban, ['GUANTE M']); assert.strictEqual(res.unidades, 48);
  assert.strictEqual(E.stock('g1'), 600); assert.strictEqual(E.F.todos('Insumos').find(x => x.name === 'SUERO 500 ML').quantity, 48); assert.strictEqual(E.movs().length, 2); assert.deepStrictEqual(E.fallas, []);
});
t('El mismo código del fabricante en dos productos distintos de una recepción: se rechaza con aviso', async () => {
  const E = entorno(); const g = { gtin14: '07801234567894', nivel: 'unidad', porEnvase: 1 };
  await assert.rejects(() => E.I.confirmar(rec({ lineas: [linea('GASA 10X10', 5, 'G', '01/2029', { gtin: g }), linea('SUERO 500 ML', 5, 'S', '01/2029', { gtin: g })] })), (e) => e.code === 'sar/ingreso-incompleto' && /dos productos distintos/.test(e.message));
  nada(E); assert.ok(!E.F.todos('Contadores').some(x => x.tipo === 'gtin'));
  await E.I.confirmar(rec({ opId: 'op2', lineas: [linea('GASA 10X10', 5, 'G', '01/2029', { gtin: g }), linea('Gasa 10x10', 3, 'G2', '02/2029', { gtin: g })] }));   /* mismo producto, dos lotes: sí */
});
t('Ficha nueva con nombre parecido a un controlado (MORFINA 10MG AMPOLLA): el operador no la crea; el administrador sí', async () => {
  const E = entorno(); await E.sembrar('Insumos', 'mor', { name: 'MORFINA 10 MG', location: 'Bodega Central', quantity: 4, controlado: 'estupefaciente', batches: [] });
  const r = rec({ lineas: [linea('MORFINA 10MG AMPOLLA', 10, 'M1', '01/2029')] });
  await assert.rejects(() => E.I.confirmar(r), (e) => e.code === 'sar/controlado'); nada(E); assert.strictEqual(E.F.todos('Insumos').length, 1);
  document.body.dataset.userRole = 'admin'; await E.I.confirmar(r); assert.strictEqual(E.F.todos('Insumos').length, 2);
});
t('Ficha ing_<producto>__<bodega> en CUARENTENA: el ingreso crea otra ficha con id alternativo fijo (__2)', async () => {
  const E = entorno(); const id = E.I.idFichaNueva('SUERO RINGER', 'Bodega Central');
  await E.sembrar('Insumos', id, { name: 'SUERO RINGER', location: 'Bodega Central', status: 'CUARENTENA', quantity: 12, batches: [] });
  const res = await E.I.confirmar(rec({ lineas: [linea('SUERO RINGER', 48, 'B', '01/2028')] }));
  assert.deepStrictEqual(res.fichas, [id + '__2']); assert.strictEqual(E.stock(id), 12); assert.strictEqual(E.stock(id + '__2'), 48);
  await E.I.confirmar(rec({ opId: 'op2', lineas: [linea('SUERO RINGER', 2, 'B', '01/2028')] })); assert.strictEqual(E.stock(id + '__2'), 50); assert.deepStrictEqual(E.fallas, []);
});
function PO() {
  try { delete require.cache[require.resolve(R + 'prestamos-otorgados.js')]; require(R + 'prestamos-otorgados.js'); if (window.SAR_PrestamosOtorgados) return window.SAR_PrestamosOtorgados; } catch (e) { /* aún no publicado */ }
  const F = () => window.firebaseFirestore, D = () => window.firebaseDb;
  return {
    async leerParaRetorno(tx, id) { const r = F().doc(F().collection(D(), 'Contadores'), id), s = await tx.get(r); return { id, ref: r, existe: s.exists(), datos: s.exists() ? s.data() : null }; },
    aplicarRetorno(tx, e, o) {
      const p = e.datos, clave = o.opId + '-' + o.k; if ((p.retornos || []).some(x => x.op === clave)) return { yaAplicado: true };
      const pend = p.cantidad - p.devuelto; if (o.cantidad > pend) throw new Error(`tiene ${pend} u. por devolver`);
      const devuelto = p.devuelto + o.cantidad, estado = devuelto >= p.cantidad ? 'DEVUELTO' : 'PARCIAL', retornos = (p.retornos || []).concat([{ op: clave, q: o.cantidad }]);
      tx.update(e.ref, { devuelto, estado, retornos }); e.datos = { ...p, devuelto, estado, retornos };
      window.SAR_Mov.registrar(tx, { id: o.movId || ('ing-' + o.opId + '-' + o.k), type: 'RETORNO_PRESTAMO', efecto: 'STOCK', insumoId: o.insumoId || p.insumoId, idInsumoDestino: o.insumoId || p.insumoId, insumoName: p.insumoName, quantity: o.cantidad, delta: o.cantidad, bodegaOrigen: window.SAR_Mov.centro(p.centro), bodegaDestino: o.bodegaDestino, user: o.user });
      return { yaAplicado: false, q: o.cantidad, devuelto, estado };
    }
  };
}

// ================= Leslie fase A · revisión de B.A. =================
const conBF = (preguntar) => { delete require.cache[require.resolve(R + 'buscar-ficha.js')]; const BF = require(R + 'buscar-ficha.js'); BF.preguntar = preguntar; return BF; };
t('B.A. 4: «Es un producto distinto» nunca reutiliza el id de la ficha rechazada: crea __2 con el motivo', async () => {
  const E = entorno();
  await E.sembrar('Insumos', 'ing_gasa-x__bodega-central', { name: 'GASA X', quantity: 5, location: 'Bodega Central', batches: [{ batch: 'A', quantity: 5, expirationDate: '2027-08-31' }] });
  await E.sembrar('Insumos', 'gasa2', { name: 'Gasa  X', quantity: 3, location: 'Bodega Central', batches: [{ batch: 'B', quantity: 3, expirationDate: '2027-08-31' }] });
  let vistas = 0; conBF(async (q, c) => { vistas = c.length; return { nueva: true, motivo: 'Otro fabricante, otra trama' }; });
  try {
    await E.I.confirmar(rec({ lineas: [linea('GASA X', 4, 'L1', '08/2027')] }));
    assert.strictEqual(vistas, 2, 'dos exactas: se pregunta');
    const n = E.F.todos('Insumos').find(x => x.id === 'ing_gasa-x__bodega-central__2');
    assert.ok(n && n.quantity === 4 && n.creadoConMotivo === 'Otro fabricante, otra trama' && n.creadoPor === EMAIL);
    assert.strictEqual(E.stock('ing_gasa-x__bodega-central'), 5); assert.strictEqual(E.stock('gasa2'), 3); assert.deepStrictEqual(E.fallas, []);
  } finally { delete window.SAR_BuscarFicha; }
});
t('B.A. 5: sin conexión se pregunta ANTES de encolar (fichaElegida / motivoNueva en la línea) y el reenvío no pregunta', async () => {
  const E = entorno();
  await E.sembrar('Insumos', 'jer', { name: 'JERINGA 10 ML', quantity: 2, location: 'Bodega Central', batches: [{ batch: 'A', quantity: 2, expirationDate: '2027-08-31' }] });
  await E.sembrar('Insumos', 'gua', { name: 'GUANTE NITRILO TALLA M', quantity: 1, location: 'Bodega Central', batches: [{ batch: 'A', quantity: 1, expirationDate: '2027-08-31' }] });
  const cache = E.F.todos('Insumos');
  conBF(async (q, c) => /JERINGAS/.test(q.nombre) ? { ficha: c[0].ficha } : { nueva: true, motivo: 'Guante de otra norma' });
  try {
    const r = rec({ opId: 'op-off', lineas: [linea('JERINGAS 10 ML', 3, 'L1', '08/2027'), linea('GUANTES NITRILO TALLA M', 4, 'L2', '08/2027')] });
    await E.I.prepararFichas(r, { cache });
    assert.strictEqual(r.lineas[0].fichaElegida, 'jer'); assert.strictEqual(r.lineas[1].motivoNueva, 'Guante de otra norma');
    window.SAR_BuscarFicha.preguntar = async () => { throw new Error('el reenvío no debía preguntar'); };
    await E.colas['ingreso-lote'](r, { id: 'op-off' });
    assert.strictEqual(E.stock('jer'), 5); assert.strictEqual(E.stock('gua'), 1);
    const n = E.F.todos('Insumos').find(x => x.creadoConMotivo === 'Guante de otra norma'); assert.ok(n && n.quantity === 4);
    assert.deepStrictEqual(E.fallas, []);
  } finally { delete window.SAR_BuscarFicha; }
});

// ================= v21.343: 4 combinaciones sinLote/sinVencimiento + empaque físico + BUL/INT + idempotencia =================
t('v21.343: las 4 combinaciones independientes de Producto sin lote (S/L) y Sin vencimiento', () => {
  const I = I0(), hoy = new Date(2026, 11, 16);
  // 1) Con lote + con vencimiento
  assert.deepStrictEqual(I.validarLinea({ nombre: 'GASA', lote: 'L-01', vence: '2028-05-15', sinLote: false, sinVencimiento: false, cantidad: 10 }, hoy), []);
  assert.deepStrictEqual(I.loteVence({ lote: 'l-01', vence: '2028-05-15', sinLote: false, sinVencimiento: false }), { lote: 'L-01', vence: '2028-05-15' });
  // 2) Sin lote (S/L) + con vencimiento
  assert.deepStrictEqual(I.validarLinea({ nombre: 'GASA', lote: '', vence: '2028-05-15', sinLote: true, sinVencimiento: false, cantidad: 10 }, hoy), []);
  assert.deepStrictEqual(I.loteVence({ lote: 'IGNORA', vence: '2028-05-15', sinLote: true, sinVencimiento: false }), { lote: 'S/L', vence: '2028-05-15' });
  assert.ok(I.validarLinea({ nombre: 'GASA', lote: '', vence: '', sinLote: true, sinVencimiento: false, cantidad: 10 }, hoy).some(e => /vencimiento/i.test(e)));
  // 3) Con lote + sin vencimiento
  assert.deepStrictEqual(I.validarLinea({ nombre: 'TIJERA', lote: 'L-02', vence: '', sinLote: false, sinVencimiento: true, cantidad: 5 }, hoy), []);
  assert.deepStrictEqual(I.loteVence({ lote: 'L-02', vence: '2028-05-15', sinLote: false, sinVencimiento: true }), { lote: 'L-02', vence: 'N/A' });
  assert.ok(I.validarLinea({ nombre: 'TIJERA', lote: '', vence: '', sinLote: false, sinVencimiento: true, cantidad: 5 }, hoy).some(e => /lote/i.test(e)));
  // 4) Sin lote + sin vencimiento (ej. aseo o médico marcado ambos)
  assert.deepStrictEqual(I.validarLinea({ nombre: 'TOALLA INTERFOLIADA', lote: '', vence: '', sinLote: true, sinVencimiento: true, cantidad: 20 }, hoy), []);
  assert.deepStrictEqual(I.loteVence({ lote: '', vence: '', sinLote: true, sinVencimiento: true }), { lote: 'S/L', vence: 'N/A' });
});

t('v21.343: empaque físico multi-ítem (Caja cerrada + abierta + sueltas) con BUL/INT atómicos, recepción transitoria, idempotencia y Kardex delta 0', async () => {
  const E = entorno('admin');
  const K = require(R + 'kardex-producto.js');
  const prevCola = window.SAR_Cola;
  window.SAR_Cola = { hayConexion: async () => true };
  window.SAR_Bultos = B;
  try {
    // 1) Ingreso hacia Bodega de Recepción Transitoria con cabecera opcional (proveedor vacío, tipoCompra Traslado CORP)
    const r = {
      opId: 'op-emp-343',
      motivo: 'cenabast',
      origen: '',
      tipoCompra: 'Traslado CORP',
      documento: 'TR-CORP-100',
      observaciones: 'Recepción física en transitoria',
      destino: { nombre: 'Recepción · Bodega Central', id: 'bod-rec-cen' },
      lineas: [
        // Caja cerrada: 2 cajas iguales x 200 u., uInterior 100 -> 400 u., 2 BUL maestras + 4 BUL interiores
        { id: 'ln1', nombre: 'APOSITO 10X20', tipoInsumo: 'medico', categoria: 'Insumo Médico', lote: 'L-CERR', vence: '2028-06-30', sinLote: false, sinVencimiento: false, empaque: 'CERRADA', cajas: 2, porCaja: 200, uInterior: 100 },
        // Caja abierta sin lote pero CON vencimiento: 63 u., uInterior 30 -> 63 u., 1 BUL maestra (ABIERTA) + 3 interiores (30,30,3)
        { id: 'ln2', nombre: 'JERINGA 10ML', tipoInsumo: 'medico', categoria: 'Insumo Médico', lote: '', vence: '2028-09-15', sinLote: true, sinVencimiento: false, empaque: 'ABIERTA', cantidad: 63, uInterior: 30 },
        // Unidades sueltas con etiquetas de unidad (sin lote ni vencimiento): 4 u. -> 4 UNI
        { id: 'ln3', nombre: 'CLORO GEL 1L', tipoInsumo: 'aseo', categoria: 'Aseo', lote: '', vence: '', sinLote: true, sinVencimiento: true, empaque: 'SUELTAS', cantidad: 4, generarEtiquetasSueltas: true },
        // Unidades sueltas SIN etiquetas: 12 u. -> 0 etiquetas
        { id: 'ln4', nombre: 'RESMA CARTA', tipoInsumo: 'oficina', categoria: 'Oficina', lote: '', vence: '', sinLote: true, sinVencimiento: true, empaque: 'SUELTAS', cantidad: 12, generarEtiquetasSueltas: false }
      ]
    };

    const plan1 = E.I.planEtiquetasLinea(r.lineas[0]);
    assert.strictEqual(plan1.totalUnidades, 400);
    assert.strictEqual(plan1.cajasPrincipales, 2);
    assert.strictEqual(plan1.totalInteriores, 4);
    assert.ok(plan1.resumenTexto.includes('2 Cajas Principales (200 u. c/u · Cerradas) + 4 Interiores (100 u. c/u)'));

    const res1 = await E.I.confirmar(r);
    assert.strictEqual(res1.repetido, false);
    assert.strictEqual(res1.unidades, 479);
    assert.strictEqual(res1.bultos.maestras.length, 3);
    assert.strictEqual(res1.bultos.interiores.length, 7);
    assert.strictEqual(res1.bultos.unidades.length, 4);
    assert.strictEqual(res1.bultos.todos.length, 14);

    // Verificar bultos persistidos en Contadores/bulto-* y que sum(maestras) <= stock por lote
    const bDocs = E.F.todos('Contadores').filter(x => x.tipo === 'bulto');
    assert.strictEqual(bDocs.length, 14);
    const bApMaestras = bDocs.filter(b => b.nombre === 'APOSITO 10X20' && b.nivel !== 'interior');
    assert.strictEqual(bApMaestras.length, 2);
    assert.strictEqual(bApMaestras.reduce((s, b) => s + b.contenido, 0), 400);
    assert.ok(bApMaestras.every(b => b.bodegaActual === 'Recepción · Bodega Central' && b.estado === 'CERRADA'));
    const bJerMaestra = bDocs.find(b => b.nombre === 'JERINGA 10ML' && b.nivel !== 'interior');
    assert.ok(bJerMaestra && bJerMaestra.estado === 'ABIERTA' && bJerMaestra.lote === 'S/L' && bJerMaestra.vence === '2028-09-15' && bJerMaestra.contenido === 63);
    const bJerInts = bDocs.filter(b => b.padre === bJerMaestra.folio);
    assert.deepStrictEqual(bJerInts.map(b => b.contenido).sort((a, b) => b - a), [30, 30, 3]);

    // Espejo de recepción guardado para reimpresión desde Últimos registrados / Historial
    const recMirror = E.F.todos('Contadores').find(x => x.id === 'ing-rec-op-emp-343');
    assert.ok(recMirror && recMirror.bultosPrincipales.length === 3 && recMirror.bultosInteriores.length === 7 && recMirror.bultosUnidades.length === 4);

    // Reintento idempotente con el mismo opId: NO duplica stock ni bultos
    const resDup = await E.I.confirmar(r);
    assert.strictEqual(resDup.repetido, true);
    assert.strictEqual(E.F.todos('Contadores').filter(x => x.tipo === 'bulto').length, 14);
    assert.strictEqual(E.F.todos('Insumos').find(x => x.name === 'APOSITO 10X20').quantity, 400);

    // MAX_CAMPOS <= 45 y cuadre Kardex delta 0 (Global, Bodega y Lote)
    E.movs().forEach(m => assert.ok(Object.keys(m).length <= 45, `Movimiento ${m.id} excede 45 campos (${Object.keys(m).length})`));
    const movsAp = E.movs().filter(m => m.insumoName === 'APOSITO 10X20');
    const kG = K.construirKardex(movsAp, {});
    const kB = K.construirKardex(movsAp, { bodega: 'Recepción · Bodega Central' });
    const kL = K.construirKardex(movsAp, { lote: 'L-CERR' });
    assert.strictEqual(kG.resumen.saldoContableFinal, 400);
    assert.strictEqual(kB.resumen.saldoContableFinal, 400);
    assert.strictEqual(kL.resumen.saldoContableFinal, 400);
    assert.deepStrictEqual(E.fallas, []);
  } finally {
    delete window.SAR_Bultos;
    if (prevCola === undefined) delete window.SAR_Cola; else window.SAR_Cola = prevCola;
  }
});

(async () => {
  for (const [nombre, f] of pruebas) { try { await f(); ok++; console.log('OK   ' + nombre); } catch (e) { mal++; console.log('FALLA ' + nombre + ' → ' + (e && e.stack || e)); } }
  console.log(`\n${ok} ok, ${mal} con falla`); process.exitCode = mal ? 1 : 0;
})();
