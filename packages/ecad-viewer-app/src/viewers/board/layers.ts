/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { Color } from "../../base/color";
import { is_string } from "../../base/types";
import { KicadPCB, type BoardTheme } from "../../kicad";
import { locked_shadow_color } from "./locked-shadow";
import {
    ViewLayerNames as BaseLayerNames,
    ViewLayerSet as BaseLayerSet,
    ViewLayer,
    type VisibilityType,
} from "../base/view-layers";
export { ViewLayer };

/** Board view layer names
 *
 * There are view layers that correspond to respective board layers, but
 * there are also several graphical layers that are "virtual", such as layers
 * for drill holes and such.
 */
export enum LayerNames {
    // KiCad's GAL layer order places LAYER_PAD_NETNAMES above
    // LAYER_LOCKED_ITEM_SHADOW, pad holes and copper layers, so through-hole
    // pad labels remain readable over the dark drill opening.
    pad_numbers = ":Pad:Numbers",
    pad_netnames = ":Pad:NetNames",
    via_netnames = ":Via:NetNames",
    // Drawn above physical board layers (KiCad's LAYER_LOCKED_ITEM_SHADOW).
    locked_item_shadow = ":LockedItemShadow",
    dwgs_user = "Dwgs.User",
    cmts_user = "Cmts.User",
    eco1_user = "Eco1.User",
    eco2_user = "Eco2.User",
    edge_cuts = "Edge.Cuts",
    margin = "Margin",
    user_1 = "User.1",
    user_2 = "User.2",
    user_3 = "User.3",
    user_4 = "User.4",
    user_5 = "User.5",
    user_6 = "User.6",
    user_7 = "User.7",
    user_8 = "User.8",
    user_9 = "User.9",
    anchors = ":Anchors",
    non_plated_holes = ":NonPlatedHoles",
    via_holes = ":Via:Holes",
    pad_holes = ":Pad:Holes",
    pad_holewalls = ":Pad:HoleWalls",
    via_holewalls = ":Via:HoleWalls",
    // pads_front = ":Pads:Front",
    f_cu = "F.Cu",
    f_mask = "F.Mask",
    f_silks = "F.SilkS",
    f_adhes = "F.Adhes",
    f_paste = "F.Paste",
    f_crtyd = "F.CrtYd",
    f_fab = "F.Fab",
    in1_cu = "In1.Cu",
    in2_cu = "In2.Cu",
    in3_cu = "In3.Cu",
    in4_cu = "In4.Cu",
    in5_cu = "In5.Cu",
    in6_cu = "In6.Cu",
    in7_cu = "In7.Cu",
    in8_cu = "In8.Cu",
    in9_cu = "In9.Cu",
    in10_cu = "In10.Cu",
    in11_cu = "In11.Cu",
    in12_cu = "In12.Cu",
    in13_cu = "In13.Cu",
    in14_cu = "In14.Cu",
    in15_cu = "In15.Cu",
    in16_cu = "In16.Cu",
    in17_cu = "In17.Cu",
    in18_cu = "In18.Cu",
    in19_cu = "In19.Cu",
    in20_cu = "In20.Cu",
    in21_cu = "In21.Cu",
    in22_cu = "In22.Cu",
    in23_cu = "In23.Cu",
    in24_cu = "In24.Cu",
    in25_cu = "In25.Cu",
    in26_cu = "In26.Cu",
    in27_cu = "In27.Cu",
    in28_cu = "In28.Cu",
    in29_cu = "In29.Cu",
    in30_cu = "In30.Cu",
    // pads_back = ":Pads:Back",
    b_cu = "B.Cu",
    b_mask = "B.Mask",
    b_silks = "B.SilkS",
    b_adhes = "B.Adhes",
    b_paste = "B.Paste",
    b_crtyd = "B.CrtYd",
    b_fab = "B.Fab",
    drawing_sheet = BaseLayerNames.drawing_sheet,
    board_outline_area = ":BoardOutlineArea",
    grid = BaseLayerNames.grid,
}

