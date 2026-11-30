import type {LockAndSpinRoundOutcome} from "./LockAndSpinRoundOutcome.js";
import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";

// Mirrors FreeGamesStateSetting's own role: the write side of VideoSlotWithLockAndSpinSession's own state —
// mutated only by LockAndSpinRoundHandler (during beforeRoundPlayed/afterRoundPlayed) and by
// VideoSlotWithLockAndSpinSession's own fromSessionState() when restoring a serialized state.
export interface LockAndSpinStateSetting<T extends string | number | symbol = string> {
    setLockAndSpinActive(value: boolean): void;

    setLockedSpinSymbols(value: readonly LockedSpinSymbol<T>[]): void;

    setLockAndSpinRespinsRemaining(value: number): void;

    setLockAndSpinPayout(value: number): void;

    setLockAndSpinEntryBet?(bet: number): void;

    // Only ever set by LockAndSpinRoundHandler.afterRoundPlayed(), exactly once per round, to exactly one of
    // the three LockAndSpinRoundOutcome variants. Restoration reconstructs its retained plain-data snapshot.
    setLockAndSpinLastRoundOutcome(value: LockAndSpinRoundOutcome<T>): void;
}
