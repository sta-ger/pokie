/**
 * A producer-facing target profile, deliberately separate from the game's authored math.
 *
 * POKIE reports RTP, hit frequency, volatility (standard deviation) and max win. A single RTP target
 * does not describe the game a producer actually wants: two designs can both hit 96% while one is a
 * low-volatility grind and the other is a bonus-led game. This module turns those four numbers into
 * an explicit pass/fail checklist. It never changes the design or claims an industry standard; the
 * targets are the team's own, stored locally in this browser.
 */
export type ProfileTargets = {
    /** Target whole-round RTP in percent, e.g. 96. */
    readonly rtpPct?: number;
    /** Acceptable distance from the RTP target, in percentage points. Defaults to 0.5. */
    readonly rtpTolerancePp?: number;
    /** Optional inclusive whole-round hit-frequency range, in percent. */
    readonly hitFrequencyMinPct?: number;
    readonly hitFrequencyMaxPct?: number;
    /** Optional inclusive whole-round standard-deviation range, in bet units. */
    readonly volatilityMin?: number;
    readonly volatilityMax?: number;
    /** Optional minimum whole-round max win, in bet units. */
    readonly maxWinMinBet?: number;
};

export type ProfileMetricValues = {
    /** Whole-round RTP in percent. */
    readonly rtpPct?: number;
    /** Whole-round hit frequency in percent. */
    readonly hitFrequencyPct?: number;
    /** Whole-round standard deviation in bet units. */
    readonly volatility?: number;
    /** Whole-round max win in bet units. */
    readonly maxWinBet?: number;
    /** Short, honest description of where these values came from. */
    readonly scope: string;
};

export type ProfileTargetCheck = {
    readonly key: "rtp" | "hitFrequency" | "volatility" | "maxWin";
    readonly label: string;
    readonly target: string;
    readonly current: string;
    readonly status: "pass" | "fail" | "unset" | "unavailable";
};

export type ProfileTargetEvaluation = {
    readonly status: "unset" | "incomplete" | "pass" | "fail";
    readonly checks: readonly ProfileTargetCheck[];
};

export const PROFILE_TARGETS_STORAGE_PREFIX = "pokie.profile-targets.v1:";

