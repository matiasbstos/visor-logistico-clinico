# Equipo de agentes: Los Magníficos

Cuando el usuario dice «llama a …», se lanza ese agente (definido en `.claude/agents/<nombre>.md`). «Llama a Los Magníficos» o «a todo el equipo» = Hannibal arma el plan y se lanzan en paralelo B.A., Face, Decker y Frankie (y Murdock si hace falta investigar fuera); Amy revisa al final, antes de publicar.

| Nombre | Personaje | Para qué |
|---|---|---|
| **Hannibal** | John «Hannibal» Smith, el líder | Plan de un cambio grande: pasos, decisiones del usuario, riesgos, a quién llamar |
| **Face** | Templeton «Faceman» Peck, la imagen | UX/UI e identidad visual (antes «ux-ui-flujo») |
| **B.A.** | B.A. Baracus, el mecánico | Integridad del stock: transacciones, descuentos dobles, carreras, simulación |
| **Murdock** | H.M. «Aullador» Murdock, el piloto | Investigación externa: normas, sistemas europeos, referencias, con fuentes |
| **Decker** | Coronel Decker, el perseguidor | Seguridad: reglas, página pública, XSS, datos expuestos |
| **Frankie** | Frankie Santana, efectos especiales | Sin internet: cola, caché, service worker, borradores |
| **Amy** | Amy Allen, la periodista | Revisión independiente del cambio justo antes de publicar |
| **Tawnia** | Tawnia Baker, la reportera | Referencias visuales: busca en Pinterest y la web, guarda en los tableros privados «VISOR · …» y trae 1 a 3 ideas aterrizadas a una pantalla |

Todos son de **solo lectura**: revisan, prueban y proponen; los cambios los hace la sesión principal y los decide el usuario.

# Equipo logístico: La Teoría del Big Bang

Dedicado **solo a logística e inventario** de insumos clínicos, con cada cargo basado en referencias europeas (y la norma chilena en paralelo cuando aplique). «Llama al equipo Big Bang» = **Leonard** arma el plan y reparte; los demás revisan en paralelo; **Fowler** revisa al final. Los Magníficos siguen a cargo de lo técnico (código, diseño, seguridad, sin internet); en un cambio grande trabajan los dos equipos y cierran Fowler (logística) y Amy (técnica).

| Nombre | Personaje | Cargo (referencia europea) | Para qué |
|---|---|---|---|
| **Leonard** | Leonard Hofstadter | Jefe de bodega, nivel ESLog (ELA) · Buenas Prácticas de Distribución UE | Coordina; procesos de recepción, ubicación, picking, despacho, devoluciones |
| **Sheldon** | Sheldon Cooper | Especialista en normas, nivel EMLog · GS1, UDI (MDR), Reglamento 2016/161 | Trazabilidad, códigos, lotes, vencimientos, correlativos |
| **Howard** | Howard Wolowitz | Técnico de identificación automática · ISO/IEC 15417 y 15416, etiqueta GS1 | Pistolas, Zebra, etiquetas, simbologías, calidad de impresión |
| **Raj** | Rajesh Koothrappali | Planificador, nivel ESLog · Dynamics 365, EAHP | Consumo, ABC/XYZ, mínimos, stock de seguridad, punto de pedido |
| **Kripke** | Barry Kripke | Analista de consumo y demanda · Dynamics 365 (cobertura), ABC/XYZ | Tendencias de consumo, días que dura una reposición, proyección de compra (trabaja con Raj) |
| **Penny** | Penny | Operaria, nivel EJLog · ISO 11228-1, EU-OSHA (+ 5S/Lean, de origen japonés) | Uso real en bodega: pasos, teléfono, guantes, orden físico |
| **Bernadette** | Bernadette Rostenkowski | Farmacia hospitalaria · EAHP, Buenas Prácticas de Distribución UE | FEFO, vencimientos, cadena de frío, controlados, bandejas, carro de paro |
| **Stuart** | Stuart Bloom | Datos maestros · EMDN, EDQM Standard Terms, eCl@ss | Catálogo, duplicados, unidades de empaque, categorías, fotos |
| **Leslie** | Leslie Winkle | Gemelos del catálogo | Detecta duplicados, une sin perder stock (marca «fusionado», con deshacer) y obliga a buscar antes de crear una ficha |
| **Fowler** | Amy Farrah Fowler | Auditora interna · ISO 19011, conteo cíclico (SAP) | Revisión final: tomas, ajustes, exactitud (IRA), conciliación |

Fowler se llama así (y no «Amy») porque Amy ya es la periodista de Los Magníficos. Todos son de **solo lectura**, igual que Los Magníficos. Investigación de los cargos: Murdock, nov. 2026 (fuentes en cada `.claude/agents/<nombre>.md`).

# Equipo fiscalizador: Baker Street

Creado el 06-12-2026 a partir del taller de Lauren Tan (SpaceXAI) sobre equipos de agentes y verificación. Este equipo **no hace el trabajo: verifica que el trabajo esté hecho**. La regla de fondo es que la confianza sale de la evidencia sobre el producto real, no del informe del agente. «Llama a Baker Street» = Mycroft arma el tablero y Sherlock, Lestrade y Watson cierran cada entrega.

