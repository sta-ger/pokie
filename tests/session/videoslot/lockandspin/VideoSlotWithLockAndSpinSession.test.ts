import {existingMechanicsBlueprint, generatedMechanicsGame, mechanicsSession} from "../../../contracts/fixtures/ExistingMechanicsGame.js";
import {
    AUTHORED_MECHANIC_CATALOG,
    buildRoundRecordFromSession,
    GameBlueprintValidator,
    observeVideoSlotFeatures,
    VideoSlotSessionSerializer,
    type VideoSlotWithLockAndSpinSessionHandling,
    AggregateSimulationRunner,
    MinimumCountLockAndSpinTrigger,
    SumWithMultiplierLockAndSpinPayoutAggregator,
    SymbolsCombination,
    SymbolSetLockAndSpinCollector,
    ValueWinComponent,
    VideoSlotWithLockAndSpinSession,
    WinEvaluationResult,
    WinningValue,
    type BuildableFromSessionState,
    type ConvertableToSessionState,
    type LockAndSpinPayoutAggregating,
    type VideoSlotSessionHandling,
    type VideoSlotWithLockAndSpinSessionState,
    type WinningLineDescribing,
} from "@fromstan/pokie";

// A scripted, fully-controllable VideoSlotSessionHandling double: play() advances through a fixed sequence
// of grids (repeating the last one if the script runs out), decrementing credits by the bet and crediting
// back whatever this spin's own scripted win is (parallel "wins" array, defaulting to all-0) — mirroring
// real VideoSlotSession accounting (debit bet, credit winAmount) closely enough for these tests without
// needing a full random combinations generator stack. Also implements ConvertableToSessionState/
// BuildableFromSessionState (capturing just {credits}) so the decorator's own "base?: unknown" nesting
// convention (see VideoSlotWithLockAndSpinSessionState) has something real to exercise.
class ScriptedFakeVideoSlotSession implements VideoSlotSessionHandling<string>, ConvertableToSessionState<{credits: number}>, BuildableFromSessionState<{credits: number}> {
    private readonly grids: string[][][];
    private readonly wins: number[];
    private cursor = -1;
    private credits: number;
    private readonly bet: number;
    private readonly reelsNumber: number;
    private readonly reelsSymbolsNumber: number;

    constructor(grids: string[][][], options: {credits?: number; bet?: number; wins?: number[]} = {}) {
        this.grids = grids;
        this.wins = options.wins ?? grids.map(() => 0);
        this.credits = options.credits ?? 1000;
        this.bet = options.bet ?? 1;
        this.reelsNumber = grids[0].length;
        this.reelsSymbolsNumber = grids[0][0].length;
    }

    public toSessionState(): {credits: number} {
        return {credits: this.credits};
    }

    public fromSessionState(value: {credits: number}): this {
        this.credits = value.credits;
        return this;
    }

    public getCreditsAmount(): number {
        return this.credits;
    }

    public setCreditsAmount(value: number): void {
        this.credits = value;
    }

    public getBet(): number {
        return this.bet;
    }

    public setBet(): void {
        /* not exercised by these tests */
    }

    public canPlayNextGame(): boolean {
        return this.credits >= this.bet;
    }

    public play(): void {
        if (!this.canPlayNextGame()) {
            return;
        }
        this.credits -= this.bet;
        this.cursor = Math.min(this.cursor + 1, this.grids.length - 1);
        this.credits += this.getWinAmount();
    }

    public getWinAmount(): number {
        return this.getWinEvaluationResult().getTotalWin();
    }

    // Mirrors the scripted "wins" array (see getWinEvaluationResult() below) so tests can also observe
    // suppression/preservation on the *legacy* line-win surface specifically, not just the modern
    // WinEvaluationResult one — a fake single line "L1" carrying exactly this spin's own scripted amount.
    public getWinningLines(): Record<string, WinningLineDescribing<string>> {
        const win = this.wins[Math.max(this.cursor, 0)] ?? 0;
        if (win === 0) {
            return {};
        }
        return {
            L1: {
                getDefinition: () => [0, 0, 0],
                getPattern: () => [0, 0, 0],
                getSymbolId: () => "K",
                getLineId: () => "L1",
                getSymbolsPositions: () => [0, 0, 0],
                getWildSymbolsPositions: () => [],
                getWinAmount: () => win,
            },
        };
    }

    public getWinningScatters(): Record<string, never> {
        return {};
    }

    public getLinesWinning(): number {
        return this.wins[Math.max(this.cursor, 0)] ?? 0;
    }

    public getScattersWinning(): number {
        return 0;
    }

