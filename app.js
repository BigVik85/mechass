import { data } from "./data.js";
import { transparent, frameMillis, ghostOpacity, blank, base64, readArt, writeArt, defaultSize, resized, references, frameCanvas, socketBounds, gifBytes, markers, pixelColor, setPixel, floodFill, migrateTowerSprites, lassoCells, pickUp, stamp, smokeSettings, effectSettings } from "./pixel.js";
import { styles, drawEffect } from "./effects.js";
import { makeScene, drawScene, fireScene } from "./preview.js";

const get = id => document.getElementById(id);
const on = (id, event, handler) => get(id).addEventListener(event, handler);
const hide = (id, hidden) => { get(id).hidden = hidden; };
const native = window.webkit?.messageHandlers?.editor;
const browser = native ? null : await import("./browser.js");
const request = (action, payload = {}) => native ? native.postMessage({ action, ...payload }) : browser.request(action, payload);
const rigNames = { heavy: "Heavy mech", light: "Light mech", tower: "Tower", building: "Building", enemy: "Enemies" };
const pretty = text => text.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
const clone = value => JSON.parse(JSON.stringify(value));
const id = () => Array.from(crypto.getRandomValues(new Uint32Array(3)), v => v.toString(16).padStart(8, "0")).join("");
const initialPart = slot => ({
    name: "New " + pretty(slot), slot, hp: 20, scrap: [0,1], fuel: [0,0],
    elite: { enabled: false, hp: 30, damage: 11, scrap: [0,2], fuel: [0,0] },
    weapon: { damage: 8, type: "Ballistic", effect: "Tracer", color: "#e9ab64", beam_width: 2, muzzle_flash: 5 },
});

let catalog, rig = "heavy", templateId, slot, savedRevision = 0, revision = 0, saving = false;
let tab = "pixels", art, frameIndex = 0, playing = false, ink = 26, tool = "brush", history = [], stroke;
let selection = [], clipboard, gesture, actionEffect = 128;
let selectedAction = null, actionDrag = null;
let referenceFrames, effectShot, previewScene, assemblyBoxes = [], motionStep = -1;
const chosenTemplates = {};
const assemblyCache = new WeakMap();


const collection = () => rig === "enemy" ? catalog.enemies : catalog.templates;
const template = () => catalog && collection()[templateId];
const part = () => rig === "enemy" ? template() : catalog?.parts[template()?.slots?.[slot]];
const target = () => rig === "enemy" ? template()?.frame : template()?.target;
const isWeapon = () => rig === "enemy" || rig === "tower" || slot === "weapon";
const isSingleSprite = () => rig === "building" || rig === "tower";
const isDirty = () => revision !== savedRevision;
window.mechAssHasUnsavedChanges = () => isDirty() || saving;

function status(message, error = false) {
    get("status").textContent = message;
    get("status").classList.toggle("error", error);
    get("status").title = message;
}

function change() {
    ++revision;
    get("save").disabled = saving;
    status("Unsaved changes");
}

function options(element, entries, value) {
    element.replaceChildren(...entries.map(([key, label]) => {
        const option = new Option(label, key);
        option.selected = key === value;
        return option;
    }));
}

function compatible(candidate) {
    return candidate.slot === slot || (candidate.slot?.startsWith("leg") && slot.startsWith("leg"));
}

function paintSocketList() {
    const sockets = Object.keys(socketBounds(rig, target()));
    get("sockets").replaceChildren(...sockets.map(key => {
        const definition = catalog.parts[template()?.slots?.[key]];
        const button = document.createElement("button");
        button.className = "socket";
        if (key === slot) button.setAttribute("aria-current", "true");
        const marker = document.createElement("b");
        if (definition?.pixel_art) marker.className = "drawn";
        const title = document.createElement("span");
        title.textContent = pretty(key);
        const name = document.createElement("small");
        name.textContent = definition?.name ?? "Empty";
        button.append(marker, title, name);
        button.addEventListener("click", () => selectSocket(key));
        return button;
    }));
}

function loadProject(result) {
    // WebKit can share object references between identical native dictionaries.
    catalog = result.catalog ? clone(result.catalog) : {schema: 1, parts: {}, templates: {}, enemies: {}};
    catalog.enemies ??= {};
    get("project-path").textContent = result.folder;
    get("project-path").title = result.path;
    get("export-folder").title = result.exportFolder || "Use the project folder for GIFs";
    revision = savedRevision = 0;
    for (const key of Object.keys(chosenTemplates)) delete chosenTemplates[key];
    hide("workspace", false);
    hide("no-project", true);
    get("save").disabled = true;
    const migrations = migrateTowerSprites(catalog, id);
    selectRig("heavy");
    if (migrations) {
        change();
        status("Tower sprites combined. Save changes to use them in the game.");
    } else status("Catalog ready");
}

function selectRig(key) {
    rig = key;
    get("rig").value = key;
    const matches = assetsForRig();
    selectTemplate(Object.hasOwn(collection(),chosenTemplates[rig]) ? chosenTemplates[rig] : matches[0]?.[0]);
}

function assetsForRig() {
    return Object.entries(collection()).filter(([, value]) => rig === "enemy" || value.rig === rig);
}

function selectTemplate(key) {
    templateId = chosenTemplates[rig] = key;
    const asset = template();
    const enemy = rig === "enemy";
    const building = rig === "building";
    const singleSprite = isSingleSprite();
    const assetType = enemy ? "Enemy" : building ? "Building" : rig === "tower" ? "Tower" : "Assembly";
    refreshTemplateNames();
    get("asset-label").textContent = assetType;
    get("new-template").title = "Create " + (singleSprite ? "a " : "an ") + assetType.toLowerCase();
    get("template-name").setAttribute("aria-label", assetType + " name");
    get("template-name").value = asset?.name ?? "";
    get("template-name").disabled = !asset;
    get("enabled").checked = asset?.enabled === true;
    get("enabled").disabled = !asset;
    hide("enabled-row", rig === "heavy" || rig === "light");
    get("stats-heading").textContent = enemy ? "Enemy stats" : rig === "tower" ? "Tower stats" : "Part stats";
    get("new-part").disabled = !asset;
    get("new-part").textContent = singleSprite ? "New Sprite" : "New";
    get("part-label").textContent = singleSprite ? assetType + " Sprite" : "Part";
    get("part").disabled = !asset;
    hide("part-controls", enemy);
    hide("slot-section", enemy || singleSprite || !asset);
    hide("assembly-tab", enemy || singleSprite);
    if (enemy || singleSprite) tab = "pixels";
    const entries = enemy ? [["light","Light"], ["heavy","Heavy"]] : rig === "tower" ? data.towerTargets.map(key => [key, pretty(key)]) :
        Object.entries(data.buildings).map(([key, definition]) => [key, definition.name]);
    hide("target-row", !asset || (!enemy && rig !== "tower" && rig !== "building"));
    get("target-label").textContent = enemy ? "Wave class" : "Game asset";
    options(get("target"), entries, target());
    if (!Object.hasOwn(socketBounds(rig, target()), slot ?? "")) slot = Object.keys(socketBounds(rig, target()))[0];
    selectSocket(slot);
}

