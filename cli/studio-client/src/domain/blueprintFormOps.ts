// Pure add/remove/duplicate/reorder operations the Blueprint Editor's Form view runs against a cloned
// blueprint (see blueprintEditorState.ts's withFieldUpdate) for every editable collection: symbols,
// wilds/scatters membership, availableBets, paylines, paytable rows, reelStrips (per-reel symbol
// lists), and symbolWeights rows. Every function mutates the given blueprint in place and returns
// nothing — withFieldUpdate is what turns that into a new, re-serialized state. Deliberately tolerant
// of a field being absent/malformed on the blueprint (defaults to an empty collection) so switching
// back to Form mode after an unusual JSON edit never throws.

function asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asNumberArray(value: unknown): number[] {
    return Array.isArray(value) ? value.filter((item): item is number => typeof item === "number") : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function removeAt<T>(list: T[], index: number): T[] {
    return list.filter((_, i) => i !== index);
}

function moveItem<T>(list: T[], fromIndex: number, toIndex: number): T[] {
    if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length) {
        return list;
    }
    const copy = [...list];
    const [item] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, item);
    return copy;
}

// ---- Symbols ----

export function addSymbol(blueprint: Record<string, unknown>, id: string): void {
    blueprint.symbols = [...asStringArray(blueprint.symbols), id];
}

export function setSymbolAt(blueprint: Record<string, unknown>, index: number, id: string): void {
    const symbols = [...asStringArray(blueprint.symbols)];
    const previousId = symbols[index];
    if (previousId === undefined || previousId === id) {
        symbols[index] = id;
        blueprint.symbols = symbols;
        return;
    }
    renameSymbol(blueprint, previousId, id);
}

export function removeSymbolAt(blueprint: Record<string, unknown>, index: number): void {
    const id = asStringArray(blueprint.symbols)[index];
    if (id === undefined || getSymbolDeletionBlockers(blueprint, id).length > 0) {
        return;
    }
    blueprint.symbols = removeAt(asStringArray(blueprint.symbols), index);
    for (const field of ["wilds", "scatters"] as const) {
        blueprint[field] = asStringArray(blueprint[field]).filter((symbolId) => symbolId !== id);
    }
}

// Symbol ids are foreign keys throughout a Blueprint, rather than display-only labels.  Keep the
// rename in one place so editing Symbols cannot leave a reel, paytable, generated-reel config, or
// free-games trigger pointing to the old id.  Invalid target ids deliberately do nothing: the
// component reports the returned diagnostic and the existing value remains the persisted truth.
export function renameSymbol(blueprint: Record<string, unknown>, from: string, to: string): string | undefined {
    const symbols = asStringArray(blueprint.symbols);
    if (to.trim().length === 0) {
        return "A symbol id cannot be empty.";
    }
    if (from !== to && symbols.includes(to)) {
        return `Cannot rename "${from}" to "${to}": that symbol id already exists.`;
    }
    if (!symbols.includes(from)) {
        return `Cannot rename "${from}": the symbol no longer exists.`;
    }

    blueprint.symbols = symbols.map((id) => (id === from ? to : id));
    for (const field of ["wilds", "scatters"] as const) {
        blueprint[field] = asStringArray(blueprint[field]).map((id) => (id === from ? to : id));
    }
    renameRecordKey(blueprint, "paytable", from, to);
    renameRecordKey(blueprint, "symbolWeights", from, to);
    renameRecordKey(blueprint, "symbolArtwork", from, to);
    if (Array.isArray(blueprint.reelStrips)) {
        blueprint.reelStrips = asReelStrips(blueprint.reelStrips).map((strip) => strip.map((id) => (id === from ? to : id)));
    }
    renameGeneratedReelReferences(blueprint, from, to);
    const mechanics = asMechanics(blueprint.mechanics);
    const freeGames = asFreeGames(mechanics.freeGames);
    if (freeGames?.scatterSymbol === from) {
        mechanics.freeGames = {...freeGames, scatterSymbol: to};
        blueprint.mechanics = mechanics;
    }
    if (isRecord(mechanics.weightedBonus) && isRecord(mechanics.weightedBonus.trigger) && mechanics.weightedBonus.trigger.symbolId === from) mechanics.weightedBonus.trigger.symbolId = to;
    if (isRecord(mechanics.collection) && mechanics.collection.symbolId === from) mechanics.collection.symbolId = to;
    if (isRecord(mechanics.respins) && isRecord(mechanics.respins.trigger) && mechanics.respins.trigger.symbolId === from) mechanics.respins.trigger.symbolId = to;
    const hold = mechanics.lockAndSpin;
    if (isRecord(hold) && isRecord(hold.symbolEffects)) renameRecordKey(hold, "symbolEffects", from, to);
    const jackpot = mechanics.jackpot;
    if (isRecord(jackpot) && isRecord(jackpot.trigger) && jackpot.trigger.symbolId === from) jackpot.trigger.symbolId = to;
    visitModifierSymbols(mechanics.modifiers, (value, replace) => {
        if (value === from) replace(to);
    });
    blueprint.mechanics = mechanics;
    return undefined;
}

// Deleting a referenced symbol is intentionally blocked, not guessed at.  Renaming is safe because
// every known reference can be updated; deletion would require inventing replacement reel symbols or
// payout semantics.  Membership-only references are removed automatically by removeSymbolAt().
export function getSymbolDeletionBlockers(blueprint: Record<string, unknown>, id: string): string[] {
    const blockers: string[] = [];
    if (Array.isArray(blueprint.reelSequences)) blueprint.reelSequences.forEach((reel: unknown, index: number) => {
        if (!isRecord(reel)) return;
        const arrays = reel.type === "weighted" && Array.isArray(reel.variants) ? reel.variants.map((variant: unknown) => isRecord(variant) ? asStringArray(variant.symbols) : []) : [asStringArray(reel.symbols)];
        if (arrays.some((symbols: string[]) => symbols.includes(id))) blockers.push(`reelSequences[${index}]`);
    });
    if (id in asPaytable(blueprint.paytable)) blockers.push("paytable");
    if (Reflect.apply(Object.prototype.hasOwnProperty, asSymbolWeights(blueprint.symbolWeights), [id])) blockers.push("symbolWeights");
    asReelStrips(blueprint.reelStrips).forEach((strip, reelIndex) => {
        if (strip.includes(id)) blockers.push(`reelStrips[${reelIndex}]`);
    });
    asReelStripGenerationEntries(blueprint.reelStripGeneration).forEach((entry, reelIndex) => {
        if (entry.type === "literal" && asStringArray(entry.strip).includes(id)) blockers.push(`reelStripGeneration[${reelIndex}].strip`);
        if (entry.type === "generated") {
            for (const field of ["symbolCounts", "symbolWeights", "lockedPositions"] as const) {
                const values = field === "lockedPositions" ? asLockedPositions(entry[field]) : asNumberRecord(entry[field]);
                if (Reflect.apply(Object.prototype.hasOwnProperty, values, [id]) || Object.values(values).includes(id)) blockers.push(`reelStripGeneration[${reelIndex}].${field}`);
            }
            if (containsSymbolReference(entry.constraints, id)) blockers.push(`reelStripGeneration[${reelIndex}].constraints`);
        }
    });
    const freeGames = asFreeGames(asMechanics(blueprint.mechanics).freeGames);
    if (freeGames?.scatterSymbol === id) blockers.push("mechanics.freeGames.scatterSymbol");
    const mechanics = asMechanics(blueprint.mechanics);
    if (isRecord(mechanics.weightedBonus) && isRecord(mechanics.weightedBonus.trigger) && mechanics.weightedBonus.trigger.symbolId === id) blockers.push("mechanics.weightedBonus.trigger.symbolId");
    if (isRecord(mechanics.collection) && mechanics.collection.symbolId === id) blockers.push("mechanics.collection.symbolId");
    if (isRecord(mechanics.respins) && isRecord(mechanics.respins.trigger) && mechanics.respins.trigger.symbolId === id) blockers.push("mechanics.respins.trigger.symbolId");
    if (isRecord(mechanics.lockAndSpin) && isRecord(mechanics.lockAndSpin.symbolEffects) && id in mechanics.lockAndSpin.symbolEffects) blockers.push("mechanics.lockAndSpin.symbolEffects");
    if (isRecord(mechanics.jackpot) && isRecord(mechanics.jackpot.trigger) && mechanics.jackpot.trigger.symbolId === id) blockers.push("mechanics.jackpot.trigger.symbolId");
    visitModifierSymbols(mechanics.modifiers, (value, _replace, location) => {
        if (value === id) blockers.push(location);
    });
    return blockers;
}

