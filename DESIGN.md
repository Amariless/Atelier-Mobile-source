---
name: Atelier
description: Caja de herramientas de bolsillo para Android, con un color por pilar.
colors:
  bg: "#f2f2f7"
  surface: "#ffffff"
  surface-alt: "#e5e5ea"
  surface-sunken: "#e9e9ee"
  text: "#000000"
  text-muted: "#636368"
  accent-azul-base: "#0064d2"
  pillar-conecta: "#0a7189"
  pillar-productividad: "#1a7552"
  pillar-creativa-ambar: "#96580f"
  pillar-creativa-violeta: "#7857d1"
  error: "#c8001a"
  success: "#1a7431"
  warning: "#b25900"
  favorite: "#f5a623"
  viewer-dark: "#141414"
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "1.15rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "0.92rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.06em"
  small:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "0.85rem"
    fontWeight: 600
    lineHeight: 1.3
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "0.8rem"
    fontWeight: 400
    lineHeight: 1.3
  numeral-xl:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "4rem"
    fontWeight: 800
    lineHeight: 1
  numeral-lg:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "3rem"
    fontWeight: 800
    lineHeight: 1
  numeral-md:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "2rem"
    fontWeight: 800
    lineHeight: 1
  numeral-sm:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: "1.3rem"
    fontWeight: 700
    lineHeight: 1.1
  code:
    fontFamily: "SFMono-Regular, Consolas, Menlo, monospace"
    fontSize: "0.85rem"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: "10px"
  md: "16px"
  lg: "24px"
  pill: "999px"
spacing:
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "20px"
components:
  button-primary:
    backgroundColor: "{colors.accent-azul-base}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "14px 20px"
    height: "48px"
  button-tonal:
    backgroundColor: "{colors.surface-alt}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "13px 18px"
    height: "48px"
  chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    padding: "8px 14px"
    height: "48px"
  chip-active:
    backgroundColor: "{colors.accent-azul-base}"
    textColor: "#ffffff"
  card-hub:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "16px"
  list-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "12px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "14px 16px"
    height: "48px"
  pillar-tab:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text-muted}"
    rounded: "{rounded.sm}"
    padding: "7px 2px 5px"
    height: "48px"
---

# Design System: Atelier

## Overview

**Creative North Star: "El taller de bolsillo"**

Atelier es un taller ordenado que cabe en la mano: cada herramienta tiene su lugar, está a la vista y lista para usarse. El carácter es **cálido y artesanal**, y la interfaz se aparta para que mande la tarea. Cada pilar del taller (Conecta, Productividad, Creativa) tiene su propio color, como los cajones de un mueble de herramientas, y ese color es lo que ayuda a ubicarse.

El sistema existe en dos modos de igual rango, claro y oscuro, y se rige por Material 3 en estructura, navegación y motion, porque Atelier es solo Android. La marca se expresa con la paleta de pilares, las esquinas redondeadas y el detalle de microinteracción, nunca con controles ajenos a la plataforma.

Rechazos confirmados: la interfaz como "web empaquetada", los controles que imitan a iOS y las sombras que flotan sin motivo.

**Key Characteristics:**
- Un color por pilar sobre una base neutra y un azul para el inicio y Configuración.
- Esquinas generosas (16 y 24 px) y botones anchos de 48 px.
- Profundidad por capas tonales; la sombra queda para lo que flota de verdad.
- Movimiento corto y con resorte; sin él cuando el sistema lo pide.
- Voz en español con voseo.

## Colors

Una base neutra casi sin tinte y cuatro acentos con nombre propio: el color solo aparece donde orienta.

