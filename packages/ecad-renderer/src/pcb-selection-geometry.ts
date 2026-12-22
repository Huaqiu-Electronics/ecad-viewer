import { Angle, Arc as MathArc, BBox, Matrix3, Vec2 } from "../../ecad-viewer-app/src/base/math";
import type { Camera2 } from "../../ecad-viewer-app/src/base/math";
import { Arc, ArcSegment, Circle, Line, Poly, Via, should_fill } from "../../ecad-viewer-app/src/kicad/board";
import type { Footprint, LineSegment, Pad } from "../../ecad-viewer-app/src/kicad/board";
import { LayerNames } from "../../ecad-viewer-app/src/viewers/board/layers";
import { is_pad_clearance_layer } from "../../ecad-viewer-app/src/viewers/board/pad-clearance";
import { is_pad_label_layer } from "../../ecad-viewer-app/src/viewers/board/pad-labels";
import type { BoardPainter } from "../../ecad-viewer-app/src/viewers/board/painter";

type ShapeBounds = { points: readonly Vec2[]; radius: number };
type Drawing = Footprint["drawings"][number] | Pad["primitives"][number];
type Geometry = ShapeBounds & { layers: readonly string[]; boardAnnotation?: true };
export type SelectionGeometry = readonly Geometry[];

const footprintAnnotationLayers = new Set<string>([
    LayerNames.dwgs_user,
    LayerNames.cmts_user,
    LayerNames.eco1_user,
    LayerNames.eco2_user,
]);

function corners(bounds: BBox): Vec2[] {
    return [
        new Vec2(bounds.x, bounds.y),
        new Vec2(bounds.x2, bounds.y),
        new Vec2(bounds.x, bounds.y2),
        new Vec2(bounds.x2, bounds.y2),
    ];
}

function drawingBounds(drawing: Drawing): ShapeBounds {
    const radius = (drawing.width ?? 0) / 2;
    if (drawing instanceof Line) {
        return { points: [drawing.start, drawing.end], radius };
    }
    if (drawing instanceof Circle) {
        const stroke = should_fill(drawing) ? drawing.width ?? 0 : radius;
        return { points: [drawing.center], radius: drawing.center.sub(drawing.end).magnitude + stroke };
    }
    if (drawing instanceof Arc) {
        return { points: drawing.arc.to_polyline(), radius };
    }
    if (drawing instanceof Poly) {
        return { points: drawing.points, radius };
    }
    return { points: corners(drawing.bbox), radius };
}

function geometry(bounds: ShapeBounds, layers: readonly string[], matrix: Matrix3): Geometry {
    return { points: bounds.points.map((point) => matrix.transform(point)), radius: bounds.radius, layers };
}

function ovalBounds(center: Vec2, width: number, height: number): ShapeBounds {
    const radius = Math.min(width, height) / 2;
    const direction = new Vec2(width / 2 - radius, height / 2 - radius);
    return { points: [center.sub(direction), center.add(direction)], radius };
}

function padGeometry(pad: Pad, footprintMatrix: Matrix3, painter: BoardPainter): SelectionGeometry {
    const localMatrix = Matrix3.translation(pad.at.position.x, pad.at.position.y)
        .rotate_self(Angle.deg_to_rad(pad.at.rotation - pad.parent.at.rotation));
    const matrix = footprintMatrix.multiply(localMatrix);
    const layers = painter.layers_for(pad);
    const isHole = (name: string) => name === LayerNames.pad_holes || name === LayerNames.non_plated_holes;
    // Auxiliary overlays (clearance outlines, labels) are visual aids, not
    // part of the pad copper geometry used for selection hit-testing.
    const isAuxiliary = (name: string) => is_pad_clearance_layer(name) || is_pad_label_layer(name);
    const bodyLayers = layers.filter((layer) => !(pad.drill && isHole(layer)) && !isAuxiliary(layer));
    const origin = new Vec2(0, 0);
    const offset = pad.drill?.offset ?? origin;
    const bodyMatrix = matrix.translate(offset.x, offset.y);
    const shape = pad.shape === "custom" ? pad.options?.anchor : pad.shape;
    let bounds: ShapeBounds;
    if (shape === "circle") {
        bounds = { points: [origin], radius: pad.size.x / 2 };
    } else if (shape === "oval") {
        bounds = ovalBounds(offset, pad.size.x, pad.size.y);
    } else if (shape === "trapezoid") {
        const radius = Math.min(pad.size.x, pad.size.y) * (pad.roundrect_rratio ?? 0);
        const halfWidth = pad.size.x / 2 - radius;
        const halfHeight = pad.size.y / 2 - radius;
        const deltaX = (pad.rect_delta?.x ?? 0) / 2;
        const deltaY = (pad.rect_delta?.y ?? 0) / 2;
        bounds = {
            points: [
                new Vec2(-halfWidth - deltaY, halfHeight + deltaX),
                new Vec2(halfWidth + deltaY, halfHeight - deltaX),
                new Vec2(halfWidth - deltaY, -halfHeight + deltaX),
                new Vec2(-halfWidth + deltaY, -halfHeight - deltaX),
            ],
            radius,
        };
    } else {
        bounds = { points: corners(new BBox(-pad.size.x / 2, -pad.size.y / 2, pad.size.x, pad.size.y)), radius: 0 };
    }
    const result = [geometry(bounds, bodyLayers, bodyMatrix)];
    if (pad.shape === "custom") {
        for (const primitive of pad.primitives) {
            result.push(geometry(drawingBounds(primitive), bodyLayers, bodyMatrix));
        }
    }
    if (pad.drill) {
        const hole = pad.drill.oval
            ? ovalBounds(offset, pad.drill.diameter, pad.drill.width ?? 0)
            : { points: [offset], radius: pad.drill.diameter / 2 };
        result.push(geometry(hole, layers.filter(isHole), matrix));
    }
    return result;
}

