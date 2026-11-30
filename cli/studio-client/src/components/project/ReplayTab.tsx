import {Alert, Anchor, Badge, Button, Checkbox, Group, List, NumberInput, Progress, SegmentedControl, Select, Table, Text, Textarea, TextInput} from "@mantine/core";
import {useForm} from "@mantine/form";
import {useMediaQuery} from "@mantine/hooks";
import {useCallback, useEffect, useRef, useState} from "react";
import {buildReplayDownloadUrl, getExactMath, getGameModel} from "../../api/apiClient";
import type {OutcomeSourceReplayDescriptorView, RoundRecord, StudioRuntimeSessionView, StudioSimulationReportListEntry} from "../../api/types";
import {useStudioApi} from "../../context/StudioApiProvider";
import {type PaytableData, paytableDataFromRows} from "../../domain/paytableData";
import {
    describeLoadedReplay,
    describeReplayEntryLabel,
    describeReplayReproducibility,
    describeRoundRecord,
    describeStudioRoundOperation,
    describeStudioRoundSource,
    isReplayListEntryReproducible,
    type LoadedReplayCardView,
    type ReplayCapabilitiesView,
    type ReplayCapabilityStatus,
    type ReplayComparisonView,
    type ReplayListView,
    type ReplayProgressView,
    type ReplayResultView,
} from "../../domain/interpret/Replay";
import type {ReportListView} from "../../domain/interpret/Reports";
import {describeRuntimeScreen, type RecentSpinsListView} from "../../domain/interpret/Runtime";
import {formatCount} from "../../domain/formatCount";
import {describeReplayActionError} from "../../domain/replayActionError";
import {useConfirm} from "../../hooks/useConfirm";
import {AdvancedDisclosure} from "../common/AdvancedDisclosure";
import {BoundedListPager} from "../common/BoundedListPager";
import {CodeBlock} from "../common/CodeBlock";
import {EmptyState} from "../common/EmptyState";
import {ErrorState} from "../common/ErrorState";
import {GameScreenView} from "../common/GameScreenView";
import {LoadingState} from "../common/LoadingState";
import {PageSection} from "../common/PageSection";
import {QuickActions} from "../common/QuickActions";
import {RoundRecordInspector} from "../common/RoundRecordInspector";

export type ExpectedReplayState =
    | {status: "empty"}
    | {status: "loading"}
    | {status: "error"; message: string}
    | {
          status: "loaded";
          recording?: import("../../api/types").ReplayDescriptor;
          round: number;
          seed?: string;
          modeName?: string;
          outcomeSource?: OutcomeSourceReplayDescriptorView;
          artifact?: RoundRecord & {readonly hash?: string};
          artifactWarnings: string[];
          // A stored/pasted Studio replay descriptor can carry the player-facing post-round balance.
          // It stays optional for portable artifacts produced by older/other replay tools.
          credits?: number;
          stateBefore?: unknown;
          stateAfter?: unknown;
          // Whatever this record's own identity/timing is known to be -- a stored replay job's session/job
          // ids and completion time, or a pasted artifact's own round/session/timestamp fields, when
          // present. Threaded straight through to describeReplayComparison's "recorded" side summary
          // (ProjectDashboardPage.tsx) -- undefined only means the comparison shows an honest "identity not
          // recorded" rather than guessing at one.
          identity?: {label: string; seed?: string; timestamp?: number};
      };

// Two genuinely different kinds of source, kept as separate modes rather than folded into one picker
// state: "seedRound"/"simulation"/"artifact" all reproduce forward -- Reproduce below always creates a
// brand-new game session and replays it from round 1 through the target round (confirmed against
// StudioReplayExecutionService.run()), whether or not the seed happens to match something recorded
// before. "spin" is the opposite: an *existing* recorded round, looked up (not recreated) by the
// runtime session's own identity -- sessionId + studioRequestId (and studioRound as that session's own
// round index) -- with nothing to reproduce at all. Conflating the two would misrepresent a fresh
// replay as if it were retrieving the original round's actual history.
type FindMethod = "seedRound" | "artifact" | "spin" | "simulation";
type FindFormValues = {round: number; seed: string};
// The round/seed/mode a load step has produced, ready to reproduce -- "Recreate from seed"/"Recent
// Simulation" share this shape (see `target` below). `modeName` is only ever meaningful for a resolved
// "outcomeLibrary"/"stakeAdapter" project; absent for every other project type, same as `availableModes`
// itself being undefined for one.
type ReplayLoadTarget = {round: number; seed?: string; modeName?: string};

// Shown in place of the loaded card/action bar/result view below while the currently-selected
// source has nothing loaded yet -- one message per source rather than a single generic one, since
// what "load something" means differs by source (configure a round, paste/pick an artifact, pick a
// spin, pick a simulation round).
const SOURCE_EMPTY_PROMPT: Record<FindMethod, string> = {
    seedRound: "Load a round above to run it -- a fresh forward replay, not a reproduction of any specific prior result.",
    artifact: "Paste a round record, or pick one from Recent Replays above, to validate it.",
    spin: "Pick a spin above to view its details.",
    simulation: "Pick a simulation and round above to load it.",
};

// Short labels for the run result's own "Reproducibility" row -- distinct wording (never the exact
// COMPARISON_BANNER title RoundRecordInspector renders for the same comparison, which stays the
// authoritative detail view just below) so the two never collide as duplicate text in the same page.
// Only "Replay record" ever has a known prior result to compare against at all (see reproduceTarget's
// own doc comment) -- every other source's run is honestly "not verified" rather than silently omitting
// the row.
const COMPARISON_STATUS_LABEL: Record<ReplayComparisonView["status"], string> = {
    match: "Verified -- matches the recorded result",
    mismatch: "Verified -- differs from the recorded result",
    partial: "Incomplete -- every available dimension matches the recorded result, but some couldn't be checked",
    unavailable: "Exact comparison unavailable",
};

// The five capabilities the Loaded replay card below shows for every source -- same order regardless
// of which is actually available, so a reader can compare across a source switch without the rows
// reshuffling. Audit replay and seed replay are separate rows: a recorded audit can be replayed without
// a seed, while a seeded forward replay is a different guarantee.
const CAPABILITY_ROWS: {key: keyof ReplayCapabilitiesView; label: string}[] = [
    {key: "inspectable", label: "Inspectable"},
    {key: "auditReplay", label: "Audit replay"},
    {key: "seedReplay", label: "Seed replay"},
    {key: "comparable", label: "Comparable"},
    {key: "exportable", label: "Exportable"},
];

const CAPABILITY_STATUS_LABEL: Record<ReplayCapabilityStatus, string> = {
    available: "Available",
    bestEffort: "Best effort",
    unavailable: "Unavailable",
    mismatch: "Mismatch",
};

function capabilityStatusLabel(key: keyof ReplayCapabilitiesView, status: ReplayCapabilityStatus): string {
    // "Comparable: Unavailable" reads like a broken product. Before reproduction it simply means
    // "nothing has been compared yet"; after a failed comparison the reason line carries the detail.
    if (key === "comparable" && status === "unavailable") return "Not compared yet";
    return CAPABILITY_STATUS_LABEL[status];
}

const CAPABILITY_STATUS_COLOR: Record<ReplayCapabilityStatus, string> = {
    available: "teal",
    bestEffort: "yellow",
    unavailable: "gray",
    mismatch: "red",
};
const REPLAY_LIST_PAGE_SIZE = 50;

// A recorded entry is a historical snapshot. Its own logical round is often still "pending" even
// though the completed round is shown right beside it, so the raw schema word reads like a failure.
// Label the scope explicitly and use player-facing wording for the state at that screen.
function describeStatusAtScreen(status: string | undefined): string {
    if (status === "pending") return "In progress at this screen";
    if (status === "completed") return "Completed";
    if (status === "exhausted") return "Stopped at its bound";
    return status ?? "Unknown";
}

function downloadJsonBlob(filename: string, data: unknown): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], {type: "application/json"});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
}

// A recorded entry carries the whole paid round's totalStake, so that figure cannot tell the paid
// trigger apart from a free spin. The entry's own RoundRecord (and, as a fallback, its current logical
// subround) carries the stake actually charged for this screen: > 0 for the paid entry, 0 for a free
// spin. Replay uses this to put "Open paid round" on the right row and to avoid offering a paid-round
// replay for a free-game step that has no paid boundary of its own.
function recordedSpinStake(entry: StudioRuntimeSessionView): number {
    const artifactStake = entry.debug?.artifact?.stake;
    if (typeof artifactStake === "number" && Number.isFinite(artifactStake)) return artifactStake;
    const round = entry.logicalRound;
    const subround = round?.subrounds?.find(candidate => candidate.index === (round.mathematicalCursor ?? 0) - 1);
    return subround?.stake ?? 0;
}