### Primary
- **Azul base** (#0064d2 claro, #0a84ff oscuro): acento del inicio, de Configuración y de todo lo que no pertenece a un pilar. Texto sobre él: blanco en claro, negro en oscuro.

### Secondary (pilares)
- **Cian de Conecta** (#0a7189 claro, #22b8d6 oscuro): Sincronización y Enviar a la PC, Descargar Música.
- **Verde de Productividad** (#1a7552 claro, #2aa876 oscuro): Reloj, Ideas rápidas, Leer después, Gastos, Escáner, Lector.
- **Ámbar de Creativa** (#96580f claro, #e2963a oscuro): Paleta de Colores y Creador de Texturas.
- **Violeta de Creativa** (#7857d1 claro, #8c6fe6 oscuro): Generador de Escenas.

Dentro de una herramienta, `--accent` se reasigna al color de su pilar (`setToolAccent` en `src/main.js`), así que botones, pestañas y chips heredan el color sin tocar cada hoja de estilo.

### Neutral
- **Fondo** (#f2f2f7 claro, #000000 oscuro): lienzo de la app.
- **Superficie** (#ffffff claro, #1c1c1e oscuro): tarjetas, filas, hojas y diálogos.
- **Superficie alterna** (#e5e5ea claro, #2c2c2e oscuro): botones tonales, buscador, indicador de pestaña.
- **Superficie hundida** (#e9e9ee claro, #0d0d0f oscuro): pozos, pistas y lienzos enmarcados.
- **Texto** (#000000 / #ffffff) y **texto atenuado** (#636368 / #8e8e93).
- **Favorito** (#f5a623): la estrella de favoritos, igual en ambos modos.
- **Visor oscuro** (#141414): fondo fijo de los visores de PDF y de la vista 3D, que siguen oscuros en modo claro para no deslumbrar.

### Semantic
- **Error** (#c8001a claro, #ff453a oscuro), **éxito** (#1a7431 / #30d158) y **advertencia** (#b25900 / #ff9f0a). Los de modo oscuro son más claros para leerse sobre negro.

### Named Rules
**The On-Accent Rule.** Nunca texto blanco fijo sobre un color de acento: usa `--on-accent`, que es blanco en claro y negro en oscuro. Es lo que mantiene el contraste AA en los cuatro pilares.

**The Pillar Color Rule.** El color de un pilar identifica su zona; no se usa como adorno en otra.

## Typography

**Fuente:** la del sistema (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, …`), que en Android es Roboto. No se carga ninguna tipografía externa. Mono solo para salidas de código (`SFMono-Regular, Consolas, Menlo`).

### Hierarchy
- **Headline** (700, 1.15rem, -0.02em): título de la barra superior y de cada herramienta.
- **Title** (700, 0.92–1.05rem, -0.01em): nombre de tarjeta, de fila, de hoja y de diálogo.
- **Body** (400, 1rem): texto de campos y de contenido.
- **Label** (700, 0.75rem, mayúsculas, +0.06em): títulos de sección ("FAVORITOS", "TODAS LAS HERRAMIENTAS").
- **Small** (600, 0.85rem): texto de botones, chips y pestañas de las herramientas.
- **Caption** (400, 0.8rem, color atenuado): descripciones y metadatos.
- **Numeral** (800, 1.3 / 2 / 3 / 4 rem): cifras grandes, como el temporizador del Pomodoro (4), la temperatura (3), los totales de Gastos (2) y la hora de cada ciudad (1.3).
- **Code** (400, 0.85rem, mono): salidas de código.

Las medidas están en `rem`, así que siguen el tamaño de fuente del sistema.

## Layout

Una sola columna con una barra superior, el contenido que se desplaza y una barra inferior de cuatro pilares. El inicio usa una cuadrícula de dos columnas (`minmax(0, 1fr)`, 12 px de separación) con tarjetas anchas para Sincronización y Reloj, que traen acciones.

- Margen lateral de 20 px más el inset de seguridad del sistema.
- Ritmo de 8, 12, 16 y 20 px.
- Todo control mide al menos 48×48 px (regla global en `src/styles.css`); las casillas se tocan por su etiqueta.
- Se respeta `env(safe-area-inset-*)` arriba, abajo y a los lados.
- El botón "atrás" de Android cierra un nivel por pulsación (módulo `src/back.js`).

## Elevation & Depth

**Dirección confirmada: plana, con capas tonales.** La profundidad sale del tono de la superficie (fondo, superficie, superficie alterna, hundida). La sombra se reserva para lo que flota sobre el contenido: hojas, diálogos, menús y toasts.

**Shadow Vocabulary**
- `--shadow-sm` (`0 2px 8px rgba(0,0,0,.04)`): hoy en tarjetas y filas; es lo que hay que ir quitando.
- `--shadow-md` (`0 8px 24px rgba(0,0,0,.08)`): menús y chips flotantes.
- `--shadow-lg` (`0 16px 40px rgba(0,0,0,.12)`): hojas y diálogos.
- En modo oscuro las mismas sombras suben a .2, .4 y .6 de opacidad.

### Named Rules
**The Tone-First Rule.** Primero se intenta separar con tono; si no alcanza, con un borde de 1 px (`--border`); la sombra va al final y solo si el elemento flota.

## Shapes

Esquinas generosas y consistentes: **10 px** (controles chicos y pestañas), **16 px** (botones, campos, filas), **24 px** (tarjetas del inicio, hojas y diálogos) y **píldora** (chips, interruptores, barras de progreso). Los íconos de herramienta son cuadrados redondeados (28 % de radio). Los bordes son de 1 px con `--border`.

## Components

### Buttons
Rellenos de 16 px de radio y 48 px de alto mínimo. **Primario**: color de acento con texto `--on-accent`. **Tonal**: superficie alterna con texto normal. **Fantasma**: transparente con texto de acento. **Peligro**: `--error` con texto `--on-accent`. Estado activo: se encoge a 0.96 y baja la opacidad; foco: contorno de 2 px de acento.

### Chips y pestañas
Píldoras de 48 px con borde fino; la activa se rellena con el acento. Los segmentos (`ui-seg`) agrupan dos o tres opciones en una pista hundida.

### Cards (tarjetas del inicio)
Superficie con borde de 1 px y 24 px de radio, 16 px de relleno. Ícono cuadrado del color del pilar arriba, nombre en dos líneas reservadas y estrella de favorito de 48 px en la esquina. Las dos tarjetas anchas añaden una fila de acción.

### Lists
Filas de superficie con 16 px de radio, 12 px de relleno e ícono de 20 px sobre cuadrado de color; chevron atenuado a la derecha.

### Inputs
Campo de 16 px de radio con borde fino; en foco el borde pasa al acento y aparece un halo de 4 px (`--accent-soft`). Etiquetas en mayúsculas pequeñas encima.

### Navigation
Barra inferior de cuatro destinos (Favoritos, Conecta, Product., Creativa) sobre un fondo translúcido, con un indicador que se desliza bajo la pestaña activa, tintada con el color de su pilar. La barra superior lleva "atrás", ícono, título y descripción.

### Sheets, dialogs y toasts
La hoja inferior (24 px arriba, asa de arrastre, cierre por gesto) sirve para elegir; el diálogo centrado, para decisiones que interrumpen; el toast, para avisos que no bloquean. Entran con resorte (GSAP) y se omiten con `prefers-reduced-motion`.

## Do's and Don'ts

### Do:
- **Do** usar `var(--accent)` y `var(--on-accent)` en cada herramienta; el pilar ya los reasigna.
- **Do** dar 48×48 px mínimos a cualquier cosa que se toque.
- **Do** separar con tono y borde de 1 px antes que con sombra.
- **Do** registrar con `syncBack` (o `pushBack`) todo nivel nuevo, para que "atrás" lo cierre.
- **Do** escribir con voseo: "Poné un monto", "¿Ya tenés el link?".

### Don't:
- **Don't** escribir `color: white` ni `#fff` sobre un fondo de acento.
- **Don't** usar controles de iOS ni inventar equivalentes de Material.
- **Don't** meter sombras en tarjetas y filas que no flotan.
- **Don't** usar `confirm()` ni `alert()` nativos: usa `confirmDialog` y `toast`.
- **Don't** cortar un nombre de herramienta con puntos suspensivos si cabe en dos líneas.
