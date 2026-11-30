import {MathDefinitionDiffPreview} from "../common/MathDefinitionDiffPreview";
import {Alert, Button, Text} from "@mantine/core";
import {modals} from "@mantine/modals";
import {useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject} from "react";
import {useNavigate} from "react-router-dom";
import {getExactMath, getGameModel, loadBlueprint, saveBlueprint, validateBlueprint} from "../../api/apiClient";
import type {GameModelProjection, StudioExactMathView} from "../../api/types";
import {useStudioApi} from "../../context/StudioApiProvider";
import {setReelGenerationMode} from "../../domain/blueprintFormOps";
import {clearPersistedProjectBlueprintDraft, createProjectBlueprintDraftWriter, loadPersistedProjectBlueprintDraft, type ProjectBlueprintDraftWriter} from "../../domain/blueprintDraftStorage";
import {describeValidation, type BlueprintValidationView} from "../../domain/interpret/BlueprintEditor";
import {errorMessage} from "../../domain/errorMessage";
import {describePathActionError} from "../../domain/pathActionError";
import {useBlueprintEditor, type BlueprintMutate} from "../../hooks/useBlueprintEditor";
import {useConfirm} from "../../hooks/useConfirm";
import {useDoubleSubmitGuard} from "../../hooks/useDoubleSubmitGuard";
import type {GuardedAction} from "../../hooks/useDesignNavigationGuard";
import {useNavigationBlockerConfirm} from "../../hooks/useNavigationBlockerConfirm";
import {ErrorState} from "../common/ErrorState";
import {LoadingState} from "../common/LoadingState";
import {IssueList} from "../common/IssueList";
import {QuickActions} from "../common/QuickActions";
import {DraftRecoveryNotice} from "../common/RecoveryNotice";
import {GameModelSections, type GameModelSectionId} from "./GameModelSections";

type GameModelFailure = {message: string; detail?: string};
type GameModelState = {status: "loading"} | {status: "error"; failure: GameModelFailure} | {status: "loaded"; projection: GameModelProjection; refreshing?: boolean; failure?: GameModelFailure};

function describeGameModelLoadFailure(detail: string): GameModelFailure {
    return {
        message: "We couldn't load this game design. Refresh to try again. If it continues, reopen the game.",
        detail,
    };
}

function describeGameModelEditLoadFailure(detail: string): GameModelFailure {
    return {
        message: "We couldn't load this game design for editing. Try editing again. If it continues, reopen the game.",
        detail,
    };
}

// `viewing` -- the default, and the only state possible for a non-editable project (see `editable`
// below). `loading` -- Edit was clicked on `section`; the current tracked Blueprint source is being
// (re-)loaded fresh (never the possibly-stale content the read-only `projection` above was built from)
// so an edit always starts from the exact truth on disk. `editing` -- the loaded source is now open in
// `editor` (see useBlueprintEditor.ts), scoped to exactly one section at a time (see
// GameModelSections.tsx's own "one section at a time" doc comment) -- `baselineRevision` is the
// `editor.state.revision` this edit started from (always `revisionBeforeLoad + 1`, see
// loadBlueprintEditorState's own doc comment), so a later mutate (which always bumps revision) is
// detectable as "dirty" via a plain `!==` comparison, no separate dirty flag needed. `saving` -- Save was
// clicked; validate-then-write is in flight.
type EditState =
    | {status: "viewing"}
    | {status: "loading"; section: GameModelSectionId}
    | {status: "editing"; section: GameModelSectionId; baselineRevision: number}
    | {status: "saving"; section: GameModelSectionId; baselineRevision: number};

