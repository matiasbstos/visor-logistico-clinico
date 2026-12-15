/* ==========================================================================
   MANUAL DEL VISOR · CONTENIDO DE LAS GUÍAS (v21.315, DECISIONES 4.350)
   Solo datos. Toda función nueva agrega o actualiza su guía aquí (AGENTS.md, sección 4).
   Cada guía: id, titulo, resumen, vistas (ids de vista donde sale «¿Cómo se usa?»), movil (true si es de teléfono),
   pasos: [{ t: título corto, x: texto en lenguaje de bodega, img: 'archivo.webp' (en manual/img/), img390: opcional (teléfono) }].
   Las capturas salen de tests/fixtures/pasos/manual-*.json con tools/manual-capturas.js (datos de ejemplo).
   ========================================================================== */
(function (w) {
    'use strict';
    w.SAR_ManualGuias = [
        { id: 'ingresos-sin-oc', titulo: 'Ingresos sin OC', resumen: 'Recibir mercadería que llega sin orden de compra cargada: donación, préstamo, CENABAST, devolución.', vistas: ['view-movimientos'], pasos: [
            { t: 'Elige por qué entra', x: 'En «Ingresos sin OC» toca el motivo: préstamo de otro centro, nos devuelven lo prestado, donación, CENABAST o producto encontrado. Sin motivo no se puede seguir.', img: 'ingresos-sin-oc-1.webp' },
            { t: 'Completa el encabezado', x: 'Escribe proveedor, N° de guía y la bodega donde queda. Si el N° es de una OC que ya está en el Visor, el sistema te manda a recibirla en Seguimiento de OC.', img: 'ingresos-sin-oc-2.webp' },
            { t: 'Pistolea el producto', x: 'Lee el código de barras del fabricante o la etiqueta BUL. Si el código es nuevo, elige el producto una sola vez y queda asociado.', img: 'ingresos-sin-oc-3.webp' },
            { t: 'Pon lote, vencimiento y cantidad', x: 'Escribe lote y vencimiento (mes/año). Elige Unidades o Cajas. Si faltan menos de 90 días para vencer, el sistema avisa.', img: 'ingresos-sin-oc-4.webp' },
            { t: 'Control al recibir', x: '«Todo conforme» viene marcado. Si algo está mal (caja aplastada, por ejemplo) desmárcalo y cuenta qué pasó: queda anotado. El stock entra igual.', img: 'ingresos-sin-oc-5.webp' },
            { t: 'Revisa la lista y confirma', x: 'Abajo ves todos los productos de esta recepción. Si falta uno, agrégalo. Un solo botón «Confirmar recepción» lo guarda todo junto, o no guarda nada.', img: 'ingresos-sin-oc-6.webp' },
            { t: '¿Es este producto?', x: 'Si el producto no está con ese nombre en la bodega pero hay uno parecido (mismo ID de Mercado Público, mismo código de barras o nombre casi igual), el Visor pregunta «¿Es este producto?». Toca el que corresponde y lo que entra se suma a ese. Si de verdad es otro (otra medida, otra presentación), toca «Es un producto distinto» y escribe por qué: queda anotado en la ficha nueva.', img: null },
            { t: 'Listo', x: 'Sale el aviso con el número de ingreso. Después puedes imprimir las etiquetas BUL de las cajas.', img: 'ingresos-sin-oc-7.webp' }
        ] },
        { id: 'regularizacion', titulo: 'Regularización de stock', resumen: 'Etiquetar stock antiguo que ya está en bodega pero no tiene etiqueta.', vistas: ['view-regularizacion'], pasos: [
            { t: 'Abre Regularización', x: 'En Ingresos sin OC, pestaña «Regularización» (o menú Movimientos → Regularización de stock).', img: 'regularizacion-1.webp' },
            { t: 'Busca el producto', x: 'Escribe el nombre o el código. Mira lo que el sistema ya tiene de ese lote: «Ya etiquetado» y el saldo que falta etiquetar.', img: 'regularizacion-2.webp' },
            { t: 'Elige cómo está la caja', x: 'Caja cerrada, caja abierta o «Unidades sueltas (sin caja)». En sueltas se cuenta por unidad y sale una etiqueta por cada unidad.', img: 'regularizacion-3.webp' },
            { t: 'Cuenta y guarda', x: 'Escribe lo que realmente contaste. Al guardar se ofrece imprimir las etiquetas ahora o después; las recientes se pueden reimprimir.', img: 'regularizacion-4.webp' },
            { t: '¿Es este producto?', x: 'Si escribiste un nombre que no existe en esa bodega y hay uno parecido, el Visor pregunta «¿Es este producto?». Elige el que corresponde y se regulariza en esa ficha. Solo si es otro producto toca «Es un producto distinto» y explica por qué (10 letras o más).', img: null }
        ] },
        { id: 'ubicaciones-etiquetas', titulo: 'Ubicaciones y etiquetas', resumen: 'Crear muebles, repisas, cajones, bandejas y espacios con su código de barras; crear zonas de uso (enfermería).', vistas: ['view-bodegas'], pasos: [
            { t: 'Elige la bodega o crea una zona', x: 'En Bodegas → «Ubicaciones y etiquetas». Para un lugar que no es bodega (estación de enfermería) usa «Nueva zona de uso» y ponle nombre.', img: 'ubicaciones-etiquetas-1.webp' },
            { t: 'Crea con el asistente', x: 'Toca «Asistente para crear» y responde paso a paso: qué es (mueble bajo, mueble superior, estante con bandejas, cajonera u otro), su nombre, cuántas puertas tiene y cómo se divide por dentro (repisas, bandejas, cajones, espacios). Antes de crear ves la fórmula (Puerta 1, 2 · Repisa A, B · Bandeja 1, 2), un ejemplo con su código (ENF-M01-P2-RB-B3), el árbol completo y cuántas etiquetas salen. Las palabras se pueden cambiar.' },
            { t: 'O agrega un mueble a mano', x: 'En «Agregar a mano» elige tipo (mueble o estante), cuántas repisas y cajones lleva, y toca «Crear». El código se arma solo, por ejemplo ENF-M01-R2.', img: 'ubicaciones-etiquetas-2.webp' },
            { t: 'Agrega repisas, bandejas y espacios', x: 'En cada fila escribe cuántas quieres y toca «Agregar» (repisa, bandeja, espacio). También hay Puerta y Estante dentro del mueble.', img: 'ubicaciones-etiquetas-3.webp' },
            { t: 'Revisa el árbol', x: 'Cada ubicación se puede renombrar, anotar sus medidas (ancho, alto, fondo en cm, opcionales) y, si quieres, un «contenido habitual» corto (máx. 40 letras, ej. «Gasas y apósitos»). Ese texto sale en negrita bajo el nombre de la etiqueta; si lo dejas vacío no se imprime. Los códigos nunca se repiten ni se reutilizan.', img: 'ubicaciones-etiquetas-4.webp' },
            { t: 'Imprime las etiquetas', x: 'Marca las ubicaciones y toca «Etiquetas». La vista previa (100 × 60 mm) es igual al PDF para la Zebra: logo, el nombre del lugar en grande, la ruta corta, el código, un QR para la cámara del teléfono y el código de barras para la pistola.', img: 'ubicaciones-etiquetas-5.webp' }
        ] },
        { id: 'ubicar', titulo: 'Ubicar', resumen: 'Dejar productos en un mueble, repisa o bandeja leyendo con la pistola o la cámara del teléfono.', vistas: ['view-ubicar'], movil: true, pasos: [
            { t: 'Abre Ubicar', x: 'En el menú Movimientos → Ubicar, o con el acceso «Ubicar» del teléfono.', img: 'ubicar-1.webp', img390: 'ubicar-1-m.webp' },
            { t: 'Lee la ubicación', x: 'Pistolea la etiqueta del mueble, repisa o bandeja (o usa «Cámara»). Queda fija arriba; si lees otra, cambia.', img: 'ubicar-2.webp', img390: 'ubicar-2-m.webp' },
            { t: 'Lee el producto', x: 'Pistolea la caja (BUL), la unidad (UNI) o el código. Si el producto está en varias bodegas, elige de dónde sale (el que vence primero va arriba) o «No estaba en el stock».', img: 'ubicar-3.webp', img390: 'ubicar-3-m.webp' },
            { t: 'Pon cuántas dejas', x: 'Escribe las unidades y toca «Agregar a la lista». Cada lectura de lo mismo suma. Si ese producto ya tiene máximo en ese lugar, pregunta «¿Cuántas hay ahora antes de dejar?»: es opcional; si lo dejas vacío, Ubicar funciona como siempre.', img: 'ubicar-4.webp', img390: 'ubicar-4-m.webp' },
            { t: 'Toca «Ubicar»', x: 'Se guardan todos los productos de la lista. Sale el aviso verde con cuántos quedaron en esa ubicación.', img: 'ubicar-5.webp', img390: 'ubicar-5-m.webp' }
        ] },
        { id: 'contar-reponer', titulo: 'Contar y reponer', resumen: 'Contar lo que queda en un mueble; lo que falta queda como consumo y se pide para volver al máximo.', vistas: ['view-punto-uso'], movil: true, pasos: [
            { t: 'Abre y lee la ubicación', x: 'Menú Movimientos → «Contar y reponer», o el acceso del teléfono. En la pestaña «Contar ubicación» pistolea la etiqueta del lugar. El sistema NO te muestra lo esperado: cuenta lo que ves.', img: 'contar-reponer-1.webp', img390: 'contar-reponer-1-m.webp' },
            { t: 'Cuenta los productos', x: 'Pistolea cada producto (suma 1 por lectura) o escribe la cantidad. Si hay algo que no esperábamos, se agrega. Aquí contar es obligatorio: «Revisar» no se activa hasta contar todo. Si no hay, escribe 0.', img: 'contar-reponer-2.webp', img390: 'contar-reponer-2-m.webp' },
            { t: 'Revisa', x: 'Toca «Revisar»: ves esperado, contado y diferencia. Si falta, el motivo por defecto es «Consumo». Puedes cambiar el máximo del producto.', img: 'contar-reponer-3.webp', img390: 'contar-reponer-3-m.webp' },
            { t: 'Confirma', x: 'El faltante se descuenta como consumo y se crea UNA solicitud de reposición por zona y día, con lo que falta para llegar al máximo.', img: 'contar-reponer-4.webp', img390: 'contar-reponer-4-m.webp' },
            { t: 'Repón cuando llegue', x: 'En la pestaña «Reponer» lee la ubicación y el producto despachado, pon la cantidad y toca «Reponer». No deja si el producto o lote no es el despachado.', img: null },
            { t: 'Avisos al leer la ubicación', x: 'Si bodega pidió recontar esa ubicación, lo verás arriba: cuéntala de nuevo y el aviso se cierra. «Ubicado sin respaldo» significa que lo ubicado de un lote es más que su stock: no se corrige solo; revisa el stock o avisa a bodega.', img: null },
            { t: 'Salidas y ubicaciones', x: 'Actas, préstamos, transferencias, solicitudes y ajustes que sacan stock de una zona de uso bajan también lo ubicado (primero el lote que vence antes; nunca queda negativo). En una bodega normal no: ahí lo ubicado solo baja al contar. Un sobrante aprobado se suma a la ubicación donde se contó; mientras espera aprobación, ese producto no se puede volver a contar ahí. Bodega puede «Pedir reconteo» en la solicitud de reposición sin tocar el stock.', img: null }
        ] },
        { id: 'prestamos-otorgados', titulo: 'Préstamos otorgados', resumen: 'Prestar insumos a otro centro y seguir lo que falta por devolver.', vistas: ['view-actas-entrega'], pasos: [
            { t: 'Crea un acta de entrega', x: 'En Actas de entrega toca «Emitir».', img: 'prestamos-otorgados-1.webp' },
            { t: 'Motivo: Préstamo a otro centro', x: 'Cambia el Motivo de «Entrega» a «Préstamo a otro centro». Así no cuenta como consumo.', img: 'prestamos-otorgados-2.webp' },
            { t: 'Elige el centro y los productos', x: 'El centro es obligatorio. Solo se prestan productos con ficha y stock en el sistema.', img: 'prestamos-otorgados-3.webp' },
            { t: 'Mira lo pendiente', x: 'Pestaña «Préstamos otorgados»: por centro, producto, lote y acta ves prestado, devuelto y pendiente.', img: 'prestamos-otorgados-4.webp' },
            { t: 'Cuando devuelven', x: 'La devolución se registra en Ingresos sin OC, motivo «Nos devuelven lo que prestamos».', img: null }
        ] },
        { id: 'existencias-lote-oc', titulo: 'Existencias: vista por producto, desglose y búsqueda', resumen: 'Ver cada producto en una sola fila con su stock Contable y Disponible, expandir el desglose por bodega y lote, y buscar por nombre, lote u orden de compra.', vistas: ['view-inventario'], pasos: [
            { t: 'Una fila por producto maestro', x: 'En Existencias ves cada producto en una sola fila con su código SAR, su stock Contable, su stock Disponible (suma del disponible de cada bodega) y en cuántas bodegas y lotes tiene presencia. Si filtras por una bodega específica, los totales muestran solo esa bodega.', img: null },
            { t: 'Expande el desglose', x: 'Toca «Ver desglose» para ver cada bodega, ubicación física (estante/rack), lote, vencimiento (orden FEFO), fecha de ingreso (FIFO), proveedor, Contable y Disponible. Si necesitas revisar lotes agotados, activa «Mostrar lotes/bodegas en 0».', img: null },
            { t: 'Elige cómo buscar', x: 'Arriba del buscador de Existencias hay tres opciones: Nombre, Lote u Orden de compra.', img: 'existencias-lote-oc-1.webp' },
            { t: 'Busca por lote', x: 'Escribe el lote (da lo mismo mayúsculas, guiones o puntos). Con 3 o más caracteres busca parecidos.', img: 'existencias-lote-oc-2.webp' },
            { t: 'Busca por orden de compra', x: 'Escribe el N° de la OC o solo parte de él (por ejemplo 1030).', img: 'existencias-lote-oc-3.webp' },
            { t: 'Abre el detalle del producto', x: 'Toca «Detalle del producto».', img: 'existencias-lote-oc-4.webp' },
            { t: 'Mira «Llegadas por lote»', x: 'Por cada lote: cuándo llegó, con qué OC y de qué proveedor. La OC es un enlace a Seguimiento de OC.', img: 'existencias-lote-oc-5.webp' }
        ] },
        { id: 'otra-guia', titulo: 'Recibir otra guía con la OC cerrada', resumen: 'Llegó otra guía de despacho de una orden que ya estaba cerrada o completa.', vistas: ['view-seguimiento-oc'], pasos: [
            { t: 'Abre la orden', x: 'En Seguimiento de OC busca la orden y ábrela.', img: 'otra-guia-1.webp' },
            { t: 'Toca «Recibir otra guía»', x: 'Sale en el aviso de siguiente paso cuando la orden está cerrada o sin pendientes. No reabre la orden.', img: 'otra-guia-2.webp' },
            { t: 'Lee la guía y recibe', x: 'El N° de guía es obligatorio. Si esa guía ya se recibió en esta orden, el sistema no la repite. Si llega de más, queda anotado «de más».', img: 'otra-guia-3.webp' }
        ] },
        { id: 'unidad-etiquetas-entrega', titulo: 'Unidad al pedir y etiquetas al entregar', resumen: 'Pedir en unidades o en cajas, y etiquetar lo que se entrega.', vistas: ['view-solicitudes-insumos', 'view-solicitud-insumos'], pasos: [
            { t: 'Al pedir: unidades o cajas', x: 'En la página «Pedir insumos», cada línea del pedido tiene Unidades o Cajas. Con cajas ves la equivalencia en unidades.', img: null, img390: 'unidad-etiquetas-entrega-1-m.webp' },
            { t: 'Al entregar: confirma', x: 'En Solicitudes recibidas, toca «Confirmar entrega».', img: 'unidad-etiquetas-entrega-2.webp' },
            { t: '¿Cómo va empacado?', x: 'Revisa cajas y unidades por caja (vienen de la ficha) y toca «Imprimir etiquetas». Se abre el editor de etiquetas ya lleno.', img: 'unidad-etiquetas-entrega-3.webp' },
            { t: 'Nota', x: 'Esto solo crea etiquetas: el stock no cambia. Si el producto y lote ya tiene etiqueta, aparece «Ya tiene etiqueta».', img: null }
        ] },
        { id: 'tendencias-consumo', titulo: 'Tendencias de consumo', resumen: 'Ver cuánto se usa cada insumo, cuántos días dura en cada ubicación y cuánto comprar; bajar el contable y el disponible en Excel.', vistas: ['view-tendencias', 'view-auditoria'], pasos: [
            { t: 'Abre Tendencias de consumo', x: 'Menú Inventario → «Tendencias de consumo». Elige el período (30, 60 o 90 días) y, si quieres, la bodega, la zona o la ubicación.', img: null },
            { t: 'Busca el producto', x: 'Escribe el nombre y elígelo de la lista. Ves cuánto se consumió, el promedio al día, el gráfico por semana y cuántos días alcanza lo disponible.', img: null },
            { t: 'Cuánto dura en cada ubicación', x: 'Por cada ubicación: desde que se repone hasta el conteo que la deja en 0 (o hasta la siguiente reposición). Ejemplo: el limpiador de piso repuesto el lunes que al jueves ya no está = dura 3 días. Para que se mida, cuenta y repón con «Contar y reponer».', img: null },
            { t: 'Cuánto comprar', x: 'Arriba pon para cuántos días compras (30, 60 o 90, o escribe otro) y los días de seguridad (7 por defecto). Sugerido = consumo al día × días + seguridad − disponible − lo que viene en camino en las OC.', img: null },
            { t: 'Todos los productos', x: 'La tabla de abajo trae todos los productos. Toca un encabezado para ordenar; por defecto salen primero los que se acaban antes. «Exportar a Excel» baja la tabla completa.', img: null },
            { t: 'Contable y disponible en Excel', x: 'En Auditoría → Disponible, «Excel contable y disponible» baja un archivo con dos hojas, con subtotal por bodega y total. El CSV sigue disponible al lado.', img: null }
        ] },
        { id: 'unir-duplicados', titulo: 'Unir fichas repetidas y #N/A multi-bodega', resumen: 'Juntar fichas repetidas o vincular provisionales #N/A a un producto oficial SAR-... sin mover stock entre bodegas y con vuelta atrás.', vistas: ['view-duplicados', 'view-salud-inventario'], pasos: [
            { t: 'Unificar #N/A hacia producto oficial (multi-bodega)', x: 'En «Revisar productos parecidos» toca «Unificar duplicado (#N/A → SAR-…)». Elige el producto destino oficial (con código SAR-…) y uno o más duplicados o #N/A. Toca «Ver vista previa» para confirmar por cada bodega qué fichas se consolidan y cuáles adoptan la identidad oficial sin mover unidades de su bodega.', img: null },
            { t: 'Encuentra un repetido en la misma bodega', x: 'En «Revisar productos parecidos» (o en Salud del inventario, o en el aviso de Actas de entrega) busca el grupo. Si las fichas están en la misma bodega aparece el botón «Unir». Productos con números o tallas distintas (250 y 200 mL, talla M y L) nunca se agrupan.', img: null },
            { t: 'Compara las fichas', x: 'Se abren lado a lado (en el teléfono, una bajo otra): nombre, ID de Mercado Público, código SAR, stock, lotes y vencimientos, cuántos movimientos tiene y el último, y las actas y solicitudes que la usan. Una viene marcada «Sugerida» y dice por qué; es solo una ayuda.', img: null },
            { t: 'Elige cuál queda', x: 'Marca «Queda esta» en la ficha correcta. Ejemplo: una tiene el ID de Mercado Público con 5 unidades y otra tiene 20 sin ID: puedes dejar la del ID; igual recibe las 20 y hereda el código SAR y los nombres de la otra.', img: null },
            { t: 'Revisa el resumen y une', x: 'Abajo ves «Stock antes 5 + 20 = después 25», los lotes y qué hereda. Toca «Unir». Todo se guarda junto o no se guarda nada. Las otras fichas no se borran: quedan marcadas como unidas, en 0, y ya no salen en las listas.', img: null },
            { t: 'Si te equivocaste, deshaz', x: 'En «Uniones recientes» toca «Deshacer»: cada ficha vuelve a su stock y las actas, solicitudes, cajas y ubicaciones vuelven como estaban. Si la ficha que quedó ya tuvo movimientos (una entrega, un ingreso), no se puede deshacer y el Visor explica por qué: corrige con un ajuste o un traspaso.', img: null }
        ] },
        { id: 'etiqueta-recepcion', titulo: 'Etiqueta con fecha de recepción', resumen: 'Qué trae la etiqueta de caja y cómo imprimirla.', vistas: ['view-bultos'], pasos: [
            { t: 'Abre Bultos y etiquetas', x: 'Menú Bodegas → Bultos y etiquetas. Elige la caja.', img: 'etiqueta-recepcion-1.webp' },
            { t: 'Mira la vista previa', x: 'Arriba dice «RECIBIDO dd-mm-aaaa»; abajo, la línea «OC · REC · proveedor». Todo va en negrita para que la Zebra lo imprima bien.', img: 'etiqueta-recepcion-2.webp' }
        ] },
        { id: 'kardex-trazable', titulo: 'Kardex trazable e Historial por bodega y lote', resumen: 'Seguir cada movimiento de un producto con origen, destino, lote, efecto Contable/Disponible y bulto BUL.', vistas: ['view-historial', 'view-auditoria', 'view-inventario'], pasos: [
            { t: 'Abre el Kardex desde Existencias o Auditoría', x: 'En Existencias o en Auditoría → Disponible pulsa «Kardex» (o el nombre del producto para ir a Contable). También puedes revisar todos los movimientos en la pantalla Historial.', img: null },
            { t: 'Filtra por bodega y por lote', x: 'En vista global («Todas las bodegas») los traspasos internos muestran Origen → Destino con efecto neto 0 en el total. Al elegir una bodega, el traspaso suma (+) si entró o resta (-) si salió. Al filtrar por lote en movimientos con varios lotes, el Kardex toma solo las unidades de ese lote.', img: null },
            { t: 'Revisa el bulto y el efecto en saldos', x: 'Cada fila muestra fecha y hora exacta, bodega y ubicación origen → destino, bulto escaneado (BUL-…), referencia u orden de compra, efecto en Contable y Disponible, saldo resultante y responsable.', img: null }
        ] },
        { id: 'etiqueta-lpn-traspasos', titulo: 'Etiqueta única LPN (BUL) y traspasos con pistola', resumen: 'Etiqueta reutilizable entre bodegas y carga automática al escanear un bulto en Transferencias o Ubicar.', vistas: ['view-transferencias', 'view-bultos', 'view-ubicar'], pasos: [
            { t: 'Etiqueta LPN válida en cualquier bodega', x: 'Cada etiqueta BUL muestra el código SAR, producto, lote, vencimiento, proveedor, código de barras y QR. La bodega no se imprime por defecto (solo si marcas «Incluir bodega actual en etiqueta»), para que la etiqueta siga sirviendo después de cualquier traspaso.', img: null },
            { t: 'Pistolea en Transferencias sin elegir origen antes', x: 'Al abrir Transferencias puedes escanear de inmediato un BUL: el sistema detecta su bodega actual y ubicación, fija el origen y carga producto y lote. No se permite mezclar en el mismo traspaso un bulto que figura en otra bodega.', img: null },
            { t: 'Traspaso completo vs parcial y reubicación', x: 'Si trasladas el saldo completo del bulto, el BUL pasa a la bodega destino y queda registrado en su historial y en el Kardex. Si trasladas solo algunas unidades, el bulto permanece en origen con el saldo descontado. Al ubicar un BUL en un estante desde Ubicar, su ubicación actual se actualiza de inmediato.', img: null }
        ] },
        { id: 'reservas-bloqueo', titulo: 'Trazabilidad y bloqueo de stock reservado', resumen: 'Ver qué acta reserva el stock, ir directo al documento y desbloquearlo al confirmar o anular.', vistas: ['view-inventario', 'view-auditoria', 'view-actas-entrega'], pasos: [
            { t: 'Consulta qué acta reserva las unidades', x: 'En Existencias y en Auditoría → Disponible, haz clic sobre «Físico: X (Y res.)» o sobre «Res. Y» en el desglose de bodega. Se abrirá el detalle con el folio del acta, destinatario, fecha, lote y el botón «Ir al acta».', img: null },
            { t: 'Bloqueo de seguridad sobre lo reservado', x: 'Mientras haya stock reservado por actas por confirmar, ningún traspaso, merma, ajuste negativo o nueva acta puede tocar esas unidades. Si el disponible llega a 0 por reserva, las acciones de salida quedan bloqueadas hasta confirmar la entrega o anular el acta.', img: null },
            { t: 'Desbloqueo automático al anular o confirmar', x: 'Al anular un acta por confirmar (Botón Eliminar acta), el stock reservado vuelve de inmediato al disponible con el registro LIBERA_RESERVA en el Kardex y Existencias se desbloquea al instante.', img: null }
        ] },
        { id: 'monitor-salud', titulo: 'Monitor de Salud del Inventario (solo lectura)', resumen: 'Diagnóstico bajo demanda de descuadres ficha vs lotes, reservas huérfanas, bultos LPN, catálogo #N/A y sobregiros con cobertura.', vistas: ['view-salud-inventario'], pasos: [
            { t: 'Ejecutar diagnóstico bajo demanda', x: 'Abre Administración → Salud del inventario. La pantalla permanece en espera y no realiza escrituras ni análisis automáticos hasta que presiones «Ejecutar diagnóstico de salud».', img: null },
            { t: 'Revisar las 5 secciones y actuar directo', x: 'Explora las 5 secciones (Cuadre ficha vs lotes, Reservas huérfanas, Bultos LPN, Catálogo #N/A y Sobregiros con cobertura). Cada hallazgo enlaza al módulo correspondiente (Ver Kardex, Ver reservas, Abrir Bultos, Unificar duplicados o Transferencias).', img: null },
            { t: 'Exportar hallazgos para auditoría', x: 'Usa los botones Exportar CSV o Exportar Excel en la cabecera de resultados para descargar el detalle completo sin modificar ningún registro de Firestore.', img: null }
        ] }
    ];
})(window);
