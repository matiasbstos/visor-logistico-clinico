# Revisión integral previa a publicación v21.365 (PR #409)

- **Rama revisada:** `origin/feat/correos-prioridad` (`4ef1a1d`, v21.365) desde rama de solo revisión `revision/antigravity-365`.
- **Fecha:** 22-12-2026.
- **Alcance:** flujos E2E completos con `node tools/verificar.js` (Chromium + Firebase simulado en memoria, sin tocar producción, Firebase ni código de la app) y contraste directo contra `firestore.rules`.

---

## 1. Resumen ejecutivo

| Flujo | Estado | Resumen |
|---|---|---|
| 1. Seguimiento de OC (alta, 2 guías, conforme, cierre y cuadre) | **Con hallazgos (2 media)** | Alta, recepción con ingreso a stock (`900 → 960`, `Historial_Movimientos +60`, lotes cuadrados) y cierre OK; ciclo de 2 guías + 2 conformes validado además en `tests/oc-recepcion-parcial.js` (`5 ok`). Se halló pérdida de cantidades al marcar `#r-lv` y desalineación CSS en modales. |
| 2. Ingreso sin OC, Regularización y Ubicar | **OK (1 baja en fixture)** | Ingreso sin OC (confirmación atómica `Insumos` + `Historial_Movimientos` + `bulto-*`), Regularización (`REG-2026-00001`, 12 `UNI`, `Historial_Movimientos`, validación de vencimiento) y Ubicar (`ok: true`, `Insumos` + `Historial_Movimientos` + `Asignaciones_Ubicacion`) con `0` errores JS. |
| 3. Solicitudes (`solicitar.html`), aprobar, entregar y pendientes | **OK (entrega final parcial)** | Alta móvil `390 px` en `solicitar.html` (`ok: true`, `SOL-2026-0004` + correlativo), aprobación en `#view-solicitudes-insumos` (`SOL-2026-0003`: `NUEVA → PREPARACION`) y vista `#view-pendientes-entrega` sin errores JS. |
| 4. Transferencias, distribución a centros, préstamos y punto de uso | **OK** | Transferencia `Bodega Central → Bodega Transitoria` (`890 + 10 = 900`, `delta: 0`, `deltaOrigen: -10`, `deltaDestino: +10`), Punto de uso (`ok: true`, consumo `1 u.` + borrador `PDU-...`), Préstamos (`actas-prestamo.json`, `ok: true`) y Distribución a centros (`ok: true`) con `0` errores JS. |
| 5. Correos por atender, novedades, proveedores y `mercado-publico.js` (online, errores y sin internet) | **OK (1 nota migración)** | `#view-correos` (`porResp: { n: 1, urgentes: 1 }`), recuperación limpia ante error de red, `#soc-nov-host` en Seguimiento de OC, `#view-proveedores`, `SAR_MercadoPublico.consultar`/`diferencias` (OK, `oc_invalida`, `sin_ticket_mp`, error de red) y vistas offline (`--con-internet` desactivado) en `ok: true` con `0` errores JS. |
| 6. Roles `operador`, `enfermero` y `contador` vs `firestore.rules` | **Con hallazgos (4 alta)** | `contador` redirige limpiamente a `solicitar.html?modo=contar` (`escrituras: []`). En `operador` y `enfermero` hay controles y vistas visibles que `firestore.rules` rechaza con `permission-denied`. |

---

## 2. Hallazgos detallados (por gravedad)

### [ALTA] H1 — `operador` ve el botón «Configurar» en Bitácora (`#bit-cfg`), pero `firestore.rules` rechaza guardar `Contadores/config-bitacora`
- **Archivo:línea:** `bitacora-oc.js:126`, `bitacora-oc.js:144`, `bitacora-oc.js:610` vs `firestore.rules:400`.
- **Pasos para reproducir:**
  1. Iniciar sesión con rol `operador`.
  2. Abrir `#view-bitacora-oc`.
  3. Presionar «Configurar» (`#bit-cfg`), completar URL/token y pulsar «Guardar y revisar».
