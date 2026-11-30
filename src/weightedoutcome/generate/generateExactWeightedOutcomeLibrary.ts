import {buildSequenceWindows} from "../../session/videoslot/combinations/buildSequenceWindows.js";
import {isWeightedSymbolsSequence, drawBelow} from "../../session/videoslot/combinations/WeightedSymbolsSequence.js";
import {executeSessionCommand} from "../../runtime/SessionRuntime.js";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import v8 from "v8";
import {buildRoundRecordFromSession} from "../../roundrecord/buildRoundRecordFromSession.js";
import type {RoundRecord} from "../../roundrecord/RoundRecord.js";
import type {RoundRecordOrigin} from "../../roundrecord/RoundRecordOrigin.js";
import type {PokieGame} from "../../gamepackage/PokieGame.js";
import {determineStakeAmount} from "../../server/session/determineStakeAmount.js";
import {SeededWeightedOutcomeRandomSource} from "../../pregenerated/SeededWeightedOutcomeRandomSource.js";
import type {ValidationRule} from "../../validation/ValidationRule.js";
import {buildWeightedOutcomeLibrary, type WeightedOutcomeInput} from "../buildWeightedOutcomeLibrary.js";
import {compareIds} from "../internal/compareIds.js";
import type {WeightedOutcomeLibrary} from "../WeightedOutcomeLibrary.js";
import {accumulateUniqueGridWeights, type UniqueGridWeightEntry} from "./internal/accumulateUniqueGridWeights.js";
import {computeExactEnumerationSourceId} from "./internal/computeExactEnumerationSourceId.js";
import {ForcedSymbolsCombinationsGenerator} from "./internal/ForcedSymbolsCombinationsGenerator.js";
import {supportsBetModeSelecting} from "../../session/videoslot/betmode/supportsBetModeSelecting.js";
import {sampleStopTuples} from "./internal/sampleStopTuples.js";
import {sweepStopTuples} from "./internal/sweepStopTuples.js";
import {toBigIntSafeDecimal} from "./internal/toBigIntSafeDecimal.js";
import type {OutcomeLibraryGeneratorDiagnostics, OutcomeLibraryGenerationStrategy} from "./OutcomeLibraryGeneratorDiagnostics.js";
import {WeightedOutcomeLibraryGenerationCancelledError, type ExactEnumerationCheckpoint} from "./WeightedOutcomeLibraryGenerationCancelledError.js";
import {WeightedOutcomeLibraryGenerationError} from "./WeightedOutcomeLibraryGenerationError.js";
import {
    adaptLegacyOutcomeLibraryGenerationRequest,
    type OutcomeLibraryGenerationRequest,
    type ExactEnumerationRecoveryAuthority,
    prepareOutcomeLibraryGeneration,
} from "./OutcomeLibraryGenerationRequest.js";

// Above this raw reel-stop combination count, generation refuses to sweep exhaustively unless the caller
// either raises maxOutcomeSpaceSize explicitly or opts into "bounded" -- chosen as a size any single Node
// process can sweep (with dedup) in well under a minute for a typical grid, not a hard platform limit.
export {DEFAULT_MAX_EXACT_OUTCOME_SPACE_SIZE} from "./OutcomeLibraryGenerationRequest.js";

// A wide/many-reel grid can have so little raw-combination duplication that the distinct-grid count
// accumulateUniqueGridWeights retains approaches maxOutcomeSpaceSize itself -- i.e. staying under
// maxOutcomeSpaceSize does NOT, on its own, bound memory the way the comment above assumes for "a typical
// grid". Rather than trying to predict that in advance (accurately requires the reel/symbol distribution
// this function doesn't have until it has already swept), this is a runtime safety net: an 85%-of-heap-limit
// ceiling any generate run defaults to, so a run that is genuinely going to exhaust memory fails closed with
// a clean, actionable WeightedOutcomeLibraryGenerationError (see accumulateUniqueGridWeights) instead of an
// uncatchable V8 "JavaScript heap out of memory" process abort.
const HEAP_SAFETY_FRACTION = 0.85;
// Exact enumeration can legitimately reach hundreds of thousands of distinct
// grids. Keep that identity set on disk, partitioned by the same digest prefix
// used by the canonical outcome id, so only one small sorted partition is live
// while records are constructed and published.
const EXTERNAL_GRID_BUCKETS = 256;
const EXTERNAL_YIELD_EVERY = BigInt(5000);
// Keep staging writes bounded without paying a synchronous filesystem call for
// every raw reel-stop tuple. At most one buffer per digest partition is live,
// so even a sweep that touches all partitions retains only a few megabytes.
const EXTERNAL_WRITE_BUFFER_BYTES = 16 * 1024;
// Session/record construction is much more expensive than raw stop accumulation.
// Async-generator yields alone only drain microtasks, starving HTTP observation
// and cancellation for an entire candidate. Bound that phase by elapsed host time.
const ARTIFACT_OBSERVATION_INTERVAL_MS = 25;

function defaultHeapUsedLimitBytes(): number {
    return v8.getHeapStatistics().heap_size_limit * HEAP_SAFETY_FRACTION;
}

export type CappedCoverageGenerationOptions = {
    // How many independent reel-stop draws to sample (with replacement) through the real calculation path.
    readonly sampleSize: bigint;
    // Deterministic -- the same seed always draws the same sample, so a "capped-coverage" library can be
    // reproduced exactly later (see OutcomeLibraryGeneratorDiagnostics.seed).
    readonly seed: string;
};

// The first-class sampled counterpart to exact generation.  Unlike `bounded`, this deliberately
// requests sampling even when the exact space would also fit below its safety cap: callers choose
// the cost and deterministic draw count up front, rather than asking generation to decide for them.
// `bounded` remains as the backwards-compatible "only sample above the exact cap" option.
export type SampledWeightedOutcomeLibraryOptions = {
    readonly sampleSize: bigint;
    readonly seed: string;
};

