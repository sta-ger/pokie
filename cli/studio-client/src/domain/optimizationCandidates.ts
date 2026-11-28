import type {GameModelProjection, StudioExactMathView} from "../api/types";
import {
    parsePaytablePath,
    tunableCurrentValue,
    type OptimizationPolicy,
    type OptimizationTarget,
} from "./optimizationRequest";

export type TunableCandidateSuggestion = {
    readonly values: number[];
    readonly source: "exact-contribution" | "broad-range";
    readonly note: string;
    /** The linear estimate itself, when a single-candidate confirmation is useful. */
    readonly estimate?: number;
};

function roundCandidate(value: number, integer: boolean): number {
    if (!Number.isFinite(value) || value < 0) return 0;
    return integer ? Math.round(value) : Math.round(value * 100) / 100;
}

function candidateLadder(suggested: number, integer: boolean, current: number | undefined): number[] {
    const step = integer ? 1 : 0.5;
    const values = [-2, -1, 0, 1, 2]
        .map((offset) => roundCandidate(suggested + offset * step, integer))
        .filter((value) => value >= 0);
    // Keep the precise linear estimate in the ladder even when the field's authored value is an
    // integer. An integer-only ladder can miss a reachable fractional target (for example 8.19),
    // which previously made "Suggest candidates" look like a no-op and forced a second failed run.
    values.push(Math.round(suggested * 100) / 100);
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
    ].map((value) => roundCandidate(value, false)))].sort((left, right) => left - right);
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
}: {
    path: string;
    target: OptimizationTarget | undefined;
    scope: OptimizationPolicy["scope"];
    model: GameModelProjection | undefined;
    exactMath: StudioExactMathView | undefined;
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
    const integer = Number.isInteger(current);
    const estimate = Math.round(raw * 100) / 100;
    const values = candidateLadder(raw, integer, current);
    const extreme = raw > current * 10;
    return {
        values,
        source: "exact-contribution",
        estimate,
        note: extreme
            ? `Estimated from this field's exact RTP contribution, but the estimate (${estimate}) is more than 10× the current value. Verify the field choice before running the search.`
            : `Estimated from this field's exact RTP contribution. The ladder includes the precise estimate ${estimate}; the exact search confirms it. Round to your paytable's own precision before applying if needed.`,
    };
}
