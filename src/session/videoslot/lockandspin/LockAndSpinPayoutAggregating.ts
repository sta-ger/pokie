import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";

// Folds a completed feature's own final locked-symbol set into a single payout amount (credits), given the
// bet the triggering spin was played at. This is the one genuinely new piece of domain logic Lock & Spin needs
// beyond existing win-calculation primitives — summing
// values and applying multipliers is a different aggregation shape than any existing WinCalculating
// implementation produces (those all evaluate a single spin's own grid; this folds an entire feature run's
// worth of independently-collected symbols instead). Only ever called once, at the exact moment
// LockAndSpinRoundHandler determines the feature has finished (board full or respins exhausted) — never
// mid-feature, so an aggregator never has to handle a partial/still-growing locked set.
export interface LockAndSpinPayoutAggregating<T extends string | number | symbol = string> {
    aggregate(lockedSymbols: readonly LockedSpinSymbol<T>[], bet: number): number;
}
