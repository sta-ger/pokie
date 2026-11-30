import type {WinEvaluationSnapshot} from "../winevaluation/WinEvaluationSnapshot.js";
import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";

// Deterministic serialization/replay shape for VideoSlotWithLockAndSpinSession — every field needed to
// resume a feature run exactly where it left off, including every locked symbol's own already-resolved
// effect (never recomputed from live configuration on restore, see LockedSpinSymbol's own doc
// comment). "base" nests whatever the wrapped session's own toSessionState() produced, if it implements
// ConvertableToSessionState — the same opaque-nesting convention BetModeSessionState already established,
// so this decorator composes correctly whether it wraps a plain VideoSlotSession, a
// VideoSlotWithFreeGamesSession, a VideoSlotWithBetModesSession, or a stack of several.
export type VideoSlotWithLockAndSpinSessionState<T extends string | number | symbol = string> = {
    lastOutcome?: {kind: "ordinary" | "suppressed"} | {kind: "completed"; baseWinAmount: number; payout: number; baseEvaluation: WinEvaluationSnapshot<T>; linesWinning: number; scattersWinning: number};
    entryBet?: number;
    active: boolean;
    lockedSymbols: readonly LockedSpinSymbol<T>[];
    respinsRemaining: number;
    payout: number;
    base?: unknown;
};