- **Esperado:** El botón «Configurar» debe mostrarse solo a administradores (en v21.364 se restringió `Contadores/config-bitacora` con `id != 'config-bitacora' || isAdmin()`).
- **Obtenido / Evidencia:** `node tools/verificar.js --vista panel --con-internet --rol operador --pasos pasos-f6-operador.json` (paso 3) confirmó que `#bit-cfg` es visible para `operador`. En producción, `setDoc(Contadores/config-bitacora)` (`bitacora-oc.js:610`) es rechazado por `firestore.rules:400`.

### [ALTA] H2 — `operador` ve controles para crear bodegas (`#r-nueva-b` en Seguimiento de OC y «Crear Bodega» en `#view-bodegas`), rechazados por `firestore.rules`
- **Archivo:línea:** `seguimiento-oc.js:2389`, `index.html:2773`, `script.js:2203` vs `firestore.rules:106` (`Bodegas`: `allow write: if isAdmin()`) y `firestore.rules:129` (`Bodegas/*/Ubicaciones`: `allow create, update: if isAdmin()`).
- **Pasos para reproducir:**
  1. Iniciar sesión con rol `operador`.
  2. Abrir `#view-seguimiento-oc` → ficha `1298355-902-LE26` → «Recibir mercadería» (`#soc-recep`): aparece visible `+ Nueva bodega` (`#r-nueva-b`).
  3. Abrir `#view-bodegas`: la vista permanece activa y muestra el botón «Crear Bodega» y el selector de ubicaciones/etiquetas (`#ubi-etq-sel`).
- **Esperado:** `operador` no debe ver acciones de creación/edición de `Bodegas` ni de `Bodegas/*/Ubicaciones`.
- **Obtenido / Evidencia:** `ev-f6-op` paso 8 → `{"veNuevaBodega":true}`; paso 14 → `{"activa":true,"btns":["¿Cómo se usa?","ubi-etq-sel","Crear Bodega"]}`. Al intentar crear, `script.js:6528` devuelve «Acceso Denegado» y `firestore.rules:106,129` rechaza cualquier escritura de `operador`.

### [ALTA] H3 — `enfermero` puede abrir `#view-inventario` (Existencias) y ve «Mover de bodega» y «Editar o ajustar», rechazados por `firestore.rules`
- **Archivo:línea:** `script.js:2201-2202` (`view-inventario` no figura en `VISTAS_BLOQUEADAS.enfermero`), `existencias-etiqueta.js:75` vs `firestore.rules:199-200`.
- **Pasos para reproducir:**
  1. Iniciar sesión con rol `enfermero`.
  2. Navegar a `#view-inventario` (por URL directa o desde Inicio → «Ver ficha»).
  3. Revisar las acciones visibles en la fila/ficha de un insumo.
- **Esperado:** `enfermero` no debería poder ejecutar traspasos (`deltaOrigen`/`deltaDestino`) ni ajustes (`aju-...`) porque `firestore.rules:199-200` solo le permite escribir movimientos `tipoEnfermero` de bandejas y prohíbe `deltaOrigen`, `deltaDestino`, `revierteA` e IDs reservados `(corr|ing|aju|toma)-.*`.
- **Obtenido / Evidencia:** `ev-f6-enf` pasos 3–4 (`vista #view-inventario`): la vista abre sin redirección y muestra los botones `["Mover de bodega", "Ver lotes y bodegas", "Cuándo llegó y con qué OC", "Movimientos", "Editar o ajustar"]`.

### [ALTA] H4 — `enfermero` ve 18 secciones bloqueadas en el menú lateral y tarjetas de Compras/Solicitudes en Inicio y menú «Accesos»
- **Archivo:línea:** `style.css:781-800` vs `script.js:2201-2202`; `index.html:497-498` y `index.html:544-546`.
- **Pasos para reproducir:**
  1. Iniciar sesión con rol `enfermero` en `#view-panel`.
  2. Observar los ítems visibles en el menú lateral y las tarjetas de acciones rápidas en Inicio.
