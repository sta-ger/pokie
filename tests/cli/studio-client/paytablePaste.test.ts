import {parsePaytablePaste} from "../../../cli/studio-client/src/domain/paytablePaste.js";

describe("paytable paste parser", () => {
    it("parses a tab-separated spreadsheet block with a header", () => {
        const parsed = parsePaytablePaste(
            "Symbol\tMatches\tPayout\nA\t3\t5\nA\t4\t10\nK\t5\t12.5",
            ["A", "K"],
            5,
        );
        expect(parsed.status).toBe("ok");
        expect(parsed.skippedHeader).toBe(true);
        expect(parsed.rows).toEqual([
            {symbolId: "A", matchCount: 3, payout: 5},
            {symbolId: "A", matchCount: 4, payout: 10},
            {symbolId: "K", matchCount: 5, payout: 12.5},
        ]);
    });

    it("rejects unknown symbols, duplicate keys, and impossible match counts", () => {
        const parsed = parsePaytablePaste(
            "Z,3,5\nA,3,5\nA,3,6\nA,9,1\nA,2,-1",
            ["A"],
            5,
        );
        expect(parsed.status).toBe("error");
        expect(parsed.errors.join("\n")).toMatch(/not one of this design's symbols/);
        expect(parsed.errors.join("\n")).toMatch(/duplicate A × 3/);
        expect(parsed.errors.join("\n")).toMatch(/exceeds the 5 reels/);
        expect(parsed.errors.join("\n")).toMatch(/non-negative/);
    });

    it("accepts comma-separated rows and strips spreadsheet quotes", () => {
        const parsed = parsePaytablePaste('"A", 3, 8\n"K", 4, 12', ["A", "K"], 5);
        expect(parsed.status).toBe("ok");
        expect(parsed.rows).toEqual([
            {symbolId: "A", matchCount: 3, payout: 8},
            {symbolId: "K", matchCount: 4, payout: 12},
        ]);
    });
});
