/*
    Board outline area builder.

    KiCad builds a filled "board area" polygon from all shapes on Edge.Cuts by
    chaining open segments end-to-end into closed loops (outer outline plus
    cutouts) and then drawing the result as a translucent fill. This module
    mirrors that behaviour for the subset of KiCad graphics supported by the
    viewer (lines, arcs, circles, rectangles, polygons).
*/

import { Matrix3, Vec2 } from "../../base/math";
import * as board_items from "../../kicad/board";

export interface BoardOutlinePolygon {
    outer: Vec2[];
    holes: Vec2[][];
}

/** Maximum distance between two endpoints for them to be joined. */
const CHAINING_TOLERANCE = 0.01; // mm

interface Segment {
    a: Vec2;
    b: Vec2;
}

function transform_points(points: Vec2[], matrix: Matrix3 | null): Vec2[] {
    if (!matrix) {
        return points;
    }
    return points.map((p) => matrix.transform(p));
}

function collect_item(
    item: board_items.GraphicItem,
    matrix: Matrix3 | null,
    segments: Segment[],
    rings: Vec2[][],
) {
    if (item.layer != "Edge.Cuts" || !(item instanceof board_items.GraphicItem)) {
        return;
    }

    if (item instanceof board_items.Line) {
        // GrLine / FpLine
        const pts = transform_points([item.start, item.end], matrix);
        segments.push({ a: pts[0]!, b: pts[1]! });
    } else if (item instanceof board_items.Arc) {
        // GrArc / FpArc - approximate the arc with a polyline.
        const pts = transform_points(item.arc.to_polyline(), matrix);
        for (let i = 0; i + 1 < pts.length; i++) {
            segments.push({ a: pts[i]!, b: pts[i + 1]! });
        }
    } else if (item instanceof board_items.Circle) {
        // GrCircle / FpCircle - a circle is always a closed outline.
        const center = matrix ? matrix.transform(item.center) : item.center;
        const edge = matrix ? matrix.transform(item.end) : item.end;
        const radius = center.sub(edge).magnitude;
        if (radius <= 0) {
            return;
        }
        const steps = Math.max(24, Math.min(128, Math.ceil(radius * 8)));
        const ring: Vec2[] = [];
        for (let i = 0; i < steps; i++) {
            const angle = (i / steps) * Math.PI * 2;
            ring.push(
                new Vec2(
                    center.x + Math.cos(angle) * radius,
                    center.y + Math.sin(angle) * radius,
                ),
            );
        }
        rings.push(ring);
    } else if (item instanceof board_items.Rect) {
        // GrRect / FpRect
        const corners = [
            item.start,
            new Vec2(item.end.x, item.start.y),
            item.end,
            new Vec2(item.start.x, item.end.y),
        ];
        rings.push(transform_points(corners, matrix));
    } else if (item instanceof board_items.Poly) {
        // GrPoly / FpPoly - include arcs embedded in the outline.
        const pts: Vec2[] = [];
        for (const pt of item.pts) {
            if (pt instanceof Vec2) {
                pts.push(pt);
            } else {
                // Arc inside a polygon: expand to points (already closed).
                pts.push(...pt.arc.to_polyline());
            }
        }
        const transformed = transform_points(pts, matrix);
        // Drop consecutive duplicates and a repeated closing point.
        const cleaned: Vec2[] = [];
        for (const p of transformed) {
            const last = cleaned.at(-1);
            if (!last || !nearly_equal(last, p)) {
                cleaned.push(p);
            }
        }
        if (cleaned.length > 1 && nearly_equal(cleaned[0]!, cleaned.at(-1)!)) {
            cleaned.pop();
        }
        if (cleaned.length >= 3) {
            rings.push(cleaned);
        }
    }
}

function nearly_equal(a: Vec2, b: Vec2, tolerance = CHAINING_TOLERANCE) {
    return a.sub(b).squared_magnitude <= tolerance * tolerance;
}

