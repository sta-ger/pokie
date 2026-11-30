import {
    GenerateExactWeightedOutcomeLibraryResult,
    loadPokieGame,
    releasePokieGame,
    OutcomeLibraryFolderIndex,
    OutcomeLibraryFolderModeInput,
    OutcomeLibraryFolderReader,
    OutcomeLibraryFolderValidator,
    OutcomeLibraryFolderReading,
    OutcomeLibraryFolderWriter,
    OutcomeLibraryFolderWriting,
    OutcomeLibraryFolderWriteProgress,
    OutcomeLibraryFolderWriteCancelledError,
    OutcomeSpaceEstimate,
    OutcomeLibraryGenerationRequest,
    ExactEnumerationRecoveryAuthority,
    issueExactEnumerationRecoveryAuthority,
    PokieGame,
    WeightedOutcomeLibraryGenerationError,
    WeightedOutcomeLibraryGenerationCancelledError,
    FormatConversionPlanner,
    FormatConversionPlan,
    assertPreparedOutputDestinationAvailable,
    capturePublishDirectoryOwnership,
    DEFAULT_CAPPED_OUTCOME_LIBRARY_SAMPLE_SIZE,
    DEFAULT_CAPPED_OUTCOME_LIBRARY_SEED,
    DEFAULT_MAX_EXACT_OUTCOME_SPACE_SIZE,
    OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_VERSION,
    describeFormatConversionPlanDiagnostic,
    describeWasmLifecycleBoundary,
    computeBuildInputHash,
    isWasmComponentFile,
    estimateExactOutcomeSpaceSize,
    generateStreamingWeightedOutcomeLibrary,
    generateWeightedOutcomeLibrary,
    prepareOutcomeLibraryGeneration,
    resolveOutcomeLibraryRuntimeModeIdentity,
    createAuthoredPokieGame,
    loadGameBlueprint,
    ProjectTargetResolver,
    type GameBlueprint,
    type ProjectResolving,
} from "@fromstan/pokie";
import fs from "fs";
import path from "path";
import {randomUUID} from "crypto";
import {estimateFullOutcomeBuildDuration, estimateOutcomeGenerationDuration} from "../../../src/project/BlueprintStakeOutcomeLibraryWorkflow.js";
import {resolveProjectDirectory} from "./resolveProjectDirectory.js";
import {StudioFormatConversionPlanning, StudioFormatConversionPlanningService} from "../build/StudioFormatConversionPlanningService.js";
import {describePreparedBuildPlanDrift} from "../build/describePreparedBuildPlanDrift.js";
import {createUnresolvedRuntimePlan} from "../build/createExternalFormatConversionPlan.js";
import type {StudioOutcomeLibraryGenerateEstimateView} from "./StudioOutcomeLibraryGenerateEstimateView.js";
import type {StudioOutcomeLibraryGenerateResultView} from "./StudioOutcomeLibraryGenerateResultView.js";
import type {StudioOutcomeLibraryRegistryView} from "./StudioOutcomeLibraryRegistryView.js";
import type {ValidatedOutcomeLibraryGenerateEstimateRequest} from "./validateOutcomeLibraryGenerateEstimateRequest.js";
import type {ValidatedOutcomeLibraryGenerateRequest, ValidatedOutcomeLibraryGenerateTransportRequest} from "./validateOutcomeLibraryGenerateRequest.js";

// Same bigint-safe number-or-decimal-string convention as OutcomeLibraryCommand's own
// formatBigIntSafely/toBigIntSafeDecimal -- a raw reel-stop combination count routinely exceeds
// Number.MAX_SAFE_INTEGER, so it's only ever silently narrowed to a plain `number` when it's actually
// small enough to survive that round-trip.
// Above this raw reel-stop count, one-click Overview exact math is replaced by a clear
// Build/Export handoff. The CLI still permits an explicit exact build; this only protects the
// accidental dashboard click from becoming a many-minute, apparently frozen job.
const STUDIO_ONE_CLICK_EXACT_MAX_RAW_COMBINATIONS = BigInt(100_000);

function formatBigIntSafely(value: bigint): number | string {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
}

function toNumberApprox(value: number | string): number {
    return typeof value === "number" ? value : Number(value);
}

// Service methods remain callable by existing in-process users that supplied
// the older validated shape directly. HTTP validation always fills the
// regular fields; this adapter is deliberately the one compatibility seam.
function resolveGeneration(request: {generation?: "default" | "exact" | "sampled" | "capped"; sampled?: {sampleSize: bigint; seed: string}; capped?: {sampleSize: bigint; seed: string}; bounded?: {sampleSize: bigint; seed: string}}): "default" | "exact" | "sampled" | "capped" {
    if (request.generation !== undefined) return request.generation;
    if (request.sampled !== undefined) return "sampled";
    if (request.capped !== undefined) return "capped";
    return "default";
}

function resolveSample(request: {sample?: {sampleSize: bigint; seed: string}; sampled?: {sampleSize: bigint; seed: string}; capped?: {sampleSize: bigint; seed: string}; bounded?: {sampleSize: bigint; seed: string}}): {sampleSize: bigint; seed: string} | undefined {
    return request.sample ?? request.sampled ?? request.capped;
}

type OtherModesResult = {readonly status: "ok"; readonly modes: readonly OutcomeLibraryFolderModeInput<string>[]; readonly indexModeOrder: readonly string[]} | {readonly status: "error"; readonly message: string};
export type StudioOutcomeLibraryGenerationLifecycleStage = "generation" | "finalization" | "writing" | "analyzing" | "building-index" | "serialization" | "validation" | "publication";

/** Immutable source/destination snapshot behind a Studio preflight token. */
export type StudioOutcomeLibraryPreflightBinding = {
    readonly requestKey: string;
    readonly gameId: string;
    readonly gameVersion: string;
    readonly configHash?: string;
    readonly destination: string;
    /** Eligibility is immutable alongside the request snapshot. */
    readonly requiresBounded: boolean;
};

type ManagedBlueprintSourceBinding = {
    readonly canonicalLocation: string;
    readonly physicalLocation: string;
    readonly fileIdentity: string;
    readonly inputBindingHash: string;
};

// The plan is retained with the same immutable source/configuration/destination
// binding shown to Studio.  The HTTP boundary may retain its materialized runtime
// so a cancellation retry does not depend on another runtime preparation, but
// every execution boundary still rebinds the canonical Blueprint's physical
// identity and bytes before using that runtime.
type StudioOutcomeLibraryPreflightSnapshot = {
    readonly binding: StudioOutcomeLibraryPreflightBinding;
    readonly plan: FormatConversionPlan;
    // Permission to replace a non-empty destination is bound at preflight.
    // A token-bound Blueprint generation must not adopt files created while
    // it is running.
    readonly allowsExistingBundleUpdate: boolean;
    readonly managedBlueprint?: ManagedBlueprintSourceBinding;
    readonly validatedGame?: PokieGame;
};

type LoadedStudioGame = {
    readonly game: PokieGame;
    release(): Promise<void>;
};

// createAuthoredPokieGame() exposes the same authored runtime and exact-enumeration session as the
// materialized package, but without copying and npm-installing a whole runtime package first. Keep the
// fast path deliberately narrow: stateful mechanics whose forced enumeration is rejected by
// createAuthoredSession() still fall back to the materialized package so their existing
// unsupported/error path is preserved.
function canUseAuthoredExactRuntime(blueprint: GameBlueprint): boolean {
    if (blueprint.betModes !== undefined && blueprint.betModes.length > 0) return false;
    return Object.entries(blueprint.mechanics ?? {}).every(([key, value]) => value === undefined || key === "freeGames");
}

// The Project Dashboard's Generate step (and Registry panel), built directly on top of the exact same
// public generation service "pokie outcomelibrary generate"/"build" already drive
// (generateExactWeightedOutcomeLibrary / estimateExactOutcomeSpaceSize / OutcomeLibraryFolderWriter) --
// this class never computes an outcome space, sweeps a reel-stop tuple, or plays a round itself; it only
// owns Studio-specific plumbing: resolving the project's own build (packageRoot === projectRoot, same
// convention as StudioSimulationService), writing into the project's conventional bundle directory by
// default or a caller-chosen outDir when given (both are tracked and later discoverable by registry(), see
// its own doc comment), and preserving any of that bundle's OTHER modes across a single-mode regenerate
// (the writer's own writeToDirectory always atomically replaces the whole directory -- see its own doc
// comment -- so every mode not being regenerated is first read back in full and re-supplied alongside the
// freshly generated one).
// Small exact designs do not benefit from the disk-partitioned exact sweep used for huge spaces.
// Keeping their distinct grids and records in memory removes the external bucket staging/read-back
// pass while remaining bounded: 10,000 raw combinations is far below the external path's own safety
// ceiling, and the in-memory result is handed to the same OutcomeLibraryFolderWriter for validation.
const MAX_IN_MEMORY_EXACT_OUTCOME_SPACE_SIZE = BigInt(10_000);

//
export class StudioOutcomeLibraryGenerateService {
    public static readonly DEFAULT_BUNDLE_DIR = "outcomelibrary";
    // Project-scoped, persisted on disk -- deliberately NOT inside DEFAULT_BUNDLE_DIR or any
    // caller-chosen outDir (a bundle directory is always atomically replaced wholesale by the writer, see
    // this class's own doc comment, so anything living inside one would be silently destroyed the next
    // time that directory is regenerated). Holds only the discovery index (see readRegistryIndex/
    // recordDiscoveredBundleDir's own doc comments) -- never outcome data itself, so losing or hand-editing
    // this file can at worst make a real bundle temporarily undiscoverable, never corrupt one.
    private static readonly REGISTRY_INDEX_RELATIVE_PATH = path.join(".pokie", "outcome-library-registry.json");

