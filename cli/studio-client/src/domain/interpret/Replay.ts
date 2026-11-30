import type {RoundRecord as CanonicalRoundRecord} from "../../../../../src/roundrecord/RoundRecord.js";
import {toCanonicalJson} from "../../../../../src/json/toCanonicalJson.js";
import {PublicRoundRecordProjector} from "../../../../../src/roundrecord/PublicRoundRecordProjector.js";
import type {
    OutcomeSourceReplayDescriptorView,
    ReplayDescriptor,
    RoundRecord,
    StudioReplayJobView,
    StudioReplayListEntry,
    StudioReplayStatus,
    StudioRuntimeSessionView,
} from "../../api/types.js";

// Pure view-model transforms for the Replay tab — same role as interpretSimulation.ts: main.ts/dom.ts
// consume these instead of branching on the raw job/list shapes themselves, and (being pure) these are
// unit-testable without a real DOM/jsdom.

// Session records deliberately carry `seed: null` when Play was started without an explicit seed.
// Normalize every seed/mode read through this guard instead of calling `.trim()` on a nullable DTO
// field: a missing seed is an expected state, not a crash in the inspect/replay path.
function hasText(value: string | null | undefined): value is string {
    return typeof value === "string" && value.trim().length > 0;
}

export type ReplayProgressView = {
    /** Undefined only during the local queued state before Studio receives a durable job id. */
    jobId?: string;
    status: StudioReplayJobView["status"];
    completedRounds: number;
    round: number;
    percent: number;
    durationMs: number;
    // Only ever set when status === "failed" — the job's own safe error message (see
    // StudioReplayExecutionService), not an API-call failure (those are rendered separately by
    // main.ts's own catch handling around each apiClient call).
    error?: string;
    verifiedDeliveries?: number;
    nextCommand?: StudioReplayJobView["nextCommand"];
};

export function describeReplayProgress(job: StudioReplayJobView): ReplayProgressView {
    const percent = job.round > 0 ? Math.min(100, Math.round((job.completedRounds / job.round) * 100)) : 0;
    return {
        jobId: job.id,
        status: job.status,
        completedRounds: job.completedRounds,
        round: job.round,
        percent,
        durationMs: job.durationMs,
        error: job.error,
        verifiedDeliveries: job.auditPrefix?.deliveries.length,
        nextCommand: job.nextCommand,
    };
}

export function isReplayActive(job: StudioReplayJobView): boolean {
    return job.status === "queued" || job.status === "running" || job.status === "cancelling";
}

export function isReplayTerminal(job: StudioReplayJobView): boolean {
    return job.status === "completed" || job.status === "failed" || job.status === "cancelled" || job.status === "recovery-required";
}

// A presentation object with an untouched canonicalArtifact and every screen pre-formatted
// to display strings via formatScreenCell, ready for ScreenTable. Wins/steps use visible coordinates.
// Canonical geometry, generated cells, evaluation-local wins and debug evidence remain untouched
// in canonicalArtifact, which owns the Full artifact JSON and its original hash. The optional
// presentation hash identifies that canonical source -- this is the one
// shared shape every "round we can inspect" is normalized into (Replay's own recorded/recreated
// artifacts, Session Spin's `debug.artifact`, and an Outcome Source draw's `selection.outcome.record`
// -- see RoundRecordInspector's own callers), and only the first of those three ever actually carries
// a content hash.
export type RoundRecordDisplayView = Omit<RoundRecord, "screen" | "steps" | "geometry" | "generatedScreen"> & {
    hash?: string;
    canonicalArtifact?: RoundRecord & {hash?: string};
    screen: string[][];
    steps: (Omit<RoundRecord["steps"][number], "screen"> & {screen: string[][]; visibleRowCoverage?: readonly number[]})[];
};

export function describeRoundRecord(artifact: RoundRecord & {hash?: string}): RoundRecordDisplayView {
    // Legacy aggregate inspection may omit symbolId; only coordinate-bearing evidence requires canonical normalization here.
    const source = artifact.geometry || artifact.steps.some(step => step.geometry) ? toCanonicalJson(artifact) : artifact;
    const visible = new PublicRoundRecordProjector<string | number>().project(source as unknown as CanonicalRoundRecord<string | number>);
    const {geometry: _geometry, generatedScreen: _generatedScreen, ...details} = artifact;
    return {
        ...details,
        canonicalArtifact: artifact,
        wins: visible.wins,
        featureEvents: visible.featureEvents,
        screen: formatScreenGrid(visible.screen),
        steps: visible.steps.map((step) => ({...step, screen: formatScreenGrid(step.screen)})),
    };
}

function formatScreenGrid(screen: readonly (readonly (string | number)[])[]): string[][] {
    return screen.map((row) => row.map(formatScreenCell));
}

export type ReplayResultView = {
    sequenceSelections?: ReplayDescriptor["sequenceSelections"];
    sequenceStatistics?: ReplayDescriptor["sequenceStatistics"];
    auditStatus?: ReplayDescriptor["auditStatus"];
    auditCompletion?: ReplayDescriptor["auditCompletion"];
    // The replay job id (StudioReplayJobView.id) -- what onInspectStored/onCompareStored/
    // buildReplayDownloadUrl are all keyed by. Never the replay session's own identity -- see
    // `sessionId` below.
    id: string;
    // The actual newly-created game session's own identity (ReplayDescriptor.sessionId), minted fresh at
    // session-creation time inside StudioReplayExecutionService.run() -- distinct from `id` above, which
    // is the job/request tracking id minted before that session ever existed.
    sessionId: string;
    game: {id: string; name: string; version: string};
    round: number;
    seed: string | null;
    totalBet: number;
    totalWin: number;
    /** Whole paid-round context when the reproduced descriptor covers a multi-screen feature round. */
    logicalRound?: import("../../../../../src/runtime/LogicalRound.js").LogicalRound;
    credits?: number;
    // Cell-level display strings, reel-major (screen[reelIndex][rowIndex], same orientation as
    // RoundRecord.screen -- see ScreenTable's own doc comment), or undefined for a session without
    // getSymbolsCombination() (ReplayDescriptor.screen === null — see ReplayRecorder's own doc
    // comment) — dom.ts renders this as "no screen available" rather than an empty grid.
    screen?: string[][];
    timestamp: number;
    durationMs: number;
    // Only present for a replay of a video-slot game (see StudioReplayExecutionService.buildArtifact())
    // — the rich per-step/wins/feature-events/provenance record the Inspect step's
    // RoundRecordInspector renders. Absent for anything else, same "no screen available" fallback.
    artifact?: RoundRecordDisplayView;
    // Serialized session state immediately before/after the target round's play() — opaque, rendered
    // as-is by RoundRecordInspector (never parsed/reconstructed on the frontend). Absent whenever the
    // game/session doesn't support state serialization or capture failed server-side (see
    // ReplayDescriptor's own doc comment) — the Inspector shows an explicit "unavailable" message for
    // that case rather than silently omitting the section.
    stateBefore?: unknown;
    stateAfter?: unknown;
    // The real outcome-library mode this reproduction replayed against -- see StudioReplayJobView's own
    // doc comment. Undefined for an ordinary "tsPackage"/"blueprint" replay.
    modeName?: string;
    modePolicy?: ReplayDescriptor["modePolicy"];
    commands?: ReplayDescriptor["commands"];
};

