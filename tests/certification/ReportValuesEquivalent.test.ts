import {reportValuesEquivalent} from "../../src/certification/internal/acquireCertificationPack.js";

describe("certification report numeric comparison", () => {
    it("accepts the free-games totalWin drift caused by a different binary64 accumulation order", () => {
        expect(reportValuesEquivalent(2039.8124999999966, 2039.8124999999993)).toBe(true);
        expect(reportValuesEquivalent({totalWin: 2039.8124999999966, rounds: 2247}, {totalWin: 2039.8124999999993, rounds: 2247})).toBe(true);
    });

    it("still rejects a meaningfully changed metric or structural difference", () => {
        expect(reportValuesEquivalent(2039.8124999999966, 2039.813)).toBe(false);
        expect(reportValuesEquivalent({totalWin: 1, rounds: 2}, {totalWin: 1, rounds: 3})).toBe(false);
        expect(reportValuesEquivalent({a: 1}, {a: 1, b: 2})).toBe(false);
        expect(reportValuesEquivalent([1, 2], [2, 1])).toBe(false);
        expect(reportValuesEquivalent("1", 1)).toBe(false);
    });

    it("keeps integer and non-finite values exact", () => {
        expect(reportValuesEquivalent(Number.NaN, Number.NaN)).toBe(true);
        expect(reportValuesEquivalent(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(true);
        expect(reportValuesEquivalent(Number.NaN, 0)).toBe(false);
        expect(reportValuesEquivalent(null, undefined)).toBe(false);
    });
});
