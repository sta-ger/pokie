import {weightedBlueprint} from "../../contracts/fixtures/WeightedWholeSequenceGame.js";
import {OutcomeLibraryFolderModeIndex, OutcomeLibraryFolderWriter, PokieGamePackageValidating, PokieGamePackageValidationReport, PokieGamePackageValidator, resolvePokieGameDependencyRoots} from "@fromstan/pokie";
import {createPackageExtractionTestEnvironment} from "../../contracts/fixtures/PackageExtractionFixture.js";
import fs from "fs";
import os from "os";
import path from "path";
import {ValidateCommand} from "../../../cli/commands/ValidateCommand.js";
import {createStarterGameBlueprint} from "../../../cli/build/createStarterGameBlueprint.js";
import {buildOutcomeLibraryFolderModeInput} from "../../weightedoutcome/folder/OutcomeLibraryFolderTestFixtures.js";
import {createCanonicalWasmFixture} from "../../fixtures/wasm/createCanonicalWasmFixture.js";

let restoreTemporaryDirectory: () => void;
beforeAll(() => {
    restoreTemporaryDirectory = createPackageExtractionTestEnvironment({runtimeFilesOnly: true});
});
afterAll(() => restoreTemporaryDirectory());

function createStubValidator(report: PokieGamePackageValidationReport): PokieGamePackageValidating & {calledWith?: string} {
    return {
        validate(packageRoot: string) {
            this.calledWith = packageRoot;
            return Promise.resolve(report);
        },
    };
}

const validReport: PokieGamePackageValidationReport = {
    packageRoot: "./sample-slot",
    valid: true,
    game: {id: "sample-slot", name: "Sample Slot", version: "0.1.0"},
    errors: [],
    warnings: [],
    information: [],
    suggestions: [],
};

const invalidReport: PokieGamePackageValidationReport = {
    packageRoot: "./broken-game",
    valid: false,
    game: null,
    errors: [{code: "pokie-game-missing-contract-methods", severity: "error", message: "does not implement PokieGame"}],
    warnings: [{code: "some-warning", severity: "warning", message: "a warning"}],
    information: [],
    suggestions: ["Export an object implementing PokieGame as the entry module's default export."],
};

const WASM_BINARY = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

async function writeOutcomeLibraryFolder(libraryDir: string): Promise<void> {
    await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory([buildOutcomeLibraryFolderModeInput("base", "validate-test-library")], libraryDir);
}

function corruptOutcomeContentsWithoutChangingByteLayout(libraryDir: string): void {
    const index = JSON.parse(fs.readFileSync(path.join(libraryDir, "index_base.json"), "utf-8")) as OutcomeLibraryFolderModeIndex;
    const outcomesPath = path.join(libraryDir, "outcomes_base.jsonl");
    const bytes = fs.readFileSync(outcomesPath);
    for (const entry of index.entries) {
        bytes.fill("x".charCodeAt(0), entry.byteOffset, entry.byteOffset + entry.byteLength);
    }
    fs.writeFileSync(outcomesPath, bytes);
}

describe("ValidateCommand", () => {
    it("has the expected name and description", () => {
        const command = new ValidateCommand();

        expect(command.getName()).toBe("validate");
        expect(command.getDescription().length).toBeGreaterThan(0);
    });

    it("throws when run without a project", async () => {
        const command = new ValidateCommand();

        await expect(command.run([])).rejects.toThrow(/Usage: pokie validate <project>/);
    });

    it("throws a descriptive error for an unknown option", async () => {
        const command = new ValidateCommand(createStubValidator(validReport));

        await expect(command.run(["./game", "--bogus"])).rejects.toThrow(/Unknown option "--bogus"/);
    });

    it("throws a descriptive error when --format is not json", async () => {
        const command = new ValidateCommand(createStubValidator(validReport));

        await expect(command.run(["./game", "--format", "xml"])).rejects.toThrow(/--format only supports "json"/);
    });

    it("throws a descriptive error when --out has no value", async () => {
        const command = new ValidateCommand(createStubValidator(validReport));

        await expect(command.run(["./game", "--out"])).rejects.toThrow(/--out requires a file path/);
    });

    it("prints a contract summary and reports unavailable advanced source separately", async () => {
        const validator = createStubValidator(validReport);
        const command = new ValidateCommand(validator);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        const exitCode = await command.run(["./sample-slot"]);

        expect(validator.calledWith).toBe("./sample-slot");
        expect(exitCode).toBe(3);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain('Validating "Sample Slot"');
        expect(printed).toContain("valid           yes");
        expect(printed).toContain("No structural issues found.");

        logSpy.mockRestore();
    });

    it("prints package integrity information separately from warnings", async () => {
        const command = new ValidateCommand(createStubValidator({...validReport, information: [{code: "package-integrity-verified", severity: "info", message: "The package provenance is verified."}]}));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        expect(await command.run(["./sample-slot"])).toBe(3);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("Information (1):");
        expect(printed).toContain("package-integrity-verified");
        expect(printed).not.toContain("Warnings (1):");
        logSpy.mockRestore();
    });

    it("prints errors, warnings, and suggestions, and returns exit code 1 for an invalid package", async () => {
        const command = new ValidateCommand(createStubValidator(invalidReport));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        const exitCode = await command.run(["./broken-game"]);

        expect(exitCode).toBe(1);
        const printed = logSpy.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("Validating package at");
        expect(printed).toContain("valid           no");
        expect(printed).toContain("Errors (1):");
        expect(printed).toContain("pokie-game-missing-contract-methods: The package entry does not export a usable POKIE game.");
        expect(printed).toContain("Warnings (1):");
        expect(printed).toContain("some-warning: a warning");
        expect(printed).toContain("Suggestions:");
        expect(printed).toContain('Update "package.json#pokie.entry" so it identifies the module that exports your POKIE game, then run validate again.');
        expect(printed).not.toContain("does not implement PokieGame");

        logSpy.mockRestore();
    });

    it("prints the JSON report to stdout instead of the summary when --format json is given", async () => {
        const command = new ValidateCommand(createStubValidator(validReport));
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);

        const exitCode = await command.run(["./sample-slot", "--format", "json"]);

        expect(exitCode).toBe(3);
        expect(logSpy).toHaveBeenCalledTimes(1);
        const report = JSON.parse(logSpy.mock.calls[0][0]) as PokieGamePackageValidationReport & {schemaVersion: number; project: unknown};
        expect(report).toMatchObject({...validReport, schemaVersion: 1, project: {path: "./sample-slot", kind: "package"}});

        logSpy.mockRestore();
    });

    it("writes the JSON report to --out and still returns the right exit code", async () => {
        const writeFile = jest.fn();
        const command = new ValidateCommand(createStubValidator(invalidReport), writeFile);
        jest.spyOn(console, "log").mockImplementation(() => undefined);

        const exitCode = await command.run(["./broken-game", "--out", "report.json"]);

        expect(exitCode).toBe(1);
        expect(writeFile).toHaveBeenCalledTimes(1);
        const [file, contents] = writeFile.mock.calls[0];
        expect(file).toBe("report.json");
        expect(JSON.parse(contents)).toMatchObject({
            schemaVersion: 1,
            project: {path: "./broken-game", kind: "package"},
            valid: false,
            errors: [expect.objectContaining({
                code: "pokie-game-missing-contract-methods",
                path: "package.json#pokie.entry",
                message: "The package entry does not export a usable POKIE game.",
            })],
            suggestions: expect.arrayContaining([
                'Update "package.json#pokie.entry" so it identifies the module that exports your POKIE game, then run validate again.',
            ]),
        });

        (console.log as jest.Mock).mockRestore();
    });
});

