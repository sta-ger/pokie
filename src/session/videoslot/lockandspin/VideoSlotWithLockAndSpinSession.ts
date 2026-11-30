import type {PayoutAmountDetermining} from "../../PayoutAmountDetermining.js";
import {captureWinEvaluation, restoreWinEvaluation} from "../winevaluation/WinEvaluationSnapshot.js";
import {isSessionStateRestorable, resolveSessionStateSchema, type SessionStateRestoring, type SessionStateSchema} from "../../SessionStateRestoring.js";
import {validateExecutableState} from "../../../runtime/validateExecutableState.js";
import {rejectScreenGeometry} from "../coordinates/projectSymbolsCombination.js";
import type {BuildableFromSessionState} from "../../BuildableFromSessionState.js";
import type {ConvertableToSessionState} from "../../ConvertableToSessionState.js";
import type {SimulationCategoryDetermining} from "../../SimulationCategoryDetermining.js";
import type {StakeAmountDetermining} from "../../StakeAmountDetermining.js";
import {AbstractVideoSlotSessionDecorator} from "../AbstractVideoSlotSessionDecorator.js";
import {SymbolOverlayTransformer} from "../combinations/SymbolOverlayTransformer.js";
import {SymbolsCombination} from "../combinations/SymbolsCombination.js";
import type {SymbolsCombinationDescribing} from "../combinations/SymbolsCombinationDescribing.js";
import type {VideoSlotSessionHandling} from "../VideoSlotSessionHandling.js";
import {ValueWinComponent} from "../winevaluation/ValueWinComponent.js";
import {WinEvaluationResult} from "../winevaluation/WinEvaluationResult.js";
import type {WinningLineDescribing} from "../WinningLineDescribing.js";
import type {WinningScatterDescribing} from "../WinningScatterDescribing.js";
import {WinningValue} from "../WinningValue.js";
import type {LockAndSpinBaseRoundResult} from "./LockAndSpinBaseRoundResult.js";
import type {LockAndSpinCollecting} from "./LockAndSpinCollecting.js";
import type {LockAndSpinPayoutAggregating} from "./LockAndSpinPayoutAggregating.js";
import {LockAndSpinRoundHandler} from "./LockAndSpinRoundHandler.js";
import type {LockAndSpinRoundHandling} from "./LockAndSpinRoundHandling.js";
import type {LockAndSpinRoundOutcome} from "./LockAndSpinRoundOutcome.js";
import type {LockAndSpinTriggering} from "./LockAndSpinTriggering.js";
import type {LockedSpinSymbol} from "./LockedSpinSymbol.js";
import {MinimumCountLockAndSpinTrigger} from "./MinimumCountLockAndSpinTrigger.js";
import {SumWithMultiplierLockAndSpinPayoutAggregator} from "./SumWithMultiplierLockAndSpinPayoutAggregator.js";
import {SymbolSetLockAndSpinCollector} from "./SymbolSetLockAndSpinCollector.js";
import type {VideoSlotWithLockAndSpinSessionHandling} from "./VideoSlotWithLockAndSpinSessionHandling.js";
import type {VideoSlotWithLockAndSpinSessionState} from "./VideoSlotWithLockAndSpinSessionState.js";

// A locked symbol whose own effect is specifically a flat "value" contribution (as opposed to a
// "multiplier") — narrowed once here so buildCompletedWinEvaluationResult() below doesn't need an inline
// cast at every use.
function isValueLocked<T extends string | number | symbol>(
    locked: LockedSpinSymbol<T>,
): locked is LockedSpinSymbol<T> & {effect: {kind: "value"; amount: number}} {
    return locked.effect.kind === "value";
}

