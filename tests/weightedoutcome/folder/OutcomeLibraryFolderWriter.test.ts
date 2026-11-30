import {ensureAtomicDirectoryExchange} from "../../testUtils/atomicDirectoryExchange.js";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import {
    OutcomeLibraryFolderIndex,
    OutcomeLibraryFolderModeIndex,
    OutcomeLibraryFolderModeInput,
    OutcomeLibraryFolderWriteCancelledError,
    OutcomeLibraryFolderDestinationClaimedError,
    OutcomeLibraryFolderWriter,
    WeightedOutcomeLibraryAnalyzer,
    WeightedOutcomeInput,
    capturePublishDirectoryOwnership,
} from "@fromstan/pokie";
import {buildOutcomeLibraryFolderModeInput, buildOutcomeLibraryFolderTestLibrary} from "./OutcomeLibraryFolderTestFixtures.js";

function siblingLeftovers(outDir: string): string[] {
    const parentDir = path.dirname(outDir);
    const base = path.basename(outDir);
    return fs.readdirSync(parentDir).filter((name) => name !== base && name.startsWith(`${base}.`));
}

ensureAtomicDirectoryExchange();

describe("OutcomeLibraryFolderWriter", () => {
    let outDir: string;

    beforeEach(() => {
        outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-outcomelibrary-writer-test-"));
        fs.rmdirSync(outDir);
    });

    afterEach(() => {
        fs.rmSync(outDir, {recursive: true, force: true});
        for (const name of siblingLeftovers(outDir)) {
            fs.rmSync(path.join(path.dirname(outDir), name), {recursive: true, force: true});
        }
    });

    function modes(): OutcomeLibraryFolderModeInput[] {
        return [buildOutcomeLibraryFolderModeInput("base", "base-lib"), buildOutcomeLibraryFolderModeInput("bonus", "bonus-lib")];
    }

    // More than one native I/O batch.  Keeping this fixture here means the
    // cancellation tests exercise the production writer's actual synchronous
    // JSONL/index work, rather than a mock that happens to yield on its own.
    function manyOutcomes(count = 512): WeightedOutcomeInput[] {
        const seed = modes()[0].outcomes as WeightedOutcomeInput[];
        return Array.from({length: count}, (_, position) => ({
            id: String(position).padStart(4, "0"),
            weight: 1,
            record: {...seed[position % seed.length].record, roundId: `many-${position}`},
        }));
    }

    // A genuinely async source — forces a real await boundary between outcomes, the same way a caller streaming
    // from a database cursor or a network response would, rather than a plain array that happens to also satisfy
    // Iterable.
    async function *asyncOutcomes<T>(items: Iterable<T>): AsyncGenerator<T> {
        for (const item of items) {
            await new Promise((resolve) => {
                setTimeout(resolve, 0);
            });
            yield item;
        }
    }

    it("writes index.json, one index_<mode>.json, and one streaming outcomes_<mode>.jsonl per mode, consuming a genuinely async source", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        const base = buildOutcomeLibraryFolderModeInput("base", "base-lib");
        const bonus = buildOutcomeLibraryFolderModeInput("bonus", "bonus-lib");

        const result = await writer.writeToDirectory(
            [
                {...base, outcomes: asyncOutcomes(base.outcomes as WeightedOutcomeInput[])},
                {...bonus, outcomes: asyncOutcomes(bonus.outcomes as WeightedOutcomeInput[])},
            ],
            outDir,
        );

        expect(result.issues).toEqual([]);
        expect(new Set(result.files)).toEqual(
            new Set(["index.json", "index_base.json", "outcomes_base.jsonl", "index_bonus.json", "outcomes_bonus.jsonl"]),
        );
        expect(new Set(fs.readdirSync(outDir))).toEqual(new Set(result.files));

        const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "index.json"), "utf-8")) as OutcomeLibraryFolderIndex;
        expect(manifest.generatedBy).toBe("pokie outcomelibrary build");
        expect(manifest.pokieVersion).toBe("1.3.0");
        // The fixture's own outcomes were computed by pokieVersion "1.3.0" too, but this is a genuinely
        // different field from manifest.pokieVersion above (which pokie *tool* version built this bundle file)
        // — they only happen to share a value here because the fixture's provenance uses the same string.
        expect(manifest.recordPokieVersion).toBe("1.3.0");
        expect(manifest.modes.map((mode) => mode.modeName)).toEqual(["base", "bonus"]);
        expect(manifest.modes[0].outcomeCount).toBe(5);
        expect(manifest.modes[0].totalWeight).toBe(1000);
        expect(manifest.modes[0].analysis.totalWeight).toBe(1000);
        expect(manifest.files).toEqual(result.files);

        const index = JSON.parse(fs.readFileSync(path.join(outDir, "index_base.json"), "utf-8")) as OutcomeLibraryFolderModeIndex;
        expect(index.entries.map((entry) => entry.id)).toEqual(["0", "1", "2", "3", "4"]);
        expect(index.entries.map((entry) => entry.weight)).toEqual([500, 300, 150, 40, 10]);
        expect(index.libraryHash).toBe(manifest.modes[0].libraryHash);

        const outcomesBuffer = fs.readFileSync(path.join(outDir, "outcomes_base.jsonl"));
        expect(index.entries.length).toBe(5);
        for (const entry of index.entries) {
            const lineBuffer = outcomesBuffer.subarray(entry.byteOffset, entry.byteOffset + entry.byteLength);
            expect(outcomesBuffer[entry.byteOffset + entry.byteLength]).toBe("\n".charCodeAt(0));
            const parsedLine = JSON.parse(lineBuffer.toString("utf-8")) as {id: string; weight: number};
            expect(parsedLine.id).toBe(entry.id);
            expect(parsedLine.weight).toBe(entry.weight);
            expect(entry.recordHash).toBe(`sha256:${crypto.createHash("sha256").update(lineBuffer).digest("hex")}`);
        }
    });

    it("optionally sorts in-memory outcome arrays into canonical id order before writing", async () => {
        const base = buildOutcomeLibraryFolderModeInput("base", "base-lib");
        const reversed = [...(base.outcomes as WeightedOutcomeInput[])].reverse();

        const result = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(
            [{...base, outcomes: reversed}],
            outDir,
            {sortOutcomesByCanonicalId: true},
        );

        expect(result.issues).toEqual([]);
        const index = JSON.parse(fs.readFileSync(path.join(outDir, "index_base.json"), "utf-8")) as OutcomeLibraryFolderModeIndex;
        expect(index.entries.map((entry) => entry.id)).toEqual(["0", "1", "2", "3", "4"]);
    });

    it("refuses to pretend it can sort a streaming outcome iterable", async () => {
        const base = buildOutcomeLibraryFolderModeInput("base", "base-lib");
        const result = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(
            [{...base, outcomes: asyncOutcomes(base.outcomes as WeightedOutcomeInput[])}],
            outDir,
            {sortOutcomesByCanonicalId: true},
        );

        expect(result.files).toEqual([]);
        expect(result.issues).toContainEqual(expect.objectContaining({code: "outcome-library-folder-write-sort-requires-array", severity: "error"}));
    });

    it("reports one forward-only writer lifecycle for every mode with stage-local progress", async () => {
        const stages: string[] = [];
        const progress: {message: string; completed: bigint; total?: bigint; unit?: string}[] = [];

        await expect(new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(modes(), outDir, {
            onLifecycleStage: (stage) => stages.push(stage),
            onProgress: (entry) => progress.push(entry),
        })).resolves.toMatchObject({issues: []});

        expect(stages).toEqual(["writing", "analyzing", "building-index", "validation", "publication"]);
        expect(progress).toEqual(expect.arrayContaining([
            expect.objectContaining({message: expect.stringMatching(/^Analyzing Outcome mode base/), unit: "outcome records", total: BigInt(5)}),
            expect.objectContaining({message: "Building Outcome Library index", unit: "bytes"}),
            expect.objectContaining({message: "Publishing Outcome file index.json", unit: "bundle files", total: BigInt(5)}),
        ]));
        for (const entry of progress.filter((item) => item.total !== undefined)) {
            expect(entry.completed <= entry.total!).toBe(true);
        }
    });

    it("replays compact staged analysis inputs with the canonical analyzer's exact result and publishes no staging files", async () => {
        const mode = buildOutcomeLibraryFolderModeInput("base", "base-lib");
        const result = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory([mode], outDir);

        expect(result.issues).toEqual([]);
        const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "index.json"), "utf-8")) as OutcomeLibraryFolderIndex;
        expect(manifest.modes[0].analysis).toEqual(new WeightedOutcomeLibraryAnalyzer().analyze(buildOutcomeLibraryFolderTestLibrary("base-lib")));
        expect(fs.readdirSync(outDir).some((name) => name.startsWith(".analysis_") || name.startsWith(".entries_"))).toBe(false);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("honors cancellation during the cooperative analysis scan without replacing an existing destination", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory([modes()[0]], outDir);
        const preservedManifest = fs.readFileSync(path.join(outDir, "index.json"));
        const controller = new AbortController();
        let timerRan = false;

        await expect(writer.writeToDirectory([{...modes()[0], outcomes: manyOutcomes()}], outDir, {
            signal: controller.signal,
            onLifecycleStage: (stage) => {
                if (stage === "analyzing") {
                    setImmediate(() => {
                        timerRan = true;
                        controller.abort();
                    });
                }
            },
        })).rejects.toThrow(OutcomeLibraryFolderWriteCancelledError);

        expect(timerRan).toBe(true);
        expect(fs.readFileSync(path.join(outDir, "index.json"))).toEqual(preservedManifest);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("cancels during writing without replacing an existing destination or leaving staging output", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory([modes()[0]], outDir);
        const preservedManifest = fs.readFileSync(path.join(outDir, "index.json"));
        const controller = new AbortController();
        let timerRan = false;
        setImmediate(() => {
            timerRan = true;
            controller.abort();
        });

        await expect(writer.writeToDirectory([{...modes()[0], outcomes: manyOutcomes()}], outDir, {
            signal: controller.signal,
        })).rejects.toThrow(OutcomeLibraryFolderWriteCancelledError);

        expect(timerRan).toBe(true);
        expect(fs.readFileSync(path.join(outDir, "index.json"))).toEqual(preservedManifest);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("cancels while copying the native index without replacing an existing destination or leaving staging output", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory([modes()[0]], outDir);
        const preservedManifest = fs.readFileSync(path.join(outDir, "index.json"));
        const controller = new AbortController();
        let timerRan = false;

        await expect(writer.writeToDirectory([{...modes()[0], outcomes: manyOutcomes()}], outDir, {
            signal: controller.signal,
            onLifecycleStage: (stage) => {
                if (stage === "building-index") {
                    setImmediate(() => {
                        timerRan = true;
                        controller.abort();
                    });
                }
            },
        })).rejects.toThrow(OutcomeLibraryFolderWriteCancelledError);

        expect(timerRan).toBe(true);
        expect(fs.readFileSync(path.join(outDir, "index.json"))).toEqual(preservedManifest);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("rejects a delayed retained-mode publication when another real writer added a sibling mode after its read revision", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        const initialBase = buildOutcomeLibraryFolderModeInput("base", "base-lib");
        await writer.writeToDirectory([initialBase], outDir);
        const ownershipAtRead = capturePublishDirectoryOwnership(outDir);

        let releaseDelayedStream: (() => void) | undefined;
        const delayed = new Promise<void>((resolve) => {
            releaseDelayedStream = resolve;
        });
        let firstOutcomeObserved: (() => void) | undefined;
        const firstOutcome = new Promise<void>((resolve) => {
            firstOutcomeObserved = resolve;
        });
        async function *delayedOutcomes(items: Iterable<WeightedOutcomeInput>): AsyncGenerator<WeightedOutcomeInput> {
            let position = 0;
            for (const item of items) {
                yield item;
                position++;
                if (position === 1) {
                    firstOutcomeObserved?.();
                    await delayed;
                }
            }
        }
        const regeneratedBase = buildOutcomeLibraryFolderModeInput("base", "base-lib-regenerated");
        const staleWriter = writer.writeToDirectory(
            [{...regeneratedBase, outcomes: delayedOutcomes(regeneratedBase.outcomes as WeightedOutcomeInput[])}],
            outDir,
            {expectedDestinationOwnership: ownershipAtRead},
        );
        await firstOutcome;

        const ante = buildOutcomeLibraryFolderModeInput("ante", "ante-lib");
        await writer.writeToDirectory([buildOutcomeLibraryFolderModeInput("base", "base-lib"), ante], outDir);
        releaseDelayedStream?.();

        await expect(staleWriter).rejects.toBeInstanceOf(OutcomeLibraryFolderDestinationClaimedError);
        const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "index.json"), "utf8")) as OutcomeLibraryFolderIndex;
        expect(manifest.modes.map((mode) => mode.modeName)).toEqual(["base", "ante"]);
    });

    it("publishes portable supplemental files alongside the canonical bundle files", async () => {
        const result = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(modes(), outDir, {
            supplementalFiles: [{fileName: "config.json", contents: "{\"modes\": []}\n"}],
        });

        expect(result.issues).toEqual([]);
        expect(result.files).toContain("config.json");
        expect(fs.readFileSync(path.join(outDir, "config.json"), "utf-8")).toBe("{\"modes\": []}\n");
    });

    it("rejects empty, external, and symlinked directories before direct bundle staging", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        fs.mkdirSync(outDir);
        await expect(writer.writeToDirectory(modes(), outDir)).rejects.toThrow(/was not generated by "pokie outcomelibrary build"/);
        expect(fs.readdirSync(outDir)).toEqual([]);
        expect(siblingLeftovers(outDir)).toEqual([]);

        fs.rmSync(outDir, {recursive: true, force: true});
        fs.mkdirSync(outDir);
        fs.writeFileSync(path.join(outDir, "caller-owned.txt"), "untouched");
        await expect(writer.writeToDirectory(modes(), outDir)).rejects.toThrow(/was not generated by "pokie outcomelibrary build"/);
        expect(fs.readFileSync(path.join(outDir, "caller-owned.txt"), "utf-8")).toBe("untouched");

        const externalDir = `${outDir}-external`;
        fs.mkdirSync(externalDir);
        fs.rmSync(outDir, {recursive: true, force: true});
        fs.symlinkSync(externalDir, outDir, "dir");
        await expect(writer.writeToDirectory(modes(), outDir)).rejects.toThrow(/symbolic link/i);
        expect(fs.readdirSync(externalDir)).toEqual([]);
        fs.unlinkSync(outDir);
        fs.rmSync(externalDir, {recursive: true, force: true});
    });

    it.each([".", "..", "nested/config.json", "nested\\config.json"])(
        "rejects unsafe supplemental filename %j without creating or changing a destination",
        async (fileName) => {
            const result = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(modes(), outDir, {
                supplementalFiles: [{fileName, contents: "ignored"}],
            });

            expect(result.files).toEqual([]);
            expect(result.issues).toEqual(
                expect.arrayContaining([expect.objectContaining({code: "outcome-library-folder-write-supplemental-file-invalid", severity: "error"})]),
            );
            expect(fs.existsSync(outDir)).toBe(false);
            expect(siblingLeftovers(outDir)).toEqual([]);

            fs.mkdirSync(outDir);
            const sentinelPath = path.join(outDir, "existing.txt");
            fs.writeFileSync(sentinelPath, "unchanged");
            const existingResult = await new OutcomeLibraryFolderWriter("1.3.0").writeToDirectory(modes(), outDir, {
                supplementalFiles: [{fileName, contents: "ignored"}],
            });

            expect(existingResult.issues).toEqual(
                expect.arrayContaining([expect.objectContaining({code: "outcome-library-folder-write-supplemental-file-invalid", severity: "error"})]),
            );
            expect(fs.readFileSync(sentinelPath, "utf-8")).toBe("unchanged");
            expect(fs.readdirSync(outDir)).toEqual(["existing.txt"]);
            expect(siblingLeftovers(outDir)).toEqual([]);
        },
    );

    it("reports outcome-library-folder-write-outcomes-not-sorted / -duplicate-outcome-id for a source that doesn't arrive in canonical order", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        const outOfOrder = buildOutcomeLibraryFolderModeInput("base", "lib");

        const result = await writer.writeToDirectory(
            [{...outOfOrder, outcomes: [outOfOrder.outcomes[1], outOfOrder.outcomes[0], outOfOrder.outcomes[0]]}],
            outDir,
        );

        expect(result.issues.map((issue) => issue.code)).toEqual(
            expect.arrayContaining(["outcome-library-folder-write-outcomes-not-sorted", "outcome-library-folder-write-duplicate-outcome-id"]),
        );
        expect(fs.existsSync(outDir)).toBe(false);
    });

    it("reports outcome-library-folder-write-weight-invalid for a non-positive-safe-integer weight", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        const mode = buildOutcomeLibraryFolderModeInput("base", "lib");
        const outcomes = mode.outcomes as WeightedOutcomeInput[];

        const result = await writer.writeToDirectory([{...mode, outcomes: [{...outcomes[0], weight: 1.5}, ...outcomes.slice(1)]}], outDir);

        expect(result.issues.some((issue) => issue.code === "outcome-library-folder-write-weight-invalid")).toBe(true);
        expect(fs.existsSync(outDir)).toBe(false);
    });

    it("reports outcome-library-folder-write-total-weight-overflow for individually-valid weights whose sum overflows a safe integer", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        const mode = buildOutcomeLibraryFolderModeInput("base", "lib");
        const outcomes = mode.outcomes as WeightedOutcomeInput[];
        const hugeWeight = Number.MAX_SAFE_INTEGER;

        const result = await writer.writeToDirectory(
            [{...mode, outcomes: [{...outcomes[0], weight: hugeWeight}, {...outcomes[1], weight: hugeWeight}, ...outcomes.slice(2)]}],
            outDir,
        );

        expect(result.issues.some((issue) => issue.code === "outcome-library-folder-write-total-weight-overflow")).toBe(true);
        expect(fs.existsSync(outDir)).toBe(false);
    });

    it("reports outcome-library-folder-duplicate-mode-name / -mode-name-case-collision and writes nothing", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        const duplicate = [buildOutcomeLibraryFolderModeInput("base", "a"), buildOutcomeLibraryFolderModeInput("base", "b")];
        const caseCollision = [buildOutcomeLibraryFolderModeInput("base", "a"), {...buildOutcomeLibraryFolderModeInput("bonus", "b"), modeName: "BASE"}];

        const duplicateResult = await writer.writeToDirectory(duplicate, outDir);
        expect(duplicateResult.issues.some((issue) => issue.code === "outcome-library-folder-duplicate-mode-name")).toBe(true);
        expect(duplicateResult.index).toBeUndefined();
        expect(fs.existsSync(outDir)).toBe(false);

        const caseResult = await writer.writeToDirectory(caseCollision, outDir);
        expect(caseResult.issues.some((issue) => issue.code === "outcome-library-folder-mode-name-case-collision")).toBe(true);
        expect(fs.existsSync(outDir)).toBe(false);
    });

    it("leaves no temp/stale/staging sibling directories behind after a successful write or re-write", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");

        await writer.writeToDirectory([modes()[0]], outDir);
        expect(siblingLeftovers(outDir)).toEqual([]);

        await writer.writeToDirectory(modes(), outDir);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("honors cancellation from the final temporary-publish callback without replacing an existing output", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory([modes()[0]], outDir);
        const preservedManifest = fs.readFileSync(path.join(outDir, "index.json"));
        const controller = new AbortController();

        await expect(
            writer.writeToDirectory([modes()[0]], outDir, {
                signal: controller.signal,
                onProgress: (progress) => {
                    if (progress.message === "Publishing Outcome file index.json") controller.abort();
                },
            }),
        ).rejects.toThrow(OutcomeLibraryFolderWriteCancelledError);

        expect(fs.readFileSync(path.join(outDir, "index.json"))).toEqual(preservedManifest);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("awaits a late destination assertion before publishing, preserves its caller-owned directory, and permits a clean retry", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        let assertionReached = false;

        await expect(writer.writeToDirectory([modes()[0]], outDir, {
            assertDestinationAvailable: async () => {
                await new Promise<void>((resolve) => {
                    setImmediate(resolve);
                });
                assertionReached = true;
                fs.mkdirSync(outDir);
                fs.writeFileSync(path.join(outDir, "caller-owned.txt"), "untouched");
                throw new Error("destination claimed during staging");
            },
        })).rejects.toThrow("destination claimed during staging");

        expect(assertionReached).toBe(true);
        expect(fs.readFileSync(path.join(outDir, "caller-owned.txt"), "utf-8")).toBe("untouched");
        expect(siblingLeftovers(outDir)).toEqual([]);

        fs.rmSync(outDir, {recursive: true, force: true});
        await expect(writer.writeToDirectory([modes()[0]], outDir)).resolves.toMatchObject({outDir, issues: []});
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("keeps a destination claimed after the final policy while the atomic publisher constructs its temp directory", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        let finalPolicySucceeded = false;
        let claimedDuringPublish = false;

        await expect(writer.writeToDirectory([modes()[0]], outDir, {
            assertDestinationAvailable: async () => {
                await Promise.resolve();
                finalPolicySucceeded = true;
            },
            onProgress: () => {
                if (!claimedDuringPublish) {
                    // The writer has already exclusively reserved its empty
                    // holder.  Model an outside process replacing that holder
                    // while publishDirectoryAtomically is filling tempDir.
                    claimedDuringPublish = true;
                    fs.rmSync(outDir, {recursive: true, force: true});
                    fs.mkdirSync(outDir);
                    fs.writeFileSync(path.join(outDir, "caller-owned.txt"), "untouched");
                }
            },
        })).rejects.toThrow(/claimed while publication was being prepared/i);

        expect(finalPolicySucceeded).toBe(true);
        expect(claimedDuringPublish).toBe(true);
        expect(fs.readFileSync(path.join(outDir, "caller-owned.txt"), "utf-8")).toBe("untouched");
        expect(siblingLeftovers(outDir)).toEqual([]);

        fs.rmSync(outDir, {recursive: true, force: true});
        await expect(writer.writeToDirectory([modes()[0]], outDir)).resolves.toMatchObject({outDir, issues: []});
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("removes a mode's index/outcomes files when a re-write no longer includes that mode", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory(modes(), outDir);
        expect(fs.existsSync(path.join(outDir, "outcomes_bonus.jsonl"))).toBe(true);

        const result = await writer.writeToDirectory([modes()[0]], outDir);

        expect(result.issues).toEqual([]);
        expect(fs.existsSync(path.join(outDir, "outcomes_bonus.jsonl"))).toBe(false);
        expect(fs.existsSync(path.join(outDir, "index_bonus.json"))).toBe(false);
    });

    it("preserves the whole existing directory, byte for byte, when a write fails partway through a re-write", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory(modes(), outDir);
        const filesBefore = fs.readdirSync(outDir).sort();
        const manifestBefore = fs.readFileSync(path.join(outDir, "index.json"), "utf-8");

        let callCount = 0;
        const failingWriteFile = (filePath: string, contents: string): void => {
            callCount++;
            if (callCount === 2) {
                throw new Error("simulated disk failure");
            }
            fs.writeFileSync(filePath, contents, "utf-8");
        };
        const failingWriter = new OutcomeLibraryFolderWriter("1.3.0", undefined, undefined, failingWriteFile);

        await expect(failingWriter.writeToDirectory(modes(), outDir)).rejects.toThrow("simulated disk failure");

        expect(fs.readdirSync(outDir).sort()).toEqual(filesBefore);
        expect(fs.readFileSync(path.join(outDir, "index.json"), "utf-8")).toBe(manifestBefore);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("restores the old outDir byte-for-byte when the publish rename fails after the old directory was moved aside", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory(modes(), outDir);
        const filesBefore = fs.readdirSync(outDir).sort();

        // For a single-mode re-write, writeFilesIntoTempDir renames exactly 3 staged files (index_base.json,
        // outcomes_base.jsonl, index.json) into publishDirectoryAtomically's own temp dir *before* that
        // helper's own atomic swap even begins — so the swap's own two renames (outDir -> stale, temp -> outDir)
        // are calls #4 and #5, not #1 and #2. Failing call #5 (the actual publish) exercises the "restore the
        // old directory" path; the restore itself is call #6.
        let renameCallCount = 0;
        const failingRenameDirectory = (from: string, to: string): void => {
            renameCallCount++;
            if (renameCallCount === 5) {
                throw new Error("simulated publish failure");
            }
            fs.renameSync(from, to);
        };
        const failingWriter = new OutcomeLibraryFolderWriter("1.3.0", undefined, undefined, undefined, failingRenameDirectory);

        await expect(failingWriter.writeToDirectory([modes()[0]], outDir)).rejects.toThrow("simulated publish failure");

        // The final two calls are the private staging probe, rather than a
        // reversible sequence of live-directory renames.
        expect(renameCallCount).toBe(5);
        expect(fs.readdirSync(outDir).sort()).toEqual(filesBefore);
        expect(siblingLeftovers(outDir)).toEqual([]);
    });

    it("reports superseded-output cleanup failure without failing a successful publish", async () => {
        const writer = new OutcomeLibraryFolderWriter("1.3.0");
        await writer.writeToDirectory(modes(), outDir);

        const failingRemoveDirectory = (): void => {
            throw new Error("simulated cleanup failure");
        };
        const failingWriter = new OutcomeLibraryFolderWriter("1.3.0", undefined, undefined, undefined, undefined, failingRemoveDirectory);

        const result = await failingWriter.writeToDirectory([modes()[0]], outDir);

        expect(result.issues.some((issue) => issue.code === "outcome-library-folder-write-stale-cleanup-failed" && issue.severity === "warning")).toBe(true);
        expect(fs.existsSync(path.join(outDir, "outcomes_bonus.jsonl"))).toBe(false);
    });
});
