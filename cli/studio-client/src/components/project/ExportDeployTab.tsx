import {PackageExtractionDiagnostics} from "./PackageExtractionDiagnostics";
import {useCallback, useEffect, useId, useRef, useState} from "react";
import {Alert, Anchor, Badge, Button, Group, List, Text, TextInput} from "@mantine/core";
import {
    activateArtifactBuild,
    cancelArtifactBuild,
    checkNativePickerAvailability,
    cancelOutcomeLibraryGeneration,
    estimateOutcomeLibraryGeneration,
    getOutcomeLibraryGenerationJob,
    getOutcomeLibraryRegistry,
    listOutcomeLibraryGenerationJobs,
    listProjectJobs,
    getArtifactBuild,
    listArtifactTargets,
    openOutputFolder,
    previewArtifact,
    revealOutputPath,
    registerProjectImport,
    resumeOutcomeLibraryGeneration,
    startOutcomeLibraryGeneration,
    startArtifactBuild,
    buildArtifactBuildDownloadUrl,
    OutcomeLibraryGenerationStartError,
    OutcomeLibraryGenerationPollError,
    type FetchLike,
} from "../../api/apiClient";
import type {
    StudioBuildView,
    StudioBuildJobView,
    StudioFormatConversionPlan,
    StudioOutputPreviewView,
    StudioOutputFormat,
    StudioOutputFormatView,
    StudioOutcomeLibraryGenerateResultView,
    StudioOutcomeLibraryGenerateJobView,
    StudioOutcomeLibraryGenerateEstimateView,
    StudioOutcomeLibraryRegistryView,
    StudioProjectCapability,
    StudioJobView,
} from "../../api/types";

import {useStudioApi} from "../../context/StudioApiProvider";
import {describeExistingArtifactFreshness, findExistingArtifactBuildJob} from "../../domain/existingArtifactBuild";
import {
    describeArtifactBuildTargetCards,
    describeExportDeployTargetCards,
    describeOutcomeLibraryFreshness,
    OUTCOME_LIBRARY_TRANSACTION,
    type ExportDeployTargetCard,
    type ExportDeployTargetKind,
    type OutcomeLibraryFreshness,
} from "../../domain/interpret/ExportDeployTargets";
import {errorMessage} from "../../domain/errorMessage";
import {describeProjectActionError} from "../../domain/projectActionError";
import {describeOutcomeLibraryGenerationTerminalOutcome} from "../../domain/outcomeLibraryGenerateError";
import type {DeploymentManager} from "../../hooks/useDeploymentManager";
import {useDoubleSubmitGuard} from "../../hooks/useDoubleSubmitGuard";
import {useDesignFocusVisibility} from "../../hooks/useDesignFocusVisibility";
import {useOpenProject} from "../../hooks/useOpenProject";
import {EmptyState} from "../common/EmptyState";
import {ErrorState} from "../common/ErrorState";
import {AdvancedDisclosure} from "../common/AdvancedDisclosure";
import {IssueList} from "../common/IssueList";
import {LoadingState} from "../common/LoadingState";
import {CollapsiblePageSection} from "../common/CollapsiblePageSection";
import {JobProgressCard} from "../common/JobProgressCard";
import {PageSection} from "../common/PageSection";
import {QuickActions} from "../common/QuickActions";
import {PathInput} from "../common/PathInput";

function ParConversionDiagnostics({report}: {report: StudioFormatConversionPlan["parConversion"]}) {
    if (report === undefined) return null;
    return <>
        <Text size="sm">PAR round-trip check: {report.losslessEligible ? "passes — the workbook keeps the authored math when imported back" : "cannot preserve every authored field"}</Text>
        <IssueList title="PAR conversion diagnostics" issues={[...report.issues]} />
        {report.facts.length > 0 && (
            <AdvancedDisclosure label="conversion evidence">
                {report.facts.map((fact, index) => <Text size="sm" key={index}>{fact.kind}: {fact.code} — {fact.message}</Text>)}
            </AdvancedDisclosure>
        )}
    </>;
}

const GROUP_LABELS: Record<ExportDeployTargetKind, {legend: string; blurb: string}> = {
    outcomeLibrary: {
        legend: "Outcome table",
        blurb: "The paid-spin exact table used by exact math and exports. It is generated automatically on Overview; open this only to refresh or inspect the technical table.",
    },
    buildArtifact: {
        legend: "Build output",
        blurb: "PAR sheet is POKIE's own math-review workbook; TypeScript and WASM are developer outputs.",
    },
    remoteDeployment: {
        legend: "Remote deployment",
        blurb: "Check a configured delivery destination before publishing to it.",
    },
};

function artifactFileFilters(target: StudioOutputFormat) {
    if (target === "parWorkbook") return [{name: "Excel workbooks", extensions: ["xlsx"]}];
    if (target === "blueprint") return [{name: "Game design JSON", extensions: ["json"]}];
    if (target === "wasm") return [{name: "POKIE WASM games", extensions: ["wasm"]}];
    return undefined;
}

function artifactDestinationTitle(target: StudioOutputFormat): string {
    if (target === "parWorkbook") return "Choose a PAR workbook destination";
    if (target === "blueprint") return "Choose a game design destination";
    if (target === "wasm") return "Choose a portable WASM game destination";
    return "Choose an output folder";
}

function isFileArtifactTarget(target: StudioOutputFormat): boolean {
    return target === "parWorkbook" || target === "blueprint" || target === "wasm";
}

/** A non-destructive retry name for an already-built output, so iterative math review never overwrites. */
function versionedDestination(path: string, kind: "file" | "directory", now = new Date()): string {
    const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
    if (!kind || kind === "directory") return `${path}-${stamp}`;
    const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    const dot = path.lastIndexOf(".");
    return dot > slash ? `${path.slice(0, dot)}-${stamp}${path.slice(dot)}` : `${path}-${stamp}`;
}

function describeStakeRoute(route: "reuse" | "generate" | "publish"): string {
    if (route === "reuse") return "reuse verified outcome table";
    if (route === "generate") return "generate compatible outcome table";
    return "publish existing Stake source";
}

const GROUP_ORDER: readonly ExportDeployTargetKind[] = ["buildArtifact", "outcomeLibrary", "remoteDeployment"];

// Math-review outputs stay in the main flow. These targets are for shipping a game and are collapsed
// behind one explicit disclosure so a PAR workbook is never visually outranked by four developer cards.
const DEVELOPER_ARTIFACT_TARGETS: ReadonlySet<StudioOutputFormat> = new Set(["tsPackage", "stakeAdapter", "wasm"]);
function isDeveloperArtifactCard(card: ExportDeployTargetCard): boolean {
    return card.artifactTarget !== undefined && DEVELOPER_ARTIFACT_TARGETS.has(card.artifactTarget);
}

// Every "Configure"/etc-free run below runs against this single project-wide mode name -- the project's
// own first current build mode when known, "base" (the same fallback generateOutcomeLibrary's own
// server-side request validator already applies) otherwise. Build/Export is deliberately a single-mode,
// zero-configuration surface -- this is the sole Studio build surface now (see ProjectDashboardPage.tsx's
// own doc comment on the legacy Deployment/Stake Engine Export/Outcome Libraries routes), so a project
// that genuinely needs a multi-mode bundle has no separate dedicated workflow to fall back to yet.
function resolveDefaultModeName(projectModesView: DeploymentManager["projectModesView"]): string {
    return projectModesView.status === "ok" && projectModesView.modeIds.length > 0 ? projectModesView.modeIds[0] : "base";
}

// Both choices intentionally map one-to-one onto generateExactWeightedOutcomeLibrary's public
// options. In particular, enabling bounded coverage remains an explicit user decision: setting a
// sample size alone can never silently turn an exact request into a sampled one.
type OutcomeLibraryGenerationOptions = {
    mode: string;
    stake: string;
    libraryId: string;
    configHash: string;
    outDir: string;
    maxOutcomeSpaceSize: string;
    generation: "default" | "exact" | "sampled" | "capped";
    sampleSize: string;
    seed: string;
};

type OutcomeLibraryProgressSnapshot = {
    readonly source: "start" | "poll";
    readonly jobId: string;
    readonly durableStatus: StudioOutcomeLibraryGenerateJobView["status"];
    readonly lifecycleStage?: StudioOutcomeLibraryGenerateJobView["lifecycleStage"];
    readonly durableProgress?: StudioOutcomeLibraryGenerateJobView["durableProgress"];
};

// Keep the initial identity and the latest observations, including terminals.
// Polling, cancellation and resume share this bound; durable jobs remain the
// authority for discovery after reload.
export const OUTCOME_LIBRARY_PROGRESS_HISTORY_LIMIT = 64;
export function retainOutcomeLibraryProgressSnapshot(history: readonly OutcomeLibraryProgressSnapshot[], snapshot: OutcomeLibraryProgressSnapshot): readonly OutcomeLibraryProgressSnapshot[] {
    // A resumed/reloaded job may have a new durable id. Its history must not
    // inherit another job's submission or terminal while sharing this bound.
    const boundHistory = history.filter((item) => item.jobId === snapshot.jobId);
    const latest = boundHistory.at(-1);
    // Reconnecting can return the same durable observation many times. Keep
    // meaningful progress and recovery transitions, rather than letting those
    // duplicate polls consume the history available to the terminal receipt.
    if (boundHistory.length <= OUTCOME_LIBRARY_PROGRESS_HISTORY_LIMIT && latest !== undefined && JSON.stringify(latest) === JSON.stringify(snapshot)) return boundHistory;
    const observations = [...boundHistory, snapshot];
    if (observations.length <= OUTCOME_LIBRARY_PROGRESS_HISTORY_LIMIT) return observations;
    // A resumed run can poll for hours. Keep its cancellation/recovery
    // identity as well as the first submission and the current observation.
    const initial = observations[0]!;
    // Repeated completed polls must not evict the cancellation/checkpoint
    // that authorized Resume. Prefer that recovery terminal over success.
    const terminals = [...boundHistory].reverse().filter((item) => !["queued", "running", "cancelling"].includes(item.durableStatus));
    const terminal = terminals.find((item) => item.durableStatus !== "completed") ?? terminals[0];
    const pinned = terminal === undefined || terminal === initial ? [initial] : [initial, terminal];
    const recent = observations.filter((item) => !pinned.includes(item));
    return [...pinned, ...recent.slice(-(OUTCOME_LIBRARY_PROGRESS_HISTORY_LIMIT - pinned.length))];
}

type OutcomeLibraryRunView =
    | {status: "idle"}
    | {status: "starting"; browserRequestId: string}
    | {status: "running"; job: StudioOutcomeLibraryGenerateJobView; browserRequestId?: string; progressSnapshots: readonly OutcomeLibraryProgressSnapshot[]}
    | {status: "ok"; jobId: string; browserRequestId?: string; progressSnapshots: readonly OutcomeLibraryProgressSnapshot[]; result: Extract<StudioOutcomeLibraryGenerateResultView, {status: "ok"}>; durationMs?: number}
    | {status: "cancelled"; browserRequestId?: string; progressSnapshots?: readonly OutcomeLibraryProgressSnapshot[]; result: Extract<StudioOutcomeLibraryGenerateResultView, {status: "cancelled"}>}
    | {status: "error"; jobId?: string; browserRequestId?: string; progressSnapshots?: readonly OutcomeLibraryProgressSnapshot[]; durableStatus?: StudioOutcomeLibraryGenerateJobView["status"]; pollHttpStatus?: number; recovery?: StudioJobView["recovery"]; result?: Exclude<StudioOutcomeLibraryGenerateResultView, {status: "ok"}>; message: string; diagnostic?: string; plan?: StudioFormatConversionPlan};

type OutcomeLibraryPreflightView =
    | {status: "loading"}
    | {status: "ok"; result: Extract<StudioOutcomeLibraryGenerateEstimateView, {status: "ok"}>}
    | {status: "error"; result?: Exclude<StudioOutcomeLibraryGenerateEstimateView, {status: "ok"}>; message?: string};

function createOutcomeLibraryBrowserRequestId(): string {
    const randomUuid = globalThis.crypto?.randomUUID?.();
    return randomUuid === undefined ? `outcome-library-${Date.now()}-${Math.random().toString(36).slice(2)}` : `outcome-library-${randomUuid}`;
}

function outcomeLibraryProgressSnapshot(source: OutcomeLibraryProgressSnapshot["source"], job: StudioOutcomeLibraryGenerateJobView): OutcomeLibraryProgressSnapshot {
    return {
        source,
        jobId: job.id,
        durableStatus: job.status,
        ...(job.lifecycleStage === undefined ? {} : {lifecycleStage: job.lifecycleStage}),
        ...(job.durableProgress === undefined ? {} : {durableProgress: {...job.durableProgress}}),
    };
}

/** Preserve the exact first terminal durable record when projecting it into the rendered error state. */
function outcomeLibraryTerminalErrorRun(job: StudioOutcomeLibraryGenerateJobView, progressSnapshots: readonly OutcomeLibraryProgressSnapshot[]): Extract<OutcomeLibraryRunView, {status: "error"}> {
    const result = job.result;
    return {
        status: "error",
        jobId: job.id,
        ...(job.browserRequestId === undefined ? {} : {browserRequestId: job.browserRequestId}),
        progressSnapshots,
        durableStatus: job.status,
        ...(job.recovery === undefined ? {} : {recovery: job.recovery}),
        ...(result === undefined || result.status === "ok" ? {
            message: job.status === "recovery-required"
                ? "The previous outcome-table run was interrupted before Studio confirmed a result. Review the restored settings, then start a fresh generation."
                : "Outcome table generation ended without a result.",
        } : {
            result,
            message: describeGenerateResultError(result),
            ...("error" in result ? {diagnostic: result.error} : {}),
            plan: result.plan,
        }),
    };
}

function describeCompletedOutcomeLibrarySelector(selector: Extract<StudioOutcomeLibraryGenerateResultView, {status: "ok"}>["selector"]): string {
    if (selector.kind === "folder") return `folder ${selector.libraryDir}, mode ${selector.modeName}`;
    if (selector.kind === "json") return `JSON ${selector.path}`;
    return `Stake Engine ${selector.stakeDir}, mode ${selector.modeName}`;
}

function describeGenerateResultError(view: Exclude<StudioOutcomeLibraryGenerateResultView, {status: "ok"}>): string {
    return describeOutcomeLibraryGenerationTerminalOutcome(view);
}

function describePreflightError(view: Exclude<StudioOutcomeLibraryGenerateEstimateView, {status: "ok"}>): string {
    if (view.status === "invalid") return "This generation request is invalid. Correct the settings below, then refresh the check.";
    return describeOutcomeLibraryGenerationTerminalOutcome(view);
}

function generationStrategyLabel(generation: OutcomeLibraryGenerationOptions["generation"]): string {
    const labels: Record<OutcomeLibraryGenerationOptions["generation"], string> = {
        default: "Default (exact until cap)",
        exact: "Exact",
        sampled: "Sampled",
        capped: "Exact until cap, then sampled",
    };
    return labels[generation];
}

const BUILD_STEP_LABELS: Record<string, string> = {
    materializeRuntime: "prepare runtime",
    generateOutcomeLibrary: "generate outcome table",
    importParWorkbook: "import PAR workbook",
    extractPackageModel: "read package model",
    reuseManagedOutcomeLibrary: "reuse outcome table",
    publish: "publish output",
};

function describeBuildStep(step: StudioFormatConversionPlan["steps"][number]): string {
    let prefix = "";
    if (step.choice === "reuse") prefix = "Reuse ";
    else if (step.choice === "publish") prefix = "Publish ";
    return `${prefix}${BUILD_STEP_LABELS[step.kind] ?? step.kind}`;
}

function PlannerSummary({plan, label = "Build steps"}: {plan: StudioFormatConversionPlan | undefined; label?: string}) {
    if (plan === undefined) return null;
    let summary: string;
    if (plan.status === "planned") {
        summary = plan.steps.map(describeBuildStep).join(" → ") || "No publication required";
    } else {
        summary = `${plan.status === "conflict" ? "Conflict" : "Unavailable"}${plan.diagnostic?.message === undefined ? "" : ` — ${plan.diagnostic.message}`}`;
    }
    return (
        <Text size="sm" c="dimmed" mt={4}>
            {label}: {summary}
        </Text>
    );
}

