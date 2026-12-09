import type { Vec2 } from "../../ecad-viewer-app/src/base/math";
import { NullRenderer } from "../../ecad-viewer-app/src/graphics/null-renderer";
import { Circle, Polygon, Polyline } from "../../ecad-viewer-app/src/graphics/shapes";
import type { Shape } from "../../ecad-viewer-app/src/graphics/shapes";
import type { Footprint } from "../../ecad-viewer-app/src/kicad/board";
import type { LayerSet } from "../../ecad-viewer-app/src/viewers/board/layers";
import { BoardPainter } from "../../ecad-viewer-app/src/viewers/board/painter";

const layerKinds = new Map([
    ["Cu", "铜层"],
    ["Mask", "阻焊层"],
    ["SilkS", "丝印层"],
    ["Paste", "锡膏层"],
    ["Fab", "装配层"],
    ["CrtYd", "器件庭院层"],
    ["Adhes", "粘胶层"],
]);

export function formatFootprintLayer(name: string): string {
    const kind = layerKinds.get(name.split(".")[1] ?? "");
    return kind ? kind + "（" + name + "）" : name;
}

export function footprintLayersAt(
    source: BoardPainter,
    layers: LayerSet,
    point: Vec2,
    context: CanvasRenderingContext2D | null,
): (footprint: Footprint) => string[] {
    if (!context) {
        return () => [];
    }
    context.lineCap = "round";
    context.lineJoin = "round";

    const physicalLayers = new Set(Array.from(layers.in_ui_order(), (layer) => layer.name));
    const renderer = new NullRenderer();
    const painter = new BoardPainter(renderer, layers, source.theme);
    painter.filter_net = source.filter_net;

    return (footprint) => {
        const hits = new Set<string>();
        for (const name of painter.layers_for(footprint)) {
            const physical = name.startsWith(":") ? name.split(":")[1] : name;
            if (!physical || !physicalLayers.has(physical) || hits.has(physical)) {
                continue;
            }
            const layer = layers.by_name(name);
            if (!layer?.visible || (layer.opacity ?? 1) <= 0) {
                continue;
            }
            renderer.start_layer(name);
            painter.paint_item(layer, footprint);
            if (renderer.end_layer().shapes.some((shape) => shapeContains(shape, point, context))) {
                hits.add(physical);
            }
        }
        return [...hits];
    };
}

function shapeContains(shape: Shape, point: Vec2, context: CanvasRenderingContext2D): boolean {
    if (shape instanceof Circle) {
        return !!shape.color && shape.color.a > 0 && point.sub(shape.center).magnitude <= shape.radius;
    }
    if (!(shape instanceof Polyline || shape instanceof Polygon) || !shape.color || shape.color.a <= 0 || !shape.points.length) {
        return false;
    }
    const path = new Path2D();
    const [start, ...rest] = shape.points;
    path.moveTo(start.x, start.y);
    for (const vertex of rest) {
        path.lineTo(vertex.x, vertex.y);
    }
    if (shape instanceof Polygon) {
        path.closePath();
        return context.isPointInPath(path, point.x, point.y);
    }
    if (shape.width <= 0) {
        return false;
    }
    context.lineWidth = shape.width;
    return context.isPointInStroke(path, point.x, point.y);
}
