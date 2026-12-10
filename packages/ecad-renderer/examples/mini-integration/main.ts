import { BoardParser, SchematicParser } from "@huaqiu/kicad-sexpr-parser";
import {
    renderFootprint,
    renderPcb,
    renderSchematic,
    renderSymbol,
} from "@huaqiu/ecad-renderer";
import type {
    EntityRef,
    PcbSelectionItem,
    RendererSelectionOperation,
    SchematicSelectionItem,
} from "@huaqiu/ecad-renderer";

type SelectedItem = PcbSelectionItem | SchematicSelectionItem;

async function asset(name: string) {
    const response = await fetch(`./assets/${name}`);
    if (!response.ok) throw new Error(`Unable to load ${name}`);
    return response.text();
}

/** One line per item, so the status bar doubles as a worked selection example. */
function describe(item: SelectedItem): string {
    switch (item.kind) {
        case "pcb-footprint":
            return `footprint ${item.reference || item.id}`;
        case "pcb-pad":
            return `pad ${item.reference}.${item.data.number}`;
        case "pcb-track":
            return "track";
        case "pcb-via":
            return "via";
        case "sch-symbol":
            return `symbol ${item.reference || item.id}`;
        case "sch-wire":
            return "wire";
        case "sch-bus":
            return "bus";
        case "sch-label":
            return `label ${item.text}`;
        case "sch-junction":
            return "junction";
        case "sch-no-connect":
            return "no-connect";
        case "sch-sheet":
            return `sheet ${item.name}`;
    }
}

/**
 * Renders the committed selection under a canvas. The renderer reports
 * references for removals and full items otherwise, so the example keeps its
 * own list and applies each operation to it.
 */
function selectionReporter<Item extends EntityRef>(
    canvas: HTMLCanvasElement,
    describeItem: (item: Item) => string,
) {
    const status = document.createElement("p");
    status.className = "status";
    canvas.after(status);

    let selected: readonly Item[] = [];
    const key = (ref: EntityRef) => `${ref.kind}:${ref.id}`;
    const render = () => {
        status.textContent = selected.length
            ? `${selected.length} selected — ${selected.map(describeItem).join(", ")}`
            : "Click an item, or drag a box (shift adds, shift+ctrl removes).";
    };
    render();

    return {
        onCommit(operation: RendererSelectionOperation<Item>) {
            const removed = new Set(operation.items.map(key));
            switch (operation.mode) {
                case "replace":
                    selected = [...operation.items];
                    break;
                case "add":
                    selected = [...selected, ...operation.items];
                    break;
                case "remove":
                    selected = selected.filter((item) => !removed.has(key(item)));
                    break;
            }
            render();
        },
    };
}

async function main() {
    const [symbolSource, footprintSource, schematicSource, pcbSource] =
        await Promise.all([
            asset("LMV761MAX_NOPB.kicad_sym"),
            asset("LMV761MAX_NOPB.kicad_mod"),
            asset("M5Pi.kicad_sch"),
            asset("M5Pi.kicad_pcb"),
        ]);

    const symbol = new SchematicParser().parseLibSymbols(symbolSource)[0];
    if (!symbol) throw new Error("Fixture has no symbol");

    const board = new BoardParser().parse(
        `(kicad_pcb (version 20240108) (generator "ecad-renderer-example") ${footprintSource})`,
    );
    const footprint = board.footprints[0];
    if (!footprint) throw new Error("Fixture has no footprint");

    const schematic = new SchematicParser().parse(schematicSource);
    const pcb = new BoardParser().parse(pcbSource);

    const symbolCanvas = document.querySelector<HTMLCanvasElement>("#symbol")!;
    const footprintCanvas =
        document.querySelector<HTMLCanvasElement>("#footprint")!;
    const schematicCanvas =
        document.querySelector<HTMLCanvasElement>("#schematic")!;
    const pcbCanvas = document.querySelector<HTMLCanvasElement>("#pcb")!;

    const [, , schematicRender, pcbRender] = await Promise.all([
        renderSymbol(symbol, { canvas: symbolCanvas, interactive: true }),
        renderFootprint(footprint, {
            canvas: footprintCanvas,
            interactive: true,
        }),
        renderSchematic(schematic, {
            canvas: schematicCanvas,
            selection: selectionReporter<SchematicSelectionItem>(
                schematicCanvas,
                describe,
            ),
        }),
        renderPcb(pcb, {
            canvas: pcbCanvas,
            selection: selectionReporter<PcbSelectionItem>(pcbCanvas, describe),
        }),
    ]);

    // Both entrypoints expose the same handle the host can drive from code.
    console.log(
        `selectable: ${schematicRender.selection?.listItems().length ?? 0} schematic items, ${pcbRender.selection?.listItems().length ?? 0} PCB items`,
    );
}

// The renderer suppresses the browser's default context menu on its canvases
// by default (right-drag pans), so hosts don't need their own handler here.

main().catch((error: unknown) => {
    document.body.insertAdjacentHTML(
        "beforeend",
        `<pre>${String(error)}</pre>`,
    );
    console.error(error);
});
