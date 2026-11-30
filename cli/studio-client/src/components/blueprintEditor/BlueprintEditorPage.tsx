import {Alert, Anchor, Badge, Button, Collapse, Group, SegmentedControl, Text, Title} from "@mantine/core";
import {useDisclosure} from "@mantine/hooks";
import {useCallback, useEffect, useRef, useState} from "react";
import {useNavigate} from "react-router-dom";
import {checkBlueprintSource, loadBlueprint, previewBlueprintMath, saveBlueprint, saveManagedBlueprint, validateBlueprint} from "../../api/apiClient";
import type {ParSheetConversionEvidence, StudioProjectRegistryView} from "../../api/types";
import {useAllowNextDesignNavigation} from "../../context/DesignNavigationGuardContext";
import {useStudioApi} from "../../context/StudioApiProvider";
import {clearPersistedBlueprintDraft, loadPersistedBlueprintDraft, savePersistedBlueprintDraft} from "../../domain/blueprintDraftStorage";
import {createRecommendedBlueprint} from "../../domain/blueprintEditorState";
import type {BlueprintSectionId} from "../../domain/interpret/BlueprintSections";
import {errorMessage} from "../../domain/errorMessage";
import {balanceMetricsFromView, type PaytableBalanceNotice, type PaytableBalanceScope} from "../../domain/paytableBalance";
import {
    describeExistingProjectOpenError,
    describeManagedSaveFailure,
    describePathActionError,
} from "../../domain/pathActionError";
import {
    describeLoadResult,
    describeSaveManagedResult,
    describeSaveResult,
    describeValidation,
    type BlueprintLoadView,
    type BlueprintSaveView,
    type BlueprintValidationView,
} from "../../domain/interpret/BlueprintEditor";
import type {BuiltBlueprintSnapshot} from "../../domain/interpret/Home";
import {useBlueprintEditor, type BlueprintMutate} from "../../hooks/useBlueprintEditor";
import {useConfirm} from "../../hooks/useConfirm";
import {useDoubleSubmitGuard} from "../../hooks/useDoubleSubmitGuard";
import {useDesignFocusVisibility} from "../../hooks/useDesignFocusVisibility";
import {readFreeGames} from "../../domain/blueprintFormOps";
import {ProjectSwitchCancelledError, useConfirmedProjectOpen, useOpenProject} from "../../hooks/useOpenProject";
import {ErrorState} from "../common/ErrorState";
import {QuickActions} from "../common/QuickActions";
import {RecoveryNotice} from "../common/RecoveryNotice";
import {BetsList} from "./BetsList";
import {BlueprintBuildPanel} from "./BlueprintBuildPanel";
import {BlueprintJsonPanel} from "./BlueprintJsonPanel";
import {BlueprintLoadSaveControls} from "./BlueprintLoadSaveControls";
import {BlueprintValidationPanel} from "./BlueprintValidationPanel";
import {BlueprintMathPreviewPanel, type BlueprintMathPreviewStatus} from "./BlueprintMathPreviewPanel";
import {GameModelPreviewPanel} from "./GameModelPreviewPanel";
import {GettingStartedGuide} from "./GettingStartedGuide";
import {ReadinessChecklist} from "./ReadinessChecklist";
import {StartingPointPanel} from "./StartingPointPanel";
import {LayoutFieldset} from "./LayoutFieldset";
import {MetadataFieldset} from "./MetadataFieldset";
import {NewBlueprintDialog} from "./NewBlueprintDialog";
import {ParSheetImportExportPanel} from "./ParSheetImportExportPanel";
import {PaylinesEditor} from "./PaylinesEditor";
import {PaytableEditor} from "./PaytableEditor";
import {ReelGenerationModeSelector} from "./ReelGenerationModeSelector";
import {SaveAsNewProjectModal} from "./SaveAsNewProjectModal";
import {SectionedFormEditor} from "./SectionedFormEditor";
import {SymbolsTable} from "./SymbolsTable";

type StarterModeNotice = "lines20" | "ways" | "clusters" | "ways6x5" | "clusters6x5";

type ShapeBalanceNotice =
    | {status: "idle"}
    | {status: "loading"; phase: "before" | "after"; processed?: bigint; total?: bigint}
    | ({status: "ok"; rtp: number} & Extract<PaytableBalanceNotice, {status: "ok"}>)
    | {status: "error"; message: string};

function starterModeTitle(mode: StarterModeNotice): string {
    switch (mode) {
        case "lines20": return "20-line";
        case "ways6x5": return "6×5 ways";
        case "clusters6x5": return "6×5 clusters";
        case "ways": return "243-ways";
        case "clusters": return "Clusters";
        default: return "Starter";
    }
}

type BlueprintMode = "form" | "json";
type DebouncedCallbackTimer = {
    schedule: (callback: () => void, delayMs: number) => void;
    cancel: () => void;
    isScheduled: () => boolean;
};

// The guided Design Game editor's own auto-validate debounce (see the revision-bump effect below) --
// long enough that a normal typing burst (several field edits/blurs in quick succession) collapses into
// one request once the user actually pauses, short enough that the "stale" freshness state (see
// BlueprintValidationView's own doc comment) never lingers long enough to read as broken. Only ever
// scheduled in guided mode -- the raw/non-guided editor keeps its existing manual-only "Validate" button.
const AUTO_VALIDATE_DEBOUNCE_MS = 600;
// One entry per field edit; enough to recover a normal paytable experiment without retaining the
// entire editing session in memory.
const EDIT_HISTORY_LIMIT = 50;

function useDebouncedCallbackTimer(): DebouncedCallbackTimer {
    const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const cancel = useCallback((): void => {
        if (timerRef.current !== undefined) {
            clearTimeout(timerRef.current);
            timerRef.current = undefined;
        }
    }, []);
    const schedule = useCallback(
        (callback: () => void, delayMs: number): void => {
            cancel();
            timerRef.current = setTimeout(() => {
                timerRef.current = undefined;
                callback();
            }, delayMs);
        },
        [cancel],
    );
    const isScheduled = useCallback((): boolean => timerRef.current !== undefined, []);
    useEffect(() => cancel, [cancel]);
    return {schedule, cancel, isScheduled};
}

// The guided editor's own background check for the opened Blueprint source changing *externally* (see
// sourceVersionRef's own doc comment below) -- same 500ms interval useSimulationPoll/useReplayPoll/
// useProjectContext already use for their own real, setTimeout-based polling (see this project's own
// jest setupTests.ts doc comment), just uncapped in duration: unlike those (each polling a bounded job
// to completion), there's no natural end condition here beyond this page unmounting or the watched
// source itself being cleared (a New/Random/PAR-import replace, or an Undo).
const SOURCE_CHECK_POLL_MS = 500;

// The two ways this session's background source-check poll (see the poll effect below) can find the
// persisted Blueprint source no longer matching what this session believes it last confirmed:
// "changed" (a hand edit, another Studio tab, a CLI command -- the file itself still exists and reads
// fine, just isn't what was last confirmed) or "unavailable" (deleted, moved, or no longer valid JSON).
type SourceDrift = {kind: "changed"} | {kind: "unavailable"; message: string};

