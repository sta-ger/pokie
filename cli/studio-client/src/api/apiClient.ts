import type {CertificationPackInputs, CertificationPackOutput} from "../../../../src/certification/CertificationPack.js";
import type {SessionCommand} from "../../../../src/runtime/SessionCommand.js";
import type {
    FairnessCommitment,
    GameModelProjection,
    GamePackageInspectionReport,
    OutcomeSourceReplayDescriptorView,
    OutcomeSourceSampleView,
    PokieGameInfo,
    PokieGamePackageValidationReport,
    ProjectDashboardContext,
    StudioBuildJobView,
    StudioBuildPreviewView,
    StudioOutputPreviewView,
    StudioOutputFormat,
    StudioOutputFormatView,
    StudioBlueprintCheckView,
    StudioBlueprintLoadView,
    StudioBlueprintMathPreviewView,
    StudioBlueprintRandomView,
    StudioBlueprintSaveManagedView,
    StudioBlueprintSaveView,
    StudioSymbolArtworkImportView,
    StudioBlueprintValidationView,
    StudioBuildResult,
    StudioCertificationBuildView,
    StudioCertificationSourceValidateView,
    StudioContext,
    StudioDeploymentBuildModesView,
    StudioDeploymentModeInput,
    StudioDeploymentRunView,
    StudioDeploymentTargetSummary,
    StudioExactMathView,
    StudioFairnessConfigureView,
    StudioFairnessGenerateView,
    StudioFairnessVerifyView,
    StudioDefaultLocationView,
    StudioFsBrowseView,
    StudioHomeRecentProjectView,
    StudioNativePickerAvailabilityView,
    StudioNativePickerFileFilter,
    StudioNativePickerResultView,
    StudioOpenFolderView,
    StudioRevealPathView,
    StudioOutcomeLibraryGenerateEstimateView,
    StudioOutcomeLibraryGenerateJobView,
    StudioOutcomeLibraryRegistryView,
    StudioParSheetExportView,
    StudioParSheetImportView,
    StudioProjectDuplicateResult,
    StudioProjectImportPreviewResult,
    StudioProjectRegistrationResult,
    StudioProjectRegistryView,
    StudioReelStripGenerationView,
    StudioReplayJobView,
    StudioReplayListEntry,
    StudioRuntimeSessionView,
    StudioSimulationJobView,
    StudioSimulationReportDetail,
    StudioSimulationReportListEntry,
    StudioJobView,
    StudioStakeEngineExportModeInput,
    StudioStakeEngineExportValidateView,
    StudioStakeEngineExportView,
} from "./types.js";
import {toSimulationConvergenceRequest} from "../domain/simulationConvergence.js";

export async function listProjectJobs(fetchImpl: FetchLike, signal?: AbortSignal, expectedProjectRoot?: string): Promise<StudioJobView[]> {
    const response = await fetchImpl("/api/project/jobs", {cache: "no-store", ...(signal === undefined ? {} : {signal})});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to list Studio jobs"));
    const body = await response.json() as {jobs?: unknown; projectRoot?: string};
    if (expectedProjectRoot && body.projectRoot && body.projectRoot !== expectedProjectRoot) return [];
    const jobs = Array.isArray(body.jobs) ? body.jobs as StudioJobView[] : [];
    return jobs;
}

/** Discovers retained Design/project-opening jobs before a project context exists. */
export async function listHomeSourceJobs(fetchImpl: FetchLike, sourcePath?: string, signal?: AbortSignal): Promise<StudioJobView[]> {
    const query = sourcePath === undefined ? "" : `?sourcePath=${encodeURIComponent(sourcePath)}`;
    const response = await fetchImpl(`/api/home/jobs${query}`, {cache: "no-store", ...(signal === undefined ? {} : {signal})});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to list Home Studio jobs"));
    const body = await response.json() as {jobs?: unknown};
    return Array.isArray(body.jobs) ? body.jobs as StudioJobView[] : [];
}

