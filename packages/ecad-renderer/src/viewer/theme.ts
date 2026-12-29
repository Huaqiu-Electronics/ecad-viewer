/**
 * ECAD 渲染面的样式，作用域收在 `.ecad-root` 之下。
 *
 * lite 的 `index.css` 是整站样式表：`*` 重置、`:root` 变量、`html/body/#root` 全高度。
 * 直接搬进 dsh 会把整个插件页的字号和重置一起打散——尤其 `.prop-row` / `.tree-row`
 * 这种名字，跟别人撞上的概率不低。所以这里做三件事：
 *
 * 1. **变量沿用原名字**。lite 的组件有 80 多处内联样式写着 `var(--panel-text-dim)`，
 *    改名就得同步改所有组件；不如把同名变量在 `.ecad-root` 里重新赋值成 dsh 令牌。
 * 2. **每条选择器都挂 `S` 前缀**（`S` = `.ecad-root`），连 `*` 重置也是。
 *    不用 CSS 嵌套，省得依赖浏览器/压缩器对嵌套的支持程度。
 * 3. **配色全部走 `--dsw-alias-*` 令牌**，跟着宿主主题走（这套界面实际跑在深色主题下，
 *    所以不要在任何地方写死「浅色底」的假设）；强调色用 dsh 的陶土橙 `#bf845d`，
 *    替掉 lite 的 `#5b9bd5`。
 *
 * 与 lite 原稿的三处有意偏离，都写在对应注释里：
 * 去掉深色光晕与噪点、`position:fixed` 改 `absolute`、去掉全局 `color-scheme:dark`。
 *
 * 工程选择器那套 `.picker-*`（约 180 行）**不迁**：dsh 侧选工程由宿主的工程列表负责，
 * 渲染面只接收一个已经确定的 `HardwareProjectInfo`。
 */

/** 作用域类名；挂载组件的最外层节点必须带上它 */
export const ECAD_SCOPE_CLASS = "ecad-root";

/** 选择器前缀。所有规则都得用它起头，否则就会漏到 dsh 自己的界面上 */
const S = `.${ECAD_SCOPE_CLASS}`;

