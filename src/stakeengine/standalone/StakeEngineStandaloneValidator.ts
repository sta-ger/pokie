import type {ValidationIssue} from "../../validation/ValidationIssue.js";
import type {StakeEngineStandaloneBookLineResult, StakeEngineStandaloneBundle, StakeEngineStandaloneModeFiles} from "./StakeEngineStandaloneBundle.js";
import type {StakeEngineStandaloneValidating} from "./StakeEngineStandaloneValidating.js";
import {
    parseStakeEngineStandaloneBookLine,
    parseStakeEngineStandaloneCsvLine,
    parseStakeEngineStandaloneIndex,
    type StakeEngineStandaloneParsedBookLine,
    type StakeEngineStandaloneParsedCsvRow,
} from "./internal/StakeEngineStandaloneParsing.js";

// Validates a whole candidate Stake Engine outcome directory -- assembled into a StakeEngineStandaloneBundle by
// StakeEngineOutcomeSourceReader (the only place that touches the filesystem) -- with no pokie-info.json
// involved anywhere: index.json's own field shapes, path-safety of every mode's own filenames (never a stricter
// "must match lookup_<name>.csv" naming convention -- unlike StakeEngineImportValidator, this never assumes the
// directory was written by "pokie stakeengine export"), mode-name rules (format, duplicates, case-insensitive
// collisions), and per-mode CSV/books cross-checks matched by id (never by row position, since a hand-edited or
// third-party-produced package might reorder rows). Never throws.
export class StakeEngineStandaloneValidator implements StakeEngineStandaloneValidating {
    public validate(bundle: StakeEngineStandaloneBundle): ValidationIssue[] {
        try {
            return this.validateInternal(bundle);
        } catch (error) {
            return [
                {
                    code: "stakeengine-standalone-malformed",
                    severity: "error",
                    message: `Stake Engine outcome directory could not be validated: ${error instanceof Error ? error.message : String(error)}`,
                },
            ];
        }
    }

    private validateInternal(bundle: StakeEngineStandaloneBundle): ValidationIssue[] {
        const issues: ValidationIssue[] = [];

        if (bundle.index.status === "missing") {
            issues.push({code: "stakeengine-standalone-index-missing", severity: "error", message: `"${bundle.stakeDir}" has no index.json.`});
            return issues;
        }
        if (bundle.index.status === "unreadable") {
            issues.push({code: "stakeengine-standalone-index-unreadable", severity: "error", message: `index.json could not be read: ${bundle.index.error}`});
            return issues;
        }
        if (bundle.index.status === "invalid") {
            issues.push({code: "stakeengine-standalone-index-invalid-json", severity: "error", message: `index.json is not valid JSON: ${bundle.index.error}`});
            return issues;
        }

        const index = parseStakeEngineStandaloneIndex(bundle.stakeDir, bundle.index.value, issues);
        if (index === undefined) {
            return issues;
        }

        const modeFilesByName = new Map(bundle.modeFiles.map((modeFiles) => [modeFiles.modeName, modeFiles]));
        for (const indexMode of index) {
            const modeFiles = modeFilesByName.get(indexMode.name);
            if (modeFiles !== undefined) {
                this.validateModeFiles(indexMode.name, modeFiles, issues);
            }
        }

        return issues;
    }

