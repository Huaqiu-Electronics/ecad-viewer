/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

/**
 * Rendering of KiCad's "Locked Item Shadow" for locked footprints.
 *
 * Mirrors KiCad's PCB_PAINTER handling of LAYER_LOCKED_ITEM_SHADOW:
 * every child of a locked footprint (pads, graphic shapes and text) is drawn
 * a second time in the locked-shadow colour, with its geometry inflated by
 * mLockedShadowMargin (4 * default silkscreen line width).
 */

import { Angle, Arc, Matrix3, Vec2 } from "../../base/math";
import { Circle, Color, Polygon, Polyline, Renderer } from "../../graphics";
import * as board_items from "../../kicad/board";
import type { BoardTheme } from "../../kicad";
import { EDAText, StrokeFont } from "../../kicad/text";

/**
 * KiCad's default Board Design Settings:
 *   DEFAULT_SILK_LINE_WIDTH = 0.1 mm
 *   m_lockedShadowMargin = GetLineThickness(F_SilkS) * 4
 */
export const LOCKED_SHADOW_MARGIN = 0.4;

/** KiCad's default color for LAYER_LOCKED_ITEM_SHADOW. */
export const DEFAULT_LOCKED_SHADOW_COLOR = "rgba(255, 38, 226, 0.5)";
export const LIGHT_LOCKED_SHADOW_COLOR = "rgba(200, 30, 170, 0.35)";

/**
 * Get the locked-shadow colour from the board theme, falling back to a
 * background-aware default when the theme doesn't define `locked_shadow`.
 */
export function locked_shadow_color(theme: BoardTheme): Color {
    if (theme.locked_shadow instanceof Color) {
        return theme.locked_shadow.copy();
    }
    const is_light = theme.background.grayscale.r > 0.5;
    return Color.from_css(
        is_light ? LIGHT_LOCKED_SHADOW_COLOR : DEFAULT_LOCKED_SHADOW_COLOR,
    );
}

/**
 * Returns true if a footprint (or any of its children) is locked and should
 * therefore contribute to the locked-item-shadow layer.
 */
export function footprint_has_locked_shadow(
    fp: board_items.Footprint,
): boolean {
    if (fp.locked) {
        return true;
    }

    for (const item of fp.items()) {
        if ((item as { locked?: boolean }).locked) {
            return true;
        }
    }

    return false;
}

/**
 * Paint the locked-item-shadow of a footprint.
 *
 * The caller must not have applied the footprint's transform yet; this
 * function applies it itself so children can use footprint-local coordinates,
 * matching FootprintPainter.
 */
export function paint_locked_footprint_shadow(
    gfx: Renderer,
    fp: board_items.Footprint,
    color: Color,
): void {
    const matrix = Matrix3.translation(
        fp.at.position.x,
        fp.at.position.y,
    ).rotate_self(Angle.deg_to_rad(fp.at.rotation));

    gfx.state.push();
    gfx.state.multiply(matrix);

    for (const item of fp.items()) {
        if (!fp.locked && !(item as { locked?: boolean }).locked) {
            continue;
        }
        paint_item_shadow(gfx, item, color);
    }

    gfx.state.pop();
}

function paint_item_shadow(gfx: Renderer, item: unknown, color: Color): void {
    if (item instanceof board_items.Pad) {
        paint_pad_shadow(gfx, item, color);
    } else if (item instanceof board_items.Line) {
        paint_line_shadow(gfx, item, color);
    } else if (item instanceof board_items.Rect) {
        paint_rect_shadow(gfx, item, color);
    } else if (item instanceof board_items.Poly) {
        paint_poly_shadow(gfx, item, color);
    } else if (item instanceof board_items.Arc) {
        paint_arc_shadow(gfx, item, color);
    } else if (item instanceof board_items.Circle) {
        paint_circle_shadow(gfx, item, color);
    } else if (
        item instanceof board_items.FpText ||
        item instanceof board_items.Property_Kicad_8
    ) {
        paint_text_shadow(gfx, item, color);
    }
}

