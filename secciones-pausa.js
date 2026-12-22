/* ==========================================================================
   SECCIONES EN PAUSA (v21.355)
   Secciones sin uso (0 registros reales al 21-12-2026) que se sacaron del menú para que no estorben. NO se borraron: el elemento del menú lleva
   data-pausa="motivo" en index.html (el CSS lo oculta) y aquí, en Configuración, el administrador las puede abrir igual.
   Para devolver una al menú: quitar data-pausa en index.html.
   ========================================================================== */
(function (window, document) {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lista = () => [...document.querySelectorAll('.sidebar .menu-item[data-pausa]')];
  function panel() {
    const v = document.getElementById('view-configuracion'), l = lista(); if (!v || !l.length) return;
    let s = document.getElementById('pausa-panel'); if (!s) { s = document.createElement('div'); s.id = 'pausa-panel'; s.className = 'bk-panel'; (v.querySelector('.dashboard-container') || v).appendChild(s); }
    s.innerHTML = `<h3>Secciones en pausa</h3><p class="act-hint">No tienen registros y se sacaron del menú para que sea más corto. No se borró nada: puedes abrirlas desde aquí.</p>${l.map((m, i) => `<div class="bk-fila"><div><b>${esc((m.querySelector('.menu-label') || m).textContent.trim())}</b><small>${esc(m.dataset.pausa)}</small></div><button type="button" class="btn btn-outline btn-sm" data-pausa-i="${Number(i)}">Abrir</button></div>`).join('')}${window.SAR_Anonimizar && String(document.body.dataset.userRole || '').toLowerCase() === 'superadmin' ? '<div class="bk-fila"><div><b>Limpiar datos antiguos de pacientes</b><small>Quita del historial y de las bandejas lo que guardaban las primeras versiones. Pide un respaldo antes.</small></div><button type="button" class="btn btn-outline btn-sm" data-pausa-anon>Abrir</button></div>' : ''}`;
  }
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null; if (!t) return;
    if (t.closest('[data-pausa-anon]')) { window.SAR_Anonimizar.abrir(); return; }
    const b = t.closest('[data-pausa-i]'); if (b) { const m = lista()[Number(b.dataset.pausaI)]; if (m) m.click(); return; }
    if (t.closest('.menu-item[data-target="view-configuracion"]')) setTimeout(panel, 350);
  });
  window.addEventListener('load', () => { if (/view-configuracion/.test(location.hash)) setTimeout(panel, 2500); });
})(window, document);