// A first-class Lock & Spin mechanic, composed onto any existing VideoSlotSessionHandling
// exactly the way VideoSlotWithFreeGamesSession composes free games — via decoration, not by changing
// VideoSlotSession itself: composed from existing primitives (SymbolOverlayTransformer for rendering locked
// positions, the same
// ConvertableToSessionState/BuildableFromSessionState/StakeAmountDetermining/SimulationCategoryDetermining
// optional contracts every other feature decorator already uses). Stackable both ways: wraps any
// VideoSlotSessionHandling (including an already-decorated one), and — since it implements
// ConvertableToSessionState/BuildableFromSessionState with the same "base?: unknown" nesting convention
// VideoSlotWithBetModesSession established — can itself be wrapped by something else that also nests state
// this way.
//
// All the actual trigger/lock/respin/completion/payout logic lives in the injected LockAndSpinRoundHandling
// collaborator (default LockAndSpinRoundHandler) — this class is purely the composition point: constructor
// wiring, delegating play()/canPlayNextGame() the same way VideoSlotWithFreeGamesSession delegates to
// FreeGamesRoundHandling, and exposing/persisting the handler's own state via
// LockAndSpinStateDetermining/Setting. A different respin rule, trigger rule, symbol-value configuration, or
// payout formula is a new/replaced collaborator, never a change to this class.
export class VideoSlotWithLockAndSpinSession<T extends string | number | symbol = string>
    extends AbstractVideoSlotSessionDecorator<T>
    implements
        VideoSlotWithLockAndSpinSessionHandling<T>,
        ConvertableToSessionState<VideoSlotWithLockAndSpinSessionState<T>>,
        BuildableFromSessionState<VideoSlotWithLockAndSpinSessionState<T>>,
        StakeAmountDetermining,
        SimulationCategoryDetermining, SessionStateRestoring {
    private readonly roundHandler: LockAndSpinRoundHandling<T>;
    private readonly overlayTransformer = new SymbolOverlayTransformer();
    private entryBet = 0;
    private active = false;
    private lockedSymbols: readonly LockedSpinSymbol<T>[] = [];
    private respinsRemaining = 0;
    private payout = 0;
    private lastRoundOutcome: LockAndSpinRoundOutcome<T> = {kind: "ordinary"};

    constructor(
        baseSession: VideoSlotSessionHandling<T>,
        initialRespins = 3,
        collector: LockAndSpinCollecting<T> = new SymbolSetLockAndSpinCollector<T>({}),
        trigger: LockAndSpinTriggering<T> = new MinimumCountLockAndSpinTrigger<T>(6),
        payoutAggregator: LockAndSpinPayoutAggregating<T> = new SumWithMultiplierLockAndSpinPayoutAggregator<T>(),
        roundHandler: LockAndSpinRoundHandling<T> = new LockAndSpinRoundHandler<T>(initialRespins, collector, trigger, payoutAggregator),
    ) {
        super(baseSession);
        let schema = resolveSessionStateSchema(baseSession);
        while ("base" in schema) schema = schema.base;
        if (schema.kind === "seeded-video-slot" && schema.modifiers) throw new Error("Authored screen modifiers cannot combine with LockAndSpin.");
        this.roundHandler = roundHandler;
    }

    public override createStepRollback(): () => void {
        const rollback = super.createStepRollback();
        const entryBet = this.entryBet;
        const active = this.active;
        const lockedSymbols = this.lockedSymbols;
        const respinsRemaining = this.respinsRemaining;
        const payout = this.payout;
        const lastRoundOutcome = this.lastRoundOutcome;
        return () => {
            rollback();
            this.entryBet = entryBet;
            this.active = active;
            this.lockedSymbols = lockedSymbols;
            this.respinsRemaining = respinsRemaining;
            this.payout = payout;
            this.lastRoundOutcome = lastRoundOutcome;
        };
    }

    public getLockAndSpinEntryBet(): number {
        return this.entryBet;
    }
    public setLockAndSpinEntryBet(bet: number): void {
        this.entryBet = bet;
    }

    public override hasPendingLogicalRound(): boolean {
        return this.active || super.hasPendingLogicalRound();
    }

    public getSessionStateSchema(): SessionStateSchema {
        const config = this.roundHandler instanceof LockAndSpinRoundHandler ? this.roundHandler.getRestorationConfig() : undefined;
        return config ? {kind: "lock-and-spin", bets: this.getAvailableBets(), reels: this.getReelsNumber(), rows: this.getReelsSymbolsNumber(),
            initialRespins: config.initialRespins, symbolEffects: config.symbolEffects, base: resolveSessionStateSchema(this.baseSession)} : {kind: "custom"};
    }

    public isSessionStateRestorable(): boolean {
        return this.constructor === VideoSlotWithLockAndSpinSession && this.getSessionStateSchema().kind === "lock-and-spin" && !this.hasIncompatibleBase() && isSessionStateRestorable(this.baseSession);
    }

    public validateSessionState(value: unknown): void {
        const schema = this.getSessionStateSchema();
        if (schema.kind === "custom") throw new Error("Custom LockAndSpin collaborators require their own complete state codec.");
        if (this.hasIncompatibleBase()) throw new Error("LockAndSpin must be inside bet modes and jackpot and cannot compete with free games.");
        validateExecutableState(value, schema, undefined, !isSessionStateRestorable(this.baseSession));
        (this.baseSession as VideoSlotSessionHandling<T> & SessionStateRestoring).validateSessionState?.((value as {base: unknown}).base);
    }

    public isLockAndSpinActive(): boolean {
        return this.active;
    }

    public setLockAndSpinActive(value: boolean): void {
        this.active = value;
    }

    public getLockedSpinSymbols(): readonly LockedSpinSymbol<T>[] {
        return this.lockedSymbols;
    }

    public setLockedSpinSymbols(value: readonly LockedSpinSymbol<T>[]): void {
        this.lockedSymbols = value;
    }

    public getLockAndSpinRespinsRemaining(): number {
        return this.respinsRemaining;
    }

    public setLockAndSpinRespinsRemaining(value: number): void {
        this.respinsRemaining = value;
    }

    public getLockAndSpinPayout(): number {
        return this.stepResultValid ? this.payout : 0;
    }

    public setLockAndSpinPayout(value: number): void {
        this.payout = value;
    }

    public getLockAndSpinLastRoundOutcome(): LockAndSpinRoundOutcome<T> {
        return this.stepResultValid ? this.lastRoundOutcome : {kind: "ordinary"};
    }

    public setLockAndSpinLastRoundOutcome(value: LockAndSpinRoundOutcome<T>): void {
        this.lastRoundOutcome = value;
    }

    public toSessionState(): VideoSlotWithLockAndSpinSessionState<T> {
        const state: VideoSlotWithLockAndSpinSessionState<T> = {
            lastOutcome: this.lastRoundOutcome.kind === "completed" ? {kind: "completed", baseWinAmount: this.lastRoundOutcome.baseWinAmount, payout: this.lastRoundOutcome.payout,
                baseEvaluation: captureWinEvaluation(this.lastRoundOutcome.baseRoundResult.winEvaluationResult), linesWinning: this.lastRoundOutcome.baseRoundResult.linesWinning, scattersWinning: this.lastRoundOutcome.baseRoundResult.scattersWinning} : {kind: this.lastRoundOutcome.kind},
            entryBet: this.entryBet,
            active: this.active,
            lockedSymbols: this.lockedSymbols,
            respinsRemaining: this.respinsRemaining,
            payout: this.payout,
        };
        if (this.supportsSessionStateCapture(this.baseSession)) {
            state.base = this.baseSession.toSessionState();
        }
        return state;
    }

    public fromSessionState(value: VideoSlotWithLockAndSpinSessionState<T>): this {
        if (this.hasIncompatibleBase()) throw new Error("LockAndSpin must be inside bet modes and jackpot and cannot compete with free games.");
        if (this.isSessionStateRestorable()) this.validateSessionState(value);
        // Validate the entire nested state before changing locks or credits.
        if (value.base !== undefined && this.supportsSessionStateRestore(this.baseSession)) this.baseSession.fromSessionState(value.base);
        const outcome = value.lastOutcome;
        if (outcome?.kind === "completed") {
            const evaluation = restoreWinEvaluation(outcome.baseEvaluation);
            this.lastRoundOutcome = {kind: "completed", baseWinAmount: outcome.baseWinAmount, payout: outcome.payout, lockedSymbols: value.lockedSymbols,
                baseRoundResult: {winEvaluationResult: evaluation, winningLines: Object.fromEntries(evaluation.getLineWins().map(c => [c.getId(), c.getWinningLine()])), winningScatters: Object.fromEntries(evaluation.getScatterWins().map(c => [c.getSymbolId(), c.getWinningScatter()])) as Record<T, WinningScatterDescribing<T>>, linesWinning: outcome.linesWinning, scattersWinning: outcome.scattersWinning}};
        } else this.lastRoundOutcome = {kind: outcome?.kind ?? "ordinary"};
        this.entryBet = value.entryBet ?? this.getBet();
        this.active = value.active;
        this.lockedSymbols = value.lockedSymbols;
        this.respinsRemaining = value.respinsRemaining;
        this.payout = value.payout;
        this.stepResultValid = true;
        return this;
    }

    public override canPlayNextGame(): boolean {
        return this.active || this.baseSession.canPlayNextGame();
    }

    public override validateScreenCoordinates(): void {
        super.validateScreenCoordinates();
        if (this.hasIncompatibleBase()) throw new Error("LockAndSpin must be inside bet modes and jackpot and cannot compete with free games.");
        rejectScreenGeometry({getScreenGeometry: () => this.getConfiguredScreenGeometry()}, "LockAndSpin");
    }

    public override play(): void {
        this.validateScreenCoordinates();
        this.executeStep(() => {
            // Mirrors the insufficient-funds guard in VideoSlotWithFreeGamesSession.play(): a plain paid spin
            // with insufficient credits must bail out here, before beforeRoundPlayed/afterRoundPlayed ever
            // run, so stale locked/respin state from a previous feature run can't be reprocessed.
            if (!this.canPlayNextGame()) {
                return false;
            }
            this.roundHandler.beforeRoundPlayed(this);
            const creditsBeforePlay = this.getCreditsAmount();
            // baseSession has no notion of Lock & Spin — front it with just enough credits to clear its own
            // canPlayNextGame() for a respin funded by an insufficient real balance; afterRoundPlayed always
            // restores creditsBeforePlay for an active (zero-stake) round; rollback also restores it on rejection.
            if (this.active && !this.baseSession.canPlayNextGame()) {
                this.baseSession.setCreditsAmount(this.baseSession.getBet());
            }
            this.baseSession.play();
            // Read directly off baseSession, never via this getters overridden below — those answer from
            // lastRoundOutcome, which roundHandler.afterRoundPlayed() is about to update for *this* round;
            // reading through them here would see the *previous* round's answer.
            const baseRoundResult: LockAndSpinBaseRoundResult<T> = {
                winEvaluationResult: this.baseSession.getWinEvaluationResult(),
                winningLines: this.baseSession.getWinningLines(),
                winningScatters: this.baseSession.getWinningScatters(),
                linesWinning: this.baseSession.getLinesWinning(),
                scattersWinning: this.baseSession.getScattersWinning(),
            };
            this.roundHandler.afterRoundPlayed(this, creditsBeforePlay, baseRoundResult);
            return true;
        });
    }

    // StakeAmountDetermining: a respin never charges a real stake — see LockAndSpinRoundHandler, which
    // restores credits to their pre-play value for exactly that case. Same condition canPlayNextGame() uses
    // to let such a spin through regardless of balance, kept as one source of truth.
    public getStakeAmount(): number {
        return this.active ? 0 : (this.baseSession as VideoSlotSessionHandling<T> & Partial<StakeAmountDetermining>).getStakeAmount?.() ?? this.getBet();
    }

    // Standard result API stabilization: reports what the *last played round* actually paid out, per
    // getLockAndSpinLastRoundOutcome() — never re-derived from isLockAndSpinActive() here (see
    // LockAndSpinRoundOutcome's own doc comment on why that would be wrong for both the triggering spin and
    // the completing respin). "ordinary" forwards straight to the wrapped session (a plain spin, or the
    // common case of a triggering spin that didn't also immediately complete the feature); "suppressed"
    // reports 0 (a respin's own wrapped-paytable win was collected then discarded, never actually paid);
    // "completed" reports baseWinAmount + payout — both components genuinely applied to credits this round
    // (see LockAndSpinRoundHandler.complete()).
    public getPayoutAmount(): number | undefined {
        if (this.constructor !== VideoSlotWithLockAndSpinSession || this.roundHandler.constructor !== LockAndSpinRoundHandler) return undefined;
        if (!this.stepResultValid) return 0;
        const base = (this.baseSession as Partial<PayoutAmountDetermining>).getPayoutAmount?.();
        if (this.lastRoundOutcome.kind === "ordinary") return base;
        // Feature suppression/release owns the built-in paytable accounting only.
        return base === this.baseSession.getWinAmount() ? this.getWinAmount() : undefined;
    }

    public override getWinAmount(): number {
        if (!this.stepResultValid) return 0;
        const outcome = this.lastRoundOutcome;
        if (outcome.kind === "ordinary") {
            return this.baseSession.getWinAmount();
        }
        if (outcome.kind === "suppressed") {
            return 0;
        }
        return outcome.baseWinAmount + outcome.payout;
    }

    // Same stabilization for the unified win-breakdown surface (see WinEvaluationResult): "ordinary"
    // forwards to the wrapped session unchanged; "suppressed" is a genuinely empty result (no wins to show
    // for a discarded respin); "completed" is built by buildCompletedWinEvaluationResult() below, coherent
    // with getWinAmount() above by construction (its own getTotalWin() always equals baseWinAmount + payout).
    public override getWinEvaluationResult(): WinEvaluationResult<T> {
        if (!this.stepResultValid) return new WinEvaluationResult<T>();
        const outcome = this.lastRoundOutcome;
        if (outcome.kind === "ordinary") {
            return this.baseSession.getWinEvaluationResult();
        }
        if (outcome.kind === "suppressed") {
            return new WinEvaluationResult<T>();
        }
        return this.buildCompletedWinEvaluationResult(outcome);
    }

    // Legacy result surfaces, made outcome-aware for the same reason getWinAmount()/getWinEvaluationResult()
    // are: "ordinary" delegates unchanged; "suppressed" and a respin-completed round hide the wrapped
    // session's own discarded lines/scatters entirely (they were never actually paid, see
    // LockAndSpinRoundHandler); an immediate trigger-time board-full completion preserves exactly the real
    // base win's own lines/scatters (captured in outcome.baseRoundResult — the Lock & Spin payout itself was
    // never a "line" or "scatter" win to begin with, it only ever surfaces via getWinningValues()-style
    // value-win vocabulary, i.e. through getWinEvaluationResult() above, not through these).
    public override getWinningLines(): Record<string, WinningLineDescribing<T>> {
        if (!this.stepResultValid) return {};
        const outcome = this.lastRoundOutcome;
        if (outcome.kind === "ordinary") {
            return this.baseSession.getWinningLines();
        }
        if (outcome.kind === "suppressed") {
            return {};
        }
        return outcome.baseRoundResult.winningLines;
    }

    public override getWinningScatters(): Record<T, WinningScatterDescribing<T>> {
        if (!this.stepResultValid) return {} as Record<T, WinningScatterDescribing<T>>;
        const outcome = this.lastRoundOutcome;
        if (outcome.kind === "ordinary") {
            return this.baseSession.getWinningScatters();
        }
        if (outcome.kind === "suppressed") {
            return {} as Record<T, WinningScatterDescribing<T>>;
        }
        return outcome.baseRoundResult.winningScatters;
    }

    public override getLinesWinning(): number {
        if (!this.stepResultValid) return 0;
        const outcome = this.lastRoundOutcome;
        if (outcome.kind === "ordinary") {
            return this.baseSession.getLinesWinning();
        }
        if (outcome.kind === "suppressed") {
            return 0;
        }
        return outcome.baseRoundResult.linesWinning;
    }

    public override getScattersWinning(): number {
        if (!this.stepResultValid) return 0;
        const outcome = this.lastRoundOutcome;
        if (outcome.kind === "ordinary") {
            return this.baseSession.getScattersWinning();
        }
        if (outcome.kind === "suppressed") {
            return 0;
        }
        return outcome.baseRoundResult.scattersWinning;
    }

    // SimulationCategoryDetermining: the triggering spin itself is a genuine base-game round (it charges a
    // real stake — getStakeAmount() only reports 0 once "active" flips true, which happens after this
    // spin's own outcome is already decided), so it's reported as "base", the same fallback name
    // StakeBasedSimulationRoundCategoryDeterminer would already infer from getStakeAmount() > 0 — this
    // override only matters for actually distinguishing respins from the generic "freeGames" label that
    // fallback would otherwise apply, since Lock & Spin is a distinct mechanic worth its own simulation
    // breakdown bucket.
    public getSimulationCategory(): string {
        return this.active ? "lockAndSpin" : "base";
    }

    // Renders the feature's own accumulated locked positions back onto whatever grid the wrapped session
    // most recently generated, via SymbolOverlayTransformer — the composable building block this whole
    // decorator is built on. Without this, a respin's own getSymbolsCombination() would only ever show that
    // respin's fresh random landing, losing every symbol locked on earlier respins.
    public override getSymbolsCombination(): SymbolsCombinationDescribing<T> {
        if (this.lockedSymbols.length === 0) {
            return this.baseSession.getSymbolsCombination();
        }
        const overlaid = this.overlayTransformer.overlay(
            this.baseSession.getSymbolsCombination().toMatrix() as T[][],
            this.lockedSymbols.map((locked) => ({position: [...locked.position], symbolId: locked.symbolId})),
        );
        return new SymbolsCombination<T>().fromMatrix(overlaid);
    }

    // Reconstructs a coherent win-component breakdown for a "completed" outcome: every locked "value"
    // symbol becomes its own ValueWinComponent, attributed a proportional share of "payout" (amount /
    // sum-of-raw-amounts) — this is what keeps the reconstruction's own getTotalWin() equal to "payout"
    // exactly by construction, regardless of what formula the injected LockAndSpinPayoutAggregating actually
    // used internally (this class has no visibility into that; proportional attribution is honest about
    // being an attribution of the authoritative total, not a claim of reproducing the aggregator's own
    // arithmetic). Locked "multiplier" symbols contribute no component of their own (they scale, they don't
    // themselves pay) — noted in metadata instead. A payout with no locked "value" symbols at all (e.g. an
    // aggregator paying purely off multiplier symbols, or a zero-locked-value edge case) falls back to one
    // component spanning every locked position, so the total is still never silently dropped.
    // "baseWinAmount"/"baseRoundResult" only ever contribute real components (rather than nothing) for the
    // rare immediate-trigger-board-full case — see LockAndSpinRoundHandler.afterRoundPlayed's own comment on
    // why a respin's own result is always the empty fallback by the time it reaches here.
    //
    // Floating-point exactness: proportional shares (amount / rawSum * payout) don't generally sum back to
    // exactly "payout" — IEEE754 division/multiplication rounding accumulates across N-1 independently
    // computed shares. Every component except the *last* uses the proportional formula; the last is instead
    // assigned whatever payout still isn't accounted for (payout - sum of the others, in the same left-to-
    // right order getTotalWin() itself reduces in) — this is what guarantees featureValueWins' own total is
    // exactly "payout", not merely close to it, regardless of how unevenly "payout" divides among the locked
    // value symbols. The residual always lands on the *last* locked symbol in collection order — the same
    // order every time for the same locked set, never randomized or dependent on iteration/hash order.
    private hasIncompatibleBase(): boolean {
        return this.getCompositionError("lock-and-spin") !== undefined;
    }

    private buildCompletedWinEvaluationResult(outcome: Extract<LockAndSpinRoundOutcome<T>, {kind: "completed"}>): WinEvaluationResult<T> {
        const valueLocked = outcome.lockedSymbols.filter(isValueLocked<T>);
        const rawSum = valueLocked.reduce((sum, locked) => sum + locked.effect.amount, 0);
        const featureValueWins: ValueWinComponent<T>[] = [];

        if (outcome.payout > 0 && valueLocked.length > 0 && rawSum > 0) {
            let allocated = 0;
            valueLocked.forEach((locked, index) => {
                const isLast = index === valueLocked.length - 1;
                const share = isLast ? outcome.payout - allocated : (locked.effect.amount / rawSum) * outcome.payout;
                allocated += share;
                featureValueWins.push(new ValueWinComponent<T>(new WinningValue<T>(locked.symbolId, [[...locked.position]], share)));
            });
        } else if (outcome.payout > 0 && outcome.lockedSymbols.length > 0) {
            const attributedTo = outcome.lockedSymbols[outcome.lockedSymbols.length - 1];
            featureValueWins.push(
                new ValueWinComponent<T>(
                    new WinningValue<T>(
                        attributedTo.symbolId,
                        outcome.lockedSymbols.map((locked) => [...locked.position]),
                        outcome.payout,
                    ),
                ),
            );
        }

        return new WinEvaluationResult<T>({
            winComponents: [...outcome.baseRoundResult.winEvaluationResult.getWinComponents(), ...featureValueWins],
            metadata: {
                lockAndSpin: {
                    baseWinAmount: outcome.baseWinAmount,
                    payout: outcome.payout,
                    lockedSymbols: outcome.lockedSymbols,
                },
            },
        });
    }

    private supportsSessionStateCapture(session: VideoSlotSessionHandling<T>): session is VideoSlotSessionHandling<T> & ConvertableToSessionState {
        return typeof (session as Partial<ConvertableToSessionState>).toSessionState === "function";
    }

    private supportsSessionStateRestore(session: VideoSlotSessionHandling<T>): session is VideoSlotSessionHandling<T> & BuildableFromSessionState {
        return typeof (session as Partial<BuildableFromSessionState>).fromSessionState === "function";
    }
}