function chain_segments(segments: Segment[]): Vec2[][] {
    const rings: Vec2[][] = [];
    const used = new Array<boolean>(segments.length).fill(false);

    for (let i = 0; i < segments.length; i++) {
        if (used[i]) {
            continue;
        }
        const first = segments[i]!;
        used[i] = true;
        const chain: Vec2[] = [first.a, first.b];

        const find_next = (end: Vec2) => {
            for (let j = 0; j < segments.length; j++) {
                if (used[j]) {
                    continue;
                }
                const seg = segments[j]!;
                if (nearly_equal(seg.a, end)) {
                    return { index: j, point: seg.b };
                }
                if (nearly_equal(seg.b, end)) {
                    return { index: j, point: seg.a };
                }
            }
            return null;
        };

        const is_closed = () =>
            chain.length > 2 && nearly_equal(chain[0]!, chain.at(-1)!);

        // Extend the chain at the tail.
        while (!is_closed()) {
            const next = find_next(chain.at(-1)!);
            if (!next) {
                break;
            }
            used[next.index] = true;
            chain.push(next.point);
        }

        // If the tail couldn't close the loop, try extending the head backwards.
        while (!is_closed()) {
            const prev = find_next(chain[0]!);
            if (!prev) {
                break;
            }
            used[prev.index] = true;
            chain.unshift(prev.point);
        }

        if (chain.length > 3 && is_closed()) {
            chain.pop();
            // Drop consecutive duplicates introduced by chaining.
            const cleaned: Vec2[] = [];
            for (const pt of chain) {
                const last = cleaned.at(-1);
                if (!last || !nearly_equal(last, pt)) {
                    cleaned.push(pt);
                }
            }
            if (cleaned.length >= 3) {
                rings.push(cleaned);
            }
        }
        // Open chains are ignored, matching KiCad which only fills closed outlines.
    }

    return rings;
}

function signed_area(ring: Vec2[]): number {
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        area += a.x * b.y - b.x * a.y;
    }
    return area / 2;
}

function point_in_ring(point: Vec2, ring: Vec2[]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!;
        const b = ring[j]!;
        const intersects =
            a.y > point.y != b.y > point.y &&
            point.x <
                ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
        if (intersects) {
            inside = !inside;
        }
    }
    return inside;
}

/**
 * Build filled board outline polygons from the board's Edge.Cuts shapes.
 * Returns an empty array when no closed outline exists.
 */
export function build_board_outline(
    board: board_items.KicadPCB,
): BoardOutlinePolygon[] {
    const segments: Segment[] = [];
    const rings: Vec2[][] = [];

    for (const item of board.drawings) {
        if (item instanceof board_items.GraphicItem) {
            collect_item(item, null, segments, rings);
        }
    }

    for (const fp of board.footprints) {
        const matrix = Matrix3.translation(
            fp.at.position.x,
            fp.at.position.y,
        ).rotate_self((fp.at.rotation * Math.PI) / 180);

        for (const item of fp.items()) {
            if (item instanceof board_items.GraphicItem) {
                collect_item(item, matrix, segments, rings);
            }
        }
    }

    rings.push(...chain_segments(segments));

    // Remove degenerate rings.
    const valid_rings = rings.filter(
        (ring) => ring.length >= 3 && Math.abs(signed_area(ring)) > 1e-6,
    );
    if (valid_rings.length == 0) {
        return [];
    }

    const areas = valid_rings.map((r) => Math.abs(signed_area(r)));
    const parents = valid_rings.map(() => -1);

    // Find the smallest ring that strictly contains each ring's first point.
    for (let i = 0; i < valid_rings.length; i++) {
        let parent = -1;
        const ring_i = valid_rings[i]!;
        for (let j = 0; j < valid_rings.length; j++) {
            const area_i = areas[i]!;
            const area_j = areas[j]!;
            if (i == j || area_j <= area_i) {
                continue;
            }
            if (point_in_ring(ring_i[0]!, valid_rings[j]!)) {
                if (parent < 0 || area_j < areas[parent]!) {
                    parent = j;
                }
            }
        }
        parents[i] = parent;
    }

    const depth = (index: number): number => {
        let d = 0;
        let p = parents[index]!;
        while (p >= 0) {
            d++;
            p = parents[p]!;
        }
        return d;
    };

    const result: BoardOutlinePolygon[] = [];
    for (let i = 0; i < valid_rings.length; i++) {
        if (depth(i) % 2 != 0) {
            // Odd depth is a hole inside an outer outline.
            continue;
        }
        const holes: Vec2[][] = [];
        for (let j = 0; j < valid_rings.length; j++) {
            if (parents[j] == i) {
                holes.push(valid_rings[j]!);
            }
        }
        result.push({ outer: valid_rings[i]!, holes });
    }

    return result;
}