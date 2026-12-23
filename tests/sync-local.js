'use strict';
// Pruebas de sync-local.js y paginación de bultos (v21.379, DECISIONES 4.418)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let ok = 0, fallas = 0;
async function test(nombre, fn) {
  try {
    await fn();
    console.log('  ok ', nombre);
    ok++;
  } catch (e) {
    console.error('  FALLA', nombre, '\n   ', e.message);
    fallas++;
  }
}

function crearStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => { m.clear(); }
  };
}

function crearEntorno(opts = {}) {
  const storage = crearStorage();
  const esqueletos = [];
  const docBody = {
    getAttribute: (k) => (k === 'data-user-role' ? (opts.rol || 'admin') : '')
  };
  const documentMock = {
    body: docBody,
    readyState: 'complete',
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (String(sel).includes('sar-cargando')) return esqueletos.slice();
      return [];
    },
    addEventListener: () => {}
  };

  // Datos por colección: { NombreCol: [ { id, ...data } ] }
  const colecciones = opts.colecciones || {};
  const llamadasGetDocs = [];
  const oyentesActivos = [];

  const firebaseFirestore = {
    collection: (_db, nombre) => ({ __col: nombre }),
    where: (campo, op, val) => ({ __t: 'where', campo, op, val }),
    orderBy: (campo, dir) => ({ __t: 'orderBy', campo, dir: dir || 'asc' }),
    startAfter: (doc) => ({ __t: 'startAfter', doc }),
    limit: (n) => ({ __t: 'limit', n }),
    query: (colRef, ...conds) => ({ __col: colRef.__col, conds }),
    getDocs: async (q) => {
      const col = q.__col;
      const conds = q.conds || [];
      const wheres = conds.filter(c => c.__t === 'where');
      const ord = conds.find(c => c.__t === 'orderBy');
      const sa = conds.find(c => c.__t === 'startAfter');
      const lim = conds.find(c => c.__t === 'limit');
      llamadasGetDocs.push({ col, limit: lim ? lim.n : null, startAfter: sa ? sa.doc.id : null, orderBy: ord ? ord.campo : null });
      if (typeof opts.onGetDocs === 'function') {
        const resHook = opts.onGetDocs(col, lim ? lim.n : null, q);
        if (resHook && resHook.__throw) throw resHook.__throw;
        if (resHook && resHook.metadata) {
          const docs = (resHook.docs || []).map(item => ({ id: item.id, data: () => ({ ...item }) }));
          return { docs, size: docs.length, metadata: resHook.metadata, forEach: (fn) => docs.forEach(fn) };
        }
      }

      let lista = (colecciones[col] || []).slice();
      for (const w of wheres) {
        if (w.op === '==') lista = lista.filter(d => d[w.campo] === w.val);
        else if (w.op === 'in' && Array.isArray(w.val)) lista = lista.filter(d => w.val.includes(d[w.campo]));
      }
      if (ord) {
        lista.sort((a, b) => {
          const av = a[ord.campo] || '', bv = b[ord.campo] || '';
          return ord.dir === 'desc' ? String(bv).localeCompare(String(av)) : String(av).localeCompare(String(bv));
        });
      }
      if (sa && sa.doc) {
        const idx = lista.findIndex(d => d.id === sa.doc.id);
        lista = idx >= 0 ? lista.slice(idx + 1) : [];
      }
      if (lim) lista = lista.slice(0, lim.n);
      const docs = lista.map(item => ({ id: item.id, data: () => ({ ...item }) }));
      const fromCache = typeof opts.fromCacheDe === 'function' ? !!opts.fromCacheDe(col, q) : false;
      return { docs, size: docs.length, metadata: { fromCache, hasPendingWrites: false }, forEach: (fn) => docs.forEach(fn) };
    },
    onSnapshot: (q, _opts, cb) => {
      const reg = { col: q.__col, cerrado: false };
      oyentesActivos.push(reg);
      if (typeof cb === 'function') {
        cb({ metadata: { fromCache: false, hasPendingWrites: false } });
      }
      return () => { reg.cerrado = true; };
    }
  };

  const sandbox = {
    console,
    Date,
    Math,
    Set,
    Map,
    Promise,
    Number,
    String,
    Array,
    Object,
    Event: function (t) { this.type = t; },
    localStorage: storage,
    navigator: { onLine: true },
    document: documentMock,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    module: { exports: {} }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.firebaseDb = { __mock: true };
  sandbox.firebaseFirestore = firebaseFirestore;
  sandbox.firebaseAuth = { currentUser: { email: opts.email || 'bodega@sar.cl' } };
  sandbox.SAR_Cola = opts.cola || {
    hayConexion: async () => true,
    procesar: async () => {},
    pendientes: () => []
  };
  const toasts = [];
  const eventosDisparados = [];
  sandbox.showToast = (titulo, msg, tipo) => { toasts.push({ titulo, msg, tipo }); };
  sandbox.dispatchEvent = (ev) => { eventosDisparados.push(ev && ev.type ? ev.type : String(ev)); };
  if (opts.bultos) sandbox.SAR_Bultos = opts.bultos;
  if (opts.imagenes) sandbox.SAR_Imagenes = opts.imagenes;
  if (opts.catalogoVista) sandbox.SAR_CatalogoVista = opts.catalogoVista;

  const codigo = fs.readFileSync(path.join(__dirname, '..', 'sync-local.js'), 'utf8');
  vm.runInNewContext(codigo, sandbox, { filename: 'sync-local.js' });

  return {
    sync: sandbox.SAR_Sync,
    sandbox,
    storage,
    esqueletos,
    llamadasGetDocs,
    oyentesActivos,
    toasts,
    eventosDisparados,
    setEmail: (e) => { sandbox.firebaseAuth.currentUser = e ? { email: e } : null; }
  };
}

