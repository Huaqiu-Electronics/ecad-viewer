/**
 * PCB「按网络高亮」——就地重绘实现。
 *
 * 为什么不用渲染器的 `focus_net()` / `highlight_net()`：
 *
 * 它的做法是「把所有层 `visible = false` 全部隐藏，再把整板灰度复制画进
 * `selection_bg`、把该网络画进 `selection_fg`」。这套做法只要有一次点击没
 * 走它自己的收尾逻辑，板子就整块消失：
 *
 * - 点画布时它靠 `on_document_clicked()` 还原可见性，而还原用的
 *   `layer_visibility` 读的正是**已经被隐藏后的** `layer.visible`，
 *   于是「还原」出来仍然是全 false，画布永久黑掉、拾取也全部命中不到；
 * - 我们在别处（属性面板、层开关）碰一下 `clear_interactive()`，
 *   就把它刚画好的那两个复制层擦掉，同样只剩全隐藏。
 *
 * 而 0.2.6 的画笔本身就支持「本网络保持原色、其它网络画灰」：
 * `BoardPainter.filter_net` 一旦有值，`LinePainter` 把非本网络的走线画成
 * `dark_gray`、`TraceSegmentPainter` 画成 `light_gray`、`ViaPainter` 画成
 * `light_gray`、`PadPainter` 画成灰度、`ZonePainter` 直接跳过非本网络的敷铜。
 *
 * 所以这里只做两件事：设 `filter_net`、把各层重新画一遍。**不动任何层的
 * 可见性**，画布始终完整可见、始终可点，也没有任何「隐藏了要谁来还原」的
 * 状态需要收拾。
 */

import { t } from "./i18n";

interface BBoxLike {
    x: number;
    y: number;
    w: number;
    h: number;
}

interface PaintableLayerLike {
    clear(): void;
}

/** 只声明这里真正用到的成员，其余一概不看——渲染器升级时碎在这一处 */
interface NetFilterHost {
    board: { items(): Iterable<unknown> };
    painter: {
        filter_net: number | null;
        paint(document: unknown): void;
    };
    layers: {
        in_display_order(): Iterable<PaintableLayerLike>;
    };
    draw(): void;
}

function netNumberOf(item: unknown): number | undefined {
    const raw = (item as { net?: unknown }).net;
    if (typeof raw === "number") return raw;
    const nested = (raw as { number?: unknown } | undefined)?.number;
    return typeof nested === "number" ? nested : undefined;
}

/**
 * 过滤状态的订阅者。
 *
 * 网络高亮可以从三个地方被改：左面板点行、画布点空白处、画布上双击某个图元。
 * 面板自己那行「高亮中」的状态必须跟着这三个来源一起变，否则行上显示高亮、
 * 画布其实已经恢复了。所以状态以这里为准，React 侧只负责订阅。
 */
type NetFilterListener = (net: number | null) => void;

const listeners = new WeakMap<object, Set<NetFilterListener>>();

function notifyNetFilter(host: object, net: number | null): void {
    const set = listeners.get(host);
    if (set === undefined) return;
    for (const listener of [...set]) {
        try {
            listener(net);
        } catch (cause) {
            console.warn(t("ecad.netFilterCallbackFailed"), cause);
        }
    }
}

/** 订阅过滤状态变化；返回取消订阅函数 */
export function subscribeNetFilter(
    viewer: unknown,
    listener: NetFilterListener,
): () => void {
    if (viewer === null || viewer === undefined) return () => {};
    const host = viewer as object;
    let set = listeners.get(host);
    if (set === undefined) {
        set = new Set();
        listeners.set(host, set);
    }
    set.add(listener);
    return () => {
        set.delete(listener);
    };
}

/** 当前正在高亮的网络号；null 表示没有过滤 */
export function currentNetFilter(viewer: unknown): number | null {
    const host = viewer as NetFilterHost | null;
    if (host === null || host === undefined) return null;
    return host.painter.filter_net;
}

/**
 * 把画布切到「只看这个网络」：`net` 传 null 表示恢复。
 *
 * 只重画不重排？不行——`paint()` 会按 item 重新往 `layer.items` 里 push，
 * 所以要先把各层的 items/graphics 清掉，否则图元会一层层叠上去。
 */
export function applyNetFilter(viewer: unknown, net: number | null): boolean {
    const host = viewer as NetFilterHost | null;
    if (host === null || host === undefined) return false;
    if (host.painter.filter_net === net) return false;

    for (const layer of host.layers.in_display_order()) layer.clear();
    host.painter.filter_net = net;
    host.painter.paint(host.board);
    host.draw();
    notifyNetFilter(host, net);
    return true;
}

/**
 * 接管渲染器自己的双击处理。
 *
 * `BoardViewer.on_dblclick` 里：点到带 net 的图元就 `highlight_net()`（隐藏全部层，
 * 就是上面说的那套），点到封装就清掉 `filter_net` 并把所有 zone 层藏起来（等下一次
 * 点击才还原）。两条路都会让层可见性莫名其妙地变一次。
 *
 * 现在只保留「双击图元 = 高亮它所在的网络」这一件事，走的还是我们自己的就地过滤
 * （不隐藏任何层）。**完全不碰相机**：既不对到该网络、也不居中，视图保持原样，
 * 用户正在看的那一块不会跑掉。双击到没有网络的图元（封装边框、丝印）则不处理。
 */
export function installNetDblclickGuard(viewer: unknown): void {
    const host = viewer as
        | (NetFilterHost & {
              on_dblclick?: (pos: unknown) => void;
              find_items_under_pos?: (
                  pos: unknown,
              ) => { item?: unknown; net?: unknown }[];
              __netDblclickGuarded?: boolean;
          })
        | null;
    if (host === null || host === undefined) return;
    if (host.__netDblclickGuarded === true) return;
    if (typeof host.find_items_under_pos !== "function") return;

    const find = host.find_items_under_pos.bind(host);
    host.on_dblclick = (pos: unknown) => {
        const first = find(pos)[0];
        if (first === undefined) return;
        const net = netNumberOf(first) ?? netNumberOf(first.item);
        if (net === undefined) return;
        applyNetFilter(host, net);
    };
    host.__netDblclickGuarded = true;
}
