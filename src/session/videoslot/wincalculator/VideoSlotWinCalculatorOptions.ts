import type {SharedSlotMathModel} from "../../../wasm/math/SharedSlotMath.js";
import type {SharedSlotMathPool} from "../../../wasm/math/internal/SharedSlotMathPool.js";
import type {MultiplierResolving} from "../winevaluation/MultiplierResolving.js";
import {WinAggregationPolicy} from "../winevaluation/WinAggregationPolicy.js";

export type VideoSlotWinCalculatorOptions<T extends string | number | symbol = string> = {
    /** Explicit generated-model lowering; arbitrary injected evaluators retain the ordinary pipeline. */
    sharedMathModel?: SharedSlotMathModel;
    /** Optional game-owned bounded scratch memory; calculator results remain private. */
    sharedMathPool?: SharedSlotMathPool;
    /**
     * Trusted exact-enumeration sessions build this calculator from a config and shared model that
     * were both derived from one immutable blueprint in the same call. They can skip the per-session
     * and per-round revalidation that exists for mutable public configs, and derive each bet's model
     * from the already-canonical shared model instead. Never set this for a caller-owned mutable config.
     */
    sharedMathConfigIsImmutable?: boolean;
    aggregationPolicy?: WinAggregationPolicy<T>;
    multiplierResolver?: MultiplierResolving<T>;
    minimumClusterSize?: number;
    validateOnEvaluate?: boolean;
};
