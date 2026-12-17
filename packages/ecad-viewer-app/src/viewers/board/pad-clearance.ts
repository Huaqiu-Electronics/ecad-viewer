/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

/**
 * Pad clearance guide rendering (KiCad's "Show pad clearance" display aid).
 *
 * This is NOT the solder mask opening (see pad-mask.ts). In KiCad the PCB
 * editor draws a thin outline around each pad, offset outward by the pad's
 * own clearance (pad/footprint local override, otherwise its netclass
 * clearance). The outline uses the copper layer's color and can be toggled
 * independently from the board layers.
 */

import { Angle, Matrix3, Vec2 } from "../../base/math";
import { Color, Polyline, Renderer } from "../../graphics";
import * as board_items from "../../kicad/board";
import {
    CopperLayerNames,
    CopperVirtualLayerNames,
} from "./layers";

/** KiCad's built-in NETCLASS default clearance (common/netclass.cpp). */
export const DEFAULT_PAD_CLEARANCE = 0.2;

/**
 * KiCad draws this guide with a fixed screen-space 1px pen, independent of
 * zoom. The WebGL polyline shader clamps strokes to a minimum of 1 device
 * pixel, so using a tiny world-space width keeps the guide at 1px until
 * extreme zoom levels instead of scaling with the board.
 */
export const PAD_CLEARANCE_OUTLINE_WIDTH = 0.001;

interface NetclassEntry {
    name?: string;
    clearance?: number;
}

interface NetclassPatternEntry {
    netclass?: string;
    pattern?: string;
}

interface NetSettingsLike {
    classes?: NetclassEntry[];
    netclass_patterns?: NetclassPatternEntry[];
}

export function is_pad_clearance_layer(layer_name: string): boolean {
    return layer_name.endsWith(`:${CopperVirtualLayerNames.pad_clearance}`);
}

/**
 * Copper layers a pad belongs to, expanding KiCad's "*.Cu" wildcard.
 */
export function pad_copper_layer_names(
    pad: board_items.Pad,
    copper_layers: Iterable<string> = CopperLayerNames,
): string[] {
    const all_copper = Array.from(copper_layers);
    const result = new Set<string>();

    for (const layer of pad.layers) {
        if (layer === "*.Cu") {
            for (const name of all_copper) {
                result.add(name);
            }
        } else if (layer.endsWith(".Cu")) {
            result.add(layer);
        }
    }

    return Array.from(result);
}

function pattern_to_regex(pattern: string): RegExp {
    const special = ".+^${}()|[]\\";
    let out = "";

    for (const ch of pattern) {
        if (ch === "*") {
            out += ".*";
        } else if (ch === "?") {
            out += ".";
        } else if (special.includes(ch)) {
            out += `\\${ch}`;
        } else {
            out += ch;
        }
    }

    return new RegExp(`^${out}$`);
}

/**
 * Build a resolver for a pad's clearance, mirroring KiCad's
 * DRC_ENGINE::GetCachedOwnClearance / PAD::GetClearanceOverrides:
 *
 *   1. pad's local clearance
 *   2. parent footprint's local clearance
 *   3. netclass clearance (from .kicad_pro net_settings)
 *   4. built-in default 0.2mm
 *
 * Local overrides are clamped to the board's minimum clearance.
 */
export function create_pad_clearance_resolver(
    project_settings: unknown,
): (pad: board_items.Pad) => number {
    const settings = project_settings as
        | {
              net_settings?: NetSettingsLike;
              board?: {
                  design_settings?: {
                      rules?: { min_clearance?: number };
                  };
              };
          }
        | undefined;

    const net_settings = (settings?.net_settings ?? {}) as NetSettingsLike;
    const classes = Array.isArray(net_settings.classes)
        ? net_settings.classes
        : [];

    const class_clearances = new Map<string, number>();
    let default_clearance = DEFAULT_PAD_CLEARANCE;

    for (const entry of classes) {
        if (
            typeof entry?.name === "string" &&
            typeof entry?.clearance === "number"
        ) {
            class_clearances.set(entry.name, entry.clearance);
            if (entry.name === "Default") {
                default_clearance = entry.clearance;
            }
        }
    }

    const patterns: { regex: RegExp; netclass: string }[] = [];
    if (Array.isArray(net_settings.netclass_patterns)) {
        for (const entry of net_settings.netclass_patterns) {
            if (
                typeof entry?.pattern === "string" &&
                typeof entry?.netclass === "string"
            ) {
                patterns.push({
                    regex: pattern_to_regex(entry.pattern),
                    netclass: entry.netclass,
                });
            }
        }
    }

    const raw_min_clearance =
        settings?.board?.design_settings?.rules?.min_clearance;
    const min_clearance =
        typeof raw_min_clearance === "number" ? raw_min_clearance : 0;

    return (pad: board_items.Pad) => {
        let local: number | undefined;

        if (typeof pad.clearance === "number") {
            local = pad.clearance;
        } else if (typeof pad.parent?.clearance === "number") {
            local = pad.parent.clearance;
        }

        if (local !== undefined) {
            return Math.max(local, min_clearance);
        }

        const net_name = pad.net?.name ?? "";
        let netclass_name = "Default";

        for (const pattern of patterns) {
            if (pattern.regex.test(net_name)) {
                netclass_name = pattern.netclass;
                break;
            }
        }

        return class_clearances.get(netclass_name) ?? default_clearance;
    };
}