describe("ValidateCommand project artifacts and CI report schema", () => {
    let outDir: string;

    beforeEach(() => {
        outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-validate-artifact-test-"));
        jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(outDir, {recursive: true, force: true});
        (console.log as jest.Mock).mockRestore();
    });

    it("reports the weighted reel/variant field and leaves the authored file unchanged", async () => {
        const file = path.join(outDir, "weighted.blueprint.json");
        const model = {...weightedBlueprint, reelSequences: [{type: "weighted", variants: [{id: "bad", symbols: ["A"], weight: -1}]}, {type: "exact", symbols: ["A"]}]};
        const bytes = JSON.stringify(model);
        fs.writeFileSync(file, bytes);
        expect(await new ValidateCommand().run([file, "--format", "json"])).toBe(1);
        const printed = (console.log as jest.Mock).mock.calls.map(call => String(call[0])).join("\n");
        expect(printed).toContain("reelSequences[0].variants[0].weight");
        expect(fs.readFileSync(file, "utf8")).toBe(bytes);
    });

    it("validates Blueprint JSON directly, preserves math warnings, and emits a stable machine-readable report", async () => {
        const blueprintPath = path.join(outDir, "warning.blueprint.json");
        const blueprint = createStarterGameBlueprint();
        blueprint.paytable.A = {3: 10, 4: 5, 5: 20};
        fs.writeFileSync(blueprintPath, JSON.stringify(blueprint));

        const exitCode = await new ValidateCommand().run([blueprintPath, "--format", "json"]);

        expect(exitCode).toBe(0);
        const json = (console.log as jest.Mock).mock.calls.map((call) => call[0]).find((line) => line.startsWith("{"));
        expect(json).toBeDefined();
        const report = JSON.parse(json!) as {
            schemaVersion: number;
            project: {kind: string; path: string};
            errors: unknown[];
            warnings: Array<{code: string; path: string; suggestion: string}>;
        };
        expect(report).toMatchObject({schemaVersion: 1, project: {kind: "blueprint", path: blueprintPath}, errors: []});
        expect(report.warnings).toEqual(
            expect.arrayContaining([
                expect.objectContaining({code: "blueprint-paytable-non-monotonic", path: blueprintPath, suggestion: expect.any(String)}),
            ]),
        );
    });

    it("turns malformed Blueprint JSON into a location-specific diagnostic with remediation, never a parser error", async () => {
        const blueprintPath = path.join(outDir, "malformed.blueprint.json");
        fs.writeFileSync(blueprintPath, "{ not JSON");

        const exitCode = await new ValidateCommand().run([blueprintPath]);

        expect(exitCode).toBe(1);
        const printed = (console.log as jest.Mock).mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("blueprint-file-malformed");
        expect(printed).toContain(`[${blueprintPath}]`);
        expect(printed).toContain("Next:");
        expect(printed).not.toContain("Unexpected token");
    });

    it("reports JSON syntax errors for an arbitrary .json file before calling it an unrecognized project", async () => {
        const jsonPath = path.join(outDir, "broken.json");
        fs.writeFileSync(jsonPath, "{ not JSON");
        const command = new ValidateCommand();
        expect(await command.run([jsonPath, "--format", "json"])).toBe(1);
        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {errors: Array<{code: string; message: string}>};
        expect(report.errors[0].code).toBe("json-file-malformed");
        expect(report.errors[0].message).toContain("could not be parsed");
        expect(report.errors[0].message).not.toContain("not a supported POKIE project");
    });

    it("reports a structural Blueprint fault with its field location and remediation in the CLI JSON schema", async () => {
        const blueprintPath = path.join(outDir, "structurally-invalid.blueprint.json");
        fs.writeFileSync(blueprintPath, JSON.stringify({...createStarterGameBlueprint(), reels: 0}));

        const exitCode = await new ValidateCommand().run([blueprintPath, "--format", "json"]);

        expect(exitCode).toBe(1);
        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            schemaVersion: number;
            valid: boolean;
            project: {kind: string; path: string};
            errors: Array<{code: string; path: string; message: string; suggestion: string}>;
        };
        expect(report).toMatchObject({schemaVersion: 1, valid: false, project: {kind: "blueprint", path: blueprintPath}});
        expect(report.errors).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    code: "blueprint-reels-invalid",
                    path: "reels",
                    suggestion: "Fix this issue at the indicated location, then run `pokie validate <path>` again.",
                }),
            ]),
        );
    });

    it("validates malformed outcome-library bundles deeply and reports the requested deep check in JSON", async () => {
        const libraryDir = path.join(outDir, "outcomes");
        fs.mkdirSync(libraryDir);
        fs.writeFileSync(path.join(libraryDir, "index.json"), "{ bad JSON");

        const exitCode = await new ValidateCommand().run([libraryDir, "--deep", "--format", "json"]);

        expect(exitCode).toBe(1);
        const json = (console.log as jest.Mock).mock.calls.map((call) => call[0]).find((line) => line.startsWith("{"));
        expect(json).toBeDefined();
        const report = JSON.parse(json!) as {
            schemaVersion: number;
            project: {kind: string};
            errors: Array<{code: string; path: string; suggestion: string; message: string}>;
            issues: unknown[];
        };
        expect(report).toMatchObject({schemaVersion: 1, deep: true, project: {kind: "outcome-library"}});
        expect(report.issues).toHaveLength(1);
        expect(report.errors[0]).toMatchObject({
            code: "outcome-library-folder-manifest-invalid-json",
            path: "index.json",
            message: 'The outcome-library build output at "index.json" is not valid JSON.',
            suggestion: "Repair index.json to match the outcome-library bundle format, then run validate again.",
        });
    });

    it("sanitizes malformed outcome index diagnostics at the CLI boundary", async () => {
        const libraryDir = path.join(outDir, "malformed-index");
        await writeOutcomeLibraryFolder(libraryDir);
        fs.writeFileSync(path.join(libraryDir, "index_base.json"), "{ not JSON");

        const exitCode = await new ValidateCommand().run([libraryDir, "--format", "json"]);

        expect(exitCode).toBe(1);
        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            schemaVersion: number;
            project: {kind: string};
            errors: Array<{code: string; path: string; message: string; suggestion: string}>;
        };
        expect(report).toMatchObject({schemaVersion: 1, project: {kind: "outcome-library"}});
        expect(report.errors).toEqual(
            expect.arrayContaining([
                {
                    code: "outcome-library-folder-mode-index-invalid-json",
                    severity: "error",
                    path: "index_base.json",
                    message: 'The outcome-library build output at "index_base.json" is not valid JSON.',
                    suggestion: "Repair index_base.json to match the outcome-library bundle format, then run validate again.",
                },
            ]),
        );
        expect(JSON.stringify(report)).not.toMatch(/Unexpected token|ENOENT|SyntaxError|Error:|\/index_base\.json/);
    });

    it("reports a valid outcome library consistently in shallow and deep CLI validation", async () => {
        const libraryDir = path.join(outDir, "valid-outcomes");
        await writeOutcomeLibraryFolder(libraryDir);
        const command = new ValidateCommand();

        expect(await command.run([libraryDir, "--format", "json"])).toBe(0);
        const shallow = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {schemaVersion: number; deep: boolean; valid: boolean; project: {kind: string}; errors: unknown[]; issues: unknown[]};
        expect(shallow).toMatchObject({schemaVersion: 1, deep: false, valid: true, project: {kind: "outcome-library"}, errors: [], issues: []});

        (console.log as jest.Mock).mockClear();
        expect(await command.run([libraryDir, "--deep", "--format", "json"])).toBe(0);
        const deep = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {schemaVersion: number; deep: boolean; valid: boolean; project: {kind: string}; errors: unknown[]; issues: unknown[]};
        expect(deep).toMatchObject({schemaVersion: 1, deep: true, valid: true, project: {kind: "outcome-library"}, errors: [], issues: []});
    });

    it("keeps byte-layout-only outcome corruption valid in shallow mode and safely reports it in deep mode", async () => {
        const libraryDir = path.join(outDir, "deep-corruption");
        await writeOutcomeLibraryFolder(libraryDir);
        corruptOutcomeContentsWithoutChangingByteLayout(libraryDir);
        const command = new ValidateCommand();

        expect(await command.run([libraryDir, "--format", "json"])).toBe(0);
        const shallow = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {schemaVersion: number; deep: boolean; valid: boolean; errors: unknown[]};
        expect(shallow).toMatchObject({schemaVersion: 1, deep: false, valid: true, errors: []});

        (console.log as jest.Mock).mockClear();
        expect(await command.run([libraryDir, "--deep", "--format", "json"])).toBe(1);
        const deep = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            schemaVersion: number;
            deep: boolean;
            valid: boolean;
            errors: Array<{code: string; path: string; message: string; suggestion: string}>;
        };
        expect(deep).toMatchObject({schemaVersion: 1, deep: true, valid: false});
        expect(deep.errors).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    code: "outcome-library-folder-outcomes-line-invalid-json",
                    path: "outcomes_base.jsonl",
                    suggestion: "Repair outcomes_base.jsonl to match the outcome-library bundle format, then run validate again.",
                }),
            ]),
        );
        expect(JSON.stringify(deep)).not.toMatch(/Unexpected token|ENOENT|SyntaxError|Error:/);
    });

    it("sanitizes every game package contract diagnostic with a public location and remediation", async () => {
        // Each package-validator branch starts with deliberately implementation-facing text. The CLI
        // report must instead identify an editable package artifact or manifest field and a next action.
        const cases = [
            {
                code: "pokie-game-missing-contract-methods",
                path: "package.json#pokie.entry",
                message: "The package entry does not export a usable POKIE game.",
                suggestion: 'Update "package.json#pokie.entry" so it identifies the module that exports your POKIE game, then run validate again.',
            },
            {
                code: "pokie-game-info-threw",
                path: "package.json#pokie.entry#manifest",
                message: "The game info provided by this package could not be read.",
                suggestion: "Ensure the package entry provides game info with a non-empty id, name and version, then run validate again.",
            },
            {
                code: "pokie-game-info-missing",
                path: "package.json#pokie.entry#manifest",
                message: "The package entry does not provide game info.",
                suggestion: "Add game info with a non-empty id, name and version to the package entry, then run validate again.",
            },
            ...(["id", "name", "version"] as const).map((field) => ({
                code: `pokie-game-info-invalid-${field}`,
                path: `package.json#pokie.entry#manifest.${field}`,
                message: `The game info field "${field}" must be a non-empty string.`,
                suggestion: `Set the game info field "${field}" to a non-empty string, then run validate again.`,
            })),
        ];

        for (const expected of cases) {
            const command = new ValidateCommand(
                createStubValidator({
                    ...invalidReport,
                    game: null,
                    errors: [{
                        code: expected.code,
                        severity: "error",
                        message: "PokieGame.getInfo() threw: ResolverClass failed at /private/runtime/game.ts",
                    }],
                    warnings: [],
                    suggestions: ["Export an object implementing PokieGame as the entry module's default export."],
                }),
            );

            expect(await command.run(["./broken-game", "--format", "json"])).toBe(1);
            const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
                schemaVersion: number;
                deep: boolean;
                valid: boolean;
                project: {kind: string; path: string};
                errors: Array<{code: string; path: string; message: string; suggestion: string}>;
            };
            expect(report).toMatchObject({
                schemaVersion: 1,
                deep: false,
                valid: false,
                project: {kind: "package", path: "./broken-game"},
                errors: [expect.objectContaining(expected)],
            });
            expect(JSON.stringify(report)).not.toMatch(/PokieGame|getInfo|ResolverClass|private\/runtime|threw:/);
            (console.log as jest.Mock).mockClear();
        }
    });

    it("reports a package entry that cannot be loaded at package.json#pokie.entry", async () => {
        const command = new ValidateCommand(
            createStubValidator({
                ...invalidReport,
                game: null,
                errors: [{code: "pokie-package-load-failed", severity: "error", message: "ENOENT: /private/missing-entry.js"}],
                warnings: [],
                suggestions: [],
            }),
        );

        expect(await command.run(["./broken-game", "--format", "json"])).toBe(1);
        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            schemaVersion: number;
            valid: boolean;
            errors: Array<{code: string; path: string; message: string; suggestion: string}>;
        };
        expect(report).toMatchObject({schemaVersion: 1, valid: false});
        expect(report.errors).toContainEqual({
            code: "pokie-package-load-failed",
            severity: "error",
            path: "package.json#pokie.entry",
            message: 'The package entry selected by "package.json#pokie.entry" could not be loaded.',
            suggestion: 'Check "pokie.entry", its target file, and installed dependencies, then run validate again.',
        });
        expect(JSON.stringify(report)).not.toMatch(/ENOENT|private|missing-entry/);
    });

    it("reports a missing path as missing instead of as a broken package entry", async () => {
        const missing = path.join(outDir, "not-here");

        expect(await new ValidateCommand().run([missing, "--format", "json"])).toBe(1);
        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            schemaVersion: number;
            valid: boolean;
            project: {kind: string; path: string};
            errors: Array<{code: string; path: string; message: string; suggestion: string}>;
        };
        expect(report).toMatchObject({schemaVersion: 1, valid: false, project: {kind: "unknown", path: missing}});
        expect(report.errors).toContainEqual(expect.objectContaining({
            code: "validate-project-unavailable",
            message: `"${missing}" does not exist.`,
        }));
        expect(JSON.stringify(report)).not.toContain("pokie-package-load-failed");
    });

    it("does not mistake an empty directory for an incomplete Outcome Library", async () => {
        const emptyDir = path.join(outDir, "empty-directory");
        fs.mkdirSync(emptyDir);

        expect(await new ValidateCommand().run([emptyDir, "--format", "json"])).toBe(1);
        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            schemaVersion: number;
            valid: boolean;
            project: {kind: string; path: string};
            errors: Array<{code: string; path: string; message: string; suggestion: string}>;
        };
        expect(report).toMatchObject({
            schemaVersion: 1,
            valid: false,
            project: {kind: "unknown", path: emptyDir},
        });
        expect(report.errors).toContainEqual(expect.objectContaining({code: "project-not-recognized"}));
    });

    it("still routes a directory carrying index.json through outcome-library validation even when it is malformed", async () => {
        const libraryDir = path.join(outDir, "missing-manifest");
        fs.mkdirSync(libraryDir);
        fs.writeFileSync(path.join(libraryDir, "index.json"), "{ bad JSON");

        expect(await new ValidateCommand().run([libraryDir, "--format", "json"])).toBe(1);
        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            schemaVersion: number;
            deep: boolean;
            valid: boolean;
            project: {kind: string; path: string};
            errors: Array<{code: string; path: string; message: string; suggestion: string}>;
            issues: unknown[];
        };
        expect(report).toMatchObject({
            schemaVersion: 1,
            deep: false,
            valid: false,
            project: {kind: "outcome-library", path: libraryDir},
            issues: expect.any(Array),
        });
        expect(report.errors).toEqual(expect.arrayContaining([expect.objectContaining({code: expect.stringContaining("outcome-library-folder-")})]));
    });

    it("validates a resolved Stake Engine export through its own export contract", async () => {
        const stakeDir = path.join(outDir, "stake-export");
        const {StakeEngineExporter} = await import("@fromstan/pokie");
        const {buildStakeEngineTestLibrary} = await import("../../stakeengine/StakeEngineTestFixtures.js");
        await new StakeEngineExporter("1.3.0").exportToDirectory([{modeName: "base", cost: 1,
            library: buildStakeEngineTestLibrary({libraryId: "validate-stake", betMode: "base", stake: 1})}], stakeDir);
        const resolveProject = {
            resolve: jest.fn().mockResolvedValue({
                type: "stakeAdapter",
                rootPath: stakeDir,
                capabilities: ["stakeAdapter.exchange"],
                provenance: 'recognized Stake Engine export manifest ("pokie-info.json")',
            }),
        };
        const stakeEngineImporter = {
            importFromDirectory: jest.fn().mockResolvedValue({stakeDir, manifest: undefined, modes: [], sourceProvenance: undefined, issues: []}),
        };
        const command = new ValidateCommand(undefined, undefined, undefined, resolveProject, undefined, stakeEngineImporter);

        expect(await command.run([stakeDir, "--format", "json"])).toBe(0);

        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {project: {kind: string; path: string}; valid: boolean};
        expect(report).toEqual(expect.objectContaining({project: {kind: "stake-engine", path: stakeDir}, valid: true}));
        expect(stakeEngineImporter.importFromDirectory).toHaveBeenCalledWith(stakeDir);
        const {AdvancedModelSourceValidator} = await import("../../../src/validation/AdvancedModelSourceValidator.js");
        expect(report).toMatchObject({advanced: await new AdvancedModelSourceValidator().validate(stakeDir)});
    });

    it("returns a remedial report instead of a raw materialization failure", async () => {
        const command = new ValidateCommand(
            createStubValidator(validReport),
            undefined,
            () => Promise.reject(new Error("ENOENT: internal resolver detail")),
        );

        const exitCode = await command.run(["./missing-package", "--format", "json"]);

        expect(exitCode).toBe(1);
        const printed = (console.log as jest.Mock).mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("pokie-package-unavailable");
        expect(printed).toContain("Check package.json");
        expect(printed).not.toContain("ENOENT");
    });

    it.each([
        ["compatible", JSON.stringify({
            schemaVersion: "1.0.0",
            component: {id: "sample-component", version: "0.1.0"},
            serialization: {session: "pokie.session.v1", play: "pokie.play.v1", state: "pokie.state.v1"},
            host: {rng: "pokie.rng.v1", services: []},
            capabilities: [],
        }), "cannot validate WASM game logic"],
        ["missing", undefined, "no compatible PokieWasmComponentInfo sidecar"],
        ["malformed", "{ not JSON", "sidecar at"],
        ["incompatible", JSON.stringify({
            schemaVersion: "2.0.0",
            component: {id: "sample-component", version: "0.1.0"},
            serialization: {session: "pokie.session.v1", play: "pokie.play.v1", state: "pokie.state.v1"},
            host: {rng: "pokie.rng.v1", services: []},
            capabilities: [],
        }), "not compatible with this POKIE build"],
    ])("fails closed for a %s WASM component without package validation", async (_fixtureKind, sidecar, expectedDiagnostic) => {
        const wasmPath = path.join(outDir, `${_fixtureKind}.wasm`);
        fs.writeFileSync(wasmPath, WASM_BINARY);
        if (sidecar !== undefined) {
            fs.writeFileSync(`${wasmPath}.pokie-wasm.json`, sidecar);
        }
        const validator = createStubValidator(validReport);
        const resolveRuntimePackageRoot = jest.fn(() => Promise.resolve({runtimePath: "should-not-resolve", release: () => Promise.resolve()}));
        const command = new ValidateCommand(validator, undefined, resolveRuntimePackageRoot);

        expect(await command.run([wasmPath, "--format", "json"])).toBe(1);

        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            valid: boolean;
            project: {kind: string; path: string};
            errors: Array<{code: string; message: string; suggestion: string}>;
        };
        expect(report).toMatchObject({valid: false, project: {kind: "wasm", path: wasmPath}});
        expect(report.errors).toEqual([expect.objectContaining({
            code: "wasm-component-validation-unavailable",
            message: expect.stringContaining(expectedDiagnostic),
            suggestion: expect.stringContaining("original Blueprint or POKIE game package"),
        })]);
        expect(validator.calledWith).toBeUndefined();
        expect(resolveRuntimePackageRoot).not.toHaveBeenCalled();
    });

    it("validates a canonical WASM definition without falsely missing GameBlueprint.info", async () => {
        const fixture = createCanonicalWasmFixture({id: "canonical-validate", reelStrips: [["A", "B"], ["A", "B"]], paytable: {A: {2: 2}, B: {2: 1}}});
        const wasmPath = path.join(outDir, "canonical-validate.wasm");
        fs.writeFileSync(wasmPath, fixture.bytes);
        fs.writeFileSync(`${wasmPath}.pokie-wasm.json`, JSON.stringify(fixture.manifest));

        expect(await new ValidateCommand().run([wasmPath, "--format", "json"])).toBe(0);

        const report = JSON.parse((console.log as jest.Mock).mock.calls[0][0]) as {
            valid: boolean;
            advanced?: {issues?: Array<{code: string}>};
        };
        expect(report.valid).toBe(true);
        expect(report.advanced?.issues?.map((issue) => issue.code) ?? []).not.toContain("blueprint-info-missing");
    });
});

