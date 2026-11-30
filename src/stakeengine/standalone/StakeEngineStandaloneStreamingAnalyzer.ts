import fs from "fs";
import path from "path";
import type {ValidationIssue} from "../../validation/ValidationIssue.js";
import type {StakeEngineEvent} from "../StakeEngineEvent.js";
import {convertStakeUnitsToRatio} from "../internal/convertStakeUnitsToRatio.js";
import {resolveSafeStakeEngineFilePath} from "../internal/resolveSafeStakeEngineFilePath.js";
import type {StakeEngineOutcomeRecord} from "./StakeEngineOutcomeRecord.js";
import type {StakeEngineOutcomeSourceStreamingReading, StakeEngineStandaloneStreamingAnalysisResult} from "./StakeEngineOutcomeSourceStreamingReading.js";
import type {StakeEngineStandaloneModeAnalysis} from "./StakeEngineStandaloneAnalysis.js";
import {StakeEngineStandardEventClassifier} from "./StakeEngineStandardEventClassifier.js";
import type {StakeEngineEventClassifying} from "./StakeEngineEventClassifying.js";
import {StakeEngineStandaloneModeAccumulator} from "./internal/StakeEngineStandaloneModeAccumulator.js";
import {
    parseStakeEngineStandaloneBookLine,
    parseStakeEngineStandaloneCsvLine,
    parseStakeEngineStandaloneIndex,
    type StakeEngineStandaloneParsedIndexMode,
} from "./internal/StakeEngineStandaloneParsing.js";
import {readStakeEngineTextLines, readStakeEngineZstdLines} from "./internal/readStakeEngineFileLines.js";

type LineReader = (filePath: string) => AsyncGenerator<string>;

function missingModeFileIssue(modeName: string, kind: "csv" | "books"): ValidationIssue {
    return kind === "csv"
        ? {code: "stakeengine-standalone-csv-missing", severity: "error", message: `mode "${modeName}": lookup CSV file is missing.`, details: {modeName}}
        : {code: "stakeengine-standalone-books-missing", severity: "error", message: `mode "${modeName}": books file is missing.`, details: {modeName}};
}

// Bounded-memory counterpart to StakeEngineOutcomeSourceReader + StakeEngineStandaloneAnalyzer. The lookup
// CSV is retained only as id -> (weight, payout) for cross-checking; books are decompressed one JSONL line at
// a time and reduced straight into StakeEngineStandaloneModeAccumulator. No per-outcome arrays survive the
// call, so a mode larger than the Node heap can still be reported on.
export class StakeEngineStandaloneStreamingAnalyzer implements StakeEngineOutcomeSourceStreamingReading {
    private readonly classifier: StakeEngineEventClassifying;
    private readonly readTextLines: LineReader;
    private readonly readZstdLines: LineReader;

    constructor(
        classifier: StakeEngineEventClassifying = new StakeEngineStandardEventClassifier(),
        readTextLines: LineReader = readStakeEngineTextLines,
        readZstdLines: LineReader = readStakeEngineZstdLines,
    ) {
        this.classifier = classifier;
        this.readTextLines = readTextLines;
        this.readZstdLines = readZstdLines;
    }

