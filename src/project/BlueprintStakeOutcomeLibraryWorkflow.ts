import fs from "fs";
import vm from "vm";
import type {GameBlueprint} from "../generated/GameBlueprint.js";
import {detectSourceFeatureScope} from "./detectSourceFeatureScope.js";
import {GameBlueprintValidator} from "../generated/GameBlueprintValidator.js";
import {writeReelStrips} from "../generated/writeReelStrips.js";
import {renderBuiltGameModule} from "../generated/renderBuiltGameModule.js";
import {resolveReelStripGeneration} from "../generated/resolveReelStripGeneration.js";
import {resolveSharedSlotMathModel} from "../generated/resolveSharedSlotMathModel.js";
import {computeGameBlueprintHash} from "../generated/computeGameBlueprintHash.js";
import type {PokieGame} from "../gamepackage/PokieGame.js";
import {loadPokieGame, releasePokieGame} from "../gamepackage/loadPokieGame.js";
import {VideoSlotSessionSerializer} from "../net/videoslot/VideoSlotSessionSerializer.js";
import {CustomLinesDefinitions} from "../session/videoslot/linesdefinitions/CustomLinesDefinitions.js";
import {ReelsSymbolsSequencesGenerator} from "../session/videoslot/combinations/ReelsSymbolsSequencesGenerator.js";
import {SeededRandomNumberGenerator} from "../session/videoslot/combinations/SeededRandomNumberGenerator.js";
import {SymbolsCombinationsGenerator} from "../session/videoslot/combinations/SymbolsCombinationsGenerator.js";
import {SymbolsSequence} from "../session/videoslot/combinations/SymbolsSequence.js";
import {WeightedSymbolsSequence} from "../session/videoslot/combinations/WeightedSymbolsSequence.js";
import {validateExecutableState} from "../runtime/validateExecutableState.js";
import {Paytable} from "../session/videoslot/paytable/Paytable.js";
import {VideoSlotConfig} from "../session/videoslot/VideoSlotConfig.js";
import {VideoSlotSession} from "../session/videoslot/VideoSlotSession.js";
import {VideoSlotWithFreeGamesConfig} from "../session/videoslot/VideoSlotWithFreeGamesConfig.js";
import {VideoSlotWithFreeGamesSession} from "../session/videoslot/VideoSlotWithFreeGamesSession.js";
import {VideoSlotWithMaxWinSession} from "../session/videoslot/maxwin/VideoSlotWithMaxWinSession.js";
import {BetModeDefinition} from "../session/videoslot/betmode/BetModeDefinition.js";
import {BetModesConfig} from "../session/videoslot/betmode/BetModesConfig.js";
import {FreeGamesForcedFeatureEntryHandler} from "../session/videoslot/betmode/FreeGamesForcedFeatureEntryHandler.js";
import {PerModeForcedFeatureEntryHandler} from "../session/videoslot/betmode/PerModeForcedFeatureEntryHandler.js";
import {VideoSlotWithBetModesSession} from "../session/videoslot/betmode/VideoSlotWithBetModesSession.js";
import {VideoSlotWinCalculator} from "../session/videoslot/wincalculator/VideoSlotWinCalculator.js";
import {WaysWinCalculator} from "../session/videoslot/wincalculator/WaysWinCalculator.js";
import {ClusterWinCalculator} from "../session/videoslot/wincalculator/ClusterWinCalculator.js";
import {SelectedEvaluatorGroupWinAggregationPolicy} from "../session/videoslot/winevaluation/SelectedEvaluatorGroupWinAggregationPolicy.js";
import {OutcomeLibraryFolderWriter} from "../weightedoutcome/folder/OutcomeLibraryFolderWriter.js";
import type {OutcomeLibraryFolderWriting} from "../weightedoutcome/folder/OutcomeLibraryFolderWriting.js";
import {removePublishedDirectoryIfOwned, type PublishedDirectoryOwnership} from "../stakeengine/internal/publishDirectoryAtomically.js";
import {generateStreamingWeightedOutcomeLibrary} from "../weightedoutcome/generate/generateExactWeightedOutcomeLibrary.js";
import {
    DEFAULT_MAX_EXACT_OUTCOME_SPACE_SIZE,
    MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY,
    prepareOutcomeLibraryGeneration,
    resolveOutcomeLibraryGenerationDestination,
    type OutcomeLibraryGenerationDestinationSafety,
    type OutcomeLibraryGenerationPreflight,
} from "../weightedoutcome/generate/OutcomeLibraryGenerationRequest.js";
import {estimateExactOutcomeSpaceSize} from "../weightedoutcome/generate/estimateExactOutcomeSpaceSize.js";
import type {PokieProject} from "./PokieProject.js";
import {ManagedOutcomeProjectService, type ManagedOutcomeProjectServicing, type OutcomeProjectCompatibility} from "./ManagedOutcomeProjectService.js";
import {
    assertBuildNotCancelled,
    BuildCancelledError,
    reportBuildProgress,
    type BuildOutputOptions,
    type BuildCheck,
} from "./BuildOutputOptions.js";

