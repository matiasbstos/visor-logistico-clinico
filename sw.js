const CACHE_NAME = 'visor-logistico-v21.381';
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
  './levantamiento-movil.js?v=21.381'
];
const urlsToCache = [
  './',
  './index.html',
  './style.css?v=21.381',
  './identidad.css?v=21.381',
  './identidad-vistas.css?v=21.381',
  './identidad-secciones.css?v=21.381',
  './identidad-movimiento.css?v=21.381',
  './identidad.js?v=21.381',
  './perfil-rol.js?v=21.381',
  './menu-pie.js?v=21.381',
  './menu-grupos.js?v=21.381',
  './existencias-etiqueta.js?v=21.381',
  './inicio-pendientes.js?v=21.381',
  './assets/fonts/barlow-latin-400-normal.woff2',
  './assets/fonts/barlow-latin-500-normal.woff2',
  './assets/fonts/barlow-latin-600-normal.woff2',
  './assets/fonts/barlow-latin-700-normal.woff2',
  './assets/fonts/barlow-condensed-latin-700-normal.woff2',
  './script.js?v=21.381',
  './patch-plantillas.js?v=21.381',
'./bodegas-estantes.js?v=21.381',
'./ubicaciones.js?v=21.381',
'./bodega-explorador.js?v=21.381',
'./precintos-inventario.js?v=21.381',
'./prestamos-otros-centros.js?v=21.381',
'./prestamos-otorgados.js?v=21.381',
'./precinto-escaneo.js?v=21.381',
'./sonidos.js?v=21.381',
'./avisos-campana.js?v=21.381',
  './bodegas-cierre.js?v=21.381',
  './bodega-recepcion.js?v=21.381',
  './progreso.js?v=21.381',
  './oc-lector.js?v=21.381',
  './acta-edicion.js?v=21.381',
  './anonimizar-pacientes.js?v=21.381',
  './cdp-presupuesto.js?v=21.381',
  './imagenes-producto.js?v=21.381',
  './catalogo-vivo.js?v=21.381',
  './catalogo-vista.js?v=21.381',
  './correo-html.js?v=21.381',
  './avisos-correo.js?v=21.381',
  './monitor-errores.js?v=21.381',
  './lotes-alertas.js?v=21.381',
  './correlativos.js?v=21.381',
  './cuadre-ingreso.js?v=21.381',
  './salud-inventario.js?v=21.381',
  './codigo-sar.js?v=21.381',
  './categorias.js?v=21.381',
  './gobernanza.js?v=21.381',
  './resumen-stock.js?v=21.381',
  './vista-previa-agenda.js?v=21.381',
  './menu-lateral.js?v=21.381',
  './buscador-global.js?v=21.381',
  './buscador-secciones.js?v=21.381',
  './ajuste-ui.js?v=21.381',
  './toma-conciliacion.js?v=21.381',
  './toma-pantalla.js?v=21.381',
  './fotos-telefono.js?v=21.381',
  './fotos.html',
  './manifest-fotos.json',
  './cargando-global.js?v=21.381',
  './respaldo-diario.js?v=21.381',
  './respaldo-semanal.js?v=21.381',
  './cierre-mensual.js?v=21.381',
  './tabla-columnas.js?v=21.381',
  './acerca.js?v=21.381',
  './memo-flujo.js?v=21.381',
  './manual/guias.js?v=21.381',
  './manual/manual.js?v=21.381',
  './equipo-agentes.js?v=21.381',
  './manual/manual.css?v=21.381',
  './lector-codigos.js?v=21.381',
  './traspaso-bodegas.js?v=21.381',
  './ubicar.js?v=21.381',
  './punto-de-uso.js?v=21.381',
  './distribucion-centros.js?v=21.381',
  './primeros-pasos.js?v=21.381',
  './guia-lector.js?v=21.381',
  './seguimiento-oc.js?v=21.381',
  './compras-agiles.js?v=21.381',
  './ingreso-rapido.js?v=21.381',
  './pendientes-entrega.js?v=21.381',
  './sugerencias-producto.js?v=21.381',
  './duplicados.js?v=21.381',
  './recepciones-conformes.js?v=21.381',
  './sustituciones.js?v=21.381',
  './solicitudes-insumos.js?v=21.381',
  './inventario-movil.js?v=21.381',
  './existencias-maestro.js?v=21.381',
  './existencias-busqueda.js?v=21.381',
  './ficha-producto.js?v=21.381',
  './fotos-auto.js?v=21.381',
  './sync-local.js?v=21.381',
  './zebra-zpl.js?v=21.381',
  './zebra-print.js?v=21.381',
  './bultos.js?v=21.381',
  './etiquetas-entrega.js?v=21.381',
  './regularizacion-ingresos.js?v=21.381',
  './buscar-ficha.js?v=21.381',
  './ingresos-sin-oc.js?v=21.381',
  './ingresos-sin-oc-ui.js?v=21.381',
  './tags-conteo.js?v=21.381',
  './cola-offline.js?v=21.381',
  './bitacora-oc.js?v=21.381',
  './mercado-publico.js?v=21.381',
  './correo-lectura.js?v=21.381',
  './avisos-pc.js?v=21.381',
  './novedades-oc.js?v=21.381',
  './correos-bandeja.js?v=21.381',
  './proveedores.js?v=21.381',
  './id-producto.js?v=21.381',
  './home-compras.js?v=21.381',
  './plazos-oc.js?v=21.381',
  './nombres-parecidos.js?v=21.381',
  './inicio-alertas.js?v=21.381',
  './secciones-pausa.js?v=21.381',
  './home-ingresos.js?v=21.381',
  './login-animado.js?v=21.381',
  './movimientos.js?v=21.381',
  './reservas-inventario.js?v=21.381',
  './kardex-producto.js?v=21.381',
  './alias-insumos.js?v=21.381',
  './nomenclaturas.js?v=21.381',
  './errores.js?v=21.381',
  './saldos-contables.js?v=21.381',
  './informes-excel.js?v=21.381',
  './tendencias-consumo.js?v=21.381',
  './assets/logo/marca.svg',
  './assets/icon-192.png',
  './assets/icon-fotos-192.png',
  './assets/icon-pedidos-192.png',
  './assets/icon-conteo-192.png',
  './assets/apple-touch-icon-conteo.png',
  './assets/apple-touch-icon-fotos.png',
  './assets/apple-touch-icon-pedidos.png',
  './assets/favicon-32.png',
  './recepcion-conforme.js?v=21.381',
  './acta-documentos.js?v=21.381',
  './unificar-duplicados.js?v=21.381',
  './fusion-segura.js?v=21.381',
  './actas-entrega.js?v=21.381',
  './actas-historico-centro.js?v=21.381',
  './actas-merma.js?v=21.381',
  './oxigeno.js?v=21.381',
  './oxigeno-prestamos.js?v=21.381',
  './oxigeno-ciclos.js?v=21.381',
  './oxigeno-conforme.js?v=21.381',
  './oxigeno-envases.js?v=21.381',
  './oxigeno-precintos.js?v=21.381',
  './oxigeno-facturacion.js?v=21.381',
  './vida-producto.js?v=21.381',
  './editar-ingreso.js?v=21.381',
  './bodega-transitoria.js?v=21.381',
  './assets/logo-acta.png',
  './visor-adquisiciones.js?v=21.381',
  './excelUtils.js?v=21.381',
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