    public getWinEvaluationResult(): WinEvaluationResult<string> {
        const win = this.wins[Math.max(this.cursor, 0)] ?? 0;
        if (win === 0) {
            return new WinEvaluationResult<string>();
        }
        return new WinEvaluationResult<string>({valueWins: [new ValueWinComponent<string>(new WinningValue<string>("K", [[0, 0]], win))]});
    }

    public getAvailableBets(): number[] {
        return [this.bet];
    }

    public getSymbolsCombination(): SymbolsCombination<string> {
        const grid = this.grids[Math.max(this.cursor, 0)];
        return new SymbolsCombination<string>().fromMatrix(grid);
    }

    public getPaytable(): never {
        throw new Error("not used by VideoSlotWithLockAndSpinSession tests");
    }

    public getAvailableSymbols(): string[] {
        return [];
    }

    public getReelsNumber(): number {
        return this.reelsNumber;
    }

    public getReelsSymbolsNumber(): number {
        return this.reelsSymbolsNumber;
    }

    public isSymbolScatter(): boolean {
        return false;
    }

    public isSymbolWild(): boolean {
        return false;
    }

    public getSymbolsSequences(): never[] {
        return [];
    }

    public getWildSymbols(): string[] {
        return [];
    }

    public getScatterSymbols(): string[] {
        return [];
    }

    public getLinesDefinitions(): never {
        throw new Error("not used by VideoSlotWithLockAndSpinSession tests");
    }

    public getLinesPatterns(): never {
        throw new Error("not used by VideoSlotWithLockAndSpinSession tests");
    }
}

const valueEffect = {kind: "value" as const, amount: 10};

const allBlank = (): string[][] => [
    ["X", "X"],
    ["X", "X"],
    ["X", "X"],
];

// A 5-spin script exercised by several tests below: spin 1 triggers (3 C's), spins 2/4/5 collect nothing,
// spin 3 collects one new C (resetting respins), spin 5 exhausts the (initialRespins: 2) budget and
// completes the feature with 4 locked C's worth 10 each (payout 40).
function fiveSpinScript(): string[][][] {
    const triggerGrid = allBlank();
    triggerGrid[0][0] = "C";
    triggerGrid[1][0] = "C";
    triggerGrid[2][0] = "C";

    const respinWithNewCollect = allBlank();
    respinWithNewCollect[0][1] = "C";

    return [triggerGrid, allBlank(), respinWithNewCollect, allBlank(), allBlank()];
}

function createDecorator(baseSession: VideoSlotSessionHandling<string>): VideoSlotWithLockAndSpinSession<string> {
    return new VideoSlotWithLockAndSpinSession<string>(
        baseSession,
        2,
        new SymbolSetLockAndSpinCollector<string>({C: valueEffect}),
        new MinimumCountLockAndSpinTrigger<string>(3),
        new SumWithMultiplierLockAndSpinPayoutAggregator<string>(),
    );
}

