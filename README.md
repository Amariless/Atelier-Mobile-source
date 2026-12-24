<p align="center">
  <img src="docs/banner.png" alt="Atelier Mobile" width="100%">
</p>

> **Looking for the app?** Download the APK from **[Amariless/atelier-mobile-releases](https://github.com/Amariless/atelier-mobile-releases/releases/latest)**. This repository holds the source code.

<p>
  <img src="https://img.shields.io/badge/license-MIT-d9822b" alt="MIT license">
  <img src="https://img.shields.io/badge/Tauri-2-3d444d" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-core-3d444d" alt="Rust">
  <img src="https://img.shields.io/badge/Kotlin-Android_bridges-3d444d" alt="Kotlin">
  <img src="https://img.shields.io/badge/Android-7.0+-3d444d" alt="Android 7.0 or newer">
</p>

Atelier Mobile puts small everyday tools for Android in one app: expenses, notes, a document reader and scanner, a Pomodoro timer, Syncthing helpers and a few creative tools. It is built with Tauri 2: a plain JavaScript interface in the system WebView, a Rust core, and Kotlin where Android needs native code.

## How it works

```mermaid
flowchart TB
  UI["Interface · src/<br/>plain JS and CSS, no framework"]
  T["Tools · src-tauri/tools/&lt;Id&gt;/<br/>tool.json + ui.js"]
  C["Core · src-tauri/src/<br/>Rust commands"]
  K["Android bridges · Kotlin<br/>share, scan, notify, install"]
  UI --> T
  T -- "Tauri invoke" --> C
  C --> K
```

| Layer | Where | What it does |
|---|---|---|
| Interface | `src/` | Plain JavaScript and CSS in the system WebView, no framework and no bundler. `main.js` is the shell, `ui-kit.js` the shared components, `back.js` the Android back button. |
| Tools | `src-tauri/tools/<Id>/` | One folder per tool: `tool.json` (name and description), `ui.js` and an optional `style.css`. The shell finds them by itself; `tools-order.json` sets the order. |
| Core | `src-tauri/src/` | Rust commands: storage, downloads, PDF and EPUB, textures, Syncthing, updates. |
| Android bridges | `src-tauri/gen/android/.../toolsmobile/` | Kotlin for what a WebView cannot do: sharing, document scanning, notifications, haptics, installing updates. |

Good to know:

- **No accounts, ads or analytics.** Data stays in the app's own storage.
- **Plain HTTP is only allowed to the phone itself**, for the local Syncthing API. See `network_security_config.xml`.
- **Updates** are read from the public releases repository, and the APK's SHA-256 is checked before Android is asked to install it. The releases repository keeps the name `atelier-mobile-releases` so that installed copies keep finding updates.
- The interface is in Spanish (with voseo) and English. It follows the phone's language and can be changed in Settings. Adding a language is described in [`docs/TRADUCCIONES.md`](docs/TRADUCCIONES.md).

## Build it

You need Rust, Node.js 20 or newer, JDK 17 and the Android SDK with NDK 27.

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm ci
npm run tauri -- android dev                            # run on a phone or emulator
npm run tauri -- android build --apk --target aarch64   # release APK for 64-bit ARM, unsigned
node tests/back.test.mjs                                # back-button tests
```

Leave out `--target` to build the universal APK for every architecture.

To get a signed APK, create `src-tauri/gen/android/keystore.properties` with `keyAlias`, `password` and `storeFile`. Git ignores it. An APK signed with another key cannot be installed over the official one.

## Project layout

```
src/                     interface: shell, UI kit, styles, vendored libraries (src/vendor/)
src-tauri/
  src/                   Rust core
  tools/<Id>/            one folder per tool
  tools-order.json       order of the tools on the home screen
  gen/android/           Android project and Kotlin bridges
tests/                   Node tests
scripts/                 helper scripts (vendored library updates)
```

## Add a tool

1. Create `src-tauri/tools/MyTool/tool.json` with a `name`, a `description` and an `input` id.
2. Add `ui.js` and register a renderer for that id. `Gastos` is a small one to copy from.
3. Put it where you want it in `tools-order.json`.

[`DESIGN.md`](DESIGN.md) describes the visual system and [`PRODUCT.md`](PRODUCT.md) what the app is for (both in Spanish).

## Contributing

Bugs and ideas go to the [releases repository](https://github.com/Amariless/atelier-mobile-releases/issues/new/choose); pull requests come here.

## License

MIT, see [LICENSE](LICENSE). You can use, change and share the code as long as the copyright notice stays.

The libraries in `src/vendor/` keep their own licenses, listed in [`VERSIONS.md`](src/vendor/VERSIONS.md): Floating UI, AutoAnimate, Embla Carousel, three.js, Chart.js, PhotoSwipe and perfect-freehand (MIT), lottie-web (Apache-2.0) and canvas-confetti (ISC). **GSAP is the exception:** it is free to use under the [GreenSock standard license](https://gsap.com/standard-license), which is not an open source license, so check its terms before reusing it in your own project.
