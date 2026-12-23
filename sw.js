const CACHE_NAME = 'visor-logistico-v21.374';
// Lo mínimo para abrir sin internet: la página de pedir insumos y el SDK de Firebase (v21.232)
const EXTRA_OFFLINE = [
  './solicitar.html',
  './manifest-solicitar.json',
  './manifest-conteo.json',
  './assets/logo-sar.png',
  './assets/logo/horizontal.svg',
  'https://www.gstatic.com/firebasejs/10.9.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/10.9.0/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/10.9.0/firebase-firestore.js',
  'https://www.gstatic.com/firebasejs/10.9.0/firebase-storage.js',
  'https://unpkg.com/@phosphor-icons/web@2.1.1',
  'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js',
  'https://unpkg.com/html5-qrcode@2.3.8',   /* cámara del levantamiento (v21.249); copia local pendiente: DECISIONES 4.305 */
  './levantamiento-movil.js?v=21.374'
];
const urlsToCache = [
  './',
  './index.html',
  './style.css?v=21.374',
  './identidad.css?v=21.374',
  './identidad-vistas.css?v=21.374',
  './identidad-secciones.css?v=21.374',
  './identidad.js?v=21.374',
  './perfil-rol.js?v=21.374',
  './menu-pie.js?v=21.374',
  './menu-grupos.js?v=21.374',
  './existencias-etiqueta.js?v=21.374',
  './inicio-pendientes.js?v=21.374',
  './assets/fonts/barlow-latin-400-normal.woff2',
  './assets/fonts/barlow-latin-500-normal.woff2',
  './assets/fonts/barlow-latin-600-normal.woff2',
  './assets/fonts/barlow-latin-700-normal.woff2',
  './assets/fonts/barlow-condensed-latin-700-normal.woff2',
  './script.js?v=21.374',
  './patch-plantillas.js?v=21.374',
'./bodegas-estantes.js?v=21.374',
'./ubicaciones.js?v=21.374',
'./bodega-explorador.js?v=21.374',
'./precintos-inventario.js?v=21.374',
'./prestamos-otros-centros.js?v=21.374',
'./prestamos-otorgados.js?v=21.374',
'./precinto-escaneo.js?v=21.374',
'./sonidos.js?v=21.374',
'./avisos-campana.js?v=21.374',
  './bodegas-cierre.js?v=21.374',
  './bodega-recepcion.js?v=21.374',
  './progreso.js?v=21.374',
  './oc-lector.js?v=21.374',
  './acta-edicion.js?v=21.374',
  './anonimizar-pacientes.js?v=21.374',
  './cdp-presupuesto.js?v=21.374',
  './imagenes-producto.js?v=21.374',
  './catalogo-vivo.js?v=21.374',
  './catalogo-vista.js?v=21.374',
  './correo-html.js?v=21.374',
  './avisos-correo.js?v=21.374',
  './monitor-errores.js?v=21.374',
  './lotes-alertas.js?v=21.374',
  './correlativos.js?v=21.374',
  './cuadre-ingreso.js?v=21.374',
  './salud-inventario.js?v=21.374',
  './codigo-sar.js?v=21.374',
  './categorias.js?v=21.374',
  './gobernanza.js?v=21.374',
  './resumen-stock.js?v=21.374',
  './vista-previa-agenda.js?v=21.374',
  './menu-lateral.js?v=21.374',
  './buscador-global.js?v=21.374',
  './buscador-secciones.js?v=21.374',
  './ajuste-ui.js?v=21.374',
  './toma-conciliacion.js?v=21.374',
  './toma-pantalla.js?v=21.374',
  './fotos-telefono.js?v=21.374',
  './fotos.html',
  './manifest-fotos.json',
  './cargando-global.js?v=21.374',
  './respaldo-diario.js?v=21.374',
  './respaldo-semanal.js?v=21.374',
  './cierre-mensual.js?v=21.374',
  './tabla-columnas.js?v=21.374',
  './acerca.js?v=21.374',
  './memo-flujo.js?v=21.374',
  './manual/guias.js?v=21.374',
  './manual/manual.js?v=21.374',
  './equipo-agentes.js?v=21.374',
  './manual/manual.css?v=21.374',
  './lector-codigos.js?v=21.374',
  './traspaso-bodegas.js?v=21.374',
  './ubicar.js?v=21.374',
  './punto-de-uso.js?v=21.374',
  './distribucion-centros.js?v=21.374',
  './primeros-pasos.js?v=21.374',
  './guia-lector.js?v=21.374',
  './seguimiento-oc.js?v=21.374',
  './compras-agiles.js?v=21.374',
  './ingreso-rapido.js?v=21.374',
  './pendientes-entrega.js?v=21.374',
  './sugerencias-producto.js?v=21.374',
  './duplicados.js?v=21.374',
  './recepciones-conformes.js?v=21.374',
  './sustituciones.js?v=21.374',
  './solicitudes-insumos.js?v=21.374',
  './inventario-movil.js?v=21.374',
  './existencias-maestro.js?v=21.374',
  './existencias-busqueda.js?v=21.374',
  './ficha-producto.js?v=21.374',
  './fotos-auto.js?v=21.374',
  './sync-local.js?v=21.374',
  './zebra-zpl.js?v=21.374',
  './zebra-print.js?v=21.374',
  './bultos.js?v=21.374',
  './etiquetas-entrega.js?v=21.374',
  './regularizacion-ingresos.js?v=21.374',
  './buscar-ficha.js?v=21.374',
  './ingresos-sin-oc.js?v=21.374',
  './ingresos-sin-oc-ui.js?v=21.374',
  './tags-conteo.js?v=21.374',
  './cola-offline.js?v=21.374',
  './bitacora-oc.js?v=21.374',
  './mercado-publico.js?v=21.374',
  './correo-lectura.js?v=21.374',
  './avisos-pc.js?v=21.374',
  './novedades-oc.js?v=21.374',
  './correos-bandeja.js?v=21.374',
  './proveedores.js?v=21.374',
  './id-producto.js?v=21.374',
  './home-compras.js?v=21.374',
  './plazos-oc.js?v=21.374',
  './inicio-alertas.js?v=21.374',
  './secciones-pausa.js?v=21.374',
  './home-ingresos.js?v=21.374',
  './login-animado.js?v=21.374',
  './movimientos.js?v=21.374',
  './reservas-inventario.js?v=21.374',
  './kardex-producto.js?v=21.374',
  './alias-insumos.js?v=21.374',
  './nomenclaturas.js?v=21.374',
  './errores.js?v=21.374',
  './saldos-contables.js?v=21.374',
  './informes-excel.js?v=21.374',
  './tendencias-consumo.js?v=21.374',
  './assets/logo/marca.svg',
  './assets/icon-192.png',
  './assets/icon-fotos-192.png',
  './assets/icon-pedidos-192.png',
  './assets/icon-conteo-192.png',
  './assets/apple-touch-icon-conteo.png',
  './assets/apple-touch-icon-fotos.png',
  './assets/apple-touch-icon-pedidos.png',
  './assets/favicon-32.png',
  './recepcion-conforme.js?v=21.374',
  './acta-documentos.js?v=21.374',
  './unificar-duplicados.js?v=21.374',
  './fusion-segura.js?v=21.374',
  './actas-entrega.js?v=21.374',
  './actas-historico-centro.js?v=21.374',
  './actas-merma.js?v=21.374',
  './oxigeno.js?v=21.374',
  './oxigeno-prestamos.js?v=21.374',
  './oxigeno-ciclos.js?v=21.374',
  './oxigeno-facturacion.js?v=21.374',
  './vida-producto.js?v=21.374',
  './editar-ingreso.js?v=21.374',
  './bodega-transitoria.js?v=21.374',
  './assets/logo-acta.png',
  './visor-adquisiciones.js?v=21.374',
  './excelUtils.js?v=21.374',
  'https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'
];