export function pcbObjectGeometry(item: Pad | LineSegment | ArcSegment | Via, painter: BoardPainter): SelectionGeometry {
    if (item instanceof Via) {
        return [{ points: [item.at.position], radius: item.size / 2, layers: painter.layers_for(item) }];
    }
    if ("parent" in item) {
        return padGeometry(item, footprintTransform(item.parent), painter);
    }
    const points = item instanceof ArcSegment
        ? MathArc.from_three_points(item.start, item.mid, item.end, item.width).to_polyline()
        : [item.start, item.end];
    return [{ points, radius: item.width / 2, layers: painter.layers_for(item) }];
}

export function footprintTransform(footprint: Footprint): Matrix3 {
    return Matrix3.translation(footprint.at.position.x, footprint.at.position.y)
        .rotate_self(Angle.deg_to_rad(footprint.at.rotation));
}

export function selectionGeometry(footprint: Footprint, painter: BoardPainter): SelectionGeometry {
    const transform = footprintTransform(footprint);
    const sided = footprint.layer === LayerNames.f_cu || footprint.layer === LayerNames.b_cu;
    return [
        ...footprint.drawings.map((drawing) => {
            const part = geometry(drawingBounds(drawing), painter.layers_for(drawing), transform);
            if (sided && footprintAnnotationLayers.has(drawing.layer)) {
                part.boardAnnotation = true;
            }
            return part;
        }),
        ...footprint.pads.flatMap((pad) => padGeometry(pad, transform, painter)),
    ];
}

export function visibleBounds(
    geometry: SelectionGeometry,
    visibleLayers: ReadonlySet<string>,
    camera: Camera2,
): BBox | undefined {
    return projectedBounds(geometry, camera, (part) => part.layers.some((layer) => visibleLayers.has(layer)));
}

export function footprintBounds(geometry: SelectionGeometry, origin: Vec2, camera: Camera2): BBox {
    const anchor = new BBox(origin.x - 0.25, origin.y - 0.25, 0.5, 0.5);
    const anchorBounds = BBox.from_points(corners(anchor).map((point) => camera.world_to_screen(point)));
    const geometryBounds = projectedBounds(geometry, camera, (part) => !part.boardAnnotation);
    return geometryBounds ? BBox.combine([anchorBounds, geometryBounds]) : anchorBounds;
}

export function footprintWorldBounds(geometry: SelectionGeometry, origin: Vec2): BBox | undefined {
    const bounds = projectedBounds(geometry, undefined, () => true);
    if (bounds?.valid) {
        return bounds;
    }
    if (Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
        return new BBox(origin.x - 0.25, origin.y - 0.25, 0.5, 0.5);
    }
}

function projectedBounds(
    geometry: SelectionGeometry,
    camera: Camera2 | undefined,
    includes: (part: Geometry) => boolean,
): BBox | undefined {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const item of geometry) {
        if (!includes(item)) {
            continue;
        }
        const padding = item.radius * (camera?.zoom ?? 1);
        for (const point of item.points) {
            const { x, y } = camera ? camera.world_to_screen(point) : point;
            left = Math.min(left, x - padding);
            top = Math.min(top, y - padding);
            right = Math.max(right, x + padding);
            bottom = Math.max(bottom, y + padding);
        }
    }
    if (Number.isFinite(left) && Number.isFinite(top) && Number.isFinite(right) && Number.isFinite(bottom)) {
        return BBox.from_corners(left, top, right, bottom);
    }
}

export function matchesSelection(bounds: BBox, rectangle: BBox, crossing: boolean): boolean {
    if (crossing) {
        return bounds.x <= rectangle.x2 && bounds.x2 >= rectangle.x &&
            bounds.y <= rectangle.y2 && bounds.y2 >= rectangle.y;
    }
    return rectangle.x <= bounds.x && rectangle.x2 >= bounds.x2 &&
        rectangle.y <= bounds.y && rectangle.y2 >= bounds.y2;
}
