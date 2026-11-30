import type {StakeEngineExactSourceExporting} from "./StakeEngineExactSourceExporting.js";
import {publishExactStakeSource} from "./internal/publishExactStakeSource.js";
import type {StakeEngineExactSource} from "./StakeEngineExactSource.js";
import fs from "fs";
import path from "path";
import {InvalidJsonValueError} from "../json/InvalidJsonValueError.js";
import {toCanonicalJson} from "../json/toCanonicalJson.js";
import type {ValidationIssue} from "../validation/ValidationIssue.js";
import {computeWeightedOutcomeLibraryHash} from "../weightedoutcome/computeWeightedOutcomeLibraryHash.js";
import {assertSafeToReplaceStakeEngineExportDirectory} from "./internal/assertSafeToReplaceStakeEngineExportDirectory.js";
import {compressStakeEngineBooksJsonl} from "./internal/compressStakeEngineBooksJsonl.js";
import {convertRatioToStakeUnits} from "./internal/convertRatioToStakeUnits.js";
import {parseStakeEngineOutcomeId} from "./internal/parseStakeEngineOutcomeId.js";
import {capturePublishDirectoryOwnership, preflightAtomicDirectoryPublication, publishDirectoryAtomically, removePublishedDirectoryIfOwned, withPublishedDirectoryOwnership, type PublishedDirectoryOwnership, type PublishDirectoryAtomicallyOwnership} from "./internal/publishDirectoryAtomically.js";
import {renderStakeEngineLookupCsv} from "./internal/renderStakeEngineLookupCsv.js";
import type {StakeEngineBookLine} from "./StakeEngineBookLine.js";
import type {StakeEngineBookLineExtras, StakeEngineBookLineExtrasProjecting} from "./StakeEngineBookLineExtrasProjecting.js";
import {resolveStakeEngineBookLineExtras} from "./internal/resolveStakeEngineBookLineExtras.js";
import type {StakeEngineEvent} from "./StakeEngineEvent.js";
import {StakeEngineExportInvariantError} from "./StakeEngineExportInvariantError.js";
import type {StakeEngineExportModeInput} from "./StakeEngineExportModeInput.js";
import {
    StakeEngineExportCancelledError,
    type StakeEngineExporting,
    type StakeEngineExportOptions,
} from "./StakeEngineExporting.js";
import type {StakeEngineExportResult} from "./StakeEngineExportResult.js";
import type {StakeEngineExportValidating} from "./StakeEngineExportValidating.js";
import {StakeEngineExportValidator} from "./StakeEngineExportValidator.js";
import type {StakeEngineIndex} from "./StakeEngineIndex.js";
import {STAKE_ENGINE_INFO_SCHEMA_VERSION, type StakeEngineInfo, type StakeEngineInfoModeEntry} from "./StakeEngineInfo.js";
import {StakeEngineRoundEventsProjector} from "./StakeEngineRoundEventsProjector.js";
import type {StakeEngineRoundEventsProjecting} from "./StakeEngineRoundEventsProjecting.js";

const GENERATED_BY = "pokie stakeengine export";

type BuiltMode = {
    readonly csvFileName: string;
    readonly booksFileName: string;
    readonly csvContent: string;
    readonly booksBuffer: Buffer;
    readonly infoEntry: StakeEngineInfoModeEntry;
};

type ModeBuildResult = {
    readonly issues: readonly ValidationIssue[];
    readonly built: BuiltMode | undefined;
};

// Exports one or more canonical WeightedOutcomeLibrary instances (one per Stake "mode") to the real Stake
// Engine math-sdk static file format (see https://stakeengine.github.io/math-sdk/rgs_docs/data_format/):
// index.json (Stake's own strict shape), a per-mode lookup CSV, and per-mode zstd-compressed JSONL books — plus
// a sibling pokie-info.json carrying POKIE's own provenance (index.json itself never gets extra fields).
// Never a second calculation path: every number written here already exists on the library's own outcomes/
// artifacts, converted into Stake's own integer unit convention (see convertRatioToStakeUnits), never recomputed
// or rounded.
//
// The whole output directory is replaced atomically: everything is built into a fresh temporary sibling
// directory first, and only swapped into place (a directory rename, see publishDirectoryAtomically) once every
// file has been written successfully. A failure at any point before the swap — a validation error, a projector
// throwing, a disk write failing — leaves an existing outDir completely untouched; a re-export into the same
// outDir starts from nothing (not the previous directory's contents), so a mode that no longer appears in this
// run's "modes" never leaves its old CSV/books behind.
export class StakeEngineExporter<T extends string | number = string> implements StakeEngineExporting<T>, StakeEngineExactSourceExporting {
    private readonly pokieVersion: string;
    private readonly validator: StakeEngineExportValidating<T>;
    private readonly eventsProjector: StakeEngineRoundEventsProjecting<T>;
    private readonly now: () => Date;
    private readonly writeFile: (filePath: string, data: string | Buffer) => void;
    private readonly renameDirectory: (from: string, to: string) => void;
    private readonly removeDirectory: (dirPath: string) => void;
    private readonly beforeCommit: (() => void) | undefined;
    private bookLineExtrasProjector: StakeEngineBookLineExtrasProjecting<T> | undefined;