function cargarBultosConMock(totalBultos) {
  const bultosDocs = [];
  for (let i = 1; i <= totalBultos; i++) {
    const id = 'bulto-BUL-2026-' + String(i).padStart(6, '0');
    bultosDocs.push({ id, tipo: 'bulto', folio: 'BUL-2026-' + String(i).padStart(6, '0'), producto: 'INSUMO ' + i, estado: 'ACTIVO' });
  }
  let llamadas = 0;
  const paginasVistas = [];
  const fsMock = {
    collection: (_d, c) => ({ __c: c }),
    where: (k, o, v) => ({ __t: 'w', k, o, v }),
    startAfter: (doc) => ({ __t: 'sa', doc }),
    limit: (n) => ({ __t: 'l', n }),
    query: (c, ...conds) => ({ __c: c.__c, conds }),
    getDocs: async (q) => {
      llamadas++;
      const sa = q.conds.find(x => x.__t === 'sa');
      const lim = q.conds.find(x => x.__t === 'l');
      let arr = bultosDocs;
      if (sa) {
        const idx = arr.findIndex(d => d.id === sa.doc.id);
        arr = idx >= 0 ? arr.slice(idx + 1) : [];
      }
      const slice = arr.slice(0, lim ? lim.n : arr.length);
      paginasVistas.push(slice.length);
      const docs = slice.map(d => ({ id: d.id, data: () => ({ ...d }) }));
      return { docs, size: docs.length, forEach: (fn) => docs.forEach(fn) };
    }
  };
  const ctx = {
    console, Date, Math, Set, Map, Promise, Number, String, Array, Object,
    document: { body: { getAttribute: () => 'admin' }, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
    localStorage: crearStorage(),
    navigator: { onLine: true },
    firebaseDb: {},
    firebaseFirestore: fsMock,
    firebaseAuth: { currentUser: { email: 'bodega@sar.cl' } }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'bultos.js'), 'utf8'), ctx, { filename: 'bultos.js' });
  return { B: ctx.SAR_Bultos, getLlamadas: () => llamadas, paginasVistas };
}

