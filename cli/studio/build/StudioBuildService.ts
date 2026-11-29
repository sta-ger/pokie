import {
    BuildConflictError,
    rollbackArtifactPublication,
    BuildCancelledError,
    type FormatConversionPlan,
    type BuildOutputOptions,
    type BuildProgress,
    BuildOutputBuilderRegistry,
    FormatConversionPlanner,
    OutputFormat,
    describeFormatConversionPlanDiagnostic,
    ManagedOutcomeProjectService,
    ManagedOutcomeProjectServicing,
    PokieProject,
    PackageBlueprintExtraction,
    type PackageBlueprintExtractionResult,
    ProjectResolving,
    ProjectTargetResolver,
    requireManagedOutcomeProjectOwnership,
    assertBuildNotCancelled,
    describeWasmLifecycleBoundary,
    describeUnsupportedProjectOperation,
    isWasmComponentFile,
    StakeProjectionExportService,
    type PreparedStakeProjectionOperation,
    wasmComponentInfoCompanionPath,
} from "@fromstan/pokie";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import type {StudioBuildView} from "./StudioBuildView.js";
import type {StudioBuildJobView, StudioBuildProgressView} from "./StudioBuildJobView.js";
import type {StudioBuildChecking, StudioPreparedArtifactPreview} from "./StudioBuildChecking.js";
import type {StudioOutputPreviewView} from "./StudioOutputPreviewView.js";
import type {StudioOutputFormatView} from "./StudioOutputFormatView.js";
import {createUnresolvedRuntimePlan} from "./createExternalFormatConversionPlan.js";
import {describeFileTargetDestinationProblem} from "./artifactFileDestinationProblem.js";
import {describeDestinationFilesystemProblem} from "../../commands/internal/describeDestinationFilesystemProblem.js";
import {resolveStudioProjectSource} from "./StudioFormatConversionPlanningService.js";
import {StudioJobService} from "../jobs/StudioJobService.js";
import {canonicalStudioProjectIdentity} from "../jobs/canonicalStudioProjectIdentity.js";
import type {StudioJobView} from "../jobs/StudioJobView.js";
import {PendingExecutions} from "../PendingExecutions.js";

export type StudioBuildStartResult =
    | {status: "created"; job: StudioBuildJobView}
    | {status: "conflict"; activeJobId: string}
    | {status: "unsupported"; message: string};

export type StudioPreparedStakeProjectionStartResult =
    | {status: "created"; job: StudioBuildJobView}
    | {status: "conflict"; activeJobId: string}
    | {status: "unsupported"; message: string}
    | {status: "stale"};

// PAR workbooks and canonical WASM components are single-file artifacts. Their defaults need real file
// names, mirroring BuildCommand's own target-specific destination handling.
const PAR_WORKBOOK_DEFAULT_EXTENSION = ".xlsx";
const WASM_DEFAULT_FILE_NAME = "game.wasm";

function destinationKindFor(target: OutputFormat): "file" | "directory" {
    return target === "parWorkbook" || target === "blueprint" || target === "wasm" ? "file" : "directory";
}

// This is intentionally a compact, target-level plan rather than a guessed inventory of generated
// files. Builders remain free to evolve their internal package layouts; the preflight promises the
// stable artifact(s) a user is choosing to create, without lying about incidental implementation files.
function plannedOutputsFor(target: OutputFormat): readonly string[] {
    switch (target) {
        case "blueprint":
            return ["Game design JSON file with conversion details"];
        case "tsPackage":
            return ["Runnable TypeScript game package directory"];
        case "outcomeLibrary":
            return ["Outcome library bundle directory"];
        case "stakeAdapter":
            return ["Stake Engine export directory"];
        case "parWorkbook":
            return ["PAR workbook (.xlsx) file"];
        case "wasm":
            return ["Portable game.wasm module", "Hash-verified POKIE WASM companion file"];
        default:
            throw new Error(`Unknown artifact target: ${target}`);
    }
}

// The default destination when a build request omits "outDir" -- a `target`-named sibling of the
// resolved project's own rootPath, the exact same default BuildCommand.resolveDestination() computes for
// a bare `pokie build <project> --target <target>` (no --out). Keeping this identical means Studio's own
// zero-configuration "Build" click and the CLI's own default land in the same place for the same project.
function resolveDefaultDestination(rootPath: string, target: OutputFormat): string {
    let siblingName: string = target;
    if (target === "parWorkbook") siblingName = `${target}${PAR_WORKBOOK_DEFAULT_EXTENSION}`;
    if (target === "blueprint") siblingName = "blueprint.json";
    if (target === "wasm") siblingName = WASM_DEFAULT_FILE_NAME;
    return path.join(path.dirname(rootPath), siblingName);
}

// The Project Dashboard's Build/Export tab's own "Build artifact" group (see ExportDeployTab.tsx) -- the
// *only* Studio surface that runs the active project through BuildOutputBuilderRegistry directly, the same
// matrix-advertised tsPackage/outcomeLibrary/stakeAdapter/parWorkbook vocabulary and the same
// resolve -> capability-check -> build pipeline "pokie build <project> --target <target>" itself runs (see
// cli/commands/BuildCommand.ts) -- never a second, Studio-only build or serialization path.
//
// StudioOutcomeLibraryGenerateService remains the advanced, user-directed library action.  In contrast,
// the Build/Export Stake goal is deliberately complete from a Blueprint/package: the canonical projection
// service chooses a verified managed library or generation before publication.  The direct Stake service
// still supports its explicit per-mode Outcome Library input flow, but it must not become a hidden
// prerequisite for this project-goal action.
export class StudioBuildService {
    private readonly pendingExecutions = new PendingExecutions();
    private readonly registry: BuildOutputBuilderRegistry;
    private readonly stakeProjection: StakeProjectionExportService;
    private readonly resolveProject: ProjectResolving;
    private readonly jobs = new Map<string, StudioBuildJobRecord>();
    // A Stake preview is an executable capability decision. Retain the exact
    // operation server-side so Build never repeats its library lookup.
    private readonly preparedStakeOperations = new Map<string, PreparedStakeOperationRecord>();
    private nextPreparedStakeOperationId = 1;
    private readonly preparedExtractions = new Map<string, PreparedExtractionRecord>();
    private readonly previewVersions = new Map<string, number>();
    private jobService: StudioJobService | undefined;

