import { data } from "./data.js";

export const transparent = 255;
export const actionColor = "00ff00";
export const markers = {
    128: { name: "ATK", label: "ATK · Weapon origin", help: "Paint an ACT pixel at the weapon effect origin." },
    129: { name: "SMK", settings: "smk", label: "SMK · Smoke emitter", help: "Paint an ACT pixel where smoke should appear." },
    130: { name: "LIGHT", glyph: "L", label: "Light · Glow", help: "Place a glowing light.", settings: "light",
        defaults: { color: "#ffe099", size: 24, strength: 70 } },
    131: { name: "HP_SPARK", glyph: "S+", label: "HP_Spark · Damage sparks", help: "Emit sparks below the selected HP percentage.", settings: "hp_spark",
        defaults: { color: "#ffd263", size: 18, strength: 65, threshold: 50 } },
    132: { name: "HP_FIRE", glyph: "F", label: "HP_Fire · Damage flame", help: "Emit flames below the selected HP percentage.", settings: "hp_fire",
        defaults: { color: "#ff793c", size: 22, strength: 70, threshold: 25 } },
};
export const smokeDefaults = { color: "#000000", opacity: 73 };
export const pixelColor = value => markers[value] ? actionColor : data.palette[value];

export function smokeSettings(settings, override) {
    const smoke = { ...settings?.smk, ...override };
    return {
        color: /^#[0-9a-f]{6}$/i.test(smoke?.color ?? "") ? smoke.color : smokeDefaults.color,
        opacity: Number.isFinite(smoke?.opacity) ? Math.min(100, Math.max(0, smoke.opacity)) : smokeDefaults.opacity,
    };
}

export function effectSettings(marker, settings, override) {
    const { defaults, settings: key } = markers[marker];
    const saved = { ...settings?.[key], ...override };
    const color = /^#[0-9a-f]{6}$/i.test(saved?.color ?? "") ? saved.color : defaults.color;
    return Object.fromEntries(Object.entries(defaults).map(([field, fallback]) => {
        if (field === "color") return [field, color];
        const value = saved?.[field];
        return [field, Number.isFinite(value) ? Math.min(field === "size" ? 64 : 100, Math.max(field === "size" ? 1 : 0, value)) : fallback];
    }));
}

export function effectActive(settings, hp) {
    return settings.strength > 0 && (settings.threshold === undefined || hp < settings.threshold);
}

export function setPixel(frame, index, value) {
    if (frame[index] === value) return false;
    frame[index] = value;
    return true;
}
export function floodFill(frame, width, start, color) {
    const original = frame[start];
    if (original === color) return false;
    const pending = [start];
    frame[start] = color;
    function visit(index) {
        if (frame[index] !== original) return;
        frame[index] = color;
        pending.push(index);
    }
    while (pending.length) {
        const index = pending.pop();
        const x = index % width;
        if (x > 0) visit(index - 1);
        if (x < width - 1) visit(index + 1);
        if (index >= width) visit(index - width);
        if (index + width < frame.length) visit(index + width);
    }
    return true;
}

export const frameMillis = 240;
export const ghostOpacity = 0.62;
const defaultDensity = 1.25;
export const blank = (width, height) => new Uint8Array(width * height).fill(transparent);
export const base64 = bytes => btoa(Array.from(bytes, value => String.fromCharCode(value)).join(""));
export const unpack = text => Uint8Array.from(atob(text), character => character.charCodeAt(0));

export function readArt(art) {
    if (!art || ![art.width, art.height].every(n => Number.isInteger(n) && n >= 1 && n <= 64)) return null;
    if (!Array.isArray(art.frames) || art.frames.length < 2 || art.frames.length > 5) return null;
    try {
        const frames = art.frames.map(unpack);
        if (frames.some(frame => frame.length !== art.width * art.height || frame.some(i => i > 127 && !markers[i] && i !== transparent))) return null;
        const action_frames = art.action_frames === undefined
            ? frames.map(() => blank(art.width, art.height))
            : art.action_frames.map(unpack);
        if (action_frames.length !== frames.length || action_frames.some((frame, i) =>
            frame.length !== frames[i].length || frame.some(value => value !== transparent && !markers[value]))) return null;
        // Older files stored markers in the artwork and have no color saved beneath them.
        frames.forEach((frame, i) => frame.forEach((value, index) => {
            if (!markers[value]) return;
            if (action_frames[i][index] === transparent) action_frames[i][index] = value;
            frame[index] = transparent;
        }));
        const settings = art.action_settings;
        const action_overrides = action_frames.map((frame, i) => Object.fromEntries(
            Object.entries(art.action_overrides?.[i] ?? {}).filter(([cell, style]) =>
                markers[frame[cell]]?.settings && style && typeof style === "object" && !Array.isArray(style))
        ));
        return { width: art.width, height: art.height, frames, action_frames, action_overrides,
            action_settings: settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {} };
    } catch { return null; }
}