/** Home has no current project context, so these routes retain the source scope in the URL. */
export async function getHomeSourceJob(fetchImpl: FetchLike, id: string, sourcePath?: string, signal?: AbortSignal): Promise<StudioJobView> {
    const query = sourcePath === undefined ? "" : `?sourcePath=${encodeURIComponent(sourcePath)}`;
    const response = await fetchImpl(`/api/home/jobs/${encodeURIComponent(id)}${query}`, {cache: "no-store", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to load Home Studio job"));
    return await response.json() as StudioJobView;
}

export async function cancelHomeSourceJob(fetchImpl: FetchLike, id: string, sourcePath?: string, signal?: AbortSignal): Promise<StudioJobView> {
    const query = sourcePath === undefined ? "" : `?sourcePath=${encodeURIComponent(sourcePath)}`;
    const response = await fetchImpl(`/api/home/jobs/${encodeURIComponent(id)}/cancel${query}`, {method: "POST", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to cancel Home Studio job"));
    return await response.json() as StudioJobView;
}

export async function recoverHomeSourceJob(fetchImpl: FetchLike, id: string, sourcePath?: string, signal?: AbortSignal): Promise<StudioJobView> {
    const query = sourcePath === undefined ? "" : `?sourcePath=${encodeURIComponent(sourcePath)}`;
    const response = await fetchImpl(`/api/home/jobs/${encodeURIComponent(id)}/recover${query}`, {method: "POST", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to recover Home Studio job"));
    return await response.json() as StudioJobView;
}

/** Forget a finished Home job. The server refuses active work; files and outputs are not deleted. */
export async function dismissHomeSourceJob(fetchImpl: FetchLike, id: string, sourcePath?: string, signal?: AbortSignal): Promise<void> {
    const query = sourcePath === undefined ? "" : `?sourcePath=${encodeURIComponent(sourcePath)}`;
    const response = await fetchImpl(`/api/home/jobs/${encodeURIComponent(id)}/dismiss${query}`, {method: "POST", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to dismiss Home Studio job"));
}

export type StudioPreferencesView = {
    volatilityBands?: {lowMax: number; mediumMax: number};
};

export async function getStudioPreferences(fetchImpl: FetchLike, signal?: AbortSignal): Promise<StudioPreferencesView> {
    const response = await fetchImpl("/api/studio/preferences", {cache: "no-store", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to load Studio preferences"));
    return await response.json() as StudioPreferencesView;
}

export async function saveStudioVolatilityBands(fetchImpl: FetchLike, bands: {lowMax: number; mediumMax: number}, signal?: AbortSignal): Promise<void> {
    const response = await fetchImpl("/api/studio/preferences/volatility-bands", {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify(bands),
        signal,
    });
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to save portfolio volatility bands"));
}

export async function clearStudioVolatilityBands(fetchImpl: FetchLike, signal?: AbortSignal): Promise<void> {
    const response = await fetchImpl("/api/studio/preferences/volatility-bands", {method: "DELETE", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to clear portfolio volatility bands"));
}

export async function getProjectJob(fetchImpl: FetchLike, id: string, signal?: AbortSignal): Promise<StudioJobView> {
    const response = await fetchImpl(`/api/project/jobs/${encodeURIComponent(id)}`, {cache: "no-store", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to load Studio job"));
    return await response.json() as StudioJobView;
}

export async function cancelProjectJob(fetchImpl: FetchLike, id: string, signal?: AbortSignal): Promise<StudioJobView> {
    const response = await fetchImpl(`/api/project/jobs/${encodeURIComponent(id)}/cancel`, {method: "POST", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to cancel Studio job"));
    return await response.json() as StudioJobView;
}

/** Requests the one server-supported durable recovery path for a retained job. */
export async function recoverProjectJob(fetchImpl: FetchLike, id: string, signal?: AbortSignal): Promise<StudioJobView> {
    const response = await fetchImpl(`/api/project/jobs/${encodeURIComponent(id)}/recover`, {method: "POST", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to recover Studio job"));
    return await response.json() as StudioJobView;
}

/** Forget a finished project job. Active work must be cancelled first; files are untouched. */
export async function dismissProjectJob(fetchImpl: FetchLike, id: string, signal?: AbortSignal): Promise<void> {
    const response = await fetchImpl(`/api/project/jobs/${encodeURIComponent(id)}/dismiss`, {method: "POST", signal});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to dismiss Studio job"));
}

// Same minimal Fetch subset as cli/client/apiClient.ts's FetchLike — kept structurally compatible
// with the real global `fetch` so tests can inject a trivial fake instead of needing jsdom/network.
export type FetchLike = (
    url: string,
    init?: {method?: string; headers?: Record<string, string>; body?: string; cache?: "no-store"; signal?: AbortSignal},
) => Promise<{ok: boolean; status: number; json(): Promise<unknown>; blob?(): Promise<Blob>}>;

// `/api/home/projects/open` only succeeds after Studio has selected a project context. Keep that
// contract precise so every caller routes from the server-resolved project identity rather than the
// potentially non-canonical registry location it submitted.
type ProjectActionResult = {context: Extract<StudioContext, {mode: "project"}>; info: PokieGameInfo};

/** A server-enforced transition guard, with the exact affected operation names. */
export class ProjectTransitionConflict extends Error {
    public readonly operations: readonly string[];

    public constructor(message: string, operations: readonly string[]) {
        super(message);
        this.name = "ProjectTransitionConflict";
        this.operations = operations;
    }
}

/**
 * The same source is already being opened. This is an ordinary, recoverable state after a restart
 * (the prior opening may still be finishing) -- not a generic open failure. Callers can point the
 * author at the existing active job instead of implying that Open is broken.
 */
export class ProjectOpenInProgressError extends Error {
    public readonly jobId: string;

    public constructor(jobId: string, message: string) {
        super(message);
        this.name = "ProjectOpenInProgressError";
        this.jobId = jobId;
    }
}

export async function getContext(fetchImpl: FetchLike, signal?: AbortSignal): Promise<StudioContext> {
    const response = await fetchImpl("/api/context", signal === undefined ? undefined : {signal, cache: "no-store"});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to determine the Studio launch context"));
    }
    return (await response.json()) as StudioContext;
}

export async function listRecentProjects(fetchImpl: FetchLike): Promise<StudioHomeRecentProjectView[]> {
    const response = await fetchImpl("/api/home/recent-projects");
    return (await response.json()) as StudioHomeRecentProjectView[];
}

// Backs the "Browse" action and PathInput's own live resolved-path hint on every filesystem-path input
// across Home *and* Project surfaces -- never throws for a domain-level failure (a nonexistent/
// unreadable/wrong-type path); the DTO's own `status` field carries that. `base`, when given (e.g. the
// currently open project's root), resolves
// `path` relative to it instead of Studio's own server root -- see StudioFsBrowseService.browse's own
// doc comment for why a project-scoped field (Certification's bundle directory, an Outcome Libraries
// selector, ...) needs this to show a truthful hint at all. `kind`, when "file", validates/resolves
// `path` as a file instead of a directory; "any" accepts either -- omitted (every navigation call, e.g.
// PathBrowseModal's own directory listing), it stays "directory", the same contract this always had.
export async function browseFilesystem(fetchImpl: FetchLike, path?: string, base?: string, kind?: "directory" | "file" | "any"): Promise<StudioFsBrowseView> {
    const params = new URLSearchParams();
    if (path && path.trim().length > 0) {
        params.set("path", path);
    }
    if (base && base.trim().length > 0) {
        params.set("base", base);
    }
    if (kind === "file" || kind === "any") {
        params.set("kind", kind);
    }
    // Checked via the serialized string, not `params.size` -- jsdom's URLSearchParams polyfill (used by
    // every studio-client test) doesn't implement `.size` at all.
    const serialized = params.toString();
    const query = serialized.length > 0 ? `?${serialized}` : "";
    const response = await fetchImpl(`/api/home/fs/browse${query}`);
    return (await response.json()) as StudioFsBrowseView;
}

// Backs PathInput's start-location precedence -- the "platform Documents, then Home" rung, after the
// field's own current value/relevant directory/remembered location have all come up empty. `name`
// opts into a Documents/POKIE/<name> suggestion for a brand-new managed project's own destination;
// every other caller omits it. Never throws for a domain-level failure, same convention as
// browseFilesystem.
export async function resolveDefaultBrowseLocation(fetchImpl: FetchLike, name?: string): Promise<StudioDefaultLocationView> {
    const query = name && name.trim().length > 0 ? `?name=${encodeURIComponent(name)}` : "";
    const response = await fetchImpl(`/api/home/fs/default-location${query}`);
    return (await response.json()) as StudioDefaultLocationView;
}

// Whether this same machine (the one running Studio's server) can show a real native OS folder/file
// dialog at all -- PathInput checks this once before every Browse click to decide whether to try the
// native picker first or go straight to the honestly-labelled PathBrowseModal fallback.
export async function checkNativePickerAvailability(fetchImpl: FetchLike): Promise<StudioNativePickerAvailabilityView> {
    const response = await fetchImpl("/api/home/fs/native-browse/availability");
    return (await response.json()) as StudioNativePickerAvailabilityView;
}

// Opens a build's own output directory in the OS file manager, on the machine running Studio's server —
// "Open output folder" on a successful Build/Rebuild. Never throws for a domain-level outcome
// (unavailable/error) — same convention as browseFilesystem/pickNativePath.
export async function openOutputFolder(fetchImpl: FetchLike, path: string): Promise<StudioOpenFolderView> {
    const response = await fetchImpl("/api/home/fs/open-folder", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path}),
    });
    return (await response.json()) as StudioOpenFolderView;
}

export async function revealOutputPath(fetchImpl: FetchLike, path: string): Promise<StudioRevealPathView> {
    const response = await fetchImpl("/api/home/fs/reveal-path", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path}),
    });
    return (await response.json()) as StudioRevealPathView;
}

export type NativeBrowseRequest = {kind: "directory" | "file"; mode?: "open" | "save"; startPath?: string; fileFilters?: StudioNativePickerFileFilter[]};

// Opens the system-native folder/file dialog on the machine running Studio's server. Never throws for a
// domain-level outcome (cancelled/unavailable/error) — StudioNativePickerResultView's own `status` field
// carries that, same convention as browseFilesystem.
export async function pickNativePath(fetchImpl: FetchLike, request: NativeBrowseRequest): Promise<StudioNativePickerResultView> {
    const response = await fetchImpl("/api/home/fs/native-browse", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(request),
    });
    return (await response.json()) as StudioNativePickerResultView;
}

export async function importSymbolArtwork(fetchImpl: FetchLike, sourcePath: string): Promise<StudioSymbolArtworkImportView> {
    const response = await fetchImpl("/api/home/blueprints/symbol-artwork/import", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({sourcePath}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to import symbol artwork"));
    }
    return (await response.json()) as StudioSymbolArtworkImportView;
}

// The Projects area's own managed/registered list -- every project Studio knows about, most-recently-
// registered/opened first (see StudioProjectRegistrationService.list()'s own doc comment).
export async function listProjectRegistry(fetchImpl: FetchLike): Promise<StudioProjectRegistryView[]> {
    // This is a live registry read: after Managed Save, Import, Remove, or Relocate, its caller
    // expects the next request to observe the just-completed mutation rather than an HTTP-cached
    // earlier list. `cache: "no-store"` covers normal Fetch caches; the unique query also prevents
    // an intermediary that ignores that directive from reusing an earlier registry snapshot.
    const response = await fetchImpl(`/api/home/projects/registry?refresh=${Date.now()}`, {cache: "no-store"});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to load the projects list"));
    }
    return (await response.json()) as StudioProjectRegistryView[];
}

// Import Project's own "detect" step -- read-only, never registers anything (see
// StudioProjectRegistrationService.previewImport()'s own doc comment). Never throws for a domain-level
// outcome ("unrecognized" is an ordinary result of pointing detection at an arbitrary path) -- only a
// genuinely malformed request throws.
export async function previewProjectImport(fetchImpl: FetchLike, location: string): Promise<StudioProjectImportPreviewResult> {
    const response = await fetchImpl("/api/home/projects/registry/preview", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({location}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to detect the project at this location"));
    }
    return (await response.json()) as StudioProjectImportPreviewResult;
}

// Import Project's own "register" step -- always origin "external" (see
// StudioProjectRegistrationService.registerExternal()'s own doc comment). `name` defaults to the
// resolved path's own basename server-side when omitted.
export async function registerProjectImport(fetchImpl: FetchLike, location: string, name?: string): Promise<StudioProjectRegistrationResult> {
    const response = await fetchImpl("/api/home/projects/registry/register", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({location, name}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to register the project"));
    }
    return (await response.json()) as StudioProjectRegistrationResult;
}

// Duplicates a managed Blueprint Project under a new Game id and display name. This copies the design
// (and the artwork it references) into a fresh POKIE Projects directory; the source is untouched. A
// game-design project is the producer's unit of iteration, so duplicating one must not require rebuilding
// it by hand from the starter.
export async function duplicateProjectRegistryEntry(fetchImpl: FetchLike, location: string): Promise<StudioProjectDuplicateResult> {
    const response = await fetchImpl("/api/home/projects/registry/duplicate", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({location}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to duplicate the project"));
    }
    return (await response.json()) as StudioProjectDuplicateResult;
}

export async function removeProjectRegistryEntry(fetchImpl: FetchLike, location: string): Promise<void> {
    const response = await fetchImpl("/api/home/projects/registry/remove", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({location}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to remove the project from the registry"));
    }
}

// Removes every registry entry whose own path is missing. Registry-only: project files stay on disk.
// The server performs one bulk registry write, so this is safe even when a machine accumulated
// thousands of stale test paths over time.
export async function removeMissingProjectRegistryEntries(fetchImpl: FetchLike): Promise<number> {
    const response = await fetchImpl("/api/home/projects/registry/remove-missing", {method: "POST"});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to remove missing projects"));
    }
    const body = await response.json() as {removed?: unknown};
    return typeof body.removed === "number" && Number.isSafeInteger(body.removed) ? body.removed : 0;
}

// Repairs a missing entry after a project was moved outside Studio.  This is registry-only: the server
// verifies the new location, then replaces the old record without copying or deleting either path.
export async function relocateProjectRegistryEntry(
    fetchImpl: FetchLike,
    location: string,
    newLocation: string,
): Promise<StudioProjectRegistrationResult> {
    const response = await fetchImpl("/api/home/projects/registry/relocate", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({location, newLocation}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to relocate the project"));
    }
    return (await response.json()) as StudioProjectRegistrationResult;
}

// Never writes/reads anything on disk — see StudioBlueprintService.validate()'s own doc comment.
export async function validateBlueprint(fetchImpl: FetchLike, blueprint: unknown, signal?: AbortSignal): Promise<StudioBlueprintValidationView> {
    const response = await fetchImpl("/api/home/blueprints/validate", {
        signal,
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({blueprint}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to validate blueprint"));
    }
    return (await response.json()) as StudioBlueprintValidationView;
}

export async function previewReelStripGeneration(fetchImpl: FetchLike, blueprint: unknown): Promise<StudioReelStripGenerationView> {
    const response = await fetchImpl("/api/home/blueprints/reel-strip-generation-preview", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({blueprint}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to resolve reel strip generation"));
    }
    return (await response.json()) as StudioReelStripGenerationView;
}

export async function loadBlueprint(fetchImpl: FetchLike, path: string): Promise<StudioBlueprintLoadView> {
    const response = await fetchImpl("/api/home/blueprints/load", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to load blueprint"));
    }
    return (await response.json()) as StudioBlueprintLoadView;
}

// Backs BlueprintEditorPage's own background source-check -- see
// StudioBlueprintService.checkSource()'s own doc comment. Never throws for "load-error" (an expected,
// safe-to-show domain outcome, e.g. the file having since been deleted) -- only a malformed request
// itself throws, same convention as every other apiClient function here.
export async function checkBlueprintSource(fetchImpl: FetchLike, path: string, blueprintHash: string): Promise<StudioBlueprintCheckView> {
    const response = await fetchImpl("/api/home/blueprints/check-source", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path, blueprintHash}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to check the blueprint source"));
    }
    return (await response.json()) as StudioBlueprintCheckView;
}

export type GenerateRandomBlueprintRequest = {seed?: number; preset?: "default" | "variant"; name?: string};

// Backs the New flow's "Generate random" option — the same RandomGameBlueprintGenerator "pokie build
// random"/"pokie create --random" use, run server-side (see StudioBlueprintService.random()'s own doc
// comment). Omitting `seed` mints a fresh one each call (what "Randomize again" does); passing back a
// previously returned `seed`/`preset` reproduces that exact blueprint.
export async function generateRandomBlueprint(fetchImpl: FetchLike, request: GenerateRandomBlueprintRequest = {}): Promise<StudioBlueprintRandomView> {
    const response = await fetchImpl("/api/home/blueprints/random", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(request),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to generate a random blueprint"));
    }
    return (await response.json()) as StudioBlueprintRandomView;
}

// A 409 ("conflict") is an expected domain outcome, not a failed request — handled the same way
// startSimulation/runReplay handle their own 409s: parsed and returned as a typed result, not thrown.
export async function saveBlueprint(
    fetchImpl: FetchLike,
    path: string,
    blueprint: unknown,
    overwrite: boolean,
    expectedHash?: string,
): Promise<StudioBlueprintSaveView> {
    const response = await fetchImpl("/api/home/blueprints/save", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path, blueprint, overwrite, expectedHash}),
    });
    if (response.status === 409) {
        return (await response.json()) as StudioBlueprintSaveView;
    }
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to save blueprint"));
    }
    return (await response.json()) as StudioBlueprintSaveView;
}

// The guided Design Game editor's own "first Save" -- the caller never picks a path (see
// StudioBlueprintService.saveManaged()'s own doc comment for the path Studio itself resolves). Never
// throws for a domain-level outcome ("invalid-name"/"unavailable" are ordinary results of a info.id
// this service can't turn into a safe directory segment, or a machine with no writable default project
// location) -- same "only a malformed request throws" convention every other apiClient function here
// follows. `sourceWorkbookPath`, when given, is the .xlsx workbook this blueprint was Applied from (see
// BlueprintEditorPage's own handleApplyImportedBlueprint) -- recorded as this freshly-created managed
// project's own provenance (see StudioProjectRegistryEntry's own doc comment), never sent for an ordinary
// "first Save" with no PAR import behind it.
export async function saveManagedBlueprint(
    fetchImpl: FetchLike,
    blueprint: unknown,
    sourceWorkbookPath?: string,
    conversionEvidence?: unknown,
): Promise<StudioBlueprintSaveManagedView> {
    // A browser can lose the first response while Studio is still warming up even though the local
    // server completed the managed save. Keep one operation identity for the retry so the server can
    // return that first result instead of creating a second starter project.
    const operationId = createManagedSaveOperationId();
    const request = () => fetchImpl("/api/home/blueprints/save-managed", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({blueprint, sourceWorkbookPath, conversionEvidence, operationId}),
    });
    let response;
    try {
        response = await request();
    } catch (error) {
        if (!isTransientStudioConnectionFailure(error)) {
            throw error;
        }
        response = await request();
    }
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to save the project"));
    }
    return (await response.json()) as StudioBlueprintSaveManagedView;
}

function createManagedSaveOperationId(): string {
    if (typeof globalThis.crypto?.randomUUID === "function") {
        return globalThis.crypto.randomUUID();
    }
    return `managed-save-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isTransientStudioConnectionFailure(error: unknown): boolean {
    return error instanceof TypeError && (/failed to fetch|networkerror/i).test(error.message);
}

// Never writes anything — see StudioBlueprintService.importParSheet()'s own doc comment. Domain-level
// import failures (missing/malformed workbook, mapping errors) are never thrown -- they come back as
// "load-error" (a bad path) or as errors/warnings inside an "ok" result (a well-formed workbook whose own
// content has problems), same convention as loadBlueprint()'s own "load-error" branch.
export async function importParSheet(fetchImpl: FetchLike, path: string): Promise<StudioParSheetImportView> {
    const response = await fetchImpl("/api/home/blueprints/par-import", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({path}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to import PAR sheet"));
    }
    return (await response.json()) as StudioParSheetImportView;
}

// A 409 ("conflict") is an expected domain outcome, not a failed request — same convention as
// saveBlueprint()'s own 409 handling.
export async function exportParSheet(
    fetchImpl: FetchLike,
    blueprint: unknown,
    path: string,
    overwrite: boolean,
    sourcePath?: string,
): Promise<StudioParSheetExportView> {
    const response = await fetchImpl("/api/home/blueprints/par-export", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({blueprint, path, overwrite, sourcePath}),
    });
    if (response.status === 409) {
        return (await response.json()) as StudioParSheetExportView;
    }
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to export PAR sheet"));
    }
    return (await response.json()) as StudioParSheetExportView;
}

// Never writes anything — see StudioBlueprintService.previewBuild()'s own doc comment.
export async function previewBlueprintBuild(
    fetchImpl: FetchLike,
    blueprint: unknown,
    outDir?: string,
    sourcePath?: string,
): Promise<StudioBuildPreviewView> {
    const response = await fetchImpl("/api/home/blueprints/build-preview", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({blueprint, outDir, sourcePath}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to preview build"));
    }
    return (await response.json()) as StudioBuildPreviewView;
}

export async function buildBlueprint(
    fetchImpl: FetchLike,
    blueprint: unknown,
    outDir?: string,
    sourcePath?: string,
): Promise<StudioBuildResult> {
    const response = await fetchImpl("/api/home/blueprints/build", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({blueprint, outDir, sourcePath}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to build project"));
    }
    return (await response.json()) as StudioBuildResult;
}

// Thrown by openProject on a failed Home Open Project (e.g. a Blueprint whose materialization "npm
// install" failed) -- `detail` carries the server's own raw npm diagnostic (StudioServer's "detail"
// field, alongside `message`), never folded into `message` itself, so a caller can offer it as an
// expandable technical disclosure instead of a bare thrown message losing it outright.
export class ProjectOpenError extends Error {
    public readonly detail?: string;

    constructor(message: string, detail?: string) {
        super(message);
        this.name = "ProjectOpenError";
        this.detail = detail;
    }
}

export async function openProject(fetchImpl: FetchLike, projectRoot: string, confirmActiveJobs = false): Promise<ProjectActionResult> {
    const response = await fetchImpl("/api/home/projects/open", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({projectRoot, ...(confirmActiveJobs ? {confirmActiveJobs: true} : {})}),
    });
    if (!response.ok) {
        let body: {error?: string; detail?: string; code?: string; operations?: unknown; activeJobId?: unknown; reattached?: unknown} = {};
        try {
            body = (await response.json()) as typeof body;
        } catch {
            // Falls through to the generic fallback message below.
        }
        if (response.status === 409 && body.code === "active-jobs-require-confirmation") {
            throw new ProjectTransitionConflict(body.error ?? "Active Studio jobs require confirmation.", Array.isArray(body.operations) ? body.operations.filter((operation): operation is string => typeof operation === "string") : []);
        }
        if (response.status === 409 && typeof body.activeJobId === "string") {
            throw new ProjectOpenInProgressError(
                body.activeJobId,
                body.error ?? "This project is already opening. Wait for the current opening to finish, then choose Open again.",
            );
        }
        throw new ProjectOpenError(body.error ?? `Failed to open project (HTTP ${response.status}).`, body.detail);
    }
    return (await response.json()) as ProjectActionResult;
}

export async function closeProject(fetchImpl: FetchLike, confirmActiveJobs = false): Promise<StudioContext> {
    const response = await fetchImpl("/api/projects/close", confirmActiveJobs ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({confirmActiveJobs: true})} : {method: "POST"});
    if (!response.ok) {
        if (response.status === 409) {
            const body = await response.json() as {error?: string; code?: string; operations?: unknown};
            if (body.code === "active-jobs-require-confirmation") {
                throw new ProjectTransitionConflict(body.error ?? "Active Studio jobs require confirmation.", Array.isArray(body.operations) ? body.operations.filter((operation): operation is string => typeof operation === "string") : []);
            }
            throw new Error(body.error ?? "Failed to close project");
        }
        throw new Error(await extractErrorMessage(response, "Failed to close project"));
    }
    const body = (await response.json()) as {context: StudioContext};
    return body.context;
}

// Bound the entire read, including body consumption. Some injected transports
// ignore AbortSignal, so abort alone cannot guarantee a terminal client result.
export async function getProjectContext(fetchImpl: FetchLike): Promise<ProjectDashboardContext> {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const request = async (): Promise<ProjectDashboardContext> => {
        const response = await fetchImpl("/api/project/context", {cache: "no-store", signal: controller.signal});
        if (!response.ok) {
            throw new Error(await extractErrorMessage(response, "Failed to load the project context"));
        }
        return (await response.json()) as ProjectDashboardContext;
    };
    try {
        return await Promise.race([
            request(),
            new Promise<never>((_resolve, reject) => {
                timeout = setTimeout(() => {
                    reject(new Error("Project context request timed out. Retry the section after Studio finishes preparing the saved design."));
                    controller.abort();
                }, 10_000);
            }),
        ]);
    } finally {
        clearTimeout(timeout);
    }
}

// Draws exactly one outcome from the currently open "outcomeLibrary" project's own `modeName` through
// the server's sampleOutcomeSourceProject() -- the same selector/session/server-backed path
// PreGeneratedSpinCommandHandler already uses in production for a native library, never loadPokieGame
// (see StudioServer.handleOutcomeSourceSample's own doc comment). Always resolves to the response body's
// own `{supported, ...}` result rather than throwing on `supported: false` -- a currently open
// "stakeAdapter" project's structured "outcomeSource.sample" capability diagnostic is an expected, honest
// outcome here, not a failed HTTP request (the route itself always answers 200 -- see that handler).
export async function sampleOutcomeSource(fetchImpl: FetchLike, modeName: string, seed?: string): Promise<OutcomeSourceSampleView> {
    const response = await fetchImpl("/api/project/outcome-source/sample", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(seed === undefined ? {modeName} : {modeName, seed}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to draw an outcome"));
    }
    return (await response.json()) as OutcomeSourceSampleView;
}

export async function inspectProject(fetchImpl: FetchLike): Promise<GamePackageInspectionReport> {
    const response = await fetchImpl("/api/project/inspect");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to inspect the project"));
    }
    return (await response.json()) as GamePackageInspectionReport;
}

export async function validateProject(fetchImpl: FetchLike, signal?: AbortSignal): Promise<PokieGamePackageValidationReport> {
    const response = signal ? await fetchImpl("/api/project/validate", {signal}) : await fetchImpl("/api/project/validate");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to validate the project"));
    }
    return (await response.json()) as PokieGamePackageValidationReport;
}

// Backs the Project Workspace's own Game Model tab -- see buildProjectGameModel's own doc comment for
// the resolved-project-type dispatch this reads (blueprint / outcomeLibrary+stakeAdapter / wasm /
// tsPackage-default). Always resolves to a full GameModelProjection, never throws for a domain-level
// "unavailable" section -- only a genuinely failed request throws. `sharedWeightsSampleSeed` backs the
// Game Model Reels view's own "New sample" action for a "symbolWeights"/"default" blueprint (see
// GameModelSharedWeightsSample's own doc comment) -- omitted for the default, reproducible sample.
export async function getGameModel(fetchImpl: FetchLike, sharedWeightsSampleSeed?: number, signal?: AbortSignal): Promise<GameModelProjection> {
    const query = sharedWeightsSampleSeed !== undefined ? `?sharedWeightsSampleSeed=${sharedWeightsSampleSeed}` : "";
    const response = await fetchImpl(`/api/project/gameModel${query}`, {signal});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to load the game model"));
    }
    return (await response.json()) as GameModelProjection;
}

// Overview's exact-math card. Reads only an already-computed compatible Outcome Library; never starts
// generation. "missing"/"stale" are ordinary domain states the card turns into a Compute action, not
// transport failures.
export async function getExactMath(fetchImpl: FetchLike, signal?: AbortSignal): Promise<StudioExactMathView> {
    const response = await fetchImpl("/api/project/exact-math", {cache: "no-store", signal});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to read exact math"));
    }
    return (await response.json()) as StudioExactMathView;
}

// The guided Design Game editor's own live Game Model preview -- see StudioBlueprintService.
// previewGameModel()'s own doc comment. Never writes/reads anything on disk, and never throws for a
// structurally incomplete draft -- that comes back as an ordinary "unavailable" projection instead.
// `sharedWeightsSampleSeed` -- see getGameModel's own doc comment above.
export async function previewGameModel(fetchImpl: FetchLike, blueprint: unknown, sharedWeightsSampleSeed?: number, signal?: AbortSignal): Promise<GameModelProjection> {
    const response = await fetchImpl("/api/home/blueprints/game-model-preview", {
        signal,
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({blueprint, sharedWeightsSampleSeed}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to preview the game model"));
    }
    return (await response.json()) as GameModelProjection;
}

// Design Game's on-demand exact math preview -- one complete in-memory enumeration of the draft, never
// an Outcome Library write and never a sampled estimate. "unavailable" is an ordinary domain state.
// While the POST is running, a request-scoped progress side channel reports real raw-combination
// progress so a long feature preview is not an opaque spinner.
export async function previewBlueprintMath(
    fetchImpl: FetchLike,
    blueprint: unknown,
    signal?: AbortSignal,
    onProgress?: (processedRawIndex: bigint, progressTotal: bigint) => void,
): Promise<StudioBlueprintMathPreviewView> {
    const requestId = globalThis.crypto?.randomUUID?.() ?? `math-preview-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let stopped = false;
    let progressTimer: ReturnType<typeof setInterval> | undefined;
    const pollProgress = async (): Promise<void> => {
        if (stopped || onProgress === undefined) return;
        try {
            const response = await fetchImpl(
                `/api/home/blueprints/math-preview/progress?id=${encodeURIComponent(requestId)}`,
                {cache: "no-store", signal},
            );
            if (!response.ok) return;
            const body = await response.json() as {status?: unknown; processed?: unknown; total?: unknown};
            if (stopped || onProgress === undefined || typeof body.processed !== "string" || typeof body.total !== "string") return;
            onProgress(BigInt(body.processed), BigInt(body.total));
        } catch {
            // A progress poll is advisory. The actual preview request owns the error/abort outcome.
        }
    };
    if (onProgress !== undefined) {
        pollProgress().catch(() => undefined);
        progressTimer = setInterval(() => {
            pollProgress().catch(() => undefined);
        }, 500);
    }
    try {
        const response = await fetchImpl("/api/home/blueprints/math-preview", {
            signal,
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({blueprint, requestId}),
        });
        if (!response.ok) {
            throw new Error(await extractErrorMessage(response, "Failed to preview exact math for this game design"));
        }
        return (await response.json()) as StudioBlueprintMathPreviewView;
    } finally {
        stopped = true;
        if (progressTimer !== undefined) clearInterval(progressTimer);
    }
}

export type StartSimulationResult =
    | {status: "created" | "reattached"; job: StudioSimulationJobView}
    | {status: "conflict"; activeJobId: string};

// Distinguishes the two different 409 cases the endpoint can return: "another simulation is already
// running for this project" (has an activeJobId — returned here as a typed result, not thrown, so a
// caller can jump straight to polling that job) vs. "no active project" or any other failure (thrown
// as a plain Error, same as every other apiClient function).
export async function startSimulation(
    fetchImpl: FetchLike,
    rounds: number,
    seed?: string,
    workers?: number,
    modeName?: string,
    convergence?: StudioSimulationJobView["convergence"],
): Promise<StartSimulationResult> {
    // A report's saved convergence also carries result-only fields. The server accepts only the
    // policy fields, so narrow here as the single outbound boundary rather than every caller.
    const convergenceRequest = toSimulationConvergenceRequest(convergence);
    const response = await fetchImpl("/api/project/simulations", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
            rounds,
            ...(seed === undefined ? {} : {seed}),
            ...(workers === undefined ? {} : {workers}),
            ...(modeName === undefined ? {} : {modeName}),
            ...(convergenceRequest === undefined ? {} : {convergence: convergenceRequest}),
        }),
    });

    if (response.status === 409) {
        const body = (await response.json()) as {activeJobId?: string; error?: string};
        if (body.activeJobId !== undefined) {
            return {status: "conflict", activeJobId: body.activeJobId};
        }
        throw new Error(body.error ?? "Failed to start simulation (HTTP 409).");
    }

    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to start simulation"));
    }
    // The server preserves the job body on attachment (200). Only explicit
    // execution acceptance (202, or 201 creation) can grant new-run authority.
    return {status: response.status === 202 || response.status === 201 ? "created" : "reattached", job: (await response.json()) as StudioSimulationJobView};
}

export async function getSimulation(fetchImpl: FetchLike, id: string, signal?: AbortSignal): Promise<StudioSimulationJobView> {
    const response = await fetchImpl(`/api/project/simulations/${encodeURIComponent(id)}`, signal === undefined ? undefined : {cache: "no-store", signal});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to fetch simulation status"));
    }
    return (await response.json()) as StudioSimulationJobView;
}

export async function cancelSimulation(fetchImpl: FetchLike, id: string, signal?: AbortSignal): Promise<StudioSimulationJobView> {
    const response = await fetchImpl(`/api/project/simulations/${encodeURIComponent(id)}`, {method: "DELETE", ...(signal === undefined ? {} : {signal})});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to cancel simulation"));
    }
    return (await response.json()) as StudioSimulationJobView;
}

export async function listReports(fetchImpl: FetchLike): Promise<StudioSimulationReportListEntry[]> {
    const response = await fetchImpl("/api/project/reports");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to list reports"));
    }
    return (await response.json()) as StudioSimulationReportListEntry[];
}

export async function getReport(fetchImpl: FetchLike, id: string): Promise<StudioSimulationReportDetail> {
    const response = await fetchImpl(`/api/project/reports/${encodeURIComponent(id)}`);
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to load report"));
    }
    return (await response.json()) as StudioSimulationReportDetail;
}

export type ReportDownloadFormat = "json" | "markdown" | "html";

// Downloads themselves are plain browser-native navigations (an <a href download> — the server sets
// Content-Disposition: attachment, so no fetch/blob dance is needed); this only builds the URL those
// links point at, consistently, in one place.
export function buildReportDownloadUrl(id: string, format: ReportDownloadFormat): string {
    return `/api/project/reports/${encodeURIComponent(id)}/download?format=${format}`;
}

export type StartReplayResult =
    | {status: "created"; job: StudioReplayJobView}
    | {status: "conflict"; activeJobId: string};

// Distinguishes the two different 409 cases the endpoint can return — same reasoning as
// startSimulation: "another replay is already running for this project" (has an activeJobId,
// returned here as a typed result) vs. "no active project" or any other failure (thrown as a plain
// Error). The replay itself runs in the background (see StudioReplayExecutionService) — this call
// always returns immediately with a "queued" job, never the finished result.
export async function runReplay(
    fetchImpl: FetchLike,
    round: number,
    seed?: string,
    simulationId?: string,
    modeName?: string,
    outcomeSource?: OutcomeSourceReplayDescriptorView,
    recording?: import("./types.js").ReplayDescriptor,
): Promise<StartReplayResult> {
    const response = await fetchImpl("/api/project/replays", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
            round,
            ...(seed !== undefined ? {seed} : {}),
            ...(simulationId !== undefined ? {simulationId} : {}),
            ...(modeName !== undefined ? {modeName} : {}),
            ...(outcomeSource !== undefined ? {outcomeSource} : {}),
            ...(recording !== undefined ? {recording} : {}),
        }),
    });

    if (response.status === 409) {
        const body = (await response.json()) as {activeJobId?: string; error?: string};
        if (body.activeJobId !== undefined) {
            return {status: "conflict", activeJobId: body.activeJobId};
        }
        throw new Error(body.error ?? "Failed to start replay (HTTP 409).");
    }

    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to start replay"));
    }
    return {status: "created", job: (await response.json()) as StudioReplayJobView};
}