function refreshTemplateNames() {
    const matches = assetsForRig();
    const kind = rig === "enemy" ? "enemy" : isSingleSprite() ? rig : "assembly";
    const empty = { enemy: "No enemies", building: "No buildings", tower: "No towers", assembly: "No assemblies" };
    options(get("template"), matches.length ? matches.map(([key, value]) => [key, value.name || ("Untitled " + kind)]) : [["", empty[kind]]], templateId ?? "");
    get("template").disabled = !matches.length;
}

function refreshPartNames() {
    const building = isSingleSprite();
    const matches = Object.entries(catalog.parts).filter(([, value]) => compatible(value));
    options(get("part"), [["", building ? "No Sprite" : "Empty socket"],
        ...matches.map(([key, value]) => [key, value.name || (building ? "Untitled sprite" : "Untitled part")])],
        template()?.slots?.[slot] ?? "");
}

function selectSocket(socket) {
    slot = socket;
    frameIndex = 0;
    history = [];
    referenceFrames = null;
    playing = false;
    stroke = null;
    resetSelection();
    effectShot = null;
    get("show-reference").checked = false;
    const currentPart = part();
    const [width, height] = defaultSize(rig, target(), slot);
    const canDraw = currentPart || (isSingleSprite() && template());
    art = canDraw ? (readArt(currentPart?.pixel_art) ?? { width, height,
        frames: [blank(width,height), blank(width,height)],
        action_frames: [blank(width,height), blank(width,height)], action_overrides: [{}, {}] }) : null;
    refreshPartNames();
    fillInspector(currentPart);
    paintSocketList();
    updateHeading();
    setTab(tab);
    drawWeaponPreview();
}

function updateHeading() {
    const singleSprite = isSingleSprite();
    get("context").textContent = rig === "enemy" ? "Enemies" : singleSprite ? rigNames[rig] + "s" : rigNames[rig] + " / " + pretty(slot);
    get("current-heading").textContent = (singleSprite ? part()?.name || template()?.name : part()?.name) ||
        (part() ? "Untitled part" : "Artwork");
}

function setTab(mode) {
    tab = mode;
    get("preview-asset").disabled = !art && !Object.keys(template()?.slots ?? {}).length;
    get("pixels-tab").setAttribute("aria-pressed", mode === "pixels");
    get("assembly-tab").setAttribute("aria-pressed", mode === "assembly");
    hide("no-part", mode !== "pixels" || !!art);
    get("empty-label").textContent = !template() ? (rig === "enemy" ? "No enemies yet." : rig === "building" ? "No buildings yet." : rig === "tower" ? "No towers yet." : "No assemblies yet.") : "This socket is empty.";
    get("create-empty").textContent = !template() ? (rig === "enemy" ? "Create enemy" : rig === "building" ? "Create building" : rig === "tower" ? "Create tower" : "Create assembly") : "Create part";
    hide("pixel-pane", mode !== "pixels" || !art);
    hide("assembly-pane", mode !== "assembly" || !template());
    if (mode === "assembly") { resetSelection(); drawAssembly(); }
    else if (art) refreshEditor();
}

function fillInspector(current) {
    hide("part-name-row", !current);
    hide("part-details", !current);
    if (!current) return;
    get("part-name").value = current.name;
    hide("stats", rig === "building");
    hide("weapon", !isWeapon());
    get("damage-type").lastElementChild.hidden = rig !== "enemy";
    if (rig === "building") return;
    const defaults = initialPart(slot);
    current.elite ??= defaults.elite;
    current.weapon ??= rig === "tower" ? defaultTowerWeapon() : defaults.weapon;
    fieldSet("base-fields", current, false);
    fieldSet("elite-fields", current.elite, true);
    get("elite").checked = current.elite.enabled === true;
    hide("elite-fields", !current.elite.enabled);
    if (!isWeapon()) return;
    get("damage-type").value = styles[current.weapon.type] ? current.weapon.type : "Ballistic";
    refreshEffects();
}

function fieldSet(containerId, values, elite) {
    const fields = get(containerId);
    fields.replaceChildren();
    function numeric(label, value, min, max, assign, help) {
        const container = document.createElement("label");
        container.className = "field";
        container.title = help;
        const caption = document.createElement("span");
        caption.textContent = label;
        const input = document.createElement("input");
        input.type = "number";
        input.min = min;
        input.step = "1";
        input.max = max;
        input.value = value;
        input.addEventListener("change", () => {
            if (!Number.isFinite(input.valueAsNumber)) { input.value = value; return; }
            value = Math.max(min, Math.min(max, Math.round(input.valueAsNumber)));
            input.value = value;
            assign(value);
            change();
        });
        container.append(caption, input);
        fields.append(container);
    }
    numeric(elite ? "Elite HP" : "Base HP", values.hp ?? 20, 1, 9999, v => { values.hp = v; }, "Hit points for this part.");
    if (isWeapon()) {
        const weapon = elite ? values : values.weapon;
        numeric(elite ? "Elite damage" : "Base damage", weapon.damage ?? values.weapon?.damage ?? part().weapon.damage,
            0, 250, v => { weapon.damage = v; }, "Damage dealt per hit.");
    }
    if (rig === "enemy" && !elite) {
        numeric("Move speed", values.speed, 1, 300, v => { values.speed = v; }, "World units traveled per second.");
        numeric("Attack range", values.range, 1, 1000, v => { values.range = v; }, "Distance from the wall at which the enemy starts attacking.");
        numeric("Attack interval (ms)", values.interval_ms, 100, 10000, v => { values.interval_ms = v; }, "Milliseconds between attacks.");
    }
    for (const material of ["scrap", "fuel"]) {
        for (const [index, endpoint] of ["min", "max"].entries()) {
            numeric(pretty(material) + " " + endpoint, values[material]?.[index] ?? 0, 0, 999, v => {
                values[material] ??= [0,0];
                values[material][index] = v;
            }, "Drop range for this part when it survives a battle.");
        }
    }
}