// Visit only declared symbol fields, leaving malformed containers and unrelated draft data intact.
function visitModifierSymbols(modifiers: unknown, visit: (value: unknown, replace: (value: string) => void, location: string) => void): void {
    if (!isRecord(modifiers)) return;
    if (Array.isArray(modifiers.wilds)) modifiers.wilds.forEach((wild: unknown, index: number) => {
        if (!isRecord(wild)) return;
        visit(wild.symbol, value => {
            wild.symbol = value;
        }, `mechanics.modifiers.wilds[${index}].symbol`);
        const substitutes = wild.substitutes;
        if (Array.isArray(substitutes)) substitutes.forEach((symbol: unknown, target: number) => {
            visit(symbol, value => {
                substitutes[target] = value;
            }, `mechanics.modifiers.wilds[${index}].substitutes[${target}]`);
        });
    });
    if (Array.isArray(modifiers.rules)) modifiers.rules.forEach((rule: unknown, index: number) => {
        if (!isRecord(rule)) return;
        for (const field of ["symbol", "from", "to"]) {
            visit(rule[field], value => {
                rule[field] = value;
            }, `mechanics.modifiers.rules[${index}].${field}`);
        }
    });
}

function renameRecordKey(blueprint: Record<string, unknown>, field: string, from: string, to: string): void {
    const value = blueprint[field];
    if (typeof value !== "object" || value === null || Array.isArray(value) || !Reflect.apply(Object.prototype.hasOwnProperty, value, [from])) return;
    const record = {...(value as Record<string, unknown>)};
    const moved = record[from];
    Reflect.deleteProperty(record, from);
    record[to] = moved;
    blueprint[field] = record;
}

function renameGeneratedReelReferences(blueprint: Record<string, unknown>, from: string, to: string): void {
    const renameSymbols = (entry: unknown): unknown => isRecord(entry) && Array.isArray(entry.symbols)
        ? {...entry, symbols: entry.symbols.map((id: unknown) => id === from ? to : id)} : entry;
    if (Array.isArray(blueprint.reelSequences)) blueprint.reelSequences = blueprint.reelSequences.map((reel: unknown) => isRecord(reel) && reel.type === "weighted" && Array.isArray(reel.variants)
        ? {...reel, variants: reel.variants.map(renameSymbols)} : renameSymbols(reel));
    if (!Array.isArray(blueprint.reelStripGeneration)) return;
    blueprint.reelStripGeneration = asReelStripGenerationEntries(blueprint.reelStripGeneration).map((entry) => {
        if (entry.type === "literal") return {...entry, strip: asStringArray(entry.strip).map((id) => (id === from ? to : id))};
        const next = {...entry};
        for (const field of ["symbolCounts", "symbolWeights"] as const) {
            if (next[field] !== undefined) {
                const values = {...asNumberRecord(next[field])};
                if (Reflect.apply(Object.prototype.hasOwnProperty, values, [from])) {
                    values[to] = values[from];
                    Reflect.deleteProperty(values, from);
                    next[field] = values;
                }
            }
        }
        const locked = asLockedPositions(next.lockedPositions);
        if (Object.values(locked).includes(from)) {
            next.lockedPositions = Object.fromEntries(Object.entries(locked).map(([position, id]) => [position, id === from ? to : id]));
        }
        if (next.constraints !== undefined) next.constraints = replaceSymbolReference(next.constraints, from, to);
        return next;
    });
}

function containsSymbolReference(value: unknown, id: string): boolean {
    if (typeof value === "string") return value === id;
    if (Array.isArray(value)) return value.some((item) => containsSymbolReference(item, id));
    return typeof value === "object" && value !== null && Object.entries(value).some(([key, item]) => key !== "type" && (key === id || containsSymbolReference(item, id)));
}

function replaceSymbolReference(value: unknown, from: string, to: string): unknown {
    if (typeof value === "string") return value === from ? to : value;
    if (Array.isArray(value)) return value.map((item) => replaceSymbolReference(item, from, to));
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key === from ? to : key, key === "type" ? item : replaceSymbolReference(item, from, to)]));
}

// A duplicated symbol id can never collide with an existing one (GameBlueprintValidator rejects
// duplicate ids) — appends "-copy" (then "-copy-2", "-copy-3", ...) until it's unique, giving the user
// a starting point to rename rather than an id they'd immediately have to fix a validation error for.
export function duplicateSymbolAt(blueprint: Record<string, unknown>, index: number): void {
    const symbols = asStringArray(blueprint.symbols);
    const original = symbols[index];
    if (original === undefined) {
        return;
    }
    const existing = new Set(symbols);
    let candidate = `${original}-copy`;
    let suffix = 2;
    while (existing.has(candidate)) {
        candidate = `${original}-copy-${suffix}`;
        suffix++;
    }
    const next = [...symbols];
    next.splice(index + 1, 0, candidate);
    blueprint.symbols = next;
}

export function moveSymbolAt(blueprint: Record<string, unknown>, fromIndex: number, toIndex: number): void {
    blueprint.symbols = moveItem(asStringArray(blueprint.symbols), fromIndex, toIndex);
}

function toggleMembership(blueprint: Record<string, unknown>, field: "wilds" | "scatters", id: string): void {
    const list = asStringArray(blueprint[field]);
    if (list.includes(id)) {
        blueprint[field] = list.filter((existing) => existing !== id);
        return;
    }
    // GameBlueprintValidator deliberately rejects a wild/scatter overlap: neither the generator nor
    // the runtime has an unambiguous special-symbol precedence.  Selecting one kind therefore clears
    // the other rather than creating a draft that can never be saved.
    const opposite = field === "wilds" ? "scatters" : "wilds";
    blueprint[opposite] = asStringArray(blueprint[opposite]).filter((existing) => existing !== id);
    blueprint[field] = [...list, id];
}

export function toggleWildSymbol(blueprint: Record<string, unknown>, id: string): void {
    toggleMembership(blueprint, "wilds", id);
}

export type SymbolPlacementResult =
    | {status: "applied"; reels: number}
    | {status: "unchanged"; reason: string}
    | {status: "unsupported"; reason: string};
/** Backwards-compatible alias for callers that only know the wild-placement action. */
export type WildPlacementResult = SymbolPlacementResult;

type PlaceableSpecialSymbol = "wild" | "scatter";

function placeSpecialOnEveryReel(
    blueprint: Record<string, unknown>,
    symbolId: string,
    kind: PlaceableSpecialSymbol,
): SymbolPlacementResult {
    const id = symbolId.trim();
    const label = kind === "wild" ? "wild" : "scatter";
    if (id.length === 0) return {status: "unsupported", reason: "Choose a symbol id first."};
    if (!asStringArray(blueprint.symbols).includes(id)) addSymbol(blueprint, id);
    if (kind === "wild") {
        if (!asStringArray(blueprint.wilds).includes(id)) toggleWildSymbol(blueprint, id);
    } else if (!asStringArray(blueprint.scatters).includes(id)) {
        toggleScatterSymbol(blueprint, id);
    }

    if (Array.isArray(blueprint.reelStrips)) {
        const strips = asReelStrips(blueprint.reelStrips).map((strip) => [...strip]);
        let changed = 0;
        strips.forEach((strip) => {
            if (strip.includes(id)) return;
            strip.push(id);
            changed++;
        });
        if (changed === 0) return {status: "unchanged", reason: `"${id}" already appears on every reel.`};
        blueprint.reelStrips = strips;
        return {status: "applied", reels: changed};
    }

    if (blueprint.reelStripGeneration !== undefined) {
        return {
            status: "unsupported",
            reason: `This design uses per-reel generated strips. Add the ${label} in Reels → per-reel modeler, or switch to symbol weights.`,
        };
    }

    if (typeof blueprint.symbolWeights === "object" && blueprint.symbolWeights !== null && !Array.isArray(blueprint.symbolWeights)) {
        const weights = {...(blueprint.symbolWeights as Record<string, unknown>)};
        if (typeof weights[id] === "number" && weights[id] > 0) {
            return {status: "unchanged", reason: `"${id}" already has a positive shared weight.`};
        }
        weights[id] = 1;
        blueprint.symbolWeights = weights;
        return {status: "applied", reels: reelCount(blueprint)};
    }

    return {
        status: "unsupported",
        reason: `This design has no literal strips or shared symbol weights yet. Add reels in Reels, then place the ${label} again.`,
    };
}

