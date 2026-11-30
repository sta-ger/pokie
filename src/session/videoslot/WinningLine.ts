import type {WinningLineDescribing} from "./WinningLineDescribing.js";
import type {WinMultiplierBreakdown} from "./winevaluation/WinMultiplierBreakdown.js";

export class WinningLine<T extends string | number | symbol = string> implements WinningLineDescribing<T> {
    private readonly winAmount: number;
    private readonly definition: number[];
    private readonly pattern: number[];
    private readonly lineId: string;
    private readonly symbolsPositions: number[];
    private readonly wildSymbolsPositions: number[];
    private readonly symbolId: T;
    private readonly metadata: Record<string, unknown>;
    private readonly multiplierBreakdown: WinMultiplierBreakdown[];

    constructor(
        winAmount: number,
        definition: number[],
        pattern: number[],
        lineId: string,
        symbolsPositions: number[],
        wildSymbolsPositions: number[],
        symbolId: T,
        metadata: Record<string, unknown> = {},
        multiplierBreakdown: WinMultiplierBreakdown[] = [],
    ) {
        this.winAmount = winAmount;
        this.definition = [...definition];
        this.pattern = [...pattern];
        this.lineId = lineId;
        this.symbolsPositions = [...symbolsPositions];
        this.wildSymbolsPositions = [...wildSymbolsPositions];
        this.symbolId = symbolId;
        this.metadata = {...metadata};
        this.multiplierBreakdown = multiplierBreakdown.map((breakdown) => ({
            ...breakdown,
            positions: breakdown.positions.map((position) => [...position]),
            values: [...breakdown.values],
        }));
    }

    public getDefinition(): number[] {
        return [...this.definition];
    }

    public getSymbolId(): T {
        return this.symbolId;
    }

    public getLineId(): string {
        return this.lineId;
    }

    public getSymbolsPositions(): number[] {
        return [...this.symbolsPositions];
    }

    public getWildSymbolsPositions(): number[] {
        return [...this.wildSymbolsPositions];
    }

    public getWinAmount(): number {
        return this.winAmount;
    }

    public getPattern(): number[] {
        return this.pattern;
    }

    public getMetadata(): Record<string, unknown> {
        return {...this.metadata};
    }

    public getMultiplierBreakdown(): WinMultiplierBreakdown[] {
        return this.multiplierBreakdown.map((breakdown) => ({
            ...breakdown,
            positions: breakdown.positions.map((position) => [...position]),
            values: [...breakdown.values],
        }));
    }
}
