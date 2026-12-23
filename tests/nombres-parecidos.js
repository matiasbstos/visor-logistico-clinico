/* node tests/nombres-parecidos.js — el mismo producto con nombres distintos y los quiebres que no lo son (v21.377). Nombres con la forma de los reales; cantidades inventadas. */
'use strict';
const assert = require('assert'); globalThis.window = globalThis;
const N = require('../nombres-parecidos.js'), A = require('../inicio-alertas.js'); let ok = 0, mal = 0; const p = async (n, f) => { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { mal++; console.log('FALLA ' + n + '\n     ' + e.message); } };
const niv = (a, b) => (N.comparar(a, b) || {}).nivel || null, hoy = new Date(2026, 11, 21), DIA = 86400000;
const mov = (nombre, consumo, x) => ({ clave: nombre.toLowerCase(), consumo, t: +hoy - 5 * DIA, destino: 'CESFAM Elgueta', sinRespaldo: 0, ...x }), fic = (name, quantity, x) => ({ name, quantity, location: 'Bodega Central', criticalLimit: 50, category: 'Insumo Médico', ...x });
(async () => {
    await p('solo cambia cómo está escrito: RM, tildes, mayúsculas, CC por ML, x10, registro sanitario, una letra', () => {
        [['GUANTES DE LIMPIEZA IMPEKE AFELPADO TALLA L PAR', 'Guantes de limpieza Impeke afelpado talla L par RM'], ['PAPEL HIGIENICO ELITE HOJA SIMPLE 4 ROLLOS 500 M', 'PAPEL HIGÉNICO ELITE PROFESSIONAL HOJA SIMPLE 4 ROLLOS 500 METROS'], ['INSECTICIDA KILLER AEROSOL TODO INSECTO 560 CC P-764/21', 'INSECTICIDA KILLER AEROSOL TODO INSECTO 560 ML P- 764/21'], ['BOLSA DE BASURA IMPEKE 50X70 30 L PAQUETE X 10 UNIDADES', 'BOLSA DE BASURA IMPEKE 50 X 70 30 L PAQUETE X10 UNIDADES'], ['TOALLA DE PAPEL ELITE INTERFOLIADA DOBLE HOJA 200 1 PAQUETE', 'TOALLA DE PAPEL ELITE INTERFOLIADA DOBLE HOJA 200 HOJAS']].forEach(([a, b]) => assert.strictEqual(niv(a, b), 'mismo', a));
    });
    await p('un número o una talla distinta es otro producto, aunque el resto sea igual', () => {
        [['GASA ESTERIL 5 X 5 CM', 'GASA ESTERIL 10 X 10 CM'], ['JERINGA 3 ML LUER LOCK', 'JERINGA 5 ML LUER LOCK'], ['CLORURO DE SODIO 0,9% 500 ML', 'CLORURO DE SODIO 3% 500 ML'], ['CATETER VENOSO 18G', 'CATETER VENOSO 20G'], ['GUANTE NITRILO TALLA M', 'GUANTE NITRILO TALLA S'], ['BAJADA DE SUERO 180 CM', 'BAJADA DE SUERO 150 CM']].forEach(([a, b]) => assert.strictEqual(niv(a, b), null, a));
    });
    await p('otra marca, otro envase o un detalle clínico no es el mismo: solo alternativa', () => {
        [['LLAVE DE TRES PASOS VENOTEK 3 TAPAS', 'LLAVE DE TRES PASOS CRANBERRY 3 TAPAS'], ['GASA NO TEJIDA ESTÉRIL 10X10', 'GASA NO TEJIDA 10X10'], ['GUANTE NITRILO TALLA M CAJA 100 UNIDADES', 'GUANTE NITRILO TALLA M CAJA 50 UNIDADES'], ['MASCARILLA NIVEL 3 ADULTO', 'MASCARILLA NIVEL 3 PEDIATRICO']].forEach(([a, b]) => assert.strictEqual(niv(a, b), 'otra', a)); assert.strictEqual(niv('ALGODÓN CRANBERRY TÓRULA 1 GR BOLSA 100 UNIDADES', 'TORULAS DE ALGODON 1 G'), 'probable');
    });
    const datos = () => [[fic('GUANTE LIMPIEZA IMPEKE TALLA L', 0), fic('GUANTE LIMPIEZA IMPEKE TALLA L RM', 40), fic('MONITOR', 0), fic('LAVALOZA RARA', 0), fic('GASA CRANBERRY 10X10', 0)], [mov('GUANTE LIMPIEZA IMPEKE TALLA L', 20, { sinRespaldo: 20 }), mov('MONITOR', 2), mov('LAVALOZA RARA', 6, { sinRespaldo: 6 }), mov('GASA CRANBERRY 10X10', 6000, { destino: 'BODEGA CENTRAL CORPO' })]];
    await p('separa lo que falta, lo que está con otro nombre, lo que salió sin ingreso y lo que se entregó a otros', () => {
        const [i, m] = datos(), r = A.calcular(i, m, hoy); assert.deepStrictEqual(r.sinStock.map(x => x.nombre), ['MONITOR']); assert.deepStrictEqual(r.aclarar.nombre.map(x => [x.nombre, x.opciones[0].nombre, x.opciones[0].disp]), [['GUANTE LIMPIEZA IMPEKE TALLA L', 'GUANTE LIMPIEZA IMPEKE TALLA L RM', 40]]); assert.deepStrictEqual(r.aclarar.sinIngreso.map(x => x.nombre), ['LAVALOZA RARA']); assert.deepStrictEqual(r.aclarar.centros.map(x => [x.nombre, x.consumo]), [['GASA CRANBERRY 10X10', 6000]]);
    });
    await p('«Es el mismo» suma el stock y quita la alarma; «No es» no vuelve a preguntar', () => {
        const [i, m] = datos(), rel = (relacion) => [{ a: 'GUANTE LIMPIEZA IMPEKE TALLA L', b: 'guante limpieza impeke talla l rm', relacion }]; const s = A.calcular(i, m, hoy, rel('MISMO')); assert.strictEqual(s.aclarar.nombre.length, 0); assert.ok(![...s.sinStock, ...s.aclarar.sinIngreso].some(x => /GUANTE/.test(x.nombre)));
        const d = A.calcular(i, m, hoy, rel('DISTINTO')); assert.strictEqual(d.aclarar.nombre.length, 0); assert.ok(d.aclarar.sinIngreso.some(x => /GUANTE/.test(x.nombre))); assert.strictEqual(A.calcular(i, m, hoy, rel('')).aclarar.nombre.length, 1);
    });
    await p('un envío a la Corporación no apura la reposición', () => { const r = A.calcular([fic('TORULA', 100)], [mov('TORULA', 5000, { destino: 'BODEGA CENTRAL CORPO' })], hoy); assert.strictEqual(r.pronto.length, 0); });
    await p('4.417: lo entregado a otros centros no es un quiebre ni apura la compra; lo que usa el SAR sí', () => {
        const r = A.calcular([fic('MOUSE', 0), fic('AMBU', 0, { criticalLimit: 3 }), fic('GUANTE', 0), fic('TORULA', 100)], [mov('MOUSE', 5, { para: 'CENTRO', destino: 'CENTRO:CESFAM Boris' }), mov('AMBU', 2, { para: 'CENTRO' }), mov('GUANTE', 9, { para: 'CENTRO' }), mov('GUANTE', 4, { para: 'SAR', destino: '' }), mov('TORULA', 900, { para: 'CENTRO' })], hoy);
        assert.deepStrictEqual(r.aclarar.centros.map(x => [x.nombre, x.destinos]), [['MOUSE', ['CESFAM Boris']]]); assert.deepStrictEqual(r.sinStock.map(x => [x.nombre, x.uso]).sort(), [['AMBU', 0], ['GUANTE', 4]]); assert.strictEqual(r.pronto.length, 0); assert.ok(N.esCorpo('CENTRO:BODEGA CENTRAL CORPO'));
    });
    await p('guardar: un solo registro por pareja, en cualquier orden, con historial', async () => {
        const m = new Map(); window.firebaseDb = {}; window.firebaseFirestore = { collection: (_, c) => c, doc: (c, id) => id, serverTimestamp: () => 't', runTransaction: async (_, f) => f({ get: async (r) => ({ exists: () => m.has(r), data: () => m.get(r) }), set: (r, d) => m.set(r, d) }) };
        const a = await N.decidir('GASA A', 'GASA B', 'MISMO'), b = await N.decidir('gasa b', 'Gasa A', ''); assert.strictEqual(a, b); assert.strictEqual(m.size, 1); assert.deepStrictEqual(m.get(a).historial.map(h => h.relacion), ['MISMO', 'DESHECHO']); await assert.rejects(N.decidir('GASA', 'gasa', 'MISMO')); await assert.rejects(N.decidir('GASA', 'X', 'OTRA'));
    });
    console.log(`\n${ok} ok, ${mal} con falla`); process.exit(mal ? 1 : 0);
})();
