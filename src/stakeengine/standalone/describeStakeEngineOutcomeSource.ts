import type {CanonicalOutcomeSourceDescriptor} from "../../pregenerated/CanonicalOutcomeSourceDescriptor.js";

// The canonical-outcome-source metadata for an arbitrary Stake Engine outcome directory — see
// CanonicalOutcomeSourceDescriptor's own doc comment for why this exists as an explicit, machine-readable fact
// rather than something a caller infers from StakeEngineOutcomeSourceReading's own single readFromDirectory()
// method. `streaming: false` still means there is no per-outcome, byte-range random access the way a native
// outcome-library bundle's own index supports; report/analyze/diff nevertheless reduce books one JSONL line at
// a time through StakeEngineOutcomeSourceReader.analyzeFromDirectory(), never materializing every outcome. A
// plain function, not a class, since this fact never varies per directory/mode: every Stake Engine outcome
// directory's own reader makes the identical promise.
export function describeStakeEngineOutcomeSource(): CanonicalOutcomeSourceDescriptor {
    return {
        kind: "stakeEngine",
        streaming: false,
        limitations: [
            "Analysis streams each mode's lookup CSV and zstd-compressed books one line at a time; it cannot serve a single outcome by id without scanning (no random-access index).",
            "Normalizes verbatim Stake Engine events into StakeEngineOutcomeRecord -- never reconstructs a RoundRecord-shaped step model. The standalone reader ignores pokie-info.json for cost/events; Project reports may add its generator/coverage provenance as a separate, clearly labelled overlay.",
            "Weights describe one paid entry spin; feature payouts that settle in later rounds are not established by this export.",
            "Never re-derives or recovers the game model/blueprint that produced these outcomes.",
        ],
    };
}
