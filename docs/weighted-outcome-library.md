[← Back to docs index](README.md)

# Weighted Outcome Library

`weightedoutcome/` is the "no Monte Carlo" counterpart to [Simulation](simulation.md): instead of sampling
rounds and estimating RTP/volatility with a confidence interval, a `WeightedOutcomeLibrary` enumerates every
distinct possible round outcome a math model can produce — each one a [`RoundRecord`](round-records.md)
plus its exact probability weight — and `WeightedOutcomeLibraryAnalyzer` computes exact statistics directly from
that enumeration. There's no sampling error and no confidence interval to report, because the library already
accounts for every outcome.

This is the same idea `math-modeling.md`'s "compute the exact theoretical RTP" section already uses ad hoc via
`SymbolsCombinationsAnalyzer.getUniqueCombinationsWithWeights` — a `WeightedOutcomeLibrary` is the canonical,
hashable, reusable form of that same "enumerate with weights" pattern, generalized to any round shape (single-step
or multi-step) via `RoundRecord` rather than just raw symbol combinations.

## Data shapes

```ts
type WeightedOutcome<T = string> = {
 readonly id: string;
 readonly weight: number;
 readonly record: RoundRecord<T>;
};

type WeightedOutcomeLibrary<T = string> = {
 readonly schemaVersion: number;
 readonly libraryId: string;
 readonly outcomes: readonly WeightedOutcome<T>[];
};
```

`weight` is relative, not a probability — an outcome's actual probability is its own `weight` divided by the
library's total weight (see the analyzer below). It must be a finite number **greater than zero**: a weight of
exactly `0` is rejected the same as a negative one, not silently accepted — an outcome that can never actually be
drawn contributes nothing to any statistic, so admitting it would only let a caller believe some outcome (a
jackpot, say) is "in" the library's analysis when it can never be. `id` is always caller-supplied, the same way
`RoundRecord.roundId` is: never auto-generated, so a library rebuilt from the same source math data reproduces
the exact same ids, and therefore the exact same library hash.

Both types are deeply readonly and deeply frozen once built — a `WeightedOutcome`'s own `record` isn't
separately deep-copied, since a `RoundRecord` is already immutable by construction (built via `buildRoundRecord`).

### Library homogeneity: one library is one paid bet

Every outcome in a library must describe the **same** underlying, paid round: the same
`origin.game.id`/`origin.game.version`/`origin.configHash`/`origin.pokieVersion`, the same
`betMode`, and the same `stake` — and that `stake` must be a positive number, never `0`. A library mixes results
for one specific bet; it isn't a place to combine spins from different games, configs, or bet sizes.

In particular, **a free-games (or any other multi-step) round belongs inside the same `RoundRecord` as the
base-game spin that paid for it** — as additional `steps` (`RoundRecord` already supports multi-step rounds
natively, see [Round Records](round-records.md)) — not as a second, separate outcome with `stake: 0` mixed
into this library. A `WeightedOutcome` with `stake: 0` would have no way to contribute to `rtp` correctly (its
`payoutMultiplier` would be `0` regardless of how big its free-games win was), so `buildWeightedOutcomeLibrary`
rejects it outright.

## Building

```ts
function buildWeightedOutcomeLibrary<T = string>(options: {
 libraryId: string;
 outcomes: readonly {id: string; weight: number; record: RoundRecord<T>}[];
 schemaVersion?: number;
 recordValidator?: ValidationRule<RoundRecord<T>>; // an *additional* check, never a replacement — see below
}): WeightedOutcomeLibrary<T>;
```

Fails fast with **`WeightedOutcomeLibraryBuildError`** (`getCode()`/`message`) on: an invalid `libraryId`/
`schemaVersion` (only the current `WEIGHTED_OUTCOME_LIBRARY_SCHEMA_VERSION` is accepted), an empty `outcomes`
list, an invalid or duplicate outcome `id`, an invalid `weight` (must be finite and `> 0`, never `0`) or
`record.payoutMultiplier` (must be finite and `>= 0`), an invalid `record.stake` (must be finite and `> 0`),
a record that fails validation (see "record validation" below), inconsistent provenance/`betMode`/`stake`
across outcomes (see "library homogeneity" above), a total weight that isn't a finite number greater than zero
(covers both "sums to zero" and "the sum of otherwise-finite weights overflows to `Infinity`"), or content that
isn't JSON-safe.