describe("VideoSlotWithLockAndSpinSession", () => {
    it("trigger: a base spin landing enough collectible symbols activates the feature and reports a zero stake going forward", () => {
        const base = new ScriptedFakeVideoSlotSession(fiveSpinScript());
        const session = createDecorator(base);

        expect(session.getStakeAmount()).toBe(session.getBet()); // before playing, a normal paid spin
        expect(session.getSimulationCategory()).toBe("base");

        session.play();

        expect(session.isLockAndSpinActive()).toBe(true);
        expect(session.getLockAndSpinRespinsRemaining()).toBe(2);
        expect(session.getStakeAmount()).toBe(0);
        expect(session.getSimulationCategory()).toBe("lockAndSpin");
    });

    it("locking: respins render accumulated locked positions on top of the freshly generated grid via getSymbolsCombination()", () => {
        const base = new ScriptedFakeVideoSlotSession(fiveSpinScript());
        const session = createDecorator(base);

        session.play(); // trigger: locks (0,0), (1,0), (2,0)
        session.play(); // blank respin — grid itself has no C at all this spin

        const matrix = session.getSymbolsCombination().toMatrix();
        expect(matrix[0][0]).toBe("C");
        expect(matrix[1][0]).toBe("C");
        expect(matrix[2][0]).toBe("C");
    });

    it("respin reset on new collect: locking a new symbol mid-feature resets respinsRemaining back to the configured initial value", () => {
        const base = new ScriptedFakeVideoSlotSession(fiveSpinScript());
        const session = createDecorator(base);

        session.play(); // trigger, respins = 2
        session.play(); // blank, respins = 1
        expect(session.getLockAndSpinRespinsRemaining()).toBe(1);

        session.play(); // new collect at (0,1), respins reset to 2
        expect(session.getLockAndSpinRespinsRemaining()).toBe(2);
        expect(session.getLockedSpinSymbols()).toHaveLength(4);
    });

    it("termination and payout: the feature completes once respins run out, pays out the aggregated locked value once, and reverts to a normal paid spin", () => {
        const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1});
        const session = createDecorator(base);
        const creditsBeforeFeature = session.getCreditsAmount();

        for (let i = 0; i < 5; i++) {
            session.play();
        }

        expect(session.isLockAndSpinActive()).toBe(false);
        expect(session.getLockAndSpinRespinsRemaining()).toBe(0);
        expect(session.getLockAndSpinPayout()).toBe(40); // 4 locked C's * 10 each
        // 5 spins total (1 charged trigger + 4 free respins) plus the aggregated payout.
        expect(session.getCreditsAmount()).toBe(creditsBeforeFeature - 1 + 40);
        expect(session.getStakeAmount()).toBe(session.getBet());
        expect(session.getSimulationCategory()).toBe("base");
    });

    it("restore: a freshly constructed decorator wrapping a fresh base session resumes exactly where a captured mid-feature state left off, including the wrapped session's own nested state", () => {
        const grids = fiveSpinScript();
        const liveBase = new ScriptedFakeVideoSlotSession(grids, {credits: 500, bet: 1});
        const live = createDecorator(liveBase);
        live.play(); // trigger
        live.play(); // blank respin
        live.play(); // new collect, respins reset

        const captured: VideoSlotWithLockAndSpinSessionState<string> = live.toSessionState();
        // Only the trigger spin ever actually charges (499); every respin since restores credits to their
        // pre-play value before this handler's own logic runs (see LockAndSpinRoundHandler), so credits stay
        // pinned at 499 through both of the two respins played so far.
        expect(captured.base).toEqual({credits: 499});

        const restoredBase = new ScriptedFakeVideoSlotSession(grids.slice(3), {credits: 0, bet: 1}); // deliberately different starting credits
        const restored = createDecorator(restoredBase);
        restored.fromSessionState(captured);

        expect(restored.isLockAndSpinActive()).toBe(true);
        expect(restored.getLockAndSpinRespinsRemaining()).toBe(2);
        expect(restored.getLockedSpinSymbols()).toEqual(live.getLockedSpinSymbols());
        expect(restored.getCreditsAmount()).toBe(499); // nested base state actually restored, not the fresh session's own 0

        restored.play(); // blank respin (grids[3]) — respins 2 -> 1
        restored.play(); // blank respin (grids[4]) — respins 1 -> 0, completes

        expect(restored.isLockAndSpinActive()).toBe(false);
        expect(restored.getLockAndSpinPayout()).toBe(40);
    });

    it("deterministic replay: capturing mid-feature and resuming on a fresh instance reproduces the exact same final outcome as an uninterrupted run", () => {
        const scriptForA = fiveSpinScript();
        const scriptForB = fiveSpinScript(); // identical script, independent array instances

        const sessionA = createDecorator(new ScriptedFakeVideoSlotSession(scriptForA, {credits: 1000, bet: 1}));
        for (let i = 0; i < 5; i++) {
            sessionA.play();
        }

        const liveB = createDecorator(new ScriptedFakeVideoSlotSession(scriptForB, {credits: 1000, bet: 1}));
        liveB.play();
        liveB.play();
        liveB.play();
        const midState = liveB.toSessionState();

        const sessionC = createDecorator(new ScriptedFakeVideoSlotSession(scriptForB.slice(3), {credits: 1000, bet: 1}));
        sessionC.fromSessionState(midState);
        sessionC.play();
        sessionC.play();

        expect(sessionC.getLockedSpinSymbols()).toEqual(sessionA.getLockedSpinSymbols());
        expect(sessionC.getLockAndSpinPayout()).toBe(sessionA.getLockAndSpinPayout());
        expect(sessionC.getCreditsAmount()).toBe(sessionA.getCreditsAmount());
    });

    it("board-full termination reached purely through play(): locking every remaining cell ends the feature immediately even with respins left", () => {
        const triggerGrid = allBlank();
        triggerGrid[0][0] = "C";
        triggerGrid[1][0] = "C";
        triggerGrid[2][0] = "C";
        const fillGrid = allBlank();
        fillGrid[0][1] = "C";
        fillGrid[1][1] = "C";
        fillGrid[2][1] = "C";

        const base = new ScriptedFakeVideoSlotSession([triggerGrid, fillGrid], {credits: 1000, bet: 1});
        const session = new VideoSlotWithLockAndSpinSession<string>(
            base,
            10, // generous respins — board-full must win the race, not respin exhaustion
            new SymbolSetLockAndSpinCollector<string>({C: valueEffect}),
            new MinimumCountLockAndSpinTrigger<string>(3),
            new SumWithMultiplierLockAndSpinPayoutAggregator<string>(),
        );

        session.play();
        session.play();

        expect(session.isLockAndSpinActive()).toBe(false);
        expect(session.getLockedSpinSymbols()).toHaveLength(6);
        expect(session.getLockAndSpinPayout()).toBe(60);
    });

    describe("outcome stabilization: getWinAmount()/getWinEvaluationResult() reflect what was actually paid", () => {
        it("triggering paid spin preserves the ordinary base win, unchanged, even though the feature just started", () => {
            const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1, wins: [15, 0, 0, 0, 0]});
            const session = createDecorator(base);
            const creditsBefore = session.getCreditsAmount();

            session.play();

            expect(session.isLockAndSpinActive()).toBe(true); // feature started, but didn't complete this round
            expect(session.getWinAmount()).toBe(15);
            expect(session.getCreditsAmount()).toBe(creditsBefore - session.getBet() + 15);
        });

        it("a respin's own wrapped-paytable win never surfaces through getWinAmount()/getWinEvaluationResult(), and never moves credits", () => {
            const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1, wins: [0, 500, 0, 0, 0]});
            const session = createDecorator(base);
            session.play(); // trigger
            const creditsAfterTrigger = session.getCreditsAmount();

            session.play(); // respin #2 — its own scripted win of 500 must never be paid or reported

            expect(session.getWinAmount()).toBe(0);
            expect(session.getWinEvaluationResult().getWinComponents()).toHaveLength(0);
            expect(session.getCreditsAmount()).toBe(creditsAfterTrigger); // zero-stake round, credits delta === getWinAmount() === 0
        });

        it("the completing respin returns the aggregated Lock & Spin payout via getWinAmount(), with a coherent win breakdown whose own total matches", () => {
            const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1});
            const session = createDecorator(base);
            for (let i = 0; i < 4; i++) {
                session.play();
            }
            const creditsBeforeFinalRespin = session.getCreditsAmount();

            session.play(); // 5th spin: respins exhausted, completes with payout 40

            expect(session.isLockAndSpinActive()).toBe(false);
            expect(session.getWinAmount()).toBe(40);
            expect(session.getWinEvaluationResult().getTotalWin()).toBe(40);
            expect(session.getCreditsAmount()).toBe(creditsBeforeFinalRespin + 40); // zero-stake round: credits delta === getWinAmount()
        });

        it("an immediate board-full trigger reflects both the real base win and the feature payout, in getWinAmount() and in a merged win breakdown", () => {
            const fullGrid: string[][] = [
                ["C", "C"],
                ["C", "C"],
                ["C", "C"],
            ]; // all 6 cells collectible on the very first (triggering) spin
            const base = new ScriptedFakeVideoSlotSession([fullGrid], {credits: 1000, bet: 1, wins: [25]});
            const session = createDecorator(base);
            const creditsBefore = session.getCreditsAmount();

            session.play();

            expect(session.isLockAndSpinActive()).toBe(false); // completed within the same, single triggering spin
            expect(session.getLockAndSpinPayout()).toBe(60); // 6 locked C's * 10 each
            expect(session.getWinAmount()).toBe(25 + 60);
            expect(session.getWinEvaluationResult().getTotalWin()).toBe(25 + 60);
            expect(session.getCreditsAmount()).toBe(creditsBefore - session.getBet() + 85);
        });
    });

    describe("legacy result APIs (getWinningLines/getWinningScatters/getLinesWinning/getScattersWinning) are outcome-aware too", () => {
        it("ordinary: delegates straight to the wrapped session, unchanged", () => {
            const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1, wins: [7, 0, 0, 0, 0]});
            const session = createDecorator(base);

            session.play(); // triggers, but doesn't immediately complete -> "ordinary"

            expect(session.getLinesWinning()).toBe(7);
            expect(Object.keys(session.getWinningLines())).toEqual(["L1"]);
        });

        it("suppressed: hides the wrapped session's own discarded lines, even though the wrapped session itself still reports them", () => {
            const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1, wins: [0, 500, 0, 0, 0]});
            const session = createDecorator(base);
            session.play(); // trigger
            session.play(); // respin #2 — its own scripted line win of 500 must be hidden

            expect(session.getWinningLines()).toEqual({});
            expect(session.getLinesWinning()).toBe(0);
            // Proves this is the decorator suppressing it, not the fake failing to report it in the first place.
            expect(base.getLinesWinning()).toBe(500);
        });

        it("a completing respin also hides lines (the feature payout is a value win, never a line win)", () => {
            const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1, wins: [0, 0, 0, 0, 900]});
            const session = createDecorator(base);
            for (let i = 0; i < 5; i++) {
                session.play();
            }

            expect(session.isLockAndSpinActive()).toBe(false);
            expect(session.getLockAndSpinPayout()).toBe(40);
            expect(session.getWinningLines()).toEqual({});
            expect(session.getLinesWinning()).toBe(0);
        });

        it("an immediate board-full trigger preserves exactly the real base win's own lines", () => {
            const fullGrid: string[][] = [
                ["C", "C"],
                ["C", "C"],
                ["C", "C"],
            ];
            const base = new ScriptedFakeVideoSlotSession([fullGrid], {credits: 1000, bet: 1, wins: [12]});
            const session = createDecorator(base);

            session.play();

            expect(session.isLockAndSpinActive()).toBe(false);
            expect(session.getLinesWinning()).toBe(12);
            expect(Object.keys(session.getWinningLines())).toEqual(["L1"]);
        });
    });

    it("floating-point residual: the feature win breakdown's own components sum to exactly the authoritative payout, even when it doesn't divide evenly among the locked value symbols", () => {
        const triggerGrid = allBlank();
        triggerGrid[0][0] = "C";
        triggerGrid[1][0] = "C";
        triggerGrid[2][0] = "C"; // 3 equally-valued (10 each) locked symbols, rawSum 30
        const base = new ScriptedFakeVideoSlotSession([triggerGrid, allBlank()], {credits: 1000, bet: 1});
        // A payout deliberately unrelated to rawSum/3 — forces genuinely uneven proportional shares
        // (10/30 * 100 = 33.333... repeating) rather than a suspiciously round number.
        const fixedPayoutAggregator: LockAndSpinPayoutAggregating<string> = {aggregate: () => 100};
        const session = new VideoSlotWithLockAndSpinSession<string>(
            base,
            1,
            new SymbolSetLockAndSpinCollector<string>({C: valueEffect}),
            new MinimumCountLockAndSpinTrigger<string>(3),
            fixedPayoutAggregator,
        );

        session.play(); // trigger, 1 respin granted
        session.play(); // blank respin -> respins exhausted -> completes, payout 100

        expect(session.getLockAndSpinPayout()).toBe(100);
        const components = session.getWinEvaluationResult().getWinComponents();
        expect(components).toHaveLength(3);
        const total = components.reduce((sum, component) => sum + component.getWinAmount(), 0);
        expect(total).toBe(100); // exact, not merely close
        expect(session.getWinEvaluationResult().getTotalWin()).toBe(100);
        expect(session.getWinAmount()).toBe(100);
        // Deterministic residual placement: the first two (symmetric) components share the same proportional
        // amount; the third (last, in locked-collection order) silently absorbs whatever residual is left —
        // same every time for the same locked set/order, never randomized.
        expect(components[0].getWinAmount()).toBe(components[1].getWinAmount());
        expect(components[2].getWinAmount()).not.toBe(components[0].getWinAmount());
    });

    it("completion payout is attributed to the AggregateSimulationRunner breakdown's 'lockAndSpin' category and counted in overall RTP, exactly once, at the round it actually completed", () => {
        const base = new ScriptedFakeVideoSlotSession(fiveSpinScript(), {credits: 1000, bet: 1, wins: [15, 0, 0, 0, 0]});
        const session = createDecorator(base);

        const runner = new AggregateSimulationRunner(session, 5);
        const accumulator = runner.run();

        expect(accumulator.getStatistics().totalPayout).toBe(15 + 40); // trigger's own win + the completion payout, nothing double-counted

        const breakdown = runner.getBreakdownStatistics();
        expect(breakdown).toBeDefined();
        expect(breakdown?.base).toMatchObject({rounds: 1, totalWin: 15});
        // 4 respins total: 3 pay nothing (suppressed), the 4th (round 5) pays the aggregated 40.
        expect(breakdown?.lockAndSpin).toMatchObject({rounds: 4, totalWin: 40, hitFrequency: 0.25});
    });
});