export async function getReplay(fetchImpl: FetchLike, id: string): Promise<StudioReplayJobView> {
    const response = await fetchImpl(`/api/project/replays/${encodeURIComponent(id)}`);
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to load replay"));
    }
    return (await response.json()) as StudioReplayJobView;
}

export async function cancelReplay(fetchImpl: FetchLike, id: string): Promise<StudioReplayJobView> {
    const response = await fetchImpl(`/api/project/replays/${encodeURIComponent(id)}`, {method: "DELETE"});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to cancel replay"));
    }
    return (await response.json()) as StudioReplayJobView;
}

export async function listReplays(fetchImpl: FetchLike): Promise<StudioReplayListEntry[]> {
    const response = await fetchImpl("/api/project/replays");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to list replays"));
    }
    return (await response.json()) as StudioReplayListEntry[];
}

// Same "plain browser-native navigation" reasoning as buildReportDownloadUrl — no fetch/blob dance,
// the server's Content-Disposition header does the rest.
export function buildReplayDownloadUrl(id: string): string {
    return `/api/project/replays/${encodeURIComponent(id)}/download`;
}

// A completed single-file build (PAR workbook, game design JSON, WASM module) is downloadable directly
// from its own durable job id; the server resolves the job's published output and never accepts a
// caller-supplied filesystem path.
export function buildArtifactBuildDownloadUrl(id: string): string {
    return `/api/project/build/build/${encodeURIComponent(id)}/download`;
}