    constructor(
        pokieVersion: string,
        validator: StakeEngineExportValidating<T> = new StakeEngineExportValidator<T>(),
        eventsProjector: StakeEngineRoundEventsProjecting<T> = new StakeEngineRoundEventsProjector<T>(),
        now: () => Date = () => new Date(),
        writeFile: (filePath: string, data: string | Buffer) => void = (filePath, data) => fs.writeFileSync(filePath, data),
        renameDirectory: (from: string, to: string) => void = (from, to) => fs.renameSync(from, to),
        removeDirectory: (dirPath: string) => void = (dirPath) => fs.rmSync(dirPath, {recursive: true, force: true}),
        // Final-boundary seam for direct consumers that need to prove a
        // claimant arriving after file preparation is never adopted.
        beforeCommit: (() => void) | undefined = undefined,
    ) {
        this.pokieVersion = pokieVersion;
        this.validator = validator;
        this.eventsProjector = eventsProjector;
        this.now = now;
        this.writeFile = writeFile;
        this.renameDirectory = renameDirectory;
        this.removeDirectory = removeDirectory;
        this.beforeCommit = beforeCommit;
        this.bookLineExtrasProjector = undefined;
    }

    /**
     * Optional game-specific top-level book fields (for example slotgame-1's
     * criteria/baseGameWins/freeGameWins/state). Stake's own required schema remains
     * {id, events, payoutMultiplier}; extras are supplied explicitly and may not shadow those keys.
     */
    public withBookLineExtrasProjector(projector: StakeEngineBookLineExtrasProjecting<T>): this {
        this.bookLineExtrasProjector = projector;
        return this;
    }

    /** Re-export exact imported UInt64 payloads without constructing numeric libraries. */
    public exportExactSourceToDirectory(source: StakeEngineExactSource, outDir: string, options?: StakeEngineExportOptions): Promise<StakeEngineExportResult> {
        return Promise.resolve().then(() => publishExactStakeSource(source, outDir, options));
    }

    // Runs full validation itself (StakeEngineExportValidator, which always runs WeightedOutcomeLibraryValidator
    // against every mode's library first) — the caller never needs to validate first. Preflights the entire
    // export in memory before touching the filesystem at all: on any validation error (structural, or an
    // outcome's events/amounts turning out not to be representable in Stake units), nothing is written and an
    // existing outDir is left completely untouched. There is no partial export.
    // This is async specifically to yield between bounded outcome batches. That gives a UI/timer-driven
    // AbortSignal a chance to fire during a large export rather than only before its synchronous publish starts.
    public async exportToDirectory(
        modes: readonly StakeEngineExportModeInput<T>[],
        outDir: string,
        options?: StakeEngineExportOptions,
    ): Promise<StakeEngineExportResult> {
        assertNotCancelled(options);
        try {
            const structuralIssues = this.validator.validate(modes);
            if (structuralIssues.some((issue) => issue.severity === "error")) {
                return {outDir, files: [], info: undefined, issues: structuralIssues};
            }
            // Reject an external holder before mode construction can allocate
            // any publication scratch beside it.
            assertSafeToReplaceStakeEngineExportDirectory(outDir);
            const destinationOwnership = options?.destinationOwnership ?? capturePublishDirectoryOwnership(outDir);
            preflightAtomicDirectoryPublication(outDir, destinationOwnership.destinationIdentity === undefined);

            const buildResults: ModeBuildResult[] = [];
            let completed = BigInt(0);
            const total = modes.reduce((sum, entry) => sum + BigInt(entry.library.outcomes.length), BigInt(0));
            for (const mode of modes) {
                const result = await this.buildMode(mode, options, completed, total);
                buildResults.push(result);
                completed += BigInt(mode.library.outcomes.length);
            }
            const allIssues = [...structuralIssues, ...buildResults.flatMap((result) => result.issues)];
            if (allIssues.some((issue) => issue.severity === "error")) {
                return {outDir, files: [], info: undefined, issues: allIssues};
            }

            // Safe: no error-level issue above means every buildMode call returned a "built" result.
            const builtModes = buildResults.map((result) => result.built as BuiltMode);

            const index: StakeEngineIndex = {
                modes: modes.map((mode, position) => ({
                    name: mode.modeName,
                    cost: mode.cost,
                    events: builtModes[position].booksFileName,
                    weights: builtModes[position].csvFileName,
                })),
            };

            const relativeFiles = [
                ...builtModes.flatMap((builtMode) => [builtMode.csvFileName, builtMode.booksFileName]),
                "index.json",
                "pokie-info.json",
            ];

            const firstOutcome = modes[0].library.outcomes[0];
            const info: StakeEngineInfo = {
                schemaVersion: STAKE_ENGINE_INFO_SCHEMA_VERSION,
                generatedBy: GENERATED_BY,
                pokieVersion: this.pokieVersion,
                generatedAt: this.now().toISOString(),
                game: firstOutcome.record.origin.game,
                configHash: firstOutcome.record.origin.configHash,
                ...(modes[0].sourceProvenance === undefined ? {} : {sourceProvenance: modes[0].sourceProvenance}),
                modes: builtModes.map((builtMode) => builtMode.infoEntry),
                files: relativeFiles,
            };

            assertSafeToReplaceStakeEngineExportDirectory(outDir);
            assertNotCancelled(options);
            const publication = this.writeToTempDirectoryThenSwap(outDir, builtModes, index, info, options, destinationOwnership);
            const cleanupWarning = publication.cleanupWarning;
            const finalIssues = cleanupWarning !== undefined ? [...allIssues, cleanupWarning] : allIssues;

            return withPublishedDirectoryOwnership({outDir, files: relativeFiles, info, issues: finalIssues}, publication.publication);
        } catch (error) {
            return Promise.reject(error);
        }
    }