export const HoleLayerNames = [
    LayerNames.non_plated_holes,
    LayerNames.via_holes,
    LayerNames.pad_holes,
    LayerNames.pad_holewalls,
    LayerNames.via_holewalls,
];

export const CopperLayerNames = [
    LayerNames.f_cu,
    LayerNames.in1_cu,
    LayerNames.in2_cu,
    LayerNames.in3_cu,
    LayerNames.in4_cu,
    LayerNames.in5_cu,
    LayerNames.in6_cu,
    LayerNames.in7_cu,
    LayerNames.in8_cu,
    LayerNames.in9_cu,
    LayerNames.in10_cu,
    LayerNames.in11_cu,
    LayerNames.in12_cu,
    LayerNames.in13_cu,
    LayerNames.in14_cu,
    LayerNames.in15_cu,
    LayerNames.in16_cu,
    LayerNames.in17_cu,
    LayerNames.in18_cu,
    LayerNames.in19_cu,
    LayerNames.in20_cu,
    LayerNames.in21_cu,
    LayerNames.in22_cu,
    LayerNames.in23_cu,
    LayerNames.in24_cu,
    LayerNames.in25_cu,
    LayerNames.in26_cu,
    LayerNames.in27_cu,
    LayerNames.in28_cu,
    LayerNames.in29_cu,
    LayerNames.in30_cu,
    LayerNames.b_cu,
];

export enum CopperVirtualLayerNames {
    bb_via_holes = "BBViaHoles",
    bb_via_hole_walls = "BBViaHoleWalls",
    via_copper = "ViaCopper",
    zones = "Zones",
    pads = "Pads",
    pad_clearance = "PadClearance",
    pad_numbers = "PadNumbers",
    pad_netnames = "PadNetNames",
    track_netnames = "TrackNetNames",
}

export const ObjLayerNames = [
    LayerNames.f_fab,
    LayerNames.b_fab,
    LayerNames.f_silks,
    LayerNames.b_silks,
];

const ObjLayerNamesSet = new Set(ObjLayerNames);

export enum FabVirtualLayerNames {
    hidden_text = "hidden_text",
    fp_value = "fp_value",
    fp_ref = "fp_ref",
}

export function virtual_layer_for(
    physical_layer: string,
    virtual_name: string,
) {
    return `:${physical_layer}:${virtual_name}`;
}

/** KiCad LOD thresholds: track net names need scale > 4mm / width. */
export const TRACK_NETNAME_LOD_MM = 4.0;
/** KiCad LOD thresholds: via net names need scale > 15mm / via size. */
export const VIA_NETNAME_LOD_MM = 15.0;

/**
 * KiCad compares the LOD threshold against VIEW::m_scale (the GAL zoom
 * factor), where 1.0 maps to ScreenDPI / 25.4 pixels per mm.
 * KiCad's default ScreenDPI is 91 (common/advanced_config.cpp:341).
 * ecad-viewer's camera.zoom is already screen pixels per millimetre.
 */
export const KICAD_SCREEN_DPI = 91;
export const KICAD_ZOOM_TO_PX_PER_MM = KICAD_SCREEN_DPI / 25.4;

export function normalize_netname_size(value: number): number {
    return Math.round(value * 10000) / 10000;
}

export function track_netname_layer_for(
    copper_layer: string,
    width: number,
): string {
    return virtual_layer_for(
        copper_layer,
        `${CopperVirtualLayerNames.track_netnames}:${normalize_netname_size(width)}`,
    );
}

export function via_netname_layer_for(size: number): string {
    return `${LayerNames.via_netnames}:${normalize_netname_size(size)}`;
}

export function is_track_netname_layer(layer_name: string): boolean {
    return layer_name.includes(`:${CopperVirtualLayerNames.track_netnames}:`);
}

export function is_via_netname_layer(layer_name: string): boolean {
    return layer_name.startsWith(`${LayerNames.via_netnames}:`);
}

function is_virtual(name: string) {
    return name.startsWith(":");
}

function is_virtual_for(physical_layer: string, layer_name: string) {
    return (
        is_virtual(layer_name) && layer_name.startsWith(`:${physical_layer}:`)
    );
}

