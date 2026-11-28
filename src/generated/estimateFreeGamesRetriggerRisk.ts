import type {GameBlueprint} from "./GameBlueprint.js";

export type FreeGamesRetriggerRisk = {
    /** Probability that one paid spin starts the free-games feature. */
    triggerProbability: number;
    /** Average free games granted per trigger. */
    expectedAward: number;
    /** triggerProbability * expectedAward. At or above 1 the unbounded retrigger series diverges. */
    retriggerFactor: number;
    /** True when the authored feature has an explicit maxFreeGames cap. */
    capped: boolean;
    /** Deliberately approximate: independent visible-reel scatter presence, not a full grid enumeration. */
    method: "independent-visible-reel-approximation";
};

function generatedEntryProbability(entry: unknown, scatterSymbol: string): number | undefined {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
    const value = entry as Record<string, unknown>;
    if (value.type === "literal") {
        if (!Array.isArray(value.strip) || value.strip.length === 0) return undefined;
        return value.strip.filter((symbol) => symbol === scatterSymbol).length / value.strip.length;
    }
    if (value.type !== "generated") return undefined;
    const source = value.symbolCounts ?? value.symbolWeights;
    if (typeof source !== "object" || source === null || Array.isArray(source)) return undefined;
    const weights = source as Record<string, unknown>;
    let total = 0;
    let scatter = 0;
    for (const [symbol, raw] of Object.entries(weights)) {
        if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return undefined;
        total += raw;
        if (symbol === scatterSymbol) scatter += raw;
    }
    return total > 0 ? scatter / total : 0;
}

function scatterProbabilityForReel(blueprint: GameBlueprint, reelIndex: number, scatterSymbol: string): number | undefined {
    if (Array.isArray(blueprint.reelStrips)) {
        const strip = blueprint.reelStrips[reelIndex];
        if (!Array.isArray(strip) || strip.length === 0) return undefined;
        return strip.filter((symbol) => symbol === scatterSymbol).length / strip.length;
    }
    if (Array.isArray(blueprint.reelStripGeneration)) {
        return generatedEntryProbability(blueprint.reelStripGeneration[reelIndex], scatterSymbol);
    }
    if (blueprint.symbolWeights !== undefined) {
        let total = 0;
        let scatter = 0;
        for (const [symbol, raw] of Object.entries(blueprint.symbolWeights)) {
            if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return undefined;
            total += raw;
            if (symbol === scatterSymbol) scatter += raw;
        }
        return total > 0 ? scatter / total : 0;
    }
    return undefined;
}

/**
 * Estimates whether an authored additive free-games feature can retrigger forever.
 *
 * The model is intentionally conservative and cheap: each reel independently contributes at least one
 * visible scatter with probability `1 - (1 - p)^rows`; the per-reel probabilities are convolved to get
 * the paid-spin trigger distribution. It is an approximation (multiple scatters on one reel count once
 * here), but it is exact enough to catch the common "scatter is the most common symbol" accident before
 * a simulation spends its whole budget inside the feature.
 */
export function estimateFreeGamesRetriggerRisk(blueprint: GameBlueprint): FreeGamesRetriggerRisk | undefined {
    const freeGames = blueprint.mechanics?.freeGames;
    if (freeGames === undefined) return undefined;
    const scatterSymbol = freeGames.scatterSymbol;
    if (typeof scatterSymbol !== "string" || scatterSymbol.length === 0) return undefined;
    if (!Number.isInteger(blueprint.reels) || blueprint.reels <= 0 || !Number.isInteger(blueprint.rows) || blueprint.rows <= 0) return undefined;

    let distribution = [1];
    for (let reel = 0; reel < blueprint.reels; reel++) {
        const perStop = scatterProbabilityForReel(blueprint, reel, scatterSymbol);
        if (perStop === undefined) return undefined;
        const probability = perStop <= 0 ? 0 : 1 - (1 - perStop) ** blueprint.rows;
        const next = Array<number>(distribution.length + 1).fill(0);
        for (let count = 0; count < distribution.length; count++) {
            next[count] += distribution[count]! * (1 - probability);
            next[count + 1] += distribution[count]! * probability;
        }
        distribution = next;
    }

    let triggerProbability = 0;
    let weightedAward = 0;
    for (let count = 0; count < distribution.length; count++) {
        const award = freeGames.awardsByCount[String(count)];
        if (award === undefined) continue;
        triggerProbability += distribution[count]!;
        weightedAward += distribution[count]! * award;
    }
    if (triggerProbability <= 0) {
        return {triggerProbability: 0, expectedAward: 0, retriggerFactor: 0, capped: freeGames.maxFreeGames !== undefined, method: "independent-visible-reel-approximation"};
    }
    const expectedAward = weightedAward / triggerProbability;
    return {
        triggerProbability,
        expectedAward,
        retriggerFactor: triggerProbability * expectedAward,
        capped: freeGames.maxFreeGames !== undefined,
        method: "independent-visible-reel-approximation",
    };
}
