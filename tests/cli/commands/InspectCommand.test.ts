import {PokieProject, ProjectResolving, ProjectTargetMalformedError, ProjectTargetUnsupportedError, resolvePokieGameDependencyRoots} from "@fromstan/pokie";
import ExcelJS from "@xlvane/exceljs";
import fs from "fs";
import os from "os";
import path from "path";
import {BuildCommand} from "../../../cli/commands/BuildCommand.js";
import {InspectCommand} from "../../../cli/commands/InspectCommand.js";
import {createPackageExtractionTestEnvironment} from "../../contracts/fixtures/PackageExtractionFixture.js";

let restoreTemporaryDirectory: () => void;
beforeAll(() => {
    restoreTemporaryDirectory = createPackageExtractionTestEnvironment({runtimeFilesOnly: true});
});
afterAll(() => restoreTemporaryDirectory());

function createStubResolver(project: PokieProject | undefined): ProjectResolving & {calledWith?: string} {
    return {
        resolve(projectPath: string) {
            this.calledWith = projectPath;
            return Promise.resolve(project);
        },
    };
}

function projectOf(type: PokieProject["type"], rootPath = "./hand-written"): PokieProject {
    return {type, rootPath, capabilities: [], provenance: "test fixture"} as PokieProject;
}

const validProject = projectOf("tsPackage");
const blueprintProject = projectOf("blueprint", "./game.blueprint.json");
const outcomeProject = projectOf("outcomeLibrary", "./outcomes");
const parWorkbookProject = projectOf("parWorkbook", "./game.par.xlsx");
const stakeProject = projectOf("stakeAdapter", "./stake-export");

const SAMPLE_BLUEPRINT = {
    info: {id: "sample", name: "Sample", version: "1.0.0"},
    reels: 5,
    rows: 3,
    symbols: ["A", "B", "C"],
    paytable: {A: {3: 5}},
};
const WASM_BINARY = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