// Only meaningful for a completed job (job.descriptor is defined) — callers only call this once
// isReplayTerminal(job) && job.status === "completed", same as describeSimulationReport only ever
// being called for a completed job's report.
export function describeReplayResult(job: StudioReplayJobView): ReplayResultView | undefined {
    if (!job.descriptor) {
        return undefined;
    }
    const descriptor: ReplayDescriptor = job.descriptor;
    return {
        id: job.id,
        sessionId: descriptor.sessionId,
        game: descriptor.game,
        round: descriptor.round,
        seed: descriptor.seed,
        sequenceSelections: descriptor.sequenceSelections, sequenceStatistics: descriptor.sequenceStatistics,
        totalBet: descriptor.totalBet,
        totalWin: descriptor.totalWin,
        logicalRound: descriptor.logicalRound,
        auditStatus: descriptor.auditStatus,
        auditCompletion: descriptor.auditCompletion,
        credits: descriptor.credits,
        screen: descriptor.screen ? descriptor.screen.map((row) => row.map(formatScreenCell)) : undefined,
        timestamp: descriptor.timestamp,
        durationMs: descriptor.durationMs,
        artifact: descriptor.artifact ? describeRoundRecord(descriptor.artifact) : undefined,
        stateBefore: descriptor.stateBefore,
        stateAfter: descriptor.stateAfter,
        modeName: descriptor.outcomeSource?.modeName,
        modePolicy: descriptor.modePolicy,
        commands: descriptor.commands,
    };
}

function formatScreenCell(cell: unknown): string {
    if (typeof cell === "string") {
        return cell;
    }
    if (typeof cell === "number" || typeof cell === "boolean") {
        return String(cell);
    }
    if (cell === null || cell === undefined) {
        return "";
    }
    return JSON.stringify(cell);
}

// Requirement 4 of the Replay & Debug stabilization pass: a capability-aware verdict between a
// known-good "expected" artifact (a pasted/selected Replay Artifact, or a previous Recent Replays entry)
// and a freshly reproduced one for the same seed/round. Every dimension is compared independently and
// defensively — a missing/malformed field on either side makes *that dimension* "unavailable", never a
// thrown exception and never silently folded into either a match or a mismatch (see
// describeReplayComparison's own doc comment for why the artifact's content hash is no longer used as a
// blanket match shortcut).
export type ComparisonDimensionResult =
    | {status: "match"}
    | {status: "mismatch"; detail: string}
    | {status: "unavailable"; reason: string}
    | {status: "notApplicable"; reason: string};

export type ReplayComparisonDimensions = {
    screen: ComparisonDimensionResult;
    wins: ComparisonDimensionResult;
    totalPayout: ComparisonDimensionResult;
    steps: ComparisonDimensionResult;
    featureEvents: ComparisonDimensionResult;
    state: ComparisonDimensionResult;
    rngReelStops: ComparisonDimensionResult;
    source?: ComparisonDimensionResult;
    selection?: ComparisonDimensionResult;
    recordedResult?: ComparisonDimensionResult;
};

export type ReplayComparisonView = {
    // "unavailable": the expected side itself is too malformed/absent to compare on any dimension at
    // all — see the two early-return checks in describeReplayComparison below.
    // "match": every dimension that could be compared matched.
    // "partial": every *available* dimension matched, but at least one (typically state/rngReelStops,
    // which are only ever captured best-effort) was unavailable on one side and so was skipped — never
    // conflated with a real game-result mismatch.
    // "mismatch": at least one available dimension didn't match.
    status: "match" | "mismatch" | "partial" | "unavailable";
    unavailableReason?: string;
    /** True when the shared audit verifier confirmed the complete operation; a partial status then only
     * means an optional side snapshot (public session state, RNG trace) was unavailable to compare. */
    auditVerified?: boolean;
    dimensions: ReplayComparisonDimensions;
    // The recorded/reference side (a stored replay job or a pasted/selected artifact) and the recreated
    // side (the fresh forward replay just run against it) — always populated, even when `status` is
    // "unavailable", so a reader can see exactly what each side actually is before asking why they
    // couldn't be compared.
    recorded: ReplayComparisonSide;
    recreated: ReplayComparisonSide;
};

// What describeReplayComparison needs from each side — a slice of ReplayDescriptor (or the pasted
// artifact's own inspection result), not the full StudioReplayJobView/ExpectedReplayState shapes those
// actually live in at the call site (ProjectDashboardPage.tsx), keeping this module decoupled from that
// tab's own view-model types.
export type ComparableReplayResult = {
    recording?: ReplayDescriptor;
    outcomeSource?: OutcomeSourceReplayDescriptorView;
    seed?: string | null;
    round?: number;
    modeName?: string;
    artifact?: RoundRecord & {readonly hash?: string};
    // Non-empty when the server's RoundRecordValidator flagged the "expected" side's nested artifact
    // as structurally malformed (see StudioServer.handleInspectReplayArtifact) — round/seed alone can
    // still be valid enough to attempt a replay even when this is non-empty (the two-tier split
    // requirement 1 asks for), but the artifact itself is never trustworthy enough to compare against.
    artifactWarnings?: string[];
    stateBefore?: unknown;
    stateAfter?: unknown;
    // Optional identity/timing the caller already knows about this side (a stored replay job's own
    // session/job ids and completion time, or a pasted artifact's round/seed) — never required for the
    // dimension-by-dimension comparison itself, only for describeComparisonSide below to render an
    // honest "what is this side, exactly" summary alongside the diff.
    identity?: {label: string; seed?: string; timestamp?: number};
};

// The comparison's own summary of one side (recorded/reference or recreated) — same five fields the
// Loaded replay card already shows for a single source (identities/seed/versionHash/timestamp/
// completeness), so a reader comparing two rounds gets the same vocabulary as comparing one. Built
// entirely from what `describeReplayComparison` already has on hand for that side; never requires a
// dimension result to already be known, so it's populated even when every dimension turns out
// "unavailable" (a reader should still see *what* couldn't be compared, not just that it couldn't).
export type ReplayComparisonSide = {
    role: "recorded" | "recreated";
    label: string;
    identities: string;
    seed: string;
    versionHash: string;
    timestamp: string;
    completeness: string;
};

function describeComparisonSide(role: "recorded" | "recreated", side: ComparableReplayResult): ReplayComparisonSide {
    const provenanceGame = side.artifact?.origin?.game;
    const versionHashParts: string[] = [];
    if (provenanceGame?.id && provenanceGame.version) {
        versionHashParts.push(`${provenanceGame.id} v${provenanceGame.version}`);
    }
    if (side.outcomeSource) {
        versionHashParts.push(`library ${side.outcomeSource.libraryId}, hash ${side.outcomeSource.libraryHash}`);
    }
    if (side.artifact?.hash) {
        versionHashParts.push(`hash ${side.artifact.hash}`);
    }

    let completeness: string;
    if (side.artifactWarnings && side.artifactWarnings.length > 0) {
        completeness = `Incomplete -- round record is malformed: ${side.artifactWarnings.join(" ")}`;
    } else if (side.artifact === undefined) {
        completeness = "Minimal -- no round record recorded for this side.";
    } else if (side.outcomeSource !== undefined) {
        completeness = describeLibraryRecordIssue(side) ?? "Full -- library source, selection inputs and recorded result; no live session snapshots.";
    } else if (side.stateBefore === undefined || side.stateAfter === undefined) {
        completeness = "Partial -- round record recorded, but no session state captured.";
    } else if (extractDeterministicReelStops(side.artifact.debug) === undefined) {
        completeness = "Partial -- round record and state recorded, but no RNG/reel-stop trace.";
    } else {
        completeness = "Full -- round record, state, and RNG/reel-stop trace all recorded.";
    }

    return {
        role,
        label: role === "recorded" ? "Recorded / reference" : "Recreated",
        identities: side.identity?.label ?? "(identity not recorded)",
        seed: side.identity?.seed ?? "(none)",
        versionHash: versionHashParts.length > 0 ? versionHashParts.join(", ") : "(not recorded)",
        timestamp: side.identity?.timestamp !== undefined ? new Date(side.identity.timestamp).toLocaleString() : "(unknown)",
        completeness,
    };
}

