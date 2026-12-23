# Revisión de identidad visual — 9 secciones (Antigravity)

- **Rama:** `feat/identidad-antigravity` (desde `origin/feat/menu-lateral`, `26164b4`, versión `21.370` intacta)
- **Hoja nueva:** `identidad-secciones.css` (enlazada en `index.html:94` y precacheada en `sw.js:24`)
- **Sin tocar:** `identidad.css`, `identidad-vistas.css`, `bultos.js`, `zebra-*`, etiquetas impresas, `firestore.rules`, lógica de stock ni versión `21.370`.

---

## 1. Resumen de verificación (antes vs después)

Verificado con `node tools/verificar.js --con-internet` en `1366 × 900` y `390 × 844`, más prueba interactiva de pestañas, filtros y modales en las 9 secciones.

| Sección | Ancho | Antes (`topY` / `topbarH` / `<44px` / `idv`) | Después (`topY` / `topbarH` / `<44px` / `idv`) | Errores / 404 / Scroll H |
|---|---|---|---|---|
| 1. Bandejas de turno (`#view-bandejas`) | 1366 / 390 | `68` / `68` / `9`·`5` / sí | `68` / `68` / `5`·**`0`** / sí | 0 / 0 / no |
| 2. Oxígeno portátil (`#view-oxigeno`) | 1366 / 390 | `68` / `68` / `6`·`2` / sí | `68` / `68` / `4`·**`0`** / sí | 0 / 0 / no |
| 3. Bodegas (`#view-bodegas`) | 1366 / 390 | `68` / `68` / `4`·`2` / sí | `68` / `68` / `4`·**`0`** / sí | 0 / 0 / no |
| 4. Fotos de productos (`#view-fotos`) | 1366 / 390 | `68` / `68` / `26`·`26` / sí | `68` / `68` / `20`·**`0`** / sí | 0 / 0 / no |
| 5. Tags de conteo (`#view-tags-conteo`) | 1366 / 390 | `68` / `68` / `2`·`3` / sí | `68` / `68` / `0`·**`0`** / sí | 0 / 0 / no |
| 6. Usuarios (`#view-usuarios`) | 1366 / 390 | `68` / `68` / `6`·`5` / sí | `68` / `68` / `6`·**`0`** / sí | 0 / 0 / no |
| 7. Configuración (`#view-configuracion`) | 1366 / 390 | `68` / `68` / `2`·`0` / sí | `68` / `68` / `2`·**`0`** / sí | 0 / 0 / no |
| 8. Equipo de agentes (`#view-equipo-agentes`) | 1366 / 390 | **`-6`** / `68` / `0`·`0` / **no** | **`68`** / `68` / `0`·**`0`** / **sí** | 0 / 0 / no |
| 9. Catálogo de insumos (`#view-erp-adquisiciones`) | 1366 / 390 | **`68`/`-6`** / **`107`** / `3`·`3` / **no** | **`68`** / **`68`** / `0`·**`0`** / **sí** | 0 / 0 / no |

---

## 2. Qué se arregló por sección

### Reglas comunes (`identidad-secciones.css:1-130, 560-640`)
- Un solo tipo de pestañas (igual a `.cb-tabs` de Correos por atender: `44 px`, borde `#C3CEE0`, esquina `--et-forma-s`, activo azul SAR, sin subrayados ni píldoras) en Bandejas, Oxígeno, Fotos, Configuración, Equipo de agentes y Catálogo.
- Tipografía mínima `14 px`, sin mayúsculas forzadas (`text-transform: none`), `scroll-margin-top: 84px` en las 9 secciones y `min-height: 44px` en todos los botones en teléfono (`<= 768 px`).
- Reseteo de scroll superior de `.main-content` al cambiar de sección (`script.js:2261-2266`) para evitar que al navegar por hash una vista abra desplazada detrás de la barra superior.

### 1. Bandejas de turno (`#view-bandejas`)
- `index.html:1699-1816`, `visor-adquisiciones.js:4195-4294`, `identidad-secciones.css:132-285`:
  - Se retiraron las flechas punteadas entre etapas, los fondos de colores sueltos en los 4 nodos y los emojis de los badges (`✂️`, `⚠️`, `📊`, `✓`).
  - Las 4 pestañas principales (`.bandejas-tabs`) y los filtros del flujo adoptaron el formato unificado de pestañas.
  - Se dio etiqueta visible y accesible (**«Enfermero temporal»**) al botón blanco sin texto `#btn-crear-reemplazo-modal` junto a `Seleccione Enfermero...` (`index.html:1808-1812`), alineado en altura con el selector.

