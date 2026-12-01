[← Back to docs index](README.md)

# Outcome Library Folder

`weightedoutcome/folder/` persists a [`WeightedOutcomeLibrary`](weighted-outcome-library.md) (one per
mode) as a folder — a small index, a small per-mode index, and one streaming JSONL file of outcomes per mode —
instead of the single, whole-file JSON document `PokieJsonWeightedOutcomeLibraryProjector` produces. This is the
on-disk source both the [pre-generated runtime](pregenerated-runtime.md) and the
[Stake Engine exporter](stake-engine-export.md) load outcomes from.

The API type names use `Folder` (for example `OutcomeLibraryFolderOutcomeSource`); the folder is the
thing on disk.

## Why a folder, not one JSON file

A real game's outcome library can enumerate a very large number of distinct outcomes, each carrying its own
`RoundRecord`. Loading that as a single JSON document means holding every outcome in memory just to read one,
or to serve one weighted draw. This folder format is streaming end to end, so nothing on the write or read side
ever has to hold a whole mode's outcomes in memory at once:

- **The writer streams from an `Iterable`/`AsyncIterable` source** — one canonical-JSON line per outcome, written
 directly to disk as it arrives, hashed incrementally in the same pass. A caller with millions of outcomes can
 hand the writer an async generator reading from a database cursor or a JSONL file on disk (see `pokie build <config.json> --target outcomeLibrary`'s `outcomesPath` config below) without ever building the equivalent
 `WeightedOutcomeLibrary` in memory first.
- **The reader supports four genuinely different access patterns**, none of which require loading everything:
 - `iterateModeOutcomes` — full sequential streaming, one outcome in memory at a time.
 - `readOutcomeById` / `drawOutcome` — exactly one outcome loaded, via the mode's own small index and a single
 byte-range read — verified against the index entry's own `id`/`weight` before ever being returned (see
 below).
 - `readLibrary` — the "give me everything" convenience a caller that genuinely needs the whole
 `WeightedOutcomeLibrary` uses.
 - `OutcomeLibraryFolderOutcomeSource` — a thin, folder-backed wrapper around `drawOutcome`, built specifically
 for the [pre-generated runtime](pregenerated-runtime.md): it serves weighted draws straight from a folder on
 disk and never calls `readLibrary()`, so a game can be played entirely off a folder without ever
 creating a `WeightedOutcomeLibrary`.
- **The validator has a shallow mode** that never opens an outcomes file's content at all — only the index and
 each mode's own small index, plus an exact byte-layout check (see Validation below) — so validating a folder
 doesn't itself defeat the point of the format.
- **The Stake Engine exporter can stream a mode directly from a folder** (`StakeEngineBundleStreamingExporter`),
 writing CSV/books output as outcomes arrive rather than building a `WeightedOutcomeLibrary` first — see
 [Stake Engine Export](stake-engine-export.md).

## Folder layout

```
<libraryDir>/
 index.json # OutcomeLibraryFolderIndex
 index_<modeName>.json # OutcomeLibraryFolderModeIndex, one per mode
 outcomes_<modeName>.jsonl # one canonical-JSON WeightedOutcome<T> per line, one per mode
```

