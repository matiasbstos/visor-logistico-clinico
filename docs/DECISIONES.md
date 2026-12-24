# Decisiones de diseño — Visor Logístico Clínico (SAR)

Registro de decisiones tomadas el **2026-11-01**. Estado: ✅ decidido por el responsable del proyecto · 🟡 propuesto, pendiente de validación.

---

## 1. Qué es este sistema
Mini-ERP/WMS clínico: inventario multi-ubicación con lotes y vencimientos, bandejas de turno, transferencias, toma de inventario, ajustes con aprobación, adquisiciones e informes. **Es un sistema logístico**: registra dónde está cada insumo y quién lo movió, no a quién se le administró.

## 2. Sin datos de pacientes ✅
- No se guarda RUT, nombre, domicilio ni cama de pacientes.
- Hoy el código lo hace en: transferencia "Dispensación Nominal a Paciente" (`script.js` ~4752-4880), arqueo parcial de bandejas (~7446-7471) y datos de ejemplo en `visor-adquisiciones.js` (~4059-4079). Todo debe eliminarse.
- **Datos ya guardados:** anonimizar `Historial_Movimientos` (`rutPaciente`, `nombrePaciente`, `camaPaciente`), `Bandejas_Turno.medicamentos[].rutPaciente` y el texto `(RUT: …)` en observaciones; revisar respaldos (`Respaldos_Toma_Inventario`, respaldos del borrado) y el historial de git. Migración con respaldo previo y modo de prueba.

## 3. Medicamentos controlados y folio DAU ✅ (detalle técnico 🟡)
**Decisión:** para medicamentos controlados, cuando se consumen en bandeja o carro de paro, se registra el **folio DAU** (Dato de Atención de Urgencia) para poder hacer seguimiento con la ficha del paciente. Solo para esos medicamentos.

**Marco normativo revisado** (fuentes al final):
- DS 404 (estupefacientes) y DS 405 (psicotrópicos), art. 18: Libro de Control visado por el ISP o el Servicio de Salud, con ingresos, egresos y saldos. En los egresos se consigna nombre y domicilio del paciente, datos de la receta y del profesional. **Es obligación del establecimiento (Director Técnico), en su libro; no es del Visor.**
- DS 404 art. 33: los establecimientos asistenciales pueden usar recetarios internos autorizados por el Servicio de Salud. Art. 35: almacenamiento bajo llave.
- Los decretos revisados **no regulan** la administración al paciente desde bandejas o carros. Eso depende del DS 466, instrucciones del ISP/Servicio de Salud y el procedimiento interno: **pendiente de confirmar con el químico farmacéutico.**

**Diseño propuesto:**
- Campo `controlado` en el catálogo de insumos (`estupefaciente` | `psicotropico` | null).
- Colección `Registro_Controlados` (solo-agregar): `insumoId`, `nombreInsumo`, `lote`, `cantidad`, `folioDAU`, `ubicacionId`, `ubicacionNombre`, `movimientoId`, `tipoControl`, `usuario`, `fecha`.
- Reglas: `create` para operador/enfermero/admin; `read` solo para roles autorizados (propuesta: nuevo rol `farmacia`, admin, superadmin); `update` y `delete` prohibidos; registro de cada consulta.
- `Historial_Movimientos` guarda solo `registroControladoId`, nunca el folio.
- El folio sigue siendo dato personal (indirecto): acceso restringido, plazo de retención definido, sin exportaciones masivas.

## 4. Ubicaciones y bodegas transitorias ✅ (detalle técnico 🟡)
**Necesidad:** poder agregar bodegas transitorias (por ejemplo, por falta de espacio, para guardar insumos de aseo en otras dependencias), saber dónde están los productos, y crear, renombrar y eliminar esas ubicaciones cuantas veces haga falta.

**Problema actual:** los insumos referencian la bodega por **nombre** (68 usos de `location` en `script.js`, con 'Bodega Central' escrito a mano 51 veces). Renombrar dejaría stock huérfano; eliminar una bodega con stock deja ghost stock. Hoy solo existe crear y eliminar (sin editar), con 3 tipos fijos y un responsable de lista fija.

**Diseño propuesto:**
- ID inmutable por ubicación; nombre editable; `bodegaId` + `bodegaNombre` en Insumos y movimientos (el historial conserva el nombre vigente al momento).
- Tipos de ubicación (confirmados por el usuario el 2026-11-01): `central`, `transitoria` (creadas por el usuario por falta de espacio, p. ej. una bodega en la Corporación), `stock_turno` (bodega pequeña con el stock de uso por turno, desde donde se repone si algo se acaba antes del fin del turno; **requiere un nombre definido por el usuario**), `farmacia`, `carro_paro` y `externa` (otros centros). Las **bandejas** no son bodegas: son una entidad aparte con su propio ciclo (sección 5.1).
- **Stock global del centro** = Bodega Central + bodegas transitorias + stock de turno + farmacia + carro de paro + lo que va en bandejas y en tránsito. Cada unidad está en un solo lugar a la vez.
- Campos: `motivo`, `descripcionUbicacion`, `responsableUid` (usuario real), `activa`, `archivada`, `aptaControlados`, `fechaRetornoEstimada`.
- Eliminar solo sin stock; con stock, asistente "Cerrar bodega" → devuelve todo a Central en un movimiento; con historial, se archiva.
- Vista "¿Dónde está?": búsqueda por insumo (incluye aseo) → bodegas y cantidades.
- Regla (a validar con el químico farmacéutico): los controlados solo en ubicaciones `aptaControlados`.
- **Migración en etapas:** (1) agregar `bodegaId` junto a `location`; (2) migrar datos con respaldo; (3) cambiar la lectura; (4) retirar la dependencia del nombre.

## 4.1 Estantes, códigos y etiquetas ✅ (decisiones del usuario, 2026-11-01)

- Jerarquía: **Ubicación → Estante → Nivel → Espacio (opcional)**.
- **Código**: `PREFIJO-LETRA+NÚMERO`, p. ej. `BS-A01`. Prefijo propio de cada bodega (se define al crearla; `BS` = Bodega Central). **Letra = nivel**, de abajo hacia arriba (A el más bajo, luego B, C, D, E). **Número = estante** correlativo (01, 02, 03…).
- **Subdivisión**: un nivel de un estante puede subdividirse en espacios numerados (p. ej. una bandeja completa dividida por tipo de medicamento): `BS-A01-1`, `BS-A01-2`. Es opcional.
- **Cada bodega decide si usa estantes**: al crearla (y luego, editándola) un interruptor "Usar estantes/ubicaciones" sí/no. Activarlo después deja los productos existentes como "sin ubicar"; desactivarlo archiva las ubicaciones (no las borra) y los productos quedan asignados a la bodega.
- **Bodegas "sin estantes"** (modo simple): los productos se asignan a la bodega y se cuentan como una lista (p. ej. transitorias por espacio). Una bodega con estantes admite productos **"sin ubicar"** (pendientes) mientras se asignan.
- Un producto puede estar repartido en varias ubicaciones, con cantidad por ubicación.
- **Etiquetas**: el sistema las genera para imprimir, con código en letra grande, **código de barras (pistola lectora, que actúa como teclado)** y **QR** (celular). Al leer el código se abre esa ubicación: qué productos hay, cantidades, lotes por vencer y opción de contarla.
- **Etiqueta general de bodega** (QR + código de barras, p. ej. `BS`): abre una pantalla de **acceso rápido** pensada para el celular, con el stock completo de esa bodega y botones grandes: *Ver stock · Ingresar · Sacar · Ajuste · Ubicar · Inventario*. Requiere iniciar sesión (el QR solo lleva el identificador de la bodega, nunca datos) y respeta los permisos por rol. Desde ahí se puede pasar a la vista completa del sitio. Si la sesión no está abierta, se inicia sesión y se vuelve a esa misma bodega.
- Vista **"¿Dónde está?"**: bodega → estante → nivel → espacio de cada producto.
- Ubicaciones por identificador inmutable; renombrar la bodega no cambia los códigos.

## 4.2 Tomas de inventario ✅ (decisiones del usuario, 2026-11-01)

| Tipo | Alcance | Frecuencia |
|---|---|---|
| Semanal | Parcial: se eligen categorías o estantes | Semanal |
| Bimestral | Completo (obligatorio) | Cada 2 meses 🟡 |
| Pre-campaña de invierno | Completo (obligatorio) | Antes de la campaña |
| Post-campaña de invierno | Completo (obligatorio) | Al terminar la campaña |

- Aplica por ubicación: Bodega Central, Bodega Transitoria, Farmacia, Carro de Paro y bodegas adicionales.
- Los completos solo cierran con conteo de **todo** el catálogo de la ubicación (0 incluido). Cada inventario queda marcado con su tipo.
- Fechas de campaña definidas por un administrador cada año. Consumo de campaña = stock pre + ingresos − stock post; respalda la solicitud de compra.
- Conteo guiado: ruta ordenada por ubicación, confirmación escaneando la etiqueta, conteo de los productos de esa ubicación, aviso de lo no contado.
- El cierre fija la cantidad contada (no suma) en una sola transacción, con lotes/vencimientos y historial por diferencia; las diferencias grandes exigen justificación 🟡 (umbral y aprobación por definir).
- 🟡 Pendiente: si los bimestrales continúan además de los dos de campaña.

## 5. Flujo de movimientos ✅ (implementación 🟡)
```
Proveedor → Bodega Central → Bodega Transitoria → Transitoria de Farmacia → Bandeja / Carro de Paro
                  └──→ Otro centro (traspaso externo)
```
- Catálogo de ubicaciones con tipo y transiciones permitidas.
- Movimiento en dos pasos (despacho → recepción); el stock en tránsito no está disponible.
- Consumo en bandeja/carro: salida con motivo (uso clínico, merma, vencido, reposición). Trazabilidad por lote → ubicación → turno → funcionario.
- Traspasos a otros centros: tipo propio, con catálogo de centros y documento de respaldo.

### 5.1 Bandejas y carro de paro ✅ (decisiones del usuario, 2026-11-01)
- Las bandejas **siempre se cargan desde la Bodega Central**; lo que sobra vuelve a la Bodega Central.
- Se preparan 3 bandejas por turno, cada una asignada a un enfermero de turno. Contienen medicamentos inyectables, incluidos controlados.
- Ciclo: la bodega crea la bandeja → el enfermero cuadra lo recibido → registra consumos y mermas durante el turno → al cierre carga el informe de Rayen APS «Informe de consumo de prestaciones» y el sistema cruza lo reportado en el Visor con lo de Rayen; cada diferencia exige justificación → pérdidas, quiebres y eliminaciones se reportan → la bandeja pasa a «enviada a bodega» (en tránsito) → el encargado de bodega cuadra nuevamente y recién ahí el sobrante vuelve al stock de la Bodega Central.
- **El carro de paro funciona como una bandeja**: contenido fijo, se cuadra cada cierto tiempo y se repone cuando se usa. Se modelará con el mismo ciclo que las bandejas.
- **Stock en tránsito:** mientras la bandeja está en uso o en camino, sus unidades deben verse en el stock global («en bandejas»). Los consumos y pérdidas reportados deben reflejarse en el historial y en el stock global en el momento del reporte, no solo al cerrar la bandeja.
- Pendiente: muestra del informe de Rayen (sin datos de pacientes) para definir el cruce, y confirmar si trae folio DAU. El archivo se lee en el navegador y no se guardan datos de pacientes.
- Pendiente técnico: eliminar el cierre antiguo («Entregar bandeja a bodega») que devuelve stock sin el cuadre del encargado de bodega.

## 6. Protección de datos personales 🟡
- Con la eliminación de datos de pacientes, el tratamiento de datos de salud sale del sistema, excepto el folio DAU. Siguen siendo datos personales los de funcionarios (correo, nombre, rol, bitácora, firmantes en actas): finalidad, retención y acceso por rol.
- Ley 21.719: entrada en vigor prevista para el 1 de diciembre de 2026, con un proyecto en trámite para postergarla un año. **Confirmar estado vigente** con el asesor jurídico de la Corporación.
- Pendientes: región del proyecto Firestore (transferencia internacional), fotos de etiquetas enviadas a Gemini desde el navegador (mover a backend), plazo de retención del historial, procedimiento ante brechas de seguridad, registro de actividades de tratamiento.

## 7. Preguntas abiertas para el Director Técnico / Servicio de Salud
1. ¿Se exige registro nominal al administrar un estupefaciente o psicotrópico desde una bandeja o el carro de paro? ¿Con qué datos?
2. ¿Basta el folio DAU como vínculo con la ficha, o se requiere algo adicional?
3. ¿Qué plazo de conservación aplica a este registro?
4. ¿Quién debe poder consultarlo?
5. ¿Qué formato tiene el folio DAU (largo, solo dígitos)? ¿Se valida?
6. ¿Qué ubicaciones califican como "bajo llave" para controlados?

## 8. Plan por fases 🟡
- **Fase 0 — Seguridad inmediata:** rotar la contraseña expuesta en `reset-pwd.js`; restringir la clave de API; aplicar el `firebase.json` endurecido; corregir la regla de creación de `/Usuarios` (el patrón de dominio no está anclado); escapar `nombre` y revisar `innerHTML`; restringir la lectura de `Historial_Movimientos`.
- **Fase 1 — Ubicaciones por ID y bodegas transitorias** (sección 4).
- **Fase 2 — Registro de controlados con folio DAU** y limpieza de RUT existente (secciones 2 y 3).
- **Fase 3 — Movimientos atómicos en dos pasos** y tipos de ubicación (sección 5).
- **Fase 4 — Reglas por rol y por campo**, pruebas de reglas con el emulador, CI.
- **Fase 5 — Modularización** del código y actualización de dependencias.

---

### Fuentes normativas consultadas
- [DS 404, art. 17](https://iura.cl/dto-404-minsal/17) · [art. 18](https://iura.cl/dto-404-minsal/18) · [art. 22](https://iura.cl/dto-404-minsal/22) · [art. 26](https://iura.cl/dto-404-minsal/26) · [texto completo](https://eticayseguridad.uc.cl/images/Decreto_Supremo_404.pdf)
- [DS 405, art. 17](https://iura.cl/dto-405-minsal/17) · [art. 18](https://iura.cl/dto-405-minsal/18) · [art. 29](https://iura.cl/dto-405-minsal/29)
- [Ley 21.719: vigencia](https://www.diarioconstitucional.cl/2026/06/12/la-ley-21-719-entra-en-vigor-el-1-de-diciembre-y-expone-vacios-en-regulacion-de-pequenas-empresas/) · [proyecto de postergación](https://www.carey.cl/gobierno-ingresa-proyecto-de-ley-que-posterga-en-un-ano-entrada-en-vigor-de-la-ley-sobre-proteccion-de-datos-personales)

*Este documento no constituye asesoría jurídica; las interpretaciones normativas deben validarse con el Director Técnico y el asesor legal.*

### 4.3 Inventario general: fechas (decidido 2026-11-01)
- El inventario general se hace **2 veces al año**: antes y después de la campaña de invierno. No hay inventarios bimestrales.
- El administrador define en Configuración → Logística: inicio y término de la campaña y las fechas de ambos conteos (`ajustes_sistema/global_config`: `invCampanaInicio`, `invCampanaFin`, `invPreFecha`, `invPostFecha`).
- El Inicio muestra la próxima fecha (roja si faltan 7 días o menos) y hace cuánto fue el último conteo semanal (rojo si pasan más de 8 días). Lo ven todos los roles.

## 4.4 Seguimiento de órdenes de compra (v20.36)
- Una OC de Mercado Público puede reunir varios memos/CDP de distintos centros (ej. 1298355-840-AG26: 7 memos/CDP de 5 centros). El seguimiento (`Seguimiento_OC`) guarda el cuadro de distribución y lo recibido por memo/CDP; la vista por defecto muestra solo los del SAR.
- Plazo en **días hábiles** (lun–vie sin feriados) contados desde el día siguiente a la aceptación de la OC por el proveedor. Feriados de Chile 2026 incluidos; otros años se agregan en "Configurar correo".
- Bitácora `Seguimiento_OC/{id}/Eventos` **inmutable** (notas, recepciones, decisión de multa, resultado del correo).
- Cada notificación puede enviar correo a la lista de destinatarios de la OC. Envío por Google Apps Script propio (sin plan Blaze); el código y los pasos están en "Configurar correo". Config en `Config_Correo/principal` (URL + clave; lectura staff, escritura admin). Sin configurar, se abre un borrador de correo.
- No se guardan datos de pacientes. La decisión de multa (ej. "bajo $100.000 no se cursa") se registra como evento, no se calcula automáticamente: la tasa de multa depende del anexo económico de cada compra.

## 4.5 Actas de entrega (v20.37)
- Formato fiel al acta oficial (encabezado con logo SAR, "Se hace entrega al centro X de lo siguiente", lista numerada, pendientes, tabla de firmas) en **PDF y Word editable**. Se agregó el **N° de acta** (AE-AAAA-NNNN). "Cantidad/Entregado" del modelo se unificó a "Entregado".
- Correlativo atómico (`Contadores/acta-AAAA`). Acta en `Actas_Entrega/{numero}`; no se borra. Anulación solo por administrador: devuelve el stock, queda ANULADA y el número no se reutiliza.
- **Emitir descuenta stock** de la bodega de origen (FEFO por lote) en la misma transacción, con movimiento `ENTREGA_ACTA` en el historial (documento = N° de acta). El borrador no toca stock. Productos en CUARENTENA no se pueden entregar.
- Sección "Documentos asociados" (SDC, OC, factura, guía, memo) opcional. Sin datos de pacientes.

## 4.6 Oxígeno portátil (v20.38)
- Los balones portátiles son **equipos médicos**, no insumos: se llevan en `Equipos_Oxigeno/{serie}` (uno por N° de serie, capacidad por defecto 1 m³) con estado LLENO / VACÍO / EN RECARGA / ENTREGADO A CENTRO / FUERA DE SERVICIO y bitácora inmutable `Eventos` (alta, envío a recarga, recarga recibida, vacío, devolución, incidencia, entrega con acta).
- La entrega a un centro usa el mismo formato y correlativo AE-AAAA-NNNN que las actas de insumos (`Actas_Entrega` con `tipo: 'OXIGENO'`, una línea por balón con su N° de serie). Solo se entregan balones LLENOS. No descuenta Insumos; no se anula (se registra la devolución).
- Pendiente: balones grandes (bombonas) cuando se conozca su manejo. No se registran datos de pacientes.

## 4.7 Órdenes de compra desde el PDF, aceptación y recepción con stock (v20.39)
- **Lectores de documentos** (`oc-lector.js`): cada tipo de documento tiene su propio lector, porque cada emisor distribuye la información distinto. Hoy solo la OC de Mercado Público (formato estándar). Guías y facturas de proveedores se agregan después como lectores nuevos. Un lector **nunca guarda solo**: muestra una pantalla de revisión y la persona confirma. Si algo no se lee, se completa a mano.
- Plazos de una OC con convenio marco: **aceptación del proveedor** (ej. 48 horas desde el envío) y **entrega en N días hábiles desde la aceptación** (ej. 2). Ambos vienen en el correo; se pueden pegar para leerlos. Sin aceptación vencida = alerta; con aceptación, vence a los N días hábiles.
- "Stock pendiente de recepción": lo pedido al SAR que aún no llega, de las OC abiertas (no es stock disponible).
- **Recepción**: por producto se indica cantidad, lote, vencimiento, producto del inventario y, si corresponde, una **incidencia** (dañado, vencimiento corto, distinto, faltante, otro). Lo recibido se **ingresa a Bodega Central** (movimiento `INGRESO_OC` con N° de OC y guía) en la misma transacción que actualiza la OC. Las incidencias quedan abiertas como discrepancia hasta resolverlas con una nota.
- No se guarda el PDF (solo los datos leídos y revisados).

## 4.8 Bandejas: producto del inventario central (v20.40)
- Al reintegrar o reponer desde una bandeja, el producto se busca por nombre y, si existe en varias bodegas, se usa el de **Bodega Central** (o el registro antiguo sin bodega), no uno al azar.

## 4.9 Sin datos de pacientes en el código (v20.41)
- Se eliminó la captura de RUT, nombre y cama: la transferencia "Dispensación nominal a paciente" pasó a **"Salida por consumo (sin datos de paciente)"** (documento `SALIDA-CONSUMO`) y el arqueo parcial de bandejas ya no pide RUT. Se quitaron también los lugares que mostraban esos datos y los datos de ejemplo.
- Datos ya guardados: herramienta **"Anonimizar datos antiguos"** (Configuración, solo superadministrador): revisa sin cambiar nada, descarga un respaldo local y luego limpia `Historial_Movimientos` (rutPaciente, nombrePaciente, camaPaciente, documento `RECETA-…`) y `Bandejas_Turno` (rutPaciente y "(RUT: …)"). Las reglas permiten ese único cambio al historial.
- Pendiente: revisar respaldos existentes (`Respaldos_Toma_Inventario`, respaldos del borrado) y el historial de git; y la fase 2 (folio DAU para controlados).

### Revisión de respaldos y código (noviembre 2026)
- `Respaldos_Toma_Inventario` guarda solo stock (producto, cantidad, lote, vencimiento): **no contiene datos de pacientes**.
- En el código solo quedan RUT de proveedores (públicos) y el RUT de la enfermera firmante de las actas (funcionaria, no paciente). Los RUT de pacientes que aparecían eran datos de ejemplo del demo (ya eliminados en v20.41); en el historial de git solo existen esos ejemplos, no datos reales.
- Los datos reales de pacientes (si los hubo) estaban en Firestore: `Historial_Movimientos` y `Bandejas_Turno`, cubiertos por la herramienta de anonimización.

### 4.10 Compras ágiles (etapa previa a la OC) — v20.42
- Una compra ágil (ID `1298355-1122-COT26`) se sigue desde la publicación de los TDR hasta que llega la OC (`1298355-1122-AG26`); se enlazan por el prefijo `1298355-1122`.
- Estados: Publicada → Oferta recibida → Esperando V°B° → V°B° completo · esperando OC → OC emitida (o Cerrada/desierta).
- Se registran: ítems y cuadro por centro (memo/CDP), oferta admisible, documentos del oferente (con vencimiento), V°B° por centro y bitácora inmutable.
- Alertas automáticas: sobre presupuesto, plazo/vigencia fuera de bases, documento vencido antes de la oferta, certificado de habilidad con más de 30 días, ficha técnica faltante por ítem, observaciones de equivalencia, cuenta bancaria a nombre de un tercero, OC que no llega 5+ días hábiles después del V°B°.
- Las alertas informan; la decisión de adjudicar o pagar sigue siendo de las personas autorizadas.
- Al ingresar la OC desde el PDF, si existe la compra ágil con el mismo prefijo y las cantidades calzan (mismo orden o por cantidad), el cuadro por centro (memo/CDP) se copia a la OC y las dos quedan enlazadas (v20.43). Si no calza, se ingresa todo al SAR y se avisa.

### 4.11 Recepción conforme y correo con documentos — v20.44
- Botón "Recepción conforme" en el seguimiento de OC: genera el acta de recepción conforme (PDF) y toma la guía de despacho o factura (PDF). El archivo se nombra con su número (`Guia_<N°>.pdf` / `Factura_<N°>.pdf`).
- Correo: Para Paulina Carrasco; Cc Daniela Medina, Carolina Ortiz, Nadia Sánchez, SAR Melipilla y Matías Bustos. Editable en cada envío; la lista fija puede cambiarse en `Config_Correo/principal.recepcionConforme {to, cc}`.
- Se bloquea con incidencias abiertas; con unidades pendientes exige marcar "Recepción parcial". Los PDF no se guardan en la base de datos: queda tipo, número, fecha, quién recibe y el resultado del envío (visible en la OC y en la bitácora).
- El envío con adjuntos requiere el script de Apps Script actualizado (Configurar correo → copiar código nuevo → nueva implementación). Si el script es antiguo, el sistema avisa "enviado SIN adjuntos".

### 4.12 UX/UI — capa de interfaz (v20.46)
- Portada: tarjeta "Compras y órdenes en curso" (OC por aceptar/atrasadas y alertas de compras ágiles), solo personal.
- Capa de CSS al final de `style.css`: entrada de vistas y modales, realce de tarjetas, foco visible con teclado, cifras tabulares, cabeceras de tabla fijas, áreas táctiles de 44 px en móvil y respeto a "reducir movimiento".
- No se agregan librerías ni dependencias de terceros: el sistema sigue siendo JavaScript simple con Firebase.
- v20.47: en celular el encabezado cabe en una fila (56 px en vez de 117 px: se ocultan el segundo logo, la ruta de navegación, la campana y la ayuda); en el Inicio, "Acción inmediata" va antes del gráfico semanal; el ejemplo del login usa el dominio institucional.

### 4.13 Login animado (v20.48)
- Solo presentación: panel de marca (azul SAR, acento verde) que se desliza entre "Ingresar" y "Recuperar acceso". IDs y manejadores de autenticación (`form-login`, `login-email`, `login-pwd`, `forgot-pwd-link`) no cambian; el formulario de recuperación reutiliza el mismo manejador.
- Sin "crear cuenta": las cuentas las crea el administrador. En móvil (<760px) no hay panel; se mantiene el enlace "¿Olvidó su contraseña?". Respeta `prefers-reduced-motion`. Archivo: `login-animado.js`.

### 4.14 Marca del Visor y animación del login (v20.49)
- Marca: hexágono (caja de insumos) + cruz clínica + punto verde SAR; archivos en `assets/logo/`. Aplicada por ahora solo en el login; falta favicon/ícono de app/encabezado.
- Login: el hexágono se dibuja, la cruz crece y el punto cae y late; al cambiar a "Recuperar" el hexágono gira 60° y el punto orbita 180°; al enviar credenciales el punto orbita (máx. 6 s). Respeta `prefers-reduced-motion`.

### 4.15 Marca en toda la app (v20.50)
- Marca en barra lateral, favicon (SVG + PNG 32), apple-touch-icon y manifest PWA (iconos 192/512 maskable, theme-color #1A3668). Reemplaza la "S" roja.

### 4.16 Directorio de errores y alertas (v20.51)
- `errores.js`: catálogo único de 36 códigos `SAR-<ÁREA>-NNN` (acceso, datos, inventario, compras, documentos, seguridad clínica, sistema) con significado, causa, solución y quién actúa.
- Los avisos de error/advertencia que coinciden con el catálogo muestran "Ref. CÓDIGO"; cada aparición se anota solo en el equipo local (máx. 100, sin datos de pacientes). Vista exclusiva de administración (menú "Directorio de errores").
- Para sumar un error nuevo: agregar una fila en el arreglo `C` de `errores.js` con los textos que lo identifican.

### 4.17 Sobregiro en actas de entrega y saldos contables (v20.52)
- Se puede entregar en un acta lo que aún no está cargado en el sistema (insumo existente sin stock o **ingreso manual**, que se asume físico). `quantity` nunca baja de 0: lo que falta queda como `sobregiro` del insumo. **Saldo contable = en sistema − sobregiro** (puede ser negativo); **disponible = máx(0, contable)**.
- Ingreso manual crea un insumo `provisional` en la bodega (o usa el existente con ese nombre). Se fusiona/valida al hacer el inventario.
- **Cuadre:** al ingresar la OC/SDC, "Cuadrar" (por insumo o todos) descuenta lo ya entregado del stock ingresado, deja el resto disponible y registra `CUADRE_SOBREGIRO` en el historial. Si se emite otra acta antes, cuadra automáticamente primero. Anular un acta retira el sobregiro correspondiente.
- Medicamentos controlados **no** pueden entregarse sin stock en sistema (circuito con folio DAU en registro separado).
- El documento del acta (PDF/Word) **no cambia de formato**: el sobregiro es solo registro interno (acta `conSobregiro`, item `sinRespaldo`, historial). Informes Excel (CSV): contable valorizado y disponible, en la vista Actas de entrega.
- Pendiente: mostrar el sobregiro en Existencias/Informes generales y cuadrar automáticamente en cada vía de ingreso.

### 4.18 ID de seguimiento del acta (v20.53)
- El ID de seguimiento es el número del acta (AE-AAAA-NNNN), que ya sale impreso; el documento no cambia.
- Cada insumo guarda `sobregiroDetalle` [{acta, qty}] (cuadre FIFO: se cubre primero el acta más antigua). Cada cuadre/anulación queda en el historial con `actaId`.
- Vista Actas de entrega → "Seguimiento de un acta": se escribe el ID y muestra por insumo entregado / con respaldo / sin respaldo / cuadrado / pendiente, más la línea de movimientos (entrega, cuadres con su OC/SDC, anulación). Descarga Excel (CSV).
- Los informes contable y disponible incluyen la columna "Actas con sobregiro (unidades)".

### 4.19 Flujo de compra SDC/Memo → OC → recepción (v20.54)
Según el cuaderno del encargado: CDP (lo genera Presupuesto, por centro) · SDC del encargado del centro (o memo) · publicación en Mercado Público (ID COT, adjudicación) · OC `1298355-XXX-AG26` (XXX = N° de orden) · guía de despacho/factura del proveedor · recepción conforme parcial o total · cuadro de distribución por centro (Adquisiciones Salud).
- Compra ágil: nuevo bloque **Origen (SDC/Memo)** y barra **Flujo de la compra** de 7 pasos (SDC/Memo → CDP → Publicada → Adjudicación → OC → Guía/factura → Recepción parcial/total).
- Nueva tarjeta **Pedido (SDC) vs orden de compra**: por producto pedido / comprado / recibido / falta comprar / falta recibir; avisa si "se compró la totalidad". Emparejamiento pedido↔OC: descripción igual → mismo orden → mayor parecido (≥0,5).
- Pendiente: lista de pedido de la SDC con sus propias cantidades distintas al ítem de la compra; alerta cuando la OC trae menos de lo pedido; enlazar recepción con el cuadre de sobregiro.

### 4.20 Memos, cuadro de distribución, presupuesto CDP y entregas por centro (v20.55)
- **Memos**: la OC trae `MEMO N°36-68-5 - …` (a veces en la 2.ª hoja). El lector guarda la lista `memos` (36, 68, 5) y se muestra en la OC.
- **Cuadro de distribución (PDF)**: segundo archivo opcional al ingresar la OC. Lee por posición cada columna (memo, centro, financiamiento, N° de CDP, neto/IVA/total, dirección de despacho, contraparte, contacto, correo, horario) y la cantidad de cada producto por columna; cruza con las líneas de la OC por código MP (o por parecido de descripción) y avisa si algo no cuadra. Las celdas combinadas (p. ej. dos memos de un mismo centro) se heredan. Manda sobre el cuadro de la compra ágil.
- **Presupuesto CDP (opcional)**: colección `CDP_Presupuesto` (categoría y/o N° de CDP + monto inicial). Lo comprometido **se calcula** desde las órdenes (total con IVA de cada columna), por N° de CDP o, si no hay, por la categoría de financiamiento: no se descuenta doble si la orden se corrige o se reingresa. Al ingresar una orden avisa si algún CDP/categoría quedaría sobregirado (se puede continuar).
- **Entregas por centro**: cada línea guarda `recibido`, `ingresado` (a stock) y `entregado` por columna. La recepción permite ingresar a stock de Bodega Central **cualquier columna** (así lo de otros centros se descuenta al entregarlo). Desde la OC, "Generar acta" arma el acta del centro con lo que está en bodega y aún no se entrega: mismo documento de siempre, descuenta FEFO, usa el sobregiro si falta respaldo, deja `oc` (OC, memo, CDP) en el acta y un evento en la bitácora. Se valida en la transacción que no se entregue más de lo ingresado; anular el acta devuelve stock y pendiente. Estados por columna: Aún no llega · En bodega · Entrega parcial · Entregado completo.
- Pendiente: que la entrega de una columna sin ingreso a stock (despacho directo del proveedor al centro) cierre sola con la guía; avisar cuando llega menos de lo pedido.

### 4.21 Actas con pestañas y sección Auditoría (v20.62)
- **Actas de entrega** se divide en tres pestañas, con el mismo estilo de la barra superior: *Emitir acta* (el formulario de siempre), *Actas emitidas* (historial con PDF/Word/Anular) y *Seguimiento de acta* (búsqueda por ID).
- **Saldos contables y disponibles** salen de Actas y pasan a una sección propia de la barra lateral, **Auditoría** (grupo Movimientos), con el mismo bloqueo por rol que Actas (el enfermero no la ve). Datos y cuadre de sobregiro no cambian.
- Los documentos (actas, informes) no se tocan.

### 4.22 Auditoría UX y primeros arreglos (v20.63)
- Agente `ux-ui-flujo` (`.claude/agents/`) y `tools/auditoria-ux.js` (solapes, recortes, objetivos < 28 px; ignora campos dentro de `<details>` cerrados).
- **Toma de inventario**: la cabecera deja visibles solo Exportar + dos menús (*Google Sheets ▾* y *Más ▾*, con Limpiar sesión al final y en rojo); los IDs de los botones no cambian. El panel del formulario deja de quedar cortado en pantallas bajas (sticky solo si caben 800 px de alto). Menú y título se llaman igual: *Toma de Inventario*.
- Objetivos táctiles ≥ 40 px en enlaces de pie del Panel, "+ Nueva categoría", búsqueda y selectores; el recuadro del escáner enfoca el campo al hacer clic.
- Pendiente (auditoría): reordenar el formulario de toma, ubicaciones desde `Bodegas`, unificar pestañas del Inventario semanal, mover "Cerrar inventario", una sola primaria en Ingresos, modal de cuadre en Auditoría.

### 4.23 Recepción de mercadería solo SAR (v20.64)
- **Alcance**: del cuadro de distribución solo importa la columna **SAR**; las demás (p. ej. Nehuén) se omiten y la OC guarda solo la lista `otrosCentros` (centro y memo) como referencia. Las líneas de otros centros quedan en la OC sin cantidad para SAR.
- **Lector**: nueva variante B del cuadro (memo y CDP en el encabezado de la columna, código MP entre paréntesis, pie con NETO/IVA/TOTAL/PRESUPUESTO/SALDO). Presupuesto y saldo se leen y guardan en la columna, **sin descontar** todavía (el CDP se trabaja más adelante). Probado con la OC 1298355-911-CM26: 22 líneas SAR, sin avisos.
- **Flujo**: llega la OC → se ingresa con su cuadro → al llegar el camión, **Recibir mercadería** (lista de pendientes con ✔ por línea, *Recepción total*, cantidades parciales, guía, lote y vencimiento, incidencias) → lo recibido entra al stock de Bodega Central → las actas de entrega descuentan desde ahí. Lo no recibido queda pendiente y se baja con **Pendientes (CSV)**.
- Pendiente: vista "por recibir" en Existencias, adjuntar el archivo de la guía/factura.

### 4.24 v20.65 — Recepción de OC: ficha y validaciones
- Modal de recepción ancho, acciones fijas abajo, tarjetas en móvil; "Guardar recepción" con confirmación en dos pasos si hay avisos (producto nuevo, sin vencimiento, guía repetida).
- Bloqueo duro: cantidad entera y sin superar lo pendiente (también dentro de la transacción); vencimiento pasado rechazado.
- Ficha: banner "siguiente paso", datos/memos plegables, líneas sin SAR ocultas, aviso de otros centros; entregas solo si hay otros centros.
- Aceptación implícita si ya se recibió mercadería; totales acotados por línea; correo se envía después de guardar; cerrar con pendientes advierte las unidades.
- Insumos nuevos llevan name_lowercase; se guarda ultimaGuia (prefill en Recepción conforme); al ingresar una OC desde PDF se abre su ficha.
- Pendiente: descuento de CDP/presupuesto, "por recibir" en Existencias, adjuntar guía, anular recepción, multi-lote por línea, actas ligadas a OC.


### 4.25 v20.66 — Ajustes tras la prueba de recepción (video del usuario)
- Seguimiento de OC: buscador de órdenes en la lista; el título de la ruta superior vuelve a la lista cuando hay una ficha abierta.
- Menú lateral: queda un solo botón de expandir/contraer (el del menú); ya no tapa el texto "ERP MÉDICO • RED ASISTENCIAL".
- La aceptación del proveedor es opcional: el banner lleva directo a "Recibir mercadería"; "Registrar aceptación" queda en un solo lugar.
- Avisos de confirmación (cerrar seguimiento, emitir acta, presupuesto) con ventana centrada de la identidad visual (sin window.confirm).
- Recibir mercadería: lote y vencimiento son opcionales (casilla "Anotar lote y vencimiento ahora"); la hora de llegada la pone el sistema; cada recepción tiene ID propio `REC-<orden>-NN` (evento, historial y texto).
- Recepción conforme: archivo `RC_<orden>.pdf`; Total/Parcial viene preseleccionado según lo pendiente.
- Pendiente: editar lote/vencimiento después del ingreso, reportar REC-ID en Auditoría, destinatarios fijos (compras, M. Quintanilla, M. Bustos) cargados en la lista de la orden.

### 4.26 v20.67 — Correos de recepción, lotes posteriores y ID en Auditoría
- Correo de cada recepción: siempre a mariel.quintanilla@, compras.sar@ y matias.bustos@ (cormumel.cl). Recepción conforme: Para paulina.carrasco@; Cc daniela.medina@, carolina.ortiz@, nadia.sanchez@, sar.melipilla@, matias.bustos@.
- Botón "Lotes y vencimientos" en la ficha: completa lote/vencimiento de lo ingresado sin ellos (parcial o total); mueve unidades del lote "S/L" al nuevo en el stock y deja un evento LOTE en la bitácora.
- Cada recepción guarda `recepciones[{recId, fecha, hora, guia, unidades, usuario, detalle}]` en la orden; Auditoría muestra "Recepciones de mercadería" con buscador por REC-ID, orden o guía.

### 4.27 v20.68 — Ficha de la orden por etapas
- El estado de plazo (chip rojo/verde) va dentro de la tarjeta de fechas, no suelto en el encabezado.
- Un solo botón "Recibir mercadería": vive en el banner "Siguiente paso". "Lotes y vencimientos" y "Descargar pendientes" aparecen recién cuando ya se recibió algo; "Recepción conforme" aparece en el banner (parcial si falta mercadería, normal si está todo).
- La sección "Destinatarios del correo" sale de la ficha; los destinatarios fijos (recepción y recepción conforme) se muestran en "Configurar correo".

### 4.28 v20.69 — Cabecera de la orden, lista y recibir mercadería
- Tarjeta "Plazo de la orden": estado (chip) arriba a la derecha dentro del recuadro, fechas en rejilla pareja, "Registrar aceptación" como enlace discreto (aceptación opcional).
- Lista de órdenes: tarjetas de 340 px mínimo; el chip de plazo baja bajo el número y ya no se sale de la tarjeta.
- "Pedido y recibido" es plegable (cerrado por defecto; recuerda lo que eliges) y muestra las unidades recibidas en el título.
- "Recibir mercadería" abre al instante: el inventario y la bodega se leen en segundo plano; si algo falla se muestra un aviso en vez de quedar mudo.
- Pendiente de diseño: guardar productos y proveedores de cada OC en un catálogo propio (con foto por ID de producto).

### 4.29 v20.70 — Pulido UX de la ficha (revisión del agente ux-ui-flujo)
- "Registrar aceptación" pasa al banner como botón secundario (la tarjeta de plazo queda pareja); pie administrativo separado con "Cerrar seguimiento" a la derecha; títulos de tarjeta en azul de marca; "Registrar nota" más discreto; radios con --shape-card.

### 4.30 v20.71 — Bodega de destino en la recepción
- "Recibir mercadería" pide la bodega de destino (por defecto Bodega Central, listada primero); el stock, el historial y el evento guardan esa bodega y la lista de productos corresponde a ella.
- "Lotes y vencimientos" respeta la bodega de cada ingreso (las recepciones anteriores cuentan como Bodega Central).

### 4.31 v20.72 — Fase "órdenes de compra": accesos rápidos, bodega nueva al recibir, lo clínico oculto
- Recibir mercadería: botón "+ Nueva bodega" (solo admin) crea la bodega en la misma colección que la sección Bodegas; los estantes/ubicaciones se asignan después desde Bodegas (por ahora solo la bodega transitoria los usa).
- Flujo acordado: crear/elegir bodega → recibir mercadería → recepción conforme → en Existencias ubicar los productos en la bodega asignada.
- Accesos rápidos con nombre explícito (menú "Accesos" y bloque en Inicio): Ingresar orden de compra (PDF), Seguimiento de órdenes, Bodegas, Actas de entrega.
- (Corregido en 4.32: lo clínico no se oculta como sección; queda sin datos.)

### 4.32 v20.73 — Fase "órdenes de compra": secciones visibles pero sin datos de prueba
- Las secciones (indicadores, urgencias, precaución, flujo semanal, Bandejas de Turno) y el menú vuelven a estar; lo que no aparece es la información de prueba.
- Interruptor `FASE_SOLO_OC` (script.js, true): las lecturas de Firestore filtran los Insumos sin `origenOC:true` y todas las Bandejas_Turno. No se borra nada.
- Cada recepción de OC marca el insumo con `origenOC:true`; desde ahí aparece en Existencias, Inicio y demás. Para ver todo otra vez: `FASE_SOLO_OC = false`.
- Los movimientos del Historial no se filtran.

### 4.33 v20.74 — Avance de la recepción e informes
- Al guardar una recepción se muestra un panel de avance (validando → buscando productos → guardando y subiendo unidades al stock → correo) y al final un aviso "Recepción cargada" con el ID, las unidades y la bodega.
- La recepción queda registrada en la orden (`recepciones[]` con bodega, productos, lote y vencimiento), en Auditoría y en los informes contable y disponible: ahora incluyen todo el stock (no solo lo con sobregiro) y una sección "Recepciones de orden de compra".

### 4.34 Archivos de la orden y envío opcional de la recepción conforme (v20.75)
- Cada archivo cargado en una orden (PDF de la OC, cuadro de distribución, guía de despacho, acta y guía/factura de la recepción conforme) se guarda en `Seguimiento_OC/{id}/Archivos` (contenido en `Partes`, trozos de ~700 KB; máx. 8 MB). Se listan en la ficha ("Archivos de la orden") y se pueden abrir cuando se necesite. No se modifican; solo un administrador puede borrar. Requiere desplegar `firestore.rules`.
- Recepción conforme: casilla "Enviar correo a la lista" siempre marcada por defecto; si se desmarca, el acta se emite y se guarda sin enviar correo.
- Los datos viven en Firestore: los despliegues del sitio (hosting) no los tocan. BigQuery no es necesario por ahora; una copia periódica de Firestore queda como opción.

### 4.35 Catálogo de productos (v20.76)
- Colección `Catalogo_Productos` (clave: código Mercado Público, o la descripción). Se alimenta sola al ingresar cada orden (descripción, código, proveedor, última OC, neto) y aprende el nombre de inventario usado al recibir; en la recepción ese nombre se autocompleta y se sugiere en la lista.
- Botón "Catálogo de productos" en Seguimiento de órdenes: búsqueda y foto opcional por producto (reducida a ~220 px y guardada en el propio documento).
- Notas, incidencias y recepciones siguen quedando en la bitácora inmutable de la orden (`Eventos`) y en `incidencias`/`recepciones`.

### 4.36 Acta de recepción conforme según modelo y bodegas en Actas (v20.77)
- El PDF reproduce el modelo "Recepción conforme producto o servicio (parcial)" de la Corporación: logo Corpo, datos del proveedor (nombre, RUT, OC), fecha, caja "Que se recibió conforme en forma PARCIAL/TOTAL…" con viñetas "DESCRIPCIÓN (CANTIDAD: n)", línea de firma y "Nombre Contraparte Técnica: Mariel Quintanilla L." (editable). Archivo: `RC<N° orden>.pdf`.
- Actas de entrega: la lista de bodegas de origen incluye las fichas de Bodegas más toda bodega con stock y la Central, para que lo recibido siempre se pueda entregar.

### 4.37 Acta de entrega según el modelo del 03-11-2026 (v20.78)
- Cada producto entregado dice "— Entregado: N unidades con fecha del dd/mm/aa". El archivo se llama "ACTA DE ENTREGA - <BODEGA DE ORIGEN> - dd-mm-aaaa".
- Si el acta se emite desde una orden de compra, el PDF queda guardado además en "Archivos de la orden".

### 4.38 Nombre de la bodega editable (v20.79)
- La bodega activa existente no tenía nombre (se veía "S/I" y no aparecía en Actas ni en la tabla de stock). En la ficha de cada bodega, el administrador puede poner/cambiar el nombre (por defecto propone "Bodega Central"); si cambia, el stock que figuraba con el nombre anterior pasa al nuevo. Las bodegas sin nombre se muestran como "Sin nombre".
- "Stock Local por Sucursal" pasa a "Stock Local por Bodega".

### 4.39 Pendientes en el acta de entrega desde una orden (v20.80)
- Modelo ANIDES (16-10-2026): si una línea se entrega solo en parte, el acta dice "— Solicitado: S | Entregado: E | Pendiente: P" (E acumulado de la orden para ese centro). Lo solicitado que no entra en el acta (no llegó o no se entrega ahora) se agrega solo a "PRODUCTOS SOLICITADOS QUE AÚN NO LLEGAN (pendientes de entrega)" con su cantidad pendiente.

### 4.40 Recepción conforme con firma y timbre, modal de bodega y centros guardados (v20.82)
- El acta de recepción conforme lleva la firma y timbre de la contraparte técnica (Mariel Quintanilla L.) tomados del modelo vigente (`assets/firma-contraparte-mariel.png`); solo se incluye si la contraparte es ella y la casilla está marcada. Texto "Que se recibió conforme en forma Parcial/Total de los productos…" y "(CANTIDAD:n)" como en el modelo RC128355-684-AG26.
- Ficha de bodega: modal ancho en dos columnas (datos a la izquierda, estantes a la derecha) con scroll.
- Actas de entrega: lista de centros = base + centros guardados (`Centros_Entrega`) + centros de actas anteriores; botón "+ Guardar este centro" y guardado automático al emitir. Requiere desplegar `firestore.rules`.

### 4.41 Agregar archivos a una orden y regenerar la recepción conforme (v20.84)
- "Archivos de la orden" tiene "Agregar archivo" (orden de compra, cuadro, guía, factura, etc.) para documentos cargados antes de existir esta función.
- "Regenerar recepción conforme (modelo vigente)" rehace el acta de una recepción ya registrada con el modelo actual (firma y timbre incluidos), la descarga y la guarda como `RC<orden>.pdf`; la versión anterior queda en los archivos y el evento queda en la bitácora.

### 4.42 Fotos de productos desde Mercado Público (v20.85)
- El código entre paréntesis de cada producto del cuadro de distribución (p. ej. "(4540135)") se busca en la tienda de Convenio Marco (`/aseo3/catalogsearch/result/?q=<código>`): la página del producto trae la foto (og:image). El archivo de la foto NO es el código (4540135 → 4/5/4540128.jpg), por eso se guarda el archivo en `Catalogo_Productos.imagenMP`; la imagen se muestra directo desde la tienda.
- `assets/imagenes-mp.json` trae las 23 fotos del cuadro 1298355-911-CM26 ya resueltas. Para códigos nuevos el Apps Script (acción `imagenes`, hay que volver a pegarlo) consulta la tienda; sin eso, la foto se puede subir a mano en el catálogo.
- La foto aparece en Catálogo de productos, Recibir mercadería, Actas de entrega (stock) y Existencias, asociada por código o por nombre. Una foto subida a mano tiene prioridad sobre la de la tienda.
- Limitación: la búsqueda automática solo usa la tienda "aseo3"; para otras (p. ej. útiles de oficina) hay que agregarlas en `TIENDAS` del script.

### 4.43 Fotos ampliables, más pantallas con foto y Catálogo de Insumos real (v20.86)
- Clic en cualquier foto de producto la abre ampliada (Esc o clic fuera cierra). Aplica a Existencias, catálogo, recepción, actas y bodegas.
- Fotos también en "Pedido y recibido", "Entregar" (OC) y Stock Local por Bodega.
- Códigos nuevos sin Apps Script: se prueban los nombres de archivo habituales (código−7, con o sin `_1`) cargando la imagen; si ninguno existe queda sin foto. Los 23 códigos conocidos siguen este patrón.
- "Catálogo de Insumos" (menú Compras) deja de mostrar datos de ejemplo: lista Catalogo_Productos con foto, código MP, proveedor y stock por bodega (`catalogo-vista.js`). Los KPI cuentan productos, con stock y sin stock.

### 4.44 Acta de prueba y eliminar acta (v20.87)
- Actas de entrega → "Probar el formato": genera PDF o Word con los productos elegidos (y los pendientes/solicitado de la OC si corresponde) para compararlo con el modelo. N° `PRUEBA-…`; NO descuenta stock, no toca la orden ni el correlativo. Queda en Historial_Movimientos como `ACTA_PRUEBA` (sin efecto en stock) para los informes contable y disponible.
- "Eliminar acta" (antes "Anular", solo administrador): devuelve el stock a la bodega de origen, vuelve lo entregado a pendiente en la OC, borra el archivo del acta en los archivos de la orden y deja el registro `ANULACION_ACTA` en el historial. El acta queda marcada ANULADA (no se borra el registro, por trazabilidad).

### 4.45 Lector de órdenes: formato "compra ágil" y Excel (v20.88)
- La orden de compra de compra ágil (N° …-AG26) trae la cantidad como "124 Unidad", el encabezado "Cantidad / Unidad", sin pie "Orden de Compra…" y con notas "PRESUPUESTO MÁXIMO/DISPONIBLE" y "*EL PROVEEDOR DEBE AJUSTARSE…" dentro de la especificación: el lector ya las entiende y recorta esas notas de la descripción. El código de la 1.ª columna es el rubro (41115830 para todos), no un ID de producto: NO se usa como código MP (sin ID no hay foto automática).
- El cuadro de distribución puede venir en Excel (`extraerDistribucionExcel`): memos/CDP en el encabezado; si un centro trae varias columnas con el mismo memo (SAR 3565 y 3568) se juntan en una sola (clave `centro-memo`, CDP "3565-3568", montos sumados). Lee NETO/IVA/TOTAL/PRESUPUESTO/SALDO del pie.
- La orden también puede subirse en Excel (lectura genérica, con aviso de revisar). Los dos recuadros aceptan PDF o Excel y se acomodan solos si el archivo está en el recuadro equivocado. Si el archivo es una recepción conforme, guía o factura, el mensaje lo dice.
- Para que el lector aprenda otras variaciones: enviar el archivo y se agrega como caso al lector (no hay aprendizaje automático).

### 4.46 Foto de productos sin ID de Mercado Público (v20.89)
- Compras ágiles y otros productos sin ID: en el Catálogo de productos cada fila tiene "Buscar foto" (abre Google Imágenes con el nombre), "Pegar" (imagen copiada con clic derecho → Copiar imagen; se reduce y se guarda en el producto) y "Subir". No hay búsqueda automática por nombre: requeriría un servicio de búsqueda con clave.

### 4.47 Ajustes móviles tras revisión UX/UI (v20.90)
- Tabla de revisión de "Ingresar orden" apilada en teléfono; catálogo de productos con botones a todo el ancho (y sin "Pegar" en pantallas táctiles); recepción con Pedido/Recibido/Pendiente en una fila; pestañas de actas con scroll horizontal; botones táctiles ≥44 px; Eliminar acta separado en rojo; `accept` de Excel con tipos MIME para el selector del teléfono; modal con `90dvh`.

### 4.48 Fotos de la tienda: se confirman antes de usarse (v20.91)
- Una foto de Mercado Público solo se muestra si está **confirmada**. Las de la tabla `assets/imagenes-mp.json` (verificadas contra la tienda) entran confirmadas; las que obtiene el Apps Script o las que se "suponen" por el nombre de archivo quedan `por_confirmar` y NO se ven en ninguna pantalla.
- Si la descripción ya existe en el catálogo con otro código, el producto nuevo queda con `avisoCodigo` y su foto `por_confirmar`; además la búsqueda por nombre nunca devuelve la foto de un producto con otro código.
- Catálogo de productos → "Fotos por confirmar": muestra el candidato, enlace a la tienda ("Ver en la tienda") y los botones "Es este producto" / "No es" (descartada). Queda quién confirmó (`confirmadaPor`).

### 4.49 Avance con la marca, foto candidata en la orden y totales coherentes (v20.92)
- `progreso.js` (`SAR_Progreso`): una sola animación con el logo SAR (anillo que gira, pasos, ✔ final y aviso al costado) para ingresar orden, recepción, emitir/eliminar acta, acta de prueba, regenerar recepción conforme y actualizar catálogo. Toda carga, guardado o modificación nueva debe usarla.
- En "Pedido y recibido" (y en las tablas de la orden) la foto aparece aunque esté por confirmar: con borde punteado y "?" (título "Foto por confirmar"); al ampliarla avisa que falta confirmar. En el resto del sistema solo se ven las confirmadas.
- Cuadro de distribución: IVA y total de cada columna se verifican (IVA = 19 % del neto, total = neto + IVA); si lo leído no cuadra (celdas pegadas, p. ej. $138.623.686.281) se corrige y se avisa.

### 4.50 Editar actas ya emitidas y recepción conforme (v20.93)
- Actas de entrega → Actas emitidas → **Editar** (administrador): cambia centro, fecha, productos y cantidades (quitar/agregar de la bodega de origen), pendientes, documentos y firmas. En una transacción deshace lo entregado antes (lotes, sobregiro, lo entregado de la OC) y aplica lo nuevo; deja `EDICION_ACTA` en el historial (informes contable/disponible), rehace el PDF y reemplaza el archivo de la orden. `firestore.rules` permite al administrador actualizar actas EMITIDA→EMITIDA.
- Actas de oxígeno: Editar permite quitar balones (vuelven a SAR como llenos), agregar balones llenos o cambiar la serie, y cambiar centro/documentos/firmas; cada balón deja su evento.
- Recepción conforme: botón **Editar recepción conforme** (fecha, guía/factura y N°, contraparte, quien recibe, parcial, observaciones); rehace el acta y reemplaza el archivo. Productos y cantidades siguen lo recibido en la orden.
- Catálogo de Insumos: los productos con recepción pendiente llevan "Pendiente de recepción: N un. (OC …) · aún no está en stock".

### 4.51 Órdenes históricas y auditoría de ediciones (v20.94)
- Al ingresar una orden, la casilla **Orden histórica** la carga solo para trazabilidad: queda cerrada, con lo pedido marcado como recibido en la fecha indicada, con orden, cuadro, recepción conforme y acta de entrega adjuntos, y **no mueve stock** (ese stock ya se consumió o se cuenta en la toma de inventario). Evento ESTADO "Orden HISTÓRICA".
- Toda edición de acta de entrega/oxígeno pasa por la misma transacción que la emisión: lo quitado vuelve a bodega/lotes, lo agregado descuenta con FEFO y, si falta, queda como sobregiro visible; el movimiento EDICION_ACTA entra a los informes contable/disponible y al seguimiento del acta.
- Animación del logo (SAR_Progreso) también en entrega y acciones de oxígeno.

- v20.95: botón "Cargar productos y fotos" también en Catálogo de Insumos; la etiqueta "Pendiente de recepción" reconoce la columna SAR por nombre.

- v20.96: el script de Apps Script descubre solo las tiendas de Convenio Marco y busca el código en todas (antes solo aseo3); recuerda resultados 6 h.

- v20.97: botón "Buscar fotos de esta orden" en Pedido y recibido.

### 4.52 Correo de recepción conforme según el modelo real y diagnóstico de fotos (v20.98)
- Correo tipo (copiado del enviado por Compras SAR): asunto `RC<N° de orden>`; cuerpo "Estimada: / Espero se encuentre bien. Adjunto RC<N° de orden> de <PROVEEDOR> / Saludos Cordiales. / <nombre>."; firma HTML con logo SAR, "Compras SAR · Analista de compras y adquisiciones · Real audiencia #980, Melipilla · 2 2568 8652 · www.corpomelipilla.cl". Adjuntos: acta `RC<N° de orden>.pdf` y la guía/factura. Para: Paulina Carrasco; Cc: lista base (configurable).
- Apps Script: remitente visible "Compras SAR" y Responder-a compras.sar@cormumel.cl. El envío sale de la cuenta donde corre el script (hoy datosgestionsaraera@gmail.com); para que salga desde compras.sar@cormumel.cl el script debe correr en esa cuenta (requiere que TI de la Corporación permita scripts propios) o configurarse como alias "Enviar como".
- "Buscar fotos de esta orden" explica el resultado: productos sin código, ya con foto, encontrados, y por qué no se encontró (tienda, clave o conexión).

### 4.53 Bitácora de la orden con comentarios, etapa y archivos (v20.99)
- La bitácora de cada orden (también cerradas o históricas) admite comentarios con fecha, hora y autor, etapa opcional (en proceso, despachada…), y archivos adjuntos que se abren desde el propio comentario.
- "Agregar archivo" acepta un comentario y deja un evento "Archivo" en la bitácora. Todo es inmutable.
- El envío de correo en los comentarios queda desmarcado por defecto; el correo automático sigue pendiente por decisión del usuario.

### 4.54 PENDIENTE para la próxima fase: insumos sin orden, ID de producto y actas con pendientes (pedido 05-11-2026)
Registrado para retomarlo cuando haya sistema; aún NO implementado.
1. **Insumo no existente en el catálogo (al crear un acta):** si el usuario ingresa un insumo que no viene de ninguna orden, el sistema guarda su nombre en el catálogo para futuras coincidencias/referencias y pide en ese momento el **ID del producto** (Mercado Público; después sirve para asociar la foto).
2. **Productos ingresados a mano ("sin respaldo"):** deben quedar en una lista para poder **asociarlos después a una orden de compra**. Lo mismo para las actas con productos pendientes (sea un producto ya en el sistema o uno nuevo que no estaba).
3. **Stock al agregar un producto al acta:** el sistema pregunta cuánto se agrega: stock total (ej. 30), cantidad entregada, y el **pendiente** se toma de la diferencia. El acta queda con la subdivisión entregado/pendiente y se hace la cuadratura completa ya acordada (stock, contable/disponible, auditoría).
4. **Buscador de productos en el acta:** cada resultado muestra **disponible, descripción completa, fotografía e ID**.
5. **El ID del producto debe mostrarse en todos los lugares donde aparece un producto** (existencias, actas, recepción, catálogo, toma de inventario, ¿Dónde está?, etc.).

### 4.55 Implementado (v21.00): ID de producto, insumos sin orden y pedido/pendiente en actas
- El ID del producto (código Mercado Público) se guarda en cada insumo (`codigoMP`) y se muestra en el buscador del acta (con foto y disponible), en el acta, en Pedido y recibido/Recibir/Entregar de las órdenes, en Existencias y en los informes contable/disponible (columna "ID producto"). El buscador del acta también busca por ID.
- Ingreso manual en un acta: pide nombre (con sugerencias del catálogo) e ID; si falta el ID pregunta antes de seguir. Al emitir, el nombre y el ID quedan en el catálogo (`sinOrden`, origen MANUAL) y el insumo provisional lleva el ID.
- Al recibir una orden, si ya existe un insumo con ese ID (p. ej. el ingresado a mano) se suma a ese mismo insumo y se cuadra el sobregiro.
- Acta: cada producto admite "Pedido" (total solicitado) y "Entregar"; la diferencia queda como pendiente y el acta muestra "Solicitado | Entregado | Pendiente" (modelo ANIDES).

### 4.56 Animación en bodegas y "Asignar ID" en informes (v21.01)
- Guardar nombre y configuración de bodegas, y cuadrar un insumo, usan la animación única de avance.
- En el informe contable/disponible, los insumos provisionales sin ID tienen "Asignar ID": guarda el ID en el insumo y en el catálogo; al recibir la orden con ese ID se suman al mismo insumo.

### 4.57 Toda pantalla que carga muestra la animación de la marca (v21.02)
- `SAR_Progreso.cargando(texto)` pinta el logo SAR con anillo girando dentro de la pantalla mientras carga. Reemplaza los textos "Cargando…" sueltos (actas, oxígeno, informes, órdenes, compras ágiles, bodegas, catálogo). Toda pantalla nueva que cargue datos debe usarlo.
- Actas de entrega carga catálogo, bodegas, centros e historial en paralelo para abrir más rápido.

### 4.58 Anular una recepción de mercadería (v21.03)
- Solo administradores. En la ficha de la orden, "Recepciones registradas" → Anular (pide motivo). Lo recibido vuelve a "por recibir", se retira del stock lo que ingresó (primero el lote registrado, luego S/L, luego FEFO inverso) y queda en la bitácora ("Recepción anulada"), en el historial (ANULACION_RECEPCION) y en el informe de recepciones con estado ANULADA.
- Se bloquea si ese stock ya se usó (actas de entrega u otros movimientos): primero se eliminan esas actas. La recepción conforme ya emitida no cambia sola: se edita o regenera aparte.
- Las recepciones anteriores al registro detallado (sin detalle por línea en la bitácora) no se pueden anular automáticamente.

### 4.59 Ingreso rápido de inventario (v21.04)
- Nueva pantalla "Ingreso rápido" (Inventario): se elige o crea una bodega (p. ej. el camión), se pega la lista (Excel/texto, o lo que se lea de una fotografía) o se escribe en una tabla editable y se confirma. Cada producto entra con ID, lote y vencimiento, queda en el historial (INGRESO_INVENTARIO, "Inventario inicial") y se ve en todo el sistema (origenOC). El nombre y el ID quedan en el catálogo.
- Reemplaza para este uso a la "Carga masiva (Excel)" antigua, cuyos insumos no se muestran en la fase actual y no llevan ID ni lotes.
- Las fotografías de productos se leen en la conversación (Claude) y se vuelcan a esta pantalla; leer fotos directamente desde el sitio requiere una clave de API y queda para más adelante.

### 4.60 Ingreso rápido leyendo fotografías (v21.06)
- "Leer desde fotos" en Ingreso rápido: la app reduce las fotos y las envía al Apps Script (acción `foto`), que las lee con la API de Claude y devuelve nombre, código del fabricante (ART), lote, vencimiento (nunca la fecha de fabricación/esterilización), contenido, cajas visibles y dudas. Los productos quedan en la tabla editable para revisar antes de ingresar; las dudas se muestran sobre cada fila.
- La clave de la API (`ANTHROPIC_API_KEY`) se guarda solo en Propiedades de la secuencia de comandos del Apps Script; nunca en el repositorio ni en el sitio. La cantidad es una sugerencia (cajas visibles): siempre se confirma.

### 4.61 Productos que ya están en bodega pero llegaron con una orden (v21.06)
- El Ingreso rápido es donde esos productos entran al stock del centro. Tiene un campo opcional "N° de orden de compra de origen" que queda en el historial y en el insumo (`ultimaOC`).
- Para no contar el stock dos veces, en esa orden la recepción se registra SIN marcar "Ingresar al stock" (queda como "Recibido, sin ingresar a stock").

### 4.62 Foto por descripción cuando el producto no tiene ID (v21.07)
- Si una línea de la orden no trae código, "Buscar fotos de esta orden" pide al Apps Script (acción `porDescripcion`) buscar la descripción en todas las tiendas de Convenio Marco y elegir el resultado más parecido (mínimo 60 % de las palabras clave). La foto queda SIEMPRE "por confirmar" y se guarda el título hallado (`fotoTitulo`) para compararlo.

### 4.63 Avance por producto al buscar fotos (v21.08)
- "Buscar fotos de esta orden" muestra una línea por producto (N de M, descripción y resultado: encontrada / por descripción / ya tenía / sin foto).

### 4.64 Tiendas de Convenio Marco en el script (v21.09)
- El script solo buscaba en `aseo3` (la portada no publica las tiendas), por eso las fotos de insumos médicos no aparecían. Ahora usa lista fija: `insumos2` (Insumos y Dispositivos Médicos), `aseo3` y `escritorio3`. Los glucómetros/tiras Accu-Chek no están en esas tiendas: su foto va a mano.

### 4.65 Pendientes por entregar y aviso en la campana (v21.10)
- Pantalla "Pendientes por entregar" (menú, junto a Actas): por centro, lo pedido y aún no entregado según las actas (pedido − entregado; las actas anuladas no cuentan; entregas posteriores lo descuentan), con el stock disponible y estado (completo / parcial / sin stock).
- Botón "Preparar acta con lo disponible": abre Actas de entrega con el centro y los productos ya cargados (cantidad = lo que hay en stock, pedido = lo pendiente).
- La campana muestra un número cuando hay stock para entregar algo pendiente (se revisa al abrir la app y cada 10 min); al pulsarla lista los centros.
- Todo producto ingresado a mano en un acta queda en el Catálogo de productos (antes solo si era nuevo en la bodega).

### 4.66 Pendientes por entregar: vista condensada e impresión (v21.11)
- Una fila por centro (pendientes y si hay stock para entregar); al pulsar se abre el listado de ese centro. Botón "Imprimir listado con fotos" (todos los centros, una hoja por centro) o "Imprimir este centro". El encabezado del documento lleva el logo de la Corporación.
- Se quitó de esta pantalla el botón "Preparar acta"; generar el acta desde aquí queda pendiente (la función `precargar` sigue en actas-entrega.js).

### 4.67 Hoja de picking, fotos pendientes e ID desde el acta (v21.12)
- Pendientes por entregar: "Hoja de picking" (por centro o de todos): casilla, foto, producto/ID, dónde está (bodega y estante), lote que vence primero, cantidad a retirar y pendiente; abajo, lo que no tiene stock. Solo se retira lo que hay (mín. entre pendiente y disponible).
- "Buscar fotos que faltan": busca por ID (o por descripción si no hay ID) las fotos de los productos pendientes sin foto y las deja "por confirmar" en el catálogo.
- En un acta, un producto del stock sin ID muestra un campo para escribirlo; al emitir, el ID queda en el insumo y en el catálogo, y desde ahí se busca la foto.

### 4.68 Foto por descripción al emitir un acta (v21.13)
- Al emitir un acta, los productos sin foto se buscan en segundo plano (por ID; si no hay ID, por la descripción en las tiendas de Convenio Marco) y quedan "por confirmar" en el catálogo. No se asigna ID automáticamente: el número que muestra la tienda puede no coincidir con el ID de la orden (sin verificar), por eso el ID lo escribe el usuario.

### 4.69 Impresión más compacta (v21.14)
- Hoja de picking y listado de pendientes: los centros ya no empiezan cada uno en una hoja nueva (quedaban hojas casi vacías); se siguen uno tras otro separados por una línea, con fotos y espaciado más pequeños. Una fila nunca se corta entre dos hojas.

### 4.70 Búsqueda por ID en todos los buscadores y foto desde el acta (v21.15)
- `id-producto.js` une por nombre el ID de insumos y catálogo: Existencias, Ajuste de stock, Historial, Toma de inventario y ¿Dónde está? ahora encuentran un producto escribiendo su ID (Catálogo y Actas ya lo hacían).
- En cada producto del acta que aún no tiene foto, un desplegable "Agregar foto del producto" permite cargarla (se reduce y se guarda en el catálogo al emitir).

### 4.71 Fotos de producto: WEBP y todos los formatos (v21.16)
- Los selectores de foto (acta, catálogo "Subir", Ingreso rápido) aceptan explícitamente WEBP, JPG, PNG, GIF, BMP y AVIF (la tienda de Convenio Marco entrega WEBP). Cualquier formato se reduce y se guarda como JPEG; se verificó que un WEBP se lee y convierte bien.

### 4.72 Foto en el formulario de ingreso manual del acta (v21.17)
- El formulario "¿No está en el sistema? Ingreso manual" tiene el botón "Cargar foto del producto (opcional)" (WEBP, JPG, PNG…): la foto se ve en miniatura, se agrega con el producto y queda en el catálogo al emitir. (Antes solo aparecía en la fila ya agregada.)

### 4.73 Aviso de versión nueva (v21.18)
- Si hay una versión publicada distinta de la que tiene abierta el navegador, aparece abajo el aviso "Hay una versión nueva del visor" con el botón Actualizar (se revisa cada 3 min y al volver a la pestaña). Motivo: el botón de foto del acta ya estaba desplegado pero la pantalla abierta seguía en la versión anterior.

### 4.74 Entrega 0 con pedido = pendiente del centro (v21.19)
- En el acta (ingreso manual o producto del stock) se puede poner cantidad a entregar 0 con un pedido mayor: el producto no mueve stock ni genera sobregiro, queda en la lista de pendientes del acta con su ID y aparece en "Pendientes por entregar" del centro. Su nombre/ID/foto se guardan en el catálogo.
- El acta debe llevar al menos un producto con cantidad a entregar mayor que 0 (un acta solo de pendientes queda para después si se necesita).

### 4.75 Ingreso manual no se cierra al cargar foto (v21.20)
- Al elegir o quitar la foto del producto manual en el acta, solo se actualiza la vista previa en el sitio; ya no se redibuja el acta, así que el apartado "Ingreso manual" queda abierto y con lo escrito.
- El estado abierto/cerrado del apartado se recuerda durante la edición del borrador.

### 4.76 Acta solo de pendientes (v21.21)
- Si el centro pidió un producto que aún no se recibe, se deja cantidad a entregar 0 con el pedido: el acta se puede emitir aunque TODOS los productos vayan en 0; no mueve stock y todo queda en "Pendientes por entregar" del centro (con nombre, ID y foto al catálogo).
- Sigue siendo obligatorio que cada línea tenga entrega mayor que 0, o 0 con pedido mayor que 0.

### 4.77 Pendientes coherentes con el stock (v21.22)
- Una línea con entrega 0 y pedido N no toca el stock ni crea el insumo: solo registra N como pendiente del centro. Cuando llega el producto y se ingresa, el stock sube normal y el pendiente sigue ahí hasta que una acta lo entregue.
- El pendiente se calcula solo a partir de las actas (pedido − entregado), nunca del stock, y el estado "Sin stock / Se pueden X / Completo" se obtiene cruzando con el stock actual: no hay doble descuento.
- Un producto se reconoce por ID o por nombre indistintamente: si el pendiente se dejó solo con nombre y la entrega posterior trae el ID (o al revés), se descuenta del mismo pendiente y no queda uno "fantasma".

### 4.78 Entrega 0 se muestra en "Productos pendientes de entrega" (v21.23)
- En el acta en preparación, un producto con entrega 0 y pedido mayor ya no figura en "Productos entregados": pasa a la sección "Productos pendientes de entrega" (que se abre sola y indica cuántos van sin stock), con los mismos campos editables (pedido, entrega, quitar). Si luego se pone una entrega mayor que 0, vuelve a "Productos entregados".
- El contador "Productos entregados (n)" cuenta solo los que realmente se entregan.

### 4.79 Entrega de un producto similar + Cuadre de sustituciones (v21.24)
- En cada producto del acta hay un campo interno "¿Entregas físicamente otro similar?". Si se completa, el acta, el PDF y el descuento del sistema siguen con el producto PEDIDO (el centro no ve el cambio); el producto realmente entregado queda guardado en el ítem como `entregaFisica {nombre, codigoMP}`.
- Nueva pantalla "Cuadre de sustituciones" (solo para quienes ven Actas): por producto muestra el ajuste físico vs sistema (+ el sistema ya descontó pero sigue físicamente; − salió físicamente pero el sistema lo sigue mostrando), y el detalle por acta, con "Marcar cuadrada / Deshacer". No modifica stock: el ajuste lo hace el usuario con las herramientas de ajuste y luego marca la sustitución.
- Las marcas de cuadre se guardan en Contadores/cuadre-sustituciones (colección ya permitida a staff; no hace falta desplegar reglas nuevas). Actas anuladas no cuentan.

### 4.80 Sugerencias con foto y revisión de productos parecidos (v21.25)
- Al escribir una o más letras (o parte del ID) en el nombre del ingreso manual, en "¿Entregas físicamente otro similar?" y en el nombre de pendientes, aparece una lista con el nombre sugerido, su ID y su fotografía. La fuente es el stock de la bodega de origen (incluye los provisionales) más el catálogo (incluye lo ingresado manualmente en actas anteriores). Basta que todas las palabras escritas estén en el nombre, en cualquier orden.
- Nueva pantalla "Revisar productos parecidos" (solo lectura): agrupa productos del stock de todas las bodegas y del catálogo con nombres casi iguales (diferencia de una letra, punto, espacio o acento; los números del nombre deben coincidir) o con el mismo ID y nombres distintos, y lista aparte los manuales aún provisionales. No unifica nada automáticamente: es para revisar uno a uno antes de cuadrar.

### 4.81 Agregar en la recepción un producto que el lector no leyó (v21.26)
- En "Recibir mercadería" hay un botón "Agregar producto": se escribe el producto (con sugerencias y foto), ID opcional, pedido según el documento (si se deja vacío, igual a lo que llega) y lo que llega ahora. La línea entra a la tabla de recepción y se completa como cualquier otra (producto en inventario, lote, vencimiento, incidencia).
- La línea se guarda en la orden solo al confirmar la recepción, marcada como `agregada` (con quién y cuándo), y el registro de la recepción indica "(agregado en la recepción)". Si el pedido es mayor que lo recibido, el resto queda pendiente de recibir. Si la orden fue modificada por otra persona mientras tanto, se pide reabrir la recepción para no desalinear las líneas.
- Mientras la orden no se recibe completa sigue en su estado de pendiente de recepción.

### 4.82 Agregar producto en la recepción: solo con el nombre (v21.28)
- "Agregar producto" exige únicamente el nombre. El producto entra a la tabla aunque no tenga pedido ni unidades; las unidades se digitan después en "Llega ahora" y, si no había pedido, esa cantidad pasa a ser su pedido (queda en la orden como producto agregado). Si se agrega y no se digitan unidades, al guardar se pide indicarlas o quitarlo.
- El producto agregado también se guarda en el catálogo (nombre/ID) aunque la recepción no ingrese al stock. Al agregar, el formulario se cierra y el cursor queda en "Llega ahora" del producto nuevo.

### 4.83 Recepción conforme por recepción (PDF/Word/edición) y avisos visibles (v21.29)
- Los avisos de "Guardar recepción" (p. ej. "N producto(s) no existen en el inventario y se crearían como nuevos… pulsa Guardar otra vez") ahora también se escriben dentro de la ventana, en un recuadro sobre los botones, y los toasts quedan por encima de cualquier ventana (antes podían quedar tapados y parecía que el botón se quedaba pegado).
- Al terminar de guardar una recepción (con el indicador de carga y el aviso "Recepción cargada") se abre una ventana con sus documentos de recepción conforme: PDF (modelo de la Corporación) y Word, más "Editar datos".
- En la OC, la lista pasa a llamarse "Recepciones y recepción conforme": cada recepción (REC-…) tiene botones PDF, Word y Editar. El documento se arma con lo recibido en ESA recepción (productos y cantidades), y se puede editar fecha, tipo y N° de guía/factura, contraparte, total/parcial, firma, observaciones y las líneas. Los cambios se guardan en `recepciones[].conforme` y no tocan el stock; los archivos se rehacen al descargarlos, por eso siempre salen con los datos vigentes. Queda evento CONFORME en la bitácora.
- El flujo antiguo "Recepción conforme" de la orden (con envío de correo y guía adjunta) sigue disponible.

### 4.84 Parcial/Total elegible y recepción conforme guardada dentro de la orden (v21.30)
- Al guardar una recepción, la ventana de documentos propone Parcial o Total según lo que falte por recibir, pero se puede cambiar: Parcial = solo lo que llegó en esa recepción; Total = todo lo recibido de la orden hasta ahora. La elección queda en `recepciones[].conforme.parcial` y rige también para los botones PDF/Word de la lista. En "Editar" se puede cambiar además a mano las líneas del documento.
- El PDF y el Word de cada recepción conforme se guardan solos en los archivos de la orden (categoría "Recepción conforme REC-…", con el mismo modelo de la Corporación); al cambiar el tipo o editar, se reemplazan los de esa recepción, para no tener que buscarlos en otro lugar.

### 4.85 Pendiente de recibir por orden, aviso en la campana e informes (v21.31)
- Dentro de cada orden aparece el cuadro "Pendiente de recibir (recepción parcial)" cuando ya llegó algo y falta el resto: producto, ID, pedido, recibido y falta. Se actualiza solo con cada recepción y desaparece cuando todo llegó. Al guardar una recepción se avisa cuántas unidades quedan por recibir (o que la orden quedó completa).
- La campana de notificaciones suma las órdenes con recepción parcial (faltan N un.) junto a los avisos de pendientes por entregar con stock; el número de la campana cuenta ambos.
- Los informes "contable" y "disponible" (Excel/CSV) agregan: la columna "Recepción conforme" (Parcial/Total) en las recepciones de OC, la sección "Pendiente de recibir" (órdenes abiertas, línea por línea) y la sección "Pendiente de entrega a centros" (con disponible y cuánto se puede entregar). Las recepciones y sus ingresos al stock ya salían en ambos informes.

### 4.86 Descarga de la recepción conforme siempre visible, con el nombre del modelo (v21.32)
- Sea parcial o total, el documento de recepción conforme (PDF con el modelo de la Corporación y Word) se puede descargar siempre: botón "Descargar recepción conforme (PDF / Word)" en la barra de la orden (última recepción registrada) y botones PDF/Word/Editar en cada recepción de la lista, que ahora aparece abierta. Las recepciones registradas antes de existir esta función también sirven (se arman desde lo recibido en cada una).
- Nombre de archivo igual al modelo: `RC<N° de orden>.pdf` / `.docx` (la 2.ª recepción de la orden en adelante lleva `_02`, `_03`…). El botón antiguo de la orden se renombra "Recepción conforme con correo" para distinguirlo.

### 4.87 Editar recepción conforme: incluir los productos de la orden (v21.33)
- El documento de una recepción lista solo lo que se registró como recibido en esa recepción (lo no recibido queda en "Pendiente de recibir"). En "Editar" hay un botón para incluir todos los productos de la orden con su cantidad pedida (ajustable), para cuando la conformidad abarca más de lo digitado en "Llega ahora".

### 4.88 Alerta de stock agregado en Inicio y mover de bodega desde el stock (v21.34)
- Inicio muestra la tarjeta "Stock agregado últimamente": últimos ingresos al stock (recepción de órdenes, ingreso de inventario/rápido y de proveedor) con unidades, producto, bodega de destino, documento y hace cuánto; solo personal; se refresca cada 5 minutos. Lee Historial_Movimientos (no escribe).
- En la tabla de Existencias cada producto tiene el botón "Mover a otra bodega" (flechas): abre la transferencia entre bodegas con el producto y su bodega de origen ya elegidos; se elige destino y cantidad. Usa el mismo traspaso de siempre (deja historial y conserva lote y vencimiento).

### 4.89 Existencias: lo último que ingresó va primero (v21.35)
- La tabla de Existencias se leía en orden de ID de documento y en páginas de 20: los productos creados o ingresados después (IDs "tras_…") quedaban en una página lejana y parecía que no estaban. Ahora se ordena por última modificación (lo recién ingresado, movido o entregado arriba) y, al guardar una recepción que ingresa al stock, la tabla se vuelve a leer sola.

### 4.90 Existencias: paginación numerada (v21.35→v21.36)
- Abajo de la tabla ahora se ven los números de página (1 2 3 … con la actual marcada), las flechas anterior/siguiente y el texto "Página X de Y · N producto(s)".

### 4.91 Correo de recepción con identidad visual y aviso de respaldo (v21.37)
- El correo de recepción/estado de orden se envía ahora también como HTML (Apps Script ya acepta `html`; sin redeploy): franja de 4 colores SAR, cabecera azul con logo y "Visor Logístico", tabla de productos, incidencias/observaciones, barras de avance por centro.
- Aviso destacado: "CORREO DE RESPALDO… generado automáticamente por el sistema Visor Logístico SAR; no requiere respuesta". También en el pie del texto plano (fallback).
- Módulo nuevo `correo-html.js` (`SAR_CorreoHTML`); si falla, se envía el HTML simple anterior.

### 4.92 Correo de recepción: logo del Visor y sin mención de la Corporación (v21.38)
- La cabecera del correo muestra el logo del Visor (assets/logo/marca-512.png) junto al logo del SAR.
- Se elimina toda mención a la Corporación Municipal de Melipilla en el correo; el subtítulo queda "SAR Elsa Romo Aravena".

### 4.93 Acta: el buscador de "Stock disponible" también muestra el catálogo (v21.39)
- Al buscar (2+ letras), además del stock de la bodega se listan los productos del catálogo que no están en ella (p. ej. ingresados a mano antes), con ID y foto, bajo "Del catálogo, sin stock en esta bodega".
- Al agregarlos quedan como manual · provisional (mismo tratamiento del ingreso manual), con pedido/entrega y pendiente si es 0.

### 4.94 Acta: la búsqueda de productos abarca todo lo registrado (v21.40)
- Además del catálogo (ahora hasta 5000), se suman a las sugerencias y a la lista "sin stock en esta bodega" los productos de Insumos de otras bodegas, líneas de Seguimiento_OC y actas anteriores (items/pendientes), sin duplicar por nombre o ID. Se indica "registrado en …".
- Motivo: un producto cargado antes (p. ej. BOLSA DE BASURA IMPEKE, ID 4538976) no aparecía si no estaba en Catalogo_Productos ni en la bodega elegida.

### 4.95 Actas de entrega: el stock sale al confirmar la entrega con el acta firmada (v21.41)
- Actas nuevas: al emitir se numera y se genera el documento, pero NO se descuenta stock ni se actualiza lo entregado de la OC. Quedan `confirmacion.estado = 'PENDIENTE'` (chip "ENTREGA POR CONFIRMAR"). Su cantidad queda **reservada**: en nuevas actas el disponible = existencias − sobregiro − reservado en actas por confirmar (y la línea de la OC resta lo reservado).
- "Confirmar entrega (subir acta firmada)": exige subir PDF/foto (≤6 MB) y ejecuta la misma transacción de siempre (lotes FEFO, sobregiro, historial ENTREGA_ACTA, OC entregado). Pasa a `CONFIRMADA`, `stockDescontado: true`.
- Actas ya emitidas (stock ya descontado): solo "Subir acta firmada" (respaldo; no toca stock). "Ver acta firmada" abre el archivo.
- Respaldo guardado en partes en `Contadores/respaldo-<N>-<i>` (colección ya abierta al personal, sin cambiar reglas) y, si hay OC, también en sus archivos ("Acta firmada N").
- Eliminar un acta por confirmar no toca stock (solo la marca ANULADA). Editar un acta por confirmar está bloqueado.
- Confirmar/subir firmada exige rol administrador (reglas actuales de Actas_Entrega).

### 4.96 Actas: menos pestañas y filas ordenadas (v21.42)
- Pestañas solo "Emitir acta" y "Actas emitidas"; "Seguimiento de actas" pasa a botón en la cabecera (con "Volver a actas").
- Filas de actas emitidas: número, centro y estado (Por confirmar / Firmada / Sin acta firmada / Anulada); acción principal visible (Confirmar entrega / Subir firmada), PDF, Word, Ver firmada; Editar y Eliminar en menú "⋯".
- Código de OC (ChileCompra): 1298355 = unidad de compra, 936 = correlativo, CM/AG/SE… = tipo de compra (CM Convenio Marco, AG Compra Ágil, SE sin emisión automática, CC Compra Coordinada, MC Microcompra, R1 <3 UTM, CA sin resolución; D1/C1/F3/G1/FG tratos directos), 26 = año.

### 4.97 Actas: ajustes de la revisión UX (v21.43)
- Menú "⋯" se cierra con clic fuera, Escape y al elegir; en la última fila abre hacia arriba; foco al título al ir/volver de Seguimiento; botones de 40 px (44 px en móvil); anuladas con número tachado en vez de opacidad; estado vacío con botón "Emitir la primera acta".

### 4.98 Bitácora de órdenes de compra (casos tipo ticket) con revisión del correo (v21.44)
- Nueva vista "Bitácora de órdenes" (bitacora-oc.js): cada OC es un caso con estado (Discrepancia, Sin gestión, Parcial, En gestión, Completa, Cerrada, Solo en correo), avance pedido/recibido/falta, último movimiento y línea de tiempo de correos (recibidos, enviados, reenviados) con adjuntos y enlace a Gmail.
- Script de Apps Script propio (código dentro de la vista, botón "Configurar"), que se instala con la cuenta compras.sar@cormumel.cl (distinta de la del script de fotos). `instalar` programa revisiones a las 07:00, 12:00 y 17:00; guarda el resultado en un JSON en Drive de esa cuenta; el Visor lo lee con URL + token (Contadores/config-bitacora, sin reglas nuevas).
- Las órdenes se agrupan por clave `1298355-NNN-XX26`; cada correo se clasifica por palabras clave (OC, despacho, guía, factura, reclamo, recepción conforme) y, en recepciones conformes, se detecta si declara TOTAL o PARCIAL.
- Discrepancia = el correo de recepción conforme dice TOTAL pero el Visor tiene faltantes (o dice PARCIAL y ya está todo recibido). Sin gestión = sin correos o más de 7 días sin movimiento y sin recibir nada. Varias guías/despachos = pedido fragmentado.
- Solo lectura del correo: no envía ni modifica nada.

### 4.99 Bitácora: ajustes de la revisión UX (v21.45)
- Panel: foco atrapado, Escape global, vuelve a la fila de origen, no se repinta con el panel abierto; orden título/estado/alerta/KPIs; solo los 5 correos más recientes con "Ver los N anteriores".
- Lista: estados con ícono, alerta visible como texto, buscador antes de los filtros, leyenda de reglas, filas más compactas en celular.

### 4.100 Actas: ver el acta sin descargar, buscador y bitácora por acta (v21.46)
- "Seguimiento de actas" deja de ser una vista aparte: en "Actas emitidas" hay un buscador que recorta la lista en vivo (número, centro, producto, fecha, estado).
- Al pinchar una fila se abre el acta (vista previa del PDF, sin descargar) con su bitácora (emitida, entrega confirmada/stock descontado, modificaciones, acta firmada subida, eliminación) y las acciones: Descargar ▾ (PDF/Word), Confirmar entrega / Subir firmada / Ver acta firmada y ⋯ (Editar, Eliminar).

- v21.47: corrección de un cierre de etiqueta sobrante en las filas de actas emitidas.

### 4.101 Bitácora: análisis por hilo, memo/SDC/CDP y trazabilidad por centro (v21.48)
- El script lee el hilo completo: si un mensaje nombra la orden, las respuestas del mismo hilo quedan asociadas ("del mismo hilo"). Extrae memo, SDC y CDP de cada correo; los correos que solo traen esas referencias se guardan como "sueltos" y el Visor los vincula a la orden por el memo/CDP de sus columnas ("vinculado por memo N").
- El Visor detecta qué centros se mencionan en cada correo (asunto, extracto, destinatarios) y muestra la tabla "Trazabilidad por centro y memo" (pedido, recibido, entregado, estado). Si hay unidades recibidas para otros centros sin entregar, la orden recibe una alerta ("No son stock del SAR") y el filtro "Para otros centros".
- Archivo del script pasa a `visor_bitacora_oc_v2.json` (reescanea 150 días). Si la primera pasada no alcanza el tiempo, continúa en la siguiente (campo `completo`).
- Requiere pegar el código nuevo y publicar una nueva versión de la implementación.

### 4.102 Bitácora: caso en ventana completa con ciclo de vida y análisis profundo (v21.49)
- El detalle de cada orden deja de ser un panel lateral y pasa a ventana a pantalla completa (diálogo modal, Esc / «Volver a la lista», foco devuelto a la fila).
- Arriba: línea de ciclo de vida de 6 etapas (Orden → Despacho y guías → Recepción en bodega → Recepción conforme → Factura → Distribución a centros) con estado hecho / en curso / pendiente / revisar / sin datos.
- Hallazgos agrupados (Discrepancia, Revisar, Información, Concordancia): memos distintos en correos vs. cuadro del Visor, centros mencionados (compra a nombre del SAR para varios centros), guías sin conforme, conforme TOTAL/PARCIAL vs. Visor, último correo sin respuesta, adjuntos. Cada hallazgo enlaza a los correos que lo respaldan.
- Bitácora debajo, subdividida por etapa (o cronológica); no se pierde ningún dato, solo se estructura. Menciones de centros ahora usan el conjunto global de centros del Visor, también para órdenes «Solo en correo».

### 4.103 Bitácora: ajustes de la revisión UX/UI de la ventana (v21.50)
- Foco visible azul y sin recorte; aria-pressed en el selector de vista; el cambio de vista conserva scroll y foco; la evidencia mueve el foco al correo; chip de etapa propio; contador de discrepancias/por revisar en la cabecera; tablas con región enfocable; respeto de prefers-reduced-motion; stepper en 2 columnas en móvil.

### 4.104 Avisos por correo de actas de entrega y movimientos de inventario (v21.51)
- Nuevo módulo `avisos-correo.js`: mismo correo HTML con identidad visual, mismos tres destinatarios y mismo Apps Script que la recepción de OC.
- Actas de entrega: correo al emitir (PDF adjunto), al confirmar la entrega (acta firmada adjunta, detalle y fecha), al subir la firmada y al eliminar. Cada envío queda registrado en `Contadores/aviso-<acta>-<evento>` y aparece en la bitácora del acta ("Correo de respaldo enviado").
- Movimientos: un oyente de Historial_Movimientos avisa (una vez por operación, agrupando líneas) ajustes, traspasos entre bodegas, ingresos, cargas masivas, mermas, tomas/eliminaciones/reinicios de inventario, cierres de bodega y ediciones de acta. No avisa los consumos a paciente (salidas), ni lo que ya tiene correo propio (recepción de OC, entrega de acta, anulación de acta, cuadres).
- Solo envía el navegador que hizo la operación; si el envío automático no está configurado no abre borradores y queda registrado "sin configurar".

### 4.105 Revisión de seguridad: cuentas sin rol y errores técnicos (v21.52)
- `firestore.rules`: las colecciones de datos (Insumos, Bodegas, Historial_Movimientos —escritura—, Metadata, Configuracion, Bandejas, Plantillas, Racks, Inventarios semanales, Respaldos de toma, Solicitudes de ajuste) exigen `hasRole()` en vez de solo estar autenticado: una cuenta creada sin perfil en /Usuarios ya no lee ni escribe nada. **Las reglas las despliega el usuario a mano** (la Action solo publica el sitio).
- Los errores globales del navegador ya no muestran el texto técnico al usuario (queda en la consola); se muestra un mensaje simple.
- Revisado sin cambios: la apiKey de Firebase en el cliente es pública por diseño (protege la regla, no la clave); los scripts de administración (reset-pwd, make-superadmin, etc.) están excluidos del hosting.
- Pendiente sugerido: App Check (límite de peticiones), restringir la apiKey por dominio en Google Cloud, rotar la contraseña expuesta en el commit 9c54373, página de licencias/términos, pruebas automáticas con Playwright.

### 4.106 Tablas a tu gusto: columnas, ancho, fijar y densidad (v21.53)
- Nuevo `tabla-columnas.js`: barra «Columnas» en Existencias, Historial, Compras, Kardex, Usuarios, Bodegas, Informes, Stock crítico, Recepciones y Solicitudes críticas. Mostrar/ocultar columnas, arrastrar el borde del encabezado para el ancho (doble clic lo restablece), fijar la primera columna y filas compactas.
- Es no destructivo (reglas CSS por posición de columna) y se guarda por tabla y por equipo en localStorage; «Restablecer» vuelve a lo original. No se reordenan columnas para no romper el código de cada pantalla.

### 4.107 Primeros pasos con barra de avance en el Inicio (v21.54)
- Nuevo `primeros-pasos.js`: tarjeta en el Inicio (solo personal) con 6 pasos que se marcan solos al detectar el dato: bodegas, inventario, orden de compra, correo de avisos configurado, acta emitida y acta firmada confirmada. Barra de avance, botón «Ir» a cada pantalla y paso siguiente resaltado.
- Al completar todo se celebra una vez y luego desaparece; «Ocultar por ahora» la oculta en ese equipo. Solo lee datos; respeta prefers-reduced-motion.

### 4.108 Licencias y términos, versiones fijas de bibliotecas y pruebas de humo (v21.55)
- Nuevo `acerca.js`: ventana «Licencias y términos» en el menú lateral (uso del sistema, datos y licencias de las bibliotecas de terceros). Accesible: foco, Esc y rol de diálogo.
- Se fijan las versiones de Phosphor Icons (2.1.1), Chart.js (4.4.1) y html5-qrcode (2.3.8): antes se cargaba «la última» desde un CDN, lo que podía romper el sitio o inyectar código sin que nadie lo notara.
- `tests/humo.js` (no se publica): pruebas de humo con Playwright (carga sin errores, barras de columnas, licencias). Se corre en local contra `python3 -m http.server`.

### 4.109 Bitácora: filtros «Compra compartida», «Con conforme» y «Falta conforme» (v21.56)
- Vista global de recepciones conformes: «Con conforme» (ya se envió al menos una) y «Falta conforme» (todo recibido o con guía/despacho, pero sin conforme enviada). «Compra compartida» reúne las órdenes con señales de reparto entre centros (varios memos, centros mencionados o frases de distribución).

### 4.110 Monitoreo de errores del sistema con aviso por correo (v21.57)
- Nuevo `monitor-errores.js`: los errores de JavaScript y promesas rechazadas que vive el personal (admin/operador) se guardan en `Contadores/err-<día>-<huella>` (mensaje, archivo, línea, pantalla, versión, quién, cuántas veces) y, la primera vez del día, se avisa por correo a los tres destinatarios (máx. 3 por equipo y día).
- Sin datos de pacientes (RUT enmascarados, mensaje a 300 caracteres) y sin ruido (extensiones, red intermitente, ResizeObserver). Nunca lanza errores propios.
- Se ve en «Directorio de errores» → «Errores registrados en el sistema» (solo administración). Los errores de enfermería no se registran (las reglas de Contadores son solo para personal).

### 4.111 Pruebas de unidad de la lógica pura (v21.57)
- `tests/unidad.js` (no se publica; `node tests/unidad.js`): 8 pruebas sin navegador ni Firebase sobre la bitácora (estado, análisis), el monitor de errores, las columnas, Primeros pasos y el correo HTML. Los flujos con sesión (emitir acta, confirmar, recibir OC) no se automatizan porque exigirían contraseñas de prueba en el repositorio; quedan para una prueba con el emulador de Firebase.

### 4.112 Resumen diario de vencimientos y bajo stock por correo (v21.58)
- Nuevo `resumen-stock.js`: la primera vez que el personal abre el Visor cada día (después de las 07:00) se revisa Insumos; si hay lotes vencidos, por vencer en ≤30 días o productos bajo el mínimo, sale un correo a los tres destinatarios (hasta 30 filas por sección, con el resto indicado). Sin urgencias, solo se manda el resumen los lunes. Los lotes que vencen entre 31 y 90 días se mencionan como nota.
- `Contadores/resumen-stock-<día>` evita duplicados aunque abran el Visor varias personas. No es un proceso programado en servidor: si nadie abre el Visor ese día, no sale (para un envío garantizado haría falta una Cloud Function programada, que exige el plan Blaze y despliegue manual).
- Mínimo y fechas con la misma lógica del panel de Inicio (criticalLimit/stock_minimo, 50 por defecto; lotes en `batches[]`).

### 4.113 Respaldo diario automático con verificación y descarga (v21.59)
- Nuevo `respaldo-diario.js`: la primera vez que el personal abre el Visor cada día (tras 15 s) se guarda una copia comprimida (gzip) de Insumos, Bodegas, Actas de entrega, Seguimiento de OC, Catálogo y Centros en `Contadores/bk-<día de la semana>-NN` + `bk-<día>-meta` (fecha, conteos, suma de control). 7 casillas rotativas = últimos 7 días (las reglas no permiten borrar en Contadores, se sobrescribe).
- En Configuración (administración): lista de copias, «Verificar» (descomprime, compara suma y conteos; no toca datos), «Descargar» (JSON) y «Crear copia ahora».
- La restauración es deliberadamente manual (con el JSON descargado y revisión previa): una restauración automática sobre producción es más riesgosa que útil. Una copia en el mismo proyecto protege de errores humanos, no de perder el proyecto: conviene además una exportación programada de Firestore a Cloud Storage (plan Blaze) o la descarga semanal del JSON.
- Costo: ~5.000 lecturas de Firestore por día (la cuota gratuita es de 50.000).

### 4.114 Informe de cierre mensual en Excel (v21.60)
- Nuevo `cierre-mensual.js`: en Informes (administración), selector de mes y botón «Generar Excel» con 9 hojas: Resumen, Entradas, Salidas, Traspasos, Ajustes y mermas, Actas del mes, Órdenes abiertas, Vencimientos y bajo stock, Saldos actuales. Solo lee; no modifica datos.
- Los movimientos se clasifican por tipo (ingresos/entradas/carga masiva; salida y entrega de acta; traspaso; ajustes, mermas, tomas, cuadres). Los movimientos antiguos con fecha en texto (no Timestamp) no entran en la consulta por mes.
- Los saldos son los de hoy: el sistema no guarda foto del stock a fin de mes; para un cierre exacto se genera el último día del mes o el primero del siguiente.

### 4.115 Ruta animada del ciclo y higiene SEO (v21.61)
- Bitácora: sobre las 6 etapas se muestra una ruta con marcador que avanza (1,25 s) hasta la última etapa lograda; CSS puro, sin librerías (no se agrega GSAP), respeta `prefers-reduced-motion` y se oculta en celular.
- SEO: se agregan título y descripción, `canonical`, Open Graph y `robots.txt`. **Decisión:** la app es interna y con login, por lo que se mantiene `noindex` y `Disallow: /` (contrario al consejo del video, pensado para sitios públicos). Sin `sitemap.xml` ni `llms.txt` por la misma razón. Ya cumplía: HTTPS, `lang="es"`, responsive, un `<h1>` por vista.

### 4.116 Capa de movimiento (v21.62)
- Inspirado en los reels de alta de proveedor y calendario de muelles: tarjetas de resumen y primeras 10 filas de tablas entran de forma escalonada (≤0,6 s), botones responden al toque, avisos y hallazgos de la bitácora aparecen suavemente.
- Solo CSS, sin librerías; se desactiva con `prefers-reduced-motion`. Las filas con animación solo cubren las 10 primeras para no afectar tablas grandes.
- Instagram no es legible de forma automática (bloquea robots): se trabajó con los 2 reels adjuntos. Ideas futuras: formulario de alta con vista previa en vivo y línea «ahora» en calendarios.

### 4.117 Vista previa en vivo en el formulario de agenda (v21.63)
- Nuevo `vista-previa-agenda.js`: al crear un envío/recordatorio, una franja arriba del formulario resume tipo, título y fecha («en 3 días», «mañana»), y avisa si la fecha ya pasó. No cambia lo que se guarda.
- La «línea de hoy» del calendario ya existía (`erp-cal-day--today`), por lo que no se duplicó. Queda pendiente la idea de chips de categoría (sin formulario de proveedores en el sistema).

### 4.118 Ver Excel dentro del sitio (v21.64)
- En Seguimiento de OC, «Ver» sobre un .xlsx/.xls/.csv abre una ventana de solo lectura con una pestaña por hoja (máx. 12 hojas, 500 filas, 40 columnas) y botón «Descargar»; ya no se descarga solo. Usa la librería SheetJS ya cargada; si falla, se descarga como antes.
- Los valores se muestran como texto (se escapan); no se ejecutan fórmulas ni macros. Los PDF siguen abriéndose en pestaña nueva.

### 4.119 Menú lateral ordenado y buscador; carga visible en todo el sitio (v21.65)
- Nuevo `menu-lateral.js` (reordena el menú existente sin tocar enlaces ni eventos): cada bloque se pliega con animación (estado recordado por dispositivo; se abre solo el del ítem activo). Orden de prioridad: Inicio → Inventario → Movimientos → Compras → Turno clínico → Administración; dentro de cada uno, lo de uso diario primero.
- Submenús: Movimientos → «Revisión y control» (cuadre de sustituciones, productos parecidos, oxígeno, auditoría); Compras → «Flujo y plazos» (SLA, tablero, recepción dinámica, catálogo, despachos).
- Buscador arriba del menú (sin tildes ni mayúsculas; atajo `/` o Ctrl+K; Enter abre la primera coincidencia; Esc limpia). Busca por nombre de pantalla o de bloque y solo muestra lo que el rol puede ver.
- Pie: «Licencias y términos», «Directorio de errores» y «Configuración» quedan en «Más opciones» (desplegable); «Salir» siempre visible. Con la barra contraída, todo sigue accesible por íconos.
- Nuevo `cargando-global.js`: barra superior con los colores de la marca al navegar y mientras haya algo cargando; cualquier texto suelto «Cargando…» (con o sin ruedita) se convierte al bloque con logo y anillo (`SAR_Progreso.cargando`); los botones en «Guardando…/Creando…/Generando…/Enviando…» muestran ruedita. Seguridad: la barra se apaga sola a los 30 s.
- No se tocó el flujo de guardado con pantalla de avance (`SAR_Progreso.correr`), que ya existía.

### 4.120 Ajuste de pruebas de la carga global (v21.66)
- `cargando-global.js` solo se inicia cuando existe un DOM real (corrige la prueba en Node). Sin cambios de comportamiento.

### 4.121 Búsqueda global en el buscador del menú (v21.67)
- Nuevo `buscador-global.js`: al escribir 2+ letras en el buscador del menú, además de las pantallas aparecen resultados agrupados de **Productos** (por código o nombre, con total y número de ubicaciones), **Órdenes de compra** (número, proveedor o producto), **Actas de entrega** (número, centro, producto o documento) y **Bodegas**. Al elegir uno lleva a la pantalla: producto → Existencias con el nombre ya filtrado; OC → abre su detalle; acta → abre el acta; bodega → Bodegas. Enter abre el primer resultado.
- Costo: la primera búsqueda lee una vez Insumos, Seguimiento_OC, Actas_Entrega (últimas 300), Bodegas y deja un índice en memoria por 10 minutos (se precarga al enfocar el buscador). Solo lee lo que el rol ve en el menú. Si el índice se vuelve pesado, se puede limitar o pasar a Cloud Function.
- Sin tildes ni mayúsculas; todas las palabras deben aparecer.

### 4.122 Corrección de congelamiento y carga tipo esqueleto (v21.68)
- **Falla:** tras v21.65 Chrome mostró «La página no responde». Causa probable: `cargando-global.js` recorría cada fila de las tablas grandes en cada actualización en tiempo real. Ahora revisa solo nodos cuyo texto contiene «cargando…» (prueba barata), con tope de 300 nodos y 10 ms por ciclo, y un freno: si el observador se dispara más de 150 veces por segundo se apaga solo.
- **Criterio de carga (pedido del usuario):** al entrar a una pantalla o listar datos se muestra un **esqueleto con barrido de luz** (`SAR_Progreso.cargando`); el **logo con anillo** queda solo para acciones: guardar, crear actas, recepción conforme y subir archivos (`SAR_Progreso.iniciar/correr`). La barra superior se mantiene.

### 4.123 Primer paso de identidad visual unificada con el login (v21.69)
- **Auditoría (login vs pantallas internas):** el login usa radios grandes (24 px), campos de 10 px, sombras suaves y título de 1,7 rem en 800; el interior mezclaba radios de 4/6/8/10/12 px, bordes y grises distintos (más de 20 tonos de gris), botones definidos 4+ veces en la hoja y tarjetas con borde plano sin sombra. Hay tokens de marca, pero muchos colores están escritos a mano.
- **Cambio:** bloque final «Identidad visual unificada» con tokens (`--id-r`, `--id-sombra`…): tarjetas de 14 px conservando la esquina inferior izquierda recta del logo SAR, sombra suave, botones y campos de 10 px con foco azul, cabeceras de tabla uniformes, ventanas de 20 px y títulos como en el login.
- **Carga:** corrección de v21.68: los «Cargando…» que vienen en el HTML inicial también pasan a esqueleto (revisión única al abrir). Esqueleto más compacto.
- **Pendiente (siguientes pasos):** reemplazar colores escritos a mano por tokens, quitar botones duplicados de la hoja y revisar Existencias, Seguimiento de OC y modales con datos reales.

### 4.124 Sin bordes de acento lateral y guía de identidad (v21.70)
- **Pedido del usuario:** quitar el borde de color a un costado (Urgencias, tarjetas de Inicio, etc.), por ser huella típica de sitios hechos con IA.
- **Cambio:** se neutralizan en tarjetas de resumen, tablas de Inicio, avisos, hallazgos de la bitácora, kanban, flujo, calendario, notificaciones y menú activo (incluye los estilos escritos en línea). El estado ahora se indica con **punto de color** junto al título, ícono/texto y fondo suave por tono.
- **Entrenamiento del agente UX/UI:** nueva guía `docs/IDENTIDAD_VISUAL.md` (principios, prohibiciones, referencias estudiadas, estado de migración) y `ux-ui-flujo` actualizado para auditar identidad (huellas de IA, tokens, movimiento, densidad) con «antes → después».

### 4.125 Colores de marca como tokens en toda la hoja de estilos (v21.71)
- 286 colores escritos a mano (`#1A3668`, `#E2E8F0`, `#64748B`, `#0F172A`, verde, rojo, naranja, amarillo, azul oscuro y azul claro) pasan a variables (`--sar-*`, `--id-borde`, `--text-*`). Comparación de capturas antes/después de Inicio y Existencias: sin diferencias visibles. Ahora cambiar la paleta es editar un solo lugar.
- Pendiente: grises intermedios, estilos de botón duplicados y revisión con datos reales de Seguimiento de OC.

### 4.126 Modo seguro (v21.72)
- Ante el aviso «La página no responde»: abrir `https://sarinventario.web.app/?seguro=1` carga el sitio sin `menu-lateral.js`, `cargando-global.js` ni `buscador-global.js` (los módulos nuevos de la sesión). Sirve para aislar si alguno causa un congelamiento. Si el sitio abre bien con `?seguro=1` y mal sin él, el problema está en esos módulos; si falla igual, está en otra parte.
- La pestaña ya congelada no se actualiza sola: hay que elegir «Salir de la página» y abrir el sitio de nuevo (Ctrl+Shift+R).

### 4.127 Módulos nuevos apagados por defecto mientras se aísla el congelamiento (v21.74)
- El sitio seguía mostrando «La página no responde» tras v21.68–v21.72. Como no se puede reproducir sin la sesión real, `menu-lateral.js`, `cargando-global.js` y `buscador-global.js` quedan **desactivados por defecto** (el menú vuelve a su diseño anterior). Se activan uno a uno con `?activar=menu`, `?activar=carga`, `?activar=busqueda` (se recuerda en el equipo) y se apagan con `?desactivar=…`. Así se identifica cuál causa el problema sin dejar el sitio inutilizable.
- Siguen activos: esqueleto de carga (CSS + `progreso.js`), identidad visual (CSS), vista previa de agenda y Ver Excel.

### 4.128 Inicio reorganizado: lo urgente a la vista sin hacer scroll (v21.74)
- **Orden nuevo:** accesos rápidos → **Acción inmediata** (izquierda) junto a **6 indicadores** compactos (stock crítico, vencimientos, solicitudes de compra, recepciones, despachos fuera de fecha, bandejas) → franja de estado → «Más indicadores» (plegado: movimientos de hoy y conteo de inventario) → Urgencias y Precaución → Flujo logístico semanal → «Estado por ubicación» (plegado, antes ocupaba mucho espacio) → Agenda.
- Los bloques «Compras y órdenes en curso», «Ingresos» y «Primeros pasos» se siguen insertando justo bajo el panel de prioridades mediante el ancla `#home-anchor` (antes era la rejilla central). No se cambió ningún id usado por el código.
- En pantallas de menos de 1100 px las prioridades se apilan.

### 4.129 ¿Dónde está? con atajos, Toma de inventario sin desborde y carga de Seguimiento de OC (v21.75)
- **Seguimiento de OC:** la animación de carga aparecía solo después de leer la configuración; ahora se muestra al instante al entrar (antes se veía el fondo gris vacío).
- **¿Dónde está?:** el estado inicial muestra búsquedas recientes (se recuerdan en el equipo, máx. 6), bodegas con su total y productos críticos con foto, stock y bodega principal; un clic busca. Estados con esqueleto de carga y mensaje de error con código de referencia (DE-01). Campo de búsqueda de 16 px (evita el zoom en iPhone).
- **Toma de inventario:** corregido el desborde de la tabla en pantallas medianas (columna `minmax(0,1fr)`, tabla con scroll propio) y la barra «Todas las categorías» ya no se corta (cabecera que baja de línea). En celular el formulario de Ingreso de existencias va primero, los indicadores pasan a 2 columnas compactas debajo y se ocultan los distintivos de estado.
- Propuesta del agente UX/UI aún pendiente: agrupar campos opcionales (código, dosis, lote) en «Más datos» y un solo menú de exportación en celular.

### 4.130 «Ingreso de Existencias» y registros de la jornada en fichas (v21.76)
- La pantalla pasa a llamarse **Ingreso de Existencias** (menú, título y barra superior), que es lo que se hace en ella.
- «Registros de la Jornada» deja la tabla de 10 columnas con scroll lateral (se cortaba y escondía datos) y muestra cada registro como ficha: nombre y código, cantidad de la toma y total a la derecha; debajo hora/toma, categoría, lote, vencimiento y ubicación; al pie estado de Google Sheets y acciones. Sin scroll horizontal, nada oculto.

### 4.131 Ingreso por préstamo / traspaso desde otro centro (v21.77)
- En Ingresos, «Tipo de compra» incluye **Préstamo / traspaso desde otro centro** para quiebres de stock sin solicitud de compra. Al elegirlo, «Proveedor» pasa a llamarse **Centro de origen** y el documento de respaldo deja de ser obligatorio (guía o memo opcional).
- El historial guarda `origenTipo: 'prestamo_otro_centro'` y `origenCentro`, de modo que siempre se sepa de dónde provino. Sigue sumando stock y auditándose igual que cualquier ingreso.
- Pendiente: registrar la devolución al centro de origen y mostrar el origen en el historial.

### 4.132 Explorador dentro del detalle de bodega (v21.78)
- El detalle de bodega ya no muestra «últimos movimientos» de ejemplo ni responsable fijo (eran datos ficticios): ahora muestra **qué hay en la bodega**, con buscador, filtro por categoría, foto, stock, lote, código y vencimiento (por vencer en rojo/naranja).
- Cada producto tiene **Ajuste** (lleva a Ajustes con el producto buscado) y **Mover** (abre la transferencia con el producto ya elegido). Las bodegas se siguen creando desde el formulario «Nueva Bodega».
- Módulo `bodega-explorador.js` (`SAR_BodegaExplorador`). Lee `Insumos` por `location` = nombre de la bodega.

### 4.133 Método de crítica y fichas de componentes (v21.79)
- Se revisaron dos videos de referencia: bibliotecas de componentes animados (React, no instalables aquí) y tres skills de diseño (crítica, traspaso de especificación, animación en Figma).
- **Adoptado:** el agente UX/UI ahora entrega hallazgos con severidad y revisa primero que los datos y textos tengan sentido; y cada componente nuevo se documenta en `docs/COMPONENTES.md` (anatomía, estados, tokens, responsive, movimiento, accesibilidad).
- **No adoptado:** instalar las bibliotecas o la skill de Figma (el proyecto no usa React ni Figma). Los patrones de movimiento (contador de cifras, indicador deslizante, entradas escalonadas) quedan como candidatos, a aplicar uno a la vez.

### 4.134 Precinto de inventario con folio correlativo (v21.80)
- Botón **Precinto de conteo** en Ingreso de Existencias: se elige bodega, ubicación/estante, categoría, N.° de conteo (1.°/2.°/3.°), responsable y cantidad de etiquetas (1–60).
- Cada precinto recibe un folio correlativo anual **PI-AAAA-NNNN** (contador `Contadores/precinto-AAAA`, reservado en una transacción) y queda registrado en `Contadores/pin-<folio>` con todos sus datos.
- Formato basado en el manual del precinto de oxígeno: **100×60 mm horizontal**, Arial Bold, monocromo, dos columnas (datos a la izquierda, estados a la derecha: Conteo completo, Reconteo requerido, Con diferencia, Caja abierta/dañada, Verificado 2.ª persona), «Contado ___ un.», «Reporta incid.» y «Motivo», logo SAR en escala de grises.
- **Imprimir** usa `@page 100mm 60mm` sin márgenes (una etiqueta por hoja, Zebra ZD230); **Descargar PDF** genera el mismo tamaño con jsPDF.
- Pendiente: código de barras/QR del folio y escaneo del precinto al ingresar el conteo (reutilizando el escáner inteligente).

### 4.135 Código de barras en el precinto y origen del ingreso en la lista (v21.81)
- El precinto lleva un **código de barras Code 128 (juego C)** con los dígitos del folio: `PI-2026-0001` se lee como `20260001` (79 módulos, legible a 203 dpi de la Zebra). Se dibuja igual en pantalla/impresión (SVG) y en el PDF. Verificado: la secuencia de símbolos coincide con la de la biblioteca de referencia (reportlab).
- La lista «últimos ingresos» muestra **«Préstamo desde: <centro>»** cuando el ingreso vino de otro centro, en vez de «Proveedor».
- Pendiente: escanear el precinto al registrar el conteo; devolución al centro que prestó.

### 4.136 Devolución de préstamos recibidos de otros centros (v21.82)
- Cada ingreso por «Préstamo / traspaso desde otro centro» crea, en la misma transacción, un registro `Contadores/prestamo-<id>` con centro, producto, lote y cantidad, en estado PENDIENTE.
- En Ingresos aparece el panel **Préstamos de otros centros por devolver** (solo si hay pendientes): por cada uno, cantidad pendiente y botón **Devolver** (parcial o total). Devolver descuenta el stock (primero el lote prestado, luego los más próximos a vencer), valida que haya stock suficiente, actualiza lo devuelto y registra en el historial un movimiento `DEVOLUCION_PRESTAMO` hacia el centro.
- Al devolver todo, el préstamo pasa a DEVUELTO y desaparece del panel. Los préstamos anteriores a esta versión no tienen registro pendiente.

### 4.137 Escaneo del precinto en el ingreso de existencias (v21.83)
- Al escanear (o teclear + Enter) el código del precinto en «Escaneo rápido» —`PI-AAAA-NNNN` o sus 8 dígitos— el sistema lo busca en `Contadores/pin-<folio>` y **rellena bodega, conteo/toma y categoría**; aparece un recuadro «precinto activo» con el folio y una × para quitarlo.
- Mientras haya precinto activo, **cada registro guardado lleva `[Precinto PI-…]` en Observaciones** y suma al contador `registros` del precinto, que pasa a estado EN_CONTEO. Así se sabe qué productos se contaron dentro de qué caja/estante.
- Los códigos de producto no se ven afectados (solo se interceptan los que tienen formato de folio). Si el folio no existe, avisa y no cambia nada.
- Pendiente: marcar el precinto como CERRADO (con total contado y diferencia) y un listado de precintos abiertos.

### 4.138 Oxígeno portátil: capacidad normalizada, filtro y cambio de capacidad (v21.84)
- **N.° de serie:** siempre se guarda como texto tal cual se escribe (ceros a la izquierda incluidos); es el identificador de seguimiento del balón y no se puede duplicar.
- **Estados:** se cambian después de crear el balón con el selector «Acción» de cada fila (recarga, vacío, entrega, devolución, fuera de servicio, volver a servicio). Fuera de servicio exige explicar el motivo; todo queda en el historial del balón.
- **Capacidad:** se normaliza al guardar («1m3», «1 M3» → «1 m³»; «0.5» → «0,5 m³») para que no se separen balones iguales; en el alta se sugieren 0,5/1/2/3/5 m³ y las ya usadas. Nueva acción **Cambiar capacidad** (queda en el historial con «De X a Y»).
- **Visualización:** fila de filtros por capacidad con conteo; los indicadores (Lleno/Vacío/…) se recalculan para la capacidad elegida; el buscador también busca por capacidad.

### 4.139 Precinto de control de oxígeno con N° de serie automático (v21.85)
- Cada balón tiene el botón **Precinto**, y la barra tiene **Precintos (N)** que imprime los balones visibles (respeta filtros de estado y capacidad). El modelo es el «Precinto Zebra Oxígeno 100×60» entregado: logo SAR, «CONTROL DE OXÍGENO», Proveedor, Fecha carga, Revisado por, Reporta incid., casillas LLENO/NUEVO · EN USO · VACÍO · FUERA DE SERVICIO y Motivo F. Servicio (2 líneas).
- **Agregado automático:** N° de serie (grande), capacidad y un código de barras Code 128 del serie, para leerlo con pistola. El resto queda en blanco para llenar a mano.
- Imprimir directo (`@page 100×60`, una etiqueta por hoja, monocromo) o descargar PDF del mismo tamaño. Comparte módulo con el precinto de inventario.

### 4.140 Oxígeno: tipo de gas, proveedor y fecha de carga (v21.86)
- Al agregar balones se pregunta el **tipo de gas** (Oxígeno medicinal, Aire comprimido medicinal o texto libre), el **proveedor** y la **fecha de carga** (si queda lleno). Los equipos antiguos sin gas se tratan como oxígeno medicinal.
- El proveedor y la fecha de carga se actualizan solos con cada «Enviado a recarga» / «Recarga recibida», y el **precinto los imprime ya llenos** junto al N.° de serie, el tipo de gas y la capacidad (título «CONTROL DE AIRE COMPRIMIDO» cuando corresponde). Revisado por, Reporta incid. y Motivo quedan en blanco para llenar a mano.
- Nueva acción **Cambiar tipo de gas** (con historial «De X a Y»), filtro por gas junto al de capacidad, y el acta de entrega nombra «BALÓN DE AIRE COMPRIMIDO» cuando corresponde.
- **Pendiente del usuario:** entregar la lista de proveedores para dejarla como sugerencias (hoy se sugieren los ya usados) y confirmar si hay otros tipos de gas además de oxígeno y aire comprimido.

### 4.141 Folio correlativo en el precinto de oxígeno (v21.87)
- Cada etiqueta de oxígeno lleva un **folio correlativo anual PO-AAAA-NNNN** (contador `Contadores/precinto-oxi-AAAA`, reservado en una transacción), impreso abajo a la izquierda, además del N.° de serie. Cada folio queda registrado en `Contadores/pin-<folio>` con serie, gas, capacidad, proveedor y fecha de carga.
- El folio se asigna al **primer** «Imprimir» o «Descargar PDF» del diálogo; volver a imprimir en el mismo diálogo usa los mismos folios (no consume números). Un precinto nuevo, aunque sea del mismo balón, recibe un folio nuevo.

### 4.142 Oxígeno: agregar tipos de gas y capacidades propias (v21.88)
- «Capacidad» y «Tipo de gas» (al agregar balones y al cambiarlos) son listas desplegables con la opción **＋ Agregar nueva…**: al elegirla aparece un campo para escribirla.
- Lo que se agrega queda guardado (`Contadores/oxigeno-opciones`) y aparece en las listas para todos; también se suman las que ya usan los balones. Las capacidades se normalizan («3m3» → «3 m³»).

### 4.143 Quitar opciones propias de gas y capacidad (v21.89)
- Cuando en la lista de «Capacidad» o «Tipo de gas» se elige una opción **agregada por el usuario**, aparece **Quitar esta opción de la lista**. Las opciones base (oxígeno medicinal, aire comprimido, 0,5/1/2/3/5 m³) no se pueden quitar.
- Si algún balón usa esa opción, no se quita y se avisa cuántos la usan (hay que cambiarles el gas/capacidad primero). Quitar una opción no borra balones ni historial.

### 4.144 Sonidos de la interfaz y campana de avisos con protagonismo (v21.90)
- **Sonidos** (`sonidos.js`, tonos sintetizados, sin archivos; volumen bajo): *ingreso* = arpegio ascendente de 4 notas (los 4 colores del logo) al entrar; *carga* = toque corto al iniciar una acción; *listo* = dos notas que suben al terminar bien; *error* = dos notas graves que bajan; *aviso* = dos notas iguales; *notificación* = campanilla cuando aparece un aviso nuevo; *info* = una nota suave. Suenan con los mensajes emergentes y con la animación de logo (guardar/crear/subir).
- **Control:** botón de altavoz junto a la campana (silenciar/activar, se recuerda en el equipo). Por política del navegador el audio parte después del primer clic o tecla.
- **Campana:** ahora es un botón grande con la palabra «Avisos» (solo el ícono en celular), se tiñe de rojo con avisos pendientes, vibra al llegar uno nuevo (respeta «reducir movimiento») y el panel es más ancho.
- **Contenido del panel:** además de entregas con stock y recepciones parciales, suma **vencidos con stock, por vencer (30 días), bajo el mínimo y préstamos por devolver**, cada uno con su acceso directo. El contador suma todos. Los vencimientos y el stock bajo se calculan con los datos de inventario ya cargados en el navegador.

### 4.145 Precinto de oxígeno a tamaño real de etiqueta (v21.91)
- Tras la primera impresión en la Zebra el precinto salía chico y con márgenes. Se rediseñó para ocupar toda la etiqueta de 100×60 mm, como el modelo original: **sin marco**, logo más grande (10,5 mm), título 11,5 pt, N.° de serie en 17 pt, campos en 9,5 pt, casillas de 4 mm y barra de código de 8 mm. El PDF usa las mismas medidas.
- Al imprimir: escala 100 %, márgenes «Ninguno», sin encabezados ni pies de página, y el tamaño de papel de la Zebra en 100×60 mm.
- El precinto de inventario (PI-) conserva por ahora el tamaño anterior; se ajusta igual si se ve chico al imprimirlo.

### 4.146 Avisos de error con detalle técnico y sin duplicados (v21.92)
- Un error inesperado de código mostraba **dos avisos casi iguales** («Error Interno» y «Error de Sistema») sin decir qué falló. Ahora sale **uno solo**, con el archivo, la línea y el mensaje entre corchetes (p. ej. `[oxigeno.js:123 · Cannot read …]`), y el último queda guardado en el equipo (`sar_ult_error`) con la vista donde ocurrió.
- Se ignoran avisos del navegador sin efecto (ResizeObserver, reproducción de audio interrumpida, operación abortada).

### 4.147 Precintos de oxígeno ya creados se reimprimen con el diseño actual (v21.93)
- Si un balón (por N° de serie) ya tiene precinto, al imprimir/descargar se **reutiliza su folio** y se regraba el registro con los datos vigentes (gas, capacidad, proveedor, fecha de carga). El tamaño y diseño siempre son los actuales porque la etiqueta se dibuja al momento. Casilla desmarcable para forzar un folio nuevo.
- Pendiente: reimpresión de precintos de inventario (PI-) por folio.

### 4.148 Horario de los correos de respaldo (v21.94)
- Los correos de respaldo (acta de entrega: emisión, confirmación, firmada, anulación; movimientos de inventario; **recepción conforme**) se envían **solo de lunes a viernes, de 8:00 a 17:00 (hora de Chile), sin feriados** (los de Configuración de correo incluidos).
- Fuera de ese horario el correo **no se pierde**: queda en cola (`Contadores/cola-correo-*`, estado `pendiente`) con sus adjuntos y se envía solo cuando un equipo con el Visor abierto detecta horario hábil (revisión cada 5 min). El aviso en pantalla dice «Correo programado» y en el historial del acta aparece «en cola (fuera de horario)».
- Límite: si nadie abre el Visor en horario hábil, la cola espera (no hay servidor que la envíe). Los avisos de seguimiento de OC no cambian.

### 4.149 Recepción conforme: empresa larga y firma con timbre en el Word (v21.95)
- El nombre de la empresa del PDF de recepción conforme **salta de línea** cuando no cabe (antes se cortaba al borde de la hoja).
- El Word de la recepción conforme (el que se genera al descargar o al **Editar**) ahora incluye la **firma con el timbre** de la contraparte técnica sobre «Firma contraparte técnica», igual que el PDF, respetando la casilla «Incluir firma».

### 4.150 Fecha de la recepción conforme: la de la recepción física (v21.96)
- Al hacer la recepción conforme, la fecha ya **no se propone como «hoy»**: se propone el día en que se registró la última recepción de productos de la orden. Un aviso bajo el campo explica la diferencia con hoy y ofrece «Usar hoy». El acta lleva la fecha que quede en el campo (editable también después con «Editar»).

### 4.151 Hoja de picking desde un acta emitida (v21.97)
- En «Ver acta» (Actas ya emitidas) hay un botón **Hoja de picking**: abre para imprimir la misma hoja que usa Pendientes por entregar, con los productos de esa acta (foto, producto/ID, lote y vencimiento usados, cantidad a retirar, casilla para marcar) y la bodega de origen en el encabezado. No se muestra en actas de oxígeno.
- La ubicación exacta dentro de la bodega no se incluye (el acta no la guarda); pendiente si se necesita.

### 4.152 Hojas de picking en tamaño grande (v21.98)
- Las hojas de picking (de Pendientes por entregar y la del acta) usan letra de 19 px, fotos de 120 px, casillas de 34 px y cantidad a retirar de 46 px, para identificar el producto de un vistazo al pickear.

### 4.153 Campana reparada, errores en la campana y correo de errores solo a Matías (v21.99)
- **Causa del «Error Interno»** (detalle gracias a la v21.92): el módulo de la campana (`avisos-campana.js`) y el de correos (`avisos-correo.js`) usaban el mismo nombre `window.SAR_Avisos`; el segundo pisaba al primero y la campana fallaba con «datosActuales is not a function». Ahora la campana es `SAR_AvisosCampana`.
- Los errores de programa quedan **registrados internamente** (Directorio de errores) y **la campana de avisos los muestra** (últimos 3 días, con veces y usuario) para administración.
- El correo por error sale **solo a matias.bustos@cormumel.cl** y como máximo **1 por día por equipo** (antes 3, a los tres destinatarios).
- **Hoja de picking** también en la lista de actas emitidas, junto a «Ver acta» (además de dentro del acta).

### 4.154 Hojas de picking: foto por inventario y logo del Visor (v21.100)
- La foto del producto se busca con **todos los nombres y códigos disponibles**: el del acta, el del inventario (por id del producto o por nombre) y el físico. Antes solo usaba el nombre/código escrito en el acta, por eso un producto con foto en Existencias (p. ej. la sabanilla) salía «sin foto» si el acta tenía la descripción de la orden de compra.
- El encabezado de las hojas de picking y de pendientes usa el **logo del Visor Logístico** (assets/logo/horizontal.svg; en v21.101, antes se había puesto el del SAR), no el de la Corporación (que queda solo para documentos).
- Se quitan el encabezado y pie automáticos del navegador al imprimir (fecha, «about:blank», paginación) con margen de página en 0 y relleno propio.

### 4.155 Logo de las hojas de picking = marca del Visor Logístico (v21.101)
- Las hojas de picking y de pendientes llevan el **logotipo horizontal «Visor Logístico»** (`assets/logo/horizontal.svg`), no el del SAR ni el de la Corporación.

### 4.156 Hoja de picking del acta con sección de pendientes (v21.102)
- Bajo la tabla de productos a retirar, la hoja del acta muestra **«Quedan pendientes de entregar a <centro>»**: los pendientes registrados en el acta más lo que falta de lo solicitado (solicitado − entregado), con foto, ID y cantidad pendiente. Si no hay pendientes, la sección no aparece.

### 4.157 Actas emitidas: indicadores, filtros y botón de pendientes (v21.103)
- Sobre la lista hay cuatro indicadores que también filtran (se combinan con el buscador): **Pendientes por firmar** (destacado en rojo), **Firmadas**, **Con productos pendientes** y **Todas**. Un segundo clic en el activo vuelve a «Todas».
- Cada fila tiene un botón **Pendientes (N)** que abre una hoja grande solo con lo que queda pendiente de entregar al centro (foto, ID, cantidad). Solo se activa si esa acta tiene pendientes; en las demás aparece apagado. No aplica a oxígeno ni a actas anuladas.
- «Por firmar» = acta emitida sin acta firmada subida (no oxígeno, no anulada).

### 4.158 Verificación del descuento por acta firmada y actas históricas (v21.104)
- **Verificado en el código:** emitir un acta la deja `EMITIDA` con `stockDescontado:false` (stock reservado, sin descuento). Al **subir el acta firmada** (confirmar entrega) se ejecuta una sola transacción que descuenta por lote que vence primero (FEFO), anota los movimientos `ENTREGA_ACTA` en el historial con el N° de acta y marca `stockDescontado:true`. Subir la firmada a un acta ya confirmada solo agrega el respaldo, sin tocar el stock.
- **Actas anteriores al sistema:** en «Emitir acta» → «Acta anterior al sistema (histórica)». Se escribe el N° de la acta antigua y su fecha original; queda como **HIS-N°** (único, no se repite), con `historica:true`, y el stock se **descuenta de inmediato** (esa entrega ya ocurrió) con movimientos marcados como históricos y su fecha original en `fechaDocumento`. No consume correlativo AE, no genera PDF ni correo; se le puede subir la firmada después y anular como cualquier acta.

### 4.159 Oxígeno prestado a otros centros (v21.105)
- Nuevo panel en «Oxígeno portátil»: **Prestados a otros centros**, agrupado por centro, con N° de serie, tipo de gas, capacidad, desde cuándo, N° de acta AE (si salió por «Acta de entrega») y el estado del respaldo (acta firmada / fotos).
- **Registrar préstamo**: centro + fecha + balones (llenos o vacíos) + nota. Sirve también para préstamos anteriores al sistema. Deja el balón en estado PRESTADO y anota el evento `PRESTAMO` en su historial.
- **Acta firmada de quien recibe** (PDF o foto, hasta 6 MB) y **fotos de respaldo** (se achican a ~1280 px): se guardan en `Contadores/ox-resp-*` y `ox-foto-*`; cada una deja un evento `PRESTAMO_RESPALDO`. Se pueden ver y reemplazar desde el panel.
- La devolución sigue siendo la acción «Devuelto al SAR» del balón.

### 4.160 Informes › Vida del producto (v21.106)
- Nueva pestaña en **Informes**: se busca un producto por **ID o nombre** y se arma su recorrido cronológico: orden de compra (con memo/SDC/CDP), recepciones, ingresos a bodega, traspasos, actas de entrega (por confirmar, firmadas o anuladas), salidas con descuento de stock, mermas y ajustes, más el **stock actual por bodega y lote**. Arriba, indicadores: pedido, recibido, entregado por actas, reservado (por confirmar), mermas y stock actual.
- Solo lectura. Une las fuentes por **código MP** o **nombre** (incluye los alias del catálogo). Un movimiento puede aparecer dos veces con distinto enfoque (p. ej. «Recepción de la orden» y «Ingreso a bodega»): es el mismo hecho visto desde la orden y desde el inventario.
- Límite: lee las últimas 400 actas y hasta 600 movimientos del producto.

## 4.161 · Bodega transitoria: disposición, conteo diario y reposición (v21.107)
- Nueva vista «Bodega transitoria» (`bodega-transitoria.js`). Por cada bodega de tipo transitoria se define la **disposición** (stock objetivo) por producto (ej. suero: 10). Se guarda en `Contadores/transitoria-obj-<bodegaId>`.
- **Conteo matinal**: se ingresa lo contado; Faltante = sistema − contado, Sobrante = contado − sistema (solo se avisa), Reponer = disposición − contado (limitado al stock de Bodega Central).
- **Cerrar conteo** (transacción, una vez al día, `Contadores/transitoria-conteo-<bodega>-<fecha>`): el faltante se descuenta del stock total por lote que vence primero y queda en Historial como `TRANSITORIA_FALTANTE`.
- **Reponer desde Central** (transacción): traspaso FEFO Central → transitoria, Historial `traspaso` con documento `REPOSICION-…`.
- Sin reglas nuevas (usa Contadores). Pruebas de la lógica pura añadidas a `tests/unidad.js`.

## 4.162 · Planilla Excel de la bodega transitoria con ubicación por estante (v21.108)
- En «Bodega transitoria»: **Descargar planilla** (Estante, Producto, ID, Stock sistema, Disposición, Contado, Responsable, Observación + hoja con estantes válidos A1–C6) y **Subir planilla**.
- Al subir: el estante se guarda en `ubicacionEstante` de los Insumos de esa bodega (quien toma el inventario lo va asignando) y lo contado se carga en la pantalla de conteo; el descuento de faltantes sigue solo con «Cerrar conteo». Se muestra la columna Estante en la tabla.
- Productos de la planilla sin stock en la bodega se avisan y no se crean (no se inventa stock).

## 4.163 · Rol «transitoria»: acceso solo a la Bodega transitoria (v21.109)
- Nuevo rol `transitoria` (se elige en Usuarios, «Solo Bodega transitoria (conteo)») para personal que solo debe ubicar productos en la bodega transitoria (primer caso: Valeria Aliaga). La cuenta y la clave las crea la persona administradora en Usuarios; el sistema no maneja claves.
- UI: el menú muestra únicamente «Bodega transitoria» y cualquier otra vista la devuelve ahí. En la pantalla no puede editar disposición, agregar/quitar productos, cerrar conteo ni reponer.
- Barrera real (`firestore.rules`): `isTransitoria()` solo puede actualizar en Insumos los campos `ubicacionEstante` y `updatedAt`, y leer `Contadores` con prefijo `transitoria-`. Lee Insumos/Bodegas como cualquier rol con perfil.
- Un rol desconocido caía como «operador»; `transitoria` ahora está reconocido explícitamente para que no ocurra.
- Lo contado que ella cargue desde la planilla es solo visual (no se guarda); el conteo oficial y los descuentos los cierra el administrador.

## 4.164 · El rol «transitoria» faltaba en la lista real de roles (v21.110)
- El formulario «Nuevo Usuario» arma el selector desde `ROLES_SISTEMA` (script.js), no desde el HTML; se agregó `transitoria` ahí. Con v21.109 la opción no aparecía.

## 4.165 · Alta de usuario: el campo «Usuario» acepta el correo completo (v21.111)
- Si se escribía el correo entero, el usuario quedaba como `nombre.cormumel.cl@cormumel.cl`. Ahora se toma solo lo anterior a la arroba y se quita un sufijo `.cormumel.cl`.

## 4.166 · Planilla descargable aunque aún no exista la bodega transitoria (v21.112)
- Si no hay bodega de tipo transitoria, la pantalla abre con Bodega Central (con aviso) y deja descargar la planilla Excel para subirla a Drive y compartirla; antes solo mostraba un aviso sin botones.

## 4.167 · Planilla con lote, vencimiento y laboratorio; estante D (v21.113)
- La planilla de la bodega pasa a **una fila por producto y lote**: Estante, Producto, ID, Lote, Vencimiento, Laboratorio, Stock sistema, Disposición, Contado, Responsable, Observación.
- Laboratorio se lee de `laboratorio/fabricante/supplier/proveedor` del insumo (hoy el sistema no lo captura de forma fija). Al subir la planilla, el administrador guarda `laboratorio` en el insumo si estaba vacío; el rol `transitoria` solo puede guardar el estante.
- Lo contado se suma por producto (varias filas de lotes). Estantes válidos: A1–A6, B1–B6, C1–C6 (rotulados) y D1–D6 (reservado).
- Documento de apoyo «Guía de ubicaciones» (Word/PDF) entregado fuera del sistema.

## 4.168 · Tipo de insumo en el Registro de Ingresos: médicos, aseo y oficina (v21.114)
- El formulario de ingreso tiene el campo obligatorio «Tipo de insumo» (Insumos médicos por defecto, de aseo, de oficina). Se guarda como `tipoInsumo` (`medico|aseo|oficina`) en el insumo y en el movimiento `INGRESO_PROVEEDOR`.
- Es independiente de `category` (subcategoría clínica). Un insumo ya clasificado no cambia de tipo por un ingreso posterior; los anteriores sin `tipoInsumo` se tratan como médicos hasta clasificarlos.
- Pendiente: filtro por tipo en Existencias e Informes, y clasificación de los insumos existentes (p. ej. bolsas de basura y cera → aseo).

## 4.169 · Tipo de compra y documento de respaldo opcionales en Ingresos (v21.115)
- Ya no son obligatorios en el Registro de Ingresos. Sin tipo de compra se guarda «S/I»; sin documento, «S/N». Proveedor, insumo, lote, vencimiento, cantidad, destino y tipo de insumo siguen siendo obligatorios.

## 4.170 · Ingresos: cajas, bodega de destino real y edición de lotes (v21.116)
- **Cantidad por cajas:** botones «Por unidades / Por cajas»; en cajas se indican N° de cajas y unidades por caja y la cantidad total se calcula sola.
- **Destino real del stock:** un insumo se identifica por nombre **y** bodega de destino. Antes todo ingreso se sumaba al producto existente sin importar el destino, y los productos nuevos no guardaban bodega (aparecían en Central). Ahora los productos nuevos guardan `location`, `bodegaNombre`, `bodegaId`, `name_lowercase`, `category` y `tipoInsumo`.
- **Edición posterior:** el modal «Editar» muestra una tabla de lotes (lote, vencimiento, cantidad) con agregar/quitar. Guarda `batches` completo, recalcula `quantity` (suma) y deja `batch/expirationDate` con el lote que vence primero. `updateInventoryWithAudit` ya no sobrescribe `batches` cuando vienen explícitos (antes la edición de lote se ignoraba si el insumo tenía varios lotes).
- Todo cambio de edición sigue pasando por la auditoría existente (movimiento `ajuste` / EDICION-MANUAL).

## 4.171 · Mismo producto en varios lotes y tallas (v21.117)
- Confirmado: ingresar el mismo producto (mismo nombre y bodega) con otro lote o vencimiento **suma al total** y deja cada lote con su cantidad y vencimiento en `batches`; el mismo lote se acumula. El historial conserva proveedor y documento de cada ingreso.
- Campo opcional **Talla** (XS–XXL) en Ingresos: se agrega al nombre («… TALLA S») salvo que ya la traiga, de modo que cada talla es un insumo distinto y sus lotes se agrupan entre sí.

## 4.172 · Autocompletado de nombres en Ingresos (v21.118)
- La lista de sugerencias se cargaba con una búsqueda por prefijo en minúsculas contra nombres guardados en mayúsculas (casi nunca coincidía). Ahora se cargan una vez todos los nombres de Existencias y del Catálogo de productos; el navegador sugiere por coincidencia dentro del nombre, sin distinguir mayúsculas. Se recarga tras cada ingreso.
- Los listeners de simulación de stock se enlazan una sola vez (antes se duplicaban en cada ingreso).

## 4.173 · Verificación del ingreso (v21.119)
- Al revisar producción (09-11 ~16:30) se encontraron 3 movimientos `INGRESO_PROVEEDOR` en el historial (bata quirúrgica, catéter 1 1/4, mascarilla 2R) sin su documento en `Insumos`, aunque el guardado escribe ambos en una sola transacción. Causa no determinada (el código revisado es correcto; no hay eliminaciones registradas en el historial). Pendiente confirmar con el usuario si se borraron a mano.
- Tras guardar, el ingreso relee el insumo y avisa con un mensaje de error si no existe, para detectar el problema en el momento.

## 4.174 · Las sugerencias de nombre recuerdan lo ya ingresado (v21.120)
- La lista de sugerencias de Ingresos suma, además de Existencias y Catálogo, los nombres de ingresos anteriores del Historial (aunque el producto no haya quedado en Existencias) y los nombres escritos en este equipo (localStorage `sar_nombres_ingreso`, máx. 300). El nombre se recuerda al enviar el formulario, se guarde o no el ingreso.

## 4.175 · Editar ingresos desde el Historial con ajuste de stock (v21.121)
- En Historial, los movimientos `INGRESO_PROVEEDOR` tienen un botón lápiz (solo administradores). Permite corregir cantidad, lote, vencimiento, fecha, proveedor, tipo de compra, documento, tipo de insumo y observaciones.
- Una sola transacción: deshace el efecto anterior sobre el lote del insumo y aplica el nuevo (`aplicarEdicion`, con pruebas), actualiza el movimiento (`editado`, `editadoPor`, `editadoEn`, `ediciones[]` con los valores anteriores) y escribe `Insumos/{id}/audit_logs`. Existencias, saldo contable y disponible salen de `Insumos`, por lo que se ajustan solos.
- Reglas: no se puede dejar un lote por debajo de lo ya entregado; si el lote editado no existe se pide corregirlo desde «Editar». Si el producto no está en Existencias (caso de los ingresos perdidos del 09-11), el guardado lo recrea con los datos del formulario.
- Los ingresos nuevos guardan `insumoId`, `expirationDate` y `observations` en el movimiento para enlazarlos sin buscar por nombre.
- No se edita el nombre ni la bodega de destino (usar «Editar» en Existencias y Transferencias). Solo ingresos de proveedor: entregas, traspasos y ajustes afectan actas y otras bodegas.
- **Requiere publicar `firestore.rules`**: nueva regla de actualización de `Historial_Movimientos` (solo admin, solo `INGRESO_PROVEEDOR`, solo esos campos). Sin ella el guardado falla con permiso denegado.

## 4.176 Correos de respaldo: la bitácora del acta refleja pendiente → enviado, y los fallos de red no se pierden (v21.122)
- **Problema:** un correo dejado en cola (fuera de lunes a viernes 8:00–17:00) salía después, pero el aviso del acta seguía diciendo «en cola». Además un fallo de red («Failed to fetch», AE-2026-0021) quedaba como error sin reintento, y el acta AE-2026-0020 no tenía ningún registro de correo.
- **Cola → aviso:** `enviarCorreo` pasa `avisoId` a la cola; al salir el correo, `vaciarCola` marca `Contadores/aviso-<acta>-<evento>` como `enviado` con `enviadoEn` (hora real). Las colas antiguas (sin `avisoId`) se resuelven por el asunto.
- **Fallos:** si el envío en horario hábil falla, se reintenta una vez y luego queda en cola (se reintenta cada 5 min) con el motivo en el detalle.
- **Bitácora del acta:** «Correo pendiente de envío … saldrá en el próximo horario hábil» (marcado como pendiente); «Correo de respaldo enviado» con la hora real de salida; «Correo de respaldo NO enviado» con el error; y «Correo de emisión: sin registro» cuando no consta ni envío ni cola.

## 4.177 Poner nombre a una bodega nueva ya no arrastra el stock de Bodega Central (v21.123)
- **Qué pasó:** el 09-11-2026 16:10 se creó una bodega nueva sin nombre; al ponerle «Bodega CAM» en la ficha de la bodega, el sistema la trató como «Bodega Central» (nombre por defecto) y cambió `location` de **los 30 productos** de Central a «Bodega CAM», sin historial ni `updatedAt`. Existencias los mostró en CAM.
- **Corrección de datos:** los 30 documentos (todos con id `…__bodega-central`) se devolvieron a `location: "Bodega Central"`.
- **Corrección de código (`bodegas-estantes.js`):** una bodega sin nombre ya no equivale a «Bodega Central» salvo que no exista otra con ese nombre; y si el cambio de nombre va a mover productos, pide confirmación indicando cuántos.

## 4.178 Ingresos por proveedor invisibles en Existencias: faltaba `origenOC` (v21.124)
- **Causa real (corrige el diagnóstico de 4.173):** la «fase solo OC» (`FASE_SOLO_OC`, v20.73) oculta en todo el sistema los Insumos sin `origenOC: true`. El formulario de Ingresos creaba los productos sin esa marca; existían en Firestore (con stock) pero la vista los filtraba. No se borraba nada. Los 13 productos de los ingresos del 09-11 (3 «Principal» y 10 de Bodega CAM) se marcaron `origenOC: true` y los que no tenían `tipoInsumo` quedaron como `medico`.
- **Código:** los productos nuevos creados desde Ingresos y los recreados al editar un ingreso se guardan con `origenOC: true`.
- **Traslado a «Bodega CAM» de 4.177:** al renombrar la bodega solo se movieron los 30 productos visibles (los demás Central estaban ocultos por la fase y quedaron intactos).
- **Nota:** los 140 productos antiguos de Central con stock 0 siguen ocultos por la fase (no se tocaron).

## 4.179 Editar insumo: tipo de insumo y bodega; código opcional; proveedor por lote (v21.125)
- **Editar insumo (Existencias):** vuelve el **Tipo de insumo** (médico / aseo / oficina) y la ubicación pasa a ser una lista de **Bodegas** reales (cambia `location`, `bodegaNombre` y `bodegaId`). El **Código (SKU)** deja de ser obligatorio: ya se pueden guardar productos sin código.
- **Un stock por producto y bodega, desglosado por lote:** cada lote guarda también su **proveedor** (`batches[].provider`), de modo que un mismo producto de distintos proveedores/lotes/vencimientos se suma en un solo stock y Existencias muestra el desglose «lote | cant | vto | proveedor». El proveedor se conserva al entregar (FEFO), al editar lotes y al editar un ingreso.
- **Datos (09-11-2026):** se unificaron los productos repetidos creados antes de 4.178 (misma bodega y nombre): aerocámara ×4, guante M ×2, guante S ×2 y guante L ×2 (este con el nombre mal escrito «DE NITRILO»). Cada uno quedó en un solo documento con sus lotes y proveedores; el lote KR239530 (20 + 60) quedó sumado. Los movimientos del Historial apuntan al documento unificado.

## 4.180 Alertas por lote en Existencias y en el resumen diario (v21.126)
- Nuevo `lotes-alertas.js` (lógica pura, con prueba): cada lote del desglose se clasifica por vencimiento — **vencido**, **urgente** (≤ 30 días), **precaución** (31–90 días) u ok — con los mismos umbrales del resumen diario por correo.
- **Existencias:** cada lote se pinta según su estado y dice «VENCIDO hace N d» o «Vence en N d». La fila se marca en rojo si hay un lote vencido o por vencer, o si el stock está bajo el mínimo.
- **Stock vigente crítico:** si el total supera el mínimo pero lo que queda **vigente** (sin lotes vencidos ni por vencer en 30 días) está en el mínimo o bajo él, el producto también se marca crítico y se avisa «Stock vigente bajo el mínimo: X u.».
- **Resumen diario (correo):** incluye esos productos como críticos por stock vigente (además de los vencidos, por vencer y bajo mínimo que ya traía).
- Pendiente de decidir con el usuario: si además quiere un mínimo propio por lote (hoy el mínimo es del producto).

## 4.181 Desglose desplegable por lote en Existencias (v21.127)
- Cada producto con lotes tiene el botón **Ver desglose**: abre bajo la fila una tabla con, por lote, la **cantidad**, el **% del total**, el **vencimiento**, el **estado** (vencido / vence en N d / vigente) y el **proveedor**, ordenada por lo que vence primero (FEFO), con el total, el stock vigente y el mínimo. Se mantiene abierto aunque la lista se actualice.

## 4.182 Código SAR automático + ID de Mercado Público para la foto (v21.128)
- Cada producto (por nombre, común a todas las bodegas y lotes) recibe un **código SAR** correlativo `SAR-000123` (`codigo-sar.js`; contador y mapa en `Contadores/codigo-sar-*`). Se asigna al ingresar el producto o al guardar su edición, se guarda en `codigoSAR` y se muestra en la columna **Código** de Existencias (antes «#N/A»).
- Convive con el **ID de Mercado Público** (`codigoMP`), que es el que usa el buscador de fotos del catálogo. Ingresos y Editar insumo tienen un campo opcional «ID Mercado Público»; al ingresar con ID, el producto entra a `Catalogo_Productos` (mismo id que usa el buscador de fotos) para que se le busque y confirme la foto.
- Los productos ya existentes y visibles recibieron su código SAR en una pasada única (09-11-2026).
- Usos previstos: buscar por código, etiquetas, unir productos de nombre parecido.

## 4.183 Categorías desplegables y ampliables (v21.129)
- La **Categoría** de un producto pasa de texto libre a una **lista desplegable compartida** (`categorias.js`) con la opción «➕ Crear categoría nueva…». La lista (base: General, Insumo Médico, Medicamento, Aseo, Oficina + las creadas + las que ya tienen los productos) se guarda en `Contadores/categorias-producto`.
- Aparece en **Editar insumo**, en **Registro de Ingresos** (nuevo campo; se guarda en el producto nuevo y completa la de un producto que estaba en «General») y en el **filtro de Existencias**, que ahora filtra por cualquier categoría. Una categoría creada en un lado queda disponible en todos.
- La categoría es distinta del **Tipo de insumo** (médico / aseo / oficina), que sigue siendo el grupo grande.

## 4.184 Gobernanza de cambios: motivo, código de seguimiento y ventana de corrección (v21.130)
- Nuevo `gobernanza.js` (`SAR_Gobernanza`). Todo cambio de **cantidad, lote, vencimiento, bodega o ingreso** pide un **motivo** (lista: error de digitación, producto no está, merma, conteo físico, devolución, corrección de lote/vencimiento, proveedor/documento, cambio de bodega, otro) y genera un **código de seguimiento** correlativo (`CAM-AAAA-NNNNNN` en ediciones, `AJU-AAAA-NNNNNN` en Ajustes; contador `codigo-cambio-AAAA` en Contadores).
- Cada cambio queda en Historial_Movimientos como `CAMBIO_CONTROLADO` (código, motivo, detalle, antes/después, usuario) y se lista en Auditoría → "Cambios con código de seguimiento", junto a los saldos contable/disponible.
- **Ventana de corrección directa** (Editar insumo y Editar ingreso): cantidad, lote y vencimiento solo se corrigen mientras no haya salido nada de ese insumo (entregas, traspasos, mermas, ajustes, cuadres) y hayan pasado ≤ 72 h del último ingreso. Después, solo por Ajustes/Desajustes.
- Cambios de nombre, categoría, tipo e ID Mercado Público: sin motivo (quedan en la bitácora de edición).
- Ajustes: el motivo se antepone a la justificación y el código ADJ aleatorio se reemplaza por el correlativo AJU.
- Reglas Firestore: sin cambios (usa Contadores e Historial_Movimientos ya permitidos).

## 4.185 Todo ingreso entra al catálogo (v21.131)
- Antes solo entraban al catálogo los ingresos con ID de Mercado Público. Ahora todo producto ingresado (compra directa, convenio marco o Mercado Público) queda en Catalogo_Productos; sin ID se crea con id por nombre (`sinOrden: true`, `origen: INGRESO`) y el ID se puede asociar después (Editar insumo, Existencias, Auditoría "Asignar ID").
- La corrección directa de cantidad/lote/vencimiento se mantiene acotada al período del ingreso (sin salidas y ≤ 72 h); después solo Ajustes/Desajustes. Nombre, categoría, tipo e ID siguen editables.

## 4.186 Correlativo de ingreso y ventana de 12 h (v21.132)
- Cada ingreso genera un **correlativo** `ING-AAAA-NNNNNN` (contador `codigo-cambio-AAAA`), guardado en el movimiento (`codigoIngreso`) y visible en el Historial y al editar el ingreso. Sirve para dar seguimiento a productos que ya existían en el SAR y se cargan sin orden de compra vigente.
- El N° de OC / documento se puede asociar después editando el ingreso (mientras esté dentro de la ventana) o desde el seguimiento de la OC.
- La ventana de corrección directa baja de 72 h a **12 h** desde el ingreso (y sin salidas del insumo). Después, solo Ajustes/Desajustes (con motivo y código AJU). Reemplaza el plazo de 4.184.

## 4.187 N° de OC o documento en el formulario de Ingresos (v21.133)
- Nuevo campo de texto "N° de OC o documento" (opcional) en Ingresos; se guarda como `document` del movimiento (si está vacío, se usa el nombre del archivo adjunto, o S/N). Se puede asociar o cambiar después desde el lápiz del ingreso, sin límite de tiempo y sin motivo (solo cantidad/lote/vencimiento tienen ventana de 12 h).
- Se borraron definitivamente (sin respaldo, por instrucción del usuario) los 78 productos antiguos del 2-sep-2026 que no provenían de ingresos con OC.

## 4.188 Editar insumo: categoría/clase, ID y foto separados (v21.134)
- Categoría (familia clínica, ampliable) y **Clase** (médico/aseo/oficina, antes "Tipo de insumo") quedan rotuladas para no confundirse; se mantienen ambas.
- "ID Mercado Público" pasa a **"ID del producto"** y se separa de la **foto**: botón para cargar una imagen propia que se guarda en Catalogo_Productos (`imagen`) y tiene prioridad sobre la foto automática.

## 4.189 Código por lote y vista multi-bodega (v21.135)
- Cada lote recibe un código `SAR-000013-L01…` (producto + correlativo por producto). Clave = lote + vencimiento normalizado, así el mismo lote tiene el mismo código en cualquier bodega. Contador en `Contadores/codigo-lote-<producto>` (`SAR_CodigoSAR.asignarLote/codificarLotes`).
- Se asigna al ingresar (se guarda en `batches[].codigoLote` y en el movimiento), al editar un insumo con lotes nuevos, y **retroactivamente** al abrir el desglose de un producto con lotes sin código (idempotente, solo roles superadmin/admin/operador).
- El traspaso entre bodegas ahora conserva `codigoLote` y `provider` del lote.
- El desglose muestra el código de cada lote y, debajo, "Mismo producto en otras bodegas": bodega, lote, código, cantidad, vencimiento y estado, con el total en todas las bodegas.
- Sin cambios de reglas Firestore.

## 4.190 Catálogo: sin CENABAST, estados reales y secciones por categoría (v21.136)
- Corregido: el catálogo quedaba vacío ("Aún no hay productos") porque se abría antes de terminar el inicio de sesión, fallaba la lectura y guardaba la lista vacía; ahora reintenta mientras esté vacío.
- La tarjeta "SKUs activos en maestro" pasa a **"Stock maestro"** sin la etiqueta CENABAST.
- Estados con datos reales: óptimo (sobre el stock crítico), bajo/reorden (≤ stock crítico, suma de bodegas) y quiebre (0).
- El listado se subdivide en secciones por **categoría** (la del insumo en Existencias; "Sin categoría" si no tiene), y el filtro de categoría se arma con las categorías existentes.

## 4.191 Auditoría reestructurada: Disponible y Contable (v21.137)
- Auditoría pasa a dos pestañas. **Disponible**: cuántas unidades hay (en sistema − sobregiro) por insumo y bodega, con buscador, filtro de bodega, "solo con sobregiro", cuadre y asignar ID; informe Excel del disponible.
- **Contable**: libro (kárdex) por producto — se busca por nombre o ID — con todos los eventos en orden (orden de compra, recepción, ingreso por proveedor/OC y su bodega, traspasos, salidas por acta, mermas, ajustes, ediciones con código, cuadres), cada uno con **motivo/tipo en español**, bodega, lote, entra/sale, **saldo corrido**, código y responsable. Compara el saldo por movimientos con el stock actual y avisa la diferencia (stock anterior al sistema o sin movimiento). Excel del libro.
- Efecto en el saldo: ingresos y anulaciones de acta suman; entregas, mermas, cuadres y bajas restan; ajuste crítico y edición de insumo con código suman su diferencia; traspasos, unificaciones, órdenes, recepciones y actas por confirmar se muestran sin mover el saldo.
- Recepciones de mercadería (en Contable) ahora indican el motivo (recepción conforme / de orden de compra / anulada) y la bodega; "Cambios con código de seguimiento" también está en esta pestaña.
- Botones y campos con el estilo del sitio (`btn`, `form-control`, pestañas con la paleta SAR).

## 4.192 Los productos con sobregiro vuelven a verse (v21.138)
- La fase "solo OC" ocultaba los insumos sin `origenOC`, y los productos creados por un acta sin stock (`provisional: true`, con `sobregiro`) no lo tenían: 66 productos / 805 unidades entregadas sin respaldo no aparecían en Existencias ni en Auditoría. Ahora `_fueraDeFase` no oculta los provisionales ni los que tienen sobregiro.
- Aclaración: los "62 de aseo con stock 0" del 5–6 de noviembre eran en realidad estos provisionales con sobregiro; NO se deben borrar. Se cuadran al ingresar la OC/SDC o con un ajuste negativo.

## 4.193 Directorio: Errores y alertas + Nomenclaturas y correlativos (v21.139)
- «Directorio de errores» pasa a **«Directorio»** con dos pestañas: *Errores y alertas* (igual que antes) y *Nomenclaturas y correlativos* (`nomenclaturas.js`).
- Nomenclaturas: 18 códigos del sitio con nombre, formato, ejemplo, para qué sirve, quién lo asigna, si reinicia cada año, dónde se guarda y el **último número emitido** (leído de Contadores: SAR, ING/CAM/AJU, AE, PI, PO). Con buscador y agrupado (productos y lotes · ingresos y ajustes · entregas y correos · compras y recepciones · precintos · sistema).
- AGENTS.md (regla 6): todo código o correlativo nuevo se agrega a `nomenclaturas.js`.

## 4.194 Oxígeno: editar datos del balón y elegir qué precintos imprimir (v21.140)
- Cada balón tiene un botón **Editar**: corrige N° de serie (sin repetir otro), gas, capacidad, proveedor, fecha de la última carga y N° de recargas. Pide **motivo** (lista de Gobernanza) y deja un evento «Datos corregidos» en el historial del balón con código `CAM-AAAA-NNNNNN` y el antes → después. El estado se sigue cambiando con «Acción…».
- El modal de **Precinto** ya no imprime todo: lista los balones con casillas (desde la fila va solo ese marcado; desde «Precintos (N)» no hay ninguno marcado, con «Marcar todos / Quitar todos»). Se imprime o descarga solo lo marcado; el folio PO se asigna únicamente a los elegidos y se reutiliza si ya tenían.

## 4.195 Préstamo de balones: lista alineada a la izquierda con el estilo del sitio (v21.141)
- En «Registrar préstamo de balones», la lista de balones deja de verse centrada: cada balón es una fila alineada a la izquierda con casilla, N° en negrita y detalle (gas, capacidad, estado), con el mismo diseño de tarjeta seleccionable que el selector de precintos.

## 4.196 Préstamo de balones: fecha de entrega y acta al registrar (v21.142)
- El formulario pregunta **«¿Cuándo se entregaron los balones?»** (fecha de entrega, no futura) y permite **adjuntar el acta de entrega firmada** (PDF o foto, máx. 6 MB) en el mismo momento; sigue pudiéndose subir después con «Subir acta firmada».
- Si se eligen varios balones, el archivo se guarda una sola vez (con el primero) y los demás lo referencian (`actaFirmada.origenId`); «Ver acta» lo lee desde el original. Si el acta falla al subir, el préstamo igual queda registrado y se avisa.

## 4.197 Préstamo de balones genera el acta de entrega con correlativo AE (v21.143)
- «Registrar préstamo de balones» ahora **emite el acta de entrega** (mismo formato y correlativo compartido AE-AAAA-NNNN de las actas de insumos, tipo OXIGENO, motivo PRESTAMO) y descarga el PDF para firmar. Se pide fecha de entrega, quién entrega (nombre/cargo), quién recibe (opcional) y nota. Acepta balones llenos o vacíos que estén en el SAR.
- Cada balón queda PRESTADO con `prestamo{desde,nota,fotos,actaAE}` y evento PRESTAMO. Se reutiliza `SAR_Oxigeno.entregar(..., {prestamo:true})`; no hay nomenclatura nueva.
- Respaldo firmado: igual que en insumos (`SAR_ActasEntrega.subirFirmada`, contador respaldo-<acta>-NNN). Se puede subir desde Actas de entrega o desde el panel de préstamos; en ambos casos todos los balones del acta quedan con `prestamo.actaFirmada`. «Ver acta» abre el respaldo con `verRespaldo`.

## 4.198 Actas de oxígeno/préstamo: mismo flujo, nombres, bitácora y correos que las actas de insumos (v21.144)
- En el panel de préstamos el botón se llama **«Subir firmada»** (y **«Ver acta firmada»** una vez subida), igual que en Actas de entrega; ya no existe «Cambiar acta». Se agrega **«Ver acta y bitácora»**, que abre el acta con su bitácora de estados.
- Las actas de oxígeno ahora muestran chip «Sin acta firmada» / «Firmada», entran a los filtros «Pendientes por firmar» / «Firmadas» y tienen «Subir firmada» en su vista.
- «Firmada» solo se marca si hay archivo subido (antes se deducía por tener acta AE).
- Correos con los mismos parámetros y horario hábil (lunes a viernes 8:00–17:00, cola si es fuera de horario): al emitir el acta de préstamo sale el aviso de «emisión» con el PDF y al subir la firmada sale el aviso «firmada» con el adjunto. Las filas del correo muestran el N° de serie del balón.

## 4.199 Actas firmadas: subir, ver y descargar en todas las actas (v21.145)
- Se agrega **«Descargar firmada»** junto a «Ver acta firmada» en la vista del acta y en el panel de préstamos de oxígeno (baja el archivo subido con su nombre original). Subir, ver y descargar quedan iguales para actas de insumos y de oxígeno.

## 4.200 Oxígeno: seguimiento por ciclos y libro en Auditoría (v21.146)
- Nuevo `oxigeno-ciclos.js`. **Ciclo** = el balón llega al SAR (alta, recarga recibida, devolución, vuelve a servicio), está, y se va (entrega o préstamo a un centro, envío a recarga, fuera de servicio). Si vuelve, empieza el ciclo siguiente. Se calcula desde los eventos del balón (`Equipos_Oxigeno/<id>/Eventos`); no se escribe nada nuevo.
- Buscador de Oxígeno portátil: al escribir un **N° de serie** o un **correlativo de acta (AE-AAAA-NNNN)** aparece un seguimiento tipo compras: estado actual, ciclo en curso o cerrado (con destino y días) y cada ciclo con sus movimientos; si es un acta, además su centro, fecha y si está firmada. También busca por acta vigente en la lista.
- Auditoría: pestaña **Disponible** suma el bloque de oxígeno (llenos, vacíos, en recarga, entregados, fuera de servicio) y **Contable** el libro de movimientos de todos los balones con su ciclo, descargable en Excel.
- No hay códigos nuevos (nomenclaturas sin cambios). Test de ciclos agregado (34 tests).

## 4.201 Recepción de una orden: lote, vencimiento y empresa leídos desde la guía/factura (v21.147)
- En «Recibir mercadería» (Seguimiento de OC), al adjuntar la **guía de despacho o factura** (foto o PDF) el sistema la lee y completa solo, en cada producto de la orden: **lote, vencimiento y cantidad** (activa «Anotar lote y vencimiento»), además del **N° de guía**, la fecha y la **empresa**. Todo queda editable y se revisa antes de «Guardar recepción». La empresa se usa como proveedor del lote solo si la orden no trae uno.
- Lectura con el mismo Apps Script de las fotos de cajas, acción nueva `documento` (`guia-lector.js`; el código nuevo está en SCRIPT_GAS). **Requiere pegar la versión nueva del Apps Script y publicarla** (la clave ANTHROPIC_API_KEY ya está). Si el script es antiguo o no está conectado, el formulario avisa y se anota a mano como antes.
- Los productos del documento se emparejan con las líneas de la orden por descripción/ID (≥50 % de coincidencia). Si un producto trae varios lotes, el primero llena la fila y los demás se listan en el aviso para anotarlos con «Agregar producto» o en «Lotes y vencimientos». Lo que no coincide también se lista.
- Test agregado (35 tests). Sin códigos nuevos.

## 4.202 Corrección: «Confirmar y generar código» fallaba al guardar el cambio (v21.148)
- Causa: `gobernanza.js` usaba `addDoc`, que el objeto `window.firebaseFirestore` no expone (`f.addDoc is not a function`). El cambio del insumo se guardaba, pero el registro con código (CAM) fallaba y el sitio mostraba «Error Crítico».
- Arreglo: se escribe con `setDoc(doc(collection))` (id automático). Mismo defecto corregido en «Nueva bodega» (Recepción de OC e Ingreso rápido), CDP/presupuesto y plantilla de bandeja. Regla: en módulos `window.firebaseFirestore` no tiene `addDoc`; usar `setDoc(doc(collection(...)), datos)`.

## 4.203 Ingresos: se quita el aviso falso «Bloqueo de Seguridad» (v21.149)
- Al confirmar un ingreso aparecía «Bloqueo de Seguridad: Debe seleccionar un insumo clínico válido» aunque el ingreso se procesaba bien. Causa: quedaba un manejador antiguo de `form-movimiento` (exigía un campo `articleId` que ya no existe) que corría junto al ingreso real (9g) y siempre mostraba ese aviso. Si el campo hubiera existido, habría registrado el movimiento dos veces.
- Se eliminó el manejador antiguo; queda solo el ingreso real, con su correlativo ING, lote y bitácora.

## 4.204 Ingresos: proveedores y productos ya escritos se autocompletan siempre (v21.150)
- **Proveedor:** la lista de sugerencias ya no es fija (se quitaron los 4 proveedores de ejemplo). Se arma con todo lo ya ingresado: proveedor de Existencias y de cada lote, historial de ingresos, proveedores de las órdenes de compra y los escritos en este equipo; sin duplicados por mayúsculas/tildes. Un proveedor nuevo escrito en un ingreso queda en la lista de inmediato y en los ingresos siguientes (queda guardado en el historial).
- **Producto:** se reafirma lo que ya hacía (Existencias, historial de ingresos, catálogo y lo escrito en el equipo); el nombre queda sugerido aunque el ingreso no se guarde, y coincide por cualquier parte de la palabra.

## 4.205 Renombrar un producto ya no genera duplicados ni bloquea la corrección del ingreso (v21.151)
- Problema: al cambiar el nombre de un insumo en Existencias, el ingreso, el autocompletado y la ventana de corrección seguían usando el nombre anterior; un nuevo ingreso o la corrección de cantidad creaba o buscaba un producto distinto (dos ítems, uno sin stock) y «Editar ingreso» no dejaba modificar.
- Ahora el nombre anterior queda en `nombresAnteriores` del insumo. (1) Un ingreso escrito con el nombre antiguo se suma al producto renombrado, no crea otro. (2) «Editar ingreso» encuentra el producto por id o por nombre anterior. (3) La ventana de 12 h y la revisión de salidas miran el historial con el nombre actual y los anteriores. (4) El autocompletado deja de ofrecer nombres ya reemplazados.
- Los duplicados que ya existen no se unen solos: hay que revisarlos (Revisar productos parecidos) y corregir el stock caso a caso.

## 4.206 Ingreso: el tipo de insumo se elige primero y define si lote y vencimiento son obligatorios (v21.152)
- «Tipo de insumo» (médico / aseo / oficina) pasa al comienzo de «Detalles del producto». Con **médico** el lote y el vencimiento siguen obligatorios; con **aseo u oficina** son opcionales (rótulo «opcional», sin lote queda como S/L y sin vencimiento como N/A, que no genera alertas de vencimiento).
- El tipo se propone solo: si el nombre ya existe en Existencias toma su tipo; si no, por palabras clave (cloro, detergente, papel higiénico, bolsa de basura… → aseo; lápiz, resma, archivador… → oficina). Si lo eliges a mano, no se vuelve a cambiar solo.
- «Editar ingreso» ya no exige lote (queda S/L).

## 4.207 Productos repetidos en una bodega: aviso y unificación (v21.153)
- Un producto debe existir una sola vez por bodega. En «Actas de entrega → Stock disponible», si hay productos repetidos (mismo ID de Mercado Público o mismo nombre) aparece el aviso «Hay N productos repetidos en esta bodega» con el botón **Unificar repetidos**.
- Al confirmar, cada grupo queda en un solo registro (nuevo módulo `unificar-duplicados.js`): sobrevive el que tiene más stock; se suman cantidad, lotes (mismo lote y vencimiento) y sobregiro con su detalle por acta; las actas ya emitidas se reapuntan al registro que queda y se escribe un movimiento `UNIFICACION_STOCK` en el historial. Pide confirmación y no se puede deshacer.
- Prevención: al emitir un acta con un producto manual, además de buscar por nombre se busca por ID de Mercado Público en la bodega antes de crear uno provisional nuevo.
- Test agregado (36 tests). Sin códigos nuevos.

## 4.208 Recepción conforme: encabezado y detalle editables, fecha explícita (v21.154)
- Al emitir y al editar una recepción conforme se puede modificar el **encabezado** del acta (por defecto «Que se recibió conforme en forma Total/Parcial…», que cambia solo al elegir Total/Parcial mientras no se haya escrito a mano) y el **detalle**: incluir/quitar productos, corregir el nombre y la cantidad.
- La fecha del acta se pide de forma explícita («¿Con qué fecha se emite el acta?»): se propone el día de la recepción registrada, pero es editable y obligatoria; no se fuerza la de hoy.
- Se guardan `encabezado` y `lineas` en `recepcionConforme`; «Regenerar» y «Editar» los respetan. Sin cambios en códigos.

## 4.209 Memo informativo del flujo de recepción conforme (v21.155)
- Criterio aclarado por el responsable: una recepción es **parcial solo si el SAR no recibió todo lo que la orden le asignó**; que la orden se reparta a otros centros no la vuelve parcial (el sistema ya calcula así: pedido y recibido del SAR = suma de sus columnas del cuadro de distribución).
- Nuevo `memo-flujo.js`: ventana «Memo de flujo» en el menú lateral, visible **solo para el administrador global** (`superadmin`; además oculta por CSS y bloqueada en JS), con identidad visual del sitio: flujo paso a paso, decisión Total/Parcial, ejemplo y tabla de variables. Solo texto estático; no lee ni escribe datos.

## 4.210 Acta de recepción conforme: el título dice TOTAL o PARCIAL (v21.156)
- El título del acta ahora siempre indica el tipo: «RECEPCIÓN CONFORME PRODUCTO O SERVICIO TOTAL» o «… PARCIAL», coherente con el encabezado del recuadro («en forma Total/Parcial»). Antes solo se marcaba el parcial.
- Para actas ya emitidas, «Regenerar» o «Editar recepción conforme» rehace el PDF con el título nuevo.

## 4.211 Ingreso: talla «Otra» y médicos sin lote ni vencimiento (v21.157)
- Talla: además de XS–XXL hay la opción «Otra (escribir número u otra medida)…», que muestra un campo para digitar p. ej. 7, 7.5 o 38. Se agrega al nombre como `TALLA <valor>` igual que las letras (cada talla es su propio insumo). Si ya se escribió la talla en el nombre, no se duplica.
- Insumos médicos sin lote ni vencimiento: casilla «Este producto no trae lote ni fecha de vencimiento» (visible en tipo Insumo médico) que vuelve ambos campos opcionales; es una decisión explícita para no omitirlos por descuido. Sin lote se guarda `S/L` y sin fecha `N/A` (igual que aseo y oficina, 4.206).

## 4.212 Transferencias entre bodegas desde el menú (v21.158)
- La pantalla «Transferencias» era una maqueta (plantillas de bandeja y un arqueo de ejemplo). Ahora es el traspaso real de bodega a bodega (`traspaso-bodegas.js`): se elige origen y destino, se buscan y marcan varios productos con su cantidad, nota opcional, y se mueven en un paso con confirmación.
- Cada producto va en su propia transacción (origen por FEFO + destino + historial `traspaso`, documento `TRASP-ORI-DES`), igual que el botón «Mover a otra bodega» de Existencias: conserva lote y vencimiento y junta lotes iguales en el destino. Si el producto ya existe en el destino (por nombre o ID Mercado Público) se suma ahí, sin crear duplicados.
- Solo se listan productos con stock; los en CUARENTENA se ven pero no se pueden mover. Si un producto falla, los demás igual se mueven y se informa cuál no. Sin códigos nuevos.
- Se retiró la maqueta (plantillas «Urgencias/Noche» y arqueo de ejemplo); el arqueo real de bandejas sigue en su módulo.

## 4.213 Encargado de bodega escrito a mano (v21.159)
- «Nueva Bodega»: el campo Responsable pasa de una lista fija con nombres de ejemplo (Dr. Rossi, Marta Sánchez) a un campo de texto obligatorio, con sugerencias de los encargados ya escritos en otras bodegas. Se guarda `managerName` (lo escrito) y `managerId` (versión sin tildes ni espacios).
- En el detalle de cada bodega, junto al encargado hay un lápiz para cambiarlo a mano (solo administradores). Las bodegas antiguas siguen mostrando su valor anterior hasta que se edite.

## 4.214 Crear bodega: se quitó el manejador falso que vaciaba el formulario (v21.160)
- Había dos manejadores del formulario «Nueva Bodega»: uno antiguo de maqueta (mostraba «Bodega registrada» y hacía `reset()` sin guardar) y el real (CRUD BODEGAS). El antiguo corría primero y vaciaba los campos, así que el real leía datos vacíos y fallaba: parecía que se creaba y luego daba error. Se eliminó el antiguo; ahora solo guarda el real y avisa con su propio mensaje.

## 4.215 Fotos faltantes desde el Catálogo, transferencias por lote y limpieza de la pantalla (v21.161)
- **Catálogo de Insumos → «Buscar fotos que faltan»**: recorre los productos del catálogo sin foto y los productos del inventario que no tienen foto asociada (los crea en el catálogo con su nombre de inventario), y busca la foto por ID de Mercado Público o por descripción (hasta 40 por pulsación; si quedan más, avisa para volver a pulsar). Las halladas quedan «por confirmar» y se abre la lista de confirmación; al confirmarlas aparecen en todas las pantallas que usan fotos (Existencias, actas, recepción, bodegas, catálogo), porque todas leen del mismo catálogo.
- **Transferencias entre bodegas por lote**: en el menú Transferencias, un producto con más de un lote muestra un campo de cantidad por cada lote (parte en 0: hay que elegir de cuál se mueve). Un producto con un solo lote funciona como antes. El destino conserva lote y vencimiento.
- **Traspaso desde Existencias (ventana «Transferencia de Stock»)**: si el producto tiene más de un lote con stock, pide elegir el lote (o «el que vence primero (automático)»); con uno elegido, solo descuenta de ese lote.
- **Limpieza**: al salir de Transferencias o volver a entrar, se borran bodegas elegidas, productos marcados, cantidades y nota.

## 4.216 Distribución a centros (v21.162)
- Nuevo apartado del menú «Distribución a centros» (`distribucion-centros.js`, junto a Actas de entrega). Cubre el caso: una compra global (SDC → orden de compra) que después se reparte entre los centros.
- **Formato**: una hoja por centro, igual a las planillas que entregan los centros. Dos modalidades: **Convenio Marco** (Descripción, ID Convenio Marco, Equivalente, Presentación, Valor, Cantidad, Total, Proyecto) y **No Marco** (Descripción, Equivalente, Presentación, Valor, Cantidad, Unidad o caja, Valor + IVA, Proyecto, Referencia). El total es Valor × Cantidad. Se agrega la columna Entregado para el seguimiento.
- **Importar Excel**: lee esas planillas (todas las hojas), detecta la modalidad por la columna ID CM y tolera la hoja con el encabezado «ID CONVENIO MARCO» corrido (datos sin esa columna) que traen algunos centros. **Descargar Excel**: una hoja por centro en el mismo formato, con fórmulas de total y fila TOTAL; opcionalmente con la columna Entregado, para enviar a confirmación.
- **Stock**: cada línea muestra el stock en Bodega Central (y en otras) buscando por ID de Mercado Público o por nombre (descripción, equivalente o el nombre de inventario que ya aprendió el catálogo). Lo que aún no llega por orden de compra aparece «sin stock en sistema» y se entrega cuando se ingrese por el flujo normal.
- **Entrega**: «Entregar a este centro (acta)» abre Actas de entrega con el centro y los pendientes (cantidad − entregado) precargados con lo que hay en stock (misma precarga de «Pendientes por entregar»). El campo Entregado se actualiza a mano por ahora.
- **Datos**: se guardan en `Contadores` (id `distribucion-…`, `tipo: distribucion`), sin reglas nuevas; las distribuciones no se borran, se archivan (estado «Archivada»).

## 4.217 Distribución a centros: correlativo, panel en Actas de entrega y entregas descontadas (v21.163)
- **Correlativo de seguimiento** `DIST-AAAA-NNNN` (contador `Contadores/dist-AAAA`, registrado en `nomenclaturas.js`): se asigna al crear o importar la distribución, aunque aún no exista la orden de compra. Después se asocia con el campo «Orden de compra asociada» (lista de las órdenes ya ingresadas) y el N° de SDC. Se pueden tener varias distribuciones a la vez.
- **Panel dentro de Actas de entrega** («Distribución a centros», desplegable sobre el stock): se elige distribución y centro y se ve, por producto, lo pedido, lo entregado, lo pendiente, el stock en Bodega Central, lo que se puede entregar ahora y lo que quedará pendiente. «Armar acta con lo disponible» precarga el acta del centro.
- **Mismo flujo de actas**: el acta sale con el correlativo AE de siempre; lo que alcanza con el stock se entrega y lo que no queda como pendiente del acta (cantidad 0 con pedido). El stock se descuenta al confirmar el acta (lotes, sobregiro e historial como siempre). El acta guarda `distribucion {id, correlativo, centro, ci}` y cada producto `distI` (línea de la distribución).
- **Entregado automático**: el avance de cada línea se calcula desde las actas (confirmadas + por confirmar, sin las anuladas) más el campo «Entregado antes» (lo entregado antes de usar el sistema); no hay un contador aparte que pueda desfasarse. Un acta anulada libera de nuevo la cantidad.
- Un acta admite 60 productos: si el centro tiene más, se arma con los primeros 60 (los con stock primero). El Excel descargado incluye lo entregado total si se marca la casilla.

## 4.218 Panel de distribución en actas: foto, casilla y cantidad por producto (v21.164)
- El panel pasa a ser compacto: centros como pestañas con contador, buscador, filtro «solo pendientes» y tabla con scroll (encabezado fijo) que ya no empuja la página hacia abajo.
- Cada producto muestra su **foto**, una **casilla ✓** (entrego / no entrego) y la cantidad a entregar editable (por defecto lo que alcanza con el stock; si llegó menos se escribe la cantidad real). Lo no marcado o no entregado pasa a pendiente del acta. «Armar acta con lo marcado» usa esa selección.
- **Nombre del producto = EQUIVALENTE** (la descripción técnica queda como texto secundario de 2 líneas), tanto en Convenio Marco como en No Marco; en el editor la primera columna es «Producto (equivalente)».
- **Buscar fotos**: usa el ID de Convenio Marco; en No Marco (sin ID) busca por el nombre. Las fotos halladas quedan «por confirmar» (se confirman en Catálogo) y se muestran como candidatas. Implementado como parámetro `extras` de `buscarFotosFaltantes`.


## 4.219 Panel de distribución en dos columnas, igual que el acta (v21.165)
- El panel pasa a ocupar todo el ancho sobre las dos columnas del acta y deja de cortarse por la derecha. Izquierda: productos pendientes del centro (foto, nombre = equivalente, pendiente, stock, cantidad y «Agregar»). Derecha: «Se entregan» (cantidad editable, quitar ✕), «Quedan pendientes» y el botón «Armar acta con lo agregado», igual que al armar un acta a mano.

## 4.220 Barra de avance con porcentaje en todas las cargas (v21.166)
- `SAR_Progreso` (usado en todo guardado, carga, búsqueda y generación de documentos) muestra ahora una barra con **porcentaje** y una línea de detalle de lo que se está haciendo. Si el paso trae «N de M» el porcentaje es real; si no, la barra avanza sola y despacio hasta ~90% y llega a 100% al terminar. Nuevo `prog.avance(pct, detalle)` para fijarlo a mano.

## 4.221 Búsqueda de fotos en segundo plano (v21.167)
- `SAR_Progreso.segundoPlano(titulo)` crea una tarea que no tapa la pantalla: una insignia arriba (junto a «Nube actualizada») muestra «Buscando fotos · NN%» con barra y gira mientras trabaja; al terminar pasa a verde, suena y avisa con un aviso. Las fotos aparecen al refrescarse el panel/catálogo. Usado por «Buscar fotos» (panel de distribución y Catálogo); disponible para otras cargas largas.

## 4.222 Distribución: stock neto y entrega limitada al stock (v21.168)
- Verificado el flujo: lo agregado al acta se descuenta del stock al confirmar el acta firmada (mismo flujo de actas manuales); lo no agregado o entregado incompleto queda como **pendiente** de la distribución (pedido − entregado) y no requiere ajuste manual: cuando llegue más stock (recepción de la OC) el panel lo ofrece solo en el siguiente acta.
- El stock mostrado en el panel descuenta lo ya comprometido en actas de esta distribución aún sin confirmar (evita ofrecer dos veces lo mismo a dos centros). La cantidad a entregar no puede superar ese stock; sin stock, «Agregar» queda deshabilitado.

## 4.223 Ajustes UX/UI del panel de distribución (v21.169)
- Auditoría UX: columnas fijas por fila (nombre · pend/stock · cantidad 72 px · botón) sin solape; foto de 40 px con ícono si no hay; nombre a 13 px máx. 2 líneas con ID y descripción en una sola línea; centros en pestañas que saltan de línea; «Quedan pendientes» pasa a un desplegable resumen; «Armar acta» pegado al pie y deshabilitado sin productos; aviso cuando ningún producto del centro tiene stock; sin acento lateral ni numeración «1 ·/2 ·».

## 4.224 Importar el formato «solicitud de insumos» (v21.170)
- El importador de distribuciones lee también la planilla de solicitud (hojas «SOLICITUD DSAR», «ASEO», «ESCRITORIO»): detecta el encabezado por EQUIVALENTE + VALOR/CANTIDAD cuando no hay columna de descripción (el equivalente pasa a ser el nombre y la descripción), limpia los saltos de línea de ID y nombre, corta en la fila «Total» y guarda la columna ITEM (imputación presupuestaria) si existe. Cada hoja entra como un grupo (pestaña) de la distribución.

## 4.225 Lectura verificada de los tres formatos (v21.171)
- Verificado con los archivos reales: CONVENIO MARCO consolidado (9 centros), NO MARCO consolidado (10 centros) y planilla de solicitud (3 hojas). Todas las hojas se leen igual que antes, salvo dos filas que antes se perdían por traer la descripción vacía y ahora se leen con su equivalente (SONDA NELATON 40 CM #8FR en CESFAM BORIS; Tiras Reactivas Accu-chek guide en CESFAM FLORENCIA).

## 4.226 Buscador de insumos en Distribución a centros y en Actas (v21.172)
- En la lista de distribuciones y en el panel de Actas de entrega hay un buscador por nombre/equivalente o ID: muestra en qué distribución (correlativo), centro y con qué pedido está el insumo. Al elegir un resultado se abre esa distribución en ese centro (línea resaltada) o, en Actas, el panel queda en ese centro con el insumo filtrado. No incluye distribuciones archivadas.

## 4.227 Buscador agrupado por insumo con sus centros (v21.173)
- Los resultados del buscador se agrupan por insumo: cada insumo muestra en cuántos centros está, el total pedido y pendiente, y debajo una fila por centro (con la distribución, pedido y pendiente) que abre esa distribución en ese centro.

## 4.228 Ingreso de orden: catálogo y fotos en segundo plano (v21.174)
- Al ingresar una orden (cuadro Excel o PDF) la orden y sus archivos se guardan de inmediato; el registro de productos en el catálogo y la búsqueda de fotos siguen en segundo plano (insignia «Fotos de la orden … %» arriba) y avisan al terminar. Las fotos quedan «por confirmar» en Catálogo.

## 4.229 Distribución: stock en otras bodegas y productos parecidos (v21.175)
- Verificado el caso CORCHETERA/CORCHETES: los productos de Existencias (ID 4402119 «25 hojas» y 4405672 «CORCHETES TORRE caja 5000», en Bodega Transitoria) NO son los de la distribución (ID 4402087 «20 hojas» y 4405089 «CORCHETES FULTON'S caja 1000»): son productos distintos de Convenio Marco, por eso el panel marca «sin stock». Además el panel solo cuenta la Bodega Central; lo que está en otra bodega ahora se avisa («hay N en otra bodega»).
- Si una línea no calza con ningún producto del stock, el panel ofrece los **parecidos** (misma familia y varias palabras en común) con su cantidad, bodega e ID, y un botón para **vincular** («es el mismo producto»): queda recordado en el catálogo (`insumoName`) y desde entonces la línea usa ese stock en distribuciones y órdenes. No se vincula nada sin confirmación.

## 4.230 Cuadro de distribución en PDF corrido a la izquierda (OC 1298355-948-CM26, v21.176)
- Error: «El cuadro de distribución no calza con los productos de la orden». Causa: el lector de cuadros PDF tenía posiciones fijas (primera columna de cantidades a partir de x>330, descripción desde x=100, etiquetas desde x>250, FINANCIAMIENTO siempre sobre el encabezado) y este cuadro viene corrido ~10 px a la izquierda y con FINANCIAMIENTO al pie: perdía la primera columna (memo 55, la llave de tres pasos ×3000), mezclaba el precio con la descripción y no leía los centros.
- Ahora las posiciones se calibran con el encabezado «VALOR NETO», el financiamiento se acepta arriba o al pie y el encabezado (memo + centro) se corta donde empieza la fila de CDP. El cuadro de esa OC se lee completo: 8 columnas (SAR memos 55/37/36/9; CESFAM BORIS SOLER 68, POSTA BOLLENAR 59, CESFAM POMAIRE 28, CESFAM SAN MANUEL 24) y las 9 líneas cuadran con la orden. Prueba con el cuadro real (`tests/fixtures/cuadro-oc-948.json`).

## 4.231 Orden con varios memos de SAR: se guardan todos (v21.177)
- Error: al ingresar la OC 1298355-948-CM26 («Recibir mercadería» solo mostraba el memo 55). Causa: al quitar los centros ajenos (v20.65) el ingreso se quedaba solo con la PRIMERA columna de SAR (`find`), perdiendo los memos 37, 36 y 9 que también son de SAR. Ahora se conservan todas las columnas de SAR (cada memo/CDP con sus cantidades) y solo se omiten las de otros centros (que quedan anotadas). Las órdenes ya ingresadas con este error deben ingresarse de nuevo.

## 4.232 Al ingresar la orden se elige qué memos cargar (v21.178)
- En el recuadro «Cuadro leído» cada memo tiene una casilla «Cargar» y un «seleccionar todos». Por defecto vienen marcados los de SAR (todos los que sean de SAR); se puede marcar cualquier otro. Los no marcados quedan anotados como «otros centros». Si no se marca ninguno, el ingreso avisa.

## 4.233 Eliminar una orden ingresada por error (v21.179)
- Botón «Eliminar orden» al pie del detalle de la orden, solo administrador. Solo permite eliminar órdenes **sin recepciones** (no hay stock que revertir); si ya hubo recepciones hay que anularlas primero. Pide escribir el N° de la orden para confirmar, borra sus archivos y la orden. Los eventos de la bitácora no se pueden borrar por reglas de Firestore (quedan huérfanos, sin efecto). El catálogo de productos y las fotos creadas por la orden se conservan.

## 4.234 Recibir mercadería con varios memos en una sola operación (v21.180)
- «Recibir mercadería» ahora tiene casillas por memo/CDP (con «Seleccionar todos»): se marcan los memos que llegan juntos y la tabla muestra cada memo en su bloque. Se completa **una sola vez** la guía, la fecha, la bodega, la observación y el archivo de la guía.
- Internamente se registra un REC por cada memo (REC-…-03, -04, …) con la misma guía y fecha, para que cada memo conserve su propio pendiente, su anulación y su stock; el aviso por correo es uno solo, con el detalle de todos los memos. La guía subida queda guardada una vez, nombrada con todos los REC.
- La recepción conforme (documento) se ofrece para el primer memo; los demás se pueden generar desde la lista de recepciones de la orden.

## 4.235 Lista de memos de la recepción: tarjetas (v21.181)
- La selección de memos pasa a tarjetas en cuadrícula (casilla a la izquierda, memo en negrita y CDP debajo; la marcada se resalta), con «Todos» arriba a la derecha. Se oculta el selector auxiliar «Memo principal» que se había colado en la pantalla.

## 4.236 Pendientes por entregar: detalle por fecha, orden de compra y distribución (v21.182)
- Cada pendiente recuerda de qué acta nació (acta, fecha, OC y correlativo DIST-AAAA-NNNN de la distribución). En el detalle de cada centro las líneas se agrupan por origen, de la más antigua a la más nueva, con una cabecera «fecha · Acta · OC · DIST». Si el acta no viene de una orden ni de una distribución, se indica.
- El pendiente sigue calculándose igual (pedido − entregado); solo se añadió el origen. Pendientes por entregar de un mismo producto que se cumplen/recalculan en una acta posterior toman como origen la acta que los reabre.

## 4.237 Tercer formato de cuadro de distribución en Excel (v21.183)
- El lector de Excel reconoce también el cuadro con encabezado «MEMO # N-CENTRO-CDP #…», título «PRODUCTOS» y columnas CANTIDAD | TOTAL por cada memo (ej. insumos eléctricos, OC 1298355-933-AG26). Los montos NETO/IVA/TOTAL del pie se toman de la columna TOTAL de cada memo; el N° de orden se lee de la celda superior.
- Un memo cuyo centro dice «SAR» (p. ej. «MINSAL-SAR») queda como centro SAR, que es el que se carga al ingresar la orden. Los formatos anteriores (PDF y Excel «MEMO N°») siguen funcionando.

## 4.238 Lector de cuadros universal y formatos conservados (v21.184)
- El lector de Excel se hizo tolerante a variaciones (columnas corridas, otros nombres de encabezado, memo sobre CANTIDAD o TOTAL). Cada formato entregado queda registrado en `docs/FORMATOS_DISTRIBUCION.md` con su prueba automática; todo formato nuevo se suma sin romper los anteriores.

## 4.239 Cruce orden ↔ cuadro con descripciones de distinto largo (v21.185)
- La orden de Mercado Público trae descripciones largas («MOUSE INALAMBRICO CONVENCIONAL RESOLUCION DEL SENS…») y el cuadro nombres cortos («MOUSE INALAMBRICO»); el cruce exigía parecido ≥ 50 % y no calzaba nada. Ahora se mide qué parte de la descripción corta está contenida en la larga y se refuerza con el precio neto y la cantidad total; la asignación es global (primero los pares más seguros), así «Carrete 25 m» de la orden calza con «Carrete 20 m» del cuadro por precio y no se cruzan productos parecidos.
- Prueba con las 18 líneas de la OC de insumos eléctricos (1298355-933-AG26).

## 4.240 Existencias: los productos agotados ya no ensucian la lista (v21.186)
- Verificado en producción (solo lectura): el acta AE-2026-0025 está CONFIRMADA con respaldo y `stockDescontado: true`; mouse, alargador y carrete quedaron en cantidad 0. No había descuadre: la fila seguía visible porque Existencias listaba también los productos con stock 0 (69 de 197 registros, todos de Bodega Central; ninguno con lotes con saldo).
- El filtro de estado ahora parte en «Con stock» (oculta stock 0 sin sobregiro; si hay sobregiro sigue visible; al buscar por nombre/ID sí aparecen). Opciones nuevas: «Todos (incluye agotados)» y «Agotados». En la fila, el 0 dice «AGOTADO» en vez de «STOCK CRÍTICO».

## 4.241 Confirmación con la marca y avance al mover entre bodegas (v21.187)
- Nuevo `SAR_Progreso.confirmar({titulo, texto, lineas, si, no, peligro})` → Promise<boolean>: cuadro centrado con logo y colores del sitio (Esc o clic fuera cancelan), que reemplaza al `confirm()` del navegador («sarinventario.web.app says»). Primer uso: Transferencias entre bodegas, mostrando origen, destino y los productos con su cantidad.
- Al confirmar, aparece la animación de avance con «Moviendo N de M: producto» y un ✔ al terminar; si algo no se pudo mover queda el detalle debajo. Quedan otros `confirm()` en el sistema por migrar a este cuadro.

## 4.242 Pantallas en blanco después de confirmar (v21.188)
- Criterio general: al terminar una gestión con éxito, los campos quedan vacíos esperando la siguiente; solo queda visible el resultado.
- Transferencias entre bodegas: si todo se movió, se vacían origen, destino, búsqueda, nota y selección (antes quedaban «jer», la nota y las bodegas). Si algo falló, se conserva el formulario para reintentar.
- Revisadas sin cambio: Ingreso rápido (vacía la tabla al ingresar) y Actas de entrega (vacía el borrador salvo la bodega de origen). Movimientos ya limpiaba su formulario.

## 4.243 Solicitudes de insumos y rol «Solicitante» (v21.189)
- Nuevo rol **Solicitante (solo pide insumos)**: entra con su cuenta y solo ve «Solicitud de insumos» (igual que el rol transitoria ve solo su pantalla). Se asigna en Usuarios; las cuentas (correo institucional + clave) las crea el administrador.
- **Quien pide:** elige la bodega, ve la lista de productos de esa bodega **sin stock**, marca con «+» o escribe a mano lo que no encuentra, ajusta cantidades, pone nombre, servicio y nota, y envía. Código `SI-AAAAMMDD-HHMM-NNN` calculado en el teléfono. Sin internet queda guardada en el teléfono (caché de Firestore) y se envía sola al volver la conexión; la pantalla lo dice. La lista de productos se carga la primera vez con conexión y queda guardada.
- **Bodega (Admin/Operador):** «Solicitudes recibidas» (con contador de nuevas): por solicitud, cada producto con lo pedido, el stock y la ubicación (bodega · estante; otras bodegas donde también hay), estados Nueva → En preparación → Lista para retirar → Entregada / Anulada con historial, «Copiar para WhatsApp» (texto de picking) y **«Descargar para usar sin internet»** (guarda Insumos, Bodegas, ubicaciones, catálogo y solicitudes en el teléfono).
- Datos sin reglas nuevas (el CI no despliega reglas): colección `Solicitudes_Ajuste` con `tipo: 'SOLICITUD_INSUMOS'` y sin campo `date`, por lo que la pantalla de ajustes (que ordena por `date`) no las muestra. Las reglas actuales dejan leer/escribir a cualquier usuario con rol; **pendiente de seguridad**: colección propia con reglas (solicitante solo crea las suyas y lee las propias).
- Pendiente fase 2: ver foto/escrito del producto, crear el acta de entrega desde la solicitud, solicitudes por categoría (farmacia, aseo, oficina) con listas propias.

## 4.244 Solicitud con nombre y correo, fotos para quien pide, ficha de producto y búsqueda de fotos completa (v21.190)
- **Cuenta compartida** (decisión del usuario): una sola cuenta «Solicitudes SAR» con rol Solicitante, abierta una vez por teléfono. En cada solicitud la persona escribe **nombre y correo** (obligatorio, validado); el teléfono los recuerda para la próxima. La bandeja muestra el correo con enlace.
- **Fotos para quien pide:** el solicitante no puede leer el Catálogo (reglas). Al abrir «Solicitudes recibidas» (cada 6 h) o «Descargar para usar sin internet», bodega publica un índice liviano `Solicitudes_Ajuste/indice-fotos` (código → archivo de la tienda; nombre → archivo/URL; solo fotos confirmadas). El solicitante lo suma a `SAR_Imagenes.sumarIndice` y ve la foto junto a cada producto.
- **Ficha de producto** (`ficha-producto.js`): clic en un producto del Catálogo → foto, stock total, bodegas, próximo vencimiento; tabla por bodega · estante · lote · vencimiento (vencido en rojo, < 90 días en naranjo); primer ingreso, último ingreso y último movimiento con cómo fue (tipo, documento, proveedor, origen, usuario) y los 25 movimientos más recientes de `Historial_Movimientos`.
- **Búsqueda de fotos completa:** «Buscar fotos que faltan» ahora recorre todo el catálogo e inventario por rondas de 40 en segundo plano hasta terminar (antes había que pulsar varias veces). Lo que no se encuentra queda con `fotoIntento` y se reintenta a los 7 días. El catálogo muestra la cobertura: «N de M productos con foto (%)».

## 4.245 Transferencias y ajustes sin conexión (v21.191)
- `cola-offline.js` (`SAR_Cola`): antes de mover o ajustar se prueba la conexión real (no basta `navigator.onLine`: el wifi de bodega puede no tener salida). Sin internet, la operación se guarda en el teléfono (localStorage) en vez de intentarse; así nunca queda a medias ni se duplica.
- Se aplica sola al volver internet, cada 30 minutos y con «Sincronizar ahora», en el orden en que se hizo y con la transacción normal sobre el stock real de ese momento. Si ya no alcanza (otro movió entre medio), queda «para revisar» con el motivo; se reintenta o se descarta. Nunca se descuenta a ciegas.
- Indicador abajo a la derecha «N sin sincronizar» (rojo si hay algo para revisar) con el panel de detalle.
- Cubre: **Transferencias entre bodegas** (camión/CAM → farmacia o transitoria) y **Ajuste de inventario** (el código AJU y el registro de gobernanza se generan al sincronizar). La nota del movimiento dice «hecho sin conexión el …».
- Límite: lo que se ve en pantalla sin conexión es lo último descargado; los movimientos en cola no se restan de la vista hasta sincronizar. Las actas de entrega siguen necesitando conexión.

## 4.246 Página propia para pedir insumos y app que abre sin internet (v21.192)
- **Dos links, dos apps:** `https://sarinventario.web.app` = el visor completo (según el rol de quien entra; superadmin ve todo). `https://sarinventario.web.app/solicitar.html` = **solo «Pedir insumos»**: página aparte con cabecera SAR, sin menú ni ninguna otra función, aunque quien entre sea administrador. Se instala como app propia «Pedir insumos» (`manifest-solicitar.json`, id `solicitar`).
- Inicio de sesión una sola vez por teléfono con la cuenta compartida (no se guardan claves en el código). Luego solo nombre y correo por solicitud. Muestra «Tus últimas solicitudes» con su estado (Nueva, En preparación, Lista para retirar…, o «Por enviar» si aún no hay internet).
- Si una cuenta con rol Solicitante abre el visor completo, se la manda a `solicitar.html`.
- **Service worker registrado** (no lo estaba: la app no abría sin internet desde cero). Instalación tolerante (un archivo que falle no tumba la instalación), guarda también el SDK de Firebase, los íconos y `solicitar.html`; sin red, cada página cae a su propia copia guardada (antes todo caía a index.html).

## 4.247 Pedir insumos sin cuenta: solo nombre y correo (v21.193)
- `solicitar.html` ya no pide cuenta ni clave: entra con **inicio de sesión anónimo** de Firebase (automático, una vez por teléfono) y la persona solo escribe nombre y correo en cada solicitud. Cabecera con el logo de Visor y «SAR Elsa Romo» (sin mención a la Corporación).
- Nueva colección `Solicitudes_Insumos` con reglas propias: quien pide solo **crea** su solicitud (estado NUEVA, `uid` propio, nombre/correo y 1–80 líneas) y lee las suyas y `catalogo-publico`; bodega (staff) ve todas, cambia estado y publica. Ya no se mezcla con `Solicitudes_Ajuste` (la bandeja sigue mostrando las antiguas de ahí).
- `catalogo-publico`: bodega lo publica al abrir «Solicitudes recibidas» (cada 6 h) o «Descargar para usar sin internet»: bodegas, nombres de productos por bodega **sin stock** y fotos confirmadas. Reemplaza al índice de fotos de 4.244.
- **Requiere (lado usuario):** 1) Firebase → Authentication → Método de acceso → **Anónimo: habilitar**. 2) Firestore → Reglas: agregar el bloque `Solicitudes_Insumos` de `firestore.rules` y **Publicar**. Mientras falte, la página dice «Aún no disponible».

## 4.248 Checklist por producto, seguimiento para quien pide, instrucciones de instalación y fotos automáticas (v21.194)
- **Bodega («Solicitudes recibidas»):** cada producto pedido es una ficha con foto, cuánto hay en total y la tabla de lotes con saldo en cualquier bodega (bodega · estante · lote · vence · hay · **sacar**). Viene prellenado: primero la bodega a la que se pidió (no hay que mover), luego el lote que vence antes; se corrige a mano. «Confirmar» guarda lo elegido (Confirmado / Parcial) y «No hay» lo marca sin stock; «Cambiar» reabre. La solicitud pasa sola a En preparación y, con todo revisado, a Lista para retirar.
- **«Traer lo elegido a <bodega pedida>»**: hace las transferencias de los lotes elegidos en otras bodegas (p. ej. Camión → Bodega Transitoria) con su lote y vencimiento; sin internet quedan en la cola de sincronización.
- **Quien pide** ve en «Tus últimas solicitudes» el estado de cada producto (Pendiente, ✔ N confirmados, Parcial N de M, No hay) y el estado general; botón «Actualizar».
- **solicitar.html**: debajo del formulario, instrucciones ilustradas para dejar la página como app en **Android** (Chrome ⋮ → Agregar a pantalla de inicio) e **iPhone** (Abrir en Safari → Compartir → Agregar a inicio); se abre la pestaña del teléfono que se usa, botón «Instalar ahora» cuando Android lo permite, y se ocultan una vez instalada.
- **Fotos automáticas** (`fotos-auto.js`): mientras alguien de bodega tenga el visor abierto, cada hora entre 8:00 y 17:00 busca hasta 240 fotos faltantes en segundo plano (por código o descripción). Un solo equipo por hora (turno en `Contadores/fotos-auto`). Lo hallado queda por confirmar en Catálogo y se republica la lista de quien pide.

## 4.249 Instrucciones de instalación desplegables (v21.195)
- En `solicitar.html` las instrucciones pasan de pestañas a dos desplegables cerrados: «Cómo instalar en Android» y «Cómo instalar en iPhone». Se tocan para ver los pasos ilustrados y se vuelven a tocar para ocultarlos.

## 4.250 Datos locales siempre al día: bajar y subir solo (v21.196)
- `sync-local.js` (`SAR_Sync`): al abrir el visor, al volver internet y cada 30 minutos con conexión, **sube** lo hecho sin conexión (cola de transferencias/ajustes; el resto lo sube Firestore solo) y **descarga** a la caché del equipo: inventario, bodegas, ubicaciones, catálogo, solicitudes, actas, órdenes, distribuciones/contadores, centros y los 3.000 movimientos más recientes (staff; otros roles solo inventario, bodegas y ubicaciones). También republica la lista de quien pide.
- La insignia de arriba ahora es real: «Nube actualizada · 16:40», «Sin conexión · datos de las 16:40» (amarillo) o «Descargando Inventario (1/10)…» (azul). Tocarla sincroniza en el momento.
- Service worker: las **fotos de productos** (tienda de Convenio Marco) se guardan en una caché propia que sobrevive a las versiones, para verlas sin internet.
- `solicitar.html`: al volver internet recarga la lista de productos y el estado de las solicitudes.

## 4.251 Animación de inicio y de guardado, modificar solicitud, correlativo SOL e informes (v21.197)
- **Inicio en el teléfono** (ancho ≤ 820 px o app instalada): pantalla azul con el logo de Visor que se arma (hexágono que se dibuja, cruz y punto verde, «VISOR» / «PEDIR INSUMOS»); se va cuando la app está lista (mín. 1,8 s, máx. 5 s). Respeta «reducir movimiento».
- **Guardado** (`SAR_Progreso.exito`): tarjeta con el hexágono que se dibuja y un ✓; se usa al enviar y al modificar una solicitud.
- **Quien pide puede modificar** su solicitud mientras siga «Nueva» (bodega aún no empieza): «Modificar» en «Tus últimas solicitudes» la carga en el formulario (bodega fija) para agregar, quitar o cambiar cantidades y nota; «Guardar cambios». Regla nueva: el dueño (`uid`) solo cambia lineas/nota/servicio/nombre/correo/historial y solo si está NUEVA. **Requiere publicar las reglas.**
- **Correlativo SOL-AAAA-NNNN** (Contadores/correlativo-solicitudes-AAAA): lo asigna bodega automáticamente al recibirla, en orden de llegada (quien pide no accede a Contadores). Se muestra en la bandeja, en el seguimiento de quien pide (antes, «provisional» con el SI-…) y en el texto para WhatsApp. Registrado en `nomenclaturas.js` junto al SI- provisional.
- **Auditoría:** en *Disponible*, «Comprometido por solicitudes» (confirmado y no entregado, por producto y bodega); en *Contable*, historial de solicitudes. Botón «Solicitudes (Excel)» y sección «SOLICITUDES DE INSUMOS» + «COMPROMETIDO» dentro del informe disponible/contable descargable.
- Referencias revisadas (videos): «Costado» (detalle en panel lateral sin perder la lista) → candidato para Solicitudes recibidas y la ficha de producto en escritorio; «MiseFlow» (avisos separados en «Necesita tu acción» / «Automático») → candidato para la campana de Avisos; «Trasluz» (comparador visual de capturas) → herramienta de revisión de diseño, no para usuarios.

## 4.252 Fotos al 100 %: búsqueda cada 30 min y fotos «por confirmar» visibles (v21.198)
- Pedido del usuario: catálogo completo con foto. Las fotos halladas automáticamente (por código o por descripción vía Apps Script) **se muestran de inmediato en todo el sitio** (Existencias, Catálogo, ficha, actas, solicitudes, lista de quien pide) con la marca naranja «?» de por confirmar; se confirman o descartan en Catálogo → las descartadas no se muestran nunca. Cambia la regla de v20.85 (antes no se mostraban hasta confirmar).
- Búsqueda automática cada **30 minutos** entre 8:00 y 17:00 (antes cada hora), hasta 400 productos por vez, mientras haya un equipo de bodega con el visor abierto. Lo no hallado se reintenta a los 7 días.
- Estado al 14-11-2026: 175 productos en catálogo; 48 con foto confirmada, 71 por confirmar (antes ocultas), 56 sin foto.

## 4.253 Fotos desde la ficha: cámara, búsqueda y foto del producto (v21.199)
- Ficha de producto → sección **Fotos**: «Foto de la caja» (cámara del teléfono; queda como foto principal propia, 320 px), «Foto del producto (cómo es)» (p. ej. el catéter fuera de la caja; hasta 4 fotos extra de 640 px en `fotosExtra` del catálogo, se pueden quitar), «Buscar en internet» (tienda de Convenio Marco por código y por descripción; muestra la candidata con «Usar esta foto» / «No es» y enlace a Google Imágenes; si no hay, invita a sacarle foto) y, para fotos automáticas, «✔ Es correcta» / «✖ No es».
- Si el producto no estaba en el catálogo, se crea al guardar la primera foto.
- Reglas: se entregó al usuario el archivo conciliado (`firestore.rules` del repo = su archivo + la regla de modificación de solicitudes de 4.251); las fotos no requieren reglas nuevas.

## 4.254 Búsqueda de fotos en internet: caja y producto (v21.200)
- Apps Script (código en «Configurar correo»): acción nueva `buscarWeb` → busca la descripción en imágenes de internet (Bing) y devuelve hasta 8 miniaturas por búsqueda ya convertidas a imagen (data URL), con título y enlace; caché 6 h. **Requiere volver a pegar el script y crear una nueva implementación.**
- Ficha → «Buscar en internet»: Convenio Marco (código y descripción) + internet en paralelo, en dos grupos: **Caja / envase** (descripción + «caja») y **El producto** (descripción sin palabras de envase). Se toca una foto y se elige «Usar como caja» o «Usar como producto»; si ninguna sirve, se toma con la cámara. Botones de cámara dicen «Cambiar foto de la caja» / «Otra foto del producto» cuando ya hay.
- Búsqueda automática (cada 30 min): si no está en Convenio Marco, toma la primera foto de internet como `imagenWeb` «por confirmar» (visible con «?»). Así el catálogo apunta al 100 %.
- Lista pública de quien pide: las fotos propias o de internet (guardadas en el producto) van como miniatura de 96 px (tope ~700 KB) para no pasar el límite de Firestore.

## 4.255 Pedir un producto que no está en la lista: nombre completo, sugerencias y foto obligatoria (v21.201)
- En «¿No está en la lista?» quien pide escribe el **nombre completo** (mín. 2 palabras y 8 letras) y mientras escribe ve «¿Es alguno de estos?» con los productos parecidos (de la bodega elegida y de las demás, con foto) para agregarlo con un toque.
- Si no es ninguno, **debe sacar una foto** del producto (cámara del teléfono, 480 px) para poder agregarlo. La foto viaja en la línea de la solicitud y bodega la ve en «Solicitudes recibidas».

## 4.256 «Costado» y avisos separados por acción (v21.202; referencias de video Moxen «Costado» y MiseFlow)
- **Solicitudes recibidas** (pantalla ≥ 1000 px): lista compacta a la izquierda (N°, quién, servicio, cantidad de productos, estado) y el detalle completo a la derecha, que entra deslizándose; ▲▼ o flechas del teclado recorren, Esc o ✕ cierra. En el teléfono siguen las tarjetas una bajo otra.
- **Ficha de producto** en escritorio: panel lateral desde la derecha con el catálogo visible detrás; desde el Catálogo, ▲▼/flechas pasan al producto anterior/siguiente («N de M»).
- **Campana de Avisos** con dos pestañas: **Necesitan tu acción** (solicitudes nuevas, hecho sin conexión para revisar, fotos por confirmar, vencidos/por vencer, bajo mínimo, préstamos, errores, recepciones parciales, stock para entregar) y **Automático** (última sincronización, resultado de la búsqueda de fotos, operaciones sin conexión aplicadas). Las solicitudes nuevas se vigilan en tiempo real para bodega (contador del menú, campana y aviso emergente).
- «Trasluz» (comparador de capturas) se descartó para el sitio: es herramienta de revisión de diseño.

## 4.257 Cada producto con dos fotos: caja y producto (v21.203)
- La búsqueda automática (cada 30 min, catálogo «Buscar fotos que faltan», distribución y al ingresar una orden) ya no elige una u otra: busca **la caja/envase** (Convenio Marco → internet) **y cómo es el producto** (internet, descripción sin palabras de envase) para cada producto, incluidos los que ya tenían foto de caja. La del producto queda en `fotosExtra` con `porConfirmar: true` (marca «?»).
- Al ingresar una orden de compra, después de registrar el catálogo se buscan en segundo plano las dos fotos de sus productos (primero en la cola).
- Ficha: la foto del producto por confirmar trae ✔ (confirmar) y ✕ (no es: se quita y no se vuelve a buscar sola); si falta, se muestra el espacio «Cómo es el producto · falta». Lo no hallado se reintenta a los 7 días (`fotoProdIntento`).

## 4.258 Productos sin fotografía y configuración del script en Configuración (v21.204)
- Reintento de fotos no halladas: **2 días** (antes 7), para la caja y para el producto.
- Catálogo → botón **«Productos sin fotografía (N)»**: muestra solo los que no tienen foto de caja o del producto, con el motivo («Caja: no se encontró (14-11) · se vuelve a buscar el 16-11» / «aún sin buscar») y «Buscar o sacar foto» (abre la ficha con búsqueda manual y cámara). En la campana, «Necesitan tu acción» → «Productos sin fotografía» lleva directo a ese filtro.
- La configuración del Apps Script pasa de un modal en Seguimiento de OC a **Configuración → pestaña «SCRIPT Y CORREO»** (el botón antiguo lleva ahí): qué hace el script, pasos para actualizarlo sin cambiar la URL (Administrar implementaciones → Nueva versión), copiar/ver código, URL, clave (oculta, «Mostrar»), destinatarios, feriados, Guardar y **Probar conexión** (verifica clave y si la versión ya busca fotos en internet).

## 4.259 Bultos y etiquetas por caja con QR y código de barras (v21.205)
- Modelo tomado del retail (orden → despacho → bulto, como el «bulto 1/3» de Falabella): **OC** (Mercado Público) → **recepción REC-…** (la guía) → **bulto BUL-AAAA-NNNNNN** por cada caja física, con «bulto n de N». Correlativo anual, se reservan juntos los N folios (`Contadores/correlativo-bultos-AAAA`); cada bulto en `Contadores/bulto-<folio>` (sin reglas nuevas). Registrado en nomenclaturas.
- **Etiqueta Zebra 100×60 mm a página completa** (PDF jsPDF): logo Visor, «BULTO n / N», producto, lote y vencimiento, proveedor, OC, recepción, fecha y bodega, «X u. en esta caja · Y u. por caja · N cajas · total», **QR** (abre `sarinventario.web.app/#bulto=<folio>`, para teléfono) y **Code 128** de ancho completo con los dígitos (2026000123, para pistola). Decisión del usuario: QR + barras.
- Dónde se crean (decisión: ambos): al **recibir una orden** (si ingresa a stock, se ofrece «¿Etiquetar los bultos?» con cada producto recibido: lote, vencimiento, total) y desde **Inventario → Bultos y etiquetas → Crear etiquetas** (producto y lote del inventario). Unidades por caja sugeridas por la descripción («caja x 100»); si se cambian las cajas, se recalcula; la última caja lleva el resto. Pestaña «Reimprimir existentes».
- **Escanear bulto** (cámara del teléfono —QR o barras— o pistola: código + Enter): muestra qué tiene; «Abrir caja» pregunta cuánto queda; «Marcar vacía»; «Reimprimir». Abrir el QR con la cámara del teléfono abre el visor directo en ese bulto.
- **Contar por bultos** (pistolear): caja **cerrada suma sola** su contenido; **abierta pregunta cuánto queda** (± y Enter; decisión del usuario); vacía no suma; la misma caja no se cuenta dos veces. Resumen por producto/lote/bodega contra el stock del sistema (en rojo si no cuadra) y «Guardar conteo» (`Contadores/conteo-bultos-<fecha>`). No ajusta stock solo.
- QR con `qrcode-generator` 1.4.4 (cdnjs, carga diferida; guardado en el service worker para usar sin internet).
- v21.206: el logo de la etiqueta de bulto va como JPEG chico (la primera versión pesaba ~2 MB por etiqueta; ahora KB). QR verificado: se genera y se decodifica con la cámara (html5-qrcode) a la URL del bulto.

## 4.260 Timbre «RECEPCIÓN CONFORME» en el acta (v21.207)
- El acta que sale al **recibir** la mercadería lleva solo la firma y timbre de la contraparte técnica. Cuando se **registra la recepción conforme**, el acta (y la que se rehace, edita o descarga después, en PDF y Word) lleva además un **timbre azul de doble borde «RECEPCIÓN CONFORME · SAR Elsa Romo Aravena · Fecha · Guía/Factura N° · Recibe»** a la derecha de la firma. Así se distingue a simple vista un acta de recepción de una ya conforme.
- Al registrar la recepción conforme se rehacen también los documentos de cada recepción (REC-…) guardados en la orden, reemplazando los anteriores (antes faltaba `eliminarCategoria` en ese contexto).

## 4.261 Sin timbre azul; firma de la contraparte siempre; cajas contadas al recibir (v21.208)
- Se **quita el timbre azul «RECEPCIÓN CONFORME»** de 4.260 (no era lo pedido). Lo que el usuario necesita es que el acta conforme **mantenga siempre la firma y timbre de la contraparte técnica (Mariel Quintanilla)**: se verificó que el acta conforme guardada el 08-11 en la OC 1298355-840-AG26 salió solo con el logo (1 imagen) mientras la de la recepción tenía la firma (2 imágenes). Ahora el formulario de recepción conforme ya no tiene la casilla para quitarla (siempre va), y se guarda `contraparte` y `conFirma` en la orden. Para corregir actas antiguas: «Regenerar recepción conforme (modelo vigente)».
- **Recibir mercadería** (con ingreso a stock): columna **«Cajas»** por producto, donde se anota cuántas cajas o bultos se contaron físicamente (sugerencia «≈N» si la descripción dice «caja x 100»). Al guardar, se crean solas las etiquetas: una por caja, repartiendo las unidades lo más parejo posible (2200 en 10 → 10 × 220; 105 en 10 → 5 × 11 y 5 × 10), y se ofrece imprimir todas en un solo PDF. Los productos sin cajas anotadas se ofrecen para etiquetar después.

## 4.262 · Pedir insumos: tipo de pedido primero, sin elegir bodega y buscador único (v21.209)
- La página de solicitud abre con «¿Qué necesitas pedir?»: **Insumos médicos · Aseo · Oficina**. Al elegir, solo se ven productos de ese tipo; «Cambiar» vuelve atrás (si ya hay productos agregados, pide confirmar porque se quitan).
- El tipo de cada producto sale de `tipoInsumo` (aseo/oficina marcado al ingresar manda) y, si no está, de las mismas palabras que usa el ingreso (cloro, jabón, resma, tóner…); lo demás es médico. El catálogo público guarda `t` solo para aseo/oficina.
- Quien pide **ya no elige bodega**: busca en los productos de todas las bodegas sin repetir. La solicitud se asigna sola a la bodega que tiene más de los productos pedidos (si todo es a mano, a la que tiene más productos de ese tipo). Se guarda `categoria` (las reglas de creación no limitan campos; al modificar no cambia).
- Un solo campo «Agregar producto»: desde 2 letras muestra coincidencias por palabras (en cualquier orden) con foto; al final siempre aparece **«No está en la lista»**, que abre el ingreso a mano con el texto ya escrito, nombre completo y **foto obligatoria**, más «¿Es alguno de estos?».
- El botón de foto usa un ícono de cámara con el trazo del Visor (azul con punto verde) en vez del emoji.
- En la bandeja y en el texto para WhatsApp se ve el tipo del pedido.

## 4.263 · Inventario de bodega transitoria desde el teléfono y asociación de productos pedidos (v21.210)
- **Quién:** solo la persona asignada. En Bodega transitoria → «Inventario desde el teléfono» se genera un enlace (`solicitar.html?inv=CÓDIGO`, se muestra una sola vez; uno nuevo invalida el anterior). En `Contadores/transitoria-codigo` y en el catálogo público queda solo la huella SHA-256; el teléfono guarda el código y solo así ve «Inventario bodega transitoria».
- **Contar:** «Iniciar inventario» muestra por producto lo que **debería haber** (sistema) y la dotación; se anota lo que hay (−/+, «Están las N»). Cada número se guarda en el teléfono (`inv-borrador`); sin internet o al cerrar, al volver se abre el mismo inventario hasta «Enviar». Hay que contar todos (0 si no hay).
- **Enviar:** una solicitud `origen: 'transitoria'` con `conteo` (lo contado por producto) y líneas = dotación − contado. Si no falta nada, una línea `soloConteo` (las reglas exigen ≥1 línea) que no se muestra.
- **Descuento automático sin abrir reglas:** la sesión de bodega que esté abierta (vigía de solicitudes nuevas) cuadra apenas llega: usado = sistema − contado se descuenta por FEFO (movimiento `TRANSITORIA_FALTANTE`, usuario «nombre (teléfono)»). En la **misma transacción** se marca `conteo.estado = 'aplicado'`, así dos sesiones nunca descuentan dos veces. Código inválido → «rechazado» y botón «Cuadrar ahora» en la bandeja (lo confirma bodega). Si ya había conteo cerrado ese día, se guarda con sufijo del N° de solicitud.
- **Entrega:** la reposición se atiende como cualquier solicitud (checklist de lotes y «Traer»): sale de Central/CAM y entra a la transitoria. Tras cuadrar, traer o decidir líneas se republica el bloque `transitoria` del catálogo público, así el próximo inventario parte de lo que de verdad hay.
- **Quiebres:** el bloque público trae, por producto, lo que no llegó completo en la última solicitud de inventario (no había / parcial / sin entregar, días seguidos). El teléfono lo muestra en el producto y la línea nueva va con `reiterado` («Sigue faltando · N.º día») y primero.
- **Asociar lo pedido al inventario:** en la bandeja, las líneas escritas a mano (o sin coincidencia) tienen «Asociar a producto del inventario» (búsqueda por nombre del fabricante, con stock y bodegas). Se guarda `asociado` + `insumoId` y desde ahí los lotes, traer y descuentos usan ese producto. La asociación se recuerda en `Contadores/solicitudes-alias` y la próxima vez se ofrece con un toque.
- Búsqueda del teléfono más tolerante: sin coincidencia exacta muestra «¿Es alguno de estos?» con los parecidos.

## 4.264 · Estados Enviada → Procesando → Procesada → Cerrada, «Procesar» mueve el stock, búsqueda y avisos (v21.211)
- **Estados (mismos códigos, nombres nuevos):** NUEVA = Enviada · PREPARACION = Procesando (bodega empezó a revisar) · LISTA = **Procesada** (stock movido) · ENTREGADA = **Cerrada** · ANULADA. Ambas partes ven el recorrido (4 pasos, el actual late).
- **Procesar:** bodega confirma cada producto (cantidad por lote, más o menos; **dejar 0 = «No hay»**, queda notificado en la solicitud). Con todo decidido, «Procesar» mueve en un paso lo elegido de su bodega de origen a la de la solicitud (traspaso normal: sale de una y entra a la otra) y la deja Procesada. Decidir líneas ya no la deja «Lista» sola. «Cerrar solicitud (entregada)» = Cerrada.
- **Reposición de la transitoria:** toda solicitud de **insumos médicos** de la página pública va con destino a la bodega transitoria (`destino: 'transitoria'`); igual las de inventario. En esas, los lotes candidatos son solo de las **otras** bodegas (Central, CAM…), con cantidad y lote: bodega no elige bodega, ve dónde hay.
- **TENS que pide «a la rápida»:** no cuadra nada; lo entregado suma a la transitoria y el próximo inventario de la encargada descuenta todo lo usado (sistema − contado), incluido lo que no se contó, y pide lo que falta a la dotación. Simulado de punta a punta (500 → 400 → reposición 50 Central + 50 CAM → TENS +10 → inventario 470 descuenta 40 → sin stock «No hay» → quiebre «2.º día»).
- **Quien pide se identifica al entrar** (nombre y apellido + correo) antes de elegir el tipo; queda «Pidiendo como …» con «Cambiar». Todas sus solicitudes quedan a ese nombre y correo.
- **Sus solicitudes en vivo:** la página escucha las solicitudes de ese teléfono (`uid`, permitido por las reglas), con buscador por N° (SOL-…) o producto, recorrido, y «No disponible: …» con lo que bodega no tenía.
- **Ventana de aviso con la marca** (`SAR_Progreso.aviso`): hexágono animado, barra de tiempo, se cierra sola. A quien pide: cuando su solicitud pasa a Procesando/Procesada/Cerrada/Anulada (compara con lo último visto en el teléfono, también al volver a abrir). A bodega: «Solicitud enviada · SOL-…» con «Ver solicitud».
- **Correlativo SOL-AAAA-NNNN:** ahora lo asigna cualquier sesión de bodega abierta apenas llega (antes solo con la bandeja abierta); sigue en el informe contable y disponible. Bandeja con buscador por N°, nombre, correo o producto (busca en todas, no solo en el filtro).

## 4.265 · Auditoría de 4 agentes + revisión independiente: inventario con usuario, «En tránsito», movimientos idempotentes, saneo (v21.212)
Hallazgos de 4 agentes (UX, integridad de stock, seguridad, sin internet) y de un revisor independiente del cambio. Decisiones del usuario: inventario **solo con usuario** (rol transitoria) + bodega **confirma o pide reconteo**; el stock **entra al recibir**; aseo y oficina son **bodegas de uso** como la transitoria; foto opcional (cámara o galería) o descripción.
- **Inventario:** la encargada inicia sesión en «Pedir insumos» (correo y contraseña, `SAR_Sesion`; antes de cambiar de cuenta espera lo pendiente). Lee directo Bodegas/dotación/Insumos (sin copia pública: se quitó el bloque `transitoria` y el código/huella del catálogo público). Al enviar **no se descuenta**. Bodega ve «Inventario por revisar»: por producto sistema al contar, contado y usado; «Aceptar y descontar» (transacción: FEFO, `conteo.estado='aplicado'`, estado Procesando, líneas = dotación − contado − lo que ya viene en camino o está pedido sin procesar) o «Pedir reconteo» de los productos marcados (la encargada recuenta solo esos; bodega vuelve a revisar). Versión del conteo comparada dentro de la transacción (no se acepta una revisión vieja).
- **Usado = (sistema ahora − movimientos posteriores al conteo) − contado**, sin contar los «usado» de otros inventarios (dos inventarios no descuentan doble); en lo recontado, el corte es la hora del reconteo.
- **Bodegas de uso:** tipo `transitoria` con campo `pedidos` (médicos / aseo / oficina / ninguno), lo fija un admin en Bodega transitoria. Los pedidos de ese tipo van con destino a esa bodega; sin bodega para el tipo, al procesar es **salida por lote** (`SALIDA_SOLICITUD`).
- **Procesar** (solo con internet; botón bloqueado mientras corre): cada lote sale a **«En tránsito»** (reposición) o como salida; **«Recibido»** (bodega, o la encargada en su teléfono → la sesión de bodega lo aplica) lo entra a la bodega y cierra. Cada lote movido/recibido queda anotado en la línea **dentro de la misma transacción** del movimiento (`movidos`, `recibidos`, `transito`): reintentos, dos sesiones o dos clics no duplican. Una línea movida no se puede «Cambiar»; si un lote falló, «Quedarse con lo movido». No se anula lo que ya movió stock. Solicitudes procesadas antes (con `movido: true`) no se vuelven a mover.
- **Líneas** se guardan con transacción (solo esa línea, sin pisar marcas de otras); sin internet, como antes.
- **Saneo (`limpiarSol`)** de todo lo que viene de Firestore: números a enteros, foto solo `data:image/...;base64`, correlativo con formato, y en solicitudes aún «Enviadas» se descartan decisiones de bodega forjadas (estado de línea, lotes, movidos…). Hasta 200 líneas.
- **Reglas** (las publica el usuario): creación con `keys().hasOnly`, `numero == id`, sin correlativo, historial de 1, inventario solo rol transitoria; dueño edita con historial +1 y nunca un inventario; reconteo sin cambiar bodega ni fecha; «Recibido» solo en lo propio.
- **Sin internet:** ya no se borra la base local de Firestore (index.html); cola con Web Locks + id de movimiento (no se aplica dos veces); el inventario guarda el borrador hasta que el servidor confirma y «Reintentar» reescribe el mismo N°; «Por enviar» se actualiza con metadatos; N° provisional con 6 dígitos al azar.
- **Traspasos:** destino primero por nombre, luego por código, nunca en CUARENTENA; el registro nuevo no hereda bodegaId/estante del origen.
- **UX:** mensajes arriba (no tapan la barra), un solo N° visible (SOL o «N° oficial en camino»), colores de estado (Enviada azul, Procesando ámbar, Procesada verde, Cerrada gris), cantidad editable, vencimiento visible en la bandeja del teléfono, inventario con filtros «Sin contar / Con diferencia», «Siguiente sin contar», «No hay ninguno», fecha local en el conteo, lo escrito en «Sacar» sobrevive a las actualizaciones en vivo.

## 4.266 · Inicio de «Pedir insumos» con dos botones; usuario solo para inventario (v21.213)
- Al entrar: **«Pedir insumos»** (se despliega en Insumos médicos · Aseo · Oficina) e **«Inventario de bodega»**.
- Pedir: al elegir el tipo recién se piden **nombre y correo, sin usuario** («Vas a pedir: Aseo» con Volver) y se pasa directo al formulario de ese tipo. Quien pide no necesita cuenta; bodega cuadra lo pedido con lo que el sistema dice y con lo que finalmente entrega al procesar.
- Inventario: es lo **único con usuario y contraseña**. Sin sesión abre «Ingresa con tu usuario»; al ingresar abre el inventario directamente. Con sesión, en el inicio se ven los avisos (reconteo pedido, inventario en curso) y «Cerrar sesión».

## 4.267 · Pedir insumos: cantidad al elegir y productos que no aparecían (v21.214)
- Al tocar un producto del buscador se abre **«Cantidad» (− / número / +) y «Agregar»** (Enter también agrega). Antes se agregaba de a 1 y había que subir con +.
- Productos que no aparecían (caso: sabanilla ingresada): la lista pública ahora incluye **todas las ubicaciones con productos** aunque no estén en Bodegas, la ubicación aunque venga solo como `bodegaNombre`, hasta 20.000 productos (antes 3.000) y se republica **cada 1 h** (antes 6) al abrir la bandeja.
- Si no hay coincidencias en el tipo elegido (p. ej. Aseo) se muestran las de otros tipos con «está en Insumos médicos» y se pueden agregar igual.

## 4.268 · Pedir insumos sin «Servicio / unidad» (v21.215)
- Se quitó el campo «Servicio / unidad (Ej: Box 3, Urgencia)» del formulario de pedido, por pedido del usuario. Las solicitudes nuevas van sin servicio (queda vacío); las antiguas lo siguen mostrando si lo tenían.

## 4.269 · Correo en cada gestión de solicitudes e inventarios (v21.217)
- Mismo módulo, identidad visual (correo-html.js), destinatarios de bodega y horario que los demás avisos: **lunes a viernes 8:00–17:00 sin feriados**; fuera de horario quedan en la cola y salen solos.
- Gestiones con correo: solicitud **recibida** (al asignarse el SOL), **inventario recibido**, **procesada** (entregado / parcial / no hay por producto), **cerrada** (recibido o entregada), **anulada**, **inventario aceptado** (lo usado) y **reconteo pedido**.
- Van a bodega (mismos destinatarios de siempre) y a quien pidió si su correo es de cormumel.cl o vivirsalud.cl (el script solo envía a esos dominios).
- Un solo correo por solicitud y gestión aunque haya varias sesiones abiertas: se reserva `Contadores/aviso-sol-<N°>-<gestión>` en una transacción antes de enviar. Las solicitudes anteriores a esta versión no envían «recibida».
- Los traspasos hechos al procesar una solicitud ya no mandan además un correo de «Traspaso entre bodegas» por cada lote.

## 4.270 · Búsqueda tolerante en Pedir insumos (v21.218)
- Caso: «D-DIMMER» (dos M) no aparecía al buscar «d-dimer», «dimer» o «dímero d»: la búsqueda exigía la palabra exacta dentro del nombre.
- Ahora (pedir insumos y «Asociar a producto del inventario»): sin tildes ni guiones, letras repetidas cuentan como una, y cada palabra de 4+ letras acepta 1 letra de diferencia (2 si tiene 8+), también contra el comienzo de una palabra. Números y palabras cortas siguen siendo exactos (suero 250 no encuentra suero 500).

## 4.271 · N° SOL al enviar y cantidad en el ingreso a mano (v21.219)
- El N° oficial **SOL-AAAA-NNNN sale al enviar**: el teléfono crea la solicitud y sube el contador del año en una sola transacción (`correlativo`, `correlativoN`, `correlativoAnio`; el contador guarda `ultima`). Las reglas solo lo aceptan si el contador queda en ese mismo número apuntando a esa solicitud (`getAfter` en ambos sentidos). Sin internet, o si las reglas no se han publicado, se guarda como antes y bodega asigna el N° al recibirla (también guarda `ultima`/`correlativoN`).
- Ingreso a mano: «Nombre del producto» a lo ancho y **«Cantidad» con − / número / +** (antes un recuadro suelto sin etiqueta).
- Requiere publicar `firestore.rules` (Contadores `correlativo-solicitudes-AAAA` y creación de Solicitudes_Insumos).

## 4.272 · Estándar de correlativos (v21.220)
Investigación de Murdock (SAP S/4HANA, Dynamics 365, Odoo, Directiva IVA UE 2006/112/CE art. 226, RD 1619/2012, GS1 SSCC/GDTI/GLN, ISO 8601, Crockford Base32). Decisiones del usuario: 5 dígitos; lo que ya tenía correlativo sigue en 2026 y lo nuevo usa el formato nuevo desde ya; **desde el 1-ene-2027 00:01 todo** con el formato nuevo; recepción con folio anual propio; ING/CAM/AJU con contador propio; lo mal hecho queda ANULADO con su número.
- **Formato `TIPO-AAAA-NNNNN`**: prefijo único 2–4 letras · año de emisión (hora de Chile) · 5 dígitos (BUL 6). Módulo `correlativos.js` (`SAR_Folio`): contador `Contadores/ctr-<tipo>-<AAAA>` ({ultimo}) siempre en transacción (`siguiente`, `varios`, o `leer`/`escribir` dentro de una transacción ya abierta). Sin conexión: provisional `TIPO-P-AAAAMMDD-XXXX` (sin O/I/L/U).
- **Ya con el formato nuevo:** REC (recepción, la OC queda como dato aparte; archivo RC_<orden> igual), TRA (traspasos: dentro de la misma transacción de `moverUno`, uno por operación en solicitudes), INV (registros de inventario y «usado» de los conteos de bodegas de uso, antes CONTEO-…), BAN (bandeja, antes DDMM-HHMM sin año), CIE (cierre), REP (reposición), SUG (sugerencia de compra, antes REQ al azar). El respaldo de ajuste ya no es ADJ al azar sino AJU-P-… provisional.
- **Siguen igual en 2026 y pasan a 5 dígitos el 1-ene-2027 00:01:** AE (también oxígeno), SOL, DIST, PI, PO; BUL sigue con 6. ING, CAM y AJU comparten contador en 2026 y desde 2027 tienen cada uno el suyo (`ctr-ing/cam/aju-AAAA`).
- **No se renumera nada antiguo**: los números viejos siguen buscables. Las actas ya se anulaban conservando el número (estado ANULADA); el texto ahora dice «anulada» en vez de «eliminada».
- Directorio → Nomenclaturas: el estándar arriba y los tipos nuevos (TRA, REP, CIE, BAN, SUG, provisional) con su último número emitido.
- Pendiente (no es correlativo, es catálogo): códigos de error `SAR-XXX-NNN` → `ERR-XXX-NNN` para dejar `SAR-` solo a productos; controlados y carro de paro no tienen aún registro propio.
- **Huecos aceptados (práctica de Dynamics 365 «no continuo»):** si se toma un folio y la operación después falla o se cancela (sin conexión a mitad, error de stock), ese número queda sin documento. No se reutiliza; la auditoría lo ve como salto. Solo TRA y SOL se toman dentro de la misma transacción del documento (sin huecos).
- **Revisión de Amy (10 puntos, corregidos antes de publicar):** la toma de inventario general vuelve a su id por fecha (no esperaba red antes de guardar); archivo RC_<orden>_NN por posición de la recepción; lector de precintos y actas acepta 4 o 5 dígitos; BAN solo al crear (no al editar); un TRA por operación en Transferencias; SOL usa la fecha de creación para el ancho; Nomenclaturas lee ctr-ing/cam/aju desde 2027; «Acta de entrega anulada» (se sigue reconociendo el título antiguo).

## 4.273 · Cuadro de carga en «Recepción conforme» (v21.221)
Pedido del usuario: al guardar la recepción conforme no se veía que estaba trabajando (armar PDF, enviar correo con adjuntos, guardar archivos y rehacer los documentos REC puede tardar). Ahora, después de validar, el formulario se oculta y aparece el cuadro de carga del sitio (`SAR_Progreso`) con los pasos: armar el acta, enviar el correo, guardar archivos, registrar en la orden y bitácora. Si algo falla, el cuadro se cierra, el formulario vuelve con lo escrito y se muestra el error.

## 4.274 · Códigos de error ERR-XXX-NNN (v21.222)
Los códigos del catálogo de errores pasan de `SAR-XXX-NNN` a `ERR-XXX-NNN` (38 códigos, misma categoría y número: SAR-AUT-001 → ERR-AUT-001), porque se confundían con el código SAR del producto (SAR-NNNNNN). El registro de apariciones guardado en cada equipo se lee con el código nuevo y la búsqueda del Directorio sigue encontrando el código antiguo. Nomenclaturas actualizado.

## 4.275 · Etiquetas por orden de compra y registro de impresión (v21.223)
Pedido del usuario: un apartado para ver las órdenes de compra y el estado de sus etiquetas (sin imprimir, impresa, reimpresa), reimprimir y cambiar datos de la etiqueta.
- **Bultos y etiquetas → «Etiquetas por orden de compra»**: lista de OC (con recepción que ingresó stock o con bultos) y su estado: Faltan etiquetas · Sin imprimir · Impresión parcial · Cambios por reimprimir · Impresa · Reimpresa. Búsqueda (OC, proveedor, producto, folio) y filtros. Dentro: imprimir pendientes, reimprimir seleccionadas, crear las que faltan (abre «Nuevas etiquetas» para indicar las cajas) y editar datos de una caja o del grupo (producto, lote, vence, bodega, proveedor, fecha; unidades solo con la caja cerrada). Editar no toca el stock y deja la etiqueta «Editada · reimprimir».
- **Registro** en `Contadores/bulto-<folio>`: `impresiones`, `primeraImpresion`, `ultimaImpresion`, `editadoTrasImprimir`, `nombreOrig`/`loteOrig` (para comparar con la recepción) e historial IMPRESO/REIMPRESO/EDITADO. Se relee la caja antes de escribir (otro equipo pudo abrirla o imprimirla). Toda impresión (nueva, reimpresión, al recibir, desde el escáner) se registra; si no se pudo anotar, avisa.
- Las etiquetas anteriores salen «Sin registro (anterior)». «Falta etiquetar» compara producto + lote y solo cuenta recepciones desde el 14-11-2026 (desde v21.205 existen las etiquetas por caja).
- Revisión de Amy: 8 hallazgos corregidos (versión, OC trabada por recepciones antiguas, faltante fantasma al renombrar, mezcla de lotes, escrituras con datos viejos, reimpresión desde el escáner sin registro, falla silenciosa, escape de n/de).

## 4.276 · «Impresión de etiquetas» en el menú lateral (v21.224)
Pedido del usuario: un apartado propio en la barra lateral para imprimir después las etiquetas que no se imprimieron al recibir.
- Nuevo ítem **Impresión de etiquetas** (Inventario, bajo Bultos y etiquetas; oculto para enfermería) que abre como página la vista «Etiquetas por orden de compra» (v21.223).
- **Aviso en el menú**: número de órdenes con etiquetas pendientes (faltan, sin imprimir o editadas). Se calcula al entrar (una vez cada 30 min por pestaña) y al usar la página; se reinicia al crear o imprimir etiquetas.
- «Falta etiquetar»: lo recibido sin lote (S/L) se cubre con cualquier etiqueta del mismo producto; lo recibido con lote, con etiquetas de ese lote. Órdenes recibidas antes de las etiquetas por caja: «Sin etiquetas (anterior)», en gris.

## 4.277 · Impresión de etiquetas: búsqueda por orden o por producto (v21.225)
Pedido del usuario: la sección «Impresión de etiquetas» guarda todas las etiquetas y se busca por orden de compra o por el nombre del producto o medicamento.
- Dos vistas: **Por orden de compra** y **Por producto**. La búsqueda acepta varias palabras sin tildes ni mayúsculas; por orden también encuentra la OC por los productos que trae (aunque aún no tenga etiquetas) y por lote o folio.
- Por producto: cada grupo de etiquetas (producto + lote) con su OC, cajas, unidades y estado, más lo recibido que aún no tiene etiqueta («Sin etiqueta»). Al tocarlo abre la orden y resalta ese producto.

## 4.278 · Varias guías o facturas en una recepción (v21.226)
Pedido del usuario: una misma orden puede recibirse en más de una guía; hay que poder agregar varias guías y subir varios archivos.
- **Recibir productos**: bloque «Guías de despacho» con una fila por guía (N° + foto o PDF) y «Agregar otra guía» (hasta 12). Cada archivo se guarda en la orden con su N°; al subirlo se lee lote/vencimiento y completa el N° de esa fila. La recepción guarda `guia` como «1001 / 1002» (compatible con lo anterior) y avisa si alguna guía ya se registró o se repite.
- **Recepción conforme**: «Guías o facturas del proveedor» con una fila por documento (tipo, N°, PDF), propuestas a partir de las guías registradas en las recepciones de la orden. El correo adjunta el acta y todos los documentos (máx. 8 MB c/u y 18 MB en total); cada uno se guarda en la orden. Se registra `documentos[{tipo, numero, archivo}]`; `tipoDoc` = GUIA/FACTURA o MIXTO y `numeroDoc` = números separados por coma. El documento de cada recepción (REC) usa su propia guía.

## 4.279 · Bandeja de solicitudes «sin stock» y menú duplicado (v21.227)
- **Causa**: desde v21.214 la bandeja leía Insumos con `limit(20000)`; Firestore admite máximo 10.000 por consulta y rechazaba la lectura entera. El error se callaba: la bandeja veía todo con stock 0 («No está en el inventario…», «hay 0 en otras bodegas») y el catálogo público para quien pide dejó de actualizarse. Lo mismo en el informe de cierre mensual (Historial con `limit(20000)`, desde v21.60). Verificado en producción (solo lectura): la sabanilla tiene 550 u. en Bodega Central.
- **Corrección**: `limit(10000)` en ambos; si la bandeja no puede leer el inventario ahora lo avisa. Prueba automática que impide volver a pedir más de 10.000.
- **Menú**: «Solicitud de insumos» (el formulario para pedir) solo aparece para el rol solicitante; bodega usa «Solicitudes recibidas» y la página pública solicitar.html.

## 4.280 · Salud del inventario y cuadre automático de lo adeudado (v21.228)
Análisis en producción (16-11-2026, solo lectura) tras el caso sabanilla: 145 productos con stock; «Bodega Transitoria » registrada con espacio final y 28 productos como «Bodega Transitoria»; 2 productos con stock sin bodega; 15 grupos de repetidos. Los 13 repetidos en 0 nunca tuvieron stock: cada acta entregada sin stock creó un provisional nuevo del mismo producto y la deuda (sobregiro) quedó repartida (p. ej. toalla interfoliada 6 registros, 108 u.). Sabanilla: 4 registros, 550 u. y 100 adeudadas.
Decisiones del usuario: lo adeudado existe porque había unidades no ingresadas; **al ingresar unidades se descuenta primero lo adeudado**. Sabanilla: hay 550 físicas → se regulariza sin descontar. Separar oficina en «Bodega de Oficina». Sin bodega → Bodega CAM. Unir sabanilla; KN95 (sin código) se asume el mismo producto.
- **cuadre-ingreso.js** (`SAR_CuadreIngreso.aplicar`, usa `SAR_ActasEntrega.cuadrar`): en la misma transacción de la recepción de OC y del ingreso manual, lo adeudado se descuenta (FEFO) con CUADRE_SOBREGIRO por acta. La recepción guarda `cuadres` e `idInsumo` por línea: anularla devuelve lo cuadrado a adeudado y resta del mismo registro. **No** se aplica al ingreso rápido (es inventario contado: lo adeudado ya salió); queda en Salud.
- **Salud del inventario** (menú Inventario, solo admin, aviso con número): unificar nombre de bodega con espacios (ficha y productos, RENOMBRE_BODEGA), asignar bodega (ASIGNACION_BODEGA), unir repetidos por nombre O ID de Mercado Público (suma stock, lotes y lo adeudado; reapunta actas EMITIDA, solicitudes y cajas; bloquea si hay unidades en tránsito o lotes que no cuadran; UNIFICACION_STOCK), lo adeudado con stock: Descontar (CUADRE_SOBREGIRO) o Regularizar (REGULARIZA_SOBREGIRO, el stock no cambia, queda `sobregiroRegularizado`). También lista bodega inexistente, lotes que no suman y negativos.
- **Causas corregidas**: actas buscan el producto manual por nombre normalizado entre los de la bodega antes de crear un provisional; nombre de bodega recortado al crear y al renombrar (renombrar traslada todas las variantes, campo por campo); recepción de OC y bandejas eligen el registro con más stock (sin cuarentena); recepción escribe la bodega si faltaba; destino de traspasos recortado; lecturas que fallan avisan; el autopoblado del inventario solo con respuesta del servidor; los lotes conservan `codigoLote` al cuadrar.
- Revisión de Amy: 12 hallazgos corregidos (versión, actas no EMITIDA al unir, anular recepción con cuadre, mismo registro al recibir y anular, registro que sobrevive al unir, ingreso rápido, codigoLote, renombrar por campo, bodegaNombre sin location, lotes que no cuadran, cuarentena, solicitudes con nombre de bodega con espacio).

## 4.281 · Actas: stock de otras bodegas y «Repetidos y salud» bajo Existencias (v21.229)
Caso del usuario: en Actas, con origen Bodega CAM, la sabanilla (550 en Bodega Central) salía «Sin stock en esta bodega» y se agregaba como manual · provisional (sin respaldo): el acta habría dejado deuda en CAM y no habría descontado de Central.
- Actas lee el stock de todas las bodegas (hasta 10.000) y, para lo que no está en el origen, muestra «Hay N en <bodega>» con **Usar <bodega>** (cambia el origen y vuelve a buscar en esa bodega lo ya agregado, con su stock). Al agregar sin stock algo que sí está en otra bodega, pide confirmación. La búsqueda también muestra productos de otras bodegas aunque no estén en el catálogo.
- El menú «Salud del inventario» pasa a ser un sub-ítem de **Existencias → Repetidos y salud** (solo admin) para revisar y unificar en todo el sistema.

## 4.282 · Movimientos de stock robustos (v21.230)
Verificación de B.A. (simulación de todos los flujos) y Frankie (sin conexión / reintentos) tras pedido del usuario; corregido todo por prioridad (decisión del usuario), revisado por Amy.
- **Ajustes**: aprobar lee y marca la solicitud en la misma transacción (doble clic o dos personas no lo aplican dos veces); el de la cola sin conexión es idempotente (`Historial_Movimientos/aju-<op>` o `Solicitudes_Ajuste/cola-<op>`, mismo código AJU en cada intento, Gobernanza una vez).
- **Actas**: el mismo producto en dos líneas (p. ej. dos líneas de una OC) se planifica en orden y se escribe una vez con lo acumulado, al emitir y al anular; al agregar a mano se avisa si ya está.
- **Recepción de OC**: idempotente por N° REC (reintento tras corte no reingresa; mismos N° REC en la misma ventana); el cuadre de lo adeudado es a lo más lo que ingresa; anular devuelve los mismos lotes y vuelve a adeudar solo actas aún EMITIDA; si Firestore reintenta tras confirmar, el correo igual sale.
- **Bandejas y carro**: despacho, retorno, devolución y anulación mueven también los lotes (FEFO) (`SAR_lotesAjuste`); la anulación usa el mismo registro que el despacho.
- **Transferencias**: siempre se revisa si el movimiento ya existe (reintento automático) y ante error de red se verifica si quedó hecho.
- **Solicitudes**: sin conexión no se guardan cambios de líneas con la copia local (borraba las marcas de lo movido).
- **Bodega transitoria**: «Reponer» lleva marca por día y por conteo (no repone dos veces lo mismo; un reconteo empieza de nuevo); folio REP dentro de la transacción.
- **Cierre de bodega**: lo adeudado viaja a la bodega destino (también registros en 0 con deuda).
- **Ingreso manual**: mismo lote = número y vencimiento (no pisa el vencimiento del stock existente).
- **Toma de inventario** (conteo, corrección, merma): stock con lotes, incidencia e historial en una transacción; el mismo registro (nombre + bodega; en Central también el sin bodega) para contar, corregir y mermar; conteos sin conexión quedan en el equipo y se suman al volver internet; corrección y merma piden conexión.
- **Unir repetidos**: por ID de Mercado Público solo si un nombre contiene al otro.
- Pendiente: kárdex con «cambio real» por movimiento (delta firmado), importación masiva desde Excel, escrituras pendientes al cerrar sesión por inactividad.

## 4.283 · Impresión de etiquetas: detalle de la orden más claro (v21.231)
Pedido del usuario: mejorar la distribución y la visual del detalle de una orden. Botón «← Órdenes» alineado a la izquierda; tarjeta con N° de OC, proveedor, fecha y N° REC, estado y 4 cifras (recibidas, etiquetas creadas, por imprimir, sin etiqueta); «Falta etiquetar» como lista legible (nombre corto, el completo al pasar el cursor; lote, vencimiento y unidades) con «Crear las que faltan» en su cabecera; la barra Imprimir/Reimprimir solo aparece si hay etiquetas, y si no hay, un estado vacío que dice qué hacer.

## 4.284 · Kárdex con el cambio real, carga masiva segura y cierre de sesión con pendientes (v21.231)
Los tres pendientes de 4.282, pedidos por el usuario, revisados por Amy (12 hallazgos corregidos).
- **Kárdex (Vida del producto)**: cada movimiento aporta su efecto real sobre el stock (`delta` cuando lo trae; si no, por tipo). Lo entregado sin stock no baja al entregar, baja con el cuadre; traspasos, cierres y unificaciones no cambian el total; bandejas, solicitudes, recepciones anuladas (REVERSA_CUADRE), devoluciones por edición de bandeja, toma y carga masiva entran en el cálculo; arqueos y mermas de bandeja no tocan la bodega. Lee también movimientos guardados como `item` o por id. Se guarda `delta` en ENTREGA_ACTA, CUADRE_SOBREGIRO, REGULARIZA, ANULACION_ACTA (devueltoStock), EDICION_ACTA (también si solo cambió el stock), ANULACION_RECEPCION y la carga masiva.
- **Carga masiva Excel**: cada fila en una transacción (stock + lotes + historial con el nombre del registro), suma al producto de esa bodega (también registros antiguos sin name_lowercase) sin cambiarle bodega ni lote; necesita conexión; huella del archivo + bodega marcada al empezar («a medias» / «ya se cargó» pide confirmar; una carga fallida no bloquea el reintento); aviso del tiempo estimado.
- **Cierre de sesión**: por inactividad no se cierra sin conexión ni con operaciones propias pendientes, y antes espera a que se envíe lo guardado en el equipo; «Salir» pregunta si hay pendientes (funciona para todos los roles); cada usuario aplica solo sus operaciones sin conexión (las de otro se pueden descartar). Enfermería no entra a Movimientos por la dirección.

## 4.285 · Fotos en Impresión de etiquetas (v21.232)
Pedido del usuario: agregar las fotografías. La lista «Por producto», los productos que faltan por etiquetar y cada grupo de etiquetas en el detalle de la orden muestran la foto del producto (la misma de Existencias: catálogo / Mercado Público, `SAR_Imagenes.thumb` + `rellenar`); si no hay foto queda el recuadro gris.

## 4.286 · Avisos del sitio, bodega automática en actas, ajuste con un solo motivo y cajas × unidades (v21.234)
Pedidos del usuario:
- **Avisos del sistema, no de Chrome**: en Actas de entrega (cambiar origen, agregar sin ID, vaciar borrador, emitir, acta histórica, confirmar entrega, eliminar acta), en Distribución por centros y en Seguimiento OC (anular recepción, eliminar orden) los `confirm()`/`prompt()` del navegador se reemplazan por la ventana del sitio al centro (`SAR_Progreso.confirmar`, nuevo `SAR_Progreso.pedir` para escribir un motivo). Los `alert()` que queden en el sitio se muestran con la misma ventana (`SAR_Progreso.avisar`).
- **Actas: bodega automática**: al agregar un producto que no tiene stock en el origen pero sí en otra bodega, el origen cambia solo a la bodega con más stock (lo ya agregado se vuelve a buscar ahí) y queda un aviso al costado del selector («Correcto» / «Volver a …»). Solo se pregunta si el cambio dejaría sin stock productos ya agregados. Los productos que solo existen en otra bodega ahora también tienen botón Agregar.
- **Ajustes: un solo motivo**: el motivo se elige en la misma pantalla (lista de Gobernanza) junto a la observación; ya no aparece la segunda ventana «Motivo del ajuste». Una confirmación con el resumen y el código AJU (correlativo) que se asigna. El historial guarda `codigoSeguimiento` (AJU), `motivo`, `observacion` y `delta`, así el código y el motivo salen en el kárdex e informe contable; las solicitudes de ajuste guardan motivo y observación y los traspasan al aprobar. Se quitó el correo `mailto:` a una dirección de ejemplo que se abría tras cada ajuste.
- **Cajas × unidades por caja (Editar insumo)**: cada lote tiene Cajas y U. por caja; el total en unidades se calcula solo (editable para unidades sueltas). Se guarda `porCaja` en el lote y `unidadesPorCaja` en el producto. La recepción de OC queda pendiente de definir si la orden viene en cajas o en unidades.
- **Revisión de Amy (10 hallazgos corregidos)**: el cambio automático de origen se decide con el stock realmente disponible de la otra bodega (leído antes de cambiar; sin conexión no cambia nada); si lo de allá está reservado, no cambia y pregunta; si el cambio deja con menos respaldo lo ya agregado, pregunta con tres salidas (Cambiar / Agregar sin stock / Cancelar; cerrar = no agrega); el controlado y el «ya está en el acta» se validan antes de cambiar; doble clic bloqueado. Los ajustes sin conexión guardan motivo y observación. `unidadesPorCaja` ya no se hereda a lotes y se puede borrar (queda en 0). Escape cierra solo la ventana de más arriba; `alert()` reemplazado ya no detiene la ejecución (documentado).

## 4.287 · Stock reservado al emitir un acta (v21.235)
Pedido del usuario: «si genero un acta, ese stock tiene que quedar como stock reservado y no se puede tocar» hasta que se entregue y se suba el acta firmada. Ejemplo: 1.000 sabanillas, acta de 200 → quedan 800 disponibles y 200 reservadas.
- **Al emitir** (en la misma transacción del correlativo): por cada producto con stock se saca del disponible (cantidad − sobregiro) lo del acta, por lote que vence primero. `quantity` baja (así ningún otro módulo puede usarlo: traspasos, solicitudes, bandejas, ajustes, cierres) y queda en `reservado` + `reservas.{acta}` del producto. Movimiento `RESERVA_ACTA` (delta negativo). El acta guarda `reservaStock: true` y en cada línea `reserva {qty, lotes}`. Lo que no alcance queda como hoy (se cuadra o queda como sobregiro al confirmar). Controlados: no se emite si no alcanza.
- **Al confirmar** (subir el acta firmada): se cierra la reserva (`reservado` baja, se quita `reservas.{acta}`) y solo se descuenta lo que faltó reservar; `ENTREGA_ACTA` lleva delta solo de esa parte y `reservaPrevia`. Los lotes del acta = reservados + los nuevos (la anulación posterior los devuelve todos).
- **Al eliminar un acta por confirmar**: lo reservado vuelve a sus lotes (`LIBERA_RESERVA`, delta positivo).
- **Actas antiguas por confirmar** (sin reserva): aviso en «Actas emitidas» con botón «Reservar su stock ahora» (administrador), de la más antigua a la más nueva. Mientras no se reserven, siguen descontándose del disponible solo dentro de Actas (como antes).
- Existencias muestra «+N reservado» bajo la cantidad (y ahora usa siempre `quantity`, no `cantidad`, que podía quedar desfasada). Ajustes muestra lo reservado y advierte restarlo al contar el estante.
- Protecciones: traspasos y cierre de bodega no copian `reservado`; no se puede cerrar una bodega ni eliminar un producto con stock reservado; al unificar repetidos se suman las reservas en el registro que queda. Confirmar exige encontrar la reserva en el producto.
- **Revisión de Amy (8 hallazgos corregidos)**: al confirmar, la reserva se lee del acta dentro de la transacción (una copia vieja en pantalla ya no descuenta dos veces) y se exige que acta y producto coincidan; el traspaso antiguo (form-transferencia) no copia la reserva; la Toma de inventario no borra un registro con reserva; Editar insumo no deja cambiar de bodega un producto con reserva y avisa que lo reservado no va en los lotes; eliminar una bodega cuenta también lo reservado y lo adeudado; el conteo de la bodega transitoria suma lo reservado a lo que debe estar en el estante; lo no reservado de un acta parcial sigue protegido en Actas (por línea); el cierre de bodega revisa la reserva antes de saltar productos sin stock; eliminar un acta por confirmar cuyo producto ya no existe no queda trabado.

## 4.288 · Las cajas del ingreso quedan en el lote (v21.236)
Pedido del usuario: lo que se escribe en el ingreso (cajas y unidades por caja) debe verse después en Editar insumo.
- **Ingreso manual «Por cajas»**: el lote guarda `porCaja` (unidades por caja) y el producto `unidadesPorCaja`, si N° de cajas × unidades = cantidad. Si el lote ya existía y no tenía, se completa.
- **Recepción de OC**: si se indicó la columna Cajas y la cantidad se divide exacto, el lote guarda `porCaja` = cantidad ÷ cajas (y el producto `unidadesPorCaja`).
- **Editar insumo** calcula las cajas desde el total y las unidades por caja; si el lote ya se usó en parte, muestra «39 + 40 u.» (cajas completas + sueltas). Los lotes ingresados antes no tienen el dato: se escribe una vez en Editar insumo.
- **Revisión de Amy**: en la recepción de OC la columna es «Cajas o bultos», así que las unidades por caja solo se guardan si calzan con lo que dice el nombre («CAJA 50») o si el nombre no dice nada; el `unidadesPorCaja` del producto solo se escribe si no tenía (OC e ingreso manual). El dato `porCaja` del lote ahora viaja con el lote en actas (al anular), traspasos y reposición de la bodega transitoria.

## 4.289 · Respaldo semanal del inventario en Excel por correo (v21.237)
Pedido del usuario: como otros sistemas de inventario, enviar una vez por semana un respaldo del inventario en Excel.
- **Protocolo que se sigue** (práctica común en ERP como Odoo o SAP: informe programado por correo; regla 3-2-1 de respaldos: 3 copias, 2 medios, 1 fuera del sistema): el respaldo diario comprimido (4.x, `respaldo-diario.js`) sigue siendo la copia para restaurar; el Excel semanal es la copia legible **fuera del sistema**, en el correo institucional.
- `respaldo-semanal.js`: desde el día configurado (lunes por defecto), el primer equipo del personal que abre el Visor arma el Excel y lo envía por el Apps Script de «Configurar correo» (adjunto en base64). Una sola vez por semana ISO: `Contadores/respaldo-semanal-AAAA-Sxx` se toma en una transacción (si quedó «en curso» más de 30 min se retoma). Fuera de horario hábil queda en la cola de correos.
- Hojas: Inventario (una fila por lote: código SAR, ID MP, producto, categoría, clase, bodega, estante, lote, vence, cantidad, u. por caja, total, reservado, adeudado, costo y valor), Resumen por bodega (con TOTAL), Por vencer (≤ 90 días), Actas por confirmar, Información (conteos y suma de control).
- Configuración → «Respaldo semanal en Excel»: activar, correos que lo reciben, día; «Enviar ahora» y «Descargar el Excel» (solo administración: lleva costos). Guarda en `Config_Correo/principal.respaldoSemanal` (regla existente: escribe solo administración).
- **Revisión de Amy (9 hallazgos)**: sin script de correo no intenta (antes abría un borrador en cada carga); tras un error espera 6 h y hace máximo 3 intentos automáticos; si el Excel supera lo que guarda la cola (~850 KB en base64) queda en error con aviso en vez de salir sin adjunto; «sin adjuntos» (script viejo) se marca como error con la instrucción; «Enviar ahora» respeta un envío en curso de otro equipo y no queda trabado si falla; solo acepta correos @cormumel.cl / @vivirsalud.cl (los que permite el script); avisa si el inventario llega a 10.000 registros; el conteo de productos excluye eliminados. En la cola de correos (`seguimiento-oc.js`), lo enviado ya no guarda la carga y tras 30 intentos fallidos queda «fallido».

## 4.290 · Etiquetas por niveles y etiquetar stock existente con conteo (v21.238)
Pedido del usuario: productos que ya estaban en el sistema sin etiqueta (no deben ingresarse de nuevo); etiqueta para la caja grande que diga cuántas unidades y si trae cajas más chicas, y etiqueta para cada caja interior; al contar, caja cerrada se pistolea entera, abierta se cuenta por cajas interiores o unidades; reimprimir pidiendo el motivo.
Decisiones del usuario: si el conteo da MÁS que el sistema, se suma con un ajuste AJU «Conteo físico» (saldando primero la deuda/sobregiro); si da MENOS, solo se avisa y queda en el informe de diferencias. Por ahora todo en el rollo de 100×60 (no hay rollo chico).
- **Niveles** (`bultos.js`): `crear` acepta `subPor` (unidades por caja interior). Cada caja grande guarda `hijos`, `subcajas`, `porSubcaja`; cada interior `nivel: 'interior'`, `padre`, `padreN`. Mismo correlativo BUL. Las interiores no suman al total (ya están dentro de la grande).
- **Etiqueta «tipo tienda»** (100×60): descripción en 12 pt, cantidad en 24 pt, código de barras ancho y QR chico. Grande: «1000 u. = 20 cajas interiores × 50 u.». Interior: «50 u. · dentro de la caja 1/2 (BUL-…)».
- **Contar por bultos**: grande cerrada = todo (sus interiores quedan contadas); pistolear una interior marca abierta su grande; grande abierta pregunta solo las unidades sueltas dentro; interior abierta pregunta cuánto queda. Nada se cuenta dos veces.
- **Etiquetar stock existente** (Impresión de etiquetas y Bultos): eliges producto y lote del sistema; cajas grandes × unidades (+ interiores) + sueltas = total contado (editable); compara con el lote. Más → `ejecutarAjusteDirecto` con `opts.lote` (suma a ese lote) y `opts.cuadrar` (salda sobregiro con `SAR_CuadreIngreso`), código AJU de Gobernanza; si no es superadministrador queda como solicitud de ajuste (con lote). Menos → `Contadores/conteo-etq-*` estado FALTANTE. Siempre queda el registro del conteo. Luego pregunta si imprimir.
- **Reimprimir pide el motivo** (`motivoReimp`), guardado en el historial de la etiqueta y en `ultimoMotivoReimpresion`.
- Crear etiquetas pregunta «¿Imprimir ahora?» después de crearlas (se pueden editar en Impresión de etiquetas).
- **Revisión de Amy, B.A. y Face (corregido)**: la solicitud de ajuste del conteo usa los campos del formulario de ajustes (`insumoId`, `cantidad`, `justificacion`, `previousStock`) y no se duplica (una pendiente por producto y lote); el ajuste valida dentro de la transacción que el lote siga como se contó (`esperadoLote`) y la aprobación lo vuelve a validar (`loteSistema`); lo reservado por actas se suma a lo esperado en el estante (si hay reserva y varios lotes, no deja contar); con deuda, el stock queda igual a lo contado y la deuda se salda (`saldarDeuda`, CUADRE_SOBREGIRO con delta 0); el lote se compara sumando todas sus entradas; producto sin lista de lotes conserva su stock como S/L; se puede contar un lote en 0 o un lote nuevo; se valida que las etiquetas se puedan crear antes de ajustar; se confirma antes de sumar; aviso si el lote ya tiene cajas etiquetadas; «Diferencias de conteo» lista los conteos. Pistola: el folio leído no entra como cantidad (sueltas ni «cuánto queda»); abrir o vaciar una caja interior abre su caja grande. Etiqueta: código de barras con módulo de 5 puntos (0,625 mm) y zona libre de 10 módulos; nombre largo baja a 10 pt con «…»; «Total en cajas». Formulario: se recalcula mientras se escribe, datos de proveedor/OC plegados en el conteo, texto según rol.
- **Decisión del usuario (21-11)**: se compara **lote por lote** (si el lote no está en el sistema, se ingresa como lote nuevo); si se cuenta **menos**, también se ajusta (a la baja, solo en ese lote, `opts.lote` en la resta) — antes de confirmar se pide recontar. Re-revisión de Amy: con reserva solo se puede contar el único lote con stock; una solicitud pendiente igual no se duplica ni bloquea el reintento; al aprobar una solicitud cuyo lote cambió se indica rechazarla y recontar.

## 4.291 · Buscador del Visor, ajustes por lote con foto y detalle de cada movimiento (v21.239)
Pedidos del usuario: «escriba "ajustes" y me lo muestre»; en Ajustes ver nombre completo, foto, stock y los lotes con vencimiento, y elegir a qué lote va el ajuste («si no aparece voy a estar a ciegas»); en contable y disponible poder hacer clic en cada acción y ver todo el detalle.
- **Buscar (Ctrl+K o «/»)** (`buscador-secciones.js`): botón en la barra superior; busca en las secciones del menú que el rol puede ver (con sinónimos: merma → Ajustes, OC → Seguimiento…) y ofrece «Buscar … en Existencias». No lee la base de datos. `buscador-global.js` (v21.67, apagado desde v21.73) no se tocó.
- **Ajustes** (`ajuste-ui.js` + script.js): las coincidencias son tarjetas con foto, nombre completo, bodega, ID, stock (+ reservado) y los lotes con vencimiento (amarillo ≤ 90 días, rojo vencido). Al elegir el producto se elige el lote (o «Lote nuevo», solo para sumar) y se ve «lote X: 400 → 350». El ajuste va solo a ese lote (`opts.lote` en `ejecutarAjusteDirecto`; también en la solicitud, la cola sin conexión y la aprobación). Tras ajustar se recarga el stock de la búsqueda.
- **Detalle de cada movimiento** (`saldos-contables.js` + `vida-producto.js`): en el libro contable cada línea se abre y muestra todo (tipo, fecha, producto, cantidad, efecto, lote, desde/hacia, código, responsable, motivo, observación, documentos y «todos los datos registrados»). En Disponible, tocar el nombre del insumo abre su libro contable.

**4.291-b Revisión de Amy (v21.239).** Las tarjetas y los lotes de Ajustes se limpian en cada búsqueda y después de ajustar; si los lotes no suman el stock aparece «Sin lote específico» (el sistema elige por vencimiento, como antes), y un «lote nuevo» no puede repetir el nombre de uno existente. Aprobaciones y Mis solicitudes muestran el lote. El atajo «/» ya no se bloquea por los modales ocultos y gana sobre el del menú lateral; las clases del buscador pasan a `bs-` para no chocar con `buscador-global.js`. El detalle del movimiento usa `bloque` (un `<div>`) en `SAR_Progreso.confirmar`.

## 4.292 Fotos desde el teléfono: producto + caja como estándar (v21.240)

**Pedido.** «El estándar tiene que ser que aparezca la fotografía del producto y la de la caja», con un link que se guarda en la pantalla de inicio del teléfono para ir cargando fotos, y que lleguen como pendientes todos los productos con stock sin ninguna foto o con la del producto pero no la de la caja. Además, colores distintos para los accesos directos (Visor / Pedidos / Fotos).

**Decisión.**
- Página nueva `fotos.html` («Fotos SAR»), con inicio de sesión del personal. Lista los pendientes (productos con stock sin `imagen` propia o sin `imagenCaja`, más los marcados con `fotoPedida`) con buscador y filtros; en cada uno se toma la foto del producto, de la caja u «otra» (máx. 3) con la cámara.
- Las fotos se achican en el teléfono a 480 px JPEG y se guardan en `Catalogo_Productos` (merge; la regla ya permite a `isStaff()` crear/actualizar). Mismo id que usa Editar insumo (dígitos del ID Mercado Público o el nombre normalizado). Al tener producto y caja se borra `fotoPedida`.
- En Editar insumo: botón «Pedir al teléfono» (marca `fotoPedida` y muestra el QR/link) y miniatura de la caja si existe. En Accesos, «Fotos desde el teléfono».
- `SAR_Imagenes.fotos(nombre, código)` devuelve producto, caja, otras, nombre común y fabricante para las próximas pantallas (bandeja de solicitudes). Si dos fichas del catálogo apuntan al mismo producto, la que trae solo la caja completa a la que tiene foto en vez de taparla.
- Íconos dentro de la identidad (MANUAL_DE_MARCA: el color de estado no decora): los tres usan el mismo logo; por pedido del usuario se distinguen por color, usando tonos de la paleta — Visor azul `#1A3668`, Pedidos verde `#4D7C0F` (`--brand-green-ink`) con un portapapeles, Fotos naranja `#C2410C` (`--sar-orange-strong`) con una cámara — y el símbolo va en un círculo blanco que no tapa el punto verde. Es la única excepción a «el color significa estado»: aplica solo al ícono del acceso directo. La página de fotos usa azul de marca, verde solo para «foto lista» e íconos Phosphor (sin emojis). En iPhone hay que quitar y volver a agregar el acceso directo para que tome el ícono nuevo.

**Costo.** El catálogo se descarga entero para las fotos; cada foto de caja suma ~30–60 KB por producto. Si crece mucho, pasar las fotos a Storage.

**4.292-b Revisión de Amy (v21.240).** La caja, las otras fotos, el nombre común y el fabricante van en mapas aparte dentro de `SAR_Imagenes` (solo los lee `fotos()`): la búsqueda de la foto del producto queda igual que antes y ninguna ficha con solo caja tapa a otra con foto ni cuenta como «con foto». La lista del teléfono mira todas las fichas del mismo código o nombre (la foto de Mercado Público confirmada cuenta como foto del producto), guarda en la ficha que ya tiene fotos y no repite productos. Caja y otras fotos se achican a 360 px (producto 480 px), JPEG 0,72. Manifiestos con `purpose: any` (Android no recorta el símbolo). El buscador del teléfono ya no se vuelve a dibujar al escribir. «Pedir al teléfono» oculto para enfermería. Si el catálogo crece mucho con fotos, el paso siguiente es guardarlas fuera de la ficha (Storage o colección propia con su regla).

## 4.293 Sección «Fotos de productos» solo para el superadministrador, y corrección del modelo de fotos (v21.241)

**Pedido.** Ver en un solo lugar los enlaces del Visor, de Pedir insumos y de Fotos; una sección del menú lateral que cargue todo el catálogo priorizando lo que no tiene foto; poder cambiar cualquier foto desde el teléfono con seguimiento; y que esto lo haga solo el superadministrador.

**Decisión.**
- Menú lateral → «Fotos de productos» (`view-fotos`, clase `solo-superadmin`; el router la bloquea para cualquier otro rol). Tiene: los tres accesos directos con QR y copiar; el catálogo completo ordenado (sin ninguna foto → le falta una → completos) con filtros, búsqueda, «Pedir al teléfono / Quitar pedido» y cambiar la foto desde el computador; y «Seguimiento de cambios» (quién subió o cambió qué foto, cuándo y desde dónde).
- `fotos.html` entra solo con superadministrador y tiene «Pendientes» y «Todo el catálogo» (para cambiar cualquier foto).
- Seguimiento en la misma ficha: `fotosHist` (últimos 30: tipo, nueva/cambio, quién, cuándo, teléfono/computador), sin guardar la foto anterior para no pesar. Sin colección nueva.
- «Pedir al teléfono» en Editar insumo y en Accesos: solo superadministrador.
- Las reglas de Firestore no se cambian: `fotosExtra` e `imagen` también los escriben la ficha del producto y la búsqueda automática (personal), así que la restricción es de pantalla. Si se quiere que la base lo impida, hay que separar esos flujos primero.

**Corrección del modelo.** La v21.203 ya definía `imagen` = caja / envase (la foto que se ve en todo el sitio, o la automática en `imagenMP` / `imagenWeb`) y `fotosExtra` = [{tipo:'producto'|…, img, por, en}] = cómo es el producto. La v21.240 lo guardó al revés (`imagen` = producto, `imagenCaja` = caja, `fotosExtra` como textos). Desde v21.241 se usa el modelo de la casa: las fichas escritas por v21.240 (`fotosPor` sin `fotosV: 2`) se leen bien y se corrigen solas al guardar la siguiente foto. La foto automática de Convenio Marco o internet (no descartada) cuenta como caja; `fotoProdDescartada` cuenta como «producto resuelto», igual que en el catálogo.

## 4.294 La pistola no lee el código de barras de las etiquetas: hoja de prueba (v21.242)

**Problema.** El usuario informa que la pistola no lee el código de barras de las etiquetas de bulto.

**Revisión.** El código está bien armado: Code 128 juego C de 10 dígitos (2026000123), decodificado y con dígito de control correcto; módulo de 5 puntos a 203 dpi y zona libre de 10 módulos. Las causas probables son de impresión o de la pistola:
- la hoja se imprime escalada (PDF con «ajustar a la página» o un tamaño de papel distinto a 100 × 60 en el controlador de la Zebra): las barras quedan de anchos que no calzan con los puntos de la impresora y la pistola no las reconoce;
- la pistola tiene Code 128 desactivado o una ventana de lectura angosta (el código mide 56 mm + zonas libres);
- el primer borde del código no caía justo en un punto de la impresora.

**Decisión.**
- El código de la etiqueta parte alineado a la grilla de puntos de la impresora (cada borde de barra cae en un punto exacto).
- Etiquetas → «Probar la pistola»: descarga una hoja de prueba (100 × 60) con seis variantes —Code 128 a 5, 4 y 3 puntos, Code 39, Code 128 con letras e Interleaved 2 de 5—, cada una con un número distinto, y una línea que debe medir 50 mm para comprobar que no se imprimió escalado. Al pistolear cada una, la pantalla marca cuál leyó y qué texto escribió (sirve también para detectar el idioma del teclado de la pistola).
- La pistola puede terminar con Enter, Tab o nada: el escaneo de bultos acepta los tres (sin nada, toma el folio completo cuando deja de escribir) y la prueba avisa cuál usa.
- Con el resultado se fija el formato definitivo de la etiqueta (y, si hace falta, se activa la simbología en la pistola con los códigos de su manual).

## 4.295 Pistolear la caja al despachar una solicitud (v21.243)

**Pedido.** En la bandeja de solicitudes de insumos, pinchar el producto pedido, pistolear la etiqueta de la caja que se va a sacar y que se descuente del lote de esa caja; si la caja trae cajas pequeñas, preguntar cuántas cajas pequeñas o cuántas unidades, para que el stock (y la caja) quede cuadrado.

**Decisión.**
- En cada producto de la solicitud: «Pistolear caja». Se lee el folio BUL (Enter, Tab o sin sufijo). Se valida que la caja sea de ese producto, que no esté vacía y que su lote tenga stock en el sistema (si no, se avisa; no se adivina otro lote).
- Se pregunta qué sale de esa caja: **la caja completa** o **unidades sueltas**. De una caja grande con cajas pequeñas sale la grande completa (cerrada) o se pistolea **cada caja pequeña** que sale (revisión de B.A.: así el sistema sabe cuáles salieron). No deja sacar más de lo que tiene la caja ni del lote, y una misma caja no puede quedar elegida en dos productos ni en dos solicitudes sin procesar.
- Lo pistoleado manda en «Sacar»: ese lote queda con lo de las cajas (y los demás en 0, editable). Se pueden pistolear varias cajas; cada una se puede quitar.
- Al **Procesar**, las cajas se actualizan **dentro de la misma transacción** que mueve el stock del lote (Regla 7, `SAR_Bultos.leerCajasTx` en `salidaUno`/`moverUno`): o se hace todo o nada, y un reintento no descuenta dos veces. Cada caja baja su contenido con historial «SALIDA» y la referencia de la solicitud; caja pequeña → baja también su caja grande; caja grande completa → sus cajas pequeñas quedan vacías. En una **reposición** a una bodega de uso, la caja que sale completa no se vacía: queda «En tránsito» al despachar y pasa a la bodega de uso al marcar recibido («TRASLADO»); una caja pequeña que viaja sola deja de colgar de su caja grande. Una caja grande y una de sus cajas pequeñas no pueden salir juntas (sería la misma mercadería dos veces). Nunca baja más de lo que la caja tiene (si el sistema decía menos, queda anotado).
- «Cambiar» vuelve a mostrar las cajas pistoleadas; si se escribe en «Sacar» menos de lo pistoleado, avisa en vez de guardar.
- También se puede leer el QR (o el código de barras) de la etiqueta con la cámara del teléfono: «Cámara (QR)» abre la cámara en una ventana y toma la primera etiqueta BUL que lea.
- Las cajas quedan guardadas en la línea (`seleccion[].bultos: [{folio, qty, sub}]`) para la trazabilidad.

## 4.296 Equipo logístico «La Teoría del Big Bang»

**Pedido.** Un segundo equipo de agentes, inspirado en The Big Bang Theory, dedicado solo a logística e inventario, con cada cargo basado en referencias europeas.

**Decisión.** Ocho agentes de solo lectura en `.claude/agents/` (Leonard coordina, Fowler revisa al final): Leonard (jefe de bodega, BPD UE), Sheldon (normas y trazabilidad: GS1, UDI, 2016/161), Howard (pistolas, Zebra, simbologías ISO/IEC 15417/15416), Raj (planificación y reposición), Penny (operaria en terreno, ergonomía), Bernadette (farmacia: FEFO, frío, controlados), Stuart (catálogo y unidades: EMDN, EDQM, eCl@ss), Fowler (auditoría: ISO 19011, conteo cíclico, IRA). Investigación de Murdock con fuentes; norma chilena (ISP, Minsal) en paralelo cuando aplique. Detalle en `docs/EQUIPO_AGENTES.md`.

## 4.297 Sin internet sin botones: copia local que se mantiene sola y cola automática (v21.244)

**Pedido.** El sistema tiene que funcionar sin internet sin tener que apretar «Descargar para usar sin internet»: al entrar al Visor debe ir descargando siempre una copia y, sin conexión, guardar lo hecho a la espera de internet para enviarlo.

**Decisión.**
- Se quita el botón de Solicitudes. En su lugar, una línea de estado: «Copia para trabajar sin internet: se actualiza sola · última hh:mm · N cambios esperando internet».
- `sync-local.js` (ya descargaba al abrir, al volver internet y cada 30 min) ahora además **escucha en vivo** Insumos, Bodegas, Solicitudes y todas las etiquetas de cajas: cada cambio baja apenas ocurre y queda en la copia del equipo (se paga solo lo que cambia). La descarga completa también trae las solicitudes de ajuste y **todas** las cajas (para pistolear sin internet). Al volver a la pestaña o al teléfono se sincroniza si pasaron 10 min. La insignia de arriba dice «En vivo · hh:mm» o «Sin conexión · datos de las hh:mm».
- **Procesar** y **Marcar recibido** de una solicitud sin internet ya no se rechazan: quedan en la cola del teléfono («En cola: se hará solo al volver internet») y se aplican solos al volver la conexión, con su transacción y sus marcas (no se duplican). La cola se intenta cada minuto, al volver internet y al volver a la pantalla.
- **Confirmar un producto** (con o sin cajas pistoleadas) sin internet también queda en la cola (`solicitud-linea`) y se guarda con su transacción al volver; en pantalla se ve «en cola». Las cajas se leen de la copia local (están escuchadas en vivo).
- Revisión de Frankie: una operación sale de la cola **solo si se hizo** (sin red / solicitud ocupada → sigue pendiente; lotes con error → «para revisar»); los oyentes se cortan y rearman al cambiar de usuario y salen de la lista si caen; para ahorrar lecturas, lo que se escucha en vivo no se vuelve a bajar entero cada 30 min, solo se escuchan las solicitudes abiertas, los usuarios básicos no escuchan en vivo y el evento «volvió internet» sube la cola al tiro pero respeta 10 min para la descarga completa; la hora «en vivo» solo cuenta datos que llegaron del servidor.
- Límites conocidos: en iPhone no hay sincronización en segundo plano (la cola avanza con el Visor abierto y con el mismo usuario) y Safari sin instalar la app puede borrar los datos tras ~7 días sin uso: conviene instalar el Visor en la pantalla de inicio. Todavía **no** funcionan sin internet: actas de entrega, recepción de OC, ingreso de existencias y crear etiquetas nuevas (próximo paso: cola con folio provisional, como los ajustes).

## 4.298 Ingreso de existencias sin internet (v21.245)

**Pedido.** Que todo funcione sin internet; plan de Hannibal (4.297 → paso 1: ingresos, después recepción de OC, etiquetas de cajas y actas).

**Decisión.**
- **Ingreso de existencias** (formulario normal) e **Ingreso rápido de inventario**: sin conexión quedan en la cola del teléfono con folio provisional (`ING-P-…` / `INV-P-…`) y se aplican solos al volver internet, con su transacción y el folio definitivo (que guarda el provisional entre paréntesis).
- **Sin duplicar al reintentar:** el movimiento del historial se escribe con id fijo por operación (`ing-<op>` en el ingreso normal; `ing-<op>-<producto>-<lote>` en el rápido) y se lee primero dentro de la transacción; si ya existe, no se vuelve a sumar (con internet protege el reintento interno de Firestore; reenviar el formulario a mano sigue siendo otro ingreso). El código ING y el folio INV/REC definitivos se toman una sola vez por operación. Un producto nuevo se busca en Firestore antes de crearlo y, si no existe, usa un id fijo por nombre y bodega (dos ingresos en cola del mismo producto nuevo no crean dos fichas).
- El núcleo del ingreso de proveedor quedó en `aplicarIngresoProveedor(p, opId)` (script.js), separado del formulario. El documento de respaldo (archivo) no viaja en la cola: se adjunta después; queda su nombre.

## 4.299 Recepción de OC sin internet (v21.245)

- Sin conexión, «Guardar recepción» deja una operación por memo en la cola (`recepcion-oc`) con folio provisional `REC-P-…`; al volver internet toma el folio REC definitivo **una sola vez** (queda guardado en la operación con `SAR_Cola.actualizar`) y aplica la misma transacción de siempre (`recepcionConStock`), que ya no repite una recepción si la orden tiene ese REC. El correo sale al aplicarse. Las guías escaneadas (archivos) no viajan en la cola: se adjuntan después desde la orden. Conflictos («la orden cambió», «solo quedan N») quedan «para revisar».
- El ingreso rápido usa el mismo mecanismo para su folio INV definitivo.

## 4.300 Etiquetas de cajas sin internet (v21.245)

- El folio BUL va impreso y lo lee la pistola (10 dígitos), así que no puede ser provisional. Con internet, cada equipo **reserva un tramo de 60 folios** del mismo contador (`correlativo-bultos-AAAA`) y lo renueva al bajar de 20 (al sincronizar y al crear etiquetas); queda el registro `Contadores/reserva-bul-<equipo>-<año>-<desde>`. Sin internet, `crear()` usa folios seguidos de su tramo y guarda las cajas con `setDoc` (id = folio): la copia local de Firestore las sube sola. Si no alcanzan, avisa cuántas puede crear. Los folios reservados que no se usen quedan como hueco justificado (nunca se reutilizan).

## 4.301 Actas de entrega sin internet (v21.245)

- Sin conexión, «Emitir» deja el acta en la cola (`acta-emitir`) con folio provisional `AE-P-…` y genera un **PDF provisional** para firmar (el número dice «PROVISIONAL»). Al volver internet se emite con su AE definitivo y reserva el stock en la misma transacción de siempre; lo que no alcance queda como sobregiro, igual que con internet (la entrega ya ocurrió). El acta definitiva guarda `folioProvisional` y `hechaSinConexion`.
- Sin duplicar: marca `Contadores/cola-ae-<operación>` → {numero} escrita en la misma transacción y leída al inicio; un reintento no emite dos actas.
- Las actas de una orden de compra siguen necesitando internet (validan lo recibido de la OC); el borrador queda guardado. Confirmar con el acta firmada (subir archivo) y anular también necesitan internet.

## 4.302 Rediseño de la toma de inventario y del ingreso de existencias — decisiones (nov. 2026)

**Equipos.** Hannibal (plan técnico), Leonard (proceso de bodega, BPD UE), Fowler (reglas de auditoría), Stuart (campos y categorías), Face/Penny (pantallas).

**Hallazgo principal.** La toma actual SUMA lo contado al stock (`syncToFirestore`, `finalQty = q0 + addedQty`): contar 1.100 de un lote con 1.000 deja 2.100. Contradice 4.2 («el cierre fija la cantidad contada»). Además «Ingreso de Existencias» del menú abre la toma, y el formulario de ingreso es «Ingresos».

**Decisiones del usuario.**
1. **Lote no contado:** se elige el tipo de toma. **Completa:** lo no contado cuenta como 0 y genera faltante. **Parcial:** queda igual, marcado «sin contar».
2. **Aprobación:** los faltantes los aprueba el superadministrador; los sobrantes pequeños entran con el cierre. Diferencia > 5 % o > 10 u. → se pide recontar; en controlados, cualquier diferencia se recuenta.
3. **No es a ciegas:** quien cuenta ve lo que dice el sistema y, a medida que pistolea, se va descontando: la pantalla muestra en vivo si faltan o sobran unidades por lote.
4. **Sin lote ni vencimiento:** entra igual al stock como S/L. Pero al **despachar** (acta de entrega, movimiento entre bodegas, procesar una solicitud de medicamentos, insumos médicos o aseo) el sistema **exige ingresar el lote** de lo S/L para poder cerrar/procesar. Y en las **actas de entrega**, cuando lo entregado tiene lote, el lote va en la descripción del acta.

**Lo que decide el equipo (recomendaciones aceptadas por defecto).** Diferencia contra lo que había **al contar** (lo que salió entre el conteo y el cierre no se pierde); una transacción por producto con marca fija `toma-<INV>-<insumo>` (no se aplica dos veces); «Ingreso de Existencias» de la toma pasa a llamarse «Toma de inventario»; cualquier rol de bodega puede cerrar, las faltas esperan al superadministrador; tipos y categorías en una sola constante (COCINA no puede volver a guardarse como médico); el autocompletado reconoce primero por ID Mercado Público.

**Orden.** PR1 `toma-conciliacion.js` (función pura `conciliar`) → PR2 pantalla de toma por lote (borrador, en vivo) → PR3 «Cerrar toma» (Tomas_Inventario, AJU, cola) → PR4 ficha de ingreso con foto y embalaje → PR5 lote obligatorio al despachar lo S/L y lote en el acta → PR6 migración de categorías (la ejecuta el usuario).

**4.302-b Implementado en v21.246 (PR1+PR2+PR3 juntos).** `toma-conciliacion.js` (`SAR_Toma`: conciliar, aplicar, avance, quitarReservado, requiereReconteo; pruebas en tests/unidad.js) y `toma-pantalla.js` (`SAR_TomaUI`) reemplazan la toma anterior, que queda oculta (`#toma-legado`, sus IDs siguen para script.js). Menú: «Toma de inventario». Abrir toma (bodega + completa/parcial, folio INV o INV-P sin internet) → contar con pistola (etiqueta BUL cerrada suma su contenido al lote; abierta pide contar), cámara (QR) o búsqueda con foto; por lote se ve sistema / contado / «quedan N» / «sobran N» en vivo, y lo reservado en actas se descuenta de lo contado por vencimiento → Revisar y cerrar: diferencias por lote contra lo que había al empezar a contar ese producto; > 5 % o > 10 u. (o controlado) pide «Volví a contar»; sobrantes y lotes nuevos entran con `ejecutarAjusteDirecto` (AJU, idMov `toma-<id>-<insumo>-<n>`); faltantes: superadministrador → se aplican; otro rol → `Solicitudes_Ajuste/<mismo id>` pendientes con el lote. Sin internet el cierre queda en la cola (`toma-cierre`). Registro de la toma en `Contadores/toma-<id>`. El conteo vive en el equipo (`sar-toma-v2`) hasta cerrar o descartar; no toca el stock.

**4.302-c Correcciones de la revisión (Fowler + B.A., v21.246).**
- **Foto del sistema al contar**, no al abrir: al primer conteo de un producto se relee del servidor; en la completa, al revisar y al cerrar se recarga la bodega (incluye lo que llegó después) y lo no contado se arma al vuelo.
- **Cada lote debe seguir con lo que tenía al contar** (`esperadoLote`). Si otro cierre, otra toma de la misma bodega o un movimiento lo cambió, ese ajuste se rechaza (no descuenta dos veces), el producto se relee y se pide recontarlo. Al abrir, se avisa si ya hay una toma abierta en esa bodega (`Contadores/toma-<id>` con estado abierta/cerrada/anulada).
- **Lote exacto:** el ajuste usa el nombre del lote tal como está en el sistema (minúsculas, N/A, espacios) y su mes de vencimiento (`opts.mesLote` en `ejecutarAjusteDirecto`). Así, el mismo lote con dos vencimientos o un lote nuevo con otro vencimiento no se mezclan. Un lote contado con el mes mal leído se concilia con el del sistema si ese lote no se contó con su mes.
- **idMov por lote:** `toma-<id>-<insumo>-<LOTE|AAAA-MM>`. Los reintentos no repiten aunque cambie el orden de las líneas, y no se gasta otro correlativo AJU si el ajuste ya estaba.
- **Deuda (sobregiro):** se salda solo si se contaron **todos** los lotes del producto (o en la toma completa), sin importar el signo. Sin sobrante, una línea de 0 solo salda la deuda (`saldarDeudaConteoTotal`). En una parcial incompleta, la deuda no cambia.
- **Reservado en actas:**
  - En la parcial, solo se descuenta de lo contado si se contaron todos los lotes del producto; si no, se pide contarlos (se acepta 0).
  - Lo reservado que no apareció se muestra, exige «Revisado» y queda en el registro (`avisos`); no se descuenta aquí.
- **Roles:**
  - El ajuste escribe en `Auditoria` (solo administradores), así que para un rol que no es administrador también los sobrantes quedan como solicitudes.
  - Las solicitudes de la toma llevan lote crudo, mes, `loteSistema` (se valida al aprobar), código AJU y `snapEn`.
- **Registro de la toma:** incluye contados, sinDiferencia, IRA (%), quién recontó y cuándo, abiertaPor/En y errores. Una toma descartada queda «anulada», sin dejar un hueco de folio. Si falla el registro, se avisa sin bloquear.
- **Cola sin internet:** un error que no es de conexión no se reintenta para siempre: se avisa y esos lotes se cuentan en otra toma.
- **Segunda revisión de Fowler:**
  - Si un lote se rechaza porque cambió, se borra el conteo de ese producto y se vuelve a contar; así no aparece una sobra falsa.
  - En la parcial, la deuda solo se salda si el producto tiene al menos un conteo (puede ser 0).
  - idMov con `encodeURIComponent(clave)`: «A/1» y «A.1» no chocan.
  - En la toma, el lote se compara con el mismo criterio que la conciliación: S/L = N/A = vacío.
  - La línea que solo salda deuda usa el folio INV como documento, no gasta AJU y dice «Cuadre de deuda».
  - El IRA no cuenta los lotes en 0 que nadie contó.
- **Segunda revisión de B.A.:**
  - Con `mesLote`, el lote se compara normalizado: «l7» y «L7» del mismo mes son el mismo lote, y un lote guardado como número también coincide.
  - La deuda que se salda debe ser la que había al contar (`esperadoDeuda`; con otra acta entremedio, se rechaza). Solo la salda una línea por producto, y no se salda si el producto cambió.
  - Lo que está en cuarentena no entra a la toma.
  - `mes()` acepta Timestamp o Date.
- **Pendiente (decisión del usuario):** un acta «por confirmar» cuyo material ya salió físicamente se ve como faltante, porque lo reservado se da por presente en la bodega.
- **Pendiente:** dos pestañas del mismo equipo comparten el borrador. Hoy gana la última que guarda.
- **Pendiente (reglas, las publica el usuario):** cualquier rol puede editar una `Solicitudes_Ajuste` pendiente (cantidad, loteSistema). Conviene limitar `update` a superadmin o a quien la creó, y solo mientras esté pendiente.

### 4.303 Toma: acta ya entregada · regla de solicitudes de ajuste (v21.247)
1. **Lo reservado en actas por confirmar** (decisión del usuario). Al cerrar, si lo contado de un producto no cubre lo reservado, se pregunta «¿Esas actas ya se entregaron?» y se nombran los folios.
   - **Sí, ya se entregaron:** lo reservado ya no está en la bodega y no se descuenta del conteo. Cuando se confirme el acta, se descontará de lo reservado.
   - **No, siguen aquí:** se descuenta y lo que no aparece es faltante.
   - Sin respuesta no se puede cerrar. La respuesta y quién la dio quedan en `avisos` del registro de la toma.
   - Reemplaza el «Revisado» de 4.302-c.
2. **`Solicitudes_Ajuste`** (decisión del usuario).
   - **Crear:** solo con `requester` igual a quien la crea, y con estado pendiente.
   - **Editar:** quien la creó mientras siga pendiente, o el superadministrador (aprobar o rechazar).
   - **Borrar:** solo el superadministrador.
   - Las solicitudes de insumos antiguas (tipo `SOLICITUD_INSUMOS`) guardadas en esa colección siguen con la regla anterior.
   - El cierre de una toma desde la cola usa como `requester` a quien está conectado y guarda `contadoPor`.
   - **Las reglas las publica el usuario.**


### 4.304 Correcciones de Howard (v21.248)
1. **Toma: caja grande e interiores no se cuentan dos veces.**
   - Si se pistolea una interior cuya caja grande ya se contó cerrada, no suma.
   - Si se pistolea una caja grande después de haber pistoleado alguna de sus interiores, tampoco suma: se sigue por interiores y se cuentan aparte solo las unidades sueltas.
   - Si la caja grande está abierta, el aviso pide pistolear cada interior.
2. **Precinto PI: el código de barras ya no pierde el último dígito.** Con un número impar de dígitos (por ejemplo PI-2027-00123) se codifica en Code 128 C y el último dígito pasa al juego B (código 100). Verificado decodificando el código y su dígito de control.

### 4.305 Levantamiento con teléfono: tags «CONTADO» y captura por caja (v21.249, PR1)
1. **Qué es.** Un **levantamiento** (apertura de saldos), no una toma ni un ingreso. **El teléfono nunca toca el stock**: solo registra el conteo de cada caja. El cierre que mueve stock (folio LEV) es el PR3.
2. **Tag «CONTADO» preimpreso** (Inventario → Tags de conteo, admin y superadmin).
   - Su número es un **folio BUL reservado** con la misma lógica que las etiquetas de caja (`SAR_Bultos.reservarFolios`, extraída de `crear`: transacción sobre `correlativo-bultos-AAAA`; sin internet, tramo del equipo con `navigator.locks`). Será el folio de la etiqueta definitiva de la caja grande.
   - Al reservarlo se crea `Contadores/bulto-<folio>` con `tipo: 'tag-conteo'` y `estado: 'TAG'`. El tipo no es `bulto` para que no aparezca en Bultos ni en Impresión de etiquetas: no tiene contenido.
   - PDF 100×60 (Zebra ZD230), un tag por página: 0–11 mm logo, franja invertida «CONTADO» y «N° 000845»; 12–40 mm líneas para escribir a mano; 42–57 mm Code 128 C (misma geometría que la BUL), QR de 16,5 mm (`qrcode(0,'M')`, 33 módulos × 4 puntos) con `https://sarinventario.web.app/solicitar.html#t=<10 dígitos>` (también acepta el `#tag=<folio>` antiguo) y el folio legible.
   - La tabla une `Contadores` (tags) con `Conteos_Cajas`: número, impresión, estado (sin usar / contado / reconteo pedido / incorporado / etiquetado / rechazado), bodega, producto, lote y vencimiento, total, estructura («9×50 + 1 abierta (30)»), quién contó y cuándo. Filtros por bodega y estado, búsqueda por número.
3. **Rol `contador`** («Contador (levantamiento de inventario)» en Usuarios).
   - Reglas: `isContador()` aparte; **`hasRole()` excluye al contador** (hasRole da escritura en Historial, Bandejas, Metadata, etc.). Solo lee `Insumos` y `Bodegas` y crea o corrige sus `Conteos_Cajas`.
   - En `index.html` un contador va directo a `solicitar.html` (`enforceRBACLogic`).
4. **Teléfono** (`levantamiento-movil.js`, en `solicitar.html` junto con `toma-conciliacion.js`): P0 inicio del turno (bodega recordada, «Preparar sin internet», ESCANEAR TAG o escribir el número, «Contadas hoy») → P1 producto (atajo «MISMO PRODUCTO Y LOTE», buscador con foto, los de la bodega primero, «No está: producto nuevo» con nombre y tipo) → P2 lote (lotes del sistema; en controlados sin cantidad; «+ Otro lote» con botones de mes y de año, aviso «VENCIDO: sepáralo», «No trae lote / vencimiento» = S/L) → P3 árbol de preguntas con teclado propio 3×4 → P4 fórmula y total en UNIDADES → P5 qué escribir en el tag. Franja de avance por lote con `SAR_Toma.conciliar` (no en controlados). Tag ya usado: corregir solo el autor mientras esté REGISTRADO o RECONTEO.
5. **`Conteos_Cajas/<folio>`**: `folio, bodega, bodegaId, insumoId, nombre, nombreNorm, nuevo, tipo, controlado, lote, vence (AAAA-MM o N/A), sinLote, estructura {estado, interiores:[{q, abierta}], sueltas}, total, contadoPor, contadoNombre, en, servidorEn, editadoEn, estado, app, baseSistema, baseSistemaEn, deudaSistema, huella`.
   - Se agregó `bodegaId` (Regla 2: el ID de la bodega es inmutable; el nombre no).
   - **Revisión B.A./Fowler:** `baseSistema` = lo que marcaba el sistema para ese lote (misma clave lote|mes de la toma) o null si el lote no existía; `baseSistemaEn` = cuándo el teléfono leyó esos datos de Insumos (con internet: al abrir; sin internet: la última copia); `deudaSistema` = `sobregiro` del producto en esa bodega. También en controlados. `huella` = djb2 de `insumoId|lote|vence|total|JSON(estructura)`. `nombreNorm` se guarda en todas las cajas (en los productos nuevos sirve para agrupar).
   - **Regla:** crear con rol contador/operador/admin, a nombre propio, estado REGISTRADO, `keys().hasOnly`, números enteros 0–1.000.000. El autor corrige si está REGISTRADO o RECONTEO y la deja REGISTRADO, sin tocar `contadoPor`, `folio`, `aceptadoPor`, `aceptadoEn`, `lev`, `hijos`. Admin/superadmin: solo `estado` y campos de aceptación/rechazo, con transiciones REGISTRADO↔RECONTEO, REGISTRADO→ACEPTADO/RECHAZADO, RECONTEO→RECHAZADO, ACEPTADO→ETIQUETADO; una caja ACEPTADA solo pasa a ETIQUETADO. Borrar: superadmin. Las cajas interiores no se validan una por una en la regla (no hay bucles): solo que sean una lista de hasta 500; el teléfono las valida.
   - **Nota:** el pedido decía «el autor edita solo si está REGISTRADO», pero el punto 4 pide que una caja en RECONTEO se corrija y vuelva a REGISTRADO; por eso el autor también puede editar desde RECONTEO.
6. **Sin internet.** Borrador y lista de cajas en `localStorage` (try/catch). Crear = `setDoc` con id fijo; corregir = `updateDoc` solo con lo que cambia (no pisa el estado de bodega). «4 s y luego a la cola». Al reintentar una creación, si la caja ya existe en el servidor y es mía, se da por enviada sin reescribirla. Un rechazo de permisos queda «para revisar» y no se reintenta. Las cajas propias en RECONTEO aparecen en el resumen como «Bodega pidió recontar».
7. **Cámara.** `html5-qrcode@2.3.8` (misma versión que `index.html`) se carga a pedido desde unpkg y se agregó al precache del service worker. **Pendiente:** servir una copia local en el repo (la red de instalación estaba apagada y no había copia en el equipo).
8. **Pendientes:** probar las reglas en el emulador (no estaba disponible); un tag escaneado en la toma (BUL con estado TAG) todavía no se distingue de una caja; bandeja en el PC → BUL definitivas (PR2); cierre LEV (PR3); bodegas satélite (PR4).
9. **Correcciones de la revisión (Decker, Howard, Penny) — mismo PR.**
   - **Reglas (Decker):**
     - Crear exige que `Contadores/bulto-<folio>` sea `tipo 'tag-conteo'` y `estado 'TAG'` (con `get()`), y `servidorEn == request.time`. El autor no toca `en` ni `servidorEn`.
     - Textos ≤ 120 (`nota` y `motivoRechazo` ≤ 300), `nuevo` y `sinLote` booleanos, `estructura.interiores` ≤ 200.
     - Al pasar a ACEPTADO: `aceptadoTotal`, `aceptadoLote` y `aceptadoVence` iguales a los de la caja, y `aceptadoInsumoId` igual al `insumoId` final.
     - `aceptadoPor`, `rechazadoPor` y `reconteoPedidoPor` deben ser quien escribe. Sin cambio de estado solo en REGISTRADO/RECONTEO; ETIQUETADO y RECHAZADO quedan fijos, salvo agregar `lev` si no lo tenían.
     - `isContador()` y `rolConteo()` comparan con `lower().trim()`.
     - El contador puede leer (`get`) `Contadores/bulto-BUL-…` y listar los de `tipo == 'tag-conteo'`, para validar el tag y guardar la lista sin internet.
     - **Queda abierto:** el contador puede leer `Insumos` completo (también cantidades de controlados); la pantalla no las muestra, pero la regla no lo impide.
   - **Controlados:** no se guardan `baseSistema` ni `deudaSistema`. Producto nuevo de tipo medicamento: «¿Es controlado?» Sí (`controlado: 'controlado'`, bodega define si es estupefaciente o psicotrópico) / No / No sé (`'revisar'`).
   - **Tags (Howard):**
     - `SAR_Bultos.esTag(b)`: en Escanear bulto, Contar por bultos, la toma y el despacho de solicitudes, un tag avisa «N° … es un tag CONTADO: todavía no es una caja» y no hace nada; `leerCajasTx` lo salta; `sacar` lo rechaza.
     - QR corto `solicitar.html#t=<10 dígitos>` con corrección M (33 módulos = 16,5 mm); se acepta `#tag=`. «Fecha» en x = 56. `reservarTramo` anota el tramo dentro de `navigator.locks`. El aviso sin internet habla de «folios».
     - En el teléfono: se rechaza `#bulto=`; al abrir un tag se lee `Contadores/bulto-<folio>` (si es una caja, «Esta es la etiqueta de una caja, no un tag»); sin internet se usa la lista guardada en «Preparar sin internet». Con el N° corto, si no existe en el año en curso se prueba el año anterior.
   - **Terreno (Penny):** P5 con la caja pendiente dice «NO escribas todavía: pega el tag sin anotar · pendiente de confirmar» y avisa al confirmarse; cuando está confirmada pide anotar Insumo, Lote, Vence, Total, estructura, iniciales y fecha. Unidad dentro del número grande (fondo ámbar en las preguntas de cajas). «Sin lote» (S/L con mes y año) y «Sin lote ni vencimiento». Resumen de las últimas 12 horas, solo del usuario conectado, con unidades por producto y lote; las cajas «para revisar» muestran el motivo y «Separa la caja y avisa a bodega». SIGUIENTE CAJA abre la cámara. «Mismo producto, otro lote». Años con el anterior primero. Franja con «u.». La tarjeta «Deja esta página…» se oculta durante el levantamiento. Al cerrar sesión se borra `lev-insumos-v1` (no la caché de IndexedDB).
   - **Pendiente:** `integrity` (SRI) para `html5-qrcode@2.3.8`: no se pudo obtener el hash exacto sin red; agregarlo junto con `crossOrigin` (o servir la copia local). Un tag reservado sin internet todavía no existe en el servidor: si el teléfono guarda una caja antes de que el PC suba ese tag, la regla la rechaza y queda «para revisar».
- **Revisión de Amy (v21.249).**
  - Una corrección que llega como un segundo `setDoc` sin internet puede traer su propio `servidorEn = request.time`.
  - `reintentar` no da por enviada una caja que solo está en la copia local (`hasPendingWrites`).
  - `isContador`/`rolConteo` soportan un rol que no es texto.
  - Al corregir a controlado se borran `baseSistema` y `deudaSistema`.
  - **Límite conocido:** el contador no lee `Catalogo_Productos` (solo staff), así que en P1/P2 solo ve las fotos de `assets/imagenes-mp.json`.
  - El punto 8 de arriba quedó superado por el 9: la toma ya distingue un tag.


### 4.306 Enlace propio «Conteo e ingreso» y mini manual del contador (v21.250)
- **Enlace propio** para los contadores (decisión del usuario): `solicitar.html?modo=contar` (también `#contar`).
  - Abre directamente el levantamiento.
  - Trae su propio manifiesto (`manifest-conteo.json`, «Conteo SAR», ícono azul oscuro con portapapeles y check), así queda como un acceso directo aparte en el teléfono.
  - Aparece en Fotos de productos → Accesos directos para el teléfono.
  - El rol contador que entra al Visor va directo ahí.
  - «Pedir insumos» queda para pedir. El botón «Levantamiento» dentro de Pedir insumos se mantiene para el personal.
- **«¿Cómo se cuenta?»**: un manual corto dentro de la pantalla, en 6 secciones (antes de salir, cada caja paso a paso, cómo llenar el tag, variables del conteo, mientras cuentas, al terminar el turno).
  - Se muestra la primera vez, hasta que se toca «Entendido».
  - Después queda en el botón «¿Cómo se cuenta?» del inicio del turno.

### 4.307 Lector de cuadros de distribución en PDF vertical y botón «Recibir mercadería» (v21.251)
- **Lector de cuadros PDF (`oc-lector.js`)**: en cuadros verticales escalados con `FINANCIAMIENTO` arriba y 2 columnas `SAR` (caso `DISTRIBUCION OC N°1298355-965-CM26.pdf`), el ancho fijo `CH = 19` y el borde izquierdo `i.x` desplazaban textos centrados anchos (`MEMO N°9 SAR`, `MINSAL - 2026`) hacia la columna anterior, y el corte fijo `e.y0 - 18` invadía la última línea del encabezado (`SAR`, `BORIS SOLER`, `BOLLENAR`, `POMAIRE`). Ahora `itemsDePDF` conserva `w`, `geometriaColumnas` asigna columnas por centro horizontal (con estimación proporcional si no viene `w`), normaliza centros `SAR` y adapta el corte vertical de `FINANCIAMIENTO`/`CDP` a la altura real de las filas.
- **Recepción en seguimiento de OC (`seguimiento-oc.js`)**: `pendientesDe` y `pendientesDeRecepcion` usaban `c.centro === 'SAR'` sin respaldo; si ninguna columna coincidía exactamente, el sistema asumía 0 pendientes y saltaba directo a «Recepción conforme» sin mostrar «Recibir mercadería». Se agregó `esCentroPropio` + `columnasPropias(oc)` (con respaldo a todas las columnas cargadas) y en `bannerSiguiente` se mantiene acceso a «Recibir mercadería» mientras queden unidades pendientes en cualquier columna cargada.

### 4.308 Recepción multi-memo unificada, reparto automático de memos en PDF y anti-congelamiento al ingresar OC (v21.252)
- **Una sola recepción y una sola Recepción Conforme cuando llegan varios memos juntos (`seguimiento-oc.js`, `recepcion-conforme.js`)**: al marcar 2 o más memos en «Recibir mercadería» con una misma guía, antes se pedía un folio `REC-` distinto por memo y se subdividía la recepción conforme en varios documentos. Ahora se reserva **un solo `REC-`** y se ejecuta una sola transacción atómica (`recepcionConStock`) guardando `columna` por línea en `detalle` (para actualizar cada memo exacto y permitir anulación exacta en `anularRecepcion`), generando una única Recepción Conforme consolidada.
- **Reconocimiento de columnas SAR sin centro leído (`seguimiento-oc.js`, `recepcion-conforme.js`, `oc-lector.js`)**: `repartirMemosEncabezado` separa automáticamente cuando una columna absorbe 2 `MEMO N°…` y la vecina queda vacía, se subió el umbral de celda combinada (`1.15 → 1.45`), se infiere `centro = 'SAR'` cuando `financiamiento` indica `SAR`, y `lineasActa` + `esCentroPropio` incluyen columnas sin centro con financiamiento `SAR` (rescatando también órdenes ya ingresadas como `1298355-965-CM26`).
- **Anti-congelamiento en «Ingresar orden» (`seguimiento-oc.js`, `cdp-presupuesto.js`)**: muestra el progreso desde el inicio del guardado, aplica timeouts de seguridad a las consultas previas y a la transacción (`12s`/`8s`/`25s`), y cachea `CDP_Presupuesto` por 5 minutos para evitar lecturas redundantes bloqueantes.

### 4.309 Lectura de órdenes de compra escaneadas o fotografiadas y blindaje contra falso positivo de factura (v21.253)
Caso del usuario: cuando la Orden de Compra de Mercado Público llega impresa y se escanea (como PDF imagen sin texto, PDF con capa OCR ruidosa y hojas en blanco de escaneo doble cara, o foto), el lector digital `OC_MP` no podía leerla y `parecidoA()` la rechazaba como *"Este archivo parece una factura"* por contener *"DIRECCION DE ENVIO FACTURA"* o *"recepción conforme de la factura"*.
- **Doble respaldo en `oc-lector.js`:** primero intenta la lectura digital rápida (`OC_MP` / `DIST_OC`) sin cambiar nada en PDFs digitales ni Excel. Si el PDF es un escaneo (imagen o OCR con ruido) o una foto (`image/*`), usa:
  1. **Lectura visual IA** (`accion: 'ordenCompra'` / `leerOrdenCompra` en `SCRIPT_GAS` de `seguimiento-oc.js`): renderiza hasta 12 páginas, **descarta automáticamente hojas en blanco** (`paginaConContenido`) y envía hasta 6 páginas con contenido; normaliza y valida aritméticamente (`normalizarOCEscaneada`) en el mismo formato que `extraerOC`.
  2. **Lector OCR local (`OC_MP_OCR`, `extraerOC_OCR`):** respaldo instantáneo sin red ni script actualizado cuando el escáner incrustó capa de texto OCR (tolera ruido como `N":`, `20 C"ja`, `8.900.00`, `'195.000`, `MEMO N'4í`).
  3. **Blindaje de `parecidoA()`:** excluye las menciones propias de una OC (*dirección/email de envío de factura*, *recepción conforme de la factura*) y comprueba `!reconoceOC_OCR(txt)` antes de clasificar como otro documento.
- Nunca guarda solo: siempre rellena la pantalla de revisión de «Ingresar orden de compra» con aviso explícito y verificación de sumas. El selector `#p-file` admite ahora PDF (digital o escaneado), fotos (`image/*`) y Excel.

### 4.310 Refuerzo universal de horario de corte (L-V 08:00–17:00) y envío escalonado de correos notificatorios (v21.256)
- **Corte obligatorio para el 100% de los procesos (`seguimiento-oc.js`, `resumen-stock.js`)**: antes solo los envíos marcados `extra.respaldo` pasaban por `enHorarioCorreo()`, dejando fuera avisos de estado de OC (`registrarEvento`) y recepciones de mercadería (`recepcionConStock`), y `resumen-stock.js` se disparaba desde las 07:00 incluso en fin de semana. Ahora **todo correo notificatorio** despachado por webhook respeta estrictamente la ventana **lunes a viernes de 08:00 a 17:00 (hora Chile, sin feriados)**; cualquier evento posterior a las 17:00, de madrugada, fin de semana o feriado queda encolado en `Contadores/cola-correo-*` con `proximoHorarioHabil()` (siguiente día hábil desde las 08:00).
- **Despacho escalonado desde las 08:00 (`vaciarCola`)**: orden estricto cronológico (FIFO por `creadoEnMs`), máximo **3 correos por tanda** cada 5 minutos, con **15 segundos de pausa** entre correos dentro de cada tanda, recuperación automática de bloqueos `enviando` > 10 min y re-verificación de `enHorarioCorreo()` antes de cada envío para no exceder nunca las 17:00.
- **Doble resguardo en servidor (`SCRIPT_GAS`)**: el Apps Script también verifica día hábil y hora `08:00–17:00` en `America/Santiago` y responde `fuera_de_horario` para que el cliente re-encole automáticamente si una pestaña desactualizada intenta enviar fuera de corte.

### 4.311 Modelo local de Factura Electrónica / Guía REUTTER S.A. con lotes y vencimientos (v21.257)
- **`guia-lector.js` (`reconoceReutter`, `extraerReutter`, `fechaOCRaISO`)**: incorpora el modelo REUTTER S.A. (`R.U.T. 81.210.400-4`), que incluye una sublínea `L:<lote>;C:<cantidad>;V:<DD-MM-AAAA>` bajo cada producto. Aplica `vp.transform` en `itemsDePDF` (soporta escaneos rotados 180°), limpia ruido típico de OCR y descarta hojas en blanco al enviar a IA visual.
  - En PDF digital Reutter limpio, completa empresa, N° factura/guía, fecha de emisión, referencia OC y todas las líneas con lote y vencimiento de forma instantánea y local.
  - En PDF escaneado con OCR, usa IA visual si el Apps Script está actualizado y cae automáticamente al lector local Reutter OCR si no lo está.
- **Emparejamiento médico mejorado (`emparejar`)**: expande abreviaturas clínicas frecuentes de proveedores (`SOND FOL` → `sonda foley`, `SILIC` → `silicona`, `2V` → `2 vias`, `C/BALON` → `balon`, separación de `14FR`/`16FR`/`18FR`), logrando 8/8 coincidencias en la factura real `N° 0001075247` (`OC 1298355-1002-CM26`).
- **`seguimiento-oc.js`**: actualiza las etiquetas de recepción a «N° guía o factura» / «Foto o PDF de la guía o factura» y asegura `cargarConfig()` antes de leer.

### 4.312 Modelo local de Factura Electrónica REUTTER S.A. en «Ingresar orden de compra» (v21.258)
- **`oc-lector.js` (`reconoceFacturaReutter`, `extraerFacturaReutter`)**: permite cargar una Factura Electrónica REUTTER S.A. (ej. `0001075247.pdf`, escaneada con OCR y rotada 180°) directamente en **Ingresar orden de compra** sin depender del Apps Script. Extrae `numeroOC` (`1298355-1002-CM26`), `proveedor` (`REUTTER S.A.`), `rutProveedor` (`81.210.400-4`), fecha (`FEC. REF` o emisión), dirección de despacho, forma de pago, montos (`totalNeto`, `iva`, `total`) y todas las líneas de producto (calculando el precio unitario neto `Math.round(totalLinea / cantidad)` si el OCR lo omite).
- **`seguimiento-oc.js`**: muestra el modo `(Factura REUTTER)` al prellenar el formulario para revisión antes de guardar.
- **`tests/unidad.js`**: agrega prueba unitaria del lector local REUTTER en `oc-lector.js`.

### 4.313 OCR local gratuito en navegador (Tesseract.js) y tabla 2D tolerante a inclinación (v21.259)
Caso del usuario: al subir un PDF escaneado sin clave `ANTHROPIC_API_KEY` en Google Apps Script, el sistema detenía la lectura con *"Este PDF es un escaneo (imagen), pero falta la clave ANTHROPIC_API_KEY en el Script de Google"*.
- **`oc-lector.js` (`leerConOCRBrowser`, `itemsDeTesseract`, `canvasesDeArchivo`, `rotarCanvas180`)**: cuando un PDF escaneado (o foto) no tiene capa de texto reconocible y el Apps Script no cuenta con clave `ANTHROPIC_API_KEY` (o no está conectado/actualizado), carga **Tesseract.js v5 bajo demanda** en el navegador (español, gratis, sin clave API, sin enviar el archivo a terceros), descarta hojas en blanco, reintenta rotando 180° si la hoja vino invertida, convierte las palabras a coordenadas 2D (`itemsDeTesseract`) y alimenta los lectores locales (`FACT_REUTTER`, `OC_MP_OCR`, `OC_MP`).
- **Extracción 2D tolerante a inclinación en `extraerOC_OCR`:** separa columnas por bandas horizontales (`Producto`, `Cantidad`, `Especificaciones Comprador`, `Precio`/`Valor Total`) con tolerancia vertical ampliada (±22 pt) para escaneos levemente inclinados.
- **`seguimiento-oc.js`**: muestra `(escaneada · OCR local)` en la barra de estado y mantiene la pantalla de revisión obligatoria antes de guardar.


### 4.314 Módulo de Facturación, Presupuesto Anti-Sobregiro, Caja Chica y Recepción Conforme (Ley 19.983) para Oxígeno (v21.260)
- **Modelo de datos en Firestore y Storage (`oxigeno-facturacion.js`, `firestore.rules`, `script.js`):**
  - Nuevas colecciones: `oxigeno_proveedores`, `oxigeno_presupuestos` (bolsas / OC con tope BRUTO o NETO y concepto `ARRIENDO` / `RECARGA` / `MIXTO`) y `oxigeno_facturas` (folio único por proveedor, `reemplazaFactura`, `fuenteFinanciamiento`, `montoImputadoOC`, `montoCajaChica`, respaldo y objeto `recepcionConforme`).
  - Se importa `firebase-storage.js` en `script.js` (`window.firebaseStorage`, `window.firebaseStorageSdk`) para subir respaldos a `oxigeno/facturas/{rut}/{folio}.{ext}` con tolerancia a fallos de red/reglas sin perder el registro contable.
  - Reglas agregadas en `firestore.rules` (`isStaff()` para leer/crear/actualizar, `isAdmin()` para borrar). **Recordatorio:** las reglas desplegadas deben compararse antes de publicar.
- **Lector automático de facturas (XML DTE SII + OCR Multimodal):**
  - Arrastrar y soltar `.xml`, `.pdf`, `.jpg` o `.png`. Los XML DTE se parsean directamente en frontend (`parsearXmlDte`).
  - Las imágenes y PDFs se previsualizan en `<canvas>` con controles de rotación (`-90°`, `+90°`, `180°`) para escaneos invertidos, consultan la nueva Cloud Function `extraerFacturaOxigeno` (Gemini Vision con clave por entorno `GEMINI_API_KEY`) y caen automáticamente a capa de texto PDF o **Tesseract.js OCR local** si la función no está desplegada.
  - Validaciones atómicas: impide duplicar folio por proveedor, alerta descuadre `Neto + IVA ≠ Total Bruto` (tolerancia ±$2) y marca automáticamente la factura reemplazada como `estado: 'REEMPLAZADA'` dentro de la misma `runTransaction` para evitar doble conteo presupuestario.
- **Contador anti-sobregiro y Caja Chica:**
  - Cabecera en la pestaña **Facturación y Presupuesto** de Oxígeno con filtros por proveedor (Activos / Históricos), selector de OC activa y vista separada Arriendo vs. Recargas.
  - Barra semaforizada (`<75%` verde, `75–90%` ámbar, `>90%` rojo) más indicador separado de Total Derivado a Caja Chica.
  - Simulador en vivo en el modal de ingreso: al detectar `Saldo proyectado < 0` bloquea el guardado 100% contra la OC y habilita derivar la diferencia o el 100% a Caja Chica con motivo obligatorio.
- **Recepción Conforme (Art. 5° Ley N° 19.983) y Acta PDF:**
  - Modal de recepción conforme (recinto por defecto `SAR Arpillerista Elsa Romo Aravena`) con correlativo anual atómico `RCO-AAAA-NNNNN` (`Contadores/ctr-rco-AAAA`, registrado en `nomenclaturas.js`).
  - Vista previa limpia en fondo blanco forzado (`print-color-adjust: exact`) + descarga PDF nativa (`jsPDF` + `autoTable`) e impresión directa.
- **Semilla de control Indura S.A. (`cargarSemillaIndura`):** carga idempotente de `Indura S.A.` (`76.150.343-K`, `HISTORICO`), OC `1298355-493-AG25` (tope `$1.078.000` Bruto) y folios `2074903` (`$381.443`), `2074909` (`$381.443`) y `2074906` (`$254.090`), cuadrando en **Ejecutado `$1.016.976` (`94,3%`) · Saldo disponible `$61.024`**.


### 4.315 Lectores locales Indura S.A., Comercial VR y Welding SpA + Recepción Conforme Oficial Corporación en Oxígeno (v21.262)
- **Modelos reales en `oxigeno-facturacion.js`:**
  - **Indura S.A. (`parsearIndura`, RUT `76.150.343-K`):** lee `SUBTOTAL`, `IVA 19,00 %`, `TOTAL`, fechas `DD.MM.AAAA` en línea siguiente, `Factura SAP`, `Reemplaza Factura`, período de arriendo y la tabla jerárquica `RG_RENTAL CILINDRO` + tramos (`Arriendo Entre 2 y 4 meses`, `Arriendo Más de 4 meses`).
  - **Comercial VR Limitada (`parsearComercialVR`, RUT `76.866.699-7`):** lee `Afecto`, `19% IVA`, `Total`, cilindros de aire 9 m³ y oxígeno 10 m³ mensuales (reconstruyendo cortes `MENSU\nAL`), y clasifica correctamente como `ARRIENDO` (evitando falso `MIXTO`) con emparejamiento por prefijo de OC cuando el ERP del proveedor trunca el último carácter (`1298355-641-AG2`).
  - **Welding SpA (`parsearWelding`, RUT `77.115.711-4`):** reconoce **Guía de Despacho Electrónica** (`tipoDocumento: 'GUIA_DESPACHO'`), fechas escritas en español (`09 de Noviembre del 2026`), totales en columna apilada tras ruido OCR, `OXIGENO 1M3` y desglose de válvulas (`ROSETA`/`PIN` `1M3`/`0.4M3`).
- **Recepción Conforme oficial idéntica a `RC1298355-794-AG25.pdf` (`descargarRCOficialCorporacionPDF`):**
  - El modal de Recepción Conforme pregunta **Parcial / Total**, prellena el detalle replicado de la factura o guía (viñetas y sublíneas editables) y genera con `pdf-lib` el PDF oficial de la **Corporación Municipal de Melipilla** (`assets/logo-corpo-melipilla.jpg` + firma y timbre `assets/firma-contraparte-mariel.png` de `Mariel Quintanilla Lizana`), conservando además el Acta Detallada con saldo OC (Ley 19.983).
  - En el modal de ingreso de documento se añade selector `Factura / Guía de Despacho`, creación rápida de proveedor detectado y opción para abrir la Recepción Conforme inmediatamente al guardar.


### 4.316 Gestión completa de Proveedores, Presupuestos y Actas RC (PDF + Word `.docx` + fecha editable) en Oxígeno (v21.264)
- **Proveedores (`abrirModalGestionProveedores`, `abrirModalProveedor`, `eliminarProveedor`, `validarEliminacionProveedor`):** modal administrador para crear, editar y eliminar proveedores; impide borrar proveedores con presupuestos/OC o facturas asociadas (indicando cuántos registros dependen de él y sugiriendo pasarlo a `HISTORICO`).
- **Presupuestos / OC (`abrirModalPresupuesto`, `eliminarPresupuesto`):** botón **«Editar OC / Presupuesto»** en la tarjeta presupuestaria para modificar tope, tipo de monto, concepto, vigencia, estado (`ACTIVO`/`CERRADO`) o eliminar si no tiene documentos vinculados.
- **Acta de Recepción Conforme en PDF y Word `.docx` (`construirCuerpoWordRC`, `descargarRCOficialCorporacionWord`):** replica la esencia de `Seguimiento de OC` (`recepciones-conformes.js` + `acta-documentos.js`):
  - Botones directos **Editar acta**, **PDF**, **Word**, **Ver** y **Eliminar** en cada fila.
  - **Fecha editable** con atajos rápidos (*Usar fecha del documento* y *Usar hoy*), tipo **Parcial / Total**, documento/N°, contraparte técnica, firma/timbre oficial (`assets/firma-contraparte-mariel.png` + `assets/logo-corpo-melipilla.jpg`), detalle replicado editable con botón **«Restaurar descripción de factura»**, y descarga inmediata en **PDF** y **Word (`.docx`)**.


### 4.317 Integración contable de Oxígeno (Presupuestos, Proveedores, Actas RCO y buscador de seguimiento) (v21.266)
- **Gestor completo de Proveedores y Presupuestos (`oxigeno-facturacion.js`):** botones **«Proveedores (N)»** y **«Presupuestos / OC (N)»** para crear, editar y eliminar (con protección de vínculos) ambos catálogos.
- **Bitácora contable inmutable (`Historial_Movimientos`):** cada creación, edición o eliminación de proveedores (`OXIGENO_PROVEEDOR`), presupuestos/OC (`OXIGENO_PRESUPUESTO`), facturas/guías (`OXIGENO_FACTURA`) y emisión/edición de actas RC con su correlativo `RCO-AAAA-NNNNN` (`OXIGENO_RC`) se registra automáticamente (atómico en `runTransaction` para facturas y actas RC).
- **Informe Contable y buscador de correlativos (`saldos-contables.js` + `oxigeno-facturacion.js`):**
  - En **Auditoría → Contable** se integra la sección **Oxígeno — Informe Contable, Presupuestos y Actas RC (RCO)** con **barra de búsqueda** por `RCO-AAAA-NNNNN`, OC, folio, proveedor, RUT o tipo de cambio, acciones directas (**Editar acta**, **PDF**, **Word**) y descarga **Excel CSV contable de oxígeno**.
  - En **Oxígeno → Facturación y Presupuesto**, la barra de búsqueda busca globalmente por `RCO-…`, folio, OC, proveedor o detalle, junto a filtros **Todos / Actas RC (RCO) / Pendientes RC**.
  - En **Seguimiento de un acta**, buscar un correlativo `RCO-AAAA-NNNNN` muestra el acta de oxígeno y su trazabilidad contable.


### 4.318 Lector general de Facturas Electrónicas SII / DTE en Ingresar Orden de Compra (v21.272)
Caso real del usuario (`Factura 152.pdf`, `MICHIS PUBLICIDAD LIMITADA`, OC `1298355-817-AG26`): cuando solo existe la Factura Electrónica (sin PDF de Mercado Público ni cuadro de distribución), antes caía al lector OCR de OC de Mercado Público, tomando al comprador (`CORP MUNICIPAL MELIPILLA`) como proveedor, perdiendo RUT, fecha y productos.
- **`oc-lector.js` (`reconoceFacturaSII`, `extraerFacturaSII`, `fechaFlexibleISO` con meses en español):**
  - Nuevo lector general `FACT_SII` compatible con Facturas Electrónicas afectas y exentas (Portal MiPyme SII, Bsale, Defontana, Nubox, Softland, LibreDTE, etc.), tanto digitales como escaneadas (OCR local en navegador).
  - Descarta automáticamente la página 2 duplicada `CEDIBLE` (Ley 19.983) cuando la página 1 ya contiene totales/timbre, evitando duplicar productos.
  - Distingue emisor (bloque superior izquierdo + recuadro rojo de RUT, normalizando espacios como `78.199.805- 2` → `78.199.805-2`) de receptor (`SEÑOR(ES):` / `71.293.900-1`).
  - Prioriza la referencia de `Orden Compra` (ignorando cotizaciones `-COT26`) y su fecha (`del 2026-09-29`), respaldando con `Fecha Emision` en formato largo en español (`11 de Noviembre del 2026` → `2026-11-11`).
  - Extrae tabla de productos por puntos medios de columnas 2D (soportando encabezados centrados como `Descripcion`, encabezados de 2 líneas como `%Impto Adic.*`, `%Desc.`, descripciones multilínea y orden `Cantidad` antes o después de `Descripción`) con respaldo secuencial 1D.
  - `reconoceOC` y `reconoceOC_OCR` excluyen documentos encabezados como `FACTURA ELECTRÓNICA` para impedir clasificaciones falsas.
- **`seguimiento-oc.js`:** etiqueta del selector incluye Factura Electrónica, estado muestra `(Factura Electrónica N° …)` y al guardar adjunta el archivo en la categoría `'Factura'` (en vez de `'Orden de compra'`) cuando proviene de `FACTURA_SII` o `FACTURA_REUTTER`.


### 4.319 Credencial de contador en Tags de conteo, fecha de elaboración en móvil y etiquetas definitivas con contadores (v21.273)
- **Credencial de contador en el mismo módulo de Tags (`script.js` + `tags-conteo.js`):**
  - Se expone `window.SAR_CrearUsuario` (reutilizando `SecondaryApp` vía `getApps()` para evitar fallos al crear más de un usuario por sesión) y se añade la tarjeta **«Credencial de contador (teléfono)»** en **Inventario → Tags de conteo**.
  - Crea cuentas con rol `contador` (`@cormumel.cl` + clave temporal), permite copiar el acceso, lista los contadores registrados e imprime una **tarjeta credencial PDF 100×60 mm** (Zebra ZD230) con el QR directo a `solicitar.html?modo=contar`.
- **Fecha de elaboración opcional y subdivisión opcional en el teléfono (`levantamiento-movil.js` + `firestore.rules`):**
  - En P2 (`Lote y vencimiento`) se agrega el campo opcional **`Fecha de elaboración`** (`elaboracion`, formato `AAAA-MM-DD` o `AAAA-MM`; si se deja vacío no se escribe la clave para mantener compatibilidad). Se propaga a P4, P5, `MISMO PRODUCTO Y LOTE` y `Conteos_Cajas` (regla actualizada en `firestore.rules`).
  - Se clarifica la pregunta opcional de subdivisión en P3 (`¿Esta caja se subdivide en cajas chicas adentro? (opcional)`).
- **Bandeja de retorno, contadores de etiquetas y generación de etiquetas definitivas de cajas (`tags-conteo.js` + `bultos.js`):**
  - Funciones puras `planEtiquetasConteo`, `contadoresEtiquetas` y `armarBultosDeConteo`.
  - Arriba de la tabla de Tags de conteo se muestran los contadores en vivo: **Cajas contadas** (y cuántas están subdivididas), **Total etiquetas de cajas** (grandes + interiores), **Etiquetas por imprimir**, **Etiquetas ya generadas** y **Unidades contadas**, además del botón masivo para imprimir todas las pendientes en un solo PDF.
  - Cada fila muestra cuántas etiquetas genera esa caja y cuánto contiene cada una; al pulsar **Etiquetas (N)** se previsualiza cada etiqueta (caja grande con su correlativo `BUL` original + cada caja interior con sus unidades), se ejecuta la transición exigida por reglas (`REGISTRADO → ACEPTADO → ETIQUETADO`), se crean los documentos `bulto` en `Contadores/bulto-…` y se imprime el PDF 100×60 mm (incluyendo `Elab.`, `ABIERTA` y desglose real en `bultos.js`). También permite **Pedir reconteo**, **Reimprimir** y **Ver detalle** de los correlativos generados.


### 4.320 Bodega preasignada en tags, suma inteligente por lote en móvil e ingreso atómico LEV al stock (v21.274)
- **Bodega asociada al tag (`tags-conteo.js` + `levantamiento-movil.js`):** al reservar tags «CONTADO» se puede asignar una bodega (o crear una nueva como *Bodega Satélite Vestidor* ahí mismo). El tag imprime la bodega y, al escanear su QR en el teléfono, se selecciona automáticamente esa bodega.
- **Coincidencias y suma en vivo en el teléfono (`levantamiento-movil.js`):**
  - `catalogo(b)` integra los productos ya ingresados/contados en `Conteos_Cajas` además de `Insumos`, y `Producto nuevo` sugiere en vivo coincidencias existentes para evitar duplicar descripciones.
  - En P2 (`lotesCombinados`) se muestran los lotes del sistema junto con los lotes ya contados en esa bodega para sumar al mismo lote con un toque o sumar un lote distinto con `+ Otro lote`, mostrando diferencias y avance por lote en vivo.
  - En *Ver resumen* se agrega **Reintentar cajas «para revisar»** para rescatar cajas retenidas por permisos tras desplegar reglas.
- **Aceptar e ingresar stock del levantamiento (`tags-conteo.js` + `nomenclaturas.js`):**
  - Acciones explícitas **Aceptar**, **Aceptar y etiquetar (N)**, **Reconteo** y **Rechazar** por tag.
  - Botón **Ingresar al stock (LEV)** (`ingresarStockLevantamiento`, correlativo `LEV-AAAA-NNNNN` registrado en `nomenclaturas.js`): incorpora las cajas `ETIQUETADO` sin `lev` a `Insumos` + `Historial_Movimientos` en una sola `runTransaction` por producto (`origenOC: true`, sumando lotes iguales y agregando lotes nuevos) y estampa `Conteos_Cajas.lev` para impedir dobles ingresos.

### 4.321 «Ingresar al stock (LEV)» desactivado (emergencia, v21.275)
B.A. probó `ingresarStockLevantamiento` (4.320) con el código real, en simulación, y encontró que suma lo contado **encima** del saldo del sistema:
- **Lote con saldo:** 100 en el sistema y 100 contados quedan en 200.
- **Sin reclasificación S/L:** 200 S/L contados como 120 + 80 quedan en 400.
- **Despachos no detectados:** 100 contados, luego 30 despachados, quedan en 170.
- **Idempotencia falsa:** con dos pestañas, un doble clic o un reintento suma dos veces; un operador suma en cada clic.
- **Controles faltantes:** los controlados no piden doble conteo, se ignora la deuda y queda `origenOC: true`.

El botón queda desactivado y la función rechaza la operación. Lo contado no se pierde: sigue en `Conteos_Cajas`. La reemplaza la bandeja «Levantamientos por aprobar» (decisión del usuario, 27-11).

### 4.322 Sacar unidades de una caja con etiqueta UNI, sin mover stock, y eventos de caja en la vida del producto (v21.281)
Decisiones del usuario (04-12): sacar unidades e imprimir su etiqueta **no mueve stock**; el stock cambia solo con transferencias, ajustes, solicitudes, actas e ingresos. Al sacar se crea **siempre** el registro UNI, aunque no se imprima. Los controlados no pueden quedar como unidades sueltas. La etiqueta UNI usa la **misma plantilla** 100×60 de la BUL; solo cambian los textos.
- **«Escanear bulto» (`bultos.js`):**
  - La ficha muestra «quedan N u.», «Abierta el dd-mm-aaaa por X» y cuántas unidades ya salieron con etiqueta.
  - La acción principal es «¿Cuántas sacas?» [− N +] → «Sacar N» («Abrir y sacar N» si está cerrada), con la casilla «Imprimir etiquetas de unidad» marcada.
  - Acciones secundarias: «Corregir lo que queda» (motivo obligatorio, evento QUEDAN), «Está vacía» y «Reimprimir».
  - «Más acciones» solo para admin: «Volver a cerrada» con motivo. Si hay UNI emitidas, la caja no queda CERRADA: se restablece a `inicial − unidadesEmitidas`, ABIERTA.
  - Si la pistola escribe un folio en el campo de cantidad, se toma como lectura nueva.
- **FEFO:** siempre se listan las otras cajas del producto en todas las bodegas, por vencimiento; se compara por `insumoId` o por nombre, porque cada bodega tiene su propio insumo. Antes de abrir una caja cerrada, si hay una abierta o una que vence antes, aparece «Conviene sacar de BUL-x». No bloquea: abrir igual pide un motivo, que queda en la fila SACA («FEFO: …»).
- **`sacarUnidades(folio, n, {idSaca, imprimir, motivo})`:** todo ocurre en una `runTransaction`:
  - relee la caja y el insumo;
  - rechaza n > contenido, VACIA, vencida, controlado (en la caja o en el insumo), CUARENTENA, más de 300 a la vez, tags y UNI;
  - baja `contenido`, deja la caja ABIERTA o VACIA, anota `abiertaEn`/`abiertaPor` y suma `unidadesEmitidas`;
  - si es una caja interior, también baja su caja grande;
  - crea n documentos `Contadores/bulto-UNI-AAAA-NNNNNN` (`nivel:'unidad'`, `padre`, `n` = correlativo de la unidad en la caja, `de` = inicial, `estado:'ETIQUETADA'`, `impresa:false`);
  - escribe la marca `Contadores/saca-<idSaca>`, que la hace idempotente.
  - Los folios salen del mismo contador `correlativo-bultos-AAAA` (`reservarFolios`), reservados antes de la transacción. Si la transacción se rechaza, queda un hueco justificado, igual que con BUL.
  - **No escribe en `Insumos` ni en `Historial_Movimientos`.**
- **Eventos de caja (pedido del usuario: «todo tiene que verse en la vida del producto»):**
  - Cada evento (ABIERTA, SACA, QUEDAN, VACIA, CERRADA) queda en el historial de la caja con `accion`, `qty`, `quedan`, `por`, `en`, `insumoId`, `lote`, `bodega`, `unis` y `motivo`.
  - En la misma transacción se escribe `Contadores/evbulto-<id>` con `tipo:'evento-bulto'`, `evInsumo`, `evNombre`, `insumoId`, `nombre`, `lote`, `vence`, `bodega`, `folio`, `accion`, `qty`, `quedan`, `unis`, `por`, `en` y `delta:0`.
  - `vida-producto.js` los consulta con `where('evInsumo','in',ids)` y `where('evNombre','in',nombres)`. Son campos que solo llevan los eventos, así que la consulta usa índices de un solo campo y no lee todas las cajas. Se muestran en el recorrido con delta 0 y no cambian el saldo del kárdex.
  - Al sacar de una caja interior, la caja grande recibe solo la fila de historial, sin evbulto propio, para no duplicar el evento.
- **Las UNI no son cajas:**
  - `esUnidad(b)` las excluye de `uds()`, `grandes()`, `listar()` (salvo `{unidades:true}`), `estadoOC`, `faltantesOC`, FEFO, el conteo por bultos («Es una unidad: no suma») y la toma (`toma-pantalla.js`); `sacar()` las rechaza.
  - En `leerCajasTx`, una UNI sale de a 1 y queda ENTREGADA, o viaja en traslado, sin tocar su caja madre.
  - En `solicitudes-insumos.js`, su «familia» es solo ella misma: ya se restó de su caja.
- **Lectura:**
  - `folioDe` acepta `UNI-AAAA-NNNNNN` y quita el prefijo AIM (`]C0`).
  - `leerLeido` prueba con 10 dígitos primero `bulto-BUL-…` y después `bulto-UNI-…`; BUL y UNI comparten contador, así que un número es uno o el otro.
  - Un número de 8 o 13-14 dígitos (EAN/GTIN) muestra «Parece el código del proveedor: pistolea la etiqueta BUL».
- **Reglas:** no se cambian. `Contadores` permite `create, update` a `isStaff()`, lo que cubre `bulto-UNI-*`, `saca-*` y `evbulto-*`. **Propuesta (no aplicada):**
  - Si el rol `contador` debe pistolear unidades en el levantamiento, ampliar su `get` a `id.matches('bulto-(BUL|UNI)-[0-9]{4}-[0-9]{6}')`.
  - Más adelante, conviene que `evbulto-*` sea solo de creación (sin update ni delete) para que sea un registro inmutable como `Historial_Movimientos`. Por ejemplo, `allow update: if isStaff() && !id.matches('evbulto-.*')`.
- **Pendiente (fase siguiente):**
  - cola de impresión teléfono → PC con la Zebra (`Contadores/cola-imp-<id>`);
  - asociar el código del proveedor (GS1) al producto;
  - historial e informe contable con detalle por movimiento y por bodega;
  - configuración de la pistola Spectra RGW700.

**Revisión B.A. y Amy (antes de publicar):** sacar de una caja interior suma `unidadesEmitidas` también en la caja grande (para que «volver a cerrada» no invente unidades); no se saca de una caja grande con interiores (se pistolea la interior), ni de una caja en tránsito, ni sin internet (no gasta folios); al volver a CERRADA se borran `abiertaEn`/`abiertaPor` y al reabrir se escriben de nuevo; en «¿Cuántas sacas?» una lectura de pistola se reconoce tras 300 ms y solo si es un folio. Pendiente menor: «Reimprimir» de la caja reescribe el historial fuera de transacción.

### 4.323 Seguridad del historial y errores de stock (v21.283)
Decisiones del usuario (04-12): físico = stock (`quantity`) + reservado (el modelo no cambia); los movimientos antiguos quedan intactos y se muestran con «—»; **el historial no se borra nunca** y las anulaciones o correcciones son movimientos nuevos.

- **XSS en el Historial (Decker):** `escapeHTML` devuelve siempre texto (`String(x ?? '')`); se escapan el tipo y la cantidad en el Historial, el kárdex, el informe de movimientos y los ingresos de hoy (`Number(...) || 0`); el `type` que no es texto ya no rompe la tabla; el botón «ver detalle» deja el `onclick` con comillas y pasa a `data-id` más listener (el detalle va como texto). CSV y Excel (`saldos-contables.js`, solicitudes, oxígeno, Excel del historial) anteponen `'` a las celdas que empiezan con `= + - @` (`window.SAR_celdaSegura`).
- **Escritores del historial al formato de la regla:** `date` siempre `serverTimestamp()` (plantillas de bandeja); `user` = correo de la sesión (la toma guarda a quien contó en `contadoPor`; el inventario de transitoria aceptado desde el teléfono, igual). `AJUSTE_BIDIRECCIONAL_SHEETS` pasa al formato estándar (`type`, `quantity`, `delta: 0`, `date`, `user`, `insumoName`) y se escribe en un lote junto con el insumo.
- **Editar ingreso ya no reescribe el `INGRESO_PROVEEDOR`:** agrega un `CORRECCION_INGRESO` con id fijo `corr-<movId>-<n>`, `corrige: <movId>`, `delta` real sobre el stock y `antes`/`despues`. El valor vigente de un ingreso es el `despues` de su última corrección.
- **XSS que quedaba (Decker):** se escaparon los datos de plantillas (también el `value` de observación), de las bandejas en `script.js` (identificador, enfermero, observación de cierre, nombres y cruce con Rayen), de `visor-adquisiciones.js` (proveedor, nombre, código, lote, destino, motivos y justificaciones) y de `visor-triaje.js` (lote).
- **Reinicio desde Toma:** igual que el reinicio total, deja un `REINICIO_TOTAL` por producto (`delta = −stock`) en el mismo lote que lo borra.
- **Reinicio total:** ya no borra `Historial_Movimientos`; por cada producto que borra deja un `REINICIO_TOTAL` con `delta = −stock` en el mismo lote, para que el libro siga cuadrando.
- **Anonimizar pacientes:** se revisó el rango `>= 'RECETA-'` y `< 'RECETA-\uF8FF'`. Ya era correcto en main (el sufijo no se ve en el editor), así que no se cambió.
- **Regla de `Historial_Movimientos` (firestore.rules, la publica el usuario):** `read` para operador, administradores y enfermero (`isOperadorOrAdmin`). `create` para el staff (`isStaff`). El enfermero solo crea los tipos de bandeja que hoy escribe `script.js`: `DESPACHO_BANDEJA`, `DEVOLUCION_EDICION_BANDEJA`, `merma_despacho`, `RETORNO_BANDEJA`, `ANULACION_BANDEJA`, `DEVOLUCION_ANULACION_BANDEJA` y `salida` con `tipoAccion: ARQUEO_PARCIAL`. Los ids `corr-`, `ing-`, `aju-` y `toma-` quedan reservados al staff. `Bandejas_Turno` (y su `Auditoria_Turno`) solo se escribe con `isOperadorOrAdmin`; `Plantillas_Bandejas`, solo con `isStaff`, porque el enfermero no ve «Crear bandeja» ni «Packs». Transitoria, solicitante y contador no leen ni escriben historial: sus flujos no lo usan (`bodega-transitoria.js` lo lee en `revisar`, que hace bodega). `create` exige `movOk`: como máximo 45 campos, `type` con letras, `_` o espacios, `delta` entero de ±1.000.000, `quantity` numérico, textos con largo máximo, `lotes` con hasta 200 elementos, `date` obligatorio e igual a `request.time` (se revisaron 57 escritores: todos lo mandan) y `user` (o `usuario`) igual al correo del token. Tras la revisión de Decker: `delta` es cualquier número en rango (bandejas con 0,5 y stock decimal antiguo); `batch` puede ser texto o número (lotes antiguos), y el cliente copia el lote con `String()`; el tope de `quantity` se escribe `10000000000.0`. `update` queda solo para anonimizar: superadmin, únicamente `rutPaciente`, `nombrePaciente` y `camaPaciente` en vacío, y `document` de `RECETA-…` a `SALIDA-CONSUMO`. Se elimina la edición de `INGRESO_PROVEEDOR`. `delete: if false`. **Antes de publicar:** probar con el emulador y comparar con las reglas desplegadas. Al publicar, la versión vieja del sitio (caché) que edita ingresos fallará hasta que se actualice.
- **Errores de stock (B.A., confirmados en simulación). Cada cambio de stock va en una transacción con su movimiento y su `delta`:**
  1. Recepción física de bandeja: dentro de la transacción, si el estado no es `EN_RECEPCION`, se rechaza (dos pestañas sumaban dos veces).
  2. Editar insumo: si `quantity` cambió desde que se abrió el formulario, se aborta («el stock cambió, vuelve a abrir»). El `CAMBIO_CONTROLADO`, con su delta real y su código, va dentro de `updateInventoryWithAudit`. Ya no queda el `ajuste` de 0 suelto ni el delta calculado en el formulario. No se cambia la bodega con stock: hay que usar Transferencias.
  3. Devolución de préstamo: el contador se lee con `tx.get` y `aplicarDevolucion` se calcula dentro de la transacción.
  4. Cierre semanal y post-cierre: pasan por `ejecutarAjusteDirecto` con `opts.conteo`, que calcula `delta = conteo − stock real` dentro de la transacción, ajusta lotes por FEFO y deja `AJUSTE_CRITICO` con `insumoId`, bodega y código AJU.
  5. Borrar un registro de toma: ubica el producto por nombre y bodega (`tomaRegistro`), no «el último con ese nombre». Descuenta en una transacción con `SAR_lotesAjuste`, `delta` e id fijo `toma-del-<id>`. Si el conteo seguía en la cola sin conexión, solo lo saca de la cola.
  6. Toma idempotente: el movimiento usa el id fijo `toma-<item.id>` y se revisa con `tx.get` antes de sumar.
  7. Merma de toma y corrección: se rechazan si superan el stock; si no se encuentra el producto, no se escribe historial.
  8. Eliminar producto: una transacción que exige stock 0 y ninguna reserva. Si hay stock, pide hacer antes un ajuste o una transferencia.
  9. `AJUSTE_CRITICO` e `INGRESO_PROVEEDOR`: `Number(...) || 0` (stock y lotes guardados como texto) y valores absolutos calculados (sin `increment`). El ingreso guarda `delta`.
  10. Retorno de bandeja del operador: ajusta también los lotes con `SAR_lotesAjuste` y guarda `delta` e `insumoId`.
- **Revisión de B.A. (segunda vuelta):**
  - *Borrar un registro de toma corregido:* se quita lo que ese registro suma hoy (`sumado`, guardado en la sesión al sincronizar y actualizado con cada corrección). En registros antiguos sin `sumado`, se usa la cantidad de la sesión. Una merma posterior es una pérdida real y no se deshace (50 +10 −3 → borrar = 47; 50 +10 → corrige a 6 → borrar = 50).
  - *Editar el precio:* la bodega se compara normalizada (minúsculas, sin espacios; sin `location` vale `ubicacion` o «Bodega Central»), así que ya no pide Transferencias sin motivo.
  - *Ids de toma:* `SAR_idToma` genera 16 caracteres aleatorios (`crypto.randomUUID`); antes eran 4 y chocaban con un 17 % de probabilidad con 800 registros en un día. Si `toma-<id>` ya existe con otro producto, bodega o cantidad, es un choque y no un reintento: se usa un id alternativo fijo, derivado del contenido.
  - *Conteo de cierre:* físico = stock + reservado, por eso `delta = conteo − reservado − stock`. Si lo contado no cubre lo reservado, se rechaza y pide revisar si esas actas ya se entregaron. Sin diferencia ni deuda que saldar, no se escribe nada (ni historial ni `Auditoria`).
  - *Cierre semanal y post-cierre del enfermero:* se bloquean con aviso, porque `ejecutarAjusteDirecto` solo existe para bodega y administradores y las reglas no le permiten al enfermero `AJUSTE_CRITICO` ni `Auditoria`. Observación: `Auditoria` hoy es solo `isAdmin`, así que el operador tampoco puede hacer ajustes directos; no se cambió.
  - *Recepción física:* se rechazan solo las bandejas ya cerradas o anuladas (`CERRADA_FINAL`, `CERRADA_BODEGA`, `ANULADA`).
  - `SALIDA_SOLICITUD` guarda `delta`.
- **Pruebas:** `tests/cuadre-stock.js` corre el código real (funciones y callbacks extraídos de `script.js`, más `prestamos-otros-centros.js` y `editar-ingreso.js`) sobre el Firestore en memoria de B.A. (`tests/apoyo/`). El auditor exige en cada confirmación que el cambio de stock sea igual a la suma de los `delta`. Cubre cada corrección, carreras de dos ejecuciones a la vez y un reintento tras un corte.
- **Pendiente:** `registrarMovimiento` único; luego vida y contable (orden acordado). Los movimientos antiguos sin `delta` siguen calculándose por tipo (`deltaDe`).

**Revisión final (B.A. y Decker, v21.283):** la sesión de toma conserva `movId` y `sumado` (también en un reintento ya aplicado) y el borrado se marca con el movimiento real; la lista de bandejas escapa estado, enfermero, creador, anulación, insumo y observación, y los `onclick` reciben los datos como cadena JSON escapada; adquisiciones escapa RUT, destino, SKU, lote y vencimiento; las reglas aceptan el rol «enfermera».

### 4.324 Etiquetas: proveedor y OC en la caja interior, agregar etiquetas a una OC, seleccionar por producto y cambio de lote que llega a Existencias (rama feat/etiquetas-mejoras, v21.282)
Regla del usuario: **el diseño de las etiquetas no cambia**.
- **C1 · Caja interior:** lleva la línea «proveedor · OC · REC · Recibido» de la caja grande, en la misma posición y con el mismo tamaño. «Va dentro de BUL-…» se mantiene. Las UNI ya la llevaban.
- **C2 · «Agregar etiquetas»** en Impresión de etiquetas → OC → cada grupo de producto. Abre «Crear etiquetas» con `prefAgregar(etiqueta)`: OC (fija, de solo lectura), proveedor, REC, fecha de recepción, producto (`insumoId`) y bodega. Lote y vencimiento quedan en blanco para escribirlos. Las nuevas forman su propio grupo dentro de la misma OC. No mueve stock.
- **C3 · «Seleccionar las N de este producto»** en el encabezado de cada grupo (además de «Seleccionar todas»). Marca o quita solo esas etiquetas para reimprimirlas.
- **C4 · Cambiar lote o vencimiento en «Editar datos» o en el lápiz → también en Existencias:**
  - Se confirma antes con «Esto cambia el lote en Existencias», con vista previa: lote completo o «N de M u.».
  - `reasignarLote(folios, {lote, vence}, {idMov})` hace todo en **una `runTransaction`**: relee las etiquetas y la ficha `Insumos/<insumoId>`, mueve en `batches` solo las unidades de esas cajas (`unidadesEtiquetas`: contenido actual, sin contar dos veces las interiores de una caja grande incluida, sin UNI, tags ni cajas vacías) con `moverLote`, y escribe `Historial_Movimientos/rlote-<idMov>` y las etiquetas (lote, vence, `loteOrig`, «Editada · reimprimir», fila EDITADO con `reasigna`).
  - `moverLote` saca primero de la entrada con el mismo mes de vencimiento. Si se mueve el lote completo, la entrada se renombra en su lugar (y también `batch`/`expirationDate` de la ficha si eran ese lote). Si es una parte, el resto queda en el lote anterior. Si ya existe una entrada con el lote y vencimiento nuevos, se suma a ella. Nunca mueve más de lo que tiene el lote.
  - **No toca `quantity`**: se comprueba que la suma de `batches` no cambie.
  - Movimiento: `type:'REASIGNA_LOTE'`, `delta:0`, `quantity` = unidades movidas, `loteAntes`, `loteDespues`, `venceAntes`, `venceDespues`, `insumoId`, `bodega` (y `bodegaId` si la ficha lo tiene), `user` de la sesión, `etiquetas`, `parcial`, `unidadesLoteAntes` y `observacion`. Si el lote no tenía stock en la ficha, solo cambia la etiqueta y el movimiento queda con 0 u.
  - Un `idMov` repetido no se aplica dos veces. Se rechazan etiquetas de lotes o productos distintos, UNI, tags y productos en CUARENTENA.
  - Al editar una sola caja grande, sus cajas interiores cambian con ella.
  - Etiquetas sin `insumoId`: se avisa «Solo cambia la etiqueta» y el sistema no se toca.
  - Se ve en Existencias (lee `batches`), en la vida del producto («Lote reasignado (sin cambio de stock)», lote A → B, delta 0, sin cambiar el saldo), en la ficha y en el detalle del contable (etiquetas de los campos nuevos).
- **Correcciones de la revisión (B.A. y Amy):**
  - **Reservas de actas:** lo reservado por un acta por confirmar sigue en el estante, pero ya salió de `batches` con su lote. Si hay reserva en el lote de origen, se lee cada acta de `reservas` dentro de la transacción y se rechaza con «Tiene X u. reservadas por actas (…): confírmalas o elimínalas antes de cambiar el lote». Un acta sin detalle de lotes también bloquea. Reescribir `reserva.lotes` en la misma transacción no se hizo: `Actas_Entrega` solo admite update de un admin, así que un operador no podría.
  - `moverLote` ya no filtra `quantity > 0`: conserva los lotes negativos y las entradas en 0 con sus datos, y solo quita las que el movimiento dejó en 0.
  - El vencimiento se compara con la **fecha completa** (`fechaN`). Un cambio dentro del mismo mes actualiza esas unidades, y «no tenía stock» solo aparece si el lote no tenía.
  - `loteN` pasa el lote a mayúsculas. `''`, `N/A` y `S/L` son equivalentes en el lote y en el vencimiento.
  - Grupo mixto: solo las cajas con `insumoId` cambian el lote del sistema. Las demás solo cambian su etiqueta, y el aviso lo dice.
  - Una UNI sola muestra «El lote de una unidad se cambia desde su caja» y no se guarda nada.
  - Si el vencimiento guardado no es AAAA-MM-DD, el campo de fecha sale vacío: se conserva el valor guardado y no cuenta como cambio.
  - Después de reasignar, se marca `editadoTrasImprimir` en las etiquetas editadas.
  - `opc.antes`: si otro equipo cambió la etiqueta entretanto, la transacción se rechaza con «cambió en otro equipo».
  - `batch`/`expirationDate` de la ficha pasan a ser los del lote FEFO, también en un cambio parcial a un vencimiento más próximo.
  - `opc.contenidos`: si en la misma edición cambian las unidades, se mueve el contenido nuevo.
  - `faltantesOC`: un 3.er paso cubre lo que falta de lotes con nombre con lo etiquetado de más del mismo producto en la OC, para evitar un faltante falso y etiquetas duplicadas.
- **Reglas:** no se cambian (`Insumos` update ya exige operador o admin; `Historial_Movimientos` create, `hasRole()`).
- **Pruebas:** `tests/etiquetas-mejoras.js`. El Firestore en memoria pasó a `tests/firestore-memoria.js`, compartido con `tests/bultos-sacar.js`.

### 4.325 Registro único de movimiento (v21.284)
Decisiones del usuario (05-12): físico = stock (`quantity`) + reservado; disponible = `quantity`; adeudado = sobregiro. Los movimientos antiguos no se tocan: lo que les falte se muestra con «—» y el libro se calcula aparte. El historial no se borra nunca: toda anulación es un movimiento inverso que apunta al original (`revierteA`). Libro contable por bodega, con el total al pie.
- **`movimientos.js` (nuevo, cargado en `index.html` antes de `script.js`, en `solicitar.html` y en el precache del SW): `window.SAR_Mov`.**
  - `registrar(tx, m)`: escribe con `tx.set` (transacción o `writeBatch`) en `Historial_Movimientos` (`m.ref`, `m.id` o id automático). Si falta un obligatorio lanza `sar/movimiento-incompleto` y **no escribe**. Obligatorios: `type` del catálogo, `efecto` (`STOCK` | `RESERVA` | `INFO`, el del catálogo), `insumoId`, `insumoName`, `delta` numérico (0 si INFO; el signo debe calzar con el tipo; un traspaso tiene 0), `quantity` ≥ 0, `bodegaOrigen`, `bodegaDestino`, `user` (si no viene, el correo de la sesión). `date` = `serverTimestamp()` siempre. Si vienen `deltaOrigen`/`deltaDestino`, deben sumar `delta`. Compatibilidad: escribe también `origin`/`dest` (= bodegas) e `item`. Quita los `undefined`, pasa el lote a texto y recorta `motivo` a 1000. Tope de 45 campos (el de las reglas publicadas hoy; la regla del repo ya admite 60 y se sube al publicarla). `registrar(tx, m, {f, db})` acepta las funciones de Firestore del módulo que llama.
  - `tipos`: catálogo con signo (+, −, con signo, traspaso, 0), clase (ingreso, consumo, traspaso, ajuste, merma, préstamo, info), efecto y nombre legible. Nuevos: `REASIGNA_LOTE`, `APERTURA_CAJA`, `ETIQUETA_UNI`, `CORRECCION_INGRESO`, `REINICIO_TOTAL` y `DESCARTE_VENCIDO` (solo catálogo). `RESERVA_ACTA`/`LIBERA_RESERVA` tienen efecto RESERVA (cambian `quantity`, no el físico).
  - `deltaDe(m)`: `m.delta` si existe; si no, por tipo, como `vida-producto.js` (que ahora lo usa). Corrige: `INGRESO_LEVANTAMIENTO` entra; la devolución de bandeja `entrada` suma. Los «con signo» sin delta solo cuentan en los ajustes antiguos (`AJUSTE_CRITICO`, `ajuste`, `auditoria_modificacion_inventario`); la toma antigua suma |q|; `EDICION_ACTA` antigua de oxígeno (quantity = n.º de balones) no mueve el libro.
  - `esConsumo(m)` / `consumoDe(m)` (Raj, con la revisión de B.A.): `ENTREGA_ACTA` + `SALIDA_SOLICITUD` + `DESPACHO_BANDEJA` − `RETORNO_BANDEJA` − `ANULACION_ACTA` − `DEVOLUCION_ANULACION_BANDEJA` − `DEVOLUCION_EDICION_BANDEJA` − la `entrada` que viene de `BANDEJA:` (recepción física); `EDICION_ACTA` cuenta −delta. Mermas y préstamos aparte.
  - `clase(m)`, `nombre(m)`, `porBodega(m)` (libro por bodega: traspaso −q en el origen y +q en el destino; si no, el delta va a la bodega real; antiguo sin bodega → «—»), `extremos(delta, real, ficticia)`, `fichasPorNombre(nombres)` (bandejas: id de la ficha por nombre antes de la transacción).
  - Bodegas ficticias: `PROVEEDOR`, `AJUSTE`, `MERMA`, `CONSUMO`, `PRESTAMO`, `LEVANTAMIENTO`, `SERVICIO:<nombre>`, `CENTRO:<nombre>` (actas) y `BANDEJA:<identificador>` (el stock de una bandeja no está en `Insumos`). Tipos y bodegas ficticias quedan en Directorio → Nomenclaturas.
- **Escritores migrados (todos dentro de su transacción o lote, como estaban):**
  - `INGRESO_OC` (seguimiento-oc.js): PROVEEDOR → bodega, `delta`, `oc`, `recId`, `lotes`, saldo corrido.
  - `INGRESO_PROVEEDOR` (script.js): PROVEEDOR (o PRESTAMO si viene de otro centro) → bodega de destino; `oc`, `lotes`, saldo.
  - `traspaso` (traspaso-bodegas.js `moverUno`): un solo movimiento, `delta: 0`, `deltaOrigen: −q`, `deltaDestino: +q`.
  - `SALIDA_SOLICITUD` (`salidaUno`): `bodegaDestino` = `SERVICIO:<servicio>` (de la solicitud leída en la transacción).
  - `AJUSTE_CRITICO` (`ejecutarAjusteDirecto`, también cierre semanal y post-cierre): bodega real (ya no `'N/A'`) ↔ AJUSTE según el signo, `quantity` = |delta|, `justificacion`, `codigoAJU`, saldo.
  - `INGRESO_LEVANTAMIENTO` (tags-conteo.js, sigue desactivado por 4.321): LEVANTAMIENTO → bodega con `delta`.
  - Toma (`toma_inventario`, AJUSTE → bodega), borrar registro de toma (`eliminacion_inventario` con `revierteA` = movimiento del conteo), corrección (`auditoria_modificacion_inventario`, |delta|) y merma de toma (→ MERMA, `motivo`, `justificacion`). La corrección sin ficha y sin cambio de cantidad deja la nota de auditoría como antes (no hay `insumoId`).
  - Bandejas: despacho/edición (bodega ↔ `BANDEJA:<id>`, con `insumoId`, delta real y saldo), faltante al recibir (`merma_despacho`, delta 0, BANDEJA → MERMA), arqueo parcial (delta 0, BANDEJA ↔ CONSUMO; bandeja y movimiento pasan a un solo `writeBatch`, antes eran dos escrituras sueltas), cierre de turno, recepción física (`entrada`), anulación (`DEVOLUCION_ANULACION_BANDEJA`) y retorno del operador. `ANULACION_BANDEJA` sin productos queda como estaba (sin insumo).
  - `DEVOLUCION_PRESTAMO` (prestamos-otros-centros.js): bodega → PRESTAMO.
  - Bodega transitoria: faltante (→ MERMA) y reposición (un traspaso por ficha de origen, con `idInsumoDestino`); cierre de bodega (`CIERRE_BODEGA` −q/+q); ingreso rápido (`INGRESO_INVENTARIO`, LEVANTAMIENTO → bodega, con `delta`).
  - Actas: `RESERVA_ACTA`/`LIBERA_RESERVA` (efecto RESERVA), `ENTREGA_ACTA` (bodega → `CENTRO:<centro>`) y `ANULACION_ACTA` (inverso). Se exporta `emitirDiferido` para las pruebas.
  - Historial: el signo de la cantidad sale de `deltaDe` (los ajustes ya no guardan la cantidad con signo).
- **Regla (`movOk`, la publica el usuario):** 60 campos (antes 45; el cliente sigue con 45 hasta publicarla); `bodegaOrigen`/`bodegaDestino` (200), `revierteA` (128), `justificacion` (3000), `efecto` en la lista, `deltaOrigen`/`deltaDestino` numéricos en rango, `saldoAntes`/`saldoDespues` numéricos. Los movimientos de los escritores migrados tienen como máximo ~30 campos, así que también pasan con la regla desplegada hoy.
- **Pruebas:** `tests/movimientos.js` (registrar rechaza incompletos sin escribir, catálogo, `deltaDe`, `esConsumo`, `porBodega`, regla). `tests/cuadre-stock.js` carga `movimientos.js` y agrega el invariante 3 de B.A.: en el recorrido OC → traspaso → solicitud → acta (reserva, eliminación, entrega, anulación) → ajuste → toma → merma → bandeja → préstamo → LEV, la suma de deltas por bodega es igual al stock por bodega en cada paso (y el total al pie).
- **Revisión de B.A. y Decker (escenarios `scratchpad/sim/run1–4`, sumados a `tests/cuadre-stock.js`):**
  - Toma: `esMismo` compara `destination` (la bodega tal cual, sin limpiar) y `delta`; antes un reintento tras un corte volvía a sumar (20 → 40) cuando la bodega tenía espacios de más o la toma era negativa.
  - Fichas antiguas sin nombre: `insumoName || code || 'S/N'` en traspaso, salida, ajuste, ingreso, bandejas, toma, corrección y merma; ya no bloquean el flujo.
  - `CUADRE_SOBREGIRO` pasa por `registrar` (cuadre-ingreso.js, actas-entrega.js, saldos-contables.js, salud-inventario.js y el conteo de `ejecutarAjusteDirecto`): bodega real → CONSUMO (o `CENTRO:<centro>` si el adeudado es de la misma acta). Ficha en 0 con 4 adeudadas + ingreso de 10 → libro `{Central: 6}`. `saldoDespues` del ingreso (proveedor y OC) descuenta lo cuadrado.
  - Cierre de bodega con stock negativo: «X tiene stock negativo: corrígelo con un ajuste antes de cerrar la bodega».
  - Informe mensual: «Ajustes y mermas» suma el neto con signo (`delta`), no `quantity`.
  - Regla (próxima publicación): `deltaOrigen` exige `deltaDestino` y que sumen `delta`; el enfermero no puede escribir `deltaOrigen`, `deltaDestino` ni `revierteA`.
- **Pendiente:** quedan escritores directos (sin bodegas completas) en `carga masiva`, `REINICIO_TOTAL`, eliminar producto, `CAMBIO_CONTROLADO`, `CORRECCION_INGRESO`, `UNIFICACION_STOCK`, `ANULACION_RECEPCION`/`REVERSA_CUADRE`, `EDICION_ACTA`, `REASIGNA_LOTE`, `AJUSTE_BIDIRECCIONAL_SHEETS`, `RENOMBRE_BODEGA`, plantillas de bandeja y oxígeno. Después: vista de vida del producto e informe contable por bodega con `porBodega` (orden acordado).

### 4.326 Seguimiento de OC por categorías y «Abrir en el teléfono» (v21.285)
Pedido del usuario (05-12): «al entrar veo órdenes completadas y en proceso, y no por categoría; lo procesado debería estar en alguna parte y lo que está en proceso debe aparecer». Diseño aprobado con la maqueta del 06-12. Solo cambia la lista y los accesos: abrir una OC y recibirla sigue igual.
- **Categorías excluyentes** (`clasificarOC`, pura), con esta prioridad:
  1. *Requiere atención:* `ACEPT_VENCIDA`, `ATRASADA` o cualquier discrepancia de nivel alto (incidencia abierta o llegó de más). Una OC `COMPLETA` con discrepancia alta también va aquí hasta resolverla o cerrar el seguimiento.
  2. *Por aceptar:* `POR_ACEPTAR`.
  3. *En camino:* `EN_PLAZO` sin nada recibido.
  4. *Recepción parcial:* `EN_PLAZO` con algo recibido (en cualquier centro).
  5. *Recibidas (archivo):* `COMPLETA` sin discrepancia alta y toda `CERRADA`, incluidas las históricas.
  No se crea el estado «anulada».
- **Lista** (`agruparOC`, pura): segmento «En curso» (por defecto, grupos 1 a 4 en `<details open>`), uno por categoría y «Recibidas» al final, con contador. Los grupos vacíos no se muestran. Orden por `pl.limite` ascendente, sin fecha al final. Recibidas: la más reciente primero (`ultimaRecepcion`, fecha histórica o plazo), en filas compactas de 60 en 60, con «Cerrada con N u. sin recibir» cuando corresponde.
- **Indicadores clicables:** «Requieren atención» (abre esa categoría), «Unidades por recibir» (lo pendiente del SAR en órdenes abiertas, igual que «Stock pendiente de recepción»; abre «En curso») y «Vencen esta semana» (plazo de entrega o de aceptación entre hoy y 6 días más; activa el filtro). No dependen del buscador.
- **Buscador y filtros:** busca en todas las categorías (N° de OC, proveedor, descripción, productos y código MP) y actualiza los contadores. Filtros «Solo con discrepancias» y «Vencen esta semana». Sin resultados: «Sin resultados para "x"». Si lo buscado está en otra categoría, se ofrece ir ahí.
- **Discrepancias de la tarjeta:** incidencias abiertas, llegó de más y cuadro que no cuadra; lo parcial por línea cuenta solo si el plazo venció. El atraso y la aceptación vencida no cuentan, porque ya los dice el estado. `discrepancias()` agrega `tipo` a cada ítem (los textos no cambian).
- **Tarjeta:** N° de OC, estado con punto y texto, proveedor, plazo destacado, barra «SAR: X de Y u.» solo si llegó algo y aviso de discrepancias con ícono (sin emoji).
- **Cabecera:** el primario es «Ingresar desde PDF»; «Con cuadro Excel» y «Catálogo de productos» pasan a «Otras formas ▾» (mismos ids `soc-nueva` y `soc-catalogo`). «Stock pendiente de recepción» queda igual, debajo de la lista.
- **Colores:** por categoría con tokens (`--c` punto, `--ci` texto) y `color-mix`. Los chips de la ficha (`.soc-chip--*`) también pasan a tokens. Por aceptar y Recepción parcial usan el naranjo de la maqueta aprobada.
- **Teléfono:** buscador, filtros y segmentos quedan fijos bajo la barra superior; la tira de segmentos se desliza en horizontal; una columna.
- **Abrir en el teléfono:** en el menú «Accesos» reemplaza a «Fotos desde el teléfono» (antes solo superadmin) y va como mosaico en Inicio. Visible para el personal (operador, administrador y superadmin; clase `solo-personal`). Abre una ventana con una tarjeta por acceso: ícono, nombre, descripción, «Mostrar QR» y «Copiar»; desde un teléfono, «Abrir» y «Compartir» (`navigator.share`, o «Copiar» si el navegador no lo tiene). Por rol: «Fotos SAR» solo superadmin; «Conteo e ingreso» para el personal y el contador. Fuente única: `ENLACES` (con `id` y `roles`) en fotos-telefono.js, expuesta con `SAR_FotosTel.accesos()`, `ENLACES` y `qrSVG`. Las tarjetas de «Fotos de productos» se mantienen.
- **Seguridad:** todo lo que viene de Firestore pasa por `esc()`; probado con una OC de proveedor, número, centro y producto maliciosos (no se ejecuta código).
- **Pruebas:** `tests/unidad.js` (categorías y prioridad, orden, archivo, buscador, filtros, indicadores y accesos por rol). Capturas con Firebase simulado a 1280 y 390 px.
- **Revisión (Amy):**
  - Una OC por aceptar con incidencia abierta muestra el motivo («Incidencia abierta») y no «Por aceptar».
  - OC con mercadería recibida pero sin fecha de emisión, aceptación ni límite: `estadoPlazo` devuelve `EN_PLAZO` con «Sin fecha de entrega» (antes salía ATRASADA con días hábiles sin sentido y una discrepancia de atraso).
  - `clasificarOC` (que incluye `estadoPlazo` y `discrepancias`) se guarda en memoria por OC (`WeakMap`), con clave `actualizadoEn`/`updatedAt` + día + feriados: el buscador ya no recalcula todo con cada tecla.
  - «Requieren atención» y «Unidades por recibir» apagan «Solo con discrepancias» y «Vencen esta semana».
  - Los grupos que el usuario cierra (`vista.cerrados`) y el menú «Otras formas» abierto se respetan al redibujar por un cambio en tiempo real.
  - Una OC COMPLETA que llegó de más sigue en «Requiere atención» hasta cerrar el seguimiento; el estado y el aviso dicen «Llegó de más: cierra el seguimiento».

### 4.327 Equipo fiscalizador «Baker Street» y herramientas de verificación (sin cambio de versión)
Pedido del usuario (06-12): analizar el taller de Lauren Tan sobre coordinar más de 30 agentes con agentes que verifican a otros (https://www.youtube.com/watch?v=PcO998TSzIs; YouTube no entregó transcripción, se usó el resumen de sozai.app y la explicación de pstack en theneuron.ai), ver qué le falta al equipo y crear el equipo que fiscalice a los demás.
- **Lo que faltaba:** coordinación del estado (trabajo perdido en cortes, versiones y números de DECISIONES repetidos, choques con Antigravity); verificación contra la app real en vez del informe del agente; reproducir antes de corregir; un simulador común (cada agente armaba el suyo); convertir errores repetidos en controles automáticos; verificar en producción después de publicar.
- **Equipo nuevo** (`.claude/agents/`): Mycroft (tablero de estado y ruta de cada tarea), Sherlock (reproduce y demuestra con capturas a 1280 y 390 px), Lestrade (pedido contra entrega, afirmaciones verdaderas, lista «Listo para publicar»; veredicto PUBLICAR / NO PUBLICAR), Watson (verificación en producción y acta del cambio) y Mrs. Hudson (lecciones → controles automáticos y `docs/MAPA_FUNCIONES.md`). Flujo y lista en `docs/EQUIPO_AGENTES.md`.
- **Herramientas** (no se publican: `tools/**` en `hosting.ignore`; antes `tools/auditoria-ux.js` sí se estaba publicando):
  - `tools/verificar.js`: abre cualquier vista con Firebase simulado (`tools/apoyo/firebase-falso.js` sobre `tests/apoyo/fsmem.js`), datos de ejemplo (`tests/fixtures/verificar-datos.json`), rol elegido, pasos (clic, pistola, touch-scroll) y deja capturas, `consola.log` y `resumen.json`. `--prod` revisa el sitio publicado en solo lectura (desde este entorno el proxy bloquea sarinventario.web.app).
  - `tools/guardian.js`: la lista en automático (versión, DECISIONES, escape, transacción y `SAR_Mov`, precache, `node --check`, suites, push, rebase). Probado con seis errores plantados: los detecta todos y sale con 1.
- **Aviso heredado** que guardian deja a la vista: `APP_VERSION = '20.11'`, `excelUtils.js?v=20.11` y `visor-triaje.js?v=20.11` en `index.html`/`sw.js` (ya estaban así en `main`).
- Primera revisión de Lestrade a esta misma entrega: NO PUBLICAR por falta de esta entrada y un punto de la lista; corregido.

### 4.328 Regularización de ingresos y etiquetado de stock antiguo (v21.286)
Pedido del usuario: un submenú «Regularización» dentro de Ingresos para contabilizar, ratificar, rectificar datos y etiquetar stock físico antiguo (cajas cerradas, cajas abiertas y hallazgos no ingresados) **sin duplicar el inventario**. Se construyó en Antigravity sobre la rama `feat/credencial-contador-etiquetas` (atrasada 13 versiones respecto de `main`, donde quedó como «v21.282» sin publicar); aquí se porta **solo este módulo** sobre `main`.
- **Regla de no duplicar:** por producto + lote + bodega, `pendiente = max(0, stock del lote − unidades en bultos activos)` (una caja principal activa no se suma con sus interiores). Lo contado se divide en **ratificado** (`min(contado, pendiente)`: ya estaba en el stock, efecto 0) y **excedente** (lo que sobra: entra al stock). Rectificaciones (vencimiento, proveedor, categoría, bodega, OC) quedan en `rectificaciones {campo: {anterior, nuevo}}`.
- **Cambio de bodega con pendiente:** «reubicar» (lo ratificado se traslada desde la bodega de origen: un movimiento con `deltaOrigen −ratificado`, `deltaDestino ratificado + excedente`) o «adicional» (la caja se trata como stock nuevo en la otra bodega).
- **Una sola transacción** (AGENTS.md regla 7): fichas de Insumos (releídas dentro de la transacción, y el ratificado/excedente se recalcula con ese stock), Caja Principal + Etiquetas Interiores (`Contadores/bulto-BUL-…`, `origen: 'regularizacion'`, `regularizacionId`), espejo `Contadores/reg-REG-…`, correlativo `REG-AAAA-NNNNN` (`SAR_Folio.leer/escribir` dentro de la misma transacción) y el movimiento. Tope de 450 interiores por caja para no superar las 500 escrituras de una transacción. En la versión de Antigravity era un `writeBatch` con lectura previa fuera de la confirmación (dos personas a la vez podían pisarse el stock).
- **Historial por `SAR_Mov.registrar`** (4.325): tipos nuevos `REGULARIZACION` (suma; `delta` = excedente; `AJUSTE → bodega` o traspaso con deltas por bodega) y `ANULACION_REGULARIZACION` (resta; `revierteA = reg-REG-…`). ≤ 45 campos (tope de las reglas publicadas).
- **Anulación** (también en una transacción): solo si ninguna etiqueta tuvo egresos; revierte únicamente el excedente (y devuelve lo reubicado), deja las etiquetas `ANULADA` (Contadores no permite borrar) y un movimiento inverso. `SAR_Bultos` ignora las etiquetas anuladas al listar, sacar, escanear y en las salidas por caja.
- `SAR_Bultos` suma `armarGrupoBultosCaja` (puro), `esImpresa`, `resumenImpresionCaja` y `modalSeleccionImpresion` (tras guardar: imprimir caja principal y/o interiores, o «solo guardar»). **No se portó** el rediseño de la pantalla «Bultos y etiquetas» (tabla por caja) de esa rama: queda para otra entrega.
- **Lote → nombre ya registrado** (pedido del usuario, 07-12: la OC, el cuadro de distribución o la guía describen el producto de una forma y la caja de otra). Al escribir el lote (y el vencimiento) se buscan fichas y etiquetas con ese lote **con cualquier nombre** (`buscarProductoPorLote`: lote sin guiones/espacios, vencimiento por mes). Nombre vacío y un solo producto → se completa solo («No es este» lo deshace). Nombre distinto o varios productos → se muestran para elegir el registrado, con el aviso de que guardar con el nombre escrito crea un duplicado; y al guardar un producto nuevo con un lote que ya existe se pide confirmación. Solo con vencimiento (sin lote) se sugiere, nunca se completa.
- Las fichas nuevas llevan `origenOC: true` (si no, la fase «solo OC» de `script.js` las oculta en toda la app).
- Sin colecciones nuevas ni cambios de reglas. Enfermero sin acceso (menú oculto y vista bloqueada; las reglas tampoco le dejan escribir Insumos).
- Pruebas: `tests/regularizacion.js` (13: pendiente, ratificado/excedente, anulación, movimientos que acepta `SAR_Mov.armar`, grupo de bultos, lote → nombre, guardado y anulación completos con Firestore en memoria, dos regularizaciones a la vez). Capturas con `tools/verificar.js` a 1280 y 390 px sin errores.

### 4.329 Regularización: el formulario queda en blanco después de guardar (v21.287)
Pedido del usuario (07-12): después de guardar una regularización el formulario seguía con el producto, el lote, el vencimiento y los datos comerciales, y había que borrarlos a mano para ingresar el siguiente. Ahora `limpiarFormulario()` deja todo en blanco (producto, lote, vencimiento, «sin lote»/«sin vencimiento», cantidad, unidades por interior = 1, talla, ID Mercado Público, proveedor, tipo de compra, OC, observaciones, categoría General, caja cerrada y los avisos de lote) y pone el cursor en Producto. **Se conserva la bodega elegida**, porque lo normal es seguir contando en la misma bodega. La ventana de impresión de la caja recién guardada se abre igual. Prueba en `tests/regularizacion.js`.

### 4.330 Regularización: «Unidades sueltas (sin caja)» (v21.288)
Pedido del usuario (07-12): en bodega aparecen productos que están dentro de otra caja y no tienen caja propia; «caja cerrada» y «caja abierta» no los describen. Se agrega una tercera opción junto a esas dos:
- **Unidades sueltas (sin caja):** se cuenta por unidad y se genera **una etiqueta de UNIDAD por unidad** (`UNI-AAAA-NNNNNN`, mismo contador que BUL), **sin Caja Principal ni interiores**. La etiqueta usa la plantilla de la UNI y dice «Unidad suelta (sin caja)». Se oculta «Unidades por etiqueta interior».
- Documento: `nivel: 'unidad'`, `suelta: true`, sin `padre`, `n/de` dentro del grupo, `contenido 1`, `estado ETIQUETADA`, `regularizacionId`. El espejo `Contadores/reg-…` queda con `bultoPadre: ''`, las UNI en `bultosInteriores` y `unidadesSueltas: true`; el movimiento lleva `estadoCaja: 'SUELTA'`. Ratificado/excedente, transacción, sello por lote y anulación funcionan igual.
- Al guardar se ofrece «Imprimir ahora / después» (no hay caja que elegir); desde «Regularizaciones recientes» se reimprimen.
- **«Ya etiquetado» ahora cuenta las etiquetas de unidad** (también las sacadas de una caja: esa caja ya bajó su contenido) y deja fuera las que ya salieron (`ENTREGADA`). Una unidad entregada impide anular su regularización.
- Pruebas en `tests/regularizacion.js` (16).

### 4.331 Lector de códigos (pistola y cámara) en Transferencias, Actas de entrega y Solicitudes (v21.289)
Pedido del usuario (07-12): pistolear o leer con la cámara (QR o código de barras) para armar la lista en cada pantalla, y que el sistema reconozca el tipo de etiqueta.
- **Módulo común `lector-codigos.js` (`SAR_Lector`)**: barra con campo para la pistola (Enter, Tab o solo con un folio completo) y botón «Cámara». Reconoce:
  - **Caja (BUL)**: producto, lote, vencimiento y bodega salen de la etiqueta. Cerrada: «Caja completa · N u.» o «Algunas unidades». **Abierta** (pedido del usuario): «Todo lo que queda · N u.» (la caja queda vacía) o «Solo algunas unidades» (sigue abierta con el resto). Caja grande con cajas interiores etiquetadas: sale completa si está cerrada; si está abierta, se pide pistolear la caja interior.
  - **Unidad (UNI)**: suma 1 sin preguntar; la misma unidad no suma dos veces.
  - **Código del producto** (código SAR, ID Mercado Público, código interno): pregunta cuántas.
  - No sirven: anulada, entregada, vacía, «En tránsito», tag de conteo.
- **Unidades sacadas de una caja** (decisión del usuario): la caja baja ese número y las unidades van al destino sin etiqueta propia.
- **Caja que figura en otra bodega** (decisión del usuario: no frenar la entrega): aviso con «Está aquí: corregir y seguir». Si donde figuraba había stock de ese lote, es un **traspaso de corrección real** (`SAR_Traspaso.moverUno`, un movimiento, con la caja) hacia la bodega de trabajo; si no había, solo se corrige la etiqueta (y sus interiores) y queda en su historial. En Solicitudes, cuando el stock del lote ya está en otra bodega, «Corregir etiqueta y seguir».
- **Transferencias**: lo leído arma la lista (lote de la etiqueta; FEFO para el código de producto) y se ve como fichas con «×». Al «Mover seleccionados», las cajas van en la MISMA transacción del traspaso (`leerCajasTx` con `directo`: lo que viaja entero queda ya en el destino, sin «En tránsito»; la reposición de solicitudes sigue igual). Sin internet, las cajas viajan en la cola.
- **Actas de entrega**: lo leído suma al acta (`cajas` en la línea, visible como «pistoleado»). La reserva y la salida toman **primero el lote de la caja** (`ordenarConPref`). Las cajas bajan **cuando el stock sale** (emitir directo o confirmar con el acta firmada), en la misma transacción, no al reservar. Validación: la cantidad no puede quedar bajo lo pistoleado.
- **Solicitudes recibidas**: lector general por solicitud; la etiqueta se ubica sola en su producto pendiente y sigue el flujo de la línea (caja completa, cajas pequeñas o unidades).
- `tools/verificar.js`: paso nuevo `elegir` (opción de un `<select>`).
- Pruebas: `tests/lector.js` (8: lo puro, transferencia con caja completa/parcial/unidad, reposición sigue «En tránsito», corrección con y sin stock, acta con lote de la caja y caja que baja al emitir y no al reservar). Capturas a 1280 px de las tres pantallas.

### 4.332 Transferencias abre también al recargar o llegar por la dirección (v21.290)
El usuario recargó con `#view-transferencias` y la pantalla quedó en blanco: el módulo solo se abría con el clic en el menú. Ahora abre también al cargar la página en esa vista (cuando Firebase está listo) y al llegar por `hashchange` (enlaces, «Accesos»), si la pantalla está vacía.

### 4.333 Lector: volver a leer una etiqueta suma (v21.291)
Pedido del usuario (07-12): al pistolear unidad por unidad, volver a leer la misma etiqueta mostraba «Ya está en la lista» y no dejaba sumar las unidades físicas que faltaban.
- **Misma etiqueta de UNIDAD otra vez**: suma 1 u. más **del mismo lote**, sin preguntar; la etiqueta se liga una sola vez y las demás unidades salen del stock del lote sin etiqueta propia. En Transferencias se ven en una ficha «Lote X · N u.» que va sumando.
- **Caja que ya va completa, leída otra vez**: pregunta cuántas unidades más del mismo lote.
- **Actas**: esas unidades también salen primero del lote leído (`lotesLeidos`, junto con el lote de las cajas).
- **Solicitudes**: la misma UNI otra vez suma 1 a «Sacar» del mismo lote (línea «Sin etiqueta»), sin pasar de lo disponible; no se guarda como caja.
- **Confirmación visual** (pedido del usuario: el aviso en la esquina pasaba desapercibido): `SAR_Lector.agregado()`. Unidad pistoleada → aviso grande al centro «✓ Agregado · producto · lote · +1 u.» que se va solo en ~1 s. Caja o cantidad elegida → degradado verde en el borde de la pantalla al pulsar «Agregar». No bloquea ni recibe clics; solo aparece si la pantalla aceptó lo leído (`alLeer` devuelve `false` cuando rechaza). También en Solicitudes al «Sacar de esta caja».
- **Sonidos del lector** (pedido del usuario: no siempre se mira la pantalla), en `sonidos.js`, distintos del pitido de la pistola y de los demás: **«leído»** (doble pitido agudo y seco) apenas la etiqueta o el código se reconoce, antes de cualquier pregunta; **«agregado»** (tres notas brillantes que suben) cuando queda en la lista. En el teléfono, además, vibraciones distintas. Respetan el botón de silencio de la barra superior.
- El borde verde aparece en **todo** lo agregado (unidad, caja o cantidad); la unidad suma además el aviso al centro.
- Prueba nueva en `tests/lector.js` (9).


### 4.334 Animación institucional de carga en Pedir insumos / móvil y versión web (v21.292)
Pedido del usuario (08-12): al abrir la versión web o móvil de «Pedir insumos» (`solicitar.html`) aparecía un texto plano «Cargando…» bajo la cabecera, perdiendo la identidad visual del sistema (en ventanas > 820 px sin `display-mode: standalone` `.sar-splash` quedaba oculto en `style.css`, en redes móviles lentas no tenía CSS crítico inline antes de descargar `style.css`, y al cerrarse el splash tras el tope de espera se veía `<p class="si-v">Cargando…</p>`).
- **Splash institucional inmediato (`body.sp .sar-splash` en `solicitar.html`):** CSS crítico inline en `<head>` (0 ms First Paint en teléfono y en cualquier ventana web, sin esperar `style.css`), con anillo orbital `#8CC63F`, escudo hexagonal blanco, cruz clínica `#1A3668`, punto verde pulsante, barra de avance indeterminada y estado en vivo (`window.SAR_SplashEstado`: conexión → verificación de acceso → catálogo). Adapta su subtítulo automáticamente cuando se abre como «Conteo e ingreso» (`?modo=contar` / `#contar`).
- **Tarjeta animada integrada (`.sp-carga` y `SAR_Progreso.cargandoMarca`):** reemplaza el `<p class="si-v">Cargando…</p>` de `<main id="sp-main">` y la carga inicial de `abrirPide()` (`solicitudes-insumos.js`), además de activarse automáticamente en `SAR_Progreso.cargando()` dentro de `body.sp` (`inventario-movil.js` y `levantamiento-movil.js`). Muestra el emblema hexagonal Visor Logístico con aro orbital, título y subtítulo escapados (`esc()`), barra institucional `#1A3668 → #8CC63F` y esqueleto estructurado del formulario.
- Mientras `body.sp` conserva `data-cargando="1"`, se oculta la guía de instalación `.sp-inst` para evitar saltos visuales antes de pintar el formulario; respeta `prefers-reduced-motion: reduce`.

### 4.335 Separación de `window.SAR_LectorCodigos` y portación de 5 desarrollos locales a `main` (v21.293)
1. **Corrección de colisión global `window.SAR_Lector`:** en `v21.289`–`v21.292`, `lector-codigos.js` sobrescribía `window.SAR_Lector` (definido antes por `oc-lector.js` para lectura de PDF/Excel/OCR de Órdenes de Compra, Guías y Facturas de Oxígeno). Se renombra la API pública de `lector-codigos.js` a `window.SAR_LectorCodigos` y se actualizan sus consumidores (`actas-entrega.js`, `traspaso-bodegas.js`, `solicitudes-insumos.js`) con prueba de no colisión en `tests/lector.js`.
2. **Actas de entrega multi-bodega:** cada línea del acta lleva su propia `bodega` de origen (selector por línea cuando el producto existe en más de una bodega y botón «Usar [Bodega]» cuando está en otra ubicación), respetando reserva, emisión, confirmación con acta firmada, edición (`acta-edicion.js`), anulación, `pendientes-entrega.js` y `vida-producto.js`, registrando movimientos atómicos vía `SAR_Mov.registrar`.
3. **Pestaña «Histórico por centro» en Actas de entrega (`actas-historico-centro.js`):** matriz consolidada de entregas por centro receptor, búsqueda por insumo/centro, filtro de período y exportación CSV.
4. **Acta de Merma `AM-AAAA-NNNN` y etiqueta térmica `MERMADO / VENCIDO` (`actas-merma.js`):** correlativo atómico `Contadores/acta-merma-AAAA` y respaldo autoritativo `Contadores/acta-merma-<folio>` dentro de `ejecutarAjusteDirecto` (`script.js`) al descontar stock por merma, daño o vencido; motivo «Vencido» y subpestaña «Actas de Merma» en `#view-ajustes`, PDF formal y etiqueta térmica `MERMADO / VENCIDO`, además de lista rápida con los últimos 15 ingresos en Impresión de etiquetas (`bultos.js`). Registrado en `nomenclaturas.js`.
5. **Alias y nombres coloquiales (`alias-insumos.js`):** índice en memoria con promoción automática al alcanzar `>= 3` menciones (`UMBRAL_PROMOCION = 3`), sincronización diferida desde `solicitar.html` vía `aliasComun` en `Solicitudes_Insumos` y consolidación transaccional en `Insumos` + `Catalogo_Productos` desde sesiones con permiso de escritura, integrado en Solicitudes, Existencias (con gestión manual en `#edit-aliases-section`), Buscador global, Catálogo y Adquisiciones.
6. **Bodega destino dinámica en Solicitudes y edición de lote/cajas en Ajustes y Actas:** selector de bodega destino activa desde `Bodegas` en `solicitudes-insumos.js` y `traspaso-bodegas.js` (conservando pistoleo `SAR_LectorCodigos`), edición directa de lote (`S/L`), vencimiento y cajas en `ajuste-ui.js`, y selector de lote con unidades/cajas (`cajasContadas` separado del arreglo `cajas` de bultos pistoleados) reflejado en el detalle del PDF y Word (`acta-documentos.js`).

### 4.336 Hotfix de permisos al enviar solicitud desde `solicitar.html` (v21.294)
Reporte en terreno (09-12, teléfono de solicitante): al pulsar «Enviar solicitud» en `solicitar.html` (sesión anónima o rol no-staff) aparecía `No se envió: Missing or insufficient permissions`. Causa: en `v21.293` el payload `data` de `enviar()` (`solicitudes-insumos.js`) incluía `bodegaSolicitada` además de `bodega` y `destino: 'bodega'`, mientras `allow create` de `/Solicitudes_Insumos/{id}` en `firestore.rules` valida `request.resource.data.keys().hasOnly([...])` sin ese campo para usuarios que no son `isStaff()`.
- Se retira `bodegaSolicitada` de la creación del solicitante en `solicitudes-insumos.js` (`resolverBodegaSolicitada` ya resuelve `bodega` con `destino === 'bodega'` de forma idéntica y Bodega estampa `bodegaSolicitada` / `bodegaConfirmada` al procesar/cerrar como `isStaff()`), de modo que funciona de inmediato con las reglas desplegadas.
- Además se incluye `bodegaSolicitada` en `hasOnly([...])` de `create` y `update` en `firestore.rules` (retrocompatibilidad con pestañas abiertas en `v21.293`) y se agrega prueba de invariante entre `solicitudes-insumos.js` y `firestore.rules` en `tests/unidad.js`.

### 4.340 Hotfix: bloque CSS sin cerrar en `style.css` (v21.298)
Desde v21.293 el bloque `@media (prefers-reduced-motion: reduce)` de la animación de carga (`.sp-carga`, ~línea 7572) quedó sin su `}` y el comentario siguiente («NOMBRES COLOQUIALES / ALIAS…») sin su `/*`. Resultado: las ~500 líneas siguientes de `style.css` (alias por frecuencia v21.279, actas con varias bodegas y todo lo agregado después) solo se aplicaban en equipos con «reducir movimiento» activado. Lo detectó el agente de préstamos otorgados al rebasear.
- Se cierra el bloque y se repone el `/*`. Sin otros cambios de estilo.
- **Control nuevo (equipo fiscalizador, «corregir el sistema»):** `tools/guardian.js` chequeo **f2**: todo `.css` tocado debe tener llaves y comentarios cerrados (ignora llaves dentro de comentarios y textos); marca la línea donde se abre el bloque sin cerrar.

### 4.338 Préstamos otorgados a otros centros (v21.300)
Pedido del usuario (07-12): cuando el SAR presta insumos a otro centro salía como ENTREGA_ACTA y contaba como consumo; no quedaba registro de lo prestado ni de su devolución (las actas de préstamo solo existían para oxígeno, 4.197). Se construye el préstamo otorgado y la API de su devolución; la pantalla de devolución («Nos devuelven lo que prestamos») la hace Ingresos sin OC (trabajo A).
- **Actas de entrega → Motivo**: «Entrega» (por defecto, igual que antes) o «Préstamo a otro centro» (`Actas_Entrega.motivo = 'PRESTAMO'`, el mismo campo que ya usan las actas de oxígeno; todo lo nuevo se limita a `tipo !== 'OXIGENO'`). Centro obligatorio. El resto del flujo no cambia: emitir reserva el stock, confirmar con el acta firmada lo descuenta, acta histórica descuenta al registrar, sin internet va a la cola. PDF y Word: mismo diseño; solo cambia el título subrayado a «ACTA DE ENTREGA EN PRÉSTAMO», la frase («en calidad de préstamo, a devolver») y el nombre del archivo («ACTA DE PRESTAMO - …»). Chip «Préstamo» en la lista y en la vista del acta.
- **Reglas del préstamo** (pantalla y dentro de la transacción): solo productos con ficha y stock en sistema (sin manuales ni sobregiro: lo prestado sin respaldo no tendría de dónde volver), sin líneas «entrega 0 / pendiente», sin productos pendientes, sin orden de compra ni distribución. Al emitir, todo debe quedar reservado.
- **Pendiente por línea en `Contadores/prestamo-otorgado-<N° acta>-<línea>`** (tipo `prestamo-otorgado`; estado PENDIENTE → PARCIAL → DEVUELTO, o ANULADO). Se eligió Contadores y no el propio acta porque: (1) es el mismo patrón de los préstamos recibidos (`Contadores/prestamo-<id>`, 4.136, v21.82); (2) `Actas_Entrega` solo la actualiza el administrador (regla), y la devolución la registra el operador desde Ingresos; (3) un documento por línea evita que dos devoluciones de líneas distintas choquen en el mismo documento; (4) id fijo = idempotente. Se crea en la MISMA transacción que el stock y el movimiento, cuando el stock sale (confirmación o histórica), no al emitir (un acta eliminada antes de entregarse nunca prestó nada). **Sin colección nueva ni cambio de reglas.**
- **Movimientos nuevos** (movimientos.js, clase `prestamo`, ninguno es consumo): `PRESTAMO_OTORGADO` (−, bodega → `CENTRO:<centro>`, con `prestamoId`), `RETORNO_PRESTAMO` (+, `CENTRO:<centro>` → bodega que recibe), `ANULACION_PRESTAMO` (+, al eliminar un acta de préstamo ya entregada). `esConsumo` tampoco cuenta movimientos marcados `motivoActa: 'PRESTAMO'`. Con la reserva previa, `PRESTAMO_OTORGADO` lleva delta 0 al confirmar (igual que ENTREGA_ACTA: lo reservado ya bajó con RESERVA_ACTA).
- **Eliminar un acta de préstamo ya entregada**: lee sus pendientes dentro de la transacción; si alguno tiene devoluciones, se rechaza («ya tiene N u. devueltas»); si no, devuelve el stock (ANULACION_PRESTAMO) y deja los pendientes ANULADO. **Editar** un acta de préstamo no puede cambiar centro, productos ni cantidades (cada línea tiene su pendiente); sí firmas, fecha y documentos.
- **API `window.SAR_PrestamosOtorgados` (prestamos-otorgados.js)**, contrato acordado con Ingresos sin OC:
  - `pendientes(centro?) → Promise<[{id, centro, insumoId, insumoName, lote, venc, cantidad, devuelto, pendiente, acta, fecha}]>` (solo PENDIENTE/PARCIAL; centro sin tildes ni mayúsculas).
  - `async leerParaRetorno(tx, prestamoId) → estado`: SOLO lecturas (un `tx.get`).
  - `aplicarRetorno(tx, estado, {cantidad, lote, venc?, bodegaDestino, insumoId?, insumoName?, user?, opId, k, movId?, documento?}) → {yaAplicado, q, devuelto, pendiente, estado, movId}`: SOLO escrituras. **No toca Insumos** (el stock lo suma Ingresos, agrupado por ficha, en la misma transacción). Valida entero > 0 y ≤ pendiente (si no, error `code: 'sar/retorno-excede'`), actualiza `devuelto`, `estado` y `retornos[]`, y registra con `SAR_Mov.registrar` EL movimiento de esa línea: `RETORNO_PRESTAMO` con id `ing-<opId>-<k>` (Ingresos no registra otro para esa línea). `insumoId` = la ficha que recibe el stock. Idempotente: si `retornos[]` ya tiene `<opId>-<k>`, devuelve `yaAplicado: true` sin escribir (quien llama no debe sumar stock en ese caso). Varias líneas del mismo préstamo en una transacción: leer una vez y pasar el mismo `estado` (se acumula).
- **Vista**: pestaña «Préstamos otorgados» en Actas de entrega (con contador): por centro, insumo, lote, acta, prestado, devuelto y pendiente. **Vida del producto / kárdex**: «Prestado a <centro>», «Devuelto por <centro> (préstamo otorgado)», «Préstamo a <centro> anulado»; tarjeta «Prestado a otros centros (sin devolver)» si hay saldo; las actas de préstamo se rotulan «Acta de préstamo».
- Nomenclatura nueva en `nomenclaturas.js`. Pruebas: `tests/prestamos-otorgados.js` (15: pendiente sin consumo, validaciones, retorno parcial y total, exceso rechazado, reintento idempotente, dos retornos simultáneos, dos líneas en una transacción, anulación con y sin devoluciones, histórica, entrega normal intacta, edición bloqueada, kárdex, escape de la vista).
- **Arreglo de `style.css` heredado de v21.293** (encontrado al verificar esta pantalla): el bloque `@media (prefers-reduced-motion: reduce)` de la animación de carga quedó sin cerrar y el comentario «NOMBRES COLOQUIALES / ALIAS…» sin su `/*`; todo el CSS posterior (alias, actas multi-bodega, edición de lote y lo nuevo) solo valía con «reducir movimiento» activado. Se cierra el bloque y se repone el comentario. Evidencia con `tools/verificar.js` (pasos en `tests/fixtures/pasos/actas-prestamo.json`; datos de ejemplo: acta AE-…-0005 de préstamo con dos pendientes).

### 4.341 Compuerta «Confirmar entrega» de Solicitudes recibidas: modal transparente y superpuesto (v21.302)
Captura del usuario (11-12): al abrir «Confirmar entrega · SOL-…» el contenido del modal («Descuento por bodega de origen», «Detalle de lotes a ingresar», «Bodega destino…», «Confirmar ingreso y cerrar solicitud») quedaba sin fondo y se mezclaba con el banner «Regularización pendiente de Aseo» y la tarjeta de la solicitud.
- **Causa:** la tarjeta de la compuerta (v21.280) usaba la clase `fp-card`, que no existe en `style.css`; el sistema de modales de la app es `.fp-ov` (overlay) + `.fp-c` (tarjeta con fondo). La tarjeta quedaba sin fondo ni sombra y solo se veían los bloques con fondo propio (tabla, caja de bodega, botones). No era el bloque CSS roto de 4.340.
- **Arreglo:** la tarjeta pasa a `fp-c si-gate-card` y `.si-gate-card` lleva su propio fondo blanco opaco, sombra, scroll interno (`max-height: calc(100dvh - 32px)`, `overscroll-behavior: contain`) y sin la animación lateral de la ficha; el overlay `.si-gate-ov` sube a `z-index: 10003` (sobre paneles y `.sar-conf`) con velo 0,62. A ≤480 px: márgenes de 8 px y botones a ancho completo (Confirmar arriba). La tabla de lotes conserva su scroll propio.
- **Evidencia:** `tests/fixtures/verificar-datos.json` suma `SOL-@anio-0004` (Aseo, procesada, lotes ya descontados en origen sin ingreso) y `tests/fixtures/pasos/solicitudes-compuerta.json` abre la compuerta; `node tools/verificar.js --vista view-solicitudes-insumos --pasos tests/fixtures/pasos/solicitudes-compuerta.json --ancho 1280|390`. Sin cambios de datos ni de reglas.

### 4.342 Guía de despacho SCM Pharma: modelo local en la recepción de Seguimiento de compras (v21.303)
Pedido del usuario (11-12): «Te entrego una guía de despacho para analizar su modelo y agregarlo a los modelos que ya existen, de modo que los pueda reconocer al momento de recepcionar una orden de compra en el apartado de seguimiento de compras». Muestra: Guía de Despacho Electrónica N° 6574 de SCM PHARMA SPA.
- **Modelo nuevo en `guia-lector.js`** (junto a REUTTER y ENSUS): `reconoceScmPharma(texto)` (razón social «SCM PHARMA» o RUT 77.337.544-5, más «Guía de despacho»/«Factura electrónica» o el encabezado Codigo/Descripcion) y `extraerScmPharma(items)` → `{empresa, rutEmisor, tipoDocumento, numero, fecha, numeroOC, fechaOC, lineas[{codigo, descripcion, cantidad, unidad, precio, total, lote, vence}], origenLectura: 'LOCAL_SCM_PHARMA'}`. `leer()` lo usa en PDF digital y devuelve la lectura local sin pasar por la IA visual.
- **Estructura del documento**: fila `Codigo | Descripcion | Cantidad (n UND) | Precio | %Impto Adic. | %Desc. | Valor`; la descripción sigue en las filas de abajo y el detalle repite la glosa (se deja una sola vez); fecha «24 de Noviembre del 2026»; OC en «Referencias: Orden de Compra - Orden Compra N° 1298355-720-AG26 del 2026-10-22». Las cantidades con punto de miles se leen enteras (1.200 → 1200).
- **Lote y vencimiento**: la guía de muestra **no los trae** (ni en el texto ni en la imagen). Si una guía futura los trae en la glosa («Lote: X», «Lote N° X», «Vence/Vto/F.V.: DD/MM/AAAA o MM/AAAA») se toman de ahí y se quitan de la descripción.
- **Recepción (seguimiento-oc.js)**: si el documento no trae lote ni vencimiento, el aviso dice «n productos reconocidos con su cantidad… anótalos a mano» (antes decía «con lote y vencimiento completados»); si la OC referenciada no es la que se está recibiendo, avisa «el documento referencia la OC X, no la Y».
- Pruebas: `tests/guia-scm-pharma.js` (5) con el texto real de la guía 6574 en `tests/fixtures/guia-scm-pharma-6574.txt` (sin datos personales; el campo contacto viene vacío), más un caso con dos líneas, lote y vencimiento en la glosa. Verificado también con las coordenadas reales de las palabras del PDF.

### 4.339 Existencias: buscar por lote y por OC; llegada y OC en el detalle del producto (v21.304)
Pedido del usuario (11-12): «en el buscador de existencias, que arriba aparezca la opción de buscar, aparte de por nombre, por lote y por orden de compra» y «en el detalle del producto, que también aparezca cuándo llegó y en base a qué orden de compra llegó». Versión v21.301 (se pidió como v21.297; main avanzó a v21.298 con 4.340 mientras se hacía).
- **Selector «Nombre · Lote · Orden de compra»** encima de `#inventory-search-input` (`existencias-busqueda.js`, `window.SAR_ExistBusq`), con el patrón de segmento de Seguimiento de OC (40 px; 44 px en el teléfono). El modo se recuerda en `localStorage` (con try/catch; es una comodidad por equipo) y cambia el placeholder. *Nombre* = búsqueda de siempre. *Lote* = lotes de la ficha (`batches[]` o `batch`) con `canonLote` de la Regularización (4.328: sin mayúsculas, guiones, espacios ni puntos), parcial desde 3 caracteres, exacta con menos, nunca «S/L». *Orden de compra* = fichas cuyo producto y lote llegaron con una OC que contiene lo escrito («1030» → 1298355-1030-AG26; se conservan los guiones para no unir tramos). Cada fila muestra qué coincidió («Lote SF8 (120 u.)» / «OC … · llegó DD-MM-AAAA · lote L1»). Funciona junto a los filtros de ubicación, categoría y estado; una vuelta de filtro que llega tarde no pisa a la nueva (`__invFiltroSeq`).
- **De dónde sale la OC** (solo lectura): movimientos de llegada `INGRESO_OC` (recepción en Seguimiento de OC: `oc`, `ocId`, `recId`, proveedor, `lotes`), `INGRESO_PROVEEDOR` (ingreso manual: `oc` = «N° OC o documento», solo si parece un N° de OC; «FACTURA 1234» queda como documento), `INGRESO_INVENTARIO` (ingreso rápido con OC), `REGULARIZACION` (`ordenCompraRef`) y, en movimientos antiguos, el texto «OC …» del documento; además `Seguimiento_OC.recepciones[].detalle`, las etiquetas BUL (`oc`, `fechaRecepcion`) y `ultimaOC` de la ficha. **Caché ligera:** esas fuentes se leen una vez al primer uso del modo OC (tope 2.500 movimientos y 3.000 etiquetas) y duran 10 min; con el N° completo se consulta además `Historial_Movimientos where oc == N°` (y `ordenCompraRef`). El buscador conserva el debounce de 300 ms.
- **Detalle del producto** (`ficha-producto.js`, se abre desde el Catálogo y ahora desde Existencias con el botón «Detalle del producto»): sección **«Llegadas por lote»**: por cada lote con stock (y hasta 3 lotes ya sin stock, los de llegada más reciente) «Llegó el DD-MM-AAAA · OC … · Proveedor · N u.», tomado del PRIMER movimiento de llegada del lote; si el mismo lote volvió a llegar con otra OC, se lista aparte. Sin movimiento de llegada se usa la etiqueta BUL («según etiqueta BUL»). Sin OC: «Sin OC (ingreso manual / regularización / préstamo de otro centro / levantamiento / ingreso rápido / carga masiva)»; movimientos antiguos sin tipo reconocible: «OC —». Primer y último ingreso muestran su OC y la tabla de movimientos tiene columna OC. Las llegadas se piden aparte (`insumoName == … && type in [llegadas]`) para no perder el primer ingreso de un producto con más de 300 movimientos. «Ingreso» pasa a ser llegada real (`SAR_ExistBusq.esLlegada`: sin `ANULACION_RECEPCION`, `CORRECCION_INGRESO` ni devoluciones de bandeja).
- **La OC es un enlace** cuando está en Seguimiento de OC: con `ocId` del movimiento, o buscando `Seguimiento_OC where numeroOC == N°`; abre la orden con el mismo camino que el buscador global (menú + `SAR_SeguimientoOC.abrirCuando`). Si no está, queda como texto.
- **Límites:** los ingresos anteriores al registro único (4.325) solo tienen OC si el documento decía «OC …»; los ingresos manuales donde se escribió otra cosa (factura, guía) o nada, las cargas masivas, los traspasos de inventario inicial y las bandejas no tienen OC. Un lote cuyo stock entró por traspaso muestra la llegada original (los movimientos se buscan por nombre del producto). En modo OC parcial, una OC más antigua que la caché solo aparece si está en Seguimiento de OC o en una etiqueta; con el N° completo siempre se consulta.
- Pruebas: `tests/existencias-lote-oc.js` (normalización de lote igual a la de la Regularización, coincidencia parcial de OC, origen de la OC, llegada por lote con movimientos antiguos sin OC, cruce con las fichas y lectura sin escrituras contra Firestore en memoria). `tests/fixtures/verificar-datos.json`: insumos con `origenOC` (la fase «solo OC» los ocultaba y Existencias salía vacía en `verificar.js`) e ingresos con y sin OC; pasos en `tests/fixtures/pasos/existencias-lote-oc.json`.

### 4.343 Etiqueta: fecha de recepción y texto en negrita (v21.305)
Pedido del usuario (11-12): la fecha en que llegó/se recibió no aparecía en la etiqueta, y los textos que no iban en negrita no salían bien en la Zebra ZD230 (203 dpi). Se mantiene la plantilla 100×60 (regla 04-12): mismo logo, línea, nombre, lote/vence, cantidad, código de barras y QR en las mismas coordenadas; BUL, interior y UNI siguen usando la misma plantilla.
- **«RECIBIDO dd-mm-aaaa» siempre visible**, en el hueco libre del encabezado (centrado en x 50 mm, base 8,6 mm, 9 pt), entre el logo y «n / N». Antes iba al final de la línea de proveedor/OC y con un proveedor largo se cortaba con «…» (nunca se veía). No va junto a Lote/Vence porque con lote largo y elaboración esa línea ya ocupa ~81 de 94 mm. Sin `fechaRecepcion` (p. ej. una UNI de una caja antigua) usa la fecha de creación de la etiqueta (`creadoEn`/`en`) y, sin nada, hoy (`fechaEtiqueta`).
- **Todo en negrita** (helvetica bold): las líneas de detalle (7,5 pt) y la de origen (7 pt) estaban en trazo normal. Tamaño mínimo 7 pt. `ajusta` ahora mide el texto **con** el «…» (antes podía pasarse del margen derecho ~1,3 mm).
- **Línea de origen: «OC · REC · proveedor»** (antes «proveedor · OC · REC · Recibido»): los identificadores quedan enteros y lo que se recorta es el nombre largo del proveedor. Con nombre de 3 líneas esa línea baja a y 41,2 y se recorta antes del QR (x 77,5 mm de ancho) para no tocarlo.
- **Vista previa** del modal (`.bu-lp-*`): todo en negrita, «RECIBIDO» en el encabezado (antes «ING:»), «LOTE/VENCE» y la misma línea «OC · REC · proveedor».
- **Dato extra (propuesta, no implementada):** el único hueco holgado que queda es la fila superior del encabezado (x 23–56 mm a 7 pt, porque «CAJA n/N · INTERIOR · ABIERTA» empieza en ~58 mm): cabría el código del producto (`codigoMP`) o la unidad de despacho. Se deja para que el usuario decida.
- Evidencia: PDF con el código real de `pdf()` sobre un jsPDF mínimo en pdf-lib (mismas métricas Helvetica), rasterizados a 203 dpi y umbralizados (antes/después). Pruebas: `tests/etiquetas-mejoras.js` (+1: RECIBIDO en BUL/interior/UNI con y sin fecha, todo bold ≥ 7 pt, dentro de 3–97 mm, orden OC·REC·proveedor, vista previa escapada; C1 actualizado al nuevo orden).

### 4.337 Ingresos sin OC: recepción en lista con un solo Confirmar, motivos y pistola con códigos del fabricante (v21.310)
Pedido del usuario (07-12, spec «Ingresos sin OC»): rehacer #view-movimientos sin el escáner inteligente, con el motivo primero y sin perder lo que ya funcionaba.
- **Nombre único «Ingresos sin OC»** en menú, título, barra inferior y accesos. Pestañas Nuevo registro | Regularización | Historial (Regularización, 4.328, sigue en su panel; `activarModo` marca las pestañas segmentadas).
- **Triaje retirado por completo:** banner, modal, botón de Adquisiciones, `visor-triaje.js` (y su clave hacia Gemini en la URL), su CSS y sus menciones en scripts de publicación y documentación.
- **Motivo obligatorio** («Elige por qué entra»): préstamo de otro centro (`INGRESO_PRESTAMO`, `CENTRO:<centro>` →, deja `Contadores/prestamo-ing-<opId>-<idLinea>` pendiente de devolución; ya no se detecta por texto en «Tipo de compra»), nos devuelven lo que prestamos (`RETORNO_PRESTAMO` con `SAR_PrestamosOtorgados.leerParaRetorno`/`aplicarRetorno` de 4.338; deshabilitado si ese módulo no está), donación (`INGRESO_DONACION`, donante + N° + archivo del acta obligatorios, en `Contadores/acta-donacion-<opId>`), Cenabast o guía sin OC (`INGRESO_PROVEEDOR`, proveedor + N° de guía; OC opcional). **«Producto encontrado (no se contó)» no es un ingreso**: el chip lleva a Regularización (no se implementó un ajuste propio).
- **Una transacción, todo o nada** (`ingresos-sin-oc.js`): primero todas las lecturas (marca POR LÍNEA `Historial_Movimientos/ing-<opId>-<idLinea>`, cada N° contra `Seguimiento_OC/<slug>`, cada ficha una vez, índice GTIN, catálogo, préstamos), después las escrituras; líneas agrupadas por ficha (tres lotes del mismo producto suman bien), un movimiento por línea con `SAR_Mov.registrar` e id `ing-<opId>-<idLinea>`. El `opId` y la lista se guardan en el equipo y se borran solo al confirmar o encolar: un doble clic, un corte o recargar no duplican. Tope 50 líneas. En la devolución la marca es el retorno anotado en el préstamo (`retornos[].op` = `<opId>-<idLinea>-0`) y el movimiento lo registra 4.338 con `movId` `ing-<opId>-<idLinea>-<préstamo>`.
- **Correcciones B.A. 11-12 (v21.310):** `idLinea` = el id que la pantalla da a cada línea (ya no se borra al armar) o, sin él, uno derivado del contenido sin la cantidad (`idsLinea`): tras un corte, quitar una línea ya no corre las posiciones (no se re-suma un préstamo) y agregar un producto a la misma recepción graba solo las líneas sin marca (`yaEstaban` en el resultado; la pantalla avisa cuáles ya estaban). Un mismo GTIN en dos productos distintos de una recepción se rechaza en `validar` (`gtinRepetidos`). Una ficha nueva cuyo nombre contiene la primera palabra de un controlado existente (p. ej. MORFINA 10MG AMPOLLA) exige administrador (`controladoParecido`, `sar/controlado`). Si `ing_<producto>__<bodega>` está en CUARENTENA (u ocupado por otro nombre), la ficha nueva usa `<id>__2`, `__3`… (determinista).
- **OC cargada → bloqueo** dentro de la transacción con «Recibir por la OC»; excepción solo superadmin con motivo (queda en `excepcionOC`).
- **Fichas por nombre normalizado** (sin tildes ni mayúsculas, también nombres anteriores) y bodega; sin lista en memoria se lee Insumos. Una ficha en CUARENTENA no recibe.
- **Controlados:** solo administradores (`admin`, `administrador`, `global`, `superadmin`): no existe un rol de químico farmacéutico. Pendiente: crear ese rol si el usuario lo pide.
- **Pistola** (`#ingreso-pistola`, con `SAR_LectorCodigos.montar` y la cámara como secundaria): orden sin AIM → GS1 (01)+(17)+(10) → GTIN válido → folio BUL/UNI → código interno. Un GTIN nuevo se asocia al agregar el producto: `Contadores/gtin-<14>` + `Catalogo_Productos.gtins`/`gtinsPlano`, creado en la misma transacción; si apunta a otro producto, se detiene y no se sobrescribe. **`folioDe` corregido** (bultos.js): la lectura completa debe ser el folio (antes 10 dígitos en cualquier parte pasaban por BUL). Pendiente: asociar códigos del proveedor (Code 39), hoy solo se avisa.
- **Vencimiento MM/AAAA** → AAAA-MM-<último día>; día opcional; < 90 días aviso, ≤ 30 pide motivo, vencido se rechaza. Cantidad parte vacía, sueltas en 0, unidades por caja recordadas por producto. Entre productos quedan motivo, encabezado, proveedor y destino.
- **Control al recibir:** «Todo conforme» por defecto; si algo falla se pide el reparo y queda en el movimiento (`controlRecepcion`); el stock entra igual. **La cuarentena por lote (ficha `<id>__cuar`) quedó pendiente por decisión del usuario (11-12).** La casilla de cadena de frío solo aparece si la ficha dice que es refrigerada (hoy ningún producto tiene ese dato).
- **Sin internet:** la recepción completa va a la cola como `ingreso-lote` con su mismo `opId` (la cola antigua `ingreso` sigue). La donación necesita internet para subir el acta.
- Se quitó el aviso «Filtros Actualizados» en esta vista, la meta diaria falsa de 85 % y el escáner que pegaba el código como nombre; la vista abre arriba (el título no queda bajo la barra).
- `tools/verificar.js --con-internet` (la prueba de conexión de la cola se bloqueaba y todo quedaba «en cola»). Sin reglas nuevas de Firestore (Contadores, Catalogo_Productos, Historial `ing-…` e Insumos ya estaban abiertos al personal).
- Pruebas: `tests/ingresos-sin-oc.js` (22, +5 de B.A. 11-12; las de folioDe, GS1, corte + nuevo clic, línea 3 que falla, tres lotes, tildes, OC cargada, GTIN de otro producto y devolución fallaban contra v21.294).

### 4.344 Ubicar y ubicaciones con etiquetas (muebles, estantes, repisas, cajones, bandejas y espacios) (v21.309)
- **Pedido (11-12):** en Enfermería hay muebles con insumos que no son bodegas; etiquetarlos con código de barras, definir repisas, bandejas y espacios editables con etiqueta automática (también en bodegas), y un menú «Ubicar» para el teléfono: leer el mueble, leer productos, «Ubicar». Hoy lo de los muebles no figura en el stock.
- **Ubicaciones (`ubicaciones.js`, Bodegas → «Ubicaciones y etiquetas»):** árbol Contenedor (Mueble M / Estante E) → Repisa R / Cajón C → Bandeja B → Espacio E. Código estable `ENF-M01-R2-B3-E1`; nunca pisa un código existente (los antiguos `BS-A01` conviven) y no reutiliza números archivados. `Bodegas/{id}/Ubicaciones/{código}` con `{codigo, tipo, nombre, padre, ruta, nivelTipo, orden, archivada}` (+ `activo`, `modelo: 'arbol'`; la sección antigua de estantes los ignora). Quitar = archivar con sus hijos. Prefijos reservados BUL, UNI, SAR, PI, MP y los que empiezan con número (también en la sección antigua). Zona «Enfermería» = bodega `zona-enfermeria`, tipo `uso`, `stockObligatorio: false`, prefijo ENF.
- **Etiquetas:** Zebra 100×60 con jsPDF, misma estructura que la de bulto, todo en negrita ≥ 7 pt: ruta legible grande, código grande, Code 128 B con guion, módulo entero de la impresora (2–5 puntos) y ≥ 10 módulos libres por lado (usa 98 mm: la zona libre es papel). Sin QR (pistola láser 1D). Una, un contenedor con todos sus hijos, o las marcadas; vista previa antes del PDF.
- **Ubicar (`ubicar.js`, Movimientos → Ubicar y acceso del teléfono «Ubicar»):** ubicación fija arriba (leer otra la cambia; avisa si hay lista). Producto por BUL/UNI o por código/búsqueda (origen FEFO entre todas las bodegas con stock, o «No estaba en el stock»). Cada línea en su transacción: traspaso TRA (un folio por operación) con `ubicacion`/`ubicacionRuta`; si ya estaba en esa bodega, movimiento informativo `UBICACION` (nuevo en el catálogo); «No estaba» = `REGULARIZACION` (REG, espejo `Contadores/reg-…`) donde lo ratificado (stock del lote en la bodega menos lo ya ubicado) no suma. Asignación con id fijo por bodega+código+ficha+lote. Idempotencia: `opId` en localStorage + id de línea → `Historial_Movimientos/ubic-<opId>-<línea>`. Controlados: solo administradores. Ficha del producto y Existencias muestran la ubicación.
- **Lector:** reconoce la ubicación antes que otros tipos (con o sin guion, sin AIM, QR `#u/…`); en otras pantallas avisa que es una ubicación. La cámara acepta ubicaciones y, en Ubicar, cualquier código.
- **Reglas:** sin colecciones nuevas ni cambios en `firestore.rules`. Pruebas: `tests/ubicar.js` (13).

### 4.345 Recibir otra guía con la OC cerrada (v21.308)
Pedido del usuario (11-12): una orden recibida por partes en varias guías quedó cerrada (o completa), y después llegó otra guía de la misma orden; al procesarla el Visor no lo dejaba («la orden ya está cerrada»). Qué bloqueaba: (1) `bannerSiguiente` no mostraba ningún botón de recepción con la orden cerrada (devolvía vacío) ni con todo recibido y la recepción conforme hecha; (2) la ventana ponía `max = pendiente` y rechazaba «no supere lo pendiente»; (3) la transacción de `recepcionConStock` lanzaba «solo quedan 0 por recibir». No hay cierre automático: «cerrada» es el cierre manual del administrador y «Recibida completa» es un estado calculado.
- **Botón «Recibir otra guía»** (operador y administrador) en el aviso de siguiente paso cuando la orden está cerrada (salvo las históricas) o no le queda nada pendiente. Abre la **misma** ventana de recepción (lectura de guía, lotes, cajas/BUL, ingreso a stock con `SAR_Mov.registrar` en la misma transacción, recepción conforme ofrecida al terminar) con un aviso arriba; **no reabre la orden**: el campo `cerrada` no se toca y «Recibida completa» se sigue calculando igual.
- **N° de guía obligatorio** y la recepción queda en `recepciones[]` con `adicional: true`, `conOrden: 'cerrada'|'completa'` y su guía. **Idempotente:** si alguna recepción vigente de la orden ya tiene ese N° de guía, la transacción se aborta sin tocar stock («ya se recibió en esta orden (REC-…)»); el reintento con el mismo REC ya estaba cubierto (v21.230). Sin internet no se encola: se pide hacerlo con conexión.
- **Recibido de más:** se permite, pero queda `deMas: [{ descripcion, columna, pedido, recibidoAntes, llega, deMas }]` en la recepción y en el evento, el resumen de la ventana muestra «N de más», y la orden muestra la discrepancia «Llegó de más» (recibido > pedido) que ya existía. No se esconde.
- **Bitácora:** evento `ESTADO` «Guía N° X recibida con la orden cerrada (REC-…)» (+ detalle de lo recibido de más), escrito en la misma transacción, además del evento `RECEPCION` de siempre.
- Pruebas: `tests/oc-guia-adicional.js` (fsmem: suma stock una vez, reintento con el mismo REC y con REC nuevo no duplica, la OC sigue cerrada, discrepancia de más registrada, la recepción normal sigue bloqueando el exceso).

### 4.346 Punto de uso: contar ubicación, consumo y reposición (fase 1) (v21.311)
Pedido del usuario (11-12): contar lo que queda en una ubicación de cualquier lugar (no solo bodegas: «mueble, puerta A o B, estante 1 o 2, en la estación de enfermería»), que lo que falta quede como consumo y se pida lo que falta para volver al máximo; y que lo que llega se deje en su lugar pistoleando ubicación y producto.
- **Zonas de uso con nombre libre** (`ubicaciones.js` `crearZona`): formulario «Nueva zona de uso» en Bodegas → Ubicaciones y etiquetas (admin). Es una bodega `type: 'uso'` con su propio stock, prefijo libre y `abasteceId/abasteceNombre` (por defecto la Bodega Transitoria). Niveles nuevos **Puerta** (código `P1`, nombre «Puerta A») y **Estante** dentro de mueble o puerta (`S1`); los códigos existentes no cambian y el lector reconoce los nuevos con y sin guion.
- **Máximo por producto y ubicación**: `Asignaciones_Ubicacion/mx_<bodega>__<código>__<insumoId>` (modelo `maximo`, sin cantidad ni lote: los lectores existentes lo ignoran). Ubicar lo fija en la misma tx (lo cargado, o lo escrito en «Máximo aquí»); también se edita en la revisión del conteo. Sin colección nueva: **no cambian las reglas**.
- **Contar y reponer** (Movimientos → «Contar y reponer»; teléfono: menú y acceso «Contar y reponer»; `punto-de-uso.js`). Contar: leer ubicación → productos sin mostrar lo esperado → pistolear suma 1 o escribir; lo no esperado se agrega → «Revisar» (esperado/contado/diferencia, motivo, máximo) → «Confirmar». Cada producto en su tx con id fijo (`pdu-<opId>-<producto>`): faltante → **CONSUMO_UBICACION** (clase consumo, en `CONSUMO_MAS`, destino CONSUMO) por lote FEFO de la ubicación, baja ficha y Asignación juntas; motivo «Vencido» → DESCARTE_VENCIDO y «Pérdida» → merma_inventario (MERMA, no consumo). Sobrante → solicitud de ajuste pendiente (Solicitudes_Ajuste, la aprueba el superadministrador como siempre), sin tocar stock.
- **Reposición**: UNA solicitud NUEVA por zona y día (`Solicitudes_Insumos/PDU-<ZONA>-<AAAAMMDD>`, `origen: 'punto-de-uso'`, `zonaId`), líneas con `ubicacionId` y cantidad = máximo − contado − lo ya pedido y no repuesto. Lleva `conteo.items` como la transitoria pero con `conteo.estado: 'aplicado'` (el consumo ya se descontó: «Aceptar inventario» no vuelve a descontar). Bodega la procesa como una solicitud normal.
- **Reponer** (cambio del usuario al punto 6: no se ubica solo): lo despachado de esa solicitud queda «por reponer» en su ubicación; quien lo deja lee la ubicación (ve lo pendiente), lee el producto (debe ser el producto y lote despachado; si no, avisa y no deja), cantidad → «Reponer»: `SAR_Ubicar.ubicarLinea` con `reponer` registra el movimiento (UBICACION o traspaso según dónde esté el stock), suma la Asignación y cierra `lineas[i].repuesto[grupo]` en la misma tx; idempotente (`ubic-<opId>-<línea>`). Exige que la solicitud esté «Recibida» en la zona.
- Pruebas: `tests/punto-de-uso.js`.
- **Fase 2**: hecha en 4.355 (salvo auto-aceptar por ubicación, que sigue pendiente).

### 4.347 Ubicar y Contar en escritorio: dos columnas (v21.312)
Pedido del usuario (11-12): «Ubicar» está pensado para el teléfono; en la web debe ir acorde a los espacios disponibles (en escritorio todo iba en una columna de ~700 px y sobraba la mitad derecha). Solo presentación (CSS + dos contenedores `.ubr-izq`/`.ubr-der` en `ubicar.js` y `punto-de-uso.js`; ids y lógica intactos).
- **≥1024 px**: `#view-ubicar` y `#view-punto-uso` a ancho completo con dos columnas. Izquierda: paso 1 (ubicación fija, sticky) y paso 2 (producto). Derecha: el botón principal (Ubicar / Revisar / Confirmar / Reponer) con su total, fijo arriba (`position: sticky`), y debajo la lista o el resumen.
- **Cámara**: en escritorio se oculta el botón grande «Abrir cámara» (queda el «Cámara» del campo de lectura, que ya la abre). En teléfono (<1024 px) todo queda igual (`display: contents` en los contenedores; barra inferior fija como antes).
### 4.348 Unidad al pedir y etiquetas al entregar (v21.314)
Pedido del usuario: «1 guante» es ambiguo (¿un par o una caja?) y muchos productos con stock aún no tienen etiqueta; se quiere etiquetarlos en las operaciones de entrega, sin ir a Bultos y etiquetas.
- **Al pedir** (`solicitar.html`, `solicitudes-insumos.js`): cada línea elige **Unidades** o **Cajas** y muestra la equivalencia con las u/caja de la ficha (`Insumos.unidadesPorCaja`, publicada en el catálogo público como `pc`). `cantidad` sigue en **unidades** (reparto y stock no cambian); con cajas la línea guarda además `unidad: 'caja'`, `cajas` y `porCaja`. Sin u/caja en la ficha, `cantidad` = cajas y bodega decide lo entregado. Al procesar se ve «Pide 1 caja = N u. (N u./caja)».
- **Al entregar** (Solicitudes recibidas tras «Confirmar entrega», Actas de entrega tras confirmar, Transferencias tras mover; `etiquetas-entrega.js`): ventana «¿Cómo va empacado?» (cajas, u/caja, interiores por caja y sus u., propuestas desde la ficha) y «Imprimir etiquetas», que abre el editor de Bultos (`SAR_Bultos.etiquetar`) **prellenado**: producto, lote, vencimiento, fecha, empaque, destino como bodega y «documento · origen → destino» en la línea de origen. Mismo diseño 100×60 en negrita.
- **El stock no se toca** en ese apartado: solo se crean etiquetas. Si se corrige el lote o el vencimiento, se usa el flujo de 4.324 (C4): las etiquetas se crean con el lote del sistema y se corrigen con `reasignarLote` (ficha + `REASIGNA_LOTE` delta 0 en la misma transacción, con sus resguardos: reservas por actas, cuarentena, cambio en otro equipo). Si falla, las etiquetas quedan con el lote del sistema y se avisa. Las correcciones de cantidad van por su vía (corrección de 12 h o Ajustes).
- **No duplicar**: si el producto y lote ya tiene etiqueta activa (caja no vacía ni anulada) o la entrega se hizo pistoleando cajas, se lista como «Ya tiene etiqueta» y no se crea otra.
- Las etiquetas se ligan a la ficha donde quedó el stock (destino en solicitudes y transferencias; origen en actas, que salen a otro centro).
- Reglas de Firestore: sin cambios (campos nuevos dentro de `lineas`; etiquetas en `Contadores` como siempre).
- Pruebas: `tests/etiquetas-entrega.js`.

### 4.349 Ubicar y Contar: sin aviso falso «No pude leer el stock» (v21.313)
Al abrir el Visor, Ubicar y Contar y reponer leían todo `Insumos` (getDocs de 5000) al cargar el script, antes de terminar el inicio de sesión (la cabecera decía «Rol No Definido»): Firestore lo rechazaba y salían dos avisos «Sin datos · No pude leer el stock». Ahora usan `window.globalInventorySnapshots` (el inventario en vivo que el Visor ya mantiene; además ahorra lecturas), leen de Firestore solo si aún no llegó y hay sesión iniciada, y el aviso solo aparece con sesión iniciada. Texto de ayuda de Contar: «usa la cámara».

### 4.350 Manual dentro del Visor (v21.315, integrado sobre v21.317)
Pedido del usuario: «todas estas nuevas funcionalidades… hay que generar un manual con screenshot de paso a paso, para que quien ocupe el sistema pueda recurrir a esos manuales y entender cada una de las funcionalidades»; decidió que vaya DENTRO DEL VISOR.
- **Menú «Manual»** (`#menu-manual`, `data-target="view-manual"`, en «Más opciones» junto a Licencias y Directorio) → `#view-manual`: índice de 10 guías y cada guía con pasos numerados y una captura por paso («Imagen con datos de ejemplo»). El «?» de la cabecera (`#btn-ayuda`, antes sin función) abre la guía de la pantalla actual, o el índice si esa pantalla no tiene. Además, un botón discreto «¿Cómo se usa?» aparece arriba de cada vista con guía.
- **Contenido** en `manual/guias.js` (solo datos: id, título, resumen, `vistas`, pasos con texto corto e imagen; `img390` para la captura de teléfono). Código en `manual/manual.js` (`window.SAR_Manual`) y `manual/manual.css`. Todo texto se escapa con `esc()`. Solo lectura.
- **Guías:** Ingresos sin OC (4.337), Regularización (4.328–4.330), Ubicaciones y etiquetas (4.344, 4.346), Ubicar (4.344, 4.351; en teléfono), Contar y reponer (4.346, 4.351; en teléfono), Préstamos otorgados (4.338), Existencias por lote/OC y llegadas (4.339), Recibir otra guía (4.345), Unidad al pedir y etiquetas al entregar (4.348), Etiqueta con fecha de recepción (4.343).
- **Capturas:** `manual/img/*.webp` (≤ 120 KB c/u), generadas con `tools/manual-capturas.js` (`--capturar` corre `tools/verificar.js` con `tests/fixtures/pasos/manual-*.json` y los pasos ya existentes; `--convertir` las pasa a webp con ImageMagick). No van en el precache del SW (`loading="lazy"`, se piden al abrir la guía); sí `manual/guias.js`, `manual.js` y `manual.css`. Fixture nuevo: `catalogo-publico` en `Solicitudes_Insumos` (para `solicitar.html`).
- **Regla:** toda función nueva agrega o actualiza su guía (AGENTS.md, sección 4, punto 7). Sin reglas de Firestore ni colecciones nuevas.

### 4.351 Ubicar: conteo opcional antes de dejar (v21.316)
Pedido del usuario: quien va por iniciativa propia a dejar un producto puede, en ese momento, contar lo que hay, pero como opción; en «Contar y reponer» contar sigue siendo obligatorio.
- **Ubicar** (`ubicar.js`): si el producto leído ya está ubicado en esa ubicación con máximo, la línea muestra «Este lugar debe tener {máximo} · según el sistema hay {esperado} · ¿Cuántas hay ahora antes de dejar? (opcional)». Se ofrece una vez por producto y operación (en la primera línea sin ubicar de ese producto).
- **Vacío** = Ubicar funciona como antes. **Lleno** = al «Ubicar», por línea: primero el conteo con `SAR_PuntoUso.confirmarLinea` (la misma transacción de Contar: faltante → `CONSUMO_UBICACION` FEFO con motivo Consumo, baja ficha y Asignación; sobrante → `Solicitudes_Ajuste` pendiente sin tocar stock; relee y si «la ubicación cambió» no cuenta ni ubica, limpia el conteo y recarga lo esperado), **sin** solicitud de reposición (justo se está reponiendo); después ubica lo que deja.
- Idempotente: ids `pdu-ubc-<opId de Ubicar>-<producto>` en `Historial_Movimientos` / `Solicitudes_Ajuste` y `est.conteos` en el estado local; un corte, un error al ubicar o el estado local perdido no duplican el consumo.
- **Contar y reponer** (`punto-de-uso.js`): «Revisar» queda deshabilitado (y avisa) mientras falte contar algún producto; `confirmar` rechaza filas sin conteo (antes un vacío se tomaba como 0 y consumía todo). Para «no hay» se escribe 0.
- Reglas de Firestore: sin cambios. Pruebas: `tests/ubicar.js` (sin conteo, conteo menor, conteo mayor, ubicación cambió, reintento, obligatorio en Contar).

### 4.352 Asistente de ubicaciones y etiqueta con QR (v21.320)
Pedido del usuario: al crear las ubicaciones, que el sistema pregunte qué es (mueble, puertas, repisas, gavetas, estantes con bandejas, muebles superiores), proponga la fórmula de nombres con letras y números, y que la etiqueta lleve el nombre del lugar en grande, el logo, el código de barras y el QR.
- **Asistente para crear** (`ubicaciones.js`, botón principal de Bodegas → «Ubicaciones y etiquetas»; el editor queda como «Agregar a mano»): una pantalla por paso con opciones grandes (390 y escritorio): ¿Qué es? (mueble bajo, mueble superior/aéreo, estante con bandejas, cajonera/gavetas, otro) → nombre del lugar (sugerido «Mueble bajo N») → puertas 0–4 (y «todas iguales por dentro» o un paso por puerta) → repisas, bandejas por repisa, espacios por bandeja, cajones y divisiones por cajón. Estante: niveles y bandejas por nivel. Cajonera: gavetas y divisiones. Último paso: fórmula, ejemplo con su código, árbol completo y cantidad de etiquetas; «Crear y ver etiquetas» crea todo de una vez y abre la vista previa. Antes de escribir relee y rechaza si alguien creó esos códigos mientras tanto.
- **Fórmula** (`FORMULA`, `planAsistente`, puro): Puerta 1, 2 (P1, P2) · Repisa A, B (RA, RB) · Bandeja 1, 2 (B1) · Gaveta/Cajón 1, 2 (C1) · Espacio 1, 2 (E1). Espacios con número y no con letra minúscula: la pistola y el Code 128 no distinguen «a» de «A». Las palabras se cambian (Nivel en vez de Repisa…) y las repisas pueden ir con número; las letras del código quedan fijas. Ejemplo: «Mueble bajo 1 · Puerta 2 · Repisa B · Bandeja 3» → `ENF-M01-P2-RB-B3`. Lo creado lleva `formula: 2` y el padre `repisasLetra`, así «Agregar» a mano continúa la misma fórmula (Repisa C, RC). Un cajón puede dividirse en espacios (`C1-E2`). Máximo 26 repisas con letra y 400 ubicaciones por vez. Lo quitado se archiva, como antes.
- **Compatibilidad**: los códigos y nombres existentes no cambian (R2, «Puerta A» de 4.346); `parseCodigo` acepta además `R[A-Z]` con y sin guion, AIM y QR `#u/bodega/código`. `nomenclaturas.js` actualizado.
- **Etiqueta 100×60** (`disenoEtiqueta`, el mismo cálculo para PDF y vista previa en unidades cqw): logo y tipo arriba, NOMBRE DEL LUGAR en grande (24→11 pt, hasta 2 líneas cortando en « · »; si no queda ≥ 16 pt, lo de arriba pasa a la ruta corta), ruta corta (zona y contexto, 8 pt), código en texto, QR 21 mm a la derecha (contenido `https://sarinventario.web.app/#u/<bodega>/<código>`, librería qrcode-generator de `bultos.js`) y Code 128 a todo el ancho abajo con ≥ 10 módulos libres; el texto no entra en la columna del QR y el QR termina 4 mm antes de las barras. Todo en negrita ≥ 7 pt.
- **Medidas** opcionales por nodo `medidas: {ancho, alto, fondo}` en cm (null = vacío; para el futuro análisis por fotos), editables en el editor manual («Medidas»).
- Reglas de Firestore: sin cambios. Pruebas: `tests/ubicar.js` (fórmula y códigos de puertas, repisas A/B, bandejas, gavetas, mueble superior, estante; cantidad de etiquetas; lector con códigos viejos y nuevos; etiqueta con QR sin pisar barras). Guía «Ubicaciones y etiquetas» actualizada.

### 4.353 Versión del sitio en la barra lateral (v21.319)
Pedido del usuario: «que en la barra lateral, en algún apartado, aparezca la versión del sitio». Se muestra «Versión 21.xxx» al pie del recuadro «Estado Red SAR». Se lee del `?v=` de los archivos cargados (el mismo número de `CACHE_NAME` en sw.js), así que no hay que mantenerla a mano; queda también en `window.SAR_VERSION`. Si el número no coincide con el último publicado, falta Ctrl+F5.

### 4.354 Equipo de agentes en el Visor (organigrama y hoja para pedir); agente Irene (v21.321)
Pedido del usuario: «el manual tenga un agente… todos los agentes… tienen que tener un nombre… un organigrama, algo en vivo que me diga los trabajadores, los agentes, qué hace cada uno y las últimas tareas… solo para el superadministrador… una hoja que me ayude cuando esté pidiendo cosas».
- **Irene** (`.claude/agents/irene.md`, sonnet, Baker Street): mantiene `manual/guias.js` y sus capturas al día y vigila que el texto sea de bodega y corto.
- **Datos:** `tools/equipo-json.js` genera `agentes/equipo.json` desde `.claude/agents/*.md`, `docs/EQUIPO_AGENTES.md` (equipo y personaje) y `docs/BITACORA_AGENTES.json` (últimas tareas). Se publica (sin secretos); `tools/` y `.claude/` siguen sin publicarse. No está en el precache y el service worker no lo intercepta (siempre en vivo). Al publicar, la sesión principal agrega a la bitácora una línea por agente y corre el generador (AGENTS.md, sección 4, punto 8); `tools/guardian.js` (chequeo j) avisa si está desactualizado.
- **Vista «Equipo de agentes»** (`equipo-agentes.js`, `#view-equipo-agentes`, menú sobre Configuración): solo superadmin (`solo-superadmin` + bloqueo en el router, como Fotos). Organigrama por equipos (Wiggins arriba; coordinadores; fiscalizadores Sherlock → Lestrade → Watson; apoyo Hudson e Irene), tarjeta por agente con rol, «pídele cuando…», modelo y 3 últimas tareas; buscador «¿Qué necesitas?»; se actualiza al abrir, con el botón y cada 60 s. Todo dato se escapa.
- **Hoja para pedir:** «Imprimir hoja» abre una hoja A4 (Agente · Qué hace · Pídele cuando… · Ejemplo de pedido) agrupada por equipo.
- Reglas de Firestore: sin cambios; no lee ni escribe datos.

### 4.356 Contenido habitual en etiqueta de ubicación; limpieza de versión y precache (v21.323)
Pedido del usuario: «que sea como una opción dentro de la etiqueta». Cada ubicación puede llevar `contenido` (texto corto opcional, máx. 40 caracteres, una línea; ej. «Gasas y apósitos»).
- **Dónde se escribe:** en cada fila del editor manual (se guarda al salir del campo, con `merge`) y en el último paso del asistente («Contenido habitual (opcional)», por ubicación; solo lo escrito se guarda).
- **Etiqueta 100×60** (PDF y vista previa, mismo `disenoEtiqueta`): negrita 7,5 pt bajo la ruta corta, solo si hay texto; si no cabe en los 68 mm de la columna se recorta con «…». Barras, QR y nombre no se mueven; con contenido el código baja a máx. 10 pt para dejarle su línea. Prueba en `tests/ubicar.js`.
- **Limpieza:** `APP_VERSION` y `excelUtils.js?v=` de `index.html` quedaban en 20.11 (forzaba un cache busting viejo); ahora usan el número publicado (21.323), igual que `CACHE_NAME`. Se quitaron del precache de `sw.js` las entradas repetidas (`alias-insumos.js`, `toma-conciliacion.js`, el SDK de íconos); el guardián ya no muestra el AVISO heredado.
- Reglas de Firestore: sin cambios (campo nuevo en un documento de `Bodegas/{id}/Ubicaciones` ya cubierto).

### 4.357 Editor de etiquetas actualiza nombre y u/caja del producto (v21.325)
Pedido del usuario (12-12): si al etiquetar (editor de Bultos, también el que se abre al entregar) se detecta un dato mal tipeado del producto, que se corrija en la ficha; «lo único que no podemos hacer ahí es el stock».
- **Qué se corrige:** nombre del producto y unidades por caja grande (`unidadesPorCaja`). No existe campo de «u. por caja interior» en la ficha (solo en la etiqueta), por lo que esa no se guarda. Lote y vencimiento siguen por REASIGNA_LOTE (4.324 C4, 4.348).
- **Cómo:** `SAR_Bultos.actualizarFichaProducto` (una transacción): actualiza `name` (+ `nombresAnteriores`, igual que la edición de Existencias, así los ingresos viejos siguen apuntando al producto) y `unidadesPorCaja` en las fichas `Insumos` con ese nombre de **todas las bodegas**, y `descripcion` en `Catalogo_Productos` si existe. La edición de producto de Existencias solo renombra su propio documento; aquí se propaga porque el aviso al usuario es «cambia el nombre en todas las bodegas». Nunca toca `quantity` ni `batches`.
- **Quién:** solo admin/operador (el campo «Nombre del producto» ni aparece para otros roles). Confirmación: «Esto cambia el nombre en todas las bodegas» con antes → después; Cancelar no cambia nada (ni etiquetas).
- **Duplicados:** si el nombre nuevo (sin tildes ni mayúsculas) ya es de otro producto, se avisa y no se guarda; se remite a «Revisar productos parecidos». Un cambio de solo mayúsculas/espacios del mismo producto sí se permite.
- **U/caja sugerida:** el valor autosugerido por la descripción («caja x 100») no cuenta como corrección de la ficha hasta que el usuario lo escribe.
- **Historial:** `EDITA_FICHA` (delta 0, efecto INFO, «Ficha del producto corregida (sin cambio de stock)») con antes/después; visible en Movimientos y Vida del producto.
- Prueba: `tests/etiquetas-entrega.js` (cambio sin tocar stock y en 2 bodegas; duplicado rechazado; cancelar; rol). Reglas de Firestore: sin cambios.
- La vida del producto y la ficha también buscan el historial por `nombresAnteriores`, así que al corregir un nombre no se pierde lo registrado con el nombre antiguo.

### 4.355 Punto de uso fase 2: salidas bajan la Asignación, «ubicado sin respaldo», sobrante aprobado y reconteo (v21.326)
Fase 2 de 4.346 (pedido del usuario). Auto-aceptar por ubicación queda fuera.
- **Función común** en `ubicar.js` (`SAR_Ubicar`): `idsAsignaciones` (consulta FUERA de la tx: Firestore no consulta dentro), `leerAsignacionesTx` (fase de lectura), `planBajaAsignacion` (puro) y `bajarAsignacionesTx` (fase de escritura). Por cada lote que sale: primero la ubicación que indicó el usuario (`marca.ubicacion` / ítem `ubicacion`); si no indicó, **solo en zonas de uso** (`Bodegas.type` `uso`/`stock_turno`: todo su stock está ubicado) la asignación de ese lote que vence antes y después las demás. **En bodegas normales** (parte del stock sin ubicar) baja solo la ubicación indicada (ajuste de B.A.: si no, una salida del estante general generaba sobrantes falsos; hoy ninguna operación la indica, el parámetro queda listo); **nunca más de lo asignado** (lo que sobra salió de stock sin ubicar; la asignación queda en 0, nunca negativa). El movimiento guarda `ubicaciones: [{codigo, ruta, lote, q}]`.
- **Dónde se aplica (misma transacción que stock + historial):** actas de entrega y préstamos otorgados (`actas-entrega.js`, también la confirmación con reserva: baja lo reservado + lo nuevo), transferencias y solicitudes (`SAR_Traspaso.moverUno` / `salidaUno`, que usan Transferencias, Solicitudes y la reposición), y ajustes negativos / merma / conteo con resta (`ejecutarAjusteDirecto` en `script.js`). Idempotencia heredada de cada flujo (un reintento con el mismo id de movimiento no vuelve a bajar). Devoluciones y anulaciones que reingresan stock NO recrean la asignación (queda como stock sin ubicar).
- **Sobrante pendiente** (ajuste de B.A.): mientras una ubicación + producto tenga un sobrante de punto de uso sin aprobar, contarlo de nuevo se rechaza («hay un sobrante esperando aprobación de admin»; la tx relee la solicitud), así no se suma dos veces al aprobar.
- **Sobrante aprobado**: si la `Solicitudes_Ajuste` viene de punto de uso (`origen`, `ubicacion`, `bodegaId`; ahora guarda `ubicacionRuta`), al aprobarla se suma a la asignación de esa ubicación y del lote al que entró el ajuste, en la misma tx (`leerSobranteTx` / `sumarSobranteTx`).
- **«Ubicado sin respaldo»** (`SAR_Ubicar.sinRespaldo`, puro, solo lectura): por ficha y lote, la suma de asignaciones supera el stock del lote (lo reservado por actas sin confirmar cuenta como respaldo). Aviso al leer la ubicación en «Contar y reponer» y en la ficha del producto («Dónde está y por lote»). No corrige nada.
- **«Pedir reconteo»** en la solicitud borrador de la zona (Solicitudes recibidas, estado NUEVA, `origen: 'punto-de-uso'`): `SAR_PuntoUso.pedirReconteo` marca `reconteo: {estado: 'pedido', ubicaciones, por, en, nota}` y un paso en `historial`; NO toca stock. Al leer esa ubicación en «Contar y reponer» aparece el aviso; al confirmar un nuevo conteo de ella la reposición la saca de la lista y, sin pendientes, queda `estado: 'hecho'`. (Solo se cierra en la solicitud del día que se actualiza.)
- Reglas de Firestore: **sin cambios** (`Asignaciones_Ubicacion` y `Solicitudes_Insumos` ya las escribe el staff). Sin colecciones ni códigos nuevos.
- Pruebas: `tests/punto-de-uso.js` (acta desde zona, bodega normal sin ubicación no baja, recuento bloqueado con sobrante pendiente, varias ubicaciones FEFO, salida mayor que lo asignado, sin respaldo, sobrante aprobado, reconteo sin stock, reintento idempotente). Guía «Contar y reponer» actualizada.

### 4.358 Regularización sin duplicados (auditoría B.A.) (v21.327)
B.A. auditó `regularizacion-ingresos.js` con simulación (8 hallazgos); la corrección la hizo la sesión. Pruebas: `tests/regularizacion.js` (7 nuevas, fallan con el código anterior).
- **Reintento / respuesta cortada (DUPLICA):** id de operación (`opReg`) que nace al abrir el formulario, queda en `sessionStorage` y se renueva solo al limpiar tras guardar. La transacción lee primero `Contadores/regop-<id>`: si existe, devuelve lo ya guardado sin escribir («Ya estaba guardada como REG-…, no se volvió a sumar»); si no, lo escribe en la misma tx que stock + historial + REG.
- **Misma caja dos veces / lote con BUL de la OC (DUPLICA):** antes de reservar folios, si el lote ya tiene etiquetas activas y lo contado da excedente, se pregunta «Este lote ya tiene N u. etiquetadas (BUL-…). ¿Es stock adicional?»; Cancelar no escribe nada.
- **Lote escrito distinto (DUPLICA):** el contexto del formulario usa el nombre del lote existente si coincide canónico («ab 123» → AB-123, `loteExistenteCanonico`) y la tx vuelve a comparar con `canonLote` contra la ficha y escribe el nombre existente (ficha, etiquetas, REG, movimiento). Lo ya etiquetado también se suma por lote canónico. Un lote solo parecido (aviso de tipeo) ya no solo avisa: pide confirmar «¿Es otro lote?».
- **Lo ya etiquetado (INCONSISTENTE):** se consulta por producto (`tipo == bulto` + `insumoId`, y por `nombre` para etiquetas antiguas sin insumoId), no con `listar(5000)`. Solo igualdades: sin índice compuesto.
- **Recientes (NO CUMPLE):** `orderBy('creadoEnISO','desc')` + `limit(40)`. **Índice nuevo** en `firestore.indexes.json`: `Contadores` (`tipo` ASC, `creadoEnISO` DESC). Hay que desplegarlo (`firebase deploy --only firestore:indexes`); mientras no exista, se usa la consulta antigua.
- **Anular REG hecha desde Ubicar (NO CUMPLE):** `origen: 'ubicar'` sin etiquetas se puede anular: revierte solo el excedente y, en la misma tx, baja la asignación de esa ubicación y lote (lo contado ahí, nunca bajo 0) con la función común `SAR_Ubicar.idsAsignaciones / leerAsignacionesTx / bajarAsignacionesTx` (4.355); el movimiento guarda `ubicaciones`. Ubicar ahora guarda en la REG `bodegaId` y `movId` (el inverso apunta a ese movimiento con `revierteA`).
- **Vencimiento (INCONSISTENTE):** «sin vencimiento» nunca escribe N/A sobre una fecha (la etiqueta toma la fecha del lote). Una fecha distinta a la del lote solo se guarda como rectificación confirmada («¿Rectificar el vencimiento del lote?»), registrada en `rectificaciones.vence {anterior, nuevo}` de la REG y del movimiento.
- **Ubicar vs Regularización (POSIBLE, pendiente):** criterio actual: Regularización ratifica contra `stock del lote − etiquetas activas`; Ubicar (`regularizar`) contra `stock del lote − asignado en ubicaciones`. No se cruzan porque una misma unidad puede estar etiquetada **y** ubicada (caja BUL puesta en un estante): restar ambas contaría dos veces y daría excedentes falsos. Queda pendiente un criterio común (p. ej. que la asignación registre los folios BUL que contiene) antes de que una considere lo ratificado por la otra.
- Reglas de Firestore: sin cambios (`Contadores` ya lo escribe el staff).

### 4.359 Confirmaciones en lote (velocidad, fase 1) (v21.330)
Pedido del usuario: ajustes, transferencias, recepciones y confirmación de solicitudes mucho más rápidos. Diagnóstico de Frankie: cada línea era una operación completa en serie (~8-10 viajes a Firestore por línea). Sin segundo plano todavía (fase 2).
- **`SAR_Traspaso.moverVarios / salidaVarios`** (`traspaso-bodegas.js`): fuera de la tx, en paralelo, fichas de origen, destino de cada línea (≥ 4 líneas a la misma bodega → una sola consulta de esa bodega, mismo criterio y orden que `buscarDestino`) y asignaciones (`idsAsignaciones` de todas las fichas a la vez). Luego **una transacción por lote de hasta 20 líneas**: todas las lecturas primero y en paralelo (fichas, destinos, solicitud, `idMov`, cajas, asignaciones, contador TRA), después las escrituras. Cada ficha, destino y solicitud se lee una vez por lote y las líneas se aplican **en orden sobre ese estado**: mismo stock, lotes, historial (tipos, campos, ids deterministas), marcas `movidos/recibidos/transito` y baja de asignaciones (4.355) en la misma tx que la versión línea por línea. Una misma caja en dos líneas va en lotes distintos.
- **Cada línea conserva sus validaciones** (cuarentena, stock, lote elegido, marca de la solicitud, idMov): la que no pasa no se aplica y no frena a las demás. Si un lote entero no se confirma, ninguna de sus líneas queda a medias: el resultado por línea dice `{ok, lote, loteCompleto, error}` y el reintento aplica solo lo que faltaba. Corte de red tras confirmar: si el movimiento existe, «ya hecho» (como v21.230).
- **Folio:** si no viene dado, uno solo para toda la operación (antes, uno por línea); las pantallas ya lo pasan dado. `moverUno` / `salidaUno` quedan como envoltorio de una línea (mismo contrato).
- **Pantallas:** Transferencias y Solicitudes (procesar, confirmar ingreso/entrega, recibido) usan el lote; barra real «k de N»; «Solicitud cerrada/procesada» se avisa antes de releer y se releen **solo las fichas tocadas** (`refrescarTocados`), no Insumos completo. Lo ya descontado en origen (regularización Aseo) sigue de a uno.
- **Recepción OC y anulación** (`seguimiento-oc.js`): búsqueda de fichas de todas las líneas a la vez y lecturas de la tx en paralelo. **Ajuste** (`script.js`): fecha de ingreso del lote y asignaciones a la vez; dentro de la tx, ficha, solicitud, idMov, contador AM y asignaciones a la vez (validaciones en el mismo orden). `leerAsignacionesTx` lee en paralelo.
- **Revisión B.A. (mismo resultado que en serie):** dos líneas del mismo producto con cajas van en lotes distintos (dos interiores de la misma caja grande bajaban la grande una sola vez); sin ficha en el destino, una línea con el mismo `codigoMP` que otra anterior se suma a la ficha nueva que creó esa (antes del arreglo creaba una segunda). Diferencias aceptadas: ante un corte o una carrera entre dos personas, cuáles líneas quedan pendientes depende del lote (no de la línea); el total de stock e historial es el mismo.
- **`SAR_Cola.hayConexion`:** un «sí» se recuerda 30 s; `navigator.onLine === false` responde al tiro (antes, ping de hasta 5 s por confirmación).
- Pruebas: `tests/confirmar-lote.js` (25 líneas = 2 tx, idempotencia, lote 2 que falla, corte de red, misma ficha dos veces = resultado en serie). Comparado con origin/main sobre los mismos datos: stock, historial y marcas idénticos. Con 25 líneas: antes 25 tx + ~70 consultas en serie (~230 viajes seguidos); después 2 tx y las consultas en paralelo (~10 viajes seguidos).

### 4.360 Excel del contable/disponible y Tendencias de consumo; agente Kripke (v21.329)
Pedido del usuario (12-12): descargar el contable y el disponible en Excel, mandar una copia semanal por correo (el correo se ve aparte) y ver la frecuencia de uso para proyectar compras por consumo.
- **Excel (Auditoría → Disponible):** «Excel contable y disponible» baja un `.xlsx` real (SheetJS ya cargado) con hojas **Contable** y **Disponible** (encabezados en español, filas por bodega, **subtotal por bodega** y **TOTAL** al pie) y, si hay datos, «Recepciones OC», «Por recibir» y «Por entregar». El CSV queda como opción secundaria («CSV disponible», «CSV contable»). El libro sale de una función pura, `window.SAR_Informes.libroSemanal(datos, XLSX)` → `{wb, hojas, resumen}` (`informes-excel.js`); `SAR_Saldos.datosInforme()` junta los datos. El envío semanal por correo usará ese mismo libro (pendiente, correo aparte).
- **Tendencias de consumo (menú Inventario; admin, operador y superadmin; enfermero no):** `tendencias-consumo.js`. Consumo = `SAR_Mov.consumoDe` (actas, solicitudes, bandejas, CONSUMO_UBICACION; restan retornos y anulaciones; mermas y préstamos no). Por producto y filtros bodega / zona / ubicación / período 30-60-90: total, promedio diario (total ÷ días del período), gráfico semanal (Chart.js) y **«dura en promedio X días»** por ubicación: desde una carga o reposición (UBICACION o traspaso con `ubicacion`; cargas a menos de 12 h son la misma) hasta el conteo que deja la ubicación en 0 (`CONSUMO_UBICACION` con `contado` 0, «se agotó») o la siguiente carga.
- **Proyección de compra:** sugerido = diario × horizonte (30/60/90, editable) + diario × días de seguridad (por defecto 7, editable) − disponible (saldo disponible de Auditoría, por bodega si se filtra) − en camino (OC abiertas por recibir, `SAR_Pendientes.datos().porRecibir`, cruzadas por ID de Mercado Público o nombre). Nunca negativo, redondeado hacia arriba. Tabla de todos los productos ordenable (por defecto cobertura = disponible ÷ diario, «sin consumo» al final) y exportable a Excel.
- **Lecturas:** `Historial_Movimientos` solo del período y de 13 tipos (`type in [...]` + `date >=`; fechas Timestamp y, aparte, ISO de escritores antiguos), más Insumos (3000) y OC por recibir; caché por sesión (el período más largo leído sirve a los más cortos; «Actualizar» la vacía). **Índice nuevo** en `firestore.indexes.json`: `Historial_Movimientos` (`type` ASC, `date` ASC); hay que desplegarlo (`firebase deploy --only firestore:indexes`). Mientras no exista se lee solo por fecha y se filtra en el navegador.
- **Agente Kripke** (`.claude/agents/kripke.md`, Barry Kripke, equipo Big Bang, modelo sonnet, solo lectura): analista de consumo y proyecciones; trabaja con Raj, que fija mínimos y repone.
- Sin colecciones nuevas ni cambios en `firestore.rules`. Pruebas: `tests/tendencias-consumo.js` (consumo y promedio, días que dura, proyección, tabla, libro Excel, lectura con caché). Guía nueva en el Manual («Tendencias de consumo»).

### 4.361 Productos duplicados: buscar antes de crear y unión segura con deshacer; agente Leslie (v21.331)
- **Pedido:** regularizar los productos duplicados sin eliminar uno que corresponde ni corromper el stock, y que al ingresar no se le dé stock a la ficha equivocada. Que no vuelva a pasar (hoy se ingresa mucho por Regularización e Ingresos sin OC).
- **Buscar antes de crear (`buscar-ficha.js`, `SAR_BuscarFicha`):** Regularización, Ingresos sin OC y la recepción de Seguimiento de OC buscan en la bodega destino: ID MP (solo sin preguntar si el nombre también coincide: el ID puede ser compartido) → código de barras → nombre normalizado → nombre anterior o alias → parecido (Levenshtein ≤6 %, mismos números y medidas; tallas o medidas distintas nunca). Si no es exacta y única, modal «¿Es este producto?»; crear una ficha nueva exige motivo (≥10 caracteres) que queda en `creadoConMotivo`, `creadoPor`, `creadoEnISO`. Decisión del usuario: **bloquear salvo motivo**. Regularización e Ingresos sin OC **no se restringen** (60-70 % del stock entró por OC anteriores al sistema).
- **Sin pantalla (cola sin conexión de Seguimiento OC):** solo usa una ficha con el mismo nombre o nombre anterior y única; si no, ficha nueva con id libre (`__2`). Ingresos sin OC pregunta antes de encolar (`fichaElegida`/`motivoNueva`). Ids fijos ocupados por otro nombre, cuarentena o fusionada saltan a `__2`.
- **Unión segura (`fusion-segura.js`, `SAR_Fusion`):** la persona elige en una comparativa lado a lado qué ficha queda (el Visor solo sugiere: ID MP → no provisional → más movimientos → más stock). Decisión del usuario: «ver ambos mundos». La que queda hereda lo que le falta (ID MP, código SAR, códigos de barras, u/caja, estante, crítico) y suma nombres anteriores y alias. Todo en una transacción (máx. 450 escrituras): las repetidas **no se borran**, quedan en 0 con `estado:'FUSIONADO'` y `fusionadoEn`; se repuntan actas, solicitudes, bultos, Asignaciones_Ubicacion y reservas; `Fusiones/<id>` guarda la foto de antes; movimiento UNIFICACION_STOCK. **Deshacer** solo si la que quedó no tuvo movimientos ni cambios después. Se bloquea con stock negativo o unidades en camino.
- **Lecturas:** las fichas unidas se ocultan (inventario global, actas, Pedir insumos, catálogo, buscador, salud) y los ids viejos siguen el puntero (`SAR_Fusion.seguir`) en traspasos, conteos, bodega transitoria, cola sin conexión, préstamos, editar ingreso y anular recepción de OC.
- **Reglas:** `Fusiones` solo admin (crear ACTIVA, pasar a DESHECHA, nunca borrar). Insumos: no se actualiza una ficha con `fusionadoEn` salvo el admin que la deshace. **Las publica el usuario.**
- **Agente Leslie** (`.claude/agents/leslie.md`, Leslie Winkle, Big Bang): duplicados y fusión; trabaja con Stuart, B.A. y Fowler. B.A. revisó dos veces (5 + 10 hallazgos corregidos).
- Pruebas: `tests/buscar-ficha.js`, `tests/fusion-segura.js`, casos nuevos en `tests/regularizacion.js` e `tests/ingresos-sin-oc.js`. Guías del manual: «¿Es este producto?» y «Unir fichas repetidas».

### 4.362 Verificación de agentes (Molly, evidencia, CI en cada PR) y rediseño de «Equipo de agentes» (v21.332)
- **Pedido:** a partir del taller de Lauren Tan (SpaceXAI), que los agentes tengan congruencia, entiendan lo que hacemos, no gasten de más ni divaguen y cumplan las skills y artefactos; y cambiar la visual de «Equipo de agentes» con referencias (Instagram y Pinterest bloquean la lectura automática; se usaron patrones de reui.io).
- **Agente Molly** (`.claude/agents/molly.md`, Molly Hooper, Baker Street, haiku, fiscalizadora 4): evalúa cada entrega contra su encargo (alcance, evidencia repetible, presupuesto, skill o artefacto) y deja `resultado` aprobado / observado / rechazado en `docs/BITACORA_AGENTES.json`.
- **AGENTS.md §0.2 «Evidencia y confianza»:** cada afirmación con su comando y resultado; una afirmación falsa = rechazado; presupuesto declarado; seguir la skill o guía existente; un agente nuevo parte con un encargo chico y solo con APROBADO recibe trabajo grande o en paralelo.
- **CI:** `.github/workflows/verificar.yml` corre `tools/guardian.js --ci` en cada PR a main (sintaxis, escape, escrituras de stock fuera de transacción, archivos nuevos, versión, DECISIONES y todas las suites, con Chromium para la prueba de humo). `--ci` omite el chequeo «commits sin push».
- **`tools/equipo-json.js`:** hasta 10 tareas por agente y `revisiones {aprobado, observado, rechazado}`; Leslie y Molly con ejemplo y palabras clave.
- **Pantalla (`equipo-agentes.js`, CSS `eqa-`):** resumen de veredictos; barra fija con buscador y chips (equipo, rango, «Con rechazos»); tarjetas compactas con avatar de iniciales por equipo, rol en una línea, «Pídele cuando…» en dos, chip de modelo solo si es fijo, mini-barra de las últimas 10 revisiones y fecha; panel de detalle (lateral en escritorio, hoja inferior en teléfono) con ejemplo para copiar y línea de tiempo. Esc y foco atrapado. La hoja imprimible no cambia.

### 4.363 WMS Bloque 1: vista unificada en Existencias (1 fila por producto maestro) y coherencia Contable/Disponible (v21.333)
- **Principio de seguridad:** no se consolidan documentos de distintas bodegas ni se mueve stock entre bodegas; cada registro de `Insumos` sigue representando su bodega y sus lotes.
- **Agrupación por maestro (`existencias-maestro.js`, `SAR_ExistenciasMaestro`):** en Existencias y en la pestaña Disponible (`saldos-contables.js`), las fichas vigentes (excluyendo siempre `fusionadoEn`, `estado:'FUSIONADO'` y `status:'FUSIONADO'`) se agrupan por `codigoSAR` (o `productoMaestroId`, o nombre exacto cuando es `#N/A`), sin mezclar variantes de nombre `#N/A` antes de la fusión controlada.
- **Precisión matemática:** `contableTotal = sum(enSistema - sobregiro)` y `disponibleTotal = sum(max(0, enSistema - sobregiro))` (suma del disponible por bodega, nunca `max(0, contableTotal)`), mostrando `Físico` y `Reservado` solo cuando difieren del disponible. Se corrige el filtro `Con stock` para que aplique incluso al buscar texto.
- **Desglose FEFO / FIFO:** subtabla expandible por `(Bodega + Lote)` ordenada por vencimiento FEFO y fecha de ingreso FIFO, con `Ubicación` (desde `Asignaciones_Ubicacion` vía `SAR_Ubicar.mapaAsignaciones` o `ubicacionEstante`, o `'Sin asignar'`), `fechaIngreso` (persistida hacia adelante en `seguimiento-oc.js`, `ingresos-sin-oc.js`, `regularizacion-ingresos.js` y propagada en `traspaso-bodegas.js`), `Proveedor`, `Contable`, `Disponible`, acciones por bodega y toggle `"Mostrar lotes/bodegas en 0"`.
- **Acciones sin ambigüedad:** `Kardex` y `Alternativa` operan sobre el maestro; `Traspasar`, `Editar` y `Eliminar` operan directo por bodega en el desglose o abren selector de bodega si se accionan desde una fila maestra multi-bodega.
- **Pruebas:** `tests/existencias-maestro.js`. Guía actualizada en `manual/guias.js`.

### 4.364 WMS Bloque 2: fusión controlada multi-bodega (`#N/A` → oficial `SAR-...`) y anti-reduplicación (v21.334)
- **Regla de oro multi-bodega:** jamás se mueve stock entre bodegas (ni hacia Bodega Central). En `fusion-segura.js` (`planificarMultiBodega`, `previsualizarMultiBodega`, `unirMultiBodega`, `abrirAsistenteMultiBodega`):
  - Si en una bodega ya existe el producto oficial (`codigoSAR`), se consolidan allí `quantity`, `reservado`, `sobregiro` y solo `batches[]` con coincidencia exacta `(misma bodega + lote + vencimiento)`, preservando la `fechaIngreso` más antigua (`unificar-duplicados.js`), y las demás quedan `estado: 'FUSIONADO'` con `fusionadoEn`.
  - Si en una bodega el oficial NO existe, la ficha `#N/A` conserva intactos su `id`, `location`/`bodegaId`, `ubicacionEstante`, `quantity`, `batches`, `sobregiro` y `reservado`, adoptando `name`, `codigoSAR`, `productoMaestroId` y códigos/atributos del oficial (`ADOPTAR_EN_BODEGA`).
- **Trazabilidad e inmutabilidad:** `Historial_Movimientos` se mantiene estrictamente inmutable; se enlazan `aliases`, `nombresAnteriores` e `idsFusionados`, se repuntan actas `EMITIDA`, solicitudes, bultos `BUL-...` (conservando su `bodega`) y `Asignaciones_Ubicacion` en la misma transacción atómica, se registra respaldo en `Fusiones/<id>` (permite `deshacer`) y asiento `UNIFICACION_STOCK` (`delta: 0`, misma bodega en origen y destino). `vida-producto.js` fragmenta consultas `in` de 10 en 10 incluyendo `idsFusionados` y `aliases`.
- **Anti-reduplicación:** `traspaso-bodegas.js` (`buscarDestino` y `destinoEnLista`) prioriza coincidencia por `codigoSAR + bodega` (excluyendo `estado: 'FUSIONADO'`) antes de usar `name`, `codigoMP` o el id por slug `tras_<slug>__<bodega>`. `buscar-ficha.js` prioriza coincidencia por `codigoSAR` cuando se informa.
- **Pruebas:** casos multi-bodega, vista previa, adopción, anti-reduplicación y deshacer en `tests/fusion-segura.js`. Guía actualizada en `manual/guias.js`.

### 4.365 WMS Bloque 3: Kardex trazable completo por producto, bodega y lote (v21.335)
- **Módulo dedicado (`kardex-producto.js`, `window.SAR_Kardex`):** normaliza movimientos históricos y actuales con fecha/hora exacta, tipo clasificado (`INGRESO`, `REGULARIZACION`, `TRASPASO`, `DESPACHO`, `AJUSTE`, `MERMA`, `REUBICACION`), trazabilidad explícita `Bodega Origen (Ubicación) -> Bodega Destino (Ubicación)`, lotes/vencimientos, bultos (`BUL-...` / `UNI-...`), referencia/OC, usuario responsable y efecto diferenciado en `Contable` y `Disponible`.
- **Saldo corrido exacto según vista/filtro (`construirKardex` + `efectoSegunFiltro`):**
  - Vista global ("Todas las bodegas"): un traspaso interno entre bodegas reales muestra `Origen -> Destino` y cantidad movida, con efecto neto `0` en los saldos globales.
  - Filtro por bodega específica: ese mismo traspaso aplica `deltaOrigen` (`-`) o `deltaDestino` (`+`) sobre el saldo corrido de esa bodega.
  - Filtro por lote específico: cuando un movimiento contiene múltiples lotes (`lotes[]`), toma únicamente la cantidad correspondiente a ese lote y nunca el total del documento.
- **Coherencia post-fusión:** `cargarMovimientosProducto` y `vida-producto.js` recolectan movimientos de fichas adoptadas (`ADOPTAR_EN_BODEGA`) y fusionadas (`FUSIONAR_MISMA_BODEGA`) mediante `id`, `idsFusionados[]`, `nombresAnteriores[]` y `aliases[]`, fragmentando consultas `in` de a 10 y deduplicando por ID de documento antes de calcular el saldo corrido.
- **Compatibilidad `firestore.rules` (`movOk` / `MAX_CAMPOS = 45`):** `movimientos.js` normaliza `bultos`, `ubicacionOrigen`, `ubicacionDestino` y `oc` respetando estrictamente `MAX_CAMPOS = 45` (límite de reglas desplegadas en producción); `traspaso-bodegas.js` y `ubicar.js` registran estos campos sin superar el tope.
- **Pantallas integradas (sin emojis):** Modal Kardex desde Existencias/Disponible (`#modal-kardex`, `openKardexModal`), Historial global (`#view-historial`, `renderHistorial` con columna `ORIGEN -> DESTINO` y filtros de bodega/lote/tipo) y Auditoría → Contable (`saldos-contables.js`).
- **Pruebas:** `tests/kardex.js` y ampliación de `tests/movimientos.js`. Guía agregada en `manual/guias.js`.

### 4.366 WMS Bloque 4: Etiqueta única tipo LPN (`BUL-...`) y unificación de Bultos y Etiquetas en Traspasos (v21.336)
- **Etiqueta Única LPN (`bultos.js`, 100×60 mm):**
  - Cabecera destaca `codigoSAR` (cuando es válido, distinto de `#N/A`), descripción, lote, vencimiento, proveedor + OC/REC, Code128 con zona libre y QR de alto contraste.
  - La bodega actual viene **desactivada por defecto** tanto en la vista previa (`htmlVistaPreviaEtiqueta`) como en la impresión (`pdf(..., { incluirBodega })`, checkbox opcional `"Incluir bodega actual en etiqueta (solo informativo)"` desmarcado por defecto), manteniendo válida la etiqueta tras cualquier traspaso sin reimprimir.
  - En `Contadores/bulto-<FOLIO>` se persisten `codigoSAR`, `bodegaActual` (sincronizado con `bodega` por compatibilidad) y `ubicacionActual` (`{ codigo, ruta }` o `null`).
- **Unificación en Traspasos (`traspaso-bodegas.js`):** se reemplaza el modal intermedio de `etiquetas-entrega.js` por el módulo unificado `SAR_Bultos`, prellenado con producto, `codigoSAR`, lote, vencimiento, proveedor y OC/REC reales del lote, ofreciendo etiquetar únicamente líneas que no viajaron con `BUL-...` vigente.
- **Pistoleo dinámico (`traspaso-bodegas.js`, `lector-codigos.js`, `bultos.js`, `ubicar.js`):**
  - Lector activo al abrir Traspasos sin exigir elegir origen primero: al escanear el primer `BUL-...`, selecciona automáticamente `bodegaActual` como origen y carga el producto/lote/vencimiento. Con origen ya elegido (`strictBodega: true` + `validarBodegaBultoTraspaso`), bloquea cualquier `BUL-...` perteneciente a otra bodega indicando en cuál se encuentra realmente.
  - En `leerCajasTx`: traspaso **completo** del saldo restante actualiza en la misma transacción `bodega`, `bodegaActual`, `ubicacionActual` (`null` o ubicación destino) e `insumoId` (`refD.id` resuelto con prioridad `codigoSAR + bodega`), registrando evento `TRASLADO` (`{ de, a, ubicacionDe, ubicacionA, ref, por, en }`); traspaso **parcial** descuenta contenido en origen manteniendo intactos `bodegaActual`, `ubicacionActual` e `insumoId`.
  - `ubicar.js` sincroniza `ubicacionActual` (`{ codigo, ruta }`) y `bodegaActual`/`insumoId` en el documento del bulto al ubicar o reubicar un `BUL-...`, reflejando de inmediato su bodega y ubicación exactas al volver a pistolearlo.
- **Pruebas:** ampliadas `tests/etiquetas-mejoras.js`, `tests/bultos-sacar.js`, `tests/lector.js` y `tests/ubicar.js`. Guía agregada en `manual/guias.js`.

### 4.367 Conciliación WMS: Kardex RESERVA/CUADRE, sincronización atómica LPN y anti-duplicidad `codigoSAR` (v21.337)
- **Kardex (`kardex-producto.js`, `cuadre-ingreso.js`, `saldos-contables.js`, `actas-entrega.js`):**
  - `RESERVA_ACTA` y `LIBERA_RESERVA` descuentan/reponen `Contable` y `Disponible` en sincronía con `Insumos.quantity`; al confirmar `ENTREGA_ACTA` con `reservaPrevia > 0`, solo aplica el delta neto adicional no reservado (evitando sobreestimar `Contable` tras entregas reservadas).
  - `CUADRE_SOBREGIRO` persiste `lotes: [{ lote, vence, q }]` tomado de `c.usados` / `c.cuadreUsados`; en Kardex mantiene `deltaContable = 0` en vista Global/Bodega, descuenta `Disponible`, y aplica el descuento por lote cuando el filtro por lote está activo.
- **Sincronización LPN (`bultos.js`, `actas-entrega.js`, `script.js`):** en entregas por acta sin pistoleo de cajas y en ajustes negativos/mermas (`ejecutarAjusteDirecto`), `buscarFoliosActivosParaConciliar` + `leerCajasConciliacionTx` ajustan dentro de la misma transacción el excedente en bultos `BUL-...` activos del `(bodega, lote)` para mantener `sum(bultos) <= fisicoLote`.
- **Integridad, UI e idempotencia:** `fusion-segura.js` registra `efectos[]` balanceados en `UNIFICACION_STOCK` y `deshacer()`; `saldos-contables.js` pasa `asignacionesMap` y `llegadasMap` a `EM.construirDesglose`; `ejecutarAjusteDirecto` omite movimientos vacíos con `delta === 0` sin `editarLote`/`saldarDeuda`, asigna `fechaIngreso` en lotes creados por ajuste positivo y el formulario manual envía `idMov` por intento; `seguimiento-oc.js`, `ingresos-sin-oc.js` y `regularizacion-ingresos.js` heredan `codigoSAR` válido inter-bodega para prevenir nuevos `#N/A`; `traspaso-bodegas.js` alinea `module.exports`.
- **Prueba permanente:** `tests/simulacion-wms-e2e.js` queda en modo estricto dentro de `guardian.js` validando los 21 pasos secuenciales y 7 invariantes WMS.

### 4.368 Trazabilidad interactiva, bloqueo operativo y liberación atómica de stock reservado (v21.338)
- **Módulo dedicado (`reservas-inventario.js`, `window.SAR_Reservas`):**
  - `estadoBloqueoFicha` y `estadoBloqueoMaestro` calculan estado operativo por bodega y consolidado (`bloqueoTotal = disponible <= 0 && reservado > 0`, `disponibilidadParcial = disponible > 0 && reservado > 0`).
  - `resolverReservasFicha` y `resolverReservasMaestro` resuelven cada reserva activa (tipo de flujo, folio `AE-...` / `SOL-...`, destinatario, fecha, lotes y cantidad) leyendo `reservas{}` + documento en Firestore, con fallback `legacy` consultando `Actas_Entrega` `EMITIDA`/`PENDIENTE` si `reservado > 0` con mapa vacío o incompleto, y etiquetando cualquier remanente sin respaldo como `"Reserva sin documento activo (auditar)"` (`huerfana: true`).
  - Modal interactivo (`#modal-reservas-detalle`, sin emojis) accesible al hacer clic en `Físico: X (Y res.)` o `Res. Y` en Existencias (`script.js`) y en Auditoría → Disponible (`saldos-contables.js`), con botón directo `"Ir al acta"` (`SAR_ActasEntrega.verPorNumero(folio)`).
- **Bloqueo operativo UI y transaccional:**
  - En Existencias (fila maestra cuando todas sus bodegas están en `bloqueoTotal`, y fila por bodega en el desglose) y en Auditoría → Disponible se marca `"Bloqueado por reserva"` y se deshabilitan las acciones de movimiento/edición/eliminación dejando activas las de consulta (`Detalle`, `Kardex`, `Ver reserva`).
  - En `runTransaction` (`traspaso-bodegas.js`, `ubicar.js`, `script.js` en `ejecutarAjusteDirecto` negativo/merma y eliminación, y `actas-entrega.js` en `planReserva`/`emitir`), `validarConsumoContraReserva` (`sar/stock-reservado`) impide consumir, mover o borrar cuando `disponible <= 0 && reservado > 0` e impone tope estricto al `disponible` (con mensaje indicando unidades disponibles y reservadas) sin bloquear la confirmación del flujo dueño (`confirmarEntrega`).
- **Liberación atómica e idempotente (`actas-entrega.js` → `anular`):**
  - Prelectura transaccional de `Historial_Movimientos/lib-<acta>-<idx>`, verificación de `a.estado === 'ANULADA' || a.reservaLiberada`, restauración de `quantity`, `batches[]` (preservando `provider`, `fechaIngreso`, `oc`, `codigoLote`), lote raíz FEFO `batch`/`expirationDate`, limpieza de `reservado` / `reservas[folio]` y registro único `LIBERA_RESERVA` (`MAX_CAMPOS <= 45`), actualizando `confirmacion.estado: 'ANULADA'` y `reservaLiberada: true`.
  - Emisión de evento `sar:reservas-actualizadas` tras reservar, confirmar o anular para refrescar y desbloquear Existencias inmediatamente.
- **Pruebas:** `tests/reservas-bloqueo.js` (6 casos: mapa explícito, fallback legacy, huérfanas, bloqueo total, tope parcial y doble anulación concurrente idempotente) y ampliación de `tests/simulacion-wms-e2e.js` (23 pasos · 0 hallazgos). Guía agregada en `manual/guias.js`.

### 4.369 Monitor de Salud del Inventario solo lectura y bajo demanda (v21.339)

- **Principio operativo:** El diagnóstico (`salud-inventario.js`, vista `#view-salud-inventario` con contenedor único `#salud-root` separado de `#sal-root` en `#view-auditoria`) **jamás** se ejecuta de forma automática al cargar la app ni al navegar a la vista, y es **100 % solo lectura** (no escribe, corrige ni muta documentos en Firestore; toda resolución enlaza al módulo correspondiente).
- **Alcance de los 5 chequeos:**
  1. `fichaVsLotes`: descuadre entre `quantity` y la suma de `batches[]`, o saldos negativos (excluyendo documentos `FUSIONADO`).
  2. `reservasAnomalas`: reservas huérfanas o descuadradas mediante `SAR_Reservas.resolverReservasFicha` y chequeo inverso contra actas `EMITIDA`/`PENDIENTE` con `reservaStock: true`.
  3. `bultosLPN`: bultos `BUL-...` huérfanos (`FUSIONADO` o sin ficha), con `bodega` vs `bodegaActual`/ficha inconsistente o cuyo contenido supera `stockLote + reservado`.
  4. `provisionalesNA`: catálogo `#N/A` con stock, sobregiro o reservado > 0 junto a sugerencias de oficiales `SAR-...` (sin mezclar calibres o tamaños numéricos distintos) y enlace directo al asistente de Fusión Multi-Bodega.
  5. `sobregirosCobertura`: sobregiros activos (`sobregiro > 0`) mostrando cobertura disponible del mismo `codigoSAR` (o `codigoMP`/nombre) en otras bodegas y acceso directo a Transferencias o Auditoría.
- **Exportación y compatibilidad:** Incluye exportación CSV (con `celdaSegura` y BOM UTF-8) y Excel (`XLSX`), preservando intactas las funciones históricas `v21.228` (`analizar`, `corregirNombre`, `asignarBodega`, `resolverDeuda`).
- **Pruebas:** `tests/salud-inventario.js` (7 casos cubriendo inventario sano, los 5 chequeos, 0 escrituras garantizado con espías en `fsmem.js` y neutralización de fórmulas CSV) + verificación E2E en Chromium (`#view-salud-inventario`). Guía agregada en `manual/guias.js`.

### 4.370 Doble formato 100x60 / 50x30 mm (Code 128 Subset C), etiquetado en Actas EMITIDA y gestión/anulación de bultos (v21.340)

- **Doble formato Zebra ZD230 (`precintos-inventario.js`, `bultos.js`):**
  - Se incorporó `barrasAuto` / `code128Auto` con compresión automática Code 128 (alternancia óptima Subset B/C para pares numéricos), reduciendo el ancho modular de folios de 15 caracteres como `BUL-2026-007030`.
  - Formato `50x30` (50 × 30 mm horizontal, 203 dpi): cabecera con `codigoSAR` + cantidad/índice, nombre en máx. 2 líneas con truncado limpio, línea compacta `Lote` / `Vto`, código de barras Code 128 a ancho completo con quiet zone >= 3,5 mm a cada lado y folio debajo; omite QR, logo, proveedor, OC y bodega por defecto para maximizar legibilidad.
  - Selector de formato disponible en todos los puntos de entrada (creación, reimpresión, selección post-creación, Impresión por OC, Recepción por OC, Traspasos y Actas), con preselección inteligente (`100x60` para cajas maestras, `50x30` para internas/unidades, preferencia manual en `localStorage`) e impresión en tandas separadas para no mezclar rollos en la impresora.
- **Actas de Entrega y Solicitudes (`actas-entrega.js`, `solicitudes-insumos.js`):**
  - El botón «Etiquetar» queda habilitado inmediatamente en Actas en estado `EMITIDA` (listado, detalle y al emitir antes de confirmar) y en Solicitudes en preparación, abriendo directamente el modal unificado `SAR_Bultos.etiquetar(...)` con `codigoSAR`, lote, vencimiento, cantidad, proveedor/OC real y bodega.
- **Gestión sin duplicación y blindaje `ANULADO` (`bultos.js`, `lector-codigos.js`, `traspaso-bodegas.js`, `ubicar.js`, `salud-inventario.js`):**
  - `agregarInteriores(folioPadre, opc)` permite añadir etiquetas internas faltantes (`50x30 mm`) sobre un bulto maestro vigente sin crear un segundo folio maestro ni tocar `Insumos` ni `Historial_Movimientos`.
  - `anularBultos(folios, opc)` y `reemplazarTanda(foliosAnteriores, datos, opc)` ejecutan en transacción sobre `Contadores/bulto-*` (permitido por `firestore.rules`) marcando `estado: 'ANULADO'`, `anulado: true`, `anuladoPor`, `anuladoEn`, `motivoAnulacion` y `reemplazadoPor` / `reemplazaA` sin alterar stock.
  - El aviso de etiquetas activas existentes en `etiquetar()` ofrece directo «Modificar bulto / agregar etiquetas internas» o «Anular etiqueta anterior y reetiquetar».
  - Todo folio `ANULADO` queda bloqueado al pistolear en Lector, Traspasos, Ubicar, Solicitudes y Bultos (informando el folio de reemplazo si existe) y excluido en conciliación LPN y en `salud-inventario.js`.
- **Pruebas:** ampliadas `tests/etiquetas-mejoras.js`, `tests/bultos-sacar.js`, `tests/lector.js`, `tests/salud-inventario.js` y `tests/simulacion-wms-e2e.js`. Guía agregada en `manual/guias.js`.

### 4.371 Rectificación atómica de sobregiro histórico por conteo físico y cuadre de Kardex (v21.341)

- **Problema detectado:** Los mecanismos previos de regularización de sobregiro (`salud-inventario.js` con `hist(...)` directo y `toma-pantalla.js` / `script.js` con `CUADRE_SOBREGIRO` `delta: 0`) saldaban `sobregiro → 0` en `Insumos`, pero `kardex-producto.js` aplicaba `deltaContable = 0`, generando un descuadre permanente de `-sobregiro` en Kardex Global y por Bodega. Además no existía una acción controlada en Auditoría ni en el Monitor de Salud para confirmar el stock físico real (incluyendo fichas con `quantity === 0`).
- **Solución atómica e idempotente (`saldos-contables.js`):**
  - Se implementó `SAR_Saldos.rectificarSobregiro(id, opc)` y su modal controlado `abrirModalRectificarSobregiro(...)`, restringidos a roles `admin` y `superadmin` tanto en UI como en la lógica (`sar/permiso-denegado`).
  - Exige stock físico real confirmado (`>= reservado`; rechaza con `sar/stock-reservado` si intenta tocar unidades reservadas), motivo obligatorio (`>= 10` caracteres) y confirmación explícita de conteo sin OC/guía pendiente.
  - Idempotencia garantizada por `idMov` determinista: pre-lectura de `Historial_Movimientos/regsg-<idMov>` al inicio de `runTransaction` y `aju-<idMov>` (solo cuando `Q1 !== Q0`, ajustando lotes reales y conciliando bultos LPN sin crear lotes fantasma).
  - Registra `REGULARIZA_SOBREGIRO` vía `SAR_Mov.registrar` (cumpliendo `movOk` y `<= 45` campos) y respaldo en `Auditoria/aud-regsg-<idMov>` dentro de la misma transacción.
- **Unificación de UI y legado (`saldos-contables.js`, `salud-inventario.js`):**
  - Accesible desde Auditoría → Contable, desglose de Auditoría → Disponible y Sección 5 del Monitor de Salud (manteniendo el diagnóstico principal 100 % solo lectura).
  - `salud-inventario.js` (`resolverDeuda(id, 'regularizar')`) quedó unificado sobre `SAR_Saldos.rectificarSobregiro` (sin escritura directa con `hist(...)`).
- **Cuadre matemático en Kardex (`kardex-producto.js`):**
  - `REGULARIZA_SOBREGIRO` y los asientos históricos `CUADRE_SOBREGIRO` con `delta === 0` aplican `deltaContable = +sobregiroSaldado` en vista Global y de su Bodega (`!loteFiltro`) y `deltaDisponible = 0`, sin alterar el Kardex por lote -> delta `0` en las 7 invariantes.
- **Pruebas:** ampliadas `tests/kardex.js` (casos `Q0=36→36`, `Q0=50→36` con reserva y LPN, `Q0=0→0`, doble envío idempotente, bloqueo a no-admin y `resolverDeuda`) y `tests/simulacion-wms-e2e.js` (paso `6.6` con 25 pasos · 0 hallazgos). Guía agregada en `manual/guias.js`.

### 4.372 Bodegas de Recepción Transitoria vinculadas a bodegas principales, aviso contextual permanente y consolidación atómica (v21.342)

- **Problema operativo:** Al iniciar inventarios físicos en bodegas principales con sobregiros históricos (`sobregiro > 0`), ingresar mercadería nueva directo a esa bodega la absorbía en el cuadre de deuda o mezclaba el conteo en curso; por otro lado, renombrar bodegas existentes rompería claves de texto (`Insumos.location`, `Historial_Movimientos`, `Contadores/bulto-*`).
- **Modelo (`bodega-recepcion.js`, `index.html`, `script.js`):**
  - Se agrega el tipo administrable `RECEPCION_TRANSITORIA` (`type: 'recepcion_transitoria'`, `tipo: 'RECEPCION_TRANSITORIA'`, `bodegaDestino`, `bodegaDestinoId`, `avisoOperativo` editable con texto por defecto y nombre sugerido `Recepción · <bodegaDestino>`), **sin renombrar ni alterar ninguna bodega existente**.
  - Reglas de Firestore (`firestore.rules`): `Bodegas` ya permite escritura de `isAdmin()` sin restricción de campos y `Historial_Movimientos` (`movOk`) admite el traspaso estándar (`<= 45` campos) -> **0 cambios requeridos en `firestore.rules`**.
  - Al conservar intacto el modelo `(SKU, Bodega)`, todo stock ingresado a una bodega de recepción transitoria queda 100 % disponible de inmediato sin verse absorbido por sobregiros históricos de `bodegaDestino`.
- **Aviso contextual permanente en toda la operación (`SAR_BodegaRecepcion`):**
  - Helper centralizado (`avisoDe`, `badgeHtml`, `bannerHtml`, `pintarAvisoEn`) integrado en Existencias (filtro, filas, desglose y Ficha de Producto), Ingreso / Recepción de mercadería (`seguimiento-oc.js`, `script.js` / `ingresos-sin-oc`, `regularizacion-ingresos.js`), Traspasos (`traspaso-bodegas.js`), Actas de Entrega (`actas-entrega.js`), Solicitudes de Insumos (`solicitudes-insumos.js`), Bultos y Etiquetas (`bultos.js`), Auditoría Disponible/Contable (`saldos-contables.js`) y Monitor de Salud (`salud-inventario.js`, manteniendo lectura pura).
- **Consolidación controlada «Consolidar en `<bodegaDestino>`» (`SAR_BodegaRecepcion.planificarConsolidacion` / `ejecutarConsolidacion` / `archivarBodegaRecepcion`):**
  - Restringida a `admin` y `superadmin` (`sar/sin-permiso` en UI y lógica).
  - Pre-chequeo muestra SKUs, lotes, unidades y bultos LPN a trasladar y bloquea explícitamente (`sar/consolidacion-bloqueada`) ante cualquier `reservado > 0`, `sobregiro > 0` o `CUARENTENA`.
  - Ejecución atómica e idempotente (`Historial_Movimientos/cons-<consolidacionId>-<insumoId>`, `type: 'traspaso'`): traslada todos los lotes conservando vencimientos y fechas de ingreso, reubica `bodegaActual`/`insumoId` de bultos LPN activos (`Contadores/bulto-*`) sin duplicar ni crear etiquetas nuevas, cuadra delta `0` en las 7 invariantes de `kardex-producto.js` y ofrece archivar la bodega (`archivada: true, isActive: false`) en un clic conservando su historial.
- **Pruebas:** nueva suite `tests/bodega-recepcion.js` (5 pruebas) y paso `6.7` agregado en `tests/simulacion-wms-e2e.js` (26 pasos · 0 hallazgos). Guía agregada en `manual/guias.js`.

### 4.373 Ingresos sin OC («Nuevo registro») alineado con empaque físico, lote/vencimiento independientes y flujo de etiquetas de Regularización (v21.343)

- **Separación de flujos preservada:** «Nuevo registro» (`#panel-ingreso-nuevo`) y «Regularización» (`#panel-ingreso-regularizacion`) permanecen como dos pestañas y flujos completamente independientes: «Nuevo registro» siempre suma stock nuevo en carrito multi-ítem; «Regularización» queda intacta para ratificar stock físico existente.
- **Cabecera de recepción común (Paso 1) y bloque de producto alineado (Paso 2):**
  - En Paso 1 (`index.html`, `ingresos-sin-oc.js`, `ingresos-sin-oc-ui.js`): `Bodega destino` visible desde el inicio (mostrando el aviso contextual `SAR_BodegaRecepcion` al elegir una bodega `RECEPCION_TRANSITORIA`), `Proveedor / Origen` (opcional), `Tipo de compra` (opcional, incluye `Traslado CORP`), `Orden de compra o documento` (opcional) y `Observaciones` generales.
  - En Paso 2: `Tipo de insumo`, `Producto / Insumo`, `Talla (opcional)`, `Categoría de insumo` e `ID Mercado Público (opcional)` prellenados desde la ficha maestra cuando existe, manteniendo `Control al recibir` (`Embalaje íntegro` y `Producto conforme`).
  - **Lote y vencimiento independientes:** dos casillas separadas (`#ing-sin-lote` → guarda `S/L` sin tocar vencimiento; `#ing-sin-vencimiento` → guarda `N/A` sin tocar lote) con `<input type="date">` (`DD-MM-AAAA`), soportando las 4 combinaciones reales.
- **Empaque físico y etiquetas atómicas (`ingresos-sin-oc.js`, `bultos.js`, `ingresos-sin-oc-ui.js`, `script.js`):**
  - Mismo estándar de empaque que Regularización: `Caja cerrada` (`Cantidad de cajas iguales` × `Unidades por caja` + `Unidades por etiqueta interior` o `0` solo Caja Principal), `Caja abierta` (`Cantidad contada` + `Unidades por etiqueta interior`) y `Unidades sueltas (sin caja)` (con o sin etiquetas de unidad), con vista previa en vivo antes de agregar y desglose por fila en el carrito.
  - Al confirmar (`SAR_IngresosSinOC.confirmar`), la misma `runTransaction` graba `Insumos`, `Historial_Movimientos` (`<= 45` campos, con `bultos[]` e `ingresoOpId`), los documentos `Contadores/bulto-*` (`BUL-...` / `INT-...` / `UNI-...`) y el espejo `Contadores/ing-rec-<opId>` con pre-verificación idempotente antes de reservar folios (un reintento no duplica stock ni folios).
  - Al finalizar se abre automáticamente `SAR_Bultos.modalSeleccionImpresion(...)` (ampliado para admitir también etiquetas de unidad junto con `maestras` e `interiores`), y tanto «Últimos registrados» como el Historial muestran el botón directo `Etiquetas` para reabrir ese modal.
- **Pruebas:** ampliadas `tests/ingresos-sin-oc.js` (26 ok: 4 combinaciones lote/vencimiento + recepción multi-ítem con empaque físico, `RECEPCION_TRANSITORIA`, idempotencia, `MAX_CAMPOS <= 45` y Kardex delta `0`), `tests/simulacion-wms-e2e.js` (paso `6.8`: 27 pasos · 0 hallazgos) y verificada `tests/regularizacion.js` (27 OK · 0 fallas). Guía agregada en `manual/guias.js`.

### 4.374 «Etiquetas ya impresas» unificada con «Anular etiquetas» integrado y Manual del Visor ordenado por categorías (v21.344)

- **Gestión unificada de «Etiquetas ya impresas» (`bultos.js`, `style.css`):**
  - Se creó el agrupador puro `SAR_Bultos.agruparTandasEtiquetas(lista)` que agrupa los bultos por tanda lógica (`ingresoOpId` o `regularizacionId` o `grupo` + producto + lote + bodega) separando activos y anulados, exponiendo `maestras`, `interiores`, `unidades`, `fechaIngreso`, `oc`, `estado` (`Impresa`, `Reimpresa N veces`, `Pendiente`, `Editada`, `Anulada`) y texto de búsqueda normalizado (incluyendo `S/L`, `codigoSAR`, bodega, folio y fecha de ingreso).
  - La misma vista limpia (`renderEtiquetasAgrupadas`) quedó integrada en `#view-etiquetas` (pestaña principal **Etiquetas ya impresas** junto a `Por orden de compra` y `Por producto`), en `#view-bultos` (reemplazando la tabla plana sin buscador) y en la pestaña «Reimprimir existentes» del modal «Crear etiquetas» (eliminando los botones heredados que forzaban `50×30`).
  - Cada tarjeta activa abre directamente `SAR_Bultos.modalSeleccionImpresion` (default `100×60 mm`, flujo `¿Por qué se reimprime(n)?`, sin duplicar bultos). Se corrigió el subtítulo multi-caja mediante `subtituloInterioresModal`: con `maestras.length > 1` muestra `«cada interior vinculado a su caja madre (BUL-... a BUL-...)»`.
- **«Anular etiquetas» integrado y brecha en búsqueda (`bultos.js`, `existencias-busqueda.js`):**
  - Se preservan intactas `SAR_Bultos.anularBultos` y `SAR_Bultos.reemplazarTanda`. Cada tarjeta activa incluye botón **Anular** (`modalAnularTanda`) con motivo obligatorio y selector de alcance cuando hay múltiples cajas: **Anular tanda completa** o **Anular folios específicos** (con cascada automática a interiores hijos, sin alterar `Insumos` ni `Historial_Movimientos`).
  - Chip **Anuladas** (solo lectura, `listar(5000, { incluirAnulados: true, unidades: true })`) muestra `anuladoPor`, fecha/hora, `motivoAnulacion` y `reemplazadoPor`. «Anular Regularización» permanece exclusivo en Regularización.
  - En `existencias-busqueda.js` (`llegadasPorLote` y caché OC) se excluye ahora tanto `ANULADO` como `ANULADA`.
- **Orden y actualización del Manual (`manual/guias.js`, `manual/manual.js`, `manual/manual.css`):**
  - Esquema retrocompatible con `categoria` (5 categorías estándar), `roles` (pill `Solo Admin`), `vistaPrincipal` (botón `Ir a esta pantalla`) y `version`. Buscador sin tildes y chips de categoría en el índice.
  - `resolverPorVista(v)` prioriza `vistaPrincipal === v` y expone `relacionadas[]` al pie de la guía, resolviendo las colisiones de `¿Cómo se usa?` en `view-movimientos`, `view-etiquetas`, `view-bultos`, `view-inventario`, `view-auditoria`, `view-salud-inventario`, `view-bodegas` y `view-actas-entrega`.
  - Se consolidaron `ingresos-sin-oc` (`v21.343`) y `etiquetas-impresas-anular` (`v21.344`) junto a `rectificar-sobregiro` (`v21.341`) y `bodega-recepcion-transitoria` (`v21.342`).
- **Pruebas:** ampliadas `tests/etiquetas-mejoras.js` (22 ok) y `tests/unidad.js` (120 ok, validando IDs únicos, categorías, pasos completos y unicidad de `vistaPrincipal`).

### 4.375 Previsualización visual en modal e impresión directa ZPL en 2 impresoras Zebra ZD230 USB vía Zebra Browser Print (v21.345)

- **Generador ZPL puro (`zebra-zpl.js`):**
  - 100 % puro y testeable en Node sin DOM. Soporta `203 dpi` (ZD230 por defecto: `^PW800^LL480` en `100×60 mm`, `^PW400^LL240` en `50×30 mm`) y `300 dpi` (`^PW1181^LL709`, `^PW591^LL354`), calibración fina `^LS`/`^LT`, copias `^PQ`, codificación UTF-8 `^CI28` y sanitización estricta de caracteres de control ZPL (`^`, `~`).
  - Incluye logo monocromo institucional de Visor en `^GFA` (`100×60 mm`), Code 128 nativo `^BCN` en modo automático (`A`) con quiet zone `>= 28 dots` (`3,5 mm` a `203 dpi`), QR nativo `^BQN,2,4` solo en `100×60 mm`, refuerzo de fecha de ingreso/OC para lotes `S/L`, `Va dentro de <b.padre>` + correlativo `INT n/de` en interiores, `incluirBodega` opcional (desactivado por defecto) y `generarEtiquetaIdentificacion(uid, { formato, alias, dpi })` para etiquetar físicamente cada Zebra.
- **Cliente Zebra Browser Print USB (`zebra-print.js`):**
  - Conecta con `https://localhost:9101/available` (timeout corto `2,5 s`) y envía ZPL a `POST https://localhost:9101/write` con `{ device, data }` usando el objeto `device` exacto y `Content-Type: text/plain;charset=UTF-8` para evitar fallos de preflight CORS.
  - Deduplica por `uid` priorizando `connection === 'usb'` (resiliente si `Driver Search` queda activo). Guarda preferencias locales por PC en `localStorage` (`sar-zebra-cfg`: `impresora100x60`, `impresora50x30`, `aliasPorUid`, `dpi`, `offsetX`, `offsetY`, `modoSalida`).
  - `imprimirLotesEnrutados(trabajos)` enruta tandas mixtas (`100×60` + `50×30`) automáticamente a cada Zebra USB sin cambiar rollos y retorna `{ okTodos, exitosos, fallidos }` para manejo granular de errores parciales.
- **Previsualización real, configuración y respaldo PDF en `modalSeleccionImpresion` (`bultos.js`, `style.css`):**
  - Integra vista previa en vivo dentro del mismo modal (reutilizando `htmlVistaPreviaEtiqueta` con QR SVG real en `100×60 mm`), conmutador `Caja Principal | Interior` y navegador `< 1 / N >`.
  - Selector **Impresión directa Zebra (USB)** vs **Abrir PDF (respaldo)** + modal **Configurar Zebras** (detección, asignación de 2 USB, alias, DPI, offsets y «Imprimir prueba / ID»).
  - Integridad Firestore: `marcarImpresas()` solo se ejecuta sobre los grupos cuyo envío a Zebra respondió OK; ante falla parcial informa qué salió y qué falló, ofreciendo reintentar o abrir PDF de respaldo únicamente para los fallidos.
- **Service Worker, Manual y pruebas:** `sw.js` excluye explícitamente `localhost` y `127.0.0.1` en `fetch` y precachea `zebra-zpl.js` + `zebra-print.js`. Nueva guía `zebra-browser-print` en `manual/guias.js` y nueva suite `tests/zebra-zpl.js`.

### 4.376 Logo monocromo compacto de Visor en etiquetas 50×30 mm y timeout inicial 6 s en Zebra Browser Print (v21.346)

- **Logo monocromo compacto `^GFA` en `50×30 mm` (`zebra-zpl.js`):**
  - `logoGFA(dpi, true)` genera la versión compacta del emblema institucional (`24×24 dots` = `3×3 mm` a `203 dpi`, `^GFA,72,72,3,…`; `40×40 dots` a `300 dpi`, `^GFA,200,200,5,…`), ubicada exclusivamente en la franja superior izquierda de la cabecera con desplazamiento horizontal `X` del título para evitar superposiciones.
  - Integrado en todas las etiquetas operativas `50×30 mm` (Caja Principal, Interior y Unidad) y en `generarEtiquetaIdentificacion(uid, { formato: '50x30' })` (manteniendo el logo completo en `100×60 mm`), preservando intacta la quiet zone horizontal `>= 28 dots` (`3,5 mm` a `203 dpi`) del Code 128 (`^BCN`).
- **Paridad visual en vista previa y PDF de respaldo (`bultos.js`, `style.css`):**
  - Se agregó el mismo emblema monocromo compacto en la cabecera de `50×30 mm` (y `100×60 mm`) de `htmlVistaPreviaEtiqueta` (`logoMiniSVG`) y como polígono vectorial monocromo en el generador PDF de respaldo `50×30 mm`, logrando paridad exacta entre previsualización, PDF y ZPL.
- **Robustez en detección inicial (`zebra-print.js`):**
  - Se amplió `TIMEOUT_LISTAR_MS` de `2500 ms` a `6000 ms` para evitar falsos timeouts en equipos con `Broadcast Search` activo o durante el primer aviso de `Accepted Hosts`.
- **Pruebas:** ampliadas `tests/zebra-zpl.js` (`9 ok`) y `tests/etiquetas-mejoras.js` (`22 ok`).

### 4.377 Paginación sin truncamiento de bultos, guías visuales SVG animadas de empaque y «Editar desglose» en impresión (v21.347)

- **A. Eliminación del truncamiento ascendente en consultas `Contadores` (`tipo == 'bulto'`):**
  - Expuesto `startAfter` (junto a `endBefore` y `limitToLast`) en `window.firebaseFirestore` (`script.js` y `solicitar.html`), sin cambios en `firestore.rules` ni índices nuevos.
  - Nuevo `SAR_Bultos.consultarTodosBultos({ forzar, tamPagina = 3000, maxPaginas = 12, f, db })` en `bultos.js`: pagina en bloques de `3000` (`< 10.000`) con `startAfter(ultimoDoc)` hasta leer el universo completo, con caché en memoria de `20 s` invalidado automáticamente (`SAR_Bultos.invalidarCacheBultos()`) en toda escritura de bultos. `SAR_Bultos.listar(lim, opc)` lee todas las páginas antes de filtrar, ordenar descendente (`creadoEn || fechaRecepcion` y `folio` desc) y recortar si se pidió tope visual.
  - Migrados los 6 módulos dependientes (con respaldo paginado local con `startAfter`): `bodega-recepcion.js` (`forzar: true`), `fusion-segura.js` (`forzar: true`), `salud-inventario.js`, `existencias-busqueda.js`, `sync-local.js` (descarga completa paginada y retiro del listener `onSnapshot` truncado en 5.000), `traspaso-bodegas.js` y `etiquetas-entrega.js`.
- **B. Guías visuales SVG con micro-animación CSS y ejemplos claros en empaque (`bultos.js`, `style.css`, `index.html`, `ingresos-sin-oc-ui.js`, `regularizacion-ingresos.js`, `etiquetas-entrega.js`):**
  - Helpers puros reutilizables (`htmlGuiaEmpaque`, `estadoGuiaInterior`, `actualizarGuiaInterior`, `resumenEmpaqueExplicito`) con diagramas SVG lineales en paleta clínica Visor (`#132c52`, `#2563eb`/`#dbeafe`, `#94a3b8`, altura `52 px`, sin emojis, respetando `prefers-reduced-motion: reduce` y con realce en `:focus-within`): 3 cajas secuenciales (`1 → 2 → 3`), caja en corte frontal con pulso interno, y diagrama reactivo para «Unidades por etiqueta interior» (`0` solo caja grande, `1` mini-etiqueta por unidad, `> 1` subgrupo con mini-etiqueta compartida).
  - Botones rápidos **«Solo caja (0)»** y **«1 por unidad (1)»**, resumen explícito en negrita (p. ej. `9 grandes de 25 u. + 225 pequeñas de 1 u.`) y aviso preventivo cuando `unidadesPorInterior >= unidadesPorCaja`.
- **C. «Editar desglose» en `modalSeleccionImpresion`, auto `50×30 mm` y edición directa en salidas/entregas/traspasos:**
  - Nuevo `SAR_Bultos.editarDesgloseTanda` + panel inline «Editar desglose» dentro de `modalSeleccionImpresion` con **total de unidades bloqueado** (nunca modifica `Insumos` ni `Historial_Movimientos`), confirmación explícita si ya hubo impresiones previas, anulación + reemplazo atómico vía `reemplazarTanda` preservando `ingresoOpId`, `regularizacionId`, `oc`, `lote`, `vence`, `proveedor`, `bodegaActual`, `fechaIngreso`, `origen` y `entrega`, invalidación de caché y refresco inmediato del modal.
  - `SAR_Bultos.formatoInteriorPorDefecto`: preselecciona `50×30 mm` en la fila «Etiquetas Interiores / Contenido» cuando existe una Zebra `50×30` configurada en `sar-zebra-cfg`.
  - `imprimirPostCreacion` siempre abre `modalSeleccionImpresion` (heredando vista previa, Zebra USB y «Editar desglose» en Bultos, Recepción OC, Actas de Entrega, Solicitudes de Insumos y Traspasos), y `etiquetas-entrega.js` («¿Cómo va empacado?») permite editar directamente total/cajas/u-por-caja/interiores con guías SVG y resumen en vivo dentro del mismo modal.
- **Pruebas y verificación:** `tests/bultos-paginacion.js` (`5/5 ok`), `tests/etiquetas-mejoras.js` (`24 ok`), `tests/bultos-sacar.js` (`16 ok`), `tests/regularizacion.js` (`27 ok`), `tests/etiquetas-entrega.js` (`9 ok`), y verificación visual en Chromium (`tools/verificar.js`) sobre `#view-ingresos-sin-oc` y «Editar desglose» en estados `0`, `1` y `25` (`ok: true`, `scrollHorizontal: false`, `0` errores).

### 4.378 Empaque opcional de 3 niveles (Master -> Subcajas -> Unidades), escritura por writeBatch, envío paralelo Zebra por bloques de 60 y calibración X/Y independiente 50x30 mm (v21.348)

- **1. Modelo de 3 niveles, recursividad BFS y `writeBatch` (`bultos.js`, `script.js`, `lector-codigos.js`, `ingresos-sin-oc.js`, `regularizacion-ingresos.js`):**
  - Expuesto `writeBatch` en `window.firebaseFirestore` (`script.js`) y en `tests/firestore-memoria.js`.
  - Extendidos `planCajas`, `armarGrupoBultosCaja`, `crear`, `editarDesgloseTanda`, `reemplazarTanda`, `ingresos-sin-oc.js` y `regularizacion-ingresos.js` con soporte opcional de **3er nivel** (`etiquetarUnidades: true` cuando `1 < uInterior < porCaja`): Nivel 1 Caja Principal (`BUL-...`, `conUnidadesInternas: true`, `hijos: [subcajas]`), Nivel 2 Subcaja (`BUL-...`, `nivel: 'interior'`, `padre: master`, `hijos: [unidades]`) y Nivel 3 Unidad interna (`UNI-...`, `nivel: 'unidad'`, `enCaja: true`, `padre: subcaja`, `abuelo: master`, `grupo: master`, `estado: 'ETIQUETADA'`, `contenido: 1`). Las `UNI` emitidas por `sacarUnidades` o `suelta: true` (sin `enCaja: true`) conservan 100 % su semántica previa.
  - Recorrido recursivo BFS de ancestros y descendientes (sin límite de 1 salto) en `leerCajasTx` (consumo en cadena de unidad interna descuenta `-1` a subcaja y master; salida/traspaso completo de subcaja o master propaga a nietos; anti-doble-escaneo cubre `Master+Subcaja`, `Subcaja+Unidad` y `Master+Unidad`), `sacar`, `sacarUnidades`, `anularBultos`, `reemplazarTanda`, `lector-codigos.js` (`reubicarEtiqueta`), `escanear('conteo')`, `unidadesEtiquetas`, `leerCajasConciliacionTx` y `regularizacion-ingresos.js` (`sumarBultosActivosLote`).
  - Escritura particionada (`SAR_Bultos.escribirBultosEnLotes` en bloques `<= 400` ops) cuando las operaciones de bulto superan `180` documentos (p. ej. `1+9+225 = 235` o `editarDesgloseTanda` con `476` ops), manteniendo reserva de folios, `Insumos` e `Historial_Movimientos` atómicos dentro de `runTransaction`.
- **2. Interfaz de 3er nivel en los 5 formularios y `modalSeleccionImpresion` de 3 filas (`bultos.js`, `style.css`, `index.html`, `ingresos-sin-oc-ui.js`, `regularizacion-ingresos.js`, `etiquetas-entrega.js`):**
  - Checkbox opcional «Etiquetar también cada unidad dentro de las subcajas (3er nivel)», estado `'3niveles'` en el SVG animado de guía, aviso suave no bloqueante sobre `> 300` etiquetas y acotamiento limpio cuando `uInterior > porCaja`.
  - `modalSeleccionImpresion` ahora presenta 3 filas independientes: **Caja Principal** fija en `100×60 mm (Grande)` (no reducible), **Subcajas** seleccionable (`100×60` / `50×30`) y **Unidades** preseleccionadas en `50×30 mm (Pequeña)` (con `100×60` como respaldo), 3 pestañas de previsualización (`Caja Principal`, `Subcajas`, `Unidades`) y ancho fijo sin recorte (`.bu-sel-fmt` / `.bu-sel-fmt-fijo` en `198 px`).
- **3. Corrección de margen izquierdo en `50×30 mm`, calibración X/Y independiente por impresora y envío paralelo por bloques (`zebra-zpl.js`, `zebra-print.js`, `bultos.js`):**
  - Plantillas `100×60 mm` intactas byte a byte (cero cambios en coordenadas ni márgenes base).
  - En `50×30 mm` (producto e identificación): `^PW400^LL240` exacto, margen lateral simétrico de `3,2 mm` (`26 dots` a `203 dpi`) eliminando el recorte izquierdo del logo `^GFA`, línea `Va dentro de <subcaja>` en unidades de 3er nivel y aplicación segura de `^LH`/`^LS`/`^LT`.
  - Configuración independiente por impresora (`offset100x60: { x, y }` y `offset50x30: { x, y }`, `-5` a `+5 mm` en pasos de `0,5 mm`) dentro de cada tarjeta de `modalConfigurarZebras`.
  - `SAR_ZebraPrint.imprimirLotesEnrutados` agrupa por `uid`, despacha impresoras distintas en paralelo (`Promise.all`), encadena trabajos del mismo `uid` secuencialmente y divide envíos grandes en bloques de `60` etiquetas (`CHUNK_SIZE = 60`) con progreso en vivo (`onProgreso`).
- **4. Corrección de Monitor de Salud (`salud-inventario.js`):**
  - `acumLote` excluye `b.nivel === 'interior' || b.nivel === 'unidad' || b.enCaja === true` para eliminar doble/triple conteo y falsas alertas `EXCEDE_STOCK_LOTE` en empaques de 2 y 3 niveles.
- **5. Pruebas y verificación:** nueva suite `tests/bultos-3-niveles.js` (`6 ok`), ampliación de `tests/zebra-zpl.js` (`11 ok`), regresión completa de las 29 suites (`0` fallas) y verificación visual en Chromium (`tools/verificar.js`) sobre Ingresos sin OC 3 niveles (`1+9+225 = 235`), `modalSeleccionImpresion` (3 filas + 3 pestañas + `batch-set`) y `modalConfigurarZebras` (`ok: true`, `0` errores, `scrollHorizontal: false`).

### 4.379 Rediseño anti-solapamiento 50x30 mm, intercalado por subcaja y tarjeta animada de 3er nivel (v21.349)

- **1. Legibilidad y cero solapamientos en etiquetas `50×30 mm` (`zebra-zpl.js`, `bultos.js`):**
  - Plantillas `100×60 mm` intactas byte a byte (sin cambios de coordenadas ni fuentes).
  - Rediseñada `generarEtiqueta50x30` (`^PW400^LL240` a `203 dpi`, escalada proporcionalmente a `300 dpi`, manteniendo margen lateral simétrico de `26 dots` / `3,25 mm` y calibración `offset50x30`): 4 bandas verticales estrictas con separación mínima `>= 5 dots` vertical y `>= 4 dots` horizontal, fuentes críticas `>= 18 dots` (`Cabecera: 20`, `Nombre: 20`, `L:/V:: 19`, `Va dentro de: 18`, `Folio: 20`), nombre largo pre-truncado limpiamente a `<= 54` caracteres (`truncarNombre50`) para evitar sobreimpresión de 3ra línea en `^FB`, borde inferior `Y = 224 <= 232` y quiet zone Code 128 `>= 28 dots`.
  - Vista previa HTML `50×30 mm` en `bultos.js` alineada con la misma jerarquía (`L: ...`, `V: ...`, `Va dentro de ...`).
- **2. Orden intercalado por subcaja (`zebra-print.js`, `bultos.js`):**
  - Nuevo helper puro `intercalarSubcajasYUnidades(subcajas, unidades)` y opción `intercalarPorSubcaja` (activada por defecto en `modalSeleccionImpresion` cuando existen Subcajas y Unidades): si comparten impresora (`uid` + formato), genera un flujo único `[Subcaja 1, Uni 1.1..1.N, Subcaja 2, Uni 2.1..2.N, ...]` en bloques de `60` etiquetas; si van a impresoras distintas (`100×60` y `50×30`), mantiene envío paralelo por `uid` garantizando orden correlativo por subcaja en ambos rollos (y respaldo PDF coherente).
- **3. Tarjeta interactiva con animación SVG para el 3er nivel y mensajes claros (`bultos.js`, `style.css`, `index.html`, `ingresos-sin-oc-ui.js`, `regularizacion-ingresos.js`, `etiquetas-entrega.js`):**
  - Helper reutilizable `SAR_Bultos.htmlTarjeta3erNivel` / `actualizarTarjeta3erNivel`: tarjeta horizontal clickeable sin emojis en paleta clínica Visor (`#132c52`, `#2563eb`, `#eff6ff`, `#94a3b8`), badge dinámico (`3er nivel` / `3er nivel activo`), subtítulo con conteo exacto de unidades `50×30 mm` y diagrama SVG animado en cascada (`Caja Grande → Subcaja → Unidades 50×30`, respetando `prefers-reduced-motion: reduce`), aplicada en los 5 formularios de empaque.
  - Mensajes aclaratorios en filas vacías (`0`) de `modalSeleccionImpresion` (Subcajas y Unidades indicando «Editar desglose» / «3er nivel») y eliminación de la duplicación de `(N etiquetas)` en el resumen de «Editar desglose».
- **4. Pruebas y verificación:** ampliadas `tests/zebra-zpl.js` (`13 ok`, auditoría 2D de coordenadas/fuentes `50×30` + intercalado misma/distinta impresora) y `tests/bultos-3-niveles.js` (`7 ok`), verificación visual en Chromium (`tools/verificar.js`, `18/18` pasos OK, `0` errores, `scrollHorizontal: false`) y Guardián completo en `0 AVISO · 0 FALLA`.

### 4.380 Control independiente de oscuridad (~SD) y velocidad (^PR) para ambas Zebra ZD230 (v21.350)

- **Emisión ZPL de oscuridad y velocidad (`zebra-zpl.js`):**
  - Nuevos helpers puros `clampOscuridad` (`0..30` → `~SD00`..`~SD30`, emitido inmediatamente antes de `^XA`) y `clampVelocidad` (`2..6` ips en ZD230 → `^PR2`..`^PR6`, emitido tras `^CI28`), aplicados en `generarEtiqueta100x60`, `generarEtiqueta50x30` y `generarEtiquetaIdentificacion` sin modificar ninguna coordenada, fuente ni margen.
  - Cuando no se pasan `oscuridad`/`velocidad` en `opc`, no emite `~SD` ni `^PR` (compatibilidad total con llamadas directas).
- **Preferencias independientes por impresora (`zebra-print.js`, `bultos.js`, `style.css`):**
  - Agregados `calidad100x60` y `calidad50x30` en `sar-zebra-cfg` (`localStorage`), con valores por defecto **`oscuridad: 30`** y **`velocidad: 2` ips (`5,0 cm/s · Máxima nitidez`)** y helper puro `calidadParaFormato(formato, cfg)` usado tanto en `imprimirLotesEnrutados` como en `imprimirPrueba`.
  - Controles independientes **Oscuridad (0–30)** y **Velocidad de impresión** (mostrando ips y cm/s: `2 ips (5,0 cm/s)` a `6 ips (15,2 cm/s)`) dentro de cada tarjeta de `modalConfigurarZebras`.
- **Pruebas y verificación:** ampliada `tests/zebra-zpl.js` (`14 ok`), verificación visual en Chromium (`tools/verificar.js`, `ok: true`, `0` errores, `scrollHorizontal: false`) y Guardián completo en `0 AVISO · 0 FALLA`.

### 4.381 Flujo secuencial de Recepción Conforme Parcial en Seguimiento de OC (v21.351)

- **Regla diferenciada de incidencias (`recepcion-conforme.js`):**
  - Nuevos helpers `incidenciasAbiertas` e `incidenciasBloqueantes(oc, parcial)` en `validar()`: cuando la recepción conforme es **parcial** (`d.parcial === true`), las incidencias abiertas de tipo `FALTANTE` no bloquean el envío y se muestran en una nota informativa neutra dentro del modal (`#rc-inc-info`), manteniendo intacto el bloqueo para incidencias no-faltante (`DANADO`, `VENCIMIENTO_CORTO`, `DISTINTO`, `OTRO`) y para cualquier incidencia abierta en recepciones conformes totales (`d.parcial === false`).
- **Historial de conformidades por recepción y banner dinámico (`recepcion-conforme.js`, `seguimiento-oc.js`):**
  - Cada emisión persiste en `oc.recepcionesConformes[]` (`recIds`, `nombreBase`, `nombreArchivo`, `alcance`, `fecha`, `documentos`, `lineas`, `parcial`, `correo`) y marca las recepciones cubiertas (`rec.conforme.enviada = true`), manteniendo `oc.recepcionConforme` sincronizado con la última emitida para 100 % retrocompatibilidad con OC históricas.
  - `bannerSiguiente()` y las filas de «Recepciones y recepción conforme» usan `recsPendientesDeConforme(oc)` / `idsRecepcionesCubiertas(oc)`: tras emitir la parcial de `REC-1`, la OC queda abierta mostrando «Recibir lo que falta» y el faltante; al ingresar `REC-2`, vuelve a habilitar el botón de recepción conforme con correo (tanto en el banner como con el acceso directo «Enviar conforme» en la fila de `REC-2`).
- **Alcance aislado por entrega en PDF, Word y correo (`recepcion-conforme.js`, `recepciones-conformes.js`):**
  - `abrir()` preselecciona por defecto únicamente las recepciones aún sin conformidad enviada (`lineasDeRecepciones`, `guiasDeRecepciones`, `nombreBaseActa`), generando nombres correlativos (`RC<OC>.pdf`, `RC<OC>_02.pdf`/`.docx`) sin arrastrar guías ni repetir ítems de `REC-1` y sin pisar archivos de entregas previas. Cuando `REC-2` completa el saldo (`pend === 0`), emite con `parcial: false` y encabezado/correo de cierre total para cuadrar sin discrepancias con `bitacora-oc.js`.
  - En `recepciones-conformes.js` (`datos`, `cuerpoWord`, `ofrecer`), en OC multi-entrega el documento de cada `REC` usa por defecto `lineasDe(rec)` incluso al completar la orden, conservando «Acumulado completo» solo como opción explícita manual.
- **Resolución automática de `FALTANTE` (`seguimiento-oc.js`):**
  - `aplicarRecepcion()` y `recepcionConStock()` resuelven automáticamente en la misma transacción las incidencias `FALTANTE` abiertas cuyo producto llega a pendiente `0`, dejando evento `INCIDENCIA` en `Seguimiento_OC/{id}/Eventos` (`resueltaAutomaticamente: true`, `resueltaConRecId`). Al anular esa recepción (`anularRecepcion`), las incidencias cerradas automáticamente por ella vuelven a `ABIERTA`.
- **Pruebas y verificación:** nueva suite `tests/oc-recepcion-parcial.js` (`5 ok`, incluyendo cuadre en `bitacora-oc.js` y reversa por anulación), regresión de `tests/oc-guia-adicional.js` y `tests/unidad.js`, verificación visual en Chromium (`tools/verificar.js`, `ok: true`, `0` errores, `scrollHorizontal: false`) y Guardián en `0 AVISO · 0 FALLA`. Sin cambios en `firestore.rules` ni índices.

### 4.383 Una bodega de recepción transitoria por cada bodega, creada en lote (v21.353)
- **Pedido:** que cada bodega tenga su bodega de recepción transitoria (4.372), para que lo que ingresa o se traspasa no lo absorba lo adeudado de la principal, sin crearlas una por una. Trabajo en paralelo con Antigravity (4.384: los flujos de entrada sugieren la recepción).
- **`bodega-recepcion.js`:** `planificarRecepcionesEnLote(bodegas)` (puro) lista las bodegas activas que no son recepción ni están archivadas e indica si ya tienen la suya (por `bodegaDestino` de una recepción activa o por el nombre «Recepción · X» ya usado). Se sugieren marcadas principal, despacho, satélite y transitoria; carro de paro y centros externos quedan sin marcar. `crearRecepcionesEnLote(seleccion)` (solo admin) crea cada una con `construirDocBodegaRecepcion` en su propia transacción con id determinista `rec-<slug del destino>`: si ya existe se omite, así repetirlo no duplica. Copia el encargado de la principal; guarda `creadoEnLote`, `creadoPor`, `creadoEnISO`. Las bodegas existentes no se tocan.
- **Pantalla:** botón «Crear recepción transitoria para cada bodega» en Gestión de Bodegas → modal con casillas, Esc para cerrar, botones de 44 px, todo escapado.
- Sin cambios en `firestore.rules` (Bodegas: escritura de admin). Prueba 7 nueva en `tests/bodega-recepcion.js`. Guía del manual actualizada.

### 4.384 Sugerencia opcional de Bodega de Recepción Transitoria en flujos de entrada y traspasos (v21.353, Antigravity)

- **Helper puro `SAR_BodegaRecepcion.recepcionDe(nombrePrincipal)` (`bodega-recepcion.js`):**
  - Consulta en memoria (`catalogo` / `__sarBodegasCache`) la bodega `RECEPCION_TRANSITORIA` activa vinculada por `bodegaDestino` (o `bodegaDestinoId`) a una bodega principal. Devuelve `null` si no existe, si está archivada o si se consulta una bodega que ya es de recepción transitoria.
- **Aviso contextual con botón opcional «Ingresar en Recepción · X» (sin forzar destino):**
  - Cuando el usuario elige como destino una bodega principal que posee una bodega de recepción transitoria activa, se muestra un aviso `.brt-banner` con el botón **«Ingresar en Recepción · X»** que cambia el selector de destino (y refresca el aviso al banner activo de recepción transitoria) únicamente si la persona decide pulsarlo:
    - `seguimiento-oc.js`: recepción de OC cuando está marcado «Ingresar lo recibido al stock» (`#r-stock` y `#r-dest`).
    - `ingresos-sin-oc-ui.js`: cabecera de Ingresos sin OC (`#movimiento-destino`, omitido en devolución de préstamo).
    - `regularizacion-ingresos.js`: selector `#reg-bodega`.
    - `traspaso-bodegas.js`: destino `#tb-hasta` (actualizando `#tb-recep-aviso` al cambiar destino sin perder selección/cantidades y evitando sugerirla si el origen ya es esa misma bodega de recepción).
- **Pruebas:** nueva suite `tests/recepcion-sugerida.js` sobre `tests/apoyo/fsmem.js` (lookup `recepcionDe`, `sugerirRecepcionDestino`, traspaso hacia recepción preservando 100 % disponibilidad ante sobregiro en la principal y verificación de escape/selector en los 4 flujos). Sin cambios en `firestore.rules`, índices ni versión (versión diferida a integración).

### 4.385 Revisión completa del sitio (Antigravity, B.A., Sherlock): recepción transitoria, datos inventados, portada y secciones en pausa (v21.354)
- **Pedido:** probar con Antigravity el flujo de recepción transitoria, revisar cada segmento con los agentes y aplicar lo que se encuentre; ocultar lo que no cumple función; mejorar las alertas de la portada.
- **Stock (B.A., 11 + 4 hallazgos; Antigravity, `tests/recepcion-e2e.js`, 20 casos):**
  - El ID de Mercado Público ya no basta para elegir la ficha destino al consolidar o traspasar (el glucosado entraba en el fisiológico): también debe coincidir o parecerse el nombre. Mismo criterio en `heredarSAR` (`buscar-ficha.js`). Con el mismo código SAR solo separan los números y la talla, no la unidad escrita.
  - Consolidar: lo adeudado en la principal **se queda en la recepción** (con sus bultos) y el resto pasa; si solo queda eso, se bloquea. Se revalida en la transacción. Bultos releídos al ejecutar; asignaciones de ubicación en 0; nombres con espacios sobrantes; ficha destino normalizada, nunca en cuarentena ni fusionada; cadena de fusiones completa; más de 1.000 fichas por páginas.
  - Nada entra a una bodega **archivada** (`exigirBodegaActiva`, una sola función): ingresos, regularización, OC, traspasos y carga masiva. Devoluciones y anulaciones van a la principal. «Eliminar bodega» exige bodega vacía.
- **Datos inventados que se mostraban en producción (eliminados):** 4 bandejas de ejemplo con enfermeros que no existen (`visor-adquisiciones.js`), «12% más que ayer» fijo en Historial (ahora «Ayer: N») y «8.2 Días» de rotación fijo en Informes, también en el Excel y el PDF. Regla: ningún número de pantalla se escribe a mano.
- **Portada (`inicio-alertas.js`):** un solo panel «Qué atender» reemplaza Acción inmediata, seis tarjetas y dos tablas. «Stock crítico» marcaba 395 de 643 fichas contra un mínimo de 50 por defecto; ahora se mide por consumo real de 60 días (sin stock / alcanza ≤ 15 días), sumando bodegas y restando lo adeudado. Un mínimo propio (≠ 50) sí avisa. Año de vencimiento imposible = «Fecha por corregir». Informes usa los mismos números.
- **Secciones en pausa (`data-pausa` en index.html, `secciones-pausa.js`):** Solicitudes de compra, Compras ágiles, Flujo y plazos, Tablero SDC/OC, Recepción dinámica, Despachos a red, Seguimiento SLA, Inventario semanal y Análisis rotación. Sin registros reales al 21-12-2026. No se borran: se abren desde Configuración → «Secciones en pausa». Para devolver una, quitar `data-pausa`.
- **Usuarios:** la lista usaba `orderBy('fechaRegistro')` y Firestore dejaba fuera 7 de 11 cuentas; ahora salen todas y las de formato antiguo se marcan «PERFIL ANTIGUO».
- **Informes:** 33 movimientos antiguos (planilla de Sheets) salían «Invalid Date» y en 0: se leen sus campos (`fecha`, `insumo_nombre`, `tipo`, `cantidad`, `usuario`).
- **Velocidad (`catalogo-vivo.js`):** el catálogo pesa ~17 MB (fotos incluidas) y 12 módulos lo descargaban cada uno; ahora se lee una vez por sesión y se mantiene al día con un `onSnapshot`.
- **Pantalla:** `.btn-secondary` y la familia `.btn-outline-*` no existían en style.css; aviso «Ingresar en Recepción · X» en Ingresos sin OC (un segundo listener lo borraba y el primer clic se perdía); pestañas cortadas en el teléfono (Informes, Configuración); filtros de Historial; botón de crear en lote solo para administradores.
- **Repositorios de GitHub:** no se suma ninguna librería al sitio. axe-core queda como candidata para revisar accesibilidad en `tools/`, no en producción.
- Sin cambios en `firestore.rules`. Pruebas nuevas: `recepcion-correcciones`, `recepcion-e2e`, `inicio-alertas`, `catalogo-vivo`.

### 4.386 Agente «Tawnia», tableros de referencias y portada sin bordes laterales (v21.355)
- **Pedido:** un agente que busque referencias y funcionalidades en Pinterest, que las guarde en tableros (la cuenta se comparte con otros proyectos) y que el sitio no se sienta hecho con IA.
- **Agente `tawnia`:** referencias antes de diseñar (Face revisa después). Solo usa tableros privados «VISOR · …», ritmo lento, se detiene ante un 429, máximo 3 propuestas aterrizadas a una pantalla.
- **Tableros y propuesta:** en `docs/IDENTIDAD_VISUAL.md`. La propuesta «Etiqueta de bodega» no se aplica sin aprobación de Matías.
- **Corrección:** las fichas de «Qué atender» (4.385) salieron con un borde de color a la izquierda, prohibido por la guía de identidad desde v21.70. Se quitó; el estado lo dan el número, el ícono y el texto.
- Sin cambios en `firestore.rules` ni en datos.

### 4.387 Identidad «Etiqueta de bodega» en Inicio y Existencias (v21.356)
- **Pedido (Matías, 21 y 22-12-2026):** aplicar la propuesta partiendo por Inicio y Existencias; ocultar la mención al RUT que ya no se usa; mantener Bandejas de Turno. **El diseño de las etiquetas impresas no se cambia: están en uso.**
- **Alcance:** `identidad.css` (después de style.css) cubre el menú, la barra superior, la barra inferior, `#view-panel` y `#view-inventario`. El resto de las pantallas sigue igual hasta que Matías lo pruebe. No toca bultos.js, zebra ni ninguna impresión.
- **Forma:** celdas separadas por línea en vez de tarjetas; cifras grandes; rojo y amarillo sólidos solo donde hay un problema. Letra Barlow (OFL) guardada en `assets/fonts/` y en el precache: antes el CSS pedía «Inter» sin cargarla y cada equipo mostraba otra.
- **Inicio:** «Qué atender» como etiqueta; bloques «Por recibir» y «Por entregar» (`inicio-pendientes.js`) con datos que ya leían la campana y las solicitudes; un número que aún no se conoce se muestra «…», nunca 0. Se quitó «Análisis IA»: no usaba IA, repetía las alertas y contaba contra el mínimo de 50 por defecto.
- **Existencias:** 4 columnas visibles (Producto, Disponible, Vence primero, Alcanza para) y el producto elegido se abre al costado, o desde abajo en el teléfono, con forma de etiqueta (`existencias-etiqueta.js`). Sus botones aprietan los de la fila, así permisos y bloqueos por reserva son los mismos. Código, Contable, Bodegas, Valor y Acciones se pueden volver a mostrar con «Columnas». Orden nuevo: vence primero, menos unidades, nombre.
- **«Alcanza para»** usa el mismo consumo diario de la portada (`SAR_InicioAlertas.consumoDiario`) y solo se calcula sin filtro de bodega.
- **Se quitaron** el botón «ALTERNATIVA» (no hacía nada) y un bloque oculto con actividad inventada. «Stock crítico» ya no se marca contra el 50 por defecto (4.385).
- **Nombres:** `SAR_Id.nombre` muestra «Jeringa 5 ml» en vez de «JERINGA 5 ML». Es solo visual: se guarda, se busca y se imprime igual que antes.
- **RUT:** la tarjeta «Datos de pacientes antiguos» salió de Configuración; la herramienta queda en Configuración → «Secciones en pausa» (superadmin). El RUT del proveedor se mantiene: lo exigen la recepción conforme y las órdenes.
- Sin cambios en `firestore.rules`.
- **Revisión de Antigravity (rama `qa/identidad`, 4 roles × 3 anchos, 30 casos nuevos en `tests/identidad`, `existencias-etiqueta` e `inicio-pendientes`):** 8 hallazgos, todos corregidos antes de publicar. Los graves: la ficha decía «No queda en ninguna bodega» con todo el stock reservado (ahora muestra Reservado y En bodega), y el desglose ensanchaba la tabla (`max-width: 0` en su celda y desplazamiento propio). También: un conteo que no se pudo leer queda «…» y no 0; «Alcanza para» se puede activar en el teléfono; contraste AA.
- «Estado por ubicación» pasó de tarjetas con «EN OPERACIÓN» escrito a mano a una tabla de bodegas, productos y unidades.

### 4.388 Identidad: punto medio entre la anterior y «Etiqueta de bodega» (v21.357)
- **Pedido (Matías, 22-12-2026):** la de v21.356 responde, pero quedó muy básica y pierde lo avanzado; la anterior era demasiado. Buscar un punto medio.
- **Solución:** `identidad.css` rehecho con las reglas de `docs/IDENTIDAD_VISUAL.md` (vuelven menú azul, íconos, fotos, paneles con sombra suave y esquina recta; se quedan cifras grandes, 4 columnas y ficha del producto). La ficha lleva banda azul. Sin cambios de flujo ni de datos.
- **Íconos que no existían en Phosphor** y salían vacíos: Bandejas, crear recordatorio, merma. El botón del menú en el teléfono era blanco sobre blanco.
- Etiquetas impresas sin cambios.
- **Pie del menú plegable (Matías, 22-12-2026):** desde «Estado de red» hacia abajo le quitaba espacio al resto. `menu-pie.js`: cerrado por defecto, una línea «Más opciones» con conexión y versión, y «Salir» siempre a la vista. Recuerda la elección por equipo (`sar_menu_pie`). Si la pantalla activa está dentro y el pie está cerrado, el botón se marca. «En línea» ahora es el estado real del equipo (antes decía «Online» siempre). No reactiva `menu-lateral.js`, que sigue apagado (v21.73).

### 4.389 Un superadmin aparecía como operador con la conexión lenta (v21.358)
- **Caso (Matías, 22-12-2026):** al abrir otra pestaña, el Visor mostró «Rol No Definido» y ocultó los menús de administrador; al recargar apareció bien. Firestore respondió «no existe» desde la copia local, sin haber hablado con el servidor, y el Visor lo dio por cierto.
- **Solución:** `perfil-rol.js` escucha el perfil. «No existe» solo vale si lo dice el servidor. Si el perfil está en el equipo se usa de inmediato; si no, espera hasta 20 s (4 s sin internet) con «Verificando permisos…» y luego sigue como operador con «Permisos sin confirmar». Cuando llega el perfil, o si el rol cambia, los menús se corrigen solos, sin recargar.
- Se quitó el intento de crear un perfil superadmin desde el navegador (las reglas ya lo rechazaban desde v21.249).
- Solo cambia lo que se muestra: los permisos los siguen decidiendo las reglas de Firestore.

### 4.390 Correos previos y PDF de Términos de Referencia al ingresar OC — Fase 1 (v21.359)
- **Pedido (Matías, 22-12-2026, coordinado con Claude):** al ingresar una orden de compra desde `formDesdePDF()` (`seguimiento-oc.js`), mostrar los correos previos encontrados en la bitácora de Gmail ya activa en producción (`Contadores/config-bitacora`, `accion: 'leer'`) y permitir subir el PDF de Términos de Referencia (TDR) para proponer plazos, fecha de aceptación y cláusula de multas con el texto de origen visible.
- **Sin tocar Apps Script ni `script.js`:** `bitacora-oc.js` expone `leerDatosCache()` (pide `accion: 'leer'` una sola vez por ingreso y la reutiliza; si falla o no está configurada, la OC se ingresa igual), `buscarCorreosPrevios()` (coincidencias exactas por OC, memo, SDC y CDP sobre `ocs` + `sueltos`, con extracto corto, nombres de adjuntos y enlace directo a Gmail) y `extraerPropuestasDeCorreos()`. Nunca se guardan cuerpos de correo en Firestore.
- **TDR sin duplicar lectores:** `oc-lector.js` amplía `extraerCorreo()` (acepta plazos de aceptación en horas, entrega en días hábiles, aviso informativo de días corridos, fecha de aceptación validada y cláusula de multas con porcentaje/tope y texto de origen) y suma `leerTDR()` reutilizando `cargarPdfJs` y el OCR local del navegador (`cargarTesseract`). El archivo TDR se adjunta a la orden con `guardarFile(..., 'Términos de referencia')`.
- **Propuestas con confirmación explícita:** plazos (`aceptarHoras`, `plazoDiasHabiles`), fecha de aceptación (`aceptada`) y cláusula de multas (solo referencia en `datos.clausulaMultas`) se muestran como propuestas con su texto literal de origen y botón «Confirmar y aplicar» / «Deshacer». Dato no encontrado queda vacío, nunca inventado; `multa.estado` nunca cambia automáticamente (permanece en `por_evaluar`). Al cambiar plazo o fecha de aceptación se recalcula `fechaLimite` con `sumarHabiles()`.
- **Diseño (punto medio, `docs/IDENTIDAD_VISUAL.md`):** tarjetas `--shape-card` sin bordes laterales de color, indicador por punto de color e íconos Phosphor, contraste AA y escapado estricto con `esc()` en todo texto proveniente de correo o PDF.
- **Sin cambios** en `firestore.rules`, `script.js`, `SCRIPT_BITACORA`, `bultos.js` ni etiquetas impresas. Pruebas unitarias en `tests/tdr-correos-oc.js` con textos sintéticos sin datos personales.
- **Fase 2 (solo diseño en PR, sin implementar aún):** acción `buscar` en `SCRIPT_BITACORA` restringida a campos estructurados y validados (`numeroOC`, `memo`, `sdc`, `cdp`, `correoProveedor`), nunca consulta libre de Gmail, con tope de resultados y ventana de fechas.
- **Revisión de Claude antes de publicar:** un correo que dice «no ha sido aceptada» ya no propone fecha de aceptación (solo frases afirmativas, sin negación ni pregunta); la fecha del correo se toma en hora de Chile (de noche quedaba un día después); se leen «tres (3) días hábiles» y las frases cortadas en dos líneas por el PDF; el plazo de reposición por rechazo no se confunde con el de entrega; confirmar una propuesta conserva los avisos de la lectura; «Deshacer» no borra lo que se escribió a mano; la bitácora se vuelve a leer si pasaron 10 minutos.
- **Afinado con un TDR real de la Corporación (22-12-2026):** la cláusula se toma de la tabla «MULTAS Y SANCIONES:» y no de la forma de pago, que la menciona antes; se guarda además como regla (`datos.multaRegla`: porcentaje por día hábil, topes en días y en %, plazo de descargos y de pago). Se propone el contacto del proveedor desde «Identificación del oferente».

### 4.392 Avisos de plazo y guía de multas en las órdenes (v21.361)
- **Pedido (Matías, 22-12-2026):** que el sistema avise cuando una orden está fuera de plazo y oriente cómo proceder con la multa.
- **Base:** Circular N° 01/2026 del Departamento de Compras (punto IX), instructivo de pago con multas en curso (18-11-2026) y un TDR real, leídos en el correo de compras; Decreto 661/2024, arts. 135 a 140 (cláusula previa, tope, descargos, resolución fundada).
- **Avisos** (`plazos-oc.js`): campana «Órdenes fuera de plazo y multas» y «Órdenes que vencen hoy o mañana», y un conteo en Inicio. Incluye lo que llegó completo pero tarde y no se notificó, y los descargos vencidos sin informe. No avisa de órdenes históricas ni cerradas (salvo una multa en curso).
- **Ficha de la orden, «Atraso y multa»:** días hábiles por entrega, multa estimada y 5 pasos con fecha. Los días van desde el siguiente al vencimiento hasta el de recepción, ambos incluidos (criterio de la Dirección, 21-12-2026; el ejemplo de la Circular cuenta distinto). Comprobado con dos casos ya calculados por la Corporación: mismos días y montos.
- **Límites:** el monto es una estimación; el Visor no envía correos ni decide multas; los textos se copian y lo que falta sale «[completar]». Registrar pasos es solo del administrador y queda en la bitácora de la orden.
- **Datos:** `multaProceso` y `multaCalculo` en la misma orden. Sin colecciones ni reglas nuevas.

### 4.391 Lectura automática incremental del correo y Directorio de Proveedores (v21.360)
- **Pedido (Matías, 22-12-2026, coordinado con Claude):** reemplazar el diseño de consulta desde el cliente por una revisión incremental automática en el propio Apps Script y construir un directorio de proveedores (`#view-proveedores`) alimentado por las órdenes de compra (`Seguimiento_OC`) y los contactos extraídos del correo completo.
- **Parte 1 — Revisión incremental en `SCRIPT_BITACORA` (`bitacora-oc.js`, v3):**
  - `instalar()` elimina todos los disparadores antiguos (incluidos los horarios `07:00`, `12:00` y `17:00`) y crea un disparador cada 15 minutos (`revisar`, búsqueda incremental desde `d.ultima` con margen de 1 día para respuestas en hilos) más un barrido completo de 10 días una vez al día de madrugada (`revisarDiario`, 03:00 hora de Chile).
  - Usa `LockService.getScriptLock()` (`tryLock(5000)` + `finally { releaseLock() }`) para evitar cruces entre revisiones y escribe `visor_bitacora_oc_v2.json` en Drive solo si hubo cambios (conservando todos los datos ya guardados).
  - Nueva acción `actualizar` con el mismo token y **cero parámetros ni consultas desde el cliente**: respeta un mínimo de 60 s entre pasadas, corta a los 20 s y devuelve el mismo formato que `leer` más `scriptVersion: 3` y `contactos`.
  - Compatibilidad con el script v2 actual en producción: si la respuesta no trae `scriptVersion >= 3`, el Visor continúa funcionando con `leer` y avisa en Configurar / Bitácora / Proveedores que falta pegar la versión actualizada del script y volver a ejecutar `instalar`.
  - En `formDesdePDF()` (`seguimiento-oc.js`) se muestran de inmediato los correos ya guardados (`leerDatosCache`) y se refresca en segundo plano con `actualizarDatosCache()`.
- **Parte 2 — Directorio de Proveedores (`proveedores.js`, `firestore.rules`, `seguimiento-oc.js`):**
  - `SCRIPT_BITACORA` extrae contactos desde el cuerpo completo del correo (donde vive la firma, más allá del resumen de 450 caracteres): nombre y correo del remitente externo, teléfonos chilenos (`+56`, 9 dígitos o fijos regionales), cargo si aparece, fecha y órdenes asociadas; excluye dominios propios (`cormumel.cl`, `vivirsalud.cl`), casillas automáticas (`noreply`, etc.), `mercadopublico.cl` y `chilecompra.cl`. Nunca se guarda el cuerpo del correo.
  - Nueva vista `#view-proveedores` en menú **Compras** (solo oculta a `enfermero` como Compras): buscador, filtros (`Todos`, `Con datos por confirmar`, `Sin contacto`, `Con OC`) y ficha con Razón social, RUT, correos, teléfonos, contactos, órdenes de compra y último correo.
  - Nueva colección `Proveedores` (`id = RUT normalizado`, ej. `76506381-K`) con regla en `firestore.rules` (`allow read, create, update: if isStaff(); allow delete: if isAdmin();`, **pendiente de publicación manual de reglas por Matías**): cada dato descubierto del correo entra como `estado: 'nuevo'` («nuevo, sin confirmar») con origen y fecha, sin pisar ni borrar nunca datos confirmados o ingresados a mano; el usuario puede confirmar, editar o descartar (los descartados se guardan en `descartados[]` y no vuelven a aparecer). Si las reglas aún no están publicadas (`permission-denied`), la vista avisa con claridad y sigue funcionando en solo lectura.
  - En la ficha de cada OC (`seguimiento-oc.js`, `pintarDetalle`) se agrega el bloque «Contacto del proveedor» con botón directo «Ver ficha del proveedor».
- **Pruebas:** `tests/proveedores.js` (extracción de firma completa, exclusión de dominios propios/automáticos, fusión segura sin pisar confirmados, descartados que no reaparecen, compatibilidad con script v2 y verificación de contrato de `SCRIPT_BITACORA` v3) + regresión `tests/tdr-correos-oc.js`, sin datos personales reales.
- **Sin cambios** en `plazos-oc.js`, `avisos-campana.js`, Inicio, `bultos.js` ni etiquetas impresas; en `script.js` solo se registró la vista `view-proveedores`.

### 4.393 Correos por atender y novedades de la orden (v21.362)
- **Pedido (Matías, 22-12-2026):** en compras.sar llegan demasiados correos y se le pasan los importantes; quiere verlos en el Visor, buscar, saber qué le preguntan, si debe responder y en qué estado está. Además, que cada orden muestre arriba lo que se avisa por correo (retraso, cambio), con botón al correo y botón para actualizar.
- **Medición previa (solo lectura):** de los 50 hilos más recientes de la bandeja, 24 eran avisos automáticos del propio Visor, 4 publicidad y 22 de personas. Por eso la bandeja excluye esos avisos.
- **`correo-lectura.js` (puro):** pedido, plazo, tema y estado de cada hilo con reglas escritas, no IA: siempre se muestra la frase original. Un asunto urgente sin pedido claro no se esconde. Las copias dirigidas a otra persona quedan en «Informativos», salvo que sean urgentes o venzan hoy o mañana.
- **`correos-bandeja.js`, vista `#view-correos` (solo administradores):** Por responder, Esperando respuesta (a los 2 días hábiles sugiere insistir), Informativos y Al día. La marca de una persona vale hasta que llega un correo nuevo en el hilo.
- **`novedades-oc.js`:** tablero al inicio de la ficha de la orden, con los correos que ya guarda la Bitácora.
- **`SCRIPT_BITACORA` v4:** acciones `bandeja` (revisa, mínimo 60 s entre pasadas) y `bandeja-leer`, con `TOKEN_BANDEJA` aparte porque la clave de la Bitácora la lee todo el equipo. 30 días, máximo 150 hilos y 6 correos por hilo, sin enlaces (un correo real traía una clave de acceso en la dirección). Nunca envía, borra ni etiqueta. «Copiar el código» entrega las claves ya puestas.
- **Datos:** colección `Bandeja_Correo` (`config` y un documento por hilo) con regla solo para administradores, **pendiente de publicación manual por Matías**. Sin la regla o sin el script nuevo, la vista lo explica y el resto del Visor funciona igual.
- **Avisos al instante (webhook):** Mercado Público no describe ninguno en su página de la API y Gmail exigiría Pub/Sub en Google Cloud. Se usa revisión cada 15 minutos más el botón.
- **Sin cambios** en etiquetas impresas, stock ni recepción. Pruebas en `tests/correo-lectura.js`.

### 4.394 Identidad en todas las pantallas y ficha al lado de la lista (v21.363)
- **Pedido (Matías, 22-12-2026):** llevar el estilo nuevo a lo que faltaba, sobre todo Seguimiento; que se entienda la seguidilla de estados sin agobiar; y que abrir un detalle **no tape** lo que está debajo.
- **`identidad-vistas.css`** (clase `idv` en 39 secciones): letra Barlow, un solo nivel de paneles, estados rectos, texto en minúscula normal. Solo presentación. Las etiquetas impresas y sus vistas previas quedan excluidas.
- **Regla nueva, lista y ficha:** en pantalla ancha (1200 px o más) la ficha se abre al lado y la lista sigue a la vista, con la elegida marcada. En pantalla angosta ocupa su lugar y al volver se recupera el punto. Aplica a Seguimiento y a Bitácora de órdenes, que antes abría una ventana completa encima.
- **Recorrido de la orden:** una línea con 5 pasos y su fecha (Enviada, Aceptada, Recibida, Recepción conforme, Cerrada). Reemplaza la tarjeta «Plazo de la orden». «Atraso y multa» parte plegado, porque su título ya dice el atraso.
- **Lo escrito no se pierde:** comentario, etapa y montos sin guardar sobreviven a un cambio en tiempo real y a mirar otra orden. El comentario se guarda en la orden donde se empezó.
- **Referencias (Pinterest):** línea de etapas de Maersk Go, tablero con lista a la izquierda y detalle al lado, y línea de actividad de Attio. Solo el principio.

### 4.395 Prioridad, tiempos de revisión y avisos de respuesta en los correos (v21.364)
- **Pedido (Matías, 22-12-2026):** ordenar los correos pendientes por prioridad (Eisenhower), con tiempos de revisión, y que avise cuando llega la respuesta para cerrar el ciclo.
- **Prioridad:** importante (multa, atraso, recepción conforme, oferta) por urgente (vence hoy o mañana, o el correo lo dice). Ahora: el mismo día. Con fecha: 2 días hábiles. Respuesta rápida: 1. Puede esperar: 5. El plazo escrito en el correo manda si es antes. La persona puede cambiar la prioridad y la fecha.
- **Te respondieron:** si llega respuesta a algo que se preguntó o que se dejó «Espero a otro», avisa una vez en pantalla y queda en la campana hasta abrirlo, aunque sea un acuse.
- **Campana:** suma respuestas, correos para hoy o atrasados, y preguntas sin respuesta hace 2 días hábiles. Se revisa cada 5 minutos en cualquier pantalla. Ahora también se ve en el teléfono, donde estaba oculta.
- **Seguridad (revisión de Amy):** la dirección del script se guarda junto a la clave de la bandeja y solo la cambia un administrador; `Contadores/config-bitacora` también exige administrador en `firestore.rules` (**pendiente de publicar**). Al cerrar sesión se borran los correos de la memoria y de la página.
- **En manos de Antigravity:** 4.396 (v21.365), Mercado Público y resumen diario por correo, apagado por defecto y con solo dos destinatarios posibles.
### 4.396 Consulta oficial de Mercado Público y avisos diarios de correos pendientes (v21.365)
- **Pedido (Matías, 22-12-2026, coordinado con Claude):** sumar al Apps Script (`SCRIPT_BITACORA` v5) la consulta a la API pública de Mercado Público con caché en Drive y un resumen diario opcional de «Correos por atender» usando las mismas reglas del Visor, sin tocar la interfaz ni las pantallas en desarrollo paralelo.
- **Parte 1 — Mercado Público (`bitacora-oc.js` v5 + `mercado-publico.js`):**
  - Nueva acción `mercado` con el `TOKEN` habitual y parámetro único `oc` validado con `^1298355-\d{1,5}-[A-Z]{2}\d{2}$` (opcionalmente `forzar: true`).
  - El ticket se lee únicamente desde `PropertiesService.getScriptProperties().getProperty('MP_TICKET')` (cargado por Matías en Google Apps Script; nunca aparece en código, repo, Firestore, respuestas ni mensajes de error).
  - Caché en Drive (`visor_mercado_v1.json`) de **6 horas** (mínimo **60 s** con `forzar: true`); devuelve solo `codigo`, `codigoEstado`, `estado`, `estadoProveedor`, `fechas` (`creacion`, `envio`, `aceptacion`, `cancelacion`, `ultimaModificacion`), `totalNeto`, `proveedor` (`nombre`, `rut`, `contacto`, `cargo`), `items` (`cantidad`, `precioNeto`, `especificacion`) e `historialEstados` con fecha de detección de cada cambio. Mapea códigos `4, 5, 6, 9, 12, 13, 14, 15`.
  - Disparadores a las **07, 12 y 17 h** (`revisarMercado`) solo para órdenes no cerradas (`!= 9` y `!= 12`) de los últimos **90 días** presentes en `d.ocs`, tope **150** por pasada y pausa de **300 ms** entre consultas.
  - `mercado-publico.js` expone `window.SAR_MercadoPublico = { consultar(oc, forzar), diferencias(ocVisor, datosMP) }` sin pintar interfaz ni escribir en Firestore (`diferencias` es pura sobre aceptación, emisión, total neto, RUT y estado).
- **Parte 2 — Avisos diarios desde `compras.sar` (`resumenPendientes_` en `bitacora-oc.js`):**
  - **Apagada por defecto** (`const CORREO_AVISOS = ''`). Si Matías la activa, solo admite una única dirección y únicamente dentro de la lista fija `compras.sar@cormumel.cl` o `matias.bustos@cormumel.cl` (cualquier otra se rechaza).
  - Disparador a las **08:30** (`enviarResumenPendientes`), solo días hábiles, máximo un correo al día (`AVISO_ULTIMO_DIA`) y ninguno si no hay pendientes.
  - `codigoConClaves` incrusta el texto de `correo-lectura.js` leído mediante `fetch` del propio sitio (`cargarCorreoLectura`), evitando duplicar reglas de clasificación.
  - Envía un correo de texto simple y corto (qué piden, de quién, plazo y enlace a `https://sarinventario.web.app/#view-correos`), nunca cuerpos completos.
- **Sin cambios** en `correo-lectura.js`, `correos-bandeja.js`, `novedades-oc.js`, `avisos-campana.js`, `seguimiento-oc.js`, `identidad-vistas.css`, `firestore.rules`, `bultos.js` ni etiquetas impresas. Pruebas en `tests/mercado-publico.js` (sin red ni datos reales).
- **Destinatarios confirmados (Matías, 22-12-2026):** matias.bustos, compras.sar y mariel.quintanilla, todos @cormumel.cl (las mismas tres de cada recepción de orden). Cambia lo dicho en 4.395 y arriba: el resumen se entrega **encendido** a esas tres; cualquier otra dirección detiene el envío. No sale en feriados y no repite lo que en el Visor ya está resuelto o en espera (acción `bandeja-marcas`, con la clave de la bandeja).

## 4.397 Manual que parte por lo que ofrece, puesta en marcha y revisión general (v21.366)

- **Pedido (Matías, 22-12-2026):** revisar que todo haga lo que corresponde y que el manual explique qué ofrece cada función, sin agobiar, y ayude a implementar lo nuevo.
- **Portada:** «¿Qué necesitas hacer?», un buscador y 6 áreas. Antes eran 24 tarjetas con número de versión. Quien no administra no ve las guías que no puede usar.
- **Guía:** qué te ofrece (2 o 3 frases), botón «Ir a esta pantalla» y pasos que se abren de a uno. Los 24 textos se reescribieron sin términos técnicos (quedan en `claves` para el buscador). Guías nuevas: «Seguir una orden de compra» y «Conectar el correo de compras».
- **Puesta en marcha** (`PUESTA`, solo administradores): cinco tareas en tres momentos (una vez, primera semana, cada mañana). Se marca a mano y se guarda en el equipo (`localStorage`), no en Firestore. Al terminarla deja la portada.
- **Corregido en la revisión:** (1) el id `btn-push-all-to-sheets` estaba repetido: el botón de Configuración no hacía nada y el de Toma de inventario enviaba dos veces; (2) los números de página de Existencias daban un error interno y un aviso inútil; (3) Excel y PDF de Historial e Informes, y la plantilla de carga, no avisaban si la librería aún no cargaba.
- **Pruebas:** `tests/manual.js` (textos cortos, sin tecnicismos, enlaces e imágenes válidos) e id repetidos en `tests/unidad.js`. Las capturas `correos-1` y `seguimiento-oc-1` usan datos inventados.
- **Revisión de flujos de Antigravity** (rama `revision/antigravity-365`, `docs/REVISION_365_ANTIGRAVITY.md`): stock e historial cuadran en los flujos que completó. Corregido lo que encontró:
  - **Recibir mercadería:** marcar «Anotar lote y vencimiento» o cambiar «Ingresar al stock» borraba las cantidades, cajas e incidencias ya escritas. Ahora se guardan por fila y se reponen al dibujar la tabla.
  - **Operador:** veía «Configurar» en la Bitácora y «Nueva bodega» (Seguimiento, Ingreso rápido, Tags y Gestión de Bodegas), que las reglas le rechazan. Se ocultan con `data-solo-admin`.
  - **Enfermería:** el menú, «Accesos» y el Inicio ofrecían secciones que después se bloqueaban. `VISTAS_BLOQUEADAS` es ahora la única lista: bloquea la vista y también oculta sus accesos. En Existencias ve el stock, pero no mover ni editar.
  - **Ventanas:** las casillas quedaban apiladas sobre su texto.
  - Queda anotado: tras publicar, un administrador debe abrir «Configurar» en la Bitácora y guardar una vez, para que Correos por atender conozca la dirección del script. El caso de prueba `ingresos-sin-oc.json` tiene dos selectores antiguos.

## 4.398 La clave de la Bitácora se copia siempre, aunque tenga símbolos (v21.367)

- **Qué pasó (22-12-2026):** al instalar el script v5, la Bitácora respondió «El token no coincide». La clave guardada tenía símbolos y `codigoConClaves` solo aceptaba letras, números y guiones: la omitía sin avisar y el script quedaba con la clave de fábrica. Correos por atender usa otra clave y funcionó desde el primer momento.
- **Ahora:** la clave se escribe con `JSON.stringify`, sirve cualquiera de 8 a 300 caracteres sin saltos de línea y no puede salirse de las comillas. Sin token, el botón avisa y no copia.
- El manual decía que la Bitácora está en Compras; está en Movimientos.

## 4.399 Correos en el Inicio y aviso en el computador (v21.367)

- **Pedido (Matías, 22-12-2026):** ver los correos como indicador en la página inicial y recibir aviso con sonido aunque Chrome esté minimizado.
- **Inicio:** columna «Correos de compras» (para responder hoy, te respondieron, total), solo administradores. Cada número abre su pestaña. Sin datos se ve «…».
- **Aviso del sistema** (`avisos-pc.js`): se activa por equipo con «Avisarme en este equipo». Avisa respuestas y correos que piden algo; lo informativo no. Junta varios en uno, avisa cada correo una sola vez y muestra solo quién y el asunto.
- **Un solo sonido:** la campanilla del Visor, o la del sistema si la página no puede sonar. Respeta el botón de sonidos.
- **Límite:** lo dispara la página, así que el Visor debe seguir abierto en una pestaña. Con Chrome cerrado haría falta un servidor de avisos (Cloud Functions + FCM); no se hizo. Demora: hasta 15 min del script más 5 del Visor.
- **Minimizado:** solo consulta si el aviso está activado, y no lee Firestore cuando el correo no cambió. Un error pasajero ya no detiene la revisión automática.

## 4.400 «No existe» se confirma con el servidor (v21.368)

- **Qué pasó (22-12-2026, en producción):** en la primera carga tras publicar, un superadmin quedó como «Rol No Definido» y la configuración de la Bitácora y la bandeja aparecían vacías. Firestore respondía «no existe» marcándolo como del servidor (`fromCache: false`); al recargar, todo estaba. No se perdió ningún dato. La causa exacta no se pudo reproducir; se sospecha de la copia local compartida entre pestañas.
- **Riesgo que se cierra:** con ese falso «no existe», «Copiar el código» habría creado otra clave de la bandeja y cortado la conexión con el script.
- **Ahora:** `SAR_PerfilRol.leerDoc` y el rol confirman el «no existe» con una transacción, que siempre lee del servidor. Sin poder confirmar, no se afirma: el rol queda «Permisos sin confirmar» y el código no se copia.
- **Mismo origen, otro síntoma (22:32):** «Copiar el código del script» no hacía nada. En ese Chrome `getDoc` no respondía nunca, mientras que una transacción respondió en 1,2 s. `leerDoc` espera 2,5 s y luego lee directo del servidor; el rol hace lo mismo. El botón muestra «Copiando…» y siempre termina con un aviso.

## 4.401 Contactos de proveedores en correos antiguos (v21.369, script v5.1)

- **Pedido (Matías, 22-12-2026):** que los contactos se recuperen también hacia atrás. El script solo los tomaba de correos que no había leído antes, así que partía en cero.
- **Cómo:** `contactosAtras_` recorre los correos que citan una orden, hasta 2 años atrás, de a 25 conversaciones y hasta 2 minutos en cada revisión de 15 min. Guarda dónde quedó (`CONTACTOS_ATRAS`) y al terminar no vuelve a leer. Los datos recientes mandan; las órdenes antiguas se agregan al final.
- **Instalación:** basta pegar y guardar. Los disparadores usan el código guardado, y lo que entrega la aplicación web no cambió (`SCRIPT_VERSION` sigue en 5): no hay que ejecutar `instalar` ni publicar una nueva versión.
- Lo encontrado queda **sin confirmar** en Proveedores, como hasta ahora.

## 4.402 Menú lateral por tarea (v21.370)

- **Pedido (Matías, 22-12-2026):** hay demasiadas opciones en la barra; agruparlas bien y que lo que está en «Accesos» esté también en la barra.
- **Medido antes:** 36 opciones visibles para superadministrador, 17 en «Movimientos», 1.629 px de alto en una pantalla de 729 (2,2 pantallas). «Accesos» era otra lista, con otros nombres y dos cosas que no estaban en la barra.
- **Equipo:** Face (agrupación), Penny (terreno) y Murdock (referencias: NN/g y Microsoft). Los tres pidieron grupos por tarea y sin cajones de sastre.
- **Ahora:** ocho grupos, los seis del Manual más «Turno clínico» y «Consumo e informes». Se abre uno a la vez, el de la pantalla actual se abre solo y el título suma los avisos. Cerrado cabe entero sin bajar; abierto, a lo más 7 opciones. Plegada: un ícono por grupo. Enfermería ve sus opciones directas.
- **«Accesos» se arma desde la barra** (`menu-grupos.js`): mismo nombre, ícono y permiso. Se agregaron a la barra «Ingresar orden (PDF)» y «Abrir en el teléfono».
- **No se fusionó ni eliminó ninguna pantalla**, y los enlaces `#view-…` siguen iguales. Usuarios pasó a «Más opciones». «Directorio» (errores y códigos) se llama ahora «Errores y códigos», para no confundirlo con Proveedores.
- `menu-lateral.js` sigue apagado; este archivo no mueve nada en la página y, si no carga, los grupos quedan abiertos.
- **Descartado por ahora:** fusionar pantallas parecidas y renombrar opciones (propuestas de Face y Penny); requiere decisión de Matías.

## 4.403 Identidad en las secciones que faltaban e Informes con datos reales (v21.371)

- **Pedido (Matías, 22-12-2026):** recorrer cada sección, terminar la identidad nueva, corregir lo corrido, revisar funciones y dejar un informe de mejoras. Repartido con Antigravity: él toma Bandejas, Oxígeno, Bodegas, Fotos, Tags, Usuarios, Configuración, Equipo de agentes y Catálogo (rama `feat/identidad-antigravity`); el resto va aquí.
- **Medido:** 45 vistas a 1366 y 390 px. Sin botones corridos; sí letra de 10 a 12 px, mayúsculas forzadas, seis estilos de pestañas, páginas angostas y «¿Cómo se usa?» encima del título.
- **Ahora:** una sola forma de pestañas (la de Correos), letra de 14 px o más (13,5 en marcas cortas), mismo ancho y margen, y rojo solo para lo que está mal. En teléfono, la ayuda va al lado del título. Todo en `identidad-vistas.css`; las etiquetas impresas no se tocan.
- **La ayuda no desaparece** al redibujarse una pantalla (`manual.js` vigila la raíz de la vista).
- **Informes, contenido inventado retirado:** al pie había un «Análisis predictivo» fijo, con un ahorro de $845.000, el lote V-1123 y la OC 2024-91. Nada venía de la bodega.
- **Informes, movimientos:** toda cantidad salía con «+», también las entregas. Usa el mismo cálculo que Historial, y el tipo va en palabras. Vale también para Excel y PDF.
- **Informes, vencimientos:** en Chile la fecha salía un día antes. Se muestran solo lotes con unidades: vencido, por vencer (6 meses) o vigente.
- **«Plan de Mitigación IA» retirado:** contaba solo el tipo antiguo «salida» y podía decir «Stock seguro» de productos que se entregan por acta o solicitud. El botón «Qué comprar» abre Tendencias. `calculateBurnRate` usa ahora `SAR_Mov.consumoDe`.
- **Entrada más liviana:** Informes se carga al abrirlo. Antes, cada ingreso al Visor leía el historial completo aunque nadie entrara ahí.
- Pruebas: `tests/informes.js`.

## 4.404 Nueve secciones de Antigravity y Catálogo sin contenido de ejemplo (v21.372)

- **Hecho por Antigravity** (rama `feat/identidad-antigravity`, detalle en `docs/REVISION_IDENTIDAD_ANTIGRAVITY.md`): Bandejas, Oxígeno, Bodegas, Fotos, Tags, Usuarios, Configuración, Equipo de agentes y Catálogo. Estilos en `identidad-secciones.css`. Revisado e integrado por Claude; sin cambios en stock, reglas ni etiquetas.
- **Lo más visible:** Oxígeno usa rojo solo si hay balones fuera de servicio; los tipos de bodega van en palabras; el botón sin texto de Bandejas dice «Enfermero temporal»; cada sección abre desde arriba.
- **Fallas que encontró, corregidas aquí:**
  - «Nueva SDC» creaba una solicitud inventada, sin formulario. Se retiró, junto con su buscador; las compras se siguen en Seguimiento de OC.
  - El módulo traía tarjetas, alertas y cifras de ejemplo escritas en la página. Se quitaron; los contadores parten en «…».
  - Al entrar por enlace, Catálogo abría un tablero en pausa. Abre el catálogo.
  - En Configuración, «Guardar cambios» se oculta en «Script y correo», donde no guardaba nada.
- **Pendiente de decisión:** «Tiempo de expiración de sesión» y «Validación dual» en Configuración no tienen efecto; la sesión siempre se cierra a los 30 minutos.

## 4.405 Sesión de 2 horas y resumen de correos con el diseño del Visor (v21.373)

- **Sesión (pedido de Matías, 23-12-2026):** se cierra tras 2 horas sin uso, para todos los roles; antes 30 minutos. Se mira el último uso en cualquier pestaña, para que una olvidada no cierre la que se está usando. Sin conexión o con trabajo pendiente no se cierra, igual que antes.
- **Configuración:** se retiraron «Tiempo de cierre de sesión» y «Pedir doble confirmación al eliminar»: ninguno tenía efecto. La configuración global solo la lee un administrador, así que el plazo va fijo en el código.
- **Resumen diario:** una sola idea arriba («Hoy: 6 correos de 4 personas»), un renglón por persona con la frase del correo y su plazo, 5 personas como tope y el resto solo contado. Con logo, colores y formas del Visor y versión en texto simple. La primera propuesta (tres contadores y lista completa) se descartó: Face, Penny y Murdock coincidieron en que la lista larga pesaba más que lo urgente y los contadores parecían sumarse. Referencias de Pinterest: listas de tareas con una sola marca por fila.
- **Historial en la ficha de la orden** (pedido de Matías): bajo las novedades va «Todo lo que ha pasado», con todos los correos y lo registrado en el Visor en una línea de tiempo; cada correo se abre ahí mismo. Referencia: línea de actividad de Attio.
- **Falla encontrada con la OC 1039:** la ficha decía «sin avisos» y sí avisaron que el chofer encontró cerrado. Era un reenvío y el script antiguo guardó solo la frase de quien lo reenvió. El script 6 guarda el correo original y relee una vez los de los últimos 10 días (`v: 2` en cada correo).
- **Seguridad:** todo lo que viene de un correo pasa por `escHtml_`. No se agregan enlaces de los remitentes.
- **`probarResumen`:** envía una prueba solo a compras.sar, cualquier día, sin gastar el envío de la mañana.
- **Versión del script: 6.** La 5.1 se veía igual que la 5 desde el Visor, y por eso nadie notó que faltaba pegarla: los contactos antiguos siguieron en cero. Desde ahora sube con cada cambio, y Bitácora avisa si el código de Google quedó atrás.

## 4.406 Ficha de la orden: la acción arriba, el resultado a la vista y una sola bitácora (v21.374)

- **Pedido de Matías (23-12-2026):** botones al lado del número de la orden, que cambien con el estado; saber de inmediato si va dentro de fecha o hay multa; y arreglar la bitácora, que no seguía la identidad.
- **Cabecera:** número a la izquierda; a la derecha, un solo botón principal según el paso (`pasoActual`: Recibir mercadería → Recibir lo que falta → Recepción conforme → Ir a Actas → Cerrar la orden) y «Más» con lo demás. Se retiró la franja celeste «Siguiente paso».
- **Resultado** (`SAR_PlazosOC.veredicto`): una frase con ícono y color suave: dentro de plazo, vence hoy, atrasada, llegó a tiempo, llegó con atraso, multa en trámite, todo en orden. Si falta la fecha de aceptación no afirma nada: lo dice y calcula desde el último día que tenía para aceptar, lo más favorable al proveedor.
- **Bitácora:** se une con «Todo lo que ha pasado». Caja de comentario con Adjuntar, etapa y aviso por correo en una barra; filtros Todo, Correos y Comentarios; las recepciones largas se abren. Los comentarios se guardan igual que antes. Si el correo no está conectado, la lista se ve igual.
- **Referencias:** Face y Murdock (línea de tiempo de Dynamics 365: registros y notas en una lista, lo último arriba, adjuntos en la nota). Pinterest: fichas de pedido con el estado y su fecha al lado.
- «Discrepancias» solo aparece si hay algo que revisar.

## 4.407 Recepción conforme enviada desde Gmail (v21.374)

- **Problema:** Compras manda muchas recepciones conformes a mano desde Gmail y el Visor las seguía pidiendo.
- **Ahora:** se reconoce el correo enviado por su asunto («RECEPCION CONFORME …» o «RC…»; las respuestas no cuentan, salvo que lleven el acta). Arriba dice «Recepción conforme enviada el …», el recorrido avanza y cambia el botón principal. Cubre solo las recepciones hechas hasta el día del correo.
- **«Anotar en la orden»** la deja guardada con un toque, para que tampoco la pidan la lista ni la campana. No se guarda sola: leer un correo no cambia datos.

## 4.408 Fechas que debe cumplir la orden, con lo que dicen los correos (v21.374)

- **Pedido de Matías:** calcular los plazos con los términos y los correos, aunque la orden se ingrese días después, y considerar los casos en que piden más tiempo y se les acepta.
- **Fechas** bajo el recorrido (`fechasClave`): aceptación, plazo de entrega o estimado, nuevo plazo, llegada y multa; cada una dice de dónde sale. Si está atrasada muestra la multa si llegara hoy.
- **Nuevo plazo** (`prorrogaDe`): busca el pedido del proveedor y la respuesta del equipo. Aceptado: el atraso y la multa se cuentan desde esa fecha, con los dos correos a la vista. Sin respuesta o rechazado: sigue el plazo original y lo dice.
- **Lo registrado por una persona siempre manda.** «Confirmar nuevo plazo» lo guarda en la orden (`prorroga`, con la fecha original y los respaldos) y mueve `fechaLimite`, así lo usan la lista, la campana y los textos de multa. También se puede registrar a mano desde «Más», con motivo obligatorio.
- **Entrega fallida:** si avisaron que encontraron cerrado antes de vencer, no propone multar sin revisar.
- **Caso que lo motivó:** OC 1039. El plazo era de 2 días; el proveedor pidió 15 días hábiles y Contabilidad respondió que se podía aceptar el 22-12. Contando el feriado del 8, los 15 días dan el 23-12: se muestran las dos fechas y elige la persona.
- **Script 6:** al completar contactos antiguos también relee los correos guardados sin el texto reenviado, porque ahí van estos pedidos. Se separa lo escrito por quien reenvía de lo reenviado.
- Son reglas escritas, no inteligencia artificial: una frase rara puede no reconocerse. Por eso siempre se ve la frase original y se puede registrar a mano.
- **Revisión de Amy (8 hallazgos, corregidos):** un «no se acepta» se leía como aceptación y podía dar un «a tiempo» falso. Ahora un «no», una condición («siempre que…») o una frase que no habla del plazo no cambian la fecha; la respuesta debe estar en la misma conversación y manda la última. Con un nuevo plazo sin confirmar no se abre la notificación de multa. La recepción conforme por correo exige adjuntos y que el asunto no sea un reclamo («falta…»).
- **Antigravity** escribió `tests/plazos-casos.js` (25 frases de proveedores y del equipo) y amplió las reglas: «10 (diez) días», fechas con puntos, «ampliar el plazo», «se otorga», y respuestas ambiguas que no cuentan.

## 4.409 Oxígeno: cilindros que llegan y que se van, junto con la guía o factura (v21.375)

- **Pedido de Matías (23-12-2026)**, con la hoja «Control de envases» del proveedor: al ingresar la guía o factura, anotar ahí mismo los cilindros que llegan y los que se van, con su código y estado, y sacar las etiquetas de los que llegan.
- **Antes:** el documento y los balones se registraban por separado; cada balón se marcaba uno por uno («Enviado a recarga», «Recarga recibida») y nada los unía a la factura.
- **Ahora** (`oxigeno-envases.js`): dos listas, «Llegan» (llenos) y «Se van» (vacíos). Se escribe, se escanea o se pegan varios. Cada código dice qué pasará según cómo figura hoy; los vacíos del SAR se agregan con un toque. Al guardar ofrece las etiquetas de los que llegaron (el mismo precinto 100×60, sin cambios) y la recepción conforme.
- **Una sola transacción:** documento, cilindros e historial. Si alguien movió un cilindro mientras tanto, no se guarda nada y dice cuál.
- **La misma hoja no entra dos veces:** el N° de control queda en `Contadores/oxi-envases-<proveedor>-<N°>`.
- **Errores de copia a mano:** «BX-1001» y «bx1001» son el mismo; si se parece a uno existente (O por 0, S por 5) pregunta «¿Será…?». Un cilindro entregado a un centro o fuera de servicio no se puede recibir sin arreglarlo antes.
- **«Del SAR»:** en la hoja se marcan los propios. Se guarda en el cilindro (`propio`), se ve en la lista y se corrige en «Editar».
- **Sin factura todavía:** «Llegada de cilindros» en Balones y Préstamos registra solo la hoja.
- Revisado con Antigravity (flujo actual y riesgos); propuso lo mismo en transacción única, propiedad y etiquetas al terminar. Sin colecciones ni reglas nuevas.
- **Cantidad y envase (pedido de Matías al ver la pantalla):** cada lista lleva la cantidad que dice la hoja y no deja guardar si no cuadra. «¿Qué envase es?» pide gas y capacidad para todos los nuevos, y cada cilindro se puede cambiar en su línea.
- **Revisión de Antigravity (12 casos en `tests/oxigeno-casos.js`):** un cilindro antiguo con el código corregido podía sobrescribirse; corregido. La misma factura sin N° de control tampoco duplica recargas.
- **Pendiente:** leer los códigos desde la foto. La letra manuscrita no se lee con seguridad y un código mal leído crea un cilindro que no existe.

## 4.410 Al ingresar una orden, lo leído en los correos y el TDR se completa solo (v21.375)

- **Pregunta de Matías (23-12-2026):** si esos datos se llenaban y los archivos se buscaban solos. Comprobado: los correos sí se buscan solos; cada dato pedía «Confirmar y aplicar» (4.390) y los archivos se eligen a mano.
- **Ahora** los datos se completan solos si el campo está vacío o con el valor de fábrica (48 horas, 2 días). Nunca pisa lo que trae el PDF ni lo escrito a mano; cada uno muestra de dónde sale y se puede deshacer. Reemplaza la confirmación uno por uno de 4.390: la revisión es una sola, antes de «Ingresar orden», que es cuando se guarda.
- El horario de recepción ya no arrastra la despedida («Saludos cordiales, Atte»).

## 4.411 Los archivos de la orden se buscan solos en el correo (v21.375)

- **Pedido de Matías (23-12-2026):** al subir un archivo, buscar los demás en los correos, ponerlos en su recuadro, avisar, y poder hacerlo a mano.
- **Cómo:** con el N° de orden (leído del PDF o escrito) se revisan los adjuntos de sus correos. Por el nombre se reconocen orden, cuadro de distribución, términos de referencia, guía y factura. Los tres primeros se cargan solos si el recuadro está vacío y se leen igual que si se subieran a mano. Guías y facturas quedan con «Cargar», porque reemplazan productos.
- **A la vista:** arriba dice qué se cargó, de qué correo y qué no se pudo leer, con «Quitar», «Cargar» o «Usar este». Un archivo que nombra otra orden no se toma.
- **Script 6, acción `adjunto`:** entrega solo PDF, Excel o imagen, hasta 12 MB, de un correo que ya está en la bitácora y con el nombre exacto. Con el script antiguo avisa qué falta y todo sigue a mano.
- Los términos de referencia en Word no se leen: hay que guardarlos como PDF.

## 4.412 Aceptación leída de los correos y acta mandada desde Gmail: dos correcciones con datos reales (v21.376)

- **Encontrado al comprobar la 21.375 en producción con la OC 1039.** La nota estándar de Compras, «Orden de Compra deberá ser aceptada por el proveedor…», se leía como aceptación y fijaba la fecha del correo. De 25 órdenes con una aceptación leída, unas 16 eran esa nota; otras hablaban de la factura.
- **Regla nueva:** «deberá ser», «una vez aceptada», «la factura fue aceptada» y similares no confirman. Si la frase trae fecha («fue aceptada el 05.10.2026»), vale esa. Sin fecha, solo cuenta si lo escribe el proveedor.
- **Antes de hablar de multa:** con una aceptación sacada de un correo, la ficha dice «Habría llegado con…» y pide confirmar la fecha.
- **Acta sin correo:** si se registró en el Visor sin enviar y después se mandó desde Gmail, ahora dice «Recepción conforme enviada el …». «Anotar en la orden» lo deja guardado.
- **Por qué no lo vieron las pruebas:** usaban frases inventadas. Se agregaron frases con la forma de las reales.

## 4.413 Etiquetas de los cilindros de oxígeno: anular, cambiar y reimprimir (v21.376)

- **Pedido (23-12-2026):** que el precinto de oxígeno funcione como las etiquetas normales: poder anularlas y crear nuevas.
- **Antes:** solo se podía imprimir. Si se desmarcaba «mismo folio», salía otra etiqueta y la anterior seguía valiendo, sin aviso.
- **Ahora (`oxigeno-precintos.js`, pestaña «Etiquetas» en Oxígeno):** crear, reimprimir con el mismo folio, anular con motivo y cambiar por una nueva. Filtros: Vigentes, Por revisar, Sin etiqueta y Anuladas.
- **Una sola transacción por grupo de 40:** sube el contador, anula la anterior (`reemplazadoPor`), crea la nueva (`reemplazaA`, `equipoId`) y deja el evento en el cilindro. `Equipos_Oxigeno.precintoFolio` guarda el folio vigente, para que dos personas a la vez no creen dos.
- **Un folio anulado nunca se reutiliza.** Si no se pueden leer las etiquetas, no se crea ninguna; antes ese error se ignoraba y se podían duplicar.
- **Por revisar:** cilindro con dos etiquetas vigentes, etiqueta con otro N° de serie y etiqueta sin cilindro. Las anteriores a esta versión se cruzan por N° de serie.
- **El diseño impreso no cambia.** El código de barras lleva el N° de serie, no el folio: al leer una etiqueta anulada se sigue encontrando el cilindro. Por eso hay que despegarla.
- **Reglas de Firestore:** no cambian.
- **Imprimir ahora o después:** la etiqueta nueva nace en «Por imprimir». Después de imprimir se pregunta si salió, porque el navegador no puede saberlo. Si no, se saca más tarde o desde otro computador. «Registro completo» muestra todas, también las anuladas.

## 4.414 Oxígeno: recepción conforme con el formato de siempre y su correo; un solo diseño para los avisos (v21.376)

- **Revisado en el correo:** las cuatro actas enviadas por la OC 1298355-684-AG26 (agosto a noviembre). Son parciales, con una línea por envase, «Oxígeno 1M3 (12 UNIDADES)», sin códigos, y el correo lleva el acta y la guía. En agosto Contabilidad pidió que fuera parcial y no total.
- **Ahora (`oxigeno-conforme.js`):** el detalle se llena solo con los cilindros **llenos** anotados al ingresar la guía o factura. Los códigos se pueden agregar con una casilla; no van por defecto. Avisa si la guía dice otra cantidad.
- **Correo:** asunto «RECEPCION CONFORME <orden>», misma lista que los demás insumos, acta y documento adjuntos. No dice «quedan unidades pendientes»: esa orden se gasta por recargas. Queda anotado en `recepcionConforme.correo` y se ve en la lista.
- **Archivos:** se guardan en `Seguimiento_OC/oxigeno-<id>/Archivos`, porque Storage no está activado y así no cambian las reglas.
- **Llegada de cilindros:** al guardar sale un aviso interno con los que llegaron, los que se fueron y sus códigos.
- **Avisos por correo:** todos salían de `correo-html.js` con el diseño antiguo. Ahora usan el del resumen diario. El de vencimientos y bajo stock muestra 10 por grupo, no 30.

## 4.415 Entrada y animaciones: una sola familia, el hexágono (v21.376)

- **Se conserva** el panel que se desliza y el hexágono que se dibuja. Cambian la letra, los colores planos y los textos («Entrar», no «Acreditar identidad»).
- **Fallas corregidas:** el aviso de clave incorrecta quedaba **debajo** del login y no se veía; un corte de internet decía «credencial inválida»; en el teléfono, «Recuperar acceso» no tenía vuelta.
- **Correo de recuperación:** ya no revela si un correo existe.
- **Avance:** el porcentaje era inventado. Ahora solo aparece si es real.
- **Tiempos:** abrir en el teléfono baja de 1,8 a 0,9 s; «Guardado» ya no tapa la pantalla.

## 4.416 «Sin stock» separa lo que falta de lo que tiene otro nombre (v21.377)

- **Pedido (23-12-2026):** hay productos «sin stock» que pueden estar ingresados con otro nombre. Investigar cómo lo resuelven otros sistemas y revisar los 34.
- **Revisión de los 34 en producción:** 7 llegaron y se enviaron completos a la bodega de la Corporación. Casi todos los demás salieron **sin haberse ingresado**, y varios tienen stock con un nombre casi igual («… RM», «Professional», «x10»). El cálculo sumaba por nombre exacto.
- **Cómo lo hacen otros** (investigación con Gemini, fuentes en la conversación): el stock se suma por código interno; los nombres de proveedor van en una tabla de equivalencias; lo dudoso lo decide una persona y esa decisión se recuerda. Un número distinto nunca se junta solo.
- **Ahora (`nombres-parecidos.js`):** compara medida, envase, marca y tipo. Medida o talla distinta: otro producto. Otra marca, otro envase o «estéril» en uno solo: alternativa, no el mismo.
- **La persona decide** en Inicio: «Es el mismo» suma el stock, «No es» no vuelve a preguntar, y se puede deshacer. No une fichas ni mueve stock.
- **Envíos a la bodega de la Corporación:** en las alertas de Inicio ya no cuentan como uso. La proyección de compra se decidió después: 4.417.
- **Sin cambios de reglas:** las decisiones van en `Contadores`.

## 4.417 La proyección de compra cuenta solo lo que usa el SAR (v21.378)

- **Pedido (23-12-2026):** «solamente lo que usa el SAR». Lo que se manda a la bodega de la Corporación o a otro centro, de paso o por una emergencia, no es consumo del SAR.
- **Cómo se reconoce (`movimientos.js`, `paraQuien`):** un acta de entrega es para otro centro (`CENTRO`) o para la bodega de la Corporación (`CORPO`), salvo que diga SAR. Solicitudes, bandejas y conteos de punto de uso son del SAR. Las anulaciones y ediciones de actas siguen al centro del acta.
- **Dónde cambia:** Tendencias y su Excel, «Se acaban pronto», cuánto alcanza en Existencias y las compras sugeridas en Informes. En Tendencias se puede elegir «Todas las salidas», y lo entregado a otros siempre se ve aparte.
- **«Sin stock» en Inicio:** lo que se entregó completo a otros centros pasa a «Entregados a otros», salvo que tenga un mínimo definido. En producción, los 3 que quedaban en «Faltan» (mouse, carrete alargador y zapatilla) eran entregas a otros centros.
- **Corregido:** «CENTRO:BODEGA CENTRAL CORPO», como se escribe hoy, no se reconocía como la Corporación.
- **A tener en cuenta:** casi todo el historial son actas a otros centros (89 productos con salidas en 90 días, 11 con uso del SAR). La proyección será baja hasta que el uso propio se registre con solicitudes o punto de uso.
- **Oxígeno:** con mala conexión, la copia local vacía se mostraba como «0 cilindros». Ahora sigue cargando, reintenta y, si no llega, lo dice.
- El historial, el contable y el disponible no cambian.

## 4.418 La pantalla abierta va primero: descarga local por páginas y sin repetir copias recientes (v21.379)

- **Problema medido en producción:** al entrar al Visor, pantallas como Tendencias y Oxígeno quedaban más de 20 s en el esqueleto de carga, mientras que minutos después Tendencias abría en 0,4 s.
- **Causa confirmada:** `sync-local.js` lanzaba `sincronizar({ forzar: true })` 15 s después de entrar, bajando las 11 colecciones de `PARTES_STAFF` de una sola vez (consultas de 3.000 a 5.000 documentos) más todas las cajas (`consultarTodosBultos`, en páginas de 3.000), saturando la misma conexión de Firestore que usa la pantalla abierta.
- **Prioridad a la pantalla (`sync-local.js`):** antes de cada colección y de cada página, la sincronización espera mientras haya un esqueleto visible (`.sar-cargando` / `.sp-carga` en pantalla activa) o la persona haya cambiado de vista hace menos de 4 s (`hashchange` o `data-view`), con tope de 20 s por espera y 90 s acumulados por sincronización (pasado el acumulado, sigue solo con la pausa corta entre páginas para que un esqueleto atascado nunca detenga la copia).
- **Paginación liviana (`sync-local.js`, `bultos.js`):** la descarga en segundo plano baja por páginas de 500 documentos con `startAfter` y una pausa corta entre páginas (sin cambiar los límites totales por colección ni el comportamiento de `listar()`). En `consultarTodosBultos` se subió el tope de `maxPaginas` de 50 a 120 (con default proporcional a 36.000 cajas, `72 × 500 = 36.000`) y se añadieron los ganchos opcionales `antesDePagina` y `alRecibirPagina` (reporta `metadata.fromCache` sin cambiar el valor devuelto).
- **Reutilizar copia reciente solo si fue completa:** se guarda el correo (`sar-sync-usr`) y los contadores de la campana (`sar-sync-cont`: `SAR_SinFoto` y `SAR_FotosPorConfirmar`) junto a `sar-sync-ult` únicamente si todo llegó del servidor (ningún error distinto de `permission-denied` y ninguna página con `metadata.fromCache === true`). Si algo falló o vino de caché local, `completaHecha` queda en `false`, no se pisa `sar-sync-ult`, se borra `sar-sync-usr` para bajar completo en la próxima apertura y el aviso informa que quedó incompleta. Al reutilizar la copia reciente (< 30 min del mismo usuario), sube `SAR_Cola` al tiro, restaura `SAR_SinFoto` y `SAR_FotosPorConfirmar`, enciende `vivo`, reserva folios (`SAR_Bultos.reservarTramo`), carga imágenes (`SAR_Imagenes.cargar()`) cediendo a la pantalla y dispara `sar-avisos`.
- **Sin cambios** en el trabajo sin internet, la cola `SAR_Cola`, los límites por colección, IndexedDB, `firestore.rules` ni el diseño de etiquetas. Pruebas sin red en `tests/sync-local.js`.

## 4.419 Cuadro de distribución Excel multi-CDP/SDC SAR en doble altura (`1298355-1045-AG26`, v21.380)

- **Problema observado:** al subir el cuadro `DISTRIBUCIÓN 1298355-1045-AG26 (1).xlsx` por «Seguimiento de OC → Con cuadro Excel», `parsearCuadro` (`seguimiento-oc.js`) solo aceptaba el formato antiguo de una fila (`MEMO N° … CDP N° …` en fila 0) y rechazaba el archivo. Además, `extraerDistribucionExcel` (`oc-lector.js`) no detenía la lectura de ítems al llegar al bloque `NETO`/`IVA`/`TOTAL` (exponiéndose a celdas sueltas inferiores como `H71`), no interpretaba montos formateados como texto con coma de miles (`"$59,904"`), no capturaba el total general (`J16`) y `unirDistribucion` no acumulaba filas duplicadas del mismo producto repartidas entre dos columnas `SAR` con distinto `SDC`/`CDP` (`SDC°38 CDP°3568` + `SDC°60 CDP°4407`).
- **Solución (`oc-lector.js`, `seguimiento-oc.js`):**
  - `extraerDistribucionExcel`: corta estrictamente la lectura de ítems al entrar al bloque `NETO`/`IVA`/`TOTAL` (`enPie = true`), manteniendo la lectura del pie (`IVA`, `TOTAL`, `PRESUPUESTO POR CENTRO`, `SALDO`, total general `J16`) y del bloque de contraparte técnica (`D19:I26`), ignorando toda celda residual inferior (`H71`); tolera montos numéricos y en texto (`"$59,904"`, `"239616*"`) y busca la OC en todas las filas previas al encabezado.
  - `unirDistribucion`: cuando un mismo producto aparece en filas separadas por distinto `SDC`/`CDP` del mismo centro (`5` + `4` = `9` pediátricos SAR) y la orden de compra lo trae consolidado en una línea, acumula ambas columnas preservando ambos `SDC` y `CDP`.
  - `parsearCuadro` (`seguimiento-oc.js`): conserva el formato legacy de fila 0 y delega los modelos modernos en `SAR_Lector.extraerDistribucionExcel`, precargando N° de OC y datos de contraparte/despacho al ingresar por «Con cuadro Excel».
- **Pruebas:** nueva suite `tests/cuadro-distribucion-multicdp.js` sin regresión en `tests/unidad.js` (`dist-electricos.json`, `dist-insumos-electronicos-988.json`, `dist-dea-1045.json`). Sin cambios en `firestore.rules` ni índices.

## 4.420 Lectura automática y pegado manual del cuadro de distribución en el cuerpo del correo (v21.381)

- **Problema observado:** Compras envía con frecuencia el cuadro de distribución pegado como tabla HTML en el cuerpo del correo y no como archivo adjunto (casos `1298355-1092-CM26`, `1298355-1088-CM26` y `1298355-882-AG26`). Como la bitácora solo guarda un resumen de texto, la tabla se perdía y había que pasar los datos a mano.
- **Apps Script v7 (`bitacora-oc.js`):**
  - Nueva acción `'cuadro'` con `{ id }`, con las mismas protecciones que `adjunto_` (clave `TOKEN`, `id` hexadecimal válido y mensaje ya presente en `d.ocs` o `d.sueltos`).
  - Lee `m.getBody()` y extrae únicamente las tablas `<table>` más internas (sin anidadas) cuyo texto contenga `MEMO N` o `SDC`, eliminando scripts, estilos, imágenes y cualquier atributo distinto de `colspan` y `rowspan`, con tope de `200 KB`. Nunca entrega el resto del correo.
  - Sube `SCRIPT_VERSION` y `SCRIPT_VERSION_ACTUAL` a `7`, conservando plena compatibilidad con despliegues aún en `v6` (`actualizarDatosCache` y `proveedores.js` siguen funcionando para `v3..v6`, mientras `traerCuadro` detecta la falta de `tablas` y marca `antiguo: true` sin afectar la descarga de adjuntos).
- **Convertidor puro y validaciones (`oc-lector.js`):**
  - `filasDesdeTabla`: parsea tablas HTML mediante `DOMParser` inerte (jamás `innerHTML`, descartando `<script>`, `<style>` e `<img>`) o texto plano con tabuladores; respeta `colspan` y `rowspan`, une saltos de línea internos en una sola línea, y normaliza `ID 2229652 ...` a `(2229652) ...` para calzar por código con la OC.
  - Reglas de cuadros de correo integradas sin alterar Excel ni PDF existentes: `parsearNumeroCuadro` (`20,649` / `20.649` / `$ 20,649` → `20649`; 1 o 2 cifras finales son decimales), fila `CDP` debajo del encabezado (incluidos rangos `4092 a 4095`), encabezado `MEMO` en la misma fila que `DESCRIPCION` y `VALOR NETO`, sub-encabezados de centro bajo `colspan`, y pie `TOTAL IVA INCLUIDO`.
  - **Control obligatorio:** verifica por cada memo que `Math.round(suma(cantidad × valorNeto) × 1,19)` coincida con el total del cuadro dentro de ±2 pesos, además del cruce de cantidades contra la orden. Cualquier diferencia nombra el memo o producto y marca el cuadro como «Requiere revisión». Si falta el CDP, avisa sin inventarlo y permite completarlo en línea.
- **Automático y respaldo manual (`seguimiento-oc.js`):**
  - En `buscarAdjuntos`, si los correos de la orden no traen adjunto `DIST`, `#p-dist` está vacío y la orden ya tiene productos leídos, consulta `'cuadro'` en hasta 4 correos de esa orden (priorizando los que nombran el N° de orden y omitiendo correos que nombren otra orden), deduplica tablas repetidas conservando el correo ORIGINAL (el más antiguo), selecciona el cuadro por **calce con los productos y cantidades de la orden** (descartando cuadros sin productos coincidentes aunque sean más nuevos; en empate toma el más nuevo, y cuenta «varios cuadros distintos» solo entre los que calzan), genera `DISTRIBUCION OC <numero> (leido del correo).xlsx` con `XLSX` y lo inyecta en `#p-dist` por el mismo flujo (`DataTransfer` + `change`). Si un cuadro se pegó antes de leer la orden (`SIN-OC`), al leerse el N° de OC se renombra automáticamente el `.xlsx`. Muestra «Cuadro leído del correo» con fecha y enlace del correo original; oculta la columna `Financiamiento` si viene vacía; cuando cantidades y totales cuadran y solo falta CDP, muestra «Cuadra con la orden» y debajo en gris «Falta el CDP de los memos …» solo para los memos marcados; y cuando falta script `v7` sin cuadro, muestra el aviso corto para usar «Pegar cuadro del correo».
  - **Refuerzo en `unirDistribucion` (`oc-lector.js`):** al acumular dos filas del mismo producto (ej. dos SDC/CDP de la `1045`), solo junta si la descripción normalizada coincide palabra por palabra (incluidas tallas de 1 letra, medidas y números) y, si hay códigos, son iguales; así no suma tallas distintas (`GUANTE TALLA M` vs `TALLA S`).
- **Pruebas:** `tests/cuadro-en-correo.js` (casos 1092, 1088, 882, descarte de cuadro de otra orden por calce, no fusión de tallas distintas con/sin código, fecha/enlace del correo original, aviso CDP por memos marcados, aviso script v6, control ±2 pesos, tabla con `<script>` e `<img>`, correo sin cuadro, tope 200 KB, texto con tabuladores y `DOMParser`), sin regresiones en `tests/cuadro-distribucion-multicdp.js`, `tests/unidad.js`, `tests/mercado-publico.js`, `tests/proveedores.js` ni `tests/manual.js`. Sin cambios en `firestore.rules` ni índices.

## 4.421 Cuadro en correos con muchos hilos: orden por origen, tandas paralelas y estado visible (v21.382)

- **Problema observado en producción (`v21.381`):** en órdenes con más de 20 correos en el mismo hilo (ej. `1298355-1092-CM26`), `elegirCorreosCuadro` miraba solo los 4 más recientes y marcaba a todos como `_nombraOC` por incluir `e.motivo` (`OC … (mismo hilo)`), de modo que ganaban los correos recientes de recepción conforme y nunca llegaba al correo original del `14-12` que trae la tabla. Además, las consultas eran secuenciales, los errores se tragaban en silencio y el timeout de `traerCuadro` era de `25 s`.
- **Orden de búsqueda (`seguimiento-oc.js`, `elegirCorreosCuadro`, sin usar `e.motivo`):**
  - **A)** correos con adjunto tipo `OC` de esta misma orden (más antiguo primero);
  - **B)** correos cuyo **asunto** nombra esta orden (más antiguo primero);
  - **C)** correos cuyo **resumen** nombra esta orden (más nuevo primero);
  - **D)** resto (más nuevo primero).
  - Sigue descartando correos que nombran otra orden y no esta; un correo que nombra varias órdenes además de esta queda al final de su grupo.
- **Tandas paralelas (`buscarCuadroEnTandas`):** pide de a **4 correos en paralelo** (`Promise.all`), hasta un máximo de **8** (2 tandas). Si la primera tanda encuentra un cuadro que calza con la orden (`seleccionarCuadroDeResultados`), termina de inmediato sin lanzar la segunda. Un correo que falla o expira **no** se marca como consultado para permitir reintento.
- **Estado visible junto a `#p-dist`:** muestra «Buscando el cuadro en el correo…» mientras busca, «No encontré el cuadro en los correos. Puedes usar Pegar cuadro del correo» si no aparece en las tandas, o «El correo no respondió» con el botón «Buscar de nuevo» si hubo fallos.
- **Timeout y script:** `traerCuadro` en `bitacora-oc.js` sube su espera a `45 s` (igual que `traerAdjunto`), manteniendo el Apps Script sin cambios en **versión 7**.
- **Pruebas:** ampliado `tests/cuadro-en-correo.js` con 22 correos (encuentra el original del `14-12` en 1ª tanda paralela de 4), correo con 7 órdenes simultáneas, límite de 8 consultas sin tabla, fallo parcial (usa el que respondió), fallo total con reintento y verificación de timeout `45 s` / `SCRIPT_VERSION = 7`. Sin cambios en `firestore.rules`, índices ni Apps Script.

## 4.422 Transferencias: origen automático por etiqueta y stock real multi-bodega (v21.383)

- **Problema observado:** al pistolear cajas en Transferencias, `traspaso-bodegas.js` imponía un único `origenSel` y montaba el lector con `strictBodega: true`, rechazando con «Bulto en otra bodega» cualquier caja cuya bodega actual difiriera del filtro, y cambiando el selector de origen borraba todo lo leído.
- **Lector (`lector-codigos.js`):**
  - Se agrega la opción nueva `origenPorEtiqueta: true` (junto con ganchos opcionales `validarBulto` y `buscarProducto`), dejando `strictBodega`, `corregirUbicacion` y el comportamiento en Actas, Solicitudes y otras pantallas completamente intactos.
  - En `rechazo(b)`, cuando un bulto está `En tránsito`, ahora informa con qué transferencia o solicitud va si consta en su historial o referencia.
- **Transferencias (`traspaso-bodegas.js`, sin cambiar el motor `moverVarios`):**
  - Lo único obligatorio es la **Bodega de destino** (primero); el lector queda siempre activo y devuelve el foco solo tras cada lectura.
  - **La verdad es el stock (`resolverOrigenDesdeFichas`):** si el lote tiene stock en la bodega de la etiqueta, usa esa sin preguntar (0 viajes extra si la bodega ya está en memoria; si no, 1 consulta dirigida solo a las fichas de ese producto, sin escanear todo `Insumos`). Si no está ahí pero está en una sola bodega, usa esa y lo indica en la fila («La etiqueta decía X; el stock está en Y»). Si está en varias, pregunta una sola vez mostrando cuánto hay en cada una. Si no está en ninguna, no la agrega («Sin stock de este lote en el sistema»).
  - **Lista unificada agrupada por origen (`agruparPorOrigen`, `armarLineasTransferencia`):** «Elegir de la lista» pasa a ser filtro opcional que nunca borra lo ya leído, permitiendo mezclar cajas pistoleadas y productos a mano de distintas bodegas en un solo traspaso con un único folio `TRA` y `idMov` determinista por línea (un reintento no mueve dos veces). Si el destino coincide con el origen de una caja al leer, la rechaza («Esta caja ya está en X»); si se cambia el destino después, marca esas filas y las excluye del movimiento.
  - **Código de producto (no BUL) sin filtro (`resolverOrigenProductoCodigo`):** usa la bodega si el stock está en una sola o pregunta si está en varias.
  - **Sin conexión y etiquetado:** cada línea encolada en `SAR_Cola` lleva su propio `desde`; `prepararLineasBultosTraspaso` y `etiquetarTransferencia` preservan el origen real de cada línea.
- **Manual y pruebas:** actualizada la guía `etiqueta-lpn-traspasos` en `manual/guias.js`; nueva suite `tests/transferencia-origen-etiqueta.js` sobre Firestore en memoria (`fsmem.js`) cubriendo 3 cajas de 3 bodegas en 1 `TRA`, caja fuera del filtro, desfase etiqueta vs stock, lote en 2 bodegas, caja ya en destino y destino cambiado después, mezcla pistola+mano, código de producto sin filtro, reintento idempotente, cola sin conexión multi-origen y bulto en tránsito. Sin regresiones en `tests/lector.js`, `tests/confirmar-lote.js`, `tests/cuadre-stock.js` ni `tests/recepcion-e2e.js`. Sin cambios en `firestore.rules`, índices ni diseño de etiquetas.
- **Endurecimiento tras revisión (`traspaso-bodegas.js`):**
  - `construirIdMovTraspaso` usa el id completo de la ficha (sin `.slice(0, 120)`), evitando colisiones entre IDs largos que solo difieren al final (`talla-s` vs `talla-m`, `base` vs `base__2`).
  - `consultarFichasProducto` y `consultarFichasPorCodigo` ya no silencian errores de red ni guardan fallos o resultados vacíos en caché: ante fallo sin ficha, avisan «No pude leer el stock. Revisa la conexión y pistolea de nuevo».
  - Reintento seguro: las entradas fallidas guardan `{ folio, idMov, huella }` (`intentoPrevio`) y los reutilizan **solo** si la línea no cambió; si cambia cantidad/destino/lotes/cajas o se pistolea de nuevo tras un traspaso exitoso, se usa folio e `idMov` nuevos.
  - Ficha unida (`fusionadoEn`): `consultarFichasProducto` y `consultarFichasPorCodigo` siguen la cadena mediante `SAR_Fusion.seguir` hasta la ficha vigente antes de declarar sin stock.
  - Stock reservado: `infoReservaFicha` aplica la misma cuenta que `validarContraReserva` (`SAR_Reservas.validarConsumoContraReserva`), topea el máximo movible y muestra el aviso de reserva directamente en la fila y en la tabla manual.
  - Re-lectura de caja ya llena sin `caja`: se etiqueta en la lista como «Sin etiqueta» (y `sinEtiqueta` en `agruparPorOrigen`) en vez de «Manual».





