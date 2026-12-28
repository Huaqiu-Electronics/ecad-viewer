/** Complete canvas, panels and interaction wiring for one viewer instance. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "./i18n";
import { useLocale } from "./use-locale";

import type { boardProto, schematicProto } from "@huaqiu/kicad-sexpr-parser";

import { selectableNodes, type HierarchyNode } from "./hierarchy";
import type { CrossProbeMediator, EcadThemeMode } from "@huaqiu/ecad-renderer";
import { DrawerResizeHandle, useDrawerWidth } from "./drawerWidth";
import { isAbsolutePath } from "./paths";
import { HierarchyTree } from "./HierarchyTree";
import { KicadCanvas, type EcadCanvasKind } from "./KicadCanvas";
import { applyNetFilter, currentNetFilter } from "./net-filter";
import { PcbLeftPanel, type BoardViewerLike } from "./PcbLeftPanel";
import { PropertiesPanel } from "./PropertiesPanel";
import { ECAD_SCOPE_CLASS, ecadStyles } from "./theme";

type DrawerTab = "hierarchy" | "layer" | "props";

/** A complete viewer; the consumer owns file access and project discovery. */
export interface EcadViewerProps {
    /** Canvas colour scheme; defaults to `"light"`. Pass `"dark"` on a dark host. */
    theme?: EcadThemeMode;
    kind: EcadCanvasKind;
    data?: schematicProto.I_KicadSch | boardProto.I_KicadPCB;
    filePath?: string;
    hierarchy?: HierarchyNode[];
    /** Resolved sheet documents, used only to preserve source identity on navigation. */
    schematics?: ReadonlyMap<string, schematicProto.I_KicadSch>;
    crossProbe?: CrossProbeMediator | undefined;
    loading?: boolean;
    error?: string;
}

const EMPTY_HIERARCHY: HierarchyNode[] = [];

/** 在层次树里找「对应这个文件」的节点；找不到就退回根节点 */
function nodeForFile(
    nodes: readonly HierarchyNode[],
    document: schematicProto.I_KicadSch | undefined,
): HierarchyNode | undefined {
    if (document === undefined) return nodes[0];
    const walk = (
        list: readonly HierarchyNode[],
    ): HierarchyNode | undefined => {
        for (const node of list) {
            if (node.document === document) return node;
            const found = walk(node.children);
            if (found !== undefined) return found;
        }
        return undefined;
    };
    return walk(nodes) ?? nodes[0];
}

/**
 * 「选中网络」也会以 select 事件的形式回来：`focus_net` 派发的 item 是
 * `{net: 网络名, ...}`，没有 typeId。它不是图元，不能走图元那套处理
 * （尤其不能 `clear_interactive()`——那正好把渲染器刚画进 selection_bg/fg
 * 的网络高亮擦掉，画面上就只剩「真实层已隐藏」的黑屏）。
 */
function isNetSelection(item: unknown): boolean {
    if (item === null || typeof item !== "object") return false;
    const raw = item as { net?: unknown; typeId?: unknown };
    return raw.net !== undefined && raw.typeId === undefined;
}

/** 候选菜单里一行显示什么：类型名 + 能区分彼此的那个标识 */
function candidateInfo(candidate: unknown): { kind: string; name: string } {
    const raw = candidate as {
        item?: {
            typeId?: string;
            reference?: string;
            number?: string | number;
            layer?: string;
            layers?: string[];
            at?: { position?: { x: number; y: number } };
            parent?: { typeId?: string; reference?: string };
        };
    };
    const item = raw?.item ?? (candidate as typeof raw.item);
    const typeId = item?.typeId ?? "";

    switch (typeId) {
        case "Pad": {
            const fp =
                item?.parent?.typeId === "Footprint"
                    ? item.parent.reference
                    : undefined;
            const pin = item?.number === undefined ? "" : String(item.number);
            return {
                kind: t("ecad.pad"),
                name:
                    [fp, pin].filter(Boolean).join("-") || t("ecad.unlabeled2"),
            };
        }
        case "LineSegment":
            return { kind: t("ecad.track"), name: item?.layer ?? "" };
        case "Via":
            return {
                kind: t("ecad.via"),
                name: (item?.layers ?? []).join("/") || "",
            };
        case "Zone":
            return {
                kind: t("ecad.zone"),
                name: (item?.layers ?? []).join("/") || "",
            };
        case "Footprint":
            return {
                kind: t("bom.footprint"),
                name: item?.reference ?? t("ecad.unlabeled2"),
            };
        default: {
            const at = item?.at?.position;
            return {
                kind: typeId || t("ecad.item"),
                name:
                    at === undefined
                        ? ""
                        : `${at.x.toFixed(2)}, ${at.y.toFixed(2)}`,
            };
        }
    }
}