// A generated round record is materially larger than the raw reel-stop tuple which produced it. The
// generic exact-generator cap protects a sweep with tens of millions of tuples, but it cannot make a
// hundreds-of-thousands-entry artifact library fit in a normal CLI heap. Managed Blueprint/package exports
// therefore use a deterministic, explicitly recorded coverage sample above this planning limit unless the
// caller asks for exact generation.
// Compatibility aliases retained for direct callers.  The policy itself is
// domain-owned and versioned in OutcomeLibraryGenerationRequest.ts.
export const DEFAULT_MANAGED_EXACT_OUTCOME_SPACE_SIZE = MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.maxExactOutcomeSpaceSize;
export const DEFAULT_MANAGED_SAMPLED_OUTCOME_COUNT = MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.sampledOutcomeCount;

export type ManagedOutcomeGeneration = {
    // This is an explicitly-versioned compatibility policy for managed Project
    // conversion.  It is translated into the same domain request used by CLI
    // and Studio; it never changes the generator's global default cap.
    readonly generation: "exact" | "sampled";
    readonly sampled?: {readonly sampleSize: bigint; readonly seed: string};
    /**
     * The exact-space boundary used by the policy which resolved this request.
     * It is carried into the domain preflight and generator request rather than
     * being a workflow-only decision which cannot be reconstructed later.
     */
    readonly maxExactOutcomeSpaceSize?: bigint;
    /** Present only when the managed automatic compatibility policy chose this request. */
    readonly compatibilityPolicyVersion?: string;
};

const GENERATED_RUNTIME = {
    BetModeDefinition,
    BetModesConfig,
    ClusterWinCalculator,
    computeGameBlueprintHash,
    CustomLinesDefinitions,
    FreeGamesForcedFeatureEntryHandler,
    PerModeForcedFeatureEntryHandler,
    Paytable,
    ReelsSymbolsSequencesGenerator,
    resolveSharedSlotMathModel,
    SeededRandomNumberGenerator,
    SelectedEvaluatorGroupWinAggregationPolicy,
    SymbolsCombinationsGenerator,
    SymbolsSequence,
    WeightedSymbolsSequence,
    validateExecutableState,
    VideoSlotConfig,
    VideoSlotSession,
    VideoSlotSessionSerializer,
    VideoSlotWinCalculator,
    VideoSlotWithBetModesSession,
    VideoSlotWithFreeGamesConfig,
    VideoSlotWithFreeGamesSession,
    VideoSlotWithMaxWinSession,
    WaysWinCalculator,
};