// PokieGame.createExactEnumerationSession is deliberately not generic (same convention as PokieGame.createSession
// itself) -- a game package's own symbol alphabet is always string-keyed at this boundary, the same way every
// other PokieGame-level API in this codebase is.
export type GenerateExactWeightedOutcomeLibraryOptions = {
    readonly libraryId: string;
    // The loaded, executable built package (see loadPokieGame) generation drives -- must implement
    // PokieGame.createExactEnumerationSession or generation fails closed with
    // WeightedOutcomeLibraryGenerationError("weighted-outcome-library-generation-unsupported").
    readonly game: PokieGame;
    readonly pokieVersion: string;
    readonly configHash?: string;
    readonly compatibilityPolicyVersion?: string;
    readonly betMode?: string;
    // Opt in only for callers that require the executable session itself to enact the requested mode.
    // The long-standing CLI/Studio generator also supports recording a caller-selected declarative mode on
    // packages whose exact session predates the runtime bet-mode decorator, so it intentionally leaves this
    // false. BuildOutputBuilderRegistry sets it true for canonical Project -> Outcome/Stake conversion.
    readonly selectBetMode?: boolean;
    readonly stake?: number;
    /**
     * Canonical publication identity for callers which also publish this
     * result.  The generator remains side-effect free, but keeping this on
     * the legacy compatibility shape prevents a domain request from losing
     * its resolved destination while it crosses the old implementation.
     */
    readonly outputDestination?: string;
    readonly maxOutcomeSpaceSize?: bigint;
    // Records an explicit caller choice of the default exact strategy. It is mutually exclusive with
    // sampled choices at public command boundaries; exact generation otherwise remains the default.
    readonly exact?: boolean;
    // Explicit opt-in: only consulted once the space actually exceeds maxOutcomeSpaceSize. Its mere presence
    // never downgrades an otherwise-exact run -- a space within maxOutcomeSpaceSize is always swept exactly.
    readonly capped?: CappedCoverageGenerationOptions;
    // Explicit sampled generation: performs exactly sampleSize deterministic raw draws through the
    // canonical runtime path, without sweeping the complete reel-stop space first.  This is separate
    // from `bounded`, whose historical contract only takes effect once the exact cap is exceeded.
    readonly sampled?: SampledWeightedOutcomeLibraryOptions;
    // Resumes a previously-cancelled "exact" run from its own ExactEnumerationCheckpoint (see
    // WeightedOutcomeLibraryGenerationCancelledError.checkpoint) -- both the raw sweep position AND the
    // grid/weight accumulation already gathered up to that position are carried forward, so a chain of
    // cancel/resume calls over a single logical sweep merges into the exact same complete library an
    // uninterrupted sweep would have produced; nothing labelled "exact" is ever returned from a partial
    // portion of the space alone. Only valid when this run itself resolves to the "exact" strategy -- passing
    // it alongside a space that now requires "capped-coverage" fails closed instead of silently discarding
    // it, and so does a checkpoint whose own progressTotal doesn't match this run's outcome space size, or
    // whose sourceEnumerationId (see computeExactEnumerationSourceId) doesn't match this run's own game/
    // config/reel-layout -- two games or configs can coincidentally share the same raw outcome-space size, so
    // progressTotal alone is never enough to trust a checkpoint's accumulated grids.
    readonly resumeFrom?: ExactEnumerationCheckpoint;
    /** Persist bounded, partitioned exact-sweep state when cancellation is resumable. */
    readonly durableCheckpointOnCancellation?: boolean;
    /** Adapter-issued authority; checkpoints retain only its opaque id. */
    readonly recoveryAuthority?: ExactEnumerationRecoveryAuthority;
    readonly signal?: AbortSignal;
    readonly onProgress?: (processedRawIndex: bigint, progressTotal: bigint) => void;
    readonly onPostEnumeration?: () => void;
    readonly onPostEnumerationProgress?: (emittedOutcomes: bigint) => void;
    readonly recordValidator?: ValidationRule<RoundRecord>;
    /**
     * Reuses one exact-enumeration session for every distinct grid. Only valid when every paid spin
     * settles in one step (no free games/cascades/other mechanics); callers must guarantee that.
     */
    readonly reuseFeaturelessExactSession?: boolean;
    readonly now?: () => Date;
    // Runtime memory safety net for the accumulation phase (see accumulateUniqueGridWeights and
    // HEAP_SAFETY_FRACTION above) -- both default to real values (an 85%-of-heap-limit ceiling, real
    // process.memoryUsage().heapUsed), so every caller gets this protection with no extra wiring. Pass
    // heapUsedLimitBytes: Infinity to disable it explicitly (e.g. a caller that already runs generation in
    // its own dedicated, resource-limited worker/process and wants that to be the only guard).
    readonly heapUsedLimitBytes?: number;
    readonly getHeapUsedBytes?: () => number;
};

export type GenerateExactWeightedOutcomeLibraryResult = {
    readonly library: WeightedOutcomeLibrary;
    readonly diagnostics: OutcomeLibraryGeneratorDiagnostics;
};

// The bundle writer needs the generator diagnostics only after it has consumed
// the outcome stream.  Keep that small terminal value separate from the
// outcomes themselves so a managed publication never has to retain a complete
// WeightedOutcomeLibrary merely to put provenance in its index.
export type StreamingExactWeightedOutcomes = {
    readonly outcomes: AsyncGenerator<WeightedOutcomeInput>;
    readonly getDiagnostics: () => OutcomeLibraryGeneratorDiagnostics | undefined;
};

/**
 * Executes the public domain request without making callers choose legacy
 * `exact`/`bounded`/`sampled` option names. CLI, Studio, and managed builders
 * may keep accepting their historical syntax, but must translate it to this
 * request before crossing the domain boundary.
 */
export function generateWeightedOutcomeLibrary(
    request: OutcomeLibraryGenerationRequest,
): Promise<GenerateExactWeightedOutcomeLibraryResult> {
    return generateExactWeightedOutcomeLibrary(legacyOptionsForRequest(request));
}

