import type {WeightedBonusStatistics} from "../session/videoslot/authored/WeightedBonus.js";
import type {ModifierStatistics} from "../simulation/ModifierStatistics.js";
import type {ReelSequenceStatistics} from "../session/videoslot/combinations/WeightedSequenceVariant.js";
import type {SimulationConvergenceOutcome} from "../simulation/SimulationConvergenceOutcome.js";
import type {SimulationStopReason} from "../simulation/SimulationStopReason.js";
import type {SimulationReportBreakdown} from "./SimulationReportBreakdown.js";
import type {SimulationReportJackpot} from "./SimulationReportJackpot.js";

export type SimulationReportReproducibility = {
    game: {id: string; name: string; version: string};
    seed: string | null;
    requestedRounds: number;
    actualRounds: number;
    command: string;
    // A plain, human-readable description of how each worker's seed was derived from the top-level
    // seed (see WorkerSeedStrategy.describe()) — present whenever `workers` is, i.e. whenever the
    // caller populated this reproducibility block at all (see SimulationReportBuilder). Optional only
    // for backward compatibility with older SimulationReport JSON that predates --workers.
    workerSeedStrategy?: string;
    configHash?: string;
    /** Outcome-library identity; never a runtime model/config hash. */
    libraryHash?: string;
    pokieVersion?: string;
};

export type SimulationReportExactReference = {
    /** Exact library mode this reference came from (normally "base"). */
    modeName: string;
    /** Exact RTP for the stated scope: paid-spin only, or paid + additive free games when freeGamesRtp is present. */
    rtp: number;
    /** Exact paid-spin RTP before any additive free-game contribution. */
    paidSpinRtp: number;
    /** Exact paid-spin hit frequency. */
    hitFrequency: number;
    /** Number of enumerated paid-spin outcomes in the library. */
    outcomes: number;
    /**
     * true: the library contains no feature events, so `rtp` is a complete paid-spin total.
     * false: feature triggers exist but later feature payouts are not included in the library.
     * undefined: the library was too large to inspect; treat the scope as paid-spin only.
     */
    featurePayoutsIncluded?: boolean;
    /** Exact total RTP derived from additive free-game triggers, when available. */
    freeGamesRtp?: {baseRtp: number; featureRtp: number; totalRtp: number};
    libraryHash?: string;
    generatedAt?: string;
};

export type SimulationReport = {
    /** Version of the canonical report contract; absent only on legacy files. */
    schemaVersion?: 1;
    diagnostics?: import("./describeSimulationDiagnostics.js").SimulationDiagnostics;
    analytics?: import("../simulation/FeatureAnalytics.js").FeatureAnalytics;
    logicalRounds?: import("../simulation/LogicalRoundStatistics.js").LogicalRoundStatistics;
    sampling?: {unit: "completed-logical-round"; acceptedSubrounds: number; carriedSubrounds?: number; excludedSubrounds: number; trajectories: "independent-session-per-worker"};
    modifiers?: ModifierStatistics;
    weightedBonus?: WeightedBonusStatistics;
    reelSequences?: ReelSequenceStatistics[];
    game: {id: string; name: string; version: string};
    requestedRounds: number;
    rounds: number;
    seed: string | null;
    totalBet: number;
    totalWin: number;
    rtp: number;
    /**
     * Present when the numeric `rtp` field cannot be interpreted as an RTP estimate. Currently set
     * when the play budget ended before a single paid round completed (for example an unbounded
     * free-games retrigger chain). Consumers must display this state explicitly instead of formatting
     * `rtp` as a percentage.
     */
    rtpUnavailable?: {
        reason: "no-completed-paid-rounds" | "insufficient-completed-paid-rounds";
        message: string;
    };
    hitFrequency: number;
    /** Largest single-round payout observed in this sample, in bet units; not the theoretical game maximum. */
    maxWin: number;
    durationMs: number;
    spinsPerSecond: number;
    // Number of worker threads the run was split across (1 by default). Optional only for backward
    // compatibility with SimulationReport JSON produced before --workers existed — every current
    // caller (pokie sim, Studio) always sets it. See docs/simulation.md for what workers=1 vs.
    // workers>1 guarantees (and doesn't guarantee) about matching the other's exact numbers.
    workers?: number;
    reproducibility?: SimulationReportReproducibility;
    warnings?: string[];
    recommendations?: string[];
    breakdown?: SimulationReportBreakdown;
    // Present only when the session exposed JackpotStatisticsProviding (see that interface's own doc
    // comment) — absent for every game without a configured jackpot, same additive-optional pattern as
    // breakdown/convergence/betMode.
    jackpot?: SimulationReportJackpot;
    // The bet mode this run was locked to (see ParallelSimulationRunOptions.betModeId) — absent for a
    // run that never selected one, same as every other additive-optional field on this type.
    betMode?: string;
    // This mode's declared RTP target (see gamepackage/BetMode.ts's own targetRtp field) — set by the
    // caller (pokie sim reads it straight off the loaded game package's getBetModes(), never guesses
    // or derives it), so absent whenever the game doesn't declare one for the locked mode, or no mode
    // was locked at all. rtpDeviation (rtp - targetRtp) is only present alongside it.
    targetRtp?: number;
    rtpDeviation?: number;
    // Passthroughs/trivial derivations from the same SimulationStatistics this report's core rtp/
    // totalBet/totalWin already come from (see SimulationReportBuilder) — no simulation math is
    // duplicated here, only surfaced. averageBet/averagePayout are totalBet/totalWin divided by
    // rounds, using this report's OWN (possibly bet-mode-overridden) totalBet/totalWin — never
    // SimulationStatistics.averageBet/averagePayout directly, since those stay nominal-bet-based even
    // when a mode is locked (see SimulationReportBuilder's own comment on why).
    averageBet?: number;
    averagePayout?: number;
    // Standard deviation of per-round payout amounts (SimulationStatistics.volatility) — a property of
    // the payouts actually won, so unaffected by whether this run locked a bet mode (unlike
    // totalBet/rtp, which depend on which stake basis is being charged).
    volatility?: number;
    // Raw round counts per payout bucket (SimulationStatistics.payoutHistogram, passed through
    // unchanged) — see PayoutHistogramBucketOrder.ts for the fixed bucket keys/ordering this uses.
    payoutHistogram?: Record<string, number>;
    // Exact largest positive payout frequency in this report's sampling population.
    // Analytics separately counts the zero maximum in an all-zero accepted-subround run.
    maxWinFrequency?: number;
    averagePayoutConfidenceInterval95?: {low: number; high: number};
    rtpConfidenceInterval95?: {low: number; high: number};
    // Why this run stopped at `rounds` rather than necessarily playing every `requestedRounds` — see
    // SimulationStopReason. Optional only for backward compatibility with a SimulationReport JSON that
    // predates this field (every current caller, pokie sim included, always sets it).
    stopReason?: SimulationStopReason;
    // Present only when this run opted into ParallelSimulationRunOptions.convergence (see `pokie sim`'s
    // --min-rounds/--rtp-tolerance/--check-interval/--stable-checks flags) — absent for every run that
    // used the plain fixed-round path, same as betMode/targetRtp being absent for a run that never
    // locked a bet mode.
    convergence?: SimulationConvergenceOutcome;
    /**
     * Optional Studio-attached exact reference for the current saved design. Present only when the
     * exact library is compatible with the report's own source revision. The report itself remains an
     * empirical sample; this block is a comparison aid, never a replacement for the sample metrics.
     */
    exactReference?: SimulationReportExactReference;
};
