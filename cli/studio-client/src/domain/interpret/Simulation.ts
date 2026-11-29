import type {WeightedBonusStatistics} from "../../../../../src/session/videoslot/authored/WeightedBonus.js";
import type {ReelSequenceStatistics} from "../../../../../src/session/videoslot/combinations/WeightedSequenceVariant.js";
import type {SimulationReport, SimulationReportSet, SimulationReportBreakdownComponent, StudioSimulationJobView} from "../../api/types.js";

// Pure view-model transforms for the Simulation tab — same role as interpretProjectDashboard.ts:
// main.ts/dom.ts consume these instead of branching on the raw job/report shapes themselves, and
// (being pure) these are unit-testable without a real DOM/jsdom.

export type SimulationProgressView = {
    /** Undefined only during the local queued state before Studio receives a durable job id. */
    jobId?: string;
    phase?: string;
    status: StudioSimulationJobView["status"];
    roundsCompleted: number;
    rounds: number;
    workers: number;
    percent: number;
    durationMs: number;
    // Only ever set when status === "failed" — the job's own safe error message (see
    // StudioSimulationService), not an API-call failure (those are rendered separately by main.ts's
    // own catch handling around each apiClient call).
    error?: string;
};

const SIMULATION_PHASE_LABELS: Record<string, string> = {
    preparing: "Preparing the game runtime",
    simulation: "Playing rounds",
    "finalizing / cleanup": "Finalizing and cleanup",
};

export function describeSimulationProgress(job: StudioSimulationJobView): SimulationProgressView {
    const percent = job.rounds > 0 ? Math.min(100, Math.round((job.roundsCompleted / job.rounds) * 100)) : 0;
    const stage = job.progress?.stage;
    return {
        jobId: job.id,
        phase: stage === undefined ? undefined : SIMULATION_PHASE_LABELS[stage] ?? stage,
        status: job.status,
        roundsCompleted: job.roundsCompleted,
        rounds: job.rounds,
        workers: job.workers,
        percent,
        durationMs: job.durationMs,
        error: job.error,
    };
}

export function isSimulationActive(job: StudioSimulationJobView): boolean {
    return job.status === "queued" || job.status === "running" || job.status === "cancelling";
}

export function isSimulationTerminal(job: StudioSimulationJobView): boolean {
    return job.status === "completed" || job.status === "failed" || job.status === "cancelled" || job.status === "recovery-required";
}

export type BreakdownRowView = SimulationReportBreakdownComponent & {category: string};

// undefined (not an empty array) when the report has no breakdown at all — a game whose session
// doesn't implement the optional categorization contract — matching SimulationReport.breakdown's own
// "absent, not empty" convention (see docs/cli.md's own note on this).
export function describeBreakdown(report: SimulationReport): BreakdownRowView[] | undefined {
    if (!report.breakdown) {
        return undefined;
    }
    return Object.entries(report.breakdown.components).map(([category, component]) => ({category, ...component}));
}

export type SingleSimulationReportView = {
    betMode?: string;
    targetRtp?: number;
    rtpDeviation?: number;
    jackpot?: SimulationReport["jackpot"];
    sampling?: SimulationReport["sampling"];
    diagnostics?: SimulationReport["diagnostics"];
    analytics?: SimulationReport["analytics"];
    workerSeedStrategy?: string;
    logicalRounds?: SimulationReport["logicalRounds"];
    modifiers?: SimulationReport["modifiers"];
    weightedBonus?: WeightedBonusStatistics;
    reelSequences?: ReelSequenceStatistics[];
    game: {id: string; name: string; version: string};
    rounds: number;
    requestedRounds: number;
    seed: string | null;
    totalBet: number;
    totalWin: number;
    rtp: number;
    rtpUnavailable?: {reason: "no-completed-paid-rounds" | "insufficient-completed-paid-rounds"; message: string};
    hitFrequency: number;
    maxWin: number;
    averageBet?: number;
    averagePayout?: number;
    maxWinFrequency?: number;
    stopReason?: "maxRounds" | "sessionStopped" | "converged";
    convergence?: {
        minRounds: number;
        rtpTolerance: number;
        checkIntervalRounds: number;
        stableChecks: number;
        checksPerformed: number;
        consecutiveStableChecks: number;
        achievedRtpHalfWidth: number | null;
    };
    durationMs: number;
    spinsPerSecond: number;
    workers: number;
    volatility?: number;
    payoutStandardDeviation?: number;
    rtpConfidenceInterval95?: {low: number; high: number};
    averagePayoutConfidenceInterval95?: {low: number; high: number};
    breakdown?: BreakdownRowView[];
    warnings: string[];
    recommendations: string[];
    payoutHistogram?: Record<string, number>;
    reproducibilityCommand?: string;
    configHash?: string;
    pokieVersion?: string;
};