/**
 * One guided action an author reaches for: make this symbol a wild and put it on every reel. It
 * deliberately supports the two representations the starter/Design flow uses (literal strips and
 * shared symbol weights) and refuses the advanced per-reel generated modes rather than guessing how
 * a wild should be injected into a constraint-based generator. The caller confirms the RTP change.
 */
export function placeWildOnEveryReel(blueprint: Record<string, unknown>, symbolId: string): SymbolPlacementResult {
    return placeSpecialOnEveryReel(blueprint, symbolId, "wild");
}

/**
 * The scatter counterpart of placeWildOnEveryReel. It is deliberately a separate, explicit action:
 * scattering on every reel raises trigger frequency sharply, so the caller must confirm the RTP and
 * feature-frequency change. The guided scatter/free-games wizard remains the safer path when the
 * author only wants three scatter reels.
 */
export function placeScatterOnEveryReel(blueprint: Record<string, unknown>, symbolId: string): SymbolPlacementResult {
    return placeSpecialOnEveryReel(blueprint, symbolId, "scatter");
}

export function toggleScatterSymbol(blueprint: Record<string, unknown>, id: string): void {
    toggleMembership(blueprint, "scatters", id);
}

// A scatter's own paytable entries are paid anywhere on the screen, not just on a payline.  The
// Symbols editor uses this list to warn before an author turns an already-paying line symbol into a
// scatter, which can raise RTP far more than the line-only paytable suggests.
export function payingScatterSymbols(blueprint: Record<string, unknown>): string[] {
    const paytable = asPaytable(blueprint.paytable);
    return asStringArray(blueprint.scatters).filter((id) => {
        const payouts = paytable[id];
        return payouts !== undefined && Object.keys(payouts).length > 0;
    });
}

// ---- Available bets ----

export function addBet(blueprint: Record<string, unknown>, value: number): void {
    blueprint.availableBets = [...asNumberArray(blueprint.availableBets), value];
}

export function setBetAt(blueprint: Record<string, unknown>, index: number, value: number): void {
    const bets = [...asNumberArray(blueprint.availableBets)];
    bets[index] = value;
    blueprint.availableBets = bets;
}

export function removeBetAt(blueprint: Record<string, unknown>, index: number): void {
    blueprint.availableBets = removeAt(asNumberArray(blueprint.availableBets), index);
}

export function duplicateBetAt(blueprint: Record<string, unknown>, index: number): void {
    const bets = asNumberArray(blueprint.availableBets);
    const value = bets[index];
    if (value === undefined) {
        return;
    }
    const next = [...bets];
    next.splice(index + 1, 0, value);
    blueprint.availableBets = next;
}

export function moveBetAt(blueprint: Record<string, unknown>, fromIndex: number, toIndex: number): void {
    blueprint.availableBets = moveItem(asNumberArray(blueprint.availableBets), fromIndex, toIndex);
}

// ---- Bet modes ----

export type BlueprintBetMode = {
    id: string;
    label?: string;
    costMultiplier?: number;
    targetRtp?: number;
    runtimeType?: "base" | "ante" | "buyFeature";
    isDefault?: boolean;
    forcedFreeGames?: number;
};

function asBetModes(value: unknown): BlueprintBetMode[] {
    if (!Array.isArray(value)) return [];
    return value.filter((mode): mode is BlueprintBetMode => typeof mode === "object" && mode !== null && !Array.isArray(mode)).map((mode) => ({...(mode as BlueprintBetMode)}));
}

export function addBetMode(blueprint: Record<string, unknown>): void {
    const modes = asBetModes(blueprint.betModes);
    const ids = new Set(modes.map((mode) => mode.id));
    let number = 1;
    while (ids.has(`mode-${number}`)) number++;
    blueprint.betModes = [...modes, {id: `mode-${number}`, label: `Mode ${number}`}];
}

export function updateBetMode(blueprint: Record<string, unknown>, index: number, update: Partial<BlueprintBetMode>): void {
    const modes = asBetModes(blueprint.betModes);
    if (modes[index] === undefined) return;
    modes[index] = {...modes[index], ...update};
    blueprint.betModes = modes;
}

export function removeBetModeAt(blueprint: Record<string, unknown>, index: number): void {
    blueprint.betModes = removeAt(asBetModes(blueprint.betModes), index);
}

export function duplicateBetModeAt(blueprint: Record<string, unknown>, index: number): void {
    const modes = asBetModes(blueprint.betModes);
    const source = modes[index];
    if (source === undefined) return;
    const existing = new Set(modes.map((mode) => mode.id));
    let suffix = 2;
    let id = `${source.id}-copy`;
    while (existing.has(id)) id = `${source.id}-copy-${suffix++}`;
    modes.splice(index + 1, 0, {...source, id, isDefault: false});
    blueprint.betModes = modes;
}

export function moveBetModeAt(blueprint: Record<string, unknown>, fromIndex: number, toIndex: number): void {
    blueprint.betModes = moveItem(asBetModes(blueprint.betModes), fromIndex, toIndex);
}

// ---- Paylines ----

function asPaylines(value: unknown): number[][] {
    return Array.isArray(value) ? value.map((line) => asNumberArray(line)) : [];
}

function reelCount(blueprint: Record<string, unknown>): number {
    return typeof blueprint.reels === "number" && Number.isInteger(blueprint.reels) && blueprint.reels > 0 ? blueprint.reels : 1;
}

export function addPayline(blueprint: Record<string, unknown>): void {
    blueprint.paylines = [...asPaylines(blueprint.paylines), new Array(reelCount(blueprint)).fill(0)];
}

export function setPaylineCell(blueprint: Record<string, unknown>, lineIndex: number, reelIndex: number, row: number): void {
    const paylines = asPaylines(blueprint.paylines).map((line) => [...line]);
    if (paylines[lineIndex] === undefined) {
        return;
    }
    paylines[lineIndex][reelIndex] = row;
    blueprint.paylines = paylines;
}

export function removePaylineAt(blueprint: Record<string, unknown>, index: number): void {
    blueprint.paylines = removeAt(asPaylines(blueprint.paylines), index);
}

export function duplicatePaylineAt(blueprint: Record<string, unknown>, index: number): void {
    const paylines = asPaylines(blueprint.paylines);
    const line = paylines[index];
    if (line === undefined) {
        return;
    }
    const next = [...paylines];
    next.splice(index + 1, 0, [...line]);
    blueprint.paylines = next;
}

export function movePaylineAt(blueprint: Record<string, unknown>, fromIndex: number, toIndex: number): void {
    blueprint.paylines = moveItem(asPaylines(blueprint.paylines), fromIndex, toIndex);
}

// Applies a preset's or a saved custom set's lines (see paylinePresets.ts / customPaylineSets.ts) onto
// the blueprint's paylines. "replace" swaps the whole list; "append" only ever adds to it — neither mode
// touches an existing line in place, so a manually-tuned payline already on the blueprint is never
// silently lost.
export function applyPaylineSet(blueprint: Record<string, unknown>, lines: number[][], mode: "replace" | "append"): void {
    const incoming = lines.map((line) => [...line]);
    blueprint.paylines = mode === "replace" ? incoming : [...asPaylines(blueprint.paylines), ...incoming];
}

// Keeps every existing payline's length in sync after `reels` changes — pads a shorter line with 0s,
// truncates a longer one — so a payline never silently holds a stale reel count the form no longer
// shows an input for.
export function resizePaylinesToReelCount(blueprint: Record<string, unknown>): void {
    const count = reelCount(blueprint);
    blueprint.paylines = asPaylines(blueprint.paylines).map((line) => {
        const resized = line.slice(0, count);
        while (resized.length < count) {
            resized.push(0);
        }
        return resized;
    });
}

