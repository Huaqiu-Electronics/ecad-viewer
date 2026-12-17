/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

/**
 * Pad number and net name label rendering.
 *
 * Mirrors KiCad's PAD::ViewGetLayers() text layers and
 * PCB_PAINTER::draw(const PAD*, ...) handling of IsNetnameLayer():
 * - multi-layer / general pads use shared :Pad:Numbers and :Pad:NetNames
 * - SMD pads on F.Cu / B.Cu use the copper-specific virtual label layers,
 *   so they inherit visibility and label colour from the copper layer
 * - text is laid out in board space using the pad bounding box, matching
 *   KiCad's single/two-line sizing and 90 degree rotation for tall pads
 */

import { Angle, Matrix3, Vec2 } from "../../base/math";
import { Color, Renderer } from "../../graphics";
import * as board_items from "../../kicad/board";
import { StrokeFont, TextAttributes } from "../../kicad/text";
import {
    CopperVirtualLayerNames,
    LayerNames,
    virtual_layer_for,
} from "./layers";
import { pad_copper_layer_names } from "./pad-clearance";

const MM_TO_IU = 10000;
const MAX_FONT_SIZE = 10.0;
const STROKED_FONT_X_SCALE = 0.9;
const ROTATE_DEGREES = -90;

export interface PadLabelDisplayOptions {
    show_pad_numbers: boolean;
    show_pad_net_names: boolean;
}

export interface PadLabelLayers {
    numbers: string;
    netnames: string;
}

export function is_pad_number_layer(layer_name: string): boolean {
    return (
        layer_name === LayerNames.pad_numbers ||
        layer_name.endsWith(`:${CopperVirtualLayerNames.pad_numbers}`)
    );
}

export function is_pad_netname_layer(layer_name: string): boolean {
    return (
        layer_name === LayerNames.pad_netnames ||
        layer_name.endsWith(`:${CopperVirtualLayerNames.pad_netnames}`)
    );
}

export function is_pad_label_layer(layer_name: string): boolean {
    return is_pad_number_layer(layer_name) || is_pad_netname_layer(layer_name);
}

/**
 * Choose the label layers for a pad, following KiCad's
 * PAD::ViewGetLayers() layering rules:
 *
 *   - pads on multiple copper layers (typically through-hole) use the
 *     shared PAD_NETNAMES layer
 *   - front/back SMD pads use the front/back netname layer
 *   - other single-copper-layer pads also use the shared layer
 */
export function pad_label_layers_for(
    pad: board_items.Pad,
    copper_layers: Iterable<string>,
): PadLabelLayers | null {
    const cu_layers = pad_copper_layer_names(pad, copper_layers);
    if (cu_layers.length === 0) {
        return null;
    }

    if (cu_layers.length > 1) {
        return {
            numbers: LayerNames.pad_numbers,
            netnames: LayerNames.pad_netnames,
        };
    }

    const layer = cu_layers[0]!;
    if (layer === LayerNames.f_cu && pad.type !== "thru_hole") {
        return {
            numbers: virtual_layer_for(
                LayerNames.f_cu,
                CopperVirtualLayerNames.pad_numbers,
            ),
            netnames: virtual_layer_for(
                LayerNames.f_cu,
                CopperVirtualLayerNames.pad_netnames,
            ),
        };
    }

    if (layer === LayerNames.b_cu && pad.type !== "thru_hole") {
        return {
            numbers: virtual_layer_for(
                LayerNames.b_cu,
                CopperVirtualLayerNames.pad_numbers,
            ),
            netnames: virtual_layer_for(
                LayerNames.b_cu,
                CopperVirtualLayerNames.pad_netnames,
            ),
        };
    }

    return {
        numbers: LayerNames.pad_numbers,
        netnames: LayerNames.pad_netnames,
    };
}

function printable_char_count(text: string): number {
    return Array.from(text).length;
}

/**
 * KiCad's NETINFO_ITEM::GetDisplayNetname() shows the short net name
 * (the substring after the last hierarchy separator).
 *
 * PCB_PAINTER::draw(PAD) then replaces the net name with "x" for no-connect
 * pads (PAD::IsNoConnectPad()) and "*" for free pads (PAD::IsFreePad()).
 */
function display_netname(pad: board_items.Pad): string {
    const pin_type = pad.pintype ?? "";

    if (pin_type.includes("no_connect")) {
        return "x";
    }

    const netname = pad.net?.name;
    if (!netname) {
        return "";
    }

    const separator = netname.lastIndexOf("/");
    const short_netname =
        separator >= 0 && separator < netname.length - 1
            ? netname.slice(separator + 1)
            : netname;

    if (pin_type === "free" && short_netname.startsWith("unconnected-(")) {
        return "*";
    }

    return short_netname;
}

