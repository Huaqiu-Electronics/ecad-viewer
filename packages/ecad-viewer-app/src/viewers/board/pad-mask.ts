/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

/**
 * Solder mask (F.Mask / B.Mask) pad aperture rendering.
 *
 * Mirrors KiCad's PCB_PAINTER::draw(const PAD*, ...) handling of
 * F_Mask / B_Mask: a pad's mask layer isn't just the copper pad repeated, it's
 * the pad shape inflated by the solder mask expansion
 * (PAD::GetSolderMaskExpansion), drawn filled in the mask layer color.
 */

import { Angle, Arc, Matrix3, Vec2 } from "../../base/math";
import { Circle, Color, Polygon, Polyline, Renderer } from "../../graphics";
import * as board_items from "../../kicad/board";
import { LayerNames } from "./layers";

export function is_solder_mask_layer(layer_name: string): boolean {
    return (
        layer_name === LayerNames.f_mask || layer_name === LayerNames.b_mask
    );
}

function pad_has_copper_layer(pad: board_items.Pad): boolean {
    return pad.layers.some(
        (layer) => layer === "*.Cu" || layer.endsWith(".Cu"),
    );
}

/**
 * Solder mask expansion for a pad, following KiCad's
 * PAD::GetSolderMaskExpansion (pad.cpp):
 *
 *   1. pad's own solder_mask_margin (when explicitly set)
 *   2. parent footprint's solder_mask_margin (when explicitly set)
 *   3. board setup's pad_to_mask_clearance
 *
 * Negative values are clamped so the resulting mask shape is never negative.
 */
export function pad_solder_mask_expansion(pad: board_items.Pad): number {
    // Pads that have no copper layers at all use the shape as-is.
    if (!pad_has_copper_layer(pad)) {
        return 0;
    }

    let margin: number | undefined = pad.solder_mask_margin;
    const footprint = pad.parent;

    if (margin === undefined) {
        margin = footprint?.solder_mask_margin;
    }

    if (margin === undefined) {
        margin = footprint?.parent?.setup?.pad_to_mask_clearance;
    }

    let margin_value = margin ?? 0;

    if (margin_value < 0) {
        const minsize = -Math.min(pad.size.x, pad.size.y) / 2;

        if (margin_value < minsize) {
            margin_value = minsize;
        }
    }

    return margin_value;
}

/**
 * Paint a pad on F.Mask / B.Mask as KiCad does: the pad shape inflated by the
 * solder mask expansion, filled with the mask layer color.
 *
 * The caller must not have applied the pad transform yet.
 */
export function paint_pad_mask(
    gfx: Renderer,
    pad: board_items.Pad,
    color: Color,
): void {
    const margin = pad_solder_mask_expansion(pad);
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
    if (shape == "custom" && pad.options?.anchor) {
        shape = pad.options.anchor;
    }

    if (pad.drill?.offset) {
        gfx.state.matrix.translate_self(
            pad.drill.offset.x,
            pad.drill.offset.y,
        );
    }

    paint_pad_shape(gfx, pad, shape, margin, color);

    if (pad.shape == "custom" && pad.primitives) {
        for (const prim of pad.primitives) {
            paint_primitive_mask(gfx, prim, margin, color);
        }
    }

    gfx.state.pop();
}

