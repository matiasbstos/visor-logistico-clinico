# 🛡️ GUARDIÁN DE INTEGRIDAD Y REGLAS DE ORO — VISOR LOGÍSTICO CLÍNICO

Directiva maestra para cualquier agente o desarrollador que trabaje en este repositorio. Las decisiones de diseño y su justificación están en `docs/DECISIONES.md`: **léelo antes de proponer cambios de modelo de datos, reglas o flujos.**

---

## 0. REGLAS NO NEGOCIABLES

1. **Nada llega a producción sin revisión humana.** Un agente NO ejecuta `git push origin main` ni `firebase deploy` por iniciativa propia. Flujo obligatorio: rama → cambios → Pull Request → prueba en emulador/staging → merge y despliegue **hechos por el usuario**.
   - **Tampoco** se ejecutan `node publish-release.js`, `npm run release` ni `npm run deploy`: hacen `git add .`, push a `main` y despliegan Hosting **y las reglas de Firestore** de una sola vez. Las reglas del repositorio pueden diferir de las desplegadas; solo el usuario los corre, a mano. (`.agents/rules/guardian_integridad.md` replica esta regla para Antigravity.)
2. **Cero credenciales en el repositorio.** Prohibido escribir contraseñas, claves de API, tokens o `serviceAccountKey.json`. Los scripts administrativos leen credenciales de variables de entorno o de un archivo fuera del repo.
3. **Hosting publica solo lo necesario.** `firebase.json` excluye (`hosting.ignore`) scripts administrativos, parches, respaldos, documentación y `functions/`. Todo archivo nuevo que NO sea parte de la app debe quedar excluido; todo archivo nuevo de la app debe cargarse desde `index.html`.
4. **No se guardan datos de pacientes en este sistema** (ni RUT, nombre, domicilio, cama). Única excepción: el folio DAU de medicamentos controlados, en `Registro_Controlados` (ver sección 2, Regla 4).
5. **Toda colección nueva exige regla en `firestore.rules`** y prueba con el emulador. Firestore deniega por defecto: una colección sin regla deja la función rota.
6. **Todo dato proveniente de Firestore que se inserte en HTML** pasa por `window.escapeHTML(...)` o se asigna con `textContent`. Prohibido interpolarlo crudo en `innerHTML`.
7. **Una mutación de stock y su registro en historial ocurren en una sola transacción** (`runTransaction` o `writeBatch`). Prohibido descontar en origen y acreditar en destino en pasos separados.

---

## 0.1 USO EFICIENTE (todo agente lo cumple; lo vigila «Wiggins», `.claude/agents/wiggins.md`)
- Haz solo lo que pide el encargo. Si ves otro problema, anótalo en una línea en tu entrega; no lo arregles ni lo investigues salvo que bloquee tu tarea.
- Empieza por los archivos y líneas que trae el encargo. Busca con `grep -n` y lee por tramos con `sed -n` o con offset; no leas archivos completos de más de 500 líneas ni recorras el repo entero.
- No repitas trabajo: si una prueba, una captura o un dato ya está en el scratchpad o en el informe de otro agente, úsalo.
- Corre las suites y `tools/guardian.js` una vez al final, y otra solo si cambiaste algo después.
- Haz commit y push apenas tengas algo que funcione: si te corta el límite de uso, lo hecho no se pierde.
- Entrega corta: lo pedido, archivo:línea, resultado y lo que falta. Sin repetir el encargo ni pegar código.

## 0.2 EVIDENCIA Y CONFIANZA (lo evalúa «Molly», `.claude/agents/molly.md`)
- Cada afirmación de tu entrega se puede repetir: el comando que corriste y su resultado (`node tests/x.js → 12 ok`), el commit, la línea exacta. «Debería funcionar» no es evidencia. Una afirmación falsa = entrega RECHAZADA.
- Respeta el presupuesto del encargo (llamadas, alcance). Si necesitas más, dilo en tu entrega con el motivo; no lo gastes en silencio.
- Si existe una skill, un tipo de artefacto o una guía para lo que haces (manual, etiquetas, publicación), síguela; no inventes otra forma.
- Confianza antes de escalar: un agente nuevo, o una tarea de un tipo nuevo, parte con un encargo chico y revisado. Solo con veredicto APROBADO recibe encargos grandes o en paralelo.
- Las reglas que se pueden revisar solas viven en `tools/guardian.js`, que corre en cada PR (`.github/workflows/verificar.yml`). Un error que aparece dos veces se convierte en chequeo (Hudson).