    private readonly pokieVersion: string;
    private readonly loadGame: typeof loadPokieGame;
    private readonly estimateSpace: (game: PokieGame) => OutcomeSpaceEstimate;
    // Optional solely for existing in-process embeddings. The normal Studio
    // service publishes the generator's stream directly to the bundle writer.
    private readonly generateLibrary: (request: OutcomeLibraryGenerationRequest) => Promise<GenerateExactWeightedOutcomeLibraryResult>;
    private readonly writer: OutcomeLibraryFolderWriting<string>;
    private readonly bundleReader: OutcomeLibraryFolderReading<string>;
    private readonly realpath: (resolvedPath: string) => string;
    private readonly directoryExists: (dirPath: string) => boolean;
    private readonly isDirectory: (dirPath: string) => boolean;
    private readonly readTextFile: (filePath: string) => string;
    private readonly writeTextFile: (filePath: string, contents: string) => void;
    private readonly ensureDirectory: (dirPath: string) => void;
    private readonly planning: StudioFormatConversionPlanning;
    // Kept as a narrow port for existing in-process embeddings/tests; the
    // production default is the bundle format's canonical validator.
    private readonly validateExistingBundle: (libraryDir: string, deep: boolean) => Promise<readonly {readonly severity: string; readonly code: string; readonly message: string}[]>;
    private readonly resolveProject: ProjectResolving;
    private readonly loadAuthoredGame: (blueprint: GameBlueprint) => PokieGame;
    private readonly planner = new FormatConversionPlanner();
    private readonly preflightSnapshots = new Map<string, StudioOutcomeLibraryPreflightSnapshot>();
    private nextPreflightToken = 1;

    constructor(
        pokieVersion: string,
        loadGame: typeof loadPokieGame = loadPokieGame,
        estimateSpace: (game: PokieGame) => OutcomeSpaceEstimate = estimateExactOutcomeSpaceSize,
        generateLibrary: (request: OutcomeLibraryGenerationRequest) => Promise<GenerateExactWeightedOutcomeLibraryResult> = generateWeightedOutcomeLibrary,
        writer: OutcomeLibraryFolderWriting<string> = new OutcomeLibraryFolderWriter<string>(pokieVersion),
        bundleReader: OutcomeLibraryFolderReading<string> = new OutcomeLibraryFolderReader<string>(),
        realpath: (resolvedPath: string) => string = (resolvedPath) => fs.realpathSync(resolvedPath),
        directoryExists: (dirPath: string) => boolean = (dirPath) => fs.existsSync(dirPath),
        isDirectory: (dirPath: string) => boolean = (dirPath) => {
            try {
                return fs.statSync(dirPath).isDirectory();
            } catch {
                return false;
            }
        },
        readTextFile: (filePath: string) => string = (filePath) => fs.readFileSync(filePath, "utf-8"),
        writeTextFile: (filePath: string, contents: string) => void = (filePath, contents) => fs.writeFileSync(filePath, contents, "utf-8"),
        ensureDirectory: (dirPath: string) => void = (dirPath) => fs.mkdirSync(dirPath, {recursive: true}),
        planning: StudioFormatConversionPlanning = new StudioFormatConversionPlanningService(pokieVersion),
        validateExistingBundle: (libraryDir: string, deep: boolean) => Promise<readonly {readonly severity: string; readonly code: string; readonly message: string}[]> =
        (libraryDir, deep) => new OutcomeLibraryFolderValidator<string>().validate(libraryDir, {deep}),
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        loadAuthoredGame: (blueprint: GameBlueprint) => PokieGame = (blueprint) => createAuthoredPokieGame(blueprint),
    ) {
        this.pokieVersion = pokieVersion;
        this.loadGame = loadGame;
        this.estimateSpace = estimateSpace;
        this.generateLibrary = generateLibrary;
        this.writer = writer;
        this.bundleReader = bundleReader;
        this.realpath = realpath;
        this.directoryExists = directoryExists;
        this.isDirectory = isDirectory;
        this.readTextFile = readTextFile;
        this.writeTextFile = writeTextFile;
        this.ensureDirectory = ensureDirectory;
        this.planning = planning;
        this.validateExistingBundle = validateExistingBundle;
        this.resolveProject = resolveProject;
        this.loadAuthoredGame = loadAuthoredGame;
    }

    /** Shared no-runtime boundary used before every retained generation phase. */
    public wasmBoundaryDiagnostic(projectRoot: string): string | undefined {
        return isWasmComponentFile(projectRoot)
            ? describeWasmLifecycleBoundary(projectRoot, "generate an Outcome Library")
            : undefined;
    }