export type InspectReplayArtifactResult = {
    recording?: import("./types.js").ReplayDescriptor;
    auditStatus?: "recorded";
    round: number;
    seed?: string;
    modeName?: string;
    outcomeSource?: import("./types.js").OutcomeSourceReplayDescriptorView;
    // Server-normalized artifact, including canonical native descriptors with only a nested artifact.
    artifact?: import("./types.js").RoundRecordJson;
    artifactWarnings: string[];
};

// Validates a pasted "Replay Artifact" JSON before attempting an actual reproduction (the Find/Load
// steps of the Replay & Debug workflow) — reuses the exact same round/seed validation the real
// POST /api/project/replays already applies (see StudioServer.handleInspectReplayArtifact), so this
// can never accept something the actual replay start would then reject. Throws (the "invalid artifact"
// state) for a malformed round/seed; a structurally invalid nested `artifact` is reported back as
// non-fatal `artifactWarnings` instead, since round/seed alone are enough to attempt the reproduction.
export async function inspectReplayArtifact(fetchImpl: FetchLike, descriptor: unknown): Promise<InspectReplayArtifactResult> {
    const response = await fetchImpl("/api/project/replays/inspect-artifact", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(descriptor),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to inspect the round record"));
    }
    return (await response.json()) as InspectReplayArtifactResult;
}