    constructor(
        pokieVersion: string,
        registry?: BuildOutputBuilderRegistry,
        resolveProject?: ProjectResolving,
        private readonly registerManagedProject: (projectRoot: string, provenance?: {readonly sourceWorkbookPath?: string; readonly conversionEvidencePath?: string}) => Promise<void> = () => Promise.resolve(),
        managedOutcomeProjects?: ManagedOutcomeProjectServicing,
        pokiePackageRoot?: string,
        // Registration is part of publication from Studio's point of view.
        // Keep the inverse beside the writer so a later registration failure
        // cannot leave an earlier parallel registration behind.
        private readonly unregisterManagedProject: (projectRoot: string) => Promise<void> = () => Promise.resolve(),
        private readonly preflight?: StudioBuildChecking,
    ) {
        this.resolveProject = resolveProject ?? new ProjectTargetResolver();
        this.registry = registry ?? new BuildOutputBuilderRegistry(pokieVersion, undefined, managedOutcomeProjects ?? new ManagedOutcomeProjectService(this.resolveProject));
        this.stakeProjection = new StakeProjectionExportService(this.registry);
        if (pokiePackageRoot !== undefined) this.registry.withRuntimePackageRoot(pokiePackageRoot);
    }

    public attachJobService(jobService: StudioJobService): void {
        this.jobService = jobService;
    }

    public extractPackageModel(projectRoot: string, signal?: AbortSignal): Promise<PackageBlueprintExtractionResult> {
        return this.preflight === undefined
            ? new PackageBlueprintExtraction().extract(projectRoot, {signal})
            : this.preflight.extractPackage(projectRoot, signal);
    }

    // Every target BuildOutputBuilderRegistry knows about, alongside whether the active project (by its own
    // resolved ProjectType) actually supports building it -- the exact same registry-supported plan BuildCommand
    // itself runs, computed once here so ExportDeployTab never re-derives a ProjectType/capability rule of its own.
    // This is intentionally destination-free: a target card describes whether a conversion is possible, while
    // preview() owns the chosen/default output's conflict diagnostic. In particular, a Stake export's default
    // sibling name is also its own root when a Stake export is reopened, which must not make its supported
    // republish edge disappear from the available-targets surface.
    public async listTargets(projectRoot: string, signal?: AbortSignal): Promise<readonly StudioOutputFormatView[]> {
        if (this.preflight !== undefined) return this.preflight.listTargets(projectRoot, signal);
        assertBuildNotCancelled({signal});
        const project = await resolveStudioProjectSource(this.resolveProject, projectRoot);
        return Promise.all(this.registry.listTargets().map(async (target) => {
            const descriptor = this.registry.describe(target);
            let plan: FormatConversionPlan;
            try {
                plan = project === undefined ? createUnresolvedRuntimePlan(projectRoot, target) : await this.plan(project, target);
            } catch (error) {
                if (project === undefined) throw error;
                plan = {
                    ...new FormatConversionPlanner().plan(project, target), status: "unavailable", steps: [],
                    diagnostic: {code: "unsupported-boundary", failedEdge: {from: project.type, to: target},
                        message: `${target} preflight failed: ${(error instanceof Error ? error.message : "Runtime inspection failed").slice(0, 2000)}`,
                        recovery: "Inspect this target's supported actions or choose an available model conversion."},
                };
            }
            const plannerFields = this.targetPlannerFields(plan);
            return {
                target,
                supported: plan?.status === "planned",
                state: plan?.status === "planned" ? "supported" : "diagnostic-required",
                ...plannerFields,
                unsupportedNotes: descriptor.unsupportedNotes,
            };
        }));
    }

    // Reports what a build against the active project would do, without ever invoking a builder -- the same
    // registry-resolved target/destination/capability diagnostic build() itself uses (see
    // BuildOutputBuilderRegistry.checkDestination's own doc comment for why this never needs to run the builder
    // to know whether its destination would be accepted), so Build/Export can show a real destination and
    // conflict/diagnostic before the user ever clicks Build. Never writes anything.
    public async preview(projectRoot: string, target: OutputFormat, outDir?: string, signal?: AbortSignal): Promise<StudioOutputPreviewView> {
        const identity = canonicalStudioProjectIdentity(projectRoot);
        const key = JSON.stringify([identity, target]);
        const version = (this.previewVersions.get(key) ?? 0) + 1;
        this.previewVersions.set(key, version);
        // Destination edits retire only this target's retained publication authority.
        if (target === "blueprint") for (const [id, record] of this.preparedExtractions) {
            if (record.projectRoot === identity) this.preparedExtractions.delete(id);
        }
        if (target === "stakeAdapter") for (const [id, record] of this.preparedStakeOperations) {
            if (canonicalStudioProjectIdentity(record.projectRoot) === identity) this.preparedStakeOperations.delete(id);
        }
        const prepared = this.preflight === undefined
            ? await this.preparePreview(projectRoot, target, outDir, signal)
            : await this.preflight.preparePreview(projectRoot, target, outDir, signal);
        assertBuildNotCancelled({signal});
        if (this.previewVersions.get(key) !== version) throw new Error("Build check superseded by a newer destination.");
        const {view, extraction, stakeOperation} = prepared;
        if (view.status !== "ok") return view;
        let preparedOperationId: string | undefined;
        if (stakeOperation !== undefined) preparedOperationId = this.retainPreparedStakeOperation(projectRoot, stakeOperation);
        else if (extraction !== undefined) preparedOperationId = this.retainPreparedExtraction(projectRoot, extraction.project, extraction.destination, extraction.plan);
        return {...view, ...(preparedOperationId === undefined ? {} : {preparedOperationId})};
    }

