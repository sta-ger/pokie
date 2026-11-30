import type {LockAndSpinRoundOutcome} from "./LockAndSpinRoundOutcome.js";
import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";

// Mirrors FreeGamesStateDetermining's own role for the free-games decorator: the read side of
// VideoSlotWithLockAndSpinSession's own state, exposed as a plain interface so LockAndSpinRoundHandler can
// operate purely against a VideoSlotWithLockAndSpinSessionHandling contract rather than the concrete
// decorator class (same reason FreeGamesRoundHandler takes VideoSlotWithFreeGamesSessionHandling, not
// VideoSlotWithFreeGamesSession).
export interface LockAndSpinStateDetermining<T extends string | number | symbol = string> {
    isLockAndSpinActive(): boolean;

    getLockedSpinSymbols(): readonly LockedSpinSymbol<T>[];

    getLockAndSpinRespinsRemaining(): number;

    getLockAndSpinEntryBet?(): number;

    // The completed feature's own aggregated payout — 0 both before the feature has ever triggered and
    // again once a fresh, unrelated round starts after it finished (see LockAndSpinRoundHandler's own
    // beforeRoundPlayed). Only meaningfully nonzero for the one round that just completed the feature.
    getLockAndSpinPayout(): number;

    // The most recently played round's own definitive result — see LockAndSpinRoundOutcome's own doc comment
    // on why this exists as explicit state. The built-in snapshot retains the settled outcome as
    // plain data and reconstructs its evaluation without crediting it again.
    getLockAndSpinLastRoundOutcome(): LockAndSpinRoundOutcome<T>;
}
