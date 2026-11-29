import type {JackpotStatisticsSnapshot} from "../session/JackpotStatisticsSnapshot.js";
import {BASE_SIMULATION_CATEGORY} from "../simulation/SimulationCategoryNames.js";
import {SimulationCategoryOrdering} from "../simulation/SimulationCategoryOrdering.js";
import type {SimulationBreakdownComponent} from "../simulation/SimulationBreakdownComponent.js";
import type {SimulationReport, SimulationReportReproducibility} from "./SimulationReport.js";
import type {SimulationReportBreakdown, SimulationReportBreakdownComponent} from "./SimulationReportBreakdown.js";
import type {SimulationReportBuilding} from "./SimulationReportBuilding.js";
import type {SimulationReportInput} from "./SimulationReportInput.js";
import type {SimulationReportJackpot, SimulationReportJackpotPool} from "./SimulationReportJackpot.js";
import {describeRtpSanityWarning} from "./describeRtpSanityWarning.js";

type CoreMetrics = Omit<SimulationReport, "reproducibility" | "warnings" | "recommendations" | "breakdown" | "jackpot">;

export class SimulationReportBuilder implements SimulationReportBuilding {
    public static readonly LOW_ROUNDS_WARNING_THRESHOLD: number = 10000;
    // Below this many completed paid rounds the ratio totalWin/totalBet is dominated by one or two
    // outliers (often a feature that consumed the whole play budget). Reporting it as an RTP percentage
    // is worse than reporting "unavailable": 1 paid round can produce a seven-digit percentage.
    public static readonly MIN_COMPLETED_PAID_ROUNDS_FOR_RTP: number = 10;
    // A non-base category that appeared with fewer rounds than this never triggers the "zero win"
    // warning below, even if every one of those rounds happened to lose — an all-zero streak that
    // short is common variance, not a signal. At 20 rounds, even a generously high 30% per-round hit
    // rate for the category still has only a ~0.08% chance of losing every single time (0.7^20), so a
    // warning past this threshold is unlikely to be a false positive for any game with an intentional
    // feature.
    public static readonly MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING: number = 20;