    /** Same planner in the request worker; only immutable data crosses back to the publication owner. */
    public async preparePreview(projectRoot: string, target: OutputFormat, outDir?: string, signal?: AbortSignal): Promise<StudioPreparedArtifactPreview> {
        assertBuildNotCancelled({signal});
        const resolved = await this.resolveForTarget(projectRoot, target, outDir);
        if (resolved === undefined) {
            return {view: {
                status: "error",
                message: `"${projectRoot}" was not recognized as a POKIE project.`,
                plan: createUnresolvedRuntimePlan(projectRoot, target, outDir),
            }};
        }
        const {project, destination} = resolved;
        const destinationKind = destinationKindFor(target);
        const plannedOutputs = plannedOutputsFor(target);

        const destinationProblem = describeFileTargetDestinationProblem(target, destination);
        if (destinationProblem !== undefined) {
            // Keep the mandatory plan on the DTO, but answer before any builder-facing capability work: a
            // destination POKIE cannot reopen will never become a valid build no matter what the source supports.
            return {view: {status: "error", message: destinationProblem, plan: new FormatConversionPlanner().plan(project, target)}};
        }

        let operation: PreparedStakeProjectionOperation | undefined;
        let plan: FormatConversionPlan;
        try {
            operation = target === "stakeAdapter"
                ? await this.stakeProjection.prepareOperation(project, destination, {signal})
                : undefined;
            plan = operation?.plan ?? await this.plan(project, target, destination, {signal});
        } catch (error) {
            // A path such as an existing file with a child segment is caller input, not an internal failure.
            // Keep cancellation propagating, but answer every other planning failure through the same DTO the
            // Build/Export card already renders instead of a bare 500.
            if (signal?.aborted || error instanceof BuildCancelledError) throw error;
            return {view: {
                status: "error",
                message: describeDestinationFilesystemProblem(destination, error)
                    ?? `Could not check "${destination}" as a build destination: ${error instanceof Error ? error.message : String(error)}`,
                plan: new FormatConversionPlanner().plan(project, target),
            }};
        }
        if (plan.status === "unavailable") {
            return {view: {status: "unsupported", target, message: this.describePlanDiagnostic(plan), plan}};
        }
        if (plan.status === "conflict") {
            return {view: {status: "conflict", target, destination, destinationKind, plannedOutputs, message: plan.diagnostic!.message, plan}};
        }

        if (target === "wasm") {
            try {
                await this.registry.validate(target, project, plan, {signal});
            } catch (error) {
                return {view: {status: "unsupported", target, message: error instanceof Error ? error.message : String(error), plan}};
            }
        }

        assertBuildNotCancelled({signal});
        // Resolver configuration provenance is non-enumerable. Preserve it explicitly across IPC.
        const source = {...project, configurationProvenance: project.configurationProvenance};
        return {
            view: {
                status: "ok", target, destination, destinationKind, plannedOutputs, sourceType: project.type, plan,
                ...(operation === undefined ? {} : {stakePreflight: this.stakePreflightView(operation)}),
            },
            ...(operation === undefined ? {} : {stakeOperation: {...operation, source}}),
            ...(target === "blueprint" && project.type === "tsPackage" ? {extraction: {project: source, destination, plan}} : {}),
        };
    }

    /**
     * Validates the same prepared Blueprint/package-to-Stake projection used
     * by Build.  The legacy direct Stake endpoint uses this only for its
     * empty, project-goal request; explicit Outcome Library inputs retain
     * their descriptor validation boundary in StudioStakeEngineExportService.
     */
    public async prepareStakeProjection(projectRoot: string, outDir?: string): Promise<PreparedStakeProjectionOperation | undefined> {
        const resolved = await this.resolveForTarget(projectRoot, "stakeAdapter", outDir);
        if (resolved === undefined) return undefined;
        return this.stakeProjection.prepareOperation(resolved.project, resolved.destination);
    }

    public async validateStakeProjection(projectRoot: string, outDir?: string): Promise<{readonly plan: FormatConversionPlan; readonly operation: PreparedStakeProjectionOperation} | undefined> {
        const operation = await this.prepareStakeProjection(projectRoot, outDir);
        return operation === undefined ? undefined : {plan: operation.plan, operation};
    }

    /**
     * Advanced Outcome Library inputs use the same prepared Stake lifecycle as
     * a Blueprint/package goal.  `destinationPath` is already resolved by the
     * calling Studio boundary, so selecting a library never changes the final
     * destination that preflight inspected.
     */
    public async validateStakeProjectionSource(sourcePath: string, destinationPath: string): Promise<{readonly plan: FormatConversionPlan; readonly operation: PreparedStakeProjectionOperation} | undefined> {
        const source = await resolveStudioProjectSource(this.resolveProject, sourcePath);
        if (source === undefined) return undefined;
        const operation = await this.stakeProjection.prepareOperation(source, destinationPath);
        return {plan: operation.plan, operation};
    }

    public async buildStakeProjectionSource(
        sourcePath: string,
        destinationPath: string,
        options?: BuildOutputOptions,
    ): Promise<StudioBuildView> {
        const source = await resolveStudioProjectSource(this.resolveProject, sourcePath);
        if (source === undefined) {
            return {
                status: "error",
                message: `"${sourcePath}" was not recognized as a POKIE project.`,
                plan: createUnresolvedRuntimePlan(sourcePath, "stakeAdapter", destinationPath),
            };
        }
        const operation = await this.stakeProjection.prepareOperation(source, destinationPath, options);
        return this.executeStakeProjection(operation, options);
    }

    /** Execute a previously validated Studio Stake operation without preparing another plan. */
    public executeStakeProjection(operation: PreparedStakeProjectionOperation, options?: BuildOutputOptions): Promise<StudioBuildView> {
        return this.buildResolved(operation.source, "stakeAdapter", operation.destinationPath, options, operation);
    }

    // Executes a real build against the active project -- resolves `projectRoot` into a PokieProject
    // exactly like BuildCommand does, re-checks the same capability listTargets()/preview() already reported
    // (so a stale client-side target list or preview can never trigger a build the registry itself would
    // reject), then hands off to BuildOutputBuilderRegistry.build() with `outDir` defaulted the same way a bare
    // `pokie build <project> --target <target>` (no --out) is. A destination conflict surfaces as its own
    // "conflict" status (never a bare 500) since BuildConflictError is the one error every concrete
    // BuildOutputBuilder throws for "destination already occupied" -- see assertBuildDestinationAvailable's
    // own doc comment.
    public async build(
        projectRoot: string,
        target: OutputFormat,
        outDir?: string,
        options?: BuildOutputOptions,
    ): Promise<StudioBuildView> {
        const resolved = await this.resolveForTarget(projectRoot, target, outDir);
        if (resolved === undefined) {
            const plan = createUnresolvedRuntimePlan(projectRoot, target, outDir);
            return {status: "error", message: `"${projectRoot}" was not recognized as a POKIE project.`, plan};
        }
        return this.buildResolved(resolved.project, target, resolved.destination, options);
    }