### Artifact validation always runs

A real `RoundRecordValidator` always validates every outcome's record, whether or not `recordValidator` is
given — that option can only ever add *further* checks on top of it, never replace it. A permissive custom
validator (e.g. one that always reports no issues) can therefore never let a malformed `RoundRecord` — a
mismatched screen, an inconsistent `totalWin`,... — through: it's rejected as `weighted-outcome-record-invalid`
either way. Use `recordValidator` to layer on extra, library- or game-specific invariants beyond what
`RoundRecordValidator` already covers, not to loosen its own checks.

Outcomes are canonically sorted by `id` (plain code-point order, not locale-aware) before the library is frozen,
so building from the exact same set of outcomes always produces the exact same library — and therefore the
exact same hash and `WeightedOutcomeLibraryAnalyzer` output — regardless of what order the caller happened to
list them in. `WeightedOutcomeLibraryValidator` checks this too: a hand-crafted library whose `outcomes` aren't
already in that order is flagged as `weighted-outcome-library-outcomes-not-sorted`, since it could only have
gotten that way by bypassing `buildWeightedOutcomeLibrary`.

```ts
import {buildWeightedOutcomeLibrary} from "@fromstan/pokie-core";

const library = buildWeightedOutcomeLibrary({
 libraryId: "sample-slot-base-game-v1",
 outcomes: [
 {id: "no-win", weight: 70, record: losingRecord},
 {id: "small-win", weight: 25, record: smallWinRecord},
 {id: "jackpot", weight: 5, record: jackpotRecord},
 ],
});
```

## Canonical JSON + hash

```ts
class PokieJsonWeightedOutcomeLibraryProjector<T = string>
 implements WeightedOutcomeLibraryProjector<T, WeightedOutcomeLibraryJson<T>> {
 project(library: WeightedOutcomeLibrary<T>): WeightedOutcomeLibraryJson<T>;
}

function computeWeightedOutcomeLibraryHash<T = string>(library: WeightedOutcomeLibrary<T>): string; // "sha256:<hex>"
```

Both share the exact same canonical serializer (`toCanonicalJson`, see [Round Records](round-records.md)) as
`computeRoundRecordHash`/`PokieJsonRoundRecordProjector` — the same fail-fast JSON-safety guarantees apply.

## Exact analysis (no Monte Carlo)

```ts
type WeightedOutcomePayoutBucket = {readonly payoutMultiplier: number; readonly probability: number};

type WeightedOutcomeLibraryAnalysis = {
 readonly totalWeight: number;
 readonly rtp: number;
 readonly hitFrequency: number;
 readonly zeroWinFrequency: number;
 readonly variance: number;
 readonly standardDeviation: number;
 readonly maxWin: number;
 readonly maxWinProbability: number;
 readonly payoutDistribution: readonly WeightedOutcomePayoutBucket[];
};

class WeightedOutcomeLibraryAnalyzer<T = string> {
 analyze(library: WeightedOutcomeLibrary<T>): WeightedOutcomeLibraryAnalysis;
}
```

