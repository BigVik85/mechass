import { actionColor, frameCanvas, frameMillis, markerTracks, markers, effectActive } from "./pixel.js";
import { drawEffect, particleKinds, sampleParticle } from "./effects.js";

const target = [522, 193];
const ground = 274;
const fireDuration = 440;
const fireInterval = 1320;
const fallbackWeapon = { type: "Ballistic", effect: "Tracer", color: "#e9ab64", muzzle_flash: 7 };

export function makeScene(layers, weapon) {
    const drawables = layers.filter(layer => layer.art).map(({ art, bounds }, slot) => {
        const tracks = markerTracks(art, true);
        const effects = Object.keys(tracks).filter(id => markers[id].defaults).map(Number);
        return { bounds, tracks, effects, seed: 619 + slot * 137, frames: art.frames.map(frame => frameCanvas(frame, art.width, art.height)) };
    });
    const layout = drawables.length ? drawables : layers;
    const left = Math.min(...layout.map(({ bounds }) => bounds[0]));
    const top = Math.min(...layout.map(({ bounds }) => bounds[1]));
    const right = Math.max(...layout.map(({ bounds: [x,,w] }) => x + w));
    const bottom = Math.max(...layout.map(({ bounds: [,y,,h] }) => y + h));
    const scale = Math.min(196 / (right - left), 164 / (bottom - top));
    const origin = [187 - (left + right) * scale / 2, ground - bottom * scale];
    for (const layer of drawables) {
        const [x,y,w,h] = layer.bounds;
        layer.rect = [origin[0] + x * scale, origin[1] + y * scale, w * scale, h * scale];
    }
    const hasAnchors = drawables.some(layer => Object.keys(layer.tracks).length);
    const hasMuzzle = drawables.some(layer => layer.tracks[128]);
    const style = weapon ?? (hasMuzzle ? fallbackWeapon : null);
    const canFire = !!style && style.effect !== "None" && style.type !== "Melee";
    const weaponLayer = layers.find(layer => layer.weapon && layer.art);
    const [x,y,w,h] = weaponLayer?.bounds ?? [left, top, right - left, bottom - top];
    const hasDamageEffects = drawables.some(layer => layer.effects.some(id => markers[id].defaults.threshold !== undefined));
    return { layers: drawables, hasAnchors, hasDamageEffects, canFire, style,
        defaultMuzzle: [origin[0] + (x + .88 * w) * scale, origin[1] + (y + .48 * h) * scale],
        nextShot: 0, shot: null };
}

function positions({ tracks, rect: [x,y,w,h] }, effect, step) {
    const frames = tracks[effect];
    return frames ? frames[step % frames.length].map(([u,v,style]) => [x + w*u, y + h*v, style]) : [];
}

export function fireScene(scene, now) {
    if (!scene.canFire) return;
    const step = Math.floor(now / frameMillis);
    const origins = scene.layers.flatMap(layer => positions(layer, 128, step));
    scene.shot = { now, origins: origins.length ? origins : [scene.defaultMuzzle] };
    scene.nextShot = now + fireInterval;
}

function backdrop(ctx) {
    ctx.fillStyle = "#182634";
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = "#344252";
    ctx.fillRect(42, 34, 30, 30);
    ctx.fillStyle = "#222d38";
    ctx.fillRect(0, 221, 640, 139);
    ctx.fillStyle = "#313d39";
    ctx.fillRect(0, ground, 640, 360 - ground);
    ctx.fillStyle = "#485348";
    ctx.fillRect(0, ground, 640, 3);
    for (let i = 0; i < 38; ++i) {
        ctx.fillRect(i * 83 % 640, ground + 8 + i * 19 % 76, 8 + i % 4 * 3, 2);
    }
}

function aimTarget(ctx) {
    const [x,y] = target;
    ctx.fillStyle = "#52605d";
    ctx.fillRect(x-4, y+14, 8, ground-y-14);
    ctx.fillRect(x-18, ground-6, 36, 6);
    ctx.fillStyle = "#9c6a52";
    ctx.fillRect(x-20, y-18, 40, 36);
    ctx.fillStyle = "#d5a879";
    ctx.fillRect(x-12, y-10, 24, 20);
    ctx.fillStyle = "#3e4543";
    ctx.fillRect(x-5, y-4, 10, 8);
}

