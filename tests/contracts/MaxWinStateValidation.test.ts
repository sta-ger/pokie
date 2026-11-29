import {validateExecutableState} from "../../src/runtime/validateExecutableState.js";

describe("max-win executable state schema", () => {
    const schema = {kind: "max-win" as const, maxWinMultiple: 10, base: {kind: "base" as const}};

    it("accepts the decorator's finite round accounting", () => {
        expect(() => validateExecutableState({roundPaid: 4, roundWin: 10, base: {}}, schema)).not.toThrow();
    });

    it("rejects invalid round accounting instead of treating the envelope as unknown", () => {
        expect(() => validateExecutableState({roundPaid: -1, roundWin: 0, base: {}}, schema)).toThrow("Invalid max-win round accounting.");
        expect(() => validateExecutableState({roundPaid: 0, base: {}}, schema)).toThrow("Invalid max-win round accounting.");
    });

    it("rejects an invalid authored multiplier", () => {
        expect(() => validateExecutableState({roundPaid: 0, roundWin: 0, base: {}}, {...schema, maxWinMultiple: 0})).toThrow("Invalid max-win multiplier.");
    });
});
