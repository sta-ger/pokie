import {buildSourceOutcomeLibraryFolder} from "../../certification/CertificationPackTestFixtures.js";
import {aggregate, featureAnalyticsReport} from "../../contracts/fixtures/FeatureAnalyticsFixture.js";
import {withRareStakeDirectory, expectRareMetrics} from "../../stakeengine/standalone/StakeProbabilityTestFixtures.js";
import {
    CertificationPackBuilder,
    OutcomeLibraryFolderWriter,
    OutcomeSourceProjectAnalyzing,
    OutcomeSourceProjectReport,
    loadPokieGame,
    ParallelSimulationRunner,
    PokieProject,
    PROJECT_TYPE_CAPABILITIES,
    ProjectResolving,
    ProjectTargetResolver,
    ProjectTargetMalformedError,
    ProjectTargetUnsupportedError,
    SimulationReport,
    SimulationReportRendering,
    SimulationReportSet,
} from "@fromstan/pokie";
import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import {ReportCommand} from "../../../cli/commands/ReportCommand.js";
import {SimCommand} from "../../../cli/commands/SimCommand.js";
import {createPackageExtractionTestEnvironment, PACKAGE_EXTRACTION_TEST_TIMEOUT} from "../../contracts/fixtures/PackageExtractionFixture.js";
import {buildOutcomeLibraryFolderModeInput} from "../../weightedoutcome/folder/OutcomeLibraryFolderTestFixtures.js";

const report: SimulationReport = {
    game: {id: "sample-slot", name: "Sample Slot", version: "0.1.0"},
    requestedRounds: 10000,
    rounds: 9800,
    seed: "demo",
    totalBet: 9800,
    totalWin: 9331.4,
    rtp: 0.9522,
    hitFrequency: 0.241,
    maxWin: 120.5,
    durationMs: 1234,
    spinsPerSecond: 7942,
    reproducibility: {
        game: {id: "sample-slot", name: "Sample Slot", version: "0.1.0"},
        seed: "demo",
        requestedRounds: 10000,
        actualRounds: 9800,
        command: "pokie sim <packageRoot> --rounds 10000 --seed demo",
    },
    warnings: [],
    recommendations: [],
};

function omitNewReportFields(fullReport: SimulationReport): object {
    const {game, requestedRounds, rounds, seed, totalBet, totalWin, rtp, hitFrequency, maxWin, durationMs, spinsPerSecond} = fullReport;
    return {game, requestedRounds, rounds, seed, totalBet, totalWin, rtp, hitFrequency, maxWin, durationMs, spinsPerSecond};
}

function createStubReadFile(files: Record<string, string>): (file: string) => string {
    return (file: string) => {
        if (!(file in files)) {
            const error = new Error(`ENOENT: no such file or directory, open '${file}'`) as NodeJS.ErrnoException;
            error.code = "ENOENT";
            throw error;
        }
        return files[file];
    };
}

async function simulateReport(fixtureRoot: string, rounds: number, output: string): Promise<void> {
    const started = performance.now();
    const phases: Array<{phase: string; elapsedMs: number}> = [];
    const record = (phase: string): void => {
        phases.push({phase, elapsedMs: Math.round(performance.now() - started)});
    };
    let loads = 0;
    const command = new SimCommand(async root => {
        const load = ++loads;
        record(`load-${load}-start`);
        const game = await loadPokieGame(root);
        record(`load-${load}-end`);
        return game;
    }, undefined, undefined, undefined, (root, count, options) => new ParallelSimulationRunner(root, count, {
        ...options, onPhase: record,
    }));
    try {
        await command.run([fixtureRoot, "--rounds", String(rounds), "--seed", "demo", "--out", output]);
        record("command-completed");
        expect(loads).toBe(2); // Metadata and execution each own a real loader lease.
    } finally {
        console.info(`Report simulation phases (${path.basename(fixtureRoot)}): ${JSON.stringify(phases)}`);
    }
}

function useReportSimulationFixture(name: string): () => string {
    let root: string;
    let restoreRuntimeEnvironment: (() => void) | undefined;
    beforeAll(() => {
        // These consumers execute real JS but do not compile a public package.
        // Declare the staged runtime so neither loader lease copies the checkout.
        restoreRuntimeEnvironment = createPackageExtractionTestEnvironment({runtimeFilesOnly: true});
        root = path.join(os.tmpdir(), name);
        fs.cpSync(path.join(__dirname, "..", "fixtures", name), root, {
            recursive: true,
            filter: source => !["node_modules", ".pokie-runtime-cache"].includes(path.basename(source)),
        });
        const manifest = path.join(root, "package.json");
        fs.writeFileSync(manifest, JSON.stringify({...JSON.parse(fs.readFileSync(manifest, "utf8")), dependencies: {"@fromstan/pokie": "*"}}));
    }, PACKAGE_EXTRACTION_TEST_TIMEOUT);
    afterEach(() => {
        // Check the leases before deleting storage; deletion cannot prove release.
        expect(fs.readdirSync(os.tmpdir()).filter(entry => entry.startsWith("pokie-runtime-"))).toEqual([]);
    });
    afterAll(() => restoreRuntimeEnvironment?.());
    return () => root;
}

// This fixture intentionally does not use StakeEngineExporter: report must accept the public Stake outcome
// schema from another generator, including arbitrary per-mode filenames and event vocabulary, without relying
// on POKIE's reconstruction-only manifest.
function writeForeignStakeOutcomeDirectory(dir: string): void {
    fs.writeFileSync(
        path.join(dir, "index.json"),
        JSON.stringify({modes: [{name: "base", cost: 1, events: "vendor-books.zst", weights: "vendor-lookup.csv"}]}),
    );
    fs.writeFileSync(path.join(dir, "vendor-lookup.csv"), "0,900,0\n1,100,150\n");
    const books = [
        {id: 0, payoutMultiplier: 0, events: [{index: 0, type: "vendorAnticipation"}]},
        {id: 1, payoutMultiplier: 150, events: [{index: 0, type: "vendorMultiplier", value: 2}]},
    ]
        .map((line) => JSON.stringify(line))
        .join("\n") + "\n";
    fs.writeFileSync(path.join(dir, "vendor-books.zst"), zlib.zstdCompressSync(Buffer.from(books, "utf-8")));
}

