import {AggregateSimulationRunner} from "../../src/simulation/AggregateSimulationRunner.js";
import {createAuthoredSession} from "../../src/generated/createAuthoredSession.js";
import {SeededRandomNumberGenerator} from "../../src/session/videoslot/combinations/SeededRandomNumberGenerator.js";
import type {GameBlueprint} from "../../src/generated/GameBlueprint.js";

function cappedBaseBlueprint(): GameBlueprint {
    return {
        info: {id: "max-win-base", name: "Max Win Base", version: "1.0.0"},
        reels: 3,
        rows: 1,
        symbols: ["A"],
        paytable: {A: {3: 100}},
        reelStrips: [["A"], ["A"], ["A"]],
        paylines: [[0, 0, 0]],
        availableBets: [1],
        maxWin: {value: 10, unit: "betMultiple"},
    };
}

function cappedFreeGamesBlueprint(): GameBlueprint {
    return {
        info: {id: "max-win-free", name: "Max Win Free", version: "1.0.0"},
        reels: 3,
        rows: 3,
        symbols: ["A", "S"],
        scatters: ["S"],
        paytable: {A: {3: 100}},
        reelStrips: [
            ["A", "S", "A"],
            ["A", "S", "A"],
            ["A", "S", "A"],
        ],
        paylines: [[0, 0, 0]],
        availableBets: [1],
        maxWin: {value: 10, unit: "betMultiple"},
        mechanics: {freeGames: {scatterSymbol: "S", awardsByCount: {3: 3}, maxFreeGames: 3}},
    };
}

describe("VideoSlotWithMaxWinSession", () => {
    it("caps a single paid spin at the authored multiplier", () => {
        const session = createAuthoredSession(cappedBaseBlueprint(), new SeededRandomNumberGenerator(1)).session;
        session.setCreditsAmount(1000);
        session.play();

        expect(session.getWinAmount()).toBe(10);
        expect(session.getPayoutAmount?.()).toBe(10);
        expect(session.getCreditsAmount()).toBe(1009);
    });

    it("caps a whole paid round when free games are present", () => {
        const session = createAuthoredSession(cappedFreeGamesBlueprint(), new SeededRandomNumberGenerator(7)).session;
        session.setCreditsAmount(1000);
        const progressing = session as typeof session & {hasPendingLogicalRound?: () => boolean};
        for (let round = 0; round < 50; round++) {
            session.play();
            let guard = 0;
            while (progressing.hasPendingLogicalRound?.()) {
                session.play();
                if (++guard > 20) throw new Error("free-game round did not finish");
            }
        }

        expect(session.getWinAmount()).toBeLessThanOrEqual(10);
        expect(session.getCreditsAmount()).toBeLessThanOrEqual(1000 + 50 * 10);
    });

    it("caps the simulation accumulator, not just the display", () => {
        const session = createAuthoredSession(cappedBaseBlueprint(), new SeededRandomNumberGenerator(1)).session;
        const statistics = new AggregateSimulationRunner(session, 20).run().getStatistics();

        expect(statistics.maxWin).toBeLessThanOrEqual(10);
        expect(statistics.rtp).toBeLessThanOrEqual(10);
    });
});