function finiteNonNegative(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function optionalNonNegative(value: unknown): number | undefined {
    return finiteNonNegative(value) ? value : undefined;
}

/** Parses a persisted or pasted target object, dropping malformed fields rather than throwing. */
export function parseProfileTargets(value: unknown): ProfileTargets | undefined {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const raw = value as Record<string, unknown>;
    const rtpPct = finiteNonNegative(raw.rtpPct) && raw.rtpPct <= 100 ? raw.rtpPct : undefined;
    const rtpTolerancePp = optionalNonNegative(raw.rtpTolerancePp);
    const hitFrequencyMinPct = finiteNonNegative(raw.hitFrequencyMinPct) && raw.hitFrequencyMinPct <= 100 ? raw.hitFrequencyMinPct : undefined;
    const hitFrequencyMaxPct = finiteNonNegative(raw.hitFrequencyMaxPct) && raw.hitFrequencyMaxPct <= 100 ? raw.hitFrequencyMaxPct : undefined;
    const volatilityMin = optionalNonNegative(raw.volatilityMin);
    const volatilityMax = optionalNonNegative(raw.volatilityMax);
    const maxWinMinBet = optionalNonNegative(raw.maxWinMinBet);
    if (
        (hitFrequencyMinPct !== undefined && hitFrequencyMaxPct !== undefined && hitFrequencyMinPct > hitFrequencyMaxPct) ||
        (volatilityMin !== undefined && volatilityMax !== undefined && volatilityMin > volatilityMax)
    ) {
        return undefined;
    }
    const parsed: ProfileTargets = {
        ...(rtpPct === undefined ? {} : {rtpPct}),
        ...(rtpTolerancePp === undefined ? {} : {rtpTolerancePp}),
        ...(hitFrequencyMinPct === undefined ? {} : {hitFrequencyMinPct}),
        ...(hitFrequencyMaxPct === undefined ? {} : {hitFrequencyMaxPct}),
        ...(volatilityMin === undefined ? {} : {volatilityMin}),
        ...(volatilityMax === undefined ? {} : {volatilityMax}),
        ...(maxWinMinBet === undefined ? {} : {maxWinMinBet}),
    };
    return Object.keys(parsed).length === 0 ? undefined : parsed;
}

export function profileTargetsStorageKey(projectRoot: string): string {
    return `${PROFILE_TARGETS_STORAGE_PREFIX}${projectRoot}`;
}

function percent(value: number | undefined): string {
    return value === undefined ? "—" : `${value.toFixed(4)}%`;
}

function number(value: number | undefined): string {
    return value === undefined ? "—" : value.toFixed(4);
}

function rangeTarget(min: number | undefined, max: number | undefined, suffix: string): string {
    if (min !== undefined && max !== undefined) return `${min}${suffix} – ${max}${suffix}`;
    if (min !== undefined) return `≥ ${min}${suffix}`;
    if (max !== undefined) return `≤ ${max}${suffix}`;
    return "—";
}

function inRange(value: number | undefined, min: number | undefined, max: number | undefined): ProfileTargetCheck["status"] {
    if (min === undefined && max === undefined) return "unset";
    if (value === undefined) return "unavailable";
    if (min !== undefined && value < min) return "fail";
    if (max !== undefined && value > max) return "fail";
    return "pass";
}

function rtpStatus(value: number | undefined, target: number, tolerance: number): ProfileTargetCheck["status"] {
    if (value === undefined) return "unavailable";
    return Math.abs(value - target) <= tolerance ? "pass" : "fail";
}

function minimumStatus(value: number | undefined, minimum: number): ProfileTargetCheck["status"] {
    if (value === undefined) return "unavailable";
    return value >= minimum ? "pass" : "fail";
}

/**
 * Evaluates a target profile against one set of whole-round metrics. Missing metrics become
 * "unavailable", never a guessed pass. A profile with no targets is "unset"; a target whose metric is
 * unavailable makes the overall result "incomplete" rather than pretending the design passed.
 */
export function evaluateProfileTargets(targets: ProfileTargets, metrics: ProfileMetricValues): ProfileTargetEvaluation {
    const checks: ProfileTargetCheck[] = [];
    if (targets.rtpPct !== undefined) {
        const tolerance = targets.rtpTolerancePp ?? 0.5;
        checks.push({
            key: "rtp",
            label: `RTP ± ${tolerance} pp`,
            target: `≈ ${targets.rtpPct}%`,
            current: percent(metrics.rtpPct),
            status: rtpStatus(metrics.rtpPct, targets.rtpPct, tolerance),
        });
    }
    if (targets.hitFrequencyMinPct !== undefined || targets.hitFrequencyMaxPct !== undefined) {
        checks.push({
            key: "hitFrequency",
            label: "Whole-round hit frequency",
            target: rangeTarget(targets.hitFrequencyMinPct, targets.hitFrequencyMaxPct, "%"),
            current: percent(metrics.hitFrequencyPct),
            status: inRange(metrics.hitFrequencyPct, targets.hitFrequencyMinPct, targets.hitFrequencyMaxPct),
        });
    }
    if (targets.volatilityMin !== undefined || targets.volatilityMax !== undefined) {
        checks.push({
            key: "volatility",
            label: "Whole-round volatility (σ)",
            target: rangeTarget(targets.volatilityMin, targets.volatilityMax, ""),
            current: number(metrics.volatility),
            status: inRange(metrics.volatility, targets.volatilityMin, targets.volatilityMax),
        });
    }
    if (targets.maxWinMinBet !== undefined) {
        checks.push({
            key: "maxWin",
            label: "Whole-round max win",
            target: `≥ ${targets.maxWinMinBet}× bet`,
            current: metrics.maxWinBet === undefined ? "—" : `${metrics.maxWinBet.toFixed(4)}× bet`,
            status: minimumStatus(metrics.maxWinBet, targets.maxWinMinBet),
        });
    }
    if (checks.length === 0) return {status: "unset", checks};
    if (checks.some((check) => check.status === "fail")) return {status: "fail", checks};
    if (checks.some((check) => check.status === "unavailable")) return {status: "incomplete", checks};
    return {status: "pass", checks};
}