// Registry-owned prerequisite preparation for a Blueprint/tsPackage -> Stake request. It drives the same
// executable runtime a package exposes through the public exact generator and canonical bundle writer; there
// is consequently no second, hand-written calculation or Stake export path hidden in a CLI/Studio caller.
export class BlueprintStakeOutcomeLibraryWorkflow {
    private readonly validator = new GameBlueprintValidator();
    private readonly pokieVersion: string;
    private readonly loadBlueprint: (filePath: string) => unknown;
    private readonly loadGame: typeof loadPokieGame;
    private readonly managedOutcomeProjects: ManagedOutcomeProjectServicing;
    private readonly writer: OutcomeLibraryFolderWriting;

    constructor(
        pokieVersion: string,
        loadBlueprint: (filePath: string) => unknown,
        loadGame: typeof loadPokieGame = loadPokieGame,
        managedOutcomeProjects: ManagedOutcomeProjectServicing = new ManagedOutcomeProjectService(),
        writer: OutcomeLibraryFolderWriting = new OutcomeLibraryFolderWriter(pokieVersion),
    ) {
        this.pokieVersion = pokieVersion;
        this.loadBlueprint = loadBlueprint;
        this.loadGame = loadGame;
        this.managedOutcomeProjects = managedOutcomeProjects;
        this.writer = writer;
    }

    // Plans/reuses an authoritative managed Outcome Project. This is the only Blueprint -> Outcome writer:
    // validate/materialize, exact generation, bundle verification and registration/reopen stay in this one
    // lifecycle for both direct Blueprint -> Outcome and Blueprint -> Stake requests.
    public async resolveOrGenerate(
        source: PokieProject,
        destinationPath: string | ((compatibility: OutcomeProjectCompatibility) => string),
        options?: BuildOutputOptions,
        reuseCompatible = true,
    ): Promise<{readonly project: PokieProject; readonly reused: boolean}> {
        assertBuildNotCancelled(options);
        const prepared = await this.prepare(source, options);
        let transferred = false;
        try {
            const {compatibility} = prepared;
            if (reuseCompatible) {
                const compatible = await this.managedOutcomeProjects.findCompatible(source.rootPath, compatibility);
                if (compatible !== undefined) {
                    reportBuildProgress(options, {status: "completed"});
                    return {project: compatible, reused: true};
                }
            }
            const libraryDir = typeof destinationPath === "string" ? destinationPath : destinationPath(compatibility);
            transferred = true;
            return await this.generatePrepared(source, prepared, libraryDir, options);
        } finally {
            // generatePrepared() takes terminal ownership only after the
            // transfer below. Reuse and lookup-failure paths remain here.
            if (!transferred) await releasePokieGame(prepared.game);
        }
    }

