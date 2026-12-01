[← Back to docs index](README.md)

# Stake Engine Import

`stakeengine/` also imports a Stake Engine export directory (`index.json`, per-mode lookup CSV, per-mode
zstd-compressed JSONL books, and its own sibling `pokie-info.json`) back into one
[`WeightedOutcomeLibrary`](weighted-outcome-library.md) per mode — the reverse of
[Stake Engine Export](stake-engine-export.md). Like every exporter/importer in the project, it never introduces
a second calculation path: every reconstructed number already existed in the Stake export, converted back, never
guessed.

## Lossy vs. lossless — read this before anything else

Stake's own `index.json`/CSV/books never store `RoundRecord.roundId`, the real per-round win breakdown
(individual line/cluster wins, positions, multiplier breakdowns), or `origin.pokieVersion` (the `pokie`
version that *built* the original record, as opposed to the info file's own `pokieVersion`, the version that
*ran the export*) — these three are genuinely unrecoverable, by design of the Stake format itself, not a gap in
this importer. Rather than invent plausible-looking stand-ins, the importer uses clearly disclosed substitutes:

| Field | What happens on import |
|---|---|
| `roundId` | synthesized deterministically as `` `stakeengine-import:<modeName>:<id>` `` |
| `wins` | one synthetic win component per step with `totalWin > 0`, flagged via `metadata.stakeEngineImportSynthetic: true` — see below |
| `origin.pokieVersion` | substituted with `pokie-info.json`'s own `pokieVersion` |
| game-specific top-level extras (`criteria`, `state`, …) | read off the book line but ignored; not reconstructed into the `RoundRecord`, so a generic re-export drops them (see [game-specific book-line fields](stake-engine-export.md#game-specific-book-line-fields)) |

Within the supported format, Stake-facing outcome IDs, weights and raw integer payout multipliers
round-trip exactly. Package fields (`cost`, `betMode`, `stake`, `libraryId`, game and config identity)
are saved. Reconstructed native fractional ratios and currency amounts are binary64 approximations;
their floating-point bits need not match the original native objects. Each accepted reversal must
reproduce the original raw Stake integer under the shared forward calculation.

**Do not expect `computeWeightedOutcomeLibraryHash(importedLibrary)` to match `pokie-info.json`'s own recorded
`libraryHash`** — it won't, because `roundId`/`wins`/`origin.pokieVersion` differ from the original by design.
`StakeEngineImporter` reports this as an expected, informational `stakeengine-import-library-hash-differs-from-manifest`
issue on every successful mode, not a warning or error.

### The real round-trip property

Since the original pre-export library can't be reproduced bit-for-bit, don't test for that. The property that
**does** hold, and is what this importer is actually for:

```
stakeDir → import → re-export (same modeName/cost) → byte-identical index.json/lookup_*.csv/books_*.jsonl.zst
```

This holds because: outcome ids/weights/payoutMultiplier survive exactly (integer, reversed without hidden
rounding — see below); the reconstructed events, when re-projected by `StakeEngineRoundEventsProjector`, reproduce
the exact same event sequence that was read from the books; and `betMode`/`stake`/`cost`/provenance/`libraryId`
come back exactly from the info file. `StakeEngineImportResult.modes` is typed as `StakeEngineExportModeInput<T>[]`
— the exporter's own input type — specifically so this round trip is a one-line operation, both in code and from
the CLI (`pokie import <stakeDir>` writes exactly what `pokie build --target stakeAdapter` reads back in).

## `pokie-info.json` is required

Import only ever round-trips a directory produced by `pokie build --target stakeAdapter` — there is no path for
importing a hand-crafted or foreign Stake package with caller-supplied fallback fields. Without a recognized
info file (`generatedBy` identifies POKIE's connector export), `betMode`/`stake`/`origin`/`libraryId` are genuinely
unrecoverable, and reporting `stakeengine-import-manifest-missing`/`stakeengine-import-manifest-unrecognized`
is the honest outcome — not inventing stand-in values for them.

## Stake unit reversal — explicit, never rounded

The forward conversion is `stakeUnits = ratio * cost * 100` (see [Stake Engine Export](stake-engine-export.md#stake-unit-conversion--explicit-never-rounded)).
Reversal first evaluates `stakeUnits / cost / 100`, retaining established successful results.
If an intermediate rounding error prevents exact forward recovery, it also tries
`stakeUnits / (cost * 100)` and `(stakeUnits / 100) / cost`. Every candidate is checked by the
shared forward conversion; no rounding or clamping is applied. This supports one raw unit at cost 3
as a native approximation of 1/300. A value with no accepted candidate, such as seven units at cost 1,
remains `stakeengine-import-payout-multiplier-not-invertible`/`stakeengine-import-win-amount-not-invertible`.
That rejection can reflect a binary64 representability limit as well as malformed edits; it does
not by itself prove file corruption. Positive native payouts that underflow to zero during forward
scaling are rejected before publication.

## Reconstructing events: a single forward scan

A book line's `events` were produced by `StakeEngineRoundEventsProjector` in an exact, deterministic order:
`[reveal, stepFeature*, win?]` repeated per step, then `roundOnlyFeature*`, then exactly one `finalWin`, always
last. `StakeEngineRoundEventsImporter` reverses this with a single scan, no lookahead:

| Stake event | Reconstructed as |
|---|---|
| `{type: "reveal", board}` | opens a new step, `screen: board` |
| `{type: "win", amount}` | closes that step's own feature-collecting window, sets `totalWin` (amount reversed to raw currency) |
| any other type | a feature event (`{type, data}}`, `data` reconstructed from every key except `index`/`type` — the exact inverse of the forward projector's `{...data, type}` spread) — attributed to the currently-open step if its window hasn't closed yet, otherwise to the round |
| `{type: "finalWin", amount, payoutMultiplier}` | closes the round: reversed `totalWin`/`payoutMultiplier` (`amount`/`payoutMultiplier` must be numerically equal, exactly as the forward projector always writes them), cross-checked against the sum of the reconstructed steps' own `totalWin` |

`data` is rebuilt into an `Object.create(null)` object, not a plain `{}` — the same convention `toCanonicalJson`
itself uses, and for the same reason: a source event field literally named `"__proto__"` is a genuine own
property once `JSON.parse` reads it off a real books line, and a plain `{}`'s inherited `Object.prototype.__proto__`
accessor would silently reinterpret an assignment to that key as reassigning the new object's own prototype
instead of storing the value — losing the key entirely. A null-prototype object has no such accessor to
intercept the assignment, so every key, including `"__proto__"`, becomes a real own data property.

`"reveal"`/`"win"`/`"finalWin"` are reserved structural markers in this encoding — `StakeEngineRoundEventsProjector`
now rejects, at export time, any `RoundRecordFeatureEvent` whose own `type` is one of those three (rename the
feature event before exporting). This closes what used to be a real ambiguity: it can no longer occur for anything
this package itself exports. One disclosed, pre-existing limitation remains, and isn't fixable by the importer:

- A step's own feature-collecting window closes on its own `"win"` event, or — for every step but the last — on
 the *next* step's `"reveal"` regardless of win. The **last** step has neither signal if it never wins: any
 feature events between its `"reveal"` and the round's `"finalWin"` are then genuinely ambiguous between "the
 last step's own features" and "round-level-only features" (the event stream carries no explicit count of how
 many features belong to a step). This never affects a round whose last step has a nonzero win.

## Reconstructing `wins`: one synthetic component per step

`RoundRecordValidator`/`buildRoundStepRecord` both require `totalWin` to exactly equal the sum of
`wins[].winAmount` — there is no way to build a valid step with `totalWin > 0` and empty `wins`. Since the real
win breakdown is gone, the importer builds exactly one placeholder `WinComponent` per step with a nonzero
`totalWin`, carrying just the recovered amount:

```ts
export const STAKE_ENGINE_IMPORT_SYNTHETIC_METADATA_KEY = "stakeEngineImportSynthetic";
```

Its `winningPositions` is deliberately empty (never invented positions that were never real) and its `metadata`
always carries `{stakeEngineImportSynthetic: true}` — the documented way to tell a reconstructed win apart from
a real one downstream. This is the one place the importer knowingly fabricates structure (not data) to satisfy
`RoundRecord`'s own invariants; it's never mistaken for a real win breakdown.

## Path safety — closed against traversal

Every filename this importer ever reads is attacker-controlled data (it comes straight out of `index.json`'s
`weights`/`events` fields or the info file's own mode entries), so none of it is ever handed to `fs` calls as-is.
`resolveSafeStakeEngineFilePath(stakeDir, fileName)` rejects an absolute path, any `..`/`.` segment, any `/`or
`\` inside the name, and anything where `path.basename(fileName) !== fileName` — then, after resolving, requires
the resolved file's parent directory to be exactly `stakeDir` itself (never a sibling, never a nested
subdirectory reached some other way). A filename that fails this check is reported as
`stakeengine-import-mode-filename-unsafe` and the file is never opened — not even to check whether it exists.
The same helper defends `modeName` a second time on the way out, before `StakeEngineImportWriter` ever
constructs a `libraries/<modeName>.json` path, so a hand-built `StakeEngineImportResult` that bypassed the
importer entirely still can't write outside `libraries/`.

Beyond bare path safety, a mode's own `weights`/`events` filename must match Stake's naming convention
*exactly* — the same one `StakeEngineExporter` itself always writes: a mode named `"base"` must use
`"lookup_base.csv"`/`"books_base.jsonl.zst"`, checked independently in both `index.json` and
`pokie-info.json` (mismatch reported as `stakeengine-import-mode-filename-mismatch`). Since mode names are
already required unique (including case-insensitively — see above), this makes filename reuse structurally
unreachable between two validly-named modes; `StakeEngineImportValidator` still tracks every filename it sees
explicitly and reports a dedicated `stakeengine-import-filename-reused` / `stakeengine-import-filename-case-collision`
diagnostic rather than relying on that as an implicit side effect. One consequence: `index.json` and the
info file disagreeing on a mode's own `events`/`weights` filename (while both are otherwise valid) is no longer
reachable either — whichever file's filename doesn't match its own naming convention is rejected first, with a
more specific diagnostic than a bare mismatch would have been.

## Source provenance

Every successful import carries a `sourceProvenance` alongside its `modes` — the SHA-256 of every raw file this
importer actually read, computed over the exact bytes on disk, before any parsing or zstd decompression:

```ts
type StakeEngineImportSourceProvenance = {
 indexHash: string; // sha256:<hex>, of the raw index.json bytes
 infoHash: string; // sha256:<hex>, of the raw pokie-info.json bytes
 modes: {modeName: string; csvHash: string; booksHash: string}[]; // per mode, of the raw CSV/books.jsonl.zst bytes
};
```

`pokie import`'s CLI writer persists this as `<outDir>/source-provenance.json` whenever it's present,
so the exact Stake source bytes an import was built from stay traceable after the fact.

These hashes come from the exact same buffers the importer already read once to parse/decompress and build
from — never a second, later read of whatever happens to be on disk by then. A file that changed on disk
between the initial read and hash computation could otherwise make `sourceProvenance` describe bytes that were
never actually used to build the result; capturing the buffer at the only point this importer ever touches the
filesystem closes that gap entirely, rather than just making it unlikely.

## Validation

Two layers, mirroring the exporter's own "validate everything before building" discipline.

**Structural, cross-file** (`StakeEngineImportValidator`, pure/in-memory — never touches disk itself):

| Code | Meaning |
|---|---|
| `stakeengine-import-index-missing` / `stakeengine-import-index-unreadable` / `stakeengine-import-index-invalid-json` | `index.json` doesn't exist / couldn't be read / doesn't parse as JSON |
| `stakeengine-import-index-malformed` | `index.json` parses but doesn't match `{modes: [{name, cost, events, weights}]}` (wrong types, empty `modes`) |
| `stakeengine-import-mode-name-invalid` | a mode's `name` is missing, empty, or outside `[A-Za-z0-9_-]+` — the exact rule the exporter itself enforces |
| `stakeengine-import-duplicate-mode-name` / `stakeengine-import-mode-name-case-collision` | two modes share the same name, or names differ only by case (`"Base"` vs `"base"`) |
| `stakeengine-import-mode-cost-invalid` / `stakeengine-import-mode-stake-invalid` | a `cost`/`stake` isn't a finite positive number |
| `stakeengine-import-mode-filename-unsafe` | a mode's `weights`/`events` filename (in `index.json` or the info file) is absolute, contains `..`, contains a path separator, or otherwise resolves outside `stakeDir` — see "Path safety" above |
| `stakeengine-import-mode-filename-mismatch` | a mode's `weights`/`events` filename doesn't exactly match `lookup_<name>.csv`/`books_<name>.jsonl.zst` |
| `stakeengine-import-filename-reused` / `stakeengine-import-filename-case-collision` | two modes' `weights`/`events` filenames are exactly the same, or differ only in case |
| `stakeengine-import-manifest-missing` / `stakeengine-import-manifest-unreadable` / `stakeengine-import-manifest-invalid-json` | `pokie-info.json` doesn't exist / couldn't be read / doesn't parse as JSON |
| `stakeengine-import-manifest-unrecognized` | it parses but was not written by POKIE's connector export, or its `modes` isn't an array |
| `stakeengine-import-manifest-schema-version-unsupported` | its `schemaVersion` isn't the currently supported one |
| `stakeengine-import-manifest-field-invalid` | a required top-level info field (`game`, `pokieVersion`, `generatedAt`, `files`,...) is missing or the wrong type |
| `stakeengine-import-manifest-mode-field-invalid` / `stakeengine-import-manifest-library-id-invalid` / `stakeengine-import-manifest-library-hash-invalid` / `stakeengine-import-manifest-outcome-count-invalid` | an info mode entry, or one of its `libraryId`/`libraryHash`/`outcomeCount` fields specifically, is missing or malformed (`libraryHash` must match `^sha256:[0-9a-f]{64}$`; `outcomeCount` must be a *positive* safe integer — zero outcomes is rejected, not silently accepted) |
| `stakeengine-import-manifest-files-duplicate` / `stakeengine-import-manifest-files-entry-unsafe` | `pokie-info.json`'s own `files` list has an exact or case-only duplicate entry, or an entry that isn't itself a safe filename |
| `stakeengine-import-manifest-files-missing-entry` / `stakeengine-import-manifest-files-unexpected-entry` | `files` doesn't match the exact expected set — `index.json`, `pokie-info.json`, and every *current* mode's own CSV/books filename, nothing missing, nothing extra |
| `stakeengine-import-mode-missing-in-manifest` / `stakeengine-import-mode-missing-in-index` | a mode name is in one file but not the other |
| `stakeengine-import-mode-cost-mismatch` | `index.json` and the info file disagree on a mode's `cost` |
| `stakeengine-import-csv-missing` / `stakeengine-import-csv-unreadable` | a mode's lookup CSV is absent / couldn't be read |
| `stakeengine-import-books-missing` / `stakeengine-import-books-unreadable` / `stakeengine-import-books-invalid-zstd` | a mode's books file is absent / couldn't be read / isn't a valid zstd frame |
| `stakeengine-import-csv-malformed-row` | a CSV row does not have exactly three comma-separated fields (invalid field values have specific diagnostics) |
| `stakeengine-import-books-invalid-json-line` / `stakeengine-import-books-malformed-line` | a decompressed books line isn't parseable JSON at all, vs. parses but has the wrong shape — reported as two distinct codes rather than collapsed into one |
| `stakeengine-import-outcome-id-not-integer` | a CSV row's or book line's `id` isn't a plain non-negative safe integer |
| `stakeengine-import-outcome-weight-not-positive-integer` | a CSV row's `weight` isn't a positive UInt64 decimal integer |
| `stakeengine-import-outcome-payout-multiplier-not-safe-integer` | a CSV/book `payoutMultiplier` isn't a safe integer |
| `stakeengine-import-exact-payload` | informational: weights/total exceed native numeric library limits; exact Stake payload interchange is used |
| `stakeengine-import-duplicate-csv-id` / `stakeengine-import-duplicate-book-id` | the same `id` appears twice within a mode's CSV, or within its books |
| `stakeengine-import-csv-books-count-mismatch` / `stakeengine-import-csv-books-id-set-mismatch` | the CSV and books disagree on how many outcomes there are, or which ids exist — matched **by id**, never by row position |
| `stakeengine-import-csv-books-payout-multiplier-mismatch` | the same id's CSV and book `payoutMultiplier` disagree |
| `stakeengine-import-outcome-count-mismatch` | the info file's own `outcomeCount` disagrees with the actual row/line count |

**Per-outcome reconstruction** (only reached once every structural check above passes with no errors):

| Code | Meaning |
|---|---|
| `stakeengine-import-events-empty` / `stakeengine-import-events-missing-reveal` / `stakeengine-import-events-missing-final-win` / `stakeengine-import-events-final-win-not-last` | the events array doesn't have the required `[reveal,..., finalWin]` shape |
| `stakeengine-import-events-index-out-of-sequence` | an event's `index` doesn't match its position |
| `stakeengine-import-events-reveal-shape-invalid` / `stakeengine-import-events-win-shape-invalid` / `stakeengine-import-events-final-win-shape-invalid` | a structural event has the wrong keys, or a non-integer amount/board |
| `stakeengine-import-events-unexpected-win` | a `"win"` event with no open step, or a step that already had one |
| `stakeengine-import-win-amount-not-invertible` / `stakeengine-import-payout-multiplier-not-invertible` | an amount/multiplier can't be reversed without hidden rounding at this mode's `cost` |
| `stakeengine-import-final-win-amount-payout-multiplier-mismatch` | `finalWin.amount !== finalWin.payoutMultiplier` |
| `stakeengine-import-total-win-mismatch` | the reconstructed steps' own `totalWin` sum disagrees with the round's own reconstructed `totalWin` |
| `stakeengine-import-book-line-payout-multiplier-mismatch` | a book line's own top-level `payoutMultiplier` disagrees with its own events' `finalWin.payoutMultiplier` |
| `stakeengine-import-outcome-events-invalid` | the events importer (standard or custom) threw for any other reason |
| `stakeengine-import-outcome-artifact-invalid` / `stakeengine-import-library-invalid` | the reconstructed data failed `buildRoundRecord`/`buildWeightedOutcomeLibrary`'s own checks |
| `stakeengine-import-library-hash-differs-from-manifest` | **info**, always present on a successful mode — see "Lossy vs. lossless" above |

`StakeEngineImporter.importFromDirectory` runs the structural checks first; on any error, nothing is reconstructed
at all (`{modes: [], info: undefined, issues}`). Otherwise it reconstructs every mode fully in memory; any
per-outcome error still means the whole import reports nothing built — the same all-or-nothing interface as
`StakeEngineExporter.exportToDirectory`.

## CLI usage

```
pokie import <stakeDir> [--out <dir>]
```

Writes exactly the shape `pokie build --target stakeAdapter` reads back in — `<outDir>/libraries/<modeName>.json` per
mode, `<outDir>/config.json` naming them, and (whenever `sourceProvenance` is present) `<outDir>/source-provenance.json`:

```json
{
 "modes": [
 {"modeName": "base", "cost": 1, "libraryPath": "./libraries/base.json"},
 {"modeName": "bonus", "cost": 100, "libraryPath": "./libraries/bonus.json"}
 ]
}
```

Default `--out` is `<stakeDir>` plus `-imported`. On any error-level issue from the import itself, nothing is
written and the exit code is non-zero. Feed the result straight back into
`pokie build <outDir>/config.json --target stakeAdapter` to exercise the round-trip property above.

`StakeEngineImportWriter` publishes the whole `--out` directory as one unit — the same temp-dir-then-swap
discipline `StakeEngineExporter` uses for `export` (build into a sibling temp directory, then rename-swap it
into place; if `--out` already exists, move it aside first and restore it if the swap itself fails). A write
failure never leaves partial files behind and never alters an existing `--out` in place; re-running an import
against a directory that dropped a mode also drops that mode's old `libraries/<name>.json` file, rather than
leaving it stale. A failure to clean up the moved-aside old directory after a successful publish is reported as
a `stakeengine-import-write-stale-cleanup-failed` warning, not a failure — the new output is already fully live
at that point.

## Programmatic usage

```ts
import {StakeEngineExporter, StakeEngineImporter} from "@fromstan/pokie-core";

const importResult = await new StakeEngineImporter().importFromDirectory("./stakeengine");

if (importResult.issues.some((issue) => issue.severity === "error")) {
 // nothing was reconstructed — inspect importResult.issues
} else {
 // importResult.modes is StakeEngineExportModeInput<T>[] — feed it straight back into the exporter.
 await new StakeEngineExporter(pokieVersion).exportToDirectory(importResult.modes, "./stakeengine-reexported");
}
```

### Numeric format boundaries

POKIE accepts nonnegative safe-integer numeric Stake IDs and raw payouts (at most
`Number.MAX_SAFE_INTEGER`, **9007199254740991**); it does not support the complete UInt64 ID/payout range.
Standalone reading supports positive UInt64 weights with exact BigInt weight accounting,
while native persisted folders and import/export retain their existing numeric weight restrictions.
Numeric analytics are approximate; standalone decimal fractions are capped at 40 fractional digits.

## Exact wide-weight interchange

Positive CSV weights range from 1 through **18446744073709551615** (UInt64).
Aggregate totals are accumulated as BigInt and may exceed UInt64; the required
`18446744073709551615 + 1 = 18446744073709551616` distribution is accepted.
IDs and raw Stake integer payouts remain nonnegative safe integers through
**9007199254740991**, independently of weight precision. Payout ratios and stakes
may be fractional when forward/reverse cost scaling is exactly reversible.

Native persisted Outcome Libraries still require safe integer weights and totals.
For an otherwise compatible POKIE export exceeding that native domain,
`StakeEngineImporter` returns `exactSource` with captured payload bytes and an
explicit `stakeengine-import-exact-payload` diagnostic; `modes` is empty. It never
rescales weights or constructs a misleading numeric library. The import writer
publishes a **Stake connector project**, preserving CSV/books/index/pokie-info.json bytes.
`pokie import`, its Stake alias and their JSON output identify that
payload. Reopen it with the importer, analyze/report/diff it as an Outcome Source,
and re-export with `pokie build SOURCE --target stakeAdapter --out NEW` or
`StakeEngineExporter.exportExactSourceToDirectory(result.exactSource, NEW)`.
Native numeric sampling/Outcome Library selectors remain unavailable for this
payload and diagnose that boundary explicitly. This is a bounded interchange
path, not a widening of the native sampling SDK or folder schema.

Exact payload publication accepts only new/empty directories and revalidates the
captured bytes. Cancellation and write/commit failure remove owned staging and
leave existing destination claimants and source bytes intact. Ordinary native
imports keep their reconstructed Outcome Library format and its disclosed losses.
