function createHandDrawnBarChart(opts) {
  const {
    container, categories, data,
    width = 720, mainHeight = 460,
    margin = { top: 30, right: 20, bottom: 50, left: 55 },
    horizontal = false, stacked = true, responsive = true,
    gridlines = false, barPadding = 0.2, strokeDarken = 0.4,
    handScale = 1, wobbleStep = 28, tooltipUnit = "", valueAxisLabel = "",
    valueLabels = null, yFormat = d3.format(","),
    wash = 0.4, washFreq = 0.01, fine = 0.25, fineFreq = 0.4,
    grain = null, brush = null, outlineWidth = 1.8, outlineOpacity = 1,
  } = opts;

  const id = inkNextId("hdb");
  const hs = handScale;
  const root = d3.select(container).classed("hand-drawn-chart", true).style("position", "relative");
  root.html("");

  const svg = root.append("svg")
    .attr("viewBox", `0 0 ${width} ${mainHeight}`)
    .style("width", "100%").style("max-width", responsive ? `${width}px` : null)
    .attr("width", responsive ? null : width).attr("height", responsive ? null : mainHeight);
  const defs = svg.append("defs");
  const { filterId } =installInkFilters(defs, id, hs, { x: -20, y: -20, w: width + 40, h: mainHeight + 40 });

  const iw = width - margin.left - margin.right;
  const ih = mainHeight - margin.top - margin.bottom;
  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  // ---- data -> rows of segments ----
  const xs = data[0].values.map((v) => v.x);
  const color = Object.fromEntries(categories.map((c) => [c.key, c.color]));
  const label = Object.fromEntries(categories.map((c) => [c.key, c.label]));
  const rows = xs.map((x, i) => {
    let acc = 0;
    const segs = data.map((s) => {
      const v = s.values[i].y || 0;
      const seg = { key: s.key, x, v, a: stacked ? acc : 0, b: stacked ? acc + v : v };
      if (stacked) acc += v;
      return seg;
    }).filter((s) => s.v > 0);
    return { x, segs, total: d3.max(segs, (s) => s.b) || 0 };
  });

  // ---- scales ----
  const band = d3.scaleBand().domain(xs).range([0, horizontal ? ih : iw]).padding(barPadding);
  const val = d3.scaleLinear()
    .domain([0, (d3.max(rows, (r) => r.total) || 1) * 1.12]).nice()
    .range(horizontal ? [0, iw] : [ih, 0]);
  const sub = d3.scaleBand().domain(data.map((s) => s.key)).range([0, band.bandwidth()]).padding(0.05);

  // ---- gridlines ----
  if (gridlines) {
    val.ticks(5).forEach((t, i) => {
      const p = val(t);
      g.append("path")
        .attr("d", horizontal ? inkStrokePath(p, 0, p, ih, 90 + i, { jitter: 1 * hs })
                              : inkStrokePath(0, p, iw, p, 90 + i, { jitter: 1 * hs }))
        .attr("fill", "none").attr("stroke", "#000").attr("stroke-opacity", 0.12)
        .attr("stroke-width", 1).attr("filter", `url(#${filterId})`);
    });
  }

  // ---- tooltip ----
  const tip = root.append("div").attr("class", "hdc-tip")
    .style("position", "absolute").style("pointer-events", "none").style("opacity", 0)
    .style("z-index", 1000).style("white-space", "nowrap")
    .style("background", "#fbf3dc").style("color", "#3a2e2a")
    .style("border", "none").style("border-radius", "3px")
    .style("padding", "6px 9px").style("font-size", "12px").style("line-height", "1.35")
    .style("box-shadow", "none");

  // ---- bars: grainy fill (own filter per bar) + crisp, unfiltered outlines ----
  const bars = g.append("g");
  const hitList = [];

  rows.forEach((row, i) => {
    row.segs.forEach((s, j) => {
      const p = band(s.x) + (stacked ? 0 : sub(s.key));
      const t = stacked ? band.bandwidth() : sub.bandwidth();
      const [rx, ry, rw, rh] = horizontal
        ? [val(s.a), p, val(s.b) - val(s.a), t]
        : [p, val(s.b), t, val(s.a) - val(s.b)];
      const seed = i * 31 + j * 7;
      const stroke = d3.color(color[s.key]).darker(strokeDarken * 2).formatHex();
      const opt = { jitter: 2 * hs, bowScale: hs, step: wobbleStep };

      const grainId = installGrainFilter(defs, `${id}-grain-${i}-${j}`, {
        layers: grain, seed: seed + 3,
        region: { x: rx - 12, y: ry - 12, w: Math.max(rw, 0) + 24, h: Math.max(rh, 0) + 24 },
      });

      const brushId = brush && !LOW_END ? installBrushGrain(defs, `${id}-brush-${i}-${j}`, {
        x: rx, y: ry, w: Math.max(rw, 0), h: Math.max(rh, 0), seed: seed + 9, layers: brush,
      }) : null;

      bars.append("path").attr("d", inkRectPath(rx, ry, rw, rh, seed, opt))
        .attr("fill", color[s.key]).attr("stroke", "none")
        .attr("filter", LOW_END ? null : `url(#${grainId})`)
        .attr("mask", brushId ? `url(#${brushId})` : null);

      if (outlineWidth > 0) {
        bars.append("path").attr("d", inkRectPath(rx, ry, rw, rh, seed, opt))
          .attr("fill", "none").attr("stroke", stroke)
          .attr("stroke-width", outlineWidth).attr("stroke-opacity", outlineOpacity)
          .attr("stroke-linejoin", "round");
      }

      hitList.push({ rx, ry, rw, rh, s });
    });

    if (valueLabels && row.total) {
      const c = band(row.x) + band.bandwidth() / 2;
      g.append("text").attr("class", "hdc-value-label")
        .attr("text-anchor", horizontal ? "start" : "middle")
        .attr("x", horizontal ? val(row.total) + 8 : c)
        .attr("y", horizontal ? c : val(row.total) - 8)
        .attr("dy", horizontal ? "0.35em" : 0)
        .style("pointer-events", "none")
        .text(valueLabels(row.total));
    }
  });

  // ---- hit layer: transparent, on top of the bars ----
  const hits = g.append("g");
  hitList.forEach(({ rx, ry, rw, rh, s }) => {
    hits.append("rect")
      .attr("x", rx).attr("y", ry)
      .attr("width", Math.max(rw, 0)).attr("height", Math.max(rh, 0))
      .attr("fill", "transparent").style("pointer-events", "all")
      .on("mousemove", (e) => {
        const [mx, my] = d3.pointer(e, root.node());
                const head = (opts.tooltipShowSeries === false) ? "" : `<b>${label[s.key]}</b><br>`;
        tip.html(`${head}<b>${s.x}: ${s.v.toLocaleString()} ${tooltipUnit}</b>`)
          .style("left", `${mx + 12}px`).style("top", `${my - 10}px`).style("opacity", 1);
      })
      .on("mouseleave", () => tip.style("opacity", 0));
  });

  // ---- axes (straight) ----
  const catG = g.append("g").attr("class", "hdc-axis");
  const valG = g.append("g").attr("class", "hdc-axis");
  if (horizontal) {
    inkAxis(catG, d3.axisLeft(band), "left", ih, 1, filterId, hs);
    valG.attr("transform", `translate(0,${ih})`);
    inkAxis(valG, d3.axisBottom(val).ticks(5).tickFormat(yFormat), "bottom", iw, 2, filterId, hs);
  } else {
    catG.attr("transform", `translate(0,${ih})`);
    inkAxis(catG, d3.axisBottom(band), "bottom", iw, 1, filterId, hs);
    inkAxis(valG, d3.axisLeft(val).ticks(5).tickFormat(yFormat), "left", ih, 2, filterId, hs);
  }

  if (valueAxisLabel) {
    const t = g.append("text").attr("class", "hdc-axis-label").attr("text-anchor", "middle");
    horizontal
      ? t.attr("x", iw / 2).attr("y", ih + margin.bottom - 8)
      : t.attr("transform", `translate(${-margin.left + 14},${ih / 2}) rotate(-90)`);
    t.text(valueAxisLabel);
  }

  return { id, destroy: () => root.html("") };
}