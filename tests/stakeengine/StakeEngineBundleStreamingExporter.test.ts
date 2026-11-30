import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import {
    OutcomeLibraryFolderWriter,
    StakeEngineBookLine,
    StakeEngineBundleStreamingExporter,
    StakeEngineIndex,
    StakeEngineInfo,
} from "@fromstan/pokie";
import {ensureAtomicDirectoryExchange} from "../testUtils/atomicDirectoryExchange.js";
import {buildStakeEngineTestLibrary, stakeEngineTestProvenance} from "./StakeEngineTestFixtures.js";

ensureAtomicDirectoryExchange();

describe("StakeEngineBundleStreamingExporter", () => {
    let tmpRoot: string;
    let libraryDir: string;
    let outDir: string;

    beforeEach(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-stakeengine-streaming-test-"));
        libraryDir = path.join(tmpRoot, "library");
        outDir = path.join(tmpRoot, "stake");
    });

    afterEach(() => {
        fs.rmSync(tmpRoot, {recursive: true, force: true});
    });

    it("exports a canonical outcome-library folder and carries provenance from RoundRecord.origin", async () => {
        const library = buildStakeEngineTestLibrary({libraryId: "stream-base", betMode: "base", stake: 1});
        const write = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(
            [{modeName: "base", libraryId: "stream-base", outcomes: library.outcomes}],
            libraryDir,
        );
        expect(write.issues.filter((issue) => issue.severity === "error")).toEqual([]);

        const result = await new StakeEngineBundleStreamingExporter<string>("1.3.0").exportToDirectory(
            [{modeName: "base", cost: 1, libraryDir, libraryModeName: "base"}],
            outDir,
        );

        expect(result.issues.filter((issue) => issue.severity === "error")).toEqual([]);
        expect(new Set(result.files)).toEqual(
            new Set(["lookup_base.csv", "books_base.jsonl.zst", "index.json", "pokie-info.json"]),
        );

        const index = JSON.parse(fs.readFileSync(path.join(outDir, "index.json"), "utf-8")) as StakeEngineIndex;
        expect(index).toEqual({modes: [{name: "base", cost: 1, events: "books_base.jsonl.zst", weights: "lookup_base.csv"}]});

        const info = JSON.parse(fs.readFileSync(path.join(outDir, "pokie-info.json"), "utf-8")) as StakeEngineInfo;
        expect(info.game).toEqual(stakeEngineTestProvenance.game);
        expect(info.modes).toHaveLength(1);
        expect(info.modes[0]).toMatchObject({name: "base", betMode: "base", stake: 1, cost: 1, outcomeCount: 3, libraryId: "stream-base"});
        expect(info.modes[0].libraryHash).toBe(write.index?.modes[0].libraryHash);

        const books = zlib
            .zstdDecompressSync(fs.readFileSync(path.join(outDir, "books_base.jsonl.zst")))
            .toString("utf-8")
            .split("\n")
            .filter((line) => line.length > 0)
            .map((line) => JSON.parse(line) as StakeEngineBookLine);
        expect(books).toHaveLength(3);
        expect(books.map((book) => book.id)).toEqual([0, 1, 2]);
        expect(books.map((book) => book.payoutMultiplier)).toEqual([0, 200, 500]);
    });
});
