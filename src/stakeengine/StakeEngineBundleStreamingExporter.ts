import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import {InvalidJsonValueError} from "../json/InvalidJsonValueError.js";
import {toCanonicalJson} from "../json/toCanonicalJson.js";
import type {ValidationIssue} from "../validation/ValidationIssue.js";
import {OutcomeLibraryFolderReader} from "../weightedoutcome/folder/OutcomeLibraryFolderReader.js";
import type {OutcomeLibraryFolderReading} from "../weightedoutcome/folder/OutcomeLibraryFolderReading.js";
import {assertSafeToReplaceStakeEngineExportDirectory} from "./internal/assertSafeToReplaceStakeEngineExportDirectory.js";
import {convertRatioToStakeUnits} from "./internal/convertRatioToStakeUnits.js";
import {parseStakeEngineOutcomeId} from "./internal/parseStakeEngineOutcomeId.js";
import {capturePublishDirectoryOwnership, preflightAtomicDirectoryPublication, publishDirectoryAtomically, removePublishedDirectoryIfOwned, withPublishedDirectoryOwnership} from "./internal/publishDirectoryAtomically.js";
import type {StakeEngineBookLine} from "./StakeEngineBookLine.js";
import type {StakeEngineBookLineExtras, StakeEngineBookLineExtrasProjecting} from "./StakeEngineBookLineExtrasProjecting.js";
import {resolveStakeEngineBookLineExtras} from "./internal/resolveStakeEngineBookLineExtras.js";
import type {StakeEngineBundleModeInput} from "./StakeEngineBundleModeInput.js";
import type {StakeEngineEvent} from "./StakeEngineEvent.js";
import {StakeEngineExportCancelledError, type StakeEngineExportOptions} from "./StakeEngineExporting.js";
import type {StakeEngineExportResult} from "./StakeEngineExportResult.js";
import type {StakeEngineIndex} from "./StakeEngineIndex.js";
import {STAKE_ENGINE_INFO_SCHEMA_VERSION, type StakeEngineInfo, type StakeEngineInfoModeEntry} from "./StakeEngineInfo.js";
import type {StakeEngineBundleStreamingExporting} from "./StakeEngineBundleStreamingExporting.js";
import {StakeEngineRoundEventsProjector} from "./StakeEngineRoundEventsProjector.js";
import type {StakeEngineRoundEventsProjecting} from "./StakeEngineRoundEventsProjecting.js";

const GENERATED_BY = "pokie stakeengine export";

// The public package root also exports client-facing game-model code, while this exporter is only
// used by the Node CLI/runtime. These small event promises deliberately replace imports from
// `events` and `stream/promises`, so a browser bundler inspecting the root barrel never resolves
// Node-only stream modules for an exporter the browser does not use.
function assertNotCancelled(options: StakeEngineExportOptions | undefined): void {
    if (options?.signal?.aborted) throw new StakeEngineExportCancelledError();
}

function waitForStreamEvent(stream: NodeJS.EventEmitter, eventName: string, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const onEvent = (): void => {
            cleanup();
            resolve();
        };
        const onError = (error: Error): void => {
            cleanup();
            reject(error);
        };
        const onAbort = (): void => {
            cleanup();
            reject(new StakeEngineExportCancelledError());
        };
        const onClose = (): void => {
            cleanup();
            reject(new Error("Books compression stream closed before draining."));
        };
        const cleanup = (): void => {
            stream.removeListener(eventName, onEvent);
            stream.removeListener("error", onError);
            stream.removeListener("close", onClose);
            signal?.removeEventListener("abort", onAbort);
        };

        stream.once(eventName, onEvent);
        stream.once("error", onError);
        stream.once("close", onClose);
        signal?.addEventListener("abort", onAbort, {once: true});
        if (signal?.aborted) onAbort();
    });
}

