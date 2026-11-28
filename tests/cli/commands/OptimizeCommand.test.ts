import fs from "fs";
import os from "os";
import path from "path";
import {OptimizeCommand} from "../../../cli/commands/OptimizeCommand.js";

const request = {
    targets: [{metric: "rtp", unit: "ratio", value: 0.9, tolerance: {kind: "absolute", value: 0.01}}],
    policy: {
        strategy: "exact-finite-v1",
        seed: "optimize-apply-test",
        budget: 1,
        maxOutcomes: 1000,
        mode: "base",
        stake: 1,
        scope: "paid-entry",
        tunables: [{path: "/paytable/A/3", values: [1]}],
        locks: [],
    },
};

describe("OptimizeCommand --apply", () => {
    let directory: string;
    let logSpy: jest.SpyInstance;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-optimize-apply-"));
        logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(directory, {recursive: true, force: true});
        logSpy.mockRestore();
    });

    it("reuses evidence.request from a reviewed optimize output when --policy is omitted", async () => {
        const reviewFile = path.join(directory, "review.json");
        fs.writeFileSync(reviewFile, JSON.stringify({status: "success", evidence: {request}, review: {}}));

        const exitCode = await new OptimizeCommand().run([path.join(directory, "missing.blueprint.json"), "--apply", reviewFile, "--format", "json"]);

        const result = JSON.parse(logSpy.mock.calls[0][0]);
        expect(exitCode).toBe(4);
        expect(result.status).toBe("unsupported");
        expect(JSON.stringify(result)).not.toContain("--policy is required");
    });

    it("asks for --policy when the review file has no embedded request", async () => {
        const reviewFile = path.join(directory, "review.json");
        fs.writeFileSync(reviewFile, JSON.stringify({review: {}}));

        const exitCode = await new OptimizeCommand().run([path.join(directory, "missing.blueprint.json"), "--apply", reviewFile, "--format", "json"]);

        const result = JSON.parse(logSpy.mock.calls[0][0]);
        expect(exitCode).toBe(3);
        expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({path: "policy", message: expect.stringContaining("--policy is required")})]));
    });
});
