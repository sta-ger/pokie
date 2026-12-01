[← Back to docs index](README.md)

# Stake Engine Export

`stakeengine/` exports a [`WeightedOutcomeLibrary`](weighted-outcome-library.md) (one per bet mode) to
the real [Stake Engine math-sdk static file format](https://stakeengine.github.io/math-sdk/rgs_docs/data_format/):
a strict `index.json`, a per-mode lookup CSV, and per-mode zstd-compressed JSONL "books". It's the first static
export target POKIE ships and, like every other exporter in the project (`ParSheetExporter`, `GamePackageGenerator`),
it never introduces a second calculation path — every number it writes already exists on the library's own
outcomes/artifacts, re-shaped, not recomputed.

This is a deliberately separate, sibling pipeline to the [External Adapter SDK](external-connector-sdk.md) — not
built on top of it, and not the other way around. See
[Why Stake Engine Export isn't an `ExternalExportTarget`](external-connector-sdk.md#why-stake-engine-export-isnt-an-externalexporttarget)
for exactly why (a mode's own `cost`, required here for unit conversion, has no channel through that SDK's
generic projector interface, and a real Stake export's atomicity spans modes with different costs in a way the
SDK's per-target-fixed-descriptor model can't represent).

## Output layout

```
<outDir>/
 index.json # Stake's own strict schema — never any extra fields
 lookup_<mode>.csv # per mode: no header, "simulationId,weight,payoutMultiplier"
 books_<mode>.jsonl.zst # per mode: zstd-compressed JSONL, one {id, events, payoutMultiplier} line per outcome
 pokie-info.json # POKIE's own provenance — never read by Stake's own tooling
```

`index.json` is kept exactly to Stake's own schema:

```json
{
 "modes": [
 {"name": "base", "cost": 1, "events": "books_base.jsonl.zst", "weights": "lookup_base.csv"},
 {"name": "bonus", "cost": 100, "events": "books_bonus.jsonl.zst", "weights": "lookup_bonus.csv"}
 ]
}
```

POKIE's own provenance (which `pokie` version produced this export, each mode's library hash, when it ran,...)
never gets added to `index.json` itself — it goes to a sibling `pokie-info.json` instead, the same way
`GameBuildInfo`/`build-info.json` sits alongside a generated game package without polluting the package's own
files (see [Game Packages](game-packages.md)).

## Input shape: one library per mode

```ts
type StakeEngineExportModeInput<T = string> = {
 readonly modeName: string;
 readonly cost: number;
 readonly library: WeightedOutcomeLibrary<T>;
};
```

A `WeightedOutcomeLibrary` is already homogeneous over one game/config/`pokieVersion` and one `betMode`+`stake`
(see ["library homogeneity"](weighted-outcome-library.md#library-homogeneity-one-library-is-one-paid-bet)) —
that's exactly what one Stake "mode" is. A multi-mode export (e.g. `"base"` + `"bonus"`) is simply an array of
these, all sharing the same game/config/`pokieVersion` but differing in `betMode`/`stake`.

`cost` is Stake's own bet-cost multiplier for a mode, relative to the base bet (`1` for the base game, `100` for
a "bonus buy" mode, say). It's always supplied explicitly by the caller — POKIE never derives it from a stake
ratio, since there's no general way to know what "relative to base" should mean for an arbitrary game.

## Feature scope and whole-round RTP

A Stake export is one weighted library per bet mode and describes one paid entry spin. When the
source Blueprint declares later-settling mechanics (for example `mechanics.freeGames`), or a `tsPackage`
exposes a free-games session/entry module, the paid-entry library does not contain the free spins or their payouts. POKIE records those authored feature names in
`pokie-info.json` (`modes[].generator.sourceFeatures`), prints a **feature scope** warning in the CLI
build summary, and `pokie report <stake-dir>` adds the same warning. It never presents the exported
paid-spin RTP as the game's whole-round RTP. Use Studio's exact feature derivation or Simulation when
the whole-round number is the one you need, and do not treat a Stake export as a complete feature-game
delivery without the surrounding integration.

## Stake unit conversion — explicit, representation-safe

Stake's own CSV/JSONL `payoutMultiplier` columns are `uint64`, and their actual meaning is scaled by a mode's own
`cost`: converting one of POKIE's own ratios (an `record.payoutMultiplier`, or a raw win amount divided by the
round's own `stake`) into Stake units is always

```
stakeUnits = ratio * cost * 100
```

— e.g. a POKIE `0.1x` `payoutMultiplier` at `cost: 1` exports as `10`; a `1.2x` `payoutMultiplier` at `cost: 100`
exports as `12000`. A decimal authoring value such as `8.97x` at `cost: 1` should become `897`; binary64
computes `896.9999999999999`, so `convertRatioToStakeUnits` (the one function every Stake amount in this package
goes through) accepts an integer result or a result within a small representation tolerance (eight ulps) of one.
It never applies arbitrary rounding: a genuine fractional Stake value such as `0.1` units is rejected, and the
export fails rather than silently losing precision (see Validation below). If your math model produces a
`payoutMultiplier` outside that tolerance at the mode's own `cost`, fix the decimal value or the `stake`
denomination upstream; the exporter does not invent a second lossy conversion.

The same reasoning applies to `WeightedOutcome.id`: Stake's own "id" column is an integer, but a `WeightedOutcome`'s
`id` is always a caller-supplied string (see [Weighted Outcome Library](weighted-outcome-library.md)). Rather than
invent a mapping (a hash, an incidental array index,...), the exporter requires the string to already be the
canonical decimal form of a safe non-negative integer (`"0"`, `"1"`, `"2"`,... — not `"01"`, `"-1"`, or `"1.5"`)
and simply parses it. `weight` has no unit conversion (Stake's own weight column is just an integer, not scaled
by `cost`) but must likewise already be a whole number.

This means a library produced by the outcome-library generator (`generateExactWeightedOutcomeLibrary`,
whose own ids are content-addressed — see [Weighted Outcome Library](weighted-outcome-library.md)) never satisfies
this exporter/validator on its own, and by design: neither invents that mapping itself. The Project Dashboard's own
Stake Engine Export integration (`StudioStakeEngineExportService`) is where that gap is actually bridged, one layer
above this exporter — every resolved library is deterministically relabeled into Stake's own integer id convention
(each outcome's own weight/roundrecord/provenance untouched, only `id` changes) before it ever reaches
`StakeEngineExportValidator`/`StakeEngineExporter`, so a real generated library still resolves through to a real
Stake export (see `canonicalizeOutcomeIdsForStakeEngine`). A library whose ids are already Stake-compatible is left
alone.

## Events: a generic, mechanic-agnostic mapping

Stake's own math-sdk doesn't standardize an event schema beyond "a list of dictionary objects" — every game
defines its own mechanic-specific vocabulary (anticipation, tumble-specific fields,...). `StakeEngineRoundEventsProjector`
therefore only maps what a `RoundRecord` itself already models generically, implementing its own
`StakeEngineRoundEventsProjecting<T>` interface — deliberately not the generic `RoundRecordProjector<T, TOutput>`
extension point `PokieJsonRoundRecordProjector` uses (see [Round Records](round-records.md)), since a Stake
view needs the mode's own `cost` to convert amounts into Stake units:

```ts
type StakeEngineRoundProjectionContext = {readonly cost: number};

interface StakeEngineRoundEventsProjecting<T = string> {
 project(artifact: RoundRecord<T>, context: StakeEngineRoundProjectionContext): readonly StakeEngineEvent[];
}
```

| Round Record | Stake event |
|---|---|
| each `RoundStepRecord` (in order) | `{type: "reveal", board: step.screen}` |
| that step's own `featureEvents` (in order) | passed through as-is — spread into the event alongside their own `type` |
| that step, if `totalWin > 0` | `{type: "win", amount}` — `amount` is `step.totalWin` converted to Stake units (`(step.totalWin / record.stake) * cost * 100`) |
| any round-level-only `featureEvents` (passed directly to `buildRoundRecord`'s own `featureEvents` option, not attached to a step) | same passthrough |
| the round, always, exactly once, last | `{type: "finalWin", amount, payoutMultiplier}` — both converted to Stake units the same way (`payoutMultiplier` via `record.payoutMultiplier * cost * 100`); since `record.totalWin / record.stake === record.payoutMultiplier`, `finalWin.amount` and `finalWin.payoutMultiplier` are always exactly equal |

Every event is stamped with its own `index` (its position in the final sequence) last, so it always reflects the
true position even if a passed-through feature event's own data happened to carry a colliding `index` field. Just
like the top-level `payoutMultiplier` conversion, an amount that isn't representable as a non-negative safe
integer once converted throws — `StakeEngineExporter` treats that (or any other error a projector throws) as a
blocking `ValidationIssue`, never a crash (see Validation below).

`"reveal"`/`"win"`/`"finalWin"` are reserved structural markers in this encoding: a `RoundRecordFeatureEvent`
whose own `type` is one of those three throws rather than being exported, since it would otherwise be
indistinguishable on import from the real structural event of the same name. Rename the feature event's `type`
before exporting.

This is a deliberate non-goal: no invented game-specific event vocabulary. A game with mechanic-specific events
Stake's own front-end expects (anticipation reels, per-symbol tumble animations,...) needs its own projector —
implement `StakeEngineRoundEventsProjecting<T>` directly, the same way you'd implement any other custom
representation. Whatever a custom projector returns is still checked for canonical-JSON-safety before anything
is written (see Validation below), so it can't smuggle a `NaN`/`Infinity`/cycle/other non-JSON value into a book.

## Game-specific book-line fields

Stake's own book line only requires `{id, events, payoutMultiplier}`. Real math-sdk games often add
game-specific top-level fields that their client reads — `slotgame-1`, for example, adds `criteria`,
`baseGameWins`, `freeGameWins` and a compact frontend `state` trace. Those fields are not part of Stake's
standard schema, so POKIE never invents them. A game can supply them with
`StakeEngineBookLineExtrasProjecting<T>`:

```ts
const exporter = new StakeEngineExporter(pokieVersion);
exporter.withBookLineExtrasProjector({
 project(record) {
  return {criteria: "basegame", state: buildMyGameState(record)};
 },
});
```

Both `StakeEngineExporter` and `StakeEngineBundleStreamingExporter` expose
`withBookLineExtrasProjector(...)`. The returned object is merged at the top level of each book line; it must be
canonical-JSON-safe, and `id`, `events` and `payoutMultiplier` are reserved and rejected. Without a projector
the output remains exactly the minimal `{id, events, payoutMultiplier}` shape. `StakeEngineImporter` reads the
required fields and ignores extras, so a generic import/re-export does not preserve them (Stake's own format has
no schema for them); the game-specific projector belongs to the game that owns the field vocabulary.

## Validation

`StakeEngineExportValidator` runs `WeightedOutcomeLibraryValidator` against every mode's library first (forwarding
its issues with the mode name prefixed onto `message` and added to `details.modeName`) — always, additively, the
same "never replaces, only adds" convention every validator in POKIE follows — then layers these Stake-specific
checks on top:

| Code | Severity | Meaning |
|---|---|---|
| `stakeengine-export-modes-empty` | error | no modes given |
| `stakeengine-mode-name-invalid` | error | `modeName` isn't a non-empty string matching `[A-Za-z0-9_-]+` (it drives filenames directly) |
| `stakeengine-duplicate-mode-name` | error | the exact same `modeName` used by more than one mode |
| `stakeengine-mode-name-case-collision` | error | two `modeName`s differing only in case — these would write the exact same `lookup_*.csv`/`books_*.jsonl.zst` filenames on a case-insensitive filesystem, a real conflict, not just a portability nit |
| `stakeengine-mode-cost-invalid` | error | `cost` isn't a finite number `> 0` |
| `stakeengine-cross-mode-provenance-mismatch` | error | a mode's game id/version, `configHash`, or `pokieVersion` doesn't match the export's other modes (`betMode`/`stake` are expected to differ per mode, so those are excluded from this check) |
| `stakeengine-outcome-id-not-integer` | error | an outcome `id` isn't a plain non-negative integer string |
| `stakeengine-outcome-weight-not-integer` | error | an outcome's `weight` isn't a whole number |
| `stakeengine-outcome-payout-multiplier-not-representable` | error | an outcome's `record.payoutMultiplier * cost * 100` isn't a non-negative safe integer |
| `stakeengine-outcome-events-invalid` | error | the events projector (standard or custom) threw while projecting an outcome's artifact — e.g. an event amount that isn't representable in Stake units |
| `stakeengine-outcome-events-not-json-safe` | error | the events projector's output for an outcome isn't canonical-JSON-safe — a `NaN`/`Infinity`, `bigint`, `symbol`, function, `undefined`, circular reference, or other non-JSON value (see `toCanonicalJson`) |
| `stakeengine-outcome-book-extras-invalid` | error | the optional book-line extras projector threw while projecting an outcome |
| `stakeengine-outcome-book-extras-reserved-key` | error | book-line extras tried to define `id`, `events` or `payoutMultiplier` |
| `stakeengine-outcome-book-extras-not-json-safe` | error | book-line extras aren't canonical-JSON-safe |

`StakeEngineExporter.exportToDirectory` runs the structural checks above first; if none of them are errors, it
then builds every mode fully in memory (running the events projector and the canonical-JSON check per outcome —
the last two codes above only ever surface at this stage) before writing anything at all. On any error-level
issue from either stage, nothing is written — the same "no partial export" guarantee as
`ParSheetExporter`/`GamePackageGenerator`.

## Rebuild safety — the programmatic writer replaces the whole directory

A `StakeEngineExporter` API export doesn't add/overwrite individual files in `outDir` — it builds the *entire* output
into a fresh temporary sibling directory first, and only publishes it once every file has been written successfully.
Where the host provides `mv --exchange` (GNU coreutils 9.5 or newer), the replacement is one atomic directory
exchange. Other hosts use a same-directory rename fallback: the old directory is moved aside and the staged
directory is moved in. That fallback has a brief window where `outDir` does not exist, restores the old directory
if the publish rename fails, and never exposes a partially written directory. Both paths have two consequences:

- **A failure anywhere before the swap — a validation error, a projector throwing, a disk write failing — leaves
 an existing `--out` directory completely untouched**, byte for byte; there's no window where a reader could
 see a half-written mix of old and new files.
- **A re-export starts from nothing, not from the previous directory's contents.** If a mode that was present in
 a prior export is missing from this run's `modes`, its `lookup_*.csv`/`books_*.jsonl.zst` are simply not
 written into the new directory, and the swap discards the old ones along with everything else — no stale
 per-mode files are ever left behind.

Because the whole directory is discarded and rebuilt this way, using the programmatic writer with an existing `outDir` is only
allowed when that directory is either empty or recognized as a prior POKIE connector-export run's own
output (via that run's own `pokie-info.json`) — otherwise a caller pointing `--out` at an unrelated directory
by mistake would have it wiped wholesale. An unrecognized non-empty directory is refused outright, with nothing
touched. Conceptually the same rebuild-safety guarantee as `GamePackageGenerator`'s own (see
[Game Packages](game-packages.md)), just applied to a whole directory instead of a fixed list of filenames.

### How the swap itself fails safely

On hosts with `mv --exchange`, re-exporting into an existing `--out` is one atomic exchange. The portable fallback
uses three same-directory renames, and each one has a distinct, deliberate failure behavior:

1. **Move the existing directory aside** (to a private sibling name). If this fails, `--out` was never touched —
 nothing to restore, just the leftover temp directory is cleaned up (best-effort) before the error propagates.
2. **Move the freshly-built temp directory into `--out`** — the actual publish step. If *this* fails, the old
 directory is restored back to `--out` (a third rename) before the error propagates, so the export still fails
 with `--out` exactly as it was, byte for byte. In the one truly unrecoverable case — the restore itself also
 fails — the thrown error names the private backup path the old directory's contents are still sitting at, so
 it can be renamed back by hand.
3. **Remove the now-superseded directory.** By this point the new export is already live at `--out` — a failure
 here is cosmetic, not a failed export: it's reported as a `stakeengine-stale-export-cleanup-failed` warning
 (not an error) in the result's `issues`, and the superseded directory is simply left behind for manual cleanup
 rather than causing the whole export to be reported as failed.

Every one of these failure branches also guarantees the staging directory itself never lingers past the call that
created it (removed best-effort, without ever masking whichever error is actually being thrown/returned). A
private backup path is saved only when it holds the previous payload for manual recovery.

The CLI build, `pokie build <config.json> --target stakeAdapter`, deliberately has a stricter public
interface: it rejects every occupied destination before this writer is invoked. Choose a different unused `--out`
path (or remove the destination yourself after checking it); the build never replaces an occupied destination.

## CLI usage

```
pokie build <config.json> --target stakeAdapter [--out <dir>] [--dry-run]
```

`--dry-run` validates the connector source and resolved destination without writing anything. It reports an
incompatible source or occupied destination before a publish is attempted.

`<config.json>` lists one `WeightedOutcomeLibrary` JSON file per mode:

```json
{
 "modes": [
 {"modeName": "base", "cost": 1, "libraryPath": "./libraries/base.json"},
 {"modeName": "bonus", "cost": 100, "libraryPath": "./libraries/bonus.json"}
 ]
}
```

`libraryPath` entries resolve relative to `<config.json>`'s own directory. Default `--out` is `<config.json>`'s
directory plus `/stakeAdapter`.

A mode entry can load its library from a [Outcome Library Folder](outcome-library-folder.md) instead
of a plain JSON file — replace `libraryPath` with `libraryDir` (and optionally `libraryModeName`, which defaults
to `modeName`):

```json
{"modeName": "bonus", "cost": 100, "libraryDir": "./library", "libraryModeName": "bonus"}
```

Exactly one of `libraryPath`/`libraryDir` is required per mode. When **every** mode in the config uses
`libraryDir`, the export streams each mode's outcomes directly from its folder via
`StakeEngineBundleStreamingExporter` — reading `libraryHash`/`libraryId`/`outcomeCount` straight from the
folder's own index and never calling `readLibrary()`, never creating a `WeightedOutcomeLibrary`. Mixing even
one `libraryPath` mode into the same export falls back to the existing `StakeEngineExporter` path (loading every
`libraryDir` mode's library fully via `loadWeightedOutcomeLibraryFromFolder` first) — both paths produce
byte-identical `index.json`/CSV/books output, so which one runs is purely a performance/memory concern, never a
behavioral one.

## Programmatic usage

```ts
import {StakeEngineExporter} from "@fromstan/pokie-core";

const exporter = new StakeEngineExporter(pokieVersion);
const result = await exporter.exportToDirectory(
 [
 {modeName: "base", cost: 1, library: baseLibrary},
 {modeName: "bonus", cost: 100, library: bonusLibrary},
 ],
 "./stakeengine",
);

if (result.issues.some((issue) => issue.severity === "error")) {
 // nothing was written — inspect result.issues
} else {
 console.log(result.files); // every file this run wrote, relative to "./stakeengine"
}
```

### Streaming directly from a folder

`StakeEngineBundleStreamingExporter` implements the same `StakeEngineExportResult`-returning shape but takes a
folder reference per mode instead of a `WeightedOutcomeLibrary`, and streams each mode's outcomes straight from
the folder's own `iterateModeOutcomes` into that mode's CSV/books — never buffering a whole mode's CSV/books
content in memory (the books file streams through Node's native zstd `Transform` stream) and never calling
`readLibrary()`:

```ts
import {StakeEngineBundleStreamingExporter} from "@fromstan/pokie-core";

const exporter = new StakeEngineBundleStreamingExporter(pokieVersion);
const result = await exporter.exportToDirectory(
 [
 {modeName: "base", cost: 1, libraryDir: "./library", libraryModeName: "base"},
 {modeName: "bonus", cost: 100, libraryDir: "./library", libraryModeName: "bonus"},
 ],
 "./stakeengine",
);
```

It reuses the same low-level pieces as `StakeEngineExporter` (`convertRatioToStakeUnits`,
`parseStakeEngineOutcomeId`, `StakeEngineRoundEventsProjector`, the atomic-publish machinery) and the same
mode-name/cost validation rules, but is a deliberately separate class rather than a variant grafted onto
`StakeEngineExporter` — that class's own array-based "every mode's library fully in memory" interface is already
stabilized and untouched by this streaming path.

### Numeric format boundaries

POKIE accepts nonnegative safe-integer numeric Stake IDs and raw payouts (at most
`Number.MAX_SAFE_INTEGER`, **9007199254740991**); it does not support the complete UInt64 ID/payout range.
Standalone reading supports positive UInt64 weights with exact BigInt weight accounting,
while native persisted folders retain their safe-integer weight/total restrictions.
Exact Stake payload import/re-export supports wide weights as described below.
Numeric analytics are approximate; standalone decimal fractions are capped at 40 fractional digits.

### Numeric and rebuild boundaries

Numeric `WeightedOutcomeLibrary` exporter inputs require **positive safe integer**
weights (1 through 9007199254740991); an unsafe integer-valued JavaScript Number
is rejected. Streaming native folders retain their safe-integer folder interface.
Exact imported Stake payloads instead retain positive UInt64 decimal weights
through `exportExactSourceToDirectory`; aggregate totals may exceed UInt64.
No weight is rounded or probability-preservingly rescaled. This does not widen
IDs or raw Stake payouts beyond nonnegative safe integers through 9007199254740991.
Fractional native payout ratios/stakes are separate from raw Stake integer units.

`build --target stakeAdapter` and exact-payload export require new/empty outputs.
Native Stake optimizer candidates can be republished through that build path;
CSV/books and the complete native provenance inventory survive, and archived
input manifests are never promoted to current reconstructed-library provenance.
The ordinary direct library exporter additionally retains its documented atomic
rebuild of a recognized prior export. It also accepts an empty physical directory;
symlinked and unrelated occupied directories remain rejected.

Prepared conversions retain the destination identity while source inputs
are read. A recognized export created by another caller during that preparation
is a conflict, rather than permission to rebuild it. Cancellation or a failure
removes only an output owned by the current conversion; foreign replacements survive.

Stake unit conversion never clamps or applies arbitrary rounding: it accepts an
integer result or representation noise within eight binary64 ulps of one, and
rejects a genuine non-integral result or a positive native ratio that underflows
to zero. Native fractional ratios/amounts remain binary64 values; the round-trip
guarantee concerns the exact raw Stake integer, with equivalent inverse orders
tried and forward-checked on import.
