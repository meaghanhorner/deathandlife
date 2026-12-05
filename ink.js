const __q = new URLSearchParams(location.search);
const LOW_END = __q.has("full") ? false : (__q.has("lite") ||
  ((/iPad|iPhone/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) &&
   (navigator.hardwareConcurrency || 2) <= 2));

/**
 * ink.js — shared "hand-drawn" toolkit: seeded jitter, ink filters,
 * wobbly lines/rects/strokes, and hand-drawn axes.
 * Plain globals for no-bundler <script> usage. Requires d3.
 */

let __inkInstanceCounter = 0;

function inkNextId(prefix) {
  return `${prefix}-${++__inkInstanceCounter}`;
}

/** Deterministic pseudo-random in [-1, 1]. */
function inkSeededNoise(i, salt) {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/** Seeded generator returning floats in [0, 1). */
function inkRng(seed = 0) {
  let s = ((seed + 1) * 2654435761) >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inkValueNoise(rng, cols, rows) {
  const g = Array.from({ length: rows + 1 }, () => Array.from({ length: cols + 1 }, () => rng()));
  return (u, v) => {
    const fx = u * cols, fy = v * rows;
    const ix = Math.min(cols - 1, Math.floor(fx)), iy = Math.min(rows - 1, Math.floor(fy));
    const tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = g[iy][ix], b = g[iy][ix + 1], c = g[iy + 1][ix], d = g[iy + 1][ix + 1];
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
}
const inkSmooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Hand-wobbled polyline through projected points. step = px between wobble points (lower = busier). Pure geometry, so it antialiases cleanly. */
function inkWobblyLine(points, seed = 0, { jitter = 1.5, step = 24, bow = 0.015, maxBow = 3 } = {}) {
  if (!points || points.length < 2) return "";
  const rand = inkRng(seed), r = () => rand() * 2 - 1;
  const out = [];
  for (let k = 0; k < points.length - 1; k++) {
    const [x0, y0] = points[k], [x1, y1] = points[k + 1];
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const n = Math.max(1, Math.round(len / step));
    const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    const b = r() * Math.min(maxBow, len * bow);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const o = (i === 0 ? r() * jitter * 0.3 : r() * jitter) + Math.sin(Math.PI * t) * b;
      out.push([x0 + (x1 - x0) * t + nx * o, y0 + (y1 - y0) * t + ny * o]);
    }
  }
  const last = points[points.length - 1];
  out.push([last[0] + r() * jitter * 0.3, last[1] + r() * jitter * 0.3]);
  return d3.line().curve(d3.curveCatmullRom.alpha(0.5))(out);
}

/** Turn gap intervals (px along the path) into a stroke-dasharray. capPad compensates for round caps. */
function inkDashFromGaps(path, gaps, capPad = 0) {
  const L = path.getTotalLength();
  const g = gaps
    .map((x) => ({ a: Math.max(0, x.a - capPad / 2), b: Math.min(L, x.b + capPad / 2) }))
    .filter((x) => x.b > x.a && x.a < L)
    .sort((p, q) => p.a - q.a);
  const merged = [];
  for (const x of g) {
    const last = merged[merged.length - 1];
    if (last && x.a <= last.b) last.b = Math.max(last.b, x.b); else merged.push({ ...x });
  }
  if (!merged.length) { path.removeAttribute("stroke-dasharray"); return; }
  const da = [];
  let pos = 0;
  merged.forEach(({ a, b }) => { da.push(Math.max(0.01, a - pos).toFixed(2), (b - a).toFixed(2)); pos = b; });
  da.push(Math.max(0.01, L - pos).toFixed(2));
  path.setAttribute("stroke-dasharray", da.join(" "));
}

/**
 * Pencil / crayon stroke: a bundle of thin strands, each with its own wobble, width, opacity and tooth gaps.
 * Outer strands are lighter, thinner and more broken, so the sides fade unevenly like real media.
 * Breaks (shared by every strand) are real gaps in the line, capped at `breaks` of its length.
 * `color` may be a gradient url(...). Returns the <g> it created.
 */
function inkPencilStroke(parent, points, {
  color = "#333", width = 3, opacity = 0.9,
  strands = 6, spread = 0.7,          // spread: bundle width as a multiple of `width`
  grain = 0.35,                       // 0..1: how much of the outer strands is missing (paper tooth)
  tooth = [3, 14],                    // px range of dash lengths in the grain
  breaks = 0, breakGap = [3, 12],     // shared breaks: fraction of line length (keep <= 0.05)
  jitter = 1.2, step = 16, bow = 0.01, maxBow = 2,
  seed = 1, cls = null,
} = {}) {
  const rand = inkRng(seed * 101 + 7);
  const g = parent.append("g").attr("class", cls ? `ink-pencil ${cls}` : "ink-pencil");
  if (!points || points.length < 2) return g;

  const nrm = points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  });
  const nominal = d3.sum(points.slice(1), (p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));

  const brk = [];
  if (breaks > 0 && nominal > 40) {
    const br = inkRng(seed * 977 + 3);
    const budget = nominal * breaks;
    let used = 0;
    for (let k = 0; k < 8; k++) {
      const v = breakGap[0] + br() * (breakGap[1] - breakGap[0]);
      if (used + v > budget) break;
      brk.push({ t: 0.06 + br() * 0.88, v });
      used += v;
    }
  }

  const n = Math.max(1, strands);
  const half = (width * spread) / 2;
  for (let k = 0; k < n; k++) {
    const u = n === 1 ? 0 : Math.max(-1, Math.min(1, (k / (n - 1)) * 2 - 1 + (rand() - 0.5) * (2 / n)));
    const au = Math.abs(u);
    const off = u * half;
    const pts = points.map(([x, y], i) => [x + nrm[i][0] * off, y + nrm[i][1] * off]);
    const sw = n === 1 ? width : Math.max(0.7, ((width * 2.6) / n) * (0.75 + rand() * 0.5) * (1 - 0.3 * au));
    const op = opacity * (1 - 0.5 * au * au) * (0.75 + 0.25 * rand());
    const d = inkWobblyLine(pts, seed * 131 + k * 17, { jitter: jitter * (0.6 + 0.8 * rand()), step, bow, maxBow });
    const path = g.append("path").attr("d", d).attr("fill", "none").attr("stroke", color)
      .attr("stroke-width", sw.toFixed(2)).attr("stroke-linecap", "round").attr("stroke-linejoin", "round")
      .attr("stroke-opacity", op.toFixed(2)).node();

    const L = path.getTotalLength();
    const gaps = brk.map(({ t, v }) => ({ a: t * L - v / 2, b: t * L + v / 2 }));
    const miss = Math.min(0.8, grain * (0.04 + 0.96 * au * au));
    if (miss > 0.01) {
      let pos = rand() * tooth[0];
      while (pos < L) {
        const dash = tooth[0] + rand() * (tooth[1] - tooth[0]);
        pos += dash;
        const gl = dash * (miss / (1 - miss)) * (0.3 + rand() * 1.4);
        gaps.push({ a: pos, b: pos + gl });
        pos += gl;
      }
    }
    inkDashFromGaps(path, gaps, sw);
  }
  return g;
}