    public build(input: SimulationReportInput): SimulationReport {
        const {gameInfo, requestedRounds, seed, statistics, durationMs, packageRoot, workerSeedStrategy, betMode, targetRtp, stopReason, convergence, configHash, pokieVersion} =
            input;
        const workers = input.workers ?? 1;
        const spinsPerSecond = Math.round(statistics.rounds / (Math.max(durationMs, 1) / 1000));

        const metrics = statistics.logicalRoundMetrics ?? statistics;
        const rounds = metrics.rounds;
        const totalBet = statistics.totalBet;
        const totalWin = statistics.totalPayout;
        const featureConsumedBudget = rounds < SimulationReportBuilder.MIN_COMPLETED_PAID_ROUNDS_FOR_RTP &&
            ((statistics.logicalSampling?.excludedSubrounds ?? 0) > 0 || statistics.rounds > rounds * 10);
        const rtpUnavailable = rounds === 0 || featureConsumedBudget
            ? {
                reason: (rounds === 0 ? "no-completed-paid-rounds" : "insufficient-completed-paid-rounds") as "no-completed-paid-rounds" | "insufficient-completed-paid-rounds",
                message: rounds === 0
                    ? "No paid round completed within the play budget, so RTP is undefined. A feature may be retriggering indefinitely; lower the trigger frequency or award size, add a maxFreeGames cap, or use a larger budget only to inspect the feature."
                    : `Only ${rounds} paid round(s) completed within the play budget, so RTP is not reported. A feature may be consuming almost the whole budget; lower its trigger frequency/awards, add a maxFreeGames cap, or use a larger budget only to inspect the feature.`,
            }
            : undefined;
        const rtp = rtpUnavailable === undefined ? statistics.rtp : 0;

        const core: CoreMetrics = {
            game: {id: gameInfo.id, name: gameInfo.name, version: gameInfo.version},
            requestedRounds,
            rounds,
            seed: seed ?? null,
            totalBet,
            totalWin,
            rtp,
            ...(rtpUnavailable === undefined ? {} : {rtpUnavailable}),
            hitFrequency: rounds > 0 ? metrics.hitCount / rounds : 0,
            maxWin: metrics.maxWin,
            durationMs,
            spinsPerSecond,
            workers,
            betMode,
            targetRtp,
            rtpDeviation: targetRtp !== undefined && rtpUnavailable === undefined ? rtp - targetRtp : undefined,
            // Completed logical samples exclude unfinished tails from means and distributions;
            // monetary totals and RTP above still include every observed accepted play.
            averageBet: rounds > 0 ? metrics.totalBet / rounds : 0,
            averagePayout: rounds > 0 ? metrics.totalPayout / rounds : 0,
            // Payout-based, not bet-based -- unaffected by bet mode locking, so always passed straight
            // through from statistics (see SimulationReport.ts's own doc comment).
            volatility: metrics.volatility,
            payoutHistogram: {...metrics.payoutHistogram},
            maxWinFrequency: metrics.maxWinFrequency ?? 0,
            averagePayoutConfidenceInterval95: metrics.averagePayoutConfidenceInterval95,
            rtpConfidenceInterval95: metrics.rtpConfidenceInterval95,
            stopReason,
            convergence,
        };

        const breakdown = this.buildBreakdown(input.breakdown, core.totalBet);
        const jackpot = this.buildJackpot(input.jackpot, core.totalBet);
        const diagnostics = this.buildDiagnostics(core, input);
        const warnings = this.buildWarnings(
            core,
            breakdown,
            statistics.logicalRoundMetrics ? statistics.rounds : undefined,
            statistics.analytics?.envelope.supportedFeatures,
        );
        if (diagnostics.precision === "insufficientPrecision") {
            const tolerance = core.convergence?.rtpTolerance;
            const nearMiss =
                core.convergence !== undefined &&
                diagnostics.achievedRtpHalfWidth !== null &&
                tolerance !== undefined &&
                diagnostics.achievedRtpHalfWidth <= tolerance &&
                core.convergence.consecutiveStableChecks < core.convergence.stableChecks;
            warnings.push(nearMiss
                ? `The final 95% RTP interval half-width (${(diagnostics.achievedRtpHalfWidth! * 100).toFixed(2)} pp) is already within the requested ±${(tolerance! * 100).toFixed(2)} pp tolerance, but the run reached its spin budget after ${core.convergence!.consecutiveStableChecks}/${core.convergence!.stableChecks} stable checks. This is a near miss, not a failed interval: run more spins to confirm stability.`
                : "Maximum budget or session stop reached without the requested empirical precision.");
        }
        if (diagnostics.precision === "insufficientSamples" || diagnostics.precision === "uninformative") warnings.push("Insufficient evidence for precision: too few usable samples, no charged stake or an uninformative losing prefix.");
        return {
            schemaVersion: 1,
            ...core,
            diagnostics,
            ...(statistics.analytics ? {analytics: statistics.analytics} : {}),
            ...(statistics.logicalRounds ? {logicalRounds: statistics.logicalRounds} : {}),
            ...(statistics.logicalRoundMetrics ? {sampling: {unit: "completed-logical-round" as const, acceptedSubrounds: statistics.rounds, carriedSubrounds: statistics.logicalSampling?.carriedSubrounds ?? 0, excludedSubrounds: statistics.logicalSampling?.excludedSubrounds ?? 0, trajectories: "independent-session-per-worker" as const}} : {}),
            ...(statistics.modifiers ? {modifiers: statistics.modifiers} : {}),
            ...(statistics.weightedBonus ? {weightedBonus: statistics.weightedBonus} : {}),
            ...(statistics.reelSequences ? {reelSequences: statistics.reelSequences} : {}),
            breakdown,
            jackpot,
            reproducibility: this.buildReproducibility(core, input.reproducibilityPath ?? packageRoot, workerSeedStrategy, configHash, pokieVersion),
            warnings,
            recommendations: this.buildRecommendations(core),
        };
    }