// ---- Paytable (symbol -> matchCount -> payout) ----

function asPaytable(value: unknown): Record<string, Record<string, number>> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {};
    }
    const result: Record<string, Record<string, number>> = {};
    for (const [symbolId, payouts] of Object.entries(value as Record<string, unknown>)) {
        if (typeof payouts !== "object" || payouts === null || Array.isArray(payouts)) {
            continue;
        }
        const row: Record<string, number> = {};
        for (const [times, multiplier] of Object.entries(payouts as Record<string, unknown>)) {
            if (typeof multiplier === "number") {
                row[times] = multiplier;
            }
        }
        result[symbolId] = row;
    }
    return result;
}

export function setPaytablePayout(blueprint: Record<string, unknown>, symbolId: string, matchCount: number, payout: number): void {
    const paytable = asPaytable(blueprint.paytable);
    paytable[symbolId] = {...paytable[symbolId], [String(matchCount)]: payout};
    blueprint.paytable = paytable;
}

/**
 * Replace the whole paytable with a validated paste. The paste flow (PaytableEditor) parses and
 * checks every row first, so this function only has to preserve the symbol/matchCount shape.
 */
export function replacePaytableRows(
    blueprint: Record<string, unknown>,
    rows: readonly {symbolId: string; matchCount: number; payout: number}[],
): void {
    const paytable: Record<string, Record<string, number>> = {};
    for (const row of rows) {
        paytable[row.symbolId] = {...paytable[row.symbolId], [String(row.matchCount)]: row.payout};
    }
    blueprint.paytable = paytable;
}

// Removes just this one matchCount entry — if that was the symbol's last entry, the symbol key itself
// is removed too (an empty payouts object is already rejected by GameBlueprintValidator).
export function removePaytablePayout(blueprint: Record<string, unknown>, symbolId: string, matchCount: number): void {
    const paytable = asPaytable(blueprint.paytable);
    const row = {...paytable[symbolId]};
    Reflect.deleteProperty(row, String(matchCount));
    if (Object.keys(row).length === 0) {
        Reflect.deleteProperty(paytable, symbolId);
    } else {
        paytable[symbolId] = row;
    }
    blueprint.paytable = paytable;
}

// A paytable row's "reorder"/"duplicate as a new row" doesn't map onto a plain array the way the other
// collections do (it's a nested map with no meaningful order) — "duplicate" here instead copies this
// row's payout into the next matchCount that symbol doesn't already have an entry for, up to
// `reels`, giving the user a same-value starting point for the next tier rather than a no-op.
export function duplicatePaytablePayout(blueprint: Record<string, unknown>, symbolId: string, matchCount: number, maxMatchCount: number): void {
    const paytable = asPaytable(blueprint.paytable);
    const row = paytable[symbolId];
    const payout = row?.[String(matchCount)];
    if (payout === undefined) {
        return;
    }
    for (let candidate = matchCount + 1; candidate <= maxMatchCount; candidate++) {
        if (!(String(candidate) in row)) {
            setPaytablePayout(blueprint, symbolId, candidate, payout);
            return;
        }
    }
}

// ---- Mechanics (scatter-triggered free games) ----

function asMechanics(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? {...(value as Record<string, unknown>)} : {};
}

function asFreeGames(value: unknown): {scatterSymbol?: unknown; awardsByCount?: unknown; maxFreeGames?: unknown} | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? {...(value as Record<string, unknown>)} : undefined;
}

// Read-only helper for the Mechanics section's own field editor (FreeGamesFieldset.tsx) -- pulls a
// typed, defaulted `{scatterSymbol, awardsByCount}` out of an untyped blueprint, or `undefined` if this
// blueprint has no scatter-triggered free games configured at all (the "not every blueprint has this
// mechanic" case GameModelSections' own read-only MechanicsSection already renders as "No
// mechanics/features configured."). Mutations still go exclusively through the functions below.
export function readFreeGames(blueprint: Record<string, unknown>): {scatterSymbol: string; awardsByCount: Record<string, number>; maxFreeGames?: number} | undefined {
    const freeGames = asFreeGames(asMechanics(blueprint.mechanics).freeGames);
    if (freeGames === undefined) {
        return undefined;
    }
    return {
        scatterSymbol: typeof freeGames.scatterSymbol === "string" ? freeGames.scatterSymbol : "",
        awardsByCount: asNumberRecord(freeGames.awardsByCount),
        ...(Number.isSafeInteger(freeGames.maxFreeGames) && Number(freeGames.maxFreeGames) >= 1 ? {maxFreeGames: Number(freeGames.maxFreeGames)} : {}),
    };
}

// Turns this mechanic on with the first configured scatter preselected when one exists. That keeps
// the primary author flow actionable after Add free games: the award table starts at the engine's
// documented 3/4/5-scatter defaults instead of an empty (invalid) table, while every row remains
// editable and removable. Each row is an EXACT scatter count: removing 4 and 5 intentionally makes
// four or five scatters award nothing, which the fieldset explains beside the table.
export function addFreeGames(blueprint: Record<string, unknown>): void {
    const mechanics = asMechanics(blueprint.mechanics);
    // Safe demo defaults: a 50-free-game cap keeps every round finite, and the smaller 7/10/13
    // award ladder avoids starting a fresh starter above 100% total RTP on the demo reels. The
    // exact preview and the Mechanics fields remain the authority for tuning.
    mechanics.freeGames = {
        scatterSymbol: asStringArray(blueprint.scatters)[0] ?? "",
        awardsByCount: {3: 7, 4: 10, 5: 13},
        maxFreeGames: 50,
    };
    blueprint.mechanics = mechanics;
}

// Replace one existing stop instead of appending a stop: appending changes every symbol's probability
// and can tank the base RTP before the feature is even tuned. Prefer the lowest-paying symbol on that
// reel (the least disruptive replacement), then the most frequent, then the latest occurrence so the
// choice is deterministic.
function chooseScatterReplacementIndex(blueprint: Record<string, unknown>, reelIndex: number, symbolId: string): number | undefined {
    const strip = asReelStrips(blueprint.reelStrips)[reelIndex];
    if (strip === undefined) return undefined;
    const paytable = asPaytable(blueprint.paytable);
    const counts = new Map<string, number>();
    for (const id of strip) if (id !== symbolId) counts.set(id, (counts.get(id) ?? 0) + 1);
    let best: {index: number; maxPayout: number; count: number} | undefined;
    for (let index = strip.length - 1; index >= 0; index--) {
        const id = strip[index]!;
        if (id === symbolId) continue;
        const row = paytable[id];
        const maxPayout = row === undefined
            ? 0
            : Math.max(0, ...Object.values(row).filter((value): value is number => Number.isFinite(value)));
        const count = counts.get(id) ?? 0;
        if (best === undefined
            || maxPayout < best.maxPayout
            || (maxPayout === best.maxPayout && count > best.count)
            || (maxPayout === best.maxPayout && count === best.count && index > best.index)) {
            best = {index, maxPayout, count};
        }
    }
    return best?.index;
}

// Repeat only the selected literal reels until each reaches the requested minimum stop count. Repeating
// the authored strip exactly preserves its symbol proportions, so lengthening a demo reel lowers the
// scatter's visible frequency without silently changing the base-game symbol mix. Unselected reels are
// left byte-for-byte untouched.
export function repeatSelectedReelStrips(
    blueprint: Record<string, unknown>,
    selectedReels: readonly number[],
    minimumStops: number,
    options: {readonly exactLength?: boolean} = {},
): void {
    if (!Number.isSafeInteger(minimumStops) || minimumStops < 1) return;
    const selected = new Set(selectedReels);
    const strips = asReelStrips(blueprint.reelStrips);
    blueprint.reelStrips = strips.map((strip, index) => {
        if (!selected.has(index) || strip.length === 0) return strip;
        const repeats = Math.max(1, Math.ceil(minimumStops / strip.length));
        if (repeats === 1) return strip;
        const repeated = Array.from({length: strip.length * repeats}, (_, stop) => strip[stop % strip.length]!);
        // The guided demo can ask for an exact length (for example 7 stops) instead of the next whole
        // multiple of the authored strip (10). That keeps a wild-augmented starter under the exact-preview
        // cap without silently using three extra stops. The slice preserves the authored order, apart from
        // the repeated prefix that created the extra stops.
        return options.exactLength === true ? repeated.slice(0, Math.max(strip.length, minimumStops)) : repeated;
    });
}