/** The streaming counterpart to generateWeightedOutcomeLibrary for bundle publishers. */
export function generateStreamingWeightedOutcomeLibrary(
    request: OutcomeLibraryGenerationRequest,
): StreamingExactWeightedOutcomes {
    return createStreamingExactWeightedOutcomes(legacyOptionsForRequest(request));
}

function legacyOptionsForRequest(
    request: OutcomeLibraryGenerationRequest,
): GenerateExactWeightedOutcomeLibraryOptions {
    const prepared = prepareOutcomeLibraryGeneration(request);
    return {
        libraryId: prepared.libraryId,
        game: prepared.game,
        pokieVersion: prepared.pokieVersion,
        ...(prepared.configHash === undefined ? {} : {configHash: prepared.configHash}),
        ...(prepared.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: prepared.compatibilityPolicyVersion}),
        ...(prepared.mode === undefined ? {} : {betMode: prepared.mode}),
        ...(prepared.selectBetMode === undefined ? {} : {selectBetMode: prepared.selectBetMode}),
        ...(prepared.stake === undefined ? {} : {stake: prepared.stake}),
        ...(prepared.outputDestination === undefined ? {} : {outputDestination: prepared.outputDestination}),
        maxOutcomeSpaceSize: prepared.maxExactOutcomeSpaceSize,
        ...(prepared.durableCheckpointOnCancellation === undefined ? {} : {durableCheckpointOnCancellation: prepared.durableCheckpointOnCancellation}),
        ...(prepared.recoveryAuthority === undefined ? {} : {recoveryAuthority: prepared.recoveryAuthority}),
        ...(prepared.generation === "exact" ? {exact: true} : {}),
        ...(prepared.generation === "sampled" ? {sampled: prepared.sample!} : {}),
        ...(prepared.generation === "capped" ? {capped: prepared.sample!} : {}),
        ...(prepared.resumeFrom === undefined ? {} : {resumeFrom: prepared.resumeFrom}),
        ...(prepared.signal === undefined ? {} : {signal: prepared.signal}),
        ...(prepared.onProgress === undefined ? {} : {onProgress: prepared.onProgress}),
        ...(request.onPostEnumeration === undefined ? {} : {onPostEnumeration: request.onPostEnumeration}),
        ...(request.onPostEnumerationProgress === undefined ? { } : {onPostEnumerationProgress: request.onPostEnumerationProgress}),
        ...(prepared.recordValidator === undefined ? {} : {recordValidator: prepared.recordValidator}),
        ...(prepared.reuseFeaturelessExactSession === undefined ? {} : {reuseFeaturelessExactSession: prepared.reuseFeaturelessExactSession}),
        ...(prepared.now === undefined ? {} : {now: prepared.now}),
        ...(prepared.heapUsedLimitBytes === undefined ? {} : {heapUsedLimitBytes: prepared.heapUsedLimitBytes}),
        ...(prepared.getHeapUsedBytes === undefined ? {} : {getHeapUsedBytes: prepared.getHeapUsedBytes}),
    };
}

type PreparedGeneration = {
    readonly strategy: OutcomeLibraryGenerationStrategy;
    /** The request-resolved cap, retained in the output diagnostics. */
    readonly maxExactOutcomeSpaceSize: bigint;
    readonly totalOutcomeSpaceSize: bigint;
    readonly progressTotal: bigint;
    readonly reelWindows: string[][][];
    readonly tuples: Generator<{tuple: number[]; rawIndex: bigint; weight?: bigint}>;
    readonly weightDenominator?: bigint;
    readonly sourceEnumerationId: string;
    /** Resolved by the shared request preparation, never a raw caller assertion. */
    readonly configHash?: string;
    readonly initialGrids?: ReadonlyMap<string, UniqueGridWeightEntry<string>>;
    readonly initialProcessedRawCount?: bigint;
    readonly recoveryAuthority?: ExactEnumerationRecoveryAuthority;
};