`rtp`/`variance`/`standardDeviation` are all defined over each outcome's own `record.payoutMultiplier` (a
stake-normalized return ratio) — the same convention `SimulationStatistics.rtp` uses (the mean of per-round
payout/bet ratios, not `totalPayout/totalBet`). `hitFrequency`/`zeroWinFrequency` are the weighted share of
outcomes with `totalWin > 0` / `totalWin === 0` (they always sum to 1). `maxWin`/`maxWinProbability` are the one
exception to the "everything is a ratio" rule: they report the raw currency `totalWin` (matching
`SimulationStatistics.maxWin`'s own meaning) and the weighted probability of hitting it, since "the biggest win
this library can produce" is inherently a statement about actual payout — this is safe precisely *because*
every outcome shares the same `stake` (see "library homogeneity" above), so comparing raw `totalWin` values
across outcomes is meaningful.

Every weighted sum normalizes each outcome's weight (divides by `totalWeight`) *before* multiplying by whatever
it's being weighted by, rather than summing raw `weight * value` products and dividing once at the end — so
`rtp`/`variance`/`hitFrequency`/`maxWinProbability` can only come out `NaN`/`Infinity` if the true mathematical
result actually is one of those, never as an artifact of summation order (a `weight` near `Number.MAX_VALUE`
multiplied directly by a `payoutMultiplier` can overflow even when the correctly-computed weighted mean would
not).

`payoutDistribution` is an **exact** probability mass function — one entry per *exactly* distinct
`payoutMultiplier` value actually present among the outcomes (grouped by strict numeric equality, not by
rounding to some fixed precision — two outcomes whose multipliers differ by any amount, however small, always
get separate entries), sorted ascending, with `probability` values summing to 1 — not a binned histogram the way
`pokie sim`'s Monte Carlo `payoutHistogram` is.

> **Coverage, not just arithmetic:** this analysis is exact over the library's retained weights. If that
> library came from the `capped-coverage` generator, those weights are a deterministic sample of a larger
> outcome space, so the result is a sample estimate of the game's RTP and probabilities. `pokie report` reads
> the saved `generator.strategy` and labels the section **Sampled analysis** with the raw-space and draw
> counts; only an `exact` generator may be presented as exact coverage. A paid-entry library also excludes
> feature payouts that settle in later rounds, so its RTP is a paid-spin figure, not automatically the whole
> round.

`WeightedOutcomeLibraryAnalyzer` assumes its input is already a validly-built library (as `buildWeightedOutcomeLibrary`
guarantees) and does not re-validate; validate a library from an untrusted source first.

## Validation

```ts
class WeightedOutcomeLibraryValidator<T = string> implements ValidationRule<WeightedOutcomeLibrary<T>> {
 // extraArtifactValidator is additive — RoundRecordValidator always runs regardless, same as
 // buildWeightedOutcomeLibrary's own recordValidator option.
 constructor(extraArtifactValidator?: ValidationRule<RoundRecord<T>>);
 validate(library: WeightedOutcomeLibrary<T>): ValidationIssue[];
}
```

Reuses the existing generic `ValidationRule<T>` interface. Never throws, even for a malformed or hand-crafted
library. Checks `libraryId`/`schemaVersion` (including that it's the currently supported version), that
`outcomes` is non-empty with unique, non-empty `id`s **already in ascending order**
(`weighted-outcome-library-outcomes-not-sorted` otherwise) and finite `weight`s that are each strictly greater
than zero, summing to a finite number greater than zero (flagging the same
`weighted-outcome-library-total-weight-invalid` issue whether the weights sum to zero *or* overflow to
`Infinity`), that each outcome's `record.payoutMultiplier`/`record.stake` are finite (`stake` additionally
must be `> 0`), that every outcome shares the same provenance/`betMode`/`stake` as the rest of the library (see
"library homogeneity" above), and always delegates full validation of each outcome's own `record` to a real
`RoundRecordValidator` — so "record consistency" is exactly `RoundRecordValidator`'s own definition of
validity, not a second one — plus an overall JSON-safety check. The constructor's `extraArtifactValidator` is
additive the same way `buildWeightedOutcomeLibrary`'s `recordValidator` option is (see "record validation
always runs" above): it can only ever report *further* issues, never suppress `RoundRecordValidator`'s own.

```ts
const issues = new WeightedOutcomeLibraryValidator().validate(library);
if (issues.some((issue) => issue.severity === "error")) {
 //...
}
```

## Generation

Everything above assumes a `WeightedOutcomeLibrary` already exists. `weightedoutcome/generate/` is the one place
this package builds one *from* an executable built package (see [Game Packages](game-packages.md)) — exhaustively
enumerating a game's own reel-stop combination space, exact whenever that space is finite and within bounds, and
only ever an explicitly-labelled statistical sample otherwise. It never introduces a second calculation path: every
generated outcome is produced by driving the exact same session/win-calculation runtime a live round uses.

### Opting a game into exact enumeration

```ts
interface PokieGame {
 //...
 createExactEnumerationSession?(combinationsGenerator: SymbolsCombinationsGenerating): VideoSlotSessionHandling;
}
```

Optional and feature-detected, same convention as `getSessionSerializer`/`getBetModes`. A game whose paid-spin
outcome space is a finite, enumerable set of reel-stop combinations (a video slot with fixed reel strips) MAY
implement this: the returned session must be the same concrete `VideoSlotSessionHandling` `createSession()` itself
builds, just constructed with the caller-supplied `combinationsGenerator` swapped in for the game's own
randomness-backed one — the DI extension point `VideoSlotSession`'s own constructor already exposes. A paid spin that triggers
free games remains exactly enumerable: its record carries the real `freeGamesTriggered` event from that entry
spin. The free-game wins themselves are later rounds and are **not** records in that paid-spin library. For the
authored additive free-games shape, Studio derives exact total RTP from the paid-spin trigger probability and
award distribution plus the geometric retrigger series; the result is shown separately from the paid-spin RTP.
Other feature payouts that settle in later rounds remain outside the paid-spin library and use Simulation. A
game with no finite paid-spin enumeration (cascades, lock-and-spin, a resizable grid,...) simply has no
exact strategy: generation fails closed with a
`WeightedOutcomeLibraryGenerationError` (`weighted-outcome-library-generation-unsupported`) rather than guessing
at one.

### Estimating before generating

```ts
function estimateExactOutcomeSpaceSize(game: PokieGame): OutcomeSpaceEstimate; // {reelsNumber, reelsSymbolsNumber, reelSizes, totalOutcomeSpaceSize: bigint}
```

Reads reel-strip sizes off a throwaway probe session — never enumerates, never plays a round — so it's cheap
enough to call as a dry run before committing to a full generation. `totalOutcomeSpaceSize` is the *raw*
(pre-dedup) reel-stop tuple count, an upper bound on the eventual library's own outcome count (distinct reel-stop
tuples routinely render the same visible grid).