export type SimulationReportSetView = {
    game: SimulationReport["game"];
    modes: Record<string, SingleSimulationReportView>;
};
export type SimulationReportView = SingleSimulationReportView | SimulationReportSetView;

/** True when this report observed any feature play, so whole-round metrics differ from paid-spin metrics. */
/** Human-facing RTP label; never formats an unavailable estimate as a percentage. */
export function formatSimulationRtp(view: Pick<SingleSimulationReportView, "rtp" | "rtpUnavailable">, digits = 2): string {
    return view.rtpUnavailable === undefined ? `${(view.rtp * 100).toFixed(digits)}%` : "n/a";
}

export function simulationHasFeatures(view: SingleSimulationReportView): boolean {
    const features = view.analytics?.features;
    if (features !== undefined) return Object.values(features).some((feature) => feature.entries > 0);
    return view.breakdown?.some((row) => row.category === "feature" && row.rounds > 0) ?? false;
}

/** A short, explicit suffix for labels whose exact and sampled scopes would otherwise look identical. */
export function simulationScopeSuffix(view: SingleSimulationReportView): string {
    return simulationHasFeatures(view) ? " — whole paid round, incl. features" : "";
}

// Bundles a completed job's SimulationReport with the extra statistics Studio surfaces alongside it
// (see StudioSimulationStatisticsView) into the one shape dom.ts renders — old reports/games without
// a breakdown (or without `statistics`, e.g. a job view reconstructed from an older format) simply
// leave those fields undefined rather than failing.
export function describeSimulationReport(report: SimulationReport, statistics?: StudioSimulationJobView["statistics"]): SingleSimulationReportView;
export function describeSimulationReport(report: SimulationReport | SimulationReportSet, statistics?: StudioSimulationJobView["statistics"]): SimulationReportView;
export function describeSimulationReport(
    report: SimulationReport | SimulationReportSet,
    statistics?: StudioSimulationJobView["statistics"],
): SimulationReportView {
    if ("modes" in report) return {game: report.game, modes: Object.fromEntries(Object.entries(report.modes).map(([id, mode]) => [id, describeSimulationReport(mode)]))};
    return {
        betMode: report.betMode,
        targetRtp: report.targetRtp,
        rtpDeviation: report.rtpDeviation,
        jackpot: report.jackpot,
        game: report.game,
        sampling: report.sampling,
        diagnostics: report.diagnostics,
        analytics: report.analytics,
        workerSeedStrategy: report.reproducibility?.workerSeedStrategy,
        logicalRounds: report.logicalRounds,
        modifiers: report.modifiers,
        weightedBonus: report.weightedBonus,
        reelSequences: report.reelSequences,
        rounds: report.rounds,
        requestedRounds: report.requestedRounds,
        seed: report.seed,
        totalBet: report.totalBet,
        totalWin: report.totalWin,
        rtp: report.rtp,
        rtpUnavailable: report.rtpUnavailable,
        hitFrequency: report.hitFrequency,
        maxWin: report.maxWin,
        averageBet: report.averageBet,
        averagePayout: report.averagePayout,
        maxWinFrequency: report.maxWinFrequency,
        stopReason: report.stopReason,
        convergence: report.convergence,
        durationMs: report.durationMs,
        spinsPerSecond: report.spinsPerSecond,
        workers: report.workers ?? 1,
        volatility: report.volatility ?? statistics?.volatility,
        payoutStandardDeviation: report.volatility ?? statistics?.payoutStandardDeviation,
        rtpConfidenceInterval95: report.rtpConfidenceInterval95 ?? statistics?.rtpConfidenceInterval95,
        averagePayoutConfidenceInterval95: report.averagePayoutConfidenceInterval95 ?? statistics?.averagePayoutConfidenceInterval95,
        breakdown: describeBreakdown(report),
        warnings: report.warnings ?? [],
        recommendations: report.recommendations ?? [],
        payoutHistogram: report.payoutHistogram ?? statistics?.payoutHistogram,
        reproducibilityCommand: report.reproducibility?.command,
        configHash: report.reproducibility?.configHash,
        pokieVersion: report.reproducibility?.pokieVersion,
    };
}

/** Feature analytics always carries a zero row for every built-in feature. A report without
 * free games must not render that row as if the mechanic were configured but never triggered. */
export function simulationSupportsFreeGames(view: Pick<SingleSimulationReportView, "analytics">): boolean {
    return view.analytics?.envelope.supportedFeatures.includes("freeGames") ?? false;
}