function prepare(options: GenerateExactWeightedOutcomeLibraryOptions): PreparedGeneration {
    const {game} = options;
    const info = game.getInfo();
    const request = prepareOutcomeLibraryGeneration(adaptLegacyOutcomeLibraryGenerationRequest(options));
    // prepareOutcomeLibraryGeneration has already failed closed for this case; retain the local narrowing
    // because the executable session is consumed below as part of this function's runtime boundary.
    if (typeof game.createExactEnumerationSession !== "function") {
        throw new WeightedOutcomeLibraryGenerationError("weighted-outcome-library-generation-unsupported", `"${info.id}" does not implement createExactEnumerationSession(); its outcome space cannot be exactly enumerated.`);
    }
    const {estimate, strategy, requiresSampledOptIn} = request.preflight;
    const sampled = request.sample;
    if (requiresSampledOptIn) {
        throw new WeightedOutcomeLibraryGenerationError(
            "weighted-outcome-library-generation-space-exceeded",
            `"${info.id}"'s exact outcome space (${estimate.totalOutcomeSpaceSize} reel-stop combinations) exceeds ` +
                `maxOutcomeSpaceSize (${request.maxExactOutcomeSpaceSize}). Pass a larger maxOutcomeSpaceSize, or opt into an explicitly-labelled ` +
                'capped-coverage strategy with `pokie generate <packageRoot> --sample <n> --seed <string>` or `pokie build <project> --target outcomeLibrary --sample <n> --seed <string>` (or the `sampled` option).',
        );
    }

    if (options.resumeFrom !== undefined && strategy !== "exact") {
        throw new WeightedOutcomeLibraryGenerationError(
            "weighted-outcome-library-generation-checkpoint-unsupported",
            `"${info.id}"'s outcome space now resolves to the "${strategy}" strategy, which has no resumable raw sweep ` +
                "position to continue from; resumeFrom is only valid for a run that itself resolves to \"exact\".",
        );
    }
    if (options.resumeFrom?.restartRequired) {
        throw new WeightedOutcomeLibraryGenerationError(
            "weighted-outcome-library-generation-checkpoint-unsupported",
            "This exact generation was cancelled while using bounded disk staging, so its temporary grid accumulator was safely discarded. Retry the command from the beginning; this checkpoint cannot be resumed without changing exact weights.",
        );
    }
    if (options.resumeFrom?.recoveryAuthorityId !== undefined && options.recoveryAuthority?.id !== options.resumeFrom.recoveryAuthorityId) {
        throw new WeightedOutcomeLibraryGenerationError(
            "weighted-outcome-library-generation-checkpoint-mismatch",
            "This resumable exact checkpoint has no matching adapter-issued recovery authority. Start a new generation.",
        );
    }
    if (options.resumeFrom !== undefined && options.resumeFrom.progressTotal !== estimate.totalOutcomeSpaceSize) {
        throw new WeightedOutcomeLibraryGenerationError(
            "weighted-outcome-library-generation-checkpoint-mismatch",
            `resumeFrom's own progressTotal (${options.resumeFrom.progressTotal}) does not match "${info.id}"'s current ` +
                `exact outcome space size (${estimate.totalOutcomeSpaceSize}); it must come from a WeightedOutcomeLibraryGenerationCancelledError ` +
                "raised by this same game/config's own exact sweep.",
        );
    }

    // A throwaway probe (its own forced grid is never played) reads the reel strips once, off the exact same
    // executable session type generation later plays for real -- so reelWindows below is guaranteed to match
    // what createExactEnumerationSession actually enumerates over, never a second, independently-derived view.
    const probe = game.createExactEnumerationSession(new ForcedSymbolsCombinationsGenerator<string>([]));
    const sequences = probe.getSymbolsSequences();
    const geometry = probe.getScreenGeometry?.();
    const reelsSymbolsNumber = geometry?.generated.rows ?? probe.getReelsSymbolsNumber();
    const events = sequences.map(sequence => buildSequenceWindows(sequence, reelsSymbolsNumber));
    const reelWindows = events.map(event => event.windows);
    const reelSizes = reelWindows.map(windows => windows.length);
    const weighted = sequences.some(sequence => isWeightedSymbolsSequence(sequence));
    const weightDenominator = weighted ? events.reduce((total, event) => total * event.weights.reduce((sum, weight) => sum + weight, BigInt(0)), BigInt(1)) : undefined;
    const sourceEnumerationId = computeExactEnumerationSourceId(info.id, request.configHash, reelWindows, geometry, weighted ? events.map(event => event.identity) : undefined);
    function *exactTuples(start: bigint): Generator<{tuple: number[]; rawIndex: bigint; weight?: bigint}> {
        for (const entry of sweepStopTuples(reelSizes, start)) yield {...entry, ...(weighted ? {weight: entry.tuple.reduce((mass, stop, reel) => mass * events[reel].weights[stop], BigInt(1))} : {})};
    }
    function *sampledTuples(count: bigint, seed: string): Generator<{tuple: number[]; rawIndex: bigint}> {
        const random = new SeededWeightedOutcomeRandomSource(seed);
        if (!weighted) {
            yield* sampleStopTuples(reelSizes, count, random);
            return;
        }
        for (let rawIndex = BigInt(0); rawIndex < count; rawIndex++) {
            const tuple = events.map(event => {
                let draw = drawBelow(event.weights.reduce((sum, weight) => sum + weight, BigInt(0)), {getRandomInt: (min, max) => min + random.nextInt(max - min)});
                for (let i = 0; i < event.weights.length; i++) {
                    if (draw < event.weights[i]) return i;
                    draw -= event.weights[i];
                }
                throw new Error("Invalid weighted sample.");
            });
            yield {tuple, rawIndex};
        }
    }

    // Same cardinality alone never proves a checkpoint belongs to THIS sweep -- two different games/configs
    // can coincidentally enumerate the exact same raw combination count while their actual reel layouts (and
    // therefore the grids/weights a checkpoint accumulated) are completely incompatible. Checked here, before
    // any of resumeFrom.grids is ever merged into this run's own accumulation.
    if (options.resumeFrom !== undefined && options.resumeFrom.sourceEnumerationId !== sourceEnumerationId) {
        throw new WeightedOutcomeLibraryGenerationError(
            "weighted-outcome-library-generation-checkpoint-mismatch",
            `resumeFrom's own sourceEnumerationId does not match "${info.id}"'s current game/config/reel-layout identity, even ` +
                "though its progressTotal happens to match; it must come from a WeightedOutcomeLibraryGenerationCancelledError raised " +
                "by this same game/config's own exact sweep, not merely one with the same outcome-space size.",
        );
    }

    let resumeState: Pick<PreparedGeneration, "initialGrids" | "initialProcessedRawCount" | "recoveryAuthority"> = options.recoveryAuthority === undefined
        ? {}
        : {recoveryAuthority: options.recoveryAuthority};
    if (options.resumeFrom !== undefined) {
        if (options.resumeFrom.recoveryAuthorityId === undefined) {
            resumeState = {initialGrids: options.resumeFrom.grids, initialProcessedRawCount: options.resumeFrom.processedRawIndex};
        } else {
            resumeState = {
                recoveryAuthority: options.recoveryAuthority,
                initialProcessedRawCount: options.resumeFrom.processedRawIndex,
            };
        }
    }

    if (strategy === "exact") {
        return {
            strategy,
            maxExactOutcomeSpaceSize: request.maxExactOutcomeSpaceSize,
            totalOutcomeSpaceSize: estimate.totalOutcomeSpaceSize,
            progressTotal: estimate.totalOutcomeSpaceSize,
            reelWindows,
            tuples: exactTuples(options.resumeFrom?.processedRawIndex ?? BigInt(0)),
            ...(weightDenominator ? {weightDenominator} : {}),
            sourceEnumerationId,
            ...(request.configHash === undefined ? {} : {configHash: request.configHash}),
            ...resumeState,
        };
    }

    const bounded = sampled as CappedCoverageGenerationOptions;
    return {
        strategy,
        maxExactOutcomeSpaceSize: request.maxExactOutcomeSpaceSize,
        totalOutcomeSpaceSize: estimate.totalOutcomeSpaceSize,
        progressTotal: bounded.sampleSize,
        reelWindows,
        tuples: sampledTuples(bounded.sampleSize, bounded.seed),
        sourceEnumerationId,
        ...(request.configHash === undefined ? {} : {configHash: request.configHash}),
    };
}

