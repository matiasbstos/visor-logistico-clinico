/* ==========================================================================
   MANUAL DEL VISOR · CONTENIDO (v21.366, DECISIONES 4.350 / 4.374 / 4.397)
   Solo datos. Toda función nueva actualiza su guía o agrega una aquí (AGENTS.md, sección 4).
   Cómo se escribe: primero lo que la persona gana («ofrece», 2 o 3 frases), después los pasos (hasta 6, de dos o tres frases cada uno).
   Palabras de bodega; los términos técnicos van en «claves» para que el buscador los encuentre, no en el texto.
   Esquema: id (único), titulo, resumen (una frase), categoria (nombre de un área), ofrece [2-3], claves (opcional), roles (opcional: ['admin','superadmin']),
     vistaPrincipal (única por vista para «¿Cómo se usa?»), vistas (relacionadas), version (no se muestra), movil,
     pasos: [{ t, x, img?: 'archivo.webp', img390?: 'archivo-m.webp' }].
   Las capturas salen de tests/fixtures/pasos/*.json con tools/manual-capturas.js (datos de ejemplo).
   ========================================================================== */
(function (w) {
    'use strict';
    /* Áreas: lo que ofrece el Visor, dicho como lo que la persona necesita hacer. */
    const AREAS = [
        { n: 'Comprar y seguir órdenes', x: 'Saber en qué va cada orden, qué correo falta responder y quién se atrasó.', i: 'ph-shopping-cart-simple' },
        { n: 'Recibir productos', x: 'Ingresar lo que llega, con o sin orden de compra.', i: 'ph-tray-arrow-down' },
        { n: 'Encontrar y ordenar', x: 'Ver cuánto queda, dónde está y qué vence primero.', i: 'ph-magnifying-glass' },
        { n: 'Entregar y prestar', x: 'Responder solicitudes, entregar con acta y mover entre bodegas.', i: 'ph-truck' },
        { n: 'Etiquetar', x: 'Crear, imprimir y leer las etiquetas de cajas y muebles.', i: 'ph-tag' },
        { n: 'Contar y cuadrar', x: 'Contar, reponer y corregir diferencias.', i: 'ph-clipboard-text' }
    ];
    const CATEGORIAS = AREAS.map(a => a.n);
    const ADM = ['admin', 'superadmin'];

    /* Puesta en marcha de lo nuevo: pocas tareas, en orden. Se marca a mano y queda en el equipo de cada persona. */
    const PUESTA = {
        id: 'compras-correos', titulo: 'Empieza con lo nuevo de compras', roles: ADM,
        resumen: 'Cinco tareas para dejar andando los correos, las órdenes y los proveedores.',
        etapas: [
            { n: 'Primero, una sola vez', t: [
                { id: 'conectar', t: 'Conecta el correo de compras', x: 'En Bitácora de órdenes, «Configurar» entrega el código listo. Se pega en la cuenta de compras y se ejecuta «instalar».', vista: 'view-bitacora-oc', guia: 'conectar-correo' }] },
            { n: 'La primera semana', t: [
                { id: 'ordenar', t: 'Ordena los correos que ya están', x: 'Revisa «Ahora» y corrige la prioridad de los que no correspondan. Lo que ya se hizo, márcalo «Resuelto».', vista: 'view-correos', guia: 'correos-por-atender' },
                { id: 'orden', t: 'Abre una orden atrasada', x: 'Mira su recorrido y lo último que avisó el proveedor.', vista: 'view-seguimiento-oc', guia: 'seguimiento-oc' },
                { id: 'contactos', t: 'Confirma los contactos nuevos', x: 'Los correos y teléfonos encontrados quedan sin confirmar hasta que tú los apruebes.', vista: 'view-proveedores', guia: 'proveedores-correo' }] },
            { n: 'Desde ahora, cada mañana', t: [
                { id: 'rutina', t: 'Campana, «Ahora» y «Te respondieron»', x: 'Con esas tres cosas sabes qué no puede esperar. El resto está ordenado por fecha.', vista: 'view-correos', guia: 'correos-por-atender' }] }
        ]
    };

    const GUIAS = [
        // ---------------- COMPRAR Y SEGUIR ÓRDENES ----------------
        {
            id: 'seguimiento-oc', titulo: 'Seguir una orden de compra', categoria: 'Comprar y seguir órdenes', version: '21.374',
            resumen: 'En qué va cada orden y qué toca hacer ahora.',
            ofrece: ['Lo atrasado aparece primero.', 'Cada orden muestra su recorrido completo, con fechas.', 'Las fechas y la multa se calculan con la orden y los correos.'],
            claves: 'OC adjuntos archivos correo seguimiento estado plazo prórroga nuevo plazo multa atraso fecha estimada bitácora comentario recepción conforme PDF discrepancia incidencia',
            vistaPrincipal: 'view-seguimiento-oc', vistas: ['view-seguimiento-oc'],
            pasos: [
                { t: 'Ingresa la orden', x: 'Con «Ingresar desde PDF» el Visor lee la orden, busca los demás archivos en el correo y completa plazos y aceptación. Revisa, cambia o quita lo que no corresponda antes de guardar.' },
                { t: 'Abre una orden', x: 'Los números y las pestañas de arriba filtran la lista. Al abrir una orden, al lado de su número está el botón de lo que toca ahora; «Más» tiene lo demás.', img: 'seguimiento-oc-1.webp' },
                { t: 'Mira el resultado y las fechas', x: 'La primera frase dice si va a tiempo, si está atrasada o si hay multa que ver. Bajo el recorrido están las fechas que debe cumplir y de dónde salen.' },
                { t: 'Si pidieron más tiempo', x: 'El Visor busca el pedido y la respuesta en los correos. Si se aceptó, cuenta el atraso desde la nueva fecha: revisa los respaldos y toca «Confirmar nuevo plazo». Si nadie respondió, sigue el plazo original. También puedes registrarlo en «Más».' },
                { t: 'Recepción conforme por Gmail', x: 'Si la mandaste desde Gmail, aparece arriba con su fecha. «Anotar en la orden» la deja guardada para que no se vuelva a pedir.' },
                { t: 'Comenta y revisa lo que ha pasado', x: '«Todo lo que ha pasado» reúne correos, registros y comentarios, por fecha. Escribe el tuyo ahí mismo, con archivos o aviso por correo. «Actualizar» busca correos en el momento.' }
            ]
        },
        {
            id: 'oxigeno-cilindros', titulo: 'Cilindros de oxígeno que llegan y se van', categoria: 'Comprar y seguir órdenes', version: '21.375',
            resumen: 'Anota la hoja del proveedor junto con la guía o factura.',
            ofrece: ['La factura y los cilindros se guardan de una vez.', 'Cada código te dice si ya existe y cómo figura hoy.', 'Al terminar salen las etiquetas de los que llegaron.'],
            claves: 'oxígeno balón cilindro recarga control de envases precinto etiqueta vacío lleno guía factura proveedor',
            vistaPrincipal: 'view-oxigeno', vistas: ['view-oxigeno'],
            pasos: [
                { t: 'Ingresa la guía o factura', x: 'En «Facturación y Presupuesto», toca «Ingresar Factura / Guía». Si todavía no tienes el documento, usa «Llegada de cilindros» en «Balones y Préstamos».' },
                { t: 'Copia los que llegan', x: 'Pon la cantidad de la hoja y qué envase es. Después escribe o escanea cada código, o pega varios. Parten como llenos; cambia el estado si alguno viene vacío.' },
                { t: 'Copia los que se van', x: 'Los vacíos que ya están en el SAR aparecen como botones: toca los que se lleva el proveedor. Marca «Del SAR» si el cilindro es propio.' },
                { t: 'Revisa los avisos', x: 'En rojo hay que corregir o quitar. En café, revisa: puede ser un código mal copiado que se parece a otro.' },
                { t: 'Guarda e imprime', x: 'Se guarda todo junto. Después toca «Etiquetas» y «Recepción conforme»: el acta sale llena con los cilindros llenos, y el correo va con el acta y el PDF de la guía o factura.' }
            ]
        },
        {
            id: 'oxigeno-etiquetas', titulo: 'Etiquetas de los cilindros de oxígeno', categoria: 'Comprar y seguir órdenes', version: '21.376',
            resumen: 'Crea, reimprime, anula o cambia el precinto de un cilindro.',
            ofrece: ['Cada cilindro muestra el folio de la etiqueta que vale hoy.', 'Una etiqueta anulada guarda el motivo, quién la anuló y cuál la reemplazó.', 'Avisa si un cilindro tiene dos etiquetas o una con otro número.'],
            claves: 'oxígeno balón cilindro precinto etiqueta folio PO anular reimprimir cambiar nueva despegada rota zebra',
            vistas: ['view-oxigeno'],
            pasos: [
                { t: 'Abre «Etiquetas»', x: 'Está en Oxígeno, al lado de «Balones y Préstamos». Busca por número de serie o por folio.' },
                { t: 'Si falta, créala', x: 'En «Sin etiqueta» toca «Crear etiqueta». Si no tienes la impresora, toca «Imprimir después»: queda en «Por imprimir» y sale desde cualquier computador.' },
                { t: 'Si se borró, reimprímela', x: '«Reimprimir» saca la misma etiqueta con el mismo folio y la última fecha de carga.' },
                { t: 'Si se perdió o quedó mal, cámbiala', x: '«Cambiar por una nueva» pide el motivo, anula la anterior y deja lista la nueva para imprimir.' },
                { t: 'Si ya no va, anúlala', x: '«Anular» también pide el motivo. El cilindro no cambia y ese folio no se vuelve a usar. Despega la etiqueta.' },
                { t: 'Revisa los avisos', x: 'En «Por revisar» salen las repetidas, las que dicen otro número y las que no tienen cilindro.' }
            ]
        },
        {
            id: 'correos-por-atender', titulo: 'Correos por atender', categoria: 'Comprar y seguir órdenes', version: '21.366', roles: ADM,
            resumen: 'La bandeja de compras ordenada por lo que hay que hacer.',
            ofrece: ['Sabes qué te piden y para cuándo, sin abrir cada correo.', 'Te avisa cuando responden algo que preguntaste.', 'Lo informativo queda aparte y no molesta.'],
            claves: 'notificación aviso sonido minimizado campana prioridad Eisenhower urgente importante bandeja Gmail responder resumen diario',
            vistaPrincipal: 'view-correos', vistas: ['view-correos', 'view-seguimiento-oc'],
            pasos: [
                { t: 'Empieza por «Ahora»', x: 'Eso es para hoy. Después vienen «Con fecha», «Respuesta rápida» y «Puede esperar», que dan más días.', img: 'correos-1.webp' },
                { t: 'Abre el correo', x: 'Al lado ves qué piden y la conversación. «Responder en Gmail» abre esa misma conversación; el Visor no envía la respuesta.' },
                { t: 'Marca cómo quedó', x: '«Resuelto» lo saca de la lista, «Espero a otro» lo deja en seguimiento y «Recordar mañana» lo trae de vuelta. Si llega un correo nuevo, vuelve solo.' },
                { t: 'Corrige o busca', x: 'La prioridad es una sugerencia: puedes cambiarla, poner otra fecha o dejar una nota. Para encontrar uno, escribe la orden, el proveedor o una palabra. «Buscar ahora» no espera los 15 minutos.' },
                { t: 'Activa el aviso en tu computador', x: 'Toca «Avisarme en este equipo» y acepta el permiso. Suena y aparece aunque Chrome esté minimizado, mientras el Visor siga abierto en una pestaña. La sesión se cierra tras 2 horas sin uso y ahí dejan de llegar. Se activa en cada computador.' },
                { t: 'Recibe el resumen de la mañana', x: 'Cerca de las 08:30 de los días hábiles llega un correo corto: cuántos son para hoy, de quién y qué piden. Lo demás va solo contado y se revisa en el Visor. Si no hay nada pendiente, no llega.' }
            ]
        },
        {
            id: 'proveedores-correo', titulo: 'Contactos de proveedores', categoria: 'Comprar y seguir órdenes', version: '21.366',
            resumen: 'El correo, el teléfono y el ejecutivo de cada proveedor, en un solo lugar.',
            ofrece: ['Se arma solo con las órdenes y los correos.', 'Ningún dato nuevo se da por bueno sin que lo confirmes.'],
            claves: 'directorio RUT ejecutivo teléfono Gmail',
            vistaPrincipal: 'view-proveedores', vistas: ['view-proveedores', 'view-seguimiento-oc'],
            pasos: [
                { t: 'Busca el proveedor', x: 'En Comprar y seguir órdenes → Proveedores, por nombre, RUT, correo, teléfono o número de orden.' },
                { t: 'Confirma los datos nuevos', x: 'Lo encontrado en un correo dice de dónde salió y cuándo. Confírmalo, corrígelo o descártalo. Lo descartado no vuelve a aparecer y lo escrito a mano no se reemplaza.' },
                { t: 'Úsalo desde la orden', x: 'Al abrir una orden, «Contacto del proveedor» muestra sus datos y el enlace a su ficha.' }
            ]
        },
        {
            id: 'conectar-correo', titulo: 'Conectar el correo de compras', categoria: 'Comprar y seguir órdenes', version: '21.366', roles: ADM,
            resumen: 'Se hace una vez y deja el correo revisándose solo.',
            ofrece: ['El Visor lee los correos de las órdenes cada 15 minutos.', 'No responde ni borra nada; solo envía el resumen de la mañana.'],
            claves: 'script Apps Script bitácora clave token instalar implementar configurar',
            vistaPrincipal: 'view-bitacora-oc', vistas: ['view-bitacora-oc'],
            pasos: [
                { t: 'Copia el código', x: 'En Comprar y seguir órdenes → Bitácora de órdenes toca «Configurar» y después «Copiar el código del script». Ya trae las claves puestas: no lo compartas.' },
                { t: 'Pégalo en la cuenta de compras', x: 'Con la cuenta compras.sar abre script.google.com, entra al proyecto y reemplaza todo el código por el nuevo.' },
                { t: 'Ejecuta «instalar»', x: 'Google pide permisos la primera vez. Acéptalos con la cuenta de compras.' },
                { t: 'Publica la versión', x: 'Implementar → Administrar implementaciones → Editar → Nueva versión → Implementar. La dirección no cambia. Después vuelve a «Configurar» en el Visor y toca «Guardar y revisar».' },
                { t: 'Mira cómo llega el resumen', x: 'En el script elige «probarResumen» y toca «Ejecutar». Llega una prueba solo a compras.sar, sin esperar a mañana.' },
                { t: 'Comprueba', x: 'Vuelve a Correos por atender y toca «Buscar ahora». Arriba debe decir que se revisó recién.' }
            ]
        },
        {
            id: 'atraso-multa', titulo: 'Un proveedor se atrasó', categoria: 'Comprar y seguir órdenes', version: '21.380',
            resumen: 'Revisa un atraso paso a paso, prepara los correos y sigue la multa hasta el cierre.',
            ofrece: [
                'Lo que haces tú: confirmas cuándo llegó la carga y si vino completa, copias los correos y confirmas cada decisión.',
                'Lo que hace el Visor: busca fechas, plazos y reglas en la orden, los correos y los archivos, calcula el monto y avisa si hay contradicciones.'
            ],
            claves: 'multa TDR circular protocolo descargos informe técnico plazo fuera de plazo Mercado Público avisar notificación Jurídica',
            vistas: ['view-seguimiento-oc'],
            pasos: [
                { t: 'Abre «Proceder a la multa»', x: 'En la ficha de la orden atrasada toca el botón de arriba. Si ya la habías empezado, se abre directo en el paso que te toca.' },
                { t: 'Lo que haces tú: confirma la llegada', x: 'Mira cada guía y sus cantidades. Si todo calza toca «Sí, llegó así»; si falta algo toca «Corregir».' },
                { t: 'Lo que hace el Visor: revisa los papeles', x: 'Busca la fecha en que aceptó, el plazo ofrecido, si pidió más tiempo y la regla de cobro. Si dos documentos se contradicen o no corresponde cobrar, te lo muestra con respaldo.' },
                { t: 'Acta, firma y visto bueno', x: 'Copia los correos listos para Contabilidad, Mariel y la Dirección. El Visor reconoce las respuestas en tu correo, pero nunca envía ni firma solo.' },
                { t: 'Avisar y esperar respuesta', x: 'Con el acta, la firma y el visto bueno listos, copia el correo de aviso para el proveedor. El proveedor tiene 5 días hábiles para responder.' },
                { t: 'Envío a Jurídica y cierre', x: 'Pasado el plazo, copia el informe para Jurídica, anota si aplica o se desestima y cierra cuando se pague o descuente.' }
            ]
        },
        {
            id: 'otra-guia', titulo: 'Llegó otra guía y la orden ya estaba cerrada', categoria: 'Comprar y seguir órdenes', version: '21.315',
            resumen: 'Recibir una guía más sin volver a abrir la orden.',
            ofrece: ['La orden sigue cerrada.', 'La misma guía no se puede recibir dos veces.'],
            vistas: ['view-seguimiento-oc'],
            pasos: [
                { t: 'Abre la orden', x: 'Búscala en Seguimiento de OC, pestaña «Recibidas».', img: 'otra-guia-1.webp' },
                { t: 'Toca «Recibir otra guía»', x: 'Está en el recuadro del siguiente paso.', img: 'otra-guia-2.webp' },
                { t: 'Ingresa la guía y recibe', x: 'El número de guía es obligatorio. Si llega más de lo pedido, queda anotado.', img: 'otra-guia-3.webp' }
            ]
        },
        // ---------------- RECIBIR PRODUCTOS ----------------
        {
            id: 'ingresos-sin-oc', titulo: 'Recibir algo que llegó sin orden', categoria: 'Recibir productos', version: '21.343',
            resumen: 'Préstamos, donaciones, devoluciones o Cenabast, con sus etiquetas.',
            ofrece: ['Varios productos en un solo ingreso.', 'Stock, historial y etiquetas quedan listos de una vez.'],
            claves: 'S/L sin lote sin vencimiento BUL INT UNI empaque caja reparo carrito talla',
            vistaPrincipal: 'view-movimientos', vistas: ['view-movimientos', 'view-historial'],
            pasos: [
                { t: 'Di de dónde viene', x: 'En Ingresos sin OC → «Nuevo registro» elige el motivo y la bodega. Proveedor, tipo de compra, documento y observaciones son opcionales. Se llena una sola vez.', img: 'ingresos-sin-oc-1.webp' },
                { t: 'Lee o busca el producto', x: 'Pistolea el código o escribe el nombre. Si el producto ya existe, sus datos se completan solos. Si el documento es de una orden ya cargada, el Visor te lleva a Seguimiento de OC.', img: 'ingresos-sin-oc-3.webp' },
                { t: 'Pon el lote y el vencimiento', x: 'Si no trae, marca «Producto sin lote (S/L)» o «Sin vencimiento»: son casillas separadas. Avisa si vence en menos de 90 días.' },
                { t: 'Di cómo viene la caja', x: 'Caja cerrada, caja abierta o unidades sueltas. La vista previa muestra las etiquetas que van a salir.' },
                { t: 'Revisa y agrega los demás', x: 'Si algo llegó dañado, desmarca «Embalaje íntegro» o «Producto conforme» y anota qué pasó. Repite con cada producto.', img: 'ingresos-sin-oc-5.webp' },
                { t: 'Confirma e imprime', x: '«Confirmar recepción» guarda todo y abre la impresión. Puedes volver a imprimir desde «Últimos registrados» o Historial.', img: 'ingresos-sin-oc-7.webp' }
            ]
        },
        {
            id: 'regularizacion', titulo: 'Etiquetar lo que ya estaba en bodega', categoria: 'Recibir productos', version: '21.342',
            resumen: 'Registrar y etiquetar stock antiguo sin sumarlo dos veces.',
            ofrece: ['Muestra cuánto ya tiene etiqueta y cuánto falta.', 'No se mezcla con las compras.'],
            claves: 'regularización ratificar stock antiguo',
            vistaPrincipal: 'view-regularizacion', vistas: ['view-regularizacion'],
            pasos: [
                { t: 'Abre Regularización', x: 'Está en Recibir productos → Regularización, o como pestaña en Ingresos sin OC.', img: 'regularizacion-1.webp' },
                { t: 'Busca el producto', x: 'Por nombre, lote o código. Verás lo ya etiquetado y lo que falta en esa bodega.', img: 'regularizacion-2.webp' },
                { t: 'Di cómo está la caja', x: 'Cerrada, abierta o unidades sueltas. Marca «Sin lote (S/L)» o «Sin vencimiento» si corresponde.', img: 'regularizacion-3.webp' },
                { t: 'Cuenta, guarda e imprime', x: 'Escribe lo que contaste. Si te equivocas, en las recientes puedes reimprimir o anular.', img: 'regularizacion-4.webp' },
                { t: 'Si pregunta «¿Es este producto?»', x: 'Hay uno parecido en esa bodega. Elige el que corresponde para no crear un repetido.' }
            ]
        },
        {
            id: 'bodega-recepcion-transitoria', titulo: 'Recibir mientras una bodega está en inventario', categoria: 'Recibir productos', version: '21.342', roles: ADM,
            resumen: 'Una bodega de paso para no detener las recepciones.',
            ofrece: ['Lo que entra se puede usar de inmediato.', 'Al terminar, todo pasa a la bodega principal sin cambiar etiquetas.'],
            claves: 'recepción transitoria consolidar bultos LPN sobregiro archivar',
            vistas: ['view-bodegas', 'view-transitoria', 'view-inventario', 'view-transferencias', 'view-auditoria', 'view-salud-inventario'],
            pasos: [
                { t: 'Crea la bodega de paso', x: 'En Gestión de Bodegas elige el tipo «Bodega de recepción transitoria» y su bodega principal.' },
                { t: 'O crea todas de una vez', x: '«Crear recepción transitoria para cada bodega» muestra las que faltan. Desmarca las que no correspondan y toca «Crear seleccionadas». Repetirlo no duplica nada.' },
                { t: 'Trabaja normal', x: 'Un aviso recuerda en cada pantalla que es de paso y a qué bodega irá.' },
                { t: 'Traspasa al terminar', x: '«Consolidar en…» muestra antes lo que se va a mover. Si hay reservas o deudas pendientes, no deja seguir. Después ofrece archivar la bodega y su historial se conserva.' },
                { t: 'Si un producto está adeudado', x: 'Se queda en la bodega de paso y el resto sí pasa. Corrígelo en Auditoría → Contable y vuelve a consolidar.' }
            ]
        },
        // ---------------- ENCONTRAR Y ORDENAR ----------------
        {
            id: 'inicio-que-atender', titulo: 'Qué atender hoy', categoria: 'Encontrar y ordenar', version: '21.377',
            resumen: 'Los números del Inicio y qué hacer con cada uno.',
            ofrece: ['Lo que falta, lo vencido y lo que se acaba, en una mirada.', 'Lo clínico sale primero.'],
            claves: 'alertas portada panel quiebre vencidos sin stock otro nombre parecido duplicado mismo producto',
            vistas: ['view-panel'],
            pasos: [
                { t: 'Mira los números', x: '«Sin stock» son productos que se usaron en los últimos 60 días y ya no quedan. «Se acaba pronto» alcanza para 15 días o menos. «Vencidos» y «Por vencer» se cuentan por lote.' },
                { t: 'Toca uno', x: 'Se abre la lista. «Ver ficha» muestra el producto y abajo está lo que puedes hacer con esa lista.' },
                { t: 'Si puede tener otro nombre', x: 'En «Sin stock», abre «Con otro nombre». Compara los dos nombres y lo que cambia. «Es el mismo» suma su stock y «No es» no vuelve a preguntar.' },
                { t: 'Si salió sin ingreso', x: 'El Visor no sabe cuánto queda, porque nunca se ingresó. Cuéntalo e ingrésalo en Regularización.' },
                { t: 'Si dice «Fecha por corregir»', x: 'El año de vencimiento es imposible, por ejemplo 1928. Corrígelo en la ficha.' }
            ]
        },
        {
            id: 'existencias-lote-oc', titulo: 'Ver cuánto queda y dónde está', categoria: 'Encontrar y ordenar', version: '21.356',
            resumen: 'La tabla de Existencias y la ficha de cada producto.',
            ofrece: ['Cuánto hay, qué vence primero y para cuántos días alcanza.', 'Desde la ficha se mueve, se corrige y se revisa su historia.'],
            claves: 'existencias stock lote buscar orden de compra ficha disponible',
            vistaPrincipal: 'view-inventario', vistas: ['view-inventario'],
            pasos: [
                { t: 'Busca', x: 'Por nombre, lote u orden de compra. En «Orden» puedes poner primero lo que vence o lo que menos queda.' },
                { t: 'Lee la fila', x: '«Vence primero» en rojo está vencido y en amarillo vence pronto. «Alcanza para» usa el consumo de los últimos 60 días.' },
                { t: 'Toca el producto', x: 'La ficha dice en qué bodega y mueble está. En el teléfono sube desde abajo.' },
                { t: 'Haz lo que necesites', x: 'Mover de bodega, editar, ver sus movimientos o con qué orden llegó. «Columnas» muestra más datos en la tabla.' }
            ]
        },
        {
            id: 'ubicar', titulo: 'Guardar un producto en su estante', categoria: 'Encontrar y ordenar', version: '21.336', movil: true,
            resumen: 'Lee el mueble, lee la caja y queda ubicada.',
            ofrece: ['Después cualquiera sabe dónde está.', 'Sirve con la pistola o la cámara del teléfono.'],
            claves: 'ubicación BUL UNI estante repisa',
            vistaPrincipal: 'view-ubicar', vistas: ['view-ubicar'],
            pasos: [
                { t: 'Lee el mueble', x: 'En Encontrar y ordenar → Ubicar, pistolea la etiqueta del mueble, repisa o bandeja.', img: 'ubicar-1.webp', img390: 'ubicar-1-m.webp' },
                { t: 'Lee la caja o el producto', x: 'Pistolea su etiqueta.', img: 'ubicar-3.webp', img390: 'ubicar-3-m.webp' },
                { t: 'Pon la cantidad y confirma', x: 'Toca «Ubicar». Existencias muestra el lugar de inmediato.', img: 'ubicar-5.webp', img390: 'ubicar-5-m.webp' }
            ]
        },
        {
            id: 'ubicaciones-etiquetas', titulo: 'Crear muebles y sus etiquetas', categoria: 'Encontrar y ordenar', version: '21.315',
            resumen: 'Darle un código a cada mueble, repisa, cajón o bandeja.',
            ofrece: ['El asistente crea el mueble completo de una vez.', 'Las etiquetas salen listas para la Zebra.'],
            claves: 'ubicaciones zona de uso estación de enfermería asistente repisa cajón',
            vistaPrincipal: 'view-bodegas', vistas: ['view-bodegas'],
            pasos: [
                { t: 'Elige la bodega', x: 'En Bodegas → «Ubicaciones y etiquetas». Para una estación de enfermería usa «Nueva zona de uso».', img: 'ubicaciones-etiquetas-1.webp' },
                { t: 'Crea el mueble', x: 'El asistente pregunta puertas, repisas y cajones, y muestra un ejemplo del código antes de crear. También puedes hacerlo a mano.', img: 'ubicaciones-etiquetas-2.webp' },
                { t: 'Di qué va ahí', x: 'El «contenido habitual» es un texto corto que sale en la etiqueta.', img: 'ubicaciones-etiquetas-4.webp' },
                { t: 'Imprime', x: 'Marca las ubicaciones y toca «Etiquetas».', img: 'ubicaciones-etiquetas-5.webp' }
            ]
        },
        // ---------------- ENTREGAR Y PRESTAR ----------------
        {
            id: 'unidad-etiquetas-entrega', titulo: 'Pedir insumos y entregarlos', categoria: 'Entregar y prestar', version: '21.315', movil: true,
            resumen: 'Se pide desde el teléfono y se entrega con etiqueta.',
            ofrece: ['Se pide por unidades o por cajas.', 'Las etiquetas de lo entregado salen ya llenas.'],
            claves: 'solicitud despacho solicitar cajas unidades',
            vistaPrincipal: 'view-solicitudes-insumos', vistas: ['view-solicitudes-insumos', 'view-solicitud-insumos'],
            pasos: [
                { t: 'Pide', x: 'En «Pedir insumos» elige unidades o cajas. El Visor calcula la equivalencia.', img: null, img390: 'unidad-etiquetas-entrega-1-m.webp' },
                { t: 'Entrega', x: 'En Solicitudes recibidas confirma la entrega y, si corresponde, imprime las etiquetas. Etiquetar no cambia el stock.', img: 'unidad-etiquetas-entrega-2.webp' }
            ]
        },
        {
            id: 'prestamos-otorgados', titulo: 'Entregar con acta o prestar a otro centro', categoria: 'Entregar y prestar', version: '21.340',
            resumen: 'Dejar constancia de lo que sale y saber qué nos deben.',
            ofrece: ['Un préstamo no se cuenta como consumo.', 'Ves cuánto prestaste, cuánto volvió y cuánto falta.'],
            claves: 'acta de entrega préstamo devolución emitida',
            vistaPrincipal: 'view-actas-entrega', vistas: ['view-actas-entrega'],
            pasos: [
                { t: 'Emite el acta', x: 'En Actas de entrega toca «Emitir». Para prestar, cambia el motivo a «Préstamo a otro centro».', img: 'prestamos-otorgados-1.webp' },
                { t: 'Etiqueta si hace falta', x: 'Mientras el acta está emitida, «Etiquetar» abre la impresión con los datos ya puestos.' },
                { t: 'Revisa lo pendiente', x: 'En «Préstamos otorgados» está el saldo por centro. Cuando devuelvan, regístralo en Ingresos sin OC → «Nos devuelven lo que prestamos».', img: 'prestamos-otorgados-4.webp' }
            ]
        },
        {
            id: 'etiqueta-lpn-traspasos', titulo: 'Mover cajas a otra bodega', categoria: 'Entregar y prestar', version: '21.336',
            resumen: 'Lee la caja y el Visor sabe de dónde sale.',
            ofrece: ['No hay que elegir la bodega de origen.', 'La etiqueta sigue sirviendo después de moverla.'],
            claves: 'transferencia traspaso BUL LPN parcial completo',
            vistaPrincipal: 'view-transferencias', vistas: ['view-transferencias', 'view-bultos', 'view-ubicar'],
            pasos: [
                { t: 'Lee la caja', x: 'En Transferencias, pistoléala. Se cargan bodega, producto, lote y vencimiento. No deja mezclar cajas de bodegas distintas.' },
                { t: 'Di cuánto mueves', x: 'Si va completa, la caja cambia de bodega. Si va una parte, la caja se queda y se le descuenta.' },
                { t: 'Etiqueta lo que no tenía', x: 'Al cerrar puedes crear la etiqueta de lo que se movió sin ella.' }
            ]
        },
        {
            id: 'reservas-bloqueo', titulo: 'Por qué hay stock que no se puede usar', categoria: 'Entregar y prestar', version: '21.338',
            resumen: 'Está reservado por un acta que falta confirmar.',
            ofrece: ['Ves qué acta lo reservó y para quién.', 'Nadie puede sacarlo por error.'],
            claves: 'reserva reservado bloqueo físico disponible liberar anular',
            vistas: ['view-inventario', 'view-auditoria', 'view-actas-entrega'],
            pasos: [
                { t: 'Toca el número reservado', x: 'En Existencias o en Auditoría → Disponible aparece como «Res.». Verás el acta, el destinatario, el lote y el botón «Ir al acta».' },
                { t: 'Resuelve el acta', x: 'Al confirmarla, el stock sale. Al anularla, vuelve a estar disponible en el momento.' }
            ]
        },
        // ---------------- ETIQUETAR ----------------
        {
            id: 'etiqueta-recepcion', titulo: 'Crear y leer etiquetas de cajas', categoria: 'Etiquetar', version: '21.344',
            resumen: 'Qué dice la etiqueta, cómo se crea y qué se hace al pistolearla.',
            ofrece: ['Cada caja tiene su propio número.', 'Al leerla sabes qué contiene y cuánto queda.'],
            claves: 'LPN BUL bulto Code 128 QR 100×60 50×30 formato',
            vistaPrincipal: 'view-bultos', vistas: ['view-bultos', 'view-etiquetas'],
            pasos: [
                { t: 'Conoce la etiqueta', x: 'Trae producto, lote, vencimiento, unidades y fecha de recepción, con código de barras. La grande (100×60) lleva además QR. No dice la bodega, para que siga sirviendo si la caja se mueve.' },
                { t: 'Crea una', x: 'En Bultos y etiquetas usa «Crear etiquetas» o «Etiquetar stock existente».', img: 'etiqueta-recepcion-1.webp' },
                { t: 'Léela', x: '«Escanear bulto» permite abrir la caja, sacar unidades, corregir lo que queda o anularla. «Contar por bultos» suma cajas cerradas.' }
            ]
        },
        {
            id: 'etiquetas-impresas-anular', titulo: 'Reimprimir o anular etiquetas', categoria: 'Etiquetar', version: '21.344',
            resumen: 'Encontrar una etiqueta ya hecha y volver a sacarla o darla de baja.',
            ofrece: ['Las etiquetas de un mismo ingreso salen juntas.', 'Anular no cambia el stock.'],
            claves: 'tanda folio interiores cascada anuladas motivo reimpresión S/L 50×30',
            vistaPrincipal: 'view-etiquetas', vistas: ['view-etiquetas', 'view-bultos', 'view-actas-entrega', 'view-transferencias'],
            pasos: [
                { t: 'Búscala', x: 'En «Etiquetas ya impresas» cada grupo muestra producto, lote, vencimiento, bodega, fecha y orden.' },
                { t: 'Reimprime', x: 'Pide el motivo. Sale en 100×60; elige 50×30 solo si está puesto el rollo chico.' },
                { t: 'Anula', x: 'Escribe el motivo y elige el grupo completo o solo algunas. Al anular una caja se anulan las de su interior, y ya no se pueden pistolear.' },
                { t: 'Revisa las anuladas', x: 'El filtro «Anuladas» dice quién, cuándo, por qué y cuál la reemplazó.' },
                { t: 'Si la caja ya tenía etiqueta', x: 'El aviso ofrece «Agregar interiores» o «Anular anterior y reetiquetar».' }
            ]
        },
        {
            id: 'zebra-browser-print', titulo: 'Imprimir directo en las Zebra', categoria: 'Etiquetar', version: '21.345',
            resumen: 'Configurar las dos impresoras para imprimir sin abrir un PDF.',
            ofrece: ['Cada tamaño sale por su impresora.', 'Si algo falla, «Abrir PDF» sigue disponible.'],
            claves: 'Zebra Browser Print ZD230 USB ZPL certificado localhost Accepted Hosts driver',
            vistas: ['view-etiquetas', 'view-bultos', 'view-movimientos', 'view-regularizacion'],
            pasos: [
                { t: 'Instala los programas', x: 'El controlador USB de la Zebra ZD230 y Zebra Browser Print. En su configuración deja desmarcado «Driver Search» para que no aparezcan repetidas.' },
                { t: 'Autoriza el Visor', x: 'Abre https://localhost:9101/available y acepta el certificado. Al imprimir por primera vez, autoriza sarinventario.web.app en la ventana de Zebra. Se hace una vez por computador.' },
                { t: 'Di cuál es cuál', x: 'En Impresión de etiquetas → «Configurar Zebras (USB)» elige la del rollo 100×60 y la del 50×30. «Imprimir prueba / ID» saca una etiqueta para pegarla en cada una.' },
                { t: 'Imprime', x: 'Revisa la vista previa y confirma. Si hay de los dos tamaños, cada uno va a su impresora.' }
            ]
        },
        // ---------------- CONTAR Y CUADRAR ----------------
        {
            id: 'contar-reponer', titulo: 'Contar un mueble y pedir lo que falta', categoria: 'Contar y cuadrar', version: '21.315', movil: true,
            resumen: 'Cuentas lo que queda y la reposición se pide sola.',
            ofrece: ['Lo que falta se descuenta como consumo.', 'La solicitud para reponer queda creada.'],
            claves: 'punto de uso reposición consumo estación',
            vistaPrincipal: 'view-punto-uso', vistas: ['view-punto-uso'],
            pasos: [
                { t: 'Lee el mueble', x: 'En Contar y cuadrar → «Contar y reponer», pistolea su etiqueta.', img: 'contar-reponer-1.webp', img390: 'contar-reponer-1-m.webp' },
                { t: 'Cuenta todo', x: 'Pistolea cada producto o escribe la cantidad. Si no queda, escribe 0.', img: 'contar-reponer-2.webp', img390: 'contar-reponer-2-m.webp' },
                { t: 'Revisa y confirma', x: 'Compara lo esperado con lo contado. Al confirmar se descuenta y se crea la solicitud.', img: 'contar-reponer-4.webp', img390: 'contar-reponer-4-m.webp' },
                { t: 'Repón cuando llegue', x: 'En la pestaña «Reponer» lee el mueble y el producto.' }
            ]
        },
        {
            id: 'tendencias-consumo', titulo: 'Cuánto se usa y cuánto comprar', categoria: 'Contar y cuadrar', version: '21.315',
            resumen: 'El consumo de cada producto y la compra sugerida.',
            ofrece: ['Sabes para cuántos días alcanza.', 'La sugerencia descuenta lo que ya viene en camino.'],
            claves: 'tendencias consumo proyección cobertura Excel stock de seguridad',
            vistaPrincipal: 'view-tendencias', vistas: ['view-tendencias'],
            pasos: [
                { t: 'Elige el período', x: 'En Consumo e informes → Tendencias de consumo: 30, 60 o 90 días. Puedes filtrar por bodega o lugar.' },
                { t: 'Qué se cuenta', x: 'Solo lo que usa el SAR. Lo entregado a otros centros o a la Corporación aparece aparte y no aumenta la compra. Para incluirlo, elige «Todas las salidas».' },
                { t: 'Mira el producto', x: 'Muestra el uso diario, los días que alcanza y cuánto comprar.' },
                { t: 'Baja el Excel', x: '«Exportar a Excel» trae la tabla completa. En Auditoría → Disponible hay otro con Contable y Disponible.' }
            ]
        },
        {
            id: 'kardex-trazable', titulo: 'La historia de un producto', categoria: 'Contar y cuadrar', version: '21.343',
            resumen: 'Cada entrada y salida, con quién, cuándo y de dónde a dónde.',
            ofrece: ['El saldo se ve después de cada movimiento.', 'Se puede mirar por bodega o por lote.'],
            claves: 'kardex historial trazabilidad movimiento contable disponible saldo',
            vistaPrincipal: 'view-historial', vistas: ['view-historial', 'view-auditoria', 'view-inventario'],
            pasos: [
                { t: 'Ábrela', x: 'Desde el producto en Existencias o Auditoría. Todos los movimientos juntos están en Historial.' },
                { t: 'Filtra', x: 'Por bodega ves lo que entró y salió de ella. Con todas las bodegas, un traspaso interno no cambia el total.' },
                { t: 'Lee la fila', x: 'Trae fecha, origen y destino, caja, orden, saldo y responsable.' }
            ]
        },
        {
            id: 'rectificar-sobregiro', titulo: 'Corregir un producto adeudado', categoria: 'Contar y cuadrar', version: '21.341', roles: ADM,
            resumen: 'Cuando se entregó más de lo que figuraba y no hay orden que lo explique.',
            ofrece: ['La deuda queda en 0 con lo que contaste.', 'La corrección queda en el historial con su motivo.'],
            claves: 'sobregiro rectificar adeudado contable REGULARIZA_SOBREGIRO',
            vistaPrincipal: 'view-auditoria', vistas: ['view-auditoria', 'view-salud-inventario'],
            pasos: [
                { t: 'Cuenta lo que hay', x: 'Y revisa que no falte ingresar una orden o guía: eso va primero.' },
                { t: 'Toca «Rectificar sobregiro»', x: 'Está en Auditoría → Contable y en Salud del inventario.' },
                { t: 'Escribe lo contado y el motivo', x: 'No puede ser menos que lo reservado por actas. El motivo lleva al menos 10 letras.' }
            ]
        },
        {
            id: 'monitor-salud', titulo: 'Buscar diferencias en el inventario', categoria: 'Contar y cuadrar', version: '21.339', roles: ADM,
            resumen: 'Una revisión completa que muestra lo que no cuadra.',
            ofrece: ['Solo revisa, no cambia nada.', 'Cada hallazgo lleva a la pantalla donde se arregla.'],
            claves: 'salud diagnóstico cuadre reservas huérfanas bultos LPN #N/A sobregiros CSV',
            vistaPrincipal: 'view-salud-inventario', vistas: ['view-salud-inventario'],
            pasos: [
                { t: 'Ejecútala', x: 'En Salud del inventario toca «Ejecutar diagnóstico de salud».' },
                { t: 'Revisa las 5 secciones', x: 'Fichas y lotes, reservas, cajas, catálogo y productos adeudados.' },
                { t: 'Guarda el resultado', x: 'Se descarga en Excel o CSV.' }
            ]
        },
        {
            id: 'unir-duplicados', titulo: 'Unir productos repetidos', categoria: 'Contar y cuadrar', version: '21.336', roles: ADM,
            resumen: 'Dejar una sola ficha sin perder stock ni historia.',
            ofrece: ['Lotes, reservas y cajas se conservan en su bodega.', 'Se puede deshacer.'],
            claves: 'duplicados fusionar unificar #N/A SAR alias',
            vistaPrincipal: 'view-duplicados', vistas: ['view-duplicados', 'view-salud-inventario'],
            pasos: [
                { t: 'Elige cuál queda', x: 'En «Revisar productos parecidos» toca «Unificar duplicado», elige el producto oficial y los que se le suman.' },
                { t: 'Revisa antes de confirmar', x: 'La vista previa dice qué se une y qué cambia de nombre. Nada se mueve de bodega.' },
                { t: 'Si te equivocaste', x: 'En «Uniones recientes» usa «Deshacer», mientras el producto no haya tenido movimientos nuevos.' }
            ]
        }
    ];
    w.SAR_ManualAreas = AREAS;
    w.SAR_ManualCategorias = CATEGORIAS;
    w.SAR_ManualGuias = GUIAS;
    w.SAR_ManualPuesta = PUESTA;
    if (typeof module !== 'undefined' && module.exports) module.exports = { AREAS, CATEGORIAS, GUIAS, PUESTA };
})(typeof window !== 'undefined' ? window : globalThis);
