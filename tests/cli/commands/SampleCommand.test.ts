import fs from "fs";
import os from "os";
import path from "path";
import {OutcomeSourceCommand} from "../../../cli/commands/OutcomeSourceCommand.js";
import type {OutcomeSourceProjectAnalyzing} from "../../../src/project/OutcomeSourceProjectAnalyzing.js";
import type {OutcomeSourceSampleResult} from "../../../src/project/sampleOutcomeSourceProject.js";

describe("OutcomeSourceCommand sample mode default", () => {
    let directory: string;
    let logSpy: jest.SpyInstance;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-sample-default-mode-"));
        fs.writeFileSync(path.join(directory, "index.json"), JSON.stringify({modes: [{modeName: "base"}]}));
        logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(directory, {recursive: true, force: true});
        logSpy.mockRestore();
    });

    it("uses the sole declared mode when --mode is omitted", async () => {
        const sample = jest.fn<Promise<OutcomeSourceSampleResult<string>>, [unknown, string, unknown]>(() => {
            throw new Error("sample reached");
        });
        const command = new OutcomeSourceCommand(
            {resolve: () => Promise.resolve({type: "outcomeLibrary", rootPath: directory, capabilities: [], provenance: "test"})} as never,
            {analyze: jest.fn()} as unknown as OutcomeSourceProjectAnalyzing,
            sample as never,
        );

        await expect(command.run(["sample", directory, "--seed", "demo"])).rejects.toThrow("sample reached");
        expect(sample).toHaveBeenCalledTimes(1);
        expect(sample.mock.calls[0][1]).toBe("base");
    });

    it("still refuses to guess when several modes are declared", async () => {
        fs.writeFileSync(path.join(directory, "index.json"), JSON.stringify({modes: [{modeName: "base"}, {modeName: "ante"}]}));
        const sample = jest.fn();
        const command = new OutcomeSourceCommand(
            {resolve: () => Promise.resolve({type: "outcomeLibrary", rootPath: directory, capabilities: [], provenance: "test"})} as never,
            {analyze: jest.fn()} as unknown as OutcomeSourceProjectAnalyzing,
            sample as never,
        );

        await expect(command.run(["sample", directory, "--seed", "demo"])).rejects.toThrow(/--mode is required.*Available modes/);
        expect(sample).not.toHaveBeenCalled();
    });

    it("keeps an explicit --mode selection", async () => {
        fs.writeFileSync(path.join(directory, "index.json"), JSON.stringify({modes: [{modeName: "base"}, {modeName: "ante"}]}));
        const sample = jest.fn<Promise<OutcomeSourceSampleResult<string>>, [unknown, string, unknown]>(() => {
            throw new Error("sample reached");
        });
        const command = new OutcomeSourceCommand(
            {resolve: () => Promise.resolve({type: "outcomeLibrary", rootPath: directory, capabilities: [], provenance: "test"})} as never,
            {analyze: jest.fn()} as unknown as OutcomeSourceProjectAnalyzing,
            sample as never,
        );

        await expect(command.run(["sample", directory, "--mode", "ante", "--seed", "demo"])).rejects.toThrow("sample reached");
        expect(sample.mock.calls[0][1]).toBe("ante");
    });
});
