#!/usr/bin/env bash
# update-vendor.sh — descarga y fija las librerías de src/vendor/
#
# Este script es la ÚNICA forma de tocar src/vendor/ (no editar a mano):
# fija cada versión, descarga, parchea lo que haga falta para que funcione
# SIN bundler en el WebView de Tauri, y regenera VERSIONS.md con el sha256
# de cada archivo (integridad verificable con `sha256sum -c`).
#
# Uso: ./scripts/update-vendor.sh
# Para actualizar una librería: cambiar el pin de versión acá y correr de
# nuevo -- el resto es automático.
set -euo pipefail

cd "$(dirname "$0")/.."
VENDOR="src/vendor"
mkdir -p "$VENDOR/three/addons" "$VENDOR/photoswipe"

# ── Versiones pinneadas ────────────────────────────────────────────────
GSAP="3.15.0"                # greensock/GSAP — free incl. todos los plugins (3.13+, abr-2025)
FLOATING_UI="1.8.0"          # floating-ui/floating-ui
FLOATING_CORE="1.8.0"        # @floating-ui/core — el UMD de /dom lo necesita como dependencia global
AUTO_ANIMATE="0.10.0"        # formkit/auto-animate
EMBLA="8.6.0"                # davidjerleke/embla-carousel
LOTTIE="5.13.0"              # airbnb/lottie-web (build light: sin expresiones, alcanza para empty states)
THREE="0.186.1"              # mrdoob/three.js (ESM-only desde r147 -- ver parche abajo)
CHARTJS="4.5.1"              # chartjs/Chart.js
PHOTOSWIPE="5.4.4"           # dimsemenov/PhotoSwipe
FREEHAND="1.2.3"             # steveruizok/perfect-freehand
CONFETTI="1.9.4"             # catdad/canvas-confetti

CDN="https://cdn.jsdelivr.net/npm"
dl() { # dl <url> <destino>
    curl -sfL --max-time 120 -o "$2" "$1" || { echo "FALLÓ: $1"; exit 1; }
    echo "  ok $(basename "$2")"
}

echo "→ GSAP $GSAP"
dl "$CDN/gsap@$GSAP/dist/gsap.min.js"            "$VENDOR/gsap.min.js"
dl "$CDN/gsap@$GSAP/dist/Flip.min.js"            "$VENDOR/Flip.min.js"
dl "$CDN/gsap@$GSAP/dist/Draggable.min.js"       "$VENDOR/Draggable.min.js"
dl "$CDN/gsap@$GSAP/dist/InertiaPlugin.min.js"   "$VENDOR/InertiaPlugin.min.js"
dl "$CDN/gsap@$GSAP/dist/MorphSVGPlugin.min.js"  "$VENDOR/MorphSVGPlugin.min.js"

echo "→ Floating UI $FLOATING_UI (+ core $FLOATING_CORE)"
# El UMD de /dom espera el global FloatingUICore ya cargado (en CJS/AMD lo
# resuelve como dependencia normal; en <script> clásico hay que cargar el
# core ANTES -- ver orden en index.html).
dl "$CDN/@floating-ui/core@$FLOATING_CORE/dist/floating-ui.core.umd.min.js" "$VENDOR/floating-ui.core.umd.min.js"
dl "$CDN/@floating-ui/dom@$FLOATING_UI/dist/floating-ui.dom.umd.min.js" "$VENDOR/floating-ui.dom.umd.min.js"

echo "→ AutoAnimate $AUTO_ANIMATE"
dl "$CDN/@formkit/auto-animate@$AUTO_ANIMATE/index.min.mjs" "$VENDOR/auto-animate.min.mjs"

echo "→ Embla $EMBLA"
dl "$CDN/embla-carousel@$EMBLA/embla-carousel.umd.js" "$VENDOR/embla-carousel.umd.js"

echo "→ Lottie $LOTTIE (light)"
dl "$CDN/lottie-web@$LOTTIE/build/player/lottie_light.min.js" "$VENDOR/lottie_light.min.js"

echo "→ three.js $THREE"
dl "$CDN/three@$THREE/build/three.module.min.js" "$VENDOR/three/three.module.js"
dl "$CDN/three@$THREE/build/three.core.min.js"   "$VENDOR/three/three.core.js"
dl "$CDN/three@$THREE/examples/jsm/controls/OrbitControls.js"      "$VENDOR/three/addons/OrbitControls.js"
dl "$CDN/three@$THREE/examples/jsm/environments/RoomEnvironment.js" "$VENDOR/three/addons/RoomEnvironment.js"