// Guided scatter + free-games setup: one atomic draft mutation that adds a new scatter symbol, puts
// it on every selected literal reel, enables free games and writes the starter award table. Keeping
// this in the domain layer (rather than three separate UI mutations) means the symbol, reels and
// mechanic can never be half-applied if one step is rejected.
export function applyScatterFreeGamesSetup(
    blueprint: Record<string, unknown>,
    symbolId: string,
    selectedReels: readonly number[],
    awards: Readonly<Record<number, number>>,
    options?: {readonly maxFreeGames?: number},
): void {
    const id = symbolId.trim();
    if (id.length === 0) return;
    if (!asStringArray(blueprint.symbols).includes(id)) addSymbol(blueprint, id);
    if (!asStringArray(blueprint.scatters).includes(id)) toggleScatterSymbol(blueprint, id);
    const strips = asReelStrips(blueprint.reelStrips);
    for (const reelIndex of [...new Set(selectedReels)]) {
        if (strips[reelIndex] === undefined) continue;
        const replacementIndex = chooseScatterReplacementIndex(blueprint, reelIndex, id);
        if (replacementIndex === undefined) addReelStripSymbol(blueprint, reelIndex, id);
        else setReelStripSymbolAt(blueprint, reelIndex, replacementIndex, id);
    }
    if (readFreeGames(blueprint) === undefined) addFreeGames(blueprint);
    setFreeGamesScatterSymbol(blueprint, id);
    // The guided wizard can author the cap up front. An omitted options object preserves an existing
    // cap; passing `maxFreeGames: undefined` is the explicit "remove the cap" edit.
    if (options !== undefined && "maxFreeGames" in options) {
        setFreeGamesMaxFreeGames(blueprint, options.maxFreeGames);
    }
    for (const count of [3, 4, 5]) {
        const award = awards[count];
        if (award !== undefined && Number.isFinite(award) && award >= 0) setFreeGamesAward(blueprint, count, award);
    }
}

// Turns this mechanic off outright -- removes `freeGames` (not just its fields), same as how a
// GameBlueprint that never had this mechanic represents "no free games", never an empty-but-present
// object standing in for absence.
export function removeFreeGames(blueprint: Record<string, unknown>): void {
    const mechanics = asMechanics(blueprint.mechanics);
    Reflect.deleteProperty(mechanics, "freeGames");
    blueprint.mechanics = mechanics;
}

export function setFreeGamesScatterSymbol(blueprint: Record<string, unknown>, symbolId: string): void {
    const mechanics = asMechanics(blueprint.mechanics);
    const freeGames = asFreeGames(mechanics.freeGames) ?? {};
    mechanics.freeGames = {...freeGames, scatterSymbol: symbolId};
    blueprint.mechanics = mechanics;
}

export function setFreeGamesMaxFreeGames(blueprint: Record<string, unknown>, maxFreeGames: number | undefined): void {
    const mechanics = asMechanics(blueprint.mechanics);
    const freeGames = asFreeGames(mechanics.freeGames);
    if (freeGames === undefined) return;
    if (maxFreeGames === undefined) {
        Reflect.deleteProperty(freeGames, "maxFreeGames");
    } else {
        freeGames.maxFreeGames = maxFreeGames;
    }
    mechanics.freeGames = freeGames;
    blueprint.mechanics = mechanics;
}

export function setFreeGamesAward(blueprint: Record<string, unknown>, matchCount: number, awarded: number): void {
    const mechanics = asMechanics(blueprint.mechanics);
    const freeGames = asFreeGames(mechanics.freeGames) ?? {};
    const awardsByCount = asNumberRecord(freeGames.awardsByCount);
    mechanics.freeGames = {...freeGames, awardsByCount: {...awardsByCount, [String(matchCount)]: awarded}};
    blueprint.mechanics = mechanics;
}

// Removes just this one matchCount entry -- if that was the last award, `awardsByCount` is left as an
// empty object (GameBlueprintValidator's own "blueprint-mechanics-freegames-empty-awards" already
// reports that as an error rather than this helper silently turning the whole mechanic off, the same
// division of responsibility removePaytablePayout/GameBlueprintValidator already follow for the
// paytable's own "empty payouts" case).
export function removeFreeGamesAward(blueprint: Record<string, unknown>, matchCount: number): void {
    const mechanics = asMechanics(blueprint.mechanics);
    const freeGames = asFreeGames(mechanics.freeGames);
    if (freeGames === undefined) {
        return;
    }
    const awardsByCount = {...asNumberRecord(freeGames.awardsByCount)};
    Reflect.deleteProperty(awardsByCount, String(matchCount));
    mechanics.freeGames = {...freeGames, awardsByCount};
    blueprint.mechanics = mechanics;
}

// ---- Reel strips (one symbol-id list per reel) ----

function asReelStrips(value: unknown): string[][] {
    return Array.isArray(value) ? value.map((strip) => asStringArray(strip)) : [];
}

export function addReelStripSymbol(blueprint: Record<string, unknown>, reelIndex: number, symbolId: string): void {
    const strips = asReelStrips(blueprint.reelStrips).map((strip) => [...strip]);
    if (strips[reelIndex] === undefined) {
        return;
    }
    strips[reelIndex].push(symbolId);
    blueprint.reelStrips = strips;
}

export function setReelStripSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, position: number, symbolId: string): void {
    const strips = asReelStrips(blueprint.reelStrips).map((strip) => [...strip]);
    if (strips[reelIndex] === undefined) {
        return;
    }
    strips[reelIndex][position] = symbolId;
    blueprint.reelStrips = strips;
}

/** Replaces a whole literal reel from a pasted symbol list; validation stays in the caller/validator. */
export function replaceReelStripSymbols(blueprint: Record<string, unknown>, reelIndex: number, symbolIds: readonly string[]): void {
    const strips = asReelStrips(blueprint.reelStrips).map((strip) => [...strip]);
    if (strips[reelIndex] === undefined) {
        return;
    }
    strips[reelIndex] = [...symbolIds];
    blueprint.reelStrips = strips;
}

export function removeReelStripSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, position: number): void {
    const strips = asReelStrips(blueprint.reelStrips);
    if (strips[reelIndex] === undefined) {
        return;
    }
    strips[reelIndex] = removeAt(strips[reelIndex], position);
    blueprint.reelStrips = strips;
}

export function duplicateReelStripSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, position: number): void {
    const strips = asReelStrips(blueprint.reelStrips).map((strip) => [...strip]);
    const strip = strips[reelIndex];
    if (strip === undefined || strip[position] === undefined) {
        return;
    }
    strip.splice(position + 1, 0, strip[position]);
    blueprint.reelStrips = strips;
}

export function moveReelStripSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, fromPosition: number, toPosition: number): void {
    const strips = asReelStrips(blueprint.reelStrips);
    if (strips[reelIndex] === undefined) {
        return;
    }
    strips[reelIndex] = moveItem(strips[reelIndex], fromPosition, toPosition);
    blueprint.reelStrips = strips;
}

// Keeps reelStrips' outer array length in sync with `reels` — a newly added reel gets an empty strip,
// a removed reel's strip is dropped — same reasoning as resizePaylinesToReelCount.
export function resizeReelStripsToReelCount(blueprint: Record<string, unknown>): void {
    if (blueprint.reelStrips === undefined) {
        return;
    }
    const count = reelCount(blueprint);
    const strips = asReelStrips(blueprint.reelStrips);
    const resized = strips.slice(0, count);
    while (resized.length < count) {
        resized.push([]);
    }
    blueprint.reelStrips = resized;
}

// ---- Symbol weights (symbol -> weight) ----

function asSymbolWeights(value: unknown): Record<string, number> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {};
    }
    const result: Record<string, number> = {};
    for (const [symbolId, weight] of Object.entries(value as Record<string, unknown>)) {
        if (typeof weight === "number") {
            result[symbolId] = weight;
        }
    }
    return result;
}

