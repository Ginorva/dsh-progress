// client.js — DSH Web GUI client half of dsh-progress (v0.7.2).
//
// 挂载位置：conversation.view（会话顶部页签栏，order: 125）。
//
// 设计原则：
//   - 直观计数口径（已完成 / 总数），待评估想法（idea）不计入完成率分母
//   - 单一滚动容器（position: absolute; inset: 0; overflow-y: auto），任意位置可滚轮下滑
//   - 支持顶部项目切换器、手动添加项目目录、撤销删除 Toast、快捷键提交/取消
//   - 内置「说明」弹窗（Agent 自动规则 / curl & PowerShell & JSON 幂等写入示例 / 本地数据说明）

window.__ModuleLoader__.load({
  id: 'dsh-progress-panel',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const VIEW_ID = 'dsh-progress'

    const CSS = [
      '.dp-page{isolation:isolate;z-index:1;position:absolute;top:0;left:0;right:0;bottom:calc(var(--dsh-composer-height,152px) + 12px);display:block;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:18px 26px 24px;font-size:13px;color:var(--dsw-alias-label-primary);box-sizing:border-box;background:var(--dsw-alias-bg-base,transparent);font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;line-height:1.45}',
      '.dp-page *{box-sizing:border-box}',
      '.dp-page::-webkit-scrollbar{width:8px;height:8px}',
      '.dp-page::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#71717a) 32%,transparent);border-radius:8px;border:2px solid transparent;background-clip:content-box}',
      '.dp-page::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#71717a) 56%,transparent);background-clip:content-box}',
      '.dp-page::-webkit-scrollbar-track{background:transparent}',

      /* Top bar */
      '.dp-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap}',
      '.dp-head-left{display:flex;align-items:center;gap:10px;min-width:0;flex-wrap:wrap}',
      '.dp-title{font-size:16px;font-weight:700;margin:0;letter-spacing:-0.015em}',
      '.dp-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',

      /* Alert banner */
      '.dp-alert{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 9%,transparent);color:var(--dsw-alias-state-error-primary,#dc2626);border-radius:10px;padding:9px 14px;font-size:12px;margin-bottom:12px;line-height:1.5;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',

      /* Buttons & tabs */
      '.dp-btn{border-radius:7px;border:1px solid color-mix(in srgb,var(--dsw-alias-border-l2,#888) 75%,transparent);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;padding:4px 10px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;line-height:1.35;transition:background .12s,border-color .12s,color .12s;white-space:nowrap}',
      '.dp-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dp-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.dp-btn-accent{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b82f6) 45%,transparent);color:var(--dsw-alias-brand-text,var(--dsw-alias-brand-primary,#3b82f6));background:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b82f6) 9%,transparent)}',
      '.dp-btn-accent:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b82f6) 16%,transparent)}',
      '.dp-btn-danger{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 30%,transparent);color:var(--dsw-alias-state-error-primary,#ef4444);background:transparent}',
      '.dp-btn-danger:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 10%,transparent)}',
      '.dp-btn-ghost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-tertiary);padding:3px 7px;font-size:11.5px}',
      '.dp-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);border-color:transparent}',
      '.dp-btn-sm{padding:2px 8px;font-size:11.5px;border-radius:6px}',
      '.dp-tabs{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 8%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 14%,transparent);flex-wrap:wrap}',
      '.dp-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;padding:4px 9px;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap;transition:background .12s,color .12s}',
      '.dp-tab:hover{color:var(--dsw-alias-label-primary)}',
      '.dp-tab[data-active="1"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.09)}',
      '.dp-badge-num{font-size:10.5px;padding:0 5px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 12%,transparent);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',

      /* Unified hero summary card */
      '.dp-hero{border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 18%,transparent);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px 18px;margin-bottom:14px;display:flex;flex-direction:column;gap:10px}',
      '.dp-hero-top{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}',
      '.dp-hero-pct{font-size:26px;font-weight:750;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);line-height:1}',
      '.dp-hero-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.dp-dot-sep{width:3px;height:3px;border-radius:50%;background:var(--dsw-alias-label-tertiary);opacity:.5}',

      /* Progress bar */
      '.dp-bar-track{height:7px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 14%,transparent);overflow:hidden}',
      '.dp-bar-track-sm{height:5px;width:88px;flex:0 0 auto}',
      '.dp-bar-fill{height:100%;border-radius:999px;background:var(--dsw-alias-brand-primary,#3b82f6);transition:width .25s ease}',
      '.dp-bar-fill[data-done="1"]{background:var(--dsw-alias-state-success-primary,#22c55e)}',

      /* Pills */
      '.dp-pill{font-size:11px;padding:1px 7px;border-radius:999px;font-weight:500;white-space:nowrap;line-height:1.45;display:inline-flex;align-items:center;border:0;font-family:inherit}',
      '.dp-pill-btn{cursor:pointer;transition:opacity .12s,transform .12s}',
      '.dp-pill-btn:hover{opacity:.86;transform:translateY(-0.5px)}',
      '.dp-kind-pill{flex:0 0 auto;min-width:40px;justify-content:center;margin-top:1px}',
      '.dp-inline-tag{display:inline-flex;vertical-align:middle;margin-left:6px;position:relative;top:-1px}',
      '.dp-pill[data-t="bug"]{color:var(--dsw-alias-state-error-primary,#dc2626);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 12%,transparent);font-weight:600}',
      '.dp-pill[data-t="upgrade"]{color:var(--dsw-alias-brand-text,var(--dsw-alias-brand-primary,#2563eb));background:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b82f6) 11%,transparent)}',
      '.dp-pill[data-t="idea"]{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#d97706));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 13%,transparent)}',
      '.dp-pill[data-t="done"]{color:var(--dsw-alias-state-success-primary,#16a34a);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 12%,transparent)}',
      '.dp-pill[data-t="high"]{color:var(--dsw-alias-state-error-primary,#dc2626);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 10%,transparent)}',
      '.dp-pill[data-t="muted"]{color:var(--dsw-alias-label-tertiary);background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 10%,transparent)}',

      /* Sections & aligned rows */
      '.dp-section{border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 18%,transparent);border-radius:12px;background:var(--dsw-alias-bg-layer-1);margin-bottom:14px;overflow:hidden}',
      '.dp-sec-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 4%,transparent);border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 14%,transparent);flex-wrap:wrap}',
      '.dp-sec-title{font-size:13px;font-weight:650;margin:0;display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-primary)}',

      '.dp-cat-group{border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 12%,transparent)}',
      '.dp-cat-group:last-child{border-bottom:0}',
      '.dp-cat-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:11px 16px;cursor:pointer;transition:background .12s}',
      '.dp-cat-row:hover{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 6%,transparent)}',
      '.dp-metric-col{display:flex;align-items:center;gap:8px;flex-wrap:nowrap}',
      '.dp-metric-ratio{font-size:11.5px;color:var(--dsw-alias-label-tertiary);min-width:42px;text-align:right;font-variant-numeric:tabular-nums}',
      '.dp-metric-pct{font-size:12.5px;font-weight:650;min-width:44px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}',
      '.dp-bug-slot{min-width:48px;display:flex;justify-content:flex-end;gap:4px}',

      '.dp-row{display:flex;flex-direction:column;border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 12%,transparent)}',
      '.dp-row:last-child{border-bottom:0}',
      '.dp-row-main{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:10px 16px;cursor:pointer;transition:background .12s}',
      '.dp-row-main:hover{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 6%,transparent)}',
      '.dp-row[data-done="1"] .dp-row-main{opacity:.66}',
      '.dp-row-left{flex:1 1 0;min-width:0;display:flex;align-items:flex-start;gap:9px}',
      '.dp-row-body{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.dp-row-top{display:flex;align-items:flex-start;gap:8px;flex-wrap:nowrap;min-width:0}',
      '.dp-title-wrap{flex:1 1 0;min-width:0;line-height:1.5;word-break:break-word;overflow-wrap:anywhere}',
      '.dp-row-title{font-weight:550;font-size:13px;color:var(--dsw-alias-label-primary)}',
      '.dp-row[data-done="1"] .dp-row-title{text-decoration:line-through}',
      '.dp-row-desc{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.55;white-space:pre-wrap;word-break:break-word}',
      '.dp-row-meta{font-size:11.5px;color:var(--dsw-alias-label-tertiary);display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-variant-numeric:tabular-nums}',
      '.dp-row-right{flex:0 0 auto;align-self:flex-start;display:flex;align-items:center;gap:4px;flex-wrap:nowrap}',

      '.dp-check{width:15px;height:15px;cursor:pointer;accent-color:var(--dsw-alias-state-success-primary,#22c55e);flex:0 0 auto;margin:2px 0 0}',
      '.dp-caret{display:inline-flex;align-items:center;justify-content:center;width:13px;height:19px;font-size:11px;color:var(--dsw-alias-label-tertiary);transition:transform .14s;flex:0 0 auto;user-select:none}',
      '.dp-caret[data-open="1"]{transform:rotate(90deg);color:var(--dsw-alias-label-primary)}',

      /* Expanded inline panel */
      '.dp-expand-panel{padding:11px 16px 14px 38px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 3.5%,transparent);border-top:1px dashed color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 18%,transparent);display:flex;flex-direction:column;gap:9px}',
      '.dp-sub-group-title{font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em;margin:2px 0}',
      '.dp-kind-group{border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 16%,transparent)}',
      '.dp-kind-group:last-child{border-bottom:0}',
      '.dp-kind-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 16px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 3.5%,transparent);border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 11%,transparent);cursor:pointer;flex-wrap:wrap;transition:background .12s}',
      '.dp-kind-head:hover{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 7%,transparent)}',
      '.dp-kind-head-left{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}',
      '.dp-kind-title{font-size:12.5px;font-weight:650;color:var(--dsw-alias-label-primary)}',
      '.dp-kind-stats{font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.dp-status-sub{border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 9%,transparent)}',
      '.dp-status-sub:last-child{border-bottom:0}',
      '.dp-status-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 16px 6px 32px;font-size:11.5px;color:var(--dsw-alias-label-tertiary);background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 2%,transparent);border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 8%,transparent);user-select:none}',
      '.dp-status-head-toggle{cursor:pointer;transition:background .12s,color .12s}',
      '.dp-status-head-toggle:hover{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 6%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dp-status-head-left{display:flex;align-items:center;gap:6px}',
      '.dp-status-empty{padding:8px 16px 8px 36px;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
      '.dp-sub-kind-box{display:flex;flex-direction:column;gap:5px;padding:6px 8px;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 2.5%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 12%,transparent)}',
      '.dp-sub-status-toggle{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--dsw-alias-label-tertiary);cursor:pointer;padding:2px 4px;border-radius:5px;border:0;background:transparent;font-family:inherit;align-self:flex-start}',
      '.dp-sub-status-toggle:hover{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 8%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dp-sub-item{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 15%,transparent);font-size:12.5px}',
      '.dp-sub-left{display:flex;align-items:flex-start;gap:8px;flex:1 1 0;min-width:0;flex-wrap:nowrap}',
      '.dp-sub-right{display:flex;align-items:center;gap:6px;flex:0 0 auto;flex-wrap:nowrap;align-self:flex-start}',
      '.dp-sub-text{flex:1 1 0;min-width:0;line-height:1.5;word-break:break-word;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}',
      '.dp-sub-item[data-done="1"]{opacity:.62}',
      '.dp-path{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary);word-break:break-all}',
      '.dp-prompt-pre,.dp-code{margin:0;padding:9px 12px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 7%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 16%,transparent);font-family:ui-monospace,Consolas,monospace;font-size:11.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary);overflow-x:auto}',

      /* Forms */
      '.dp-form{padding:12px 16px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 4%,transparent);border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 14%,transparent);display:flex;flex-direction:column;gap:8px}',
      '.dp-form-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dp-input,.dp-select,.dp-textarea{border-radius:7px;border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 25%,transparent);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:5px 9px;outline:none}',
      '.dp-input:focus,.dp-select:focus,.dp-textarea:focus{border-color:var(--dsw-alias-brand-primary,#3b82f6)}',
      '.dp-input-grow{flex:1 1 220px;min-width:150px}',
      '.dp-textarea{width:100%;min-height:54px;resize:vertical;line-height:1.45}',
      '.dp-switcher{max-width:190px;padding:3px 8px;font-size:12px}',

      '.dp-onboard{border:1px dashed color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 32%,transparent);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:26px 22px;display:flex;flex-direction:column;align-items:flex-start;gap:10px}',
      '.dp-empty{text-align:center;color:var(--dsw-alias-label-tertiary);padding:28px 12px;font-size:12.5px}',

      /* Integration guide modal */
      '.dp-modal-mask{position:fixed;inset:0;background:rgba(0,0,0,.48);display:flex;align-items:center;justify-content:center;padding:20px;z-index:9998}',
      '.dp-modal{width:min(740px,95vw);max-height:86vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1);border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 25%,transparent);border-radius:14px;overflow:hidden;box-shadow:0 20px 56px rgba(0,0,0,.35)}',
      '.dp-modal-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 18px;border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 16%,transparent);background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 4%,transparent)}',
      '.dp-modal-body{padding:16px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:14px}',
      '.dp-guide-card{border:1px solid color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 16%,transparent);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:7px;background:var(--dsw-alias-bg-base,transparent)}',
      '.dp-guide-title{font-size:13px;font-weight:650;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.dp-guide-desc{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.55}',

      /* Toast with optional undo */
      '.dp-toast{position:fixed;right:22px;bottom:calc(var(--dsh-composer-height,152px) + 18px);background:var(--dsw-alias-toast-bg,#1f2430);color:var(--dsw-alias-toast-label,#fff);padding:8px 14px;border-radius:9px;font-size:12px;z-index:9999;box-shadow:0 6px 20px rgba(0,0,0,.22);display:inline-flex;align-items:center;gap:10px;max-width:min(420px,90vw)}',
      '.dp-toast-undo{border:1px solid rgba(255,255,255,.32);background:rgba(255,255,255,.12);color:inherit;font:inherit;font-size:11.5px;padding:2px 8px;border-radius:5px;cursor:pointer}',
      '.dp-toast-undo:hover{background:rgba(255,255,255,.22)}',

      /* Composer task picker overlay (conversation.input.overlay) */
      '@keyframes dp-pk-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}',
      '.dp-pk{position:absolute;bottom:calc(100% + 8px);left:0;right:0;z-index:120;box-sizing:border-box;display:flex;flex-direction:column;max-height:min(430px,calc(100vh - var(--dsh-composer-height,152px) - 96px));min-width:min(280px,100%);max-width:100%;border-radius:var(--dsw-radius-panel,14px);background:var(--dsw-specific-menu,var(--dsw-alias-bg-layer-1));backdrop-filter:var(--dsw-menu-backdrop-filter,blur(28px) saturate(150%));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,blur(28px) saturate(150%));border:0.5px solid var(--dsw-alias-border-l2,color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 22%,transparent));box-shadow:var(--dsw-elevation-prominent,0 14px 40px rgba(0,0,0,.2));overflow:hidden;color:var(--dsw-alias-label-primary);font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;animation:dp-pk-in .14s ease-out;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}',
      '.dp-pk *{box-sizing:border-box}',
      '.dp-pk-head{display:flex;align-items:center;gap:8px;padding:10px 12px 9px;border-bottom:0.5px solid var(--dsw-alias-border-l1,color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 14%,transparent))}',
      '.dp-pk-search-icon{flex:0 0 auto;color:var(--dsw-alias-label-tertiary);display:inline-flex;align-items:center;justify-content:center}',
      '.dp-pk-search{flex:1 1 0;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.4;padding:1px 0;outline:none}',
      '.dp-pk-search::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.dp-pk-clear{flex:0 0 auto;border:0;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 14%,transparent);color:var(--dsw-alias-label-secondary);width:18px;height:18px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;line-height:1;cursor:pointer;padding:0}',
      '.dp-pk-clear:hover{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 24%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dp-pk-close{flex:0 0 auto;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);width:22px;height:22px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;font-size:15px;line-height:1;transition:background .12s,color .12s}',
      '.dp-pk-close:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dp-pk-filters{display:flex;align-items:center;gap:5px;padding:7px 12px;border-bottom:0.5px solid var(--dsw-alias-border-l1,color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 12%,transparent));overflow-x:auto;flex:0 0 auto}',
      '.dp-pk-filters::-webkit-scrollbar{height:0}',
      '.dp-pk-pill{flex:0 0 auto;border:0.5px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;font-weight:500;padding:3px 9px;border-radius:999px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;transition:background .12s,color .12s,border-color .12s}',
      '.dp-pk-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dp-pk-pill[data-active="1"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b82f6) 11%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b82f6) 28%,transparent);font-weight:600}',
      '.dp-pk-pill[data-active="1"][data-k="bug"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 28%,transparent);color:var(--dsw-alias-state-error-primary,#dc2626)}',
      '.dp-pk-pill[data-active="1"][data-k="upgrade"]{background:color-mix(in srgb,var(--dsw-static-blue-500,#3b82f6) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-static-blue-500,#3b82f6) 28%,transparent);color:var(--dsw-static-blue-600,#2563eb)}',
      '.dp-pk-pill[data-active="1"][data-k="goal"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 28%,transparent);color:var(--dsw-alias-state-success-primary,#16a34a)}',
      '.dp-pk-pill[data-active="1"][data-k="idea"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 13%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 30%,transparent);color:var(--dsw-alias-state-warn-label,#d97706)}',
      '.dp-pk-pill-cnt{font-size:10.5px;opacity:.72;font-variant-numeric:tabular-nums}',
      '.dp-pk-list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:6px 6px 8px;display:flex;flex-direction:column;gap:2px}',
      '.dp-pk-list::-webkit-scrollbar{width:6px}',
      '.dp-pk-list::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 28%,transparent);border-radius:999px}',
      '.dp-pk-group-head{display:flex;align-items:center;gap:6px;padding:7px 9px 4px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary);letter-spacing:.01em;user-select:none}',
      '.dp-pk-group-dot{width:6px;height:6px;border-radius:50%;flex:0 0 auto;background:var(--dsw-alias-label-tertiary)}',
      '.dp-pk-group-dot[data-k="bug"]{background:var(--dsw-alias-state-error-primary,#ef4444)}',
      '.dp-pk-group-dot[data-k="upgrade"]{background:var(--dsw-static-blue-500,#3b82f6)}',
      '.dp-pk-group-dot[data-k="goal"]{background:var(--dsw-alias-state-success-primary,#22c55e)}',
      '.dp-pk-group-dot[data-k="idea"]{background:var(--dsw-alias-state-warn-primary,#f59e0b)}',
      '.dp-pk-group-cnt{margin-left:auto;font-weight:500;opacity:.75;font-variant-numeric:tabular-nums}',
      '.dp-pk-item{position:relative;display:flex;flex-direction:column;gap:3px;padding:8px 10px 8px 12px;border-radius:9px;cursor:pointer;border:0.5px solid transparent;transition:background .1s ease,border-color .1s ease}',
      '.dp-pk-item[data-active="1"]{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 12%,transparent));box-shadow:inset 2.5px 0 0 var(--dsw-alias-brand-primary,#3b82f6)}',
      '.dp-pk-item[data-active="1"][data-k="bug"]{box-shadow:inset 2.5px 0 0 var(--dsw-alias-state-error-primary,#ef4444)}',
      '.dp-pk-item[data-active="1"][data-k="upgrade"]{box-shadow:inset 2.5px 0 0 var(--dsw-static-blue-500,#3b82f6)}',
      '.dp-pk-item[data-active="1"][data-k="goal"]{box-shadow:inset 2.5px 0 0 var(--dsw-alias-state-success-primary,#22c55e)}',
      '.dp-pk-item[data-active="1"][data-k="idea"]{box-shadow:inset 2.5px 0 0 var(--dsw-alias-state-warn-primary,#f59e0b)}',
      '.dp-pk-item-top{display:flex;align-items:center;gap:7px;min-width:0}',
      '.dp-pk-kind{flex:0 0 auto;font-size:10.5px;font-weight:600;line-height:1;padding:3px 6px;border-radius:5px;letter-spacing:.01em}',
      '.dp-pk-kind[data-k="bug"]{color:var(--dsw-alias-state-error-primary,#dc2626);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 13%,transparent)}',
      '.dp-pk-kind[data-k="upgrade"]{color:var(--dsw-static-blue-600,#2563eb);background:color-mix(in srgb,var(--dsw-static-blue-500,#3b82f6) 13%,transparent)}',
      '.dp-pk-kind[data-k="goal"]{color:var(--dsw-alias-state-success-primary,#16a34a);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 13%,transparent)}',
      '.dp-pk-kind[data-k="idea"]{color:var(--dsw-alias-state-warn-label,#d97706);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 14%,transparent)}',
      'body[data-ds-dark-theme] .dp-pk-kind[data-k="upgrade"],body[data-ds-dark-theme] .dp-pk-pill[data-active="1"][data-k="upgrade"]{color:var(--dsw-static-blue-400,#60a5fa)}',
      '.dp-pk-title{flex:1 1 0;min-width:0;font-size:12.5px;font-weight:560;line-height:1.35;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dp-pk-tags{flex:0 0 auto;display:inline-flex;align-items:center;gap:4px}',
      '.dp-pk-tag{font-size:10px;font-weight:600;line-height:1;padding:2px 6px;border-radius:999px;white-space:nowrap}',
      '.dp-pk-tag-doing{color:var(--dsw-static-blue-600,#2563eb);background:color-mix(in srgb,var(--dsw-static-blue-500,#3b82f6) 11%,transparent)}',
      'body[data-ds-dark-theme] .dp-pk-tag-doing{color:var(--dsw-static-blue-400,#60a5fa)}',
      '.dp-pk-tag-high{color:var(--dsw-alias-state-error-primary,#dc2626);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ef4444) 11%,transparent)}',
      '.dp-pk-item-sub{display:flex;align-items:center;gap:10px;min-width:0;font-size:11.5px;line-height:1.35;color:var(--dsw-alias-label-tertiary);padding-left:1px}',
      '.dp-pk-sum{flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dp-pk-date{flex:0 0 auto;font-size:11px;line-height:1;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;opacity:.85}',
      '.dp-pk-state{padding:26px 16px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:8px;font-size:12.5px;color:var(--dsw-alias-label-tertiary)}',
      '.dp-pk-state-err{color:var(--dsw-alias-state-error-primary,#dc2626)}',
      '.dp-pk-foot{display:flex;align-items:center;justify-content:flex-end;padding:6px 12px;border-top:0.5px solid var(--dsw-alias-border-l1,color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 13%,transparent));font-size:11px;color:var(--dsw-alias-label-tertiary);flex:0 0 auto;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#888) 2.5%,transparent)}',
      '.dp-pk-count{font-variant-numeric:tabular-nums;white-space:nowrap}',
    ].join('')

    function insertStyles() {
      if (typeof document === 'undefined') return () => {}
      const prev = document.querySelector('style[data-plugin="dsh-progress"]')
      if (prev) prev.remove()
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-progress'
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => { tag.remove() }
    }

    const CAT_LABELS = { goal: '目标', asset: '资产', decision: '决策', todo: '待办' }
    const KIND_LABELS = { bug: 'Bug', upgrade: '开发任务', idea: '候选想法' }
    const KIND_SECTION_META = [
      { kind: 'bug', title: 'Bug 修复', openLabel: '待修复', emptyOpenText: '当前没有待修复的 Bug', hint: '故障缺陷 · 计入进度' },
      { kind: 'upgrade', title: '开发任务', openLabel: '未完成', emptyOpenText: '当前没有未完成的开发任务', hint: '已立项需求/改进 · 计入进度' },
      { kind: 'idea', title: '候选想法', openLabel: '待评估', emptyOpenText: '当前没有待评估的想法', hint: '未拍板备选池 · 不计入完成率' },
    ]
    const STATUS_LABELS = { open: '待做', doing: '进行中', done: '已完成', dropped: '已放弃' }
    const SOURCE_LABELS = { manual: '手动', agent: 'Agent', automation: '自动写入' }
    const STATUS_ORDER = { doing: 0, open: 1, done: 2, dropped: 3 }
    const KIND_ORDER = { bug: 0, upgrade: 1, idea: 2 }
    const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 }

    function fmtHours(v) {
      const n = Number(v) || 0
      if (n <= 0) return ''
      return (Math.round(n * 10) / 10) + 'h'
    }

    function fmtUpdated(raw) {
      const s = String(raw || '')
      const m = s.match(/^\d{4}-(\d{2}-\d{2})T(\d{2}:\d{2})/)
      return m ? (m[1] + ' ' + m[2]) : s.slice(0, 16)
    }

    function sourceBadgeLabel(record) {
      if (!record || !record.source || record.source === 'manual') return ''
      const base = SOURCE_LABELS[record.source] || record.source
      if (record.source === 'automation' && record.userEdited) return '自动·已改'
      return base
    }

    function sortItemsForDisplay(list) {
      return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
        const sa = STATUS_ORDER[a.status] ?? 9
        const sb = STATUS_ORDER[b.status] ?? 9
        if (sa !== sb) return sa - sb
        const ka = KIND_ORDER[a.kind] ?? 9
        const kb = KIND_ORDER[b.kind] ?? 9
        if (ka !== kb) return ka - kb
        const pa = PRIORITY_ORDER[a.priority] ?? 9
        const pb = PRIORITY_ORDER[b.priority] ?? 9
        if (pa !== pb) return pa - pb
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      })
    }

    function defaultGoalPromptFor(projectName, goal) {
      const catLabel = CAT_LABELS[goal.category] || '目标'
      return [
        `请推进项目「${projectName}」中的阶段${catLabel}：${goal.title}`,
        goal.note ? `说明：${goal.note}` : '',
        goal.eta ? `预计日期：${goal.eta}` : '',
        `完成后请调用 progress_complete（id: "${goal.id}", project: "${projectName}", entity: "goal"）标记完成。`,
      ].filter(Boolean).join('\n')
    }

    function progressCompleteLineFor(projectName, item) {
      const idPart = item && item.id ? String(item.id) : ''
      return projectName
        ? `完成后请调用 progress_complete（id: "${idPart}", project: "${projectName}"）标记完成。`
        : `完成后请调用 progress_complete（id: "${idPart}"）标记完成。`
    }

    function ensurePromptCompleteRule(promptText, projectName, item) {
      const custom = promptText && String(promptText).trim()
      if (!custom) return ''
      if (/progress_complete\b/.test(custom)) return custom
      return `${custom}\n\n${progressCompleteLineFor(projectName, item)}`
    }

    function defaultPromptFor(projectName, item) {
      const completeLine = progressCompleteLineFor(projectName, item)
      const custom = ensurePromptCompleteRule(item.promptText, projectName, item)
      if (custom) return custom
      const kindLabel = KIND_LABELS[item.kind] || item.kind
      return [
        `请处理项目「${projectName}」中的${kindLabel}项：${item.title}`,
        item.summary ? `背景与说明：${item.summary}` : '',
        item.eta ? `预计日期：${item.eta}` : '',
        completeLine,
      ].filter(Boolean).join('\n')
    }

    function isComposingEvent(e) {
      return Boolean(e && (e.isComposing || (e.nativeEvent && e.nativeEvent.isComposing)))
    }

    function truncateText(raw, maxLen = 60) {
      const s = String(raw || '').replace(/\s+/g, ' ').trim()
      if (!s) return ''
      return s.length > maxLen ? (s.slice(0, maxLen) + '…') : s
    }

    function ProgressTaskIcon(props) {
      const size = (props && props.size) || 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: props && props.className,
        style: props && props.style,
        'aria-hidden': true,
      },
      h('rect', { x: 2.25, y: 2.25, width: 11.5, height: 11.5, rx: 2.5 }),
      h('path', { d: 'M5.1 6.1L6.45 7.45L8.95 4.95' }),
      h('path', { d: 'M10.1 6.2H11.5' }),
      h('path', { d: 'M5.1 10.2H11.3' }))
    }

    function sortGoalsForPicker(list) {
      return [...(Array.isArray(list) ? list : [])]
        .filter((g) => g && g.status === 'active')
        .sort((a, b) => {
          const ea = a.eta ? String(a.eta) : '9999-99-99'
          const eb = b.eta ? String(b.eta) : '9999-99-99'
          if (ea !== eb) return ea.localeCompare(eb)
          return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
        })
    }

    const PICKER_KIND_META = {
      bug: { label: 'Bug', groupLabel: 'Bug · 缺陷修复' },
      upgrade: { label: '任务', groupLabel: '开发任务' },
      goal: { label: '目标', groupLabel: '阶段目标' },
      idea: { label: '想法', groupLabel: '候选想法（待评估）' },
    }
    const PICKER_FILTER_ORDER = ['all', 'bug', 'upgrade', 'goal', 'idea']

    function parseDateFromId(id) {
      const m = String(id || '').match(/^[ig]-([a-z0-9]{7,9})-[0-9a-f]{6}$/i)
      if (!m) return ''
      const ms = parseInt(m[1], 36)
      if (!Number.isFinite(ms) || ms < 1577836800000 || ms > 2208988800000) return ''
      const d = new Date(ms)
      const pad = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    }

    function resolveCreatedDate(rec) {
      const extractFull = (raw) => {
        const m = String(raw || '').trim().match(/^(\d{4}-\d{2}-\d{2})/)
        return m ? m[1] : ''
      }
      let full = extractFull(rec && rec.createdAt)
      let label = '创建于'
      if (!full) {
        full = parseDateFromId(rec && rec.id)
      }
      if (!full) {
        full = extractFull(rec && rec.updatedAt)
        label = '更新于'
      }
      if (!full) return { short: '', full: '', label: '' }
      const nowYear = String(new Date().getFullYear())
      const short = full.startsWith(nowYear + '-') ? full.slice(5) : full
      return { short, full, label }
    }

    function buildTaskPickerEntries(projects, opts = {}) {
      const isWorkspace = Boolean(opts.isWorkspace)
      const entries = []
      const seenIds = new Set()

      const pushEntry = (entry) => {
        if (!entry || !entry.id || seenIds.has(entry.id)) return
        seenIds.add(entry.id)
        entries.push(entry)
      }

      const makeItemEntry = (projName, it) => {
        const dateInfo = resolveCreatedDate(it)
        return {
          id: `item::${projName}::${it.id}`,
          entity: 'item',
          projectName: projName,
          kind: it.kind === 'bug' || it.kind === 'idea' ? it.kind : 'upgrade',
          kindLabel: (PICKER_KIND_META[it.kind] || PICKER_KIND_META.upgrade).label,
          status: it.status === 'doing' ? 'doing' : 'open',
          priority: String(it.priority || ''),
          title: String(it.title || it.id).trim(),
          summary: truncateText(it.summary, 120),
          dateShort: dateInfo.short,
          dateFull: dateInfo.full,
          dateLabel: dateInfo.label,
          prompt: defaultPromptFor(projName, it),
        }
      }

      const makeGoalEntry = (projName, g) => {
        const dateInfo = resolveCreatedDate(g)
        return {
          id: `goal::${projName}::${g.id}`,
          entity: 'goal',
          projectName: projName,
          kind: 'goal',
          kindLabel: PICKER_KIND_META.goal.label,
          status: 'active',
          priority: '',
          title: String(g.title || g.id).trim(),
          summary: truncateText(g.note, 120),
          dateShort: dateInfo.short,
          dateFull: dateInfo.full,
          dateLabel: dateInfo.label,
          prompt: defaultGoalPromptFor(projName, g),
        }
      }

      for (const proj of (Array.isArray(projects) ? projects : [])) {
        if (!proj || !proj.name) continue
        const projName = String(proj.name)
        const activeItems = sortItemsForDisplay(
          (Array.isArray(proj.items) ? proj.items : []).filter((it) => it && (it.status === 'open' || it.status === 'doing')),
        )
        const bugs = activeItems.filter((it) => it.kind === 'bug')
        const upgrades = activeItems.filter((it) => it.kind === 'upgrade')
        const ideas = activeItems.filter((it) => it.kind === 'idea')
        const goals = sortGoalsForPicker(proj.goals)
        if (isWorkspace && bugs.length + upgrades.length + goals.length + ideas.length === 0) continue
        for (const it of bugs) pushEntry(makeItemEntry(projName, it))
        for (const it of upgrades) pushEntry(makeItemEntry(projName, it))
        for (const g of goals) pushEntry(makeGoalEntry(projName, g))
        for (const it of ideas) pushEntry(makeItemEntry(projName, it))
      }

      return { entries, isWorkspace }
    }

    function buildTaskPickerData(projects, opts = {}) {
      const { entries, isWorkspace } = buildTaskPickerEntries(projects, opts)
      const options = []
      const promptById = new Map()
      for (const e of entries) {
        const group = isWorkspace
          ? { name: `proj:${e.projectName}`, label: e.projectName }
          : { name: e.kind, label: (PICKER_KIND_META[e.kind] || PICKER_KIND_META.upgrade).groupLabel }
        const detailParts = [
          isWorkspace ? e.projectName : '',
          e.dateShort || '',
        ].filter(Boolean)
        const opt = {
          id: e.id,
          label: e.title,
          group,
        }
        if (e.status === 'doing') opt.badge = '进行中'
        else if (e.priority === 'high') opt.badge = '高优'
        if (detailParts.length > 0) opt.detail = detailParts.join(' · ')
        options.push(opt)
        promptById.set(e.id, e.prompt)
      }
      return { options, promptById }
    }

    async function fetchJsonWithSignal(url, signal) {
      const res = await fetch(url, { cache: 'no-store', signal })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || `HTTP ${res.status}`)
      }
      return data
    }

    async function loadSessionTaskEntries(sessionId, signal) {
      const cur = await fetchJsonWithSignal('/api/progress/current?session=' + encodeURIComponent(sessionId), signal)
      if (cur.mode === 'project' && cur.project) {
        const { entries } = buildTaskPickerEntries([cur.project], { isWorkspace: false })
        return {
          mode: 'project',
          scopeLabel: String(cur.project.name || ''),
          entries,
        }
      }
      if (cur.mode === 'workspace' && Array.isArray(cur.children)) {
        const candidates = cur.children
          .filter((c) => c && c.hasProgressJson && c.path)
          .slice(0, 20)
        const wsLabel = cur.workspaceName ? `${cur.workspaceName} · 聚合` : '工作区聚合'
        if (candidates.length === 0) return { mode: 'workspace', scopeLabel: wsLabel, entries: [] }
        const results = await Promise.allSettled(
          candidates.map((c) =>
            fetchJsonWithSignal('/api/progress/project?path=' + encodeURIComponent(c.path), signal)
              .then((data) => ({
                name: data.name || c.name,
                items: Array.isArray(data.items) ? data.items : [],
                goals: Array.isArray(data.goals) ? data.goals : [],
              })),
          ),
        )
        if (signal && signal.aborted) return { mode: 'workspace', scopeLabel: wsLabel, entries: [] }
        const projects = []
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value) projects.push(r.value)
        }
        const { entries } = buildTaskPickerEntries(projects, { isWorkspace: true })
        return {
          mode: 'workspace',
          scopeLabel: wsLabel,
          entries,
        }
      }
      return { mode: 'empty', scopeLabel: '', entries: [] }
    }

    async function loadSessionTaskOptions(sessionId, signal) {
      const loaded = await loadSessionTaskEntries(sessionId, signal)
      const options = []
      const promptById = new Map()
      const isWorkspace = loaded.mode === 'workspace'
      for (const e of loaded.entries) {
        const group = isWorkspace
          ? { name: `proj:${e.projectName}`, label: e.projectName }
          : { name: e.kind, label: (PICKER_KIND_META[e.kind] || PICKER_KIND_META.upgrade).groupLabel }
        const detailParts = [
          isWorkspace ? e.projectName : '',
          e.dateShort || '',
        ].filter(Boolean)
        const opt = { id: e.id, label: e.title, group }
        if (e.status === 'doing') opt.badge = '进行中'
        else if (e.priority === 'high') opt.badge = '高优'
        if (detailParts.length > 0) opt.detail = detailParts.join(' · ')
        options.push(opt)
        promptById.set(e.id, e.prompt)
      }
      return { options, promptById }
    }

    function createPickerStore() {
      const openMap = new Map()
      const listeners = new Set()
      let seq = 0
      const emit = () => {
        for (const fn of listeners) {
          try { fn() } catch { /* ignore */ }
        }
      }
      return {
        isOpen(sessionId) {
          return Boolean(sessionId && openMap.has(sessionId))
        },
        tokenOf(sessionId) {
          return sessionId ? (openMap.get(sessionId) || 0) : 0
        },
        open(sessionId) {
          if (!sessionId) return
          seq += 1
          openMap.set(sessionId, seq)
          emit()
        },
        close(sessionId) {
          if (!sessionId || !openMap.has(sessionId)) return
          openMap.delete(sessionId)
          emit()
        },
        clear() {
          if (openMap.size === 0) return
          openMap.clear()
          emit()
        },
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
      }
    }

    function filterAndGroupPickerEntries(entries, mode, kindFilter, query) {
      const q = String(query || '').trim().toLowerCase()
      const tokens = q ? q.split(/\s+/).filter(Boolean) : []
      const filtered = (Array.isArray(entries) ? entries : []).filter((e) => {
        if (kindFilter && kindFilter !== 'all' && e.kind !== kindFilter) return false
        if (tokens.length === 0) return true
        const hay = [e.title, e.summary, e.projectName, e.kindLabel, e.dateFull, e.dateShort, e.status === 'doing' ? '进行中' : '', e.priority === 'high' ? '高优' : ''].join(' ').toLowerCase()
        return tokens.every((tk) => hay.includes(tk))
      })
      const isWorkspace = mode === 'workspace'
      const groups = []
      const groupMap = new Map()
      for (const e of filtered) {
        const gKey = isWorkspace ? `proj:${e.projectName}` : e.kind
        let grp = groupMap.get(gKey)
        if (!grp) {
          grp = {
            key: gKey,
            kind: isWorkspace ? '' : e.kind,
            label: isWorkspace ? e.projectName : ((PICKER_KIND_META[e.kind] || PICKER_KIND_META.upgrade).groupLabel),
            rows: [],
          }
          groupMap.set(gKey, grp)
          groups.push(grp)
        }
        grp.rows.push(e)
      }
      return { filtered, groups }
    }

    function SearchGlyph() {
      return h('svg', {
        width: 14,
        height: 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('circle', { cx: 7, cy: 7, r: 4.5 }),
      h('path', { d: 'M10.4 10.4L13.5 13.5' }))
    }

    function makeTaskPickerOverlay(pickerStore, getSessions) {
      return function TaskPickerOverlay(props) {
        const sessionId = props && props.sessionId ? String(props.sessionId) : ''
        const [openToken, setOpenToken] = React.useState(() => pickerStore.tokenOf(sessionId))
        const [status, setStatus] = React.useState('idle')
        const [error, setError] = React.useState('')
        const [mode, setMode] = React.useState('empty')
        const [entries, setEntries] = React.useState([])
        const [query, setQuery] = React.useState('')
        const [kindFilter, setKindFilter] = React.useState('all')
        const [activeIdx, setActiveIdx] = React.useState(0)
        const [reloadTick, setReloadTick] = React.useState(0)

        const cardRef = React.useRef(null)
        const searchRef = React.useRef(null)
        const activeItemRef = React.useRef(null)

        React.useEffect(() => {
          setOpenToken(pickerStore.tokenOf(sessionId))
          return pickerStore.subscribe(() => {
            setOpenToken(pickerStore.tokenOf(sessionId))
          })
        }, [sessionId])

        const isOpen = openToken > 0

        React.useEffect(() => {
          if (!isOpen || !sessionId) return undefined
          const ac = typeof AbortController === 'function' ? new AbortController() : null
          setStatus('loading')
          setError('')
          setQuery('')
          setKindFilter('all')
          setActiveIdx(0)
          loadSessionTaskEntries(sessionId, ac ? ac.signal : undefined).then(
            (res) => {
              if (ac && ac.signal.aborted) return
              setMode(res.mode)
              setEntries(res.entries)
              setStatus('ready')
            },
            (err) => {
              if (ac && ac.signal.aborted) return
              setEntries([])
              setError(err instanceof Error ? err.message : String(err))
              setStatus('error')
            },
          )
          return () => {
            if (ac) ac.abort()
          }
        }, [isOpen, openToken, sessionId, reloadTick])

        React.useEffect(() => {
          if (!isOpen) return undefined
          const isCoarsePointer = typeof window !== 'undefined'
            && typeof window.matchMedia === 'function'
            && window.matchMedia('(pointer: coarse)').matches
          if (isCoarsePointer) return undefined
          const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(() => { if (searchRef.current) searchRef.current.focus() })
            : setTimeout(() => { if (searchRef.current) searchRef.current.focus() }, 0)
          return () => {
            if (typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
            else clearTimeout(raf)
          }
        }, [isOpen, openToken])

        React.useEffect(() => {
          if (!isOpen) return undefined
          const onPointerDown = (ev) => {
            if (cardRef.current && cardRef.current.contains(ev.target)) return
            pickerStore.close(sessionId)
          }
          document.addEventListener('pointerdown', onPointerDown, true)
          return () => {
            document.removeEventListener('pointerdown', onPointerDown, true)
          }
        }, [isOpen, sessionId])

        React.useEffect(() => {
          if (isOpen && activeItemRef.current && typeof activeItemRef.current.scrollIntoView === 'function') {
            activeItemRef.current.scrollIntoView({ block: 'nearest' })
          }
        }, [isOpen, activeIdx, kindFilter, query, status])

        if (!isOpen) return null

        const counts = { all: entries.length, bug: 0, upgrade: 0, goal: 0, idea: 0 }
        for (const e of entries) {
          if (e.kind in counts) counts[e.kind] += 1
        }
        const availableFilters = PICKER_FILTER_ORDER.filter((k) => k === 'all' || counts[k] > 0)
        const effectiveFilter = availableFilters.includes(kindFilter) ? kindFilter : 'all'
        const { filtered, groups } = filterAndGroupPickerEntries(entries, mode, effectiveFilter, query)
        const safeIdx = filtered.length > 0 ? Math.min(Math.max(activeIdx, 0), filtered.length - 1) : 0

        const closeAndFocus = () => {
          pickerStore.close(sessionId)
          const sessions = getSessions()
          const actx = sessions && typeof sessions.scope === 'function' ? sessions.scope(sessionId) : undefined
          const conv = actx && typeof actx.get === 'function' ? actx.get('conversation') : undefined
          if (conv && conv.input && typeof conv.input.for === 'function') {
            try { conv.input.for(actx).focus() } catch { /* ignore */ }
          }
        }

        const pickEntry = (entry) => {
          if (!entry) return
          const sessions = getSessions()
          pickerStore.close(sessionId)
          try {
            insertPromptIntoSessionDraft(sessions, sessionId, entry.prompt)
          } catch {
            // ignore disposed session
          }
        }

        const onKeyDown = (ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault()
            closeAndFocus()
            return
          }
          if (ev.key === 'Tab' && availableFilters.length > 1) {
            ev.preventDefault()
            const curPos = availableFilters.indexOf(effectiveFilter)
            const nextPos = (curPos + (ev.shiftKey ? -1 : 1) + availableFilters.length) % availableFilters.length
            setKindFilter(availableFilters[nextPos])
            setActiveIdx(0)
            return
          }
          if (ev.key === 'ArrowDown') {
            if (filtered.length === 0) return
            ev.preventDefault()
            setActiveIdx((safeIdx + 1) % filtered.length)
            return
          }
          if (ev.key === 'ArrowUp') {
            if (filtered.length === 0) return
            ev.preventDefault()
            setActiveIdx((safeIdx - 1 + filtered.length) % filtered.length)
            return
          }
          if (ev.key === 'Enter' && !isComposingEvent(ev)) {
            if (status !== 'ready' || filtered.length === 0) return
            ev.preventDefault()
            pickEntry(filtered[safeIdx])
          }
        }

        let flatIdx = 0
        const filterLabels = { all: '全部', bug: 'Bug', upgrade: '任务', goal: '目标', idea: '想法' }

        return h('div', {
          ref: cardRef,
          className: 'dp-pk',
          role: 'dialog',
          'aria-label': '选择当前项目待办填入提示词',
          onKeyDown,
        },
        h('div', { className: 'dp-pk-head' },
          h('span', { className: 'dp-pk-search-icon' }, h(SearchGlyph)),
          h('input', {
            ref: searchRef,
            className: 'dp-pk-search',
            type: 'text',
            placeholder: '搜索未完成的 Bug、任务、目标或摘要…',
            'aria-label': '搜索未完成待办',
            value: query,
            onChange: (ev) => { setQuery(ev.target.value); setActiveIdx(0) },
          }),
          query
            ? h('button', {
              type: 'button',
              className: 'dp-pk-clear',
              'aria-label': '清空搜索',
              onClick: () => { setQuery(''); setActiveIdx(0); if (searchRef.current) searchRef.current.focus() },
            }, '×')
            : null,
          h('button', {
            type: 'button',
            className: 'dp-pk-close',
            'aria-label': '关闭',
            title: '关闭',
            onClick: closeAndFocus,
          }, '×'),
        ),
        status === 'ready' && availableFilters.length > 1
          ? h('div', { className: 'dp-pk-filters', role: 'tablist', 'aria-label': '按类型筛选' },
            availableFilters.map((fk) => h('button', {
              key: fk,
              type: 'button',
              role: 'tab',
              'aria-selected': effectiveFilter === fk,
              className: 'dp-pk-pill',
              'data-k': fk,
              'data-active': effectiveFilter === fk ? '1' : '0',
              onClick: () => { setKindFilter(fk); setActiveIdx(0); if (searchRef.current) searchRef.current.focus() },
            },
            h('span', null, filterLabels[fk] || fk),
            h('span', { className: 'dp-pk-pill-cnt' }, String(counts[fk])))),
          )
          : null,
        h('div', { className: 'dp-pk-list', role: 'listbox', 'aria-label': '待办列表' },
          status === 'loading'
            ? h('div', { className: 'dp-pk-state' }, '正在加载当前项目未完成待办…')
            : status === 'error'
              ? h('div', { className: 'dp-pk-state dp-pk-state-err' },
                h('span', null, error || '加载失败'),
                h('button', {
                  type: 'button',
                  className: 'dp-btn dp-btn-sm',
                  onClick: () => setReloadTick((n) => n + 1),
                }, '重试'))
              : entries.length === 0
                ? h('div', { className: 'dp-pk-state' },
                  h('span', null, mode === 'empty' ? '当前会话还没有纳管或建档的项目进度' : '当前项目暂无未完成待办'),
                  h('span', { style: { fontSize: '11.5px', opacity: 0.78 } }, '可切到顶部「项目进度」页签查看或新增'))
                : filtered.length === 0
                  ? h('div', { className: 'dp-pk-state' },
                    h('span', null, '没有匹配的未完成待办'),
                    h('button', {
                      type: 'button',
                      className: 'dp-btn dp-btn-sm',
                      onClick: () => { setQuery(''); setKindFilter('all'); setActiveIdx(0); if (searchRef.current) searchRef.current.focus() },
                    }, '清空筛选'))
                  : groups.map((grp) => h('div', { key: grp.key },
                    (groups.length > 1 || mode === 'workspace')
                      ? h('div', { className: 'dp-pk-group-head' },
                        h('span', { className: 'dp-pk-group-dot', 'data-k': grp.kind }),
                        h('span', null, grp.label),
                        h('span', { className: 'dp-pk-group-cnt' }, String(grp.rows.length)))
                      : null,
                    grp.rows.map((entry) => {
                      const idx = flatIdx++
                      const isAct = idx === safeIdx
                      return h('div', {
                        key: entry.id,
                        ref: isAct ? activeItemRef : null,
                        role: 'option',
                        'aria-selected': isAct,
                        className: 'dp-pk-item',
                        'data-k': entry.kind,
                        'data-active': isAct ? '1' : '0',
                        onMouseEnter: () => setActiveIdx(idx),
                        onClick: () => pickEntry(entry),
                      },
                      h('div', { className: 'dp-pk-item-top' },
                        h('span', { className: 'dp-pk-kind', 'data-k': entry.kind }, entry.kindLabel),
                        h('span', { className: 'dp-pk-title', title: entry.title }, entry.title),
                        h('span', { className: 'dp-pk-tags' },
                          entry.status === 'doing' ? h('span', { className: 'dp-pk-tag dp-pk-tag-doing' }, '进行中') : null,
                          entry.priority === 'high' ? h('span', { className: 'dp-pk-tag dp-pk-tag-high' }, '高优') : null,
                          entry.dateShort
                            ? h('span', {
                              className: 'dp-pk-date',
                              title: entry.dateFull ? `${entry.dateLabel} ${entry.dateFull}` : undefined,
                            }, entry.dateShort)
                            : null,
                        ),
                      ),
                      entry.summary
                        ? h('div', { className: 'dp-pk-item-sub' },
                          h('span', { className: 'dp-pk-sum', title: entry.summary }, entry.summary))
                        : null)
                    }),
                  )),
        ),
        status === 'ready'
          ? h('div', { className: 'dp-pk-foot' },
            h('span', { className: 'dp-pk-count' },
              entries.length === filtered.length
                ? `未完成 ${entries.length} 条`
                : `${filtered.length} / ${entries.length} 条未完成`))
          : null)
      }
    }

    function insertPromptIntoSessionDraft(sessions, sessionId, prompt) {
      const actx = sessions && typeof sessions.scope === 'function' ? sessions.scope(sessionId) : undefined
      if (!actx) return false
      const conv = typeof actx.get === 'function' ? actx.get('conversation') : undefined
      if (!conv || !conv.input || typeof conv.input.for !== 'function') return false
      const input = conv.input.for(actx)
      const snap = input && input.state && typeof input.state.getSnapshot === 'function'
        ? input.state.getSnapshot()
        : null
      if (snap && (snap.phase === 'sending' || snap.phase === 'submitting' || snap.phase === 'adjudicating')) {
        if (typeof input.notify === 'function') input.notify('error', '当前会话正在提交消息，请稍后再试')
        return false
      }
      if (snap && snap.phase === 'claimed') {
        if (typeof input.notify === 'function') input.notify('error', '请先退出当前命令模式再插入任务提示词')
        return false
      }
      const prev = snap && typeof snap.draft === 'string' ? snap.draft : ''
      if (!prev.trim()) {
        input.setDraft(prompt)
      } else if (snap && Array.isArray(snap.occurrences) && snap.occurrences.length > 0) {
        const inserted = typeof actx.bail === 'function'
          ? actx.bail(actx, 'slash/input-insert-text', {
            text: '\n\n' + prompt,
            span: { start: prev.length, end: prev.length, draftRev: snap.draftRev },
          }) === true
          : false
        if (!inserted) {
          if (typeof input.notify === 'function') {
            input.notify('error', '输入框包含引用标签，未覆盖原有草稿；请清空或移至末尾后重试')
          }
          return false
        }
      } else {
        input.setDraft(prev.replace(/\s+$/, '') + '\n\n' + prompt)
      }
      if (typeof input.focus === 'function') input.focus()
      return true
    }

    function copyText(text, notify, okMsg = '已复制') {
      const done = () => notify(okMsg)
      if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(done).catch(() => notify('复制失败'))
        return
      }
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
        done()
      } catch {
        notify('复制失败')
      }
    }

    async function apiJson(url, options = {}) {
      const res = await fetch(url, {
        cache: 'no-store',
        ...options,
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data || data.ok !== true) {
        if (res.status === 404 && !data?.error) {
          throw new Error('HTTP 404：宿主新接口尚未加载，请完整退出并重启一次 DSH 桌面端')
        }
        throw new Error((data && data.error) || ('HTTP ' + res.status))
      }
      return data
    }

    function ProgressView(props) {
      const sessionId = typeof props?.sessionId === 'string' ? props.sessionId : ''
      const [tab, setTab] = React.useState('current') // 'current' | 'catalog'
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState('')
      const [currentData, setCurrentData] = React.useState(null)
      const [catalogData, setCatalogData] = React.useState(null)
      const [overviewData, setOverviewData] = React.useState(null)
      const [selectedProjectName, setSelectedProjectName] = React.useState('')

      const [itemKindFilter, setItemKindFilter] = React.useState('all') // 'all' | 'bug' | 'upgrade' | 'idea'
      const [itemStatusFilter, setItemStatusFilter] = React.useState('layered') // 'layered' | 'active' | 'doing' | 'done' | 'dropped'
      const [itemQuery, setItemQuery] = React.useState('')
      const [collapsedKinds, setCollapsedKinds] = React.useState({})
      const [expandedSubGroups, setExpandedSubGroups] = React.useState({})
      const [catalogFilter, setCatalogFilter] = React.useState('all')
      const [catalogQuery, setCatalogQuery] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [toastState, setToastState] = React.useState(null) // { msg, undoLabel?, onUndo? }
      const [showGuide, setShowGuide] = React.useState(false)
      const [guideSnippetTab, setGuideSnippetTab] = React.useState('curl') // 'curl' | 'ps' | 'json'

      const [phaseDraft, setPhaseDraft] = React.useState({ editing: false, phase: '', phaseEta: '' })
      const [showGoalForm, setShowGoalForm] = React.useState(false)
      const [goalDraft, setGoalDraft] = React.useState({ title: '', category: 'goal', eta: '', note: '' })
      const [editGoal, setEditGoal] = React.useState(null)
      const [showItemForm, setShowItemForm] = React.useState(false)
      const [itemDraft, setItemDraft] = React.useState({ title: '', kind: 'upgrade', priority: 'medium', status: 'open', eta: '', estimateH: '', summary: '', promptText: '' })
      const [editItem, setEditItem] = React.useState(null)
      const [expandedProjects, setExpandedProjects] = React.useState({})
      const [expandedRows, setExpandedRows] = React.useState({})
      const [inlineAdd, setInlineAdd] = React.useState({})
      const [previewByPath, setPreviewByPath] = React.useState({})
      const [showAddDirForm, setShowAddDirForm] = React.useState(false)
      const [addDirDraft, setAddDirDraft] = React.useState({ path: '', name: '' })

      const mountedRef = React.useRef(true)
      const toastTimerRef = React.useRef(null)
      const reqSeqRef = React.useRef(0)
      const itemsSectionRef = React.useRef(null)

      const stop = (e) => { if (e && typeof e.stopPropagation === 'function') e.stopPropagation() }

      React.useEffect(() => {
        mountedRef.current = true
        return () => {
          mountedRef.current = false
          if (toastTimerRef.current) {
            clearTimeout(toastTimerRef.current)
            toastTimerRef.current = null
          }
        }
      }, [])

      const notify = (msg, options = null) => {
        if (!mountedRef.current) return
        const hasUndo = Boolean(options && typeof options.onUndo === 'function')
        setToastState({
          msg,
          undoLabel: hasUndo ? (options.undoLabel || '撤销') : '',
          onUndo: hasUndo ? options.onUndo : null,
        })
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setToastState(null)
        }, hasUndo ? 5200 : 2400)
      }

      React.useEffect(() => {
        if (!showGuide) return () => {}
        const onKey = (e) => { if (e.key === 'Escape') setShowGuide(false) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [showGuide])

      const resetDrafts = () => {
        setPhaseDraft({ editing: false, phase: '', phaseEta: '' })
        setShowGoalForm(false)
        setGoalDraft({ title: '', category: 'goal', eta: '', note: '' })
        setEditGoal(null)
        setShowItemForm(false)
        setItemDraft({ title: '', kind: 'upgrade', priority: 'medium', status: 'open', eta: '', estimateH: '', summary: '', promptText: '' })
        setEditItem(null)
        setInlineAdd({})
      }

      const loadAll = React.useCallback(async (quiet = false) => {
        const seq = reqSeqRef.current + 1
        reqSeqRef.current = seq
        if (!quiet) { setLoading(true); setError('') }
        const qs = sessionId ? ('?session=' + encodeURIComponent(sessionId)) : ''
        const [curRes, catRes, ovRes] = await Promise.allSettled([
          apiJson('/api/progress/current' + qs),
          apiJson('/api/progress/catalog' + qs),
          apiJson('/api/progress/overview'),
        ])
        if (!mountedRef.current || reqSeqRef.current !== seq) return
        let anyOk = false
        const errs = []
        if (curRes.status === 'fulfilled') { setCurrentData(curRes.value); anyOk = true }
        else errs.push(curRes.reason instanceof Error ? curRes.reason.message : String(curRes.reason))
        if (catRes.status === 'fulfilled') { setCatalogData(catRes.value); anyOk = true }
        else errs.push(catRes.reason instanceof Error ? catRes.reason.message : String(catRes.reason))
        if (ovRes.status === 'fulfilled') { setOverviewData(ovRes.value); anyOk = true }
        else errs.push(ovRes.reason instanceof Error ? ovRes.reason.message : String(ovRes.reason))
        if (!anyOk && errs.length > 0) setError(errs[0])
        else if (errs.length > 0) notify('部分数据加载失败：' + errs[0])
        else setError('')
        setLoading(false)
      }, [sessionId])

      React.useEffect(() => {
        setSelectedProjectName('')
        resetDrafts()
        setItemKindFilter('all')
        setItemStatusFilter('layered')
        setItemQuery('')
        setPreviewByPath({})
        loadAll(false)
      }, [sessionId])

      const mutate = async (fn, okMsg, undoOptions = null) => {
        setBusy(true)
        try {
          await fn()
          await loadAll(true)
          if (okMsg) notify(okMsg, undoOptions)
        } catch (err) {
          notify('操作失败：' + (err instanceof Error ? err.message : String(err)))
        } finally {
          if (mountedRef.current) setBusy(false)
        }
      }

      const loadUnregisteredPreview = async (entry) => {
        if (!entry || !entry.hasProgressJson || !entry.path) return
        try {
          const data = await apiJson('/api/progress/project?path=' + encodeURIComponent(entry.path))
          if (!mountedRef.current) return
          setPreviewByPath((prev) => ({ ...prev, [entry.path]: data }))
        } catch (err) {
          if (!mountedRef.current) return
          setPreviewByPath((prev) => ({ ...prev, [entry.path]: { loadError: err instanceof Error ? err.message : String(err) } }))
        }
      }

      const toggleExpandProject = (entry) => {
        const key = entry.path
        const nextOpen = !expandedProjects[key]
        setExpandedProjects((p) => ({ ...p, [key]: nextOpen }))
        if (nextOpen && entry.hasProgressJson && !entry.configured && !previewByPath[key]) {
          loadUnregisteredPreview(entry)
        }
      }

      const openProjectInCurrentView = (projectName) => {
        resetDrafts()
        setItemKindFilter('all')
        setItemStatusFilter('layered')
        setItemQuery('')
        setSelectedProjectName(projectName)
        setTab('current')
      }

      const addProject = (entry) => mutate(async () => {
        const res = await apiJson('/api/progress/projects', {
          method: 'POST',
          body: JSON.stringify({ action: 'add', path: entry.path, name: entry.name, autoBootstrap: true }),
        })
        if (res.bootstrap && !res.bootstrap.skippedExisting) {
          const gc = Number(res.bootstrap?.stats?.goalsCreated || 0)
          const ic = Number(res.bootstrap?.stats?.itemsCreated || 0)
          notify('已初始化并收集 ' + gc + ' 目标 / ' + ic + ' 任务')
        } else {
          notify('已纳管「' + (res.entry?.name || entry.name) + '」')
        }
      })

      const submitAddDir = () => {
        const p = addDirDraft.path.trim()
        if (!p) { notify('请输入项目目录绝对路径'); return }
        mutate(async () => {
          const res = await apiJson('/api/progress/projects', {
            method: 'POST',
            body: JSON.stringify({ action: 'add', path: p, name: addDirDraft.name.trim() || undefined, autoBootstrap: true }),
          })
          setAddDirDraft({ path: '', name: '' })
          setShowAddDirForm(false)
          if (res.bootstrap && !res.bootstrap.skippedExisting) {
            const gc = Number(res.bootstrap?.stats?.goalsCreated || 0)
            const ic = Number(res.bootstrap?.stats?.itemsCreated || 0)
            notify('已纳管并收集 ' + gc + ' 目标 / ' + ic + ' 任务')
          } else {
            notify('已纳管「' + (res.entry?.name || p) + '」')
          }
        })
      }

      const removeProject = (entry) => mutate(async () => {
        await apiJson('/api/progress/projects', {
          method: 'POST',
          body: JSON.stringify({ action: 'remove', path: entry.path }),
        })
        if (selectedProjectName && selectedProjectName.toLowerCase() === String(entry.name || '').toLowerCase()) {
          setSelectedProjectName('')
        }
      }, '已从列表移除（本地 progress.json 仍保留）')

      const runBootstrap = (payload = {}) => mutate(async () => {
        const data = await apiJson('/api/progress/bootstrap', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        const results = Array.isArray(data.results) ? data.results : []
        let gc = 0
        let ic = 0
        for (const r of results) {
          gc += Number(r?.stats?.goalsCreated || 0)
          ic += Number(r?.stats?.itemsCreated || 0)
        }
        notify(gc + ic > 0 ? ('已收集：新增 ' + gc + ' 目标 / ' + ic + ' 任务') : '未发现新的可收集进度')
      })

      const deleteGoalWithUndo = (projectName, goal) => {
        const prevStatus = goal.status || 'active'
        mutate(() => apiJson('/api/progress/goal/' + encodeURIComponent(goal.id), {
          method: 'PATCH',
          body: JSON.stringify({ project: projectName, status: 'deleted' }),
        }), '已删除目标「' + goal.title.slice(0, 20) + '」', {
          undoLabel: '撤销',
          onUndo: () => mutate(() => apiJson('/api/progress/goal/' + encodeURIComponent(goal.id), {
            method: 'PATCH',
            body: JSON.stringify({ project: projectName, status: prevStatus }),
          }), '已恢复目标'),
        })
      }

      const deleteItemWithUndo = (projectName, item) => {
        const prevStatus = item.status || 'open'
        mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(item.id), {
          method: 'PATCH',
          body: JSON.stringify({ project: projectName, status: 'deleted' }),
        }), '已删除「' + item.title.slice(0, 20) + '」', {
          undoLabel: '撤销',
          onUndo: () => mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(item.id), {
            method: 'PATCH',
            body: JSON.stringify({ project: projectName, status: prevStatus }),
          }), '已恢复条目'),
        })
      }

      const jumpToItems = (kindFilter, statusFilter = 'layered') => {
        setItemKindFilter(kindFilter)
        setItemStatusFilter(statusFilter)
        const el = itemsSectionRef.current
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      }

      const findOverviewProject = (entry) => {
        const list = overviewData?.projects || []
        const byName = list.find((p) => p.name === entry.name)
        if (byName) return byName
        const targetPath = String(entry.path || '').toLowerCase()
        return list.find((p) => String(p.path || '').toLowerCase() === targetPath) || null
      }

      const renderBar = (pct, small = false) => {
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0))
        return h('div', { className: small ? 'dp-bar-track dp-bar-track-sm' : 'dp-bar-track' },
          h('div', { className: 'dp-bar-fill', 'data-done': clamped >= 100 ? '1' : '0', style: { width: clamped + '%' } }),
        )
      }

      const renderRatioText = (entry) => {
        if (entry.totalCount !== undefined) return entry.doneCount + '/' + entry.totalCount
        return (entry.goalsDone ?? 0) + '/' + (entry.goalsTotal ?? 0)
      }

      const splitItemsByStatus = (list) => {
        const openItems = []
        const doneItems = []
        const droppedItems = []
        for (const it of sortItemsForDisplay(list)) {
          if (it.status === 'done') doneItems.push(it)
          else if (it.status === 'dropped') droppedItems.push(it)
          else openItems.push(it)
        }
        return { openItems, doneItems, droppedItems }
      }

      const renderCompactSubItem = (projectName, it, canWrite) => {
        const isDone = it.status === 'done'
        const estLabel = fmtHours(it.estimateH)
        const srcLabel = sourceBadgeLabel(it)
        return h('div', { key: it.id, className: 'dp-sub-item', 'data-done': isDone ? '1' : '0' },
          h('div', { className: 'dp-sub-left' },
            h('input', {
              type: 'checkbox',
              className: 'dp-check',
              'aria-label': '切换任务完成状态：' + it.title,
              checked: isDone,
              disabled: busy || !canWrite,
              onClick: stop,
              onChange: () => mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(it.id), {
                method: 'PATCH',
                body: JSON.stringify({ project: projectName, status: isDone ? 'open' : 'done' }),
              }), isDone ? '已重开任务' : '已完成任务'),
            }),
            h('div', { className: 'dp-sub-text' },
              h('span', { style: { textDecoration: isDone ? 'line-through' : 'none' } }, it.title),
              it.priority === 'high' ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'high' }, '高优') : null,
              it.status === 'doing' ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'upgrade' }, '进行中') : null,
              srcLabel ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'muted' }, srcLabel) : null,
            ),
          ),
          h('div', { className: 'dp-sub-right', onClick: stop },
            estLabel ? h('span', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', fontVariantNumeric: 'tabular-nums' } }, estLabel) : null,
            canWrite && it.kind === 'idea' && it.status !== 'done' && it.status !== 'dropped'
              ? h('button', {
                type: 'button',
                className: 'dp-btn dp-btn-accent dp-btn-sm',
                title: '采纳为正式开发任务并计入完成率',
                disabled: busy,
                onClick: (e) => {
                  stop(e)
                  mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(it.id), {
                    method: 'PATCH',
                    body: JSON.stringify({ project: projectName, kind: 'upgrade' }),
                  }), '已采纳为开发任务（计入进度）')
                },
              }, '采纳')
              : null,
            canWrite && it.kind === 'upgrade' && it.status !== 'done' && it.status !== 'dropped'
              ? h('button', {
                type: 'button',
                className: 'dp-btn dp-btn-ghost',
                title: '暂缓执行，退回候选想法池（不计入完成率）',
                disabled: busy,
                onClick: (e) => {
                  stop(e)
                  mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(it.id), {
                    method: 'PATCH',
                    body: JSON.stringify({ project: projectName, kind: 'idea', status: 'open' }),
                  }), '已移入候选想法池')
                },
              }, '转想法')
              : null,
            h('button', {
              type: 'button',
              className: 'dp-btn dp-btn-ghost',
              title: '复制给 Agent 的执行指令',
              onClick: (e) => { stop(e); copyText(defaultPromptFor(projectName, it), notify, '已复制指令') },
            }, '复制指令'),
            canWrite
              ? h('button', {
                type: 'button',
                className: 'dp-btn dp-btn-danger dp-btn-sm',
                disabled: busy,
                onClick: (e) => { stop(e); deleteItemWithUndo(projectName, it) },
              }, '删')
              : null,
          ),
        )
      }

      const renderExpandedProjectBody = (entry) => {
        const full = findOverviewProject(entry) || previewByPath[entry.path] || null
        if (!entry.hasProgressJson || !full) {
          return h('div', { className: 'dp-expand-panel' },
            h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
              entry.hasProgressJson
                ? '正在加载 progress.json 预览…'
                : '尚未初始化 .dsh-progress/progress.json。初始化时会只读收集目录内 RQ-*.md 与 TODO.md。'),
            h('div', { className: 'dp-actions' },
              h('button', {
                type: 'button',
                className: 'dp-btn dp-btn-accent dp-btn-sm',
                disabled: busy,
                onClick: (e) => { stop(e); addProject(entry) },
              }, entry.hasProgressJson ? '纳管到列表' : '初始化并收集'),
              h('span', { className: 'dp-path' }, entry.path),
            ),
          )
        }
        if (full.loadError) {
          return h('div', { className: 'dp-expand-panel' },
            h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary,#dc2626)' } }, '读取 progress.json 失败：' + full.loadError),
            h('div', { className: 'dp-path' }, entry.path),
          )
        }
        const canWrite = Boolean(entry.configured)
        const goals = full.goals || []
        const items = sortItemsForDisplay(full.items || [])
        const m = full.metrics || {}
        const draft = inlineAdd[entry.name] || null
        const submitInline = () => {
          if (!draft || !draft.title.trim()) { notify('请填写标题'); return }
          if (draft.type === 'goal') {
            mutate(async () => {
              await apiJson('/api/progress/goal', {
                method: 'POST',
                body: JSON.stringify({ project: entry.name, title: draft.title.trim(), category: 'goal' }),
              })
              setInlineAdd((p) => ({ ...p, [entry.name]: null }))
            }, '已新增目标')
          } else {
            mutate(async () => {
              await apiJson('/api/progress/item', {
                method: 'POST',
                body: JSON.stringify({ project: entry.name, title: draft.title.trim(), kind: draft.kind || 'upgrade', priority: 'medium', estimateH: 0 }),
              })
              setInlineAdd((p) => ({ ...p, [entry.name]: null }))
            }, '已新增条目')
          }
        }
        return h('div', { className: 'dp-expand-panel' },
          h('div', { className: 'dp-hero-meta', style: { justifyContent: 'space-between' } },
            h('div', { className: 'dp-actions', style: { gap: '8px' } },
              h('strong', { style: { color: 'var(--dsw-alias-label-primary)' } }, full.phase || '未设阶段'),
              full.phaseEta ? h('span', null, 'ETA ' + full.phaseEta) : null,
              h('span', null, '目标 ' + (m.goalsDone ?? 0) + '/' + (m.goalsTotal ?? 0)),
              h('span', null, '任务 ' + (m.done ?? 0) + '/' + (m.total ?? 0)),
              (m.ideaOpen ?? 0) > 0 ? h('span', { className: 'dp-pill', 'data-t': 'idea' }, '想法 ' + m.ideaOpen) : null,
              m.hasEstimate && m.remainingHours > 0 ? h('span', null, '剩余 ' + fmtHours(m.remainingHours)) : null,
            ),
            h('div', { className: 'dp-actions', onClick: stop },
              canWrite
                ? h(React.Fragment, null,
                  h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', onClick: () => openProjectInCurrentView(entry.name) }, '打开'),
                  h('button', {
                    type: 'button',
                    className: 'dp-btn dp-btn-sm',
                    onClick: () => setInlineAdd((p) => ({ ...p, [entry.name]: draft && draft.type === 'goal' ? null : { type: 'goal', title: '' } })),
                  }, '+ 目标'),
                  h('button', {
                    type: 'button',
                    className: 'dp-btn dp-btn-sm',
                    onClick: () => setInlineAdd((p) => ({ ...p, [entry.name]: draft && draft.type === 'item' ? null : { type: 'item', title: '', kind: 'upgrade' } })),
                  }, '+ 任务'),
                  h('button', {
                    type: 'button',
                    className: 'dp-btn dp-btn-ghost',
                    disabled: busy,
                    onClick: () => runBootstrap({ project: entry.name }),
                  }, '补收集'),
                )
                : h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: () => addProject(entry) }, '纳管以编辑'),
            ),
          ),
          canWrite && draft
            ? h('div', { className: 'dp-form-row', onClick: stop },
              draft.type === 'item'
                ? h('select', {
                  className: 'dp-select',
                  'aria-label': '条目类型',
                  value: draft.kind || 'upgrade',
                  onChange: (e) => setInlineAdd((p) => ({ ...p, [entry.name]: { ...draft, kind: e.target.value } })),
                }, [['upgrade', '开发任务'], ['bug', 'Bug'], ['idea', '候选想法']].map(([k, v]) => h('option', { key: k, value: k }, v)))
                : null,
              h('input', {
                className: 'dp-input dp-input-grow',
                placeholder: draft.type === 'goal' ? '输入新目标标题，回车保存…' : '输入新任务 / Bug 标题，回车保存…',
                value: draft.title,
                onChange: (e) => setInlineAdd((p) => ({ ...p, [entry.name]: { ...draft, title: e.target.value } })),
                onKeyDown: (e) => {
                  if (isComposingEvent(e)) return
                  if (e.key === 'Enter') submitInline()
                  else if (e.key === 'Escape') setInlineAdd((p) => ({ ...p, [entry.name]: null }))
                },
              }),
              h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: submitInline }, '保存'),
              h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', onClick: () => setInlineAdd((p) => ({ ...p, [entry.name]: null })) }, '取消'),
            )
            : null,
          goals.length > 0
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              h('div', { className: 'dp-sub-group-title' }, '阶段目标'),
              goals.map((g) => {
                const isDone = g.status === 'done'
                return h('div', { key: g.id, className: 'dp-sub-item', 'data-done': isDone ? '1' : '0' },
                  h('div', { className: 'dp-sub-left' },
                    h('input', {
                      type: 'checkbox',
                      className: 'dp-check',
                      'aria-label': '切换目标完成状态：' + g.title,
                      checked: isDone,
                      disabled: busy || !canWrite,
                      onClick: stop,
                      onChange: () => mutate(() => apiJson('/api/progress/goal/' + encodeURIComponent(g.id), {
                        method: 'PATCH',
                        body: JSON.stringify({ project: entry.name, status: isDone ? 'active' : 'done' }),
                      }), isDone ? '已恢复目标' : '目标已完成'),
                    }),
                    h('div', { className: 'dp-sub-text' },
                      h('span', { style: { textDecoration: isDone ? 'line-through' : 'none' } }, g.title),
                      g.eta ? h('span', { className: 'dp-inline-tag', style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)' } }, g.eta) : null,
                    ),
                  ),
                  h('div', { className: 'dp-sub-right', onClick: stop },
                    h('button', {
                      type: 'button',
                      className: 'dp-btn dp-btn-ghost',
                      title: '复制给 Agent 的执行指令',
                      onClick: (e) => { stop(e); copyText(defaultGoalPromptFor(entry.name, g), notify, '已复制指令') },
                    }, '复制指令'),
                    canWrite
                      ? h('button', {
                        type: 'button',
                        className: 'dp-btn dp-btn-danger dp-btn-sm',
                        disabled: busy,
                        onClick: (e) => { stop(e); deleteGoalWithUndo(entry.name, g) },
                      }, '删')
                      : null,
                  ),
                )
              }),
            )
            : null,
          items.length > 0
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              h('div', { className: 'dp-sub-group-title' }, '任务清单'),
              KIND_SECTION_META.map((meta) => {
                const byKind = items.filter((it) => it.kind === meta.kind)
                if (byKind.length === 0) return null
                const { openItems, doneItems, droppedItems } = splitItemsByStatus(byKind)
                const doneKey = 'cat-done:' + entry.name + ':' + meta.kind
                const dropKey = 'cat-drop:' + entry.name + ':' + meta.kind
                const showDone = Boolean(expandedSubGroups[doneKey])
                const showDrop = Boolean(expandedSubGroups[dropKey])
                return h('div', { key: meta.kind, className: 'dp-sub-kind-box' },
                  h('div', { className: 'dp-actions', style: { justifyContent: 'space-between' } },
                    h('div', { className: 'dp-actions', style: { gap: '6px' } },
                      h('span', { className: 'dp-pill', 'data-t': meta.kind }, KIND_LABELS[meta.kind] || meta.kind),
                      h('span', { className: 'dp-kind-stats' }, meta.openLabel + ' ' + openItems.length + ' · 已完成 ' + doneItems.length),
                    ),
                  ),
                  openItems.length > 0
                    ? openItems.map((it) => renderCompactSubItem(entry.name, it, canWrite))
                    : h('div', { style: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)', padding: '2px 4px' } }, meta.emptyOpenText),
                  doneItems.length > 0
                    ? h(React.Fragment, null,
                      h('button', {
                        type: 'button',
                        className: 'dp-sub-status-toggle',
                        onClick: (e) => { stop(e); setExpandedSubGroups((p) => ({ ...p, [doneKey]: !p[doneKey] })) },
                      }, (showDone ? '▾ ' : '▸ ') + '已完成 (' + doneItems.length + ')'),
                      showDone ? doneItems.map((it) => renderCompactSubItem(entry.name, it, canWrite)) : null,
                    )
                    : null,
                  droppedItems.length > 0
                    ? h(React.Fragment, null,
                      h('button', {
                        type: 'button',
                        className: 'dp-sub-status-toggle',
                        onClick: (e) => { stop(e); setExpandedSubGroups((p) => ({ ...p, [dropKey]: !p[dropKey] })) },
                      }, (showDrop ? '▾ ' : '▸ ') + '已放弃 (' + droppedItems.length + ')'),
                      showDrop ? droppedItems.map((it) => renderCompactSubItem(entry.name, it, canWrite)) : null,
                    )
                    : null,
                )
              }),
            )
            : null,
          goals.length === 0 && items.length === 0
            ? h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, canWrite ? '暂无目标或任务，点右上角「+ 目标 / + 任务」添加，或让 Agent 写入。' : '暂无目标或任务。')
            : null,
        )
      }

      const overviewProjects = overviewData?.projects || []
      const pinnedProj = selectedProjectName
        ? (overviewProjects.find((p) => p.name.toLowerCase() === selectedProjectName.toLowerCase()) || null)
        : null
      const activeProj = pinnedProj || currentData?.project || null
      const isPinned = Boolean(pinnedProj)
      const isWorkspaceMode = !activeProj && currentData?.mode === 'workspace' && Array.isArray(currentData?.children) && currentData.children.length > 0
      const configuredCount = Number(catalogData?.configuredCount || 0)
      const totalCatalog = Number(catalogData?.total || 0)
      const configError = catalogData?.configError || overviewData?.configError || ''

      const renderCurrentTab = () => {
        if (loading && !currentData && !overviewData) {
          return h('div', { className: 'dp-empty' }, '正在读取当前项目进度…')
        }
        if (error && !currentData && !overviewData) {
          return h('div', { className: 'dp-empty' }, '读取失败：' + error)
        }
        if (isWorkspaceMode) {
          const wt = currentData.workspaceTotals || {}
          const children = currentData.children || []
          const doneTotal = (wt.goalsDone ?? 0) + (wt.done ?? 0)
          const allTotal = (wt.goalsTotal ?? 0) + (wt.open ?? 0) + (wt.doing ?? 0) + (wt.done ?? 0)
          return h('div', { className: 'dp-scroll' },
            h('div', { className: 'dp-hero' },
              h('div', { className: 'dp-hero-top' },
                h('div', { className: 'dp-actions', style: { gap: '12px', alignItems: 'baseline' } },
                  h('span', { className: 'dp-hero-pct' }, (wt.percent ?? 0) + '%'),
                  h('span', { style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, currentData.workspaceName || ''),
                ),
                h('div', { className: 'dp-hero-meta' },
                  h('span', null, '已建档 ' + (wt.initializedCount ?? 0) + '/' + (wt.childCount ?? children.length)),
                  h('span', { className: 'dp-dot-sep' }),
                  h('span', null, '完成 ' + doneTotal + '/' + allTotal),
                  (wt.bugOpen ?? 0) > 0 ? h('span', { className: 'dp-pill', 'data-t': 'bug' }, 'Bug ' + wt.bugOpen) : null,
                  (wt.ideaOpen ?? 0) > 0 ? h('span', { className: 'dp-pill', 'data-t': 'idea' }, '想法 ' + wt.ideaOpen) : null,
                  wt.hasEstimate && wt.remainingHours > 0 ? h('span', null, '剩余 ' + fmtHours(wt.remainingHours)) : null,
                ),
              ),
              renderBar(wt.percent, false),
            ),
            h('section', { className: 'dp-section' },
              h('div', { className: 'dp-sec-head' },
                h('h2', { className: 'dp-sec-title' }, '子项目', h('span', { className: 'dp-badge-num' }, String(children.length))),
                h('button', {
                  type: 'button',
                  className: 'dp-btn dp-btn-ghost',
                  disabled: busy,
                  onClick: () => runBootstrap({ path: currentData.cwd, name: currentData.workspaceName }),
                }, '也为根目录建档'),
              ),
              children.map((c) => {
                const isOpen = Boolean(expandedProjects[c.path])
                return h('div', { key: c.path, className: 'dp-cat-group' },
                  h('div', { className: 'dp-cat-row', onClick: () => toggleExpandProject(c) },
                    h('div', { className: 'dp-row-left' },
                      h('span', { className: 'dp-caret', 'data-open': isOpen ? '1' : '0' }, '▸'),
                      h('div', { className: 'dp-row-body' },
                        h('div', { className: 'dp-row-top' },
                          h('span', { className: 'dp-row-title' }, c.name),
                          c.phase ? h('span', { className: 'dp-pill', 'data-t': 'muted' }, c.phase) : null,
                          !c.hasProgressJson ? h('span', { className: 'dp-pill', 'data-t': 'muted' }, '未初始化') : null,
                          c.loadError ? h('span', { className: 'dp-pill', 'data-t': 'bug', title: c.loadError }, '读取异常') : null,
                        ),
                      ),
                    ),
                    h('div', { className: 'dp-metric-col' },
                      c.hasProgressJson
                        ? h(React.Fragment, null,
                          h('div', { className: 'dp-bug-slot' },
                            c.bugOpen > 0 ? h('span', { className: 'dp-pill', 'data-t': 'bug' }, 'Bug ' + c.bugOpen) : null),
                          renderBar(c.percent, true),
                          h('span', { className: 'dp-metric-ratio' }, renderRatioText(c)),
                          h('span', { className: 'dp-metric-pct' }, (c.percent ?? 0) + '%'),
                        )
                        : null,
                      c.configured
                        ? h('button', {
                          type: 'button',
                          className: 'dp-btn dp-btn-ghost',
                          onClick: (e) => { stop(e); openProjectInCurrentView(c.name) },
                        }, '打开')
                        : h('button', {
                          type: 'button',
                          className: 'dp-btn dp-btn-accent dp-btn-sm',
                          disabled: busy,
                          onClick: (e) => { stop(e); addProject(c) },
                        }, c.hasProgressJson ? '纳管' : '初始化'),
                    ),
                  ),
                  isOpen ? renderExpandedProjectBody(c) : null,
                )
              }),
            ),
          )
        }
        if (!activeProj) {
          const preview = currentData?.preview
          if (preview) {
            return h('div', { className: 'dp-scroll' },
              h('div', { className: 'dp-onboard' },
                h('div', { style: { fontSize: '15px', fontWeight: 650 } }, '「' + preview.name + '」尚未建立进度档案'),
                h('div', { className: 'dp-path' }, preview.path),
                h('div', { style: { fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } },
                  preview.goalCount || preview.itemCount || preview.phase
                    ? (`探测到阶段「${preview.phase || '未识别'}」、${preview.goalCount} 条目标、${preview.itemCount} 条待办（来源：${(preview.sources || []).join('、')}）`)
                    : '暂无可收集的 RQ/TODO 文档，将创建空白进度档案供自由编辑。',
                ),
                h('div', { className: 'dp-actions' },
                  h('button', {
                    type: 'button',
                    className: 'dp-btn dp-btn-accent',
                    disabled: busy,
                    onClick: () => runBootstrap({ path: preview.path, name: preview.name }),
                  }, '初始化并收集进度'),
                  h('button', { type: 'button', className: 'dp-btn', onClick: () => setTab('catalog') }, '查看全部项目'),
                ),
              ),
            )
          }
          return h('div', { className: 'dp-scroll' },
            h('div', { className: 'dp-onboard' },
              h('div', { style: { fontSize: '14px', fontWeight: 650 } }, '未能识别当前会话目录'),
              h('div', { style: { fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary)' } }, '切换到「全部项目」即可浏览或添加任意本地项目目录。'),
              h('button', { type: 'button', className: 'dp-btn dp-btn-accent', onClick: () => setTab('catalog') }, '打开全部项目'),
            ),
          )
        }

        const m = activeProj.metrics || {}
        const goals = activeProj.goals || []
        const rawItems = activeProj.items || []
        const doneCount = m.doneCount !== undefined ? m.doneCount : ((m.goalsDone ?? 0) + (m.done ?? 0))
        const totalCount = m.totalCount !== undefined ? m.totalCount : ((m.goalsTotal ?? 0) + (m.total ?? 0))
        const q = itemQuery.trim().toLowerCase()
        const queryMatchedItems = q
          ? rawItems.filter((it) => [it.title, it.summary, it.id, it.kind, it.sourceKey, it.eta].join(' ').toLowerCase().includes(q))
          : rawItems
        const kindCounts = {
          all: queryMatchedItems.length,
          bug: queryMatchedItems.filter((it) => it.kind === 'bug').length,
          upgrade: queryMatchedItems.filter((it) => it.kind === 'upgrade').length,
          idea: queryMatchedItems.filter((it) => it.kind === 'idea').length,
        }
        const visibleKindMetas = KIND_SECTION_META.filter((meta) => {
          if (itemKindFilter !== 'all') return meta.kind === itemKindFilter
          const itemsOfKind = queryMatchedItems.filter((it) => it.kind === meta.kind)
          if (itemsOfKind.length === 0) return false
          if (itemStatusFilter === 'active') return itemsOfKind.some((it) => it.status === 'open' || it.status === 'doing')
          if (itemStatusFilter === 'doing') return itemsOfKind.some((it) => it.status === 'doing')
          if (itemStatusFilter === 'done') return itemsOfKind.some((it) => it.status === 'done')
          if (itemStatusFilter === 'dropped') return itemsOfKind.some((it) => it.status === 'dropped')
          return true
        })

        const savePhase = () => mutate(async () => {
          await apiJson('/api/progress/project', {
            method: 'PATCH',
            body: JSON.stringify({ project: activeProj.name, phase: phaseDraft.phase, phaseEta: phaseDraft.phaseEta }),
          })
          setPhaseDraft((p) => ({ ...p, editing: false }))
        }, '已更新阶段信息')

        const submitGoal = () => {
          if (!goalDraft.title.trim()) { notify('请填写目标标题'); return }
          mutate(async () => {
            await apiJson('/api/progress/goal', {
              method: 'POST',
              body: JSON.stringify({ project: activeProj.name, title: goalDraft.title.trim(), category: goalDraft.category, eta: goalDraft.eta.trim(), note: goalDraft.note.trim() }),
            })
            setGoalDraft({ title: '', category: 'goal', eta: '', note: '' })
            setShowGoalForm(false)
          }, '已新增目标')
        }

        const saveEditGoal = () => {
          if (!editGoal || !editGoal.title.trim()) { notify('目标标题不能为空'); return }
          mutate(async () => {
            await apiJson('/api/progress/goal/' + encodeURIComponent(editGoal.id), {
              method: 'PATCH',
              body: JSON.stringify({ project: activeProj.name, title: editGoal.title.trim(), category: editGoal.category, eta: editGoal.eta || '', note: editGoal.note || '' }),
            })
            setEditGoal(null)
          }, '已保存目标修改')
        }

        const submitItem = () => {
          if (!itemDraft.title.trim()) { notify('请填写任务标题'); return }
          mutate(async () => {
            await apiJson('/api/progress/item', {
              method: 'POST',
              body: JSON.stringify({
                project: activeProj.name,
                kind: itemDraft.kind,
                priority: itemDraft.priority,
                status: itemDraft.status || 'open',
                title: itemDraft.title.trim(),
                eta: (itemDraft.eta || '').trim(),
                estimateH: Number(itemDraft.estimateH) || 0,
                summary: itemDraft.summary.trim(),
                promptText: itemDraft.promptText.trim(),
              }),
            })
            setItemDraft({ title: '', kind: 'upgrade', priority: 'medium', status: 'open', eta: '', estimateH: '', summary: '', promptText: '' })
            setShowItemForm(false)
          }, '已新增条目')
        }

        const saveEditItem = () => {
          if (!editItem || !editItem.title.trim()) { notify('任务标题不能为空'); return }
          mutate(async () => {
            await apiJson('/api/progress/item/' + encodeURIComponent(editItem.id), {
              method: 'PATCH',
              body: JSON.stringify({
                project: activeProj.name,
                title: editItem.title.trim(),
                kind: editItem.kind,
                priority: editItem.priority,
                eta: editItem.eta || '',
                estimateH: Number(editItem.estimateH) || 0,
                actualH: Number(editItem.actualH) || 0,
                summary: editItem.summary || '',
                promptText: editItem.promptText || '',
              }),
            })
            setEditItem(null)
          }, '已保存条目修改')
        }

        const isRegistered = isPinned || Boolean(currentData?.registered)

        return h('div', { className: 'dp-scroll' },
          h('div', { className: 'dp-hero' },
            h('div', { className: 'dp-hero-top' },
              h('div', { className: 'dp-actions', style: { gap: '10px', alignItems: 'baseline' } },
                h('span', { className: 'dp-hero-pct' }, (m.percent ?? 0) + '%'),
                h('strong', { style: { fontSize: '14px' } }, activeProj.name),
                isPinned
                  ? h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', style: { padding: '1px 6px' }, onClick: () => { resetDrafts(); setSelectedProjectName('') } }, '↩ 回到当前会话')
                  : null,
                activeProj.phase ? h('span', { style: { fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary)' } }, activeProj.phase) : null,
                activeProj.phaseEta ? h('span', { style: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)' } }, 'ETA ' + activeProj.phaseEta) : null,
              ),
              h('div', { className: 'dp-actions' },
                h('div', { className: 'dp-hero-meta', style: { marginRight: '4px' } },
                  h('span', null, '完成 ' + doneCount + '/' + totalCount),
                  (m.bugOpen ?? 0) > 0
                    ? h('button', {
                      type: 'button',
                      className: 'dp-pill dp-pill-btn',
                      'data-t': 'bug',
                      title: '点击筛选 Bug',
                      onClick: () => jumpToItems('bug', 'layered'),
                    }, 'Bug ' + m.bugOpen)
                    : null,
                  (m.ideaOpen ?? 0) > 0
                    ? h('button', {
                      type: 'button',
                      className: 'dp-pill dp-pill-btn',
                      'data-t': 'idea',
                      title: '待评估想法不计入完成率分母；点击查看或一键采纳',
                      onClick: () => jumpToItems('idea', 'layered'),
                    }, '想法 ' + m.ideaOpen)
                    : null,
                  m.hasEstimate && m.remainingHours > 0 ? h('span', null, '剩余 ' + fmtHours(m.remainingHours)) : null,
                ),
                !isRegistered
                  ? h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: () => addProject(activeProj) }, '加入列表')
                  : null,
                h('button', {
                  type: 'button',
                  className: 'dp-btn dp-btn-ghost',
                  disabled: busy,
                  title: '只读扫描本目录 RQ-*.md / TODO.md 幂等补录，绝不覆盖已编辑/已完成/已删除条目',
                  onClick: () => runBootstrap(isRegistered ? { project: activeProj.name } : { path: activeProj.path, name: activeProj.name }),
                }, '补收集'),
                isRegistered
                  ? h('button', {
                    type: 'button',
                    className: 'dp-btn dp-btn-ghost',
                    onClick: () => setPhaseDraft({ editing: !phaseDraft.editing, phase: activeProj.phase || '', phaseEta: activeProj.phaseEta || '' }),
                  }, phaseDraft.editing ? '取消' : '编辑阶段')
                  : null,
              ),
            ),
            phaseDraft.editing
              ? h('div', { className: 'dp-form-row' },
                h('input', {
                  className: 'dp-input dp-input-grow',
                  placeholder: '阶段名称，如 v1.0 核心闭环',
                  value: phaseDraft.phase,
                  onChange: (e) => setPhaseDraft((p) => ({ ...p, phase: e.target.value })),
                  onKeyDown: (e) => {
                    if (isComposingEvent(e)) return
                    if (e.key === 'Enter') savePhase()
                    else if (e.key === 'Escape') setPhaseDraft((p) => ({ ...p, editing: false }))
                  },
                }),
                h('input', {
                  className: 'dp-input',
                  type: 'date',
                  'aria-label': '阶段预计日期',
                  value: phaseDraft.phaseEta,
                  onChange: (e) => setPhaseDraft((p) => ({ ...p, phaseEta: e.target.value })),
                }),
                h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: savePhase }, '保存'),
              )
              : renderBar(m.percent, false),
          ),

          /* Goals */
          h('section', { className: 'dp-section' },
            h('div', { className: 'dp-sec-head' },
              h('h2', { className: 'dp-sec-title' }, '阶段目标', h('span', { className: 'dp-badge-num' }, (m.goalsDone ?? 0) + '/' + (m.goalsTotal ?? 0))),
              isRegistered ? h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', onClick: () => setShowGoalForm((v) => !v) }, showGoalForm ? '收起' : '+ 目标') : null,
            ),
            showGoalForm
              ? h('div', { className: 'dp-form' },
                h('div', { className: 'dp-form-row' },
                  h('input', {
                    className: 'dp-input dp-input-grow',
                    placeholder: '目标标题（想达成的结果/里程碑，回车保存）',
                    value: goalDraft.title,
                    onChange: (e) => setGoalDraft((p) => ({ ...p, title: e.target.value })),
                    onKeyDown: (e) => {
                      if (isComposingEvent(e)) return
                      if (e.key === 'Enter') submitGoal()
                      else if (e.key === 'Escape') setShowGoalForm(false)
                    },
                  }),
                  h('select', { className: 'dp-select', 'aria-label': '目标分类', value: goalDraft.category, onChange: (e) => setGoalDraft((p) => ({ ...p, category: e.target.value })) },
                    Object.entries(CAT_LABELS).map(([k, v]) => h('option', { key: k, value: k }, v))),
                  h('input', { className: 'dp-input', type: 'date', 'aria-label': '目标预计日期', value: goalDraft.eta, onChange: (e) => setGoalDraft((p) => ({ ...p, eta: e.target.value })) }),
                ),
                h('div', { className: 'dp-form-row' },
                  h('input', {
                    className: 'dp-input dp-input-grow',
                    placeholder: '备注（可选）',
                    value: goalDraft.note,
                    onChange: (e) => setGoalDraft((p) => ({ ...p, note: e.target.value })),
                    onKeyDown: (e) => {
                      if (isComposingEvent(e)) return
                      if (e.key === 'Enter') submitGoal()
                      else if (e.key === 'Escape') setShowGoalForm(false)
                    },
                  }),
                  h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: submitGoal }, '保存'),
                ),
              )
              : null,
            goals.length === 0
              ? h('div', { className: 'dp-empty' }, '暂无阶段目标，点击「+ 目标」添加。')
              : goals.map((g) => {
                const isDone = g.status === 'done'
                if (editGoal && editGoal.id === g.id) {
                  return h('div', { key: g.id, className: 'dp-form' },
                    h('div', { className: 'dp-form-row' },
                      h('input', {
                        className: 'dp-input dp-input-grow',
                        value: editGoal.title,
                        onChange: (e) => setEditGoal((p) => ({ ...p, title: e.target.value })),
                        onKeyDown: (e) => {
                          if (isComposingEvent(e)) return
                          if (e.key === 'Enter') saveEditGoal()
                          else if (e.key === 'Escape') setEditGoal(null)
                        },
                      }),
                      h('select', { className: 'dp-select', 'aria-label': '目标分类', value: editGoal.category, onChange: (e) => setEditGoal((p) => ({ ...p, category: e.target.value })) },
                        Object.entries(CAT_LABELS).map(([k, v]) => h('option', { key: k, value: k }, v))),
                      h('input', { className: 'dp-input', type: 'date', 'aria-label': '目标预计日期', value: editGoal.eta || '', onChange: (e) => setEditGoal((p) => ({ ...p, eta: e.target.value })) }),
                    ),
                    h('div', { className: 'dp-form-row' },
                      h('input', {
                        className: 'dp-input dp-input-grow',
                        placeholder: '备注',
                        value: editGoal.note || '',
                        onChange: (e) => setEditGoal((p) => ({ ...p, note: e.target.value })),
                        onKeyDown: (e) => {
                          if (isComposingEvent(e)) return
                          if (e.key === 'Enter') saveEditGoal()
                          else if (e.key === 'Escape') setEditGoal(null)
                        },
                      }),
                      h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: saveEditGoal }, '保存'),
                      h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', onClick: () => setEditGoal(null) }, '取消'),
                    ),
                  )
                }
                const rowKey = 'g:' + activeProj.name + ':' + g.id
                const isOpen = Boolean(expandedRows[rowKey])
                const srcLabel = sourceBadgeLabel(g)
                return h('div', { key: g.id, className: 'dp-row', 'data-done': isDone ? '1' : '0' },
                  h('div', { className: 'dp-row-main', onClick: () => setExpandedRows((p) => ({ ...p, [rowKey]: !p[rowKey] })) },
                    h('div', { className: 'dp-row-left' },
                      h('span', { className: 'dp-caret', 'data-open': isOpen ? '1' : '0' }, '▸'),
                      h('input', {
                        type: 'checkbox',
                        className: 'dp-check',
                        'aria-label': '切换目标完成状态：' + g.title,
                        checked: isDone,
                        disabled: busy || !isRegistered,
                        onClick: stop,
                        onChange: () => mutate(() => apiJson('/api/progress/goal/' + encodeURIComponent(g.id), {
                          method: 'PATCH',
                          body: JSON.stringify({ project: activeProj.name, status: isDone ? 'active' : 'done' }),
                        }), isDone ? '已恢复目标' : '目标已完成'),
                      }),
                      h('div', { className: 'dp-row-body' },
                        h('div', { className: 'dp-row-top' },
                          h('div', { className: 'dp-title-wrap' },
                            h('span', { className: 'dp-row-title' }, g.title),
                            g.eta ? h('span', { className: 'dp-inline-tag', style: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)' } }, g.eta) : null,
                            srcLabel ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'muted' }, srcLabel) : null,
                          ),
                        ),
                      ),
                    ),
                    h('div', { className: 'dp-row-right', onClick: stop },
                      h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', title: '复制给 Agent 的执行指令', onClick: () => copyText(defaultGoalPromptFor(activeProj.name, g), notify, '已复制指令') }, '复制指令'),
                      isRegistered ? h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', onClick: () => setEditGoal({ ...g }) }, '编辑') : null,
                      isRegistered ? h('button', {
                        type: 'button',
                        className: 'dp-btn dp-btn-danger dp-btn-sm',
                        disabled: busy,
                        onClick: () => deleteGoalWithUndo(activeProj.name, g),
                      }, '删除') : null,
                    ),
                  ),
                  isOpen
                    ? h('div', { className: 'dp-expand-panel' },
                      g.note ? h('div', { className: 'dp-row-desc' }, g.note) : h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, '无备注'),
                      h('div', { className: 'dp-row-meta' },
                        h('span', null, CAT_LABELS[g.category] || g.category),
                        g.eta ? h('span', null, 'ETA ' + g.eta) : null,
                        g.doneAt ? h('span', null, '完成于 ' + fmtUpdated(g.doneAt)) : null,
                      ),
                    )
                    : null,
                )
              }),
          ),

          /* Items */
          h('section', { className: 'dp-section', ref: itemsSectionRef },
            h('div', { className: 'dp-sec-head' },
              h('div', { className: 'dp-actions' },
                h('h2', { className: 'dp-sec-title' }, '任务清单', h('span', { className: 'dp-badge-num' }, String(rawItems.length))),
                h('div', { className: 'dp-tabs' },
                  [
                    ['all', '全部类型 ' + kindCounts.all],
                    ['bug', 'Bug ' + kindCounts.bug],
                    ['upgrade', '开发任务 ' + kindCounts.upgrade],
                    ['idea', '候选想法 ' + kindCounts.idea],
                  ].map(([k, lbl]) =>
                    h('button', { key: k, type: 'button', className: 'dp-tab', 'data-active': itemKindFilter === k ? '1' : '0', onClick: () => setItemKindFilter(k) }, lbl))),
              ),
              h('div', { className: 'dp-actions' },
                h('select', {
                  className: 'dp-select',
                  'aria-label': '按状态细分筛选',
                  value: itemStatusFilter,
                  onChange: (e) => setItemStatusFilter(e.target.value),
                }, [
                  ['layered', '分层（未完成+可展开已完成）'],
                  ['active', '仅未完成'],
                  ['doing', '仅进行中'],
                  ['done', '仅已完成'],
                  ['dropped', '仅已放弃'],
                ].map(([k, lbl]) => h('option', { key: k, value: k }, lbl))),
                h('input', { className: 'dp-input', style: { width: '140px' }, type: 'search', 'aria-label': '搜索任务', placeholder: '搜索…', value: itemQuery, onChange: (e) => setItemQuery(e.target.value) }),
                isRegistered ? h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', onClick: () => setShowItemForm((v) => !v) }, showItemForm ? '收起' : '+ 任务') : null,
              ),
            ),
            showItemForm
              ? h('div', { className: 'dp-form' },
                h('div', { className: 'dp-form-row' },
                  h('input', {
                    className: 'dp-input dp-input-grow',
                    placeholder: '任务 / Bug / 想法标题（回车保存）',
                    value: itemDraft.title,
                    onChange: (e) => setItemDraft((p) => ({ ...p, title: e.target.value })),
                    onKeyDown: (e) => {
                      if (isComposingEvent(e)) return
                      if (e.key === 'Enter') submitItem()
                      else if (e.key === 'Escape') setShowItemForm(false)
                    },
                  }),
                  h('select', { className: 'dp-select', 'aria-label': '条目类型', value: itemDraft.kind, onChange: (e) => setItemDraft((p) => ({ ...p, kind: e.target.value })) },
                    [['upgrade', '开发任务（计入进度）'], ['bug', 'Bug 修复（计入进度）'], ['idea', '候选想法（不计进度）']].map(([k, v]) => h('option', { key: k, value: k }, v))),
                  h('select', { className: 'dp-select', 'aria-label': '优先级', value: itemDraft.priority, onChange: (e) => setItemDraft((p) => ({ ...p, priority: e.target.value })) },
                    [['medium', '中优'], ['high', '高优'], ['low', '低优']].map(([k, v]) => h('option', { key: k, value: k }, v))),
                  h('select', { className: 'dp-select', 'aria-label': '初始状态', value: itemDraft.status, onChange: (e) => setItemDraft((p) => ({ ...p, status: e.target.value })) },
                    [['open', '待做'], ['doing', '进行中'], ['done', '已完成']].map(([k, v]) => h('option', { key: k, value: k }, v))),
                  h('input', { className: 'dp-input', type: 'date', 'aria-label': '预计完成日期', value: itemDraft.eta, onChange: (e) => setItemDraft((p) => ({ ...p, eta: e.target.value })) }),
                  h('input', { className: 'dp-input', style: { width: '92px' }, type: 'number', min: '0', step: '0.5', placeholder: '预估h(可选)', value: itemDraft.estimateH, onChange: (e) => setItemDraft((p) => ({ ...p, estimateH: e.target.value })) }),
                ),
                h('input', { className: 'dp-input', placeholder: '说明 / 复现路径（可选）', value: itemDraft.summary, onChange: (e) => setItemDraft((p) => ({ ...p, summary: e.target.value })) }),
                h('textarea', {
                  className: 'dp-textarea',
                  placeholder: '复制给 Agent 的执行指令（可选，Ctrl+Enter 保存）',
                  value: itemDraft.promptText,
                  onChange: (e) => setItemDraft((p) => ({ ...p, promptText: e.target.value })),
                  onKeyDown: (e) => {
                    if (isComposingEvent(e)) return
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submitItem()
                    else if (e.key === 'Escape') setShowItemForm(false)
                  },
                }),
                h('div', { className: 'dp-form-row', style: { justifyContent: 'flex-end' } },
                  h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: submitItem }, '保存')),
              )
              : null,
            (() => {
              const renderFullItemRow = (it) => {
                const isDone = it.status === 'done'
                if (editItem && editItem.id === it.id) {
                  return h('div', { key: it.id, className: 'dp-form' },
                    h('div', { className: 'dp-form-row' },
                      h('input', {
                        className: 'dp-input dp-input-grow',
                        value: editItem.title,
                        onChange: (e) => setEditItem((p) => ({ ...p, title: e.target.value })),
                        onKeyDown: (e) => {
                          if (isComposingEvent(e)) return
                          if (e.key === 'Enter') saveEditItem()
                          else if (e.key === 'Escape') setEditItem(null)
                        },
                      }),
                      h('select', { className: 'dp-select', 'aria-label': '条目类型', value: editItem.kind, onChange: (e) => setEditItem((p) => ({ ...p, kind: e.target.value })) },
                        [['upgrade', '开发任务（计入进度）'], ['bug', 'Bug 修复（计入进度）'], ['idea', '候选想法（不计进度）']].map(([k, v]) => h('option', { key: k, value: k }, v))),
                      h('select', { className: 'dp-select', 'aria-label': '优先级', value: editItem.priority, onChange: (e) => setEditItem((p) => ({ ...p, priority: e.target.value })) },
                        [['medium', '中优'], ['high', '高优'], ['low', '低优']].map(([k, v]) => h('option', { key: k, value: k }, v))),
                      h('input', { className: 'dp-input', type: 'date', 'aria-label': '预计完成日期', value: editItem.eta || '', onChange: (e) => setEditItem((p) => ({ ...p, eta: e.target.value })) }),
                      h('input', { className: 'dp-input', style: { width: '76px' }, type: 'number', min: '0', step: '0.5', placeholder: '预估h', value: editItem.estimateH ? String(editItem.estimateH) : '', onChange: (e) => setEditItem((p) => ({ ...p, estimateH: e.target.value })) }),
                      h('input', { className: 'dp-input', style: { width: '76px' }, type: 'number', min: '0', step: '0.5', placeholder: '已耗h', value: editItem.actualH ? String(editItem.actualH) : '', onChange: (e) => setEditItem((p) => ({ ...p, actualH: e.target.value })) }),
                    ),
                    h('input', { className: 'dp-input', placeholder: '说明', value: editItem.summary || '', onChange: (e) => setEditItem((p) => ({ ...p, summary: e.target.value })) }),
                    h('textarea', {
                      className: 'dp-textarea',
                      placeholder: '执行指令（Ctrl+Enter 保存）',
                      value: editItem.promptText || '',
                      onChange: (e) => setEditItem((p) => ({ ...p, promptText: e.target.value })),
                      onKeyDown: (e) => {
                        if (isComposingEvent(e)) return
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') saveEditItem()
                        else if (e.key === 'Escape') setEditItem(null)
                      },
                    }),
                    h('div', { className: 'dp-form-row', style: { justifyContent: 'flex-end' } },
                      h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: saveEditItem }, '保存'),
                      h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', onClick: () => setEditItem(null) }, '取消'),
                    ),
                  )
                }
                const rowKey = 'i:' + activeProj.name + ':' + it.id
                const isOpen = Boolean(expandedRows[rowKey])
                const estLabel = fmtHours(it.estimateH)
                const srcLabel = sourceBadgeLabel(it)
                return h('div', { key: it.id, className: 'dp-row', 'data-done': isDone ? '1' : '0' },
                  h('div', { className: 'dp-row-main', onClick: () => setExpandedRows((p) => ({ ...p, [rowKey]: !p[rowKey] })) },
                    h('div', { className: 'dp-row-left' },
                      h('span', { className: 'dp-caret', 'data-open': isOpen ? '1' : '0' }, '▸'),
                      h('input', {
                        type: 'checkbox',
                        className: 'dp-check',
                        'aria-label': '切换任务完成状态：' + it.title,
                        checked: isDone,
                        disabled: busy || !isRegistered,
                        onClick: stop,
                        onChange: () => mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(it.id), {
                          method: 'PATCH',
                          body: JSON.stringify({ project: activeProj.name, status: isDone ? 'open' : 'done' }),
                        }), isDone ? '已重开条目' : '已标记完成'),
                      }),
                      h('div', { className: 'dp-row-body' },
                        h('div', { className: 'dp-row-top' },
                          h('div', { className: 'dp-title-wrap' },
                            h('span', { className: 'dp-row-title' }, it.title),
                            it.priority === 'high' ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'high' }, '高优') : null,
                            it.status === 'doing' ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'upgrade' }, '进行中') : null,
                            it.status === 'dropped' ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'muted' }, '已放弃') : null,
                            it.eta ? h('span', { className: 'dp-inline-tag', style: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)' } }, it.eta) : null,
                            srcLabel ? h('span', { className: 'dp-pill dp-inline-tag', 'data-t': 'muted' }, srcLabel) : null,
                            estLabel ? h('span', { className: 'dp-inline-tag', style: { fontSize: '11.5px', color: 'var(--dsw-alias-label-tertiary)', fontVariantNumeric: 'tabular-nums' } }, estLabel) : null,
                          ),
                        ),
                      ),
                    ),
                    h('div', { className: 'dp-row-right', onClick: stop },
                      isRegistered && it.kind === 'idea' && it.status !== 'done' && it.status !== 'dropped'
                        ? h('button', {
                          type: 'button',
                          className: 'dp-btn dp-btn-accent dp-btn-sm',
                          title: '采纳为正式开发任务，纳入完成率分母',
                          disabled: busy,
                          onClick: () => mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(it.id), {
                            method: 'PATCH',
                            body: JSON.stringify({ project: activeProj.name, kind: 'upgrade' }),
                          }), '已采纳为开发任务（计入进度）'),
                        }, '采纳')
                        : null,
                      isRegistered && it.kind === 'upgrade' && it.status !== 'done' && it.status !== 'dropped'
                        ? h('button', {
                          type: 'button',
                          className: 'dp-btn dp-btn-ghost',
                          title: '暂缓执行，移入候选想法池（不计入完成率）',
                          disabled: busy,
                          onClick: () => mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(it.id), {
                            method: 'PATCH',
                            body: JSON.stringify({ project: activeProj.name, kind: 'idea', status: 'open' }),
                          }), '已移入候选想法池'),
                        }, '转想法')
                        : null,
                      isRegistered ? h('select', {
                        className: 'dp-select',
                        'aria-label': '修改状态：' + it.title,
                        style: { padding: '2px 6px', fontSize: '11.5px' },
                        value: it.status,
                        disabled: busy,
                        onChange: (e) => mutate(() => apiJson('/api/progress/item/' + encodeURIComponent(it.id), {
                          method: 'PATCH',
                          body: JSON.stringify({ project: activeProj.name, status: e.target.value }),
                        }), '状态已更新'),
                      }, ['open', 'doing', 'done', 'dropped'].map((st) => h('option', { key: st, value: st }, STATUS_LABELS[st]))) : null,
                      h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', title: '复制给 Agent 的执行指令', onClick: () => copyText(defaultPromptFor(activeProj.name, it), notify, '已复制指令') }, '复制指令'),
                      isRegistered ? h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', onClick: () => setEditItem({ ...it }) }, '编辑') : null,
                      isRegistered ? h('button', {
                        type: 'button',
                        className: 'dp-btn dp-btn-danger dp-btn-sm',
                        disabled: busy,
                        onClick: () => deleteItemWithUndo(activeProj.name, it),
                      }, '删除') : null,
                    ),
                  ),
                  isOpen
                    ? h('div', { className: 'dp-expand-panel' },
                      it.summary ? h('div', { className: 'dp-row-desc' }, it.summary) : h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, '无详细说明'),
                      it.promptText
                        ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                          h('span', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)' } }, '自定义执行指令：'),
                          h('pre', { className: 'dp-prompt-pre' }, ensurePromptCompleteRule(it.promptText, activeProj.name, it)))
                        : null,
                      h('div', { className: 'dp-row-meta' },
                        it.eta ? h('span', null, 'ETA ' + it.eta) : null,
                        (fmtHours(it.estimateH) || fmtHours(it.actualH)) ? h('span', null, '工时 ' + (fmtHours(it.actualH) || '0h') + (fmtHours(it.estimateH) ? (' / ' + fmtHours(it.estimateH)) : '')) : null,
                        it.updatedAt ? h('span', null, '更新 ' + fmtUpdated(it.updatedAt)) : null,
                        it.doneAt ? h('span', null, '完成于 ' + fmtUpdated(it.doneAt)) : null,
                        it.sourceKey ? h('span', { className: 'dp-path' }, it.sourceKey) : null,
                      ),
                    )
                    : null,
                )
              }

              if (visibleKindMetas.length === 0) {
                return h('div', { className: 'dp-empty' }, '当前筛选下没有条目。')
              }

              return visibleKindMetas.map((meta) => {
                const kindItems = queryMatchedItems.filter((it) => it.kind === meta.kind)
                const { openItems, doneItems, droppedItems } = splitItemsByStatus(kindItems)
                const activeList = itemStatusFilter === 'doing'
                  ? openItems.filter((it) => it.status === 'doing')
                  : openItems
                const doingCount = openItems.filter((it) => it.status === 'doing').length
                const kindKey = activeProj.name + ':' + meta.kind
                const isKindCollapsed = Boolean(collapsedKinds[kindKey])
                const doneGroupKey = 'done:' + kindKey
                const dropGroupKey = 'drop:' + kindKey
                const isDoneExpanded = itemStatusFilter === 'done'
                  ? !collapsedKinds[doneGroupKey]
                  : Boolean(expandedSubGroups[doneGroupKey])
                const isDropExpanded = itemStatusFilter === 'dropped'
                  ? !collapsedKinds[dropGroupKey]
                  : Boolean(expandedSubGroups[dropGroupKey])
                const showOpenBlock = itemStatusFilter === 'layered' || itemStatusFilter === 'active' || itemStatusFilter === 'doing'
                const showDoneBlock = doneItems.length > 0 && (itemStatusFilter === 'layered' || itemStatusFilter === 'done')
                const showDropBlock = droppedItems.length > 0 && (itemStatusFilter === 'layered' || itemStatusFilter === 'dropped')

                return h('div', { key: meta.kind, className: 'dp-kind-group' },
                  h('div', {
                    className: 'dp-kind-head',
                    onClick: () => setCollapsedKinds((p) => ({ ...p, [kindKey]: !p[kindKey] })),
                  },
                  h('div', { className: 'dp-kind-head-left' },
                    h('span', { className: 'dp-caret', 'data-open': isKindCollapsed ? '0' : '1' }, '▸'),
                    h('span', { className: 'dp-pill', 'data-t': meta.kind }, KIND_LABELS[meta.kind] || meta.kind),
                    h('span', { className: 'dp-kind-title' }, meta.title),
                    meta.hint ? h('span', { className: 'dp-pill', 'data-t': 'muted' }, meta.hint) : null,
                    h('span', { className: 'dp-kind-stats' },
                      meta.openLabel + ' ' + openItems.length +
                      ' · 已完成 ' + doneItems.length +
                      (droppedItems.length > 0 ? (' · 已放弃 ' + droppedItems.length) : '')),
                  ),
                  h('div', { className: 'dp-actions', onClick: stop },
                    isRegistered
                      ? h('button', {
                        type: 'button',
                        className: 'dp-btn dp-btn-ghost',
                        onClick: () => {
                          setItemDraft((p) => ({ ...p, kind: meta.kind }))
                          setShowItemForm(true)
                        },
                      }, '+ ' + (KIND_LABELS[meta.kind] || meta.kind))
                      : null,
                  ),
                  ),
                  isKindCollapsed
                    ? null
                    : h('div', { className: 'dp-kind-body' },
                      showOpenBlock
                        ? h('div', { className: 'dp-status-sub' },
                          h('div', { className: 'dp-status-head' },
                            h('div', { className: 'dp-status-head-left' },
                              h('span', { style: { fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, itemStatusFilter === 'doing' ? '进行中' : meta.openLabel),
                              h('span', { className: 'dp-badge-num' }, String(activeList.length)),
                              itemStatusFilter !== 'doing' && doingCount > 0 ? h('span', null, '含 ' + doingCount + ' 进行中') : null,
                            ),
                          ),
                          activeList.length === 0
                            ? h('div', { className: 'dp-status-empty' }, itemStatusFilter === 'doing' ? '暂无进行中条目' : meta.emptyOpenText)
                            : activeList.map(renderFullItemRow),
                        )
                        : null,
                      showDoneBlock
                        ? h('div', { className: 'dp-status-sub' },
                          h('div', {
                            className: 'dp-status-head dp-status-head-toggle',
                            onClick: () => {
                              if (itemStatusFilter === 'done') setCollapsedKinds((p) => ({ ...p, [doneGroupKey]: !p[doneGroupKey] }))
                              else setExpandedSubGroups((p) => ({ ...p, [doneGroupKey]: !p[doneGroupKey] }))
                            },
                          },
                          h('div', { className: 'dp-status-head-left' },
                            h('span', { className: 'dp-caret', 'data-open': isDoneExpanded ? '1' : '0' }, '▸'),
                            h('span', null, '已完成'),
                            h('span', { className: 'dp-badge-num' }, String(doneItems.length)),
                          ),
                          h('span', null, isDoneExpanded ? '点击收起' : '点击展开'),
                          ),
                          isDoneExpanded ? doneItems.map(renderFullItemRow) : null,
                        )
                        : null,
                      showDropBlock
                        ? h('div', { className: 'dp-status-sub' },
                          h('div', {
                            className: 'dp-status-head dp-status-head-toggle',
                            onClick: () => {
                              if (itemStatusFilter === 'dropped') setCollapsedKinds((p) => ({ ...p, [dropGroupKey]: !p[dropGroupKey] }))
                              else setExpandedSubGroups((p) => ({ ...p, [dropGroupKey]: !p[dropGroupKey] }))
                            },
                          },
                          h('div', { className: 'dp-status-head-left' },
                            h('span', { className: 'dp-caret', 'data-open': isDropExpanded ? '1' : '0' }, '▸'),
                            h('span', null, '已放弃'),
                            h('span', { className: 'dp-badge-num' }, String(droppedItems.length)),
                          ),
                          h('span', null, isDropExpanded ? '点击收起' : '点击展开'),
                          ),
                          isDropExpanded ? droppedItems.map(renderFullItemRow) : null,
                        )
                        : null,
                    ),
                )
              })
            })(),
          ),
        )
      }

      const renderCatalogTab = () => {
        const entries = catalogData?.entries || []
        const totals = overviewData?.totals || {}
        const doneCount = totals.doneCount !== undefined ? totals.doneCount : ((totals.goalsDone ?? 0) + (totals.done ?? 0))
        const totalCount = totals.totalCount !== undefined ? totals.totalCount : ((totals.goalsActive ?? 0) + (totals.goalsDone ?? 0) + (totals.open ?? 0) + (totals.doing ?? 0) + (totals.done ?? 0))

        const q = catalogQuery.trim().toLowerCase()
        const filtered = entries.filter((e) => {
          if (catalogFilter === 'configured' && !e.configured) return false
          if (catalogFilter === 'discovered' && e.configured) return false
          if (q) {
            const hay = [e.name, e.path, e.phase].join(' ').toLowerCase()
            if (!hay.includes(q)) return false
          }
          return true
        })

        return h('div', { className: 'dp-scroll' },
          h('div', { className: 'dp-hero' },
            h('div', { className: 'dp-hero-top' },
              h('div', { className: 'dp-actions', style: { gap: '12px', alignItems: 'baseline' } },
                h('span', { className: 'dp-hero-pct' }, (totals.percent ?? 0) + '%'),
                h('span', { style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, '已纳管 ' + configuredCount + ' 个项目'),
              ),
              h('div', { className: 'dp-hero-meta' },
                h('span', null, '完成 ' + doneCount + '/' + totalCount),
                (totals.bugOpen ?? 0) > 0 ? h('span', { className: 'dp-pill', 'data-t': 'bug' }, 'Bug ' + totals.bugOpen) : null,
                (totals.ideaOpen ?? 0) > 0 ? h('span', { className: 'dp-pill', 'data-t': 'idea', title: '待评估想法不计入完成率分母，确认实施后改为「升级」或「Bug」即可纳入' }, '想法 ' + totals.ideaOpen) : null,
                totals.hasEstimate && totals.remainingHours > 0 ? h('span', null, '剩余 ' + fmtHours(totals.remainingHours)) : null,
              ),
            ),
            renderBar(totals.percent, false),
          ),
          h('section', { className: 'dp-section' },
            h('div', { className: 'dp-sec-head' },
              h('div', { className: 'dp-actions' },
                h('div', { className: 'dp-tabs' },
                  [['all', '全部 ' + entries.length], ['configured', '已纳管 ' + configuredCount], ['discovered', '未纳管 ' + (entries.length - configuredCount)]].map(([k, lbl]) =>
                    h('button', { key: k, type: 'button', className: 'dp-tab', 'data-active': catalogFilter === k ? '1' : '0', onClick: () => setCatalogFilter(k) }, lbl))),
              ),
              h('div', { className: 'dp-actions' },
                h('input', { className: 'dp-input', style: { width: '160px' }, type: 'search', 'aria-label': '搜索项目或路径', placeholder: '搜索项目或路径…', value: catalogQuery, onChange: (e) => setCatalogQuery(e.target.value) }),
                h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', onClick: () => setShowAddDirForm((v) => !v) }, showAddDirForm ? '收起' : '+ 添加目录'),
                h('button', {
                  type: 'button',
                  className: 'dp-btn dp-btn-ghost',
                  disabled: busy,
                  onClick: () => runBootstrap({}),
                }, '全部补收集'),
              ),
            ),
            showAddDirForm
              ? h('div', { className: 'dp-form' },
                h('div', { className: 'dp-form-row' },
                  h('input', {
                    className: 'dp-input dp-input-grow',
                    placeholder: '输入本地项目目录绝对路径，例如 D:\\code\\my-app',
                    value: addDirDraft.path,
                    onChange: (e) => setAddDirDraft((p) => ({ ...p, path: e.target.value })),
                    onKeyDown: (e) => {
                      if (isComposingEvent(e)) return
                      if (e.key === 'Enter') submitAddDir()
                      else if (e.key === 'Escape') setShowAddDirForm(false)
                    },
                  }),
                  h('input', {
                    className: 'dp-input',
                    style: { width: '150px' },
                    placeholder: '显示名（可选）',
                    value: addDirDraft.name,
                    onChange: (e) => setAddDirDraft((p) => ({ ...p, name: e.target.value })),
                    onKeyDown: (e) => {
                      if (isComposingEvent(e)) return
                      if (e.key === 'Enter') submitAddDir()
                      else if (e.key === 'Escape') setShowAddDirForm(false)
                    },
                  }),
                  h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', disabled: busy, onClick: submitAddDir }, '纳管'),
                ),
              )
              : null,
            filtered.length === 0
              ? h('div', { className: 'dp-empty' }, '没有匹配的目录，可点右上角「+ 添加目录」手动录入。')
              : filtered.map((entry) => {
                const isOpen = Boolean(expandedProjects[entry.path])
                return h('div', { key: entry.path, className: 'dp-cat-group' },
                  h('div', { className: 'dp-cat-row', onClick: () => toggleExpandProject(entry) },
                    h('div', { className: 'dp-row-left' },
                      h('span', { className: 'dp-caret', 'data-open': isOpen ? '1' : '0' }, '▸'),
                      h('div', { className: 'dp-row-body' },
                        h('div', { className: 'dp-row-top' },
                          h('span', { className: 'dp-row-title' }, entry.name),
                          entry.isCurrent ? h('span', { className: 'dp-pill', 'data-t': 'upgrade' }, '当前') : null,
                          !entry.hasProgressJson ? h('span', { className: 'dp-pill', 'data-t': 'muted' }, '未初始化') : null,
                          entry.loadError ? h('span', { className: 'dp-pill', 'data-t': 'bug', title: entry.loadError }, '读取异常') : null,
                          (entry.ideaOpen ?? 0) > 0 ? h('span', { className: 'dp-pill', 'data-t': 'idea' }, '想法 ' + entry.ideaOpen) : null,
                        ),
                        h('div', { className: 'dp-path' }, entry.path),
                      ),
                    ),
                    h('div', { className: 'dp-metric-col' },
                      entry.hasProgressJson
                        ? h(React.Fragment, null,
                          h('div', { className: 'dp-bug-slot' },
                            entry.bugOpen > 0 ? h('span', { className: 'dp-pill', 'data-t': 'bug' }, 'Bug ' + entry.bugOpen) : null),
                          renderBar(entry.percent, true),
                          h('span', { className: 'dp-metric-ratio' }, renderRatioText(entry)),
                          h('span', { className: 'dp-metric-pct' }, (entry.percent ?? 0) + '%'),
                        )
                        : null,
                      entry.configured
                        ? h(React.Fragment, null,
                          h('button', {
                            type: 'button',
                            className: 'dp-btn dp-btn-ghost',
                            onClick: (e) => { stop(e); openProjectInCurrentView(entry.name) },
                          }, '打开'),
                          h('button', {
                            type: 'button',
                            className: 'dp-btn dp-btn-ghost',
                            style: { color: 'var(--dsw-alias-state-error-primary,#ef4444)' },
                            disabled: busy,
                            onClick: (e) => { stop(e); removeProject(entry) },
                          }, '移除'),
                        )
                        : h('button', {
                          type: 'button',
                          className: 'dp-btn dp-btn-accent dp-btn-sm',
                          disabled: busy,
                          onClick: (e) => { stop(e); addProject(entry) },
                        }, '纳管'),
                    ),
                  ),
                  isOpen ? renderExpandedProjectBody(entry) : null,
                )
              }),
          ),
        )
      }

      const renderGuideModal = () => {
        if (!showGuide) return null
        const origin = typeof window !== 'undefined' && window.location ? window.location.origin : 'http://localhost:3080'
        const targetName = activeProj?.name || 'MyProject'
        const sampleBodyObj = {
          project: targetName,
          items: [
            {
              kind: 'bug',
              priority: 'high',
              title: '修复某个具体问题',
              summary: '来源：巡检 / 自动化脚本',
              sourceKey: 'patrol:unique-id-001',
            },
          ],
        }
        const syncPayload = JSON.stringify(sampleBodyObj, null, 2)
        const curlJson = JSON.stringify(sampleBodyObj).replace(/'/g, "'\\''")
        const curlCmd = `curl -X POST "${origin}/api/progress/sync-import" -H "Content-Type: application/json" -d '${curlJson}'`
        const psCmd = [
          '$body = @{',
          `  project = "${targetName.replace(/"/g, '`"')}"`,
          '  items = @(@{',
          '    kind = "bug"',
          '    priority = "high"',
          '    title = "修复某个具体问题"',
          '    summary = "来源：巡检 / 自动化脚本"',
          '    sourceKey = "patrol:unique-id-001"',
          '  })',
          '} | ConvertTo-Json -Depth 5',
          `Invoke-RestMethod -Method Post -Uri "${origin}/api/progress/sync-import" -ContentType "application/json" -Body $body`,
        ].join('\n')
        const activeSnippet = guideSnippetTab === 'ps' ? psCmd : (guideSnippetTab === 'json' ? syncPayload : curlCmd)
        const activeCopyLabel = guideSnippetTab === 'ps' ? '已复制 PowerShell 命令' : (guideSnippetTab === 'json' ? '已复制 JSON 载荷' : '已复制 curl 命令')
        return h('div', { className: 'dp-modal-mask', onClick: (e) => { if (e.target === e.currentTarget) setShowGuide(false) } },
          h('div', { className: 'dp-modal' },
            h('div', { className: 'dp-modal-head' },
              h('strong', { style: { fontSize: '14px' } }, '说明 · 自动积累与外部接入'),
              h('button', { type: 'button', className: 'dp-btn dp-btn-sm', onClick: () => setShowGuide(false) }, '关闭 (Esc)'),
            ),
            h('div', { className: 'dp-modal-body' },
              h('div', { className: 'dp-guide-card' },
                h('div', { className: 'dp-guide-title' }, h('span', null, '目标、任务与想法怎么分？')),
                h('div', { className: 'dp-guide-desc' }, '用两把尺子划分：1) 目标 = 阶段结果/里程碑（如「v1.0 上线」）；2) 现有功能坏了/报错 = Bug 修复（bug，计入进度）；3) 已拍板要做的新功能、改进或工程事项 = 开发任务（upgrade，计入进度）；4) 尚未拍板的设想或暂缓事项 = 候选想法（idea，不计入完成率）。候选想法点「采纳」即立项为开发任务，开发任务也可点「转想法」退回候选池。日期（ETA）与工时默认留空，仅在手动填写或对话明确提及后记录。'),
              ),
              h('div', { className: 'dp-guide-card' },
                h('div', { className: 'dp-guide-title' }, h('span', null, '对话中自动积累（无需专门说「记进面板」）')),
                h('div', { className: 'dp-guide-desc' }, '本插件向 DSH Agent 注册了 progress_status / progress_upsert / progress_complete 与自动记录规则：正常提新功能、反馈 Bug、拍板阶段目标时会自动写入当前项目，做完后自动核销。纯问答与微改动不会打扰清单。'),
              ),
              h('div', { className: 'dp-guide-card' },
                h('div', { className: 'dp-guide-title' },
                  h('span', null, '外部脚本 / 自动巡检 / CI 幂等写入'),
                  h('div', { className: 'dp-actions' },
                    h('div', { className: 'dp-tabs' },
                      [['curl', 'curl'], ['ps', 'PowerShell'], ['json', 'JSON']].map(([k, lbl]) =>
                        h('button', { key: k, type: 'button', className: 'dp-tab', 'data-active': guideSnippetTab === k ? '1' : '0', onClick: () => setGuideSnippetTab(k) }, lbl))),
                    h('button', { type: 'button', className: 'dp-btn dp-btn-accent dp-btn-sm', onClick: () => copyText(activeSnippet, notify, activeCopyLabel) }, '复制'),
                  ),
                ),
                h('div', { className: 'dp-guide-desc' }, 'POST /api/progress/sync-import 按 project（或 path）定位项目并按 sourceKey 幂等去重：绝不覆盖手动改过的条目，绝不复活已完成/已放弃/已删除条目，拒绝明文密钥与私钥。'),
                h('pre', { className: 'dp-code' }, activeSnippet),
              ),
              h('div', { className: 'dp-guide-card' },
                h('div', { className: 'dp-guide-title' },
                  h('span', null, '本地数据、隐私与只读汇总'),
                  h('button', { type: 'button', className: 'dp-btn dp-btn-sm', onClick: () => copyText(origin + '/api/progress/overview', notify, '已复制只读 API') }, '复制只读 API'),
                ),
                h('div', { className: 'dp-guide-desc' }, '纯本地运行，零外部网络上传。数据保存在 <项目目录>/.dsh-progress/progress.json（schema: 1，原子写 + .bak），项目列表位于 ~/.dsh/dsh-progress/projects.json；停用插件后所有本地文件均完整保留。'),
              ),
            ),
          ),
        )
      }

      const header = h('div', { className: 'dp-head' },
        h('div', { className: 'dp-head-left' },
          h('h1', { className: 'dp-title' }, '项目进度'),
          tab === 'current' && overviewProjects.length > 0
            ? h('select', {
              className: 'dp-select dp-switcher',
              'aria-label': '快速切换查看项目',
              value: selectedProjectName,
              onChange: (e) => {
                const v = e.target.value
                resetDrafts()
                setItemKindFilter('all')
                setItemStatusFilter('layered')
                setItemQuery('')
                setSelectedProjectName(v)
              },
            },
            h('option', { value: '' }, '当前会话' + (currentData?.project?.name ? ('：' + currentData.project.name) : '')),
            overviewProjects.map((p) => h('option', { key: p.name, value: p.name }, p.name)))
            : null,
        ),
        h('div', { className: 'dp-actions' },
          h('div', { className: 'dp-tabs' },
            h('button', { type: 'button', className: 'dp-tab', 'data-active': tab === 'current' ? '1' : '0', onClick: () => setTab('current') }, '当前项目'),
            h('button', { type: 'button', className: 'dp-tab', 'data-active': tab === 'catalog' ? '1' : '0', onClick: () => setTab('catalog') },
              '全部项目',
              h('span', { className: 'dp-badge-num' }, configuredCount + '/' + totalCatalog),
            ),
          ),
          h('button', { type: 'button', className: 'dp-btn dp-btn-ghost', onClick: () => setShowGuide(true) }, '说明'),
          h('button', { type: 'button', className: 'dp-btn dp-btn-accent', disabled: busy, onClick: () => loadAll(false) }, '刷新'),
        ),
      )

      const content = tab === 'catalog' ? renderCatalogTab() : renderCurrentTab()

      return h('div', { className: 'dp-page' },
        header,
        configError
          ? h('div', { className: 'dp-alert' },
            h('span', null, '项目列表配置（projects.json）损坏，已暂停写入以防覆盖丢失数据：' + configError))
          : null,
        content,
        renderGuideModal(),
        toastState
          ? h('div', { className: 'dp-toast' },
            h('span', null, toastState.msg),
            toastState.onUndo
              ? h('button', {
                type: 'button',
                className: 'dp-toast-undo',
                onClick: () => {
                  const fn = toastState.onUndo
                  setToastState(null)
                  if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
                  fn()
                },
              }, toastState.undoLabel || '撤销')
              : null,
          )
          : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = ctx.get('slots')
        const pickerStore = createPickerStore()
        let sessionsRef = null
        const TaskPickerOverlay = makeTaskPickerOverlay(pickerStore, () => sessionsRef)
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => { pickerStore.clear() }, 'dsh-progress: picker store cleanup')
        }
        if (slots && typeof slots.inject === 'function') {
          ctx.effect(insertStyles)
          slots.inject('conversation.view', function () {
            return slots.register(
              {
                name: 'conversation.view',
                id: VIEW_ID,
                order: 125,
                label: function () { return '项目进度' },
                inject: function (sessionId) { return { sessionId: sessionId } },
              },
              ProgressView,
            )
          })
          slots.inject('conversation.input.overlay', function () {
            return slots.register(
              {
                name: 'conversation.input.overlay',
                id: 'dsh-progress-task-picker',
                order: 35,
                label: function () { return '项目任务选择器' },
              },
              TaskPickerOverlay,
            )
          })
        }
        if (typeof ctx.inject === 'function') {
          ctx.inject(['commandUi', 'sessions'], function (cmdCtx) {
            const commandUi = cmdCtx && typeof cmdCtx.get === 'function' ? cmdCtx.get('commandUi') : undefined
            const sessions = cmdCtx && typeof cmdCtx.get === 'function' ? cmdCtx.get('sessions') : undefined
            if (!commandUi || typeof commandUi.register !== 'function' || !sessions) return
            sessionsRef = sessions
            const registerCmd = () => commandUi.register({
              name: 'progress',
              label: function () { return '项目任务' },
              description: function () { return '点选当前项目未完成待办并填入提示词' },
              icon: ProgressTaskIcon,
              available: function (session) { return Boolean(session && session.sessionId) },
              ui: {
                kind: 'action',
                run: function (session) {
                  pickerStore.open(session.sessionId)
                },
              },
            })
            if (typeof cmdCtx.effect === 'function') {
              cmdCtx.effect(registerCmd, 'dsh-progress: /progress command')
            } else {
              registerCmd()
            }
          })
        }
      },
    }
  },
})