describe("InspectCommand", () => {
    let logSpy: jest.SpyInstance;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
        logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
        errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(() => {
        logSpy.mockRestore();
        errorSpy.mockRestore();
    });

    it("has the expected name and description", () => {
        const command = new InspectCommand(createStubResolver(validProject));

        expect(command.getName()).toBe("inspect");
        expect(command.getDescription().length).toBeGreaterThan(0);
    });

    it("throws when run without a packageRoot", async () => {
        const command = new InspectCommand(createStubResolver(validProject));

        await expect(command.run([])).rejects.toThrow(/Usage: pokie inspect <source>/);
    });

    it("throws a descriptive error for an unexpected extra argument", async () => {
        const command = new InspectCommand(createStubResolver(validProject));

        await expect(command.run(["./game", "--bogus"])).rejects.toThrow(/Unknown option "--bogus"/);
    });

    it("passes the given packageRoot to the inspector", async () => {
        const resolver = createStubResolver(validProject);
        const command = new InspectCommand(resolver);

        await command.run(["./hand-written"]);

        expect(resolver.calledWith).toBe("./hand-written");
    });

    it("does not advertise an exact outcome-library build for a package without exact enumeration", async () => {
        const packageWithoutExact = {...projectOf("tsPackage"), capabilities: ["runtime.execute"]} as PokieProject;
        const command = new InspectCommand(createStubResolver(packageWithoutExact));

        expect(await command.run(["./hand-written"])).toBe(0);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).not.toContain("Build an Outcome Library");
        expect(printed).toContain("does not implement createExactEnumerationSession()");
    });

    it("prints a package's public kind and runnable next actions", async () => {
        const command = new InspectCommand(createStubResolver(validProject));

        const exitCode = await command.run(["./hand-written"]);

        expect(exitCode).toBe(0);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain('Inspecting POKIE game package at "./hand-written"');
        expect(printed).toContain("Available next actions:");
        expect(printed).toContain("Validate the game:");
        expect(printed).toContain('pokie sim ./hand-written --rounds 10000 --seed demo');
        expect(printed).not.toContain("runtime.execute");
    });

    it("names a missing path as missing", async () => {
        const command = new InspectCommand(createStubResolver(undefined));

        const exitCode = await command.run(["./missing"]);

        expect(exitCode).toBe(1);
        expect(errorSpy).toHaveBeenCalledWith('"./missing" does not exist. Check the path, then run "pokie inspect <path>" again.');
        expect(logSpy).not.toHaveBeenCalled();
    });

    it("explains unsupported input concisely in public project terminology", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-inspect-unsupported-"));
        const notProject = path.join(directory, "not-a-project");
        fs.writeFileSync(notProject, "{}");
        try {
            const command = new InspectCommand(createStubResolver(undefined));

            const exitCode = await command.run([notProject]);

            expect(exitCode).toBe(1);
            expect(errorSpy).toHaveBeenCalledWith(
                `"${notProject}" is not a supported POKIE project. Choose a Game Blueprint, POKIE game package, Outcome Library, Stake Engine export, PAR workbook, or compatible WASM component.`,
            );
            expect(logSpy).not.toHaveBeenCalled();
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });

    it.each([
        ["missing", new ProjectTargetUnsupportedError("missing compatible sidecar; add one to inspect declared metadata. POKIE never loads or executes the WASM binary.", {targetType: "wasm"})],
        ["malformed", new ProjectTargetMalformedError("malformed sidecar; repair it to inspect declared metadata. POKIE never loads or executes the WASM binary.", {targetType: "wasm"})],
        ["incompatible", new ProjectTargetUnsupportedError("incompatible sidecar; update it to inspect declared metadata. POKIE never loads or executes the WASM binary.", {targetType: "wasm"})],
    ])("preserves the %s WASM sidecar inspection diagnostic", async (_kind, error) => {
        const resolver: ProjectResolving = {resolve: () => Promise.reject(error)};
        const command = new InspectCommand(resolver);

        expect(await command.run(["component.wasm"])).toBe(1);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining(error.message));
        expect(errorSpy.mock.calls[0][0]).toContain("POKIE could not inspect");
    });

    it.each([
        [blueprintProject, "Game design (Blueprint)", "Build a POKIE game package", [
            "Validation reads the Blueprint directly.",
            "Simulation, replay, and serving automatically prepare a disposable game package; building a standalone package is optional.",
        ]],
        [validProject, "POKIE game package", "Simulate game rounds", [
            "Conversions to Blueprint, package, PAR, or WASM require a complete representable public model descriptor.",
            "Custom executable behavior remains in the original package.",
        ]],
        [outcomeProject, "Outcome Library", "Simulate outcome draws", ["original game logic"]],
        [stakeProject, "Stake Engine export", "Render exact outcome statistics", ["use the compatible Outcome Library"]],
        [parWorkbookProject, "PAR workbook", "Import a Game Blueprint", [
            "Build automatically imports a Blueprint intermediate and retains conversion evidence.",
            "Runtime operations prepare supported intermediates automatically; inspect import diagnostics for inferred or unsupported model data.",
        ]],
    ])("explains the public kind, compatible actions, and prerequisites for %s", async (project, kind, action, prerequisites) => {
        const command = new InspectCommand(createStubResolver(project));

        expect(await command.run([project.rootPath])).toBe(0);

        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain(kind);
        expect(printed).toContain(action);
        for (const prerequisite of prerequisites) expect(printed).toContain(prerequisite);
        expect(printed).not.toContain("capability");
    });

    it("lists an Outcome Library's available modes so --mode is discoverable", async () => {
        const reader = {
            readIndex: () => Promise.resolve({
                modes: [
                    {modeName: "base", stake: 1, outcomeCount: 1000, analysis: {rtp: 0.96}},
                    {modeName: "buy", stake: 50, outcomeCount: 10, analysis: {rtp: 0.97}},
                    {
                        modeName: "free",
                        stake: 1,
                        outcomeCount: 100,
                        analysis: {rtp: 0.56},
                        generator: {sourceFeatures: ["freeGames"]},
                    },
                ],
            }),
        } as never;
        const command = new InspectCommand(createStubResolver(outcomeProject), reader);

        expect(await command.run([outcomeProject.rootPath])).toBe(0);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("Available modes:");
        expect(printed).toContain("base  (1000 outcomes, stake 1, RTP 96.00%)");
        expect(printed).toContain("buy  (10 outcomes, stake 50, RTP 97.00%)");
        expect(printed).toContain("free  (100 outcomes, stake 1, RTP 56.00%, paid-spin only — excludes freeGames)");
        expect(printed).toContain("scope: these weights cover one paid entry spin; freeGames settle later");
        expect(printed).toContain("whole-round RTP is not established by this source");
        expect(printed).toContain('use "pokie sim" for a whole-round estimate');
        expect(printed).toContain("Use --mode <modeName>");
    });

    it("recommends only registered public commands for Outcome Library and Stake Engine analysis", async () => {
        const outcomeCommand = new InspectCommand(createStubResolver(outcomeProject));
        const stakeCommand = new InspectCommand(createStubResolver(stakeProject));

        expect(await outcomeCommand.run([outcomeProject.rootPath])).toBe(0);
        const outcomePrinted = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(outcomePrinted).toContain('pokie report ./outcomes');
        expect(outcomePrinted).not.toContain("pokie outcomesource");

        logSpy.mockClear();
        expect(await stakeCommand.run([stakeProject.rootPath])).toBe(0);
        const stakePrinted = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(stakePrinted).toContain('pokie report ./stake-export');
        expect(stakePrinted).toContain('pokie diff ./stake-export <otherPath>');
        expect(stakePrinted).not.toContain("pokie outcomesource");
    });
});