// Instalar el Service Worker y activar inmediatamente la nueva versión
self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async cache => {
        // De a uno y tolerante: si un archivo falla, no se cae toda la instalación (antes un solo error dejaba la app sin modo sin conexión)
        await Promise.all(urlsToCache.concat(EXTRA_OFFLINE).map(u => cache.add(u).catch(() => null)));
      })
  );
});

// Activar el Service Worker y purgar todas las cachés anteriores (< v19.00)
/* Aviso del sistema mostrado por el Visor (avisos-pc.js): al tocarlo vuelve a la pestaña abierta, o abre una */
self.addEventListener('notificationclick', event => {
  event.notification.close(); const ir = (event.notification.data && event.notification.data.ir) || '#view-correos';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => { const c = l.find(x => !x.url.includes('solicitar.html')); return c ? c.focus().then(w => (w && w.navigate ? w.navigate('./' + ir).catch(() => null) : null)) : self.clients.openWindow('./' + ir); }));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheName !== CACHE_NAME && cacheName !== 'visor-fotos-v1') {
            console.log('[Service Worker v19.00] Purgando caché antigua:', cacheName);
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Estrategia Híbrida:
// 1. Network-First (Red Primero) para index.html y navegación SPA (evita versión estancada).
// 2. Network-First con fallback a caché para JS/CSS versionados.
self.addEventListener('fetch', event => {
  if (!event.request.url.startsWith('http')) return;
  try {
    const u = new URL(event.request.url);
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return; // v21.350: Zebra Browser Print local y pruebas locales nunca pasan por caché del SW
  } catch (e) { /* sigue */ }
  if (event.request.method !== 'GET') return;
  if (event.request.url.includes('/agentes/equipo.json')) return; // en vivo: nunca desde el caché del SW (4.354)
  if (event.request.url.includes('firestore.googleapis.com') || event.request.url.includes('identitytoolkit.googleapis.com') || event.request.url.includes('firebasestorage.googleapis.com') || event.request.url.includes('cloudfunctions.net')) return;

  const isHTMLNavigation =
    event.request.mode === 'navigate' ||
    (event.request.headers.get('accept') && event.request.headers.get('accept').includes('text/html')) ||
    event.request.url.endsWith('/index.html') ||
    event.request.url.endsWith('/');

  if (isHTMLNavigation) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then(networkResponse => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
    );
    return;
  }

  // Fotos de productos (tienda de Convenio Marco, sin CORS): se guardan para verlas sin internet (v21.232)
  if (event.request.destination === 'image' && !event.request.url.startsWith(self.location.origin)) {
    event.respondWith(caches.open('visor-fotos-v1').then(c => c.match(event.request).then(hit => {
      const red = fetch(event.request).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(event.request, r.clone()); return r; }).catch(() => hit);
      return hit || red;
    })));
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then(networkResponse => {
        if (networkResponse && networkResponse.status === 200 && (networkResponse.type === 'basic' || networkResponse.type === 'cors')) {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, responseToCache));
        }
        return networkResponse;
      })
      .catch(() => caches.match(event.request).then(r => r || Response.error()))
  );
});