    // The cheap, non-enumerating dry run over estimateExactOutcomeSpaceSize -- exactly the probe "pokie
    // outcomelibrary generate --estimate" itself runs (see OutcomeLibraryCommand.executeEstimate), so the
    // Generate step's own "estimate/cost" panel never disagrees with what the CLI would report for the
    // same package/options.
    public async estimate(projectRoot: string, request: ValidatedOutcomeLibraryGenerateEstimateRequest, retainGameForGeneration = false): Promise<StudioOutcomeLibraryGenerateEstimateView> {
        let retainedGame = false;
        const wasmDiagnostic = this.wasmBoundaryDiagnostic(projectRoot);
        if (wasmDiagnostic !== undefined) {
            return {status: "load-error", error: wasmDiagnostic, plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
        }
        let game: PokieGame;
        let loadedGame: LoadedStudioGame | undefined;
        try {
            loadedGame = await this.loadGameForSource(projectRoot);
            game = loadedGame.game;
        } catch (error) {
            return {status: "load-error", error: error instanceof Error ? error.message : String(error), plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
        }

        try {
            const outDirRelative = request.outDir ?? await this.defaultBundleDirectory(projectRoot, game.getInfo().id);
            let preparedRequest;
            try {
            // This is deliberately the same prepared request generation will
            // execute. It owns loaded configuration identity and the resolved
            // destination rather than leaving either as estimate-only DTO data.
                preparedRequest = prepareOutcomeLibraryGeneration(this.createDomainRequest(game, request, outDirRelative, projectRoot));
            } catch (error) {
                const unresolvedPlan = createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary");
                if (error instanceof WeightedOutcomeLibraryGenerationError && error.getCode() === "weighted-outcome-library-generation-configuration-conflict") {
                    return {status: "conflict", error: error.message, plan: unresolvedPlan};
                }
                if (error instanceof WeightedOutcomeLibraryGenerationError && error.getCode() === "weighted-outcome-library-generation-destination-conflict") {
                    return {status: "conflict", error: error.message, plan: unresolvedPlan};
                }
                if (error instanceof WeightedOutcomeLibraryGenerationError && error.getCode() === "weighted-outcome-library-generation-unsupported") {
                    return {status: "unsupported", error: error.message, plan: unresolvedPlan};
                }
                return {status: "load-error", error: error instanceof Error ? error.message : String(error), plan: unresolvedPlan};
            }
            const {estimate} = preparedRequest.preflight;
            const boundDestination = preparedRequest.preflight.destination?.path;
            if (boundDestination === undefined) {
                return {status: "load-error", error: "The prepared Outcome Library request has no publication destination.", plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
            }
            const resolvedConfigHash = preparedRequest.configHash;
            // A preflight is not just an outcome-space calculation: it prepares the
            // same destination and resolved strategy that execution will consume.
            const requestedGeneration = requestedGenerationFor(preparedRequest.preflight);
            const existingBundle = await this.existingBundleUpdate(boundDestination, preparedRequest.mode ?? "base");
            if (existingBundle.error !== undefined) {
                return {status: "conflict", error: existingBundle.error, plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
            }
            const plan = await this.planning.prepare(projectRoot, "outcomeLibrary", boundDestination, {
                ...requestedGeneration,
                allowManagedOutcomeWithinSource: true,
                allowVerifiedOutcomeBundleUpdate: existingBundle.allowed,
            });
            if (plan.status === "conflict") {
                return {status: "conflict", error: plan.diagnostic?.message ?? "Outcome library generation has a destination conflict.", plan};
            }
            if (plan.status !== "planned") {
                return {status: "unsupported", error: describeFormatConversionPlanDiagnostic(plan) ?? plan.diagnostic?.message ?? "Outcome library generation is unavailable.", plan};
            }
            const preflightToken = String(this.nextPreflightToken++);
            let managedBlueprint: ManagedBlueprintSourceBinding | undefined;
            try {
                managedBlueprint = this.captureManagedBlueprintBinding(plan);
            } catch (error) {
                return {
                    status: "load-error",
                    error: error instanceof Error ? error.message : String(error),
                    plan,
                };
            }
            const retainThisGame = retainGameForGeneration && plan.source.kind === "blueprint";
            this.preflightSnapshots.set(preflightToken, {
                binding: {
                    requestKey: generationRequestKey(request), gameId: game.getInfo().id, gameVersion: game.getInfo().version,
                    ...(resolvedConfigHash === undefined ? {} : {configHash: resolvedConfigHash}), destination: boundDestination,
                    requiresBounded: preparedRequest.preflight.requiresSampledOptIn,
                },
                plan,
                allowsExistingBundleUpdate: existingBundle.allowed,
                ...(managedBlueprint === undefined ? {} : {managedBlueprint}),
                ...(retainThisGame ? {validatedGame: game} : {}),
            });
            retainedGame = retainThisGame;
            return {
                status: "ok",
                game: game.getInfo(),
                reelsNumber: estimate.reelsNumber,
                reelsSymbolsNumber: estimate.reelsSymbolsNumber,
                reelSizes: estimate.reelSizes,
                totalOutcomeSpaceSize: formatBigIntSafely(estimate.totalOutcomeSpaceSize),
                maxOutcomeSpaceSize: formatBigIntSafely(preparedRequest.preflight.maxExactOutcomeSpaceSize),
                strategy: preparedRequest.preflight.strategy,
                requiresBounded: preparedRequest.preflight.requiresSampledOptIn,
                oneClickExactEligible: !preparedRequest.preflight.requiresSampledOptIn &&
                    estimate.totalOutcomeSpaceSize <= STUDIO_ONE_CLICK_EXACT_MAX_RAW_COMBINATIONS,
                oneClickExactLimit: formatBigIntSafely(STUDIO_ONE_CLICK_EXACT_MAX_RAW_COMBINATIONS),
                expectedRawWork: formatBigIntSafely(preparedRequest.preflight.expectedRawWork),
                warnings: preparedRequest.preflight.warnings,
                estimatedDuration: {
                    rawEnumeration: estimateOutcomeGenerationDuration(estimate.totalOutcomeSpaceSize),
                    fullBuild: estimateFullOutcomeBuildDuration(estimate.totalOutcomeSpaceSize),
                    note: "Planning estimate at the CLI preflight rates (2,000 raw combinations/s, then 400 full outcomes/s). Actual speed depends on the model and machine; progress and a measured ETA replace this once enough work has run.",
                },
                // Raw combination cardinality proves neither the number of
                // deduplicated outcomes nor their serialized artifact size.
                // Do not turn it into a host-dependent time/space promise.
                operationalEstimates: {
                    recordCount: "unknown",
                    outputSize: "unknown",
                    memoryRisk: "unknown",
                    diskRisk: "unknown",
                    likelyDuration: "unknown",
                },
                ...(preparedRequest.preflight.sample === undefined ? {} : {sampleSize: formatBigIntSafely(preparedRequest.preflight.sample.sampleSize), seed: preparedRequest.preflight.sample.seed}),
                plan,
                defaults: {
                    compatibilityVersion: OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_VERSION,
                    maxExactOutcomeSpaceSize: formatBigIntSafely(DEFAULT_MAX_EXACT_OUTCOME_SPACE_SIZE),
                    cappedSample: {
                        sampleSize: formatBigIntSafely(DEFAULT_CAPPED_OUTCOME_LIBRARY_SAMPLE_SIZE),
                        seed: DEFAULT_CAPPED_OUTCOME_LIBRARY_SEED,
                    },
                },
                preflightToken,
            };
        } finally {
            if (!retainedGame) await loadedGame?.release();
        }
    }

    /**
     * Recreates a preflight only after proving that the persisted request still
     * describes the same source, configuration, strategy and destination. A
     * checkpoint never trusts an expired process-local token after restart.
     */
    public async rebindCheckpointRequest(
        projectRoot: string,
        request: ValidatedOutcomeLibraryGenerateRequest,
        binding: StudioOutcomeLibraryPreflightBinding,
    ): Promise<{readonly request: ValidatedOutcomeLibraryGenerateRequest} | {readonly result: Exclude<StudioOutcomeLibraryGenerateResultView, {status: "ok"} | {status: "cancelled"} | {status: "invalid"} | {status: "generation-error"}>}> {
        if (generationRequestKey(request) !== binding.requestKey) {
            return {result: {status: "conflict", error: "The saved checkpoint request identity no longer matches its fixed link.", plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")}};
        }
        const preflight = await this.estimate(projectRoot, request);
        if (preflight.status !== "ok") {
            // A persisted checkpoint was created from an already validated
            // request, so a newly invalid transport shape is necessarily a
            // binding drift rather than a new client-side validation prompt.
            if (preflight.status === "invalid" || preflight.status === "generation-error") {
                return {result: {status: "conflict", error: preflight.error, plan: preflight.plan ?? createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")}};
            }
            return {result: {...preflight, plan: preflight.plan ?? createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")}};
        }
        const current = this.preflightSnapshots.get(preflight.preflightToken)?.binding;
        if (current === undefined || current.requestKey !== binding.requestKey || current.gameId !== binding.gameId || current.gameVersion !== binding.gameVersion || current.configHash !== binding.configHash || current.destination !== binding.destination) {
            return {result: {status: "conflict", error: "The source, configuration, destination, or generation strategy changed since this checkpoint was created. Refresh the project and start a new generation.", plan: preflight.plan}};
        }
        return {request: {...request, preflightToken: preflight.preflightToken}};
    }

    /** Snapshot a live preflight token before a cancellation checkpoint is persisted. */
    public getPreflightBinding(token: string | undefined): StudioOutcomeLibraryPreflightBinding | undefined {
        return token === undefined ? undefined : this.preflightSnapshots.get(token)?.binding;
    }

    /**
     * Revalidates a supplied preflight at the HTTP launch boundary.  A job is
     * deliberately not the first consumer of this check: otherwise a stale
     * browser request is observable as a queued job before it is rejected by
     * generate(). Package sources are re-estimated here; a managed Blueprint
     * token instead rebinds its canonical file/configuration/input snapshot
     * without re-running directory recognition.
     */
    public async validatePreflightBinding(
        projectRoot: string,
        request: ValidatedOutcomeLibraryGenerateRequest,
        binding: StudioOutcomeLibraryPreflightBinding,
    ): Promise<string | undefined> {
        if (generationRequestKey(request) !== binding.requestKey) {
            return "The generation request no longer matches the fixed check. Refresh the displayed check before generating.";
        }
        const snapshot = request.preflightToken === undefined ? undefined : this.preflightSnapshots.get(request.preflightToken);
        // A managed Blueprint preflight already holds the canonical source
        // identity. Re-resolving it through the planner here adds a third
        // directory-recognition probe between the refreshed visible preflight
        // and the token-bound job. Rebind the canonical file directly instead.
        if (snapshot?.plan.source.kind === "blueprint") {
            if (
                snapshot.binding.requestKey !== binding.requestKey ||
                snapshot.binding.gameId !== binding.gameId ||
                snapshot.binding.gameVersion !== binding.gameVersion ||
                snapshot.binding.configHash !== binding.configHash ||
                snapshot.binding.destination !== binding.destination ||
                snapshot.binding.requiresBounded !== binding.requiresBounded
            ) {
                return "The source, configuration, destination, or generation settings changed after the check. Refresh the displayed check before generating.";
            }
            try {
                const loaded = await this.loadBoundManagedBlueprint(snapshot);
                const game = loaded.game;
                try {
                    const preparedRequest = prepareOutcomeLibraryGeneration(this.createDomainRequest(
                        game,
                        request,
                        request.outDir ?? this.preflightDestinationSyntax(projectRoot, snapshot.binding.destination),
                        projectRoot,
                    ));
                    if (
                        game.getInfo().id !== binding.gameId ||
                        game.getInfo().version !== binding.gameVersion ||
                        game.getConfigHash?.() !== binding.configHash ||
                        preparedRequest.preflight.destination?.path !== binding.destination ||
                        preparedRequest.preflight.requiresSampledOptIn !== binding.requiresBounded
                    ) {
                        return "The source, configuration, destination, or generation settings changed after the check. Refresh the displayed check before generating.";
                    }
                    return undefined;
                } finally {
                    await loaded.release().catch(() => undefined);
                }
            } catch {
                return "The source, configuration, destination, or generation settings changed after the check. Refresh the displayed check before generating.";
            }
        }
        const preflight = await this.estimate(projectRoot, request);
        if (preflight.status !== "ok") {
            return "The source, configuration, destination, or generation settings changed after the check. Refresh the displayed check before generating.";
        }
        const current = this.preflightSnapshots.get(preflight.preflightToken)?.binding;
        if (
            current === undefined ||
            current.requestKey !== binding.requestKey ||
            current.gameId !== binding.gameId ||
            current.gameVersion !== binding.gameVersion ||
            current.configHash !== binding.configHash ||
            current.destination !== binding.destination ||
            current.requiresBounded !== binding.requiresBounded
        ) {
            return "The source, configuration, destination, or generation settings changed after the check. Refresh the displayed check before generating.";
        }
        return undefined;
    }

    // Drives generateExactWeightedOutcomeLibrary -- the exact same "core, reusable public generator" (see
    // its own doc comment) "pokie outcomelibrary generate" calls -- then immediately persists the result
    // into the project's own conventional outcome-library bundle via OutcomeLibraryFolderWriter, the same
    // writer "pokie outcomelibrary build" uses. Every other mode already in that bundle is preserved (see
    // this class's own doc comment); only "request.mode ?? 'base'" is (re)computed.
    public async generate(
        projectRoot: string,
        request: ValidatedOutcomeLibraryGenerateRequest,
        onLifecycleStage?: (stage: StudioOutcomeLibraryGenerationLifecycleStage) => void,
        onPostEnumerationProgress?: (emittedOutcomes: bigint) => void,
        onBundleProgress?: (progress: OutcomeLibraryFolderWriteProgress) => void,
    ): Promise<StudioOutcomeLibraryGenerateResultView> {
        // Generation can report post-enumeration work in multiple internal
        // chunks. Studio's public lifecycle is deliberately coarser: advance
        // once through each real phase and never let a retained stream or a
        // later partition move the visible stage backwards.
        const lifecycleOrder: readonly StudioOutcomeLibraryGenerationLifecycleStage[] = [
            "generation", "finalization", "writing", "analyzing", "building-index", "validation", "publication",
        ];
        let lifecycleIndex = -1;
        const emitLifecycleStage = (stage: StudioOutcomeLibraryGenerationLifecycleStage): void => {
            const nextIndex = lifecycleOrder.indexOf(stage === "serialization" ? "building-index" : stage);
            if (nextIndex > lifecycleIndex) {
                lifecycleIndex = nextIndex;
                onLifecycleStage?.(stage);
            }
        };
        // HTTP callers always supply the snapshot they just displayed, but
        // retained in-process callers need the same immutable source binding.
        // In particular, a managed Blueprint must not be re-recognized after
        // runtime preparation, when materializer cleanup can make a separate
        // directory probe transiently unavailable.
        if (request.preflightToken === undefined) {
            const preflight = await this.estimate(projectRoot, request, true);
            if (preflight.status !== "ok") return this.preflightFailureResult(projectRoot, preflight);
            if (preflight.plan.source.kind === "blueprint") {
                return this.generate(projectRoot, {...request, preflightToken: preflight.preflightToken});
            }
        }
        const wasmDiagnostic = this.wasmBoundaryDiagnostic(projectRoot);
        if (wasmDiagnostic !== undefined) {
            return {status: "load-error", error: wasmDiagnostic, plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
        }
        let outDirRelative: string;
        // Set after domain preparation below: a runtime package with an
        // omitted mode has a declared default which may be `ante`, not base.
        let modeName = "base";
        // The requested bundle directory is part of the prepared decision, not a
        // writer-local default.  In particular this keeps an occupied or aliased
        // destination from being silently treated as a mode-update after a preview
        // described a different publication.
        // Prepare once before asking the artifact planner to select a writer.
        // In particular, legacy `bounded` means “sample only above the cap”, so
        // a small bounded request is an exact plan and must not acquire sampled
        // provenance just because it arrived through Studio.
        const snapshot = request.preflightToken === undefined ? undefined : this.preflightSnapshots.get(request.preflightToken);
        if (request.preflightToken !== undefined && snapshot === undefined) return {status: "conflict", error: "The displayed generation check has expired. Refresh it before generating.", plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
        let game: PokieGame;
        let ownsGameLease = false;
        let releaseGame: (() => Promise<void>) | undefined;
        let retainedPreflightToken: string | undefined;
        let domainRequest: OutcomeLibraryGenerationRequest;
        let preparedRequest;
        try {
            if (snapshot?.plan.source.kind === "blueprint") {
                if (snapshot.validatedGame === undefined) {
                    const loaded = await this.loadBoundManagedBlueprint(snapshot);
                    game = loaded.game;
                    releaseGame = loaded.release;
                    ownsGameLease = true;
                } else {
                    game = this.rebindManagedBlueprintRuntime(snapshot);
                    retainedPreflightToken = request.preflightToken;
                }
            } else {
                game = await this.loadGame(this.runtimeSourcePath(projectRoot));
                releaseGame = () => releasePokieGame(game);
                ownsGameLease = true;
            }
        } catch (error) {
            await this.releasePreflightGame(retainedPreflightToken);
            return {status: "load-error", error: error instanceof Error ? error.message : String(error), plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
        }
        try {
            // A preflight may have chosen a per-game sibling because the conventional directory already
            // belongs to another design. Keep that exact destination on start/resume; falling back to the
            // conventional default here made every such token look like destination drift and return 409.
            outDirRelative = request.outDir ?? (snapshot === undefined
                ? await this.defaultBundleDirectory(projectRoot, game.getInfo().id)
                : this.preflightDestinationSyntax(projectRoot, snapshot.binding.destination));
            try {
                domainRequest = this.createDomainRequest(game, request, outDirRelative, projectRoot);
                domainRequest = {
                    ...domainRequest,
                    onPostEnumeration: () => emitLifecycleStage("finalization"),
                    ...(onPostEnumerationProgress === undefined ? {} : {onPostEnumerationProgress}),
                };
                preparedRequest = prepareOutcomeLibraryGeneration(domainRequest);
                modeName = preparedRequest.mode ?? "base";
            } catch (error) {
                const unresolvedPlan = createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary");
                if (error instanceof WeightedOutcomeLibraryGenerationError && error.getCode() === "weighted-outcome-library-generation-configuration-conflict") {
                    return {status: "conflict", error: error.message, plan: unresolvedPlan};
                }
                if (error instanceof WeightedOutcomeLibraryGenerationError && error.getCode() === "weighted-outcome-library-generation-destination-conflict") {
                    return {status: "conflict", error: error.message, plan: unresolvedPlan};
                }
                if (error instanceof WeightedOutcomeLibraryGenerationError && error.getCode() === "weighted-outcome-library-generation-unsupported") {
                    return {status: "unsupported", error: error.message, plan: unresolvedPlan};
                }
                return {status: "generation-error", code: error instanceof WeightedOutcomeLibraryGenerationError ? error.getCode() : "weighted-outcome-library-generation-invalid-request", error: error instanceof Error ? error.message : String(error), plan: unresolvedPlan};
            }
            const binding = snapshot?.binding;
            const loadedConfigHash = game.getConfigHash?.();
            if (binding !== undefined && (binding.requestKey !== generationRequestKey(request) || binding.destination !== preparedRequest.preflight.destination?.path || binding.gameId !== game.getInfo().id || binding.gameVersion !== game.getInfo().version || binding.configHash !== loadedConfigHash)) {
                return {status: "conflict", error: "The source, configuration, destination, or generation settings changed after the check. Refresh the displayed check before generating.", plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
            }
            const requestedGeneration = requestedGenerationFor(preparedRequest.preflight);
            const boundDestination = preparedRequest.preflight.destination?.path;
            if (boundDestination === undefined) {
                return {status: "load-error", error: "The prepared Outcome Library request has no publication destination.", plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
            }
            // A successful preflight has already resolved and bound the exact
            // managed Blueprint source. Reuse that plan for this token after the
            // runtime identity check above; direct/no-token and package callers
            // retain the ordinary fresh planner lookup. This prevents a cancelled
            // Blueprint job's cleanup from turning an unchanged retry into an
            // unrecognized-source failure without weakening package byte-drift
            // detection at the execution boundary.
            const tokenBoundBlueprintPlan = snapshot?.plan.source.kind === "blueprint" ? snapshot.plan : undefined;
            // The token's publication authority is established at preflight.
            // Do not inspect a directory introduced afterwards: it is
            // caller-owned until a fresh preflight proves otherwise.
            const existingBundle = tokenBoundBlueprintPlan === undefined
                ? await this.existingBundleUpdate(boundDestination, modeName)
                : {allowed: snapshot?.allowsExistingBundleUpdate === true};
            if (existingBundle.error !== undefined) {
                return {status: "conflict", error: existingBundle.error, plan: createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary")};
            }
            const plan = tokenBoundBlueprintPlan ?? await this.planning.prepare(projectRoot, "outcomeLibrary", boundDestination, {
                ...requestedGeneration,
                allowManagedOutcomeWithinSource: true,
                allowVerifiedOutcomeBundleUpdate: existingBundle.allowed,
            });
            if (plan.status === "conflict") {
                return {status: "conflict", error: plan.diagnostic?.message ?? "Outcome library generation has a destination conflict.", plan};
            }
            if (plan.status === "unavailable") {
                return {status: "unsupported", error: describeFormatConversionPlanDiagnostic(plan) ?? plan.diagnostic?.message ?? "Outcome library generation is unavailable.", plan};
            }
            // Studio addresses a managed project by its directory, while the
            // conversion planner correctly binds that project's editable source
            // as `blueprint.json`.  Compare a token-bound Blueprint plan against
            // its canonical source identity, not the enclosing dashboard path;
            // otherwise every lifecycle phase can falsely report source drift
            // before cancellation or a refreshed retry reaches generation.
            const planSourcePath = tokenBoundBlueprintPlan?.source.canonicalLocation ?? projectRoot;
            const planDrift = describePreparedBuildPlanDrift(
                plan,
                planSourcePath,
                "outcomeLibrary",
                boundDestination,
                requestedGeneration.generationSemantics,
                preparedRequest.preflight.sample?.sampleSize,
                preparedRequest.preflight.sample?.seed,
            );
            if (planDrift !== undefined) {
                return {status: "load-error", error: planDrift, plan};
            }
            emitLifecycleStage("generation");
        type PreparedGenerationRead =
            | {readonly status: "terminal"; readonly view: StudioOutcomeLibraryGenerateResultView}
            | {
                readonly status: "ready";
                readonly modes: readonly OutcomeLibraryFolderModeInput<string>[];
                readonly indexModeOrder: readonly string[];
                readonly libraryId: string;
                readonly generator?: GenerateExactWeightedOutcomeLibraryResult["diagnostics"];
                readonly getGenerator?: () => GenerateExactWeightedOutcomeLibraryResult["diagnostics"] | undefined;
            };
        // Studio may intentionally regenerate a mode in an existing canonical
        // bundle. A destination absent when this read began, however, remains
        // caller-owned if it appears before the writer's final swap.
        let destinationExistedWhenRead = false;
        // Bind retained-mode reading to the exact directory revision that may
        // later be atomically replaced.  Capturing this before read() prevents
        // a concurrent sibling-mode writer from authorising an old `[base]`
        // input over its newer `[base, ante]` publication.
        let destinationOwnershipAtRead: ReturnType<typeof capturePublishDirectoryOwnership> | undefined;
        const assertDestinationAvailable = async () => {
            // The token retains the managed Blueprint source identity, but
            // publication must still re-check its physical output:
            // OutcomeLibraryFolderWriter atomically replaces an existing
            // directory. Use the registry's direct source-alias/missing-or-
            // empty guard here rather than re-planning, so a cancelled retry
            // does not depend on transient source recognition while a late
            // caller-owned destination remains protected.
            if (tokenBoundBlueprintPlan !== undefined) {
                if (snapshot?.allowsExistingBundleUpdate === true) {
                    const currentBundle = await this.existingBundleUpdate(boundDestination, modeName);
                    if (currentBundle.error !== undefined) throw new Error(currentBundle.error);
                    if (currentBundle.allowed) return;
                }
                assertPreparedOutputDestinationAvailable(
                    tokenBoundBlueprintPlan.source.canonicalLocation,
                    boundDestination,
                    "directory",
                );
                return;
            }
            if (!destinationExistedWhenRead && fs.existsSync(boundDestination)) {
                throw new Error(`The Outcome Library destination "${boundDestination}" was claimed after generation began.`);
            }
            const currentBundle = await this.existingBundleUpdate(boundDestination, modeName);
            if (currentBundle.error !== undefined) throw new Error(currentBundle.error);
            const current = await this.planning.prepare(projectRoot, "outcomeLibrary", boundDestination, {
                ...requestedGeneration,
                allowManagedOutcomeWithinSource: true,
                allowVerifiedOutcomeBundleUpdate: currentBundle.allowed,
            });
            if (current.status === "planned") {
                return;
            }
            throw new Error(current.diagnostic?.message ?? "The Outcome Library destination is unavailable.");
        };
        try {
            const execution = await this.planner.executeConversionPlan(plan, {
                // Rebind a managed Blueprint's canonical file before both the
                // generation read and durable publication. This intentionally
                // avoids a planner re-probe, which can transiently fail during
                // cancellation cleanup even when the immutable source is sound.
                currentSource: async () => {
                    if (tokenBoundBlueprintPlan !== undefined && snapshot !== undefined) {
                        // `game` is the already-owned execution runtime.  Do
                        // not load a second validation-only snapshot here: it
                        // would have no consumer to release it. The immutable
                        // binding check is the same one a fresh load performs.
                        this.assertManagedBlueprintBinding(snapshot, game);
                        return tokenBoundBlueprintPlan.source;
                    }
                    const currentBundle = await this.existingBundleUpdate(boundDestination, modeName);
                    if (currentBundle.error !== undefined) throw new Error(currentBundle.error);
                    return (await this.planning.prepare(projectRoot, "outcomeLibrary", boundDestination, {
                        ...requestedGeneration,
                        allowManagedOutcomeWithinSource: true,
                        allowVerifiedOutcomeBundleUpdate: currentBundle.allowed,
                    })).source;
                },
                read: async (): Promise<PreparedGenerationRead> => {
                    destinationOwnershipAtRead = capturePublishDirectoryOwnership(boundDestination);
                    destinationExistedWhenRead = this.directoryExists(boundDestination);
                    const reuse = plan.steps.find((step) => step.kind === "reuseManagedOutcomeLibrary");
                    if (reuse !== undefined) {
                        const sourceDir = reuse.output.canonicalLocation;
                        if (sourceDir === undefined) return {status: "terminal", view: {status: "load-error", error: "The prepared reusable Outcome Library has no fixed location. Refresh the preview and retry.", plan}};
                        try {
                            const sourceManifest = await this.bundleReader.readIndex(sourceDir);
                            const sourceMode = sourceManifest.modes.find((entry) => entry.modeName === modeName);
                            if (sourceMode?.generator === undefined) return {status: "terminal", view: {status: "load-error", error: `The prepared reusable Outcome Library does not contain generated provenance for mode "${modeName}". Regenerate that mode before reusing it.`, plan}};
                            const modes: OutcomeLibraryFolderModeInput<string>[] = [];
                            for (const entry of sourceManifest.modes) {
                                const index = await this.bundleReader.readModeIndex(sourceDir, entry.modeName);
                                modes.push({
                                    modeName: entry.modeName,
                                    libraryId: index.libraryId,
                                    schemaVersion: index.librarySchemaVersion,
                                    outcomes: this.bundleReader.iterateModeOutcomes(sourceDir, entry.modeName),
                                    ...(entry.generator === undefined ? {} : {generator: entry.generator}),
                                });
                            }
                            return {status: "ready", modes, indexModeOrder: sourceManifest.modes.map((entry) => entry.modeName), libraryId: sourceMode.libraryId, generator: sourceMode.generator};
                        } catch (error) {
                            return {status: "terminal", view: {status: "load-error", error: `Could not reopen the prepared reusable Outcome Library at "${sourceDir}": ${error instanceof Error ? error.message : String(error)}`, plan}};
                        }
                    }
                    if (!plan.steps.some((step) => step.kind === "generateOutcomeLibrary")) {
                        return {status: "terminal", view: {status: "load-error", error: "The prepared conversion has no executable Outcome Library generation or reuse step. Refresh the preview and retry.", plan}};
                    }
                    const libraryId = domainRequest.libraryId;
                    const useSmallInMemoryExact = this.generateLibrary === generateWeightedOutcomeLibrary &&
                        preparedRequest.preflight.strategy === "exact" &&
                        preparedRequest.preflight.estimate.totalOutcomeSpaceSize <= MAX_IN_MEMORY_EXACT_OUTCOME_SPACE_SIZE;
                    try {
                        const otherModes = await this.readOtherModes(boundDestination, modeName);
                        if (otherModes.status === "error") return {status: "terminal", view: {status: "load-error", error: otherModes.message, plan}};
                        if (this.generateLibrary !== generateWeightedOutcomeLibrary || useSmallInMemoryExact) {
                            const generated = await this.generateLibrary(domainRequest);
                            return {
                                status: "ready",
                                // The generated source must be consumed before retained
                                // modes. Its first pull completes enumeration/finalization;
                                // placing a retained stream first would visibly start writing
                                // before that source can announce its real finalization.
                                modes: [{modeName, libraryId, schemaVersion: generated.library.schemaVersion, outcomes: generated.library.outcomes, generator: generated.diagnostics}, ...otherModes.modes],
                                indexModeOrder: otherModes.indexModeOrder,
                                libraryId,
                                generator: generated.diagnostics,
                            };
                        }
                        const generated = generateStreamingWeightedOutcomeLibrary(domainRequest);
                        return {
                            status: "ready",
                            modes: [{
                                modeName,
                                libraryId,
                                outcomes: generated.outcomes,
                                getGenerator: generated.getDiagnostics,
                            }, ...otherModes.modes],
                            indexModeOrder: otherModes.indexModeOrder,
                            libraryId,
                            getGenerator: generated.getDiagnostics,
                        };
                    } catch (error) {
                        if (error instanceof WeightedOutcomeLibraryGenerationCancelledError) {
                            const resumable = preparedRequest.preflight.strategy === "exact" && !error.checkpoint.restartRequired;
                            return {status: "terminal", view: {
                                status: "cancelled",
                                processedRawIndex: error.processedRawIndex,
                                progressTotal: error.progressTotal,
                                ...(resumable ? {checkpoint: error.checkpoint} : {}),
                                recovery: resumable
                                    ? "Generation was cancelled before publication. Resume this exact checkpoint while the game configuration is unchanged."
                                    : "Generation was cancelled safely before publication. Retry the same request from the beginning.",
                                plan,
                            }};
                        }
                        if (error instanceof WeightedOutcomeLibraryGenerationError) {
                            return {status: "terminal", view: error.getCode() === "weighted-outcome-library-generation-unsupported"
                                ? {status: "unsupported", error: error.message, plan}
                                : {status: "generation-error", code: error.getCode(), error: error.message, plan}};
                        }
                        throw error;
                    }
                },
                canPublish: (read) => read.status === "ready",
                assertDestinationAvailable,
                publish: (read) => {
                    if (read.status !== "ready") throw new Error("The prepared Outcome Library generation was not publishable.");
                    return this.writer.writeToDirectory(read.modes, boundDestination, {
                        signal: request.signal,
                        onLifecycleStage: emitLifecycleStage,
                        onProgress: onBundleProgress,
                        indexModeOrder: read.indexModeOrder,
                        // The planner invokes this policy before publication;
                        // retain that exact async policy for the writer's final
                        // atomic replacement after streaming staging.
                        assertDestinationAvailable,
                        ...(destinationOwnershipAtRead === undefined ? {} : {expectedDestinationOwnership: destinationOwnershipAtRead}),
                    });
                },
                register: (writeResult) => {
                    if (writeResult.index !== undefined && !writeResult.issues.some((issue) => issue.severity === "error")) this.recordDiscoveredBundleDir(projectRoot, outDirRelative);
                },
            });
            if (!execution.published) return execution.read.status === "terminal" ? execution.read.view : {status: "load-error", error: "The prepared Outcome Library generation was not publishable.", plan};
            const writeResult = execution.publication!;
            const errors = writeResult.issues.filter((issue) => issue.severity === "error");
            if (errors.length > 0 || writeResult.index === undefined) {
                return {status: "invalid", errors, warnings: writeResult.issues.filter((issue) => issue.severity !== "error"), plan};
            }

            const modeEntry = writeResult.index.modes.find((entry) => entry.modeName === modeName);
            if (modeEntry === undefined) {
            // Guaranteed present by the writer whenever it returns a manifest at all (one entry per input
            // mode that didn't itself error) -- reachable only if the writer's own contract changes.
                return {status: "load-error", error: `The bundle write to "${outDirRelative}" did not report mode "${modeName}".`, plan};
            }

            const read = execution.read;
            if (read.status !== "ready") return {status: "load-error", error: "The prepared Outcome Library generation lost its publishable source.", plan};
            const generator = read.generator ?? read.getGenerator?.();
            if (generator === undefined) return {status: "load-error", error: "The generated Outcome Library completed without origin diagnostics.", plan};
            const coverage = generator.strategy === "exact" ? 1 : toNumberApprox(generator.sampledRawCount) / toNumberApprox(generator.totalOutcomeSpaceSize);

            return {
                status: "ok",
                libraryDir: outDirRelative,
                resolvedBundleDir: boundDestination,
                files: writeResult.files,
                byteSize: writeResult.files.reduce((total, file) => total + fs.statSync(path.join(boundDestination, file)).size, 0),
                warnings: writeResult.issues,
                mode: {
                    modeName,
                    libraryId: modeEntry.libraryId,
                    hash: modeEntry.libraryHash,
                    outcomeCount: modeEntry.outcomeCount,
                    totalWeight: modeEntry.totalWeight,
                    rtp: modeEntry.analysis.rtp,
                },
                generator,
                coverage,
                selector: {kind: "folder", libraryDir: outDirRelative, modeName},
                plan,
            };
        } catch (error) {
            // A streaming generator is consumed inside the writer rather than
            // in read(). Preserve Studio's established action-local outcome
            // for generator failures at that later boundary.
            if (error instanceof WeightedOutcomeLibraryGenerationCancelledError) {
                // Streaming publication uses disposable disk partitions.  A
                // cancellation checkpoint marked restartRequired is progress
                // reporting only, not a token Studio may persist and offer
                // for resume after its staging has been removed.
                const resumable = preparedRequest.preflight.strategy === "exact" && !error.checkpoint.restartRequired;
                return {
                    status: "cancelled",
                    processedRawIndex: error.processedRawIndex,
                    progressTotal: error.progressTotal,
                    ...(resumable ? {checkpoint: error.checkpoint} : {}),
                    recovery: resumable
                        ? "Generation was cancelled before publication. Resume this exact checkpoint while the game configuration is unchanged."
                        : "Generation was cancelled before publication. No partial bundle was published; retry the same request from the beginning.",
                    plan,
                };
            }
            if (error instanceof OutcomeLibraryFolderWriteCancelledError) {
                return {
                    status: "cancelled",
                    processedRawIndex: BigInt(0),
                    progressTotal: preparedRequest.preflight.estimate.totalOutcomeSpaceSize,
                    recovery: "Publication was cancelled before the bundle could be atomically replaced. Retry the same prepared request.",
                    plan,
                };
            }
            if (error instanceof WeightedOutcomeLibraryGenerationError) {
                return error.getCode() === "weighted-outcome-library-generation-unsupported"
                    ? {status: "unsupported", error: error.message, plan}
                    : {status: "generation-error", code: error.getCode(), error: error.message, plan};
            }
            return {status: "load-error", error: error instanceof Error ? error.message : String(error), plan};
        }
        } finally {
            if (ownsGameLease) await (releaseGame ?? (() => releasePokieGame(game)))().catch(() => undefined);
            await this.releasePreflightGame(retainedPreflightToken);
        }
    }

    // The Registry's own "does a compatible library already exist for this build?" check -- see
    // StudioOutcomeLibraryRegistryView's own doc comment for what "compatible"/"stale"/"wrong"/"missing"
    // mean here. Never limited to the conventional DEFAULT_BUNDLE_DIR: every bundle directory generate()
    // has ever written to for this project, DEFAULT_BUNDLE_DIR included, is read (see
    // discoverBundleDirs's own doc comment) -- persisted on disk, so this keeps finding a caller-chosen
    // outDir's library even from a brand-new StudioOutcomeLibraryGenerateService/Studio server process, not
    // only the one that generated it. For each mode name encountered anywhere, only the most recently
    // generated occurrence of it is kept -- so a mode regenerated into a fresh caller-chosen outDir is
    // reported from there, while a different mode still sitting untouched in an earlier bundle dir keeps
    // being reported from that one.
    public async registry(projectRoot: string): Promise<StudioOutcomeLibraryRegistryView> {
        const wasmDiagnostic = this.wasmBoundaryDiagnostic(projectRoot);
        if (wasmDiagnostic !== undefined) return {status: "load-error", error: wasmDiagnostic};
        let game: PokieGame;
        let loadedGame: LoadedStudioGame;
        try {
            loadedGame = await this.loadGameForSource(projectRoot);
            game = loadedGame.game;
        } catch (error) {
            return {status: "load-error", error: error instanceof Error ? error.message : String(error)};
        }
        try {
            const currentGame = game.getInfo();

            const discovered: {libraryDir: string; manifest: OutcomeLibraryFolderIndex}[] = [];
            for (const libraryDir of this.discoverBundleDirs(projectRoot)) {
                const resolved = resolveProjectDirectory(projectRoot, libraryDir, this.realpath);
                if (resolved.status === "error") {
                    return {status: "load-error", error: resolved.message};
                }
                if (!this.directoryExists(resolved.resolvedPath)) {
                    continue;
                }

                let manifest: OutcomeLibraryFolderIndex;
                try {
                    manifest = await this.bundleReader.readIndex(resolved.resolvedPath);
                } catch (error) {
                    return {
                        status: "load-error",
                        error: `Could not read the outcome library bundle at "${libraryDir}": ${error instanceof Error ? error.message : String(error)}`,
                    };
                }
                discovered.push({libraryDir, manifest});
            }

            if (discovered.length === 0) {
                return {status: "ok", libraryDir: StudioOutcomeLibraryGenerateService.DEFAULT_BUNDLE_DIR, buildStatus: "missing"};
            }

            const currentConfigHash = game.getConfigHash?.();
            const classify = (manifest: OutcomeLibraryFolderIndex): "compatible" | "stale" | "wrong" => {
                if (manifest.game.id !== currentGame.id) {
                    return "wrong";
                }
                if (manifest.game.version !== currentGame.version || manifest.recordPokieVersion !== this.pokieVersion) {
                    return "stale";
                }
                // Game id/version are user-authored metadata and commonly stay unchanged while a
                // Blueprint's reels, pays, or mechanics change. A library without the current runtime's
                // exact configuration hash therefore cannot be presented as usable for this Project.
                if (currentConfigHash !== undefined && manifest.configHash !== currentConfigHash) {
                    return "stale";
                }
                return "compatible";
            };

        type ModeCandidate = {libraryDir: string; manifest: OutcomeLibraryFolderIndex; entry: OutcomeLibraryFolderIndex["modes"][number]};
        const latestByMode = new Map<string, ModeCandidate>();
        for (const {libraryDir, manifest} of discovered) {
            for (const entry of manifest.modes) {
                const generatedAt = entry.generator?.generatedAt ?? manifest.generatedAt;
                const existing = latestByMode.get(entry.modeName);
                if (existing === undefined || generatedAt > (existing.entry.generator?.generatedAt ?? existing.manifest.generatedAt)) {
                    latestByMode.set(entry.modeName, {libraryDir, manifest, entry});
                }
            }
        }

        // The top-level game/version/buildStatus snapshot mirrors whichever discovered bundle was itself
        // generated most recently overall -- the Registry panel's own badge/"compatible with the current
        // build" summary, while each mode's own buildStatus below (evaluated against its own source
        // bundle) is what actually drives per-mode correctness.
        const primary = discovered.reduce((latest, candidate) => (candidate.manifest.generatedAt > latest.manifest.generatedAt ? candidate : latest));

        return {
            status: "ok",
            libraryDir: primary.libraryDir,
            buildStatus: classify(primary.manifest),
            game: primary.manifest.game,
            currentGame,
            ...(primary.manifest.configHash !== undefined ? {configHash: primary.manifest.configHash} : {}),
            recordPokieVersion: primary.manifest.recordPokieVersion,
            currentPokieVersion: this.pokieVersion,
            generatedAt: primary.manifest.generatedAt,
            modes: Array.from(latestByMode.values()).map(({libraryDir, manifest, entry}) => ({
                modeName: entry.modeName,
                libraryId: entry.libraryId,
                libraryDir,
                buildStatus: classify(manifest),
                outcomeCount: entry.outcomeCount,
                totalWeight: entry.totalWeight,
                rtp: entry.analysis.rtp,
                hash: entry.libraryHash,
                ...(entry.generator !== undefined ? {strategy: entry.generator.strategy, generatedAt: entry.generator.generatedAt} : {}),
            })),
        };
        } finally {
            await loadedGame.release();
        }
    }

    /** Converts an implicit caller's failed server-owned preflight into the existing generation DTO. */
    private preflightFailureResult(
        projectRoot: string,
        preflight: Exclude<StudioOutcomeLibraryGenerateEstimateView, {status: "ok"}>,
    ): StudioOutcomeLibraryGenerateResultView {
        const plan = preflight.plan ?? createUnresolvedRuntimePlan(projectRoot, "outcomeLibrary");
        if (preflight.status === "unsupported") return {status: "unsupported", error: preflight.error, plan};
        if (preflight.status === "conflict") return {status: "conflict", error: preflight.error, plan};
        if (preflight.status === "generation-error") {
            return {status: "generation-error", code: preflight.code ?? "weighted-outcome-library-generation-invalid-request", error: preflight.error, plan};
        }
        if (preflight.status === "invalid") {
            return {status: "generation-error", code: "weighted-outcome-library-generation-invalid-request", error: preflight.error, plan};
        }
        return {status: "load-error", error: preflight.error, plan};
    }

    /**
     * Rebinds the physical managed Blueprint without asking the planner to
     * recognize the enclosing Studio directory again. Its preflight snapshot
     * retains physical identity and byte binding, so cancellation recovery
     * keeps canonical identity without accepting a changed source.
     */
    private captureManagedBlueprintBinding(plan: FormatConversionPlan): ManagedBlueprintSourceBinding | undefined {
        const source = plan.source;
        if (source.kind !== "blueprint" || source.canonicalLocation === undefined) return undefined;
        let physicalLocation: string;
        try {
            physicalLocation = this.realpath(source.canonicalLocation);
        } catch {
            throw new Error("The prepared managed Blueprint source is no longer available. Refresh the displayed check before generating.");
        }
        if (this.isDirectory(physicalLocation)) {
            throw new Error("The prepared managed Blueprint source is not a file. Refresh the displayed check before generating.");
        }
        return {
            canonicalLocation: source.canonicalLocation,
            physicalLocation,
            fileIdentity: this.managedBlueprintFileIdentity(source.canonicalLocation),
            inputBindingHash: computeBuildInputHash([source.canonicalLocation]),
        };
    }

    private assertManagedBlueprintBinding(snapshot: StudioOutcomeLibraryPreflightSnapshot, game: PokieGame): void {
        const source = snapshot.plan.source;
        const canonicalLocation = source.canonicalLocation;
        if (source.kind !== "blueprint" || canonicalLocation === undefined) {
            throw new Error("The prepared managed Blueprint source is no longer available. Refresh the displayed check before generating.");
        }
        let physicalLocation: string;
        try {
            physicalLocation = this.realpath(canonicalLocation);
        } catch {
            throw new Error("The managed Blueprint source changed or was deleted after the check. Refresh the displayed check before generating.");
        }
        if (this.isDirectory(physicalLocation)) {
            throw new Error("The managed Blueprint source was replaced after the check. Refresh the displayed check before generating.");
        }
        const managedBlueprint = snapshot.managedBlueprint;
        if (managedBlueprint !== undefined && (
            managedBlueprint.canonicalLocation !== canonicalLocation ||
            managedBlueprint.physicalLocation !== physicalLocation ||
            managedBlueprint.fileIdentity !== this.managedBlueprintFileIdentity(canonicalLocation)
        )) {
            throw new Error("The managed Blueprint source was replaced after the check. Refresh the displayed check before generating.");
        }
        const expectedInputBindingHash = managedBlueprint?.inputBindingHash ?? source.configurationProvenance?.inputBindingHash;
        if (expectedInputBindingHash !== undefined && computeBuildInputHash([canonicalLocation]) !== expectedInputBindingHash) {
            throw new Error("The managed Blueprint input changed after the check. Refresh the displayed check before generating.");
        }
        const manifest = game.getInfo();
        if (
            manifest.id !== snapshot.binding.gameId ||
            manifest.version !== snapshot.binding.gameVersion ||
            (snapshot.binding.configHash !== undefined && game.getConfigHash?.() !== snapshot.binding.configHash)
        ) {
            throw new Error("The managed Blueprint configuration changed after the check. Refresh the displayed check before generating.");
        }
    }

    private async loadBoundManagedBlueprint(snapshot: StudioOutcomeLibraryPreflightSnapshot): Promise<LoadedStudioGame> {
        const canonicalLocation = snapshot.plan.source.canonicalLocation;
        if (canonicalLocation === undefined) {
            throw new Error("The prepared managed Blueprint source is no longer available. Refresh the displayed check before generating.");
        }
        const authored = await this.tryLoadAuthoredBlueprintGame(canonicalLocation);
        if (authored !== undefined) {
            try {
                this.assertManagedBlueprintBinding(snapshot, authored.game);
                return authored;
            } catch (error) {
                await authored.release().catch(() => undefined);
                throw error;
            }
        }
        const game = await this.loadGame(canonicalLocation);
        try {
            this.assertManagedBlueprintBinding(snapshot, game);
            return {game, release: () => releasePokieGame(game)};
        } catch (error) {
            await releasePokieGame(game).catch(() => undefined);
            throw error;
        }
    }

    /**
     * Exact-math reads only need an executable authored game. Building and npm-installing a full
     * runtime package first adds tens of seconds for a small Blueprint (and repeats on every saved
     * design change), so a supported Blueprint is loaded directly into the same authored runtime the
     * draft/PAR analysis already uses. Anything outside that narrow forced-enumeration subset keeps
     * the materialized-package path and its established diagnostics.
     */
    private async loadGameForSource(projectRoot: string): Promise<LoadedStudioGame> {
        const sourcePath = this.runtimeSourcePath(projectRoot);
        const authored = await this.tryLoadAuthoredBlueprintGame(sourcePath);
        if (authored !== undefined) return authored;
        const game = await this.loadGame(sourcePath);
        return {game, release: () => releasePokieGame(game)};
    }

    private async tryLoadAuthoredBlueprintGame(sourcePath: string): Promise<LoadedStudioGame | undefined> {
        let project;
        try {
            project = await this.resolveProject.resolve(sourcePath, {readConfigurationProvenance: false});
        } catch {
            return undefined;
        }
        if (project?.type !== "blueprint") return undefined;
        let blueprint: GameBlueprint;
        try {
            blueprint = loadGameBlueprint(project.rootPath);
        } catch {
            return undefined;
        }
        if (!canUseAuthoredExactRuntime(blueprint)) return undefined;
        const game = this.loadAuthoredGame(blueprint);
        return {
            game,
            release: async () => {
                await game.release?.();
            },
        };
    }

    private rebindManagedBlueprintRuntime(snapshot: StudioOutcomeLibraryPreflightSnapshot): PokieGame {
        if (snapshot.validatedGame === undefined) {
            throw new Error("The prepared managed Blueprint runtime is no longer available. Refresh the displayed check before generating.");
        }
        this.assertManagedBlueprintBinding(snapshot, snapshot.validatedGame);
        return snapshot.validatedGame;
    }

    private managedBlueprintFileIdentity(filePath: string): string {
        try {
            const stats = fs.statSync(filePath);
            if (!stats.isFile()) throw new Error("not a file");
            return `${stats.dev}:${stats.ino}`;
        } catch {
            throw new Error("The managed Blueprint source changed or was deleted after the check. Refresh the displayed check before generating.");
        }
    }

    /**
     * A managed Studio Project can be opened either through its canonical
     * blueprint.json file or through its containing folder. The conversion
     * planner already normalizes the latter to blueprint.json; runtime loading
     * must use that same source identity instead of treating the folder like a
     * package. Otherwise a clean saved project can load in the dashboard yet
     * lose its recognized Blueprint provenance when Outcome Library preflight
     * or registry work starts.
     */
    private isFeaturelessBlueprintSource(projectRoot: string): boolean {
        try {
            const blueprint = loadGameBlueprint(this.runtimeSourcePath(projectRoot));
            return canUseAuthoredExactRuntime(blueprint) &&
                Object.keys(blueprint.mechanics ?? {}).length === 0 &&
                blueprint.reelStrips !== undefined &&
                blueprint.reelSequences === undefined &&
                blueprint.reelStripGeneration === undefined &&
                blueprint.symbolWeights === undefined;
        } catch {
            return false;
        }
    }

    private runtimeSourcePath(projectRoot: string): string {
        if (!this.isDirectory(projectRoot)) return projectRoot;
        const managedBlueprintPath = path.join(projectRoot, "blueprint.json");
        return this.directoryExists(managedBlueprintPath) && !this.isDirectory(managedBlueprintPath)
            ? managedBlueprintPath
            : projectRoot;
    }

    // Reconstructs every mode OTHER than `excludeModeName` already in the bundle at `resolvedOutDir`, as
    // fresh OutcomeLibraryFolderModeInput entries ready to hand straight back into writeToDirectory --
    // required because writeToDirectory always atomically replaces the whole directory with exactly the
    // modes it's given (see OutcomeLibraryFolderWriter's own doc comment), never merges. A directory that
    // doesn't exist yet simply has no other modes to preserve; a directory that exists but doesn't parse as
    // a valid bundle is left alone rather than silently clobbered.
    private async readOtherModes(resolvedOutDir: string, excludeModeName: string, deep = true): Promise<OtherModesResult> {
        if (!this.directoryExists(resolvedOutDir)) {
            return {status: "ok", modes: [], indexModeOrder: [excludeModeName]};
        }

        // First establish that this is a bundle at all.  A directory can appear
        // after a token preview because another caller owns the destination;
        // report that as the established destination conflict rather than
        // laundering a missing manifest through the retained-bundle validator.
        // Once a manifest is present, however, every validator failure is a
        // fail-closed retained-bundle failure.
        // Do this synchronous, physical check before handing the directory to
        // either reader.  `readIndex()` is a port (and therefore may be
        // supplied by an embedding), whereas destination ownership must not
        // vary with a reader implementation.  In particular a directory
        // claimed after a bound preflight is caller-owned data, not a corrupt
        // retained library merely because the canonical validator later sees
        // a missing manifest.
        const manifestPath = path.join(resolvedOutDir, "index.json");
        if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
            return {
                status: "error",
                message: `The Outcome Library destination "${resolvedOutDir}" already exists but is not a valid outcome library bundle, so it cannot be safely regenerated into.`,
            };
        }

        let manifest;
        try {
            manifest = await this.bundleReader.readIndex(resolvedOutDir);
        } catch (error) {
            return {
                status: "error",
                message: `"${resolvedOutDir}" already exists but is not a valid outcome library bundle, so it cannot be safely regenerated into: ${error instanceof Error ? error.message : String(error)}`,
            };
        }

        // Retained modes are source input, not a repair/import path. Reuse the
        // canonical manifest/index rules before planner authorization; the
        // actual retained read requests `deep`, validating the complete
        // original bundle before re-streaming any record. That catches a
        // self-consistent replacement index+JSONL pair whose manifest still
        // claims different provenance or math. Both paths stream files, so no
        // large library is materialized in memory.
        const issues = await this.validateExistingBundle(resolvedOutDir, deep);
        const errors = issues.filter((issue) => issue.severity === "error");
        if (errors.length > 0) {
            return {
                status: "error",
                message: `"${resolvedOutDir}" contains an invalid retained Outcome Library mode and cannot be regenerated: ${errors.map((issue) => `${issue.code}: ${issue.message}`).join("; ")}`,
            };
        }

        const modes: OutcomeLibraryFolderModeInput<string>[] = [];
        for (const entry of manifest.modes) {
            if (entry.modeName === excludeModeName) {
                continue;
            }
            const index = await this.bundleReader.readModeIndex(resolvedOutDir, entry.modeName);
            modes.push({
                modeName: entry.modeName,
                libraryId: index.libraryId,
                schemaVersion: index.librarySchemaVersion,
                outcomes: this.bundleReader.iterateModeOutcomes(resolvedOutDir, entry.modeName),
                ...(entry.generator !== undefined ? {generator: entry.generator} : {}),
            });
        }
        return {
            status: "ok",
            modes,
            // Replacing a mode retains its exact manifest position; adding a
            // new mode appends it just as the prior service composition did.
            indexModeOrder: manifest.modes.some((entry) => entry.modeName === excludeModeName)
                ? manifest.modes.map((entry) => entry.modeName)
                : [...manifest.modes.map((entry) => entry.modeName), excludeModeName],
        };
    }

    // The only overwrite-like Studio operation is an atomic replacement of a bundle which was
    // reopened successfully. Empty/missing directories retain ordinary planner availability;
    // non-bundle data, root symlinks and malformed mode indexes never gain publication authority.
    private async existingBundleUpdate(resolvedOutDir: string, excludeModeName: string): Promise<{readonly allowed: boolean; readonly error?: string}> {
        if (!this.directoryExists(resolvedOutDir)) return {allowed: false};
        try {
            if (!this.isDirectory(resolvedOutDir) || fs.lstatSync(resolvedOutDir).isSymbolicLink()) {
                return {allowed: false, error: `"${resolvedOutDir}" is not a regular managed Outcome Library directory.`};
            }
            if (fs.readdirSync(resolvedOutDir).length === 0) return {allowed: false};
        } catch (error) {
            return {allowed: false, error: `Could not inspect the Outcome Library destination "${resolvedOutDir}": ${error instanceof Error ? error.message : String(error)}`};
        }
        try {
            // Preflight needs canonical schema/manifest/index authorization,
            // but not a second full JSONL walk. The generation read below
            // performs the deep stream immediately before retained records are
            // handed to the writer and is bound to that same ownership token.
            const existing = await this.readOtherModes(resolvedOutDir, excludeModeName, false);
            return existing.status === "ok" ? {allowed: true} : {allowed: false, error: existing.message};
        } catch (error) {
            return {allowed: false, error: `"${resolvedOutDir}" has an unreadable Outcome Library mode index, so it cannot be safely regenerated: ${error instanceof Error ? error.message : String(error)}`};
        }
    }

    // The default bundle directory is shared by every design saved in one folder. Keep using the
    // conventional name when it is free or already belongs to this game, but give a second design its
    // own sibling (`outcomelibrary-<project>`) instead of silently overwriting the first design's exact
    // table. Legacy `outcomelibrary` bundles remain discoverable through registry().
    private async defaultBundleDirectory(projectRoot: string, gameId: string): Promise<string> {
        const base = StudioOutcomeLibraryGenerateService.DEFAULT_BUNDLE_DIR;
        const resolved = resolveProjectDirectory(projectRoot, base);
        if (resolved.status !== "ok") return base;
        try {
            if (!this.directoryExists(resolved.resolvedPath) || !this.isDirectory(resolved.resolvedPath)) return base;
            const entries = fs.readdirSync(resolved.resolvedPath);
            if (entries.length === 0) return base;
            const manifest = await this.bundleReader.readIndex(resolved.resolvedPath);
            if (manifest.game.id === gameId) return base;
        } catch {
            // An unreadable or unrelated directory is not ours to replace.
        }
        const slug = path.basename(path.resolve(projectRoot))
            .replace(/\.blueprint\.json$/i, "")
            .replace(/[^A-Za-z0-9._-]+/g, "-")
            .replace(/^[-.]+|[-.]+$/g, "");
        return `${base}-${slug.length > 0 ? slug : "project"}`;
    }

    // registry()'s own discovery set: DEFAULT_BUNDLE_DIR (always checked, generated into or not) plus
    // every project-relative outDir the persisted registry index (see REGISTRY_INDEX_RELATIVE_PATH) has
    // recorded a successful generate() into, for this project, across every Studio server process that has
    // ever run against it. Deduplicated; DEFAULT_BUNDLE_DIR sorts first when also present in the index.
    private discoverBundleDirs(projectRoot: string): string[] {
        return Array.from(new Set([StudioOutcomeLibraryGenerateService.DEFAULT_BUNDLE_DIR, ...this.readRegistryIndex(projectRoot)]));
    }

    // Reads the persisted list of project-relative bundle directories generate() has ever successfully
    // written to for this project. Deliberately fails open rather than surfacing a load-error: this index
    // is a discovery aid only, never the source of truth for what a bundle actually contains (registry()'s
    // own manifest read of each directory is), so a missing file (nothing generated into a custom outDir
    // yet, or an older bundle predating this index), a corrupt one, or a symlink escape under the project
    // root all simply fall back to reporting an empty list of *additional* dirs -- DEFAULT_BUNDLE_DIR
    // itself is always still checked directly by discoverBundleDirs. Each individual parsed entry is
    // likewise validated as a safe, project-contained, non-symlink-escaping *directory* (the same
    // containment check registry() itself applies before reading a directory, plus an actual on-disk
    // isDirectory() check -- fs.existsSync alone would also be true for a plain file) and silently dropped
    // if it isn't -- an entry hand-edited or corrupted into an absolute path, a ".."-style escape, a
    // symlink escape, a blank string (which resolves to the project root itself, an existing directory but
    // never a bundle), or a project-contained file must never be allowed to reach registry() and make it
    // report a load-error for the *entire* index, which would block discovery of every other, still-valid
    // entry alongside it.
    private readRegistryIndex(projectRoot: string): string[] {
        const resolved = resolveProjectDirectory(projectRoot, StudioOutcomeLibraryGenerateService.REGISTRY_INDEX_RELATIVE_PATH, this.realpath);
        if (resolved.status === "error" || !this.directoryExists(resolved.resolvedPath)) {
            return [];
        }
        try {
            const parsed: unknown = JSON.parse(this.readTextFile(resolved.resolvedPath));
            if (!Array.isArray(parsed)) {
                return [];
            }
            return parsed.filter((entry): entry is string => {
                if (typeof entry !== "string" || entry.trim().length === 0) {
                    return false;
                }
                const resolvedEntry = resolveProjectDirectory(projectRoot, entry, this.realpath);
                return resolvedEntry.status === "ok" && this.isDirectory(resolvedEntry.resolvedPath);
            });
        } catch {
            return [];
        }
    }

    // Persists `libraryDir` into the project-scoped registry index (creating it, and its parent directory,
    // on first use) so a later registry() call -- from this same service instance or a fresh one entirely,
    // e.g. after a Studio server restart -- still discovers it. Holds only directory names, never outcome
    // data itself (see REGISTRY_INDEX_RELATIVE_PATH's own doc comment), and is deliberately best-effort:
    // called after generate()'s own bundle write has already succeeded, so a failure to persist discovery
    // (a read-only project checkout, an unresolvable index path) must not turn that already-successful
    // generate() into a reported failure -- it only means this one library stays discoverable exclusively
    // from within the current process, same as before this index existed.
    private recordDiscoveredBundleDir(projectRoot: string, libraryDir: string): void {
        try {
            const resolved = resolveProjectDirectory(projectRoot, StudioOutcomeLibraryGenerateService.REGISTRY_INDEX_RELATIVE_PATH, this.realpath);
            if (resolved.status === "error") {
                return;
            }
            const existing = this.readRegistryIndex(projectRoot);
            if (existing.includes(libraryDir)) {
                return;
            }
            this.ensureDirectory(path.dirname(resolved.resolvedPath));
            this.writeTextFile(resolved.resolvedPath, JSON.stringify([...existing, libraryDir]));
        } catch {
            // Best-effort persistence -- see this method's own doc comment.
        }
    }

    /**
     * The only Studio-to-domain adapter.  It intentionally carries the
     * project-resolved destination and the caller's config assertion intact;
     * `prepareOutcomeLibraryGeneration` then resolves both into the immutable
     * request consumed by preflight and execution.
     */
    private async releasePreflightGame(token: string | undefined): Promise<void> {
        if (token === undefined) return;
        const snapshot = this.preflightSnapshots.get(token);
        if (snapshot?.validatedGame === undefined) return;
        this.preflightSnapshots.delete(token);
        await releasePokieGame(snapshot.validatedGame).catch(() => undefined);
    }

    /** Keep a token's absolute preflight destination project-relative when republishing it. */
    private preflightDestinationSyntax(projectRoot: string, destination: string): string {
        const relative = path.relative(this.projectStateRoot(projectRoot), destination);
        if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return destination;
        return relative;
    }

    private createDomainRequest(
        game: PokieGame,
        request: ValidatedOutcomeLibraryGenerateTransportRequest | ValidatedOutcomeLibraryGenerateRequest,
        destinationSyntax: string,
        projectRoot: string,
    ): OutcomeLibraryGenerationRequest {
        const manifest = game.getInfo();
        const modeIdentity = resolveOutcomeLibraryRuntimeModeIdentity(game, request.mode);
        const sample = resolveSample(request);
        // Transport requests deliberately cannot carry lifecycle capabilities.
        // Narrow before consulting the JobService-only recovery identity.
        const lifecycleRequest = "resumeFrom" in request || "recoveryAuthorityId" in request ? request : undefined;
        const recoveryAuthorityId = lifecycleRequest?.recoveryAuthorityId ?? lifecycleRequest?.resumeFrom?.recoveryAuthorityId ?? randomUUID();
        if (!(/^[0-9a-f-]{36}$/i).test(recoveryAuthorityId)) {
            throw new WeightedOutcomeLibraryGenerationError(
                "weighted-outcome-library-generation-checkpoint-mismatch",
                "The saved recovery source is invalid. Start a new generation.",
            );
        }
        const recoveryAuthority: ExactEnumerationRecoveryAuthority = issueExactEnumerationRecoveryAuthority(
            path.resolve(this.projectStateRoot(projectRoot), ".pokie", "outcome-library-recovery"),
            recoveryAuthorityId,
        );
        return {
            libraryId: request.libraryId ?? `${manifest.id}${modeIdentity.mode !== undefined ? `-${modeIdentity.mode}` : ""}`,
            game,
            pokieVersion: this.pokieVersion,
            // Only a managed Blueprint with no mechanics settles every paid spin in one step. Keeping
            // that guarantee here lets the small exact fast path reuse one enumeration session.
            ...(this.isFeaturelessBlueprintSource(projectRoot) ? {reuseFeaturelessExactSession: true} : {}),
            ...(request.configHash === undefined ? {} : {configHash: request.configHash}),
            ...(modeIdentity.mode === undefined ? {} : {mode: modeIdentity.mode}),
            // `mode` alone is a historical storage label.  Only an explicit
            // package runtime contract turns it into session.setBetMode(); the
            // shared resolver rejects an unknown executable id before work and
            // preserves metadata-only compatibility labels unchanged.
            ...(modeIdentity.selectBetMode ? {selectBetMode: true} : {}),
            ...(request.stake === undefined ? {} : {stake: request.stake}),
            generation: resolveGeneration(request),
            ...(request.maxOutcomeSpaceSize === undefined ? {} : {maxExactOutcomeSpaceSize: request.maxOutcomeSpaceSize}),
            ...(sample === undefined ? {} : {sample}),
            outputDestination: destinationSyntax,
            // Studio's bundle is an explicit project sidecar and can preserve
            // sibling modes, so availability/reuse remains the planner's
            // domain.  The exceptional inside-project publication policy is
            // nevertheless bound by the same prepared domain request as CLI
            // and managed generation.
            outputDestinationSafety: {
                // The domain request resolves Studio's project-relative
                // syntax, including lexical and symlink containment. Studio
                // no longer separately turns an outDir into a trusted path.
                basePath: projectRoot,
                requireWithinBase: true,
                sourcePath: projectRoot,
                kind: "directory",
                allowWithinSource: true,
            },
            ...("resumeFrom" in request && request.resumeFrom !== undefined ? {resumeFrom: request.resumeFrom} : {}),
            // Every Studio job exposes cancellation recovery, including after
            // a server restart. Its checkpoint is partitioned durable state,
            // never an in-memory distinct-grid accumulator.
            durableCheckpointOnCancellation: true,
            recoveryAuthority,
            ...("signal" in request && request.signal !== undefined ? {signal: request.signal} : {}),
            ...("onProgress" in request && request.onProgress !== undefined ? {onProgress: request.onProgress} : {}),
        };
    }

    private projectStateRoot(projectRoot: string): string {
        try {
            return fs.statSync(projectRoot).isFile() ? path.dirname(projectRoot) : projectRoot;
        } catch {
            return projectRoot;
        }
    }
}

export function generationRequestKey(request: {mode?: string; stake?: number; configHash?: string; libraryId?: string; outDir?: string; generation?: string; maxOutcomeSpaceSize?: bigint; sample?: {sampleSize: bigint; seed: string}}): string {
    return JSON.stringify({mode: request.mode, stake: request.stake, configHash: request.configHash, libraryId: request.libraryId, outDir: request.outDir, generation: request.generation, maxOutcomeSpaceSize: request.maxOutcomeSpaceSize?.toString(), sample: request.sample === undefined ? undefined : {sampleSize: request.sample.sampleSize.toString(), seed: request.sample.seed}});
}

function requestedGenerationFor(preflight: {readonly strategy: string; readonly sample?: {readonly sampleSize: bigint; readonly seed: string}}):
    | {readonly generationSemantics: "exact"}
    | {readonly generationSemantics: "cappedSample"; readonly sampleCount: bigint; readonly sampleSeed: string} {
    return preflight.strategy === "capped-coverage" && preflight.sample !== undefined
        ? {generationSemantics: "cappedSample", sampleCount: preflight.sample.sampleSize, sampleSeed: preflight.sample.seed}
        : {generationSemantics: "exact"};
}
