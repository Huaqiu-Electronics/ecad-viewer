import { BBox, Vec2 } from "../../../ecad-viewer-app/src/base/math";
import { Viewer } from "../../../ecad-viewer-app/src/viewers/base/viewer";

type FocusKind = "pcb" | "schematic";
type ZoomSample = readonly [heightInTextUnits: number, factor: number];

interface FocusProfile {
    readonly textHeight: number;
    readonly samples: readonly [ZoomSample, ...ZoomSample[]];
}

interface FocusResult {
    readonly zoom: number;
    readonly center: Vec2;
}

// KiCad 10 ZoomFitCrossProbeBBox uses different context margins for the two editors.
const profiles: Record<FocusKind, FocusProfile> = {
    pcb: {
        textHeight: 1,
        samples: [
            [1, 8], [1.5, 5], [3, 3], [4.5, 2.5], [8, 2],
            [12, 1.7], [16, 1.5], [24, 1.3], [32, 1],
        ],
    },
    schematic: {
        textHeight: 1.27,
        samples: [
            [1.25, 16], [2.5, 12], [5, 8], [6, 6],
            [10, 4], [20, 2], [40, 1.5], [100, 1],
        ],
    },
};

function interpolateZoomFactor(samples: FocusProfile["samples"], height: number): number {
    let [start, factor] = samples[0];
    if (height <= start) {
        return factor;
    }
    for (const [end, next] of samples) {
        if (height <= end) {
            return factor + (next - factor) * (height - start) / (end - start);
        }
        start = end;
        factor = next;
    }
    return factor;
}

function calculateFocusZoom(bounds: BBox, viewport: BBox, zoom: number, profile: FocusProfile): number {
    // KiCad pads both axes by 20% of the width on each side.
    const margin = bounds.w * 0.2;
    const width = bounds.w + 2 * margin;
    const height = bounds.h + 2 * margin;
    const factor = interpolateZoomFactor(profile.samples, height / profile.textHeight);
    const ratio = Math.max(width / viewport.w, height / viewport.h * factor);
    if (ratio >= 0.5 && ratio <= 1) {
        return zoom;
    }
    return Math.min(Viewer.MaxZoom, Math.max(Viewer.MinZoom, zoom / ratio));
}

function shouldCenter(viewport: BBox, target: Vec2): boolean {
    const inset = viewport.w * 0.1;
    return (
        target.x < viewport.x + inset ||
        target.x > viewport.x2 - inset ||
        target.y < viewport.y + inset ||
        target.y > viewport.y2 - inset
    );
}

function finiteBounds(box: BBox): boolean {
    return [box.x, box.y, box.x2, box.y2].every(Number.isFinite);
}

export function calculateCrossProbeFocus(
    kind: FocusKind,
    bounds: BBox,
    viewport: BBox,
    currentZoom: number,
    focusPoint: Vec2 = bounds.center,
): FocusResult | undefined {
    if (
        !finiteBounds(bounds) || bounds.w <= 0 ||
        !finiteBounds(viewport) || viewport.w <= 0 || viewport.h <= 0 ||
        !Number.isFinite(currentZoom) || currentZoom <= 0 ||
        !Number.isFinite(focusPoint.x) || !Number.isFinite(focusPoint.y)
    ) {
        return;
    }

    const zoom = calculateFocusZoom(bounds, viewport, currentZoom, profiles[kind]);
    const width = viewport.w * currentZoom / zoom;
    const height = viewport.h * currentZoom / zoom;
    const center = viewport.center;
    const afterZoom = new BBox(center.x - width / 2, center.y - height / 2, width, height);
    if (!shouldCenter(afterZoom, focusPoint) && afterZoom.contains(bounds)) {
        return { zoom, center };
    }

    // A clicked symbol can be near one end of a multi-selection.
    const focused = new BBox(focusPoint.x - width / 2, focusPoint.y - height / 2, width, height);
    return { zoom, center: focused.contains(bounds) ? focusPoint : bounds.center };
}

export function focusHighlightedBounds(
    viewer: Viewer,
    kind: FocusKind,
    boxes: readonly BBox[],
    focusPoint?: Vec2,
): boolean | "waiting" {
    if (!boxes.length) {
        return false;
    }
    const camera = viewer.viewport.camera;
    if (camera.viewport_size.x <= 0 || camera.viewport_size.y <= 0) {
        return "waiting";
    }
    const result = calculateCrossProbeFocus(kind, BBox.combine(boxes.filter(finiteBounds)), camera.bbox, camera.zoom, focusPoint);
    if (!result) {
        return false;
    }
    camera.zoom = result.zoom;
    camera.center.set(result.center.x, result.center.y);
    viewer.draw();
    return true;
}