async function extractErrorMessage(
    response: {status: number; json(): Promise<unknown>},
    fallback: string,
): Promise<string> {
    try {
        const body = (await response.json()) as {error?: string};
        return body.error ?? `${fallback} (HTTP ${response.status}).`;
    } catch {
        return `${fallback} (HTTP ${response.status}).`;
    }
}

// Replay & Debug's "Session Spin" find method — Studio's own bounded (last 20) in-memory record of
// recent spins (see StudioRoundRecorder.list()), most-recent-first. Always a 200 with possibly an empty
// array (nothing spun yet, debug mode was off, or the project was since switched) — never an error for
// "nothing to show".
export async function listRecentSpins(fetchImpl: FetchLike): Promise<StudioRuntimeSessionView[]> {
    const response = await fetchImpl("/api/project/rounds");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to list recent spins"));
    }
    return (await response.json()) as StudioRuntimeSessionView[];
}

export type PlaySessionResult = {status: "ok"; session: StudioRuntimeSessionView} | {status: "error"; message: string} | {status: "no-active-project"};

/** Server-owned facts about a completed scenario search; see StudioPlayService's own DTO. */
export type PlayScenarioSummary = {
    operation: "find-any-win" | "find-symbol-win" | "find-free-games" | "find-free-games-win";
    symbolId?: string;
    attemptedSpins: number;
    maximumSpins: number;
    matched: true;
    bet?: number;
    mode?: string;
    credits?: number;
    win?: number;
};

export type PlaySpinResult =
    | {status: "ok"; session: StudioRuntimeSessionView; scenario?: PlayScenarioSummary}
    | {status: "error"; message: string; code?: string; retryDisposition?: "rejected" | "safe-to-retry"; committedProgress?: {roundId: string; cursor: number; requestId: string; nextRequestId?: string}; session?: StudioRuntimeSessionView}
    | {status: "not-found"}
    | {status: "blocked"; message: string; code?: string; retryDisposition?: "rejected" | "safe-to-retry"; committedProgress?: {roundId: string; cursor: number; requestId: string; nextRequestId?: string}; session?: StudioRuntimeSessionView}
    | {status: "no-active-project"};

// Play's own two calls -- POST /api/project/play/session, POST /api/project/play/sessions/:id/spin --
// Studio's own API, never PokieDevServer's own HTTP contract (see StudioPlayService's own doc comment).
// Every outcome is a typed result, never thrown -- "no-active-project" is the one precondition this
// route actually has (a project being open at all).
export async function createPlaySession(fetchImpl: FetchLike, seed?: string | number, modeName?: string, checkpoint?: unknown, startingCredits?: number): Promise<PlaySessionResult> {
    const requestBody: Record<string, unknown> = {};
    if (seed !== undefined) {
        requestBody.seed = seed;
    }
    if (modeName !== undefined) {
        requestBody.modeName = modeName;
    }
    if (startingCredits !== undefined) {
        requestBody.startingCredits = startingCredits;
    }
    const response = await fetchImpl(checkpoint === undefined ? "/api/project/play/session" : "/api/project/play/session/restore", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(checkpoint === undefined ? requestBody : {state: checkpoint}),
    });
    if (response.status === 409) {
        return {status: "no-active-project"};
    }
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to create a play session"));
    }
    const body = (await response.json()) as {status: "ok"; session: StudioRuntimeSessionView} | {status: "failed"; error: string};
    if (body.status === "ok") {
        return {status: "ok", session: body.session};
    }
    return {status: "error", message: body.error};
}