| Nombre | Personaje | Para qué |
|---|---|---|
| **Mycroft** | Mycroft Holmes, el jefe de gabinete | Tablero de estado (ramas, PR, versiones, trabajo sin push, choques con Antigravity) y ruta de cada tarea |
| **Sherlock** | Sherlock Holmes, el detective | Reproduce el error antes de corregirlo y demuestra con capturas que lo pedido funciona en la app (1280 y 390 px) |
| **Lestrade** | Inspector Lestrade, Scotland Yard | Última puerta: pedido contra entrega, revisa cada afirmación del informe y la lista «Listo para publicar». Veredicto PUBLICAR / NO PUBLICAR |
| **Watson** | Dr. John Watson, el cronista | Después de publicar: confirma en sarinventario.web.app la versión servida, que no haya errores de carga, y deja el acta del cambio |
| **Hudson** | Mrs. Hudson, la casera | Cada pocos días: convierte los errores repetidos en controles automáticos y mantiene el mapa de funciones |
| **Molly** | Molly Hooper, la forense de Bart's | Evalúa a los agentes, no al código: cada entrega contra su encargo (alcance, evidencia que se puede repetir, presupuesto, skill o artefacto). Veredicto APROBADO / OBSERVADO / RECHAZADO en la bitácora |
| **Irene** | Irene Adler, la que lee a la gente | El Manual del Visor: cada función nueva o cambiada pasa a su guía en `manual/guias.js` con capturas (`node tools/manual-capturas.js`), con texto corto y de bodega |

## Wiggins: ahorro de tokens (11-12)
El usuario pidió un agente que evite el sobreuso de las sesiones. **Wiggins** (`.claude/agents/wiggins.md`, modelo haiku) se usa antes de lanzar agentes:
- decide qué se hace sin agente;
- elige el modelo (haiku para buscar, sonnet para implementar pantallas, opus solo para stock, reglas o seguridad);
- elige revisores según el riesgo (no todos para todo);
- deja encargos cortos con archivos y líneas exactas, y limita el trabajo y el largo de la entrega.

Todos los agentes cumplen la sección 0.1 de AGENTS.md. Regla práctica: no más de 2–3 agentes a la vez, y tras un corte por límite se retoma el mismo agente.

## Flujo de cada entrega
1. **Mycroft** revisa el tablero y define la ruta.
2. **Hannibal o Leonard** planifican, si el cambio es grande.
3. **Sherlock** reproduce el error, si se trata de una corrección.
4. Implementación.
5. **Especialistas:** B.A. si se toca el stock, Decker si se tocan reglas o datos que llegan a la pantalla, Frankie si afecta el funcionamiento sin internet, Face si cambia la interfaz y Fowler o Bernadette si toca inventario o farmacia.
6. **Sherlock** demuestra con evidencia que lo pedido funciona.
7. **Lestrade** da el veredicto.
8. Publicación.
9. **Watson** verifica en producción y entrega el acta al usuario.
10. **Molly** da el veredicto de cada agente que trabajó (APROBADO / OBSERVADO / RECHAZADO) y lo deja en la bitácora.
11. **Hudson** recoge las lecciones de cada bloque y convierte lo repetido en chequeos de `tools/guardian.js`, que corre en cada PR (`.github/workflows/verificar.yml`).

Amy (Los Magníficos) sigue como revisión técnica independiente cuando Lestrade la pide.

## Lista «Listo para publicar» (la revisa Lestrade)
- [ ] Cada punto del pedido del usuario está hecho, o declarado como pendiente con su motivo.
- [ ] La versión es igual en `sw.js`, `index.html` y `solicitar.html`, y es mayor que la de `main`.
- [ ] La entrada en `docs/DECISIONES.md` tiene un número único; los códigos nuevos están en `nomenclaturas.js`.
- [ ] Toda colección nueva tiene su regla. Si cambian las reglas, van las instrucciones de publicación para el usuario: primero Hosting y después las reglas.
- [ ] Todo archivo `.js` nuevo de la app se carga en `index.html` (o `solicitar.html`) y está en el precache de `sw.js`.
- [ ] Todo dato de Firestore que llega a `innerHTML` está escapado.
- [ ] `node tools/guardian.js` termina sin FALLA (los AVISO heredados de `main` se informan en el PR).
- [ ] El stock y su movimiento se escriben en la misma transacción, mediante `SAR_Mov.registrar`.
- [ ] Hay pruebas nuevas que fallan sin el cambio; `node --check` y todas las suites `tests/*.js` están en verde.
- [ ] Sherlock entregó evidencia (capturas) y declaró lo que no se pudo verificar.
- [ ] Los especialistas que correspondían dieron su OK.
- [ ] La rama está rebasada sobre `main`, con commit y push hechos (no queda trabajo solo en el contenedor).

## Reglas que salen del taller
- **La verificación va primero.** Cada pantalla se puede abrir y recorrer con `tools/verificar.js` (app servida localmente con Firebase simulado), así ningún agente vuelve a armar su propio simulador.
- **Corregir el sistema, no al agente.** Si un error aparece dos veces en las revisiones, se convierte en un chequeo de `tools/guardian.js`, en una prueba o en una función común (lo propone Hudson).
- **Reproducir antes de corregir; medir antes de optimizar.** Un error que no se reprodujo no se da por corregido.
- **Lo mecánico va en scripts.** Subir la versión, revisar la numeración de DECISIONES y comparar el sitio publicado no se hace a mano.
- **Guardar seguido.** Commit y push después de cada paso, para que un corte de sesión o del límite de uso no se lleve el trabajo (ya se perdió una vez: lotes en Actas, 27-11).

## Equipo en vivo dentro del Visor (v21.321)
El superadministrador ve el organigrama en el menú «Equipo de agentes» (Configuración) y puede imprimir la «Hoja para pedir». Los datos salen de `agentes/equipo.json`, que genera `node tools/equipo-json.js` desde `.claude/agents/*.md`, este documento (equipos y personajes) y `docs/BITACORA_AGENTES.json` (últimas tareas por agente). Al publicar, la sesión principal agrega a la bitácora una línea por agente que trabajó y vuelve a correr el generador; `tools/guardian.js` avisa si `agentes/equipo.json` quedó desactualizado.