/**
 * Brush-stroke grain: an SVG <mask> built from real strokes.
 * Each layer: length [min,max], thick [min,max], density, dry (0..1 how much of the
 * shape can be dry), patch (px size of dry patches), alpha [min,max] (1 = fully clear),
 * angle (degrees, 0 = horizontal, 90 = vertical), spread (random +/- degrees).
 */
function installBrushGrain(defs, maskId, { x, y, w, h, seed = 1, layers, soft = 0.7 }) {
  const rand = inkRng(seed), r = () => rand() * 2 - 1;
  const pad = 24;
  const m = defs.append("mask").attr("id", maskId).attr("maskUnits", "userSpaceOnUse")
    .attr("x", x - pad).attr("y", y - pad).attr("width", w + pad * 2).attr("height", h + pad * 2);
  m.append("rect").attr("x", x - pad).attr("y", y - pad).attr("width", w + pad * 2).attr("height", h + pad * 2).attr("fill", "#fff");
  layers.forEach((L, li) => {
    const { length = [40, 140], thick = [1, 3], density = 1, dry = 0.5, patch = 90,
            alpha = [0.6, 1], angle = 0, spread = 2 } = L;
        const softL = L.soft ?? soft;                       // blur in px: softens sides AND ends
    const blurId = `${maskId}-soft${li}`;
    m.append("filter").attr("id", blurId).attr("filterUnits", "userSpaceOnUse")
      .attr("x", x - pad).attr("y", y - pad).attr("width", w + pad * 2).attr("height", h + pad * 2)
      .html(`<feGaussianBlur stdDeviation="${softL}"/>`);
    const gap = m.append("g").attr("fill", "none").attr("stroke-linecap", "round")
      .style("mix-blend-mode", "darken")
      .attr("filter", softL > 0 ? `url(#${blurId})` : null);        
    const vn = inkValueNoise(inkRng(seed * 7 + li * 13), Math.max(2, Math.ceil(w / patch) + 1), Math.max(2, Math.ceil(h / patch) + 1));
    const n = Math.round((w * h / 1000) * density * 6);
    for (let i = 0; i < n; i++) {
      const px = x + rand() * w, py = y + rand() * h;
      const d = inkSmooth(1 - dry - 0.12, 1 - dry + 0.12, vn((px - x) / w, (py - y) / h));
      if (rand() > d) continue;
      const len = length[0] + rand() * (length[1] - length[0]);
      const th = thick[0] + rand() * (thick[1] - thick[0]);
      const a = ((angle + r() * spread) * Math.PI) / 180;
      const dx = Math.cos(a) * len, dy = Math.sin(a) * len;
      const bow = r() * Math.min(3, len * 0.04), nx = -Math.sin(a), ny = Math.cos(a);
            const aMax = alpha[0] + rand() * (alpha[1] - alpha[0]);
      const gv = Math.round(255 * (1 - aMax));
      const mid = `rgb(${gv},${gv},${gv})`;
      const fade = L.fade ?? 0;               // 0 = hard ends, 0.5 = fade across the whole stroke
      let strokeFill = mid;
      if (fade > 0) {
        const gid = `${maskId}-g${li}-${i}`;
        const grad = m.append("linearGradient").attr("id", gid).attr("gradientUnits", "userSpaceOnUse")
          .attr("x1", px - dx / 2).attr("y1", py - dy / 2).attr("x2", px + dx / 2).attr("y2", py + dy / 2);
        const f = Math.min(0.5, fade);
        [[0, "#fff"], [f, mid], [1 - f, mid], [1, "#fff"]].forEach(([o, c]) =>
          grad.append("stop").attr("offset", o).attr("stop-color", c));
        strokeFill = `url(#${gid})`;
      }
      gap.append("path")
        .attr("d", `M${(px - dx / 2).toFixed(1)},${(py - dy / 2).toFixed(1)} Q${(px + nx * bow).toFixed(1)},${(py + ny * bow).toFixed(1)} ${(px + dx / 2).toFixed(1)},${(py + dy / 2).toFixed(1)}`)
        .attr("stroke-width", th.toFixed(2))
        .attr("stroke", strokeFill)
        .style("mix-blend-mode", "darken");
    }
  });
  return maskId;
}