// Proves "pokie validate" crosses the shared runtime-package-materialization boundary (see
// prepareRuntimePackage.ts) exactly once per invocation, and only ever validates against whatever
// runtime path that boundary hands back -- never the caller's own raw packageRoot -- which is also what
// lets a resolved Blueprint reach a real materialized runtime instead of a raw blueprint file.
describe("ValidateCommand runtime package materialization boundary", () => {
    it("resolves the raw packageRoot once and validates the resolved runtime path instead", async () => {
        const rawPackageRoot = "/blueprints/raw-game.json";
        const resolvedRuntimePath = "/materialized/raw-game";
        const resolveCalls: string[] = [];
        const resolveRuntimePackageRoot = (packageRoot: string) => {
            resolveCalls.push(packageRoot);
            return Promise.resolve({runtimePath: resolvedRuntimePath, release: () => Promise.resolve()});
        };
        const validator = createStubValidator(validReport);
        const command = new ValidateCommand(validator, undefined, resolveRuntimePackageRoot);
        jest.spyOn(console, "log").mockImplementation(() => undefined);

        await command.run([rawPackageRoot]);

        (console.log as jest.Mock).mockRestore();
        expect(resolveCalls).toEqual([rawPackageRoot]);
        expect(validator.calledWith).toBe(resolvedRuntimePath);
    });

    it("returns a remedial validation failure when materialization cannot start, without calling the validator", async () => {
        const resolveRuntimePackageRoot = () => Promise.reject(new Error("dependencies phase failed"));
        const validator = createStubValidator(validReport);
        const command = new ValidateCommand(validator, undefined, resolveRuntimePackageRoot);

        expect(await command.run(["/blueprints/raw-game.json"])).toBe(1);
        expect(validator.calledWith).toBeUndefined();
    });
});

