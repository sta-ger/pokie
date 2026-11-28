import type {PaytableRow} from "./paytableData";

export type ParsedPaytablePaste =
    | {status: "ok"; rows: PaytableRow[]; skippedHeader: boolean}
    | {status: "error"; errors: string[]; rows: PaytableRow[]; skippedHeader: boolean};

function cells(line: string): string[] {
    // Spreadsheet copies are usually tab-separated; hand-written lists are comma-separated. A
    // quoted comma inside a symbol id is rare, but stripping the surrounding quotes keeps a paste
    // from Excel from carrying them into the blueprint.
    const separator = line.includes("\t") ? "\t" : ",";
    return line.split(separator).map((cell) => cell.trim().replace((/^"(.*)"$/), "$1").trim());
}

function parsePositiveInteger(text: string): number | undefined {
    if (!(/^\d+$/).test(text)) return undefined;
    const value = Number(text);
    return Number.isSafeInteger(value) ? value : undefined;
}

/**
 * Parse a producer-friendly spreadsheet paste with three columns: symbol, match count, payout.
 * A header row is accepted and skipped. The parser is strict about duplicate keys and unknown
 * symbols because silently dropping a row from a paytable is much worse than making the author
 * fix the paste before replacing the table.
 */
export function parsePaytablePaste(text: string, symbols: readonly string[], maxMatchCount: number): ParsedPaytablePaste {
    const knownSymbols = new Set(symbols);
    const rows: PaytableRow[] = [];
    const errors: string[] = [];
    const seen = new Set<string>();
    let skippedHeader = false;
    const nonEmpty = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
    nonEmpty.forEach((line, index) => {
        const fields = cells(line);
        if (fields.length !== 3) {
            errors.push(`Line ${index + 1}: expected three columns (symbol, match count, payout), found ${fields.length}.`);
            return;
        }
        const [symbolId, matchCountText, payoutText] = fields as [string, string, string];
        const matchCount = parsePositiveInteger(matchCountText);
        const payout = Number(payoutText);
        const header = index === 0 && matchCount === undefined && !knownSymbols.has(symbolId);
        if (header && (/symbol/i).test(symbolId) && (/match|count/i).test(matchCountText) && (/payout|multiplier|pay/i).test(payoutText)) {
            skippedHeader = true;
            return;
        }
        if (!knownSymbols.has(symbolId)) {
            errors.push(`Line ${index + 1}: "${symbolId}" is not one of this design's symbols.`);
            return;
        }
        if (matchCount === undefined || matchCount < 2) {
            errors.push(`Line ${index + 1}: match count must be a whole number of at least 2.`);
            return;
        }
        if (matchCount > maxMatchCount) {
            errors.push(`Line ${index + 1}: match count ${matchCount} exceeds the ${maxMatchCount} reels in this layout.`);
            return;
        }
        if (payoutText.length === 0 || !Number.isFinite(payout) || payout < 0) {
            errors.push(`Line ${index + 1}: payout must be a non-negative number.`);
            return;
        }
        const key = `${symbolId}\u0000${matchCount}`;
        if (seen.has(key)) {
            errors.push(`Line ${index + 1}: duplicate ${symbolId} × ${matchCount} payout.`);
            return;
        }
        seen.add(key);
        rows.push({symbolId, matchCount, payout});
    });
    if (nonEmpty.length === 0) errors.push("Paste at least one paytable row.");
    if (rows.length === 0 && errors.length === 0) errors.push("Paste at least one paytable row.");
    return errors.length === 0
        ? {status: "ok", rows, skippedHeader}
        : {status: "error", errors, rows, skippedHeader};
}