/**
 * Ink filters: coarse drift + tremor displacement, then optional
 * soft watercolor wash and fine speckle (opacity masks, never fully clear).
 * userSpaceOnUse so perfectly horizontal/vertical lines still get filtered.
 */

/**
 * Ink filters: coarse drift + tremor displacement, then optional
 * soft watercolor wash and fine speckle (opacity masks, never fully clear).
 * userSpaceOnUse so perfectly horizontal/vertical lines still get filtered.
 */
function installInkFilters(defs, instanceId, handScale = 1, region = null) {
  const R = region || { x: -200, y: -200, w: 2400, h: 2400 };
  const hs = handScale;
  const mask = (amt) =>
    `0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${(-2.2 * amt).toFixed(3)} 0 0 0 ${(1 + 0.7 * amt).toFixed(3)}`;

  const make = (name, { freq, amp, tremor, wash = 0, washFreq = 0.01, fine = 0, fineFreq = 0.4, seed }) => {
    const id = `${instanceId}-${name}`;
    const washStage = wash > 0 ? `
      <feTurbulence type="fractalNoise" baseFrequency="${washFreq}" numOctaves="2" seed="${seed + 23}" result="nw"/>
      <feColorMatrix in="nw" type="matrix" values="${mask(wash)}" result="mw"/>
      <feComposite in="d2" in2="mw" operator="in" result="d3"/>` : "";
    const fineStage = fine > 0 ? `
      <feTurbulence type="fractalNoise" baseFrequency="${fineFreq}" numOctaves="2" seed="${seed + 41}" result="nf"/>
      <feColorMatrix in="nf" type="matrix" values="${mask(fine)}" result="mf"/>
      <feComposite in="${wash > 0 ? "d3" : "d2"}" in2="mf" operator="in"/>` : "";

    defs.append("filter")
      .attr("id", id)
      .attr("filterUnits", "userSpaceOnUse")
      .attr("color-interpolation-filters", "sRGB")
     .attr("x", R.x).attr("y", R.y).attr("width", R.w).attr("height", R.h)
      .html(`
        <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="1" seed="${seed}" result="n1"/>
        <feDisplacementMap in="SourceGraphic" in2="n1" scale="${amp * hs}" xChannelSelector="R" yChannelSelector="G" result="d1"/>
        <feTurbulence type="fractalNoise" baseFrequency="0.14" numOctaves="1" seed="${seed + 11}" result="n2"/>
        <feDisplacementMap in="d1" in2="n2" scale="${tremor * hs}" xChannelSelector="R" yChannelSelector="G" result="d2"/>
        ${washStage}
        ${fineStage}
      `);
    return id;
  };

  return {
    // gridlines: wobble only, no grain, so they can't fade out
    filterId:     make("inkwobble",      { freq: 0.025, amp: 3.0, tremor: 2, seed: 7 }),
    // fills: soft watercolor wash + fine speckle on top
    filterBoldId: make("inkwobble-bold", { freq: 0.03,  amp: 6.6, tremor: 2, wash: 0.4,  washFreq: 0.01, fine: 0.25, fineFreq: 0.4, seed: 3 }),
    // data lines: gentler wash so thin strokes stay continuous
    filterLineId: make("inkwobble-line", { freq: 0.03,  amp: 4.5, tremor: 2, wash: 0.25, washFreq: 0.01, fine: 0.15, fineFreq: 0.4, seed: 5 }),
  };
}