    /**
     * Execute the generation route selected by a prepared conversion plan.
     * This intentionally performs no compatible-project lookup: reuse versus
     * regeneration is the planner's decision, not a race-dependent second
     * decision during execution.
     */
    public async generatePrepared(
        source: PokieProject,
        prepared: Awaited<ReturnType<BlueprintStakeOutcomeLibraryWorkflow["prepare"]>>,
        libraryDir: string,
        options?: BuildOutputOptions,
        allowPlannedSourceSidecar = false,
    ): Promise<{readonly project: PokieProject; readonly reused: false}> {
        const {game, configHash, generation, compatibility, sourceFeatures} = prepared;
        try {
            assertBuildNotCancelled(options);
            // Preparation owns the loaded configuration assertion, selected
            // strategy, publication identity and destination safety.  The managed
            // planner only translates this resolved request to its generic view.
            const preparedRequest = prepareOutcomeLibraryGeneration({
                libraryId: game.getInfo().id,
                game,
                pokieVersion: this.pokieVersion,
                configHash,
                generation: generation.generation,
                ...(generation.maxExactOutcomeSpaceSize === undefined ? {} : {maxExactOutcomeSpaceSize: generation.maxExactOutcomeSpaceSize}),
                ...(generation.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: generation.compatibilityPolicyVersion}),
                ...(generation.sampled === undefined ? {} : {sample: generation.sampled}),
                outputDestination: libraryDir,
                outputDestinationSafety: {
                    sourcePath: source.rootPath,
                    kind: "directory",
                    requireAvailable: true,
                    // Only BuildOutputBuilderRegistry may authorize the package's
                    // canonical managed Outcome sidecar.  That exception is
                    // immutable request data, not a writer-local bypass.
                    ...(allowPlannedSourceSidecar ? {allowWithinSource: true} : {}),
                },
            });
            const boundDestination = preparedRequest.preflight.destination?.path;
            if (boundDestination === undefined) throw new Error("Managed Outcome Library generation requires a bound output destination.");
            // The shared destination policy explicitly permits a pre-existing
            // empty directory.  It is user-owned, even though this invocation may
            // later atomically publish files into it.  Remember that ownership so
            // rollback never turns a harmless cancelled/failed build into a
            // destructive removal of the user's chosen destination.
            // A destination which appears while generation is running belongs to
            // somebody else until this invocation has passed its final safety
            // check and entered the writer.  Rollback must not erase it.
            const destinationWasEmpty = fs.existsSync(boundDestination) && fs.readdirSync(boundDestination).length === 0;
            const publication: {started: boolean; ownership?: PublishedDirectoryOwnership} = {started: false};
            const preflight = outcomeGenerationPreflight(preparedRequest.preflight);
            reportBuildProgress(options, {status: "preflight", preflight});
            assertBuildNotCancelled(options);
            try {
                await this.generateBundle(
                    source.rootPath,
                    game,
                    configHash,
                    boundDestination,
                    destinationWasEmpty,
                    preparedRequest.outputDestinationSafety,
                    options,
                    preflight,
                    generation,
                    sourceFeatures,
                    publication,
                );
                assertBuildNotCancelled(options);
                // The prepared request owns the canonical publication identity.
                // Do not retain the caller's unnormalised spelling for registry
                // registration: that would make rollback and later reuse refer to
                // a different destination than the one the writer published.
                const project = await this.managedOutcomeProjects.registerAndOpen(source.rootPath, boundDestination, compatibility);
                reportBuildProgress(options, {
                    status: "completed",
                    preflight,
                });
                return {project, reused: false};
            } catch (error) {
            // A generated bundle is not a managed Project until registerAndOpen commits the registry record.
            // Do not leave a complete-looking orphan behind when registry I/O or cancellation fails.
                if (publication.ownership !== undefined && removePublishedDirectoryIfOwned(publication.ownership) && destinationWasEmpty) {
                // An explicitly supplied empty directory remains caller-owned
                // after a failed registration. If a late claimant won the
                // pathname, removePublishedDirectoryIfOwned returned false
                // and this mkdir is deliberately skipped.
                    try {
                        fs.mkdirSync(boundDestination);
                    } catch (restoreError) {
                        if ((restoreError as NodeJS.ErrnoException).code !== "EEXIST") throw restoreError;
                    }
                }
                if (options?.signal?.aborted) {
                    reportBuildProgress(options, {status: "cancelled", preflight});
                    if (!(error instanceof BuildCancelledError)) assertBuildNotCancelled(options);
                } else reportBuildProgress(options, {status: "failed", preflight});
                throw error;
            }
        } finally {
            // prepare() transfers a loaded package snapshot to its consumer.
            // Generation is terminal ownership on this path, including
            // preflight rejection, cancellation and publication failure.
            // Hand-materialized Blueprint games have no registered lease.
            await releasePokieGame(game);
        }
    }

    // Read-only half of the managed lifecycle.  The registry uses this before
    // planning so a preview carries the same exact/sampled compatibility key
    // that the later writer will consume.  It intentionally shares the real
    // validation/materialization path rather than guessing from CLI flags.
    public async prepare(source: PokieProject, options?: BuildOutputOptions): Promise<{
        readonly game: PokieGame;
        readonly configHash: string;
        readonly generation: ManagedOutcomeGeneration;
        readonly compatibility: OutcomeProjectCompatibility;
        readonly sourceFeatures?: readonly string[];
    }> {
        const materialized = source.type === "blueprint" ? this.validateAndMaterialize(source.rootPath) : undefined;
        const game = materialized === undefined ? await this.loadGame(source.rootPath) : this.loadMaterializedGame(materialized);
        const laterSettling = new Set(["freeGames"]);
        const sourceFeatures = materialized === undefined
            ? detectSourceFeatureScope(game, source.rootPath)
            : Object.keys(materialized.mechanics ?? {})
                .filter((key) => laterSettling.has(key) && Reflect.get(materialized.mechanics as object, key) !== undefined)
                .sort();
        try {
            const configHash = game.getConfigHash?.();
            if (configHash === undefined) {
                throw new Error(`Project "${source.rootPath}" did not materialize a configuration hash; cannot safely register its outcome library.`);
            }
            const generation = resolveManagedOutcomeGeneration(game, configHash, options?.outcomeLibraryGeneration);
            return {
                game,
                configHash,
                generation,
                ...(sourceFeatures === undefined || sourceFeatures.length === 0 ? {} : {sourceFeatures}),
                compatibility: {
                    gameId: game.getInfo().id,
                    gameVersion: game.getInfo().version,
                    configHash,
                    pokieVersion: this.pokieVersion,
                    generation: generation.sampled === undefined
                        ? "exact"
                        : `sample:${generation.sampled.sampleSize}:${generation.sampled.seed}`,
                    ...(generation.maxExactOutcomeSpaceSize === undefined ? {} : {maxExactOutcomeSpaceSize: generation.maxExactOutcomeSpaceSize.toString()}),
                    ...(generation.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: generation.compatibilityPolicyVersion}),
                },
            };
        } catch (error) {
            await releasePokieGame(game);
            throw error;
        }
    }

    /** The same no-write generation estimate used before materialisation. */
    public async inspectGenerationPreflight(source: PokieProject, options?: BuildOutputOptions): Promise<BuildCheck> {
        const prepared = await this.prepare(source, options);
        try {
            const request = prepareOutcomeLibraryGeneration({
                libraryId: prepared.game.getInfo().id,
                game: prepared.game,
                pokieVersion: this.pokieVersion,
                configHash: prepared.configHash,
                generation: prepared.generation.generation,
                ...(prepared.generation.maxExactOutcomeSpaceSize === undefined ? {} : {maxExactOutcomeSpaceSize: prepared.generation.maxExactOutcomeSpaceSize}),
                ...(prepared.generation.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: prepared.generation.compatibilityPolicyVersion}),
                ...(prepared.generation.sampled === undefined ? {} : {sample: prepared.generation.sampled}),
            });
            return outcomeGenerationPreflight(request.preflight);
        } finally {
            await releasePokieGame(prepared.game);
        }
    }

    private async generateBundle(
        blueprintPath: string,
        game: PokieGame,
        configHash: string,
        destinationPath: string,
        allowExistingEmptyDestination: boolean,
        destinationSafety: OutcomeLibraryGenerationDestinationSafety | undefined,
        options: BuildOutputOptions | undefined,
        preflight: BuildCheck,
        generation: ManagedOutcomeGeneration,
        sourceFeatures: readonly string[] | undefined,
        publication: {started: boolean; ownership?: PublishedDirectoryOwnership},
    ): Promise<void> {
        // destinationPath is already the immutable publication identity bound
        // by generatePrepared's domain request. Every per-mode execution below
        // receives that same identity rather than resolving its own spelling.
        const boundDestination = destinationPath;
        const declaredModes = game.getBetModes?.();
        // getBetModes() deliberately exposes both the legacy declarative shape and the explicit runtime
        // contract.  Only the latter wraps createExactEnumerationSession() in
        // VideoSlotWithBetModesSession, so selecting a metadata-only mode would fail even for its
        // harmless base entry.  Keep those declared modes as separately-labelled library outputs, but
        // do not ask the unwrapped executable session to select one.
        const hasRuntimeBetModes = declaredModes !== undefined && declaredModes.length > 0 && declaredModes.every((mode) => mode.runtimeType !== undefined);
        // A package without the optional bet-mode contract still has the canonical base runtime.
        const modes = declaredModes && declaredModes.length > 0 ? declaredModes : [{id: "base"}];
        const generated = modes.map((mode) => {
            const stream = generateStreamingWeightedOutcomeLibrary({
                libraryId: `${game.getInfo().id}-${mode.id}`,
                game,
                pokieVersion: this.pokieVersion,
                configHash,
                ...(declaredModes && declaredModes.length > 0 ? {mode: mode.id} : {}),
                selectBetMode: hasRuntimeBetModes,
                generation: generation.generation,
                ...(generation.maxExactOutcomeSpaceSize === undefined ? {} : {maxExactOutcomeSpaceSize: generation.maxExactOutcomeSpaceSize}),
                ...(generation.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: generation.compatibilityPolicyVersion}),
                ...(generation.sampled !== undefined ? {sample: generation.sampled} : {}),
                // Bind the managed writer's destination into the same
                // resolved domain request used by CLI and Studio. The
                // workflow still owns filesystem publication/rollback,
                // while the request owns its destination identity.
                outputDestination: boundDestination,
                ...(destinationSafety === undefined ? {} : {outputDestinationSafety: destinationSafety}),
                signal: options?.signal,
                onProgress: (completed, total) => {
                    reportBuildProgress(options, {status: "running", phase: `Generating Outcome mode ${mode.id}`, message: `Generating Outcome mode ${mode.id}`, unit: generation.generation === "sampled" ? "draws" : "raw combinations", completed, total, preflight});
                },
            });
            return {mode, stream};
        });
        assertBuildNotCancelled(options);
        // Generation can take a long time.  Re-run the immutable request's
        // original availability policy at the durable-publication boundary so
        // a file created after preflight cannot be replaced by the writer's
        // atomic bundle swap.  This is deliberately the shared domain
        // resolver, not a workflow-local existence check.
        const revalidatedDestination = resolveOutcomeLibraryGenerationDestination(boundDestination, destinationSafety);
        if (revalidatedDestination?.path !== boundDestination) {
            throw new Error("Managed Outcome Library destination changed after preflight.");
        }
        assertBuildNotCancelled(options);
        const result = await this.writer.writeToDirectory(
            generated.map(({mode, stream}) => ({
                modeName: mode.id,
                libraryId: `${game.getInfo().id}-${mode.id}`,
                outcomes: stream.outcomes,
                getGenerator: () => {
                    const diagnostics = stream.getDiagnostics();
                    return diagnostics === undefined || sourceFeatures === undefined
                        ? diagnostics
                        : {...diagnostics, sourceFeatures: [...sourceFeatures]};
                },
            })),
            boundDestination,
            {
                signal: options?.signal,
                // The prepared request has explicitly accepted this
                // caller-owned empty directory. Keep the writer's normal
                // fail-closed direct-publication policy for every other
                // destination shape.
                allowExistingEmptyDestination,
                assertDestinationAvailable: () => {
                    const revalidatedDestination = resolveOutcomeLibraryGenerationDestination(boundDestination, destinationSafety);
                    if (revalidatedDestination?.path !== boundDestination) {
                        throw new Error("Managed Outcome Library destination changed before publication.");
                    }
                },
                onLifecycleStage: (phase) => reportBuildProgress(options, {status: "running", phase, message: `Outcome Library ${phase}`}),
                onProgress: (progress) => {
                    reportBuildProgress(options, {
                        status: "running",
                        phase: progress.phase ?? progress.message,
                        unit: progress.unit,
                        completed: progress.completed,
                        // The writer's local totals are records, bytes, or
                        // files. Never display the raw enumeration estimate
                        // as a false whole-publication denominator.
                        total: progress.total,
                        preflight,
                        message: progress.message,
                    });
                },
            },
        );
        // The writer's last-boundary destination check can reject a directory
        // another actor created while this stream was running. Mark this
        // invocation as owner only after its atomic publication succeeds, so
        // failure cleanup never removes that late external destination.
        publication.started = true;
        publication.ownership = result.publication;
        const errors = result.issues.filter((issue) => issue.severity === "error");
        if (errors.length > 0 || result.index === undefined) {
            throw new Error(`Could not build Outcome Library from Blueprint "${blueprintPath}": ${errors.map((issue) => issue.message).join("; ")}`);
        }
    }

    private validateAndMaterialize(blueprintPath: string): GameBlueprint {
        const blueprint = this.loadBlueprint(blueprintPath);
        const errors = this.validator.validate(blueprint).filter((issue) => issue.severity === "error");
        if (errors.length > 0) {
            throw new Error(`Blueprint "${blueprintPath}" has ${errors.length} error(s); fix it in Game Model and retry: ${errors.map((issue) => `${issue.code}: ${issue.message}`).join("; ")}`);
        }
        const resolution = resolveReelStripGeneration(blueprint as GameBlueprint);
        if (!resolution.success) {
            const diagnostics = resolution.reels
                .filter((reel) => !reel.success)
                .map((reel) => `reel ${reel.reelIndex}: ${(reel.diagnostics[reel.diagnostics.length - 1]?.violations ?? []).map((violation) => `${violation.constraintId}: ${violation.message}`).join(", ")}`)
                .join("; ");
            throw new Error(`Blueprint "${blueprintPath}" cannot generate its reels; fix it in Game Model and retry: ${diagnostics}`);
        }
        return writeReelStrips(blueprint as GameBlueprint, resolution.reelStripGeneration);
    }

    private loadMaterializedGame(blueprint: GameBlueprint): PokieGame {
        if (blueprint.mechanics?.cascade || blueprint.mechanics?.respins || blueprint.mechanics?.collection) throw new Error("This target cannot preserve bounded cascade, respin or collection semantics. Build a tsPackage instead.");
        if (blueprint.mechanics?.lockAndSpin || blueprint.mechanics?.jackpot) throw new Error("Paid-grid outcome-library/Stake projection cannot preserve LockAndSpin progression or jackpot history. Build a tsPackage instead.");
        const module = {exports: {}} as {exports: unknown};
        // The generated package contains only require("@fromstan/pokie") plus its generated module body.  Supplying
        // the live public runtime namespace executes exactly that generated artifact contract without a
        // caller having to install a throw-away node_modules tree solely to generate outcomes.
        vm.runInNewContext(renderBuiltGameModule(blueprint, this.pokieVersion), {
            require: (name: string) => {
                if (name !== "@fromstan/pokie") throw new Error(`Generated Blueprint requested unsupported module "${name}".`);
                return GENERATED_RUNTIME;
            },
            module,
            exports: module.exports,
        });
        return module.exports as PokieGame;
    }

}