// One entry per "buildArtifact" card, keyed by its own artifactTarget -- each target runs (and reports)
// independently of every other.
type ArtifactBuildRunView =
    | {status: "idle"}
    | {status: "running"; jobId: string; progress?: StudioBuildJobView["progress"]; cancellationRequested: boolean}
    // Keep the server's last in-flight preflight with the successful result. A very small build can
    // complete between React renders; without retaining it, the user never sees the estimate that
    // governed the build they just started.
    | {status: "ok"; jobId: string; result: Extract<StudioBuildView, {status: "ok"}>; progress?: StudioBuildJobView["progress"]}
    | {status: "cancelled"; plan: StudioFormatConversionPlan}
    | {status: "error"; message: string; plan?: StudioFormatConversionPlan};

function describeArtifactBuildResultError(view: Exclude<StudioBuildView, {status: "ok"}>): string {
    return view.message;
}

type ArtifactTargetsView = (
    | {status: "pending"; targets?: readonly StudioOutputFormatView[]}
    | {status: "loaded"; targets: readonly StudioOutputFormatView[]}
    | {status: "failed"; targets?: readonly StudioOutputFormatView[]; message: string}
) & {owner: FetchLike};

type ArtifactPreviewQueue = {
    key?: string;
    version: number;
    approved: boolean;
    controller?: AbortController;
    pending?: {version: number; outDir?: string; ready: boolean};
    timer?: ReturnType<typeof setTimeout>;
    // One automatic transport retry per destination. A destination preview is cheap and read-only;
    // a transient network failure must not leave Build permanently disabled until the author finds
    // "Refresh output formats". A second failure still surfaces the real error.
    retried?: boolean;
};

// One entry per "buildArtifact" card's own registry-backed preview -- fetched automatically once its own
// target is known to be supported (see the artifactPreviews effect below), never behind an explicit click,
// so a real destination and any conflict/diagnostic is already on screen before Build is ever pressed. Keyed
// by artifactTarget, same convention as ArtifactBuildRunView above.
type ArtifactPreviewRunView =
    | {status: "loading"}
    | {status: "ok"; result: Extract<StudioOutputPreviewView, {status: "ok"}>}
    | {status: "unsupported"; message: string; plan: StudioFormatConversionPlan}
    | {status: "conflict"; result: Extract<StudioOutputPreviewView, {status: "conflict"}>}
    // Transport failures have no server terminal result. Every server preview
    // error still carries its mandatory plan through toArtifactPreviewRunView.
    | {status: "error"; message: string; plan?: StudioFormatConversionPlan};

function toArtifactPreviewRunView(view: StudioOutputPreviewView): ArtifactPreviewRunView {
    if (view.status === "ok") {
        return {status: "ok", result: view};
    }
    if (view.status === "conflict") {
        return {status: "conflict", result: view};
    }
    return view.status === "unsupported"
        ? {status: "unsupported", message: view.message, plan: view.plan}
        : {status: "error", message: view.message, plan: view.plan};
}

