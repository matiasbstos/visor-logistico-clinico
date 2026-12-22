/* ==========================================================================
   CATÁLOGO VIVO (v21.354)
   El catálogo pesa ~17 MB (fotos incluidas) y 12 pantallas lo descargaban completo cada vez que se abrían.
   Aquí se lee UNA vez por sesión y queda al día con un solo onSnapshot: la primera pantalla lo espera, las demás lo tienen al instante.
   window.SAR_CatalogoVivo.leer() → { size, docs, forEach(cb), empty } — igual que lo que devuelve getDocs, para no cambiar a quien lo usa.
   Si no hay onSnapshot (pruebas) o falla, lee con getDocs como antes. Solo lectura: nunca escribe.
   ========================================================================== */
(function (window) {
  'use strict';
  const TOPE = 5000, ESPERA_SERVIDOR = 20000;
  let actual = null, prom = null, cortar = null, dbDe = null;
  const fs = () => window.firebaseFirestore, db = () => window.firebaseDb;
  const consulta = () => { const f = fs(); return f.query(f.collection(db(), 'Catalogo_Productos'), f.limit(TOPE)); };

  function reiniciar() { if (cortar) { try { cortar(); } catch (_) { /* ya cortado */ } } cortar = null; actual = null; prom = null; dbDe = null; }

  function leer() {
    const f = fs(), d = db();
    if (!f || !d) return Promise.reject(new Error('Firestore no está listo.'));
    if (typeof f.onSnapshot !== 'function') return f.getDocs(consulta());
    if (dbDe !== d) reiniciar();
    if (actual) return Promise.resolve(actual);
    if (prom) return prom;
    dbDe = d;
    prom = new Promise((ok, mal) => {
      let listo = false, reloj = null, cache = null;
      const fin = (s) => { actual = s; if (!listo) { listo = true; clearTimeout(reloj); ok(s); } };
      const falla = (e) => { clearTimeout(reloj); reiniciar(); if (!listo) { listo = true; f.getDocs(consulta()).then(ok, () => mal(e)); } };
      /* Lo que sale de la memoria del equipo puede estar incompleto: se espera al servidor; sin internet, o si demora, se usa lo guardado. */
      reloj = setTimeout(() => { if (!listo && cache) fin(cache); }, ESPERA_SERVIDOR);
      try {
        cortar = f.onSnapshot(consulta(), { includeMetadataChanges: true }, (s) => {
          const deCache = !!(s.metadata && s.metadata.fromCache);
          if (!deCache || actual) { fin(s); return; }
          cache = s;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) fin(s);
        }, falla);
      } catch (e) { falla(e); }
    });
    return prom;
  }

  const api = { leer, reiniciar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  window.SAR_CatalogoVivo = api;
})(typeof window !== 'undefined' ? window : globalThis);
