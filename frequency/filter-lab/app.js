(() => {
  "use strict";
  const $ = (id) => document.getElementById(id), lab = globalThis.FilterLab;
  const page = new URLSearchParams(location.search).get("view") || "temperature";
  const raw = "var(--raw)", green = "var(--accent)", warm = "var(--warm)";
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const fmt = (n) => n.toLocaleString("en-US");
  const size = (svg, height) => {
    svg.replaceChildren();
    const w = Math.max(260, svg.clientWidth);
    svg.setAttribute("viewBox", `0 0 ${w} ${height}`);
    return w;
  };
  function node(svg, tag, attributes, text) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
    if (text !== undefined) el.textContent = text;
    svg.append(el);
    return el;
  }
  function label(svg, x, y, text, anchor = "middle", color) {
    const t = node(svg, "text", { x, y, "text-anchor": anchor }, text);
    if (color) {
      t.style.fill = color;
      t.classList.add("caption");
    }
    return t;
  }
  const line = (svg, x1, y1, x2, y2, stroke = "var(--line)", options = {}) =>
    node(svg, "line", { x1, y1, x2, y2, stroke, ...options });
  const box = (svg, left, top, right, bottom, color = "var(--tint)") =>
    node(svg, "rect", { x: left, y: top, width: right - left, height: bottom - top, fill: color });
  function curve(svg, points, color, width = 2, dash = "") {
    return node(svg, "path", {
      d: "M" + points.join("L"),
      stroke: color,
      fill: "none",
      "stroke-width": width,
      "stroke-linejoin": "round",
      "stroke-dasharray": dash || "none",
    });
  }
  const point = (x, y) => x.toFixed(2) + "," + y.toFixed(2);
  // Keep both extremes per pixel when a long record is zoomed out.
  function trace(svg, values, start, end, x, y, color, width, dash) {
    const points = [], stride = Math.ceil((end - start + 1) / svg.clientWidth);
    for (let i = start; i <= end; i += stride) {
      let lo = i, hi = i;
      for (let j = i + 1; j < Math.min(i + stride, end + 1); ++j) {
        if (values[j] < values[lo]) lo = j;
        if (values[j] > values[hi]) hi = j;
      }
      const a = Math.min(lo, hi), b = Math.max(lo, hi);
      points.push(point(x(a), y(values[a])));
      if (a !== b) points.push(point(x(b), y(values[b])));
    }
    return curve(svg, points, color, width, dash);
  }
  function axes(svg, left, right, top, bottom, ticks, y, xTicks, title) {
    for (const v of ticks) {
      line(svg, left, y(v), right, y(v));
      label(svg, left - 7, y(v) + 4, +v.toFixed(2), "end");
    }
    for (const [px, text] of xTicks) {
      line(svg, px, top, px, bottom);
      label(svg, px, bottom + 17, text, px < left + 12 ? "start" : px > right - 12 ? "end" : "middle");
    }
    if (title) label(svg, (left + right) / 2, bottom + 36, title);
  }
  function group(key, value) {
    document.querySelectorAll(`[data-${key}]`).forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset[key] === String(value))
    );
  }
  function buttons(key, fn) {
    document.querySelectorAll(`[data-${key}]`).forEach((b) => b.onclick = () => fn(b.dataset[key]));
  }
  function schedule(fn) {
    let frame;
    return () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fn);
    };
  }
  async function get(name) {
    const res = await fetch("../" + name);
    if (!res.ok) throw Error("Could not load " + name);
    return res;
  }

  async function temperature() {
    const csv = await (await get("shani_temperature.csv")).text();
    const rows = csv.trim().split("\n").slice(1);
    const values = Float64Array.from(rows, (s) => Number(s.split(",")[1]));
    const july = [];
    rows.forEach((r, i) => {
      if (r.slice(5, 7) === "07") july.push(i);
    });
    const model = lab.temperature(values), total = values.length / 12;
    const julyRange = (x) => lab.julyProfile(x, july).range.toFixed(1);
    const originalRange = julyRange(values);
    const date = (day) =>
      new Date(Date.UTC(2000, 0, 1 + day)).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
    const min = 1 / model.hours, max = 0.25;
    const freq = (v) => min * (max / min) ** (v / 10000);
    const fraction = (f) => Math.log(f / min) / Math.log(max / min);
    const readout = (f) => {
      const hours = 1 / f;
      return `${+f.toPrecision(4)} · ${
        hours < 72 ? +hours.toFixed(1) + " h" : fmt(+(hours / 24).toFixed(1)) + " d"
      }`;
    };
    const position = $("position");
    const spectra = [$("temp-spectrum"), $("linear-spectrum")];
    const scales = new Map();
    const { hours, peaks } = model;
    let type, low, high, filtered, days, drag;
    let singleCutoff, bandCutoffs, measure, layout, probeBin;
    const isPeak = () => type === "one" || type === "three";
    const isBand = () => type === "band" || type === "stop";

    // Identify the same FFT bin on two different horizontal axes.
    function markBin(i) {
      probeBin = i;
      const f = i / hours, period = hours / i;
      const duration = period >= 72 ? fmt(+(period / 24).toFixed(2)) + " d" : +period.toFixed(2) + " h";
      $("probe").value = `${duration} ↔ ${+f.toPrecision(4)} cycles/h`;
      for (const { x, y, marker } of scales.values()) {
        marker.setAttribute("cx", x(f));
        marker.setAttribute("cy", y(model[measure][i]));
      }
    }

    function drawSpectrum() {
      const peak = isPeak(), data = model[measure];
      const ceiling = Math.ceil(peak ? data[peaks[1]] : Math.max(...data));
      const lo = peak ? 1 / 24 - 0.00015 : min, hi = peak ? 1 / 24 + 0.00015 : max;
      const top = 10, bottom = 83, left = 31;
      const y = (v) => bottom - (bottom - top) * v / ceiling;
      for (const svg of spectra) {
        const width = size(svg, 124), right = width - 10;
        const log = svg === spectra[0];
        const start = log ? lo : (peak ? lo : 0);
        const x = (f) =>
          left +
          (right - left) * (log ? Math.log(f / start) / Math.log(hi / start) : (f - start) / (hi - start));
        const inverse = (px) => {
          const t = clamp((px - left) / (right - left), 0, 1);
          return log ? start * (hi / start) ** t : Math.max(min, start + (hi - start) * t);
        };
        const a = x(low), b = x(high);
        if (!peak) {
          if (type === "low" || type === "stop") box(svg, left, top, a, bottom);
          if (type === "high") box(svg, a, top, right, bottom);
          if (type === "band") box(svg, a, top, b, bottom);
          if (type === "stop") box(svg, b, top, right, bottom);
        }
        let ticks;
        if (peak) {
          ticks = peaks.map(
            (i) => [x(i / hours), log ? (hours / i).toFixed(2) + " h" : (i / hours).toFixed(5)],
          );
        } else if (log) {
          const periods = width < 450
            ? [[8766, "1 yr"], [720, "30 d"], [24, "24 h"], [4, "4 h"]]
            : [[8766, "1 yr"], [720, "30 d"], [168, "7 d"], [24, "24 h"], [4, "4 h"]];
          ticks = periods.map(([p, t]) => [x(1 / p), t]);
        } else {
          ticks = [0, 0.05, 0.1, 0.15, 0.2, 0.25].map((f) => [x(f), f]);
        }
        axes(
          svg,
          left,
          right,
          top,
          bottom,
          [0, ceiling / 2, ceiling],
          y,
          ticks,
          log ? "Period (log) · frequency increases →" : "Frequency (cycles/h) · linear scale",
        );

        // Preserve the tallest bin at each screen pixel, including the annual
        // peak, which sits right beside zero on the linear axis.
        const cols = new Map();
        for (let i = Math.ceil(lo * hours); i <= Math.floor(hi * hours); ++i) {
          if (peak && peaks.includes(i)) continue;
          const px = Math.round(x(i / hours));
          if (!cols.has(px) || data[i] > data[cols.get(px)]) cols.set(px, i);
        }
        const bars = [];
        for (const [px, i] of cols) bars.push(`M${px} ${bottom}V${y(data[i]).toFixed(2)}`);
        node(svg, "path", { d: bars.join(""), stroke: raw, "stroke-width": 1.7 });
        if (peak) {
          for (const i of peaks) {
            const px = x(i / hours), py = y(data[i]);
            const remove = type === "three" || i === peaks[1];
            cols.set(Math.round(px), i);
            line(svg, px, bottom, px, py, remove ? warm : green, { "stroke-width": 3 });
            label(svg, px, Math.max(11, py - 7), remove ? "×" : "✓", "middle", remove ? warm : green);
          }
        } else {
          for (const [px, id] of isBand() ? [[a, "lower"], [b, "upper"]] : [[a, "lower"]]) {
            line(svg, px, top, px, bottom, green, { "stroke-width": 2 });
            node(svg, "circle", { cx: px, cy: top + 3, r: 5, fill: green });
            const hit = box(svg, px - 10, 0, px + 10, bottom, "transparent");
            hit.classList.add("handle");
            hit.onpointerdown = (e) => {
              drag = id;
              svg.setPointerCapture(e.pointerId);
            };
          }
        }
        const marker = node(svg, "circle", {
          r: 4.1,
          fill: raw,
          stroke: "var(--surface)",
          "stroke-width": 1.4,
          "pointer-events": "none",
        });
        scales.set(svg, { x, y, inverse, marker, cols });
      }
      markBin(probeBin);
      $("pass-key").textContent = peak ? "× Removed   ✓ Kept" : "Kept";
      $("pass-key").classList.toggle("shade", !peak);
      $("temp-caption").textContent = peak
        ? "One cycle per year separates the peaks."
        : "Point to a peak or drag a cutoff.";
    }
    for (const svg of spectra) {
      svg.onpointermove = (e) => {
        const { inverse, cols } = scales.get(svg);
        const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()).x;
        if (drag) {
          changeCutoff(drag, clamp(10000 * fraction(inverse(px)), 0, 10000));
          return;
        }
        // Snap to nearby peaks so the narrow daily bin is easy to find.
        let i = Math.round(inverse(px) * hours);
        for (let j = Math.round(px) - 4; j <= Math.round(px) + 4; ++j) {
          const candidate = cols.get(j);
          if (candidate && model[measure][candidate] > model[measure][i]) i = candidate;
        }
        markBin(i);
      };
      svg.onpointerleave = () => markBin(peaks[1]);
      svg.onlostpointercapture = svg.onpointerup = svg.onpointercancel = () => {
        drag = null;
      };
    }

    function drawSeries() {
      const svg = $("series"),
        width = size(svg, layout === "overlay" ? 205 : 261),
        left = 43,
        right = width - 10;
      const start = +position.value * 12, end = start + days * 12 - 1;
      const x = (i) => left + (right - left) * (i - start) / (end - start);
      $("date").value = date(start / 12);
      position.setAttribute("aria-valuetext", $("date").value);
      $("dates").textContent = date(start / 12) + " – " + date(Math.floor(end / 12));
      const steps = width < 470 ? 2 : 4;
      const xs = Array.from({ length: steps + 1 }, (_, j) => {
        const i = Math.round(start + (end - start) * j / steps);
        const s = rows[i];
        const str = days < 4
          ? s.slice(8, 10) + " · " + s.slice(11, 13) + "h"
          : days < 115
          ? s.slice(8, 10) + "/" + s.slice(5, 7)
          : days < 1800
          ? s.slice(5, 7) + "/" + s.slice(2, 4)
          : s.slice(0, 4);
        return [x(i), str];
      });
      const overlay = layout === "overlay";
      const canAlign = overlay && (type === "high" || type === "band");
      const align = canAlign && $("align").checked;
      $("series-key").hidden = !overlay;
      $("align-field").hidden = !canAlign;
      $("kept-key").textContent = align ? "Filtered (shifted)" : "Filtered";
      svg.setAttribute(
        "aria-label",
        overlay
          ? "Original and kept temperatures on a common scale" + (align ? ", means aligned for display" : "")
          : "Original, kept and removed temperatures on separate scales",
      );
      const stroke = days > 120 ? 1 : 1.8;
      function limits(lo, hi) {
        const step = Math.max(0.1, 10 ** Math.floor(Math.log10(Math.max(hi - lo, 0.1) / 2)));
        lo = Math.floor(lo / step) * step;
        hi = Math.max(lo + step, Math.ceil(hi / step) * step);
        return [lo, hi];
      }
      if (overlay) {
        // A visible-window offset belongs only to the display. Never change
        // the FFT result, the residual, or the 21-year July readout.
        let offset = 0;
        if (align) {
          for (let i = start; i <= end; ++i) offset += filtered.removed[i];
          offset /= end - start + 1;
        }
        let lo = Infinity, hi = -Infinity;
        for (let i = start; i <= end; i++) {
          lo = Math.min(lo, values[i], filtered.kept[i] + offset);
          hi = Math.max(hi, values[i], filtered.kept[i] + offset);
        }
        [lo, hi] = limits(lo, hi);
        const y = (v) => 178 - 166 * (v - lo) / (hi - lo);
        const ticks = Array.from({ length: 5 }, (_, j) => lo + (hi - lo) * j / 4);
        axes(svg, left, right, 12, 178, ticks, y, xs);
        // SVG paints in document order. Separate the foreground curve from
        // the observations at crossings, except when many samples share a pixel.
        const dense = end - start > 2 * (right - left);
        trace(svg, values, start, end, x, y, "var(--observed)", dense ? 1 : 1.65);
        const foreground = trace(
          svg,
          filtered.kept,
          start,
          end,
          x,
          (v) => y(v + offset),
          "var(--filtered)",
          dense ? 2 : 3.6,
        );
        if (!dense) {
          const outline = foreground.cloneNode(false);
          outline.setAttribute("stroke", "var(--surface)");
          outline.setAttribute("stroke-width", 5.6);
          outline.setAttribute("aria-hidden", "true");
          foreground.before(outline);
        }
        $("series-note").textContent = align
          ? `Filtered curve shifted by ${offset >= 0 ? "+" : ""}${offset.toFixed(2)} °C for display only.`
          : canAlign
          ? "This filter removes the mean. Align the curves to compare their shapes."
          : "Both curves use the same temperature scale. Choose 3 panels to see what was removed.";
      } else {
        const parts = [["Original", values, raw], ["Kept", filtered.kept, green], [
          "Removed",
          filtered.removed,
          warm,
        ]];
        for (const [j, [text, data, color]] of parts.entries()) {
          const top = 18 + j * 81, bottom = top + 54;
          let lo = Infinity, hi = -Infinity;
          for (let i = start; i <= end; i++) {
            lo = Math.min(lo, data[i]);
            hi = Math.max(hi, data[i]);
          }
          [lo, hi] = limits(lo, hi);
          const y = (v) => bottom - (bottom - top) * (v - lo) / (hi - lo);
          label(svg, left, top - 6, text, "start", color);
          axes(svg, left, right, top, bottom, [lo, (hi + lo) / 2, hi], y, j === 2 ? xs : []);
          if (j !== 2) for (const [px] of xs) line(svg, px, top, px, bottom);
          trace(svg, data, start, end, x, y, color, stroke);
        }
        $("series-note").textContent = "Original = kept + removed. Each panel has its own vertical scale.";
      }
    }

    function compute() {
      filtered = model.filter(type, low, high);
      $("july").textContent = `${originalRange} → ${julyRange(filtered.kept)} °C`;
      drawSpectrum();
      drawSeries();
    }
    const update = schedule(compute);
    function sync() {
      group("period", 1 / low);
      for (const [id, f] of [["lower", low], ["upper", high]]) {
        $(id).value = Math.round(fraction(f) * 10000);
        $(id + "-value").value = readout(f);
        $(id).setAttribute("aria-valuetext", readout(f));
      }
    }
    function changeCutoff(id, v) {
      if (id === "lower") low = Math.min(freq(v), isBand() ? high / 1.002 : max);
      else high = Math.max(freq(v), low * 1.002);
      if (isBand()) bandCutoffs = [low, high];
      else singleCutoff = low;
      sync();
      update();
    }
    function choose(key) {
      type = key;
      probeBin = peaks[1];
      $("period-presets").hidden = isBand();
      [low, high] = isBand() ? bandCutoffs : [singleCutoff, 0.1];
      group("filter", key);
      $("cutoffs").hidden = isPeak();
      $("upper-field").hidden = !isBand();
      $("lower-label").textContent = isBand() ? "Lower" : "Cutoff";
      $("peak-note").textContent = isPeak()
        ? "Select any filter above to return to the full spectrum."
        : "Compare the average July day across all 21 years.";
      sync();
      compute();
    }
    function zoom() {
      days = Math.round(2 * (total / 2) ** (+$("zoom").value / 1000));
      $("days").value = fmt(days) + " days";
      $("zoom").setAttribute("aria-valuetext", $("days").value);
      position.max = total - days;
      position.disabled = days === total;
    }
    buttons("layout", (value) => {
      layout = value;
      group("layout", layout);
      drawSeries();
    });
    buttons("measure", (value) => {
      measure = value;
      group("measure", measure);
      drawSpectrum();
    });
    buttons("period", (value) => {
      singleCutoff = low = 1 / Number(value);
      sync();
      compute();
    });
    $("align").onchange = drawSeries;
    buttons("filter", choose);
    for (const id of ["lower", "upper"]) $(id).oninput = () => changeCutoff(id, +$(id).value);
    $("zoom").oninput = () => {
      zoom();
      drawSeries();
    };
    position.oninput = drawSeries;
    function reset() {
      $("zoom").value = Math.round(1000 * Math.log(14 / 2) / Math.log(total / 2));
      zoom();
      position.value = (Date.UTC(2018, 6, 1) - Date.UTC(2000, 0, 1)) / 86400000;
      layout = "overlay";
      group("layout", layout);
      measure = "magnitude";
      group("measure", measure);
      $("align").checked = false;
      singleCutoff = 1 / 26;
      bandCutoffs = [0.005, 0.1];
      choose("low");
    }
    reset();
    return {
      reset,
      draw: () => {
        drawSpectrum();
        drawSeries();
      },
    };
  }

  function butterworth() {
    function draw() {
      const n = +$("order").value;
      group("order", n);
      $("order-value").value = n;
      const { input, sharp, smooth, gain } = lab.stepExample(n);
      $("sharp-max").textContent = Math.max(...sharp).toFixed(2) + " °C";
      $("smooth-max").textContent = Math.max(...smooth).toFixed(2) + " °C";
      const svg = $("gain"), w = size(svg, 194), l = 37, r = w - 10;
      const x = (i) => l + (r - l) * i / 600, y = (g) => 150 - 140 * g;
      axes(
        svg,
        l,
        r,
        10,
        150,
        [0, 0.5, 1],
        y,
        [0, 200, 400, 600].map((i) => [x(i), i / 40000]),
        "Frequency (cycles per hour)",
      );
      curve(svg, [[0, 1], [200, 1], [200, 0], [600, 0]].map(([i, v]) => point(x(i), y(v))), warm, 2.2, "6 4");
      trace(svg, gain, 0, 600, x, y, green, 2.6);
      node(svg, "circle", { cx: x(200), cy: y(0.5), r: 4.5, fill: green });
      const plot = $("jump");
      size(plot, 247);
      const tx = (i) => l + (r - l) * (i - 76) / 360, ty = (v) => 201 - (v - 18) * 190 / 14;
      box(plot, l, ty(30), r, ty(20), "var(--bg)");
      axes(
        plot,
        l,
        r,
        11,
        201,
        [18, 20, 25, 30, 32],
        ty,
        [-15, -7, 0, 7, 15].map((i) => [tx(256 + i * 12), i]),
        "Days from the jump",
      );
      trace(plot, input, 76, 436, tx, ty, raw, 1.9);
      trace(plot, sharp, 76, 436, tx, ty, warm, 2.1, "6 4");
      trace(plot, smooth, 76, 436, tx, ty, green, 2.6);
    }
    const choose = (n) => {
      $("order").value = n;
      draw();
    };
    buttons("order", choose);
    $("order").oninput = draw;
    draw();
    return { reset: () => choose(4), draw };
  }

  // Crossfade at a common sample position. Each new buffer starts at the
  // current point in the phrase, even while the band edges are moving.
  function player(fs, length, samples) {
    const duration = length / fs, seek = $("seek"), play = $("play");
    let context, active, offset = 0, epoch = 0, animation;
    seek.max = duration;
    const position = () => {
      if (!active) return offset;
      const elapsed = context.currentTime - epoch;
      return $("loop").checked ? elapsed % duration : Math.min(elapsed, duration);
    };
    function update() {
      const t = position();
      seek.value = t;
      $("seconds").value = t.toFixed(2) + " / " + duration.toFixed(2) + " s";
      const cursor = $("cursor");
      cursor.setAttribute("x1", 36 + (+$("wave").viewBox.baseVal.width - 46) * t / duration);
      cursor.setAttribute("x2", cursor.getAttribute("x1"));
      if (active) animation = requestAnimationFrame(update);
    }
    function retire() {
      if (!active) return;
      const { source, gain } = active;
      active = null;
      const now = context.currentTime;
      source.onended = null;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + 0.012);
      source.stop(now + 0.014);
    }
    function pause(t = position()) {
      retire();
      offset = t;
      play.textContent = "▶ Play";
      cancelAnimationFrame(animation);
      update();
    }
    function start(t) {
      const source = context.createBufferSource(), gain = context.createGain();
      const buffer = context.createBuffer(1, length, fs);
      buffer.getChannelData(0).set(samples());
      source.buffer = buffer;
      source.loop = $("loop").checked;
      source.connect(gain).connect(context.destination);
      const from = t === undefined ? position() : (t >= duration ? 0 : t);
      retire();
      active = { source, gain };
      source.onended = () => {
        if (active?.source === source) {
          active = null;
          pause(0);
        }
      };
      const now = context.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + 0.012);
      source.start(now, from);
      epoch = now - from;
      play.textContent = "Ⅱ Pause";
      cancelAnimationFrame(animation);
      update();
    }
    play.onclick = async () => {
      if (active) return pause();
      try {
        context ||= new AudioContext();
        await context.resume();
        start(offset);
      } catch (e) {
        report(e);
      }
    };
    $("loop").onchange = () => {
      if (!active) return;
      const time = context.currentTime;
      if (!$("loop").checked) epoch = time - ((time - epoch) % duration);
      active.source.loop = $("loop").checked;
    };
    seek.oninput = () => active ? start(+seek.value) : pause(+seek.value);
    window.addEventListener("pagehide", () => pause());
    return {
      pause,
      refresh: () => {
        if (active) start();
        else update();
      },
      redraw: () => {
        cancelAnimationFrame(animation);
        update();
      },
    };
  }

  async function audio() {
    // The supplied file is mono, 16-bit PCM. Preserve its 48 kHz sample grid
    // for filtering regardless of the playback device's sample rate.
    const wav = await (await get("hummus2_warped.wav")).arrayBuffer();
    const header = new DataView(wav), fs = header.getUint32(24, true);
    if (
      header.getUint16(22, true) !== 1 || header.getUint16(34, true) !== 16 ||
      header.getUint32(36, false) !== 0x64617461
    ) throw Error("Expected the mono practice WAV file");
    const original = Float32Array.from(new Int16Array(wav, 44), (v) => v / 32768);
    const powers = { original: lab.spectrum(original) };
    const reference = Math.max(...powers.original);
    const names = { original: "Original", kept: "Filtered", removed: "What we removed" };
    const colors = { original: raw, kept: green, removed: warm };
    let tracks, track = "kept", low, high;
    const transport = player(fs, original.length, () => tracks[track]);
    $("audio-info").textContent = fmt(fs) + " samples/s";
    function draw() {
      const svg = $("speech-spectrum"), w = size(svg, 211), left = 36, right = w - 10;
      const x = (f) => left + (right - left) * Math.log(f / 40) / Math.log(12000 / 40);
      const y = (dB) => 14 - clamp(dB, -75, 0) * 153 / 75;
      box(svg, x(low), 14, x(high), 167);
      const frequencies = w < 450 ? [50, 200, 1000, 5000] : [50, 100, 300, 1000, 3000, 10000];
      axes(
        svg,
        left,
        right,
        14,
        167,
        [0, -25, -50, -75],
        y,
        frequencies.map((f) => [x(f), fmt(f)]),
        "Frequency (Hz, log scale)",
      );
      for (const f of [low, high]) line(svg, x(f), 14, x(f), 167, green, { "stroke-dasharray": "4 3" });
      const show = track === "removed" ? "removed" : "kept";
      $("other-track").textContent = show === "removed" ? "Removed" : "Filtered";
      $("other-track").style.setProperty("--color", colors[show]);
      for (const key of ["original", show]) {
        powers[key] ||= lab.spectrum(tracks[key]);
        const points = [];
        for (let i = 1; i < powers[key].length; i++) {
          const f = i * fs / 4096;
          if (f >= 40 && f <= 12000) points.push(point(x(f), y(10 * Math.log10(powers[key][i] / reference))));
        }
        curve(svg, points, colors[key], key === track ? 2 : 1.35);
      }
      $("wave-title").textContent = names[track];
      $("wave-title").style.color = colors[track];
      const wave = $("wave");
      size(wave, 148);
      const tx = (i) => left + (right - left) * i / (original.length - 1), ty = (v) => 67 - 59 * v;
      axes(wave, left, right, 8, 126, [-1, 0, 1], ty, [0, 2, 4, 6].map((t) => [tx(t * fs), t + " s"]));
      trace(wave, tracks[track], 0, original.length - 1, tx, ty, colors[track], 1.1);
      line(wave, left, 6, left, 128, "var(--ink)", { id: "cursor", "stroke-width": 2 });
      transport.redraw();
    }
    function select(key) {
      track = key;
      group("track", key);
      draw();
      transport.refresh();
    }
    function filter() {
      tracks = { original, ...lab.speech(original, fs, low, high) };
      delete powers.kept;
      delete powers.removed;
      select(track);
    }
    const live = schedule(filter);
    function settings(l, h) {
      low = l;
      high = h;
      $("bass").value = l;
      $("treble").value = h;
      $("bass-value").value = fmt(l) + " Hz";
      $("treble-value").value = fmt(h) + " Hz";
      group("band", [l, h]);
    }
    $("bass").oninput = () => {
      settings(Math.min(+$("bass").value, high - 50), high);
      live();
    };
    $("treble").oninput = () => {
      settings(low, Math.max(+$("treble").value, Math.ceil((low + 50) / 50) * 50));
      live();
    };
    buttons("track", select);
    buttons("band", (band) => {
      settings(...band.split(",").map(Number));
      filter();
    });
    function reset() {
      if (tracks) transport.pause(0);
      $("loop").checked = true;
      track = "kept";
      settings(300, 3000);
      filter();
    }
    reset();
    return { reset, draw };
  }

  function report(error) {
    $("status").textContent = error.message + ". Reload the page or try the Python example below.";
    $("status").hidden = false;
    console.error(error);
  }
  async function init() {
    const main = document.querySelector("main"), embedded = window.parent !== window;
    document.body.classList.toggle("embedded", embedded);
    const resize = () => {
      if (embedded) {
        window.parent.postMessage({
          type: "filter-lab-height",
          height: Math.ceil(main.getBoundingClientRect().height) + 4,
        }, window.location.origin);
      }
    };
    new ResizeObserver(resize).observe(main);
    window.addEventListener("resize", resize);
    const start = { temperature, butterworth, audio }[page];
    document.querySelector(`[data-view="${page}"]`).setAttribute("aria-current", "page");
    $(page).hidden = false;
    $(page).inert = true;
    const labUI = await start();
    $(page).inert = false;
    document.title = $(page).querySelector("h1").textContent + " · Filtering";
    $(page).querySelector(".reset").onclick = labUI.reset;
    $("status").hidden = true;
    window.addEventListener("resize", schedule(labUI.draw));
    resize();
  }
  init().catch(report);
})();