export async function spinPlaySession(fetchImpl: FetchLike, sessionId: string, bet?: number, mode?: string, intent: Omit<SessionCommand, "kind" | "bet" | "mode"> & {requestId?: string} = {}): Promise<PlaySpinResult> {
    const body: Record<string, unknown> = {...intent};
    if (bet !== undefined) {
        body.bet = bet;
    }
    if (mode !== undefined) {
        body.mode = mode;
    }
    const response = await fetchImpl(`/api/project/play/sessions/${encodeURIComponent(sessionId)}/spin`, {
        method: "POST",
        ...(Object.keys(body).length > 0 ? {headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)} : {}),
    });
    return readPlaySpinResult(response);
}

// PlayTab's "Find any win" scenario control -- POST .../find-any-win with the Play tab's own currently
// selected bet/mode. Returns the exact same PlaySpinResult shape spinPlaySession does (see
// StudioPlayService.findAnyWin()'s own doc comment: it's the same authoritative spin() path underneath,
// just repeated server-side until a round actually wins), so PlayTab renders whatever round comes back
// through the identical RoundSummary chain a plain Spin does.
export async function findAnyWinPlaySession(fetchImpl: FetchLike, sessionId: string, bet?: number, mode?: string): Promise<PlaySpinResult> {
    const response = await fetchImpl(`/api/project/play/sessions/${encodeURIComponent(sessionId)}/find-any-win`, {
        method: "POST",
        ...(bet === undefined && mode === undefined ? {} : {
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({...(bet === undefined ? {} : {bet}), ...(mode === undefined ? {} : {mode})}),
        }),
    });
    return readPlaySpinResult(response);
}

// PlayTab's "Find symbol win" scenario control -- POST .../find-symbol-win, body `{symbolId, bet?, mode?}`
// -- the chooser's own currently-selected symbol plus the Play tab's current bet/mode, propagated straight
// through to the server (see StudioPlayService.findSymbolWin()'s own doc comment).
export async function findSymbolWinPlaySession(fetchImpl: FetchLike, sessionId: string, symbolId: string, bet?: number, mode?: string): Promise<PlaySpinResult> {
    const response = await fetchImpl(`/api/project/play/sessions/${encodeURIComponent(sessionId)}/find-symbol-win`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({symbolId, ...(bet === undefined ? {} : {bet}), ...(mode === undefined ? {} : {mode})}),
    });
    return readPlaySpinResult(response);
}

// PlayTab's "Find free games" scenario control -- POST .../find-free-games with the Play tab's own
// currently selected bet/mode. The canonical shared "custom scenario" abstraction pokie-examples' own
// custom-scenario dropdown already uses for its "Free games" entry (StudioPlayService.findFreeGames()'s
// own doc comment) -- same real, authoritative search-server-side pattern as findAnyWinPlaySession above,
// so PlayTab renders whatever round comes back through the identical RoundSummary chain a plain Spin does.
export async function findFreeGamesPlaySession(fetchImpl: FetchLike, sessionId: string, bet?: number, mode?: string): Promise<PlaySpinResult> {
    const response = await fetchImpl(`/api/project/play/sessions/${encodeURIComponent(sessionId)}/find-free-games`, {
        method: "POST",
        ...(bet === undefined && mode === undefined ? {} : {
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({...(bet === undefined ? {} : {bet}), ...(mode === undefined ? {} : {mode})}),
        }),
    });
    return readPlaySpinResult(response);
}

// Same scenario route family, but the server completes each attempt's paid round before matching,
// so it returns only a free-games feature that actually settled with a win. This is the demo-safe
// counterpart to Find free games, which intentionally stops at the trigger screen.
export async function findWinningFreeGamesPlaySession(fetchImpl: FetchLike, sessionId: string, bet?: number, mode?: string): Promise<PlaySpinResult> {
    const response = await fetchImpl(`/api/project/play/sessions/${encodeURIComponent(sessionId)}/find-free-games-win`, {
        method: "POST",
        ...(bet === undefined && mode === undefined ? {} : {
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({...(bet === undefined ? {} : {bet}), ...(mode === undefined ? {} : {mode})}),
        }),
    });
    return readPlaySpinResult(response);
}

async function readPlaySpinResult(response: {status: number; ok: boolean; json(): Promise<unknown>}): Promise<PlaySpinResult> {
    // Machine-readable session failures take precedence over the legacy HTTP-only project guard.
    // They preserve the settled view and never request a replacement session.
    const body = await response.json() as {code?: string; error?: string; status?: string; session?: StudioRuntimeSessionView; scenario?: PlayScenarioSummary; retryDisposition?: "rejected" | "safe-to-retry"; committedProgress?: {roundId: string; cursor: number; requestId: string; nextRequestId?: string}};
    const recovery = {...(body.retryDisposition ? {retryDisposition: body.retryDisposition} : {}), ...(body.committedProgress ? {committedProgress: body.committedProgress} : {}), ...(body.committedProgress && body.session ? {session: body.session} : {})};
    // StudioServer.sendPlayErrorResult marks a game-level refusal (canPlayNextGame(), a rejected
    // bet/mode, an insufficient balance, ...) with code "blocked" and HTTP 400. That is the one
    // machine code which is a domain outcome, not a broken command/session: keep it in the typed
    // "blocked" branch so Play can show the game's own reason instead of the generic session-error
    // copy and a "check the command" remediation that cannot fix a bet above the balance.
    if (body.code === "blocked") {
        return {status: "blocked", code: body.code, ...recovery, message: body.error ?? "Spin rejected."};
    }
    if (body.code !== undefined && (body.code !== "not-found" || body.committedProgress)) {
        const actions: Record<string, string> = {
            "incompatible-state": "Load the matching game version or explicitly start a new session.",
            "corrupt-state": "Restore the saved session from a valid backup; do not retry this spin.",
            "restoration-unsupported": "This session requires its original live runtime.",
            "storage-error": "Check session storage availability.",
            "recovery-required": "Reconcile the interrupted round before continuing.",
            "settlement-error": "Check wallet availability and reconcile any interrupted settlement.",
            "execution-error": "Inspect the game runtime; the last committed session remains authoritative.",
        };
        const action = actions[body.code] ?? "Check the command and current session revision.";
        return {status: "error", code: body.code, ...recovery, message: `${body.code}: ${body.error ?? "Session rejected."} ${action}`};
    }
    if (response.status === 409) {
        return {status: "no-active-project"};
    }
    if (response.status === 404) {
        return {status: "not-found"};
    }
    if (response.status === 400) {
        return {status: "blocked", ...recovery, message: body.error ?? "Spin rejected."};
    }
    if (!response.ok) {
        throw new Error(body.error ?? "Failed to spin");
    }
    if (body.status === "ok" && body.session !== undefined) {
        return {status: "ok", session: body.session, ...(body.scenario === undefined ? {} : {scenario: body.scenario})};
    }
    return {status: "error", message: body.error ?? "Spin rejected."};
}

export async function listDeploymentTargets(fetchImpl: FetchLike): Promise<StudioDeploymentTargetSummary[]> {
    const response = await fetchImpl("/api/project/deployment/targets");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to fetch deployment targets"));
    }
    return (await response.json()) as StudioDeploymentTargetSummary[];
}

// The Configure step's own mode picker's data source — see
// cli/studio/deployment/StudioDeploymentBuildModesView.ts's own doc comment: resolved server-side from
// the project's own current *built* package, so editing, moving, or deleting the tracked source after a
// build never changes what Configure offers to pick from.
export async function getDeploymentBuildModes(fetchImpl: FetchLike): Promise<StudioDeploymentBuildModesView> {
    const response = await fetchImpl("/api/project/deployment/build-modes");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to fetch the project's current build modes"));
    }
    return (await response.json()) as StudioDeploymentBuildModesView;
}

// "publish: false" (the default) runs compatibility-check + preview only — see
// StudioDeploymentService.run()'s own doc comment for why this is the exact same call as a real
// deploy, just against a target with its own runtimeConnector stripped, never a second/different
// pipeline. Never throws for a domain-level pipeline failure (incompatible content, a failed
// projector, an unreachable output directory, ...) — that's carried in the returned DTO's own
// stage-by-stage issue arrays, same "only a malformed request throws" convention every other
// apiClient function here follows; only a structurally malformed request (400) or an unknown
// targetId (404) throws.
export async function runDeployment(
    fetchImpl: FetchLike,
    targetId: string,
    modes: StudioDeploymentModeInput[] | undefined,
    publish: boolean,
): Promise<StudioDeploymentRunView> {
    const response = await fetchImpl("/api/project/deployment/runs", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({targetId, ...(modes === undefined ? {} : {modes}), publish}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to run deployment"));
    }
    return (await response.json()) as StudioDeploymentRunView;
}

// The Generate step's own "how big is this?" preflight -- see StudioOutcomeLibraryGenerateEstimateView's
// own doc comment. `maxOutcomeSpaceSize` is a decimal string (same bigint-safe convention as the CLI's own
// --max-outcome-space-size), never a plain `number` -- a raw reel-stop combination count routinely exceeds
// Number.MAX_SAFE_INTEGER.
export type OutcomeLibraryGenerationPreflightOptions = {
    mode?: string;
    stake?: number;
    configHash?: string;
    libraryId?: string;
    outDir?: string;
    maxOutcomeSpaceSize?: string;
    generation?: "default" | "exact" | "sampled" | "capped";
    sample?: {sampleSize: string; seed: string};
    // Compatibility aliases accepted by the server for older saved requests.
    // New callers should use generation/sample.
    sampled?: {sampleSize: string; seed: string};
    bounded?: {sampleSize: string; seed: string};
};

export function estimateOutcomeLibraryGeneration(fetchImpl: FetchLike, options?: OutcomeLibraryGenerationPreflightOptions): Promise<StudioOutcomeLibraryGenerateEstimateView>;
/** @deprecated Pass one OutcomeLibraryGenerationPreflightOptions object instead. */
export function estimateOutcomeLibraryGeneration(fetchImpl: FetchLike, mode?: string, maxOutcomeSpaceSize?: string): Promise<StudioOutcomeLibraryGenerateEstimateView>;
export async function estimateOutcomeLibraryGeneration(
    fetchImpl: FetchLike,
    optionsOrMode: OutcomeLibraryGenerationPreflightOptions | string | undefined,
    legacyMaxOutcomeSpaceSize?: string,
): Promise<StudioOutcomeLibraryGenerateEstimateView> {
    const options = typeof optionsOrMode === "string" ? {mode: optionsOrMode, maxOutcomeSpaceSize: legacyMaxOutcomeSpaceSize} : optionsOrMode ?? {};
    const response = await fetchImpl("/api/project/outcome-libraries/generate/estimate", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(options),
    });
    if (!response.ok) {
        // Outcome Library preflight rejects are intentionally classified by
        // Studio even though their HTTP status is non-2xx.  Returning the DTO
        // lets the card present domain recovery and retain its diagnostics.
        try {
            const result = await response.json() as unknown;
            if (typeof result === "object" && result !== null) {
                const view = result as {status?: unknown; error?: unknown};
                if (view.status === "invalid" || view.status === "unsupported" || view.status === "conflict" || view.status === "generation-error" || view.status === "load-error") return result as StudioOutcomeLibraryGenerateEstimateView;
            }
        } catch {
            // A malformed error response falls through to the HTTP fallback.
        }
        throw new Error(`Failed to estimate the outcome library generation (HTTP ${response.status}).`);
    }
    return (await response.json()) as StudioOutcomeLibraryGenerateEstimateView;
}