function is_copper(name: string) {
    return name.endsWith(".Cu");
}

export function* copper_layers_between(
    start_layer_name: string,
    end_layer_name: string,
) {
    let found_start = false;
    for (const layer_name of CopperLayerNames) {
        if (layer_name == start_layer_name) {
            found_start = true;
        }
        if (found_start) {
            yield layer_name;
        }
        if (layer_name == end_layer_name) {
            return;
        }
    }
}

/**
 * Board view layer set
 */
export class LayerSet extends BaseLayerSet {
    /**
     * Display aid mirroring KiCad's "Show pad clearance" option.
     */
    public show_pad_clearance = true;

    /** Display aids mirroring KiCad's pad number / net name display options. */
    public show_pad_numbers = true;
    public show_pad_net_names = true;
    public show_track_net_names = true;

    /** Current camera scale in screen pixels per millimetre, updated per draw. */
    public camera_zoom = 0;

    /**
     * Create a new LayerSet
     */
    constructor(
        board: KicadPCB,
        public theme: BoardTheme,
    ) {
        super();

        const board_layers = new Map();

        for (const l of board.layers) {
            board_layers.set(l.canonical_name, l);
        }

        for (const layer_name of Object.values(LayerNames)) {
            // Skip physical layers that aren't present on the board.
            if (!is_virtual(layer_name) && !board_layers.has(layer_name)) {
                continue;
            }

            let visible: VisibilityType = true;
            let interactive = false;

            // Vias share LAYER_VIA_NETNAMES in KiCad, but each via width has
            // its own LOD threshold, so create one virtual layer per size.
            if (layer_name === LayerNames.via_netnames) {
                const via_sizes = new Set<number>();
                for (const via of board.vias ?? []) {
                    if (via.net > 0 && via.size > 0) {
                        via_sizes.add(normalize_netname_size(via.size));
                    }
                }
                for (const size of via_sizes) {
                    const via_layer_name = via_netname_layer_for(size);
                    this.add(
                        new ViewLayer(
                            this,
                            via_layer_name,
                            () =>
                                this.show_track_net_names &&
                                this.is_any_copper_layer_visible() &&
                                this.camera_zoom >
                                    (VIA_NETNAME_LOD_MM *
                                        KICAD_ZOOM_TO_PX_PER_MM) /
                                        size,
                            false,
                            this.color_for(via_layer_name),
                        ),
                    );
                }
                continue;
            }

            // These virtual layers require at least one visible copper layer to be shown.
            if (HoleLayerNames.includes(layer_name)) {
                visible = () => this.is_any_copper_layer_visible();
                interactive = true;
            }

            if (layer_name === LayerNames.pad_numbers) {
                visible = () =>
                    this.show_pad_numbers && this.is_any_copper_layer_visible();
            }

            if (layer_name === LayerNames.pad_netnames) {
                visible = () =>
                    this.show_pad_net_names &&
                    this.is_any_copper_layer_visible();
            }

            // Pad layers require that the front or back layer is visible.
            // if (layer_name == LayerNames.pads_front) {
            //     visible = () => true;
            //     interactive = true;
            // }
            // if (layer_name == LayerNames.pads_back) {
            //     visible = () => true;
            //     interactive = true;
            // }

            // Copper layers require additional virual layers for zones and
            // blind/buried vias. Those are generated here.
            // Zone virtual layers for copper layers require that the referenced
            // copper layer is visible.
            if (is_copper(layer_name)) {
                interactive = true;

                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.bb_via_holes,
                        ),
                        () => this.by_name(layer_name)!.visible,
                        false,
                        this.color_for(LayerNames.via_holes),
                    ),
                );
                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.bb_via_hole_walls,
                        ),
                        () => this.by_name(layer_name)!.visible,
                        false,
                        this.color_for(LayerNames.via_holewalls),
                    ),
                );
                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.zones,
                        ),
                        () => this.by_name(layer_name)!.visible,
                        false,
                        this.color_for(layer_name),
                    ),
                );
                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.pad_numbers,
                        ),
                        () =>
                            this.show_pad_numbers &&
                            this.by_name(layer_name)!.visible,
                        false,
                        this.netname_color_for_copper(layer_name),
                    ),
                );
                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.pad_netnames,
                        ),
                        () =>
                            this.show_pad_net_names &&
                            this.by_name(layer_name)!.visible,
                        false,
                        this.netname_color_for_copper(layer_name),
                    ),
                );

                const track_widths = new Set<number>();
                for (const seg of board.segments ?? []) {
                    if (seg.net > 0 && seg.width > 0 && seg.layer === layer_name) {
                        track_widths.add(normalize_netname_size(seg.width));
                    }
                }
                for (const width of track_widths) {
                    this.add(
                        new ViewLayer(
                            this,
                            track_netname_layer_for(layer_name, width),
                            () =>
                                this.show_track_net_names &&
                                this.by_name(layer_name)!.visible &&
                                this.camera_zoom >
                                    (TRACK_NETNAME_LOD_MM *
                                        KICAD_ZOOM_TO_PX_PER_MM) /
                                        width,
                            false,
                            this.netname_color_for_copper(layer_name),
                        ),
                    );
                }
                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.pads,
                        ),
                        () => this.by_name(layer_name)!.visible,
                        false,
                        this.color_for(layer_name),
                    ),
                );
                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.pad_clearance,
                        ),
                        () =>
                            this.show_pad_clearance &&
                            this.by_name(layer_name)!.visible,
                        false,
                        this.color_for(layer_name),
                    ),
                );
                // KiCad's VIA_COPPER_LAYER_FOR(copper layer): via copper
                // annulus painted in each copper layer's color.
                this.add(
                    new ViewLayer(
                        this,
                        virtual_layer_for(
                            layer_name,
                            CopperVirtualLayerNames.via_copper,
                        ),
                        () => this.by_name(layer_name)!.visible,
                        false,
                        this.color_for(layer_name),
                    ),
                );
            }

            if (ObjLayerNamesSet.has(layer_name)) {
                interactive = true;
                for (const it of [
                    FabVirtualLayerNames.hidden_text,
                    FabVirtualLayerNames.fp_value,
                    FabVirtualLayerNames.fp_ref,
                ])
                    this.add(
                        new ViewLayer(
                            this,
                            virtual_layer_for(layer_name, it),
                            () => this.by_name(layer_name)!.visible,
                            false,
                            this.color_for(layer_name),
                        ),
                    );
            }
            this.add(
                new ViewLayer(
                    this,
                    layer_name,
                    visible,
                    interactive,
                    this.color_for(layer_name),
                ),
            );
        }
    }

    color_for(layer_name: string): Color {
        const color = this.color_for_impl(layer_name);

        if (
            layer_name === LayerNames.locked_item_shadow ||
            layer_name === LayerNames.f_mask ||
            layer_name === LayerNames.b_mask ||
            layer_name === LayerNames.pad_numbers ||
            layer_name === LayerNames.pad_netnames ||
            layer_name === LayerNames.via_netnames ||
            is_via_netname_layer(layer_name)
        ) {
            // Keep the theme's alpha (KiCad uses 0.5 for locked shadow,
            // 0.4 for solder mask layers, and 0.9 for pad labels by default).
            return color;
        }

        if (
            !is_copper(layer_name) &&
            layer_name != LayerNames.board_outline_area
        ) {
            color.a = 0.8;
        }

        return color;
    }

    /** True when the board theme uses a light canvas background. */
    get is_light_background(): boolean {
        return this.theme.background.grayscale.r > 0.5;
    }

    /**
     * Colour for copper-specific netname label layers, matching
     * PCB_PAINTER::LoadColors: light labels on dark copper, dark labels on
     * bright copper. Label contrast adapts to light/dark board themes.
     */
    netname_color_for_copper(layer_name: string): Color {
        const copper = this.color_for(layer_name);
        const brightness =
            copper.r * 0.299 + copper.g * 0.587 + copper.b * 0.114;
        // Softer, slightly grey labels so pad numbers/net names don't
        // overwhelm the copper layer when zoomed out.
        const light = this.is_light_background
            ? new Color(255 / 255, 255 / 255, 255 / 255, 0.75)
            : new Color(204 / 255, 204 / 255, 204 / 255, 0.55);
        const dark = this.is_light_background
            ? new Color(0, 0, 0, 0.75)
            : new Color(0, 0, 0, 0.65);
        return brightness > 0.5 ? dark : light;
    }

    /**
     * Get the theme color for a given layer.
     */
    color_for_impl(layer_name: string): Color {
        if (is_via_netname_layer(layer_name) || layer_name === LayerNames.via_netnames) {
            // KiCad via net names are dark/black rather than white.
            return this.is_light_background
                ? Color.from_css("rgba(30, 30, 30, 0.9)")
                : Color.from_css("rgba(0, 0, 0, 0.9)");
        }

        switch (layer_name) {
            case LayerNames.locked_item_shadow:
                return locked_shadow_color(this.theme);
            case LayerNames.board_outline_area:
                // KiCad's "Board Area Shadow" default color.
                return this.is_light_background
                    ? Color.from_css("rgba(100, 100, 100, 0.18)")
                    : Color.from_css("rgba(100, 100, 100, 0.35)");
            case LayerNames.drawing_sheet:
                return (this.theme["worksheet"] as Color) ?? Color.white;
            case LayerNames.non_plated_holes:
                return (this.theme["non_plated_hole"] as Color) ?? Color.white;
            case LayerNames.via_holes:
                return (this.theme["via_hole"] as Color) ?? Color.white;
            case LayerNames.via_holewalls:
                return (this.theme["via_through"] as Color) ?? Color.white;
            case LayerNames.pad_holes:
                return (this.theme["background"] as Color) ?? Color.white;
            case LayerNames.pad_holewalls:
                return (this.theme["pad_through_hole"] as Color) ?? Color.white;
            case LayerNames.pad_numbers:
            case LayerNames.pad_netnames:
                // Pad labels with reduced opacity, adapted to canvas brightness.
                return this.is_light_background
                    ? Color.from_css("rgba(40, 40, 40, 0.7)")
                    : Color.from_css("rgba(204, 204, 204, 0.55)");
        }

        let name = layer_name;

        name = name.replace(":Zones:", "").replace(".", "_").toLowerCase();

        if (name.endsWith("_cu")) {
            name = name.replace("_cu", "");
            const copper_theme = this.theme.copper;
            return (
                copper_theme[name as keyof typeof copper_theme] ?? Color.white
            );
        }

        type KeyType = keyof Omit<BoardTheme, "copper">;

        return this.theme[name as KeyType] ?? Color.white;
    }

    /**
     * @yields layers that coorespond to board layers that should be
     *      displayed in the layer selection UI
     */
    *in_ui_order() {
        const order = [
            ...CopperLayerNames,
            LayerNames.f_adhes,
            LayerNames.b_adhes,
            LayerNames.f_paste,
            LayerNames.b_paste,
            LayerNames.f_silks,
            LayerNames.b_silks,
            LayerNames.f_mask,
            LayerNames.b_mask,
            LayerNames.dwgs_user,
            LayerNames.cmts_user,
            LayerNames.eco1_user,
            LayerNames.eco2_user,
            LayerNames.edge_cuts,
            LayerNames.margin,
            LayerNames.f_crtyd,
            LayerNames.b_crtyd,
            LayerNames.f_fab,
            LayerNames.b_fab,
            LayerNames.user_1,
            LayerNames.user_2,
            LayerNames.user_3,
            LayerNames.user_4,
            LayerNames.user_5,
            LayerNames.user_6,
            LayerNames.user_7,
            LayerNames.user_8,
            LayerNames.user_9,
        ];

        for (const name of order) {
            const layer: ViewLayer = this.by_name(name as string)!;

            if (layer) {
                yield layer;
            }
        }
    }

    *fp_reference_txt_layers() {
        for (const copper_name of ObjLayerNames) {
            const layer = this.by_name(
                virtual_layer_for(copper_name, FabVirtualLayerNames.fp_ref),
            );
            if (layer) {
                yield layer;
            }
        }
    }

    is_fp_reference_txt_layers_visible() {
        for (const layer of this.fp_reference_txt_layers()) {
            if (layer.opacity !== 0) return true;
        }
        return false;
    }

    *fp_value_txt_layers() {
        for (const copper_name of ObjLayerNames) {
            const layer = this.by_name(
                virtual_layer_for(copper_name, FabVirtualLayerNames.fp_value),
            );
            if (layer) {
                yield layer;
            }
        }
    }

    is_fp_value_txt_layers_visible() {
        for (const layer of this.fp_value_txt_layers()) {
            if (layer.opacity !== 0) return true;
        }
        return false;
    }

    *fp_txt_layers() {
        for (const obj of [
            FabVirtualLayerNames.fp_ref,
            FabVirtualLayerNames.fp_value,
        ])
            for (const copper_name of ObjLayerNames) {
                const layer = this.by_name(virtual_layer_for(copper_name, obj));
                if (layer) {
                    yield layer;
                }
            }
    }

    is_fp_txt_layers_visible() {
        for (const layer of this.fp_txt_layers()) {
            if (layer.opacity !== 0) return true;
        }
        return false;
    }

    *hidden_txt_layers() {
        for (const copper_name of ObjLayerNames) {
            const layer = this.by_name(
                virtual_layer_for(
                    copper_name,
                    FabVirtualLayerNames.hidden_text,
                ),
            );
            if (layer) {
                yield layer;
            }
        }
    }

    is_hidden_txt_layers_visible() {
        for (const layer of this.hidden_txt_layers()) {
            if (layer.opacity !== 0) return true;
        }
        return false;
    }

    *copper_layers() {
        for (const name of CopperLayerNames) {
            const layer = this.by_name(name);
            if (layer) {
                yield layer;
            }
        }
    }

    *via_layers() {
        yield this.by_name(LayerNames.via_holes)!;
        yield this.by_name(LayerNames.via_holewalls)!;

        for (const copper_name of CopperLayerNames) {
            for (const virtual_name of [
                CopperVirtualLayerNames.bb_via_hole_walls,
                CopperVirtualLayerNames.bb_via_holes,
                CopperVirtualLayerNames.via_copper,
            ]) {
                const layer = this.by_name(
                    virtual_layer_for(copper_name, virtual_name),
                );
                if (layer) {
                    yield layer;
                }
            }
        }
    }

    *zone_layers() {
        for (const copper_name of CopperLayerNames) {
            const zones_name = virtual_layer_for(
                copper_name,
                CopperVirtualLayerNames.zones,
            );
            const layer = this.by_name(zones_name);
            if (layer) {
                yield layer;
            }
        }
    }

    *pad_layers() {
        for (const name of CopperLayerNames) {
            const pad_layer = this.by_name(
                virtual_layer_for(name, CopperVirtualLayerNames.pads),
            );
            if (pad_layer) {
                yield pad_layer;
            }
        }

        yield this.by_name(LayerNames.f_mask)!;
        yield this.by_name(LayerNames.b_mask)!;
        yield this.by_name(LayerNames.f_paste)!;
        yield this.by_name(LayerNames.b_paste)!;
    }

    *pad_hole_layers() {
        yield this.by_name(LayerNames.pad_holes)!;
        yield this.by_name(LayerNames.pad_holewalls)!;
    }

    /**
     * @returns true if any copper layer is enabled and visible.
     */
    is_any_copper_layer_visible(): boolean {
        for (const layer of this.copper_layers()) {
            if (layer.visible) {
                return true;
            }
        }
        return false;
    }

    /**
     * Highlights the given layer.
     *
     * The board viewer has to make sure to also highlight associated virtual
     * layers when a physical layer is highlighted
     */
    override highlight(layer: string | ViewLayer | null): void {
        let layer_name = "";
        if (layer instanceof ViewLayer) {
            layer_name = layer.name;
        } else if (is_string(layer)) {
            layer_name = layer;
        }

        const matching_layers = this.query(
            (l) => l.name == layer_name || is_virtual_for(layer_name, l.name),
        );

        super.highlight(matching_layers);
    }
}
