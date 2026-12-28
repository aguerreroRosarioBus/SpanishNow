# Estilo visual de la plataforma

**Este es el documento vigente.** Si algo contradice a [REDISENO_UI.md](REDISENO_UI.md) (octubre), vale este.

## Estado

- **Estilo elegido: ninguno todavía.** Andrés debe elegir entre cinco. No rediseñar más pantallas hasta entonces.
- Maqueta (privada, del dueño de la cuenta): https://claude.ai/artifact/9eM3SVLsrJQofGyErzDtkz
- La rama local `w31-rediseno-prueba` tiene una prueba del estilo 2 (Vino) sobre el Angular real. No es la decisión.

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
5. **Tamaños.** Texto de interfaz de 16 px; secundario, nunca menos de 14. Campos de 54 px o más; botones de 48 px o más.
6. **Nada de fábrica.** Listas, fecha, hora, casillas, interruptores y plegables llevan diseño propio. Si las opciones son pocas, se muestran para tocar en vez de esconderlas en una lista.
7. **Deshabilitado** se ve gris y legible, nunca el color de acción aclarado.
8. **Sin cajas dentro de cajas** ni rayas de color al costado.
9. **Pantallas con poco contenido** se componen (contenido grande, ilustración); no se deja una tarjeta chica y el resto vacío.
10. **Escritorio primero.** El celular no es prioridad, pero no debe romperse.
11. Colores, radios y tamaños salen de las variables de `styles.scss`; no se escriben a mano en los componentes.

## Cómo se trabaja

1. Al elegir estilo: completar aquí sus valores exactos (colores con su uso, letra, tamaños, radios, estados de campos y botones) y pasarlos a `styles.scss`.
2. Pantallas en este orden: inicio del alumno, historia, emparejar, proponer una clase, mensajes; después el resto.
3. Cada pantalla se compara con la maqueta y se le muestra a Andrés antes de publicar.

| Pantalla | Estado |
|---|---|
| Todas | Pendiente de elegir estilo |
