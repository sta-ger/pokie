# slotgame-1 → POKIE → Stake Engine

This is a real-world port of the `Lightning Cash 3x3` math model from
`reelwin/math-sdk/games/slotgame-1` (Python, Stake Engine math-sdk) to POKIE, followed by a
POKIE Stake Engine export and a comparison against the original checked-in artifact.

The original source lives outside this repository at:

```
/path/to/math-sdk/games/slotgame-1
```

## What is ported

- `BASE_REELS` exactly as produced by `game_config.py` (after `_apply_reel_edits`), with the
  canonical reel-set SHA-256 `24db9fd0…e6f82`.
- 3×3 board, 5 fixed literal paylines, the original paytable, no wild substitution (`W` pays but
  does not substitute).
- Natural base stop weighting: J3 windows ×0.178, trigger-eligible windows ×0.840.
- Forced buy-entry stop weighting: trigger-eligible stops only, J3 windows ×0.03.
- Hold&Win: opening collect, collecting outer Sun cash into every sticky Collector, transient
  outer reels, 3-respin reset, full-grid termination, one-Grand-per-bonus reroll, side Grand bank,
  the natural-bonus 20× floor, remaining-headroom cap and the 5150× wincap.
- All four bet modes and their respin distributions: `base` (1×), `bonus` (40×),
  `multiplier_bonus` (70×), `collector_boost` (100×).
- Multiplier bonus: per-respin multiplier draw, uniform one-cash-symbol application, jackpots
  never multiplied, `multiplier`/`multipliedPositions` event fields.
- Original event vocabulary: `reveal`, `winInfo`, `setWin`, `setTotalWin`, `enterBonus`,
  `bonusTrigger`, `holdAndWinInit`, `holdAndWinRespin`, `holdAndWinEnd`, `wincap`, `finalWin`.
- Original compact frontend state trace (`state`) generator — implemented in the engine and
  exercised by `engine-selfcheck.mjs`.
- Original top-level book fields (`criteria`, `baseGameWins`, `freeGameWins`, `state`) — emitted
  through POKIE's new `withBookLineExtrasProjector(...)` hook.

## POKIE integration

The port uses POKIE's public APIs, not a fork of its line math:

- `VideoSlotConfig` + `VideoSlotWinCalculator` for the base-game 5-line kernel.
- `buildRoundRecord` with a `ValueWinComponent` carrying the Hold&Win feature win.
- `OutcomeLibraryFolderWriter` to persist one weighted library per bet mode.
- `StakeEngineBundleStreamingExporter` with a game-specific `StakeEngineRoundEventsProjecting`
  that emits the original event vocabulary, plus `withBookLineExtrasProjector(...)` for the
  original top-level `criteria`/`baseGameWins`/`freeGameWins`/`state` fields.
- `StakeEngineOutcomeSourceReader`/`StakeEngineStandaloneAnalyzer` (through `pokie report`) to read
  both artifacts, including the foreign original one.

POKIE's built-in `VideoSlotWithLockAndSpinSession` is **not** used: it models reel-respin locks, not
per-cell coin spawning with accumulating collectors, a side Grand bank and per-mode feature
distributions. POKIE's Blueprint → Stake projection also explicitly rejects any blueprint with
`mechanics.lockAndSpin` (`BlueprintStakeOutcomeLibraryWorkflow`), so this game cannot be expressed
through the current declarative Blueprint path. That is the main product-level gap surfaced by this
exercise.

## Reproduce

```bash
# From the repository root, build the ESM output and CLI (the example imports dist/esm and
# verify.sh uses dist/cli/pokie.js for the standalone report/diff steps).
npm run build-cli

cd examples/slotgame1-stake-port

# All steps: Python regression scenarios, libraries, Stake export, comparison, pokie report/diff.
./verify.sh
```

Individual steps, with configurable sizes:

