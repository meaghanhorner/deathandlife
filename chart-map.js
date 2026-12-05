/**
 * chart-map.js — hand-inked geographic map (light: no SVG filters).
 * Depends on: ink.js (inkNextId). Everything else is in this file.
 *
 * - Edge wobble is in the path coordinates (shared borders wobble identically, no gaps).
 * - Grain is ONE mask of a few plain paths: strokes are real holes, so whatever is behind
 *   the map (e.g. a streets layer) shows through. The mask is not zoomed, so grain size stays fixed.
 */

const MAP_GRAIN = [
  { length: [50, 170], thick: [9, 24],    density: 0.12, dry: 0.5,  patch: 200, alpha: [0.10, 0.25], angle: -14, spread: 9 },
  { length: [30, 100], thick: [2, 5],     density: 0.22, dry: 0.45, patch: 110, alpha: [0.18, 0.45], angle: -14, spread: 7 },
  { length: [4, 14],   thick: [1.2, 2.4], density: 0.35, dry: 0.35, patch: 80,  alpha: [0.16, 0.40], angle: -14, spread: 30 },
];

function __mapRng(seed) {
  let s = ((seed + 1) * 2654435761) >>> 0;
  return () => {
    s += 0x6d2b79f5; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function __mapNoise(rng, cols, rows) {
  const g = Array.from({ length: rows + 1 }, () => Array.from({ length: cols + 1 }, () => rng()));
  return (u, v) => {
    const fx = u * cols, fy = v * rows;
    const ix = Math.max(0, Math.min(cols - 1, Math.floor(fx))), iy = Math.max(0, Math.min(rows - 1, Math.floor(fy)));
    const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    return (g[iy][ix] * (1 - sx) + g[iy][ix + 1] * sx) * (1 - sy) + (g[iy + 1][ix] * (1 - sx) + g[iy + 1][ix + 1] * sx) * sy;
  };
}
const __mapSmooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Smooth displacement depending only on position, so shared borders wobble identically. */
function inkWobbleXY(x, y, amp) {
  const dx = Math.sin(x * 0.045 + y * 0.031 + 1.3) + 0.6 * Math.sin(x * 0.11 - y * 0.09 + 2.1) + 0.3 * Math.sin(x * 0.27 + y * 0.21);
  const dy = Math.sin(x * 0.037 - y * 0.05 + 0.4) + 0.6 * Math.sin(x * 0.1 + y * 0.12 + 4.2) + 0.3 * Math.sin(x * 0.23 - y * 0.29);
  return [x + (dx * amp) / 1.9, y + (dy * amp) / 1.9];
}

function inkGeoPath(feature, proj, plainPath, { step = 10, amp = 2 } = {}) {
  const g = feature.geometry;
  if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon") || amp <= 0) return plainPath(feature);
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  let d = "";
  polys.forEach((rings) => rings.forEach((ring) => {
    const pts = ring.map((c) => proj(c)).filter(Boolean);
    if (pts.length < 3) return;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let k = 0; k < n; k++) out.push(inkWobbleXY(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, amp));
    }
    d += "M" + out.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join("L") + "Z";
  }));
  return d;
}

