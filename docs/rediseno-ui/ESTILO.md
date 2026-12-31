# Estilo visual de la plataforma

**Este es el documento vigente.** Si algo contradice a [REDISENO_UI.md](REDISENO_UI.md) (octubre), vale este.

## Estado

- **Estilo elegido: 1, Sutil.** Lo eligió Andrés el 28/12/2026. Los otros cuatro quedan como registro y no se aplican.
- Maqueta (privada, del dueño de la cuenta): https://claude.ai/artifact/9eM3SVLsrJQofGyErzDtkz
- Publicado en producción el 28/12/2026.

| N.º | Nombre | Idea | Menú | Letra | Colores |
|---|---|---|---|---|---|
| 1 | Sutil | Lo de hoy, con contraste y tamaños corregidos | Lateral blanco | Poppins y Nunito Sans | Crema `#fbf3ea`, marrón `#33211a`, naranja `#c94a14` |
| 2 | Vino | Igual que la página de inicio pública | Lateral vino | Inter | Vino `#3d1420`, coral `#c9432a`, ámbar `#f6c04d`, fondo `#f5f3f2` |
| 3 | Cuento | Libro ilustrado | Arriba | Literata y Source Sans 3 | Blanco, verde `#16352c`, rojo `#c23a1c`, resaltado `#ffe08a` |
| 4 | Cartel | Afiche de colores planos | Lateral de íconos | Bricolage Grotesque | Azul `#2438d6`, amarillo `#ffd21f`, rosa `#ff9ec4`, tinta `#11122b` |
| 5 | Patio | Paneles redondeados y tranquilos | Lateral flotante | Figtree | Verde `#0f4a43`, menta `#cfeadd`, coral `#f2694b`, fondo `#e6efea` |

## Por qué se cambia

En octubre se decidió «densidad de herramienta»: letra de 14–15 px, controles de 32–36 px, poco color.
Andrés vio el resultado feo («cutre»), con problemas de contraste y campos «muy vanilla». Las causas medidas:

- Borde de campo sobre blanco: contraste 1,4. Tarjeta sobre fondo: 1,1.
- Fondo, avisos, bordes, botones y selección usan el mismo naranja.
- La página de inicio pública y la plataforma parecen dos marcas.
- Nada es protagonista: la palabra que se aprende es casi igual de grande que el resto.
- Listas, fechas, casillas y plegables salen casi como los trae el navegador.

La tecnología no es la causa: el cambio de estilo se hace en `frontend/src/styles.scss` y en los estilos de cada componente.

## Reglas que valen para cualquier estilo

1. **Contraste.** Texto 4,5 como mínimo. Borde de campos, opciones y botones secundarios, 3 como mínimo.
2. **Un color por significado.** El color de acción es solo para lo que hay que hacer; lo elegido usa el tono oscuro. Un campo activo no puede parecerse a un campo con error.
3. **Un protagonista por pantalla.** Lo que se aprende o se decide (la palabra, la hora) es lo más grande.
4. **Una sola acción principal** por pantalla o ventana.
5. **Tamaños.** Texto de interfaz de 16 px; secundario, nunca menos de 14. Campos y botones miden 52 px, para que queden parejos en una misma fila; las opciones de ejercicios, 56 px.
6. **Nada de fábrica.** Listas, fecha, hora, casillas, interruptores y plegables llevan diseño propio. Si las opciones son pocas, se muestran para tocar en vez de esconderlas en una lista.
7. **Deshabilitado** se ve gris y legible, nunca el color de acción aclarado.
8. **Sin cajas dentro de cajas** ni rayas de color al costado.
9. **Pantallas con poco contenido** se componen (contenido grande, ilustración); no se deja una tarjeta chica y el resto vacío.
10. **Escritorio primero.** El celular no es prioridad, pero no debe romperse.
11. **Nada se funde con el crema.** Tarjetas, formularios, textos largos y pestañas van sobre blanco con borde (`.card`, `.sheet`). Un botón siempre tiene fondo y borde, o va subrayado si es un enlace (`btn-link`); nunca es un texto en negrita suelto. Un plegable suelto en la página lleva `.page-disclosure`.
12. Colores, radios y tamaños salen de las variables de `styles.scss`; no se escriben a mano en los componentes.

## Valores de Sutil

Viven en `frontend/src/styles.scss`. Los contrastes están medidos.

| Uso | Variable | Valor | Contraste |
|---|---|---|---|
| Fondo de página | `--color-bg-light` | `#fbf3ea` | |
| Texto y todo lo **elegido** (menú, día, hora, respuesta, filtro) | `--color-ink` | `#33211a` | 13,9 |
| Texto secundario | `--color-text-light` | `#655349` | 6,6 |
| **Acción** (un botón principal por pantalla) | `--color-primary` | `#c94a14` | 4,7 con blanco |
| Enlaces | `--color-primary-hover` | `#a93c0d` | 5,7 |
| Dato destacado, avatar, nivel, resumen | `--color-highlight` | `#ffe2a6` | 12,2 con tinta |
| Borde de campo, opción y botón secundario | `--color-field-border` | `#94806f` | 3,8 |
| Borde de tarjeta | `--color-card-border` | `#cdb6a1` | decorativo |
| Separaciones y borde de cajas interiores | `--color-border` | `#d2bda9` | decorativo |
| Terminado o correcto | `--color-success-text` | `#17633d` | 6,3 |
| Deshabilitado | `--color-disabled` y `-text` | `#e6dcd3` y `#655a53` | 4,9 |

