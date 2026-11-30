import {SymbolSetLockAndSpinCollector} from "./SymbolSetLockAndSpinCollector.js";
import {MinimumCountLockAndSpinTrigger} from "./MinimumCountLockAndSpinTrigger.js";
import {SumWithMultiplierLockAndSpinPayoutAggregator} from "./SumWithMultiplierLockAndSpinPayoutAggregator.js";
import {rejectScreenGeometry} from "../coordinates/projectSymbolsCombination.js";
import {emptyLockAndSpinBaseRoundResult, type LockAndSpinBaseRoundResult} from "./LockAndSpinBaseRoundResult.js";
import type {LockAndSpinCollecting} from "./LockAndSpinCollecting.js";
import type {LockAndSpinPayoutAggregating} from "./LockAndSpinPayoutAggregating.js";
import type {LockAndSpinRoundHandling} from "./LockAndSpinRoundHandling.js";
import type {LockAndSpinTriggering} from "./LockAndSpinTriggering.js";
import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";
import type {VideoSlotWithLockAndSpinSessionHandling} from "./VideoSlotWithLockAndSpinSessionHandling.js";

/** The built-in progression rule; collectors and payout collaborators remain replaceable. */
export function resolveLockAndSpinProgression(initialRespins: number, priorRemaining: number, newlyCollected: number, boardFull: boolean, entry = false) {
    const remaining = entry || newlyCollected > 0 ? initialRespins : priorRemaining - 1;
    const completed = boardFull || remaining <= 0;
    return {remaining, completed};
}

// The actual Lock & Spin state machine — see LockAndSpinRoundHandling's own doc comment for why
// this lives in a separate, replaceable collaborator rather than in VideoSlotWithLockAndSpinSession itself.
//
// - **Trigger**: only checked while the feature isn't already active. The just-played spin's own grid is
//   run through "collector" (against an empty locked set — every collectible position on this spin counts
//   as a candidate); "trigger" decides whether that candidate set is enough to start the feature. Nothing
//   is locked, and no respins are granted, for a base spin that doesn't trigger.
// - **Locked symbols/positions**: once active, every respin's grid is run through the same "collector",
//   this time against the feature's own current locked set — collector implementations must never return a
//   position already present in it (see LockAndSpinCollecting's own doc comment), so every element it
//   returns is unconditionally newly locked and simply appended.
// - **Respin reset on new collect**: any respin that newly locks at least one symbol resets
//   respinsRemaining back to "initialRespins" (a reset, not a "+1" grant — the same number configured for
//   the initial trigger is reused as the reset value, which is what "configurable initial respins" means
//   for both cases at once). A respin that locks nothing decrements respinsRemaining by exactly 1.
// - **Feature completion**: whichever happens first — the grid fills completely (locked.length reaches
//   reelsNumber * reelsSymbolsNumber, checked even right after the triggering spin itself, in the rare case
//   a trigger alone fills the board) or respinsRemaining reaches 0 with nothing newly locked that respin.
//   On completion, "payoutAggregator" folds the final locked set (at the bet the feature was triggered at)
//   into a single payout, credited once, and the feature deactivates.
// - **Outcome reporting**: every single call to afterRoundPlayed() ends by writing exactly one
//   LockAndSpinRoundOutcome — "ordinary" for a spin the feature had no say in (including the triggering spin
//   itself, whenever it doesn't *also* immediately complete the feature), "suppressed" for a respin whose
//   own wrapped-paytable win was collected then discarded without completing anything, or "completed" for
//   the one round — a respin, or, rarely, the triggering spin alone filling the whole board — that ends the
//   feature. See LockAndSpinRoundOutcome's own doc comment for why this must be explicit state, not derived
//   from isLockAndSpinActive() after the fact.
// - Every zero-stake respin restores credits to creditsBeforePlay first (mirrors FreeGamesRoundHandler's
//   own handling of its own zero-stake rounds) — whatever the wrapped session's own ordinary paytable
//   evaluation produced for that respin's reel strip is deliberately never paid out directly; only this
//   handler's own payoutAggregator result is, and only once, at completion.
// - **Backward compatibility**: afterRoundPlayed()'s "baseRoundResult" parameter is optional (see
//   LockAndSpinRoundHandling's own doc comment) — a caller still using the original 2-argument shape gets
//   emptyLockAndSpinBaseRoundResult() substituted in automatically. The only observable difference for such a
//   caller: a triggering spin that doesn't immediately complete is unaffected either way (its outcome is
//   still "ordinary", answered from the wrapped session directly, never from this parameter at all), but a
//   triggering spin that *does* immediately complete (the rare board-full-at-trigger case) will report
//   baseWinAmount 0 instead of that spin's real win — a conservative degradation, never a wrong-direction one
//   (it undercounts a rare edge case rather than ever fabricating or double-counting a win).
export class LockAndSpinRoundHandler<T extends string | number | symbol = string> implements LockAndSpinRoundHandling<T> {
    private readonly initialRespins: number;
    private readonly collector: LockAndSpinCollecting<T>;
    private readonly trigger: LockAndSpinTriggering<T>;
    private readonly payoutAggregator: LockAndSpinPayoutAggregating<T>;

    constructor(initialRespins: number, collector: LockAndSpinCollecting<T>, trigger: LockAndSpinTriggering<T>, payoutAggregator: LockAndSpinPayoutAggregating<T>) {
        if (!Number.isSafeInteger(initialRespins) || initialRespins <= 0) {
            throw new Error(`LockAndSpinRoundHandler requires initialRespins to be a positive safe integer, got ${String(initialRespins)}.`);
        }
        this.initialRespins = initialRespins;
        this.collector = collector;
        this.trigger = trigger;
        this.payoutAggregator = payoutAggregator;
    }

