import {InvalidJsonValueError} from "../../json/InvalidJsonValueError.js";
import {toCanonicalJson} from "../../json/toCanonicalJson.js";
import type {RoundRecord} from "../../roundrecord/RoundRecord.js";
import type {ValidationIssue} from "../../validation/ValidationIssue.js";
import type {StakeEngineBookLineExtras, StakeEngineBookLineExtrasProjecting} from "../StakeEngineBookLineExtrasProjecting.js";

const RESERVED_BOOK_LINE_KEYS = ["id", "events", "payoutMultiplier"] as const;

type ExtrasResolution = {
    readonly extras?: StakeEngineBookLineExtras;
    readonly issue?: ValidationIssue;
};

// Shared by StakeEngineExporter and StakeEngineBundleStreamingExporter, so the in-memory and streaming paths
// can never disagree about reserved keys, JSON safety or the shape of a blocking diagnostics object.
export function resolveStakeEngineBookLineExtras<T extends string | number>(
    projector: StakeEngineBookLineExtrasProjecting<T> | undefined,
    record: RoundRecord<T>,
    context: {readonly cost: number; readonly modeName: string; readonly outcomeId: string},
): ExtrasResolution {
    if (projector === undefined) return {};
    let extras: StakeEngineBookLineExtras | undefined;
    try {
        extras = projector.project(record, {cost: context.cost});
    } catch (error) {
        return {
            issue: {
                code: "stakeengine-outcome-book-extras-invalid",
                severity: "error",
                message: `mode "${context.modeName}": outcome "${context.outcomeId}": book-line extras projector failed: ${error instanceof Error ? error.message : String(error)}`,
                details: {modeName: context.modeName, id: context.outcomeId},
            },
        };
    }
    if (extras === undefined) return {};
    const reserved = RESERVED_BOOK_LINE_KEYS.filter((key) => Reflect.getOwnPropertyDescriptor(extras, key) !== undefined);
    if (reserved.length > 0) {
        return {
            issue: {
                code: "stakeengine-outcome-book-extras-reserved-key",
                severity: "error",
                message: `mode "${context.modeName}": outcome "${context.outcomeId}": book-line extras may not define reserved key(s) ${reserved.map((key) => `"${key}"`).join(", ")}.`,
                details: {modeName: context.modeName, id: context.outcomeId, reservedKeys: reserved},
            },
        };
    }
    try {
        toCanonicalJson(extras);
    } catch (error) {
        return {
            issue: {
                code: "stakeengine-outcome-book-extras-not-json-safe",
                severity: "error",
                message: `mode "${context.modeName}": outcome "${context.outcomeId}": book-line extras are not JSON-safe: ${error instanceof InvalidJsonValueError ? error.message : String(error)}`,
                details: {modeName: context.modeName, id: context.outcomeId},
            },
        };
    }
    return {extras};
}