const INK_GRAIN = {
  watercolor: [
    // big soft pooling
    { freq: 0.004, octaves: 2, contrast: 1.6, bright: 0,     strength: 0.35 },
    // mid blotches, only in patches
    { freq: 0.018, octaves: 3, contrast: 2.2, bright: -0.1,  strength: 0.30, warp: 14,
      mod: { freq: 0.007, octaves: 2, contrast: 2.5, bright: 0 } },
    // fine speckle, only in patches (different patches from above)
    { freq: 0.30,  octaves: 2, contrast: 3.0, bright: -0.15, strength: 0.35,
      mod: { freq: 0.012, octaves: 2, contrast: 3.0, bright: 0.05 } },
    // dark pigment flecks, sparse
    { freq: 0.09,  octaves: 2, contrast: 3.5, bright: -0.2,  strength: 0.25, mode: "dark",
      mod: { freq: 0.02, octaves: 2, contrast: 3, bright: 0 } },
  ],
};

function installLayeredGrainFilter(defs, filterId, { layers = null, seed = 1, wash = 0.4, washFreq = 0.01,
    fine = 0.25, fineFreq = 0.4, grain = null, brush = null, region = null } = {}) {
  // back-compat: no layers given -> the old two-layer wash + fine
  const L = layers || [
    { freq: washFreq, octaves: 2, contrast: 2.2, bright: -0.1, strength: wash },
    { freq: fineFreq, octaves: 2, contrast: 2.2, bright: -0.1, strength: fine },
  ];

  // noise -> alpha matte D in [0,1]
    const matte = (cfg, sd, out) => {
    const { freq, octaves = 2, contrast = 2, bright = 0, warp = 0 } = cfg;
    const [fx, fy = fx] = String(freq).trim().split(/\s+/).map(Number);
    const off = (0.5 - 0.5 * contrast + bright).toFixed(4);
    let s = `<feTurbulence type="fractalNoise" baseFrequency="${fx} ${fy}" numOctaves="${octaves}" seed="${sd}" result="${out}t"/>`;
    let src = `${out}t`;
    if (warp > 0) {
      s += `<feTurbulence type="fractalNoise" baseFrequency="${(fx * 0.25).toFixed(5)} ${(fy * 0.25).toFixed(5)}" numOctaves="1" seed="${sd + 5}" result="${out}w"/>
            <feDisplacementMap in="${out}t" in2="${out}w" scale="${warp}" xChannelSelector="R" yChannelSelector="G" result="${out}d"/>`;
      src = `${out}d`;
    }
    s += `<feColorMatrix in="${src}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${contrast} 0 0 0 ${off}" result="${out}"/>`;
    return s;
  };

  let body = "";
  let cur = "SourceGraphic";
  L.forEach((cfg, i) => {
    const sd = seed + i * 37;
    body += matte(cfg, sd, `d${i}`);
    let dn = `d${i}`;
    if (cfg.mod) {                                   // modulator: multiply the two mattes
      body += matte(cfg.mod, sd + 19, `m${i}`);
      body += `<feComposite in="d${i}" in2="m${i}" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="dm${i}"/>`;
      dn = `dm${i}`;
    }
    const s = cfg.strength ?? 0.3;
    if (!cfg.mode || cfg.mode === "knock") {
      body += `<feColorMatrix in="${dn}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${(-s).toFixed(3)} 0 0 0 1" result="k${i}"/>
               <feComposite in="${cur}" in2="k${i}" operator="in" result="r${i}"/>`;
    } else {
      const col = d3.color(cfg.color || (cfg.mode === "light" ? "#fff" : "#000"));
      const [cr, cg, cb] = [col.r / 255, col.g / 255, col.b / 255].map((v) => v.toFixed(3));
      body += `<feColorMatrix in="${dn}" type="matrix" values="0 0 0 0 ${cr}  0 0 0 0 ${cg}  0 0 0 0 ${cb}  0 0 0 ${s} 0" result="o${i}"/>
               <feComposite in="o${i}" in2="${cur}" operator="atop" result="r${i}"/>`;
    }
    cur = `r${i}`;
  });

  const R = region || { x: -200, y: -200, w: 2400, h: 2400 };
  defs.append("filter")
    .attr("id", filterId)
    .attr("filterUnits", "userSpaceOnUse")
    .attr("color-interpolation-filters", "sRGB")
    .attr("x", R.x).attr("y", R.y).attr("width", R.w).attr("height", R.h)
    .html(body);
  return filterId;
}

