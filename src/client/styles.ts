/**
 * Styles for the annotator body.
 *
 * The DSH client bundle route serves JavaScript only, so the stylesheet travels
 * inside the bundle and is injected once on first mount. Colors come from the
 * shell's `--dsw-*` aliases, which the theme owner resolves per palette, so the
 * panel follows the shell into the light one; the fallbacks are the inherited
 * values, so a shell that defines no token still renders something legible
 * rather than a palette of its own.
 * @module dsh-annotator/client/styles
 */

/** Marker attribute identifying our own style element. */
const STYLE_MARKER = 'data-dsh-annotator'

/** The stylesheet text. */
export const STYLES = `
.da-root{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;color:var(--dsw-alias-label-primary,inherit);font-size:12px;line-height:1.45}
.da-ic{width:16px;height:16px;flex:none;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.da-grow{flex:1 1 auto}
/* Toolbar */
.da-toolbar{display:flex;align-items:center;gap:6px;flex:0 0 auto;height:46px;padding:0 10px;border-bottom:0.5px solid var(--dsw-alias-border-l3,currentColor);background:var(--dsw-alias-bg-layer-2,transparent);position:relative;z-index:20}
.da-seg{display:flex;align-items:center;gap:2px;padding:2px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));flex:none}
.da-seg-btn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:11.5px;font-weight:500;height:26px;border-radius:7px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px;padding:0 9px 0 7px;white-space:nowrap}
.da-seg-btn:hover{color:var(--dsw-alias-label-primary,inherit)}
.da-seg-btn.da-on{background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-brand-primary,currentColor);box-shadow:var(--dsw-elevation-sm,0 1px 2px rgba(0,0,0,.12))}
.da-mode-seg .da-ic{width:14px;height:14px}
.da-tool-seg{gap:2px}
.da-tool-btn{width:29px;height:26px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.da-tool-btn:hover{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.da-tool-btn.da-on{background:var(--dsw-alias-button-ghost-active-fill,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12)));color:var(--dsw-alias-brand-primary,currentColor)}
.da-icon-btn{width:29px;height:29px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;flex:none}
.da-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,inherit)}
.da-icon-btn:disabled{opacity:.35;cursor:default}
.da-icon-btn.da-on{background:var(--dsw-alias-button-ghost-active-fill,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12)));color:var(--dsw-alias-brand-primary,currentColor);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3,currentColor)}
.da-color-wrap,.da-more-wrap{position:relative;display:flex;flex:none}
.da-color-dot{width:16px;height:16px;border-radius:50%;box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-2,transparent),0 0 0 3.5px var(--dsw-alias-border-l4,rgba(127,127,127,.5))}
.da-pop{position:absolute;z-index:40;background:var(--dsw-alias-bg-layer-2,transparent);border:0.5px solid var(--dsw-alias-border-l2,currentColor);border-radius:11px;box-shadow:var(--dsw-elevation-prominent,0 10px 28px rgba(0,0,0,.18));padding:6px}
.da-color-pop{top:34px;right:-4px;display:flex;gap:4px}
.da-swatch{width:24px;height:24px;border-radius:50%;border:0;cursor:pointer;padding:0;position:relative}
.da-swatch[aria-pressed="true"]{box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-2,transparent),0 0 0 3.5px var(--dsw-alias-brand-primary,currentColor)}
.da-toolbar-sep{width:1px;height:16px;background:var(--dsw-alias-border-l3,currentColor);margin:0 1px;flex:none}
.da-menu-pop{top:36px;right:0;min-width:180px;padding:5px}
.da-menu-label{font-size:10.5px;font-weight:600;color:var(--dsw-alias-label-tertiary,inherit);padding:4px 8px 2px;letter-spacing:.02em}
.da-menu-item{width:100%;display:flex;align-items:center;gap:8px;height:30px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12.5px;cursor:pointer;text-align:left;white-space:nowrap}
.da-menu-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.da-menu-item:disabled{opacity:.4;cursor:default}
.da-menu-item.da-on{background:var(--dsw-alias-button-ghost-active-fill,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12)))}
.da-menu-item.da-danger{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,#c00))}
.da-menu-item .da-ic{width:14px;height:14px}
.da-kbd-hint{margin-left:auto;color:var(--dsw-alias-label-tertiary,inherit);font-size:10.5px}
.da-menu-sep{height:1px;background:var(--dsw-alias-border-l2,currentColor);opacity:.5;margin:4px 2px}
/* Narrow tiers */
.da-tier-compact .da-toolbar{gap:4px;padding:0 8px}
.da-tier-compact .da-seg-btn{width:28px;padding:0}
.da-tier-compact .da-tool-btn{width:27px}
.da-tier-compact .da-icon-btn{width:27px;height:27px}
.da-tier-tiny .da-toolbar{gap:3px;padding:0 6px}
.da-tier-tiny .da-seg{padding:1px;gap:1px}
.da-tier-tiny .da-seg-btn{width:27px;height:25px;padding:0}
.da-tier-tiny .da-tool-btn{width:25px;height:25px}
.da-tier-tiny .da-icon-btn{width:26px;height:26px}
.da-tier-tiny .da-tool-extra{display:none}
.da-tier-tiny .da-color-pop{right:-30px}
/* Main column: stage + tray (rail puts them side by side) */
.da-main{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;min-width:0}
.da-tier-rail .da-main{flex-direction:row}
.da-canvas{position:relative;display:flex;flex-direction:column;flex:1 1 auto;min-height:0;min-width:0}
.da-stage{position:relative;flex:1 1 auto;overflow:auto;scrollbar-gutter:stable;min-height:0;background:var(--dsw-alias-bg-document-preview,transparent)}
.da-surface{position:relative;margin:12px auto;transform-origin:top left;box-shadow:var(--dsw-elevation-prominent,none)}
.da-figure{display:block;user-select:none;-webkit-user-drag:none}
.da-html{display:block;border:0;background:#fff;pointer-events:none}
.da-overlay{position:absolute;inset:0;touch-action:none}
.da-overlay[data-mode="view"]{pointer-events:none}
.da-overlay[data-tool="select"]{cursor:default}
.da-overlay[data-tool="text"]{cursor:text}
.da-overlay:not([data-tool="select"]){cursor:crosshair}
.da-overlay[data-tool="pick"],.da-overlay[data-tool="quote"]{pointer-events:none}
.da-html[data-tool="pick"]{pointer-events:auto;cursor:crosshair}
.da-html[data-tool="quote"]{pointer-events:auto;cursor:text}
.da-canvas-pill{position:absolute;left:12px;bottom:12px;z-index:12;display:flex;align-items:center;gap:2px;height:32px;padding:2px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,transparent);border:0.5px solid var(--dsw-alias-border-l2,currentColor);box-shadow:var(--dsw-elevation-prominent,0 4px 14px rgba(0,0,0,.12))}
.da-pill-btn{min-width:26px;height:26px;padding:0 6px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:11px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.da-pill-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,inherit)}
.da-pill-btn .da-ic{width:14px;height:14px}
.da-pill-pct{min-width:42px;height:26px;padding:0 4px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:11px;font-weight:500;cursor:pointer;font-variant-numeric:tabular-nums}
.da-pill-pct:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.da-pill-txt{font-size:10.5px;font-weight:600}
.da-vsep{width:1px;height:14px;background:var(--dsw-alias-border-l3,currentColor);margin:0 2px}
.da-tier-tiny .da-z-extra{display:none}
/* Inline note composer */
.da-composer{position:absolute;z-index:30;background:var(--dsw-alias-bg-layer-2,transparent);border:0.5px solid var(--dsw-alias-border-l3,currentColor);border-radius:13px;box-shadow:var(--dsw-elevation-prominent,0 12px 32px rgba(0,0,0,.2));padding:9px;display:flex;flex-direction:column;gap:7px}
.da-composer-head{display:flex;align-items:center;gap:6px;min-width:0}
.da-composer-kind{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);white-space:nowrap}
.da-composer-anchor{display:inline-flex;align-items:center;gap:4px;min-width:0;padding:3px 6px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,inherit);font-size:10.5px}
.da-composer-anchor span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.da-composer-anchor .da-ic{width:11px;height:11px}
.da-composer-head .da-icon-btn{margin-left:auto;width:24px;height:24px}
.da-composer-head .da-icon-btn .da-ic{width:13px;height:13px}
.da-composer-text{display:block;width:100%;min-height:62px;resize:none;border:0.5px solid var(--dsw-alias-border-l2,currentColor);border-radius:9px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12.5px;line-height:1.5;padding:7px 8px;outline:none;box-sizing:border-box}
.da-composer-text:focus{border-color:var(--dsw-alias-brand-primary,currentColor)}
.da-intent-seg{display:flex;gap:2px;padding:2px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.da-intent-btn{flex:1;height:24px;padding:0 4px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:11px;font-weight:500;cursor:pointer;white-space:nowrap}
.da-intent-btn:hover{color:var(--dsw-alias-label-primary,inherit)}
.da-intent-btn.da-on{background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-primary,inherit);font-weight:600;box-shadow:var(--dsw-elevation-sm,0 1px 2px rgba(0,0,0,.12))}
.da-intent-btn.da-intent-fix.da-on{color:var(--dsw-alias-state-error-primary,#c92a2a)}
.da-intent-btn.da-intent-suggest.da-on{color:var(--dsw-alias-label-warning,var(--dsw-alias-state-warning-primary,#b35c00))}
.da-intent-btn.da-intent-question.da-on{color:var(--dsw-alias-brand-primary,var(--dsw-alias-state-info-primary,#1971c2))}
.da-composer-foot{display:flex;align-items:center;gap:6px}
.da-composer-hint{font-size:10.5px;color:var(--dsw-alias-label-tertiary,inherit);white-space:nowrap}
/* Tray */
.da-tray{flex:0 0 auto;display:flex;flex-direction:column;max-height:42%;min-height:0;background:var(--dsw-alias-bg-layer-2,transparent);border-top:0.5px solid var(--dsw-alias-border-l2,currentColor);box-shadow:var(--dsw-elevation-prominent,0 -8px 24px rgba(0,0,0,.08));z-index:15}
.da-tray-collapsed{max-height:none}
.da-tier-rail .da-tray{width:340px;max-height:none;min-height:0;border-top:0;border-left:0.5px solid var(--dsw-alias-border-l2,currentColor);box-shadow:none;background:var(--dsw-alias-bg-base,transparent)}
.da-tray-toggle{display:flex;align-items:center;gap:6px;width:100%;height:38px;flex:none;padding:0 10px 0 8px;border:0;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;text-align:left}
.da-tray-toggle:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.da-tray-toggle .da-ic{width:14px;height:14px;color:var(--dsw-alias-label-tertiary,inherit)}
.da-count{min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-secondary,inherit);font-size:10.5px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
.da-goal{display:flex;align-items:center;gap:6px;flex:none;margin:0 10px 8px;padding:5px 9px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.06));border:0.5px solid transparent}
.da-goal:focus-within{border-color:var(--dsw-alias-border-l3,currentColor);background:var(--dsw-alias-bg-base,transparent)}
.da-goal .da-ic{width:13px;height:13px;color:var(--dsw-alias-label-tertiary,inherit)}
.da-goal label{font-size:11px;color:var(--dsw-alias-label-tertiary,inherit);white-space:nowrap;flex:none}
.da-goal-input{flex:1;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;outline:none;padding:0}
.da-goal-input::placeholder{color:var(--dsw-alias-label-tertiary,inherit)}
.da-marks{flex:1 1 auto;min-height:0;overflow:auto;padding:0 8px 6px;display:flex;flex-direction:column;gap:5px}
.da-mark{border:0.5px solid var(--dsw-alias-border-l2,currentColor);border-radius:10px;padding:7px 8px 8px 9px;background:var(--dsw-alias-bg-layer-2,transparent)}
.da-mark:hover,.da-mark-selected{border-color:var(--dsw-alias-border-l4,currentColor)}
.da-mark-selected{box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3,currentColor)}
.da-intent{flex:none;display:inline-flex;align-items:center;height:17px;padding:0 5px;border-radius:5px;font-size:10px;font-weight:600;white-space:nowrap;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-secondary,inherit)}
.da-intent.da-intent-fix{color:var(--dsw-alias-state-error-primary,#c92a2a);background:rgba(224,49,49,.12)}
.da-intent.da-intent-suggest{color:var(--dsw-alias-label-warning,var(--dsw-alias-state-warning-primary,#b35c00));background:rgba(240,140,0,.14)}
.da-intent.da-intent-question{color:var(--dsw-alias-brand-primary,var(--dsw-alias-state-info-primary,#1971c2));background:rgba(25,113,194,.12)}
.da-chip-status{flex:none;display:inline-flex;align-items:center;gap:3px;height:18px;padding:0 5px;border-radius:999px;font-size:10px;font-weight:600;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap}
.da-chip-status .da-ic{width:11px;height:11px}
.da-mark-act{width:24px;height:24px;flex:none;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary,inherit);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.da-mark-act:hover{color:var(--dsw-alias-brand-primary,currentColor);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.da-mark-act .da-ic{width:14px;height:14px}
.da-mark-resolved{opacity:.62}
.da-mark-resolved .da-mark-text{text-decoration:line-through;color:var(--dsw-alias-label-tertiary,inherit)}
.da-resolved-group{display:flex;flex-direction:column;gap:5px;margin-top:2px}
.da-resolved-toggle{display:flex;align-items:center;gap:5px;width:100%;height:26px;padding:0 4px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,inherit);font:inherit;font-size:11px;font-weight:600;cursor:pointer;text-align:left}
.da-resolved-toggle:hover{color:var(--dsw-alias-label-primary,inherit)}
.da-resolved-toggle .da-ic{width:12px;height:12px}
.da-mark-top{display:flex;align-items:center;gap:5px;min-width:0}
.da-mark-num{flex:none;width:20px;height:20px;border-radius:50%;color:#ffffff;font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
.da-mark-sum{flex:1;min-width:0;font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.da-mark-del{width:24px;height:24px;flex:none;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary,inherit);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.da-mark-del:hover{color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,currentColor));background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.da-mark-del .da-ic{width:13.5px;height:13.5px}
.da-mark-text{display:block;width:100%;border:0;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12.5px;line-height:1.45;text-align:left;padding:3px 0 0 25px;cursor:text;word-break:break-word}
.da-mark-text:hover{color:var(--dsw-alias-link,currentColor)}
.da-mark-anchor{margin:3px 0 0 25px;display:flex;align-items:center;gap:4px;font-size:10.5px;color:var(--dsw-alias-label-tertiary,inherit);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.da-mark-anchor span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.da-mark-anchor .da-ic{width:11px;height:11px;flex:none}
.da-tray-foot{flex:none;display:flex;align-items:center;gap:4px;padding:8px 10px 9px;border-top:0.5px solid var(--dsw-alias-border-l2,currentColor)}
.da-foot-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:11.5px;font-weight:500;cursor:pointer;white-space:nowrap}
.da-foot-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,inherit)}
.da-foot-btn:disabled{opacity:.4;cursor:default}
.da-foot-btn.da-on{background:var(--dsw-alias-button-ghost-active-fill,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12)));color:var(--dsw-alias-brand-primary,currentColor)}
.da-foot-btn.da-danger:hover:not(:disabled){color:var(--dsw-alias-label-error,var(--dsw-alias-state-error-primary,currentColor))}
.da-foot-btn .da-ic{width:14px;height:14px}
.da-primary-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 11px;border:0;border-radius:8px;background:var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary,#111111));color:var(--dsw-alias-label-primary-foreground,#ffffff);font:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
.da-primary-btn:hover:not(:disabled){opacity:.86}
.da-primary-btn:disabled{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-tertiary,inherit);cursor:default}
.da-primary-btn .da-ic{width:14px;height:14px}
.da-tier-tiny .da-foot-label{display:none}
.da-tier-tiny .da-chip-label{display:none}
.da-tier-tiny .da-goal label{display:none}
.da-tier-tiny .da-goal{margin:0 6px 6px;padding:4px 7px}
.da-tier-tiny .da-marks{padding:0 6px 6px;gap:4px}
.da-tier-tiny .da-mark-text,.da-tier-tiny .da-mark-anchor{margin-left:0;padding-left:0}
.da-tier-tiny .da-mark-anchor{margin-top:3px}
.da-tier-tiny .da-tray-foot{padding:7px 6px 8px;gap:2px}
.da-tier-tiny .da-tray-toggle{padding:0 6px 0 4px}
/* Toast, banners, hints */
.da-toast{position:absolute;z-index:60;left:50%;top:12px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;max-width:92%;padding:7px 12px;border-radius:10px;background:var(--dsw-alias-label-primary,currentColor);color:var(--dsw-alias-bg-base,transparent);font-size:12px;font-weight:500;box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.22));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.da-toast[data-tone="error"]{background:var(--dsw-alias-state-error-primary,currentColor);color:#ffffff}
.da-toast[data-tone="ok"] .da-ic{color:var(--dsw-alias-state-success-primary,currentColor)}
.da-toast .da-ic{width:13px;height:13px}
.da-toast span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.da-status{flex:0 0 auto;padding:6px 8px;font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}
.da-status[data-tone="error"]{color:var(--dsw-alias-state-error-primary,currentColor)}
.da-status[data-tone="ok"]{color:var(--dsw-alias-state-success-primary,currentColor)}
.da-hint{padding:8px;font-size:12px;color:var(--dsw-alias-label-tertiary,inherit)}
/* Shortcuts modal */
.da-modal-root{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.4)}
.da-modal{width:min(460px,92vw);max-height:82vh;overflow:auto;padding:16px 18px;border-radius:16px;background:var(--dsw-alias-bg-layer-2,transparent);border:0.5px solid var(--dsw-alias-border-l2,currentColor);box-shadow:var(--dsw-elevation-prominent,0 24px 64px rgba(0,0,0,.32));color:var(--dsw-alias-label-primary,inherit)}
.da-modal-head h3{margin:0 0 2px;font-size:14px}
.da-modal-head p{margin:0 0 10px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,inherit)}
.da-ks-group{font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary,inherit);margin:12px 0 5px}
.da-ks-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0;font-size:12.5px}
.da-ks-row kbd{font-family:inherit;font-size:10.5px;font-weight:600;padding:2px 6px;border-radius:5px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));border:0.5px solid var(--dsw-alias-border-l2,currentColor);color:var(--dsw-alias-label-secondary,inherit)}
.da-modal-foot{display:flex;justify-content:flex-end;margin-top:14px}
/* PDF owner bar and page surface (PdfBody renders around the body) */
.da-btn{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;white-space:nowrap;border:0.5px solid var(--dsw-alias-border-l2,currentColor);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font-size:12px;line-height:1;cursor:pointer}
.da-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.da-btn:disabled{opacity:.45;cursor:default}
.da-page{font-size:12px;min-width:44px;text-align:center;color:var(--dsw-alias-label-secondary,inherit)}
.da-pdf{display:flex;flex-direction:column;height:100%;min-height:0}
.da-pdf>.da-toolbar{height:38px;gap:4px;padding:0 10px;background:var(--dsw-alias-bg-base,transparent);border-bottom:0.5px solid var(--dsw-alias-border-l2,currentColor)}
.da-pdf>.da-toolbar .da-btn{height:26px;border-radius:7px}
.da-pdf>.da-toolbar .da-btn:last-child{border-color:transparent;background:var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary,#111111));color:var(--dsw-alias-label-primary-foreground,#ffffff);font-weight:600}
.da-pdf>.da-toolbar .da-spacer{flex:1 1 auto}
.da-pdf>.da-root{flex:1 1 auto;height:auto;min-height:0}
.da-placeholder{flex:1 1 auto;min-height:0;background:var(--dsw-alias-bg-document-preview,transparent)}
.da-office-failed{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:12px}
`

/**
 * Inject the stylesheet into one document exactly once.
 * @param doc - document that hosts the annotator panel.
 */
export function ensureStyles(doc: Document): void {
  if (doc.querySelector(`style[${STYLE_MARKER}]`) !== null) return
  const style = doc.createElement('style')
  style.setAttribute(STYLE_MARKER, '')
  style.textContent = STYLES
  doc.head.append(style)
}