export function writeArt({ width, height, frames, action_frames, action_settings, action_overrides }) {
    const encoded = { width, height, frames: frames.map(base64) };
    if (action_frames.some(frame => frame.some(value => value !== transparent))) {
        encoded.action_frames = action_frames.map(base64);
    }
    if (action_settings && Object.keys(action_settings).length) encoded.action_settings = action_settings;
    if (action_overrides?.some(row => Object.keys(row).length)) encoded.action_overrides = action_overrides;
    return encoded;
}

const towerSpriteBounds = [-10,-48,24,53];
const towerLayers = ["base", "tower", "weapon"];

export function flattenTower(layers) {
    const [left, top, width, height] = towerSpriteBounds;
    const prepared = layers.map(layer => ({ ...layer, tracks: markerTracks(layer.art, true) }));
    const count = Math.max(...layers.map(({art}) => art.frames.length));
    const frames = [], action_frames = [], action_overrides = [];
    for (let frameIndex = 0; frameIndex < count; ++frameIndex) {
        const color = blank(width, height), actions = blank(width, height), overrides = {};
        for (const { slot, art, tracks } of prepared) {
            const [x,y,w,h] = data.rigs.tower[slot];
            const index = frameIndex % art.frames.length;
            const source = art.frames[index];
            for (let row = 0; row < h; ++row) for (let column = 0; column < w; ++column) {
                const px = Math.floor((column + .5) * art.width / w);
                const py = Math.floor((row + .5) * art.height / h);
                const pixel = source[py * art.width + px];
                if (pixel !== transparent) color[(row + y - top) * width + column + x - left] = pixel;
            }
            for (const [effect, track] of Object.entries(tracks)) {
                for (const [u,v,style] of track[index]) {
                    const px = x + Math.floor(u * w) - left;
                    const py = y + Math.floor(v * h) - top;
                    let at = py * width + px;
                    if (actions[at] !== transparent) {
                        let distance = Infinity;
                        at = -1;
                        for (let cell = 0; cell < actions.length; ++cell) {
                            if (actions[cell] !== transparent) continue;
                            const candidate = Math.abs(cell % width - px) + Math.abs(Math.floor(cell / width) - py);
                            if (candidate < distance) {
                                at = cell;
                                distance = candidate;
                            }
                        }
                    }
                    if (at === -1) continue;
                    actions[at] = Number(effect);
                    if (style) overrides[at] = style;
                }
            }
        }
        frames.push(color);
        action_frames.push(actions);
        action_overrides.push(overrides);
    }
    return { width, height, frames, action_frames, action_overrides };
}

export function migrateTowerSprites(catalog, newId) {
    let count = 0;
    for (const template of Object.values(catalog.templates)) {
        if (template.rig !== "tower" || !template.slots || Object.hasOwn(template.slots, "sprite")) continue;
        const layers = towerLayers.map(slot => ({
            slot, art: readArt(catalog.parts[template.slots[slot]]?.pixel_art),
        })).filter(layer => layer.art);
        if (!layers.length) continue;
        const key = newId();
        const legacyWeapon = catalog.parts[template.slots.weapon];
        catalog.parts[key] = { ...legacyWeapon, name: template.name || "Tower sprite", slot: "sprite",
            pixel_art: writeArt(flattenTower(layers)) };
        template.slots.sprite = key;
        ++count;
    }
    return count;
}

export function socketBounds(rig, target) {
    if (rig === "enemy") return { enemy: target === "heavy" ? [0,0,13,10] : [0,0,12,10] };
    if (rig === "tower") return { sprite: towerSpriteBounds };
    if (rig !== "building") return data.rigs[rig];
    const [w, h] = (data.buildings[target] ?? data.buildings.market).size;
    return { building: [-w / 2, -h / 2, w, h] };
}

export function defaultSize(rig, target, slot) {
    const [, , w, h] = socketBounds(rig, target)[slot];
    const unit = rig === "enemy" ? 1 : rig === "building" ? 12 : 3.4;
    return [w, h].map(size => {
        const originalCells = Math.max(3, Math.round(size / unit));
        return Math.min(32, Math.round(originalCells * defaultDensity));
    });
}