export function EcadViewer({
    theme,
    data,
    filePath,
    schematics,
    loading,
    error,
    kind,
    hierarchy = EMPTY_HIERARCHY,
    crossProbe,
}: EcadViewerProps) {
    useLocale();

    const document =
        kind === "schematic"
            ? (data as schematicProto.I_KicadSch | undefined)
            : undefined;
    const initialNode = useMemo(
        () => nodeForFile(hierarchy, document),
        [hierarchy, document],
    );
    const initialPage =
        initialNode?.document !== undefined
            ? {
                  document: initialNode.document,
                  sheetPath: initialNode.sheetPath,
              }
            : document === undefined
              ? undefined
              : {
                    document,
                    sheetPath: document.uuid ? `/${document.uuid}` : "",
                };

    // 当前页：proto + 页路径必须成对保存，单独存任一个都会让两者错位
    const [page, setPage] = useState(initialPage);
    const [tab, setTab] = useState<DrawerTab>(
        kind === "schematic" ? "hierarchy" : "layer",
    );
    const [seen, setSeen] = useState({ kind, data, filePath, hierarchy });
    if (
        seen.kind !== kind ||
        seen.data !== data ||
        seen.filePath !== filePath ||
        seen.hierarchy !== hierarchy
    ) {
        setSeen({ kind, data, filePath, hierarchy });
        setPage(initialPage);
        if (seen.kind !== kind) {
            setTab(kind === "schematic" ? "hierarchy" : "layer");
        }
    }

    // 默认收起：右侧 pane 本来就不宽，抽屉（层次树 / 层列表）一展开就吃掉
    // 三成宽度，板子直接缩成一小块。收起后画布吃满，把手留在左上角随时可开。
    const [drawerOpen, setDrawerOpen] = useState(false);
    // 原理图和 PCB 各记一套宽度：PCB 的层名比层次树的节点名长，分开更合用
    const drawer = useDrawerWidth(
        `ecad.drawer.width.${kind}`,
        kind === "pcb" ? 300 : 268,
    );
    const [selectedItem, setSelectedItem] = useState<unknown>(null);
    // 重叠命中的候选菜单：坐标是相对画布容器的
    const [candidates, setCandidates] = useState<{
        items: unknown[];
        x: number;
        y: number;
    } | null>(null);
    useEffect(() => {
        setSelectedItem(null);
        setCandidates(null);
    }, [kind, data, filePath]);
    const hostRef = useRef<HTMLDivElement | null>(null);
    // 画布就绪后才拿得到 viewer；层面板和属性面板都要它
    const [viewer, setViewer] = useState<BoardViewerLike | null>(null);

    const [probeSheets, setProbeSheets] = useState<ReadonlyMap<string, number>>(
        () => new Map(),
    );
    const matchedPages = useMemo(() => {
        if (probeSheets.size < 2) {
            return [];
        }
        return selectableNodes(hierarchy).filter((node) =>
            probeSheets.has(node.sheetPath),
        );
    }, [hierarchy, probeSheets]);

    const onSelectNode = useCallback((node: HierarchyNode) => {
        if (node.missing || node.document === undefined) return;
        setPage({ document: node.document, sheetPath: node.sheetPath });
        setSelectedItem(null);
    }, []);

    // 双击原理图里的 sheet 符号：渲染器只给 sheetfile 和页路径，文档要自己找
    const onSheetChange = useCallback(
        (sheetfile: string, sheetPath: string) => {
            const node = selectableNodes(hierarchy).find(
                (page) => page.sheetPath === sheetPath,
            );
            if (node?.document && !node.missing) {
                onSelectNode(node);
                return true;
            }
            console.warn(t("ecad.theSubSheetCouldNot"), sheetfile);
            return false;
        },
        [hierarchy, onSelectNode],
    );

    /**
     * 选中的图元在画布上高亮一下，**不动相机**。
     *
     * 早期版本会在选中时把视图居中放大到封装，结果「点一下东西就飞出视野」，
     * 反而找不到刚选的是什么。现在只做高亮：封装（或焊盘/走线所属的封装）
     * 走渲染器的 highlight_fp，其余图元清掉高亮。
     */
    const focusItem = useCallback(
        (item: unknown) => {
            const live = viewer;
            if (live === null) return;
            // 网络高亮由渲染器自己画在选区图层上，这里什么都别做
            if (isNetSelection(item)) return;
            if (item === null) {
                live.painter?.clear_interactive?.();
                live.draw();
                return;
            }

            const candidate = item as {
                typeId?: string;
                parent?: { typeId?: string };
            };
            // 点在焊盘/走线上时也算「点这个封装」：高亮它所在的封装
            const footprint =
                candidate.typeId === "Footprint"
                    ? item
                    : candidate.parent?.typeId === "Footprint"
                      ? candidate.parent
                      : undefined;

            if (footprint === undefined) {
                live.painter?.clear_interactive?.();
                live.draw();
                return;
            }

            live.highlight_fp?.(footprint);
        },
        [viewer],
    );

    const onCanvasSelect = useCallback(
        (item: unknown) => {
            // 单选（含空白点击）一律关掉候选菜单，避免菜单留在屏幕上
            setCandidates(null);
            // 网络不是图元：由左面板自己维护 activeNet，属性面板也没有它的字段。
            // 不返回的话会切到「属性」标签，把刚点出网络高亮的层面板顶掉。
            if (isNetSelection(item)) return;
            // 在画布上点任何地方（空白处、图元）都退出「只看某个网络」的过滤状态，
            // 否则用户会被困在灰底画面里、以为板子坏了。左面板行上也有「取消高亮」。
            if (kind === "pcb") {
                const live = viewer;
                if (live !== null && currentNetFilter(live) !== null)
                    applyNetFilter(live, null);
            }
            setSelectedItem(item);
            // 选中就说明想看属性；取消选中不往回跳，避免面板来回闪
            if (item) setTab("props");
            // 画布上点中封装（或封装里的焊盘/走线）：只高亮，不动视图
            if (kind === "pcb") focusItem(item);
        },
        [focusItem, kind, viewer],
    );

    /**
     * 重叠命中：同一点有多个图元时渲染器**先发 select(null) 把选中清掉**，再给候选列表。
     *
     * 所以这里不能只弹菜单：只弹菜单的话属性面板已经被清空了，看起来就是
     * 「明明点中了、却没数据」，换个单命中的焊盘又有数据。
     * 实测一块常规板子，焊盘正中心有 57% 的点会同时命中焊盘 + 下面进线的走线。
     *
     * 候选列表按 depth 排序（1 过孔 / 2 焊盘 / 3 走线），items[0] 就是最该选的那个，
     * 先拿它填面板，菜单留着当「我想选的其实是下面那根线」的出口。
     */
    const onCanvasMultiSelect = useCallback(
        (items: unknown[], position: { x: number; y: number }) => {
            const rect = hostRef.current?.getBoundingClientRect();
            if (rect === undefined) return;

            const primary =
                (items[0] as { item?: unknown } | undefined)?.item ?? items[0];
            if (primary !== undefined && primary !== null) {
                setSelectedItem(primary);
                setTab("props");
                if (kind === "pcb") focusItem(primary);
            }

            setCandidates({
                items,
                x: Math.max(
                    8,
                    Math.min(position.x - rect.left, rect.width - 226),
                ),
                y: Math.max(
                    8,
                    Math.min(position.y - rect.top, rect.height - 96),
                ),
            });
        },
        [focusItem, kind],
    );

    const chooseCandidate = useCallback((candidate: unknown) => {
        const item = (candidate as { item?: unknown }).item ?? candidate;
        setCandidates(null);
        setSelectedItem(item);
        setTab("props");
    }, []);

    /** 属性面板里点「所属封装」/ 封装列表点一行：选中 + 画布跳过去 + 高亮 */
    const onSelectRelated = useCallback(
        (item: unknown) => {
            setSelectedItem(item);
            setTab("props");
            focusItem(item);
        },
        [focusItem],
    );

    const onCanvasReady = useCallback((live: unknown | null) => {
        setViewer(live as BoardViewerLike | null);
    }, []);

    /**
     * 层可见性控制器：PCB 画布的拾取函数开头就是
     * `if (!layer_visibility_ctrl) return []`，所以这个控制器必须一直挂着。
     *
     * 它原先由 PcbLeftPanel 在挂载时注册、卸载时置空，而选中图元会自动把抽屉
     * 切到「属性」，面板一卸载，之后点什么都命中不到（选中的 via、footprint 全
     * 点不中）。现在挂在这里，生命周期跟 viewer 走；数据直接读 viewer 自己的
     * 层集合，不依赖任何面板的 React 状态。
     */
    useEffect(() => {
        // 只有 PCB 需要这个控制器；原理图那边也没有 focus_net 这套逻辑
        if (viewer === null || kind !== "pcb") return;
        const live = viewer;
        const ctrl = {
            clear_highlight() {
                if (live.layers.is_any_layer_highlighted())
                    live.layers.highlight(null);
            },
            get visibilities(): Map<string, boolean> {
                const map = new Map<string, boolean>();
                for (const layer of live.layers.in_ui_order())
                    map.set(layer.name, layer.visible);
                return map;
            },
        };
        live.layer_visibility_ctrl = ctrl;
        return () => {
            if (live.layer_visibility_ctrl === ctrl)
                live.layer_visibility_ctrl = undefined;
        };
    }, [kind, viewer]);

    const pcb =
        kind === "pcb"
            ? (data as boardProto.I_KicadPCB | undefined)
            : undefined;
    const canvasData = kind === "schematic" ? page?.document : pcb;
    const status =
        error ??
        (loading
            ? t("ecad.readingTheProject")
            : canvasData === undefined
              ? t("ecad.thereAreNoDrawableItems")
              : "");

    const drawingPath =
        kind === "schematic" && page !== undefined
            ? (Array.from(schematics ?? []).find(
                  ([, sheet]) => sheet === page.document,
              )?.[0] ?? (page.document === document ? filePath : undefined))
            : filePath;

    const tabs: { id: DrawerTab; label: string }[] =
        kind === "schematic"
            ? [
                  { id: "hierarchy", label: t("ecad.hierarchy") },
                  { id: "props", label: t("ecad.properties") },
              ]
            : [
                  { id: "layer", label: t("ecad.layer") },
                  { id: "props", label: t("ecad.properties") },
              ];

    return (
        <div
            className={ECAD_SCOPE_CLASS}
            {...(theme ? { "data-ecad-theme": theme } : {})}
        >
            <style>{ecadStyles}</style>

            <div className="ecad-root-canvas" ref={hostRef}>
                {canvasData !== undefined && (
                    <KicadCanvas
                        theme={theme}
                        crossProbe={crossProbe}
                        // 一个文档一个 canvas：换页/换板时整块换掉 DOM，旧渲染器一定已经被
                        // dispose，不会出现两个 viewer 抢同一块画布、后画的又被旧 dispose 清掉
                        key={`${kind}:${filePath ?? ""}:${page?.sheetPath ?? ""}`}
                        kind={kind}
                        data={canvasData}
                        {...(drawingPath !== undefined &&
                        isAbsolutePath(drawingPath)
                            ? { filePath: drawingPath }
                            : {})}
                        {...(kind === "schematic" && page !== undefined
                            ? { sheetPath: page.sheetPath }
                            : {})}
                        {...(kind === "schematic"
                            ? {
                                  onSheetChange,
                                  onProbeSheets: setProbeSheets,
                                  ...(filePath && isAbsolutePath(filePath)
                                      ? { rootFilePath: filePath }
                                      : {}),
                              }
                            : {})}
                        onSelect={onCanvasSelect}
                        onMultiSelect={onCanvasMultiSelect}
                        onReady={onCanvasReady}
                    />
                )}

                {kind === "schematic" &&
                    crossProbe &&
                    matchedPages.length > 0 && (
                        <div
                            className="ecad-probe-pages"
                            role="group"
                            aria-label={t("ecad.selectedFootprintsByPage")}>
                            {matchedPages.map((node) => (
                                <button
                                    key={node.sheetPath}
                                    type="button"
                                    title={node.name}
                                    aria-current={
                                        node.sheetPath === page?.sheetPath
                                            ? "page"
                                            : undefined
                                    }
                                    onClick={() => onSelectNode(node)}>
                                    {node.pageNumber
                                        ? `P${node.pageNumber}`
                                        : node.name}{" "}
                                    · {probeSheets.get(node.sheetPath)}
                                </button>
                            ))}
                        </div>
                    )}

                {candidates !== null && (
                    <div
                        className="ecad-candidates"
                        role="listbox"
                        aria-label={t("ecad.overlappingItems2")}
                        style={{ left: candidates.x, top: candidates.y }}>
                        <div className="ecad-candidates-head">
                            {t("ecad.thereAre")} {candidates.items.length}{" "}
                            {t("ecad.overlappingItems")}
                        </div>
                        {candidates.items.map((candidate, index) => {
                            const info = candidateInfo(candidate);
                            return (
                                <button
                                    key={`${info.kind}:${info.name}:${index}`}
                                    type="button"
                                    role="option"
                                    aria-selected={false}
                                    className="ecad-candidate"
                                    onClick={() => chooseCandidate(candidate)}>
                                    <span className="ecad-candidate-kind">
                                        {info.kind}
                                    </span>
                                    <span className="ecad-candidate-name">
                                        {info.name}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
                {status !== "" && (
                    <div
                        className={
                            error !== undefined
                                ? "ecad-status is-error"
                                : "ecad-status"
                        }
                        role="status">
                        {status}
                    </div>
                )}

                {/* 抽屉收起时，把手是唯一入口；展开后把手移进抽屉标题栏，避免压住内容 */}
                {!drawerOpen && (
                    <button
                        type="button"
                        className="home-button ecad-drawer-toggle"
                        onClick={() => setDrawerOpen(true)}
                        title={t("ecad.expandPanel")}>
                        <span aria-hidden className="home-button-chevron">
                            ›
                        </span>
                        <span className="home-button-label">
                            {kind === "schematic"
                                ? t("ecad.hierarchy")
                                : t("ecad.layer")}
                        </span>
                    </button>
                )}
            </div>

            {drawerOpen && (
                <aside
                    className="ecad-drawer"
                    aria-label={t("ecad.ecadPanel")}
                    style={{ width: drawer.width }}>
                    <DrawerResizeHandle drawer={drawer} />
                    <header className="ecad-drawer-head">
                        <button
                            type="button"
                            className="ecad-drawer-collapse"
                            onClick={() => setDrawerOpen(false)}
                            title={t("ecad.collapsePanel")}>
                            <span aria-hidden>‹</span>
                        </button>
                        <span className="ecad-drawer-title">
                            {kind === "schematic" ? t("ecad.schematic") : "PCB"}
                        </span>
                    </header>

                    <div className="pcb-panel-tabs" role="tablist">
                        {tabs.map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                role="tab"
                                aria-selected={tab === item.id}
                                className="pcb-panel-tab"
                                data-active={tab === item.id}
                                onClick={() => setTab(item.id)}>
                                {item.label}
                            </button>
                        ))}
                    </div>

                    <div
                        className="ecad-drawer-body"
                        data-flush={tab === "layer" || tab === "props"}>
                        {tab === "hierarchy" && (
                            <>
                                {hierarchy.length > 0 ? (
                                    <HierarchyTree
                                        nodes={hierarchy}
                                        activePath={page?.sheetPath}
                                        onSelect={onSelectNode}
                                    />
                                ) : (
                                    <div className="tree-empty">
                                        {t("ecad.thisProjectHasNoHierarchy")}
                                    </div>
                                )}
                            </>
                        )}

                        {tab === "layer" && (
                            <PcbLeftPanel
                                viewer={viewer}
                                nets={pcb?.nets ?? []}
                            />
                        )}

                        {tab === "props" && (
                            <PropertiesPanel
                                selectedItem={selectedItem}
                                {...(kind === "schematic" && page !== undefined
                                    ? { sheetPath: page.sheetPath }
                                    : {})}
                                viewer={viewer}
                                onSelectRelated={onSelectRelated}
                            />
                        )}
                    </div>
                </aside>
            )}
        </div>
    );
}
