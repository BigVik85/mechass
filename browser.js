const localOrigin = "http://localhost:7317";
export const isLocal = [localOrigin, "http://127.0.0.1:7317"].includes(location.origin);
let projectWindow, revision;
let nextRequest = 0;
const pending = new Map();

function browserStorage() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("mechass", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("project");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error("Browser storage is unavailable. Try a regular browser window."));
    });
}

async function storedCatalog(value) {
    const db = await browserStorage();
    try {
        return await new Promise((resolve, reject) => {
            const dbRequest = db.transaction("project", value === undefined ? "readonly" : "readwrite");
            const store = dbRequest.objectStore("project");
            const item = value === undefined ? store.get("catalog") : store.put(value, "catalog");
            dbRequest.oncomplete = () => resolve(item.result);
            dbRequest.onabort = () => reject(new Error("The browser could not save the catalog. Download a copy to keep your changes."));
        });
    } finally { db.close(); }
}

function workspace(catalog) {
    return { catalog: catalog ?? null, folder: "Browser workspace", path: "Saved in this browser", exportFolder: "" };
}

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkCatalog(value) {
    if (value?.schema !== 1 || !isRecord(value.parts) || !isRecord(value.templates) ||
        (value.enemies !== undefined && !isRecord(value.enemies))) throw new Error("Choose a MechAss library.json catalog.");
    return value;
}

function download(name, blob) {
    const url = URL.createObjectURL(blob);
    const anchor = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return name;
}

export function downloadCatalog(catalog) {
    download("library.json", new Blob([JSON.stringify(catalog, null, 2) + "\n"], { type: "application/json" }));
}

function chooseFile() {
    return new Promise(resolve => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json,application/json";
        input.hidden = true;
        const finish = file => { input.remove(); resolve(file); };
        input.addEventListener("change", () => finish(input.files[0]), { once: true });
        input.addEventListener("cancel", () => finish(null), { once: true });
        document.body.append(input);
        input.click();
    });
}

export function localCatalogRequest(action, payload) {
    return new Promise((resolve, reject) => {
        const frame = Object.assign(document.createElement("iframe"), { name: "mechass-catalog-" + (++nextRequest), hidden: true });
        function finish(event) {
            if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.type !== "mechass-local-result") return;
            cleanup();
            if (event.data.error) reject(new Error(event.data.error));
            else resolve(event.data.result);
        }
        function cleanup() {
            clearTimeout(timeout);
            window.removeEventListener("message", finish);
            frame.remove();
        }
        const timeout = setTimeout(() => {
            cleanup();
            reject(new Error("Could not reach the local MechAss connector."));
        }, 8000);
        window.addEventListener("message", finish);
        if (action !== "save") frame.src = "./api/catalog-frame";
        document.body.append(frame);
        if (action !== "save") return;
        const form = Object.assign(document.createElement("form"), {
            method: "POST", action: "./api/catalog-frame", target: frame.name, hidden: true,
        });
        form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "catalog", value: JSON.stringify(payload) }));
        document.body.append(form);
        form.submit();
        form.remove();
    });
}

async function localRequest(action, payload) {
    if (isLocal) return localCatalogRequest(action, payload);
    if (!projectWindow || projectWindow.closed) throw new Error("Reconnect the local game or download the catalog to keep your edits.");
    return new Promise((resolve, reject) => {
        const id = ++nextRequest;
        const timeout = setTimeout(() => {
            pending.delete(id);
            reject(new Error("The local connector did not respond. Open Connect local game again."));
        }, 8000);
        pending.set(id, { resolve, reject, timeout });
        projectWindow.postMessage({ type: "mechass-request", id, action, payload }, localOrigin);
    });
}

window.addEventListener("message", event => {
    if (event.origin !== localOrigin || event.source !== projectWindow) return;
    const message = event.data;
    if (message?.type !== "mechass-response") return;
    const request = pending.get(message.id);
    if (!request) return;
    clearTimeout(request.timeout);
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error));
    else request.resolve(message.result);
});

export function connectProject() {
    projectWindow = window.open(localOrigin + "/connect.html", "mechass-local-project", "popup,width=510,height=330");
    if (!projectWindow) return Promise.reject(new Error("Allow a pop-up to connect your local game."));
    const popup = projectWindow;
    return new Promise((resolve, reject) => {
        function cleanup() {
            window.removeEventListener("message", ready);
            clearInterval(check);
            clearTimeout(timeout);
        }
        async function ready(event) {
            if (event.origin !== localOrigin || event.source !== popup || event.data?.type !== "mechass-ready") return;
            cleanup();
            try { resolve(await loadProject()); } catch (error) { reject(error); }
        }
        const check = setInterval(() => {
            if (!popup.closed) return;
            cleanup();
            reject(new Error("The local connector window closed."));
        }, 300);
        const timeout = setTimeout(() => {
            cleanup();
            reject(new Error("Start the local MechAss connector, then try connecting again."));
        }, 20000);
        window.addEventListener("message", ready);
    });
}

async function loadProject() {
    const result = await localRequest("load");
    revision = result.revision;
    return result;
}

export async function request(action, payload = {}) {
    switch (action) {
        case "load":
            return isLocal ? loadProject() : workspace(await storedCatalog());
        case "save":
            if (isLocal || revision !== undefined) {
                const result = await localRequest("save", { catalog: payload.catalog, revision });
                revision = result.revision;
                return true;
            }
            await storedCatalog(payload.catalog);
            return true;
        case "chooseProject": {
            if (payload.dirty && !confirm("Import another catalog and discard unsaved edits?")) return null;
            const file = await chooseFile();
            if (!file) return null;
            if (file.size > 16000000) throw new Error("The catalog exceeds the supported size.");
            const imported = checkCatalog(JSON.parse(await file.text()));
            if (isLocal) {
                const existing = await loadProject();
                if (existing.catalog && !confirm("Replace the catalog in your local game with the imported file?")) return null;
                await request("save", { catalog: imported });
                return loadProject();
            }
            projectWindow = undefined;
            revision = undefined;
            await storedCatalog(imported);
            return workspace(imported);
        }
        case "export": {
            const name = (payload.name || "sprite").replace(/[\\/:]/g, "-") + ".gif";
            const bytes = Uint8Array.from(atob(payload.gif), character => character.charCodeAt(0));
            return download(name, new Blob([bytes], { type: "image/gif" }));
        }
        default:
            throw new Error("This option is available in the Mac app.");
    }
}
