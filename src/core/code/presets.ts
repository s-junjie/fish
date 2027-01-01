import type { CodeLanguage } from "../dsl/types";

export interface CodePreset {
  id: string;
  name: string;
  lang: CodeLanguage;
  width: number;
  height: number;
  source: string;
}

export const CODE_PRESETS: readonly CodePreset[] = [
  {
    id: "interactive-card",
    name: "Interactive Card",
    lang: "tsx",
    width: 340,
    height: 220,
    source: `import { useState } from "react";
import { defineProperties } from "fish:react";

export default function InteractiveCard({
  heading = "Live Prototype",
  subtitle = "Click tabs or toggle state directly on canvas.",
  accent = "#3B82F6",
}: {
  heading?: string;
  subtitle?: string;
  accent?: string;
}) {
  const [tab, setTab] = useState("Overview");
  const tabs = ["Overview", "Details", "Activity"];
  return (
    <div className="h-full w-full rounded-xl p-5 flex flex-col justify-between bg-zinc-900 text-zinc-100">
      <div className="flex flex-col gap-1">
        <div className="text-base font-semibold">{heading}</div>
        <div className="text-xs text-zinc-400">{subtitle}</div>
      </div>
      <div className="flex gap-1 p-1 rounded-lg bg-zinc-800">
        {tabs.map((item) => (
          <button
            key={item}
            onClick={() => setTab(item)}
            className="flex-1 text-xs py-1.5 rounded-md font-medium cursor-pointer"
            style={{
              background: tab === item ? accent : "transparent",
              color: tab === item ? "#ffffff" : "#a1a1aa",
            }}
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}

defineProperties(InteractiveCard, {
  heading: { type: "string", label: "Heading", defaultValue: "Live Prototype" },
  subtitle: { type: "string", label: "Subtitle", defaultValue: "Click tabs or toggle state directly on canvas." },
  accent: { type: "color", label: "Accent", defaultValue: "#3B82F6" },
});
`
  },
  {
    id: "metric-chart",
    name: "Sparkline Chart",
    lang: "tsx",
    width: 380,
    height: 200,
    source: `import { useState } from "react";
import { defineProperties } from "fish:react";

const SERIES = [28, 42, 35, 58, 49, 76, 68, 92];

export default function SparklineChart({
  title = "Weekly Signups",
  color = "#E8A33D",
  filled = true,
}: {
  title?: string;
  color?: string;
  filled?: boolean;
}) {
  const [active, setActive] = useState(SERIES.length - 1);
  const max = Math.max(...SERIES);
  return (
    <div className="h-full w-full rounded-xl p-4 flex flex-col justify-between bg-zinc-950 text-white">
      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-400">{title}</span>
        <span className="text-sm font-semibold tabular-nums" style={{ color }}>
          {SERIES[active]}
        </span>
      </div>
      <div className="flex items-end gap-2 h-28">
        {SERIES.map((val, i) => (
          <button
            key={i}
            onClick={() => setActive(i)}
            className="flex-1 rounded-t-md cursor-pointer"
            style={{
              height: \`\${Math.round((val / max) * 100)}%\`,
              background: filled ? color : "transparent",
              opacity: active === i ? 1 : 0.4,
              border: filled ? "none" : \`2px solid \${color}\`,
            }}
          />
        ))}
      </div>
    </div>
  );
}

defineProperties(SparklineChart, {
  title: { type: "string", label: "Title", defaultValue: "Weekly Signups" },
  color: { type: "color", label: "Color", defaultValue: "#E8A33D" },
  filled: { type: "boolean", label: "Filled", defaultValue: true },
});
`
  },
  {
    id: "html-widget",
    name: "HTML Greeting",
    lang: "html",
    width: 340,
    height: 180,
    source: `<script type="application/json" data-fish-props>
[
  { "name": "title", "label": "Title", "kind": "string", "default": "Hello, FISH" },
  { "name": "subtitle", "label": "Subtitle", "kind": "string", "default": "Live HTML + CSS + JS component" },
  { "name": "accent", "label": "Accent", "kind": "color", "default": "#E8A33D" }
]
</script>
<style>
  html, body { margin: 0; height: 100%; font-family: system-ui, -apple-system, sans-serif; }
  body { display: flex; align-items: center; justify-content: center; background: var(--fish-token-panel, #18181b); color: var(--fish-token-ink, #f4f4f5); }
  body[data-theme="light"] { background: #ffffff; color: #18181b; }
  .card { width: 100%; height: 100%; box-sizing: border-box; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; }
  h1 { margin: 0; font-size: 24px; font-weight: 600; }
  p { margin: 6px 0 0; font-size: 13px; opacity: 0.65; }
  button { align-self: flex-start; border: 0; border-radius: 999px; padding: 8px 16px; font-size: 12px; font-weight: 600; cursor: pointer; color: #18181b; }
</style>
<div class="card">
  <div>
    <h1 id="title"></h1>
    <p id="subtitle"></p>
  </div>
  <button id="btn">Clicked 0 times</button>
</div>
<script>
  var count = 0;
  var btn = document.getElementById("btn");
  btn.addEventListener("click", function () {
    count += 1;
    btn.textContent = "Clicked " + count + " times";
  });
  function render(state) {
    var props = (state && state.props) || {};
    var theme = (state && state.theme) || "dark";
    document.body.dataset.theme = theme;
    document.getElementById("title").textContent = props.title || "Hello, FISH";
    document.getElementById("subtitle").textContent = props.subtitle || "";
    btn.style.background = props.accent || "#E8A33D";
  }
  render(window.FISH.getState());
  window.FISH.onUpdate(render);
</script>
`
  },
  {
    id: "canvas-motion",
    name: "Canvas Motion",
    lang: "html",
    width: 360,
    height: 240,
    source: `<script type="application/json" data-fish-props>
[
  { "name": "speed", "label": "Speed", "kind": "number", "default": 1, "min": 0.2, "max": 4, "step": 0.1 },
  { "name": "accent", "label": "Accent", "kind": "color", "default": "#E8A33D" }
]
</script>
<style>
  html, body, canvas { margin: 0; width: 100%; height: 100%; display: block; background: #0e0f12; }
</style>
<canvas id="c"></canvas>
<script>
  var canvas = document.getElementById("c");
  var ctx = canvas.getContext("2d");
  var cfg = { speed: 1, accent: "#E8A33D" };
  function sync(state) {
    if (!state || !state.props) return;
    if (typeof state.props.speed === "number") cfg.speed = state.props.speed;
    if (typeof state.props.accent === "string") cfg.accent = state.props.accent;
  }
  sync(window.FISH.getState());
  window.FISH.onUpdate(sync);
  var t = 0;
  function frame() {
    var w = canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1);
    var h = canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0e0f12";
    ctx.fillRect(0, 0, w, h);
    t += 0.025 * cfg.speed;
    for (var i = 0; i < 6; i++) {
      var a = t + (i * Math.PI * 2) / 6;
      var x = w * 0.5 + Math.cos(a) * Math.min(w, h) * 0.28;
      var y = h * 0.5 + Math.sin(a * 1.5) * Math.min(w, h) * 0.22;
      ctx.beginPath();
      ctx.arc(x, y, Math.min(w, h) * (0.04 + 0.015 * Math.sin(t + i)), 0, Math.PI * 2);
      ctx.fillStyle = cfg.accent;
      ctx.globalAlpha = 0.35 + (i / 6) * 0.65;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }
  frame();
</script>
`
  }
];
