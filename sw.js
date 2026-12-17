const CACHE_NAME = 'visor-logistico-v21.345';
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
  './levantamiento-movil.js?v=21.345'
];
const urlsToCache = [
  './',
  './index.html',
  './style.css?v=21.345',
  './script.js?v=21.345',
  './patch-plantillas.js?v=21.345',
'./bodegas-estantes.js?v=21.345',
'./ubicaciones.js?v=21.345',
'./bodega-explorador.js?v=21.345',
'./precintos-inventario.js?v=21.345',
'./prestamos-otros-centros.js?v=21.345',
'./prestamos-otorgados.js?v=21.345',
'./precinto-escaneo.js?v=21.345',
'./sonidos.js?v=21.345',
'./avisos-campana.js?v=21.345',
  './bodegas-cierre.js?v=21.345',
  './bodega-recepcion.js?v=21.345',
  './progreso.js?v=21.345',
  './oc-lector.js?v=21.345',
  './acta-edicion.js?v=21.345',
  './anonimizar-pacientes.js?v=21.345',
  './cdp-presupuesto.js?v=21.345',
  './imagenes-producto.js?v=21.345',
  './catalogo-vista.js?v=21.345',
  './correo-html.js?v=21.345',
  './avisos-correo.js?v=21.345',
  './monitor-errores.js?v=21.345',
  './lotes-alertas.js?v=21.345',
  './correlativos.js?v=21.345',
  './cuadre-ingreso.js?v=21.345',
  './salud-inventario.js?v=21.345',
  './codigo-sar.js?v=21.345',
  './categorias.js?v=21.345',
  './gobernanza.js?v=21.345',
  './resumen-stock.js?v=21.345',
  './vista-previa-agenda.js?v=21.345',
  './menu-lateral.js?v=21.345',
  './buscador-global.js?v=21.345',
  './buscador-secciones.js?v=21.345',
  './ajuste-ui.js?v=21.345',
  './toma-conciliacion.js?v=21.345',
  './toma-pantalla.js?v=21.345',
  './fotos-telefono.js?v=21.345',
  './fotos.html',
  './manifest-fotos.json',
  './cargando-global.js?v=21.345',
  './respaldo-diario.js?v=21.345',
  './respaldo-semanal.js?v=21.345',
  './cierre-mensual.js?v=21.345',
  './tabla-columnas.js?v=21.345',
  './acerca.js?v=21.345',
  './memo-flujo.js?v=21.345',
  './manual/guias.js?v=21.345',
  './manual/manual.js?v=21.345',
  './equipo-agentes.js?v=21.345',
  './manual/manual.css?v=21.345',
  './lector-codigos.js?v=21.345',
  './traspaso-bodegas.js?v=21.345',
  './ubicar.js?v=21.345',
  './punto-de-uso.js?v=21.345',
  './distribucion-centros.js?v=21.345',
  './primeros-pasos.js?v=21.345',
  './guia-lector.js?v=21.345',
  './seguimiento-oc.js?v=21.345',
  './compras-agiles.js?v=21.345',
  './ingreso-rapido.js?v=21.345',
  './pendientes-entrega.js?v=21.345',
  './sugerencias-producto.js?v=21.345',
  './duplicados.js?v=21.345',
  './recepciones-conformes.js?v=21.345',
  './sustituciones.js?v=21.345',
  './solicitudes-insumos.js?v=21.345',
  './inventario-movil.js?v=21.345',
  './existencias-maestro.js?v=21.345',
  './existencias-busqueda.js?v=21.345',
  './ficha-producto.js?v=21.345',
  './fotos-auto.js?v=21.345',
  './sync-local.js?v=21.345',
  './zebra-zpl.js?v=21.345',
  './zebra-print.js?v=21.345',
  './bultos.js?v=21.345',
  './etiquetas-entrega.js?v=21.345',
  './regularizacion-ingresos.js?v=21.345',
  './buscar-ficha.js?v=21.345',
  './ingresos-sin-oc.js?v=21.345',
  './ingresos-sin-oc-ui.js?v=21.345',
  './tags-conteo.js?v=21.345',
  './cola-offline.js?v=21.345',
  './bitacora-oc.js?v=21.345',
  './id-producto.js?v=21.345',
  './home-compras.js?v=21.345',
  './home-ingresos.js?v=21.345',
  './login-animado.js?v=21.345',
  './movimientos.js?v=21.345',
  './reservas-inventario.js?v=21.345',
  './kardex-producto.js?v=21.345',
  './alias-insumos.js?v=21.345',
  './nomenclaturas.js?v=21.345',
  './errores.js?v=21.345',
  './saldos-contables.js?v=21.345',
  './informes-excel.js?v=21.345',
  './tendencias-consumo.js?v=21.345',
  './assets/logo/marca.svg',
  './assets/icon-192.png',
  './assets/icon-fotos-192.png',
  './assets/icon-pedidos-192.png',
  './assets/icon-conteo-192.png',
  './assets/apple-touch-icon-conteo.png',
  './assets/apple-touch-icon-fotos.png',
  './assets/apple-touch-icon-pedidos.png',
  './assets/favicon-32.png',
  './recepcion-conforme.js?v=21.345',
  './acta-documentos.js?v=21.345',
  './unificar-duplicados.js?v=21.345',
  './fusion-segura.js?v=21.345',
  './actas-entrega.js?v=21.345',
  './actas-historico-centro.js?v=21.345',
  './actas-merma.js?v=21.345',
  './oxigeno.js?v=21.345',
  './oxigeno-prestamos.js?v=21.345',
  './oxigeno-ciclos.js?v=21.345',
  './oxigeno-facturacion.js?v=21.345',
  './vida-producto.js?v=21.345',
  './editar-ingreso.js?v=21.345',
  './bodega-transitoria.js?v=21.345',
  './assets/logo-acta.png',
  './visor-adquisiciones.js?v=21.345',
  './excelUtils.js?v=21.345',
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
  try {
    const u = new URL(event.request.url);
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return; // v21.345: Zebra Browser Print local y pruebas locales nunca pasan por caché del SW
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
