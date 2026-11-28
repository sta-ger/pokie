import {SharedSlotMathPool} from "../../src/wasm/math/internal/SharedSlotMathPool.js";
import {resolveImmutableSharedSlotMathForBet} from "../../src/session/videoslot/wincalculator/internal/resolveConfiguredSharedSlotMath.js";
import type {SharedSlotMathModel} from "../../src/wasm/math/SharedSlotMath.js";

function model(): SharedSlotMathModel {
    return {
        schemaVersion: "pokie.game.v2",
        mathVersion: "pokie.math.v2",
        reels: 1,
        rows: 1,
        symbols: ["A"],
        winModel: {type: "lines"},
        reelStrips: [["A"]],
        paylines: [[0]],
        paytable: {A: {"1": 10}},
        availableBets: [1, 2, 5],
    };
}

describe("immutable exact-session shared math", () => {
    it("scales one canonical bet model and reuses it by model identity", () => {
        const shared = model();
        const two = resolveImmutableSharedSlotMathForBet(shared, 2);
        expect(two.availableBets).toEqual([1]);
        expect(two.paytable.A?.["1"]).toBe(20);
        expect(resolveImmutableSharedSlotMathForBet(shared, 2)).toBe(two);
        expect(resolveImmutableSharedSlotMathForBet(shared, 5).paytable.A?.["1"]).toBe(50);
        expect(() => resolveImmutableSharedSlotMathForBet(shared, 3)).toThrow(/available bet/i);
    });

    it("reuses the pool's prepared frozen model only for the same input object", () => {
        const pool = new SharedSlotMathPool();
        const shared = model();
        const first = pool.create(shared);
        const second = pool.create(shared);
        expect(second.model).toBe(first.model);
        const clone = pool.create(JSON.parse(JSON.stringify(shared)) as SharedSlotMathModel);
        expect(clone.model).not.toBe(first.model);
        pool.dispose();
    });
});
