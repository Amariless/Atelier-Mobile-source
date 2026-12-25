// node tests/share-errores.test.mjs
// Al compartir a Atelier (Enviar a la PC / Leer después) la cola de shares ya
// se vació cuando corre el handler: si guardar falla (disco lleno, carpeta
// sin permiso) el usuario TIENE que enterarse, no creer que quedó guardado.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

function cargarHandler(tool, invoke) {
  const toasts = [];
  let handler;
  const ctx = {
    toast: (msg, o = {}) => toasts.push({ msg, type: o.type }),
    registerShareHandler: (h) => (handler = h),
  };
  const codigo = readFileSync(`src-tauri/tools/${tool}/ui.js`, "utf8");
  const noop = () => {};
  new Function("ctx", "registerRenderer", "getRenderer", "invoke", "el", "lbl", "runTool", "appendLine",
    "appendSeparator", "resetBtn", "classifyLine", "defaultOut", "defaultDone", "toolOutput", "toolInputArea",
    "escapeHtml", "alert", codigo)(ctx, noop, noop, invoke, noop, noop, noop, noop, noop, noop, noop, noop, noop,
    noop, noop, (s) => s, noop);
  return { handler, toasts };
}

const casos = [
  ["Enviar", (cmd) => cmd === "push_get_config" ? { folder: "/x" } : Promise.reject("No se pudo escribir: disco lleno"),
    [{ text: "hola", files: [] }]],
  ["LeerDespues", () => Promise.reject("No se pudo guardar: disco lleno"),
    [{ text: "mirá https://ejemplo.com/a", files: [] }]],
];

for (const [tool, invoke, items] of casos) {
  const { handler, toasts } = cargarHandler(tool, invoke);
  await handler.onItems(items);
  const t = toasts.find((x) => x.type === "error");
  assert.ok(t, `${tool}: si falla el guardado tiene que avisar con un error (toasts: ${JSON.stringify(toasts)})`);
  assert.match(t.msg, /disco lleno/, `${tool}: el aviso tiene que decir por qué`);
  console.log(`ok   ${tool} avisa cuando falla`);
}

// Fallo parcial: 1 de 2 se guardó -> avisa de lo que no.
{
  let n = 0;
  const invoke = (cmd) => cmd === "push_get_config" ? { folder: "/x" } : (++n === 1 ? "ok.txt" : Promise.reject("falló"));
  const { handler, toasts } = cargarHandler("Enviar", invoke);
  await handler.onItems([{ text: "uno", files: [] }, { text: "dos", files: [] }]);
  assert.ok(toasts.some((x) => x.type === "error"), "fallo parcial sin aviso");
  console.log("ok   Enviar avisa en fallo parcial");
}
