import type {LockAndSpinTriggering} from "./LockAndSpinTriggering.js";
import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";

// The common real-world rule: a base spin triggers Lock & Spin iff at least "minimumCount" collectible
// symbols land on it in a single spin (e.g. 6+ coin symbols on the initial reel set). Swap in a different
// LockAndSpinTriggering implementation for anything more elaborate (a scatter-symbol-driven trigger
// independent of the collectible symbols themselves, a fixed random-chance trigger, ...) without touching
// LockAndSpinRoundHandler.
export class MinimumCountLockAndSpinTrigger<T extends string | number | symbol = string> implements LockAndSpinTriggering<T> {
    private readonly minimumCount: number;

    constructor(minimumCount: number) {
        if (!Number.isSafeInteger(minimumCount) || minimumCount <= 0) throw new Error("minimumCount must be a positive safe integer.");
        this.minimumCount = minimumCount;
    }

    public isStatelessForSessionRestoration(): boolean {
        return this.constructor === MinimumCountLockAndSpinTrigger;
    }

    public isTriggered(candidates: readonly LockedSpinSymbol<T>[]): boolean {
        return candidates.length >= this.minimumCount;
    }
}