// The Project Workspace's own Game Model tab -- View Mode's default (and only) content: a calm,
// read-only rendering of GET /api/project/gameModel's own resolved-project-type-aware projection (see
// buildProjectGameModel's own doc comment for exactly what's available per project type). Fetches on its
// own (mounted fresh per project via ProjectDashboardPage's `key={projectKey}`, same convention as
// CertificationTab) rather than threading yet another piece of state through the page, since nothing
// else on the page needs this projection.
//
// For an editable Blueprint Project (`editable` -- see BLUEPRINT_BUILD_CAPABILITY's own doc comment,
// exactly the projects `buildProjectGameModel` reads a real tracked source for), this is *also* Edit
// Mode's own home: each section with a canonical field editor (see GameModelSections.tsx's own doc
// comment on which sections that covers) gets Edit/Save/Cancel. Editing reuses the exact same
// GameBlueprint model, mutate() functions, and validateBlueprint()/saveBlueprint() endpoints the guided
// Design Game editor uses (via useBlueprintEditor.ts and the same field-editor components, see
// GameModelSections.tsx) -- this tab never re-implements a mutation or a validation rule of its own. A
// save is atomic (one saveBlueprint() write of the whole, just-validated blueprint) and automatically
// validated (Save itself runs validateBlueprint() first; a validation error blocks the write outright,
// leaving the tracked source untouched). A successful save exits edit mode, refetches the projection
// (`refresh()`) so View
// Mode always shows the exact saved truth, and calls `onBlueprintSaved` so the page can invalidate
// whatever was already materialized from the old content (see ProjectDashboardPage's own doc comment on
// that prop). Navigating away (a tab switch, browser Back/Forward, or a project close) with unsaved
// section edits is blocked behind a confirm, the same predicate-driven useBlocker pattern
// useDesignNavigationGuard already uses for a dirty Home Design Game draft.
export function GameModelTab({
    editable = false,
    projectRoot,
    onDirtyChange,
    onBlueprintSaved,
    projectActionGuardRef,
}: {
    editable?: boolean;
    projectRoot?: string;
    onDirtyChange?: (dirty: boolean) => void;
    onBlueprintSaved?: (sourceRevision?: string) => void;
    projectActionGuardRef?: MutableRefObject<GuardedAction | undefined>;
} = {}) {
    const fetchImpl = useStudioApi();
    const confirm = useConfirm();
    const navigate = useNavigate();
    const editor = useBlueprintEditor();
    const [state, setState] = useState<GameModelState>({status: "loading"});
    const [sequenceDraftDirty, setSequenceDraftDirty] = useState(false);
    const sequenceDirtyRef = useRef(false);
    const sourceHash = useRef<string | undefined>(undefined);
    const draftWriter = useRef<ProjectBlueprintDraftWriter | undefined>(undefined);
    const [editState, setEditState] = useState<EditState>({status: "viewing"});
    const [validationView, setValidationView] = useState<BlueprintValidationView>({status: "idle"});
    const [editError, setEditError] = useState<GameModelFailure>();
    const [retainedDraft, setRetainedDraft] = useState(() => editable && projectRoot !== undefined ? loadPersistedProjectBlueprintDraft(projectRoot) : undefined);
    // ProjectDashboardPage remounts this owner on project change. Retire pending source loads on
    // explicit recovery so neither Edit nor sample conversion can overwrite the restored document.
    const editRequestId = useRef(0);
    // Undefined keeps the Reels section's own default, reproducible "symbolWeights"/"default" sample
    // (see buildGameModelReels' own SHARED_WEIGHTS_SAMPLE_SEED) -- only ever set by the "New sample"
    // action below, and carried across an ordinary refresh() (a save, the Refresh button) so that action
    // doesn't get silently reset out from under the user.
    const [sharedWeightsSampleSeed, setSharedWeightsSampleSeed] = useState<number>();
    const loadGuard = useDoubleSubmitGuard();
    const saveGuard = useDoubleSubmitGuard();
    // A refresh can be started from several independent paths (mount, New sample, an explicit
    // Refresh, or post-save). Only the newest projection is still representative once another one
    // starts; otherwise an older response can land after Save and put View Mode back on its old
    // server projection.
    const refreshRequestIdRef = useRef(0);
    const refreshControllerRef = useRef<AbortController | undefined>(undefined);
    // The view-mode exact-math panel needs the raw saved design, not the editable draft, which starts
    // empty until an Edit click loads it. Keep a separate, read-only copy so "Preview exact math"
    // never sends a placeholder draft to the server.
    const [previewBlueprint, setPreviewBlueprint] = useState<unknown>();
    const [previewBlueprintError, setPreviewBlueprintError] = useState<string>();
    const previewBlueprintRequestId = useRef(0);
    const [exactMathView, setExactMathView] = useState<StudioExactMathView>();
    const exactMathRequestId = useRef(0);

    const loadPreviewBlueprint = useCallback(() => {
        if (!editable || projectRoot === undefined) {
            setPreviewBlueprint(undefined);
            setPreviewBlueprintError(undefined);
            return;
        }
        const requestId = ++previewBlueprintRequestId.current;
        loadBlueprint(fetchImpl, projectRoot)
            .then((result) => {
                if (requestId !== previewBlueprintRequestId.current) return;
                if (result.status === "ok") {
                    setPreviewBlueprint(result.blueprint);
                    setPreviewBlueprintError(undefined);
                } else {
                    setPreviewBlueprint(undefined);
                    setPreviewBlueprintError(describePathActionError("This game's saved design", result.error));
                }
            })
            .catch((error: unknown) => {
                if (requestId !== previewBlueprintRequestId.current) return;
                setPreviewBlueprint(undefined);
                setPreviewBlueprintError(describeGameModelEditLoadFailure(errorMessage(error)).message);
            });
    }, [editable, fetchImpl, projectRoot]);

    const refresh = useCallback(() => {
        const requestId = ++refreshRequestIdRef.current;
        refreshControllerRef.current?.abort();
        const controller = new AbortController();
        refreshControllerRef.current = controller;
        // Keep the owning editor mounted during projection refreshes. Replacing this subtree
        // discards its selected reel, bounded page and local unapplied draft while the request runs.
        setState((previous) => previous.status === "loaded" ? {...previous, refreshing: true, failure: undefined} : {status: "loading"});
        getGameModel(fetchImpl, sharedWeightsSampleSeed, controller.signal)
            .then((projection) => {
                if (!controller.signal.aborted && requestId === refreshRequestIdRef.current) {
                    setState({status: "loaded", projection});
                }
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted && requestId === refreshRequestIdRef.current) {
                    const failure = describeGameModelLoadFailure(errorMessage(error));
                    setState((previous) => previous.status === "loaded" ? {...previous, refreshing: false, failure} : {status: "error", failure});
                }
            });
    }, [fetchImpl, sharedWeightsSampleSeed]);

    useEffect(() => {
        refresh();
        return () => refreshControllerRef.current?.abort();
    }, [refresh]);

    // Re-read the saved design whenever the projection first becomes available or its source revision
    // changes (for example after a save or an explicit Refresh). The preview loader has its own request
    // generation so an older read can never replace a newer saved design.
    const projectionSourceRevision = state.status === "loaded" ? state.projection.sourceRevision : undefined;
    useEffect(() => {
        if (state.status === "loaded") {
            loadPreviewBlueprint();
        }
    }, [state.status, projectionSourceRevision, loadPreviewBlueprint]);

    // A save can change the design while the exact outcome table still describes the previous one.
    // Overview owns the recompute action, but an author editing here must not have to discover that
    // warning by switching tabs first. This is a read-only status check, never a generation request.
    useEffect(() => {
        const requestId = ++exactMathRequestId.current;
        let cancelled = false;
        getExactMath(fetchImpl)
            .then((view) => {
                if (!cancelled && requestId === exactMathRequestId.current) setExactMathView(view);
            })
            .catch(() => {
                if (!cancelled && requestId === exactMathRequestId.current) setExactMathView(undefined);
            });
        return () => {
            cancelled = true;
        };
    }, [fetchImpl, projectRoot, projectionSourceRevision]);

    // Advance the inspection seed instead of drawing one from Math.random(): the next sample is
    // different but its visible seed remains reproducible whenever the same seed is requested again.
    const handleNewSample = useCallback(() => {
        setSharedWeightsSampleSeed((seed) => (seed ?? 1) + 1);
    }, []);

    const refreshing = state.status === "loading" || (state.status === "loaded" && state.refreshing === true);

    // A save already in flight is a committed write, not an unsaved draft. Treating it as dirty made
    // the navigation guard ask "Leave and lose them?" while Save was still running, even though the
    // server write was already underway. Only a still-editing section with a revision past its
    // baseline (or an unsaved sequence draft) is genuinely dirty.
    const isDirty = editState.status === "editing" && (editor.state.revision !== editState.baselineRevision || sequenceDraftDirty);

    useEffect(() => {
        if (!retainedDraft && projectRoot !== undefined && (editState.status === "editing" || editState.status === "saving")
            && editor.state.revision !== editState.baselineRevision && sourceHash.current !== undefined) {
            draftWriter.current?.({blueprint: editor.state.blueprint, section: editState.section, sourceHash: sourceHash.current});
        }
    }, [projectRoot, editState, editor.state.revision, editor.state.blueprint, retainedDraft]);

    const handleRestoreDraft = (): void => {
        if (!retainedDraft || projectRoot === undefined || editState.status === "saving") return;
        const restore = (): void => {
            // Resolve the actual slot again after any replacement dialog, rather than applying a
            // cached offer whose draft may already have been discarded by its owner.
            const draft = loadPersistedProjectBlueprintDraft(projectRoot);
            if (!draft) {
                setRetainedDraft(undefined);
                return;
            }
            editRequestId.current += 1;
            draftWriter.current = createProjectBlueprintDraftWriter(projectRoot);
            const baselineRevision = editor.getCurrentState().revision;
            editor.loadFrom(draft.blueprint);
            sourceHash.current = draft.sourceHash;
            sequenceDirtyRef.current = false;
            setSequenceDraftDirty(false);
            setEditError(undefined);
            setValidationView({status: "idle"});
            setEditState({status: "editing", section: draft.section, baselineRevision});
            setRetainedDraft(undefined);
        };
        if (isDirty) confirm("Restore the saved draft? Unsaved section edits will be replaced.", restore);
        else restore();
    };

    const handleDiscardDraft = (): void => {
        if (projectRoot === undefined || editState.status === "saving") return;
        clearPersistedProjectBlueprintDraft(projectRoot);
        // Discard answers the older recovery offer. An independently edited current section can
        // still become the next recoverable draft once that offer is gone.
        draftWriter.current = createProjectBlueprintDraftWriter(projectRoot);
        setRetainedDraft(undefined);
    };

    useEffect(() => {
        onDirtyChange?.(isDirty);
    }, [isDirty, onDirtyChange]);

    // An accepted Leave retires both the mounted edit and its tab-local recovery slot before
    // history can remount this project. Ordinary unmount/refresh never calls this: it must keep
    // an undiscarded draft available for an explicit Restore after F5.
    const leaveGameModel = useCallback((): void => {
        if (projectRoot !== undefined) clearPersistedProjectBlueprintDraft(projectRoot);
        editRequestId.current += 1;
        setRetainedDraft(undefined);
        sequenceDirtyRef.current = false;
        setSequenceDraftDirty(false);
        setEditState({status: "viewing"});
    }, [projectRoot]);

    // A project Open has a server side effect before navigation. Confirm against this live
    // edit state first, then allow only its navigation; rejection retains the dirty draft.
    const confirmedProjectActionRef = useRef(false);
    useLayoutEffect(() => {
        if (projectActionGuardRef === undefined) return undefined;
        projectActionGuardRef.current = (action) => {
            if (!isDirty) return action();
            return new Promise<void>((resolve, reject) => {
                modals.openConfirmModal({
                    title: "Unsaved changes",
                    children: "You have unsaved changes to this game model section. Leave and lose them?",
                    labels: {confirm: "Leave", cancel: "Stay"},
                    withCloseButton: false, closeOnEscape: false, closeOnClickOutside: false,
                    onConfirm: () => {
                        confirmedProjectActionRef.current = true;
                        action().then(resolve, reject).finally(() => {
                            confirmedProjectActionRef.current = false;
                        });
                    },
                    onCancel: () => resolve(),
                });
            });
        };
        return () => {
            projectActionGuardRef.current = undefined;
        };
    }, [isDirty, projectActionGuardRef]);

    // Blocks leaving the Game Model tab (another tab, Home, a project close, browser Back/Forward -- any
    // in-app `navigate()` call or history transition) while a section edit has unsaved changes -- same
    // shared hook (predicate-driven useBlocker + an undismissable confirm modal) useDesignNavigationGuard
    // uses for a dirty Home Design Game draft. `currentLocation` is only ever this tab's own route while
    // this component is mounted at all (ProjectDashboardPage only renders GameModelTab for
    // activeTab === "gameModel"). Compare the mounted pathname so scoped and legacy routes have
    // the same ownership; a same-path transition does not leave the editor.
    useNavigationBlockerConfirm(
        ({currentLocation, nextLocation}) => {
            if (confirmedProjectActionRef.current) {
                confirmedProjectActionRef.current = false;
                // Open/Retry has succeeded and is committing its one authorized navigation.
                // Rejected actions never reach this boundary and retain their recovery data.
                leaveGameModel();
                return false;
            }
            return isDirty && nextLocation.pathname !== currentLocation.pathname;
        },
        {
            title: "Unsaved changes",
            children: "You have unsaved changes to this game model section. Leave and lose them?",
            labels: {confirm: "Leave", cancel: "Stay"},
            controlIds: {confirm: "game-model-unsaved-leave", cancel: "game-model-unsaved-stay"},
        },
        leaveGameModel,
    );

    // Covers the one exit a router transition can never see -- an actual tab/browser close or refresh.
    useEffect(() => {
        if (!isDirty) {
            return undefined;
        }
        const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [isDirty]);

    const handleEdit = (section: GameModelSectionId): void => {
        if (!editable || projectRoot === undefined || !loadGuard.begin()) {
            return;
        }
        setEditError(undefined);
        setEditState({status: "loading", section});
        const requestId = ++editRequestId.current;
        // Always reloaded fresh from the tracked source, never derived from the already-fetched
        // `projection` above -- the projection is a read-only *derived* view (see
        // buildProjectGameModel's own doc comment), not the raw, editable GameBlueprint document itself.
        loadBlueprint(fetchImpl, projectRoot)
            .then((result) => {
                if (requestId !== editRequestId.current) return;
                if (result.status === "load-error") {
                    setEditState({status: "viewing"});
                    setEditError({message: describePathActionError("This game's saved design", result.error), detail: result.error});
                    return;
                }
                const revisionBeforeLoad = editor.state.revision;
                draftWriter.current = createProjectBlueprintDraftWriter(projectRoot);
                setValidationView({status: "idle"});
                sourceHash.current = result.blueprintHash;
                setSequenceDraftDirty(false);
                setPreviewBlueprint(result.blueprint);
                setPreviewBlueprintError(undefined);
                editor.loadFrom(result.blueprint);
                setEditState({status: "editing", section, baselineRevision: revisionBeforeLoad + 1});
            })
            .catch((error: unknown) => {
                if (requestId !== editRequestId.current) return;
                setEditState({status: "viewing"});
                setEditError(describeGameModelEditLoadFailure(errorMessage(error)));
            })
            .finally(() => loadGuard.end());
    };

    // The Reels section's own "Convert this sample to generated reels…" action -- takes exactly the
    // per-reel strips View Mode is showing right now (the currently-loaded sample, `state.projection`'s
    // own `reels`, not a fresh, possibly-different re-derivation) and seeds a reelStripGeneration draft
    // with them as literal entries, then opens Edit Mode on "reels" so the user reviews/adjusts through
    // the one existing Reel Strip Modeler entrypoint (see ReelGenerationModeSelector.tsx) and explicitly
    // Saves -- this action alone never writes anything to disk.
    const handleConvertToGeneratedReels = (): void => {
        if (!editable || projectRoot === undefined || state.status !== "loaded" || state.projection.reels.status !== "available" || !loadGuard.begin()) {
            return;
        }
        const strips = state.projection.reels.data.reels.map((reel) => ("positions" in reel ? reel.positions.map((position) => position.symbolId) : []));
        setEditError(undefined);
        setEditState({status: "loading", section: "reels"});
        const requestId = ++editRequestId.current;
        loadBlueprint(fetchImpl, projectRoot)
            .then((result) => {
                if (requestId !== editRequestId.current) return;
                if (result.status === "load-error") {
                    setEditState({status: "viewing"});
                    setEditError({message: describePathActionError("This game's saved design", result.error), detail: result.error});
                    return;
                }
                const revisionBeforeLoad = editor.state.revision;
                draftWriter.current = createProjectBlueprintDraftWriter(projectRoot);
                setValidationView({status: "idle"});
                sourceHash.current = result.blueprintHash;
                setSequenceDraftDirty(false);
                setPreviewBlueprint(result.blueprint);
                setPreviewBlueprintError(undefined);
                editor.loadFrom(result.blueprint);
                editor.mutate((blueprint) => {
                    setReelGenerationMode(blueprint, "reelStripGeneration");
                    blueprint.reelStripGeneration = strips.map((strip) => ({type: "literal", strip}));
                });
                setEditState({status: "editing", section: "reels", baselineRevision: revisionBeforeLoad + 1});
            })
            .catch((error: unknown) => {
                if (requestId !== editRequestId.current) return;
                setEditState({status: "viewing"});
                setEditError(describeGameModelEditLoadFailure(errorMessage(error)));
            })
            .finally(() => loadGuard.end());
    };

    const handleCancel = (): void => {
        if (editState.status !== "editing") {
            return;
        }
        const discard = (): void => {
            if (projectRoot !== undefined && !retainedDraft) clearPersistedProjectBlueprintDraft(projectRoot);
            setEditState({status: "viewing"});
            setValidationView({status: "idle"});
            setEditError(undefined);
        };
        if (isDirty) {
            confirm("Discard your unsaved changes to this section?", discard);
        } else {
            discard();
        }
    };

    const mutateBlueprint: BlueprintMutate = (mutate) => {
        // The previous Save validated a different revision. Retire its diagnostics as soon as
        // the user corrects the draft; the next Save still validates before writing anything.
        setValidationView({status: "stale"});
        setEditError(undefined);
        editor.mutate(mutate);
    };

    const handleSave = (): void => {
        if (sequenceDraftDirty || editState.status !== "editing" || projectRoot === undefined || !saveGuard.begin()) {
            return;
        }
        const {section, baselineRevision} = editState;
        // A field's blur and this primary action can occur in the same React event batch. Read the
        // editor's event-time state so Save includes that just-committed field value rather than the
        // previous render's snapshot.
        const snapshot = editor.getCurrentState();
        const blueprintToSave = snapshot.blueprint;
        const expectedHash = sourceHash.current;
        setEditError(undefined);
        setEditState({status: "saving", section, baselineRevision});
        setValidationView({status: "loading"});
        validateBlueprint(fetchImpl, blueprintToSave)
            .then((validation) => {
                const view = describeValidation(validation);
                setValidationView(view);
                if (view.status === "invalid") {
                    setEditState({status: "editing", section, baselineRevision});
                    return undefined;
                }
                // "ok" (possibly with warnings, which never block a save -- same "warnings-only never
                // blocks" contract BlueprintBuildPanel's own Build already follows) -- the one, atomic
                // write of the whole just-validated blueprint back to its own already-tracked path.
                // `overwrite: true`: this section's edit started from that exact path's own content (see
                // handleEdit above), so there's nothing here to confirm overwriting.
                return saveBlueprint(fetchImpl, projectRoot, blueprintToSave, true, expectedHash).then((saveResult) => {
                    if (saveResult.status !== "ok") {
                        setEditState({status: "editing", section, baselineRevision});
                        setEditError({message: describePathActionError("This game's saved design", saveResult.error), detail: saveResult.error});
                        return;
                    }
                    sourceHash.current = saveResult.blueprintHash;
                    setPreviewBlueprint(blueprintToSave);
                    setPreviewBlueprintError(undefined);
                    const savedCurrentDraft = editor.getCurrentState().revision === snapshot.revision && !sequenceDirtyRef.current;
                    if (savedCurrentDraft) clearPersistedProjectBlueprintDraft(projectRoot);
                    setRetainedDraft(undefined);
                    setEditState(savedCurrentDraft ? {status: "viewing"} : {status: "editing", section, baselineRevision: snapshot.revision});
                    // View Mode must show exactly the saved truth, straight off the server -- never the
                    // in-editor draft this component happens to still be holding.
                    refresh();
                    onBlueprintSaved?.(saveResult.sourceRevision);
                });
            })
            .catch((error: unknown) => {
                setEditState({status: "editing", section, baselineRevision});
                setValidationView({status: "error", message: errorMessage(error)});
            })
            .finally(() => saveGuard.end());
    };

    return (
        <div>
            <DraftRecoveryNotice
                available={retainedDraft !== undefined}
                subject="game model"
                disabled={editState.status === "saving"}
                onRestore={handleRestoreDraft}
                onDiscard={handleDiscardDraft}
            />
            {editable && exactMathView?.status === "stale" && (
                <Alert color="yellow" variant="light" title="The saved exact outcome table is stale" mb="sm" data-pokie-game-model-exact-stale>
                    <Text size="sm">{exactMathView.message}</Text>
                    <Button
                        variant="default"
                        size="xs"
                        mt="xs"
                        disabled={projectRoot === undefined}
                        onClick={() => projectRoot !== undefined && navigate(`/project/${encodeURIComponent(projectRoot)}/overview`)}
                    >
                        Open Overview to recompute
                    </Button>
                </Alert>
            )}
            {editable && projectRoot !== undefined && (
                <Alert color="blue" variant="light" title="Import a PAR sheet or edit with the full design editor" mb="sm" data-pokie-game-model-open-editor>
                    <Text size="sm">
                        Use <strong>Edit</strong> next to a section for a focused change. PAR import, symbols, reels,
                        mechanics and the draft preview live in the full design editor; open this saved design there,
                        then open <strong>Show advanced options → PAR Sheet Import</strong> to import and compare a
                        workbook. Saving writes back to this project; nothing is replaced until you apply the import
                        and save.
                    </Text>
                    <Button
                        variant="default"
                        size="xs"
                        mt="xs"
                        onClick={() => navigate("/home/design", {state: {initialBlueprintPath: projectRoot}})}
                    >
                        Edit full design
                    </Button>
                </Alert>
            )}
            <details>
                <summary>Compare mathematical definitions</summary>
                <MathDefinitionDiffPreview sourcePath={projectRoot} projectRoot={projectRoot} draft={editState.status === "editing" ? editor.state.blueprint : undefined} revision={editor.state.revision} />
            </details>
            {editError && <ErrorState message={editError.message} detail={editError.detail} />}
            {validationView.status === "error" && <ErrorState message={describePathActionError("This game model save", validationView.message)} />}
            {/* Save validates the whole source. Retain a complete summary even when an issue
                belongs to a different section or has no field-level presentation. */}
            {validationView.status === "invalid" && <IssueList title="Save blocked — correct these errors before saving" issues={validationView.errors} />}
            {state.status === "loading" && <LoadingState label="Loading game model…" />}
            {state.status === "loaded" && state.failure && <ErrorState message={state.failure.message} detail={state.failure.detail} />}
            {state.status === "error" && <ErrorState message={state.failure.message} detail={state.failure.detail} />}
            {state.status === "loaded" && (
                <GameModelSections
                    projection={state.projection}
                    previewBlueprint={previewBlueprint}
                    previewDisabledReason={
                        previewBlueprintError ??
                        (previewBlueprint === undefined
                            ? "Loading the saved design before exact math can run. This panel will unlock automatically."
                            : undefined)
                    }
                    onPreviewRetry={previewBlueprintError ? loadPreviewBlueprint : undefined}
                    onOpenExactMathOverview={projectRoot === undefined ? undefined : () => {
                        navigate(`/project/${encodeURIComponent(projectRoot)}/overview`, {
                            state: {exactMathAfterOpen: true},
                        });
                    }}
                    edit={
                        editable
                            ? {
                                activeSection: editState.status === "viewing" ? undefined : editState.section,
                                ready: editState.status === "editing" || editState.status === "saving",
                                onEdit: handleEdit,
                                onSave: handleSave,
                                onCancel: handleCancel,
                                saving: editState.status === "saving",
                                validationView,
                                blueprint: editor.state.blueprint,
                                mutate: mutateBlueprint,
                                drafts: editor.drafts,
                                modeDrafts: editor.modeDrafts,
                                revision: editor.state.revision,
                                sequenceDraftDirty,
                                onSequenceDirtyChange: dirty => {
                                    sequenceDirtyRef.current = dirty;
                                    setSequenceDraftDirty(dirty);
                                },
                            }
                            : undefined
                    }
                    reelsSampleControls={{
                        onNewSample: handleNewSample,
                        loading: refreshing,
                        onConvertToGeneratedReels: editable ? handleConvertToGeneratedReels : undefined,
                        convertDisabled: editState.status !== "viewing",
                        onEditWeights: editable && editState.status === "viewing" ? () => handleEdit("reels") : undefined,
                    }}
                />
            )}
            <QuickActions>
                <Button variant="default" size="xs" onClick={refresh} loading={refreshing} disabled={editState.status !== "viewing"}>
                    Refresh
                </Button>
            </QuickActions>
        </div>
    );
}