## 1. PILARES ARQUITECTÓNICOS

1. **Persistencia**:
   - **Firebase Firestore**: base transaccional en tiempo real (`Insumos`, `Bodegas`, `Historial_Movimientos`, `Bandejas_Turno`, `Usuarios`, `Registro_Controlados`, entre otras).
   - **Google Sheets** *(pendiente de verificar: la integración descrita en versiones anteriores de este archivo no se encontró en el código actual)*.
   - **Caché local de Firestore (IndexedDB)**: resguardo ante cortes de conectividad. **No se borra automáticamente al cambiar de versión**: contiene escrituras pendientes de sincronizar.
2. **Zero Regression**: ninguna modificación puede romper funciones estabilizadas (Toma de Inventario, Panel de Control, Bandejas, Descarte de Vencidos, Transferencias).

---

## 2. REGLAS DE ORO DE DATOS

### Regla 1: Contrato del Insumo
```typescript
interface InsumoRecord {
  code: string;              // Código único
  name: string;              // Nombre en mayúsculas
  name_lowercase: string;
  category: string;          // COMPRIMIDOS, JARABES, ... o ASEO (insumos no clínicos)
  controlado?: 'estupefaciente' | 'psicotropico' | null; // null = no controlado
  quantity: number;          // Nunca negativo
  batch: string;
  expirationDate: string;
  bodegaId: string;          // ID de la ubicación (referencia PRINCIPAL)
  bodegaNombre: string;      // Nombre denormalizado, solo para mostrar
  unitPrice: number;
  criticalLimit: number;
  updatedAt?: Timestamp;
}
```
`location` (nombre en texto) está en desuso: durante la migración se escriben ambos campos; la lectura migra a `bodegaId`.

### Regla 2: Ubicaciones (Bodegas)
- Cada ubicación tiene **ID inmutable**; el nombre puede cambiar cuantas veces se quiera sin afectar stock ni historial.
- Tipos: `central`, `transitoria`, `farmacia_transitoria`, `bandeja`, `carro_paro`, `externa` (otro centro).
- Las bodegas **transitorias** (p. ej. por falta de espacio) las crea, renombra y cierra el administrador.
- **Eliminar solo si no tiene stock.** Con stock: asistente "Cerrar bodega" que devuelve todo a la Central en un solo movimiento. Si tuvo movimientos: se **archiva**, no se borra.
- Los medicamentos controlados solo pueden estar en ubicaciones con `aptaControlados: true` (guardado bajo llave).

### Regla 3: Movimientos
- Cadena operativa: Proveedor → Bodega Central → Bodega Transitoria → Transitoria de Farmacia → Bandeja / Carro de Paro; además, Bodega Central → otros centros.
- Cada movimiento guarda `origenId`, `origenNombre`, `destinoId`, `destinoNombre`, insumo, lote, vencimiento, cantidad, responsable, documento asociado y estado (`despachado` → `recibido`; en tránsito no es stock disponible).
- `Historial_Movimientos` **no contiene datos de pacientes** y es inmutable (sin update; delete solo superadmin).

### Regla 4: Medicamentos controlados y folio DAU
- Cuando un insumo con `controlado != null` se **consume** (bandeja o carro de paro), el formulario exige el **folio DAU**. Los traspasos entre ubicaciones no lo piden.
- El folio se guarda **solo** en `Registro_Controlados` (append-only, lectura restringida a roles autorizados, con registro de consultas). El historial general guarda únicamente la referencia al registro.

### Regla 5: Fechas
Todas las fechas pasan por `window.SAR_Utils.parseDate` o `parseDateGAS` (formatos `MM/AAAA`, `YYYY-MM-DD`, `DD/MM/YYYY`, `YYYY-MM`, ISO).

