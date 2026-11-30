# slotgame-1 POKIE port — final results

This file records the result of the run described in `README.md`. The generated artifact is in
`out/stake/`; the full comparison is in `out/report.md` and `out/report.json` (both gitignored,
regenerable with `verify.sh`).

## Reverification on current develop

Re-run on 2026-11-30 against POKIE `develop` HEAD `39b7a608c` (the current commit when this
verification started; the tree also contains the later `pokie diff` foreign-directory fix described
below). `npm run build-cli`, the focused Stake/outcome-library tests (126 passed), and
`npm run typecheck` all pass.

Fresh artifact and comparison (deterministic seeds; same counts as the original run):

- `out/stake/`: 4 modes, `base=1`, `bonus=40`, `multiplier_bonus=70`, `collector_boost=100`;
  500,000 base books and 200,000 books per buy mode.
- `out/report.md` / `out/report.json`: **PASS** — identical modes/costs, event vocabulary and
  per-event key sets, non-`wincap` event sequences, top-level book keys, frontend `state`
  schema/consistency, and 0 integrity errors across 1,100,000 POKIE books and 4,000,000 original
  books.
- `out/pokie-report.json`: `pokie report out/stake` — 0 issues; RTP 95.8098% / 96.0257% /
  96.7674% / 96.0967% for base / bonus / multiplier_bonus / collector_boost.
- `out/pokie-diff.json`: `pokie diff <original publish_files> out/stake` — 0 issues on either side,
  all four modes matched by name; RTP deltas −0.4478 / −0.2290 / +0.5595 / −0.1019 percentage
  points respectively.

### Original release validator

The original game's `validate_publish.py` is a stricter, sample-level release gate. Running its own
`validate_mode()` against the POKIE artifact (via
`reference/validate_pokie_artifact.py`, which uses the POKIE `index.json` filenames) gives:

| Mode | Original validator | POKIE LUT RTP |
|---|---|---:|
| base | **FAIL** — outside 96.0%-96.7% | 95.8098% |
| bonus | PASS | 96.0257% |
| multiplier_bonus | **FAIL** — outside 96.0%-96.7% | 96.7674% |
| collector_boost | PASS | 96.0967% |