    public async buildResolved(
        project: PokieProject,
        target: OutputFormat,
        destination: string,
        options?: BuildOutputOptions,
        preparedStakeOperation?: PreparedStakeProjectionOperation,
        preparedPlan?: FormatConversionPlan,
    ): Promise<StudioBuildView> {
        // Directory targets deliberately accept a caller-created empty
        // destination.  It is not owned by this operation, even though its
        // contents will be, so a later Studio registration failure must leave
        // that directory in place.
        const outputDestinationExisted = fs.existsSync(destination);

        const operation = target === "stakeAdapter"
            ? preparedStakeOperation ?? await this.stakeProjection.prepareOperation(project, destination, options)
            : undefined;
        let plan: FormatConversionPlan;
        try {
            plan = preparedPlan ?? operation?.plan ?? await this.plan(project, target, destination, options);
            assertBuildNotCancelled(options);
        } catch (error) {
            plan = new FormatConversionPlanner().plan(project, target, {destinationPath: destination});
            return error instanceof BuildCancelledError ? {status: "cancelled", message: "Build cancelled before publication.", plan} : {status: "error", message: error instanceof Error ? error.message : String(error), plan};
        }
        if (plan.status === "unavailable") {
            return {status: "unsupported", target, message: this.describePlanDiagnostic(plan), plan};
        }
        if (plan.status === "conflict") return {status: "conflict", target, message: plan.diagnostic!.message, plan};
        const destinationProblem = describeFileTargetDestinationProblem(target, destination);
        if (destinationProblem !== undefined) return {status: "error", message: destinationProblem, plan};

        try {
            const result = target === "stakeAdapter"
                ? await this.stakeProjection.executeOperation(operation!, options)
                : await this.registry.executePlan(plan, project, destination, options);
            // Blueprint -> Outcome and Blueprint -> Stake both return the exact managed Outcome Project
            // the registry generated or reopened. Register it with Studio before reporting success; no
            // Studio-only outcome-path index is maintained here.
            const managedProjectRoots = new Set([
                ...this.durableManagedRoots(result),
                // A PAR import's Blueprint is itself a durable Studio project,
                // not merely a transient prerequisite like an Outcome bundle.
                ...(target === "blueprint" || project.type === "parWorkbook" || plan.packageExtraction ? [result.outputPath] : []),
                // Every PAR-derived terminal artifact owns a durable imported
                // Blueprint.  Register that model as well as the terminal so
                // a restart can reopen its workbook/evidence provenance.
                ...(result.importedBlueprintPath === undefined ? [] : [result.importedBlueprintPath]),
            ]);
            const registeredRoots: string[] = [];
            try {
                // The registry writer has completed, but this build is still
                // inside Studio's publication transaction until every owned
                // project has been registered.  Keep this boundary inside the
                // rollback owner so cancellation cannot strand a module or
                // one of its companion publications.
                assertBuildNotCancelled(options);
                const provenance = await this.parImportRegistrationProvenance(result.conversionEvidencePath);
                for (const projectRoot of managedProjectRoots) {
                    assertBuildNotCancelled(options);
                    await this.registerManagedProject(
                        projectRoot,
                        // The terminal and the durable imported Blueprint both
                        // retain the same workbook/evidence provenance.
                        projectRoot === result.outputPath || projectRoot === result.importedBlueprintPath ? provenance : undefined,
                    );
                    registeredRoots.push(projectRoot);
                    assertBuildNotCancelled(options);
                }
            } catch (error) {
                // A Studio build is not successful until every operation-owned
                // publication is registered.  A managed Outcome may have been
                // registered by its generator before Studio reaches this loop,
                // so rollback is based on the selected plan's ownership, not
                // only the subset of callbacks that happened to return first.
                await this.rollbackRegistrationFailure(result, plan, registeredRoots, outputDestinationExisted);
                throw error;
            }
            return {
                status: "ok",
                target,
                outputPath: result.outputPath,
                outputKind: destinationKindFor(target),
                sourceType: project.type,
                plan: result.packageExtraction ? {...plan, packageExtraction: result.packageExtraction} : plan,
                ...(result.preflight !== undefined
                    ? {
                        preflight: {
                            ...(result.preflight.estimatedItemCount !== undefined
                                ? {estimatedItemCount: result.preflight.estimatedItemCount.toString()}
                                : {}),
                            ...(result.preflight.estimatedBytes !== undefined ? {estimatedBytes: result.preflight.estimatedBytes.toString()} : {}),
                            ...(result.preflight.complexityWarning !== undefined ? {complexityWarning: result.preflight.complexityWarning} : {}),
                        },
                    }
                    : {}),
                ...(result.reusedCompatibleProject
                    ? {
                        requestedDestinationPath: result.requestedDestinationPath,
                        reusedCompatibleProject: true,
                    }
                    : {}),
                ...(result.parConversion === undefined ? {} : {parConversion: result.parConversion}),
                ...(result.importedBlueprintPath !== undefined ? {importedBlueprintPath: result.importedBlueprintPath} : {}),
                ...(result.conversionEvidencePath !== undefined ? {conversionEvidencePath: result.conversionEvidencePath} : {}),
                ...(result.stakeManifest !== undefined ? {stakeManifest: result.stakeManifest} : {}),
                ...(result.stakeFiles !== undefined || result.stakeManifest !== undefined ? {stakeFiles: result.stakeFiles ?? []} : {}),
                ...(operation === undefined ? {} : {stakePrerequisiteProvenance: this.stakePrerequisiteProvenance(operation, result)}),
            };
        } catch (error) {
            if (error instanceof BuildConflictError) {
                return {status: "conflict", target, message: error.message, plan};
            }
            if (error instanceof BuildCancelledError) {
                return {status: "cancelled", message: "Build was cancelled.", plan};
            }
            return {status: "error", message: error instanceof Error ? error.message : String(error), plan};
        }
    }

    // Starts independently from the request that created it, so a client can observe the preflight and
    // every running update rather than waiting for one terminal HTTP response.  Retention is bounded;
    // active jobs are never evicted.
    public start(projectRoot: string, target: OutputFormat, outDir?: string, deferExecution = false): StudioBuildStartResult {
        // A direct service caller has the same no-job boundary as the HTTP
        // route: a WASM path must never receive an id, destination, staging
        // plan, or queued builder merely to fail later.
        if (isWasmComponentFile(projectRoot)) {
            return {status: "unsupported", message: describeWasmLifecycleBoundary(projectRoot, "build a POKIE game package")};
        }
        return this.startOperation(projectRoot, target, outDir, undefined, undefined, deferExecution);
    }

    /** Consume a preview-issued operation, rejecting stale or cross-project handles. */
    public async startPreparedStakeProjection(projectRoot: string, preparedOperationId: string, deferExecution = false): Promise<StudioPreparedStakeProjectionStartResult> {
        projectRoot = canonicalStudioProjectIdentity(projectRoot);
        const prepared = this.preparedStakeOperations.get(preparedOperationId);
        if (prepared === undefined || prepared.projectRoot !== projectRoot) return {status: "stale"};

        // A prepared Stake operation is only a preflight snapshot. Re-resolve
        // immediately before allocating its job so a package path replaced by
        // any WASM component cannot consume the retained operation.
        try {
            const current = await resolveStudioProjectSource(this.resolveProject, projectRoot);
            if (current?.type === "wasm") {
                return {
                    status: "unsupported",
                    message: describeUnsupportedProjectOperation(current, "build a Stake Engine export")?.message
                        ?? describeWasmLifecycleBoundary(projectRoot, "build a Stake Engine export"),
                };
            }
            if (current === undefined && isWasmComponentFile(projectRoot)) {
                return {status: "unsupported", message: describeWasmLifecycleBoundary(projectRoot, "build a Stake Engine export")};
            }
            if (current === undefined) return {status: "stale"};
        } catch {
            if (isWasmComponentFile(projectRoot)) {
                return {status: "unsupported", message: describeWasmLifecycleBoundary(projectRoot, "build a Stake Engine export")};
            }
            return {status: "stale"};
        }
        this.preparedStakeOperations.delete(preparedOperationId);
        return this.startOperation(projectRoot, "stakeAdapter", prepared.operation.destinationPath, prepared.operation, undefined, deferExecution);
    }