describe("ValidateCommand (integration, real PokieGamePackageValidator + fixture packages)", () => {
    let gamepackageFixturesRoot: string;
    let outDir: string;

    beforeAll(async () => {
        gamepackageFixturesRoot = path.join(os.tmpdir(), "validation-packages");
        for (const name of ["valid-game", "missing-entry-game", "invalid-export-game"]) {
            const fixtureRoot = path.join(gamepackageFixturesRoot, name);
            fs.cpSync(path.join(__dirname, "..", "..", "gamepackage", "fixtures", name), fixtureRoot, {
                recursive: true,
                filter: source => !["node_modules", ".pokie-runtime-cache"].includes(path.basename(source)),
            });
            const manifestPath = path.join(fixtureRoot, "package.json");
            const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
            manifest.dependencies = {...manifest.dependencies, "@fromstan/pokie": "*"};
            fs.writeFileSync(manifestPath, JSON.stringify(manifest));
            expect((await resolvePokieGameDependencyRoots(fixtureRoot))["@fromstan/pokie"])
                .toBe(path.join(os.tmpdir(), "node_modules/@fromstan/pokie"));
        }
    });

    beforeEach(() => {
        outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-validate-test-"));
        jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        fs.rmSync(outDir, {recursive: true, force: true});
        (console.log as jest.Mock).mockRestore();
    });

    it("keeps a valid custom package structurally valid and succeeds by default", async () => {
        const command = new ValidateCommand(new PokieGamePackageValidator());

        const exitCode = await command.run([path.join(gamepackageFixturesRoot, "valid-game")]);

        expect(exitCode).toBe(0);
    });

    it("--strict turns an inconclusive optional advanced check into exit code 2", async () => {
        const command = new ValidateCommand(new PokieGamePackageValidator());

        expect(await command.run([path.join(gamepackageFixturesRoot, "valid-game"), "--strict"])).toBe(2);
        expect((console.log as jest.Mock).mock.calls.map(call => call[0]).join("\n")).toContain("Strict check failed");
    });

    it("--allow-budget-exhausted keeps a structurally valid budget-only strict check green", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-validate-budget-"));
        const file = path.join(directory, "large.blueprint.json");
        const model = {...createStarterGameBlueprint()} as Record<string, unknown>;
        Reflect.deleteProperty(model, "symbolWeights");
        model.reelStripGeneration = Array.from({length: 5}, (_, reel) => ({
            type: "generated",
            length: 36,
            symbolWeights: {A: 4, K: 6, Q: 8, J: 10},
            seed: 1000 + reel,
        }));
        fs.writeFileSync(file, JSON.stringify(model));
        try {
            const command = new ValidateCommand(new PokieGamePackageValidator());
            expect(await command.run([file, "--strict", "--allow-budget-exhausted"])).toBe(0);
            expect((console.log as jest.Mock).mock.calls.map(call => call[0]).join("\n")).toContain("Strict check accepted");
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });

    it("rejects an --analysis-limit outside the supported range", async () => {
        const command = new ValidateCommand(new PokieGamePackageValidator());

        await expect(command.run([path.join(gamepackageFixturesRoot, "valid-game"), "--analysis-limit", "0"])).rejects.toThrow(/--analysis-limit must be an integer in \[1, 10000000\]/);
    });

    it("fails with a clear error for a missing/invalid pokie.entry and returns exit code 1", async () => {
        const command = new ValidateCommand(new PokieGamePackageValidator());
        const outFile = path.join(outDir, "report.json");

        const exitCode = await command.run([path.join(gamepackageFixturesRoot, "missing-entry-game"), "--out", outFile]);

        expect(exitCode).toBe(1);
        const report = JSON.parse(fs.readFileSync(outFile, "utf-8")) as PokieGamePackageValidationReport;
        expect(report.valid).toBe(false);
        expect(report.game).toBeNull();
        expect(report.errors[0].message).toContain("pokie.entry");
    });

    it("fails for an entry module that does not export a valid PokieGame and returns exit code 1", async () => {
        const command = new ValidateCommand(new PokieGamePackageValidator());

        const exitCode = await command.run([path.join(gamepackageFixturesRoot, "invalid-export-game"), "--format", "json"]);

        expect(exitCode).toBe(1);
        const printed = (console.log as jest.Mock).mock.calls.map((call) => call[0]).join("\n");
        const report = JSON.parse(printed) as PokieGamePackageValidationReport;
        expect(report.valid).toBe(false);
        expect(report.errors[0].code).toBe("pokie-game-missing-contract-methods");
    });
});

