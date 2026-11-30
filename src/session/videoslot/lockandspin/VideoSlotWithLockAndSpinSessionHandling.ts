import type {VideoSlotSessionHandling} from "../VideoSlotSessionHandling.js";
import type {LockAndSpinStateDetermining} from "./LockAndSpinStateDetermining.js";
import type {LockAndSpinStateSetting} from "./LockAndSpinStateSetting.js";

// Mirrors VideoSlotWithFreeGamesSessionHandling's own composition shape.
export interface VideoSlotWithLockAndSpinSessionHandling<T extends string | number | symbol = string>
    extends VideoSlotSessionHandling<T>,
        LockAndSpinStateDetermining<T>,
        LockAndSpinStateSetting<T> {}
