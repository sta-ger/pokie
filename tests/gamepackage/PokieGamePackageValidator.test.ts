import {PokieGamePackageValidator} from "@fromstan/pokie";
import fs from "fs";
import os from "os";
import path from "path";
import {createPackageExtractionTestEnvironment} from "../contracts/fixtures/PackageExtractionFixture.js";

let disposeRuntimeStorage: () => void;
beforeAll(() => {
    // Keep fixture manifests and host-runtime fallback unchanged, with private snapshot storage.
    disposeRuntimeStorage = createPackageExtractionTestEnvironment({stageRuntime: false, memoryBacked: true});
});
afterAll(() => disposeRuntimeStorage());

const fixturesRoot = path.join(__dirname, "fixtures");

describe("PokieGamePackageValidator", () => {
    const validator = new PokieGamePackageValidator();

    it("reports a valid package as valid, with no errors/warnings and the manifest's id/name/version", async () => {
        const report = await validator.validate(path.join(fixturesRoot, "valid-game"));

        expect(report).toEqual({
            packageRoot: path.join(fixturesRoot, "valid-game"),
            valid: true,
            game: {id: "valid-game", name: "Valid Game", version: "1.0.0"},
            errors: [],
            warnings: [],
            information: [],
            suggestions: [],
        });
    });

    it("retains informational contract diagnostics outside the warning channel", async () => {
        const provenance = {code: "package-provenance-verified", severity: "info" as const, message: "The package provenance is verified."};
        const validator = new PokieGamePackageValidator(
            () => Promise.resolve({candidate: {}, entryPath: "/games/verified/index.js", release: () => Promise.resolve()}),
            {validate: () => [provenance]},
        );

        const report = await validator.validate("/games/verified");

        expect(report).toMatchObject({valid: true, errors: [], warnings: [], information: [provenance]});
    });

    it("reports an error and no game when pokie.entry is missing", async () => {
        const packageRoot = path.join(fixturesRoot, "missing-entry-game");
        const report = await validator.validate(packageRoot);

        expect(report.valid).toBe(false);
        expect(report.packageRoot).toBe(packageRoot);
        expect(report.game).toBeNull();
        expect(report.errors).toHaveLength(1);
        expect(report.errors[0].code).toBe("pokie-package-load-failed");
        expect(report.errors[0].message).toContain("pokie.entry");
    });

    it("reports an error and no game when the entry module does not export a valid PokieGame", async () => {
        const report = await validator.validate(path.join(fixturesRoot, "invalid-export-game"));

        expect(report.valid).toBe(false);
        expect(report.game).toBeNull();
        expect(report.errors).toHaveLength(1);
        expect(report.errors[0]).toMatchObject({code: "pokie-game-missing-contract-methods", severity: "error"});
        expect(report.suggestions).toEqual(["Export an object implementing PokieGame as the entry module's default export."]);
    });

    it("reports one error per invalid manifest field, and still surfaces the (invalid) manifest as game", async () => {
        const report = await validator.validate(path.join(fixturesRoot, "invalid-manifest-game"));

        expect(report.valid).toBe(false);
        expect(report.game).toEqual({id: "", name: "Invalid Manifest Game", version: ""});
        expect(report.errors.map((issue) => issue.code).sort()).toEqual(
            ["pokie-game-info-invalid-id", "pokie-game-info-invalid-version"].sort(),
        );
        expect(report.warnings).toEqual([]);
    });

    it("unwraps a double-nested default like loadPokieGame does", async () => {
        const report = await validator.validate(path.join(fixturesRoot, "nested-default-game"));

        expect(report.valid).toBe(true);
        expect(report.game).toEqual({id: "nested-default-game", name: "Nested Default Game", version: "1.0.0"});
    });

    it("warns when a generated local file: runtime dependency no longer resolves", async () => {
        const packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-moved-package-"));
        fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({
            name: "moved-game",
            version: "1.0.0",
            dependencies: {"@fromstan/pokie": "file:../../missing-checkout"},
            pokie: {entry: "./dist/index.js"},
        }));
        const stub = new PokieGamePackageValidator(
            () => Promise.resolve({candidate: {}, entryPath: path.join(packageRoot, "dist/index.js"), release: () => Promise.resolve()}),
            {validate: () => []},
        );
        try {
            const report = await stub.validate(packageRoot);
            expect(report.valid).toBe(true);
            expect(report.warnings).toContainEqual(expect.objectContaining({code: "pokie-package-local-runtime-dependency-missing"}));
            expect(report.suggestions.join(" ")).toContain("--portable");
        } finally {
            fs.rmSync(packageRoot, {recursive: true, force: true});
        }
    });
});

it("never hides owned snapshot cleanup failure behind a valid package contract", async () => {
    const release = jest.fn(() => Promise.reject(new Error("release failed")));
    const validator = new PokieGamePackageValidator(() => Promise.resolve({candidate: {}, entryPath: "/fixture/index.js", release}), {validate: () => []});
    const report = await validator.validate("/fixture");
    expect(report).toMatchObject({valid: false, errors: [expect.objectContaining({code: "pokie-package-release-failed"})]});
    expect(release).toHaveBeenCalledTimes(1);
});