describe("advanced validation report publication", () => {
    it("protects occupied outputs, source aliases and directories and removes staging on write failure", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "validation-publication-"));
        const model = {...createStarterGameBlueprint(), reels: 1, rows: 1, reelStrips: [["A"]], paytable: {}};
        const input = path.join(root, "source.blueprint.json");
        const occupied = path.join(root, "occupied.json");
        fs.writeFileSync(input, JSON.stringify(model));
        fs.writeFileSync(occupied, "keep");
        const alias = path.join(root, "alias.json");
        const parent = path.join(root, "parent.json");
        fs.symlinkSync(input, alias);
        fs.writeFileSync(parent, "{}");
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
        try {
            for (const output of [input, occupied, alias]) await expect(new ValidateCommand().run([input, "--out", output])).rejects.toThrow(/already exists/);
            await expect(new ValidateCommand().run([root, "--out", path.join(root, "nested.json")])).rejects.toThrow(/outside the source directory/);
            await expect(new ValidateCommand().run([input, "--out", path.join(parent, "nested.json")])).rejects.toThrow(/is inside a file, not a folder/);
            const link = jest.spyOn(fs, "linkSync").mockImplementation(() => {
                throw new Error("publication failed");
            });
            try {
                await expect(new ValidateCommand().run([input, "--out", path.join(root, "new.json")])).rejects.toThrow(/Could not write/);
            } finally {
                link.mockRestore();
            }
            expect(fs.readdirSync(root).sort()).toEqual(["alias.json", "occupied.json", "parent.json", "source.blueprint.json"]);
            expect(fs.readFileSync(occupied, "utf8")).toBe("keep");
            expect(fs.readFileSync(input, "utf8")).toBe(JSON.stringify(model));
        } finally {
            log.mockRestore();
            fs.rmSync(root, {recursive: true, force: true});
        }
    });

    it("reports a dangling --out symlink as occupied and never writes its target", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "validation-dangling-out-"));
        const model = {...createStarterGameBlueprint(), reels: 1, rows: 1, reelStrips: [["A"]], paytable: {}};
        const input = path.join(root, "source.blueprint.json");
        const target = path.join(root, "external.json");
        const out = path.join(root, "dangling.json");
        fs.writeFileSync(input, JSON.stringify(model));
        fs.symlinkSync(target, out);
        try {
            await expect(new ValidateCommand().run([input, "--out", out])).rejects.toThrow(/already exists/);
            expect(fs.existsSync(target)).toBe(false);
            expect(fs.readlinkSync(out)).toBe(target);
        } finally {
            fs.rmSync(root, {recursive: true, force: true});
        }
    });

    it("keeps a lease cleanup failure observable", async () => {
        const release = jest.fn(() => Promise.reject(new Error("cleanup failure")));
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
        const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-validate-lease-failure-"));
        fs.writeFileSync(path.join(projectRoot, "package.json"), JSON.stringify({pokie: {entry: "./dist/index.js"}}));
        try {
            const command = new ValidateCommand(createStubValidator(validReport), undefined, () => Promise.resolve({runtimePath: projectRoot, release}));
            expect(await command.run([projectRoot, "--format", "json"])).toBe(1);
            expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({valid: false, errors: [expect.objectContaining({code: "validate-lease-release-failed"})]});
            expect(release).toHaveBeenCalledTimes(1);
        } finally {
            log.mockRestore();
            fs.rmSync(projectRoot, {recursive: true, force: true});
        }
    });
});

