import type {WeightedOutcomeLibrary} from "./WeightedOutcomeLibrary.js";

// Exact total-RTP view for the authored additive-retrigger free-games mechanic. The paid-spin outcome
// library already gives the exact trigger probability and award distribution. A free spin is just another
// paid-spin reel draw at zero stake, so its expected base win is the paid-spin RTP; retriggers add a geometric
// series. This is exact for the authored freeGames shape in GameBlueprint (one scatter symbol, integer awards,
// additive retrigger, no other feature mechanics). It is deliberately returned as a separate, explicit
// estimate rather than folded into the library's own paid-spin analysis: the library records triggers, not
// future free-game records.
export type FreeGamesWholeRoundMetrics = {
    /** Share of paid rounds that return any win, including wins settled in free games. */
    readonly hitFrequency: number;
    /** Standard deviation of whole-paid-round payout, in bet units. */
    readonly standardDeviation: number;
    /** Paid-spin maximum plus the capped free-games allowance, each at the paid-spin maximum. */
    readonly maxWinUpperBound: number;
};

export type FreeGamesExactRtp =
    | {
          readonly status: "available";
          readonly baseRtp: number;
          readonly featureRtp: number;
          readonly totalRtp: number;
          readonly triggerProbability: number;
          readonly expectedAward: number;
          readonly expectedFreeSpins: number;
          readonly method: "additive-retrigger" | "additive-retrigger-capped";
          /** Present only when the authored feature has a hard total-free-games cap. */
          readonly maxFreeGames?: number;
          /**
           * Exact whole-round behaviour under the same additive free-games model. Only present for a
           * capped feature: without a finite cap the free-spin count (and therefore the exact
           * whole-round distribution) has no finite upper bound, even when expected RTP is finite.
           */
          readonly wholeRound?: FreeGamesWholeRoundMetrics;
      }
    | {
          readonly status: "infinite";
          readonly baseRtp: number;
          readonly triggerProbability: number;
          readonly expectedAward: number;
          readonly reason: string;
      }
    | {readonly status: "unsupported"; readonly reason: string};

/**
 * Expected free spins under a hard total-free-games cap. The state is (awarded, played); the cap
 * prevents any award beyond `maxFreeGames`, so every path is finite. The two-row DP keeps memory
 * linear in the cap while still evaluating the exact reward distribution.
 */
type AwardOutcomeStats = {
    weight: number;
    winSum: number;
    winSqSum: number;
    zeroWeight: number;
};

/**
 * Exact whole-round moments under a hard total-free-games cap. The free-game feature is a
 * finite-state process over (played, awarded) because each free spin advances `played` by one and
 * may add to `awarded`; iterating `played` down makes the recurrence acyclic even when an award
 * retriggers back to the same remaining count. Free-spin wins use the same paid-spin distribution
 * as the entry spin, which is the authored additive-retrigger model this function is documenting.
 */