function symbolIdsReferencedByDesign(blueprint: Record<string, unknown>): string[] {
    const ids = new Set(asStringArray(blueprint.symbols));
    for (const field of ["wilds", "scatters"] as const) {
        for (const id of asStringArray(blueprint[field])) ids.add(id);
    }
    if (isRecord(blueprint.paytable)) {
        for (const id of Object.keys(blueprint.paytable)) ids.add(id);
    }
    return [...ids];
}

function addSymbolCount(counts: Record<string, number>, symbolId: unknown, amount = 1): void {
    if (typeof symbolId !== "string" || symbolId.length === 0 || !Number.isFinite(amount) || amount <= 0) return;
    counts[symbolId] = (counts[symbolId] ?? 0) + amount;
}

function countSymbolsInReelSequences(blueprint: Record<string, unknown>, counts: Record<string, number>): void {
    if (!Array.isArray(blueprint.reelSequences)) return;
    for (const reel of blueprint.reelSequences) {
        if (!isRecord(reel)) continue;
        if (Array.isArray(reel.symbols)) {
            for (const symbolId of reel.symbols) addSymbolCount(counts, symbolId);
        }
        if (Array.isArray(reel.variants)) {
            for (const variant of reel.variants) {
                if (!isRecord(variant) || !Array.isArray(variant.symbols)) continue;
                for (const symbolId of variant.symbols) addSymbolCount(counts, symbolId);
            }
        }
    }
}

function countSymbolsInReelStripGeneration(blueprint: Record<string, unknown>, counts: Record<string, number>): void {
    if (!Array.isArray(blueprint.reelStripGeneration)) return;
    for (const entry of asReelStripGenerationEntries(blueprint.reelStripGeneration)) {
        if (entry.type === "literal") {
            for (const symbolId of asStringArray(entry.strip)) addSymbolCount(counts, symbolId);
            continue;
        }
        for (const [symbolId, count] of Object.entries(asNumberRecord(entry.symbolCounts))) addSymbolCount(counts, symbolId, count);
        for (const [symbolId, weight] of Object.entries(asNumberRecord(entry.symbolWeights))) addSymbolCount(counts, symbolId, weight);
    }
}

/**
 * A switch from literal/per-reel reels to the shared "Symbol weights" source must not start by
 * deleting the reels that are already on screen. This derives a usable starting table from whichever
 * reel representation is currently authored, then guarantees every symbol referenced by the design has
 * a positive entry so the switch cannot immediately produce "symbol never appears on the reels" errors.
 *
 * Counts are deliberately whole numbers: they read like stop counts to an author, and the engine only
 * needs relative weights. A design with no authored reels falls back to equal weights.
 */
export function deriveSymbolWeightsFromReels(blueprint: Record<string, unknown>): Record<string, number> {
    const counts: Record<string, number> = {};
    if (Array.isArray(blueprint.reelStrips)) {
        for (const strip of asReelStrips(blueprint.reelStrips)) {
            for (const symbolId of strip) addSymbolCount(counts, symbolId);
        }
    } else {
        countSymbolsInReelSequences(blueprint, counts);
        countSymbolsInReelStripGeneration(blueprint, counts);
    }
    if (Object.keys(counts).length === 0 && blueprint.symbolWeights !== undefined) {
        for (const [symbolId, weight] of Object.entries(asSymbolWeights(blueprint.symbolWeights))) addSymbolCount(counts, symbolId, weight);
    }
    for (const symbolId of symbolIdsReferencedByDesign(blueprint)) {
        if (counts[symbolId] === undefined) counts[symbolId] = 1;
    }
    if (Object.keys(counts).length === 0) {
        for (const symbolId of asStringArray(blueprint.symbols)) counts[symbolId] = 1;
    }
    return counts;
}

export function setSymbolWeight(blueprint: Record<string, unknown>, symbolId: string, weight: number): void {
    blueprint.symbolWeights = {...asSymbolWeights(blueprint.symbolWeights), [symbolId]: weight};
}

export function removeSymbolWeight(blueprint: Record<string, unknown>, symbolId: string): void {
    const weights = {...asSymbolWeights(blueprint.symbolWeights)};
    Reflect.deleteProperty(weights, symbolId);
    blueprint.symbolWeights = weights;
}

// ---- Reel strip generation (per-reel: each reel independently "literal" or "generated") ----
//
// Unlike reelStrips/symbolWeights (one shared shape for every reel), reelStripGeneration is an array
// with exactly one entry per reel, each independently {type: "literal", strip} or {type: "generated",
// length, seed, symbolCounts-or-symbolWeights, lockedPositions?, constraints?, maxAttempts?, ...} — see
// src/generated/ReelStripGenerationSpec.ts. Every mutator below reads/writes one reel's own entry by
// index, tolerant of a missing/malformed entry the same way the rest of this file is elsewhere.

function asReelStripGenerationEntries(value: unknown): Record<string, unknown>[] {
    return Array.isArray(value)
        ? value.map((entry) => (typeof entry === "object" && entry !== null && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {type: "literal", strip: []}))
        : [];
}

function withReelStripGenerationEntry(
    blueprint: Record<string, unknown>,
    reelIndex: number,
    update: (entry: Record<string, unknown>) => Record<string, unknown>,
): void {
    const entries = asReelStripGenerationEntries(blueprint.reelStripGeneration);
    if (entries[reelIndex] === undefined) {
        return;
    }
    const next = [...entries];
    next[reelIndex] = update(entries[reelIndex]);
    blueprint.reelStripGeneration = next;
}

function asNumberRecord(value: unknown): Record<string, number> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {};
    }
    const result: Record<string, number> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
        if (typeof val === "number") {
            result[key] = val;
        }
    }
    return result;
}

// A reel's own previously entered configuration for whichever "side" isn't currently active (a
// literal reel's last-known generated config, a generated reel's last-known literal strip, and a
// generated reel's last-known symbolCounts/symbolWeights for whichever of the two isn't active right
// now) -- kept entirely outside the authored blueprint (see setReelStripGenerationEntryType/
// setReelStripGenerationSourceMode below) so `blueprint`/`jsonText` and everything downstream of them
// (Validate, Preview, Save, Build) only ever see a clean, canonical GameBlueprint entry with no
// editor-only bookkeeping fields and no inactive leftovers -- restoring a draft is a Reel Strip
// Modeler UI nicety, never a property of the saved project. One Map, keyed by reelIndex, lives for the
// lifetime of the currently loaded blueprint in main.ts (see its own doc comment for why it's reset on
// New/Load).
export type ReelStripGenerationDraft = {
    generatedConfig?: Record<string, unknown>;
    literalStrip?: string[];
    inactiveSymbolCounts?: Record<string, number>;
    inactiveSymbolWeights?: Record<string, number>;
};
export type ReelStripGenerationDrafts = Map<number, ReelStripGenerationDraft>;

// Round-trips a reel's previously entered configuration for the type being *left*, instead of
// resetting it to defaults -- the type being left is stashed into `drafts` (never into the blueprint
// itself) and restored from there the next time its type becomes active again. A no-op if `type`
// already matches the reel's current type (so re-selecting the same radio never clobbers a
// since-edited entry with a stale draft).
export function setReelStripGenerationEntryType(
    blueprint: Record<string, unknown>,
    drafts: ReelStripGenerationDrafts,
    reelIndex: number,
    type: "literal" | "generated",
): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const currentType = entry.type === "generated" ? "generated" : "literal";
        if (currentType === type) {
            return entry;
        }

        const draft = drafts.get(reelIndex) ?? {};
        if (type === "literal") {
            const generatedConfig = {...entry};
            Reflect.deleteProperty(generatedConfig, "type");
            drafts.set(reelIndex, {...draft, generatedConfig});
            return {type: "literal", strip: draft.literalStrip ?? []};
        }

        drafts.set(reelIndex, {...draft, literalStrip: asStringArray(entry.strip)});
        if (draft.generatedConfig !== undefined) {
            return {type: "generated", ...draft.generatedConfig};
        }
        return {type: "generated", length: 1, seed: 1, symbolCounts: {}};
    });
}

// ---- Literal entries: the same per-symbol operations as top-level reelStrips, addressed by reelIndex ----