function outcomeIdForGrid(gridKey: string): string {
    return `outcome-${crypto.createHash("sha256").update(gridKey).digest("hex").slice(0, 16)}`;
}

function toSafeWeightNumber(weight: bigint, id: string): number {
    if (weight > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new WeightedOutcomeLibraryGenerationError(
            "weighted-outcome-library-generation-weight-not-representable",
            `outcome "${id}"'s exact combinatorial weight (${weight}) exceeds Number.MAX_SAFE_INTEGER and cannot be represented as WeightedOutcome.weight.`,
        );
    }
    return Number(weight);
}

// The core, reusable public generator: an executable built package (a loaded PokieGame -- see loadPokieGame) to
// a canonical WeightedOutcomeLibrary, exact whenever the game's own reel-stop space is finite and within
// bounds, and only ever an explicitly-labelled "capped-coverage" sample otherwise (see
// GenerateExactWeightedOutcomeLibraryOptions.bounded) -- never silently downgraded and never mislabeled.
//
// Every outcome is built by driving the SAME session/win-calculation runtime a live round uses --
// PokieGame.createExactEnumerationSession's own concrete VideoSlotSessionHandling, played for real via
// play() -- with only its randomness-backed SymbolsCombinationsGenerating swapped for a deterministic,
// forced one (see ForcedSymbolsCombinationsGenerator); no second calculation path exists anywhere in this
// module. Distinct reel-stop tuples that render the same visible grid are deduplicated (mirroring
// SymbolsCombinationsAnalyzer.getUniqueCombinationsWithWeights's own "dedupe before the expensive
// win-calculation step" optimization -- see math-modeling.md) and their exact integer counts summed as
// bigint before ever crossing into a `number`-typed WeightedOutcome.weight, so a count that would silently
// lose precision fails fast (weighted-outcome-library-generation-weight-not-representable) instead of
// quietly rounding. The resulting outcomes are handed to buildWeightedOutcomeLibrary unchanged, so
// homogeneous provenance/betMode/stake, JSON-safety, and every other existing invariant are still checked by
// that one real builder, never re-implemented here.
export async function *streamExactWeightedOutcomes(
    options: GenerateExactWeightedOutcomeLibraryOptions,
): AsyncGenerator<WeightedOutcomeInput, OutcomeLibraryGeneratorDiagnostics> {
    return yield* streamExactWeightedOutcomesInternal(options, true);
}

/**
 * Public publishers use disk partitions so that a distinct-outcome workload
 * never retains its whole grid set.  The legacy materialising API keeps its
 * original in-memory checkpoint contract: it is the only caller that can
 * actually retain a resumable checkpoint without also retaining an external
 * staging directory after its caller has gone away.
 */