```bash
node src/engine-selfcheck.mjs
node src/generate.mjs --base-samples=500000 --buy-samples=200000 --out=out
node src/compare.mjs --port=out/stake --features=1000000 --out=out/report
node ../../dist/cli/pokie.js report out/stake --format json > out/pokie-report.json
node ../../dist/cli/pokie.js diff /path/to/original/library/publish_files out/stake --format json --out out/pokie-diff.json
```

`compare.mjs` writes `out/report.json` and `out/report.md`. `pokie diff` is the POKIE-native
aggregate comparison and also accepts the original manifest-less math-sdk directory (it uses the
standalone reader, not the POKIE-only import path).

The original game's own release validator can be run against the POKIE artifact too; it is stricter
than the POKIE format checks because it hardcodes the math-sdk filenames and the 96.0%-96.7% RTP
band:

```bash
python3 reference/validate_pokie_artifact.py --publish-dir out/stake
```

That script needs the original checkout and a Python environment with `zstandard`.

## What “same” means here

Two independently generated Stake artifacts cannot be byte-identical: the original is a 1,000,000-
book sample from Python's RNG, the port is a separate seeded sample from POKIE's mulberry32 RNG.
The comparison therefore checks:

1. **Exact, sample-free math**: every base stop combination (1,029,392) and every forced-entry
   combination (15,309), the natural trigger rate, and the forced-entry composition.
2. **Feature behavior**: 1,000,000 simulated features per mode, compared with the original
   artifact's own 1,000,000-book sample and with direct executions of the original Python engine
   (`ref_feature.py` / `ref_buy_feature.py` during the investigation).
3. **Artifact integrity**: LUT/book bijection, integer Stake units, `finalWin`/`setTotalWin`
   conservation, `holdAndWinEnd.bonusWin` cap/floor conservation, event vocabulary and event key
   sets, top-level book keys, the frontend `state` schema/consistency, and weighted RTP from the
   published LUTs.

## Final result

A tracked summary is in [`RESULTS.md`](RESULTS.md). `out/report.md` (generated with 1,000,000
feature samples per mode) says:

**PASS: structure, event schema, frontend state, integrity and math (within sampling error) all match.**

| Mode | Cost | Original 1M-book RTP | POKIE artifact RTP | POKIE model RTP | z (model − original) |
|---|---:|---:|---:|---:|---:|
| base | 1 | 96.2576% | 95.8098% | 97.0421% | 0.77 |
| bonus | 40 | 96.2547% | 96.0257% | 96.4120% | 0.70 |
| multiplier_bonus | 70 | 96.2079% | 96.7674% | 96.2833% | 0.39 |
| collector_boost | 100 | 96.1986% | 96.0967% | 96.0982% | −0.57 |

All four modes have identical names/costs, identical event vocabularies, identical per-event key
sets, no non-`wincap` sequence-shape differences, identical top-level book keys (including
`criteria`/`baseGameWins`/`freeGameWins`/`state`) and identical frontend-state schemas, with zero
LUT/book/payout/state-conservation errors across the 1,100,000 POKIE books and 4,000,000 original
books.

## POKIE findings / fixes

1. `StakeEngineBundleStreamingExporter` read `firstRecord.provenance` while `RoundRecord` exposes
   `origin`, so any real streaming export of a folder-backed mode crashed with
   `Cannot read properties of undefined (reading 'game')`. Fixed in
   `src/stakeengine/StakeEngineBundleStreamingExporter.ts`, with a regression test in
   `tests/stakeengine/StakeEngineBundleStreamingExporter.test.ts`.