export function addReelStripGenerationLiteralSymbol(blueprint: Record<string, unknown>, reelIndex: number, symbolId: string): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({...entry, strip: [...asStringArray(entry.strip), symbolId]}));
}

export function setReelStripGenerationLiteralSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, position: number, symbolId: string): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const strip = [...asStringArray(entry.strip)];
        strip[position] = symbolId;
        return {...entry, strip};
    });
}

export function removeReelStripGenerationLiteralSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, position: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({...entry, strip: removeAt(asStringArray(entry.strip), position)}));
}

export function duplicateReelStripGenerationLiteralSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, position: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const strip = [...asStringArray(entry.strip)];
        if (strip[position] === undefined) {
            return entry;
        }
        strip.splice(position + 1, 0, strip[position]);
        return {...entry, strip};
    });
}

export function moveReelStripGenerationLiteralSymbolAt(blueprint: Record<string, unknown>, reelIndex: number, fromPosition: number, toPosition: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({...entry, strip: moveItem(asStringArray(entry.strip), fromPosition, toPosition)}));
}

// ---- Generated entries: length/seed/maxAttempts, symbolCounts-or-symbolWeights, lockedPositions, constraints ----

export function setReelStripGenerationLength(blueprint: Record<string, unknown>, reelIndex: number, length: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({...entry, length}));
}

export function setReelStripGenerationSeed(blueprint: Record<string, unknown>, reelIndex: number, seed: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({...entry, seed}));
}

// `undefined` removes maxAttempts entirely (it's optional -- falls back to ReelStripGenerator's own default).
export function setReelStripGenerationMaxAttempts(blueprint: Record<string, unknown>, reelIndex: number, maxAttempts: number | undefined): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const next = {...entry};
        if (maxAttempts === undefined) {
            Reflect.deleteProperty(next, "maxAttempts");
        } else {
            next.maxAttempts = maxAttempts;
        }
        return next;
    });
}

export type ReelStripGenerationSourceMode = "symbolCounts" | "symbolWeights";

export function getReelStripGenerationSourceMode(entry: Record<string, unknown>): ReelStripGenerationSourceMode {
    return entry.symbolWeights !== undefined ? "symbolWeights" : "symbolCounts";
}

// A sensible default "length" for a generated reel's own currently active symbolCounts/symbolWeights --
// the sum of whichever side is active. For counts, that's the length that already makes them sum
// exactly (no rounding needed). For weights, this mirrors buildRandomReelStripGeneration's own technique
// (length = sum of the weights themselves) so LargestRemainderReelStripSymbolWeightsConverter needs no
// rounding to hit those exact proportions. Returns undefined for an empty counts/weights table -- there
// is nothing to sum yet, so "Auto" has nothing sensible to set length to.
export function computeReelStripGenerationAutoLength(entry: Record<string, unknown>): number | undefined {
    const mode = getReelStripGenerationSourceMode(entry);
    const values = Object.values(asNumberRecord(mode === "symbolCounts" ? entry.symbolCounts : entry.symbolWeights));
    if (values.length === 0) {
        return undefined;
    }
    const sum = values.reduce((total, value) => total + value, 0);
    return mode === "symbolCounts" ? sum : Math.round(sum);
}

// Unlike the literal/generated "type" toggle above, symbolCounts and symbolWeights can't simply keep
// both riding along together while inactive: GameBlueprintValidator rejects a generated entry that has
// both (or neither) set -- "exactly one of these two must be set". So the side being *left* is stashed
// in `drafts` (never in the blueprint) instead of being deleted outright, and restored from there the
// next time its mode becomes active again -- switching Counts -> Weights -> Counts reproduces exactly
// what was entered under Counts, not a reset to {}. A no-op if `mode` already matches the reel's
// current source mode.
export function setReelStripGenerationSourceMode(
    blueprint: Record<string, unknown>,
    drafts: ReelStripGenerationDrafts,
    reelIndex: number,
    mode: ReelStripGenerationSourceMode,
): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const currentMode = getReelStripGenerationSourceMode(entry);
        if (currentMode === mode) {
            return entry;
        }

        const draft = drafts.get(reelIndex) ?? {};
        const next = {...entry};
        if (mode === "symbolCounts") {
            if (entry.symbolWeights !== undefined) {
                drafts.set(reelIndex, {...draft, inactiveSymbolWeights: asNumberRecord(entry.symbolWeights)});
            }
            next.symbolCounts = draft.inactiveSymbolCounts ?? {};
            Reflect.deleteProperty(next, "symbolWeights");
        } else {
            if (entry.symbolCounts !== undefined) {
                drafts.set(reelIndex, {...draft, inactiveSymbolCounts: asNumberRecord(entry.symbolCounts)});
            }
            next.symbolWeights = draft.inactiveSymbolWeights ?? {};
            Reflect.deleteProperty(next, "symbolCounts");
            // Counts derive their length, including an empty table's zero. Weights instead require an
            // explicit, valid length, so give a newly switched empty reel a usable starting value.
            if (!(typeof next.length === "number" && Number.isInteger(next.length) && next.length > 0)) {
                next.length = 1;
            }
        }
        return next;
    });
}

export function setReelStripGenerationSymbolCount(blueprint: Record<string, unknown>, reelIndex: number, symbolId: string, count: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({...entry, symbolCounts: {...asNumberRecord(entry.symbolCounts), [symbolId]: count}}));
}

export function removeReelStripGenerationSymbolCount(blueprint: Record<string, unknown>, reelIndex: number, symbolId: string): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const counts = {...asNumberRecord(entry.symbolCounts)};
        Reflect.deleteProperty(counts, symbolId);
        return {...entry, symbolCounts: counts};
    });
}

export function setReelStripGenerationSymbolWeight(blueprint: Record<string, unknown>, reelIndex: number, symbolId: string, weight: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({...entry, symbolWeights: {...asNumberRecord(entry.symbolWeights), [symbolId]: weight}}));
}

export function removeReelStripGenerationSymbolWeight(blueprint: Record<string, unknown>, reelIndex: number, symbolId: string): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const weights = {...asNumberRecord(entry.symbolWeights)};
        Reflect.deleteProperty(weights, symbolId);
        return {...entry, symbolWeights: weights};
    });
}

function asLockedPositions(value: unknown): Record<string, string> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {};
    }
    const result: Record<string, string> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
        if (typeof val === "string") {
            result[key] = val;
        }
    }
    return result;
}

export function setReelStripGenerationLockedPosition(blueprint: Record<string, unknown>, reelIndex: number, position: number, symbolId: string): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => ({
        ...entry,
        lockedPositions: {...asLockedPositions(entry.lockedPositions), [String(position)]: symbolId},
    }));
}

export function removeReelStripGenerationLockedPosition(blueprint: Record<string, unknown>, reelIndex: number, position: number): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const locked = {...asLockedPositions(entry.lockedPositions)};
        Reflect.deleteProperty(locked, String(position));
        return {...entry, lockedPositions: locked};
    });
}

// The Modeler has visual editors for the common spacing, occurrence, and stack constraints; this parser
// remains the Advanced escape hatch for every other ReelStripConstraintSpec. It is pure and
// side-effect-free, so an incomplete expert edit can show its own inline error without replacing the
// visual draft -- see setReelStripGenerationConstraints for the actual mutator.
export function parseReelStripGenerationConstraintsJson(jsonText: string): {ok: true; constraints: unknown[]} | {ok: false; error: string} {
    if (jsonText.trim().length === 0) {
        return {ok: true, constraints: []};
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(jsonText);
    } catch (error) {
        return {ok: false, error: error instanceof Error ? error.message : String(error)};
    }
    if (!Array.isArray(parsed)) {
        return {ok: false, error: "Constraints must be a JSON array."};
    }
    return {ok: true, constraints: parsed};
}

// Commits a reel's fully-formed replacement entry wholesale, rather than patching one of its own fields
// like every mutator above -- the one primitive the Reel Strip Modeler's own explicit "Apply" action
// needs so editing a reel (its own local, not-yet-committed draft) never touches the shared blueprint
// until the user deliberately commits it. Reuses withReelStripGenerationEntry's own existing
// tolerant-of-a-missing-entry behavior rather than duplicating it.
export function applyReelStripGenerationEntry(blueprint: Record<string, unknown>, reelIndex: number, entry: Record<string, unknown>): void {
    withReelStripGenerationEntry(blueprint, reelIndex, () => entry);
}

