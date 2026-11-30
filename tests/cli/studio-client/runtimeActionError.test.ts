import {classifyRuntimeActionErrorReason, describeRuntimeActionError} from "../../../cli/studio-client/src/domain/runtimeActionError.js";

describe("runtime action error copy", () => {
    it("classifies a canPlayNextGame refusal as a blocked bet/credits outcome", () => {
        const reason = classifyRuntimeActionErrorReason(
            "Session cannot play the next round (canPlayNextGame() returned false).",
        );

        expect(reason).toBe("blocked");
        expect(describeRuntimeActionError("This spin", "Session cannot play the next round (canPlayNextGame() returned false)."))
            .toBe("This spin was blocked by the game. Check the selected bet, bet mode and remaining credits, then try again.");
    });

    it("keeps an unknown runtime failure in the retryable category", () => {
        expect(classifyRuntimeActionErrorReason("Unexpected renderer failure.")).toBe("other");
    });
});