// Public native CLI descriptors store the authoritative round under outcomeSource.artifact.
// Preserve an outer artifact when present so contradictory duplicates still fail validation.
// A nested artifact has no projector hash; do not manufacture one on the client.
export function resolveReplayArtifact(record: Pick<ComparableReplayResult, "artifact" | "outcomeSource">): ComparableReplayResult["artifact"] {
    return record.artifact === undefined ? record.outcomeSource?.artifact : record.artifact;
}

export function describeReplayComparison(expected: ComparableReplayResult, reproduced: ComparableReplayResult): ReplayComparisonView {
    expected = {...expected, artifact: resolveReplayArtifact(expected)};
    reproduced = {...reproduced, artifact: resolveReplayArtifact(reproduced)};
    const recorded = describeComparisonSide("recorded", expected);
    const recreated = describeComparisonSide("recreated", reproduced);

    if (expected.recording?.audit) {
        const verified = reproduced.recording?.auditStatus === "verified" && reproduced.recording.audit?.hash === expected.recording.audit.hash;
        const complete = reproduced.recording?.auditCompletion === "completed";
        const reason = verified && !complete ? `Verified executable prefix; operation remains ${reproduced.recording?.auditCompletion}.` : "Shared audit verifier has not verified this recording.";
        if (!verified || !complete) {
            return {status: "unavailable", unavailableReason: reason,
                dimensions: unavailableDimensions(reason), recorded, recreated};
        }
        // The audit verifier establishes the recorded operation, but it does not by itself capture the
        // public before/after session snapshots. If either side lacks them, the comparison is incomplete
        // rather than a blanket "Match" -- the same honesty the completeness row already shows.
        const state = compareStatePair(expected.stateBefore, expected.stateAfter, reproduced.stateBefore, reproduced.stateAfter);
        // The shared audit verifier confirms the recorded operation, not an optional RNG/reel-stop
        // trace. Saying "match" when neither side recorded that trace reads as a stronger claim than
        // the evidence supports; report it as not applicable unless both traces actually exist.
        const expectedTrace = extractDeterministicReelStops(expected.artifact?.debug);
        const reproducedTrace = extractDeterministicReelStops(reproduced.artifact?.debug);
        const rngReelStops: ComparisonDimensionResult = expectedTrace === undefined || reproducedTrace === undefined
            ? {
                status: "notApplicable",
                reason: "The audit verifier confirms the recorded operation. An optional RNG/reel-stop trace was not recorded on both sides, so it is not compared.",
            }
            : compareRngReelStopsDimension(expected.artifact?.debug, reproduced.artifact?.debug);
        const dimensions: ReplayComparisonDimensions = {
            screen: {status: "match"}, wins: {status: "match"}, totalPayout: {status: "match"},
            steps: {status: "match"}, featureEvents: {status: "match"}, state,
            rngReelStops,
        };
        let status: ReplayComparisonView["status"] = "match";
        if (state.status === "mismatch") status = "mismatch";
        else if (state.status === "unavailable") status = "partial";
        return {status, dimensions, recorded, recreated, auditVerified: true};
    }
    if (expected.artifactWarnings && expected.artifactWarnings.length > 0) {
        const unavailableReason = `Replay succeeded, but the expected round record is malformed, so deterministic comparison is unavailable: ${expected.artifactWarnings.join(" ")}`;
        return {status: "unavailable", unavailableReason, dimensions: unavailableDimensions(unavailableReason), recorded, recreated};
    }
    if (!isDebugObject(expected.artifact) || !isDebugObject(reproduced.artifact)) {
        const unavailableReason = "No round record is available on one or both sides to compare.";
        return {status: "unavailable", unavailableReason, dimensions: unavailableDimensions(unavailableReason), recorded, recreated};
    }

    const expectedArtifact = expected.artifact;
    const reproducedArtifact = reproduced.artifact;

    const dimensions: ReplayComparisonDimensions = {
        screen: compareDimension(expectedArtifact.screen, reproducedArtifact.screen, Array.isArray, (a, b) =>
            screensEqual(a, b) ? undefined : "Screen differs.",
        ),
        wins: compareDimension(expectedArtifact.wins, reproducedArtifact.wins, Array.isArray, (a, b) =>
            deepEqualJson(a, b) ? undefined : `Wins differ (expected ${a.length}, got ${b.length}).`,
        ),
        totalPayout: compareDimension(expectedArtifact.totalWin, reproducedArtifact.totalWin, isFiniteNumber, (a, b) =>
            a === b ? undefined : `Total payout differs (expected ${a}, got ${b}).`,
        ),
        steps: compareDimension(expectedArtifact.steps, reproducedArtifact.steps, Array.isArray, (a, b) =>
            deepEqualJson(a, b) ? undefined : "Round screens differ.",
        ),
        featureEvents: compareDimension(expectedArtifact.featureEvents ?? [], reproducedArtifact.featureEvents ?? [], Array.isArray, (a, b) =>
            deepEqualJson(a, b) ? undefined : "Feature events differ.",
        ),
        state: compareStatePair(expected.stateBefore, expected.stateAfter, reproduced.stateBefore, reproduced.stateAfter),
        rngReelStops: compareRngReelStopsDimension(expectedArtifact.debug, reproducedArtifact.debug),
    };

    if (expected.outcomeSource !== undefined || reproduced.outcomeSource !== undefined) {
        const issue = describeLibraryRecordIssue(expected) ?? describeLibraryRecordIssue(reproduced);
        if (issue) {
            const unavailable: ComparisonDimensionResult = {status: "unavailable", reason: issue};
            dimensions.source = unavailable;
            dimensions.selection = unavailable;
            dimensions.recordedResult = unavailable;
        } else {
            const a = expected.outcomeSource!;
            const b = reproduced.outcomeSource!;
            dimensions.source = compareDimension(
                {game: a.game, libraryId: a.libraryId, libraryHash: a.libraryHash},
                {game: b.game, libraryId: b.libraryId, libraryHash: b.libraryHash},
                isDebugObject, (left, right) => deepEqualJson(left, right) ? undefined : "Library identity, hash or game origin differs.",
            );
            dimensions.selection = compareDimension(
                {mode: a.modeName, algorithm: a.selectionAlgorithm, seed: a.seed, round: a.round},
                {mode: b.modeName, algorithm: b.selectionAlgorithm, seed: b.seed, round: b.round},
                isDebugObject, (left, right) => deepEqualJson(left, right) ? undefined : "Library selection inputs differ.",
            );
            dimensions.recordedResult = compareDimension(
                {id: a.outcomeId, weight: a.weight, stake: a.stake, win: a.totalWin, multiplier: a.payoutMultiplier, screen: a.screen},
                {id: b.outcomeId, weight: b.weight, stake: b.stake, win: b.totalWin, multiplier: b.payoutMultiplier, screen: b.screen},
                isDebugObject, (left, right) => deepEqualJson(left, right) ? undefined : "Selected outcome or recorded result differs.",
            );
            // Library draws have no live session state or runtime RNG/reel-stop trace.
            // Their deterministic contract is checked above, never synthesized as snapshots.
            dimensions.state = {status: "notApplicable", reason: "Library draws have no live session state."};
            dimensions.rngReelStops = {status: "notApplicable", reason: "Library selection inputs are compared instead."};
        }
    }

    const values = Object.values(dimensions);
    const hasMismatch = values.some((dimension) => dimension.status === "mismatch");
    const hasUnavailable = values.some((dimension) => dimension.status === "unavailable");
    let status: ReplayComparisonView["status"] = "match";
    if (hasMismatch) {
        status = "mismatch";
    } else if (hasUnavailable) {
        status = "partial";
    }
    return {status, dimensions, recorded, recreated};
}