function refreshEffects() {
    const weapon = part().weapon;
    const type = get("damage-type").value;
    const choices = styles[type];
    options(get("effect"), choices.map(style => [style, style]), choices.includes(weapon.effect) ? weapon.effect : choices[0]);
    const enabled = get("effect").value !== "None";
    hide("color-row", !enabled);
    hide("strength-row", !enabled);
    get("fire").disabled = !enabled;
    get("effect-color").value = /^#[0-9a-f]{6}$/i.test(weapon.color) ? weapon.color : "#e9ab64";
    const laser = type === "Laser";
    get("strength-name").textContent = laser ? "Beam width" : "Muzzle flash";
    get("strength").min = laser ? 1 : 0;
    get("strength").max = laser ? 64 : 40;
    get("strength").value = laser ? weapon.beam_width ?? 2 : weapon.muzzle_flash ?? 5;
    get("strength-value").value = get("strength").value;
    if (!enabled) { effectShot = null; drawWeaponPreview(); }
}

function drawWeaponPreview(now) {
    const ctx = get("effect-preview").getContext("2d");
    ctx.fillStyle = "#141a16";
    ctx.fillRect(0,0,270,78);
    ctx.fillStyle = "#2c392b";
    for (let x = 0; x < 270; x += 12) ctx.fillRect(x,39,4,1);
    ctx.fillStyle = "#6b785c";
    ctx.fillRect(16, 33, 14, 12);
    ctx.fillRect(30, 36, 4, 6);
    if (!effectShot) return;
    const progress = (now - effectShot.start) / 550;
    if (progress >= 1) { effectShot = null; return; }
    if (Number.isFinite(progress)) drawEffect(ctx, effectShot.style, progress, effectShot.seed);
}

function previewAssemblyAvailable() {
    return rig === "heavy" || rig === "light";
}

function preparePreview() {
    const assembly = previewAssemblyAvailable() && get("preview-scope").value === "assembly";
    const bounds = socketBounds(rig, target());
    let layers, weapon;
    if (assembly) {
        const sockets = Object.keys(bounds).sort((a,b) => Number(!a.startsWith("leg")) - Number(!b.startsWith("leg")));
        layers = sockets.map(key => {
            const definition = catalog.parts[template()?.slots?.[key]];
            return { bounds: bounds[key], art: key === slot ? art : readArt(definition?.pixel_art), weapon: key === "weapon" };
        });
        weapon = catalog.parts[template()?.slots?.weapon]?.weapon;
    } else {
        const [, , width, height] = bounds[slot];
        layers = [{ bounds: [0,0,width,height], art, weapon: isWeapon() }];
        weapon = isWeapon() ? part()?.weapon : null;
    }
    previewScene = makeScene(layers, weapon);
    get("asset-preview-title").textContent = (assembly || isSingleSprite() ? template()?.name : part()?.name) || "Asset preview";
    get("preview-auto").disabled = !previewScene.canFire;
    get("preview-fire").disabled = !previewScene.canFire;
    hide("preview-anchors-row", !previewScene.hasAnchors);
    hide("preview-hp-row", !previewScene.hasDamageEffects);
}

function openPreview() {
    const assembly = previewAssemblyAvailable();
    const scope = get("preview-scope");
    scope.value = assembly && (!art || tab === "assembly") ? "assembly" : "part";
    scope.querySelector('[value="part"]').disabled = !art;
    hide("preview-scope", !assembly || !art);
    get("preview-hp").value = 100;
    get("preview-hp-value").value = "100%";
    preparePreview();
    get("asset-preview").showModal();
}

function defaultTowerWeapon() {
    const [damage, color, type, effect] = {
        bolt: [10,"#b7e9eb","Ballistic","Tracer"],
        fire: [21,"#ff9a51","Ballistic","Scatter"],
        piercer: [15,"#a6b0fa","Laser","Beam"],
        mortar: [17,"#e0c58e","Ballistic","Explosive"],
        missile: [16,"#b4dbf8","Ballistic","Explosive"],
    }[target()] ?? [10,"#b7e9eb","Ballistic","Tracer"];
    return { ...initialPart("sprite").weapon, damage, color, type, effect };
}

function attachNewPart() {
    const key = id();
    const definition = initialPart(slot);
    if (isSingleSprite()) definition.name = template().name.trim() || "New sprite";
    if (rig === "tower") {
        const weapon = part()?.weapon ?? catalog.parts[template().slots.weapon]?.weapon;
        definition.weapon = weapon ? clone(weapon) : defaultTowerWeapon();
    }
    catalog.parts[key] = definition;
    template().slots[slot] = key;
    return definition;
}

function addPart() {
    attachNewPart();
    tab = "pixels";
    change();
    selectSocket(slot);
    get("part-name").focus();
    get("part-name").select();
}

function addTemplate() {
    const key = id();
    const enemy = rig === "enemy";
    const draft = enemy
        ? {...initialPart("enemy"), name: "New enemy", frame: "light", speed: 100, range: 164, interval_ms: 1350,
            hp: 31, scrap: [0,3], fuel: [0,0], elite: {enabled:false,hp:45,damage:7,scrap:[0,3],fuel:[1,3]},
            weapon: {...initialPart("enemy").weapon, damage: 5}, enabled: false}
        : {name: "New " + rigNames[rig].toLowerCase(), rig, enabled: false, target: rig === "building" ? "market" : "bolt", slots: {}};
    if (enemy) delete draft.slot;
    collection()[key] = draft;
    change();
    selectTemplate(key);
    get("template-name").focus();
    get("template-name").select();
}

function remember() {
    history.push({ art: { ...art, frames: art.frames.map(f => f.slice()), action_frames: art.action_frames.map(f => f.slice()),
        action_overrides: art.action_overrides.map(row => ({ ...row })) }, frameIndex });
    if (history.length > 40) history.shift();
    get("undo").disabled = false;
}