### Generating

```ts
function generateExactWeightedOutcomeLibrary(options: GenerateExactWeightedOutcomeLibraryOptions): Promise<{
 library: WeightedOutcomeLibrary;
 diagnostics: OutcomeLibraryGeneratorDiagnostics;
}>;

function streamExactWeightedOutcomes(options: GenerateExactWeightedOutcomeLibraryOptions): AsyncGenerator<WeightedOutcomeInput, OutcomeLibraryGeneratorDiagnostics>;

function generateSampledWeightedOutcomeLibrary(options: Omit<GenerateExactWeightedOutcomeLibraryOptions, "capped" | "sampled"> & {
 sampled: {sampleSize: bigint; seed: string};
}): Promise<{library: WeightedOutcomeLibrary; diagnostics: OutcomeLibraryGeneratorDiagnostics}>;
```

`options` always includes `libraryId`, the loaded `game`/`pokieVersion` (and optionally `configHash`/`betMode`/
`stake`, threaded onto every generated round record). Generation runs in two phases: it streams every raw reel-stop
tuple (an odometer sweep over each reel's own strip, never creating the whole space as an array — memory is
bounded by the number of *distinct* grids actually reachable, not the raw combination count), resolves each into
its visible grid, and accumulates an exact `bigint` weight per distinct grid — the same "dedupe identical grids
before the expensive win-calculation step" optimization `math-modeling.md`'s own ad hoc `SymbolsCombinationsAnalyzer`
walkthrough already uses, just streamed and bigint-safe. Only then, for each *unique* grid, does it build a real
session via `createExactEnumerationSession`, force that grid in, call `play()` for real, and build a `RoundRecord` via `buildRoundRecordFromSession` — no second calculation path anywhere. A count that would lose
precision crossing into `WeightedOutcome.weight`'s own `number` type fails fast
(`weighted-outcome-library-generation-weight-not-representable`) instead of silently rounding. The resulting
outcomes are handed to `buildWeightedOutcomeLibrary` unchanged, so homogeneous provenance/`betMode`/`stake`,
JSON-safety, and every other existing invariant are still checked by that one real builder.