    public async analyzeFromDirectory(stakeDir: string): Promise<StakeEngineStandaloneStreamingAnalysisResult> {
        const issues: ValidationIssue[] = [];
        const indexPath = path.join(stakeDir, "index.json");
        if (!fs.existsSync(indexPath)) {
            issues.push({code: "stakeengine-standalone-index-missing", severity: "error", message: `"${stakeDir}" has no index.json.`});
            return {stakeDir, issues};
        }

        let rawText: string;
        try {
            rawText = fs.readFileSync(indexPath, "utf-8");
        } catch (error) {
            issues.push({code: "stakeengine-standalone-index-unreadable", severity: "error", message: `index.json could not be read: ${error instanceof Error ? error.message : String(error)}`});
            return {stakeDir, issues};
        }

        let rawIndex: unknown;
        try {
            rawIndex = JSON.parse(rawText);
        } catch (error) {
            issues.push({code: "stakeengine-standalone-index-invalid-json", severity: "error", message: `index.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`});
            return {stakeDir, issues};
        }

        const index = parseStakeEngineStandaloneIndex(stakeDir, rawIndex, issues);
        if (index === undefined) return {stakeDir, issues};

        const modes: StakeEngineStandaloneModeAnalysis[] = [];
        let sawError = false;
        for (const mode of index) {
            const modeResult = await this.analyzeMode(stakeDir, mode);
            issues.push(...modeResult.issues);
            if (modeResult.analysis === undefined) {
                sawError = true;
            } else {
                modes.push(modeResult.analysis);
            }
        }

        return sawError ? {stakeDir, issues} : {stakeDir, issues, analysis: {stakeDir, modes}};
    }