function smoke(ctx, [x,y], settings, seconds, seed) {
    ctx.save();
    ctx.fillStyle = settings.color;
    for (let i = 0; i < 8; ++i) {
        const sample = sampleParticle(particleKinds.smoke, seconds, seed, i);
        if (!sample) continue;
        const [age, dx, dy, volume] = sample;
        const unit = Math.max(4, Math.floor(volume * .65 * 26 / 4) * 4);
        ctx.globalAlpha = (1 - age) * settings.opacity / 100;
        ctx.fillRect(Math.round((x + dx * 54.6 - unit / 2) / 4) * 4, Math.round((y + dy * 54.6 - unit / 2) / 4) * 4, unit, unit);
    }
    ctx.restore();
}

function drawActionEffect(ctx, id, [x, y], settings, seconds, seed) {
    ctx.save();
    ctx.fillStyle = settings.color;
    const strength = settings.strength / 100;
    const size = settings.size;
    if (id === 130) {
        for (let ring = 6; ring > 0; --ring) {
            ctx.globalAlpha = strength * (ring === 1 ? .75 : .13);
            ctx.beginPath();
            ctx.arc(x, y, size * ring / 6, 0, Math.PI * 2);
            ctx.fill();
        }
    } else {
        const spark = id === 131;
        const count = 2 + Math.floor(strength * (spark ? 10 : 9));
        for (let i = 0; i < count; ++i) {
            const sample = sampleParticle(spark ? particleKinds.spark : particleKinds.flame, seconds, seed, i);
            if (!sample) continue;
            const [age, vx, vy, volume] = sample;
            const dx = size * vx, dy = size * vy;
            const cell = Math.max(2, size * volume);
            const opacity = strength * (1 - age) * (spark ? 1 : .86);
            const left = Math.round((x + dx - cell / 2) / 2) * 2;
            const top = Math.round((y + dy - cell / 2) / 2) * 2;
            if (spark && age > .12) {
                const reach = Math.hypot(dx, dy) || 1;
                const trace = Math.max(1, cell * .6);
                ctx.globalAlpha = opacity * .45;
                ctx.fillRect(Math.round((left - dx / reach * (cell + 2)) / 2) * 2,
                    Math.round((top - dy / reach * (cell + 2)) / 2) * 2, trace, trace);
            }
            ctx.globalAlpha = opacity;
            ctx.fillRect(left, top, cell, cell * (spark ? .65 : 1.5));
        }
    }
    ctx.restore();
}

export function drawScene(canvas, scene, now, showAnchors, autoFire, hp = 100) {
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    backdrop(ctx);
    if (scene.canFire) aimTarget(ctx);
    const step = Math.floor(now / frameMillis);
    for (const layer of scene.layers) ctx.drawImage(layer.frames[step % layer.frames.length], ...layer.rect);
    if (autoFire && now >= scene.nextShot) fireScene(scene, now);
    if (scene.shot && now - scene.shot.now < fireDuration) {
        const age = (now - scene.shot.now) / fireDuration;
        scene.shot.origins.forEach((origin, i) => drawEffect(ctx, scene.style, age, Math.floor(scene.shot.now) + i, origin.slice(0, 2), target));
    }
    for (const layer of scene.layers) {
        positions(layer, 129, step).forEach((origin, i) => smoke(ctx, origin, origin[2], now / 1000, layer.seed + i * 19));
        for (const id of layer.effects) {
            positions(layer, id, step).forEach((origin, i) => {
                if (effectActive(origin[2], hp)) drawActionEffect(ctx, id, origin, origin[2], now / 1000, layer.seed + id * 7 + i * 19);
            });
        }
    }
    if (!showAnchors) return;
    ctx.strokeStyle = "#" + actionColor;
    ctx.fillStyle = "#" + actionColor;
    ctx.font = "bold 10px monospace";
    for (const layer of scene.layers) {
        for (const effect of Object.keys(layer.tracks)) {
            const label = markers[effect].glyph ?? markers[effect].name[0];
            for (const [x,y] of positions(layer, effect, step)) {
                ctx.strokeRect(Math.round(x)-3.5, Math.round(y)-3.5, 7, 7);
                ctx.fillText(label, x + 5, y - 4);
            }
        }
    }
}