describe("ReportCommand", () => {
    it("renders a real canonical pack to PDF and refuses to replace a user report or publish bad templates", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "report-pack-"));
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
        try {
            const source = path.join(root, "source"),
                out = path.join(root, "pack"),
                output = path.join(root, "assessment.pdf");
            await buildSourceOutcomeLibraryFolder(source);
            const built = await new CertificationPackBuilder("1.3.0").buildFromBundle(source, [{modeName: "base", seed: "s", sampleCount: 2}], out);
            expect(built.index).toBeDefined();
            const command = new ReportCommand();
            await command.run([path.join(out, "index.json"), "--format", "pdf", "--out", output]);
            const bytes = fs.readFileSync(output);
            expect(bytes.toString()).toContain("%PDF-1.4");
            expect(bytes.toString()).toContain("preparation only");
            expect(log.mock.calls.flat().join(" ")).toContain("preparation only");

            // A pack directory is the natural user spelling; it must route to the same canonical
            // index rather than being mistaken for a Stake Engine outcome directory because it
            // happens to contain index.json.
            const directoryOutput = path.join(root, "assessment-from-directory.pdf");
            await command.run([out, "--format", "pdf", "--out", directoryOutput]);
            expect(fs.readFileSync(directoryOutput).toString()).toContain("%PDF-1.4");

            await expect(command.run([path.join(out, "index.json"), "--format", "pdf", "--out", output])).rejects.toThrow(/destination already exists/);
            expect(fs.readFileSync(output)).toEqual(bytes);
            const template = path.join(root, "broken.json"),
                missingOutput = path.join(root, "missing.html");
            fs.writeFileSync(template, JSON.stringify({schemaVersion: 99}));
            await expect(command.run([path.join(out, "index.json"), "--format", "html", "--template", template, "--out", missingOutput])).rejects.toThrow(/presentation template file/);
            expect(fs.existsSync(missingOutput)).toBe(false);
            await expect(command.run([path.join(out, "index.json"), "--format", "html", "--template", path.join(root, "no-template.json"), "--out", missingOutput])).rejects.toThrow(/presentation template file/);

            const packDirectoryOutput = path.join(root, "pack-output");
            fs.mkdirSync(packDirectoryOutput);
            await expect(command.run([path.join(out, "index.json"), "--format", "html", "--out", packDirectoryOutput])).rejects.toThrow(/is a folder, not a file/);

            const insidePack = path.join(out, "report.html");
            await expect(command.run([path.join(out, "index.json"), "--format", "html", "--out", insidePack])).rejects.toThrow(/inside certification pack/);
            expect(fs.existsSync(insidePack)).toBe(false);
        } finally {
            log.mockRestore();
            fs.rmSync(root, {recursive: true, force: true});

        }
    });

    it("has the expected name and description", () => {
        const command = new ReportCommand();

        expect(command.getName()).toBe("report");
        expect(command.getDescription().length).toBeGreaterThan(0);
    });

    it("throws when run without a report path", async () => {
        const command = new ReportCommand();

        await expect(command.run([])).rejects.toThrow(/Usage: pokie report <projectOrSimulationReportJson>/);
    });

    it("throws a descriptive error for an unknown option", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));

        await expect(command.run(["sim.json", "--bogus"])).rejects.toThrow(/Unknown option "--bogus"/);
    });

    it("throws a descriptive error that lists every accepted format", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));

        await expect(command.run(["sim.json", "--format", "xml"])).rejects.toThrow(/--format must be "markdown", "html", "json", "console", or "pdf"/);
    });

    it("throws a descriptive error when --out has no value", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));

        await expect(command.run(["sim.json", "--out"])).rejects.toThrow(/--out requires a file path/);
    });

    it("throws a clear error when the report file does not exist", async () => {
        const command = new ReportCommand(createStubReadFile({}));

        await expect(command.run(["missing.json"])).rejects.toThrow(/Could not read simulation report at "missing\.json"/);
    });

    it("throws a clear error when the report file is not valid JSON", async () => {
        const command = new ReportCommand(createStubReadFile({"broken.json": "{not json"}));

        await expect(command.run(["broken.json"])).rejects.toThrow(/"broken\.json" is not valid JSON/);
    });

    it("throws a clear error when the JSON does not look like a simulation report", async () => {
        const command = new ReportCommand(createStubReadFile({"other.json": JSON.stringify({foo: "bar"})}));

        await expect(command.run(["other.json"])).rejects.toThrow(/does not look like a pokie sim report/);
    });

    it("rejects malformed optional renderer content before emitting a partial document", async () => {
        const malformed = {...report, warnings: "not an array"};
        const command = new ReportCommand(createStubReadFile({"broken-report.json": JSON.stringify(malformed)}));

        await expect(command.run(["broken-report.json"])).rejects.toThrow(/does not look like a pokie sim report/);
    });

    describe.each(["single", "all-mode", "historical-native"])("saved extensions: %s", kind => {
        const malformed: Array<[string, unknown]> = [
            ["analytics", {}],
            ["rounds", -1],
            ["rounds", 0.5],
            ["analytics.subrounds", 0.5],
            ["analytics.features.extra", null],
            ["analytics.features.freeGames", null],
            ["analytics.features.freeGames.durationHistogram", [0]],
            ["sampling.acceptedSubrounds", -1],
            ["sampling.excludedSubrounds", 0.5],
            ["sampling.carriedSubrounds", "1"],
            ["logicalRounds.rounds", -1],
            ["logicalRounds.steps", 0.5],
            ["diagnostics.samples", -1],
            ["diagnostics.samples", 0.5],
            ["diagnostics.achievedRtpHalfWidth", -0.1],
            ["diagnostics.achievedRtpHalfWidth", "0.1"],
            ["convergence.achievedRtpHalfWidth", -0.1],
            ["convergence.rtpTolerance", -0.1],
            ["convergence.checksPerformed", 0.5],
            ["rtpConfidenceInterval95.low", "bad"],
            ["reelSequences.0.variants.0.probabilityRatio", null],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "-1", denominator: "2"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "0", denominator: "2"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "1", denominator: "0.5"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "1", denominator: "0"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "2", denominator: "1"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "<img src=x onerror=alert(1)>", denominator: "1"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: 1, denominator: "2"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "1e-7", denominator: "2"}],
            ["reelSequences.0.variants.0.probabilityRatio", {numerator: "1", denominator: "2", extra: true}],
        ];
        it.each(malformed)("rejects %s = %j before projection/rendering", async (field, invalid) => {
            const saved = JSON.parse(JSON.stringify(featureAnalyticsReport())) as Record<string, unknown>;
            saved.convergence = {minRounds: 2, checkIntervalRounds: 2, stableChecks: 1, checksPerformed: 0, consecutiveStableChecks: 0, achievedRtpHalfWidth: null, rtpTolerance: 0.01};
            saved.reelSequences = [{reelIndex: 0, context: "logical-round", model: "fixture", selections: 0, variants: [{id: "rare", weight: 1, probability: 0.5, count: 0, frequency: 0, uncovered: true, probabilityRatio: {numerator: "1", denominator: "2"}}]}];
            let target = saved;
            const keys = field.split(".");
            for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>;
            target[keys[keys.length - 1]] = invalid;
            let payload: unknown = saved;
            if (kind === "all-mode") payload = {game: report.game, requestedRounds: report.requestedRounds, seed: report.seed, modes: {base: report, buy: saved}};
            if (kind === "historical-native") payload = {
                libraryId: "native", libraryHash: "hash", modeName: "base", requestedRounds: 10, durationMs: 1,
                statistics: {...aggregate().getStatistics(), ...saved},
            };
            const render = jest.fn();
            const command = new ReportCommand(() => JSON.stringify(payload), undefined, {markdown: {render}, html: {render}});
            const error = await command.run(["malformed.json"]).catch((failure: unknown) => failure);
            expect(error).toBeInstanceOf(Error);
            expect(error).not.toBeInstanceOf(TypeError);
            expect((error as Error).message).toContain("Invalid simulation report");
            expect((error as Error).message).toContain(field.replace(/\.(\d+)\./g, "[$1]."));
            expect(render).not.toHaveBeenCalled();
        });
    });

    it.each([-1, 0.5, "1"])("rejects historical native logical sample counts %j before building", async invalid => {
        const statistics = aggregate().getStatistics();
        const source = {libraryId: "native", libraryHash: "hash", modeName: "base", requestedRounds: 10, durationMs: 1,
            statistics: {...statistics, logicalRoundMetrics: {...statistics, rounds: invalid, logicalRoundMetrics: undefined}}};
        await expect(new ReportCommand(() => JSON.stringify(source)).run(["native.json"])).rejects.toThrow("statistics.logicalRoundMetrics.rounds");
    });

    it("prints Markdown to the console by default", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("# Simulation Report: Sample Slot");
        expect(printed).toContain("**RTP**: 95.22%");

        logSpy.mockRestore();
    });

    it("prints HTML to the console when --format html is given", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json", "--format", "html"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("<!DOCTYPE html>");
        expect(printed).toContain("<h1>Simulation Report: Sample Slot</h1>");

        logSpy.mockRestore();
    });

    it("prints the complete parseable simulation report payload when --format json is given", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json", "--format", "json"]);

        expect(JSON.parse(logSpy.mock.calls[0][0])).toEqual(report);
        logSpy.mockRestore();
    });

    it("writes the rendered report to --out and logs a confirmation", async () => {
        const writeFile = jest.fn();
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}), writeFile);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json", "--format", "html", "--out", "report.html"]);

        expect(writeFile).toHaveBeenCalledTimes(1);
        const [file, contents] = writeFile.mock.calls[0];
        expect(file).toBe("report.html");
        expect(contents).toContain("<!DOCTYPE html>");
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain('Report written to "report.html".');

        logSpy.mockRestore();
    });

    it("--quiet with --out writes the report without echoing the rendered document", async () => {
        const writeFile = jest.fn();
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}), writeFile);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json", "--format", "html", "--out", "report.html", "--quiet"]);

        expect(writeFile).toHaveBeenCalledTimes(1);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).not.toContain("<!DOCTYPE html>");
        expect(printed).toContain('Report written to "report.html".');
        logSpy.mockRestore();
    });

    it("rejects --quiet without --out", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));

        await expect(command.run(["sim.json", "--quiet"])).rejects.toThrow(/--quiet requires --out/);
    });

    it("puts the human summary first and keeps technical diagnostics in an opt-in appendix", async () => {
        const analyticsReport = {
            ...report,
            diagnostics: {sampleUnit: "accepted-subround" as const, samples: 9800, achievedRtpHalfWidth: 0.01, precision: "notRequested" as const, coverageLimitations: []},
            analytics: featureAnalyticsReport("populated").analytics,
        };
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(analyticsReport)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json", "--details"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed.indexOf("## What this means")).toBeGreaterThan(-1);
        expect(printed.indexOf("## What this means")).toBeLessThan(printed.indexOf("## Technical appendix"));
        expect(printed.indexOf("## Payout distribution")).toBeLessThan(printed.indexOf("## Technical appendix"));
        expect(printed).toContain("## What to check next");
        expect(printed).toContain("### Feature analytics");
        expect(printed).toContain("accepted spins");
        expect(printed).toContain("combined 95% interval half-width");
        expect(printed).not.toMatch(/subround/i);

        logSpy.mockRestore();
    });

    it("omits the full Markdown appendix unless --details is requested", async () => {
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("## What this means");
        expect(printed).toContain("## Technical details");
        expect(printed).toContain("--details");
        expect(printed).not.toContain("## Technical appendix (audit details)");
        expect(printed).not.toContain("### Feature analytics");

        logSpy.mockRestore();
    });

    it("renders the human summary before the technical appendix in HTML", async () => {
        const analyticsReport = {
            ...report,
            diagnostics: {sampleUnit: "accepted-subround" as const, samples: 9800, achievedRtpHalfWidth: 0.01, precision: "notRequested" as const, coverageLimitations: []},
            analytics: featureAnalyticsReport("populated").analytics,
        };
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(analyticsReport)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json", "--format", "html"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed.indexOf("<h2>What this means</h2>")).toBeLessThan(printed.indexOf("<h2>Technical appendix</h2>"));
        expect(printed).toContain("<h3>Feature analytics</h3>");
        expect(printed).toContain("accepted spins");
        expect(printed).not.toMatch(/subround/i);

        logSpy.mockRestore();
    });

    it("does not write a file when --out is not given", async () => {
        const writeFile = jest.fn();
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}), writeFile);
        jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["sim.json"]);

        expect(writeFile).not.toHaveBeenCalled();

        (console.log as jest.Mock).mockRestore();
    });

    it("wraps an output failure with an actionable destination recovery and does not announce success", async () => {
        const writeFile = jest.fn(() => {
            throw new Error("EACCES");
        });
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}), writeFile);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await expect(command.run(["sim.json", "--out", "locked/report.md"]))
            .rejects.toThrow(/Could not write report to "locked\/report\.md".*existing writable directory/);
        expect(logSpy).not.toHaveBeenCalled();
        logSpy.mockRestore();
    });

    it("refuses to write a report over its own input JSON", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "report-self-output-"));
        const input = path.join(root, "sim.json");
        const original = JSON.stringify(report);
        fs.writeFileSync(input, original);
        try {
            await expect(new ReportCommand().run([input, "--out", input])).rejects.toThrow(
                `Cannot write report to "${input}" because it is also the input. Choose a different --out path.`,
            );
            expect(fs.readFileSync(input, "utf8")).toBe(original);
        } finally {
            fs.rmSync(root, {recursive: true, force: true});
        }
    });

    it("names an unrecognized directory instead of calling it a simulation report", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "report-unrecognized-directory-"));
        try {
            await expect(new ReportCommand().run([root])).rejects.toThrow(/is a directory, not a simulation report.*index\.json/i);
        } finally {
            fs.rmSync(root, {recursive: true, force: true});
        }
    });

    it("names a folder --out destination instead of surfacing an EISDIR rename failure", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "report-output-folder-"));
        const output = path.join(root, "report.md");
        fs.mkdirSync(output);
        const writeFile = jest.fn();
        const command = new ReportCommand(createStubReadFile({"sim.json": JSON.stringify(report)}), writeFile);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
        try {
            await expect(command.run(["sim.json", "--out", output])).rejects.toThrow(`"${output}" is a folder, not a file. Choose a different file path.`);
            expect(writeFile).not.toHaveBeenCalled();
            expect(logSpy).not.toHaveBeenCalled();
        } finally {
            logSpy.mockRestore();
            fs.rmSync(root, {recursive: true, force: true});
        }
    });

    it("accepts and renders an old report JSON without reproducibility/warnings/recommendations fields", async () => {
        const oldShapeReport = omitNewReportFields(report);
        const command = new ReportCommand(createStubReadFile({"old.json": JSON.stringify(oldShapeReport)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["old.json"]);
        await command.run(["old.json", "--format", "html"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("# Simulation Report: Sample Slot");
        expect(printed).not.toContain("## Reproducibility");
        expect(printed).not.toContain("## Warnings");
        expect(printed).not.toContain("## Recommendations");
        expect(printed).not.toContain("## Breakdown");
        expect(printed).toContain("<h1>Simulation Report: Sample Slot</h1>");

        logSpy.mockRestore();
    });
});

function buildMode(id: string, rtp: number, targetRtp?: number): SimulationReport {
    return {
        ...report,
        betMode: id,
        rtp,
        targetRtp,
        rtpDeviation: targetRtp !== undefined ? rtp - targetRtp : undefined,
        averageBet: 1,
        averagePayout: rtp,
    };
}

const reportSet: SimulationReportSet = {
    game: {id: "sample-slot", name: "Sample Slot", version: "0.1.0"},
    requestedRounds: 10000,
    seed: "demo",
    workers: 1,
    modes: {
        base: buildMode("base", 0.94, 0.94),
        ante: buildMode("ante", 0.965),
        "buy-10": buildMode("buy-10", 0.9),
    },
};

// Proves "pokie report" upgrades a raw parse/shape failure into a project-aware message once it turns
// out `reportPath` actually resolves to a recognized PokieProject -- see ReportCommand's own
// resolveProject field comment.
describe("ReportCommand resolved-project boundary", () => {
    function stubProjectResolver(project: PokieProject | undefined): ProjectResolving & {calls: string[]} {
        const calls: string[] = [];
        return {
            calls,
            resolve(targetPath: string) {
                calls.push(targetPath);
                return Promise.resolve(project);
            },
        };
    }

    it("reports a public project kind and simulation route when a non-report project is given", async () => {
        const project = {
            type: "blueprint",
            rootPath: "/blueprints/game.json",
            capabilities: PROJECT_TYPE_CAPABILITIES.blueprint,
            provenance: "test fixture",
        } as PokieProject;
        const resolveProject = stubProjectResolver(project);
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, resolveProject);

        const error = await command.run(["/blueprints/game.json"]).then(
            () => new Error("Expected a non-report project diagnostic."),
            (reason: unknown) => reason,
        );

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain('"/blueprints/game.json" is a Game Blueprint, not a simulation report.');
        expect((error as Error).message).toContain("first build a POKIE game package");
        expect((error as Error).message).toContain('"pokie sim <packagePath> --out <file>"');
        expect((error as Error).message).toContain('Run "pokie inspect <path>" to see compatible next actions.');
        expect((error as Error).message).not.toMatch(/(?:^|[^A-Z])blueprint\b|\btsPackage\b|\bcapability\b|\bregistry\b/);
        expect(resolveProject.calls).toEqual(["/blueprints/game.json"]);
    });

    it("falls back to the original error unchanged when the resolver itself fails", async () => {
        const resolveProject: ProjectResolving = {resolve: () => Promise.reject(new Error("resolver exploded"))};
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, resolveProject);

        await expect(command.run(["missing.json"])).rejects.toThrow(/Could not read simulation report at "missing\.json"/);
    });

    it("leaves an unresolved path's original error unchanged", async () => {
        const resolveProject = stubProjectResolver(undefined);
        const command = new ReportCommand(createStubReadFile({"other.json": JSON.stringify({foo: "bar"})}), undefined, undefined, resolveProject);

        await expect(command.run(["other.json"])).rejects.toThrow(/does not look like a pokie sim report/);
        expect(resolveProject.calls).toEqual(["other.json"]);
    });

    it.each([
        ["missing", new ProjectTargetUnsupportedError("missing WASM sidecar diagnostic", {targetType: "wasm"})],
        ["malformed", new ProjectTargetMalformedError("malformed WASM sidecar diagnostic", {targetType: "wasm"})],
        ["incompatible", new ProjectTargetUnsupportedError("incompatible WASM sidecar diagnostic", {targetType: "wasm"})],
    ])("fails closed for an unresolved %s WASM component without parsing its binary", async (_kind, resolverError) => {
        const readFile = jest.fn(() => "WASM binary must not be parsed");
        const resolver: ProjectResolving = {resolve: () => Promise.reject(resolverError)};
        const command = new ReportCommand(readFile, undefined, undefined, resolver);

        await expect(command.run(["component.wasm"])).rejects.toThrow(resolverError.message);
        expect(readFile).not.toHaveBeenCalled();
    });

    it("fails closed for a resolved WASM component without parsing its binary", async () => {
        const wasm = {type: "wasm", rootPath: "component.wasm", capabilities: PROJECT_TYPE_CAPABILITIES.wasm, provenance: "test fixture"} as PokieProject;
        const readFile = jest.fn(() => "WASM binary must not be parsed");
        const command = new ReportCommand(readFile, undefined, undefined, stubProjectResolver(wasm));

        await expect(command.run(["component.wasm"])).rejects.toThrow(/inspection-only.*cannot yield a runnable|cannot create a simulation report/i);
        expect(readFile).not.toHaveBeenCalled();
    });
});