function sample_arc(
    center: Vec2,
    radius: number,
    start_angle: number,
    end_angle: number,
    steps: number,
): Vec2[] {
    const points: Vec2[] = [];

    for (let i = 0; i <= steps; i++) {
        const angle = start_angle + ((end_angle - start_angle) * i) / steps;
        points.push(
            new Vec2(
                center.x + Math.cos(angle) * radius,
                center.y + Math.sin(angle) * radius,
            ),
        );
    }

    return points;
}

function circle_outline(center: Vec2, radius: number): Vec2[] {
    return sample_arc(center, radius, 0, Math.PI * 2, 48).slice(0, -1);
}

function rounded_rect_outline(
    half_width: number,
    half_height: number,
    radius: number,
): Vec2[] {
    const r = Math.max(
        0,
        Math.min(radius, half_width, half_height),
    );

    if (r === 0) {
        return [
            new Vec2(-half_width, -half_height),
            new Vec2(half_width, -half_height),
            new Vec2(half_width, half_height),
            new Vec2(-half_width, half_height),
        ];
    }

    const hw = half_width;
    const hh = half_height;
    const points: Vec2[] = [];

    points.push(
        ...sample_arc(
            new Vec2(hw - r, -hh + r),
            r,
            -Math.PI / 2,
            0,
            8,
        ),
    );
    points.push(
        ...sample_arc(
            new Vec2(hw - r, hh - r),
            r,
            0,
            Math.PI / 2,
            8,
        ),
    );
    points.push(
        ...sample_arc(
            new Vec2(-hw + r, hh - r),
            r,
            Math.PI / 2,
            Math.PI,
            8,
        ),
    );
    points.push(
        ...sample_arc(
            new Vec2(-hw + r, -hh + r),
            r,
            Math.PI,
            (Math.PI * 3) / 2,
            8,
        ),
    );

    return points;
}

/**
 * Outline of a convex polygon with rounded corners. Used for trapezoid pads.
 */
function rounded_convex_polygon_outline(
    vertices: Vec2[],
    radius: number,
): Vec2[] {
    if (vertices.length < 3) {
        return vertices;
    }

    if (radius <= 0) {
        return vertices;
    }

    const result: Vec2[] = [];
    const count = vertices.length;

    for (let i = 0; i < count; i++) {
        const prev = vertices[(i + count - 1) % count]!;
        const curr = vertices[i]!;
        const next = vertices[(i + 1) % count]!;

        const to_prev = prev.sub(curr);
        const to_next = next.sub(curr);
        const len_prev = to_prev.magnitude;
        const len_next = to_next.magnitude;

        if (len_prev === 0 || len_next === 0) {
            result.push(curr);
            continue;
        }

        const u1 = to_prev.multiply(1 / len_prev);
        const u2 = to_next.multiply(1 / len_next);
        const cos_theta = Math.max(
            -1,
            Math.min(1, u1.x * u2.x + u1.y * u2.y),
        );
        const theta = Math.acos(cos_theta);

        if (theta < 1e-3 || Math.PI - theta < 1e-3) {
            result.push(curr);
            continue;
        }

        const tan_half = Math.tan(theta / 2);
        const trim = Math.min(
            radius / tan_half,
            len_prev / 2,
            len_next / 2,
        );
        const effective_radius = trim * tan_half;

        const p1 = curr.add(u1.multiply(trim));
        const p2 = curr.add(u2.multiply(trim));

        result.push(p1);

        let bisector = u1.add(u2);
        if (bisector.magnitude < 1e-6) {
            result.push(p2);
            continue;
        }
        bisector = bisector.multiply(1 / bisector.magnitude);

        const center = curr.add(
            bisector.multiply(effective_radius / Math.sin(theta / 2)),
        );

        let a1 = Math.atan2(p1.y - center.y, p1.x - center.x);
        let a2 = Math.atan2(p2.y - center.y, p2.x - center.x);
        let delta = a2 - a1;

        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;

        const steps = 8;
        for (let s = 1; s < steps; s++) {
            const angle = a1 + (delta * s) / steps;
            result.push(
                new Vec2(
                    center.x + Math.cos(angle) * effective_radius,
                    center.y + Math.sin(angle) * effective_radius,
                ),
            );
        }

        result.push(p2);
    }

    return result;
}