export const ecadStyles = `
/* 变量层：把 lite 的深色石墨面板映射到 dsh 令牌。
   兜底值取 dsh 浅色主题的实测色，令牌缺失时不至于塌成透明。 */
:where(${S}) {
  --panel-base: var(--dsw-alias-bg-layer-1, #f7f4ed);
  --panel-edge: var(--dsw-alias-border-l2, #abbcac);
  --panel-line: var(--dsw-alias-border-l1, #d5ddd2);
  --panel-line-strong: var(--dsw-alias-border-l2, #c4cabb);
  --panel-text: var(--dsw-alias-label-primary, #213b30);
  --panel-text-dim: var(--dsw-alias-label-secondary, #506357);
  --panel-text-faint: var(--dsw-alias-label-tertiary, #7b8a80);
  --panel-accent: #bf845d;
  --panel-popover-bg: var(--dsw-alias-bg-base, #fffdf7);
  --panel-section-bg: var(--dsw-alias-bg-layer-2, #e4e9de);
  --app-bg: var(--dsw-alias-bg-base, #fff);
  --panel-hover: var(--dsw-alias-interactive-bg-hover, rgba(33, 59, 48, 0.06));
  --panel-selected: color-mix(in srgb, var(--panel-accent) 16%, transparent);
  --panel-font-family: inherit;
  --panel-font-size: 12px;
  /* 画布底：必须和渲染器在该模式下实际刷的底色一致。canvas 挂载前
     （loading / 空 / 错误状态）以及画布四周露出来的都是这一块；默认取
     kicad-light 的 2D 板/图纸底色 #f5f4ef（3D 背景是 #f1f1f1，不要混用），
     避免浅色宿主里 loading 时闪出一块黑底。 */
  --ecad-canvas-bg: #f5f4ef;
  /* 属性面板的两个语义色。lite 的 #7fd8ec（淡青）只在深色底上成立，
     所以这里不写死，改用品牌色令牌：宿主换主题时属性栏跟着换，
     分组标题直接用强调色，整栏只有一套配色。 */
  --ecad-value: var(--dsw-alias-brand-primary, #7fd8ec);
  --ecad-section: var(--panel-accent);
}

/* 画布底色随画布主题切换，对齐渲染器实际刷的 kicad-light / kicad-dark 2D 底色：
   kicad-light board/schematic background = rgb(245,244,239)，
   kicad-dark (witch-hazel) board/schematic background = rgb(19,18,24)。 */
${S}[data-ecad-theme='light'] {
  --ecad-canvas-bg: #f5f4ef;
}
${S}[data-ecad-theme='dark'] {
  --ecad-canvas-bg: #131218;
}

/* 作用域根：lite 原来靠 html/body/#root 撑满，这里改由容器自己撑满并当定位基准。
   悬浮球和返回按钮因此从 fixed 变成 absolute，跟着面板走而不是跟着视口走。 */
${S} {
  position: relative;
  display: flex;
  flex-direction: row;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--app-bg);
  color: var(--panel-text);
  font-family: var(--panel-font-family);
  font-size: var(--panel-font-size);
}

/* 局部重置：只作用于作用域内，不碰 dsh 自己的排版 */
${S} * { box-sizing: border-box; }
${S} h1, ${S} h2, ${S} h3, ${S} p, ${S} ul, ${S} ol { margin: 0; padding: 0; }
${S} button { font: inherit; color: inherit; }

/* 滚动条：细、半透明。滑块颜色取自 --panel-text 再压透明，
   这样深色主题下是浅滑块、浅色主题下是深滑块，不用为两套主题各写一份。 */
${S} * {
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--panel-text) 22%, transparent) transparent;
}
${S} *::-webkit-scrollbar { width: 10px; height: 10px; }
${S} *::-webkit-scrollbar-track { background: transparent; }
${S} *::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--panel-text) 22%, transparent);
  background-clip: content-box;
  border: 2px solid transparent;
  border-radius: 6px;
}
${S} *::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--panel-text) 34%, transparent);
  background-clip: content-box;
}
${S} *::-webkit-scrollbar-corner { background: transparent; }

/* ===== 左右侧栏 ===== */

/* lite 用两团模糊光晕撑层次，那是深色底上的做法；浅色底上光晕会发脏，
   这里换成 dsh 的分层底色加一条边框，层级靠边框而不是明暗。 */
${S} .side-panel-group {
  position: relative;
  display: flex;
  flex-direction: row;
  align-self: stretch;
  flex-shrink: 0;
  background: var(--panel-base);
  overflow: hidden;
  border-right: 1px solid var(--panel-line-strong);
}

${S} .side-panel-group--right {
  border-right: none;
  border-left: 1px solid var(--panel-line-strong);
}

${S} .side-panel { background: transparent; color: var(--panel-text); }
${S} .side-panel--left, ${S} .side-panel--right { border: none; }

/* ===== 侧栏开关悬浮球 ===== */

/* 原来是 position:fixed，靠视口定位；嵌进 pane 后会飘到整个应用左上角，
   改成 absolute，定位基准是上面的 .ecad-root。 */
${S} .panel-ball {
  position: absolute;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--panel-line-strong);
  background: var(--panel-popover-bg);
  color: var(--panel-text-dim);
  font-family: var(--panel-font-family);
  font-size: 13px;
  line-height: 1;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  backdrop-filter: blur(6px);
  touch-action: none;
  user-select: none;
  opacity: 0.85;
  transition: opacity 120ms ease, background 120ms ease, border-color 120ms ease, color 120ms ease;
}

${S} .panel-ball:hover {
  opacity: 1;
  background: var(--panel-base);
  border-color: var(--panel-accent);
  color: var(--panel-text);
}

${S} .panel-ball:focus-visible { opacity: 1; outline: 2px solid var(--panel-accent); outline-offset: 2px; }

/* ===== 返回按钮（浮在画布左上角） ===== */

/* 同样从 fixed 改 absolute；z-index 10 是给 PcbPage 的重叠候选弹窗（20/21）留位 */
${S} .ecad-probe-pages {
  position: absolute;
  bottom: 10px;
  right: 10px;
  z-index: 10;
  display: flex;
  max-width: calc(100% - 20px);
  overflow-x: auto;
  background: var(--panel-popover-bg);
  border: 1px solid var(--panel-line-strong);
  border-radius: 8px;
}
${S} .ecad-probe-pages button {
  flex: none;
  padding: 6px 10px;
  background: transparent;
  color: var(--panel-text);
  font: 12px var(--panel-font-family);
  border: 0;
  cursor: pointer;
  white-space: nowrap;
}
${S} .ecad-probe-pages button[aria-current] {
  color: var(--panel-accent);
  box-shadow: inset 0 -2px currentColor;
}
${S} .ecad-probe-pages button:hover { background: var(--panel-base); }
${S} .ecad-probe-pages button:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: -2px; }

${S} .home-button {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 260px;
  height: 30px;
  padding: 0 11px 0 8px;
  border-radius: 999px;
  border: 1px solid var(--panel-line-strong);
  background: var(--panel-popover-bg);
  color: var(--panel-text-dim);
  font-family: var(--panel-font-family);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  backdrop-filter: blur(6px);
  -webkit-user-select: none;
  user-select: none;
  transition: opacity 120ms ease, background 120ms ease, border-color 120ms ease, color 120ms ease;
}

${S} .home-button:hover {
  background: var(--panel-base);
  border-color: var(--panel-accent);
  color: var(--panel-text);
}

${S} .home-button:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: 2px; }
${S} .home-button-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 「›」在汉字行高里天然坐在基线上，看上去比标签低一截；单独抬起来对齐光学中线 */
${S} .home-button-chevron {
  display: inline-block;
  font-size: 14px;
  line-height: 1;
  transform: translateY(-1.5px);
}

/* ===== 侧栏拖拽条 ===== */

/* 平时是一条透明的 6px 热区，只有 hover / 拖拽中才显色 */
${S} .panel-resize-handle {
  position: relative;
  flex: 0 0 6px;
  width: 6px;
  align-self: stretch;
  background: transparent;
  cursor: col-resize;
  outline: none;
  touch-action: none;
}

${S} .panel-resize-handle::after {
  content: '';
  position: absolute;
  inset: 0 2px;
  background: transparent;
  transition: background 120ms ease;
}

${S} .panel-resize-handle:hover::after,
${S} .panel-resize-handle:focus-visible::after,
${S} .panel-resize-handle[data-dragging='true']::after { background: var(--panel-accent); }

/* ===== PCB 左侧 Layers / Objects / Nets ===== */

/* 三层状态：隐藏（faint）→ 可见（dim）→ 当前选中（强调底）。
   原来写死 rgba(255,255,255,.07) 的 hover，在浅色底上等于没反应。 */
${S} .pcb-panel-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 2px 6px;
  font-size: 12px;
  color: var(--panel-text-faint);
  cursor: pointer;
  user-select: none;
  border: none;
  background: transparent;
  text-align: left;
}

${S} .pcb-panel-row[data-visible='true'] { color: var(--panel-text-dim); }
${S} .pcb-panel-row[data-active='true'] { background: var(--panel-selected); color: var(--panel-text); }
${S} .pcb-panel-row:hover { background: var(--panel-hover); color: var(--panel-text); }

/* 层色小方块由行内 style 给 background，这里只管形状 */
${S} .pcb-panel-swatch { width: 12px; height: 12px; flex-shrink: 0; border-radius: 1px; }
${S} .pcb-panel-name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${S} .pcb-panel-range { width: 100%; height: 14px; margin: 0; accent-color: var(--panel-accent); cursor: pointer; }

/* ===== 属性面板行 / 层次树行 ===== */

/* 没有网格线，hover 是唯一的行定位提示 */
${S} .prop-row:hover { background: var(--panel-hover); }

/* 树行：布局从 lite 的内联样式搬到这里，颜色改成按状态给（普通 / 选中 / 缺失），
   层级靠缩进和引导线表达。lite 那种「越深越暗的亮青色」是为深色底调的，
   放到浅色底上会非常刺眼。 */
${S} .tree-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 1px 4px;
  padding: 3px 6px 3px 2px;
  border-radius: 4px;
  color: var(--panel-text-dim);
  /* 树节点比属性栏正文大一档，扫视层次时更清楚 */
  font-size: calc(var(--panel-font-size) + 1px);
  user-select: none;
  white-space: nowrap;
  cursor: pointer;
  outline: none;
  transition: background 0.15s, color 0.15s;
}

${S} .tree-row:hover { background: var(--panel-hover); color: var(--panel-text); }
${S} .tree-row:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: -2px; }

/* 缺失节点：斜体 + 更淡，且不可点（cursor 由行内 tabIndex=-1 配合） */
${S} .tree-row[data-missing='true'] {
  color: var(--panel-text-faint);
  font-style: italic;
  cursor: default;
}

/* 选中：左侧一条强调色竖条，比整行铺色更收敛 */
${S} .tree-row[data-active='true'] {
  background: var(--panel-selected);
  color: var(--panel-text);
  box-shadow: inset 2px 0 0 var(--panel-accent);
}

/* 引导线容器；每条竖线的横坐标由行内 style 给 */
${S} .tree-guide { position: absolute; inset: 0; pointer-events: none; }
${S} .tree-guide span {
  position: absolute;
  top: -1px;
  bottom: -1px;
  width: 1px;
  background: var(--panel-line);
}

${S} .tree-caret {
  flex: 0 0 14px;
  width: 14px;
  text-align: center;
  font-size: 13px;
  opacity: 0.7;
  cursor: pointer;
}

${S} .tree-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
${S} .tree-page {
  margin-left: auto;
  padding-left: 8px;
  color: var(--panel-text-faint);
  font-size: 12px;
  /* 页码是等宽数字，右对齐才整齐 */
  font-variant-numeric: tabular-nums;
}

${S} .tree-empty { padding: 12px; color: var(--panel-text-faint); }

/* ===== 画布 ===== */

/* 容器负责撑满可用空间并当画布和错误浮层的定位基准。

   min-height 不能省：dsh 里 pane 的高度有可能是自内容撑起来的（standalone
   启动时就是），这时 height:100% 解析不出确定值，canvas 的固有尺寸会反过来
   把容器撑大，形成「画布比图大一圈、下面一条黑」的循环。给个 min-height 兜底，
   再加上 canvas 绝对定位，高度就只由外层决定，不再反馈。 */
${S} .ecad-root-canvas {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 140px;
  overflow: hidden;
  background: var(--ecad-canvas-bg);
}

/* 渲染器自己管 backing store 的像素尺寸，CSS 这边只给它一块铺满的盒子。
   绝对定位（而不是 width/height:100%）是为了让它完全不参与父级高度计算。

   注意这个盒子是「外层 .ecad-root-canvas 的子元素」而不是同一个类：
   两个 div 用同一个类名会变成嵌套，内层拿不到 flex 撑高，只剩 min-height，
   canvas 就只有一条窄带（曾经踩过）。 */
${S} .ecad-canvas-stage {
  position: absolute;
  inset: 0;
}
${S} .ecad-canvas-surface {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  background: var(--ecad-canvas-bg);
  outline: none;
}

/* 重叠命中的候选菜单：贴在指针位置，最多 8 行后自己滚。

   渲染器在「一点命中多个图元」时不发选中、只发候选列表（KiCanvasFitterMenuEvent），
   不接这条事件的表现是点下去没有任何反应，所以这个菜单是必需的，不是锦上添花。 */
${S} .ecad-candidates {
  position: absolute;
  z-index: 25;
  min-width: 190px;
  max-width: 240px;
  max-height: 232px;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--panel-line-strong);
  border-radius: 6px;
  background: var(--panel-popover-bg);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
}

${S} .ecad-candidates-head {
  padding: 4px 6px 6px;
  color: var(--panel-text-faint);
  font-size: 11px;
}

${S} .ecad-candidate {
  display: flex;
  align-items: baseline;
  gap: 8px;
  width: 100%;
  padding: 5px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--panel-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

${S} .ecad-candidate:hover { background: var(--panel-hover); }

${S} .ecad-candidate-kind {
  flex: none;
  min-width: 34px;
  color: var(--panel-text-faint);
  font-size: 11px;
}

${S} .ecad-candidate-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 渲染失败：盖在画布上的浮层，不卸载 canvas，重试时 ref 还在 */
${S} .ecad-canvas-error {
  position: absolute;
  inset: 12px;
  display: grid;
  place-content: center;
  padding: 12px 16px;
  border: 1px solid var(--panel-accent);
  border-radius: 6px;
  background: var(--panel-popover-bg);
  color: var(--panel-text);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

/* 加载 / 空状态 / 错误：统一盖在画布中央 */
${S} .ecad-status {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  padding: 16px;
  color: var(--panel-text-dim);
  font-size: 12px;
  line-height: 1.6;
  text-align: center;
  pointer-events: none;
}

/* 文件级失败（读不到 / 超过 Host 上限 / 解析失败）：用正文色，别让它看起来
   跟「正在加载」一样灰。 */
${S} .ecad-status.is-error {
  color: var(--panel-text);
  max-width: 420px;
  margin-inline: auto;
}
/* 深色画布上的加载/状态文字不能沿用宿主浅色令牌（--panel-text-dim 是深灰绿），
   否则在浅色宿主里手动切到「深色画布」时几乎看不清。 */
${S}[data-ecad-theme='dark'] .ecad-status {
  color: color-mix(in srgb, #f8f8f0 62%, transparent);
}
${S}[data-ecad-theme='dark'] .ecad-status.is-error {
  color: #f8f8f0;
}

/* ===== 抽屉（方案 A：画布吃满 pane，面板浮在上面） ===== */

/* 抽屉不占列宽，所以画布尺寸不随开关变化，渲染器也就不用重新 fit。
   层级压在画布之上、把手之下：z-index 20，把手的 .home-button 是 10。 */
${S} .ecad-drawer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  /* 宽度由组件内联给出（可拖拽、按类型记忆），这里只留兜底和上限 */
  width: 268px;
  max-width: 70%;
  background: var(--panel-base);
  border-right: 1px solid var(--panel-line-strong);
  box-shadow: 2px 0 12px rgba(0, 0, 0, 0.35);
}

/* 抽屉右缘的竖向拖拽条：命中区宽 6px、视觉上只亮中间 2px，
   贴在抽屉外侧，所以拖动的是抽屉边缘而不是画布 */
${S} .ecad-drawer-resize {
  position: absolute;
  top: 0;
  right: -3px;
  bottom: 0;
  z-index: 1;
  width: 6px;
  cursor: col-resize;
  touch-action: none;
}
${S} .ecad-drawer-resize::after {
  content: '';
  position: absolute;
  inset: 0 2px;
  background: transparent;
  transition: background 120ms ease;
}
${S} .ecad-drawer-resize:hover::after,
${S} .ecad-drawer-resize[data-dragging='true']::after {
  background: var(--panel-accent);
  opacity: 0.6;
}
${S} .ecad-drawer-resize:focus-visible {
  outline: 2px solid var(--panel-accent);
  outline-offset: -2px;
}

${S} .ecad-drawer-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px 6px;
  border-bottom: 1px solid var(--panel-line);
}

${S} .ecad-drawer-title {
  color: var(--panel-text-dim);
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

${S} .ecad-drawer-collapse {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--panel-text-dim);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

${S} .ecad-drawer-collapse:hover { background: var(--panel-hover); color: var(--panel-text); }
${S} .ecad-drawer-collapse:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: 1px; }

${S} .ecad-drawer-body { flex: 1; min-height: 0; overflow: auto; padding-bottom: 8px; }

/* 层控制 / 属性面板自己带滚动：外层不能再滚，否则会出现双滚动条 */
${S} .ecad-drawer-body[data-flush='true'] {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: 0;
}

/* ===== PCB 面板（层 / 对象 / 网络） ===== */

/* 布局从 lite 的内联样式搬过来；颜色全部换成令牌，
   其中网络筛选框原来写死 rgba(0,0,0,.35)，在浅色底上等于一条黑杠。 */
${S} .pcb-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

${S} .pcb-panel-tabs {
  display: flex;
  flex: none;
  align-items: center;
  height: 30px;
  border-bottom: 1px solid var(--panel-line);
}

${S} .pcb-panel-tab {
  height: 100%;
  padding: 0 10px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--panel-text-faint);
  font-size: 12px;
  cursor: pointer;
}

${S} .pcb-panel-tab:hover { color: var(--panel-text-dim); }
${S} .pcb-panel-tab[data-active='true'] {
  color: var(--panel-text);
  border-bottom-color: var(--panel-accent);
}

${S} .pcb-panel-content { display: flex; flex: 1; flex-direction: column; min-height: 0; }

${S} .pcb-panel-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  height: 24px;
  padding-right: 6px;
  border-bottom: 1px solid var(--panel-line);
}

${S} .pcb-panel-link {
  border: none;
  background: transparent;
  color: var(--panel-text-dim);
  font-size: 11px;
  cursor: pointer;
}

${S} .pcb-panel-link:hover { color: var(--panel-text); }

${S} .pcb-panel-scroll {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 2px 0 12px;
}

${S} .pcb-panel-presets { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--panel-line); }

${S} .pcb-panel-eye {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 18px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

${S} .pcb-panel-eye:hover { color: var(--panel-accent); }

${S} .pcb-panel-slider {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px 0;
  color: var(--panel-text-dim);
  font-size: 12px;
}

${S} .pcb-panel-check {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 8px 4px;
  color: var(--panel-text-dim);
  font-size: 12px;
  cursor: pointer;
}

${S} .pcb-panel-filter {
  flex: none;
  margin: 6px 8px;
  padding: 4px 6px;
  border: 1px solid var(--panel-line-strong);
  border-radius: 3px;
  background: var(--panel-popover-bg);
  color: var(--panel-text);
  font-size: 12px;
  outline: none;
}

${S} .pcb-panel-filter:focus-visible { border-color: var(--panel-accent); }

${S} .pcb-panel-netactive {
  display: flex;
  flex: none;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  margin: 0 8px 6px;
  padding: 4px 6px;
  border: 1px solid color-mix(in srgb, var(--panel-accent) 55%, transparent);
  border-radius: 3px;
  background: color-mix(in srgb, var(--panel-accent) 12%, transparent);
  font-size: 12px;
  color: var(--panel-text);
}

${S} .pcb-panel-netactive-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

${S} .pcb-panel-netactive-clear {
  flex: none;
  padding: 1px 6px;
  border: 1px solid var(--panel-line-strong);
  border-radius: 3px;
  background: transparent;
  color: var(--panel-text);
  font-size: 11px;
  cursor: pointer;
}

${S} .pcb-panel-netactive-clear:hover {
  border-color: var(--panel-accent);
  color: var(--panel-accent);
}

${S} .pcb-panel-netnumber {
  flex: none;
  width: 34px;
  color: var(--panel-text-faint);
  text-align: right;
}
`;