function commitArt() {
    const newSprite = isSingleSprite() && !part();
    const currentPart = newSprite ? attachNewPart() : part();
    const wasBlank = !currentPart.pixel_art;
    currentPart.pixel_art = writeArt(art);
    if (newSprite) {
        refreshPartNames();
        fillInspector(currentPart);
        updateHeading();
    }
    if (wasBlank && rig !== "enemy") paintSocketList();
    change();
}

function refreshEditor() {
    const normal = defaultSize(rig, target(), slot);
    const double = normal.map(n => n * 2);
    const current = [art.width, art.height].join("x");
    const sizes = [["default","Default · " + normal.join(" × ")], ["double","Double · " + double.join(" × ")]];
    let choice = current === normal.join("x") ? "default" : "double";
    if (current !== normal.join("x") && current !== double.join("x")) {
        sizes.push(["saved", "Saved size · " + [art.width, art.height].join(" × ")]);
        choice = "saved";
    }
    options(get("canvas-size"), sizes, choice);
    get("frames").replaceChildren(...art.frames.map((_, index) => {
        const button = document.createElement("button");
        button.textContent = String(index + 1);
        button.setAttribute("aria-pressed", index === frameIndex);
        button.title = "Edit frame " + (index + 1);
        button.onclick = () => { resetSelection(); frameIndex = index; playing = false; refreshEditor(); };
        return button;
    }));
    get("duplicate").disabled = art.frames.length >= 5;
    get("remove").disabled = art.frames.length <= 2;
    get("undo").disabled = !history.length;
    const playLabel = playing ? "Stop animation" : "Play animation";
    get("play").title = playLabel;
    get("play").setAttribute("aria-label", playLabel);
    get("play-icon").setAttribute("href", playing ? "#icon-stop" : "#icon-play");
    get("timing").textContent = art.frames.length + " frames · " + frameMillis + " ms per frame";
    hide("reference", !get("show-reference").checked);
    if (get("show-reference").checked) referenceFrames = references(rig, target(), slot, art.width, art.height);
    refreshActionControls();
    updateTools();
    drawPixels();
}

function drawPixels(step = 0) {
    if (!art || tab !== "pixels" || get("pixel-pane").hidden) return;
    const canvas = get("canvas"), pad = canvas.parentElement;
    const unit = Math.max(1, Math.floor(Math.min((pad.clientWidth - 14) / art.width, (pad.clientHeight - 14) / art.height)));
    canvas.width = art.width * unit;
    canvas.height = art.height * unit;
    const ctx = canvas.getContext("2d");
    const index = playing ? step % art.frames.length : frameIndex;
    const { frame, actions, cells: highlights } = !playing && gesture?.patch ? selectionPreview() :
        { frame: art.frames[index], actions: art.action_frames[index], cells: playing ? [] : selection };
    const ghost = !playing && get("show-ghost").checked ? art.frames[(frameIndex + art.frames.length - 1) % art.frames.length] : null;
    frame.forEach((value, i) => {
        const x = i % art.width, y = Math.floor(i / art.width);
        ctx.fillStyle = value === transparent ? ((x+y)%2 ? "#313a30" : "#283128") : "#" + pixelColor(value);
        ctx.fillRect(x * unit, y * unit, unit, unit);
        if (value === transparent && ghost && ghost[i] !== transparent) {
            ctx.globalAlpha = ghostOpacity;
            ctx.fillStyle = "#" + pixelColor(ghost[i]);
            ctx.fillRect(x * unit, y * unit, unit, unit);
            ctx.globalAlpha = 1;
        }
        const marker = markers[actions[i]];
        if (marker) {
            ctx.fillStyle = "#00ff0040";
            ctx.fillRect(x * unit, y * unit, unit, unit);
            ctx.strokeStyle = "#00ff00";
            if (unit >= 5) ctx.strokeRect(x * unit + .5, y * unit + .5, unit - 1, unit - 1);
            if (unit >= 11) {
                ctx.fillStyle = "#bfffaf";
                ctx.font = "bold " + Math.floor(unit * (unit >= 24 ? 0.33 : 0.55)) + "px sans-serif";
                ctx.textAlign = "right";
                ctx.textBaseline = "top";
                ctx.fillText(marker.glyph ?? (unit >= 24 ? marker.name : marker.name[0]), (x + 1) * unit - 2, y * unit + 2);
            }
        }
    });
    if (unit >= 7) {
        ctx.fillStyle = "#141a1644";
        for (let x = unit; x < canvas.width; x += unit) ctx.fillRect(x,0,1,canvas.height);
        for (let y = unit; y < canvas.height; y += unit) ctx.fillRect(0,y,canvas.width,1);
    }
    ctx.fillStyle = "#b4cf833d";
    for (const [x, y] of highlights) ctx.fillRect(x * unit, y * unit, unit, unit);
    if (!playing && selectedAction !== null) {
        const cell = actionDrag ?? selectedAction;
        const x = (cell % art.width) * unit, y = Math.floor(cell / art.width) * unit;
        ctx.strokeStyle = "#ffda85";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, Math.max(1, unit - 2), Math.max(1, unit - 2));
    }
    if (gesture?.type === "lasso") {
        ctx.beginPath();
        gesture.points.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"]((x + 0.5) * unit, (y + 0.5) * unit));
        ctx.closePath();
        ctx.strokeStyle = "#e9f4b7";
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
    }
    if (!get("reference").hidden && referenceFrames) {
        const reference = get("reference-canvas");
        reference.width = art.width;
        reference.height = art.height;
        reference.getContext("2d").drawImage(frameCanvas(referenceFrames[step % referenceFrames.length], art.width, art.height), 0, 0);
    }
}

