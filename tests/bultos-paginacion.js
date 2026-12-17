/* ==========================================================================
   PRUEBAS DE PAGINACIÓN DE BULTOS SIN TRUNCAMIENTO ASCENDENTE (v21.347)
   Verifica:
   1. Paginación multi-página con startAfter (> 6.500 bultos: 6.200 BUL + 400 UNI).
   2. listar(5000, ...) devuelve los 5.000 más recientes (incluidos BUL-2026-006200 y UNI-2026-000400) sin truncar en los 5.000 más antiguos.
   3. Caché corto en memoria (20 s), invalidación automática tras mutaciones y bypass con { forzar: true }.
   4. Módulos dependientes (bodega-recepcion, fusion-segura, salud-inventario) leen bultos más allá de 5.000.
   5. Guardia estática: ningún módulo conserva where('tipo', '==', 'bulto') + limit() sin paginar con startAfter.
   ========================================================================== */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function crearMockPaginado(totalBul, totalUni) {
  const store = new Map();
  const baseMs = Date.parse('2026-01-01T00:00:00.000Z');

  // Documentos no-bulto en Contadores para asegurar que where('tipo', '==', 'bulto') filtre bien
  store.set('Contadores/bultos-2026', { tipo: 'contador', valor: totalBul + totalUni });
  store.set('Contadores/reg-2026', { tipo: 'contador', valor: 100 });

  for (let i = 1; i <= totalBul; i++) {
    const fol = `BUL-2026-${String(i).padStart(6, '0')}`;
    const iso = new Date(baseMs + i * 60000).toISOString();
    const esUltimo = i === totalBul;
    const esAnulado = i === totalBul - 1;
    store.set('Contadores/bulto-' + fol, {
      tipo: 'bulto',
      folio: fol,
      grupo: fol,
      estado: esAnulado ? 'ANULADO' : 'CERRADA',
      anulado: esAnulado,
      nombre: esUltimo ? 'PAÑO MICROFIBRA ROJO' : `INSUMO_${i % 20}`,
      insumoId: esUltimo ? 'ins-rec-1' : `ins-${i % 20}`,
      codigoSAR: esUltimo ? 'SAR-009999' : `SAR-${String(i % 20).padStart(6, '0')}`,
      bodega: esUltimo ? 'Recepción · Bodega Central' : 'Bodega Central',
      bodegaActual: esUltimo ? 'Recepción · Bodega Central' : 'Bodega Central',
      lote: esUltimo ? 'FY2411033' : `L${i % 50}`,
      vence: '2028-12-31',
      contenido: 50,
      inicial: 50,
      impresiones: 1,
      creadoEn: iso,
      fechaRecepcion: iso.slice(0, 10)
    });
  }

  for (let j = 1; j <= totalUni; j++) {
    const fol = `UNI-2026-${String(j).padStart(6, '0')}`;
    const iso = new Date(baseMs + (totalBul + j) * 60000).toISOString();
    store.set('Contadores/bulto-' + fol, {
      tipo: 'bulto',
      nivel: 'unidad',
      folio: fol,
      grupo: fol,
      padre: 'BUL-2026-000001',
      estado: 'CERRADA',
      nombre: 'AEROCAMARA ADULTO 180 ML',
      insumoId: 'ins-1',
      bodega: 'Bodega Central',
      bodegaActual: 'Bodega Central',
      lote: 'KR258100',
      vence: '2028-06-30',
      contenido: 1,
      inicial: 1,
      impresiones: 1,
      creadoEn: iso,
      fechaRecepcion: iso.slice(0, 10)
    });
  }

  const db = { __mock: true };
  let getDocsCalls = [];

  const F = {
    collection: (_d, c) => ({ coll: c }),
    doc: (a, b, c) => (c !== undefined ? { coll: b, id: c } : { coll: a.coll, id: b }),
    where: (campo, op, valor) => ({ campo, op, valor }),
    limit: (n) => ({ lim: n }),
    orderBy: (campo, dir) => ({ ord: campo, dir: dir || 'asc' }),
    startAfter: (cursor) => ({ sa: cursor }),
    query: (col, ...conds) => ({ coll: col.coll, conds }),
    serverTimestamp: () => new Date().toISOString(),
    getDoc: async (r) => {
      const d = store.get(`${r.coll}/${r.id}`);
      return { id: r.id, ref: r, exists: () => d !== undefined, data: () => (d ? { ...d } : undefined) };
    },
    setDoc: async (r, data, opc) => {
      const k = `${r.coll}/${r.id}`;
      const prev = store.get(k);
      store.set(k, opc && opc.merge && prev ? { ...prev, ...data } : { ...data });
    },
    updateDoc: async (r, data) => {
      const k = `${r.coll}/${r.id}`;
      const prev = store.get(k) || {};
      store.set(k, { ...prev, ...data });
    },
    getDocs: async (q) => {
      const conds = q.conds || [];
      const wheres = conds.filter(c => c && c.campo);
      const limC = conds.find(c => c && c.lim > 0);
      const saC = conds.find(c => c && c.sa !== undefined);
      const prefix = q.coll + '/';
      const matched = [];
      for (const [k, v] of store.entries()) {
        if (!k.startsWith(prefix)) continue;
        const id = k.slice(prefix.length);
        if (id.includes('/')) continue;
        const ok = wheres.every(w => w.op === '==' ? v[w.campo] === w.valor : w.op === 'in' ? w.valor.includes(v[w.campo]) : true);
        if (ok) matched.push({ id, ref: { coll: q.coll, id }, data: () => ({ ...v }) });
      }
      // Orden natural de Firestore: __name__ ASC
      matched.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const cursorId = saC && saC.sa ? (typeof saC.sa === 'string' ? saC.sa : saC.sa.id) : null;
      const desde = cursorId != null ? matched.filter(d => d.id > cursorId) : matched;
      const out = limC ? desde.slice(0, limC.lim) : desde;
      getDocsCalls.push({
        coll: q.coll,
        lim: limC ? limC.lim : null,
        cursorId,
        returned: out.length
      });
      return { docs: out, size: out.length, empty: !out.length, forEach: (fn) => out.forEach(fn) };
    },
    runTransaction: async (_d, fn) => {
      const ops = [];
      const tx = {
        get: async (r) => F.getDoc(r),
        set: (r, data, opc) => { ops.push(['set', r, data, opc]); return tx; },
        update: (r, data) => { ops.push(['update', r, data]); return tx; },
        delete: (r) => { ops.push(['delete', r]); return tx; }
      };
      const res = await fn(tx);
      for (const op of ops) {
        if (op[0] === 'set') await F.setDoc(op[1], op[2], op[3]);
        else if (op[0] === 'update') await F.updateDoc(op[1], op[2]);
        else if (op[0] === 'delete') store.delete(`${op[1].coll}/${op[1].id}`);
      }
      return res;
    }
  };

  return {
    F,
    db,
    store,
    calls: () => getDocsCalls.slice(),
    resetCalls: () => { getDocsCalls = []; }
  };
}

