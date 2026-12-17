/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

/**
 * Rendering of KiCad's "Locked Item Shadow" for PCB tracks, arcs and vias.
 *
 * Mirrors KiCad's PCB_PAINTER handling of LAYER_LOCKED_ITEM_SHADOW:
 * - tracks and track arcs are drawn a second time with their width inflated
 *   by mLockedShadowMargin (4 * default silkscreen line width);
 * - vias are drawn as a ring whose centreline radius is
 *   (via_size + mLockedShadowMargin) / 2, stroked with mLockedShadowMargin.
 */

import { Angle, Arc } from "../../base/math";
import { Color, Polyline, Renderer } from "../../graphics";
import * as board_items from "../../kicad/board";
import { LOCKED_SHADOW_MARGIN } from "./locked-shadow";

export function has_locked_track_shadow(
    item: board_items.LineSegment | board_items.ArcSegment,
): boolean {
    return item.locked;
}

export function paint_locked_track_shadow(
    gfx: Renderer,
    segment: board_items.LineSegment,
    color: Color,
): void {
    gfx.line(
        new Polyline(
            [segment.start, segment.end],
            segment.width + LOCKED_SHADOW_MARGIN,
            color,
        ),
    );
}

export function paint_locked_track_arc_shadow(
    gfx: Renderer,
    segment: board_items.ArcSegment,
    color: Color,
): void {
    const arc = Arc.from_three_points(
        segment.start,
        segment.mid,
        segment.end,
        segment.width,
    );
    const points = arc.to_polyline();
    gfx.line(new Polyline(points, arc.width + LOCKED_SHADOW_MARGIN, color));
}

export function paint_locked_via_shadow(
    gfx: Renderer,
    via: board_items.Via,
    color: Color,
): void {
    const thickness = LOCKED_SHADOW_MARGIN;
    const radius = (via.size + LOCKED_SHADOW_MARGIN) / 2;
    const arc = new Arc(
        via.at.position,
        radius,
        new Angle(0),
        new Angle(2 * Math.PI),
        thickness,
    );

    gfx.line(new Polyline(arc.to_polyline(), thickness, color));
}
