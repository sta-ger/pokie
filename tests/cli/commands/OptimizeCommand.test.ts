import fs from "fs";
import os from "os";
import path from "path";
import {OptimizeCommand} from "../../../cli/commands/OptimizeCommand.js";
import type {ProjectOptimizationService} from "../../../src/optimization/ProjectOptimizationService.js";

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

describe("OptimizeCommand progress", () => {
    let directory: string;
    let logSpy: jest.SpyInstance;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-optimize-progress-"));
        logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
        errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(directory, {recursive: true, force: true});
        logSpy.mockRestore();
        errorSpy.mockRestore();
    });

    it("shows a plan and human progress on stderr by default", async () => {
        const blueprintFile = path.join(directory, "game.blueprint.json");
        fs.writeFileSync(blueprintFile, JSON.stringify({
            info: {id: "progress-slot", name: "Progress Slot", version: "0.1.0"},
            reels: 3,
            rows: 2,
            symbols: ["A", "B", "C"],
            paytable: {A: {"3": 5}, B: {"3": 3}, C: {"3": 1}},
            reelStrips: [["A", "B", "C"], ["A", "B", "C"], ["A", "B", "C"]],
            availableBets: [1],
        }, null, 2));
        const policyFile = path.join(directory, "policy.json");
        fs.writeFileSync(policyFile, JSON.stringify({
            ...request,
            policy: {...request.policy, budget: 2, tunables: [{path: "/paytable/A/3", values: [1, 2]}]},
        }, null, 2));

        const evidence = {
            version: 1 as const,
            sourceRevision: "sha256:test",
            adapter: "blueprint:v1",
            strategy: "exact-finite-v1" as const,
            request,
            domainSize: "2",
            evaluated: 1,
            rejected: 0,
            consumedWork: 1,
            exhaustive: false,
            numericRepresentation: "IEEE-754 binary64 moments; native integer weights preserved" as const,
            evaluations: [],
            phase: "search" as const,
            work: {stage: "Generating outcomes", current: "10", total: "10", unit: "outcomes"},
        };
        const service = {
            optimize: jest.fn((_project, _request, options) => {
                options?.onProgress?.(evidence);
                return Promise.resolve({status: "infeasible", diagnostics: [], evidence});
            }),
        } as unknown as ProjectOptimizationService;

        const exitCode = await new OptimizeCommand(service).run([blueprintFile, "--policy", policyFile]);

        expect(exitCode).toBe(2);
        const printed = errorSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("Optimize plan: exact-finite-v1");
        expect(printed).toContain("2 candidate(s) at most");
        expect(printed).toContain("Optimize: 1/2 candidate(s) measured");
        expect(printed).toContain("remaining");
        expect(printed).not.toContain("Optimize warning");
    });

    it("keeps stderr machine-readable with --progress", async () => {
        const blueprintFile = path.join(directory, "game.blueprint.json");
        fs.writeFileSync(blueprintFile, JSON.stringify({
            info: {id: "progress-slot", name: "Progress Slot", version: "0.1.0"},
            reels: 3,
            rows: 2,
            symbols: ["A", "B", "C"],
            paytable: {A: {"3": 5}, B: {"3": 3}, C: {"3": 1}},
            reelStrips: [["A", "B", "C"], ["A", "B", "C"], ["A", "B", "C"]],
            availableBets: [1],
        }, null, 2));
        const policyFile = path.join(directory, "policy.json");
        fs.writeFileSync(policyFile, JSON.stringify(request, null, 2));
        const evidence = {
            version: 1 as const,
            sourceRevision: "sha256:test",
            adapter: "blueprint:v1",
            strategy: "exact-finite-v1" as const,
            request,
            domainSize: "1",
            evaluated: 0,
            rejected: 0,
            consumedWork: 0,
            exhaustive: false,
            numericRepresentation: "IEEE-754 binary64 moments; native integer weights preserved" as const,
            evaluations: [],
        };
        const service = {
            optimize: jest.fn((_project, _request, options) => {
                options?.onProgress?.(evidence);
                return Promise.resolve({status: "infeasible", diagnostics: [], evidence});
            }),
        } as unknown as ProjectOptimizationService;

        await new OptimizeCommand(service).run([blueprintFile, "--policy", policyFile, "--progress"]);

        const lines = errorSpy.mock.calls.map((call) => String(call[0]));
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0]!)).toMatchObject({type: "progress", evidence: {domainSize: "1"}});
    });
});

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
