import type {StudioBlueprintMathPreviewView} from "../api/types.js";

/**
 * The two legitimate RTP scopes you can ask a paytable scale to hit. "paid" is the paid entry
 * spin only; "whole" also includes free-game wins and retriggers. Keeping the scope explicit avoids the
 * old one-click action silently scaling the paid-spin number while the player experiences the full round.
 */
export type PaytableBalanceScope = "paid" | "whole";

export type PaytableBalanceMetrics = {
    readonly scope: PaytableBalanceScope;
    /** Exact RTP for the selected scope. */
    readonly rtp: number;
    /** Exact paid-spin hit frequency; whole-round hit frequency is a Simulation result unless the capped additive model supplies it. */
    readonly hitFrequency: number;
    /** Exact paid-spin standard deviation, in bet units. */
    readonly volatility: number;
    /** Exact paid-spin maximum, in bet units. */
    readonly maxWinBet: number;
    /** Exact whole-round metrics when the selected scope and capped additive free-games model make them derivable. */
    readonly wholeRoundHitFrequency?: number;
    readonly wholeRoundVolatility?: number;
    readonly wholeRoundMaxWinBet?: number;
};

export type PaytableBalanceNotice =
    | {status: "ok"; targetRtp: number; scope: PaytableBalanceScope; before: PaytableBalanceMetrics; after: PaytableBalanceMetrics}
    | {status: "error"; message: string};

type OkPreview = Extract<StudioBlueprintMathPreviewView, {status: "ok"}>;

export function balanceMetricsFromView(view: OkPreview, scope: PaytableBalanceScope): PaytableBalanceMetrics | undefined {
    const stake = view.stake > 0 ? view.stake : 1;
    const whole = scope === "whole" ? view.freeGamesRtp : undefined;
    if (scope === "whole" && whole?.status !== "available") return undefined;
    const wholeRound = scope === "whole" && whole?.status === "available" ? whole.wholeRound : undefined;
    return {
        scope,
        rtp: scope === "whole" && whole?.status === "available" ? whole.totalRtp : view.analysis.rtp,
        hitFrequency: view.analysis.hitFrequency,
        volatility: view.analysis.standardDeviation,
        maxWinBet: view.analysis.maxWin / stake,
        ...(wholeRound === undefined ? {} : {
            wholeRoundHitFrequency: wholeRound.hitFrequency,
            wholeRoundVolatility: wholeRound.standardDeviation,
            wholeRoundMaxWinBet: wholeRound.maxWinUpperBound,
        }),
    };
}

export function describePaytableBalanceScope(scope: PaytableBalanceScope): string {
    return scope === "whole" ? "Whole paid round (incl. free games)" : "Paid spin";
}

/** A concise before/after view for the scale result. Whole-round shape metrics need Simulation. */
export function describePaytableBalanceMetricRows(before: PaytableBalanceMetrics, after: PaytableBalanceMetrics): {
    label: string;
    before: string;
    after: string;
}[] {
    const percent = (value: number): string => `${(value * 100).toFixed(4)}%`;
    const number = (value: number): string => value.toFixed(4);
    const rows = [
        {label: "RTP", before: percent(before.rtp), after: percent(after.rtp)},
        {label: "Hit frequency (paid spins)", before: percent(before.hitFrequency), after: percent(after.hitFrequency)},
        {label: "Volatility (paid spins, σ)", before: number(before.volatility), after: number(after.volatility)},
        {label: "Max win (paid spins, × bet)", before: number(before.maxWinBet), after: number(after.maxWinBet)},
    ];
    if (before.wholeRoundHitFrequency !== undefined && after.wholeRoundHitFrequency !== undefined) {
        rows.push({label: "Hit frequency (whole round)", before: percent(before.wholeRoundHitFrequency), after: percent(after.wholeRoundHitFrequency)});
    }
    if (before.wholeRoundVolatility !== undefined && after.wholeRoundVolatility !== undefined) {
        rows.push({label: "Volatility (whole round, σ)", before: number(before.wholeRoundVolatility), after: number(after.wholeRoundVolatility)});
    }
    if (before.wholeRoundMaxWinBet !== undefined && after.wholeRoundMaxWinBet !== undefined) {
        rows.push({label: "Max win (whole round, upper bound, × bet)", before: number(before.wholeRoundMaxWinBet), after: number(after.wholeRoundMaxWinBet)});
    }
    return rows;
}