(async () => {
  console.log('Pruebas sync-local.js (v21.379)');

  await test('espera mientras hay un esqueleto .sar-cargando visible y sigue apenas desaparece', async () => {
    const env = crearEntorno();
    const esq = { isConnected: true, hidden: false, style: { display: 'block' }, parentElement: null };
    env.esqueletos.push(esq);
    let reloj = 10000;
    let ciclos = 0;
    await env.sync._esperarTurno({
      ahora: () => reloj,
      dormir: async (ms) => {
        reloj += ms;
        ciclos++;
        if (ciclos === 4) esq.isConnected = false; // se oculta tras 1.000 ms
      },
      pollMs: 250,
      topeEsperaMs: 20000
    });
    assert.strictEqual(ciclos, 4, 'Debió esperar exactamente 4 ciclos hasta que desapareció el esqueleto');
    assert.strictEqual(reloj, 11000);
  });

  await test('ignora esqueletos .sar-cargando dentro de una vista oculta (display:none)', async () => {
    const env = crearEntorno();
    const vistaOculta = { isConnected: true, hidden: false, style: { display: 'none' }, parentElement: null };
    const esqOculto = { isConnected: true, hidden: false, style: { display: 'block' }, parentElement: vistaOculta };
    env.esqueletos.push(esqOculto);
    let dormidas = 0;
    await env.sync._esperarTurno({
      ahora: () => 50000,
      dormir: async () => { dormidas++; },
      pollMs: 250
    });
    assert.strictEqual(dormidas, 0, 'Un esqueleto dentro de display:none no debe frenar la sincronización');
  });

  await test('espera si la persona cambió de pantalla hace menos de 4 s', async () => {
    const env = crearEntorno();
    let reloj = 100000;
    env.sync.marcarCambioVista(reloj - 1000); // cambió hace 1 s
    await env.sync._esperarTurno({
      ahora: () => reloj,
      dormir: async (ms) => { reloj += ms; },
      pollMs: 500,
      graciaMs: 4000,
      topeEsperaMs: 20000
    });
    assert.strictEqual(reloj, 103000, 'Debió esperar los 3 s restantes hasta completar los 4 s de gracia');
  });

  await test('no se queda pegado pasado el tope de 20 s aunque el esqueleto siga visible', async () => {
    const env = crearEntorno();
    env.esqueletos.push({ isConnected: true, hidden: false, style: { display: 'block' }, parentElement: null });
    let reloj = 5000;
    await env.sync._esperarTurno({
      ahora: () => reloj,
      dormir: async (ms) => { reloj += ms; },
      pollMs: 250,
      topeEsperaMs: 20000
    });
    assert.strictEqual(reloj - 5000, 20000, 'Debió cortar exactamente en el tope de 20 s');
  });

  await test('pagina de a 500 con startAfter sin perder ni repetir documentos y respeta límite total', async () => {
    const insumos = [];
    for (let i = 1; i <= 1250; i++) insumos.push({ id: 'ins-' + String(i).padStart(4, '0'), name: 'ITEM ' + i });
    const historial = [];
    for (let i = 1; i <= 3400; i++) historial.push({ id: 'mov-' + String(i).padStart(4, '0'), date: '2026-12-' + String(i).padStart(4, '0') });
    const catalogo = [];
    for (let i = 1; i <= 620; i++) catalogo.push({ id: 'cat-' + i, sinFoto: i % 2 === 0 });

    const env = crearEntorno({
      colecciones: { Insumos: insumos, Historial_Movimientos: historial, Catalogo_Productos: catalogo },
      catalogoVista: { faltaFoto: (d) => Boolean(d && d.sinFoto) }
    });
    let reloj = 1000, pausas = 0;
    const dormir = async (ms) => { reloj += ms; pausas++; };

    const totalIns = await env.sync._descargarColeccion('Insumos', 5000, null, { ahora: () => reloj, dormir, pausaPaginaMs: 120 });
    assert.strictEqual(totalIns, 1250, 'Debió bajar los 1250 insumos en 3 páginas');
    const llamadasIns = env.llamadasGetDocs.filter(x => x.col === 'Insumos');
    assert.strictEqual(llamadasIns.length, 3);
    assert.deepStrictEqual(llamadasIns.map(x => x.limit), [500, 500, 500]);
    assert.strictEqual(llamadasIns[0].startAfter, null);
    assert.strictEqual(llamadasIns[1].startAfter, 'ins-0500');
    assert.strictEqual(llamadasIns[2].startAfter, 'ins-1000');
    assert.ok(pausas >= 2, 'Debió pausar entre páginas');

    // Límite total de 3000 sobre 3400 documentos (6 páginas exactas de 500)
    const totalHist = await env.sync._descargarColeccion('Historial_Movimientos', 3000, 'date', { ahora: () => reloj, dormir, pausaPaginaMs: 10 });
    assert.strictEqual(totalHist, 3000, 'Debe respetar el límite total de 3000');
    const llamadasHist = env.llamadasGetDocs.filter(x => x.col === 'Historial_Movimientos');
    assert.strictEqual(llamadasHist.length, 6);
    assert.ok(llamadasHist.every(x => x.limit === 500 && x.orderBy === 'date'));

    // Catálogo actualiza SAR_SinFoto acumulando todas las páginas
    const totalCat = await env.sync._descargarColeccion('Catalogo_Productos', 3000, null, { ahora: () => reloj, dormir, pausaPaginaMs: 10 });
    assert.strictEqual(totalCat, 620);
    assert.strictEqual(env.sandbox.SAR_SinFoto, 310, 'SAR_SinFoto debe acumular todas las páginas');
  });

  await test('consultarTodosBultos soporta 36.000 cajas paginando de a 500 (72 páginas) y llama antesDePagina', async () => {
    const { B, getLlamadas, paginasVistas } = cargarBultosConMock(36000);
    const antes = [];
    const todos = await B.consultarTodosBultos({
      forzar: true,
      tamPagina: 500,
      maxPaginas: 72,
      antesDePagina: async (pag) => { antes.push(pag); }
    });
    assert.strictEqual(todos.length, 36000, 'Debe recuperar las 36.000 cajas sin cortar antes');
    assert.strictEqual(getLlamadas(), 72, 'Debió hacer 72 páginas de 500');
    assert.strictEqual(antes.length, 72, 'Debió invocar antesDePagina antes de cada página');
    assert.strictEqual(paginasVistas[0], 500);
    assert.strictEqual(paginasVistas[71], 500);
  });

  await test('al abrir con copia reciente (< 30 min) del mismo usuario NO descarga colecciones, enciende vivo y sube la cola', async () => {
    const orden = [];
    const env = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: { Insumos: [{ id: '1' }], Bodegas: [{ id: 'b1' }] },
      cola: {
        hayConexion: async () => true,
        procesar: async () => { orden.push('cola'); },
        pendientes: () => []
      }
    });
    const ahoraMs = Date.parse('2026-12-23T12:00:00.000Z');
    // Copia de hace 10 min del mismo usuario
    env.storage.setItem('sar-sync-ult', new Date(ahoraMs - 10 * 60 * 1000).toISOString());
    env.storage.setItem('sar-sync-usr', 'bodega@sar.cl');
    // Incluso con esqueleto visible, la cola debe subir de inmediato y salir sin bajar colecciones
    env.esqueletos.push({ isConnected: true, hidden: false, style: { display: 'block' }, parentElement: null });

    await env.sync.sincronizar({ alAbrir: true, ahora: () => ahoraMs, dormir: async () => { orden.push('espera'); } });

    assert.deepStrictEqual(orden, ['cola'], 'La cola debió subir sin esperar y sin bajar colecciones');
    assert.strictEqual(env.llamadasGetDocs.length, 0, 'No debe descargar colecciones si la copia es reciente');
    assert.strictEqual(env.sync._oyentes(), 3, 'Debe encender los 3 oyentes en vivo (Insumos, Bodegas, Solicitudes_Insumos)');
  });

  await test('si cambia de usuario o pasaron >= 30 min o se fuerza desde la nube, vuelve a descargar completo', async () => {
    const ahoraMs = Date.parse('2026-12-23T12:00:00.000Z');
    const env = crearEntorno({
      email: 'otro@sar.cl',
      colecciones: { Insumos: [{ id: '1' }], Bodegas: [{ id: 'b1' }] }
    });
    // Copia reciente pero de OTRO usuario
    env.storage.setItem('sar-sync-ult', new Date(ahoraMs - 5 * 60 * 1000).toISOString());
    env.storage.setItem('sar-sync-usr', 'bodega@sar.cl');

    await env.sync.sincronizar({ alAbrir: true, ahora: () => ahoraMs, dormir: async () => {}, pausaPaginaMs: 0 });
    assert.ok(env.llamadasGetDocs.length >= 11, 'Cambio de usuario debe descargar todas las colecciones');
    assert.strictEqual(env.storage.getItem('sar-sync-usr'), 'otro@sar.cl', 'Debe guardar el nuevo usuario');

    // Ahora mismo usuario con copia recién guardada, pero forzar: true (clic en insignia de nube)
    const prevCalls = env.llamadasGetDocs.length;
    await env.sync.sincronizar({ forzar: true, alAbrir: true, ahora: () => ahoraMs + 60000, dormir: async () => {}, pausaPaginaMs: 0 });
    assert.ok(env.llamadasGetDocs.length > prevCalls, 'forzar:true debe descargar aunque la copia sea reciente');

    // Copia vencida (>= 30 min) con alAbrir: true debe volver a descargar
    const prevCalls2 = env.llamadasGetDocs.length;
    env.storage.setItem('sar-sync-ult', new Date(ahoraMs - 31 * 60 * 1000).toISOString());
    await env.sync.sincronizar({ alAbrir: true, ahora: () => ahoraMs, dormir: async () => {}, pausaPaginaMs: 0 });
    assert.ok(env.llamadasGetDocs.length > prevCalls2, 'Copia con >= 30 min debe volver a descargar');
  });

  await test('SAR_Cola sube de inmediato antes de esperar por esqueletos o bajar colecciones', async () => {
    const eventos = [];
    let reloj = 10000;
    const esq = { isConnected: true, hidden: false, style: { display: 'block' }, parentElement: null };
    const env = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: { Insumos: [{ id: '1' }] },
      cola: {
        hayConexion: async () => true,
        procesar: async () => { eventos.push('cola'); },
        pendientes: () => []
      },
      onGetDocs: (col) => { if (eventos[eventos.length - 1] !== 'getDocs:' + col) eventos.push('getDocs:' + col); }
    });
    env.esqueletos.push(esq);
    let esperas = 0;
    await env.sync.sincronizar({
      forzar: true,
      ahora: () => reloj,
      dormir: async (ms) => {
        reloj += ms;
        esperas++;
        if (esperas === 1) { eventos.push('espera'); esq.isConnected = false; }
      },
      pollMs: 250,
      pausaPaginaMs: 0
    });
    assert.strictEqual(eventos[0], 'cola', 'SAR_Cola.procesar debe ejecutarse primero, antes de esperar o bajar');
    assert.strictEqual(eventos[1], 'espera', 'La descarga debe ceder el paso al esqueleto antes del primer getDocs');
    assert.ok(eventos[2] && eventos[2].startsWith('getDocs:'), 'Los getDocs corren después de que termina la espera');
  });

  await test('error a mitad de camino NO guarda marca, no pisa la anterior, borra sar-sync-usr y avisa incompleta', async () => {
    const marcaAnterior = '2026-12-23T11:00:00.000Z';
    const ahoraMs = Date.parse('2026-12-23T12:00:00.000Z');
    const env = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: { Insumos: [{ id: '1' }], Bodegas: [{ id: 'b1' }] },
      onGetDocs: (col) => {
        if (col === 'Actas_Entrega') {
          const err = new Error('unavailable: conexión interrumpida');
          err.code = 'unavailable';
          return { __throw: err };
        }
      }
    });
    env.storage.setItem('sar-sync-ult', marcaAnterior);
    env.storage.setItem('sar-sync-usr', 'bodega@sar.cl');

    await env.sync.sincronizar({ forzar: true, aviso: true, ahora: () => ahoraMs, dormir: async () => {}, pausaPaginaMs: 0 });

    assert.strictEqual(env.storage.getItem('sar-sync-ult'), marcaAnterior, 'No debe pisar la marca anterior si falló a mitad de camino');
    assert.strictEqual(env.storage.getItem('sar-sync-usr'), null, 'Debe borrar sar-sync-usr para forzar descarga completa la próxima vez');
    assert.strictEqual(env.sync._completaHecha(), false, 'completaHecha debe quedar en false si hubo error de red');
    assert.ok(env.toasts.length === 1 && env.toasts[0].titulo.toLowerCase().includes('incompleta'), 'El aviso debe indicar sincronización incompleta y no Sincronizado');
  });

  await test('página con metadata.fromCache en colección o bultos NO guarda marca y borra sar-sync-usr', async () => {
    const marcaAnterior = '2026-12-23T11:10:00.000Z';
    const ahoraMs = Date.parse('2026-12-23T12:00:00.000Z');
    // Caso A: una colección normal viene desde caché local
    const envA = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: { Insumos: [{ id: '1' }], Historial_Movimientos: [{ id: 'h1', date: '2026-12-23' }] },
      fromCacheDe: (col) => col === 'Historial_Movimientos'
    });
    envA.storage.setItem('sar-sync-ult', marcaAnterior);
    envA.storage.setItem('sar-sync-usr', 'bodega@sar.cl');

    await envA.sync.sincronizar({ forzar: true, aviso: true, ahora: () => ahoraMs, dormir: async () => {}, pausaPaginaMs: 0 });
    assert.strictEqual(envA.storage.getItem('sar-sync-ult'), marcaAnterior, 'fromCache en colección no debe actualizar sar-sync-ult');
    assert.strictEqual(envA.storage.getItem('sar-sync-usr'), null, 'fromCache en colección debe borrar sar-sync-usr');
    assert.strictEqual(envA.sync._completaHecha(), false);
    assert.ok(envA.toasts[0] && envA.toasts[0].titulo.toLowerCase().includes('incompleta'));

    // Caso B: consultarTodosBultos recibe una página desde caché local (gancho alRecibirPagina)
    const { B } = cargarBultosConMock(600);
    let pagBultos = 0;
    const envB = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: { Insumos: [{ id: '1' }] },
      bultos: {
        consultarTodosBultos: async (opc) => {
          const docs = await B.consultarTodosBultos({
            ...opc,
            alRecibirPagina: (info) => {
              pagBultos++;
              if (opc.alRecibirPagina) opc.alRecibirPagina({ ...info, fromCache: info.pag === 1 });
            }
          });
          return docs;
        }
      }
    });
    envB.storage.setItem('sar-sync-ult', marcaAnterior);
    envB.storage.setItem('sar-sync-usr', 'bodega@sar.cl');

    await envB.sync.sincronizar({ forzar: true, aviso: true, ahora: () => ahoraMs, dormir: async () => {}, pausaPaginaMs: 0 });
    assert.strictEqual(pagBultos, 2, 'consultarTodosBultos debió invocar alRecibirPagina por cada página');
    assert.strictEqual(envB.storage.getItem('sar-sync-ult'), marcaAnterior, 'fromCache en bultos no debe actualizar sar-sync-ult');
    assert.strictEqual(envB.storage.getItem('sar-sync-usr'), null, 'fromCache en bultos debe borrar sar-sync-usr');
    assert.strictEqual(envB.sync._completaHecha(), false);
  });

  await test('error permission-denied en una colección SÍ deja guardar la marca como completa', async () => {
    const ahoraMs = Date.parse('2026-12-23T12:15:00.000Z');
    const env = crearEntorno({
      email: 'operador@sar.cl',
      rol: 'operador',
      colecciones: { Insumos: [{ id: '1' }], Bodegas: [{ id: 'b1' }] },
      onGetDocs: (col) => {
        if (col === 'Solicitudes_Ajuste') {
          const err = new Error('Missing or insufficient permissions');
          err.code = 'permission-denied';
          return { __throw: err };
        }
      }
    });

    await env.sync.sincronizar({ forzar: true, aviso: true, ahora: () => ahoraMs, dormir: async () => {}, pausaPaginaMs: 0 });

    assert.strictEqual(env.storage.getItem('sar-sync-ult'), new Date(ahoraMs).toISOString(), 'permission-denied no debe invalidar la marca');
    assert.strictEqual(env.storage.getItem('sar-sync-usr'), 'operador@sar.cl');
    assert.strictEqual(env.sync._completaHecha(), true);
    assert.strictEqual(env.toasts[0] && env.toasts[0].titulo, 'Sincronizado');
  });

  await test('copia reciente al abrir reserva folios, carga imágenes cediendo a la pantalla, restaura contadores y dispara sar-avisos', async () => {
    const t0 = Date.parse('2026-12-23T12:00:00.000Z');
    // Paso 1: descarga completa guarda los contadores SAR_SinFoto y SAR_FotosPorConfirmar
    const env1 = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: {
        Catalogo_Productos: [
          { id: 'c1', sinFoto: true, fotoEstado: 'por_confirmar' },
          { id: 'c2', sinFoto: true, fotoEstado: 'ok' },
          { id: 'c3', sinFoto: false, fotoEstado: 'por_confirmar' }
        ]
      },
      catalogoVista: { faltaFoto: (d) => Boolean(d && d.sinFoto) }
    });
    await env1.sync.sincronizar({ forzar: true, ahora: () => t0, dormir: async () => {}, pausaPaginaMs: 0 });
    assert.strictEqual(env1.sandbox.SAR_SinFoto, 2);
    assert.strictEqual(env1.sandbox.SAR_FotosPorConfirmar, 2);
    const ultGuardado = env1.storage.getItem('sar-sync-ult');
    const usrGuardado = env1.storage.getItem('sar-sync-usr');
    const contGuardado = env1.storage.getItem('sar-sync-cont');
    assert.ok(contGuardado, 'Debe persistir los contadores junto a la marca');

    // Paso 2: nueva apertura 10 min después con el mismo usuario (sin bajar catálogo)
    const eventos = [];
    let reloj = t0 + 10 * 60 * 1000;
    const esq = { isConnected: true, hidden: false, style: { display: 'block' }, parentElement: null };
    let imgArgs = null;
    const env2 = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: { Catalogo_Productos: [{ id: 'c1', sinFoto: true }] },
      bultos: { reservarTramo: async () => { eventos.push('reservarTramo'); } },
      imagenes: { cargar: async (forzar) => { imgArgs = forzar; eventos.push('imagenes'); } },
      cola: { hayConexion: async () => true, procesar: async () => { eventos.push('cola'); }, pendientes: () => [] }
    });
    env2.storage.setItem('sar-sync-ult', ultGuardado);
    env2.storage.setItem('sar-sync-usr', usrGuardado);
    env2.storage.setItem('sar-sync-cont', contGuardado);
    env2.esqueletos.push(esq);

    let dormidas = 0;
    await env2.sync.sincronizar({
      alAbrir: true,
      ahora: () => reloj,
      dormir: async (ms) => {
        reloj += ms;
        dormidas++;
        if (dormidas === 1) { eventos.push('cedioPantalla'); esq.isConnected = false; }
      },
      pollMs: 250
    });

    assert.strictEqual(env2.llamadasGetDocs.length, 0, 'No debe volver a bajar el catálogo ni colecciones');
    assert.strictEqual(env2.sandbox.SAR_SinFoto, 2, 'Debe restaurar SAR_SinFoto');
    assert.strictEqual(env2.sandbox.SAR_FotosPorConfirmar, 2, 'Debe restaurar SAR_FotosPorConfirmar');
    assert.strictEqual(env2.sync._completaHecha(), true, 'completaHecha debe quedar en true tras encender vivo');
    assert.strictEqual(env2.sync._oyentes(), 3, 'Debe encender los oyentes en vivo');
    assert.deepStrictEqual(eventos, ['cola', 'cedioPantalla', 'reservarTramo', 'imagenes'], 'La cola va primero; reservarTramo e imágenes ceden a la pantalla');
    assert.strictEqual(imgArgs, undefined, 'SAR_Imagenes.cargar() debe llamarse sin forzar red');
    assert.ok(env2.eventosDisparados.includes('sar-avisos'), 'Debe disparar el evento sar-avisos para la campana');
  });

  await test('tope acumulado de 90 s por sincronización evita que un esqueleto atascado demore media hora', async () => {
    const insumos = [];
    for (let i = 1; i <= 3250; i++) insumos.push({ id: 'i-' + String(i).padStart(4, '0') }); // 7 páginas (6×500 + 250)
    const env = crearEntorno({
      email: 'bodega@sar.cl',
      colecciones: { Insumos: insumos }
    });
    // Esqueleto pegado permanentemente por un error de pantalla
    env.esqueletos.push({ isConnected: true, hidden: false, style: { display: 'block' }, parentElement: null });
    let reloj = 0;
    let pausaPaginasMs = 0;
    let esperaEsqueletoMs = 0;
    await env.sync.sincronizar({
      forzar: true,
      ahora: () => reloj,
      dormir: async (ms) => {
        reloj += ms;
        if (ms === 120) pausaPaginasMs += ms;
        else esperaEsqueletoMs += ms;
      },
      pollMs: 250,
      pausaPaginaMs: 120
    });

    assert.strictEqual(esperaEsqueletoMs, 90000, 'La espera acumulada por esqueleto debe toparse exactamente en 90.000 ms (90 s)');
    assert.ok(pausaPaginasMs >= 6 * 120, 'Las páginas siguientes deben seguir solo con la pausa corta entre páginas');
    assert.strictEqual(env.llamadasGetDocs.filter(x => x.col === 'Insumos').length, 7, 'Debe completar todas las páginas sin abortar');
    assert.strictEqual(env.sync._completaHecha(), true);
  });

  console.log(`\nResultado sync-local.js: ${ok} ok, ${fallas} fallas`);
  process.exit(fallas ? 1 : 0);
})();