`generateExactWeightedOutcomeLibrary` collects the whole stream and returns an already-built library;
`streamExactWeightedOutcomes` is the lower-level `AsyncGenerator` form, usable directly as an
`OutcomeLibraryFolderModeInput`'s own `outcomes` (see [Outcome Library Folder](outcome-library-folder.md)) — both
are the exact same underlying generation.

### Large spaces: bounds, capped-coverage, cancel/resume/progress

Above `maxOutcomeSpaceSize` (a `bigint`, defaulting to 20,000,000 raw combinations), exact generation refuses to
sweep exhaustively and fails closed with `weighted-outcome-library-generation-space-exceeded`, never silently
truncating. Recover with the public sampled workflow: `pokie generate <packageRoot> --sample <n> --seed <string>`,
`pokie build <project> --target outcomeLibrary --sample <n> --seed <string>`, or the exported
`generateSampledWeightedOutcomeLibrary({..., sampled: {sampleSize, seed}})` API. It directly performs `sampleSize`
independent seeded reel-stop draws (with replacement) through the same calculation path, without first enumerating
the raw space, and labels the result `"capped-coverage"`. `bounded: {sampleSize, seed}` remains a backwards-compatible
API option that samples only when the exact cap is exceeded; a space within `maxOutcomeSpaceSize` is always swept
exactly when using that legacy option. `sampleSize` must be a positive `bigint`; an invalid value fails with
`weighted-outcome-library-generation-invalid-sample-size` and points to the same public `--sample <n> --seed <string>`
recovery command.

`options.signal` (an `AbortSignal`) cancels a run in progress, throwing `WeightedOutcomeLibraryGenerationCancelledError`
with `processedRawIndex`/`progressTotal` and its own `checkpoint` (an `ExactEnumerationCheckpoint`). For the
`"exact"` strategy, that checkpoint is a genuine resume point — pass it straight back in as a later run's own
`options.resumeFrom` and generation seeds its accumulation from the checkpoint's already-gathered grid weights and
continues sweeping raw tuples from `processedRawIndex`, so a chain of cancel/resume calls over a single logical
sweep merges into the exact same complete library an uninterrupted sweep would have produced. `resumeFrom` is only
ever valid for a run that itself resolves back to `"exact"`, and is checked against both the run's freshly-estimated
`progressTotal` AND a deterministic identity derived from the game/config/reel-layout it actually swept
(`sourceEnumerationId`) — a checkpoint from a different game or config that coincidentally shares the same raw
outcome-space size still fails closed with `weighted-outcome-library-generation-checkpoint-mismatch`, never merging
incompatible grid weights into a falsely "exact" result. `options.onProgress` is called periodically with the same
`(processedRawIndex, progressTotal)` pair.

### CLI usage: `generate` vs. `build`

```
pokie generate <packageRoot> [--mode <betModeId>] [--stake <number>]
 [--config-hash <hash>] [--library-id <id>] [--max-outcome-space-size <n>]
 [--exact | --sample <n> --seed <string>] [--estimate | --dry-run] [--out <file>]
 [--resume <file>] [--progress] [--format json]
```

```
pokie build <project> --target outcomeLibrary
 [--exact | --sample <n> --seed <string>] [--out <dir>]
```