function unavailableDimensions(reason: string): ReplayComparisonDimensions {
    const unavailable: ComparisonDimensionResult = {status: "unavailable", reason};
    return {
        screen: unavailable,
        wins: unavailable,
        totalPayout: unavailable,
        steps: unavailable,
        featureEvents: unavailable,
        state: unavailable,
        rngReelStops: unavailable,
    };
}

// Every dimension check goes through here so "unavailable" is always the outcome of an absent/wrong-
// shaped value, never a thrown exception — `isValid` is a real runtime guard (Array.isArray,
// isFiniteNumber, isDebugObject below), not just the compiler agreeing with an already-typed field, since
// the "expected" side in particular can originate from a pasted, hand-edited JSON blob.
function compareDimension<Value>(
    expectedValue: Value | undefined,
    reproducedValue: Value | undefined,
    isValid: (value: unknown) => value is Value,
    describeDifference: (expectedValue: Value, reproducedValue: Value) => string | undefined,
): ComparisonDimensionResult {
    if (!isValid(expectedValue) || !isValid(reproducedValue)) {
        return {status: "unavailable", reason: "Not present (or not in the expected shape) on one or both sides."};
    }
    const detail = describeDifference(expectedValue, reproducedValue);
    return detail === undefined ? {status: "match"} : {status: "mismatch", detail};
}

// "state transition" per requirement 4: only ever comparable when *both* the before and after snapshots
// are present on *both* sides — a partial pair (e.g. only "after" captured) is unavailable rather than
// compared against a mismatched pairing.
function compareStatePair(expectedBefore: unknown, expectedAfter: unknown, reproducedBefore: unknown, reproducedAfter: unknown): ComparisonDimensionResult {
    if (expectedBefore === undefined || expectedAfter === undefined || reproducedBefore === undefined || reproducedAfter === undefined) {
        return {status: "unavailable", reason: "A saved state is missing on one or both sides."};
    }
    const matches = deepEqualJson(expectedBefore, reproducedBefore) && deepEqualJson(expectedAfter, reproducedAfter);
    return matches ? {status: "match"} : {status: "mismatch", detail: "Session state before/after differs."};
}

// "RNG / reel stops" is deliberately narrower than the whole `debug` bag: that bag is free-form,
// per-game content (evaluator traces, RNG call counters, timestamps, ...) that can legitimately differ
// between two genuinely-matching runs without the game result itself being wrong — diffing all of it
// would produce false mismatches. Only an explicitly-named "reelStops" field within `debug` is treated
// as the deterministic subset worth comparing; `debug` as a whole is still shown in full under Advanced
// details for inspection regardless of what this dimension reports.
function compareRngReelStopsDimension(
    expectedDebug: Record<string, unknown> | undefined,
    reproducedDebug: Record<string, unknown> | undefined,
): ComparisonDimensionResult {
    const expectedReelStops = extractDeterministicReelStops(expectedDebug);
    const reproducedReelStops = extractDeterministicReelStops(reproducedDebug);
    if (expectedReelStops === undefined || reproducedReelStops === undefined) {
        return {
            status: "unavailable",
            reason: 'No explicit deterministic RNG/reel-stop data (a "reelStops" field) is present in the debug data on one or both sides.',
        };
    }
    return deepEqualJson(expectedReelStops, reproducedReelStops) ? {status: "match"} : {status: "mismatch", detail: "RNG/reel-stop data differs."};
}

function extractDeterministicReelStops(debug: Record<string, unknown> | undefined): unknown {
    if (debug === undefined || debug === null || typeof debug !== "object") {
        return undefined;
    }
    return debug.reelStops;
}

function isDebugObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

// A defensive structural equality check over already-computed JSON-safe data (screen/wins/steps/
// feature-events/debug/state) — never a second game-calculation path, purely a presentation-layer diff
// of values the backend already produced. Mirrors RoundRecordValidator's own private deepEqual (not
// exported from "@fromstan/pokie"), including the same depth cap standing in for cycle detection.
function deepEqualJson(a: unknown, b: unknown, depth = 0): boolean {
    if (depth > 100) {
        return false;
    }
    if (Object.is(a, b)) {
        return true;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => deepEqualJson(value, b[index], depth + 1));
    }
    if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
        const aKeys = Object.keys(a as Record<string, unknown>);
        const bKeys = Object.keys(b as Record<string, unknown>);
        return (
            aKeys.length === bKeys.length &&
            aKeys.every((key) => deepEqualJson((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], depth + 1))
        );
    }
    return false;
}

function screensEqual(a: readonly (readonly unknown[])[], b: readonly (readonly unknown[])[]): boolean {
    if (!Array.isArray(a) || !Array.isArray(b) || !a.every(Array.isArray) || !b.every(Array.isArray) || a.length !== b.length) {
        return false;
    }
    return a.every((row, rowIndex) => {
        const otherRow = b[rowIndex];
        return row.length === otherRow.length && row.every((cell, cellIndex) => cell === otherRow[cellIndex]);
    });
}

// Gates the Reproduce step for a "Replay Artifact" record (a pasted or previously-stored replay,
// as opposed to a fresh Recreate from seed/Recent Simulation attempt, which never claims to reproduce a
// *specific* prior result and so is never gated by this) — reproducing forward from round 1 is only
// ever a faithful, *verifiable* match of the original result when the seed and exact game build that
// produced it are known, AND — whenever the record carries a round record at all — its own game
// id/version provenance, state, and RNG trace are complete enough to actually verify a fresh
// reproduction against. A record that carries an artifact but not those (an "incomplete" record — e.g.
// an import that only kept the round-level result, or hand-trimmed the provenance block) is
// deliberately blocked here rather than left to silently produce a same-seed
// replay nobody can confirm is faithful: describeReplayComparison's own "unavailable" dimensions are
// for a *reproduced* side happening not to capture something despite a complete expected side, not for
// papering over an expected side that never had the data to check against in the first place. A record
// with no artifact at all (just a bare round/seed) has nothing to check state/RNG against, so it's
// exempt from this — same as the version check below.
//
// "bestEffort" is deliberately narrower than "blocked": it's only ever reported for the one condition
// where reproducing forward is still meaningful, just not *verifiable* -- a missing RNG/reel-stop trace
// (see the last check in describeReplayReproducibility below). Every other gap (no seed, wrong game
// build, no state to check the transition against) makes a fresh reproduction either impossible or
// actively misleading to attempt at all, so those stay hard "blocked". Inspecting the record itself is
// never gated by any of this -- it only ever governs whether Reproduce is offered, and if so, whether
// its result can be confirmed to match.
export type ReplayReproducibilityGate =
    | {status: "ready"}
    | {status: "bestEffort"; reason: string}
    | {status: "blocked"; reason: string; remediation: string};

