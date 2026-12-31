/*
    Copyright (c) 2023 Alethea Katherine Flowers.
    Published under the standard MIT License.
    Full text available at: https://opensource.org/licenses/MIT
*/

import { boardProto as B, commonProto as C } from "kicad-parser";

type Pt = { x: number; y: number };

/**
 * Express a footprint-frame (sx, sy) scale in a frame rotated by relOrientDeg.
 * Mirrors KiCad's `scaleInChildFrame` in pcbnew/pad.cpp:
 *   localSx = sx * cos² + sy * sin²
 *   localSy = sx * sin² + sy * cos²
 * Needed because a pad's size is defined in the pad frame, which may be rotated
 * relative to the footprint frame; non-uniform scale does not commute with that
 * rotation.
 */
export function scaleInChildFrame(
    sx: number,
    sy: number,
    relOrientDeg: number,
): { x: number; y: number } {
    const rad = (relOrientDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return {
        x: sx * c * c + sy * s * s,
        y: sx * s * s + sy * c * c,
    };
}

function scalePt(p: Pt | undefined, sx: number, sy: number): Pt | undefined {
    return p ? { x: p.x * sx, y: p.y * sy } : p;
}

function scaleNum(v: number | undefined, s: number): number | undefined {
    return typeof v === "number" ? v * s : v;
}

function scaleStroke(
    stroke: C.I_Stroke | undefined,
    avg: number,
): C.I_Stroke {
    if (!stroke) return stroke!;
    return { ...stroke, width: scaleNum(stroke.width, avg) as number };
}

function scaleEffects(
    effects: C.I_Effects | undefined,
    sx: number,
    sy: number,
    avg: number,
): C.I_Effects {
    if (!effects) return effects!;
    const font = effects.font;
    return {
        ...effects,
        font: font
            ? {
                  ...font,
                  size: scalePt(font.size, sx, sy) as C.I_Font["size"],
                  thickness: scaleNum(font.thickness, avg) as number,
              }
            : font,
    };
}

function scaleAt(
    at: C.I_At | undefined,
    sx: number,
    sy: number,
): C.I_At | undefined {
    if (!at) return at;
    return { ...at, position: scalePt(at.position, sx, sy) as Pt };
}

function scaleGraphic<T extends B.I_Line | B.I_Circle | B.I_Arc | B.I_Rect | B.I_Poly>(
    item: T,
    sx: number,
    sy: number,
    avg: number,
): T {
    const width = scaleNum(item.width, avg) as number;
    const stroke = scaleStroke(item.stroke, avg);

    if ("center" in item) {
        const center = scalePt(item.center, sx, sy) as Pt;
        // KiCad's circular graphics use a uniform (average) linear factor so
        // they remain circular under non-uniform footprint scaling.
        const radius = Math.hypot(item.end.x - item.center.x, item.end.y - item.center.y) * avg;
        return {
            ...item,
            center,
            end: { x: center.x + radius, y: center.y },
            width,
            stroke,
        };
    }
    if ("mid" in item) {
        return {
            ...item,
            start: scalePt(item.start, sx, sy) as Pt,
            mid: scalePt(item.mid, sx, sy) as Pt,
            end: scalePt(item.end, sx, sy) as Pt,
            width,
            stroke,
        };
    }
    if ("pts" in item) {
        return {
            ...item,
            pts: item.pts.map((pt) =>
                "mid" in pt
                    ? (scaleGraphic(pt, sx, sy, avg) as B.I_Arc)
                    : (scalePt(pt, sx, sy) as Pt),
            ),
            width,
            stroke,
        };
    }
    return {
        ...item,
        start: scalePt(item.start, sx, sy) as Pt,
        end: scalePt(item.end, sx, sy) as Pt,
        width,
        stroke,
    };
}

function scaleTextItem<T extends B.I_FpText>(
    item: T,
    sx: number,
    sy: number,
    avg: number,
): T {
    return {
        ...item,
        at: scaleAt(item.at, sx, sy) as C.I_At,
        effects: scaleEffects(item.effects, sx, sy, avg),
    };
}

function scalePad(
    pad: B.I_Pad,
    sx: number,
    sy: number,
    avg: number,
    fpRotation: number,
): B.I_Pad {
    // The pad angle in the file is a board-frame absolute angle; the child
    // frame rotation relative to the footprint determines how (sx, sy) map to
    // the pad's own width/height axes.
    const relOrient = (pad.at?.rotation ?? 0) - fpRotation;
    const local = scaleInChildFrame(sx, sy, relOrient);
    const size =
        pad.shape === "circle"
            ? scalePt(pad.size, avg, avg)
            : scalePt(pad.size, local.x, local.y);

    let drill: B.I_PadDrill | undefined = pad.drill;
    if (drill) {
        const drillSx = drill.oval ? local.x : avg;
        const drillSy = drill.oval ? local.y : avg;
        drill = {
            ...drill,
            diameter: scaleNum(drill.diameter, drillSx) as number,
            width: scaleNum(drill.width, drillSy) as number,
            offset: scalePt(drill.offset, local.x, local.y),
        };
    }

    return {
        ...pad,
        at: scaleAt(pad.at, sx, sy) as C.I_At,
        size: size as B.I_Pad["size"],
        rect_delta: scalePt(pad.rect_delta, local.x, local.y) as Pt,
        drill,
        primitives: pad.primitives?.map((p) =>
            scaleGraphic(p, sx, sy, avg),
        ) as B.I_Pad["primitives"],
    };
}

/**
 * KiCad 10.99/11 stores footprint children in the library frame and applies
 * `Apply(p) = R(rotate) * S(sx, sy) * p + translate` on load. Normalize the
 * library-frame coordinates and sizes once when constructing the app-level
 * `Footprint`, so all downstream painters, selection geometry, bounding boxes
 * and hit testing (which assume `T * R` with board-oriented sizes) agree.
 *
 * For unit scale this returns the input unchanged.
 */
export function validFootprintScale(v: number | undefined): number {
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 1;
}

export function applyFootprintScale(data: B.I_Footprint): B.I_Footprint {
    const sx = validFootprintScale(data.scale?.x);
    const sy = validFootprintScale(data.scale?.y);
    const scale = { x: sx, y: sy };
    if (sx === 1 && sy === 1) return { ...data, scale };

    const avg = (sx + sy) / 2;
    const fpRotation = data.at?.rotation ?? 0;

    return {
        ...data,
        scale,
        properties_kicad_8: data.properties_kicad_8?.map((p) => ({
            ...p,
            at: scaleAt(p.at, sx, sy) as C.I_At,
            effects: scaleEffects(p.effects, sx, sy, avg),
        })),
        fp_texts: data.fp_texts?.map((t) => scaleTextItem(t, sx, sy, avg)),
        drawings: data.drawings?.map((d) => scaleGraphic(d, sx, sy, avg)),
        pads: data.pads?.map((p) => scalePad(p, sx, sy, avg, fpRotation)),
        zones: data.zones?.map((z) => ({
            ...z,
            polygons: z.polygons?.map((p) => scaleGraphic(p, sx, sy, avg)),
            filled_polygons: z.filled_polygons?.map((p) =>
                scaleGraphic(p, sx, sy, avg),
            ),
            min_thickness: scaleNum(z.min_thickness, avg) as number,
            hatch:
                z.hatch && typeof z.hatch.pitch === "number"
                    ? { ...z.hatch, pitch: z.hatch.pitch * avg }
                    : z.hatch,
        })),
    };
}