    private validateModeFiles(modeName: string, modeFiles: StakeEngineStandaloneModeFiles, issues: ValidationIssue[]): void {
        if (modeFiles.csv.status === "missing") {
            issues.push({code: "stakeengine-standalone-csv-missing", severity: "error", message: `mode "${modeName}": lookup CSV file is missing.`, details: {modeName}});
        } else if (modeFiles.csv.status === "unreadable") {
            issues.push({
                code: "stakeengine-standalone-csv-unreadable",
                severity: "error",
                message: `mode "${modeName}": lookup CSV could not be read: ${modeFiles.csv.error}`,
                details: {modeName},
            });
        }
        if (modeFiles.books.status === "missing") {
            issues.push({code: "stakeengine-standalone-books-missing", severity: "error", message: `mode "${modeName}": books file is missing.`, details: {modeName}});
        } else if (modeFiles.books.status === "unreadable") {
            issues.push({
                code: "stakeengine-standalone-books-unreadable",
                severity: "error",
                message: `mode "${modeName}": books could not be read: ${modeFiles.books.error}`,
                details: {modeName},
            });
        } else if (modeFiles.books.status === "invalid") {
            issues.push({
                code: "stakeengine-standalone-books-invalid-zstd",
                severity: "error",
                message: `mode "${modeName}": books could not be decompressed: ${modeFiles.books.error}`,
                details: {modeName},
            });
        }
        if (modeFiles.csv.status !== "ok" || modeFiles.books.status !== "ok") {
            return;
        }

        const csvRows = this.parseCsvRows(modeName, modeFiles.csv.value, issues);
        const bookLines = this.parseBookLines(modeName, modeFiles.books.value, issues);
        if (csvRows === undefined || bookLines === undefined) {
            return;
        }

        if (csvRows.length === 0) {
            issues.push({
                code: "stakeengine-standalone-mode-outcomes-empty",
                severity: "error",
                message: `mode "${modeName}": the lookup CSV has no rows -- a mode must enumerate at least one outcome.`,
                details: {modeName},
            });
            return;
        }

        if (csvRows.length !== bookLines.length) {
            issues.push({
                code: "stakeengine-standalone-csv-books-count-mismatch",
                severity: "error",
                message: `mode "${modeName}": the lookup CSV has ${csvRows.length} row(s) but books has ${bookLines.length} line(s).`,
                details: {modeName},
            });
        }

        const csvById = new Map(csvRows.map((row) => [row.id, row]));
        const booksById = new Map(bookLines.map((line) => [line.id, line]));

        for (const [id, csvRow] of csvById) {
            const bookLine = booksById.get(id);
            if (bookLine === undefined) {
                issues.push({
                    code: "stakeengine-standalone-csv-books-id-set-mismatch",
                    severity: "error",
                    message: `mode "${modeName}": outcome id ${id} is in the lookup CSV but has no counterpart in books.`,
                    details: {modeName, id},
                });
                continue;
            }
            if (csvRow.payoutMultiplier !== bookLine.payoutMultiplier) {
                issues.push({
                    code: "stakeengine-standalone-csv-books-payout-multiplier-mismatch",
                    severity: "error",
                    message: `mode "${modeName}": outcome id ${id}'s lookup CSV payoutMultiplier (${csvRow.payoutMultiplier}) does not match its books payoutMultiplier (${bookLine.payoutMultiplier}).`,
                    details: {modeName, id},
                });
            }
        }
        for (const id of booksById.keys()) {
            if (!csvById.has(id)) {
                issues.push({
                    code: "stakeengine-standalone-csv-books-id-set-mismatch",
                    severity: "error",
                    message: `mode "${modeName}": outcome id ${id} is in books but has no counterpart in the lookup CSV.`,
                    details: {modeName, id},
                });
            }
        }
    }

    private parseCsvRows(modeName: string, csvLines: readonly string[], issues: ValidationIssue[]): StakeEngineStandaloneParsedCsvRow[] | undefined {
        const rows: StakeEngineStandaloneParsedCsvRow[] = [];
        const seenIds = new Set<number>();
        let sawError = false;

        csvLines.forEach((line, position) => {
            const row = parseStakeEngineStandaloneCsvLine(modeName, line, position, seenIds, issues);
            if (row === undefined) {
                sawError = true;
                return;
            }
            rows.push(row);
        });

        return sawError ? undefined : rows;
    }

    private parseBookLines(modeName: string, bookLines: readonly StakeEngineStandaloneBookLineResult[], issues: ValidationIssue[]): StakeEngineStandaloneParsedBookLine[] | undefined {
        const lines: StakeEngineStandaloneParsedBookLine[] = [];
        const seenIds = new Set<number>();
        let sawError = false;

        bookLines.forEach((lineResult, position) => {
            const line = parseStakeEngineStandaloneBookLine(modeName, lineResult, position, seenIds, issues);
            if (line === undefined) {
                sawError = true;
                return;
            }
            lines.push(line);
        });

        return sawError ? undefined : lines;
    }
}