/** Jittered, hand-wavered line through already-projected pixel points. */
function inkLinePath(points, seed = 0, opts = {}) {
  const { vertexJitter = 1.2, bow = 0.02, maxBow = 4, corner = 18 } = opts;
  if (!points || points.length < 2) return "";

  const rand = inkRng(seed);
  const r = () => rand() * 2 - 1;
  const f = (v) => v.toFixed(2);

  const pts = points.map(([x, y]) => [x + r() * vertexJitter, y + r() * vertexJitter]);

  const seg = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const off = r() * Math.min(maxBow, len * bow);
    return ` C${f(a[0] + dx / 3 + nx * off)},${f(a[1] + dy / 3 + ny * off)}` +
           ` ${f(a[0] + (2 * dx) / 3 + nx * off)},${f(a[1] + (2 * dy) / 3 + ny * off)}` +
           ` ${f(b[0])},${f(b[1])}`;
  };

  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  let cur = pts[0];

  for (let i = 1; i < pts.length; i++) {
    if (i < pts.length - 1) {
      const prev = pts[i - 1], v = pts[i], next = pts[i + 1];
      const l1 = Math.hypot(v[0] - prev[0], v[1] - prev[1]) || 1;
      const l2 = Math.hypot(next[0] - v[0], next[1] - v[1]) || 1;
      const rad = Math.min(corner, l1 / 2, l2 / 2);

      const entry = [v[0] - ((v[0] - prev[0]) / l1) * rad, v[1] - ((v[1] - prev[1]) / l1) * rad];
      const exit  = [v[0] + ((next[0] - v[0]) / l2) * rad, v[1] + ((next[1] - v[1]) / l2) * rad];

      d += seg(cur, entry);
      d += ` Q${f(v[0])},${f(v[1])} ${f(exit[0])},${f(exit[1])}`;
      cur = exit;
    } else {
      d += seg(cur, pts[i]);
    }
  }
  return d;
}

function installGrainFilter(defs, filterId, opts = {}) {
  return installLegacyGrainFilter(defs, filterId, opts);   // always the short one, as before
}
window.installLayeredGrainFilter = installLayeredGrainFilter;