function waitForWritableStreamFinish(stream: NodeJS.EventEmitter, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const onFinish = (): void => {
            cleanup();
            resolve();
        };
        const onClose = (): void => {
            cleanup();
            reject(signal?.aborted ? new StakeEngineExportCancelledError() : new Error("Books output stream closed before it finished writing."));
        };
        const onError = (error: Error): void => {
            cleanup();
            reject(error);
        };
        const cleanup = (): void => {
            stream.removeListener("finish", onFinish);
            stream.removeListener("close", onClose);
            stream.removeListener("error", onError);
        };

        stream.once("finish", onFinish);
        stream.once("close", onClose);
        stream.once("error", onError);
    });
}

type ModeProvenanceKey = {
    readonly gameId: unknown;
    readonly gameVersion: unknown;
    readonly configHash: unknown;
    readonly pokieVersion: unknown;
};

type BuiltMode = {
    readonly infoEntry: StakeEngineInfoModeEntry;
    readonly provenance: {readonly game: StakeEngineInfo["game"]; readonly configHash?: string; readonly pokieVersion: string};
};

// Exports one or more Stake modes directly from a canonical outcome-library bundle (see
// docs/outcome-library-folder.md), streaming each mode's outcomes straight from the bundle's own
// iterateModeOutcomes into Stake's CSV/books.jsonl.zst output — never materializing a WeightedOutcomeLibrary
// (readLibrary() is never called), and never buffering a whole mode's CSV/books content in memory the way
// StakeEngineExporter's own array-based buildMode does (the books file is streamed through Node's native
// zstd Transform stream, zlib.createZstdCompress, one book line at a time). A mode's libraryHash/libraryId/
// outcomeCount are read directly from the bundle's own small index — already computed when the bundle was
// built, never recomputed here (the same "no second calculation path" discipline as everywhere else in this
// codebase).
//
// Deliberately a separate class from StakeEngineExporter, not a variant grafted onto it: StakeEngineExporter's
// own array-based "every mode's library fully in memory" contract and its atomic-publish internals are already
// stabilized across several prior passes, and this class exists specifically to support a genuinely different
// input shape (a bundle reference, not a WeightedOutcomeLibrary) without touching that file. It still produces
// byte-for-byte the same Stake output shape (index.json, lookup_<mode>.csv, books_<mode>.jsonl.zst, pokie-
// index.json) and reuses the same shared internals (assertSafeToReplaceStakeEngineExportDirectory,
// publishDirectoryAtomically, convertRatioToStakeUnits, parseStakeEngineOutcomeId, StakeEngineRoundEventsProjector)
// so the two exporters can never silently disagree about what "the same mode, exported" looks like.
//
// Atomicity mirrors OutcomeLibraryFolderWriter's own approach for the same reason: publishDirectoryAtomically's
// writeFilesIntoTempDir callback must be synchronous, but streaming a mode's outcomes is inherently async, so
// this class writes into its own staging directory first, then publishes by synchronously renaming each
// already-written file into publishDirectoryAtomically's own temp dir.
export class StakeEngineBundleStreamingExporter<T extends string | number = string> implements StakeEngineBundleStreamingExporting {
    private readonly pokieVersion: string;
    private readonly eventsProjector: StakeEngineRoundEventsProjecting<T>;
    private readonly reader: OutcomeLibraryFolderReading<T>;
    private readonly now: () => Date;
    private readonly renameDirectory: (from: string, to: string) => void;
    private readonly removeDirectory: (dirPath: string) => void;
    private readonly beforeCommit: (() => void) | undefined;
    private bookLineExtrasProjector: StakeEngineBookLineExtrasProjecting<T> | undefined;

