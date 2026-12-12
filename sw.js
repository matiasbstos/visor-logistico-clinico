const CACHE_NAME = 'visor-logistico-v21.329';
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
  './levantamiento-movil.js?v=21.329'
];
const urlsToCache = [
  './',
  './index.html',
  './style.css?v=21.329',
  './script.js?v=21.329',
  './patch-plantillas.js?v=21.329',
'./bodegas-estantes.js?v=21.329',
'./ubicaciones.js?v=21.329',
'./bodega-explorador.js?v=21.329',
'./precintos-inventario.js?v=21.329',
'./prestamos-otros-centros.js?v=21.329',
'./prestamos-otorgados.js?v=21.329',
'./precinto-escaneo.js?v=21.329',
'./sonidos.js?v=21.329',
'./avisos-campana.js?v=21.329',
  './bodegas-cierre.js?v=21.329',
  './progreso.js?v=21.329',
  './oc-lector.js?v=21.329',
  './acta-edicion.js?v=21.329',
  './anonimizar-pacientes.js?v=21.329',
  './cdp-presupuesto.js?v=21.329',
  './imagenes-producto.js?v=21.329',
  './catalogo-vista.js?v=21.329',
  './correo-html.js?v=21.329',
  './avisos-correo.js?v=21.329',
  './monitor-errores.js?v=21.329',
  './lotes-alertas.js?v=21.329',
  './correlativos.js?v=21.329',
  './cuadre-ingreso.js?v=21.329',
  './salud-inventario.js?v=21.329',
  './codigo-sar.js?v=21.329',
  './categorias.js?v=21.329',
  './gobernanza.js?v=21.329',
  './resumen-stock.js?v=21.329',
  './vista-previa-agenda.js?v=21.329',
  './menu-lateral.js?v=21.329',
  './buscador-global.js?v=21.329',
  './buscador-secciones.js?v=21.329',
  './ajuste-ui.js?v=21.329',
  './toma-conciliacion.js?v=21.329',
  './toma-pantalla.js?v=21.329',
  './fotos-telefono.js?v=21.329',
  './fotos.html',
  './manifest-fotos.json',
  './cargando-global.js?v=21.329',
  './respaldo-diario.js?v=21.329',
  './respaldo-semanal.js?v=21.329',
  './cierre-mensual.js?v=21.329',
  './tabla-columnas.js?v=21.329',
  './acerca.js?v=21.329',
  './memo-flujo.js?v=21.329',
  './manual/guias.js?v=21.329',
  './manual/manual.js?v=21.329',
  './equipo-agentes.js?v=21.329',
  './manual/manual.css?v=21.329',
  './lector-codigos.js?v=21.329',
  './traspaso-bodegas.js?v=21.329',
  './ubicar.js?v=21.329',
  './punto-de-uso.js?v=21.329',
  './distribucion-centros.js?v=21.329',
  './primeros-pasos.js?v=21.329',
  './guia-lector.js?v=21.329',
  './seguimiento-oc.js?v=21.329',
  './compras-agiles.js?v=21.329',
  './ingreso-rapido.js?v=21.329',
  './pendientes-entrega.js?v=21.329',
  './sugerencias-producto.js?v=21.329',
  './duplicados.js?v=21.329',
  './recepciones-conformes.js?v=21.329',
  './sustituciones.js?v=21.329',
  './solicitudes-insumos.js?v=21.329',
  './inventario-movil.js?v=21.329',
  './existencias-busqueda.js?v=21.329',
  './ficha-producto.js?v=21.329',
  './fotos-auto.js?v=21.329',
  './sync-local.js?v=21.329',
  './bultos.js?v=21.329',
  './etiquetas-entrega.js?v=21.329',
  './regularizacion-ingresos.js?v=21.329',
  './ingresos-sin-oc.js?v=21.329',
  './ingresos-sin-oc-ui.js?v=21.329',
  './tags-conteo.js?v=21.329',
  './cola-offline.js?v=21.329',
  './bitacora-oc.js?v=21.329',
  './id-producto.js?v=21.329',
  './home-compras.js?v=21.329',
  './home-ingresos.js?v=21.329',
  './login-animado.js?v=21.329',
  './movimientos.js?v=21.329',
  './alias-insumos.js?v=21.329',
  './nomenclaturas.js?v=21.329',
  './errores.js?v=21.329',
  './saldos-contables.js?v=21.329',
  './informes-excel.js?v=21.329',
  './tendencias-consumo.js?v=21.329',
  './assets/logo/marca.svg',
  './assets/icon-192.png',
  './assets/icon-fotos-192.png',
  './assets/icon-pedidos-192.png',
  './assets/icon-conteo-192.png',
  './assets/apple-touch-icon-conteo.png',
  './assets/apple-touch-icon-fotos.png',
  './assets/apple-touch-icon-pedidos.png',
  './assets/favicon-32.png',
  './recepcion-conforme.js?v=21.329',
  './acta-documentos.js?v=21.329',
  './unificar-duplicados.js?v=21.329',
  './actas-entrega.js?v=21.329',
  './actas-historico-centro.js?v=21.329',
  './actas-merma.js?v=21.329',
  './oxigeno.js?v=21.329',
  './oxigeno-prestamos.js?v=21.329',
  './oxigeno-ciclos.js?v=21.329',
  './oxigeno-facturacion.js?v=21.329',
  './vida-producto.js?v=21.329',
  './editar-ingreso.js?v=21.329',
  './bodega-transitoria.js?v=21.329',
  './assets/logo-acta.png',
  './visor-adquisiciones.js?v=21.329',
  './excelUtils.js?v=21.329',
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