---

## 3. PROTOCOLO DE VERIFICACIÓN ANTES DE PEDIR REVISIÓN

```bash
# 1. Sintaxis
node --check script.js
node --check excelUtils.js
node --check visor-adquisiciones.js
node --check patch-plantillas.js
node --check sw.js

# 2. IDs críticos del DOM siguen existiendo en index.html
#    dash-urgencias-tbody, dash-precaucion-tbody, total-stock, total-insumos,
#    stock-critico-badge, toma-table-body, toma-quick-scan, form-toma-inventario

# 3. Reglas de Firestore (si se tocaron): probar con el emulador
firebase emulators:start --only firestore,auth

# 4. Versión (las TRES deben coincidir)
#    - CACHE_NAME en sw.js
#    - APP_VERSION en index.html
#    - parámetros ?v=X.X en index.html y sw.js

# 5. Qué se publicaría en Hosting: desplegar primero a un canal de vista previa
#    (no toca producción) y comprobar que NO se sirvan scripts internos
#    ni documentación, p. ej. <url-del-canal>/reset-pwd.js debe responder
#    como página inexistente, no con el contenido del archivo.
firebase hosting:channel:deploy prueba
```

### Herramientas del equipo fiscalizador (Baker Street, `docs/EQUIPO_AGENTES.md`)
No se publican (`tools/**` y `tests/**` están en `hosting.ignore`). Requieren Playwright (`require('playwright')`); no usan red salvo `verificar.js --prod` y el `git fetch` de `guardian.js` (se evita con `--sin-fetch`).

**`tools/guardian.js`** — la lista «Listo para publicar» en automático, sobre la rama actual contra `origin/main`:
```bash
node tools/guardian.js                 # todos los chequeos (hace git fetch y corre las suites)
node tools/guardian.js --sin-pruebas   # rápido, sin correr tests/*.js
node tools/guardian.js --json          # para otro agente
```
Chequea: (a) versión igual en `sw.js`, `index.html` (`APP_VERSION` y todos los `?v=`) y `solicitar.html`, y mayor que `main` si cambió algún archivo que publica Hosting (una diferencia que ya venía de `main` sale como AVISO); (b) `### 4.NNN` repetidos en `docs/DECISIONES.md`; (c) `${…}` sin `esc(`/`escapeHTML(`/`__esc(`/`num(`/`Number(` que llega a `innerHTML`/`insertAdjacentHTML` en líneas agregadas; (d) `updateDoc`/`setDoc`/`addDoc`/`deleteDoc` sobre `Insumos` o `Historial_Movimientos` fuera de transacción, y `addDoc` directo al historial en vez de `SAR_Mov.registrar`; (e) todo `.js` nuevo de la app cargado en `index.html`/`solicitar.html` y en el precache de `sw.js`; (f) `node --check` de los `.js` tocados; (g) las suites `tests/*.js` sin red; (h) nada sin commit ni sin push; (i) rama al día con `main`. Cada hallazgo trae `archivo:línea`; sale con código 1 si algo FALLA. Si (c) o (d) marcan una línea que se revisó y está bien, se acepta con el comentario `guardian-ok` en esa línea (y se explica en el PR).

