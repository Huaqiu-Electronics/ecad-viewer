import type { KicadSch, LibSymbol, PinDefinition, SchematicSymbol } from "../../ecad-viewer-app/src/kicad/schematic";
import type {
    EntityRef,
    RendererSelection,
    RendererSelectionOperation,
    SchematicPin,
    SchematicPreviewSymbolItem,
    SchematicSelectionItem,
    SchematicSymbolItem,
} from "./types";

function describePins(symbol: SchematicSymbol): readonly SchematicPin[] {
    const library = symbol.parent.lib_symbols?.by_name(symbol.lib_name ?? symbol.lib_id);
    const libraryPinNumbers = new Set<string>();
    const activePinDefinitions = new Map<string, PinDefinition>();

    function indexLibraryPins(librarySymbol: LibSymbol, appliesToInstance: boolean): void {
        for (const definition of librarySymbol.pins) {
            const number = definition.number.text;
            libraryPinNumbers.add(number);
            if (appliesToInstance && !activePinDefinitions.has(number)) {
                activePinDefinitions.set(number, definition);
            }
        }
        for (const child of librarySymbol.children) {
            const matchesUnit = !symbol.unit || !child.unit || child.unit === symbol.unit;
            const matchesStyle = !child.style || child.style === symbol.convert;
            indexLibraryPins(child, appliesToInstance && matchesUnit && matchesStyle);
        }
    }

    if (library) {
        indexLibraryPins(library, true);
    }

    const pinsByNumber = new Map<string, SchematicPin>();
    for (const pin of symbol.pins) {
        const { number } = pin;
        if (!number || pinsByNumber.has(number)) {
            continue;
        }
        const definition = activePinDefinitions.get(number);
        // Pins defined only for other units or styles cannot appear in this instance.
        if (!definition && libraryPinNumbers.has(number)) {
            continue;
        }
        const alternate = definition?.alternates?.find((alternate) => alternate.name === pin.alternate);
        const name = alternate?.name ?? definition?.name.text;
        const electricalType = alternate?.type ?? definition?.type;
        pinsByNumber.set(number, {
            number,
            ...(name && { name }),
            ...(electricalType && { electricalType }),
        });
    }
    return [...pinsByNumber.values()];
}

function previewSymbol(
    item: SchematicSymbolItem,
    schematic: KicadSch,
    sheetPath: string | undefined,
): SchematicPreviewSymbolItem {
    const symbol = schematic.symbols.get(item.data.uuid);
    const instance = sheetPath ? symbol?.instances.get(sheetPath) : undefined;
    const value = instance?.value ?? symbol?.value;
    const libraryId = symbol?.lib_id || symbol?.lib_name;
    const footprint = instance?.footprint ?? symbol?.footprint;

    return {
        kind: "schematic-symbol",
        id: item.id,
        reference: symbol?.reference_for(sheetPath) ?? item.reference,
        data: {
            ...(value && { value }),
            ...(libraryId && { libraryId }),
            ...(footprint && { footprint }),
            pins: symbol ? describePins(symbol) : [],
        },
    };
}

export function toSchematicPreviewOperation(
    operation: RendererSelectionOperation<SchematicSelectionItem>,
    schematic: KicadSch,
    sheetPath: string | undefined,
): RendererSelectionOperation<SchematicPreviewSymbolItem> {
    if (operation.mode === "remove") {
        return {
            mode: "remove",
            items: operation.items
                .filter(({ kind }) => kind === "sch-symbol")
                .map(({ id }) => ({ kind: "schematic-symbol", id })),
        };
    }
    return {
        mode: operation.mode,
        items: operation.items
            .filter((item) => item.kind === "sch-symbol")
            .map((item) => previewSymbol(item, schematic, sheetPath)),
    };
}

export function schematicPreviewController(
    selection: RendererSelection<SchematicSelectionItem>,
    schematic: KicadSch,
    sheetPath: () => string | undefined,
): RendererSelection<SchematicPreviewSymbolItem> {
    function symbolRef({ id }: EntityRef<"schematic-symbol">): EntityRef<"sch-symbol"> {
        return { kind: "sch-symbol", id };
    }

    // DSH currently displays symbols. Direct npm callbacks retain all seven schematic kinds.
    selection.setBoxSelectionKinds(["sch-symbol"]);
    return {
        restoreSelection(items) {
            const refs = items.map(symbolRef);
            if (selection.restoreSelection) {
                selection.restoreSelection(refs);
            } else {
                selection.applySelection(refs);
            }
        },
        applySelection(items) {
            selection.applySelection(items.map(symbolRef));
        },
        readItem(ref) {
            const item = selection.readItem(symbolRef(ref));
            return item?.kind === "sch-symbol" ? previewSymbol(item, schematic, sheetPath()) : undefined;
        },
        listItems() {
            return selection.listItems()
                .filter((item) => item.kind === "sch-symbol")
                .map((item) => previewSymbol(item, schematic, sheetPath()));
        },
        setBoxSelectionKinds(kinds) {
            selection.setBoxSelectionKinds(kinds.map(() => "sch-symbol"));
        },
        setClickSelectionKinds(kinds) {
            selection.setClickSelectionKinds?.(kinds.map(() => "sch-symbol"));
        },
    };
}
