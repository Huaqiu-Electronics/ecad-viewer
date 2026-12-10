import type { I_Net } from "./proto/board";

/** A board-local net table. Numeric file references only address legacy declarations. */
export class NetTable {
    public readonly orphaned: I_Net = { number: -1, name: "" };
    private readonly unconnected: I_Net = { number: 0, name: "" };
    private readonly legacyNetsByCode = new Map<number, I_Net>();
    private readonly netsByName = new Map<string, I_Net>();
    private nextNetCode = 1;

    public constructor(private readonly usesLegacyOverbarNotation = false) {}

    public normalizeName(name: string): string {
        if (!this.usesLegacyOverbarNotation || name === "~" || name.includes("~{")) {
            return name;
        }

        // KiCad files before 20210606 used tildes to toggle overbars.
        let overbar = false;
        let converted = "";
        for (let i = 0; i < name.length; i++) {
            const token = name[i]!;
            if (token === "~") {
                if (name[i + 1] === "~") {
                    converted += "~";
                    i++;
                    continue;
                }
                overbar = !overbar;
                converted += overbar ? "~{" : "}";
            } else {
                if (overbar && " })".includes(token)) {
                    overbar = false;
                    converted += "}";
                }
                converted += token;
            }
        }

        return overbar ? `${converted}}` : converted;
    }

    public registerLegacy(net: I_Net): void {
        if (
            !Number.isSafeInteger(net.number) ||
            net.number < 0 ||
            typeof net.name !== "string" ||
            (net.number === 0) !== (net.name === "")
        ) {
            return;
        }

        net = { ...net, name: this.normalizeName(net.name) };

        const existingCode = this.legacyNetsByCode.get(net.number);
        if (existingCode && existingCode.name !== net.name) {
            // Ambiguous numeric references must not select a real network.
            this.legacyNetsByCode.set(net.number, this.orphaned);
            return;
        }

        const existingName = this.netsByName.get(net.name);
        const resolved = existingName ?? net;
        this.legacyNetsByCode.set(net.number, resolved);
        this.netsByName.set(net.name, resolved);
        this.nextNetCode = Math.max(this.nextNetCode, net.number + 1);
    }

    public hasLegacyCode(code: number): boolean {
        return this.legacyNetsByCode.has(code);
    }

    public resolve(reference: unknown): I_Net {
        if (reference === 0 || reference === "") {
            return this.unconnected;
        }

        if (typeof reference === "number") {
            return this.legacyNetsByCode.get(reference) ?? this.orphaned;
        }

        if (typeof reference !== "string") {
            return this.orphaned;
        }

        const name = this.normalizeName(reference);
        const existing = this.netsByName.get(name);
        if (existing) {
            return existing;
        }

        if (!Number.isSafeInteger(this.nextNetCode)) {
            return this.orphaned;
        }

        const net: I_Net = {
            number: this.nextNetCode,
            name,
        };
        this.nextNetCode++;
        this.netsByName.set(name, net);
        return net;
    }

    public values(): I_Net[] {
        return Array.from(this.netsByName.values());
    }
}
