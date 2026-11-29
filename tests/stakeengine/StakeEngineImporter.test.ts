import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import {
    RoundRecordValidator,
    StakeEngineExportModeInput,
    StakeEngineExporter,
    StakeEngineImporter,
    StakeEngineInfo,
    WeightedOutcomeLibrary,
} from "@fromstan/pokie";
import {buildSingleOutcomeStakeEngineLibrary, buildStakeEngineTestLibrary, stakeEngineTestProvenance} from "./StakeEngineTestFixtures.js";

function readBooksLines(filePath: string): {id: number; events: unknown[]; payoutMultiplier: number}[] {
    return zlib
        .zstdDecompressSync(fs.readFileSync(filePath))
        .toString("utf-8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line));
}

function writeBooksLines(filePath: string, lines: readonly unknown[]): void {
    const jsonl = lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
    fs.writeFileSync(filePath, zlib.zstdCompressSync(Buffer.from(jsonl, "utf-8")));
}

describe("StakeEngineImporter", () => {
    let tmpRoot: string;
    let outDir: string;
    let importedOutDir: string;

    beforeEach(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-stakeengine-import-test-"));
        outDir = path.join(tmpRoot, "out");
        importedOutDir = path.join(tmpRoot, "reexport");
    });

    afterEach(() => {
        fs.rmSync(tmpRoot, {recursive: true, force: true});
    });

    it("reconstructs everything that's lossless (ids/weights/payoutMultiplier/betMode/stake/provenance/libraryId), and re-exporting reproduces byte-identical Stake output", async () => {
        const baseLibrary = buildStakeEngineTestLibrary({libraryId: "base-lib", betMode: "base", stake: 1});
        const bonusLibrary = buildStakeEngineTestLibrary({libraryId: "bonus-lib", betMode: "freeGames", stake: 100});
        const modes: StakeEngineExportModeInput[] = [
            {modeName: "base", cost: 1, library: baseLibrary},
            {modeName: "bonus", cost: 100, library: bonusLibrary},
        ];

        const exporter = new StakeEngineExporter("1.3.0");
        await exporter.exportToDirectory(modes, outDir);

        const importer = new StakeEngineImporter();
        const importResult = await importer.importFromDirectory(outDir);

        expect(importResult.issues.some((issue) => issue.severity === "error")).toBe(false);
        expect(importResult.modes.length).toBe(2);

        const librariesByMode = new Map([
            ["base", baseLibrary],
            ["bonus", bonusLibrary],
        ]);

        for (const importedMode of importResult.modes) {
            const originalLibrary = librariesByMode.get(importedMode.modeName) as WeightedOutcomeLibrary<string>;
            const originalModeInput = modes.find((mode) => mode.modeName === importedMode.modeName) as StakeEngineExportModeInput;

            expect(importedMode.cost).toBe(originalModeInput.cost);
            expect(importedMode.library.libraryId).toBe(originalLibrary.libraryId);
            expect(importedMode.library.outcomes.length).toBe(originalLibrary.outcomes.length);

            importedMode.library.outcomes.forEach((importedOutcome, position) => {
                const originalOutcome = originalLibrary.outcomes[position];
                expect(importedOutcome.id).toBe(originalOutcome.id);
                expect(importedOutcome.weight).toBe(originalOutcome.weight);
                expect(importedOutcome.record.payoutMultiplier).toBe(originalOutcome.record.payoutMultiplier);
                expect(importedOutcome.record.totalWin).toBe(originalOutcome.record.totalWin);
                expect(importedOutcome.record.betMode).toBe(originalOutcome.record.betMode);
                expect(importedOutcome.record.stake).toBe(originalOutcome.record.stake);
                expect(importedOutcome.record.origin.game).toEqual(originalOutcome.record.origin.game);
                expect(importedOutcome.record.origin.configHash).toEqual(originalOutcome.record.origin.configHash);
                // provenance.pokieVersion is substituted with the manifest's own pokieVersion (the tool that ran
                // the export), not asserted equal to the original artifact's own recorded pokieVersion — see
                // docs/stake-engine-import.md's "lossy vs lossless" section.
                expect(importedOutcome.record.origin.pokieVersion).toBe(importResult.info?.pokieVersion);

                // roundId and wins are NOT expected to match — genuinely unrecoverable, disclosed substitutes.
                expect(importedOutcome.id).not.toBe(originalOutcome.record.roundId);
                expect(importedOutcome.record.roundId).not.toBe(originalOutcome.record.roundId);

                // But the reconstructed artifact is still a fully valid RoundRecord.
                expect(new RoundRecordValidator().validate(importedOutcome.record)).toEqual([]);
            });
        }

        // The real round-trip property: import, then re-export, reproduces byte-identical Stake output.
        const reExporter = new StakeEngineExporter("1.3.0");
        await reExporter.exportToDirectory(importResult.modes, importedOutDir);

        expect(fs.readFileSync(path.join(outDir, "index.json"), "utf-8")).toBe(fs.readFileSync(path.join(importedOutDir, "index.json"), "utf-8"));
        for (const modeName of ["base", "bonus"]) {
            expect(fs.readFileSync(path.join(outDir, `lookup_${modeName}.csv`), "utf-8")).toBe(
                fs.readFileSync(path.join(importedOutDir, `lookup_${modeName}.csv`), "utf-8"),
            );
            const originalBooks = zlib.zstdDecompressSync(fs.readFileSync(path.join(outDir, `books_${modeName}.jsonl.zst`))).toString("utf-8");
            const reExportedBooks = zlib.zstdDecompressSync(fs.readFileSync(path.join(importedOutDir, `books_${modeName}.jsonl.zst`))).toString("utf-8");
            expect(reExportedBooks).toBe(originalBooks);
        }

        // Re-export adds exact source-byte provenance. Other fields match except
        // "generatedAt" (a fresh timestamp) and each mode's "libraryHash" — the
        // reconstructed library legitimately hashes differently (roundId/wins/provenance.pokieVersion are
        // substituted, not reproduced) even though everything Stake actually cares about round-trips exactly.
        const originalManifest = JSON.parse(fs.readFileSync(path.join(outDir, "pokie-info.json"), "utf-8")) as StakeEngineInfo;
        const reExportedManifest = JSON.parse(fs.readFileSync(path.join(importedOutDir, "pokie-info.json"), "utf-8")) as StakeEngineInfo;
        const hashOf = (fileName: string) => `sha256:${crypto.createHash("sha256").update(fs.readFileSync(path.join(outDir, fileName))).digest("hex")}`;
        const expectedSourceProvenance = {
            indexHash: hashOf("index.json"),
            infoHash: hashOf("pokie-info.json"),
            modes: ["base", "bonus"].map(modeName => ({
                modeName,
                csvHash: hashOf(`lookup_${modeName}.csv`),
                booksHash: hashOf(`books_${modeName}.jsonl.zst`),
            })),
        };
        expect(originalManifest.sourceProvenance).toBeUndefined();
        expect(importResult.sourceProvenance).toEqual(expectedSourceProvenance);
        expect(importResult.modes.map(mode => mode.sourceProvenance)).toEqual([expectedSourceProvenance, expectedSourceProvenance]);
        const stripVolatileFields = (manifest: StakeEngineInfo) => ({
            ...manifest,
            generatedAt: undefined,
            modes: manifest.modes.map((mode) => ({...mode, libraryHash: undefined})),
        });
        expect(stripVolatileFields(reExportedManifest)).toEqual({
            ...stripVolatileFields(originalManifest),
            sourceProvenance: expectedSourceProvenance,
        });
    });

    it("retains generated-library semantics through the Stake import and re-export boundary", async () => {
        const library = buildStakeEngineTestLibrary({libraryId: "generated-lib", betMode: "base", stake: 1});
        const generator = {
            algorithm: "enumerate-reel-stops-v1",
            strategy: "capped-coverage" as const,
            totalOutcomeSpaceSize: "10000",
            sampledRawCount: "128",
            seed: "retained-seed",
            pokieVersion: "1.3.0",
            game: stakeEngineTestProvenance.game,
            configHash: "sha256:generated-config",
            maxExactOutcomeSpaceSize: "256",
            compatibilityPolicyVersion: "pc14",
            generatedAt: "2024-01-02T03:04:05.000Z",
        };
        const exporter = new StakeEngineExporter("1.3.0");
        await exporter.exportToDirectory([{modeName: "base", cost: 1, library, generator}], outDir);

        const imported = await new StakeEngineImporter().importFromDirectory(outDir);
        expect(imported.issues.some((issue) => issue.severity === "error")).toBe(false);
        expect(imported.modes).toEqual([expect.objectContaining({modeName: "base", generator})]);

        await exporter.exportToDirectory(imported.modes.map((mode) => ({...mode, sourceProvenance: imported.sourceProvenance})), importedOutDir);
        const reexported = JSON.parse(fs.readFileSync(path.join(importedOutDir, "pokie-info.json"), "utf-8")) as StakeEngineInfo;
        expect(reexported.modes).toEqual([expect.objectContaining({name: "base", generator})]);
        expect(reexported.sourceProvenance).toEqual(imported.sourceProvenance);
    });

    it("computes sourceProvenance as the exact SHA-256 of every raw file it read, before any parsing/decompression", async () => {
        const library = buildSingleOutcomeStakeEngineLibrary({libraryId: "provenance-lib", betMode: "base", stake: 1, totalWin: 5});
        const modes: StakeEngineExportModeInput[] = [{modeName: "base", cost: 1, library}];
        await new StakeEngineExporter("1.3.0").exportToDirectory(modes, outDir);

        const result = await new StakeEngineImporter().importFromDirectory(outDir);

        expect(result.issues.some((issue) => issue.severity === "error")).toBe(false);
        const hashOf = (filePath: string) => `sha256:${crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex")}`;

        expect(result.sourceProvenance?.indexHash).toBe(hashOf(path.join(outDir, "index.json")));
        expect(result.sourceProvenance?.infoHash).toBe(hashOf(path.join(outDir, "pokie-info.json")));
        expect(result.sourceProvenance?.modes).toEqual([
            {
                modeName: "base",
                csvHash: hashOf(path.join(outDir, "lookup_base.csv")),
                booksHash: hashOf(path.join(outDir, "books_base.jsonl.zst")),
            },
        ]);
    });

    it("round-trips a POKIE 0.1x payoutMultiplier at cost 1 (0.1x -> 10 Stake units and back)", async () => {
        const library = buildSingleOutcomeStakeEngineLibrary({libraryId: "tenth-lib", betMode: "base", stake: 1, totalWin: 0.1});
        const modes: StakeEngineExportModeInput[] = [{modeName: "base", cost: 1, library}];

        await new StakeEngineExporter("1.3.0").exportToDirectory(modes, outDir);
        const importResult = await new StakeEngineImporter().importFromDirectory(outDir);

        expect(importResult.issues.some((issue) => issue.severity === "error")).toBe(false);
        expect(importResult.modes[0].library.outcomes[0].record.payoutMultiplier).toBe(0.1);
    });

    it("round-trips a POKIE 1.2x payoutMultiplier at cost 100 (1.2x -> 12000 Stake units and back)", async () => {
        const library = buildSingleOutcomeStakeEngineLibrary({libraryId: "twelve-lib", betMode: "bonus", stake: 1, totalWin: 1.2});
        const modes: StakeEngineExportModeInput[] = [{modeName: "bonus", cost: 100, library}];

        await new StakeEngineExporter("1.3.0").exportToDirectory(modes, outDir);
        const importResult = await new StakeEngineImporter().importFromDirectory(outDir);

        expect(importResult.issues.some((issue) => issue.severity === "error")).toBe(false);
        expect(importResult.modes[0].library.outcomes[0].record.payoutMultiplier).toBe(1.2);
    });

    describe("tampered directories", () => {
        async function exportSingleOutcome(cost: number, totalWin: number): Promise<void> {
            const library = buildSingleOutcomeStakeEngineLibrary({libraryId: "tamper-lib", betMode: "base", stake: 1, totalWin});
            const modes: StakeEngineExportModeInput[] = [{modeName: "base", cost, library}];
            await new StakeEngineExporter("1.3.0").exportToDirectory(modes, outDir);
        }

        it("reports stakeengine-import-manifest-missing when pokie-info.json is removed", async () => {
            await exportSingleOutcome(1, 5);
            fs.rmSync(path.join(outDir, "pokie-info.json"));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-manifest-missing")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-csv-books-payout-multiplier-mismatch when the CSV is hand-edited to disagree with books", async () => {
            await exportSingleOutcome(1, 5);
            const csvPath = path.join(outDir, "lookup_base.csv");
            fs.writeFileSync(csvPath, fs.readFileSync(csvPath, "utf-8").replace(/,\d+$/m, ",999"));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-csv-books-payout-multiplier-mismatch")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-events-missing-reveal when a books line's reveal event is retyped", async () => {
            await exportSingleOutcome(1, 5);
            const booksPath = path.join(outDir, "books_base.jsonl.zst");
            const lines = readBooksLines(booksPath);
            (lines[0].events[0] as {type: string}).type = "notReveal";
            writeBooksLines(booksPath, lines);

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-events-missing-reveal")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-mode-missing-in-manifest when a mode in index.json is renamed", async () => {
            await exportSingleOutcome(1, 5);
            const indexPath = path.join(outDir, "index.json");
            // Renames "base" everywhere in index.json (name *and* its own events/weights filenames, consistently
            // with Stake's naming convention) — a real disk rename of the same two files would need to follow,
            // but doesn't here, which is exactly the point: index.json now names a mode pokie-info.json has
            // never heard of.
            fs.writeFileSync(indexPath, fs.readFileSync(indexPath, "utf-8").replace(/base/g, "renamed"));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-mode-missing-in-manifest")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-total-win-mismatch when a tampered finalWin disagrees with its steps", async () => {
            // Seven Stake units is a perfectly reversible 0.07x ratio at cost 1; the error is now the
            // tampered finalWin not matching the (still zero-win) step sum. This exercises the same
            // fail-closed tamper path without pretending a representable decimal is non-invertible.
            await exportSingleOutcome(1, 0);
            const booksPath = path.join(outDir, "books_base.jsonl.zst");
            const lines = readBooksLines(booksPath);
            const finalWin = lines[0].events[lines[0].events.length - 1] as {amount: number; payoutMultiplier: number};
            finalWin.amount = 7;
            finalWin.payoutMultiplier = 7;
            lines[0].payoutMultiplier = 7;
            writeBooksLines(booksPath, lines);
            const csvPath = path.join(outDir, "lookup_base.csv");
            fs.writeFileSync(csvPath, fs.readFileSync(csvPath, "utf-8").replace(/,\d+$/m, ",7"));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-total-win-mismatch")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-books-invalid-zstd when the books file is corrupted (not valid zstd)", async () => {
            await exportSingleOutcome(1, 5);
            const booksPath = path.join(outDir, "books_base.jsonl.zst");
            fs.writeFileSync(booksPath, Buffer.from("this is not a zstd frame at all"));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-books-invalid-zstd")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-books-invalid-json-line when a books line isn't valid JSON at all", async () => {
            await exportSingleOutcome(1, 5);
            const booksPath = path.join(outDir, "books_base.jsonl.zst");
            const jsonl = "{not valid json at all}\n";
            fs.writeFileSync(booksPath, zlib.zstdCompressSync(Buffer.from(jsonl, "utf-8")));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-books-invalid-json-line")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-mode-filename-unsafe when index.json's weights field is a path-traversal attempt, and never reads outside stakeDir", async () => {
            await exportSingleOutcome(1, 5);
            const outsideFile = path.join(path.dirname(outDir), "outside-secret.csv");
            fs.writeFileSync(outsideFile, "should never be read");
            const indexPath = path.join(outDir, "index.json");
            fs.writeFileSync(
                indexPath,
                fs.readFileSync(indexPath, "utf-8").replace('"lookup_base.csv"', JSON.stringify(`../${path.basename(outsideFile)}`)),
            );

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-mode-filename-unsafe")).toBe(true);
            expect(result.modes).toEqual([]);
            fs.rmSync(outsideFile, {force: true});
        });

        it("reports stakeengine-import-duplicate-csv-id when the lookup CSV has the same id twice", async () => {
            await exportSingleOutcome(1, 5);
            const csvPath = path.join(outDir, "lookup_base.csv");
            const originalRow = fs.readFileSync(csvPath, "utf-8").trim();
            fs.writeFileSync(csvPath, `${originalRow}\n${originalRow}\n`);

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-duplicate-csv-id")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-manifest-outcome-count-invalid when the manifest's outcomeCount is edited to zero", async () => {
            await exportSingleOutcome(1, 5);
            const manifestPath = path.join(outDir, "pokie-info.json");
            const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as StakeEngineInfo;
            fs.writeFileSync(manifestPath, JSON.stringify({...manifest, modes: [{...manifest.modes[0], outcomeCount: 0}]}));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-manifest-outcome-count-invalid")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-manifest-files-missing-entry when the manifest's own files list drops a current mode's file", async () => {
            await exportSingleOutcome(1, 5);
            const manifestPath = path.join(outDir, "pokie-info.json");
            const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as StakeEngineInfo;
            fs.writeFileSync(manifestPath, JSON.stringify({...manifest, files: manifest.files.filter((file) => file !== "books_base.jsonl.zst")}));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-manifest-files-missing-entry")).toBe(true);
            expect(result.modes).toEqual([]);
        });

        it("reports stakeengine-import-filename-reused when a second mode's own weights is retargeted at the first mode's own CSV", async () => {
            const baseLibrary = buildSingleOutcomeStakeEngineLibrary({libraryId: "tamper-lib-base", betMode: "base", stake: 1, totalWin: 5});
            const bonusLibrary = buildSingleOutcomeStakeEngineLibrary({libraryId: "tamper-lib-bonus", betMode: "base", stake: 1, totalWin: 5});
            const modes: StakeEngineExportModeInput[] = [
                {modeName: "base", cost: 1, library: baseLibrary},
                {modeName: "bonus", cost: 100, library: bonusLibrary},
            ];
            await new StakeEngineExporter("1.3.0").exportToDirectory(modes, outDir);

            const indexPath = path.join(outDir, "index.json");
            const index = JSON.parse(fs.readFileSync(indexPath, "utf-8")) as {modes: {name: string; weights: string}[]};
            index.modes = index.modes.map((mode) => (mode.name === "bonus" ? {...mode, weights: "lookup_base.csv"} : mode));
            fs.writeFileSync(indexPath, JSON.stringify(index));

            const result = await new StakeEngineImporter().importFromDirectory(outDir);

            expect(result.issues.some((issue) => issue.code === "stakeengine-import-filename-reused")).toBe(true);
            expect(result.modes).toEqual([]);
        });
    });

    it("computes sourceProvenance from the exact bytes read for parsing/building, never re-reading a file afterward", async () => {
        const library = buildSingleOutcomeStakeEngineLibrary({libraryId: "no-reread-lib", betMode: "base", stake: 1, totalWin: 5});
        const modes: StakeEngineExportModeInput[] = [{modeName: "base", cost: 1, library}];
        await new StakeEngineExporter("1.3.0").exportToDirectory(modes, outDir);

        const readCounts = new Map<string, number>();
        const countingReadFile = (filePath: string): Buffer => {
            const count = (readCounts.get(filePath) ?? 0) + 1;
            readCounts.set(filePath, count);
            if (count > 1) {
                throw new Error(`"${filePath}" was read more than once — StakeEngineImporter must never re-read a file it has already read.`);
            }
            return fs.readFileSync(filePath);
        };

        const importer = new StakeEngineImporter(undefined, undefined, countingReadFile);
        const result = await importer.importFromDirectory(outDir);

        expect(result.issues.some((issue) => issue.severity === "error")).toBe(false);
        expect(result.sourceProvenance).toBeDefined();
        expect(result.sourceProvenance?.indexHash).toBe(`sha256:${crypto.createHash("sha256").update(fs.readFileSync(path.join(outDir, "index.json"))).digest("hex")}`);
        for (const filePath of [path.join(outDir, "index.json"), path.join(outDir, "pokie-info.json"), path.join(outDir, "lookup_base.csv"), path.join(outDir, "books_base.jsonl.zst")]) {
            expect(readCounts.get(filePath)).toBe(1);
        }
    });
});