// The Generate step's own request options -- mirrors "pokie outcomelibrary generate"'s own flags (see
// OutcomeLibraryCommand's GenerateCliOptions), never a parallel vocabulary. sampleSize is a decimal string,
// same reasoning as maxOutcomeSpaceSize above.
export type OutcomeLibraryGenerateRequestOptions = {
    mode?: string;
    stake?: number;
    configHash?: string;
    libraryId?: string;
    maxOutcomeSpaceSize?: string;
    generation?: "default" | "exact" | "sampled" | "capped";
    sample?: {sampleSize: string; seed: string};
    bounded?: {sampleSize: string; seed: string};
    sampled?: {sampleSize: string; seed: string};
    outDir?: string;
    preflightToken?: string;
    /** Opaque rendered-control transaction identity, sent separately from the generation request. */
    browserRequestId?: string;
};

/** A server-classified start failure, retained so the UI can use the Outcome Library recovery model. */
export class OutcomeLibraryGenerationStartError extends Error {
    constructor(
        public readonly outcomeStatus: "unsupported" | "conflict" | "invalid" | "generation-error" | "load-error" | "requires-bounded",
        message: string,
    ) {
        super(message);
        this.name = "OutcomeLibraryGenerationStartError";
    }
}

/** A failed durable-job poll keeps the affected job identity and HTTP boundary. */
export class OutcomeLibraryGenerationPollError extends Error {
    public constructor(
        public readonly jobId: string,
        public readonly httpStatus: number,
        message: string,
    ) {
        super(message);
        this.name = "OutcomeLibraryGenerationPollError";
    }
}

async function throwOutcomeLibraryGenerationStartError(response: {status: number; json(): Promise<unknown>}, fallback: string): Promise<never> {
    let body: {status?: unknown; error?: unknown; preflight?: {status?: unknown; requiresBounded?: unknown}} | undefined;
    try {
        body = (await response.json()) as {status?: unknown; error?: unknown; preflight?: {status?: unknown; requiresBounded?: unknown}};
    } catch {
        // Keep the ordinary HTTP fallback below.  A malformed error response
        // must never make the generation card invent a success state.
    }
    const message = typeof body?.error === "string" ? body.error : `${fallback} (HTTP ${response.status}).`;
    const preflightStatus = body?.preflight?.status;
    if (body?.status === "requires-bounded" || (preflightStatus === "ok" && body?.preflight?.requiresBounded === true)) {
        throw new OutcomeLibraryGenerationStartError("requires-bounded", message);
    }
    if (body?.status === "unsupported" || body?.status === "conflict" || body?.status === "invalid" || body?.status === "generation-error" || body?.status === "load-error") {
        throw new OutcomeLibraryGenerationStartError(body.status, message);
    }
    if (preflightStatus === "unsupported" || preflightStatus === "conflict" || preflightStatus === "invalid" || preflightStatus === "generation-error" || preflightStatus === "load-error") {
        throw new OutcomeLibraryGenerationStartError(preflightStatus, message);
    }
    let outcomeStatus: "unsupported" | "conflict" | "invalid" | "generation-error" | "load-error" | "requires-bounded" = "generation-error";
    if (response.status === 409) outcomeStatus = "conflict";
    else if (response.status === 400) outcomeStatus = "invalid";
    throw new OutcomeLibraryGenerationStartError(outcomeStatus, message);
}

// Compatibility URL for the Outcome Library lifecycle. It starts the same
// cancellable job as /jobs; terminal diagnostics are obtained by polling it.
/** @deprecated The retained direct URL now returns the same pollable job as /jobs. */
export async function generateOutcomeLibrary(fetchImpl: FetchLike, options: OutcomeLibraryGenerateRequestOptions): Promise<StudioOutcomeLibraryGenerateJobView> {
    const {browserRequestId, ...request} = options;
    const response = await fetchImpl("/api/project/outcome-libraries/generate", {
        method: "POST",
        headers: {"Content-Type": "application/json", ...(browserRequestId === undefined ? {} : {"X-Pokie-Outcome-Library-Request-Id": browserRequestId})},
        body: JSON.stringify(request),
    });
    if (!response.ok) {
        return throwOutcomeLibraryGenerationStartError(response, "Failed to generate the outcome library");
    }
    return ((await response.json()) as {job: StudioOutcomeLibraryGenerateJobView}).job;
}

/** Starts the cancellable Outcome Library lifecycle. Poll the returned job until it is terminal. */
export async function startOutcomeLibraryGeneration(fetchImpl: FetchLike, options: OutcomeLibraryGenerateRequestOptions): Promise<StudioOutcomeLibraryGenerateJobView> {
    const {browserRequestId, ...request} = options;
    const response = await fetchImpl("/api/project/outcome-libraries/generate/jobs", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(browserRequestId === undefined ? {} : {"X-Pokie-Outcome-Library-Request-Id": browserRequestId}),
        },
        body: JSON.stringify(request),
    });
    if (!response.ok) return throwOutcomeLibraryGenerationStartError(response, "Failed to start the outcome library generation");
    return ((await response.json()) as {job: StudioOutcomeLibraryGenerateJobView}).job;
}

export async function getOutcomeLibraryGenerationJob(fetchImpl: FetchLike, id: string): Promise<StudioOutcomeLibraryGenerateJobView> {
    const response = await fetchImpl(`/api/project/outcome-libraries/generate/jobs/${encodeURIComponent(id)}`);
    if (!response.ok) throw new OutcomeLibraryGenerationPollError(id, response.status, await extractErrorMessage(response, "Failed to read the outcome library generation"));
    return (await response.json()) as StudioOutcomeLibraryGenerateJobView;
}

/** Lists in-flight jobs and persisted cancellation checkpoints after a Studio reload. */
export async function listOutcomeLibraryGenerationJobs(fetchImpl: FetchLike): Promise<readonly StudioOutcomeLibraryGenerateJobView[]> {
    const response = await fetchImpl("/api/project/outcome-libraries/generate/jobs");
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to list outcome library generations"));
    return ((await response.json()) as {jobs: StudioOutcomeLibraryGenerateJobView[]}).jobs;
}

export async function cancelOutcomeLibraryGeneration(fetchImpl: FetchLike, id: string): Promise<StudioOutcomeLibraryGenerateJobView> {
    const response = await fetchImpl(`/api/project/outcome-libraries/generate/jobs/${encodeURIComponent(id)}/cancel`, {method: "POST"});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to cancel the outcome library generation"));
    return (await response.json()) as StudioOutcomeLibraryGenerateJobView;
}

export async function resumeOutcomeLibraryGeneration(fetchImpl: FetchLike, id: string, browserRequestId?: string): Promise<StudioOutcomeLibraryGenerateJobView> {
    const response = await fetchImpl(`/api/project/outcome-libraries/generate/jobs/${encodeURIComponent(id)}/resume`, {
        method: "POST",
        ...(browserRequestId === undefined ? {} : {headers: {"X-Pokie-Outcome-Library-Request-Id": browserRequestId}}),
    });
    // Resume is a lifecycle start too.  In particular a persisted exact
    // checkpoint can race an active generation which owns its destination.
    // Keep the server's Outcome Library DTO rather than flattening that
    // recoverable conflict into an untyped transport Error.
    if (!response.ok) return throwOutcomeLibraryGenerationStartError(response, "Failed to resume the outcome library generation");
    return ((await response.json()) as {job: StudioOutcomeLibraryGenerateJobView}).job;
}

