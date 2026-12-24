// Revisa que ninguna plantilla de innerHTML interpole texto que pueda venir de
// fuera (nombres de canciones, de dispositivos, de carpetas, categorías...).
// Cada ${...} dentro de un innerHTML tiene que ser una de estas cosas: una
// llamada a escapeHtml, un icono propio, o una expresión de la lista SEGURA
// (valores calculados por la app o datos fijos del código). Si agregás una
// plantilla nueva con datos del usuario, usá escapeHtml(); si es fija, sumala
// a la lista con una nota de por qué es segura.
//
//   node tests/innerhtml.test.mjs
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = ["src/main.js", "src/ui-kit.js"];
for (const d of readdirSync(join(root, "src-tauri", "tools"), { withFileTypes: true }))
    if (d.isDirectory() && existsSync(join(root, "src-tauri", "tools", d.name, "ui.js"))) files.push(`src-tauri/tools/${d.name}/ui.js`);

const AUTO = [/^escapeHtml\(/, /^window\.(AlejoIcons|LectorIcons)(\s*\?|\.|\b)/, /^window\.AtelierI18n\.t\(/];
// Expresiones que se verificaron a mano: números, colores de una paleta fija,
// textos de listas fijas del código.
const SAFE = new Set(JSON.parse(readFileSync(join(root, "tests", "innerhtml-safe.json"), "utf8")));

let bad = 0, total = 0;
for (const f of files) {
    const src = readFileSync(join(root, f), "utf8");
    const re = /innerHTML\s*[:=]\s*`/g;
    let m;
    while ((m = re.exec(src))) {
        // Contenido de la plantilla hasta el ` de cierre, saltando ${ ... } anidados.
        let i = re.lastIndex, depth = 0, expr = "", start = -1;
        for (; i < src.length; i++) {
            const c = src[i];
            if (depth === 0 && c === "`") break;
            if (depth === 0 && c === "$" && src[i + 1] === "{") { depth = 1; start = i + 2; i++; continue; }
            if (depth > 0) {
                if (c === "{") depth++;
                else if (c === "}" && --depth === 0) {
                    expr = src.slice(start, i).trim();
                    total++;
                    if (!AUTO.some(r => r.test(expr)) && !SAFE.has(`${f}::${expr}`)) {
                        bad++;
                        const line = src.slice(0, start).split("\n").length;
                        console.log(`${f}:${line}: interpolación sin escapar en innerHTML: \${${expr}}`);
                    }
                }
            }
        }
    }
}
console.log(`${total} interpolaciones revisadas, ${bad} sin justificar`);
process.exit(bad ? 1 : 0);
