import type { BBox } from "../../ecad-viewer-app/src/base/math";
import type { Camera2, Vec2 } from "../../ecad-viewer-app/src/base/math";
import { NullRenderer } from "../../ecad-viewer-app/src/graphics/null-renderer";
import { Circle, Polygon, Polyline } from "../../ecad-viewer-app/src/graphics/shapes";
import type { Shape } from "../../ecad-viewer-app/src/graphics/shapes";
import { Pad } from "../../ecad-viewer-app/src/kicad/board";
import type { ArcSegment, Footprint, LineSegment, Via } from "../../ecad-viewer-app/src/kicad/board";
import type { LayerSet } from "../../ecad-viewer-app/src/viewers/board/layers";
import { BoardPainter } from "../../ecad-viewer-app/src/viewers/board/painter";
import { footprintTransform } from "./pcb-selection-geometry";
import type { SelectionGeometry } from "./pcb-selection-geometry";

function pointDistanceSquared(point: Vec2, start: Vec2, end: Vec2): number {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared > 0
        ? ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
        : 0;
    const t = Math.max(0, Math.min(1, fraction));
    return (point.x - start.x - t * dx) ** 2 + (point.y - start.y - t * dy) ** 2;
}

function pointBoxDistanceSquared(point: Vec2, box: BBox): number {
    const dx = Math.max(box.x - point.x, 0, point.x - box.x2);
    const dy = Math.max(box.y - point.y, 0, point.y - box.y2);
    return dx * dx + dy * dy;
}

function segmentTouchesBox(start: Vec2, end: Vec2, box: BBox): boolean {
    let enter = 0;
    let leave = 1;
    for (const [position, delta, lower, upper] of [
        [start.x, end.x - start.x, box.x, box.x2],
        [start.y, end.y - start.y, box.y, box.y2],
    ]) {
        if (delta === 0) {
            if (position < lower || position > upper) {
                return false;
            }
            continue;
        }
        const a = (lower - position) / delta;
        const b = (upper - position) / delta;
        enter = Math.max(enter, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
        if (enter > leave) {
            return false;
        }
    }
    return true;
}

function segmentStrokeTouchesBox(start: Vec2, end: Vec2, box: BBox, radius: number): boolean {
    if (segmentTouchesBox(start, end, box)) {
        return true;
    }
    if (radius === 0) {
        return false;
    }
    const squared = radius * radius;
    return pointBoxDistanceSquared(start, box) <= squared
        || pointBoxDistanceSquared(end, box) <= squared
        || [box.top_left, box.top_right, box.bottom_left, box.bottom_right].some(
            (point) => pointDistanceSquared(point, start, end) <= squared,
        );
}

function overlaps(shape: Shape, camera: Camera2, box: BBox): boolean {
    if (shape instanceof Circle) {
        return Boolean(shape.color && shape.color.a > 0)
            && pointBoxDistanceSquared(camera.world_to_screen(shape.center), box) <= (shape.radius * camera.zoom) ** 2;
    }
    if (!(shape instanceof Polyline || shape instanceof Polygon) || !shape.color || shape.color.a <= 0) {
        return false;
    }
    const points = shape.points.map((point) => camera.world_to_screen(point));
    if (shape instanceof Polyline) {
        const radius = shape.width * camera.zoom / 2;
        return points.some((point, index) => segmentStrokeTouchesBox(points[index - 1] ?? point, point, box, radius));
    }

    const corner = box.top_left;
    let containsCorner = false;
    for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (segmentTouchesBox(a, b, box)) {
            return true;
        }
        if ((a.y > corner.y) !== (b.y > corner.y)
            && corner.x < a.x + (b.x - a.x) * (corner.y - a.y) / (b.y - a.y)) {
            containsCorner = !containsCorner;
        }
    }
    return containsCorner;
}

type CrossingItem = Footprint | Pad | LineSegment | ArcSegment | Via;
type LayerShapes = Map<string, readonly Shape[] | undefined>;

export function createSelectionCrossingTest(source: BoardPainter, getLayers: () => LayerSet) {
    const renderer = new NullRenderer();
    let state: {
        viewerLayers: LayerSet;
        painter: BoardPainter;
        cache: WeakMap<CrossingItem, LayerShapes>;
    } | undefined;
    return (
        item: CrossingItem,
        geometry: SelectionGeometry,
        visibleLayers: ReadonlySet<string>,
        camera: Camera2,
        rectangle: BBox,
    ): boolean => {
        const viewLayers = getLayers();
        if (state?.viewerLayers !== viewLayers) {
            state = {
                viewerLayers: viewLayers,
                painter: new BoardPainter(renderer, viewLayers, source.theme),
                cache: new WeakMap(),
            };
        }
        const { cache, painter } = state;
        let layers = cache.get(item);
        if (!layers) {
            layers = new Map();
            for (const part of geometry) {
                for (const name of part.layers) {
                    layers.set(name, undefined);
                }
            }
            cache.set(item, layers);
        }
        for (const [name, cached] of layers) {
            if (!visibleLayers.has(name)) {
                continue;
            }
            let shapes = cached;
            if (!shapes) {
                const layer = viewLayers.by_name(name);
                if (!layer) {
                    continue;
                }
                renderer.start_layer(name);
                renderer.state.push();
                if (item instanceof Pad) {
                    renderer.state.multiply(footprintTransform(item.parent));
                }
                painter.paint_item(layer, item);
                renderer.state.pop();
                shapes = renderer.end_layer().shapes;
                layers.set(name, shapes);
            }
            if (shapes.some((shape) => overlaps(shape, camera, rectangle))) {
                return true;
            }
        }
        return false;
    };
}