/** Directional brush grain as ONE mask made of a few plain paths. Strokes become real holes. */
function inkGrainMask(defs, maskId, bounds, layers, { seed = 9 } = {}) {

  const [[x0, y0], [x1, y1]] = bounds, w = x1 - x0, h = y1 - y0;
  const rand = __mapRng(seed), r = () => rand() * 2 - 1;
  const m = defs.append("mask").attr("id", maskId).attr("maskUnits", "userSpaceOnUse")
    .attr("x", x0 - 20).attr("y", y0 - 20).attr("width", w + 40).attr("height", h + 40);
    const mg = m.append("g").attr("class", "hdc-grain-zoom");
  mg.append("rect").attr("x", x0 - 20).attr("y", y0 - 20).attr("width", w + 40).attr("height", h + 40).attr("fill", "#fff");
  const g = mg.append("g").attr("fill", "none").attr("stroke", "#000").attr("stroke-linecap", "round");
  const NA = 4, NT = 3;
  layers.forEach((L, li) => {
        const { length = [40, 140], thick = [1, 3], density = 1, dry = 0.5, patch = 90,
            alpha = [0.1, 0.4], angle = 0, spread = 2, soft = 0 } = L;
                const lg = g.append("g");
    if (soft > 0) {
      const fid = `${maskId}-soft${li}`;
      defs.append("filter").attr("id", fid).attr("filterUnits", "userSpaceOnUse")
        .attr("x", x0 - 20).attr("y", y0 - 20).attr("width", w + 40).attr("height", h + 40)
        .append("feGaussianBlur").attr("stdDeviation", soft / 3);
      lg.attr("filter", `url(#${fid})`);
    }
    const vn = __mapNoise(__mapRng(seed * 7 + li * 13), Math.max(2, Math.ceil(w / patch) + 1), Math.max(2, Math.ceil(h / patch) + 1));
    const n = Math.round((w * h / 1000) * density * 6);
    const buckets = {};
    for (let i = 0; i < n; i++) {
      const px = x0 + rand() * w, py = y0 + rand() * h;
      if (rand() > __mapSmooth(1 - dry - 0.12, 1 - dry + 0.12, vn((px - x0) / w, (py - y0) / h))) continue;
      const len = length[0] + rand() * (length[1] - length[0]);
      const a = ((angle + r() * spread) * Math.PI) / 180;
      const dx = Math.cos(a) * len, dy = Math.sin(a) * len;
      const bow = r() * Math.min(3, len * 0.04), nx = -Math.sin(a), ny = Math.cos(a);
      const key = Math.min(NA - 1, Math.floor(rand() * NA)) + "," + Math.min(NT - 1, Math.floor(rand() * NT));
      (buckets[key] = buckets[key] || []).push(
        `M${(px - dx / 2).toFixed(0)},${(py - dy / 2).toFixed(0)}Q${(px + nx * bow).toFixed(0)},${(py + ny * bow).toFixed(0)} ${(px + dx / 2).toFixed(0)},${(py + dy / 2).toFixed(0)}`);
    }
    Object.entries(buckets).forEach(([k, segs]) => {
      const [ai, ti] = k.split(",").map(Number);
      lg.append("path").attr("d", segs.join(""))
        .attr("stroke-opacity", (alpha[0] + ((alpha[1] - alpha[0]) * (ai + 0.5)) / NA).toFixed(2))
        .attr("stroke-width", (thick[0] + ((thick[1] - thick[0]) * (ti + 0.5)) / NT).toFixed(1));
    });
  });
  return maskId;
}

