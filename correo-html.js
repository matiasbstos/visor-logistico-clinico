/* ==========================================================================
   CORREO CON IDENTIDAD VISUAL (v21.37)
   Un solo diseño para todos los avisos que manda el Visor (recepciones, solicitudes, actas, ajustes, traspasos, vencimientos).
   Desde v21.376 es el mismo del resumen diario de correos (bitacora-oc.js, armarResumen_): si cambia uno, cambia el otro.
   HTML con tablas y estilos en línea, que es lo que soportan Gmail y Outlook. El logo va por la URL pública del sitio.
   ========================================================================== */
(function (window) {
    'use strict';
    const SITIO = 'https://sarinventario.web.app';
    const C = { rojo: '#CC1B23', amarillo: '#F3D015', verde: '#8CC63F' };
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /** Puro: separa el texto de una recepción/aviso en partes. */
    function parsear(texto) {
        const lineas = String(texto || '').split('\n').map(l => l.replace(/\s+$/, ''));
        const out = { encabezado: '', items: [], incidencias: [], obs: '', notas: [], ingreso: '' };
        let modo = 'cab';
        lineas.forEach((l, i) => {
            if (!l.trim()) return;
            if (i === 0) { out.encabezado = l.replace(/:$/, ''); return; }
            if (/^INCIDENCIAS:/i.test(l)) { modo = 'inc'; return; }
            if (/^Obs\.:/i.test(l)) { out.obs = l.replace(/^Obs\.:\s*/i, ''); return; }
            if (/^Ingresado al stock/i.test(l)) { out.ingreso = l; return; }
            const m = l.match(/^- (.+?): (\d+) un\.(.*)$/);
            if (m && modo === 'cab') { out.items.push({ nombre: m[1], cantidad: m[2], extra: m[3].replace(/^\s*·\s*/, '') }); return; }
            if (/^- /.test(l) && modo === 'inc') { out.incidencias.push(l.replace(/^- /, '')); return; }
            if (/^- /.test(l) && modo === 'cab') { out.items.push({ nombre: l.replace(/^- /, ''), cantidad: '', extra: '' }); return; }
            out.notas.push(l);
        });
        return out;
    }
    /* v21.376: mismo diseño que el resumen diario de correos: fondo claro, una columna, una idea arriba y el detalle abajo. */
    const T = { tinta: '#10244A', gris: '#45536D', azul: '#1A3668', linea: '#DCE3EF', fondo: '#F1F4F9' };
    const FB = 'font-family:Barlow,Arial,Helvetica,sans-serif;';
    const miles = (v) => { const n = String(v == null ? '' : v); return /^\d{4,}$/.test(n) ? Number(n).toLocaleString('es-CL') : n; };
    const tabla = (dentro) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${dentro}</table>`;
    const barra = (rec, ped) => { const p = ped > 0 ? Math.max(0, Math.min(100, Math.round(rec * 100 / ped))) : 0; return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;"><tr>${p ? `<td width="${p}%" style="background:${C.verde};height:6px;font-size:0;line-height:0;">&nbsp;</td>` : ''}${p < 100 ? `<td style="background:#DCE3EF;height:6px;font-size:0;line-height:0;">&nbsp;</td>` : ''}</tr></table>`; };
    /** Puro: cómo se marca el aviso según su título. */
    function tono(titulo, p, completa, hayCentros) {
        const t = String(titulo || '');
        if (/anulad|eliminad|rechazad|error/i.test(t)) return { txt: 'Anulado', css: 'background:#F1F4F9;color:#45536D;' };
        if (p.incidencias.length || /incidencia/i.test(t)) return { txt: 'Con incidencias', css: 'background:#CC1B23;color:#FFFFFF;' };
        if (/vencimiento|bajo stock|cr[ií]tico/i.test(t)) return { txt: 'Para revisar', css: 'background:#FFF3C4;color:#6B4E00;' };
        if (hayCentros) return completa ? { txt: 'Orden completa', css: 'background:#E6F4D2;color:#3F6B0E;' } : { txt: 'Recepción parcial', css: 'background:#FFF3C4;color:#6B4E00;' };
        return null;
    }

    /** opts: { titulo, sujeto, texto, autor, enlace:{texto,url}, orden:{numeroOC, proveedor, plazo, centros:[{centro, recibido, pedido, pendiente}]} } */
    function armar(opts) {
        const p = parsear(opts.texto), o = opts.orden || {}, cen = o.centros || [], completa = cen.length > 0 && cen.every(c => !c.pendiente);
        const titulo = String(opts.titulo || 'Aviso'), sujeto = opts.sujeto || (o.numeroOC ? 'OC ' + o.numeroOC : ''), k = tono(titulo, p, completa, cen.length > 0), en = opts.enlace || { texto: 'Abrir en el Visor', url: SITIO };
        const chip = k ? `<div style="margin:0 0 10px;"><span style="${k.css}${FB}padding:3px 10px;border-radius:5px;font-size:14px;line-height:20px;font-weight:700;">${esc(k.txt)}</span></div>` : '';
        const fila = (x) => `<tr><td style="padding:11px 12px 11px 0;border-top:1px solid ${T.linea};${FB}font-size:16px;line-height:22px;color:${T.tinta};">${esc(x.nombre)}${x.extra ? `<div style="font-size:15px;line-height:20px;color:${T.gris};">${esc(x.extra)}</div>` : ''}</td><td align="right" valign="top" style="padding:11px 0;border-top:1px solid ${T.linea};${FB}font-size:17px;line-height:22px;font-weight:700;color:${T.tinta};white-space:nowrap;">${esc(miles(x.cantidad))}${x.cantidad !== '' ? ' un.' : ''}</td></tr>`;
        const nota = (txt, col, bg) => `<tr><td style="padding:0 24px 12px;">${tabla(`<tr><td style="background:${bg};border-left:4px solid ${col};padding:10px 14px;${FB}font-size:16px;line-height:22px;color:${T.tinta};">${txt}</td></tr>`)}</td></tr>`;
        const centros = cen.map(c => `<tr><td style="padding:8px 0;${FB}font-size:15px;line-height:20px;color:${T.gris};"><b style="color:${T.tinta};">${esc(c.centro)}</b> recibido ${esc(miles(c.recibido))} de ${esc(miles(c.pedido))} un.${c.pendiente ? `, <b style="color:#9A3412;">faltan ${esc(miles(c.pendiente))}</b>` : ''}${barra(c.recibido, c.pedido)}</td></tr>`).join('');
        const avance = [sujeto, p.encabezado].filter(Boolean).join('. ');
        return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background:${T.fondo};">
<div style="display:none;max-height:0;overflow:hidden;">${esc(avance)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${T.fondo};"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid #D3DCEA;border-radius:16px 16px 16px 0;">
<tr><td style="padding:14px 24px;border-bottom:1px solid ${T.linea};">${tabla(`<tr><td width="84" valign="middle"><img src="${SITIO}/assets/logo-sar.png" width="72" alt="SAR Elsa Romo" style="display:block;border:0;width:72px;height:auto;${FB}font-size:14px;color:${T.azul};"></td><td valign="middle" style="${FB}font-size:15px;line-height:20px;color:${T.gris};"><b style="color:${T.tinta};">Visor Logístico</b><br>Aviso automático, no hay que responder</td></tr>`)}</td></tr>
<tr><td style="padding:22px 24px 14px;${FB}">${chip}<div style="font-size:26px;line-height:32px;font-weight:700;color:${T.tinta};">${esc(titulo)}</div>${sujeto && sujeto !== titulo ? `<div style="font-size:18px;line-height:24px;font-weight:700;color:${T.azul};">${esc(sujeto)}</div>` : ''}${o.proveedor ? `<div style="font-size:16px;line-height:22px;color:${T.gris};">${esc(o.proveedor)}</div>` : ''}${p.encabezado ? `<div style="padding-top:8px;font-size:16px;line-height:23px;color:${T.gris};">${esc(p.encabezado)}</div>` : ''}</td></tr>
${p.items.length ? `<tr><td style="padding:0 24px 16px;">${tabla(p.items.map(fila).join(''))}</td></tr>` : ''}
${p.incidencias.length ? nota(`<b>Incidencias</b><br>${p.incidencias.map(esc).join('<br>')}`, C.rojo, '#FDECEC') : ''}${p.ingreso ? nota(esc(p.ingreso), C.verde, '#F3FAE8') : ''}${p.obs ? nota(`<b>Observaciones:</b> ${esc(p.obs)}`, C.amarillo, '#FFFBE0') : ''}
${p.notas.length ? `<tr><td style="padding:0 24px 14px;${FB}font-size:16px;line-height:23px;color:${T.gris};">${p.notas.map(esc).join('<br>')}</td></tr>` : ''}
${cen.length ? `<tr><td style="padding:2px 24px 14px;${FB}"><b style="font-size:16px;color:${T.tinta};">Cómo va la orden</b>${o.plazo ? `<div style="font-size:15px;line-height:20px;color:${T.gris};">${esc(o.plazo)}</div>` : ''}${tabla(centros)}</td></tr>` : ''}
<tr><td style="padding:6px 24px 22px;">${tabla(`<tr><td align="center" style="background:${T.azul};border-radius:10px 10px 10px 0;"><a href="${esc(en.url)}" style="display:block;padding:14px 20px;${FB}font-size:17px;line-height:22px;font-weight:700;color:#FFFFFF;text-decoration:none;">${esc(en.texto)}</a></td></tr>`)}</td></tr>
<tr><td style="padding:12px 24px 14px;background:#F6F8FC;border-top:1px solid ${T.linea};border-radius:0 0 16px 0;${FB}font-size:14px;line-height:20px;color:${T.gris};">Registrado por ${esc(opts.autor || 'el sistema')}.</td></tr>
</table></td></tr></table></body></html>`;
    }
    window.SAR_CorreoHTML = { armar, parsear, tono };
    if (typeof module !== 'undefined') module.exports = window.SAR_CorreoHTML;
})(typeof window !== 'undefined' ? window : globalThis);
