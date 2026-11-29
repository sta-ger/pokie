import {POKIE_VERSION} from "../../PokieVersion.js";
import {resolveSharedSlotMathModel} from "../../generated/resolveSharedSlotMathModel.js";
import {integerRelativeWeights} from "../../session/videoslot/combinations/WeightedSymbolsSequence.js";
import {ParallelSimulationRunner} from "../../simulation/parallel/ParallelSimulationRunner.js";
import type {SimulationStatistics} from "../../simulation/SimulationStatistics.js";
import type {OptimizationSimulationRecipe} from "./createOptimizationSimulationGame.js";
import {refreshPackageTuning, verifyPackageSourceHashes} from "./DeclaredTuningAuthority.js";
import {compareIds} from "../../weightedoutcome/internal/compareIds.js";
import {writeNativeStakeTuningManifest} from "./NativeStakeTuningManifest.js";
import fs from "fs";
import path from "path";
import type {GameBlueprint} from "../../generated/GameBlueprint.js";
import {GameBlueprintValidator} from "../../generated/GameBlueprintValidator.js";
import {computeGameBlueprintHash} from "../../generated/computeGameBlueprintHash.js";
import {resolveReelStripGeneration} from "../../generated/resolveReelStripGeneration.js";
import {writeReelStrips} from "../../generated/writeReelStrips.js";
import {createPokieGameDependencyOverlay} from "../../gamepackage/resolvePokieGameEntryModule.js";
import {OptimizationInputError} from "../validateOptimizationRequest.js";
import {loadPokieGame, loadPokieGameRuntime} from "../../gamepackage/loadPokieGame.js";
import {releaseSimulationGame} from "../../simulation/parallel/internal/releaseSimulationGame.js";
import type {PokieGame} from "../../gamepackage/PokieGame.js";
import type {PokieProject} from "../../project/PokieProject.js";
import {readWasmComponentInfo} from "../../project/readWasmComponentInfo.js";
import type {PokieWasmComponentInfo} from "../../project/wasm/PokieWasmComponentInfo.js";
import {resolveCanonicalWasmGameModel} from "../../project/WasmOutputBuilder.js";
import {computeBlueprintHash} from "../../parsheet/computeBlueprintHash.js";
import {ParSheetImporter} from "../../parsheet/ParSheetImporter.js";
import {OutcomeLibraryFolderReader} from "../../weightedoutcome/folder/OutcomeLibraryFolderReader.js";
import {OutcomeLibraryFolderWriter} from "../../weightedoutcome/folder/OutcomeLibraryFolderWriter.js";
import {OutcomeLibraryFolderValidator} from "../../weightedoutcome/folder/OutcomeLibraryFolderValidator.js";
import {WeightedOutcomeLibraryAnalyzer} from "../../weightedoutcome/WeightedOutcomeLibraryAnalyzer.js";
import {
    buildWeightedOutcomeLibrary,
    type WeightedOutcomeInput,
} from "../../weightedoutcome/buildWeightedOutcomeLibrary.js";

import {computeWeightedOutcomeLibraryFeatureBreakdown} from "../../weightedoutcome/computeWeightedOutcomeLibraryFeatureBreakdown.js";
import {generateExactWeightedOutcomeLibrary} from "../../weightedoutcome/generate/generateExactWeightedOutcomeLibrary.js";
import {StakeEngineOutcomeSourceReader} from "../../stakeengine/standalone/StakeEngineOutcomeSourceReader.js";
import {StakeEngineStandaloneAnalyzer} from "../../stakeengine/standalone/StakeEngineStandaloneAnalyzer.js";
import type {StakeEngineOutcomeRecord} from "../../stakeengine/standalone/StakeEngineOutcomeRecord.js";
import {loadPokieWasmFileRuntime} from "../../wasm/node/PokieWasmFileRuntimeAdapter.js";
import {stableSlotMathJson} from "../../wasm/math/SharedSlotMath.js";
import {createTunableBlueprintGame} from "../createTunableBlueprintGame.js";
import {
    compileBoundTuningWasm,
    type CanonicalWasmTuningContract,
    type DeclaredPackageTuningContract,
} from "../DeclaredTuningContract.js";
import type {
    MathTarget,
    OptimizationContributionEvidence,
    OptimizationPolicy,
    OptimizationScalar,
    OptimizationWorkProgress,
} from "../OptimizationPolicy.js";
import {analyzeWeightedOutcomeWins} from "../../weightedoutcome/WeightedOutcomeWinAnalysis.js";
import {copyPackage, digest, inventory, jsonHash, paytablePaths, readJson, tunablePaths, writeJson} from "./optimizationData.js";
import {computeFreeGamesExactRtp} from "../../weightedoutcome/computeFreeGamesExactRtp.js";
import {ForcedSymbolsCombinationsGenerator} from "../../weightedoutcome/generate/internal/ForcedSymbolsCombinationsGenerator.js";
import type {WinEvaluationResult} from "../../session/videoslot/winevaluation/WinEvaluationResult.js";