// Replay has no single sequential order shared by every source, so this doesn't use a Stepper (the
// previous design's Find -> Load -> Reproduce -> Inspect -> Export pages). "Session Spin" is already
// a recorded result with nothing to reproduce; "Replay record" adds a validate-then-optionally-
// reproduce gate the other three don't have; "Recreate from seed"/"Recent Simulation" are fresh
// attempts with no prior result to compare against at all. Forcing all four through the same five-page
// sequence meant most sources skipped or faked pages that didn't apply to them (a permanently-
// disabled Reproduce page for Session Spin, an inert confirm page for the others). This instead
// renders one page: a source choice, that source's own configuration/load controls, then -- once
// loaded -- a card showing what's loaded, an action bar for whatever's actually available
// (reproduce/cancel/retry/export), and the result view inline, with nothing gated behind a click.
//
// `loadedForMethod`/`jobLoaded` are the two flags that tie the loaded card/action bar/progress/result
// section to the source and load action that produced it: `switchSource` (the source picker) and
// every per-source load action reset them, so a stale card, in-flight/terminal job, or result from a
// previous source or a previous load never lingers under a newly-picked one. `jobLoaded` in particular
// is what the shared action bar below keys off of instead of the parent's raw `progress`/`result`/
// `error` -- those are a single global in-flight-or-last-completed replay job the parent tracks across
// every source, so without this flag a terminal job from one target would keep presenting its
// retry/result/error as if it belonged to a different target loaded afterward.
export function ReplayTab({
    progress,
    result,
    error,
    onRun,
    onCancel,
    onRetry,
    listView,
    listError,
    onRefreshList,
    onInspectStored,
    onCompareStored,
    expected,
    onLoadExpectedFromPaste,
    onClearExpected,
    comparison,
    recentSpins,
    recentSpinsError,
    onRefreshRecentSpins,
    recentRuns,
    recentRunsError,
    onRefreshRecentRuns,
    currentGame,
    availableModes,
    recoveryRequest,
}: {
    progress: ReplayProgressView | undefined;
    result: ReplayResultView | undefined;
    error: string | undefined;
    onRun: (round: number, seed: string | undefined, simulationId?: string, keepExpected?: boolean, modeName?: string, outcomeSource?: OutcomeSourceReplayDescriptorView, recording?: import("../../api/types").ReplayDescriptor) => void;
    onCancel: () => void;
    onRetry: () => void;
    listView: ReplayListView;
    listError: string | undefined;
    onRefreshList: () => void;
    onInspectStored: (id: string) => Promise<void>;
    onCompareStored: (id: string) => void;
    expected: ExpectedReplayState;
    onLoadExpectedFromPaste: (raw: string, source?: "paste" | "recovery" | "session-spin") => void;
    onClearExpected: () => void;
    comparison: ReplayComparisonView | undefined;
    recentSpins: RecentSpinsListView;
    recentSpinsError: string | undefined;
    onRefreshRecentSpins: () => void;
    recentRuns: ReportListView;
    recentRunsError: string | undefined;
    onRefreshRecentRuns: () => void;
    // The currently loaded project's own game id/version — the "current" side of the version-mismatch
    // check in describeReplayReproducibility. Undefined only while the project header itself hasn't
    // loaded yet, in which case that check is simply skipped (never blocks on an absent value).
    currentGame: {id: string; version: string} | undefined;
    // The current project's own real outcome-library modes -- see ProjectDashboardPage's own
    // outcomeLibraryModes doc comment. Undefined for an ordinary game-backed project. Only "Recreate
    // from seed" shows a picker for it (see the modeField below) -- "Recent Simulation" instead reuses
    // whichever mode the picked simulation entry itself already sampled (its own recorded provenance,
    // never re-picked), and "Session Spin"/"Replay record" never reach the outcome-library draw path
    // at all.
    availableModes?: string[];
    /** Immutable request retained by a terminal common job, restored for an explicit replay. */
    recoveryRequest?: Readonly<Record<string, unknown>>;
}) {
    const confirm = useConfirm();
    const isPhoneWidth = useMediaQuery("(max-width: 48em)");
    const form = useForm<FindFormValues>({mode: "uncontrolled", initialValues: {round: 1, seed: ""}});
    const formRef = useRef(form);
    useEffect(() => {
        formRef.current = form;
    }, [form]);
    const onLoadExpectedFromPasteRef = useRef(onLoadExpectedFromPaste);
    useEffect(() => {
        onLoadExpectedFromPasteRef.current = onLoadExpectedFromPaste;
    }, [onLoadExpectedFromPaste]);
    const [selectedMode, setSelectedMode] = useState<string | null>(null);
    useEffect(() => {
        if (selectedMode === null && availableModes !== undefined && availableModes.length > 0) {
            setSelectedMode(availableModes[0]);
        }
    }, [availableModes, selectedMode]);

    // A recorded Play session stores its evaluated wins, not the game's static paytable. The current
    // project's own Game Model is the authoritative table for those session spins; pass it to the
    // inspector instead of making the author leave Replay for another tab. Pasted/foreign artifacts
    // keep their own record scope and never borrow this project's paytable.
    const fetchImpl = useStudioApi();
    const [projectPaytable, setProjectPaytable] = useState<PaytableData>();
    const [savedExactMathStale, setSavedExactMathStale] = useState(false);
    useEffect(() => {
        let cancelled = false;
        getExactMath(fetchImpl)
            .then((view) => {
                if (!cancelled) setSavedExactMathStale(view.status === "stale");
            })
            .catch(() => {
                if (!cancelled) setSavedExactMathStale(false);
            });
        return () => {
            cancelled = true;
        };
    }, [fetchImpl, currentGame?.id, currentGame?.version]);
    useEffect(() => {
        let cancelled = false;
        getGameModel(fetchImpl).then((model) => {
            if (cancelled || model.paytable.status !== "available") return;
            setProjectPaytable(paytableDataFromRows(model.paytable.data));
        }).catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [fetchImpl]);
    const expectedMatchesCurrentGame = expected.status === "loaded" && expected.artifact !== undefined &&
        currentGame !== undefined &&
        expected.artifact.origin.game.id === currentGame.id &&
        expected.artifact.origin.game.version === currentGame.version;
    const resultMatchesCurrentGame = result !== undefined && currentGame !== undefined &&
        result.game.id === currentGame.id && result.game.version === currentGame.version;

    const [findMethod, setFindMethod] = useState<FindMethod>("seedRound");
    const [replayListPage, setReplayListPage] = useState(0);
    const replayListEntries = listView.status === "loaded" ? listView.entries : [];
    const visibleReplayListEntries = replayListEntries.slice(replayListPage * REPLAY_LIST_PAGE_SIZE, (replayListPage + 1) * REPLAY_LIST_PAGE_SIZE);

    useEffect(() => setReplayListPage(0), [listView]);
    // Which source a load action last actually completed for -- the loaded card/action bar/result
    // section below is gated on this matching `findMethod`. `markLoaded` is the only way it changes
    // outside of `switchSource` resetting it.
    const [loadedForMethod, setLoadedForMethod] = useState<FindMethod>();
    // Whether the parent's `progress`/`result`/`error` -- a single global in-flight-or-last-completed
    // replay job, not scoped to any source -- actually belongs to the currently loaded target. Only
    // ever set true by an action that ties a real job to that exact target: clicking Reproduce below
    // (which calls onRun for it), or the Recent Replays "Inspect" shortcut (which loads an already-
    // completed job for it directly, with nothing left to reproduce). Every fresh load resets it via
    // `markLoaded(method, false)`, which is what keeps a prior target's terminal progress/retry/error/
    // result from being presented as this target's state.
    const [jobLoaded, setJobLoaded] = useState(false);
    useEffect(() => {
        if (recoveryRequest === undefined) return;
        if (recoveryRequest.recording) {
            setFindMethod("artifact");
            onLoadExpectedFromPasteRef.current(JSON.stringify(recoveryRequest.recording), "recovery");
            setLoadedForMethod("artifact");
            setJobLoaded(false);
        }
        const round = typeof recoveryRequest.round === "number" ? recoveryRequest.round : undefined;
        const seed = typeof recoveryRequest.seed === "string" ? recoveryRequest.seed : undefined;
        if (round !== undefined || seed !== undefined) formRef.current.setValues({...(round === undefined ? {} : {round}), ...(seed === undefined ? {} : {seed})});
        if (typeof recoveryRequest.modeName === "string") setSelectedMode(recoveryRequest.modeName);
    }, [recoveryRequest]);
    const [pending, setPending] = useState<ReplayLoadTarget>();
    const [artifactText, setArtifactText] = useState("");
    const [selectedSpin, setSelectedSpin] = useState<StudioRuntimeSessionView>();
    const [recordedReplayError, setRecordedReplayError] = useState<string>();
    const [pendingRecordedReplay, setPendingRecordedReplay] = useState<string>();
    const [autoReplayRequested, setAutoReplayRequested] = useState(false);
    const [selectedSimulationMode, setSelectedSimulationMode] = useState<string>();
    const [selectedSimEntry, setSelectedSimEntry] = useState<StudioSimulationReportListEntry>();
    const [simRound, setSimRound] = useState(1);
    const simulationRoundLimit = selectedSimEntry?.sampling?.acceptedSubrounds ?? selectedSimEntry?.modes?.[selectedSimulationMode ?? ""]?.rounds ?? selectedSimEntry?.actualRounds;
    let simulationUnavailableReason: string | undefined;
    if (selectedSimEntry !== undefined) {
        if (!selectedSimEntry.seed?.trim()) simulationUnavailableReason = "This simulation has no recorded seed. Run a new simulation with an explicit seed and one worker to replay those spins.";
        else if (selectedSimEntry.workers !== 1) simulationUnavailableReason = "This simulation used multiple workers with independent sessions. Run a new simulation with an explicit seed and one worker to replay those spins.";
        else if (selectedSimEntry.modes !== undefined && selectedSimEntry.modes[selectedSimulationMode ?? ""] === undefined) simulationUnavailableReason = "Select a concrete simulation bet mode to replay.";
        else if (!Number.isInteger(simRound) || simRound < 1 || simulationRoundLimit === undefined || simRound > simulationRoundLimit) simulationUnavailableReason = "Select a spin within this simulation's range.";
    }
    // Recent spins can span several distinct Play sessions (a new session created by "New session"/
    // "Reset", etc.) all interleaved newest-first in one list -- this narrows that
    // list down to one session at a time so picking a round from a specific session isn't a matter of
    // scanning past every other session's rounds first. "all" (the default) shows the unfiltered list,
    // same newest-first order recentSpins already arrives in.
    const [spinSessionFilter, setSpinSessionFilter] = useState<string>("all");
    // Authors usually arrive here to show a winning round, not to audit every losing spin. This is a
    // display-only filter; it never drops the matching round from history.
    const [winsOnly, setWinsOnly] = useState(false);
    // A paid round can contain many free-game steps (retriggers, cascades, ...). Those are real audit
    // records, but showing every step by default turned a session list into a wall of near-identical
    // rows. Default to one row per paid round; the explicit checkbox reveals every recorded step.
    const [showFreeGameSteps, setShowFreeGameSteps] = useState(false);
    // Play's "Find any win"/"Find symbol win"/"Find free games" scenarios record every attempt, so a
    // single search can add dozens of losing spins to this list. Hide those failed search attempts by
    // default; the winning match and every multi-spin feature round remain visible. The checkbox keeps
    // the complete audit trail one click away.
    const [hideFailedScenarioSearches, setHideFailedScenarioSearches] = useState(true);
    const spinListRef = useRef<HTMLDivElement>(null);
    const spinInspectorRef = useRef<HTMLDivElement>(null);
    // Resets the filter back to "all" the moment its selected session no longer appears in the list at
    // all (e.g. its rounds aged out past StudioRoundRecorder.MAX_RECORDS) -- otherwise the picker
    // would be stuck silently showing an empty list with no way back to "all" other than knowing to
    // reopen this exact control and pick it by hand.
    useEffect(() => {
        if (recentSpins.status === "loaded" && spinSessionFilter !== "all" && !recentSpins.entries.some((entry) => entry.sessionId === spinSessionFilter)) {
            setSpinSessionFilter("all");
        }
    }, [recentSpins, spinSessionFilter]);

    // A recorded spin is a member of one runtime session, even when the picker is showing every
    // session interleaved. Keep the inspector's navigation in that session so Previous/Next always
    // means adjacent rounds rather than a surprising jump into another player's session.
    const loadedSpins = recentSpins.status === "loaded" ? recentSpins.entries : [];
    const sessionFirstRecordedAt = new Map<string, number>();
    for (const entry of loadedSpins) {
        const rawRecordedAt = entry.studioRecordedAt;
        let parsedRecordedAt = Number.NaN;
        if (typeof rawRecordedAt === "number") parsedRecordedAt = rawRecordedAt;
        else if (rawRecordedAt !== undefined) parsedRecordedAt = Date.parse(rawRecordedAt);
        const recordedAt = Number.isFinite(parsedRecordedAt) ? parsedRecordedAt : Number.MAX_SAFE_INTEGER;
        const current = sessionFirstRecordedAt.get(entry.sessionId);
        if (current === undefined || recordedAt < current) sessionFirstRecordedAt.set(entry.sessionId, recordedAt);
    }
    const spinSessionIds = Array.from(new Set(loadedSpins.map((entry) => entry.sessionId)))
        .sort((left, right) => (sessionFirstRecordedAt.get(left) ?? 0) - (sessionFirstRecordedAt.get(right) ?? 0));
    const describeSpinSession = (sessionId: string): string => `Session ${spinSessionIds.indexOf(sessionId) + 1}`;
    const roundEntryCounts = new Map<string, number>();
    for (const entry of loadedSpins) {
        const roundId = entry.logicalRound?.roundId;
        if (roundId !== undefined) roundEntryCounts.set(roundId, (roundEntryCounts.get(roundId) ?? 0) + 1);
    }
    const isFailedScenarioSearch = (entry: StudioRuntimeSessionView): boolean => {
        const operation = entry.studioOperation;
        if (operation !== "find-any-win" && operation !== "find-symbol-win" && operation !== "find-free-games" && operation !== "find-free-games-win") return false;
        if ((entry.win ?? 0) > 0) return false;
        const roundId = entry.logicalRound?.roundId;
        // A paid trigger with win 0 belongs to the real feature round; keep it when the group has
        // additional free-game/cascade screens. Only a standalone losing search attempt is noise.
        return roundId === undefined || (roundEntryCounts.get(roundId) ?? 0) <= 1;
    };
    const filteredSpins = (spinSessionFilter === "all" ? loadedSpins : loadedSpins.filter((entry) => entry.sessionId === spinSessionFilter))
        .filter((entry) => !winsOnly || (entry.win ?? 0) > 0)
        .filter((entry) => !hideFailedScenarioSearches || !isFailedScenarioSearch(entry));
    // The inspector lives farther down the page than the list. Selecting a row must take the reader to
    // the round they just chose instead of leaving them staring at an unchanged list.
    useEffect(() => {
        if (findMethod !== "spin" || selectedSpin === undefined) return;
        spinInspectorRef.current?.scrollIntoView({behavior: "smooth", block: "start"});
    }, [findMethod, selectedSpin]);
    const selectedSpinMatchesCurrentGame = selectedSpin === undefined || currentGame === undefined ||
        (selectedSpin.game.id === currentGame.id && selectedSpin.game.version === currentGame.version);
    const selectedSessionSpins = selectedSpin
        ? loadedSpins
            .filter((entry) => entry.sessionId === selectedSpin.sessionId)
            .slice()
            .sort((left, right) => (left.studioRound ?? 0) - (right.studioRound ?? 0))
        : [];
    const selectedSpinIndex = selectedSpin
        ? selectedSessionSpins.findIndex(
            (entry) =>
                entry.sessionId === selectedSpin.sessionId &&
                  (entry.studioRound ?? entry.studioRequestId) === (selectedSpin.studioRound ?? selectedSpin.studioRequestId),
        )
        : -1;
    // The paid trigger entry is a historical snapshot: its own logical round was still pending and
    // says "1 spin". Show the completed round's later cursor/totals alongside it when the recorder
    // still has that later screen, so a paid trigger never looks like a one-spin round.
    const selectedRoundLatest = selectedSpin?.logicalRound?.roundId === undefined
        ? selectedSpin
        : loadedSpins
            .filter(entry => entry.sessionId === selectedSpin.sessionId && entry.logicalRound?.roundId === selectedSpin.logicalRound?.roundId)
            .reduce<StudioRuntimeSessionView | undefined>((latest, entry) =>
                latest === undefined || (entry.logicalRound?.cursor ?? 0) > (latest.logicalRound?.cursor ?? 0) ? entry : latest, undefined);
    const selectedRoundSpins = selectedSpin?.logicalRound?.roundId === undefined
        ? []
        : loadedSpins
            .filter(entry => entry.sessionId === selectedSpin.sessionId && entry.logicalRound?.roundId === selectedSpin.logicalRound?.roundId)
            .sort((left, right) => (left.studioRound ?? 0) - (right.studioRound ?? 0));
    const selectedRoundPosition = selectedRoundSpins.findIndex((entry) =>
        entry.sessionId === selectedSpin?.sessionId &&
        (entry.studioRound ?? entry.studioRequestId) === (selectedSpin?.studioRound ?? selectedSpin?.studioRequestId));
    // The selected trigger's own logical round snapshot still says "1 spin" at that screen. Use the
    // completed last screen's cursor for the paid-round total, while the position comes from the
    // round-filtered entries above.
    const selectedRoundScreenTotal = selectedRoundLatest?.logicalRound?.mathematicalCursor ?? selectedRoundSpins.length;

    const markLoaded = useCallback((method: FindMethod, resultReady: boolean): void => {
        setLoadedForMethod(method);
        setJobLoaded(resultReady);
    }, []);

    function inspectSpin(entry: StudioRuntimeSessionView): void {
        setSelectedSpin(entry);
        setRecordedReplayError(undefined);
        setPendingRecordedReplay(undefined);
        markLoaded("spin", false);
    }

    // A recorded screen carries its own audit descriptor and the public session snapshots captured with
    // it. Merge the snapshots into the descriptor before loading so the comparison can verify state, and
    // so a completed last screen can replay the whole paid round rather than looking like a lone step.
    function openRecordedRound(entry: StudioRuntimeSessionView, paidEntry?: StudioRuntimeSessionView, reproduceAfterLoad = false): void {
        const debug = entry.debug;
        if (debug?.recording === undefined) return;
        // A completed last screen's audit covers the whole paid round, but its own stateBefore is the
        // state before that last free spin. Use the paid trigger's stateBefore for a whole-round replay;
        // the completed last screen's stateAfter is the round's final state.
        const stateBefore = paidEntry?.debug?.stateBefore ?? debug.stateBefore;
        const stateAfter = debug.stateAfter ?? paidEntry?.debug?.stateAfter;
        // The loaded card is a whole-round audit, but the selectable screen should be the paid trigger,
        // not the last free spin. Keeping the trigger selected makes the context consistent if the
        // author switches back to the spin inspector.
        setSelectedSpin(paidEntry ?? entry);
        setRecordedReplayError(undefined);
        setPendingRecordedReplay(`${entry.sessionId}:${entry.studioRound ?? entry.studioRequestId}`);
        setAutoReplayRequested(reproduceAfterLoad);
        markLoaded("spin", false);
        onLoadExpectedFromPaste(JSON.stringify({
            ...debug.recording,
            ...(stateBefore !== undefined ? {stateBefore} : {}),
            ...(stateAfter !== undefined ? {stateAfter} : {}),
        }), "session-spin");
    }

    // Keep a failed recorded-round load in the Played rounds context that produced it. Switching to the
    // Saved round tab before the descriptor validates made a normal "this saved design changed" outcome
    // look like an unexplained tab jump. A successful load still moves to Saved round, where the
    // comparison and Reproduce actions live.
    useEffect(() => {
        if (pendingRecordedReplay === undefined) return;
        if (expected.status === "empty" || expected.status === "loading") return;
        setPendingRecordedReplay(undefined);
        if (expected.status === "loaded") {
            setFindMethod("artifact");
            markLoaded("artifact", false);
        } else if (expected.status === "error") {
            setAutoReplayRequested(false);
            setRecordedReplayError(expected.message);
        }
    }, [expected, markLoaded, pendingRecordedReplay]);

    function isSelectedSpin(entry: StudioRuntimeSessionView): boolean {
        return (
            selectedSpin?.sessionId === entry.sessionId &&
            (selectedSpin.studioRound ?? selectedSpin.studioRequestId) === (entry.studioRound ?? entry.studioRequestId)
        );
    }

    // Gated on `jobLoaded` (not just `progress !== undefined`) so a prior target's still-active or
    // terminal job is never presented as the currently loaded target's state -- see `jobLoaded`'s own
    // doc comment above.
    const active = jobLoaded && progress !== undefined && (progress.status === "queued" || progress.status === "running" || progress.status === "cancelling");
    const terminal = jobLoaded && progress !== undefined && !active;

    // Resets every per-source selection, plus the source-agnostic "expected artifact" the parent
    // owns, so a source switch can never leave a stale loaded card, in-flight reproduction, or result
    // behind under the newly-selected source.
    function switchSource(next: FindMethod): void {
        setFindMethod(next);
        setRecordedReplayError(undefined);
        setPendingRecordedReplay(undefined);
        setLoadedForMethod(undefined);
        setJobLoaded(false);
        setPending(undefined);
        setArtifactText("");
        setSelectedSpin(undefined);
        setSelectedSimEntry(undefined);
        setSimRound(1);
        setSpinSessionFilter("all");
        setWinsOnly(false);
        onClearExpected();
    }

    // `resultReady` distinguishes "just configured/validated, nothing reproduced yet" (false --
    // Recreate from seed/Recent Simulation loading a target, Replay record validating) from "already has
    // a concrete result to show" (true -- only the Recent Replays "Inspect" shortcut, which loads a
    // completed result directly with no reproduce step at all). It doubles as the initial value of
    // `jobLoaded`: false correctly means this fresh target has no job of its own yet (any progress/
    // result still showing belongs to whatever was loaded before), true means the job now backing
    // `progress`/`result` genuinely is this target's.
    function loadTarget(round: number, seed: string | undefined, modeName?: string): void {
        setPending({round, seed, modeName});
        markLoaded(findMethod, false);
    }

    // The Load control is the explicit public transition from an editable
    // replay target to its review/run state. Keep the form submit path for
    // keyboard users, but give its rendered button the same direct owner so
    // a real pointer activation never has to submit the surrounding form.
    function loadSeedRound(values: FindFormValues = form.getValues()): void {
        loadTarget(values.round, values.seed.trim() || undefined, selectedMode ?? undefined);
    }

    const isCurrentSourceLoaded = findMethod === loadedForMethod;
    // Recreate from seed / Recent Simulation share one "loaded target" shape: the round/seed the user
    // configured, or -- reached via Recent Replays' "Inspect" shortcut, which loads a result directly
    // without going through Load -- the round/seed of the result itself.
    const target = pending ?? (result ? {round: result.round, seed: result.seed ?? undefined, modeName: result.modeName} : undefined);

    // Only a "Replay record" record (pasted or picked from Recent Replays) carries known
    // seed/provenance to check up front — Recreate from seed/Recent Simulation are fresh attempts that never
    // claim to reproduce one *specific* prior result, and Session Spin has nothing to reproduce at all.
    const artifactReproducibility =
        expected.status === "loaded"
            ? describeReplayReproducibility(expected, currentGame)
            : undefined;

    // The round/seed/mode to reproduce, shared across every non-spin source once its own load step has
    // produced one -- undefined until then, which is what gates the shared action bar/result view
    // below (Session Spin never has one at all: there's nothing to reproduce).
    let reproduceTarget: ReplayLoadTarget | undefined;
    if (findMethod === "artifact") {
        reproduceTarget = expected.status === "loaded" ? {round: expected.round, seed: expected.seed, modeName: expected.modeName} : undefined;
    } else if (findMethod === "seedRound" || findMethod === "simulation") {
        reproduceTarget = target ? {round: target.round, seed: target.seed, modeName: target.modeName} : undefined;
    }
    const reproduceDisabled = (findMethod === "artifact" && artifactReproducibility?.status === "blocked") ||
        (findMethod === "simulation" && (selectedSimEntry === undefined || simulationUnavailableReason !== undefined));
    // "Reproduce whole round" is one author action: after the recorded descriptor validates, run the
    // same Reproduce request the shared action bar would run. A failed load never auto-runs.
    useEffect(() => {
        if (!autoReplayRequested || expected.status !== "loaded" || findMethod !== "artifact" || reproduceTarget === undefined) return;
        setAutoReplayRequested(false);
        if (reproduceDisabled) return;
        onRun(
            reproduceTarget.round,
            reproduceTarget.seed,
            undefined,
            true,
            reproduceTarget.modeName,
            expected.outcomeSource,
            expected.recording,
        );
        setJobLoaded(true);
    }, [autoReplayRequested, expected, findMethod, onRun, reproduceDisabled, reproduceTarget]);
    // What the run result's own "Reproducibility" row (below) reports -- only "Replay record" ever
    // has a known prior result loaded to actually compare a fresh run against (`comparison`, built from
    // `expected`); Recreate from seed/Recent Simulation are always a fresh forward replay with nothing to
    // compare, so their honest status is "not verified", never a guessed match/mismatch.
    let runReproducibilityLabel = "Not verified -- a fresh forward replay with no prior recorded result to compare against.";
    if (result?.auditStatus === "verified") runReproducibilityLabel = result.auditCompletion === "completed"
        ? "Audit verified -- the recorded operation reproduced. Optional evidence such as a session snapshot or RNG/reel-stop trace may be missing; the comparison lists what was actually checked."
        : `Executable prefix verified -- logical operation remains ${result.auditCompletion ?? "incomplete"}.`;
    else if (result?.auditStatus === "seed-forward" || result?.auditStatus === "legacy-best-effort") {
        runReproducibilityLabel = "Seed-forward replay -- the draw sequence is reproduced, but complete executable audit evidence is unavailable.";
    } else if (findMethod === "artifact" && comparison) runReproducibilityLabel = COMPARISON_STATUS_LABEL[comparison.status];
    // Export is an action, not a page: always visible (disabled until there's something to export)
    // rather than gated behind navigating anywhere. Ready exactly once the *currently loaded* source
    // has something to export -- `isCurrentSourceLoaded` keeps this from staying enabled off a stale
    // spin/result left over from a source that's no longer selected.
    const exportReady =
        (findMethod === "spin" && isCurrentSourceLoaded && selectedSpin !== undefined) ||
        (findMethod !== "spin" && isCurrentSourceLoaded && jobLoaded && result !== undefined);

    // The Loaded replay card's single source of truth for source/identities/seed/version-hash/
    // timestamp/completeness/capabilities (requirement: every loaded replay is judged the same way,
    // regardless of source) -- undefined whenever nothing is actually loaded for the currently-selected
    // source, in which case SOURCE_EMPTY_PROMPT below covers it instead.
    let loadedReplayCard: LoadedReplayCardView | undefined;
    if (isCurrentSourceLoaded) {
        // Only a *finished* job's own result counts as "loaded" here -- a still-active (queued/running)
        // job belongs to the progress bar below, not to a card claiming a result is ready to inspect.
        const finishedResult = jobLoaded && !active ? result : undefined;
        if (findMethod === "spin" && selectedSpin) {
            loadedReplayCard = describeLoadedReplay({source: "spin", spin: selectedSpin, canExport: exportReady});
        } else if (findMethod === "artifact" && expected.status === "loaded") {
            loadedReplayCard = describeLoadedReplay({
                source: "artifact",
                expected,
                reproducibility: artifactReproducibility,
                result: finishedResult,
                comparison,
                canExport: exportReady,
            });
        } else if ((findMethod === "seedRound" || findMethod === "simulation") && target) {
            loadedReplayCard = describeLoadedReplay({source: findMethod, target, currentGame, result: finishedResult, canExport: exportReady});
        }
    }

    const expectedWholeRound = expected.status === "loaded" ? expected.recording?.logicalRound : undefined;
    const expectedIsMultiScreenRound = (expectedWholeRound?.cursor ?? 0) > 1;
    const resultWholeRound = result?.logicalRound;
    const resultIsMultiScreenRound = (resultWholeRound?.cursor ?? 0) > 1;

    return (
        <div data-pokie-replay-project-paytable={projectPaytable === undefined ? "unavailable" : `available:${Object.keys(projectPaytable).length}`}>
            <Text size="sm" c="dimmed" mb="sm">
                Load a seed, recorded round, played spin or simulation to inspect its grid, wins and export.
            </Text>
            <AdvancedDisclosure label="how replay and reproducibility work">
                <Text size="sm" c="dimmed" mb="xs">
                    Replay plays a fresh session forward from round 1 using the same seed, and matches exactly for
                    deterministic games. A game whose logic doesn&apos;t depend solely on the seed (for example, one
                    that reads external state) may not reproduce the original round.
                </Text>
                <Text size="sm" c="dimmed">
                    To inspect a spin you just played, choose Played rounds and select it from the list. Once loaded,
                    its grid, wins, paylines, paytable and export download are available below.
                </Text>
            </AdvancedDisclosure>
            {savedExactMathStale && (
                <Alert color="yellow" variant="light" title="The saved design changed after its exact outcome table was generated" mb="md">
                    <Text size="sm">
                        A round recorded before that change may not reproduce against the current design. Save the exact
                        outcome table again on Overview, or record a new round against the current design. Inspection of
                        recorded rounds below still works.
                    </Text>
                </Alert>
            )}

            <SegmentedControl
                value={findMethod}
                onChange={(value) => switchSource(value as FindMethod)}
                // Four source labels exceed a phone's width. Mobile Chromium
                // then enlarges and pans the layout viewport, leaving even the
                // fixed navigation drawer outside the visible viewport.
                orientation={isPhoneWidth ? "vertical" : "horizontal"}
                fullWidth={isPhoneWidth}
                data={[
                    {label: "Replay from seed", value: "seedRound"},
                    {label: "Saved round", value: "artifact"},
                    {label: "Played rounds", value: "spin"},
                    {label: "Simulation", value: "simulation"},
                ]}
                mb="md"
                aria-label="Find method"
            />

            {findMethod === "seedRound" && (
                <form data-pokie-lifecycle-form="replay" onSubmit={form.onSubmit(loadSeedRound)}>
                    <QuickActions>
                        {/* Confirmed against StudioReplayExecutionService.run(): Reproduce below creates a brand-new
                            game session (game.createSession()) and plays it forward through round 1, 2, ... up to
                            this number -- it never seeks into or looks up an existing session's history, so the
                            label/description here say so plainly rather than reading like a round lookup. */}
                        <NumberInput
                            id="replay-target-round"
                            label="Target round number in a new replay session"
                            description="Reproducing plays a brand-new session forward from round 1 up to this round -- it doesn't look up an existing recorded round."
                            min={1}
                            step={1}
                            required
                            data-pokie-lifecycle-field="replay-round"
                            {...form.getInputProps("round")}
                            key={form.key("round")}
                        />
                        <TextInput label="Seed (optional)" {...form.getInputProps("seed")} key={form.key("seed")} />
                        <Button
                            id="replay-load"
                            type="button"
                            // Commit only after the captured pointer has
                            // completed. Updating on mouse-down can replace
                            // Load with Run beneath that same pointer, whose
                            // release would invoke Run and skip review.
                            onClick={() => loadSeedRound()}
                            data-pokie-lifecycle="precondition"
                            data-pokie-lifecycle-operation="replay-target"
                        >
                            Use these settings
                        </Button>
                    </QuickActions>
                    {availableModes !== undefined && availableModes.length > 0 && (
                        <Select
                            label="Outcome table mode"
                            description="Which real mode of this outcome table this reproduction draws against."
                            data={availableModes}
                            value={selectedMode}
                            onChange={setSelectedMode}
                            allowDeselect={false}
                            mt="sm"
                            style={{maxWidth: 320}}
                        />
                    )}
                </form>
            )}

            {findMethod === "artifact" && (
                <div data-pokie-lifecycle-form="replay-artifact">
                    <Textarea
                        id="replay-artifact-json"
                        data-pokie-lifecycle-field="replay-artifact-json"
                        label="Paste a saved round record (exported as JSON)"
                        minRows={6}
                        autosize
                        maxRows={16}
                        value={artifactText}
                        onChange={(event) => setArtifactText(event.currentTarget.value)}
                        mb="sm"
                    />
                    <QuickActions>
                        <Button
                            id="replay-artifact-load"
                            data-pokie-lifecycle="operation"
                            data-pokie-lifecycle-operation="replay-artifact"
                            data-pokie-transaction-state="editable-submission"
                            disabled={artifactText.trim() === ""}
                            onClick={() => {
                                onLoadExpectedFromPaste(artifactText);
                                markLoaded("artifact", false);
                            }}
                        >
                            Validate &amp; load
                        </Button>
                    </QuickActions>

                    <PageSection legend="Or pick from recent replays to reproduce & compare">
                        <QuickActions>
                            <Button variant="default" size="xs" onClick={onRefreshList}>
                                Refresh
                            </Button>
                        </QuickActions>
                        {listError && <ErrorState message={describeReplayActionError("The replay list", listError)} />}
                        {listView.status === "empty" && <EmptyState message="No replays run yet." />}
                        {listView.status === "loaded" && (
                            <>
                                <BoundedListPager
                                    itemLabel="replays"
                                    itemCount={replayListEntries.length}
                                    page={replayListPage}
                                    pageSize={REPLAY_LIST_PAGE_SIZE}
                                    onPageChange={setReplayListPage}
                                />
                                <List listStyleType="none" spacing={4}>
                                    {visibleReplayListEntries.map((entry) =>
                                        isReplayListEntryReproducible(entry) ? (
                                            <List.Item key={entry.id}>
                                                <Anchor
                                                    component="button"
                                                    type="button"
                                                    onClick={() => {
                                                        onCompareStored(entry.id);
                                                        markLoaded("artifact", false);
                                                    }}
                                                    style={{overflowWrap: "anywhere", whiteSpace: "normal", textAlign: "left"}}
                                                >
                                                    {describeReplayEntryLabel(entry)}
                                                </Anchor>
                                            </List.Item>
                                        ) : (
                                            <List.Item key={entry.id}>
                                                <Text size="sm" c="dimmed" style={{overflowWrap: "anywhere"}}>
                                                    {describeReplayEntryLabel(entry)} (seed replay unavailable —
                                                no recorded seed; open the entry to inspect the recorded result)
                                                </Text>
                                            </List.Item>
                                        ),
                                    )}
                                </List>
                            </>
                        )}
                    </PageSection>
                </div>
            )}

            {findMethod === "spin" && (
                <div ref={spinListRef} data-pokie-spin-list tabIndex={-1}>
                    <QuickActions>
                        <Button variant="default" size="xs" onClick={onRefreshRecentSpins}>
                            Refresh
                        </Button>
                    </QuickActions>
                    {recentSpins.status === "loading" && recentSpinsError === undefined && <LoadingState label="Loading recent spins…" />}
                    {recentSpinsError && <ErrorState message={describeReplayActionError("The spin list", recentSpinsError)} />}
                    {recentSpins.status === "empty" && (
                        <EmptyState message="No spins recorded yet in this Studio session — play a paid round in the Play tab first." />
                    )}
                    {recentSpins.status === "loaded" && (
                        <div>
                            {/* Distinct session ids in first-seen order -- recentSpins.entries is already
                                newest-first, so this naturally lists the most recently active session first
                                too. Rendered even with a single session so the control never disappears out
                                from under an already-picked filter value (see the reset effect above). */}
                            <SegmentedControl
                                value={spinSessionFilter}
                                onChange={setSpinSessionFilter}
                                data={[
                                    {label: "All sessions", value: "all"},
                                    ...spinSessionIds.map((sessionId) => ({
                                        // The inspector's Loaded replay card is the one persistent
                                        // place that exposes the full session UUID. Repeating it in a
                                        // filter and every round row made the actual round/scenario
                                        // information hard to scan.
                                        label: describeSpinSession(sessionId),
                                        value: sessionId,
                                    })),
                                ]}
                                mb="sm"
                                aria-label="Filter by session"
                            />
                            {(() => {
                                let emptyMessage = "No spins recorded for the selected session.";
                                if (winsOnly) {
                                    emptyMessage = "No winning spins match these filters. Clear “Only winning spins” to see every recorded spin.";
                                } else if (hideFailedScenarioSearches) {
                                    emptyMessage = "Only failed scenario-search attempts are recorded for this session. Clear “Hide failed scenario-search spins” to inspect them.";
                                }
                                return filteredSpins.length === 0 ? (
                                    <EmptyState message={emptyMessage} />
                                ) : (
                                    <>
                                        <Text size="xs" c="dimmed" mb="xs">
                                            Each paid round is its own bordered group. A multi-spin round also shows a
                                            header with its spin count and round actions.
                                        </Text>
                                        <Group gap="md" mb="sm">
                                            <Checkbox
                                                size="xs"
                                                label="Only winning spins"
                                                checked={winsOnly}
                                                onChange={(event) => setWinsOnly(event.currentTarget.checked)}
                                            />
                                            <Checkbox
                                                size="xs"
                                                label="Show free-game steps"
                                                checked={showFreeGameSteps}
                                                onChange={(event) => setShowFreeGameSteps(event.currentTarget.checked)}
                                            />
                                            <Checkbox
                                                size="xs"
                                                label="Hide failed scenario-search spins"
                                                checked={hideFailedScenarioSearches}
                                                onChange={(event) => setHideFailedScenarioSearches(event.currentTarget.checked)}
                                                data-pokie-hide-scenario-searches="true"
                                            />
                                        </Group>
                                        {(() => {
                                            // Group by the round's own id, preserving the newest-first order. Two
                                            // rounds from different sessions can share nothing, so the session id
                                            // is part of the grouping key. Entries without a round id stay on their
                                            // own, which keeps the visual boundary truthful instead of merging rows
                                            // that merely happen to sit next to each other.
                                            const spinGroups: Array<{
                                                key: string;
                                                roundId?: string;
                                                entries: StudioRuntimeSessionView[];
                                            }> = [];
                                            const groupIndex = new Map<string, number>();
                                            for (const entry of filteredSpins) {
                                                const roundId = entry.logicalRound?.roundId;
                                                const key = roundId === undefined
                                                    ? `${entry.sessionId}:single:${entry.studioRound ?? entry.studioRequestId ?? "unknown"}`
                                                    : `${entry.sessionId}:${roundId}`;
                                                const existing = groupIndex.get(key);
                                                if (existing === undefined) {
                                                    groupIndex.set(key, spinGroups.length);
                                                    spinGroups.push({key, roundId, entries: [entry]});
                                                } else {
                                                    spinGroups[existing]!.entries.push(entry);
                                                }
                                            }
                                            return spinGroups.map((group) => {
                                                const {roundId} = group;
                                                // The list is newest-first. Work from the whole group rather than the
                                                // visible row: the paid trigger is its oldest stake-bearing screen, and
                                                // the last recorded screen carries the completed-round cursor/status.
                                                const roundEntries = group.entries;
                                                const groupLastEntry = roundEntries[0]!;
                                                const paidScreens = roundEntries.filter((candidate) => recordedSpinStake(candidate) > 0);
                                                const paidEntry = paidScreens.length === 0 ? undefined : paidScreens[paidScreens.length - 1];
                                                const paidRoundSpinCount = groupLastEntry.logicalRound?.mathematicalCursor ?? paidEntry?.logicalRound?.mathematicalCursor;
                                                const multiSpin = (paidRoundSpinCount ?? 0) > 1;
                                                // Hiding free-game steps must not hide the whole group: the paid trigger
                                                // remains, and the header still tells the reader how many screens the full
                                                // round contains.
                                                const visibleEntries = showFreeGameSteps
                                                    ? roundEntries
                                                    : roundEntries.filter((candidate) => recordedSpinStake(candidate) > 0);
                                                if (visibleEntries.length === 0) return null;
                                                return (
                                                    <div
                                                        key={group.key}
                                                        data-pokie-paid-round-group={group.key}
                                                        data-pokie-paid-round-group-kind={multiSpin ? "feature" : "single"}
                                                        style={multiSpin ? {
                                                            border: "1px solid var(--mantine-color-gray-3)",
                                                            borderRadius: "var(--mantine-radius-sm)",
                                                            background: "var(--mantine-color-gray-0)",
                                                            padding: "var(--mantine-spacing-xs)",
                                                            marginTop: "var(--mantine-spacing-xs)",
                                                        } : {
                                                            borderTop: "1px solid var(--mantine-color-gray-3)",
                                                            paddingTop: "var(--mantine-spacing-xs)",
                                                            marginTop: "var(--mantine-spacing-xs)",
                                                        }}
                                                    >
                                                        {multiSpin && (
                                                            <div data-pokie-paid-round-id={roundId} data-pokie-paid-round-spins={paidRoundSpinCount}>
                                                                <Group gap="xs" align="center">
                                                                    <Text size="xs" c="dimmed" fw={600}>
                                                                        Paid round · {paidRoundSpinCount === undefined ? "?" : formatCount(paidRoundSpinCount, "spin")}
                                                                    </Text>
                                                                    {paidEntry !== undefined && (
                                                                        <Button
                                                                            size="xs"
                                                                            variant="default"
                                                                            title="Open the paid trigger and step through every recorded screen in this paid round."
                                                                            onClick={() => inspectSpin(paidEntry)}
                                                                        >
                                                                            Open spin inspector
                                                                        </Button>
                                                                    )}
                                                                    {groupLastEntry.logicalRound?.status === "completed" && (groupLastEntry.logicalRound?.cursor ?? 0) > 1 && groupLastEntry.debug?.recording !== undefined && (
                                                                        <Button
                                                                            size="xs"
                                                                            variant="subtle"
                                                                            title="Load the complete recorded paid round and reproduce it for audit. The job counts paid rounds, not individual screens."
                                                                            onClick={() => openRecordedRound(groupLastEntry, paidEntry, true)}
                                                                        >
                                                                            Reproduce whole round
                                                                        </Button>
                                                                    )}
                                                                </Group>
                                                                {paidEntry !== undefined && (
                                                                    <Text size="xs" c="dimmed" mt={4}>
                                                                        {describeSpinSession(paidEntry.sessionId)} · {paidEntry.studioRecordedAt ? new Date(paidEntry.studioRecordedAt).toLocaleString() : "time unavailable"}
                                                                    </Text>
                                                                )}
                                                                <Text size="xs" c="dimmed" mt={4}>
                                                                    This paid round contains extra screens with stake 0, such as free-game steps or cascades.
                                                                    Open spin inspector starts at the paid trigger and lets you step through all recorded
                                                                    screens. Reproduce whole round loads the complete recorded round and runs its audit
                                                                    reproduction; the job reports paid rounds, not individual screens.
                                                                </Text>
                                                            </div>
                                                        )}
                                                        {visibleEntries.map((entry) => (
                                                            // `studioRound` (this session's own stable spin index) keeps the
                                                            // key stable across refreshes. A duplicate (sessionId,
                                                            // studioRequestId) pair is deduplicated by StudioRoundRecorder.record
                                                            // before it reaches this list.
                                                            <div key={`${entry.sessionId}-${entry.studioRound ?? entry.studioRequestId ?? "unknown"}`} style={{marginTop: 4}}>
                                                                <Anchor
                                                                    component="button"
                                                                    type="button"
                                                                    onClick={() => inspectSpin(entry)}
                                                                    aria-current={isSelectedSpin(entry) ? "true" : undefined}
                                                                    data-pokie-recorded-spin-round-id={roundId}
                                                                    data-pokie-recorded-spin-stake={recordedSpinStake(entry)}
                                                                    style={{
                                                                        overflowWrap: "anywhere",
                                                                        whiteSpace: "normal",
                                                                        textAlign: "left",
                                                                        fontWeight: isSelectedSpin(entry) ? 700 : undefined,
                                                                    }}
                                                                >
                                                                    {describeSpinSession(entry.sessionId)} — Spin {entry.studioRound ?? "?"} — {describeStudioRoundOperation(entry.studioOperation ?? "spin")} —
                                                                win {(entry.win ?? 0).toFixed(2)} — {entry.studioRecordedAt ? new Date(entry.studioRecordedAt).toLocaleString() : "time unavailable"}
                                                                    {isSelectedSpin(entry) && (
                                                                        <Badge size="xs" variant="light" ml={6}>
                                                                        Selected
                                                                        </Badge>
                                                                    )}
                                                                </Anchor>
                                                            </div>
                                                        ))}
                                                    </div>
                                                );
                                            });
                                        })()}
                                    </>
                                );
                            })()}
                        </div>
                    )}
                </div>
            )}

            {findMethod === "simulation" && (
                <div>
                    <QuickActions>
                        <Button variant="default" size="xs" onClick={onRefreshRecentRuns}>
                            Refresh
                        </Button>
                    </QuickActions>
                    {recentRunsError && <ErrorState message={describeReplayActionError("The simulation list", recentRunsError)} />}
                    {recentRuns.status === "empty" && <EmptyState message="No completed simulations yet." />}
                    {recentRuns.status === "loaded" && (
                        <List listStyleType="none" spacing={4} mb="sm">
                            {recentRuns.entries.map((entry) => (
                                <List.Item key={entry.id}>
                                    <Anchor
                                        component="button"
                                        type="button"
                                        onClick={() => {
                                            setLoadedForMethod(undefined);
                                            setJobLoaded(false);
                                            setPending(undefined);
                                            setSelectedSimEntry(entry);
                                            setSelectedSimulationMode(undefined);
                                            setSimRound(1);
                                        }}
                                        style={{overflowWrap: "anywhere", whiteSpace: "normal", textAlign: "left"}}
                                    >
                                        {entry.game.id} v{entry.game.version} — seed {entry.seed ?? "(none)"}, {entry.actualRounds ?? "per-mode"} {entry.sampling ? `paid rounds, ${entry.sampling.acceptedSubrounds} spins` : "paid rounds"}
                                        {entry.modeName ? `, mode ${entry.modeName}` : ""}, {new Date(entry.startedAt).toLocaleString()}
                                    </Anchor>
                                </List.Item>
                            ))}
                        </List>
                    )}
                    {selectedSimEntry && (
                        <div>
                            {simulationUnavailableReason && <Alert color="yellow" title="Simulation replay unavailable" mb="sm">{simulationUnavailableReason}</Alert>}
                            <QuickActions>
                                <NumberInput
                                    label={selectedSimEntry.sampling ? "Play" : "Paid round"}
                                    min={1}
                                    max={simulationRoundLimit}
                                    step={1}
                                    value={simRound}
                                    onChange={(value) => {
                                        setLoadedForMethod(undefined);
                                        setJobLoaded(false);
                                        setSimRound(typeof value === "number" ? value : 1);
                                    }}
                                />
                                {/* A bundle needs a concrete mode; single-mode runs retain their recorded selection. */}
                                {selectedSimEntry.modes && <Select label="Simulation bet mode" data={Object.keys(selectedSimEntry.modes)} value={selectedSimulationMode ?? null} onChange={value => {
                                    setLoadedForMethod(undefined);
                                    setJobLoaded(false);
                                    setSelectedSimulationMode(value ?? undefined);
                                }} allowDeselect={false} />}
                                <Button disabled={simulationUnavailableReason !== undefined} onClick={() => loadTarget(simRound, selectedSimEntry.seed, selectedSimEntry.modes ? selectedSimulationMode : selectedSimEntry.modeName)}>Use these settings</Button>
                            </QuickActions>
                        </div>
                    )}
                </div>
            )}

            {isCurrentSourceLoaded ? (
                <div>
                    {loadedReplayCard &&
                        (() => {
                            const card: LoadedReplayCardView = loadedReplayCard;
                            return (
                                <PageSection legend="Loaded replay">
                                    <Text size="sm"><strong>Source:</strong> {card.source}</Text>
                                    <Text size="sm"><strong>Seed:</strong> {card.seed}</Text>
                                    <Text size="sm"><strong>Recorded:</strong> {card.timestamp}</Text>
                                    <Text size="sm" mt={4}>
                                        <strong>Inspect:</strong>{" "}
                                        <Badge size="xs" variant="light" color={CAPABILITY_STATUS_COLOR[card.capabilities.inspectable.status]}>
                                            {capabilityStatusLabel("inspectable", card.capabilities.inspectable.status)}
                                        </Badge>{" "}
                                        {card.capabilities.inspectable.reason}
                                    </Text>
                                    <details>
                                        <summary>Show audit details (identity, version, completeness, replay capabilities)</summary>
                                        <Table withRowBorders={false} mt="sm">
                                            <Table.Tbody>
                                                <Table.Tr>
                                                    <Table.Th>Identities</Table.Th>
                                                    <Table.Td style={{overflowWrap: "anywhere"}}>{card.identities}</Table.Td>
                                                </Table.Tr>
                                                <Table.Tr>
                                                    <Table.Th>Version / hash</Table.Th>
                                                    <Table.Td style={{overflowWrap: "anywhere"}}>{card.versionHash}</Table.Td>
                                                </Table.Tr>
                                                <Table.Tr>
                                                    <Table.Th>Completeness</Table.Th>
                                                    <Table.Td>{card.completeness}</Table.Td>
                                                </Table.Tr>
                                                {CAPABILITY_ROWS.map(({key, label}) => (
                                                    <Table.Tr key={key}>
                                                        <Table.Th>{label}</Table.Th>
                                                        <Table.Td>
                                                            <Badge size="xs" variant="light" color={CAPABILITY_STATUS_COLOR[card.capabilities[key].status]} mr={6}>
                                                                {capabilityStatusLabel(key, card.capabilities[key].status)}
                                                            </Badge>
                                                            {card.capabilities[key].reason}
                                                        </Table.Td>
                                                    </Table.Tr>
                                                ))}
                                            </Table.Tbody>
                                        </Table>
                                    </details>
                                </PageSection>
                            );
                        })()}

                    {findMethod === "spin" && selectedSpin && (
                        <div ref={spinInspectorRef} data-pokie-spin-inspector tabIndex={-1}>
                            <PageSection legend="Spin inspector">
                                <Group gap="xs" mb={4}>
                                    <Badge variant="light">Selected</Badge>
                                    <Text size="sm" fw={600}>
                                        Spin {selectedSpin.studioRound ?? selectedSpinIndex + 1}
                                    </Text>
                                </Group>
                                <Text size="xs" c="dimmed" mb="xs">
                                    {selectedRoundSpins.length > 0
                                        ? `Screen ${Math.max(1, selectedRoundPosition + 1)} of ${selectedRoundScreenTotal} in this paid round.`
                                        : `List position ${selectedSpinIndex + 1} of ${selectedSessionSpins.length}.`}
                                    {selectedRoundSpins.length > 0 && selectedRoundScreenTotal !== selectedSessionSpins.length
                                        ? ` Session position ${selectedSpinIndex + 1} of ${selectedSessionSpins.length}.`
                                        : ""}
                                </Text>
                                <Text size="xs" c="dimmed" mb="xs">
                                    Each recorded entry is one spin/screen. A paid round can contain several spins when free games retrigger.
                                </Text>
                                <QuickActions>
                                    <Button
                                        variant="subtle"
                                        size="xs"
                                        onClick={() => {
                                            spinListRef.current?.scrollIntoView({behavior: "smooth", block: "start"});
                                            spinListRef.current?.focus?.();
                                        }}
                                    >
                                        Back to played rounds
                                    </Button>
                                    <Button
                                        variant="default"
                                        size="xs"
                                        disabled={selectedSpinIndex <= 0}
                                        onClick={() => inspectSpin(selectedSessionSpins[selectedSpinIndex - 1]!)}
                                    >
                                        Previous
                                    </Button>
                                    <Button
                                        variant="default"
                                        size="xs"
                                        disabled={selectedSpinIndex < 0 || selectedSpinIndex >= selectedSessionSpins.length - 1}
                                        onClick={() => inspectSpin(selectedSessionSpins[selectedSpinIndex + 1]!)}
                                    >
                                        Next
                                    </Button>
                                </QuickActions>
                            </PageSection>
                            {!selectedSpinMatchesCurrentGame && (
                                <Alert color="yellow" variant="light" title="This spin belongs to a different game build" mb="sm">
                                    <Text size="sm">
                                        This spin belongs to {selectedSpin.game.name} v{selectedSpin.game.version}; the current saved design is{" "}
                                        {currentGame?.id} v{currentGame?.version}. Open the matching design/version to reproduce it,
                                        or record a new round against the current design. Inspection below still works.
                                    </Text>
                                </Alert>
                            )}
                            {selectedSpin.debug?.recording && recordedSpinStake(selectedSpin) > 0 && (
                                <div>
                                    <Button
                                        variant="default"
                                        disabled={!selectedSpinMatchesCurrentGame}
                                        onClick={() => openRecordedRound(selectedSpin, undefined, true)}
                                    >
                                        {selectedSpin.logicalRound?.status === "completed" ? "Reproduce whole round" : "Reproduce paid trigger"}
                                    </Button>
                                    {savedExactMathStale && (
                                        <Text size="xs" c="dimmed" mt={4} data-pokie-recorded-replay-stale-note="true">
                                            The saved design changed after its exact table was generated. Inspection still
                                            works; reproduction may refuse this recorded round against the current design.
                                        </Text>
                                    )}
                                    {recordedReplayError !== undefined && (
                                        <Alert color="red" variant="light" title="Could not load this recorded round" mt="sm" data-pokie-recorded-replay-error="true">
                                            <Text size="sm">{recordedReplayError}</Text>
                                            <Button
                                                variant="default"
                                                size="xs"
                                                mt="xs"
                                                onClick={() => {
                                                    setFindMethod("artifact");
                                                    markLoaded("artifact", false);
                                                }}
                                            >
                                                Open Saved round details
                                            </Button>
                                        </Alert>
                                    )}
                                </div>
                            )}
                            {selectedSpin.debug?.recording && recordedSpinStake(selectedSpin) === 0 && (
                                <Text size="sm" c="dimmed">
                                    {selectedSpin.logicalRound?.status === "completed"
                                        ? "This is a free-game step with stake 0. Use “Open spin inspector” on the paid-round header to start at the trigger and step through every screen, or “Reproduce whole round” to run the complete recorded round for audit."
                                        : "This is a free-game step. Use “Open spin inspector” for the trigger; the completed round becomes available after the feature ends."}
                                </Text>
                            )}
                            {/* The Loaded replay card's Reproducible row above already says there's nothing to reproduce;
                                its Identities/Timestamp rows already name the session/round/request/recorded-at/source/mode. */}
                            {selectedSpin.debug?.artifact ? (
                                // A complete RoundRecord was captured for this exact spin (see
                                // StudioPlayService.buildSessionView) -- the same
                                // inspector Replay record/Recreate from seed/Recent Simulation results already use,
                                // so a recorded spin is inspected the identical way rather than through a bespoke
                                // raw-JSON view. `credits` is passed through separately since it's a wallet/session
                                // concept RoundRecord itself never carries.
                                <div>
                                    {selectedSpin.logicalRound && (
                                        <PageSection legend="Paid-round context">
                                            <Table withRowBorders={false} mb="xs" aria-label="Paid-round context">
                                                <Table.Tbody>
                                                    <Table.Tr><Table.Th>Round id</Table.Th><Table.Td style={{overflowWrap: "anywhere"}}>{selectedSpin.logicalRound.roundId}</Table.Td></Table.Tr>
                                                    <Table.Tr><Table.Th>Status at this screen</Table.Th><Table.Td>{describeStatusAtScreen(selectedSpin.logicalRound.status)}</Table.Td></Table.Tr>
                                                    <Table.Tr><Table.Th>Spins / screens at this step</Table.Th><Table.Td>{selectedSpin.logicalRound.mathematicalCursor} / {selectedSpin.logicalRound.cursor}</Table.Td></Table.Tr>
                                                    <Table.Tr><Table.Th>Total stake</Table.Th><Table.Td>{selectedSpin.logicalRound.totalStake.toFixed(2)}</Table.Td></Table.Tr>
                                                    <Table.Tr><Table.Th>Total payout</Table.Th><Table.Td>{selectedSpin.logicalRound.totalPayout.toFixed(2)}</Table.Td></Table.Tr>
                                                </Table.Tbody>
                                            </Table>
                                            {selectedRoundLatest !== undefined && selectedRoundLatest !== selectedSpin && (
                                                <Table withRowBorders={false} mb="xs" aria-label="Completed paid-round context">
                                                    <Table.Tbody>
                                                        <Table.Tr><Table.Th>Completed paid round</Table.Th><Table.Td>{selectedRoundLatest.logicalRound?.mathematicalCursor} spins / {selectedRoundLatest.logicalRound?.cursor} screens</Table.Td></Table.Tr>
                                                        <Table.Tr><Table.Th>Completed total stake</Table.Th><Table.Td>{selectedRoundLatest.logicalRound?.totalStake.toFixed(2) ?? "—"}</Table.Td></Table.Tr>
                                                        <Table.Tr><Table.Th>Completed total payout</Table.Th><Table.Td>{selectedRoundLatest.logicalRound?.totalPayout.toFixed(2) ?? "—"}</Table.Td></Table.Tr>
                                                    </Table.Tbody>
                                                </Table>
                                            )}
                                            <Text size="xs" c="dimmed">
                                                This entry is one spin/screen of that paid round. A free-game spin has stake 0; the paid-round total stake is shown here.
                                                {selectedRoundLatest !== undefined && selectedRoundLatest !== selectedSpin ? " The completed rows show what the round eventually became." : ""}
                                            </Text>
                                        </PageSection>
                                    )}
                                    {(selectedSpin.studioSource || selectedSpin.studioOperation) && (
                                        // RoundRecordInspector below shows the artifact's own provenance, but
                                        // never which Studio tab/action recorded it -- an artifact-backed round
                                        // found via Play tab's Find any win/Find symbol win/Find free games would
                                        // otherwise show no visible trace of that at all.
                                        <Table withRowBorders={false} mb="sm">
                                            <Table.Tbody>
                                                {selectedSpin.studioSource && (
                                                    <Table.Tr>
                                                        <Table.Th>Source</Table.Th>
                                                        <Table.Td>{describeStudioRoundSource(selectedSpin.studioSource)}</Table.Td>
                                                    </Table.Tr>
                                                )}
                                                {selectedSpin.studioOperation && (
                                                    <Table.Tr>
                                                        <Table.Th>Operation</Table.Th>
                                                        <Table.Td>{describeStudioRoundOperation(selectedSpin.studioOperation)}</Table.Td>
                                                    </Table.Tr>
                                                )}
                                            </Table.Tbody>
                                        </Table>
                                    )}
                                    <RoundRecordInspector
                                        artifact={describeRoundRecord(selectedSpin.debug.artifact)}
                                        recordScope="step"
                                        stateBefore={selectedSpin.debug.stateBefore}
                                        stateAfter={selectedSpin.debug.stateAfter}
                                        credits={selectedSpin.credits}
                                        paytable={projectPaytable}
                                    />
                                </div>
                            ) : (
                                <div>
                                    {selectedSpin.debug?.artifactUnavailableReason && (
                                        <Alert
                                            color="yellow"
                                            variant="light"
                                            title={selectedSpin.debug.artifactUnavailableReason.startsWith("This screen is part of a completed paid round")
                                                ? "Round record is on the final screen"
                                                : "Spin record unavailable"}
                                            mb="sm"
                                        >
                                            <Text size="sm">{selectedSpin.debug.artifactUnavailableReason}</Text>
                                        </Alert>
                                    )}
                                    <Table withRowBorders={false} mb="sm">
                                        <Table.Tbody>
                                            <Table.Tr>
                                                <Table.Th>Game</Table.Th>
                                                <Table.Td style={{overflowWrap: "anywhere"}}>
                                                    {selectedSpin.game.name} (id: &quot;{selectedSpin.game.id}&quot;, v{selectedSpin.game.version})
                                                </Table.Td>
                                            </Table.Tr>
                                            {selectedSpin.studioRound !== undefined && (
                                                <Table.Tr>
                                                    <Table.Th>Spin</Table.Th>
                                                    <Table.Td>
                                                        {selectedSpin.studioRound} — this session&apos;s own spin count, not a global one.
                                                    </Table.Td>
                                                </Table.Tr>
                                            )}
                                            {selectedSpin.studioRequestId && (
                                                <Table.Tr>
                                                    <Table.Th>Request id</Table.Th>
                                                    <Table.Td style={{overflowWrap: "anywhere"}}>{selectedSpin.studioRequestId}</Table.Td>
                                                </Table.Tr>
                                            )}
                                            {selectedSpin.studioRecordedAt && (
                                                <Table.Tr>
                                                    <Table.Th>Recorded</Table.Th>
                                                    <Table.Td>{new Date(selectedSpin.studioRecordedAt).toLocaleString()}</Table.Td>
                                                </Table.Tr>
                                            )}
                                            {selectedSpin.studioSource && (
                                                <Table.Tr>
                                                    <Table.Th>Source</Table.Th>
                                                    <Table.Td>{describeStudioRoundSource(selectedSpin.studioSource)}</Table.Td>
                                                </Table.Tr>
                                            )}
                                            {selectedSpin.studioOperation && (
                                                <Table.Tr>
                                                    <Table.Th>Operation</Table.Th>
                                                    <Table.Td>{describeStudioRoundOperation(selectedSpin.studioOperation)}</Table.Td>
                                                </Table.Tr>
                                            )}
                                            {selectedSpin.studioModeName && (
                                                <Table.Tr>
                                                    <Table.Th>Outcome table mode</Table.Th>
                                                    <Table.Td style={{overflowWrap: "anywhere"}}>{selectedSpin.studioModeName}</Table.Td>
                                                </Table.Tr>
                                            )}
                                            <Table.Tr>
                                                <Table.Th>Bet</Table.Th>
                                                <Table.Td>{selectedSpin.bet ?? "—"}</Table.Td>
                                            </Table.Tr>
                                        </Table.Tbody>
                                    </Table>

                                    {selectedSpin.screen ? (
                                        <GameScreenView
                                            sequenceSelections={selectedSpin.sequenceSelections} sequenceStatistics={selectedSpin.sequenceStatistics}
                                            screen={describeRuntimeScreen(selectedSpin.screen) ?? []}
                                            credits={selectedSpin.credits}
                                            totalWin={selectedSpin.win}
                                            payoutMultiplier={
                                                selectedSpin.win !== undefined && selectedSpin.bet !== undefined && selectedSpin.bet !== 0
                                                    ? selectedSpin.win / selectedSpin.bet
                                                    : undefined
                                            }
                                        />
                                    ) : (
                                        <Text size="sm" c="dimmed">
                                            No screen available.
                                        </Text>
                                    )}

                                    <AdvancedDisclosure detail="technical data">
                                        {selectedSpin.debug?.debugData && (
                                            <div>
                                                <Group gap="xs" mb={4}>
                                                    <Text size="sm" fw={600}>
                                                        Debug data
                                                    </Text>
                                                    <Badge size="xs" variant="light">
                                                        game-provided, may include RNG/reel-stop data
                                                    </Badge>
                                                </Group>
                                                <CodeBlock>{JSON.stringify(selectedSpin.debug.debugData, null, 2)}</CodeBlock>
                                            </div>
                                        )}
                                        {(selectedSpin.debug?.stateBefore !== undefined || selectedSpin.debug?.stateAfter !== undefined) && (
                                            <div>
                                                {selectedSpin.debug?.stateBefore !== undefined && (
                                                    <div>
                                                        <Text size="sm" fw={600} mt="sm" mb={4}>
                                                            Raw state before
                                                        </Text>
                                                        <CodeBlock>{JSON.stringify(selectedSpin.debug.stateBefore, null, 2)}</CodeBlock>
                                                    </div>
                                                )}
                                                {selectedSpin.debug?.stateAfter !== undefined && (
                                                    <div>
                                                        <Text size="sm" fw={600} mt="sm" mb={4}>
                                                            Raw state after
                                                        </Text>
                                                        <CodeBlock>{JSON.stringify(selectedSpin.debug.stateAfter, null, 2)}</CodeBlock>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                        <Text size="sm" fw={600} mt="sm" mb={4}>
                                            Full session view
                                        </Text>
                                        <CodeBlock>{JSON.stringify(selectedSpin, null, 2)}</CodeBlock>
                                    </AdvancedDisclosure>
                                </div>
                            )}
                        </div>
                    )}

                    {findMethod === "artifact" && (
                        <div data-pokie-lifecycle-result="replay-artifact" data-pokie-lifecycle-result-control="replay-artifact-load" data-pokie-lifecycle-terminal={expected.status}
                            data-pokie-lifecycle-artifact-round={expected.status === "loaded" ? expected.round : undefined}
                            data-pokie-lifecycle-artifact-seed={expected.status === "loaded" ? expected.seed ?? "" : undefined}>
                            {expected.status === "loading" && <LoadingState label="Validating round record…" />}
                            {expected.status === "error" && <ErrorState message={expected.message} />}
                            {expected.status === "loaded" && (
                                <div>
                                    <Text size="sm" mb="xs">
                                        Replay session round {expected.round}, seed {expected.seed ?? "(none)"}.
                                    </Text>
                                    {expected.artifactWarnings.length > 0 && (
                                        <List size="sm" mb="sm">
                                            {expected.artifactWarnings.map((warning, index) => (
                                                <List.Item key={index}>{warning}</List.Item>
                                            ))}
                                        </List>
                                    )}
                                    {artifactReproducibility?.status === "bestEffort" && (
                                        <Alert color="blue" variant="light" title="Best effort only -- not verifiable" mb="sm">
                                            <Text size="sm">{artifactReproducibility.reason}</Text>
                                        </Alert>
                                    )}
                                    {artifactReproducibility?.status === "blocked" && (
                                        <Alert color="yellow" variant="light" title="Reproduce isn't reliable for this round" mb="sm">
                                            <Text size="sm">{artifactReproducibility.reason}</Text>
                                            <Text size="sm" mt={4}>
                                                {artifactReproducibility.remediation}
                                            </Text>
                                        </Alert>
                                    )}
                                    {/* The recorded round itself, inspected through the same RoundRecordInspector
                                        every other source uses -- available the moment this record is loaded, never
                                        gated behind clicking Reproduce below. `comparison` is intentionally omitted
                                        here: there is nothing to compare against yet, only once Reproduce actually
                                        produces a recreated result (see the reproduced-result inspector further
                                        down, which does carry `comparison`). A malformed artifact (artifactWarnings
                                        non-empty) is never rendered here -- the warnings above already explain why. */}
                                    {expectedWholeRound !== undefined && expectedIsMultiScreenRound && (
                                        <Alert color="blue" variant="light" title="Whole paid round loaded" mb="sm" data-pokie-expected-whole-round="true">
                                            <Text size="sm">
                                                This recording covers {expectedWholeRound.subrounds.filter((subround) => subround.stake > 0).length} paid spins /{" "}
                                                {expectedWholeRound.cursor} screens, total stake{" "}
                                                {expectedWholeRound.totalStake.toFixed(2)}, total payout{" "}
                                                {expectedWholeRound.totalPayout.toFixed(2)}. The screen shown below is the
                                                final recorded screen; use Played rounds → Open spin inspector to step through
                                                the paid trigger and every feature screen.
                                            </Text>
                                        </Alert>
                                    )}
                                    {expected.artifact && expected.artifactWarnings.length === 0 && (
                                        <>
                                            {expected.artifact.stake === 0 && !expectedIsMultiScreenRound && (
                                                <Alert color="blue" variant="light" title="This recording is a free-game step" mb="sm">
                                                    <Text size="sm">
                                                        The recorded stake is 0 because this screen is a free spin, not the paid trigger.
                                                        Use Played rounds → Open spin inspector to see the paid round&apos;s total stake and payout.
                                                    </Text>
                                                </Alert>
                                            )}
                                            <RoundRecordInspector
                                                artifact={describeRoundRecord(expected.artifact)}
                                                credits={expected.credits}
                                                stateBefore={expected.stateBefore}
                                                stateAfter={expected.stateAfter}
                                                paytable={expectedMatchesCurrentGame ? projectPaytable : undefined}
                                                recordScope={expectedIsMultiScreenRound ? "step" : "round"}
                                            />
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {(findMethod === "seedRound" || findMethod === "simulation") && target && (
                        <div>
                            <Text size="sm" mb={4}>
                                Replay target round {target.round}, seed {target.seed ?? "(none)"}
                                {target.modeName ? `, mode "${target.modeName}"` : ""}.
                            </Text>
                            {/* The pre-run summary: honest about what Reproduce below actually does (confirmed
                                against StudioReplayExecutionService.run()) -- a brand-new game session, played
                                forward from round 1 through the target round. Never a lookup of any existing
                                session/round, even when the seed matches one that was recorded before. */}
                            <Text size="sm" c="dimmed" mb="sm">
                                Reproducing will create a new replay session and play it forward from round 1 through round {target.round}, using {target.seed ? `seed "${target.seed}"` : "a freshly generated seed"}, to reach round {target.round}.
                            </Text>
                        </div>
                    )}

                    {/* Shared action bar + progress + result view for every non-spin source once its own
                        controls above have produced a concrete round/seed to reproduce -- Session Spin
                        never reaches here (its own block above is self-contained: nothing to reproduce,
                        nothing to gate). */}
                    {findMethod !== "spin" && reproduceTarget && (
                        <div>
                            <QuickActions>
                                {(!jobLoaded || progress === undefined) && (
                                    <Button
                                        id="replay-run"
                                        data-pokie-lifecycle="operation"
                                        data-pokie-transaction-state="editable-submission"
                                        data-pokie-lifecycle-operation="replay"
                                        disabled={reproduceDisabled}
                                        onClick={() => {
                                            onRun(
                                                reproduceTarget.round,
                                                reproduceTarget.seed,
                                                findMethod === "simulation" ? selectedSimEntry?.id : undefined,
                                                findMethod === "artifact" ? true : undefined,
                                                reproduceTarget.modeName,
                                                findMethod === "artifact" && expected.status === "loaded" ? expected.outcomeSource : undefined,
                                                findMethod === "artifact" && expected.status === "loaded" ? expected.recording : undefined,
                                            );
                                            setJobLoaded(true);
                                        }}
                                    >
                                        {/* Only the "Replay record" source ever names one specific recorded round this run
                                            claims to reproduce -- Recreate from seed/Recent Simulation are always a
                                            fresh parameterized run with no recorded round behind it (see
                                            runReproducibilityLabel's own doc comment), so "Reproduce" would overstate
                                            what's actually happening for them. */}
                                        {findMethod === "artifact" ? "Reproduce" : "Run replay"}
                                    </Button>
                                )}
                                {active && (
                                    <Button color="red" variant="light" onClick={() => confirm("Cancel the running replay?", onCancel)}>
                                        Cancel
                                    </Button>
                                )}
                                {terminal && (
                                    <Button variant="default" onClick={onRetry}>
                                        Run again with the same parameters
                                    </Button>
                                )}
                            </QuickActions>

                            {jobLoaded && error && <ErrorState message={describeReplayActionError("This replay request", error)} />}
                            {jobLoaded && progress !== undefined && (
                                <div>
                                    {progress.status === "failed" && error === undefined && (
                                        <Alert
                                            color="red"
                                            variant="light"
                                            role="alert"
                                            title={findMethod === "artifact" ? "Reproduce failed" : "Run failed"}
                                            mb="sm"
                                            style={{overflowWrap: "anywhere"}}
                                        >
                                            <Text size="sm" mb="xs">
                                                Replay stopped before a completed result could be published. Inspect the server message and
                                                any earlier execution prefix before retrying with the same parameters.
                                            </Text>
                                            <AdvancedDisclosure detail="server message">
                                                <Text size="sm">{progress.error ?? "Replay failed."}</Text>
                                            </AdvancedDisclosure>
                                        </Alert>
                                    )}
                                    <div
                                        role="status"
                                        aria-live="polite"
                                        tabIndex={-1}
                                        data-pokie-lifecycle-result="replay"
                                        data-pokie-lifecycle-result-control="replay-run"
                                        data-pokie-lifecycle-result-state="editable-submission"
                                        data-pokie-lifecycle-result-job={progress.jobId}
                                        data-pokie-lifecycle-terminal={progress.status}
                                    >
                                        <Text size="sm" mb={4}>
                                            {progress.status} — {progress.completedRounds}/{progress.round} rounds
                                        </Text>
                                        {!active && progress.verifiedDeliveries !== undefined && (
                                            <Text size="sm">Verified prefix: {progress.verifiedDeliveries} deliveries. Replay remains incomplete.
                                                {progress.nextCommand?.continuation && ` Next continuation: ${progress.nextCommand.continuation.roundId}, cursor ${progress.nextCommand.continuation.cursor}.`}
                                            </Text>
                                        )}
                                        {/* This is the completed replay's real public artifact, kept with the
                                            terminal status rather than in the page-wide action footer. A person
                                            can now reach the result and its JSON through one rendered operation
                                            receipt, including when a descriptor has no visual game screen. */}
                                        {!active && result && exportReady && (
                                            <Anchor data-pokie-lifecycle-artifact="replay-descriptor" href={buildReplayDownloadUrl(result.id)} download>
                                                Download replay JSON
                                            </Anchor>
                                        )}
                                    </div>
                                    <Progress value={progress.percent} mb="sm" />
                                </div>
                            )}

                            {/* The run's own record, honest about what actually ran (see runReproducibilityLabel's
                                own doc comment): the actual newly-created replay session this run produced (never
                                the job/request id -- see result.sessionId's own doc comment), the round the caller
                                asked for vs. the round the session actually reached, the seed used, when it ran, and
                                whether it was ever checked against a known-good prior result. Shown once for
                                every source here rather than duplicated per-branch below (RoundRecordInspector
                                itself is shared with Play/Deployment and has no notion of a "replay session"
                                to show this for). */}
                            {jobLoaded && !active && result && (
                                <Table withRowBorders={false} mb="sm">
                                    <Table.Tbody>
                                        <Table.Tr>
                                            <Table.Th>Replay session</Table.Th>
                                            <Table.Td style={{overflowWrap: "anywhere"}}>{result.sessionId}</Table.Td>
                                        </Table.Tr>
                                        <Table.Tr>
                                            <Table.Th>Replay job</Table.Th>
                                            <Table.Td style={{overflowWrap: "anywhere"}}>{result.id}</Table.Td>
                                        </Table.Tr>
                                        <Table.Tr>
                                            <Table.Th>Replay round requested</Table.Th>
                                            <Table.Td>{reproduceTarget.round}</Table.Td>
                                        </Table.Tr>
                                        <Table.Tr>
                                            <Table.Th>Replay round reached</Table.Th>
                                            <Table.Td>{result.round}</Table.Td>
                                        </Table.Tr>
                                        <Table.Tr>
                                            <Table.Th>Seed</Table.Th>
                                            <Table.Td>{result.seed ?? "(none)"}</Table.Td>
                                        </Table.Tr>
                                        {result.modePolicy && <Table.Tr><Table.Th>Package bet mode</Table.Th><Table.Td>{result.modePolicy.betModeId}</Table.Td></Table.Tr>}
                                        {result.modePolicy && <Table.Tr><Table.Th>Mode policy</Table.Th><Table.Td>{result.modePolicy.selection}; {result.commands?.length ?? 0} executed commands</Table.Td></Table.Tr>}
                                        {result.modeName && (
                                            <Table.Tr>
                                                <Table.Th>Outcome table mode</Table.Th>
                                                <Table.Td style={{overflowWrap: "anywhere"}}>{result.modeName}</Table.Td>
                                            </Table.Tr>
                                        )}
                                        <Table.Tr>
                                            <Table.Th>Run at</Table.Th>
                                            <Table.Td>{new Date(result.timestamp).toLocaleString()}</Table.Td>
                                        </Table.Tr>
                                        <Table.Tr>
                                            <Table.Th>Reproducibility</Table.Th>
                                            <Table.Td>{runReproducibilityLabel}</Table.Td>
                                        </Table.Tr>
                                    </Table.Tbody>
                                </Table>
                            )}

                            {jobLoaded && !active && result?.artifact && (
                                <div data-pokie-lifecycle-artifact="replay-descriptor">
                                    {resultIsMultiScreenRound && resultWholeRound !== undefined && (
                                        <Alert
                                            color="teal"
                                            variant="light"
                                            title="Whole paid round verified"
                                            mb="sm"
                                            data-pokie-reproduced-whole-round="true"
                                        >
                                            <Text size="sm">
                                                The audit reproduced {resultWholeRound.subrounds.filter((subround) => subround.stake > 0).length} paid spins /{" "}
                                                {resultWholeRound.cursor} screens, total stake{" "}
                                                {resultWholeRound.totalStake.toFixed(2)}, total payout{" "}
                                                {resultWholeRound.totalPayout.toFixed(2)}. The final recorded screen is
                                                shown below; use Played rounds → Open spin inspector to step through the
                                                trigger and every feature screen.
                                            </Text>
                                        </Alert>
                                    )}
                                    <RoundRecordInspector
                                        artifact={result.artifact}
                                        sequenceStatistics={result.sequenceStatistics}
                                        comparison={findMethod === "artifact" ? comparison : undefined}
                                        stateBefore={result.stateBefore}
                                        stateAfter={result.stateAfter}
                                        credits={result.credits}
                                        paytable={resultMatchesCurrentGame ? projectPaytable : undefined}
                                        recordScope={resultIsMultiScreenRound ? "step" : "round"}
                                    />
                                </div>
                            )}
                            {jobLoaded && !active && result && !result.artifact && (
                                <div>
                                    <Table withRowBorders={false} mb="sm">
                                        <Table.Tbody>
                                            <Table.Tr>
                                                <Table.Th>Game</Table.Th>
                                                <Table.Td style={{overflowWrap: "anywhere"}}>
                                                    {result.game.name} (id: &quot;{result.game.id}&quot;, v{result.game.version})
                                                </Table.Td>
                                            </Table.Tr>
                                            <Table.Tr>
                                                <Table.Th>Total bet</Table.Th>
                                                <Table.Td>{result.totalBet.toFixed(2)}</Table.Td>
                                            </Table.Tr>
                                            <Table.Tr>
                                                <Table.Th>Total payout</Table.Th>
                                                <Table.Td>{result.totalWin.toFixed(2)}</Table.Td>
                                            </Table.Tr>
                                            <Table.Tr>
                                                <Table.Th>Duration</Table.Th>
                                                <Table.Td>{result.durationMs}ms</Table.Td>
                                            </Table.Tr>
                                        </Table.Tbody>
                                    </Table>
                                    {result.screen ? (
                                        <GameScreenView screen={result.screen} sequenceSelections={result.sequenceSelections} sequenceStatistics={result.sequenceStatistics} />
                                    ) : (
                                        <Text size="sm" c="dimmed">
                                            No screen available — this game&apos;s session doesn&apos;t expose a symbols combination.
                                        </Text>
                                    )}
                                </div>
                            )}
                            {jobLoaded && !active && !result && (
                                <EmptyState message={findMethod === "artifact" ? "Reproduce a round to inspect it." : "Run a round to inspect it."} />
                            )}
                        </div>
                    )}
                </div>
            ) : (
                <EmptyState message={SOURCE_EMPTY_PROMPT[findMethod]} />
            )}

            <QuickActions>
                {findMethod === "spin" && selectedSpin && exportReady && (
                    <Button variant="default" onClick={() => downloadJsonBlob(`spin-${selectedSpin.sessionId}.json`, selectedSpin.debug?.recording ?? selectedSpin)}>
                        Download JSON
                    </Button>
                )}
                {!exportReady && (
                    <Button variant="default" disabled>
                        Download JSON
                    </Button>
                )}
            </QuickActions>

            <PageSection legend="Recent replays">
                <QuickActions>
                    <Button variant="default" size="xs" onClick={onRefreshList}>
                        Refresh
                    </Button>
                </QuickActions>
                {listError && <ErrorState message={describeReplayActionError("The replay list", listError)} />}
                {listView.status === "empty" && <EmptyState message="No replays run yet." />}
                {listView.status === "loaded" && (
                    <>
                        <BoundedListPager
                            itemLabel="replays"
                            itemCount={replayListEntries.length}
                            page={replayListPage}
                            pageSize={REPLAY_LIST_PAGE_SIZE}
                            onPageChange={setReplayListPage}
                        />
                        <List listStyleType="none" spacing={4}>
                            {visibleReplayListEntries.map((entry) => (
                                <List.Item key={entry.id}>
                                    <Group gap="xs" wrap="wrap" align="baseline">
                                        <Text size="sm" style={{overflowWrap: "anywhere"}}>
                                            {describeReplayEntryLabel(entry)}
                                        </Text>
                                        <Anchor
                                            component="button"
                                            type="button"
                                            aria-label={`Inspect record ${entry.id}: ${describeReplayEntryLabel(entry)}`}
                                            onClick={() => {
                                                switchSource("seedRound");
                                                // Only mark it loaded once the fetch actually succeeds -- a
                                                // failure is surfaced below via listError instead of silently
                                                // showing a loaded card/result for a round that never loaded.
                                                onInspectStored(entry.id)
                                                    .then(() => markLoaded("seedRound", true))
                                                    .catch(() => undefined);
                                            }}
                                        >
                                            Inspect record {entry.id}
                                        </Anchor>
                                        {isReplayListEntryReproducible(entry) ? (
                                            <Anchor
                                                component="button"
                                                type="button"
                                                aria-label={`Reproduce & compare record ${entry.id}: ${describeReplayEntryLabel(entry)}`}
                                                onClick={() => {
                                                    switchSource("artifact");
                                                    onCompareStored(entry.id);
                                                    markLoaded("artifact", false);
                                                }}
                                            >
                                                Reproduce &amp; compare record {entry.id}
                                            </Anchor>
                                        ) : (
                                            <Text size="sm" c="dimmed">
                                            Seed replay unavailable — no recorded seed
                                            </Text>
                                        )}
                                    </Group>
                                </List.Item>
                            ))}
                        </List>
                    </>
                )}
            </PageSection>
        </div>
    );
}
