const CACHE_NAME = 'visor-logistico-v21.372';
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
  './levantamiento-movil.js?v=21.372'
];
const urlsToCache = [
  './',
  './index.html',
  './style.css?v=21.372',
  './identidad.css?v=21.372',
  './identidad-vistas.css?v=21.372',
  './identidad-secciones.css?v=21.372',
  './identidad.js?v=21.372',
  './perfil-rol.js?v=21.372',
  './menu-pie.js?v=21.372',
  './menu-grupos.js?v=21.372',
  './existencias-etiqueta.js?v=21.372',
  './inicio-pendientes.js?v=21.372',
  './assets/fonts/barlow-latin-400-normal.woff2',
  './assets/fonts/barlow-latin-500-normal.woff2',
  './assets/fonts/barlow-latin-600-normal.woff2',
  './assets/fonts/barlow-latin-700-normal.woff2',
  './assets/fonts/barlow-condensed-latin-700-normal.woff2',
  './script.js?v=21.372',
  './patch-plantillas.js?v=21.372',
'./bodegas-estantes.js?v=21.372',
'./ubicaciones.js?v=21.372',
'./bodega-explorador.js?v=21.372',
'./precintos-inventario.js?v=21.372',
'./prestamos-otros-centros.js?v=21.372',
'./prestamos-otorgados.js?v=21.372',
'./precinto-escaneo.js?v=21.372',
'./sonidos.js?v=21.372',
'./avisos-campana.js?v=21.372',
  './bodegas-cierre.js?v=21.372',
  './bodega-recepcion.js?v=21.372',
  './progreso.js?v=21.372',
  './oc-lector.js?v=21.372',
  './acta-edicion.js?v=21.372',
  './anonimizar-pacientes.js?v=21.372',
  './cdp-presupuesto.js?v=21.372',
  './imagenes-producto.js?v=21.372',
  './catalogo-vivo.js?v=21.372',
  './catalogo-vista.js?v=21.372',
  './correo-html.js?v=21.372',
  './avisos-correo.js?v=21.372',
  './monitor-errores.js?v=21.372',
  './lotes-alertas.js?v=21.372',
  './correlativos.js?v=21.372',
  './cuadre-ingreso.js?v=21.372',
  './salud-inventario.js?v=21.372',
  './codigo-sar.js?v=21.372',
  './categorias.js?v=21.372',
  './gobernanza.js?v=21.372',
  './resumen-stock.js?v=21.372',
  './vista-previa-agenda.js?v=21.372',
  './menu-lateral.js?v=21.372',
  './buscador-global.js?v=21.372',
  './buscador-secciones.js?v=21.372',
  './ajuste-ui.js?v=21.372',
  './toma-conciliacion.js?v=21.372',
  './toma-pantalla.js?v=21.372',
  './fotos-telefono.js?v=21.372',
  './fotos.html',
  './manifest-fotos.json',
  './cargando-global.js?v=21.372',
  './respaldo-diario.js?v=21.372',
  './respaldo-semanal.js?v=21.372',
  './cierre-mensual.js?v=21.372',
  './tabla-columnas.js?v=21.372',
  './acerca.js?v=21.372',
  './memo-flujo.js?v=21.372',
  './manual/guias.js?v=21.372',
  './manual/manual.js?v=21.372',
  './equipo-agentes.js?v=21.372',
  './manual/manual.css?v=21.372',
  './lector-codigos.js?v=21.372',
  './traspaso-bodegas.js?v=21.372',
  './ubicar.js?v=21.372',
  './punto-de-uso.js?v=21.372',
  './distribucion-centros.js?v=21.372',
  './primeros-pasos.js?v=21.372',
  './guia-lector.js?v=21.372',
  './seguimiento-oc.js?v=21.372',
  './compras-agiles.js?v=21.372',
  './ingreso-rapido.js?v=21.372',
  './pendientes-entrega.js?v=21.372',
  './sugerencias-producto.js?v=21.372',
  './duplicados.js?v=21.372',
  './recepciones-conformes.js?v=21.372',
  './sustituciones.js?v=21.372',
  './solicitudes-insumos.js?v=21.372',
  './inventario-movil.js?v=21.372',
  './existencias-maestro.js?v=21.372',
  './existencias-busqueda.js?v=21.372',
  './ficha-producto.js?v=21.372',
  './fotos-auto.js?v=21.372',
  './sync-local.js?v=21.372',
  './zebra-zpl.js?v=21.372',
  './zebra-print.js?v=21.372',
  './bultos.js?v=21.372',
  './etiquetas-entrega.js?v=21.372',
  './regularizacion-ingresos.js?v=21.372',
  './buscar-ficha.js?v=21.372',
  './ingresos-sin-oc.js?v=21.372',
  './ingresos-sin-oc-ui.js?v=21.372',
  './tags-conteo.js?v=21.372',
  './cola-offline.js?v=21.372',
  './bitacora-oc.js?v=21.372',
  './mercado-publico.js?v=21.372',
  './correo-lectura.js?v=21.372',
  './avisos-pc.js?v=21.372',
  './novedades-oc.js?v=21.372',
  './correos-bandeja.js?v=21.372',
  './proveedores.js?v=21.372',
  './id-producto.js?v=21.372',
  './home-compras.js?v=21.372',
  './plazos-oc.js?v=21.372',
  './inicio-alertas.js?v=21.372',
  './secciones-pausa.js?v=21.372',
  './home-ingresos.js?v=21.372',
  './login-animado.js?v=21.372',
  './movimientos.js?v=21.372',
  './reservas-inventario.js?v=21.372',
  './kardex-producto.js?v=21.372',
  './alias-insumos.js?v=21.372',
  './nomenclaturas.js?v=21.372',
  './errores.js?v=21.372',
  './saldos-contables.js?v=21.372',
  './informes-excel.js?v=21.372',
  './tendencias-consumo.js?v=21.372',
  './assets/logo/marca.svg',
  './assets/icon-192.png',
  './assets/icon-fotos-192.png',
  './assets/icon-pedidos-192.png',
  './assets/icon-conteo-192.png',
  './assets/apple-touch-icon-conteo.png',
  './assets/apple-touch-icon-fotos.png',
  './assets/apple-touch-icon-pedidos.png',
  './assets/favicon-32.png',
  './recepcion-conforme.js?v=21.372',
  './acta-documentos.js?v=21.372',
  './unificar-duplicados.js?v=21.372',
  './fusion-segura.js?v=21.372',
  './actas-entrega.js?v=21.372',
  './actas-historico-centro.js?v=21.372',
  './actas-merma.js?v=21.372',
  './oxigeno.js?v=21.372',
  './oxigeno-prestamos.js?v=21.372',
  './oxigeno-ciclos.js?v=21.372',
  './oxigeno-facturacion.js?v=21.372',
  './vida-producto.js?v=21.372',
  './editar-ingreso.js?v=21.372',
  './bodega-transitoria.js?v=21.372',
  './assets/logo-acta.png',
  './visor-adquisiciones.js?v=21.372',
  './excelUtils.js?v=21.372',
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