/** Hand-ruled straight stroke: subdivided, bowed, jittered perpendicular to its direction. */
function inkStrokePath(x0, y0, x1, y1, seed = 0, { jitter = 1.2, step = 30, bow = 0.01 } = {}) {
  const rand = inkRng(seed), r = () => rand() * 2 - 1;
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const n = Math.max(2, Math.round(len / step));
  const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
  const b = r() * Math.min(4, len * bow);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const o = Math.sin(Math.PI * t) * b + r() * jitter;
    pts.push([x0 + (x1 - x0) * t + nx * o, y0 + (y1 - y0) * t + ny * o]);
  }
  return d3.line().curve(d3.curveCatmullRom.alpha(0.5))(pts);
}

/** Hand-ruled rectangle: smooth wobbly edges, sharp corners. Pure geometry, so it antialiases cleanly. */
function inkRectPath(x, y, w, h, seed = 0, { jitter = 2, step = 28 } = {}) {
  const rand = inkRng(seed), r = () => rand() * 2 - 1;
  const j = Math.min(jitter, Math.min(w, h) * 0.15);        // tiny bars stay tidy
  const c = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
    .map(([cx, cy]) => [cx + r() * j * 0.6, cy + r() * j * 0.6]);
  const line = d3.line().curve(d3.curveCatmullRom.alpha(0.5));
  let d = "";
  for (let k = 0; k < 4; k++) {
    const [x0, y0] = c[k], [x1, y1] = c[(k + 1) % 4];
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const n = Math.max(2, Math.round(len / step));
    const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    const bow = r() * Math.min(2.5, len * 0.015);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const edge = i === 0 || i === n;                       // corners stay put
      const o = (edge ? 0 : r() * j) + Math.sin(Math.PI * t) * bow;
      pts.push([x0 + (x1 - x0) * t + nx * o, y0 + (y1 - y0) * t + ny * o]);
    }
    const seg = line(pts);
    d += k === 0 ? seg : seg.replace(/^M/, "L");
  }
  return d + "Z";
}

/** Grain only (no displacement): soft watercolor wash + fine speckle. One call per shape, each with its own seed. */
function installLegacyGrainFilter(defs, filterId, { wash = 0.4, washFreq = 0.01, fine = 0.25, fineFreq = 0.4, seed = 1, region = null } = {}) {
  const R = region || { x: -200, y: -200, w: 2400, h: 2400 };
  const mask = (amt) =>
    `0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${(-2.2 * amt).toFixed(3)} 0 0 0 ${(1 + 0.7 * amt).toFixed(3)}`;
  defs.append("filter")
    .attr("id", filterId)
    .attr("filterUnits", "userSpaceOnUse")
    .attr("color-interpolation-filters", "sRGB")
    .attr("x", R.x).attr("y", R.y).attr("width", R.w).attr("height", R.h)
    .html(`
      <feTurbulence type="fractalNoise" baseFrequency="${washFreq}" numOctaves="2" seed="${seed}" result="nw"/>
      <feColorMatrix in="nw" type="matrix" values="${mask(wash)}" result="mw"/>
      <feComposite in="SourceGraphic" in2="mw" operator="in" result="g1"/>
      <feTurbulence type="fractalNoise" baseFrequency="${fineFreq}" numOctaves="2" seed="${seed + 17}" result="nf"/>
      <feColorMatrix in="nf" type="matrix" values="${mask(fine)}" result="mf"/>
      <feComposite in="g1" in2="mf" operator="in"/>
    `);
  return filterId;
}

/** Replaces d3's straight axis line + ticks with hand-drawn ones; tick text stays crisp. */
/** Straight, crisp axes. Same signature as before so callers don't change. */
function inkAxis(g, axis, orient, length, seed, filterId, hs = 1) {
  g.call(axis.tickSizeOuter(0));
  g.select(".domain")
    .attr("stroke", "currentColor").attr("stroke-width", 1.5).attr("stroke-linecap", "square");
  g.selectAll(".tick line")
    .attr("stroke", "currentColor").attr("stroke-width", 1.5);
}

if (typeof window !== "undefined") {
  window.inkNextId = inkNextId;
  window.inkSeededNoise = inkSeededNoise;
  window.inkRng = inkRng;
  window.installInkFilters = installInkFilters;
  window.inkLinePath = inkLinePath;
  window.inkStrokePath = inkStrokePath;
  window.inkRectPath = inkRectPath;
  window.inkAxis = inkAxis;
  window.installGrainFilter = installGrainFilter;
  window.INK_GRAIN = INK_GRAIN;
  window.installBrushGrain = installBrushGrain;
}