async function *streamExactWeightedOutcomesInternal(
    options: GenerateExactWeightedOutcomeLibraryOptions,
    useExternalStaging: boolean,
): AsyncGenerator<WeightedOutcomeInput, OutcomeLibraryGeneratorDiagnostics> {
    const {game} = options;
    const info = game.getInfo();
    const prepared = prepare(options);

    const origin: RoundRecordOrigin = {
        game: info,
        pokieVersion: options.pokieVersion,
        ...(prepared.configHash !== undefined ? {configHash: prepared.configHash} : {}),
    };

    const buildOutcome = (id: string, entry: UniqueGridWeightEntry<string>, session: ReturnType<NonNullable<PokieGame["createExactEnumerationSession"]>>): WeightedOutcomeInput => {
        if (!session.canPlayNextGame()) {
            throw new WeightedOutcomeLibraryGenerationError(
                "weighted-outcome-library-generation-session-not-playable",
                `"${info.id}"'s createExactEnumerationSession() returned a session that cannot play a round ` +
                    `(bet ${session.getBet()} > credits ${session.getCreditsAmount()}); it must return a session with enough credits for one round.`,
            );
        }
        // The stake belongs to the paid entry spin. A free-games session reports the stake for its
        // *next* spin, which becomes zero immediately after this spin awards free games, so capture it
        // before play() changes that state and pass it through to the record explicitly.
        const stake = options.stake ?? determineStakeAmount(session, session.getBet());
        executeSessionCommand(session);

        const record = buildRoundRecordFromSession(session, {
            roundId: id,
            origin,
            ...(options.betMode !== undefined ? {betMode: options.betMode} : {}),
            stake,
        });
        // The reuse option is caller-guaranteed for featureless designs; fail closed instead of
        // silently recording a later free spin/cascade as an independent paid outcome if that
        // guarantee is ever wrong.
        if (options.reuseFeaturelessExactSession === true && (record.steps.length !== 1 || (record.featureEvents?.length ?? 0) > 0)) {
            throw new WeightedOutcomeLibraryGenerationError(
                "weighted-outcome-library-generation-session-reuse-unsupported",
                `"${info.id}" cannot reuse one exact-enumeration session: outcome "${id}" produced a multi-step or feature-bearing round.`,
            );
        }

        return {id, weight: prepared.weightDenominator ? bigintProbability(entry.weight, prepared.weightDenominator) : toSafeWeightNumber(entry.weight, id), record};
    };

    const createOutcome = (id: string, entry: UniqueGridWeightEntry<string>): WeightedOutcomeInput => {
        // Guaranteed non-null by prepare(): a game whose createExactEnumerationSession was undefined would
        // already have thrown before this point.
        const session = game.createExactEnumerationSession!(new ForcedSymbolsCombinationsGenerator<string>(entry.grid));
        if (options.selectBetMode && options.betMode !== undefined) {
            if (!supportsBetModeSelecting(session)) {
                throw new WeightedOutcomeLibraryGenerationError(
                    "weighted-outcome-library-generation-bet-mode-unsupported",
                    `"${info.id}" cannot exactly enumerate bet mode "${options.betMode}" because its exact-enumeration session does not support bet-mode selection.`,
                );
            }
            session.setBetMode(options.betMode);
        }
        return buildOutcome(id, entry, session);
    };

    let nextObservation = performance.now() + ARTIFACT_OBSERVATION_INTERVAL_MS;
    const observe = async (): Promise<void> => {
        const now = performance.now();
        if (now < nextObservation) return;
        nextObservation = now + ARTIFACT_OBSERVATION_INTERVAL_MS;
        await new Promise<void>(resolve => {
            setTimeout(resolve, 0);
        });
    };

    let processedRawCount: bigint;
    // Streaming publication always partitions distinct grids on disk. A
    // resumable public adapter persists those partitions behind an
    // invocation-owned checkpoint rather than switching to an in-memory map.
    if (
        prepared.strategy === "exact" &&
        useExternalStaging &&
        prepared.initialGrids === undefined
    ) {
        const external = externallyAccumulateExactGridWeights(prepared.reelWindows, prepared.tuples, prepared.progressTotal, {
            signal: options.signal,
            onProgress: options.onProgress,
            sourceEnumerationId: prepared.sourceEnumerationId,
            ...(prepared.recoveryAuthority === undefined ? {} : {recoveryAuthority: prepared.recoveryAuthority}),
            ...(prepared.initialProcessedRawCount === undefined ? {} : {initialProcessedRawCount: prepared.initialProcessedRawCount}),
            ...((options.durableCheckpointOnCancellation && options.recoveryAuthority !== undefined) || prepared.recoveryAuthority !== undefined ? {retainStagingOnCancellation: true} : {}),
        });
        try {
            let step = await external.next();
            options.onPostEnumeration?.();
            let emittedOutcomes = BigInt(0);
            while (!step.done) {
                yield createOutcome(step.value.id, step.value.entry);
                options.onPostEnumerationProgress?.(++emittedOutcomes);
                await observe();
                step = await external.next();
            }
            processedRawCount = step.value;
        } finally {
            // A publisher can stop consumption or record construction can
            // reject. Close the nested generator so its staging owner drains too.
            await external.return(BigInt(0));
        }
    } else {
        const {grids, processedRawCount: accumulatedRawCount} = await accumulateUniqueGridWeights<string>(prepared.reelWindows, prepared.tuples, prepared.progressTotal, {
            signal: options.signal,
            onProgress: options.onProgress,
            initialGrids: prepared.initialGrids,
            initialProcessedRawCount: prepared.initialProcessedRawCount,
            sourceEnumerationId: prepared.sourceEnumerationId,
            heapUsedLimitBytes: options.heapUsedLimitBytes ?? defaultHeapUsedLimitBytes(),
            getHeapUsedBytes: options.getHeapUsedBytes ?? (() => process.memoryUsage().heapUsed),
        });
        const sortedUniqueGrids = Array.from(grids.entries())
            .map(([gridKey, entry]) => ({id: outcomeIdForGrid(gridKey), entry}))
            .sort((a, b) => compareIds(a.id, b.id));
        grids.clear();
        options.onPostEnumeration?.();
        // A featureless paid spin settles in one session step, so one session can be reset and reused
        // for every distinct grid instead of constructing a new session 3,125 times. The caller opts in
        // only when the design has no mechanics; buildOutcome also fails closed if a feature appears.
        let reusableSession: ReturnType<NonNullable<PokieGame["createExactEnumerationSession"]>> | undefined;
        let reusableGenerator: ForcedSymbolsCombinationsGenerator<string> | undefined;
        let resetReusableCredits: (() => void) | undefined;
        if (options.reuseFeaturelessExactSession === true && sortedUniqueGrids.length > 0) {
            const first = sortedUniqueGrids[0]!;
            const generator = new ForcedSymbolsCombinationsGenerator<string>(first.entry.grid);
            const session = game.createExactEnumerationSession!(generator);
            if (options.selectBetMode && options.betMode !== undefined) {
                if (!supportsBetModeSelecting(session)) {
                    throw new WeightedOutcomeLibraryGenerationError(
                        "weighted-outcome-library-generation-bet-mode-unsupported",
                        `"${info.id}" cannot exactly enumerate bet mode "${options.betMode}" because its exact-enumeration session does not support bet-mode selection.`,
                    );
                }
                session.setBetMode(options.betMode);
            }
            const setter = (session as {setCreditsAmount?: (credits: number) => void}).setCreditsAmount;
            if (typeof setter === "function") {
                const initialCredits = session.getCreditsAmount();
                reusableSession = session;
                reusableGenerator = generator;
                resetReusableCredits = () => Reflect.apply(setter, session, [initialCredits]);
            }
        }
        let emittedOutcomes = BigInt(0);
        const checkCancellation = (): void => {
            if (!options.signal?.aborted) return;
            // Raw enumeration is complete; the complete accumulated population
            // is still authoritative. Resume replays record construction,
            // never a partial published library or an empty accumulation prefix.
            throw new WeightedOutcomeLibraryGenerationCancelledError(
                accumulatedRawCount, prepared.progressTotal,
                new Map(sortedUniqueGrids.map(({entry}) => [JSON.stringify(entry.grid), entry])),
                prepared.sourceEnumerationId,
            );
        };
        for (const {id, entry} of sortedUniqueGrids) {
            checkCancellation();
            if (reusableSession !== undefined && reusableGenerator !== undefined) {
                reusableGenerator.setGrid(entry.grid);
                resetReusableCredits?.();
                yield buildOutcome(id, entry, reusableSession);
            } else {
                yield createOutcome(id, entry);
            }
            options.onPostEnumerationProgress?.(++emittedOutcomes);
            await observe();
        }
        checkCancellation();
        processedRawCount = accumulatedRawCount;
    }

    return {
        algorithm: "pokie-exact-reel-enumeration-v1",
        strategy: prepared.strategy,
        totalOutcomeSpaceSize: toBigIntSafeDecimal(prepared.totalOutcomeSpaceSize),
        sampledRawCount: toBigIntSafeDecimal(processedRawCount),
        maxExactOutcomeSpaceSize: toBigIntSafeDecimal(prepared.maxExactOutcomeSpaceSize),
        ...(prepared.strategy === "capped-coverage" ? {seed: (options.sampled ?? options.capped as CappedCoverageGenerationOptions).seed} : {}),
        pokieVersion: options.pokieVersion,
        game: info,
        ...(prepared.configHash !== undefined ? {configHash: prepared.configHash} : {}),
        ...(options.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: options.compatibilityPolicyVersion}),
        generatedAt: (options.now ?? (() => new Date()))().toISOString(),
    };
}

