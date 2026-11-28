import {applyStandardBlueprintTemplate} from "../../../cli/studio-client/src/domain/standardBlueprintTemplates.js";

function starter(): Record<string, unknown> {
    return {
        info: {id: "starter", name: "Starter", version: "0.1.0"},
        reels: 5,
        rows: 3,
        symbols: ["A", "K", "Q", "J"],
        paylines: [[0, 0, 0, 0, 0], [1, 1, 1, 1, 1], [2, 2, 2, 2, 2]],
        paytable: {A: {"3": 5, "4": 10, "5": 20}},
        symbolWeights: {A: 4, K: 6, Q: 8, J: 10},
    };
}

describe("standard blueprint templates", () => {
    it("applies the classic 5×3 20-line shape", () => {
        const blueprint = starter();
        applyStandardBlueprintTemplate(blueprint, "lines-5x3-20");
        expect(blueprint.reels).toBe(5);
        expect(blueprint.rows).toBe(3);
        expect(blueprint.winModel).toEqual({type: "lines"});
        expect(blueprint.paylines).toHaveLength(20);
        expect((blueprint.paylines as number[][])[0]).toEqual([1, 1, 1, 1, 1]);
    });

    it("applies a 6×5 ways shape without a stale line table", () => {
        const blueprint = starter();
        applyStandardBlueprintTemplate(blueprint, "ways-6x5");
        expect(blueprint.reels).toBe(6);
        expect(blueprint.rows).toBe(5);
        expect(blueprint.winModel).toEqual({type: "ways"});
        expect(blueprint.paylines).toBeUndefined();
        expect(blueprint.symbolWeights).toEqual({A: 4, K: 6, Q: 8, J: 10});
    });

    it("applies a 6×5 cluster shape at the starter's minimum cluster size", () => {
        const blueprint = starter();
        applyStandardBlueprintTemplate(blueprint, "clusters-6x5");
        expect(blueprint.reels).toBe(6);
        expect(blueprint.rows).toBe(5);
        expect(blueprint.winModel).toEqual({type: "clusters", minimumClusterSize: 5});
        expect(blueprint.paylines).toBeUndefined();
    });

    it("fills and lengthens literal strips instead of leaving a new reel empty", () => {
        const blueprint: Record<string, unknown> = {
            ...starter(),
            reelStrips: [
                ["A", "K", "Q", "J", "J"],
                ["K", "Q", "A", "J", "J"],
                ["Q", "K", "J", "A", "J"],
                ["K", "J", "Q", "A", "J"],
                ["J", "Q", "K", "J", "A"],
            ],
        };
        Reflect.deleteProperty(blueprint, "symbolWeights");
        applyStandardBlueprintTemplate(blueprint, "ways-6x5");
        const strips = blueprint.reelStrips as string[][];
        expect(strips).toHaveLength(6);
        expect(strips.every((strip) => strip.length >= 10)).toBe(true);
        expect(strips.every((strip) => strip.includes("A") || strip.includes("K"))).toBe(true);
    });
});
