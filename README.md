<h1 align="center">Atelier Mobile · source code</h1>

<p align="center">Small everyday tools for Android in one app, built with Tauri 2, Rust and Kotlin.</p>

<p align="center">
  <a href="https://github.com/Amariless/atelier-mobile-releases"><b>Download the app and see what it does →</b></a>
</p>

This repository is for reading, building and changing the code. If you only want to use Atelier Mobile, the link above has the APK, screenshots and install steps.

## How it works

| Layer | Where | What it does |
|---|---|---|
| Interface | `src/` | Plain JavaScript and CSS in the system WebView, no framework and no bundler. `main.js` is the shell, `ui-kit.js` the shared components, `back.js` the Android back button. |
| Tools | `src-tauri/tools/<Id>/` | One folder per tool: `tool.json` (name and description), `ui.js` and an optional `style.css`. The shell finds them by itself. |
| Core | `src-tauri/src/` | Rust commands: storage, downloads, PDF and EPUB, textures, Syncthing, updates. |
| Android bridges | `src-tauri/gen/android/.../toolsmobile/` | Kotlin for what a WebView can't do: sharing, scanning, notifications, haptics, installing updates. |

Good to know:

- **No accounts, ads or analytics.** Data stays in the app's own storage.
- **Plain HTTP is only allowed to the phone itself**, for the local Syncthing API. See `network_security_config.xml`.
- **Updates** are read from the public releases page and the APK's SHA-256 is checked before Android is asked to install it.
- The interface is in Spanish.

## Build it

You need Rust, Node 20+, JDK 17 and the Android SDK with NDK 27.

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm ci
npm run tauri -- android dev                             # run on a phone or emulator
npm run tauri -- android build --apk --target aarch64  # release APK, unsigned
node tests/back.test.mjs                               # back-button tests
```

To get a signed APK, create `src-tauri/gen/android/keystore.properties` with `keyAlias`, `password` and `storeFile`. Git ignores it. An APK signed with another key can't be installed over the official one.

## Add a tool

1. Create `src-tauri/tools/MyTool/tool.json` with a `name`, a `description` and an `input` id.
2. Add `ui.js` and register a renderer for that id. `Gastos` is a small one to copy from.
3. Put it where you want it in `tools-order.json`.

[`DESIGN.md`](DESIGN.md) describes the visual system and [`PRODUCT.md`](PRODUCT.md) what the app is for (both in Spanish).

## Contributing

Bugs and ideas go to the [releases page](https://github.com/Amariless/atelier-mobile-releases/issues/new/choose), pull requests come here.

## License

[MIT](LICENSE). The libraries in `src/vendor/` keep their own licenses, listed in [`VERSIONS.md`](src/vendor/VERSIONS.md). Note that GSAP is free to use under the [GreenSock standard license](https://gsap.com/standard-license), which isn't an open source license.