let ok = 0;
const tareas = [];
function t(nombre, fn) { tareas.push({ nombre, fn }); }

t('1. Paginación multi-página con startAfter sobre 6.600 bultos (6.200 BUL + 400 UNI)', async () => {
  const mock = crearMockPaginado(6200, 400);
  global.window = global;
  global.document = { body: { dataset: { userRole: 'superadmin' }, getAttribute: () => 'superadmin' }, addEventListener: () => {} };
  global.firebaseFirestore = mock.F;
  global.firebaseDb = mock.db;
  global.firebaseAuth = { currentUser: { email: 'bodega@sar.cl' } };

  delete require.cache[require.resolve('../bultos.js')];
  const B = require('../bultos.js');

  const todos = await B.consultarTodosBultos({ tamPagina: 3000 });
  assert.strictEqual(todos.length, 6600, 'debe leer los 6.600 bultos sin truncar');

  const llamadas = mock.calls();
  assert.strictEqual(llamadas.length, 3, '3 páginas exactas (3000 + 3000 + 600)');
  assert.strictEqual(llamadas[0].lim, 3000);
  assert.strictEqual(llamadas[0].cursorId, null);
  assert.strictEqual(llamadas[0].returned, 3000);
  assert.strictEqual(llamadas[1].cursorId, 'bulto-BUL-2026-003000');
  assert.strictEqual(llamadas[1].returned, 3000);
  assert.strictEqual(llamadas[2].cursorId, 'bulto-BUL-2026-006000');
  assert.strictEqual(llamadas[2].returned, 600);
});