it("keeps the default gate structural even when an advanced check finds a counterexample", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "validation-advanced-counterexample-"));
    const file = path.join(root, "free-games.blueprint.json");
    fs.copyFileSync(path.join(__dirname, "../../e2e/fixtures/free-games-scope.json"), file);
    const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
        expect(await new ValidateCommand().run([file, "--format", "json"])).toBe(0);
        expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({valid: true, advanced: {verdict: "violated"}});
        log.mockClear();
        expect(await new ValidateCommand().run([file, "--strict", "--format", "json"])).toBe(2);
        log.mockClear();
        expect(await new ValidateCommand().run([file, "--strict", "--allow-budget-exhausted", "--format", "json"])).toBe(2);
    } finally {
        log.mockRestore();
        fs.rmSync(root, {recursive: true, force: true});
    }
});

it("labels an exhausted optional advanced check as inconclusive in the human summary", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "validation-advanced-summary-"));
    const file = path.join(root, "game.blueprint.json");
    fs.writeFileSync(file, JSON.stringify(createStarterGameBlueprint()));
    const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
        await new ValidateCommand().run([file]);
        const printed = log.mock.calls.map((call) => call[0]).join("\n");
        expect(printed).toContain("inconclusive (analysis limit reached)");
        expect(printed).not.toContain("optional check skipped");
    } finally {
        log.mockRestore();
        fs.rmSync(root, {recursive: true, force: true});
    }
});

