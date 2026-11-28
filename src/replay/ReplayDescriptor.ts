import type {AuditRoundRecording} from "./AuditRoundRecording.js";
import type {SessionCommand} from "../runtime/SessionCommand.js";
import type {LogicalRound} from "../runtime/LogicalRound.js";
import type {RoundRecordJson} from "../roundrecord/RoundRecordJson.js";
import type {PreGeneratedRoundReplayDescriptor} from "../pregenerated/PreGeneratedRoundReplayDescriptor.js";

export type ReplayDescriptor = {
    totalPayout?: number;
    sequenceSelections?: readonly import("../session/videoslot/combinations/WeightedSequenceVariant.js").ReelSequenceSelection[];
    sequenceStatistics?: readonly import("../session/videoslot/combinations/WeightedSequenceVariant.js").ReelSequenceStatistics[];
    // The identity of the actual game session this replay created and played forward -- minted fresh
    // each run, independent of any job/request id a caller (e.g. Studio's StudioReplayExecutionService)
    // tracks the run itself under. Two runs of the same seed/round produce two different sessionIds,
    // since each is a brand-new session, never a lookup of a prior one.
    audit?: AuditRoundRecording;
    /**
     * `seed-forward` means the replay replayed the recorded seed/commands forward and produced the
     * same draw sequence, but it did not restore and verify a captured audit session. Older reports
     * may still contain the historical `legacy-best-effort` value; new runs never emit it.
     */
    auditStatus?: "verified" | "recorded" | "seed-forward" | "legacy-best-effort" | "unsupported";
    auditCompletion?: "completed" | "pending" | "exhausted";
    auditUnavailableReason?: string;
    originalSessionId?: string;
    sessionId: string;
    game: {id: string; name: string; version: string};
    seed: string | null;
    round: number;
    unit?: "step" | "logical-round";
    commands?: readonly SessionCommand[];
    modePolicy?: {betModeId: string; selection: "repeat-when-available" | "recorded-commands"};
    logicalRound?: LogicalRound;
    totalBet: number;
    totalWin: number;
    // The player-facing balance after the target round.  Studio replays lift a session's balance to
    // avoid bankroll exhaustion while seeking a later round, so this optional ledger value preserves
    // the original session's observable balance without changing replay execution semantics.
    credits?: number;
    screen: unknown[][] | null;
    timestamp: number;
    durationMs: number;
    // The full per-round record (steps, wins with payout/multiplier breakdown, feature events,
    // provenance, content hash) for the target round -- optional so every existing caller/producer of a
    // ReplayDescriptor that predates this field (e.g. ReplayRecorder/`pokie replay`, which never builds
    // one) stays valid. Only Studio's own StudioReplayExecutionService populates it.
    artifact?: RoundRecordJson;
    // Serialized session state immediately before / after the target round's play() -- via the same
    // session-serialization mechanism PokieDevServer's own internal/debug response already uses
    // (captureInitialPokieSessionState/captureRoundPokieSessionState), reused as-is, never recomputed.
    // Public fields only (context/bet/win/screen/featureState/initialPayload/roundPayload) -- the
    // serializer's own initialDebugPayload/roundDebugPayload never appear here, only inside the
    // artifact's own `debug` bag. Absent when the game/session doesn't support state serialization or
    // capture fails -- never treated as a replay failure. Additive/optional, same precedent as
    // `artifact` above: only Studio's own StudioReplayExecutionService populates these.
    stateBefore?: Record<string, unknown>;
    stateAfter?: Record<string, unknown>;
    // A native outcome-library round has already been selected and settled.  This carries its exact
    // selector provenance into the same replay descriptor that `pokie replay`, Studio, and runtime
    // sessions use, rather than asking ReplayRecorder to create a PokieGame and calculate it again.
    // Absent for ordinary game-package replays.
    outcomeSource?: PreGeneratedRoundReplayDescriptor;
};