/**
 * Spills raw grid keys into digest partitions, then deduplicates and sorts one
 * partition at a time. The SHA-256 prefix is also the first part of an
 * outcome id, therefore traversing buckets in numeric order preserves the
 * writer's required canonical id ordering without retaining a global sort.
 */
async function *externallyAccumulateExactGridWeights(
    reelWindows: readonly string[][][],
    tuples: Generator<{tuple: number[]; rawIndex: bigint; weight?: bigint}>,
    progressTotal: bigint,
    options: {
        readonly signal?: AbortSignal;
        readonly onProgress?: (processedRawIndex: bigint, progressTotal: bigint) => void;
        readonly sourceEnumerationId: string;
        readonly recoveryAuthority?: ExactEnumerationRecoveryAuthority;
        readonly initialProcessedRawCount?: bigint;
        readonly retainStagingOnCancellation?: boolean;
    },
): AsyncGenerator<{readonly id: string; readonly entry: UniqueGridWeightEntry<string>}, bigint> {
    const issuedStaging = options.recoveryAuthority?.acquireStagingDirectory(options.initialProcessedRawCount !== undefined);
    const stagingDir = issuedStaging?.stagingDirectory ?? fs.mkdtempSync(path.join(os.tmpdir(), "pokie-exact-grids-"));
    const checkpointMarker = path.join(stagingDir, ".pokie-exact-checkpoint.json");
    const checkpointId = options.recoveryAuthority?.id ?? crypto.randomUUID();
    const descriptors = new Map<number, number>();
    const bufferedLines = new Map<number, string>();
    let processedRawCount = options.initialProcessedRawCount ?? BigInt(0);
    let checkpointGrid: [string, UniqueGridWeightEntry<string>] | undefined;
    let retainStaging = false;
    let expectedMarker: string | undefined;
    // A recovery authority is issued by an adapter that has already confined
    // this path to its own root; consuming it therefore owns only that one
    // issued directory, never a caller-supplied checkpoint path.
    const flushBufferedLines = () => {
        for (const [bucket, buffered] of bufferedLines) fs.writeSync(descriptors.get(bucket)!, buffered);
        bufferedLines.clear();
    };
    const checkpoint = (processed: bigint, restartRequired: boolean): WeightedOutcomeLibraryGenerationCancelledError => {
        const durable = options.retainStagingOnCancellation ?? false;
        flushBufferedLines();
        retainStaging = durable;
        return new WeightedOutcomeLibraryGenerationCancelledError(
            processed,
            progressTotal,
            new Map(checkpointGrid === undefined ? [] : [checkpointGrid]),
            options.sourceEnumerationId,
            restartRequired,
            durable ? checkpointId : undefined,
        );
    };
    try {
        expectedMarker = JSON.stringify({
            sourceEnumerationId: options.sourceEnumerationId,
            progressTotal: progressTotal.toString(),
            checkpointId,
            ...(issuedStaging === undefined ? {} : {markerProof: issuedStaging.markerProof}),
        });
        if (options.recoveryAuthority === undefined) {
            fs.writeFileSync(checkpointMarker, expectedMarker, {flag: "wx"});
        } else if (options.initialProcessedRawCount === undefined) {
            fs.writeFileSync(checkpointMarker, expectedMarker, {flag: "wx"});
        } else {
            let marker: string;
            try {
                marker = fs.readFileSync(checkpointMarker, "utf8");
            } catch {
                throw new WeightedOutcomeLibraryGenerationError(
                    "weighted-outcome-library-generation-checkpoint-mismatch",
                    "The resumable exact checkpoint no longer has its invocation-owned disk marker. Start a new generation.",
                );
            }
            if (marker !== expectedMarker) {
                throw new WeightedOutcomeLibraryGenerationError(
                    "weighted-outcome-library-generation-checkpoint-mismatch",
                    "The resumable exact checkpoint does not belong to this exact enumeration. Start a new generation.",
                );
            }
        }
        for (const {tuple, rawIndex, weight = BigInt(1)} of tuples) {
            if (options.signal?.aborted) {
                // Retain partitions only when the public adapter requested a
                // checkpoint and can persist the returned identity. A stream
                // closed later by publication still reaches finally below and
                // remains an honest retry-only cancellation.
                throw checkpoint(rawIndex, !options.retainStagingOnCancellation);
            }
            const grid = tuple.map((position, reelId) => reelWindows[reelId][position]);
            const gridKey = JSON.stringify(grid);
            checkpointGrid = [gridKey, {grid, weight}];
            const bucket = Number.parseInt(crypto.createHash("sha256").update(gridKey).digest("hex").slice(0, 2), 16);
            let descriptor = descriptors.get(bucket);
            if (descriptor === undefined) {
                descriptor = fs.openSync(path.join(stagingDir, `${bucket.toString(16).padStart(2, "0")}.jsonl`), "a");
                descriptors.set(bucket, descriptor);
            }
            const buffered = `${bufferedLines.get(bucket) ?? ""}${JSON.stringify([gridKey, weight.toString()])}\n`;
            if (buffered.length >= EXTERNAL_WRITE_BUFFER_BYTES) {
                fs.writeSync(descriptor, buffered);
                bufferedLines.delete(bucket);
            } else {
                bufferedLines.set(bucket, buffered);
            }
            processedRawCount++;
            if (processedRawCount % EXTERNAL_YIELD_EVERY === BigInt(0)) {
                options.onProgress?.(processedRawCount, progressTotal);
                await new Promise<void>((resolve) => {
                    // A chain of setImmediate callbacks can drain the check
                    // phase before libuv returns to poll.  That made a short
                    // HTTP-published job able to finish between its 202
                    // response and the first status request.  Cross the
                    // timer boundary instead so progress and cancellation
                    // have an actual opportunity to be observed.
                    setTimeout(resolve, 0);
                });
            }
        }
        flushBufferedLines();
        for (const descriptor of descriptors.values()) fs.closeSync(descriptor);
        descriptors.clear();
        options.onProgress?.(processedRawCount, progressTotal);

        for (let bucket = 0; bucket < EXTERNAL_GRID_BUCKETS; bucket++) {
            if (options.signal?.aborted) {
                throw checkpoint(processedRawCount, !options.retainStagingOnCancellation);
            }
            const bucketPath = path.join(stagingDir, `${bucket.toString(16).padStart(2, "0")}.jsonl`);
            if (!fs.existsSync(bucketPath)) continue;
            const weights = new Map<string, UniqueGridWeightEntry<string>>();
            for (const line of fs.readFileSync(bucketPath, "utf-8").split("\n")) {
                if (line.length === 0) continue;
                const decoded = JSON.parse(line) as [string, string] | string[][];
                const [gridKey, mass] = typeof decoded[0] === "string" ? decoded as [string, string] : [JSON.stringify(decoded), "1"];
                const entry = weights.get(gridKey);
                if (entry !== undefined) entry.weight += BigInt(mass);
                else weights.set(gridKey, {grid: JSON.parse(gridKey) as string[][], weight: BigInt(mass)});
            }
            const sorted = Array.from(weights.entries())
                .map(([gridKey, entry]) => ({id: outcomeIdForGrid(gridKey), entry}))
                .sort((left, right) => compareIds(left.id, right.id));
            weights.clear();
            for (const item of sorted) {
                if (options.signal?.aborted) throw checkpoint(processedRawCount, !options.retainStagingOnCancellation);
                yield item;
            }
        }
        if (options.signal?.aborted) throw checkpoint(processedRawCount, !options.retainStagingOnCancellation);
        return processedRawCount;
    } finally {
        for (const descriptor of descriptors.values()) fs.closeSync(descriptor);
        // A stream can be closed by a raw/bundle publisher after aborting,
        // without this generator ever throwing its own cancellation error.
        // In that case no checkpoint is observable or persistable.  Always
        // remove external partitions; callers receive an honest retry-only
        // cancellation instead of an orphaned pseudo-resume directory.
        if (!retainStaging) {
            if (options.recoveryAuthority !== undefined && expectedMarker !== undefined) options.recoveryAuthority.releaseStagingDirectory(expectedMarker);
            else fs.rmSync(stagingDir, {recursive: true, force: true});
        }
    }
}