function paint_line_shadow(
    gfx: Renderer,
    s: board_items.Line,
    color: Color,
): void {
    gfx.line(
        new Polyline(
            [s.start, s.end],
            (s.width ?? 0) + LOCKED_SHADOW_MARGIN,
            color,
        ),
    );
}

function paint_rect_shadow(
    gfx: Renderer,
    r: board_items.Rect,
    color: Color,
): void {
    const points = [
        r.start,
        new Vec2(r.start.x, r.end.y),
        r.end,
        new Vec2(r.end.x, r.start.y),
        r.start,
    ];

    gfx.line(
        new Polyline(points, (r.width ?? 0) + LOCKED_SHADOW_MARGIN, color),
    );

    if (board_items.should_fill(r)) {
        gfx.polygon(new Polygon(points, color));
    }
}

function paint_poly_shadow(
    gfx: Renderer,
    p: board_items.Poly,
    color: Color,
): void {
    const points = p.points;
    if (points.length === 0) {
        return;
    }

    gfx.line(
        new Polyline(
            [...points, points[0]!],
            (p.width ?? 0) + LOCKED_SHADOW_MARGIN,
            color,
        ),
    );

    if (board_items.should_fill(p)) {
        gfx.polygon(new Polygon(points, color));
    }
}

function paint_arc_shadow(
    gfx: Renderer,
    a: board_items.Arc,
    color: Color,
): void {
    const arc = a.arc;
    gfx.line(
        new Polyline(
            arc.to_polyline(),
            (a.width ?? arc.width ?? 0) + LOCKED_SHADOW_MARGIN,
            color,
        ),
    );
}

function paint_circle_shadow(
    gfx: Renderer,
    c: board_items.Circle,
    color: Color,
): void {
    const radius = c.center.sub(c.end).magnitude;
    const thickness = (c.width ?? 0) + LOCKED_SHADOW_MARGIN;

    if (board_items.should_fill(c)) {
        // KiCad fills the circle and strokes it with `thickness`, so the
        // outer radius grows by thickness / 2.
        gfx.circle(new Circle(c.center, radius + thickness / 2, color));
    } else {
        const arc = new Arc(
            c.center,
            radius,
            new Angle(0),
            new Angle(2 * Math.PI),
            thickness,
        );
        gfx.line(new Polyline(arc.to_polyline(), thickness, color));
    }
}

