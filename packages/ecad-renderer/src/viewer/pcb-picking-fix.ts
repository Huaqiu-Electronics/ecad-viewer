/** Preserve pad dispatch names in bundles; footprint bounds belong to the core. */
import { t } from "./i18n";

interface PadLike {
    constructor: { name: string };
}

interface FootprintLike {
    pads?: readonly PadLike[];
}

interface BoardViewerLike {
    document?: { footprints?: unknown };
    load?: (src: unknown) => Promise<void> | void;
}

function toFootprints(list: unknown): FootprintLike[] {
    if (Array.isArray(list)) return list as FootprintLike[];
    const values = (
        list as { values?: () => Iterable<FootprintLike> } | undefined
    )?.values;
    if (typeof values === "function") return [...values.call(list)];
    return [];
}

/** Restore the class name used by the legacy board visitor dispatch. */
function renamePadClass(footprints: readonly FootprintLike[]): boolean {
    for (const footprint of footprints) {
        const pad = footprint.pads?.[0];
        if (pad === undefined) continue;
        const klass = pad.constructor;
        if (klass === undefined || klass.name === "Pad") return false;
        try {
            Object.defineProperty(klass, "name", {
                value: "Pad",
                configurable: true,
            });
            return true;
        } catch {
            return false;
        }
    }
    return false;
}

/** Repair pad dispatch if needed, without changing footprint geometry. */
export async function installPcbPickingFixes(viewer: unknown): Promise<boolean> {
    const live = viewer as BoardViewerLike | null;
    const document = live?.document;
    if (document === undefined || document === null) return false;
    if (!renamePadClass(toFootprints(document.footprints))) return false;

    // Rebuild the existing document's picking table after restoring pad dispatch.
    try {
        await live?.load?.(document);
    } catch (cause) {
        console.warn(t("ecad.failedToRebuildThePcb"), cause);
    }
    return true;
}
