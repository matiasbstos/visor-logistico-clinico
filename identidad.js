/* ==========================================================================
   IDENTIDAD «ETIQUETA DE BODEGA» — utilidades de texto (v21.356)
   Solo cambian cómo se MUESTRA un dato; nunca se guarda ni se busca con el texto que sale de aquí.
   window.SAR_Id = { nombre(txt), fechaCorta(fecha), alcance(dias) }   (puras)
   ========================================================================== */
(function (window) {
  'use strict';
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const UNIDADES = new Set(['ML', 'MG', 'CM', 'MM', 'KG', 'GR', 'CC', 'MCG', 'LT', 'MT', 'UN']);   /* «G» no: 21 G es el calibre de una aguja */
  const SIGLAS = new Set(['UI', 'IV', 'IM', 'SC', 'EV', 'SF', 'SG', 'SAR', 'CAM', 'ECG', 'EKG', 'DEA', 'EPP', 'UV', 'LED', 'USB', 'AA', 'AAA', 'II', 'III', 'XL', 'XXL', 'XS', 'OC', 'KCL', 'NACL']);
  /** «JERINGA 5 ML C/AGUJA 21G» → «Jeringa 5 ml c/aguja 21G». Solo toca los nombres escritos enteros en mayúscula. */
  function nombre(txt) {
    const s = String(txt == null ? '' : txt).replace(/\s+/g, ' ').trim();
    if (!s || s !== s.toUpperCase() || !/[A-ZÁÉÍÓÚÑ]{3}/.test(s)) return s;
    let previo = '';
    const out = s.split(' ').map((p) => {
      const nucleo = p.replace(/^[^0-9A-ZÁÉÍÓÚÑ]+|[^0-9A-ZÁÉÍÓÚÑ]+$/g, ''), antes = previo; previo = nucleo;
      if (/\d/.test(p)) return p.replace(/(\d)(ML|MG|CM|MM|KG|GR|CC|MCG|LT|MT|UN)(?![A-Z])/g, (m, d, u) => d + u.toLowerCase()).replace(/(\d)X(?=\d)/g, '$1x');
      if (nucleo.length <= 1) return nucleo === 'X' || nucleo === 'Y' ? p.toLowerCase() : p;                       /* tallas S, M, L; calibre G */
      if (UNIDADES.has(nucleo)) return /\d$/.test(antes) ? p.toLowerCase() : p;
      if (SIGLAS.has(nucleo) || (nucleo.length <= 4 && !/[AEIOUÁÉÍÓÚ]/.test(nucleo))) return p;                     /* PVC, SNG, KCL */
      return p.toLowerCase();
    }).join(' ');
    return out.replace(/^([^0-9a-záéíóúñA-ZÁÉÍÓÚÑ]*)([a-záéíóúñ])/, (m, a, b) => a + b.toUpperCase());
  }
  /** «2027-02-28» → «28 feb 2027». Si no es una fecha, devuelve lo mismo que recibió. */
  function fechaCorta(v) {
    const m = String(v == null ? '' : v).match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/); if (!m) return String(v == null ? '' : v);
    const mes = MESES[Number(m[2]) - 1]; if (!mes) return String(v);
    return `${m[3] ? Number(m[3]) + ' ' : ''}${mes} ${m[1]}`;
  }
  /** Días de stock en palabras: 12 → «12 días»; 95 → «3 meses»; 800 → «más de 2 años». */
  function alcance(dias) {
    if (dias == null || dias === '') return '';   /* desconocido no es «0 días» */
    const d = Math.floor(Number(dias)); if (!Number.isFinite(d) || d < 0) return '';
    if (d < 60) return `${d} día${d === 1 ? '' : 's'}`;
    if (d < 730) return `${Math.round(d / 30)} meses`;
    return 'más de 2 años';
  }
  const api = { nombre, fechaCorta, alcance };
  window.SAR_Id = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
