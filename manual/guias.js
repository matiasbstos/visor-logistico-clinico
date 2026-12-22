/* ==========================================================================
   MANUAL DEL VISOR · CONTENIDO DE LAS GUÍAS (v21.344, DECISIONES 4.350 / 4.374)
   Solo datos. Toda función nueva actualiza su guía existente o agrega una nueva aquí (AGENTS.md, sección 4).
   Esquema de guía (campos opcionales retrocompatibles):
   - id (único), titulo, resumen, categoria, roles (opcional: ['admin', 'superadmin']),
     vistaPrincipal (única por vista para «¿Cómo se usa?»), vistas (vistas relacionadas),
     version (ej. '21.344'), movil (true si aplica en teléfono),
     pasos: [{ t: título corto, x: texto en lenguaje de bodega, img?: 'archivo.webp', img390?: 'archivo-m.webp' }].
   Las capturas salen de tests/fixtures/pasos/manual-*.json con tools/manual-capturas.js (datos de ejemplo).
   ========================================================================== */
(function (w) {
    'use strict';
    const CATEGORIAS = [
        'Ingresos',
        'Inventario y Existencias',
        'Bultos y Etiquetas',
        'Despacho y Préstamos',
        'Auditoría y Administración'
    ];
    const GUIAS = [
        // ---------------- INGRESOS ----------------
        {
            id: 'ingresos-sin-oc',
            titulo: 'Ingresos sin OC (empaque físico y etiquetas)',
            resumen: 'Recibir mercadería sin OC en carrito multi-ítem con cabecera única, lote/vencimiento independientes, desglose de cajas e impresión inmediata de etiquetas.',
            categoria: 'Ingresos',
            vistaPrincipal: 'view-movimientos',
            vistas: ['view-movimientos', 'view-historial'],
            version: '21.343',
            pasos: [
                { t: 'Completa la cabecera una sola vez (Paso 1)', x: 'En Ingresos sin OC → Nuevo registro, elige el motivo (préstamo, devolución, donación o Cenabast/guía sin OC), selecciona la Bodega destino (si es de Recepción Transitoria verás su aviso contextual) y completa opcionalmente Proveedor / Origen, Tipo de compra (Compra Directa, Convenio Marco, Traslado CORP), Orden de compra o documento y Observaciones.', img: 'ingresos-sin-oc-1.webp' },
                { t: 'Escanea o elige el producto (Paso 2)', x: 'Pistolea el código del fabricante (EAN/GS1) o busca el producto. Tipo de insumo, Categoría e ID de Mercado Público se prellenan si el producto ya existe (editables); puedes indicar Talla opcional. Si el N° de documento corresponde a una OC ya cargada, el sistema deriva a Seguimiento de OC.', img: 'ingresos-sin-oc-3.webp' },
                { t: 'Define Lote y Vencimiento de forma independiente', x: 'Usa el selector de fecha completa (DD-MM-AAAA) y las dos casillas independientes: «Producto sin lote (S/L)» y «Sin vencimiento». Soportan las 4 combinaciones reales (por ejemplo, sin lote pero con fecha de vencimiento, o insumos de aseo sin lote ni vencimiento). Si vence en menos de 90 días, el sistema avisa.', img: null },
                { t: 'Configura el empaque físico y previsualiza etiquetas', x: 'Elige Caja cerrada (cantidad de cajas iguales × unidades por caja + unidades por etiqueta interior, o 0 si solo requieres Caja Principal), Caja abierta (cantidad contada + interiores) o Unidades sueltas (con o sin etiquetas de unidad). Revisa la vista previa de etiquetas antes de agregar al carrito.', img: null },
                { t: 'Control al recibir y carrito multi-ítem (Paso 3)', x: '«Embalaje íntegro» y «Producto conforme» vienen marcados; si hubo un problema, desmarca y anota el reparo. Agrega todos los productos de la recepción al carrito y revisa el desglose de cajas y etiquetas por fila.', img: 'ingresos-sin-oc-5.webp' },
                { t: 'Confirma y elige qué etiquetas imprimir', x: '«Confirmar recepción» graba stock, historial y etiquetas (BUL/INT/UNI) en una sola transacción atómica y abre automáticamente el selector de impresión (por defecto 100×60 mm, con opción 50×30 mm). Puedes reabrir ese selector después desde «Últimos registrados» o desde Historial.', img: 'ingresos-sin-oc-7.webp' }
            ]
        },
        {
            id: 'regularizacion',
            titulo: 'Regularización de stock',
            resumen: 'Ratificar y etiquetar stock antiguo que ya está físicamente en bodega sin contaminar compras OC ni sumar saldos duplicados.',
            categoria: 'Ingresos',
            vistaPrincipal: 'view-regularizacion',
            vistas: ['view-regularizacion'],
            version: '21.342',
            pasos: [
                { t: 'Abre Regularización', x: 'En Ingresos sin OC, pestaña «Regularización» (o menú Movimientos → Regularización). Es un flujo independiente de «Nuevo registro».', img: 'regularizacion-1.webp' },
                { t: 'Busca el producto y revisa lo ya etiquetado', x: 'Escribe el nombre, lote o código. El sistema muestra cuánto ya está etiquetado y el saldo pendiente de etiquetar en esa bodega.', img: 'regularizacion-2.webp' },
                { t: 'Elige cómo está la caja', x: 'Caja cerrada, Caja abierta o Unidades sueltas (sin caja). Marca de forma independiente «Sin lote (S/L)» o «Sin vencimiento» cuando corresponda.', img: 'regularizacion-3.webp' },
                { t: 'Cuenta, guarda e imprime etiquetas', x: 'Ingresa la cantidad física contada y guarda. Se abre el selector de impresión (por defecto 100×60 mm; opcional 50×30 mm). Las regularizaciones recientes permiten reimprimir o anular la regularización (revirtiendo solo el excedente).', img: 'regularizacion-4.webp' },
                { t: '¿Es este producto?', x: 'Si escribiste un nombre que no existe en esa bodega y hay uno parecido, el Visor pregunta «¿Es este producto?». Elige el que corresponde para evitar duplicados.', img: null }
            ]
        },
        {
            id: 'otra-guia',
            titulo: 'Recibir otra guía con la OC cerrada',
            resumen: 'Registrar una guía de despacho adicional que llega para una orden de compra que ya estaba cerrada o completa.',
            categoria: 'Ingresos',
            vistaPrincipal: 'view-seguimiento-oc',
            vistas: ['view-seguimiento-oc'],
            version: '21.315',
            pasos: [
                { t: 'Abre la orden', x: 'En Seguimiento de OC busca la orden y ábrela.', img: 'otra-guia-1.webp' },
                { t: 'Toca «Recibir otra guía»', x: 'Aparece en el aviso de siguiente paso cuando la orden está cerrada o sin pendientes. No reabre la orden.', img: 'otra-guia-2.webp' },
                { t: 'Lee la guía y recibe', x: 'El N° de guía es obligatorio. Si esa guía ya se recibió en esta orden, el sistema impide duplicarla. Si llega de más, queda anotado.', img: 'otra-guia-3.webp' }
            ]
        },
        {
            id: 'proveedores-correo',
            titulo: 'Directorio de proveedores y lectura automática de correos',
            resumen: 'Consultar correos, teléfonos y ejecutivos de cada proveedor armados desde las órdenes de compra y los correos revisados cada 15 minutos, confirmando o descartando cada dato nuevo.',
            categoria: 'Ingresos',
            vistaPrincipal: 'view-proveedores',
            vistas: ['view-proveedores', 'view-seguimiento-oc', 'view-bitacora-oc'],
            version: '21.360',
            pasos: [
                { t: 'Abre Proveedores en el menú Compras', x: 'Usa el buscador por razón social, RUT, correo, teléfono, contacto o N° de OC, o filtra los proveedores con datos nuevos por confirmar.', img: null },
                { t: 'Confirma, corrige o descarta los datos del correo', x: 'Todo correo o teléfono detectado desde Gmail entra como «Nuevo, sin confirmar» junto con su origen y fecha. Nunca pisa datos ya confirmados ni escritos a mano; si descartas un dato erróneo, no vuelve a reaparecer.', img: null },
                { t: 'Consulta el contacto directo desde la ficha de cada OC', x: 'Al abrir una orden en Seguimiento de OC verás el bloque «Contacto del proveedor» con sus correos/teléfonos y el enlace «Ver ficha del proveedor».', img: null },
                { t: 'Mantén el correo al día cada 15 minutos', x: 'En Bitácora de órdenes → Configurar puedes copiar el script actualizado (v3): revisa solo lo nuevo cada 15 minutos con margen de 1 día, hace una pasada completa de 10 días cada madrugada y refresca automáticamente al ingresar una OC.', img: null }
            ]
        },

        {
            id: 'correos-por-atender',
            titulo: 'Correos por atender',
            resumen: 'La bandeja de compras ordenada por lo que hay que hacer: qué te piden, para cuándo, qué falta que te respondan y qué es solo informativo.',
            categoria: 'Ingresos',
            vistaPrincipal: 'view-correos',
            vistas: ['view-correos', 'view-seguimiento-oc'],
            version: '21.364',
            pasos: [
                { t: 'Empieza por «Ahora»', x: '«Por responder» viene en cuatro grupos: Ahora (hoy), Con fecha (2 días hábiles), Respuesta rápida (1 día) y Puede esperar (5 días). Puedes cambiar la prioridad o la fecha en cada correo.', img: null },
                { t: 'Revisa «Te respondieron»', x: 'Cuando contestan algo que preguntaste, suena la campana y queda ahí hasta que lo abras.', img: null },
                { t: 'Abre el correo y responde en Gmail', x: 'El Visor no envía correos. Con «Responder en Gmail» se abre esa misma conversación.', img: null },
                { t: 'Marca cómo quedó', x: '«Resuelto» lo saca de la lista, «Espero a otro» lo deja en seguimiento y «Recordar mañana» lo trae de vuelta. Si llega un correo nuevo en la conversación, vuelve solo.', img: null },
                { t: 'Busca cuando lo necesites', x: 'Escribe la orden, el proveedor, la guía o una palabra. «Buscar ahora» revisa el correo en el momento.', img: null },
                { t: 'Mira las novedades en la orden', x: 'Al abrir una orden, arriba aparece lo último que avisaron por correo (atraso, despacho, sin stock o entrega fallida) con el botón «Ver correo».', img: null }
            ]
        },
        {
            id: 'atraso-multa',
            titulo: 'Orden fuera de plazo: atraso y multa',
            resumen: 'Qué hacer cuando un proveedor entrega tarde: ver los días de atraso, estimar la multa y seguir el proceso de la Circular N° 01/2026.',
            categoria: 'Ingresos',
            vistas: ['view-seguimiento-oc'],
            version: '21.361',
            pasos: [
                { t: 'Mira el aviso', x: 'La campana y el Inicio muestran las órdenes fuera de plazo, las que vencen hoy o mañana y las multas detenidas.', img: null },
                { t: 'Abre la orden', x: 'El bloque «Atraso y multa» cuenta los días hábiles de cada entrega. Necesita la fecha de aceptación de la orden.', img: null },
                { t: 'Revisa la regla del TDR', x: 'Copia el porcentaje por día y los topes del TDR. Escribe el neto de cada entrega (está en la guía). El monto es una estimación. Si el TDR no tiene cláusula de multa, consulta a Jurídica.', img: null },
                { t: 'Notifica al proveedor', x: '«Copiar notificación» entrega el texto listo para el correo. Completa lo que diga «[completar]», envíalo tú y luego toca «Ya notifiqué al proveedor».', img: null },
                { t: 'Espera los descargos', x: 'El proveedor tiene 5 días hábiles. El Visor avisa cuando vencen.', img: null },
                { t: 'Envía el informe técnico', x: '«Copiar informe técnico» trae las 7 secciones que pide la Circular. Después registra la resolución y el pago.', img: null }
            ]
        },

        // ---------------- INVENTARIO Y EXISTENCIAS ----------------
        {
            id: 'existencias-lote-oc',
            titulo: 'Existencias: tabla, ficha del producto y búsqueda',
            resumen: 'Ver cuánto queda, qué vence primero y para cuántos días alcanza; tocar un producto abre su ficha con dónde está y qué se puede hacer con él.',
            categoria: 'Inventario y Existencias',
            vistaPrincipal: 'view-inventario',
            vistas: ['view-inventario'],
            version: '21.356',
            pasos: [
                { t: 'Lee la tabla', x: 'Cada producto ocupa una fila: Disponible, Vence primero (rojo = vencido, amarillo = vence pronto) y Alcanza para (según lo que se usó en los últimos 60 días).', img: null },
                { t: 'Toca un producto', x: 'Se abre su ficha con forma de etiqueta: disponible, lote que vence primero y en qué bodega y mueble está. En el teléfono sube desde abajo; se cierra con «Cerrar».', img: null },
                { t: 'Haz algo con él', x: 'Desde la ficha: mover de bodega, editar o ajustar, ver sus movimientos, cuándo llegó y con qué OC, y ver todos sus lotes y bodegas.', img: null },
                { t: 'Busca y ordena', x: 'Busca por Nombre, Lote u Orden de compra. En «Orden» elige Vence primero, Menos unidades o Nombre. «Columnas» vuelve a mostrar Código, Contable, Bodegas, Valor y Acciones.', img: null }
            ]
        },
        {
            id: 'ubicaciones-etiquetas',
            titulo: 'Ubicaciones y etiquetas de muebles',
            resumen: 'Crear muebles, repisas, cajones, bandejas y zonas de uso con códigos únicos y etiquetas para la Zebra.',
            categoria: 'Inventario y Existencias',
            vistaPrincipal: 'view-bodegas',
            vistas: ['view-bodegas'],
            version: '21.315',
            pasos: [
                { t: 'Elige la bodega o crea una zona de uso', x: 'En Bodegas → «Ubicaciones y etiquetas». Para un lugar clínico (estación de enfermería) usa «Nueva zona de uso».', img: 'ubicaciones-etiquetas-1.webp' },
                { t: 'Crea con el asistente o a mano', x: 'El asistente genera la estructura completa (puertas, repisas, bandejas, cajones, espacios) mostrando la fórmula y un ejemplo de código antes de crear.', img: 'ubicaciones-etiquetas-2.webp' },
                { t: 'Agrega niveles y contenido habitual', x: 'Puedes agregar repisas/bandejas, anotar medidas opcionales y definir un «contenido habitual» corto (máx. 40 caracteres) que aparece en la etiqueta.', img: 'ubicaciones-etiquetas-4.webp' },
                { t: 'Imprime las etiquetas de ubicación', x: 'Marca las ubicaciones y toca «Etiquetas» para generar el PDF 100×60 mm con código, ruta corta, QR y código de barras.', img: 'ubicaciones-etiquetas-5.webp' }
            ]
        },
        {
            id: 'inicio-que-atender',
            titulo: 'Inicio: qué atender hoy',
            resumen: 'Las alertas de la portada: sin stock, vencidos, lo que se acaba pronto y lo que está por vencer.',
            categoria: 'Inventario y Existencias',
            vistas: ['view-panel'],
            version: '21.354',
            pasos: [
                { t: 'Mira los números de arriba', x: '«Sin stock» son productos que se usaron en los últimos 60 días y no quedan en ninguna bodega. «Se acaba pronto» alcanza para 15 días o menos al ritmo de uso actual. «Vencidos» y «Por vencer» se cuentan por lote con unidades.', img: null },
                { t: 'Toca un número para ver la lista', x: 'Lo clínico sale primero. «Ver ficha» abre el producto. Abajo está la acción de cada lista: proyección de compra, reporte de descarte o planificar rotación.', img: null },
                { t: 'Si aparece «Fecha por corregir»', x: 'El año de vencimiento es imposible (por ejemplo 1928): es un error al escribir. Corrígelo en la ficha.', img: null }
            ]
        },
        {
            id: 'bodega-recepcion-transitoria',
            titulo: 'Bodegas de Recepción Transitoria y consolidación',
            resumen: 'Recibir stock 100 % disponible mientras una bodega principal está en inventario físico, y consolidar lotes y bultos LPN al terminar.',
            categoria: 'Inventario y Existencias',
            roles: ['admin', 'superadmin'],
            vistas: ['view-bodegas', 'view-inventario', 'view-transferencias', 'view-auditoria', 'view-salud-inventario'],
            version: '21.342',
            pasos: [
                { t: 'Crear la bodega de recepción transitoria', x: 'En Gestión de Bodegas (solo administradores), elige Tipo «Bodega de recepción transitoria», selecciona la bodega principal destino sin renombrarla y ajusta el aviso operativo si lo requieres.', img: null },
                { t: 'Crear una para cada bodega de una vez', x: 'En Gestión de Bodegas, «Crear recepción transitoria para cada bodega» lista las bodegas que aún no tienen la suya, con las habituales ya marcadas (carro de paro y centros externos quedan sin marcar). Revisa, desmarca las que no correspondan y presiona «Crear seleccionadas». Repetirlo no duplica nada.', img: null },
                { t: 'Operar con aviso contextual permanente', x: 'Todo stock ingresado a esta bodega queda 100 % disponible de inmediato sin ser absorbido por sobregiros históricos de la bodega principal. Existencias, Ingresos, Traspasos, Actas, Solicitudes, Bultos, Auditoría y Monitor de Salud muestran permanentemente el aviso y su destino.', img: null },
                { t: 'Si un producto está adeudado en la principal', x: 'Ese producto se queda en la recepción (si pasara, la deuda se lo comería) y el resto sí se consolida. Rectifica lo adeudado en Auditoría → Contable o en Salud del inventario y vuelve a consolidar.', img: null },
                { t: 'Consolidar en la bodega destino y archivar', x: 'Al concluir el inventario físico, presiona «Consolidar en <destino>». El pre-chequeo muestra SKUs, lotes y bultos LPN y bloquea si hay reservas o sobregiros pendientes. Al confirmar, traslada stock y reubica los bultos LPN sin duplicar etiquetas, ofreciendo archivar la bodega en un clic conservando el Kardex.', img: null }
            ]
        },
        {
            id: 'ubicar',
            titulo: 'Ubicar productos en estantes',
            resumen: 'Asignar productos o bultos BUL a un mueble, repisa o bandeja leyendo con la pistola o la cámara del teléfono.',
            categoria: 'Inventario y Existencias',
            vistaPrincipal: 'view-ubicar',
            vistas: ['view-ubicar'],
            movil: true,
            version: '21.336',
            pasos: [
                { t: 'Abre Ubicar y lee la ubicación', x: 'En Movimientos → Ubicar (o desde el acceso del teléfono), pistolea la etiqueta del mueble, repisa o bandeja.', img: 'ubicar-1.webp', img390: 'ubicar-1-m.webp' },
                { t: 'Lee la caja (BUL), unidad (UNI) o producto', x: 'Pistolea la etiqueta del bulto o producto. Al ubicar un bulto BUL, su ubicación actual queda registrada también en el documento del bulto.', img: 'ubicar-3.webp', img390: 'ubicar-3-m.webp' },
                { t: 'Indica cantidades y confirma «Ubicar»', x: 'Agrega las cantidades a la lista y presiona «Ubicar». La ubicación física se refleja de inmediato en el desglose de Existencias y Auditoría.', img: 'ubicar-5.webp', img390: 'ubicar-5-m.webp' }
            ]
        },
        {
            id: 'contar-reponer',
            titulo: 'Contar y reponer (zonas de uso)',
            resumen: 'Contar lo que queda en un mueble o estación clínica; el faltante se descuenta como consumo y genera la solicitud de reposición.',
            categoria: 'Inventario y Existencias',
            vistaPrincipal: 'view-punto-uso',
            vistas: ['view-punto-uso'],
            movil: true,
            version: '21.315',
            pasos: [
                { t: 'Abre y lee la ubicación', x: 'En Movimientos → «Contar y reponer» (o acceso móvil), pistolea la etiqueta del lugar. Cuenta lo que ves físicamente sin sesgo de esperado.', img: 'contar-reponer-1.webp', img390: 'contar-reponer-1-m.webp' },
                { t: 'Cuenta todos los productos', x: 'Pistolea cada producto o escribe la cantidad (escribe 0 si no queda).', img: 'contar-reponer-2.webp', img390: 'contar-reponer-2-m.webp' },
                { t: 'Revisa y confirma', x: 'Revisa esperado, contado y diferencia. Al confirmar se descuenta el consumo y se crea una solicitud de reposición para volver al máximo.', img: 'contar-reponer-4.webp', img390: 'contar-reponer-4-m.webp' },
                { t: 'Repón cuando llegue el despacho', x: 'En la pestaña «Reponer» lee la ubicación y el producto despachado para registrar el ingreso al mueble.', img: null }
            ]
        },
        {
            id: 'tendencias-consumo',
            titulo: 'Tendencias de consumo y compras sugeridas',
            resumen: 'Analizar consumo por período (30/60/90 días), duración por ubicación, sugerencia de compra y descarga de Contable/Disponible en Excel.',
            categoria: 'Inventario y Existencias',
            vistaPrincipal: 'view-tendencias',
            vistas: ['view-tendencias'],
            version: '21.315',
            pasos: [
                { t: 'Elige período y filtros', x: 'En Inventario → «Tendencias de consumo», elige 30, 60 o 90 días y filtra opcionalmente por bodega, zona o ubicación.', img: null },
                { t: 'Consulta duración y sugerencia de compra', x: 'Busca un insumo para ver consumo diario, días de cobertura y compra sugerida (consumo × días + seguridad − disponible − OC en camino).', img: null },
                { t: 'Exporta a Excel', x: 'Usa «Exportar a Excel» para bajar la tabla completa; en Auditoría → Disponible tienes además el Excel consolidado Contable y Disponible.', img: null }
            ]
        },

        // ---------------- BULTOS Y ETIQUETAS ----------------
        {
            id: 'etiquetas-impresas-anular',
            titulo: 'Etiquetas ya impresas, formatos y anulación',
            resumen: 'Buscar tandas agrupadas (incluidas cajas S/L), reimprimir con motivo en 100×60 o 50×30 mm, anular tandas o folios en cascada y consultar anuladas.',
            categoria: 'Bultos y Etiquetas',
            vistaPrincipal: 'view-etiquetas',
            vistas: ['view-etiquetas', 'view-bultos', 'view-actas-entrega', 'view-transferencias'],
            version: '21.344',
            pasos: [
                { t: 'Busca tandas agrupadas en «Etiquetas ya impresas»', x: 'En Impresión de etiquetas (o en Bultos y etiquetas) las etiquetas aparecen agrupadas por tanda lógica (Caja Principal + Interiores o Unidades), mostrando código SAR, lote (o S/L), vencimiento, bodega actual, fecha de ingreso y OC para distinguir fácilmente cajas S/L.', img: null },
                { t: 'Reimprime con el mismo selector de Ingreso', x: 'Presiona «Reimprimir» en cualquier tanda activa para abrir el selector unificado. Por defecto tanto Caja Principal como Interiores salen en 100×60 mm (rollo grande); cambia a 50×30 mm (Code 128 sin QR) solo si tienes puesto el rollo pequeño en la Zebra. Al reimprimir el sistema pide el motivo y lo registra en el historial del bulto.', img: null },
                { t: 'Anula tanda completa o folios específicos sin mover stock', x: 'Presiona «Anular» en una tanda activa, escribe el motivo obligatorio y elige «Anular tanda completa» o «Anular folios específicos» (sus interiores hijos se anulan automáticamente en cascada). Las etiquetas pasan a estado ANULADO, quedan bloqueadas al pistolear en todo el sistema y no modifican Existencias.', img: null },
                { t: 'Consulta el historial de «Anuladas» (solo lectura)', x: 'Usa el filtro «Anuladas» para auditar qué etiquetas se anularon, quién las anuló, fecha/hora, motivo y folio de reemplazo cuando existió reetiquetado.', img: null },
                { t: 'Etiquetado al emitir Actas y modificación de interiores', x: 'Desde Actas de Entrega en estado EMITIDA puedes abrir el mismo modal de Bultos para etiquetar antes de confirmar. Si un producto/lote ya tiene etiqueta activa, el aviso ofrece «Agregar interiores» (sin duplicar folio maestro) o «Anular anterior y reetiquetar».', img: null }
            ]
        },
        {
            id: 'etiqueta-recepcion',
            titulo: 'Bultos y etiquetas: formato LPN, creación y escaneo',
            resumen: 'Qué información trae la etiqueta LPN (100×60 y 50×30 mm), cómo crear etiquetas nuevas y cómo escanear o descontar unidades de una caja.',
            categoria: 'Bultos y Etiquetas',
            vistaPrincipal: 'view-bultos',
            vistas: ['view-bultos', 'view-etiquetas'],
            version: '21.344',
            pasos: [
                { t: 'Estructura de la etiqueta LPN', x: 'En 100×60 mm muestra código SAR, «RECIBIDO dd-mm-aaaa», producto en negrita, lote, vencimiento, unidades, línea OC/REC/proveedor, Code 128 y QR. En 50×30 mm usa formato compacto con Code 128 Subset C sin QR. La bodega no se imprime por defecto (solo si marcas la opción informativa) para que la etiqueta siga vigente tras traspasos.', img: 'etiqueta-recepcion-2.webp' },
                { t: 'Crear etiquetas o etiquetar stock existente', x: 'En Bultos y etiquetas usa «Crear etiquetas» o «Etiquetar stock existente». La pestaña «Reimprimir existentes» usa la misma vista agrupada por tanda con reimpresión y anulación.', img: 'etiqueta-recepcion-1.webp' },
                { t: 'Escanear bulto o contar con pistola', x: 'Usa «Escanear bulto» para consultar contenido, abrir una caja, sacar unidades, corregir lo que queda o anular un folio individual; usa «Contar por bultos» para sumar cajas cerradas con pistola.', img: null }
            ]
        },
        {
            id: 'etiqueta-lpn-traspasos',
            titulo: 'Traspasos con pistola y etiqueta única LPN (BUL)',
            resumen: 'Escanear bultos BUL directamente en Transferencias con detección automática de bodega origen, bloqueo de cruces y traspaso completo o parcial.',
            categoria: 'Bultos y Etiquetas',
            vistaPrincipal: 'view-transferencias',
            vistas: ['view-transferencias', 'view-bultos', 'view-ubicar'],
            version: '21.336',
            pasos: [
                { t: 'Pistolea en Transferencias sin elegir origen antes', x: 'Al abrir Transferencias puedes escanear de inmediato un BUL: el sistema consulta su bodega actual y ubicación, fija la bodega origen y carga producto, lote y vencimiento. Impide mezclar en el mismo traspaso bultos de bodegas distintas.', img: null },
                { t: 'Traspaso completo vs. parcial', x: 'Si trasladas todo el saldo del bulto, el BUL pasa a la bodega destino y deja trazabilidad en su historial y en el Kardex. Si trasladas solo parte del contenido, el BUL permanece en la bodega origen con el saldo descontado.', img: null },
                { t: 'Etiquetar líneas sin BUL vigente', x: 'Si traspasas líneas que aún no tenían etiqueta LPN, el cierre usa el mismo módulo unificado de Bultos y Etiquetas conservando proveedor y OC del lote.', img: null }
            ]
        },
        {
            id: 'zebra-browser-print',
            titulo: 'Impresión directa en 2 impresoras Zebra USB (sin PDF)',
            resumen: 'Configurar Zebra Browser Print en Windows para enviar etiquetas ZPL (100×60 mm y 50×30 mm) directo a dos Zebra ZD230 conectadas por USB.',
            categoria: 'Bultos y Etiquetas',
            vistas: ['view-etiquetas', 'view-bultos', 'view-movimientos', 'view-regularizacion'],
            version: '21.345',
            pasos: [
                { t: 'Instala y prepara Zebra Browser Print en el PC', x: 'Instala el driver USB de Zebra ZD230 y Zebra Browser Print en Windows. En la configuración de Zebra Browser Print deja desmarcado «Driver Search» para evitar impresoras duplicadas (USB + driver).', img: null },
                { t: 'Acepta el certificado local y autoriza el Visor una sola vez', x: 'Abre https://localhost:9101/available en Chrome o Edge y acepta el certificado local la primera vez. Al imprimir por primera vez desde https://sarinventario.web.app, autoriza el dominio en la ventana de «Accepted Hosts» de Zebra Browser Print (y permite acceso a red local si Chrome/Edge lo solicita).', img: null },
                { t: 'Asigna tus 2 Zebra y pega su etiqueta de identificación', x: 'En el modal de impresión (o en Impresión de etiquetas → «Configurar Zebras (USB)»), asigna qué serie USB lleva el rollo 100×60 mm (Zebra Grande) y cuál lleva 50×30 mm (Zebra Pequeña), ponles un alias claro y pulsa «Imprimir prueba / ID» para pegar esa etiqueta física encima de cada impresora.', img: null },
                { t: 'Previsualiza e imprime tandas mixtas en un solo clic', x: 'El modal de impresión muestra la vista previa real (con QR en 100×60 mm y navegación < 1 / N >). Si marcas Caja Principal en 100×60 e Interiores en 50×30 con ambas Zebras asignadas, Visor envía cada tamaño a su impresora automáticamente sin cambiar rollos. Si Browser Print no está disponible, el respaldo «Abrir PDF» queda siempre a un clic.', img: null }
            ]
        },

        // ---------------- DESPACHO Y PRÉSTAMOS ----------------
        {
            id: 'unidad-etiquetas-entrega',
            titulo: 'Solicitudes de insumos: pedir y etiquetar entrega',
            resumen: 'Pedir insumos en unidades o cajas desde el teléfono y etiquetar lo que se despacha al confirmar la entrega.',
            categoria: 'Despacho y Préstamos',
            vistaPrincipal: 'view-solicitudes-insumos',
            vistas: ['view-solicitudes-insumos', 'view-solicitud-insumos'],
            movil: true,
            version: '21.315',
            pasos: [
                { t: 'Al pedir: unidades o cajas', x: 'En «Pedir insumos» cada línea admite Unidades o Cajas con su equivalencia automática.', img: null, img390: 'unidad-etiquetas-entrega-1-m.webp' },
                { t: 'Al entregar: confirmar y etiquetar', x: 'En Solicitudes recibidas confirma la entrega y, si corresponde, abre el etiquetador precargado con las cajas a despachar (sin alterar stock).', img: 'unidad-etiquetas-entrega-2.webp' }
            ]
        },
        {
            id: 'prestamos-otorgados',
            titulo: 'Actas de entrega y Préstamos otorgados',
            resumen: 'Emitir actas de entrega o préstamos a otros centros, etiquetar en estado EMITIDA y seguir saldos pendientes de devolución.',
            categoria: 'Despacho y Préstamos',
            vistaPrincipal: 'view-actas-entrega',
            vistas: ['view-actas-entrega'],
            version: '21.340',
            pasos: [
                { t: 'Emite un acta de entrega o préstamo', x: 'En Actas de entrega toca «Emitir». Para prestar a otro centro sin contarlo como consumo, cambia Motivo a «Préstamo a otro centro» (solo admite productos con ficha y stock en sistema).', img: 'prestamos-otorgados-1.webp' },
                { t: 'Etiqueta antes de confirmar recepción', x: 'Con el acta en estado EMITIDA puedes presionar «Etiquetar» para abrir el selector unificado de Bultos precargado con lote, vencimiento y proveedor.', img: null },
                { t: 'Sigue lo pendiente y registra devoluciones', x: 'En la pestaña «Préstamos otorgados» ves prestado, devuelto y pendiente por centro. La devolución se registra en Ingresos sin OC → «Nos devuelven lo que prestamos».', img: 'prestamos-otorgados-4.webp' }
            ]
        },
        {
            id: 'reservas-bloqueo',
            titulo: 'Trazabilidad y bloqueo de stock reservado',
            resumen: 'Consultar qué acta reserva cada unidad, abrir el documento directo y liberar stock atómicamente al confirmar o anular.',
            categoria: 'Despacho y Préstamos',
            vistas: ['view-inventario', 'view-auditoria', 'view-actas-entrega'],
            version: '21.338',
            pasos: [
                { t: 'Consulta qué acta reserva las unidades', x: 'En Existencias y en Auditoría → Disponible haz clic sobre «Físico: X (Y res.)» o sobre «Res. Y» en el desglose de bodega. Verás folio, destinatario, fecha, lote y el botón «Ir al acta».', img: null },
                { t: 'Bloqueo operativo sobre lo reservado', x: 'Ningún traspaso, merma, ajuste negativo ni nueva acta puede consumir unidades reservadas. Si el disponible es 0 por reserva, las acciones de salida quedan deshabilitadas hasta confirmar o anular el acta.', img: null },
                { t: 'Liberación atómica e idempotente', x: 'Al anular un acta por confirmar, el stock reservado vuelve al disponible en una sola transacción con asiento LIBERA_RESERVA en el Kardex y desbloqueo inmediato en pantalla.', img: null }
            ]
        },

        // ---------------- AUDITORÍA Y ADMINISTRACIÓN ----------------
        {
            id: 'kardex-trazable',
            titulo: 'Kardex trazable e Historial por bodega y lote',
            resumen: 'Auditar cada movimiento con origen → destino, lote, efecto exacto en Contable y Disponible, bultos BUL y acceso directo a etiquetas.',
            categoria: 'Auditoría y Administración',
            vistaPrincipal: 'view-historial',
            vistas: ['view-historial', 'view-auditoria', 'view-inventario'],
            version: '21.343',
            pasos: [
                { t: 'Abre el Kardex desde Existencias, Auditoría o Historial', x: 'Desde cada producto puedes abrir su Kardex completo, o revisar todos los movimientos del sistema en la vista Historial (que además ofrece el botón «Etiquetas» en recepciones sin OC recientes).', img: null },
                { t: 'Filtra por bodega y por lote con saldo corrido exacto', x: 'En vista global («Todas las bodegas») los traspasos internos tienen efecto neto 0 mostrando Origen → Destino. Al filtrar una bodega aplican - en origen o + en destino; al filtrar un lote toman únicamente las unidades de ese lote.', img: null },
                { t: 'Trazabilidad de bultos, reservas y sobregiros', x: 'Cada fila detalla fecha/hora, bodega y ubicación origen → destino, bulto BUL, referencia/OC, efecto Contable y Disponible, saldo resultante y responsable.', img: null }
            ]
        },
        {
            id: 'rectificar-sobregiro',
            titulo: 'Rectificar sobregiro por conteo físico',
            resumen: 'Saldar sobregiros históricos sin OC ni guía pendiente confirmando el stock físico real con cuadre exacto en Kardex.',
            categoria: 'Auditoría y Administración',
            roles: ['admin', 'superadmin'],
            vistaPrincipal: 'view-auditoria',
            vistas: ['view-auditoria', 'view-salud-inventario'],
            version: '21.341',
            pasos: [
                { t: 'Abrir desde Auditoría o Monitor de Salud', x: 'Solo administradores pueden usar «Rectificar sobregiro» desde Auditoría → Contable, desde el desglose de Auditoría → Disponible o desde la Sección 5 (Sobregiros) del Monitor de Salud.', img: null },
                { t: 'Confirmar stock físico real y motivo obligatorio', x: 'Ingresa las unidades físicas reales contadas (nunca menos que el stock reservado por actas activas), escribe el motivo (mín. 10 caracteres) y confirma que no hay OC ni guía pendiente.', img: null },
                { t: 'Resultado atómico y cuadrado en Kardex', x: 'Deja el sobregiro en 0 sin crear lotes fantasma, ajusta el stock solo si difiere del sistema (conciliando bultos LPN) y graba REGULARIZA_SOBREGIRO cuadrando Contable, Disponible y por Lote.', img: null }
            ]
        },
        {
            id: 'monitor-salud',
            titulo: 'Monitor de Salud del Inventario (solo lectura)',
            resumen: 'Diagnóstico bajo demanda de cuadre ficha vs. lotes, reservas huérfanas, bultos LPN, catálogo #N/A y sobregiros con cobertura.',
            categoria: 'Auditoría y Administración',
            roles: ['admin', 'superadmin'],
            vistaPrincipal: 'view-salud-inventario',
            vistas: ['view-salud-inventario'],
            version: '21.339',
            pasos: [
                { t: 'Ejecutar diagnóstico bajo demanda', x: 'Abre Administración → Salud del inventario. Permanece en espera (0 lecturas/escrituras automáticas) hasta presionar «Ejecutar diagnóstico de salud».', img: null },
                { t: 'Revisar las 5 secciones y navegar directo a resolver', x: 'Audita ficha vs. lotes, reservas huérfanas/descuadradas, bultos LPN (excluyendo ANULADO), catálogo #N/A y sobregiros con cobertura inter-bodega, con enlaces directos a Kardex, Reservas, Bultos, Fusión o Traspasos.', img: null },
                { t: 'Exportar resultados para auditoría', x: 'Descarga todos los hallazgos en CSV o Excel sin modificar ningún documento en Firestore.', img: null }
            ]
        },
        {
            id: 'unir-duplicados',
            titulo: 'Unir fichas repetidas y #N/A multi-bodega',
            resumen: 'Vincular fichas provisionales #N/A a un producto oficial SAR-... preservando intacta la bodega física y los lotes de cada existencia, con Deshacer.',
            categoria: 'Auditoría y Administración',
            roles: ['admin', 'superadmin'],
            vistaPrincipal: 'view-duplicados',
            vistas: ['view-duplicados', 'view-salud-inventario'],
            version: '21.336',
            pasos: [
                { t: 'Unificar #N/A hacia producto oficial (multi-bodega)', x: 'En «Revisar productos parecidos» presiona «Unificar duplicado (#N/A → SAR-…)», elige el destino oficial y uno o más duplicados. La vista previa detalla qué fichas se fusionan en la misma bodega y cuáles adoptan la identidad oficial sin mover stock hacia Bodega Central.', img: null },
                { t: 'Consolidación segura y conservación de historial', x: 'Al confirmar en una sola transacción se conservan lotes, vencimientos, reservas, sobregiros y bultos LPN, guardando alias e IDs fusionados para que el Kardex unificado conserve la historia completa.', img: null },
                { t: 'Deshacer si hubo un error', x: 'Desde «Uniones recientes» puedes ejecutar «Deshacer» siempre que la ficha resultante no haya tenido movimientos posteriores.', img: null }
            ]
        }
    ];

    w.SAR_ManualCategorias = CATEGORIAS;
    w.SAR_ManualGuias = GUIAS;
    if (typeof module !== 'undefined' && module.exports) module.exports = { CATEGORIAS, GUIAS };
})(typeof window !== 'undefined' ? window : globalThis);
