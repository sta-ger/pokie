[← Back to docs index](README.md)

# Paylines & Line Patterns

Two independent concerns combine to decide whether a payline wins:

- **Line definition** (`LinesDefinitionsDescribing`) — a **shape on the grid**: one row index per reel, e.g.
 `[1,1,1,1,1]` for the flat middle row, or `[0,1,2,1,0]` for a V-shape. Keyed by a `lineId` (string).
 Studio's Game design and Play screens display these row indexes from **1** (top row = 1); the JSON form and the
 PAR `Paylines` sheet store them **0-based**, and an exported PAR workbook records `Payline row basis: 0 = top row
 (0-based)` in its `Info` sheet.
- **Line pattern** (`LinesPatternsDescribing`) — a **0/1 mask over reel columns**, e.g. `[1,1,1,0,0]`. Given the
 symbols a definition picked out along a line, the pattern says which columns must match for that to count as a
 win — anchored left, anchored right, or scattered anywhere.

The same pattern set is tried against every line definition in a config — definitions describe geometry, patterns
describe matching/direction rules. See [Paytable & Win Calculation](paytable-and-wins.md) for exactly how they
combine during `calculateWin`.

## Line definitions

```ts
interface LinesDefinitionsDescribing {
 getLineDefinition(lineId: string): number[];
 getLinesIds(): string[];
}
```

- **`HorizontalLines(reelsNumber, reelsSymbolsNumber)`** — auto-generates one flat-row definition per row
 (`definitions[y] = [y, y,..., y]`). **Special case:** if `reelsSymbolsNumber === 3`, rows 0 and 1 are swapped
 after generation, so line id `"0"` is the **middle** row and `"1"` is the **top** row (classic slot convention
 where "line 1" runs through the middle). For any other row count, line ids map straight to row index.
- **`CustomLinesDefinitions`** — hand-authored paylines:
 ```ts
 setLineDefinition(lineId: string, definition: number[]): this // chainable
 getLineDefinition(lineId: string): number[] // [] if unset
 getLinesIds(): string[]
 fromMap(map: Record<string, number[]>): this // deep-cloned in
 toMap(): Record<string, number[]> // deep-cloned out
 ```
- **`LinesDefinitionsFor3x3` / `LinesDefinitionsFor5x3` / `LinesDefinitionsFor5x4`** — static preset tables of
 commonly-seen payline layouts: 11, 25, and 16 lines respectively, built from recognizable shape families (flat, V,
 M/W arch, staircase, zigzag, notch). Use these when your grid size matches exactly; otherwise use
 `HorizontalLines` or `CustomLinesDefinitions`.
- **`WaysDefinitions(reelsNumber, reelsSymbolsNumber)`** — models "ways to win" as fixed lines: every possible row
 combination across reels counts as a line (a symbol anywhere in each reel matches). Line ids here are just array
 indices, not meaningful identifiers, and the definition count is `reelsSymbolsNumber ** reelsNumber` (e.g. 4 rows ×
 5 reels = 1024 — the classic "1024 ways" games). Pair with `LeftToRightLinesPatterns` for the usual ways
 convention (match from reel 1). Watch the combinatorial growth for larger grids — for large "ways" games, prefer
 `WaysWinCalculator` (see [Paytable & Win Calculation](paytable-and-wins.md#ways-to-win)), which computes the same
 result without enumerating every line as a discrete combination.

```ts
import {CustomLinesDefinitions} from "@fromstan/pokie-core";

const lines = new CustomLinesDefinitions().setLineDefinition("0", [1, 1, 1, 1, 1]) // straight middle line.setLineDefinition("1", [0, 1, 2, 1, 0]); // V shape
```

## Line patterns

```ts
interface LinesPatternsDescribing { toArray(): number[][]; }
```

- **`LeftToRightLinesPatterns(reelsNumber, minimumWinningSymbols = 2)`** — contiguous runs anchored to reel 1,
 longest-first. For `reelsNumber=5`: `[1,1,1,1,1] → [1,1,1,1,0] → [1,1,1,0,0] → [1,1,0,0,0]`.
- **`RightToLeftLinesPatterns(reelsNumber, minimumWinningSymbols = 2)`** — same idea, mirrored, anchored to the last
 reel.
- **`ScatteredLinesPatterns(size, minimumWinningSymbols = 2)`** — symbols can match anywhere on the line, in any
 position, as long as at least `minimumWinningSymbols` positions match. Generates all `2^size` binary masks and
 keeps those with enough 1s set.

`minimumWinningSymbols` defaults to `2` for all three — but the *effective* minimum-to-win also depends on which
counts your `Paytable` actually has payouts for (see [Paytable & Win Calculation](paytable-and-wins.md)); changing
one without the other can silently shift what counts as a win.

```ts
import {LeftToRightLinesPatterns} from "@fromstan/pokie-core";

new LeftToRightLinesPatterns(5).toArray();
// [[1,1,1,1,1],[1,1,1,1,0],[1,1,1,0,0],[1,1,0,0,0]]
```

## Generated, visible and evaluated coordinates

Evaluation-local paylines and visible drawing coordinates: see the coordinate interface and connector support matrix.
