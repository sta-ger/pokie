import {validateOptimizationRequest} from "../../src/optimization/validateOptimizationRequest.js";
import {optimizationRequest} from "../contracts/fixtures/OptimizationFixture.js";

describe("validateOptimizationRequest", () => {
    it("defaults an omitted lock list to no additional locks", () => {
        const request = optimizationRequest();
        Reflect.deleteProperty(request.policy, "locks");

        expect(validateOptimizationRequest(request).policy.locks).toEqual([]);
    });

    it("normalizes an RTP percent target and its absolute percentage-point tolerance to ratio", () => {
        const request = optimizationRequest();
        request.targets = [{metric: "rtp", unit: "percent", value: 96, tolerance: {kind: "absolute", value: 1}}];

        const normalized = validateOptimizationRequest(request);

        expect(normalized.targets[0]).toMatchObject({unit: "ratio", value: 0.96, tolerance: {kind: "absolute", value: 0.01}});
    });

    it("rejects an RTP percentage outside [0,100]", () => {
        const request = optimizationRequest();
        request.targets = [{metric: "rtp", unit: "percent", value: 101}];

        expect(() => validateOptimizationRequest(request)).toThrow(/RTP percentage/);
    });
});
