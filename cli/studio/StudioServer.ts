import {StudioOptimizationService} from "./optimization/StudioOptimizationService.js";
import {StudioWasmBrowserService} from "./wasm/StudioWasmBrowserService.js";
import {describeValidationSourceChanges, readValidationSourceSnapshot} from "../validation/readValidationSourceRevision.js";
import {AdvancedModelSourceValidator, type AdvancedModelSourceValidating} from "../../src/validation/AdvancedModelSourceValidator.js";
import type {AdvancedModelValidationReport} from "../../src/validation/AdvancedModelValidation.js";
import {StudioAdvancedValidationWorker} from "./validation/StudioAdvancedValidationWorker.js";
import {compareMathDefinitions} from "../../src/diff/MathDefinitionSourceReader.js";
import type {MathDefinitionDiff} from "../../src/diff/MathDefinitionDiff.js";
import {
    FormatConversionPlan,
    GameBlueprint,
    GamePackageInspecting,
    GamePackageInspectionReport,
    GamePackageInspector,
    loadPokieGame,
    ManagedOutcomeProjectService,
    OutcomeSourceProjectAnalyzer,
    OutcomeSourceProjectAnalyzing,
    PokieDevServerAddress,
    PokieGamePackageValidating,
    PokieGamePackageValidationReport,
    PokieGamePackageValidator,
    ParSheetImporter,
    PokieJsonRoundRecordProjector,
    PokieProject,
    PreGeneratedRoundReplayDescriptor,
    ProjectTargetResolver,
    readWasmComponentInfo,
    describeUnsupportedProjectOperation,
    describeUnavailableWasmComponent,
    isWasmComponentFile,
    RoundRecord,
    RoundRecordValidator,
    sampleOutcomeSourceProject,
    replayOutcomeSourceProject,
    SecureWeightedOutcomeRandomSource,
    SeededWeightedOutcomeRandomSource,
    BUILD_OPERATION,
    CERTIFICATION_BUILD_OPERATION,
    CERTIFICATION_VALIDATE_OPERATION,
    computeGameBlueprintHash,
    loadGameBlueprint,
    DEPLOYMENT_TARGETS_OPERATION,
    FAIRNESS_CONFIGURE_OPERATION,
    FAIRNESS_GENERATE_OPERATION,
    FAIRNESS_VERIFY_OPERATION,
    OUTCOME_LIBRARY_GENERATE_OPERATION,
    OUTCOME_SOURCE_SAMPLE_OPERATION,
    PLAY_OPERATION,
    REPLAY_OPERATION,
    STAKE_ENGINE_EXPORT_OPERATION,
    SIM_OPERATION,
    STUDIO_OPERATION,
    toCanonicalJson,
    VALIDATE_OPERATION,
    isSimulationReportSet,
    type SimulationReportExactReference,
} from "@fromstan/pokie";
import {deriveDeterministicSeed} from "../../src/pregenerated/internal/deriveDeterministicSeed.js";
import {projectRevision} from "../../src/optimization/internal/optimizationData.js";
import crypto from "crypto";
import fs from "fs";
import http, {IncomingMessage, ServerResponse} from "http";
import path from "path";
import {StudioBuildCheckWorker} from "./build/StudioBuildCheckWorker.js";
import {StudioBuildCheckCleanupError} from "./build/StudioBuildChecking.js";
import {StudioBuildService} from "./build/StudioBuildService.js";
import {matchArtifactBuildJobRoute} from "./build/artifactBuildJobRoute.js";
import {validateBuildRequest, BuildRequestInput} from "./build/validateBuildRequest.js";
import {buildProjectGameModel} from "./blueprint/buildProjectGameModel.js";
import {StudioBlueprintService} from "./blueprint/StudioBlueprintService.js";
import {validateBlueprintBuildRequest, BlueprintBuildRequestInput} from "./blueprint/validateBlueprintBuildRequest.js";
import {validateBlueprintValidationRequest, BlueprintValidationRequestInput} from "./blueprint/validateBlueprintValidationRequest.js";
import {validateLoadBlueprintRequest, LoadBlueprintRequestInput} from "./blueprint/validateLoadBlueprintRequest.js";
import {validateCheckBlueprintSourceRequest, CheckBlueprintSourceRequestInput} from "./blueprint/validateCheckBlueprintSourceRequest.js";
import {validateBlueprintRandomRequest, BlueprintRandomRequestInput} from "./blueprint/validateBlueprintRandomRequest.js";
import {validateParSheetExportRequest, ParSheetExportRequestInput} from "./blueprint/validateParSheetExportRequest.js";
import {validateParSheetImportRequest, ParSheetImportRequestInput} from "./blueprint/validateParSheetImportRequest.js";
import {validateSaveBlueprintRequest, SaveBlueprintRequestInput} from "./blueprint/validateSaveBlueprintRequest.js";
import {
    validateSaveManagedBlueprintRequest,
    SaveManagedBlueprintRequestInput,
} from "./blueprint/validateSaveManagedBlueprintRequest.js";
import {StudioCertificationService} from "./certification/StudioCertificationService.js";
import {validateCertificationBuildRequest, CertificationBuildRequestInput} from "./certification/validateCertificationBuildRequest.js";
import {
    validateCertificationSourceValidateRequest,
    CertificationSourceValidateRequestInput,
} from "./certification/validateCertificationSourceValidateRequest.js";
import {StudioDeploymentService} from "./deployment/StudioDeploymentService.js";
import type {StudioDeploymentRunView} from "./deployment/StudioDeploymentRunView.js";
import {StudioExactMathService} from "./exact/StudioExactMathService.js";
import {validateDeploymentRunRequest, DeploymentRunRequestInput} from "./deployment/validateDeploymentRunRequest.js";
import {createPreparingRuntimePackageResolver, RuntimePackageResolving} from "../runtime/prepareRuntimePackage.js";
import {StudioFairnessService} from "./fairness/StudioFairnessService.js";
import {validateFairnessConfigureRequest, FairnessConfigureRequestInput} from "./fairness/validateFairnessConfigureRequest.js";
import {validateFairnessGenerateRequest, FairnessGenerateRequestInput} from "./fairness/validateFairnessGenerateRequest.js";
import {validateFairnessVerifyRequest, FairnessVerifyRequestInput} from "./fairness/validateFairnessVerifyRequest.js";
import {StudioFsBrowseService} from "./home/StudioFsBrowseService.js";
import {StudioHomeService} from "./home/StudioHomeService.js";
import {StudioNativePickerService} from "./home/StudioNativePickerService.js";
import {validateNativeBrowseRequest, NativeBrowseRequestInput} from "./home/validateNativeBrowseRequest.js";
import {generationRequestKey, StudioOutcomeLibraryGenerateService} from "./outcomeLibrary/StudioOutcomeLibraryGenerateService.js";
import type {StudioOutcomeLibraryGenerateEstimateView} from "./outcomeLibrary/StudioOutcomeLibraryGenerateEstimateView.js";
import {StudioOutcomeLibraryGenerateJobService} from "./outcomeLibrary/StudioOutcomeLibraryGenerateJobService.js";
import {
    validateOutcomeLibraryGenerateEstimateRequest,
    OutcomeLibraryGenerateEstimateRequestInput,
} from "./outcomeLibrary/validateOutcomeLibraryGenerateEstimateRequest.js";
import {validateOutcomeLibraryGenerateRequest, OutcomeLibraryGenerateRequestInput} from "./outcomeLibrary/validateOutcomeLibraryGenerateRequest.js";
import {
    validateOutcomeSourceSampleRequest,
    OutcomeSourceSampleRequestInput,
} from "./outcomeSource/validateOutcomeSourceSampleRequest.js";
import type {StudioDiagnosticsView} from "./StudioDiagnosticsView.js";
import {validateOpenProjectRequest, OpenProjectRequestInput} from "./home/validateOpenProjectRequest.js";
import {loadProjectDashboardContext, type ProjectLocationDescribing} from "./loadProjectDashboardContext.js";
import type {ProjectDashboardContext} from "./ProjectDashboardContext.js";
import {isLoopbackRequest} from "./isLoopbackRequest.js";
import {isPathWithin} from "./isPathWithin.js";
import {openInFileManager} from "../openInFileManager.js";
import {validateOpenFolderRequest, OpenFolderRequestInput} from "./home/validateOpenFolderRequest.js";
import {buildReplayDownload} from "./replay/buildReplayDownload.js";
import type {StudioReplayJobRecord} from "./replay/StudioReplayJobRecord.js";
import type {StudioSimulationJobRecord} from "./simulation/StudioSimulationJobRecord.js";
import {StudioReplayExecutionService} from "./replay/StudioReplayExecutionService.js";
import type {StudioReplayStatus} from "./replay/StudioReplayStatus.js";
import {bindReplayToSimulationReport, validateReplayRequest, ReplayRequestInput} from "./replay/validateReplayRequest.js";
import {StudioPlayService, StudioPlaySpinResult} from "./runtime/StudioPlayService.js";
import {StudioRoundRecorder} from "./runtime/StudioRoundRecorder.js";
import type {StudioRuntimeSessionView} from "./runtime/StudioRuntimeSessionView.js";
import {createDefaultStudioProjectRegistrationService, StudioProjectRegistrationService} from "./StudioProjectRegistrationService.js";
import {validateProjectLocationRequest, ProjectLocationRequestInput} from "./validateProjectLocationRequest.js";
import {validateProjectRegistrationRequest, ProjectRegistrationRequestInput} from "./validateProjectRegistrationRequest.js";
import {validateProjectRelocationRequest, ProjectRelocationRequestInput} from "./validateProjectRelocationRequest.js";
import {validatePlaySessionRequest, PlaySessionRequestInput} from "./runtime/validatePlaySessionRequest.js";
import {validatePlaySpinRequest, PlaySpinRequestInput} from "./runtime/validatePlaySpinRequest.js";
import {validatePlayFindSymbolWinRequest, PlayFindSymbolWinRequestInput} from "./runtime/validatePlayFindSymbolWinRequest.js";
import {validatePlayScenarioRequest, PlayScenarioRequestInput} from "./runtime/validatePlayScenarioRequest.js";
import {buildSimulationReportDownload, isReportDownloadFormat} from "./simulation/buildSimulationReportDownload.js";
import {StudioSimulationService} from "./simulation/StudioSimulationService.js";
import type {StudioSimulationReportDetail} from "./simulation/StudioSimulationJobView.js";
import type {StudioSimulationStatus} from "./simulation/StudioSimulationStatus.js";
import {validateSimulationRequest, SimulationRequestInput} from "./simulation/validateSimulationRequest.js";
import {StudioStakeEngineExportService} from "./stakeengine/StudioStakeEngineExportService.js";
import {validateStakeEngineExportRequest, StakeEngineExportRequestInput} from "./stakeengine/validateStakeEngineExportRequest.js";
import {validateStakeEngineExportValidateRequest, StakeEngineExportValidateRequestInput} from "./stakeengine/validateStakeEngineExportValidateRequest.js";
import type {StudioContext} from "./StudioContext.js";
import type {StudioServerHandling} from "./StudioServerHandling.js";
import {FileStudioJobRepository} from "./jobs/FileStudioJobRepository.js";
import {canonicalStudioProjectIdentity} from "./jobs/canonicalStudioProjectIdentity.js";
import {StudioJobService, type StudioJobExecutorContext, type StudioJobExecutorTerminal} from "./jobs/StudioJobService.js";
import {StudioPreferencesService} from "./preferences/StudioPreferencesService.js";
import type {StudioJobProgressView, StudioJobView} from "./jobs/StudioJobView.js";
import {PokiePathResolver} from "../paths/PokiePathResolver.js";
import {StudioProjectOpeningCancelledError} from "./StudioProjectOpeningCancelledError.js";
import {StudioProjectOpeningCleanupError} from "./StudioProjectOpeningCleanupError.js";

function describeIncompleteOutcomeSourceProvenance(recorded: unknown): string | undefined {
    if (typeof recorded !== "object" || recorded === null) {
        return '"outcomeSource" must be a recorded outcome-library replay descriptor.';
    }
    const descriptor = recorded as Partial<PreGeneratedRoundReplayDescriptor>;
    const game = descriptor.game;
    if (
        descriptor.selectionAlgorithm !== "derived-round-seed-v1" ||
        typeof descriptor.libraryId !== "string" ||
        descriptor.libraryId.length === 0 ||
        typeof descriptor.libraryHash !== "string" ||
        descriptor.libraryHash.length === 0 ||
        typeof descriptor.modeName !== "string" ||
        descriptor.modeName.length === 0 ||
        typeof descriptor.seed !== "string" ||
        descriptor.seed.trim().length === 0 ||
        !(typeof descriptor.round === "number" && Number.isInteger(descriptor.round) && descriptor.round >= 1) ||
        typeof descriptor.outcomeId !== "string" ||
        descriptor.outcomeId.length === 0 ||
        typeof descriptor.weight !== "number" ||
        typeof descriptor.totalWin !== "number" ||
        typeof descriptor.payoutMultiplier !== "number" ||
        typeof descriptor.stake !== "number" ||
        !Array.isArray(descriptor.screen) ||
        game === undefined ||
        typeof game.id !== "string" ||
        typeof game.name !== "string" ||
        typeof game.version !== "string"
    ) {
        return '"outcomeSource" is missing required exact-replay provenance. Restore the original portable descriptor and retry.';
    }
    return undefined;
}
import type {StudioServerOptions} from "./StudioServerOptions.js";
import type {StudioToolHandling} from "./StudioToolHandling.js";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 3200;
// A complete free-games round's audit descriptor includes every command, delivery, state boundary and
// projected round record. A 10-spin feature can legitimately exceed 1 MiB before inspection; 1 MiB made
// the Replay "Open completed round" action fail with HTTP 413. Studio is local-only and already accepts
// large outcome bundles, so keep a bounded but realistic ceiling for round-record inspection.
const MAX_JSON_BODY_BYTES = 16 * 1_048_576;
const REMOTE_NO_ORIGIN_SAFE_POST_PATHS = new Set([
    // These host-action routes already return "unavailable" before doing anything for a remote
    // peer.  Keeping that deliberate response is more useful than collapsing it into a generic
    // trust failure, and cannot mutate a Studio session or the host.
    "/api/home/fs/native-browse",
    "/api/home/fs/open-folder",
    "/api/home/fs/reveal-path",
]);

class StudioHttpRequestError extends Error {
    constructor(public readonly statusCode: number, message: string) {
        super(message);
        this.name = "StudioHttpRequestError";
    }
}

// Create Project has already persisted a fresh Blueprint before this registration boundary. A brief
// registry I/O interruption must not strand a valid recommended model behind a generic completion
// failure, so retry the idempotent registration once before rolling that new source back.
const MANAGED_PROJECT_REGISTRATION_ATTEMPTS = 2;
const MANAGED_SAVE_OPERATION_CACHE_LIMIT = 64;

type ManagedSaveResponse = {statusCode: number; body: unknown};
type ManagedSaveOperation = {requestFingerprint: string; completion: Promise<ManagedSaveResponse>};

// The one "unavailable" outcome that isn't about the server's own display -- see isLoopbackRequest's
// own doc comment for why this is reported instead of ever consulting nativePickerService for a remote
// caller. `reason` deliberately never mentions displays/zenity/kdialog -- those would be misleading (a
// remote caller can't tell whether it's *this* or a genuinely headless server without probing, and
// either way the fix is the same: use the Server filesystem browser fallback PathInput already opens).
const REMOTE_NATIVE_PICKER_UNAVAILABLE = {
    status: "unavailable" as const,
    reason: "Native folder/file dialogs are only available to a Studio session connecting from the same machine running its server.",
};

const CONTENT_TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".mjs": "text/javascript; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
    ".ts": "text/plain; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

// The first minimal stage of POKIE Studio (see docs/cli.md): serves the studio-client app shell
// (built from cli/studio-client) plus a small same-origin JSON API. Unlike PokieDevServer/
// PokieClientServer (deliberately two separate origins for the dev/reference workflow), Studio's
// frontend and API share one server/origin — there's no split-origin CORS need here.
//
// Holds exactly one mutable `currentContext` for the lifetime of the process: a single Studio
// instance models one active local session, same single-user-local-tool assumption as
// PokieDevServer's own session/wallet state. Create/Open switch it to "project"; Close resets it to
// "home". This is intentionally not multi-tenant — a shared/remote Studio is out of scope, see
// docs/cli.md.
//
// The Project Dashboard (GET /api/project/context, /api/project/inspect, /api/project/validate) is
// the first real Project-mode feature built on top of that stub — see docs/cli.md. It reuses
// GamePackageInspecting/PokieGamePackageValidating exactly as `pokie inspect`/`pokie validate` do,
// and loadPokieGame exactly as Open Project already did — no business logic is duplicated, and no
// CLI command is ever spawned as a subprocess.
export class StudioServer implements StudioServerHandling {
    private readonly host: string;
    private readonly port: number;
    private readonly configuredTrustedOrigins: ReadonlySet<string>;
    private readonly pokieVersion: string;
    private readonly studioRoot: string;
    private readonly homeService: StudioHomeService;
    private readonly fsBrowseService: StudioFsBrowseService;
    private readonly nativePickerService: StudioNativePickerService;
    // Gates the native picker endpoints below to a "confirmed local" caller -- see isLoopbackRequest's
    // own doc comment. Injectable (defaults to the real isLoopbackRequest) since a test's own HTTP
    // client always connects over loopback, the same as a genuinely local caller, so exercising the
    // remote-rejection path needs a way to say "treat this request as remote" without a real remote
    // peer.
    private readonly isLoopbackRequest: (req: IncomingMessage) => boolean;
    // Backs POST /api/home/fs/open-folder -- opens a build's own output directory in the OS file
    // manager, on the machine running Studio's server. Gated by isLoopbackRequest exactly like
    // nativePickerService above (also a real OS command), so a remote Studio session can never trigger
    // it. Defaults to the real openInFileManager; overridable in tests so no real OS command is ever
    // spawned.
    private readonly openFolder: (folderPath: string) => void;
    private readonly blueprintService: StudioBlueprintService;
    // A Create game design retry must be idempotent. The browser may lose a response after the local server
    // has already persisted and registered the project; retaining the completed response by its client
    // operation ID lets the retry continue to Workspace without creating a second managed project.
    private readonly managedSaveOperations = new Map<string, ManagedSaveOperation>();
    // Live exact-enumeration progress for Design Game's draft math preview. The POST itself still
    // returns the complete result; this side channel lets the browser show real raw-combination
    // progress while that request is running.
    private readonly blueprintMathPreviewProgress = new Map<string, {processed: string; total: string}>();
    private readonly loadGame: typeof loadPokieGame;
    private readonly disposeRuntime: (() => Promise<void>) | undefined;
    // Crosses from "the projectRoot a direct `pokie <path>`/`pokie studio <path>` launch was given" to
    // "a real, loadable runtime" before startProjectDashboardLoad() ever touches loadGame -- same
    // materializing boundary playService's own resolver crosses (see prepareRuntimePackage.ts),
    // operation STUDIO_OPERATION since opening a project into the Dashboard needs exactly the same
    // "runtime.execute" capability Play does. StudioHomeService carries its own, separate copy of this
    // same kind of resolver for the /api/home/projects/open path -- see its own constructor.
    private readonly resolveRuntimePackageRoot: RuntimePackageResolving;
    // Answers "what is this project itself" (type/capabilities/origin) for startProjectDashboardLoad()'s
    // own loadProjectDashboardContext call -- bound to projectRegistrationService below (set after it,
    // in the constructor body) rather than constructed independently, so the Dashboard's own project
    // identity is always resolved through the same registry/resolver every other Studio Projects flow
    // already uses.
    private readonly describeProjectLocation: ProjectLocationDescribing;
    private readonly gamePackageInspector: GamePackageInspecting;
    private readonly gamePackageValidator: PokieGamePackageValidating;
    // Backs inspectOutcomeSourceProject/validateOutcomeSourceProject -- the exact same canonical-reader
    // dispatch loadProjectDashboardContext's own default already uses for the Project Dashboard's
    // "outcome-source" state, so Inspect/Validate never re-implement "how to read an outcomeLibrary/
    // stakeAdapter project" a second time.
    private readonly outcomeSourceProjectAnalyzer: OutcomeSourceProjectAnalyzing;
    private readonly simulationService: StudioSimulationService;
    private readonly replayService: StudioReplayExecutionService;
    // The one shared history every round-producing action across Studio records into -- see
    // StudioRoundRecorder's own doc comment. Shared with playService below (unless a caller supplied its
    // own, see StudioServerOptions.roundRecorder's own doc comment) and used directly by this class's own
    // outcome-source sample route and handleListRecentSpins().
    private readonly roundRecorder: StudioRoundRecorder;
    private readonly playService: StudioPlayService;
    private readonly deploymentService: StudioDeploymentService;
    private readonly outcomeLibraryGenerateService: StudioOutcomeLibraryGenerateService;
    private readonly outcomeLibraryGenerateJobService: StudioOutcomeLibraryGenerateJobService;
    private readonly exactMathService: StudioExactMathService;
    private readonly certificationService: StudioCertificationService;
    private readonly fairnessService: StudioFairnessService;
    private readonly stakeEngineExportService: StudioStakeEngineExportService;
    private readonly artifactBuildService: StudioBuildService;
    private readonly jobService: StudioJobService;
    private readonly preferencesService: StudioPreferencesService;
    private optimizationService?: StudioOptimizationService;
    private stopping = false;
    private authoredRuntimeRefresh = false;
    private readonly playPreparations = new Set<Promise<unknown>>();
    private readonly wasmBrowserService: StudioWasmBrowserService;
    // The persistent Studio project registry -- see StudioServerOptions.projectRegistrationService's own
    // doc comment for the default's FileStudioProjectRegistry-vs-app-data-unresolved fallback story.
    private readonly projectRegistrationService: StudioProjectRegistrationService;
    private readonly toolHandlers: StudioToolHandling[];
    private currentContext: StudioContext;
    // undefined exactly when currentContext.mode === "home" — kept as a separate field (rather than
    // folded into StudioContext) since StudioContext is also returned synchronously by
    // create/open/close, while this can lag behind briefly after startup (see start()'s background
    // load for `pokie .`/`pokie <path>`).
    private projectDashboard: ProjectDashboardContext | undefined;
    // Every dashboard/Home/Play preparation belongs to one generation.  A new project intent aborts
    // the previous resolver work; the generation check is still required because a loader can finish
    // just as its signal is observed.
    private validationTransitions = 0;
    private readonly advancedValidations = new Map<AbortController, Promise<unknown>>();
    private readonly advancedModelValidator: AdvancedModelSourceValidating;
    // Validation of an unchanged source is deterministic; reuse the last report instead of re-reading
    // and re-analysing the model on every Overview refresh. readValidationSourceSnapshot's own revision
    // remains the invalidation key.
    private readonly advancedValidationCache = new Map<string, {revision: string; report: AdvancedModelValidationReport}>();
    private readonly certificationDownloads = new Map<AbortController, Promise<unknown>>();
    private readonly artifactPreflights = new Map<AbortController, Promise<void>>();
    private readonly definitionPreviews = new Map<AbortController, Promise<MathDefinitionDiff>>();
    private readonly dashboardLoads = new Set<Promise<void>>();
    private runtimePreparation: {generation: number; controller: AbortController} | undefined;
    private nextRuntimePreparationGeneration = 0;
    private server: http.Server | undefined;

    constructor(options: StudioServerOptions) {
        this.host = options.host ?? DEFAULT_HOST;
        this.port = options.port ?? DEFAULT_PORT;
        const appDataDirectory = new PokiePathResolver().resolveAppDataDirectory();
        const jobDirectory = path.join(appDataDirectory ?? path.join(process.cwd(), ".pokie"), "studio-jobs");
        this.jobService = options.jobService ?? new StudioJobService(new FileStudioJobRepository(jobDirectory));
        this.preferencesService = options.preferencesService ?? new StudioPreferencesService(
            appDataDirectory === undefined ? undefined : path.join(appDataDirectory, "studio-preferences.json"),
        );
        this.configuredTrustedOrigins = new Set((options.trustedOrigins ?? []).map((origin) => this.normalizeTrustedOrigin(origin)));
        this.pokieVersion = options.pokieVersion;
        this.studioRoot = path.resolve(options.studioRoot);
        this.homeService = options.homeService;
        this.fsBrowseService = options.fsBrowseService ?? new StudioFsBrowseService(this.studioRoot);
        this.nativePickerService = options.nativePickerService ?? new StudioNativePickerService();
        this.isLoopbackRequest = options.isLoopbackRequest ?? isLoopbackRequest;
        this.openFolder = options.openFolder ?? openInFileManager;
        this.blueprintService = options.blueprintService;
        this.loadGame = options.loadGame ?? loadPokieGame;
        this.disposeRuntime = options.disposeRuntime;
        this.resolveRuntimePackageRoot = options.resolveRuntimePackageRoot ?? createPreparingRuntimePackageResolver(this.pokieVersion, STUDIO_OPERATION);
        this.gamePackageInspector = options.gamePackageInspector ?? new GamePackageInspector();
        this.gamePackageValidator = options.gamePackageValidator ?? new PokieGamePackageValidator();
        this.advancedModelValidator = options.advancedModelValidator
            ?? (options.pokiePackageRoot === undefined
                ? new AdvancedModelSourceValidator()
                : new StudioAdvancedValidationWorker(options.pokiePackageRoot));
        this.outcomeSourceProjectAnalyzer = options.outcomeSourceProjectAnalyzer ?? new OutcomeSourceProjectAnalyzer();
        // Every default Project execution service loads through the same materializing boundary as
        // Play. This makes a Blueprint save observable on the next simulation/replay/generation
        // instead of letting those paths load an earlier package-shaped interpretation of the path.
        const loadCurrentProjectRuntimeGame = async (projectRoot: string, options: {readonly signal?: AbortSignal} = {}) => {
            const resolution = await this.resolveRuntimePackageRoot(projectRoot, options);
            try {
                if (options.signal?.aborted) throw new Error("Runtime preparation was cancelled before a runnable game was available.");
                return await this.loadGame(resolution.runtimePath);
            } finally {
                await resolution.release();
            }
        };
        const loadCurrentProjectGame: typeof loadPokieGame = (projectRoot) => loadCurrentProjectRuntimeGame(projectRoot);
        this.simulationService =
            options.simulationService ??
            new StudioSimulationService(
                undefined,
                this.loadGame,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                this.resolveRuntimePackageRoot,
                (record) => this.recordOutcomeSourceSimulation(record),
                this.pokieVersion,
            );
        this.simulationService.attachJobService(this.jobService);
        this.replayService =
            options.replayService ??
            // Legacy construction shape: new StudioReplayExecutionService(undefined, loadCurrentProjectGame)
            // now routes its signal-aware counterpart through the explicit runtime loader below.
            new StudioReplayExecutionService(
                undefined,
                this.loadGame,
                undefined,
                undefined,
                undefined,
                undefined,
                this.pokieVersion,
                (record) => this.recordSimulationSampleReplay(record),
                undefined,
                loadCurrentProjectRuntimeGame,
            );
        this.replayService.attachJobService(this.jobService);
        this.roundRecorder = options.roundRecorder ?? new StudioRoundRecorder();
        this.wasmBrowserService = new StudioWasmBrowserService(this.jobService, this.roundRecorder);
        this.playService =
            options.playService ??
            new StudioPlayService(this.loadGame, this.resolveRuntimePackageRoot, this.pokieVersion, undefined, undefined, undefined, this.roundRecorder);
        this.outcomeLibraryGenerateService = options.outcomeLibraryGenerateService ?? new StudioOutcomeLibraryGenerateService(this.pokieVersion, loadCurrentProjectGame);
        this.outcomeLibraryGenerateJobService = new StudioOutcomeLibraryGenerateJobService(this.outcomeLibraryGenerateService);
        this.outcomeLibraryGenerateJobService.attachJobService(this.jobService);
        this.exactMathService = options.exactMathService ?? new StudioExactMathService((projectRoot) => this.outcomeLibraryGenerateService.registry(projectRoot));
        this.deploymentService = options.deploymentService ?? StudioDeploymentService.withPokieVersion(
            this.pokieVersion,
            async (projectRoot) => {
                const registry = await this.outcomeLibraryGenerateService.registry(projectRoot);
                if (registry.status !== "ok" || registry.buildStatus !== "compatible") {
                    return [];
                }
                return registry.modes
                    .filter((mode) => mode.buildStatus === "compatible")
                    .map((mode) => ({
                        modeName: mode.modeName,
                        librarySelector: {kind: "folder" as const, libraryDir: mode.libraryDir, modeName: mode.modeName},
                    }));
            },
        );
        this.certificationService = options.certificationService ?? new StudioCertificationService(this.pokieVersion);
        this.fairnessService = options.fairnessService ?? new StudioFairnessService();
        this.projectRegistrationService = options.projectRegistrationService ?? createDefaultStudioProjectRegistrationService();
        this.artifactBuildService =
            options.artifactBuildService ??
            new StudioBuildService(
                this.pokieVersion,
                undefined,
                undefined,
                async (projectRoot, provenance) => {
                    const registered = await this.projectRegistrationService.registerManaged(projectRoot, path.basename(projectRoot), provenance?.sourceWorkbookPath, provenance?.conversionEvidencePath);
                    if (registered.status !== "ok") {
                        throw new Error(`Generated artifact at "${projectRoot}" could not be registered as a Studio Project.`);
                    }
                },
                new ManagedOutcomeProjectService(undefined, async (project) => {
                    // PAR materialization initially generates under a private
                    // .pokie-par-import-* directory.  The registry promotes
                    // that bundle beneath the durable imported Blueprint
                    // before terminal success; registering this transient
                    // callback would leave a Studio row for a directory its
                    // cleanup finally removes.
                    if (project.rootPath.split(path.sep).some((segment) => segment.startsWith(".pokie-par-import-"))) return;
                    const registered = await this.projectRegistrationService.registerManaged(project.rootPath, path.basename(project.rootPath));
                    if (registered.status !== "ok") {
                        throw new Error(`Generated Outcome Library at "${project.rootPath}" could not be registered as a Studio Project.`);
                    }
                }, undefined, (projectRoot) => this.projectRegistrationService.remove(projectRoot)),
                options.pokiePackageRoot,
                (projectRoot) => this.projectRegistrationService.remove(projectRoot),
                options.pokiePackageRoot === undefined ? undefined : new StudioBuildCheckWorker(this.pokieVersion, options.pokiePackageRoot),
            );
        this.artifactBuildService.attachJobService(this.jobService);
        this.stakeEngineExportService =
            options.stakeEngineExportService ?? new StudioStakeEngineExportService(
                this.pokieVersion,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                async (projectRoot) => {
                    const game = await loadCurrentProjectGame(projectRoot);
                    return game.getConfigHash?.();
                },
                undefined,
                // Explicit selector requests are the advanced Outcome Library
                // input flow. Empty project-goal requests are delegated below
                // to the canonical BuildOutputBuilderRegistry projection.
                undefined,
                this.artifactBuildService,
            );
        this.describeProjectLocation = (location) => this.projectRegistrationService.describeLocation(location);
        this.toolHandlers = options.toolHandlers ?? [];
        this.currentContext = options.initialContext ?? {mode: "home"};
    }