t('2. listar(5000, ...) nunca trunca en los 5.000 más antiguos: devuelve BUL-2026-006200 y UNI-2026-000400', async () => {
  const mock = crearMockPaginado(6200, 400);
  global.window = global;
  global.document = { body: { dataset: { userRole: 'superadmin' }, getAttribute: () => 'superadmin' }, addEventListener: () => {} };
  global.firebaseFirestore = mock.F;
  global.firebaseDb = mock.db;
  global.firebaseAuth = { currentUser: { email: 'bodega@sar.cl' } };

  delete require.cache[require.resolve('../bultos.js')];
  const B = require('../bultos.js');

  const top5000 = await B.listar(5000, { incluirAnulados: true, unidades: true });
  assert.strictEqual(top5000.length, 5000, 'respeta el tope visual 5000 después de leer todo y ordenar desc');
  assert.strictEqual(top5000[0].folio, 'UNI-2026-000400', 'el más reciente (UNI-2026-000400) queda primero');
  assert.ok(top5000.some(b => b.folio === 'BUL-2026-006200'), 'incluye el BUL más reciente (BUL-2026-006200)');
  assert.ok(top5000.some(b => b.folio === 'BUL-2026-006199' && b.estado === 'ANULADO'), 'incluye anulados recientes');
  assert.ok(!top5000.some(b => b.folio === 'BUL-2026-000001'), 'el recorte visual solo deja fuera los más antiguos');

  // Sin tope (0) devuelve todos los 6.600
  const todosInc = await B.listar(0, { incluirAnulados: true, unidades: true });
  assert.strictEqual(todosInc.length, 6600);

  // Por defecto (sin unidades ni anulados): 6200 - 1 anulado = 6199
  const activosBul = await B.listar(0);
  assert.strictEqual(activosBul.length, 6199);
  assert.strictEqual(activosBul[0].folio, 'BUL-2026-006200');
});

t('3. Caché en memoria (20 s), invalidación automática al mutar y bypass { forzar: true }', async () => {
  const mock = crearMockPaginado(6200, 400);
  global.window = global;
  global.document = { body: { dataset: { userRole: 'superadmin' }, getAttribute: () => 'superadmin' }, addEventListener: () => {} };
  global.firebaseFirestore = mock.F;
  global.firebaseDb = mock.db;
  global.firebaseAuth = { currentUser: { email: 'bodega@sar.cl' } };

  delete require.cache[require.resolve('../bultos.js')];
  const B = require('../bultos.js');

  await B.listar(0);
  assert.strictEqual(mock.calls().length, 3, 'primera lectura pagina en 3 llamadas');

  // Segunda lectura dentro de 20 s usa caché (0 llamadas extra)
  mock.resetCalls();
  const cached = await B.listar(0);
  assert.strictEqual(mock.calls().length, 0, 'segunda lectura usa caché en memoria');
  assert.strictEqual(cached.length, 6199);

  // { forzar: true } salta caché
  mock.resetCalls();
  await B.listar(0, { forzar: true });
  assert.strictEqual(mock.calls().length, 3, 'forzar: true vuelve a consultar Firestore paginado');

  // Mutación (anularBultos) invalida el caché automáticamente
  mock.resetCalls();
  await B.anularBultos(['BUL-2026-006200'], { motivo: 'Prueba invalidación caché' });
  const trasAnular = await B.listar(0);
  assert.strictEqual(mock.calls().length, 3, 'tras anularBultos, listar() relee sin caché obsoleto');
  assert.strictEqual(trasAnular.length, 6198, 'BUL-2026-006200 ya no aparece en activos');
  assert.ok(!trasAnular.some(b => b.folio === 'BUL-2026-006200'));
});

