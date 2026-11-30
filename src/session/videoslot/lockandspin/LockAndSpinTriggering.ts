import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";

// Decides whether a base (non-feature) spin's own collectible candidates are enough to trigger a Hold &
// Win/Lock & Spin run. Only ever consulted by LockAndSpinRoundHandler on a spin where the feature isn't
// already active — once active, every subsequent respin locks whatever LockAndSpinCollecting finds with no
// further threshold at all (see LockAndSpinRoundHandler's own doc comment), so this interface has no say
// over respin-time collection, only over whether a feature run starts in the first place.
export interface LockAndSpinTriggering<T extends string | number | symbol = string> {
    isTriggered(candidates: readonly LockedSpinSymbol<T>[]): boolean;
}