    private buildDiagnostics(core: CoreMetrics, input: SimulationReportInput): NonNullable<SimulationReport["diagnostics"]> {
        const {statistics} = input;
        const samples = statistics.logicalRoundMetrics ?? statistics;
        const ci = samples.rtpConfidenceInterval95;
        const halfWidth = (ci.high - ci.low) / 2;
        const limitations = ["Empirical estimates only: unseen rare outcomes and normal-approximation error remain possible; precision does not prove configured target RTP."];
        if (!statistics.analytics) limitations.push("Feature analytics unavailable (legacy or missing observations).");
        else {
            if (!statistics.analytics.envelope.lifecycle) limitations.push("Feature status attribution unsupported: custom names, categories and flattened events do not prove entry, retrigger, duration or completion.");
            if (!statistics.analytics.envelope.components) limitations.push("Component attribution unsupported; unassignable win remains in the unavailable monetary partition.");
            for (const name of statistics.analytics.envelope.supportedFeatures) if (!statistics.analytics.features[name].entries) limitations.push(`${name}: supported but no entries observed; feature precision unavailable.`);
        }
        if (statistics.weightedBonus?.outcomes.some(o => o.weight > 0 && o.uncovered) || statistics.reelSequences?.some(r => r.variants.some(v => v.weight > 0 && v.uncovered))) limitations.push("Positive-weight configured outcomes remain uncovered; the sample does not establish rare-event coverage.");
        let precision: NonNullable<SimulationReport["diagnostics"]>["precision"] = "notRequested";
        if (samples.rounds < 2) precision = "insufficientSamples";
        else if (samples.totalBet === 0 || samples.hitCount === 0) precision = "uninformative";
        else if (core.convergence) {
            const attained = core.stopReason === "converged" && samples.rounds >= core.convergence.minRounds &&
                core.convergence.consecutiveStableChecks >= core.convergence.stableChecks && halfWidth <= core.convergence.rtpTolerance;
            precision = attained ? "empiricalPrecision" : "insufficientPrecision";
        }
        return {
            sampleUnit: statistics.logicalRoundMetrics ? "completed-logical-round" : "accepted-subround",
            samples: samples.rounds,
            achievedRtpHalfWidth: Number.isFinite(halfWidth) ? halfWidth : null,
            precision,
            coverageLimitations: limitations,
        };
    }

    private hasSeed(core: CoreMetrics): boolean {
        return core.seed !== null && core.seed.trim().length > 0;
    }

    private buildReproducibility(
        core: CoreMetrics,
        packageRoot: string | undefined,
        workerSeedStrategy: string | undefined,
        configHash: string | undefined,
        pokieVersion: string | undefined,
    ): SimulationReportReproducibility {
        const target = packageRoot && packageRoot.trim().length > 0 ? packageRoot : "<packageRoot>";
        const parts = ["pokie", "sim", target, "--rounds", String(core.requestedRounds)];
        if (this.hasSeed(core)) {
            parts.push("--seed", core.seed as string);
        }
        if (core.workers !== 1) {
            parts.push("--workers", String(core.workers));
        }
        if (core.betMode !== undefined) {
            parts.push("--mode", core.betMode);
        }
        if (core.convergence) {
            parts.push(
                "--min-rounds",
                String(core.convergence.minRounds),
                "--rtp-tolerance",
                String(core.convergence.rtpTolerance),
                "--check-interval",
                String(core.convergence.checkIntervalRounds),
                "--stable-checks",
                String(core.convergence.stableChecks),
            );
        }

        return {
            game: core.game,
            seed: core.seed,
            requestedRounds: core.requestedRounds,
            actualRounds: core.rounds,
            command: parts.join(" "),
            workerSeedStrategy,
            ...(configHash === undefined ? {} : {configHash}),
            ...(pokieVersion === undefined ? {} : {pokieVersion}),
        };
    }