    private async analyzeMode(stakeDir: string, mode: StakeEngineStandaloneParsedIndexMode): Promise<{issues: ValidationIssue[]; analysis?: StakeEngineStandaloneModeAnalysis}> {
        const issues: ValidationIssue[] = [];
        const csvPath = resolveSafeStakeEngineFilePath(stakeDir, mode.weights);
        const booksPath = resolveSafeStakeEngineFilePath(stakeDir, mode.events);
        if (csvPath === undefined || booksPath === undefined) {
            issues.push({
                code: "stakeengine-standalone-mode-filename-unsafe",
                severity: "error",
                message: `mode "${mode.name}": a referenced filename is not safe.`,
                details: {modeName: mode.name},
            });
            return {issues};
        }

        let csvError = false;
        if (!fs.existsSync(csvPath)) {
            issues.push(missingModeFileIssue(mode.name, "csv"));
            csvError = true;
        }
        const csvById = new Map<number, {readonly weight: bigint; readonly payoutMultiplier: number}>();
        const csvIds = new Set<number>();
        let csvRowCount = 0;
        if (!csvError) {
            try {
                for await (const line of this.readTextLines(csvPath)) {
                    const position = csvRowCount;
                    csvRowCount++;
                    const row = parseStakeEngineStandaloneCsvLine(mode.name, line, position, csvIds, issues);
                    if (row === undefined) {
                        csvError = true;
                        continue;
                    }
                    csvById.set(row.id, {weight: row.weight, payoutMultiplier: row.payoutMultiplier});
                }
            } catch (error) {
                issues.push({
                    code: "stakeengine-standalone-csv-unreadable",
                    severity: "error",
                    message: `mode "${mode.name}": lookup CSV could not be read: ${error instanceof Error ? error.message : String(error)}`,
                    details: {modeName: mode.name},
                });
                csvError = true;
            }
        }
        if (!csvError && csvRowCount === 0) {
            issues.push({
                code: "stakeengine-standalone-mode-outcomes-empty",
                severity: "error",
                message: `mode "${mode.name}": the lookup CSV has no rows -- a mode must enumerate at least one outcome.`,
                details: {modeName: mode.name},
            });
            csvError = true;
        }

        let booksError = false;
        if (!fs.existsSync(booksPath)) {
            issues.push(missingModeFileIssue(mode.name, "books"));
            booksError = true;
        }

        const accumulator = new StakeEngineStandaloneModeAccumulator(this.classifier);
        const bookIds = new Set<number>();
        const pendingCrossCheckIssues: ValidationIssue[] = [];
        let bookLineCount = 0;
        if (!booksError) {
            try {
                for await (const line of this.readZstdLines(booksPath)) {
                    const position = bookLineCount;
                    bookLineCount++;
                    let parsed: unknown;
                    try {
                        parsed = JSON.parse(line);
                    } catch (error) {
                        parseStakeEngineStandaloneBookLine(
                            mode.name,
                            {status: "invalid", error: error instanceof Error ? error.message : String(error)},
                            position,
                            bookIds,
                            issues,
                        );
                        booksError = true;
                        continue;
                    }
                    const bookLine = parseStakeEngineStandaloneBookLine(mode.name, {status: "ok", value: parsed}, position, bookIds, issues);
                    if (bookLine === undefined) {
                        booksError = true;
                        continue;
                    }
                    const csvRow = csvById.get(bookLine.id);
                    if (csvRow === undefined) {
                        pendingCrossCheckIssues.push({
                            code: "stakeengine-standalone-csv-books-id-set-mismatch",
                            severity: "error",
                            message: `mode "${mode.name}": outcome id ${bookLine.id} is in books but has no counterpart in the lookup CSV.`,
                            details: {modeName: mode.name, id: bookLine.id},
                        });
                        continue;
                    }
                    if (csvRow.payoutMultiplier !== bookLine.payoutMultiplier) {
                        pendingCrossCheckIssues.push({
                            code: "stakeengine-standalone-csv-books-payout-multiplier-mismatch",
                            severity: "error",
                            message: `mode "${mode.name}": outcome id ${bookLine.id}'s lookup CSV payoutMultiplier (${csvRow.payoutMultiplier}) does not match its books payoutMultiplier (${bookLine.payoutMultiplier}).`,
                            details: {modeName: mode.name, id: bookLine.id},
                        });
                        continue;
                    }
                    const outcome = this.toOutcome(bookLine, csvRow.weight, mode.cost);
                    if (outcome.ratio === undefined) {
                        issues.push({
                            code: "stakeengine-standalone-outcome-ratio-not-representable",
                            severity: "warning",
                            message:
                                `mode "${mode.name}": outcome ${bookLine.id}'s payoutMultiplier (${bookLine.payoutMultiplier}) can't be reversed to a ratio without hidden ` +
                                `rounding at this mode's cost (${mode.cost}); "ratio" is left undefined for this outcome (the raw payoutMultiplier is unaffected).`,
                            details: {modeName: mode.name, id: bookLine.id},
                        });
                    }
                    accumulator.add(outcome);
                }
            } catch (error) {
                issues.push({
                    code: "stakeengine-standalone-books-invalid-zstd",
                    severity: "error",
                    message: `mode "${mode.name}": books could not be decompressed: ${error instanceof Error ? error.message : String(error)}`,
                    details: {modeName: mode.name},
                });
                booksError = true;
            }
        }

        if (!csvError && !booksError) {
            if (csvRowCount !== bookLineCount) {
                issues.push({
                    code: "stakeengine-standalone-csv-books-count-mismatch",
                    severity: "error",
                    message: `mode "${mode.name}": the lookup CSV has ${csvRowCount} row(s) but books has ${bookLineCount} line(s).`,
                    details: {modeName: mode.name},
                });
            }
            issues.push(...pendingCrossCheckIssues);
            for (const id of csvIds) {
                if (!bookIds.has(id)) {
                    issues.push({
                        code: "stakeengine-standalone-csv-books-id-set-mismatch",
                        severity: "error",
                        message: `mode "${mode.name}": outcome id ${id} is in the lookup CSV but has no counterpart in books.`,
                        details: {modeName: mode.name, id},
                    });
                }
            }
        }

        const hasError = issues.some((issue) => issue.severity === "error");
        return hasError ? {issues} : {issues, analysis: accumulator.finish(mode.name, mode.cost)};
    }

    private toOutcome(
        line: {readonly id: number; readonly payoutMultiplier: number; readonly events: readonly StakeEngineEvent[]},
        weight: bigint,
        cost: number,
    ): StakeEngineOutcomeRecord {
        return {
            id: line.id,
            weight,
            payoutMultiplier: line.payoutMultiplier,
            ratio: convertStakeUnitsToRatio(line.payoutMultiplier, cost),
            events: line.events,
        };
    }
}
