import {canonicalSequentialOutcomeIds} from "@fromstan/pokie";

function isCanonical(id: string): boolean {
    return (/^(0|[1-9]\d*)$/).test(id);
}

describe("canonicalSequentialOutcomeIds", () => {
    it.each([0, 1, 9, 10, 11, 999, 1000, 1_000_000])("emits %i canonical ids already in code-point order", (count) => {
        const ids = [...canonicalSequentialOutcomeIds(count)];
        expect(ids).toHaveLength(count);
        expect(ids.every(isCanonical)).toBe(true);
        expect(ids).toEqual([...ids].sort());
        if (count > 0) {
            expect(BigInt(ids[ids.length - 1]) - BigInt(ids[0])).toBe(BigInt(count - 1));
        }
    });

    it("honors an explicit aligned start and rejects a range crossing a decimal width", () => {
        expect([...canonicalSequentialOutcomeIds(3, 100)]).toEqual(["100", "101", "102"]);
        expect(() => [...canonicalSequentialOutcomeIds(3, 9)]).toThrow(/decimal width/);
        expect(() => [...canonicalSequentialOutcomeIds(1, 0)]).toThrow(/canonical decimal id/);
    });

    it("rejects invalid counts instead of emitting a partial sequence", () => {
        expect(() => [...canonicalSequentialOutcomeIds(-1)]).toThrow(/count/);
        expect(() => [...canonicalSequentialOutcomeIds(1.5)]).toThrow(/count/);
    });
});
