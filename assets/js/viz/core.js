/*
  Interactive figures mounted from the `viz` shortcode.

  A figure file calls Viz.register(name, definition). A definition gives either
  `steps` (an array, or a function of the selected mode) for the step player, or
  `setup(ctx)` for a figure that drives itself with its own buttons.

  Each step lists SVG items built with Viz.kit. Items keep their identity by
  key, so moving from one step to the next tweens position, size and opacity,
  and edges follow the nodes they connect.
*/
(() => {
  "use strict";
  if (window.Viz) return;

  const SVG_NS = "http://www.w3.org/2000/svg";
  const TONES = ["accent", "ok", "bad", "warn", "muted"];
  const NARROW_WIDTH = 520;
  const DEFAULT_DURATION = 640;
  const registry = new Map();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let uidSeq = 0;

  const ICONS = {
    play: '<path d="M5 2.8v10.4L13.2 8z"/>',
    pause: '<path d="M4 3h3v10H4zM9 3h3v10H9z"/>',
    prev: '<path d="M3 3h2v10H3zM13.5 3v10L6 8z"/>',
    next: '<path d="M11 3h2v10h-2zM2.5 3v10L10 8z"/>',
    replay:
      '<path d="M8 2.5a5.5 5.5 0 1 1-5.5 5.5h2A3.5 3.5 0 1 0 8 4.5v2L4.8 3.5 8 .5z"/>',
    plus: '<path d="M7 2.5h2V7h4.5v2H9v4.5H7V9H2.5V7H7z"/>',
    pop: '<path d="M8 2l4.5 4.5H9.5V13h-3V6.5H3.5z"/>',
  };

  const NUMERIC = {
    node: ["x", "y", "w", "h", "opacity"],
    text: ["x", "y", "opacity"],
    rect: ["x", "y", "w", "h", "opacity"],
    line: ["x1", "y1", "x2", "y2", "opacity"],
    edge: ["opacity"],
  };

  const LAYER = { rect: "back", line: "back", edge: "edges", node: "nodes", text: "front" };

  const kit = {
    node: (key, x, y, o = {}) => ({ w: 56, h: 34, ...o, kind: "node", key, x, y }),
    text: (key, x, y, value, o = {}) => ({ ...o, kind: "text", key, x, y, value }),
    rect: (key, x, y, w, h, o = {}) => ({ ...o, kind: "rect", key, x, y, w, h }),
    line: (key, x1, y1, x2, y2, o = {}) => ({ ...o, kind: "line", key, x1, y1, x2, y2 }),
    edge: (key, from, to, o = {}) => ({ ...o, kind: "edge", key, from, to }),
  };

  const html = (tag, className, attrs) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (attrs) for (const name in attrs) element.setAttribute(name, attrs[name]);
    return element;
  };

  const svg = (tag, attrs, parent) => {
    const element = document.createElementNS(SVG_NS, tag);
    if (attrs) for (const name in attrs) element.setAttribute(name, attrs[name]);
    if (parent) parent.appendChild(element);
    return element;
  };

  const icon = (name) =>
    `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">${ICONS[name]}</svg>`;

  const escapeHtml = (value) =>
    String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // Captions are authored in figure files; `code` and **bold** are the only markup.
  const inline = (value) =>
    escapeHtml(value)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

  const plainLength = (value) => String(value).replace(/[`*]/g, "").length;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const tone = (value) => (value ? ` t-${value}` : "");
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // A figure may size its stage per mode when its tabs draw different scenes.
  const heightOf = (def, mode) => (typeof def.height === "function" ? def.height(mode) : def.height);

  // Point on the border of a w×h box centered at (x, y), toward direction (dx, dy).
  const clip = (x, y, hw, hh, dx, dy, gap) => {
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    if (!hw && !hh) return { x: x + ux * gap, y: y + uy * gap };
    const t = Math.min(ux ? hw / Math.abs(ux) : Infinity, uy ? hh / Math.abs(uy) : Infinity);
    return { x: x + ux * (t + gap), y: y + uy * (t + gap) };
  };

  class Scene {
    constructor(root, uid) {
      this.root = root;
      this.uid = uid;
      this.items = new Map();
      this.raf = 0;

      const defs = svg("defs", null, root);
      for (const name of ["", ...TONES]) {
        const marker = svg(
          "marker",
          {
            id: this.markerId(name),
            viewBox: "0 0 10 10",
            refX: "8.6",
            refY: "5",
            markerWidth: "9",
            markerHeight: "9",
            markerUnits: "userSpaceOnUse",
            orient: "auto",
          },
          defs
        );
        svg("path", { d: "M1 1.2 9 5 1 8.8z", class: `viz-arrow${tone(name)}` }, marker);

        const pattern = svg(
          "pattern",
          {
            id: this.hatchId(name),
            width: "6",
            height: "6",
            patternUnits: "userSpaceOnUse",
            patternTransform: "rotate(45)",
          },
          defs
        );
        svg("rect", { width: "6", height: "6", class: `hatch-bg${tone(name)}` }, pattern);
        svg("line", { x1: "0", y1: "0", x2: "0", y2: "6", class: `hatch-line${tone(name)}` }, pattern);
      }

      this.layers = {};
      for (const name of ["back", "edges", "nodes", "front"]) {
        this.layers[name] = svg("g", { class: `layer-${name}` }, root);
      }
    }

    markerId(name) {
      return `${this.uid}-arrow-${name || "base"}`;
    }

    hatchId(name) {
      return `${this.uid}-hatch-${name || "base"}`;
    }

    apply(specs, duration = DEFAULT_DURATION) {
      const now = performance.now();
      const dur = reducedMotion.matches ? 0 : duration;
      const seen = new Set();

      for (const spec of specs) {
        if (!spec) continue;
        seen.add(spec.key);
        let item = this.items.get(spec.key);
        const target = {};
        for (const name of NUMERIC[spec.kind]) target[name] = spec[name] ?? (name === "opacity" ? 1 : 0);

        if (!item || item.kind !== spec.kind) {
          if (item) this.drop(item);
          item = this.create(spec);
          this.items.set(spec.key, item);
          item.cur = { ...target, opacity: 0, ...(spec.enter || {}) };
        }

        item.leaving = false;
        item.from = { ...item.cur };
        item.to = target;
        item.start = now + (dur ? spec.delay || 0 : 0);
        item.dur = dur;
        item.spec = spec;
        item.p0 = item.pts;
        this.decorate(item);
      }

      for (const item of this.items.values()) {
        if (seen.has(item.key) || item.leaving) continue;
        item.leaving = true;
        item.from = { ...item.cur };
        item.to = { ...item.cur, opacity: 0 };
        item.start = now;
        item.dur = dur * 0.6;
        item.p0 = item.pts;
      }

      this.schedule();
    }

    create(spec) {
      const item = { key: spec.key, kind: spec.kind, pts: null };
      const layer = this.layers[spec.layer || LAYER[spec.kind]];

      if (spec.kind === "node") {
        item.el = svg("g", null, layer);
        item.fx = svg("g", { class: "fx" }, item.el);
        item.ring = svg("rect", { class: "ring" }, item.fx);
        item.body = svg("rect", { class: "body" }, item.fx);
        item.label = svg("text", { class: "label", "text-anchor": "middle", "dominant-baseline": "central" }, item.fx);
        item.sub = svg("text", { class: "sub", "text-anchor": "middle", "dominant-baseline": "central" }, item.fx);
      } else if (spec.kind === "text") {
        item.el = svg("text", { "dominant-baseline": "central" }, layer);
      } else if (spec.kind === "rect") {
        item.el = svg("rect", null, layer);
      } else if (spec.kind === "line") {
        item.el = svg("line", null, layer);
      } else {
        item.el = svg("path", null, layer);
      }
      return item;
    }

    decorate(item) {
      const spec = item.spec;
      const el = item.el;

      if (spec.kind === "node") {
        const extra = `${spec.shape === "pill" ? " is-pill" : ""}${spec.cls ? ` ${spec.cls}` : ""}`;
        el.setAttribute("class", `viz-node${tone(spec.tone)}${extra}`);
        item.label.textContent = spec.label ?? "";
        item.label.setAttribute("class", `label${spec.sans ? " sans" : ""}`);
        // em offsets keep the two lines apart when narrow screens enlarge the text.
        item.label.setAttribute("dy", spec.sub ? "-0.5em" : "0");
        item.sub.textContent = spec.sub ?? "";
        item.sub.setAttribute("class", `sub${spec.subSans ? " sans" : ""}`);
        item.sub.setAttribute("dy", "0.85em");
        item.fx.classList.remove("fx-shake", "fx-pop", "fx-pulse");
        if (spec.fx && !reducedMotion.matches) {
          void item.fx.getBoundingClientRect();
          item.fx.classList.add(`fx-${spec.fx}`);
        }
      } else if (spec.kind === "text") {
        const size = ` size-${spec.size || "md"}`;
        const weight = spec.bold ? " is-bold" : "";
        const family = spec.sans ? " sans" : "";
        el.setAttribute("class", `viz-text${size}${tone(spec.tone)}${weight}${family}`);
        el.setAttribute("text-anchor", spec.anchor || "middle");
        el.textContent = spec.value;
      } else if (spec.kind === "rect") {
        el.setAttribute("class", `viz-rect${spec.cls ? ` ${spec.cls}` : ""}${tone(spec.tone)}`);
        el.setAttribute("rx", spec.r ?? 6);
        el.style.fill = spec.hatch ? `url(#${this.hatchId(spec.tone)})` : "";
      } else if (spec.kind === "line") {
        el.setAttribute("class", `viz-line${tone(spec.tone)}`);
        el.setAttribute("stroke-dasharray", spec.dashed ? "4 4" : "none");
      } else {
        el.setAttribute("class", `viz-edge${tone(spec.tone)}`);
        el.setAttribute("stroke-dasharray", spec.dashed ? "5 4" : "none");
        if (spec.arrow === false) el.removeAttribute("marker-end");
        else el.setAttribute("marker-end", `url(#${this.markerId(spec.tone)})`);
      }
    }

    schedule() {
      if (!this.raf) this.raf = requestAnimationFrame((now) => this.tick(now));
    }

    progress(item, now) {
      if (!item.dur) return 1;
      return clamp((now - item.start) / item.dur, 0, 1);
    }

    tick(now) {
      this.raf = 0;
      let busy = false;
      const edges = [];

      for (const item of this.items.values()) {
        const p = this.progress(item, now);
        if (p < 1) busy = true;
        item.ease = ease(p);
        for (const name in item.to) item.cur[name] = lerp(item.from[name], item.to[name], item.ease);
        if (item.kind === "edge") edges.push(item);
        else this.paint(item);
      }
      for (const item of edges) this.paintEdge(item);

      for (const item of [...this.items.values()]) {
        if (item.leaving && this.progress(item, now) >= 1) this.drop(item);
      }
      if (busy) this.schedule();
    }

    paint(item) {
      const c = item.cur;
      const el = item.el;
      if (item.kind === "node") {
        el.setAttribute("transform", `translate(${c.x} ${c.y})`);
        el.setAttribute("opacity", c.opacity);
        const radius = item.spec.shape === "pill" ? c.h / 2 : item.spec.r ?? 8;
        for (const box of [item.body, item.ring]) {
          box.setAttribute("x", -c.w / 2);
          box.setAttribute("y", -c.h / 2);
          box.setAttribute("width", Math.max(0, c.w));
          box.setAttribute("height", Math.max(0, c.h));
          box.setAttribute("rx", radius);
        }
      } else if (item.kind === "text") {
        el.setAttribute("x", c.x);
        el.setAttribute("y", c.y);
        el.setAttribute("opacity", c.opacity);
      } else if (item.kind === "rect") {
        el.setAttribute("x", c.x);
        el.setAttribute("y", c.y);
        el.setAttribute("width", Math.max(0, c.w));
        el.setAttribute("height", Math.max(0, c.h));
        el.setAttribute("opacity", c.opacity);
      } else if (item.kind === "line") {
        el.setAttribute("x1", c.x1);
        el.setAttribute("y1", c.y1);
        el.setAttribute("x2", c.x2);
        el.setAttribute("y2", c.y2);
        el.setAttribute("opacity", c.opacity);
      }
    }

    anchor(ref) {
      if (Array.isArray(ref)) return { x: ref[0], y: ref[1], hw: 0, hh: 0 };
      const item = this.items.get(ref);
      if (!item || item.kind !== "node") return null;
      return { x: item.cur.x, y: item.cur.y, hw: item.cur.w / 2, hh: item.cur.h / 2 };
    }

    resolve(spec) {
      const a = this.anchor(spec.from);
      const b = this.anchor(spec.to);
      if (!a || !b) return null;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const offset = spec.offset || 0;
      const ax = a.x + nx * offset;
      const ay = a.y + ny * offset;
      const bx = b.x + nx * offset;
      const by = b.y + ny * offset;
      const cx = (ax + bx) / 2 + nx * (spec.bend || 0);
      const cy = (ay + by) / 2 + ny * (spec.bend || 0);
      const gap = spec.gap ?? 3;
      const p1 = clip(ax, ay, a.hw, a.hh, cx - ax, cy - ay, gap);
      const p2 = clip(bx, by, b.hw, b.hh, cx - bx, cy - by, gap + (spec.arrow === false ? 0 : 1));
      return { x1: p1.x, y1: p1.y, cx, cy, x2: p2.x, y2: p2.y };
    }

    paintEdge(item) {
      const target = this.resolve(item.spec) || item.pts;
      if (!target) return;
      const start = item.p0 || target;
      const pts = {};
      for (const name in target) pts[name] = lerp(start[name], target[name], item.ease);
      item.pts = pts;
      item.el.setAttribute("d", `M${pts.x1} ${pts.y1}Q${pts.cx} ${pts.cy} ${pts.x2} ${pts.y2}`);
      item.el.setAttribute("opacity", item.cur.opacity);
    }

    drop(item) {
      item.el.remove();
      this.items.delete(item.key);
    }
  }

  const button = (className, iconName, label) => {
    const element = html("button", className, { type: "button", "aria-label": label, title: label });
    element.innerHTML = icon(iconName);
    return element;
  };

  function mountStepper(figure, def, scene, head) {
    let mode = def.modes ? def.modes[0].id : undefined;
    let steps = [];
    let index = 0;
    let playing = false;
    let timer = 0;
    let seen = false;
    let pausedByScroll = false;

    const modeButtons = [];
    const selectMode = (id) => {
      mode = id;
      modeButtons.forEach((choice, i) => choice.setAttribute("aria-pressed", String(def.modes[i].id === id)));
      load();
    };

    if (def.modes) {
      const group = html("div", "viz-modes", { role: "group", "aria-label": "시나리오" });
      for (const option of def.modes) {
        const choice = html("button", "viz-mode", { type: "button", "aria-pressed": String(option.id === mode) });
        choice.textContent = option.label;
        choice.addEventListener("click", () => {
          if (option.id === mode) return;
          selectMode(option.id);
          playing = true;
          show(0);
        });
        modeButtons.push(choice);
        group.append(choice);
      }
      head.append(group);
    }

    const caption = html("div", "viz-caption");
    const badge = html("span", "viz-step-no", { "aria-hidden": "true" });
    const texts = html("div", "viz-texts", { "aria-live": "polite" });
    caption.append(badge, texts);

    const controls = html("div", "viz-controls");
    const prevButton = button("viz-btn", "prev", "이전 단계");
    const playButton = button("viz-btn is-primary", "play", "재생");
    const nextButton = button("viz-btn", "next", "다음 단계");
    const progress = html("div", "viz-progress");
    const count = html("span", "viz-count");
    controls.append(prevButton, playButton, nextButton, progress, count);
    figure.append(caption, controls);

    const dwell = (step) => step.dwell ?? clamp(1500 + plainLength(step.caption) * 52, 2600, 6800);

    function load() {
      steps = typeof def.steps === "function" ? def.steps(mode) : def.steps;
      scene.root.setAttribute("viewBox", `0 0 ${def.width} ${heightOf(def, mode)}`);
      texts.replaceChildren(
        ...steps.map((step) => {
          const p = html("p");
          p.innerHTML = inline(step.caption);
          return p;
        })
      );
      progress.replaceChildren(
        ...steps.map((_, i) => {
          const seg = html("button", "viz-seg", { type: "button", "aria-label": `${i + 1}단계로 이동` });
          seg.innerHTML = '<span class="track"><i class="fill"></i></span>';
          seg.addEventListener("click", () => {
            pause();
            show(i);
          });
          return seg;
        })
      );
    }

    function paintProgress(running) {
      [...progress.children].forEach((seg, i) => {
        const fill = seg.querySelector(".fill");
        fill.style.transition = "none";
        fill.style.width = i < index || (i === index && !running) ? "100%" : "0%";
        seg.setAttribute("aria-current", i === index ? "step" : "false");
      });
      if (running) {
        const fill = progress.children[index].querySelector(".fill");
        void fill.offsetWidth;
        fill.style.transition = `width ${dwell(steps[index])}ms linear`;
        fill.style.width = "100%";
      }
    }

    function sync() {
      const last = index === steps.length - 1;
      const name = playing ? "pause" : last ? "replay" : "play";
      const label = playing ? "일시정지" : last ? "처음부터 다시 보기" : "재생";
      playButton.innerHTML = icon(name);
      playButton.setAttribute("aria-label", label);
      playButton.title = label;
      prevButton.disabled = index === 0;
      nextButton.disabled = last;
      count.textContent = `${index + 1} / ${steps.length}`;
      paintProgress(playing);
    }

    function show(i) {
      clearTimeout(timer);
      index = clamp(i, 0, steps.length - 1);
      scene.apply(steps[index].items, def.duration);
      badge.textContent = String(index + 1);
      [...texts.children].forEach((p, n) => p.classList.toggle("is-active", n === index));
      if (playing) {
        timer = setTimeout(advance, dwell(steps[index]));
      }
      sync();
    }

    // With `chainModes`, playback continues into the next mode after the last step.
    function advance() {
      if (index < steps.length - 1) {
        show(index + 1);
        return;
      }
      const nextMode = def.chainModes ? def.modes.findIndex((option) => option.id === mode) + 1 : 0;
      if (nextMode > 0 && nextMode < def.modes.length) {
        selectMode(def.modes[nextMode].id);
        show(0);
      } else {
        playing = false;
        sync();
      }
    }

    function play() {
      playing = true;
      if (index === steps.length - 1) {
        show(0);
      } else {
        clearTimeout(timer);
        timer = setTimeout(advance, dwell(steps[index]));
        sync();
      }
    }

    function pause() {
      playing = false;
      clearTimeout(timer);
      sync();
    }

    playButton.addEventListener("click", () => (playing ? pause() : play()));
    prevButton.addEventListener("click", () => {
      pause();
      show(index - 1);
    });
    nextButton.addEventListener("click", () => {
      pause();
      show(index + 1);
    });
    figure.addEventListener("keydown", (event) => {
      if (event.target.closest(".viz-modes")) return;
      if (event.key === "ArrowRight" && index < steps.length - 1) {
        pause();
        show(index + 1);
      } else if (event.key === "ArrowLeft" && index > 0) {
        pause();
        show(index - 1);
      }
    });

    load();
    show(0);

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              if (!seen) {
                seen = true;
                if (!reducedMotion.matches) play();
              } else if (pausedByScroll) {
                pausedByScroll = false;
                play();
              }
            } else if (playing) {
              pause();
              pausedByScroll = true;
            }
          }
        },
        { threshold: 0.45 }
      ).observe(figure);
    }
  }

  function mountInteractive(figure, def, scene) {
    const caption = html("div", "viz-caption");
    const text = html("p", "viz-free-text", { "aria-live": "polite" });
    caption.append(text);

    const controls = html("div", "viz-controls");
    const actions = html("div", "viz-actions");
    const status = html("span", "viz-count");
    controls.append(actions, status);
    figure.append(caption, controls);

    const buttons = [];
    let busy = false;

    const ctx = {
      apply: (items, duration) => scene.apply(items, duration),
      caption: (value) => {
        text.innerHTML = inline(value);
      },
      status: (value) => {
        status.textContent = value;
      },
      action: (label, iconName, onClick, enabled) => {
        const element = html("button", "viz-action", { type: "button" });
        element.innerHTML = `${icon(iconName)}<span>${escapeHtml(label)}</span>`;
        element.addEventListener("click", () => {
          if (!busy) onClick();
        });
        actions.append(element);
        buttons.push({ element, enabled });
        return element;
      },
      refresh: () => {
        for (const { element, enabled } of buttons) element.disabled = busy || (enabled ? !enabled() : false);
      },
      run: async (frames, interval = def.interval ?? (reducedMotion.matches ? 160 : 760)) => {
        busy = true;
        ctx.refresh();
        for (let i = 0; i < frames.length; i++) {
          const frame = frames[i];
          scene.apply(frame.items, frame.duration ?? def.duration ?? 520);
          if (frame.caption) ctx.caption(frame.caption);
          if (frame.status) ctx.status(frame.status);
          if (i < frames.length - 1) await wait(frame.hold ?? interval);
        }
        busy = false;
        ctx.refresh();
      },
    };

    def.setup(ctx);
    ctx.refresh();
  }

  function mount(figure) {
    if (figure.dataset.vizReady) return;
    const def = registry.get(figure.dataset.viz);
    if (!def) {
      console.warn(`[viz] unknown figure: ${figure.dataset.viz}`);
      figure.hidden = true;
      return;
    }
    figure.dataset.vizReady = "true";
    figure.replaceChildren();

    const head = html("div", "viz-head");
    const title = html("p", "viz-title");
    title.textContent = def.title;
    head.append(title);

    const stage = html("div", "viz-stage");
    const root = svg("svg", {
      viewBox: `0 0 ${def.width} ${heightOf(def, def.modes?.[0].id)}`,
      role: "img",
      "aria-label": def.title,
    });
    stage.append(root);
    figure.append(head, stage);

    if ("ResizeObserver" in window) {
      new ResizeObserver(([entry]) => {
        figure.classList.toggle("is-narrow", entry.contentRect.width < NARROW_WIDTH);
      }).observe(figure);
    }

    const scene = new Scene(root, `viz${++uidSeq}`);
    if (def.setup) mountInteractive(figure, def, scene);
    else mountStepper(figure, def, scene, head);
  }

  window.Viz = {
    kit,
    register: (name, def) => registry.set(name, def),
  };

  const mountAll = () => document.querySelectorAll("figure.viz[data-viz]").forEach(mount);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAll);
  else setTimeout(mountAll);
})();
