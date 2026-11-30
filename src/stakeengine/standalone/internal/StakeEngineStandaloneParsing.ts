import type {ValidationIssue} from "../../../validation/ValidationIssue.js";
import type {StakeEngineEvent} from "../../StakeEngineEvent.js";
import {parseStakeEngineOutcomeId} from "../../internal/parseStakeEngineOutcomeId.js";
import {resolveSafeStakeEngineFilePath} from "../../internal/resolveSafeStakeEngineFilePath.js";
import type {StakeEngineStandaloneBookLineResult} from "../StakeEngineStandaloneBundle.js";

// Parsing primitives shared by the in-memory StakeEngineStandaloneValidator and the streaming analyzer.
// Keeping the exact issue codes/messages here is what lets `pokie report` stream a large mode without
// silently relaxing the validation contract of the existing all-in-memory reader.

export type StakeEngineStandaloneParsedIndexMode = {
    readonly name: string;
    readonly cost: number;
    readonly events: string;
    readonly weights: string;
};

export type StakeEngineStandaloneParsedCsvRow = {
    readonly id: number;
    readonly weight: bigint;
    readonly payoutMultiplier: number;
};

export type StakeEngineStandaloneParsedBookLine = {
    readonly id: number;
    readonly payoutMultiplier: number;
    readonly events: readonly StakeEngineEvent[];
};

const MODE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

function isFinitePositiveNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isSafeNonNegativeInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validateModeName(modeName: unknown, position: number, seenNames: Map<string, string>, issues: ValidationIssue[]): boolean {
    if (typeof modeName !== "string" || modeName.trim().length === 0 || !MODE_NAME_PATTERN.test(modeName)) {
        issues.push({
            code: "stakeengine-standalone-mode-name-invalid",
            severity: "error",
            message: `index.json modes[${position}] has an invalid name (${JSON.stringify(modeName)}); must be a non-empty string matching [A-Za-z0-9_-]+.`,
            details: {position, modeName},
        });
        return false;
    }

    const lowerName = modeName.toLowerCase();
    const existing = seenNames.get(lowerName);
    if (existing === undefined) {
        seenNames.set(lowerName, modeName);
        return true;
    }

    if (existing === modeName) {
        issues.push({
            code: "stakeengine-standalone-duplicate-mode-name",
            severity: "error",
            message: `index.json has more than one mode named "${modeName}".`,
            details: {modeName},
        });
    } else {
        issues.push({
            code: "stakeengine-standalone-mode-name-case-collision",
            severity: "error",
            message: `index.json has modeNames "${modeName}" and "${existing}", which differ only in case and would collide on a case-insensitive filesystem.`,
            details: {modeName, collidesWith: existing},
        });
    }
    return false;
}

function validateModeFilename(
    stakeDir: string,
    modeName: string,
    field: "events" | "weights",
    fileName: unknown,
    seenPaths: Map<string, {modeName: string; field: "events" | "weights"}>,
    issues: ValidationIssue[],
): boolean {
    if (typeof fileName !== "string" || fileName.trim().length === 0) {
        issues.push({
            code: "stakeengine-standalone-mode-filename-unsafe",
            severity: "error",
            message: `mode "${modeName}"'s "${field}" filename (${JSON.stringify(fileName)}) must be a non-empty string.`,
            details: {modeName, field},
        });
        return false;
    }

    const resolvedPath = resolveSafeStakeEngineFilePath(stakeDir, fileName);
    if (resolvedPath === undefined) {
        issues.push({
            code: "stakeengine-standalone-mode-filename-unsafe",
            severity: "error",
            message: `mode "${modeName}"'s "${field}" filename (${JSON.stringify(fileName)}) is not a safe filename -- absolute paths, ".."/nested paths, and anything resolving outside the directory are refused.`,
            details: {modeName, field},
        });
        return false;
    }

    const key = resolvedPath.toLowerCase();
    const existing = seenPaths.get(key);
    if (existing !== undefined) {
        issues.push({
            code: "stakeengine-standalone-filename-reused",
            severity: "error",
            message: `"${fileName}" is used by more than one mode/field: mode "${existing.modeName}"'s "${existing.field}", and mode "${modeName}"'s "${field}".`,
            details: {fileName, modeName, field, reusedFrom: existing.modeName},
        });
        return false;
    }
    seenPaths.set(key, {modeName, field});
    return true;
}

