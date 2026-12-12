// The viewer's stylesheet. It lives in the viewer's shadow root, so page styles can't reach it
// and it can't touch the page. Kept as a JS string because it is injected along with the scripts.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  CS.VIEWER_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }

.root {
  --fg: #f4f4f5;
  --fg-dim: rgba(244, 244, 245, 0.62);
  --glass: rgba(16, 16, 18, 0.78);
  --line: rgba(255, 255, 255, 0.1);
  --accent: #f4f4f5;
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: #000;
  color: var(--fg);
  font: 500 13px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
  user-select: none;
  outline: none;
  cursor: default;
}
.root.idle:not(.has-panel) { cursor: none; }

/* Media: scaled up or down to fill the screen, proportions kept, never cropped. */
.stage { position: absolute; inset: 0; }
.stage > img,
.stage > video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  background: #000;
}
.stage > .broken { visibility: hidden; }

/* Time left on the current item. */
.timer { position: absolute; top: 0; left: 0; right: 0; height: 3px; background: rgba(255, 255, 255, 0.08); z-index: 3; pointer-events: none; }
.timer-fill { height: 100%; background: rgba(255, 255, 255, 0.85); transform-origin: 0 50%; transform: scaleX(1); }

/* Control bar */
.bar {
  position: absolute;
  left: 50%;
  bottom: 18px;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: min(880px, calc(100vw - 24px)); /* fixed, so it is the same for images and videos */
  padding: 6px 8px;
  border-radius: 14px;
  background: var(--glass);
  backdrop-filter: blur(16px) saturate(140%);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.5), inset 0 0 0 1px var(--line);
  transform: translateX(-50%);
  transition: opacity 0.35s ease, transform 0.35s ease;
}
.root.idle:not(.has-panel) .bar,
.root.idle.on-demand .bar { opacity: 0; transform: translate(-50%, 10px); pointer-events: none; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
.sep { width: 1px; height: 20px; margin: 0 6px; background: var(--line); flex: none; }

button {
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  min-width: 34px;
  padding: 0 8px;
  border-radius: 9px;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
button:hover { background: rgba(255, 255, 255, 0.1); }
button:active { background: rgba(255, 255, 255, 0.16); }
button:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.7); outline-offset: 1px; }
button:disabled { opacity: 0.35; cursor: default; background: none; }
svg { width: 20px; height: 20px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
svg .solid { fill: currentColor; stroke: none; }

.counter { min-width: 110px; padding: 0 8px; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
.counter .page { color: var(--fg-dim); }

.filters { display: flex; padding: 2px; border-radius: 10px; background: rgba(255, 255, 255, 0.06); }
.filters button { height: 30px; padding: 0 10px; border-radius: 8px; color: var(--fg-dim); }
.filters button[aria-pressed="true"] { background: var(--accent); color: #111; }
.count { font-variant-numeric: tabular-nums; opacity: 0.6; }

/* Timeline (video position, or the image timer) and volume: always there, so the bar never changes size. */
.row.seek-row { flex-wrap: nowrap; gap: 10px; padding: 4px 8px 0; }
.volume { display: flex; align-items: center; gap: 2px; margin-left: auto; }
.time { min-width: 42px; color: var(--fg-dim); font-size: 12px; font-variant-numeric: tabular-nums; }
.time-dur { text-align: right; }

input[type="range"] { -webkit-appearance: none; appearance: none; height: 18px; margin: 0; background: transparent; cursor: pointer; --fill: 0%; }
input[type="range"]:focus { outline: none; }
input[type="range"]::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 2px;
  background: linear-gradient(to right, var(--fg) var(--fill), rgba(255, 255, 255, 0.2) var(--fill));
}
input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; margin-top: -4px; border-radius: 50%; background: #fff; }
input[type="range"]:disabled { cursor: default; }
input[type="range"]:disabled::-webkit-slider-thumb { visibility: hidden; }
.seek { flex: 1; min-width: 120px; }
.vol { width: 84px; margin-right: 4px; }

/* Feedback */
.spinner {
  position: absolute; left: 50%; top: 50%; z-index: 2;
  width: 44px; height: 44px; margin: -22px 0 0 -22px;
  border: 3px solid rgba(255, 255, 255, 0.18); border-top-color: rgba(255, 255, 255, 0.85); border-radius: 50%;
  animation: spin 0.8s linear infinite;
  display: none;
}
.spinner.on { display: block; }
@keyframes spin { to { transform: rotate(360deg); } }

.flash {
  position: absolute; left: 50%; top: 50%; z-index: 4;
  display: grid; place-items: center;
  width: 84px; height: 84px; margin: -42px 0 0 -42px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.5);
  opacity: 0;
  pointer-events: none;
}
.flash svg { width: 38px; height: 38px; }
.flash.on { animation: flash 0.7s ease-out forwards; }
@keyframes flash { 0% { opacity: 1; transform: scale(0.9); } 100% { opacity: 0; transform: scale(1.15); } }

.toast {
  position: absolute; top: 22px; left: 50%; z-index: 7;
  max-width: min(560px, calc(100vw - 40px));
  padding: 9px 16px;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(16px);
  box-shadow: inset 0 0 0 1px var(--line);
  text-align: center;
  opacity: 0;
  transform: translate(-50%, -8px);
  transition: opacity 0.25s ease, transform 0.25s ease;
  pointer-events: none;
}
.toast.on { opacity: 1; transform: translate(-50%, 0); }

/* Small "2 / 6" in the corner, shown only while the control bar is hidden. */
.mini-count {
  position: absolute; right: 14px; bottom: 12px; z-index: 4;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.45);
  color: rgba(255, 255, 255, 0.8);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  opacity: 0;
  transition: opacity 0.35s ease;
  pointer-events: none;
}
.mini-count:empty { display: none; }
.root.idle:not(.has-panel) .mini-count,
.root.idle.on-demand .mini-count { opacity: 1; }

.loading {
  position: absolute; top: 20px; right: 20px; z-index: 7;
  display: flex; align-items: center; gap: 9px;
  padding: 8px 14px 8px 12px;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(16px);
  box-shadow: inset 0 0 0 1px var(--line);
  pointer-events: none;
}
.loading[hidden] { display: none; }
.loading .dot { width: 12px; height: 12px; border: 2px solid rgba(255, 255, 255, 0.25); border-top-color: #fff; border-radius: 50%; animation: spin 0.8s linear infinite; }

/* Messages: end of thread, errors, nothing found */
.panel-wrap { position: absolute; inset: 0; z-index: 5; display: none; place-items: center; background: rgba(0, 0, 0, 0.6); }
.root.has-panel .panel-wrap { display: grid; }
.panel {
  min-width: 300px; max-width: 440px;
  padding: 22px 24px 20px;
  border-radius: 16px;
  background: rgba(24, 24, 27, 0.94);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.55), inset 0 0 0 1px var(--line);
  text-align: center;
}
.panel h2 { margin: 0; font-size: 17px; font-weight: 600; }
.panel p { margin: 8px 0 0; color: var(--fg-dim); }
.panel p:empty { display: none; }
.actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 18px; }
.actions:empty { display: none; }
.actions button { padding: 0 14px; background: rgba(255, 255, 255, 0.08); }
.actions button.primary { background: var(--accent); color: #111; }
.actions button.primary:hover { background: #fff; }
`;
})();
