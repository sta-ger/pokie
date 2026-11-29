import {createAuthoredSession} from "../../src/generated/createAuthoredSession.js";
import {createAuthoredPokieGame} from "../../src/generated/createAuthoredPokieGame.js";
import type {GameBlueprint} from "../../src/generated/GameBlueprint.js";
import {SeededRandomNumberGenerator} from "../../src/session/videoslot/combinations/SeededRandomNumberGenerator.js";
import type {VideoSlotSessionHandling} from "../../src/session/videoslot/VideoSlotSessionHandling.js";

function freeGamesBlueprint(maxFreeGames?: number): GameBlueprint {
    return {
        info: {id: "cap-parity", name: "Cap Parity", version: "0.1.0"},
        reels: 3,
        rows: 3,
        symbols: ["A", "K", "S"],
        scatters: ["S"],
        paylines: [[0, 0, 0], [1, 1, 1], [2, 2, 2]],
        paytable: {A: {3: 5}, K: {3: 3}},
        reelStrips: [
            ["A", "K", "S", "A", "K", "S"],
            ["K", "A", "S", "K", "A", "S"],
            ["A", "K", "S", "A", "K", "S"],
        ],
        mechanics: {freeGames: {scatterSymbol: "S", awardsByCount: {3: 5}, ...(maxFreeGames === undefined ? {} : {maxFreeGames})}},
    };
}

describe("createAuthoredSession free-games configuration", () => {
    it("carries the authored maxFreeGames cap into the in-process session", () => {
        const {session} = createAuthoredSession(freeGamesBlueprint(5), new SeededRandomNumberGenerator(1));
        expect((session as unknown as {getMaxFreeGames(): number | undefined}).getMaxFreeGames()).toBe(5);
        expect((session as unknown as {getFreeGamesForScatters(symbolId: string, count: number): number}).getFreeGamesForScatters("S", 3)).toBe(5);
        expect((session as unknown as {getFreeGamesForScatters(symbolId: string, count: number): number}).getFreeGamesForScatters("S", 4)).toBe(0);
    });

    it("leaves the cap absent when the blueprint does not author one", () => {
        const {session} = createAuthoredSession(freeGamesBlueprint(), new SeededRandomNumberGenerator(1));
        expect((session as unknown as {getMaxFreeGames(): number | undefined}).getMaxFreeGames()).toBeUndefined();
    });

    it("fails with an actionable error when a direct caller skips reel materialization", () => {
        const blueprint = freeGamesBlueprint();
        blueprint.reelStrips = undefined;
        blueprint.symbolWeights = {A: 4, K: 3, S: 1};
        expect(() => createAuthoredSession(blueprint, new SeededRandomNumberGenerator(1))).toThrow(/materialized literal reels/);
    });

    it("materializes authored symbolWeights before a Node-hosted authored game session is built", async () => {
        const blueprint = freeGamesBlueprint();
        blueprint.reelStrips = undefined;
        blueprint.symbolWeights = {A: 4, K: 3, S: 1};
        const game = createAuthoredPokieGame(blueprint);
        const session = game.createSession!({seed: 1}) as VideoSlotSessionHandling;
        expect(() => session.play()).not.toThrow();
        expect(session.getSymbolsCombination().toMatrix()).toHaveLength(blueprint.reels);
        await game.release?.();
    });
});
