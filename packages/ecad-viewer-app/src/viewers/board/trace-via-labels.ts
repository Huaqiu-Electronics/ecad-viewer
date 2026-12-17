/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

/**
 * Track, arc and via net name label rendering.
 *
 * Mirrors KiCad's PCB_PAINTER::draw() handling of IsNetnameLayer():
 * - tracks and arcs are painted on GetNetnameLayer(copper layer)
 * - vias share LAYER_VIA_NETNAMES
 * - text is sized and oriented from the track/via geometry
 */

import { Angle, Arc, Matrix3, Vec2 } from "../../base/math";
import { Color, Renderer } from "../../graphics";
import * as board_items from "../../kicad/board";
import { StrokeFont, TextAttributes } from "../../kicad/text";

const MM_TO_IU = 10000;
const MAX_FONT_SIZE = 10.0;

/**
 * KiCad's GetDisplayNetname() shows the short net name (the substring
 * after the last hierarchy separator).
 */
export function short_net_name(netname: string | undefined): string {
    if (!netname) {
        return "";
    }

    const separator = netname.lastIndexOf("/");
    if (separator >= 0 && separator < netname.length - 1) {
        return netname.slice(separator + 1);
    }
    return netname;
}

function printable_char_count(text: string): number {
    return Array.from(text).length;
}

/**
 * Text orientation along a vector, normalised to [-90, 90) degrees so labels
 * are never drawn upside down.
 */
function orientation_degrees(dx: number, dy: number): number {
    if (dx === 0 && dy === 0) {
        return 0;
    }

    // Board Y and canvas Y have opposite directions, so negate the angle to
    // match the rendered line orientation.
    let degrees = (-Math.atan2(dy, dx) * 180) / Math.PI;

    while (degrees >= 90) {
        degrees -= 180;
    }
    while (degrees < -90) {
        degrees += 180;
    }

    return degrees;
}

function draw_netname(
    gfx: Renderer,
    text: string,
    position: Vec2,
    rotation_degrees: number,
    glyph_size: number,
    pen_width: number,
    color: Color,
): void {
    if (!text || glyph_size <= 0) {
        return;
    }

    const attributes = new TextAttributes();
    attributes.h_align = "center";
    attributes.v_align = "center";
    attributes.color = color;
    attributes.size = new Vec2(
        glyph_size * MM_TO_IU,
        glyph_size * MM_TO_IU,
    );
    attributes.stroke_width = pen_width * MM_TO_IU;

    const matrix = Matrix3.translation(position.x, position.y);
    if (rotation_degrees !== 0) {
        matrix.rotate_self(Angle.deg_to_rad(rotation_degrees));
    }

    gfx.state.push();
    gfx.state.matrix = matrix;
    StrokeFont.default().draw(gfx, text, new Vec2(0, 0), attributes);
    gfx.state.pop();
}

/**
 * Paint a track segment's net name, following
 * PCB_PAINTER::renderNetNameForSegment().
 */
export function paint_track_netname(
    gfx: Renderer,
    track: board_items.LineSegment,
    netname: string,
    color: Color,
): void {
    if (!netname) {
        return;
    }

    const dx = track.end.x - track.start.x;
    const dy = track.end.y - track.start.y;
    const length = Math.hypot(dx, dy);
    const min_length = track.width * printable_char_count(netname);

    if (length < min_length) {
        return;
    }

    const mid = new Vec2(
        (track.start.x + track.end.x) / 2,
        (track.start.y + track.end.y) / 2,
    );

    draw_netname(
        gfx,
        netname,
        mid,
        orientation_degrees(dx, dy),
        track.width * 0.55,
        track.width / 12.0,
        color,
    );
}

/**
 * Paint an arc segment's net name at its midpoint, along the tangent,
 * following PCB_PAINTER::draw(const PCB_ARC*).
 */
export function paint_arc_netname(
    gfx: Renderer,
    track: board_items.ArcSegment,
    netname: string,
    color: Color,
): void {
    if (!netname) {
        return;
    }

    const arc = Arc.from_three_points(
        track.start,
        track.mid,
        track.end,
        track.width,
    );

    const arc_length = Math.abs(
        arc.radius * arc.arc_angle.radians,
    );

    if (
        arc_length <
        track.width * printable_char_count(netname)
    ) {
        return;
    }

    const radial_x = track.mid.x - arc.center.x;
    const radial_y = track.mid.y - arc.center.y;

    draw_netname(
        gfx,
        netname,
        track.mid,
        orientation_degrees(-radial_y, radial_x),
        track.width * 0.55,
        track.width / 12.0,
        color,
    );
}

/**
 * Paint a via's net name at its centre, following
 * PCB_PAINTER::draw(const PCB_VIA*).
 */
export function paint_via_netname(
    gfx: Renderer,
    via: board_items.Via,
    netname: string,
    color: Color,
): void {
    if (!netname) {
        return;
    }

    let size = via.size;
    if (size > MAX_FONT_SIZE) {
        size = MAX_FONT_SIZE;
    }

    const char_count = printable_char_count(netname);
    let text_size = (1.5 * size) / Math.max(char_count, 3);
    text_size = Math.min(text_size, size);
    text_size *= 0.75;

    draw_netname(
        gfx,
        netname,
        via.at.position,
        0,
        text_size,
        text_size / 10.0,
        color,
    );
}