function drawAssembly(step = 0) {
    if (!template() || tab !== "assembly") return;
    const canvas = get("assembly");
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    if (!canvas.width || !canvas.height) return;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#141a16";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = "#2a362a";
    for (let x = 8; x < canvas.width; x += 16) for (let y = 8; y < canvas.height; y += 16) ctx.fillRect(x,y,1,1);
    const sockets = Object.entries(socketBounds(rig, target()));
    const left = Math.min(...sockets.map(([, b]) => b[0])), top = Math.min(...sockets.map(([,b]) => b[1]));
    const right = Math.max(...sockets.map(([,b]) => b[0]+b[2])), bottom = Math.max(...sockets.map(([,b]) => b[1]+b[3]));
    const scale = Math.min((canvas.width - 56) / (right - left), (canvas.height - 54) / (bottom - top));
    const originX = (canvas.width - (right + left) * scale) / 2;
    const originY = (canvas.height - (bottom + top) * scale) / 2;
    assemblyBoxes = [];
    sockets.sort(([a],[b]) => Number(!a.startsWith("leg")) - Number(!b.startsWith("leg")));
    for (const [key, [bx,by,bw,bh]] of sockets) {
        const [x,y,w,h] = [originX + bx * scale, originY + by * scale, bw * scale, bh * scale];
        assemblyBoxes.push({key,x,y,w,h});
        const definition = catalog.parts[template()?.slots?.[key]];
        if (definition) {
            let item = definition.pixel_art && assemblyCache.get(definition.pixel_art);
            if (!item && definition.pixel_art) {
                const decoded = readArt(definition.pixel_art);
                if (decoded) {
                    item = decoded.frames.map(frame => frameCanvas(frame, decoded.width, decoded.height));
                    assemblyCache.set(definition.pixel_art, item);
                }
            }
            if (item) ctx.drawImage(item[step % item.length], x,y,w,h);
        }
        ctx.strokeStyle = key === slot ? "#b4cf83" : "#62765c";
        ctx.lineWidth = key === slot ? 2 : 1;
        ctx.strokeRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h));
        ctx.fillStyle = "#e7e8d9";
        ctx.font = "11px -apple-system";
        ctx.fillText(pretty(key),x+4,y+12,Math.max(1,w-8));
    }
}

function cursor(event) {
    const rectangle = get("canvas").getBoundingClientRect();
    const x = Math.floor((event.clientX - rectangle.left) / rectangle.width * art.width);
    const y = Math.floor((event.clientY - rectangle.top) / rectangle.height * art.height);
    return [Math.max(0, Math.min(art.width-1, x)), Math.max(0, Math.min(art.height-1, y))];
}

function resetSelection() {
    selection = [];
    gesture = null;
    selectedAction = null;
    actionDrag = null;
}

function clearCells(frame, cells) {
    for (const [x, y] of cells) frame[y * art.width + x] = transparent;
}

function fitPatch(patch, [x, y]) {
    return [Math.max(0, Math.min(art.width - patch.width, x)), Math.max(0, Math.min(art.height - patch.height, y))];
}

function copyPixels() {
    if (!selection.length || gesture || playing) return false;
    clipboard = pickUp(art.frames[frameIndex], art.width, selection, art.action_frames[frameIndex], art.action_overrides[frameIndex]);
    updateTools();
    status("Selection copied.");
    return true;
}

function pastePixels() {
    if (!clipboard) return false;
    resetSelection();
    playing = false;
    tool = "lasso";
    const position = fitPatch(clipboard, clipboard.origin);
    gesture = { type: "paste", patch: clipboard, position };
    refreshEditor();
    status("Move the pointer, then click to place the pixels. Enter places them and Escape cancels.");
    return true;
}

function selectionPreview() {
    const { type, patch, position } = gesture;
    const frame = art.frames[frameIndex].slice();
    const actions = art.action_frames[frameIndex].slice();
    const overrides = { ...art.action_overrides[frameIndex] };
    if (type === "move") {
        clearCells(frame, selection);
        clearCells(actions, selection);
        for (const [x, y] of selection) delete overrides[y * art.width + x];
    }
    const cells = stamp(frame, art.width, art.height, patch, position, actions, overrides);
    return { frame, actions, cells, overrides };
}

function placeSelection() {
    const { frame, actions, cells, overrides } = selectionPreview();
    selection = cells;
    gesture = null;
    if (frame.some((value, i) => value !== art.frames[frameIndex][i] || actions[i] !== art.action_frames[frameIndex][i]) ||
        JSON.stringify(overrides) !== JSON.stringify(art.action_overrides[frameIndex])) {
        remember();
        art.frames[frameIndex] = frame;
        art.action_frames[frameIndex] = actions;
        art.action_overrides[frameIndex] = overrides;
        commitArt();
    }
    updateTools();
    drawPixels();
}

function trackSelection(cell) {
    if (gesture.type === "lasso") {
        const [lastX, lastY] = gesture.points.at(-1);
        if (cell[0] !== lastX || cell[1] !== lastY) gesture.points.push(cell);
    } else {
        const offset = gesture.offset ?? [Math.floor(gesture.patch.width / 2), Math.floor(gesture.patch.height / 2)];
        gesture.position = fitPatch(gesture.patch, [cell[0] - offset[0], cell[1] - offset[1]]);
    }
    drawPixels();
}

function finishGesture(event) {
    if (!gesture || gesture.type === "paste") return;
    if (event.type !== "pointerup") {
        resetSelection();
    } else {
        trackSelection(cursor(event));
        if (gesture.type === "move") { placeSelection(); return; }
        selection = lassoCells(gesture.points);
        gesture = null;
        status("Drag inside the selection to move it, or copy it to another frame.");
    }
    updateTools();
    drawPixels();
}

function brushTo(cell) {
    const [x, y] = cell, [previousX, previousY] = stroke.last;
    const steps = Math.max(1, Math.abs(x - previousX), Math.abs(y - previousY));
    const frame = (stroke.onActions ? art.action_frames : art.frames)[frameIndex];
    for (let step = 0; step <= steps; ++step) {
        const cx = Math.round(previousX + (x-previousX) * step / steps);
        const cy = Math.round(previousY + (y-previousY) * step / steps);
        const index = cy * art.width + cx;
        if (setPixel(frame, index, stroke.color)) {
            if (stroke.onActions) delete art.action_overrides[frameIndex][index];
            stroke.changed = true;
        }
    }
    stroke.last = cell;
    drawPixels();
}

function endStroke() {
    if (!stroke) return;
    if (stroke.changed) commitArt();
    else history.pop();
    stroke = null;
    get("undo").disabled = !history.length;
}

function pickInk(index) {
    if (markers[index]) {
        actionEffect = index;
        switchTool("action");
        refreshActionControls();
        return;
    }
    ink = index;
    switchTool(tool === "fill" ? "fill" : "brush");
}