export function resized(frame, width, height, destinationWidth, destinationHeight, overrides, movedOverrides) {
    const result = blank(destinationWidth, destinationHeight);
    for (let y = 0; y < destinationHeight; ++y) {
        const sourceRow = Math.floor(y * height / destinationHeight) * width;
        for (let x = 0; x < destinationWidth; ++x) {
            const value = frame[sourceRow + Math.floor(x * width / destinationWidth)];
            if (!markers[value]) result[y * destinationWidth + x] = value;
        }
    }
    frame.forEach((value, index) => {
        if (!markers[value]) return;
        const x = Math.floor((index % width + 0.5) * destinationWidth / width);
        const y = Math.floor((Math.floor(index / width) + 0.5) * destinationHeight / height);
        let destination = y * destinationWidth + x;
        if (markers[result[destination]]) {
            let nearest = Infinity;
            destination = -1;
            for (let i = 0; i < result.length; ++i) {
                if (markers[result[i]]) continue;
                const distance = Math.abs(i % destinationWidth - x) + Math.abs(Math.floor(i / destinationWidth) - y);
                if (distance < nearest) {
                    nearest = distance;
                    destination = i;
                }
            }
        }
        if (destination !== -1) {
            result[destination] = value;
            if (overrides?.[index] && movedOverrides) movedOverrides[destination] = overrides[index];
        }
    });
    return result;
}

export function markerTracks({ action_frames, width, height, action_settings, action_overrides }, styled = false) {
    const tracks = {};
    for (const key of Object.keys(markers)) {
        const positions = action_frames.map((frame, frameIndex) => {
            const points = [];
            frame.forEach((value, index) => {
                if (value !== Number(key)) return;
                const point = [(index % width + .5) / width, (Math.floor(index / width) + .5) / height];
                if (styled && markers[value].settings) {
                    const override = action_overrides?.[frameIndex]?.[index];
                    point.push(value === 129 ? smokeSettings(action_settings, override) : effectSettings(value, action_settings, override));
                }
                points.push(point);
            });
            return points;
        });
        const fallback = positions.find(points => points.length);
        if (fallback) tracks[key] = positions.map(points => points.length ? points : fallback);
    }
    return tracks;
}

export function lassoCells(points) {
    if (!points.length) return [];
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const cells = [];
    for (let y = Math.min(...ys); y <= Math.max(...ys); ++y) {
        for (let x = Math.min(...xs); x <= Math.max(...xs); ++x) {
            let inside = false;
            for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
                const [ax, ay] = points[j], [bx, by] = points[i];
                if ((x - ax) * (by - ay) === (y - ay) * (bx - ax) &&
                    x >= Math.min(ax, bx) && x <= Math.max(ax, bx) &&
                    y >= Math.min(ay, by) && y <= Math.max(ay, by)) {
                    inside = true;
                    break;
                }
                if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
            }
            if (inside) cells.push([x, y]);
        }
    }
    return cells;
}

export function pickUp(frame, width, cells, actions, overrides) {
    const left = Math.min(...cells.map(([x]) => x));
    const top = Math.min(...cells.map(([, y]) => y));
    return {
        origin: [left, top],
        width: Math.max(...cells.map(([x]) => x)) - left + 1,
        height: Math.max(...cells.map(([, y]) => y)) - top + 1,
        pixels: cells.map(([x, y]) => {
            const index = y * width + x;
            return [x - left, y - top, frame[index], actions?.[index] ?? transparent, overrides?.[index]];
        }),
    };
}

export function stamp(frame, width, height, patch, [left, top], actions, overrides) {
    const cells = [];
    for (const [x, y, value, action, style] of patch.pixels) {
        const px = x + left, py = y + top;
        if (px < 0 || px >= width || py < 0 || py >= height) continue;
        cells.push([px, py]);
        const index = py * width + px;
        if (value !== transparent) setPixel(frame, index, value);
        if (actions && action !== transparent) {
            setPixel(actions, index, action);
            if (overrides) {
                if (style) overrides[index] = style;
                else delete overrides[index];
            }
        }
    }
    return cells;
}