    constructor(
        pokieVersion: string,
        eventsProjector: StakeEngineRoundEventsProjecting<T> = new StakeEngineRoundEventsProjector<T>(),
        reader: OutcomeLibraryFolderReading<T> = new OutcomeLibraryFolderReader<T>(),
        now: () => Date = () => new Date(),
        renameDirectory: (from: string, to: string) => void = (from, to) => fs.renameSync(from, to),
        removeDirectory: (dirPath: string) => void = (dirPath) => fs.rmSync(dirPath, {recursive: true, force: true}),
        // Kept as a final test seam so callers can exercise the real
        // publication boundary without making the streaming writer expose a
        // second, non-atomic publication path.
        beforeCommit: (() => void) | undefined = undefined,
    ) {
        this.pokieVersion = pokieVersion;
        this.eventsProjector = eventsProjector;
        this.reader = reader;
        this.now = now;
        this.renameDirectory = renameDirectory;
        this.removeDirectory = removeDirectory;
        this.beforeCommit = beforeCommit;
        this.bookLineExtrasProjector = undefined;
    }

    /**
     * Optional game-specific top-level book fields, mirroring StakeEngineExporter's own
     * withBookLineExtrasProjector. The reserved Stake keys id/events/payoutMultiplier always win.
     */
    public withBookLineExtrasProjector(projector: StakeEngineBookLineExtrasProjecting<T>): this {
        this.bookLineExtrasProjector = projector;
        return this;
    }

    public async exportToDirectory(modes: readonly StakeEngineBundleModeInput[], outDir: string, options?: StakeEngineExportOptions): Promise<StakeEngineExportResult> {
        assertNotCancelled(options);
        // Keep an external destination out of the staging lifecycle entirely.
        assertSafeToReplaceStakeEngineExportDirectory(outDir);
        const destinationOwnership = options?.destinationOwnership ?? capturePublishDirectoryOwnership(outDir);
        preflightAtomicDirectoryPublication(outDir, destinationOwnership.destinationIdentity === undefined);
        const upfrontIssues = this.validateUpfront(modes);
        if (upfrontIssues.some((issue) => issue.severity === "error")) {
            return {outDir, files: [], info: undefined, issues: upfrontIssues};
        }

        const stagingDir = `${outDir}.staging-${crypto.randomBytes(6).toString("hex")}`;
        fs.mkdirSync(stagingDir, {recursive: true});
        try {
            const issues: ValidationIssue[] = [...upfrontIssues];
            const infoEntries: StakeEngineInfoModeEntry[] = [];
            let reference: ModeProvenanceKey | undefined;
            let gameManifest: StakeEngineInfo["game"] | undefined;
            let configHash: string | undefined;
            let completed = BigInt(0);

            for (const mode of modes) {
                assertNotCancelled(options);
                const built = await this.buildMode(mode, stagingDir, issues, options, completed);
                if (built === undefined) {
                    continue;
                }
                infoEntries.push(built.infoEntry);
                completed += BigInt(built.infoEntry.outcomeCount);

                const current: ModeProvenanceKey = {
                    gameId: built.provenance.game.id,
                    gameVersion: built.provenance.game.version,
                    configHash: built.provenance.configHash,
                    pokieVersion: built.provenance.pokieVersion,
                };
                if (reference === undefined) {
                    reference = current;
                    gameManifest = built.provenance.game;
                    configHash = built.provenance.configHash;
                } else if (
                    current.gameId !== reference.gameId ||
                    current.gameVersion !== reference.gameVersion ||
                    current.configHash !== reference.configHash ||
                    current.pokieVersion !== reference.pokieVersion
                ) {
                    issues.push({
                        code: "stakeengine-cross-mode-provenance-mismatch",
                        severity: "error",
                        message: `mode "${mode.modeName}" has different provenance (game id/version, configHash, or pokieVersion) than the export's other modes.`,
                        details: {modeName: mode.modeName},
                    });
                }
            }

            if (issues.some((issue) => issue.severity === "error") || gameManifest === undefined) {
                return {outDir, files: [], info: undefined, issues};
            }

            const index: StakeEngineIndex = {
                modes: infoEntries.map((entry) => ({name: entry.name, cost: entry.cost, events: entry.events, weights: entry.weights})),
            };
            const relativeFiles = [...infoEntries.flatMap((entry) => [entry.weights, entry.events]), "index.json", "pokie-info.json"];
            const info: StakeEngineInfo = {
                schemaVersion: STAKE_ENGINE_INFO_SCHEMA_VERSION,
                generatedBy: GENERATED_BY,
                pokieVersion: this.pokieVersion,
                generatedAt: this.now().toISOString(),
                game: gameManifest,
                ...(configHash !== undefined ? {configHash} : {}),
                ...(modes[0].sourceProvenance === undefined ? {} : {sourceProvenance: modes[0].sourceProvenance}),
                modes: infoEntries,
                files: relativeFiles,
            };
            fs.writeFileSync(path.join(stagingDir, "index.json"), `${JSON.stringify(index, null, 4)}\n`);
            fs.writeFileSync(path.join(stagingDir, "pokie-info.json"), `${JSON.stringify(info, null, 4)}\n`);

            assertSafeToReplaceStakeEngineExportDirectory(outDir);
            assertNotCancelled(options);
            const {cleanupWarning, publication} = publishDirectoryAtomically({
                outDir,
                ownership: destinationOwnership,
                renameDirectory: this.renameDirectory,
                removeDirectory: this.removeDirectory,
                beforeCommit: () => {
                    this.beforeCommit?.();
                    assertNotCancelled(options);
                },
                writeFilesIntoTempDir: (tempDir) => {
                    for (const file of relativeFiles) {
                        assertNotCancelled(options);
                        this.renameDirectory(path.join(stagingDir, file), path.join(tempDir, file));
                        options?.onProgress?.({completed, message: `Publishing Stake file ${file}`});
                        assertNotCancelled(options);
                    }
                },
            });

            try {
                assertNotCancelled(options);
            } catch (error) {
                removePublishedDirectoryIfOwned(publication);
                throw error;
            }

            const finalIssues: ValidationIssue[] =
                cleanupWarning !== undefined
                    ? [...issues, {code: "stakeengine-stale-export-cleanup-failed", severity: "warning", message: cleanupWarning, details: {outDir}}]
                    : issues;

            return withPublishedDirectoryOwnership({outDir, files: relativeFiles, info, issues: finalIssues}, publication);
        } finally {
            try {
                this.removeDirectory(stagingDir);
            } catch {
                // best-effort only.
            }
        }
    }