it("reports an oversized source as inconclusive before structural parsing or report publication", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "validation-source-budget-"));
    const file = path.join(root, "large.blueprint.json");
    const bytes = JSON.stringify({...createStarterGameBlueprint(), description: "x".repeat(400001)});
    fs.writeFileSync(file, bytes);
    const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
        expect(await new ValidateCommand().run([file, "--format", "json"])).toBe(2);
        expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({valid: false, advanced: {status: "budget-exhausted", structuralValid: null, verdict: "inconclusive"}});
        expect(fs.readFileSync(file, "utf8")).toBe(bytes);
    } finally {
        log.mockRestore();
        fs.rmSync(root, {recursive: true, force: true});
    }
});

it("analyzes the original PAR workbook while structurally validating its owned runtime", async () => {
    const {ParSheetExporter} = await import("@fromstan/pokie");
    const {AdvancedModelSourceValidator} = await import("../../../src/validation/AdvancedModelSourceValidator.js");
    const {fractionalBetBlueprint} = await import("../../fixtures/math/FractionalBetFixture.js");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "validate-par-authority-"));
    const file = path.join(root, "model.xlsx");
    const release = jest.fn(() => Promise.resolve());
    const validator = createStubValidator(validReport);
    const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
        await new ParSheetExporter("1.3.0").exportToFile(fractionalBetBlueprint([0.05], true), file);
        const expected = await new AdvancedModelSourceValidator().validate(file);
        const command = new ValidateCommand(validator, undefined, () => Promise.resolve({runtimePath: path.join(root, "generated-runtime"), release}));
        expect(await command.run([file, "--format", "json"])).toBe(0);
        expect(validator.calledWith).toBe(path.join(root, "generated-runtime"));
        expect(release).toHaveBeenCalledTimes(1);
        expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({advanced: expected});
        expect(expected).toMatchObject({adapter: "parWorkbook-declaration-v1", executableFidelity: "unverified"});
        expect(expected.limitations.some(limit => limit.includes("PAR"))).toBe(true);
    } finally {
        log.mockRestore();
        fs.rmSync(root, {recursive: true, force: true});
    }
});

