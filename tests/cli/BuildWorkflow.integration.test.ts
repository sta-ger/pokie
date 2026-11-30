import {expectInconclusiveBuildValidation} from "../testUtils/expectInconclusiveBuildValidation.js";
import {createPackageExtractionTestEnvironment, PACKAGE_EXTRACTION_TEST_TIMEOUT} from "../contracts/fixtures/PackageExtractionFixture.js";
import {loadPokieGame, PokieClientServer, PokieClientServerHandling, PokieDevServer, PokieDevServerHandling, ReplayDescriptor, SimulationReport} from "@fromstan/pokie";
import fs from "fs";
import os from "os";
import path from "path";
import {BuildCommand} from "../../cli/commands/BuildCommand.js";
import {DevCommand} from "../../cli/commands/DevCommand.js";
import {InspectCommand} from "../../cli/commands/InspectCommand.js";
import {ParCommand} from "../../cli/commands/ParCommand.js";
import {ReplayCommand} from "../../cli/commands/ReplayCommand.js";
import {OutcomeSourceDevServer} from "../../src/server/OutcomeSourceDevServer.js";
import {ReportCommand} from "../../cli/commands/ReportCommand.js";
import {ServeCommand} from "../../cli/commands/ServeCommand.js";
import {SimCommand} from "../../cli/commands/SimCommand.js";
import {localPokieDependencyRunner} from "../testUtils/offlinePokieDependencyOverride.js";
import {prepareExactCodeFirstPackage} from "../testUtils/prepareExactCodeFirstPackage.js";