    // Mirrors StakeEngineExportValidator's own mode-name/cost checks exactly — duplicated rather than reused,
    // since that validator's own "validate(modes)" signature requires every mode's full library up front.
    private validateUpfront(modes: readonly StakeEngineBundleModeInput[]): ValidationIssue[] {
        const issues: ValidationIssue[] = [];
        if (modes.length === 0) {
            issues.push({code: "stakeengine-export-modes-empty", severity: "error", message: "Stake Engine export requires at least one mode."});
            return issues;
        }

        const seenNames = new Map<string, string>();
        modes.forEach((mode, position) => {
            if (typeof mode.modeName !== "string" || !(/^[A-Za-z0-9_-]+$/).test(mode.modeName)) {
                issues.push({
                    code: "stakeengine-mode-name-invalid",
                    severity: "error",
                    message: `mode at position ${position} has an invalid modeName (${JSON.stringify(mode.modeName)}); must be a non-empty string matching [A-Za-z0-9_-]+.`,
                    details: {position, modeName: mode.modeName},
                });
            } else {
                const lowerName = mode.modeName.toLowerCase();
                const existing = seenNames.get(lowerName);
                if (existing === undefined) {
                    seenNames.set(lowerName, mode.modeName);
                } else if (existing === mode.modeName) {
                    issues.push({
                        code: "stakeengine-duplicate-mode-name",
                        severity: "error",
                        message: `modeName "${mode.modeName}" is used by more than one mode.`,
                        details: {modeName: mode.modeName},
                    });
                } else {
                    issues.push({
                        code: "stakeengine-mode-name-case-collision",
                        severity: "error",
                        message: `modeName "${mode.modeName}" differs only in case from modeName "${existing}"; these would write the same files ("lookup_${mode.modeName}.csv"/"books_${mode.modeName}.jsonl.zst") on a case-insensitive filesystem.`,
                        details: {modeName: mode.modeName, collidesWith: existing},
                    });
                }
            }

            if (!Number.isFinite(mode.cost) || mode.cost <= 0) {
                issues.push({
                    code: "stakeengine-mode-cost-invalid",
                    severity: "error",
                    message: `mode "${mode.modeName}" has an invalid cost (${mode.cost}); must be a finite number > 0.`,
                    details: {modeName: mode.modeName, cost: mode.cost},
                });
            }
        });

        return issues;
    }