function markerOverride() {
    return selectedAction === null ? undefined : art.action_overrides[frameIndex][selectedAction];
}

function selectAction(index) {
    selectedAction = markers[art.action_frames[frameIndex][index]] ? index : null;
    if (selectedAction !== null) actionEffect = art.action_frames[frameIndex][index];
    refreshActionControls();
    updateTools();
    drawPixels();
}

function removeAction() {
    if (selectedAction === null) return;
    remember();
    art.action_frames[frameIndex][selectedAction] = transparent;
    delete art.action_overrides[frameIndex][selectedAction];
    commitArt();
    selectAction(null);
}

function finishActionDrag(event) {
    actionDrag = null;
    if (event.type === "pointerup" && selectedAction !== null) {
        const [x,y] = cursor(event), next = y * art.width + x;
        if (next !== selectedAction) {
            const frame = art.action_frames[frameIndex];
            if (frame[next] !== transparent) {
                status("That cell already has an ACT marker.");
            } else {
                remember();
                const overrides = art.action_overrides[frameIndex];
                frame[next] = frame[selectedAction];
                frame[selectedAction] = transparent;
                if (overrides[selectedAction]) overrides[next] = overrides[selectedAction];
                delete overrides[selectedAction];
                commitArt();
                selectAction(next);
            }
        }
    }
    drawPixels();
}

function refreshActionControls() {
    const selecting = tool === "edit-action";
    const show = !selecting || selectedAction !== null;
    const override = markerOverride();
    get("action-effect").value = String(actionEffect);
    get("action-effect").disabled = !show;
    hide("selected-action", selectedAction === null);
    hide("remove-action", selectedAction === null);
    if (selectedAction !== null) {
        get("selected-action").value = "Marker at " + (selectedAction % art.width + 1) + ", " + (Math.floor(selectedAction / art.width) + 1);
    }
    hide("smoke-tools", !show || actionEffect !== 129);
    const smoke = smokeSettings(art?.action_settings, override);
    get("smoke-color").value = smoke.color;
    get("smoke-opacity").value = smoke.opacity;
    get("smoke-opacity-value").value = smoke.opacity + "%";
    const marker = markers[actionEffect];
    hide("action-effect-tools", !show || !marker.defaults);
    if (!marker.defaults) return;
    const effect = effectSettings(actionEffect, art?.action_settings, override);
    hide("act-threshold-row", effect.threshold === undefined);
    for (const [field, value] of Object.entries(effect)) {
        get("act-" + field).value = value;
        if (field !== "color") updateEffectLabel(field);
    }
}

function updateActionField(field, value) {
    const key = markers[actionEffect].settings;
    const previous = actionEffect === 129 ? smokeSettings(art.action_settings, markerOverride()) :
        effectSettings(actionEffect, art.action_settings, markerOverride());
    if (previous[field] === value) return;
    remember();
    if (selectedAction !== null) {
        art.action_overrides[frameIndex][selectedAction] = { ...markerOverride(), [field]: value };
    } else {
        art.action_settings = { ...art.action_settings, [key]: { ...art.action_settings?.[key], [field]: value } };
    }
    commitArt();
}

function updateEffectLabel(field) {
    get("act-" + field + "-value").value = get("act-" + field).value + (field === "size" ? "" : "%");
}

function switchTool(mode) {
    resetSelection();
    tool = mode;
    refreshActionControls();
    updateTools();
    drawPixels();
}

function updateTools() {
    for (const mode of ["brush", "eraser", "fill", "lasso"]) get(mode).setAttribute("aria-pressed", tool === mode);
    get("action-brush").setAttribute("aria-pressed", tool === "action");
    get("edit-action").setAttribute("aria-pressed", tool === "edit-action");
    get("ink").value = tool === "edit-action" ? (selectedAction === null ? "Select an ACT marker" : markers[actionEffect].label) : tool === "action" ? "ACT · " + markers[actionEffect].name :
        data.ramps[ink >> 4] + " " + ((ink & 15) + 1) + " · #" + pixelColor(ink);
    for (const button of get("palette").children) {
        button.setAttribute("aria-pressed", (tool === "brush" || tool === "fill") && Number(button.dataset.index) === ink);
    }
    get("copy-pixels").disabled = playing || !selection.length || !!gesture;
    get("paste-pixels").disabled = !clipboard;
}

function validate() {
    for (const value of Object.values(catalog.templates)) {
        if (!value.name?.trim()) throw Error("Give each assembly a name before saving.");
    }
    for (const value of [...Object.values(catalog.parts), ...Object.values(catalog.enemies)]) {
        if (!value.name?.trim()) throw Error("Give each part a name before saving.");
        if (value.pixel_art && !readArt(value.pixel_art)) throw Error(value.name + " has invalid pixel frame data.");
        if (value.slot === "building") continue;
        for (const stats of [value, ...(value.elite?.enabled ? [value.elite] : [])]) {
            for (const material of ["scrap","fuel"]) {
                const [min, max] = stats[material] ?? [0,0];
                if (min > max) throw Error(value.name + " · " + pretty(material) + " minimum exceeds maximum.");
            }
        }
    }
}

async function save() {
    if (!catalog || saving || !isDirty()) return;
    try {
        validate();
        saving = true;
        get("save").disabled = true;
        const written = revision;
        await request("save", { catalog: clone(catalog) });
        savedRevision = written;
        status(isDirty() ? "Unsaved changes" : "Catalog saved");
    } catch (error) { status(error.message ?? String(error), true); }
    finally { saving = false; get("save").disabled = !isDirty(); }
}

async function open() {
    if (saving) return;
    try {
        const result = await request("chooseProject", { dirty: isDirty() });
        if (result) loadProject(result);
    } catch (error) { status(error.message ?? String(error), true); }
}

async function exportArt() {
    try {
        const filename = await request("export", { name: part()?.name || template()?.name, gif: base64(gifBytes(art)) });
        if (filename) status("Exported " + filename);
    } catch (error) { status(error.message ?? String(error), true); }
}