### 2. Oxígeno portátil (`#view-oxigeno`)
- `oxigeno.js:293-301`, `identidad-secciones.css:287-370`:
  - Se eliminaron los bordes de colores sueltos (`--c` morado, naranjo, azul, verde) de las 6 tarjetas contadoras; ahora comparten un único estilo blanco con selección celeste/azul SAR y **rojo sólido únicamente en `Fuera de servicio` cuando el contador es `> 0`** (`.oxi-card--alerta`).
  - Pestañas `.oxi-tabs` y chips de capacidad/gas unificados al lenguaje común; texto `>= 14 px` y `44 px` en teléfono.

### 3. Bodegas (`#view-bodegas`)
- `script.js:6066-6126`, `index.html:2715-2818`, `identidad-secciones.css:372-505`:
  - Se agregó `etiquetaTipoBodega()` para traducir los códigos internos a palabras claras (`CARRO_PARO` → `Carro de paro`, `FARMACIA_TRANSITORIA` → `Farmacia transitoria`, `CENTRAL`/`PRINCIPAL` → `Bodega central`, `TRANSITORIA` → `Bodega transitoria`, `EXTERNA` → `Otro centro`, `BANDEJA` → `Bandeja`).
  - Se ordenó el bloque `#ubi-root` (`.ubi-cab`, `.ubi-barra`, `.ubi-zona`, `.ubi-pre`, `.ubi-nuevo`): etiquetas arriba de sus campos, borde sólido suave en «Nueva zona de uso», texto de ayuda del prefijo en fila propia abajo y botones alineados.
  - Se reemplazó `INSUMO` en mayúsculas por `Insumo` (`index.html:2814`) y las tarjetas de bodega dejaron atrás los bordes superiores morados sueltos.

### 4. Fotos de productos (`#view-fotos`)
- `identidad-secciones.css:507-605`:
  - Se amplió la grilla `.fv-links` (`repeat(auto-fill, minmax(360px, 1fr))` en escritorio, `1fr` en teléfono) y se reordenó `.fv-link` en 2 filas (ícono + título + descripción a ancho completo arriba; URL + botones `QR` y `Copiar` alineados abajo), eliminando el texto apretado en columnas de 3 palabras.
  - Título `Accesos directos para el teléfono` en minúscula normal (`16 px`), pestañas `.fv-tabs` estilo Correos por atender y chips/botones táctiles de `44 px` en teléfono (`26 → 0` botones chicos).

### 5. Tags de conteo (`#view-tags-conteo`)
- `tags-conteo.js:930-965`, `identidad-secciones.css:607-692`:
  - Se incorporó cabecera estándar `.page-header` («Tags de conteo») y se envolvieron las 3 zonas (`.tg-res`, `.tg-cred` y `.tg-panel-tabla`) en paneles blancos con margen y relleno interior (`20px 22px`), separando los campos del borde y alineando botones e inputs a `44 px`.

### 6. Usuarios (`#view-usuarios`)
- `index.html:3045-3078`, `script.js:10220-10248`, `identidad-secciones.css:694-725`:
  - Se eliminó el cuadro morado `.alert-box.alert-ia` («Asistente IA»).
  - Se corrigió `Agregado el fecha sin registrar` a **«Sin fecha de registro»** cuando el usuario no tiene fecha (`script.js:10221`), y a `Agregado el DD-MM-AAAA` cuando sí la tiene.
  - Encabezados de tabla pasados a español sin mayúsculas forzadas (`Nombre`, `Usuario / correo`, `Rol`, `Acciones`), badge `PERFIL ANTIGUO` → `Perfil antiguo`, buscador más ancho para que no corte el placeholder y controles `>= 44 px` en teléfono.

### 7. Configuración (`#view-configuracion`)
- `index.html:2835-2990`, `script.js:7875-7895`, `identidad-secciones.css:727-755`:
  - Pestañas fuera del card en formato unificado y minúscula normal (`General`, `Logística`, `Seguridad`, `Script y correo`), removiendo `border-bottom`/`color` inline del HTML y del listener en `script.js`.
  - Se reemplazó la jerga técnica (`Mantenimiento de Metadatos`, `Dashboard`, `documento de resumen global`, `Operación O(N)`) por **«Actualizar totales de Inicio»** y **«Recalcular totales»**.
  - Se retiraron mayúsculas forzadas y emojis (`🗑️`, `🛡️`) de la pestaña Seguridad reemplazándolos por íconos Phosphor.

### 8. Equipo de agentes (`#view-equipo-agentes`)
- `index.html:2606`, `equipo-agentes.js:154-160`, `identidad-secciones.css:757-830`:
  - Se añadió la clase `idv` al `<section>`, se reseteó el scroll superior de `.main-content` en `abrir()`, se ajustó `.eqa-barra-fija` a `top: 76px` (antes `top: 0` se metía detrás de `.topbar`) y se unificó tipografía a Barlow (`>= 14 px`) y chips de filtro con forma `--et-forma-s`. Resultado: `topY` pasó de **`-6`** a **`68`** (encabezado y botones totalmente visibles al abrir).