/**
 * Adapts the exact generator for a streaming bundle publisher.  `outcomes` is
 * consumed once by the writer; once that consumption completes,
 * `getDiagnostics` exposes the generator's small terminal diagnostic record.
 * It deliberately never collects outcomes or their records in an array.
 */
export function createStreamingExactWeightedOutcomes(
    options: GenerateExactWeightedOutcomeLibraryOptions,
): StreamingExactWeightedOutcomes {
    const source = streamExactWeightedOutcomes(options);
    let diagnostics: OutcomeLibraryGeneratorDiagnostics | undefined;
    async function *captureDiagnostics(): AsyncGenerator<WeightedOutcomeInput> {
        diagnostics = yield* source;
        return diagnostics;
    }
    return {outcomes: captureDiagnostics(), getDiagnostics: () => diagnostics};
}

// Convenience over streamExactWeightedOutcomes for the common case: collects the whole stream (still one
// unique outcome's record alive at a time while streaming -- see that function's own doc comment for what
// "bounded memory" actually means here) and hands it to buildWeightedOutcomeLibrary, so a caller who wants a
// full, already-validated WeightedOutcomeLibrary in memory never has to wire the collection loop themselves.
// A caller building a canonical outcome-library bundle instead should use streamExactWeightedOutcomes
// directly as an OutcomeLibraryFolderModeInput's own "outcomes" -- both are the exact same underlying
// generation, never two calculation paths.
export async function generateExactWeightedOutcomeLibrary(
    options: GenerateExactWeightedOutcomeLibraryOptions,
): Promise<GenerateExactWeightedOutcomeLibraryResult> {
    const stream = streamExactWeightedOutcomesInternal(options, false);
    const outcomes: WeightedOutcomeInput[] = [];
    let step = await stream.next();
    while (!step.done) {
        outcomes.push(step.value);
        step = await stream.next();
    }

    const library = buildWeightedOutcomeLibrary({
        libraryId: options.libraryId,
        outcomes,
        ...(options.recordValidator !== undefined ? {recordValidator: options.recordValidator} : {}),
    });

    return {library, diagnostics: step.value};
}

// A named entry point for callers that intentionally want a bounded Monte-Carlo library rather
// than an exact enumeration.  `streamExactWeightedOutcomes` still supplies the only game/runtime
// calculation path: it samples exactly N reel-stop tuples (with replacement) and only then plays the
// distinct sampled grids.  It never sweeps the full outcome space before sampling.
export function generateSampledWeightedOutcomeLibrary(
    options: Omit<GenerateExactWeightedOutcomeLibraryOptions, "capped" | "sampled"> & {readonly sampled: SampledWeightedOutcomeLibraryOptions},
): Promise<GenerateExactWeightedOutcomeLibraryResult> {
    return generateExactWeightedOutcomeLibrary(options);
}

function bigintProbability(numerator: bigint, denominator: bigint): number {
    const nShift = Math.max(0, numerator.toString(2).length - 53);
    const dShift = Math.max(0, denominator.toString(2).length - 53);
    const result = Number(numerator >> BigInt(nShift)) / Number(denominator >> BigInt(dShift)) * 2 ** (nShift - dShift);
    if (!(result > 0) || !Number.isFinite(result)) throw new Error("Weighted joint probability cannot be represented as a positive finite number.");
    return result;
}