function oval_outline_points(
    half_width: number,
    half_height: number,
    clearance: number,
    offset: Vec2,
): Vec2[] {
    const radius = Math.min(half_width, half_height) + clearance;
    const dx = Math.max(0, half_width - half_height);
    const dy = Math.max(0, half_height - half_width);

    if (dx > 0) {
        return [
            ...sample_arc(
                new Vec2(offset.x + dx, offset.y),
                radius,
                -Math.PI / 2,
                Math.PI / 2,
                16,
            ),
            ...sample_arc(
                new Vec2(offset.x - dx, offset.y),
                radius,
                Math.PI / 2,
                (Math.PI * 3) / 2,
                16,
            ),
        ];
    }

    if (dy > 0) {
        return [
            ...sample_arc(
                new Vec2(offset.x, offset.y + dy),
                radius,
                0,
                Math.PI,
                16,
            ),
            ...sample_arc(
                new Vec2(offset.x, offset.y - dy),
                radius,
                Math.PI,
                Math.PI * 2,
                16,
            ),
        ];
    }

    return circle_outline(offset, radius);
}

/**
 * Paint a pad's clearance guide outline. The caller must not have applied
 * the pad transform yet.
 */
export function paint_pad_clearance(
    gfx: Renderer,
    pad: board_items.Pad,
    clearance: number,
    color: Color,
    outline_width: number = PAD_CLEARANCE_OUTLINE_WIDTH,
): void {
    if (!(clearance > 0)) {
        return;
    }

    const fp_rotation = Angle.deg_to_rad(pad.parent.at.rotation);
    const position_mat = Matrix3.translation(
        pad.at.position.x,
        pad.at.position.y,
    );
    position_mat.rotate_self(-fp_rotation);
    position_mat.rotate_self(Angle.deg_to_rad(pad.at.rotation));

    gfx.state.push();
    gfx.state.multiply(position_mat);

    let shape = pad.shape;
    if (shape === "custom" && pad.options?.anchor) {
        shape = pad.options.anchor;
    }

    if (pad.drill?.offset) {
        gfx.state.matrix.translate_self(
            pad.drill.offset.x,
            pad.drill.offset.y,
        );
    }

    const half_width = pad.size.x / 2;
    const half_height = pad.size.y / 2;
    let points: Vec2[] = [];

    switch (shape) {
        case "circle":
            points = circle_outline(
                new Vec2(0, 0),
                half_width + clearance,
            );
            break;

        case "oval":
            points = oval_outline_points(
                half_width,
                half_height,
                clearance,
                pad.drill?.offset || new Vec2(0, 0),
            );
            break;

        case "rect":
        case "roundrect":
        case "trapezoid": {
            const rounding =
                shape === "rect"
                    ? 0
                    : Math.min(pad.size.x, pad.size.y) *
                      (pad.roundrect_rratio ?? 0);

            const core_half = new Vec2(
                half_width - rounding,
                half_height - rounding,
            );

            let trap_delta = pad.rect_delta
                ? pad.rect_delta.copy()
                : new Vec2(0, 0);
            trap_delta = trap_delta.multiply(0.5);

            const core_points = [
                new Vec2(
                    -core_half.x - trap_delta.y,
                    core_half.y + trap_delta.x,
                ),
                new Vec2(
                    core_half.x + trap_delta.y,
                    core_half.y - trap_delta.x,
                ),
                new Vec2(
                    core_half.x - trap_delta.y,
                    -core_half.y + trap_delta.x,
                ),
                new Vec2(
                    -core_half.x + trap_delta.y,
                    -core_half.y - trap_delta.x,
                ),
            ];

            points =
                shape === "trapezoid"
                    ? rounded_convex_polygon_outline(
                          core_points,
                          rounding + clearance,
                      )
                    : rounded_rect_outline(
                          half_width + clearance,
                          half_height + clearance,
                          rounding + clearance,
                      );
            break;
        }

        default:
            break;
    }

    if (points.length >= 3) {
        gfx.line(
            new Polyline([...points, points[0]!], outline_width, color),
        );
    }

    gfx.state.pop();
}