type NativeOutcome = {
    weight: OptimizationScalar;
    artifact?: WeightedOutcomeInput["record"];
    stake?: Omit<StakeEngineOutcomeRecord, "weight">;
};
type NativeModel = {
    modes: Record<string, {libraryId?: string; cost?: number; outcomes: Record<string, NativeOutcome>}>;
};
export class OptimizationUnsupportedError extends Error {}
export class OptimizationCancelledError extends Error {}
export class OptimizationCleanupError extends Error {}
export class OptimizationExhaustedError extends Error {}
type OptimizationSamplingOptions = {signal?: AbortSignal; workerEntryUrl?: URL; onProgress(completed: number): void; onValidationWork(completed: number): void};
export type OptimizationMeasurement = {
    metrics: number[];
    contributions?: OptimizationContributionEvidence;
};
type ExactScreenEntry = {
    readonly screen: readonly (readonly string[])[];
    readonly weight: number;
};
type ExactScreenCache = {
    readonly key: string;
    readonly entries: readonly ExactScreenEntry[];
};
type ContributionTally = {
    symbolId?: string;
    weightedWin: number;
    hitWeight: number;
    outcomeCount: number;
};
type EventTally = ContributionTally & {
    label: string;
    winType: string;
    winId: string;
    kind: "line" | "scatter" | "other";
    matchCount?: number;
};
export interface ProjectOptimizationAdapting {
    model: unknown;
    writable: string[];
    sample(file: string, model: unknown, targets: MathTarget[], policy: OptimizationPolicy, seed: string, samples: number, options: OptimizationSamplingOptions): Promise<{statistics: SimulationStatistics; returnBound: number; validationWork: number; stopReason: string}>;
    prepare(model: unknown, directory: string, signal?: AbortSignal): Promise<string>;
    read(file: string): Promise<unknown>;
    measure(
        file: string,
        model: unknown,
        targets: MathTarget[],
        policy: OptimizationPolicy,
        signal?: AbortSignal,
        onProgress?: (progress: OptimizationWorkProgress) => void,
    ): Promise<OptimizationMeasurement>;
}
function errors(issues: readonly {severity: string; message: string}[]): void {
    const failed = issues.filter((issue) => issue.severity === "error");
    if (failed.length) throw new Error(failed.map((issue) => issue.message).join("; "));
}
function cancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new OptimizationCancelledError("Optimization cancelled.");
}
function encode(value: string): string {
    return value.replace(/~/g, "~0").replace(/\//g, "~1");
}
function assertBlueprint(model: unknown): asserts model is GameBlueprint {
    errors(new GameBlueprintValidator().validate(model));
}
// Optimization is a source-preserving search over the effective finite model. Authored symbol weights and
// per-reel generation are deterministic model inputs (their seeds are derived from the authored hash), not
// per-round entropy, so resolve them to the exact literal reels every runtime/export already uses. The
// candidate then carries representation changes alongside the tuned paytable values; the ordinary diff and
// explicit review show both, and nothing is written until Apply/Save.
function materializeGeneratedReels(blueprint: GameBlueprint): GameBlueprint {
    if (blueprint.reelStrips !== undefined || blueprint.reelSequences !== undefined) return blueprint;
    const resolution = resolveReelStripGeneration(blueprint);
    if (!resolution.success) {
        const detail = resolution.reels
            .filter((reel) => !reel.success)
            .map((reel) => `reel ${reel.reelIndex}: ${(reel.diagnostics[reel.diagnostics.length - 1]?.violations ?? []).map((violation) => `${violation.constraintId}: ${violation.message}`).join(", ")}`)
            .join("; ");
        throw new OptimizationUnsupportedError(`Generated reels cannot be resolved for optimization: ${detail}`);
    }
    return writeReelStrips(blueprint, resolution.reelStripGeneration);
}

function assertFiniteBlueprint(blueprint: GameBlueprint, policy: OptimizationPolicy): void {
    assertBlueprint(blueprint);
    if (!blueprint.reelStrips && !blueprint.reelSequences) throw new OptimizationUnsupportedError(
        "This workflow requires authored literal reels or whole-sequence variants after the effective model is resolved.",
    );
    const mechanics = Object.entries(blueprint.mechanics ?? {}).filter(([, value]) => value !== undefined);
    if (mechanics.some(([key]) => key !== "freeGames")) throw new OptimizationUnsupportedError(
        "Exact tuning supports simple finite spins, or the authored additive free-games mechanic. Other feature mechanics can be explored with Simulation.",
    );
    if (mechanics.length && !["paid-entry", "logical-round"].includes(policy.scope)) throw new OptimizationUnsupportedError(
        "Authored free-games tuning supports paid-entry or logical-round scope.",
    );
    if (mechanics.length && policy.strategy === "seeded-search-v1") throw new OptimizationUnsupportedError(
        "Sampled search is unavailable for authored free games. Use exact search, which enumerates the paid-entry population and derives the additive free-games RTP.",
    );
    if (policy.mode !== "base" || blueprint.betModes?.length) throw new OptimizationUnsupportedError("This finite authored workflow supports the base mode only.");
    if (policy.scope === "native-outcomes") throw new OptimizationUnsupportedError("Authored models require paid-entry or logical-round scope.");
    if (!(blueprint.availableBets ?? [1, 2, 3, 4, 5, 10, 20, 30, 40, 50, 100]).includes(policy.stake)) throw new OptimizationUnsupportedError("Requested stake is not an authored available bet.");
}
async function readNative(project: PokieProject): Promise<NativeModel> {
    const model: NativeModel = {modes: {}};
    if (project.type === "outcomeLibrary") {
        errors(await new OutcomeLibraryFolderValidator().validate(project.rootPath, {deep: true}));
        const reader = new OutcomeLibraryFolderReader();
        const manifest = await reader.readIndex(project.rootPath);
        for (const mode of manifest.modes) {
            const library = await reader.readLibrary(project.rootPath, mode.modeName);
            model.modes[mode.modeName] = {
                libraryId: library.libraryId,
                outcomes: Object.fromEntries(
                    library.outcomes.map((outcome) => [
                        outcome.id,
                        {weight: outcome.weight, artifact: outcome.record},
                    ]),
                ),
            };
        }
    } else {
        const source = await new StakeEngineOutcomeSourceReader().readFromDirectory(project.rootPath);
        errors(source.issues);
        for (const mode of source.modes) model.modes[mode.modeName] = {
            cost: mode.cost,
            outcomes: Object.fromEntries(
                mode.outcomes.map(({weight, ...outcome}) => [
                    String(outcome.id),
                    {weight: weight.toString(), stake: outcome},
                ]),
            ),
        };
    }
    return model;
}
function measureLibrary(
    outcomes: WeightedOutcomeInput[],
    id: string,
    targets: MathTarget[],
    policy: OptimizationPolicy,
    maxFreeGames?: number,
): OptimizationMeasurement {
    const library = buildWeightedOutcomeLibrary({libraryId: id, outcomes});
    const analysis = new WeightedOutcomeLibraryAnalyzer().analyze(library);
    const events = computeWeightedOutcomeLibraryFeatureBreakdown(library);
    const featureTypes = new Set(library.outcomes.flatMap((outcome) => (outcome.record.featureEvents ?? []).map((event) => event.type)));
    const logicalRound = policy.scope === "logical-round" && featureTypes.size > 0;
    const freeGames = logicalRound ? computeFreeGamesExactRtp(library, analysis.rtp, maxFreeGames) : undefined;
    if (logicalRound) {
        if (freeGames?.status === "infinite") throw new OptimizationUnsupportedError(`Exact total RTP is unbounded: ${freeGames.reason}`);
        if (freeGames?.status === "unsupported") throw new OptimizationUnsupportedError(`Exact total RTP is unavailable: ${freeGames.reason}`);
        if (freeGames?.status !== "available") throw new OptimizationUnsupportedError("Exact total RTP is unavailable for this feature population.");
    }
    const metrics = targets.map((target) => {
        if (logicalRound && target.metric !== "rtp") throw new OptimizationUnsupportedError(
            "Exact whole-round search supports RTP only. Use paid-entry scope for other exact metrics, or use Simulation for whole-round estimates.",
        );
        switch (target.metric) {
            case "rtp":
                return logicalRound && freeGames?.status === "available" ? freeGames.totalRtp : analysis.rtp;
            case "volatility":
                return target.unit === "variance" ? analysis.variance : analysis.standardDeviation;
            case "hitFrequency":
                return analysis.hitFrequency;
            case "featureFrequency":
                return events.featureEvents.find((event) => event.key === target.event)?.weightedFrequency ?? 0;
            case "distribution":
                return analysis.payoutDistribution
                    .filter(
                        (bucket) =>
                            bucket.payoutMultiplier >= target.bucket!.min &&
                            (target.bucket!.max === null || bucket.payoutMultiplier < target.bucket!.max),
                    )
                    .reduce((sum, bucket) => sum + bucket.probability, 0);
            case "maxWin":
                return target.unit === "currency"
                    ? analysis.maxWin
                    : outcomes.reduce((maximum, outcome) => Math.max(maximum, outcome.record.payoutMultiplier), 0);
            default:
                throw new OptimizationUnsupportedError("Unknown metric.");
        }
    });
    const wins = analyzeWeightedOutcomeWins(library, {maxContributionRows: 12, maxEventRows: 12});
    return {
        metrics,
        contributions: {
            scope: "paid-entry",
            paidEntryRtp: analysis.rtp,
            line: wins.line,
            symbol: wins.symbol,
            events: wins.events,
            truncated: wins.truncated,
        },
    };
}
async function measureGame(
    game: PokieGame,
    blueprint: GameBlueprint,
    targets: MathTarget[],
    policy: OptimizationPolicy,
    signal?: AbortSignal,
    onValidationWork?: (count: number) => void,
    onProgress?: (progress: OptimizationWorkProgress) => void,
    captureScreens?: (entries: readonly ExactScreenEntry[]) => void,
): Promise<OptimizationMeasurement> {
    try {
        cancelled(signal);
        if (game.getConfigHash?.() !== computeGameBlueprintHash(blueprint)) throw new OptimizationUnsupportedError("Executable getConfigHash does not bind the declared tuning model.");
        const selectedGame = selectStake(game, policy.stake);
        // A featureless paid spin settles in one session step, so one exact-enumeration session can be
        // reset and reused for every distinct grid. This is the common paytable-tuning case and avoids
        // constructing one session per grid for every candidate; feature-bearing models keep the
        // one-session-per-outcome path, and the generator itself fails closed if a feature appears.
        const featureless = !Object.values(blueprint.mechanics ?? {}).some((value) => value !== undefined);
        const result = await generateExactWeightedOutcomeLibrary({
            libraryId: "optimization",
            game: selectedGame,
            pokieVersion: POKIE_VERSION,
            exact: true,
            stake: policy.stake,
            maxOutcomeSpaceSize: BigInt(policy.maxOutcomes),
            reuseFeaturelessExactSession: featureless,
            signal,
            onProgress: (count, total) => {
                onValidationWork?.(Number(count));
                onProgress?.({stage: "Enumerating reel stops", current: count.toString(), total: total.toString(), unit: "raw draws"});
            },
            onPostEnumeration: () => onProgress?.({stage: "Generating outcomes", current: "0", unit: "outcomes"}),
            onPostEnumerationProgress: count => onProgress?.({stage: "Generating outcomes", current: count.toString(), unit: "outcomes"}),
            now: () => new Date(0),
        });
        if (result.diagnostics.strategy !== "exact") throw new OptimizationUnsupportedError("Sampled analysis cannot prove an exact target.");
        onProgress?.({stage: "Generating outcomes", current: String(result.library.outcomes.length), total: String(result.library.outcomes.length), unit: "outcomes"});
        captureScreens?.(result.library.outcomes.map((outcome) => ({
            screen: outcome.record.generatedScreen ?? outcome.record.screen,
            weight: outcome.weight,
        })));
        return measureLibrary([...result.library.outcomes], "optimization", targets, policy, blueprint.mechanics?.freeGames?.maxFreeGames);
    } finally {
        if (game.release) await releaseOwnedRuntime(() => game.release!());
    }
}
function exactScreenCacheKey(model: GameBlueprint): string {
    return JSON.stringify({
        reels: model.reels,
        rows: model.rows,
        symbols: model.symbols,
        reelStrips: model.reelStrips,
        winModel: model.winModel,
        screenGeometry: model.screenGeometry,
    });
}

/**
 * The exact paytable-tuning fast path. Reel screens and their weights do not depend on the paytable, so
 * the first candidate's full exact library seeds a cache; subsequent paytable candidates are evaluated
 * over the same screens through one reused session. Metrics and contribution rows are computed from that
 * exact population, without rebuilding a RoundRecord and outcome library for every candidate.
 */
async function measureCachedScreens(
    model: GameBlueprint,
    entries: readonly ExactScreenEntry[],
    targets: MathTarget[],
    policy: OptimizationPolicy,
    signal?: AbortSignal,
    onProgress?: (progress: OptimizationWorkProgress) => void,
): Promise<OptimizationMeasurement> {
    cancelled(signal);
    if (entries.length === 0) throw new OptimizationUnsupportedError("Exact screen cache is empty.");
    const game = createTunableBlueprintGame(model);
    try {
        const forced = new ForcedSymbolsCombinationsGenerator<string>([]);
        const session = game.createExactEnumerationSession!(forced);
        session.setBet(policy.stake);
        const initialCredits = session.getCreditsAmount();
        const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
        if (!(totalWeight > 0)) throw new OptimizationUnsupportedError("Exact screen cache has no positive weight.");
        let weightedPayout = 0;
        let weightedSquare = 0;
        let hitWeight = 0;
        let maxMultiplier = 0;
        const payoutWeights = new Map<number, number>();
        const lineTallies = new Map<string, ContributionTally>();
        const symbolTallies = new Map<string, ContributionTally>();
        const eventTallies = new Map<string, EventTally>();
        const total = entries.length;
        onProgress?.({stage: "Evaluating cached screens", current: "0", total: String(total), unit: "screens"});
        for (let index = 0; index < total; index++) {
            if ((index & 1023) === 0) cancelled(signal);
            const entry = entries[index]!;
            forced.setGrid(entry.screen as string[][]);
            session.setCreditsAmount(initialCredits);
            session.play();
            const multiplier = session.getWinAmount() / policy.stake;
            weightedPayout += entry.weight * multiplier;
            weightedSquare += entry.weight * multiplier * multiplier;
            if (multiplier > 0) hitWeight += entry.weight;
            if (multiplier > maxMultiplier) maxMultiplier = multiplier;
            payoutWeights.set(multiplier, (payoutWeights.get(multiplier) ?? 0) + entry.weight);
            accumulateExactContributions(session.getWinEvaluationResult(), entry.weight, lineTallies, symbolTallies, eventTallies);
            if ((index & 2047) === 0 || index + 1 === total) {
                onProgress?.({stage: "Evaluating cached screens", current: String(index + 1), total: String(total), unit: "screens"});
            }
        }
        const rtp = weightedPayout / totalWeight;
        const variance = Math.max(0, weightedSquare / totalWeight - rtp * rtp);
        const standardDeviation = Math.sqrt(variance);
        const hitFrequency = hitWeight / totalWeight;
        const metrics = targets.map((target) => {
            switch (target.metric) {
                case "rtp":
                    return rtp;
                case "volatility":
                    return target.unit === "variance" ? variance : standardDeviation;
                case "hitFrequency":
                    return hitFrequency;
                case "featureFrequency":
                    return 0;
                case "distribution":
                    return [...payoutWeights.entries()].reduce((sum, [multiplier, weight]) => {
                        if (multiplier < target.bucket!.min) return sum;
                        if (target.bucket!.max !== null && multiplier >= target.bucket!.max) return sum;
                        return sum + weight / totalWeight;
                    }, 0);
                case "maxWin":
                    return target.unit === "currency" ? maxMultiplier * policy.stake : maxMultiplier;
                default:
                    throw new OptimizationUnsupportedError("Unknown metric.");
            }
        });
        // Distribution needs the per-screen multipliers, which the main loop above did not retain. A second
        // pass would defeat the fast path's purpose, so retain only the bucket totals while looping.
        return {
            metrics,
            contributions: buildExactContributionEvidence(lineTallies, symbolTallies, eventTallies, totalWeight, policy.stake, rtp),
        };
    } finally {
        await releaseOwnedRuntime(() => game.release!());
    }
}

function accumulateExactContributions(
    evaluation: WinEvaluationResult<string>,
    weight: number,
    lineTallies: Map<string, ContributionTally>,
    symbolTallies: Map<string, ContributionTally>,
    eventTallies: Map<string, EventTally>,
): void {
    const seenLines = new Set<string>();
    const seenSymbols = new Set<string>();
    const seenEvents = new Set<string>();
    for (const component of evaluation.getWinComponents()) {
        const type = component.getType();
        const id = component.getId();
        const symbolId = component.getSymbolId();
        const winAmount = component.getWinAmount();
        const metadata = component.getMetadata();
        const winningPositions = component.getWinningPositions();
        const metadataCount = typeof metadata.count === "number" ? metadata.count : undefined;
        const matchCount = metadataCount ?? (Array.isArray(metadata.symbolsPositions)
            ? metadata.symbolsPositions.length
            : winningPositions.length);
        if (type === "line") {
            const key = `line:${id}:${symbolId ?? ""}`;
            const tally = lineTallies.get(key) ?? {symbolId, weightedWin: 0, hitWeight: 0, outcomeCount: 0};
            tally.weightedWin += weight * winAmount;
            if (!seenLines.has(key)) {
                tally.hitWeight += weight;
                tally.outcomeCount++;
                seenLines.add(key);
            }
            lineTallies.set(key, tally);
        }
        let symbolKey: string | undefined;
        if (symbolId !== undefined) {
            symbolKey = `symbol:${symbolId}`;
        } else if (type !== "line") {
            symbolKey = `symbol:${type}:${id}`;
        }
        if (symbolKey !== undefined) {
            const tally = symbolTallies.get(symbolKey) ?? {symbolId, weightedWin: 0, hitWeight: 0, outcomeCount: 0};
            tally.weightedWin += weight * winAmount;
            if (!seenSymbols.has(symbolKey)) {
                tally.hitWeight += weight;
                tally.outcomeCount++;
                seenSymbols.add(symbolKey);
            }
            symbolTallies.set(symbolKey, tally);
        }
        const event = describeExactEvent(type, id, symbolId, matchCount ?? undefined);
        const eventTally = eventTallies.get(event.key) ?? {
            label: event.label,
            winType: type,
            winId: id,
            kind: event.kind,
            ...(symbolId === undefined ? {} : {symbolId}),
            ...(matchCount === undefined ? {} : {matchCount}),
            weightedWin: 0,
            hitWeight: 0,
            outcomeCount: 0,
        };
        eventTally.weightedWin += weight * winAmount;
        if (!seenEvents.has(event.key)) {
            eventTally.hitWeight += weight;
            eventTally.outcomeCount++;
            seenEvents.add(event.key);
        }
        eventTallies.set(event.key, eventTally);
    }
}

function describeExactEvent(type: string, id: string, symbolId: string | undefined, matchCount: number | undefined): {key: string; label: string; kind: "line" | "scatter" | "other"} {
    if (type === "line") {
        const identity = symbolId ?? id;
        return {key: `line:${identity}:${matchCount ?? ""}`, label: matchCount === undefined ? `${identity} line win` : `${identity} × ${matchCount}`, kind: "line"};
    }
    if (type === "scatter") {
        const identity = symbolId ?? id;
        return {key: `scatter:${identity}:${matchCount ?? ""}`, label: matchCount === undefined ? `Scatter ${identity}` : `Scatter ${identity} × ${matchCount}`, kind: "scatter"};
    }
    return {key: `other:${type}:${id}`, label: humanizeExactIdentifier(type), kind: "other"};
}

function humanizeExactIdentifier(value: string): string {
    const spaced = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
    if (spaced.length === 0) return value;
    return spaced[0]!.toUpperCase() + spaced.slice(1).toLowerCase();
}

function buildExactContributionEvidence(
    lineTallies: Map<string, ContributionTally>,
    symbolTallies: Map<string, ContributionTally>,
    eventTallies: Map<string, EventTally>,
    totalWeight: number,
    stake: number,
    rtp: number,
): OptimizationContributionEvidence {
    const line = contributionTable(lineTallies, totalWeight, stake, "line", 12);
    const symbol = contributionTable(symbolTallies, totalWeight, stake, "symbol", 12);
    const events = eventTable(eventTallies, totalWeight, stake, 12);
    return {scope: "paid-entry", paidEntryRtp: rtp, line, symbol, events, truncated: line.truncated || symbol.truncated || events.truncated};
}

function contributionTable(
    tallies: Map<string, ContributionTally>,
    totalWeight: number,
    stake: number,
    kind: "line" | "symbol",
    maxRows: number,
): {entries: {kind: "line" | "symbol"; key: string; label: string; symbolId?: string; rtpContribution: number; hitFrequency: number; outcomeCount: number}[]; truncated: boolean} {
    const entries = [...tallies.entries()].map(([key, tally]) => {
        let label: string;
        if (kind === "line") {
            const lineId = key.split(":")[1] ?? key;
            const lineNumber = Number.isInteger(Number(lineId)) && lineId.length > 0 ? String(Number(lineId) + 1) : lineId;
            label = tally.symbolId === undefined ? `Line ${lineNumber}` : `Line ${lineNumber} · ${tally.symbolId}`;
        } else {
            label = tally.symbolId ?? key.replace(/^symbol:/, "");
        }
        return {
            kind,
            key,
            label,
            ...(tally.symbolId === undefined ? {} : {symbolId: tally.symbolId}),
            rtpContribution: tally.weightedWin / totalWeight / stake,
            hitFrequency: tally.hitWeight / totalWeight,
            outcomeCount: tally.outcomeCount,
        };
    });
    entries.sort((left, right) => right.rtpContribution - left.rtpContribution || left.key.localeCompare(right.key));
    return {entries: entries.slice(0, maxRows), truncated: entries.length > maxRows};
}

function eventTable(
    tallies: Map<string, EventTally>,
    totalWeight: number,
    stake: number,
    maxRows: number,
): {entries: {kind: "line" | "scatter" | "other"; key: string; label: string; winType: string; winId: string; symbolId?: string; matchCount?: number; probability: number; rtpContribution: number; outcomeCount: number}[]; truncated: boolean} {
    const entries = [...tallies.entries()].map(([key, tally]) => ({
        kind: tally.kind,
        key,
        label: tally.label,
        winType: tally.winType,
        winId: tally.winId,
        ...(tally.symbolId === undefined ? {} : {symbolId: tally.symbolId}),
        ...(tally.matchCount === undefined ? {} : {matchCount: tally.matchCount}),
        probability: tally.hitWeight / totalWeight,
        rtpContribution: tally.weightedWin / totalWeight / stake,
        outcomeCount: tally.outcomeCount,
    }));
    entries.sort((left, right) => right.rtpContribution - left.rtpContribution || left.key.localeCompare(right.key));
    return {entries: entries.slice(0, maxRows), truncated: entries.length > maxRows};
}

function assertContract(contract: DeclaredPackageTuningContract): void {
    if (
        contract?.version !== "pokie.tuning.v1" ||
        contract.runtimeBinding !== "getConfigHash:blueprint-v1" ||
        typeof contract.parameterFile !== "string" ||
        contract.parameterFile.startsWith("/") ||
        contract.parameterFile.includes("\\") ||
        contract.parameterFile.split("/").some((part) => ["..", ".", ""].includes(part)) ||
        !Array.isArray(contract.paths)
    ) throw new OptimizationUnsupportedError("Unsupported declared package tuning contract.");
}
/** Internal: all public operations go through the shared service preflight. */
export async function acquireOptimizationAdapter(
    project: PokieProject,
    policy: OptimizationPolicy,
): Promise<ProjectOptimizationAdapting> {
    if (project.type === "outcomeLibrary" || project.type === "stakeAdapter") {
        if (policy.scope !== "native-outcomes") throw new OptimizationUnsupportedError(
            "Native weights establish only the selected native-outcomes population, not a generating game's logical round.",
        );
        if (project.type === "stakeAdapter" && fs.existsSync(path.join(project.rootPath, "pokie-info.json")) && fs.existsSync(path.join(project.rootPath, "optimization-input-pokie-info.json"))) throw new OptimizationUnsupportedError("A prior Stake input-provenance archive already occupies the required companion path.");
        const model = await readNative(project);
        if (!model.modes[policy.mode]) throw new OptimizationUnsupportedError(`Unknown native mode ${policy.mode}.`);
        if (project.type === "outcomeLibrary" && Object.values(model.modes[policy.mode].outcomes).some(outcome => outcome.artifact!.stake !== policy.stake)) throw new OptimizationUnsupportedError("Native library stake must match every selected record.");
        const escapeMode = encode(policy.mode);
        const writable = Object.keys(model.modes[policy.mode].outcomes).map(
            (id) => `/modes/${escapeMode}/outcomes/${encode(id)}/weight`,
        );
        for (const tunable of policy.tunables) if (
            tunable.values.some((value) =>
                project.type === "stakeAdapter" ? typeof value !== "string" : typeof value !== "number",
            )
        ) throw new OptimizationInputError([{path: tunable.path, message: "Stake weights require uint64 strings; Outcome Library weights require numbers."}]);
        for (const field of policy.tunables) if (field.values.some((value) => typeof value === "string" ? BigInt(value) === BigInt(0) : value <= 0)) throw new OptimizationInputError([{path: field.path, message: "Native weights must be positive; zero-weight domains are unsupported by the native format."}]);
        if (project.type === "outcomeLibrary") {
            const maximumTotal = Object.entries(model.modes[policy.mode].outcomes).reduce((sum, [id, outcome]) => {
                const values = policy.tunables.find((field) => field.path === `/modes/${escapeMode}/outcomes/${encode(id)}/weight`)?.values ?? [outcome.weight];
                return sum + values.reduce<number>((maximum, value) => Math.max(maximum, Number(value)), 0);
            }, 0);
            if (!Number.isFinite(maximumTotal)) throw new OptimizationInputError([{path: "policy/tunables", message: "Native library total weight must remain finite throughout the declared domain."}]);
        }
        return {
            model,
            writable,
            async prepare(value, directory, signal) {
                cancelled(signal);
                const data = value as NativeModel;
                const output = path.join(directory, "candidate");
                if (project.type === "outcomeLibrary") {
                    const written = await new OutcomeLibraryFolderWriter(POKIE_VERSION, undefined, () => new Date(0)).writeToDirectory(
                        Object.entries(data.modes).map(([modeName, mode]) => ({
                            modeName,
                            libraryId: mode.libraryId!,
                            outcomes: Object.entries(mode.outcomes)
                                .map(([id, outcome]) => ({
                                    id,
                                    weight: outcome.weight as number,
                                    record: outcome.artifact!,
                                }))
                                .sort((a, b) => compareIds(a.id, b.id)),
                        })),
                        output,
                        {signal},
                    );
                    errors(written.issues);
                    const sourceManifest = await new OutcomeLibraryFolderReader().readIndex(project.rootPath);
                    const canonicalFiles = new Set([...sourceManifest.files, "index.json"]);
                    for (const file of Object.keys(inventory(project.rootPath))) {
                        if (canonicalFiles.has(file)) continue;
                        const target = path.join(output, file);
                        fs.mkdirSync(path.dirname(target), {recursive: true});
                        fs.copyFileSync(path.join(project.rootPath, file), target, fs.constants.COPYFILE_EXCL);
                    }
                } else {
                    copyPackage(project.rootPath, output);
                    // Export/import metadata describes the old distribution, not these native uint64 weights.
                    const priorManifest = path.join(output, "pokie-info.json");
                    if (fs.existsSync(priorManifest)) {
                        fs.renameSync(priorManifest, path.join(output, "optimization-input-pokie-info.json"));
                    }
                    const index = readJson(path.join(output, "index.json")) as {
                        modes: {name: string; weights: string}[];
                    };
                    for (const mode of index.modes) {
                        if (mode.name !== policy.mode) continue;
                        const csv = path.join(output, mode.weights);
                        const lines = fs
                            .readFileSync(csv, "utf8")
                            .split("\n")
                            .filter(Boolean)
                            .map((line) => {
                                const fields = line.split(",");
                                fields[1] = String(data.modes[mode.name].outcomes[fields[0]].weight);
                                return fields.join(",");
                            });
                        fs.writeFileSync(csv, `${lines.join("\n")}\n`);
                    }
                    writeNativeStakeTuningManifest(output);
                }
                cancelled(signal);
                return output;
            },
            read: (file) => readNative({...project, rootPath: file}),
            sample(file, value, targets, requested, seed, samples, options) {
                const mode = (value as NativeModel).modes[requested.mode];
                const outcomes = Object.values(mode.outcomes);
                if (outcomes.length > requested.maxOutcomes) throw new OptimizationExhaustedError("Native support population exceeds maxOutcomes.");
                const weights = project.type === "stakeAdapter" ? outcomes.map(outcome => BigInt(outcome.weight)) : integerRelativeWeights(outcomes.map(outcome => outcome.weight as number));
                const recipe: OptimizationSimulationRecipe = {
                    kind: "native", modelId: jsonHash(value), stake: requested.stake, cost: mode.cost ?? 1,
                    outcomes: outcomes.map((outcome, i) => ({weight: weights[i].toString(),
                        payoutPerBet: outcome.artifact?.payoutMultiplier ?? outcome.stake!.payoutMultiplier / 100,
                        events: [...new Set(outcome.artifact?.featureEvents?.map(event => event.type) ?? outcome.stake?.events.map(event => event.type) ?? [])],})),
                };
                const returnBound = nativeReturnBound(recipe.outcomes, recipe.cost);
                return samplePopulation(file, targets, requested, seed, samples, returnBound, options, recipe);
            },
            measure(_file, value, targets, requested) {
                const data = value as NativeModel;
                const mode = data.modes[requested.mode];
                const outcomes = Object.entries(mode.outcomes);
                if (outcomes.length > requested.maxOutcomes) throw new OptimizationExhaustedError("Native outcome population exceeds maxOutcomes; no metric proof was established.");
                if (project.type === "outcomeLibrary") {
                    if (outcomes.some(([, outcome]) => outcome.artifact!.stake !== requested.stake)) throw new OptimizationUnsupportedError(
                        "Native library stake must match every selected record.",
                    );
                    return Promise.resolve(
                        measureLibrary(
                            outcomes.map(([id, outcome]) => ({
                                id,
                                weight: outcome.weight as number,
                                record: outcome.artifact!,
                            })),
                            mode.libraryId!,
                            targets,
                            requested,
                        ),
                    );
                }
                const source = {
                    stakeDir: _file,
                    issues: [],
                    modes: [
                        {
                            modeName: requested.mode,
                            cost: mode.cost!,
                            outcomes: outcomes.map(([, outcome]) => ({
                                ...outcome.stake!,
                                weight: BigInt(outcome.weight),
                            })),
                        },
                    ],
                };
                const analysis = new StakeEngineStandaloneAnalyzer({
                    classify: (event) => ({category: event.type}),
                }).analyze(source).modes[0];
                return Promise.resolve({
                    metrics: targets.map((target) => {
                        switch (target.metric) {
                            case "rtp":
                                return analysis.rtp;
                            case "volatility":
                                return target.unit === "variance" ? analysis.variance : analysis.standardDeviation;
                            case "hitFrequency":
                                return analysis.hitFrequency;
                            case "maxWin":
                                return analysis.maxRatio * (target.unit === "currency" ? requested.stake : 1);
                            case "featureFrequency":
                                return Number(
                                    analysis.eventClassificationBreakdown.find(
                                        (event) => event.category === target.event,
                                    )?.occurrenceFrequency ?? 0,
                                );
                            case "distribution":
                                return analysis.payoutDistribution
                                    .filter(
                                        (bucket) =>
                                            (bucket.ratio ?? bucket.payoutMultiplier / mode.cost! / 100) >=
                                                target.bucket!.min &&
                                            (target.bucket!.max === null ||
                                                (bucket.ratio ?? bucket.payoutMultiplier / mode.cost! / 100) <
                                                    target.bucket!.max),
                                    )
                                    .reduce((sum, bucket) => sum + Number(bucket.probability), 0);
                            default:
                                throw new OptimizationUnsupportedError("Unknown metric.");
                        }
                    }),
                });
            },
        };
    }
    let blueprint: GameBlueprint;
    let contract: DeclaredPackageTuningContract | undefined;
    let wasmContract: CanonicalWasmTuningContract | undefined;
    let wasmManifest: PokieWasmComponentInfo | undefined;
    if (project.type === "blueprint") blueprint = materializeGeneratedReels(readJson(project.rootPath) as GameBlueprint);
    else if (project.type === "parWorkbook") {
        const imported = await new ParSheetImporter().importFromFile(project.rootPath);
        errors(imported.issues);
        if (!imported.conversionEvidence?.losslessEligible) throw new OptimizationUnsupportedError(
            "PAR tuning requires a lossless canonical workbook without ignored/defaulted/formula features.",
        );
        blueprint = materializeGeneratedReels(imported.blueprint);
    } else if (project.type === "tsPackage") {
        if (!fs.existsSync(path.join(project.rootPath, "pokie-tuning.json"))) throw new OptimizationUnsupportedError(
            "Opaque TS package: missing pokie-tuning.json source/tuning authority.",
        );
        contract = readJson(path.join(project.rootPath, "pokie-tuning.json")) as DeclaredPackageTuningContract;
        assertContract(contract);
        try {
            verifyPackageSourceHashes(project.rootPath, contract);
        } catch (error) {
            throw new OptimizationUnsupportedError((error as Error).message);
        }
        blueprint = readJson(path.join(project.rootPath, contract.parameterFile)) as GameBlueprint;
        if (computeGameBlueprintHash(blueprint) !== contract.modelHash) throw new OptimizationUnsupportedError("Stale package tuning model hash.");
    } else {
        if (!fs.existsSync(`${project.rootPath}.tuning.json`)) throw new OptimizationUnsupportedError("Opaque WASM: missing bound source/build tuning provenance.");
        wasmContract = readJson(`${project.rootPath}.tuning.json`) as CanonicalWasmTuningContract;
        if (
            wasmContract?.version !== "pokie.wasm-tuning.v1" ||
            wasmContract.builder !== "canonical-pokie-v1" ||
            !Array.isArray(wasmContract.paths)
        ) throw new OptimizationUnsupportedError("Unsupported WASM tuning contract.");
        const read = await readWasmComponentInfo(project);
        if (!read.supported || !read.canonical) throw new OptimizationUnsupportedError("WASM tuning requires a canonical executable artifact.");
        wasmManifest = read.manifest;
        blueprint = wasmContract.blueprint;
        if (
            wasmContract.modelHash !== computeGameBlueprintHash(blueprint) ||
            wasmContract.moduleHash !== wasmManifest.artifact!.sha256 ||
            digest(compileBoundTuningWasm(blueprint, wasmManifest)) !== digest(fs.readFileSync(project.rootPath))
        ) throw new OptimizationUnsupportedError(
            "WASM source/build provenance is stale, tampered or not reproducible.",
        );
        if (!blueprint.reelStrips || blueprint.reelSequences || Object.keys(blueprint.mechanics ?? {}).length) throw new OptimizationUnsupportedError(
            "WASM tuning currently supports literal-reel finite components without features.",
        );
    }
    assertFiniteBlueprint(blueprint, policy);
    if (policy.strategy === "seeded-search-v1" && blueprint.winModel && blueprint.winModel.type !== "lines") throw new OptimizationUnsupportedError("Sampled authored tuning currently supports line payouts only; exact support is unchanged.");
    if (policy.strategy === "seeded-search-v1" && project.type === "tsPackage" && Object.keys(blueprint.mechanics ?? {}).length) throw new OptimizationUnsupportedError("Sampled declared packages currently require simple complete rounds; authored Blueprint/PAR paid-entry features and native event populations are supported separately.");
    const allowedPaths = project.type === "blueprint" ? tunablePaths(blueprint) : paytablePaths(blueprint);
    const writable = contract?.paths ?? wasmContract?.paths ?? allowedPaths;
    if (writable.some((field) => !allowedPaths.includes(field))) throw new OptimizationUnsupportedError("Tuning contract grants an unsupported writable field.");
    if (policy.tunables.some((field) => field.values.some((value) => typeof value !== "number"))) throw new OptimizationUnsupportedError("Tunable values must be numbers.");
    const exactScreenCacheHolder: {value?: ExactScreenCache} = {};
    return {
        model: blueprint,
        writable,
        async prepare(value, directory, signal) {
            cancelled(signal);
            assertBlueprint(value);
            const model = value as GameBlueprint;
            if (project.type === "blueprint") {
                const output = path.join(directory, "candidate.blueprint.json");
                writeJson(output, model);
                return output;
            }
            if (project.type === "parWorkbook") {
                // Edit only the declared paytable cells; preserve all other workbook parts/declarations.
                const ExcelJS = (await import("@xlvane/exceljs")).default;
                const workbook = new ExcelJS.Workbook();
                await workbook.xlsx.readFile(project.rootPath);
                const sheet = workbook.getWorksheet("Paytable")!;
                const header = sheet.getRow(1);
                const columns = new Map<string, number>();
                header.eachCell((cell, index) => columns.set(String(cell.value), index));
                sheet.eachRow((row, number) => {
                    if (number === 1) return;
                    const symbol = String(row.getCell(columns.get("Symbol")!).value);
                    const count = String(row.getCell(columns.get("Matches")!).value);
                    row.getCell(columns.get("Multiplier")!).value = model.paytable[symbol][count];
                });
                workbook.getWorksheet("Meta")?.eachRow((row) => {
                    if (row.getCell(1).value === "Blueprint Hash") row.getCell(2).value = computeBlueprintHash(model);
                });
                const output = path.join(directory, "candidate.xlsx");
                fs.writeFileSync(output, await workbook.xlsx.writeBuffer());
                return output;
            }
            if (project.type === "tsPackage") {
                const output = path.join(directory, "candidate");
                copyPackage(project.rootPath, output);
                await createPokieGameDependencyOverlay(output, project.rootPath);
                writeJson(path.join(output, contract!.parameterFile), model);
                refreshPackageTuning(output, contract!, model);
                return output;
            }
            const output = path.join(directory, "candidate.wasm");
            let manifest = structuredClone(wasmManifest!);
            manifest = {
                ...manifest,
                artifact: {
                    ...manifest.artifact!,
                    configurationHash: digest(stableSlotMathJson(resolveCanonicalWasmGameModel(model))),
                },
            };
            const bytes = compileBoundTuningWasm(model, manifest);
            manifest = {...manifest, artifact: {...manifest.artifact!, sha256: digest(bytes), bytes: bytes.length}};
            fs.writeFileSync(output, bytes);
            writeJson(`${output}.pokie-wasm.json`, manifest);
            writeJson(`${output}.tuning.json`, {
                ...wasmContract,
                blueprint: model,
                modelHash: computeGameBlueprintHash(model),
                moduleHash: manifest.artifact!.sha256,
            });
            cancelled(signal);
            return output;
        },
        async read(file) {
            if (project.type === "parWorkbook") {
                const result = await new ParSheetImporter().importFromFile(file);
                errors(result.issues);
                return result.blueprint;
            }
            if (project.type === "tsPackage") {
                const savedContract = readJson(path.join(file, "pokie-tuning.json")) as DeclaredPackageTuningContract;
                if (jsonHash({...savedContract, modelHash: contract!.modelHash}) !== jsonHash(contract)) throw new Error("Serialized package tuning authority changed.");
                verifyPackageSourceHashes(file, contract!);
                const model = readJson(path.join(file, contract!.parameterFile)) as GameBlueprint;
                if (savedContract.modelHash !== computeGameBlueprintHash(model)) throw new Error("Serialized package model hash changed.");
                return model;
            }
            if (project.type === "wasm") return (readJson(`${file}.tuning.json`) as CanonicalWasmTuningContract).blueprint;
            return readJson(file);
        },
        async sample(file, value, targets, requested, seed, samples, options) {
            const model = value as GameBlueprint;
            // For this supported line-pay contract, at most one paytable award per line
            // plus one per scatter identity is possible. No sampled maximum grants authority.
            const resolved = resolveSharedSlotMathModel(model);
            const maximum = Object.values(resolved.paytable).reduce((bound, table) => Object.values(table).reduce((largest, payout) => Math.max(largest, payout), bound), 0);
            let returnBound = maximum * (resolved.paylines.length + (resolved.scatters?.length ?? 0));
            let validationWork = 0;
            const validationProgress = (completed: number): void => {
                validationWork = completed;
                options.onValidationWork(completed);
            };
            if (project.type === "wasm") {
                await verifyWasmExecutable(file, model, requested, options.signal, validationProgress);
            }
            if (project.type === "tsPackage") {
                const runtime = await loadPokieGameRuntime(file);
                try {
                    [returnBound] = (await measureGame(runtime.game, model, [{metric: "maxWin", unit: "betMultiple", value: 0}], requested, options.signal, validationProgress)).metrics;
                } finally {
                    await releaseOwnedRuntime(() => runtime.release());
                }
            }
            const recipe: OptimizationSimulationRecipe | undefined = project.type === "tsPackage" ? undefined : {
                kind: "authored-entry", blueprint: model, stake: requested.stake, modelId: computeGameBlueprintHash(model),
            };
            const result = await samplePopulation(file, targets, requested, seed, samples, returnBound, options, recipe,
                project.type === "tsPackage" ? async () => {
                    const game = await loadPokieGame(file);
                    if (game.getConfigHash?.() !== computeGameBlueprintHash(model)) {
                        await releaseOwnedRuntime(() => releaseSimulationGame(game));
                        throw new OptimizationUnsupportedError("Executable does not bind declared model.");
                    }
                    return game;
                } : undefined, computeGameBlueprintHash(model));
            return {...result, validationWork};
        },
        async measure(file, value, targets, requested, signal, onProgress) {
            const model = value as GameBlueprint;
            if (project.type === "tsPackage") {
                const runtime = await loadPokieGameRuntime(file);
                try {
                    return await measureGame(runtime.game, model, targets, requested, signal, undefined, onProgress);
                } finally {
                    await releaseOwnedRuntime(() => runtime.release());
                }
            }
            if (project.type === "wasm") await verifyWasmExecutable(file, model, requested, signal, undefined, onProgress);
            const fastExact = (project.type === "blueprint" || project.type === "parWorkbook") &&
                model.reelStrips !== undefined &&
                model.reelSequences === undefined &&
                !Object.values(model.mechanics ?? {}).some((mechanic) => mechanic !== undefined);
            if (fastExact) {
                const key = exactScreenCacheKey(model);
                if (exactScreenCacheHolder.value?.key === key) {
                    return measureCachedScreens(model, exactScreenCacheHolder.value.entries, targets, requested, signal, onProgress);
                }
                const capture: ExactScreenEntry[] = [];
                const measurement = await measureGame(
                    createTunableBlueprintGame(model),
                    model,
                    targets,
                    requested,
                    signal,
                    undefined,
                    onProgress,
                    (entries) => capture.push(...entries),
                );
                // Candidate measurement is sequential inside ProjectOptimizationService; this holder is the
                // per-run cache shared by that sequence, not a cross-run or cross-project cache.
                // eslint-disable-next-line require-atomic-updates
                exactScreenCacheHolder.value = {key, entries: capture};
                return measurement;
            }
            return measureGame(createTunableBlueprintGame(model), model, targets, requested, signal, undefined, onProgress);
        },
    };
}
/** Compare the rebuilt executable over every literal reel-stop tuple, through the real portable runtime. */
async function verifyWasmExecutable(
    file: string,
    model: GameBlueprint,
    policy: OptimizationPolicy,
    signal?: AbortSignal,
    onValidationWork?: (count: number) => void,
    onProgress?: (progress: OptimizationWorkProgress) => void,
): Promise<void> {
    const sourceGame = createTunableBlueprintGame(model);
    let library;
    try {
        library = await generateExactWeightedOutcomeLibrary({
            game: selectStake(sourceGame, policy.stake),
            libraryId: "wasm-proof",
            pokieVersion: POKIE_VERSION,
            stake: policy.stake,
            exact: true,
            maxOutcomeSpaceSize: BigInt(policy.maxOutcomes),
            signal,
            onProgress: (count, total) => {
                onValidationWork?.(Number(count));
                onProgress?.({stage: "Enumerating reel stops", current: count.toString(), total: total.toString(), unit: "raw draws"});
            },
            onPostEnumeration: () => onProgress?.({stage: "Generating outcomes", current: "0", unit: "outcomes"}),
            onPostEnumerationProgress: count => onProgress?.({stage: "Generating outcomes", current: count.toString(), unit: "outcomes"}),
            now: () => new Date(0),
        });
    } finally {
        if (sourceGame.release) await releaseOwnedRuntime(() => sourceGame.release!());
    }
    const expected = new Map(
        library.library.outcomes.map((outcome) => [JSON.stringify(outcome.artifact.screen), outcome.artifact.totalWin]),
    );
    const strips = model.reelStrips!;
    const count = strips.reduce((total, strip) => total * strip.length, 1);
    if (count > policy.maxOutcomes) throw new OptimizationUnsupportedError("WASM exact population exceeds maxOutcomes.");
    let draws: number[] = [];
    const runtime = await loadPokieWasmFileRuntime(file, {
        nextRandom: () => {
            if (!draws.length) throw new Error("Unexpected WASM random draw.");
            return draws.shift()!;
        },
    });
    try {
        onProgress?.({stage: "Verifying executable", current: "0", total: String(count), unit: "checks"});
        for (let ordinal = 0; ordinal < count; ordinal++) {
            cancelled(signal);
            let remaining = ordinal;
            draws = strips.map((strip) => {
                const stop = remaining % strip.length;
                remaining = Math.floor(remaining / strip.length);
                return (stop + 0.5) / strip.length;
            });
            const session = runtime.createSession(policy.seed);
            try {
                const round = await session.play({bet: policy.stake}, {signal});
                if (round.payout !== expected.get(JSON.stringify(round.screen))) throw new Error("Rebuilt WASM executable differs from its exact source population.");
                onValidationWork?.(count + ordinal + 1);
                onProgress?.({stage: "Verifying executable", current: String(ordinal + 1), total: String(count), unit: "checks"});
            } finally {
                session.dispose();
            }
        }
    } finally {
        runtime.dispose();
    }
}

function selectStake(game: PokieGame, stake: number): PokieGame {
    return {
        ...game,
        getInfo: () => game.getInfo(),
        getConfigHash: () => game.getConfigHash!(),
        createSession: (context) => {
            const session = game.createSession(context);
            session.setBet(stake);
            return session;
        },
        createExactEnumerationSession: (forced) => {
            const session = game.createExactEnumerationSession!(forced);
            session.setBet(stake);
            return session;
        },
    };
}

async function releaseOwnedRuntime(release: () => Promise<void>): Promise<void> {
    try {
        await release();
    } catch (error) {
        throw new OptimizationCleanupError(`Runtime cleanup failed: ${(error as Error).message}`);
    }
}

async function samplePopulation(
    file: string, targets: MathTarget[], policy: OptimizationPolicy, seed: string, samples: number, returnBound: number,
    options: OptimizationSamplingOptions, recipe?: OptimizationSimulationRecipe,
    loadGame?: (file: string) => Promise<PokieGame>,
    expectedModelId?: string,
): Promise<{statistics: SimulationStatistics; returnBound: number; validationWork: number; stopReason: string}> {
    if (!Number.isFinite(returnBound) || returnBound < 0) throw new OptimizationUnsupportedError("No finite payout bound for sampled assessment.");
    const result = await new ParallelSimulationRunner(file, samples, {
        seed, workers: policy.sampling!.workers, chunkSize: policy.sampling!.chunkSize,
        stake: policy.stake, signal: options.signal, onProgress: options.onProgress, workerEntryUrl: options.workerEntryUrl, requireCleanup: true,
        optimizationRecipe: recipe, loadGame,
        observations: {events: [...new Set(targets.filter(target => target.metric === "featureFrequency").map(target => target.event!))],
            buckets: targets.filter(target => target.metric === "distribution").map(target => target.bucket!)},
    }).run();
    if (expectedModelId && result.configHash !== expectedModelId) throw new Error("Worker executable does not bind the declared tuning model.");
    if (result.statistics.maxWin / result.statistics.averageBet > returnBound + 1e-10) throw new Error("Runtime exceeds the declared payout bound.");
    return {statistics: result.statistics, returnBound, validationWork: 0, stopReason: result.stopReason};
}

/** Native support may contain maxOutcomes entries; reduction uses constant auxiliary memory. */
export function nativeReturnBound(outcomes: readonly {payoutPerBet: number}[], cost: number): number {
    return outcomes.reduce((maximum, outcome) => Math.max(maximum, outcome.payoutPerBet / cost), 0);
}