    private buildWarnings(
        core: CoreMetrics,
        breakdown: SimulationReportBreakdown | undefined,
        acceptedSubrounds?: number,
        supportedFeatures?: readonly string[],
    ): string[] {
        const warnings: string[] = [];

        if (!this.hasSeed(core)) {
            warnings.push("No seed was provided — this run is not reproducible.");
        }

        const converged =
            core.stopReason === "converged" &&
            core.convergence !== undefined &&
            core.rounds >= core.convergence.minRounds &&
            core.convergence.consecutiveStableChecks >= core.convergence.stableChecks;
        if (!converged && core.rounds < SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD) {
            warnings.push(
                `Completed paid rounds (${core.rounds}) is low — RTP/hit-frequency estimates may be noisy regardless of the requested play budget (${core.requestedRounds}).`,
            );
        }

        if (core.rtpUnavailable !== undefined) {
            warnings.push(core.rtpUnavailable.message);
        } else {
            const rtpWarning = describeRtpSanityWarning(core.rtp, {
                rounds: core.rounds,
                ...(core.rtpConfidenceInterval95 === undefined ? {} : {confidenceInterval95: core.rtpConfidenceInterval95}),
            });
            if (rtpWarning !== undefined) warnings.push(rtpWarning);
        }

        if (core.hitFrequency === 0) {
            warnings.push("Hit frequency is 0 — no round produced a win.");
        }

        if (core.maxWin === 0) {
            warnings.push("No paid round produced a payout (largest observed whole-round win is 0).");
        }

        if (core.totalBet === 0) {
            warnings.push("Total charged stake is 0 — RTP uses the defined zero-denominator convention.");
        }

        // A "converged" stop is the adaptive-stop feature working as intended, not a problem — only the
        // pre-existing "session stopped itself early" case (stopReason "sessionStopped", or absent on
        // an older report that predates this field) is actually worth flagging here.
        if ((acceptedSubrounds ?? core.rounds) < core.requestedRounds && core.stopReason !== "converged") {
            warnings.push(
                acceptedSubrounds !== undefined ? `Accepted plays (${acceptedSubrounds}) is less than requested plays (${core.requestedRounds}).` :
                    `Completed paid rounds (${core.rounds}) is less than requested plays (${core.requestedRounds}) — ` +
                    "the game stopped early (canPlayNextGame() returning false).",
            );
        }

        if (breakdown) {
            warnings.push(...this.buildBreakdownWarnings(core, breakdown, supportedFeatures));
        }

        return warnings;
    }

    // No warning/recommendation is ever raised for the *absence* of a breakdown itself — most games
    // simply don't have a free-games feature, and that's not a problem worth flagging on every single
    // report forever (see docs/cli.md). Only a breakdown that IS present but looks off gets flagged,
    // and only when the sample size makes that a safe call (see MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING).
    private buildBreakdownWarnings(
        core: CoreMetrics,
        breakdown: SimulationReportBreakdown,
        supportedFeatures?: readonly string[],
    ): string[] {
        const warnings: string[] = [];
        const featureCategories = Object.keys(breakdown.components).filter((category) => category !== BASE_SIMULATION_CATEGORY);

        if (featureCategories.length === 0) {
            // A base-only breakdown is the normal shape of a game that simply has no feature. Only
            // warn when the analytics envelope proves this game *declares* at least one feature, so
            // a featureless game never gets a misleading "the feature may not be triggering" alert.
            if ((supportedFeatures?.length ?? 0) > 0 && core.rounds >= SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD) {
                warnings.push(
                    `Feature-level breakdown is available, and this game supports ${supportedFeatures!.join(", ")}, but no non-base category ` +
                        `ever appeared in ${core.rounds} rounds — the feature may not be triggering.`,
                );
            }
            return warnings;
        }

        featureCategories.forEach((category) => {
            const component = breakdown.components[category];
            if (component.rounds >= SimulationReportBuilder.MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING && component.totalWin === 0) {
                warnings.push(
                    `"${category}" triggered ${component.rounds} times but never produced a win — check whether its ` +
                        `win is being misattributed to the base category.`,
                );
            }
        });

        return warnings;
    }