// Stored jobs are typed DTOs; pasted downloads enter through server inspection. Still guard
// both boundaries so missing/hand-edited provenance can never acquire an exact-match verdict.
function describeLibraryRecordIssue(record: ComparableReplayResult): string | undefined {
    const source = record.outcomeSource;
    if (!source || !isDebugObject(source) ||
        ![source.libraryId, source.libraryHash, source.modeName, source.seed, source.outcomeId].every((value) => typeof value === "string" && value.trim().length > 0) ||
        source.selectionAlgorithm !== "derived-round-seed-v1" ||
        !Number.isSafeInteger(source.round) || source.round < 1 ||
        !Number.isSafeInteger(source.weight) || source.weight <= 0 ||
        !isFiniteNumber(source.totalWin) || !isFiniteNumber(source.payoutMultiplier) ||
        !isFiniteNumber(source.stake) || source.stake <= 0 || !Array.isArray(source.screen) ||
        !source.game?.id || !source.game.name || !source.game.version || !source.artifact || !resolveReplayArtifact(record)) {
        return "Incomplete library source, selection origin or recorded result. Restore the original downloaded descriptor and open its original library.";
    }
    const artifact = resolveReplayArtifact(record)!;
    if (source.seed !== record.seed || source.round !== record.round || source.modeName !== record.modeName ||
        !deepEqualJson(source.game, artifact.origin?.game) ||
        source.stake !== artifact.stake || source.totalWin !== artifact.totalWin || source.payoutMultiplier !== artifact.payoutMultiplier ||
        !screensEqual(source.screen, artifact.screen)) {
        return "Library origin does not agree with the loaded seed, round, mode or round record. Restore the original downloaded descriptor.";
    }
    if (source.artifact !== undefined) {
        const {hash: _hash, ...outerArtifact} = artifact;
        if (!deepEqualJson(source.artifact, outerArtifact)) {
            return "Library round record does not agree with its selection origin. Restore the original downloaded descriptor.";
        }
    }
    return undefined;
}

export function describeReplayReproducibility(
    expected: ComparableReplayResult,
    currentGame: {id: string; version: string} | undefined,
): ReplayReproducibilityGate {
    if (expected.recording?.audit) {
        const game = expected.recording.audit.game;
        return currentGame && (game.id !== currentGame.id || game.version !== currentGame.version)
            ? {status: "blocked", reason: "Selected package differs from recorded audit identity.", remediation: "Open the compatible original package."}
            : {status: "ready"};
    }
    if (!hasText(expected.seed)) {
        return {
            status: "blocked",
            reason:
                "This round has no recorded seed, so replaying it forward from round 1 can't deterministically reproduce the original result — likely an imported round that never carried a Pokie seed.",
            remediation:
                'Add a "seed" field with the original seed to the pasted round-record JSON before reproducing, or use it for inspection only (skip Reproduce and go straight to Inspect via Recent Replays).',
        };
    }

    if (expected.outcomeSource !== undefined) {
        const issue = describeLibraryRecordIssue(expected);
        if (issue) {
            return {status: "blocked", reason: issue, remediation: "Load the original download or Recent replay with complete library origin."};
        }
        const game = expected.outcomeSource.game!;
        if (currentGame && (game.id !== currentGame.id || game.version !== currentGame.version)) {
            return {status: "blocked", reason: "The recorded library belongs to a different game build.", remediation: "Open the original library project before reproducing."};
        }
        return {status: "ready"};
    }

    const provenanceGame = expected.artifact?.origin?.game;
    if (expected.artifact !== undefined && (!provenanceGame || !provenanceGame.id || !provenanceGame.version)) {
        return {
            status: "blocked",
            reason:
                'This round record has no game id/version origin ("origin.game"), so there is no way to confirm it was reproduced against the same game build that originally produced it — likely an incomplete or hand-trimmed record.',
            remediation:
                'Add an "origin.game" object with the original "id" and "version" to the pasted round-record JSON before reproducing, or use it for inspection only (skip Reproduce and go straight to Inspect via Recent Replays).',
        };
    }

    if (currentGame && provenanceGame && (provenanceGame.id !== currentGame.id || provenanceGame.version !== currentGame.version)) {
        return {
            status: "blocked",
            reason: `This round was recorded against ${provenanceGame.id} v${provenanceGame.version}, but the project currently loaded is ${currentGame.id} v${currentGame.version} — reproducing it now would replay a different game build, not a faithful reproduction.`,
            remediation: `Open project "${provenanceGame.id}" at version ${provenanceGame.version} before reproducing this round, or use it for inspection only (skip Reproduce and go straight to Inspect).`,
        };
    }

    if (expected.artifact !== undefined) {
        if (expected.stateBefore === undefined || expected.stateAfter === undefined) {
            return {
                status: "blocked",
                reason:
                    'This round\'s round record has no recorded session state ("stateBefore"/"stateAfter" immediately around the round), so a fresh reproduction\'s own session state can\'t be verified against it — likely an incomplete or hand-trimmed record.',
                remediation:
                    'Add "stateBefore" and "stateAfter" fields (captured alongside the original round) to the pasted round-record JSON before reproducing, or use it for inspection only (skip Reproduce and go straight to Inspect).',
            };
        }

        if (extractDeterministicReelStops(expected.artifact.debug) === undefined) {
            return {
                status: "bestEffort",
                reason:
                    'This round\'s round record has no recorded RNG/reel-stop trace (a "reelStops" field under "debug"), so a fresh reproduction\'s own RNG data can\'t be verified against it. Inspection of the recorded round is unaffected -- Reproduce is still offered, but only as a best-effort forward replay: it is explicitly non-verifiable, never presented as an exact match.',
            };
        }
    }

    return {status: "ready"};
}

// Same role as interpretReports.ts's ReportListView — distinguishes "no replays run yet" from "here's
// the list"; "loading"/"error" are constructed directly by main.ts around the fetch call itself, same
// convention as every other list in this app.
export type ReplayListView = {status: "empty"} | {status: "loaded"; entries: StudioReplayListEntry[]};

export function describeReplayList(entries: StudioReplayListEntry[]): ReplayListView {
    const deduped = dedupeReplayListEntries(entries);
    return deduped.length === 0 ? {status: "empty"} : {status: "loaded", entries: deduped};
}