    // Writes every file into a fresh temp sibling directory (never touching outDir itself), then swaps it into
    // place only once everything succeeded — delegated to the shared publishDirectoryAtomically primitive
    // (also used by StakeEngineImportWriter/StakeEngineBundleStreamingExporter), rather than a second,
    // hand-rolled copy of the same rename-swap algorithm. Converts its own string "cleanupWarning" into the
    // same "stakeengine-stale-export-cleanup-failed" warning ValidationIssue this class has always returned —
    // never thrown, since the export is already a success by that point (see publishDirectoryAtomically's own
    // doc comment for the full three-phase failure-handling guarantee: a temp-write failure leaves outDir
    // untouched, a publish-rename failure is rolled back or, in the one unrecoverable case, reported with the
    // stale backup's own path; only the final stale-cleanup step is ever downgraded to a warning).
    private writeToTempDirectoryThenSwap(
        outDir: string,
        builtModes: readonly BuiltMode[],
        index: StakeEngineIndex,
        info: StakeEngineInfo,
        options: StakeEngineExportOptions | undefined,
        destinationOwnership: PublishDirectoryAtomicallyOwnership,
    ): {readonly publication: PublishedDirectoryOwnership; readonly cleanupWarning?: ValidationIssue} {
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
                let completed = BigInt(0);
                const reportFile = (message: string): void => {
                    options?.onProgress?.({phase: "Publishing Stake files", unit: "files", completed: ++completed, total: BigInt(builtModes.length * 2 + 2), message});
                };
                for (const builtMode of builtModes) {
                    assertNotCancelled(options);
                    this.writeFile(path.join(tempDir, builtMode.csvFileName), builtMode.csvContent);
                    reportFile(`Publishing Stake file ${builtMode.csvFileName}`);
                    assertNotCancelled(options);
                    assertNotCancelled(options);
                    this.writeFile(path.join(tempDir, builtMode.booksFileName), builtMode.booksBuffer);
                    reportFile(`Publishing Stake file ${builtMode.booksFileName}`);
                    assertNotCancelled(options);
                }
                assertNotCancelled(options);
                this.writeFile(path.join(tempDir, "index.json"), `${JSON.stringify(index, null, 4)}\n`);
                reportFile("Publishing Stake file index.json");
                assertNotCancelled(options);
                assertNotCancelled(options);
                this.writeFile(path.join(tempDir, "pokie-info.json"), `${JSON.stringify(info, null, 4)}\n`);
                reportFile("Publishing Stake file pokie-info.json");
                // The final callback is still a cancellation boundary: returning from this closure
                // authorizes publishDirectoryAtomically to commit its temp directory.
                assertNotCancelled(options);
            },
        });

        try {
            // A signal can be raised by the last pre-commit seam after the
            // publisher has installed its complete directory.  Do not report
            // that now-cancelled invocation as successful, and do not leave
            // its new output behind.  Identity-bound removal cannot erase a
            // later claimant that replaced the public pathname.
            assertNotCancelled(options);
        } catch (error) {
            removePublishedDirectoryIfOwned(publication);
            throw error;
        }
        return {
            publication,
            ...(cleanupWarning === undefined ? {} : {cleanupWarning: {code: "stakeengine-stale-export-cleanup-failed", severity: "warning", message: cleanupWarning, details: {outDir}}}),
        };
    }

    // Builds one mode's CSV/books content fully in memory (no disk access): projects every outcome's artifact
    // into Stake events (via the injected eventsProjector, given this mode's own cost as projection context),
    // checks the result is canonical-JSON-safe (rejecting NaN/Infinity/bigint/cycles/anything else that isn't
    // valid JSON — see toCanonicalJson — whether that garbage came from the standard projector or a custom one),
    // and converts each outcome's payoutMultiplier into Stake's integer unit convention. Any failure along the
    // way — a throwing projector, non-JSON-safe output — becomes a ValidationIssue rather than a crash; this
    // mode's own outcomes that already built fine are simply not returned (the exporter as a whole never writes
    // anything once any mode reports an error, see exportToDirectory).
    private async buildMode(
        mode: StakeEngineExportModeInput<T>,
        options: StakeEngineExportOptions | undefined,
        completedBefore: bigint,
        total: bigint,
    ): Promise<ModeBuildResult> {
        const issues: ValidationIssue[] = [];
        const bookLines: StakeEngineBookLine[] = [];
        const csvRows: {simulationId: number; weight: number; payoutMultiplier: number}[] = [];

        let processed = BigInt(0);
        for (const outcome of mode.library.outcomes) {
            assertNotCancelled(options);
            const id = parseStakeEngineOutcomeId(outcome.id);
            if (id === undefined) {
                // Unreachable once StakeEngineExportValidator has run without errors (it rejects any outcome id
                // that doesn't already parse this way) — guarded rather than cast, since buildMode has no way
                // to know validation actually ran.
                throw new StakeEngineExportInvariantError(`mode "${mode.modeName}": outcome id "${outcome.id}" is not a valid Stake Engine integer id.`);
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
                continue;
            }

            const stakePayoutMultiplier = convertRatioToStakeUnits(outcome.record.payoutMultiplier, mode.cost);
            if (stakePayoutMultiplier === undefined) {
                // Unreachable once StakeEngineExportValidator has run without errors (it rejects exactly this
                // case) — guarded the same way as the id check above.
                throw new StakeEngineExportInvariantError(
                    `mode "${mode.modeName}": outcome "${outcome.id}"'s payoutMultiplier is not representable in Stake units.`,
                );
            }

            const extrasResult = resolveStakeEngineBookLineExtras(this.bookLineExtrasProjector, outcome.record, {
                cost: mode.cost,
                modeName: mode.modeName,
                outcomeId: outcome.id,
            });
            if (extrasResult.issue !== undefined) {
                issues.push(extrasResult.issue);
                continue;
            }
            const bookLine: StakeEngineBookLine & StakeEngineBookLineExtras = {
                id,
                events,
                payoutMultiplier: stakePayoutMultiplier,
                ...(extrasResult.extras ?? {}),
            };
            bookLines.push(bookLine);
            csvRows.push({simulationId: id, weight: outcome.weight, payoutMultiplier: stakePayoutMultiplier});
            processed++;
            options?.onProgress?.({phase: "Building Stake books", unit: "outcome records", total, completed: completedBefore + processed, message: `Building Stake mode ${mode.modeName}`});
            assertNotCancelled(options);
            if (processed % BigInt(256) === BigInt(0)) {
                await new Promise<void>((resolve) => {
                    setImmediate(resolve);
                });
            }
        }

        if (issues.length > 0) {
            return {issues, built: undefined};
        }

        const firstOutcome = mode.library.outcomes[0];
        const infoEntry: StakeEngineInfoModeEntry = {
            name: mode.modeName,
            betMode: firstOutcome.record.betMode,
            stake: firstOutcome.record.stake,
            cost: mode.cost,
            outcomeCount: mode.library.outcomes.length,
            libraryId: mode.library.libraryId,
            libraryHash: computeWeightedOutcomeLibraryHash(mode.library),
            events: `books_${mode.modeName}.jsonl.zst`,
            weights: `lookup_${mode.modeName}.csv`,
            ...(mode.generator === undefined ? {} : {generator: mode.generator}),
        };

        return {
            issues: [],
            built: {
                csvFileName: infoEntry.weights,
                booksFileName: infoEntry.events,
                csvContent: renderStakeEngineLookupCsv(csvRows),
                booksBuffer: compressStakeEngineBooksJsonl(bookLines),
                infoEntry,
            },
        };
    }
}

function assertNotCancelled(options: StakeEngineExportOptions | undefined): void {
    if (options?.signal?.aborted) throw new StakeEngineExportCancelledError();
}
