import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {OutcomeSourceProjectAnalyzer} from "../../src/project/OutcomeSourceProjectAnalyzer.js";
import type {StakeEngineOutcomeSourceReading} from "../../src/stakeengine/standalone/StakeEngineOutcomeSourceReading.js";
import type {StakeEngineStandaloneAnalyzer} from "../../src/stakeengine/standalone/StakeEngineStandaloneAnalyzer.js";
import type {PokieProject} from "../../src/project/PokieProject.js";
import {PROJECT_TYPE_CAPABILITIES} from "../../src/project/ProjectCapabilities.js";

describe("OutcomeSourceProjectAnalyzer POKIE Stake provenance", () => {
    let directory: string;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-stake-provenance-"));
        fs.writeFileSync(path.join(directory, "pokie-info.json"), JSON.stringify({
            schemaVersion: 1,
            generatedBy: "pokie stakeengine export",
            pokieVersion: "2.0.0",
            generatedAt: "2026-01-01T00:00:00.000Z",
            game: {id: "feature-game", name: "Feature Game", version: "0.1.0"},
            modes: [{
                name: "base",
                betMode: "base",
                stake: 1,
                cost: 1,
                outcomeCount: 1,
                libraryId: "feature-game-base",
                libraryHash: `sha256:${"a".repeat(64)}`,
                events: "books_base.jsonl.zst",
                weights: "lookup_base.csv",
                generator: {
                    algorithm: "pokie-exact-reel-enumeration-v1",
                    strategy: "capped-coverage",
                    totalOutcomeSpaceSize: 1000,
                    sampledRawCount: 100,
                    seed: "sample-seed",
                    pokieVersion: "2.0.0",
                    game: {id: "feature-game", name: "Feature Game", version: "0.1.0"},
                    maxExactOutcomeSpaceSize: 50,
                    generatedAt: "2026-01-01T00:00:00.000Z",
                    sourceFeatures: ["freeGames"],
                },
            }],
            files: ["index.json", "pokie-info.json", "books_base.jsonl.zst", "lookup_base.csv"],
        }));
    });

    afterEach(() => {
        fs.rmSync(directory, {recursive: true, force: true});
    });

    it("surfaces exact/sampled coverage and source feature scope from pokie-info.json", async () => {
        const reader = {
            readFromDirectory: () => Promise.resolve({
                stakeDir: directory,
                modes: [{modeName: "base", cost: 1, outcomes: []}],
                issues: [],
            }),
        } as unknown as StakeEngineOutcomeSourceReading;
        const analyzer = {
            analyze: () => ({
                stakeDir: directory,
                modes: [{
                    modeName: "base", cost: 1, outcomeCount: 1, totalWeight: 1,
                    rtp: 0.56, hitFrequency: 0.1, zeroWinFrequency: 0.9, variance: 1,
                    standardDeviation: 1, maxPayoutMultiplier: 1, maxRatio: 1,
                    maxWinProbability: 1, nonInvertibleRatioCount: 0,
                    payoutDistribution: [], eventClassificationBreakdown: [],
                }],
            }),
        } as unknown as StakeEngineStandaloneAnalyzer;
        const report = await new OutcomeSourceProjectAnalyzer(undefined, undefined, reader, analyzer).analyze({
            type: "stakeAdapter",
            rootPath: directory,
            capabilities: PROJECT_TYPE_CAPABILITIES.stakeAdapter,
            provenance: "test fixture",
        } as PokieProject);

        expect(report.modes[0].generator).toMatchObject({strategy: "capped-coverage", sourceFeatures: ["freeGames"]});
        expect(report.warnings).toEqual(expect.arrayContaining([
            expect.stringContaining("later-settling feature(s) freeGames"),
        ]));
    });

    it("uses the reader's bounded-memory streaming capability instead of materializing outcomes", async () => {
        const analysis = {
            stakeDir: directory,
            modes: [{
                modeName: "base", cost: 1, outcomeCount: 1, totalWeight: 1,
                rtp: 0.56, hitFrequency: 0.1, zeroWinFrequency: 0.9, variance: 1,
                standardDeviation: 1, maxPayoutMultiplier: 1, maxRatio: 1,
                maxWinProbability: 1, nonInvertibleRatioCount: 0,
                payoutDistribution: [], eventClassificationBreakdown: [],
            }],
        };
        const reader = {
            readFromDirectory: () => {
                throw new Error("materializing read must not be used when streaming is available");
            },
            analyzeFromDirectory: () => Promise.resolve({stakeDir: directory, issues: [], analysis}),
        };
        const analyzer = {
            analyze: () => {
                throw new Error("materializing analyzer must not be used when streaming is available");
            },
        } as unknown as StakeEngineStandaloneAnalyzer;

        const report = await new OutcomeSourceProjectAnalyzer(undefined, undefined, reader, analyzer).analyze({
            type: "stakeAdapter",
            rootPath: directory,
            capabilities: PROJECT_TYPE_CAPABILITIES.stakeAdapter,
            provenance: "test fixture",
        } as PokieProject);

        expect(report.modes.map((mode) => mode.modeName)).toEqual(["base"]);
        expect(report.modes[0].analysis.rtp).toBe(0.56);
    });
});