t('4. Módulos dependientes (bodega-recepcion, fusion-segura, salud-inventario) ven bultos sobre #5.000', async () => {
  const mock = crearMockPaginado(6200, 400);
  // Preparar insumos y bodegas para los 3 módulos dependientes
  mock.store.set('Bodegas/bod-cen', { name: 'Bodega Central', tipo: 'CENTRAL' });
  mock.store.set('Bodegas/bod-rec', { name: 'Recepción · Bodega Central', tipo: 'RECEPCION_TRANSITORIA', bodegaDestino: 'Bodega Central' });
  mock.store.set('Insumos/ins-rec-1', {
    name: 'PAÑO MICROFIBRA ROJO',
    codigoSAR: 'SAR-009999',
    location: 'Recepción · Bodega Central',
    quantity: 50,
    reservado: 0,
    sobregiro: 0,
    batches: [{ batch: 'FY2411033', quantity: 50, expirationDate: '2028-12-31' }]
  });
  mock.store.set('Insumos/ins-dup-na', {
    name: 'PANO MICROFIBRA ROJO PROV',
    codigoSAR: '#N/A',
    location: 'Bodega Central',
    quantity: 50,
    reservado: 0,
    sobregiro: 0,
    batches: [{ batch: 'FY2411033', quantity: 50, expirationDate: '2028-12-31' }]
  });
  // Bulto #6198 apunta al duplicado #N/A para probar fusion-segura más allá del #5.000
  const b6198 = mock.store.get('Contadores/bulto-BUL-2026-006198');
  b6198.insumoId = 'ins-dup-na';
  b6198.bodega = 'Bodega Central';
  b6198.bodegaActual = 'Bodega Central';
  // Bulto #6197 con bodega !== bodegaActual para probar salud-inventario más allá del #5.000
  const b6197 = mock.store.get('Contadores/bulto-BUL-2026-006197');
  b6197.bodega = 'Bodega Central';
  b6197.bodegaActual = 'Bodega CAM';

  global.window = global;
  global.document = { body: { dataset: { userRole: 'superadmin' }, getAttribute: () => 'superadmin' }, addEventListener: () => {} };
  global.firebaseFirestore = mock.F;
  global.firebaseDb = mock.db;
  global.firebaseAuth = { currentUser: { email: 'admin@sar.cl' } };

  delete require.cache[require.resolve('../bultos.js')];
  delete require.cache[require.resolve('../unificar-duplicados.js')];
  delete require.cache[require.resolve('../bodega-recepcion.js')];
  delete require.cache[require.resolve('../fusion-segura.js')];
  delete require.cache[require.resolve('../salud-inventario.js')];
  global.SAR_Bultos = require('../bultos.js');
  global.SAR_Unificar = require('../unificar-duplicados.js');
  const BR = require('../bodega-recepcion.js');
  const FS = require('../fusion-segura.js');
  const SI = require('../salud-inventario.js');

  // 4a. bodega-recepcion.js encuentra BUL-2026-006200 (#6200)
  const plan = await BR.planificarConsolidacion(
    { id: 'bod-rec', name: 'Recepción · Bodega Central', tipo: 'RECEPCION_TRANSITORIA', bodegaDestino: 'Bodega Central' },
    { f: mock.F, db: mock.db }
  );
  const bultosPlan = [...(plan.items || []).flatMap(it => it.bultos || []), ...(plan.bultosSueltos || [])];
  assert.ok(bultosPlan.some(b => b.folio === 'BUL-2026-006200'), 'bodega-recepcion detecta BUL-2026-006200 sobre #5.000');

  // 4b. fusion-segura.js encuentra BUL-2026-006198 (#6198) apuntando al #N/A
  const prev = await FS.previsualizarMultiBodega('ins-rec-1', ['ins-dup-na']);
  const bultosFus = [...(prev.enc && prev.enc.bultos || []), ...(prev.bultosAdoptados || [])];
  assert.ok(bultosFus.includes('bulto-BUL-2026-006198'), 'fusion-segura detecta bulto sobre #5.000');

  // 4c. salud-inventario.js audita BUL-2026-006197 (#6197) con desfase bodega !== bodegaActual
  const diag = await SI.ejecutarDiagnostico({ f: mock.F, db: mock.db, actas: [] });
  assert.strictEqual(diag.resumen.totalBultosEvaluados, 6600, 'salud-inventario evalúa los 6.600 bultos sin truncar');
  assert.ok(diag.bultosLPN.some(x => x.folio === 'BUL-2026-006197'), 'salud-inventario audita bultos más allá de #5.000');
});

t('5. Guardia estática: ningún archivo consulta Contadores tipo=bulto con limit sin paginar y startAfter está expuesto', () => {
  const scriptSrc = fs.readFileSync(path.join(ROOT, 'script.js'), 'utf8');
  assert.ok(/window\.firebaseFirestore\s*=\s*\{[^}]*\bstartAfter\b/.test(scriptSrc), 'script.js debe exponer startAfter en window.firebaseFirestore');

  const archivos = fs.readdirSync(ROOT).filter(f => /\.(js|html)$/.test(f));
  const violaciones = [];
  for (const arch of archivos) {
    const src = fs.readFileSync(path.join(ROOT, arch), 'utf8');
    const lineas = src.split(/\r?\n/);
    lineas.forEach((lin, idx) => {
      if (!/where\(\s*['"]tipo['"]\s*,\s*['"]==['"]\s*,\s*['"]bulto['"]\s*\)/.test(lin)) return;
      // Permitido si filtra por producto puntual (insumoId / nombre)
      if (/where\(\s*['"](insumoId|nombre)['"]/.test(lin)) return;
      // En cualquier otro caso, el bloque cercano debe usar startAfter (paginación real)
      const ventana = lineas.slice(Math.max(0, idx - 3), Math.min(lineas.length, idx + 5)).join('\n');
      if (!/startAfter/.test(ventana)) {
        violaciones.push(`${arch}:${idx + 1}: ${lin.trim()}`);
      }
    });
  }
  assert.deepStrictEqual(violaciones, [], 'Quedan consultas Contadores tipo=bulto sin paginar:\n' + violaciones.join('\n'));
});

(async () => {
  for (const x of tareas) {
    try {
      await x.fn();
      console.log('  ok ', x.nombre);
      ok++;
    } catch (e) {
      console.error('  FALLA', x.nombre, '->', e && e.stack ? e.stack : e);
      process.exitCode = 1;
    }
  }
  console.log(`\n${ok}/${tareas.length} ok`);
})();