**`tools/verificar.js`** — abre una pantalla real con Firebase simulado y deja evidencia (Sherlock la usa antes y después de corregir):
```bash
node tools/verificar.js --listar                                     # vistas disponibles
node tools/verificar.js --vista historial --ancho 390 --rol operador --salida /tmp/ev
node tools/verificar.js --vista "#view-bultos" --ancho 1280 --pasos tests/fixtures/pasos/bultos-pistola.json --salida /tmp/ev
node tools/verificar.js --prod --salida /tmp/prod                    # Watson: producción, solo lectura
node tools/verificar.js --vista movimientos --con-internet --pasos tests/fixtures/pasos/ingresos-sin-oc.json --salida /tmp/ev   # con «internet» simulado
```
- Sirve el repo con las mismas exclusiones que Hosting (un archivo excluido o inexistente da 404 y se informa) y bloquea los CDN externos (íconos y fuentes no se ven en las capturas).
- Firebase simulado en el navegador (`tools/apoyo/firebase-falso.js` sobre `tests/apoyo/fsmem.js`): consultas, `onSnapshot`, transacciones, `Timestamp`, sesión con el rol de `--rol` (`superadmin`, `operador`, `enfermero`, `contador`). Datos de ejemplo en `tests/fixtures/verificar-datos.json` (bodegas, insumos con lotes, OC en varios estados, bultos BUL/UNI, actas, solicitudes, historial); otro juego con `--datos`.
- Sin opciones, la app se ve **sin internet** (se bloquea `firestore.googleapis.com`, que usa `SAR_Cola.hayConexion`): lo que se confirma queda «en cola». Con `--con-internet` esa prueba responde y los flujos se aplican en el Firebase simulado (v21.306).
- `--pasos` acepta `click`, `escribir`, `elegir` (opción de un `<select>` por su texto), `enter`, `pistola` (folio + Enter), `touch-scroll` (dedo real a ≤500 px de ancho), `esperar`, `vista` y `captura`; ejemplos en `tests/fixtures/pasos/`. `@anio` se reemplaza por el año actual.
- Deja una captura por paso, `consola.log` y `resumen.json` (errores de página y consola, recursos 404, scroll horizontal y su culpable, escrituras hechas en el Firebase simulado). Sale con 1 si hubo problemas y con 2 si no pudo correr (p. ej. `--prod` sin red hacia `sarinventario.web.app`, que lo dice explícitamente).
- Con `--prod` compara la versión servida (`sw.js`, `APP_VERSION`, `?v=`) con `origin/main`, junta 404 y errores de consola de la pantalla de ingreso, y comprueba que `reset-pwd.js`, `tools/`, `tests/`, `docs/` y la configuración NO se sirvan.

**Flujo de trabajo:**
1. Crear rama: `git checkout -b feat/<tema>`.
2. Commits pequeños y descriptivos; abrir Pull Request hacia `main`.
3. Probar en emulador o proyecto de staging.
4. El **usuario** hace el merge y ejecuta el despliegue a producción.

Antes de desplegar reglas por primera vez, **exportar las reglas actualmente desplegadas y compararlas** con `firestore.rules` del repo: pueden diferir.

---

## 4. ACCIONES ANTE NUEVAS FUNCIONES
1. **Analizar dependencias**: qué archivos toca (`script.js`, `index.html`, reglas, índices).
2. **Aislar**: preferir módulos nuevos antes que ampliar `script.js`.
3. **Reglas y datos**: ¿colección nueva? ¿regla? ¿migración con respaldo previo y modo de prueba (dry-run)?
4. **Datos personales**: ¿la función captura algún dato de personas? Si es de pacientes, no se implementa; consultar antes.
5. **Verificar** con el protocolo de la sección 3.
6. **Códigos y correlativos**: si la función crea un código o correlativo nuevo, agrégalo a `nomenclaturas.js` (Directorio → Nomenclaturas) con formato, ejemplo, quién lo asigna y su contador.
7. **Manual del Visor**: toda función nueva (o cambio visible) agrega o actualiza su guía en `manual/guias.js` (primero lo que la persona gana, en `ofrece`; después hasta 6 pasos cortos en lenguaje de bodega; los términos técnicos solo en `claves`; lo comprueba `tests/manual.js`, una captura por paso con datos de ejemplo; pasos en `tests/fixtures/pasos/manual-*.json` y `node tools/manual-capturas.js`; imágenes `.webp` ≤ 120 KB en `manual/img/`, fuera del precache). Ver DECISIONES 4.350.
8. **Equipo de agentes en el Visor** (`agentes/equipo.json`, vista solo superadmin): al publicar, la sesión principal agrega a `docs/BITACORA_AGENTES.json` una línea por agente que trabajó (fecha, tarea, versión/PR) y corre `node tools/equipo-json.js`; si se crea o cambia un agente de `.claude/agents/`, también. `tools/guardian.js` avisa (AVISO) si el JSON quedó desactualizado.
