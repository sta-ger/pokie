import type {RoundRecord} from "../roundrecord/RoundRecord.js";
import {analyticsEnvelope, type FeatureAnalyticsObservation} from "./FeatureAnalytics.js";
/** Artifacts flatten their steps. Read that one level; events alone cannot prove lifecycle. */
export function recordAnalyticsObservation(artifact: RoundRecord, modelId: string): FeatureAnalyticsObservation {
    return {
        envelope: analyticsEnvelope(modelId, false, true),
        source: "outcome-library",
        logicalEntry: false,
        logicalCompletion: false,
        carriedSubround: false,
        cascadeSteps: 0,
        mode: artifact.betMode,
        features: [],
        components: artifact.wins.map((c) => ({
            type: c.type,
            id: c.id,
            symbol: c.symbolId === null ? null : String(c.symbolId),
            amount: c.winAmount,
            partition: c.type === "jackpot" ? "jackpot" : "unavailable",
            ...(typeof c.metadata?.source === "string" && c.metadata.source.trim().length > 0 ? {source: c.metadata.source} : {}),
        })),
    };
}