function paint_pad_shadow(
    gfx: Renderer,
    pad: board_items.Pad,
    color: Color,
): void {
    const fp_rotation = Angle.deg_to_rad(pad.parent.at.rotation);

    const position_mat = Matrix3.translation(
        pad.at.position.x,
        pad.at.position.y,
    );
    position_mat.rotate_self(-fp_rotation);
    position_mat.rotate_self(Angle.deg_to_rad(pad.at.rotation));

    gfx.state.push();
    gfx.state.multiply(position_mat);

    const center = new Vec2(0, 0);

    let shape = pad.shape;
    if (shape == "custom" && pad.options?.anchor) {
        shape = pad.options.anchor;
    }

    if (pad.drill?.offset) {
        gfx.state.matrix.translate_self(pad.drill.offset.x, pad.drill.offset.y);
    }

    const half_margin = LOCKED_SHADOW_MARGIN / 2;

    switch (shape) {
        case "circle":
            gfx.circle(new Circle(center, pad.size.x / 2 + half_margin, color));
            break;

        case "rect": {
            const hx = pad.size.x / 2 + half_margin;
            const hy = pad.size.y / 2 + half_margin;
            const rect_points = [
                new Vec2(-hx, -hy),
                new Vec2(hx, -hy),
                new Vec2(hx, hy),
                new Vec2(-hx, hy),
            ];
            gfx.polygon(new Polygon(rect_points, color));
            break;
        }

        case "roundrect":
        case "trapezoid": {
            const rounding =
                Math.min(pad.size.x, pad.size.y) * (pad.roundrect_rratio ?? 0);
            const hx = pad.size.x / 2 + half_margin;
            const hy = pad.size.y / 2 + half_margin;
            const shadow_rounding = Math.min(
                rounding + half_margin,
                Math.min(hx, hy),
            );
            const half_size = new Vec2(
                hx - shadow_rounding,
                hy - shadow_rounding,
            );

            let trap_delta = pad.rect_delta
                ? pad.rect_delta.copy()
                : new Vec2(0, 0);
            trap_delta = trap_delta.multiply(0.5);

            const rect_points = [
                new Vec2(
                    -half_size.x - trap_delta.y,
                    half_size.y + trap_delta.x,
                ),
                new Vec2(
                    half_size.x + trap_delta.y,
                    half_size.y - trap_delta.x,
                ),
                new Vec2(
                    half_size.x - trap_delta.y,
                    -half_size.y + trap_delta.x,
                ),
                new Vec2(
                    -half_size.x + trap_delta.y,
                    -half_size.y - trap_delta.x,
                ),
            ];

            gfx.polygon(new Polygon(rect_points, color));
            if (shadow_rounding > 0) {
                gfx.line(
                    new Polyline(
                        [...rect_points, rect_points[0]!],
                        shadow_rounding * 2,
                        color,
                    ),
                );
            }
            break;
        }

        case "oval": {
            const half_size = new Vec2(
                pad.size.x / 2 + half_margin,
                pad.size.y / 2 + half_margin,
            );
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

    if (pad.shape == "custom" && pad.primitives) {
        for (const prim of pad.primitives) {
            paint_item_shadow(gfx, prim, color);
        }
    }

    gfx.state.pop();
}

function paint_text_shadow(
    gfx: Renderer,
    t: board_items.FpText | board_items.Property_Kicad_8,
    color: Color,
): void {
    if (t.hide || !t.shown_text) {
        return;
    }

    if (t.render_cache) {
        gfx.state.push();
        gfx.state.matrix = Matrix3.identity();
        for (const poly of t.render_cache.polygons) {
            const points = poly.points;
            if (points.length >= 3) {
                gfx.polygon(new Polygon(points, color));
            }
            if (points.length >= 2) {
                gfx.line(
                    new Polyline(
                        [...points, points[0]!],
                        LOCKED_SHADOW_MARGIN,
                        color,
                    ),
                );
            }
        }
        gfx.state.pop();
        return;
    }

    const edatext = new EDAText(t.shown_text);

    edatext.apply_effects(t.effects);
    edatext.apply_at(t.at);

    edatext.attributes.keep_upright = !t.at.unlocked;
    edatext.attributes.color = color;
    // StrokeFont uses scaled internal units (1 mm = 10000 units) for the
    // stroke width, so widen the glyph strokes by the shadow margin.
    edatext.attributes.stroke_width += LOCKED_SHADOW_MARGIN * 10000;

    if (t.parent) {
        const rot = Angle.from_degrees(t.parent.at.rotation);
        let pos = edatext.text_pos;
        pos = rot.rotate_point(pos, new Vec2(0, 0));
        pos = pos.add(t.parent.at.position.multiply(10000));
        edatext.text_pos.set(pos);
    }

    if (edatext.attributes.keep_upright) {
        while (edatext.text_angle.degrees > 90) {
            edatext.text_angle.degrees -= 180;
        }
        while (edatext.text_angle.degrees <= -90) {
            edatext.text_angle.degrees += 180;
        }
    }

    gfx.state.push();
    gfx.state.matrix = Matrix3.identity();

    StrokeFont.default().draw(
        gfx,
        edatext.shown_text,
        edatext.text_pos,
        edatext.attributes,
    );
    gfx.state.pop();
}