`index.json` carries the "who/what version/when" provenance stamp every generated-output index in this
codebase uses (`schemaVersion`/`generatedBy`/`pokieVersion`/`generatedAt`, matching
[`StakeEngineInfo`](stake-engine-export.md)'s own convention), plus one entry per mode:

```ts
type OutcomeLibraryFolderIndexModeEntry = {
 modeName: string;
 betMode: string;
 stake: number;
 libraryId: string;
 libraryHash: string; // computeWeightedOutcomeLibraryHash(library) — reused as-is
 outcomeCount: number;
 totalWeight: number;
 analysis: WeightedOutcomeLibraryAnalysis; // WeightedOutcomeLibraryAnalyzer output, embedded verbatim
 indexFile: string; // "index_<modeName>.json"
 outcomesFile: string; // "outcomes_<modeName>.jsonl"
 generator?: OutcomeLibraryGeneratorDiagnostics; // present only for a mode built via generateExactWeightedOutcomeLibrary
};
```

`generator`, when present, is copied verbatim from a [`generateExactWeightedOutcomeLibrary`/`streamExactWeightedOutcomes`](weighted-outcome-library.md#generation)
run's own diagnostics (algorithm/strategy/seed/build/provenance, `totalOutcomeSpaceSize`/`sampledRawCount` using the
same bigint-safe number-or-decimal-string convention as [Stake Engine Standalone](stake-engine-standalone.md)'s own
`StakeEngineStandaloneExactDecimal`) — never recomputed by the writer, and absent for a mode built from any other
outcome source. `pokie report` exposes this field in its JSON mode and uses it to label the human report:
`"exact"` is presented as exact coverage; `"capped-coverage"` is presented as **Sampled analysis** with the
sampled/raw counts; absent metadata is presented as unknown coverage, never as exact.

The index also carries two distinct, deliberately-never-conflated pokie-version fields:

```ts
type OutcomeLibraryFolderIndex = {
 //...
 pokieVersion: string; // which package release built *this folder index* (ran the Outcome Library build)
 recordPokieVersion: string; // which package release *computed* the outcomes themselves
 //...
};
```

`pokieVersion` is the same "who generated this file" stamp every index in this codebase carries
(`StakeEngineInfo`'s own convention). `recordPokieVersion` is read straight off the first outcome's own
`artifact.origin.pokieVersion` (guaranteed identical across every outcome, by the writer's own homogeneity
checks) and cross-checked, in deep validation, against every outcome's own origin. The two are never required
to match: a folder can legitimately be repacked by a newer or different package release than the one that
originally computed its outcomes (e.g. outcomes simulated once, repacked repeatedly afterward) — treating a
difference there as corruption would reject a perfectly valid folder.

`index_<modeName>.json` is deliberately small — every field is a number or a short string, never a full
`RoundRecord` — so it's always cheap to load in full, even for a library with millions of outcomes:

```ts
type OutcomeLibraryFolderIndexEntry = {
 id: string;
 weight: number;
 byteOffset: number; // where this line's JSON begins in the outcomes file
 byteLength: number; // exact byte length of the line's JSON (excludes the trailing "\n")
 recordHash: string; // sha256:<hex> of exactly those byteOffset/byteLength bytes
};
```

`libraryHash`/`librarySchemaVersion` are duplicated onto the mode index (not only the folder index), so a caller that only
ever needs one mode — the pre-generated runtime, typically — can load and self-identify a mode from just its own
`index_<modeName>.json` + `outcomes_<modeName>.jsonl`, without ever reading `index.json`.

Each entry's own `recordHash` exists specifically to close a gap the id/weight checks alone can't: a record's
*content* tampered in place (its artifact rewritten) while its id/weight — and the outcomes file's own byte
layout — stay exactly as the index already recorded. `libraryHash` alone can't catch this at read time either:
it's only ever recomputed by the (opt-in, expensive) deep validator, never by a single-record random-access read,
so without a per-record hash a tampered record would otherwise be served unnoticed by every runtime read path.
`readAndVerifyOutcomeAtByteRange` recomputes it from the exact bytes read and compares before ever returning a
result (see Streaming reader below); `OUTCOME_LIBRARY_BUNDLE_MODE_INDEX_SCHEMA_VERSION` was bumped 1 → 2 for this
addition, so an index written before it exists is rejected outright rather than silently treated as missing the
field.

## Determinism, hashing, and metrics — no second calculation path

Every persisted file/line uses `toCanonicalJson`, the same canonical serializer used everywhere else in this
codebase (deterministic key order, rejects anything that isn't losslessly JSON-safe). `libraryHash` is
`computeWeightedOutcomeLibraryHash(library)` — the exact same function used by
`PokieJsonWeightedOutcomeLibraryProjector` and every other consumer of a `WeightedOutcomeLibrary`'s hash — and
`analysis` is `WeightedOutcomeLibraryAnalyzer`'s own output, embedded verbatim. Both are computed once, directly
from the in-memory `WeightedOutcomeLibrary` the writer was given, before/while streaming it to disk — never a
second, differently-derived value.

Each outcome's own JSONL line is written in the same canonically-sorted-by-id order
`buildWeightedOutcomeLibrary` already produces, so index-entry position, JSONL line order, and
`library.outcomes` order all agree.

## Streaming reader

```ts
interface OutcomeLibraryFolderReading<T extends string | number = string> {
 readIndex(libraryDir: string): Promise<OutcomeLibraryFolderIndex>;
 readModeIndex(libraryDir: string, modeName: string): Promise<OutcomeLibraryFolderModeIndex>;
 iterateModeOutcomes(libraryDir: string, modeName: string): AsyncIterable<WeightedOutcome<T>>;
 readOutcomeById(libraryDir: string, modeName: string, id: string): Promise<WeightedOutcome<T> | undefined>;
 drawOutcome(libraryDir: string, modeName: string, randomSource: WeightedOutcomeRandomSource): Promise<WeightedOutcome<T>>;
 readLibrary(libraryDir: string, modeName: string): Promise<WeightedOutcomeLibrary<T>>;
}
```

- `iterateModeOutcomes` streams the outcomes file line by line (via Node's `readline` over a read stream) —
 the one place in this codebase that reads a file as a true, never-buffer-the-whole-thing async stream, since
 that's exactly what "never create the whole file" sequential reading requires.
- `readOutcomeById` binary-searches the mode's own small index (already sorted by id) for the matching entry,
 then does a single `fs.read` for exactly that byte range — never touching any other part of the outcomes file.
 The record found there is verified to have exactly the `id`/`weight` the index entry promised, and to hash to
 that entry's own `recordHash`, before it's ever returned; a mismatch (a corrupted byte range, a record tampered
 in place, an index and outcomes file that have drifted out of sync) throws `OutcomeLibraryFolderInvariantError`
 rather than silently handing back the wrong (or altered) outcome.
- `drawOutcome` picks a winning outcome by walking exact integer cumulative weights against
 `randomSource.nextInt(totalWeight)` — the same algorithm
 [`WeightedOutcomeSelector`](pregenerated-runtime.md) uses, deliberately mirrored rather than called directly
 (that class's own type requires every outcome's full `RoundRecord`, which is exactly what a streaming,
 index-only weighted draw exists to avoid loading) — over the index's own entries, then loads exactly the one
 winning outcome via `readOutcomeById`. The two algorithms are deliberately kept in lockstep for the same
 inputs, so they cannot silently diverge.
- `readLibrary` drains `iterateModeOutcomes` into `buildWeightedOutcomeLibrary` — the same builder every other
 in-memory library goes through, so the result carries the exact same validation/sort/freeze guarantees as any
 other `WeightedOutcomeLibrary`. This is the one shared "give me everything" path both integration points below
 call.

Assumes an already-valid folder (see Validation below for a folder from an untrusted source) and throws rather
than returning diagnostics — the same "assume already validated, fail fast on a genuine surprise" interface
`WeightedOutcomeSelector` has toward a `WeightedOutcomeLibrary`.

### Folder-backed OutcomeSource (pre-generated runtime)

`OutcomeLibraryFolderOutcomeSource` binds one `(libraryDir, modeName)` pair to the general
[`PreGeneratedOutcomeSourcing`](pregenerated-runtime.md#pregeneratedoutcomesourcing--decoupling-the-runtime-from-a-full-library)
interface `PreGeneratedSpinCommandHandler` consumes:

```ts
type PreGeneratedOutcomeSelection<T extends string | number = string> = {
 libraryId: string;
 libraryHash: string;
 totalWeight: number;
 outcome: WeightedOutcome<T>;
};

interface PreGeneratedOutcomeSourcing<T extends string | number = string> {
 drawOutcome(randomSource: WeightedOutcomeRandomSource): Promise<PreGeneratedOutcomeSelection<T>>;
}
```

Every `drawOutcome()` call reads this mode's own small index_<modeName>.json exactly **once** — never a separate
read for identity and another for selection — picks a winning entry by exact integer cumulative weight, reads
exactly that one outcome's own byte range, and returns `libraryId`/`libraryHash`/`totalWeight` from that same
single index read alongside the outcome. It never calls `readLibrary()`, so a caller (the pre-generated runtime,
or any other code that just needs to draw outcomes) can serve draws directly off a folder on disk without ever
creating a `WeightedOutcomeLibrary`. Reading the index exactly once per draw is what lets
`PreGeneratedSpinCommandHandler`'s own session-identity check relate to the *exact* folder version a draw was
made against — if the folder is rebuilt between two calls, the very next draw's own atomic result reflects that
immediately, rather than a separately-fetched, possibly stale identity.

If the byte-range read underneath throws `OutcomeLibraryFolderInvariantError` (an id/weight/recordHash mismatch —
the folder changed between the index being read and the winning record's own byte range being read, or a record
was tampered in place), `drawOutcome()` translates it into `PreGeneratedOutcomeSourceConflictError`, the general
[`PreGeneratedOutcomeSourcing`](pregenerated-runtime.md#pregeneratedoutcomesourcing--decoupling-the-runtime-from-a-full-library)
interface's own conflict type — `PreGeneratedSpinCommandHandler` catches specifically this error, and only this,
right after drawing, turning it into a `"conflict"` result before any wallet transaction. Any other custom
`PreGeneratedOutcomeSourcing` implementation can throw the same error for its own reasons and get the identical
treatment.

## Streaming writer

```ts
interface OutcomeLibraryFolderWriting<T extends string | number = string> {
 writeToDirectory(modes: readonly OutcomeLibraryFolderModeInput<T>[], outDir: string): Promise<OutcomeLibraryFolderWriteResult>;
}

type OutcomeLibraryFolderModeInput<T extends string | number = string> = {
 modeName: string;
 libraryId: string;
 schemaVersion?: number;
 outcomes: Iterable<WeightedOutcomeInput<T>> | AsyncIterable<WeightedOutcomeInput<T>>;
 generator?: OutcomeLibraryGeneratorDiagnostics; // copied verbatim into this mode's own index entry, see above
};
```

Takes an `Iterable`/`AsyncIterable` outcomes source per mode — not an already-built `WeightedOutcomeLibrary` — so
a caller with more outcomes than fit comfortably in memory can stream from wherever they live (a database
cursor, a JSONL file on disk) straight into the folder. Each mode's outcomes are consumed exactly once, in
arrival order: validated per-outcome (id format/uniqueness/sort order, weight, artifact, cross-outcome
homogeneity — the same checks `buildWeightedOutcomeLibrary` runs, necessarily duplicated here since that
function's own array-based implementation requires every outcome up front) and written to disk one line at a
time, with the mode's `libraryHash` computed incrementally in the same pass — never a second, differently-derived
value, and never an array of outcomes held in memory. Weights must be positive safe integers (stricter than
`WeightedOutcomeLibrary`'s general finite-positive-number interface): this folder format's own `drawOutcome`
genuinely needs exact integer weights to walk cumulative sums correctly. A validation error (including the sum of
a mode's weights overflowing a safe integer) means nothing is written for that call.

Runs a small upfront check (mode name format/duplicates/case collisions, non-empty `libraryId`) before consuming
any mode's outcomes, plus a cross-mode provenance check (same game/config/pokieVersion across modes) once each
mode's first outcome has streamed through. The whole output directory is then published as one unit via the same
`publishDirectoryAtomically` helper `StakeEngineImportWriter` uses: built into a fresh temporary sibling
directory first, swapped into place only once every file has been written successfully. A failure anywhere
before the swap leaves an existing `outDir` completely untouched; a re-write into the same `outDir` starts from
nothing, so a mode that no longer appears in this run never leaves its old index/outcomes files behind.

## Validation

`OutcomeLibraryFolderValidating.validate(libraryDir, {deep?: boolean})` — never throws (top-level catch-all
`outcome-library-folder-malformed`).

**Shallow (default)** — reads `index.json` and every mode's own `index_<modeName>.json` (all small); never
opens an outcomes file's content, only an exact byte-layout check against the index's own recorded ranges:

| Code | Meaning |
|---|---|
| `outcome-library-folder-manifest-missing` / `-unreadable` / `-invalid-json` / `-malformed` / `-schema-version-unsupported` | `index.json` doesn't exist / couldn't be read / doesn't parse / doesn't match the expected shape / has an unsupported `schemaVersion` |
| `outcome-library-folder-manifest-mode-field-invalid` | an index mode entry's `betMode`/`stake`/`libraryId`/`libraryHash`/`outcomeCount`/`totalWeight`/`analysis` isn't the expected type/shape |
| `outcome-library-folder-mode-name-invalid` / `-duplicate-mode-name` / `-mode-name-case-collision` | a mode name doesn't match `[A-Za-z0-9_-]+`, is used by more than one mode, or two mode names differ only in case |
| `outcome-library-folder-mode-filename-mismatch` | a mode's `indexFile`/`outcomesFile` isn't exactly `index_<modeName>.json`/`outcomes_<modeName>.jsonl` — this format's own fixed naming convention |
| `outcome-library-folder-manifest-files-invalid` / `-duplicate` / `-entry-unsafe` / `-missing-entry` / `-unexpected-entry` | `index.json`'s `files` isn't a non-empty array of unique, safe filenames that exactly match `"index.json"` plus every current mode's own `indexFile`/`outcomesFile` — nothing missing, nothing extra |
| `outcome-library-folder-path-unsafe` | a mode's `indexFile`/`outcomesFile` is absolute, contains `..`, contains a path separator, or otherwise resolves outside `libraryDir` |
| `outcome-library-folder-mode-index-missing` / `-unreadable` / `-invalid-json` / `-malformed` / `-schema-version-unsupported` | the same five outcomes, for a mode's own index file |
| `outcome-library-folder-mode-index-library-schema-version-unsupported` | the index's `librarySchemaVersion` isn't the currently-supported `WeightedOutcomeLibrary` schema version |
| `outcome-library-folder-mode-index-mode-name-mismatch` / `-library-id-mismatch` / `-hash-mismatch-with-index` / `-outcomes-file-mismatch` | the mode index and the folder index disagree on a mode's `modeName`/`libraryId`/`libraryHash`/`outcomesFile` |
| `outcome-library-folder-mode-index-entry-invalid` | an index entry isn't `{id: non-empty string, weight: positive safe integer, byteOffset/byteLength: non-negative safe integers, recordHash: "sha256:<64 hex chars>"}` |
| `outcome-library-folder-mode-index-duplicate-id` / `-entries-not-sorted` | the index's own entries have a duplicate id, or aren't canonically sorted by id |
| `outcome-library-folder-mode-index-count-mismatch` / `-total-weight-overflow` / `-total-weight-mismatch` | the index's own entry count/weight sum disagrees with its own (or the folder index's) recorded `outcomeCount`/`totalWeight`, or the weight sum itself overflows a safe integer |
| `outcome-library-folder-outcomes-file-missing` | a mode's outcomes file is absent |
| `outcome-library-folder-mode-index-byte-range-not-contiguous` | an entry's `byteOffset` doesn't immediately follow the previous entry's own range (ranges must be contiguous, start at 0, in the same canonical order the index is already sorted in) |
| `outcome-library-folder-mode-index-entry-not-newline-terminated` | the byte right after an entry's own recorded range isn't `"\n"` — its `byteOffset`/`byteLength` don't describe a real line boundary |
| `outcome-library-folder-outcomes-file-too-small` / `-has-trailing-bytes` | the outcomes file is smaller than the index's own ranges require, or has bytes left over past the last recorded range — the file's size must exactly match what the index accounts for |

**Deep (`{deep: true}`, opt-in, expensive)** — additionally, for every index entry, independently reads exactly
that entry's own recorded byte range and verifies the record found there really is that entry's own `{id,
weight}`, and hashes to that entry's own `recordHash` (the same check `readOutcomeById`/`drawOutcome` themselves
rely on — see `outcome-library-folder-outcomes-byte-range-mismatch` below), **and** streams every outcomes line
sequentially, matching each record against the index **by id** (never by byte offset or row position) to catch
corruption a per-entry byte-range check alone can't (an id present in the file but absent from the index, or vice
versa):

| Code | Meaning |
|---|---|
| `outcome-library-folder-outcomes-byte-range-mismatch` | an index entry's own recorded byte range, read directly, decodes to a different id/weight than that entry promises, or hashes to something other than that entry's own `recordHash` — e.g. a reordered/shifted outcomes file where every id is still present *somewhere* just not where its own index entry says, or a record whose content was tampered in place with its id/weight left untouched |
| `outcome-library-folder-outcomes-line-invalid-json` / `-line-malformed` | a line isn't valid JSON at all, vs. parses but isn't `{id, weight, artifact}` — reported as two distinct codes rather than collapsed into one |
| `outcome-library-folder-outcomes-duplicate-id` | the same id appears twice in the outcomes file |
| `outcome-library-folder-outcomes-extra-id` / `-missing-id` | an id is in the outcomes file but not the index, or in the index but not the outcomes file — matched **by id**, never by row position |
| `outcome-library-folder-outcomes-weight-mismatch` | the same id's weight disagrees between the outcomes file and the index |
| `outcome-library-folder-outcomes-artifact-invalid` | an outcome's artifact fails `RoundRecordValidator` — never a second definition of "valid" |
| `outcome-library-folder-outcomes-inconsistent-provenance` / `-inconsistent-bet-mode` / `-inconsistent-stake` | an outcome's game/config/pokieVersion, `betMode`, or `stake` disagrees with this mode's other outcomes |
| `outcome-library-folder-outcomes-manifest-provenance-mismatch` | this mode's outcomes' own (mutually-consistent) game id/version/configHash/pokieVersion doesn't match `index.json`'s own top-level `game`/`configHash`/`recordPokieVersion` — a gap the cross-*outcome* check above can't catch on its own, since it never reads the index file. Deliberately never compares against `index.pokieVersion` (which pokie *tool* version built this folder index, a different, unrelated quantity from `recordPokieVersion`) |
| `outcome-library-folder-outcomes-manifest-mode-mismatch` | this mode's outcomes' own betMode/stake doesn't match `index.json`'s own per-mode `betMode`/`stake` entry |
| `outcome-library-folder-outcomes-not-json-safe` | an outcome can't be re-canonicalized via `toCanonicalJson` (used to recompute the hash) |
| `outcome-library-folder-outcomes-count-mismatch` | the outcomes file's own valid-record count disagrees with the index's entry count |
| `outcome-library-folder-hash-mismatch` | the recomputed `libraryHash` doesn't match the index's recorded one |
| `outcome-library-folder-analysis-mismatch` | the recomputed `WeightedOutcomeLibraryAnalyzer` stats don't match the index's recorded `analysis` — independent of `hash-mismatch`, since a library's hash never covers `analysis` |

The sequential per-line pass runs regardless of whether the byte-layout checks above found a problem — a
reordered/duplicated/extra outcome can trip both a byte-layout code and a content-level code at once, and deep
mode reports everything it finds rather than stopping at the first kind of corruption.

## Integration

- **Pre-generated runtime** — `PreGeneratedSpinCommandHandler` is wired to a
 [`PreGeneratedOutcomeSourcing`](pregenerated-runtime.md#pregeneratedoutcomesourcing--decoupling-the-runtime-from-a-full-library),
 not a raw `WeightedOutcomeLibrary` (`WeightedOutcomeSelector`/`PokieDevServerOptions` themselves are unchanged
 — see [Pre-Generated Runtime](pregenerated-runtime.md)). A caller that still wants a full in-memory
 `WeightedOutcomeLibrary` calls `loadWeightedOutcomeLibraryFromFolder(libraryDir, modeName)` (which just calls
 `reader.readLibrary`) then `computeWeightedOutcomeLibraryHash` to build an `InMemoryPreGeneratedOutcomeSource`;
 a caller that wants to avoid creating a library entirely uses `OutcomeLibraryFolderOutcomeSource` directly
 (see above) — either one plugs straight into `PreGeneratedSpinCommandHandler`'s constructor.
- **Stake Engine exporter** — `pokie build --target stakeAdapter`'s `config.json` mode entries gain an alternative to
 `libraryPath`:
 ```json
 {"modeName": "bonus", "cost": 100, "libraryDir": "./library", "libraryModeName": "bonus"}
 ```
 (`libraryModeName` defaults to `modeName` when omitted; exactly one of `libraryPath`/`libraryDir` is required per
 mode.) When **every** mode in one export uses `libraryDir`, the whole export streams directly from the folder(s)
 via `StakeEngineBundleStreamingExporter` — reading each mode's `libraryHash`/`libraryId`/`outcomeCount` straight
 from its own index and never calling `readLibrary()`. Mixing even one `libraryPath` mode into the same export
 falls back to the existing `StakeEngineExporter`, which needs every mode's library fully in memory anyway. See
 [Stake Engine Export](stake-engine-export.md) for the rest of that config format.

## CLI usage

```
pokie build <source> --target outcomeLibrary [--out <dir>] [--dry-run]
```

`--dry-run` validates the outcome-library source and resolved destination without writing anything. It reports an
incompatible source or occupied destination before a folder is published.

`build`'s config.json lists one outcome source per mode, either a plain `WeightedOutcomeLibrary` JSON file —
`{"modes": [{"modeName": "base", "libraryPath": "./libraries/base.json"}]}` — fully loaded into memory, or a
streaming JSONL file of outcomes for a mode too large to hold in memory at once — `{"modeName": "bonus",
"outcomesPath": "./outcomes-bonus.jsonl", "libraryId": "bonus-lib"}` (one `{"id", "weight", "record"}`
record per line, not wrapped in a library object; `libraryId` is required since there's no wrapping library
object to read it from, and `schemaVersion` is optional). Exactly one of `libraryPath`/`outcomesPath` is required
per mode. The folder validator prints every issue and returns a non-zero exit code if any is `error`-severity;
its deep mode runs the expensive full-content check.

See [CLI](https://github.com/fromstan/pokie-cli/blob/develop/docs/cli.md#pokie-build-project) for full option details.

## Programmatic usage

```ts
import {
 OutcomeLibraryFolderOutcomeSource,
 OutcomeLibraryFolderReader,
 OutcomeLibraryFolderWriter,
 loadWeightedOutcomeLibraryFromFolder,
} from "@fromstan/pokie-core";

// "outcomes" can be a plain array or a genuine AsyncIterable (e.g. an async generator reading from a database
// cursor or a JSONL file) — consumed exactly once, streamed straight to disk. Streaming sources must already
// arrive in canonical id order; an in-memory array can opt into the writer sorting it for you.
await new OutcomeLibraryFolderWriter(pokieVersion).writeToDirectory(
 [{modeName: "base", libraryId: "base-lib", outcomes}],
 "./library",
 {sortOutcomesByCanonicalId: Array.isArray(outcomes)},
);

// For a streaming source with natural 0,1,2,... ids, use the helper instead of hand-picking an offset:
import {canonicalSequentialOutcomeIds} from "@fromstan/pokie-core";
for (const id of canonicalSequentialOutcomeIds(count)) {
 const outcome = {id, weight: 1, record};
 // yield outcome from your generator
}

const reader = new OutcomeLibraryFolderReader();
for await (const outcome of reader.iterateModeOutcomes("./library", "base")) {
 // one outcome in memory at a time
}

const oneOutcome = await reader.drawOutcome("./library", "base", randomSource);
const wholeLibrary = await loadWeightedOutcomeLibraryFromFolder("./library", "base");

// The pre-generated runtime's own folder-backed path — never calls readLibrary(). One index read returns the
// outcome together with the exact libraryId/libraryHash/totalWeight it was drawn against.
const source = new OutcomeLibraryFolderOutcomeSource("./library", "base");
const selection = await source.drawOutcome(randomSource);
console.log(selection.libraryId, selection.libraryHash, selection.totalWeight, selection.outcome.id);
```
