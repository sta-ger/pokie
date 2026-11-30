import type {StakeEngineOutcomeSourceReadResult} from "./StakeEngineOutcomeSourceReadResult.js";
import {StakeEngineStandardEventClassifier} from "./StakeEngineStandardEventClassifier.js";
import type {StakeEngineEventClassifying} from "./StakeEngineEventClassifying.js";
import type {StakeEngineStandaloneAnalysis, StakeEngineStandaloneModeAnalysis} from "./StakeEngineStandaloneAnalysis.js";
import {StakeEngineStandaloneModeAccumulator} from "./internal/StakeEngineStandaloneModeAccumulator.js";
import type {StakeEngineStandaloneMode} from "./StakeEngineStandaloneMode.js";

// Computes exact -- not sampled -- weighted statistics directly over a standalone-read Stake Engine outcome
// directory's own normalized records, with no RoundRecord/WeightedOutcomeLibrary ever built to get there (see
// StakeEngineOutcomeRecord's own doc comment for why that's a deliberate non-goal here). Assumes its input is
// StakeEngineOutcomeSourceReader's own output with no error-level issues (that reader guarantees a non-empty,
// structurally consistent set of outcomes per mode whenever it returns any modes at all) -- this class does not
// re-validate the external format. Direct-call weights, positive totals, and finite moments are guarded.
//
// Every weighted sum here normalizes each outcome's weight (divides by totalWeight) *before* multiplying by
// whatever quantity it's being weighted by, rather than summing raw weight*value products and dividing once at
// the end -- the same overflow-avoidance discipline WeightedOutcomeLibraryAnalyzer itself uses, and for the same
// reason (see that class's own doc comment). The streaming reader drives the same accumulator directly.
export class StakeEngineStandaloneAnalyzer {
    private readonly classifier: StakeEngineEventClassifying;

    constructor(classifier: StakeEngineEventClassifying = new StakeEngineStandardEventClassifier()) {
        this.classifier = classifier;
    }

    public analyze(source: StakeEngineOutcomeSourceReadResult): StakeEngineStandaloneAnalysis {
        return {stakeDir: source.stakeDir, modes: source.modes.map((mode) => this.analyzeMode(mode))};
    }

    private analyzeMode(mode: StakeEngineStandaloneMode): StakeEngineStandaloneModeAnalysis {
        const accumulator = new StakeEngineStandaloneModeAccumulator(this.classifier);
        for (const outcome of mode.outcomes) accumulator.add(outcome);
        return accumulator.finish(mode.modeName, mode.cost);
    }
}