function resolveManagedOutcomeGeneration(
    game: PokieGame,
    configHash: string,
    requested: BuildOutputOptions["outcomeLibraryGeneration"],
): ManagedOutcomeGeneration {
    // Explicit requests still need to retain the resolved cap in their
    // managed compatibility key.  Omitting it previously made a reconstructed
    // plan unable to distinguish the public default from a historical policy.
    if (requested?.sampled !== undefined) return {
        generation: "sampled",
        sampled: requested.sampled,
        maxExactOutcomeSpaceSize: requested.maxExactOutcomeSpaceSize ?? DEFAULT_MAX_EXACT_OUTCOME_SPACE_SIZE,
        ...(requested.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: requested.compatibilityPolicyVersion}),
    };
    if (requested?.exact) return {
        generation: "exact",
        maxExactOutcomeSpaceSize: requested.maxExactOutcomeSpaceSize ?? DEFAULT_MAX_EXACT_OUTCOME_SPACE_SIZE,
        ...(requested.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: requested.compatibilityPolicyVersion}),
    };

    const estimate = estimateExactOutcomeSpaceSize(game);
    if (estimate.totalOutcomeSpaceSize <= MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.maxExactOutcomeSpaceSize) {
        return {
            generation: "exact",
            maxExactOutcomeSpaceSize: MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.maxExactOutcomeSpaceSize,
            compatibilityPolicyVersion: MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.version,
        };
    }
    return {
        generation: "sampled",
        sampled: {
            sampleSize: MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.sampledOutcomeCount,
            // The configuration hash is stable for the same Blueprint/package, so this automatic
            // coverage library is reproducible without machine-local state.
            seed: `${MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.seedPrefix}${configHash}`,
        },
        maxExactOutcomeSpaceSize: MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.maxExactOutcomeSpaceSize,
        compatibilityPolicyVersion: MANAGED_OUTCOME_LIBRARY_GENERATION_COMPATIBILITY_POLICY.version,
    };
}