The two failures are sample-level and small: base is 0.1902 percentage points below the floor,
multiplier_bonus 0.0674 points above the ceiling. The POKIE model and a fresh run of the **current
original Python engine** agree on the underlying math: base feature mean 53.77045x (POKIE, 1M
features) vs 53.721155x (original Python, 200,000 features), implying ~97.0% base RTP for both. The
checked-in original 1M-book base artifact's own sample is 52.9636x (~96.26%), which is why it
passes. This is a source-revision/target issue (the checked-in base artifact predates parts of the
current source and `game_calculations.py`'s hash differs from the spec), not a POKIE export
difference. A release re-sample from the current source needs the source audit/targets reconciled
first; do not hide it by cherry-picking a seed.

### Additional POKIE fix found during this reverification

`pokie diff` rejected a manifest-less foreign Stake Engine directory, even though `pokie report`
and the standalone reader/analyzer already supported it. Fixed by sharing the report command's
standalone-directory recognition fallback; `pokie diff <original> <port>` now runs the same
bounded-memory pipeline (tested with `NODE_OPTIONS=--max-old-space-size=512`) and reports 0 reader
issues for both the original and POKIE artifacts.

## Provenance

- Original checkout: `/path/to/math-sdk/games/slotgame-1`
  (the checkout path originally supplied for this port does not exist).
- `game_config.py` SHA-256 `46b279dc8e3c99850ea807d87ce492afeb694b9a6da5eb48a21acf7dfbd28914`;
  canonical `BASE_REELS` SHA-256 `24db9fd098f938a24c31e84954bb29bdad69c63aa6939737854ec7dda48e6f82`.
- `game_calculations.py` SHA-256 `378b2b9b016d7054739c4592afc960eed9d615395ad2cc89b7bd44ee1993449e`.
  The checked-in spec text names `e0c73cc8…` for a prior revision of that file; every probability
  table and reel value used here matches the spec tables, and the Python reference reproduces the
  exact line/trigger numbers to the last digit.
- POKIE: started on commit `0c9df578a`; current `develop` HEAD during the run advanced to
  `62fb4fae9` (another agent's Studio merge). The two source fixes, the book-line extras hook and
  the example sit on top of the current tree.

## Verdict

**PASS: structure, event schema, frontend state, integrity and math (within sampling error) all match.**

- The POKIE artifact has the same four modes and costs as the original:
  `base=1`, `bonus=40`, `multiplier_bonus=70`, `collector_boost=100`.
- Same event vocabulary and same per-event key sets in every mode, including `wincap`.
- No non-`wincap` event-sequence-shape differences.
- Identical top-level book keys: `criteria`, `baseGameWins`, `freeGameWins`, `state`, plus the
  required `id`/`events`/`payoutMultiplier`.
- Identical frontend-state event vocabulary/key sets/sequence shapes, with 0 `state.finalWin`,
  `state.lineWin` sum, reveal-board or `maxWin` consistency errors.
- 0 integrity errors across 1,100,000 POKIE books and 4,000,000 original books:
  LUT/book bijection, ids, weights, `finalWin`/`setTotalWin` conservation and
  `holdAndWinEnd.bonusWin` floor/cap conservation.

## Weighted RTP

| Mode | Cost | Original 1M-book artifact | POKIE artifact (500k/200k books) | POKIE model (exact line + 1M features) | z (model − original) |
|---|---:|---:|---:|---:|---:|
| base | 1 | 96.2576% | 95.8098% | 97.0421% | 0.77 |
| bonus | 40 | 96.2547% | 96.0257% | 96.4120% | 0.70 |
| multiplier_bonus | 70 | 96.2079% | 96.7674% | 96.2833% | 0.39 |
| collector_boost | 100 | 96.1986% | 96.0967% | 96.0982% | −0.57 |

## Exact, sample-free checks

| Quantity | POKIE port | Original Python engine |
|---|---:|---:|
| Base line RTP (1,029,392 stop combinations) | 0.473862558704902 | 0.473862558704902 |
| Base line hit rate | 0.09826978785091754 | 0.09826978785091754 |
| Base line max win | 90x | 90x |
| Forced-entry line RTP (15,309 combinations) | 0.16868840613133 | 0.16868840613133 |
| Natural trigger rate | 0.009234783524250879 | 0.009234783524250879 |
| Forced reel-0 composition | J1=0.124533, R=0.871731, J3=0.003736 | same |
| Forced reel-2 composition | R=0.857143, J2=0.142857 | same |

All source distributions (base/bonus/multiplier/collector outer and middle, trigger cash,
multiplier) match the specification. POKIE's `VideoSlotWinCalculator` and the direct literal-line
evaluator agreed on 20,000 random boards (0 mismatches).

## Feature behavior (original / POKIE artifact / POKIE model)

| Mode | Mean respins | Mean collectors | Mean new symbols |
|---|---|---|---|
| base | 8.725 / 8.749 / 8.746 | 1.351 / 1.363 / 1.358 | 4.151 / 4.185 / 4.178 |
| bonus | 9.516 / 9.498 / 9.532 | 1.427 / 1.427 / 1.428 | 4.873 / 4.857 / 4.884 |
| multiplier_bonus | 8.468 / 8.480 / 8.466 | 1.390 / 1.390 / 1.389 | 3.937 / 3.949 / 3.938 |
| collector_boost | 15.061 / 15.077 / 15.067 | 2.686 / 2.687 / 2.685 | 10.645 / 10.656 / 10.648 |

Mean feature win (original / POKIE artifact / POKIE model):

- base: 52.9636x / 52.2051x / 53.7704x (z = 0.90)
- bonus: 38.3337x / 38.2364x / 38.3961x (z = 0.70)
- multiplier_bonus: 67.1773x / 67.5673x / 67.2296x (z = 0.39)
- collector_boost: 96.0304x / 95.9211x / 95.9295x (z = −0.57)

## POKIE issues found and fixed

1. `StakeEngineBundleStreamingExporter` used `firstRecord.provenance` instead of
   `firstRecord.origin`; every folder-backed streaming export crashed. Fixed, with a regression
   test (`tests/stakeengine/StakeEngineBundleStreamingExporter.test.ts`).
2. `StakeEngineOutcomeSourceReader` converted a whole decompressed books file to one JS string,
   hitting Node's ~512 MiB string limit on real 1,000,000-book modes. Fixed by decoding per line;
   `pokie report` now reads the full original base directory (1,000,000 books, 0 issues, RTP
   96.25756%, max 1383x).
   A follow-up bounded-memory path (`StakeEngineOutcomeSourceReader.analyzeFromDirectory()`)
   validates and reduces each books file one JSONL line at a time. The full original
   1,000,000-book `collector_boost` mode (615 MB compressed) completes with a 512 MiB heap — the
   path that previously aborted with OOM at 4 GiB — in about 3.5 minutes, 0 issues, RTP 96.19863%,
   max 5150x. `pokie report` and the standalone analyze/diff pipeline use this path automatically;
   `readFromDirectory()` remains the explicit materializing API for callers that need every outcome
   object, and manifest-bearing import validation keeps its own materializing contract.
3. **Added** an optional `withBookLineExtrasProjector(...)` hook to both Stake exporters. POKIE's
   default book line stays minimal, while this example uses the hook to emit the original
   `criteria`/`baseGameWins`/`freeGameWins`/`state` top-level fields.

## Remaining differences / gaps

- POKIE's default book-line shape is still `{id, events, payoutMultiplier}`; the extra fields are
  emitted here because the example opts into the extras projector.
- File names differ (`lookUpTable_<mode>_0.csv` vs POKIE's `lookup_<mode>.csv`); `index.json`
  names both, so Stake Engine can load either.
- JSON key order differs because POKIE writes canonical JSON; object order is not semantic.
- POKIE's authored Blueprint Lock & Spin cannot express per-cell coin spawning, accumulating
  collectors, a side Grand bank or per-mode respin distributions; `BlueprintStakeOutcomeLibraryWorkflow`
  rejects `mechanics.lockAndSpin` for Stake projection. The port uses POKIE's public line kernel,
  RoundRecord/library and exporter APIs instead.
- Exact enumeration is game-level: POKIE exposes `PokieGame.createExactEnumerationSession` for packages
  with a finite deterministic space, but this Hold&Win feature adds respin/coin randomness on top of the
  entry stops. The artifact is therefore a seeded sample; the exact line/entry/trigger pieces are
  enumerated exactly and reported above.
- The source's base RTP target (96.2%, cap 96.7%) is lower than the exact line + 1M-feature model
  estimate (97.04%); the original 1M-book sample (96.26%) is within ~1σ of the model. The current
  `game_calculations.py` SHA differs from the revision named in the spec, so the artifact may predate
  the current source; re-run the source artifact/audit from the current revision before treating
  96.2% as the current base RTP. This is a source provenance/target question, not a port discrepancy.