2. `StakeEngineOutcomeSourceReader` decompressed a whole books file and then called
   `.toString("utf-8").split("\n")`. A real 1,000,000-book mode exceeds Node's ~512 MiB maximum
   string length, so `pokie report` failed with `Cannot create a string longer than 0x1fffffe8
   characters`. Fixed by slicing the decompressed buffer per line
   (`src/stakeengine/standalone/StakeEngineOutcomeSourceReader.ts`); `pokie report` now reads the
   full 1,000,000-book original base directory (0 issues, RTP 96.25756%, max 1383x).
   The reader also gained `analyzeFromDirectory()`, a bounded-memory path that validates and
   reduces each books file one JSONL line at a time. `pokie report` and the standalone
   analyze/diff pipeline use it automatically. The full original 1,000,000-book
   `collector_boost` mode (615 MB compressed) now completes with
   `NODE_OPTIONS=--max-old-space-size=512` in about 3.5 minutes, 0 issues, RTP 96.19863%, max
   5150x. The legacy `readFromDirectory()` still materializes outcomes by design for callers
   that explicitly need them.
3. **Added**: POKIE's default `StakeEngineBookLine` remains the minimal
   `{id, events, payoutMultiplier}`, but both Stake exporters now expose
   `withBookLineExtrasProjector(...)`. This example uses it to emit the original
   `criteria`/`baseGameWins`/`freeGameWins`/`state` fields. Top-level book keys and state schemas
   now match the original.
4. `pokie diff` classified a Stake Engine directory only through `pokie-info.json`, so it rejected
   the original manifest-less math-sdk artifact even though `pokie report` already accepted it.
   Fixed by sharing the report command's standalone-directory fallback (see
   `cli/commands/internal/recognizeStandaloneStakeOutcomeDirectory.ts`), with a regression test in
   `tests/cli/commands/DiffCommand.test.ts`. Both commands now run the same bounded-memory
   standalone reader/analyzer/differ pipeline on foreign artifacts.
5. The authored Blueprint Lock & Spin gap and exact-enumeration gap are described below.

## Known differences / limitations

- POKIE's default book-line shape is still `{id, events, payoutMultiplier}`; the original fields
  are emitted here only because the example opts into the extras projector. A generic POKIE export
  that doesn't opt in stays minimal.
- File names differ (`lookUpTable_<mode>_0.csv` vs `lookup_<mode>.csv`); both are valid because
  `index.json` names them. The original release validator hardcodes the math-sdk names, so
  `reference/validate_pokie_artifact.py` calls its `validate_mode()` directly with the POKIE index.
- The original release validator also enforces a strict **sample** RTP band (96.0%-96.7%). The
  current POKIE artifact passes `bonus` (96.0257%) and `collector_boost` (96.0967%), but its
  `base` sample is 95.8098% (below 96.0%) and its `multiplier_bonus` sample is 96.7674% (above
  96.7%). This is not a POKIE format/schema difference: the POKIE model and a fresh run of the
  original Python engine agree on the current source (base feature mean 53.77045x vs 53.721155x
  over 200,000 features), while the checked-in original 1M-book base sample happens to be
  52.9636x. The source target/revision vs the checked-in artifact needs reconciling before a
  strict release re-sample; re-running the source audit/package pipeline is the right next step.
- JSON key order differs because POKIE writes canonical JSON; object key order is not semantic.
- Exact enumeration is a game-level decision, not an engine-wide guarantee: POKIE exposes
  `PokieGame.createExactEnumerationSession` for packages with a finite deterministic space, but this
  game's Hold&Win feature draws respin/coin randomness on top of the entry stops, so the port's artifact
  is a seeded sample (500,000 base books and 200,000 books per buy mode) rather than an exact outcome
  space. The exact line/entry pieces are reported separately. The original artifact has 1,000,000 books
  per mode.
- POKIE's `OutcomeLibraryFolderWriter` requires canonical (code-point) ascending ids. The port uses
  `canonicalSequentialOutcomeIds(count)`, which aligns the run so numeric and lexical order agree
  without leading zeros; in-memory arrays can alternatively opt into
  `sortOutcomesByCanonicalId: true`.
- Key order differs because POKIE's canonical JSON serializer sorts object keys; JSON object order
  is not semantic.