    /** Returns the destination bound by a preview without exposing its operation. */
    public preparedStakeProjectionDestination(projectRoot: string, preparedOperationId: string): string | undefined {
        projectRoot = canonicalStudioProjectIdentity(projectRoot);
        const prepared = this.preparedStakeOperations.get(preparedOperationId);
        return prepared?.projectRoot === projectRoot ? prepared.operation.destinationPath : undefined;
    }

    /** Consume only the extraction and destination the user reviewed. Execution revalidates its full graph. */
    public startPreparedExtraction(projectRoot: string, preparedOperationId: string, outDir?: string, deferExecution = false): StudioPreparedStakeProjectionStartResult {
        const prepared = this.preparedExtractions.get(preparedOperationId);
        if (prepared === undefined || prepared.projectRoot !== canonicalStudioProjectIdentity(projectRoot) ||
            prepared.destination !== path.resolve(outDir ?? resolveDefaultDestination(prepared.project.rootPath, "blueprint"))) return {status: "stale"};
        this.preparedExtractions.delete(preparedOperationId);
        return this.startOperation(projectRoot, "blueprint", prepared.destination, undefined, prepared, deferExecution);
    }

    /** Studio acknowledges the allocated ID before permitting any writer to execute. */
    public activateForProject(projectRoot: string, id: string): StudioBuildJobView | undefined {
        const record = this.jobs.get(id);
        if (record?.projectRoot !== canonicalStudioProjectIdentity(projectRoot)) return undefined;
        this.executeRecord(record);
        return this.toJobView(record);
    }

    public getStatusForProject(projectRoot: string, id: string): StudioBuildJobView | undefined {
        projectRoot = canonicalStudioProjectIdentity(projectRoot);
        const record = this.jobs.get(id);
        if (record?.projectRoot === projectRoot) return this.toJobView(record);
        const common = this.jobService?.get(projectRoot, id);
        return common?.operation === "artifact-build" ? this.projectDurableJob(common) : undefined;
    }

    /** The one file a completed single-file build (PAR workbook, game design JSON, WASM module) produced. */
    public getDownloadForProject(projectRoot: string, id: string):
        | {readonly status: "ok"; readonly path: string; readonly filename: string}
        | {readonly status: "not-found"}
        | {readonly status: "not-ready"} {
        const job = this.getStatusForProject(projectRoot, id);
        if (job === undefined) return {status: "not-found"};
        if (job.status !== "completed" || job.result?.status !== "ok" || job.result.outputKind !== "file") return {status: "not-ready"};
        return {status: "ok", path: job.result.outputPath, filename: path.basename(job.result.outputPath)};
    }

    public cancelForProject(projectRoot: string, id: string): StudioBuildJobView | undefined {
        projectRoot = canonicalStudioProjectIdentity(projectRoot);
        const record = this.jobs.get(id);
        if (record === undefined || record.projectRoot !== projectRoot) {
            const common = this.jobService?.cancel(projectRoot, id);
            return common?.operation === "artifact-build" ? this.projectDurableJob(common) : undefined;
        }
        if (record.status === "queued" || record.status === "running") {
            this.jobService?.cancel(projectRoot, id);
            record.cancellationRequested = true;
            record.controller.abort();
            this.executeRecord(record);
        }
        return this.toJobView(record);
    }

    public async cancelActiveForProject(projectRoot: string): Promise<void> {
        const preflightDrain = this.preflight?.cancelForProject(projectRoot);
        projectRoot = canonicalStudioProjectIdentity(projectRoot);
        for (const record of this.jobs.values()) {
            if (record.projectRoot === projectRoot && (record.status === "queued" || record.status === "running")) {
                this.jobService?.cancel(projectRoot, record.id);
                record.cancellationRequested = true;
                record.controller.abort();
                this.executeRecord(record);
            }
        }
        await preflightDrain;
    }

    public async cancelAll(): Promise<void> {
        for (const record of this.jobs.values()) {
            if (record.status === "queued" || record.status === "running") {
                this.jobService?.cancel(record.projectRoot, record.id);
                record.cancellationRequested = true;
                record.controller.abort();
                this.executeRecord(record);
            }
        }
        await this.preflight?.cancelAll();
        await this.pendingExecutions.settle();
    }

    private startOperation(
        projectRoot: string,
        target: OutputFormat,
        outDir?: string,
        preparedStakeOperation?: PreparedStakeProjectionOperation,
        preparedExtraction?: PreparedExtractionRecord,
        deferExecution = false,
    ): StudioBuildStartResult {
        projectRoot = canonicalStudioProjectIdentity(projectRoot);
        this.trimTerminalJobs();
        const common = this.jobService?.start({
            projectId: projectRoot,
            operation: "artifact-build",
            request: {target, ...(outDir === undefined ? {} : {outDir})},
            // `target` describes the builder, not the resource it locks.
            // Two builders spelling the same output as "out", "./out", or
            // an absolute path must share one common durable conflict key.
            conflictKey: `artifact:${path.resolve(outDir ?? resolveDefaultDestination(projectRoot, target))}`,
            recoveryOnRestart: {action: "rebuild", reason: "Output publication cannot safely resume after Studio restarts. Rebuild from the captured target and destination."},
        });
        if (common?.status === "conflict") return {status: "conflict", activeJobId: common.activeJobId};
        if (common?.status === "reattached") {
            const existing = this.jobs.get(common.job.id);
            return {status: "created", job: existing?.projectRoot === projectRoot ? this.toJobView(existing) : this.projectDurableJob(common.job)};
        }
        const record: StudioBuildJobRecord = {
            // Legacy direct callers still receive an opaque prefixed id. Once
            // attached, the durable common job id is the compatibility id.
            id: common?.status === "created" ? common.job.id : `artifact-${crypto.randomUUID()}`,
            projectRoot,
            target,
            status: "queued",
            cancellationRequested: false,
            controller: new AbortController(),
            preparedStakeOperation,
            preparedExtraction,
            outDir,
            executionStarted: false,
        };
        this.jobs.set(record.id, record);
        if (!deferExecution) this.executeRecord(record);
        return {status: "created", job: this.toJobView(record)};
    }

