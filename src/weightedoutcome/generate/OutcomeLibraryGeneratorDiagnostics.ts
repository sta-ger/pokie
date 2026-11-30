import type {PokieGameInfo} from "../../gamepackage/PokieGameInfo.js";

// "exact": every reachable reel-stop tuple in the space was actually swept -- the library's own weights are
// the true combinatorial counts, not an estimate. "capped-coverage": the caller explicitly opted into
// sampling a space too large to sweep exhaustively (see CappedCoverageGenerationOptions on
// GenerateExactWeightedOutcomeLibraryOptions) -- the library is a real, honestly-labeled statistical sample
// through the exact same calculation path, never presented as canonical/exact.
export type OutcomeLibraryGenerationStrategy = "exact" | "capped-coverage";

// Generator/algorithm/seed/build/provenance diagnostics for one generateExactWeightedOutcomeLibrary run --
// returned alongside the library itself (see GenerateExactWeightedOutcomeLibraryResult) and, when a caller
// threads it into OutcomeLibraryFolderModeInput.generator, copied verbatim into that mode's own bundle
// index entry. totalOutcomeSpaceSize/sampledRawCount use the same bigint-safe number-or-decimal-string
// convention as StakeEngineStandaloneExactDecimal (see toBigIntSafeDecimal) since an exact reel-stop
// combination space routinely exceeds Number.MAX_SAFE_INTEGER.
export type OutcomeLibraryGeneratorDiagnostics = {
    readonly algorithm: string;
    readonly strategy: OutcomeLibraryGenerationStrategy;
    readonly totalOutcomeSpaceSize: number | string;
    readonly sampledRawCount: number | string;
    // Only present for "capped-coverage" -- the deterministic seed its own sampling draws were made from,
    // so the exact same sample can be reproduced later. "exact" generation uses no randomness at all.
    readonly seed?: string;
    readonly pokieVersion: string;
    readonly game: PokieGameInfo;
    readonly configHash?: string;
    /**
     * The resolved exact-space cap that selected this run's strategy.  This
     * is deliberately recorded even for exact output: a compatible library
     * must be able to prove the complete policy decision without recovering
     * defaults from the generator that wrote it.
     */
    readonly maxExactOutcomeSpaceSize: number | string;
    /** Present when a named compatibility policy selected the request's strategy/defaults. */
    readonly compatibilityPolicyVersion?: string;
    /**
     * Authored mechanics known to settle outside this paid-spin outcome library (for example "freeGames").
     * Their later-round payouts are not rows or weights here, so this source alone cannot establish the
     * whole-round game RTP. Absent means the generator did not record source feature scope.
     */
    readonly sourceFeatures?: readonly string[];
    readonly generatedAt: string;
};