function pad_label_bounds(pad: board_items.Pad): {
    center: Vec2;
    padsize: Vec2;
} {
    const bbox = pad.bbox;
    if (bbox.w > 0 && bbox.h > 0) {
        return {
            center: bbox.center,
            padsize: new Vec2(bbox.w, bbox.h),
        };
    }

    // Custom pads don't currently provide a bounding box; fall back to the
    // pad's stored size and its transformed center.
    const footprint = pad.parent;
    const fp_rotation = Angle.from_degrees(footprint.at.rotation);
    let center = fp_rotation.rotate_point(pad.at.position, new Vec2(0, 0));
    center = center.add(footprint.at.position);

    if (pad.drill?.offset) {
        const pad_rotation = Angle.from_degrees(pad.at.rotation);
        center = center.add(
            pad_rotation.rotate_point(pad.drill.offset, new Vec2(0, 0)),
        );
    }

    return {
        center,
        padsize: new Vec2(pad.size.x, pad.size.y),
    };
}

function draw_label_line(
    gfx: Renderer,
    text: string,
    y_offset: number,
    text_size: number,
    color: Color,
): void {
    if (!text || text_size <= 0) {
        return;
    }

    const attributes = new TextAttributes();
    attributes.h_align = "center";
    attributes.v_align = "center";
    attributes.color = color;
    attributes.size = new Vec2(
        text_size * STROKED_FONT_X_SCALE * MM_TO_IU,
        text_size * MM_TO_IU,
    );
    attributes.stroke_width =
        ((text_size * STROKED_FONT_X_SCALE) / 6.0) * MM_TO_IU;

    StrokeFont.default().draw(
        gfx,
        text,
        new Vec2(0, y_offset * MM_TO_IU),
        attributes,
    );
}

/**
 * Paint a pad's number and/or net name on a label layer.
 *
 * The caller must not have applied the pad transform yet; labels are laid
 * out in board space, matching KiCad.
 */
export function paint_pad_label(
    gfx: Renderer,
    pad: board_items.Pad,
    color: Color,
    options: PadLabelDisplayOptions,
    layer_kind: "numbers" | "netnames",
): void {
    const pad_number = options.show_pad_numbers ? (pad.number ?? "") : "";
    const netname = options.show_pad_net_names ? display_netname(pad) : "";

    if (!pad_number && !netname) {
        return;
    }

    const { center, padsize } = pad_label_bounds(pad);

    if (pad.shape !== "custom" && padsize.x > 0 && padsize.y > 0) {
        const limit = Math.min(pad.size.x, pad.size.y) * 1.1;
        if (padsize.x > limit && padsize.y > limit) {
            padsize.x = limit;
            padsize.y = limit;
        }
    }

    let size = padsize.y;
    let rotate = false;

    if (padsize.x < padsize.y * 0.95) {
        rotate = true;
        size = padsize.x;
        const swapped = padsize.x;
        padsize.x = padsize.y;
        padsize.y = swapped;
    }

    if (size > MAX_FONT_SIZE) {
        size = MAX_FONT_SIZE;
    }

    let y_offset_numpad = 0;
    let y_offset_netname = 0;

    if (netname && pad_number) {
        size = size / 2.5;
        y_offset_netname = size / 1.4;
        y_offset_numpad = size / 1.7;
    }

    let netname_size = 0;
    if (netname) {
        netname_size =
            (1.5 * padsize.x) / Math.max(printable_char_count(netname) + 1, 5);
        netname_size = Math.min(netname_size, size) * 0.85;

        if (pad.shape === "circle" || pad.shape === "oval") {
            netname_size *= 0.9;
        }
    }

    let number_size = 0;
    if (pad_number) {
        number_size =
            (1.5 * padsize.x) / Math.max(printable_char_count(pad_number), 3);
        number_size = Math.min(number_size, size) * 0.85;
        number_size = Math.min(number_size, size);
    }

    const matrix = Matrix3.translation(center.x, center.y);
    if (rotate) {
        matrix.rotate_self(Angle.deg_to_rad(ROTATE_DEGREES));
    }

    gfx.state.push();
    gfx.state.matrix = matrix;

    if (layer_kind === "netnames" && netname) {
        const y_offset = Math.min(netname_size * 1.4, y_offset_netname);
        draw_label_line(gfx, netname, y_offset, netname_size, color);
    } else if (layer_kind === "numbers" && pad_number) {
        draw_label_line(gfx, pad_number, -y_offset_numpad, number_size, color);
    }

    gfx.state.pop();
}
