// The Free games editor keeps every authored scatter count so a designer can raise the award ladder
// later. That is useful, but an authored count the current reels can never reach is not a real
// setting: it silently behaves as zero (see ScatterFreeGamesWizard's own warning). This helper
// computes a conservative upper bound on the number of scatters visible in one window, so the field
// editor can label those rows instead of leaving a producer to discover the dead tier through math.
//
// Only the authored reel sources this editor can inspect are considered. When the mode is the
// engine's opaque default (or an entry shape is not understood), return undefined and let the
// editor stay silent rather than claiming a tier is unreachable when it might not be.
export function maximumVisibleScatters(blueprint: Record<string, unknown>, scatterSymbol: string): number | undefined {
    if (scatterSymbol.length === 0) return undefined;
    let rows = 3;
    if (typeof blueprint.rows === "number" && Number.isSafeInteger(blueprint.rows) && blueprint.rows > 0) {
        rows = blueprint.rows;
    }
    let reels: number | undefined;
    if (Array.isArray(blueprint.reelStrips)) {
        reels = blueprint.reelStrips.length;
    } else if (typeof blueprint.reels === "number" && Number.isSafeInteger(blueprint.reels) && blueprint.reels > 0) {
        reels = blueprint.reels;
    }

    if (Array.isArray(blueprint.reelStrips)) {
        return sumKnownReels(blueprint.reelStrips, reels, (strip) => maximumInLiteralStrip(strip, scatterSymbol, rows));
    }

    if (Array.isArray(blueprint.reelSequences)) {
        return sumKnownReels(blueprint.reelSequences, reels, (entry) => maximumInReelSequences(entry, scatterSymbol, rows));
    }

    if (Array.isArray(blueprint.reelStripGeneration)) {
        return sumKnownReels(blueprint.reelStripGeneration, reels, (entry) => maximumInReelGeneration(entry, scatterSymbol, rows));
    }

    if (isRecord(blueprint.symbolWeights)) {
        if (reels === undefined) return undefined;
        const weight = blueprint.symbolWeights[scatterSymbol];
        if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) return undefined;
        // Shared weights are relative, not literal stop counts. A positive weight can still place at
        // least one stop; floor is only used to avoid promising more than the integer part.
        return weight <= 0 ? 0 : Math.min(rows, Math.max(1, Math.floor(weight))) * reels;
    }

    return undefined;
}

function sumKnownReels(
    entries: readonly unknown[],
    reels: number | undefined,
    perReel: (entry: unknown) => number | undefined,
): number | undefined {
    const count = reels ?? entries.length;
    if (count <= 0) return 0;
    let total = 0;
    for (let index = 0; index < count; index++) {
        const value = perReel(entries[index]);
        if (value === undefined) return undefined;
        total += value;
    }
    return total;
}

function maximumInReelGeneration(entry: unknown, scatterSymbol: string, rows: number): number | undefined {
    if (!isRecord(entry)) return undefined;
    if (entry.type === "literal") return maximumInLiteralStrip(entry.strip, scatterSymbol, rows);
    if (entry.type !== "generated") return undefined;
    if (isRecord(entry.symbolCounts)) {
        const count = entry.symbolCounts[scatterSymbol];
        if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return 0;
        return Math.min(rows, Math.max(0, Math.floor(count)));
    }
    if (!isRecord(entry.symbolWeights)) return undefined;
    const weight = entry.symbolWeights[scatterSymbol];
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) return 0;
    return weight <= 0 ? 0 : Math.min(rows, Math.max(1, Math.floor(weight)));
}

function maximumInReelSequences(entry: unknown, scatterSymbol: string, rows: number): number | undefined {
    if (!isRecord(entry)) return undefined;
    if (entry.type === "exact") return maximumInLiteralStrip(entry.symbols, scatterSymbol, rows);
    if (entry.type !== "weighted" || !Array.isArray(entry.variants)) return undefined;
    let maximum = 0;
    for (const variant of entry.variants) {
        if (!isRecord(variant)) return undefined;
        const value = maximumInLiteralStrip(variant.symbols, scatterSymbol, rows);
        if (value === undefined) return undefined;
        maximum = Math.max(maximum, value);
    }
    return maximum;
}

function maximumInLiteralStrip(value: unknown, scatterSymbol: string, rows: number): number | undefined {
    if (!Array.isArray(value)) return undefined;
    const strip = value.filter((item): item is string => typeof item === "string");
    if (strip.length === 0 || rows <= 0) return 0;
    const window = Math.min(rows, strip.length);
    let maximum = 0;
    for (let start = 0; start < strip.length; start++) {
        let count = 0;
        for (let offset = 0; offset < window; offset++) {
            if (strip[(start + offset) % strip.length] === scatterSymbol) count++;
        }
        maximum = Math.max(maximum, count);
    }
    return maximum;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