import {applyStandardBlueprintTemplate} from "../../domain/standardBlueprintTemplates";
// `guided`/`initialPath`/`initialParSheetPath` are purely additive -- omitted (the removed "Advanced
// Tools" raw editor's own usage), this component renders exactly as it always has. `guided` adds a step
// indicator + next-step hint and tucks JSON mode/Load-by-path/Save/PAR Sheet Import-Export/package builds
// behind an "advanced options" disclosure. Create game design saves the draft and opens its workspace;
// exporting a package works directly off the draft without requiring a saved source. `initialPath`, when set, auto-loads that blueprint
// on mount, reusing the exact same handleLoad a manual Load click would use. `initialParSheetPath` (set
// when Home's own Projects "Import Project" action detects a PAR sheet -- see HomePage's own doc
// comment) opens the advanced disclosure and hands the path to ParSheetImportExportPanel, which
// auto-runs Import against it on mount.
export function BlueprintEditorPage({
    guided = false,
    initialPath,
    initialParSheetPath,
    recoverParImport = false,
    recoveryRequest,
    recoveryGuardedByNavigation = false,
    initialBuildOutDir,
    onDirtyChange,
    onManagedProjectSaved,
    onParImportSettled,
    isVisible = true,
}: {
    guided?: boolean;
    initialPath?: string;
    initialParSheetPath?: string;
    /** A retained job restores its path for inspection but must not re-run Import automatically. */
    recoverParImport?: boolean;
    recoveryRequest?: Readonly<Record<string, unknown>>;
    /** Home blocks recovery route transitions before replacing a dirty mounted draft. */
    recoveryGuardedByNavigation?: boolean;
    /** Only Design build recovery supplies a package destination; PAR recovery uses a file path. */
    initialBuildOutDir?: string;
    onDirtyChange?: (dirty: boolean) => void;
    onManagedProjectSaved?: (registeredProject?: StudioProjectRegistryView) => void;
    /** Home refreshes its job observation after a PAR import reaches a terminal response. */
    onParImportSettled?: () => void;
    isVisible?: boolean;
} = {}) {
    const designRegion = useRef<HTMLDivElement>(null);
    useDesignFocusVisibility(designRegion, guided && isVisible);
    const fetchImpl = useStudioApi();
    const openWithConfirmation = useConfirmedProjectOpen();
    const openProject = useOpenProject();
    const navigate = useNavigate();
    const allowNextDesignNavigation = useAllowNextDesignNavigation();
    const confirm = useConfirm();
    // Design Game opens on a real, immediately playable Recommended Project. The raw editor remains
    // intentionally blank when used outside this guided entry point.
    const editor = useBlueprintEditor(guided ? createRecommendedBlueprint() : undefined);
    // A small, purely local edit history. It deliberately sits above the form sections so every
    // section's mutate() call passes through the same snapshot point; wholesale replacements
    // (New/Load/JSON Apply/PAR import) clear it via the formGeneration effect below.
    const editHistoryRef = useRef<Record<string, unknown>[]>([]);
    const editRedoRef = useRef<Record<string, unknown>[]>([]);
    const restoringEditHistoryRef = useRef(false);
    const [editHistoryAvailability, setEditHistoryAvailability] = useState({canUndo: false, canRedo: false});
    const [activeDesignSection, setActiveDesignSection] = useState<BlueprintSectionId>("basics");
    useEffect(() => {
        // loadFrom() is used both by wholesale replacements and by the two history handlers. Only the
        // latter may keep the stacks alive; every other formGeneration bump starts a new edit lifetime.
        if (restoringEditHistoryRef.current) {
            restoringEditHistoryRef.current = false;
            return;
        }
        editHistoryRef.current = [];
        editRedoRef.current = [];
        setEditHistoryAvailability({canUndo: false, canRedo: false});
        setActiveDesignSection("basics");
    }, [editor.formGeneration]);
    const [mode, setMode] = useState<BlueprintMode>("form");
    const [blueprintPath, setBlueprintPath] = useState<string>();
    const [recoveredDestination, setRecoveredDestination] = useState<string>();
    const [buildOutDir, setBuildOutDir] = useState<string>();
    // A replacement invalidates pending Load/Save responses as well as source observers.
    const draftIdentityRef = useRef(0);
    const [draftIdentity, setDraftIdentity] = useState(0);
    const isCurrentDraft = useCallback(() => draftIdentity === draftIdentityRef.current, [draftIdentity]);
    const [overwriteConfirmedForPath, setOverwriteConfirmedForPath] = useState<string>();
    const [loadView, setLoadView] = useState<BlueprintLoadView>({status: "idle"});
    const [saveView, setSaveView] = useState<BlueprintSaveView>({status: "idle"});
    // The guided flow's own prominent "Save" action (see handleGuidedSave below) -- kept separate from
    // `saveView` above since that one renders inside the advanced-options Collapse and would be invisible
    // whenever this action's own result needs to be seen.
    const [managedSaveView, setManagedSaveView] = useState<BlueprintSaveView>({status: "idle"});
    const [workspaceOpenError, setWorkspaceOpenError] = useState<string>();
    const [existingProjectOpenError, setExistingProjectOpenError] = useState<string>();
    const [workspaceOpenPending, setWorkspaceOpenPending] = useState(false);
    // A successful managed save immediately continues into its Workspace. Keep that terminal
    // navigation separate from the creator's save-result UI: once the Workspace has accepted the
    // project, an older creator result must not remain (or reappear) beside the Workspace outcome.
    const workspaceOpenRequestIdRef = useRef(0);
    const [showManagedConflictComparison, setShowManagedConflictComparison] = useState(false);
    const [validationView, setValidationView] = useState<BlueprintValidationView>({status: "idle"});
    // A click on the guided primary action must survive the field blur that starts its own
    // validation. Keep the intent while the check runs, then save the validated revision instead
    // of silently dropping the click (the button used to become disabled between mousedown and
    // click, so the click never reached the handler).
    const [guidedSavePending, setGuidedSavePending] = useState(false);
    const guidedSaveStartedRef = useRef(false);
    const guidedSaveTuneRef = useRef(false);
    const beginValidatedGuidedSaveRef = useRef<() => void>(() => undefined);
    const [mathPreviewStatus, setMathPreviewStatus] = useState<BlueprintMathPreviewStatus>("idle");
    // Read this tab's recovery slot once on mount. An explicit source route owns its initial
    // document. Restore remains an explicit replacement through the same dirty guards as Load;
    // mounting or validating the starter must not overwrite the pending recovery choice.
    const [persistedDraft] = useState(() => guided && recoveryRequest === undefined ? loadPersistedBlueprintDraft() : undefined);
    const [draftRecoveryDismissed, setDraftRecoveryDismissed] = useState(false);
    // The persistent "last successful build" record BlueprintBuildPanel renders -- kept here, not inside
    // that panel's own local state, so it survives that panel's own key={`build-${formGeneration}`}
    // remount on a "Restore built blueprint" (itself a wholesale replace, see handleRestoreBuilt below).
    // Cleared on every wholesale replace *except* a restore -- New/Load/Random/a PAR import all make the
    // draft describe a different blueprint than whatever was last built, so showing that old build's
    // summary (and offering to "restore" back to it) would be actively misleading.
    const [builtSnapshot, setBuiltSnapshot] = useState<BuiltBlueprintSnapshot | undefined>(undefined);
    // The .xlsx PAR sheet workbook this draft was Applied from (see handleApplyImportedBlueprint below),
    // undefined for a draft that was never touched by a PAR import -- carried forward through edits, the
    // guided flow's own first Save (as `sourceWorkbookPath`, see handleGuidedSave), a browser-refresh draft
    // recovery (see blueprintDraftStorage's own PersistedBlueprintDraft), and the New flow's own Undo, so
    // "Imported from PAR" stays true of this draft's identity through the whole Apply -> Save ->
    // reopen-from-Projects lifecycle rather than only for the one request that happens to run right after
    // Apply. Deliberately NOT cleared by a successful guided Save -- the whole point is that this project's
    // provenance survives being saved, exactly like the persisted StudioProjectRegistryEntry it produced
    // (see StudioProjectRegistryEntry's own doc comment).
    const [importedFromParSheetPath, setImportedFromParSheetPath] = useState<string | undefined>(undefined);
    const [parConversionEvidence, setParConversionEvidence] = useState<ParSheetConversionEvidence | undefined>(undefined);
    // `losslessEligible` belongs to the exact imported document.  Keep the
    // import revision separately so ordinary editor mutations cannot keep a
    // green lossless claim in local draft persistence while the save request
    // is waiting for the server's hash check.
    const importedParBlueprintRevisionRef = useRef<number | undefined>(undefined);
    const loadGuard = useDoubleSubmitGuard();
    const saveGuard = useDoubleSubmitGuard();
    const {begin: beginValidate, end: endValidate, isBlocked: isValidateBlocked} = useDoubleSubmitGuard();
    const [advancedOpened, {toggle: toggleAdvanced, open: openAdvanced}] = useDisclosure(Boolean(initialParSheetPath || recoveryRequest !== undefined));
    // The guided landing's three launch cards disappear once the author has committed to a path or
    // started editing. They are a launcher, not a permanent banner on top of every later screen.
    const [startingPointDismissed, setStartingPointDismissed] = useState(false);
    const [starterModeNotice, setStarterModeNotice] = useState<StarterModeNotice | undefined>(undefined);
    const [freeGamesBalanceOffer, setFreeGamesBalanceOffer] = useState(false);
    const [shapeBalanceNotice, setShapeBalanceNotice] = useState<ShapeBalanceNotice>({status: "idle"});
    const [saveAsNewProjectOpen, setSaveAsNewProjectOpen] = useState(false);
    const shapeBalanceRequestRef = useRef(0);
    const shapeBalanceAbortRef = useRef<AbortController | undefined>(undefined);
    const latestBlueprintContentRef = useRef(JSON.stringify(editor.state.blueprint));
    useEffect(() => {
        latestBlueprintContentRef.current = JSON.stringify(editor.state.blueprint);
        if (readFreeGames(editor.state.blueprint) === undefined) setFreeGamesBalanceOffer(false);
    }, [editor.state.blueprint]);
    useEffect(() => {
        shapeBalanceAbortRef.current?.abort();
        setShapeBalanceNotice({status: "idle"});
    }, [starterModeNotice]);
    useEffect(() => () => shapeBalanceAbortRef.current?.abort(), []);
    // The PAR path from Projects -> "Open in Start a game" is a one-shot request. Once the user
    // replaces the draft with Blank/Starter/Random/Load, it must not auto-import again into the new
    // draft and leave a stale "Imported — not applied yet" panel beside unrelated content.
    const [pendingParSheetPath, setPendingParSheetPath] = useState(initialParSheetPath);
    useEffect(() => {
        setPendingParSheetPath(initialParSheetPath);
    }, [initialParSheetPath]);
    // useDisclosure's own initial value above only ever covers a fresh mount -- Projects -> Design (both
    // under the same `/home/:tab` route, see HomePage's own routing doc comment) never remounts this page,
    // so a *second* "Import Project" -> "Open in Design Game" click while already on the Design tab would
    // otherwise land on a PAR sheet the advanced-options Collapse (and therefore
    // ParSheetImportExportPanel's own auto-import effect inside it -- Mantine's Collapse defers a hidden
    // child's effects via React's Activity API) never actually reveals. Reacting to initialParSheetPath
    // itself, not just reading it once, closes that gap the same way ParSheetImportExportPanel's own
    // initialImportPath effect below now does.
    useEffect(() => {
        if (initialParSheetPath || recoveryRequest !== undefined) {
            openAdvanced();
        }
    }, [initialParSheetPath, openAdvanced, recoveryRequest]);
    const [newDialogOpened, {open: openNewDialog, close: closeNewDialog}] = useDisclosure(false);
    // A single-level "undo" for the New flow's own Blank/Generate random replace -- see
    // handleChooseBlank/handleUseRandomBlueprint below for where this is captured, and
    // handleUndoReplace for the restore itself. `validAtRevision` is the revision the replace itself
    // produced (see loadBlueprintEditorState's own "always fromRevision + 1"): any further edit bumps
    // `editor.state.revision` past it, which is what makes the "Undo" banner disappear on its own the
    // moment the user commits to the new draft by editing it, without a separate reset effect.
    const [undoSnapshot, setUndoSnapshot] = useState<
        | {
              blueprint: unknown;
              path: string | undefined;
              overwriteConfirmedForPath: string | undefined;
              wasClean: boolean;
              builtSnapshot: BuiltBlueprintSnapshot | undefined;
              validAtRevision: number;
              importedFromParSheetPath: string | undefined;
          }
        | undefined
    >(undefined);

    // Dirty-tracking: `cleanRevisionRef` is the last revision known to be "safe" -- freshly loaded or
    // freshly saved, i.e. matches the source blueprint on disk -- any revision past it means there are
    // edits unsaved to disk. Deliberately NOT also "freshly built": building a package is a separate fact
    // from saving the source (see BlueprintBuildPanel's own `onBuilt` doc comment), so it must never mark
    // this clean -- doing so used to hide a genuinely unsaved draft's own unsaved-changes warning the
    // moment it happened to build successfully. New/Load reset it via `nextFormGenerationIsClean`
    // (consumed in the formGeneration effect below, since only a *post-commit* read of
    // `editor.state.revision` is correct there -- see the stabilization-pass plan for why manual `+1`
    // arithmetic in the click handler isn't reliable). A successful JSON-textarea apply also bumps
    // formGeneration but is deliberately NOT treated as clean -- it's still an unsaved edit, just a
    // wholesale one.
    const cleanRevisionRef = useRef(editor.state.revision);
    const editorRevisionRef = useRef(editor.state.revision);
    useEffect(() => {
        editorRevisionRef.current = editor.state.revision;
    }, [editor.state.revision]);
    const nextFormGenerationIsClean = useRef(false);
    // Whether the JSON-mode textarea currently holds a typed edit that was never "Apply JSON"-ed --
    // reported up by BlueprintJsonPanel's own dirty derivation (live text vs. editor.state.jsonText).
    // Folded into `isDirty` below so this unsaved, in-progress edit gets exactly the same New/navigation/
    // beforeunload protection a Form edit already has, instead of the zero-warning silent loss switching
    // away from JSON mode (or navigating away) used to cause. Reset on every wholesale replace
    // (New/Load/a successful JSON apply all bump formGeneration) since BlueprintJsonPanel remounts fresh,
    // in sync, at that point -- see the formGeneration effect below.
    const [sequenceDraftDirty, setSequenceDraftDirty] = useState(false);
    const [jsonDraftDirty, setJsonDraftDirty] = useState(false);
    const jsonDraftDirtyRef = useRef(false);
    const reportJsonDraftDirty = useCallback((dirty: boolean): void => {
        jsonDraftDirtyRef.current = dirty;
        setJsonDraftDirty(dirty);
    }, []);
    // Save success mutates cleanRevisionRef from an async callback, which (being a ref) doesn't itself
    // trigger a re-render -- this forces one so `isDirty` below gets recomputed against whatever
    // editor.state.revision *actually* is by then (which may have moved past what was saved, if the user
    // kept editing during the round-trip -- markClean must never just report "not dirty").
    const [cleanRevisionVersion, forceRerenderAfterMarkClean] = useState(0);
    const markClean = (revisionThatWasPersisted: number): void => {
        cleanRevisionRef.current = revisionThatWasPersisted;
        forceRerenderAfterMarkClean((n) => n + 1);
    };
    useEffect(() => {
        if (nextFormGenerationIsClean.current) {
            cleanRevisionRef.current = editorRevisionRef.current;
            nextFormGenerationIsClean.current = false;
        }
        reportJsonDraftDirty(false);
        setSequenceDraftDirty(false);
    }, [editor.formGeneration, reportJsonDraftDirty]);
    // Refs must never be read during render (react-hooks/refs), so this effect reads
    // cleanRevisionRef.current after commit. It runs when the revision or either draft marker changes;
    // cleanRevisionVersion also advances on markClean, when the revision itself did not move.
    // `isDirty` mirrors the same computation into render-readable state -- the New flow's own dialog
    // needs it synchronously (to decide whether to gate behind a Save/Discard/Cancel confirm) rather
    // than only as a side-effecting callback.
    const [isDirty, setIsDirty] = useState(false);
    useEffect(() => {
        const dirty = editor.state.revision !== cleanRevisionRef.current || jsonDraftDirty || sequenceDraftDirty;
        setIsDirty(dirty);
        onDirtyChange?.(dirty);
    }, [cleanRevisionVersion, editor.state.revision, jsonDraftDirty, onDirtyChange, sequenceDraftDirty]);

    // A second, independent staleness signal alongside revision: incremented once per validate request
    // that actually starts, so a request whose *response* arrives after a *newer* validate request began
    // is recognized as stale even in the (currently impossible, since the validate guard already
    // serializes validate calls) case that guarantee ever changes.
    const validateRequestIdRef = useRef(0);
    const validationAbortRef = useRef<AbortController | undefined>(undefined);
    const validationMountedRef = useRef(true);
    // A transient validation-request failure (for example while a parallel simulation is saturating
    // the local server) must not leave the guided Create action permanently disabled. Retry exactly
    // once for the revision that failed; a second failure remains visible and the explicit Retry
    // validation control stays available. Never retry a superseded revision.
    const autoRetriedValidationRevisionRef = useRef<number | undefined>(undefined);
    const autoRetryValidationTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => {
        validationMountedRef.current = true;
        return () => {
            validationMountedRef.current = false;
            validateRequestIdRef.current++;
            validationAbortRef.current?.abort();
            if (autoRetryValidationTimerRef.current !== undefined) {
                clearTimeout(autoRetryValidationTimerRef.current);
                autoRetryValidationTimerRef.current = undefined;
            }
        };
    }, []);
    // Bind a completed check to the exact model snapshot. A rendered ok control may lose
    // readiness when focus commits a field blur, before its activation finishes.
    const completedValidationRef = useRef<{
        revision: number;
        blueprint: Record<string, unknown>;
        validation: BlueprintValidationView;
    } | undefined>(undefined);
    // Clear a completed result at the event boundary too. React may batch a field change and the
    // following Create Project click, so waiting for the revision effect would leave the preceding
    // valid result observable by that click.
    const mutateBlueprint: BlueprintMutate = (mutate) => {
        completedValidationRef.current = undefined;
        validationAbortRef.current?.abort();
        // The scale result describes the exact draft it was computed from. Any ordinary edit makes it
        // stale, so clear it (and the "exact preview available" badge) at the same event boundary.
        setShapeBalanceNotice({status: "idle"});
        // A focus transfer to Create can commit a field's blur edit. Invalidate the rendered
        // result in that same batch, before the revision effect schedules the next check.
        setValidationView((previous) => {
            if (guided && isValidateBlocked()) {
                return {status: "loading"};
            }
            return previous.status === "ok" || previous.status === "invalid" ? {status: "stale"} : previous;
        });
        const before = editor.getCurrentState().blueprint;
        editor.mutate(mutate);
        editHistoryRef.current = [...editHistoryRef.current.slice(-(EDIT_HISTORY_LIMIT - 1)), before];
        editRedoRef.current = [];
        setEditHistoryAvailability({canUndo: true, canRedo: false});
    };
    const handleBalancePaytable = async (
        targetRtp: number = 0.96,
        scope: PaytableBalanceScope = readFreeGames(editor.state.blueprint) === undefined ? "paid" : "whole",
    ): Promise<void> => {
        const sourceJson = JSON.stringify(editor.state.blueprint);
        const source = JSON.parse(sourceJson) as Record<string, unknown>;
        shapeBalanceAbortRef.current?.abort();
        const controller = new AbortController();
        shapeBalanceAbortRef.current = controller;
        const request = ++shapeBalanceRequestRef.current;
        setShapeBalanceNotice({status: "loading", phase: "before"});
        try {
            const sourceView = await previewBlueprintMath(fetchImpl, source, controller.signal, (processed, total) => {
                if (request === shapeBalanceRequestRef.current) {
                    setShapeBalanceNotice({status: "loading", phase: "before", processed, total});
                }
            });
            if (request !== shapeBalanceRequestRef.current) return;
            if (sourceView.status !== "ok") {
                const capGuidance = (/exact preview cap/i).test(sourceView.message)
                    ? " The one-click scale needs an exact current RTP. Save the design, compute its exact table on Overview, then use Optimize math for a field-level adjustment."
                    : "";
                setShapeBalanceNotice({status: "error", message: `${sourceView.message}${capGuidance}`});
                return;
            }
            const before = balanceMetricsFromView(sourceView, scope);
            if (before === undefined || !Number.isFinite(before.rtp) || before.rtp <= 0) {
                setShapeBalanceNotice({
                    status: "error",
                    message: scope === "whole"
                        ? "This draft has no finite exact whole-round RTP to scale from. Check the free-games cap and awards."
                        : "This shape has no positive exact paid-spin RTP to scale from.",
                });
                return;
            }
            const scale = targetRtp / before.rtp;
            const balanced = JSON.parse(sourceJson) as Record<string, unknown>;
            const paytable = balanced.paytable as Record<string, Record<string, unknown>> | undefined;
            if (paytable === undefined) {
                setShapeBalanceNotice({status: "error", message: "This draft has no paytable to balance."});
                return;
            }
            for (const payouts of Object.values(paytable)) for (const count of Object.keys(payouts)) {
                const value = payouts[count];
                if (typeof value === "number" && value > 0) payouts[count] = Math.max(0.0001, Math.round(value * scale * 10000) / 10000);
            }
            setShapeBalanceNotice({status: "loading", phase: "after"});
            const balancedView = await previewBlueprintMath(fetchImpl, balanced, controller.signal, (processed, total) => {
                if (request === shapeBalanceRequestRef.current) {
                    setShapeBalanceNotice({status: "loading", phase: "after", processed, total});
                }
            });
            if (request !== shapeBalanceRequestRef.current) return;
            if (balancedView.status !== "ok") {
                const capGuidance = (/exact preview cap/i).test(balancedView.message)
                    ? " The scaled draft would exceed the draft exact-preview cap; save the design and compute its exact table on Overview, or reduce the reel space."
                    : "";
                setShapeBalanceNotice({status: "error", message: `${balancedView.message}${capGuidance}`});
                return;
            }
            const after = balanceMetricsFromView(balancedView, scope);
            if (after === undefined || !Number.isFinite(after.rtp)) {
                setShapeBalanceNotice({status: "error", message: "The balanced preview did not report a finite exact RTP for the selected scope."});
                return;
            }
            if (latestBlueprintContentRef.current !== sourceJson) {
                setShapeBalanceNotice({status: "error", message: "The draft changed while exact math was running; balance was not applied. Try again on the current draft."});
                return;
            }
            mutateBlueprint((draft) => {
                draft.paytable = balanced.paytable;
            });
            setShapeBalanceNotice({status: "ok", rtp: after.rtp, targetRtp, scope, before, after});
            // The scale action computed exact math for the applied draft; keep the readiness badge honest
            // until the next edit clears this notice.
            setMathPreviewStatus("ok");
        } catch (error) {
            if (request !== shapeBalanceRequestRef.current || controller.signal.aborted) return;
            setShapeBalanceNotice({status: "error", message: errorMessage(error)});
        }
    };
    const {schedule: scheduleAutoValidate, cancel: cancelAutoValidate, isScheduled: isAutoValidateScheduled} = useDebouncedCallbackTimer();

    // Declared here (rather than down among the other handlers) so the auto-validate debounce inside the
    // revision-bump effect just below can call it directly -- an equivalent ref-indirection would only
    // obscure the same thing ESLint's own react-hooks/immutability rule is asking for: a function used by
    // an earlier-declared effect must itself be declared first.
    const handleValidate = (): void => {
        if (!beginValidate()) {
            return;
        }
        if (autoRetryValidationTimerRef.current !== undefined) {
            clearTimeout(autoRetryValidationTimerRef.current);
            autoRetryValidationTimerRef.current = undefined;
        }
        // Captured now, at request-send time -- compared against the *current* refs at response time, so
        // a response for a blueprint that's since changed (an edit, New, Load, JSON Apply -- anything
        // that bumped revision) or been superseded by a newer validate request is discarded rather than
        // clobbering whatever the current, already-reset-to-idle state should be.
        const currentState = editor.getCurrentState();
        const requestedRevision = currentState.revision;
        const requestId = ++validateRequestIdRef.current;
        const controller = new AbortController();
        validationAbortRef.current?.abort();
        validationAbortRef.current = controller;
        // A new check of even the same revision supersedes the cached result.
        // An activation must never save using a superseded completed result.
        completedValidationRef.current = undefined;
        const isStale = (): boolean => requestId !== validateRequestIdRef.current || requestedRevision !== editor.getCurrentState().revision;
        setValidationView({status: "loading"});
        validateBlueprint(fetchImpl, currentState.blueprint, controller.signal)
            .then((result) => {
                if (isStale() || controller.signal.aborted) {
                    return;
                }
                const validation = describeValidation(result);
                completedValidationRef.current = {revision: requestedRevision, blueprint: currentState.blueprint, validation};
                autoRetriedValidationRevisionRef.current = undefined;
                setValidationView(validation);
            })
            .catch((error: unknown) => {
                if (isStale() || controller.signal.aborted) {
                    return;
                }
                const validation: BlueprintValidationView = {status: "error", message: errorMessage(error)};
                completedValidationRef.current = {revision: requestedRevision, blueprint: currentState.blueprint, validation};
                setValidationView(validation);
                if (guided && isVisible && autoRetriedValidationRevisionRef.current !== requestedRevision) {
                    autoRetriedValidationRevisionRef.current = requestedRevision;
                    autoRetryValidationTimerRef.current = setTimeout(() => {
                        autoRetryValidationTimerRef.current = undefined;
                        if (validationMountedRef.current && requestedRevision === editor.getCurrentState().revision) {
                            handleValidateRef.current();
                        }
                    }, 1_000);
                }
            })
            .finally(() => {
                endValidate();
                // An edit can outlive the 600ms debounce while this request still owns the validate guard.
                // In that case the scheduled check already fired, observed the guard, and returned;
                // re-run now so the edited revision does not remain permanently unvalidated. When the
                // debounce is still pending it remains the single owner of that follow-up instead.
                if (
                    validationMountedRef.current &&
                    guided &&
                    isVisible &&
                    requestedRevision !== editor.getCurrentState().revision &&
                    !isAutoValidateScheduled()
                ) {
                    handleValidateRef.current();
                }
            });
    };

    // Always the *latest* handleValidate closure -- kept up to date every render so the background
    // source-check poll below (whose own recursive setTimeout chain is set up once, at mount, and would
    // otherwise keep calling back into whichever handleValidate closure happened to exist that one time)
    // always revalidates against the editor's current blueprint/revision, not a stale mount-time snapshot.
    const handleValidateRef = useRef(handleValidate);
    useEffect(() => {
        handleValidateRef.current = handleValidate;
    });

    // The path + content-hash of the persisted Blueprint source this session currently believes it's
    // watching for external changes -- set together with `blueprintPath` on a successful Load or Save
    // (this exact content is now known to match what's on disk), and cleared (`undefined`) by every
    // wholesale replace that leaves `blueprintPath` describing something this ref's own hash no longer
    // corresponds to (New/Random/PAR-import/Undo -- see each handler's own assignment below). The
    // background poll effect below only ever calls checkBlueprintSource while this is set, and treats a
    // resolved check's own object identity (captured as `watched` at request-send time) as its staleness
    // guard: once a newer Load/Save/change-detection has replaced `sourceVersionRef.current` with a
    // different object, an earlier, now-late response for the *previous* one is recognized as no longer
    // describing what's open and is discarded -- the same current-revision comparison
    // style guard handleValidate's own isStale() uses, just keyed on this ref's identity instead of a
    // revision number, since a source-check response doesn't carry (or need) one of its own.
    const sourceVersionRef = useRef<{path: string; hash: string} | undefined>(undefined);
    // Once drift is found, retain sourceVersionRef as the save's expected hash but stop repeatedly
    // polling the same known-conflicted snapshot. Load or a successful Save clears this pause together
    // with establishing a new source baseline.
    const sourceCheckPausedRef = useRef(false);

    // Set once the background source-check poll below (never any other caller) confirms the persisted
    // Blueprint source `sourceVersionRef` was watching either changed externally ("changed") or has
    // become unreadable (deleted, moved, or no longer valid JSON -- "load-error", see SourceDrift's own
    // doc comment for the two kinds). Deliberately independent of `validationView`: the whole point is
    // that a stale-but-still-"ok"-looking validation of the in-memory draft must never again read as
    // authorizing Build once the persisted source it was last confirmed against has moved on, even after
    // a later content-only edit/auto-validate legitimately re-earns "ok" for the draft itself (see
    // guidedBuildBlocked below, which ANDs both) -- a "changed" result's own guarded revalidate (below)
    // is purely informational about the *current* in-memory draft and must never, by itself, restore the
    // normal Valid/Ready-to-build presentation. Cleared -- the only way out, matching this step's own
    // "block ... until an appropriate reload/save action" contract -- by every handler that establishes a
    // fresh known-good `sourceVersionRef` baseline (Load, Save, guided Save) or that replaces the draft
    // wholesale with something that has no persisted source of its own to complain about (New/Random/
    // Undo/PAR-import, which also clear `sourceVersionRef` itself).
    const [sourceDrift, setSourceDrift] = useState<SourceDrift | undefined>(undefined);

    // A form edit, New, Load, and a successful JSON Apply all bump `revision` (see
    // blueprintEditorState.ts's own doc comment). Every run of this effect, including the very first
    // (component mount):
    //   - resets validationView, uniformly making *any* revision bump stale a previous validation result
    //     -- section statuses (describeSectionStatus already returns "neutral" for "idle"), the guided
    //     progress list/NextStepCallout ("Ready to build" only shows for "ok"), and guided Build-gating
    //     (below, keyed off "ok") all revert for free, with no separate reset needed at each call site.
    //     Guided mode resets to "stale" (not "idle") when the *previous* result was itself a completed
    //     check ("ok"/"invalid"/already-"stale") -- see BlueprintValidationView's own doc comment for why
    //     that's a more truthful state than "never checked" here; every other case (never validated yet,
    //     or non-guided) still resets to plain "idle", exactly as before this pass. The very first run's
    //     own `prev` is always the initial {status: "idle"}, so this step alone is a no-op then.
    //   - (guided only) schedules a debounced auto-validate -- freshness-aware validation running on
    //     every edit *and*, this step's own addition, on the guided editor's very first open, so a
    //     freshly opened blueprint is validated without requiring an edit first (see this step's own
    //     "runs on initial open/load" contract). Skipped on the very first run when `initialPath` is set:
    //     that mount is about to be wholesale-replaced within a tick or two by handleLoad's own
    //     initialPath effect below, whose *own* revision bump reaches this same branch again (this time
    //     not the first run) and reschedules against the real, loaded content -- validating the
    //     throwaway starter blueprint first would only flash a misleading result and waste a request.
    //     Every run except the very first one also autosaves the current draft to this tab's own
    //     recovery slot first -- skipped on mount for the same reason persistedDraft itself is only ever
    //     read once, at mount (see persistedDraft's own doc comment): saving here, before the user has
    //     had any chance to act on a RecoveryNotice still offering an *earlier* draft, would silently
    //     clobber it with whatever this fresh mount starts showing (the blank starter, or -- a moment
    //     later -- initialPath's own load). The non-guided/raw editor keeps its previous manual-only
    //     contract throughout.
    // handleChooseBlank/handleUseRandomBlueprint set validationView explicitly too (see their own doc
    // comments) purely to avoid a one-frame stale-validation flash between their own replace and this
    // effect running; every other bump still relies on this alone.
    const hasRunRevisionEffectRef = useRef(false);
    // Visibility changes and StrictMode's repeated mount effects are not document edits. In
    // particular, neither may replace the retained draft with this mount's starter document.
    const lastPersistedRevisionRef = useRef(editor.state.revision);
    // Kept separately from the validation debounce: this one only yields a primary action until React
    // has drained the input's preceding blur batch (see handleGuidedSave below).
    const guidedSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const endSave = saveGuard.end;
    const cancelDeferredGuidedSave = useCallback((): void => {
        if (guidedSaveTimerRef.current === undefined) return;
        clearTimeout(guidedSaveTimerRef.current);
        guidedSaveTimerRef.current = undefined;
        // Only the deferred, unsubmitted activation owns this timer. Submitted saves release
        // the same guard in their request's finally; replacement must not unlock those requests.
        endSave();
    }, [endSave]);
    useEffect(() => {
        const isInitialMount = !hasRunRevisionEffectRef.current;
        hasRunRevisionEffectRef.current = true;
        // Typing can outlast the debounce while an older check is still in flight. Keep its busy
        // boundary visible until the current revision's follow-up settles; the old result is discarded.
        setValidationView((prev) => {
            if (guided && isVisible && isValidateBlocked()) {
                return {status: "loading"};
            }
            return guided && (prev.status === "ok" || prev.status === "invalid" || prev.status === "stale") ? {status: "stale"} : {status: "idle"};
        });
        if (!guided || !isVisible) {
            cancelAutoValidate();
            return undefined;
        }
        if (isInitialMount && initialPath) {
            return undefined;
        }
        if (!isInitialMount && editor.state.revision !== lastPersistedRevisionRef.current) {
            lastPersistedRevisionRef.current = editor.state.revision;
            // Source loads and no-op mounts cannot overwrite an unanswered recovery choice.
            if (!persistedDraft || draftRecoveryDismissed || editor.state.revision !== cleanRevisionRef.current) {
                savePersistedBlueprintDraft(editor.state.blueprint, importedFromParSheetPath, parConversionEvidence);
            }
        }
        scheduleAutoValidate(() => handleValidateRef.current(), AUTO_VALIDATE_DEBOUNCE_MS);
        return cancelAutoValidate;
    }, [cancelAutoValidate, draftRecoveryDismissed, editor.state.blueprint, editor.state.revision, guided, importedFromParSheetPath, initialPath, isValidateBlocked, isVisible, parConversionEvidence, persistedDraft, scheduleAutoValidate]);

    // Cancel the unsubmitted guided action on unmount as well as on draft replacement.
    useEffect(() => cancelDeferredGuidedSave, [cancelDeferredGuidedSave]);

    // Detects the persisted Blueprint source (whatever sourceVersionRef above is currently watching)
    // changing *externally* -- a hand edit, another Studio tab, a CLI command, anything that isn't this
    // same editor's own Load/Save round trip -- so that a stale-on-disk baseline is never silently kept
    // authorizing Build. Runs continuously in the background for as long as this page (guided mode only,
    // matching every other freshness trigger here -- see handleBuilt's own `if (guided)`) is mounted,
    // recursively self-scheduling via setTimeout the same way useSimulationPoll/useReplayPoll's own
    // `poll()` does, rather than `setInterval` -- so a slow in-flight check request (or the app tab going
    // backgrounded/throttled) can never stack up overlapping requests.
    //
    // A "changed" result invalidates the prior validation result (bumped to "stale", the same truthful
    // "checked, then changed" state a revision-bump/Build already produce) and the materialized runtime
    // cache (`builtSnapshot` -- see its own doc comment for why any record of "this exact content was
    // successfully built" must not survive the baseline it was built against moving out from under it),
    // then kicks off a fresh handleValidate() of the *current* in-editor content, never the changed
    // file's own content: this deliberately does not reload/replace the editor's blueprint (an
    // in-progress, unsaved edit must never be silently clobbered by a background check), only
    // re-establishes whether that content is still known-valid on its own terms. It also sets
    // `sourceDrift` to a persistent "changed" diagnostic: the file this session believed it was watching
    // has moved on, and no amount of revalidating the (unchanged) in-memory draft can make that untrue --
    // Build and the "Ready to build"/"Validate" step presentation stay blocked/withheld regardless of
    // what that guarded revalidate finds, until an actual reload or save re-establishes a fresh baseline
    // (see sourceDrift's own doc comment).
    //
    // A "load-error" result -- the persisted source has gone missing, unparseable, or otherwise
    // unreadable, mirroring load()'s own outcome for the same path -- invalidates the same two things a
    // "changed" result does, but never re-arms `sourceVersionRef` (there's no fresh hash to watch) and
    // sets `sourceDrift`'s other kind ("unavailable"), the same persistent diagnostic that a guarded
    // content-only revalidate can never clear on its own (see sourceDrift's own doc comment for why
    // Build stays blocked even once that revalidate reports "ok" again).
    //
    // `watched` is captured once, at request-send time, and compared by identity (not by value) against
    // `sourceVersionRef.current` when the response arrives -- see that ref's own doc comment for why an
    // identity mismatch (a newer Load/Save, or a previous, faster-resolving check already having detected
    // and applied this same change) means this response no longer describes what's open and must be
    // discarded outright, the same "late response for the pre-change source" guard handleValidate's own
    // isStale() already gives every validate request.
    const sourceCheckCancelledRef = useRef(false);
    const sourceCheckTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => {
        if (!guided) {
            return undefined;
        }
        sourceCheckCancelledRef.current = false;

        function scheduleNextCheck(): void {
            if (sourceCheckCancelledRef.current) {
                return;
            }
            sourceCheckTimerRef.current = setTimeout(runCheck, SOURCE_CHECK_POLL_MS);
        }

        function runCheck(): void {
            if (sourceCheckCancelledRef.current) {
                return;
            }
            if (sourceCheckPausedRef.current) {
                scheduleNextCheck();
                return;
            }
            const watched = sourceVersionRef.current;
            if (watched === undefined) {
                scheduleNextCheck();
                return;
            }
            checkBlueprintSource(fetchImpl, watched.path, watched.hash)
                .then((result) => {
                    if (sourceCheckCancelledRef.current || sourceVersionRef.current !== watched) {
                        return;
                    }
                    if (result.status === "changed") {
                        sourceCheckPausedRef.current = true;
                        setBuiltSnapshot(undefined);
                        setValidationView((prev) =>
                            prev.status === "ok" || prev.status === "invalid" || prev.status === "stale" ? {status: "stale"} : prev,
                        );
                        handleValidateRef.current();
                        // The persisted source itself moved on -- see sourceDrift's own doc comment for
                        // why this persists regardless of what that guarded revalidate above finds for
                        // the (unchanged) in-memory draft.
                        setSourceDrift({kind: "changed"});
                    } else if (result.status === "load-error") {
                        // No fresh hash to re-arm with, and nothing left to watch until a real
                        // reload/save re-establishes a source -- see sourceDrift's own doc comment.
                        sourceVersionRef.current = undefined;
                        sourceCheckPausedRef.current = true;
                        setBuiltSnapshot(undefined);
                        setValidationView((prev) =>
                            prev.status === "ok" || prev.status === "invalid" || prev.status === "stale" ? {status: "stale"} : prev,
                        );
                        handleValidateRef.current();
                        setSourceDrift({kind: "unavailable", message: describePathActionError("The opened game design source", result.error)});
                    }
                })
                .catch(() => undefined)
                .finally(scheduleNextCheck);
        }

        scheduleNextCheck();
        return () => {
            sourceCheckCancelledRef.current = true;
            if (sourceCheckTimerRef.current !== undefined) {
                clearTimeout(sourceCheckTimerRef.current);
            }
        };
    }, [fetchImpl, guided]);

    // Captures whatever's in the editor right now, right before a New-flow replace (Blank or Generate
    // random) overwrites it -- what handleUndoReplace restores from. `wasClean` records whether *this*
    // draft itself was a safe checkpoint (freshly loaded/saved) so restoring it doesn't misreport
    // dirtiness in either direction; `builtSnapshot` is this same draft's own last-build record (see its
    // own doc comment), carried along so an Undo also brings back whichever build summary/Restore option
    // went with it, not whatever the replacement draft's own (cleared) build state was; `validAtRevision`
    // is filled in by the caller once loadFrom/newBlueprint has actually produced the replace's own new
    // revision (see undoSnapshot's own doc comment for why that's what gates the "Undo" banner's
    // visibility rather than a separate dismiss).
    const captureReplaceSnapshot = () => ({
        blueprint: editor.state.blueprint,
        path: blueprintPath,
        overwriteConfirmedForPath,
        wasClean: editor.state.revision === cleanRevisionRef.current,
        builtSnapshot,
        importedFromParSheetPath,
    });

    useEffect(() => {
        if (importedParBlueprintRevisionRef.current !== undefined && editor.state.revision !== importedParBlueprintRevisionRef.current) {
            setParConversionEvidence((evidence) => evidence?.losslessEligible === true ? {...evidence, losslessEligible: false} : evidence);
        }
    }, [editor.state.revision]);

    const resetDraftIdentity = useCallback((): void => {
        draftIdentityRef.current += 1;
        setDraftIdentity(draftIdentityRef.current);
        workspaceOpenRequestIdRef.current += 1;
        cancelDeferredGuidedSave();
        setGuidedSavePending(false);
        guidedSaveStartedRef.current = false;
        guidedSaveTuneRef.current = false;
        endSave();
        sourceVersionRef.current = undefined;
        sourceCheckPausedRef.current = false;
        setSourceDrift(undefined);
        completedValidationRef.current = undefined;
        validateRequestIdRef.current += 1;
        validationAbortRef.current?.abort();
        setOverwriteConfirmedForPath(undefined);
        setLoadView({status: "idle"});
        setSaveView({status: "idle"});
        setManagedSaveView({status: "idle"});
        setWorkspaceOpenPending(false);
        setWorkspaceOpenError(undefined);
        setShowManagedConflictComparison(false);
        setValidationView({status: "idle"});
        setBuiltSnapshot(undefined);
        setImportedFromParSheetPath(undefined);
        setParConversionEvidence(undefined);
        importedParBlueprintRevisionRef.current = undefined;
        setBuildOutDir(undefined);
        setRecoveredDestination(undefined);
    }, [cancelDeferredGuidedSave, endSave]);

    // New -> Blank: the New flow's minimal option (see NewBlueprintDialog's own doc comment) -- same
    // wholesale-replace bookkeeping New always did, now reached through the dialog's dirty-confirm gate
    // instead of directly from the "New Blueprint" button. `setValidationView` here is set explicitly
    // (rather than relying solely on the revision-bump effect below) so the Validation panel can never
    // paint even one frame of the *replaced* draft's own errors/warnings still describing the prior one.
    // `setBuiltSnapshot(undefined)` for the same reason -- the prior draft's own last build describes a
    // blueprint this one has nothing to do with (see builtSnapshot's own doc comment).
    const handleChooseBlank = (): void => {
        const snapshot = captureReplaceSnapshot();
        resetDraftIdentity();
        setPendingParSheetPath(undefined);
        const revisionBeforeReplace = editor.state.revision;
        nextFormGenerationIsClean.current = true;
        editor.newBlueprint();
        setBlueprintPath(undefined);
        setOverwriteConfirmedForPath(undefined);
        sourceVersionRef.current = undefined;
        sourceCheckPausedRef.current = false;
        setSourceDrift(undefined);
        setLoadView({status: "idle"});
        setSaveView({status: "idle"});
        setValidationView({status: "idle"});
        setBuiltSnapshot(undefined);
        setImportedFromParSheetPath(undefined);
        setParConversionEvidence(undefined);
        setUndoSnapshot({...snapshot, validAtRevision: revisionBeforeReplace + 1});
        closeNewDialog();
    };

    const handleChooseRecommended = (): void => {
        handleUseRandomBlueprint(createRecommendedBlueprint());
    };

    // New -> Generate random -> Use this blueprint: same wholesale-replace bookkeeping as Blank/Load,
    // just sourced from NewBlueprintDialog's own POST /api/home/blueprints/random call instead of a
    // starter object or a loaded file -- see StudioBlueprintService.random()'s own doc comment for why
    // this is the exact same RandomGameBlueprintGenerator "pokie build random"/"pokie create --random"
    // use. Never saved to a path of its own (there isn't one yet), so `blueprintPath` clears exactly
    // like Blank. Explicit `setValidationView`/`setBuiltSnapshot` resets for the same reason as
    // handleChooseBlank's own.
    const handleUseRandomBlueprint = (blueprint: unknown): void => {
        const snapshot = captureReplaceSnapshot();
        resetDraftIdentity();
        setPendingParSheetPath(undefined);
        const revisionBeforeReplace = editor.state.revision;
        nextFormGenerationIsClean.current = true;
        editor.loadFrom(blueprint);
        setBlueprintPath(undefined);
        setOverwriteConfirmedForPath(undefined);
        sourceVersionRef.current = undefined;
        sourceCheckPausedRef.current = false;
        setSourceDrift(undefined);
        setLoadView({status: "idle"});
        setSaveView({status: "idle"});
        setValidationView({status: "idle"});
        setBuiltSnapshot(undefined);
        setImportedFromParSheetPath(undefined);
        setParConversionEvidence(undefined);
        setUndoSnapshot({...snapshot, validAtRevision: revisionBeforeReplace + 1});
        closeNewDialog();
    };

    // Restores exactly what a New-flow replace overwrote -- see undoSnapshot's own doc comment for why
    // this is only ever offered for the revision the replace itself produced (any further edit hides it
    // instead of this needing its own dismiss). Only ever reachable while that condition holds, so
    // `undoSnapshot` is never read as possibly-undefined here beyond the type checker's own caution.
    const handleUndoReplace = (): void => {
        if (!undoSnapshot) {
            return;
        }
        resetDraftIdentity();
        nextFormGenerationIsClean.current = undoSnapshot.wasClean;
        editor.loadFrom(undoSnapshot.blueprint);
        setBlueprintPath(undoSnapshot.path);
        setOverwriteConfirmedForPath(undoSnapshot.overwriteConfirmedForPath);
        // The snapshot itself doesn't carry a content hash for `undoSnapshot.path` -- background source-
        // change detection (see sourceVersionRef's own doc comment) simply stays off for this path until
        // the next Load/Save re-establishes a known-good baseline for it.
        sourceVersionRef.current = undefined;
        sourceCheckPausedRef.current = false;
        setSourceDrift(undefined);
        setLoadView({status: "idle"});
        setSaveView({status: "idle"});
        setBuiltSnapshot(undoSnapshot.builtSnapshot);
        setImportedFromParSheetPath(undoSnapshot.importedFromParSheetPath);
        setParConversionEvidence(undefined);
        setUndoSnapshot(undefined);
    };

    const runLoad = (path: string): void => {
        if (!loadGuard.begin()) {
            return;
        }
        const draftIdentity = draftIdentityRef.current;
        const loadedRevision = editor.getCurrentState().revision;
        const sequenceDraft = JSON.stringify(editor.modeDrafts.current.wholeSequenceDraft);
        setLoadView({status: "loading"});
        loadBlueprint(fetchImpl, path)
            .then((result) => {
                if (draftIdentity !== draftIdentityRef.current) return;
                if (result.status === "ok") {
                    if (editor.getCurrentState().revision !== loadedRevision || JSON.stringify(editor.modeDrafts.current.wholeSequenceDraft) !== sequenceDraft) {
                        setLoadView({status: "error", message: "The draft changed while loading. Load again when you are ready to replace it."});
                        return;
                    }
                    resetDraftIdentity();
                    setPendingParSheetPath(undefined);
                    nextFormGenerationIsClean.current = true;
                    editor.loadFrom(result.blueprint);
                    setBlueprintPath(result.path);
                    setOverwriteConfirmedForPath(result.path);
                    // A freshly loaded blueprint has nothing to do with whatever the *previous* draft was
                    // last built into -- see builtSnapshot's own doc comment.
                    setBuiltSnapshot(undefined);
                    // A JSON Load opens a blueprint by its own already-established identity (this exact
                    // path's own registry entry, if any, already carries whatever provenance it has) --
                    // never inherits whatever the *previous* in-editor draft's own importedFromParSheetPath
                    // happened to be.
                    setImportedFromParSheetPath(undefined);
                    setParConversionEvidence(undefined);
                    // This exact content is now known to match `result.path` on disk -- the background
                    // source-check poll starts watching it from here (see sourceVersionRef's own doc
                    // comment).
                    sourceVersionRef.current = {path: result.path, hash: result.blueprintHash};
                    sourceCheckPausedRef.current = false;
                    // A fresh Load is one of the two "reload/save" actions that re-establishes trust --
                    // see sourceDrift's own doc comment.
                    setSourceDrift(undefined);
                }
                setLoadView(describeLoadResult(result));
            })
            .catch((error: unknown) => {
                if (draftIdentity === draftIdentityRef.current) setLoadView({status: "error", message: errorMessage(error)});
            })
            .finally(() => loadGuard.end());
    };

    const handleLoad = (path: string, options?: {skipDirtyConfirm?: boolean}): void => {
        // The Projects "Edit design" and PAR import actions are already routed through the shared
        // navigation guard, so their initial load must not ask a second time. An explicit Load from the
        // advanced file tools has not been through that guard and must protect every kind of unsaved
        // edit, not only whole-sequence drafts.
        const dirtyNow = editor.getCurrentState().revision !== cleanRevisionRef.current
            || jsonDraftDirty
            || sequenceDraftDirty;
        if (dirtyNow && options?.skipDirtyConfirm !== true) {
            confirm("Load another game design? The unsaved design and unapplied JSON edits will be replaced.", () => runLoad(path));
            return;
        }
        runLoad(path);
    };

    // Draft recovery -- "Restore" replaces the current starter or loaded source draft with whatever
    // this tab's own recovery slot held. A wholesale replace like Load, except deliberately NOT marked
    // clean the way a real Load is: a recovered draft was never confirmed saved anywhere, valid or not
    // (see this step's own "invalid drafts recover/autosave but cannot run required-valid operations"
    // contract -- Save/Build below already gate on validity, not on this). "Discard" clears the slot and
    // leaves the current draft alone.
    const handleRestoreDraft = (): void => {
        if (!persistedDraft) {
            return;
        }
        const restore = (): void => {
            resetDraftIdentity();
            setPendingParSheetPath(undefined);
            nextFormGenerationIsClean.current = false;
            importedParBlueprintRevisionRef.current = editor.getCurrentState().revision + 1;
            editor.loadFrom(persistedDraft.blueprint);
            setBlueprintPath(undefined);
            setImportedFromParSheetPath(persistedDraft.importedFromParSheetPath);
            setParConversionEvidence(persistedDraft.conversionEvidence as ParSheetConversionEvidence | undefined);
            setDraftRecoveryDismissed(true);
        };
        if (editor.getCurrentState().revision !== cleanRevisionRef.current || jsonDraftDirty || sequenceDraftDirty) {
            confirm("Restore the saved draft? The unsaved design and unapplied JSON edits will be replaced.", restore);
        } else {
            restore();
        }
    };

    const handleDiscardDraft = (): void => {
        clearPersistedBlueprintDraft();
        setDraftRecoveryDismissed(true);
    };

    // A successful PAR sheet Apply is a wholesale blueprint replace exactly like Load (see
    // ParSheetImportExportPanel's own doc comment) -- same "clean starting point" bookkeeping handleLoad's
    // own success branch does, reusing `sourcePath` (the .xlsx path) as this blueprint's own
    // BlueprintBuildPanel `sourcePath` going forward. `overwriteConfirmedForPath` resets since this isn't
    // a JSON path Save has ever confirmed overwriting.
    const applyImportedBlueprint = (importedBlueprint: unknown, sourcePath: string, conversionEvidence: ParSheetConversionEvidence): void => {
        resetDraftIdentity();
        // The Projects -> "Open in Start a game" path is one-shot. Clear it before the form-generation
        // remount so the import panel does not reopen on the just-applied draft and offer to import it
        // again (which previously made Apply look as though it had not taken effect).
        setPendingParSheetPath(undefined);
        nextFormGenerationIsClean.current = true;
        editor.loadFrom(importedBlueprint);
        setBlueprintPath(sourcePath);
        setOverwriteConfirmedForPath(undefined);
        // `sourcePath` is the .xlsx workbook, not a JSON blueprint file checkBlueprintSource can read --
        // background source-change detection stays off until a JSON Load/Save gives it a real path to
        // watch (see sourceVersionRef's own doc comment).
        sourceVersionRef.current = undefined;
        sourceCheckPausedRef.current = false;
        setSourceDrift(undefined);
        setLoadView({status: "idle"});
        setSaveView({status: "idle"});
        // Same reasoning as handleLoad's own success branch -- see builtSnapshot's own doc comment.
        setBuiltSnapshot(undefined);
        // This draft's own identity from here on -- see importedFromParSheetPath's own doc comment for how
        // it survives through to the guided flow's first Save (handleGuidedSave) and beyond.
        setImportedFromParSheetPath(sourcePath);
        setParConversionEvidence(conversionEvidence);
        importedParBlueprintRevisionRef.current = editor.state.revision + 1;
    };

    const handleApplyImportedBlueprint = (importedBlueprint: unknown, sourcePath: string, conversionEvidence: ParSheetConversionEvidence): void => {
        if (sequenceDraftDirty) confirm("Apply this workbook and discard unapplied whole-sequence edits?", () => applyImportedBlueprint(importedBlueprint, sourcePath, conversionEvidence));
        else applyImportedBlueprint(importedBlueprint, sourcePath, conversionEvidence);
    };

    // "Restore built blueprint"/"Discard unbuilt changes" (BlueprintBuildPanel's own confirm already
    // gated this before calling it) -- a wholesale replace exactly like Load, except it deliberately does
    // NOT touch `builtSnapshot` itself: the whole point is landing back on the exact content that record
    // describes, so it must stay attached to this draft afterward rather than being cleared as if this
    // were some unrelated blueprint (contrast every other wholesale-replace handler above, which does
    // clear it). Also does not mark the draft clean -- the restored content may still differ from
    // whatever's saved to `blueprintPath` on disk (a build can run against never-saved content), and
    // reporting "no unsaved changes" without knowing that would repeat exactly the mistake `onBuilt` no
    // longer makes (see BlueprintBuildPanel's own `onBuilt` doc comment).
    const handleRestoreBuilt = (blueprintToRestore: unknown): void => {
        editor.loadFrom(blueprintToRestore);
    };

    // A successful Build materializes a real runtime package from exactly the blueprint content this
    // render's own `blueprint` closure describes (see BlueprintBuildPanel's own `onBuilt` doc comment) --
    // a distinct event from editing or loading, but one this step's own freshness contract still covers:
    // "invalidate/revalidate ... when runtime materialization occurs". Re-running guided validation here
    // (guarded by handleValidate's own revision/requestId staleness check -- same guard an auto-validate
    // from the revision-bump effect above relies on) keeps the displayed result provably current with
    // the exact revision that was just materialized, rather than silently continuing to trust whatever
    // "ok" result merely *authorized* the build to start. `builtSnapshot` itself is never invalidated
    // here -- it must keep describing exactly what was materialized regardless of what a later validate
    // finds, the same "never touched" contract handleRestoreBuilt's own doc comment already relies on.
    const handleBuilt = (snapshot: BuiltBlueprintSnapshot): void => {
        // This callback belongs to the submitting draft, even if its panel's cleanup has not
        // run yet. Ordinary edits keep that identity and still compare against the sent snapshot.
        if (!isCurrentDraft()) return;
        setBuiltSnapshot(snapshot);
        if (guided) {
            setValidationView((prev) => (prev.status === "ok" || prev.status === "invalid" || prev.status === "stale" ? {status: "stale"} : prev));
            handleValidate();
        }
    };

    const handleLoadRef = useRef(handleLoad);
    useEffect(() => {
        handleLoadRef.current = handleLoad;
    });
    useEffect(() => {
        if (initialPath && recoveryRequest?.blueprint === undefined) {
            // The router guard already asked before allowing this source-replacing navigation.
            handleLoadRef.current(initialPath, {skipDirtyConfirm: true});
        }
        // A retained Design card can navigate to Home without remounting this
        // permanently mounted editor. Treat its captured source exactly like
        // an initial load so recovery reconstructs the visible form.
    }, [initialPath, recoveryRequest]);

    const applyRecoveryRequest = useCallback((request: NonNullable<typeof recoveryRequest>, isCancelled: () => boolean): void => {
        const replaceDraft = (): void => {
            if (isCancelled()) return;
            resetDraftIdentity();
            // Captured job content is a recoverable draft, not a confirmed disk baseline.
            nextFormGenerationIsClean.current = false;
            editor.loadFrom(request.blueprint);
            setBlueprintPath(typeof request.sourcePath === "string" ? request.sourcePath : undefined);
            setBuildOutDir(initialBuildOutDir);
            setRecoveredDestination(typeof request.destinationPath === "string" ? request.destinationPath : undefined);
            setUndoSnapshot(undefined);
            setDraftRecoveryDismissed(true);
        };
        if (!recoveryGuardedByNavigation && (editor.getCurrentState().revision !== cleanRevisionRef.current || jsonDraftDirty || sequenceDraftDirty)) {
            confirm("Recover this Design job? The unsaved design and unapplied JSON edits will be replaced.", replaceDraft);
        } else {
            replaceDraft();
        }
    }, [confirm, editor, initialBuildOutDir, jsonDraftDirty, recoveryGuardedByNavigation, resetDraftIdentity, sequenceDraftDirty]);
    const applyRecoveryRequestRef = useRef(applyRecoveryRequest);
    useEffect(() => {
        applyRecoveryRequestRef.current = applyRecoveryRequest;
    }, [applyRecoveryRequest]);
    useEffect(() => {
        if (recoveryRequest?.blueprint === undefined) return undefined;
        const cancellation = {cancelled: false};
        applyRecoveryRequestRef.current(recoveryRequest, () => cancellation.cancelled);
        return () => {
            cancellation.cancelled = true;
        };
        // The recovery request identifies one replacement; edits while a confirmation is open must not retrigger it.
    }, [recoveryRequest]);

    const runSave = (path: string, overwrite: boolean): void => {
        if (sequenceDraftDirty || editor.modeDrafts.current.wholeSequenceDraft?.dirty) {
            setSaveView({status: "error", message: "Apply or cancel whole-sequence edits before saving."});
            return;
        }
        if (!saveGuard.begin()) {
            return;
        }
        // Captured now, at request-send time -- so a further edit made while this save is in flight can
        // never get attributed as "saved" by markClean below once the response actually arrives.
        const snapshot = editor.getCurrentState();
        const savedRevision = snapshot.revision;
        const draftIdentity = draftIdentityRef.current;
        setSaveView({status: "loading"});
        const expectedHash = sourceVersionRef.current?.path === path ? sourceVersionRef.current.hash : undefined;
        saveBlueprint(fetchImpl, path, snapshot.blueprint, overwrite, expectedHash)
            .then((result) => {
                if (draftIdentity !== draftIdentityRef.current) return;
                setSaveView(describeSaveResult(result));
                if (result.status === "ok") {
                    setBlueprintPath(result.path);
                    setOverwriteConfirmedForPath(result.path);
                    markClean(savedRevision);
                    // This exact content is now known to match `result.path` on disk -- see
                    // sourceVersionRef's own doc comment.
                    sourceVersionRef.current = {path: result.path, hash: result.blueprintHash};
                    sourceCheckPausedRef.current = false;
                    // A fresh Save is the other of the two "reload/save" actions that re-establishes
                    // trust -- see sourceDrift's own doc comment.
                    setSourceDrift(undefined);
                }
            })
            .catch((error: unknown) => {
                if (draftIdentity === draftIdentityRef.current) setSaveView({status: "error", message: errorMessage(error)});
            })
            .finally(() => saveGuard.end());
    };

    const handleSave = (path: string): void => {
        runSave(path, overwriteConfirmedForPath === path);
    };

    const handleOverwrite = (path: string): void => {
        confirm(`Overwrite the game design at "${path}"?`, () => runSave(path, true));
    };

    // Only activation of the terminal ok control saves this exact validated model. The first
    // save chooses a managed project; subsequent saves overwrite its confirmed source path.
    // Success clears the recoverable draft and opens the saved project's workspace.
    const saveGuidedProject = (savedRevision: number, savedBlueprint: Record<string, unknown>, tuneRtp = false): void => {
        if (editor.modeDrafts.current.wholeSequenceDraft?.dirty) {
            setManagedSaveView({status: "error", message: "Apply or cancel whole-sequence edits before saving."});
            saveGuard.end();
            return;
        }
        // A retry begins a new Workspace-open lifecycle too, so an older open request cannot reconcile
        // this attempt's UI after it settles.
        workspaceOpenRequestIdRef.current += 1;
        const draftIdentity = draftIdentityRef.current;
        const hasNewerEdits = (): boolean => draftIdentity !== draftIdentityRef.current
            || editor.getCurrentState().revision !== savedRevision
            || Boolean(editor.modeDrafts.current.wholeSequenceDraft?.dirty)
            || jsonDraftDirtyRef.current;
        setWorkspaceOpenError(undefined);
        setExistingProjectOpenError(undefined);
        setManagedSaveView({status: "loading"});
        const alreadyOwnsPath = blueprintPath !== undefined && overwriteConfirmedForPath === blueprintPath;
        // Kept as `{raw, view}` pairs (rather than mapping straight to `describeSaveResult`/
        // `describeSaveManagedResult`, which drop `blueprintHash`) so the success branch below can still
        // read the just-written content's own hash off `raw` for sourceVersionRef.
        const request = alreadyOwnsPath
            ? saveBlueprint(
                fetchImpl,
                blueprintPath,
                savedBlueprint,
                true,
                sourceVersionRef.current?.path === blueprintPath ? sourceVersionRef.current.hash : undefined,
            ).then((raw) => ({raw, view: describeSaveResult(raw)}))
            // PAR evidence is retained by the server's prepared import, keyed
            // to its workbook.  Do not let a browser-retained draft payload
            // become the authority for a durable conversion sidecar.
            : saveManagedBlueprint(fetchImpl, savedBlueprint, importedFromParSheetPath).then((raw) => ({
                raw,
                view: describeSaveManagedResult(raw),
            }));
        request
            .then(({raw, view}) => {
                if (draftIdentity !== draftIdentityRef.current) return;
                setManagedSaveView(view);
                if (view.status === "ok" && raw.status === "ok") {
                    setBlueprintPath(view.path);
                    setOverwriteConfirmedForPath(view.path);
                    markClean(savedRevision);
                    sourceVersionRef.current = {path: view.path, hash: raw.blueprintHash};
                    sourceCheckPausedRef.current = false;
                    // Same as runSave's own success branch -- see sourceDrift's own doc comment.
                    setSourceDrift(undefined);
                    // Home keeps Projects mounted beside this editor, but Projects fetches only when
                    // visible. Give its owner the just-persisted row as well as asking it to reconcile
                    // its list, so the visible Projects update never waits on that request settling.
                    // A guided Save always promises to open the resulting workspace. This includes a
                    // Blueprint loaded from the CLI or another Studio session: its ordinary overwrite
                    // save must still cross Home's Open boundary, which records that recognized project
                    // in the durable Projects registry. Limiting Open to save-managed left those loaded
                    // designs with a visible success claim but no workspace or Projects entry.
                    if (!alreadyOwnsPath) {
                        if ("registeredProject" in raw && raw.registeredProject !== undefined) {
                            onManagedProjectSaved?.(raw.registeredProject);
                        }
                    }
                    // Open the exact source this Save just persisted, rather than treating the
                    // save-managed registry projection as the creation result. The path is both the
                    // concrete Blueprint file the save confirmed and, for a loaded CLI Blueprint, the
                    // source Home must register while opening.
                    // The disk contains the submitted snapshot. Keep newer work in Design instead
                    // of opening that older snapshot and silently abandoning the current draft.
                    if (hasNewerEdits()) {
                        setManagedSaveView({status: "idle"});
                        return;
                    }
                    const workspaceOpenRequestId = ++workspaceOpenRequestIdRef.current;
                    setWorkspaceOpenPending(true);
                    openWithConfirmation(view.path)
                        .then(({context}) => {
                            if (workspaceOpenRequestId !== workspaceOpenRequestIdRef.current) {
                                return;
                            }
                            setWorkspaceOpenPending(false);
                            if (hasNewerEdits()) {
                                setManagedSaveView({status: "idle"});
                                return;
                            }
                            clearPersistedBlueprintDraft();
                            // The saved project is now visibly represented by its Workspace, not by
                            // the hidden creator. Clear the creator result before navigating so a
                            // late render cannot pair a successful Workspace with stale save error
                            // remediation from the previous editor state.
                            setManagedSaveView({status: "idle"});
                            setWorkspaceOpenPending(false);
                            setWorkspaceOpenError(undefined);
                            allowNextDesignNavigation();
                            // Commit the saved workspace before retiring the pending editor action.
                            // A deferred route render otherwise leaves Home actionable under Overview.
                            const overviewState = {
                                ...(mathPreviewStatus === "ok" ? {exactMathAfterOpen: true} : {}),
                                ...(tuneRtp ? {focusOptimize: true} : {}),
                            };
                            navigate(`/project/${encodeURIComponent(context.projectRoot)}/overview`, {
                                flushSync: true,
                                ...(Object.keys(overviewState).length > 0 ? {state: overviewState} : {}),
                            });
                        })
                        .catch((error: unknown) => {
                            if (workspaceOpenRequestId === workspaceOpenRequestIdRef.current) {
                                setWorkspaceOpenPending(false);
                                // The project was saved successfully; the only thing that stopped was
                                // the follow-up workspace switch. Keep the editor ready to retry without
                                // reporting a scary red failure after an explicit Cancel.
                                if (error instanceof ProjectSwitchCancelledError) {
                                    setManagedSaveView({status: "idle"});
                                    setWorkspaceOpenError("Your game was saved. Opening its workspace was cancelled; return to Your projects to open it when the other work has finished.");
                                    return;
                                }
                                setWorkspaceOpenError(errorMessage(error));
                            }
                        });
                }
            })
            .catch((error: unknown) => {
                if (draftIdentity === draftIdentityRef.current) setManagedSaveView({status: "error", message: errorMessage(error)});
            })
            .finally(() => {
                guidedSaveStartedRef.current = false;
                saveGuard.end();
            });
    };

    const getValidatedGuidedSaveState = (): ReturnType<typeof editor.getCurrentState> | undefined => {
        const currentState = editor.getCurrentState();
        const completedValidation = completedValidationRef.current;
        return !editor.modeDrafts.current.wholeSequenceDraft?.dirty && sourceDrift === undefined && completedValidation?.validation.status === "ok"
            && completedValidation.revision === currentState.revision
            && completedValidation.blueprint === currentState.blueprint ? currentState : undefined;
    };

    const beginValidatedGuidedSave = (): void => {
        if (guidedSaveStartedRef.current) return;
        guidedSaveStartedRef.current = true;
        const tuneRtp = guidedSaveTuneRef.current;
        guidedSaveTuneRef.current = false;
        setGuidedSavePending(false);
        setManagedSaveView({status: "loading"});
        // Let React commit any preceding field blur, then recheck the same validated boundary.
        guidedSaveTimerRef.current = setTimeout(() => {
            guidedSaveTimerRef.current = undefined;
            const current = getValidatedGuidedSaveState();
            if (!current) {
                guidedSaveStartedRef.current = false;
                setManagedSaveView({status: "idle"});
                saveGuard.end();
                return;
            }
            saveGuidedProject(current.revision, current.blueprint, tuneRtp);
        }, 0);
    };
    useEffect(() => {
        beginValidatedGuidedSaveRef.current = beginValidatedGuidedSave;
    });

    const handleGuidedSave = (tuneRtp = false): void => {
        if (shapeBalanceNotice.status === "loading") {
            // The paytable scale is still being calculated and applied. Saving now would persist the
            // pre-scale design while the page is about to show the scaled one -- the exact race that
            // produced a saved 645% draft after the author had seen a 96% preview.
            return;
        }
        if (workspaceOpenPending || guidedSavePending || managedSaveView.status === "loading" || sequenceDraftDirty) {
            return;
        }
        if (!saveGuard.begin()) {
            return;
        }
        guidedSaveTuneRef.current = tuneRtp;
        setGuidedSavePending(true);
        // A focus transfer to the button can commit a blur edit after this click. Give React one
        // task to publish that revision, then either use the already-validated snapshot or ask the
        // normal freshness-aware validator to check the edited revision. The click is no longer
        // lost when the button briefly changes to "Checking design…".
        window.setTimeout(() => {
            const savedState = getValidatedGuidedSaveState();
            if (savedState !== undefined) {
                beginValidatedGuidedSaveRef.current();
                return;
            }
            if (validationView.status === "invalid" || validationView.status === "error" ||
                validationView.status === "inconclusive") {
                setGuidedSavePending(false);
                guidedSaveStartedRef.current = false;
                guidedSaveTuneRef.current = false;
                saveGuard.end();
                return;
            }
            handleValidateRef.current();
        }, 0);
    };

    // Complete a queued Create/Save as soon as the current revision's validation succeeds. An
    // invalid or unavailable result releases the same guard so the button can report the problem.
    useEffect(() => {
        if (!guidedSavePending) return;
        if (validationView.status === "ok") {
            const savedState = getValidatedGuidedSaveState();
            if (savedState !== undefined) {
                beginValidatedGuidedSaveRef.current();
            }
            return;
        }
        if (validationView.status === "invalid" || validationView.status === "error" || validationView.status === "inconclusive") {
            setGuidedSavePending(false);
            guidedSaveStartedRef.current = false;
            guidedSaveTuneRef.current = false;
            saveGuard.end();
        }
        // getValidatedGuidedSaveState reads the same current editor/refs this effect is keyed on;
        // adding its changing function identity would re-arm the queued-save check on every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor.state.revision, guidedSavePending, saveGuard, validationView]);

    // A collision is recoverable without asking the author to invent an id: the server offers the first
    // free managed sibling (for example starter-slot-2), and this applies it to the draft so the next
    // Create click is valid. Never applied automatically: a Game id is identity, not a cosmetic name.
    const applySuggestedGameId = (suggestedGameId: string): void => {
        mutateBlueprint((draft) => {
            const info = typeof draft.info === "object" && draft.info !== null && !Array.isArray(draft.info)
                ? {...(draft.info as Record<string, unknown>)}
                : {};
            info.id = suggestedGameId;
            draft.info = info;
        });
        setManagedSaveView({status: "idle"});
        setExistingProjectOpenError(undefined);
    };
    const suggestedGameId = managedSaveView.status === "failed" ? managedSaveView.suggestedGameId : undefined;
    // Older/damaged collisions may not carry a server suggestion. Never invent a clickable id in that
    // case: the client cannot know which sibling ids are free, and a "try starter-slot-2" that is
    // itself taken reads as a broken product. Keep the field error, let the author choose, and only
    // offer a one-click candidate when the server has actually checked one.
    const collisionNeedsFieldError = managedSaveView.status === "failed"
        && (/Game id|already exists|belongs to a game design/i).test(managedSaveView.message);
    const gameIdConflict = guided && (suggestedGameId !== undefined || collisionNeedsFieldError)
        ? {
            ...(suggestedGameId === undefined ? {} : {suggestedGameId}),
            ...(suggestedGameId === undefined ? {} : {onUseSuggested: () => applySuggestedGameId(suggestedGameId)}),
        }
        : undefined;
    // The collision message describes the id that was submitted. Once the author changes that id,
    // keeping the old red error (and its suggestion) visible would be misleading.
    const dismissSaveFailureOnGameIdEdit = (): void => {
        if (managedSaveView.status !== "failed") return;
        if (managedSaveView.suggestedGameId === undefined
            && managedSaveView.existingProjectPath === undefined
            && !(/Game id|already exists/i).test(managedSaveView.message)) {
            return;
        }
        setManagedSaveView({status: "idle"});
        setExistingProjectOpenError(undefined);
    };

    const {blueprint, revision} = editor.state;

    const formModeContent = guided ? (
        <SectionedFormEditor
            key={editor.formGeneration}
            blueprint={blueprint}
            mutate={mutateBlueprint}
            drafts={editor.drafts}
            modeDrafts={editor.modeDrafts}
            revision={revision}
            validationView={validationView}
            gameIdConflict={gameIdConflict}
            onGameIdChanged={dismissSaveFailureOnGameIdEdit}
            onSequenceDirtyChange={setSequenceDraftDirty}
            initialSection={activeDesignSection}
            onSectionChange={setActiveDesignSection}
            onFreeGamesAdded={() => setFreeGamesBalanceOffer(true)}
        />
    ) : (
        <div key={editor.formGeneration}>
            <MetadataFieldset blueprint={blueprint} mutate={mutateBlueprint} />
            <LayoutFieldset blueprint={blueprint} mutate={mutateBlueprint} />
            <SymbolsTable blueprint={blueprint} mutate={mutateBlueprint} />
            <BetsList blueprint={blueprint} mutate={mutateBlueprint} />
            <PaylinesEditor blueprint={blueprint} mutate={mutateBlueprint} />
            <PaytableEditor blueprint={blueprint} mutate={mutateBlueprint} />
            <ReelGenerationModeSelector blueprint={blueprint} mutate={mutateBlueprint} drafts={editor.drafts} modeDrafts={editor.modeDrafts} revision={revision} onDirtyChange={setSequenceDraftDirty} />
        </div>
    );
    // A pending automatic validation is a prerequisite of the guided save, so the one conflicting
    // primary action must look and behave busy for that whole validation/save sequence. Editing stays
    // available: it is how an author corrects the model while the older validation becomes stale.
    // The saved design is not yet an opened workspace. Retain the same busy
    // primary action through Open so a valid model cannot authorize another
    // Create/Save while the first pointer's Overview transition is pending.
    const paytableBalancePending = shapeBalanceNotice.status === "loading";
    const guidedActionPending = managedSaveView.status === "loading" || validationView.status === "loading" || workspaceOpenPending || guidedSavePending;
    // A validation in flight does not disable the primary action: click-to-save is queued and
    // completes against the validated revision. Only a definitively blocking result disables it.
    // A paytable balance is different: it mutates the draft asynchronously, so saving during it would
    // persist the pre-scale design while the page is about to present the scaled one.
    const guidedActionDisabled = sequenceDraftDirty || paytableBalancePending || managedSaveView.status === "loading" || workspaceOpenPending || guidedSavePending || sourceDrift !== undefined ||
        validationView.status === "invalid" || validationView.status === "error" || validationView.status === "inconclusive";
    let guidedActionTitle: string | undefined;
    if (paytableBalancePending) {
        guidedActionTitle = "Wait for the paytable scale to finish so the saved design matches the preview.";
    } else if (sourceDrift !== undefined) {
        guidedActionTitle = "Reload the changed saved version before saving.";
    } else if (guidedSavePending) {
        guidedActionTitle = "Studio is checking the latest edit, then it will save and open the workspace.";
    }
    let saveAndTuneDisabledReason: string | undefined;
    if (paytableBalancePending) {
        saveAndTuneDisabledReason = "Wait for the paytable scale to finish before saving and tuning.";
    } else if (managedSaveView.status === "loading" || workspaceOpenPending || guidedSavePending) {
        saveAndTuneDisabledReason = "Wait for the current save to finish.";
    } else if (validationView.status === "loading") {
        saveAndTuneDisabledReason = "Wait for the design check to finish.";
    } else if (validationView.status !== "ok") {
        saveAndTuneDisabledReason = "Fix the design checks before saving and tuning.";
    } else if (sequenceDraftDirty) {
        saveAndTuneDisabledReason = "Apply or cancel whole-sequence edits first.";
    } else if (sourceDrift !== undefined) {
        saveAndTuneDisabledReason = "Reload or resolve the changed source first.";
    }
    // Mantine hides a Button's label while `loading` is true. During validation that left the primary
    // action as an unlabeled spinner, so keep the validation phase labelled and reserve the loading
    // treatment for the actual save/open writes.
    const savingBackToSource = blueprintPath !== undefined && overwriteConfirmedForPath === blueprintPath;
    let guidedActionLabel: string;
    if (managedSaveView.status === "loading") {
        guidedActionLabel = "Saving…";
    } else if (workspaceOpenPending) {
        guidedActionLabel = "Opening…";
    } else if (guidedSavePending || validationView.status === "loading") {
        guidedActionLabel = "Checking design…";
    } else {
        guidedActionLabel = savingBackToSource ? "Save to source file" : "Create game design";
    }
    const validationDescriptionId = validationView.status !== "ok" ? "blueprint-create-game-validation" : undefined;
    let guidedActionDescriptionId = validationDescriptionId;
    if (workspaceOpenPending) {
        guidedActionDescriptionId = "blueprint-create-game-opening";
    } else if (managedSaveView.status === "loading") {
        guidedActionDescriptionId = "blueprint-create-game-saving";
    } else if (sequenceDraftDirty) {
        guidedActionDescriptionId = "blueprint-create-game-sequences";
    } else if (guidedSavePending) {
        guidedActionDescriptionId = "blueprint-create-game-queued";
    }
    const saveActionLabel = savingBackToSource ? "Save to source file" : "Create game design";
    let validationGuidance = `Studio is checking this game design automatically — usually a few seconds. You can keep editing; ${saveActionLabel} will wait for the check and then continue.`;
    if (validationView.status === "inconclusive") {
        validationGuidance = `Analysis is inconclusive. Review its limits and retry validation before ${savingBackToSource ? "saving" : "creating"} the game.`;
    } else if (validationView.status === "invalid") {
        validationGuidance = `Fix the highlighted design errors before ${savingBackToSource ? "saving" : "creating"} your game. Studio checks your changes automatically.`;
    } else if (validationView.status === "error") {
        validationGuidance = "Studio couldn't check this design. It retries once automatically; if the error continues, use Retry validation below.";
    }
    let buildBlockedMessage: string | undefined;
    if (guided) {
        buildBlockedMessage = "Studio must finish validating this design before building.";
        if (sourceDrift !== undefined) {
            buildBlockedMessage = "Reload or save the changed source before building.";
        } else if (jsonDraftDirty) {
            buildBlockedMessage = "Apply or discard the JSON edit before building.";
        } else if (validationView.status === "invalid") {
            buildBlockedMessage = "Fix the validation errors above before building.";
        } else if (managedSaveView.status === "loading" || workspaceOpenPending) {
            buildBlockedMessage = "Wait for this design to finish saving and opening before building.";
        }
    }

    const showStartingPoint = guided &&
        !startingPointDismissed &&
        blueprintPath === undefined &&
        !isDirty &&
        persistedDraft === undefined &&
        importedFromParSheetPath === undefined &&
        !advancedOpened &&
        initialParSheetPath === undefined &&
        recoveryRequest === undefined;
    // A uniform paytable scale is exact for paytable-driven wins, including free-game wins. Fixed feature
    // awards do not scale, so the panel shows the exact before/after result and recommends reviewing it
    // instead of hiding the action whenever a mechanic exists (the old behavior forced feature games into
    // the much slower multi-field optimizer for even a simple uniform RTP move).
    const canBalanceSavedPaytable = guided && blueprintPath !== undefined;
    const hasFreeGamesConfigured = readFreeGames(editor.state.blueprint) !== undefined;
    let balancePaytableNotice: PaytableBalanceNotice | undefined;
    if (shapeBalanceNotice.status === "ok") {
        balancePaytableNotice = {
            status: "ok",
            targetRtp: shapeBalanceNotice.targetRtp,
            scope: shapeBalanceNotice.scope,
            before: shapeBalanceNotice.before,
            after: shapeBalanceNotice.after,
        };
    } else if (shapeBalanceNotice.status === "error") {
        balancePaytableNotice = {status: "error", message: shapeBalanceNotice.message};
    }
    const balancePaytableProgress = shapeBalanceNotice.status === "loading"
        ? {
            phase: shapeBalanceNotice.phase,
            ...(shapeBalanceNotice.processed === undefined ? {} : {processed: shapeBalanceNotice.processed}),
            ...(shapeBalanceNotice.total === undefined ? {} : {total: shapeBalanceNotice.total}),
        }
        : undefined;
    const editSavePending = managedSaveView.status === "loading" || workspaceOpenPending || guidedSavePending;
    const editHistoryBlocked = jsonDraftDirty || sequenceDraftDirty || sourceDrift !== undefined || editSavePending;
    const canUndoEdit = editHistoryAvailability.canUndo && !editHistoryBlocked;
    const canRedoEdit = editHistoryAvailability.canRedo && !editHistoryBlocked;
    let editHistoryBlockedReason: string | undefined;
    if (jsonDraftDirty) editHistoryBlockedReason = "Apply or discard the JSON edit first.";
    else if (sequenceDraftDirty) editHistoryBlockedReason = "Apply or cancel whole-sequence edits first.";
    else if (sourceDrift !== undefined) editHistoryBlockedReason = "Reload or resolve the changed source first.";
    else if (editSavePending) editHistoryBlockedReason = "Wait for the current save to finish.";
    const restoreEditSnapshot = (direction: "undo" | "redo"): void => {
        if (editHistoryBlocked) return;
        const source = direction === "undo" ? editHistoryRef.current : editRedoRef.current;
        const target = direction === "undo" ? editRedoRef.current : editHistoryRef.current;
        const snapshot = source.pop();
        if (snapshot === undefined) return;
        target.push(editor.getCurrentState().blueprint);
        restoringEditHistoryRef.current = true;
        completedValidationRef.current = undefined;
        validationAbortRef.current?.abort();
        setValidationView((previous) =>
            previous.status === "ok" || previous.status === "invalid" ? {status: "stale"} : previous,
        );
        setShapeBalanceNotice({status: "idle"});
        editor.loadFrom(snapshot);
        setEditHistoryAvailability({
            canUndo: editHistoryRef.current.length > 0,
            canRedo: editRedoRef.current.length > 0,
        });
    };

    return (
        <div ref={designRegion} className="studio-design-editor">
            {guided && (
                <>
                    <Title id="design-game-heading" order={2}>{savingBackToSource ? "Edit Game Design" : "Design Your Game"}</Title>
                    <Text c="dimmed" size="sm" mb="md">
                        {savingBackToSource
                            ? "You are editing the saved game design. Studio checks it as you work; Save to source file writes back to the same project."
                            : "Start with the ready-to-edit starter, then make it your own. Studio checks the design as you work; Create game design saves it and opens the workspace."}
                    </Text>
                    {!savingBackToSource && (
                        <Text c="dimmed" size="xs" mb="md">
                            This is a new design draft. A refresh keeps a recovery copy in this tab; use Projects to
                            reopen a saved game.
                        </Text>
                    )}
                    <div className="studio-create-action-bar" data-pokie-primary-action-bar>
                        <QuickActions>
                            <Button
                                id="blueprint-create-game"
                                data-pokie-validation-state={validationView.status}
                                onClick={() => handleGuidedSave()}
                                disabled={guidedActionDisabled}
                                aria-describedby={guidedActionDescriptionId}
                                loading={managedSaveView.status === "loading" || workspaceOpenPending}
                                aria-busy={guidedActionPending || undefined}
                                title={guidedActionTitle}
                            >
                                {guidedActionLabel}
                            </Button>
                            <Button
                                variant="default"
                                onClick={() => restoreEditSnapshot("undo")}
                                disabled={!canUndoEdit}
                                title={canUndoEdit ? "Undo the last edit" : editHistoryBlockedReason ?? "Nothing to undo yet."}
                                data-pokie-undo-edit="true"
                            >
                                Undo edit
                            </Button>
                            <Button
                                variant="default"
                                onClick={() => restoreEditSnapshot("redo")}
                                disabled={!canRedoEdit}
                                title={canRedoEdit ? "Redo the last undone edit" : editHistoryBlockedReason ?? "Nothing to redo yet."}
                                data-pokie-redo-edit="true"
                            >
                                Redo edit
                            </Button>
                            {savingBackToSource && (
                                <Button
                                    variant="default"
                                    onClick={() => setSaveAsNewProjectOpen(true)}
                                    title="Create a separate managed project from this draft with a fresh Game id. The current project is not changed."
                                    data-pokie-save-as-new-project="true"
                                >
                                    Save as new project
                                </Button>
                            )}
                            {savingBackToSource && (
                                <Button variant="default" onClick={openAdvanced}>
                                Save JSON copy
                                </Button>
                            )}
                            {isDirty && (
                                <Badge
                                    color="yellow"
                                    variant="light"
                                    tt="none"
                                    data-pokie-unsaved-indicator="true"
                                    title="This draft differs from the saved design. Save to source file before leaving if you want to keep it."
                                >
                                    Unsaved changes
                                </Badge>
                            )}
                        </QuickActions>
                        {savingBackToSource && (
                            <Text size="xs" c="dimmed" mb="sm">
                            This design is open from <strong style={{overflowWrap: "anywhere"}}>{blueprintPath}</strong>.
                            Saving writes back to that file and keeps the previous version as <code>.bak</code> beside it.
                            Use Save JSON copy for a raw file copy; to create another Studio project with a fresh
                            Game id, use Projects → Duplicate.
                            </Text>
                        )}
                        {mathPreviewStatus === "ok" && !savingBackToSource && (
                            <Text size="xs" c="dimmed" mb="sm">
                            Exact math above is a preview of this draft only. After saving, the project will compute its own exact outcome table
                            on Overview; you can cancel that generation there if you do not need it.
                            </Text>
                        )}
                        {managedSaveView.status === "loading" && !workspaceOpenPending && (
                            <Text id="blueprint-create-game-saving" role="status" c="dimmed" size="sm" mb="sm">
                            Studio is saving your game before opening its workspace.
                            </Text>
                        )}
                        {workspaceOpenPending && (
                            <Text id="blueprint-create-game-opening" role="status" c="dimmed" size="sm" mb="sm">
                            Your game was saved. Studio is opening its workspace.
                            </Text>
                        )}
                        {validationView.status !== "ok" && (
                            <Text id="blueprint-create-game-validation" c="dimmed" size="sm" mb="sm">
                                {validationGuidance}
                            </Text>
                        )}
                        {guidedSavePending && validationView.status === "ok" && (
                            <Text id="blueprint-create-game-queued" role="status" c="dimmed" size="sm" mb="sm">
                                Checking the latest edit before saving…
                            </Text>
                        )}
                        {sequenceDraftDirty && (
                            <Text id="blueprint-create-game-sequences" c="dimmed" size="sm" mb="sm">
                            Apply or cancel whole-sequence edits before saving.
                            </Text>
                        )}
                        {sourceDrift !== undefined && (
                            <div data-pokie-source-drift="true">
                                <RecoveryNotice
                                    title={sourceDrift.kind === "changed"
                                        ? "This saved game design changed on disk"
                                        : "The saved game design source is no longer readable"}
                                    message={sourceDrift.kind === "changed"
                                        ? "Reload the saved version before saving so changes made outside Studio are not overwritten."
                                        : sourceDrift.message}
                                    actionLabel={sourceDrift.kind === "changed" && blueprintPath !== undefined
                                        ? "Reload saved version"
                                        : "Open file tools"}
                                    onAction={() => {
                                        if (sourceDrift.kind === "changed" && blueprintPath !== undefined) {
                                            handleLoad(blueprintPath);
                                        } else {
                                            openAdvanced();
                                        }
                                    }}
                                />
                            </div>
                        )}
                        {workspaceOpenError && (
                            <RecoveryNotice
                                title="Your game was saved, but Studio couldn't open its workspace"
                                message="Return to Your projects and open the game again. Your saved work is safe."
                                actionLabel="Go to Your projects"
                                onAction={() => navigate("/home/projects")}
                            />
                        )}
                        {managedSaveView.status === "conflict" && managedSaveView.reason === "stale" && (
                            <div>
                                <RecoveryNotice
                                    title="This saved game design changed while you were editing"
                                    message={managedSaveView.message}
                                    actionLabel="Reload saved version"
                                    onAction={() => handleLoad(managedSaveView.path)}
                                    secondaryActionLabel="Compare"
                                    onSecondaryAction={() => setShowManagedConflictComparison((shown) => !shown)}
                                />
                                {managedSaveView.canSaveAs && (
                                    <Button variant="default" size="xs" mb="sm" onClick={openAdvanced}>
                                    Save JSON copy
                                    </Button>
                                )}
                                {showManagedConflictComparison && (
                                    <Text component="pre" size="xs" mb="sm" style={{whiteSpace: "pre-wrap", overflowWrap: "anywhere"}}>
                                        {JSON.stringify(
                                            {
                                                currentHash: managedSaveView.currentHash,
                                                editedHash: managedSaveView.editedHash,
                                                currentBlueprint: managedSaveView.currentBlueprint,
                                                editedBlueprint: managedSaveView.editedBlueprint,
                                            },
                                            null,
                                            2,
                                        )}
                                    </Text>
                                )}
                            </div>
                        )}
                        {managedSaveView.status === "failed" && (suggestedGameId !== undefined || managedSaveView.existingProjectPath !== undefined) ? (
                            <div>
                                <RecoveryNotice
                                    title="Game id already in use"
                                    message={suggestedGameId !== undefined
                                        ? `A POKIE project with this Game id already exists. Use ${suggestedGameId} instead, or open the existing project if you need it.`
                                        : "A POKIE project with this Game id already exists. Open it, or change the Game id and create a new design."}
                                    actionLabel={suggestedGameId !== undefined ? `Use ${suggestedGameId}` : "Open existing project"}
                                    onAction={() => {
                                        setExistingProjectOpenError(undefined);
                                        if (suggestedGameId !== undefined) {
                                            applySuggestedGameId(suggestedGameId);
                                            return;
                                        }
                                        openProject(managedSaveView.existingProjectPath as string).catch((error: unknown) => {
                                            setExistingProjectOpenError(describeExistingProjectOpenError(error));
                                        });
                                    }}
                                    secondaryActionLabel={suggestedGameId !== undefined && managedSaveView.existingProjectPath !== undefined ? "Open existing project" : undefined}
                                    onSecondaryAction={suggestedGameId !== undefined && managedSaveView.existingProjectPath !== undefined
                                        ? () => {
                                            setExistingProjectOpenError(undefined);
                                            openProject(managedSaveView.existingProjectPath as string).catch((error: unknown) => {
                                                setExistingProjectOpenError(describeExistingProjectOpenError(error));
                                            });
                                        }
                                        : undefined}
                                />
                                {existingProjectOpenError !== undefined && (
                                    <Text size="sm" c="red" role="alert" mb="sm">
                                        {existingProjectOpenError}
                                    </Text>
                                )}
                            </div>
                        ) : (managedSaveView.status === "failed" || managedSaveView.status === "error") && (
                            <ErrorState message={describeManagedSaveFailure(managedSaveView.message)} />
                        )}
                    </div>

                    {persistedDraft && !draftRecoveryDismissed && (
                        <div data-pokie-draft-recovery="true">
                            <RecoveryNotice
                                message="This tab has an unsaved Design Game draft from your last visit. Restore it to keep editing, or Discard it. Restoring does not save anything."
                                actionLabel="Restore"
                                onAction={handleRestoreDraft}
                                secondaryActionLabel="Discard"
                                onSecondaryAction={handleDiscardDraft}
                            />
                        </div>
                    )}

                    {showStartingPoint && (
                        <div data-pokie-starting-point>
                            <StartingPointPanel
                                onStartLine={() => {
                                    setStarterModeNotice(undefined);
                                    setStartingPointDismissed(true);
                                    window.setTimeout(() => document.querySelector('[data-pokie-primary-action-bar]')?.scrollIntoView({behavior: "smooth", block: "center"}), 50);
                                }}
                                onStartLines20={() => {
                                    setStarterModeNotice("lines20");
                                    setStartingPointDismissed(true);
                                    mutateBlueprint((draft) => applyStandardBlueprintTemplate(draft, "lines-5x3-20"));
                                    window.setTimeout(() => (document.querySelector('[data-pokie-starter-mode-notice]') ?? document.querySelector('[data-pokie-primary-action-bar]'))?.scrollIntoView({behavior: "smooth", block: "center"}), 100);
                                }}
                                onStartWays={() => {
                                    setStarterModeNotice("ways");
                                    setStartingPointDismissed(true);
                                    mutateBlueprint((draft) => {
                                        // Ways do not read the line table. Remove the dormant authored
                                        // table here exactly as the 6×5 ways template does, so this
                                        // standard shape starts without a "paylines ... has no effect"
                                        // validation warning.
                                        Reflect.deleteProperty(draft, "paylines");
                                        draft.winModel = {type: "ways"};
                                    });
                                    window.setTimeout(() => (document.querySelector('[data-pokie-starter-mode-notice]') ?? document.querySelector('[data-pokie-primary-action-bar]'))?.scrollIntoView({behavior: "smooth", block: "center"}), 100);
                                }}
                                onStartClusters={() => {
                                    setStarterModeNotice("clusters");
                                    setStartingPointDismissed(true);
                                    mutateBlueprint((draft) => {
                                        Reflect.deleteProperty(draft, "paylines");
                                        draft.winModel = {type: "clusters", minimumClusterSize: 5};
                                    });
                                    window.setTimeout(() => (document.querySelector('[data-pokie-starter-mode-notice]') ?? document.querySelector('[data-pokie-primary-action-bar]'))?.scrollIntoView({behavior: "smooth", block: "center"}), 100);
                                }}
                                onStartWays6x5={() => {
                                    setStarterModeNotice("ways6x5");
                                    setStartingPointDismissed(true);
                                    mutateBlueprint((draft) => applyStandardBlueprintTemplate(draft, "ways-6x5"));
                                    window.setTimeout(() => (document.querySelector('[data-pokie-starter-mode-notice]') ?? document.querySelector('[data-pokie-primary-action-bar]'))?.scrollIntoView({behavior: "smooth", block: "center"}), 100);
                                }}
                                onStartClusters6x5={() => {
                                    setStarterModeNotice("clusters6x5");
                                    setStartingPointDismissed(true);
                                    mutateBlueprint((draft) => applyStandardBlueprintTemplate(draft, "clusters-6x5"));
                                    window.setTimeout(() => (document.querySelector('[data-pokie-starter-mode-notice]') ?? document.querySelector('[data-pokie-primary-action-bar]'))?.scrollIntoView({behavior: "smooth", block: "center"}), 100);
                                }}
                                onImportPar={() => {
                                    setStartingPointDismissed(true);
                                    openAdvanced();
                                    window.setTimeout(() => {
                                        const panel = document.getElementById("par-sheet-import-export");
                                        panel?.scrollIntoView({behavior: "smooth", block: "start"});
                                        // The launcher says "Open PAR import"; put the caret on the path field so
                                        // the next action is obvious instead of leaving the user to find Browse.
                                        panel?.querySelector<HTMLInputElement>("input")?.focus({preventScroll: true});
                                    }, 120);
                                }}
                                onOpenProject={() => navigate("/home/projects")}
                                onMoreStarts={() => {
                                    setStartingPointDismissed(true);
                                    openNewDialog();
                                }}
                            />
                        </div>
                    )}
                    {starterModeNotice !== undefined && (
                        <Alert color="yellow" variant="light" title={`${starterModeTitle(starterModeNotice)} starter is a structural demo`} mb="md" data-pokie-starter-mode-notice={starterModeNotice}>
                            {starterModeNotice === "lines20"
                                ? "This applies the classic 20-line pattern to the 5×3 starter. It reuses the demo paytable and reel weights, and 20 lines pay many more combinations than the 3-line starter: exact RTP is expected to be far above 100% until you retune the paytable or reel weights. It is a starting point, not a market-ready result."
                                : `This starter keeps the demo paytable and changes the layout/win model. Ways and clusters can pay far more combinations, so exact RTP will look unusual (often far above 100%) until you retune the paytable or reel weights.`}
                            {" "}Use <strong>Preview exact math</strong> below and treat this as a starting point, not a balanced game.
                            {(starterModeNotice === "lines20" || starterModeNotice === "ways") && (
                                <Group gap="xs" mt="xs" align="center" wrap="wrap">
                                    <Button
                                        size="sm"
                                        variant="filled"
                                        loading={shapeBalanceNotice.status === "loading"}
                                        onClick={() => {
                                            handleBalancePaytable().catch(() => undefined);
                                        }}
                                        data-pokie-balance-standard-shape="true"
                                    >
                                        Scale to 96% (demo only)
                                    </Button>
                                    <Text size="xs" c="dimmed">
                                        Preview only: scales every paytable payout from exact RTP and applies the result to
                                        the draft. Hit frequency, volatility and max win can still be demo-level. The save
                                        action stays disabled until this calculation finishes.
                                    </Text>
                                </Group>
                            )}
                            <Text size="xs" mt={4}>
                                <Anchor component="button" type="button" onClick={() => setStarterModeNotice(undefined)}>Dismiss</Anchor>
                            </Text>
                        </Alert>
                    )}
                    {freeGamesBalanceOffer && (
                        <Alert
                            color="orange"
                            variant="light"
                            title="Free games changed the RTP scope"
                            mb="md"
                            data-pokie-free-games-balance-offer="true"
                        >
                            <Text size="sm">
                                A paid round now includes the free games it triggers, so the paytable alone is no
                                longer the player-facing RTP. Scale the whole paid round to your target before
                                treating the design as balanced.
                            </Text>
                            <Group gap="xs" mt="xs">
                                <Button
                                    size="sm"
                                    loading={shapeBalanceNotice.status === "loading"}
                                    onClick={() => {
                                        handleBalancePaytable(0.96, "whole").finally(() => setFreeGamesBalanceOffer(false)).catch(() => undefined);
                                    }}
                                >
                                    Scale whole paid round to 96%
                                </Button>
                                <Button size="sm" variant="subtle" onClick={() => setFreeGamesBalanceOffer(false)}>
                                    Dismiss
                                </Button>
                            </Group>
                        </Alert>
                    )}
                    {blueprintPath === undefined && shapeBalanceNotice.status === "ok" && (
                        <Alert color="teal" variant="light" title="Paytable scaled for a demo" mb="md" data-pokie-balanced-shape-result="true">
                            <Text size="sm">
                                Exact RTP after paytable scaling: <strong>{(shapeBalanceNotice.rtp * 100).toFixed(4)}%</strong>.
                                The paytable was scaled uniformly from the structural demo; retune reels and shape before
                                treating hit frequency, volatility or max win as production-ready.
                            </Text>
                            <Text size="xs" mt={4}>
                                <Anchor component="button" type="button" onClick={() => setShapeBalanceNotice({status: "idle"})}>Dismiss</Anchor>
                            </Text>
                        </Alert>
                    )}
                    {blueprintPath === undefined && shapeBalanceNotice.status === "error" && (
                        <Alert color="yellow" variant="light" title="Could not balance this shape" mb="md" data-pokie-balanced-shape-error="true">
                            {shapeBalanceNotice.message}
                        </Alert>
                    )}
                    <ReadinessChecklist validationView={validationView} mathPreviewStatus={mathPreviewStatus} savedDesign={savingBackToSource} />
                    <GettingStartedGuide />
                </>
            )}

            {guided && recoveredDestination !== undefined && (
                <Text size="sm" mb="sm" style={{overflowWrap: "anywhere"}}>
                    Recovered the draft for the previous build output destination: {recoveredDestination}.
                    Save this design and open its workspace to build or export again in Build/Export.
                    No build output was published by this recovery.
                </Text>
            )}

            {guided && importedFromParSheetPath && (
                <Group gap="xs" mb="xs">
                    <Badge color="grape">Imported from PAR</Badge>
                    <Text size="sm" c="dimmed" style={{overflowWrap: "anywhere"}}>
                        Source: {importedFromParSheetPath}
                    </Text>
                </Group>
            )}

            {guided && (
                <Text size="sm" mb="sm">
                    <Anchor component="button" type="button" onClick={toggleAdvanced}>
                        {advancedOpened ? "Hide" : "Show"} advanced options (file and JSON tools)
                    </Anchor>
                </Text>
            )}

            <BlueprintLoadSaveControls
                onNew={openNewDialog}
                onLoad={handleLoad}
                onSave={handleSave}
                onOverwrite={handleOverwrite}
                onReloadConflict={handleLoad}
                // NewBlueprintDialog reuses these exact same handleLoad/handleSave/handleOverwrite calls
                // for its own Load existing/dirty-confirm Save steps (see its own doc comment), which
                // otherwise means an in-dialog load-error/save-conflict would render *twice* -- once
                // here, once inside the dialog itself, since both would be reading the same loadView/
                // saveView. Suppressed to "idle" here while the dialog is open (its own copy stays live)
                // -- the fields behind the modal overlay aren't reachable anyway while it's open.
                loadView={newDialogOpened ? {status: "idle"} : loadView}
                saveView={newDialogOpened ? {status: "idle"} : saveView}
                initialLoadPath=""
                initialSavePath=""
                advancedOptionsOpened={guided ? advancedOpened : undefined}
            />

            <NewBlueprintDialog
                opened={newDialogOpened}
                onClose={closeNewDialog}
                isDirty={isDirty}
                blueprintPath={blueprintPath}
                saveView={saveView}
                onSave={handleSave}
                onOverwrite={handleOverwrite}
                loadView={loadView}
                onLoad={handleLoad}
                onChooseRecommended={handleChooseRecommended}
                onChooseBlank={handleChooseBlank}
                onUseRandomBlueprint={handleUseRandomBlueprint}
            />

            {undoSnapshot && undoSnapshot.validAtRevision === revision && (
                <RecoveryNotice
                    message="Replaced the current game design."
                    actionLabel="Undo"
                    onAction={handleUndoReplace}
                />
            )}

            <Collapse expanded={!guided || advancedOpened}>
                <SegmentedControl
                    value={mode}
                    onChange={(value) => {
                        const nextMode = value as BlueprintMode;
                        // Same "confirm before discarding an unapplied edit" gate
                        // ReelStripGenerationEditor's own selectReel() uses for a dirty reel draft --
                        // switching away from JSON mode while jsonDraftDirty would otherwise unmount
                        // BlueprintJsonPanel (and its never-applied draft) with zero warning.
                        if (mode === "json" && jsonDraftDirty && nextMode !== mode) {
                            confirm("Switch away from JSON mode? The unapplied JSON edit will be discarded.", () => {
                                reportJsonDraftDirty(false);
                                setMode(nextMode);
                            });
                            return;
                        }
                        if (sequenceDraftDirty && nextMode !== mode) {
                            confirm("Switch editor mode? Unapplied whole-sequence edits are saved until Apply or Cancel.", () => setMode(nextMode));
                            return;
                        }
                        setMode(nextMode);
                    }}
                    data={[
                        {label: "Form", value: "form"},
                        {label: "JSON", value: "json"},
                    ]}
                    mb="md"
                    aria-label="Game design editor mode"
                />
                <div id="par-sheet-import-export">
                    <ParSheetImportExportPanel
                        // A wholesale blueprint replace (New/Load/a successful JSON apply) must reset this
                        // panel's own in-progress import/export state entirely -- same "remount via a
                        // formGeneration-keyed ancestor" technique ReelStripGenerationEditor relies on (see
                        // useBlueprintEditor's own doc comment), since this panel otherwise lives outside the
                        // Form/JSON content's own key={editor.formGeneration} boundary.
                        key={editor.formGeneration}
                        blueprint={blueprint}
                        blueprintPath={blueprintPath}
                        allowExport={!guided}
                        revision={revision}
                        onApplyImportedBlueprint={handleApplyImportedBlueprint}
                        initialImportPath={recoverParImport ? undefined : pendingParSheetPath}
                        initialImportFieldPath={recoverParImport ? pendingParSheetPath : undefined}
                        initialExportPath={typeof recoveryRequest?.destinationPath === "string" && recoveryRequest.blueprint !== undefined ? recoveryRequest.destinationPath : undefined}
                        onImportSettled={onParImportSettled}
                    />
                </div>
            </Collapse>

            {mode === "form" ? (
                formModeContent
            ) : (
                // Keyed the same way ParSheetImportExportPanel above is -- an uncontrolled Textarea (see
                // BlueprintJsonPanel's own `defaultValue`) would otherwise keep showing the *previous*
                // blueprint's JSON after a wholesale replace (New/Random/Load), since React never
                // reapplies `defaultValue` on its own. Prefixed (not bare `editor.formGeneration`, unlike
                // ParSheetImportExportPanel's own key above): this element and BlueprintBuildPanel below
                // are direct siblings of `formModeContent` (whose own root already carries a bare
                // `key={editor.formGeneration}`, see its own definition above) *within the same parent's
                // children array*, so reusing that same bare value here would collide with it.
                <BlueprintJsonPanel
                    key={`json-${editor.formGeneration}`}
                    jsonText={editor.state.jsonText}
                    jsonError={editor.state.jsonError}
                    onApply={text => {
                        if (sequenceDraftDirty) confirm("Replace the game design and discard unapplied whole-sequence edits?", () => editor.applyJson(text));
                        else editor.applyJson(text);
                    }}
                    onDraftDirtyChange={reportJsonDraftDirty}
                />
            )}

            <BlueprintValidationPanel view={validationView} onValidate={handleValidate} automatic={guided} onCancel={() => {
                validateRequestIdRef.current++;
                validationAbortRef.current?.abort();
                completedValidationRef.current = undefined;
                setValidationView({status: "error", message: "Validation cancelled. Retry to check the current design."});
            }} />
            <GameModelPreviewPanel key={`gamemodel-${editor.formGeneration}`} blueprint={blueprint} sourcePath={blueprintPath} revision={editor.state.revision} />
            <BlueprintMathPreviewPanel
                key={`mathpreview-${editor.formGeneration}`}
                blueprint={blueprint}
                onStatusChange={setMathPreviewStatus}
                onSaveAndTune={guided ? () => handleGuidedSave(true) : undefined}
                saveAndTuneDisabledReason={guided ? saveAndTuneDisabledReason : undefined}
                onBalancePaytable={canBalanceSavedPaytable ? (request) => {
                    handleBalancePaytable(request.targetRtp, request.scope).catch(() => undefined);
                } : undefined}
                balancePaytablePending={shapeBalanceNotice.status === "loading"}
                balancePaytableNotice={canBalanceSavedPaytable ? balancePaytableNotice : undefined}
                balancePaytableProgress={canBalanceSavedPaytable ? balancePaytableProgress : undefined}
                hasFreeGames={hasFreeGamesConfigured}
                onSaveAsNewProject={canBalanceSavedPaytable ? () => setSaveAsNewProjectOpen(true) : undefined}
                onOpenOverview={savingBackToSource ? () => {
                    const root = blueprintPath?.replace(/[\\/][^\\/]*$/, "");
                    if (root !== undefined && root.length > 0) {
                        navigate(`/project/${encodeURIComponent(root)}/overview`, {
                            state: {exactMathAfterOpen: true},
                        });
                    }
                } : undefined}
            />
            <Collapse expanded={!guided || advancedOpened}>
                {guided && <Text size="sm" c="dimmed" mb="sm">
                    {savingBackToSource
                        ? <>This design is open from <strong style={{overflowWrap: "anywhere"}}>{blueprintPath}</strong>. Save writes back to that file and keeps the previous version as <code>.bak</code> beside it; use Save to path below to keep a separate copy. Build Package exports the current validated draft without saving it.</>
                        : <>Create game design saves this design and opens its workspace. Build Package exports the current validated draft to a new or empty directory without saving it. Export PAR sheets from the workspace’s Build/Export section after saving. Saving does not mean a build output was created.</>}
                </Text>}
                <BlueprintBuildPanel
                    // Same reasoning as BlueprintJsonPanel above -- Output directory/Build Preview/current
                    // build-attempt status are this panel's own local, transient state and would otherwise
                    // survive a wholesale replace, showing a stale in-flight/error status for a blueprint
                    // that's no longer current. `builtSnapshot` itself (the *persistent* last-successful-build
                    // record) deliberately lives up here instead, precisely so it survives this remount --
                    // see its own doc comment above.
                    key={`build-${editor.formGeneration}`}
                    blueprint={blueprint}
                    sourcePath={blueprintPath}
                    initialOutDir={buildOutDir}
                    builtSnapshot={builtSnapshot}
                    isCurrentDraft={isCurrentDraft}
                    onBuilt={handleBuilt}
                    onRestoreBuilt={handleRestoreBuilt}
                    blocked={guided ? validationView.status !== "ok" || sourceDrift !== undefined || jsonDraftDirty || guidedActionPending : validationView.status === "invalid"}
                    blockedMessage={buildBlockedMessage}
                />
            </Collapse>
            <SaveAsNewProjectModal
                opened={saveAsNewProjectOpen}
                onClose={() => setSaveAsNewProjectOpen(false)}
                blueprint={editor.state.blueprint}
                onCreated={(registeredProject) => onManagedProjectSaved?.(registeredProject)}
                onOpenProject={openProject}
                onOpen={() => setSaveAsNewProjectOpen(false)}
            />
        </div>
    );
}