function wholeRoundMetricsWithCap(
    awardStats: ReadonlyMap<number, AwardOutcomeStats>,
    totalWeight: number,
    maxFreeGames: number,
    maxPayoutMultiplier: number,
): FreeGamesWholeRoundMetrics | undefined {
    if (!(totalWeight > 0) || !Number.isFinite(maxPayoutMultiplier)) return undefined;
    const awards = [...awardStats.entries()].filter(([, stats]) => stats.weight > 0);
    if (awards.length === 0) return undefined;
    const awardDraws = awards.map(([award, stats]) => ({
        award,
        probability: stats.weight / totalWeight,
        meanWin: stats.winSum / stats.weight,
        meanWinSq: stats.winSqSum / stats.weight,
        zeroProbability: stats.zeroWeight / stats.weight,
    }));
    const size = maxFreeGames + 1;
    // v/q/z[played][awarded]: feature moments after `played` free spins have settled, with
    // `awarded` total free spins granted (the current award included). States with awarded <= played
    // are finished; their initialised values already encode "no further win" (v=q=0, z=1).
    const v = Array.from({length: size}, () => new Float64Array(size));
    const q = Array.from({length: size}, () => new Float64Array(size));
    const z = Array.from({length: size}, () => {
        const row = new Float64Array(size);
        row.fill(1);
        return row;
    });
    for (let played = maxFreeGames - 1; played >= 0; played--) {
        for (let awarded = played + 1; awarded <= maxFreeGames; awarded++) {
            let mean = 0;
            let meanSq = 0;
            let zero = 0;
            for (const draw of awardDraws) {
                const nextAwarded = Math.min(awarded + draw.award, maxFreeGames);
                const nextMean = v[played + 1]![nextAwarded]!;
                const nextMeanSq = q[played + 1]![nextAwarded]!;
                const nextZero = z[played + 1]![nextAwarded]!;
                mean += draw.probability * (draw.meanWin + nextMean);
                meanSq += draw.probability * (draw.meanWinSq + 2 * draw.meanWin * nextMean + nextMeanSq);
                zero += draw.probability * draw.zeroProbability * nextZero;
            }
            v[played]![awarded] = mean;
            q[played]![awarded] = meanSq;
            z[played]![awarded] = zero;
        }
    }
    let mean = 0;
    let meanSq = 0;
    let zero = 0;
    for (const [award, stats] of awards) {
        const drawProbability = stats.weight / totalWeight;
        const initialAwarded = Math.min(award, maxFreeGames);
        const featureMean = v[0]![initialAwarded]!;
        const featureMeanSq = q[0]![initialAwarded]!;
        const featureZero = z[0]![initialAwarded]!;
        const paidMean = stats.winSum / stats.weight;
        const paidMeanSq = stats.winSqSum / stats.weight;
        mean += drawProbability * (paidMean + featureMean);
        meanSq += drawProbability * (paidMeanSq + 2 * paidMean * featureMean + featureMeanSq);
        zero += drawProbability * (stats.zeroWeight / stats.weight) * featureZero;
    }
    const variance = Math.max(0, meanSq - mean * mean);
    if (!Number.isFinite(mean) || !Number.isFinite(variance) || !Number.isFinite(zero)) return undefined;
    return {
        hitFrequency: Math.min(1, Math.max(0, 1 - zero)),
        standardDeviation: Math.sqrt(variance),
        maxWinUpperBound: maxPayoutMultiplier * (1 + maxFreeGames),
    };
}

function expectedFreeSpinsWithCap(
    triggerProbability: number,
    awards: readonly {award: number; probability: number}[],
    maxFreeGames: number,
): number {
    let next = new Float64Array(maxFreeGames + 1);
    for (let played = maxFreeGames - 1; played >= 0; played--) {
        const current = new Float64Array(maxFreeGames + 1);
        for (let awarded = played + 1; awarded <= maxFreeGames; awarded++) {
            let value = 1 + (1 - triggerProbability) * next[awarded]!;
            for (const entry of awards) {
                const nextAwarded = Math.min(awarded + entry.award, maxFreeGames);
                if (nextAwarded > played + 1) {
                    value += triggerProbability * entry.probability * next[nextAwarded]!;
                }
            }
            current[awarded] = value;
        }
        next = current;
    }
    let expected = 0;
    for (const entry of awards) expected += entry.probability * next[Math.min(entry.award, maxFreeGames)]!;
    return expected;
}

/**
 * Derives the exact expected free-games RTP from an exact paid-spin library. The caller owns the decision
 * to display this next to the library's own paid-spin analysis; this function never changes the library.
 *
 * Assumptions (all true for the authored `mechanics.freeGames` shape):
 * - the only feature event in the library is `freeGamesTriggered`;
 * - every trigger awards the `count` recorded on that event;
 * - free spins use the same reels/paytable/bet as the triggering paid spin;
 * - retriggers are additive (the only supported policy).
 */