// The canonical identity of a "Recent replays" entry is its own job id -- a fresh id minted by
// StudioReplayExecutionService.start() for every replay request (see ReplayResultView.id's own doc
// comment: "the job/request tracking id minted before that session ever existed") and never reused
// across two distinct requests, even ones started with identical (game, round, seed) parameters (e.g.
// two separate "Run again with the same parameters" clicks). Deduplicating on (game, round, seed)
// instead would incorrectly collapse those into one entry even though each is its own genuinely
// distinct replay session -- id is the one field this list actually carries that uniquely names a
// single request the way (sessionId, studioRequestId) does for the Session Spin list in
// StudioRoundRecorder.record().
function replayListEntryIdentityKey(entry: StudioReplayListEntry): string {
    return entry.id;
}

// Entries arrive most-recently-started first (see StudioReplayListEntry's own doc comment) -- keeping
// only the first occurrence of each identity is therefore keeping the newest representation of a given
// job id and dropping any older duplicate rows for that exact same job, never a different job that
// merely shares its game/round/seed with another.
function dedupeReplayListEntries(entries: StudioReplayListEntry[]): StudioReplayListEntry[] {
    const seen = new Set<string>();
    const deduped: StudioReplayListEntry[] = [];
    for (const entry of entries) {
        const key = replayListEntryIdentityKey(entry);
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        deduped.push(entry);
    }
    return deduped;
}

// Plain, human-readable status for a "Recent replays" entry -- the raw StudioReplayStatus enum
// ("completed", "cancelled", ...) is job-execution vocabulary, not honest about what this list actually
// is. These labels describe fresh reproductions; describeReplayEntryLabel distinguishes retained
// Overview draws from those reproductions.
const REPLAY_ENTRY_STATUS_LABEL: Record<StudioReplayStatus, string> = {
    queued: "Queued to reproduce",
    running: "Reproducing…",
    cancelling: "Cancelling reproduction…",
    completed: "Reproduced",
    failed: "Reproduction failed",
    cancelled: "Reproduction cancelled",
    "recovery-required": "Reproduction needs retry",
};

export function describeReplayEntryStatus(status: StudioReplayStatus): string {
    return REPLAY_ENTRY_STATUS_LABEL[status];
}

// Both Recent surfaces expose the same retained provenance before a user selects a record.
export function describeReplayEntryLabel(entry: StudioReplayListEntry): string {
    const status = entry.source === "outcome-source-sample" && entry.status === "completed"
        ? "Recorded draw" : describeReplayEntryStatus(entry.status);
    const parts = [`${entry.game?.id ?? "?"} round ${entry.round} — ${status}`];
    // Older summaries may have no native classification. Omit the field instead of claiming a
    // concrete value was "not recorded" while the loaded record shows it.
    if (entry.outcomeSource !== undefined) {
        parts.push(`Library ${entry.outcomeSource.libraryId} (${entry.outcomeSource.libraryHash})`);
        parts.push(`Outcome ${entry.outcomeSource.outcomeId}`);
    } else if (entry.source === "outcome-source-sample") {
        parts.push("Outcome table");
    }
    if (hasText(entry.seed)) parts.push(`Seed ${entry.seed}`);
    if (hasText(entry.modeName)) parts.push(`Mode ${entry.modeName}`);
    parts.push(entry.startedAt, `Record ${entry.id}`);
    return parts.join(" · ");
}

// Whether "Reproduce & compare" from this exact "Recent replays" entry can ever produce anything
// meaningful -- the same foundational check describeReplayReproducibility applies first, before any
// roundrecord/provenance/state completeness check: no recorded seed means a fresh reproduction would
// create a new, differently-seeded session, not recreate this round at all. The list summary never
// carries enough (no artifact, no state snapshots) to evaluate the rest of that gate client-side, so
// this is deliberately only the one check the list itself can answer -- the full gate still applies
// once a record is actually loaded (see the "artifact" source's own reproducibility check).
export function isReplayListEntryReproducible(entry: StudioReplayListEntry): boolean {
    return hasText(entry.seed);
}

// Requirement (Replay capabilities/degraded mode): every loaded replay, regardless of source, is judged
// against the same questions -- can it be inspected, can its captured audit be replayed, can a fresh
// seed replay reproduce it, can it be compared against a known-good result, and can it be exported -- each
// with its own honest availability and reason. Audit replay and seed replay are deliberately separate:
// a recorded audit can be replayed exactly without a seed, while a seeded forward replay is a different
// guarantee and may be unavailable when the original seed was never recorded.
export type ReplayCapabilityStatus = "available" | "bestEffort" | "unavailable" | "mismatch";

export type ReplayCapability = {status: ReplayCapabilityStatus; reason: string};

export type ReplayCapabilitiesView = {
    inspectable: ReplayCapability;
    auditReplay: ReplayCapability;
    seedReplay: ReplayCapability;
    comparable: ReplayCapability;
    exportable: ReplayCapability;
};

export function describeReplayCapabilities(input: {
    source: "seedRound" | "artifact" | "spin" | "simulation";
    // Something concrete is actually loaded to look at -- for "spin"/"artifact" this is true as soon as
    // a spin is selected / an artifact is validated (there's already a recorded round or a validated
    // record to inspect); for "seedRound"/"simulation" (a fresh forward replay with nothing recorded
    // yet) this only becomes true once Reproduce has actually produced a result.
    hasResult: boolean;
    // Only ever meaningful for "artifact" -- the other three sources have no prior-recorded-artifact
    // gate to check (see describeReplayReproducibility's own doc comment).
    reproducibility?: ReplayReproducibilityGate;
    // A recorded audit replays its exact captured commands; it does not need a seed.
    auditRecording?: boolean;
    // The seed carried by the loaded record, if any. Used only to describe seed replay honestly.
    seed?: string | null;
    hasComparisonTarget: boolean;
    comparison?: ReplayComparisonView;
    canExport: boolean;
}): ReplayCapabilitiesView {
    return {
        inspectable: describeInspectableCapability(input.hasResult),
        auditReplay: describeAuditReplayCapability(input.source, input.auditRecording),
        seedReplay: describeSeedReplayCapability(input.source, input.seed, input.reproducibility),
        comparable: describeComparableCapability(input.source, input.hasComparisonTarget, input.comparison),
        exportable: describeExportableCapability(input.canExport),
    };
}

function describeInspectableCapability(hasResult: boolean): ReplayCapability {
    return hasResult
        ? {status: "available", reason: "This round's data is loaded and ready to inspect."}
        : {status: "unavailable", reason: "Nothing loaded yet -- reproduce this round first to inspect its result."};
}

function describeAuditReplayCapability(
    source: "seedRound" | "artifact" | "spin" | "simulation",
    auditRecording?: boolean,
): ReplayCapability {
    if (source === "spin") {
        return auditRecording
            ? {status: "available", reason: "Load the recorded audit round for replay."}
            : {status: "unavailable", reason: "No audit recording was captured for this spin."};
    }
    if (source !== "artifact") {
        return {status: "unavailable", reason: "This is a fresh forward replay; it has no captured audit commands."};
    }
    return auditRecording
        ? {status: "available", reason: "Replays the recorded audit commands exactly; no seed is needed."}
        : {status: "unavailable", reason: "No captured audit commands on this record; use seed replay instead."};
}