// End-to-end happy path for "pokie build": the sample fixture at
// tests/cli/fixtures/sample-slot.blueprint.json, generated into a package with
// BuildCommand, then run through the same commands' worth of the rest of the CLI foundation as
// Workflow.integration.test.ts covers for "pokie create" output — the point of "pokie build" is
// that its output needs no separate compile step to already satisfy all of them. Exercising the
// same fixture here (rather than an inline duplicate) keeps it and the docs/cli.md workflow section
// it demonstrates from silently drifting out of sync with what actually works.
describe("CLI workflow (integration): pokie build output passes validate/sim/report/replay/serve/dev", () => {
    const blueprintPath = path.join(__dirname, "fixtures", "sample-slot.blueprint.json");

    let workDir: string;
    let outDir: string;

    let restoreTemporaryDirectory: () => void;
    beforeAll(() => {
        restoreTemporaryDirectory = createPackageExtractionTestEnvironment();
    });
    afterAll(() => {
        restoreTemporaryDirectory();
    });

    beforeEach(() => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-build-workflow-test-"));
        outDir = path.join(workDir, "built-game");
        jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(workDir, {recursive: true, force: true});
        (console.log as jest.Mock).mockRestore();
    });

    it("builds, validates, simulates, reports, replays, serves, and dev-serves the generated package", async () => {
        // Match cli/pokie.ts's public command registration: a fresh package is linked to the exact
        // runtime that built it, so the next package-consuming command need not first resolve an
        // unpublished candidate from npm.
        const buildExitCode = await new BuildCommand("1.3.0", undefined, undefined, undefined, undefined, undefined, path.join(os.tmpdir(), "node_modules/@fromstan/pokie")).run([
            blueprintPath,
            "--target",
            "tsPackage",
            "--out",
            outDir,
        ]);
        expect(buildExitCode).toBe(0);
        // The complete canonical package file set -- same as pokie create/pokie init's own
        // create -> install -> build -> verify lifecycle produces (see BUILT_PACKAGE_FILES).
        expect(fs.existsSync(path.join(outDir, "package.json"))).toBe(true);
        expect(fs.existsSync(path.join(outDir, "package-lock.json"))).toBe(true);
        expect(fs.existsSync(path.join(outDir, "tsconfig.json"))).toBe(true);
        expect(fs.existsSync(path.join(outDir, "README.md"))).toBe(true);
        expect(fs.existsSync(path.join(outDir, "src", "index.ts"))).toBe(true);
        expect(fs.existsSync(path.join(outDir, "dist", "index.js"))).toBe(true);
        expect(fs.lstatSync(path.join(outDir, "node_modules", "@fromstan", "pokie")).isSymbolicLink()).toBe(true);
        // No blueprint/build-info/creation-seed metadata of any kind is left in a newly built package.
        expect(fs.readdirSync(path.join(outDir, "src"))).toEqual(["index.ts"]);
        await expect(loadPokieGame(outDir)).resolves.toMatchObject({getInfo: expect.any(Function)});

        await expectInconclusiveBuildValidation([outDir]);

        // A built package carries no build-info of its own to inspect -- pokie inspect identifies it
        // as a runnable POKIE game package and points to its next actions.
        const inspectExitCode = await new InspectCommand().run([outDir]);
        expect(inspectExitCode).toBe(0);
        const inspectPrinted = (console.log as jest.Mock).mock.calls.map((call) => call[0]).join("\n");
        expect(inspectPrinted).toContain("POKIE game package");
        expect(inspectPrinted).toContain("Simulate game rounds:");

        const simFile = path.join(workDir, "sim.json");
        await new SimCommand().run([outDir, "--rounds", "300", "--seed", "demo", "--out", simFile]);
        const report = JSON.parse(fs.readFileSync(simFile, "utf-8")) as SimulationReport;
        expect(report.game).toEqual({id: "sample-slot", name: "Sample Slot", version: "0.1.0"});
        expect(report.rounds).toBe(300);

        const reportFile = path.join(workDir, "sim.md");
        await new ReportCommand().run([simFile, "--format", "markdown", "--out", reportFile]);
        expect(fs.readFileSync(reportFile, "utf-8")).toContain("# Simulation Report: Sample Slot");

        const replayFile = path.join(workDir, "replay.json");
        await new ReplayCommand().run([outDir, "--seed", "demo", "--round", "5", "--out", replayFile]);
        const replay = JSON.parse(fs.readFileSync(replayFile, "utf-8")) as ReplayDescriptor;
        expect(replay.game).toEqual({id: "sample-slot", name: "Sample Slot", version: "0.1.0"});
        expect(replay.round).toBe(5);

        let server: PokieDevServerHandling | undefined;
        const serveCommand = new ServeCommand(loadPokieGame, (game, options) => {
            server = new PokieDevServer(game, options);
            return server;
        });
        try {
            await serveCommand.run([outDir, "--port", "0"]);
            const printed = (console.log as jest.Mock).mock.calls.map((call) => call[0]).join("\n");
            const port = Number(printed.match(/http:\/\/127\.0\.0\.1:(\d+)/)![1]);

            const gameResponse = await fetch(`http://127.0.0.1:${port}/game`);
            expect(await gameResponse.json()).toEqual({
                id: "sample-slot",
                name: "Sample Slot",
                version: "0.1.0",
                description: "A pokie build example: 5x3, wilds, scatters, weighted reels.",
            });

            const sessionResponse = await fetch(`http://127.0.0.1:${port}/sessions`, {method: "POST"});
            const session = (await sessionResponse.json()) as {sessionId: string};
            const spinResponse = await fetch(`http://127.0.0.1:${port}/sessions/${session.sessionId}/spin`, {method: "POST"});
            expect(spinResponse.status).toBe(200);
        } finally {
            await server?.stop();
        }

        const clientRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-build-workflow-client-"));
        fs.writeFileSync(path.join(clientRoot, "index.html"), "<html>preview</html>");
        let devApiServer: PokieDevServerHandling | undefined;
        let devClientServer: PokieClientServerHandling | undefined;
        const logsBeforeDev = (console.log as jest.Mock).mock.calls.length;
        try {
            const devCommand = new DevCommand(
                loadPokieGame,
                (game, options) => {
                    devApiServer = new PokieDevServer(game, options);
                    return devApiServer;
                },
                {
                    createClientServer: (root, options) => {
                        devClientServer = new PokieClientServer(root, options);
                        return devClientServer;
                    },
                    clientRoot,
                    openBrowser: () => undefined,
                    process: {once: () => undefined} as unknown as NodeJS.Process,
                },
            );

            await devCommand.run([outDir, "--port", "0", "--client-port", "0", "--no-open"]);

            // ServeCommand (above) logs an identically-worded "POKIE dev server ... listening on" line
            // for its own (already-stopped) port — only look at log calls made by this devCommand.run(),
            // not the whole accumulated mock history, or the regex below would match the stale port.
            const printed = (console.log as jest.Mock).mock.calls
                .slice(logsBeforeDev)
                .map((call) => call[0])
                .join("\n");
            const apiPort = Number(printed.match(/POKIE dev server.*http:\/\/127\.0\.0\.1:(\d+)/)![1]);

            const health = await fetch(`http://127.0.0.1:${apiPort}/health`);
            expect(health.status).toBe(200);
        } finally {
            await devApiServer?.stop();
            await devClientServer?.stop();
            fs.rmSync(clientRoot, {recursive: true, force: true});
        }
    }, 3 * PACKAGE_EXTRACTION_TEST_TIMEOUT);

    it("registers a direct Outcome build before its analysis, sampling, Replay, and Stake continuation", async () => {
        const finiteBlueprintPath = path.join(workDir, "finite-outcome.blueprint.json");
        fs.writeFileSync(
            finiteBlueprintPath,
            JSON.stringify({
                info: {id: "finite-outcome-slot", name: "Finite Outcome Slot", version: "1.0.0"},
                reels: 2,
                rows: 1,
                symbols: ["A", "B"],
                paytable: {A: {2: 5}},
                reelStrips: [["A", "A", "B"], ["A", "B"]],
                availableBets: [1],
            }),
        );
        const outcomeDir = path.join(workDir, "outcomes");
        const stakeDir = path.join(workDir, "stake");
        const reportFile = path.join(workDir, "outcomes-report.json");
        const sampleFile = path.join(workDir, "outcomes-sample.json");
        const replayFile = path.join(workDir, "outcomes-replay.json");

        expect(await new BuildCommand("1.3.0").run([finiteBlueprintPath, "--target", "outcomeLibrary", "--exact", "--out", outcomeDir])).toBe(0);
        expect(fs.existsSync(path.join(outcomeDir, "index.json"))).toBe(true);
        expect(fs.existsSync(path.join(workDir, ".pokie", "managed-outcome-projects.json"))).toBe(true);
        expect(JSON.parse(fs.readFileSync(path.join(outcomeDir, "index.json"), "utf-8")).modes[0].generator).toEqual(expect.objectContaining({
            strategy: "exact",
            totalOutcomeSpaceSize: 6,
            sampledRawCount: 6,
        }));

        const secondOutcomeDir = path.join(workDir, "second-outcomes");
        expect(await new BuildCommand("1.3.0").run([finiteBlueprintPath, "--target", "outcomeLibrary", "--out", secondOutcomeDir])).toBe(0);
        expect(fs.existsSync(path.join(secondOutcomeDir, "index.json"))).toBe(true);

        const occupiedOutcomeDir = path.join(workDir, "occupied-outcomes");
        fs.mkdirSync(occupiedOutcomeDir);
        fs.writeFileSync(path.join(occupiedOutcomeDir, "sentinel.txt"), "preserve me");
        await expect(new BuildCommand("1.3.0").run([finiteBlueprintPath, "--target", "outcomeLibrary", "--out", occupiedOutcomeDir])).rejects.toThrow(
            /Cannot build target "outcomeLibrary"[\s\S]*Next: choose a different --out path/,
        );
        expect(fs.readFileSync(path.join(occupiedOutcomeDir, "sentinel.txt"), "utf-8")).toBe("preserve me");

        await expectInconclusiveBuildValidation([outcomeDir]);
        await new ReportCommand().run([outcomeDir, "--format", "json", "--out", reportFile]);
        expect(JSON.parse(fs.readFileSync(reportFile, "utf-8"))).toMatchObject({rootPath: outcomeDir, modes: [{modeName: "base"}]});

        await new SimCommand().run([outcomeDir, "--mode", "base", "--rounds", "25", "--seed", "direct-outcome", "--out", sampleFile]);
        expect(JSON.parse(fs.readFileSync(sampleFile, "utf-8"))).toMatchObject({modeName: "base", statistics: {rounds: 25}});

        await new ReplayCommand().run([outcomeDir, "--mode", "base", "--seed", "direct-outcome", "--round", "2", "--out", replayFile]);
        expect(JSON.parse(fs.readFileSync(replayFile, "utf-8"))).toMatchObject({round: 2, seed: "direct-outcome"});

        expect(await new BuildCommand("1.3.0").run([finiteBlueprintPath, "--target", "stakeAdapter", "--out", stakeDir])).toBe(0);
        expect(fs.existsSync(path.join(stakeDir, "index.json"))).toBe(true);
    });

    it("prints exact whole-round free-games RTP for an exact Blueprint Outcome Library", async () => {
        const freeGamesPath = path.join(workDir, "free-games-scope.json");
        fs.copyFileSync(path.join(__dirname, "..", "e2e", "fixtures", "free-games-scope.json"), freeGamesPath);
        const freeGamesOutcomeDir = path.join(workDir, "free-games-outcomes");

        expect(await new BuildCommand("1.3.0").run([
            freeGamesPath,
            "--target",
            "outcomeLibrary",
            "--exact",
            "--out",
            freeGamesOutcomeDir,
        ])).toBe(0);
        const printed = (console.log as jest.Mock).mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("exact whole-round RTP 265.3620%");
        expect(printed).toContain("paid-spin 56.4765% + free games 208.8856%");
        expect(printed).toContain("trigger 7.8717%");
    }, 180_000);

    it("automatically bounds a large managed Outcome Library build and completes its advertised lifecycle", async () => {
        const blueprintPath = path.join(workDir, "large-managed-outcome.blueprint.json");
        const strip = Array.from({length: 300}, (_unused, index) => (index % 2 === 0 ? "A" : "B"));
        fs.writeFileSync(
            blueprintPath,
            JSON.stringify({
                info: {id: "large-managed-outcome-slot", name: "Large Managed Outcome Slot", version: "1.0.0"},
                reels: 3,
                rows: 1,
                symbols: ["A", "B"],
                paytable: {A: {3: 5}},
                reelStrips: [strip, strip, strip],
                availableBets: [1],
            }),
        );
        const outcomeDir = path.join(workDir, "managed-outcomes");
        const reportFile = path.join(workDir, "managed-outcomes-report.json");
        const replayFile = path.join(workDir, "managed-outcomes-replay.json");
        const sampleFile = path.join(workDir, "managed-outcomes-sample.json");

        expect(
            await new BuildCommand("1.3.0").run([
                blueprintPath,
                "--target",
                "outcomeLibrary",
                "--out",
                outcomeDir,
            ]),
        ).toBe(0);
        const manifest = JSON.parse(fs.readFileSync(path.join(outcomeDir, "index.json"), "utf-8")) as {modes: Array<{generator: {strategy: string; totalOutcomeSpaceSize: number; sampledRawCount: number; seed?: string}}>};
        expect(manifest.modes[0].generator).toEqual(expect.objectContaining({
            strategy: "capped-coverage",
            totalOutcomeSpaceSize: 27_000_000,
            sampledRawCount: 5_000,
            seed: expect.stringMatching(/^pokie-managed-coverage:sha256:/),
        }));

        await expectInconclusiveBuildValidation([outcomeDir, "--deep"]);
        await new SimCommand().run([outcomeDir, "--mode", "base", "--rounds", "12", "--seed", "lifecycle", "--out", sampleFile]);
        expect(JSON.parse(fs.readFileSync(sampleFile, "utf-8"))).toMatchObject({modeName: "base", statistics: {rounds: 12}});
        await new ReportCommand().run([outcomeDir, "--format", "json", "--out", reportFile]);
        expect(JSON.parse(fs.readFileSync(reportFile, "utf-8"))).toMatchObject({rootPath: outcomeDir, modes: [{modeName: "base"}]});
        await new ReplayCommand().run([outcomeDir, "--mode", "base", "--seed", "lifecycle", "--round", "2", "--out", replayFile]);
        expect(JSON.parse(fs.readFileSync(replayFile, "utf-8"))).toMatchObject({round: 2, seed: "lifecycle"});

        let server: PokieDevServerHandling | undefined;
        const serve = new ServeCommand(undefined, undefined, undefined, undefined, (project, modeName, options) => {
            server = new OutcomeSourceDevServer(project, modeName, options);
            return server;
        });
        try {
            await serve.run([outcomeDir, "--mode", "base", "--port", "0"]);
            expect(server).toBeDefined();
            const printed = (console.log as jest.Mock).mock.calls.map((call) => call[0]).join("\n");
            const port = Number(printed.match(/http:\/\/127\.0\.0\.1:(\d+)/)![1]);
            expect((await fetch(`http://127.0.0.1:${port}/game`)).status).toBe(200);
        } finally {
            await server?.stop();
        }
    });

    it("takes a real pokie init code-first package through the CLI registry's Outcome reuse and Stake flow, while preserving its runtime modes and PAR diagnostic", async () => {
        const packageRoot = path.join(workDir, "code-first-package");
        const outcomeDir = path.join(workDir, "outcomes");
        const secondOutcomeDir = path.join(workDir, "second-outcomes");
        const stakeDir = path.join(workDir, "stake");
        await prepareExactCodeFirstPackage(packageRoot, localPokieDependencyRunner());
        // Init still installs and compiles the author's real TS module. Subsequent
        // snapshots use the same source-bound runtime without copying checkout evidence.
        const runtimeLink = path.join(packageRoot, "node_modules/@fromstan/pokie");
        fs.rmSync(runtimeLink, {recursive: true, force: true});
        fs.symlinkSync(path.join(os.tmpdir(), "node_modules/@fromstan/pokie"), runtimeLink, "junction");

        await expectInconclusiveBuildValidation([packageRoot]);
        const simFile = path.join(workDir, "code-first-sim.json");
        await new SimCommand().run([packageRoot, "--rounds", "20", "--seed", "code-first", "--out", simFile]);
        expect(JSON.parse(fs.readFileSync(simFile, "utf-8"))).toMatchObject({game: {id: "code-first-registry-slot"}, rounds: 20});
        const reportFile = path.join(workDir, "code-first-sim.md");
        await new ReportCommand().run([simFile, "--format", "markdown", "--out", reportFile]);
        expect(fs.readFileSync(reportFile, "utf-8")).toContain("# Simulation Report: Code-first Registry Slot");

        expect(await new BuildCommand("1.3.0").run([packageRoot, "--target", "outcomeLibrary", "--out", outcomeDir])).toBe(0);
        const outcomeManifest = JSON.parse(fs.readFileSync(path.join(outcomeDir, "index.json"), "utf-8")) as {modes: Array<{modeName: string; betMode: string; stake: number}>};
        expect(outcomeManifest.modes).toEqual([
            expect.objectContaining({modeName: "base", betMode: "base", stake: 1}),
            expect.objectContaining({modeName: "ante", betMode: "ante", stake: 2}),
        ]);

        expect(await new BuildCommand("1.3.0").run([packageRoot, "--target", "outcomeLibrary", "--out", secondOutcomeDir])).toBe(0);
        expect(fs.existsSync(path.join(secondOutcomeDir, "index.json"))).toBe(true);
        expect(await new BuildCommand("1.3.0").run([packageRoot, "--target", "stakeAdapter", "--out", stakeDir])).toBe(0);
        const stakeManifest = JSON.parse(fs.readFileSync(path.join(stakeDir, "pokie-info.json"), "utf-8")) as {modes: Array<{name: string; betMode: string; stake: number; cost: number}>};
        expect(stakeManifest.modes).toEqual([
            expect.objectContaining({name: "base", betMode: "base", stake: 1, cost: 1}),
            expect.objectContaining({name: "ante", betMode: "ante", stake: 2, cost: 2}),
        ]);

        await expect(new ParCommand("1.3.0").run(["import", packageRoot])).rejects.toThrow(
            "This POKIE game package cannot import a PAR workbook.",
        );
    }, 3 * PACKAGE_EXTRACTION_TEST_TIMEOUT);

    it("refuses to rebuild into the same --out once it's already populated -- there is no rebuild/merge recognition", async () => {
        const first = await new BuildCommand("1.3.0").run([blueprintPath, "--target", "tsPackage", "--out", outDir]);
        expect(first).toBe(0);

        await expect(new BuildCommand("1.3.0").run([blueprintPath, "--target", "tsPackage", "--out", outDir])).rejects.toThrow(
            /already exists and is not empty/,
        );
    });

    it("--dry-run validates and previews the real example blueprint without creating --out at all", async () => {
        const logSpy = console.log as jest.Mock;

        const exitCode = await new BuildCommand("1.3.0").run([blueprintPath, "--target", "tsPackage", "--out", outDir, "--dry-run"]);

        expect(exitCode).toBe(0);
        expect(fs.existsSync(outDir)).toBe(false);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("Dry run");
        expect(printed).toContain('game             Sample Slot (id: "sample-slot", v0.1.0)');
        expect(printed).toContain("blueprint hash   sha256:");
        expect(printed).toContain("would generate   README.md, dist/index.js, package-lock.json, package.json, src/index.ts, tsconfig.json");
    });
});