export function computeFreeGamesExactRtp<T extends string | number = string>(
    library: WeightedOutcomeLibrary<T>,
    baseRtp: number,
    maxFreeGames?: number,
): FreeGamesExactRtp {
    if (!Number.isFinite(baseRtp) || baseRtp < 0) {
        return {status: "unsupported", reason: "The paid-spin RTP is not a finite non-negative number."};
    }
    if (maxFreeGames !== undefined && (!Number.isSafeInteger(maxFreeGames) || maxFreeGames < 1)) {
        return {status: "unsupported", reason: "The free-games cap is not a positive safe integer."};
    }
    let totalWeight = 0;
    let triggerWeight = 0;
    let awardedWeight = 0;
    let maxPayoutMultiplier = 0;
    const awardWeights = new Map<number, number>();
    const awardStats = new Map<number, AwardOutcomeStats>();
    const eventTypes = new Set<string>();
    for (const outcome of library.outcomes) {
        totalWeight += outcome.weight;
        const payoutMultiplier = outcome.record.payoutMultiplier;
        if (!Number.isFinite(payoutMultiplier) || payoutMultiplier < 0) {
            return {status: "unsupported", reason: "An outcome has a non-finite or negative payout multiplier."};
        }
        maxPayoutMultiplier = Math.max(maxPayoutMultiplier, payoutMultiplier);
        let award = 0;
        let triggered = false;
        for (const event of outcome.record.featureEvents ?? []) {
            eventTypes.add(event.type);
            if (event.type !== "freeGamesTriggered") continue;
            const count = event.data !== undefined && typeof event.data === "object" && event.data !== null && "count" in event.data
                ? (event.data as {count?: unknown}).count
                : undefined;
            if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
                return {status: "unsupported", reason: "A freeGamesTriggered event does not carry a finite non-negative integer award count."};
            }
            award += count;
            triggered = true;
        }
        const stats = awardStats.get(award) ?? {weight: 0, winSum: 0, winSqSum: 0, zeroWeight: 0};
        stats.weight += outcome.weight;
        stats.winSum += outcome.weight * payoutMultiplier;
        stats.winSqSum += outcome.weight * payoutMultiplier * payoutMultiplier;
        if (payoutMultiplier === 0) stats.zeroWeight += outcome.weight;
        awardStats.set(award, stats);
        if (triggered) {
            triggerWeight += outcome.weight;
            awardedWeight += outcome.weight * award;
            awardWeights.set(award, (awardWeights.get(award) ?? 0) + outcome.weight);
        }
    }
    if (eventTypes.size === 0) {
        return {status: "unsupported", reason: "The library has no feature events, so there are no free games to add."};
    }
    if ([...eventTypes].some((type) => type !== "freeGamesTriggered")) {
        return {status: "unsupported", reason: "This library mixes free games with other feature events; total feature RTP cannot be derived from the paid-spin records alone."};
    }
    if (totalWeight <= 0 || triggerWeight <= 0) {
        return {status: "unsupported", reason: "The library has no weighted free-games trigger."};
    }
    const triggerProbability = triggerWeight / totalWeight;
    const expectedAward = awardedWeight / triggerWeight;
    if (!Number.isFinite(expectedAward) || expectedAward < 0) {
        return {status: "unsupported", reason: "The recorded free-games awards are not finite non-negative integers."};
    }
    const retriggerFactor = triggerProbability * expectedAward;
    if (maxFreeGames === undefined) {
        if (retriggerFactor >= 1) {
            return {
                status: "infinite",
                baseRtp,
                triggerProbability,
                expectedAward,
                reason: `Free-spin retriggers are supercritical: trigger probability ${(triggerProbability * 100).toFixed(4)}%, average award ${expectedAward.toFixed(4)} free games, expected retrigger factor ${retriggerFactor.toFixed(4)} ≥ 1. The geometric series does not converge, so expected total RTP is unbounded.`,
            };
        }
        const expectedFreeSpins = expectedAward / (1 - retriggerFactor);
        const featureRtp = triggerProbability * expectedFreeSpins * baseRtp;
        return {
            status: "available",
            baseRtp,
            featureRtp,
            totalRtp: baseRtp + featureRtp,
            triggerProbability,
            expectedAward,
            expectedFreeSpins,
            method: "additive-retrigger",
        };
    }
    const awards = [...awardWeights.entries()].map(([award, weight]) => ({award, probability: weight / triggerWeight}));
    const expectedFreeSpins = expectedFreeSpinsWithCap(triggerProbability, awards, maxFreeGames);
    const featureRtp = triggerProbability * expectedFreeSpins * baseRtp;
    const wholeRound = wholeRoundMetricsWithCap(awardStats, totalWeight, maxFreeGames, maxPayoutMultiplier);
    return {
        status: "available",
        baseRtp,
        featureRtp,
        totalRtp: baseRtp + featureRtp,
        triggerProbability,
        expectedAward,
        expectedFreeSpins,
        method: "additive-retrigger-capped",
        maxFreeGames,
        ...(wholeRound === undefined ? {} : {wholeRound}),
    };
}
