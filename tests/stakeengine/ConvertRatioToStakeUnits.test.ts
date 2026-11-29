import {convertRatioToStakeUnits} from "../../src/stakeengine/internal/convertRatioToStakeUnits.js";

describe("convertRatioToStakeUnits", () => {
    it.each([
        [0, 1, 0],
        [0.1, 1, 10],
        [1.2, 100, 12000],
        [8.97, 1, 897],
        [17.94, 1, 1794],
        [19.95, 1, 1995],
        [8.97, 100, 89700],
    ])("converts %s at cost %s to %s Stake units", (ratio, cost, units) => {
        expect(convertRatioToStakeUnits(ratio, cost)).toBe(units);
    });

    it.each([
        [0.001, 1],
        [8.975, 1],
        [1.005, 1],
        [1e-7, 1],
        [-1, 1],
        [1, 0],
        [Number.NaN, 1],
        [1, Number.NaN],
        [Number.POSITIVE_INFINITY, 1],
    ])("rejects non-representable ratio %s at cost %s", (ratio, cost) => {
        expect(convertRatioToStakeUnits(ratio, cost)).toBeUndefined();
    });
});