// Two rates bracket the real work: raw enumeration is fast, while writing and analyzing one distinct
// outcome per raw tuple is much slower. The range prevents a "conservative" single number from
// understating a nearly-deduplication-free library or overstating a tiny one with heavy deduplication.
const OUTCOME_GENERATION_PLANNING_RATE_PER_SECOND = 2_000;
const OUTCOME_FULL_BUILD_PLANNING_RATE_PER_SECOND = 400;

function estimateDurationAtRate(estimatedItemCount: bigint, ratePerSecond: number): string {
    if (estimatedItemCount <= BigInt(0)) return "less than a second";
    const seconds = Number(estimatedItemCount) / ratePerSecond;
    if (seconds < 1) return "less than a second";
    if (seconds < 60) return `about ${Math.ceil(seconds)} second(s)`;
    const minutes = Math.ceil(seconds / 60);
    if (minutes < 60) return `about ${minutes} minute(s)`;
    const hours = Math.ceil(minutes / 60);
    return `about ${hours} hour(s)`;
}

export function estimateOutcomeGenerationDuration(estimatedItemCount: bigint): string {
    return estimateDurationAtRate(estimatedItemCount, OUTCOME_GENERATION_PLANNING_RATE_PER_SECOND);
}

/** Upper planning estimate for a full build when most raw tuples survive deduplication. */
export function estimateFullOutcomeBuildDuration(estimatedItemCount: bigint): string {
    return estimateDurationAtRate(estimatedItemCount, OUTCOME_FULL_BUILD_PLANNING_RATE_PER_SECOND);
}