describe("canonical LockAndSpin continuation", () => {
    it.each([0.05, 7.5, 1e-7])("binds values to entry bet %s through fresh-instance restoration and direct bet changes", bet => {
        const b = existingMechanicsBlueprint(AUTHORED_MECHANIC_CATALOG.find(row => row.id === "lock-bet")!);
        b.reelStrips = [["C"], ["A"], ["A"]];
        const game = generatedMechanicsGame(b),
            first = mechanicsSession(game);
        first.setBet(bet);
        first.play();
        expect(first.hasPendingLogicalRound()).toBe(true);
        const saved = JSON.parse(JSON.stringify(first.toSessionState()));
        const restored = mechanicsSession(game);
        restored.setCreditsAmount(first.getCreditsAmount());
        restored.fromSessionState(saved);
        restored.setBet(bet === 7.5 ? 0.05 : 7.5);
        first.play();
        restored.play();
        expect(restored.getStakeAmount()).toBe(0);
        expect(restored.getWinAmount()).toBe(0);
        first.play();
        restored.play();
        expect(restored.hasPendingLogicalRound()).toBe(false);
        expect(restored.getWinAmount()).toBe(2 * bet);
        expect(restored.getWinAmount()).toBe(first.getWinAmount());
        expect(restored.getCreditsAmount()).toBe(first.getCreditsAmount());
        const completed = mechanicsSession(game);
        completed.fromSessionState(JSON.parse(JSON.stringify(restored.toSessionState())));
        expect(completed.getWinAmount()).toBe(2 * bet);
    });

    it("rejects corrupt locks, denomination and nested RNG without changing the live state", () => {
        const b = existingMechanicsBlueprint(AUTHORED_MECHANIC_CATALOG.find(row => row.id === "lock-flat")!);
        b.reelStrips = [["C"], ["A"], ["A"]];
        const session = mechanicsSession(generatedMechanicsGame(b));
        session.play();
        const before = JSON.parse(JSON.stringify(session.toSessionState()));
        for (const corrupt of [
            {...before, entryBet: NaN}, {...before, entryBet: 1}, {...before, respinsRemaining: 0},
            {...before, active: false, respinsRemaining: 0, payout: 100, lastOutcome: {kind: "ordinary"}},
            {...before, lastOutcome: {kind: "ordinary", payout: 100}},
            {...before, lastOutcome: {kind: "ordinary"}, respinsRemaining: 1},
            {...before, active: false, respinsRemaining: 0, lastOutcome: {kind: "suppressed"}},
            {...before, lockedSymbols: [...before.lockedSymbols, before.lockedSymbols[0]]},
            {...before, lockedSymbols: [{...before.lockedSymbols[0], effect: {kind: "value", amount: Infinity}}]},
            {...before, base: {}}, {...before, lastOutcome: {kind: "completed", payout: 100}},
        ]) {
            expect(() => session.fromSessionState(corrupt)).toThrow();
            expect(session.toSessionState()).toEqual(before);
        }
    });
});