    public start(): Promise<PokieDevServerAddress> {
        return new Promise((resolve, reject) => {
            const server = http.createServer((req, res) => {
                this.handleRequest(req, res).catch((error) => {
                    if (res.writableEnded || res.destroyed) return;
                    const statusCode = error instanceof StudioHttpRequestError ? error.statusCode : 500;
                    this.sendJson(res, statusCode, {error: error instanceof Error ? error.message : String(error)});
                });
            });
            server.once("error", reject);
            server.listen(this.port, this.host, () => {
                const address = server.address();
                if (address === null || typeof address === "string") {
                    reject(new Error("Failed to determine the studio server's bound address."));
                    return;
                }
                this.server = server;
                // Deliberately not awaited: the HTTP server must be reachable immediately (the
                // browser opens right away — see StudioCommand), not block on loading the entry
                // module. GET /api/project/context reports "loading" for the brief window until this
                // settles into "loaded"/"error" — see loadProjectDashboardContext.
                if (this.currentContext.mode === "project") {
                    this.startProjectDashboardLoad(this.currentContext.projectRoot);
                }
                // Also deliberately not awaited, same reasoning as the dashboard load above -- see
                // migrateRecentProjectsToRegistry's own doc comment.
                this.migrateRecentProjectsToRegistry();
                this.pruneStaleProjectRegistry();
                resolve({host: this.host, port: address.port});
            });
        });
    }

    public async stop(): Promise<void> {
        this.stopping = true;
        // Request browser cleanup immediately, but cancel every other executor before awaiting it.
        // A paused executor can otherwise resume into another yield while shutdown is still waiting.
        const browserDrain = this.wasmBrowserService.shutdown();
        const server = this.server;
        // Browser disposal acknowledgements still need HTTP and its bound port for Origin validation.
        const listenerClosed = browserDrain.catch(() => undefined).then(() => new Promise<void>((resolve, reject) => {
            this.server = undefined;
            if (!server) {
                resolve();
                return;
            }
            server.close((error) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve();
            });
        }));

