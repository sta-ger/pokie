import {placeWildOnEveryReel} from "../../../cli/studio-client/src/domain/blueprintFormOps.js";

describe("placeWildOnEveryReel", () => {
    it("adds a new wild symbol and one stop to every literal reel", () => {
        const blueprint: Record<string, unknown> = {
            reels: 3,
            rows: 3,
            symbols: ["A", "K"],
            reelStrips: [["A", "K"], ["K", "A"], ["A", "A"]],
            paytable: {A: {"3": 5}},
        };
        const result = placeWildOnEveryReel(blueprint, "W");
        expect(result).toEqual({status: "applied", reels: 3});
        expect(blueprint.symbols).toEqual(["A", "K", "W"]);
        expect(blueprint.wilds).toEqual(["W"]);
        expect(blueprint.reelStrips).toEqual([["A", "K", "W"], ["K", "A", "W"], ["A", "A", "W"]]);
    });

    it("uses shared symbol weights when the reels are generated", () => {
        const blueprint: Record<string, unknown> = {
            reels: 5,
            symbols: ["A", "K"],
            symbolWeights: {A: 4, K: 6},
            paytable: {A: {"3": 5}},
        };
        const result = placeWildOnEveryReel(blueprint, "W");
        expect(result).toEqual({status: "applied", reels: 5});
        expect(blueprint.wilds).toEqual(["W"]);
        expect(blueprint.symbolWeights).toEqual({A: 4, K: 6, W: 1});
    });

    it("does not duplicate a wild already present on every reel", () => {
        const blueprint: Record<string, unknown> = {
            reels: 2,
            symbols: ["A", "W"],
            wilds: ["W"],
            reelStrips: [["A", "W"], ["W", "A"]],
            paytable: {A: {"3": 5}},
        };
        const result = placeWildOnEveryReel(blueprint, "W");
        expect(result.status).toBe("unchanged");
        expect(blueprint.reelStrips).toEqual([["A", "W"], ["W", "A"]]);
    });

    it("refuses per-reel generated strips instead of guessing", () => {
        const blueprint: Record<string, unknown> = {
            reels: 2,
            symbols: ["A"],
            reelStripGeneration: [{type: "generated"}, {type: "literal", strip: ["A"]}],
            paytable: {A: {"2": 5}},
        };
        const result = placeWildOnEveryReel(blueprint, "W");
        expect(result.status).toBe("unsupported");
        expect(blueprint.reelStripGeneration).toBeDefined();
    });
});
