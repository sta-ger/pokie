import type {BuildableFromSessionState} from "../../BuildableFromSessionState.js";
import type {ConvertableToSessionState} from "../../ConvertableToSessionState.js";
import type {StakeAmountDetermining} from "../../StakeAmountDetermining.js";
import {
    isSessionStateRestorable,
    resolveSessionStateSchema,
    type SessionStateRestoring,
    type SessionStateSchema,
} from "../../SessionStateRestoring.js";
import {AbstractVideoSlotSessionDecorator} from "../AbstractVideoSlotSessionDecorator.js";
import type {VideoSlotSessionHandling} from "../VideoSlotSessionHandling.js";
import {LegacyWinComponent} from "../winevaluation/LegacyWinComponent.js";
import {WinEvaluationResult} from "../winevaluation/WinEvaluationResult.js";

export type VideoSlotWithMaxWinSessionState = {
    roundPaid: number;
    roundWin: number;
    base?: unknown;
};

/**
 * Caps the total credited payout (and cumulative reported win) of one paid logical round at
 * `maxWinMultiple × bet`. The decorator sits outside every feature layer, so a free-games round,
 * a Lock & Spin round and an ordinary spin are all capped at the same round boundary. Base screens
 * keep their own per-spin win components; the cap is enforced on the settled payout/credits that
 * the runtime and simulation actually consume.
 */
export class VideoSlotWithMaxWinSession<T extends string | number | symbol = string>
    extends AbstractVideoSlotSessionDecorator<T>
    implements
        ConvertableToSessionState<VideoSlotWithMaxWinSessionState>,
        BuildableFromSessionState<VideoSlotWithMaxWinSessionState>,
        StakeAmountDetermining,
        SessionStateRestoring {
    private readonly maxWinMultiple: number;
    private roundPaid = 0;
    private roundWin = 0;
    private roundCap = 0;
    private stepPaid?: number;
    private stepWin?: number;

    constructor(baseSession: VideoSlotSessionHandling<T>, maxWinMultiple: number) {
        super(baseSession);
        if (!Number.isFinite(maxWinMultiple) || maxWinMultiple <= 0) throw new Error("Max-win multiplier must be a finite positive number.");
        this.maxWinMultiple = maxWinMultiple;
    }

    public getMaxWinMultiple(): number {
        return this.maxWinMultiple;
    }

    public override createStepRollback(): () => void {
        const rollback = super.createStepRollback();
        const roundPaid = this.roundPaid;
        const roundWin = this.roundWin;
        const roundCap = this.roundCap;
        const stepPaid = this.stepPaid;
        const stepWin = this.stepWin;
        return () => {
            rollback();
            this.roundPaid = roundPaid;
            this.roundWin = roundWin;
            this.roundCap = roundCap;
            this.stepPaid = stepPaid;
            this.stepWin = stepWin;
        };
    }

    public override play(): void {
        if (!this.canPlayNextGame()) return;
        // A paid entry starts a new logical round; every feature continuation keeps the same cap.
        if (!this.hasPendingLogicalRound()) {
            this.roundPaid = 0;
            this.roundWin = 0;
            this.roundCap = this.maxWinMultiple * this.getBet();
        }
        this.stepPaid = undefined;
        this.stepWin = undefined;
        this.executeStep(() => this.baseSession.play());
    }

    public getStakeAmount(): number {
        return (this.baseSession as Partial<StakeAmountDetermining>).getStakeAmount?.() ?? this.baseSession.getBet();
    }

    public getPayoutAmount(): number | undefined {
        const raw = this.baseSession.getPayoutAmount?.();
        if (raw === undefined) return undefined;
        if (this.stepPaid !== undefined) return this.stepPaid;
        const remaining = Math.max(0, this.roundCap - this.roundPaid);
        const paid = Math.min(raw, remaining);
        this.roundPaid += paid;
        this.stepPaid = paid;
        return paid;
    }

    public override getWinAmount(): number {
        if (!this.stepResultValid) return 0;
        const raw = this.baseSession.getWinAmount();
        if (this.stepPaid === undefined) return raw;
        if (this.stepWin !== undefined) return this.stepWin;
        const remaining = Math.max(0, this.roundCap - this.roundWin);
        const win = Math.min(raw, remaining);
        this.roundWin += win;
        this.stepWin = win;
        return win;
    }

    public override getWinEvaluationResult(): WinEvaluationResult<T> {
        const base = this.baseSession.getWinEvaluationResult();
        const preCapWin = base.getTotalWin();
        const cappedWin = this.getWinAmount();
        if (cappedWin === preCapWin) return base;
        // The cap is a real payout adjustment, not a hidden display change. Keep the accepted win
        // explainable to reports and serializers with one explicit legacy component.
        return new WinEvaluationResult<T>({
            winComponents: [new LegacyWinComponent<T>(cappedWin, {maxWinCap: this.maxWinMultiple, preCapWin})],
            metadata: {...base.getMetadata(), maxWinCap: this.maxWinMultiple, preCapWin},
            auditTrail: base.getAuditTrail(),
        });
    }

    public getSessionStateSchema(): SessionStateSchema {
        return {kind: "max-win", maxWinMultiple: this.maxWinMultiple, base: resolveSessionStateSchema(this.baseSession)};
    }

    public isSessionStateRestorable(): boolean {
        return this.constructor === VideoSlotWithMaxWinSession && isSessionStateRestorable(this.baseSession);
    }

    public toSessionState(): VideoSlotWithMaxWinSessionState {
        const state: VideoSlotWithMaxWinSessionState = {roundPaid: this.roundPaid, roundWin: this.roundWin};
        if (this.supportsState(this.baseSession)) state.base = this.baseSession.toSessionState();
        return state;
    }

    public validateSessionState(state: unknown): void {
        const value = state as VideoSlotWithMaxWinSessionState;
        if (typeof value !== "object" || value === null ||
            !Number.isFinite(value.roundPaid) || value.roundPaid < 0 ||
            !Number.isFinite(value.roundWin) || value.roundWin < 0 ||
            (value.base !== undefined && !this.supportsStateValidation(this.baseSession))) {
            throw new Error("Invalid max-win executable state.");
        }
        const base = this.baseSession as VideoSlotSessionHandling<T> & {validateSessionState?: (state: unknown) => void};
        if (value.base !== undefined) base.validateSessionState?.(value.base);
    }

    public fromSessionState(state: VideoSlotWithMaxWinSessionState): this {
        this.validateSessionState(state);
        if (state.base !== undefined && this.supportsStateRestore(this.baseSession)) this.baseSession.fromSessionState(state.base);
        this.roundPaid = state.roundPaid;
        this.roundWin = state.roundWin;
        this.stepPaid = undefined;
        this.stepWin = undefined;
        this.stepResultValid = true;
        return this;
    }

    private supportsState(session: VideoSlotSessionHandling<T>): session is VideoSlotSessionHandling<T> & ConvertableToSessionState<unknown> {
        return typeof (session as Partial<ConvertableToSessionState<unknown>>).toSessionState === "function";
    }

    private supportsStateValidation(session: VideoSlotSessionHandling<T>): session is VideoSlotSessionHandling<T> & SessionStateRestoring {
        return typeof (session as Partial<SessionStateRestoring>).validateSessionState === "function";
    }

    private supportsStateRestore(session: VideoSlotSessionHandling<T>): session is VideoSlotSessionHandling<T> & BuildableFromSessionState<unknown> {
        return typeof (session as Partial<BuildableFromSessionState<unknown>>).fromSessionState === "function";
    }
}
