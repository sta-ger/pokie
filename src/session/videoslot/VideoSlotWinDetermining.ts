import {WinEvaluationResult} from "./winevaluation/WinEvaluationResult.js";
import type {WinAmountDetermining} from "../WinAmountDetermining.js";
import type {WinningClusterDescribing} from "./WinningClusterDescribing.js";
import type {WinningLineDescribing} from "./WinningLineDescribing.js";
import type {WinningScatterDescribing} from "./WinningScatterDescribing.js";
import type {WinningValueDescribing} from "./WinningValueDescribing.js";
import type {WinningWayDescribing} from "./WinningWayDescribing.js";

export interface VideoSlotWinDetermining<T extends string | number | symbol = string> extends WinAmountDetermining {
    getWinEvaluationResult?(): WinEvaluationResult<T>;

    getWinningLines(): Record<string, WinningLineDescribing<T>>;

    getWinningScatters(): Record<T, WinningScatterDescribing<T>>;

    getLinesWinning(): number;

    getScattersWinning(): number;

    // Optional so existing implementations of this interface (VideoSlotSession, custom
    // VideoSlotWinCalculating implementations, etc.) keep compiling unchanged. Cluster-pay wins
    // (adjacent same-symbol groups anywhere on the grid) are opt-in via a ClusterWinCalculating
    // implementation, e.g. ClusterWinCalculator.
    getWinningClusters?(): Record<string, WinningClusterDescribing<T>>;

    getClustersWinning?(): number;

    // Optional for the same reason. Per-symbol bet-multiplier values (each occurrence contributes
    // independently, no count-tiered payout lookup) are opt-in via a ValueWinCalculating
    // implementation, e.g. ValueWinCalculator.
    getWinningValues?(): Record<T, WinningValueDescribing<T>>;

    getValuesWinning?(): number;

    // Optional for the same reason. Multiplicative ways-to-win (243-ways-style) is opt-in via a
    // WaysWinCalculating implementation, e.g. WaysWinCalculator.
    getWinningWays?(): Record<T, WinningWayDescribing<T>>;

    getWaysWinning?(): number;
}