// The Registry panel's own "does a compatible library already exist for this build?" check -- see
// StudioOutcomeLibraryRegistryView's own doc comment.
export async function getOutcomeLibraryRegistry(fetchImpl: FetchLike): Promise<StudioOutcomeLibraryRegistryView> {
    const response = await fetchImpl("/api/project/outcome-libraries/registry");
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to fetch the outcome library registry"));
    }
    return (await response.json()) as StudioOutcomeLibraryRegistryView;
}

// The Certification tab's own preflight (see StudioCertificationSourceValidateView) — the exact same
// deep bundle validation the Build step's own builder runs internally, exposed here so it can be run
// (and inspected) before committing to a build.
export async function validateCertificationSourceBundle(fetchImpl: FetchLike, libraryDir: string): Promise<StudioCertificationSourceValidateView> {
    const response = await fetchImpl("/api/project/certification/validate-source", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({libraryDir}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to validate the source outcome-library bundle"));
    }
    return (await response.json()) as StudioCertificationSourceValidateView;
}

export type CertificationBuildModeInput = {modeName: string; seed: string; sampleCount: number};

export async function buildCertificationPack(
    fetchImpl: FetchLike,
    libraryDir: string,
    modes: CertificationBuildModeInput[],
    outDir: string,
    configuration?: {pack?: CertificationPackInputs; output?: CertificationPackOutput},
): Promise<StudioCertificationBuildView> {
    const response = await fetchImpl("/api/project/certification/build", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({libraryDir, modes, outDir, ...configuration}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to build the certification pack"));
    }
    return (await response.json()) as StudioCertificationBuildView;
}

// The Provably Fair tab's "Configure" step (see StudioFairnessConfigureView) — computes both
// commit-reveal artifacts a real round would publish in sequence, against the live bundle's own
// libraryId/libraryHash for the requested mode.
export async function configureFairnessRound(
    fetchImpl: FetchLike,
    request: {libraryDir: string; modeName: string; serverSeed: string; clientSeed: string; nonce: number},
): Promise<StudioFairnessConfigureView> {
    const response = await fetchImpl("/api/project/fairness/configure", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(request),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to configure the Provably Fair round"));
    }
    return (await response.json()) as StudioFairnessConfigureView;
}

export async function generateFairnessProof(
    fetchImpl: FetchLike,
    libraryDir: string,
    commitment: FairnessCommitment,
    serverSeed: string,
): Promise<StudioFairnessGenerateView> {
    const response = await fetchImpl("/api/project/fairness/generate", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({libraryDir, commitment, serverSeed}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to generate the Provably Fair round proof"));
    }
    return (await response.json()) as StudioFairnessGenerateView;
}

// `proof`/`commitment` are `unknown` at the wire level (a pasted external proof/commitment is exactly
// as valid an input as one generated in this same session) -- FairnessRoundProofVerifier itself
// validates both structurally and never throws, so nothing here narrows their shape either.
export async function verifyFairnessProof(
    fetchImpl: FetchLike,
    proof: unknown,
    commitment: unknown,
    sourceLibraryDir: string | undefined,
): Promise<StudioFairnessVerifyView> {
    const response = await fetchImpl("/api/project/fairness/verify", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({proof, commitment, sourceLibraryDir}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to verify the Provably Fair round proof"));
    }
    return (await response.json()) as StudioFairnessVerifyView;
}

// The Stake Engine Export tab's "Validate diagnostics" step -- the exact same structural/representability
// validation StakeEngineExporter itself runs (and aborts the whole export on) before writing a single
// file, exposed here so it can be run (and inspected) before committing to Export.
export async function validateStakeEngineExport(
    fetchImpl: FetchLike,
    modes: StudioStakeEngineExportModeInput[],
    outDir?: string,
): Promise<StudioStakeEngineExportValidateView> {
    const response = await fetchImpl("/api/project/stakeengine/validate", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({modes, ...(outDir === undefined ? {} : {outDir})}),
    });
    if (response.status === 410) {
        return (await response.json()) as StudioStakeEngineExportValidateView;
    }
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to validate the Stake Engine export"));
    }
    return (await response.json()) as StudioStakeEngineExportValidateView;
}

// "conflict" (409, a pre-existing non-empty outDir) is a normal parsed result, not a thrown error -- same
// convention as saveBlueprint/exportParSheet above, since it's something the caller can resolve by
// resubmitting with `overwrite: true`, not a failed request.
export async function exportStakeEngine(
    fetchImpl: FetchLike,
    modes: StudioStakeEngineExportModeInput[],
    outDir: string,
    overwrite: boolean,
): Promise<StudioStakeEngineExportView> {
    const response = await fetchImpl("/api/project/stakeengine/export", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({modes, outDir, overwrite}),
    });
    if (response.status === 409 || response.status === 410) {
        return (await response.json()) as StudioStakeEngineExportView;
    }
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to export to Stake Engine"));
    }
    return (await response.json()) as StudioStakeEngineExportView;
}

// The Build/Export tab's own "Build output" group -- every BuildOutputBuilderRegistry target, each already
// marked `supported` against the active project's own resolved ProjectType (see
// StudioBuildService.listTargets's own doc comment).
export async function listArtifactTargets(fetchImpl: FetchLike, signal?: AbortSignal): Promise<StudioOutputFormatView[]> {
    const response = await fetchImpl("/api/project/build/targets", {signal});
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to load the output format list"));
    }
    return (await response.json()) as StudioOutputFormatView[];
}

// Reports what building `target` against the active project would do -- the same registry-resolved
// destination/capability/conflict diagnostics buildArtifact() below would report, without ever writing
// anything. "unsupported" and "conflict" are both normal parsed results (never thrown), same convention as
// buildArtifact below.
export async function previewArtifact(fetchImpl: FetchLike, target: StudioOutputFormat, outDir?: string, signal?: AbortSignal): Promise<StudioOutputPreviewView> {
    const response = await fetchImpl("/api/project/build/preview", {
        signal,
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({target, outDir}),
    });
    if (!response.ok && response.status !== 409) {
        throw new Error(await extractErrorMessage(response, "Failed to preview the build"));
    }
    return (await response.json()) as StudioOutputPreviewView;
}

// Runs the active project through BuildOutputBuilderRegistry directly, the exact same
// "pokie build <project> --target <target>" pipeline. "unsupported" and "conflict" are both normal parsed
// results (never thrown) -- same convention as exportStakeEngine above.
export async function startArtifactBuild(
    fetchImpl: FetchLike,
    target: StudioOutputFormat,
    outDir?: string,
    preparedOperationId?: string,
    deferExecution?: boolean,
): Promise<StudioBuildJobView> {
    const response = await fetchImpl("/api/project/build/build", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({target, outDir, ...(deferExecution === undefined ? {} : {deferExecution}), ...(preparedOperationId === undefined ? {} : {preparedOperationId})}),
    });
    if (!response.ok) {
        throw new Error(await extractErrorMessage(response, "Failed to start the build"));
    }
    const view = (await response.json()) as {status: "created"; job: StudioBuildJobView};
    return view.job;
}

/** Release a queued Studio build only after its ID and startup cancellation intent are known. */
export async function activateArtifactBuild(fetchImpl: FetchLike, id: string): Promise<void> {
    const response = await fetchImpl(`/api/project/build/build/${encodeURIComponent(id)}/activate`, {method: "POST"});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to activate the build"));
}

export async function getArtifactBuild(fetchImpl: FetchLike, id: string): Promise<StudioBuildJobView> {
    const response = await fetchImpl(`/api/project/build/build/${encodeURIComponent(id)}`, {cache: "no-store"});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to read the build status"));
    return (await response.json()) as StudioBuildJobView;
}

export async function cancelArtifactBuild(fetchImpl: FetchLike, id: string): Promise<StudioBuildJobView> {
    const response = await fetchImpl(`/api/project/build/build/${encodeURIComponent(id)}/cancel`, {method: "POST"});
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Failed to cancel the build"));
    return (await response.json()) as StudioBuildJobView;
}

/** Preview only. The response is the shared server differ's versioned machine result. */
export async function previewMathDefinitionDiff(fetchImpl: FetchLike, request: {
    leftPath: string; rightPath?: string; draft?: unknown; projectRoot?: string; revision: number;
}, signal?: AbortSignal): Promise<import("./types.js").MathDefinitionDiff> {
    const response = await fetchImpl("/api/math-definition-diff/preview", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(request), signal});
    const body = await response.json();
    if (!response.ok) throw new Error((body as {error?: string}).error ?? `Comparison failed (HTTP ${response.status}).`);
    return body as import("./types.js").MathDefinitionDiff;
}

export async function optimizationAction<T>(fetchImpl: FetchLike, action: "support" | "start" | "save" | "apply" | "undo" | "publish-new", body: unknown, signal?: AbortSignal): Promise<T> {
    const response = await fetchImpl(`/api/project/optimization/${action}`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body), signal});
    const value = await response.json() as T & {error?: string};
    if (!response.ok) throw new Error(value.error ?? "Optimization request failed.");
    return value;
}

export async function downloadCertificationPack(fetchImpl: FetchLike, outDir: string, identity: string, file: string): Promise<Blob> {
    const query = new URLSearchParams({outDir, identity, file});
    const response = await fetchImpl(`/api/project/certification/download?${query}`);
    if (!response.ok) throw new Error(await extractErrorMessage(response, "Pack download failed; inputs may have changed"));
    if (!response.blob) throw new Error("Binary pack download is unavailable in this transport.");
    return response.blob();
}
