import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import {
    OutcomeLibraryFolderWriter,
    StakeEngineBookLine,
    StakeEngineBundleStreamingExporter,
    StakeEngineExporter,
} from "@fromstan/pokie";
import {ensureAtomicDirectoryExchange} from "../testUtils/atomicDirectoryExchange.js";
import {buildStakeEngineTestLibrary} from "./StakeEngineTestFixtures.js";

ensureAtomicDirectoryExchange();

type BookLineWithExtras = StakeEngineBookLine & {
    readonly criteria?: string;
    readonly state?: readonly {readonly type: string; readonly amount?: number}[];
};

function readBooks(filePath: string): BookLineWithExtras[] {
    return zlib
        .zstdDecompressSync(fs.readFileSync(filePath))
        .toString("utf-8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as BookLineWithExtras);
}

describe("Stake Engine game-specific book-line extras", () => {
    let tmpRoot: string;
    let outDir: string;

    beforeEach(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-stakeengine-extras-test-"));
        outDir = path.join(tmpRoot, "stake");
    });

    afterEach(() => {
        fs.rmSync(tmpRoot, {recursive: true, force: true});
    });

    it("merges in-memory exporter extras at the top level without changing the required fields", async () => {
        const library = buildStakeEngineTestLibrary({libraryId: "extras-base", betMode: "base", stake: 1});
        const exporter = new StakeEngineExporter<string>("1.3.0");
        exporter.withBookLineExtrasProjector({
            project: (record) => ({
                criteria: "basegame",
                state: [{type: "finalWin", amount: record.totalWin}],
            }),
        });

        const result = await exporter.exportToDirectory([{modeName: "base", cost: 1, library}], outDir);

        expect(result.issues.filter((issue) => issue.severity === "error")).toEqual([]);
        const books = readBooks(path.join(outDir, "books_base.jsonl.zst"));
        expect(books).toHaveLength(3);
        expect(books.every((book) => book.criteria === "basegame")).toBe(true);
        expect(books.map((book) => book.state?.[0]?.amount)).toEqual([0, 2, 5]);
        // Required schema remains exact.
        expect(books.map((book) => book.payoutMultiplier)).toEqual([0, 200, 500]);
        expect(books.map((book) => book.id)).toEqual([0, 1, 2]);
    });

    it("blocks the whole export when extras try to shadow a reserved Stake key", async () => {
        const library = buildStakeEngineTestLibrary({libraryId: "extras-reserved", betMode: "base", stake: 1});
        const exporter = new StakeEngineExporter<string>("1.3.0");
        exporter.withBookLineExtrasProjector({project: () => ({id: 999})});

        const result = await exporter.exportToDirectory([{modeName: "base", cost: 1, library}], outDir);

        expect(result.issues).toContainEqual(expect.objectContaining({code: "stakeengine-outcome-book-extras-reserved-key", severity: "error"}));
        expect(result.files).toEqual([]);
        expect(fs.existsSync(outDir)).toBe(false);
    });

    it("blocks the whole export when extras are not canonical-JSON-safe", async () => {
        const library = buildStakeEngineTestLibrary({libraryId: "extras-json", betMode: "base", stake: 1});
        const exporter = new StakeEngineExporter<string>("1.3.0");
        exporter.withBookLineExtrasProjector({project: () => ({bad: Number.NaN})});

        const result = await exporter.exportToDirectory([{modeName: "base", cost: 1, library}], outDir);

        expect(result.issues).toContainEqual(expect.objectContaining({code: "stakeengine-outcome-book-extras-not-json-safe", severity: "error"}));
        expect(result.files).toEqual([]);
    });

    it("streams folder-backed outcomes with the same extras", async () => {
        const library = buildStakeEngineTestLibrary({libraryId: "extras-stream", betMode: "base", stake: 1});
        const libraryDir = path.join(tmpRoot, "library");
        const write = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(
            [{modeName: "base", libraryId: "extras-stream", outcomes: library.outcomes}],
            libraryDir,
        );
        expect(write.issues.filter((issue) => issue.severity === "error")).toEqual([]);

        const exporter = new StakeEngineBundleStreamingExporter<string>("1.3.0");
        exporter.withBookLineExtrasProjector({
            project: (record) => ({criteria: "basegame", state: [{type: "finalWin", amount: record.totalWin}]}),
        });
        const result = await exporter.exportToDirectory([{modeName: "base", cost: 1, libraryDir, libraryModeName: "base"}], outDir);

        expect(result.issues.filter((issue) => issue.severity === "error")).toEqual([]);
        const books = readBooks(path.join(outDir, "books_base.jsonl.zst"));
        expect(books).toHaveLength(3);
        expect(books.every((book) => book.criteria === "basegame")).toBe(true);
        expect(books.map((book) => book.state?.[0]?.amount)).toEqual([0, 2, 5]);
        expect(books.map((book) => book.payoutMultiplier)).toEqual([0, 200, 500]);
    });
});