export function parseStakeEngineStandaloneIndex(stakeDir: string, rawIndex: unknown, issues: ValidationIssue[]): StakeEngineStandaloneParsedIndexMode[] | undefined {
    if (typeof rawIndex !== "object" || rawIndex === null || !Array.isArray((rawIndex as {modes?: unknown}).modes)) {
        issues.push({code: "stakeengine-standalone-index-malformed", severity: "error", message: 'index.json must be {"modes": [...]}.'});
        return undefined;
    }

    const rawModes = (rawIndex as {modes: unknown[]}).modes;
    if (rawModes.length === 0) {
        issues.push({code: "stakeengine-standalone-index-malformed", severity: "error", message: "index.json's modes array must not be empty."});
        return undefined;
    }

    const seenNames = new Map<string, string>();
    const seenPaths = new Map<string, {modeName: string; field: "events" | "weights"}>();
    const modes: StakeEngineStandaloneParsedIndexMode[] = [];
    let sawError = false;

    rawModes.forEach((rawMode, position) => {
        if (typeof rawMode !== "object" || rawMode === null) {
            issues.push({code: "stakeengine-standalone-index-malformed", severity: "error", message: `index.json modes[${position}] must be an object.`, details: {position}});
            sawError = true;
            return;
        }

        const mode = rawMode as {name?: unknown; cost?: unknown; events?: unknown; weights?: unknown};
        if (!validateModeName(mode.name, position, seenNames, issues)) {
            sawError = true;
            return;
        }
        const modeName = mode.name as string;

        if (!isFinitePositiveNumber(mode.cost)) {
            issues.push({
                code: "stakeengine-standalone-mode-cost-invalid",
                severity: "error",
                message: `mode "${modeName}": index.json's cost (${JSON.stringify(mode.cost)}) must be a finite number > 0.`,
                details: {modeName},
            });
            sawError = true;
            return;
        }

        const eventsOk = validateModeFilename(stakeDir, modeName, "events", mode.events, seenPaths, issues);
        const weightsOk = validateModeFilename(stakeDir, modeName, "weights", mode.weights, seenPaths, issues);
        if (!eventsOk || !weightsOk) {
            sawError = true;
            return;
        }

        modes.push({name: modeName, cost: mode.cost as number, events: mode.events as string, weights: mode.weights as string});
    });

    return sawError ? undefined : modes;
}

export function parseStakeEngineStandaloneCsvLine(
    modeName: string,
    line: string,
    position: number,
    seenIds: Set<number>,
    issues: ValidationIssue[],
): StakeEngineStandaloneParsedCsvRow | undefined {
    const fields = line.split(",");
    if (fields.length !== 3) {
        issues.push({
            code: "stakeengine-standalone-csv-malformed-row",
            severity: "error",
            message: `mode "${modeName}": lookup CSV row ${position} ("${line}") must contain exactly 3 comma-separated fields: id, weight, payoutMultiplier.`,
            details: {modeName, position},
        });
        return undefined;
    }

    const [idField, weightField, payoutMultiplierField] = fields;
    const id = parseStakeEngineOutcomeId(idField);
    if (id === undefined) {
        issues.push({
            code: "stakeengine-standalone-outcome-id-not-integer",
            severity: "error",
            message: `mode "${modeName}": lookup CSV row ${position}'s id ("${idField}") is not a canonical non-negative safe integer string (0 through 9007199254740991).`,
            details: {modeName, position},
        });
        return undefined;
    }
    if (seenIds.has(id)) {
        issues.push({
            code: "stakeengine-standalone-duplicate-csv-id",
            severity: "error",
            message: `mode "${modeName}": outcome id ${id} appears more than once in the lookup CSV.`,
            details: {modeName, id},
        });
        return undefined;
    }
    seenIds.add(id);

    const weight = (/^\d+$/).test(weightField) ? BigInt(weightField) : BigInt(0);
    if (weight <= BigInt(0) || weight > BigInt("18446744073709551615")) {
        issues.push({
            code: "stakeengine-standalone-outcome-weight-not-positive-integer",
            severity: "error",
            message: `mode "${modeName}": outcome ${id}'s weight (${weightField}) is not a positive uint64 integer.`,
            details: {modeName, id},
        });
        return undefined;
    }

    const payoutMultiplier = Number(payoutMultiplierField);
    if (!(/^\d+$/).test(payoutMultiplierField) || !isSafeNonNegativeInteger(payoutMultiplier)) {
        issues.push({
            code: "stakeengine-standalone-outcome-payout-multiplier-not-safe-integer",
            severity: "error",
            message: `mode "${modeName}": outcome ${id}'s lookup CSV payoutMultiplier (${payoutMultiplierField}) is not a non-negative safe integer.`,
            details: {modeName, id},
        });
        return undefined;
    }

    return {id, weight, payoutMultiplier};
}