function describeSeedReplayCapability(
    source: "seedRound" | "artifact" | "spin" | "simulation",
    seed: string | null | undefined,
    reproducibility: ReplayReproducibilityGate | undefined,
): ReplayCapability {
    if (source === "spin") {
        return {status: "unavailable", reason: "A live spin is inspected as recorded; the Play tab starts a new session for the next spin."};
    }
    if (source !== "artifact") {
        return {status: "available", reason: "Ready -- plays a fresh session forward from round 1 using the configured seed."};
    }
    if (reproducibility !== undefined && reproducibility.status === "blocked") {
        return {status: "unavailable", reason: reproducibility.reason};
    }
    if (!hasText(seed)) {
        return {status: "unavailable", reason: "No seed was recorded for this round; only the audit replay is available."};
    }
    if (reproducibility?.status === "bestEffort") {
        return {status: "bestEffort", reason: reproducibility.reason};
    }
    return {status: "available", reason: "Ready -- plays a fresh session forward from round 1 using the recorded seed."};
}

function describeComparableCapability(
    source: "seedRound" | "artifact" | "spin" | "simulation",
    hasComparisonTarget: boolean,
    comparison: ReplayComparisonView | undefined,
): ReplayCapability {
    if (source !== "artifact") {
        return {status: "unavailable", reason: "A fresh forward replay with no prior recorded result to compare against."};
    }
    if (!hasComparisonTarget) {
        return {status: "unavailable", reason: "No round record recorded on this entry to compare against."};
    }
    if (comparison === undefined) {
        return {status: "available", reason: "Will be verified against the loaded round record once reproduced."};
    }
    if (comparison.status === "unavailable") {
        return {status: "unavailable", reason: comparison.unavailableReason ?? "Verification unavailable."};
    }
    if (comparison.status === "partial") {
        return {status: "bestEffort", reason: comparison.auditVerified === true
            ? "Audit verified -- the recorded operation reproduced; optional evidence may be missing. The comparison lists what was actually checked."
            : "Partially verified -- at least one dimension was unavailable to compare."};
    }
    if (comparison.status === "mismatch") {
        return {status: "mismatch", reason: "Compared -- differs from the recorded result."};
    }
    return {status: "available", reason: "Verified -- matches the recorded result."};
}

function describeExportableCapability(canExport: boolean): ReplayCapability {
    return canExport
        ? {status: "available", reason: "Ready to download as JSON."}
        : {status: "unavailable", reason: "Reproduce this round (or select a spin) to get an exportable result."};
}

// The Loaded replay card's own view model: every source (Recreate from seed / Replay Artifact / Session
// Spin / Recent Simulation) renders the exact same six-field summary plus the capabilities above,
// rather than each inventing its own ad hoc subset -- what differs between sources is only how each
// field is derived, which is what the source-specific `describeLoaded*` functions below compute.
export type LoadedReplayCardView = {
    // Plainly states whether what's loaded is a genuinely recorded round (Session Spin: an actual past
    // spin, looked up, never recreated) or a recreated one (every other source: a brand-new session
    // played forward from round 1 -- see StudioReplayExecutionService.run()) -- the two are never
    // conflated as if a recreation were the same thing as the original recorded round.
    source: string;
    identities: string;
    seed: string;
    versionHash: string;
    timestamp: string;
    completeness: string;
    capabilities: ReplayCapabilitiesView;
};

export type LoadedReplayInput =
    | {source: "spin"; spin: StudioRuntimeSessionView; canExport: boolean}
    | {
          source: "artifact";
          expected: ComparableReplayResult;
          reproducibility?: ReplayReproducibilityGate;
          result?: ReplayResultView;
          comparison?: ReplayComparisonView;
          canExport: boolean;
      }
    | {
          source: "seedRound" | "simulation";
          target: {round: number; seed?: string};
          currentGame?: {id: string; version: string};
          result?: ReplayResultView;
          canExport: boolean;
      };

export function describeLoadedReplay(input: LoadedReplayInput): LoadedReplayCardView {
    if (input.source === "spin") {
        return describeLoadedSpin(input.spin, input.canExport);
    }
    if (input.source === "artifact") {
        return describeLoadedArtifact(input.expected, input.reproducibility, input.result, input.comparison, input.canExport);
    }
    return describeLoadedFreshReplay(input.source, input.target, input.currentGame, input.result, input.canExport);
}

function describeLoadedSpin(spin: StudioRuntimeSessionView, canExport: boolean): LoadedReplayCardView {
    const identityParts = [`session ${spin.sessionId}`];
    if (spin.studioRound !== undefined) {
        identityParts.push(`spin ${spin.studioRound}`);
    }
    if (spin.studioRequestId) {
        identityParts.push(`request ${spin.studioRequestId}`);
    }
    if (spin.studioModeName) {
        identityParts.push(`mode ${spin.studioModeName}`);
    }
    const hasDebugBundle = spin.debug?.debugData !== undefined || spin.debug?.stateBefore !== undefined || spin.debug?.stateAfter !== undefined;
    let completeness: string;
    if (spin.debug?.recording?.audit) completeness = "Full audit capture -- the original operation, its inputs, round record and result are retained separately from this display.";
    else if (spin.debug?.auditUnavailableReason) completeness = `Audit unavailable -- ${spin.debug.auditUnavailableReason}`;
    else if (spin.debug?.artifact !== undefined) {
        completeness = "Full -- a complete round record (screens, wins, features, debug) plus state was captured for this spin.";
    } else if (spin.debug?.artifactUnavailableReason !== undefined) {
        completeness = `Partial -- debug data was captured, but no round record could be built for this game: ${spin.debug.artifactUnavailableReason}`;
    } else if (hasDebugBundle) {
        completeness = "Full -- recorded with its debug bundle (state and RNG/debug data).";
    } else if (spin.screen) {
        completeness = "Partial -- screen recorded, no debug data (debug mode was off when this spin was made).";
    } else {
        completeness = "Minimal -- no screen or debug data was captured for this spin.";
    }
    const capabilities = describeReplayCapabilities({
        source: "spin",
        hasResult: true,
        auditRecording: spin.debug?.recording?.audit !== undefined,
        seed: spin.studioSeed !== undefined ? String(spin.studioSeed) : undefined,
        hasComparisonTarget: false,
        canExport,
    });
    if (spin.debug?.auditUnavailableReason !== undefined) {
        capabilities.auditReplay = {status: "unavailable", reason: spin.debug.auditUnavailableReason};
    }
    return {
        source: `Recorded -- ${describeStudioRoundSourceForCard(spin.studioSource, spin.studioOperation)}`,
        identities: identityParts.join(", "),
        seed: spin.studioSeed !== undefined ? String(spin.studioSeed) : "(no seed was given for this session)",
        versionHash: `${spin.game.id} v${spin.game.version}`,
        timestamp: spin.studioRecordedAt ? new Date(spin.studioRecordedAt).toLocaleString() : "(unknown)",
        completeness,
        capabilities,
    };
}

