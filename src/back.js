// back.js — pila única para el "atrás" de Android (gesto, botón y flecha).
//
// Tauri hace WebView.goBack() si hay historial, así que cada nivel (vista,
// sub-vista, hoja, diálogo) empuja una entrada con pushBack(handler).
// pushBack devuelve release(): para cuando ese nivel se cierra por otro
// camino (su propio botón, tocar afuera) y la entrada tiene que irse SIN
// llamar al handler. Siempre se retrocede con history.back(), nunca
// llamando al handler directo.

const stack = [];
let traversing = false; // hay un history.back() propio esperando su popstate
let queued = [];        // push pedidos mientras tanto
let ownerOf = () => null;

export function setOwnerGetter(fn) { ownerOf = fn; }

// global: la entrada no pertenece a la herramienta activa (vistas del shell,
// hojas y diálogos). Las demás se saltean si ya se cambió de herramienta.
export function pushBack(handler, { global = false } = {}) {
    const owner = global ? null : ownerOf();
    const top = stack[stack.length - 1];
    let entry;
    if (top && top.released && !traversing) {
        entry = top;
        Object.assign(entry, { handler, owner, released: false, token: entry.token + 1 });
    } else {
        entry = { handler, owner, released: false, token: 0 };
        if (traversing) queued.push(entry);
        else commit(entry);
    }
    const token = entry.token;
    return () => {
        if (entry.token !== token || entry.released) return;
        entry.released = true;
        setTimeout(flush, 0);
    };
}

function commit(entry) {
    stack.push(entry);
    history.pushState({ depth: stack.length }, "");
}

function flush() {
    if (traversing || !stack.length || !stack[stack.length - 1].released) return;
    traversing = true;
    history.back();
}

function onPop() {
    const entry = stack.pop();
    if (traversing) {
        traversing = false;
        // El popstate puede ser el de un history.back() ajeno que llegó antes
        // que el nuestro: solo se descarta en silencio si era una soltada.
        if (entry && !entry.released) run(entry);
        queued.splice(0).filter(e => !e.released).forEach(commit);
        flush();
        return;
    }
    if (entry) run(entry);
    // Si debajo quedó una entrada soltada, que no sobreviva como atrás muerto.
    setTimeout(flush, 0);
}

function run(entry) {
    const stale = entry.released || (entry.owner !== null && entry.owner !== ownerOf());
    if (stale) { history.back(); return; }
    entry.handler();
}

// Para sub-vistas que se redibujan desde su estado: se llama en cada render
// con "¿está abierta?" y la pila se acomoda sola.
const synced = new Map();

export function syncBack(key, open, onBack) {
    const release = synced.get(key);
    if (open && !release) {
        synced.set(key, pushBack(() => { synced.delete(key); onBack(); }));
    } else if (!open && release) {
        synced.delete(key);
        release();
    }
}

export function clearSynced() {
    synced.forEach(release => release());
    synced.clear();
}

export function _reset() { stack.length = 0; queued = []; traversing = false; synced.clear(); }

window.addEventListener("popstate", onPop);
