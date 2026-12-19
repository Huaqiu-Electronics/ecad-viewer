/**
 * Legacy pad-only bounds retained for existing helper consumers.
 * Current viewer geometry and picking use the core footprint.bbox, which also
 * includes non-text drawings. This helper must not replace the core getter.
 */

export interface Extent {
    x: number;
    y: number;
    w: number;
    h: number;
}

export function footprintExtent(fp: unknown): Extent | undefined {
    const footprint = fp as {
        at?: { position?: { x: number; y: number } };
        pads?: readonly { bbox?: Extent }[];
    };
    const at = footprint.at?.position;

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const pad of footprint.pads ?? []) {
        const bbox = pad.bbox;
        if (bbox === undefined) continue;
        if (!Number.isFinite(bbox.x) || !Number.isFinite(bbox.y)) continue;
        if (!Number.isFinite(bbox.w) || !Number.isFinite(bbox.h)) continue;
        minX = Math.min(minX, bbox.x);
        minY = Math.min(minY, bbox.y);
        maxX = Math.max(maxX, bbox.x + bbox.w);
        maxY = Math.max(maxY, bbox.y + bbox.h);
    }

    if (!Number.isFinite(minX)) {
        if (at === undefined) return undefined;
        return { x: at.x - 2, y: at.y - 2, w: 4, h: 4 };
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
