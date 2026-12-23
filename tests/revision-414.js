/* node tests/revision-414.js — verificación de los 4 puntos del PR #414 (v21.376): oxigeno-precintos, oxigeno-conforme/facturacion, correo-html y login-animado/script. Datos inventados. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

globalThis.window = globalThis;
globalThis.document = { body: { dataset: {} }, addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };

const P = require('../oxigeno-precintos.js');
const RC = require('../recepcion-conforme.js');
const OC = require('../oxigeno-conforme.js');
const CH = require('../correo-html.js');
window.SAR_RecepcionConforme = RC;
window.SAR_OxiConforme = OC;

let ok = 0, mal = 0;
const p = async (n, f) => { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };

const anio = new Date().getFullYear();
const PO = (n) => `PO-${anio}-${String(n).padStart(4, '0')}`;
const eq = (serie, x) => ({ id: serie.toLowerCase(), serie, gas: 'Oxígeno medicinal', capacidad: '6 m³', proveedor: 'Gases Demo', ultimaRecarga: '2026-12-01', ...x });
const et = (n, serie, x) => ({ tipo: 'precinto-oxigeno', folio: PO(n), serie, creadoPor: 'antes@demo.cl', ...x });

function basePrecintos(equipos, etiquetas, ultimo, opts) {
    const o = opts || {};
    const m = new Map();
    let evN = 0, txLlamadas = 0;
    equipos.forEach(e => { const { id, ...r } = e; m.set('Equipos_Oxigeno/' + id, r); });
    etiquetas.forEach(x => m.set('Contadores/pin-' + x.folio, x));
    if (ultimo != null) m.set('Contadores/precinto-oxi-' + anio, { ultimo });
    const snap = (r) => ({ exists: () => m.has(r), data: () => ({ ...m.get(r) }) });
    window.firebaseDb = {};
    window.firebaseFirestore = {
        collection: (_, ...r) => r.join('/'),
        doc: (c, id) => c + '/' + (id || 'ev' + ++evN),
        serverTimestamp: () => 'ahora',
        query: (c, w) => [c, w],
        where: (k, _, v) => [k, v],
        getDocs: async ([c, [k, v]]) => {
            const l = [...m.entries()].filter(([r, d]) => r.startsWith(c + '/') && d[k] === v);
            return { forEach: (f) => l.forEach(([, d]) => f({ data: () => ({ ...d }) })) };
        },
        runTransaction: async (_, fn) => {
            const intentos = o.reintentar ? 2 : 1;
            let res;
            for (let t = 0; t < intentos; t++) {
                txLlamadas++;
                const w = [];
                res = await fn({
                    get: async (x) => { assert.ok(!w.length, 'lee después de escribir'); return snap(x); },
                    set: (x, d, mo) => w.push([x, d, mo])
                });
                if (t === 0 && o.reintentar) {
                    if (typeof o.entreIntentos === 'function') o.entreIntentos(m);
                    continue; // descarta w del primer intento como hace Firestore en contención
                }
                w.forEach(([x, d, mo]) => m.set(x, mo && mo.merge ? { ...(m.get(x) || {}), ...d } : { ...d }));
            }
            return res;
        }
    };
    P.olvidar();
    return {
        m,
        pin: (k) => m.get('Contadores/pin-' + PO(k)),
        eq: (id) => m.get('Equipos_Oxigeno/' + id),
        evs: () => [...m.entries()].filter(([k]) => /Eventos/.test(k)).map(([, v]) => v),
        ult: () => (m.get('Contadores/precinto-oxi-' + anio) || {}).ultimo,
        txLlamadas: () => txLlamadas
    };
}

(async () => {
    // ==================== PUNTO 1: oxigeno-precintos.js ====================
    await p('1a. preparar nunca reutiliza un folio anulado ni pisa uno existente aunque el contador quede atrás', async () => {
        const e1 = eq('BX100'), e2 = eq('BX200');
        // Contador desfasado en 1, pero PO(2) ya existe ANULADO y PO(3) existe VIGENTE en otro cilindro
        const B = basePrecintos([e1, e2], [
            et(2, 'BX999', { anulado: true, estado: 'ANULADO', motivoAnulacion: 'Se rompió' }),
            et(3, 'BX200', { equipoId: 'bx200', estado: 'VIGENTE' })
        ], 1);
        const r = await P.preparar([e1]);
        assert.strictEqual(r[0].folio, PO(4), 'debió saltar PO(2) anulado y PO(3) vigente');
        assert.strictEqual(B.pin(2).anulado, true, 'PO(2) anulado no debió resucitarse');
        assert.strictEqual(B.pin(3).equipoId, 'bx200', 'PO(3) de BX200 no debió pisarse');
        assert.strictEqual(B.ult(), 4);
    });

    await p('1b. preparar con el mismo cilindro repetido en la entrada ([e1, e1]) crea 1 solo folio', async () => {
        const e1 = eq('BX100'), B = basePrecintos([e1], [], 0);
        const r = await P.preparar([e1, e1]);
        assert.strictEqual(r.length, 2);
        assert.strictEqual(r[0].folio, PO(1));
        assert.strictEqual(r[1].folio, PO(1));
        assert.strictEqual(B.ult(), 1);
        assert.strictEqual(B.evs().length, 1);
    });

    await p('1c. anular etiqueta antigua sin equipoId cuando la serie del balón fue editada limpia precintoFolio vía precintoFolio', async () => {
        const e1 = eq('BX-EDITADA', { id: 'bx100', precintoFolio: PO(5) });
        const B = basePrecintos([e1], [et(5, 'BX-VIEJA')], 5); // sin equipoId y con serie anterior
        await P.anular([PO(5)], { motivo: 'Serie corregida', equipos: [e1] });
        assert.strictEqual(B.pin(5).anulado, true);
        assert.strictEqual(B.eq('bx100').precintoFolio, '');
        assert.strictEqual(B.evs().length, 1);
        assert.strictEqual(B.evs()[0].tipo, 'PRECINTO_ANULADO');
    });

    await p('1d. carrera en preparar({ nueva: true, motivo: "" }) si otro equipo creó una etiqueta antes de la tx exige motivo', async () => {
        const e1 = eq('BX100');
        const B = basePrecintos([e1], [], 0, {
            reintentar: true,
            entreIntentos: (m) => {
                m.set('Contadores/pin-' + PO(1), { ...et(1, 'BX100'), equipoId: 'bx100', estado: 'VIGENTE' });
                m.set('Equipos_Oxigeno/bx100', { ...m.get('Equipos_Oxigeno/bx100'), precintoFolio: PO(1) });
                m.set('Contadores/precinto-oxi-' + anio, { ultimo: 1 });
            }
        });
        await assert.rejects(P.preparar([e1], { nueva: true, motivo: '' }), /motivo/);
        assert.strictEqual(B.pin(1).anulado, undefined, 'no debió anular PO(1) sin motivo');
    });

    await p('1e. reintento de transacción en anular, preparar y anotarImpresion no duplica eventos ni impresiones', async () => {
        const e1 = eq('BX100');
        const B = basePrecintos([e1], [], 0, { reintentar: true });
        const r = await P.preparar([e1]);
        assert.strictEqual(r[0].folio, PO(1));
        assert.strictEqual(B.txLlamadas(), 2);
        assert.strictEqual(B.evs().length, 1);
        await P.anotarImpresion([PO(1)], true);
        assert.strictEqual(B.pin(1).impresiones, 1);
        assert.strictEqual(B.pin(1).porImprimir, false);
        await P.anular([PO(1)], { motivo: 'Prueba retry', equipos: [e1] });
        assert.strictEqual(B.pin(1).anulado, true);
        assert.strictEqual(B.evs().length, 2);
    });

    await p('1f. anotarImpresion ignora documentos ajenos en Contadores/pin-* (tipo !== precinto-oxigeno)', async () => {
        const B = basePrecintos([], [], 0);
        B.m.set('Contadores/pin-AJENO', { tipo: 'otro', valor: 42 });
        await P.anotarImpresion(['AJENO'], true);
        assert.deepStrictEqual(B.m.get('Contadores/pin-AJENO'), { tipo: 'otro', valor: 42 });
    });

    // ==================== PUNTO 2: oxigeno-conforme.js + oxigeno-facturacion.js ====================
    await p('2a. acta con envases donde solo llegaron VACIOs no copia ítems de la guía (devuelve detalle vacío)', () => {
        const soloVacios = {
            id: 'd2', numeroOC: '1298355-684-AG26', folio: '900',
            items: [{ descripcion: 'OXIGENO 1M3', cantidad: 5 }],
            envases: { llegan: [{ serie: 'V1', estado: 'VACIO', capacidad: '1 m³' }], seVan: [] }
        };
        assert.strictEqual(OC.tieneEnvases(soloVacios), true);
        assert.deepStrictEqual(OC.llenos(soloVacios), []);
        assert.deepStrictEqual(OC.detalle(OC.llenos(soloVacios)), []);
        const srcFact = fs.readFileSync(path.join(__dirname, '..', 'oxigeno-facturacion.js'), 'utf8');
        assert.ok(/OC\.tieneEnvases\(factura\)[\s\S]{0,60}OC\.detalle\(OC\.llenos\(factura\)\)/.test(srcFact), 'construirBloquesRC debe usar tieneEnvases');
    });

    await p('2b. si falla el correo con excepción, guarda los archivos, anota estado error y permite reenviar sin pérdida', async () => {
        const arch = [];
        let ultimoCorreo = null, llamadasCorreo = 0;
        window.SAR_SeguimientoOC = {
            cargarConfig: async () => {},
            enviarCorreo: async () => {
                llamadasCorreo++;
                if (llamadasCorreo === 1) throw new Error('Sin red al enviar');
                return { estado: 'enviado', destinatarios: ['a@cormumel.cl'], cc: [] };
            },
            guardarArchivo: async (id, a) => { arch.push([id, a.nombre, a.categoria]); },
            eliminarArchivosCategoria: async () => {}
        };
        window.firebaseDb = {};
        window.firebaseFirestore = {
            doc: (_, id) => id,
            collection: () => 'c',
            updateDoc: async (_, d) => { ultimoCorreo = d['recepcionConforme.correo']; }
        };
        const fac = { id: 'f-err', numeroOC: '1298355-684-AG26', folio: '882', recepcionConforme: { emitida: true, tipoDocumento: 'GUIA_DESPACHO', numeroDoc: '882' } };
        const datos = { to: ['a@cormumel.cl'], cc: [], firma: 'F', archivo: { nombre: 'guia.pdf', mime: 'application/pdf', bytes: new Uint8Array([1, 2]), nuevo: true } };
        const r1 = await OC.enviar(fac, { razonSocial: 'PROV' }, new Uint8Array([3, 4]), datos);
        assert.strictEqual(r1.estado, 'error');
        assert.strictEqual(ultimoCorreo.estado, 'error');
        assert.strictEqual(arch.length, 2, 'debió respaldar acta y guía antes del fallo');
        assert.strictEqual(OC.estadoCorreo({ emitida: true, correo: r1 }).ok, false);
        // Reenvío posterior funciona
        const r2 = await OC.enviar(fac, { razonSocial: 'PROV' }, new Uint8Array([3, 4]), { ...datos, archivo: { ...datos.archivo, nuevo: false } });
        assert.strictEqual(r2.estado, 'enviado');
        assert.strictEqual(ultimoCorreo.estado, 'enviado');
    });

    await p('2c. doble clic concurrente en enviar() nunca manda el correo dos veces', async () => {
        let envios = 0, liberar, enEnvio = new Promise(r => { liberar = r; });
        let resolverCorreo;
        window.SAR_SeguimientoOC = {
            cargarConfig: async () => {},
            enviarCorreo: () => { envios++; liberar(); return new Promise(res => { resolverCorreo = () => res({ estado: 'enviado', destinatarios: ['a@cormumel.cl'], cc: [] }); }); },
            guardarArchivo: async () => {},
            eliminarArchivosCategoria: async () => {}
        };
        window.firebaseDb = {};
        window.firebaseFirestore = { doc: (_, id) => id, collection: () => 'c', updateDoc: async () => {} };
        const fac = { id: 'f-dbl', numeroOC: '1298355-684-AG26', folio: '883', recepcionConforme: { emitida: true, tipoDocumento: 'FACTURA', numeroDoc: '883' } };
        const datos = { to: ['a@cormumel.cl'], cc: [], firma: 'F', archivo: { nombre: 'f.pdf', mime: 'application/pdf', bytes: new Uint8Array([1]) } };
        const p1 = OC.enviar(fac, { razonSocial: 'PROV' }, new Uint8Array([2]), datos);
        await assert.rejects(OC.enviar(fac, { razonSocial: 'PROV' }, new Uint8Array([2]), datos), /Ya se está enviando/);
        await enEnvio;
        resolverCorreo();
        const r1 = await p1;
        assert.strictEqual(r1.estado, 'enviado');
        assert.strictEqual(envios, 1);
    });

    // ==================== PUNTO 3: correo-html.js ====================
    await p('3a. correo-html escapa todo HTML/XSS y bloquea enlaces javascript: y barras NaN', () => {
        const html = CH.armar({
            titulo: '<img src=x onerror=alert(1)> Incidencia',
            sujeto: 'OC <script>x</script>',
            texto: 'Encabezado <b>malo</b>\n- Insumo <svg onload=1>: 10 un. · lote <i>1</i>\nINCIDENCIAS:\n- Falta <script>y</script>\nObs.: <u>ojo</u>',
            autor: '<a href=x>Eva</a>',
            enlace: { texto: '<b>Ver</b>', url: 'javascript:alert(1)' },
            orden: {
                numeroOC: '1298355-1-AG26',
                proveedor: 'Prov <script>z</script>',
                plazo: 'Plazo <em>hoy</em>',
                centros: [{ centro: 'SAR <img src=x>', recibido: 'no-num', pedido: 10, pendiente: 10 }]
            }
        });
        assert.ok(!/<script|<svg|<img[^>]*onerror=|href="javascript:/i.test(html), 'quedó payload XSS sin escapar');
        assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;') && html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'debió escapar las etiquetas');
        assert.ok(!/width="NaN%"/.test(html), 'barra produjo width="NaN%"');
        assert.ok(html.includes('href="https://sarinventario.web.app"'), 'url insegura debió volver a SITIO');
    });

    await p('3b. correo-html incluye compatibilidad Outlook (condicionales MSO 560px, Arial fallback, bgcolor y padding en td)', () => {
        const html = CH.armar({
            titulo: 'Recepción de insumos',
            sujeto: 'OC 1298355-901-AG26',
            texto: 'Llegaron 10 cajas.\n- Suero 500 ml: 10 un.',
            orden: { centros: [{ centro: 'SAR', recibido: 5, pedido: 10, pendiente: 5 }] }
        });
        assert.ok(html.includes('<!--[if mso]><style>table,td,div,a,span{font-family:Arial,Helvetica,sans-serif !important;}</style><![endif]-->'));
        assert.ok(html.includes('<!--[if mso]><table role="presentation" width="560"'));
        assert.ok(/bgcolor="#1A3668"[^>]*padding:14px 20px/.test(html), 'botón CTA debe tener bgcolor y padding en el <td> para Outlook');
        assert.ok(/height="6" bgcolor="#8CC63F"/.test(html), 'barra debe tener height="6" y bgcolor para Outlook');
    });

    // ==================== PUNTO 4: login-animado.js y script.js ====================
    await p('4a. login-animado: entrar, clave mala, recuperar, cerrar sesión y volver a entrar nunca dejan el login invisible', async () => {
        const makeEl = (id, cls) => {
            const set = new Set((cls || '').split(' ').filter(Boolean));
            const listeners = {};
            return {
                id, value: '', textContent: '', hidden: false, inert: false, dataset: {},
                style: { display: 'flex' },
                classList: {
                    add: (...a) => a.forEach(x => set.add(x)),
                    remove: (...a) => a.forEach(x => set.delete(x)),
                    contains: (x) => set.has(x)
                },
                setAttribute: () => {},
                focus: () => {},
                click: () => { (listeners.click || []).forEach(fn => fn({ preventDefault() {} })); },
                addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
                get offsetWidth() { return 100; }
            };
        };
        const els = {
            'login-view': makeEl('login-view', 'login-overlay lg-espera'),
            'lg-shell': makeEl('lg-shell'),
            'lg-ingreso': makeEl('lg-ingreso'),
            'lg-recuperar': makeEl('lg-recuperar'),
            'lg-ir-recuperar': makeEl('lg-ir-recuperar'),
            'lg-ir-recuperar-m': makeEl('lg-ir-recuperar-m'),
            'lg-ir-ingreso': makeEl('lg-ir-ingreso'),
            'lg-ir-ingreso-m': makeEl('lg-ir-ingreso-m'),
            'form-recuperar': makeEl('form-recuperar'),
            'form-login': makeEl('form-login'),
            'forgot-pwd-link': makeEl('forgot-pwd-link'),
            'login-email': makeEl('login-email'),
            'login-pwd': makeEl('login-pwd'),
            'reset-email': makeEl('reset-email'),
            'lg-error': makeEl('lg-error'),
            'lg-error-rec': makeEl('lg-error-rec')
        };
        els['lg-shell'].dataset.modo = 'ingreso';
        const prevDoc = globalThis.document;
        globalThis.document = { getElementById: (id) => els[id] || null, addEventListener() {} };
        delete require.cache[require.resolve('../login-animado.js')];
        require('../login-animado.js');
        const L = window.SAR_Login;
        const lv = els['login-view'];

        // 1) Sin sesión inicial: pedir() hace visible el login sin lg-espera
        L.pedir();
        assert.strictEqual(lv.style.display, 'flex');
        assert.strictEqual(lv.classList.contains('lg-espera'), false);
        assert.strictEqual(lv.classList.contains('lg-ok'), false);

        // 2) Clave mala: muestra error visible y quita lg-cargando
        els['login-pwd'].value = 'mala123';
        L.error('Correo o contraseña incorrectos.');
        assert.strictEqual(els['lg-error'].hidden, false);
        assert.strictEqual(els['lg-error'].textContent, 'Correo o contraseña incorrectos.');
        assert.strictEqual(lv.style.display, 'flex');
        assert.strictEqual(lv.classList.contains('lg-espera'), false);

        // 3) Entrar y cerrar sesión rápido (<240 ms): el timer de entrar() NO debe ocultar el login tras pedir()
        L.entrar();
        assert.strictEqual(lv.classList.contains('lg-ok'), true);
        L.pedir();
        await new Promise(r => setTimeout(r, 280));
        assert.strictEqual(lv.style.display, 'flex', 'timer viejo de entrar() ocultó el login tras cerrar sesión');
        assert.strictEqual(lv.classList.contains('lg-ok'), false);
        assert.strictEqual(els['login-pwd'].value, '', 'debió limpiar la contraseña al volver al login');

        // 4) Si había quedado en recuperar y cierra sesión, pedir() devuelve el modo a ingreso (ing.inert = false)
        els['lg-ir-recuperar'].click();
        assert.strictEqual(els['lg-shell'].dataset.modo, 'recuperar');
        assert.strictEqual(els['lg-ingreso'].inert, true);
        L.pedir();
        assert.strictEqual(els['lg-shell'].dataset.modo, 'ingreso');
        assert.strictEqual(els['lg-ingreso'].inert, false);

        // 5) Entrada con sesión guardada (lg-espera) y posterior cierre: vuelve visible sin lg-espera
        lv.classList.add('lg-espera');
        lv.style.display = 'flex';
        L.entrar();
        assert.strictEqual(lv.style.display, 'none');
        assert.strictEqual(lv.classList.contains('lg-espera'), false);
        L.pedir();
        assert.strictEqual(lv.style.display, 'flex');
        assert.strictEqual(lv.classList.contains('lg-espera'), false);

        globalThis.document = prevDoc;
    });

    await p('4b. script.js: fallback sin SAR_Login quita lg-ok/lg-espera y recupera maneja sin internet y correo vacío', () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
        assert.ok(/lv\.classList\.remove\('lg-ok', 'lg-espera'\);\s*lv\.style\.display = 'flex'/.test(src), 'fallback de onAuthStateChanged(null) debe quitar lg-ok y lg-espera');
        assert.ok(/error\.code === 'auth\/network-request-failed' \|\| navigator\.onLine === false/.test(src), 'login y recuperación deben detectar navigator.onLine === false');
        assert.ok(/if \(!email\) \{\s*if \(window\.SAR_Login\) window\.SAR_Login\.error/.test(src), 'correo vacío en recuperación debe apagar lg-cargando con SAR_Login.error');
    });

    console.log(`\n${ok} ok, ${mal} con falla`);
    process.exit(mal ? 1 : 0);
})();