- **Esperado:** Ocultar del menú lateral, menú «Accesos» e Inicio todas las vistas que `VISTAS_BLOQUEADAS.enfermero` bloquea y las que dependen de colecciones `isStaff()` (`Seguimiento_OC`, `Solicitudes_Insumos`, `Actas_Entrega`, `Proveedores`, etc.).
- **Obtenido / Evidencia:** `ev-f6-enf` paso 1: `nVisibles: 20` en el menú lateral, de las cuales 18 son rechazadas al clic por `script.js:2201-2202` (`view-bultos`, `view-etiquetas`, `view-ubicar`, `view-punto-uso`, `view-actas-entrega`, `view-distribucion-centros`, `view-pendientes-entrega`, `view-solicitudes-insumos`, `view-transitoria`, `view-bitacora-oc`, `view-sustituciones`, `view-duplicados`, `view-oxigeno`, `view-auditoria`, `view-ingreso-rapido`, `view-seguimiento-oc`, `view-erp-adquisiciones`, además de `view-donde-esta`). Paso 2: en `#view-panel` siguen visibles «Ingresar orden de compra» (`data-oc-accion="pdf"`), «Seguimiento de órdenes» y «Solicitudes recibidas». (Positivo: en el arranque de `enfermero`, `escrituras: []` y `consoleErr: 0`.)

### [MEDIA] H5 — En Seguimiento de OC («Recibir mercadería»), marcar «Anotar lote y vencimiento ahora» borra las cantidades e incidencias ya digitadas
- **Archivo:línea:** `seguimiento-oc.js:2505-2511` y `seguimiento-oc.js:2642`.
- **Pasos para reproducir:**
  1. Abrir una OC en `#view-seguimiento-oc` → «Recibir mercadería» (`#soc-recep`).
  2. Escribir una cantidad (ej. `60`) en «Llega ahora» (`tr[data-i="0"] .r-c`).
  3. Marcar la casilla `#r-lv` («Anotar lote y vencimiento ahora») o desmarcar/marcar `#r-stock`.
- **Esperado:** Mantener las cantidades, cajas e incidencias ya digitadas al re-renderizar la tabla.
- **Obtenido / Evidencia:** `pintar()` (`seguimiento-oc.js:2506`) solo preserva `.r-n` (`borradoresNom`) y vuelve a renderizar `value=""` en `.r-c`, `.r-cj`, `.r-t` y `.r-td`. En `ev-f1-oc-v2` (captura `22-f1-rec1-guardada.png`), «Llega ahora» quedó vacío (`llegan ahora: 0`) y «Guardar recepción» devolvió «Sin datos — Indica una cantidad recibida o una incidencia».

### [MEDIA] H6 — Casillas `.soc-toggle` centradas sobre su texto y recorte izquierdo de «Producto» en modales `.cierre-box` de Seguimiento de OC
- **Archivo:línea:** `style.css:4780` (`.cierre-box label { display: flex; flex-direction: column; }`) sobre `style.css:4812` (`.soc-toggle`), y tabla `.soc-tabla` en `seguimiento-oc.js:2508`.
- **Pasos para reproducir:** Abrir «Recibir mercadería» (`#soc-recep`) o «Enviar conforme» (`[data-rc-enviar]`) a `1280 px`.
- **Obtenido / Evidencia:** Capturas `ev-f1-oc-v2/22-f1-rec1-guardada.png` y `ev-f1-oc-v3/38-f1-rc2-emitida.png`: todas las casillas `<label class="soc-toggle">` aparecen apiladas en columna y centradas sobre su texto; en «Recibir mercadería» el texto de la columna Producto se recorta por la izquierda (`0X10` en vez de `GASA ESTERIL 10X10`).

### [BAJA] H7 — Nota de migración: `Correos por atender` pide reconectar si `Bandeja_Correo/config` no tiene `url`
- **Archivo:línea:** `correos-bandeja.js:28-35`.
- **Pasos para reproducir:** Tener `Contadores/config-bitacora` ya configurado y `Bandeja_Correo/config` solo con `{ token }` (sin `url`) → abrir `#view-correos`.
- **Obtenido / Evidencia:** `ev-f5-online` paso 2 mostró «Falta conectar el correo — Primero configura la dirección del script de la Bitácora de órdenes». Al incluir `url` en `Bandeja_Correo/config` (`ev-f5-v2`), cargó normalmente (`ok: true`, `porResp: { n: 1, urgentes: 1 }`). Nota operativa: al publicar v21.365, abrir una vez «Configurar» y pulsar «Guardar y revisar» como administrador para persistir `url` en `Bandeja_Correo/config`.