    // Streams "mode"'s outcomes straight from the bundle into this mode's own CSV/books files (in the staging
    // directory), one outcome at a time — never holding more than one outcome, or the whole mode's CSV/books
    // content, in memory at once. Returns undefined (having already pushed every problem found onto "issues")
    // if any outcome fails — the same "no partial mode" contract StakeEngineExporter.buildMode has.
    private async buildMode(mode: StakeEngineBundleModeInput, stagingDir: string, issues: ValidationIssue[], options: StakeEngineExportOptions | undefined, completedBefore: bigint): Promise<BuiltMode | undefined> {
        assertNotCancelled(options);
        const index = await this.reader.readModeIndex(mode.libraryDir, mode.libraryModeName);
        assertNotCancelled(options);

        const csvFileName = `lookup_${mode.modeName}.csv`;
        const booksFileName = `books_${mode.modeName}.jsonl.zst`;
        const csvFd = fs.openSync(path.join(stagingDir, csvFileName), "w");
        const zstdStream = zlib.createZstdCompress();
        const booksWriteStream = fs.createWriteStream(path.join(stagingDir, booksFileName));
        zstdStream.pipe(booksWriteStream);
        const booksFinished = waitForWritableStreamFinish(booksWriteStream, options?.signal);
        // Observe early stream failure while the reader is still producing outcomes.
        booksFinished.catch(() => undefined);
        const onAbort = (): void => {
            zstdStream.destroy();
            booksWriteStream.destroy();
        };
        options?.signal?.addEventListener("abort", onAbort, {once: true});

        let completed = BigInt(0);
        let sawError = false;
        let firstRecord: {betMode: string; stake: number; payoutMultiplier: number; origin: {game: StakeEngineInfo["game"]; configHash?: string; pokieVersion: string}} | undefined;

        try {
            for await (const outcome of this.reader.iterateModeOutcomes(mode.libraryDir, mode.libraryModeName)) {
                assertNotCancelled(options);
                completed++;
                options?.onProgress?.({completed: completedBefore + completed, message: `Building Stake mode ${mode.modeName}`});
                assertNotCancelled(options);
                if (completed % BigInt(256) === BigInt(0)) {
                    await new Promise<void>((resolve) => {
                        setImmediate(resolve);
                    });
                    assertNotCancelled(options);
                }
                if (firstRecord === undefined) {
                    firstRecord = outcome.record as never;
                }

                const id = parseStakeEngineOutcomeId(outcome.id);
                if (id === undefined) {
                    issues.push({
                        code: "stakeengine-outcome-id-not-integer",
                        severity: "error",
                        message: `mode "${mode.modeName}": outcome id "${outcome.id}" must be a canonical non-negative safe integer string (0 through 9007199254740991).`,
                        details: {modeName: mode.modeName, id: outcome.id},
                    });
                    sawError = true;
                    continue;
                }
                if (!Number.isSafeInteger(outcome.weight) || outcome.weight <= 0) {
                    issues.push({
                        code: "stakeengine-outcome-weight-not-integer",
                        severity: "error",
                        message: `mode "${mode.modeName}": outcome "${outcome.id}" has an unsupported numeric weight (${outcome.weight}); Numeric library export requires positive safe integer weights; use exact Stake payload interchange for UInt64 weights.`,
                        details: {modeName: mode.modeName, id: outcome.id, weight: outcome.weight},
                    });
                    sawError = true;
                    continue;
                }

                let events: readonly StakeEngineEvent[];
                try {
                    events = this.eventsProjector.project(outcome.record, {cost: mode.cost});
                } catch (error) {
                    issues.push({
                        code: "stakeengine-outcome-events-invalid",
                        severity: "error",
                        message: `mode "${mode.modeName}": outcome "${outcome.id}": events projector failed: ${error instanceof Error ? error.message : String(error)}`,
                        details: {modeName: mode.modeName, id: outcome.id},
                    });
                    sawError = true;
                    continue;
                }

                try {
                    toCanonicalJson(events);
                } catch (error) {
                    issues.push({
                        code: "stakeengine-outcome-events-not-json-safe",
                        severity: "error",
                        message: `mode "${mode.modeName}": outcome "${outcome.id}": events are not JSON-safe: ${error instanceof InvalidJsonValueError ? error.message : String(error)}`,
                        details: {modeName: mode.modeName, id: outcome.id},
                    });
                    sawError = true;
                    continue;
                }

                const stakePayoutMultiplier = convertRatioToStakeUnits(outcome.record.payoutMultiplier, mode.cost);
                if (stakePayoutMultiplier === undefined) {
                    issues.push({
                        code: "stakeengine-outcome-payout-multiplier-not-representable",
                        severity: "error",
                        message:
                            `mode "${mode.modeName}": outcome "${outcome.id}"'s record.payoutMultiplier (${outcome.record.payoutMultiplier}) is not representable as a ` +
                            `non-negative safe integer once converted to Stake units (payoutMultiplier * cost (${mode.cost}) * 100).`,
                        details: {modeName: mode.modeName, id: outcome.id, payoutMultiplier: outcome.record.payoutMultiplier, cost: mode.cost},
                    });
                    sawError = true;
                    continue;
                }

                const extrasResult = resolveStakeEngineBookLineExtras(this.bookLineExtrasProjector, outcome.record, {
                    cost: mode.cost,
                    modeName: mode.modeName,
                    outcomeId: outcome.id,
                });
                if (extrasResult.issue !== undefined) {
                    issues.push(extrasResult.issue);
                    sawError = true;
                    continue;
                }

                if (sawError) {
                    // An earlier outcome in this same mode already failed — this mode is discarded regardless,
                    // so writing any more content is pointless — but the for-await loop keeps consuming the
                    // stream so a later outcome's own problems still get reported in this same run.
                    continue;
                }

                assertNotCancelled(options);
                fs.writeSync(csvFd, `${id},${outcome.weight},${stakePayoutMultiplier}\n`);
                const bookLine: StakeEngineBookLine & StakeEngineBookLineExtras = {
                    id,
                    events,
                    payoutMultiplier: stakePayoutMultiplier,
                    ...(extrasResult.extras ?? {}),
                };
                const canWriteMore = zstdStream.write(`${JSON.stringify(bookLine)}\n`);
                if (!canWriteMore) {
                    await waitForStreamEvent(zstdStream, "drain", options?.signal);
                }
            }
        } finally {
            fs.closeSync(csvFd);
            if (options?.signal?.aborted) onAbort();
            else zstdStream.end();
            try {
                await booksFinished;
            } finally {
                options?.signal?.removeEventListener("abort", onAbort);
            }
        }
        assertNotCancelled(options);

        if (sawError || firstRecord === undefined) {
            return undefined;
        }

        return {
            infoEntry: {
                name: mode.modeName,
                betMode: firstRecord.betMode,
                stake: firstRecord.stake,
                cost: mode.cost,
                outcomeCount: index.outcomeCount,
                libraryId: index.libraryId,
                libraryHash: index.libraryHash,
                events: booksFileName,
                weights: csvFileName,
                ...(mode.generator === undefined ? {} : {generator: mode.generator}),
            },
            provenance: firstRecord.origin,
        };
    }
}