// Proves the command routing: a mistakenly-given target that resolves to an "outcomeLibrary"/
// "stakeAdapter" project is analyzed through its own canonical outcome-source reader and rendered directly --
// never told to "run pokie sim" first, since neither project type ever gains RUNTIME_EXECUTE_CAPABILITY.
describe("ReportCommand outcome-source project routing", () => {
    function stubProjectResolver(project: PokieProject | undefined): ProjectResolving {
        return {resolve: () => Promise.resolve(project)};
    }

    function stubAnalyzer(report: OutcomeSourceProjectReport | Error): OutcomeSourceProjectAnalyzing & {calls: PokieProject[]} {
        const calls: PokieProject[] = [];
        return {
            calls,
            analyze(project: PokieProject) {
                calls.push(project);
                return report instanceof Error ? Promise.reject(report) : Promise.resolve(report);
            },
        };
    }

    const outcomeLibraryProject: PokieProject = {
        type: "outcomeLibrary",
        rootPath: "/libraries/base",
        capabilities: PROJECT_TYPE_CAPABILITIES.outcomeLibrary,
        provenance: "test fixture",
    };

    it.each(["outcomeLibrary", "stakeAdapter"] as const)("rejects pack templates before %s analysis or output writes", async type => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "report-options-"));
        try {
            const output = path.join(root, "existing.html");
            fs.writeFileSync(output, "caller-owned bytes");
            const analyze = jest.fn();
            const project = {...outcomeLibraryProject, type, capabilities: PROJECT_TYPE_CAPABILITIES[type]};
            const command = new ReportCommand(createStubReadFile({}), undefined, undefined, stubProjectResolver(project), {analyze});
            for (const template of ["missing.json", "invalid.json"]) {
                await expect(command.run([project.rootPath, "--template", template, "--format", "html", "--out", output])).rejects.toThrow(/--template.*only.*pack/);
            }
            expect(analyze).not.toHaveBeenCalled();
            expect(fs.readFileSync(output, "utf8")).toBe("caller-owned bytes");
        } finally {
            fs.rmSync(root, {recursive: true, force: true}); 
        }
    });

    it('renders a canonical-reader-backed exact analysis, with limitations, for a resolved "outcomeLibrary" project', async () => {
        const report: OutcomeSourceProjectReport = {
            rootPath: "/libraries/base",
            descriptor: {kind: "native", streaming: true, limitations: ["never re-derives the game model that produced these outcomes"]},
            issues: [],
            modes: [
                {
                    modeName: "base",
                    analysis: {totalWeight: 1000, rtp: 0.955, hitFrequency: 0.25, zeroWinFrequency: 0.75, variance: 0.1, standardDeviation: 0.3162, maxWin: 500, maxWinProbability: 0.001, payoutDistribution: []},
                },
            ],
        };
        const resolveProject = stubProjectResolver(outcomeLibraryProject);
        const outcomeSourceAnalyzer = stubAnalyzer(report);
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, resolveProject, outcomeSourceAnalyzer);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["/libraries/base"]);

        expect(outcomeSourceAnalyzer.calls).toEqual([outcomeLibraryProject]);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("# Outcome Source Report");
        expect(printed).toContain("## Outcome analysis");
        expect(printed).toContain("never re-derives the game model that produced these outcomes");
        expect(printed).toContain("| base | 95.50% | 25.00% | 0.3162 |");

        logSpy.mockRestore();
    });

    it("labels capped-coverage outcome weights as sampled, never as exact", async () => {
        const report: OutcomeSourceProjectReport = {
            rootPath: "/libraries/sampled",
            descriptor: {kind: "native", streaming: true, limitations: ["never re-derives the game model that produced these outcomes"]},
            issues: [],
            modes: [
                {
                    modeName: "base",
                    analysis: {totalWeight: 5000, rtp: 1.45, hitFrequency: 0.46, zeroWinFrequency: 0.54, variance: 8.3, standardDeviation: 2.88, maxWin: 31, maxWinProbability: 0.0002, payoutDistribution: []},
                    generator: {
                        algorithm: "pokie-exact-reel-enumeration-v1",
                        strategy: "capped-coverage",
                        totalOutcomeSpaceSize: 3200000,
                        sampledRawCount: 5000,
                        maxExactOutcomeSpaceSize: 50000,
                        pokieVersion: "2.0.0",
                        game: {id: "sampled", name: "Sampled", version: "0.1.0"},
                        generatedAt: "2026-01-01T00:00:00.000Z",
                    },
                },
            ],
        };
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, stubProjectResolver(outcomeLibraryProject), stubAnalyzer(report));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["/libraries/sampled"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("## Sampled analysis");
        expect(printed).toContain("sampled coverage (not exact)");
        expect(printed).toContain("5000 deterministic draw(s) from 3200000");
        expect(printed).not.toContain("## Exact analysis");

        logSpy.mockRestore();
    });

    it('prints a resolved "outcomeLibrary" project\'s canonical analysis report as JSON', async () => {
        const report: OutcomeSourceProjectReport = {
            rootPath: "/libraries/base",
            descriptor: {kind: "native", streaming: true, limitations: ["never re-derives the game model that produced these outcomes"]},
            issues: [],
            modes: [
                {
                    modeName: "base",
                    analysis: {totalWeight: 1000, rtp: 0.955, hitFrequency: 0.25, zeroWinFrequency: 0.75, variance: 0.1, standardDeviation: 0.3162, maxWin: 500, maxWinProbability: 0.001, payoutDistribution: []},
                },
            ],
        };
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, stubProjectResolver(outcomeLibraryProject), stubAnalyzer(report));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["/libraries/base", "--format", "json"]);

        expect(JSON.parse(logSpy.mock.calls[0][0])).toEqual(report);
        logSpy.mockRestore();
    });

    it('renders a resolved "outcomeLibrary" project as a complete HTML document', async () => {
        const report: OutcomeSourceProjectReport = {
            rootPath: "/libraries/base",
            descriptor: {kind: "native", streaming: true, limitations: ["source limitation"]},
            issues: [{code: "example-warning", severity: "warning", message: "example issue"}],
            modes: [{modeName: "base", analysis: {totalWeight: 1000, rtp: 0.955, hitFrequency: 0.25, zeroWinFrequency: 0.75, variance: 0.1, standardDeviation: 0.3162, maxWin: 500, maxWinProbability: 0.001, payoutDistribution: []}}],
        };
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, stubProjectResolver(outcomeLibraryProject), stubAnalyzer(report));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["/libraries/base", "--format", "html"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("<!DOCTYPE html>");
        expect(printed).toContain("<h2>Reproducibility</h2>");
        expect(printed).toContain("<h2>Warnings</h2>");
        expect(printed).toContain("<h2>Limitations and recommendations</h2>");
        logSpy.mockRestore();
    });

    it("dispatches a resolved Stake adapter directly to its canonical reader without trying to parse it as report JSON", async () => {
        const stakeAdapterProject: PokieProject = {
            type: "stakeAdapter",
            rootPath: "/stake/base",
            capabilities: PROJECT_TYPE_CAPABILITIES.stakeAdapter,
            provenance: "test fixture",
        };
        const report: OutcomeSourceProjectReport = {
            rootPath: "/stake/base",
            descriptor: {kind: "stakeEngine", streaming: false, limitations: ["reads the adapter's own books"]},
            issues: [],
            modes: [],
        };
        const readFile = jest.fn(() => {
            throw new Error("report JSON should not be read");
        });
        const outcomeSourceAnalyzer = stubAnalyzer(report);
        const command = new ReportCommand(readFile, undefined, undefined, stubProjectResolver(stakeAdapterProject), outcomeSourceAnalyzer);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["/stake/base"]);

        expect(readFile).not.toHaveBeenCalled();
        expect(outcomeSourceAnalyzer.calls).toEqual([stakeAdapterProject]);
        expect(logSpy.mock.calls.map((call) => call[0]).join("\n")).toContain("# Outcome Source Report");

        logSpy.mockRestore();
    });

    it("prints the source's own structural issues instead of an exact analysis when it's malformed", async () => {
        const report: OutcomeSourceProjectReport = {
            rootPath: "/libraries/broken",
            descriptor: {kind: "native", streaming: true, limitations: ["never re-derives the game model that produced these outcomes"]},
            issues: [{code: "outcome-library-folder-manifest-invalid-json", severity: "error", message: "index.json is not valid JSON."}],
            modes: [],
        };
        const resolveProject = stubProjectResolver(outcomeLibraryProject);
        const outcomeSourceAnalyzer = stubAnalyzer(report);
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, resolveProject, outcomeSourceAnalyzer);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["/libraries/broken"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("## Warnings");
        expect(printed).toContain("outcome-library-folder-manifest-invalid-json");
        expect(printed).not.toContain("Exact analysis");

        logSpy.mockRestore();
    });

    it("routes an outcome-source analyzer failure to public project identification and repair guidance", async () => {
        const resolveProject = stubProjectResolver(outcomeLibraryProject);
        const outcomeSourceAnalyzer = stubAnalyzer(new Error("disk exploded"));
        const command = new ReportCommand(createStubReadFile({}), undefined, undefined, resolveProject, outcomeSourceAnalyzer);

        const error = await command.run(["missing.json"]).then(
            () => new Error("Expected outcome-source analysis to fail."),
            (reason: unknown) => reason,
        );

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain('Could not analyze outcome source at "missing.json": disk exploded.');
        expect((error as Error).message).toContain('Run "pokie inspect missing.json" to identify the project and its repair path.');
        expect((error as Error).message).not.toContain("pokie report");
        expect((error as Error).message).not.toMatch(/\bpokie (?:outcomelibrary|outcomesource|stakeengine)\b/);
    });

    it("writes the same canonical JSON analysis to --out for a resolved Stake adapter", async () => {
        const report: OutcomeSourceProjectReport = {
            rootPath: "/libraries/base",
            descriptor: {kind: "stakeEngine", streaming: false, limitations: ["reads every mode's own CSV/books before analyzing"]},
            issues: [],
            modes: [
                {modeName: "base", analysis: {modeName: "base", cost: 1, outcomeCount: 3, totalWeight: 1000, rtp: 0.95, hitFrequency: 0.2, zeroWinFrequency: 0.8, variance: 0.05, standardDeviation: 0.2236, maxPayoutMultiplier: 500, maxRatio: 5, maxWinProbability: 0.005, nonInvertibleRatioCount: 0, payoutDistribution: [], eventClassificationBreakdown: []}},
            ],
        };
        const writeFile = jest.fn();
        const resolveProject = stubProjectResolver({...outcomeLibraryProject, type: "stakeAdapter", capabilities: PROJECT_TYPE_CAPABILITIES.stakeAdapter});
        const outcomeSourceAnalyzer = stubAnalyzer(report);
        const command = new ReportCommand(createStubReadFile({}), writeFile, undefined, resolveProject, outcomeSourceAnalyzer);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["/stake/base", "--format", "json", "--out", "analysis.json"]);

        expect(writeFile).toHaveBeenCalledTimes(1);
        const [file, contents] = writeFile.mock.calls[0];
        expect(file).toBe("analysis.json");
        expect(JSON.parse(contents)).toEqual(report);
        expect(logSpy.mock.calls[0][0]).toBe(contents);

        logSpy.mockRestore();
    });
});