- **Letra:** Poppins para títulos, palabras grandes y horarios; Nunito Sans para el resto. Sin rótulos en mayúsculas.
- **Tamaños:** título de página 30 px, de sección 22, texto 16, secundario 15, mínimo 14 (13 solo en marcas chicas). Lectura de historias 21.
- **Radios:** campos y botones 10, opciones 12, tarjetas 18.
- **Campo activo:** borde de tinta y halo ámbar (`--focus-halo`). El rojo queda solo para el error.
- **Barras de avance:** naranja mientras falta; verde al terminar.
- **Un botón que marca algo elegido** lleva `aria-pressed="true"` y se pinta de tinta solo.
- **Menú:** lateral blanco de 220 px. Las aclaraciones de cada entrada aparecen al pasar el cursor.
- **Horas y fechas:** siempre 24 h y «23 oct 2026», con `i18n.formatInstant` o `localeDate`.
- **Nombres:** la pantalla se llama igual que su entrada en el menú.
- Los naranjas pálidos (`--color-primary-light` y `-soft`) ya no existen: usar `--color-highlight` o el fondo crema.
- **Día y hora:** `app-day-time-picker` (agenda). La fecha escrita a mano queda en un plegable.

## Campos

- Radio de 12 px, borde `--color-field-border` y canto inferior marcado (2 px). Activo: borde tinta y halo ámbar.
- **Casilla a la izquierda** con ícono en correo, contraseña y búsqueda; sale sola del `type` del campo.
- **Casilla ámbar a la derecha** solo si el campo abre algo (lista o fecha). Las unidades (`min`, `días`, `%`, `USD`) van en `input-group-text`.
- **Listas:** `<select class="form-select">` normal; el menú desplegable propio se aplica solo (`appearance: base-select`). En Safari y Firefox, que todavía no lo soportan, se abre el del navegador.
- **Fecha:** `<app-date-field inputId="…">` (con `time` si lleva hora). Se puede escribir o elegir en el calendario; guarda el mismo valor que el campo nativo (`AAAA-MM-DD` o `AAAA-MM-DDTHH:mm`). Algo que no es una fecha real avisa e impide guardar. No usar `type="date"`.
- **Archivo:** `<input type="file" class="form-control">`; la zona punteada y el botón salen solos.
- **Casillas e interruptores:** siempre con `form-check-input`; lo que se activa o se apaga va con `form-switch`.
- Un campo vacío lleva un ejemplo («Ej.: 50»). Un formulario recién abierto no muestra errores. No se usa una lista con una sola opción.

## Carga

- **Una pantalla aparece completa, de una vez.** `[appSettle]` (en el armazón y en las pestañas que piden datos) espera a que terminen todas las lecturas. Mientras tanto sigue a la vista lo anterior; pasados 450 ms, una silueta; nunca más de 6 s.
- El menú marca lo que se tocó al instante y se dibuja con las últimas secciones conocidas, para no crecer después.
- Los botones, pestañas e ítems del menú cambian de color sin desvanecido: a mitad de camino el texto no se leía.
- Una pantalla nueva no necesita hacer nada; una pestaña que pide datos se envuelve en `<div [appSettle]="pestaña()">` con `<app-skeleton class="settle-skeleton" />`.

## Cómo se trabaja

1. Usar las variables de arriba; si falta un valor, agregarlo a `styles.scss` y a esta guía.
2. Pantallas en este orden: inicio del alumno, historia, emparejar, proponer una clase, mensajes; después el resto.
3. Cada pantalla se compara con la maqueta y se le muestra a Andrés antes de publicar.

| Pantalla | Estado |
|---|---|
| Colores, letra, campos, botones, menú y cabecera | Aplicado en toda la plataforma |
| Inicio del alumno | Rehecha: curso destacado e historias |
| Historia, cuestionario, tarjetas, emparejar, escuchar y repetir | Rehechas |
| Proponer una clase | Rehecha: día y hora para tocar |
| Mensajes y conversación | Rehechas |
| Agenda, profesores | Ajustadas |
| Resto del alumno y de la docente | Revisadas una por una |
| Administración: usuarios, pagos de clases, documentos legales | Revisadas una por una |
| Editor de lecciones y sala de clase en vivo | Rehechos los controles; misma forma de trabajar |
| Fechas en todo el sitio | Calendario propio (`app-date-field`) |
| Comprar, pagar y confirmar un paquete; Mis paquetes; Ventas y Paquetes vendidos | Rehechas (W37): foto de la docente, precio a la vista y un reloj por clase |