### 9. Catálogo de insumos (`#view-erp-adquisiciones`)
- `index.html:518-528, 3278-3302, 3566-3605`, `identidad-secciones.css:832-960`:
  - Se añadió la clase `idv` al `<section>`.
  - Se movieron `#erp-global-search` y `#btn-erp-nueva-sdc` desde `.topbar-right` a la barra propia `.erp-sec-bar` dentro de `#view-erp-adquisiciones` (conservando sus IDs y listeners intactos). Con esto la barra superior global quedó en **1 sola línea de `68 px`** (antes `107 px` en dos líneas) y sin duplicar el buscador global `Buscar Ctrl K`.
  - Se unificaron los botones de filtro Kanban al estilo de pestañas, se quitaron los puntos de colores sueltos de los KPI y el `0` en rojo permanente, y se garantizó `topY: 68` y `0` botones `< 44 px` en teléfono.

---

## 3. Fallas funcionales detectadas durante la revisión (sin tocar lógica en este PR)

1. **Botón «Nueva SDC» crea una solicitud ficticia fija sin abrir formulario (`visor-adquisiciones.js:2818-2836`, enlazado en `visor-adquisiciones.js:3242-3248`):** al hacer clic en `#btn-erp-nueva-sdc` inserta en memoria una SDC hardcoded (`SAR-2040`, `CATÉTER VENOSO PERIFÉRICO 20G`, `1000 UN`, `SAR Urgencias`) en vez de abrir un formulario de carga o llevar a Compras.
2. **Datos de demostración fijos en el HTML de `#view-erp-adquisiciones` (`index.html:3428-3470, 3592-3660`):** antes de que `visor-adquisiciones.js` reemplace los nodos (o si el usuario entra sin datos reales en Firestore), el HTML trae cifras y tarjetas inventadas (`SDC-2026-101`, `Ketorolaco 30mg/ml`, `Analista: C. Rojas`, `5 / 1 / 1`).
3. **Configuración muestra el botón «Guardar cambios» debajo de la pestaña «Script y correo» (`index.html:2982-2989`):** `#tab-script` vive fuera de `<form id="form-config-global">`, pero el botón `Guardar cambios` permanece visible dentro del formulario al cambiar a la cuarta pestaña, lo que puede confundir al usuario haciéndole creer que guarda la configuración del script.
4. **Etiquetas de menú/topbar inconsistentes con el título de vista (`script.js:2140-2180`):** al entrar a `#view-erp-adquisiciones` desde el menú «Catálogo de insumos», el breadcrumb muestra `Tablero Kanban SDC/OC` porque el panel por defecto activo es `#erp-panel-tablero` en vez de `#erp-panel-catalogo`.

---

## 4. Mejoras futuras sugeridas (ordenadas por utilidad)

1. **Definir destino único de `#view-erp-adquisiciones`:** decidir si el menú «Catálogo de insumos» debe abrir `#erp-panel-catalogo` (conectado al catálogo real) o si el tablero Kanban de ejemplo debe retirarse en favor de Seguimiento de OC.
2. **Conectar «Nueva SDC» a un formulario real o a Compras ágiles** para eliminar los datos hardcoded de `crearNuevaSDCDesdeCatalogo` (`visor-adquisiciones.js:2818`).
3. **Ocultar `#btn-save-config` al activar la pestaña `Script y correo`** (`script.js:7885`), dejando solo el botón propio del bloque `#cfg-script`.
4. **Añadir buscador y filtro de estado (Activas / Archivadas / Recepción transitoria) en Bodegas** sobre `#bodegas-cards-container`, útil ahora que existen 9+ bodegas de recepción transitoria.
5. **Reemplazar `window.prompt` en `+ Nueva bodega` de Tags de conteo (`tags-conteo.js:962`)** por el modal estándar `SAR_Progreso` para mejor usabilidad en teléfono.
6. **Agregar contador numérico en las pestañas de Bandejas de turno** (ej. `Bandejas activas (2)`) igual que en Correos por atender y Seguimiento de OC.
7. **Paginación o filtro por rol en la tabla de Usuarios (`#view-usuarios`)** y ordenación por rol o último ingreso cuando crezca el equipo.
8. **Consolidar el botón «Cómo se usa» en las 9 secciones** donde hoy solo aparece en Bodegas (`#view-bodegas`), para tener ayuda contextual uniforme en todas las vistas.
9. **En Fotos de productos (`#view-fotos`), permitir colapsar «Accesos directos para el teléfono»** en un `<details>` recordado en `localStorage`, dejando el catálogo visible de inmediato sin bajar media pantalla.
10. **Limpiar estilos heredados de `style.css`** para estas 9 vistas una vez que Claude termine las secciones restantes y se consolide una sola hoja de identidad.