// Real, non-stubbed end-to-end coverage: "pokie report" pointed straight at a real, on-disk outcome-library
// bundle (written by "pokie build <config.json> --target outcomeLibrary", not mocked) resolves and renders it through the same
// OutcomeSourceProjectAnalyzer/canonical-reader path the unit tests above stub out.
describe("ReportCommand (integration, real outcome-library bundle)", () => {
    let libraryDir: string;

    beforeEach(async () => {
        libraryDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-report-outcome-source-test-"));
        fs.rmdirSync(libraryDir);
        await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory([buildOutcomeLibraryFolderModeInput("base", "base-lib")], libraryDir);
    });

    afterEach(() => {
        fs.rmSync(libraryDir, {recursive: true, force: true});
    });

    it("renders a real bundle's exact analysis instead of an error, without ever being told to run \"pokie sim\"", async () => {
        const command = new ReportCommand(undefined, undefined, undefined, new ProjectTargetResolver());
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run([libraryDir]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("# Outcome Source Report");
        expect(printed).toContain("## Outcome analysis");
        expect(printed).not.toContain("run pokie sim");

        logSpy.mockRestore();
    });

    it("writes public outcome-library limitations without implementation error class names", async () => {
        const reportFile = path.join(libraryDir, "outcome-report.json");
        const command = new ReportCommand(undefined, undefined, undefined, new ProjectTargetResolver());
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run([libraryDir, "--format", "json", "--out", reportFile]);

        const report = JSON.parse(fs.readFileSync(reportFile, "utf-8")) as OutcomeSourceProjectReport;
        expect(report.descriptor.limitations.join("\n")).toContain("reports that the source content changed");
        expect(report.descriptor.limitations.join("\n")).not.toMatch(/PreGeneratedOutcomeSourceConflictError/);

        logSpy.mockRestore();
    });
});

describe("ReportCommand (integration, manifest-less Stake Engine outcome directory)", () => {
    let stakeDir: string;

    beforeEach(() => {
        stakeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-report-foreign-stake-test-"));
    });

    afterEach(() => {
        fs.rmSync(stakeDir, {recursive: true, force: true});
    });

    it("reports an independently supplied compatible directory through the canonical reader instead of trying to read the directory as sim JSON", async () => {
        writeForeignStakeOutcomeDirectory(stakeDir);
        const reportFile = path.join(stakeDir, "analysis.json");
        const command = new ReportCommand();
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        try {
            await command.run([stakeDir, "--format", "json", "--out", reportFile]);

            const printed = JSON.parse(logSpy.mock.calls[0][0]) as OutcomeSourceProjectReport;
            const written = JSON.parse(fs.readFileSync(reportFile, "utf-8")) as OutcomeSourceProjectReport;
            expect(fs.existsSync(path.join(stakeDir, "pokie-info.json"))).toBe(false);
            expect(printed).toEqual(written);
            expect(printed).toMatchObject({rootPath: path.resolve(stakeDir), descriptor: {kind: "stakeEngine"}, issues: []});
            expect(printed.modes[0]).toMatchObject({modeName: "base", analysis: {outcomeCount: 2, hitFrequency: 0.1}});
            expect(printed.modes[0].analysis?.rtp).toBeCloseTo(0.15, 10);
        } finally {
            logSpy.mockRestore();
        }
    });

    it("renders canonical structural diagnostics for a malformed manifest-less Stake directory", async () => {
        fs.writeFileSync(path.join(stakeDir, "index.json"), "{not valid JSON");
        const command = new ReportCommand();
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        try {
            await command.run([stakeDir, "--format", "json"]);

            const printed = JSON.parse(logSpy.mock.calls[0][0]) as OutcomeSourceProjectReport;
            expect(printed.modes).toEqual([]);
            expect(printed.issues).toEqual(
                expect.arrayContaining([expect.objectContaining({code: "stakeengine-standalone-index-invalid-json", severity: "error"})]),
            );
        } finally {
            logSpy.mockRestore();
        }
    });
});

describe("ReportCommand (SimulationReportSet -- pokie sim --mode all output)", () => {
    it("renders a side-by-side comparison table plus each mode's own section in Markdown", async () => {
        const command = new ReportCommand(createStubReadFile({"set.json": JSON.stringify(reportSet)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["set.json", "--details"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("# Simulation Report Set: Sample Slot");
        expect(printed).toContain("## Comparison");
        expect(printed).toContain("| Metric | base | ante | buy-10 |");
        expect(printed).toContain("## Mode: base");
        expect(printed).toContain("## Mode: ante");
        expect(printed).toContain("## Mode: buy-10");
        // Each mode's own section is the demoted single-report render() output.
        expect(printed).toContain("#### Reproducibility");

        logSpy.mockRestore();
    });

    it("renders the same comparison + per-mode sections in HTML", async () => {
        const command = new ReportCommand(createStubReadFile({"set.json": JSON.stringify(reportSet)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["set.json", "--format", "html"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("<!DOCTYPE html>");
        expect(printed).toContain("<h1>Simulation Report Set: Sample Slot</h1>");
        expect(printed).toContain("<h2>Comparison</h2>");
        expect(printed).toContain("<h2>Mode: base</h2>");
        expect(printed).toContain("<h2>Mode: ante</h2>");
        expect(printed).toContain("<h2>Mode: buy-10</h2>");

        logSpy.mockRestore();
    });

    it("never renders a blended/overall RTP row -- only per-mode columns", async () => {
        const command = new ReportCommand(createStubReadFile({"set.json": JSON.stringify(reportSet)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["set.json"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).not.toMatch(/overall/i);
        expect(printed).not.toMatch(/blended/i);

        logSpy.mockRestore();
    });

    it("shows RTP target/deviation only for modes that declared one", async () => {
        const command = new ReportCommand(createStubReadFile({"set.json": JSON.stringify(reportSet)}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run(["set.json"]);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("RTP (target)");
        expect(printed).toContain("RTP deviation");
        // buy-10 declared no targetRtp -- its column in those rows must show the "no value" placeholder.
        const targetRow = printed.split("\n").find((line) => line.startsWith("| RTP (target)"));
        expect(targetRow).toBeDefined();
        expect(targetRow!.split("|").map((cell) => cell.trim())).toContain("–");

        logSpy.mockRestore();
    });

    it("fails clearly rather than guessing when the injected renderer doesn't support report sets", async () => {
        const noSetRenderer: SimulationReportRendering = {render: () => "rendered"};
        const command = new ReportCommand(createStubReadFile({"set.json": JSON.stringify(reportSet)}), undefined, {
            markdown: noSetRenderer,
            html: noSetRenderer,
        });

        await expect(command.run(["set.json"])).rejects.toThrow(/does not support multi-mode report sets/);
    });
});

describe("ReportCommand (integration, real pokie sim output)", () => {
    const fixtureRoot = useReportSimulationFixture("playable-game");
    let outDir: string;

    beforeEach(() => {
        outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-report-test-"));
        jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(outDir, {recursive: true, force: true});
        (console.log as jest.Mock).mockRestore();
    });

    it("accepts a report produced by pokie sim --out and renders it as Markdown and HTML", async () => {
        const simReportFile = path.join(outDir, "sim.json");
        await simulateReport(fixtureRoot(), 100, simReportFile);

        const markdownOut = path.join(outDir, "report.md");
        const htmlOut = path.join(outDir, "report.html");
        await new ReportCommand().run([simReportFile, "--details", "--out", markdownOut]);
        await new ReportCommand().run([simReportFile, "--format", "html", "--out", htmlOut]);

        const markdown = fs.readFileSync(markdownOut, "utf-8");
        const html = fs.readFileSync(htmlOut, "utf-8");
        expect(markdown).toContain("# Simulation Report: Playable Game");
        expect(markdown).toContain("**Completed paid rounds**: 100");
        expect(html).toContain("<h1>Simulation Report: Playable Game</h1>");
        expect(html).toContain("<td>100</td>");
    }, PACKAGE_EXTRACTION_TEST_TIMEOUT);
});

describe("ReportCommand (integration, base vs. freeGames breakdown from a real free-games game)", () => {
    const fixtureRoot = useReportSimulationFixture("playable-game-with-free-games");
    let outDir: string;

    beforeEach(() => {
        outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-report-breakdown-test-"));
        jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(outDir, {recursive: true, force: true});
        (console.log as jest.Mock).mockRestore();
    });

    it("renders a Breakdown section with both base and freeGames rows for a game with a free-games feature", async () => {
        const simReportFile = path.join(outDir, "sim.json");
        // The studio fixture has deterministic featured rounds. A rendering test
        // needs both categories, not 5,000 costly rounds of distribution sampling.
        await simulateReport(fixtureRoot(), 100, simReportFile);

        const simReport = JSON.parse(fs.readFileSync(simReportFile, "utf-8")) as SimulationReport;
        expect(simReport.requestedRounds).toBe(100);
        // --rounds budgets subrounds; the fixture completes 25 logical rounds.
        expect(simReport.rounds).toBe(25);
        expect(simReport.sampling?.acceptedSubrounds).toBe(100);
        expect(simReport.breakdown).toBeDefined();
        const {base, freeGames} = simReport.breakdown!.components;
        expect(base.rounds).toBeGreaterThan(0);
        expect(freeGames.rounds).toBeGreaterThan(0);
        expect(base.rounds + freeGames.rounds).toBe(simReport.sampling?.acceptedSubrounds ?? simReport.rounds);
        expect(base.totalBet + freeGames.totalBet).toBeCloseTo(simReport.totalBet, 10);
        expect(base.totalWin + freeGames.totalWin).toBeCloseTo(simReport.totalWin, 10);

        const markdownOut = path.join(outDir, "report.md");
        await new ReportCommand().run([simReportFile, "--out", markdownOut]);
        const markdown = fs.readFileSync(markdownOut, "utf-8");

        expect(markdown).toContain("## Breakdown");
        expect(markdown).toContain("| base |");
        expect(markdown).toContain("| freeGames |");
    }, PACKAGE_EXTRACTION_TEST_TIMEOUT);
});

it("exposes rare Stake metrics in canonical JSON and truthful Markdown/HTML stdout and files", async () => {
    await withRareStakeDirectory(async (dir) => {
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
        try {
            const command = new ReportCommand();
            await command.run([dir, "--format", "json"]);
            const report = JSON.parse(log.mock.calls.map((call) => call[0]).join("\n"));
            expectRareMetrics(report.modes[0].analysis);
            log.mockClear();
            const jsonOut = path.join(dir, "report.json");
            await command.run([dir, "--format", "json", "--out", jsonOut]);
            expect(JSON.parse(fs.readFileSync(jsonOut, "utf8"))).toEqual(report);
            expect(JSON.parse(log.mock.calls.map((call) => call[0]).join("\n"))).toEqual(report);
            for (const format of ["markdown", "html"]) {
                log.mockClear();
                await command.run([dir, "--format", format]);
                const printed = log.mock.calls.map((call) => call[0]).join("\n");
                expect(printed).toContain("1.08e-17%");
                expect(printed).toContain("5.42e-18%");
                expect(printed).toContain("4.6566e-10");
                const out = path.join(dir, `report.${format}`);
                await command.run([dir, "--format", format, "--out", out]);
                expect(fs.readFileSync(out, "utf8").trim()).toBe(printed.trim());
            }
        } finally {
            log.mockRestore();
        }
    });
});