`generate` is the CLI entry point for everything above: it loads `<packageRoot>` — a package built by
`pokie build` (or any package `loadPokieGame()` can require) — and drives *its own* session/win-calculation
runtime through `generateExactWeightedOutcomeLibrary`, exactly as described in "Generating" above. Its `--out`
artifact is raw weighted-outcome JSON for API/batch use; it is **not** a POKIE project and is not opened by
`inspect`/`sim`/`sample`/`validate`. Use `build --target outcomeLibrary` when you need the inspectable bundle
folder. This is a different workflow from outcome-library export (see
[Outcome Library Folder](outcome-library-folder.md#cli-usage)): that export never loads or executes a
`PokieGame` at all — it only folders `WeightedOutcomeLibrary` JSON (or JSONL outcome streams) that some earlier
step, such as `generate`, already produced. Folder readers likewise only ever inspect an already-built folder.
`generate` is the public workflow that runs a live game.

`build --target outcomeLibrary` is the equivalent project-to-library-folder workflow. `--exact` is the default; its explicit
form and `--sample <n> --seed <string>` make the choice visible in automation. The sampled form is passed through the
registry-owned `BlueprintStakeOutcomeLibraryWorkflow`, which performs only the requested draws and writes a normal
Outcome library folder; it can then be used with `pokie validate`, `pokie sim`, `pokie report`, `pokie replay`, and
`pokie serve` just like an exact folder.

- `<packageRoot>` — required. The game must opt into exact enumeration via
 `PokieGame.createExactEnumerationSession` (see "Opting a game into exact enumeration" above); a game that
 doesn't — one with no finite paid-spin reel enumeration, such as cascades or lock-and-spin — has no exact
 strategy, and `generate` fails closed with exit code `1` and the `WeightedOutcomeLibraryGenerationError`'s
 `weighted-outcome-library-generation-unsupported` code rather than guessing at one.
- `--mode <betModeId>` — the `betMode` threaded onto every generated outcome's record; also folds into the
 default `--library-id` (`<info.id>-<mode>` when `--library-id` isn't given). For an explicit runtime
 bet-mode interface, omitting `--mode` resolves its declared `Is Default` mode first: that resolved mode is
 selected on the enumeration session and is used consistently for the record, library id, and library mode
 name. It is not an implicit `base` label. Legacy metadata-only `BetModes` remain labels only; omitting the
 flag preserves their historical unlabeled/base-compatible library identity.
- `--stake <number>` — the stake threaded onto every generated round record; must be a positive number (see "library
 homogeneity" above — a library can only ever describe one stake).
- `--config-hash <hash>` — the `origin.configHash` threaded onto every generated round record.
- `--library-id <id>` — overrides the default `<info.id>[-<mode>]` library id.
- `--max-outcome-space-size <n>` — overrides the default 20,000,000-raw-combination bound above which `generate`
 refuses to sweep exhaustively (accepts an arbitrarily large decimal string, parsed straight to `bigint`, since a
 raw combination count routinely exceeds `Number.MAX_SAFE_INTEGER`).
- `--exact` — makes the default exact-only choice explicit. It is mutually exclusive with every sampled-generation
 option, so an invocation can never silently change from an exact sweep into a sample.
- `--sample <n> --seed <string>` — directly performs exactly `n` deterministic reel-stop draws through the same
 runtime calculation path, without first sweeping the full outcome space. The resulting library is honestly
 labelled `"capped-coverage"` and records both its sampled raw count and seed, so the same game/count/seed is
 reproducible. This is useful even for a small game when a deliberately limited Monte-Carlo library is wanted.
- `--bounded --sample-size <n> --seed <string>` — opts into the honestly-labelled `"capped-coverage"` strategy
 once the raw space exceeds `--max-outcome-space-size`; all three must be given together — `--sample-size`/`--seed`
 without `--bounded`, or `--bounded` without both of the other two, are rejected rather than silently ignored. A
 space within `--max-outcome-space-size` is always swept exactly regardless of whether `--bounded` was also given.
- `--estimate` / `--dry-run` — run only the cheap, non-enumerating `estimateExactOutcomeSpaceSize` probe and print
 the raw space size plus which strategy (`"exact"` or `"capped-coverage"`) a real run would resolve to, without
 sweeping a single reel-stop tuple or playing a round.
- `--out <file>` — write the generated `WeightedOutcomeLibrary` JSON to `<file>` in addition to the summary/JSON
 printed to stdout.
- `--resume <file>` — on a run cancelled by `Ctrl-C` (`SIGINT`), `generate` writes a resumable checkpoint to
 `<file>` and exits with code `130`, printing the exact command to rerun; passing the same `--resume <file>` on
 the next invocation reads that checkpoint back and continues the sweep from where it left off (see "Large
 spaces: bounds, capped-coverage, cancel/resume/progress" above — only ever valid for a run that itself resolves
 to `"exact"`). `Ctrl-C` without `--resume` still cancels (also exit code `130`) but loses all progress, since
 there's nowhere to persist the checkpoint to. On a run that completes normally, a stale checkpoint left over at
 `--resume <file>` from an earlier cancelled attempt is deleted, never silently reused by a later run.
- `--progress` — print periodic `processedRawIndex / progressTotal` lines to stderr while sweeping.
- `--format json` — print the full `{library, diagnostics}` result (or, with `--estimate`/`--dry-run`, the
 estimate report) as JSON to stdout instead of the default human-readable summary.

### Generator diagnostics on a folder

`OutcomeLibraryGeneratorDiagnostics` (`algorithm`, `strategy`, `totalOutcomeSpaceSize`/`sampledRawCount` — using the
same bigint-safe number-or-decimal-string convention `stake-engine-standalone.md`'s own `StakeEngineStandaloneExactDecimal`
uses, `seed` when `"capped-coverage"`, `pokieVersion`/`game`/`configHash`/`generatedAt`) is returned alongside every
generated library. Threading it into `OutcomeLibraryFolderModeInput.generator` copies it verbatim into that mode's
own library index entry (see [Outcome Library Folder](outcome-library-folder.md)) — present only for a mode
actually built by this generator, absent for one built from an already-computed outcome source.

## Whole-sequence variants in generation

Exact generation supports weighted sequence definitions. The raw space is
the product of each reel's positive-weight variant/stop event count, so caps and
progress reflect the joint space rather than one default strip. Zero-weight
alternatives stay in configuration/coverage metadata but produce no outcomes.
Weighted exact library weights are normalized joint grid probability masses;
exact-only libraries retain their existing combinatorial weights.

Both streamed disk staging and in-memory accumulation add weighted mass when
several events render the same grid. Sampled generation draws from the weighted
joint event distribution instead of treating alternatives as uniformly likely.
Grid records come from the existing forced-session calculation path and contain
no invented unique variant-selection identity. The source/checkpoint identity
binds variant IDs, weights, full arrays and ordering. Cancellation retains only
explicitly owned valid checkpoints, cleans ordinary temporary partitions and
publishes no completed library. See [weighted mathematics](math-modeling.md#weighted-whole-sequences).


Weighted whole-sequence reels now support lossless PAR interchange and rendered
Studio authoring. They are authored runtime alternatives with per-logical-round
selection denominators; `WeightedOutcomeLibrary` remains a precomputed-outcome
round record with its own analyzer/report route. Per-symbol `symbolWeights` is a third
supported action, whose PAR conversion is a diagnosed literal snapshot. No outcome-library
reconstruction edge to Blueprint/PAR or arbitrary TypeScript-source recovery is
implied by sequence interchange.

## Weighted bonus authoring

See [finite weighted bonus outcomes](weighted-bonus.md) for selection identity,
payout/duration units, authoring/interchange, restoration/replay, statistics and
custom-rule/target boundaries. The [launch support register](supported-mechanics.md)
maps every mandatory family separately from arbitrary custom callbacks.

See [finite same-type math optimization](optimization.md) for MathTarget units, policy validation, supported tuning interfaces, locks, results and explicit candidate publication.