    public getRestorationConfig() {
        if (this.constructor !== LockAndSpinRoundHandler || !(this.collector instanceof SymbolSetLockAndSpinCollector) ||
            !(this.trigger instanceof MinimumCountLockAndSpinTrigger) || !this.trigger.isStatelessForSessionRestoration() ||
            !(this.payoutAggregator instanceof SumWithMultiplierLockAndSpinPayoutAggregator) || !this.payoutAggregator.isStatelessForSessionRestoration()) return undefined;
        const symbolEffects = this.collector.getRestorationEffects();
        return symbolEffects ? {initialRespins: this.initialRespins, symbolEffects} : undefined;
    }

    // A completed feature leaves its own payout/locked set visible for the round that just finished it to
    // report — clear both before a fresh, unrelated round starts, mirroring FreeGamesRoundHandler's own
    // "clear stale state before a new round" reset. A no-op on every round except the one right after a
    // completion (including the very first round ever played, where payout is already 0). Deliberately
    // never touches getLockAndSpinLastRoundOutcome() — afterRoundPlayed() always overwrites it unconditionally
    // on every path, so there is nothing stale to clear there.
    public beforeRoundPlayed(session: VideoSlotWithLockAndSpinSessionHandling<T>): void {
        if (!session.isLockAndSpinActive() && (session.getLockAndSpinPayout() !== 0 || session.getLockedSpinSymbols().length > 0)) {
            session.setLockAndSpinPayout(0);
            session.setLockedSpinSymbols([]);
        }
    }

    public afterRoundPlayed(
        session: VideoSlotWithLockAndSpinSessionHandling<T>,
        creditsBeforePlay: number,
        baseRoundResult: LockAndSpinBaseRoundResult<T> = emptyLockAndSpinBaseRoundResult<T>(),
    ): void {
        rejectScreenGeometry(session, "LockAndSpin");
        const grid = session.getSymbolsCombination().toMatrix();

        if (!session.isLockAndSpinActive()) {
            const candidates = this.collector.collect(grid, []);
            if (!this.trigger.isTriggered(candidates)) {
                session.setLockAndSpinLastRoundOutcome({kind: "ordinary"});
                return;
            }
            session.setLockAndSpinEntryBet?.(session.getBet());
            session.setLockAndSpinActive(true);
            session.setLockedSpinSymbols(candidates);
            const next = resolveLockAndSpinProgression(this.initialRespins, 0, candidates.length, this.isBoardFull(session, candidates), true);
            session.setLockAndSpinRespinsRemaining(next.remaining);
            if (next.completed) {
                // The triggering spin alone filled the board — its own result was never touched (a normal
                // paid spin, not a respin), so it genuinely contributes alongside the feature payout.
                this.complete(session, baseRoundResult);
            } else {
                session.setLockAndSpinLastRoundOutcome({kind: "ordinary"});
            }
            return;
        }

        // A live respin never charges (see VideoSlotWithLockAndSpinSession.getStakeAmount()) — restore
        // whatever the wrapped session's own paytable evaluation of this respin's reel strip added before
        // this handler's own collect/lock/respin logic runs. That discarded result never contributes to this
        // round's own outcome either way, completion or not — hence the empty base round result passed to
        // complete() below, ignoring "baseRoundResult" entirely for this branch.
        session.setCreditsAmount(creditsBeforePlay);

        const alreadyLocked = session.getLockedSpinSymbols();
        const newlyCollected = this.collector.collect(grid, alreadyLocked);
        const locked = newlyCollected.length > 0 ? [...alreadyLocked, ...newlyCollected] : alreadyLocked;
        session.setLockedSpinSymbols(locked);

        const next = resolveLockAndSpinProgression(this.initialRespins, session.getLockAndSpinRespinsRemaining(), newlyCollected.length, this.isBoardFull(session, locked));
        session.setLockAndSpinRespinsRemaining(next.remaining);

        if (next.completed) {
            this.complete(session, emptyLockAndSpinBaseRoundResult<T>());
        } else {
            session.setLockAndSpinLastRoundOutcome({kind: "suppressed"});
        }
    }

    private complete(session: VideoSlotWithLockAndSpinSessionHandling<T>, baseRoundResult: LockAndSpinBaseRoundResult<T>): void {
        const lockedSymbols = session.getLockedSpinSymbols();
        const payout = this.payoutAggregator.aggregate(lockedSymbols, session.getLockAndSpinEntryBet?.() ?? session.getBet());
        const balance = session.getCreditsAmount() + payout;
        const totalWin = baseRoundResult.winEvaluationResult.getTotalWin() + payout;
        if (!Number.isFinite(payout) || !Number.isFinite(balance) || !Number.isFinite(totalWin)) throw new Error("LockAndSpin payout or balance overflow.");
        session.setLockAndSpinPayout(payout);
        session.setCreditsAmount(balance);
        session.setLockAndSpinActive(false);
        session.setLockAndSpinRespinsRemaining(0);
        session.setLockAndSpinLastRoundOutcome({
            kind: "completed",
            baseWinAmount: baseRoundResult.winEvaluationResult.getTotalWin(),
            payout,
            lockedSymbols,
            baseRoundResult,
        });
    }

    private isBoardFull(session: VideoSlotWithLockAndSpinSessionHandling<T>, locked: readonly LockedSpinSymbol<T>[]): boolean {
        return locked.length >= session.getReelsNumber() * session.getReelsSymbolsNumber();
    }
}