echo "→ Chart.js $CHARTJS"
dl "$CDN/chart.js@$CHARTJS/dist/chart.umd.min.js" "$VENDOR/chart.umd.min.js"

echo "→ PhotoSwipe $PHOTOSWIPE"
dl "$CDN/photoswipe@$PHOTOSWIPE/dist/photoswipe.esm.js" "$VENDOR/photoswipe/photoswipe.esm.js"
dl "$CDN/photoswipe@$PHOTOSWIPE/dist/photoswipe.css"    "$VENDOR/photoswipe/photoswipe.css"

echo "→ perfect-freehand $FREEHAND"
dl "$CDN/perfect-freehand@$FREEHAND/dist/esm/index.mjs" "$VENDOR/perfect-freehand.min.mjs"

echo "→ canvas-confetti $CONFETTI"
dl "$CDN/canvas-confetti@$CONFETTI/dist/confetti.browser.min.js" "$VENDOR/confetti.browser.min.js"

# ── Parches post-descarga (solo three) ─────────────────────────────────
# three es ESM-only y sus addons importan el BARE SPECIFIER 'three', que
# en un navegador sin bundler no resuelve sin importmap. En vez de un
# importmap inline (que además exigiría un hash sha256 en la CSP de
# tauri.conf.json en cada edición), se reescriben los imports a rutas
# relativas -- con la estructura vendor/three/ + vendor/three/addons/ la
# ruta relativa '../three.module.js' resuelve sola.
echo "→ parcheando imports de addons de three (bare 'three' → relativo)"
for f in "$VENDOR/three/addons/"*.js; do
    sed -i "s|from 'three'|from '../three.module.js'|g; s|from \"three\"|from '../three.module.js'|g" "$f"
done
# El bundle minificado de jsDelivr referencia './three.core.js' (nombre
# original) -- por eso arriba el core se guarda con ESE nombre, no .min.js.

# ── VERSIONS.md con integridad ─────────────────────────────────────────
echo "→ regenerando VERSIONS.md"
{
    echo "# Librerías vendorizadas (src/vendor/)"
    echo
    echo "Generado por scripts/update-vendor.sh — NO editar a mano."
    echo "Verificación de integridad: \`cd src/vendor && sha256sum -c VERSIONS.sha256\`"
    echo
    echo "| Librería | Versión | Licencia | Archivo(s) |"
    echo "|---|---|---|---|"
    echo "| [GSAP](https://github.com/greensock/GSAP) | $GSAP | GreenSock Standard (free, incl. plugins desde 3.13) | gsap.min.js, Flip, Draggable, InertiaPlugin, MorphSVGPlugin |"
    echo "| [Floating UI](https://github.com/floating-ui/floating-ui) | $FLOATING_UI (+core $FLOATING_CORE) | MIT | floating-ui.core.umd.min.js, floating-ui.dom.umd.min.js |"
    echo "| [AutoAnimate](https://github.com/formkit/auto-animate) | $AUTO_ANIMATE | MIT | auto-animate.min.mjs |"
    echo "| [Embla Carousel](https://github.com/davidjerleke/embla-carousel) | $EMBLA | MIT | embla-carousel.umd.js |"
    echo "| [lottie-web](https://github.com/airbnb/lottie-web) | $LOTTIE | Apache-2.0 | lottie_light.min.js |"
    echo "| [three.js](https://github.com/mrdoob/three.js) | $THREE | MIT | three/three.module.js, three/three.core.js, three/addons/* |"
    echo "| [Chart.js](https://github.com/chartjs/Chart.js) | $CHARTJS | MIT | chart.umd.min.js |"
    echo "| [PhotoSwipe](https://github.com/dimsemenov/PhotoSwipe) | $PHOTOSWIPE | MIT | photoswipe/photoswipe.esm.js, photoswipe/photoswipe.css |"
    echo "| [perfect-freehand](https://github.com/steveruizok/perfect-freehand) | $FREEHAND | MIT | perfect-freehand.min.mjs |"
    echo "| [canvas-confetti](https://github.com/catdad/canvas-confetti) | $CONFETTI | ISC | confetti.browser.min.js |"
} > "$VENDOR/VERSIONS.md"

( cd "$VENDOR" && find . -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.css' \) ! -name 'VERSIONS*' -print0 \
    | sort -z | xargs -0 sha256sum > VERSIONS.sha256 )

echo
echo "Listo. Tamaño total del vendor:"
du -sh "$VENDOR"
