import type {WinAmountDetermining} from "../WinAmountDetermining.js";
import type {WinMultiplierBreakdown} from "./winevaluation/WinMultiplierBreakdown.js";

export interface WinningLineDescribing<T extends string | number | symbol = string> extends WinAmountDetermining {
    getDefinition(): number[];

    getPattern(): number[];

    getSymbolId(): T;

    getLineId(): string;

    getSymbolsPositions(): number[];

    getWildSymbolsPositions(): number[];

    /**
     * Optional explanation payload for custom line calculators. It is copied into the
     * LineWinComponent metadata, so a client/report can explain why a line paid more than the
     * authored paytable entry without replacing the whole win calculator.
     */
    getMetadata?(): Record<string, unknown>;

    /** Optional multiplier explanation; copied into the LineWinComponent. */
    getMultiplierBreakdown?(): WinMultiplierBreakdown[];
}
