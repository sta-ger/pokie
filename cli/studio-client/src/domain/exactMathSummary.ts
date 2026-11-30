import type {ExactMathScope} from "./exactMathScope";
import type {FreeGamesWholeRoundMetrics} from "../../../../src/weightedoutcome/computeFreeGamesExactRtp";

/**
 * The one exact-math headline Overview can show above the sampled whole-round summary.
 *
 * `rtp` is the exact total when free games make the table whole-round; otherwise it is the exact
 * paid-spin value and `wholeRound` is false. Consumers must never present the paid-spin value as the
 * player's whole-round RTP.
 */
export type ExactMathSummary = {
    readonly rtp: number;
    readonly paidRtp: number;
    readonly freeRtp?: number;
    /** Present when the exact table derives additive free-games RTP. */
    readonly freeGames?: {
        readonly triggerProbability: number;
        readonly expectedAward: number;
        readonly expectedFreeSpins: number;
        readonly maxFreeGames?: number;
    };
    readonly hitFrequency: number;
    readonly volatility: number;
    readonly maxWin: number;
    readonly outcomes: number;
    readonly scope: ExactMathScope;
    readonly wholeRound: boolean;
    /** Exact whole-round metrics when a capped additive free-games model makes them derivable. */
    readonly wholeRoundMetrics?: FreeGamesWholeRoundMetrics;
    /**
     * Set when later-settling feature payouts exist but this paid-spin table cannot prove a
     * whole-round figure (for example a market max-win cap). Consumers must not present paidRtp as
     * the player's whole-round RTP in that case.
     */
    readonly wholeRoundUnavailable?: string;
};