    private executeRecord(record: StudioBuildJobRecord): void {
        if (record.executionStarted || (record.status !== "queued" && record.status !== "running")) return;
        record.executionStarted = true;
        this.pendingExecutions.track(Promise.resolve().then(() => this.run(record, record.outDir)));
    }

    private async run(record: StudioBuildJobRecord, outDir: string | undefined): Promise<void> {
        record.status = "running";
        this.jobService?.markRunning(record.id);
        this.jobService?.progress(record.id, {stage: "preparing", unit: "work", current: "indeterminate", total: "indeterminate"});
        const options: BuildOutputOptions = {
            signal: record.controller.signal,
            onProgress: (progress) => {
                const next = toProgressView(progress);
                // Builders normally report preflight once and subsequent running callbacks without
                // repeating it. Keep that estimate attached to the latest live snapshot so a poller
                // cannot miss it between the two callbacks.
                record.progress = next.preflight === undefined && record.progress?.preflight !== undefined
                    ? {...next, preflight: record.progress.preflight}
                    : next;
                this.jobService?.progress(record.id, {
                    stage: next.phase ?? next.message ?? next.status,
                    unit: next.unit ?? "work",
                    current: next.completed ?? "indeterminate",
                    total: next.unit === undefined ? "indeterminate" : next.total ?? "indeterminate",
                    ...(next.message === undefined ? {} : {message: next.message}),
                });
            },
        };
        let result: StudioBuildView;
        if (record.controller.signal.aborted) result = {
            status: "cancelled", message: "Build cancelled before execution.",
            plan: record.preparedExtraction?.plan ?? record.preparedStakeOperation?.plan ?? createUnresolvedRuntimePlan(record.projectRoot, record.target, outDir),
        };
        else if (record.preparedExtraction !== undefined) result = await this.buildResolved(record.preparedExtraction.project, "blueprint", record.preparedExtraction.destination, options, undefined, record.preparedExtraction.plan);
        else if (record.preparedStakeOperation !== undefined) result = await this.executeStakeProjection(record.preparedStakeOperation, options);
        else result = await this.build(record.projectRoot, record.target, outDir, options);
        const status = terminalStatusFor(result);
        Object.assign(record, {result, status});
        if (status === "completed") {
            const resultView = result as Extract<StudioBuildView, {status: "ok"}>;
            this.jobService?.complete(record.id, {
                summary: "Artifact build completed.",
                outputs: [{path: resultView.outputPath, label: "Built artifact"}],
                // The old job map is only a live-executor convenience.  Keep
                // the compatibility DTO in the common durable record so an
                // Artifact Build card and legacy route remain useful after a
                // Studio process restart.
                detail: {target: record.target, outputKind: resultView.outputKind, result: resultView},
            });
        } else if (status === "cancelled") {
            this.jobService?.cancelled(record.id, {summary: "Build cancelled after staging cleanup.", detail: {result}}, {action: "rebuild", reason: "Rebuild the output from its captured target and destination."});
        } else {
            // Keep the job card useful: "Artifact build failed" alone hid actionable destination
            // conflicts (for example an existing PAR workbook) behind the technical detail disclosure.
            const failureSummary = result.status !== "ok" ? result.message : "Artifact build failed.";
            const recovery = result.status !== "ok" ? result.plan.diagnostic?.recovery : undefined;
            this.jobService?.fail(record.id, failureSummary, {action: "rebuild", reason: recovery ?? "Resolve the reported build problem and refresh the preview before rebuilding."}, {summary: failureSummary, detail: {result}});
        }
    }

    private toJobView(record: StudioBuildJobRecord): StudioBuildJobView {
        const view: StudioBuildJobView = {
            id: record.id,
            target: record.target,
            status: record.status,
            cancellationRequested: record.cancellationRequested,
            ...(record.progress !== undefined ? {progress: record.progress} : {}),
            ...(record.result !== undefined ? {result: record.result} : {}),
        };
        const common = this.jobService?.get(record.projectRoot, record.id);
        if (common?.operation !== "artifact-build") return view;
        return {
            ...view,
            status: common.status,
            cancellationRequested: record.cancellationRequested || common.status === "cancelling",
            ...(common.error === undefined ? {} : {error: common.error}),
            ...(common.recovery === undefined ? {} : {recovery: common.recovery}),
        };
    }

    private projectDurableJob(job: StudioJobView): StudioBuildJobView {
        const result = artifactResultFromDurableJob(job);
        return {
            id: job.id,
            target: job.request.target as OutputFormat,
            status: job.status,
            cancellationRequested: job.status === "cancelling",
            ...(result === undefined ? {} : {result}),
            ...(job.error === undefined ? {} : {error: job.error}),
            ...(job.recovery === undefined ? {} : {recovery: job.recovery}),
        };
    }

    private trimTerminalJobs(): void {
        const terminal = Array.from(this.jobs.values()).filter((job) => job.status !== "queued" && job.status !== "running");
        while (terminal.length >= 20) {
            const oldest = terminal.shift();
            if (oldest !== undefined) this.jobs.delete(oldest.id);
        }
    }

    private retainPreparedExtraction(projectRoot: string, project: PokieProject, destination: string, plan: FormatConversionPlan): string {
        const id = `extraction-${crypto.randomUUID()}`;
        // Do not share a mutable public DTO with the retained publication authority.
        // Resolver provenance is deliberately non-enumerable; copy it explicitly before cloning.
        this.preparedExtractions.set(id, {projectRoot: canonicalStudioProjectIdentity(projectRoot), project: structuredClone({...project, configurationProvenance: project.configurationProvenance}), destination: path.resolve(destination), plan: structuredClone(plan)});
        while (this.preparedExtractions.size > 20) this.preparedExtractions.delete(this.preparedExtractions.keys().next().value!);
        return id;
    }

    private retainPreparedStakeOperation(projectRoot: string, operation: PreparedStakeProjectionOperation): string {
        const id = `stake-${this.nextPreparedStakeOperationId++}`;
        this.preparedStakeOperations.set(id, {projectRoot, operation});
        while (this.preparedStakeOperations.size > 20) {
            const oldest = this.preparedStakeOperations.keys().next().value as string | undefined;
            if (oldest === undefined) break;
            this.preparedStakeOperations.delete(oldest);
        }
        return id;
    }

