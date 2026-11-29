import type {VideoSlotSessionHandling} from "./VideoSlotSessionHandling.js";

/**
 * Structural video-slot session check.
 *
 * `PokieGame.createSession()` is deliberately typed as the generic `GameSessionHandling` so a
 * package can expose any session shape. Most game packages are video slots, though; this guard
 * narrows a loaded session to `VideoSlotSessionHandling` without relying on `instanceof` across
 * separate installed copies of POKIE.
 */
export function isVideoSlotSession<T extends string | number | symbol = string>(
    value: unknown,
): value is VideoSlotSessionHandling<T> {
    if (typeof value !== "object" || value === null) return false;
    const candidate = value as Record<string, unknown>;
    return [
        "play",
        "getBet",
        "getCreditsAmount",
        "getAvailableBets",
        "getSymbolsCombination",
        "getPaytable",
        "getAvailableSymbols",
        "getReelsNumber",
        "getReelsSymbolsNumber",
        "getLinesDefinitions",
        "getWinEvaluationResult",
        "getWinningLines",
        "getWinningScatters",
    ].every(method => typeof candidate[method] === "function");
}