export function references(rig, target, slot, width, height) {
    if (rig === "tower" && slot === "sprite") {
        const layers = towerLayers.map(key => {
            const [, , w, h] = data.rigs.tower[key];
            const frames = references(rig, target, key, w, h);
            return { slot: key, art: { width: w, height: h, frames, action_frames: frames.map(() => blank(w,h)) } };
        });
        const composite = flattenTower(layers);
        return composite.frames.map(frame => resized(frame, composite.width, composite.height, width, height));
    }
    if (rig === "enemy") {
        const layers = Object.values(data.mechs[target] ?? data.mechs.light).map(readArt);
        const { width: w, height: h } = layers[0];
        return layers[0].frames.map((_, phase) => {
            const full = blank(w,h);
            for (const layer of layers) layer.frames[phase].forEach((value,i) => { if (value !== transparent) full[i] = value; });
            return resized(full,w,h,width,height);
        });
    }
    const stock = readArt(data.mechs[rig]?.[slot]);
    if (stock) {
        let left = stock.width, top = stock.height, right = 0, bottom = 0;
        for (const frame of stock.frames) {
            frame.forEach((value, i) => {
                if (value === transparent) return;
                const x = i % stock.width, y = Math.floor(i / stock.width);
                left = Math.min(left, x); top = Math.min(top, y);
                right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
            });
        }
        const w = right - left, h = bottom - top;
        if (w > 0 && h > 0) return stock.frames.map(frame => {
            const cropped = blank(w, h);
            for (let y = 0; y < h; ++y) {
                const start = (y + top) * stock.width + left;
                cropped.set(frame.slice(start, start + w), y * w);
            }
            return resized(cropped, w, h, width, height);
        });
    }
    const rows = (slot === "building" ? data.buildingPatterns[target] : data.patterns[slot]) ?? data.patterns[slot] ?? data.patterns.weapon;
    const [shadow, body, light] = {
        market:[69,74,78], workshop:[35,40,46], drone_bay:[19,25,30], research_center:[51,57,63],
        rc_beacon:[97,103,110], fuel_depot:[83,87,94], bolt:[50,56,61], fire:[83,88,94],
        piercer:[98,104,110], mortar:[66,73,78], missile:[33,39,45],
    }[target] ?? [50,57,77];
    return Array.from({length: 4}, (_, phase) => {
        const frame = blank(width, height);
        for (let y = 0; y < height; ++y) {
            const row = rows[Math.floor(y * rows.length / height)];
            for (let x = 0; x < width; ++x) {
                const cell = row[Math.floor(x * row.length / width)];
                frame[y * width + x] = {s: shadow, m: body, "*": (phase === 1 || phase === 2) ? light : body}[cell] ?? transparent;
            }
        }
        return frame;
    });
}

const rgb = data.palette.map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)));

export function frameCanvas(frame, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const image = context.createImageData(width, height);
    frame.forEach((value, i) => {
        if (value !== transparent && !markers[value]) image.data.set([...rgb[value], 255], i * 4);
    });
    context.putImageData(image, 0, 0);
    return canvas;
}

export function gifBytes(art, scale = 6) {
    const { width, height, frames } = art;
    const w = width * scale, h = height * scale;
    const ascii = word => Array.from(word, c => c.charCodeAt(0));
    const word = n => [n & 255, n >> 8];
    const output = [...ascii("GIF89a"), ...word(w), ...word(h), 0xf7, 255, 0];
    for (let i = 0; i < 256; ++i) output.push(...(rgb[i] ?? [0,0,0]));
    output.push(0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, 0, 0, 0);
    for (const frame of frames) {
        output.push(0x21, 0xf9, 4, 9, ...word(frameMillis / 10), 255, 0, 0x2c, 0, 0, 0, 0, ...word(w), ...word(h), 0, 8);
        const raster = resized(frame.map(value => markers[value] ? transparent : value), width, height, w, h);
        const stream = lzw(raster);
        for (let offset = 0; offset < stream.length; offset += 255) {
            const block = stream.slice(offset, offset + 255);
            output.push(block.length, ...block);
        }
        output.push(0);
    }
    output.push(0x3b);
    return Uint8Array.from(output);
}

function lzw(raster) {
    const output = [], table = new Map();
    let code = 258, prefix = raster[0], pending = 0, bits = 0;
    function write(value) {
        pending |= value << bits;
        bits += 9;
        while (bits >= 8) { output.push(pending & 255); pending >>= 8; bits -= 8; }
    }
    write(256);
    for (let offset = 1; offset < raster.length; ++offset) {
        const pixel = raster[offset], key = prefix * 256 + pixel;
        if (table.has(key)) { prefix = table.get(key); continue; }
        write(prefix);
        // Keep nine-bit codes and reset before the dictionary needs a larger width.
        if (code < 510) table.set(key, code++);
        else { write(256); table.clear(); code = 258; }
        prefix = pixel;
    }
    write(prefix);
    write(257);
    if (bits) output.push(pending & 255);
    return output;
}
