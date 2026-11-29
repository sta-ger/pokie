import {WASM_EXECUTION_BOUNDARY} from "../../../../../src/wasm/PokieWasmRuntimeApi";
import {isSupersededSimulationRecovery, latestCompletedSimulationAt} from "../../domain/interpret/SimulationRecovery";
import {Alert, Anchor, Button, Stack, Table, Text, Title} from "@mantine/core";
import {useDocumentTitle} from "@mantine/hooks";
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import {Link, useLocation, useNavigate, useParams} from "react-router-dom";
import {
    buildReportDownloadUrl,
    closeProject,
    getReplay,
    getGameModel,
    getReport,
    getExactMath,
    inspectProject,
    inspectReplayArtifact,
    checkNativePickerAvailability,
    revealOutputPath,
    listRecentSpins,
    listReplays,
    listReports,
    validateProject,
    ProjectTransitionConflict,
} from "../../api/apiClient";
import type {GamePackageInspectionReport, RoundRecordJson, StudioJobView, StudioProjectCapability, StudioSimulationReportListEntry} from "../../api/types";
import {useStudioApi} from "../../context/StudioApiProvider";
import {errorMessage} from "../../domain/errorMessage";
import {
    BLUEPRINT_BUILD_CAPABILITY,
    describeCapability,
    describeValidationSummary,
    OUTCOME_LIBRARY_READ_CAPABILITY,
    OUTCOME_SOURCE_SAMPLE_CAPABILITY,
    PAR_WORKBOOK_EXCHANGE_CAPABILITY,
    describeProjectType,
    RUNTIME_EXECUTE_CAPABILITY,
    WASM_RUNTIME_PLAY_CAPABILITY,
    WASM_RUNTIME_REPLAY_CAPABILITY,
    STAKE_ADAPTER_EXCHANGE_CAPABILITY,
    type ProjectHeaderView,
    type ProjectValidationView,
} from "../../domain/interpret/ProjectDashboard";
import {resolveReplayArtifact, describeReplayComparison, describeReplayList, describeReplayResult, isReplayActive, type ReplayListView} from "../../domain/interpret/Replay";
import {describeReportsList, type ReportListView} from "../../domain/interpret/Reports";
import {describeRecentSpinsList, type RecentSpinsListView} from "../../domain/interpret/Runtime";
import {describeSimulationReport, isSimulationActive} from "../../domain/interpret/Simulation";
import {isProjectTab, legacyProjectRouteMigration, migrationSearch, type ProjectTab} from "../../domain/projectRouteMigration";
import {describeReplayActionError} from "../../domain/replayActionError";
import {isSupersededExactOutcomeLibraryJob} from "../../domain/exactMathRecovery";
import {getSimulationRoundsError} from "../../domain/simulationRounds";
import {useConfirm} from "../../hooks/useConfirm";
import {useNavigationBlockerConfirm} from "../../hooks/useNavigationBlockerConfirm";
import {useDeploymentManager} from "../../hooks/useDeploymentManager";
import {useDoubleSubmitGuard} from "../../hooks/useDoubleSubmitGuard";
import {usePlaySession} from "../../hooks/usePlaySession";
import {useProjectContext} from "../../hooks/useProjectContext";
import {useProjectJobs} from "../../hooks/useProjectJobs";
import type {GuardedAction} from "../../hooks/useDesignNavigationGuard";
import {useOpenProject} from "../../hooks/useOpenProject";
import {useReplayPoll} from "../../hooks/useReplayPoll";
import {useSimulationPoll} from "../../hooks/useSimulationPoll";
import {ErrorState} from "../common/ErrorState";
import {JobCard} from "../common/JobCard";
import {JobObservationNotice} from "../common/JobObservationNotice";
import {LoadingState} from "../common/LoadingState";
import {AdvancedDisclosure} from "../common/AdvancedDisclosure";
import {AppShellLayout} from "../layout/AppShellLayout";
import {NavTabs, type NavTabItem} from "../layout/NavTabs";
import {CertificationTab} from "./CertificationTab";
import {ExportDeployTab} from "./ExportDeployTab";
import {GameModelTab} from "./GameModelTab";
import {OutcomeSourceOverview} from "./OutcomeSourceOverview";
import {OptimizationPanel} from "./OptimizationPanel";
import {OverviewTab} from "./OverviewTab";
import {PlayTab} from "./PlayTab";
import {ProvablyFairTab} from "./ProvablyFairTab";
import {ReplayTab, type ExpectedReplayState} from "./ReplayTab";
import {SimulationTab, type ReportDetailState} from "./SimulationTab";

// The game-facing workflows (Play, Simulation, Replay and Build/Export) need
// the loaded project to actually be runnable in-process. A "tsPackage" project carries
// RUNTIME_EXECUTE_CAPABILITY itself; a "blueprint" project never does (see RUNTIME_EXECUTE_CAPABILITY's
// own doc comment), but Studio always materializes it into a runnable tsPackage before loading it, so
// BLUEPRINT_BUILD_CAPABILITY is an equally sufficient signal here -- either one unlocks this whole group.
// A PAR workbook likewise reaches the same runtime through the shared planner's private import-to-Blueprint
// stage. Its exchange capability is intentionally only a reachability signal here: Stake and WASM retain
// their distinct capabilities and never acquire a runnable-runtime affordance.
const RUNTIME_CAPABLE_CAPABILITIES: StudioProjectCapability[] = [
    BLUEPRINT_BUILD_CAPABILITY,
    RUNTIME_EXECUTE_CAPABILITY,
    PAR_WORKBOOK_EXCHANGE_CAPABILITY,
];

const PLAYABLE_CAPABILITIES: StudioProjectCapability[] = [...RUNTIME_CAPABLE_CAPABILITIES, WASM_RUNTIME_PLAY_CAPABILITY];
const REPLAYABLE_CAPABILITIES: StudioProjectCapability[] = [...RUNTIME_CAPABLE_CAPABILITIES, WASM_RUNTIME_REPLAY_CAPABILITY];

// Play/Simulation/Replay each reach a resolved "outcomeLibrary" project through its own real OutcomeSource
// adapters (StudioPlayService/StudioSimulationService/StudioReplayExecutionService), never loadPokieGame --
// see OUTCOME_SOURCE_SAMPLE_CAPABILITY's own doc comment. Added to (never replacing) RUNTIME_CAPABLE_CAPABILITIES
// so a runtime-executable project keeps reaching these sections exactly as before.
const OUTCOME_SOURCE_SAMPLE_CAPABLE_CAPABILITIES: StudioProjectCapability[] = [...PLAYABLE_CAPABILITIES, OUTCOME_SOURCE_SAMPLE_CAPABILITY];
const OUTCOME_SOURCE_REPLAY_CAPABLE_CAPABILITIES: StudioProjectCapability[] = [...REPLAYABLE_CAPABILITIES, OUTCOME_SOURCE_SAMPLE_CAPABILITY];

// What Build/Export needs to be reachable at all -- either runtime-executable (able to generate/build/export
// its own outputs) or already *is* a canonical outcome-source project ExportDeployTargets.ts's own capability-
// driven cards already know how to read from (OUTCOME_LIBRARY_READ_CAPABILITY: republish/export an existing
// native library; STAKE_ADAPTER_EXCHANGE_CAPABILITY: republish an existing Stake Engine export;
// PAR_WORKBOOK_EXCHANGE_CAPABILITY: republish an existing PAR workbook through the native file-save
// destination card) -- see that module's own describeArtifactBuildTargetCards.
const BUILD_EXPORT_CAPABLE_CAPABILITIES: StudioProjectCapability[] = [
    ...RUNTIME_CAPABLE_CAPABILITIES,
    OUTCOME_LIBRARY_READ_CAPABILITY,
    STAKE_ADAPTER_EXCHANGE_CAPABILITY,
    PAR_WORKBOOK_EXCHANGE_CAPABILITY,
];

// Certification consumes an explicitly selected native library, optionally bound to the opened
// executable package as its model. Keep the package open so modelSource="." retains that authority;
// opening the library instead must not turn its directory into a package. Buildability alone does
// not grant this workflow: Blueprint/PAR projects first build and open a runtime package.
const CERTIFICATION_CAPABLE_CAPABILITIES: StudioProjectCapability[] = [RUNTIME_EXECUTE_CAPABILITY, OUTCOME_LIBRARY_READ_CAPABILITY];

// Provably Fair is an integration/runtime operation, not a generic project-quality claim. It is
// deliberately unavailable to Blueprints, which have no live runtime integration until built.
const PROVABLY_FAIR_CAPABLE_CAPABILITIES: StudioProjectCapability[] = [RUNTIME_EXECUTE_CAPABILITY];

type ProjectTabDescriptor = NavTabItem<ProjectTab> & {
    // undefined -- always reachable once a project is loaded (Overview). A non-empty list -- reachable
    // only once the loaded project's own resolved capabilities include at least one of them.
    requiredCapabilities?: StudioProjectCapability[];
};

// The full vocabulary of Project Dashboard sections, in the order the capability-driven nav below
// picks from -- there is no standalone "Validate" section any more: validation is now automatic
// diagnostics folded into Overview itself (see OverviewTab), run on load and re-run on demand, not a
// separate click-to-check tab. Every entry but Overview/Game Model carries `requiredCapabilities` --
// what actually decides whether it's offered (see isTabSupported below), never just "the dashboard
// loaded at all". Overview, Game Model, Play, Simulation, Replay, and Build/Export are the
// workspace's primary information architecture, in that order. They are deliberately ungrouped:
// Replay and Build/Export are ordinary production workflows, not "Advanced" escape hatches.
//
// "gameModel"/GameModelTab has no `requiredCapabilities`, same as Overview -- it's a View Mode reading
// of GET /api/project/gameModel's own resolved-project-type-aware projection (see buildProjectGameModel's
// own doc comment), which is meaningful (if only to truthfully report "not available") for every loaded
// project type, not gated behind BLUEPRINT_BUILD_CAPABILITY/RUNTIME_EXECUTE_CAPABILITY the way the
// runtime-operation tabs below are.
//
// "play"/PlayTab is Studio's own -- and only -- game mode -- materializes/loads the project as needed
// and creates a real session directly in Studio's own backend, no server/host/port/API to set up. It's
// deliberately ungrouped (not "Advanced") alongside Overview/Simulation: playing the game is the primary
// thing a project workspace is for. Also reachable for a resolved "outcomeLibrary" project (see
// OUTCOME_SOURCE_SAMPLE_CAPABLE_CAPABILITIES) -- StudioPlayService already plays it through its own real
// OutcomeLibraryFolderOutcomeSource adapter.
//
// "exportDeploy"/ExportDeployTab (labeled "Build/Export") is the sole Studio build surface -- the old
// standalone Deployment/Stake Engine Export/Outcome Libraries workspaces (each its own Stepper-driven
// workflow) have been removed: every builder they used to own is one of Build/Export's own cards (see
// ExportDeployTargets.ts) except Outcome Libraries' own select-an-existing-library/inspect/compare tools,
// which have no Build/Export equivalent yet -- only generating a fresh library does. A deep link to an old
// route lands on Overview with an explicit unavailable explanation (see legacyProjectRouteMigration), rather
// than silently changing an inspect/compare task into generation. Also reachable for a resolved "outcomeLibrary"/"stakeAdapter"
// project (see BUILD_EXPORT_CAPABLE_CAPABILITIES) -- an outcome library or Stake Engine export can
// republish its canonical outcome source, while a PAR workbook can republish itself through its .xlsx
// file-save card.
//
// "overview" carries no `requiredCapabilities` -- it's always reachable once a project is loaded, but its
// own *content* still varies by resolved type (OverviewTab for a "loaded" project; OutcomeSourceOverview's
// own canonical reader/analysis/draw for an "outcome-source" one) -- see the render tree below, never a
// second, capability-gated tab of its own.
const ALL_PROJECT_TABS: ProjectTabDescriptor[] = [
    {value: "overview", label: "Overview", auditControlId: "project-tab:overview"},
    {value: "gameModel", label: "Game design", auditControlId: "project-tab:gameModel"},
    {value: "play", label: "Play", auditControlId: "project-tab:play", requiredCapabilities: OUTCOME_SOURCE_SAMPLE_CAPABLE_CAPABILITIES},
    {value: "simulation", label: "Simulation", auditControlId: "project-tab:simulation", requiredCapabilities: OUTCOME_SOURCE_SAMPLE_CAPABLE_CAPABILITIES},
    {value: "replay", label: "Replay", auditControlId: "project-tab:replay", requiredCapabilities: OUTCOME_SOURCE_REPLAY_CAPABLE_CAPABILITIES},
    {value: "exportDeploy", label: "Build/Export", auditControlId: "project-tab:exportDeploy", requiredCapabilities: BUILD_EXPORT_CAPABLE_CAPABILITIES},
    {value: "certification", label: "Certification", auditControlId: "project-tab:certification", requiredCapabilities: CERTIFICATION_CAPABLE_CAPABILITIES},
    {value: "provablyFair", label: "Provably Fair", auditControlId: "project-tab:provablyFair", requiredCapabilities: PROVABLY_FAIR_CAPABLE_CAPABILITIES},
];

