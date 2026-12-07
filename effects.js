export const styles = {
    Ballistic: ["Tracer", "Scatter", "Explosive", "None"],
    Laser: ["Beam", "Pulse", "Arc", "None"],
    Melee: ["None"],
};

export function drawEffect(ctx, configuration, progress, seed, from = [32,39], to = [243,39]) {
    if (!configuration || configuration.effect === "None") return;
    const color = configuration.color ?? "#e9ab64";
    const style = configuration.effect ?? styles[configuration.type]?.[0] ?? "Tracer";
    const direction = [to[0] - from[0], to[1] - from[1]];
    const x = 0, y = 0, end = Math.hypot(...direction), span = end;
    ctx.save();
    ctx.translate(...from);
    ctx.rotate(Math.atan2(direction[1], direction[0]));
    let count = seed;
    const random = () => {
        count = (Math.imul(count, 1664525) + 1013904223) >>> 0;
        return count / 4294967296;
    };
    function block(px, py, w, h, opacity = 1, paint = color) {
        ctx.globalAlpha = Math.max(0, opacity);
        ctx.fillStyle = paint;
        ctx.fillRect(Math.round(px / 2) * 2, Math.round(py / 2) * 2, Math.ceil(w / 2) * 2, Math.ceil(h / 2) * 2);
    }
    if (configuration.type === "Laser") {
        const width = 2 + 86 * Math.pow(((configuration.beam_width ?? 2) - 1) / 63, 1.25);
        const head = style === "Pulse" ? Math.min(1, progress * 3.1 + 0.1) : 1;
        const tail = style === "Pulse" ? Math.max(0, head - 0.42) : 0;
        for (let i = Math.floor(tail * 36); i < Math.ceil(head * 36); ++i) {
            const bend = style === "Arc" ? (random() - 0.5) * 27 * Math.sin(Math.PI * i / 36) : 0;
            const px = x + span * i / 36;
            block(px, y + bend - width * 0.55, 7, width * 1.1, 0.3 * (1 - progress));
            block(px, y + bend - width * 0.31, 7, width * 0.62, 1 - progress);
            block(px, y + bend - width * 0.14, 7, width * 0.28, 1 - progress, "#f5f0d9");
        }
    } else {
        const pellets = style === "Scatter" ? 5 : 1;
        for (let i = 0; i < pellets; ++i) {
            const travel = Math.min(1, progress * (style === "Explosive" ? 1.7 : 2.5));
            const offset = (i - (pellets - 1) / 2) * travel * 7;
            if (travel < 1) {
                block(x + span * travel - 12, y + offset, style === "Tracer" ? 22 : 12, 4, 1 - progress);
                block(x + span * travel, y + offset, 6, 2, 1 - progress, "#f5f0d9");
            } else if (style === "Explosive") {
                for (let j = 0; j < 11; ++j) {
                    const radius = (progress - 0.5) * (12 + random() * 43);
                    block(end + Math.cos(j) * radius, y + Math.sin(j) * radius, 6, 6, 1 - progress);
                }
            }
        }
        const flash = configuration.muzzle_flash ?? 5;
        for (let i = 0; i < flash; ++i) {
            const t = random(), v = random();
            const flavor = seed % 4;
            const angle = (-0.48 + v * 0.96) * (flavor === 0 ? 1.1 : 0.55);
            const reach = 3 + progress * (13 + flash + t * 32);
            const spread = flavor === 2 ? Math.sin(i * 2.4) * reach * 0.52 : Math.sin(angle) * reach * (flavor === 1 ? 2 : 1);
            block(x + Math.cos(angle) * reach, y + spread, 2 + t * 3, 2 + t * 3, Math.max(0, 1 - progress * (1.7 + t)));
        }
    }
    ctx.restore();
}

export const particleKinds = { smoke: 0, spark: 1, flame: 2 };

function noise(seed, lane, cycle, channel) {
    let bits = (seed * 374761 + lane * 668265 + cycle * 362437 + channel * 127412) & 0x7fffffff;
    bits = Math.imul((bits >>> 16) ^ bits, 0x45d9f3b);
    bits = Math.imul((bits >>> 16) ^ bits, 0x45d9f3b);
    return (((bits >>> 16) ^ bits) >>> 0) / 4294967296;
}

const mix = (a, b, t) => a + (b - a) * t;

// Same motion as particle_motion.gd. A missing sample is a pause between particles.
export function sampleParticle(kind, clock, seed, lane) {
    const spacing = noise(seed, lane, 0, 0);
    const spark = kind === particleKinds.spark;
    const smoke = kind === particleKinds.smoke;
    const period = spark ? mix(.52, 1.42, spacing) : smoke ? mix(1.7, 3.4, spacing) : mix(.32, .84, spacing);
    const time = clock / period + noise(seed, lane, 0, 1);
    const cycle = Math.floor(time);
    const age = (time - cycle) / mix(.48, .97, noise(seed, lane, cycle, 2));
    if (age >= 1) return null;
    const direction = noise(seed, lane, cycle, 3) * 2 - 1;
    const lift = noise(seed, lane, cycle, 4);
    const volume = noise(seed, lane, cycle, 5);
    const lean = noise(seed, 0, 0, 6) * 2 - 1;
    if (smoke) return [age, (lean * .45 + direction * .55) * age + direction * age * age * .35,
        -age * mix(.65, 1.65, lift), mix(.55, 1.4, volume) * (.25 + .75 * age)];
    if (spark) return [age, direction * age * mix(.9, 2.8, volume),
        age * (age * .98 - mix(.70, 1.85, lift)), mix(.09, .24, volume) * (1 - .55 * age)];
    return [age, age * (direction * .35 + lean * age * .50),
        -age * mix(.6, 1.95, lift), mix(.16, .38, volume) * (1 - .75 * age)];
}
