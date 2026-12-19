/**
 * Reusable PCB layer, object visibility and network controls.
 * Operates on the supplied viewer instance; no cross-tab state is shared.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "./i18n";
import { useLocale } from "./use-locale";

import type { boardProto } from "@huaqiu/kicad-sexpr-parser";

import {
    applyNetFilter,
    currentNetFilter,
    subscribeNetFilter,
} from "./net-filter";

/** viewer 内部 Color 对象的最小结构 */
interface ViewerColorLike {
    to_css(): string;
}

/** viewer 内部 ViewLayer 的最小结构 */
export interface ViewerLayerLike {
    name: string;
    visible: boolean;
    opacity: number;
    color: ViewerColorLike;
}

/** viewer 内部 LayerSet 的最小结构 */
export interface LayerSetLike {
    by_name(name: string): ViewerLayerLike | undefined;
    in_ui_order(): Iterable<ViewerLayerLike>;
    highlight(layer: string | null): void;
    is_any_layer_highlighted(): boolean;
}

/** viewer 的层可见性控制器（原项目由 layers 面板提供） */
interface LayerVisibilityCtrlLike {
    clear_highlight(): void;
    readonly visibilities: Map<string, boolean>;
}

/** BoardViewer 的最小结构（dist 未导出类型，这里按运行时能力声明） */
export interface BoardViewerLike {
    layers: LayerSetLike;
    /** 画笔：清掉选区高亮图层（selection_bg / fg / mask） */
    painter?: { clear_interactive?: () => void };
    /** 视口：`camera.bbox` 接受渲染器自己的 BBox 实例，用来平移/缩放到某个图元 */
    viewport?: { camera: { bbox: unknown } };
    /** 高亮一个封装（渲染器内部把它画进 selection_mask 图层） */
    highlight_fp?: (fp: unknown) => void;
    track_opacity: number;
    via_opacity: number;
    pad_opacity: number;
    zone_opacity: number;
    set_highlighted_track(value: boolean): void;
    focus_net(num: number): void;
    draw(): void;
    layer_visibility_ctrl?: LayerVisibilityCtrlLike;
}

type Tab = "layers" | "objects" | "nets";

interface LayerRow {
    name: string;
    color: string;
    visible: boolean;
}

/** 生成封装文字虚拟层时使用的物理层（与 LayerSet.ObjLayerNames 一致） */
const OBJ_LAYER_NAMES = ["F.Fab", "B.Fab", "F.SilkS", "B.SilkS"];

/** 与 LayerSet.virtual_layer_for 一致 */
const virtualLayerName = (physical: string, virtual: string) =>
    `:${physical}:${virtual}`;

/** 层预设，匹配规则与原 layers-panel 的 presets 完全一致 */
const PRESETS: {
    name: string;
    label: string;
    match: (layerName: string) => boolean;
}[] = [
    {
        name: "front",
        label: "Front",
        match: (name) => name.startsWith("F.") || name === "Edge.Cuts",
    },
    {
        name: "back",
        label: "Back",
        match: (name) => name.startsWith("B.") || name === "Edge.Cuts",
    },
    {
        name: "copper",
        label: "Copper",
        match: (name) => name.includes(".Cu") || name === "Edge.Cuts",
    },
    {
        name: "outer-copper",
        label: "Outer copper",
        match: (name) =>
            name === "F.Cu" || name === "B.Cu" || name === "Edge.Cuts",
    },
    {
        name: "inner-copper",
        label: "Inner copper",
        match: (name) =>
            (name.includes(".Cu") && name !== "F.Cu" && name !== "B.Cu") ||
            name === "Edge.Cuts",
    },
    {
        name: "drawings",
        label: "Drawings",
        match: (name) =>
            !name.includes(".Cu") &&
            !name.includes(".Mask") &&
            !name.includes(".Paste") &&
            !name.includes(".Adhes"),
    },
];

const TABS: { id: Tab; label: string }[] = [
    { id: "layers", label: t("ecad.layer") },
    { id: "objects", label: t("ecad.objects") },
    { id: "nets", label: t("ecad.nets") },
];

const ZONE_DEFAULT_OPACITY = 0.6;

export interface PcbLeftPanelProps {
    viewer: BoardViewerLike | null;
    nets: readonly boardProto.I_Net[];
}