// A project-opening error can happen before this route has safely established which project is
// active. Returning to the project list must therefore only navigate: unlike Close project, it must
// never mutate the server's current project or discard in-progress work that may still be active.
function ProjectOpeningErrorState({message, detail, onReturnToProjects}: {message: string; detail?: string; onReturnToProjects: () => void}) {
    return (
        <div>
            <ErrorState message={message} detail={detail} />
            <Button variant="default" mt="sm" onClick={onReturnToProjects}>
                Go to Your projects
            </Button>
        </div>
    );
}

// A route with a project root must remount the dashboard when browser history changes that root.
// ProjectDashboardPage owns several long-lived runtime hooks, and retaining an A instance while the
// server has already switched to B would leave A's session/run identifiers actionable against B.
function decodeProjectRouteRoot(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

export function ProjectDashboardRoute() {
    const {projectRoot: encodedProjectRoot} = useParams<{projectRoot: string}>();
    // Project locations are encoded into the scoped URL.  Preserve the
    // server's native path when a rendered tab refreshes its context; passing
    // the encoded segment back to the opener turns every slash into `%2F`
    // again and makes a keyboard navigation look like a missing project.
    const projectRoot = encodedProjectRoot === undefined ? undefined : decodeProjectRouteRoot(encodedProjectRoot);
    return <ProjectDashboardPage key={projectRoot ?? "current-project"} requestedProjectRoot={projectRoot} />;
}

// Legacy `/project/:tab` links contain no project identity. Resolve the server's current project
// in this deliberately state-free route first, then scope its *native* history entry before the
// dashboard (and its session/run/error state) can mount. This makes every rendered project dashboard
// derive from a project-scoped route, including direct links from older Studio versions.
export function LegacyProjectDashboardRoute() {
    const {tab} = useParams<{tab: string}>();
    const navigate = useNavigate();
    const {header} = useProjectContext();
    const activeTab = isProjectTab(tab) ? tab : (legacyProjectRouteMigration(tab)?.destination ?? "overview");
    const upgradeStartedRef = useRef(false);

    // Replace the legacy entry through the data router. Native history.replaceState() changes the hash
    // without updating createHashRouter's tracked location/key, which leaves its history index stale
    // when the browser later traverses this entry and can strand the native Forward branch. Router-owned
    // replacement preserves the entry's position while keeping both histories synchronized. The
    // stateful dashboard never mounts from the ambiguous route.
    const projectRoot = header.status === "empty" ? undefined : header.projectRoot;
    useLayoutEffect(() => {
        if (!upgradeStartedRef.current && projectRoot !== undefined && projectRoot !== "") {
            upgradeStartedRef.current = true;
            const scopedPath = `/project/${encodeURIComponent(projectRoot)}/${activeTab}${migrationSearch(tab)}`;
            navigate(scopedPath, {replace: true});
        }
    }, [activeTab, navigate, projectRoot, tab]);

    if (header.status === "error" && projectRoot === "") {
        return <ProjectOpeningErrorState message={header.message} detail={header.errorDetail} onReturnToProjects={() => navigate("/home/projects")} />;
    }

    return <LoadingState label="Resolving project…" />;
}

// Whether `tab` is actually reachable for the loaded project. A tab with no `requiredCapabilities`
// (Overview) is always supported; everything else needs the project to be resolved -- "loaded" or
// "outcome-source" alike, the only two ProjectHeaderView statuses that carry a `capabilities` array at
// all ("loading"/"error"/"empty" have none to check) -- and to carry at least one of the capabilities
// it lists. Treating "outcome-source" the same as "loaded" here is what makes a resolved "outcomeLibrary"/
// "stakeAdapter" project reach the same capability-gated tab set every other project type does, rather
// than a special-cased page of its own.
function isTabSupported(tab: ProjectTabDescriptor, header: ProjectHeaderView): boolean {
    if (tab.requiredCapabilities === undefined) {
        return true;
    }
    return (
        (header.status === "loaded" || header.status === "outcome-source" || header.status === "artifact") &&
        tab.requiredCapabilities.some((capability) => header.capabilities.includes(capability))
    );
}

// The nav items NavTabs actually renders -- filtered solely by isTabSupported above (a project that
// isn't actually runnable has nothing for a runtime-dependent section to show).
function visibleProjectTabs(header: ProjectHeaderView): NavTabItem<ProjectTab>[] {
    return ALL_PROJECT_TABS.filter((tab) => isTabSupported(tab, header));
}

// The explicit diagnostic a deep link to an unsupported operation shows instead of ever mounting that
// tab's own workflow component (see the render tree below) -- mirrors
// describeUnsupportedProjectOperation's own "missing capability" framing (see src/project/
// describeUnsupportedProjectOperation.ts) but for a frontend tab rather than a PokieOperation, since
// studio-client has no dependency on that package (same convention as BLUEPRINT_BUILD_CAPABILITY's own
// doc comment).
function describeUnsupportedTabMessage(tab: ProjectTabDescriptor): string {
    const need = (tab.requiredCapabilities ?? []).map(describeCapability).join(" or ");
    return `"${tab.label}" isn't available for this project -- it requires: ${need}.`;
}

// The page title/breadcrumb label -- a "loaded" project shows its own game identity (id/name/version
// live on the header itself); an "outcome-source" project has no such identity of its own (see
// ProjectHeaderView's own doc comment on why), so this falls back to its resolved ProjectType's own
// label (e.g. "Outcome library", "Stake Engine export") instead of a generic "Project" placeholder.
function describeProjectName(header: ProjectHeaderView): string {
    if (header.status === "loaded") {
        return header.name;
    }
    if (header.status === "outcome-source") {
        return describeProjectType(header.type as Exclude<typeof header.type, "wasm">);
    }
    if (header.status === "artifact") {
        return header.type === "wasm" ? describeProjectType(header.type, header.wasmPresentation) : describeProjectType(header.type);
    }
    return "Project";
}

// The declared component contract comes from GET /api/project/inspect. It is
// metadata inspection only: canonical artifacts remain runnable through the
// ordinary capability-driven dashboard, while legacy sidecar-only components
// remain on their read-only inspection presentation.
function WasmManifestInspection({projectRoot, summary}: {projectRoot: string; summary: string}) {
    const fetchImpl = useStudioApi();
    const [inspection, setInspection] = useState<GamePackageInspectionReport>();
    const [error, setError] = useState<string>();

    useEffect(() => {
        let active = true;
        inspectProject(fetchImpl).then(
            (result) => {
                if (active) setInspection(result);
            },
            (reason: unknown) => {
                if (active) setError(errorMessage(reason));
            },
        );
        return () => {
            active = false;
        };
    // The API's inspection is scoped to Studio's current project rather than
    // carrying a path in its URL.  Re-read it when that current component
    // changes; otherwise switching directly between two WASM components
    // would retain the first component's declared metadata in this mounted
    // overview panel.
    }, [fetchImpl, projectRoot]);

    if (error !== undefined) return <ErrorState message={error} />;
    if (inspection === undefined) return <LoadingState label="Reading WASM package info…" />;
    if (!inspection.valid || inspection.wasmManifest === undefined) return <ErrorState message={inspection.error ?? "The WASM package info is unavailable for inspection."} />;

    const {component, schemaVersion, serialization, host, capabilities, minPokieVersion, artifact} = inspection.wasmManifest;
    return (
        <div>
            <Text mb="sm">{summary}</Text>
            <Table withRowBorders={false} aria-label="Declared WASM package info">
                <Table.Tbody>
                    <Table.Tr><Table.Th>Component ID</Table.Th><Table.Td>{component.id}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>Component version</Table.Th><Table.Td>{component.version}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>Schema version</Table.Th><Table.Td>{schemaVersion}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>Session serialization</Table.Th><Table.Td>{serialization.session}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>Play serialization</Table.Th><Table.Td>{serialization.play}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>State serialization</Table.Th><Table.Td>{serialization.state}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>RNG host link</Table.Th><Table.Td>{host.rng}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>Host services</Table.Th><Table.Td>{host.services.length === 0 ? "None declared" : host.services.join(", ")}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>Supported actions</Table.Th><Table.Td>{capabilities.length === 0 ? "None declared" : capabilities.join(", ")}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Th>Minimum POKIE version</Table.Th><Table.Td>{minPokieVersion ?? "Not declared"}</Table.Td></Table.Tr>
                    {artifact !== undefined && <>
                        <Table.Tr><Table.Th>Output format</Table.Th><Table.Td>{artifact.format}</Table.Td></Table.Tr>
                        <Table.Tr><Table.Th>WASM interface version</Table.Th><Table.Td>{artifact.abiVersion}</Table.Td></Table.Tr>
                        <Table.Tr><Table.Th>Host connector</Table.Th><Table.Td>{artifact.adapter}</Table.Td></Table.Tr>
                        <Table.Tr><Table.Th>File size</Table.Th><Table.Td>{artifact.bytes}</Table.Td></Table.Tr>
                        <Table.Tr><Table.Th>File SHA-256</Table.Th><Table.Td style={{overflowWrap: "anywhere"}}>{artifact.sha256}</Table.Td></Table.Tr>
                        <Table.Tr><Table.Th>Configuration hash</Table.Th><Table.Td style={{overflowWrap: "anywhere"}}>{artifact.configurationHash}</Table.Td></Table.Tr>
                    </>}
                </Table.Tbody>
            </Table>
        </div>
    );
}

// Mirrors the old app's own showProjectDashboard: every tab's data-loading hook lives here, at the page
// level, and stays mounted regardless of which tab is currently visible -- switching tabs only changes
// what's rendered, never what's running. This matters because the old app kept every section in the DOM
// simultaneously (just hidden via CSS), so a Simulation/Replay run (or an in-flight Deployment request)
// was never interrupted by looking at a different tab; conditionally *mounting* only the active tab's
// hook would silently cancel that background work, which this file exists specifically to avoid.
export function ProjectDashboardPage({requestedProjectRoot}: {requestedProjectRoot?: string} = {}) {
    const fetchImpl = useStudioApi();
    const navigate = useNavigate();
    const location = useLocation();
    const confirm = useConfirm();
    const {tab} = useParams<{tab: string}>();
    const requestedMigration = legacyProjectRouteMigration(tab);
    const activeTab: ProjectTab = isProjectTab(tab) ? tab : (requestedMigration?.destination ?? "overview");
    const migratedFrom = new URLSearchParams(location.search).get("migrated");
    const migration = legacyProjectRouteMigration(migratedFrom ?? undefined);
    const autoComputeExactMath = (location.state as {exactMathAfterOpen?: boolean} | null)?.exactMathAfterOpen === true;
    const focusOptimize = (location.state as {focusOptimize?: boolean} | null)?.focusOptimize === true;
    const optimizeFocusKeyRef = useRef<string | undefined>(undefined);
    const navigationRequestIdRef = useRef(0);
    const [navigationLifecycle, setNavigationLifecycle] = useState<{tab: ProjectTab; status: "loading" | "rendered" | "error"; message?: string; retryTab?: ProjectTab}>({tab: activeTab, status: "rendered"});
    // This generation is deliberately shared by a completed durable operation
    // and a public tab transition. A capability-changing operation must refresh
    // the product-owned context before its dependent tab can be selected; the
    // tab transition repeats that same boundary rather than trusting a cached
    // page header from before the user's latest action.
    const [contextRefreshGeneration, setContextRefreshGeneration] = useState(0);
    const contextRefreshGenerationRef = useRef(0);
    const [pendingNavigation, setPendingNavigation] = useState<{requestId: number; tab: ProjectTab; refreshGeneration: number} | undefined>();
    const {header, refreshError, completedRefreshGeneration, failedRefreshGeneration, renderedTerminal} = useProjectContext(requestedProjectRoot, contextRefreshGeneration);
    // The active tab lives in the URL (`/project/:tab`, see routes.tsx) so refresh/back-forward/direct
    // links land on the right section; every existing call site below still just calls `setActiveTab(x)`,
    // now implemented as a navigation instead of local state.
    const setActiveTab = useCallback(
        (value: ProjectTab): void => {
            const requestId = ++navigationRequestIdRef.current;
            // A workflow selection itself is capability-dependent.  Request a
            // fresh generation even when no durable receipt is already
            // refreshing the context, then keep the current terminal screen
            // in place until that exact generation has rendered terminally.
            // Navigating first exposed a form against the previous context
            // while its own revalidation was still loading.
            const refreshGeneration = contextRefreshGenerationRef.current + 1;
            contextRefreshGenerationRef.current = refreshGeneration;
            setNavigationLifecycle({tab: value, status: "loading"});
            // Do not let a dependent workflow mount against the header that
            // preceded either a durable operation or this tab selection. The
            // target is held until its exact generation is terminally
            // rendered; a request receipt alone cannot select a stale form.
            setPendingNavigation({requestId, tab: value, refreshGeneration});
            setContextRefreshGeneration(refreshGeneration);
        },
        [],
    );

    useEffect(() => {
        if (
            pendingNavigation !== undefined &&
            pendingNavigation.requestId === navigationRequestIdRef.current &&
            failedRefreshGeneration === pendingNavigation.refreshGeneration &&
            renderedTerminal?.generation === pendingNavigation.refreshGeneration &&
            renderedTerminal.outcome === "failed" &&
            renderedTerminal.header === header
        ) {
            // Keep the current workflow selected and expose the freshly
            // rendered context diagnostic when its prerequisite cannot be
            // revalidated. A failed request must not turn into a stale route.
            setNavigationLifecycle({tab: activeTab, status: "error", message: refreshError ?? (header.status === "error" ? header.message : "The project context could not be refreshed."), retryTab: pendingNavigation.tab});
            setPendingNavigation(undefined);
            return;
        }
        // A newer refresh is not evidence for this selection: it may belong
        // to another terminal job and its header can be committed before the
        // generation this tab requested.  The target workflow is therefore
        // released only by its exact post-commit context receipt.
        // The numerical acknowledgement is intentionally accompanied by the
        // exact terminal header object committed for it.  A retained number
        // from an earlier refresh must not release a dependent tab while a
        // newer generation is loading or while React is rendering another
        // terminal context.
        if (
            pendingNavigation === undefined ||
            completedRefreshGeneration !== pendingNavigation.refreshGeneration ||
            renderedTerminal?.generation !== pendingNavigation.refreshGeneration ||
            renderedTerminal.outcome !== "completed" ||
            renderedTerminal.header !== header
        ) {
            return;
        }
        if (pendingNavigation.requestId !== navigationRequestIdRef.current) {
            return;
        }
        const routePrefix = requestedProjectRoot === undefined ? "/project" : `/project/${encodeURIComponent(requestedProjectRoot)}`;
        navigate(`${routePrefix}/${pendingNavigation.tab}`);
        setNavigationLifecycle({tab: pendingNavigation.tab, status: "rendered"});
        setPendingNavigation(undefined);
    }, [activeTab, completedRefreshGeneration, failedRefreshGeneration, header, navigate, pendingNavigation, refreshError, renderedTerminal, requestedProjectRoot]);

    // Keep the URL as understandable as the view.  Home already replaces unknown sections with its
    // default route; doing the same for a project means a stale bookmark/reload never leaves an
    // apparently-valid, but permanently unselectable, section in browser history.
    useEffect(() => {
        if (isProjectTab(tab)) {
            return;
        }
        const routePrefix = requestedProjectRoot === undefined ? "/project" : `/project/${encodeURIComponent(requestedProjectRoot)}`;
        const destination = requestedMigration?.destination ?? "overview";
        navigate(`${routePrefix}/${destination}${migrationSearch(tab)}`, {replace: true});
    }, [navigate, requestedMigration, requestedProjectRoot, tab]);

    // An error header still names the attempted path, but the server has no active project. Do not
    // treat that path as an open project: job polling against /api/project/jobs would return 409 and
    // the dashboard would report a fake "Connection to Studio lost" beside the real opening error.
    const projectKey =
        header.status === "loaded" || header.status === "outcome-source" || header.status === "artifact"
            ? header.projectRoot
            : undefined;
    const [projectGeneration, setProjectGeneration] = useState(0);
    useEffect(() => {
        setProjectGeneration((previous) => previous + 1);
    }, [projectKey]);
    const commonJobs = useProjectJobs(fetchImpl, projectKey, projectGeneration);
    const projectJobs = commonJobs.jobs;
    const dismissProjectJob = commonJobs.dismiss;
    // An interrupted exact-table receipt can outlive the table it failed to report: the generator may
    // have published successfully, or another Studio process may have completed the same saved design.
    // Before leaving an orange "Interrupted" card on every tab, ask whether the saved table is current.
    // If it is, the receipt is historical noise and can be dismissed; if not, the card (and its Retry)
    // remains the honest next action.
    const supersededExactJobCheckedAt = useRef(new Map<string, number>());
    const supersededExactJobChecks = useRef(new Set<string>());
    useEffect(() => {
        const candidates = projectJobs.filter((job) =>
            job.operation === "outcome-library-generation"
            && job.status === "recovery-required"
            && !supersededExactJobChecks.current.has(job.id)
            && Date.now() - (supersededExactJobCheckedAt.current.get(job.id) ?? 0) >= 30_000);
        if (candidates.length === 0) return;
        for (const job of candidates) {
            supersededExactJobChecks.current.add(job.id);
            supersededExactJobCheckedAt.current.set(job.id, Date.now());
        }
        getExactMath(fetchImpl).then((view) => {
            if (view.status !== "ok") return;
            for (const job of candidates) {
                if (isSupersededExactOutcomeLibraryJob(job, projectKey ?? "", view.libraryDir, view.modeName)) {
                    dismissProjectJob(job.id);
                }
            }
        }).catch(() => undefined).finally(() => {
            for (const job of candidates) supersededExactJobChecks.current.delete(job.id);
        });
    }, [dismissProjectJob, fetchImpl, projectJobs, projectKey]);
    // A completed simulation is the authoritative successor of an older interrupted run. Keep the
    // recovery record available under Finished operations, but never let it present stale 0/N
    // progress or a "needs attention" banner beside a report that already finished.
    const latestCompletedAt = latestCompletedSimulationAt(commonJobs.jobs);
    const simulation = useSimulationPoll();
    const releaseSimulationRestoration = simulation.releaseRestoration;
    const refreshJobs = commonJobs.refresh;
    useEffect(() => {
        refreshJobs();
    }, [activeTab, refreshJobs]);
    const capabilityRefreshJobsRef = useRef(new Set<string>());
    useEffect(() => {
        // A terminal durable record is the only product-owned signal that an
        // operation may have changed project capabilities, artifacts, or its
        // dependent workflow's preconditions. Revalidate after *every*
        // terminal operation (not just Outcome Library generation) so each
        // rendered receipt and the next enabled public control derive from
        // the same current server context.
        const terminalJobs = commonJobs.jobs.filter((job) =>
            ["completed", "success", "failed", "cancelled", "recovery-required"].includes(job.status) &&
            !capabilityRefreshJobsRef.current.has(job.id),
        );
        if (terminalJobs.length === 0) return;
        // Job discovery returns retained history as one list. Mark the whole
        // observed terminal batch before refreshing so an initial list of
        // receipts produces one coherent context revalidation, rather than a
        // cascade of unmounting refreshes between dependent controls.
        terminalJobs.forEach((job) => capabilityRefreshJobsRef.current.add(job.id));
        const refreshedGeneration = contextRefreshGenerationRef.current + 1;
        contextRefreshGenerationRef.current = refreshedGeneration;
        // Refresh generations supersede an in-flight request.  If a durable
        // terminal record starts the newer refresh while a tab selection is
        // still held, keep that selection attached to the replacement
        // generation rather than allowing a stale earlier receipt to release
        // it (or leaving it permanently held after React cancels that older
        // request).
        setPendingNavigation((pending) => pending === undefined ? undefined : {...pending, refreshGeneration: refreshedGeneration});
        setContextRefreshGeneration(refreshedGeneration);
    }, [commonJobs.jobs]);
    // Build/Export can provide a richer, operation-specific presentation for
    // one Outcome Library job. Keep that ownership at durable-job granularity:
    // concurrent destinations and retained history must continue through the
    // common cards instead of disappearing with the whole operation.
    const [featureOwnedOutcomeLibraryJobId, setFeatureOwnedOutcomeLibraryJobId] = useState<string | undefined>();
    const handleFeatureOwnedOutcomeLibraryJobChange = useCallback((jobId: string | undefined): void => {
        setFeatureOwnedOutcomeLibraryJobId(jobId);
    }, []);
    const [recoveryJob, setRecoveryJob] = useState<(Pick<StudioJobView, "operation" | "request"> & {id?: string}) | undefined>();
    // Simulation recovery is a pending Configure handoff, not durable view
    // authority. A newer submission or report selection consumes it; tab
    // remounts must then derive their view from that newer result instead.
    const consumeSimulationRecovery = useCallback(() => {
        setRecoveryJob(job => job?.operation.includes("simulation") ? undefined : job);
    }, []);
    const [newSessionRecoveryRequested, setNewSessionRecoveryRequested] = useState(false);
    const [jobProjectOpeningError, setJobProjectOpeningError] = useState<string>();
    const [recoveryNavigationError, setRecoveryNavigationError] = useState<string>();
    const openAndNavigate = useOpenProject();
    const projectActionGuardRef = useRef<GuardedAction | undefined>(undefined);
    const reopenJobProject = useCallback((sourcePath: string): void => {
        setJobProjectOpeningError(undefined);
        const open = () => openAndNavigate(sourcePath);
        const guardedOpen = projectActionGuardRef.current;
        (guardedOpen === undefined ? open() : guardedOpen(open)).catch((error: unknown) => {
            setJobProjectOpeningError(`Couldn't reopen the saved project "${sourcePath}". ${errorMessage(error)} Retry if the source is available, or use Projects to Relocate it to its current location or add the game again.`);
        });
    }, [openAndNavigate]);
    const handleJobRecoveryAction = useCallback((job: StudioJobView): void => {
        setRecoveryNavigationError(undefined);
        if (job.operation === "project-open-materialization" && typeof job.request.sourcePath === "string") {
            reopenJobProject(job.request.sourcePath);
            return;
        }
        // Never replay durable work in the background.  The destination form
        // receives this immutable request and reconstructs it for an explicit
        // new submission, rather than opening an empty unrelated workflow.
        // Each explicit simulation Retry must notify an already mounted form,
        // including selecting the same retained job after editing its settings.
        if (job.operation === "simulation" && !commonJobs.jobs.some(item => item.operation === "simulation" && ["queued", "running", "cancelling"].includes(item.status))) {
            releaseSimulationRestoration();
        }
        setRecoveryJob(job.operation === "simulation" ? {...job, request: {...job.request}} : job);
        if (job.recovery?.action === "new-session" || job.operation === "browser-play" || job.operation.startsWith("play-")) {
            setNewSessionRecoveryRequested(true);
            setActiveTab("play");
        } else if (job.operation.includes("simulation")) {
            setActiveTab("simulation");
        } else if (job.operation.includes("replay")) {
            setActiveTab("replay");
        } else if (job.operation.includes("certification")) {
            setActiveTab("certification");
        } else if (job.operation === "optimization") {
            setActiveTab("overview");
        } else {
            setActiveTab("exportDeploy");
        }
    }, [commonJobs.jobs, releaseSimulationRestoration, reopenJobProject, setActiveTab]);
    const requestedRecoveryId = new URLSearchParams(location.search).get("recoverJob");
    const consumedRecoveryNavigation = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (requestedRecoveryId === null || projectKey === undefined || commonJobs.discoveryStatus === "pending" || commonJobs.discoveryStatus === "failed") return;
        if (consumedRecoveryNavigation.current === location.key) return;
        // Home hands off identity only. Re-read the accepted record in the
        // current project instead of trusting request/status copies in history.
        const job = commonJobs.jobs.find(candidate => candidate.id === requestedRecoveryId);
        if (job?.operation === "simulation" && simulation.canRestore && !["queued", "running", "cancelling"].includes(job.status)) return;
        consumedRecoveryNavigation.current = location.key;
        if (job === undefined || job.recovery === undefined || job.recovery.action === "resume" || ["queued", "running", "cancelling"].includes(job.status)) {
            setRecoveryNavigationError("This saved job is no longer available for retry. Review current project operations or reattach to saved work.");
            return;
        }
        setRecoveryNavigationError(undefined);
        handleJobRecoveryAction(job);
    }, [commonJobs.discoveryStatus, commonJobs.jobs, handleJobRecoveryAction, location.key, projectKey, requestedRecoveryId, simulation.canRestore]);
    const handleFeatureOutcomeLibraryRecoveryAction = useCallback((jobId: string): void => {
        const job = commonJobs.jobs.find((candidate) => candidate.id === jobId);
        if (job === undefined || job.recovery === undefined) return;
        if (job.recovery.action === "resume") {
            commonJobs.recover(job.id);
            return;
        }
        handleJobRecoveryAction(job);
    }, [commonJobs, handleJobRecoveryAction]);
    // The resolved ProjectHeaderView statuses that carry a `capabilities` array -- used wherever a tab's
    // own content needs its capabilities without caring whether the project is game-backed, canonical-
    // reader-backed, or an exchange-only artifact (see GameModelTab's `editable`/ExportDeployTab's
    // `capabilities` props below).
    const headerCapabilities = header.status === "loaded" || header.status === "outcome-source" || header.status === "artifact" ? header.capabilities : [];
    // The real, canonical mode list a resolved "outcomeLibrary"/"stakeAdapter" project's own reader
    // reports (see OutcomeSourceOverview's own "Mode" table, which reads this exact same list) -- the one
    // source of truth Play/Simulation/Replay's own mode pickers below are built from, never a free-text
    // field or an invented default. Undefined for a "loaded" (ordinary game-backed) project, which has no
    // notion of an outcome-library mode at all.
    const outcomeLibraryModes = header.status === "outcome-source" ? header.report.modes.map((mode) => mode.modeName) : undefined;

    const [packageSimulationModes, setPackageSimulationModes] = useState<{projectRoot: string; modes: string[]}>();
    const [simulationModesError, setSimulationModesError] = useState<string>();
    const simulationProjectRoot = header.status === "loaded" ? header.projectRoot : undefined;
    useEffect(() => {
        if (activeTab !== "simulation" || simulationProjectRoot === undefined) return undefined;
        const controller = new AbortController();
        setSimulationModesError(undefined);
        getGameModel(fetchImpl, undefined, controller.signal).then(model => {
            if (controller.signal.aborted) return;
            const section = model.betsAndModes;
            const modes = section.status === "available" ? section.data.betModes.filter(mode => mode.runtimeType !== undefined).map(mode => mode.id) : [];
            setPackageSimulationModes({projectRoot: simulationProjectRoot, modes});
        }).catch((error: unknown) => {
            if (!controller.signal.aborted) setSimulationModesError(errorMessage(error));
        });
        return () => {
            controller.abort();
        };
    }, [activeTab, simulationProjectRoot, fetchImpl]);
    const simulationModes = outcomeLibraryModes ?? (packageSimulationModes?.projectRoot === simulationProjectRoot ? packageSimulationModes?.modes : undefined);

    // Replacing the whole state on every attempt (not just a summary + a separate loading bool) is what
    // makes a failed re-validation correctly clear a stale successful result instead of silently leaving
    // it displayed with no error shown -- see ProjectValidationView's own doc comment.
    const [validation, setValidation] = useState<ProjectValidationView>({status: "idle"});
    const validationRequestRef = useRef(0);
    const validationAbortRef = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => {
        validationRequestRef.current++;
        validationAbortRef.current?.abort();
    }, [projectKey]);
    const runValidate = useCallback(() => {
        const requestId = ++validationRequestRef.current;
        const controller = new AbortController();
        validationAbortRef.current?.abort();
        validationAbortRef.current = controller;
        const current = () => requestId === validationRequestRef.current && !controller.signal.aborted;
        setValidation({status: "loading"});
        // A normal local check settles in a few seconds. Never leave the producer staring at an
        // indefinite "Checking project…" spinner: after this grace period, show an actionable state
        // while still letting the original request finish and replace it with the real result.
        const slowCheckTimer = window.setTimeout(() => {
            if (current()) setValidation({
                status: "error",
                message: "The project check is taking longer than usual. You can keep waiting, or use Re-check project to start a fresh check. No files were changed.",
            });
        }, 30_000);
        validateProject(fetchImpl, controller.signal)
            .then(report => {
                if (current()) setValidation({status: "success", summary: describeValidationSummary(report)});
            })
            .catch((error: unknown) => {
                if (current()) setValidation({status: "error", message: errorMessage(error)});
            })
            .finally(() => window.clearTimeout(slowCheckTimer));
    }, [fetchImpl]);

    const restorableSimulation = commonJobs.jobs.find((job) => job.operation === "simulation");
    let simulationRestorationMessage: string | undefined;
    if (simulation.restoringJobId !== undefined || (simulation.canRestore && restorableSimulation !== undefined)) {
        simulationRestorationMessage = "Reattaching to the saved simulation; waiting for its details…";
    } else if (simulation.canRestore && commonJobs.discoveryStatus === "pending") {
        simulationRestorationMessage = "Checking for saved simulations…";
    } else if (simulation.canRestore && commonJobs.discoveryStatus === "failed") {
        simulationRestorationMessage = "Cannot check saved simulations. Reconnect to Studio before starting another run.";
    }

    // A reload recreates the hook, but the server-owned project-job list
    // remains authoritative. Reattach to an active simulation or its
    // restart-reconciled terminal so the Simulation workflow, rather than
    // only a generic history card, renders the durable result. A
    // recovery-required record is deliberately polled once: its vanished
    // executor must be represented as recovery-required, never as completed.
    useEffect(() => {
        if (projectKey === undefined || !simulation.canRestore) return;
        if (restorableSimulation !== undefined) {
            if (restorableSimulation.status === "recovery-required" && !isSupersededSimulationRecovery(restorableSimulation, latestCompletedAt)) {
                setRecoveryJob(restorableSimulation);
            }
            simulation.restore(restorableSimulation.id);
        }
    }, [latestCompletedAt, restorableSimulation, projectKey, simulation]);

    const [reportsView, setReportsView] = useState<ReportListView>({status: "empty"});
    const [reportsError, setReportsError] = useState<string>();
    const [reportDetail, setReportDetail] = useState<ReportDetailState>({status: "empty"});
    const [selectedReportId, setSelectedReportId] = useState<string>();
    const [compareDetail, setCompareDetail] = useState<ReportDetailState>({status: "empty"});
    const [runAgainNotice, setRunAgainNotice] = useState<string>();

    // Monotonic request ids -- same requestId/isStale() pattern BlueprintEditorPage.tsx's own
    // handleValidate already established. Each is bumped both by its own operation's *own* new call
    // (so e.g. two "Open" clicks in a row only ever land the second) and by other events that make an
    // in-flight fetch's result meaningless before it resolves: starting a new run (startRun) and a
    // project switch (the projectKey effect below).
    const reportRequestIdRef = useRef(0);
    const compareRequestIdRef = useRef(0);
    const recentRunsRequestIdRef = useRef(0);

    const refreshReports = useCallback(() => {
        const requestId = ++recentRunsRequestIdRef.current;
        listReports(fetchImpl)
            .then((entries) => {
                if (requestId === recentRunsRequestIdRef.current) {
                    // A successful refresh always clears whatever error a previous attempt left behind --
                    // otherwise a stale "failed to list reports" banner would keep showing next to a list
                    // that just loaded fine.
                    setReportsError(undefined);
                    setReportsView(describeReportsList(entries));
                }
            })
            .catch((error: unknown) => {
                if (requestId === recentRunsRequestIdRef.current) {
                    setReportsError(errorMessage(error));
                }
            });
    }, [fetchImpl]);

    // Used both to auto-open the just-completed live job's report (see the effect below) and to open a
    // historic entry straight from the Recent Runs list -- either way this is "the report Review should
    // show", by id, fetched fresh from the server as a StudioSimulationReportDetail (report + the same
    // statistics a live job's own poll response carries, so a historic report renders identically to a
    // just-completed one) rather than reused from in-memory job state. A stale response (superseded by
    // a newer selectReport/startRun/project-switch) is discarded via reportRequestIdRef. Opening a
    // different main report also invalidates/clears any comparison in progress -- a comparison is only
    // ever meaningful against *this* report (requirement 7).
    const selectReport = useCallback(
        (id: string, openTab = true) => {
            consumeSimulationRecovery();
            if (openTab) setActiveTab("simulation");
            setSelectedReportId(id);
            setReportDetail({status: "loading"});
            const requestId = ++reportRequestIdRef.current;
            compareRequestIdRef.current++;
            setCompareDetail({status: "empty"});
            getReport(fetchImpl, id)
                .then((detail) => {
                    if (requestId === reportRequestIdRef.current) {
                        setReportDetail({status: "loaded", report: describeSimulationReport(detail.report, detail.statistics), ...(detail.sourceRevision === undefined ? {} : {sourceRevision: detail.sourceRevision})});
                    }
                })
                .catch((error: unknown) => {
                    if (requestId === reportRequestIdRef.current) {
                        setReportDetail({status: "error", message: errorMessage(error)});
                    }
                });
        },
        [consumeSimulationRecovery, fetchImpl, setActiveTab],
    );

    // Auto-opens the report the instant a *live* job this session started completes -- requirement 5's
    // "auto-open summary" -- and refreshes the Recent Runs list so the just-finished run shows up there
    // too without the user having to remember to click Refresh. Guarded by job id (not just status) so
    // this fires exactly once per completed job, not on every poll tick while status stays "completed".
    const autoOpenedJobIdRef = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (simulation.job?.status === "completed" && simulation.job.id !== autoOpenedJobIdRef.current) {
            autoOpenedJobIdRef.current = simulation.job.id;
            // Prepare the durable result without taking someone away from
            // the workflow they chose while this simulation was running.
            selectReport(simulation.job.id, false);
            refreshReports();
        }
    }, [refreshReports, selectReport, simulation.job]);

    // Explicit Configure submissions own this report/compare reset.
    // Validate before clearing a retained result or invalidating its in-flight
    // reads. Only an accepted configuration clears the previous run-again notice.
    // Retry uses the hook's retained request and its same rounds preflight.
    const runSimulation = simulation.run;
    const startRun = useCallback(
        (rounds: number, seed: string | undefined, workers: number, modeName?: string, convergence?: StudioSimulationReportListEntry["convergence"]) => {
            if (simulationRestorationMessage !== undefined) return;
            const roundsError = getSimulationRoundsError(rounds);
            if (roundsError !== null) {
                setRunAgainNotice(roundsError);
                return;
            }
            consumeSimulationRecovery();
            reportRequestIdRef.current++;
            compareRequestIdRef.current++;
            setReportDetail({status: "empty"});
            setSelectedReportId(undefined);
            setCompareDetail({status: "empty"});
            setRunAgainNotice(undefined);
            runSimulation(rounds, seed, workers, modeName, "simulation", convergence);
        },
        [consumeSimulationRecovery, runSimulation, simulationRestorationMessage],
    );

    // Also clears once the *previous* blocking simulation reaches a terminal state on its own (completes,
    // fails, or is cancelled) even if the user never clicks "Run again" again -- the notice was only ever
    // about "you can't do this *right now*", so it shouldn't outlive the condition that caused it.
    const prevSimulationStatusRef = useRef<string | undefined>(undefined);
    useEffect(() => {
        const status = simulation.job?.status;
        const wasActive = prevSimulationStatusRef.current === "queued" || prevSimulationStatusRef.current === "running";
        const nowTerminal = status === "completed" || status === "failed" || status === "cancelled";
        if (wasActive && nowTerminal) {
            setRunAgainNotice(undefined);
        }
        prevSimulationStatusRef.current = status;
    }, [simulation.job?.status]);

    const onCompare = useCallback(
        (entry: StudioSimulationReportListEntry) => {
            const requestId = ++compareRequestIdRef.current;
            setCompareDetail({status: "loading"});
            getReport(fetchImpl, entry.id)
                .then((detail) => {
                    if (requestId === compareRequestIdRef.current) {
                        setCompareDetail({status: "loaded", report: describeSimulationReport(detail.report, detail.statistics), ...(detail.sourceRevision === undefined ? {} : {sourceRevision: detail.sourceRevision})});
                    }
                })
                .catch((error: unknown) => {
                    if (requestId === compareRequestIdRef.current) {
                        setCompareDetail({status: "error", message: errorMessage(error)});
                    }
                });
        },
        [fetchImpl],
    );
    const onClearCompare = useCallback(() => {
        compareRequestIdRef.current++;
        setCompareDetail({status: "empty"});
    }, []);

    // Calling simulation.run() while a job is already active doesn't start a second one -- the backend
    // returns a 409 conflict and useSimulationPoll just starts polling the *existing* job (see
    // StudioSimulationService.start()'s own conflict handling) -- so going ahead here would silently
    // reattach to the old job while claiming to run this entry's own rounds/seed/workers. Blocking with
    // a clear message is honest about what the UI can actually do; the Run step's own Cancel button is
    // one click away if the user wants to replace it.
    const onRunAgain = useCallback(
        (entry: StudioSimulationReportListEntry) => {
            if (simulation.job !== undefined && isSimulationActive(simulation.job)) {
                setRunAgainNotice("A simulation is already running for this project. Cancel it from the Run step before starting a different configuration.");
                return;
            }
            if (commonJobs.discoveryStatus !== "pending" && commonJobs.discoveryStatus !== "failed" && !commonJobs.jobs.some(item => item.operation === "simulation" && ["queued", "running", "cancelling"].includes(item.status))) {
                releaseSimulationRestoration();
            }
            // A completed report uses the same configuration-only handoff as
            // common-card Retry. Only an explicit Configure submission may
            // clear the retained result and create replacement durable work.
            setRecoveryJob({operation: "simulation", request: {
                rounds: entry.requestedRounds,
                workers: entry.workers,
                ...(entry.seed === undefined ? {} : {seed: entry.seed}),
                ...(entry.modeName === undefined ? {} : {modeName: entry.modeName}),
                ...(entry.convergence === undefined ? {} : {convergence: entry.convergence}),
            }});
            setRunAgainNotice(undefined);
        },
        [simulation.job, releaseSimulationRestoration, commonJobs.jobs, commonJobs.discoveryStatus],
    );

    const [replayListView, setReplayListView] = useState<ReplayListView>({status: "empty"});
    const [replayListError, setReplayListError] = useState<string>();
    // Same monotonic-requestId convention as refreshReports/refreshRecentSpins above -- without it, a
    // refresh still in flight from before a project switch could land afterward and repopulate the
    // list with the *previous* project's replays.
    const replayListRequestIdRef = useRef(0);
    const refreshReplayList = useCallback(() => {
        const requestId = ++replayListRequestIdRef.current;
        listReplays(fetchImpl)
            .then((entries) => {
                if (requestId === replayListRequestIdRef.current) {
                    setReplayListError(undefined);
                    setReplayListView(describeReplayList(entries));
                }
            })
            .catch((error: unknown) => {
                if (requestId === replayListRequestIdRef.current) {
                    setReplayListError(errorMessage(error));
                }
            });
    }, [fetchImpl]);
    const replay = useReplayPoll(refreshReplayList);

    // The "expected" artifact for the Inspect step's match/mismatch banner (requirement 4) -- populated
    // either by fetching a previously-stored replay's own descriptor.artifact (onCompareStored) or by
    // parsing+validating a pasted ReplayDescriptor JSON client-side (onLoadExpectedFromPaste). A stale
    // fetch discarded via expectedReplayRequestIdRef, same convention as reportRequestIdRef above.
    const [expectedReplay, setExpectedReplay] = useState<ExpectedReplayState>({status: "empty"});
    const expectedReplayRequestIdRef = useRef(0);

    const clearExpectedReplay = useCallback(() => {
        expectedReplayRequestIdRef.current++;
        setExpectedReplay({status: "empty"});
    }, []);

    const onCompareStored = useCallback(
        (id: string) => {
            const requestId = ++expectedReplayRequestIdRef.current;
            setExpectedReplay({status: "loading"});
            getReplay(fetchImpl, id)
                .then((job) => {
                    if (requestId !== expectedReplayRequestIdRef.current) {
                        return;
                    }
                    if (!job.descriptor) {
                        setExpectedReplay({status: "error", message: "That replay has no stored result to compare against."});
                        return;
                    }
                    setExpectedReplay({
                        status: "loaded",
                        round: job.descriptor.round,
                        seed: job.descriptor.seed ?? undefined,
                        modeName: job.descriptor.outcomeSource?.modeName ?? job.descriptor.modePolicy?.betModeId,
                        outcomeSource: job.descriptor.outcomeSource,
                        recording: job.descriptor.audit ? job.descriptor : undefined,
                        artifact: resolveReplayArtifact(job.descriptor),
                        artifactWarnings: [],
                        credits: job.descriptor.credits,
                        stateBefore: job.descriptor.stateBefore,
                        stateAfter: job.descriptor.stateAfter,
                        identity: {
                            label: `replay session ${job.descriptor.sessionId}, replay job ${job.id}`,
                            seed: job.descriptor.seed ?? undefined,
                            timestamp: job.descriptor.timestamp,
                        },
                    });
                })
                .catch((error: unknown) => {
                    if (requestId === expectedReplayRequestIdRef.current) {
                        setExpectedReplay({status: "error", message: describeReplayActionError("The stored replay", errorMessage(error))});
                    }
                });
        },
        [fetchImpl],
    );

    const onLoadExpectedFromPaste = useCallback(
        (raw: string, source: "paste" | "recovery" | "session-spin" = "paste") => {
            const requestId = ++expectedReplayRequestIdRef.current;
            const subject = source === "paste" ? "The pasted record" : "The recorded round";
            const identityLabel = {
                paste: "pasted round record",
                recovery: "recorded replay round",
                "session-spin": "recorded play round",
            }[source];
            let parsed: unknown;
            try {
                parsed = JSON.parse(raw);
            } catch {
                setExpectedReplay({status: "error", message: "That's not valid JSON."});
                return;
            }
            setExpectedReplay({status: "loading"});
            inspectReplayArtifact(fetchImpl, parsed)
                .then((response) => {
                    if (requestId !== expectedReplayRequestIdRef.current) {
                        return;
                    }
                    const parsedDescriptor =
                        typeof parsed === "object" && parsed !== null
                            ? (parsed as {
                                  artifact?: RoundRecordJson;
                                  credits?: number;
                                  stateBefore?: unknown;
                                  stateAfter?: unknown;
                                  sessionId?: string;
                                  timestamp?: number;
                                  outcomeSource?: import("../../api/types").OutcomeSourceReplayDescriptorView;
                              })
                            : undefined;
                    setExpectedReplay({
                        status: "loaded",
                        round: response.round,
                        seed: response.seed ?? undefined,
                        modeName: response.modeName,
                        outcomeSource: response.outcomeSource,
                        recording: response.recording,
                        artifact: response.outcomeSource ? response.artifact : parsedDescriptor?.artifact,
                        artifactWarnings: response.artifactWarnings,
                        credits: parsedDescriptor?.credits,
                        stateBefore: parsedDescriptor?.stateBefore,
                        stateAfter: parsedDescriptor?.stateAfter,
                        identity: {
                            label: `${identityLabel}${parsedDescriptor?.sessionId ? `, session ${parsedDescriptor.sessionId}` : ""}, round ${response.round}`,
                            seed: response.seed ?? undefined,
                            timestamp: parsedDescriptor?.timestamp,
                        },
                    });
                })
                .catch((error: unknown) => {
                    if (requestId === expectedReplayRequestIdRef.current) {
                        setExpectedReplay({status: "error", message: describeReplayActionError(subject, errorMessage(error))});
                    }
                });
        },
        [fetchImpl],
    );

    // Runs a replay, clearing any in-progress "expected artifact" comparison unless the caller is the
    // one continuing that exact comparison (the artifact Load step's own "Continue to Reproduce") --
    // otherwise a stale `expectedReplay` from an earlier artifact-compare attempt would produce a bogus
    // match/mismatch banner on a later, unrelated Recreate from seed / Recent Simulation reproduction.
    const runReplayJob = replay.run;
    const runReplay = useCallback(
        (round: number, seed: string | undefined, simulationId?: string, keepExpected?: boolean, modeName?: string, outcomeSource?: import("../../api/types").OutcomeSourceReplayDescriptorView, recording?: import("../../api/types").ReplayDescriptor) => {
            if (!keepExpected) {
                clearExpectedReplay();
            }
            runReplayJob(round, seed, simulationId, modeName, outcomeSource, recording);
        },
        [clearExpectedReplay, runReplayJob],
    );

    // Returns the fetch's own promise (rather than swallowing a failure) so ReplayTab's "Inspect" click
    // handler only advances to the Inspect step on success -- previously a failed fetch here (network
    // blip, a since-deleted job) still jumped the user to step 3 with the *previous* replay.job left
    // showing (or nothing at all), no error, no indication anything went wrong. Also surfaces the
    // failure through replayListError -- the same state the "Recent replays" section right below this
    // list already displays -- since there's no other error slot naturally reachable from this click.
    const selectExistingReplay = replay.selectExisting;
    const onInspectStored = useCallback(
        (id: string): Promise<void> => {
            clearExpectedReplay();
            return getReplay(fetchImpl, id)
                .then((job) => {
                    selectExistingReplay(job);
                    setReplayListError(undefined);
                })
                .catch((error: unknown) => {
                    setReplayListError(errorMessage(error));
                    throw error;
                });
        },
        [clearExpectedReplay, fetchImpl, selectExistingReplay],
    );

    // Computed whenever the user has actually requested a comparison (expectedReplay left "empty") and
    // the reproduction has completed -- always via describeReplayComparison, which safely resolves to
    // its own "unavailable" status (with diagnostics) rather than the page silently omitting the banner
    // when the expected artifact turns out malformed (requirement 1).
    const importedAuditRecording = expectedReplay.status === "loaded" ? expectedReplay.recording : undefined;
    const storedAuditRecording = replay.job?.descriptor?.audit ? replay.job.descriptor : undefined;
    const replayComparison =
        expectedReplay.status === "loaded" && replay.job?.status === "completed"
            ? describeReplayComparison(
                {
                    recording: expectedReplay.recording,
                    outcomeSource: expectedReplay.outcomeSource,
                    seed: expectedReplay.seed,
                    round: expectedReplay.round,
                    modeName: expectedReplay.modeName,
                    artifact: expectedReplay.artifact,
                    artifactWarnings: expectedReplay.artifactWarnings,
                    stateBefore: expectedReplay.stateBefore,
                    stateAfter: expectedReplay.stateAfter,
                    identity: expectedReplay.identity,
                },
                {
                    recording: replay.job.descriptor?.audit ? replay.job.descriptor : undefined,
                    outcomeSource: replay.job.descriptor?.outcomeSource,
                    seed: replay.job.descriptor?.seed ?? undefined,
                    round: replay.job.descriptor?.round,
                    modeName: replay.job.descriptor?.outcomeSource?.modeName,
                    artifact: replay.job.descriptor?.artifact,
                    stateBefore: replay.job.descriptor?.stateBefore,
                    stateAfter: replay.job.descriptor?.stateAfter,
                    identity: replay.job.descriptor
                        ? {
                            label: `replay session ${replay.job.descriptor.sessionId}, replay job ${replay.job.id}`,
                            seed: replay.job.descriptor.seed ?? undefined,
                            timestamp: replay.job.descriptor.timestamp,
                        }
                        : undefined,
                },
            )
            : undefined;

    const [recentSpinsView, setRecentSpinsView] = useState<RecentSpinsListView>({status: "loading"});
    const [recentSpinsError, setRecentSpinsError] = useState<string>();
    const recentSpinsRequestIdRef = useRef(0);
    const refreshRecentSpins = useCallback(() => {
        const requestId = ++recentSpinsRequestIdRef.current;
        setRecentSpinsView({status: "loading"});
        listRecentSpins(fetchImpl)
            .then((entries) => {
                if (requestId !== recentSpinsRequestIdRef.current) {
                    return;
                }
                setRecentSpinsError(undefined);
                setRecentSpinsView(describeRecentSpinsList(entries));
            })
            .catch((error: unknown) => {
                if (requestId === recentSpinsRequestIdRef.current) {
                    setRecentSpinsError(errorMessage(error));
                }
            });
    }, [fetchImpl]);

    const play = usePlaySession(refreshRecentSpins);
    const [playResetNotice, setPlayResetNotice] = useState<string | undefined>(undefined);
    const resetPlayForProjectSwitch = play.resetForProjectSwitch;
    const deployment = useDeploymentManager();

    useEffect(() => {
        if (!newSessionRecoveryRequested || activeTab !== "play") return;
        setNewSessionRecoveryRequested(false);
        play.newSession();
    }, [activeTab, newSessionRecoveryRequested, play]);

    // Reset Play before the newly resolved project's tab can be painted.  A passive effect here can
    // run after the user has already pressed "Start playing" on a just-opened project; its reset
    // then invalidates that request and leaves the visible form looking as if the action did nothing.
    // Layout effects run after React has committed the new project but before the browser can dispatch
    // an interaction against it, so the first session request belongs to the current project.
    useLayoutEffect(() => {
        if (projectKey !== undefined) {
            resetPlayForProjectSwitch();
        }
    }, [projectKey, resetPlayForProjectSwitch]);

    // Set by GameModelTab whenever its own in-progress section edit has unsaved changes (see its own
    // `onDirtyChange` doc comment) -- folded into `hasActiveOperation`'s own "confirm before Close
    // project" gate below, the same way an active simulation/replay/deployment already is, rather than
    // letting a Close silently discard an unsaved Game Model edit.
    const [gameModelDirty, setGameModelDirty] = useState(false);

    const [optimizerSourceChange, setOptimizerSourceChange] = useState<{projectRoot: string; sourceRevision?: string}>();
    // Optimization apply/undo does not currently report a new optimizer revision (its response is
    // only the written path plus undo receipt). This monotonic token still forces Overview's exact
    // math card to re-read immediately, instead of leaving an old compatible-looking RTP on screen
    // until the page is reloaded.
    const [exactMathRefreshKey, setExactMathRefreshKey] = useState(0);
    // Incremented by every successful Save (including an optimization Apply/Undo), so Overview can
    // offer a stale-table rebuild once instead of leaving old numbers on screen until a manual Recompute.
    // It is a one-shot token, never a loop: choosing Rebuild does not itself save the design.
    const [autoRefreshStaleExactMathKey, setAutoRefreshStaleExactMathKey] = useState<number | undefined>(undefined);
    // A reviewed optimization Apply rebuilds automatically; an ordinary Save keeps the one-shot
    // prompt so a producer can choose Later. These are separate tokens because the two paths have
    // different cost/frequency (Apply is a deliberate reviewed action, Save can happen often).
    const [autoRebuildExactMathKey, setAutoRebuildExactMathKey] = useState<number | undefined>(undefined);
    // A completed exact-math generation should refresh the optimizer's RTP hint without resetting
    // the optimizer's own reviewed result or in-progress request.
    const [exactMathHintKey, setExactMathHintKey] = useState(0);

    // Both in-place authoring surfaces change the source used by simulation and optimization.
    // Retire pending reads as well as the visible report, while leaving owned
    // jobs attached so saving during a run never removes its Cancel control.
    const handleBlueprintSaved = (sourceRevision?: string, options?: {autoRebuildExact?: boolean}): void => {
        if (projectKey !== undefined) setOptimizerSourceChange({projectRoot: projectKey, sourceRevision});
        setExactMathRefreshKey((value) => value + 1);
        // An ordinary Save offers one rebuild; a reviewed optimization Apply starts it automatically
        // with the existing cancellable progress card. Both tokens are one-shot, so neither loops
        // with generation.
        if (options?.autoRebuildExact === true) {
            setAutoRebuildExactMathKey((value) => (value ?? 0) + 1);
        } else {
            setAutoRefreshStaleExactMathKey((value) => (value ?? 0) + 1);
        }
        // Saving a design changes the project-level validation report too. Refresh it here instead of
        // leaving Overview's card on the validation result read before the write (the card could even
        // describe the previous payout after the file already contained the new one).
        runValidate();
        simulation.invalidateResult();
        // A Play session is materialized from the design at session creation. Once the saved design
        // changes, continuing to spin the old runtime would silently validate stale math. Drop the
        // session (including an in-flight session creation) and tell the author why on the next Play visit.
        const hadPlaySession = play.sessionId !== undefined || play.session.status !== "idle";
        play.resetForProjectSwitch();
        if (hadPlaySession) {
            setPlayResetNotice("The saved design changed, so the Play session was reset. Start a new session to play the current design.");
        }
        reportRequestIdRef.current++;
        compareRequestIdRef.current++;
        setReportDetail({status: "empty"});
        setSelectedReportId(undefined);
        setCompareDetail({status: "empty"});
        setRunAgainNotice("The saved design changed. Run a new simulation for the current design. Saved reports remain available as historical results.");
        const next = ++contextRefreshGenerationRef.current;
        setPendingNavigation((pending) => pending === undefined ? undefined : {...pending, refreshGeneration: next});
        setContextRefreshGeneration(next);
    };

    const handleOptimizationApplied = (): void => {
        // A reviewed Apply is a save too; it starts the exact rebuild automatically (the progress
        // card keeps a Cancel action) and invalidates the other screens.
        handleBlueprintSaved(undefined, {autoRebuildExact: true});
    };

    const resetProjectState = useCallback(() => {
        if (projectKey === undefined) {
            return;
        }
        // A genuinely different project must never show a trace of the previous one -- bump every
        // request id so a fetch still in flight from before the switch can't land afterward and
        // repopulate what's being cleared here, then clear all of this project-scoped state before the
        // fresh fetches below start.
        reportRequestIdRef.current++;
        compareRequestIdRef.current++;
        recentRunsRequestIdRef.current++;
        setReportDetail({status: "empty"});
        setSelectedReportId(undefined);
        setCompareDetail({status: "empty"});
        setReportsView({status: "empty"});
        setReportsError(undefined);
        setRunAgainNotice(undefined);
        setPlayResetNotice(undefined);
        setOptimizerSourceChange(undefined);
        expectedReplayRequestIdRef.current++;
        setExpectedReplay({status: "empty"});
        recentSpinsRequestIdRef.current++;
        setRecentSpinsView({status: "empty"});
        setRecentSpinsError(undefined);
        replayListRequestIdRef.current++;
        setReplayListView({status: "empty"});
        setReplayListError(undefined);
        setRecoveryJob(undefined);
        setNewSessionRecoveryRequested(false);
        // simulation/replay own no page-level view state to reset here (their job/progress/error live
        // inside useSimulationPoll/useReplayPoll themselves) -- resetForProjectSwitch() is what a
        // genuinely different project needs to stop showing the previous one's simulation/replay job.
        simulation.resetForProjectSwitch();
        replay.resetForProjectSwitch();
        // Overview's own validation diagnostics run automatically as soon as a project is open --
        // there's no more separate "Validate" section a user has to remember to click into (see
        // OverviewTab's own ValidationDiagnostics). runValidate() itself sets `validation` to "loading"
        // synchronously, so a genuine project switch never shows the *previous* project's stale result.
        runValidate();
        refreshReports();
        refreshReplayList();
        refreshRecentSpins();
        deployment.resetForProjectSwitch();
        deployment.refreshTargets();
        deployment.refreshProjectModes();
    }, [deployment, projectKey, refreshRecentSpins, refreshReplayList, refreshReports, replay, runValidate, simulation]);
    const resetProjectStateRef = useRef(resetProjectState);
    useEffect(() => {
        resetProjectStateRef.current = resetProjectState;
    }, [resetProjectState]);
    // Deliberately keyed only on projectKey -- these refreshers should run once per newly-loaded
    // project, not every time one of their own (stable, useCallback-memoized) references changes.
    useEffect(() => {
        resetProjectStateRef.current();
    }, [projectKey]);

    const hasActiveOperation =
        (simulation.job !== undefined && isSimulationActive(simulation.job)) ||
        (replay.job !== undefined && isReplayActive(replay.job)) ||
        deployment.runLoading ||
        commonJobs.jobs.some((job) => job.status === "queued" || job.status === "running" || job.status === "cancelling");
    const activeOperationNames = [...new Set(commonJobs.jobs
        .filter((job) => job.status === "queued" || job.status === "running" || job.status === "cancelling")
        .map((job) => job.operation))];

    const activeTabDescriptor = ALL_PROJECT_TABS.find((tab) => tab.value === activeTab);
    const activeTabLabel = activeTabDescriptor?.label ?? "Overview";
    // Whether the active tab's own workflow component should actually mount -- a deep link to an
    // unsupported operation (e.g. /project/simulation for a project that can't run in-process) shows
    // describeUnsupportedTabMessage's diagnostic instead, below, rather than ever invoking that tab's
    // own hooks/fetches.
    const activeTabSupported = activeTabDescriptor === undefined || isTabSupported(activeTabDescriptor, header);
    // Build/Export owns one task-oriented Outcome Library workflow, including
    // its operation-specific retained result and recovery actions. The common
    // durable projection remains visible on every other tab, and on this tab
    // for every Outcome Library job the feature workflow does not own.
    const visibleCommonJobs = activeTab === "exportDeploy"
        ? commonJobs.jobs.filter((job) => job.id !== featureOwnedOutcomeLibraryJobId)
        : commonJobs.jobs;
    // Keep work that can still change or needs attention visible; tuck completed/cancelled receipts
    // into one collapsed disclosure instead of stacking them under every tab.
    const attentionCommonJobs = visibleCommonJobs.filter((job) =>
        (job.status === "queued" || job.status === "running" || job.status === "cancelling"
        || job.status === "recovery-required" || job.status === "failed") && !isSupersededSimulationRecovery(job, latestCompletedAt));
    const finishedCommonJobs = visibleCommonJobs.filter((job) => !attentionCommonJobs.includes(job));
    const projectName = describeProjectName(header);
    useDocumentTitle(`${projectName} · ${activeTabLabel} · POKIE Studio`);

    // Moves focus into the active tab's content whenever the section changes, keeping keyboard/screen-
    // reader users oriented after a navigation -- keyed on header.status too so it also fires once more
    // when the page finishes loading fresh from Home (the wrapper this ref points at doesn't exist yet
    // while still "loading", so the very first activeTab-only effect run can't reach it).
    const panelRef = useRef<HTMLDivElement>(null);
    const focusedTabRef = useRef<ProjectTab | undefined>(undefined);
    useEffect(() => {
        window.scrollTo(0, 0);
    }, [activeTab]);
    useEffect(() => {
        if (panelRef.current === null) return;
        if (focusedTabRef.current !== activeTab || document.activeElement === document.body) panelRef.current.focus({preventScroll: true});
        focusedTabRef.current = activeTab;
    }, [activeTab, header.status]);

    // "Save and tune RTP" lands here with focusOptimize in history state. The optimizer sits below the
    // overview cards, so an author who just saved a 640%-RTP experiment would otherwise have to hunt
    // for it. Focus and scroll once per navigation entry, never on every tab switch.
    useEffect(() => {
        if (!focusOptimize || activeTab !== "overview" || header.status !== "loaded") return undefined;
        if (optimizeFocusKeyRef.current === location.key) return undefined;
        const frame = requestAnimationFrame(() => {
            const panel = document.querySelector<HTMLElement>("[data-pokie-optimize-math]");
            if (panel === null) return;
            optimizeFocusKeyRef.current = location.key;
            panel.scrollIntoView({block: "start"});
            panel.focus({preventScroll: true});
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, focusOptimize, header.status, location.key]);

    const [closeError, setCloseError] = useState<string>();
    const [copyPathNotice, setCopyPathNotice] = useState<string>();
    const playPending = (play.session.status === "ok" && play.session.session.logicalRound?.status === "pending")
        || ("previousSession" in play.session && play.session.previousSession?.logicalRound?.status === "pending");
    const bypassPlayNavigationGuardRef = useRef(false);
    // This page-level guard covers browser Back/Forward and any in-app navigate() that did not go
    // through the explicit Close/Your-projects confirmations below. Those explicit paths set the
    // bypass immediately before their own navigation, so the user is never prompted twice. If the
    // GameModel tab has unsaved edits, its own blocker owns that transition and this one defers.
    useNavigationBlockerConfirm(
        ({currentLocation, nextLocation}) => {
            if (!playPending || gameModelDirty || bypassPlayNavigationGuardRef.current) return false;
            const projectPrefix = (/^\/project\/[^/]+\//).exec(currentLocation.pathname)?.[0];
            return projectPrefix !== undefined && !nextLocation.pathname.startsWith(projectPrefix);
        },
        {
            title: "In-progress Play round",
            children: "An in-progress Play round will be discarded. Leave the project anyway?",
            labels: {confirm: "Leave", cancel: "Stay"},
            controlIds: {confirm: "play-navigation-leave", cancel: "play-navigation-stay"},
            operation: "play-navigation",
        },
        () => play.resetForProjectSwitch(),
    );
    const [jobOutputNotice, setJobOutputNotice] = useState<string>();
    const [jobOutputActionsUnavailableReason, setJobOutputActionsUnavailableReason] = useState<string>();
    const closeGuard = useDoubleSubmitGuard();
    const closeProjectAndReturnToProjects = (confirmActiveJobs = false): void => {
        if (!closeGuard.begin()) {
            return;
        }
        setCloseError(undefined);
        closeProject(fetchImpl, confirmActiveJobs)
            .then(() => {
                // Closing a workspace returns to the list it came from, where the user can reopen it
                // or choose another project.  Starting a new game remains an explicit Home choice.
                // This path already asked about an in-progress Play round when applicable.
                bypassPlayNavigationGuardRef.current = true;
                play.resetForProjectSwitch();
                navigate("/home/projects");
            })
            .catch((error: unknown) => {
                if (error instanceof ProjectTransitionConflict && !confirmActiveJobs) {
                    const operations = error.operations.length > 0 ? error.operations : activeOperationNames;
                    confirm(`Active operations: ${operations.join(", ")}. Close the project and cancel them after cleanup?`, () => closeProjectAndReturnToProjects(true));
                    return;
                }
                setCloseError(errorMessage(error));
            })
            .finally(() => closeGuard.end());
    };
    const handleClose = (): void => {
        if (!hasActiveOperation && !gameModelDirty && !playPending) {
            closeProjectAndReturnToProjects();
            return;
        }
        const reasons = [
            hasActiveOperation ? `active Studio operations (${activeOperationNames.join(", ") || "loading"})` : undefined,
            gameModelDirty ? "unsaved game-design changes" : undefined,
            playPending ? "an in-progress Play round" : undefined,
        ].filter((reason): reason is string => reason !== undefined);
        confirm(`This project has ${reasons.join(" and ")}. Close the project anyway?`, closeProjectAndReturnToProjects);
    };
    // Visiting Home leaves server-owned work running. GameModelTab's router
    // blocker still guards unsaved edits; only explicit Close drains the project.
    const returnToProjects = (): void => {
        if (playPending) {
            confirm("An in-progress Play round will be discarded. Leave the project anyway?", () => {
                bypassPlayNavigationGuardRef.current = true;
                play.resetForProjectSwitch();
                navigate("/home/projects");
            });
            return;
        }
        navigate("/home/projects");
    };

    function copyProjectPath(): void {
        if (projectKey === undefined || navigator.clipboard === undefined) {
            setCopyPathNotice("Clipboard access is unavailable. Open Advanced details to select the project path.");
            return;
        }
        navigator.clipboard
            .writeText(projectKey)
            .then(() => setCopyPathNotice("Project path copied."))
            .catch(() => setCopyPathNotice("Couldn't copy the project path. Open Advanced details to select it."));
    }

    function openJobOutput(resolvedOutputPath: string): void {
        setJobOutputNotice(undefined);
        // Common durable outputs can be files as well as directories.
        revealOutputPath(fetchImpl, resolvedOutputPath)
            .then((result) => {
                if (result.status === "ok") {
                    setJobOutputNotice("Opened job output.");
                    return;
                }
                setJobOutputNotice(result.status === "unavailable" ? result.reason : result.message);
            })
            .catch((error: unknown) => setJobOutputNotice(errorMessage(error)));
    }

    function revealJobOutput(resolvedOutputPath: string): void {
        setJobOutputNotice(undefined);
        revealOutputPath(fetchImpl, resolvedOutputPath)
            .then((result) => {
                if (result.status === "ok") {
                    setJobOutputNotice("Revealed job output.");
                    return;
                }
                setJobOutputNotice(result.status === "unavailable" ? result.reason : result.message);
            })
            .catch((error: unknown) => setJobOutputNotice(errorMessage(error)));
    }

    function inspectJobOutput(resolvedOutputPath: string): void {
        setJobOutputNotice(undefined);
        openAndNavigate(resolvedOutputPath).catch((error: unknown) => setJobOutputNotice(errorMessage(error)));
    }

    useEffect(() => {
        let cancelled = false;
        checkNativePickerAvailability(fetchImpl)
            .then((view) => {
                if (cancelled) return;
                setJobOutputActionsUnavailableReason(view.status === "unavailable" ? view.reason : undefined);
            })
            .catch(() => {
                if (!cancelled) setJobOutputActionsUnavailableReason("This Studio session cannot confirm access to its server's local output.");
            });
        return () => {
            cancelled = true;
        };
    }, [fetchImpl]);

    // A settled selection may have been declined by the dirty-route blocker,
    // or followed by Back/Forward. Readiness then belongs to the mounted route,
    // not the last requested tab. Keep genuine context refreshes pending.
    const navigationStatus = navigationLifecycle.status === "rendered" || navigationLifecycle.tab === activeTab
        ? navigationLifecycle.status : "loading";
    let navigationMessage = "Preparing the selected section…";
    if (navigationLifecycle.tab === activeTab && navigationLifecycle.status === "error") {
        navigationMessage = "Project navigation needs a retry";
    } else if (navigationStatus === "rendered") {
        navigationMessage = activeTab === "simulation" ? "Simulation workspace" : `${activeTabLabel} ready`;
    }

    if (activeTab === "simulation" && simulationRestorationMessage !== undefined) {
        navigationMessage = simulationRestorationMessage;
    }

    const dismissCommonJob = (id: string): void => {
        const job = commonJobs.jobs.find((candidate) => candidate.id === id);
        commonJobs.dismiss(id);
        if (recoveryJob?.id === id) setRecoveryJob(undefined);
        if (job?.operation === "simulation") simulation.forget(id);
    };
    const renderCommonJob = (job: StudioJobView) => {
        // This is display-only guidance; retain the durable job, request,
        // provenance and original report bytes unchanged.
        const displayedJob = job.operation === "simulation" && job.result !== undefined &&
            (!simulation.resultCurrent || job.id !== simulation.job?.id)
            ? {...job, result: {...job.result, warnings: [...(job.result.warnings ?? []), "Historical simulation result — not validated against the current saved design. Run a new simulation for current results."]}}
            : job;
        return <JobCard job={displayedJob} cancellationPending={commonJobs.pendingIds.includes(job.id) || (job.id === simulation.currentJobId && simulation.cancellationRequested)} onCancel={(id) => {
            // The workflow's own Cancel asks for confirmation; the retained-job card must not provide
            // a silent second path that discards the same long-running simulation.
            if (id === simulation.currentJobId || job.operation === "simulation") {
                confirm("Cancel the running simulation?", () => id === simulation.currentJobId ? simulation.cancel() : commonJobs.cancel(id));
                return;
            }
            if (job.operation === "replay") {
                confirm("Cancel the running replay?", () => commonJobs.cancel(id));
                return;
            }
            commonJobs.cancel(id);
        }} onRecover={commonJobs.recover} onRecoveryAction={handleJobRecoveryAction} onOpenOutput={job.operation === "project-open-materialization" ? reopenJobProject : openJobOutput} onRevealOutput={job.operation === "project-open-materialization" && jobOutputActionsUnavailableReason !== undefined ? undefined : revealJobOutput} onInspectOutput={inspectJobOutput} onDismiss={dismissCommonJob} outputActionsUnavailableReason={job.operation === "project-open-materialization" ? undefined : jobOutputActionsUnavailableReason} key={job.id} />;
    };

    if (header.status === "empty") {
        return (
            <AppShellLayout navbar={<NavTabs items={visibleProjectTabs(header)} active={activeTab} onSelect={setActiveTab} />}>
                <div className="studio-page">
                    <Text>No game is open yet. Choose a game you already started, or create a new one.</Text>
                    <Button component="a" href="#/home/design" mt="sm">Choose or create a game</Button>
                </div>
            </AppShellLayout>
        );
    }

    return (
        <AppShellLayout
            navbar={<NavTabs items={visibleProjectTabs(header)} active={activeTab} onSelect={setActiveTab} />}
            breadcrumbs={[
                {label: "Your projects", id: "project-breadcrumb-projects", onClick: returnToProjects},
                {label: projectName, onClick: () => setActiveTab("overview")},
                {label: activeTabLabel},
            ]}
            onHomeClick={returnToProjects}
        >
            <div className="studio-page">
                <Title id="project-dashboard-heading" order={2}>{describeProjectName(header)}</Title>
                {header.status === "loaded" && (
                    <Text size="sm" c="dimmed">
                        {header.id} · v{header.version} ·{" "}
                        <Anchor component={Link} to="/docs/glossary">
                            Glossary
                        </Anchor>
                    </Text>
                )}
                {projectKey !== undefined && (
                    <AdvancedDisclosure label="project location">
                        <Text className="studio-technical-text" size="sm">Project path: {projectKey}</Text>
                        <Button variant="default" size="xs" mt="xs" onClick={copyProjectPath}>
                            Copy path
                        </Button>
                        {copyPathNotice && <Text size="xs" c="dimmed" aria-live="polite">{copyPathNotice}</Text>}
                    </AdvancedDisclosure>
                )}
                <Button variant="default" size="xs" mt="xs" onClick={handleClose} loading={closeGuard.isBlocked()}>
                    Close project
                </Button>
                {closeError && (
                    <div style={{marginTop: "0.5rem"}}>
                        <ErrorState message="We couldn't close this game. Try closing again. If it continues, finish any active work and reopen Studio." detail={closeError} />
                        <Button variant="default" size="xs" mt="xs" onClick={handleClose} loading={closeGuard.isBlocked()}>
                            Try closing again
                        </Button>
                    </div>
                )}
            </div>

            {header.status === "loading" && (
                <div style={{marginTop: "1rem"}}>
                    <LoadingState label="Opening your game…" />
                </div>
            )}
            {header.status === "error" && (
                <div style={{marginTop: "1rem"}}>
                    <ProjectOpeningErrorState message={header.message} detail={header.errorDetail} onReturnToProjects={() => navigate("/home/projects")} />
                </div>
            )}
            {(header.status === "loaded" || header.status === "outcome-source" || header.status === "artifact") && (
                <div
                    className="studio-page"
                    ref={panelRef}
                    role="region"
                    aria-labelledby="project-dashboard-heading"
                    tabIndex={-1}
                    style={{marginTop: "1rem"}}
                >
                    {migration?.message !== undefined && migration.destination === activeTab && (
                        <Alert color="blue" variant="light" mb="sm">
                            {migration.message}
                        </Alert>
                    )}
                    {(refreshError !== undefined || (navigationLifecycle.tab === activeTab && navigationLifecycle.status === "error")) && (
                        <>
                            <ErrorState message={`Could not refresh this project: ${refreshError ?? navigationLifecycle.message ?? "Unknown error"}`} />
                            <Button variant="default" size="xs" onClick={() => setActiveTab(navigationLifecycle.retryTab ?? activeTab)}>Retry project context</Button>
                        </>
                    )}
                    <Text
                        role="status"
                        aria-live="polite"
                        tabIndex={-1}
                        data-pokie-lifecycle-result="navigation"
                        data-pokie-lifecycle-route={activeTab}
                        data-pokie-lifecycle-result-control={`project-tab:${activeTab}`}
                        data-pokie-lifecycle-result-state="navigation"
                        data-pokie-lifecycle-terminal={navigationStatus}
                        size="xs"
                        c="dimmed"
                    >
                        {navigationMessage}
                    </Text>
                    {!activeTabSupported && activeTabDescriptor !== undefined && (
                        <>
                            <ErrorState message={describeUnsupportedTabMessage(activeTabDescriptor)} />
                            <Button variant="default" size="xs" mt="sm" onClick={() => setActiveTab("overview")}>
                                Go to Overview
                            </Button>
                        </>
                    )}
                    {activeTabSupported && (
                        <>
                            {activeTab === "overview" && header.status === "loaded" && (
                                <>
                                    <OverviewTab header={header} validation={validation} onRevalidate={runValidate} onOpenPlay={() => setActiveTab("play")} onOpenSimulation={() => setActiveTab("simulation")} sourceRevision={optimizerSourceChange?.projectRoot === header.projectRoot ? optimizerSourceChange.sourceRevision : undefined} exactMathRefreshKey={exactMathRefreshKey} autoComputeExactMath={autoComputeExactMath} autoRefreshStaleExactMath={autoRefreshStaleExactMathKey} autoRebuildExactMath={autoRebuildExactMathKey} onExactMathGenerated={() => setExactMathHintKey(value => value + 1)} />
                                    {header.type === "wasm" && (
                                        <WasmManifestInspection
                                            projectRoot={header.projectRoot}
                                            summary={`This canonical POKIE WASM artifact is integrity-bound; Studio enables only its declared operations. ${WASM_EXECUTION_BOUNDARY}`}
                                        />
                                    )}
                                </>
                            )}
                            {activeTab === "overview" && header.status === "outcome-source" && (
                                <OutcomeSourceOverview header={header} onRoundRecorded={() => {
                                    refreshRecentSpins();
                                    refreshReplayList();
                                }} />
                            )}
                            {activeTab === "overview" && header.status === "artifact" && (
                                header.type === "wasm"
                                    ? <WasmManifestInspection projectRoot={header.projectRoot} summary={header.wasmPresentation.inspectionSummary} />
                                    : <Text>This {describeProjectType(header.type).toLowerCase()} can be republished from Build/Export.</Text>
                            )}
                            {activeTab === "overview" && (header.status === "loaded" || header.status === "outcome-source" || header.status === "artifact") && <OptimizationPanel key={header.projectRoot} projectRoot={header.projectRoot} jobs={commonJobs} recoveryJob={recoveryJob?.operation === "optimization" ? recoveryJob : undefined} sourceChange={optimizerSourceChange?.projectRoot === header.projectRoot ? optimizerSourceChange : undefined} refreshKey={exactMathRefreshKey} exactMathRefreshKey={exactMathHintKey} onStarted={(sourceRevision) => {
                                // Retry owns only the pending form handoff. Once the server
                                // accepts its replacement, remounts must follow current work.
                                setRecoveryJob(job => job?.operation === "optimization" ? undefined : job);
                                setOptimizerSourceChange(previous => previous?.projectRoot === header.projectRoot && previous.sourceRevision === sourceRevision ? previous : {projectRoot: header.projectRoot, sourceRevision});
                            }} onApplied={handleOptimizationApplied} />}
                            {activeTab === "gameModel" && (
                                // GameModelTab owns all of its own fetch state locally (no page-level hook),
                                // so a genuine project switch needs a full remount, not just a re-render of a
                                // still-mounted instance holding the previous project's own projection.
                                // `editable` is exactly BLUEPRINT_BUILD_CAPABILITY -- a saved Blueprint
                                // Project Studio can load/save in place (see buildProjectGameModel's own doc
                                // comment); a materialized tsPackage never carries that capability, so it
                                // never offers Edit here.
                                <GameModelTab
                                    key={projectKey ?? "no-project"}
                                    editable={headerCapabilities.includes(BLUEPRINT_BUILD_CAPABILITY)}
                                    projectRoot={projectKey}
                                    onDirtyChange={setGameModelDirty}
                                    onBlueprintSaved={handleBlueprintSaved}
                                    projectActionGuardRef={projectActionGuardRef}
                                />
                            )}
                            {activeTab === "play" && (
                                <PlayTab
                                    key={projectKey ?? "no-project"}
                                    session={play.session}
                                    sessionId={play.sessionId}
                                    scenarioSummary={play.scenarioSummary}
                                    sessionNotice={playResetNotice}
                                    onNewSession={(seed, modeName, startingCredits) => {
                                        setPlayResetNotice(undefined);
                                        play.newSession(seed, modeName, undefined, startingCredits);
                                    }}
                                    onRestore={header.status === "loaded" && header.type === "wasm" && header.capabilities.includes("wasm.runtime.serialize") ? play.restore : undefined}
                                    onSpin={play.spin}
                                    onFindAnyWin={play.findAnyWin}
                                    onFindSymbolWin={play.findSymbolWin}
                                    onFindFreeGames={play.findFreeGames}
                                    onFindWinningFreeGames={play.findWinningFreeGames}
                                    availableModes={outcomeLibraryModes}
                                    canSetStartingCredits={header.status === "loaded" && header.type !== "wasm"}
                                />
                            )}
                            {activeTab === "simulation" && (
                                <SimulationTab
                                    key={projectKey ?? "no-project"}
                                    progress={simulation.progress}
                                    error={simulation.error}
                                    restorationMessage={simulationRestorationMessage}
                                    connectionError={simulation.connectionError}
                                    cancellationRequested={simulation.cancellationRequested}
                                    operation={simulation.operation}
                                    terminalReceipt={simulation.terminalReceipt}
                                    historicalResult={
                                        (reportDetail.status !== "empty" && (!simulation.resultCurrent || selectedReportId !== simulation.job?.id)) ||
                                        (simulation.job?.status === "completed" && !simulation.resultCurrent)
                                    }
                                    onRun={startRun}
                                    recoveryRequest={recoveryJob?.operation.includes("simulation") ? recoveryJob.request : undefined}
                                    onCancel={() => {
                                        // Clears eagerly (not just via the terminal-state effect) so the notice
                                        // doesn't linger for the ~poll-interval it takes the job to actually
                                        // reflect "cancelled".
                                        setRunAgainNotice(undefined);
                                        simulation.cancel();
                                    }}
                                    onRetry={() => {
                                        consumeSimulationRecovery();
                                        simulation.retry();
                                    }}
                                    recentRuns={reportsView}
                                    recentRunsError={reportsError}
                                    onRefreshRecentRuns={refreshReports}
                                    reviewedDetail={reportDetail}
                                    currentReportId={selectedReportId}
                                    onOpenHistoric={(entry: StudioSimulationReportListEntry) => selectReport(entry.id)}
                                    onRunAgain={onRunAgain}
                                    runAgainNotice={runAgainNotice}
                                    compareDetail={compareDetail}
                                    onCompare={onCompare}
                                    onClearCompare={onClearCompare}
                                    downloadUrls={
                                        reportDetail.status === "loaded" && selectedReportId
                                            ? {
                                                json: buildReportDownloadUrl(selectedReportId, "json"),
                                                markdown: buildReportDownloadUrl(selectedReportId, "markdown"),
                                                html: buildReportDownloadUrl(selectedReportId, "html"),
                                            }
                                            : undefined
                                    }
                                    availableModes={simulationModes}
                                    packageModes={header.status === "loaded"}
                                    modeDiscoveryError={simulationModesError}
                                    onDismissRecovery={dismissCommonJob}
                                />
                            )}
                            {activeTab === "replay" && (
                                <ReplayTab
                                    key={projectKey ?? "no-project"}
                                    progress={replay.progress}
                                    result={replay.job?.status === "completed" ? describeReplayResult(replay.job) : undefined}
                                    error={replay.error}
                                    onRun={runReplay}
                                    recoveryRequest={recoveryJob?.operation.includes("replay") ? recoveryJob.request : undefined}
                                    onCancel={replay.cancel}
                                    onRetry={() =>
                                        replay.job &&
                                        runReplay(
                                            replay.job.round,
                                            replay.job.seed,
                                            replay.job.simulationId,
                                            expectedReplay.status === "loaded",
                                            replay.job.modeName,
                                            expectedReplay.status === "loaded" ? expectedReplay.outcomeSource : replay.job.descriptor?.outcomeSource,
                                            importedAuditRecording ?? storedAuditRecording,
                                        )
                                    }
                                    listView={replayListView}
                                    listError={replayListError}
                                    onRefreshList={refreshReplayList}
                                    onInspectStored={onInspectStored}
                                    onCompareStored={onCompareStored}
                                    expected={expectedReplay}
                                    onLoadExpectedFromPaste={onLoadExpectedFromPaste}
                                    onClearExpected={clearExpectedReplay}
                                    comparison={replayComparison}
                                    recentSpins={recentSpinsView}
                                    recentSpinsError={recentSpinsError}
                                    onRefreshRecentSpins={refreshRecentSpins}
                                    recentRuns={reportsView}
                                    recentRunsError={reportsError}
                                    onRefreshRecentRuns={refreshReports}
                                    currentGame={header.status === "loaded" ? {id: header.id, version: header.version} : undefined}
                                    availableModes={outcomeLibraryModes}
                                />
                            )}
                            {activeTab === "exportDeploy" && (
                                <ExportDeployTab
                                    key={projectKey ?? "no-project"}
                                    capabilities={headerCapabilities}
                                    deployment={deployment}
                                    recoveryRequest={recoveryJob?.operation === "artifact-build" || recoveryJob?.operation === "deployment" || recoveryJob?.operation === "outcome-library-generation" ? recoveryJob.request : undefined}
                                    onFeatureOwnedOutcomeLibraryJobChange={handleFeatureOwnedOutcomeLibraryJobChange}
                                    onFeatureOutcomeLibraryRecoveryAction={handleFeatureOutcomeLibraryRecoveryAction}
                                />
                            )}
                            {activeTab === "certification" && (
                                // Same reasoning as GameModelTab's own key above -- CertificationTab owns
                                // all of its own stepper state locally (no page-level hook).
                                <CertificationTab key={projectKey ?? "no-project"} projectRoot={projectKey} recoveryRequest={recoveryJob?.operation.includes("certification") ? recoveryJob.request : undefined} />
                            )}
                            {activeTab === "provablyFair" && (
                                // Same reasoning as GameModelTab's own key above -- ProvablyFairTab owns
                                // all of its own stepper state locally (no page-level hook).
                                <ProvablyFairTab key={projectKey ?? "no-project"} projectRoot={projectKey} />
                            )}
                        </>
                    )}
                    {/* Polling job details belong after the active workflow so
                        progress, throughput and retained terminals cannot move
                        its controls while a user presses them. */}
                    <JobObservationNotice discoveryStatus={commonJobs.discoveryStatus} connectionError={commonJobs.connectionError} actionError={commonJobs.actionError ?? (activeTab !== "simulation" && simulation.error !== undefined ? `Simulation control failed. Try again or reattach to saved work. ${simulation.error}` : undefined)} onReattach={commonJobs.refresh} />
                    {visibleCommonJobs.length > 0 && (
                        <Stack gap="xs" mb="md" aria-labelledby="studio-operations-heading">
                            <Title id="studio-operations-heading" order={3}>Project work</Title>
                            <Text size="sm" c="dimmed">Current and saved work stays available here while you continue through this project.</Text>
                            {attentionCommonJobs.map(renderCommonJob)}
                            {finishedCommonJobs.length > 0 && (
                                <details className="studio-finished-jobs">
                                    <summary>Finished operations ({finishedCommonJobs.length})</summary>
                                    <Stack gap="xs" mt="xs">
                                        {finishedCommonJobs.map(renderCommonJob)}
                                    </Stack>
                                </details>
                            )}
                        </Stack>
                    )}
                    {jobProjectOpeningError !== undefined && <Alert role="alert" color="red">{jobProjectOpeningError}</Alert>}
                    {recoveryNavigationError !== undefined && <Alert role="alert" color="orange">{recoveryNavigationError}</Alert>}
                    {(jobProjectOpeningError !== undefined || visibleCommonJobs.some((job) => job.operation === "project-open-materialization" && job.result?.outputs?.some((output) => output.unavailableReason !== undefined))) &&
                        <Button variant="default" onClick={() => navigate("/home/projects")}>Find saved project in Projects</Button>}
                    {jobOutputNotice !== undefined && <Text size="xs" aria-live="polite" c="dimmed">{jobOutputNotice}</Text>}
                </div>
            )}
        </AppShellLayout>
    );
}