    private stakePreflightView(operation: PreparedStakeProjectionOperation): {
        readonly route: "reuse" | "generate" | "publish";
        readonly selectedPrerequisiteLocation?: string;
        readonly estimatedItemCount?: string;
        readonly estimatedBytes?: string;
        readonly complexityWarning?: string;
        readonly unavailableMetrics?: readonly string[];
        readonly warnings: readonly string[];
    } {
        const warnings: string[] = [];
        if (operation.preflight.route === "reuse") {
            warnings.push("A compatible managed Outcome Library will be reused.");
        }
        if (operation.preflight.route === "generate") {
            warnings.push("A compatible Outcome Library will be generated before Stake publication.");
        }
        return {
            route: operation.preflight.route,
            ...(operation.preflight.selectedPrerequisiteLocation === undefined ? {} : {selectedPrerequisiteLocation: operation.preflight.selectedPrerequisiteLocation}),
            ...(operation.preflight.estimatedItemCount === undefined ? {} : {estimatedItemCount: operation.preflight.estimatedItemCount.toString()}),
            ...(operation.preflight.estimatedBytes === undefined ? {} : {estimatedBytes: operation.preflight.estimatedBytes.toString()}),
            ...(operation.preflight.complexityWarning === undefined ? {} : {complexityWarning: operation.preflight.complexityWarning}),
            ...(operation.preflight.unavailableMetrics === undefined ? {} : {unavailableMetrics: operation.preflight.unavailableMetrics}),
            warnings,
        };
    }

    private stakePrerequisiteProvenance(
        operation: PreparedStakeProjectionOperation,
        result: import("@fromstan/pokie").BuildOutputResult,
    ): NonNullable<Extract<StudioBuildView, {readonly status: "ok"}>["stakePrerequisiteProvenance"]> {
        const source = operation.plan.source.configurationProvenance;
        const ownership = requireManagedOutcomeProjectOwnership(result)[0];
        let disposition: "borrowed" | "owned" | "transient" | "none" = "none";
        if (operation.preflight.route === "reuse") disposition = "borrowed";
        else if (operation.preflight.route === "generate") disposition = "owned";
        return {
            route: operation.preflight.route,
            ...(operation.preflight.selectedPrerequisiteLocation === undefined
                ? {selectedPrerequisiteLocation: ownership?.rootPath ?? result.prerequisiteProjectRoots?.[0]}
                : {selectedPrerequisiteLocation: operation.preflight.selectedPrerequisiteLocation}),
            disposition: ownership?.disposition ?? disposition,
            ...(source?.gameId === undefined ? {} : {sourceGameId: source.gameId}),
            ...(source?.gameVersion === undefined ? {} : {sourceGameVersion: source.gameVersion}),
            ...(source?.configurationHash === undefined ? {} : {sourceConfigurationHash: source.configurationHash}),
            ...(source?.pokieVersion === undefined ? {} : {sourcePokieVersion: source.pokieVersion}),
            ...(source?.generationSemantics === undefined ? {} : {generationSemantics: source.generationSemantics}),
            ...(source?.sampleCount === undefined ? {} : {sampleCount: source.sampleCount}),
            ...(source?.sampleSeed === undefined ? {} : {sampleSeed: source.sampleSeed}),
            ...(source?.maxExactOutcomeSpaceSize === undefined ? {} : {maxExactOutcomeSpaceSize: source.maxExactOutcomeSpaceSize}),
            ...(source?.compatibilityPolicyVersion === undefined ? {} : {compatibilityPolicyVersion: source.compatibilityPolicyVersion}),
        };
    }

    private plan(project: PokieProject, target: OutputFormat, destinationPath?: string, options?: BuildOutputOptions): Promise<FormatConversionPlan> {
        return target === "stakeAdapter"
            ? this.stakeProjection.prepare(project, destinationPath, options)
            : this.registry.preparePlan(project, target, {destinationPath, outcomeLibraryGeneration: options?.outcomeLibraryGeneration, signal: options?.signal});
    }

    // Resolves `projectRoot` into a PokieProject and `target`'s own default destination -- the exact same
    // resolve/default-destination steps both preview() and build() need before they diverge into "just check"
    // vs. "actually write". Returns `undefined` for an unrecognized project (both callers report their own
    // "error" status for that).
    private async resolveForTarget(
        projectRoot: string,
        target: OutputFormat,
        outDir: string | undefined,
    ): Promise<{project: PokieProject; destination: string} | undefined> {
        const project = await resolveStudioProjectSource(this.resolveProject, projectRoot);
        if (project === undefined) {
            return undefined;
        }
        return {project, destination: path.resolve(outDir ?? resolveDefaultDestination(project.rootPath, target))};
    }

    private describePlanDiagnostic(plan: FormatConversionPlan): string {
        const diagnostic = plan.diagnostic;
        return diagnostic === undefined
            ? "Format conversion is unavailable."
            : describeFormatConversionPlanDiagnostic(plan) ?? `${diagnostic.message} Next: ${diagnostic.recovery}`;
    }

    private targetPlannerFields(plan: FormatConversionPlan): {readonly diagnostic?: string; readonly plan: FormatConversionPlan} {
        if (plan.status === "unavailable") return {diagnostic: this.describePlanDiagnostic(plan), plan};
        return {plan};
    }

