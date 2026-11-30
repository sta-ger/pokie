import type {ValidationIssue} from "../../validation/ValidationIssue.js";
import type {StakeEngineStandaloneAnalysis} from "./StakeEngineStandaloneAnalysis.js";

// Streaming counterpart to StakeEngineOutcomeSourceReadResult. It deliberately never exposes a mode's
// outcomes array: a caller that asked for streaming analysis gets exactly the aggregate metrics/event
// breakdown it needs, not a second materialization of the whole source. "analysis" is absent whenever an
// error-level issue was found, matching the existing reader's all-or-nothing discipline.
export type StakeEngineStandaloneStreamingAnalysisResult = {
    readonly stakeDir: string;
    readonly issues: readonly ValidationIssue[];
    readonly analysis?: StakeEngineStandaloneAnalysis;
};

// Optional capability implemented by StakeEngineOutcomeSourceReader. Kept separate from
// StakeEngineOutcomeSourceReading so existing third-party readers/mocks remain source-compatible while
// callers that need bounded memory can feature-detect it.
export interface StakeEngineOutcomeSourceStreamingReading {
    analyzeFromDirectory(stakeDir: string): Promise<StakeEngineStandaloneStreamingAnalysisResult>;
}

export function isStakeEngineOutcomeSourceStreamingReading(value: unknown): value is StakeEngineOutcomeSourceStreamingReading {
    return typeof value === "object" && value !== null && typeof (value as {analyzeFromDirectory?: unknown}).analyzeFromDirectory === "function";
}