function createHandDrawnMap(opts) {
  const {
    container,
    geojson,
    valueByFeature = () => null,
    colorScale,
    title = "",
    subtitle = "",
    width = 860,
    height = 1100,
    projection,
    strokeOnly = false,
    zoomScale = 1,
    zoomCenter = [0.5, 0.5],
    startZoomed = false,
    handScale = 1,          // edge wobble (0 = straight)
    wobbleStep = 10,        // px between wobble points; larger = lighter
    strokeColor = "#33302a",
    strokeWidth = 1.2,      // line between neighborhoods
    grain = LOW_END ? null : MAP_GRAIN,     // brush grain layers; null = off
    grainSeed = 9,
  } = opts;

  const instanceId = inkNextId("hdc-map");
  const root = d3.select(container);
  root.html("").classed("hand-drawn-chart", true).attr("data-instance", instanceId);

  if (title) root.append("h3").attr("class", "hdc-title").text(title);
  if (subtitle) root.append("h5").attr("class", "hdc-subtitle").text(subtitle);

  const svg = root
    .append("svg")
    .attr("class", "hdc-main")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMid meet");
  const clipId = `${instanceId}-clip`;

  svg.append("clipPath").attr("id", clipId)
    .append("rect")
    .attr("width", width)
    .attr("height", height);

  const defs = svg.append("defs");

  const g = svg.append("g")
    .attr("class", "hdc-zoom-group")
    .attr("clip-path", `url(#${clipId})`);

  const cleanFeatures = geojson.features.filter((f) => f.geometry != null);

  if (cleanFeatures.length < geojson.features.length) {
    console.warn(
      `createHandDrawnMap: dropped ${geojson.features.length - cleanFeatures.length} feature(s) with null/missing geometry`,
      geojson.features.filter((f) => f.geometry == null).map((f) => f.properties)
    );
  }

  // build a cleaned FeatureCollection so fitSize sees the same set as the paths
  const cleanGeojson = { ...geojson, features: cleanFeatures };

  const proj = (projection || d3.geoMercator()).fitSize([width, height], cleanGeojson);
  const path = d3.geoPath(proj);
  const shapeOf = (d) => inkGeoPath(d, proj, path, { step: wobbleStep, amp: 2.2 * handScale });

  const color = colorScale || (() => "#d4dfa8");

  // grain mask sits on an UNZOOMED wrapper so the grain stays the same size when the map zooms
  const maskAttr = grain && !strokeOnly
    ? `url(#${inkGrainMask(defs, `${instanceId}-grain`, [[0, 0], [width, height]], grain, { seed: grainSeed })})`
    : null;
  const wrap = g.append("g").attr("class", "hdc-grain-wrap").attr("mask", maskAttr);
  const inner = wrap.append("g").attr("class", "hdc-inner");
  const grainZoom = defs.select(".hdc-grain-zoom");

const tip = d3.select("body").selectAll("div.hdc-tooltip").data([0]).join("div")
    .attr("class", "hdc-tooltip").style("position", "fixed").style("pointer-events", "none").style("opacity", 0);

  inner.selectAll("path.hdc-feature")
    .data(cleanFeatures)
    .join("path")
    .attr("class", "hdc-feature")
    .attr("d", shapeOf)
    .attr("fill", strokeOnly ? "none" : (d) => color(valueByFeature(d)))
    .attr("fill-opacity", strokeOnly ? null : 1)
    .attr("stroke", strokeOnly ? (d) => color(valueByFeature(d)) : strokeColor)
    .attr("stroke-width", strokeOnly ? 3 : strokeWidth)
    .attr("stroke-linecap", strokeOnly ? "round" : null)
    .attr("stroke-linejoin", "round")
    .attr("vector-effect", "non-scaling-stroke")
    .on("mousemove", (e, d) => tip.style("opacity", 1)
      .style("left", e.clientX + 12 + "px").style("top", e.clientY + 12 + "px")
      .text((d.properties && d.properties.name) || ""))
    .on("mouseleave", () => tip.style("opacity", 0));

  // --- two zoom states: full view and zoomed view ---
  const cx = width * zoomCenter[0];
  const cy = height * zoomCenter[1];
  const fullTransform = "translate(0, 0) scale(1)";
  const zoomedTransform =
    `translate(${cx - cx * zoomScale}, ${cy - cy * zoomScale}) scale(${zoomScale})`;

  inner.attr("transform", startZoomed ? zoomedTransform : fullTransform);
  grainZoom.attr("transform", startZoomed ? zoomedTransform : fullTransform);

    function zoomTo(zoomed, duration = 1800) {
    const tf = zoomed ? zoomedTransform : fullTransform;
    inner.interrupt().transition().duration(duration).ease(d3.easeCubicInOut).attr("transform", tf);
    grainZoom.interrupt().transition().duration(duration).ease(d3.easeCubicInOut).attr("transform", tf);
  }

  return { id: instanceId, projection: proj, path, svg, g: inner, zoomTo };
}

if (typeof window !== "undefined") {
  window.createHandDrawnMap = createHandDrawnMap;
}