import type {GameBlueprint} from "../../src/generated/GameBlueprint.js";
import {AdvancedModelSourceValidator} from "../../src/validation/AdvancedModelSourceValidator.js";
import {createStarterGameBlueprint} from "../../cli/build/createStarterGameBlueprint.js";

// A small fully-enumerable model, matching the ordinary validation-budget fixture. It makes an
// authored max-win cap cheap to exercise through the real runtime analysis path.
function deterministicStarter(maxWin?: {value: number; unit: "betMultiple"}): GameBlueprint {
    const blueprint = createStarterGameBlueprint();
    Reflect.deleteProperty(blueprint, "symbolWeights");
    return {
        ...blueprint,
        ...(maxWin === undefined ? {} : {maxWin}),
        paylines: [
            [0, 0, 0, 0, 0],
            [1, 1, 1, 1, 1],
            [2, 2, 2, 2, 2],
        ],
        reelStrips: [
            ["A", "K", "Q", "J", "J"],
            ["K", "Q", "A", "J", "J"],
            ["Q", "K", "J", "A", "J"],
            ["K", "J", "Q", "A", "J"],
            ["J", "Q", "K", "J", "A"],
        ],
    };
}

describe("advanced validation of an authored max-win cap", () => {
    it("installs the authored logical-round cap instead of reporting a cap-less runtime", async () => {
        const report = await new AdvancedModelSourceValidator().validate({
            kind: "blueprint",
            model: deterministicStarter({value: 10, unit: "betMultiple"}),
        });

        expect(report.status).toBe("complete");
        expect(report.verdict).not.toBe("violated");
        // A passing max-win invariant is not reported as a violation row at all. The old
        // analysis ran a cap-less session and emitted one violation per evaluated path.
        expect(report.checks.filter((check) => check.id === "invariants.max-win")).toEqual([]);
        expect(report.checks.some((check) => check.id === "invariants.runtime" && check.status === "pass")).toBe(true);
    });
});