if (browser) {
    get("open-project").textContent = "Import catalog…";
    hide("export-folder", true);
    hide("download-catalog", false);
    hide("connect-project", browser.isLocal);
    on("download-catalog", "click", () => {
        try {
            validate();
            browser.downloadCatalog(catalog);
            status("Catalog downloaded");
        } catch (error) { status(error.message ?? String(error), true); }
    });
    on("connect-project", "click", async () => {
        if (saving || (isDirty() && !confirm("Open your development project and discard unsaved browser edits?"))) return;
        try {
            loadProject(await browser.connectProject());
        } catch (error) { status(error.message ?? String(error), true); }
    });
    window.addEventListener("beforeunload", event => {
        if (isDirty() || saving) { event.preventDefault(); event.returnValue = ""; }
    });
    window.addEventListener("keydown", event => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            save();
        }
    });
}

on("open-project","click",open);
on("empty-open","click",open);
window.addEventListener("open-project",open);
window.addEventListener("save-changes",save);
on("save","click",save);
on("export-folder","click",async () => {
    try {
        const folder = await request("chooseExportFolder");
        if (folder) { get("export-folder").title = folder; status("GIF folder · " + folder); }
    } catch (error) { status(error.message ?? String(error), true); }
});
on("rig","change",e => selectRig(e.target.value));
on("template","change",e => selectTemplate(e.target.value));
on("new-template","click",addTemplate);
on("template-name","input",e => { template().name = e.target.value; refreshTemplateNames(); change(); });
on("target","change",e => { template()[rig === "enemy" ? "frame" : "target"] = e.target.value; change(); selectSocket(slot); });
on("enabled","change",e => { template().enabled = e.target.checked; change(); });
on("part","change",e => {
    if (e.target.value) template().slots[slot] = e.target.value;
    else if (rig === "tower") template().slots[slot] = "";
    else delete template().slots[slot];
    change();
    selectSocket(slot);
});
on("new-part","click",addPart);
on("create-empty","click",() => template() ? addPart() : addTemplate());
on("part-name","input",e => {
    part().name = e.target.value;
    get("part").selectedOptions[0].textContent = e.target.value || (isSingleSprite() ? "Untitled sprite" : "Untitled part");
    paintSocketList();
    updateHeading();
    change();
});
on("elite","change",e => { part().elite.enabled = e.target.checked; hide("elite-fields", !e.target.checked); change(); });
on("damage-type","change",e => {
    const weapon = part().weapon;
    weapon.type = e.target.value;
    if (!styles[weapon.type].includes(weapon.effect)) weapon.effect = styles[weapon.type][0];
    refreshEffects();
    change();
});
on("effect","change",e => { part().weapon.effect = e.target.value; refreshEffects(); change(); });
on("effect-color","input",e => { part().weapon.color = e.target.value; change(); });
on("strength","input",e => {
    const field = part().weapon.type === "Laser" ? "beam_width" : "muzzle_flash";
    part().weapon[field] = Number(e.target.value);
    get("strength-value").value = e.target.value;
    change();
});
on("fire","click",() => {
    const weapon = part().weapon;
    effectShot = { start: performance.now(), style: { ...weapon, effect: get("effect").value }, seed: (Math.random()*1e8)|0 };
});
on("preview-asset", "click", openPreview);
on("preview-scope", "change", preparePreview);
on("preview-hp", "input", event => { get("preview-hp-value").value = event.target.value + "%"; });
on("preview-fire", "click", () => fireScene(previewScene, performance.now()));
on("asset-preview", "close", () => { previewScene = null; });
on("pixels-tab","click",() => setTab("pixels"));
on("assembly-tab","click",() => setTab("assembly"));
on("assembly","click",e => {
    const box = assemblyBoxes.filter(({x,y,w,h}) => e.offsetX >= x && e.offsetX <= x+w && e.offsetY >= y && e.offsetY <= y+h)
        .sort((a,b) => a.w*a.h - b.w*b.h)[0];
    if (box) selectSocket(box.key);
});
for (const mode of ["brush", "eraser", "fill", "lasso"]) on(mode, "click", () => switchTool(mode));
options(get("action-effect"), Object.entries(markers).map(([id, effect]) => [id, effect.label]), String(actionEffect));
on("action-brush", "click", () => { pickInk(actionEffect); status(markers[actionEffect].help); });
on("edit-action", "click", () => { switchTool("edit-action"); status("Click an ACT marker to edit it or drag it to an empty marker cell."); });
on("remove-action", "click", removeAction);
on("action-effect", "change", event => {
    const effect = Number(event.target.value);
    if (selectedAction !== null && effect !== actionEffect) {
        remember();
        art.action_frames[frameIndex][selectedAction] = effect;
        delete art.action_overrides[frameIndex][selectedAction];
        commitArt();
        selectAction(selectedAction);
    } else if (tool !== "edit-action") {
        pickInk(effect);
        status(markers[actionEffect].help);
    }
});
on("smoke-color", "change", event => updateActionField("color", event.target.value));
on("smoke-opacity", "input", event => { get("smoke-opacity-value").value = event.target.value + "%"; });
on("smoke-opacity", "change", event => updateActionField("opacity", Number(event.target.value)));
on("act-color", "change", event => updateActionField("color", event.target.value));
for (const field of ["size", "strength", "threshold"]) {
    on("act-" + field, "input", () => updateEffectLabel(field));
    on("act-" + field, "change", event => updateActionField(field, Number(event.target.value)));
}
on("copy-pixels", "click", copyPixels);
on("paste-pixels", "click", () => { if (pastePixels()) get("canvas").focus(); });
on("show-reference","change",refreshEditor);
on("show-ghost","change",() => drawPixels());
on("play","click",() => { resetSelection(); playing = !playing; refreshEditor(); });
on("duplicate","click",() => {
    if (art.frames.length >= 5) return;
    resetSelection();
    remember();
    art.frames.splice(frameIndex+1, 0, art.frames[frameIndex].slice());
    art.action_frames.splice(frameIndex+1, 0, art.action_frames[frameIndex].slice());
    art.action_overrides.splice(frameIndex+1, 0, { ...art.action_overrides[frameIndex] });
    ++frameIndex;
    playing = false; commitArt(); refreshEditor();
});
on("remove","click",() => {
    if (art.frames.length <= 2) return;
    resetSelection();
    remember();
    art.frames.splice(frameIndex, 1);
    art.action_frames.splice(frameIndex, 1);
    art.action_overrides.splice(frameIndex, 1);
    frameIndex = Math.min(art.frames.length-1, frameIndex);
    playing = false; commitArt(); refreshEditor();
});
function undo() {
    if (!art || !history.length) return;
    resetSelection();
    const previous = history.pop();
    art = previous.art;
    frameIndex = previous.frameIndex;
    playing = false;
    commitArt(); refreshEditor();
}
on("undo","click",undo);
function pixelCommand(command) {
    if (!art || tab !== "pixels" || get("asset-preview").open || document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) return false;
    if (command === "copy") return copyPixels();
    if (command === "paste") return pastePixels();
    return false;
}
window.mechAssPixelCommand = pixelCommand;
window.addEventListener("keydown", event => {
    if (get("asset-preview").open || event.target.matches("input, textarea, select, [contenteditable=true]") || tab !== "pixels" || !art) return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === "z") {
        event.preventDefault();
        undo();
    } else if ((event.metaKey || event.ctrlKey) && ["c", "v"].includes(key)) {
        if (pixelCommand(key === "c" ? "copy" : "paste")) event.preventDefault();
    } else if ((key === "delete" || key === "backspace") && selectedAction !== null) {
        event.preventDefault();
        removeAction();
    } else if (key === "escape" && (gesture || selection.length || selectedAction !== null)) {
        resetSelection();
        refreshActionControls();
        updateTools();
        drawPixels();
        event.preventDefault();
    } else if (key === "enter" && gesture?.type === "paste") {
        placeSelection();
        event.preventDefault();
    }
});
on("canvas-size","change",e => {
    if (e.target.value === "saved") return;
    const factor = e.target.value === "double" ? 2 : 1;
    const [width,height] = defaultSize(rig,target(),slot).map(n => n*factor);
    if (width === art.width && height === art.height) return;
    resetSelection();
    remember();
    const resizeFrame = frame => resized(frame, art.width, art.height, width, height);
    const action_overrides = art.action_frames.map(() => ({}));
    const action_frames = art.action_frames.map((frame, i) =>
        resized(frame, art.width, art.height, width, height, art.action_overrides[i], action_overrides[i]));
    art = { ...art, width, height, frames: art.frames.map(resizeFrame), action_frames, action_overrides };
    playing = false; commitArt(); refreshEditor();
});
on("canvas","contextmenu",e => e.preventDefault());
on("canvas","pointerdown",e => {
    if (!art || playing || ![0,2].includes(e.button) || stroke) return;
    get("canvas").focus();
    const cell = cursor(e);
    const index = cell[1] * art.width + cell[0];
    const action = art.action_frames[frameIndex][index];
    if (tool === "edit-action" || (e.shiftKey && e.button === 0 && markers[action])) {
        if (tool !== "edit-action") switchTool("edit-action");
        selectAction(index);
        if (e.button === 2) removeAction();
        else if (selectedAction !== null) {
            actionDrag = index;
            get("canvas").setPointerCapture(e.pointerId);
        }
        return;
    }
    if (e.shiftKey && e.button === 0) {
        const sampled = art.frames[frameIndex][index];
        if (sampled !== transparent) pickInk(sampled);
        status(sampled === transparent ? "That pixel is transparent." : "Picked " + (markers[sampled]?.name ?? "#" + pixelColor(sampled)));
        return;
    }
    if (gesture?.type === "paste" && e.button === 0) {
        trackSelection(cell);
        placeSelection();
        return;
    }
    if (tool === "fill" && e.button === 0) {
        const frame = art.frames[frameIndex];
        if (frame[index] === ink) return;
        remember();
        floodFill(frame, art.width, index, ink);
        commitArt();
        drawPixels();
        return;
    }
    get("canvas").setPointerCapture(e.pointerId);
    if (tool === "lasso" && e.button === 0) {
        if (selection.some(([x, y]) => x === cell[0] && y === cell[1])) {
            const patch = pickUp(art.frames[frameIndex], art.width, selection, art.action_frames[frameIndex], art.action_overrides[frameIndex]);
            const [x, y] = patch.origin;
            gesture = { type: "move", patch, position: patch.origin, offset: [cell[0] - x, cell[1] - y] };
        } else {
            resetSelection();
            gesture = { type: "lasso", points: [cell] };
        }
        updateTools();
        drawPixels();
        return;
    }
    resetSelection();
    updateTools();
    remember();
    const onActions = tool === "action";
    const erase = e.button === 2 || tool === "eraser";
    stroke = { last: cell, color: erase ? transparent : onActions ? actionEffect : ink, onActions, changed: false };
    brushTo(cell);
});
on("canvas","pointermove",e => {
    if (stroke) brushTo(cursor(e));
    else if (actionDrag !== null) {
        const [x,y] = cursor(e);
        actionDrag = y * art.width + x;
        drawPixels();
    } else if (gesture) trackSelection(cursor(e));
});
for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) on("canvas", event, e => {
    if (stroke) endStroke();
    else if (actionDrag !== null) finishActionDrag(e);
    else finishGesture(e);
});
on("export","click",exportArt);
for (const [index,color] of data.palette.entries()) {
    const swatch = document.createElement("button");
    const label = data.ramps[index >> 4] + " " + ((index & 15) + 1) + " · #" + color;
    swatch.dataset.index = index;
    swatch.style.setProperty("--swatch", "#" + color);
    swatch.setAttribute("aria-label", label);
    swatch.title = label;
    swatch.onclick = () => pickInk(index);
    get("palette").append(swatch);
}
pickInk(ink);
new ResizeObserver(() => tab === "assembly" ? drawAssembly() : drawPixels()).observe(get("workbench") ?? document.querySelector(".workbench"));
function animate(now) {
    const step = Math.floor(now / frameMillis);
    if (motionStep !== step) {
        motionStep = step;
        if (tab === "assembly") drawAssembly(step);
        else if (playing || referenceFrames) drawPixels(step);
    }
    if (effectShot) drawWeaponPreview(now);
    if (previewScene && get("asset-preview").open) {
        drawScene(get("asset-stage"), previewScene, now, get("preview-anchors").checked, get("preview-auto").checked, Number(get("preview-hp").value));
    }
    requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
try {
    const result = await request("load");
    if (result) loadProject(result);
    else { hide("no-project",false); status("Choose the local MMM project folder to get started."); }
} catch (error) {
    hide("no-project",false);
    status(error.message ?? String(error),true);
}
