import { readFileSync } from "node:fs";
// node tests/back.test.mjs
// history falso: back() es asíncrono como en el navegador y respeta el índice.
const q = [];
let index = 0, popstate = null;
globalThis.window = { addEventListener: (_, fn) => (popstate = fn) };
globalThis.history = {
  pushState: () => { index++; },
  back: () => q.push(() => { if (index > 0) { index--; popstate(); } }),
};
const flush = async () => { for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 0)); while (q.length) q.shift()(); } };
// Por data: URL para que Node 20 lo cargue como módulo sin tocar package.json.
const code = readFileSync(new URL("../src/back.js", import.meta.url), "utf8");
const { pushBack, syncBack, clearSynced, setOwnerGetter, _reset } = await import("data:text/javascript," + encodeURIComponent(code));
let owner = null; setOwnerGetter(() => owner);
let fails = 0; const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(ok ? "ok  " : "FAIL", name, ok ? "" : JSON.stringify({ got, want })); };
const fresh = () => { _reset(); index = 0; q.length = 0; owner = null; return []; };
const back = async () => { history.back(); await flush(); };

let log = fresh();
pushBack(() => log.push("a")); pushBack(() => log.push("b"));
await back(); await back();
eq("apila y desapila en orden", log, ["b", "a"]);

log = fresh();
pushBack(() => log.push("tool"));
const rel = pushBack(() => log.push("sheet")); rel(); await flush();
eq("release no llama al handler y consume la entrada", [log.slice(), index], [[], 1]);
await back(); eq("el siguiente atrás va al nivel de abajo", log, ["tool"]);

log = fresh();
pushBack(() => log.push("tool"));
const r1 = pushBack(() => log.push("sheet1")); r1(); pushBack(() => log.push("sheet2"));
await flush(); eq("release + push inmediato reusa la entrada", index, 2);
r1(); await flush(); eq("un release viejo no suelta la entrada reusada", index, 2);
await back(); eq("atrás llama a la nueva", log, ["sheet2"]);

log = fresh();
pushBack(() => log.push("tool"));
const r2 = pushBack(() => log.push("dlg")); r2(); history.back(); await flush();
eq("release y history.back() del llamador en el mismo tick retrocede un solo nivel", [log, index], [["tool"], 0]);

log = fresh();
pushBack(() => log.push("tool"));
const r3 = pushBack(() => log.push("dlg")); r3();
await new Promise(r => setTimeout(r, 0)); // flush pidió el back, popstate aún no llegó
pushBack(() => log.push("nueva")); await flush();
eq("push durante un retroceso silencioso queda arriba", index, 2);
await back(); eq("y responde al atrás", log, ["nueva"]);

log = fresh();
const mid = pushBack(() => log.push("mid")); pushBack(() => log.push("top"));
mid(); await flush(); await back();
eq("release de una entrada enterrada: se saltea sola", [log, index], [["top"], 0]);

log = fresh();
owner = "A"; pushBack(() => log.push("base"), { global: true }); pushBack(() => log.push("subA"));
owner = "B"; await back();
eq("entradas de otra herramienta se saltean", log, ["base"]);

log = fresh();
pushBack(() => log.push("tool"), { global: true });
let open = true; const render = () => syncBack("k", open, () => { open = false; log.push("cerrar"); render(); });
render(); render(); await flush(); eq("syncBack apila una sola vez", index, 2);
open = false; render(); await flush(); eq("cerrar desde la UI consume la entrada", [log.slice(), index], [[], 1]);
open = true; render(); await flush(); await back(); eq("atrás cierra la sub-vista y nada más", [log.slice(), index], [["cerrar"], 1]);
open = true; render(); clearSynced(); await flush(); eq("al salir de la herramienta no quedan entradas", index, 1);

process.exit(fails ? 1 : 0);