it.each([false, true])("retains unsupported-source cancellation and observable cleanup failures: %s", async cleanupFails => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "validate-cancel-"));
    const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
        if (cleanupFails) fs.writeFileSync(path.join(root, "package.json"), "{}");
        else fs.writeFileSync(path.join(root, "index.json"), "{}");
        const command = cleanupFails
            ? new ValidateCommand(createStubValidator(validReport), undefined, () => {
                process.emit("SIGINT");
                return Promise.resolve({runtimePath: root, release: () => Promise.reject(new Error("Cleanup failed"))});
            })
            : new ValidateCommand(undefined, undefined, undefined, undefined, {validate: () => {
                process.emit("SIGINT");
                return Promise.resolve([]);
            }});
        expect(await command.run([root, "--format", "json"])).toBe(cleanupFails ? 1 : 130);
        const report = JSON.parse(log.mock.calls[0][0]);
        if (cleanupFails) expect(report).toMatchObject({valid: false, errors: [expect.objectContaining({code: "validate-lease-release-failed"})]});
        else expect(report).toMatchObject({advanced: {status: "cancelled", verdict: "inconclusive"}});
    } finally {
        log.mockRestore();
        fs.rmSync(root, {recursive: true, force: true});
    }
});

it("rejects mixed source revisions during structural package validation and permits retry", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "validate-revision-"));
    const {writeDescriptorPackage} = await import("../../contracts/fixtures/PackageExtractionFixture.js");
    const source = writeDescriptorPackage(root);
    const file = path.join(source, "index.js");
    const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    const validator = {validate: () => {
        fs.appendFileSync(file, "\n// replaced during structural validation\n");
        return Promise.resolve(validReport);
    }};
    try {
        expect(await new ValidateCommand(validator).run([source, "--format", "json"])).toBe(1);
        expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({valid: false, errors: [expect.objectContaining({message: expect.stringContaining("Source changed during validation")})]});
        log.mockClear();
        expect(await new ValidateCommand(createStubValidator(validReport)).run([source, "--format", "json"])).toBe(0);
        expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({advanced: {verdict: "inconclusive"}});
    } finally {
        log.mockRestore();
        fs.rmSync(root, {recursive: true, force: true});
    }
});

it("rejects a Blueprint replaced after advanced acquisition instead of combining revisions", async () => {
    const {AdvancedModelSourceValidator} = await import("../../../src/validation/AdvancedModelSourceValidator.js");
    const {fractionalBetBlueprint} = await import("../../fixtures/math/FractionalBetFixture.js");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "validate-blueprint-revision-"));
    const file = path.join(root, "model.blueprint.json");
    const model = fractionalBetBlueprint([0.05], true);
    fs.writeFileSync(file, JSON.stringify(model));
    const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    const validate = AdvancedModelSourceValidator.prototype.validate;
    const acquisition = jest.spyOn(AdvancedModelSourceValidator.prototype, "validate").mockImplementationOnce(async function (this: import("../../../src/validation/AdvancedModelSourceValidator.js").AdvancedModelSourceValidator, input, options) {
        const report = await Reflect.apply(validate, this, [input, options]);
        fs.writeFileSync(file, JSON.stringify({...model, paytable: {A: {3: 7.5}}}));
        return report;
    });
    try {
        expect(await new ValidateCommand().run([file, "--format", "json"])).toBe(1);
        expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({valid: false, errors: [expect.objectContaining({message: expect.stringContaining("Source changed during validation")})]});
        log.mockClear();
        expect(await new ValidateCommand().run([file, "--format", "json"])).toBe(0);
    } finally {
        acquisition.mockRestore();
        log.mockRestore();
        fs.rmSync(root, {recursive: true, force: true});
    }
});