    private buildRecommendations(core: CoreMetrics): string[] {
        const recommendations: string[] = [];

        if (!this.hasSeed(core)) {
            recommendations.push("Run with --seed <seed> (e.g. --seed demo) to make this simulation reproducible.");
        }

        if (core.rtpUnavailable !== undefined) {
            recommendations.push("Fix the feature termination path before increasing --rounds; a larger budget only samples more of the same non-terminating feature.");
        } else if (core.rounds < SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD) {
            recommendations.push(
                `Increase --rounds (e.g. ${SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD}+) for more stable RTP/hit-frequency estimates.`,
            );
        }

        if ((core.workers ?? 1) > 1 && core.requestedRounds < 50_000) {
            recommendations.push("Worker startup can dominate short runs; use --workers 1 below roughly 50,000 requested spins and reserve multiple workers for larger runs.");
        }

        recommendations.push('Use "pokie diff" to compare this report against a previous run after changing the game\'s math.');
        recommendations.push("Save this report as JSON via --out to keep a record you can diff or replay against later.");

        return recommendations;
    }

    private buildBreakdown(
        components: Record<string, SimulationBreakdownComponent> | undefined,
        overallTotalBet: number,
    ): SimulationReportBreakdown | undefined {
        if (!components || Object.keys(components).length === 0) {
            return undefined;
        }

        // Sorted ("base" first, then alphabetically) so the JSON key order — and everything reading it
        // in that order (renderers, CLI summaries) — is the same every run, not whatever order rounds
        // happened to be categorized in during simulation.
        const withContribution: Record<string, SimulationReportBreakdownComponent> = {};
        SimulationCategoryOrdering.sort(Object.keys(components)).forEach((category) => {
            const component = components[category];
            withContribution[category] = {
                ...component,
                contribution: overallTotalBet > 0 ? component.totalWin / overallTotalBet : 0,
            };
        });

        return {components: withContribution};
    }

    // Mirrors buildBreakdown()'s own shape exactly: sorted (alphabetically — there's no "base" tier to
    // prioritize the way category breakdowns do) so JSON key order is deterministic run to run, and each
    // pool's own "contribution" is that pool's totalAwarded against the report's OVERALL totalBet, the
    // same convention SimulationReportBreakdownComponent's own "contribution" already establishes.
    // undefined for a session that never exposed JackpotStatisticsProviding, or one with zero configured
    // pools — same "absent means not applicable" convention as an absent breakdown.
    private buildJackpot(snapshot: JackpotStatisticsSnapshot | undefined, overallTotalBet: number): SimulationReportJackpot | undefined {
        if (!snapshot || Object.keys(snapshot.pools).length === 0) {
            return undefined;
        }

        const pools: Record<string, SimulationReportJackpotPool> = {};
        Object.keys(snapshot.pools)
            .sort()
            .forEach((poolId) => {
                const stats = snapshot.pools[poolId];
                Reflect.defineProperty(pools, poolId, {value: {...stats, contribution: overallTotalBet > 0 ? stats.totalAwarded / overallTotalBet : 0}, enumerable: true, configurable: true, writable: true});
            });

        return {
            awardCount: snapshot.awardCount,
            totalAwarded: snapshot.totalAwarded,
            totalContributed: snapshot.totalContributed,
            contribution: overallTotalBet > 0 ? snapshot.totalAwarded / overallTotalBet : 0,
            pools,
        };
    }
}