export function PcbLeftPanel({ viewer, nets }: PcbLeftPanelProps) {
    useLocale();
    const [tab, setTab] = useState<Tab>("layers");

    // Layers
    const [layers, setLayers] = useState<LayerRow[]>([]);
    const [activePreset, setActivePreset] = useState<string | null>(null);
    const [highlighted, setHighlighted] = useState<string | null>(null);

    // Objects
    const [opacity, setOpacity] = useState({
        tracks: 1,
        vias: 1,
        pads: 1,
        zones: ZONE_DEFAULT_OPACITY,
    });
    const [highlightTrack, setHighlightTrack] = useState(true);
    const [textVisible, setTextVisible] = useState({
        reference: true,
        value: true,
        footprintText: true,
        hiddenText: false,
    });

    // Nets
    const [netFilter, setNetFilter] = useState("");
    const [activeNet, setActiveNet] = useState<number | null>(null);

    /**
     * 高亮状态以画布为准。
     *
     * 取消高亮有四条路：再点一次同一行、点画布空白处、双击别的图元、面板卸载。
     * 前面三条都发生在画布／渲染器那一侧，面板拿不到，所以统一订阅
     * `net-filter` 的变更，把当前网络号同步回行状态。
     */
    useEffect(() => {
        setActiveNet(currentNetFilter(viewer));
        return subscribeNetFilter(viewer, setActiveNet);
    }, [viewer]);

    /**
     * 撤掉网络过滤（`filter_net` 置空 + 重画一遍，见 `net-filter.ts`）。
     *
     * 这里不动任何层的可见性——渲染器的 `focus_net()` 才会隐藏全部层，而它一旦
     * 隐藏就没有可靠的还原路径（点一次画布就永久黑掉）。我们自己只改画笔状态。
     */
    const clearNet = useCallback((): void => {
        if (!viewer) return;
        applyNetFilter(viewer, null);
    }, [viewer]);

    /** 改层/改对象之前先把网络过滤撤掉，避免面板状态和画面各说各话 */
    const dropNetFilter = useCallback((): void => {
        if (activeNet === null) return;
        clearNet();
    }, [activeNet, clearNet]);

    // 面板卸载（切到「属性」、关抽屉、换板）时把画布恢复成全彩
    const unmountViewer = useRef(viewer);
    unmountViewer.current = viewer;
    useEffect(() => {
        return () => {
            applyNetFilter(unmountViewer.current, null);
        };
    }, []);

    /** 从 viewer 读取层列表（含颜色 / 可见性） */
    const refreshLayers = useCallback(() => {
        if (!viewer) {
            setLayers([]);
            return;
        }
        setLayers(
            Array.from(viewer.layers.in_ui_order()).map((layer) => ({
                name: layer.name,
                color: layer.color?.to_css?.() ?? "#888",
                visible: layer.visible,
            })),
        );
    }, [viewer]);

    useEffect(() => {
        refreshLayers();
        setHighlighted(null);
        setActivePreset(null);
    }, [refreshLayers]);

    /**
     * 层可见性控制器**不在这里注册**。
     *
     * 它曾经在这里：挂载时 `viewer.layer_visibility_ctrl = ctrl`，卸载时置回
     * `undefined`。但选中图元会自动把抽屉切到「属性」，本面板随之卸载，
     * 而 PCB 画布的拾取函数开头就是 `if (!layer_visibility_ctrl) return []`——
     * 于是「选了一个 via 之后，再也没法选中任何东西」。
     * 现在由 EcadWorkspace 在 viewer 就绪时注册一次，跟 viewer 同生命周期。
     */

    // 同步封装文字虚拟层的初始可见性（viewer 里已有默认值，这里只是读回来）
    useEffect(() => {
        if (!viewer) return;
        const anyVisible = (virtual: string): boolean =>
            OBJ_LAYER_NAMES.some((physical) => {
                const layer = viewer.layers.by_name(
                    virtualLayerName(physical, virtual),
                );
                return layer !== undefined && layer.opacity !== 0;
            });

        const reference = anyVisible("fp_ref");
        const value = anyVisible("fp_value");
        setTextVisible({
            reference,
            value,
            footprintText: reference || value,
            hiddenText: anyVisible("hidden_text"),
        });
    }, [viewer]);

    // ========== Layers 交互 ==========

    const toggleLayerVisibility = (name: string): void => {
        if (!viewer) return;
        dropNetFilter();
        const layer = viewer.layers.by_name(name);
        if (!layer) return;
        layer.visible = !layer.visible;
        setActivePreset(null);
        viewer.draw();
        refreshLayers();
    };

    /** 点层行 = 高亮该层（再点一次取消），与原项目一致 */
    const selectLayer = (name: string): void => {
        if (!viewer) return;
        dropNetFilter();
        const layer = viewer.layers.by_name(name);
        if (!layer) return;

        if (highlighted === name) {
            viewer.layers.highlight(null);
            setHighlighted(null);
        } else {
            layer.visible = true;
            viewer.layers.highlight(name);
            setHighlighted(name);
        }
        setActivePreset(null);
        viewer.draw();
        refreshLayers();
    };

    const toggleAllLayers = (): void => {
        if (!viewer) return;
        dropNetFilter();
        const all = Array.from(viewer.layers.in_ui_order());
        const anyVisible = all.some((layer) => layer.visible);
        for (const layer of all) layer.visible = !anyVisible;
        setActivePreset(null);
        viewer.draw();
        refreshLayers();
    };

    const applyPreset = (preset: (typeof PRESETS)[number]): void => {
        if (!viewer) return;
        dropNetFilter();
        for (const layer of viewer.layers.in_ui_order())
            layer.visible = preset.match(layer.name);
        setActivePreset(preset.name);
        viewer.draw();
        refreshLayers();
    };

    // ========== Objects 交互 ==========

    const applyOpacity = (key: keyof typeof opacity, value: number): void => {
        if (!viewer) return;
        switch (key) {
            case "tracks":
                viewer.track_opacity = value;
                break;
            case "vias":
                viewer.via_opacity = value;
                break;
            case "pads":
                viewer.pad_opacity = value;
                break;
            case "zones":
                viewer.zone_opacity = value;
                break;
        }
        setOpacity((previous) => ({ ...previous, [key]: value }));
    };

    const setVirtualOpacity = (virtual: string, visible: boolean): void => {
        if (!viewer) return;
        for (const physical of OBJ_LAYER_NAMES) {
            const layer = viewer.layers.by_name(
                virtualLayerName(physical, virtual),
            );
            if (layer) layer.opacity = visible ? 1 : 0;
        }
        viewer.draw();
    };

    const toggleText = (which: keyof typeof textVisible): void => {
        if (!viewer) return;
        const next = !textVisible[which];
        switch (which) {
            case "reference":
                setVirtualOpacity("fp_ref", next);
                setTextVisible((previous) => ({
                    ...previous,
                    reference: next,
                }));
                break;
            case "value":
                setVirtualOpacity("fp_value", next);
                setTextVisible((previous) => ({ ...previous, value: next }));
                break;
            case "footprintText":
                // 总开关：同时切换 Reference / Value
                setVirtualOpacity("fp_ref", next);
                setVirtualOpacity("fp_value", next);
                setTextVisible((previous) => ({
                    ...previous,
                    footprintText: next,
                    reference: next,
                    value: next,
                }));
                break;
            case "hiddenText":
                setVirtualOpacity("hidden_text", next);
                setTextVisible((previous) => ({
                    ...previous,
                    hiddenText: next,
                }));
                break;
        }
    };

    // ========== Nets 交互 ==========

    const filteredNets = useMemo(() => {
        const keyword = netFilter.trim().toLowerCase();
        if (keyword === "") return nets;
        return nets.filter((net) =>
            `${net.number} ${net.name}`.toLowerCase().includes(keyword),
        );
    }, [nets, netFilter]);

    /**
     * 点网络 = 只留这个网络的彩色高亮、其余图元变灰（画笔按 `filter_net` 上色，
     * 见 `net-filter.ts`）。**不隐藏任何层、不动相机**，所以画布始终可点、可拾取，
     * 视图也不会因为点了一行而跳走；再点同一个网络取消。
     */
    const selectNet = (number: number): void => {
        if (!viewer || !number) return;
        if (activeNet === number) {
            clearNet();
            return;
        }
        // 设过滤会重画整板，顺手把选区高亮和层高亮都收掉
        setHighlighted(null);
        applyNetFilter(viewer, number);
    };

    return (
        <div className="pcb-panel">
            <div className="pcb-panel-tabs" role="tablist">
                {TABS.map((item) => (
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

            {tab === "layers" && (
                <div className="pcb-panel-content">
                    <div className="pcb-panel-toolbar">
                        <button
                            type="button"
                            className="pcb-panel-link"
                            onClick={toggleAllLayers}>
                            {t("ecad.showHideAll")}
                        </button>
                    </div>
                    <div className="pcb-panel-scroll">
                        {layers.map((row) => (
                            <div
                                key={row.name}
                                className="pcb-panel-row"
                                data-visible={row.visible}
                                data-active={highlighted === row.name}
                                onClick={() => selectLayer(row.name)}>
                                <span
                                    className="pcb-panel-swatch"
                                    style={{ background: row.color }}
                                />
                                <span className="pcb-panel-name">
                                    {row.name}
                                </span>
                                <button
                                    type="button"
                                    className="pcb-panel-eye"
                                    title={t(
                                        row.visible
                                            ? "common.hideThisLayer"
                                            : "common.showThisLayer",
                                    )}
                                    aria-label={t(
                                        row.visible
                                            ? "common.hideThisLayer"
                                            : "common.showThisLayer",
                                    )}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        toggleLayerVisibility(row.name);
                                    }}>
                                    <EyeIcon visible={row.visible} />
                                </button>
                            </div>
                        ))}

                        <div className="pcb-panel-presets">
                            {PRESETS.map((preset) => (
                                <div
                                    key={preset.name}
                                    className="pcb-panel-row"
                                    data-visible={activePreset === preset.name}
                                    onClick={() => applyPreset(preset)}>
                                    <span className="pcb-panel-name">
                                        {preset.label}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {tab === "objects" && (
                <div className="pcb-panel-scroll">
                    {(
                        [
                            ["tracks", t("ecad.track")],
                            ["vias", t("ecad.via")],
                            ["pads", t("ecad.pad")],
                            ["zones", t("ecad.zone")],
                        ] as const
                    ).map(([key, label]) => (
                        <label key={key} className="pcb-panel-slider">
                            <span>{label}</span>
                            <input
                                className="pcb-panel-range"
                                type="range"
                                min={0}
                                max={1}
                                step={0.01}
                                value={opacity[key]}
                                onChange={(event) =>
                                    applyOpacity(
                                        key,
                                        Number(event.target.value),
                                    )
                                }
                            />
                        </label>
                    ))}

                    <label className="pcb-panel-check">
                        <input
                            type="checkbox"
                            checked={highlightTrack}
                            onChange={(event) => {
                                setHighlightTrack(event.target.checked);
                                viewer?.set_highlighted_track(
                                    event.target.checked,
                                );
                            }}
                        />
                        <span>{t("ecad.highlightTracks")}</span>
                    </label>

                    {(
                        [
                            ["reference", t("bom.ref")],
                            ["value", t("ecad.value")],
                            ["footprintText", t("ecad.footprintText")],
                            ["hiddenText", t("ecad.hiddenText")],
                        ] as const
                    ).map(([key, label]) => (
                        <div
                            key={key}
                            className="pcb-panel-row"
                            data-visible={textVisible[key]}
                            onClick={() => toggleText(key)}>
                            <span className="pcb-panel-name">{label}</span>
                            <button
                                type="button"
                                className="pcb-panel-eye"
                                title={t(
                                    textVisible[key]
                                        ? "common.hide"
                                        : "common.show",
                                )}
                                aria-label={t(
                                    textVisible[key]
                                        ? "common.hide"
                                        : "common.show",
                                )}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    toggleText(key);
                                }}>
                                <EyeIcon visible={textVisible[key]} />
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {tab === "nets" && (
                <div className="pcb-panel-content">
                    <input
                        className="pcb-panel-filter"
                        type="search"
                        placeholder={t("ecad.filterNets")}
                        value={netFilter}
                        onChange={(event) => setNetFilter(event.target.value)}
                    />
                    {activeNet !== null && (
                        <div className="pcb-panel-netactive">
                            <span className="pcb-panel-netactive-label">
                                {t("ecad.highlighted")}
                                {nets.find((net) => net.number === activeNet)
                                    ?.name ?? `#${activeNet}`}
                            </span>
                            <button
                                type="button"
                                className="pcb-panel-netactive-clear"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    clearNet();
                                }}>
                                {t("ecad.clearHighlight")}
                            </button>
                        </div>
                    )}
                    <div className="pcb-panel-scroll">
                        {filteredNets.map((net) => (
                            <div
                                key={net.number}
                                className="pcb-panel-row"
                                data-active={activeNet === net.number}
                                data-visible={net.number !== 0}
                                onClick={(event) => {
                                    // 阻止冒泡到 document：viewer 在 document 上监听 click 以撤销网络高亮
                                    event.stopPropagation();
                                    selectNet(net.number);
                                }}>
                                <span className="pcb-panel-netnumber">
                                    {net.number}
                                </span>
                                <span className="pcb-panel-name">
                                    {net.name}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

/** 与原项目 svg:visibility / svg:visibility_off 对应的眼睛图标 */
function EyeIcon({ visible }: { visible: boolean }) {
    return (
        <svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden>
            <path
                d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"
                opacity={visible ? 1 : 0.35}
            />
            <circle cx="12" cy="12" r="3" opacity={visible ? 1 : 0.35} />
            {!visible && <line x1="2" y1="22" x2="22" y2="2" />}
        </svg>
    );
}