        this.cancelRuntimePreparation();
        for (const controller of this.advancedValidations.keys()) controller.abort();
        for (const controller of this.artifactPreflights.keys()) controller.abort();
        for (const controller of this.definitionPreviews.keys()) controller.abort();
        for (const controller of this.certificationDownloads.keys()) controller.abort();
        // Certification, deployment, Play, Home materialization, and Design
        // operations execute directly through StudioJobService rather than a
        // compatibility service with its own cancelAll(). Request their
        // aborts before closing HTTP so their executor-specific cleanup can
        // publish an honest terminal state (or restart reconciliation can
        // safely mark an interrupted record recovery-required).
        this.jobService.beginShutdown();
        // Request every domain cancellation before waiting for any executor.
        // Listener closure alone cannot attest to worker or staging cleanup.
        const drains = await Promise.allSettled([
            this.optimizationService?.shutdown(),
            browserDrain,
            listenerClosed,
            Promise.allSettled([...this.advancedValidations.values()]),
            this.drainArtifactPreflights(),
            Promise.allSettled([...this.definitionPreviews.values()]),
            this.drainCertificationDownloads(),
            this.simulationService.cancelAll(),
            this.replayService.cancelAll(),
            this.artifactBuildService.cancelAll(),
            this.outcomeLibraryGenerateJobService.cancelAll(),
            Promise.all([...this.dashboardLoads]),
            Promise.all([...this.playPreparations]),
        ]);
        const failedDrain = drains.find((result) => result.status === "rejected");
        if (failedDrain?.status === "rejected") {
            await this.jobService.completeGracefulShutdown(false).catch(() => undefined);
            this.jobService.reconcileInterruptedJobs();
            throw failedDrain.reason;
        }
        // Never holds an OS port (see StudioPlayService's own doc comment), but still discards whatever
        // session was active.
        await this.playService.reset();
        // A host-owned cached package snapshot is safe to remove only after every session/executor
        // above has drained. Cleanup failure must not hide an otherwise graceful shutdown marker.
        await this.disposeRuntime?.().catch(() => undefined);
        // Every recorded round, from any tab, refers to a session/game this shutdown is about to make
        // unreachable -- see StudioRoundRecorder.clearAll()'s own doc comment.
        this.roundRecorder.clearAll();
        // Record the marker only after the listener and the process-owned
        // resources above have been drained. A SIGKILL cannot reach this
        // point, so a following process reconciles only a real abrupt loss.
        await this.jobService.completeGracefulShutdown();
    }

    // Called from both project-switch points (handleHomeOpenProject, /api/projects/close) *before*
    // this.currentContext is mutated.  A project context identifies the older
    // compatibility executors; Home still has common Design/opening executors
    // that a confirmed transition must explicitly cancel.  Merely making
    // those Home jobs invisible by changing the context would strand real
    // publishing work behind a finished confirmation.
    private async cancelActiveJobsForOldProject(excludeJobId?: string): Promise<void> {
        this.validationTransitions++;
        try {
            for (const controller of this.advancedValidations.keys()) controller.abort();
            await Promise.allSettled([...this.advancedValidations.values()]);
            for (const controller of this.artifactPreflights.keys()) controller.abort();
            for (const controller of this.definitionPreviews.keys()) controller.abort();
            for (const controller of this.certificationDownloads.keys()) controller.abort();
            await this.drainArtifactPreflights();
            await Promise.allSettled([...this.definitionPreviews.values()]);
            await this.drainCertificationDownloads();
            if (this.currentContext.mode === "project") {
                const projectId = this.canonicalPathIdentity(this.currentContext.projectRoot);
                await this.wasmBrowserService.drain(projectId);
                this.simulationService.cancelActiveForProject(projectId);
                this.replayService.cancelActiveForProject(projectId);
                await this.artifactBuildService.cancelActiveForProject(projectId);
                await this.outcomeLibraryGenerateJobService.cancelActiveForProject(projectId);
            }
            for (const job of this.activeCommonJobs()) {
                if (job.id !== excludeJobId) this.jobService.cancel(job.projectId, job.id);
            }
            await this.optimizationService?.releaseCandidates();
            await Promise.all([...this.playPreparations]);
        } finally {
            this.validationTransitions--;
        }
    }

    private activeJobsForIdentity(projectId: string): readonly StudioJobView[] {
        return this.jobService.list(projectId).filter((job) => job.status === "queued" || job.status === "running" || job.status === "cancelling");
    }

    private activeCommonJobs(sourcePath?: string): readonly StudioJobView[] {
        const identities = new Set<string>();
        if (this.currentContext.mode === "project") identities.add(this.canonicalPathIdentity(this.currentContext.projectRoot));
        if (sourcePath !== undefined) {
            const canonicalSource = this.canonicalPathIdentity(sourcePath);
            identities.add(canonicalSource);
            identities.add(`design:${canonicalSource}`);
        }
        const scoped = [...identities].flatMap((projectId) => this.activeJobsForIdentity(projectId));
        // Home has no current project identity while runtime materialization is
        // in flight.  Keep that accepted operation visible/protected until it
        // reaches a terminal record instead of letting a second Home action
        // silently replace it.
        const allActive = this.jobService.list().filter((job) => job.status === "queued" || job.status === "running" || job.status === "cancelling");
        // Home has no project context to use as an implicit filter.  In
        // particular, a Design build/import/export can still be publishing
        // when a user opens a different project from Home.  Leaving it out
        // here made that durable record undiscoverable to the transition
        // guard, even though its source-scoped list and controls remained
        // available.  One server owns all of these executors, so every active
        // durable operation must receive the same explicit leave decision.
        return [...new Map([...scoped, ...allActive].map((job) => [job.id, job])).values()];
    }

    /** The HTTP boundary, rather than the browser alone, protects active work. */
    private rejectUnconfirmedProjectTransition(res: ServerResponse, confirmed: boolean, sourcePath?: string): boolean {
        const canonicalSource = sourcePath === undefined ? undefined : this.canonicalPathIdentity(sourcePath);
        const jobs = this.activeCommonJobs(sourcePath).filter((job) =>
            !(canonicalSource !== undefined && job.operation === "project-open-materialization" && job.projectId === canonicalSource),
        );
        if (confirmed || jobs.length === 0) return false;
        const operations = [...new Set(jobs.map((job) => job.operation))];
        this.sendJson(res, 409, {
            error: `Active Studio jobs require explicit confirmation before changing projects: ${operations.join(", ")}.`,
            code: "active-jobs-require-confirmation",
            operations,
            activeJobs: jobs.map((job) => ({id: job.id, operation: job.operation})),
        });
        return true;
    }

    /** A durable job key must not split when the same source is addressed via a symlink. */
    private canonicalPathIdentity(rawPath: string): string {
        return canonicalStudioProjectIdentity(rawPath);
    }

    private blueprintRequestIdentity(blueprint: unknown): string {
        return computeGameBlueprintHash(blueprint);
    }

    private fileContentIdentity(filePath: string): string | undefined {
        try {
            return `sha256:${crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex")}`;
        } catch {
            // The executor remains the authority for a missing/unreadable
            // workbook; this helper only binds readable request content.
            return undefined;
        }
    }

    /**
     * Starts a request-owned compatibility action through the durable lifecycle
     * before its domain executor is invoked.  The compatibility URL may still
     * return its historical DTO, but a duplicate request must never reach the
     * executor merely because that DTO predates common jobs.
     */
    private beginCommonOperation(
        res: ServerResponse,
        projectId: string,
        operation: string,
        request: Readonly<Record<string, unknown>>,
        conflictKey: string,
        recoveryOnRestart: StudioJobView["recoveryOnRestart"],
    ): StudioJobView | undefined {
        const started = this.jobService.start({projectId, operation, request, conflictKey, recoveryOnRestart});
        if (started.status === "created") {
            this.jobService.markRunning(started.job.id);
            return started.job;
        }
        if (started.status === "reattached") {
            this.sendJson(res, 202, {job: started.job, reattached: true});
            return undefined;
        }
        this.sendJson(res, 409, {
            error: started.reason,
            activeJobId: started.activeJobId,
            recovery: started.recovery,
        });
        return undefined;
    }

    /**
     * The HTTP-to-domain executor bridge for compatibility actions.  It keeps
     * reattachment/conflict outside the domain executor and lets StudioJobService
     * persist the final state only after the executor has returned or thrown.
     */
    private async executeCommonOperation<T>(
        res: ServerResponse,
        input: {
            readonly projectId: string;
            readonly operation: string;
            readonly request: Readonly<Record<string, unknown>>;
            readonly conflictKey: string;
            readonly recoveryOnRestart: NonNullable<StudioJobView["recoveryOnRestart"]>;
            /** The first honest domain-specific snapshot before the executor can refine it. */
            readonly initialProgress?: StudioJobProgressView;
            /** Keeps a compatibility route in its own DTO family on exact retries. */
            readonly reattachedResponse?: (job: StudioJobView) => {readonly statusCode: number; readonly body: unknown};
        },
        executor: (context: StudioJobExecutorContext) => Promise<T>,
        terminalForResult: (value: T, cancelled: boolean) => StudioJobExecutorTerminal,
        terminalForException: (error: unknown, cancelled: boolean) => StudioJobExecutorTerminal,
    ): Promise<{readonly job: StudioJobView; readonly value: T} | undefined> {
        const execution = await this.jobService.execute(
            input,
            (context) => {
                // Executors that cannot expose a measurable inner loop still
                // publish an honest, durable indeterminate snapshot.  Domain
                // executors may refine it with their own semantic unit/stage.
                context.progress({stage: "Preparing", unit: "work", current: 0, total: "unknown", message: `Preparing ${input.operation}.`});
                // Not every established domain API has a progress callback.
                // Keep those snapshots domain-specific and indeterminate,
                // rather than claiming a made-up percentage of generic work.
                context.progress(input.initialProgress ?? {stage: "Executing", unit: "work", current: "indeterminate", total: "indeterminate", message: `${input.operation} is running.`});
                return executor(context);
            },
            terminalForResult,
            terminalForException,
        );
        if (execution.status === "executed") return {job: execution.job, value: execution.value};
        if (execution.status === "reattached") {
            const compatibility = input.reattachedResponse?.(execution.job);
            if (compatibility !== undefined) {
                this.sendJson(res, compatibility.statusCode, compatibility.body);
                return undefined;
            }
            this.sendJson(res, 202, {job: execution.job, reattached: true});
            return undefined;
        }
        this.sendJson(res, 409, {
            error: execution.reason,
            activeJobId: execution.activeJobId,
            recovery: execution.recovery,
        });
        return undefined;
    }

    private completeCommonOperation(id: string, summary: string, detail?: Readonly<Record<string, unknown>>): void {
        this.jobService.complete(id, {summary, ...(detail === undefined ? {} : {detail})});
    }

    private failCommonOperation(id: string, error: unknown, recovery: NonNullable<StudioJobView["recoveryOnRestart"]>): void {
        this.jobService.fail(id, error instanceof Error ? error.message : String(error), recovery);
    }

    private handleListJobs(res: ServerResponse): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        this.sendJson(res, 200, {projectRoot: this.currentContext.projectRoot, projectId: this.canonicalPathIdentity(this.currentContext.projectRoot), jobs: this.jobService.list(this.canonicalPathIdentity(this.currentContext.projectRoot)).map((job) => this.jobAvailabilityView(job))});
    }

    private isHomeScopedJob(job: StudioJobView): boolean {
        return job.projectId.startsWith("design:") || job.operation === "project-open-materialization";
    }

    private jobAvailabilityView(job: StudioJobView): StudioJobView {
        if (job.operation !== "project-open-materialization" || job.result?.outputs === undefined) return job;
        // Completion is historical; it does not promise that a moved/deleted source still exists.
        // Never guess a replacement from a basename or rewrite the durable request/provenance.
        return {...job, result: {...job.result, outputs: job.result.outputs.map((output) => ({
            ...output,
            unavailableReason: output.path !== undefined && !fs.existsSync(output.path)
                ? `The retained project at "${output.path}" is missing. Use Projects to Relocate it to its current location, or add the game again.`
                : undefined,
        }))}};
    }

    private handleHomeListJobs(res: ServerResponse, sourcePath: string | null): void {
        const jobs = sourcePath === null || sourcePath.trim() === ""
            // A reload at Home has no selected blueprint path in React state.  Listing the retained
            // source-scoped records is the durable discovery path; project records remain excluded.
            ? this.jobService.list().filter((job) => this.isHomeScopedJob(job))
            : (() => {
                const canonicalSource = this.canonicalPathIdentity(sourcePath);
                return [...this.jobService.list(canonicalSource), ...this.jobService.list(`design:${canonicalSource}`)];
            })();
        jobs.sort((left, right) => right.createdAt - left.createdAt);
        this.sendJson(res, 200, {jobs: jobs.map((job) => this.jobAvailabilityView(job))});
    }

    private handleHomeCommonJob(method: string, res: ServerResponse, id: string, action: "cancel" | "recover" | "dismiss" | undefined, sourcePath: string | null): void {
        const job = sourcePath === null || sourcePath.trim() === ""
            ? this.jobService.list().find((candidate) => candidate.id === id && this.isHomeScopedJob(candidate))
            : (() => {
                const sourceIdentity = this.canonicalPathIdentity(sourcePath);
                return this.jobService.get(sourceIdentity, id) ?? this.jobService.get(`design:${sourceIdentity}`, id);
            })();
        if (job === undefined) {
            this.sendJson(res, 404, {error: "Studio Home job not found."});
            return;
        }
        if (action === undefined && method === "GET") {
            this.sendJson(res, 200, this.jobAvailabilityView(job));
            return;
        }
        if (action === "cancel" && method === "POST") {
            this.sendJson(res, 202, this.jobService.cancel(job.projectId, id));
            return;
        }
        if (action === "dismiss" && method === "POST") {
            if (!this.jobService.dismiss(job.projectId, id)) {
                this.sendJson(res, 409, {error: "Only a finished job can be dismissed from Studio history. Cancel active work first."});
                return;
            }
            this.sendJson(res, 200, {dismissed: true, id});
            return;
        }
        this.sendJson(res, 409, {status: "recovery-required", job, error: job.recovery?.reason ?? "This Home operation must be started again from its original action."});
    }

    private async handleCommonJob(method: string, res: ServerResponse, id: string, action: "cancel" | "recover" | "dismiss" | undefined): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const projectId = this.canonicalPathIdentity(this.currentContext.projectRoot);
        if (action === undefined && method === "GET") {
            const job = this.jobService.get(projectId, id);
            this.sendJson(res, job === undefined ? 404 : 200, job === undefined ? {error: "Studio job not found."} : this.jobAvailabilityView(job));
            return;
        }
        if (action === "dismiss" && method === "POST") {
            if (!this.jobService.dismiss(projectId, id)) {
                this.sendJson(res, 409, {error: "Only a finished job can be dismissed from Studio history. Cancel active work first."});
                return;
            }
            this.sendJson(res, 200, {dismissed: true, id});
            return;
        }
        if (action === "cancel" && method === "POST") {
            const job = this.jobService.cancel(projectId, id);
            if (job?.operation === "simulation") this.simulationService.cancelForProject(projectId, id);
            if (job?.operation === "replay") this.replayService.cancel(projectId, id);
            if (job?.operation === "artifact-build") this.artifactBuildService.cancelForProject(projectId, id);
            if (job?.operation === "outcome-library-generation") this.outcomeLibraryGenerateJobService.cancelForProject(projectId, id);
            this.sendJson(res, job === undefined ? 404 : 202, job ?? {error: "Studio job not found."});
            return;
        }
        if (action === "recover" && method === "POST") {
            const job = this.jobService.get(projectId, id);
            if (job === undefined) {
                this.sendJson(res, 404, {error: "Studio job not found."});
                return;
            }
            if (job.operation === "outcome-library-generation" && job.recovery?.action === "resume") {
                const recovered = await this.outcomeLibraryGenerateJobService.resumeForProject(projectId, id);
                const current = this.jobService.get(projectId, id);
                this.sendJson(res, recovered === undefined || current === undefined ? 409 : 202, current ?? {status: "recovery-required", error: "The Outcome Library checkpoint could not be resumed."});
                return;
            }
            this.sendJson(res, 409, {status: "recovery-required", job, error: job.recovery?.reason ?? "This operation must be started again from its original action."});
            return;
        }
        this.sendJson(res, 405, {error: "Method not allowed."});
    }

    // Every field is a primitive already safe to expose — no stack traces, env vars, tokens, or service
    // instances: studioVersion/nodeVersion/uptimeSeconds are ordinary version/process facts, mode/
    // projectRoot mirror what /api/context already returns to the client, the two active-job counts are
    // plain numbers (see StudioSimulationService/StudioReplayExecutionService's own getActiveCount()),
    // and recentProjectStoragePath is a fixed literal describing InMemoryRecentProjectsRepository's
    // actual (non-persistent) storage — never a real filesystem path, since there isn't one.
    private buildDiagnostics(): StudioDiagnosticsView {
        return {
            studioVersion: this.pokieVersion,
            nodeVersion: process.version,
            mode: this.currentContext.mode,
            projectRoot: this.currentContext.mode === "project" ? this.currentContext.projectRoot : undefined,
            activeSimulationCount: this.simulationService.getActiveCount(),
            activeReplayCount: this.replayService.getActiveCount(),
            recentProjectStoragePath: "in-memory (no persistent path)",
            uptimeSeconds: process.uptime(),
        };
    }

    private startProjectDashboardLoad(projectRoot: string, authoredRefresh = false): void {
        const preparation = this.beginRuntimePreparation();
        this.projectDashboard = {status: "loading", projectRoot};
        const options = {
            signal: preparation.controller.signal,
            isCurrent: () => this.isCurrentRuntimePreparation(preparation),
        };
        const loadDashboard = async (): Promise<ProjectDashboardContext> => {
            if (authoredRefresh) {
                const identity = await this.describeProjectLocation(projectRoot);
                if (!options.isCurrent()) throw new StudioProjectOpeningCancelledError();
                if (identity?.type === "blueprint") {
                    // Refresh descriptive source metadata after Save/Apply without installing a
                    // second runtime just to navigate. Every execution still prepares its own
                    // current-source runtime; this receipt grants no authority to an old job.
                    const loaded = this.blueprintService.load(projectRoot);
                    if (loaded.status !== "ok") throw new Error(loaded.error);
                    const validation = this.blueprintService.validate(loaded.blueprint);
                    if (validation.status !== "ok") throw new Error(validation.errors.map(issue => `${issue.code}: ${issue.message}`).join("\n"));
                    return {
                        status: "loaded", projectRoot, game: (loaded.blueprint as GameBlueprint).info,
                        type: identity.type, capabilities: identity.capabilities, origin: identity.origin,
                    };
                }
            }
            return loadProjectDashboardContext(projectRoot, this.loadGame, this.resolveRuntimePackageRoot, this.describeProjectLocation, undefined, undefined, options);
        };
        const loading = loadDashboard()
            .then((dashboard) => {
                if (this.isCurrentRuntimePreparation(preparation) && this.currentContext.mode === "project" && this.currentContext.projectRoot === projectRoot) {
                    this.projectDashboard = dashboard;
                }
            })
            .catch((error: unknown) => {
                if (error instanceof StudioProjectOpeningCancelledError) return;
                if (this.isCurrentRuntimePreparation(preparation)) {
                    this.projectDashboard = {status: "error", projectRoot, error: error instanceof Error ? error.message : String(error)};
                }
                // Keep failed cleanup in the drain set so stop cannot publish
                // a graceful marker for a rejected direct-entry lease release.
                if (error instanceof StudioProjectOpeningCleanupError) throw error;
            });
        this.dashboardLoads.add(loading);
        loading.then(() => this.dashboardLoads.delete(loading), () => undefined);
    }

    private beginRuntimePreparation(): {generation: number; controller: AbortController} {
        this.runtimePreparation?.controller.abort();
        const preparation = {generation: ++this.nextRuntimePreparationGeneration, controller: new AbortController()};
        this.runtimePreparation = preparation;
        return preparation;
    }

    private async drainCertificationDownloads(): Promise<void> {
        const results = await Promise.allSettled([...this.certificationDownloads.values()]);
        for (const result of results) {
            if (result.status === "rejected" && result.reason instanceof Error && (/cleanup failed/).test(result.reason.message)) throw result.reason;
        }
    }

    private cancelRuntimePreparation(): void {
        for (const controller of this.advancedValidations.keys()) controller.abort();
        for (const controller of this.artifactPreflights.keys()) controller.abort();
        for (const controller of this.definitionPreviews.keys()) controller.abort();
        for (const controller of this.certificationDownloads.keys()) controller.abort();
        this.runtimePreparation?.controller.abort();
        this.runtimePreparation = undefined;
        this.nextRuntimePreparationGeneration++;
    }

    private isCurrentRuntimePreparation(preparation: {generation: number; controller: AbortController}): boolean {
        return this.runtimePreparation?.generation === preparation.generation && !preparation.controller.signal.aborted;
    }

    // A one-time sync of Home's own (never-persisted, process-lifetime) recent-projects list into the
    // persistent project registry -- see StudioProjectRegistrationService.migrateRecentProjects's own
    // doc comment for why this matters and why it's safe to run on every startup. Fire-and-forget for
    // the same reason startProjectDashboardLoad above is: the HTTP server must be reachable immediately,
    // not block startup on this best-effort bookkeeping.
    // The persistent registry is also self-cleaning: temporary/cache paths are dropped immediately,
    // and other missing rows expire after the documented 90-day relocation window. Fire-and-forget for
    // the same reason as the recent-project migration above -- startup must not wait on bookkeeping.
    private pruneStaleProjectRegistry(): void {
        this.projectRegistrationService.pruneStaleMissing().catch(() => {
            // Best-effort only -- a cleanup failure must never crash Studio's own startup.
        });
    }

    private migrateRecentProjectsToRegistry(): void {
        this.homeService
            .handRecentProjectsTo((recentProjects) => this.projectRegistrationService.migrateRecentProjects(recentProjects))
            .catch(() => {
                // Best-effort only -- a migration failure must never crash Studio's own startup.
            });
    }

    private async handleMathDefinitionDiffPreview(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new StudioHttpRequestError(400, "Expected a comparison request object.");
        const request = body as Record<string, unknown>;
        if (Object.keys(request).some(key => !["projectRoot", "leftPath", "rightPath", "draft", "revision"].includes(key)) ||
            typeof request.leftPath !== "string" || !request.leftPath.trim() ||
            typeof request.revision !== "number" || !Number.isSafeInteger(request.revision) || request.revision < 0 ||
            (request.projectRoot !== undefined && typeof request.projectRoot !== "string") ||
            (Reflect.apply(Object.prototype.hasOwnProperty, request, ["draft"]) === Reflect.apply(Object.prototype.hasOwnProperty, request, ["rightPath"])) ||
            (request.rightPath !== undefined && (typeof request.rightPath !== "string" || !request.rightPath.trim())) ||
            (request.draft !== undefined && (!request.draft || typeof request.draft !== "object" || Array.isArray(request.draft)))) {
            throw new StudioHttpRequestError(400, "Supply leftPath, non-negative integer revision, and exactly one of rightPath or draft.");
        }
        const context = this.currentContext;
        if (request.projectRoot !== undefined && (context.mode !== "project" ||
            this.canonicalPathIdentity(request.projectRoot as string) !== this.canonicalPathIdentity(context.projectRoot) ||
            this.canonicalPathIdentity(request.leftPath) !== this.canonicalPathIdentity(context.projectRoot))) {
            throw new StudioHttpRequestError(409, "Project changed. Reopen the current project's comparison.");
        }
        const controller = new AbortController();
        const abort = (): void => controller.abort();
        req.once("aborted", abort);
        res.once("close", abort);
        const comparison = compareMathDefinitions(request.leftPath, request.rightPath as string ?? {kind: "blueprint", model: request.draft}, {signal: controller.signal});
        this.definitionPreviews.set(controller, comparison);
        try {
            const result = await comparison;
            if (this.currentContext !== context) throw new StudioHttpRequestError(409, "Project changed. Run the comparison again.");
            if (!res.destroyed) this.sendJson(res, 200, result);
        } finally {
            this.definitionPreviews.delete(controller);
            req.off("aborted", abort);
            res.off("close", abort);
        }
    }

    private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const method = req.method ?? "GET";
        const url = new URL(req.url ?? "/", "http://localhost");

        this.assertTrustedApiRequest(req, method, url);

        if (method === "GET" && url.pathname === "/api/health") {
            res.setHeader("X-Pokie-Version", this.pokieVersion);
            this.sendJson(res, 200, {status: "ok"});
            return;
        }

        if (method === "GET" && url.pathname === "/api/context") {
            this.sendJson(res, 200, this.currentContext);
            return;
        }

        if (method === "GET" && url.pathname === "/api/studio/preferences") {
            this.sendJson(res, 200, this.preferencesService.get());
            return;
        }
        if (url.pathname === "/api/studio/preferences/volatility-bands") {
            if (method === "POST") {
                try {
                    const body = await this.readJsonBody(req);
                    const bands = this.preferencesService.saveVolatilityBands(body);
                    this.sendJson(res, 200, {volatilityBands: bands});
                } catch (error: unknown) {
                    this.sendJson(res, 400, {error: error instanceof Error ? error.message : "Invalid volatility bands."});
                }
                return;
            }
            if (method === "DELETE") {
                this.preferencesService.clearVolatilityBands();
                this.sendJson(res, 200, {});
                return;
            }
            this.sendJson(res, 405, {error: "Method not allowed."});
            return;
        }
        if (method === "GET" && url.pathname === "/api/studio/diagnostics") {
            this.sendJson(res, 200, this.buildDiagnostics());
            return;
        }

        if (method === "GET" && url.pathname === "/api/home/recent-projects") {
            this.sendJson(res, 200, await this.homeService.listRecentProjects());
            return;
        }

        if (method === "GET" && url.pathname === "/api/home/projects/registry") {
            // Self-clean on every Projects view, not only at startup. The retention policy keeps a
            // recently missing external project available for Relocate; only temporary/test paths and
            // expired managed/external rows are removed here.
            await this.projectRegistrationService.pruneStaleMissing().catch(() => undefined);
            this.sendJson(res, 200, await this.projectRegistrationService.list());
            return;
        }

        if (method === "GET" && url.pathname === "/api/home/jobs") {
            this.handleHomeListJobs(res, url.searchParams.get("sourcePath"));
            return;
        }
        const homeJobRoute = (/^\/api\/home\/jobs\/([A-Za-z0-9_-]+)(?:\/(cancel|recover|dismiss))?$/).exec(url.pathname);
        if (homeJobRoute !== null) {
            this.handleHomeCommonJob(method, res, homeJobRoute[1], homeJobRoute[2] as "cancel" | "recover" | "dismiss" | undefined, url.searchParams.get("sourcePath"));
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/projects/registry/preview") {
            await this.handleHomeProjectRegistryPreview(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/projects/registry/register") {
            await this.handleHomeProjectRegistryRegister(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/projects/registry/duplicate") {
            await this.handleHomeProjectRegistryDuplicate(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/projects/registry/remove") {
            await this.handleHomeProjectRegistryRemove(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/projects/registry/remove-missing") {
            await this.handleHomeProjectRegistryRemoveMissing(res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/projects/registry/relocate") {
            await this.handleHomeProjectRegistryRelocate(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/projects/open") {
            await this.handleHomeOpenProject(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/home/fs/browse") {
            this.handleHomeFsBrowse(res, url);
            return;
        }

        if (method === "GET" && url.pathname === "/api/home/fs/default-location") {
            this.handleHomeFsDefaultLocation(res, url);
            return;
        }

        if (method === "GET" && url.pathname === "/api/home/fs/native-browse/availability") {
            this.sendJson(res, 200, this.isLoopbackRequest(req) ? this.nativePickerService.checkAvailability() : REMOTE_NATIVE_PICKER_UNAVAILABLE);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/fs/native-browse") {
            await this.handleHomeFsNativeBrowse(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/fs/open-folder") {
            await this.handleHomeFsOpenFolder(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/fs/reveal-path") {
            await this.handleHomeFsRevealPath(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/validate") {
            await this.handleBlueprintValidate(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/load") {
            await this.handleBlueprintLoad(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/check-source") {
            await this.handleBlueprintCheckSource(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/random") {
            await this.handleBlueprintRandom(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/save") {
            await this.handleBlueprintSave(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/save-managed") {
            await this.handleBlueprintSaveManaged(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/symbol-artwork/import") {
            await this.handleSymbolArtworkImport(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/symbol-artwork") {
            this.handleSymbolArtwork(res, url);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/build-preview") {
            await this.handleBlueprintBuildPreview(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/reel-strip-generation-preview") {
            await this.handleBlueprintReelStripGenerationPreview(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/math-definition-diff/preview") {
            await this.handleMathDefinitionDiffPreview(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/game-model-preview") {
            await this.handleBlueprintGameModelPreview(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/home/blueprints/math-preview/progress") {
            const id = url.searchParams.get("id");
            const progress = id === null ? undefined : this.blueprintMathPreviewProgress.get(id);
            if (progress === undefined) {
                // A completed or superseded preview is a normal terminal state for this advisory channel;
                // returning 200 keeps a last in-flight poll from logging as a browser network error.
                this.sendJson(res, 200, {status: "missing"});
            } else {
                this.sendJson(res, 200, {status: "running", processed: progress.processed, total: progress.total});
            }
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/math-preview") {
            await this.handleBlueprintMathPreview(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/par-import") {
            await this.handleBlueprintParImport(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/par-export") {
            await this.handleBlueprintParExport(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/home/blueprints/build") {
            await this.handleBlueprintBuild(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/projects/close") {
            const body = await this.readJsonBody(req);
            const confirmed = (body as {confirmActiveJobs?: unknown} | undefined)?.confirmActiveJobs === true;
            if (this.rejectUnconfirmedProjectTransition(res, confirmed)) return;
            // Simulation/Replay jobs for the project being left are cancelled too — see
            // cancelActiveJobsForOldProject()'s own doc comment for why this can't just rely on their
            // existing projectRoot scoping alone.
            // Closing is the established explicit policy: request cancellation,
            // then let each executor persist its own cleanup-safe terminal state.
            this.validationTransitions++;
            try {
                this.cancelRuntimePreparation();
                // Invalidate admitted mutations before awaiting runtime teardown.
                await this.cancelActiveJobsForOldProject();
                await this.playService.reset();
                await Promise.all([...this.playPreparations]);
                // Retained immutable results remain inspectable after leaving the active project.
                this.currentContext = {mode: "home"};
                this.projectDashboard = undefined;
                this.sendJson(res, 200, {context: this.currentContext});
            } finally {
                this.validationTransitions--;
            }
            return;
        }

        if (url.pathname.startsWith("/api/project/wasm/")) {
            try {
                const context = this.currentContext;
                const result = await this.wasmBrowserService.handle(method, url.pathname, method === "GET" ? undefined : await this.readJsonBody(req), context, () => this.currentContext === context);
                if (this.currentContext !== context) throw new StudioHttpRequestError(409, "The WASM Project changed during this request. Reopen and retry.");
                this.sendJson(res, result.status, result.body);
            } catch (error) {
                this.sendJson(res, 409, {error: error instanceof Error ? error.message : String(error)});
            }
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/context") {
            const context = this.currentContext;
            if (context.mode === "project" && this.isWasmPath(context.projectRoot) && this.projectDashboard?.status !== "loading") {
                const dashboard = await loadProjectDashboardContext(context.projectRoot, this.loadGame, this.resolveRuntimePackageRoot, this.describeProjectLocation);
                if (this.currentContext === context) this.projectDashboard = dashboard;
            }
            this.sendJson(res, 200, this.projectDashboard ?? {status: "empty"});
            return;
        }

        const optimizationRoute = (/^\/api\/project\/optimization\/(support|start|save|apply|undo|publish-new)$/).exec(url.pathname);
        if (optimizationRoute) {
            const context = this.currentContext;
            if (context.mode !== "project") {
                this.sendJson(res, 409, {error: "No active Project."});
                return;
            }
            if (this.validationTransitions > 0) {
                this.sendJson(res, 409, {error: "Project transition is draining active work. Retry after it finishes."});
                return;
            }
            if (method === "POST" && (optimizationRoute[1] === "apply" || optimizationRoute[1] === "undo")) {
                if (this.activeCommonJobs().length) {
                    this.sendJson(res, 409, {error: "Wait for active Project work to finish before changing authored source."});
                    return;
                }
            }
            this.optimizationService ??= new StudioOptimizationService(this.jobService);
            const result = await this.optimizationService.handle(method, optimizationRoute[1] as "support" | "start" | "save" | "apply" | "undo" | "publish-new", await this.readJsonBody(req), {
                projectRoot: context.projectRoot,
                projectId: this.canonicalPathIdentity(context.projectRoot),
                isCurrent: () => !this.stopping && !this.authoredRuntimeRefresh && this.currentContext === context && this.validationTransitions === 0 &&
                    ((optimizationRoute[1] !== "apply" && optimizationRoute[1] !== "undo") || this.activeCommonJobs().length === 0),
                onAuthoredCommit: async () => {
                    // Runs in the synchronous commit stack: invalidate old preparations and
                    // sessions before another request can execute against the committed source.
                    this.authoredRuntimeRefresh = true;
                    this.cancelRuntimePreparation();
                    try {
                        await this.playService.reset();
                        await Promise.all([...this.playPreparations]);
                        if (!this.stopping && this.currentContext === context && this.validationTransitions === 0) {
                            this.currentContext = {...context};
                            this.startProjectDashboardLoad(context.projectRoot, true);
                            await Promise.all([...this.dashboardLoads]);
                        }
                    } finally {
                        this.authoredRuntimeRefresh = false;
                    }
                },
                createManagedProject: (blueprint: unknown) => this.saveManagedBlueprintProject(
                    validateSaveManagedBlueprintRequest({blueprint}),
                ),
            });
            this.sendJson(res, result.status, result.body);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/jobs") {
            this.handleListJobs(res);
            return;
        }
        const commonJobRoute = (/^\/api\/project\/jobs\/([A-Za-z0-9_-]+)(?:\/(cancel|recover|dismiss))?$/).exec(url.pathname);
        if (commonJobRoute !== null) {
            await this.handleCommonJob(method, res, commonJobRoute[1], commonJobRoute[2] as "cancel" | "recover" | "dismiss" | undefined);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/inspect") {
            await this.handleInspectProject(res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/validate") {
            await this.handleValidateProject(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/gameModel") {
            await this.handleGameModel(req, res, url);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/exact-math") {
            await this.handleExactMath(res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/simulations") {
            await this.handleStartSimulation(req, res);
            return;
        }

        const simulationId = this.matchSimulationRoute(url.pathname);
        if (simulationId !== undefined && method === "GET") {
            this.handleGetSimulation(res, simulationId);
            return;
        }
        if (simulationId !== undefined && method === "DELETE") {
            this.handleCancelSimulation(res, simulationId);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/reports") {
            this.handleListReports(res);
            return;
        }

        const reportRoute = this.matchReportRoute(url.pathname);
        if (reportRoute !== undefined && method === "GET") {
            if (reportRoute.download) {
                await this.handleDownloadReport(res, reportRoute.id, url);
            } else {
                this.handleGetReport(res, reportRoute.id);
            }
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/replays") {
            await this.handleStartReplay(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/replays") {
            this.handleListReplays(res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/replays/inspect-artifact") {
            await this.handleInspectReplayArtifact(req, res);
            return;
        }

        const replayRoute = this.matchReplayRoute(url.pathname);
        if (replayRoute !== undefined && method === "GET") {
            if (replayRoute.download) {
                this.handleDownloadReplay(res, replayRoute.id);
            } else {
                this.handleGetReplay(res, replayRoute.id);
            }
            return;
        }
        if (replayRoute !== undefined && !replayRoute.download && method === "DELETE") {
            this.handleCancelReplay(res, replayRoute.id);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/rounds") {
            this.handleListRecentSpins(res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/play/session") {
            await this.handlePlayNewSession(req, res);
            return;
        }

        const playSpinSessionId = this.matchPlaySpinRoute(url.pathname);
        if (playSpinSessionId !== undefined && method === "POST") {
            await this.handlePlaySpin(req, res, playSpinSessionId);
            return;
        }

        const playFindAnyWinSessionId = this.matchPlayFindAnyWinRoute(url.pathname);
        if (playFindAnyWinSessionId !== undefined && method === "POST") {
            await this.handlePlayFindAnyWin(req, res, playFindAnyWinSessionId);
            return;
        }

        const playFindSymbolWinSessionId = this.matchPlayFindSymbolWinRoute(url.pathname);
        if (playFindSymbolWinSessionId !== undefined && method === "POST") {
            await this.handlePlayFindSymbolWin(req, res, playFindSymbolWinSessionId);
            return;
        }

        const playFindFreeGamesSessionId = this.matchPlayFindFreeGamesRoute(url.pathname);
        if (playFindFreeGamesSessionId !== undefined && method === "POST") {
            await this.handlePlayFindFreeGames(req, res, playFindFreeGamesSessionId);
            return;
        }

        const playFindFreeGamesWinSessionId = this.matchPlayFindFreeGamesWinRoute(url.pathname);
        if (playFindFreeGamesWinSessionId !== undefined && method === "POST") {
            await this.handlePlayFindFreeGamesWin(req, res, playFindFreeGamesWinSessionId);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/deployment/targets") {
            await this.handleListDeploymentTargets(res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/deployment/build-modes") {
            await this.handleGetDeploymentBuildModes(res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/deployment/runs") {
            await this.handleRunDeployment(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/outcome-libraries/generate/estimate") {
            await this.handleEstimateOutcomeLibraryGeneration(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/outcome-libraries/generate") {
            // Kept as a compatibility URL, but it now creates the same pollable
            // lifecycle job as the explicit /jobs entrypoint.
            await this.handleStartOutcomeLibraryGeneration(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/outcome-libraries/generate/jobs") {
            await this.handleStartOutcomeLibraryGeneration(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/outcome-libraries/generate/jobs") {
            this.handleListOutcomeLibraryGenerationJobs(res);
            return;
        }

        const outcomeLibraryJobRoute = (/^\/api\/project\/outcome-libraries\/generate\/jobs\/([^/]+)(?:\/(cancel|resume))?$/).exec(url.pathname);
        if (outcomeLibraryJobRoute !== null) {
            await this.handleOutcomeLibraryGenerationJob(req, method, res, outcomeLibraryJobRoute[1], outcomeLibraryJobRoute[2] as "cancel" | "resume" | undefined);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/outcome-libraries/registry") {
            await this.handleGetOutcomeLibraryRegistry(res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/outcome-source/sample") {
            await this.handleOutcomeSourceSample(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/certification/validate-source") {
            await this.handleValidateCertificationSourceBundle(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/certification/download") {
            if (this.currentContext.mode !== "project") {
                this.sendJson(res, 409, {error: "No active project."});
                return;

            }
            if (this.stopping || this.validationTransitions > 0) {
                this.sendJson(res, 409, {error: "Project is changing; retry the pack download after it settles."});
                return;
            }
            const context = this.currentContext;
            const controller = new AbortController();
            const abort = (): void => controller.abort();
            req.once("aborted", abort);
            res.once("close", abort);
            try {
                const projectRoot = this.canonicalPathIdentity(context.projectRoot);
                const identity = url.searchParams.get("identity") ?? "";
                const outDir = url.searchParams.get("outDir") ?? "";
                const file = url.searchParams.get("file") ?? "";
                const job = this.jobService.list(projectRoot).find(item => item.operation === "certification-build" && item.status === "completed" && item.request.outDir === outDir && (item.result?.provenance?.index as {evidenceContentHash?: string} | undefined)?.evidenceContentHash === identity);
                if (!job) throw new Error("No successful saved certification pack matches this request.");
                const request = validateCertificationBuildRequest(job.request);
                if (typeof job.request.inputIdentity === "string" && this.certificationService.requestIdentity(projectRoot, request) !== job.request.inputIdentity) throw new Error("Pack input files changed; prepare a fresh pack.");
                const operation = this.certificationService.download(projectRoot, request, file, identity, controller.signal);
                this.certificationDownloads.set(controller, operation);
                const download = await operation;
                if (controller.signal.aborted || this.currentContext !== context) throw new Error("Pack download cancelled; reopen the current project and retry.");
                res.writeHead(200, {"Content-Type": download.mime, "Content-Disposition": `attachment; filename="${file.replace(/[^a-zA-Z0-9_.-]/g, "_")}"`, "Content-Length": download.bytes.length});
                res.end(download.bytes);
            } catch (error) {
                if (!res.destroyed) this.sendJson(res, 409, {error: error instanceof Error ? error.message : String(error)});
            } finally {
                this.certificationDownloads.delete(controller);
                req.off("aborted", abort);
                res.off("close", abort);
            }
            return;
        }
        if (method === "POST" && url.pathname === "/api/project/certification/build") {
            await this.handleBuildCertificationPack(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/fairness/configure") {
            await this.handleConfigureFairnessRound(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/fairness/generate") {
            await this.handleGenerateFairnessProof(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/fairness/verify") {
            await this.handleVerifyFairnessProof(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/stakeengine/validate") {
            await this.handleValidateStakeEngineExport(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/stakeengine/export") {
            await this.handleExportStakeEngine(req, res);
            return;
        }

        if (method === "GET" && url.pathname === "/api/project/build/targets") {
            await this.handleListArtifactTargets(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/build/preview") {
            await this.handlePreviewArtifact(req, res);
            return;
        }

        if (method === "POST" && url.pathname === "/api/project/build/build") {
            await this.handleStartArtifactBuild(req, res);
            return;
        }

        const artifactBuildJobRoute = matchArtifactBuildJobRoute(url.pathname);
        if (artifactBuildJobRoute !== undefined) {
            await this.handleArtifactBuildJob(method, res, artifactBuildJobRoute.id, artifactBuildJobRoute.action);
            return;
        }

        const toolId = this.matchToolRoute(url.pathname);
        if (toolId !== undefined) {
            const handled = await this.tryToolHandlers(toolId, method, url, req);
            if (handled !== undefined) {
                this.sendJson(res, handled.status, handled.body);
                return;
            }
        }

        if (method !== "GET") {
            this.sendJson(res, 404, {error: `Not found: ${method} ${url.pathname}`});
            return;
        }

        // Studio uses hash routing, but public links and browser refreshes can still arrive at a
        // client route such as /home/projects. Serve the app shell for those extensionless routes
        // so the client can restore its Home/project state instead of exposing a server 404.
        const filePath = this.resolveStaticFilePath(url.pathname) ?? this.resolveAppShellFilePath(url.pathname);
        if (filePath === undefined) {
            this.sendJson(res, 404, {error: `Not found: ${url.pathname}`});
            return;
        }
        this.sendFile(res, filePath);
    }

    private matchToolRoute(pathname: string): string | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (segments.length >= 3 && segments[0] === "api" && segments[1] === "tools") {
            return decodeURIComponent(segments[2]);
        }
        return undefined;
    }

    private matchSimulationRoute(pathname: string): string | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (segments.length === 4 && segments[0] === "api" && segments[1] === "project" && segments[2] === "simulations") {
            return decodeURIComponent(segments[3]);
        }
        return undefined;
    }

    private matchReportRoute(pathname: string): {id: string; download: boolean} | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (segments.length === 4 && segments[0] === "api" && segments[1] === "project" && segments[2] === "reports") {
            return {id: decodeURIComponent(segments[3]), download: false};
        }
        if (
            segments.length === 5 &&
            segments[0] === "api" &&
            segments[1] === "project" &&
            segments[2] === "reports" &&
            segments[4] === "download"
        ) {
            return {id: decodeURIComponent(segments[3]), download: true};
        }
        return undefined;
    }

    private matchReplayRoute(pathname: string): {id: string; download: boolean} | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (segments.length === 4 && segments[0] === "api" && segments[1] === "project" && segments[2] === "replays") {
            return {id: decodeURIComponent(segments[3]), download: false};
        }
        if (
            segments.length === 5 &&
            segments[0] === "api" &&
            segments[1] === "project" &&
            segments[2] === "replays" &&
            segments[4] === "download"
        ) {
            return {id: decodeURIComponent(segments[3]), download: true};
        }
        return undefined;
    }

    private matchPlaySpinRoute(pathname: string): string | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (
            segments.length === 6 &&
            segments[0] === "api" &&
            segments[1] === "project" &&
            segments[2] === "play" &&
            segments[3] === "sessions" &&
            segments[5] === "spin"
        ) {
            return decodeURIComponent(segments[4]);
        }
        return undefined;
    }

    private matchPlayFindAnyWinRoute(pathname: string): string | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (
            segments.length === 6 &&
            segments[0] === "api" &&
            segments[1] === "project" &&
            segments[2] === "play" &&
            segments[3] === "sessions" &&
            segments[5] === "find-any-win"
        ) {
            return decodeURIComponent(segments[4]);
        }
        return undefined;
    }

    private matchPlayFindSymbolWinRoute(pathname: string): string | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (
            segments.length === 6 &&
            segments[0] === "api" &&
            segments[1] === "project" &&
            segments[2] === "play" &&
            segments[3] === "sessions" &&
            segments[5] === "find-symbol-win"
        ) {
            return decodeURIComponent(segments[4]);
        }
        return undefined;
    }

    private matchPlayFindFreeGamesRoute(pathname: string): string | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (
            segments.length === 6 &&
            segments[0] === "api" &&
            segments[1] === "project" &&
            segments[2] === "play" &&
            segments[3] === "sessions" &&
            segments[5] === "find-free-games"
        ) {
            return decodeURIComponent(segments[4]);
        }
        return undefined;
    }

    private matchPlayFindFreeGamesWinRoute(pathname: string): string | undefined {
        const segments = pathname.split("/").filter((segment) => segment.length > 0);
        if (
            segments.length === 6 &&
            segments[0] === "api" &&
            segments[1] === "project" &&
            segments[2] === "play" &&
            segments[3] === "sessions" &&
            segments[5] === "find-free-games-win"
        ) {
            return decodeURIComponent(segments[4]);
        }
        return undefined;
    }

    private async tryToolHandlers(
        toolId: string,
        method: string,
        url: URL,
        req: IncomingMessage,
    ): Promise<{status: number; body: unknown} | undefined> {
        const handler = this.toolHandlers.find((candidate) => candidate.getToolId() === toolId);
        if (handler === undefined) {
            return undefined;
        }
        const body = await this.readJsonBody(req);
        return handler.handle(this.currentContext, {method, url, body});
    }

    // Every Home handler below follows the same shape: validate the body into a trusted request — a
    // genuinely malformed request (missing/invalid field) is the *only* case that produces an HTTP 4xx
    // with a plain `{error}` body, before StudioHomeService is ever called — then delegate the actual
    // operation to StudioHomeService (which never throws — see its own doc comment) and send its
    // plain-data result back as-is with a 2xx status, letting the DTO's own `status` field (ok/error/
    // invalid/load-error) carry the domain-level outcome. This mirrors GET /api/project/validate
    // returning 200 with a report that may itself say invalid:false — a well-formed request that
    // legitimately failed at the domain level is not a failed HTTP request.

    // Import Project's own "detect" step -- read-only, never registers anything (see
    // StudioProjectRegistrationService.previewImport's own doc comment). Always 200, even for
    // "unrecognized" -- that's an ordinary outcome of pointing detection at an arbitrary path, not a
    // failed request.
    private async handleHomeProjectRegistryPreview(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateProjectLocationRequest((body ?? {}) as ProjectLocationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, await this.projectRegistrationService.previewImport(validated.location));
    }

    // Import Project's own "register" step -- always origin "external" (see
    // StudioProjectRegistrationService.registerExternal's own doc comment); a managed project is only
    // ever registered internally by Studio itself.
    private async handleHomeProjectRegistryRegister(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateProjectRegistrationRequest((body ?? {}) as ProjectRegistrationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const result = await this.projectRegistrationService.registerExternal(validated.location, validated.name);
        this.sendJson(res, result.status === "ok" ? 201 : 200, result);
    }

    // Duplicating a saved game design is a producer's normal variant workflow: copy the authored math,
    // keep the source untouched, and let Studio pick a fresh managed directory/Game id. Only Blueprint
    // projects are duplicated here; packages, outcome libraries and worksheets have their own provenance
    // and are deliberately not silently rewritten into a new game identity.
    private async handleHomeProjectRegistryDuplicate(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateProjectLocationRequest((body ?? {}) as ProjectLocationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const source = await this.projectRegistrationService.previewImport(validated.location);
        if (source.status !== "recognized") {
            this.sendJson(res, 400, {error: "Studio could not identify that location as a project it can duplicate."});
            return;
        }
        if (source.type !== "blueprint") {
            this.sendJson(res, 400, {error: "Only saved game designs can be duplicated. Open a game design project and try again."});
            return;
        }

        const loaded = this.blueprintService.load(source.location);
        if (loaded.status !== "ok") {
            this.sendJson(res, 400, {error: loaded.error});
            return;
        }
        const sourceBlueprint = loaded.blueprint as Record<string, unknown>;
        const sourceInfo = sourceBlueprint.info;
        if (typeof sourceInfo !== "object" || sourceInfo === null || Array.isArray(sourceInfo)) {
            this.sendJson(res, 400, {error: "This game design has no editable info block to duplicate."});
            return;
        }
        const info = sourceInfo as Record<string, unknown>;
        const sourceName = typeof info.name === "string" && info.name.trim().length > 0
            ? info.name.trim()
            : source.suggestedName;
        const sourceId = typeof info.id === "string" && info.id.trim().length > 0
            ? info.id.trim()
            : "game-design";
        let candidateId = `${sourceId}-copy`;
        let copyName = `${sourceName} copy`;

        for (let attempt = 0; attempt < 50; attempt++) {
            const copy = structuredClone(sourceBlueprint);
            copy.info = {...info, id: candidateId, name: copyName};
            const result = await Promise.resolve(this.blueprintService.saveManaged(copy));
            if (result.status === "ok") {
                let registration;
                try {
                    registration = await this.registerManagedProject(result.path, copyName, undefined);
                } catch {
                    this.blueprintService.discardManagedSave(result.path);
                    this.sendJson(res, 500, {error: `Could not register the duplicated game at "${result.path}".`});
                    return;
                }
                if (registration.status !== "ok") {
                    this.blueprintService.discardManagedSave(result.path);
                    this.sendJson(res, 500, {error: `Could not register the duplicated game at "${result.path}".`});
                    return;
                }
                this.sendJson(res, 201, {status: "ok", entry: registration.entry, path: result.path, name: copyName});
                return;
            }
            if (result.status === "unavailable" && result.suggestedGameId !== undefined) {
                candidateId = result.suggestedGameId;
                copyName = `${sourceName} copy ${attempt + 2}`;
                continue;
            }
            this.sendJson(res, 400, {error: result.error});
            return;
        }
        this.sendJson(res, 409, {error: "Studio could not find a free name for the duplicate. Rename the original or remove an old copy, then try again."});
    }

    private async handleHomeProjectRegistryRemove(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateProjectLocationRequest((body ?? {}) as ProjectLocationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        await this.projectRegistrationService.remove(validated.location);
        this.sendJson(res, 200, {status: "ok"});
    }

    private async handleHomeProjectRegistryRemoveMissing(res: ServerResponse): Promise<void> {
        const removed = await this.projectRegistrationService.removeMissing();
        this.sendJson(res, 200, {status: "ok", removed});
    }

    private async handleHomeProjectRegistryRelocate(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateProjectRelocationRequest((body ?? {}) as ProjectRelocationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, await this.projectRegistrationService.relocate(validated.location, validated.newLocation));
    }

    private async handleHomeOpenProject(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateOpenProjectRequest((body ?? {}) as OpenProjectRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        if (this.rejectUnconfirmedProjectTransition(res, validated.confirmActiveJobs, validated.projectRoot)) return;

        const sourcePath = this.canonicalPathIdentity(validated.projectRoot);
        const restartRecovery = {action: "retry", reason: "Project preparation is not resumable after restart. Reopen the same project to retry."} as const;
        // Failed and cancelled executions are not restart-recovery records: their terminal copy tells the user
        // what to do next without claiming Studio restarted (the job card renders `recovery` as "Next: ...").
        const recovery = {action: "retry", reason: "Reopen the same project when ready."} as const;

        // loadProjectDashboardContext (behind StudioHomeService.openProject()) only ever resolves
        // "loaded", "outcome-source", "artifact", or "error" — "empty"/"loading" are exclusively synthesized
        // elsewhere in this class. A resolved "outcomeLibrary"/"stakeAdapter" project opens straight
        // into its own canonical-reader-backed dashboard, while a PAR workbook opens as its own
        // exchange-only artifact (see ProjectDashboardContext's own doc comment); neither carries a
        // `game` manifest to report back.
        // Every Home intent owns a generation, including an open of the same path.  In particular it
        // must supersede a direct-entry dashboard load and an earlier Home request; sharing the prior
        // controller would let the older handler publish after the newer one completed.
        let preparation: ReturnType<StudioServer["beginRuntimePreparation"]> | undefined;
        let execution: {readonly job: StudioJobView; readonly value: ProjectDashboardContext} | undefined;
        this.validationTransitions++;
        try {
            await this.optimizationService?.releaseCandidates();
            execution = await this.executeCommonOperation<ProjectDashboardContext>(
                res,
                {
                    projectId: sourcePath, operation: "project-open-materialization", request: {sourcePath}, conflictKey: `project-open:${sourcePath}`, recoveryOnRestart: restartRecovery,
                    initialProgress: {stage: "Resolving project", unit: "opening stages", current: 0, total: 3, message: "Resolving the requested project source."},
                    reattachedResponse: (job) => ({statusCode: 409, body: {error: "Project opening is already in progress.", activeJobId: job.id, reattached: true}}),
                },
                async ({job, signal, progress}) => {
                    preparation = this.beginRuntimePreparation();
                    const abortPreparation = () => preparation?.controller.abort();
                    signal.addEventListener("abort", abortPreparation, {once: true});
                    try {
                        // Honour the confirmed cancellation before loading the next
                        // runtime. Its asynchronous snapshot may take long enough
                        // for the old project's generator to publish otherwise.
                        if (validated.confirmActiveJobs) await this.cancelActiveJobsForOldProject(job.id);
                        // Preserve the established Home executor argument/DTO contract;
                        // `sourcePath` above is only the durable canonical job identity.
                        progress({stage: "Preparing game workspace", unit: "opening stages", current: 1, total: 3, message: "Loading the project and preparing the runnable game."});
                        const dashboard = await this.homeService.openProject(validated.projectRoot, {
                            signal: preparation.controller.signal,
                            isCurrent: () => this.isCurrentRuntimePreparation(preparation!),
                        });
                        if (signal.aborted || !this.isCurrentRuntimePreparation(preparation)) {
                            throw new StudioProjectOpeningCancelledError();
                        }
                        if (dashboard.status !== "loaded" && dashboard.status !== "outcome-source" && dashboard.status !== "artifact") {
                            return dashboard;
                        }

                        progress({stage: "Registering project", unit: "opening stages", current: 2, total: 3, message: "Saving the opened-project record."});
                        await this.projectRegistrationService.recordOpened(
                            dashboard.projectRoot,
                            dashboard.status === "loaded" ? dashboard.game.name : path.basename(dashboard.projectRoot),
                            {
                                signal: preparation.controller.signal,
                                isCurrent: () => this.isCurrentRuntimePreparation(preparation!),
                            },
                        );
                        if (signal.aborted || !this.isCurrentRuntimePreparation(preparation)) {
                            throw new StudioProjectOpeningCancelledError();
                        }
                        progress({stage: "Publishing dashboard", unit: "opening stages", current: 3, total: 3, message: "Switching Studio to the opened project."});
                        await this.playService.reset();
                        // Preserve committed history; project provenance distinguishes these records.
                        await this.cancelActiveJobsForOldProject(job.id);
                        this.currentContext = {mode: "project", projectRoot: dashboard.projectRoot};
                        this.projectDashboard = dashboard;
                        return dashboard;
                    } catch (error) {
                        // This named guard is raised only after owned resources
                        // have drained. Return its cancelled result normally;
                        // unknown executor/cleanup exceptions still fail closed.
                        if (error instanceof StudioProjectOpeningCancelledError) {
                            return {status: "error", projectRoot: sourcePath, error: error.message};
                        }
                        throw error;
                    } finally {
                        signal.removeEventListener("abort", abortPreparation);
                    }
                },
                (dashboard, cancelled) => {
                    if (cancelled || (preparation !== undefined && !this.isCurrentRuntimePreparation(preparation))) {
                        return {status: "cancelled", result: {summary: "Project opening was cancelled before a dashboard was published.", detail: {sourcePath}}, recovery};
                    }
                    if (dashboard.status === "loaded" || dashboard.status === "outcome-source" || dashboard.status === "artifact") {
                        return {status: "completed", result: {
                            summary: "Project opening and preparation completed.",
                            outputs: [{path: dashboard.projectRoot, label: "project"}],
                            provenance: {sourcePath},
                            detail: {sourcePath, projectRoot: dashboard.projectRoot},
                        }};
                    }
                    return {status: "failed", error: dashboard.status === "error" ? dashboard.error : `Could not load "${validated.projectRoot}".`, recovery};
                },
                (error, cancelled) => {
                    if (error instanceof StudioProjectOpeningCleanupError) {
                        return {status: "recovery-required", recovery: {action: "retry", reason: error.message}};
                    }
                    if (cancelled || (preparation !== undefined && !this.isCurrentRuntimePreparation(preparation))) {
                        return {status: "recovery-required", recovery: {action: "retry", reason: `Project opening cleanup could not be confirmed: ${error instanceof Error ? error.message : String(error)}. Inspect the runtime resources and restart Studio before reopening the project.`}};
                    }
                    return {status: "failed", error: error instanceof Error ? error.message : String(error), recovery};
                },
            );
        } catch (error) {
            if (preparation !== undefined && !this.isCurrentRuntimePreparation(preparation)) {
                this.sendJson(res, 409, {error: "Project opening was superseded by a newer request."});
                return;
            }
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        } finally {
            this.validationTransitions--;
        }
        if (execution === undefined) return;
        const dashboard = execution.value;
        if (preparation === undefined || !this.isCurrentRuntimePreparation(preparation)) {
            this.sendJson(res, 409, {error: "Project opening was superseded by a newer request."});
            return;
        }
        if (dashboard.status !== "loaded" && dashboard.status !== "outcome-source" && dashboard.status !== "artifact") {
            const message = dashboard.status === "error" ? dashboard.error : `Could not load "${validated.projectRoot}".`;
            this.sendJson(res, 400, {error: message, ...(dashboard.status === "error" && dashboard.errorDetail !== undefined ? {detail: dashboard.errorDetail} : {})});
            return;
        }
        this.sendJson(res, 200, {context: this.currentContext, info: dashboard.status === "loaded" ? dashboard.game : undefined});
    }

    // Always 200: same "a well-formed request that fails at the domain level isn't a failed HTTP
    // request" reasoning as GET /api/project/validate -- a nonexistent/unreadable/non-directory path is
    // an expected outcome of a user typing or navigating anywhere on disk, carried in the DTO's own
    // `status` field (see StudioFsBrowseView) rather than an HTTP error status.
    private handleHomeFsBrowse(res: ServerResponse, url: URL): void {
        const requestedPath = url.searchParams.get("path");
        const base = url.searchParams.get("base");
        const kindParam = url.searchParams.get("kind");
        const kind = kindParam === "file" || kindParam === "any" ? kindParam : "directory";
        this.sendJson(res, 200, this.fsBrowseService.browse(requestedPath ?? undefined, base ?? undefined, kind));
    }

    // Always 200, same "a well-formed request with no useful answer isn't a failed request" reasoning as
    // handleHomeFsBrowse above -- see StudioDefaultLocationView's own doc comment for why every failure
    // mode collapses to a single "unavailable".
    private handleHomeFsDefaultLocation(res: ServerResponse, url: URL): void {
        const name = url.searchParams.get("name");
        this.sendJson(res, 200, this.homeService.resolveDefaultBrowseLocation(name ?? undefined));
    }

    // Unlike handleHomeFsBrowse, a *malformed* request (a missing/invalid "kind") is a real 400 -- the
    // caller (PathInput) always sends a well-formed request; the only domain-level outcomes belong to
    // StudioNativePickerResultView's own status field (selected/cancelled/unavailable/error), same
    // convention as every other Home POST handler in this class. Gated the same way as the availability
    // check above: a non-loopback caller never reaches nativePickerService.pick() at all, so a remote
    // browser can never pop a dialog on the server's own screen even if it calls this endpoint directly
    // (bypassing PathInput's own availability check) -- see isLoopbackRequest's own doc comment.
    private async handleHomeFsNativeBrowse(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateNativeBrowseRequest((body ?? {}) as NativeBrowseRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        if (!this.isLoopbackRequest(req)) {
            this.sendJson(res, 200, REMOTE_NATIVE_PICKER_UNAVAILABLE);
            return;
        }

        this.sendJson(res, 200, await this.nativePickerService.pick(validated));
    }

    // Opens a build's output directory in the OS file manager, on the machine running Studio's server —
    // "Open output folder" on a successful Build/Rebuild. Gated by isLoopbackRequest exactly like
    // handleHomeFsNativeBrowse above (also a real OS command), and reported "unavailable" rather than
    // even attempting it for a remote caller — see that handler's own doc comment. Unlike the native
    // picker, this never pops a dialog to cancel; the only domain-level failure worth reporting is the
    // path not actually being a directory on this server, checked before openInFileManager (itself
    // fire-and-forget, see its own doc comment) is ever called.
    private async handleHomeFsOpenFolder(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateOpenFolderRequest((body ?? {}) as OpenFolderRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        if (!this.isLoopbackRequest(req)) {
            this.sendJson(res, 200, {
                status: "unavailable",
                reason: "Opening a folder is only available to a Studio session connecting from the same machine running its server.",
            });
            return;
        }

        if (!fs.existsSync(validated.path) || !fs.statSync(validated.path).isDirectory()) {
            this.sendJson(res, 200, {status: "error", message: `"${validated.path}" does not exist or is not a directory.`});
            return;
        }

        this.openFolder(validated.path);
        this.sendJson(res, 200, {status: "ok"});
    }

    // The file counterpart to Open output folder. Opening the containing folder is deliberately used
    // across platforms: it is the only common host operation available through openInFileManager while
    // still taking the user directly to the produced file.
    private async handleHomeFsRevealPath(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateOpenFolderRequest((body ?? {}) as OpenFolderRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        if (!this.isLoopbackRequest(req)) {
            this.sendJson(res, 200, {
                status: "unavailable",
                reason: "Revealing a file is only available to a Studio session connecting from the same machine running its server.",
            });
            return;
        }
        if (!fs.existsSync(validated.path)) {
            this.sendJson(res, 200, {status: "error", message: `"${validated.path}" does not exist.`});
            return;
        }
        this.openFolder(fs.statSync(validated.path).isDirectory() ? validated.path : path.dirname(validated.path));
        this.sendJson(res, 200, {status: "ok"});
    }

    // The Blueprint Editor handlers below follow the same validate-then-delegate shape as the Home
    // handlers above — see that block's own doc comment. StudioBlueprintService never throws either;
    // its DTOs' own `status` field carries every domain-level outcome (including a save conflict, which
    // does get a real 409 — see handleBlueprintSave below — since "a file already exists and needs
    // explicit confirmation" is a conflict with current state, the same class of case as an
    // already-running simulation/replay, not a validation failure).
    private async handleBlueprintValidate(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBlueprintValidationRequest((body ?? {}) as BlueprintValidationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        await this.withAdvancedValidation(req, res, signal => this.blueprintService.validateAdvanced(validated.blueprint, signal));
    }

    private async handleBlueprintLoad(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateLoadBlueprintRequest((body ?? {}) as LoadBlueprintRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, this.blueprintService.load(validated.path));
    }

    // Backs BlueprintEditorPage's own background source-check (see StudioBlueprintService.checkSource's
    // own doc comment) -- a caller that already loaded/saved a path and holds its own blueprintHash asks
    // whether the persisted source has since changed externally, without re-sending or re-diffing the
    // full content itself.
    private async handleBlueprintCheckSource(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateCheckBlueprintSourceRequest((body ?? {}) as CheckBlueprintSourceRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, this.blueprintService.checkSource(validated.path, validated.blueprintHash));
    }

    private async handleBlueprintRandom(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBlueprintRandomRequest((body ?? {}) as BlueprintRandomRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, this.blueprintService.random(validated.seed, validated.preset, validated.name));
    }

    private async handleBlueprintSave(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateSaveBlueprintRequest((body ?? {}) as SaveBlueprintRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const result = this.blueprintService.save(validated.path, validated.blueprint, validated.overwrite, validated.expectedHash);
        if (result.status === "ok" && this.currentContext.mode === "project" && path.resolve(this.currentContext.projectRoot) === result.path) {
            // The Dashboard retains a loaded Project snapshot for its Overview. Refresh that snapshot
            // after an in-place Blueprint save so every Project-facing surface observes the newly
            // authoritative source, not the pre-save dashboard model.
            this.startProjectDashboardLoad(result.path, true);
        }
        if (result.status === "ok" && this.currentContext.mode === "project") {
            const savedName = readBlueprintInfo(validated.blueprint).name?.trim();
            // Projects list labels come from the durable registry. A rename saved in Game design must not
            // leave the old label behind until the project is closed and reopened.
            if (savedName !== undefined && savedName.length > 0) {
                this.projectRegistrationService.recordOpened(result.path, savedName).catch(() => undefined);
            }
        }
        this.sendJson(res, this.statusForBlueprintSave(result.status), result);
    }

    private statusForBlueprintSave(status: "ok" | "conflict" | "error"): number {
        if (status === "ok") {
            return 201;
        }
        return status === "conflict" ? 409 : 200;
    }

    // The guided Design Game editor's own "first Save" -- see StudioBlueprintService.saveManaged's own
    // doc comment for the path-choice policy. On "ok", registers the freshly-written file as a *managed*
    // Studio project (see StudioProjectRegistrationService.registerManaged's own doc comment) so it shows
    // up in the Projects tab the same way a `pokie create`/Build-from-Home project already does -- this
    // is the one caller-side step saveManaged() deliberately leaves to StudioServer rather than taking a
    // StudioProjectRegistrationService dependency of its own (same split as homeService.
    // rememberRecentProject() being called from here rather than from inside StudioBlueprintService).
    private async handleBlueprintSaveManaged(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateSaveManagedBlueprintRequest((body ?? {}) as SaveManagedBlueprintRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const response = await this.resolveManagedSaveOperation(validated);
        this.sendJson(res, response.statusCode, response.body);
    }

    private resolveManagedSaveOperation(validated: ReturnType<typeof validateSaveManagedBlueprintRequest>): Promise<ManagedSaveResponse> {
        if (validated.operationId === undefined) {
            return this.saveManagedBlueprintProject(validated);
        }

        const requestFingerprint = crypto
            .createHash("sha256")
            .update(JSON.stringify({blueprint: validated.blueprint, sourceWorkbookPath: validated.sourceWorkbookPath}))
            .digest("hex");
        const existing = this.managedSaveOperations.get(validated.operationId);
        if (existing !== undefined) {
            if (existing.requestFingerprint !== requestFingerprint) {
                return Promise.resolve({statusCode: 409, body: {status: "error", error: "This Create game operation ID belongs to a different game design. Try Create game design again."}});
            }
            return existing.completion;
        }

        while (this.managedSaveOperations.size >= MANAGED_SAVE_OPERATION_CACHE_LIMIT) {
            const oldestOperationId = this.managedSaveOperations.keys().next().value;
            if (oldestOperationId === undefined) break;
            this.managedSaveOperations.delete(oldestOperationId);
        }
        const completion = this.saveManagedBlueprintProject(validated);
        this.managedSaveOperations.set(validated.operationId, {requestFingerprint, completion});
        return completion;
    }

    private async saveManagedBlueprintProject(validated: ReturnType<typeof validateSaveManagedBlueprintRequest>): Promise<ManagedSaveResponse> {
        // A PAR-backed managed save executes the shared prepared artifact
        // publication asynchronously; a normal draft save remains immediate.
        // Awaiting both keeps registration behind the same terminal boundary.
        const result = await Promise.resolve(this.blueprintService.saveManaged(validated.blueprint, validated.sourceWorkbookPath));
        if (result.status === "ok") {
            let registration;
            try {
                registration = await this.registerManagedProject(result.path, result.name, result.sourceWorkbookPath, result.conversionEvidencePath);
            } catch {
                // A managed save is not successful until its Blueprint Project is registered. Roll the
                // freshly-created source back so users never receive a "saved" result for an orphan that
                // disappears from Projects after restart.
                this.blueprintService.discardManagedSave(result.path);
                return {statusCode: 500, body: {status: "error", error: `Could not register the Blueprint Project at "${result.path}".`}};
            }
            if (registration.status !== "ok") {
                // A managed save is not successful until its Blueprint Project is registered.  Roll the
                // freshly-created source back so users never receive a "saved" result for an orphan that
                // disappears from Projects after restart.
                this.blueprintService.discardManagedSave(result.path);
                return {statusCode: 500, body: {status: "error", error: `Could not register the Blueprint Project at "${result.path}".`}};
            }
            // The client can render this freshly persisted row directly, instead of making its visible
            // Projects update depend on a follow-up registry list request settling.
            return {statusCode: 201, body: {...result, registeredProject: registration.entry}};
        }
        return {statusCode: 200, body: result};
    }

    private async registerManagedProject(location: string, name: string, sourceWorkbookPath: string | undefined, conversionEvidencePath?: string) {
        let latestError: unknown;
        for (let attempt = 1; attempt <= MANAGED_PROJECT_REGISTRATION_ATTEMPTS; attempt++) {
            try {
                return await this.projectRegistrationService.registerManaged(location, name, sourceWorkbookPath, conversionEvidencePath);
            } catch (error) {
                latestError = error;
            }
        }
        throw latestError;
    }

    private async handleSymbolArtworkImport(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        const sourcePath = (body as {sourcePath?: unknown} | null)?.sourcePath;
        if (typeof sourcePath !== "string" || sourcePath.trim().length === 0) {
            this.sendJson(res, 400, {error: '"sourcePath" must be a non-empty string.'});
            return;
        }
        const result = this.blueprintService.importSymbolArtwork(sourcePath);
        this.sendJson(res, result.status === "ok" ? 201 : 200, result);
    }

    private handleSymbolArtwork(res: ServerResponse, url: URL): void {
        const blueprintPath = this.activeBlueprintDocumentPath();
        if (blueprintPath === undefined) {
            // Artwork is optional presentation metadata. A package project (or any project without
            // an active Blueprint) has no artwork map, so the map request is an ordinary empty
            // answer. Reserve 404 for an actual image reference that cannot be served.
            if (url.searchParams.get("path") === null) {
                this.sendJson(res, 200, {artwork: {}});
                return;
            }
            this.sendJson(res, 404, {error: "No active project artwork."});
            return;
        }
        const artwork = this.blueprintService.getSymbolArtwork(blueprintPath);
        const reference = url.searchParams.get("path");
        if (reference === null) {
            this.sendJson(res, 200, {artwork});
            return;
        }
        if (!Object.values(artwork).includes(reference)) {
            this.sendJson(res, 404, {error: "Symbol artwork is missing or invalid."});
            return;
        }
        const imagePath = this.blueprintService.resolveSymbolArtwork(blueprintPath, reference);
        if (imagePath === undefined) {
            this.sendJson(res, 404, {error: "Symbol artwork is missing or invalid."});
            return;
        }
        res.writeHead(200, {"Content-Type": "image/png", "Cache-Control": "no-store"});
        res.end(fs.readFileSync(imagePath));
    }

    // A Blueprint can be the active Project's path directly (the persisted registry representation),
    // or the document can live at the managed Project directory's conventional blueprint.json path.
    // Artwork service APIs deliberately accept only that document path because their references are
    // relative to the document's directory, never to an arbitrary active project directory.
    private activeBlueprintDocumentPath(): string | undefined {
        if (this.currentContext.mode !== "project") {
            return undefined;
        }
        const projectPath = path.resolve(this.currentContext.projectRoot);
        if (this.isFile(projectPath)) {
            return projectPath;
        }
        const managedBlueprintPath = path.join(projectPath, "blueprint.json");
        return this.isFile(managedBlueprintPath) ? managedBlueprintPath : undefined;
    }

    private async handleBlueprintBuildPreview(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBlueprintBuildRequest((body ?? {}) as BlueprintBuildRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, this.blueprintService.previewBuild(validated.blueprint, validated.outDir, validated.sourcePath));
    }

    // Same request shape as /validate (just "blueprint") -- reuses validateBlueprintValidationRequest
    // rather than a near-duplicate validator.
    private async handleBlueprintReelStripGenerationPreview(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBlueprintValidationRequest((body ?? {}) as BlueprintValidationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, this.blueprintService.previewReelStripGeneration(validated.blueprint));
    }

    // Same request shape as /validate (just "blueprint"), plus an optional "sharedWeightsSampleSeed" --
    // reuses validateBlueprintValidationRequest rather than a near-duplicate validator for the required
    // "blueprint" field; the seed is optional and purely re-rolls a "symbolWeights"/"default" blueprint's
    // own dynamic inspection sample (see StudioBlueprintService.previewGameModel's own doc comment), so an
    // absent/malformed value just falls back to the default sample rather than a 400. Backs the guided
    // Design Game editor's own live Game Model preview, including its own "New sample" action.
    private async handleBlueprintGameModelPreview(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBlueprintValidationRequest((body ?? {}) as BlueprintValidationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const seed = (body as {sharedWeightsSampleSeed?: unknown} | null)?.sharedWeightsSampleSeed;
        this.sendJson(res, 200, this.blueprintService.previewGameModel(validated.blueprint, typeof seed === "number" ? seed : undefined));
    }

    // Same request shape as /game-model-preview (just "blueprint"). Exact enumeration is cancellable
    // through the request's own close signal, so navigating away from Design Game does not leave an
    // abandoned sweep running against a large draft.
    private async handleBlueprintMathPreview(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBlueprintValidationRequest((body ?? {}) as BlueprintValidationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const controller = new AbortController();
        const abort = (): void => controller.abort();
        const abortOnResponseClose = (): void => {
            if (!res.writableEnded) controller.abort();
        };
        req.once("aborted", abort);
        res.once("close", abortOnResponseClose);
        const requestId = validated.requestId;
        let progressActive = requestId !== undefined;
        if (requestId !== undefined) {
            this.blueprintMathPreviewProgress.set(requestId, {processed: "0", total: "0"});
        }
        try {
            const view = await this.blueprintService.previewMath(
                validated.blueprint,
                controller.signal,
                requestId === undefined
                    ? undefined
                    : (processed, total) => {
                        if (progressActive) {
                            this.blueprintMathPreviewProgress.set(requestId, {processed: processed.toString(), total: total.toString()});
                        }
                    },
            );
            if (!controller.signal.aborted) this.sendJson(res, 200, view);
        } finally {
            progressActive = false;
            if (requestId !== undefined) this.blueprintMathPreviewProgress.delete(requestId);
            req.off("aborted", abort);
            res.off("close", abortOnResponseClose);
        }
    }

    private async handleBlueprintParImport(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateParSheetImportRequest((body ?? {}) as ParSheetImportRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        const sourcePath = this.canonicalPathIdentity(validated.path);
        const sourceContentHash = this.fileContentIdentity(sourcePath);
        const restartRecovery = {action: "rebuild", reason: "PAR import publication is not resumable after restart. Import the same workbook again."} as const;
        const recovery = {action: "rebuild", reason: "Import the same workbook again when ready; a partial import is never applied."} as const;
        const execution = await this.executeCommonOperation(
            res, {
                projectId: `design:${sourcePath}`, operation: "design-par-import", request: {path: sourcePath, sourceContentHash}, conflictKey: `design-par-import:${sourcePath}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Reading workbook", unit: "worksheets", current: "indeterminate", total: "indeterminate", message: "Reading the source PAR workbook before validation."},
                // importParSheet has always resolved a StudioParSheetImportView
                // for domain outcomes.  Keep an exact retry in that DTO family
                // rather than making a harmless reconnect look like transport
                // failure to the Design client.
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "load-error", error: "PAR import is already in progress for this exact request.", activeJobId: job.id, reattached: true}}),
            },
            ({signal}) => this.blueprintService.importParSheet(sourcePath, signal),
            (result, cancelled) => {
                if (cancelled) return {status: "cancelled", result: {summary: "PAR import cancelled after its safe boundary.", detail: {sourcePath}}, recovery};
                if (result.status === "ok") return {status: "completed", result: {
                    summary: "PAR import completed.", outputs: [{path: result.path, label: "Imported PAR workbook"}],
                    provenance: {sourcePath, ...(result.provenance === undefined ? {} : {par: result.provenance})}, detail: {sourcePath},
                }};
                return {status: "failed", error: result.error ?? "PAR import did not complete.", recovery};
            },
            (error, cancelled) => cancelled
                ? {status: "cancelled", result: {summary: "PAR import cancelled after its safe boundary.", detail: {sourcePath}}, recovery}
                : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution !== undefined) this.sendJson(res, 200, execution.value);
    }

    private async handleBlueprintParExport(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateParSheetExportRequest((body ?? {}) as ParSheetExportRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const sourcePath = validated.sourcePath === undefined ? undefined : this.canonicalPathIdentity(validated.sourcePath);
        const destinationPath = this.canonicalPathIdentity(validated.path);
        const blueprintHash = this.blueprintRequestIdentity(validated.blueprint);
        const restartRecovery = {action: "rebuild", reason: "PAR export publication is not resumable after restart. Export the captured source to the captured destination again."} as const;
        const recovery = {action: "rebuild", reason: "Export to the captured destination again when ready; a partial workbook is never published."} as const;
        const execution = await this.executeCommonOperation(
            res, {
                projectId: `design:${sourcePath ?? `draft:${blueprintHash}`}`, operation: "design-par-export", request: {sourcePath, destinationPath, overwrite: validated.overwrite, blueprint: validated.blueprint, blueprintHash}, conflictKey: `design-destination:${destinationPath}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Writing workbook", unit: "worksheets", current: "indeterminate", total: "indeterminate", message: "Writing the PAR workbook to its staging destination."},
                reattachedResponse: (job) => ({statusCode: 409, body: {status: "conflict", path: destinationPath, error: "PAR export is already in progress.", activeJobId: job.id, reattached: true}}),
            },
            ({signal}) => this.blueprintService.exportParSheet(validated.blueprint, destinationPath, validated.overwrite, sourcePath, signal),
            (result, cancelled) => {
                if (cancelled) return {status: "cancelled", result: {summary: "PAR export cancelled after its safe publication boundary.", detail: {sourcePath, destinationPath}}, recovery};
                if (result.status === "ok") return {status: "completed", result: {
                    summary: "PAR export completed.", outputs: [{path: result.path, label: "PAR workbook"}],
                    provenance: {sourcePath, blueprintHash, generator: "Studio PAR Apply workbook"}, detail: {sourcePath, destinationPath: result.path},
                }};
                return {status: "failed", error: "error" in result ? result.error : "PAR export did not publish an output.", recovery};
            },
            (error, cancelled) => cancelled
                ? {status: "cancelled", result: {summary: "PAR export cancelled after its safe publication boundary.", detail: {sourcePath, destinationPath}}, recovery}
                : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution !== undefined) this.sendJson(res, this.statusForParSheetExport(execution.value.status), execution.value);
    }

    private statusForParSheetExport(status: "ok" | "conflict" | "invalid" | "error"): number {
        if (status === "ok") {
            return 201;
        }
        return status === "conflict" ? 409 : 200;
    }

    private async handleBlueprintBuild(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBlueprintBuildRequest((body ?? {}) as BlueprintBuildRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const sourcePath = validated.sourcePath === undefined ? undefined : this.canonicalPathIdentity(validated.sourcePath);
        // Resolve the omitted destination through the same preview as the editor.
        // Passing undefined to the canonical identity helper loses the manifest-id default.
        const preview = this.blueprintService.previewBuild(validated.blueprint, validated.outDir, validated.sourcePath);
        if (preview.status !== "ok") {
            this.sendJson(res, 200, preview);
            return;
        }
        const destinationPath = this.canonicalPathIdentity(preview.projectRoot);
        const blueprintHash = this.blueprintRequestIdentity(validated.blueprint);
        const restartRecovery = {action: "rebuild", reason: "Design build publication is not resumable after restart. Rebuild the captured source and destination."} as const;
        const recovery = {action: "rebuild", reason: "Rebuild from the captured source and destination when ready."} as const;
        const execution = await this.executeCommonOperation(
            res, {
                projectId: `design:${sourcePath ?? `draft:${blueprintHash}`}`, operation: "design-build", request: {sourcePath, destinationPath, blueprint: validated.blueprint, blueprintHash}, conflictKey: `design-destination:${destinationPath}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Building package", unit: "package files", current: "indeterminate", total: "indeterminate", message: "Generating the Design package in its staging destination."},
                // buildBlueprint treats non-2xx as a transport failure.  An
                // in-flight exact request is still a normal StudioBuildResult.
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "error", error: "Design build is already in progress for this exact request.", activeJobId: job.id, reattached: true}}),
            },
            // Keep omitted output omitted: the manifest-id default must pass the generator's
            // directory-name policy, even though job identity uses the resolved destination.
            ({signal}) => this.blueprintService.build(validated.blueprint, validated.outDir === undefined ? undefined : destinationPath, sourcePath, signal),
            (result, cancelled) => {
                if (cancelled) return {status: "cancelled", result: {summary: "Design build cancelled after its safe publication boundary.", detail: {sourcePath, destinationPath}}, recovery};
                if (result.status === "ok") return {status: "completed", result: {
                    summary: "Design package build completed.", outputs: [{path: result.projectRoot, label: "Built Design package"}],
                    provenance: {sourcePath, blueprintHash}, detail: {sourcePath, destinationPath: result.projectRoot},
                }};
                return {status: "failed", error: "error" in result ? result.error : "Design build did not publish an output.", recovery};
            },
            (error, cancelled) => cancelled
                ? {status: "cancelled", result: {summary: "Design build cancelled after its safe publication boundary.", detail: {sourcePath, destinationPath}}, recovery}
                : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution !== undefined) this.sendJson(res, execution.value.status === "ok" ? 201 : 200, execution.value);
    }

    // Resolves `projectRoot`'s own PokieProject (see ProjectTargetResolver) so Inspect/Validate below
    // never assume `projectRoot` is a package directory the way they always used to -- a "blueprint"
    // `projectRoot` is a single JSON file, and probing `<blueprint.json>/package.json` against it
    // throws ENOTDIR rather than reporting a normal "invalid" result; an "outcomeLibrary"/"stakeAdapter"
    // `projectRoot` has no package.json or loadable entry module at all. `undefined` on any resolution
    // failure (unrecognized, ambiguous, or a genuine I/O error) so both callers can safely fall back to
    // their existing tsPackage-oriented behavior -- exactly as before this awareness existed -- instead
    // of turning a resolution failure into an Inspect/Validate failure of its own.
    private resolveOpenedProject(projectRoot: string): Promise<PokieProject | undefined> {
        return new ProjectTargetResolver().resolve(projectRoot, {readConfigurationProvenance: false}).catch(() => undefined);
    }

    // A `projectRoot` that's a plain file (not a directory) is always treated as "blueprint", even when
    // resolveOpenedProject() itself came back empty -- e.g. a corrupt/malformed blueprint JSON fails
    // looksLikeGameBlueprintFile's own lightweight recognition (see ProjectTargetResolver's blueprint
    // adapter) and so resolves to `undefined`, not "blueprint". Falling through to the tsPackage-oriented
    // path in that case is exactly the bug this method exists to prevent: package.json-shaped Inspect/
    // Validate assume a directory, and a file `projectRoot` still hits the same ENOTDIR reading
    // `<projectRoot>/package.json`. A file can never legitimately be a package directory regardless of
    // what the resolver made of its contents, so this is a strict widening of "blueprint", not a new type.
    private isOpenedBlueprintProject(projectRoot: string, resolved: PokieProject | undefined): boolean {
        return resolved !== undefined ? resolved.type === "blueprint" : !this.isWasmPath(projectRoot) && this.isFile(projectRoot);
    }

    private isFile(targetPath: string): boolean {
        try {
            return fs.statSync(targetPath).isFile();
        } catch {
            return false;
        }
    }

    private async handleInspectProject(res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const projectRoot = this.currentContext.projectRoot;
        const resolved = await this.resolveOpenedProject(projectRoot);
        if (resolved === undefined && this.isWasmPath(projectRoot)) {
            this.sendJson(res, 409, {error: await this.describeUnresolvedWasm(projectRoot)});
            return;
        }
        if (this.isOpenedBlueprintProject(projectRoot, resolved)) {
            this.sendJson(res, 200, this.inspectBlueprintProject(projectRoot));
            return;
        }
        if (resolved !== undefined && (resolved.type === "outcomeLibrary" || resolved.type === "stakeAdapter")) {
            this.sendJson(res, 200, await this.inspectOutcomeSourceProject(resolved));
            return;
        }
        if (resolved?.type === "parWorkbook") {
            this.sendJson(res, 200, await this.inspectParWorkbookProject(resolved));
            return;
        }
        if (resolved?.type === "wasm") {
            this.sendJson(res, 200, await this.inspectWasmProject(resolved));
            return;
        }
        this.sendJson(res, 200, this.gamePackageInspector.inspect(projectRoot));
    }

    private async withAdvancedValidation(req: IncomingMessage, res: ServerResponse, run: (signal: AbortSignal) => Promise<unknown>): Promise<void> {
        if (this.validationTransitions > 0) throw new StudioHttpRequestError(409, "Project is changing. Validate the current source after the transition completes.");
        const controller = new AbortController();
        const context = this.currentContext;
        const abort = (): void => controller.abort();
        req.once("aborted", abort);
        res.once("close", abort);
        const operation = run(controller.signal);
        this.advancedValidations.set(controller, operation);
        try {
            const result = await operation;
            if (this.currentContext !== context) throw new StudioHttpRequestError(409, "Project changed. Validate the current source again.");
            if (!res.destroyed) this.sendJson(res, 200, result);
        } finally {
            this.advancedValidations.delete(controller);
            req.off("aborted", abort);
            res.off("close", abort);
        }
    }

    private async handleValidateProject(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const root = this.currentContext.mode === "project" ? this.currentContext.projectRoot : undefined;
        if (!root) {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        await this.withAdvancedValidation(req, res, async signal => {
            const sourceBefore = readValidationSourceSnapshot(root);
            const assertCurrent = (): void => {
                const sourceAfter = readValidationSourceSnapshot(root);
                if (sourceAfter.revision !== sourceBefore.revision) {
                    const changes = describeValidationSourceChanges(sourceBefore, sourceAfter, root);
                    throw new StudioHttpRequestError(
                        409,
                        `Source changed during validation${changes.length ? `: ${changes.slice(0, 5).join(", ")}` : ""}. Retry against the current source.`,
                    );
                }
            };
            const cached = this.advancedValidationCache.get(root);
            const advanced = cached?.revision === sourceBefore.revision
                ? cached.report
                : await this.advancedModelValidator.validate(root, {signal});
            if (cached?.revision !== sourceBefore.revision && advanced.status !== "cancelled" && advanced.status !== "failed") {
                this.advancedValidationCache.set(root, {revision: sourceBefore.revision, report: advanced});
                if (this.advancedValidationCache.size > 10) {
                    const oldest = this.advancedValidationCache.keys().next().value;
                    if (oldest !== undefined) this.advancedValidationCache.delete(oldest);
                }
            }
            assertCurrent();
            if (advanced.structuralValid === null && advanced.status !== "unsupported" || advanced.status === "cancelled" || advanced.status === "failed") return {
                packageRoot: root, valid: false, game: null, errors: advanced.issues.filter(issue => issue.severity === "error"), warnings: advanced.issues.filter(issue => issue.severity !== "error"), suggestions: [], advanced,
            };
            if (advanced.adapter === "blueprint-runtime-v1" && advanced.sourceRevision) {
                const current = loadGameBlueprint(root, {preserveInvalidAuthoredContent: true, maxBytes: 400000});
                if (computeGameBlueprintHash(current) !== advanced.sourceRevision) {
                    const changes = describeValidationSourceChanges(sourceBefore, readValidationSourceSnapshot(root), root);
                    throw new StudioHttpRequestError(
                        409,
                        `Source changed during validation${changes.length ? `: ${changes.slice(0, 5).join(", ")}` : ""}. Retry against the current source.`,
                    );
                }
                assertCurrent();
                return {packageRoot: root, valid: advanced.structuralValid === true, game: readBlueprintGameIdentity(current), errors: advanced.issues.filter(issue => issue.severity === "error"), warnings: advanced.issues.filter(issue => issue.severity === "warning"), information: advanced.issues.filter(issue => issue.severity === "info"), suggestions: advanced.issues.flatMap(issue => issue.suggestion ? [issue.suggestion] : []), advanced};
            }
            const structural = await this.validateProjectContract(root);
            assertCurrent();
            if (signal.aborted) return {...structural, valid: false, advanced: {...advanced, status: "cancelled", verdict: "inconclusive"}};
            return {...structural, advanced};
        });
    }

    private async validateProjectContract(projectRoot: string): Promise<PokieGamePackageValidationReport> {
        const resolved = await this.resolveOpenedProject(projectRoot);
        if (resolved === undefined && this.isWasmPath(projectRoot)) {
            throw new StudioHttpRequestError(409, await this.describeUnresolvedWasm(projectRoot));
        }
        if (this.isOpenedBlueprintProject(projectRoot, resolved)) {
            return this.validateBlueprintProject(projectRoot);
        }
        if (resolved !== undefined && (resolved.type === "outcomeLibrary" || resolved.type === "stakeAdapter")) {
            return this.validateOutcomeSourceProject(resolved);
        }
        if (resolved?.type === "parWorkbook") {
            return this.validateParWorkbookProject(resolved);
        }
        if (resolved?.type === "wasm") {
            const manifestRead = await readWasmComponentInfo(resolved);
            if (!manifestRead.supported || manifestRead.manifest.artifact === undefined) {
                throw new StudioHttpRequestError(409, manifestRead.supported
                    ? (describeUnsupportedProjectOperation(resolved, VALIDATE_OPERATION)?.message ?? "WASM validation unavailable")
                    : manifestRead.diagnostic.message ?? "WASM validation unavailable");
            }
            return this.validatedCanonicalWasmProject(resolved, manifestRead.manifest);
        }
        return this.gamePackageValidator.validate(projectRoot);
    }

    private async inspectWasmProject(project: PokieProject): Promise<GamePackageInspectionReport> {
        try {
            const manifestRead = await readWasmComponentInfo(project);
            if (!manifestRead.supported) {
                return {packageRoot: project.rootPath, valid: false, error: manifestRead.diagnostic.message};
            }
            return {
                packageRoot: project.rootPath,
                valid: true,
                wasmManifest: {
                    component: manifestRead.manifest.component,
                    schemaVersion: manifestRead.manifest.schemaVersion,
                    serialization: manifestRead.manifest.serialization,
                    host: {
                        rng: manifestRead.manifest.host.rng,
                        services: [...manifestRead.manifest.host.services],
                    },
                    capabilities: [...manifestRead.manifest.capabilities],
                    ...(manifestRead.manifest.minPokieVersion === undefined ? {} : {minPokieVersion: manifestRead.manifest.minPokieVersion}),
                    ...(manifestRead.manifest.artifact === undefined ? {} : {artifact: manifestRead.manifest.artifact}),
                },
            };
        } catch (error) {
            return {packageRoot: project.rootPath, valid: false, error: error instanceof Error ? error.message : String(error)};
        }
    }

    private validatedCanonicalWasmProject(project: PokieProject, manifest: {component: {id: string; name?: string; version: string}}): PokieGamePackageValidationReport {
        return {
            packageRoot: project.rootPath,
            valid: true,
            game: {id: manifest.component.id, name: manifest.component.name ?? manifest.component.id, version: manifest.component.version},
            errors: [],
            warnings: [],
            information: [{code: "wasm-integrity-compatibility", severity: "info", message: "Verified module SHA-256 and byte count, embedded descriptor and configuration hash, manifest shape, runtime version, ABI, serialization and host requirements. This validates artifact integrity and compatibility; it does not certify game mathematics."}],
            suggestions: [],
        };
    }

    private isWasmPath(projectRoot: string): boolean {
        return isWasmComponentFile(projectRoot);
    }

    private async describeUnresolvedWasm(projectRoot: string): Promise<string> {
        try {
            await new ProjectTargetResolver().resolve(projectRoot, {readConfigurationProvenance: false});
            return describeUnavailableWasmComponent();
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
    }

    // Direct Build/Export and job routes cannot trust the dashboard snapshot:
    // its component may have been replaced or its sidecar changed after the
    // project was opened. Resolve the current path for every request, before a
    // job/service can reserve a destination or reach a package loader.
    private async rejectCurrentWasmOperation(res: ServerResponse, operation: string): Promise<boolean> {
        // This is recognition/capability checking, not executable provenance. Loading a package
        // here imports a fresh installed runtime graph on every guarded request (including polls).
        if (this.currentContext.mode !== "project") return false;
        const projectRoot = this.currentContext.projectRoot;
        try {
            const project = await new ProjectTargetResolver().resolve(projectRoot, {readConfigurationProvenance: false});
            if (project?.type === "wasm") {
                const manifest = await readWasmComponentInfo(project);
                const diagnostic = describeUnsupportedProjectOperation(project, operation);
                if (manifest.supported && manifest.manifest.artifact !== undefined && diagnostic === undefined) return false;
                await this.playService.reset();
                this.sendJson(res, 409, {error: diagnostic?.message ?? describeUnavailableWasmComponent()});
                return true;
            }
            if (project === undefined && this.isWasmPath(projectRoot)) {
                await this.playService.reset();
                this.sendJson(res, 409, {error: await this.describeUnresolvedWasm(projectRoot)});
                return true;
            }
            return false;
        } catch (error) {
            if (!this.isWasmPath(projectRoot)) return false;
            await this.playService.reset();
            this.sendJson(res, 409, {error: error instanceof Error ? error.message : String(error)});
            return true;
        }
    }

    // Overview's exact-math card reads only an already-computed compatible Outcome Library: exact
    // headline metrics and payout distribution come from the bundle's own mode index, and the optional
    // line/symbol breakdown is read from the retained RoundRecords. Generation remains the explicit
    // Build/Export (or Overview "Compute exact math") action, so merely opening Overview never writes
    // project files or silently recomputes a changed design.
    private async handleExactMath(res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {status: "error", message: "No active project."});
            return;
        }
        if (this.stopping || this.validationTransitions > 0) {
            this.sendJson(res, 409, {status: "error", message: "The project is changing; retry the exact-math read after it settles."});
            return;
        }
        const context = this.currentContext;
        try {
            const view = await this.exactMathService.get(context.projectRoot);
            if (this.currentContext !== context) {
                this.sendJson(res, 409, {status: "error", message: "The project changed while the exact analysis was being read. Reopen it and retry."});
                return;
            }
            this.sendJson(res, 200, view);
        } catch (error) {
            this.sendJson(res, 500, {status: "error", message: error instanceof Error ? error.message : String(error)});
        }
    }

    // Inspect/Validate's own Game Model counterpart -- see buildProjectGameModel's own doc comment for
    // the exact resolved-project-type dispatch (blueprint / outcomeLibrary+stakeAdapter / wasm /
    // tsPackage-default) this delegates to. Always 200: a project whose game model isn't available (a
    // tsPackage/wasm/outcomeLibrary project, or a Blueprint that fails to load) reports that truthfully
    // in the projection's own per-section `reason`, never as an HTTP error -- same "well-formed request,
    // domain-level unavailability" reasoning as GET /api/project/validate. An optional
    // "sharedWeightsSampleSeed" query param re-rolls a "symbolWeights"/"default" blueprint's own dynamic
    // inspection sample (see buildProjectGameModel's own doc comment) for the Game Model Reels view's own
    // "New sample" action -- a malformed/absent value just falls back to the default sample.
    private async handleGameModel(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const context = this.currentContext;
        const projectRoot = context.projectRoot;
        // Preserve a stale component's exact resolver failure.  This endpoint
        // runs after an earlier open may already have accepted the component,
        // so a sidecar edit must not become a package-inspection fallback.
        let resolved: PokieProject | undefined;
        let unresolvedWasmReason: string | undefined;
        try {
            resolved = await new ProjectTargetResolver().resolve(projectRoot, {readConfigurationProvenance: false});
        } catch (error) {
            if (this.isWasmPath(projectRoot)) {
                unresolvedWasmReason = error instanceof Error ? error.message : String(error);
            }
        }
        const seedParam = url.searchParams.get("sharedWeightsSampleSeed");
        const seed = seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : undefined;
        await this.withArtifactPreflight(req, res, async signal => {
            const projection = await buildProjectGameModel(
                projectRoot,
                resolved,
                this.isOpenedBlueprintProject(projectRoot, resolved),
                {
                    extractPackage: resolved?.type === "tsPackage" ? (root) => this.artifactBuildService.extractPackageModel(root, signal) : undefined,
                    loadBlueprint: (root) => this.blueprintService.load(root),
                    inspectPackage: (root) => this.gamePackageInspector.inspect(root),
                    importParWorkbook: (root) => new ParSheetImporter().importFromFile(root),
                    readWasmManifest: readWasmComponentInfo,
                },
                seed,
                unresolvedWasmReason,
            );
            // The optimizer's retained verdict is compared against this same authored-source identity.
            // Without it, a page reload forgets the in-memory "saved since" signal and an old verdict can
            // look current. Inventory failure stays "unknown", never a fabricated revision.
            let sourceRevision: string | undefined;
            if (resolved !== undefined) {
                try {
                    sourceRevision = projectRevision({type: resolved.type, rootPath: resolved.rootPath});
                } catch {
                    sourceRevision = undefined;
                }
            }
            const view = sourceRevision === undefined ? projection : {...projection, sourceRevision};
            if (!res.destroyed && this.currentContext === context) this.sendJson(res, 200, view);
        });
    }

    // Inspect's own blueprint counterpart -- reuses StudioBlueprintService.load() (the same read/parse
    // the Blueprint Editor's own Load action runs) rather than a second, separate blueprint-file reader,
    // and reports the blueprint's own manifest fields in place of package.json's, since a blueprint
    // `projectRoot` has no package.json of its own to read.
    private inspectBlueprintProject(projectRoot: string): GamePackageInspectionReport {
        const loaded = this.blueprintService.load(projectRoot);
        if (loaded.status === "load-error") {
            return {packageRoot: projectRoot, valid: false, error: loaded.error};
        }
        return {packageRoot: projectRoot, valid: true, packageJson: readBlueprintInfo(loaded.blueprint)};
    }

    // Validate's own blueprint counterpart -- runs GameBlueprintValidator (via StudioBlueprintService.
    // validate(), the exact same call the Blueprint Editor's own Validate action makes) against the
    // parsed blueprint instead of PokieGamePackageValidator, which requires a loadable entry module a
    // blueprint `projectRoot` doesn't have. Shaped as a PokieGamePackageValidationReport so Overview's
    // existing validation diagnostics render it exactly as they already do for a tsPackage project.
    private validateBlueprintProject(projectRoot: string): PokieGamePackageValidationReport {
        const loaded = this.blueprintService.load(projectRoot);
        if (loaded.status === "load-error") {
            return {
                packageRoot: projectRoot,
                valid: false,
                game: null,
                errors: [{code: "blueprint-load-failed", severity: "error", message: loaded.error}],
                warnings: [],
                information: [],
                suggestions: [],
            };
        }

        const validated = this.blueprintService.validate(loaded.blueprint);
        const errors = validated.status === "invalid" ? validated.errors : [];
        const warnings = validated.warnings;
        const suggestions = [
            ...new Set([...errors, ...warnings].map((issue) => issue.suggestion).filter((suggestion): suggestion is string => Boolean(suggestion))),
        ];
        return {
            packageRoot: projectRoot,
            valid: errors.length === 0,
            game: readBlueprintGameIdentity(loaded.blueprint),
            errors,
            warnings,
            information: [],
            suggestions,
        };
    }

    // Inspect's own "outcomeLibrary"/"stakeAdapter" counterpart -- dispatches through
    // OutcomeSourceProjectAnalyzer to each type's own canonical reader (OutcomeLibraryFolderReading/
    // StakeEngineOutcomeSourceReading, see that class's own doc comment) instead of GamePackageInspector,
    // which assumes a package.json-bearing directory neither type has.
    private async inspectOutcomeSourceProject(project: PokieProject): Promise<GamePackageInspectionReport> {
        const report = await this.outcomeSourceProjectAnalyzer.analyze(project);
        const errorIssue = report.issues.find((issue) => issue.severity === "error");
        if (errorIssue !== undefined) {
            return {packageRoot: report.rootPath, valid: false, error: errorIssue.message};
        }
        return {packageRoot: report.rootPath, valid: true};
    }

    private async inspectParWorkbookProject(project: PokieProject): Promise<GamePackageInspectionReport> {
        try {
            const imported = await new ParSheetImporter().importFromFile(project.rootPath);
            const error = imported.issues.find((issue) => issue.severity === "error");
            return error === undefined
                ? {packageRoot: project.rootPath, valid: true, packageJson: readBlueprintInfo(imported.blueprint)}
                : {packageRoot: project.rootPath, valid: false, error: error.message};
        } catch (error) {
            return {packageRoot: project.rootPath, valid: false, error: error instanceof Error ? error.message : String(error)};
        }
    }

    private async validateParWorkbookProject(project: PokieProject): Promise<PokieGamePackageValidationReport> {
        try {
            const imported = await new ParSheetImporter().importFromFile(project.rootPath);
            const errors = imported.issues.filter((issue) => issue.severity === "error");
            const warnings = imported.issues.filter((issue) => issue.severity === "warning");
            const information = imported.issues.filter((issue) => issue.severity === "info");
            const suggestions = [...new Set([...errors, ...warnings, ...information].map((issue) => issue.suggestion).filter((suggestion): suggestion is string => Boolean(suggestion)))];
            return {packageRoot: project.rootPath, valid: errors.length === 0, game: readBlueprintGameIdentity(imported.blueprint), errors, warnings, information, suggestions};
        } catch (error) {
            return {
                packageRoot: project.rootPath,
                valid: false,
                game: null,
                errors: [{code: "par-workbook-load-failed", severity: "error", message: error instanceof Error ? error.message : String(error)}],
                warnings: [],
                information: [],
                suggestions: [],
            };
        }
    }

    // Validate's own "outcomeLibrary"/"stakeAdapter" counterpart -- runs the exact same
    // OutcomeSourceProjectAnalyzer.analyze() call as inspectOutcomeSourceProject above instead of
    // PokieGamePackageValidator, which requires a loadable entry module neither an outcome-library bundle
    // nor a Stake Engine export directory has. Shaped as a PokieGamePackageValidationReport so Overview's
    // existing validation diagnostics render it exactly as they already do for a tsPackage/blueprint
    // project. "game" is always null: neither canonical reader resolves a game identity of its own (see
    // OutcomeSourceProjectReport's own doc comment).
    private async validateOutcomeSourceProject(project: PokieProject): Promise<PokieGamePackageValidationReport> {
        const report = await this.outcomeSourceProjectAnalyzer.analyze(project);
        const errors = report.issues.filter((issue) => issue.severity === "error");
        const warnings = report.issues.filter((issue) => issue.severity === "warning");
        const information = report.issues.filter((issue) => issue.severity === "info");
        const suggestions = [
            ...new Set([...errors, ...warnings].map((issue) => issue.suggestion).filter((suggestion): suggestion is string => Boolean(suggestion))),
        ];
        return {
            packageRoot: report.rootPath,
            valid: errors.length === 0,
            game: null,
            errors,
            warnings,
            information,
            suggestions,
        };
    }

    private async handleListDeploymentTargets(res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, DEPLOYMENT_TARGETS_OPERATION)) return;
        this.sendJson(res, 200, this.deploymentService.listTargets(this.currentContext.projectRoot));
    }

    private async handleGetDeploymentBuildModes(res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, BUILD_OPERATION)) return;
        this.sendJson(res, 200, await this.deploymentService.getBuildModes(this.currentContext.projectRoot));
    }

    // A well-formed request that fails at the domain level (unknown targetId, an unreadable/malformed
    // library file) is still returned in the action DTO.  Its prerequisite plan
    // is terminalized below as well: a plan may describe a reusable Outcome
    // Library before a request is checked, but it must not tell the browser that
    // this particular deployment can proceed after a later request preflight
    // has rejected it.
    private async handleRunDeployment(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }

        if (await this.rejectCurrentWasmOperation(res, BUILD_OPERATION)) return;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateDeploymentRunRequest((body ?? {}) as DeploymentRunRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const projectRoot = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const restartRecovery = {action: "rebuild", reason: "Deployment cannot safely resume after Studio restarts. Rebuild and publish again from the captured request."} as const;
        const recovery = {action: "rebuild", reason: "Publish again from the captured request when ready."} as const;
        const execution = await this.executeCommonOperation(
            res,
            {
                projectId: projectRoot, operation: "deployment", request: {...validated, sourceProjectId: projectRoot} as unknown as Readonly<Record<string, unknown>>, conflictKey: `deployment-delivery:${validated.targetId}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Planning deployment", unit: "pipeline stages", current: 0, total: "indeterminate", message: "Validating outputs and delivery boundaries."},
                // runDeployment always resolves its planner view for an
                // operation outcome.  Keep reconnects in that shape too; a
                // bare 409 would be mistaken for a failed HTTP request.
                reattachedResponse: (job) => ({
                    statusCode: 200,
                    body: {...this.deploymentPlannerTerminalView("load-error", "Deployment is already in progress for this exact request.", undefined, validated), activeJobId: job.id, reattached: true},
                }),
            },
            ({signal, progress}) => this.deploymentService.run(projectRoot, validated, {
                signal,
                onProgress: (stage, unit, current, total, message) => progress({stage, unit, current, total, message}),
            }),
            (result, cancelled) => {
                // The deployment executor is the authority for a cancellation
                // that reached one of its delivery boundaries.  Its result can
                // honestly say delivered, not-delivered, or outcome-unknown;
                // do not replace that fact merely because the common signal was
                // also aborted while it was unwinding.
                if (result.status === "cancelled") return {status: "cancelled", result: this.deploymentCancellationResult(validated, result), recovery};
                if (cancelled) return {status: "cancelled", result: {summary: "Deployment cancelled after its last settled delivery boundary.", provenance: {targetId: validated.targetId}, detail: {targetId: validated.targetId, publish: validated.publish, deliveryOutcome: "outcome-unknown"}}, recovery};
                if (result.status === "ok") return {status: "completed", result: {
                    summary: "Deployment completed.", outputs: [{label: "Deployment delivery"}],
                    provenance: {source: result.view.plan.source, targetId: validated.targetId}, detail: {targetId: validated.targetId, publish: validated.publish, delivery: result.view.delivery},
                }};
                const error = result.status === "target-not-found" ? `Unknown deployment target "${validated.targetId}".` : result.error;
                return {status: "failed", error, recovery};
            },
            (error, cancelled) => cancelled
                ? {status: "cancelled", result: {summary: "Deployment cancelled with outcome-unknown delivery state.", provenance: {targetId: validated.targetId}, detail: {targetId: validated.targetId, publish: validated.publish, deliveryOutcome: "outcome-unknown"}}, recovery}
                : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution === undefined) return;
        const result = execution.value;
        // A validated request's planner outcome is part of the action lifecycle,
        // including unavailable/conflict recovery.  Keep it in the normal DTO so
        // apiClient does not discard it while translating a non-2xx response.
        if (result.status === "ok") {
            this.sendJson(res, 200, result.view);
            return;
        }
        if (result.status === "cancelled") {
            // Keep the deployment endpoint's established planner DTO shape;
            // the durable job carries the more precise delivery outcome.
            this.sendJson(res, 200, this.deploymentPlannerTerminalView(
                "load-error",
                `Deployment cancelled with ${result.deliveryOutcome} delivery state.`,
                result.plan,
                validated,
            ));
            return;
        }
        const terminalError = result.status === "target-not-found" ? `Unknown deployment target "${validated.targetId}".` : result.error;
        this.sendJson(res, 200, this.deploymentPlannerTerminalView(result.status, terminalError, result.plan, validated));
    }

    private deploymentCancellationResult(
        request: {readonly targetId: string; readonly publish: boolean},
        result: Extract<Awaited<ReturnType<StudioDeploymentService["run"]>>, {status: "cancelled"}>,
    ): NonNullable<StudioJobView["result"]> {
        return {
            summary: `Deployment cancelled with ${result.deliveryOutcome} delivery state.`,
            outputs: result.view === undefined ? [] : [{label: "Deployment delivery"}],
            provenance: {targetId: request.targetId, source: result.plan.source},
            detail: {targetId: request.targetId, publish: request.publish, deliveryOutcome: result.deliveryOutcome, ...(result.view === undefined ? {} : {delivery: result.view.delivery})},
        };
    }

    private deploymentPlannerTerminalView(
        resultStatus: "target-not-found" | "invalid-modes" | "load-error",
        error: string,
        plan: FormatConversionPlan | undefined,
        request: {targetId: string; publish: boolean},
    ): StudioDeploymentRunView & {status: "unavailable"; error: string} {
        const fallbackPlan: FormatConversionPlan = {
            status: "unavailable" as const,
            source: {kind: "outcomeLibrary" as const, capabilities: []},
            target: {kind: "outcomeLibrary" as const, capabilities: []},
            steps: [],
            preflight: {destinationKind: "directory" as const, estimatedWork: "none" as const, losses: [], oneWay: false},
            diagnostic: {
                code: "missing-data" as const,
                failedEdge: {from: "outcomeLibrary" as const, to: "outcomeLibrary" as const},
                message: error,
                recovery: "Open a recognized POKIE project and retry.",
            },
        };
        // `StudioDeploymentService` prepares the selected library's conversion
        // plan before it can discover request-specific blockers such as an
        // unknown deployment target, stale mode, or unreadable selected file.
        // Preserve that plan's source, target, and prospective steps, but make
        // the response's executable state and diagnostic describe the blocker
        // that actually terminated this request.
        const terminalPlan: FormatConversionPlan = plan?.status === "planned"
            ? {
                ...plan,
                status: "unavailable",
                diagnostic: {
                    // A target id names a deployment endpoint, never an artifact
                    // destination.  In particular an unknown id must not be
                    // rendered as an occupied-output conflict: no conversion
                    // destination was selected or inspected at this point.
                    code: "missing-data",
                    failedEdge: {from: plan.source.kind, to: plan.target.kind},
                    message: error,
                    recovery: "Correct the deployment request or selected library, then try again.",
                },
            }
            : plan ?? fallbackPlan;
        return {
            // Every rejected deployment request is unavailable to execute. A
            // `conflict` terminal state is reserved for planner-owned output
            // destination policy, which deployment does not exercise.
            status: "unavailable",
            error,
            plan: terminalPlan,
            targetId: request.targetId,
            publish: request.publish,
            stages: [],
            descriptorIssues: [],
            compatibilityIssues: [],
            projectionIssues: [],
            fileIssues: [],
        };
    }

    private async handleEstimateOutcomeLibraryGeneration(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            const result: StudioOutcomeLibraryGenerateEstimateView = {status: "conflict", error: "No active project."};
            this.sendJson(res, 409, result);
            return;
        }

        if (await this.rejectCurrentWasmOperation(res, OUTCOME_LIBRARY_GENERATE_OPERATION)) return;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateOutcomeLibraryGenerateEstimateRequest((body ?? {}) as OutcomeLibraryGenerateEstimateRequestInput);
        } catch (error) {
            const result: StudioOutcomeLibraryGenerateEstimateView = {status: "invalid", error: error instanceof Error ? error.message : String(error)};
            this.sendJson(res, 400, result);
            return;
        }

        this.sendJson(res, 200, await this.outcomeLibraryGenerateService.estimate(this.currentContext.projectRoot, validated));
    }

    private async handleStartOutcomeLibraryGeneration(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            // Start rejection is part of the Outcome Library lifecycle, even
            // on the retained direct route.  Keep its recovery classification
            // server-owned instead of making a browser infer one from HTTP.
            this.sendJson(res, 409, {status: "conflict", error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, OUTCOME_LIBRARY_GENERATE_OPERATION)) {
            return;
        }
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateOutcomeLibraryGenerateRequest((body ?? {}) as OutcomeLibraryGenerateRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {status: "invalid", error: error instanceof Error ? error.message : String(error)});
            return;
        }
        // Retained direct callers predate the visible preflight token.  Adapt
        // them through the same server-bound snapshot instead of allowing a
        // second execution path that can skip destination/source validation.
        if (validated.preflightToken === undefined) {
            const preflight = await this.outcomeLibraryGenerateService.estimate(this.currentContext.projectRoot, validated);
            if (preflight.status !== "ok" || preflight.requiresBounded) {
                this.sendJson(res, 409, {
                    // `requiresBounded` is the shared preflight's typed
                    // exact-cap outcome.  Keep that DTO intact so both
                    // retained start routes give the client the same bounded
                    // coverage recovery as the CLI, rather than a generic
                    // transport conflict.
                    // This is deliberately a first-class transport outcome,
                    // not merely a 409 containing a convenient message.  The
                    // browser can therefore render the same capped-coverage
                    // recovery for either retained start route without
                    // guessing from a conflict string.
                    status: preflight.status === "ok" && preflight.requiresBounded ? "requires-bounded" : preflight.status,
                    error: preflight.status === "ok"
                        ? "This outcome space exceeds the exact-generation cap. Select sampled or bounded coverage with a sample size and deterministic seed."
                        : preflight.error,
                    preflight,
                });
                return;
            }
            validated = {...validated, preflightToken: preflight.preflightToken};
        }
        // A supplied token must not be a bypass around the same sampled-opt-in
        // eligibility enforced for the retained compatibility route.  The
        // token is a server-owned immutable preflight, so this does not trust
        // a client assertion about the selected strategy.
        const binding = this.outcomeLibraryGenerateService.getPreflightBinding(validated.preflightToken);
        if (binding === undefined) {
            this.sendJson(res, 409, {status: "conflict", error: "The displayed generation check has expired. Refresh it before generating."});
            return;
        }
        if (binding?.requiresBounded) {
            this.sendJson(res, 409, {
                status: "requires-bounded",
                error: "This outcome space exceeds the exact-generation cap. Select sampled or bounded coverage with a sample size and deterministic seed.",
                preflight: {status: "ok", requiresBounded: true},
            });
            return;
        }
        // Reject drift before allocating a lifecycle record.  The token is a
        // server-owned immutable snapshot, not a capability to run an
        // arbitrarily edited request.  This covers every transport field in
        // the shared key (strategy/sample/cap/identity/destination), while
        // the service rechecks current source and resolved destination.
        if (generationRequestKey(validated) !== binding.requestKey) {
            this.sendJson(res, 409, {status: "conflict", error: "The generation request no longer matches the fixed check. Refresh the displayed check before generating."});
            return;
        }
        const bindingConflict = await this.outcomeLibraryGenerateService.validatePreflightBinding(this.currentContext.projectRoot, validated, binding);
        if (bindingConflict !== undefined) {
            this.sendJson(res, 409, {status: "conflict", error: bindingConflict});
            return;
        }
        try {
            this.sendJson(res, 202, {
                status: "created",
                job: this.outcomeLibraryGenerateJobService.start(
                    this.canonicalPathIdentity(this.currentContext.projectRoot),
                    validated,
                    undefined,
                    this.outcomeLibraryBrowserRequestId(req),
                ),
            });
        } catch (error) {
            this.sendJson(res, 409, {status: "conflict", error: error instanceof Error ? error.message : String(error)});
        }
    }

    private handleListOutcomeLibraryGenerationJobs(res: ServerResponse): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        this.sendJson(res, 200, {jobs: this.outcomeLibraryGenerateJobService.listForProject(this.currentContext.projectRoot)});
    }

    private async handleOutcomeLibraryGenerationJob(req: IncomingMessage, method: string, res: ServerResponse, id: string, action: "cancel" | "resume" | undefined): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if ((action === undefined && method !== "GET") || (action !== undefined && method !== "POST")) {
            this.sendJson(res, 405, {error: "Method not allowed."});
            return;
        }
        if (action === "resume" && await this.rejectCurrentWasmOperation(res, OUTCOME_LIBRARY_GENERATE_OPERATION)) return;
        let job;
        if (action === "cancel") {
            job = this.outcomeLibraryGenerateJobService.cancelForProject(this.canonicalPathIdentity(this.currentContext.projectRoot), id);
        } else if (action === "resume") {
            try {
                job = await this.outcomeLibraryGenerateJobService.resumeForProject(this.canonicalPathIdentity(this.currentContext.projectRoot), id, this.outcomeLibraryBrowserRequestId(req));
            } catch (error) {
                // A resume rebind can race another job's destination ownership.
                // Preserve the Outcome Library recovery DTO rather than letting
                // the HTTP boundary turn that actionable conflict into 500.
                this.sendJson(res, 409, {status: "conflict", error: error instanceof Error ? error.message : String(error)});
                return;
            }
        } else {
            job = this.outcomeLibraryGenerateJobService.getStatusForProject(this.currentContext.projectRoot, id);
        }
        if (job === undefined) {
            this.sendJson(res, 404, {error: action === "resume" ? "Outcome library checkpoint not found." : "Outcome library generation job not found."});
            return;
        }
        if (action === "resume" && job.result?.status === "conflict") {
            this.sendJson(res, 409, {status: "conflict", error: job.result.error, plan: job.result.plan});
            return;
        }
        this.sendJson(res, action === "resume" ? 202 : 200, action === "resume" ? {status: "created", job} : job);
    }

    private async handleGetOutcomeLibraryRegistry(res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }

        if (await this.rejectCurrentWasmOperation(res, OUTCOME_LIBRARY_GENERATE_OPERATION)) return;
        this.sendJson(res, 200, await this.outcomeLibraryGenerateService.registry(this.currentContext.projectRoot));
    }

    /** Opaque rendered-transaction identity; durable job identity stays server-owned. */
    private outcomeLibraryBrowserRequestId(req: IncomingMessage): string | undefined {
        const header = req.headers["x-pokie-outcome-library-request-id"];
        const value = Array.isArray(header) ? header[0] : header;
        return typeof value === "string" && (/^[A-Za-z0-9._:-]{1,128}$/).test(value) ? value : undefined;
    }

    // Draws exactly one outcome from the currently open "outcomeLibrary" project through
    // sampleOutcomeSourceProject -- the same OutcomeLibraryFolderOutcomeSource selector class
    // PreGeneratedSpinCommandHandler already wires in production, never loadPokieGame or a re-derived
    // game-model draw (see that function's own doc comment). This is the native "play" route for a
    // project resolved straight to "outcomeLibrary"/"stakeAdapter" (see loadProjectDashboardContext's
    // own "outcome-source" status) -- a currently open "stakeAdapter" project has no draw contract of
    // its own, so this always resolves to `{supported: false, diagnostic}` for one instead of throwing
    // or ever attempting package-runtime execution (loadGame is never touched by this handler). Always
    // 200: same "a well-formed request that fails at the domain level isn't a
    // failed HTTP request" reasoning as GET /api/project/validate -- the unsupported-capability outcome
    // is carried in the response body's own `supported` field, not an HTTP error status.
    private async handleOutcomeSourceSample(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active outcome-source project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, OUTCOME_SOURCE_SAMPLE_OPERATION)) return;
        if (this.projectDashboard?.status !== "outcome-source") {
            this.sendJson(res, 409, {error: "No active outcome-source project."});
            return;
        }

        const project = this.projectDashboard.project;
        const projectRoot = this.currentContext.projectRoot;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateOutcomeSourceSampleRequest((body ?? {}) as OutcomeSourceSampleRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        // A seeded sample is round 1 of the portable replay sequence, matching Play, simulation,
        // OutcomeSourceDevServer and `pokie replay`; a raw seeded stream would be deterministic but
        // could not be reproduced by its advertised seed/round/mode identity.
        const randomSource =
            validated.seed !== undefined
                ? new SeededWeightedOutcomeRandomSource(deriveDeterministicSeed(validated.seed, 1))
                : new SecureWeightedOutcomeRandomSource();
        const result = await sampleOutcomeSourceProject(project, validated.modeName, randomSource);
        let replay: PreGeneratedRoundReplayDescriptor | undefined;
        let replayId: string | undefined;
        if (result.supported) {
            if (validated.seed !== undefined) {
                const startedAt = Date.now();
                const {selection} = result;
                const record = selection.outcome.record;
                replay = {
                    game: record.origin.game,
                    libraryId: selection.libraryId,
                    libraryHash: selection.libraryHash,
                    modeName: validated.modeName,
                    selectionAlgorithm: "derived-round-seed-v1",
                    seed: validated.seed,
                    round: 1,
                    outcomeId: selection.outcome.id,
                    weight: selection.outcome.weight,
                    totalWin: record.totalWin,
                    payoutMultiplier: record.payoutMultiplier,
                    stake: record.stake,
                    screen: record.screen.map((row) => [...row]),
                    artifact: record,
                    timestamp: startedAt,
                    durationMs: 0,
                };
            }
            const recorded = this.replayService.recordOutcomeSourceSample(projectRoot, result.selection.outcome.record, validated.modeName, replay);
            replayId = recorded.id;
            this.recordOutcomeSourceSample(result.selection.outcome.record, projectRoot, validated.seed, validated.modeName, replay, recorded.descriptor!.sessionId);
        }
        this.sendJson(res, 200, {...result, ...(replay === undefined ? {} : {replay}), ...(replayId === undefined ? {} : {replayId})});
    }

    // Records a "Sample" draw into the shared round history exactly like every other round-producing
    // action in Studio (see StudioRoundRecorder's own doc comment) -- but unlike a Play session, there
    // is no session or wallet behind a one-shot sample draw at all: `sessionId` is a fresh id minted
    // purely as this recorded entry's own identity (so it still fits the shared StudioRuntimeSessionView
    // shape every other source uses), never a reusable session, and `credits` is genuinely omitted rather
    // than fabricated as 0 (see StudioRuntimeSessionView.credits's own doc comment). Every other field --
    // game/bet/win/screen/artifact -- is read straight off the real, already-drawn RoundRecord, never
    // recomputed.
    private recordOutcomeSourceSample(
        roundRecord: RoundRecord,
        projectRoot: string,
        seed: string | undefined,
        modeName: string,
        replay?: PreGeneratedRoundReplayDescriptor,
        sessionId?: string,
    ): void {
        const view: StudioRuntimeSessionView = {
            sessionId: sessionId ?? crypto.randomUUID(),
            game: roundRecord.origin.game,
            bet: roundRecord.stake,
            win: roundRecord.totalWin,
            screen: roundRecord.screen.map((row) => [...row]),
            ...(replay === undefined ? {} : {replay}),
            debug: {artifact: new PokieJsonRoundRecordProjector().project(roundRecord)},
        };
        this.roundRecorder.record(view, {source: "outcome-source-sample", operation: "outcome-source-sample", projectRoot, seed, modeName});
    }

    // StudioReplayExecutionService's own onCompleted hook (see its constructor) -- fires for every
    // completed replay job, but only ever records one when `record.simulationId` is set, i.e. this
    // reproduction genuinely originated from the Replay tab's "Recent Simulation" source (handleStartReplay
    // below only lets that field through once it's verified against a real completed simulation report for
    // this project). Every field comes straight off the real ReplayDescriptor this exact reproduction just
    // produced -- never recomputed, never fabricated for a session/game type that didn't produce one (e.g.
    // `screen`/`debug.artifact` stay absent for a non-video-slot session, same as `credits` staying absent
    // for this stateless one-shot reproduction, mirroring recordOutcomeSourceSample's own reasoning).
    private recordSimulationSampleReplay(record: StudioReplayJobRecord): void {
        if (record.simulationId === undefined || record.descriptor === undefined) {
            return;
        }
        const {descriptor} = record;
        const view: StudioRuntimeSessionView = {
            sessionId: descriptor.sessionId,
            game: descriptor.game,
            bet: descriptor.totalBet,
            win: descriptor.totalWin,
            ...(descriptor.screen !== null ? {screen: descriptor.screen} : {}),
            debug: {recording: descriptor, ...(descriptor.artifact !== undefined ? {artifact: descriptor.artifact} : {})},
            ...(descriptor.outcomeSource !== undefined ? {replay: descriptor.outcomeSource} : {}),
        };
        this.roundRecorder.record(view, {
            source: "simulation-sample",
            operation: "simulation-sample",
            projectRoot: record.projectRoot,
            seed: record.seed,
            modeName: record.modeName,
        });
    }

    // A seeded native simulation's final sampled draw is itself a real outcome-library round. Record
    // that settled portable descriptor immediately, rather than asking the user to manufacture a
    // replay request just to make an ordinary simulation result discoverable in Recent Rounds.
    private recordOutcomeSourceSimulation(record: StudioSimulationJobRecord): void {
        const replay = record.lastReplay;
        if (replay === undefined || replay.game === undefined) {
            return;
        }
        const artifact = replay.artifact;
        const view: StudioRuntimeSessionView = {
            sessionId: crypto.randomUUID(),
            game: replay.game,
            ...(replay.stake === undefined ? {} : {bet: replay.stake}),
            win: replay.totalWin,
            ...(replay.screen === undefined ? {} : {screen: replay.screen}),
            replay,
            ...(artifact === undefined ? {} : {debug: {artifact: new PokieJsonRoundRecordProjector().project(artifact as RoundRecord)}}),
        };
        this.roundRecorder.record(view, {
            source: "simulation-sample",
            operation: "simulation-sample",
            projectRoot: record.projectRoot,
            seed: replay.seed,
            modeName: replay.modeName,
        });
    }

    private async handleValidateCertificationSourceBundle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, CERTIFICATION_VALIDATE_OPERATION)) return;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateCertificationSourceValidateRequest((body ?? {}) as CertificationSourceValidateRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        const projectRoot = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const execution = await this.executeCommonOperation(
            res,
            {
                projectId: projectRoot, operation: "certification-validate", request: {libraryDir: validated.libraryDir},
                // Deep validation has one project-scoped executor slot.  The
                // request is still retained verbatim for exact reattachment,
                // while a different source bundle is a typed conflict before
                // another validator can allocate its own domain work.
                conflictKey: `certification-validate:${projectRoot}`,
                recoveryOnRestart: {action: "retry", reason: "Deep validation is not resumable after restart. Retry the captured validation."},
                initialProgress: {stage: "Validating evidence", unit: "evidence files", current: "indeterminate", total: "indeterminate", message: "Checking certification pack files and origin."},
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "load-error", error: "Certification validation is already in progress for this exact request.", activeJobId: job.id, reattached: true}}),
            },
            ({signal, progress}) => this.certificationService.validateSourceBundle(projectRoot, validated.libraryDir, {
                signal,
                onProgress: (stage, unit, current, total, message) => progress({stage, unit, current, total, message}),
            }),
            (result, cancelled) => {
                if (cancelled) return {status: "cancelled", result: {summary: "Certification source validation cancelled after executor cleanup."}, recovery: {action: "retry", reason: "Retry the captured validation."}};
                if (result.status === "ok") return {status: "completed", result: {summary: "Certification source validation completed.", outputs: [{path: validated.libraryDir, label: "Validated source bundle"}], provenance: {projectRoot, libraryDir: validated.libraryDir}}};
                return {status: "failed", error: result.error, recovery: {action: "retry", reason: "Correct the source bundle and retry validation."}};
            },
            (error, cancelled) => cancelled
                ? {status: "cancelled", result: {summary: "Certification source validation cancelled after executor cleanup."}, recovery: {action: "retry", reason: "Retry the captured validation."}}
                : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery: {action: "retry", reason: "Correct the source bundle and retry validation."}},
        );
        if (execution === undefined) return;
        this.sendJson(res, 200, execution.value);
    }

    private async handleBuildCertificationPack(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, CERTIFICATION_BUILD_OPERATION)) return;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateCertificationBuildRequest((body ?? {}) as CertificationBuildRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const projectRoot = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const recovery = {action: "rebuild", reason: "Rebuild the certification pack from the captured source and destination."} as const;
        let inputIdentity: string | undefined;
        let authorityFailure: string | undefined;
        try {
            if (typeof this.certificationService.requestIdentity === "function") inputIdentity = this.certificationService.requestIdentity(projectRoot, validated);
        } catch (error) {
            authorityFailure = `Could not acquire certification trusted sources: ${error instanceof Error ? error.message : String(error)}. Select existing physical project-local inputs within the 64 MiB / 10000 file budget, then rebuild.`;
        }
        const execution = await this.executeCommonOperation(
            res,
            {
                projectId: projectRoot, operation: "certification-build", request: {...validated, sourceProjectId: projectRoot, ...(inputIdentity ? {inputIdentity} : {}), ...(authorityFailure ? {authorityFailure} : {})} as unknown as Readonly<Record<string, unknown>>,
                conflictKey: `certification-output:${this.canonicalPathIdentity(path.resolve(projectRoot, validated.outDir))}`,
                recoveryOnRestart: recovery,
                initialProgress: {stage: "Building evidence", unit: "evidence files", current: "indeterminate", total: "indeterminate", message: "Writing the certification pack to a staging destination."},
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "error", errors: [], warnings: [], activeJobId: job.id, reattached: true}}),
            },
            ({signal, progress}) => authorityFailure ? Promise.resolve({status: "load-error" as const, error: authorityFailure}) : this.certificationService.build(projectRoot, validated.libraryDir, validated.modes, validated.outDir, {
                signal,
                ...(validated.pack ? {pack: validated.pack} : {}), ...(validated.output ? {output: validated.output} : {}),
                onProgress: (stage, unit, current, total, message) => progress({stage, unit, current, total, message}),
            }),
            (result, cancelled) => {
                if (cancelled) return result.status === "load-error" && (/cleanup failed/).test(result.error) ? {status: "failed", error: result.error, recovery} : {status: "cancelled", result: {summary: "Certification evidence build cancellation settled; inspect the retained executor result for cleanup diagnostics."}, recovery};
                if (result.status === "ok") return {status: "completed", result: {summary: `${result.index.pack?.support.notice ?? "Certification-ready preparation only."} Model representation: ${result.index.pack?.support.coverage ?? "unavailable"}.`, outputs: result.files.map((file) => ({path: file, label: "Certification evidence", downloadPath: `/api/project/certification/download?${new URLSearchParams({outDir: validated.outDir, identity: result.index.evidenceContentHash, file})}`})), provenance: {libraryDir: validated.libraryDir, index: result.index, fileHashes: result.fileHashes ?? {}}, detail: {outDir: validated.outDir, templateHash: result.index.presentation?.templateHash}}};
                return {status: "failed", error: result.status === "load-error" ? result.error : "Certification pack build failed.", recovery: {action: "rebuild", reason: "Correct the source folder and rebuild the certification pack."}};
            },
            (error, cancelled) => cancelled && !(error instanceof Error && (/cleanup failed/).test(error.message))
                ? {status: "cancelled", result: {summary: "Certification evidence build cancellation settled; inspect the retained executor result for cleanup diagnostics."}, recovery}
                : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery: {action: "rebuild", reason: "Correct the source folder and rebuild the certification pack."}},
        );
        if (execution === undefined) return;
        this.sendJson(res, 200, execution.value);
    }

    private async handleConfigureFairnessRound(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, FAIRNESS_CONFIGURE_OPERATION)) return;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateFairnessConfigureRequest((body ?? {}) as FairnessConfigureRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, await this.fairnessService.configure(this.currentContext.projectRoot, validated));
    }

    private async handleGenerateFairnessProof(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, FAIRNESS_GENERATE_OPERATION)) return;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateFairnessGenerateRequest((body ?? {}) as FairnessGenerateRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, await this.fairnessService.generateProof(this.currentContext.projectRoot, validated));
    }

    private async handleVerifyFairnessProof(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, FAIRNESS_VERIFY_OPERATION)) return;

        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateFairnessVerifyRequest((body ?? {}) as FairnessVerifyRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        this.sendJson(res, 200, await this.fairnessService.verify(this.currentContext.projectRoot, validated));
    }

    private async handleValidateStakeEngineExport(req: IncomingMessage, res: ServerResponse): Promise<void> {
        // Direct Stake routes did not have a durable prepared operation or a
        // poll/cancel lifecycle. Retire them explicitly instead of accepting
        // a preflight whose later export could be a different plan.
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, STAKE_ENGINE_EXPORT_OPERATION)) return;
        const body = await this.readJsonBody(req);
        try {
            validateStakeEngineExportValidateRequest((body ?? {}) as StakeEngineExportValidateRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        this.sendJson(res, 410, {
            status: "migration",
            message: "Stake validation moved to /api/project/build/preview. Supply target \"stakeAdapter\" and the final outDir; Build must use the returned preparedOperationId.",
        });
    }

    // A well-formed request that fails at the domain level (an unreadable/malformed library, a
    // pre-existing outDir needing confirmation) still gets its own precise status here — see
    // statusForStakeEngineExport — same convention as handleBlueprintSave/handleBlueprintParExport.
    private async handleExportStakeEngine(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (await this.rejectCurrentWasmOperation(res, STAKE_ENGINE_EXPORT_OPERATION)) return;
        const body = await this.readJsonBody(req);
        try {
            validateStakeEngineExportRequest((body ?? {}) as StakeEngineExportRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        this.sendJson(res, 410, {
            status: "migration",
            message: "Stake export moved to the pollable artifact job. Preview target \"stakeAdapter\" first, then POST /api/project/build/build with its preparedOperationId.",
        });
    }

    private statusForStakeEngineExport(status: "ok" | "conflict" | "unavailable" | "invalid" | "cancelled" | "load-error"): number {
        if (status === "ok") {
            return 201;
        }
        return status === "conflict" ? 409 : 200;
    }

    // GET /api/project/build/targets -- see StudioBuildService.listTargets's own doc comment.
    private async handleListArtifactTargets(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }

        if (await this.rejectCurrentWasmOperation(res, BUILD_OPERATION)) return;
        const context = this.currentContext;
        await this.withArtifactPreflight(req, res, async signal => {
            const result = await this.artifactBuildService.listTargets(context.projectRoot, signal);
            if (!res.destroyed && this.currentContext === context) this.sendJson(res, 200, result);
        });
    }

    // POST /api/project/build/preview -- the pre-build counterpart to POST /api/project/build/build
    // (see StudioBuildService.preview's own doc comment): same request shape, same 400/409 status
    // conventions as the build route below, but never writes anything -- a "conflict" here is the exact same
    // BuildConflictError a subsequent build would hit, reported before the user ever clicks Build.
    private async handlePreviewArtifact(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }

        if (await this.rejectCurrentWasmOperation(res, BUILD_OPERATION)) return;
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBuildRequest((body ?? {}) as BuildRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const context = this.currentContext;
        await this.withArtifactPreflight(req, res, async signal => {
            const result = await this.artifactBuildService.preview(context.projectRoot, validated.target, validated.outDir, signal);
            if (!res.destroyed && this.currentContext === context) this.sendJson(res, this.statusForArtifactPreview(result.status), result);
        });
    }

    private async drainArtifactPreflights(): Promise<void> {
        const results = await Promise.allSettled([...this.artifactPreflights.values()]);
        for (const result of results) {
            if (result.status === "rejected" && result.reason instanceof StudioBuildCheckCleanupError) throw result.reason;
        }
    }

    private async withArtifactPreflight(req: IncomingMessage, res: ServerResponse, run: (signal: AbortSignal) => Promise<void>): Promise<void> {
        if (this.stopping) throw new StudioHttpRequestError(409, "Studio is stopping.");
        if (this.validationTransitions > 0) throw new StudioHttpRequestError(409, "Project is changing; retry the preflight after it settles.");
        const controller = new AbortController();
        const abort = (): void => controller.abort();
        req.once("aborted", abort);
        res.once("close", abort);
        if (req.aborted || res.destroyed) controller.abort();
        const operation = Promise.resolve().then(() => run(controller.signal));
        this.artifactPreflights.set(controller, operation);
        try {
            await operation;
        } catch (error) {
            if (!controller.signal.aborted || error instanceof StudioBuildCheckCleanupError) throw error;
        } finally {
            this.artifactPreflights.delete(controller);
            req.off("aborted", abort);
            res.off("close", abort);
        }
    }

    // Unlike statusForArtifactBuild below, "ok" here is always 200 -- a preview never creates anything, so
    // there is no "201 Created" to report; a "conflict" is still 409, the same real conflict a subsequent
    // build would hit.
    private statusForArtifactPreview(status: "ok" | "unsupported" | "conflict" | "error"): number {
        return status === "conflict" ? 409 : 200;
    }

    // POST /api/project/build/build creates a bounded, pollable job rather than holding one request
    // open through an Outcome/Stake publish.  The client consequently sees preflight and live writer
    // progress before the terminal artifact result, and Cancel can address the same server-side job.
    private async handleStartArtifactBuild(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }

        const projectRoot = this.currentContext.projectRoot;
        if (await this.rejectCurrentWasmOperation(res, BUILD_OPERATION)) return;
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateBuildRequest((body ?? {}) as BuildRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        if (validated.target === "blueprint") {
            // Blueprint publication from a package must consume its reviewed extraction.
            const source = await new ProjectTargetResolver().resolve(projectRoot, {readConfigurationProvenance: false});
            if (this.currentContext.mode !== "project" || this.currentContext.projectRoot !== projectRoot) {
                this.sendJson(res, 409, {error: "The active project changed. Refresh the preview before saving."});
                return;
            }
            if (source?.type === "tsPackage" || validated.preparedOperationId !== undefined) {
                const start = validated.preparedOperationId === undefined ? {status: "stale" as const}
                    : this.artifactBuildService.startPreparedExtraction(projectRoot, validated.preparedOperationId, validated.outDir, validated.deferExecution);
                if (start.status === "stale") {
                    this.sendJson(res, 409, {error: "Package extraction requires its current preparedOperationId and destination. Refresh the preview before saving."});
                } else if (start.status === "conflict") {
                    this.sendJson(res, 409, {error: "A build already owns this destination.", activeJobId: start.activeJobId});
                } else if (start.status === "unsupported") {
                    this.sendJson(res, 409, {error: start.message});
                } else this.sendJson(res, 202, start);
                return;
            }
        }
        if (validated.target === "stakeAdapter") {
            if (validated.preparedOperationId === undefined) {
                this.sendJson(res, 409, {error: "Stake build requires the preparedOperationId returned by its current preview. Refresh the check before building."});
                return;
            }
            const preparedDestination = this.artifactBuildService.preparedStakeProjectionDestination(this.currentContext.projectRoot, validated.preparedOperationId);
            if (preparedDestination === undefined || (validated.outDir !== undefined && validated.outDir !== preparedDestination)) {
                this.sendJson(res, 409, {error: "The prepared Stake operation is stale or names a different destination. Refresh the check before building."});
                return;
            }
            const start = await this.artifactBuildService.startPreparedStakeProjection(this.canonicalPathIdentity(this.currentContext.projectRoot), validated.preparedOperationId, validated.deferExecution);
            if (start.status === "unsupported") {
                this.sendJson(res, 409, {error: start.message});
                return;
            }
            if (start.status === "stale") {
                this.sendJson(res, 409, {error: "The prepared Stake operation is stale or belongs to another project. Refresh the check before building."});
                return;
            }
            if (start.status === "conflict") {
                this.sendJson(res, 409, {error: "A build already owns this destination.", activeJobId: start.activeJobId});
                return;
            }
            this.sendJson(res, 202, {status: "created", job: start.job});
            return;
        }
        const result = this.artifactBuildService.start(this.canonicalPathIdentity(this.currentContext.projectRoot), validated.target, validated.outDir, validated.deferExecution);
        if (result.status === "unsupported") {
            this.sendJson(res, 409, {error: result.message});
            return;
        }
        if (result.status === "conflict") {
            this.sendJson(res, 409, {error: "A build already owns this destination.", activeJobId: result.activeJobId});
            return;
        }
        this.sendJson(res, 202, result);
    }

    private handleArtifactBuildJob(method: string, res: ServerResponse, id: string, action?: string): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return Promise.resolve();
        }
        if (action === "download") {
            if (method !== "GET") {
                this.sendJson(res, 405, {error: "Method not allowed."});
                return Promise.resolve();
            }
            this.handleArtifactBuildDownload(res, id);
            return Promise.resolve();
        }
        if ((action !== undefined && method !== "POST") || (action === undefined && method !== "GET")) {
            this.sendJson(res, 405, {error: "Method not allowed."});
            return Promise.resolve();
        }
        let job;
        if (action === "activate") job = this.artifactBuildService.activateForProject(this.currentContext.projectRoot, id);
        else if (action === "cancel") job = this.artifactBuildService.cancelForProject(this.currentContext.projectRoot, id);
        else job = this.artifactBuildService.getStatusForProject(this.currentContext.projectRoot, id);
        if (job === undefined) {
            this.sendJson(res, 404, {error: "Build job not found."});
            return Promise.resolve();
        }
        this.sendJson(res, 200, job);
        return Promise.resolve();
    }

    private handleArtifactBuildDownload(res: ServerResponse, id: string): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const result = this.artifactBuildService.getDownloadForProject(this.currentContext.projectRoot, id);
        if (result.status === "not-found") {
            this.sendJson(res, 404, {error: `Unknown build job "${id}".`});
            return;
        }
        if (result.status === "not-ready") {
            this.sendJson(res, 409, {error: `Build job "${id}" has no completed single-file output to download.`});
            return;
        }
        if (!fs.existsSync(result.path) || !fs.statSync(result.path).isFile()) {
            this.sendJson(res, 409, {error: `The build output "${result.path}" is no longer available.`});
            return;
        }
        const filename = path.basename(result.filename).replace(/[^a-zA-Z0-9_.-]/g, "_");
        res.writeHead(200, {
            "Content-Type": CONTENT_TYPES[path.extname(result.path)] ?? "application/octet-stream",
            "Content-Disposition": `attachment; filename="${filename}"`,
        });
        res.end(fs.readFileSync(result.path));
    }

    private async handleStartSimulation(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }

        if (await this.rejectCurrentWasmOperation(res, SIM_OPERATION)) return;
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validateSimulationRequest((body ?? {}) as SimulationRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const outcomeSourceProject = this.projectDashboard?.status === "outcome-source" ? this.projectDashboard.project : undefined;
        const result = this.simulationService.start(this.canonicalPathIdentity(this.currentContext.projectRoot), validated, outcomeSourceProject);
        if (result.status === "conflict") {
            this.sendJson(res, 409, {
                error: "A simulation is already running for this project.",
                activeJobId: result.activeJobId,
            });
            return;
        }
        if (result.status === "unsupported") {
            this.sendJson(res, 409, {error: result.message});
            return;
        }
        // Attachment observes existing work; only 202 accepts a new execution.
        this.sendJson(res, result.status === "reattached" ? 200 : 202, result.job);
    }

    private handleGetSimulation(res: ServerResponse, id: string): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const job = this.simulationService.getStatusForProject(this.currentContext.projectRoot, id);
        if (!job) {
            this.sendJson(res, 404, {error: `Unknown simulation id "${id}".`});
            return;
        }
        this.sendJson(res, 200, job);
    }

    private handleCancelSimulation(res: ServerResponse, id: string): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const job = this.simulationService.cancelForProject(this.canonicalPathIdentity(this.currentContext.projectRoot), id);
        if (!job) {
            this.sendJson(res, 404, {error: `Unknown simulation id "${id}".`});
            return;
        }
        this.sendJson(res, 200, job);
    }

    private handleListReports(res: ServerResponse): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        this.sendJson(res, 200, this.simulationService.listReports(this.canonicalPathIdentity(this.currentContext.projectRoot)));
    }

    private handleGetReport(res: ServerResponse, id: string): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const result = this.simulationService.getReport(this.currentContext.projectRoot, id);
        if (result.status === "not-found") {
            this.sendJson(res, 404, {error: `Unknown report id "${id}".`});
            return;
        }
        if (result.status === "not-ready") {
            this.sendJson(res, 409, {error: this.describeReportNotReady(id, result.jobStatus)});
            return;
        }
        const detail: StudioSimulationReportDetail = {report: result.report, statistics: result.statistics, ...(result.sourceRevision === undefined ? {} : {sourceRevision: result.sourceRevision})};
        this.sendJson(res, 200, detail);
    }

    private async handleDownloadReport(res: ServerResponse, id: string, url: URL): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const format = url.searchParams.get("format");
        if (!isReportDownloadFormat(format)) {
            this.sendJson(res, 400, {error: '"format" must be one of "json", "markdown", "html".'});
            return;
        }
        const result = this.simulationService.getReport(this.currentContext.projectRoot, id);
        if (result.status === "not-found") {
            this.sendJson(res, 404, {error: `Unknown report id "${id}".`});
            return;
        }
        if (result.status === "not-ready") {
            this.sendJson(res, 409, {error: this.describeReportNotReady(id, result.jobStatus)});
            return;
        }

        // A download is a math-review artifact, not only a raw job record. Attach the exact reference
        // when — and only when — the report's own source revision still matches the current saved design
        // and the exact library is compatible. A stale or missing library is simply omitted; the sample
        // report must never gain a misleading "exact" comparison.
        let exactReference: SimulationReportExactReference | undefined;
        if (!isSimulationReportSet(result.report) && this.simulationService.isSourceCurrent(this.currentContext.projectRoot, result.sourceRevision)) {
            try {
                const exact = await this.exactMathService.get(this.currentContext.projectRoot);
                if (exact.status === "ok" && (result.report.betMode === undefined || result.report.betMode === exact.modeName)) {
                    const freeGames = exact.freeGamesRtp?.status === "available" ? exact.freeGamesRtp : undefined;
                    exactReference = {
                        modeName: exact.modeName,
                        rtp: freeGames?.totalRtp ?? exact.analysis.rtp,
                        paidSpinRtp: exact.analysis.rtp,
                        hitFrequency: exact.analysis.hitFrequency,
                        outcomes: exact.outcomeCount,
                        ...(exact.featurePayoutsIncluded === undefined ? {} : {featurePayoutsIncluded: exact.featurePayoutsIncluded}),
                        ...(freeGames === undefined ? {} : {freeGamesRtp: {baseRtp: freeGames.baseRtp, featureRtp: freeGames.featureRtp, totalRtp: freeGames.totalRtp}}),
                        libraryHash: exact.libraryHash,
                        generatedAt: exact.generatedAt,
                    };
                }
            } catch {
                exactReference = undefined;
            }
        }

        const download = buildSimulationReportDownload(result.report, id, format, exactReference);
        res.writeHead(200, {
            "Content-Type": download.contentType,
            "Content-Disposition": `attachment; filename="${download.filename}"`,
        });
        res.end(download.body);
    }

    private describeReportNotReady(id: string, jobStatus: StudioSimulationStatus): string {
        if (jobStatus === "queued" || jobStatus === "running") {
            return `Simulation "${id}" has not completed yet (status: ${jobStatus}).`;
        }
        return `Simulation "${id}" has no report (status: ${jobStatus}).`;
    }

    private async handleStartReplay(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }

        if (await this.rejectCurrentWasmOperation(res, REPLAY_OPERATION)) return;
        const body = await this.readJsonBody(req);
        const outcomeSourceProject = this.projectDashboard?.status === "outcome-source" ? this.projectDashboard.project : undefined;
        const isNativeOutcomeLibrary = outcomeSourceProject?.type === "outcomeLibrary";
        let validated;
        try {
            validated = validateReplayRequest((body ?? {}) as ReplayRequestInput, {
                requireOutcomeSourceProvenance: isNativeOutcomeLibrary,
            });
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const recordedOutcomeSource = (body as ReplayRequestInput | undefined)?.outcomeSource;
        if (recordedOutcomeSource !== undefined) {
            if (!isNativeOutcomeLibrary) {
                this.sendJson(res, 400, {error: "This outcome-library replay descriptor requires its original outcome-library project to be open before exact replay."});
                return;
            }
            const incomplete = describeIncompleteOutcomeSourceProvenance(recordedOutcomeSource);
            if (incomplete !== undefined) {
                this.sendJson(res, 400, {error: incomplete});
                return;
            }
            const recorded = recordedOutcomeSource as PreGeneratedRoundReplayDescriptor;
            if (recorded.round !== validated.round || recorded.seed !== validated.seed || recorded.modeName !== validated.modeName) {
                this.sendJson(res, 400, {error: "Replay request seed/round/mode does not match its outcome-library origin. Restore the original descriptor and retry."});
                return;
            }
            try {
                await replayOutcomeSourceProject(outcomeSourceProject, recorded.modeName, recorded.seed, recorded.round, recorded);
            } catch (error) {
                this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
                return;
            }
        }

        // A `simulationId` claims this reproduction is a genuine "Recent Simulation" sample (see
        // recordSimulationSampleReplay) -- verified against a real, completed simulation report for this
        // project before it's ever let through, so a bogus/stale/other-project id can never fabricate
        // provenance for a round that's about to be recorded into the shared history as one.
        if (validated.simulationId !== undefined) {
            const simulationResult = this.simulationService.getReport(this.currentContext.projectRoot, validated.simulationId);
            if (simulationResult.status !== "ok") {
                this.sendJson(res, 400, {error: `Unknown or incomplete simulation "${validated.simulationId}" to sample from.`});
                return;
            }
        }

        if (validated.simulationId !== undefined && !isNativeOutcomeLibrary) {
            const source = this.simulationService.getReport(this.currentContext.projectRoot, validated.simulationId);
            if (source.status !== "ok") return;
            try {
                validated = bindReplayToSimulationReport(validated, source.report, {wasm: this.isWasmPath(this.currentContext.projectRoot)});
            } catch (error) {
                this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
                return;
            }
        }

        const result = this.replayService.start(this.canonicalPathIdentity(this.currentContext.projectRoot), validated, outcomeSourceProject);
        if (result.status === "conflict") {
            this.sendJson(res, 409, {
                error: "A replay is already running for this project.",
                activeJobId: result.activeJobId,
            });
            return;
        }
        if (result.status === "unsupported") {
            this.sendJson(res, 409, {error: result.message});
            return;
        }
        this.sendJson(res, 202, result.job);
    }

    // Validates a user-pasted ReplayDescriptor-shaped JSON (Replay & Debug's "Replay Artifact" find
    // method) before the client attempts an actual reproduction via the existing POST
    // /api/project/replays -- reuses validateReplayRequest as-is for the outer round/seed (the same
    // check a real replay start already applies, so the two can never silently disagree on what counts
    // as valid) and RoundRecordValidator as-is for the optional nested `.artifact`, rather than any
    // new validation logic. The nested artifact's own issues are reported as non-fatal
    // `artifactWarnings` (not a 400) since round/seed alone are already enough to attempt a
    // reproduction -- a slightly malformed artifact *detail* shouldn't block that.
    private async handleInspectReplayArtifact(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const body = await this.readJsonBody(req);
        if (typeof body !== "object" || body === null) {
            this.sendJson(res, 400, {error: "Request body must be a JSON object."});
            return;
        }

        const record = body as Record<string, unknown>;
        if (record.audit !== undefined) {
            try {
                await this.replayService.inspectRecording(this.currentContext.projectRoot, record);
                this.sendJson(res, 200, {round: record.round, seed: record.seed, recording: record, auditStatus: "recorded", artifactWarnings: []});
            } catch (error) {
                this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            }
            return;
        }
        let validated;
        try {
            const outcomeSource = record.outcomeSource;
            const policy = record.modePolicy;
            if (policy !== undefined && (typeof policy !== "object" || policy === null || (policy as {selection?: unknown}).selection !== "repeat-when-available" || typeof (policy as {betModeId?: unknown}).betModeId !== "string")) throw new Error("Invalid simulation replay mode policy.");
            const modeName = typeof outcomeSource === "object" && outcomeSource !== null ? (outcomeSource as {modeName?: unknown}).modeName : (policy as {betModeId?: string} | undefined)?.betModeId;
            // Portable ReplayDescriptor exports use null for an unseeded run.
            // Inspection must accept those bytes as an absent seed; live run
            // requests and exact outcome-library provenance remain strict.
            validated = validateReplayRequest(
                {round: record.round, seed: record.seed === null ? undefined : record.seed, modeName} as ReplayRequestInput,
                {requireOutcomeSourceProvenance: outcomeSource !== undefined},
            );
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        const artifactWarnings =
            record.artifact !== undefined
                ? new RoundRecordValidator().validate(record.artifact as unknown as Parameters<RoundRecordValidator["validate"]>[0]).map((issue) => issue.message)
                : [];

        const outcomeSource = record.outcomeSource;
        if (outcomeSource !== undefined) {
            if (this.projectDashboard?.status !== "outcome-source" || this.projectDashboard.project.type !== "outcomeLibrary") {
                this.sendJson(res, 400, {error: "This outcome-library replay descriptor requires its original outcome-library project to be open before exact replay."});
                return;
            }
            const incomplete = describeIncompleteOutcomeSourceProvenance(outcomeSource);
            if (incomplete !== undefined) {
                this.sendJson(res, 400, {error: incomplete});
                return;
            }
            const recorded = outcomeSource as PreGeneratedRoundReplayDescriptor;
            if (recorded.round !== validated.round || recorded.seed !== validated.seed) {
                this.sendJson(res, 400, {error: "Replay descriptor outer seed/round does not match its outcome-library origin. Restore the original descriptor and retry."});
                return;
            }
            const outerMismatches: string[] = [];
            const compareOuter = (field: string, outerValue: unknown, recordedValue: unknown): void => {
                if (outerValue !== undefined && JSON.stringify(toCanonicalJson(outerValue)) !== JSON.stringify(toCanonicalJson(recordedValue))) {
                    outerMismatches.push(field);
                }
            };
            compareOuter("game", record.game, recorded.game);
            compareOuter("total bet", record.totalBet, recorded.stake);
            compareOuter("total win", record.totalWin, recorded.totalWin);
            compareOuter("screen", record.screen, recorded.screen);
            if (record.artifact !== undefined && recorded.artifact !== undefined) {
                compareOuter("artifact", record.artifact, new PokieJsonRoundRecordProjector<string | number>().project(recorded.artifact));
            }
            if (outerMismatches.length > 0) {
                this.sendJson(res, 400, {
                    error: `Replay descriptor outer result does not match its outcome-library provenance (${outerMismatches.join(", ")}). Restore the original descriptor and retry.`,
                });
                return;
            }
            try {
                await replayOutcomeSourceProject(this.projectDashboard.project, recorded.modeName, recorded.seed, recorded.round, recorded);
            } catch (error) {
                this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
                return;
            }
            // Normalize the real nested artifact only after verification against the opened library.
            this.sendJson(res, 200, {
                round: validated.round, seed: validated.seed, modeName: recorded.modeName, outcomeSource: recorded,
                artifact: new PokieJsonRoundRecordProjector<string | number>().project(recorded.artifact!), artifactWarnings,
            });
            return;
        }

        this.sendJson(res, 200, {round: validated.round, seed: validated.seed, ...(validated.modeName === undefined ? {} : {modeName: validated.modeName}), artifactWarnings});
    }

    private handleListReplays(res: ServerResponse): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        this.sendJson(res, 200, this.replayService.listJobs(this.currentContext.projectRoot));
    }

    private handleGetReplay(res: ServerResponse, id: string): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const job = this.replayService.getStatus(this.currentContext.projectRoot, id);
        if (!job) {
            this.sendJson(res, 404, {error: `Unknown replay id "${id}".`});
            return;
        }
        this.sendJson(res, 200, job);
    }

    private handleCancelReplay(res: ServerResponse, id: string): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const job = this.replayService.cancel(this.canonicalPathIdentity(this.currentContext.projectRoot), id);
        if (!job) {
            this.sendJson(res, 404, {error: `Unknown replay id "${id}".`});
            return;
        }
        this.sendJson(res, 200, job);
    }

    private handleDownloadReplay(res: ServerResponse, id: string): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const result = this.replayService.getDownload(this.currentContext.projectRoot, id);
        if (result.status === "not-found") {
            this.sendJson(res, 404, {error: `Unknown replay id "${id}".`});
            return;
        }
        if (result.status === "not-ready") {
            this.sendJson(res, 409, {error: this.describeReplayNotReady(id, result.jobStatus)});
            return;
        }

        const download = buildReplayDownload(result.descriptor, id);
        res.writeHead(200, {
            "Content-Type": download.contentType,
            "Content-Disposition": `attachment; filename="${download.filename}"`,
        });
        res.end(download.body);
    }

    private describeReplayNotReady(id: string, jobStatus: StudioReplayStatus): string {
        if (jobStatus === "queued" || jobStatus === "running") {
            return `Replay "${id}" has not completed yet (status: ${jobStatus}).`;
        }
        return `Replay "${id}" has no descriptor (status: ${jobStatus}).`;
    }

    // Replay & Debug's "Session Spin" find method -- retained history belongs to its recorded
    // Project, even after a switch. An empty list is still a valid 200, same as StudioSimulationService.listReports()/
    // StudioReplayExecutionService.listJobs() returning [] rather than erroring for "nothing yet".
    private handleListRecentSpins(res: ServerResponse): void {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        const projectId = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const rounds = this.roundRecorder.list().filter((round) =>
            round.studioProjectRoot !== undefined && this.canonicalPathIdentity(round.studioProjectRoot) === projectId,
        );
        this.sendJson(res, 200, rounds);
    }

    // The Play tab's own two handlers -- POST /api/project/play/session (new/reset), POST
    // /api/project/play/sessions/:id/spin -- Studio's own API, never any part of PokieDevServer's own
    // HTTP contract (see StudioPlayService's own doc comment). Same "No active project." 409 guard as
    // every other /api/project/* route; StudioPlayService never throws, so nothing here ever sees a
    // SessionRepository/WalletPort/raw session object either, only the same StudioRuntimeSessionView
    // shape it already renders through.
    private rejectPlayDuringTransition(res: ServerResponse): boolean {
        if (!this.stopping && !this.authoredRuntimeRefresh && this.validationTransitions === 0) return false;
        this.sendJson(res, 409, {error: "Project runtime is changing. Create a new Play session after it finishes."});
        return true;
    }

    private async handlePlayNewSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        if (await this.rejectCurrentWasmOperation(res, PLAY_OPERATION)) return;
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validatePlaySessionRequest((body ?? {}) as PlaySessionRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        if (this.rejectPlayDuringTransition(res)) return;
        const preparation = this.beginRuntimePreparation();
        const projectRoot = this.currentContext.projectRoot;
        const execution = this.playService.newSession(projectRoot, validated.seed, validated.modeName, {
            signal: preparation.controller.signal,
            ...(validated.startingCredits === undefined ? {} : {startingCredits: validated.startingCredits}),
        });
        this.playPreparations.add(execution);
        let result;
        try {
            result = await execution;
        } finally {
            this.playPreparations.delete(execution);
        }
        if (!this.isCurrentRuntimePreparation(preparation) || this.currentContext.mode !== "project" || this.currentContext.projectRoot !== projectRoot) {
            this.sendJson(res, 409, {error: "Play session preparation was superseded by a project change."});
            return;
        }
        if (result.status === "ok") {
            this.sendJson(res, 201, {status: "ok", session: result.session});
            return;
        }
        this.sendJson(res, 200, {status: "failed", error: result.error});
    }

    private async handlePlaySpin(req: IncomingMessage, res: ServerResponse, sessionId: string): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        if (await this.rejectCurrentWasmOperation(res, PLAY_OPERATION)) return;
        let validated;
        try {
            const body = await this.readJsonBody(req);
            validated = validatePlaySpinRequest((body ?? {}) as PlaySpinRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {code: "invalid-command", error: error instanceof Error ? error.message : String(error)});
            return;
        }

        if (this.rejectPlayDuringTransition(res)) return;
        const disconnect = new AbortController();
        const abortDelivery = (): void => disconnect.abort();
        req.once("aborted", abortDelivery);
        res.once("close", abortDelivery);
        let result: StudioPlaySpinResult;
        try {
            result = await this.playService.spin(sessionId, "spin", validated.bet, validated.mode, validated, disconnect.signal);
        } finally {
            req.off("aborted", abortDelivery);
            res.off("close", abortDelivery);
        }
        if (result.status === "ok") {
            this.sendJson(res, 200, {status: "ok", session: result.session});
            return;
        }
        this.sendPlayErrorResult(res, sessionId, result);
    }

    // PlayTab's "Find any win" scenario control -- POST /api/project/play/sessions/:id/find-any-win,
    // body `{bet?, mode?}` carrying the Play tab's current selection. Same response shape/error handling
    // as handlePlaySpin above (StudioPlayService.findAnyWin() returns the exact same
    // StudioPlaySpinResult spin() does -- see its own doc comment), just repeating real spins server-side
    // instead of stopping after exactly one.
    private async handlePlayFindAnyWin(req: IncomingMessage, res: ServerResponse, sessionId: string): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        if (await this.rejectCurrentWasmOperation(res, PLAY_OPERATION)) return;
        let validated;
        try {
            const body = await this.readJsonBody(req);
            validated = validatePlayScenarioRequest((body ?? {}) as PlayScenarioRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        const projectRoot = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const restartRecovery = {action: "new-session", reason: "Scenario search cannot resume after restart because settled wallet state belongs to its original Play session."} as const;
        const recovery = {action: "new-session", reason: "Start a new Play session and retry the search."} as const;
        const execution = await this.executeCommonOperation(
            res, {
                projectId: projectRoot, operation: "play-find-any-win", request: {sessionId, ...validated}, conflictKey: `play:${projectRoot}:${sessionId}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Searching rounds", unit: "attempted spins", current: 0, total: "indeterminate", message: "Spinning until a winning round is settled."},
                // Runtime failure codes distinguish session failures from the HTTP-only project guard.
                // Preserve its normal result union for exact reattachment.
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "error", error: "Scenario search is already in progress for this exact request.", activeJobId: job.id, reattached: true}}),
            },
            ({signal, progress}) => this.playService.findAnyWin(sessionId, {...validated, signal, onProgress: (current, total) => progress({stage: "Searching rounds", unit: "attempted spins", current, total, message: "Waiting for a winning settled round."})}),
            (result, cancelled) => {
                if (cancelled || result.status === "cancelled") return {status: "cancelled", result: this.playCancellationResult(sessionId, "any-win", result.status === "cancelled" ? result.session : undefined), recovery};
                if (result.status === "ok") return {status: "completed", result: {summary: "Play scenario search completed.", outputs: [{label: "Settled Play round"}], provenance: {game: result.session.game}, detail: {sessionId, scenario: "any-win", ...validated, session: result.session}}};
                const error = result.status === "error" && result.code !== undefined ? `${result.code}: ${result.error}` : `Play scenario search ${result.status}.`;
                return {status: "failed", error, recovery};
            },
            (error, cancelled) => cancelled ? {status: "cancelled", result: {summary: "Scenario search stopped after its last settled round.", detail: {sessionId, scenario: "any-win", ...validated}}, recovery} : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution === undefined) return;
        if (execution.value.status === "ok") this.sendJson(res, 200, {status: "ok", session: execution.value.session, ...(execution.value.scenario === undefined ? {} : {scenario: execution.value.scenario})});
        else this.sendPlayErrorResult(res, sessionId, execution.value);
    }

    // PlayTab's "Find symbol win" scenario control -- POST /api/project/play/sessions/:id/find-symbol-win,
    // body `{symbolId}` -- the chooser's own currently-selected symbol, propagated straight through to
    // StudioPlayService.findSymbolWin() (see its own doc comment). Same response shape as
    // handlePlayFindAnyWin above otherwise.
    private async handlePlayFindSymbolWin(req: IncomingMessage, res: ServerResponse, sessionId: string): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        if (await this.rejectCurrentWasmOperation(res, PLAY_OPERATION)) return;
        const body = await this.readJsonBody(req);
        let validated;
        try {
            validated = validatePlayFindSymbolWinRequest((body ?? {}) as PlayFindSymbolWinRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }

        if (this.rejectPlayDuringTransition(res)) return;
        const projectRoot = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const restartRecovery = {action: "new-session", reason: "Scenario search cannot resume after restart because settled wallet state belongs to its original Play session."} as const;
        const recovery = {action: "new-session", reason: "Start a new Play session and retry the search."} as const;
        const execution = await this.executeCommonOperation(
            res, {
                projectId: projectRoot, operation: "play-find-symbol-win", request: {sessionId, symbolId: validated.symbolId, ...(validated.bet === undefined ? {} : {bet: validated.bet}), ...(validated.mode === undefined ? {} : {mode: validated.mode})}, conflictKey: `play:${projectRoot}:${sessionId}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Searching rounds", unit: "attempted spins", current: 0, total: "indeterminate", message: "Spinning until the requested symbol win is settled."},
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "error", error: "Scenario search is already in progress for this exact request.", activeJobId: job.id, reattached: true}}),
            },
            ({signal, progress}) => this.playService.findSymbolWin(sessionId, validated.symbolId, {...(validated.bet === undefined ? {} : {bet: validated.bet}), ...(validated.mode === undefined ? {} : {mode: validated.mode}), signal, onProgress: (current, total) => progress({stage: "Searching rounds", unit: "attempted spins", current, total, message: "Waiting for the requested symbol win."})}),
            (result, cancelled) => {
                if (cancelled || result.status === "cancelled") return {status: "cancelled", result: this.playCancellationResult(sessionId, "symbol-win", result.status === "cancelled" ? result.session : undefined, validated.symbolId), recovery};
                if (result.status === "ok") return {status: "completed", result: {summary: "Play scenario search completed.", outputs: [{label: "Settled Play round"}], provenance: {game: result.session.game}, detail: {sessionId, scenario: "symbol-win", symbolId: validated.symbolId, ...(validated.bet === undefined ? {} : {bet: validated.bet}), ...(validated.mode === undefined ? {} : {mode: validated.mode}), session: result.session}}};
                const error = result.status === "error" && result.code !== undefined ? `${result.code}: ${result.error}` : `Play scenario search ${result.status}.`;
                return {status: "failed", error, recovery};
            },
            (error, cancelled) => cancelled ? {status: "cancelled", result: {summary: "Scenario search stopped after its last settled round.", detail: {sessionId, scenario: "symbol-win", symbolId: validated.symbolId, ...(validated.bet === undefined ? {} : {bet: validated.bet}), ...(validated.mode === undefined ? {} : {mode: validated.mode})}}, recovery} : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution === undefined) return;
        if (execution.value.status === "ok") this.sendJson(res, 200, {status: "ok", session: execution.value.session, ...(execution.value.scenario === undefined ? {} : {scenario: execution.value.scenario})});
        else this.sendPlayErrorResult(res, sessionId, execution.value);
    }

    // PlayTab's "Find free games" scenario control -- POST /api/project/play/sessions/:id/find-free-games,
    // body `{bet?, mode?}` carrying the Play tab's current selection. Same response shape/error handling
    // as handlePlayFindAnyWin above (StudioPlayService.findFreeGames() returns the exact same
    // StudioPlaySpinResult spin() does -- see its own doc comment), just repeating real spins server-side
    // until one actually triggers free games.
    private async handlePlayFindFreeGames(req: IncomingMessage, res: ServerResponse, sessionId: string): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        if (await this.rejectCurrentWasmOperation(res, PLAY_OPERATION)) return;
        let validated;
        try {
            const body = await this.readJsonBody(req);
            validated = validatePlayScenarioRequest((body ?? {}) as PlayScenarioRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        const projectRoot = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const restartRecovery = {action: "new-session", reason: "Scenario search cannot resume after restart because settled wallet state belongs to its original Play session."} as const;
        const recovery = {action: "new-session", reason: "Start a new Play session and retry the search."} as const;
        const execution = await this.executeCommonOperation(
            res, {
                projectId: projectRoot, operation: "play-find-free-games", request: {sessionId, ...validated}, conflictKey: `play:${projectRoot}:${sessionId}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Searching rounds", unit: "attempted spins", current: 0, total: "indeterminate", message: "Spinning until a free-games round is settled."},
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "error", error: "Scenario search is already in progress for this exact request.", activeJobId: job.id, reattached: true}}),
            },
            ({signal, progress}) => this.playService.findFreeGames(sessionId, {...validated, signal, onProgress: (current, total) => progress({stage: "Searching rounds", unit: "attempted spins", current, total, message: "Waiting for a free-games settled round."})}),
            (result, cancelled) => {
                if (cancelled || result.status === "cancelled") return {status: "cancelled", result: this.playCancellationResult(sessionId, "free-games", result.status === "cancelled" ? result.session : undefined), recovery};
                if (result.status === "ok") return {status: "completed", result: {summary: "Play scenario search completed.", outputs: [{label: "Settled Play round"}], provenance: {game: result.session.game}, detail: {sessionId, scenario: "free-games", ...validated, session: result.session}}};
                const error = result.status === "error" && result.code !== undefined ? `${result.code}: ${result.error}` : `Play scenario search ${result.status}.`;
                return {status: "failed", error, recovery};
            },
            (error, cancelled) => cancelled ? {status: "cancelled", result: {summary: "Scenario search stopped after its last settled round.", detail: {sessionId, scenario: "free-games", ...validated}}, recovery} : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution === undefined) return;
        if (execution.value.status === "ok") this.sendJson(res, 200, {status: "ok", session: execution.value.session, ...(execution.value.scenario === undefined ? {} : {scenario: execution.value.scenario})});
        else this.sendPlayErrorResult(res, sessionId, execution.value);
    }

    // PlayTab's "Find winning free games" scenario control -- POST
    // /api/project/play/sessions/:id/find-free-games-win. It uses composite delivery so every attempt
    // is a complete paid round; the search returns only when the feature actually settles with a win.
    private async handlePlayFindFreeGamesWin(req: IncomingMessage, res: ServerResponse, sessionId: string): Promise<void> {
        if (this.currentContext.mode !== "project") {
            this.sendJson(res, 409, {error: "No active project."});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        if (await this.rejectCurrentWasmOperation(res, PLAY_OPERATION)) return;
        let validated;
        try {
            const body = await this.readJsonBody(req);
            validated = validatePlayScenarioRequest((body ?? {}) as PlayScenarioRequestInput);
        } catch (error) {
            this.sendJson(res, 400, {error: error instanceof Error ? error.message : String(error)});
            return;
        }
        if (this.rejectPlayDuringTransition(res)) return;
        const projectRoot = this.canonicalPathIdentity(this.currentContext.projectRoot);
        const restartRecovery = {action: "new-session", reason: "Scenario search cannot resume after restart because settled wallet state belongs to its original Play session."} as const;
        const recovery = {action: "new-session", reason: "Start a new Play session and retry the search."} as const;
        const execution = await this.executeCommonOperation(
            res, {
                projectId: projectRoot, operation: "play-find-free-games-win", request: {sessionId, ...validated}, conflictKey: `play:${projectRoot}:${sessionId}`, recoveryOnRestart: restartRecovery,
                initialProgress: {stage: "Searching rounds", unit: "attempted spins", current: 0, total: "indeterminate", message: "Spinning until a winning free-games round is settled."},
                reattachedResponse: (job) => ({statusCode: 200, body: {status: "error", error: "Scenario search is already in progress for this exact request.", activeJobId: job.id, reattached: true}}),
            },
            ({signal, progress}) => this.playService.findFreeGamesWin(sessionId, {...validated, signal, onProgress: (current, total) => progress({stage: "Searching rounds", unit: "attempted spins", current, total, message: "Waiting for a winning free-games settled round."})}),
            (result, cancelled) => {
                if (cancelled || result.status === "cancelled") return {status: "cancelled", result: this.playCancellationResult(sessionId, "free-games-win", result.status === "cancelled" ? result.session : undefined), recovery};
                if (result.status === "ok") return {status: "completed", result: {summary: "Play scenario search completed.", outputs: [{label: "Settled Play round"}], provenance: {game: result.session.game}, detail: {sessionId, scenario: "free-games-win", ...validated, session: result.session}}};
                const error = result.status === "error" && result.code !== undefined ? `${result.code}: ${result.error}` : `Play scenario search ${result.status}.`;
                return {status: "failed", error, recovery};
            },
            (error, cancelled) => cancelled ? {status: "cancelled", result: {summary: "Scenario search stopped after its last settled round.", detail: {sessionId, scenario: "free-games-win", ...validated}}, recovery} : {status: "failed", error: error instanceof Error ? error.message : String(error), recovery},
        );
        if (execution === undefined) return;
        if (execution.value.status === "ok") this.sendJson(res, 200, {status: "ok", session: execution.value.session, ...(execution.value.scenario === undefined ? {} : {scenario: execution.value.scenario})});
        else this.sendPlayErrorResult(res, sessionId, execution.value);
    }

    // "not-found"/"blocked" are bare `{"error"}` bodies; "error" covers anything else (safe message
    // only, never a stack trace) -- never "not-running"/"conflict", neither of which StudioPlaySpinResult
    // can ever report (there is no server to not be running, and no expectedVersion/shared store to
    // conflict over -- see StudioPlayService.spin()'s own doc comment).
    private sendPlayErrorResult(res: ServerResponse, sessionId: string, result: Exclude<StudioPlaySpinResult, {status: "ok"}>): void {
        if (result.status === "not-found") {
            this.sendJson(res, 404, {error: `Unknown sessionId "${sessionId}".`});
            return;
        }
        if (result.status === "blocked") {
            this.sendJson(res, 400, {error: result.error, ...(result.code ? {code: result.code} : {}), ...(result.retryDisposition ? {retryDisposition: result.retryDisposition} : {}), ...(result.committedProgress ? {committedProgress: result.committedProgress} : {}), ...(result.session ? {session: result.session} : {})});
            return;
        }
        if (result.status === "cancelled") {
            // The compatibility route has historically exposed only the normal
            // Play error DTO for a non-round terminal. The common job retains
            // the optional settled session/round for durable consumers.
            this.sendJson(res, 200, {status: "error", error: "Scenario search was cancelled after its last settled round."});
            return;
        }
        const statusCodes: Record<string, number> = {"invalid-command": 400, "storage-error": 503, "settlement-error": 503, "execution-error": 500};
        const statusCode = result.code === undefined ? 200 : statusCodes[result.code] ?? 409;
        this.sendJson(res, statusCode,
            {status: "error", error: result.error, ...(result.code === undefined ? {} : {code: result.code}), ...(result.retryDisposition ? {retryDisposition: result.retryDisposition} : {}), ...(result.committedProgress ? {committedProgress: result.committedProgress} : {}), ...(result.session ? {session: result.session} : {})});
    }

    private playCancellationResult(
        sessionId: string,
        scenario: "any-win" | "symbol-win" | "free-games" | "free-games-win",
        session?: StudioRuntimeSessionView,
        symbolId?: string,
    ): NonNullable<StudioJobView["result"]> {
        return {
            summary: "Scenario search stopped after its last settled round.",
            outputs: session === undefined ? [] : [{label: "Last settled Play round"}],
            provenance: session === undefined ? {sessionId} : {sessionId, game: session.game},
            detail: {sessionId, scenario, ...(symbolId === undefined ? {} : {symbolId}), ...(session === undefined ? {} : {session})},
        };
    }

    private async readJsonBody(req: IncomingMessage): Promise<unknown> {
        const raw = await this.readBody(req);
        if (!raw) {
            return undefined;
        }
        const contentType = req.headers["content-type"];
        if (typeof contentType !== "string" || !(/^application\/json(?:\s*;|\s*$)/i).test(contentType)) {
            throw new StudioHttpRequestError(415, "Request body must use Content-Type: application/json.");
        }
        try {
            return JSON.parse(raw);
        } catch {
            throw new StudioHttpRequestError(400, "Request body is not valid JSON.");
        }
    }

    // Studio deliberately has one process-local mutable context, not user accounts or cookies. A
    // browser request which changes that context must therefore be same-origin: otherwise any web
    // page reachable by a user on the same network could drive its filesystem/project API.  Direct
    // loopback automation remains supported without an Origin header; a remote client without one
    // is read-only.  The three remote-safe host-action routes are excluded above because they do
    // not perform an action for a remote peer at all.
    //
    // Host is treated as an HTTP authority, never as an arbitrary reflected string. Origin equality
    // establishes browser same-origin, then a non-loopback client must independently match either an
    // explicit operator allowlist or the actual loopback listener authority. Studio intentionally
    // sends no CORS opt-in headers.
    private assertTrustedApiRequest(req: IncomingMessage, method: string, url: URL): void {
        if (!url.pathname.startsWith("/api/")) return;

        const host = req.headers.host;
        if (host !== undefined && (typeof host !== "string" || !this.isValidHttpAuthority(host))) {
            throw new StudioHttpRequestError(400, "Request Host header is invalid.");
        }

        const origin = req.headers.origin;
        if (origin !== undefined) {
            if (typeof origin !== "string" || host === undefined) {
                throw new StudioHttpRequestError(403, "Studio API requests with Origin must identify the same Studio origin.");
            }
            let parsedOrigin: URL;
            try {
                parsedOrigin = new URL(origin);
            } catch {
                throw new StudioHttpRequestError(403, "Studio API request Origin is invalid.");
            }
            if (parsedOrigin.protocol !== "http:" || parsedOrigin.host.toLowerCase() !== host.toLowerCase()) {
                throw new StudioHttpRequestError(403, "Studio API requests must come from the same Studio origin.");
            }
            const canonicalOrigin = this.normalizeTrustedOrigin(parsedOrigin.origin);
            if (!this.isTrustedBrowserOrigin(canonicalOrigin, req)) {
                throw new StudioHttpRequestError(403, "Remote Studio API writes require an explicitly trusted Studio origin.");
            }
            return;
        }

        const isStateChanging = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
        if (isStateChanging && !this.isLoopbackRequest(req) && !REMOTE_NO_ORIGIN_SAFE_POST_PATHS.has(url.pathname)) {
            throw new StudioHttpRequestError(403, "Remote Studio API writes require a same-origin Origin header.");
        }
    }

    private isValidHttpAuthority(value: string): boolean {
        // No whitespace, userinfo, path, query or fragment. Host/IP names plus an optional port are
        // enough for Studio's direct HTTP listener; the stricter grammar also keeps comparisons with
        // URL.host unambiguous for IPv6 bracket notation.
        return (/^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?$/i).test(value);
    }

    private isTrustedRemoteOrigin(origin: string): boolean {
        return this.configuredTrustedOrigins.has(origin);
    }

    private isTrustedBrowserOrigin(origin: string, req: IncomingMessage): boolean {
        if (this.isTrustedRemoteOrigin(origin)) return true;
        if (!this.isLoopbackRequest(req)) return false;
        // A local TCP peer is not itself proof that an arbitrary Host/Origin points at this
        // listener: browsers can send a same-origin-looking request for a hostile authority to a
        // loopback service.  Local browser origins must name a loopback authority on this actual
        // listener's port.  Origin-less loopback automation remains deliberately allowed above.
        const parsed = new URL(origin);
        // WHATWG URL keeps IPv6 brackets in hostname on current Node releases,
        // while Node's listener address is unbracketed. Compare canonical host
        // values rather than rejecting a valid browser Origin such as [::1].
        const hostname = this.normalizeHostName(parsed.hostname);
        if (hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "::1") return false;
        const address = this.server?.address();
        const listenerPort = typeof address === "object" && address !== null ? address.port : this.port;
        if (Number(parsed.port || 80) !== listenerPort) return false;
        // A raw loopback TCP peer can forge Host/Origin for the *other*
        // loopback address family. Only accept an authority this listener can
        // actually serve: a v4-only binding is not an IPv6 listener and vice
        // versa. Wildcard bindings deliberately serve either local family.
        const listenerHost = this.normalizeHostName(typeof address === "object" && address !== null ? address.address : this.host);
        if (listenerHost === "127.0.0.1") return hostname === "127.0.0.1" || hostname === "localhost";
        if (listenerHost === "::1") return hostname === "::1" || hostname === "localhost";
        return true;
    }

    private normalizeHostName(hostname: string): string {
        const normalized = hostname.toLowerCase();
        return normalized.startsWith("[") && normalized.endsWith("]") ? normalized.slice(1, -1) : normalized;
    }

    private normalizeTrustedOrigin(origin: string): string {
        let parsed: URL;
        try {
            parsed = new URL(origin);
        } catch {
            throw new Error(`Studio trusted origin "${origin}" must be an absolute http:// origin.`);
        }
        if (parsed.protocol !== "http:" || parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "" || parsed.username !== "" || parsed.password !== "") {
            throw new Error(`Studio trusted origin "${origin}" must be an absolute http:// origin with no path, credentials, query, or fragment.`);
        }
        return parsed.origin.toLowerCase();
    }

    private readBody(req: IncomingMessage): Promise<string> {
        return new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            let settled = false;
            const finish = (callback: () => void): void => {
                if (settled) return;
                settled = true;
                req.off("data", onData);
                req.off("end", onEnd);
                req.off("aborted", onAborted);
                req.off("error", onError);
                callback();
            };
            const onData = (chunk: Buffer): void => {
                totalBytes += chunk.length;
                if (totalBytes > MAX_JSON_BODY_BYTES) {
                    finish(() => reject(new StudioHttpRequestError(413, `Request body exceeds the ${MAX_JSON_BODY_BYTES}-byte limit.`)));
                    req.resume();
                    return;
                }
                chunks.push(chunk);
            };
            const onEnd = (): void => finish(() => resolve(Buffer.concat(chunks).toString("utf-8")));
            const onAborted = (): void => finish(() => reject(new StudioHttpRequestError(400, "Request was aborted before its body completed.")));
            const onError = (error: Error): void => finish(() => reject(error));
            req.on("data", onData);
            req.once("end", onEnd);
            req.once("aborted", onAborted);
            req.once("error", onError);
        });
    }

    // Safe-by-construction, same containment approach as PokieClientServer.resolveStaticFilePath
    // (kept as its own copy here rather than a shared import — studioRoot and clientRoot are
    // different, independently-configured static asset roots with no other coupling).
    private resolveStaticFilePath(pathname: string): string | undefined {
        const decodedPath = decodeURIComponent(pathname === "/" ? "/index.html" : pathname);
        const resolved = path.resolve(this.studioRoot, `.${decodedPath}`);
        if (!isPathWithin(this.studioRoot, resolved)) {
            return undefined;
        }
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
            return undefined;
        }
        return resolved;
    }

    // Keeps a missing JavaScript/CSS/image request observable as a 404 while allowing the
    // extensionless paths owned by Studio's client router to load the same app shell as GET /.
    // API paths are deliberately excluded: unknown API endpoints must retain their JSON 404.
    private resolveAppShellFilePath(pathname: string): string | undefined {
        if (pathname === "/api" || pathname.startsWith("/api/") || path.extname(pathname) !== "") {
            return undefined;
        }
        return this.resolveStaticFilePath("/");
    }

    private sendFile(res: ServerResponse, filePath: string): void {
        const contentType = CONTENT_TYPES[path.extname(filePath)] ?? "application/octet-stream";
        res.writeHead(200, {"Content-Type": contentType});
        res.end(fs.readFileSync(filePath));
    }

    private sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
        res.writeHead(statusCode, {"Content-Type": "application/json"});
        // A Studio DTO is a transport contract, not an in-process object graph. Generation diagnostics
        // and cancellation checkpoints contain bigint counters (and maps in legacy direct responses), so
        // normalize them rather than letting JSON.stringify turn a normal cancellation into a 500.
        res.end(JSON.stringify(body, (_key, value: unknown) => {
            if (typeof value === "bigint") return value.toString();
            if (value instanceof Map) return Array.from(value.entries());
            return value;
        }));
    }
}

// A parsed blueprint's own "info" object, or undefined when the blueprint isn't at least shaped
// enough to have one -- shared by inspectBlueprintProject/validateBlueprintProject above so neither
// re-derives the same "is this a plain object with a plain-object info" check for itself.
function readBlueprintInfoFields(blueprint: unknown): Record<string, unknown> | undefined {
    if (typeof blueprint !== "object" || blueprint === null) {
        return undefined;
    }
    const info = (blueprint as Record<string, unknown>).info;
    return typeof info === "object" && info !== null ? (info as Record<string, unknown>) : undefined;
}

function readBlueprintInfo(blueprint: unknown): {name?: string; version?: string; description?: string} {
    const info = readBlueprintInfoFields(blueprint);
    return {
        name: typeof info?.name === "string" ? info.name : undefined,
        version: typeof info?.version === "string" ? info.version : undefined,
        description: typeof info?.description === "string" ? info.description : undefined,
    };
}

// null (rather than a partially-filled object) unless every one of id/name/version is a real string --
// mirrors PokieGamePackageValidator's own extractGame(), whose "game" field is likewise all-or-nothing.
function readBlueprintGameIdentity(blueprint: unknown): {id: string; name: string; version: string} | null {
    const info = readBlueprintInfoFields(blueprint);
    if (typeof info?.id !== "string" || typeof info?.name !== "string" || typeof info?.version !== "string") {
        return null;
    }
    return {id: info.id, name: info.name, version: info.version};
}