describe("InspectCommand (integration, real GamePackageInspector)", () => {
    let logSpy: jest.SpyInstance;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
        logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
        errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(() => {
        logSpy.mockRestore();
        errorSpy.mockRestore();
    });

    it("inspects a real package built by the current \"pokie build\" and prints runnable next actions", async () => {
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-inspect-workflow-test-"));
        const outDir = path.join(workDir, "built-game");
        const blueprintPath = path.join(__dirname, "..", "fixtures", "sample-slot.blueprint.json");
        try {
            const buildExitCode = await new BuildCommand("1.3.0").run([blueprintPath, "--target", "tsPackage", "--out", outDir]);
            expect(buildExitCode).toBe(0);
            logSpy.mockClear();

            const command = new InspectCommand();
            const exitCode = await command.run([outDir]);

            expect(exitCode).toBe(0);
            const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
            expect(printed).toContain("POKIE game package");
            expect(printed).toContain("Validate the game:");
        } finally {
            fs.rmSync(workDir, {recursive: true, force: true});
        }
    });

    it("inspects a real hand-written package and returns 0 with its public kind", async () => {
        const packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-inspect-hand-written-"));
        fs.cpSync(path.join(__dirname, "..", "..", "gamepackage", "fixtures", "valid-game"), packageRoot, {recursive: true});
        const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
        fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({...manifest, dependencies: {"@fromstan/pokie": "*"}}));
        try {
            expect(await resolvePokieGameDependencyRoots(packageRoot)).toEqual({"@fromstan/pokie": path.join(os.tmpdir(), "node_modules/@fromstan/pokie")});
            const command = new InspectCommand();
            const exitCode = await command.run([packageRoot]);

            expect(exitCode).toBe(0);
            const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
            expect(printed).toContain("POKIE game package");
        } finally {
            fs.rmSync(packageRoot, {recursive: true, force: true});
        }
    });

    it("returns 1 for a missing package root", async () => {
        const command = new InspectCommand();

        const exitCode = await command.run([path.join(os.tmpdir(), "definitely-does-not-exist-pokie-inspect")]);

        expect(exitCode).toBe(1);
        expect(errorSpy).toHaveBeenCalled();
    });

    it("identifies every fresh public project kind and explains malformed project metadata", async () => {
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-inspect-project-kinds-test-"));
        const blueprintPath = path.join(workDir, "sample.blueprint.json");
        const packageDir = path.join(workDir, "game-package");
        const outcomeDir = path.join(workDir, "outcomes");
        const stakeDir = path.join(workDir, "stake-export");
        const workbookPath = path.join(workDir, "game.par.xlsx");
        const wasmPath = path.join(workDir, "game.wasm");
        const malformedPackageDir = path.join(workDir, "malformed-package");
        fs.writeFileSync(blueprintPath, JSON.stringify(SAMPLE_BLUEPRINT));
        fs.mkdirSync(packageDir);
        fs.writeFileSync(path.join(packageDir, "package.json"), JSON.stringify({name: "game", pokie: {entry: "./index.js"}}));
        fs.mkdirSync(outcomeDir);
        fs.writeFileSync(
            path.join(outcomeDir, "index.json"),
            JSON.stringify({
                schemaVersion: 1,
                generatedBy: "pokie outcomelibrary build",
                pokieVersion: "1.3.0",
                generatedAt: new Date(0).toISOString(),
                game: {id: "sample", name: "Sample", version: "1.0.0"},
                recordPokieVersion: "1.3.0",
                modes: [],
                files: ["index.json"],
            }),
        );
        fs.mkdirSync(stakeDir);
        fs.writeFileSync(path.join(stakeDir, "pokie-info.json"), JSON.stringify({generatedBy: "pokie stakeengine export", generatedAt: new Date(0).toISOString()}));
        const workbook = new ExcelJS.Workbook();
        workbook.addWorksheet("Manifest");
        workbook.addWorksheet("Symbols");
        workbook.addWorksheet("Paytable");
        await workbook.xlsx.writeFile(workbookPath);
        fs.writeFileSync(wasmPath, WASM_BINARY);
        fs.writeFileSync(
            `${wasmPath}.pokie-wasm.json`,
            JSON.stringify({
                schemaVersion: "1.0.0",
                component: {id: "sample-component", version: "0.1.0"},
                serialization: {session: "pokie.session.v1", play: "pokie.play.v1", state: "pokie.state.v1"},
                host: {rng: "pokie.rng.v1", services: []},
                capabilities: [],
            }),
        );
        fs.mkdirSync(malformedPackageDir);
        fs.writeFileSync(path.join(malformedPackageDir, "package.json"), "{not valid json");

        try {
            const command = new InspectCommand();
            for (const [projectPath, kind] of [
                [blueprintPath, "Game design (Blueprint)"],
                [packageDir, "POKIE game package"],
                [outcomeDir, "Outcome Library"],
                [stakeDir, "Stake Engine export"],
                [workbookPath, "PAR workbook"],
                [wasmPath, "POKIE WASM component"],
            ]) {
                expect(await command.run([projectPath])).toBe(0);
                expect(logSpy.mock.calls.map((call) => call[0]).join("\n")).toContain(kind);
                logSpy.mockClear();
            }

            expect(await command.run([malformedPackageDir])).toBe(1);
            expect(errorSpy.mock.calls.map((call) => call[0]).join("\n")).toContain("project metadata is malformed");
            expect(errorSpy.mock.calls.map((call) => call[0]).join("\n")).not.toContain("ProjectTarget");
        } finally {
            fs.rmSync(workDir, {recursive: true, force: true});
        }
    });

    it("reads and renders a compatible WASM component manifest without offering inspect as a next action", async () => {
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-inspect-wasm-manifest-test-"));
        const wasmPath = path.join(workDir, "component.wasm");
        fs.writeFileSync(wasmPath, WASM_BINARY);
        fs.writeFileSync(
            `${wasmPath}.pokie-wasm.json`,
            JSON.stringify({
                schemaVersion: "1.0.0",
                component: {id: "sample-component", version: "0.1.0"},
                serialization: {session: "pokie.session.v1", play: "pokie.play.v1", state: "pokie.state.v1"},
                host: {rng: "pokie.rng.v1", services: ["pokie.clock.v1"]},
                capabilities: ["pokie.round.play.v1"],
            }),
        );

        try {
            expect(await new InspectCommand().run([wasmPath])).toBe(0);

            const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
            expect(printed).toContain("Declared component info:");
            expect(printed).toContain("component id     sample-component");
            expect(printed).toContain("component version 0.1.0");
            expect(printed).toContain("schema version   1.0.0");
            expect(printed).toContain("session=pokie.session.v1, play=pokie.play.v1, state=pokie.state.v1");
            expect(printed).toContain("rng=pokie.rng.v1, services=pokie.clock.v1");
            expect(printed).toContain("supported actions pokie.round.play.v1");
            expect(printed).not.toContain("Available next actions:");
            expect(printed).not.toContain("pokie inspect");
        } finally {
            fs.rmSync(workDir, {recursive: true, force: true});
        }
    });
});