### [BAJA] H8 — Fixture `tests/fixtures/pasos/ingresos-sin-oc.json` tiene 2 selectores obsoletos (previos a v21.343)
- **Archivo:línea:** `tests/fixtures/pasos/ingresos-sin-oc.json:13,18` (`#movimiento-cantidad`, `#ing-modo-caja`).
- **Obtenido / Evidencia:** `node tools/verificar.js --vista movimientos --con-internet --pasos tests/fixtures/pasos/ingresos-sin-oc.json` falló en pasos 12 y 17 por timeout de selector, aunque el segundo ítem sí confirmó con transacción atómica (`Insumos/ins-suero`, `Historial_Movimientos/ing-...`, `Contadores/bulto-BUL-2026-004161..62`, `0` errores JS).

---

## 3. Evidencia de verificación por flujo

- **Flujo 1 (Seguimiento de OC):**
  - Chromium (`tools/verificar.js --vista seguimiento-oc --con-internet`): alta manual de `1298355-777-CM26`, recepción parcial `REC-2026-00001` (`60 u.`, guía `G-1001`, lote `LOT-QA1`) → en Firestore simulado `Insumos/ins-gasa`: `900 → 960` (`deltaStock: +60`, `sumLotes: 960`, `cuadraLotes: true`), `Historial_Movimientos`: `1` movimiento `INGRESO_OC` con `delta: +60`; cierre `#soc-cerrar` verificado (`ev-f1-oc`, `cerradaTxt: "Reabrir seguimiento"`).
  - Suites automáticas: `node tests/oc-recepcion-parcial.js` → **`5 ok, 0 con falla`** (2 guías, resolución automática de `FALTANTE`, Conforme 1 + Conforme 2 `_02` y anulación); `node tests/simulacion-wms-e2e.js` → **`27 pasos ejecutados · 0 hallazgos`**.
- **Flujo 2 (Ingreso sin OC, Regularización y Ubicar):**
  - `ev-f2-ing` (`--vista movimientos --con-internet`): transacción atómica en `Insumos/ins-suero`, `Historial_Movimientos/ing-...` y 2 `Contadores/bulto-*` (`0` errores JS).
  - `ev-f2-reg-v2` (`--vista regularizacion --con-internet`): `ok: true`, `0` errores JS; validación de vencimiento obligatoria comprobada; registro `REG-2026-00001` con `tx-update Insumos/ins-gasa`, `tx-set Historial_Movimientos/reg-REG-2026-00001` y 12 `Contadores/bulto-UNI-*`.
  - `ev-f2-ubi` (`--vista bodegas --con-internet --pasos tests/fixtures/pasos/ubicar.json`): `ok: true`, `0` errores JS; escribe `Bodegas/zona-enfermeria/Ubicaciones/*`, `Insumos`, `Historial_Movimientos/ubic-*` y `Asignaciones_Ubicacion`.
- **Flujo 3 (Solicitudes y Pendientes):**
  - `ev-f3-sol` (`--vista solicitar.html --con-internet --ancho 390`): `ok: true`, `0` errores JS; emite `SOL-2026-0004` (`Contadores/correlativo-solicitudes-2026` + `Solicitudes_Insumos/SI-...`).
  - `ev-f3b-full` (`--vista solicitudes-insumos --con-internet`): confirmación de líneas y procesamiento de `SOL-2026-0003` (`NUEVA → PREPARACION`) sin errores JS; `#view-pendientes-entrega` abre limpia (`0` errores JS).
