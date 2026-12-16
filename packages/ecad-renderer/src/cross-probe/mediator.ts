import type { Pcb } from "../types";
import { createProbeIndex, footprintCounts, toPcb, toSchematic, type CrossProbeProject, type ProbeIndex } from "./matching";

interface ProbeControl {
    onSelectionApplied?: () => void;
    onSelectionDisposed?: () => void;
    selectedComponentIds(): string[];
    clearLocalSelection(): void;
    setHighlight(ids: readonly string[]): void;
    readonly focusFootprintId?: string;
    focusHighlight?(): void;
    cancelGesture(): void;
}

type Drawing = { kind: "pcb"; board: Pcb } | {
    kind: "schematic";
    sheetPath: string;
    onSheets?: (counts: ReadonlyMap<string, number>) => void;
    onFocus?: (sheetPath: string) => void;
};
type Binding = { control?: ProbeControl } & Drawing;

/** One instance belongs to one review tab and one pair of files. */
export class CrossProbeMediator {
    #pcb?: Binding;
    #schematic?: Binding;
    #source?: Binding;
    #index?: ProbeIndex;
    #disposed = false;
    #navigate = false;
    #focusId?: string;

    constructor(private readonly project: CrossProbeProject) {}

    // Reserve before async mount. A late completion cannot replace a newer canvas.
    begin(drawing: Drawing) {
        if (this.#disposed) {
            return;
        }
        const binding: Binding = { ...drawing };
        if (drawing.kind === "pcb") {
            this.#detach(this.#pcb);
            this.#pcb = binding;
        } else {
            this.#detach(this.#schematic);
            this.#schematic = binding;
        }
        return {
            attach: (control: ProbeControl) => {
                if (binding !== this.#pcb && binding !== this.#schematic) {
                    return;
                }
                binding.control = control;
                control.onSelectionApplied = () => this.#accept(binding);
                control.onSelectionDisposed = () => this.#detach(binding);
                this.#projectSelection();
            },
            detach: () => this.#detach(binding),
        };
    }

    #accept(binding: Binding) {
        if (this.#source !== binding) {
            this.#source?.control?.clearLocalSelection();
            binding.control?.setHighlight([]);
            this.#source = binding;
        }
        this.#navigate = binding === this.#pcb;
        this.#focusId = binding.control?.focusFootprintId;
        this.#projectSelection();
    }

    #projectSelection() {
        const pcb = this.#pcb;
        const sch = this.#schematic;
        if (
            !this.#source ||
            pcb?.kind !== "pcb" ||
            sch?.kind !== "schematic" ||
            !pcb.control ||
            !sch.control
        ) {
            return;
        }
        const fromBoard = this.#source === pcb;
        const target = fromBoard ? sch.control : pcb.control;
        const ids = this.#source.control?.selectedComponentIds() ?? [];
        if (!fromBoard || !ids.length) {
            sch.onSheets?.(new Map());
        }
        if (!ids.length) {
            target.setHighlight([]);
            return;
        }
        try {
            this.#index ??= createProbeIndex(this.project, pcb.board);
            const index = this.#index;
            if (!fromBoard) {
                target.setHighlight(toPcb(index, sch.sheetPath, ids));
                return;
            }

            sch.onSheets?.(footprintCounts(index, ids));
            const current = toSchematic(index, sch.sheetPath, ids);
            target.setHighlight(current);
            if (!sch.onFocus) {
                return;
            }

            // Consume navigation once. Manual sheet changes must never bounce back.
            if (this.#navigate) {
                this.#navigate = false;
                const focus = this.#focusId;
                const wanted = focus && ids.includes(focus) ? [focus] : ids;
                if (!toSchematic(index, sch.sheetPath, wanted).length) {
                    const next = this.project.sheets.find(sheet =>
                        toSchematic(index, sheet.sheetPath, wanted).length > 0);
                    if (next) {
                        sch.onFocus(next.sheetPath);
                        return;
                    }
                }
            }
            if (current.length) {
                sch.onFocus(sch.sheetPath);
                target.focusHighlight?.();
            }
        } catch (error) {
            sch.onSheets?.(new Map());
            target.setHighlight([]);
            console.warn("Could not match ECAD components", error);
        }
    }

    #detach(binding?: Binding) {
        if (!binding || (binding !== this.#pcb && binding !== this.#schematic)) {
            return;
        }
        if (binding === this.#source) {
            this.clear();
        }
        if (binding.kind === "schematic" && binding !== this.#source) {
            binding.onSheets?.(new Map());
        }
        if (binding.control) {
            binding.control.onSelectionApplied = undefined;
            binding.control.onSelectionDisposed = undefined;
            binding.control.setHighlight([]);
        }
        if (binding === this.#pcb) {
            this.#pcb = undefined;
            this.#index = undefined;
        } else {
            this.#schematic = undefined;
        }
    }

    clear() {
        if (this.#schematic?.kind === "schematic") {
            this.#schematic.onSheets?.(new Map());
        }
        this.#source = undefined;
        this.#navigate = false;
        this.#focusId = undefined;
        for (const binding of [this.#pcb, this.#schematic]) {
            binding?.control?.cancelGesture();
            binding?.control?.clearLocalSelection();
            binding?.control?.setHighlight([]);
        }
    }

    dispose() {
        this.#disposed = true;
        this.clear();
        this.#detach(this.#pcb);
        this.#detach(this.#schematic);
    }
}

export function createCrossProbeMediator(project: CrossProbeProject): CrossProbeMediator {
    return new CrossProbeMediator(project);
}
