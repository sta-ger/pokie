import {maximumVisibleScatters} from "../../../cli/studio-client/src/domain/freeGamesScatterLimit.js";

describe("maximumVisibleScatters", () => {
    it("counts one scatter per selected literal reel in a three-row window", () => {
        const blueprint = {
            reels: 5,
            rows: 3,
            reelStrips: [
                ["A", "K", "Q", "J", "S"],
                ["K", "Q", "A", "J", "J"],
                ["Q", "K", "J", "A", "S"],
                ["K", "J", "Q", "A", "J"],
                ["J", "Q", "K", "J", "S"],
            ],
            scatters: ["S"],
        };
        expect(maximumVisibleScatters(blueprint, "S")).toBe(3);
    });

    it("uses the real window maximum when one reel carries several scatters", () => {
        const blueprint = {
            reels: 2,
            rows: 3,
            reelStrips: [
                ["S", "S", "S", "A", "K"],
                ["S", "A", "K", "Q", "J"],
            ],
        };
        expect(maximumVisibleScatters(blueprint, "S")).toBe(4);
    });

    it("counts generated symbol counts and rejects an impossible tier", () => {
        const blueprint = {
            reels: 3,
            rows: 3,
            reelStripGeneration: [
                {type: "generated", symbolCounts: {A: 7, S: 1}},
                {type: "generated", symbolCounts: {A: 7}},
                {type: "generated", symbolCounts: {A: 6, S: 2}},
            ],
        };
        expect(maximumVisibleScatters(blueprint, "S")).toBe(3);
    });

    it("handles shared symbol weights and exact reel sequences", () => {
        expect(maximumVisibleScatters({reels: 3, rows: 3, symbolWeights: {A: 10, S: 1}}, "S")).toBe(3);
        expect(maximumVisibleScatters({
            reels: 2,
            rows: 3,
            reelSequences: [
                {type: "weighted", variants: [{symbols: ["S", "A", "K"], weight: 1}, {symbols: ["A", "K", "Q"], weight: 1}]},
                {type: "exact", symbols: ["A", "S", "S", "K"]},
            ],
        }, "S")).toBe(3);
    });

    it("stays silent for the engine's default reels and malformed entries", () => {
        expect(maximumVisibleScatters({reels: 5, rows: 3}, "S")).toBeUndefined();
        expect(maximumVisibleScatters({reels: 2, rows: 3, reelStrips: [{symbols: ["S"]}, []]}, "S")).toBeUndefined();
    });
});