function TargetCard({
    card,
    initiallyOpened,
    recoveryRequest,
    defaultModeName,
    outcomeLibraryRun,
    outcomeLibraryFreshness,
    outcomeLibraryPreflight,
    onGenerateOutcomeLibrary,
    onCancelOutcomeLibrary,
    onResumeOutcomeLibrary,
    onFeatureOutcomeLibraryRecoveryAction,
    onInspectOutcomeLibrary,
    outcomeLibraryGenerationOptions,
    onOutcomeLibraryGenerationOptionsChange,
    deployment,
    onOpenFolder,
    artifactPreview,
    artifactBuildRun,
    onBuildArtifact,
    onCancelArtifactBuild,
    artifactDestination,
    onArtifactDestinationChange,
    onOpenAsProject,
    onAddToProjects,
    addedToProjects,
    onRevealOutput,
    outputActionsUnavailable,
    onCopyPath,
}: {
    card: ExportDeployTargetCard;
    initiallyOpened: boolean;
    recoveryRequest?: Readonly<Record<string, unknown>>;
    defaultModeName: string;
    outcomeLibraryRun: OutcomeLibraryRunView;
    outcomeLibraryFreshness: OutcomeLibraryFreshness;
    outcomeLibraryPreflight: OutcomeLibraryPreflightView;
    onGenerateOutcomeLibrary: () => void;
    onCancelOutcomeLibrary: () => void;
    onResumeOutcomeLibrary: () => void;
    onFeatureOutcomeLibraryRecoveryAction?: (jobId: string) => void;
    onInspectOutcomeLibrary: (path: string) => void;
    outcomeLibraryGenerationOptions: OutcomeLibraryGenerationOptions;
    onOutcomeLibraryGenerationOptionsChange: (options: OutcomeLibraryGenerationOptions) => void;
    deployment: DeploymentManager;
    onOpenFolder: (path: string) => void;
    artifactPreview: ArtifactPreviewRunView;
    artifactBuildRun: ArtifactBuildRunView;
    onBuildArtifact: (target: StudioOutputFormat) => void;
    onCancelArtifactBuild: (target: StudioOutputFormat) => void;
    artifactDestination: string;
    onArtifactDestinationChange: (target: StudioOutputFormat, destination: string) => void;
    onOpenAsProject: (result: Extract<StudioBuildView, {status: "ok"}>) => void;
    onAddToProjects: (projectRoot: string) => void;
    addedToProjects: boolean;
    onRevealOutput: (path: string) => void;
    outputActionsUnavailable: boolean;
    onCopyPath: (path: string) => void;
}) {
    const fetchImpl = useStudioApi();
    const isActiveTarget = card.deploymentTarget !== undefined && deployment.selectedTarget?.id === card.deploymentTarget.id;
    const [opened, setOpened] = useState(initiallyOpened);
    const contentId = useId();
    const conflictDestination = artifactPreview.status === "conflict" ? artifactPreview.result.destination : undefined;
    const versionedConflictDestination = artifactPreview.status === "conflict"
        ? versionedDestination(artifactPreview.result.destination, artifactPreview.result.destinationKind)
        : undefined;
    const [existingBuildJob, setExistingBuildJob] = useState<StudioJobView>();
    const [existingBuildJobLookup, setExistingBuildJobLookup] = useState<"idle" | "loading" | "done">("idle");
    useEffect(() => {
        if (conflictDestination === undefined || card.kind !== "buildArtifact" || card.artifactTarget === undefined) {
            setExistingBuildJob(undefined);
            setExistingBuildJobLookup("idle");
            return undefined;
        }
        const target = card.artifactTarget;
        let cancelled = false;
        setExistingBuildJobLookup("loading");
        listProjectJobs(fetchImpl).then((jobs) => {
            if (!cancelled) {
                setExistingBuildJob(findExistingArtifactBuildJob(jobs, target, conflictDestination));
                setExistingBuildJobLookup("done");
            }
        }).catch(() => {
            if (!cancelled) {
                setExistingBuildJob(undefined);
                setExistingBuildJobLookup("done");
            }
        });
        return () => {
            cancelled = true;
        };
    }, [conflictDestination, card.kind, card.artifactTarget, fetchImpl]);
    const existingDownloadJobId = existingBuildJob?.id;
    const existingOutputFreshness = artifactPreview.status === "conflict" && existingBuildJobLookup === "done"
        ? describeExistingArtifactFreshness(existingBuildJob, artifactPreview.result.plan)
        : undefined;
    // Keep editable fields and terminal receipts mounted across disclosure changes.
    // Recovered work opens its owning form; disclosure never submits or cancels it.
    let hasOperation = false;
    let operationPending = false;
    let summaryStatus = "Optional";
    if (card.kind === "outcomeLibrary") {
        hasOperation = outcomeLibraryRun.status !== "idle";
        operationPending = ["starting", "running"].includes(outcomeLibraryRun.status);
        if (outcomeLibraryRun.status === "ok") {
            if (outcomeLibraryFreshness.status === "stale") summaryStatus = "Stale";
            else if (outcomeLibraryFreshness.status === "wrong") summaryStatus = "Wrong build";
            else summaryStatus = "Completed";
        } else if (outcomeLibraryRun.status === "cancelled") summaryStatus = "Cancelled";
        else if (hasOperation) summaryStatus = "Needs attention";
    } else if (card.kind === "buildArtifact") {
        hasOperation = artifactBuildRun.status !== "idle";
        operationPending = artifactBuildRun.status === "running";
        if (artifactBuildRun.status === "ok") summaryStatus = "Built";
        else if (artifactBuildRun.status === "error") summaryStatus = "Needs attention";
        else if (artifactBuildRun.status === "cancelled") summaryStatus = "Cancelled";
        else if (artifactPreview.status === "ok") summaryStatus = "Ready";
        else if (artifactPreview.status === "conflict") summaryStatus = existingOutputFreshness?.status === "stale" ? "Out of date" : "Existing output";
        else if (artifactPreview.status === "loading") summaryStatus = "Checking";
        else summaryStatus = "Needs attention";
    } else if (isActiveTarget) {
        hasOperation = deployment.runLoading || deployment.runResult !== undefined || deployment.runError !== undefined;
        operationPending = deployment.runLoading;
        if (deployment.runError !== undefined || deployment.runResult?.ok === false) summaryStatus = "Needs attention";
        else if (deployment.runResult?.ok === true) summaryStatus = deployment.runResult.publish ? "Published" : "Compatible";
    }
    if (!card.supported) summaryStatus = "Unavailable";
    else if (operationPending) summaryStatus = "Running";
    useEffect(() => {
        // A completed outcome table is a technical artifact, not a form the producer needs open on
        // every visit. Keep active work visible, but let a Completed table collapse to its header
        // badge; "Configure" still opens every option.
        if (operationPending || (hasOperation && card.kind !== "outcomeLibrary")) setOpened(true);
    }, [card.kind, hasOperation, operationPending]);
    useEffect(() => {
        if (recoveryRequest !== undefined) setOpened(true);
    }, [recoveryRequest]);

    const previewedOk = isActiveTarget && deployment.runResult?.ok === true && deployment.runResult.publish === false;
    const canBuildArtifact = artifactPreview.status === "ok" && artifactBuildRun.status !== "running" &&
        (!(card.artifactTarget === "blueprint" && artifactPreview.result.plan?.packageExtraction) || artifactPreview.result.preparedOperationId !== undefined);
    let artifactBuildDisabledReason = "Fix the displayed build check issue before building this output.";
    if (artifactBuildRun.status === "running") artifactBuildDisabledReason = "This output is already building. Wait for it to finish or cancel it before starting another build.";
    else if (artifactPreview.status === "loading") artifactBuildDisabledReason = "Waiting for the build destination check to finish.";
    else if (artifactPreview.status === "conflict") artifactBuildDisabledReason = "Choose a different destination before building; Studio will not overwrite existing files.";
    else if (artifactPreview.status === "unsupported") artifactBuildDisabledReason = "This project cannot build this output until the displayed requirement is available.";
    const outcomeLibraryPending = outcomeLibraryRun.status === "starting" || outcomeLibraryRun.status === "running";
    const outcomeLibraryDisabled = outcomeLibraryPending || outcomeLibraryPreflight.status !== "ok" || (outcomeLibraryPreflight.result.requiresBounded && outcomeLibraryGenerationOptions.generation !== "sampled" && outcomeLibraryGenerationOptions.generation !== "capped");
    let outcomeLibraryDisabledReason = outcomeLibraryPreflight.status !== "ok"
        ? "Outcome table generation becomes available after its check succeeds."
        : "Choose sampled or exact-until-cap coverage before generating this outcome table.";
    if (outcomeLibraryPending) outcomeLibraryDisabledReason = "Wait for the current generation request to finish.";
    let lifecycleForm: string | undefined;
    if (card.kind === "outcomeLibrary") lifecycleForm = "outcome-library";
    else if (card.kind === "buildArtifact") lifecycleForm = "artifact-build";
    const operationalEstimates = outcomeLibraryPreflight.status !== "ok" ? undefined : outcomeLibraryPreflight.result.operationalEstimates ?? {
        recordCount: "unknown",
        outputSize: "unknown",
        memoryRisk: "unknown",
        diskRisk: "unknown",
        likelyDuration: "unknown",
    } as const;
    const estimateFields = operationalEstimates === undefined ? [] : [
        ["records", operationalEstimates.recordCount],
        ["output size", operationalEstimates.outputSize],
        ["memory / disk risk", `${operationalEstimates.memoryRisk} / ${operationalEstimates.diskRisk}`],
        ["likely duration", operationalEstimates.likelyDuration],
    ].filter(([, value]) => value !== "unknown" && !String(value).startsWith("unknown"));
    let artifactBuildLabel: string;
    if (artifactPreview.status === "loading") {
        artifactBuildLabel = "Checking…";
    } else if (artifactBuildRun.status === "running") {
        artifactBuildLabel = "Building…";
    } else if (card.artifactTarget === "blueprint" && artifactPreview.status === "ok" && artifactPreview.result.plan?.packageExtraction) {
        artifactBuildLabel = "Save game design";
    } else if (card.artifactTarget === "parWorkbook") {
        artifactBuildLabel = "Build PAR sheet";
    } else {
        artifactBuildLabel = "Build";
    }
    let destinationStatusText = "Choose a different destination";
    let destinationStatusColor: "blue" | "teal" | "red" = "red";
    if (artifactBuildRun.status === "running") {
        destinationStatusText = "Building this output…";
        destinationStatusColor = "blue";
    } else if (artifactPreview.status === "ok") {
        destinationStatusText = "Ready to build";
        destinationStatusColor = "teal";
    }

    return (
        <div
            className="studio-output-choice"
            data-pokie-lifecycle-card={card.kind === "outcomeLibrary" ? OUTCOME_LIBRARY_TRANSACTION.cardId : undefined}
            data-pokie-lifecycle-form={lifecycleForm}
            data-pokie-outcome-table-card={card.kind === "outcomeLibrary" ? "true" : undefined}
        >
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Group gap="xs" wrap="wrap">
                    <Text fw={600}>{card.label}</Text>
                    <Badge size="sm" color={card.locality === "local" ? "blue" : "grape"} variant="light">
                        {card.locality === "local" ? "This computer" : "Remote"}
                    </Badge>
                    {card.artifactTarget === "parWorkbook" && (
                        <Badge size="sm" color="green" variant="light">Math review</Badge>
                    )}
                    {(card.artifactTarget === "tsPackage" || card.artifactTarget === "wasm") && (
                        <Badge size="sm" color="gray" variant="light">Developer</Badge>
                    )}
                    <Text className="studio-output-status" data-status={summaryStatus} size="xs" c="dimmed">{summaryStatus}</Text>
                </Group>
                <Button
                    id={`export-configure-${card.id}`}
                    size="xs"
                    variant="default"
                    aria-label={`${opened ? "Hide options for" : "Configure"} ${card.label}`}
                    aria-expanded={opened}
                    aria-controls={contentId}
                    disabled={operationPending}
                    title={operationPending ? "Options stay open while this operation is running." : undefined}
                    onClick={() => setOpened((current) => !current)}
                >
                    {opened ? "Hide options" : "Configure"}
                </Button>
            </Group>
            {!card.supported && (
                <>
                    <Text size="sm" fw={600} mt={4}>
                        Unavailable for this project
                    </Text>
                    <List size="sm" withPadding>
                        {!card.supported && <PackageExtractionDiagnostics extraction={card.artifactPlan?.packageExtraction} />}
                        {card.unavailableReasons.map((reason, index) => (
                            <List.Item key={index}>{reason}</List.Item>
                        ))}
                    </List>
                </>
            )}
            <div id={contentId} hidden={!opened}>
                <Text size="sm" mt="xs">{card.purpose}</Text>
                <Text size="sm" c="dimmed" mt={4}>{card.destination}</Text>

                {card.kind === "outcomeLibrary" && (
                    <div>
                        <TextInput
                            mt="sm"
                            label="Mode"
                            description={`Leave blank to generate the current default mode (${defaultModeName}).`}
                            value={outcomeLibraryGenerationOptions.mode}
                            onChange={(event) =>
                                onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, mode: event.currentTarget.value})
                            }
                        />
                        <Text size="sm" mt="sm" fw={600}>Generation strategy</Text>
                        <Text size="xs" c="dimmed">Default follows the supported safe policy. Exact enumerates every combination. Sampled always takes a repeatable sample. Exact until cap stays exact below the limit and samples only above it.</Text>
                        <Group gap="xs" mt={4}>
                            {(["default", "exact", "sampled", "capped"] as const).map((generation) => (
                                <Button key={generation} id={`outcome-library-generation-${generation}`} size="xs" variant={outcomeLibraryGenerationOptions.generation === generation ? "filled" : "default"} onClick={() => onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, generation})}>
                                    {generationStrategyLabel(generation)}
                                </Button>
                            ))}
                        </Group>
                        {(outcomeLibraryGenerationOptions.generation === "sampled" || outcomeLibraryGenerationOptions.generation === "capped") && (
                            <TextInput
                                mt="sm"
                                label="Sample size"
                                description="Number of deterministic reel-stop draws to include."
                                inputMode="numeric"
                                value={outcomeLibraryGenerationOptions.sampleSize}
                                onChange={(event) =>
                                    onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, sampleSize: event.currentTarget.value})
                                }
                            />
                        )}
                        <AdvancedDisclosure label="Advanced generation controls">
                            <Group align="start" grow>
                                <TextInput
                                    label="Output destination"
                                    description="Project-relative bundle directory; existing modes are preserved safely."
                                    value={outcomeLibraryGenerationOptions.outDir}
                                    onChange={(event) => onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, outDir: event.currentTarget.value})}
                                />
                                <TextInput
                                    label="Library identity"
                                    description="Optional stable library ID; blank uses the game and mode."
                                    value={outcomeLibraryGenerationOptions.libraryId}
                                    onChange={(event) => onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, libraryId: event.currentTarget.value})}
                                />
                            </Group>
                            <Group align="start" grow mt="sm">
                                <TextInput
                                    label="Stake"
                                    description="Optional positive stake recorded on generated outcomes."
                                    inputMode="decimal"
                                    value={outcomeLibraryGenerationOptions.stake}
                                    onChange={(event) => onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, stake: event.currentTarget.value})}
                                />
                                <TextInput
                                    label="Configuration identity"
                                    description="Optional loaded configuration identity to verify; it never overrides loaded origin."
                                    value={outcomeLibraryGenerationOptions.configHash}
                                    onChange={(event) => onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, configHash: event.currentTarget.value})}
                                />
                            </Group>
                            <TextInput
                                mt="sm"
                                label="Max outcome space size"
                                description="Raise only when the complete library is practical to generate and store."
                                inputMode="numeric"
                                value={outcomeLibraryGenerationOptions.maxOutcomeSpaceSize}
                                onChange={(event) => onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, maxOutcomeSpaceSize: event.currentTarget.value})}
                            />
                            {(outcomeLibraryGenerationOptions.generation === "sampled" || outcomeLibraryGenerationOptions.generation === "capped") && (
                                <TextInput
                                    mt="sm"
                                    label="Coverage seed"
                                    description="Saved with the generated library so this sample can be reproduced."
                                    value={outcomeLibraryGenerationOptions.seed}
                                    onChange={(event) => onOutcomeLibraryGenerationOptionsChange({...outcomeLibraryGenerationOptions, seed: event.currentTarget.value})}
                                />
                            )}
                        </AdvancedDisclosure>
                        <Text size="sm" mt="sm" fw={600}>Generation check</Text>
                        <div
                            data-pokie-lifecycle-preflight={OUTCOME_LIBRARY_TRANSACTION.formId}
                            data-pokie-lifecycle-preflight-control={OUTCOME_LIBRARY_TRANSACTION.controlId}
                            data-pokie-lifecycle-preflight-status={outcomeLibraryPreflight.status}
                        >
                            {outcomeLibraryPreflight.status === "loading" && <Text size="sm" c="dimmed">Checking outcome space and generation plan…</Text>}
                            {outcomeLibraryPreflight.status === "error" && (
                                <>
                                    <Text size="sm" c="red">{outcomeLibraryPreflight.result === undefined ? outcomeLibraryPreflight.message ?? "Check could not be prepared." : describePreflightError(outcomeLibraryPreflight.result)} Refresh the check after resolving this issue.</Text>
                                    {outcomeLibraryPreflight.result !== undefined && <AdvancedDisclosure label="Check diagnostic"><Text size="sm">{outcomeLibraryPreflight.result.error}</Text></AdvancedDisclosure>}
                                </>
                            )}
                            {outcomeLibraryPreflight.status === "ok" && (
                                <Text size="sm" c={outcomeLibraryPreflight.result.requiresBounded ? "orange" : "dimmed"}>
                                    {outcomeLibraryPreflight.result.strategy === "exact" ? "Exact enumeration" : "Bounded coverage"}: {String(outcomeLibraryPreflight.result.totalOutcomeSpaceSize)} raw combinations; expected work {String(outcomeLibraryPreflight.result.expectedRawWork)}.
                                    {outcomeLibraryPreflight.result.warnings.map((warning) => ` ${warning}`).join("")}
                                </Text>
                            )}
                            {outcomeLibraryPreflight.status === "ok" && operationalEstimates !== undefined && (
                                <Text size="xs" c="dimmed">
                                    {estimateFields.length === 0
                                        ? "No measured size or duration estimate is available for this run; progress and cancellation remain available."
                                        : `Estimates: ${estimateFields.map(([label, value]) => `${label} ${value}`).join("; ")}.`}
                                </Text>
                            )}
                            {outcomeLibraryPreflight.status === "ok" && outcomeLibraryPreflight.result.requiresBounded && outcomeLibraryGenerationOptions.generation !== "sampled" && outcomeLibraryGenerationOptions.generation !== "capped" && (
                                <Text size="sm" c="orange">Choose sampled or exact-until-cap coverage with a sample size and seed, or raise the exact limit before generating.</Text>
                            )}
                        </div>
                        <Button
                            size="xs"
                            mt="sm"
                            onClick={onGenerateOutcomeLibrary}
                            id={OUTCOME_LIBRARY_TRANSACTION.controlId}
                            data-pokie-lifecycle="operation"
                            data-pokie-transaction-state="editable-submission"
                            data-pokie-lifecycle-operation={OUTCOME_LIBRARY_TRANSACTION.operation}
                            loading={outcomeLibraryPending}
                            disabled={outcomeLibraryDisabled}
                            title={outcomeLibraryDisabled ? outcomeLibraryDisabledReason : undefined}
                        >
                            Generate {outcomeLibraryGenerationOptions.generation === "default" ? "exact" : outcomeLibraryGenerationOptions.generation} outcome table ({outcomeLibraryGenerationOptions.mode.trim() || defaultModeName})
                        </Button>
                        {outcomeLibraryRun.status === "starting" && <LoadingState label="Submitting outcome table generation…" />}
                        {outcomeLibraryRun.status === "running" && (
                            outcomeLibraryRun.job.durableProgress !== undefined
                                ? <JobProgressCard job={toDurableOutcomeLibraryJob(outcomeLibraryRun.job)} onCancel={onCancelOutcomeLibrary} />
                                : <>
                                    <LoadingState label={describeOutcomeLibraryLifecycle(outcomeLibraryRun.job)} />
                                    {outcomeLibraryRun.job.status !== "cancelling" && !outcomeLibraryRun.job.cancellationRequested &&
                                        <Button size="xs" color="red" variant="light" mt="xs" onClick={onCancelOutcomeLibrary}>Cancel generation</Button>}
                                </>
                        )}
                        {outcomeLibraryRun.status === "error" && (
                            <div
                                {...(outcomeLibraryRun.jobId === undefined ? {} : {
                                    "data-pokie-lifecycle-result": OUTCOME_LIBRARY_TRANSACTION.formId,
                                    "data-pokie-lifecycle-result-operation": OUTCOME_LIBRARY_TRANSACTION.operation,
                                    "data-pokie-lifecycle-result-control": OUTCOME_LIBRARY_TRANSACTION.controlId,
                                    "data-pokie-lifecycle-result-state": "editable-submission",
                                    "data-pokie-lifecycle-result-job": outcomeLibraryRun.jobId,
                                    "data-pokie-lifecycle-result-durable-job": outcomeLibraryRun.jobId,
                                    "data-pokie-lifecycle-result-durable-status": outcomeLibraryRun.durableStatus ?? "unobserved",
                                    "data-pokie-lifecycle-result-receipt": outcomeLibraryRun.durableStatus === "failed" || outcomeLibraryRun.durableStatus === "cancelled" || outcomeLibraryRun.durableStatus === "recovery-required" ? OUTCOME_LIBRARY_TRANSACTION.terminalReceipt : "poll-failure",
                                    "data-pokie-lifecycle-terminal": outcomeLibraryRun.durableStatus ?? "poll-failure",
                                    ...(outcomeLibraryRun.result === undefined ? {} : {"data-pokie-lifecycle-result-outcome": outcomeLibraryRun.result.status}),
                                    ...(outcomeLibraryRun.browserRequestId === undefined ? {} : {"data-pokie-lifecycle-result-request-id": outcomeLibraryRun.browserRequestId}),
                                    ...(outcomeLibraryRun.progressSnapshots === undefined ? {} : {"data-pokie-lifecycle-result-progress-snapshots": String(outcomeLibraryRun.progressSnapshots.length)}),
                                    ...(outcomeLibraryRun.pollHttpStatus === undefined ? {} : {"data-pokie-lifecycle-poll-http-status": String(outcomeLibraryRun.pollHttpStatus)}),
                                })}
                            >
                                {recoveryRequest !== undefined && outcomeLibraryRun.recovery?.action !== "resume" && (
                                    <Alert color="blue" variant="light" title="Settings restored from the interrupted run" mb="xs">
                                        <Text size="sm">
                                            Review the generation settings below, then start a fresh run. The interrupted
                                            attempt did not publish a table.
                                        </Text>
                                    </Alert>
                                )}
                                <ErrorState message={outcomeLibraryRun.message} />
                                {outcomeLibraryRun.diagnostic !== undefined && <AdvancedDisclosure label="Generation diagnostic"><Text size="sm">{outcomeLibraryRun.diagnostic}</Text></AdvancedDisclosure>}
                                {outcomeLibraryRun.recovery?.action === "resume" && outcomeLibraryRun.jobId !== undefined && onFeatureOutcomeLibraryRecoveryAction !== undefined && (
                                    <Button size="xs" variant="light" mt="xs" onClick={() => onFeatureOutcomeLibraryRecoveryAction(outcomeLibraryRun.jobId!)}>
                                        Resume
                                    </Button>
                                )}
                                {outcomeLibraryRun.recovery?.action !== "resume" && recoveryRequest !== undefined && (
                                    <Button
                                        size="xs"
                                        variant="light"
                                        mt="xs"
                                        onClick={onGenerateOutcomeLibrary}
                                        loading={outcomeLibraryPending}
                                        disabled={outcomeLibraryDisabled}
                                        title={outcomeLibraryDisabled ? outcomeLibraryDisabledReason : undefined}
                                    >
                                        Retry generation with restored settings
                                    </Button>
                                )}
                                {outcomeLibraryRun.recovery?.action !== "resume" && recoveryRequest === undefined && outcomeLibraryRun.jobId !== undefined && onFeatureOutcomeLibraryRecoveryAction !== undefined && (
                                    <Button size="xs" variant="light" mt="xs" onClick={() => onFeatureOutcomeLibraryRecoveryAction(outcomeLibraryRun.jobId!)}>
                                        Restore generation settings
                                    </Button>
                                )}
                                <PlannerSummary plan={outcomeLibraryRun.plan} />
                            </div>
                        )}
                        {outcomeLibraryRun.status === "ok" && (
                            <div role="status" aria-live="polite" tabIndex={-1} data-pokie-lifecycle-result={OUTCOME_LIBRARY_TRANSACTION.formId} data-pokie-lifecycle-result-operation={OUTCOME_LIBRARY_TRANSACTION.operation} data-pokie-lifecycle-result-control={OUTCOME_LIBRARY_TRANSACTION.controlId} data-pokie-lifecycle-result-state="editable-submission" data-pokie-lifecycle-result-job={outcomeLibraryRun.jobId} data-pokie-lifecycle-result-receipt={OUTCOME_LIBRARY_TRANSACTION.terminalReceipt} data-pokie-lifecycle-result-durable-job={outcomeLibraryRun.jobId} data-pokie-lifecycle-result-durable-status="completed" data-pokie-lifecycle-terminal="completed" data-pokie-lifecycle-result-request-id={outcomeLibraryRun.browserRequestId} data-pokie-lifecycle-result-progress-snapshots={String(outcomeLibraryRun.progressSnapshots.length)}>
                                <Text size="sm" mt={4}>
                                    Generated {outcomeLibraryRun.result.mode.outcomeCount.toLocaleString()} outcomes for mode &quot;
                                    {outcomeLibraryRun.result.mode.modeName}&quot; using {outcomeLibraryRun.result.generator.strategy}
                                    {outcomeLibraryRun.result.generator.strategy === "capped-coverage"
                                        ? ` (${(outcomeLibraryRun.result.coverage * 100).toFixed(4)}% of the raw space)`
                                        : ""}
                                    {" "}({outcomeLibraryRun.result.generator.strategy === "exact" ? "paid-spin exact RTP" : "RTP"}{" "}
                                    {(outcomeLibraryRun.result.mode.rtp * 100).toFixed(2)}%) into{" "}
                                    {outcomeLibraryRun.result.libraryDir}.
                                </Text>
                                {outcomeLibraryRun.result.generator.strategy === "exact" && (
                                    <Text size="xs" c="dimmed" mt={4}>
                                        Exact generation enumerates paid entry spins. This table does not contain later feature payouts — for example free-game wins. Overview derives exact total RTP when the design uses supported additive free games, as well as showing the paid-spin table; Simulation remains the way to estimate whole-round hit frequency, volatility and maximum win.
                                    </Text>
                                )}
                                {(outcomeLibraryFreshness.status === "stale" || outcomeLibraryFreshness.status === "wrong") && (
                                    <Alert color="yellow" variant="light" title={outcomeLibraryFreshness.status === "stale" ? "Outcome table is stale" : "Outcome table belongs to another game"} mt="xs">
                                        <Text size="sm">{outcomeLibraryFreshness.reason}</Text>
                                    </Alert>
                                )}
                                <Text size="xs" c="dimmed">Final size: {outcomeLibraryRun.result.byteSize === undefined ? "unknown" : `${outcomeLibraryRun.result.byteSize.toLocaleString()} bytes`}
                                    {outcomeLibraryRun.durationMs === undefined ? "" : ` · Duration: ${outcomeLibraryRun.durationMs}ms`}.</Text>
                                <QuickActions>
                                    <Button
                                        data-pokie-lifecycle-artifact={OUTCOME_LIBRARY_TRANSACTION.artifact}
                                        data-pokie-lifecycle-artifact-output={outcomeLibraryRun.result.resolvedBundleDir}
                                        size="xs"
                                        variant="default"
                                        title="Open the outcome table as a project. If other Studio work is running, Studio asks before stopping it."
                                        onClick={() => onInspectOutcomeLibrary(outcomeLibraryRun.result.resolvedBundleDir)}
                                    >
                                        Inspect library
                                    </Button>
                                    {outputActionsUnavailable ? (
                                        <>
                                            <Button size="xs" variant="default" onClick={() => onCopyPath(outcomeLibraryRun.result.resolvedBundleDir)}>Copy path</Button>
                                            <Text size="xs" c="dimmed">Use Copy path to open the library folder in your file manager; Inspect library opens it inside Studio.</Text>
                                        </>
                                    ) : <>
                                        <Button size="xs" variant="default" onClick={() => onOpenFolder(outcomeLibraryRun.result.resolvedBundleDir)}>Open output folder</Button>
                                        <Button size="xs" variant="default" onClick={() => onRevealOutput(outcomeLibraryRun.result.resolvedBundleDir)}>Reveal output</Button>
                                    </>}
                                    {outcomeLibraryRun.result.warnings.map((warning) => <Text size="xs" c="orange" key={`${warning.code}:${warning.message}`}>{warning.message}</Text>)}
                                    <AdvancedDisclosure label="Inspect completed library">
                                        <Text size="xs">Hash: {outcomeLibraryRun.result.mode.hash}. Library: {outcomeLibraryRun.result.mode.libraryId}. Total weight: {outcomeLibraryRun.result.mode.totalWeight.toLocaleString()}.</Text>
                                        <Text size="xs">Coverage: {outcomeLibraryRun.result.generator.strategy}; raw work {String(outcomeLibraryRun.result.generator.sampledRawCount)} / {String(outcomeLibraryRun.result.generator.totalOutcomeSpaceSize)}.</Text>
                                        <Text size="xs">Selector: {describeCompletedOutcomeLibrarySelector(outcomeLibraryRun.result.selector)}. Files: {outcomeLibraryRun.result.files.join(", ")}.</Text>
                                    </AdvancedDisclosure>
                                </QuickActions>
                                <PlannerSummary plan={outcomeLibraryRun.result.plan} />
                            </div>
                        )}
                        {outcomeLibraryRun.status === "cancelled" && (
                            <>
                                <Text size="sm" c="orange" mt="sm">
                                    Generation was cancelled at {outcomeLibraryRun.result.processedRawIndex} / {outcomeLibraryRun.result.progressTotal}. No incomplete library was published. {outcomeLibraryRun.result.checkpoint === undefined
                                        ? "Bounded coverage has no exact checkpoint; retry the same request to start a fresh deterministic sample."
                                        : "The exact checkpoint is saved safely; resume while the displayed source and configuration remain unchanged."}
                                </Text>
                                {outcomeLibraryRun.result.checkpoint !== undefined && <Button size="xs" variant="light" mt="xs" onClick={onResumeOutcomeLibrary}>Resume exact generation</Button>}
                                <PlannerSummary plan={outcomeLibraryRun.result.plan} />
                            </>
                        )}
                    </div>
                )}

                {card.kind === "buildArtifact" && card.artifactTarget && card.supported && (
                    <>
                        <fieldset disabled={artifactBuildRun.status === "running"} style={{border: 0, margin: 0, padding: 0}}>
                            <PathInput
                                label={isFileArtifactTarget(card.artifactTarget) ? "Output file (optional)" : "Output directory (optional)"}
                                description={`${isFileArtifactTarget(card.artifactTarget) ? "Use a new file name." : "Use a new or empty folder."} Existing files will not be overwritten. Choose with Browse or type a path on this computer. Leave blank to use the shown default.`}
                                kind={isFileArtifactTarget(card.artifactTarget) ? "file" : "directory"}
                                pathPurpose="destination"
                                filePickerMode={isFileArtifactTarget(card.artifactTarget) ? "save" : "open"}
                                fileFilters={artifactFileFilters(card.artifactTarget)}
                                browseTitle={artifactDestinationTitle(card.artifactTarget)}
                                browseId={`artifact-${card.artifactTarget}-destination`}
                                // This belongs to the editable control, not PathInput's
                                // layout wrapper. The packed browser collector reads the
                                // rendered input before it can enable Build, so keeping
                                // the contract on the actual form field prevents a
                                // route-level adapter from claiming a configured build.
                                id={card.artifactTarget === "parWorkbook" ? "artifact-build-destination" : undefined}
                                attributes={card.artifactTarget === "parWorkbook" ? {input: {
                                    "data-pokie-lifecycle-field": "artifact-build-destination",
                                }} : undefined}
                                value={artifactDestination}
                                error={artifactPreview.status === "conflict" ? "Choose a new or empty destination; existing files will not be overwritten." : undefined}
                                onChange={(event) => onArtifactDestinationChange(card.artifactTarget!, event.currentTarget.value)}
                                onPathSelected={(destination) => onArtifactDestinationChange(card.artifactTarget!, destination)}
                            />
                        </fieldset>
                        {artifactPreview.status === "loading" && (
                            <Text size="sm" c="dimmed" mt={4}>
                                Checking destination…
                            </Text>
                        )}
                        {(artifactPreview.status === "ok" || artifactPreview.status === "conflict") && (
                            <div style={{marginTop: "0.5rem"}}>
                                <Text size="sm" fw={600} c={destinationStatusColor}>
                                    {destinationStatusText}
                                </Text>
                                <Text size="sm" style={{overflowWrap: "anywhere"}}>Saves to: {artifactPreview.result.destination}</Text>
                                <AdvancedDisclosure label="Build plan and origin">
                                    <Text size="sm">Target: {card.label}</Text>
                                    <Text size="sm">Selected destination: {artifactDestination.trim() || "Default destination"}</Text>
                                    <Text size="sm">Destination kind: {artifactPreview.result.destinationKind}</Text>
                                    {"stakePreflight" in artifactPreview.result && artifactPreview.result.stakePreflight !== undefined && (
                                        <Text size="sm" c="dimmed">
                                            Stake route: {describeStakeRoute(artifactPreview.result.stakePreflight.route)}.
                                            {artifactPreview.result.stakePreflight.selectedPrerequisiteLocation !== undefined && ` Selected prerequisite: ${artifactPreview.result.stakePreflight.selectedPrerequisiteLocation}.`}
                                            {` Estimated Stake items: ${artifactPreview.result.stakePreflight.estimatedItemCount ?? "unavailable"}`}
                                            {artifactPreview.result.stakePreflight.estimatedBytes !== undefined ? `, ${artifactPreview.result.stakePreflight.estimatedBytes} bytes` : ""}.
                                            {artifactPreview.result.stakePreflight.unavailableMetrics?.length ? ` ${artifactPreview.result.stakePreflight.unavailableMetrics.join(" ")}` : ""}
                                        </Text>
                                    )}
                                    {artifactPreview.result.plan !== undefined && (
                                        <>
                                            <Text size="sm">Plan: {artifactPreview.result.plan.steps.map((step) => `${step.choice} ${step.kind}`).join(" → ") || "No executable steps"}</Text>
                                            {artifactPreview.result.plan.steps.map((step, index) => (
                                                <Text key={`${step.kind}-${index}`} size="sm" c="dimmed">
                                                    {step.choice === "reuse" ? "Reused" : "Durable/generated"} {step.output.kind}{step.output.canonicalLocation ? `: ${step.output.canonicalLocation}` : ""}
                                                </Text>
                                            ))}
                                            {artifactPreview.result.plan.steps.some((step) => step.kind === "importParWorkbook") && (
                                                <Text size="sm" c="dimmed">PAR support is checked against the import details and file hashes.</Text>
                                            )}
                                        </>
                                    )}
                                </AdvancedDisclosure>
                                {"stakePreflight" in artifactPreview.result && artifactPreview.result.stakePreflight !== undefined && (
                                    <>
                                        {artifactPreview.result.stakePreflight.complexityWarning !== undefined && <Text size="sm" c="orange">{artifactPreview.result.stakePreflight.complexityWarning}</Text>}
                                        {artifactPreview.result.stakePreflight.warnings.map((warning, index) => <Text key={index} size="sm" c="orange">{warning}</Text>)}
                                    </>
                                )}
                                {card.artifactTarget === "blueprint" && artifactPreview.result.plan?.packageExtraction && (
                                    <Text size="sm">Conversion details: {artifactPreview.result.destination}.conversion-evidence.json. Preview publishes no files; Save game design explicitly creates a separate editable project.</Text>
                                )}
                                {artifactPreview.result.plan?.packageExtraction && artifactPreview.result.plan.source.configurationProvenance?.inputBindingHash && <Text size="sm">Source link: {artifactPreview.result.plan.source.configurationProvenance.inputBindingHash}</Text>}
                                <PackageExtractionDiagnostics extraction={artifactPreview.result.plan?.packageExtraction} />
                                <ParConversionDiagnostics report={artifactPreview.result.plan?.parConversion} />
                                {artifactPreview.result.plan?.preflight.losses.map((loss, index) => <Text key={index} size="sm" c="orange">Data boundary: {loss}</Text>)}
                                {artifactPreview.result.plan?.steps.filter((step) => step.kind === "importParWorkbook").flatMap((step) => step.losses ?? []).map((loss, index) => <Text key={index} size="sm" c="orange">PAR import boundary: {loss}</Text>)}
                                {artifactPreview.status === "conflict" && (
                                    <div>
                                        {existingBuildJobLookup === "loading" && (
                                            <Text size="sm" c="dimmed" mb="sm">Checking the existing file&apos;s build record…</Text>
                                        )}
                                        {existingDownloadJobId !== undefined && existingOutputFreshness?.status === "stale" && (
                                            <Alert color="yellow" variant="light" title="This output is from an earlier design" mb="sm">
                                                <Text size="sm">{existingOutputFreshness.reason}</Text>
                                                <Text size="sm" mt={4}>
                                                    Downloading the old copy is still allowed, but do not use its RTP for the current design. Build a current copy to compare the new math.
                                                </Text>
                                            </Alert>
                                        )}
                                        {existingDownloadJobId !== undefined && existingOutputFreshness?.status === "unknown" && (
                                            <Alert color="gray" variant="light" title="Studio cannot verify this file's design version" mb="sm">
                                                <Text size="sm">{existingOutputFreshness.reason}</Text>
                                                <Text size="sm" mt={4}>Build a current copy before sending this file for math review.</Text>
                                            </Alert>
                                        )}
                                        {existingBuildJobLookup === "done" && existingDownloadJobId === undefined && (
                                            <Alert
                                                color="gray"
                                                variant="light"
                                                title={artifactPreview.result.destinationKind === "file" ? "Existing file, no build record" : "Existing output, no build record"}
                                                mb="sm"
                                            >
                                                <Text size="sm">
                                                    {artifactPreview.result.destinationKind === "file"
                                                        ? "This destination already contains a file, but Studio could not find its build record. Choose a new destination to build a current copy without touching the existing file."
                                                        : "This folder already contains files, but Studio could not find their build record. Choose a new or empty folder to build a current copy without touching the existing files."}
                                                </Text>
                                            </Alert>
                                        )}
                                        <ErrorState
                                            message={artifactPreview.result.destinationKind === "file"
                                                ? "An output already exists at this destination. Choose a new destination; Build will not overwrite it."
                                                : "This folder already contains files. Choose a new or empty folder; Build will not overwrite them."}
                                        />
                                        <Text className="studio-technical-text" size="sm" mt={4}>
                                            Existing output: {artifactPreview.result.destination}
                                        </Text>
                                        <QuickActions>
                                            <Button size="xs" variant="default" title="Keep the existing output and choose a new timestamped destination. Build writes the copy." onClick={() => onArtifactDestinationChange(card.artifactTarget!, versionedDestination(artifactPreview.result.destination, artifactPreview.result.destinationKind))}>
                                                {existingDownloadJobId !== undefined && existingOutputFreshness?.status === "current" ? "Choose new-copy path" : "Choose current-copy path"}
                                            </Button>
                                            <Button size="xs" variant="default" onClick={() => onCopyPath(artifactPreview.result.destination)}>
                                                Copy path
                                            </Button>
                                            {existingDownloadJobId !== undefined && artifactPreview.result.destinationKind === "file" && (
                                                <Anchor size="xs" href={buildArtifactBuildDownloadUrl(existingDownloadJobId)} download>
                                                    {existingOutputFreshness?.status === "stale" ? `Download old ${card.label}` : `Download ${card.label}`}
                                                </Anchor>
                                            )}
                                            {!outputActionsUnavailable && (
                                                <Button
                                                    size="xs"
                                                    variant="default"
                                                    onClick={() => artifactPreview.result.destinationKind === "directory"
                                                        ? onOpenFolder(artifactPreview.result.destination)
                                                        : onRevealOutput(artifactPreview.result.destination)}
                                                >
                                                    {artifactPreview.result.destinationKind === "directory" ? "Open output folder" : "Reveal file"}
                                                </Button>
                                            )}
                                        </QuickActions>
                                        {versionedConflictDestination !== undefined && (
                                            <Text size="xs" c="dimmed" mt={4}>
                                                New-copy destination: <span className="studio-technical-text">{versionedConflictDestination}</span>. Choose Build to write it; nothing is written by changing the path alone.
                                            </Text>
                                        )}
                                        {existingDownloadJobId !== undefined && (
                                            <Text size="xs" c="dimmed" mt={4}>
                                                {existingOutputFreshness?.status === "current"
                                                    ? "This file matches the current saved design. Download serves that exact copy."
                                                    : "Download serves the existing copy. The current design is not rebuilt until you choose Build current copy."}
                                            </Text>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                        {(artifactPreview.status === "unsupported" || artifactPreview.status === "error") && (
                            <>
                                <ErrorState message={artifactPreview.message} />
                                {artifactPreview.status === "unsupported" && <PackageExtractionDiagnostics extraction={artifactPreview.plan.packageExtraction} />}
                                {artifactPreview.status === "unsupported" && (
                                    <Text size="sm" c="dimmed" mt={4}>
                                        Planner diagnostic: {artifactPreview.plan.diagnostic?.message ?? (artifactPreview.plan.status === "planned" ? "The conversion route is supported; the concrete source still must pass validation." : "No executable conversion steps.")}
                                    </Text>
                                )}
                            </>
                        )}
                        {/* The PAR workbook is the public round-trip/build proof.
                            Other cards retain their own operation identity so a
                            collector cannot accidentally activate a disabled
                            sibling card and call it the PAR workflow. */}
                        <Button
                            id={`artifact-build-${card.artifactTarget}`}
                            data-pokie-lifecycle="operation"
                            data-pokie-transaction-state="editable-submission"
                            data-pokie-lifecycle-operation={card.artifactTarget === "parWorkbook" ? "artifact-build" : `artifact-build-${card.artifactTarget}`}
                            size="xs"
                            mt="sm"
                            onClick={() => onBuildArtifact(card.artifactTarget!)}
                            loading={artifactBuildRun.status === "running"}
                            disabled={!canBuildArtifact}
                            title={!canBuildArtifact ? artifactBuildDisabledReason : undefined}
                        >
                            {artifactBuildLabel}
                        </Button>
                        {artifactBuildRun.status === "running" && (
                            <Button size="xs" mt="sm" ml="xs" color="red" variant="light" disabled={artifactBuildRun.cancellationRequested} onClick={() => onCancelArtifactBuild(card.artifactTarget!)}>
                                Cancel
                            </Button>
                        )}
                        {(artifactBuildRun.status === "running" || artifactBuildRun.status === "ok") && artifactBuildRun.progress?.preflight !== undefined && (
                            <Text size="sm" c="dimmed" mt={4}>
                                {`Check: ${artifactBuildRun.progress.preflight.estimatedItemCount ?? "item count unavailable"} estimated item(s)` +
                                    `${artifactBuildRun.progress.preflight.estimatedBytes !== undefined ? `, ${artifactBuildRun.progress.preflight.estimatedBytes} estimated bytes` : ""}` +
                                    `${artifactBuildRun.progress.preflight.complexityWarning ? `. Warning: ${artifactBuildRun.progress.preflight.complexityWarning}` : ""}`}
                                {artifactBuildRun.status === "running" && artifactBuildRun.progress.status !== "preflight" && (
                                    <>
                                        <br />
                                        {`Building output${artifactBuildRun.progress.message ? `: ${artifactBuildRun.progress.message}` : ""}` +
                                            `${artifactBuildRun.progress.completed !== undefined ? ` (${artifactBuildRun.progress.completed}${artifactBuildRun.progress.total !== undefined ? `/${artifactBuildRun.progress.total}` : ""}${artifactBuildRun.progress.unit === undefined ? "" : ` ${artifactBuildRun.progress.unit}`})` : ""}`}
                                    </>
                                )}
                                {artifactBuildRun.status === "running" && artifactBuildRun.cancellationRequested ? " Cancellation requested…" : ""}
                            </Text>
                        )}
                        {artifactBuildRun.status === "running" && artifactBuildRun.progress?.preflight === undefined && (
                            <Text size="sm" c="dimmed" mt={4}>
                                {artifactBuildRun.progress?.status !== "preflight" &&
                                    (`${artifactBuildRun.jobId ? "Building output" : "Starting build"}${artifactBuildRun.progress?.message ? `: ${artifactBuildRun.progress.message}` : ""}` +
                                        `${artifactBuildRun.progress?.completed !== undefined ? ` (${artifactBuildRun.progress.completed}${artifactBuildRun.progress.total !== undefined ? `/${artifactBuildRun.progress.total}` : ""}${artifactBuildRun.progress.unit === undefined ? "" : ` ${artifactBuildRun.progress.unit}`})` : ""}`)}
                                {artifactBuildRun.cancellationRequested ? " Cancellation requested…" : ""}
                            </Text>
                        )}
                        {artifactBuildRun.status === "cancelled" && (
                            <Text size="sm" c="dimmed" mt={4}>
                                Build cancelled. No incomplete output was published.
                            </Text>
                        )}
                        {artifactBuildRun.status === "error" && <ErrorState message={artifactBuildRun.message} />}
                        {artifactBuildRun.status === "ok" && (
                            <div
                                className="studio-operation-result"
                                role="status"
                                aria-live="polite"
                                tabIndex={-1}
                                data-pokie-lifecycle-result="artifact-build"
                                data-pokie-lifecycle-result-control={`artifact-build-${card.artifactTarget}`}
                                data-pokie-lifecycle-result-state="editable-submission"
                                // These values are rendered from the terminal job
                                // record that this card polled. They keep a visible
                                // PAR result tied to its own activation, rather
                                // than merely proving that some artifact card has
                                // completed on this screen.
                                data-pokie-lifecycle-result-job={artifactBuildRun.jobId}
                                data-pokie-lifecycle-result-target={artifactBuildRun.result.target}
                                data-pokie-lifecycle-result-output={artifactBuildRun.result.outputPath}
                                data-pokie-lifecycle-terminal="completed"
                            >
                                <Text size="sm" fw={600}>Build completed</Text>
                                <Text className="studio-technical-text" size="sm" mt={4}>
                                    Built to {artifactBuildRun.result.outputPath}.
                                    {artifactBuildRun.result.importedBlueprintPath !== undefined && ` Imported game design: ${artifactBuildRun.result.importedBlueprintPath}.`}
                                    {artifactBuildRun.result.conversionEvidencePath !== undefined && ` Conversion details: ${artifactBuildRun.result.conversionEvidencePath}.`}
                                </Text>
                                <ParConversionDiagnostics report={artifactBuildRun.result.parConversion ?? artifactBuildRun.result.plan?.parConversion} />
                                {artifactBuildRun.result.plan?.packageExtraction && <Text size="sm" c="dimmed">Extraction records this original publication. Later game-design edits keep it as historical origin.</Text>}
                                {artifactBuildRun.result.plan !== undefined && (
                                    <AdvancedDisclosure label="build steps">
                                        <Text size="sm" c="dimmed" mt={4}>
                                            Executed plan: {artifactBuildRun.result.plan.steps.map((step) => `${step.choice} ${step.kind}`).join(" → ") || "No executable steps"}.
                                        </Text>
                                    </AdvancedDisclosure>
                                )}
                                {artifactBuildRun.result.stakeManifest !== undefined && (
                                    <Text size="sm" c="dimmed" mt={4}>
                                        Stake package info: {artifactBuildRun.result.stakeManifest.modes.map((mode) => `${mode.name} (cost ${mode.cost})`).join(", ") || "no modes"}. Files: {artifactBuildRun.result.stakeFiles?.join(", ") || "none"}.
                                    </Text>
                                )}
                                {artifactBuildRun.result.stakePrerequisiteProvenance !== undefined && (
                                    <Text size="sm" c="dimmed" mt={4}>
                                        Stake prerequisite: {artifactBuildRun.result.stakePrerequisiteProvenance.route} ({artifactBuildRun.result.stakePrerequisiteProvenance.disposition}).
                                        {artifactBuildRun.result.stakePrerequisiteProvenance.selectedPrerequisiteLocation !== undefined && ` Location: ${artifactBuildRun.result.stakePrerequisiteProvenance.selectedPrerequisiteLocation}.`}
                                        {artifactBuildRun.result.stakePrerequisiteProvenance.sourceGameId !== undefined && ` Source: ${artifactBuildRun.result.stakePrerequisiteProvenance.sourceGameId}@${artifactBuildRun.result.stakePrerequisiteProvenance.sourceGameVersion ?? "unknown"}.`}
                                        {artifactBuildRun.result.stakePrerequisiteProvenance.sourceConfigurationHash !== undefined && ` Configuration: ${artifactBuildRun.result.stakePrerequisiteProvenance.sourceConfigurationHash}.`}
                                        {artifactBuildRun.result.stakePrerequisiteProvenance.generationSemantics !== undefined && ` Generation: ${artifactBuildRun.result.stakePrerequisiteProvenance.generationSemantics}${artifactBuildRun.result.stakePrerequisiteProvenance.sampleCount !== undefined ? ` (${artifactBuildRun.result.stakePrerequisiteProvenance.sampleCount}, seed ${artifactBuildRun.result.stakePrerequisiteProvenance.sampleSeed ?? "none"})` : ""}.`}
                                        {artifactBuildRun.result.stakePrerequisiteProvenance.compatibilityPolicyVersion !== undefined && ` Policy: ${artifactBuildRun.result.stakePrerequisiteProvenance.compatibilityPolicyVersion}.`}
                                    </Text>
                                )}
                                {artifactBuildRun.result.preflight && (
                                    <Text size="sm" c="dimmed" mt={4}>
                                        Published {artifactBuildRun.result.preflight.estimatedItemCount ?? "the estimated"} item(s)
                                        {artifactBuildRun.result.preflight.estimatedBytes !== undefined
                                            ? ` (estimated ${artifactBuildRun.result.preflight.estimatedBytes} bytes)`
                                            : ""}
                                        {artifactBuildRun.result.preflight.complexityWarning ? ` — ${artifactBuildRun.result.preflight.complexityWarning}` : ""}
                                    </Text>
                                )}
                                <QuickActions>
                                    {artifactBuildRun.result.outputKind === "file" && (
                                        <Anchor
                                            size="xs"
                                            href={buildArtifactBuildDownloadUrl(artifactBuildRun.jobId)}
                                            download
                                        >
                                            Download {card.label}
                                        </Anchor>
                                    )}
                                    <Button
                                        data-pokie-lifecycle-artifact="artifact-build-output"
                                        data-pokie-lifecycle-artifact-target={artifactBuildRun.result.target}
                                        data-pokie-lifecycle-artifact-output={artifactBuildRun.result.outputPath}
                                        size="xs"
                                        variant="default"
                                        onClick={() => onOpenAsProject(artifactBuildRun.result)}
                                    >
                                        Open as Project
                                    </Button>
                                    <Button
                                        size="xs"
                                        variant="default"
                                        onClick={() => onAddToProjects(artifactBuildRun.result.outputPath)}
                                        disabled={addedToProjects}
                                        title={addedToProjects ? "This output is already in Your projects." : undefined}
                                    >
                                        {addedToProjects ? "Added to Projects" : "Add to Projects"}
                                    </Button>
                                    {outputActionsUnavailable ? (
                                        <>
                                            <Button size="xs" variant="default" onClick={() => onCopyPath(artifactBuildRun.result.outputPath)}>
                                                Copy path
                                            </Button>
                                            <Text size="xs" c="dimmed">Use Copy path to open the output in your file manager; Open as Project imports it into Studio.</Text>
                                        </>
                                    ) : (
                                        <Button
                                            size="xs"
                                            variant="default"
                                            onClick={() =>
                                                artifactBuildRun.result.outputKind === "directory"
                                                    ? onOpenFolder(artifactBuildRun.result.outputPath)
                                                    : onRevealOutput(artifactBuildRun.result.outputPath)
                                            }
                                        >
                                            {artifactBuildRun.result.outputKind === "directory" ? "Open output folder" : "Reveal file"}
                                        </Button>
                                    )}
                                </QuickActions>
                            </div>
                        )}
                    </>
                )}

                {card.kind === "remoteDeployment" && (
                    <>
                        <Button
                            size="xs"
                            mt="sm"
                            loading={isActiveTarget && deployment.runLoading}
                            disabled={card.deploymentTarget === undefined}
                            title={card.deploymentTarget === undefined ? "Register and select a deployment target before checking compatibility." : undefined}
                            onClick={() => {
                                if (card.deploymentTarget !== undefined) {
                                    deployment.run(false, card.deploymentTarget);
                                }
                            }}
                        >
                            Check compatibility
                        </Button>
                        {previewedOk && (
                            <Button
                                size="xs"
                                mt="xs"
                                ml="xs"
                                loading={isActiveTarget && deployment.runLoading}
                                disabled={card.deploymentTarget === undefined}
                                title={card.deploymentTarget === undefined ? "Register and select a deployment target before publishing." : undefined}
                                onClick={() => deployment.run(true, card.deploymentTarget)}
                            >
                                Publish
                            </Button>
                        )}
                        {isActiveTarget && deployment.runError && <ErrorState message={describeProjectActionError("The remote deployment", deployment.runError)} />}
                        {isActiveTarget && deployment.runResult && !deployment.runLoading && (
                            deployment.runResult.ok ? (
                                <>
                                    <Text size="sm" mt={4}>
                                        {deployment.runResult.publish
                                            ? `Published${deployment.runResult.delivered ? "." : " -- delivery could not be confirmed."}`
                                            : "Compatible -- ready to publish."}
                                    </Text>
                                    <PlannerSummary plan={deployment.runResult.plan} label="Deployment prerequisite plan" />
                                </>
                            ) : (
                                <>
                                    {deployment.runResult.error !== undefined && <ErrorState message={deployment.runResult.error} />}
                                    <PlannerSummary plan={deployment.runResult.plan} label="Deployment prerequisite plan" />
                                    <IssueList title="Build issues" issues={deployment.runResult.stages.flatMap((stage) => stage.issues)} />
                                </>
                            )
                        )}
                    </>
                )}

                <AdvancedDisclosure detail="technical information">
                    {card.prerequisites.length > 0 && (
                        <>
                            <Text size="sm" fw={600} mt={4}>
                                Prerequisites
                            </Text>
                            <List size="sm" withPadding>
                                {card.prerequisites.map((prerequisite, index) => (
                                    <List.Item key={index}>{prerequisite}</List.Item>
                                ))}
                            </List>
                        </>
                    )}
                    <Text size="sm">
                        <Text span fw={600}>
                            Technical destination:
                        </Text>{" "}
                        {card.technicalDestination}
                    </Text>
                    <Text size="sm">
                        <Text span fw={600}>
                            Adapter:
                        </Text>{" "}
                        {card.adapter} (v{card.version})
                    </Text>
                    <Text size="sm" mt={4}>
                        <Text span fw={600}>
                            Write / publish behavior:
                        </Text>{" "}
                        {card.writePublishBehavior}
                    </Text>
                    {(artifactPreview.status === "ok" || artifactPreview.status === "conflict") && (
                        <>
                            <Text size="sm" mt={4}>
                                <Text span fw={600}>
                                    Planned outputs:
                                </Text>{" "}
                                {artifactPreview.result.plannedOutputs.join("; ")}
                            </Text>
                            {artifactPreview.status === "conflict" && (
                                <Text size="sm" mt={4}>
                                    <Text span fw={600}>
                                        Preflight detail:
                                    </Text>{" "}
                                    {artifactPreview.result.message}
                                </Text>
                            )}
                        </>
                    )}
                    {card.capabilities.length > 0 && (
                        <>
                            <Text size="sm" fw={600} mt={4}>
                                Capabilities
                            </Text>
                            <List size="sm" withPadding>
                                {card.capabilities.map((capability, index) => (
                                    <List.Item key={index}>{capability}</List.Item>
                                ))}
                            </List>
                        </>
                    )}
                    {card.limits.length > 0 && (
                        <>
                            <Text size="sm" fw={600} mt={4}>
                                Limits
                            </Text>
                            <List size="sm" withPadding>
                                {card.limits.map((limit, index) => (
                                    <List.Item key={index}>{limit}</List.Item>
                                ))}
                            </List>
                        </>
                    )}
                    <Text size="sm" mt={4}>
                        <Text span fw={600}>
                            Compatibility:
                        </Text>{" "}
                        {card.compatibility}
                    </Text>
                </AdvancedDisclosure>
            </div>
        </div>
    );
}

function describeOutcomeLibraryLifecycle(job: StudioOutcomeLibraryGenerateJobView): string {
    const progress = job.progress === undefined ? undefined : `${job.progress.processedRawIndex} / ${job.progress.progressTotal} raw combinations`;
    const emitted = job.progress?.emittedOutcomes === undefined ? undefined : `${job.progress.emittedOutcomes} outcome record${job.progress.emittedOutcomes === "1" ? "" : "s"} evaluated`;
    switch (job.lifecycleStage) {
        case "finalization": return emitted === undefined ? "Finalizing generated outcomes…" : `Finalizing generated outcomes: ${emitted}…`;
        case "writing": return "Writing outcome table rows…";
        case "analyzing": return "Analyzing outcome table rows…";
        case "building-index": return "Building the native outcome-table index…";
        case "serialization": return "Serializing outcome table rows…";
        case "validation": return "Validating the complete outcome table…";
        case "publication": return "Publishing the validated outcome table…";
        case "generation": return progress === undefined ? "Generating an outcome table from this project's current build…" : `Generating outcome table: ${progress}…`;
        default: return progress === undefined ? "Preparing outcome table generation…" : `Generating outcome table: ${progress}…`;
    }
}

function toDurableOutcomeLibraryJob(job: StudioOutcomeLibraryGenerateJobView): StudioJobView {
    return {
        id: job.id,
        projectId: "outcome-library-project",
        operation: "Outcome table generation",
        request: {},
        conflictKey: "outcome-library",
        status: job.status,
        createdAt: job.createdAt ?? job.startedAt ?? Date.now(),
        ...(job.startedAt === undefined ? {} : {startedAt: job.startedAt}),
        ...(job.completedAt === undefined ? {} : {completedAt: job.completedAt}),
        ...(job.durationMs === undefined ? {} : {durationMs: job.durationMs}),
        ...(job.durableProgress === undefined ? {} : {progress: job.durableProgress}),
    };
}

function outcomeLibraryJobTimestamp(job: StudioOutcomeLibraryGenerateJobView): number {
    return job.completedAt ?? job.startedAt ?? job.createdAt ?? 0;
}

// The endpoint retains jobs across destinations and Studio restarts. Its
// storage order is not a user-facing ordering contract, so choose the newest
// record explicitly before allowing this feature card to own it.
function newestOutcomeLibraryJob(jobs: readonly StudioOutcomeLibraryGenerateJobView[]): StudioOutcomeLibraryGenerateJobView | undefined {
    return [...jobs].sort((left, right) =>
        outcomeLibraryJobTimestamp(right) - outcomeLibraryJobTimestamp(left) || right.id.localeCompare(left.id),
    )[0];
}

// The sole Studio Build/Export surface -- lists every applicable builder this project's own resolved
// capabilities offer (see describeExportDeployTargetCards's own doc comment), grouped by what it actually
// does, and runs it directly: outcome-library generation, Stake Engine Export, and every registered
// ExternalExportTarget each execute through this tab's own Run/Build/Check&Publish action, sharing one
// status/error convention (ErrorState + a plain-language result line), rather than navigating away into a
// separate legacy Stepper-driven workflow first. Deployment's own selection/run/registry state is owned by
// the shared useDeploymentManager hook (see DeploymentManager) -- ExportDeployTab drives it directly
// (deployment.run(publish, target)) instead of reconstructing a prerequisite selector from registry or
// session state. The server owns the selected deployment request and returns its planner terminal result.
// Every adapter card's own action always checks compatibility
// first (publish:false) and only offers "Publish" once that check comes back clean -- never a first-click
// auto-publish outside this machine. (The SDK's own
// local-json-example demo target -- the one case that could ever run straight to publish:true without a
// preview step -- is never described as a card at all here; see ExportDeployTargets.ts's own doc comment.)
export function ExportDeployTab({capabilities: _capabilities, deployment, recoveryRequest, onFeatureOwnedOutcomeLibraryJobChange, onFeatureOutcomeLibraryRecoveryAction}: {
    capabilities: readonly StudioProjectCapability[];
    deployment: DeploymentManager;
    recoveryRequest?: Readonly<Record<string, unknown>>;
    onFeatureOwnedOutcomeLibraryJobChange?: (jobId: string | undefined) => void;
    onFeatureOutcomeLibraryRecoveryAction?: (jobId: string) => void;
}) {
    const fetchImpl = useStudioApi();
    const openAndNavigate = useOpenProject();
    const controlsRegion = useRef<HTMLDivElement>(null);
    useDesignFocusVisibility(controlsRegion, true);
    const {targetsView: deploymentTargetsView, selectTarget: selectDeploymentTarget} = deployment;
    const deploymentTargets = deploymentTargetsView.status === "loaded" ? deploymentTargetsView.targets : [];
    const defaultModeName = resolveDefaultModeName(deployment.projectModesView);

    const [outcomeLibraryRun, setOutcomeLibraryRun] = useState<OutcomeLibraryRunView>({status: "idle"});
    // A completed generation is a point-in-time bundle, not a live view of the saved design. The
    // registry's compatibility classification is the authority on whether that exact bundle still
    // matches the current build; refresh it on mount (tab switches remount this tab) and after a new
    // generation completes, so an edited paytable can never leave an old RTP looking current.
    const [outcomeLibraryRegistry, setOutcomeLibraryRegistry] = useState<StudioOutcomeLibraryRegistryView>();
    const outcomeLibraryRegistryRequestId = useRef(0);
    const refreshOutcomeLibraryRegistry = useCallback(() => {
        const requestId = ++outcomeLibraryRegistryRequestId.current;
        getOutcomeLibraryRegistry(fetchImpl)
            .then((registry) => {
                if (requestId === outcomeLibraryRegistryRequestId.current) setOutcomeLibraryRegistry(registry);
            })
            .catch(() => {
                if (requestId === outcomeLibraryRegistryRequestId.current) setOutcomeLibraryRegistry(undefined);
            });
    }, [fetchImpl]);
    useEffect(() => {
        refreshOutcomeLibraryRegistry();
    }, [refreshOutcomeLibraryRegistry]);
    // Keep a failed poll tied to the last durable state rather than flattening
    // a missing response, server failure, and slow job into one timeout.
    const lastObservedOutcomeLibraryJob = useRef<StudioOutcomeLibraryGenerateJobView | undefined>(undefined);
    const [featureOwnedOutcomeLibraryJobId, setFeatureOwnedOutcomeLibraryJobId] = useState<string | undefined>();
    const outcomeLibraryGuard = useDoubleSubmitGuard();
    const outcomeLibraryPollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const pollOutcomeLibraryGenerationRef = useRef(pollOutcomeLibraryGeneration);
    useEffect(() => {
        pollOutcomeLibraryGenerationRef.current = pollOutcomeLibraryGeneration;
    });
    useEffect(() => () => {
        if (outcomeLibraryPollTimer.current !== undefined) clearTimeout(outcomeLibraryPollTimer.current);
    }, []);
    useEffect(() => () => {
        onFeatureOwnedOutcomeLibraryJobChange?.(undefined);
    }, [onFeatureOwnedOutcomeLibraryJobChange]);
    const [outcomeLibraryGenerationOptions, setOutcomeLibraryGenerationOptions] = useState<OutcomeLibraryGenerationOptions>({
        mode: "",
        stake: "",
        libraryId: "",
        configHash: "",
        outDir: "outcomelibrary",
        // A successful preflight fills these from the domain-owned policy.
        maxOutcomeSpaceSize: "",
        generation: "default",
        sampleSize: "",
        seed: "",
    });
    const [outcomeLibraryPreflight, setOutcomeLibraryPreflight] = useState<OutcomeLibraryPreflightView>({status: "loading"});
    // Publication changes destination ownership; cancellation releases its
    // reservation. Neither terminal may reuse the prior immutable preflight.
    const [outcomeLibraryPreflightRevision, setOutcomeLibraryPreflightRevision] = useState(0);
    // A cancellation checkpoint is server-persisted. Rehydrate it after a browser
    // reload so recovery never depends on an in-memory React state or a job id
    // copied by the user before refreshing the page.
    useEffect(() => {
        let cancelled = false;
        listOutcomeLibraryGenerationJobs(fetchImpl)
            .then((jobs) => {
                if (cancelled) return;
                const newest = newestOutcomeLibraryJob(jobs);
                lastObservedOutcomeLibraryJob.current = newest;
                setFeatureOwnedOutcomeLibraryJobId(newest?.id);
                if (newest === undefined) return;
                if (newest.status === "queued" || newest.status === "running" || newest.status === "cancelling") {
                    const progressSnapshots = [outcomeLibraryProgressSnapshot("start", newest)];
                    setOutcomeLibraryRun({status: "running", job: newest, ...(newest.browserRequestId === undefined ? {} : {browserRequestId: newest.browserRequestId}), progressSnapshots});
                    pollOutcomeLibraryGenerationRef.current(newest.id, newest.browserRequestId, progressSnapshots);
                    return;
                }
                if (newest.status === "completed" && newest.result?.status === "ok") {
                    setOutcomeLibraryRun({status: "ok", jobId: newest.id, ...(newest.browserRequestId === undefined ? {} : {browserRequestId: newest.browserRequestId}), progressSnapshots: [outcomeLibraryProgressSnapshot("poll", newest)], result: newest.result, ...(newest.durationMs === undefined ? {} : {durationMs: newest.durationMs})});
                    return;
                }
                if (newest.status === "cancelled" && newest.result?.status === "cancelled") {
                    setOutcomeLibraryRun({status: "cancelled", ...(newest.browserRequestId === undefined ? {} : {browserRequestId: newest.browserRequestId}), progressSnapshots: [outcomeLibraryProgressSnapshot("poll", newest)], result: newest.result});
                    return;
                }
                setOutcomeLibraryRun(outcomeLibraryTerminalErrorRun(newest, [outcomeLibraryProgressSnapshot("poll", newest)]));
            })
            .catch(() => {
                // Older Studio servers do not expose checkpoint discovery; the
                // bound preflight remains the authoritative execution gate.
            });
        return () => {
            cancelled = true;
        };
        // The discovery request must stay mount-scoped; the polling function
        // is read through a ref so its new identity cannot restart discovery.
    }, [fetchImpl]);
    useEffect(() => {
        let cancelled = false;
        const generation = outcomeLibraryGenerationOptions.generation;
        // Do not turn an unset input into an invalid empty decimal.  This first
        // request is how a fresh Studio form receives the domain defaults.
        setOutcomeLibraryPreflight({status: "loading"});
        estimateOutcomeLibraryGeneration(fetchImpl, {
            mode: outcomeLibraryGenerationOptions.mode.trim() || defaultModeName,
            ...(outcomeLibraryGenerationOptions.stake.trim() === "" ? {} : {stake: Number(outcomeLibraryGenerationOptions.stake)}),
            ...(outcomeLibraryGenerationOptions.libraryId.trim() === "" ? {} : {libraryId: outcomeLibraryGenerationOptions.libraryId.trim()}),
            ...(outcomeLibraryGenerationOptions.configHash.trim() === "" ? {} : {configHash: outcomeLibraryGenerationOptions.configHash.trim()}),
            ...(outcomeLibraryGenerationOptions.outDir.trim() === "" || outcomeLibraryGenerationOptions.outDir.trim() === "outcomelibrary" ? {} : {outDir: outcomeLibraryGenerationOptions.outDir.trim()}),
            generation,
            ...(outcomeLibraryGenerationOptions.maxOutcomeSpaceSize.trim() === "" ? {} : {maxOutcomeSpaceSize: outcomeLibraryGenerationOptions.maxOutcomeSpaceSize}),
            ...(generation === "sampled" || generation === "capped" ? {sample: {sampleSize: outcomeLibraryGenerationOptions.sampleSize, seed: outcomeLibraryGenerationOptions.seed}} : {}),
        })
            .then((result) => {
                if (cancelled) return;
                if (result.status === "ok" && result.defaults !== undefined) {
                    const maxOutcomeSpaceSize = outcomeLibraryGenerationOptions.maxOutcomeSpaceSize || String(result.defaults.maxExactOutcomeSpaceSize);
                    const sampleSize = outcomeLibraryGenerationOptions.sampleSize || String(result.defaults.cappedSample.sampleSize);
                    const seed = outcomeLibraryGenerationOptions.seed || result.defaults.cappedSample.seed;
                    if (maxOutcomeSpaceSize !== outcomeLibraryGenerationOptions.maxOutcomeSpaceSize || sampleSize !== outcomeLibraryGenerationOptions.sampleSize || seed !== outcomeLibraryGenerationOptions.seed) {
                        // The token is bound to every request option. Do not
                        // leave the action enabled for the render that fills
                        // in server defaults: that frame otherwise combines a
                        // prior token with the next request body.
                        setOutcomeLibraryPreflight({status: "loading"});
                        // Recovery or an edit can be accepted before this
                        // response's effect cleanup runs. Defaults may only
                        // fill the exact options that requested them.
                        setOutcomeLibraryGenerationOptions((current) => current === outcomeLibraryGenerationOptions
                            ? {...current, maxOutcomeSpaceSize, sampleSize, seed}
                            : current);
                        return;
                    }
                }
                setOutcomeLibraryPreflight(result.status === "ok" ? {status: "ok", result} : {status: "error", result});
            })
            .catch((error: unknown) => {
                if (!cancelled) setOutcomeLibraryPreflight({status: "error", message: describeProjectActionError("The outcome table check", errorMessage(error))});
            });
        return () => {
            cancelled = true;
        };
    }, [defaultModeName, fetchImpl, outcomeLibraryGenerationOptions, outcomeLibraryPreflightRevision]);

    // Discovery is independent of registered deployment targets. A response,
    // including an empty one, must settle before capability prose is rendered.
    const [artifactDiscovery, setArtifactTargetsView] = useState<ArtifactTargetsView>({status: "pending", owner: fetchImpl});
    const artifactTargetsView = artifactDiscovery.owner === fetchImpl ? artifactDiscovery : {status: "pending" as const, owner: fetchImpl, targets: undefined};
    const [artifactTargetsRevision, setArtifactTargetsRevision] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        setArtifactTargetsView(current => ({status: "pending", owner: fetchImpl, targets: current.owner === fetchImpl ? current.targets : undefined}));
        listArtifactTargets(fetchImpl, controller.signal)
            .then((targets) => {
                if (!controller.signal.aborted) setArtifactTargetsView({status: "loaded", targets, owner: fetchImpl});
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) setArtifactTargetsView(current => ({status: "failed", owner: fetchImpl, targets: current.owner === fetchImpl ? current.targets : undefined, message: describeProjectActionError("The output format list", errorMessage(error))}));
            });
        return () => {
            controller.abort();
        };
    }, [fetchImpl, artifactTargetsRevision]);
    const artifactTargets = artifactTargetsView.status === "loaded" ? artifactTargetsView.targets : undefined;
    const artifactCards = describeArtifactBuildTargetCards(artifactTargetsView.targets ?? []);
    const cards = [...describeExportDeployTargetCards(deploymentTargets, artifactTargetsView.targets ?? []), ...artifactCards];
    const outcomeLibraryFreshness = describeOutcomeLibraryFreshness(
        outcomeLibraryRun.status === "ok"
            ? {libraryDir: outcomeLibraryRun.result.libraryDir, modeName: outcomeLibraryRun.result.mode.modeName}
            : undefined,
        outcomeLibraryRegistry,
    );
    const outcomeGeneratorVisible = cards.some((card) => card.kind === "outcomeLibrary" && card.supported);
    useEffect(() => {
        // A hidden/unavailable generator cannot replace the common durable job receipt.
        onFeatureOwnedOutcomeLibraryJobChange?.(outcomeGeneratorVisible ? featureOwnedOutcomeLibraryJobId : undefined);
    }, [featureOwnedOutcomeLibraryJobId, onFeatureOwnedOutcomeLibraryJobChange, outcomeGeneratorVisible]);

    // One registry-backed preview per supported artifactTarget (keyed by StudioOutputFormat), fetched
    // automatically as soon as artifactTargets reports it supported -- see ArtifactPreviewRunView's own doc
    // comment for why this runs unprompted rather than behind its own button: the resolved
    // destination/conflict this reports must already be on screen before Build is ever clicked, not only
    // once a build attempt itself hits it.
    const [artifactPreviews, setArtifactPreviews] = useState<Record<string, ArtifactPreviewRunView>>({});
    const [artifactDestinations, setArtifactDestinations] = useState<Record<string, string>>({});
    // Ownership starts before POST returns, and survives cancellation and transient poll failures.
    // Keep intent synchronously so neither a render nor an older server read can discard it.
    const artifactActiveBuilds = useRef<Record<string, {jobId: string; cancellationRequested: boolean}>>({});
    // A completed Outcome Library publication changes the canonical input the
    // Stake projection is allowed to reuse.  Refresh its server-owned
    // prepared operation before enabling the follow-on Build action; retaining
    // the pre-publication preview would make Stake re-decide from stale input.
    const [artifactPreviewRevision, setArtifactPreviewRevision] = useState(0);
    const artifactPreviewScope = useRef<{active: boolean; queues: Record<string, ArtifactPreviewQueue>} | undefined>(undefined);
    useEffect(() => {
        const scope = {active: true, queues: {} as Record<string, ArtifactPreviewQueue>};
        artifactPreviewScope.current = scope;
        setArtifactPreviews({});
        return () => {
            scope.active = false;
            Object.values(scope.queues).forEach((queue) => {
                clearTimeout(queue.timer);
                queue.controller?.abort();
            });
        };
    }, [fetchImpl]);

    const revokeArtifactPreview = useCallback((target: string): void => {
        const queue = artifactPreviewScope.current?.queues[target];
        if (queue !== undefined) {
            queue.version++;
            queue.approved = false;
            queue.key = undefined;
            queue.pending = undefined;
            queue.controller?.abort();
            queue.controller = undefined;
            clearTimeout(queue.timer);
        }
        setArtifactPreviews((previews) => ({...previews, [target]: {status: "loading"}}));
    }, []);

    useEffect(() => {
        if (recoveryRequest === undefined) return;
        // Outcome Library recovery is a form reconstruction, never an
        // implicit publication.  Preserve every captured generation choice
        // (including the optional bounded/sample configuration) and let the
        // normal fresh preflight bind it to the current source before the
        // user explicitly submits again.
        if (
            typeof recoveryRequest.generation === "string" ||
            typeof recoveryRequest.maxOutcomeSpaceSize === "string" ||
            typeof recoveryRequest.libraryId === "string"
        ) {
            const sample = recoveryRequest.sample;
            const sampleRecord = sample !== null && typeof sample === "object" ? sample as Readonly<Record<string, unknown>> : undefined;
            const generation = recoveryRequest.generation === "exact" || recoveryRequest.generation === "sampled" || recoveryRequest.generation === "capped"
                ? recoveryRequest.generation
                : "default";
            setOutcomeLibraryGenerationOptions((current) => ({
                ...current,
                mode: typeof recoveryRequest.mode === "string" ? recoveryRequest.mode : current.mode,
                stake: typeof recoveryRequest.stake === "number" ? String(recoveryRequest.stake) : current.stake,
                libraryId: typeof recoveryRequest.libraryId === "string" ? recoveryRequest.libraryId : current.libraryId,
                configHash: typeof recoveryRequest.configHash === "string" ? recoveryRequest.configHash : current.configHash,
                outDir: typeof recoveryRequest.outDir === "string" ? recoveryRequest.outDir : current.outDir,
                maxOutcomeSpaceSize: typeof recoveryRequest.maxOutcomeSpaceSize === "string" ? recoveryRequest.maxOutcomeSpaceSize : current.maxOutcomeSpaceSize,
                generation,
                sampleSize: typeof sampleRecord?.sampleSize === "string" ? sampleRecord.sampleSize : current.sampleSize,
                seed: typeof sampleRecord?.seed === "string" ? sampleRecord.seed : current.seed,
            }));
        }
        // An artifact retry must restore the exact target/destination the
        // retained job reserved; Build remains an explicit user click.
        if (typeof recoveryRequest.target === "string" && typeof recoveryRequest.outDir === "string") {
            // Read narrowed values before entering the state updater: TypeScript
            // cannot retain a narrowing of an optional prop across that closure.
            const target = recoveryRequest.target;
            const outDir = recoveryRequest.outDir;
            if (!artifactActiveBuilds.current[target]) {
                revokeArtifactPreview(target);
                setArtifactDestinations((destinations) => ({...destinations, [target]: outDir}));
            }
        }
        // Deployment never auto-publishes from a retained record.  Re-select
        // its exact target so the user can inspect the regenerated plan and
        // explicitly choose Check or Publish again.
        if (typeof recoveryRequest.targetId === "string" && deploymentTargetsView.status === "loaded") {
            const target = deploymentTargetsView.targets.find((candidate) => candidate.id === recoveryRequest.targetId);
            if (target !== undefined) selectDeploymentTarget(target);
        }
    }, [selectDeploymentTarget, deploymentTargetsView, recoveryRequest, revokeArtifactPreview]);
    function refreshArtifactPreviews(target?: StudioOutputFormat): void {
        // Revoke synchronously, including during an executing older plan. Its
        // replacement waits for its edit debounce while the obsolete owner drains.
        const targets = target === undefined ? Object.keys(artifactPreviewScope.current?.queues ?? {}) : [target];
        targets.forEach(revokeArtifactPreview);
        setArtifactPreviewRevision((revision) => revision + 1);
    }

    function refreshArtifactTargets(): void {
        refreshArtifactPreviews();
        setArtifactTargetsView(current => ({status: "pending", owner: fetchImpl, targets: current.owner === fetchImpl ? current.targets : undefined}));
        setArtifactTargetsRevision((revision) => revision + 1);
    }

    useEffect(() => {
        const scope = artifactPreviewScope.current!;
        const supportedTargets = new Set(artifactTargets?.filter((entry) => entry.supported).map((entry) => entry.target));
        // Discovery failure/refresh also removes publication authority and any
        // queued work. Running server work settles without scheduling a successor.
        Object.entries(scope.queues).forEach(([target, queue]) => {
            if (!supportedTargets.has(target as StudioOutputFormat)) {
                queue.version++;
                queue.approved = false;
                queue.key = undefined;
                queue.pending = undefined;
                queue.controller?.abort();
                queue.controller = undefined;
                clearTimeout(queue.timer);
            }
        });
        supportedTargets.forEach((target) => {
            const outDir = artifactDestinations[target]?.trim() || undefined;
            const key = JSON.stringify([outDir]);
            const queue = scope.queues[target] ??= {version: 0, approved: false};
            if (queue.key === key) return;
            const initial = queue.key === undefined && queue.version === 0;
            queue.key = key;
            queue.approved = false;
            queue.retried = false;
            const request = {version: ++queue.version, outDir, ready: initial};
            queue.pending = request;
            clearTimeout(queue.timer);
            setArtifactPreviews((previews) => ({...previews, [target]: {status: "loading"}}));
            // Revoke the old HTTP request and its server-owned inspection worker.
            // A late transport completion cannot release the current request slot.
            function drain(): void {
                const next = queue.pending;
                if (!scope.active || queue.controller !== undefined || next === undefined || !next.ready) return;
                queue.pending = undefined;
                const controller = new AbortController();
                queue.controller = controller;
                previewArtifact(fetchImpl, target, next.outDir, controller.signal)
                    .then((view) => {
                        if (!scope.active || queue.version !== next.version) return;
                        queue.approved = view.status === "ok";
                        queue.retried = false;
                        setArtifactPreviews((previews) => ({...previews, [target]: toArtifactPreviewRunView(view)}));
                    })
                    .catch((error: unknown) => {
                        if (!scope.active || queue.version !== next.version) return;
                        if (queue.retried !== true) {
                            queue.retried = true;
                            const retry = {version: ++queue.version, outDir: next.outDir, ready: false};
                            queue.pending = retry;
                            setArtifactPreviews((previews) => ({...previews, [target]: {status: "loading"}}));
                            queue.timer = setTimeout(() => {
                                if (!scope.active || queue.version !== retry.version) return;
                                retry.ready = true;
                                drain();
                            }, 1_000);
                            return;
                        }
                        setArtifactPreviews((previews) => ({...previews, [target]: {status: "error", message: describeProjectActionError("The build destination preview", errorMessage(error))}}));
                    })
                    .finally(() => {
                        if (queue.controller !== controller) return;
                        queue.controller = undefined;
                        drain();
                    });
            }
            if (initial) drain();
            else queue.timer = setTimeout(() => {
                request.ready = true;
                drain();
            }, 200);
        });
    }, [artifactTargets, artifactDestinations, artifactPreviewRevision, fetchImpl]);

    // One run per artifactTarget (keyed by StudioOutputFormat), each independent of every other --
    // see ArtifactBuildRunView's own doc comment.
    const [artifactBuildRuns, setArtifactBuildRuns] = useState<Record<string, ArtifactBuildRunView>>({});
    const artifactBuildPollTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
    const artifactRunVersions = useRef<Record<string, number>>({});
    const artifactMounted = useRef(true);
    const artifactPollReads = useRef<Record<string, number>>({});
    useEffect(() => {
        artifactMounted.current = true;
        const timers = artifactBuildPollTimers.current;
        return () => {
            artifactMounted.current = false;
            Object.values(timers).forEach((timer) => clearTimeout(timer));
        };
    }, []);
    // Every outputPath a successful build's own "Add to Projects" has already registered this session --
    // keyed by outputPath (not target), since a rebuild against a different outDir is a different
    // registration candidate even for the same target.
    const [addedToProjectPaths, setAddedToProjectPaths] = useState<ReadonlySet<string>>(new Set());
    const [artifactActionError, setArtifactActionError] = useState<string>();

    const [openFolderError, setOpenFolderError] = useState<string>();
    const [outputActionsUnavailable, setOutputActionsUnavailable] = useState(false);

    useEffect(() => {
        let cancelled = false;
        checkNativePickerAvailability(fetchImpl)
            .then((view) => {
                if (!cancelled) {
                    setOutputActionsUnavailable(view.status === "unavailable");
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setOutputActionsUnavailable(true);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [fetchImpl]);

    function handleOpenFolder(path: string): void {
        setOpenFolderError(undefined);
        openOutputFolder(fetchImpl, path)
            .then((view) => {
                if (view.status === "unavailable") {
                    setOpenFolderError(view.reason);
                    setOutputActionsUnavailable(true);
                } else if (view.status === "error") {
                    setOpenFolderError(view.message);
                }
            })
            .catch((error: unknown) => setOpenFolderError(errorMessage(error)));
    }

    function handleRevealOutput(path: string): void {
        setOpenFolderError(undefined);
        revealOutputPath(fetchImpl, path)
            .then((view) => {
                if (view.status === "unavailable") {
                    setOpenFolderError(view.reason);
                    setOutputActionsUnavailable(true);
                } else if (view.status === "error") {
                    setOpenFolderError(view.message);
                }
            })
            .catch((error: unknown) => setOpenFolderError(errorMessage(error)));
    }

    function copyOutputPath(path: string): void {
        if (navigator.clipboard !== undefined) {
            navigator.clipboard.writeText(path).catch(() => setOpenFolderError("Couldn't copy the output path. Select and copy it from the build result instead."));
            return;
        }
        setOpenFolderError("Clipboard access is unavailable. Select and copy the output path from the build result instead.");
    }

    function handleGenerateOutcomeLibrary(): void {
        // Execution is deliberately impossible without the precise successful
        // snapshot shown above; the server independently enforces this token.
        if (outcomeLibraryPreflight.status !== "ok") return;
        if (!outcomeLibraryGuard.begin()) {
            return;
        }
        const browserRequestId = createOutcomeLibraryBrowserRequestId();
        // Make request acceptance visible before the server allocates a job.
        // A slow response must not leave an apparently idle, enabled action.
        setOutcomeLibraryRun({status: "starting", browserRequestId});
        startOutcomeLibraryGeneration(fetchImpl, {
            mode: outcomeLibraryGenerationOptions.mode.trim() || defaultModeName,
            generation: outcomeLibraryGenerationOptions.generation,
            ...(outcomeLibraryGenerationOptions.maxOutcomeSpaceSize.trim() === "" ? {} : {maxOutcomeSpaceSize: outcomeLibraryGenerationOptions.maxOutcomeSpaceSize}),
            ...(outcomeLibraryGenerationOptions.stake.trim() === "" ? {} : {stake: Number(outcomeLibraryGenerationOptions.stake)}),
            ...(outcomeLibraryGenerationOptions.libraryId.trim() === "" ? {} : {libraryId: outcomeLibraryGenerationOptions.libraryId.trim()}),
            ...(outcomeLibraryGenerationOptions.configHash.trim() === "" ? {} : {configHash: outcomeLibraryGenerationOptions.configHash.trim()}),
            ...(outcomeLibraryGenerationOptions.outDir.trim() === "" || outcomeLibraryGenerationOptions.outDir.trim() === "outcomelibrary" ? {} : {outDir: outcomeLibraryGenerationOptions.outDir.trim()}),
            ...(outcomeLibraryGenerationOptions.generation === "sampled" || outcomeLibraryGenerationOptions.generation === "capped"
                ? {sample: {sampleSize: outcomeLibraryGenerationOptions.sampleSize, seed: outcomeLibraryGenerationOptions.seed}}
                : {}),
            preflightToken: outcomeLibraryPreflight.result.preflightToken,
            browserRequestId,
        })
            .then((job) => {
                lastObservedOutcomeLibraryJob.current = job;
                setFeatureOwnedOutcomeLibraryJobId(job.id);
                const progressSnapshots = [outcomeLibraryProgressSnapshot("start", job)];
                const retainedBrowserRequestId = job.browserRequestId ?? browserRequestId;
                setOutcomeLibraryRun({status: "running", job, browserRequestId: retainedBrowserRequestId, progressSnapshots});
                pollOutcomeLibraryGeneration(job.id, retainedBrowserRequestId, progressSnapshots);
            })
            .catch((error: unknown) => {
                outcomeLibraryGuard.end();
                setOutcomeLibraryRun({status: "error", message: error instanceof OutcomeLibraryGenerationStartError
                    // The retained direct/job start routes can reject an
                    // automatic preflight before a job exists.  Preserve the
                    // server's classified preflight status here so this path
                    // has the same recovery as a terminal lifecycle result.
                    ? describeOutcomeLibraryGenerationTerminalOutcome({status: error.outcomeStatus})
                    : describeProjectActionError("The outcome table generation", errorMessage(error)),
                ...(error instanceof OutcomeLibraryGenerationStartError ? {diagnostic: error.message} : {}), browserRequestId});
            });
    }

    function pollOutcomeLibraryGeneration(id: string, browserRequestId: string | undefined, progressSnapshots: readonly OutcomeLibraryProgressSnapshot[]): void {
        getOutcomeLibraryGenerationJob(fetchImpl, id)
            .then((job) => {
                lastObservedOutcomeLibraryJob.current = job;
                setFeatureOwnedOutcomeLibraryJobId(job.id);
                const observedSnapshots = retainOutcomeLibraryProgressSnapshot(progressSnapshots, outcomeLibraryProgressSnapshot("poll", job));
                if (job.status === "queued" || job.status === "running" || job.status === "cancelling") {
                    setOutcomeLibraryRun({status: "running", job, browserRequestId, progressSnapshots: observedSnapshots});
                    outcomeLibraryPollTimer.current = setTimeout(() => pollOutcomeLibraryGeneration(id, browserRequestId, observedSnapshots), 250);
                    return;
                }
                outcomeLibraryGuard.end();
                if (job.status === "completed" && job.result?.status === "ok") {
                    setOutcomeLibraryRun({status: "ok", jobId: job.id, browserRequestId: job.browserRequestId ?? browserRequestId, progressSnapshots: observedSnapshots, result: job.result, ...(job.durationMs === undefined ? {} : {durationMs: job.durationMs})});
                    // The old token authorized a missing/empty destination.
                    // Retain this result and its inspection action while a new
                    // preflight validates the published bundle for mode updates.
                    setOutcomeLibraryPreflight({status: "loading"});
                    setOutcomeLibraryPreflightRevision((revision) => revision + 1);
                    deployment.refreshProjectModes();
                    refreshOutcomeLibraryRegistry();
                    // The generated bundle is now canonical project state.
                    // Re-preflight every registry-backed artifact card so the
                    // visible Stake handoff owns an operation prepared from
                    // that exact bundle and its provenance.
                    refreshArtifactPreviews();
                } else if (job.status === "cancelled" && job.result?.status === "cancelled") {
                    setOutcomeLibraryRun({status: "cancelled", browserRequestId: job.browserRequestId ?? browserRequestId, progressSnapshots: observedSnapshots, result: job.result});
                    // The visible retry must bind to a fresh server preflight,
                    // even when no form field changed while cancellation was in
                    // flight. This preserves the source/destination drift
                    // check while making a clean cancellation recoverable.
                    setOutcomeLibraryPreflightRevision((revision) => revision + 1);
                } else {
                    setOutcomeLibraryRun({...outcomeLibraryTerminalErrorRun(job, observedSnapshots), browserRequestId: job.browserRequestId ?? browserRequestId});
                }
            })
            .catch((error: unknown) => {
                outcomeLibraryGuard.end();
                const observed = lastObservedOutcomeLibraryJob.current;
                const jobId = error instanceof OutcomeLibraryGenerationPollError ? error.jobId : id;
                setOutcomeLibraryRun({status: "error", jobId, browserRequestId, progressSnapshots, ...(observed?.id === jobId ? {durableStatus: observed.status} : {}), ...(error instanceof OutcomeLibraryGenerationPollError ? {pollHttpStatus: error.httpStatus} : {}), message: describeProjectActionError("The outcome table generation poll", errorMessage(error)), diagnostic: errorMessage(error)});
            });
    }

    function handleCancelOutcomeLibrary(): void {
        if (outcomeLibraryRun.status !== "running") return;
        cancelOutcomeLibraryGeneration(fetchImpl, outcomeLibraryRun.job.id)
            .then((job) => {
                lastObservedOutcomeLibraryJob.current = job;
                setOutcomeLibraryRun({
                    status: "running",
                    job,
                    browserRequestId: job.browserRequestId ?? outcomeLibraryRun.browserRequestId,
                    progressSnapshots: retainOutcomeLibraryProgressSnapshot(outcomeLibraryRun.progressSnapshots, outcomeLibraryProgressSnapshot("poll", job)),
                });
            })
            .catch((error: unknown) => setOutcomeLibraryRun({status: "error", message: describeProjectActionError("Cancelling the outcome table generation", errorMessage(error))}));
    }

    function handleResumeOutcomeLibrary(): void {
        if (outcomeLibraryRun.status !== "cancelled" || outcomeLibraryRun.result.checkpoint === undefined) return;
        if (!outcomeLibraryGuard.begin()) return;
        // Resume is its own rendered pointer transaction. Retaining the
        // durable job id must not reuse the original browser request id.
        const browserRequestId = createOutcomeLibraryBrowserRequestId();
        const progressSnapshots = outcomeLibraryRun.progressSnapshots ?? [];
        resumeOutcomeLibraryGeneration(fetchImpl, outcomeLibraryRun.result.checkpoint.id, browserRequestId)
            .then((job) => {
                lastObservedOutcomeLibraryJob.current = job;
                setFeatureOwnedOutcomeLibraryJobId(job.id);
                const resumedSnapshots = retainOutcomeLibraryProgressSnapshot(progressSnapshots, outcomeLibraryProgressSnapshot("start", job));
                setOutcomeLibraryRun({status: "running", job, browserRequestId: job.browserRequestId ?? browserRequestId, progressSnapshots: resumedSnapshots});
                pollOutcomeLibraryGeneration(job.id, job.browserRequestId ?? browserRequestId, resumedSnapshots);
            })
            .catch((error: unknown) => {
                outcomeLibraryGuard.end();
                // A resume can be rejected before a new job exists (most
                // commonly because another generation owns the bound
                // destination).  Render the server-owned Outcome Library
                // classification and its actionable diagnostic just like a
                // fresh lifecycle start instead of generic project-action
                // copy.
                setOutcomeLibraryRun({status: "error", message: error instanceof OutcomeLibraryGenerationStartError
                    ? describeOutcomeLibraryGenerationTerminalOutcome({status: error.outcomeStatus})
                    : describeProjectActionError("Resuming the outcome table generation", errorMessage(error)),
                ...(error instanceof OutcomeLibraryGenerationStartError ? {diagnostic: error.message} : {})});
            });
    }

    // Runs a single "Build output" card's own target through BuildOutputBuilderRegistry (via
    // /api/project/build/build) -- see StudioBuildService.build's own doc comment for exactly
    // what this does and doesn't promise. Guarded by this target's own current run status (rather than a
    // shared useDoubleSubmitGuard) since every target's own build runs fully independently of every other.
    function handleBuildArtifact(target: StudioOutputFormat): void {
        if (artifactActiveBuilds.current[target]) {
            return;
        }
        const preview = artifactPreviews[target];
        const preparedOperationId = preview?.status === "ok" ? preview.result.preparedOperationId : undefined;
        if (preview?.status !== "ok" || artifactTargetsView.status !== "loaded" || !artifactPreviewScope.current?.queues[target]?.approved) return;
        const version = artifactRunVersions.current[target] = (artifactRunVersions.current[target] ?? 0) + 1;
        artifactActiveBuilds.current[target] = {jobId: "", cancellationRequested: false};
        setArtifactBuildRuns((runs) => ({...runs, [target]: {status: "running", jobId: "", cancellationRequested: false}}));
        startArtifactBuild(fetchImpl, target, artifactDestinations[target]?.trim() || undefined, preparedOperationId, true)
            .then((job) => {
                if (!artifactMounted.current || artifactRunVersions.current[target] !== version) {
                    // The abandoned card must not leave its unactivated reservation behind.
                    cancelArtifactBuild(fetchImpl, job.id).catch(() => undefined);
                    return;
                }
                const active = artifactActiveBuilds.current[target];
                active.jobId = job.id;
                active.cancellationRequested ||= job.cancellationRequested || job.status === "cancelling";
                setArtifactBuildRuns((runs) => ({...runs, [target]: {status: "running", jobId: job.id, progress: job.progress, cancellationRequested: active.cancellationRequested}}));
                if (active.cancellationRequested) {
                    requestArtifactCancellation(target, job.id, version);
                } else {
                    activateArtifactBuild(fetchImpl, job.id).catch((error: unknown) => {
                        if (artifactMounted.current && artifactRunVersions.current[target] === version && artifactActiveBuilds.current[target]) {
                            setArtifactActionError(describeProjectActionError("Starting the build", errorMessage(error)));
                            // Release the queued reservation and settle cleanup even if activation failed.
                            requestArtifactCancellation(target, job.id, version);
                        }
                    });
                }
                pollArtifactBuild(target, job.id, version);
            })
            .catch((error: unknown) => {
                if (!artifactMounted.current || artifactRunVersions.current[target] !== version) return;
                Reflect.deleteProperty(artifactActiveBuilds.current, target);
                setArtifactBuildRuns((runs) => ({...runs, [target]: {status: "error", message: describeProjectActionError("The build", errorMessage(error))}}));
                refreshArtifactPreviews(target);
            });
    }

    function handleCancelArtifactBuild(target: StudioOutputFormat): void {
        const active = artifactActiveBuilds.current[target];
        if (!active || active.cancellationRequested) return;
        active.cancellationRequested = true;
        setArtifactBuildRuns((runs) => {
            const run = runs[target];
            return run?.status === "running" ? {...runs, [target]: {...run, cancellationRequested: true}} : runs;
        });
        // A pending start has no ID yet. Its accepted response sends this retained intent.
        if (active.jobId) requestArtifactCancellation(target, active.jobId, artifactRunVersions.current[target]);
    }

    function requestArtifactCancellation(target: StudioOutputFormat, jobId: string, version: number): void {
        cancelArtifactBuild(fetchImpl, jobId)
            .then(() => {
                if (artifactMounted.current && artifactRunVersions.current[target] === version && artifactActiveBuilds.current[target]) pollArtifactBuild(target, jobId, version);
            })
            .catch((error: unknown) => {
                if (!artifactMounted.current || artifactRunVersions.current[target] !== version || !artifactActiveBuilds.current[target]) return;
                artifactActiveBuilds.current[target].cancellationRequested = false;
                setArtifactBuildRuns((runs) => {
                    const run = runs[target];
                    return run?.status === "running" ? {...runs, [target]: {...run, cancellationRequested: false}} : runs;
                });
                setArtifactActionError(describeProjectActionError("The build cancellation", errorMessage(error)));
                // Keep ownership and allow a retry even if the cancellation request failed.
                pollArtifactBuild(target, jobId, version);
            });
    }

    function pollArtifactBuild(target: StudioOutputFormat, jobId: string, version: number): void {
        if (!artifactMounted.current || artifactRunVersions.current[target] !== version || !artifactActiveBuilds.current[target]) return;
        const read = artifactPollReads.current[target] = (artifactPollReads.current[target] ?? 0) + 1;
        getArtifactBuild(fetchImpl, jobId)
            .then((job) => {
                if (!artifactMounted.current || artifactRunVersions.current[target] !== version || artifactPollReads.current[target] !== read) return;
                if (artifactPollReads.current[target] !== read) return;
                // A card only owns a job for the target it started. Never let a
                // completed response for a sibling artifact replace this card's
                // follow-up actions: doing so can make TypeScript Package's
                // "Open as Project" open a PAR workbook output instead.
                if (job.target !== target) {
                    clearTimeout(artifactBuildPollTimers.current[target]);
                    Reflect.deleteProperty(artifactBuildPollTimers.current, target);
                    Reflect.deleteProperty(artifactActiveBuilds.current, target);
                    setArtifactBuildRuns((runs) => ({
                        ...runs,
                        [target]: {
                            status: "error",
                            message: `The ${target} build returned a ${job.target} job. Refresh Build/Export before trying again.`,
                        },
                    }));
                    return;
                }
                if (job.status === "queued" || job.status === "running" || job.status === "cancelling") {
                    const active = artifactActiveBuilds.current[target];
                    active.cancellationRequested ||= job.cancellationRequested || job.status === "cancelling";
                    setArtifactBuildRuns((runs) => ({...runs, [target]: {status: "running", jobId, progress: job.progress, cancellationRequested: active.cancellationRequested}}));
                    clearTimeout(artifactBuildPollTimers.current[target]);
                    artifactBuildPollTimers.current[target] = setTimeout(() => pollArtifactBuild(target, jobId, version), 100);
                    return;
                }
                clearTimeout(artifactBuildPollTimers.current[target]);
                Reflect.deleteProperty(artifactBuildPollTimers.current, target);
                const cancellationRequested = artifactActiveBuilds.current[target]?.cancellationRequested;
                Reflect.deleteProperty(artifactActiveBuilds.current, target);
                if (target === "blueprint") refreshArtifactPreviews(target);
                if (job.status === "cancelled" && job.result?.status === "cancelled") {
                    // The terminal response is authoritative.  Do not turn a
                    // cancelled job into a client-side capability decision.
                    setArtifactBuildRuns((runs) => ({...runs, [target]: {status: "cancelled", plan: job.result!.plan}}));
                } else if (job.status === "completed" && cancellationRequested) {
                    setArtifactBuildRuns((runs) => ({...runs, [target]: {
                        status: "error", message: "The build completed before cancellation reached the server. Inspect the saved operation before retrying.",
                    }}));
                } else if (job.status === "completed" && job.result !== undefined && job.result.status === "ok") {
                    const result = job.result;
                    setArtifactBuildRuns((runs) => ({
                        ...runs,
                        [target]: {
                            status: "ok",
                            jobId,
                            result,
                            progress: runs[target]?.status === "running" ? runs[target].progress : undefined,
                        },
                    }));
                    if (target === "outcomeLibrary") refreshArtifactPreviews();
                } else {
                    const result = job.result;
                    let message = "Build ended without a result.";
                    if (result !== undefined) message = result.status === "ok"
                        ? "Build job failed without confirming a successful publication." : describeArtifactBuildResultError(result);
                    setArtifactBuildRuns((runs) => ({
                        ...runs,
                        [target]: {
                            status: "error",
                            message,
                            ...(result !== undefined ? {plan: result.plan} : {}),
                        },
                    }));
                }
            })
            .catch((error: unknown) => {
                if (!artifactMounted.current || artifactRunVersions.current[target] !== version || artifactPollReads.current[target] !== read) return;
                setArtifactActionError(describeProjectActionError("The build", errorMessage(error)));
                clearTimeout(artifactBuildPollTimers.current[target]);
                artifactBuildPollTimers.current[target] = setTimeout(() => pollArtifactBuild(target, jobId, version), 100);
            });
    }

    // A successful build's own output is itself a resolvable PokieProject (of the built target's own
    // type) -- "Open as Project" navigates Studio straight into it, the same one explicit Home -> Project
    // transition every other "Open in Studio"/"Open as Project" action in Studio already uses (see
    // useOpenProject's own doc comment). This is this card's own "run/inspect follow-up": once open, the
    // new project's own Play/Replay/Validate tabs are immediately reachable.
    function handleOpenArtifactAsProject(target: StudioOutputFormat, result: Extract<StudioBuildView, {status: "ok"}>): void {
        setArtifactActionError(undefined);
        // Keep the card's target coupled to the terminal output all the way to
        // the Home -> Project transition. A stale/cross-target response must
        // not silently navigate to another artifact's path.
        if (result.target !== target) {
            setArtifactActionError(`The ${target} build result points to a ${result.target} build output. Build it again before opening it.`);
            return;
        }
        openAndNavigate(result.outputPath).catch((error: unknown) => setArtifactActionError(errorMessage(error)));
    }

    // Registers the build's own output in Studio's persistent Projects registry, so it shows up in Home's
    // Projects panel even after this session ends -- the "Projects visibility" half of this card's own
    // follow-up, alongside "Open as Project" above and "Open output folder" (handleOpenFolder) shared with
    // every other card on this page.
    function handleAddArtifactToProjects(projectRoot: string): void {
        setArtifactActionError(undefined);
        registerProjectImport(fetchImpl, projectRoot)
            .then(() => setAddedToProjectPaths((prev) => new Set(prev).add(projectRoot)))
            .catch((error: unknown) => setArtifactActionError(errorMessage(error)));
    }

    return (
        <div ref={controlsRegion} className="studio-export-deploy">
            <Text size="sm" c="dimmed" mb="sm">
                Build game outputs, export a bundle, or deliver it to a configured destination. Each option
                shows what it needs and what happens next; details about the underlying integration are
                available when you need them.
            </Text>
            <QuickActions>
                <Button variant="default" size="xs" onClick={refreshArtifactTargets} disabled={artifactTargetsView.status === "pending"}>
                    {artifactTargetsView.status === "failed" ? "Retry output discovery" : "Refresh output formats"}
                </Button>
                <Button variant="default" size="xs" onClick={deployment.refreshTargets}>
                    Refresh registered targets
                </Button>
            </QuickActions>
            {deployment.targetsView.status === "loading" && <LoadingState label="Loading registered deployment targets…" />}
            {deployment.targetsError && <ErrorState message={describeProjectActionError("The deployment targets list", deployment.targetsError)} />}
            {openFolderError && <ErrorState message={openFolderError} />}
            {artifactActionError && <ErrorState message={artifactActionError} />}

            {cards.length === 0 && artifactTargetsView.status === "loaded" ? (
                <EmptyState message="This project can't be built or exported from Studio -- see the current project's own supported actions." />
            ) : (
                GROUP_ORDER.map((kind) => {
                    const groupCards = cards.filter((card) => card.kind === kind);
                    // A local authoring tool should not reserve a permanent empty section for remote
                    // delivery. Show the group only once a real registered target exists; the placeholder
                    // card used to make this the last wall of "Unavailable" prose on a math-review page.
                    if (kind === "remoteDeployment" && groupCards.length === 0) return null;
                    const generatedLibrary = outcomeLibraryRun.status === "ok" ? outcomeLibraryRun.result : undefined;
                    const emptyGroup = kind === "outcomeLibrary" && generatedLibrary !== undefined
                        ? (
                            <div>
                                <Text size="sm">An outcome table was generated for this project.</Text>
                                <QuickActions>
                                    <Button size="xs" onClick={() => {
                                        openAndNavigate(generatedLibrary.libraryDir).catch((error: unknown) => setArtifactActionError(errorMessage(error)));
                                    }}>
                                        Open generated outcome table
                                    </Button>
                                </QuickActions>
                            </div>
                        )
                        : (
                            <EmptyState message={kind === "outcomeLibrary"
                                ? "No outcome table generator is offered for this project. A table generated earlier can be opened from Projects."
                                : "Nothing in this group yet."} />
                        );
                    const primaryCards = kind === "buildArtifact" ? groupCards.filter((card) => !isDeveloperArtifactCard(card)) : groupCards;
                    const developerCards = kind === "buildArtifact" ? groupCards.filter(isDeveloperArtifactCard) : [];
                    const renderTargetCard = (card: ExportDeployTargetCard) => {
                        const artifactBuildRun: ArtifactBuildRunView =
                                        (card.artifactTarget !== undefined ? artifactBuildRuns[card.artifactTarget] : undefined) ?? {status: "idle"};
                        const artifactPreview: ArtifactPreviewRunView =
                                        (card.artifactTarget !== undefined ? artifactPreviews[card.artifactTarget] : undefined) ?? {status: "loading"};
                        const addedToProjects = artifactBuildRun.status === "ok" && addedToProjectPaths.has(artifactBuildRun.result.outputPath);
                        let recoveryRequested = false;
                        if (card.kind === "outcomeLibrary") {
                            recoveryRequested = recoveryRequest !== undefined && (typeof recoveryRequest.generation === "string" || typeof recoveryRequest.maxOutcomeSpaceSize === "string" || typeof recoveryRequest.libraryId === "string");
                        } else if (card.artifactTarget !== undefined) {
                            recoveryRequested = recoveryRequest?.target === card.artifactTarget;
                        } else if (card.deploymentTarget !== undefined) {
                            recoveryRequested = recoveryRequest?.targetId === card.deploymentTarget.id;
                        }

                        return (
                            <TargetCard
                                key={card.id}
                                card={card}
                                initiallyOpened={kind === "buildArtifact" && card.id === primaryCards.find((candidate) => candidate.supported)?.id}
                                recoveryRequest={recoveryRequested ? recoveryRequest : undefined}
                                defaultModeName={defaultModeName}
                                outcomeLibraryRun={outcomeLibraryRun}
                                outcomeLibraryFreshness={outcomeLibraryFreshness}
                                outcomeLibraryPreflight={outcomeLibraryPreflight}
                                onGenerateOutcomeLibrary={handleGenerateOutcomeLibrary}
                                onCancelOutcomeLibrary={handleCancelOutcomeLibrary}
                                onResumeOutcomeLibrary={handleResumeOutcomeLibrary}
                                onFeatureOutcomeLibraryRecoveryAction={onFeatureOutcomeLibraryRecoveryAction}
                                onInspectOutcomeLibrary={(libraryDir) => openAndNavigate(libraryDir).catch((error: unknown) => setArtifactActionError(errorMessage(error)))}
                                outcomeLibraryGenerationOptions={outcomeLibraryGenerationOptions}
                                onOutcomeLibraryGenerationOptionsChange={setOutcomeLibraryGenerationOptions}
                                deployment={deployment}
                                onOpenFolder={handleOpenFolder}
                                artifactPreview={artifactPreview}
                                artifactBuildRun={artifactBuildRun}
                                onBuildArtifact={handleBuildArtifact}
                                onCancelArtifactBuild={handleCancelArtifactBuild}
                                artifactDestination={card.artifactTarget === undefined ? "" : artifactDestinations[card.artifactTarget] ?? ""}
                                onArtifactDestinationChange={(target, destination) => {
                                    // Also guard picker callbacks opened before the job started.
                                    if (artifactActiveBuilds.current[target]) return;
                                    artifactRunVersions.current[target] = (artifactRunVersions.current[target] ?? 0) + 1;
                                    clearTimeout(artifactBuildPollTimers.current[target]);
                                    setArtifactBuildRuns((runs) => ({...runs, [target]: {status: "idle"}}));
                                    revokeArtifactPreview(target);
                                    setArtifactDestinations((destinations) => ({...destinations, [target]: destination}));
                                }}
                                onOpenAsProject={(result) => handleOpenArtifactAsProject(card.artifactTarget!, result)}
                                onAddToProjects={handleAddArtifactToProjects}
                                addedToProjects={addedToProjects}
                                onRevealOutput={handleRevealOutput}
                                outputActionsUnavailable={outputActionsUnavailable}
                                onCopyPath={copyOutputPath}
                            />
                        );
                    };
                    const groupContent = (() => {
                        if (groupCards.length === 0) return emptyGroup;
                        if (kind === "buildArtifact") {
                            return (
                                <>
                                    {primaryCards.map((card) => renderTargetCard(card))}
                                    {developerCards.length > 0 && (
                                        <CollapsiblePageSection
                                            legend="Developer outputs"
                                            summary={`TypeScript game package, Stake Engine export and portably compiled WASM (${developerCards.length}) — not needed for a math review.`}
                                        >
                                            {developerCards.map((card) => renderTargetCard(card))}
                                        </CollapsiblePageSection>
                                    )}
                                </>
                            );
                        }
                        return groupCards.map((card) => renderTargetCard(card));
                    })();
                    return (
                        <PageSection key={kind} legend={GROUP_LABELS[kind].legend}>
                            <Text size="sm" c="dimmed" mb="sm">
                                {GROUP_LABELS[kind].blurb}
                            </Text>
                            {kind !== "remoteDeployment" && artifactTargetsView.status !== "loaded" && (
                                artifactTargetsView.status === "pending"
                                    ? <LoadingState label="Discovering output formats…" />
                                    : <ErrorState message={artifactTargetsView.message} />
                            )}
                            {(kind === "remoteDeployment" || artifactTargetsView.status === "loaded" || artifactTargetsView.targets !== undefined && groupCards.length > 0) && groupContent}
                        </PageSection>
                    );
                })
            )}
            <PageSection legend="Certification and audit">
                <div data-pokie-certification-help="true">
                    <Text size="sm" c="dimmed">
                        Certification is separate from exact math: build a runnable game package first. PAR is a
                        math-review snapshot, not a certification pack.
                    </Text>
                    <AdvancedDisclosure label="where certification and provably-fair live">
                        <Text size="sm" c="dimmed">
                            Certification and Provably Fair appear once Studio has a runnable game package; Certification
                            can also open a native outcome table. A bare game design or a PAR workbook is not a runtime
                            package. Build a game package from Developer outputs, open it as a project, then use
                            Certification there and select its outcome-library folder for model-bound evidence.
                        </Text>
                    </AdvancedDisclosure>
                    <Anchor href="#/docs/certification-pack" size="sm" mt={6} display="block">
                        Read the certification guide
                    </Anchor>
                </div>
            </PageSection>
        </div>
    );
}