- **Flujo 4 (Transferencias, Distribución, Préstamos y Punto de uso):**
  - `ev-f4-tras-full` (`--vista transferencias --con-internet`): `ok: true`, `0` errores JS; traspaso `10 u.` `Bodega Central → Bodega Transitoria` → `ins-gasa: 890`, `tras_gasa-esteril-10x10__bodega-transitoria: 10`, total `900`, `Historial_Movimientos` con `delta: 0, deltaOrigen: -10, deltaDestino: +10`.
  - `ev-f4-dist` (`--vista distribucion-centros --con-internet`): `ok: true`, `0` errores JS.
  - `ev-f4-pres` (`--vista actas-entrega --con-internet --pasos tests/fixtures/pasos/actas-prestamo.json`): `ok: true`, `0` errores JS.
  - `ev-f4-pdu` (`--vista bodegas --con-internet --pasos tests/fixtures/pasos/punto-de-uso.json`): `ok: true`, `0` errores JS; consumo `1 u.` + borrador `PDU-ZONA-ESTACION-DE-ENFERMERIA-20261222`.
- **Flujo 5 (Correos, Novedades, Proveedores, Mercado Público y Sin Internet):**
  - `ev-f5-v2` (`--vista correos --con-internet`): `ok: true`, `0` errores JS; clasifica hilo urgente (`Respuesta rápida`, `porResp: { n: 1, urgentes: 1 }`), muestra aviso limpio ante error de red sin borrar lo cargado, muestra novedades en `#soc-nov-host` («Avisan un atraso», «Sin stock o quiebre») y ficha en `#view-proveedores`.
  - `ev-f5-online` paso 12 (`SAR_MercadoPublico`): `consultar` OK (`estado: "aceptada"`), `oc_invalida`, `sin_ticket_mp`, error de red (`Failed to fetch`) y `diferencias()` (`["aceptacion:falta_en_visor","neto:no_coincide","estado:no_coincide"]`), `0` errores JS.
  - Modo sin internet (`ev-f5-off-cor`, `ev-f5-off-prov` sin `--con-internet`): ambos `ok: true`, `0` errores JS y `0` recursos 404.
- **Flujo 6 (Roles vs `firestore.rules`):**
  - `operador` (`ev-f6-op`): bien bloqueados `#view-correos` («Solo para administradores»), `#view-salud-inventario`, «Eliminar» en Existencias (`btnsElim: 0`) y «Anular/Editar» en Actas emitidas (`btnsEmitidas: []`); hallazgos **H1** y **H2**.
  - `enfermero` (`ev-f6-enf`): `escrituras: []`, `0` errores JS y `#view-bandejas` operativa; hallazgos **H3** y **H4**.
  - `contador` (`ev-f6-con`, `ev-f6-con-sol`): `index.html` redirige inmediatamente a `solicitar.html?modo=contar` con `escrituras: []` y `0` errores JS; `solicitar.html` a `390 px` en `ok: true`.

---

## 4. Qué NO se pudo probar en esta pasada

1. **Generación y descarga real de PDF/Word en Recepción Conforme desde Chromium (`tools/verificar.js`):** `tools/verificar.js` bloquea CDNs externos (`cdnjs.cloudflare.com`, `jspdf`, `pdf-lib`), por lo que el cierre de la descarga del PDF dentro del modal de Recepción Conforme no pudo completarse en el navegador simulado (la lógica de dos guías, dos conformes aisladas `_02` y cuadre se validó en `tests/oc-recepcion-parcial.js`).
2. **Emisión completa de acta desde Distribución a centros y entrega final de `SOL-2026-0004` (`LISTA → ENTREGADA`) en Chromium:** en `#view-distribucion-centros` los fixtures por defecto no traen una distribución precargada (solo se validó la vista sin errores); en `#view-solicitudes-insumos` se validó `SOL-2026-0003` (`NUEVA → PREPARACION`), pero el modal post-procesamiento impidió clicar `SOL-2026-0004` en la misma pasada.
3. **Evaluación en Firebase Firestore Emulator real:** el entorno local corrió sobre el simulador en memoria (`fsmem.js` vía `tools/verificar.js`), que no ejecuta el motor de `firestore.rules`; el cumplimiento de permisos se auditó cruzando manualmente cada vista, botón y escritura observada contra las líneas exactas de `firestore.rules`.
4. **Apps Script v5 y API real de Mercado Público en producción:** no se tocó Google Apps Script ni el ticket real `MP_TICKET`.