function paint_pad_shape(
    gfx: Renderer,
    pad: board_items.Pad,
    shape: string,
    margin: number,
    color: Color,
): void {
    const center = new Vec2(0, 0);
    const half_size = new Vec2(pad.size.x / 2 + margin, pad.size.y / 2 + margin);

    switch (shape) {
        case "circle": {
            const radius = pad.size.x / 2 + margin;
            if (radius > 0) {
                gfx.circle(new Circle(center, radius, color));
            }
            break;
        }

        case "rect": {
            if (half_size.x <= 0 || half_size.y <= 0) {
                return;
            }

            if (margin > 0) {
                // KiCad expands rectangles with rounded corners: fill the
                // original rect and add a stroke of width 2 * margin around it.
                const rect_points = [
                    new Vec2(-pad.size.x / 2, -pad.size.y / 2),
                    new Vec2(pad.size.x / 2, -pad.size.y / 2),
                    new Vec2(pad.size.x / 2, pad.size.y / 2),
                    new Vec2(-pad.size.x / 2, pad.size.y / 2),
                ];
                gfx.polygon(new Polygon(rect_points, color));
                gfx.line(
                    new Polyline(
                        [...rect_points, rect_points[0]!],
                        margin * 2,
                        color,
                    ),
                );
            } else {
                const rect_points = [
                    new Vec2(-half_size.x, -half_size.y),
                    new Vec2(half_size.x, -half_size.y),
                    new Vec2(half_size.x, half_size.y),
                    new Vec2(-half_size.x, half_size.y),
                ];
                gfx.polygon(new Polygon(rect_points, color));
            }
            break;
        }

        case "roundrect":
        case "trapezoid": {
            if (half_size.x <= 0 || half_size.y <= 0) {
                return;
            }

            const rounding =
                Math.min(pad.size.x, pad.size.y) *
                (pad.roundrect_rratio ?? 0);
            const mask_rounding = Math.max(
                Math.min(
                    rounding + margin,
                    Math.min(half_size.x, half_size.y),
                ),
                0,
            );
            const shrunk = half_size.sub(new Vec2(mask_rounding, mask_rounding));

            let trap_delta = pad.rect_delta
                ? pad.rect_delta.copy()
                : new Vec2(0, 0);
            trap_delta = trap_delta.multiply(0.5);

            const rect_points = [
                new Vec2(-shrunk.x - trap_delta.y, shrunk.y + trap_delta.x),
                new Vec2(shrunk.x + trap_delta.y, shrunk.y - trap_delta.x),
                new Vec2(shrunk.x - trap_delta.y, -shrunk.y + trap_delta.x),
                new Vec2(-shrunk.x + trap_delta.y, -shrunk.y - trap_delta.x),
            ];

            gfx.polygon(new Polygon(rect_points, color));
            if (mask_rounding > 0) {
                gfx.line(
                    new Polyline(
                        [...rect_points, rect_points[0]!],
                        mask_rounding * 2,
                        color,
                    ),
                );
            }
            break;
        }

        case "oval": {
            if (half_size.x <= 0 || half_size.y <= 0) {
                return;
            }

            const half_width = Math.min(half_size.x, half_size.y);
            const half_len = new Vec2(
                half_size.x - half_width,
                half_size.y - half_width,
            );

            const pad_pos = center.add(pad.drill?.offset || new Vec2(0, 0));
            const pad_start = pad_pos.sub(half_len);
            const pad_end = pad_pos.add(half_len);

            if (pad_start.equals(pad_end)) {
                gfx.circle(new Circle(pad_pos, half_width, color));
            } else {
                gfx.line(
                    new Polyline([pad_start, pad_end], half_width * 2, color),
                );
            }
            break;
        }

        default:
            break;
    }
}

/**
 * Paint a custom pad primitive on a mask layer, inflated by the mask margin.
 */
function paint_primitive_mask(
    gfx: Renderer,
    prim: board_items.GrLine | board_items.GrCircle | board_items.GrArc | board_items.GrRect | board_items.GrPoly,
    margin: number,
    color: Color,
): void {
    if (prim instanceof board_items.Line) {
        const width = (prim.width ?? 0) + margin * 2;
        if (width > 0) {
            gfx.line(new Polyline([prim.start, prim.end], width, color));
        }
    } else if (prim instanceof board_items.Circle) {
        const radius = prim.center.sub(prim.end).magnitude;
        const width = (prim.width ?? 0) + margin * 2;

        if (board_items.should_fill(prim)) {
            const outer_radius = radius + margin + (prim.width ?? 0) / 2;
            if (outer_radius > 0) {
                gfx.circle(new Circle(prim.center, outer_radius, color));
            }
        } else if (width > 0) {
            const arc = new Arc(
                prim.center,
                radius,
                new Angle(0),
                new Angle(2 * Math.PI),
                width,
            );
            gfx.line(new Polyline(arc.to_polyline(), width, color));
        }
    } else if (prim instanceof board_items.Arc) {
        const width = (prim.width ?? 0) + margin * 2;
        if (width > 0) {
            gfx.line(new Polyline(prim.arc.to_polyline(), width, color));
        }
    } else if (prim instanceof board_items.Poly) {
        const points = prim.points;
        if (points.length === 0) {
            return;
        }

        if (board_items.should_fill(prim)) {
            gfx.polygon(new Polygon(points, color));
        }

        const width = (prim.width ?? 0) + margin * 2;
        if (width > 0) {
            gfx.line(
                new Polyline([...points, points[0]!], width, color),
            );
        }
    } else if (prim instanceof board_items.Rect) {
        const width = (prim.width ?? 0) + margin * 2;
        const original_points = [
            prim.start,
            new Vec2(prim.start.x, prim.end.y),
            prim.end,
            new Vec2(prim.end.x, prim.start.y),
        ];

        if (board_items.should_fill(prim)) {
            const expanded_points = [
                new Vec2(prim.start.x - margin, prim.start.y - margin),
                new Vec2(prim.end.x + margin, prim.start.y - margin),
                new Vec2(prim.end.x + margin, prim.end.y + margin),
                new Vec2(prim.start.x - margin, prim.end.y + margin),
            ];
            gfx.polygon(new Polygon(expanded_points, color));
            if (width > 0) {
                gfx.line(
                    new Polyline(
                        [...original_points, original_points[0]!],
                        width,
                        color,
                    ),
                );
            }
        } else if (width > 0) {
            gfx.line(
                new Polyline(
                    [...original_points, original_points[0]!],
                    width,
                    color,
                ),
            );
        }
    }
}