function outcomeGenerationPreflight(preflight: OutcomeLibraryGenerationPreflight): BuildCheck {
    const estimatedItemCount = preflight.expectedRawWork;
    const eta = estimateOutcomeGenerationDuration(estimatedItemCount);
    const fullBuildEta = estimateFullOutcomeBuildDuration(estimatedItemCount);
    return {
        estimatedItemCount,
        // A generated outcome record contains a round record, so this intentionally conservative estimate is
        // a planning signal only; the precise output size is unknown until grids have been deduplicated.
        estimatedBytes: estimatedItemCount * BigInt(1024),
        ...(estimatedItemCount > BigInt(10_000) || preflight.strategy === "capped-coverage"
            ? {complexityWarning: preflight.strategy === "exact"
                ? `Exact generation will enumerate ${estimatedItemCount} reel-stop combinations. Raw enumeration: ${eta}; if most raw tuples survive deduplication, the full build (generation, indexing and analysis): ${fullBuildEta}. Actual speed depends on the model and machine. Use --sample <n> --seed <seed> for a quick estimate, or keep --exact only when the full artifact fits your memory and storage budget.`
                : `Large source (${preflight.estimate.totalOutcomeSpaceSize} reel-stop combinations): using ${estimatedItemCount} deterministic capped-coverage draws. Use an explicit exact build only when the full artifact library fits your memory and storage budget.`}
            : {}),
    };
}
