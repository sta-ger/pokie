import {describeProjectSwitchConflict} from "../../../cli/studio-client/src/domain/projectSwitchConfirmation.js";

describe("project switch confirmation", () => {
    it("names running work in producer language instead of raw operation ids", () => {
        const message = describeProjectSwitchConflict(["artifact-build", "optimization"]);
        expect(message).toBe(
            "Studio is still running: Building game output, Optimizing math. Opening another project stops that work. Open the other project anyway?",
        );
        expect(message).not.toContain("artifact-build");
    });

    it("falls back to a neutral phrase when the server lists no operations", () => {
        expect(describeProjectSwitchConflict([])).toContain("active Studio work");
    });
});