    private async rollbackRegistrationFailure(
        result: import("@fromstan/pokie").BuildOutputResult,
        plan: FormatConversionPlan,
        registeredRoots: readonly string[],
        outputDestinationExisted: boolean,
    ): Promise<void> {
        const managedOwnership = requireManagedOutcomeProjectOwnership(result);
        const ownedManagedRoots = managedOwnership
            .filter((entry) => entry.disposition === "owned")
            .map((entry) => entry.rootPath);
        // The terminal is always newly allocated after the registry's
        // destination check.  The imported Blueprint is likewise a fresh
        // durable PAR intermediate. Generated prerequisite roots are owned by
        // this operation; reused managed outcomes are deliberately excluded.
        const ownedRoots = new Set<string>([
            result.outputPath,
            ...(result.importedBlueprintPath === undefined ? [] : [result.importedBlueprintPath]),
            ...ownedManagedRoots,
        ]);

        const rollbackRoots = [
            // Do not limit this to `registeredRoots`: ManagedOutcomeProjectService
            // can register generated roots while materializing them, before the
            // Studio-level registration loop starts.
            ...new Set([...registeredRoots, ...ownedRoots]).values(),
        ].sort((left, right) => right.length - left.length);
        const registrationCleanupErrors: unknown[] = [];
        for (const projectRoot of rollbackRoots) {
            if (!ownedRoots.has(projectRoot)) continue;
            await this.unregisterManagedProject(projectRoot).catch((error: unknown) => {
                registrationCleanupErrors.push(error);
            });
            // The registry may have registered a generated Outcome before
            // Studio reaches its own project-registration loop.  Releasing
            // that record is a separate operation from removing the root: a
            // deleted bundle must never remain advertised as reusable.
            const ownership = managedOwnership.find((entry) => entry.rootPath === projectRoot && entry.disposition === "owned");
            if (ownership !== undefined) {
                const registry = this.registry as BuildOutputBuilderRegistry & {
                    releaseManagedOutcomeProject?: (sourceRootPath: string, rootPath: string) => Promise<void>;
                };
                if (registry.releaseManagedOutcomeProject !== undefined) {
                    await registry.releaseManagedOutcomeProject(ownership.sourceRootPath, projectRoot).catch((error: unknown) => {
                        registrationCleanupErrors.push(error);
                    });
                }
            }
            if (projectRoot === result.outputPath && (plan.target.kind === "stakeAdapter" || result.publishedStakeDirectoryOwnership !== undefined)) continue;
            if (result.publishedDirectoryOwnership?.some(entry => projectRoot === entry.path) || result.publishedFileOwnership?.some(entry => entry.path === projectRoot)) continue;
            if (projectRoot === result.outputPath && outputDestinationExisted) {
                // The destination was a caller-owned empty directory at
                // preflight.  Remove only this operation's publication and
                // preserve the destination itself for its owner.
                await fs.promises.readdir(projectRoot)
                    .then((entries) => Promise.all(entries.map((entry) => fs.promises.rm(path.join(projectRoot, entry), {recursive: true, force: true}))))
                    .catch(() => undefined);
            } else {
                await fs.promises.rm(projectRoot, {recursive: true, force: true}).catch(() => undefined);
            }
            await fs.promises.rm(`${projectRoot}.conversion-evidence.json`, {force: true}).catch(() => undefined);
        }
        const assertRegistrationCleanup = (): void => {
            if (registrationCleanupErrors.length) throw new Error(`Could not confirm Studio registration rollback: ${registrationCleanupErrors.map(error => error instanceof Error ? error.message : String(error)).join("; ")}`);
        };
        if (result.publishedStakeDirectoryOwnership !== undefined || result.publishedDirectoryOwnership !== undefined || result.publishedFileOwnership !== undefined) {
            await rollbackArtifactPublication(result);
            assertRegistrationCleanup();
            return;
        }
        if ((plan.target.kind === "wasm" || (plan.target.kind === "parWorkbook" && plan.packageExtraction)) && !outputDestinationExisted) {
            // WASM publication has a file module plus integrity and PAR
            // companions. They are allocated together by this operation, so
            // no partially published component may survive failed Studio
            // registration or post-writer cancellation.
            await Promise.all([
                ...(plan.target.kind === "wasm" ? [fs.promises.rm(wasmComponentInfoCompanionPath(result.outputPath), {force: true})] : []),
                fs.promises.rm(`${result.outputPath}.pokie`, {recursive: true, force: true}),
            ]).catch(() => undefined);
        }
        assertRegistrationCleanup();
    }

    private durableManagedRoots(result: import("@fromstan/pokie").BuildOutputResult): readonly string[] {
        const ownership = requireManagedOutcomeProjectOwnership(result);
        const transient = new Set(ownership.filter((entry) => entry.disposition === "transient").map((entry) => entry.rootPath));
        return Array.from(new Set([...(result.prerequisiteProjectRoots ?? []), ...(result.managedProjectRoots ?? [])]))
            .filter((root) => !transient.has(root));
    }

    private async parImportRegistrationProvenance(conversionEvidencePath: string | undefined): Promise<{readonly sourceWorkbookPath?: string; readonly conversionEvidencePath?: string} | undefined> {
        if (conversionEvidencePath === undefined) return undefined;
        try {
            const fs = await import("fs");
            const evidence = JSON.parse(await fs.promises.readFile(conversionEvidencePath, "utf8")) as {sourceWorkbook?: unknown};
            return {
                conversionEvidencePath,
                ...(typeof evidence.sourceWorkbook === "string" ? {sourceWorkbookPath: evidence.sourceWorkbook} : {}),
            };
        } catch {
            // The artifact result remains authoritative; registration simply
            // cannot claim provenance it could not inspect.
            return {conversionEvidencePath};
        }
    }
}

function artifactResultFromDurableJob(job: StudioJobView): StudioBuildView | undefined {
    const result = job.result?.detail?.result;
    return typeof result === "object" && result !== null && "status" in result ? result as StudioBuildView : undefined;
}

function terminalStatusFor(result: StudioBuildView): "completed" | "failed" | "cancelled" {
    if (result.status === "cancelled") return "cancelled";
    return result.status === "ok" ? "completed" : "failed";
}

type StudioBuildJobRecord = {
    readonly id: string;
    readonly projectRoot: string;
    readonly target: OutputFormat;
    status: "queued" | "running" | "completed" | "failed" | "cancelled";
    cancellationRequested: boolean;
    executionStarted: boolean;
    readonly outDir?: string;
    readonly controller: AbortController;
    readonly preparedStakeOperation?: PreparedStakeProjectionOperation;
    readonly preparedExtraction?: PreparedExtractionRecord;
    progress?: StudioBuildProgressView;
    result?: StudioBuildView;
};

type PreparedStakeOperationRecord = {
    readonly projectRoot: string;
    readonly operation: PreparedStakeProjectionOperation;
};

function toProgressView(progress: BuildProgress): StudioBuildProgressView {
    return {
        status: progress.status,
        ...(progress.phase === undefined ? {} : {phase: progress.phase}),
        ...(progress.unit === undefined ? {} : {unit: progress.unit}),
        ...(progress.completed !== undefined ? {completed: progress.completed.toString()} : {}),
        ...(progress.total !== undefined ? {total: progress.total.toString()} : {}),
        ...(progress.preflight !== undefined
            ? {
                preflight: {
                    ...(progress.preflight.estimatedItemCount !== undefined ? {estimatedItemCount: progress.preflight.estimatedItemCount.toString()} : {}),
                    ...(progress.preflight.estimatedBytes !== undefined ? {estimatedBytes: progress.preflight.estimatedBytes.toString()} : {}),
                    ...(progress.preflight.complexityWarning !== undefined ? {complexityWarning: progress.preflight.complexityWarning} : {}),
                },
            }
            : {}),
        ...(progress.message !== undefined ? {message: progress.message} : {}),
    };
}

type PreparedExtractionRecord = {readonly projectRoot: string; readonly project: PokieProject; readonly destination: string; readonly plan: FormatConversionPlan};