describe("LockAndSpin synchronous rollback", () => {
    const compositions = ["lock-flat", "lock-flat-modes", "fixed-lockAndSpin", "fixed-lockAndSpin-modes"];
    function fixture(id: string, overflowingBase = false) {
        const b = existingMechanicsBlueprint(AUTHORED_MECHANIC_CATALOG.find(row => row.id === id)!);
        b.reelStrips = [["C"], ["A"], ["A"]];
        b.availableBets = [0.05, 7.5, 1e-7, 1];
        if (overflowingBase) {
            b.rows = 2;
            b.wilds = ["C"];
            b.paytable = {A: {3: Number.MAX_VALUE}};
            b.mechanics!.lockAndSpin!.symbolEffects = {C: {kind: "value", amount: 3}};
        }
        if (b.mechanics!.jackpot) {
            b.mechanics!.jackpot.contribution.percentage = 0;
            b.mechanics!.jackpot.trigger.symbolId = "C";
            // No award for the nested-base rejection cases.
            b.mechanics!.jackpot.trigger.minimumCount = overflowingBase ? 3 : 1;
            b.mechanics!.jackpot.pool = {id: "mini", type: "fixed", amount: Number.MAX_VALUE};
        }
        expect(new GameBlueprintValidator().validate(b).filter(issue => issue.severity === "error")).toEqual([]);
        const game = generatedMechanicsGame(b);
        const create = () => {
            const session = mechanicsSession(game) as ReturnType<typeof mechanicsSession> & VideoSlotWithLockAndSpinSessionHandling;
            if (b.betModes) session.setBetMode!("ante");
            return session;
        };
        return {b, create};
    }
    function expectNoPayout(session: VideoSlotWithLockAndSpinSessionHandling, b: ReturnType<typeof existingMechanicsBlueprint>) {
        expect(session.getWinAmount()).toBe(0);
        expect(session.getWinEvaluationResult().getWinComponents()).toEqual([]);
        expect(session.getWinningLines()).toEqual({});
        expect(session.getWinningScatters()).toEqual({});
        expect(session.getLinesWinning()).toBe(0);
        expect(session.getScattersWinning()).toBe(0);
        expect(session.getLockAndSpinPayout()).toBe(0);
        expect(session.getLockAndSpinLastRoundOutcome()).toEqual({kind: "ordinary"});
        const data = new VideoSlotSessionSerializer().getRoundData(session);
        expect(data.totalWin).toBe(0);
        expect(data.winningPositions).toEqual([]);
        expect(data.lockAndSpin!.payout).toBe(0);
        expect(data.jackpot?.award).toBeUndefined();
        const artifact = buildRoundRecordFromSession(session, {roundId: "rejected", origin: {game: b.info, pokieVersion: "1.3.0"}});
        expect(artifact.totalWin).toBe(0);
        expect(artifact.wins).toEqual([]);
        expect(artifact.featureEvents).toContainEqual({type: "lockAndSpin", data: expect.objectContaining({payout: 0})});
    }

    it.each(["fixed-lockAndSpin", "fixed-lockAndSpin-modes"])("F1e %s outer jackpot rejection cannot grant a free continuation", id => {
        const {b, create} = fixture(id);
        const session = create();
        session.setCreditsAmount(Number.MAX_VALUE);
        const before = JSON.parse(JSON.stringify(session.toSessionState()));
        const stake = session.getStakeAmount();
        for (let attempt = 0; attempt < 2; attempt++) {
            expect(() => session.play()).toThrow("Jackpot payout or balance overflow");
            expect(session.toSessionState()).toEqual(before);
            expect(session.getCreditsAmount()).toBe(Number.MAX_VALUE);
            expect(session.isLockAndSpinActive()).toBe(false);
            expect(session.getLockedSpinSymbols()).toEqual([]);
            expect(session.getLockAndSpinRespinsRemaining()).toBe(0);
            expect(session.getLockAndSpinEntryBet?.()).toBe(0);
            expect(session.getStakeAmount()).toBe(stake);
            expectNoPayout(session, b);
        }
        const restored = create();
        restored.fromSessionState(before);
        for (const candidate of [session, restored]) {
            candidate.setCreditsAmount(10000);
            candidate.play();
            expect(candidate.isLockAndSpinActive()).toBe(true);
            expect(candidate.getLockAndSpinEntryBet?.()).toBe(0.05);
            expect(candidate.getStakeAmount()).toBe(0);
            expect(observeVideoSlotFeatures(candidate).jackpot!.statistics.mini.awardCount).toBe(1);
        }
        expect(session.toSessionState()).toEqual(restored.toSessionState());
        expect(session.getCreditsAmount()).toBe(restored.getCreditsAmount());
        expect(session.getWinEvaluationResult()).toEqual(restored.getWinEvaluationResult());
    });

    it.each(["fixed-lockAndSpin", "fixed-lockAndSpin-modes"].flatMap(id => ["active", "completed"].map(phase => ({id, phase}))))("F1e $id outer settlement restores a pre-call $phase feature", ({id, phase}) => {
        const {b, create} = fixture(id);
        const setupBlueprint = JSON.parse(JSON.stringify(b));
        Reflect.deleteProperty(setupBlueprint.mechanics, "jackpot");
        const setup = mechanicsSession(generatedMechanicsGame(setupBlueprint));
        if (b.betModes) setup.setBetMode!("ante");
        for (let step = 0; step < (phase === "active" ? 1 : 3); step++) setup.play();
        const session = create();
        const initialState = session.toSessionState() as {base: unknown};
        session.fromSessionState({...initialState, base: setup.toSessionState()});
        const before = JSON.parse(JSON.stringify(session.toSessionState()));
        session.setCreditsAmount(Number.MAX_VALUE);
        expect(() => session.play()).toThrow("Jackpot payout or balance overflow");
        expect(session.toSessionState()).toEqual(before);
        expect(session.getCreditsAmount()).toBe(Number.MAX_VALUE);
        expect(session.isLockAndSpinActive()).toBe(phase === "active");
        expect(session.getLockedSpinSymbols()).toEqual(observeVideoSlotFeatures(setup).lockAndSpin!.locks);
        expect(session.getLockAndSpinRespinsRemaining()).toBe(phase === "active" ? 2 : 0);
        expect(session.getLockAndSpinEntryBet?.()).toBe(0.05);
        expectNoPayout(session, b);
        const restored = create();
        restored.fromSessionState(before);
        for (const candidate of [session, restored]) {
            candidate.setCreditsAmount(10000);
            candidate.play();
            expect(observeVideoSlotFeatures(candidate).jackpot!.statistics.mini.awardCount).toBe(1);
        }
        expect(session.toSessionState()).toEqual(restored.toSessionState());
        expect(session.getCreditsAmount()).toBe(restored.getCreditsAmount());
        expect(session.getWinEvaluationResult()).toEqual(restored.getWinEvaluationResult());
    });

    it.each(compositions)("F1e %s active zero-credit respin rejects without temporary funding or progression", id => {
        const {b, create} = fixture(id, true);
        const session = create();
        session.setBet(1e-7);
        session.play();
        expect(session.isLockAndSpinActive()).toBe(true);
        const before = JSON.parse(JSON.stringify(session.toSessionState()));
        session.setBet(1);
        session.setCreditsAmount(0);
        for (let attempt = 0; attempt < 2; attempt++) {
            expect(() => session.play()).toThrow(/overflow/);
            expect(session.getCreditsAmount()).toBe(0);
            expect(session.toSessionState()).toEqual(before);
            expect(session.isLockAndSpinActive()).toBe(true);
            expect(session.getLockAndSpinEntryBet?.()).toBe(1e-7);
            expect(session.getLockAndSpinRespinsRemaining()).toBe(2);
            expect(session.getLockedSpinSymbols()).toHaveLength(2);
            expect(session.getStakeAmount()).toBe(0);
            expectNoPayout(session, b);
        }
        const restored = create();
        restored.fromSessionState(before);
        for (const candidate of [session, restored]) {
            candidate.setBet(1e-7);
            candidate.setCreditsAmount(0);
            candidate.play();
            expect(candidate.getLockAndSpinRespinsRemaining()).toBe(1);
            expect(candidate.getCreditsAmount()).toBe(0);
            candidate.play();
            expect(candidate.getWinAmount()).toBe(6);
            expect(candidate.getCreditsAmount()).toBe(6);
            expect(candidate.isLockAndSpinActive()).toBe(false);
        }
        expect(session.toSessionState()).toEqual(restored.toSessionState());
        expect(session.getWinEvaluationResult()).toEqual(restored.getWinEvaluationResult());
    });

    it.each(compositions)("F1e %s rejected step after completion hides historical payouts and retries like fresh restoration", id => {
        const {b, create} = fixture(id, true);
        const session = create();
        session.setBet(1e-7);
        for (let step = 0; step < 3; step++) session.play();
        expect(session.getWinAmount()).toBe(6);
        expect(session.getLockAndSpinPayout()).toBe(6);
        const before = JSON.parse(JSON.stringify(session.toSessionState()));
        const credits = session.getCreditsAmount();
        const restored = create();
        restored.fromSessionState(before);
        session.setBet(1);
        expect(() => session.play()).toThrow(/overflow/);
        expect(session.toSessionState()).toEqual(before);
        expect(session.getCreditsAmount()).toBe(credits);
        expect(session.isLockAndSpinActive()).toBe(false);
        expectNoPayout(session, b);
        session.setCreditsAmount(0);
        session.play(); // An unaffordable paid spin cannot revive the retained completion.
        expectNoPayout(session, b);
        for (const candidate of [session, restored]) {
            candidate.setBet(1e-7);
            candidate.setCreditsAmount(10000);
            candidate.play();
            expect(candidate.isLockAndSpinActive()).toBe(true);
            expect(candidate.getLockAndSpinPayout()).toBe(0);
        }
        expect(session.toSessionState()).toEqual(restored.toSessionState());
        expect(session.getCreditsAmount()).toBe(restored.getCreditsAmount());
        expect(session.getWinEvaluationResult()).toEqual(restored.getWinEvaluationResult());
    });

    it("rolls back custom collaborator rejection without requiring a persistence codec", () => {
        const base = new ScriptedFakeVideoSlotSession([[["C"]]], {credits: 10});
        let reject = true;
        const aggregate = jest.fn(() => {
            if (reject) throw new Error("custom payout rejection");
            return 6;
        });
        const session = new VideoSlotWithLockAndSpinSession(base, 2, new SymbolSetLockAndSpinCollector({C: {kind: "value", amount: 6}}), new MinimumCountLockAndSpinTrigger(1), {aggregate});
        const before = session.toSessionState();
        expect(session.isSessionStateRestorable()).toBe(false);
        expect(() => session.play()).toThrow("custom payout rejection");
        expect(session.toSessionState()).toEqual(before);
        expect(session.getCreditsAmount()).toBe(10);
        expect(session.isLockAndSpinActive()).toBe(false);
        reject = false;
        session.play();
        expect(session.getWinAmount()).toBe(6);
        expect(session.getCreditsAmount()).toBe(15);
    });

    it.each(["payout", "balance", "combined-win"])("rejects nonfinite feature %s before completion commits", failure => {
        const base = new ScriptedFakeVideoSlotSession([[["C"]]], {credits: failure === "balance" ? Number.MAX_VALUE : 10, wins: [failure === "combined-win" ? Number.MAX_VALUE : 0]});
        if (failure === "combined-win") jest.spyOn(base, "play").mockImplementation(() => base.setCreditsAmount(0));
        const session = new VideoSlotWithLockAndSpinSession(base, 2, new SymbolSetLockAndSpinCollector({C: {kind: "value", amount: 6}}), new MinimumCountLockAndSpinTrigger(1), {aggregate: () => failure === "payout" ? Infinity : Number.MAX_VALUE});
        const before = session.toSessionState();
        const credits = session.getCreditsAmount();
        expect(() => session.play()).toThrow("LockAndSpin payout or balance overflow");
        expect(session.toSessionState()).toEqual(before);
        expect(session.getCreditsAmount()).toBe(credits);
        expect(session.getLockAndSpinPayout()).toBe(0);
        expect(session.getWinAmount()).toBe(0);
    });
});