export function parseStakeEngineStandaloneBookLine(
    modeName: string,
    lineResult: StakeEngineStandaloneBookLineResult,
    position: number,
    seenIds: Set<number>,
    issues: ValidationIssue[],
): StakeEngineStandaloneParsedBookLine | undefined {
    if (lineResult.status === "invalid") {
        issues.push({
            code: "stakeengine-standalone-books-invalid-json-line",
            severity: "error",
            message: `mode "${modeName}": books line ${position} is not valid JSON: ${lineResult.error}`,
            details: {modeName, position},
        });
        return undefined;
    }

    const rawLine = lineResult.value;
    if (
        typeof rawLine !== "object" ||
        rawLine === null ||
        typeof (rawLine as {id?: unknown}).id !== "number" ||
        !Array.isArray((rawLine as {events?: unknown}).events) ||
        typeof (rawLine as {payoutMultiplier?: unknown}).payoutMultiplier !== "number"
    ) {
        issues.push({
            code: "stakeengine-standalone-books-malformed-line",
            severity: "error",
            message: `mode "${modeName}": books line ${position} is not {"id": number, "events": array, "payoutMultiplier": number}.`,
            details: {modeName, position},
        });
        return undefined;
    }

    const {id, payoutMultiplier, events} = rawLine as {id: number; payoutMultiplier: number; events: readonly unknown[]};
    if (!validateStakeEngineStandaloneEvents(modeName, position, events, issues)) {
        return undefined;
    }
    if (!isSafeNonNegativeInteger(id)) {
        issues.push({
            code: "stakeengine-standalone-outcome-id-not-integer",
            severity: "error",
            message: `mode "${modeName}": books line ${position}'s id (${id}) is not a non-negative safe integer.`,
            details: {modeName, position},
        });
        return undefined;
    }
    if (seenIds.has(id)) {
        issues.push({
            code: "stakeengine-standalone-duplicate-book-id",
            severity: "error",
            message: `mode "${modeName}": outcome id ${id} appears more than once in books.`,
            details: {modeName, id},
        });
        return undefined;
    }
    seenIds.add(id);

    if (!isSafeNonNegativeInteger(payoutMultiplier)) {
        issues.push({
            code: "stakeengine-standalone-outcome-payout-multiplier-not-safe-integer",
            severity: "error",
            message: `mode "${modeName}": outcome ${id}'s books payoutMultiplier (${payoutMultiplier}) is not a non-negative safe integer.`,
            details: {modeName, id},
        });
        return undefined;
    }

    return {
        id,
        payoutMultiplier,
        events: events as StakeEngineStandaloneParsedBookLine["events"],
    };
}

// Every element of a books line's "events" array must be a StakeEngineEvent-shaped object -- a non-null,
// non-array object carrying a string "type" and a numeric "index" -- since StakeEngineStandaloneAnalyzer feeds
// each one straight into a StakeEngineEventClassifying (the default classifier reads event.type unconditionally
// and would throw on null/primitive/array). Rejecting these here, with the offending events[position] pinned in
// the diagnostic, is what lets the reader trust its own {status:"ok"} events cast and keeps classification safe.
export function validateStakeEngineStandaloneEvents(
    modeName: string,
    position: number,
    events: readonly unknown[],
    issues: ValidationIssue[],
): boolean {
    let sawError = false;
    events.forEach((event, eventIndex) => {
        if (
            typeof event !== "object" ||
            event === null ||
            Array.isArray(event) ||
            typeof (event as {type?: unknown}).type !== "string" ||
            typeof (event as {index?: unknown}).index !== "number"
        ) {
            issues.push({
                code: "stakeengine-standalone-books-malformed-event",
                severity: "error",
                message: `mode "${modeName}": books line ${position}'s events[${eventIndex}] (${JSON.stringify(event)}) is not a valid event object {"index": number, "type": string}.`,
                details: {modeName, position, eventIndex},
            });
            sawError = true;
        }
    });
    return !sawError;
}