export function setReelStripGenerationConstraints(blueprint: Record<string, unknown>, reelIndex: number, constraints: unknown[]): void {
    withReelStripGenerationEntry(blueprint, reelIndex, (entry) => {
        const next = {...entry};
        if (constraints.length === 0) {
            Reflect.deleteProperty(next, "constraints");
        } else {
            next.constraints = constraints;
        }
        return next;
    });
}

// Keeps the outer array length in sync with `reels` -- same reasoning as resizeReelStripsToReelCount.
export function resizeReelStripGenerationToReelCount(blueprint: Record<string, unknown>): void {
    if (blueprint.reelStripGeneration === undefined) {
        return;
    }
    const count = reelCount(blueprint);
    const entries = asReelStripGenerationEntries(blueprint.reelStripGeneration);
    const resized = entries.slice(0, count);
    while (resized.length < count) {
        resized.push({type: "literal", strip: []});
    }
    blueprint.reelStripGeneration = resized;
}

// ---- Reel generation mode (reelStrips/reelStripGeneration/symbolWeights are mutually exclusive in practice) ----

export type ReelGenerationMode = "reelSequences" | "reelStrips" | "reelStripGeneration" | "symbolWeights" | "default";

export function getReelGenerationMode(blueprint: Record<string, unknown>): ReelGenerationMode {
    if (blueprint.reelSequences !== undefined) return "reelSequences";
    if (blueprint.reelStrips !== undefined) {
        return "reelStrips";
    }
    if (blueprint.reelStripGeneration !== undefined) {
        return "reelStripGeneration";
    }
    if (blueprint.symbolWeights !== undefined) {
        return "symbolWeights";
    }
    return "default";
}

// The authored Blueprint must keep exactly one reel representation, but changing the rendered radio
// control must not silently erase the configuration on the side being left.  This editor-only draft is
// deliberately kept out of the Blueprint for the same reason as ReelStripGenerationDraft: Validate,
// Save and every runtime consumer see one canonical representation, while a user can still reverse an
// in-progress mode choice without rebuilding their reels from scratch.
export type ReelGenerationModeDrafts = {
    reelSequences?: unknown;
    wholeSequenceDraft?: {definitions: Record<string, unknown>[]; base: string; dirty: boolean};
    reelStrips?: string[][];
    reelStripGeneration?: Record<string, unknown>[];
    symbolWeights?: Record<string, number>;
};

function cloneReelGenerationDraft<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function rememberReelGenerationMode(blueprint: Record<string, unknown>, mode: ReelGenerationMode, drafts: ReelGenerationModeDrafts): void {
    if (mode === "reelSequences") {
        drafts.reelSequences = cloneReelGenerationDraft(blueprint.reelSequences);
    } else if (mode === "reelStrips" && blueprint.reelStrips !== undefined) {
        drafts.reelStrips = cloneReelGenerationDraft(asReelStrips(blueprint.reelStrips));
    } else if (mode === "reelStripGeneration" && blueprint.reelStripGeneration !== undefined) {
        drafts.reelStripGeneration = cloneReelGenerationDraft(asReelStripGenerationEntries(blueprint.reelStripGeneration));
    } else if (mode === "symbolWeights" && blueprint.symbolWeights !== undefined) {
        drafts.symbolWeights = cloneReelGenerationDraft(asSymbolWeights(blueprint.symbolWeights));
    }
}

// Switching modes keeps the blueprint exclusive: fields for every mode being left are removed. Moving
// from literal reel strips to the per-reel model is a representation-preserving conversion, though:
// each existing strip becomes that reel's literal entry instead of being silently replaced by an empty
// one. When supplied by the rendered editor, `drafts` restores a previously entered inactive mode;
// callers without UI drafts retain the canonical conversion behavior used by import and tests.
export function setReelGenerationMode(blueprint: Record<string, unknown>, mode: ReelGenerationMode, drafts?: ReelGenerationModeDrafts): void {
    const currentMode = getReelGenerationMode(blueprint);
    if (currentMode === mode) {
        return;
    }
    // Swapping to shared symbol weights must not start from an empty table: that instantly makes
    // every paytable symbol unreachable and turns a source switch into a validation wall. Derive the
    // starting weights from the reels the author already has before the old representation is removed.
    const derivedSymbolWeights = mode === "symbolWeights" ? deriveSymbolWeightsFromReels(blueprint) : undefined;
    if (drafts !== undefined) {
        rememberReelGenerationMode(blueprint, currentMode, drafts);
    }

    if (mode === "reelSequences") {
        blueprint.reelSequences = cloneReelGenerationDraft(drafts?.reelSequences ?? Array.from({length: reelCount(blueprint)}, () => ({type: "weighted", variants: []})));
        for (const key of ["reelStrips", "reelStripGeneration", "symbolWeights"]) Reflect.deleteProperty(blueprint, key);
        return;
    }
    Reflect.deleteProperty(blueprint, "reelSequences");
    if (mode === "reelStrips") {
        let strips: string[][];
        if (blueprint.reelStrips !== undefined) {
            strips = asReelStrips(blueprint.reelStrips);
        } else if (drafts?.reelStrips !== undefined) {
            strips = cloneReelGenerationDraft(drafts.reelStrips);
        } else {
            strips = new Array(reelCount(blueprint)).fill([]).map(() => []);
        }
        blueprint.reelStrips = strips;
        Reflect.deleteProperty(blueprint, "reelStripGeneration");
        Reflect.deleteProperty(blueprint, "symbolWeights");
    } else if (mode === "reelStripGeneration") {
        const literalStrips = blueprint.reelStrips !== undefined ? asReelStrips(blueprint.reelStrips) : undefined;
        let entries: Record<string, unknown>[];
        if (blueprint.reelStripGeneration !== undefined) {
            entries = asReelStripGenerationEntries(blueprint.reelStripGeneration);
            // A legacy/later-interrupted editor session can leave both representations behind, with
            // only a partial per-reel array alongside the complete literal strips.  Do not let those
            // missing entries turn a rendered switch to the Modeler into empty literal reels: retain
            // every already-authored per-reel entry and materialize the remaining literal strips.
            if (literalStrips !== undefined && entries.length < reelCount(blueprint)) {
                entries = Array.from({length: reelCount(blueprint)}, (_, reelIndex) => entries[reelIndex] ?? {type: "literal", strip: literalStrips[reelIndex] ?? []});
            }
        } else if (drafts?.reelStripGeneration !== undefined) {
            entries = cloneReelGenerationDraft(drafts.reelStripGeneration);
        } else if (literalStrips !== undefined) {
            entries = Array.from({length: reelCount(blueprint)}, (_, reelIndex) => ({type: "literal", strip: literalStrips[reelIndex] ?? []}));
        } else {
            entries = new Array(reelCount(blueprint)).fill(null).map(() => ({type: "literal", strip: []}));
        }
        blueprint.reelStripGeneration = entries;
        Reflect.deleteProperty(blueprint, "reelStrips");
        Reflect.deleteProperty(blueprint, "symbolWeights");
    } else if (mode === "symbolWeights") {
        const existingWeights = blueprint.symbolWeights !== undefined
            ? asSymbolWeights(blueprint.symbolWeights)
            : cloneReelGenerationDraft(drafts?.symbolWeights ?? {});
        blueprint.symbolWeights = Object.keys(existingWeights).length > 0
            ? existingWeights
            : cloneReelGenerationDraft(derivedSymbolWeights ?? {});
        Reflect.deleteProperty(blueprint, "reelStrips");
        Reflect.deleteProperty(blueprint, "reelStripGeneration");
    } else {
        Reflect.deleteProperty(blueprint, "reelStrips");
        Reflect.deleteProperty(blueprint, "reelStripGeneration");
        Reflect.deleteProperty(blueprint, "symbolWeights");
    }
}


/** Stores the shared editor's unapplied definitions in its owning editor's ref bookkeeping. */
export function retainWholeSequenceDraft(drafts: ReelGenerationModeDrafts, definitions: Record<string, unknown>[], base: string, dirty: boolean): void {
    drafts.wholeSequenceDraft = {definitions, base, dirty};
}