// describeLoadedSpin's own "source" summary reads "Recorded -- <phrase>" -- kept as its own small mapping
// (rather than reusing describeStudioRoundSource below directly) so the pre-existing, already-established
// "Recorded -- live spin"/"Recorded -- pre-generated spin" phrasing for the Runtime tab's two sources
// never changes, while the newer Play/Outcome-Source-Analysis sources still get an honest phrase of their
// own instead of silently falling back to "live spin". For the Play tab's own two sources ("play"/
// "play-outcome-source"), the scenario-search operation (find-any-win/find-symbol-win/find-free-games/
// find-free-games-win)
// is folded in too -- otherwise every Play tab round, however it was found, reads as an indistinguishable
// "Play tab spin" here even though the Session Spin detail table below already names the operation
// honestly (see describeStudioRoundOperation).
function describeStudioRoundSourceForCard(
    source: StudioRuntimeSessionView["studioSource"],
    operation?: StudioRuntimeSessionView["studioOperation"],
): string {
    switch (source) {
        case "pre-generated":
            return "pre-generated spin";
        case "play":
            return operation && operation !== "spin" ? `Play tab -- ${describeStudioRoundOperation(operation).toLowerCase()}` : "Play tab spin";
        case "play-outcome-source":
            return operation && operation !== "spin"
                ? `Play tab outcome-library draw -- ${describeStudioRoundOperation(operation).toLowerCase()}`
                : "Play tab outcome-library draw";
        case "outcome-source-sample":
            return "Outcome Source Analysis sample";
        case "simulation-sample":
            return "Simulation round reproduction";
        case "live":
        default:
            return "live spin";
    }
}

// Which of Studio's own tabs/routes produced a recorded round -- backs the Replay tab's own "Session
// Spin" detail table (a plain "Source" row, not the "Recorded -- ..." card summary above). See
// StudioRoundRecorder's own doc comment (cli/studio/runtime/StudioRoundRecorder.ts) for what each value
// actually means.
export function describeStudioRoundSource(source: StudioRuntimeSessionView["studioSource"]): string {
    switch (source) {
        case "live":
            return "Live spin";
        case "pre-generated":
            return "Pre-generated outcome table";
        case "play":
            return "Play tab";
        case "play-outcome-source":
            return "Play tab -- outcome table draw";
        case "outcome-source-sample":
            return "Outcome Source Analysis sample";
        case "simulation-sample":
            return "Replay tab -- simulation round";
        default:
            return "Unknown";
    }
}

// The concrete action within a tab that produced a recorded round -- see StudioRoundRecorder's own doc
// comment for the full story on why a Play tab round found via "Find any win"/"Find symbol win"/
// "Find free games" is never relabeled as a bare "spin".
export function describeStudioRoundOperation(operation: StudioRuntimeSessionView["studioOperation"]): string {
    switch (operation) {
        case "spin":
            return "Spin";
        case "find-any-win":
            return "Find any win";
        case "find-symbol-win":
            return "Find symbol win";
        case "find-free-games":
            return "Find free games";
        case "find-free-games-win":
            return "Find winning free games";
        case "outcome-source-sample":
            return "Sample";
        case "simulation-sample":
            return "Simulation sample";
        default:
            return "Unknown";
    }
}

function describeLoadedArtifact(
    expected: ComparableReplayResult,
    reproducibility: ReplayReproducibilityGate | undefined,
    result: ReplayResultView | undefined,
    comparison: ReplayComparisonView | undefined,
    canExport: boolean,
): LoadedReplayCardView {
    const provenanceGame = expected.artifact?.origin?.game;
    const versionHashParts: string[] = [];
    if (provenanceGame?.id && provenanceGame.version) {
        versionHashParts.push(`${provenanceGame.id} v${provenanceGame.version}`);
    }
    if (expected.artifact?.hash) {
        versionHashParts.push(`hash ${expected.artifact.hash}`);
    }
    if (expected.outcomeSource) {
        versionHashParts.push(`library ${expected.outcomeSource.libraryId}, hash ${expected.outcomeSource.libraryHash}`);
    }
    let completeness: string;
    if (expected.recording?.audit) {
        completeness = expected.recording.audit.captureUnavailable
            ? "Incomplete audit export -- an accepted delivery could not be captured; only the preceding executable prefix is available."
            : `Full audit export -- original operation ${expected.recording.auditCompletion ?? "unknown"}; executable inputs and disposition are retained. Visible display excludes private state.`;
    } else if (reproducibility === undefined) {
        completeness = "(not yet validated)";
    } else if (reproducibility.status === "ready") {
        completeness = expected.outcomeSource
            ? "Full -- library source, selection inputs and recorded result; no live session snapshots."
            : "Full -- seed, origin, state, and RNG trace all recorded.";
    } else if (reproducibility.status === "bestEffort") {
        completeness = "Partial -- seed, origin, and state recorded, but no RNG/reel-stop trace (best-effort reproduction only).";
    } else {
        completeness = "Incomplete -- missing data required to verify a reproduction (see below).";
    }
    return {
        // Before a fresh reproduction exists, what's loaded is only the recorded/reference artifact
        // itself -- never claim "Recreated" for that. Once `result` exists, a genuinely new session has
        // been played forward from it (see StudioReplayExecutionService.run()), so the label says so
        // while still naming the recorded artifact it was reproduced from -- `identities` below then
        // carries the recreated session/job's own identity, distinct from this recorded reference.
        source: result ? "Recreated -- reproduced from a recorded replay round" : "Recorded -- replay round record (reference, not yet reproduced)",
        identities: result ? `replay session ${result.sessionId}, replay job ${result.id}` : "(assigned once reproduced)",
        seed: expected.seed ?? "(none)",
        versionHash: versionHashParts.length > 0 ? versionHashParts.join(", ") : "(not recorded)",
        timestamp: result ? new Date(result.timestamp).toLocaleString() : "(not yet reproduced)",
        completeness,
        capabilities: describeReplayCapabilities({
            source: "artifact",
            hasResult: true,
            reproducibility,
            auditRecording: expected.recording?.audit !== undefined,
            seed: expected.seed,
            hasComparisonTarget: expected.artifact !== undefined,
            comparison,
            canExport,
        }),
    };
}

function describeLoadedFreshReplay(
    source: "seedRound" | "simulation",
    target: {round: number; seed?: string},
    currentGame: {id: string; version: string} | undefined,
    result: ReplayResultView | undefined,
    canExport: boolean,
): LoadedReplayCardView {
    const versionHashParts: string[] = [];
    if (result) {
        versionHashParts.push(`${result.game.id} v${result.game.version}`);
        if (result.artifact?.hash) {
            versionHashParts.push(`hash ${result.artifact.hash}`);
        }
    } else if (currentGame) {
        versionHashParts.push(`${currentGame.id} v${currentGame.version}`);
    }
    let completeness: string;
    if (!result) {
        completeness = "Not yet run -- reproduce this round to generate a result.";
    } else if (result.artifact) {
        completeness = "Full -- round record captured (screens, wins, features, debug).";
    } else {
        completeness = "Partial -- round-level result only, no per-screen round record for this game.";
    }
    return {
        source: source === "seedRound" ? "Recreated -- replay from seed" : "Recreated -- simulation round",
        identities: result ? `replay session ${result.sessionId}, replay job ${result.id}` : "(assigned once reproduced)",
        seed: (result ? result.seed : target.seed) ?? "(freshly generated)",
        versionHash: versionHashParts.length > 0 ? versionHashParts.join(", ") : "(unknown)",
        timestamp: result ? new Date(result.timestamp).toLocaleString() : "(not yet reproduced)",
        completeness,
        capabilities: describeReplayCapabilities({
            source,
            hasResult: result !== undefined,
            seed: result ? result.seed ?? undefined : target.seed,
            hasComparisonTarget: false,
            canExport,
        }),
    };
}
