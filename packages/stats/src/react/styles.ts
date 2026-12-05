/**
 * The charts' colours are CSS variables. The defaults are the validated
 * categorical palette (eight slots, adjacent pairs clear the colour-blind and
 * normal-vision floors in both modes) on a white or near-black surface; a host
 * sets any `--kks-*` on a parent to take over. Dark values apply under
 * `prefers-color-scheme: dark` unless `data-theme="light"` is set, and under
 * `data-theme="dark"`.
 */
export const SERIES_LIGHT = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
  "#ec4647",
]
export const SERIES_DARK = [
  "#338ced",
  "#e76624",
  "#00a888",
  "#d28e05",
  "#e24d8b",
  "#0aac23",
  "#9887ef",
  "#eb6263",
]

const light = `
  --_text: var(--kks-text, #191919);
  --_muted: var(--kks-muted, #666666);
  --_track: var(--kks-track, #efefef);
  --_grid: var(--kks-grid, #e6e6e6);
  --_surface: var(--kks-surface, #ffffff);
  --_neutral: var(--kks-neutral, #9c9c9c);
${SERIES_LIGHT.map((c, i) => `  --_s${i + 1}: var(--kks-series-${i + 1}, ${c});`).join("\n")}
`
const dark = `
  --_text: var(--kks-text, #efefef);
  --_muted: var(--kks-muted, #9c9c9c);
  --_track: var(--kks-track, #2c2c2c);
  --_grid: var(--kks-grid, #333333);
  --_surface: var(--kks-surface, #191919);
  --_neutral: var(--kks-neutral, #6b6b6b);
${SERIES_DARK.map((c, i) => `  --_s${i + 1}: var(--kks-series-${i + 1}, ${c});`).join("\n")}
`

export const CSS = `
.kks { ${light} color: var(--_text); font: 13px/1.4 system-ui, sans-serif; position: relative; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .kks { ${dark} } }
:root[data-theme="dark"] .kks { ${dark} }
.kks svg { display: block; width: 100%; height: auto; overflow: visible; }
.kks .kks-step { fill: var(--_text); font: 500 11px system-ui, sans-serif; }
.kks .kks-meta, .kks .kks-link, .kks .kks-tick { fill: var(--_muted); font: 11px system-ui, sans-serif; }
.kks .kks-track { fill: var(--_track); }
.kks .kks-grid { stroke: var(--_grid); stroke-width: 1; }
.kks .kks-mark { transition: opacity 120ms ease; }
.kks .kks-tip { position: absolute; z-index: 10; pointer-events: none; background: var(--_surface); color: var(--_text);
  border: 1px solid var(--_grid); border-radius: 6px; padding: 6px 10px; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,.18); white-space: nowrap; }
.kks .kks-tip b { font-variant-numeric: tabular-nums; }
.kks .kks-tip small { display: block; color: var(--_muted); }
.kks .kks-swatch { display: inline-block; width: 10px; height: 3px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
.kks .kks-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 0 0 6px; padding: 0; list-style: none; color: var(--_muted); font-size: 12px; }
.kks details { margin-top: 8px; }
.kks summary { cursor: pointer; color: var(--_muted); font-size: 12px; }
.kks table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12px; }
.kks th { text-align: left; font-weight: 500; color: var(--_muted); padding: 3px 0; }
.kks td, .kks th.kks-num { text-align: right; font-variant-numeric: tabular-nums; }
.kks tbody tr { border-top: 1px solid var(--_grid); }
.kks .kks-sub td, .kks .kks-sub th { color: var(--_muted); }
.kks .kks-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.kks-bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.kks-bars li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; align-items: baseline; }
.kks-bars .kks-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--_text); text-decoration: none; }
.kks-bars a.kks-label:hover { text-decoration: underline; }
.kks-bars .kks-value { font-variant-numeric: tabular-nums; }
.kks-bars .kks-bar { display: block; grid-column: 1 / -1; height: 8px; border-radius: 0 4px 4px 0; background: var(--_s1); min-width: 2px; }
.kks-bars .kks-badge { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 8px; border: 1px solid var(--_grid); color: var(--_muted); font-size: 11px; }
.kks-bars .kks-note { color: var(--_muted); font-size: 12px; }
.kks .kks-empty { color: var(--_muted); padding: 12px 0; }
`
