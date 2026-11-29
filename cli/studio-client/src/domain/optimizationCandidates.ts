import type {GameModelProjection, StudioExactMathView} from "../api/types";
import {
    parsePaytablePath,
    tunableCurrentValue,
    type OptimizationPolicy,
    type OptimizationTarget,
} from "./optimizationRequest";

/**
 * Producer-selected precision for suggested candidate values. The authored paytable may use whole
 * credits, half-credit steps or decimals; the suggestion engine must follow that policy rather than
 * silently choosing one. "0.01" keeps the precise linear estimate; the coarser options are for
 * paytables that cannot accept fractional values.
 */
export type CandidateRounding = 1 | 0.5 | 0.1 | 0.01;

export const CANDIDATE_ROUNDING_OPTIONS: readonly {value: CandidateRounding; label: string}[] = [
    {value: 1, label: "Whole"},
    {value: 0.5, label: "0.5"},
    {value: 0.1, label: "0.1"},
    {value: 0.01, label: "0.01"},
];

export function describeCandidateRounding(rounding: CandidateRounding): string {
    if (rounding === 1) return "whole numbers";
    return `${rounding} steps`;
}

/** Round to the nearest accepted paytable step without leaking binary floating-point tails. */
export function roundCandidateValue(value: number, rounding: CandidateRounding): number {
    if (!Number.isFinite(value) || value < 0) return 0;
    if (rounding === 1) return Math.round(value);
    if (rounding === 0.5) return Number((Math.round(value * 2) / 2).toFixed(1));
    if (rounding === 0.1) return Number((Math.round(value * 10) / 10).toFixed(1));
    return Number((Math.round(value * 100) / 100).toFixed(2));
}

export type TunableCandidateSuggestion = {
    readonly values: number[];
    readonly source: "exact-contribution" | "broad-range";
    readonly note: string;
    /** The linear estimate itself, when a single-candidate confirmation is useful. */
    readonly estimate?: number;
};

function candidateLadder(suggested: number, rounding: CandidateRounding, current: number | undefined): number[] {
    const step = rounding;
    const values = [-2, -1, 0, 1, 2]
        .map((offset) => roundCandidateValue(suggested + offset * step, rounding))
        .filter((value) => value >= 0);
    // Keep the rounded linear estimate in the ladder. A producer who has chosen whole-number
    // precision should see 8, not an unreachable 8.19; a producer who chose 0.01 should see 8.19.
    values.push(roundCandidateValue(suggested, rounding));
    if (current !== undefined) values.push(current);
    return [...new Set(values)].sort((left, right) => left - right);
}

function broadRange(current: number | undefined): number[] {
    if (current === undefined || !Number.isFinite(current)) return [1, 2, 3, 5, 10];
    const integer = Number.isInteger(current);
    if (integer) {
        return [...new Set([
            current,
            current + 1,
            current + 2,
            current + 5,
            current * 2,
            current * 3,
        ].map((value) => Math.max(0, Math.round(value))))].sort((left, right) => left - right);
    }
    return [...new Set([
        current * 0.5,
        current * 0.75,
        current,
        current * 1.25,
        current * 1.5,
        current * 2,
    ].map((value) => roundCandidateValue(value, 0.01)))].sort((left, right) => left - right);
}

function currentRtpForScope(exactMath: StudioExactMathView, scope: OptimizationPolicy["scope"]): {
    currentRtp: number;
    paidRtp: number;
    effectiveMultiplier: number;
} | undefined {
    if (exactMath.status !== "ok") return undefined;
    const paidRtp = exactMath.analysis.rtp;
    if (scope === "logical-round" && exactMath.freeGamesRtp?.status === "available") {
        const totalRtp = exactMath.freeGamesRtp.totalRtp;
        return {
            currentRtp: totalRtp,
            paidRtp,
            effectiveMultiplier: paidRtp > 0 ? totalRtp / paidRtp : 1,
        };
    }
    return {currentRtp: paidRtp, paidRtp, effectiveMultiplier: 1};
}

/**
 * A pre-run candidate suggestion for one tunable field. When exact math is already available and the
 * target is RTP, use that field's exact contribution to estimate the value that would cross the
 * target, then offer a small ladder around it. This is a hint, not a promise: the UI must still run
 * the exact search. When the estimate is unavailable (non-RTP target, feature award, or no exact
 * table), fall back to a deliberately broad range so the producer is not stuck guessing only ±2.
 */
export function suggestTunableCandidates({
    path,
    target,
    scope,
    model,
    exactMath,
    rounding,
}: {
    path: string;
    target: OptimizationTarget | undefined;
    scope: OptimizationPolicy["scope"];
    model: GameModelProjection | undefined;
    exactMath: StudioExactMathView | undefined;
    /** Producer-selected paytable precision. Defaults to the authored value's natural precision. */
    rounding?: CandidateRounding;
}): TunableCandidateSuggestion | undefined {
    const current = tunableCurrentValue(path, model);
    const broad: TunableCandidateSuggestion = {
        values: broadRange(current),
        source: "broad-range",
        note: "Exact contribution is not available for this field/target, so this is a broad starting range. Review the candidate list before running.",
    };
    if (target === undefined || target.metric !== "rtp" || exactMath?.status !== "ok") return broad;
    const parsed = parsePaytablePath(path);
    if (parsed === undefined || current === undefined || !Number.isFinite(current) || current <= 0) return broad;
    const rtp = currentRtpForScope(exactMath, scope);
    if (rtp === undefined) return broad;
    const contribution = exactMath.events.entries
        .filter((event) => event.symbolId === parsed.symbolId && event.matchCount === parsed.matchCount)
        .reduce((sum, event) => sum + event.rtpContribution, 0);
    const effectiveContribution = contribution * rtp.effectiveMultiplier;
    if (!Number.isFinite(effectiveContribution) || effectiveContribution <= 0) return broad;
    const delta = target.value - rtp.currentRtp;
    const raw = current * (1 + delta / effectiveContribution);
    if (!Number.isFinite(raw) || raw < 0) {
        return {
            values: broadRange(current),
            source: "broad-range",
            note: "This field's exact RTP contribution is smaller than the requested move. Lowering or raising it alone would need a negative/zero payout, so tune a larger contributor or add another field.",
        };
    }
    const effectiveRounding = rounding ?? 0.01;
    const estimate = roundCandidateValue(raw, effectiveRounding);
    const values = candidateLadder(raw, effectiveRounding, current);
    const extreme = raw > current * 10;
    return {
        values,
        source: "exact-contribution",
        estimate,
        note: extreme
            ? `Estimated from this field's exact RTP contribution, but the estimate (${estimate}) is more than 10× the current value. Verify the field choice before running the search.`
            : `Estimated from this field's exact RTP contribution, rounded to ${describeCandidateRounding(effectiveRounding)}. The ladder includes ${estimate}; the exact search confirms it.`,
    };
}
