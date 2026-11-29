import {validatePlaySessionRequest} from "../../../cli/studio/runtime/validatePlaySessionRequest.js";

describe("validatePlaySessionRequest starting preview credits", () => {
    it("accepts a finite non-negative starting balance", () => {
        expect(validatePlaySessionRequest({startingCredits: 25000})).toEqual({startingCredits: 25000});
        expect(validatePlaySessionRequest({startingCredits: 0})).toEqual({startingCredits: 0});
    });

    it("rejects a negative, non-finite or absurd starting balance", () => {
        expect(() => validatePlaySessionRequest({startingCredits: -1})).toThrow(/startingCredits/);
        expect(() => validatePlaySessionRequest({startingCredits: Number.NaN})).toThrow(/startingCredits/);
        expect(() => validatePlaySessionRequest({startingCredits: Number.POSITIVE_INFINITY})).toThrow(/startingCredits/);
        expect(() => validatePlaySessionRequest({startingCredits: 1_000_000_001})).toThrow(/startingCredits/);
        expect(() => validatePlaySessionRequest({startingCredits: "2000"})).toThrow(/startingCredits/);
    });
});
