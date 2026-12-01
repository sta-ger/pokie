[← Back to CLI README](../README.md)

# CLI

`pokie` ships a CLI alongside the library for creating and operating on [game packages](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md).
`npx --package @fromstan/pokie-cli pokie` starts the local Studio server and opens **global Studio Home** in your browser, even when launched
inside a game project. Choose a project explicitly to open its dashboard instead. For command-line help without
starting a server, use `npx --package @fromstan/pokie-cli pokie --help`.

```
npx --package @fromstan/pokie-cli pokie # Studio Home
npx --package @fromstan/pokie-cli pokie . # Studio for the current project
npx --package @fromstan/pokie-cli pokie ./my-game # Studio for a specified project
npx --package @fromstan/pokie-cli pokie --help # CLI help; no server
npx --package @fromstan/pokie-cli pokie --version # Installed version; no server
```

Use `npx --package @fromstan/pokie-cli pokie init <directory>` when you want a prepared game package immediately. Use `npx --package @fromstan/pokie-cli pokie create <name>`
from an interactive terminal to design an editable Blueprint Project, or add `--blank` / `--random` for a
non-interactive blueprint. Run `npx --package @fromstan/pokie-cli pokie <command> --help` before a workflow for its required arguments and
options.

**Terminology.** A **Game design** (also called a **Blueprint**, or Game Blueprint in older output) is the
JSON source. A **Project** is the folder CLI commands accept. A **Game package** is the built, runnable
output. The commands keep those older names where they appear in existing scripts, but they all refer to
the same three objects described in the [seven-object model](https://github.com/sta-ger/pokie-core/blob/develop/README.md#the-seven-objects).

## WASM quick start

WASM is a normal POKIE output format. Build a portable, self-describing component from a Blueprint (or a PAR workbook through its model-preserving import):

```sh
npx --package @fromstan/pokie-cli pokie build slot.blueprint.json --target wasm --out game.wasm
npx --package @fromstan/pokie-cli pokie game.wasm # open its Studio Project (browser Worker execution)
npx --package @fromstan/pokie-cli pokie validate game.wasm
npx --package @fromstan/pokie-cli pokie run game.wasm --seed demo
npx --package @fromstan/pokie-cli pokie sim game.wasm --rounds 6 --workers 1 --seed demo --format json
npx --package @fromstan/pokie-cli pokie replay game.wasm --round 6 --seed demo
```

WASM builds also support deterministic `pokie sim game.wasm --rounds <number> --seed <seed>` and `pokie replay game.wasm --round <number> --seed <seed>` through the portable runtime; neither command creates a game package. `pokie serve game.wasm` is intentionally unavailable because the portable component interface does not declare the local HTTP/server connector required by the dev server. It validates the build link and returns the normal supported action diagnostic before loading a package or allocating a server.

Use the same explicit seed for comparisons: run, sim and replay have different WASM defaults
(`pokie-wasm-cli`, `pokie-wasm-simulation`, `pokie-wasm-replay`). `replay --round N` plays through N rounds,
so its cumulative `totalBet`/`totalWin` match `sim --rounds N` with that seed and round record. Repeated replay
descriptors match after excluding `timestamp` and `durationMs`; repeated run output includes the same draw.
WASM simulation requires `--workers 1` and does not accept `--mode` or adaptive convergence; WASM replay
does not accept `--mode`. Omit replay `--out` when parsing stdout as JSON, or read the written JSON file:
with `--out`, stdout also contains a destination notice.

`npx --package @fromstan/pokie-cli pokie game.wasm [--no-open] [--host 127.0.0.1] [--port 3200]` opens that build’s Studio Project. Bare `pokie` still opens Home. Explicit `pokie inspect game.wasm` remains the terminal inspection route. Home Open, registered projects and recent projects resolve the same build without creating a TypeScript package. A missing, stale, swapped, malformed, or incompatible sidecar is rejected before executable actions are granted.

Studio verifies the Project-scoped bytes and sidecar on the server, in the browser, and in the production Web Worker. Play, fixed-limit single-Worker Simulation and Replay use the existing portable runtime and report/replay engines. Operations follow their individual declarations; serialize/restore and build detail are offered only when declared. Legacy components with only package info stay inspection-only. Validation reports module/descriptor/configuration integrity, ABI, runtime and host compatibility; it does not certify game mathematics. Browser jobs retain seeds, modes and file identities in the existing job/report/download routes. Cancellation terminates the owned Worker, and reload discovers the saved terminal/retry state without automatically resubmitting a run.

Build creates a **new output**: package directories must be new or empty; file targets, including zero-byte
PAR/WASM files, must not exist. WASM also refuses occupied integrity sidecars and PAR import companions.
Design Game and Build/Export expose editable/browsable destinations and refuse conflicts without an overwrite
action. Previews are advisory: execution checks again, so an occupied-after-preview destination is refused
unchanged. After a conflict, choose another destination and retry; the prior output and unsaved source remain.

WASM and generated Node games share `pokie.math.v2` evaluation for ordinary lines, ways and clusters,
including wilds, authored paytables and effective `availableBets`. Current ABI 3.0 generates stops and screens and
evaluates payouts through the shared WASM kernel from host draws. Stops use a bounded i32 array;
the host owns RNG continuation, ledger and IO. Feature-aware components support declared launch
mechanics, weighted whole-sequence reels, geometry and bet modes through the shared session interfaces.
Support remains composition-specific: opaque custom code/services and conflicting feature combinations
fail validation; execution support alone does not make a package a trusted optimizer tuning source. Blueprint is the source of truth;
PAR and complete declared package models use model-preserving
extraction, without compiling arbitrary TypeScript behavior. See [execution, identity and resource limits](https://github.com/sta-ger/pokie-core/blob/develop/docs/wasm-compatibility-boundary.md).

## `pokie run <game.wasm>`

Runs one deterministic round from a POKIE WASM build using the portable host. It needs no package installation, compiler, local server, or browser-only setup:

```sh
pokie run game.wasm --seed demo
```

`--seed` defaults to `pokie-wasm-cli`. The command prints the played round's sequence, draw, and seed. Use [`pokie validate`](#pokie-validate-project) first when a component has not yet been checked, and use [`pokie inspect`](#pokie-inspect-source) for its package info, supported actions, and available next actions.

Feature-aware builds also accept `--bet`, `--mode`, `--round-id` and
`--delivery stepwise|composite`. For example, `pokie run game.wasm --seed demo
--bet 0.05 --mode buy --delivery composite --format json` returns the actual
stake, mathematical win, wallet payout, reel-major samples and a restorable
checkpoint when `runtime.serialize` is declared. Ordinary arithmetic builds
retain their single-spin interface. The portable API owns continuation cursors.

## `pokie --help` / `pokie -h`

Prints the general usage line, the full list of commands with their descriptions, and the next workflow choices,
then exits with status `0`:

```
pokie --help
pokie -h
```

Both flags are answered by the CLI itself before any command runs. A flag that follows a command name still belongs
to that command: `pokie build --help` is `pokie build`'s to interpret, not a top-level help request.

## `pokie --version` / `pokie -V`

Prints the installed POKIE package version and exits with status `0`. This is a CLI-level flag, so it is never
parsed as a Studio option or confused with `pokie init --version <version>`.

```
pokie --version
pokie -V
```

## Invalid commands and recovery

An unknown command exits with status `1`, explains that it is unknown, and gives a next step. A close spelling is
suggested when one is unambiguous; for example, `pokie creat` suggests `pokie create --help`. Otherwise, run
`pokie --help` to browse every command. Command-specific missing arguments and option values also exit with status
`1` and print that command's `Usage:` line, which shows the required input.

## `pokie create [name]`

Designs a **Blueprint Project** — a standalone `GameBlueprint` JSON file (reels, symbols, paytable, reel
weighting) — through an interactive wizard, rather than a ready-to-run package. Reach for this when you want that
Blueprint file on its own: to build it with [`pokie build <file> --target tsPackage --out <dir>`](#pokie-build-project),
or to feed it into another tool (PAR sheet import/export, reel strip generation, a build pipeline of your own). To get a
ready-to-run package directly instead — the recommended way to start a new game — use
[`pokie init`](#pokie-init-directory) below.

```
npm i -g @fromstan/pokie-cli
pokie create sample-slot
```

Run in a terminal, `pokie create [name]` launches an interactive wizard that asks, in order, for: game id/name/
version; reels/rows; symbols; wild symbols; scatter symbols; available bets; paylines; paytable; reel weighting
(symbol weights or explicit reel strips); scatter-triggered free games (only asked at all if a scatter symbol was
declared); and the destination file. A given `<name>` *pre-fills* the id/name questions' own default instead of
requiring it to be typed. Once every question is answered, it runs a real math preview and prints the resulting
blueprint for confirmation before writing anything. Designs within the 25,000-outcome preview cap
show exact paid-spin/total RTP; larger designs show a deterministic 5,000-spin sampled estimate,
explicitly marked `not exact`. Free-games designs are sampled through the feature; the line reports completed
paid rounds and the accepted-spin budget (paid + free), so a feature-heavy design cannot masquerade as a
5,000-paid-round sample. The same preview also prints warnings before the Save prompt for RTP above 100%
or below 90%, hit frequency below 10%, a sampled 95% interval wider than ±10 percentage points, and free games
that can retrigger without a `maxFreeGames` cap.

```
Preview:
 Game: Sample Slot (id: "sample-slot", v0.1.0)
 Layout: 5 reels x 3 rows
 Symbols: A, K, Q, J
 Paytable: 4 symbol(s) with payouts
 Bets: 1, 2, 5
 Mechanics: (none)
 Math:        sampled RTP estimate 56.04% (95% CI 52.27%–59.81%) over 5,000 completed paid round(s) (5,000 accepted spins incl. free)
              hit 22.30% · volatility 1.3585 · not exact
              run "pokie sim ./sample-slot.blueprint.json --plays 10000" for a reproducible report
 Destination:./sample-slot.blueprint.json

Save this blueprint? [Y/n]: y
 created./sample-slot.blueprint.json

Game design (Blueprint) "Sample Slot" (id: "sample-slot") created at "./sample-slot.blueprint.json".

Build it:
 pokie build ./sample-slot.blueprint.json --target tsPackage --out <dir> --dry-run
 pokie build ./sample-slot.blueprint.json --target tsPackage --out <dir>
```

Declining that confirmation, cancelling (**Ctrl+C**), or closing the input stream (**EOF**) at any point — including
at the confirmation itself, or because the destination already exists — leaves no file behind; nothing is ever
written until every question has been answered and the preview has been confirmed.

### Interactive wizard walkthrough

**Every question has a default and shows it in `[brackets]`**, so pressing Enter through the entire wizard — without
typing a single answer — produces a complete, valid blueprint: one that passes `GameBlueprintValidator` with no
errors. Those defaults are not a second set of values maintained here: they are read off the same starter
blueprint `createStarterGameBlueprint()` builds internally, so an Enter-only run describes the same game (5×3,
symbols `A,K,Q,J`, their payouts and weights) apart from the generated id/name.

Typing an answer always overrides the default, so symbols, paytable entries and reel weighting can still be
specified by hand exactly as before. Two questions additionally accept `-` to opt out of the default entirely
rather than replace it: a paytable symbol answered with `-` gets no payout at all, and reel weighting answered
with `-` leaves weighting to the engine (no `symbolWeights`/`reelStrips` in the blueprint).

The wizard covers the same fields Studio's own guided **Design Game** editor does (game basics, layout, symbols and
their wild/scatter roles, reels, paytable, bets), plus the one mechanic Studio's guided editor doesn't offer yet:
scatter-triggered free games (see `mechanics.freeGames`) — asked only when at least one scatter symbol was
declared, since a free games award needs a scatter symbol to trigger off of. During creation a symbol marked wild
gets no paytable question or payout: an all-wild line resolves to no winning symbol id, so such an entry would be
dead data. Editing preserves an existing authored wild entry, which still receives the warning.
Selectable bet modes (`betModes`) aren't offered yet; add those by hand-editing the generated blueprint.

The game id question offers a ready-made suggestion rather than requiring one to be typed: the wizard mints a
single [`SlotGameNameGenerator`](#slotgamenamegenerator--randomgameblueprintgenerator) result once at the start of
the run — the same generator Design Game uses directly, never a second naming implementation — and offers its
`packageName` (e.g. `[blazing-riches]`) as the id default — the plain, words-only form, never `slug`'s numerically
suffixed one, since this id becomes the written filename's own default stem. Pressing Enter accepts it; typing
anything else always wins and is used verbatim as the id instead. That one suggestion is minted before the id
question's own reprompt loop, so it stays exactly the same across however many invalid attempts that question
takes — it is never re-rolled mid-run. The name question's own default follows suit: accepting the suggested id
defaults the name to the suggestion's `title` (e.g. `Blazing Riches`); typing a different id instead falls back to
title-casing that typed id, the same as before this generator integration existed.

The wizard assembles a plain `GameBlueprint` object — the same shape a `<config.json>` file has — and hands it to
`GameBlueprintValidator`, so everything in [`pokie build`](#pokie-build-project)'s own section (the field
format, validation rules) applies identically; the wizard has no *generation* logic of its own. It does do light,
per-prompt input-shape checks (a number is a number, a symbol id isn't blank,...), and a handful of these
deliberately mirror `GameBlueprintValidator`'s own error-level rules — specifically the ones cheap to check
immediately against fields already collected earlier in the same run (a paytable `matchCount` within the
symbol's evaluation bounds; a reel-weighting/reel-strip symbol that's actually one of the symbols entered earlier) — so a
typo is caught and re-asked on the spot instead of only surfacing as a validator error after answering every
remaining question. This is a convenience, not a second source of truth: the final answer is always whatever
`GameBlueprintValidator` decides once the wizard hands off its result, same as for `<config.json>`.

Per-question input handling:

- An answer that doesn't parse (e.g. non-numeric reels, a duplicate symbol id, a malformed `matchCount:multiplier`
 pair, a paytable `matchCount` outside its model bounds, a reel-weighting symbol not among the symbols entered earlier)
 prints a one-line reason and re-asks the same question — it never silently drops or guesses at bad input.
- Pressing **Ctrl+C** at any prompt cancels the wizard gracefully: it prints `Create cancelled.` and exits with a
 non-zero status without writing anything, rather than a stack trace. So does closing/exhausting the input stream
 (EOF) — e.g. a scripted/piped run that provides fewer answers than the wizard asks for.
- The paytable and reel-strip prompts are asked once per symbol/reel (so the number of prompts scales with how
 many symbols/reels you configured earlier in the same run).
- Reel weighting is a single choice up front — blank for default weights covering exactly the symbols entered
 earlier (the preset's own weight for every symbol it knows, a rarest-first fallback for any it doesn't), `w` for
 symbol weights typed by hand (one combined `symbol:count` line), `s` for explicit reel strips (one line per
 reel), or `-` for the engine's built-in default weighting — mirroring the blueprint's own
 `reelStrips`/`symbolWeights` mutual exclusivity.
- When creating, a blank paytable answer applies the starter preset's entry when it fits the symbol's bounds,
 otherwise a generated ladder up to the chosen reel count. When editing, Enter preserves the authored entries,
 including counts above `reels`, explicit zeros, empty entries and omitted payouts. A layout change never
 substitutes a creation ladder; incompatible authored counts receive validation before Save.
 Line/ways counts are integers in `2..reels`; cluster counts are in `2..evaluationCells`; scatter counts are
 in `1..evaluationCells`, where `evaluationCells = reels * evaluatedRows` (normally `reels * rows`).
 Answer `-` to leave a symbol without a payout. A finite nonnegative multiplier is accepted: `2:0` authors an
 explicit zero award, and `2:0.5` pays half the stake. Each comma-separated pair must contain exactly two
 nonempty fields; empty, negative and non-finite multipliers and extra fields are rejected with retry available.
- Symbol ids can't contain `:` — the wizard's own prompts reuse it as a pair separator later on (paytable, symbol
 weights), so a symbol id containing one would be unparseable there.
- Wild/scatter symbols must each be one of the symbols already entered, and a symbol can't be both at once. Leaving
 either question blank omits `wilds`/`scatters` from the blueprint entirely, rather than writing out an empty list.
- Free games, when asked at all, offers the first declared scatter as the trigger symbol's own default (or `-` to
 skip the mechanic entirely), then asks for its `matchCount:games` award pairs (e.g. `3:8,4:15,5:20`).
 Counts must be integers >= 1 and grants must be nonnegative integers: `1:1` and `2:0` are valid.
 Grant counts have no upper bound in the model; an unreachable count does not trigger an award.
 Empty fields, negative or fractional values, non-finite values and extra colon-separated fields are rejected
 with retry available. Enter preserves an existing grant map when editing; without a default, at least one
 authored pair is required.

Answers can also be piped/scripted (e.g. `printf '...\n...\n' | pokie create`, or piping a saved answers file) —
each question is answered from the piped input in the same order it would be asked interactively, one line per
prompt, and the same reprompt-on-invalid-input and EOF-cancellation rules apply.

Piped answers are accepted from a pipe or a redirected regular file. With neither a terminal nor piped input
(a CI job with no stdin, `/dev/null`, or an otherwise closed stream), `pokie create`/`pokie create [name]` exits
immediately with guidance toward its two non-interactive shortcuts below, instead of hanging or silently
cancelling:

```
pokie create needs an interactive terminal (or piped/scripted answers) to run its Blueprint wizard, and this
one has neither. Re-run inside a terminal, pipe answers into it, or use a non-interactive shortcut instead:
"pokie create --blank" (a bare-minimum blueprint) or "pokie create --random" (an always-valid randomly
generated one).
```

Options:

- `--blank` — **non-interactively** write the bare-minimum blueprint (3x3, three symbols, one payout each, no
 paylines/`symbolWeights`/`availableBets`) instead of running the wizard — never prompts, for someone who wants to
 author every field themselves or run this from a script. `<name>` still overrides the package id/name;
 `--out <file>` still picks the destination.
- `--out <file>` — the wizard's own destination question defaults to this instead of
 `./<info.id>.blueprint.json` (still editable, like every other question); with `--blank`/`--random`, writes
 here directly, without asking. It fails if the destination file already exists — pick a different `--out` path,
 or remove/edit the existing file first.

### `pokie create [name] --random`

Writes a random, always-valid `GameBlueprint` to a Blueprint Project file, rather than building a package — same as
the plain `pokie create` path above, just with randomly generated content. This is POKIE's one entry point for
first-class random game generation — there is no `pokie build random`/`--random`; building the written file into a
real package is a separate, explicit second step (see below). Its reel weighting is always expressed as valid
**per-reel generation**: an independent, reproducible `reelStripGeneration` entry per reel, inspectable straight
off the written file. For `--preset default`, `DefaultRandomGameBlueprintStrategy` already generates its reel
weighting this way by itself; for `--preset variant`, when `RandomGameBlueprintVariantStrategy` instead picks a
flat `symbolWeights` map, `pokie create` converts it into the same per-reel shape (targeting the same symbol:weight
ratio) before writing — a blueprint that already carries its own literal `reelStrips`/`reelStripGeneration` is left
untouched.

```
pokie create --random # name and file path picked for you
pokie create my-random-game --random # named./my-random-game.blueprint.json instead
pokie create --random --seed 42 # reproduce a specific earlier random blueprint
pokie create --random --seed 42 --preset variant # same seed, richer strategy -- a different game
pokie create --random --out my-game.blueprint.json # write to a specific path instead
```

```
Generated random game "Blazing Riches" (id: "blazing-riches") from seed 1845220913.
Reproduce this exact game with: pokie create --random --seed 1845220913 --preset default
Origin: generator 1.2.0, strategy "default-line-pay".
 created./blazing-riches.blueprint.json

Game design (Blueprint) "Blazing Riches" (id: "blazing-riches") created at "./blazing-riches.blueprint.json".

Build it:
 pokie build ./blazing-riches.blueprint.json --target tsPackage --out <dir> --dry-run
 pokie build ./blazing-riches.blueprint.json --target tsPackage --out <dir>

RTP note: the default preset now generates paylines and a payout scale targeting ~96% RTP,
  but no random seed is guaranteed to hit a release target. Verify before shipping.
  Check it before building a release package: pokie sim ./blazing-riches.blueprint.json --plays 10000 --seed 1845220913
```

`<name>`, when given, becomes the game's display name; its package id (and, via the default output path, the
written filename) is lowercased and slugified into an npm-safe form, so "My Game" becomes id `my-game` while the
title stays "My Game". Omitted, a generated name/id is used for both instead. The blueprint is validated before writing — a
validation error exits non-zero with a printed explanation instead of writing anything — and no package is ever
built here: `pokie create --random` only writes the blueprint file. For `--preset variant`, the CLI additionally
runs an exact model calculation where the shape permits (lines, paylines, ways) or a deterministic two-pass
1,000 + 5,000-spin preview (clusters), then scales the paytable linearly to target ~96% RTP before writing; that
preview is calibration, not a release verification. Feed the result into
[`pokie build <file> --target tsPackage --out <dir>`](#pokie-build-project) for a real, playable package.

> **No target-RTP promise.** `RandomGameBlueprintGenerator`'s math is *structurally* valid — every blueprint it
> produces is guaranteed to pass [`GameBlueprintValidator`](#validation) with zero errors and zero warnings, by
> construction. The `default` preset generates extra paylines and a small payout scale to target a normal ~96%
> RTP, but a specific seed is still not a release guarantee. The `variant` preset is a shape generator first: its
> standalone strategy can produce ways/clusters with RTP far outside a normal slot range. `pokie create --preset
> variant` therefore calibrates the written paytable with an exact calculation or a deterministic two-pass
> 1,000 + 5,000-spin preview and reports the measured value and scale it applied; programmatic users of
> `RandomGameBlueprintVariantStrategy` still get the raw structural shape. Run a real [`pokie sim`](#pokie-sim-packageroot) (thousands of rounds) on the built package
> before treating a randomly generated game as anything more than a starting point. `pokie create --random`
> prints the same reminder and a copy-ready `pokie sim` command after writing the file; the command line does not
> claim an RTP estimate it has not measured.

`--random` generates a complete `GameBlueprint` in memory using two public, standalone services also available
programmatically:

- [`SlotGameNameGenerator`](#slotgamenamegenerator--randomgameblueprintgenerator) — picks a themed name (e.g.
 `title: "Blazing Riches"`) from small curated word lists, projected as a `title`/`slug`/`packageName` triple;
- [`RandomGameBlueprintGenerator`](#slotgamenamegenerator--randomgameblueprintgenerator) — fills in reels (3-6),
 rows (3-4), 5-8 symbols, a paytable, and reel weights, using `SlotGameNameGenerator` for the info, and one
 of two `RandomGameBlueprintStrategy` implementations (see `--preset` below) for the mechanic-bearing fields.

Both take an optional integer `seed`: the same seed (and the same `--preset`) always produces the exact same
name/blueprint. Options:

- `--seed <integer>` — reproduce a specific earlier random game. Omit it to mint a fresh one — the seed actually
 used is always echoed back on the first line, together with the exact command to reproduce it.
- `--preset default|variant` — which `RandomGameBlueprintStrategy` fills in the mechanic-bearing fields. Defaults
 to `default`:
 - `default` (`DefaultRandomGameBlueprintStrategy`, `provenance.strategy` `"default-line-pay"`) — the
 line-pay shape (reels/rows/symbols/paytable/`paylines`/`reelStripGeneration`, no
 wilds/scatters/`winModel`) — its reel weighting is always inspectable, already-per-reel-generated content, not
 a flat `symbolWeights` map. It generates enough distinct paylines (and a small payout scale) to target a
 normal ~96% RTP instead of the old one-line-per-row result, which could land in the 20–40% range;
 still verify the actual value with `pokie sim` before treating a specific seed as tuned math;
 - `variant` (`RandomGameBlueprintVariantStrategy`, `provenance.strategy` `"random-variant"`) — a richer shape
 drawn from the same guaranteed-valid space: custom paylines, "ways"/"clusters" `winModel`, and literal
 `reelStrips` in place of `symbolWeights`, picked per build (never combining `paylines` with a `winModel`, since
 `GameBlueprintValidator` warns on that combination).
 Same seed *and* same `--preset` always reproduces the same blueprint — switching `--preset` with the same seed
 produces a different game, since it selects an entirely different strategy.

The line right after the reproduce-command hint — `Origin: generator <generatorVersion>, strategy
"<strategy>".` — echoes `RandomGameBlueprintResult.provenance` (also available programmatically, see below):
`generatorVersion` identifies `RandomGameBlueprintGenerator`'s own algorithm version (bumped only when a change
would make the same seed produce a different blueprint) and `strategy` identifies which `RandomGameBlueprintStrategy`
actually built the mechanics (`"default-line-pay"` or `"random-variant"`) — together with the seed, enough to know
*exactly* what produced a given generated blueprint without re-deriving it from its own content.

#### `SlotGameNameGenerator` / `RandomGameBlueprintGenerator`

Both are ordinary, standalone exports from `"@fromstan/pokie-core"` — useful outside the CLI too (tooling, tests, generating
several candidate games to pick from):

```ts
import {RandomGameBlueprintGenerator, RandomGameBlueprintVariantStrategy, SlotGameNameGenerator} from "@fromstan/pokie-core";

const {title, slug, packageName} = new SlotGameNameGenerator().generate(); // fresh every call
const reproduced = new SlotGameNameGenerator().generate({seed: 42}); // deterministic for seed 42
const themed = new SlotGameNameGenerator().generate({theme: "cosmic", style: "bold", wordCount: 3});
const batch = new SlotGameNameGenerator().generateUnique(5, {seed: 42}); // 5 distinct titles, one seed

const {blueprint, seed, provenance} = new RandomGameBlueprintGenerator().generate(); // seed is minted and echoed back
const reproduced = new RandomGameBlueprintGenerator().generate({seed}); //.blueprint deep-equals blueprint above
const variant = new RandomGameBlueprintGenerator(new SlotGameNameGenerator(), new RandomGameBlueprintVariantStrategy());
```

`SlotGameNameGenerator.generate(request?)` accepts an optional `seed`, `theme`, `style`, `wordCount` (`2 | 3`),
`exclusions` (titles to never produce), and a custom `vocabulary` (`{adjectives, nouns}`) that fully replaces the
built-in theme/style word pools. `generateUnique(count, request?)` returns `count` results sharing one batch seed,
with pairwise-distinct titles; either method throws `SlotGameNameExhaustedError` if the vocabulary/exclusions are
too tight to satisfy within its attempt limit. `title` is the display name, `slug` is a directory/info-id-safe
form with a numeric suffix (e.g. `"blazing-riches-4821"`), and `packageName` is an npm-package-name-safe form with
no suffix (e.g. `"blazing-riches"`) — the same title always yields the same `packageName`, unlike `slug`. The
suffixed `slug` is available through the design workflow when a guaranteed-distinct id is wanted, but nothing that *creates*
a game uses it: both [`pokie create`](#pokie-create-name)'s own wizard and `RandomGameBlueprintGenerator` name
games from `packageName`, so generated ids stay words-only.

`RandomGameBlueprintGenerator.generate(request?)` accepts an optional `{seed?, overrides?}` — `overrides` is an
`{id?, name?}` override (what `pokie create [name] --random` uses to pin the info to the given `<name>` instead
of a generated one) — pass a `name` to use it verbatim with an id slugified from it, or both `id`/`name` to pin both
explicitly. Its constructor optionally takes a name generator, a `RandomGameBlueprintStrategy` (defaults to
`DefaultRandomGameBlueprintStrategy`; pass `RandomGameBlueprintVariantStrategy` for the same richer mechanics
`--preset variant` selects), and a `GameMechanicCompatibilityPolicy` that rejects an incompatible strategy at
construction time rather than at `generate()` time. The result's `provenance` (`{generatorVersion, strategy, seed}`)
is what the CLI's `Provenance:...` output line above echoes.

`SlotGameNameGenerator` is also the implementation behind every name the CLI itself suggests — Design Game (see
below) and [`pokie create`](#pokie-create-name)'s own wizard's game-id suggestion both call through it directly;
neither re-implements naming, slugging, or theming on its own.

## `pokie edit <blueprint> [--out <file>]`

Interactively edits an existing **Blueprint Project** (a `GameBlueprint` JSON file — see [`pokie
create`](#pokie-create-name)) through the exact same wizard `pokie create` runs, just seeded with the file's own
current values instead of the starter template:

```
pokie edit sample-slot.blueprint.json
```

Every question shows the value already on the loaded file as its own default, and pressing Enter *preserves* it
rather than falling back to some other value — the same "traverse every section" flow `pokie create` uses (game
basics, layout, symbols/wild/scatter roles, available bets, paylines, paytable, reel weighting, scatter-triggered
free games), just editing in place instead of designing from scratch. Once every question is answered, it validates
the result (same `GameBlueprintValidator` every other Blueprint path uses — see [`pokie build`](#pokie-build-project)
for the field/validation rules) and prints a diff against the file as it was loaded:

```
Changes:
 version: 0.1.0 -> 0.2.0
 symbols: ["A","K","Q","J"] -> ["A","K","Q","J","W"]
 wilds: (none) -> ["W"]

Destination: sample-slot.blueprint.json

Save this blueprint? [Y/n]: y

 saved sample-slot.blueprint.json

Game design (Blueprint) "Sample Slot" (id: "sample-slot") saved at "sample-slot.blueprint.json".
```

Nothing is written until that confirmation — declining it, cancelling (**Ctrl+C**), closing the input stream
(**EOF**), or a validation error all leave the original file completely untouched, at any point in the run. The
write itself is atomic (staged beside the destination, then renamed into place — see `writeFileAtomically`), so a
failed or interrupted save can never leave a truncated or partially-edited file behind either.

Editing is a round trip, not a rebuild. Fields the wizard does not ask about are preserved exactly as loaded:
`info.description`/`info.author`, top-level declarations such as `betModes`, and mechanics the guided wizard does
not expose (`cascade`, `lockAndSpin`, `jackpot`, `respins`, `collection`, `modifiers`). Free-games editing merges only
`scatterSymbol`/`awardsByCount`; explicit `maxFreeGames` and `retriggerPolicy` survive. If a removed symbol makes a
preserved mechanic invalid, the canonical validator reports the conflict instead of the wizard silently deleting
that mechanic.

`--out <file>` is a **Save As**: the result is always written there instead of overwriting `<blueprint>`, leaving the
original file untouched. The destination question still shows `--out`'s value as its own default and still asks, but
unlike every other question here it isn't actually editable — whatever it's answered, the file is written to `--out`.

A blueprint whose reel weighting is a "generated" `reelStripGeneration` (see [`pokie reel
generate`](#pokie-reel-generate-blueprintjson) and `docs/reel-strip-generation.md`) has that field carried through
completely untouched — the reel-weighting question isn't even asked in that case, since this wizard has no way to
represent that shape. `pokie reel generate` remains the one dedicated editor for it; edit everything else about the
blueprint with `pokie edit`, then adjust its generated reels separately.

Pointed at a path that resolves to a project type other than `blueprint` (an already-built `tsPackage`, a `wasm`
component, an `outcomeLibrary`/`stakeAdapter` export, a `parWorkbook`), `pokie edit` never even reaches the wizard —
it reports the same resolver-derived supported action diagnostic every other migrated CLI command does (see
`describeUnsupportedProjectOperation`), explaining which supported action is missing and which project types actually
support editing:

```
"edit" is not supported for a "tsPackage" project (missing the "blueprint.build" capability). No project type currently supports it.
```

Answers can also be piped/scripted exactly like [`pokie create`](#pokie-create-name): one line per prompt, with
the same reprompt-on-invalid-input and EOF-cancellation rules, so a CI or scripted edit can keep every default and
still confirm the final save deliberately. Without a terminal **or** piped/redirected stdin, `pokie edit` exits
immediately with guidance instead of hanging or silently doing nothing. There is still no flag-only shortcut;
hand-edit the JSON file directly and check it with `pokie validate`/`pokie build --dry-run` when a script should not
drive the wizard at all.

## `pokie build <project>`

POKIE's universal build pipeline: resolves `<project>` to a POKIE project and builds `--target <format>` from
it, writing the result to `--out <path>` (default: a `<target>`-named sibling of `<project>`, except WASM defaults to `game.wasm`; e.g. building `tsPackage` from `./blueprints/sample-slot.blueprint.json` defaults
to `./blueprints/tsPackage`).

The build command supports targets: `blueprint`, `tsPackage`, `outcomeLibrary`, `stakeAdapter`, `parWorkbook`,
and `wasm`. Blueprint is the portable-WASM source; PAR workbooks use the same model-preserving
Blueprint import before publication. A resolved WASM build is not a source for another conversion, and an
arbitrary Node package is never compiled to WASM.

## `pokie generate <packageRoot>`

Generates a weighted outcome library from a runnable package's exact-enumeration runtime. The normal exact path
fails safely when the outcome space is too large or the game does not support exact enumeration; use the explicit
sampled form only when its deterministic approximation is the workflow you intend:

```
pokie generate./sample-slot --out outcomes.json
pokie generate./sample-slot --sample 10000 --seed audit-seed --format json --out outcomes.json
```

`--exact` is the default and is mutually exclusive with `--sample <n> --seed <string>`. `--estimate` (or
`--dry-run`) reports the selected strategy without writing or enumerating outcomes. `--mode`, `--stake`,
`--config-hash`, `--library-id`, `--max-outcome-space-size`, `--resume`, and `--progress` retain their exact
meanings from `pokie generate --help`; the help output is the complete grammar for this intentionally
specialized workflow.

`--out` writes a **raw weighted-outcome JSON library** for API/batch consumers, not a POKIE project: `inspect`,
`sim`, `sample`, and `validate` do not open it as a project. To create an inspectable Outcome Library bundle
(a folder with `index.json`), use:

```
pokie build ./sample-slot --target outcomeLibrary --out ./sample-slot-outcomes
```

## `pokie build <project> --target <format>`

The public CLI supports the executable output formats `json`, `markdown`, and `html`. Project-defined mode names are accepted where a command exposes `--mode`; `pokie sim` additionally accepts `all` to process every declared mode.

```
pokie build <project> --target <format> [--exact | --sample <n> --seed <string>] [--out <path>] [--dry-run] [--portable] [--details]
```

```
pokie build sample-slot.blueprint.json --target tsPackage --out sample-slot
cd sample-slot
npm install
```

Options:

- `<project>` — a path the CLI resolves to a POKIE project: a `GameBlueprint` JSON file (a `blueprint` project), or an
 already-built `tsPackage`/`outcomeLibrary`/`stakeAdapter` output folder, `parWorkbook` file, or `wasm` file. Missing or
 unrecognized throws, naming the project types the CLI understands.
- `--target <format>` — **required**; one of `blueprint`, `tsPackage`, `outcomeLibrary`, `stakeAdapter`, `parWorkbook`, `wasm`.
 Never an output directory (that's `--out`, below) — omitting it, or passing an unrecognized value, throws listing
 the full accepted vocabulary. `--target` must also be buildable from `<project>`'s own resolved type — building a
 unsupported source/target pair, for instance, throws naming which source types that target actually
 supports (`BuildOutputBuilderRegistry.describe(target)`, also available
 programmatically, reports the same thing without resolving a project first).
- `--exact` — only for `--target outcomeLibrary`; forces full exact enumeration instead of the managed
 capped-sampling default for a large Blueprint/package source.
- `--sample <n> --seed <string>` — only for `--target outcomeLibrary`; explicitly chooses `n` deterministic
 capped-sampling draws and records that choice in the library index.
- `--out <path>` — where the build output is written; optional, defaulting to a `<target>`-named sibling of
 `<project>` (`game.wasm` for `wasm`, a `.xlsx` file for `parWorkbook`, a `.json` file for `blueprint`, a bare directory for every other target). An explicit `--out`
 always overrides the default and never changes what `--target` means; for a file target it must keep the
 target's recognized suffix (`.json`, `.xlsx` or `.wasm`), because `inspect`, `validate` and later conversions
 reopen the artifact by that suffix. Must not already exist, or must be an
 empty directory (a file target like `wasm` or `parWorkbook` must simply not exist yet) — see [Conflict
 handling](#conflict-handling-an-existing---out-destination) below.
- `--dry-run` — validate and preview without writing anything.
- `--details` — print every package-extraction field and every comparison boundary in a package-to-Blueprint/PAR
 summary. Without it, the summary shows the model status, source, Blueprint hash, diagnostics, a count of fields by
 status and the number of comparison limits. The full list is audit evidence, not something a routine build needs
 on screen; it remains available in the conversion-evidence sidecar either way.
- `--portable` — for `--target tsPackage`, write a normal `@fromstan/pokie-core` version range (`^2.0.0`) instead of the default relative local `file:` link. Use this for a package that will be copied or published; the default keeps the generated package immediately loadable next to the checkout that built it without leaking an absolute host path into `package.json` or `package-lock.json`.

The executable source × target matrix is exported as `BUILD_PRODUCT_MATRIX`: its conditional supported edges are
`blueprint` → `tsPackage`/`outcomeLibrary`/`stakeAdapter`/`parWorkbook`/`wasm`, `tsPackage` → `outcomeLibrary`/`stakeAdapter`, plus `blueprint`/`tsPackage`/`parWorkbook`/`wasm` when public model extraction is complete,
`outcomeLibrary` → `outcomeLibrary`/`stakeAdapter`, `stakeAdapter` → `stakeAdapter`, and `parWorkbook` →
`blueprint`/`tsPackage`/`outcomeLibrary`/`stakeAdapter`/`parWorkbook`/`wasm`. Every other advertised cell reports its exact missing prerequisite and a next command. WASM is built from supported Blueprint models, including PAR imports and complete public package descriptors; legacy sidecar-only WASM remains inspection-only. PAR-derived targets first import a durable Blueprint intermediate; dry-run prints that stage and
any generated/reused Outcome intermediate without writing it.

A `blueprint` → `tsPackage` conversion is the classic "generate a game package from a `GameBlueprint`" path,
described in full below. Blueprint → PAR Workbook freezes generated, weighted, or default reels as a deterministic
literal snapshot in the workbook; the source Blueprint remains unchanged. Reimporting that workbook preserves each
reel's symbol multiset and therefore its probability distribution, but not necessarily the generated strip order:
a seeded trace may differ from the original Blueprint even when the math distribution is unchanged. Blueprint and package sources can also create or reuse their managed compatible Outcome
Library before producing an Outcome Library or Stake Engine output. Small finite reel-stop spaces are enumerated
exactly. To keep a newcomer-created large Blueprint usable on Node's normal memory limit, a larger managed
Blueprint/package export automatically writes a deterministic, labelled capped-coverage library (5,000 draws;
the package records its strategy and seed). Use `pokie build <project> --target outcomeLibrary --exact` only when
you specifically need every outcome and have sized memory and storage for the full outcome library; `--sample <n>
--seed <seed>` selects a different deterministic coverage size explicitly. The preflight warning now includes a
conservative time estimate and that `--sample` alternative, so a very large exact enumeration is a deliberate choice
rather than a surprise wait. When an exact Blueprint outcome library declares additive free games, the build
summary also derives the **exact whole-round RTP** from the paid-spin trigger distribution and prints the
paid-spin, free-games and trigger numbers. The same derivation is printed when a Stake Engine export is built
from that Blueprint. `pokie inspect` labels such a library as **paid-spin only** and points to `pokie sim` or
Studio exact math; the derivation lives in the build summary because only the source Blueprint knows an authored
`maxFreeGames` cap. Same-type Outcome, Stake, and PAR cells
republish their recognized output to a new destination. Every writer is atomic and validates its input before
publishing, never attempting to recover a game model from an outcome-based file.

Prepared Stake previews bind the consumed index, CSV weights, compressed books and
origin, including native optimizer inventories. A valid source edit requires a
fresh preview; refreshing its native inventory does not refresh an older operation.
Cancellation or registration rollback removes only owned publication output and
preserves unrelated replacement directories and their contents.

For random game generation, there is no `build random`/`--random` — generation and building are two separate,
explicit steps: [`pokie create --random`](#pokie-create-name---random) writes a Blueprint Project, then `pokie
build <the written file> --target tsPackage --out <dir>` turns it into a real package.

### `tsPackage` -> `blueprint`: public model extraction

```sh
pokie build ./my-package --target blueprint --out ./recovered.blueprint.json --dry-run
pokie build ./my-package --target blueprint --out ./recovered.blueprint.json
```

Preview reports the shared extractor's source kind, field-level diagnostics/defaults and comparison
boundaries without publishing files. Only a complete validated descriptor can build. Legacy/opaque
packages retain inspectable partial information and concrete recovery diagnostics. Builds publish a
separate Blueprint plus a bound conversion-details companion file; SIGINT cancels owned work. Opening
and inspecting a package never rewrites it or replaces its Studio identity. Open the resulting
Blueprint explicitly to edit it through the existing save/apply flow.

Package -> package/PAR/WASM uses the same extraction stage through Blueprint and keeps its conversion details.
Destination-specific restrictions still apply; supported weighted variants retain their identities in WASM.
The normal runtime Outcome/Stake routes keep their existing behavior. See the
[descriptor and evidence interface](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md#public-package-model-extraction) for support
boundaries and the difference between declaration fidelity and arbitrary-code losslessness.

### `blueprint` -> `tsPackage`: generating a game package from a `GameBlueprint`

Generates a working [game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) from a `GameBlueprint` — reels/rows, symbols, paylines,
paytable, and reel strips/weights for a standard line-pay video slot. It writes the exact same package
file set `pokie init` does (`package.json`, `package-lock.json`, `tsconfig.json`, `README.md`, `src/index.ts`,
`dist/index.js`) — `dist/index.js` is written directly rather than requiring a real `npm install`/`npm run build`
first. CLI/Studio builds link the running POKIE installation into the package for immediate local play;
`src/index.ts` is there so a real `npm run build`
(if you ever run one) still reproduces an equivalent `dist/index.js`. (`pokie create`, unlike `pokie build`/`pokie
init`, never writes a package at all — see [`pokie create [name]`](#pokie-create-name) above.)

To design the `GameBlueprint` first instead of building directly, use [`pokie create [name]`](#pokie-create-name)
to write a Blueprint Project file, then feed it into `pokie build <file> --target tsPackage --out <dir>` above. (For
a ready-to-run package directly instead, see [`pokie init [directory]`](#pokie-init-directory) below.) Both produce
the exact same `GameBlueprint` shape, go through the exact same validation ([`GameBlueprintValidator`](#validation))
and generation ([`GamePackageGenerator`](#pokie-build-project)), and the resulting package supports the exact same
[`build -> inspect -> validate -> sim -> report -> replay -> serve`/`dev` workflow](#workflow-build---inspect---validate---sim---report---replay---servedev).

`pokie build <config.json> --target tsPackage --out <dir>` validates the blueprint first (see below) and, if it has
no errors, creates `<dir>` — which must not already exist, or must be empty (see [Conflict
handling](#conflict-handling-an-existing---out-destination) below) — and writes:

- `package.json` — name/version/description from `info` (a default description if `info.description` is
 omitted), a `pokie` dependency, `start`/`server`/`client`/`build` scripts, and `pokie.entry`/`main`/`exports`
 all pointing at `./dist/index.js` — the exact same entry path `pokie init` packages compile their own
 TypeScript source into, written by the exact same shared `buildPackageJsonPatch` those commands use;
- `package-lock.json`/`tsconfig.json` — a lockfile seed matching the generated dependencies and the shared
 compiler config. CLI/Studio builds persist the running POKIE installation as a relative `file:` dependency
 in both manifests, so `npm install && npm run build` also works with an unpublished local candidate without
 leaking an absolute host path; use `--portable` for a version-range dependency that can be copied alone;
- `README.md` — a short orientation doc for the built package itself: what each file is, that `src/index.ts`/
 `dist/index.js` shouldn't be hand-edited, and the `build -> inspect -> validate -> sim -> report -> replay ->
 serve`/`dev` workflow below;
- `src/index.ts`/`dist/index.js` — a `PokieGame` implementation built from the blueprint: a `VideoSlotConfig`
 with the given reels/rows/symbols/wilds/scatters/paytable/paylines/reel strips, wrapped in a
 `VideoSlotSession`, with `getSessionSerializer()` returning `new VideoSlotSessionSerializer()`. Both files hold
 the exact same generated logic — organized into labeled sections (blueprint data, config assembly, `PokieGame`
 exports) with a short header comment naming the game and the `pokie` version that built it — no blueprint-
 hash and origin metadata is embedded, so re-running `pokie build` on an unchanged blueprint always regenerates
 byte-identical files. `dist/index.js` is written directly, not compiled from `src/index.ts`, so the package is
 locally loadable through the CLI/Studio runtime link without a compile step; `src/index.ts` is typed (`GameBlueprint`
 imported from `@fromstan/pokie-core`) so a real `npm run build`, if you ever run one, reproduces an equivalent `dist/index.js`.

The built package carries no metadata of its own about where it came from — no embedded blueprint copy, no
build-info file, no `src/generated` nesting — so a later source edit or rebuild never has to reconcile against,
or is constrained by, whatever produced it originally; see [Conflict
handling](#conflict-handling-an-existing---out-destination) below.

After generation, `pokie build` prints a build summary to stdout: the files it wrote, package root,
game id/name/version, blueprint hash, and source path (when known) — all computed purely for this printout, never
persisted into the package itself. `--dry-run` prints the equivalent preview (game id/name/version, reels x rows,
symbol count, payline count, bets, blueprint hash, the files a real build would generate, and the resolved
`--out` destination — explicit or defaulted, exactly as a real build would use it) without creating or touching
that destination at all. Exit code follows the same rule either way: non-zero if the blueprint has errors, `0` if
it's valid (warnings included).

### Republishing an already-built `outcomeLibrary`/`stakeAdapter`/`parWorkbook` output

`--target outcomeLibrary`/`stakeAdapter`/`parWorkbook`, given a `<project>` that already resolves to that same
output format, atomically copies it to `--out <path>` — the same "read it back with the exporter's own importer,
re-export unchanged" round trip each format's own import/export commands already exercise (see `pokie build
<config.json> --target stakeAdapter`/`pokie import <stakeDir>` and `pokie par export <config.json>` below).
`--dry-run` here only prints a one-line
"would build \<target\> from \<project\> to \<out\>" preview — there is no blueprint to validate or summarize for
these targets, since nothing is generated, only copied.

```
pokie build ./my-outcome-library --target outcomeLibrary --out ./my-outcome-library-copy
pokie build ./my-stake-export --target stakeAdapter --out ./my-stake-export-copy
pokie build ./my-par-sheet.xlsx --target parWorkbook --out ./my-par-sheet-copy.xlsx
```

### The `GameBlueprint` format

```ts
{
 info: {id: string; name: string; version: string; description?: string; author?: string};
 reels: number;
 rows: number;
 symbols: string[];
 wilds?: string[]; // must be a subset of "symbols"
 scatters?: string[]; // must be a subset of "symbols"
 // Row index (0-based) per reel, one array per payline. Omit for the engine's default: one
 // horizontal line per row (VideoSlotConfig's own default via HorizontalLines).
 paylines?: number[][];
 // symbolId -> matchCount -> bet multiplier, applied across every configured bet.
 paytable: Record<string, Record<string, number>>;
 // One strip (an ordered array of symbol ids) per reel. Takes precedence over reelStripGeneration
 // and symbolWeights. Unchanged since before reelStripGeneration existed.
 reelStrips?: string[][];
 // Per-reel build-time alternative to a literal reelStrips: one entry per reel (must have exactly
 // "reels" entries), each independently either a literal strip or its own generation config — see
 // "reelStripGeneration" below. Mutually exclusive with reelStrips (an error if both are set);
 // takes precedence over symbolWeights.
 reelStripGeneration?: ReelStripGenerationSpec[];
 // symbolId -> relative count, applied uniformly (independently shuffled) to every reel. Ignored
 // when reelStrips or reelStripGeneration is present. Omit all three for the engine's built-in
 // default weighting.
 symbolWeights?: Record<string, number>;
 availableBets?: number[];
}
```

A minimal example (5x3, 3 symbols, no wilds/scatters, default paylines and reel weighting):

```json
{
 "info": {"id": "sample-slot", "name": "Sample Slot", "version": "0.1.0"},
 "reels": 5,
 "rows": 3,
 "symbols": ["A", "K", "Q"],
 "paytable": {
 "A": {"3": 5, "4": 10, "5": 20},
 "K": {"3": 4, "4": 8, "5": 16},
 "Q": {"3": 3, "4": 6, "5": 12}
 }
}
```

A complete example using every optional field (wilds, scatters, `symbolWeights`, `availableBets`):

```json
{
 "info": {
 "id": "sample-slot",
 "name": "Sample Slot",
 "version": "0.1.0",
 "description": "A pokie build example: 5x3, wilds, scatters, weighted reels."
 },
 "reels": 5,
 "rows": 3,
 "symbols": ["A", "K", "Q", "J", "10", "W", "S"],
 "wilds": ["W"],
 "scatters": ["S"],
 "paytable": {
 "A": {"3": 4, "4": 7, "5": 14},
 "K": {"3": 3, "4": 6, "5": 11},
 "Q": {"3": 2, "4": 5, "5": 9},
 "J": {"3": 1, "4": 3, "5": 7},
 "10": {"3": 1, "4": 2, "5": 4},
 "S": {"2": 2, "3": 5, "4": 20, "5": 100}
 },
 "symbolWeights": {"A": 4, "K": 6, "Q": 8, "J": 10, "10": 12, "W": 3, "S": 2},
 "availableBets": [1, 2, 5, 10]
}
```

The workflow below uses the same shape, so it is guaranteed to work, not just parse.

### `reelStripGeneration` (build-time reel strip generation)

A **per-reel** alternative to hand-authoring `reelStrips`: an array with exactly one entry per reel, each entry
independently either a literal strip or its own build-time generation config run through the same
[`ReelStripGenerator`](https://github.com/sta-ger/pokie-core/blob/develop/docs/reel-strip-generation.md) you'd use programmatically. Literal and generated reels freely mix
within one blueprint — there is no blueprint-wide shared config, every "generated" reel is entirely independent
(own `length`, own `symbolCounts`/`symbolWeights`, own `seed`, own `constraints`). `pokie build` bakes the resulting
exact strips into the generated package as plain `reelStrips` — the runtime game module never depends on the
generation API at all, only ever seeing a plain literal array (the same shape a hand-authored `reelStrips`
blueprint already has).

```ts
type ReelStripGenerationSpec =
 | {type: "literal"; strip: string[]} // same data a reelStrips[i] entry would hold
 | {type: "generated"} & ReelStripGenerationConfig;

type ReelStripGenerationConfig = {
 length: number;
 // Exactly one of these two must be set.
 symbolCounts?: Record<string, number>;
 symbolWeights?: Record<string, number>;
 // Required (not optional): build-time generation must be reproducible.
 seed: number;
 roundingPolicy?: "floor" | "round" | "ceil"; // only with symbolWeights
 remainderTieBreakPolicy?: "symbol-id" | "declared-order" | "largest-weight-first"; // only with symbolWeights
 lockedPositions?: Record<number, string>;
 constraints?: ReelStripConstraintSpec[];
 maxAttempts?: number;
};
```

Generation is fully **deterministic**: each "generated" entry supplies its own `seed`, so building the same
unchanged blueprint always reproduces the same exact strip for every generated reel — and the same byte-identical
built package — exactly like a literal-`reelStrips` blueprint would.

`constraints` entries are plain JSON, not class instances — a `type` field picks which
[constraint](https://github.com/sta-ger/pokie-core/blob/develop/docs/reel-strip-generation.md#constraints-reelstripconstraint) to build, and every other field maps onto
that constraint's own constructor parameters:

```ts
type ReelStripConstraintSpec =
 | {type: "minimumCircularDistance"; minimumDistance: number; symbolIds?: string[]; wrapAround?: boolean}
 | {type: "maximumCircularDistance"; maximumDistance: number; symbolIds?: string[]; wrapAround?: boolean}
 | {type: "maximumConsecutiveOccurrences"; maximumConsecutive: number; symbolIds?: string[]; wrapAround?: boolean}
 | {type: "forbiddenAdjacency"; pairs: [string, string][]; wrapAround?: boolean; directed?: boolean}
 | {type: "requiredAdjacency"; pairs: [string, string][]; directed?: boolean; wrapAround?: boolean}
 | {type: "forbiddenSequence"; sequence: string[]; maximumOccurrences?: number; reversed?: boolean; wrapAround?: boolean}
 | {type: "requiredSequence"; sequence: string[]; minimumOccurrences?: number; maximumOccurrences?: number; reversed?: boolean; wrapAround?: boolean};
```

A complete example (one hand-placed literal reel, four independently generated reels — different lengths, seeds,
constraints, `symbolCounts` vs. `symbolWeights`, and a locked position):

```json
{
 "info": {
 "id": "generated-reels",
 "name": "Generated Reels",
 "version": "0.1.0",
 "description": "A pokie build example: 5x3, wilds, scatters, per-reel reel strips - one hand-placed, four generated at build time."
 },
 "reels": 5,
 "rows": 3,
 "symbols": ["A", "K", "Q", "J", "10", "W", "S"],
 "wilds": ["W"],
 "scatters": ["S"],
 "paytable": {
 "A": {"3": 4, "4": 7, "5": 14},
 "K": {"3": 3, "4": 6, "5": 11},
 "Q": {"3": 2, "4": 5, "5": 9},
 "J": {"3": 1, "4": 3, "5": 7},
 "10": {"3": 1, "4": 2, "5": 4},
 "S": {"2": 2, "3": 5, "4": 20, "5": 100}
 },
 "reelStripGeneration": [
 {
 "type": "literal",
 "strip": ["A", "10", "K", "10", "Q", "10", "J", "10", "A", "10", "K", "10", "Q", "10", "J", "10", "S", "W"]
 },
 {
 "type": "generated",
 "length": 30,
 "symbolWeights": {"A": 4, "K": 6, "Q": 8, "J": 10, "10": 12, "W": 2, "S": 2},
 "seed": 20260713,
 "constraints": [
 {"type": "maximumConsecutiveOccurrences", "maximumConsecutive": 3},
 {"type": "minimumCircularDistance", "minimumDistance": 6, "symbolIds": ["W"]}
 ]
 },
 {
 "type": "generated",
 "length": 28,
 "symbolWeights": {"A": 4, "K": 6, "Q": 8, "J": 10, "10": 12, "W": 2, "S": 2},
 "seed": 20260714,
 "constraints": [
 {"type": "maximumConsecutiveOccurrences", "maximumConsecutive": 3},
 {"type": "minimumCircularDistance", "minimumDistance": 6, "symbolIds": ["S"]}
 ]
 },
 {
 "type": "generated",
 "length": 34,
 "symbolCounts": {"A": 4, "K": 5, "Q": 7, "J": 9, "10": 7, "W": 1, "S": 1},
 "seed": 7,
 "lockedPositions": {"0": "W"},
 "constraints": [{"type": "maximumConsecutiveOccurrences", "maximumConsecutive": 2}]
 },
 {
 "type": "generated",
 "length": 24,
 "symbolWeights": {"A": 4, "K": 6, "Q": 8, "J": 10, "10": 12, "W": 2, "S": 2},
 "seed": 999
 }
 ],
 "availableBets": [1, 2, 5, 10]
}
```

**When generation fails** — a "generated" entry's constraints can't be satisfied within its own `maxAttempts` —
`pokie build` reports it exactly like a validation error: printed per failing reel with its index, seed, attempt
count, and the closest attempt's constraint violations, then exits non-zero without writing any files. Other
reels' generation is unaffected (each is entirely independent) — only the failing reel(s) are reported. This only
runs *after* validation passes (validation only checks `reelStripGeneration`'s shape — one entry per reel, each a
well-formed `{type: "literal", strip}` or `{type: "generated",...}` with a positive `length`, an integer `seed`,
exactly one of `symbolCounts`/`symbolWeights`, and a fully validated `constraints` array — every required field
present, correct types, unknown symbols, and numeric bounds checked per constraint `type`; see
[Validation](#validation) below) — whether a configuration is actually *satisfiable* is a question only
`ReelStripGenerator` itself can answer, by actually trying.

The built package itself carries no separate record of the generation that produced it — each generated reel's
resolved strip is created straight into a plain `reelStrips` array embedded in `dist/index.js`, with the
`reelStripGeneration` config (including each reel's own `seed`) gone entirely; the runtime module never depends
on the generation API. `pokie build`'s own console summary's `blueprint hash`, though, is computed from the
blueprint exactly as **authored** (with its `reelStripGeneration` array intact), not from the created
`reelStrips` a build produces — two different authored configs that happen to generate byte-identical strips
still hash differently.

### Validation

Every field above is checked before anything is generated: `info.id`/`name`/`version` must be non-empty
strings; `reels`/`rows` must be positive integers; `symbols` must be a non-empty array of unique non-empty
strings; `wilds`/`scatters` must be arrays of unique symbol ids with no overlap between the two; `wilds`/`scatters`/
`paytable` keys/`reelStrips` symbols/`reelStripGeneration` symbols/`symbolWeights` keys must all reference symbols
actually listed in `symbols`; `paytable` match-counts must be integers in `2..reels` for line/ways symbols,
`2..evaluationCells` for cluster symbols, or `1..evaluationCells` for scatter symbols, with finite nonnegative
multipliers. `evaluationCells` is `reels * evaluatedRows`: `evaluatedRows` is `rows` unless `screenGeometry`
defines a separate evaluated window. Free-game grant counts are integers >= 1 and grants are nonnegative
integers; omitted grants pay no free games. `paylines` entries must have exactly `reels` row indexes, each within
`[0, evaluatedRows)`; `reelStrips` must have exactly one strip per reel; `reelStripGeneration` must have exactly one entry per reel, each entry either a
well-formed `{type: "literal", strip}` (a non-empty array of known symbol ids) or `{type: "generated",...}` with
a positive `length`, an integer `seed`, exactly one of `symbolCounts`/`symbolWeights`, well-shaped
`lockedPositions`, a positive `maxAttempts`, and valid `roundingPolicy`/`remainderTieBreakPolicy` enum values where
present; `availableBets` must be positive numbers.

Every `constraints[]` entry inside a `"generated"` reel is fully validated too, not just its `type`: every field
that `type` requires must be present with the correct JS type (a number, a boolean, an array of known symbol ids,...), numeric bounds must make sense (positive/non-negative integers, and for `requiredSequence`,
`maximumOccurrences >= minimumOccurrences`), and any symbol id referenced anywhere in the spec (`symbolIds`,
sequence/pair entries,...) must actually be listed in `symbols`.

A `symbolCounts` entry of exactly `0` is treated as **absent from that reel** for reachability purposes (it will
never actually land), exactly like a symbol simply omitted from a literal `reelStrips` entry — declaring
`{A: 5, B: 0}` does not make `B` reachable via that reel.

Since `reelStrips` (or, absent that, `reelStripGeneration`, or absent that, `symbolWeights`) fully replaces the
engine's default reel generator, every symbol referenced by `paytable`/`wilds`/`scatters` must also actually appear
somewhere across it — otherwise that payout, wild, or scatter can physically never land, which is flagged as an
error, not a warning. Note that this only checks `reelStripGeneration`'s declared `strip`/`symbolCounts`/
`symbolWeights` content — whether a `"generated"` reel's generation actually *succeeds* is checked separately,
after validation passes (see [`reelStripGeneration`](#reelstripgeneration-build-time-reel-strip-generation) above).

Setting both `reelStrips` and `reelStripGeneration` is an error (not a warning): a reel's strip must come from
exactly one of them, so there's no sensible precedence to fall back to. Within a single blueprint, though, literal
and generated reels freely mix — that mixing lives entirely inside `reelStripGeneration`'s own per-reel array (a
`{type: "literal",...}` entry alongside `{type: "generated",...}` entries), not between `reelStrips` and
`reelStripGeneration`.

A number of further checks catch configs that parse fine but are almost certainly mistakes, so they're reported as
**warnings** rather than errors (they don't block generation): a paytable entry for a wild symbol's own id (an
all-wild line resolves to no winning symbol id, so the entry is never looked up); setting both `reelStrips` and
`symbolWeights` (`reelStrips` wins, `symbolWeights` is ignored), or both `reelStripGeneration` and `symbolWeights`
(`reelStripGeneration` wins); duplicate `paylines` entries or duplicate `availableBets` values; a `reelStrips`
entry shorter than `rows` (guaranteed to repeat a symbol within a single spin due to wrapping); a `paytable` entry
that pays less for more matching symbols than for fewer; a non-wild, non-scatter symbol in `symbols` with no
`paytable` entry at all (it can never win anything); and `reels`/`rows` values above 10 (unusually large for a
line-pay video slot).

#### Math-quality warnings

A further set of warnings look for blueprints that parse and generate fine but are likely to produce an
unrealistic RTP — the exact kind of mistake that's easy to make by hand and only obvious after running
[`pokie sim`](#pokie-sim-packageroot). All of these are static, cheap checks on the blueprint's own numbers (not a
simulation) and only apply to non-scatter, non-wild symbols with at least one payout — scatters are exempt, since
their economics (paying from 2-of-a-kind, much bigger multipliers) are legitimately different:

- **Frequent low-match payouts** (`blueprint-paytable-frequent-low-match`) — a payout at 2 matching symbols. Most
 line-pay symbols start at 3-of-a-kind; paying from 2 hits very often and inflates hit frequency and RTP.
- **Missing base payout** (`blueprint-paytable-missing-base-payout`) — payouts defined only for 4/5-of-a-kind but
 not 3, when `reels` is at least 3.
- **Unreachable match count** (`blueprint-paytable-unreachable-match`) — a payout asks for more consecutive reels
 than the authored `reelStrips`/literal `reelStripGeneration` can supply — e.g. `paytable.A.3` exists while `A`
 appears only on reels 1–2. The row can never win; add the symbol to the required strips or remove the row. The
 check is skipped when wilds or mechanics are declared, since those can create or complete additional matches.
- **Generous entry-tier payout** (`blueprint-paytable-generous-entry-payout`) — a symbol's lowest configured
 match-count pays more than 10x bet, unusually generous for what's normally the most frequently-hit tier.
- **No low/high-pay tiering** (`blueprint-paytable-no-tiering`) — every symbol with a payout tops out at the exact
 same multiplier, so there's no differentiation between filler and premium symbols.
- **A symbol dominates the reels** (`blueprint-weighting-dominant-symbol`) — one symbol makes up more than 40% of
 `symbolWeights` (or `reelStripGeneration`'s own `symbolCounts`/`symbolWeights`, or, counting occurrences across
 every strip, `reelStrips`), crowding out the rest.
- **A wild is too common** (`blueprint-weighting-wild-too-common`) — a wild symbol's weight is at least as high as
 the average of the regular symbols. Wilds substitute for everything, so landing this often can push hit frequency
 and RTP above the intended range; check the exact or simulated RTP.
- **Payout doesn't track rarity** (`blueprint-weighting-pay-mismatch`) — a higher-paying symbol isn't rarer (in
 `symbolWeights`/`reelStripGeneration`/`reelStrips`) than a lower-paying one. This is the most common way a
 blueprint's RTP quietly runs away: identical weights across symbols with different payouts (every symbol equally
 likely, but some worth much more) mean the high-value symbol lands just as often as the low-value one — see
 the complete example above's own `symbolWeights`/`paytable` for what a fix looks like (low-pay symbols weighted heavier, high-pay symbols rarer).

None of these check the actual math (that's what [`pokie sim`](#pokie-sim-packageroot) is for) — they flag shapes
that are very likely to be a mistake, so run `pokie sim --rounds 100000` on anything they flag before trusting the
math either way.

Every error is printed with its code and message, so a failed `pokie build` always tells you what's wrong before
generating anything.

Failure modes:

- `<project>` missing, or not recognized as a POKIE project at all (`pokie build` with no arguments, or an unknown
 option) throws a `Usage: pokie build <project> --target <format> [--out <path>]` error naming the project types
 the CLI understands.
- `--target` omitted, or given a value outside `blueprint`/`tsPackage`/`outcomeLibrary`/`stakeAdapter`/`parWorkbook`/`wasm`,
 throws before `<project>` is even resolved, listing the full accepted vocabulary.
- `--target` given a value `<project>`'s own resolved type can't build throws naming which source types that target
 actually supports and how to recover.
- A blueprint (`tsPackage` target) with any error-level issue prints every error and exits `1` without generating
 anything.
- `--out` already existing as a *file* where a directory target expects one (or vice versa for either file target,
 `parWorkbook` or `wasm`)
 throws — pick a different `--out` or remove it first.
- `--out` already existing and having any content in it at all — even just your own unrelated `package.json`, or a
 directory a previous `pokie build` run itself produced — throws, naming the destination. See the next section.

### Conflict handling: an existing `--out` destination

`pokie build` only ever writes into a missing (or, for a directory target, empty) destination — there is no
in-place merge/rebuild, and no recognition of "this directory is safe to overwrite because a prior `pokie build`
run produced it": a built output carries no metadata of its own for a later build to recognize itself by (see
above). Building again — after editing the blueprint, picking up a newer `pokie` version, or republishing to the
same place a second time — means removing the destination (or its contents) first, or pointing `--out` at a
different, empty destination. Every target enforces this the same way (`BuildConflictError`), not a
per-target-different overwrite policy.

`parWorkbook` and `wasm` are file destinations: their target file must be missing, rather than an empty
directory. A WASM publication also owns its integrity-bound sidecar and any operation-owned companion
under that file's companion layout; a conflict never authorizes replacing those files in place.

Building the *same* blueprint with the same `pokie` version, into two different empty directories, reproduces
every generated file byte-for-byte — every `tsPackage` build is a pure function of the blueprint, never dependent
on whatever (if anything) previously occupied the destination. Want to check this without writing anything at all?
`pokie build <config.json> --target tsPackage --out <dir> --dry-run` validates and prints the same blueprint hash a
real build would produce, with no `--out` destination created or touched.

### Workflow: `build` -> `inspect` -> `validate` -> `sim` -> `report` -> `replay` -> `serve`/`dev`

The minimal loop from a blueprint to a running local server, chaining every command this file documents. Unlike
the [`init` workflow](#workflow) below, there's no `npm run build` step in the middle — `pokie build`
output is locally loadable immediately through a link to the running POKIE installation. Its relative `file:`
dependency keeps a later `npm install` bound to that installation, including local checkouts without a registry release.
Keep the installation at its recorded relative location. For a package that will be copied or published on its own,
rebuild with `--portable` to get a normal version-range dependency; otherwise explicitly select an available POKIE
archive or installation on the destination before installing local dependencies.
See [the package dependency interface](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md#native-imports-and-moving-a-generated-package) and the generated README.
Direct `GamePackageGenerator` library callers must supply/install runtime dependencies themselves or
pass `runtimePackageRoot` in the generation options. No TypeScript compile step is required for the generated entry:

```
pokie build sample-slot.blueprint.json --target tsPackage --out sample-slot
# Optional for local dependencies: cd sample-slot && npm install && cd..

pokie inspect./sample-slot

pokie validate./sample-slot

pokie sim./sample-slot --rounds 100000 --seed demo --out sim.json
pokie report sim.json

pokie replay./sample-slot --seed demo --round 42

pokie dev./sample-slot
```

`pokie build`'s own success output prints exactly this sequence (with real paths substituted in) as its "Next:"
lines, so you don't have to come back to this doc to remember the order.

Each step is the same command documented elsewhere in this file, with the same options/failure modes —
[`inspect`](#pokie-inspect-source), [`validate`](#pokie-validate-project),
[`sim`](#pokie-sim-packageroot)/[`report`](#pokie-report-projectorsimulationreportjson),
[`replay`](#pokie-replay-packageroot), and [`serve`](#pokie-serve-packageroot)/
[`dev`](#pokie-dev-packageroot) work identically whether the package came from `pokie build` or
`pokie init` — none of them care how a package was produced, only that it satisfies the
[game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) interface. `pokie sim --out` twice (before/after a tweak) also lets you
[`pokie diff`](#pokie-diff-leftprojectorreportjson-rightprojectorreportjson) the two reports, same as the [`init`
workflow](#workflow) below.

## `pokie par import <input.xlsx>` / `pokie par export <config.json>`

Builds/exports a `GameBlueprint` to, and imports one from, a "PAR sheet" — a workbook laid out the way you would define symbols/reel strips/paytable/paylines/bets in Excel, instead of hand-writing JSON. A Blueprint
can create the workbook through either `pokie par export` or `pokie build <blueprint> --target parWorkbook`.
PAR workbooks carry literal reel strips, so literal, generated (`reelStripGeneration`), weighted
(`symbolWeights`), and default reel sources become a deterministic literal workbook snapshot. The authored Blueprint
remains unchanged. If a generated reel cannot satisfy its own constraints, export returns the field-level actionable
`parsheet-reel-generation-failed` diagnostic, naming the failing `reelStripGeneration[index]` and directing you to
adjust that entry. A generated reel without its own integer `seed` is rejected before any file is written with
`parsheet-reel-generation-seed-required`, naming `reelStripGeneration[index].seed` and directing you to add the
seed; PAR snapshots never fall back to nondeterministic generation. The workbook maps info, reels/rows, symbols (with wilds/scatters), literal snapshot
`reelStrips`, `paytable`, `paylines`, `availableBets`, `winModel`, `mechanics.freeGames`, and `betModes`.

The exported workbook also carries advisory exact-math sheets — `MathSummary`, `PayoutDistribution`, `WinEvents`,
`LineContributions`, and `SymbolContributions` — when the source has at most 25,000 reel-stop combinations. They are
computed by complete enumeration, never by sampling. A larger source gets a `MathSummary` that says exact math was
not included and why. Import recognizes these sheets as advisory analysis and ignores them without treating the
workbook as lossy; they are not part of the Blueprint hash or the model-defining round trip.

```
pokie par export starter.blueprint.json --out starter.par.xlsx
pokie par import starter.par.xlsx --out starter.blueprint.json
```

The builds use these same physical PAR paths: `pokie build <config.json> --target parWorkbook` exports the identical workbook, and `pokie import <input.xlsx>` imports it. The
workbook suffix is case-insensitive (`.xlsx` and `.XLSX` both select the PAR importer); the
generic import command only routes a directory to Stake Engine reconstruction when it is a
POKIE-produced export with `pokie-info.json`. For a compatible foreign Stake directory,
use `pokie report` or `pokie diff`, which intentionally do not require that
info file and do not claim to reconstruct missing POKIE origin.

A minimal starter Blueprint:

```json
{
 "info": {
 "id": "par-sheet-starter",
 "name": "PAR Sheet Starter",
 "version": "0.1.0",
 "description": "A pokie par export/import example: 3x3, a wild, literal reel strips, and 3 horizontal paylines."
 },
 "reels": 3,
 "rows": 3,
 "symbols": ["A", "K", "Q", "W"],
 "wilds": ["W"],
 "paytable": {
 "A": {"3": 10},
 "K": {"3": 6},
 "Q": {"3": 3}
 },
 "paylines": [
 [0, 0, 0],
 [1, 1, 1],
 [2, 2, 2]
 ],
 "reelStrips": [
 ["A", "K", "Q", "K", "A", "Q", "K", "Q", "W"],
 ["K", "Q", "A", "Q", "K", "A", "Q", "A", "W"],
 ["Q", "A", "K", "A", "Q", "K", "A", "K", "W"]
 ],
 "availableBets": [1, 2, 5]
}
```

### Workbook format

A `.par.xlsx` workbook has up to ten sheets:

| Sheet | Columns | Required | Maps to |
|---|---|---|---|
| `Info` | `Key`, `Value` (rows: `Id`, `Name`, `Version`, `Description`, `Author`, `Reels`, `Rows`) | yes | `info`, `reels`, `rows` |
| `Symbols` | `Symbol`, `Wild`, `Scatter` — one row per symbol, in reel order | yes | `symbols`, `wilds`, `scatters` |
| `Paytable` | `Symbol`, `Matches`, `Multiplier` — one row per payout tier | yes | `paytable` |
| `ReelStrips` | `Reel 1`..`Reel N` (exact names — see below) — one row per strip position; a shorter (ragged) reel just leaves trailing blank cells | no | `reelStrips` (literal only) |
| `Paylines` | `Line` (a 1-based label, not read back), `Reel 1`..`Reel N` (row index per reel) | no | `paylines` |
| `AvailableBets` | `Bet` — one row per value | no | `availableBets` |
| `WinModel` | `Key`, `Value` (rows: `Type` — one of `lines`/`ways`/`clusters`; `Minimum Cluster Size`, only for `clusters`) | no | `winModel` |
| `Mechanics` | `Scatter Symbol`, `Matches`, `Free Games` — one row per award tier (a single free-games award has exactly one scatter symbol, repeated on every row). A capped free-games mechanic is written as `Mechanic`/`Configuration JSON` rows so its `maxFreeGames` survives round-trip. | no | `mechanics.freeGames` |
| `BetModes` | `Id`, `Label`, `Cost Multiplier`, `Target RTP`, `Runtime Type`, `Is Default`, `Forced Free Games` — one row per selectable bet mode | no | `betModes` |
| `Meta` | `Key`, `Value` (rows: `Schema Version`, `Pokie Version`, `Exported At`, `Source`, `Blueprint Hash`) | no | nothing — provenance only, see below |

`ReelStrips`/`Paylines` columns must be named exactly `Reel 1`, `Reel 2`,... `Reel N` (case-insensitive, one
physical column per reel) — a column with any other name is never treated as reel data (see Diagnostics below).

`BetModes`' `Runtime Type`/`Is Default`/`Forced Free Games` columns are an explicit, opt-in runtime-semantics
interface, separate from `Id`/`Label`/`Cost Multiplier` (which stay pure metadata unless `Runtime Type` is also
set): leave `Runtime Type` blank on every row for the old metadata-only behavior, or set it to `base`/`ante`/
`buyFeature` on *every* row to opt in — a mix of blank and set is a validation error, as is a `buyFeature` row
missing `Cost Multiplier`/`Forced Free Games`, or having anything other than exactly one `Is Default` row. Only a
blueprint whose whole `BetModes` sheet validates cleanly under this interface gets `pokie build`'s generated
session actually wired for bet-mode selection (`VideoSlotWithBetModesSession`) — see `betModes` in
[the `GameBlueprint` format](#the-gameblueprint-format) and `gamepackage/BetMode.ts`'s own doc comment for the
full interface.

`Target RTP` is independent of that opt-in — it's meaningful (and optional) on any row, with or without `Runtime
Type` set, same as `Cost Multiplier` always was. A blank cell means the mode simply doesn't declare a target; a
non-numeric cell (e.g. `"very high"`) is `parsheet-betmodes-invalid-targetrtp-cell` and drops that row, same
treatment as an invalid `Cost Multiplier`/`Forced Free Games` cell. See
[`pokie sim`'s `targetRtp`/`rtpDeviation`](#pokie-sim-packageroot) for where an imported value ends up being used.

`pokie par export <config.json> --out <file>` and `pokie build <config.json> --target parWorkbook` check the
entire export before writing anything: if the Blueprint fails any check, **no file is created and an existing file
at the output path is left completely untouched**. PAR workbooks carry literal reel strips, so generated,
weighted, and default-reel Blueprints are exported as a deterministic literal snapshot. The authored Blueprint is
never changed; the workbook's `Meta` sheet records its source and the snapshot hash. A generated reel that cannot
satisfy its own constraints reports `parsheet-reel-generation-failed` naming the failing
`reelStripGeneration[index]` and tells you to adjust that entry.

### `pokie par import <input.xlsx>`

Reads `<input.xlsx>`, maps every sheet above to a `GameBlueprint`, then runs the result through the same
[`GameBlueprintValidator`](#validation) `pokie build` uses — so an imported PAR sheet gets the exact same
reachability/paytable-quality/weighting checks as a hand-written blueprint. If there are no error-level issues,
writes the resulting `GameBlueprint` JSON to `--out <file>` (default: `<input>` with its extension replaced by
`.blueprint.json`).

Options:

- `--out <file>` — where to write the imported `GameBlueprint` JSON.
- `--format json` — print the full `{blueprint, provenance, issues, conversionEvidence}` importer result as JSON instead of a human-readable
 summary. `conversionEvidence` retains the original Meta cells, diagnostics and explicit import facts.
- `--dry-run` — validate and show the prepared file destination and companion file without writing either file.

Successful imports also write `<blueprint>.conversion-evidence.json`. The sidecar records the source workbook,
verbatim Meta cells, parsed provenance, diagnostics, formula/ignored/default facts, and whether the imported
supported schema, matching represented hash and saved conversion facts justify lossless eligibility. It is part of the publication: an existing sidecar is never overwritten.

Exit code is non-zero (and nothing is written) if there are any error-level diagnostics.

### `pokie par export <config.json>`

Loads `<config.json>` (a `GameBlueprint`, same as [`pokie build`](#pokie-build-project)), validates it, prepares
its reel source into the workbook's literal snapshot, and writes a `.par.xlsx` workbook to `--out <file>` (default:
`<config.json>` with `.blueprint.json`/`.json` replaced by `.par.xlsx`). On any error, nothing is written — see
the atomicity guarantee above.

Options:

- `--out <file>` — where to write the exported workbook.
- `--dry-run` — validate and show the prepared file destination without writing a workbook.

### Diagnostics

Both directions report problems as `ValidationIssue`s (the same `{code, severity, message, details, suggestion}`
shape as [`pokie build`'s validation](#validation)):

- an unrecognized sheet name (`parsheet-unknown-sheet`, warning) or column (`parsheet-unknown-column`, warning) —
 a column that isn't literally `Reel <k>` in `ReelStrips`/`Paylines` is reported this way too, and its data never
 becomes part of the imported blueprint;
- a missing required sheet (`parsheet-missing-sheet`) or column (`parsheet-missing-column`);
- a `Reel <k>` column repeated more than once (`parsheet-reel-column-duplicate`, error — only the first occurrence
 is used) or missing from the `1..N` sequence (`parsheet-reel-column-missing`, error, one per missing index);
- a cell that can't be parsed as the type its column expects — e.g. a non-numeric `Multiplier`
 (`parsheet-paytable-invalid-multiplier-cell`) or an unrecognizable `Wild`/`Scatter` flag
 (`parsheet-symbol-invalid-flag`);
- a blank cell in a required column, which drops that row (`parsheet-symbol-missing-id`,
 `parsheet-paytable-missing-symbol`);
- two rows that collide once turned into a single `GameBlueprint` field, e.g. the same `(Symbol, Matches)` pair
 twice in `Paytable` (`parsheet-paytable-duplicate-entry`, warning — the last one wins) or the same key twice in
 `Info`/`Meta` (`parsheet-manifest-duplicate-key`, warning; legacy `Manifest` is still accepted);
- a gap in `ReelStrips` — a blank cell followed by a non-blank one further down the same column
 (`parsheet-reelstrips-gap`) — as opposed to a shorter (ragged) reel's trailing blank cells, which are fine;
- on export, a generated reel that cannot satisfy its own constraints
 (`parsheet-reel-generation-failed`, naming `reelStripGeneration[index]`) — export aborts with nothing written;
- on import, a `WinModel` sheet with no recognizable `Type` value at all (`parsheet-winmodel-missing-type` if
 blank, `parsheet-winmodel-invalid-type` if present but not `lines`/`ways`/`clusters`) — `winModel` is dropped
 rather than silently defaulting to `lines`; a `Minimum Cluster Size` given for a non-`clusters` type is ignored
 with a warning (`parsheet-winmodel-cluster-size-ignored`); a `Minimum Cluster Size` that's present but not a
 number is reported (`parsheet-winmodel-invalid-cluster-size`, error) rather than silently dropped;
- on import, a `Mechanics` sheet whose rows disagree on which scatter symbol they're for
 (`parsheet-mechanics-multiple-scatter-symbols`) — a single free-games award has exactly one scatter symbol, so
 this can't round-trip losslessly and is reported as an error rather than silently picking one;
- on import, provenance problems — see below;
- everything `GameBlueprintValidator` itself already checks once the blueprint is assembled (unknown/duplicate
 symbols, unreachable symbols, out-of-range match counts, paytable/weighting quality warnings,...) — these use
 the same `blueprint-*` codes documented under [Validation](#validation), not `parsheet-*`.

### Provenance (`Meta` sheet)

`pokie par export <config.json>` always writes a `Meta` sheet recording the `GameBlueprint` schema version, the `pokie` version
that exported it, an ISO 8601 export timestamp, the source blueprint's file path (when known), and a `sha256`
hash of the exported literal snapshot. `Source` identifies the authored Blueprint path, while `Blueprint Hash`
identifies the created data actually stored in the workbook. That hash is computed over a field order
(not the source JSON's own key order — see `computeBlueprintHash`), so an untouched round trip always reproduces
the same hash regardless of how the original file's keys were ordered.

`pokie par import <input.xlsx>` returns this as structured `provenance` on the result (`ParSheetImportResult`), not just as an
issue, and verifies it against the blueprint it just assembled:

- no `Meta` sheet at all → `provenance` is `undefined`, and `parsheet-provenance-missing` (warning) — e.g. a
 hand-authored PAR sheet that was never exported by `pokie par export <config.json>` in the first place;
- `Meta` present but missing/invalid `Schema Version`/`Blueprint Hash` → `parsheet-provenance-malformed` (warning);
 no further hash/schema check is attempted;
- a well-formed but unrecognized `Schema Version` → `parsheet-provenance-schema-mismatch` (warning);
- a well-formed `Blueprint Hash` that doesn't match a fresh hash of the imported data →
 `parsheet-provenance-hash-mismatch` (warning) — the workbook was likely hand-edited (or otherwise changed) since
 `pokie par export <config.json>` produced it;
- otherwise, `parsheet-provenance-present` (info) — the recorded hash matches the imported data.

A missing, malformed or unsupported schema cannot qualify for lossless eligibility,
even when the represented hash matches. An explicitly invalid `Lossless Eligible`
value produces a field diagnostic and remains ineligible. Older supported workbooks
may omit that optional field. `Meta` also retains detailed conversion diagnostics
and loss facts in `Conversion Evidence`; build previews/results and Studio
show those samples. Re-export retains prior import/preparation losses from
the workbook or its Blueprint conversion-details companion file. A new matching hash does
not erase that history.

## `pokie reel generate <blueprint.json>`

Runs one or every `"generated"` entry of a Blueprint Project's [`reelStripGeneration`](#reelstripgeneration-build-time-reel-strip-generation)
through the same [`ReelStripGenerator`](https://github.com/sta-ger/pokie-core/blob/develop/docs/reel-strip-generation.md) `pokie build` already runs silently at build time
— as its own inspectable command. No separate constraint/preset vocabulary: whatever
`counts`/`weights`/locked positions/`maximumConsecutiveOccurrences`/adjacency/sequence/circular-distance
constraints/`seed` a reel's own `reelStripGeneration[i]` entry already declares (by hand, via POKIE Studio's
Blueprint editor, or via [`pokie create --random`](#pokie-create-name---random)'s own per-reel generation) is
exactly what this command runs, previews, and — only with `--apply`/`--write-reels` — pins back in.

```
pokie reel generate <blueprint.json> [--reel <index>] [--seed <integer>] [--apply | --write-reels] [--out <file>] [--format json]
```

By default this is a **dry run**: it prints every targeted reel's generated strip (and, when the blueprint already
has a `reelStrips` entry at that index, how many positions differ from it) and writes nothing. Options:

- `--reel <index>` — target a single 0-based reel index instead of every `"generated"` entry. Errors if the index
 is out of range, or names a reel that's already `"literal"` (there's no generation config to run).
- `--seed <integer>` — override every targeted reel's own `seed` for this run only (useful for trying a different
 candidate without editing the file) — never written back unless combined with `--apply`.
- `--apply` — pin each successfully generated reel's resulting strip into `reelStripGeneration[i]` as
 `{type: "literal", strip}`, replacing that entry outright. Every other reel (untargeted, or already `"literal"`)
 is left completely unchanged. Nothing is written at all unless **every** targeted reel generates successfully —
 see below. `reelStripGeneration` stays present (now all-`"literal"`), so a blueprint that started this way still
 can't be read by a tool that only understands plain `reelStrips` — see `--write-reels` for that. If a hand-edited
 input also has an incompatible top-level `reelStrips` field, the applied output removes that stale source so the
 saved Blueprint validates and downstream tools use the newly pinned per-reel entries.
- `--write-reels` — resolve **every** `"generated"` entry (always the whole blueprint, using each reel's own
 declared `seed` — incompatible with `--reel`/`--seed`/`--apply`) and collapse the result into a plain top-level
 `reelStrips` array with `reelStripGeneration` removed entirely. This is the same preparation `pokie build`
 performs internally when compiling a runtime module, exposed here as its own persisted output — it's the
 optional way to persist the literal snapshot beside the authored Blueprint; PAR export and
 `pokie build --target parWorkbook` create their workbook snapshot automatically without changing the source.
- `--out <file>` — write the resulting blueprint to a different path instead of overwriting `<blueprint.json>` in
 place (only meaningful together with `--apply`/`--write-reels`).
- `--format json` — print the full per-reel result (`success`, `attemptsUsed`, `diagnostics`, `strip`) as JSON
 instead of the human-readable summary.

This command only ever reads and writes the given Blueprint Project file — it never touches a built package.

**When generation fails** — a targeted reel's constraints can't be satisfied within its own `maxAttempts` — this
command reports it exactly like `pokie build` does: the failing reel's index, seed, attempt count, and the closest
attempt's constraint violations. No file is written at all in that case, even with `--apply`/`--write-reels` —
every targeted reel must succeed for any of them to be written, so a broken reel never silently strands the
blueprint half-updated.

```
pokie reel generate game.blueprint.json --reel 2 --seed 4242 --apply
pokie reel generate game.blueprint.json --write-reels --out game.reels.json
```

Use the inline `reelStripGeneration` example above to try this against.

## Builds and standalone descriptors

`pokie build` names the output a project receives. Every build accepts the same preview flag:

```
pokie build outcomelibrary-config.json --target outcomeLibrary --out library --dry-run
pokie build stake-config.json --target stakeAdapter --out stakeengine --dry-run
pokie build game.blueprint.json --target parWorkbook --out game.par.xlsx --dry-run
```

For `outcomeLibrary`, `stakeAdapter`, and `parWorkbook`, `--dry-run` validates both the selected target's source and resolved
destination without writing anything. It fails if either is incompatible or unavailable; remove the problem or use
a different `--out` path, then run the command again without `--dry-run` to publish the output.

When `<source>` is a Blueprint or runnable game package, `outcomeLibrary` and `stakeAdapter` share the managed Outcome
Library status described in [`pokie build`](#pokie-build-project). Large reel-stop spaces automatically use its
deterministic capped-coverage library, so a random Blueprint can then use either format conversion on the
standard Node heap; inspect `index.json` to see the recorded strategy and seed.

Standalone descriptors use the same command and prepared planner operation. Outcome descriptors
support `libraryPath` or streamed `outcomesPath` with `libraryId`; Stake descriptors support `libraryPath` or
`libraryDir`/`libraryModeName`, including imported `config.json` with generator metadata and source origin.
Relative paths resolve against the descriptor directory. Project recognition errors propagate before descriptor
fallback; generation flags (`--exact`, seeded `--sample`) require a recognized generation source.
Defaults follow `build`: a sibling `outcomeLibrary` or `stakeAdapter` directory, or `parWorkbook.xlsx` file.
These differ from historical build-command defaults (`outcomelibrary`, `stakeengine`, and a source-named
`.par.xlsx` file). Use `--out` when a workflow requires one of those physical paths.

## `pokie build <config.json> --target stakeAdapter [--out <dir>] [--dry-run]`

Exports one or more [`WeightedOutcomeLibrary`](https://github.com/sta-ger/pokie-core/blob/develop/docs/weighted-outcome-library.md) JSON files (one per bet
mode) to the real [Stake Engine math-sdk static file format](https://stakeengine.github.io/math-sdk/rgs_docs/data_format/)
— see [Stake Engine Export](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-export.md) for the full output layout, validation rules, and the
`RoundRecord` → Stake "events" mapping.

```
pokie build stake-config.json --target stakeAdapter --out stakeengine [--dry-run]
```

`<config.json>` lists one `WeightedOutcomeLibrary` JSON file per mode:

```json
{
 "modes": [
 {"modeName": "base", "cost": 1, "libraryPath": "./libraries/base.json"},
 {"modeName": "bonus", "cost": 100, "libraryPath": "./libraries/bonus.json"}
 ]
}
```

`libraryPath` entries resolve relative to `<config.json>`'s own directory.

A mode entry can load from a [Outcome Library Folder](https://github.com/sta-ger/pokie-core/blob/develop/docs/outcome-library-folder.md) instead — replace
`libraryPath` with `libraryDir` (and optionally `libraryModeName`, which defaults to `modeName`):

```json
{"modeName": "bonus", "cost": 100, "libraryDir": "./library", "libraryModeName": "bonus"}
```

Exactly one of `libraryPath`/`libraryDir` is required per mode. When **every** mode in the config uses
`libraryDir`, the export streams each mode's outcomes directly from its folder — never creating a
`WeightedOutcomeLibrary`, never calling `readLibrary()`. Mixing even one `libraryPath` mode into the same export
falls back to the existing (non-streaming) path; both produce byte-identical output.

Options:

- `--out <dir>` — where to write the export (default: `<config.json>`'s directory plus `/stakeAdapter`).
- `--dry-run` — validate the connector source and destination without writing anything.

Checks the entire export before writing anything — on any error-level `ValidationIssue` (see
[Stake Engine Export](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-export.md#validation)), nothing is written and the exit code is non-zero.
Every `payoutMultiplier`/amount is converted into Stake's own integer unit convention (`ratio * cost * 100`,
never rounded — see [Stake unit conversion](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-export.md#stake-unit-conversion--explicit-never-rounded))
before it's written.

The connector build rejects an occupied destination, including a prior connector export, without
touching it. Choose a different unused `--out` path (or remove the destination yourself after checking it) and
retry. A failed export never leaves a partial output — see [Rebuild safety](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-export.md#rebuild-safety--the-programmatic-writer-replaces-the-whole-directory)
for the writer's publish discipline.

## `pokie import <source>`

`pokie import <workbook.xlsx> --out <blueprint.json> [--format json] [--dry-run]` is the target-oriented PAR
import alias. It uses the same prepared Blueprint/evidence publication as `pokie par import`; dry-run validates
without writing. A Stake Engine export directory continues to import as an Outcome Library.

Imports a Stake Engine export directory (`index.json`, per-mode lookup CSV/books, and its own sibling
`pokie-info.json`) back into one `WeightedOutcomeLibrary` per mode — see
[Stake Engine Import](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-import.md) for the full lossy/lossless boundary, the events reconstruction,
and the validation-code table. Only ever round-trips a directory `pokie build <config.json> --target stakeAdapter` itself produced —
`pokie-info.json` is required, not optional.

```
pokie import stakeengine --out imported
```

Writes exactly the shape `pokie build <config.json> --target stakeAdapter` reads back in:

```json
{
 "modes": [
 {"modeName": "base", "cost": 1, "libraryPath": "./libraries/base.json"},
 {"modeName": "bonus", "cost": 100, "libraryPath": "./libraries/bonus.json"}
 ]
}
```

Also writes `source-provenance.json` (SHA-256 hashes of the raw `index.json`/`pokie-info.json`/CSV/books bytes this import
read — see [Source origin](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-import.md#source-provenance)) whenever the import produced one.

Options:

- `--out <dir>` — where to write `config.json`/`libraries/*.json` (default: `<stakeDir>` plus `-imported`).

`--out` is published as a whole directory (temp-dir-then-swap, same discipline as `export`): a write
failure never leaves partial files behind and never alters an existing `--out` in place, and a mode dropped from
the source no longer leaves a stale `libraries/<name>.json` file.

On any error-level `ValidationIssue` (see [Stake Engine Import](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-import.md#validation)), nothing is
written and the exit code is non-zero. The result's `modes` can be fed straight back into
`pokie build <outDir>/config.json --target stakeAdapter` — importing and re-exporting the same directory reproduces
byte-identical `index.json`/CSVs/books (see
[The real round-trip property](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-import.md#the-real-round-trip-property)), even though the
reconstructed `roundId`/win breakdown/`origin.pokieVersion` don't match the original pre-export library (see
[Lossy vs. lossless](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-import.md#lossy-vs-lossless--read-this-before-anything-else)).

## `pokie report <stakeDir>`

Resolves, validates, and computes exact weighted statistics over **any** Stake Engine outcome directory
(`index.json`, per-mode lookup CSV, per-mode zstd-compressed JSONL books) through its reader — no
`pokie-info.json` required. See [Stake Engine Standalone](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-standalone.md) for the full data
shapes, validation-code table, and pluggable event classification.

```
pokie report stakeengine
```

It prints the source kind, streaming limitation(s), structural issues when present, and otherwise an exact
per-mode summary (RTP, hit frequency, and standard deviation). `--format json` instead prints the structured outcome-source analysis (`rootPath`, `descriptor`, `issues`, and per-mode `analysis`), and `--out
<file>` writes the same payload. Without `--format json`, `--out <file>` writes the human-readable analysis.

## Diffing Stake Engine outcome directories: `pokie diff <leftPath> <rightPath>`

Reads and analyzes two Stake Engine outcome directories with the same reader pipeline `pokie report` uses,
then diffs the two resulting analyses mode-by-mode: added/removed modes, every scalar metric (`rtp`,
`hitFrequency`, `variance`,...), event classification categories, and the payout distribution. See
[Diffing two analyses](https://github.com/sta-ger/pokie-core/blob/develop/docs/stake-engine-standalone.md#diffing-two-analyses) for the full shape and why it never
attempts an event-level (per-outcome) diff.

```
pokie diff stakeengine-before stakeengine-after --format json
```

Options:

- `--format json` — print the machine-readable `{stakeDir: {left, right}, issues: {left, right}, diff}` shape
 instead of a text summary.
- `--out <file>` — also write that same JSON shape to a new file. It refuses an existing destination and any path
 inside either input directory; choose a new unused path before retrying.

`diff` is `undefined` whenever either side reports an error-level issue. Exit code follows the Unix `diff(1)`
convention rather than the usual plain 0/1:

| Exit code | Meaning |
| --- | --- |
| `0` | Both sides read cleanly and no material difference was found. |
| `1` | Both sides read cleanly but a material difference was found (an added/removed mode, or a per-mode metric drift past the differ's own warning threshold). |
| `2` | Either directory reported an error-level issue while reading, so no diff was computed. |

## `pokie build <config.json> --target outcomeLibrary [--out <dir>] [--dry-run]`

Builds a [Outcome Library Folder](https://github.com/sta-ger/pokie-core/blob/develop/docs/outcome-library-folder.md) — a directory with a small index, a
small per-mode index, and one streaming JSONL outcomes file per mode — streaming each mode's outcomes straight to
disk one at a time, never creating a full `WeightedOutcomeLibrary` in memory to do it. This is the one
folder format both the pre-generated runtime and `pokie build <config.json> --target stakeAdapter` (via a mode's
`libraryDir`/`libraryModeName`) load from.

```
pokie build outcomelibrary-config.json --target outcomeLibrary --out library [--dry-run]
```

`<config.json>` lists one outcome source per mode, either a plain `WeightedOutcomeLibrary` JSON file (fully
loaded into memory) or a streaming JSONL file of outcomes for a mode too large to hold in memory at once:

```json
{
 "modes": [
 {"modeName": "base", "libraryPath": "./libraries/base.json"},
 {"modeName": "bonus", "outcomesPath": "./outcomes-bonus.jsonl", "libraryId": "bonus-lib"}
 ]
}
```

- `libraryPath` — a plain `WeightedOutcomeLibrary` JSON file, resolved relative to `<config.json>`.
- `outcomesPath` — a JSONL file of outcomes, one `{"id", "weight", "record"}` record per line, **not**
 wrapped in a library object, resolved relative to `<config.json>` and streamed line by line. Requires a string
 `libraryId` alongside it (there's no wrapping library object to read one from); `schemaVersion` is optional.

Exactly one of `libraryPath`/`outcomesPath` is required per mode.

Options:

- `--out <dir>` — where to write the certification pack (default: `<config.json>`'s directory plus `/outcomeLibrary`).
- `--dry-run` — validate the outcome-library source and destination without writing anything.

Published as a whole directory (temp-dir-then-swap, the same discipline as `pokie build <config.json> --target stakeAdapter`): a write
failure never leaves partial files behind and never alters an existing `--out` in place, and a mode dropped from
the source no longer leaves a stale `index_<name>.json`/`outcomes_<name>.jsonl` behind. On any error-level
`ValidationIssue` (an invalid outcome, a duplicate/case-colliding mode name), nothing is written and the exit
code is non-zero.

## Outcome-source project workflows

Use `pokie report <path>`, `pokie sample <path>` (add `--mode <modeName>` when the library declares more than one mode), or `pokie diff <leftPath> <rightPath>`.

Operates directly on a resolved outcome-source project — an Outcome Library Folder written by `pokie build
<config.json> --target outcomeLibrary` or a Stake adapter directory written by `pokie build <config.json> --target stakeAdapter`
— through its own reader/selector, never `loadPokieGame` and never a re-derived
game-model calculation.

```
pokie report library
pokie sample library
pokie sample library --seed demo-seed
pokie sample multi-mode-library --mode <modeName>
pokie diff library-v1 library-v2
pokie diff library stake-export --format json --out diff.json
```

`report` prints the source's own kind/streaming/limitations plus, for a structurally valid source, an exact
per-mode analysis (every outcome's own weight, enumerated exactly — no simulation). `sample` draws exactly one
outcome from a native outcome library's own mode through the same selector/session/server path live and
pre-generated play already use. A bundle that declares exactly one mode needs no `--mode`; a multi-mode
bundle still requires it and lists the available modes instead of guessing (`WeightedOutcomeSelector` over the mode's own index). With `--seed <string>`, it
selects derived round 1 (`derived-round-seed-v1`) and prints the standard JSON `ReplayDescriptor`, including its
complete `outcomeSource` provenance (seed, round, mode, game/library identity and result). Replay it
with `pokie replay <folder> --seed <seed> --round 1 --mode <mode>`. Without `--seed`, `sample` uses a
cryptographically secure source and prints a human-readable selection only; it does **not** emit portable replay
provenance. A
Stake Engine export has no such draw interface, so `sample` against one reports the same missing-supported action
diagnostic every other unsupported project operation does, rather than attempting to run it. `diff` compares
two resolved outcome sources' own weighted analyses mode-by-mode over the core metrics both a native folder and a
Stake Engine export already share (rtp, hit frequency, zero-win frequency, variance, standard deviation, max
win probability) — either side may be either kind, since diffing never draws/samples anything. The comparison
is exact over each source's retained weights; a source built with capped coverage is still a sample of its
larger outcome space, so `pokie report` labels that coverage separately instead of calling the result exact.

## `pokie certification build <folder> <config.json>`

Builds a [certification pack](https://github.com/sta-ger/pokie-core/blob/develop/docs/certification-pack.md) from an already-built
[outcome library folder](https://github.com/sta-ger/pokie-core/blob/develop/docs/outcome-library-folder.md): an index with game and library hashes, per-mode exact
metrics and the source folder's deep-validation diagnostics, plus one JSONL file per mode of sampled,
independently verifiable `RoundRecord` entries. POKIE does not recalculate anything: every hash and metric is
read from the source folder's `index.json`, and every sample is drawn with the same weighted-draw algorithm
the pre-generated runtime uses.

```
pokie certification build library certification-config.json --out certification
```

`<config.json>` lists one sample source per mode of `<folder>`:

```json
{
 "modes": [
 {"modeName": "base", "seed": "cert-2026-07-15-base", "sampleCount": 200},
 {"modeName": "bonus", "seed": "cert-2026-07-15-bonus", "sampleCount": 50}
 ]
}
```

- `seed` — drives a `SeededWeightedOutcomeRandomSource` for this mode: the same `(folder, seed, sampleCount)`
 always reproduces the exact same sequence of sampled outcomes, byte-identically.
- `sampleCount` — how many rounds to draw (with replacement) from this mode as audit evidence.

Options:

- `--out <dir>` — where to write the certification pack (default: `<config.json>`'s directory plus `/certification`).

The build refuses to write anything if the source folder does not validate cleanly, or if a requested mode is
missing — the same "no partial output" guarantee `pokie build <config.json> --target outcomeLibrary` gives. On
any error, the exit code is non-zero and nothing is written.

## `pokie certification verify <certDir> --source <folder>`

Verifies a certification pack: first its own internal consistency (does every mode's samples file still hash to
what its index recorded, does every embedded `RoundRecord` still hash to its own `roundRecordHash`), then
cross-checks it against the live source outcome library folder it was built from, detecting drift in four
places: the pack's own package fields, the source folder's on-disk files, its recorded metrics, and each
individually sampled outcome. See [certification pack](https://github.com/sta-ger/pokie-core/blob/develop/docs/certification-pack.md) for the full code table.

```
pokie certification verify certification --source ../library
```

Options:

- `--source <folder>` — **required.** Where the live source outcome library folder actually is. The pack's own
  recorded `index.sourceLibraryDir` is informational only and is never used as a fallback — omitting
  `--source` fails with a usage error, and running `verify` without it programmatically reports a diagnostic
  instead of reading anything outside `<certDir>`.
- `--trusted-sources <json>` — optional explicit model, report, replay and revision sources for a relocated
  pack. Paths are relative to that file.
- `--template <json>` — optional presentation template for the rendered pack.

Exit code is non-zero if any issue is `error`-severity; warnings and info are printed either way.

## `pokie fairness seed-commit <serverSeed.txt> [--out <file>] [--overwrite]`

The first step of the [Provably Fair](https://github.com/sta-ger/pokie-core/blob/develop/docs/provably-fair.md) commit-reveal flow: reads a secret `serverSeed` from a
plain text file and calls `computeFairnessServerSeedCommitment` to build the `FairnessServerSeedCommitment` that
gets published to the player immediately, before `clientSeed`/`nonce` are even solicited. The written/printed
a round record is structurally incapable of carrying the raw `serverSeed` — `FairnessServerSeedCommitment` only ever
has `serverSeedHash` — so nothing about this command's own output ever needs to be redacted.

**Seed file normalization** (shared byte-for-byte with `reveal` below, via one internal
`normalizeServerSeedFileContents` helper): at most one terminal line ending (`\n` or `\r\n` — whichever a text
editor appended when the file was saved) is stripped, and nothing else. A leading space, intentional trailing
spaces before that final line ending, or a second/earlier line ending elsewhere in the file are all preserved
exactly as typed, since any of it could be a deliberate part of the secret — this is deliberately not a plain
`.trim()`, which would silently strip all of that too. An empty result (the file held nothing but its own
trailing line ending, or was empty outright) is rejected.

```
pokie fairness seed-commit serverSeed.txt --out seed-commitment.json
```

Options:

- `--out <file>` — where to write the commitment JSON. Optional; the commitment is always printed to stdout
 either way. If `<file>` already exists, the command fails with a usage error unless `--overwrite` is also given
 (the same explicit-override convention `--overwrite` uses on `commit`/`reveal` below).
- `--overwrite` — allow `--out` to replace an existing file.

Exit code is non-zero (and nothing is written) if `serverSeed.txt` is empty/unreadable or a custom `issuedAt`
would be invalid.

## `pokie fairness commit <serverSeedCommitment.json> --client-seed <seed> --nonce <n> --source <folder> --mode <modeName> [--out <file>] [--overwrite]`

The second step: once the player's `clientSeed`/`nonce` are known, builds the `FairnessCommitment` (the "round
commitment") published before the round is played. `libraryId`/`libraryHash` are never taken from a CLI flag —
they're always read straight off the live source library folder's own mode index (`OutcomeLibraryFolderReading.readModeIndex`,
the same reader `FairnessRoundProofBuilder`/`Verifier` themselves use), so a commitment can only ever pin the
`libraryId`/`libraryHash` a real folder actually has, never one a caller merely claims.

```
pokie fairness commit seed-commitment.json --client-seed player-seed --nonce 0 --source ../library --mode <modeName> --out commitment.json
```

Options:

- `--client-seed <seed>` — **required.** The player-supplied client seed.
- `--nonce <n>` — **required.** A plain non-negative decimal integer string (`"0"`, `"1"`, `"2"`,... — the
 same `"0"|[1-9]\d*"` rule `docs/stake-engine-export.md`'s own outcome-id parsing already uses), no larger than
 `Number.MAX_SAFE_INTEGER`. Rejects a leading zero/sign, a decimal point, scientific notation (`"1e3"`), and
 hexadecimal notation (`"0x10"`) — all of which `Number(...)` alone would otherwise silently accept.
- `--source <folder>` — **required.** The live Outcome Library Folder `--mode` is read from.
- `--mode <modeName>` — **required.** Which mode's own index to pin `libraryId`/`libraryHash` from.
- `--out <file>` — where to write the commitment JSON. Optional; always printed to stdout either way. Same
 `--overwrite` convention as `seed-commit` above.
- `--overwrite` — allow `--out` to replace an existing file.

Exit code is non-zero (and nothing is written) if `<serverSeedCommitment.json>` doesn't parse or doesn't itself
validate, `--mode <modeName>` isn't present in `--source <folder>`, or any of `--client-seed`/`--nonce` is
invalid.

## `pokie fairness reveal <commitment.json> --server-seed <serverSeed.txt> --source <folder> [--out <file>] [--overwrite]`

The reveal step: once the round settles, reads the revealed `serverSeed` from a plain text file and calls
`FairnessRoundProofBuilder.build(commitment, serverSeed, sourceLibraryDir)` to draw the one outcome this
commitment's own `clientSeed`/`nonce`/(now-revealed) `serverSeed` deterministically select, producing the
`FairnessRoundProof` published to the player after the round. Unlike the two commitments above, the proof *does*
carry the revealed `serverSeed` — that's the point of a reveal — so redacting it would defeat the command.

```
pokie fairness reveal commitment.json --server-seed serverSeed.txt --source ../library --out proof.json
```

Options:

- `--server-seed <file>` — **required.** Plain text file holding the revealed `serverSeed`, normalized the
 exact same way `seed-commit`'s own `<serverSeed.txt>` is (see that section's own "Seed file normalization"
 above) — the same file used for both commands round-trips correctly by construction.
- `--source <folder>` — **required.** The live Outcome Library Folder the round is drawn from.
- `--out <file>` — where to write the proof JSON. Optional; always printed to stdout either way. Same
 `--overwrite` convention as `seed-commit`/`commit` above.
- `--overwrite` — allow `--out` to replace an existing file.

Exit code is non-zero (and nothing is written) if `<commitment.json>` doesn't parse or doesn't itself validate,
the revealed `serverSeed` doesn't hash to the commitment's own `serverSeedHash`, or the live mode index no longer
matches the commitment's own pinned `libraryId`/`libraryHash` (see `FairnessRoundProofBuildError` in
[Provably Fair](https://github.com/sta-ger/pokie-core/blob/develop/docs/provably-fair.md#building-a-proof)).

## `pokie fairness verify <proof.json> --commitment <commitment.json> --source <folder>`

Verifies a [Provably Fair](https://github.com/sta-ger/pokie-core/blob/develop/docs/provably-fair.md) round proof: first its own self-consistency (does the shape match,
is `algorithmVersion` supported, does the revealed `serverSeed` actually hash to its own recorded
`serverSeedHash`), then cross-checks it against the given `FairnessCommitment` (is this proof genuinely bound to
that exact commitment — `commitmentHash` plus an exact field-by-field match of
`algorithmVersion`/`serverSeedHash`/`clientSeed`/`nonce`/`libraryId`/`libraryHash`/`modeName` — never just a
proof's own, unverifiable copies of those fields), and finally against the *live* source Outcome Library Folder
it claims to have been drawn from — the pinned `libraryHash`/index hash (folder drift), the drawn outcome's own
recorded `weight`/`recordHash` (a substituted outcome), and a full reproduction of the deterministic HMAC-SHA256
draw itself, against one fixed snapshot of the live folder (a forged proof). No game/win calculation is ever
involved. See [Provably Fair](https://github.com/sta-ger/pokie-core/blob/develop/docs/provably-fair.md#verification) for the full code table.

```
pokie fairness verify proof.json --commitment commitment.json --source ../library
```

Options:

- `--commitment <commitment.json>` — **required.** The original `FairnessCommitment` this proof claims to have
 been built from. A `FairnessRoundProof` carries its own copies of the fields a commitment pins, but copies
 alone can't prove they match anything that was ever actually committed to — without `--commitment`, full
 verification is impossible and the command fails with a usage error (or, programmatically, a
 `fairness-verify-commitment-required` diagnostic without reading anything).
- `--source <folder>` — **required.** Where the live source Outcome Library Folder actually is. A
 `FairnessRoundProof` carries no folder location of its own — omitting `--source` fails with a usage error, and
 running `verify` without it programmatically reports a diagnostic instead of reading anything.

Exit code is non-zero if any issue is `error`-severity; warnings/info are printed either way.

## `pokie init [directory]`

Turns the current or given `[directory]` into a **prepared, immediately valid** [game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) —
in place, with **no game-id subdirectory** — the "package-first" package workflow: a real, editable
`src/index.ts` you own, installed and built and verified on the spot. For an editable `GameBlueprint` JSON
file instead, see [`pokie create`](#pokie-create-name) above.

The scaffold starts from a small balanced five-line demo (mid-90s RTP), not a production-certified model.
"Prepared and verified" means the package loads and its contract is valid; run `pokie sim` or the exact table
before treating its math as final. Its starter reels are literal and deterministic, and `src/index.ts` exposes a
version-1 `getModelDescriptor()`/`getConfigHash()` for that effective model, so Studio can show its layout,
symbols and reels (read-only) and package → Blueprint extraction has a complete source instead of treating it as
an opaque legacy package. `package.json` keeps a portable version range, so a fresh copy can run a
normal `npm install` against the registry; the local link is only used during `pokie init` itself.

```
npm i -g @fromstan/pokie-cli
mkdir sample-slot && cd sample-slot
pokie init
```

```
 created package.json
 created tsconfig.json
 created README.md
 created src/index.ts

Game package "sample-slot" (id: "sample-slot") prepared and verified in "/path/to/sample-slot".
Load it anywhere with: loadPokieGame("/path/to/sample-slot") from "@fromstan/pokie-core".

Next:
 npx --no-install pokie validate /path/to/sample-slot
 npx --no-install pokie sim /path/to/sample-slot --rounds 10000 --seed demo --out sim.json
 npx --no-install pokie dev /path/to/sample-slot
 npm start
```

`pokie init` never asks a single reel/paytable/mechanics question — it is entirely non-interactive, every default
coming from the target directory itself:

1. **Merge/create `package.json`** — a pre-existing `package.json` is patched in place: its own `name`, `version`,
 and any other fields are preserved, and `main`/`exports`/`pokie.entry`/`scripts.build`/the `pokie` dependency
 are filled in wherever they're missing. If one of those already has a *different* value — a real npm
 project's own build output, or a `package.json` hand-edited since a previous `pokie init` — nothing is forced
 over it: `pokie init` fails with exactly which field(s) conflict and leaves `package.json` completely
 unmodified, so re-running after resolving the conflict by hand is always safe. With no `package.json` yet, one
 is created fresh, with its `name` defaulting to the target directory's own basename (slugified into a valid
 npm package name — lowercased, spaces/invalid characters replaced — since a directory name was never chosen
 to double as one).
2. **Write `tsconfig.json`, `README.md`, `src/index.ts` wherever they're missing** — an existing one of these is
 never overwritten, only reported as `skipped`, so re-running `pokie init` in a directory you've already started
 hand-editing never clobbers your changes. A `package.json` with `"type": "module"` gets a `NodeNext` tsconfig and
 an `export default game` entry module instead of the CommonJS shape; an existing CommonJS tsconfig in that
 project is refused before anything is written, with the exact `module`/`moduleResolution` fix to make.
3. **Install dependencies** (`npm install`, writing `package-lock.json`) — skip with `--no-install`.
4. **Build** (`npm run build`, i.e. `tsc`, producing `dist/index.js`) and **verify** the result actually loads (the
 same check [`pokie validate`](#pokie-validate-project) runs) — skipped, along with step 3, by `--no-prepare`.
 A validation error or a failed build/load exits non-zero with the printed issues instead of silently leaving a
 broken package on disk.

`--no-install` keeps an existing local dependency tree; it cannot create one. On a directory with no
`node_modules`, `pokie init --no-install` now refuses before writing the scaffold and points at either
`--no-prepare` (scaffold only) or a normal `pokie init` run (install, build and verify).

While `@fromstan/pokie-core` has no published matching version, `pokie init` links the installation that ran it for
that one install; `package.json` still keeps a portable version range afterward. A fresh manual `npm install`
against the registry therefore fails until publication, and `--no-install`/`--no-prepare` cannot create a missing
dependency tree. The command prints the exact local-install command to use instead, and re-running it without
`--no-install`/`--no-prepare` prepares the package automatically.

`--package-name <name>` overrides `package.json`'s own `name` field directly; short of that, an existing
`package.json`'s own `name` is preserved untouched, and only with neither does the target directory's own
basename become the default. `--game-id <id>`/`--game-name <name>`/`--version <version>` override the game
info's `id`/`name`/`version` only — `--game-id` never seeds or otherwise changes `package.json`'s `name`,
which is controlled solely by `--package-name`/the existing name/the directory-derived default above.

**Safety guard:** a directory that already has files in it, and doesn't yet look like a package `pokie init`
itself produced or is resuming (no `package.json`, or one whose `pokie.entry` doesn't already match what a fresh
merge would write there), is left untouched unless `--yes` is given:

```
$ pokie init./some-other-project
"/path/to/some-other-project" already has files in it and doesn't look like a POKIE package yet.
Re-run with --yes to merge POKIE's package files into it -- existing files are only ever added to, never overwritten.
$ pokie init./some-other-project --yes
 updated package.json
 created tsconfig.json...
```

An empty or not-yet-existing directory never needs `--yes`, and neither does re-running `pokie init` again in a
directory it already merged into (its own `package.json` already carries the `pokie.entry` field that marks it as
such) — the natural way to **retry** after a failed `npm install`/`npm run build`: fix whatever failed and re-run
the exact same `pokie init` invocation. Nothing from a prior attempt needs to be cleaned up first — every step
above is safe to repeat. Merely depending on `pokie` as a library isn't enough on its own — an existing npm project
that uses `pokie` but was never merged by this command (no matching `pokie.entry`) still needs `--yes`, the same as
any other non-empty directory.

The result is loadable like any other [game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md):

```ts
import {loadPokieGame} from "@fromstan/pokie-core";

const game = await loadPokieGame("/path/to/sample-slot");
game.createSession().play();
```

From here, replace the generated `src/index.ts` with your own symbols, paytable, and session wiring — see
[Getting Started](https://github.com/sta-ger/pokie-core/blob/develop/docs/getting-started.md) and [Game Session & Configuration](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-session.md). `npm start` (from
inside the package directory) runs [`pokie dev.`](#pokie-dev-packageroot) — the fastest way to see a change.

## `pokie sim <packageRoot>`

Loads a [game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) with `loadPokieGame` and runs an [aggregate simulation](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md)
(`AggregateSimulationRunner`) against it, then reports RTP/hit-frequency/max-win statistics.

The positional also accepts a Blueprint, a native Outcome Library (with `--mode`), or a WASM
build. See the [WASM quick start](#wasm-quick-start) for the seeded single-worker comparison with replay.

```
pokie sim./sample-slot --plays 10000 --seed demo --out report.json
pokie sim./sample-slot --plays 1000000 --seed demo --workers 4 --out report.json
```

Options:

- `--plays <number>` — how many accepted plays to simulate (paid spins plus free-game spins; default `1000`, `SimulationConfig.DEFAULT_NUMBER_OF_ROUNDS`). Reports show completed paid rounds separately; a free-games game can finish fewer paid rounds than the play budget.
- `--rounds <number>` — historical alias for `--plays`, kept so existing command lines and saved report commands remain reproducible. When both are supplied, `--plays` wins.
- `--seed <string>` — forwarded as `context.seed` to `game.createSession(context)`. **Best-effort, not guaranteed**:
 POKIE has no built-in way to seed an arbitrary loaded game — it's up to the game package's own `createSession`
 to read `context.seed` and thread it into a `SeededRandomNumberGenerator`. A game that ignores `context` will
 simply run unseeded, seed or no seed. Note also that `VideoSlotConfig`'s *default* reel-strip generator shuffles
 with an unseeded `Math.random()` at construction time, independently of any RNG passed to
 `SymbolsCombinationsGenerator` — a game package needs fixed (non-shuffled) symbol sequences, e.g. via
 `config.setSymbolsSequences(...)`, for `--seed` to make a whole run reproducible, not just individual reel stops.
- `--workers <number>` — split `--rounds` across this many worker threads (default `1`; must be an integer between
 1 and `MAX_SIMULATION_WORKERS`, currently 32). See
 [Parallel simulation](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md#parallel-simulation-workers) for the full mechanism, reproducibility
 guarantees, and memory/CPU tradeoffs — the short version: `--workers 1` is the original, unchanged sequential
 path; `--workers N > 1` runs N real OS threads, each independently loading `<packageRoot>` and playing its own
 share of the rounds, merged back into one report. **`--workers > 1` requires `<packageRoot>` to be a real,
 on-disk game package** — each worker thread calls `loadPokieGame` on it independently, so this doesn't work
 against an in-memory/mocked game (not a concern for normal CLI use, only for embedding `pokie sim`'s underlying
 API in your own tooling).
- `--out <file>` — write the JSON report to `<file>`.
- `--format json` — print the JSON report to stdout instead of the default human-readable summary. Independent of
 `--out`: combine both to see the report and save it in the same run.
- `--brief` — keep the default human-readable summary to headline metrics (RTP, interval, hit frequency,
 volatility, max win, warnings) and omit the sampling methodology, per-line/symbol analytics and breakdown
 sections. The headline is printed first either way; use `pokie report <report.json> --format markdown` when the
 full appendix is wanted.
- `--quiet` — suppress normal stdout and the destination notice. Requires `--out <file>`, so the report is still
 written; intended for scripted runs that consume the saved JSON and the exit code.
- `--min-rounds <number>`, `--rtp-tolerance <number>`, `--check-interval <number>`, `--stable-checks <number>` —
 opt-in adaptive early stop. See [Adaptive early stop (convergence)](#adaptive-early-stop-convergence) below.

The session's credit balance is set to `Number.MAX_SAFE_INTEGER` before the run starts — `pokie sim` measures
RTP/volatility, not risk of ruin, so `--rounds` is never cut short by the session running out of credits.

The JSON report shape:

```ts
{
 game: {id: string; name: string; version: string};
 requestedRounds: number;
 rounds: number; // rounds actually played — can be less than requestedRounds if the game
 // itself stops early (canPlayNextGame() returning false)
 seed: string | null;
 totalBet: number;
 totalWin: number;
 rtp: number; // 0-1, e.g. 0.9532 for 95.32%
 hitFrequency: number; // 0-1
 maxWin: number;
 durationMs: number;
 spinsPerSecond: number;
 workers?: number; // how many worker threads the run was split across (1 by default)
 reproducibility?: {
 game: {id: string; name: string; version: string};
 seed: string | null;
 requestedRounds: number;
 actualRounds: number;
 command: string; // e.g. `pokie sim <packageRoot> --rounds 10000 --seed demo`, ready to re-run
 // (includes `--workers N` when N > 1)
 workerSeedStrategy?: string; // human-readable description of how per-worker seeds were derived
 };
 warnings?: string[]; // e.g. no seed given, low rounds, 0 hit frequency/maxWin/totalBet, early stop
 recommendations?: string[]; // simple next-step hints, e.g. use --seed, raise --rounds, run pokie diff/--out
 breakdown?: {
 components: Record<string, { // keyed by category, e.g. "base", "freeGames"
 rounds: number;
 totalBet: number;
 totalWin: number;
 rtp: number; // this category's OWN payback ratio: totalWin / totalBet (within the category)
 contribution: number; // this category's share of the report's overall rtp: totalWin / report.totalBet
 hitFrequency: number;
 maxWin: number;
 }>;
 };
 stopReason?: "maxRounds" | "sessionStopped" | "converged"; // why `rounds` stopped where it did
 convergence?: { // present only when --min-rounds/--rtp-tolerance/--check-interval were given
 minRounds: number;
 rtpTolerance: number;
 checkIntervalRounds: number;
 stableChecks: number;
 checksPerformed: number;
 consecutiveStableChecks: number;
 achievedRtpHalfWidth: number;
 };
}
```

`reproducibility`, `warnings`, and `recommendations` are **optional** fields —
a `sim.json` produced by an older `pokie` (or handwritten JSON without them) still validates and renders fine with
[`pokie report`](#pokie-report-projectorsimulationreportjson), it just won't have these sections. `pokie sim` itself always
populates all three on every report it produces. `reproducibility.command` names the original user-facing
Blueprint/package/WASM source, not an internal disposable materialization cache, so the saved report stays
re-runnable after temporary caches are cleaned.

`breakdown` is optional: a feature-level RTP breakdown split by
category. `components` is a plain `Record<string,...>` — there's no fixed category list, and its key order is
stable (`"base"` first when present, then alphabetically) regardless of which round was categorized first during
simulation. Each round is categorized by a 3-step fallback chain, in this order:

1. **Explicit** — the session implements the optional `SimulationCategoryDetermining` interface
 (`getSimulationCategory(): string`) and returns a valid category (`"bonus"`, `"respins"`, `"lockAndSpin"`,
 `"jackpot"`, anything — see [category name rules](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md#category-name-rules-simulationcategorynamenormalizer))
 for this particular round.
2. **Stake-based** — otherwise, the session implements `StakeAmountDetermining` — the same interface
 `SpinCommandHandler` already uses server-side to tell a charged base-game round from an unfinished free-games
 round that charges nothing (see [Free Games](https://github.com/sta-ger/pokie-core/blob/develop/docs/free-games.md) and
 [Spin orchestration & idempotency](#spin-orchestration--idempotency)). The round is `"freeGames"` when, right
 before it's played, `session.getStakeAmount() === 0`; `"base"` otherwise.
3. **No breakdown** — otherwise, the round simply isn't attributed to any category (it still plays and counts
 toward `totalBet`/`totalWin`/etc. as normal). If *every* round in the run falls through to this step, `pokie
 sim` omits `breakdown` from the report entirely — it never guesses a category from incidental data like
 balance, and it doesn't nag about the absence either: most games don't have a free-games (or other special)
 feature, and that's not a problem worth flagging on every single report forever.

See [Simulation → Feature-level breakdown](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md#feature-level-breakdown-simulationroundcategorydetermining)
for the full mechanism, including how to plug in an entirely custom `SimulationRoundCategoryDetermining` as
`AggregateSimulationRunner`'s 4th constructor argument. An invalid/empty category — from either the built-in
explicit determiner or a custom one — is always safely treated as step 3 above, never used as-is; it can't crash a
run or end up as a stray key in the JSON report.

Each category's `rtp` and `contribution` answer different questions, and it's easy to misread one for the other:
`rtp` is that category's own payback ratio *in isolation* (`totalWin / totalBet` using only that category's own
rounds) — a `"freeGames"` category routinely shows `rtp > 1` (100%+) since free spins pay out but cost nothing, and
that's expected, not a bug. `contribution` is that category's *share of the report's overall RTP* (`totalWin /`
the report's overall `totalBet`) — contributions across every category always sum to exactly `report.rtp`, so it's
the number to reach for when asking "how many RTP percentage points does this feature account for?".

`pokie sim` only warns about a `breakdown` that looks off, and only when the sample size makes that a safe call —
false positives are worse than missing a real signal here:

- If no non-`"base"` category ever appeared at all, that's only flagged once `rounds >= 10000` (the same threshold
 used for the "requested rounds is low" warning) — below that, a feature simply not having triggered yet is normal
 variance, not a signal.
- If a non-`"base"` category did appear but never won, that's only flagged once it has at least
 `SimulationReportBuilder.MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING` (20) rounds of its own — an all-zero streak
 shorter than that is common even for an intentional, working feature.

### Metrics on every report: `averageBet`/`averagePayout`/`volatility`/`payoutHistogram`/`maxWinFrequency`

Also purely additive/optional, populated on every report `pokie sim` produces (not just bet-mode-locked ones) —
surfaced straight from the same `SimulationStatistics` the run already computed, never recomputed:

```ts
{
 //...core fields above...
 averageBet?: number; // totalBet / rounds (uses THIS report's own totalBet, already
 // bet-mode-adjusted when a mode is locked — see below)
 averagePayout?: number; // totalWin / rounds, same basis
 volatility?: number; // standard deviation of per-round payout amounts (unaffected by bet mode —
 // it's the payouts themselves that vary, not which stake basis prices them)
 payoutHistogram?: Record<string, number>; // round counts per fixed payout bucket ("0", "1-9", "10-99", "100+")
 maxWinFrequency?: number; // share of rounds whose payout landed in the same bucket as maxWin
}
```

### Bet modes: `--mode <betModeId>` / `--mode all`

- `--mode <betModeId>` — locks the run to one [bet mode](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) (e.g. `"ante"`, `"buy-bonus"`) via the
 session's optional `BetModeSelecting` interface (`setBetMode`/`getBetModeId`) — see
 [`VideoSlotWithBetModesSession`](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md). The bet mode actually drives the runtime the whole time
 (real stake multiplier, real forced-feature-entry cost), never just a label: `report.betMode` is set, and
 `report.totalBet`/`totalWin`/`rtp`/`hitFrequency`/`maxWin` reflect the mode's real cost — a persistent `"ante"`
 mode's `totalBet` is genuinely `rounds * bet * stakeMultiplier`, not the plain nominal bet. A game whose session
 doesn't support `BetModeSelecting` at all makes `--mode` (any value) **fail clearly** rather than silently
 simulating the plain base game and still labeling the report with the requested mode. An unknown mode id
 surfaces the runtime's own `UnknownBetModeError`, listing the modes that ARE configured.
- `--mode all` — runs a **full, independent `--rounds` simulation for every mode the game declares** (via
 `PokieGame.getBetModes()` — see [Game Packages](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md)), one at a time, through the exact same
 pipeline as `--mode <id>` (no math is duplicated between the two paths). Requires the game package to actually
 declare its bet modes; a game with no `getBetModes()` (or an empty array) makes `--mode all` fail clearly rather
 than running just the base game. The result is a **`SimulationReportSet`**, not a single `SimulationReport`:

 ```ts
 {
 game: {id: string; name: string; version: string};
 requestedRounds: number;
 seed: string | null;
 workers?: number;
 modes: Record<string, SimulationReport>; // one full, independent report per bet mode id
 }
 ```

 **There is deliberately no combined/blended RTP, totalBet, or any other "overall across modes" figure anywhere
 on this shape.** Without knowing real traffic/player-selection weights (what share of players actually pick each
 mode), any single blended number would be a made-up average, not a real statistic — compare modes side by side
 instead (see [`pokie report`](#pokie-report-projectorsimulationreportjson) below), or compute a real weighted figure
 yourself once you have real weights. The console summary for `--mode all` prints each mode's own summary block
 separately, headed `=== Mode: <id> ===` — never one combined block.

- `targetRtp`/`rtpDeviation` — when a locked mode's [`BetMode`](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) declares a `targetRtp`, the
 report carries it through unchanged (`pokie sim` reads it off `getBetModes()`, never guesses or derives it) plus
 the trivial `rtpDeviation = rtp - targetRtp`. Absent for a mode that never declared a `targetRtp`, or when no
 mode was locked at all.

Failure modes:

- Missing `<packageRoot>`, an unknown option, or a non-positive `--rounds` throw a `Usage: pokie sim...` error.
- An invalid `packageRoot` (no `package.json`, no `pokie.entry`, or an entry module that doesn't export a valid
 `PokieGame`) throws the same descriptive error `loadPokieGame` would throw directly — see
 [Game Packages](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md).
- `--mode <id>` against a session that doesn't support `BetModeSelecting` at all, or `--mode all` against a game
 that doesn't declare any bet modes, both fail with a clear, descriptive error — never a silent fallback to the
 plain base game.

### Adaptive early stop (convergence)

By default `pokie sim` plays exactly `--rounds` rounds — the pre-existing, unchanged fixed-round behavior. Passing
`--min-rounds`, `--rtp-tolerance`, and `--check-interval` **together** opts a run into stopping early once the
running RTP estimate has stabilized, instead of always playing every requested round:

```
pokie sim./sample-slot --rounds 5000000 --seed demo \
 --min-rounds 100000 --rtp-tolerance 0.002 --check-interval 25000 --out report.json
```

- `--min-rounds <number>` — no early stop can trigger before this many rounds have been played, even if the
 estimate already looks stable by chance on a tiny sample.
- `--rtp-tolerance <number>` — the run is considered converged once the running RTP's 95% confidence interval
 half-width (the same figure already exposed as `SimulationStatistics.rtpConfidenceInterval95` — never
 recomputed for this feature) is at or under this value, in RTP units (`0.002` = the true RTP is estimated to
 within ±0.2 percentage points).
- `--check-interval <number>` — how many rounds to play between convergence checks. With convergence enabled,
 this also becomes the run's effective chunk size (any `--check-interval` you'd otherwise want as a separate
 progress granularity doesn't apply here — a check can only happen at a chunk boundary).
- `--stable-checks <number>` (optional, default `3`) — how many consecutive checks must satisfy `--rtp-tolerance`
 back to back before the run actually stops. A failing check resets the streak to zero — this is what keeps a
 single lucky/noisy interval from ending the run early.

All three of `--min-rounds`/`--rtp-tolerance`/`--check-interval` must be given together — providing only one or
two is a usage error, and `--stable-checks` on its own (without the other three) is also a usage error, so a
mistyped flag name is never silently ignored. With `--rounds` capping the maximum, the report's existing
`rounds`/`requestedRounds` fields already say everything about how many rounds were actually played vs. requested
— convergence just adds *why*:

- `stopReason` — `"maxRounds"` (every requested round was played — the only possibility without convergence
 enabled, and still possible with it enabled if the criteria are never satisfied within `--rounds`),
 `"sessionStopped"` (the pre-existing `canPlayNextGame()`/play-strategy early stop), or `"converged"` (the
 adaptive stop criteria were satisfied). `pokie sim`'s usual "actual rounds is less than requested rounds"
 warning is suppressed for a `"converged"` stop — that's the feature working as intended, not a problem.
- `convergence` — echoes the options used plus what actually happened: `checksPerformed`, `consecutiveStableChecks`
 at the point the run stopped, and `achievedRtpHalfWidth` at the last check. Absent whenever convergence wasn't
 enabled for that run, same as `betMode`/`targetRtp` being absent for a run that never locked a bet mode.

**`--workers > 1` and convergence**: each worker evaluates `--min-rounds`/`--rtp-tolerance`/`--check-interval`
independently against its own share of the rounds — there's no live coordination of a single global running RTP
across worker threads. This keeps a multi-worker converging run exactly as deterministic/reproducible as
`--workers > 1` already was (see [Reproducibility guarantees](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md#reproducibility-guarantees)): each
worker's stop point depends only on its own derived seed and its own share, never on message-arrival timing
between threads, which real cross-worker coordination would make non-deterministic. The practical consequence is
that `--min-rounds`/`--check-interval` should be sized relative to each worker's share (roughly `--rounds /
--workers`), not to the total `--rounds` — a `--min-rounds` picked for the whole run will rarely be reached by any
individual worker's smaller share. The report's `stopReason` and `convergence` fields summarize across every
worker: `"sessionStopped"` always wins (a session ending early is the most notable outcome, regardless of what any
other worker did); otherwise `"converged"` requires **every** worker to have independently converged — a single
converged worker among several that instead exhausted their own share and hit `"maxRounds"` still reports the
whole run as `"maxRounds"`, not `"converged"`, since the merged report would otherwise mix a converged estimate
with a plain fixed-round one. `convergence.checksPerformed` sums, `consecutiveStableChecks` takes the minimum,
`achievedRtpHalfWidth` takes the maximum — the weakest-converged, least-precise worker, not a made-up global
statistic.

The legacy fixed-round `Simulation`/`SimulationConfig` class (see [Simulation](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md)) is entirely
unaffected by this feature — it has no concept of convergence and never will; adaptive early stop only exists on
the `AggregateSimulationRunner`/`ParallelSimulationRunner`/`pokie sim` path.

## `pokie report <projectOrSimulationReportJson>`

Renders a JSON report produced by [`pokie sim --out`](#pokie-sim-packageroot) as JSON, a human-readable Markdown
document, or a complete HTML document. When the path instead resolves to an Outcome Library Folder or Stake connector
project, it dispatches to that project's reader and renders the same three formats from that source's
exact per-mode outcome analysis.

```
pokie sim./sample-slot --rounds 10000 --out sim.json
pokie report sim.json --format html --out report.html
pokie report sim.json --details --out full-audit.md

pokie report outcome-library-folder
pokie report stakeengine --format json --out stake-analysis.json
```

Options:

- `--format markdown|html|json` — output format for either supported input (default `markdown`). JSON preserves the
 complete simulation report (including every mode of an all-modes simulation report set) or source-analysis
 payload; Markdown and HTML are readable documents.
- `--details` — include the full technical/audit appendix in Markdown reports. It is omitted by default so the
 user-facing summary stays readable (a feature-level Breakdown table still remains); HTML keeps its collapsible
 appendix.
- `--out <file>` — also write the complete printed output to `<file>`. The command writes atomically and only
 announces the destination after success; for a write error choose an existing writable directory and rerun the
 shown command.
- `--quiet` — with `--out <file>`, write the report without echoing the rendered document to stdout. The command
 still prints the destination notice. It is an error without `--out`.

The rendered report includes, at minimum: game id/name/version, requested rounds, actual rounds, seed, total bet,
total win, RTP, hit frequency, max win, duration, and spins per second. The HTML output is plain semantic HTML
(a heading and a table) — no charts.

With `--details`, a report with a `reproducibility` block gains a **Reproducibility** section with the game, seed,
requested/actual rounds, and a ready-to-run `pokie sim` command. A report with a `breakdown` block keeps its
user-facing **Breakdown** table (rounds/total bet/total win/RTP/contribution/hit frequency/max win per category,
e.g. `base`, `freeGames`) in the default Markdown summary; the full sampling/line-level/feature-analytics appendix
is what `--details` adds. When `warnings`/`recommendations` are non-empty, matching **Warnings**/**Recommendations**
sections list them. All sections are omitted when the report doesn't have the corresponding field
(e.g. an older `sim.json` without these fields, or a game whose session doesn't support round categorization) or the
array is empty — a report can always be rendered, whether it has these fields or not.

The reusable rendering API behind the command lives in `src/reporting`:

```ts
import {HtmlSimulationReportRenderer, MarkdownSimulationReportRenderer, SimulationReportRendering} from "@fromstan/pokie-core";

const renderer: SimulationReportRendering = new MarkdownSimulationReportRenderer();
const markdown = renderer.render(report); // report: SimulationReport, e.g. from JSON.parse(fs.readFileSync(...))
```

`MarkdownSimulationReportRenderer` and `HtmlSimulationReportRenderer` both implement `SimulationReportRendering`
(`render(report: SimulationReport): string`), so a custom renderer (e.g. plain text, a different HTML layout) can
be swapped in without touching `ReportCommand`.

### Rendering a `SimulationReportSet` (all-modes simulation output)

`pokie report` auto-detects when a simulation-report path is a `SimulationReportSet` (has a `modes` map) instead of
a plain `SimulationReport`, and renders a **side-by-side comparison** instead: one column per bet mode, with rows
for RTP (observed), RTP (target/deviation, only shown when at least one mode declared a `targetRtp`), stake/average
bet, hit/feature rate, average payout, max win, volatility, and max win frequency — followed by each mode's own
full section (its complete single-report render, nested one heading level deeper so it doesn't collide with the
comparison). Exactly like `SimulationReportSet` itself, **the comparison table never has an "overall"/blended
column** — every value is per mode.

`SimulationReportRendering` gained an optional `renderSet?(reportSet: SimulationReportSet): string` method for
this — both built-in renderers implement it; a custom renderer that doesn't is still a valid, working renderer for
plain `SimulationReport`s, it just can't render report sets (`pokie report` fails clearly, naming the limitation,
rather than guessing or rendering only one mode).

Failure modes:

- Missing `<projectOrSimulationReportJson>`, an unknown option, or an invalid `--format`/`--out` value throw a
 `Usage: pokie report...` error.
- An unrecognized `<projectOrSimulationReportJson>` that can't be read (missing file, permissions) throws
 `Could not read simulation report at "<path>": <reason>`.
- An unrecognized `<projectOrSimulationReportJson>` that isn't valid JSON throws `"<path>" is not valid JSON: <reason>`.
- Valid JSON that doesn't look like a `SimulationReport` or `SimulationReportSet` (missing `game`/`rtp`/`rounds`/...
 or `game`/`modes`/... fields) throws `"<path>" does not look like a pokie sim report...`.
- A `SimulationReportSet` against a renderer without `renderSet()` throws
 `This renderer does not support multi-mode report sets...`.

## `pokie diff <leftProjectOrReportJson> <rightProjectOrReportJson>`

Compares two JSON reports produced by [`pokie sim --out`](#pokie-sim-packageroot), or two resolved Outcome
Library folders and/or Stake Engine exports. Simulation reports show sampled runtime metrics and feature/category
breakdowns; outcome sources show their exact per-mode analyses. A simulation report and an outcome
source cannot be mixed because they do not share one meaningful metric interface.

```
pokie sim./sample-slot --rounds 100000 --seed demo --out before.json
#...change the game's config...
pokie sim./sample-slot --rounds 100000 --seed demo --out after.json
pokie diff before.json after.json
```

Compares, at minimum: game id/name/version, requested rounds, actual rounds, seed, total bet, total win, RTP,
hit frequency, max win, duration, and spins per second. Also compares the feature-level `breakdown` (see
[`pokie sim`](#pokie-sim-packageroot)) when both reports have one.

Options:

- `--format json` — print the JSON diff to stdout instead of the default human-readable summary.
- `--out <file>` — also write the JSON diff to a new `<file>`. Independent of `--format`: the summary/JSON is always
 printed to the console; `--out` additionally saves the JSON diff to disk. It refuses an existing destination or
 either input path. When an input is an Outcome library folder or Stake Engine export, it also refuses destinations
 inside that source directory (including symlink aliases), so choose a new unused path (or inspect and remove an old
 diff the round record yourself) before retrying.
- `--quiet` — suppress normal stdout (summary or JSON) and the destination notice. Requires `--out <file>`, so the
 result remains available; use it for scripted runs that only care about the exit code and the saved artifact.
- `--full-values` — for a definition comparison, print complete before/after arrays and objects in the human
 summary. By default large values are compacted (for example `[5 array(s) of 36]`); the JSON result always keeps
 the complete values.

The human-readable summary looks like:

```
Diff: Sample Slot (id: "sample-slot")
 seed demo -> demo2
 requested rounds 10000 -> 10000 (0, 0.00%)
 rounds 9800 -> 9850 (+50, +0.51%)
 total bet 9800.00 -> 9850.00 (+50.00, +0.51%)
 total win 9331.40 -> 9400.00 (+68.60, +0.74%)
 rtp 95.22% -> 95.43% (+0.21 pp, +0.22%)
 hit frequency 24.10% -> 24.50% (+0.40 pp, +1.66%)
 max win 120.50 -> 130.00 (+9.50, +7.88%)
 duration 1234ms -> 1300ms (+66ms, +5.35%)
 spins/s 7942 -> 7900 (-42, -0.53%)
```

A `Warnings:` section is appended whenever RTP, hit frequency, or max win moved by a noticeable amount (by
default: RTP or hit frequency by more than 1 percentage point, or max win by more than 10%) — the signal that
usually matters most after a paytable/config change.

Every machine-readable diff has a top-level `changed` boolean, so scripts can branch without re-walking every
metric. The human summary likewise prints `No changes detected.` for identical inputs.

The simulation-report JSON diff shape:

```ts
{
 changed: boolean;
 game: {left: {id, name, version}; right: {id, name, version}; changed: boolean};
 seed: {left: string | null; right: string | null; changed: boolean};
 requestedRounds: {left: number; right: number; delta: number; percentDelta: number | null};
 rounds: {left: number; right: number; delta: number; percentDelta: number | null};
 totalBet: {left: number; right: number; delta: number; percentDelta: number | null};
 totalWin: {left: number; right: number; delta: number; percentDelta: number | null};
 rtp: {left: number; right: number; delta: number; percentDelta: number | null};
 hitFrequency: {left: number; right: number; delta: number; percentDelta: number | null};
 maxWin: {left: number; right: number; delta: number; percentDelta: number | null};
 durationMs: {left: number; right: number; delta: number; percentDelta: number | null};
 spinsPerSecond: {left: number; right: number; delta: number; percentDelta: number | null};
 warnings: string[];
 breakdown?: {
 components: Record<string, { // keyed by category, e.g. "base", "freeGames"
 left: {rounds, totalBet, totalWin, rtp, contribution, hitFrequency, maxWin} | null;
 right: {rounds, totalBet, totalWin, rtp, contribution, hitFrequency, maxWin} | null;
 rounds: {left: number; right: number; delta: number; percentDelta: number | null};
 totalBet: {left: number; right: number; delta: number; percentDelta: number | null};
 totalWin: {left: number; right: number; delta: number; percentDelta: number | null};
 rtp: {left: number; right: number; delta: number; percentDelta: number | null};
 contribution: {left: number; right: number; delta: number; percentDelta: number | null};
 hitFrequency: {left: number; right: number; delta: number; percentDelta: number | null};
 maxWin: {left: number; right: number; delta: number; percentDelta: number | null};
 }>;
 };
}
```

Every numeric field is a `{left, right, delta, percentDelta}` tuple — `percentDelta` is `null` when `left` is
`0` (a relative percent change is undefined there), not `Infinity`/`NaN`.

`breakdown` is only populated when **both** reports have one — an older report (or one from a game whose session
doesn't support round categorization) is never diffed against a newer one's breakdown, it's simply left out, same
as [`pokie report`](#pokie-report-projectorsimulationreportjson) simply omits the **Breakdown** section for such a report.
Categories are the union of both sides' `components` keys, in the same stable order `pokie sim`/`report` use
(`"base"` first, then alphabetically) — so an added or removed category slots into the same position it would if
it had always been there, rather than showing up at the end.

A category present on only one side is compared against zero for the missing side (`left`/`right` is `null`,
numeric fields read as `0`), and `Warnings:`/`warnings` labels it explicitly instead of reporting a generic RTP
change:

- **Added** (only on the right): `"<category>" is a new category in the right report (rtp X%, contributing Y pp)`.
- **Removed** (only on the left): `"<category>" is no longer present in the right report (was rtp X%, contributing Y pp)`.
- **Present on both sides**: the existing `"<category>" RTP changed by...` message, still gated by the RTP delta
 threshold like the top-level `RTP changed by...` warning.

The added/removed messages always fire (a category structurally appearing or disappearing is worth knowing about
regardless of magnitude) — unlike the "RTP changed" message, which only fires past the threshold. A `"freeGames"`
category dropping from 200 rounds to 0 reads as `"freeGames" is no longer present in the right report (...)`, not
as a misleading `"freeGames" RTP changed by -100 percentage points`.

**Both reports missing a breakdown is silent** — that's the common case (two old reports, or two reports from a
game with no free-games feature) and isn't worth a note every time. **Exactly one side having a breakdown** is
different: `breakdown` still comes out `undefined` (there's nothing to diff against), but `warnings` gets an
explicit entry — `Feature-level breakdown comparison skipped — the left/right report has no breakdown data.` — so
it's clear the comparison was skipped for a reason, not silently dropped, typically because one report predates the
game adding a free-games feature (or the session categorization interface) and the other postdates it.

The reusable diffing API behind the command lives in `src/diff`:

```ts
import {SimulationReportDiffer, SimulationReportDiffing} from "@fromstan/pokie-core";

const differ: SimulationReportDiffing = new SimulationReportDiffer();
const diff = differ.diff(leftReport, rightReport); // leftReport/rightReport: SimulationReport
```

`SimulationReportDiffer`'s constructor optionally takes the three warning thresholds (RTP delta, hit frequency
delta, max win percent delta), in that order, if the defaults don't fit a particular game.

### Diffing bet modes

When either report was locked to a bet mode (see `--mode`/`--mode all` under [`pokie sim`](#pokie-sim-packageroot) above; `report.betMode` set), the
diff carries a `betMode: {left, right, changed}` block. **Comparing two DIFFERENT bet modes is fully supported and
intentional** — `pokie diff` never refuses or blocks it — but every other metric in the diff is meaningless without
knowing the two sides aren't measuring the same thing, so a `Comparing different bet modes: "<left>" -> "<right>"`
warning always fires first when `betMode.changed` is true. Diffing the SAME mode across two versions (the normal
"did my math change" use case) carries no such warning. This is exactly the two things per-bet-mode diffing needs
to support: comparing the same mode across versions, and comparing different modes against each other.

### Diffing a `SimulationReportSet` (`pokie sim --mode all` output)

`pokie diff` auto-detects when both project-or-report inputs are `SimulationReportSet`s (see
`pokie sim --mode all` under [`pokie sim`](#pokie-sim-packageroot) above) instead of plain `SimulationReport`s, and diffs
them mode by mode instead — one `SimulationReportDiff` (see above) per bet mode id present on **both** sides,
computed by the exact same `SimulationReportDiffing` (no diff math is duplicated for this):

```ts
{
 changed: boolean;
 game: {left: {...}; right: {...}; changed: boolean};
 perMode: Record<string, SimulationReportDiff>; // only modes present on BOTH sides
 onlyInLeft: string[]; // mode ids only the left set declared
 onlyInRight: string[]; // mode ids only the right set declared
}
```

A mode id present on only one side is never silently dropped — it's listed under `onlyInLeft`/`onlyInRight` instead
of being diffed against nothing. **Deliberately no combined/blended diff across modes** — same reasoning as
`SimulationReportSet` itself. The console summary prints each common mode's diff separately (`=== Mode: <id> ===`),
followed by the added/removed mode lists when non-empty. Diffing a plain `SimulationReport` against a
`SimulationReportSet` (mismatched shapes) fails clearly rather than guessing which side to treat as which.

The reusable API:

```ts
import {SimulationReportSetDiffer} from "@fromstan/pokie-core";

const setDiffer = new SimulationReportSetDiffer(); // wraps a SimulationReportDiffer by default
const setDiff = setDiffer.diff(leftSet, rightSet); // leftSet/rightSet: SimulationReportSet
```

### Diffing outcome library folders and Stake Engine exports

When both paths resolve to an Outcome library folder or Stake Engine export, `pokie diff` uses each round record's
reader and exact per-mode analysis. Native folders, Stake exports, and a native/Stake pair are all
supported. Its JSON is intentionally composable with the report form: `changed`, `perMode`, and
`onlyInLeft`/`onlyInRight` make changed metrics and added/removed modes explicit.

```ts
{
 changed: boolean;
 left: {rootPath: string; kind: "native" | "stakeEngine"; issues: ValidationIssue[]};
 right: {rootPath: string; kind: "native" | "stakeEngine"; issues: ValidationIssue[]};
 perMode: Record<string, {
 modeName: string;
 rtp: {left, right, delta, percentDelta};
 hitFrequency: {left, right, delta, percentDelta};
 zeroWinFrequency: {left, right, delta, percentDelta};
 variance: {left, right, delta, percentDelta};
 standardDeviation: {left, right, delta, percentDelta};
 maxWinProbability: {left, right, delta, percentDelta};
 }>;
 onlyInLeft: string[];
 onlyInRight: string[];
}
```

The default summary names the output formats, each common mode's shared exact metrics, and added/removed modes.
`--format json` prints this exact structure and `--out <file>` writes the same valid JSON without changing the
selected console format.

Failure modes:

- Missing `<leftProjectOrReportJson>`/`<rightProjectOrReportJson>`, an unknown option, or an invalid `--format`/`--out` value throw
 a `Usage: pokie diff...` error.
- Each report path is read/parsed/validated the same way as [`pokie report`](#pokie-report-projectorsimulationreportjson) —
 the same "could not read"/"not valid JSON"/"does not look like a pokie sim report" errors apply to either side.
- Diffing a `SimulationReport` against a `SimulationReportSet` (one single-mode, one multi-mode) throws
 `Cannot diff a single-mode pokie sim report against a multi-mode report set...`.
- Diffing a simulation report and an Outcome library folder or Stake Engine export explains that the command needs
 two simulation reports or two outcome sources; it never exposes resolver implementation terms.

## `pokie replay <packageRoot>`

Best-effort replay of a single round, identified by `--seed`/`--round`, from a [game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md).
This is the first foundation for POKIE replay — it does not (yet) reconstruct full session/RNG/audit state; see
[Limitations](#limitations) below.

The positional also accepts a Blueprint, a native Outcome Library (with `--mode`), or a WASM
build. WASM replay is deterministic and includes cumulative totals and portable continuation
state where supported; the package limitations below apply to the package path. See the
[WASM quick start](#wasm-quick-start) for matching seeds and round counts.

```
pokie replay./sample-slot --seed demo --round 42 --out replay.json
```

Options:

- `--round <number>` — **required**. A positive integer: the 1-indexed round to replay.
- `--seed <string>` — forwarded as `context.seed` to `game.createSession(context)`, same best-effort caveat as
 [`pokie sim --seed`](#pokie-sim-packageroot).
- `--mode <betModeId>` — for packages/Blueprints, selects the executable mode repeatedly at available
 entries using the shared simulation/Studio replay policy. Purchases are consumed at paid entry;
 zero-stake continuations stay uncharged, and another purchase is selected only when entry is available.
 The descriptor retains `modePolicy: {betModeId, selection: "repeat-when-available"}` and the executed
 `commands`, with mode selections on paid entries. Unknown or unsupported selections fail before any
 spin or output publication. Omit this flag to retain the package's default selection behavior.
- `--unit step|logical-round` — package address unit (default: step). Package `--mode` requires step
 replay and cannot be combined with `--unit logical-round` or `--recording`. Logical-round replay uses
 the package's declared progress; `--recording` reproduces its bound audit commands and selections.
- `--out <file>` — write the JSON replay descriptor to `<file>`.
- `--format json` — accepted for symmetry with `pokie sim`/`pokie validate`; JSON is currently the only supported
 format, and is always printed to stdout regardless of this flag.

When `<packageRoot>` is a native Outcome library folder, replay is an exact reconstruction against the currently
opened library rather than best-effort package replay and requires `seed`, one-based `round`, and `mode`:

```sh
pokie replay./outcome-library --seed recorded-seed --round 7 --mode base --out replay.json
```

The returned descriptor includes `outcomeSource` with the game, library id/hash, mode, selection algorithm,
outcome id, round record, screen, stake and payout. Do not substitute a default mode: a missing seed or mode
is rejected. The CLI reconstructs from the current folder; for an exact comparison with a saved recorded round,
the exported `replayOutcomeSourceProject(..., recordedDescriptor)` API requires the complete origin
and fails closed for omissions or mismatches, telling the caller to restore the original round record or folder. Package
replay remains best-effort; it may inspect a round with unavailable state, but must not claim an exact comparison.

Seeded `pokie sample` prints a standard `ReplayDescriptor` whose `outcomeSource` is the portable
provenance. Seeded Studio Outcome Library Play spins retain that origin in Recent Rounds, and a seeded `pokie
sim <folder> --mode <mode> --seed <seed>` report exposes its last sampled round as `lastReplay`. These all use
`derived-round-seed-v1`: use the recorded `seed`, `round`, and `modeName` verbatim; a default mode or a raw
seeded-stream sample is not interchangeable origin.

The session's credit balance is set to `Number.MAX_SAFE_INTEGER` before replaying, so reaching `--round` is never
cut short by the session running out of credits.

The JSON replay descriptor shape (`ReplayDescriptor`):

```ts
{
 game: {id: string; name: string; version: string};
 seed: string | null;
 round: number;
 totalBet: number; // sum of getBet() across every round played to reach `round`
 totalWin: number; // sum of getWinAmount() across every round played to reach `round`
 screen: unknown[][] | null; // getSymbolsCombination().toMatrix() when the session exposes it, else null
 timestamp: number; // Date.now() when the replay started
 durationMs: number; // wall-clock time spent replaying
}
```

### Limitations

`pokie replay` has no seek-to-round primitive to draw on — `GameSessionHandling` only exposes `play()`, so
replaying round N means creating a fresh session and calling `play()` N times in a row. That makes reproducibility
entirely dependent on the game package:

- The game package's `createSession(context)` must actually read `context.seed` and thread it into a deterministic
 RNG/setup — a game that ignores `context` will not replay identically across runs, seed or no seed.
- Anything else non-deterministic in the game package's session construction (e.g. `VideoSlotConfig`'s default
 reel-strip shuffling, which uses unseeded `Math.random()` — see the [`pokie sim`](#pokie-sim-packageroot) seed
 caveat) will also break reproducibility.
- `screen` is only populated when the session exposes `getSymbolsCombination()` (as `VideoSlotSessionHandling`
 does) — the base `GameSessionHandling` interface has no screen/result accessor, so a plain `GameSession` replays
 with `screen: null`.
- This does **not** replay full session/RNG/audit state — no win breakdown, no free-games state, no RNG call log.
 It is a foundation to build on, not a complete audit trail.

The reusable recording API behind the command lives in `src/replay`:

```ts
import {ReplayRecorder, ReplayRecording} from "@fromstan/pokie-core";

const recorder: ReplayRecording = new ReplayRecorder();
const descriptor = recorder.record({game, seed: "demo", round: 42}); // game: PokieGame, e.g. from loadPokieGame
```

`ReplayRecorder` implements `ReplayRecording` (`record(options: ReplayRecordingOptions): ReplayDescriptor`), so a
custom recorder can be swapped in without touching `ReplayCommand`.

Failure modes:

- Missing `<packageRoot>`, a missing/non-positive `--round`, a missing `--seed` value, or an unknown option throw a
 `Usage: pokie replay...` error.
- An invalid `packageRoot` throws the same descriptive error `loadPokieGame` would throw directly — see
 [Game Packages](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md).

## `pokie validate <project>`

Checks one supported POKIE project without running a game. `<project>` may be:

- a [game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) directory, checked through `package.json#pokie.entry` and its game
 metadata (`id`, `name`, and `version`);
- a Blueprint JSON file, checked for structural errors and math warnings; or
- an [Outcome Library Folder](https://github.com/sta-ger/pokie-core/blob/develop/docs/outcome-library-folder.md) directory, checked through its `index.json` and
 per-mode indexes.

An existing directory without `package.json` is treated as an outcome-library candidate. This means an incomplete
folder gets the actionable `index.json` diagnostic instead of a package-loading error.

```
pokie validate./sample-slot
pokie validate./game.blueprint.json
pokie validate./outcomes --deep
```

```
Validating "Sample Slot" (id: "sample-slot", v0.1.0) at "./sample-slot"
 valid yes

No issues found.
```

Options:

- `--deep` — for outcome-library inputs, additionally streams every outcome and rebuilds each mode's library to
 catch corruption that a structural check cannot (for example, a tampered record or mismatched hash). It is off
 by default so normal folder validation reads only `index.json` and the small per-mode indexes. It does not
 add checks to package or Blueprint inputs.
- `--format json` — print the JSON report to stdout instead of the default human-readable summary.
- `--out <file>` — write the JSON report to `<file>`. Independent of `--format json`: combine both to see the
 report and save it in the same run.
- `--strict` — treat an inconclusive optional advanced declaration check as a CI failure (exit `2`). By
 default, structural validity is the useful gate; the advanced check remains visible in the report.
- `--allow-budget-exhausted` — with `--strict`, accept an inconclusive check that stopped **only** at the
 analysis limit and reported no counterexample. Counterexamples and operational failures still exit non-zero.
 Use this for normal 5×3 generated-reel games whose 60M-stop space cannot fit the default proof budget.
- `--analysis-limit <n>` — raise the advanced analysis outcome budget (default `100000`, maximum `10000000`);
 related budgets scale up to their own cap. A larger limit can turn a budget-exhausted check into a proof,
 at the cost of more time and memory.
- `--details` — print every advanced check, assumption and limit in the human-readable summary. Without it,
 the summary prints one advanced-status line and points to `--details`.

The default summary names the project, says whether it is valid, then lists every error or warning as
`[location] code: explanation` followed by a `Next:` remediation. It never relies on a stack trace or parser
message for normal validation failures.

`--format json` and `--out` use this schemaVersion 1 report shape:

```ts
{
 schemaVersion: 1;
 project: {
 path: string;
 kind: "package" | "blueprint" | "outcome-library" | "unknown";
 };
 deep: boolean;
 valid: boolean;
 errors: ValidateDiagnostic[];
 warnings: ValidateDiagnostic[];
 suggestions: string[]; // deduplicated next actions from the diagnostics
 packageRoot?: string; // package inputs only
 game?: {id: string; name: string; version: string} | null;
 issues?: ValidateDiagnostic[]; // outcome-library inputs: errors and warnings together
}

type ValidateDiagnostic = {
 code: string;
 severity: "error" | "warning" | "info";
 message: string;
 path: string;
 suggestion: string;
 details?: unknown;
};
```

For a package, `game` is populated whenever its game metadata could be read, even if an individual metadata
field is invalid. For outcome-library inputs, `issues` is the combined diagnostic list; `errors` and `warnings`
remain available for CI to make its decision without filtering by severity itself.

Exit code is `0` when `valid` is `true`, even if the optional advanced declaration check is inconclusive,
unsupported or reports a counterexample (generated executables and feature-heavy games commonly cannot prove
that check), and `1` when structural validation fails. `--strict` changes any advanced result other than
`proved-within-assumptions` (including a counterexample) to exit `2`. `--allow-budget-exhausted` narrows that:
an inconclusive result that stopped only at the analysis limit is accepted, while a counterexample or an
operational failure still fails. In a strict failure the human summary adds a single
`Strict check failed: ...` line; `--format json` keeps stdout parseable and writes that note to stderr.
`3` means the advanced check itself failed operationally after a structurally valid read, and `130` means
cancellation. Only usage mistakes (missing `<project>`, an unknown option, `--out`/`--format` without a value)
throw the usual `Usage: pokie validate...` error.

## `pokie inspect <source>`

Identifies a supported POKIE project (Blueprint, game package, Outcome Library, Stake export, PAR workbook,
or compatible WASM component), its purpose, prerequisites, and available next actions without running its game.

```
pokie inspect./sample-slot
```

Inspection reads project descriptors; it does not attest to a package’s original Blueprint, hash, or build
source. Generated package source headers name the game and builder version, while the build receipt prints
Blueprint hash/source; the package does not persist that receipt. Retain the saved Blueprint and build output
if you need to track this relationship.

`pokie inspect` never writes or modifies anything. It exits `0` for a recognized readable project and `1` for
missing, unsupported, ambiguous, or malformed project metadata, with actionable diagnostics on stderr.
Missing arguments and unexpected arguments/options are usage errors.

For an Outcome Library it also lists the bundle's available `modeName` values (with stake, outcome count and
paid-spin RTP when the bundle carries it), so the `--mode` required by `pokie sim`, `sample`, `serve` and `replay`
never has to be guessed from raw bundle files. When the library records later-settling features such as
`freeGames`, the mode is labeled **paid-spin only** and `inspect` says that whole-round RTP is not established
by that source, with a pointer to `pokie sim` or Studio exact math.

## `pokie serve <packageRoot>`

Starts a local HTTP server over a single loaded [game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md), so you can
create sessions and spin them over plain JSON HTTP while developing a game. This is a **local/dev reference
server, not a casino backend or RGS** — no real-money wallet, no authentication, and no operator/integration
logic of any kind. Game state (bet/win/screen) goes through a replaceable `SessionRepository`, and credits go
through a separate `WalletPort` — see [Session storage & wallet](#session-storage--wallet) below. The CLI itself
always runs with the defaults (`InMemorySessionRepository`, `InMemoryWallet`), so a `pokie serve` restart still
loses every session; embed `PokieDevServer` directly (see below) to plug in a `FileSessionRepository` or your own
`WalletPort`.

Every response — success and error alike — carries permissive CORS headers (`Access-Control-Allow-Origin: *`,
`Access-Control-Allow-Methods: GET, POST, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`), and `OPTIONS`
requests get a bare `204`. This is what lets [`pokie client`](#pokie-client-packageroot) (a
different origin/port by design) talk to this server's API at all.

```
pokie serve./sample-slot --port 4000 --host 127.0.0.1
```

```
POKIE dev server listening on http://127.0.0.1:4000
This is a local/dev reference server for a single game package — not a casino backend or RGS.
```

Options:

- `--port <number>` — port to listen on (default `3000`). Pass `0` to let the OS assign a free port.
- `--host <string>` — host/interface to bind (default `127.0.0.1`).

The command loads `<packageRoot>` with `loadPokieGame` and starts listening; it does not return until the process
is killed (e.g. `Ctrl+C`) — that's expected for a server.

### `GET /health`

`200 {"status": "ok"}` — always, once the server is up.

### `GET /game`

`200 <PokieGameInfo>` — the loaded game's `getInfo()` output as-is (`id`, `name`, `version`, and
`description`/`author` if the game provides them).

### `POST /sessions`

Creates a new in-memory session via `game.createSession(context)` and returns its initial state. The exact shape
depends on whether the loaded game implements the optional `PokieGame.getSessionSerializer()` (see
[Game Packages](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md#the-interface) and [Network Serialization](https://github.com/sta-ger/pokie-core/blob/develop/docs/serialization.md)):

- **No `getSessionSerializer()`** (the original, unchanged behavior for any existing game package):
 ```ts
 {
 sessionId: string;
 game: {id: string; name: string; version: string};
 bet: number;
 credits: number;
 screen?: unknown[][]; // getSymbolsCombination().toMatrix() when the session exposes it, else omitted
 }
 ```
- **`getSessionSerializer()` implemented**: `{sessionId, game, credits,...serializer.getInitialData(session)}` —
 `credits` is server settlement accounting, overriding serializer fields; completed retries retain the original balance and durable reads expose the last settled revision during external recovery. For a
 game returning `new VideoSlotSessionSerializer()` (what `pokie build`/`pokie init` scaffold by default), that
 means `bet`, `availableBets`, `reelsSymbols`, `availableSymbols`, `paytable`, `linesDefinitions`, and more — see
 [Network Serialization](https://github.com/sta-ger/pokie-core/blob/develop/docs/serialization.md) for the full shape, including the `MultiStageRoundSessionSerializer`/
 `CascadeSessionSerializer` payload for multi-stage/cascade mechanics. This is `getInitialData()`'s output only —
 any field a serializer produces *exclusively* from `getRoundData()` (see below) is absent here, since no round
 has been played yet.

An optional JSON body `{"seed": string | number}` is forwarded as `context.seed` — same best-effort caveat as
[`pokie sim --seed`](#pokie-sim-packageroot): only game packages that actually thread `context.seed` into their own
RNG setup honor it.

### `POST /sessions/:sessionId/spin`

Delegates to `SpinCommandHandler` (see [Spin orchestration & idempotency](#spin-orchestration--idempotency)
below), which applies the session's current wallet balance, checks `session.canPlayNextGame()`, and only then
calls `session.play()` on the (possibly just-reconstructed, see
[Session storage & wallet](#session-storage--wallet)) session, returning its new state:

- **No `getSessionSerializer()`**:
 ```ts
 {
 sessionId: string;
 game: {id: string; name: string; version: string};
 bet: number;
 win: number;
 credits: number;
 screen?: unknown[][]; // getSymbolsCombination().toMatrix() when the session exposes it, else omitted
 }
 ```
- **`getSessionSerializer()` implemented**: `{sessionId, game, credits,...serializer.getRoundData(session)}` —
 the serializer's *round* output for the spin that just happened, not `getInitialData()`. Any field only present
 in `getInitialData()`'s output (e.g. `availableSymbols`, `paytable` — descriptive data that doesn't change
 between rounds) is **not** repeated here; a client that needs both keeps what `POST /sessions` gave it and
 merges in each spin's response, or re-fetches everything at once via `GET /sessions/:sessionId` below.

An optional JSON body `{"requestId"?: string, "expectedSessionVersion"?: number}`:

- `requestId` makes the call idempotent: a repeated request with the same `sessionId`/`requestId` pair returns
 the exact same response instead of spinning (and charging the wallet) again — see
 [Spin orchestration & idempotency](#spin-orchestration--idempotency). Omit it (or send no body) to always spin
 for real, the original behavior.
- `expectedSessionVersion`, when the configured `SessionRepository` supports
 [optimistic locking](#optimistic-locking-session-versioning), lets a caller declare "I expect the session to
 still be at version N" — a mismatch is rejected as a `409` immediately, before `canPlayNextGame()`/`play()`/any
 wallet transaction, so there's nothing to compensate. This is a caller-declared precondition, distinct from (and
 checked before) the repository's own storage-level conflict detection described below; omit it to skip this
 check entirely. Ignored (never causes a conflict) when the configured repository isn't versioned.

`404 {"error": "..."}` for an unknown `sessionId`. `400 {"error": "..."}` if `canPlayNextGame()` returns `false`
(e.g. insufficient credits for the current bet) — `play()` is never called in that case, and the session's
game state, `SessionRepository` entry, and `WalletPort` balance are all left exactly as they were. A game whose
`canPlayNextGame()` ignores balance while an in-progress feature (e.g. a free-games round) is active still spins
normally even at a 0 balance — the check only ever reflects what `canPlayNextGame()` itself returns. `400
{"error": "..."}` too if a `requestId` is sent but isn't a string, or if `expectedSessionVersion` is sent but
isn't a positive integer. `409 {"error": "..."}` if `expectedSessionVersion` was given and no longer matches (see
above), or if the configured `SessionRepository` supports
[optimistic locking](#optimistic-locking-session-versioning) and this session's version moved between load and
save — the wallet is left exactly as it was before this attempt (every transaction it applied is reversed), same
as the `canPlayNextGame()` case above.

### `GET /sessions/:sessionId`

Returns the current state of an in-memory session without playing a round — for a game with no
`getSessionSerializer()`, the same `PokieDevSessionResponse` shape as `POST /sessions` and
`POST /sessions/:sessionId/spin`, always including `win` (like the spin response, since the session already
tracks it via `getWinAmount()`):

```ts
{
 sessionId: string;
 game: {id: string; name: string; version: string};
 bet: number;
 win: number; // session.getWinAmount() as it currently stands — 0 before the first spin
 credits: number;
 screen?: unknown[][]; // getSymbolsCombination().toMatrix() when the session exposes it, else omitted
}
```

`404 {"error": "..."}` for an unknown `sessionId`.

This is a **restore/reload** endpoint, not a new supported action — it reads the persisted `SessionRepository` state
`POST /sessions`/`POST.../spin` already write, it doesn't play a round or change any state. With the default
`InMemorySessionRepository` (what the CLI always uses), that state doesn't survive a restart, so every stored
`sessionId` 404s after one. With a `FileSessionRepository` (see below), it does.

For a game implementing `getSessionSerializer()`, this returns `{sessionId, game, credits,...initialPayload,...roundPayload}` — the session's `getInitialData()` output from creation (see `POST /sessions` above) **merged
with** its `getRoundData()` output from the last spin (see `POST /sessions/:sessionId/spin` above), round data
winning on any overlapping key. This is the one endpoint that returns everything a client needs to fully rebuild
its UI in a single call — neither `POST /sessions` nor `POST.../spin` alone does, by design (see
[Session storage & wallet](#session-storage--wallet) below). Before any spin has happened, `roundPayload` isn't
set yet, so the response is just `{sessionId, game, credits,...initialPayload}`.

This reads back exactly what was captured at session creation and after the last spin — **not** a freshly
re-serialized session. A freshly reconstructed session only restores a game's own bespoke `featureState` (e.g.
free-games counters via `ConvertableToSessionState`/`BuildableFromSessionState`), never round-outcome data like
the last screen/win/cascade result, so re-running the serializer on a reconstructed session would silently
produce a wrong payload; reading back what was actually captured avoids that entirely.

#### Client reload flow

A frontend that wants to survive a page reload without losing its session can use `GET /sessions/:sessionId` as a
lightweight restore step:

1. On first load, `POST /sessions` and keep the returned `sessionId` (e.g. in `localStorage`).
2. On every reload, call `GET /sessions/:sessionId` with the stored id.
3. If it responds `200`, use the returned state (bet/credits/screen/win) to resume where the client left off.
4. If it responds `404` — the session's state is gone (process restarted with the in-memory default, or the
 sessionId was never valid) — discard the stored id and fall back to step 1 (`POST /sessions` again).

### Public vs. internal/debug responses

**POKIE is not an RGS.** There is no compliance-grade audit trail, no operator/regulator reporting, and no wallet
custody guarantee anywhere in this framework — see the top of this section. What `pokie serve` *does* provide,
is an explicit split between what a response sends by default (public, client-safe data) and what
it can optionally include for local development/debugging (internal data — never sent unless a request asks for
it).

Every `GET`/`POST` response above (`POST /sessions`, `POST /sessions/:sessionId/spin`, `GET /sessions/:sessionId`) is
public-only by default — exactly the shapes documented above, unchanged. Adding `?debug=1` (or `?debug=true`) to any
of the three adds one extra field, `internal`, never present otherwise. The match is exact and strict: `?debug=0`,
`?debug=false`, `?debug=` (empty), any other value, an unrelated query parameter (e.g. `?seed=demo`), or no query
string at all leave the response public-only — there is no fuzzy/truthy parsing, only the two literal strings
`"1"`/`"true"` turn it on, and all three endpoints check it the exact same way.

```ts
{
 //...the same public response documented above...
 internal?: {
 stateAfter: PokieSessionState; // the session's raw, persisted state (see below)
 stateBefore?: PokieSessionState; // only present on a spin response — the state right before it
 debugData?: Record<string, unknown>; // see below — only present if the serializer provides it
 requestId?: string; // only present on a spin response made with a requestId
 sessionVersion?: number; // see "Optimistic locking" below — only present when the
 // configured SessionRepository supports it
 };
}
```

`stateAfter`/`stateBefore` are the actual `PokieSessionState` objects `SessionRepository` persists (see
[Session storage & wallet](#session-storage--wallet) below) — `context`, `bet`, `win`, `screen`, `featureState`,
`initialPayload`/`roundPayload`, unfiltered. This is meaningfully more than the public response ever exposes: e.g.
`context` (the seed a session was created with) is never part of a public response at all.

`debugData` is populated only when the loaded game's serializer (`PokieGame.getSessionSerializer()`) implements the
optional debug hooks on `GameSessionSerializing`:

```ts
export interface GameSessionSerializing {
 getInitialData(session): GameInitialNetworkData;
 getRoundData(session): GameRoundNetworkData;
 // Optional — implement to expose internal/debug-only data (RNG info, reel stops, evaluator
 // traces, anything else worth inspecting locally) without ever putting it in the public response.
 getInitialDebugData?(session): Record<string, unknown>;
 getRoundDebugData?(session): Record<string, unknown>;
}
```

A serializer that implements neither hook (every built-in serializer — `GameSessionSerializer`,
`VideoSlotSessionSerializer`, `VideoSlotWithFreeGamesSessionSerializer`, `CascadeSessionSerializer` — is unchanged
by this feature and implements neither) simply has no `debugData` — `internal.stateAfter`/`stateBefore` are still
present under `?debug=1`, but there's nothing else to add. A game package with no serializer at all (the legacy
fallback) behaves the same way. Implementing the hooks is entirely additive and optional, same pattern as
`ConvertableToSessionState`/`BuildableFromSessionState`/`StakeAmountDetermining` elsewhere in this server — see
[Network Serialization](https://github.com/sta-ger/pokie-core/blob/develop/docs/serialization.md#internaldebug-data-getinitialdebugdatagetrounddebugdata) for the full
interface and an example.

`GET /sessions/:sessionId` merges `initialDebugPayload`/`roundDebugPayload` the same way it merges the public
`initialPayload`/`roundPayload` — round data wins on any overlapping key.

No option exists to make `internal` the *default* — every endpoint is public-only unless a specific request opts
in. `pokie client`/`pokie dev` never pass `?debug=1` themselves (see `cli/client/apiClient.ts` — every request URL
it builds is a plain `/sessions`/`/sessions/:id`/`/sessions/:id/spin`, no query string), so the browser UI
always talks to the public API exactly as before this feature existed; passing `?debug=1` by hand (e.g. via `curl`
or a browser devtools request) is how a game author inspects the internal data while developing.

This also applies to an idempotent replay (see [Idempotency and concurrency](#idempotency-and-concurrency) below):
`internal` is decided fresh, per request, from that request's own `?debug=` value — not from whatever the original
spin that produced the cached result was called with. Replaying the same `sessionId`/`requestId` with `?debug=1`
returns the same already-committed outcome (state, win, credits — nothing spins again) *plus* `internal` describing
that original spin; replaying it without `?debug=1` returns the exact same public body whether or not the original
call happened to include `?debug=1`.

### Session storage & wallet

`PokieDevServer` never keeps game state only in a live session object — every `POST /sessions` and
`POST.../spin` writes a serializable `PokieSessionState` (`{context?, bet, win, screen?, featureState?,
initialPayload?, roundPayload?}`, no credits) through a `SessionRepository`:

```ts
export interface SessionRepository {
 save(sessionId: string, state: PokieSessionState): Promise<void>;
 load(sessionId: string): Promise<PokieSessionState | undefined>;
}
```

- `InMemorySessionRepository` — the default, a `Map` for the lifetime of the process (same behavior as before
 storage became replaceable).
- `FileSessionRepository` — one JSON file per session under a directory you choose, so state survives a
 `pokie serve` restart. A missing or corrupted file is treated as an unknown session (`404`), not a crash. Session
 ids are hashed into filenames, so an untrusted `sessionId` can't be used for path traversal.

Both also implement an additive optimistic-locking API, `VersionedSessionRepository` — see
[Optimistic locking (session versioning)](#optimistic-locking-session-versioning) below.

`featureState` is where a game's own internal state beyond bet/win/screen lives — e.g. an in-progress free-games
round. It's populated through an optional, feature-detected pair of interfaces a `GameSessionHandling`
implementation can implement:

```ts
export interface ConvertableToSessionState<T = unknown> {
 toSessionState(): T;
}

export interface BuildableFromSessionState<T = unknown> {
 fromSessionState(value: T): this;
}
```

`VideoSlotWithFreeGamesSession` implements both (its free-games num/sum/bank). A game that implements neither gets
a **snapshot-only fallback**: `PokieDevServer` still restores bet/win/screen after a restart, it just can't put a
reconstructed session back into whatever mid-feature state it was in — the same caveat plain `VideoSlotSession`
and any other game without this interface already had. Implementing it is entirely optional and additive; existing
games and the standalone `VideoSlotSession` behave exactly as before whether or not they implement it.

`initialPayload`/`roundPayload` are the `getSessionSerializer()` counterparts — present only for a game
implementing it. `initialPayload` holds `getInitialData(session)`'s output, captured exactly once, at session
creation; it's never recomputed on a spin, since a session's own descriptive data (paytable, availableSymbols,...) doesn't change between rounds. `roundPayload` holds `getRoundData(session)`'s output, captured fresh after
every spin and replaced each time — it's the actual outcome of the most recent round, not accumulated across
spins. `GET /sessions/:sessionId` reads both straight back out of storage and merges them (see that endpoint's
own note above) rather than re-serializing a reconstructed session, which would silently produce a wrong payload
(see the note there for why).

Credits are handled separately through a `WalletPort`, and are **deliberately not part of `PokieSessionState`** —
a restart always resets balances even when a `FileSessionRepository` keeps the game state:

```ts
export interface WalletPort {
 getBalance(sessionId: string): Promise<number>;
 setBalance(sessionId: string, balance: number): Promise<void>;
}
```

This is the original interface, unchanged — a plain read/full-overwrite pair. Anything implementing it, including
your own pre-existing custom `WalletPort`, keeps working unchanged; see
[Spin orchestration & idempotency](#spin-orchestration--idempotency) below for the additive transactional API
`SpinCommandHandler` actually settles a spin through, and how a plain `WalletPort` gets one automatically. A
custom `WalletPort` implementation can verify its own `getBalance`/`setBalance` behavior against `InMemoryWallet`'s
using the exported `walletPortContractTests` Jest suite:

```ts
import {walletPortContractTests} from "@fromstan/pokie-core";

walletPortContractTests("MyWalletPort", () => new MyWalletPort());
```

`InMemoryWallet` is the default (and only built-in) implementation, and `PokieDevServer` treats it differently
depending on whether you configured one:

- **No `wallet` option passed** — `PokieDevServer` uses its own default `InMemoryWallet`, and seeds each new
 session's balance from that session's own `getCreditsAmount()` at creation time. This preserves `pokie serve`'s
 original out-of-box behavior: the balance you see is whatever the loaded game package's own config already
 defaults to.
- **`wallet` passed explicitly** — that `WalletPort` (an `InMemoryWallet(initialBalance)` or your own
 implementation) becomes the sole source of a new session's starting balance instead: `PokieDevServer` reads it
 via `getBalance()` for the not-yet-seen `sessionId` and applies it onto the freshly created session, rather than
 the other way around. A session's own default credits never get written back into an explicitly configured
 wallet.

Either way, a session's balance only changes from its starting value after an actual spin (`setBalance()` is
always called after `play()`).

Both are constructor options on `PokieDevServer`, additive to the existing `{host, port}` options (as is
`idempotencyRepository`, see below):

```ts
import {FileSessionRepository, InMemoryWallet, loadPokieGame, PokieDevServer} from "@fromstan/pokie-core";

const game = await loadPokieGame("./sample-slot");
const server = new PokieDevServer(game, {
 host: "127.0.0.1",
 port: 4000,
 sessionRepository: new FileSessionRepository("./sessions"),
 wallet: new InMemoryWallet(1000),
});
```

A live `GameSessionHandling` object is still needed to actually run `play()` — this is kept in a process-local
cache owned by `SpinCommandHandler` (see below), separate from `SessionRepository`. `PokieDevServer` primes it
only **after** the freshly created session record commits, and binds that object to the committed version. A cache
entry is never run against a later version written by another handler: a `durably-restorable` record is rebuilt via
`game.createSession(state.context)` plus its complete `toSessionState()`/`fromSessionState()` payload; a `live-only`
record is blocked explicitly rather than silently restarting its RNG, finite-round progress, or feature stream.

`executionState` is stamped on every new capture. Games which implement both state-conversion methods are
`durably-restorable`; games without that round trip are `live-only` and can continue only while their version-bound
live object remains in this process. Records written before this marker retain the historical best-effort
reconstruction behavior for compatibility, so migrations should save a new session before relying on restart
continuation.

The spin command is applied to the same executable object that will play. Before `play()`, the handler temporarily
projects wallet credits, optional `bet`, and optional `mode` onto that object, evaluates `canPlayNextGame()`, and
rolls all three setters back if the command is rejected or a later setter fails. Session implementations exposed to
this API must make these ordinary setters reversible; if rollback itself fails, the handler evicts the object and
reports the command as blocked rather than persisting or reusing uncertain state. This makes a zero-stake free
continuation valid at zero balance while still preventing a rejected bet/mode request from poisoning the next
omitted-bet spin.

### Optimistic locking (session versioning)

`SessionRepository` itself stays the plain, unversioned two-method interface documented above — nothing
about it changed. Both built-in implementations, `InMemorySessionRepository` and
`FileSessionRepository`, additionally implement a second, additive interface:

```ts
export interface VersionedSessionRepository extends SessionRepository {
 loadVersioned(sessionId: string): Promise<{state: PokieSessionState; version: number} | undefined>;
 saveVersioned(sessionId: string, state: PokieSessionState, expectedVersion: number): Promise<number>;
}
```

Every `save()` (through either method) bumps a per-`sessionId` version counter, starting at 1 on the
first save. `saveVersioned()` only writes when `expectedVersion` still matches the repository's current
version, returning the new version on success; otherwise it rejects with a `SessionVersionConflictError`
and leaves whatever's currently stored **completely untouched** — no partial write, no silent
overwrite.

A client can observe the current version through `internal.sessionVersion` on `POST /sessions`,
`POST /sessions/:sessionId/spin`, and `GET /sessions/:sessionId` — present only under `?debug=1`/
`?debug=true` and only when the configured repository is versioned, same opt-in as every other
`internal` field (see [Public vs. internal/debug responses](#public-vs-internaldebug-responses)
above).

`SpinCommandHandler` feature-detects this via `isVersionedSessionRepository()`: when the configured
repository supports it, the state it loads at the start of an attempt is saved back through
`saveVersioned()` with the version it was read at, instead of the plain unconditional `save()`. A
version mismatch becomes a new `SpinCommandResult` outcome, `{status: "conflict", sessionId, reason}`
— by the time it's returned, every wallet transaction this attempt applied has already been reversed
and the live session evicted, the same compensation any other mid-flight failure gets (see
[Failure handling is best-effort compensation, not a transaction](#failure-handling-is-best-effort-compensation-not-a-transaction)
below). `PokieDevServer` maps this to `409 {"error": "..."}` on `POST /sessions/:sessionId/spin`. A
conflicted attempt is never cached under its `requestId` either — a client retry with the same
`requestId` runs for real against whatever is current, rather than replaying the failed attempt.

The version compared above is always the one `SpinCommandHandler` itself just loaded — never a
client-declared expectation. A caller that wants to assert "I expect the session to still be at version
N" and get a `409` on demand when that's stale (rather than only when a genuinely concurrent writer
raced it) passes `expectedSessionVersion` on the spin request body itself — see
[`POST /sessions/:sessionId/spin`](#post-sessionssessionidspin) above — checked by
`SpinCommandHandler.handle()`'s optional third parameter before anything else runs, so a mismatch here
never even reaches `canPlayNextGame()`/`play()`/the wallet.

This mainly matters for a repository **shared across multiple `PokieDevServer` instances or
processes** — e.g. two servers pointed at the same `FileSessionRepository` directory. Within a single
instance, every command for a given `sessionId` is already serialized through `SpinCommandHandler`'s
own per-session queue (see [Idempotency and concurrency](#idempotency-and-concurrency) below), so its
own load-then-save can never race against itself; a conflict there would mean something outside
`SpinCommandHandler` wrote to the repository in between, which the built-in commands never do.

`FileSessionRepository` itself also serializes every `save()`/`saveVersioned()` for one `sessionId`
through its own internal, in-process queue (independent of `SpinCommandHandler`'s), so two calls made
directly against the *same* `FileSessionRepository` object — bypassing `SpinCommandHandler` entirely —
can't interleave their read-then-write either; `fs.readFile`/`fs.writeFile` are async and yield to the
event loop, so without that queue two such calls could both read the same version and both write,
silently corrupting one write with the other. That queue is purely in-memory, though, so it only
protects calls made through *that one instance*. It does nothing for two *separate*
`FileSessionRepository` instances/processes sharing the same directory: `saveVersioned()` re-reads the
file immediately before writing, which narrows that cross-process race, but doesn't close it — there's
no OS-level file lock, so two processes reading the same expected version at nearly the same instant
can still both pass the check before either writes, and the loser's write is silently lost. A
deployment needing a hard guarantee across processes must provide real file locking or a transactional
store itself, the same tradeoff as the wallet/idempotency durability discussion below.

A plain, pre-existing custom `SessionRepository` (only `save()`/`load()`) keeps working exactly as
before — no conflict detection, no `sessionVersion`, no `409`s — since it never implemented
`VersionedSessionRepository` to begin with; implementing that interface is entirely additive and
opt-in, same pattern as `TransactionalWalletPort`/`isTransactionalWalletPort()` for the wallet.

### Spin orchestration & idempotency

`POST /sessions/:sessionId/spin` is implemented by `SpinCommandHandler`, a reusable, transport-agnostic class
(`SpinCommandResult` has no HTTP status codes) that owns the whole spin: replay an idempotent retry, load/
reconstruct the session, check on `canPlayNextGame()`, run `play()`, settle the wallet, and persist the new state:

```ts
export interface SpinCommandHandling {
 primeSession(sessionId: string, session: GameSessionHandling, committedVersion?: number): void;
 handle(sessionId: string, requestId?: string, expectedVersion?: number, bet?: number, mode?: string): Promise<SpinCommandResult>;
}
```

For a `VersionedSessionRepository`, `committedVersion` is required in practice: save the newly-created
session first, then pass the version of that committed record. The TypeScript parameter remains optional
only for unversioned-repository source compatibility; a two-argument caller does not establish a safe
version link and its primed live object will not be used against a versioned record. This is an explicit
migration boundary, preventing stale live RNG/feature state from executing after another writer commits.

#### Transactional wallet settlement

`SpinCommandHandler` never calls `WalletPort.setBalance()` directly to settle a spin. It settles through a
separate, additive interface:

```ts
export interface TransactionalWalletPort extends WalletPort {
 debit(sessionId: string, transactionId: string, amount: number): Promise<number>;
 credit(sessionId: string, transactionId: string, amount: number): Promise<number>;
 reverse(sessionId: string, transactionId: string): Promise<number>;
}
```

`debit`/`credit` take a caller-chosen `transactionId` and should be idempotent per `(sessionId, transactionId)` —
repeating one that's still in effect must not mutate the balance again. `reverse` compensates the *specific*
transaction recorded under `transactionId` (crediting back a debit, debiting back a credit) instead of asking the
caller to separately track and pass an amount to undo, and must itself be idempotent (reversing twice is a
no-op) — and once reversed, that same `transactionId` stops counting as "already applied": a later call reusing
it (e.g. a retried command after its first attempt was compensated) is applied for real again rather than
silently treated as a no-op replay of the transaction that no longer has any effect. `InMemoryWallet` implements
this natively. A caller-supplied plain `WalletPort` (including your own pre-existing custom implementation,
predating this interface entirely) is transparently wrapped by `PokieDevServer` in a `TransactionalWalletAdapter`,
which keeps its own in-memory transaction ledger on top of `getBalance`/`setBalance` to provide the same
behavior — nothing about an existing custom `WalletPort` needs to change. `isTransactionalWalletPort()` is the
feature-detection `PokieDevServer` uses to skip wrapping a wallet that's already transactional. A custom
`TransactionalWalletPort` (or a plain `WalletPort` you want to check through the connector) can be verified with:

```ts
import {transactionalWalletPortContractTests, TransactionalWalletAdapter} from "@fromstan/pokie-core";

transactionalWalletPortContractTests("MyWalletPort (adapted)", () => new TransactionalWalletAdapter(new MyWalletPort()));
```

For each spin, the stake is debited **before** `play()` and the win is credited **after**, as two separate
transactions. Each gets its own id, `{roundId}:{attemptId}:debit` / `:credit` — `roundId` is the spin's
`requestId` (or a generated id when none was given), tying a transaction back to the logical command for
traceability; `attemptId` is freshly generated every time `SpinCommandHandler` actually executes a spin, so a
retried command that follows a reversed prior attempt always gets brand-new transaction ids rather than reusing
the reversed ones — the logical request id and the per-attempt transaction ids are deliberately different things:

- **Stake**: `session.getBet()`, unless the session implements the optional `StakeAmountDetermining` interface
 below, in which case `getStakeAmount()` decides instead. The wallet balance itself is never used to infer "this
 must be a free spin" — a session's `canPlayNextGame()` can legitimately return `true` at any balance for reasons
 that have nothing to do with a free round, so balance alone isn't a safe signal either way.
- **Win**: whatever reconciles the wallet to the session's own final credits after `play()` — i.e.
 `balanceBeforePlay - stakeDebited + winCredited` always equals `session.getCreditsAmount()` post-`play()`. This
 is what keeps the numbers correct even when a session's own accounting doesn't match a naive bet/win split
 (e.g. a free-games round that banks several spins' wins and only pays them out once the round finishes):
 whatever the session's own credits moved by, beyond the stake actually charged, is exactly what gets credited.

```ts
export interface StakeAmountDetermining {
 getStakeAmount(): number;
}
```

Optional and feature-detected, same pattern as `ConvertableToSessionState`/`BuildableFromSessionState`. A session
implementing it is asked what its *next* `play()` will actually charge — `VideoSlotWithFreeGamesSession`
implements it, returning `0` while an unfinished free-games round is in progress (the same condition its own
`canPlayNextGame()` uses to let a spin through regardless of balance) and `getBet()` otherwise, so a free spin
debits zero **at any wallet balance**, not just a low one. A session that doesn't implement this interface is
simply assumed to always charge its full `getBet()`.

#### Failure handling is best-effort compensation, not a transaction

If anything fails after entering the mutating phase — a wallet call, persisting the new session state, or
persisting the idempotency result — `SpinCommandHandler` *attempts* to undo whatever it already did for that
attempt: every wallet transaction already applied is individually reversed by its own `transactionId`, any
already-persisted session state is restored to what it was before the attempt, and the live session is evicted
from the handler's cache. When every one of those compensating steps succeeds, a retry finds either the complete
result of a prior successful attempt or a clean pre-attempt state to spin fresh against.

That's **best-effort, process-local compensation** — not a cross-store database transaction, and not a strict
guarantee. Two concrete ways it can fall short:

- **Process crash.** If the process dies (or is killed) between two of the awaited calls this handler makes — e.g.
 right after debiting/crediting the wallet but before persisting the new session state, or right after
 persisting the session state but before persisting the idempotency result — no catch block ever runs, so
 nothing gets compensated. The wallet, `SessionRepository`, and `idempotencyRepository` can be left durably
 diverged (e.g. a debited wallet whose session state was never updated) until something else reconciles them.
 The built-in `InMemoryWallet` and `InMemoryIdempotencyRepository` lose everything on a crash anyway, so nothing
 survives on their side to diverge — but `FileSessionRepository` writes to disk and *does* survive a crash, so
 its persisted session state can easily end up ahead of (diverged from) an in-memory wallet/idempotency store
 that reset to nothing on restart. A real durable/persistent `WalletPort` or `IdempotencyRepository` doesn't get
 this protection for free just by being used with `SpinCommandHandler`, and pairing `FileSessionRepository` with
 the in-memory wallet/idempotency defaults is exactly this scenario, not a hypothetical one.
- **Compensation failure.** The reversal/restore calls themselves can fail (e.g. the same outage that made the
 original call fail is still ongoing). That failure is swallowed, so it doesn't replace or hide the original
 error `handle()` rejects with — but it also means the compensation silently didn't happen: the wallet and/or
 `SessionRepository` can be left reflecting a partially-applied attempt.

For local reference atomicity, select the explicit `transactionalRoundStore` composition
[documented below](#selecting-durable-reference-round-storage-from-a-library-server).
Independent repositories/wallets remain on the compensation path, even when stored in the
same database. The explicit external outbox composition provides reconciliation, not external-wallet ACID.

**`SpinReconciliationServicing`** (`reconcileOne(sessionId, requestId)`/`reconcileAll()`) is the shipped,
bounded recovery mechanism for exactly the "process crash" gap above — not a substitute for real cross-store
atomicity, but real recovery logic, not a no-op. `reconcileOne` is called inline by
`SpinCommandHandler.handleSerialized()` whenever a retried `requestId`'s own idempotency result is missing but
its operation record isn't terminal; `reconcileAll()` sweeps every currently-incomplete operation record (e.g. at
startup, against whatever a durable `SpinOperationLog` carried across a restart). Every outcome — `"no-action-needed"`,
`"already-committed"`, a safe automatic `"reversed"`/`"resumed"`, `"deferred"` (a lease is contested, or the
record is too recent to safely act on), or an honest `"manual-recovery-required"` — carries a human-readable
reason; nothing is ever inferred from a checkpoint alone when the wallet supports transaction inspection (see
`isWalletTransactionInspecting`), and no branch ever re-invokes `session.play()` for an attempt being recovered —
only already-computed data is ever replayed. This legacy reconciliation path does not provide
atomicity; the explicitly selected transactional reference store is a separate configuration.

#### Idempotency and concurrency

This section describes the legacy independently configured ports. The explicit transactional
store uses stricter payload identity and database ownership, documented below.

Idempotency is a separate, additive `IdempotencyRepository`, keyed by `(sessionId, requestId)`:

```ts
export interface IdempotencyRepository<T = unknown> {
 load(sessionId: string, requestId: string): Promise<T | undefined>;
 save(sessionId: string, requestId: string, result: T): Promise<void>;
}
```

`InMemoryIdempotencyRepository` is the default (a `Map` for the lifetime of the process, same tradeoff as
`InMemorySessionRepository`/`InMemoryWallet`), overridable via the `idempotencyRepository` constructor option.
When `POST /sessions/:sessionId/spin`'s body includes a `requestId`, `SpinCommandHandler.handle()` checks this
repository first and, on a hit, returns the stored result without touching the session, wallet, or
`SessionRepository` again. A successful spin (`status: "played"`) is the only outcome ever stored — `blocked`
(`canPlayNextGame()` false) and `not-found` made no state changes to begin with, so there's nothing to protect
against replaying; `conflict` (see [Optimistic locking](#optimistic-locking-session-versioning) above) is the
same way — its wallet transactions were already reversed before it's returned, so caching it would only make a
retry replay a failed attempt instead of trying for real against the now-current version. Omitting `requestId`
skips idempotency entirely, spinning for real every time.

Every command for a given `sessionId` — the same `requestId` retried concurrently, or two genuinely different
spins racing — is serialized through an internal per-session queue, so there's never more than one
`play()`/wallet-settlement/persist in flight for a session at once. That's also what makes a concurrently
repeated `requestId` safe without any separate "in-flight" tracking: the second call is simply queued behind the
first, and by the time its own turn runs, the first's result is already in `idempotencyRepository` for it to
find — it never spins a second time. A concurrent request for a *different* `sessionId` is unaffected and runs
independently.

### Failure modes

- Missing `<packageRoot>`, an unknown option, a non-numeric `--port`, or a missing `--host` value throw a
 `Usage: pokie serve...` error before the server starts (same as every other command).
- An invalid or unavailable `packageRoot` prints a concise recovery diagnostic: run
 `pokie validate <packageRoot>` to diagnose it, then retry. Resolver, preparation, and package-loader
 details are intentionally not exposed.
- If the port is already in use, stop the process using it or retry with `--port <number>` (or `--port 0` for an
 available port). Any other listener-start failure tells you to check the configured host and port and retry.
- Once the server is running, errors are JSON HTTP responses (`400`/`404`/`409`/`500` with `{"error": "..."}`),
 not thrown/exit codes — `pokie serve` is a long-running process, not a one-shot command. `409` is specific to
 a spin's session version going stale — see [Optimistic locking](#optimistic-locking-session-versioning) above.

The reusable server sits behind `src/server` (`PokieDevServer`, implementing `PokieDevServerHandling`) — the same
"thin CLI wrapper over a reusable class" shape as [`pokie replay`](#pokie-replay-packageroot):

```ts
import {loadPokieGame, PokieDevServer, PokieDevServerHandling} from "@fromstan/pokie-core";

const game = await loadPokieGame("./sample-slot");
const server: PokieDevServerHandling = new PokieDevServer(game, {host: "127.0.0.1", port: 4000});
const address = await server.start(); // {host, port} — port is the OS-assigned one if 0 was requested
//...
await server.stop();
```

## `pokie client <packageRoot>`

Serves the universal browser UI: create a session, save its `sessionId`, restore it
after a page reload, spin, and see credits/bet/win/screen update — plus playback for any
`MultiStageRoundSessionSerializer`-based `stages` array (e.g. a cascade round) and a generic collapsible raw-JSON
view for whatever it doesn't specifically recognize (see [Network Serialization](https://github.com/sta-ger/pokie-core/blob/develop/docs/serialization.md)).

**`pokie client` never starts an API server itself** — it's a static-file server only, expecting a separately
running `pokie serve` (default `http://127.0.0.1:3000`). Use [`pokie dev`](#pokie-dev-packageroot)
to run both together with zero configuration.

```
pokie serve./sample-slot # in one terminal
pokie client./sample-slot # in another
```

```
POKIE client UI listening on http://127.0.0.1:3100
Talking to a pokie serve API expected at http://127.0.0.1:3000 — start it separately (e.g. "pokie serve") or use "pokie dev" to run both together.
```

Options:

- `--port <number>` — port to listen on (default `3100`). Pass `0` to let the OS assign a free port.
- `--host <string>` — host/interface to bind (default `127.0.0.1`).
- `--api-host <string>` / `--api-port <number>` — where to expect the `pokie serve` API (default
 `127.0.0.1:3000`).
- `--no-open` — don't try to open a browser.

Once listening, `pokie client` best-effort opens a browser pointed at the UI it just started — the same
`open`/`start`/`xdg-open` mechanism, and the same `--no-open` escape hatch, `pokie dev` (below) uses. A two-step
`pokie serve` + `pokie client` workflow ends up at the exact same player, opened the exact same way, as
running `pokie dev` directly.

`<packageRoot>` is required — for signature symmetry with `pokie serve`/`pokie dev`, and because the scaffolded
`"client": "pokie client."` script always passes one — but it's **never loaded**: the browser UI is entirely
game-agnostic, so `pokie client` doesn't call `loadPokieGame` at all.

If the UI port is already in use, stop the process using it or retry with `--port <number>` (or `--port 0` for an
available port). Any other listener-start failure tells you to check the configured host and port and retry.

The client's own configured API address is served from the same origin at `GET /config`
(`{"apiBaseUrl": "http://host:port"}`), which is how the served page knows where to `fetch()` without any
build-time configuration — `pokie dev` (below) sets this to the API port it actually bound, so the two always
agree even when both are started with `--port 0`.

The reusable server sits behind `src/server` (`PokieClientServer`, implementing `PokieClientServerHandling`),
the same shape as `PokieDevServer`:

```ts
import {PokieClientServer, PokieClientServerHandling} from "@fromstan/pokie-core";

const server: PokieClientServerHandling = new PokieClientServer("./dist/cli/client", {
 host: "127.0.0.1",
 port: 3100,
 apiAddress: {host: "127.0.0.1", port: 3000},
});
const address = await server.start();
//...
await server.stop();
```

## `pokie dev <packageRoot>`

Runs [`pokie serve`](#pokie-serve-packageroot) and
[`pokie client`](#pokie-client-packageroot) together — as two HTTP listeners in one process, not
child processes — waits for the API's `GET /health` to actually respond, best-effort opens the default browser
pointed at the client, and cleanly stops both servers on `Ctrl+C` (`SIGINT`/`SIGTERM`).

```
pokie dev./sample-slot
```

```
POKIE dev server listening on http://127.0.0.1:3000
POKIE client UI listening on http://127.0.0.1:3100
This is a local/dev reference setup for a single game package — not a casino backend or RGS.
```

Options:

- `--port <number>` / `--host <string>` — the API server's port/host (same defaults as `pokie serve`).
- `--client-port <number>` / `--client-host <string>` — the client server's port/host (same defaults as
 `pokie client`).
- `--no-open` — don't try to open a browser.

Opening the browser is entirely best-effort: it shells out to `open` (macOS), `start` (Windows), or `xdg-open`
(everything else), and a failure there (no display, sandboxed environment, missing binary,...) is swallowed —
it never fails the command. Registering `SIGINT`/`SIGTERM` handlers to stop both servers means `pokie dev` also
calls `process.exit()` itself once both `.stop()` calls settle (successfully or not) — Node won't exit
automatically once a custom signal handler is registered.

If the package cannot be resolved, created, or loaded, `pokie dev` tells you to run
`pokie validate <packageRoot>` and retry without exposing underlying resolver or loader details. If either API or
UI listener cannot start, use the diagnostic's matching `--port` or `--client-port` recovery option; a busy port
can be freed or replaced with `0` for an available port, while another listener failure means checking the
configured host and port before retrying.

## `pokie`

Launches **POKIE Studio**: a local web app (its own HTTP server plus a small browser-based
frontend) that hosts a GUI for the commands above. The Home nav below already covers `create`/`init`/`build`/
opening a project; the Project Dashboard (see its own section) covers `inspect`/`validate`/`sim`/`report`/`replay`.
Like `pokie serve`/`pokie dev`, this is a **local/dev tool, not a casino backend or RGS** — no real-money wallet,
no authentication, and no operator/integration logic of any kind. Studio's own Play tab drives a real game
session entirely in-process (never a server, never a host/port a browser could be pointed at) — to actually
stand up an HTTP server for external clients to hit, use [`pokie serve`](#pokie-serve-packageroot)
or [`pokie dev`](#pokie-dev-packageroot) directly.

The frontend itself is a React + Mantine single-page app built with Vite (`pokie-studio/client/`); its API/
behavior is exactly what's documented below, unchanged from the sections that follow.

Several invocations launch it, resolved by `resolveCliInvocation` (`cli/resolveCliInvocation.ts`):

- `pokie` — global Home, independent of the working directory.
- `pokie .` — Project mode for the current directory.
- `pokie <projectRoot>` — Project mode for the supplied project root, as long as that path isn't itself one of the command
 names below and actually exists (a typo'd command name is never silently treated as a path — see below).

Bare Studio flags discover a project from the working directory, so `pokie --no-open` inside a project opens that
project rather than Home. This existing option-only discovery behavior is preserved; `pokie` with no arguments
always opens global Home. Help/version flags never start Studio.

"Is this a game package" is decided by the same `"pokie": {"entry":...}` field in `package.json` that
[`loadPokieGame`](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) itself reads — the discovery walk reuses that one definition instead of a
second one, and it stops there: whether the entry module actually loads stays the Project Dashboard's own
question, so a project with a broken entry still opens its dashboard and reports the error there. Nothing is
remembered between runs either — the target is always rediscovered from the current working directory, never
restored from a "last opened project".

Every other named POKIE invocation (`pokie sim...`, `pokie serve...`, etc.) is unaffected — a first
argument that matches a known command name always dispatches to that command, never to Studio.

Whichever mode the server starts in, the frontend opens directly on that mode's own screen: Project mode lands on
`#/project/overview` and Home mode on `#/home/design`. The browser can't know the mode from the URL (a hash route
is never sent to the server), so `#/` asks `GET /api/context` once at startup and redirects accordingly —
replacing the entry, so Back doesn't return to it.

```
pokie .
```

```
POKIE Studio listening on http://127.0.0.1:3200
```

While a project stays open, Studio keeps one leased runtime for its unchanged `package.json`/entry pair and reuses
it for the Overview load, validation and Play instead of creating a fresh isolated package snapshot for each tab
action. Runtime snapshots honor a dependency's simple `package.json` `files` prefixes (for example the local POKIE
checkout's `dist`/`src`/`docs`), so a source checkout does not copy `coverage`, `tests`, `cli` or other unpublished
source trees; packages using globs/negations retain the full-copy fallback. Declared-model validation runs in a
worker thread, so a multi-second check no longer blocks Play, health or other HTTP routes on the event loop. The
runtime lease is released when Studio stops or the entry changes; reopening Studio is still the way to pick up a
dependency-only rebuild.

A browser tab opens automatically (same best-effort `open`/`start`/`xdg-open` mechanism as `pokie dev`, and the
same `--no-open` escape hatch) showing the opened package's Project Dashboard. Home is task-oriented, with exactly
2 tabs — **Design Game** (`/home/design`, the default) and **Projects** (`/home/projects`).
Home offers one editable design path, including loading an existing Blueprint. Package scaffolding with
`pokie init` remains a CLI local workflow. Saving a game design opens its workspace; its
**Build/Export** section owns package builds and PAR exports.

- **Design Game** is the guided happy path: start with a recommended starter, a blank design, a generated structural template,
 or an existing Blueprint file. Configure and save the draft, then build from its workspace —
 editing the exact same DTO [`pokie build <project> --target tsPackage`](#pokie-build-project) accepts (no
 separate Studio-only blueprint schema).
 A **Form**/**JSON** toggle switches between the field-by-field editor (with add/remove/duplicate/reorder
 controls for every collection: symbols, bets, paylines, paytable rows, reel-strip symbols, symbol-weight rows,
 plus wild/scatter checkboxes and a reel-strips-vs-symbol-weights mode toggle) and a raw JSON textarea kept in
 sync with it — a Form edit always re-derives the JSON text, a syntactically valid JSON edit always re-derives
 the Form, and invalid JSON (or JSON that parses but isn't an object) leaves the last-known-good state untouched
 rather than clearing the editor; any top-level field the Form doesn't know about survives every round trip
 unchanged. Studio automatically validates the current revision with the same `GameBlueprintValidator`
 used everywhere else, without touching disk.
 **Preview exact math** in the **Draft exact math preview** section runs one complete enumeration of the current
 draft and reports exact RTP, hit frequency, volatility, max win, and outcome count without saving a project; a
 draft above the 25,000-combination preview cap gets an actionable explanation instead of a sampled number. Save
 keeps that preview visible for the saved design, but it is still a preview. The saved project's Overview
 **Exact math** card, generated with **Save exact outcome table**, writes the stored table and also exposes
 event-level probabilities (for example `A × 5` or a scatter count), not only the total-payout distribution. Exact math enumerates paid entry spins: a free-game trigger is recorded, but
 the later free-game wins are outside that paid-spin RTP, and the card labels that scope and points to Simulation
 for total RTP. Load/Save-by-path, the raw JSON view, and PAR import are tucked behind **Show advanced options (file
 and JSON tools)**. PAR Apply updates the draft; it does not publish an output. **Create game design** validates
 the current revision, saves the design and opens its workspace. Build packages and export PAR workbooks
 from that workspace’s **Build/Export**, which previews the actual destination and refuses occupied outputs.
 Saving alone does not imply runtime preparation, project validation, or an build succeeded. A **Reel Strip Modeler** mode
 (alongside Default/Reel strips/Symbol weights) edits a
 `GameBlueprint`'s per-reel [`reelStripGeneration`](#reelstripgeneration-build-time-reel-strip-generation)
 array: each reel independently toggles between **Literal** (the same per-symbol strip editor as the Reel
 strips mode) and **Generated** (that reel's own length, seed, max attempts, an exclusive counts-or-weights
 table, a locked-positions table, and its `constraints` array edited as raw JSON — there are seven constraint
 types with quite different fields, so this reuses the same JSON-editing affordance the whole-blueprint JSON
 view already has instead of one bespoke widget per type). Switching a reel between Literal/Generated, or a
 generated reel's own source between counts/weights, never discards what was already entered on the side being
 left. A generated reel's own **Length** can be set automatically to the sum of its currently active
 counts/weights (**Auto length**); its `constraints` can be started from a handful of built-in **presets**
 (still just plain `ReelStripConstraintSpec` objects appended to the same JSON array); and a reel's own draft
 can be replaced wholesale with another already-configured reel's own entry (**Copy from reel**). **Resolve
 reels** calls `POST /api/home/blueprints/reel-strip-generation-preview` (see the API section), which runs the
 exact same `resolveReelStripGeneration`/`ReelStripGenerator`/`ReelStripAnalyzer` `pokie build` itself uses —
 never a reimplementation — and shows every reel's exact resulting symbol sequence, symbol-count analysis, and
 (for a generated reel whose constraints can't be satisfied) every generation attempt's own diagnostics/
 violations, without writing anything. **Save** always writes the *authored* `reelStripGeneration` array
 (counts/weights/seed/constraints), never a resolved/created strip.
- **Projects** lists managed designs created in Studio and external projects added from the computer,
 persisted across restarts via `StudioProjectRegistrationService`, with name, path, and last-opened time.
 Missing project locations remain visible with recovery guidance. **Open** resolves it through the shared project interface:
 game packages use `loadPokieGame`, WASM uses the portable integrity-checked runtime, and legacy
 sidecar-only components retain their inspection view. **Import Project**
 previews/validates a target path before registration. A PAR workbook can open its build workspace for
 supported conversions, or import/apply its model into Design Game for editing. PAR export belongs in the
 saved workspace’s Build/Export.

None of these ever shell out to `pokie create`/`init`/`build` as a subprocess, or duplicate their logic — see
`StudioBlueprintService` (`pokie-studio/server/blueprint/StudioBlueprintService.ts`) for the Blueprint Editor and
`StudioHomeService` (`pokie-studio/server/home/StudioHomeService.ts`) for Open/recent-projects bookkeeping — both drive
the same underlying services directly.

A **Documentation** section links into this repository's docs.

Options:

- `--port <number>` / `--host <string>` — where Studio listens (default `127.0.0.1:3200`). Studio is a
 single-user, process-local session, not a multi-user service: browser writes must be same-origin and a
 loopback peer. A non-loopback bind is read-only unless an embedding host explicitly supplies Studio's
 `trustedOrigins` allowlist; the CLI does not expose that embedding-only override. Studio emits no CORS
 opt-in, and native file picker/reveal actions are available only to a loopback peer. Do not expose an
 unauthenticated Studio listener to an untrusted network.
- `--no-open` — don't try to open a browser.

### Project Dashboard

Opening or creating a project — or launching Studio directly with `pokie .`/`pokie [projectRoot]`
— switches Studio into the **Project** mode/route, identified by that project's `projectRoot`, and shows the
**Project Dashboard**.

The Dashboard has several tabs today, switched client-side with no full page reload — **Overview**, **Game
Model**, **Play**, and **Simulation** first (the primary flow, in that order), then **Replay**,
**Build/Export**, **Certification**, and **Fairness** grouped as "Advanced" in the navigation (still one click
away, just visually secondary — a tab is only offered at all once the loaded project's own resolved supported actions
support it). There is no standalone "Validate" tab any more — validation is automatic diagnostics folded into
Overview itself, run on load and re-run on demand — and no standalone Deployment/Outcome Libraries/Stake Engine
Export tabs either. Deployment and Stake Engine Export have moved to **Build/Export** cards, so their legacy deep
links redirect there with migration guidance. Outcome Libraries' retired select-existing/inspect/compare work has
no Build/Export equivalent: its legacy deep links land on **Overview**, explain that it is unavailable in Studio,
and point to the opened outcome source plus the CLI comparison commands. The old workflows themselves no longer
mount. Overview is informational diagnostics only — it surfaces validation status
alongside the rest of the project's state, with no wizard-like next-step recommendation or call to action:

- **Overview** shows the game's name/id/version, the absolute `projectRoot`, its `package.json` identity (name,
 version — the same data [`pokie inspect`](#pokie-inspect-source) prints), and its validation report
 (errors, warnings, suggestions), refreshed
 automatically and re-runnable on demand. An **Inspect** quick action re-runs the inspection (handy after
 rebuilding without restarting Studio).
- **Game design** is a read-only, resolved-project-type-aware view of the game (info, reels/rows,
 symbols, paylines, paytable, reel strips/symbol weights, available bets) via `GET /api/project/gameModel` — for
 a project with an editable source blueprint, each section also offers **Edit** straight from this view (scoped
 to one section at a time), reusing the exact same Blueprint Editor components Design Game's guided flow uses.
- **Play** is Studio's own — and only — game mode: **New session**/**Reset** create a real session directly in
 Studio's own backend (never a server, never a host/port a browser could be pointed at — to stand up an actual
 HTTP server, use [`pokie serve`](#pokie-serve-packageroot)/[`pokie dev`](#pokie-dev-packageroot)
 instead) and spin it for real, with every round rendering through the same `RoundRecordInspector` the Replay
 tab uses. Also reachable for a resolved outcome-library project, sampled through its own outcome-source draw.
- **Simulation** — see its own section below.
- **Replay** — see its own section below.
- **Build/Export** — see its own section below.
- **Certification** and **Fairness** are thin GUI wrappers over the exact same backend building blocks their CLI
 counterparts use — [`pokie certification`](#pokie-certification-build-folder-configjson) and
 [`pokie fairness`](#pokie-fairness-seed-commit-serverseedtxt---out-file---overwrite) respectively — with no
 dedicated walkthrough of their own in this file yet; see each linked CLI section (or
 [`certification-pack.md`](https://github.com/sta-ger/pokie-core/blob/develop/docs/certification-pack.md)/[`provably-fair.md`](https://github.com/sta-ger/pokie-core/blob/develop/docs/provably-fair.md))
 for the underlying workflow each tab drives through the Studio API.

Every quick action calls `GamePackageInspecting`/`PokieGamePackageValidating`/the simulation services directly (the
same services `pokie inspect`/`pokie validate`/`pokie sim` use) — Studio never spawns a CLI command as a
subprocess, and never duplicates their logic.

The Dashboard itself has four states, all handled explicitly by the frontend:

- **empty** — Studio is in Home mode; there's no project to show a dashboard for.
- **loading** — only right after Studio starts directly into Project mode (`pokie .`/`pokie [projectRoot]`); the entry
 module hasn't finished loading yet. Design Game's Build and Projects' Open both already have the game info in
 hand by the time they switch Studio into Project mode, so they go straight to **loaded**.
- **loaded** — the game's info (id/name/version) loaded successfully.
- **error** — loading the entry module failed (missing build output, a package that doesn't satisfy the
 `PokieGame` interface, a corrupt/missing `package.json`, an entry module that throws on import,...). Overview
 stays usable even here — Inspect only reads `package.json`/`build-info.json` (no entry module needed), and its
 folded-in validation diagnostics are exactly how to see the concrete reason loading failed.

#### Simulation

The **Simulation** tab runs a [`pokie sim`](#pokie-sim-packageroot)-equivalent simulation against the active
project and shows a human-readable report — without ever shelling out to `pokie sim` or reimplementing its logic.
A form asks for **plays** (required, a positive integer; one paid spin or one free-game spin; the report also shows completed paid rounds), a **seed** (prefilled with a fresh Studio seed on
each new configure session; leave it empty only for a deliberately unseeded, non-reproducible run), and **workers**
(a positive integer, default `1`), same as `pokie sim --rounds/--seed/--workers`; running it shows
**queued** → **running** (with a live plays-completed/total progress line — aggregated across every worker
when `workers > 1` — and elapsed duration) → **completed**/**failed**/**cancelled**. A **Cancel** button is
available while queued/running (asking for confirmation before it actually cancels — see below for what
cancelling actually stops when `workers > 1`), and once the job reaches a terminal state, a **Run again with
the same parameters** button re-submits the exact same rounds/seed/workers. **Change settings** returns to the
form with the reviewed report's own rounds/seed/workers, so a historical result can be re-run without guessing
or copying its seed by hand.

The report shown on completion includes at minimum: game id/version, rounds (and requested rounds, if the game
stopped itself early), seed, total bet, total payout, RTP, hit frequency, volatility/standard deviation (payout
standard deviation per round, in bet units), the RTP 95% confidence interval (normal approximation:
1.96 × standard deviation ÷ √rounds), max win, a base/free-games/custom category **breakdown** table when the
report has one (same as [`pokie sim`](#pokie-sim-packageroot)'s own breakdown — omitted entirely for a game whose
session doesn't support round categorization), and any **warnings**/**reproducibility** command the report
carries.

Only one simulation may be queued/running per project at a time — starting a second one while the first is still
active returns a `409` naming the already-active job's id, rather than silently starting a competing run.

Studio drives every simulation through the same [`ParallelSimulationRunner`](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md#parallel-simulation-workers)
`pokie sim --workers` uses — not a separate implementation of its own. For `workers === 1` (the default), that
means the same bounded-chunks-with-a-yield-between-them approach as before (progress/cancellation only take effect
between chunks, since [`AggregateSimulationRunner`](#pokie-sim-packageroot) itself is a synchronous,
uninterruptible loop with no hooks of its own); for `workers > 1`, real worker threads are spawned per
`ParallelSimulationRunner`'s own rules (see [Worker package-loading limitations](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md#worker-package-loading-limitations)
— this is why Workers is only usable against a real, on-disk project, which every open Studio project already
is), and cancelling terminates every one of them immediately rather than waiting for a chunk boundary. Either way,
a cancelled/failed job never surfaces a partial report as if it were a successful one. Stopping Studio itself
(`Ctrl+C`) cancels every still-active simulation the same way.

#### Reports

Every simulation that reaches **completed** shows up in the **Reports** tab's list — reopenable at any point during
the current Studio process, not just right after it finishes. Each row shows the simulation id, game id/version,
requested vs. actual rounds, seed, RTP, hit frequency, max win, started/completed time, duration, whether the
report has warnings, and its status; clicking one opens the full report below the list. The Simulation tab's own
"View in Reports" button jumps straight to that same detail view for the simulation that just ran, and the detail
view's own "Back to Simulation parameters" button returns to the Simulation tab with **plays**/**seed** pre-filled
from that report, ready to re-run. **Refresh** re-fetches the list without a full page reload — handy after
starting another simulation from a different tab.

The detail view offers three downloads — **Download JSON**, **Download Markdown**, **Download HTML** — plain links
to `GET /api/project/reports/:id/download?format=...` (see below); the browser's own save dialog handles the rest,
no client-side blob handling needed. Markdown/HTML are rendered with the exact same
`MarkdownSimulationReportRenderer`/`HtmlSimulationReportRenderer` [`pokie report`](#pokie-report-projectorsimulationreportjson)
uses — Studio never spawns `pokie report` as a subprocess, and never reimplements its formatting.

Only **completed** simulations ever appear in the list — a failed/cancelled job has no report to show, though it's
still saved (see below) in case its id is looked up directly. Opening a report for a simulation that hasn't
completed yet, has no report (failed/cancelled), or doesn't exist at all are all handled explicitly (see the API
section's `409`/`404` cases below) rather than crashing the detail view.

Studio keeps at most the 20 most recently completed/failed/cancelled simulations per project (oldest evicted
first) — a queued/running job is never evicted, no matter how many terminal jobs pile up around it. This is a
process-local, in-memory limit (same as the simulation jobs themselves): restarting Studio clears it.

#### Replay

The **Replay** tab (also called Replay & Debug) runs a [`pokie replay`](#pokie-replay-packageroot)-equivalent
replay against the active project — game packages reuse `loadPokieGame`/`GameSessionHandling.play()` directly (the
same primitives `ReplayRecorder` itself uses), while WASM uses its portable runtime interface. It never
shells out to `pokie replay` or reimplements either runtime's logic.

Replay has no single sequential order shared by every source — a live spin has nothing to reproduce, a pasted
a round record validates before it can (optionally) reproduce, and a fresh seed/round or simulation round has no prior
result to compare against at all — so `ReplayTab.tsx` doesn't force any of this through a `Stepper`. Instead it
renders one page: a **source choice** (a segmented control), that source's own configuration/load controls, then —
once something's loaded — a card showing what's loaded, an action bar for whatever's actually available
(reproduce/cancel/retry), and the result view, all inline with nothing gated behind a click to "continue". Export
is likewise an action, not a page: a **Download JSON** button is always visible, just disabled until the
currently-selected source has something to export. Switching the source resets every per-source selection and any
loaded/reproduced state outright, so a stale card or result from a previous source never lingers under a newly
picked one.

The source choice offers four methods:

- **Replay from seed** — a **target round number in a new replay session** (required, a positive integer) and an
 optional **seed**, same as `pokie replay --round/--seed`. Reproducing always creates a brand-new game session and
 plays it forward from round 1 through the target round — it never looks up an existing session's recorded round,
 even when the seed happens to match one that was recorded before (that's what **Played rounds**/**Saved round**
 are for). **Load** stages it as the round/seed to reproduce.
- **Saved round** — paste a replay record JSON (as produced by this same tab's own Export) into a textarea;
 **Validate & load** posts it to `POST /api/project/replays/inspect-artifact` (see below), which applies the exact
 same round/seed validation `POST /api/project/replays` itself would. A structurally invalid nested round record is
 reported back as non-fatal warnings rather than blocking outright — round/seed alone are enough to attempt a
 reproduction. Or pick one directly from a **Recent Replays** list to both load it and mark it as the "expected"
 side for comparison.
- **Played rounds** — pick a round from a shared, project-scoped recent-spins list (`GET /api/project/rounds`
 — see the API section below), optionally filtered down to one session; every real round played anywhere in
 Studio (a Play tab spin/scenario search, an Outcome Source Analysis sample draw, a Replay tab "Simulation"
 reproduction) is recorded into this one list, most-recent-first, capped at the 20 most recent, cleared on project
 switch. This is an already-recorded result, so there's nothing to reproduce — picking one loads straight into its
 own inspect view, with no Reproduce action at all.
- **Simulation** — pick a completed simulation report, then a round number within it, and **Load** stages
 that round to reproduce with the simulation's own seed.

For a loaded **Saved round** record, the loaded card first runs it through a reproducibility check
(`describeReplayReproducibility`): reproducing forward from round 1 is only a *verifiable* match of the original
result when the record's seed and game id/version provenance are known and match the currently loaded project, and
— whenever the record carries a round record at all — its `stateBefore`/`stateAfter` and a `debug.reelStops` RNG
trace are present to check a fresh reproduction against. A round record missing any of these (e.g. an import that only
kept the round-level result, or a hand-trimmed record) disables **Reproduce** with a specific reason and
remediation (add the missing field) rather than silently running an unverifiable replay.

**Reproduce** (not offered for Played rounds, which has nothing to reproduce) runs the replay as a background job,
in bounded chunks against one long-lived session — the exact same reason [Simulation](#simulation) is chunked:
replaying a large `round` in a single call would block the whole HTTP server's event loop for as long as it took.
`POST /api/project/replays` therefore returns immediately (`202`) with a **queued** job; the action bar then shows
**queued** → **running** (with a live completed-rounds/requested-round progress line and elapsed duration) →
**completed**/**failed**/**cancelled**, with the result view appearing inline the moment an active run goes
terminal. A **Cancel** button is available while queued/running (asking for confirmation first), and once
terminal, **Run again with the same parameters** re-submits the exact same round/seed. Only one replay may be
queued/running per project at a time — starting a second one while the first is still active returns a `409`
naming the already-active job's id. Cancellation, like Simulation's, can only take effect between chunks, not
mid-chunk. The session itself is created exactly once per job and reused across every chunk — never recreated, and
its RNG/game state is never reset — so the sequence of rounds actually played, and therefore the resulting
descriptor, is identical to what `ReplayRecorder`'s own uninterrupted loop would produce for the same seed/round;
only the *scheduling* differs. Studio bounds `round` to an explicit safety ceiling (`MAX_STUDIO_REPLAY_ROUND`,
100,000) — `pokie replay` itself has no such limit; this mostly bounds how long a single replay job can occupy its
project's one-active-replay-at-a-time slot.

The result view shows, for **Played rounds**: a read-only table (game, session id, this session's own round number,
request id, recorded-at timestamp, source — Play tab spin vs. an outcome-library draw vs. an Outcome Source
Analysis sample vs. a Simulation reproduction — credits, bet, win), the spin's own **screen** grid, and an
Advanced disclosure with debug data/raw before-after state/the full session JSON.
For every other method, once a round has actually been reproduced, a video-slot round's full `RoundRecordJson`
(see [Round Records](https://github.com/sta-ger/pokie-core/blob/develop/docs/round-records.md)) renders through the same `RoundRecordInspector` component every
other round-record view uses, plus — whenever an "expected" round record is loaded (a pasted/picked Saved round)
— a match/mismatch comparison banner covering **screen**, **wins**, **totalPayout**, **steps**, **featureEvents**,
**state** (the before/after transition), and **rngReelStops** (an explicit `debug.reelStops` field only) as
independent dimensions, each `match`/`mismatch`/`unavailable` (a dimension missing or malformed on either side is
`unavailable`, never silently folded into a match or a thrown error). A non-video-slot session instead shows the
plain round summary (game, round, seed, total bet/payout, timestamp, duration) and screen (or a "no screen
available" notice for a session without `getSymbolsCombination()`).

**Download JSON** downloads the result as JSON: for Played rounds, a client-built blob of the full session view; for
every other method, it links to `GET /api/project/replays/:id/download` — only available once the job is
`"completed"`; a failed/cancelled job has no descriptor to download, same as a failed/cancelled simulation having
no report.

The tab also carries a standing notice that replay reproducibility is best-effort: a deterministic game reproduces
exactly for the same seed/round, but a game whose outcome doesn't depend solely on the seed may not.

A **Recent Replays** list (shown at the bottom of the page, below the source choice/loaded card/action bar) lists
every replay job for the active project regardless of status (including a still-running one, unlike Simulation's
Reports list which only ever shows completed jobs), most-recently-started first, each with **Inspect** (fetch and
load it straight into the loaded card/result view) and **Reproduce & compare** (switch to Saved round, load it
as the "expected" side) actions. Studio keeps at most the 20 most recent *terminal* (completed/failed/cancelled)
replays per project (oldest evicted first) — a queued/running job is never evicted. This is a process-local,
in-memory limit, same as Reports: restarting Studio clears it, and a replay from one project becomes unreachable (a
`404`, indistinguishable from an unknown id) once Studio switches to a different project. Stopping Studio itself
(`Ctrl+C`) cancels every still-active replay the same way it cancels every still-active simulation.

#### Build/Export

**Build/Export** (`ExportDeployTab.tsx`) is the sole Studio build surface. The old standalone Deployment and Stake
Engine Export workspaces have moved to their corresponding cards here; Outcome Libraries' retired
select-existing/inspect/compare workspace is not a builder and has no equivalent card. Every saved builder is
grouped by kind (`ExportDeployTargets.ts`):

- **Outcome libraries** — one configurable generator for runnable designs/packages, with exact, sampled, or
 capped sampling where supported. This advanced action is optional: the Stake Engine export card plans
 compatible outcome-library reuse or generation automatically. Existing outcome libraries instead offer
 republishing through their Build output card; they do not promise reconstruction of a game model.
- **Build output** — runs the project through `pokie`'s own `BuildOutputBuilderRegistry`, the exact same
 `pokie build <project> --target <target>` conversions the CLI itself offers, including Stake Engine export
 and PAR workbook export. Current server plans determine availability; unsupported targets remain visible
 with their reasons and recovery guidance. Preview checks the actual destination before publication.
 Success identifies output type/location and offers applicable open, reveal, and registration follow-ups.
 These outputs are local outputs; building a Stake export is not remote delivery.
 File-shaped outputs keep their recognized suffix (a game design `.json`, PAR sheet `.xlsx`, or WASM module
 `.wasm`) so POKIE can reopen them later; a folder named like a file, a malformed path, or an occupied
 destination is reported inline and disables Build before anything is written.
- **Remote deployment** — a GUI over the `pokie` package's own [External Adapter SDK](https://github.com/sta-ger/pokie-core/blob/develop/docs/external-connector-sdk.md):
 `StudioDeploymentService` (`pokie-studio/server/deployment/StudioDeploymentService.ts`) never projects a `RoundRecord`,
 generates an output, or validates compatibility/output itself; every one of those steps is delegated straight
 to `ExternalExportService.deploy()`, the SDK's own single orchestrator. Studio ships no private RGS
 integration of its own — Publish is only ever offered once a project has registered a real
 `ExternalExportTarget` (see the SDK doc above); until then, this group shows only a placeholder card
 explaining that nothing deployable is registered yet. Studio only owns two things on top of the SDK: which
 real, registered target(s) are available for the active project to select as cards, and turning the card's own
 form into the SDK's input shapes. Selecting a registered
 target shows its `id`, `version`, `requirements` (`minPokieVersion`/`symbolAlphabet`/
 `requiresHomogeneousProvenance`, whichever are set), and `capabilities`; the deploy form then asks for one or
 more **modes**, each a **mode name** and a **library JSON path** (a `WeightedOutcomeLibrary` file, resolved
 relative to the active project's own root — the same "a path, never an inline blob" convention every other
 Project Dashboard feature follows; refused with `400` if it resolves outside the project root); **Add mode**
 appends another mode row for a multi-mode deployment (only accepted by a target that declares the `multiMode`
 supported action). **Check & Preview** and **Publish** are not two different pipelines — both call the exact same
 `ExternalExportService.deploy()`, against the exact same target, differing in exactly one thing: Preview
 strips the target's own `runtimeConnector` first, so the SDK's own existing "only call `runtimeConnector.deliver()`
 when the target declares one" behavior means nothing is ever written anywhere; Publish keeps it (behind a
 confirmation prompt, since it writes files). Either way, the response is rendered **stage by stage** — target
 descriptor, compatibility, round projection, output generation, output validation, target diagnostic, and
 delivery — each shown as ok/error/skipped, with every stage's own `ValidationIssue`s listed underneath it; a
 stage is "skipped" exactly when `ExternalExportService` itself never ran it (an earlier stage already
 failed), never inferred any other way by the client. **Generated files** lists every file the run produced;
 clicking one shows its own textual content (already returned as part of the run's own response — no second
 request) — so a preview's own output can be read in full *before* anything is ever published.

Outcome generation defaults to the project’s current mode (or `"base"`) and exposes advanced generation
options, coverage limits, and recovery. The retired Outcome Libraries select/compare workspace has no
Build/Export equivalent; a generated folder can be opened for inspection as its own project. Accordingly, legacy Deployment and
Stake Engine Export links (`/project/deployment`, `/project/stakeEngineExport`) redirect to Build/Export and explain
the saved card; legacy Outcome Libraries links (`/project/outcomeLibraries`) land on Overview with an explicit
unavailable explanation and CLI comparison recovery. Obsolete Validate routes land on Overview diagnostics with
the corresponding recovery guidance.

### API

Studio's frontend and JSON API share one origin/server (unlike `pokie serve`/`pokie client`'s deliberate split) —
no CORS handling is needed. Every response is a typed, plain-data DTO — no stack traces are ever sent to the
client, even for a load/validation failure.

- `GET /api/health` — `200 {"status": "ok"}`, always, once Studio is up.
- `GET /api/context` — the current mode: `{"mode": "home"}` or `{"mode": "project", "projectRoot": "..."}`.
- `GET /api/studio/diagnostics` — safe, plain diagnostic data, in either mode: `{"studioVersion", "nodeVersion",
 "mode", "projectRoot"?, "activeSimulationCount", "activeReplayCount", "recentProjectStoragePath",
 "uptimeSeconds"}`. Every field is a primitive already safe to expose — never a stack trace, an environment
 variable, a token, or a service instance; `recentProjectStoragePath` is always the literal
 `"in-memory (no persistent path)"`, since recent projects are never actually persisted to disk (see
 **Recent Projects** above).
- `GET /api/home/recent-projects` — the in-memory recent-projects list: `{projectRoot, name, openedAt,
 missing}[]`, most-recently-started first. `missing` is `true` when the project's directory/`package.json` can no
 longer be found on disk — the entry itself is never dropped just because of that (see
 `StudioHomeService.listRecentProjects()`).
- `GET /api/home/fs/browse?path=<optional>` — backs the "Browse" action on every filesystem-path input in Home
 (e.g. Import Project, the New Blueprint dialog's Load-existing option). Lists `path`'s immediate children
 (defaulting to the directory Studio itself was started in when `path` is omitted): always `200` with
 `{"status": "ok", "resolvedPath", "displayPath", "parentPath"?, "entries": [{"name", "isDirectory"}]}`
 (directories sorted before files, dotfiles hidden; `displayPath` is relative — `"./games/foo"` — when
 `resolvedPath` falls strictly inside Studio's own working directory, and Studio's own absolute
 working-directory path (never a bare `"."`) otherwise, including when `resolvedPath` *is* that root) or
 `{"status": "error", "error": "...", "resolvedPath"}` for a nonexistent/unreadable/non-directory path — never a
 4xx, same reasoning as `POST /api/home/projects/open` below.
- `POST /api/home/blueprints/validate` `{"blueprint": <any JSON value>}` — runs `GameBlueprintValidator` against
 `blueprint` as given (no file is read or written): `400 {"error": "..."}` only if `blueprint` itself is missing
 from the request body; otherwise always `200` with `{"status": "ok", "warnings": [...]}` or `{"status": "invalid",
 "errors": [...], "warnings": [...]}`.
- `POST /api/home/blueprints/load` `{"path": string}` — reads and parses `path` as a `GameBlueprint` JSON file (the
 same `loadGameBlueprint` `pokie build` itself uses): `200 {"status": "ok", "path": "<resolved path>", "blueprint":
 <parsed value>}`, or `200 {"status": "load-error", "error": "..."}` for a missing file, invalid JSON, or a path
 that resolves inside Studio's own internal asset directory. `400 {"error": "..."}` only for a missing/malformed
 `path`.
- `POST /api/home/blueprints/save` `{"path": string, "blueprint": <any JSON value>, "overwrite"?: boolean}` — writes
 `blueprint` to `path` as formatted JSON (known `GameBlueprint` fields in a fixed order, any unrecognized top-level
 fields preserved and appended after them, 4-space indent, trailing newline — deterministic: re-saving unchanged
 content produces byte-identical output). If `path` already exists and `overwrite` isn't `true`, nothing is written
 and the response is `409 {"status": "conflict", "path": "...", "error": "..."}` — resend with `"overwrite": true`
 to replace it. `201 {"status": "ok", "path": "..."}` on a successful write; `200 {"status": "error", "error":
 "..."}` for an fs failure or a path resolving inside Studio's own internal directory (safe message, never a stack
 trace). `400 {"error": "..."}` only for a missing `path`/`blueprint`, or a non-boolean `overwrite`.
- `POST /api/home/blueprints/reel-strip-generation-preview` `{"blueprint": <any JSON value>}` — same request shape
 and shape-validation as `/validate` (`400 {"error": "..."}` only if `blueprint` itself is missing); resolves
 `blueprint.reelStripGeneration` (if present) via the real `resolveReelStripGeneration`/`ReelStripGenerator` and
 analyzes every reel's resulting strip via `ReelStripAnalyzer` — never writes anything. Always `200 {"status": "ok",
 "errors": [...], "warnings": [...], "reels": [...]}`: `errors`/`warnings` are the same `GameBlueprintValidator`
 issues `/validate` would report, but never block `reels` — a blueprint-level problem unrelated to
 reelStripGeneration itself (a broken paytable, an invalid `availableBets`,...) never hides every other,
 resolvable reel's result. `reels` is empty when the blueprint has no `reelStripGeneration` at all; a
 reelStripGeneration entry that isn't even a well-formed object (a hand-edited JSON blueprint) is simply left out
 of `reels` rather than failing the request. Each remaining entry is either `{"reelIndex", "type": "literal",
 "strip", "analysis"}` or, for a `"generated"` reel, `{"reelIndex", "type": "generated", "seed", "success",
 "attemptsUsed", "diagnostics", "strip"?, "analysis"?}` — `strip`/`analysis` present if and only if `success` is
 `true`; a failed reel's `diagnostics` carries every attempt made (not just the last one) with that attempt's own
 violations, the same information a `pokie build` failure would print, without failing the request as a whole
 (every other reel's result is still returned).
- `POST /api/home/blueprints/build-preview` `{"blueprint": <any JSON value>, "outDir"?: string, "sourcePath"?:
 string}` — validates the blueprint and previews what a build would generate, without writing anything: `200
 {"status": "invalid", "errors": [...], "warnings": [...]}` or `200 {"status": "ok", "warnings": [...],
 "info", "reels", "rows", "symbolsCount", "blueprintHash", "expectedFiles"}`, same reasoning as
 `GET /api/project/validate`.
- `POST /api/home/blueprints/build` — same request shape as the preview; on top of `invalid`, generates the package
 via the exact same `tsPackage` `BuildOutputBuilderRegistry` conversion `pokie build <project> --target tsPackage`
 runs, including its missing-or-empty-directory check
 (an `outDir` resolving inside Studio's own internal directory is also refused, the same way as `save` above):
 `200 {"status": "error", "error": "..."}` or `201 {"status": "ok", "projectRoot", "info", "createdFiles",
 "buildInfo", "warnings"}` on success — the built project is also recorded as a recent project, so its
 **Open in Studio** button (`POST /api/home/projects/open` below) works exactly like every other Home flow's.
- `POST /api/home/projects/open` `{"projectRoot": string}` — resolves `projectRoot` through the shared project
 interface and switches Studio to Project mode on success (`200 {"context": {...}, "info": {...}}`): game
 packages load with `loadPokieGame`, WASM opens through the portable integrity-checked runtime, and
 legacy sidecar-only components remain inspectable. `400 {"error": "..."}` reports an invalid project. This is
 the one explicit Home → Project Studio context
 transition — it mutates the same running server's state in place, never starting a new HTTP server or Studio
 process (see `StudioServer.handleHomeOpenProject`).
- `POST /api/projects/close` — switches back to Home mode.
- `GET /api/project/context` — the Project Dashboard's own read model, always one of the four states above:
 `{"status": "empty"}` / `{"status": "loading", "projectRoot": "..."}` /
 `{"status": "loaded", "projectRoot": "...", "game": {"id": "...", "name": "...", "version": "..."}}` /
 `{"status": "error", "projectRoot": "...", "error": "..."}`.
- `GET /api/project/inspect` — the active project's `GamePackageInspectionReport` (same shape as
 [`pokie inspect`](#pokie-inspect-source)'s JSON), or `409 {"error": "No active project."}` in Home mode.
- `GET /api/project/validate` — the active project's Studio validation response (the package variant is a
 `PokieGamePackageValidationReport`; the CLI adds its own schemaVersion 1 wrapper documented at
 [`pokie validate`](#pokie-validate-project)), or `409 {"error": "No active project."}` in Home mode.
- `POST /api/project/simulations` `{"rounds": number, "seed"?: string, "workers"?: number}` — starts a simulation
 for the active project and returns immediately (`202`) with the new job in `"queued"` status; the simulation
 itself runs in the background, never blocking this request. `workers` defaults to `1` when omitted. `400
 {"error": "..."}` for an invalid `rounds` (missing, not an integer, less than 1, or above the safe Studio
 ceiling of 10,000,000 — see `MAX_STUDIO_SIMULATION_ROUNDS`), an invalid `seed` (present but empty/not a string),
 or an invalid `workers` (present but not an integer between 1 and `MAX_SIMULATION_WORKERS`, currently 32); `409
 {"error": "No active project."}` in Home mode; `409 {"error": "...", "activeJobId": "..."}` if a simulation is
 already queued/running for this project — a retried/duplicated request can never spawn a competing job or
 corrupt the one already in flight.
- `GET /api/project/simulations/:id` — that job's current state:
 `{id, status, rounds, seed?, workers, startedAt, roundsCompleted, durationMs, report?, statistics?, error?}` — `status` is
 `"queued"`/`"running"`/`"completed"`/`"failed"`/`"cancelled"`; `report` (a full `SimulationReport`, see
 [`pokie sim`](#pokie-sim-packageroot)) and `statistics` (the extra volatility/standard-deviation/confidence-
 interval fields `SimulationAccumulator` computes but `SimulationReport` itself doesn't carry) are only present
 once `status` is `"completed"`; `error` (a safe message, never a stack trace) only once `status` is `"failed"`.
 `404 {"error": "..."}` for an unknown id.
- `DELETE /api/project/simulations/:id` — requests cancellation of a queued/running job (returns its current
 view — the record only actually flips to `"cancelled"` once that's noticed, on the next `GET`/poll: at the next
 chunk boundary for `workers === 1`, or as soon as its worker threads are terminated for `workers > 1`);
 idempotent on an already-terminal job (just returns it unchanged, not an error). `404 {"error": "..."}` for an
 unknown id.
- `GET /api/project/reports` — the active project's completed simulations, most-recently-completed first:
 `{id, status: "completed", game: {id, version}, requestedRounds, actualRounds, seed?, workers, rtp, hitFrequency,
 maxWin, startedAt, completedAt, durationMs, hasWarnings}[]`. A failed/cancelled job never appears here (it has no report
 to summarize). `409 {"error": "No active project."}` in Home mode.
- `GET /api/project/reports/:id` — that simulation's full `SimulationReport` (same shape as
 [`pokie sim`](#pokie-sim-packageroot)'s own JSON). `404 {"error": "..."}` for an unknown id **or** one that
 belongs to a different project (deliberately indistinguishable from "unknown" — this can never be used to probe
 whether some other project has a simulation with a given id). `409 {"error": "..."}` if the simulation hasn't
 completed yet (still queued/running) or completed without a report (failed/cancelled) — the message names which.
- `GET /api/project/reports/:id/download?format=json|markdown|html` — the same report as a downloadable file:
 correct `Content-Type` per format (`application/json`, `text/markdown`, `text/html`, each `charset=utf-8`) and
 `Content-Disposition: attachment; filename="..."` with a filename built from the game id/version and simulation
 id (sanitized — any character outside `[a-zA-Z0-9._-]` is replaced, so this is safe regardless of what a game's
 id/version happen to contain). `400 {"error": "..."}` for a missing/invalid `format`; the same `404`/`409` cases
 as the JSON endpoint above otherwise.
- `POST /api/project/replays` `{"round": number, "seed"?: string}` — starts a replay for the active project and
 returns immediately (`202`) with the new job in `"queued"` status; the replay itself runs in the background,
 never blocking this request. `400 {"error": "..."}` for an invalid `round` (missing, not an integer, less than 1,
 or above the safe Studio ceiling of 100,000 — see `MAX_STUDIO_REPLAY_ROUND`) or an invalid `seed` (present but
 empty/not a string); `409 {"error": "No active project."}` in Home mode; `409 {"error": "...", "activeJobId":
 "..."}` if a replay is already queued/running for this project — a retried/duplicated request can never spawn a
 competing job or corrupt the one already in flight.
- `GET /api/project/replays/:id` — that job's current state: `{id, status, round, seed?, startedAt,
 completedRounds, durationMs, game?, descriptor?, error?}` — `status` is
 `"queued"`/`"running"`/`"completed"`/`"failed"`/`"cancelled"`; `game` (id/name/version) is known as soon as the
 package has loaded, before the round-playing loop even starts; `descriptor` (a `ReplayDescriptor`, same base
 shape as [`pokie replay`](#pokie-replay-packageroot)'s own JSON — including `screen: null` for a session without
 `getSymbolsCombination()` — but with three fields Studio's own execution path additionally populates that
 `pokie replay` never does: an optional `artifact` (the full `RoundRecordJson` for the target round, only for a
 video-slot session — `getSymbolsCombination()` + `getWinEvaluationResult()`), and optional `stateBefore`/
 `stateAfter` (serialized session state immediately before/after the target round's `play()`, via the same
 session-serialization mechanism `pokie serve`'s own internal/debug response uses — absent when the game/session
 doesn't support it or capture failed, never a replay failure by itself)) is only present once `status` is
 `"completed"`; `error` (a safe message, never a stack trace) only once `status` is `"failed"`. `404 {"error":
 "..."}` for an unknown id **or** one that belongs to a different project (deliberately indistinguishable from
 "unknown", same reasoning as Reports' detail endpoint above); `409 {"error": "No active project."}` in Home mode.
- `DELETE /api/project/replays/:id` — requests cancellation of a queued/running replay (returns its current view —
 the record only actually flips to `"cancelled"` once the chunk loop notices, on the next `GET`/poll); idempotent
 on an already-terminal job (just returns it unchanged, not an error). `404 {"error": "..."}` for an unknown id or
 one belonging to a different project.
- `GET /api/project/replays` — the active project's most recent replay jobs regardless of status, most-recently-
 started first: `{id, status, game?, round, seed?, completedRounds, totalBet?, totalWin?, startedAt, completedAt?,
 durationMs, error?}[]` (no `screen` — fetch the detail endpoint for that). `409 {"error": "No active project."}`
 in Home mode.
- `GET /api/project/replays/:id/download` — the completed job's `ReplayDescriptor` as a downloadable JSON file:
 `Content-Type: application/json; charset=utf-8` and `Content-Disposition: attachment; filename="..."` with a
 filename built from the game id/version and replay id (sanitized the same way as Reports' download filenames).
 `404 {"error": "..."}` for an unknown id or one belonging to a different project; `409 {"error": "..."}` if the
 replay hasn't completed yet (still queued/running) or completed without a descriptor (failed/cancelled) — the
 message names which.
- `POST /api/project/replays/inspect-artifact` `{"round": number, "seed"?: string, "artifact"?: unknown}` — the
 Replay tab's own "Saved round" Find/Load steps validating a pasted round record JSON before attempting a
 reproduction: applies the exact same `round`/`seed` validation `POST /api/project/replays` itself applies (so
 this can never accept something the real replay start would then reject), and, only if `artifact` is present,
 runs it through `RoundRecordValidator`. `200 {"round": number, "seed"?: string, "artifactWarnings": string[]}`
 — a structurally invalid `artifact` is reported back as non-fatal `artifactWarnings`, never a failure by itself,
 since `round`/`seed` alone are enough to attempt a reproduction. `400 {"error": "..."}` for an invalid
 `round`/`seed`; `409 {"error": "No active project."}` in Home mode.
- `GET /api/project/rounds` — the active project's shared, cross-tab recent-spins list (see
 [Played rounds](#replay) above), most-recent-first: `StudioRuntimeSessionView[]`, each including `studioRound`
 (session-local round index), `studioRequestId` (when the author supplied one), `studioRecordedAt`,
 `studioSource` (which tab/route produced it — `"play"`, `"play-outcome-source"`, `"outcome-source-sample"`, or
 `"simulation-sample"`). Always `200`, possibly an empty array (nothing played yet, or the project was since
 switched) — never an error for "nothing to show". `409 {"error": "No active project."}` in Home mode.
- `GET /api/project/deployment/targets` — every registered [External Adapter SDK](https://github.com/sta-ger/pokie-core/blob/develop/docs/external-connector-sdk.md)
 target's `{id, version, requirements, capabilities}` (empty until a project registers a real
 `ExternalExportTarget` — see Build/Export's own "Remote deployment" card above). `409 {"error": "No
 active project."}` in Home mode.
- `POST /api/project/deployment/runs` `{"targetId": string, "modes"?: [{"modeName": string, "librarySelector":
 {"kind": "json" | "folder" | "stakeengine",...}}], "publish"?: boolean}` — runs
 `ExternalExportService.deploy()` (the SDK's own single orchestrator) for `targetId`. Omitting `modes` asks
 the project planner to resolve compatible registered Outcome Libraries; supplied modes use the same
 project-contained `librarySelector` interface as Studio Stake export: `json` selects a raw library file, `folder`
 selects a named mode from a Outcome library folder, and `stakeengine` selects a named mode from a Stake
 Engine export. `publish` defaults to `false` — a side-effect-free preview, since the target's own
 `runtimeConnector` is stripped before `deploy()` is called; `true` keeps it, so a successful run actually
 publishes. `400 {"error": "..."}` for a structurally malformed request (`targetId`, an explicitly supplied
 empty `modes` list, duplicate/missing mode names, malformed `librarySelector`, or non-boolean `publish`). The
 service then reports selector containment, mode/provenance, source-read, compatibility and target failures in
 the returned run view, with the matching repair/rebuild/reselect recovery. `404 {"error": "Unknown deployment
 target \"...\"."}` for an unknown `targetId`. Otherwise always `200` with the SDK's own
 `ExternalExportResult`, mirrored field-for-field (every generated file's `content` decoded to a plain
 string) — a domain-level pipeline failure (incompatible content, a failed projector, an unwritable output
 directory,...) is carried in that DTO's own stage-by-stage issue arrays, never a 4xx/5xx, the same "only a
 malformed request throws" convention every other Project Dashboard route follows. `409 {"error": "No active
 project."}` in Home mode.

## Workflow

A typical end-to-end loop, from a fresh directory to a running dev server, chaining every subcommand above:

```
pokie init sample-slot

pokie validate./sample-slot

pokie sim./sample-slot --rounds 100000 --seed before --out before.json
pokie report before.json --format markdown --out before.md

#...tweak the game's paytable/config...

pokie sim./sample-slot --rounds 100000 --seed before --out after.json
pokie diff before.json after.json

pokie replay./sample-slot --seed before --round 42 --out replay.json

pokie dev./sample-slot
```

Each step builds on the same `<packageRoot>`:

- [`validate`](#pokie-validate-project) accepts Blueprint JSON directly for structural design checks, as well as
 prepared packages and supported outputs. The runtime commands in this package walkthrough use the built package.
- [`sim --out`](#pokie-sim-packageroot) produces the JSON report that
 [`report`](#pokie-report-projectorsimulationreportjson) renders and [`diff`](#pokie-diff-leftprojectorreportjson-rightprojectorreportjson)
 compares — run `sim` twice (before/after a config change, same `--seed`) to get two reports worth diffing.
- [`replay`](#pokie-replay-packageroot) is independent of `sim`'s output files, but reproducibility across all
 three of `sim`/`diff`/`replay` depends on the same caveat: the game package must actually thread `context.seed`
 into a deterministic RNG for `--seed` to mean anything (see [Limitations](#limitations) below).
- [`dev`](#pokie-dev-packageroot) (or `serve`/`client` run separately) is normally the last,
 interactive step, not part of a scripted pipeline — it only needs the same built package and runs until
 stopped. `pokie build`/`pokie init` already scaffold `npm run start`/`server`/`client` scripts wrapping these
 three commands.

## What's next

All 22 public top-level commands this file documents (`build`/`certification`/`client`/`create`/`dev`/`diff`/
`edit`/`fairness`/`generate`/`import`/`init`/`inspect`/`optimize`/`par`/`reel`/`replay`/`report`/`run`/`sample`/
`serve`/`sim`/`validate`) are shipped today. Package-oriented workflows use the shared
[game package](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md) primitives (`loadPokieGame`, `isPokieGame`, `PokieGameContractValidationRule`);
the positional Studio Project, portable `run` command and WASM inspect/validate/sim/replay paths use the integrity-checked `@fromstan/pokie-core/wasm`
runtime instead, while roundrecord/source workflows use the resolver and `BuildOutputBuilderRegistry` interfaces appropriate
to their project types. [POKIE Studio](#pokie) already
covers most of these workflows with a real GUI, not just the CLI: designing/building a game (Home's Design Game
tab, including PAR Sheet import and reel strip generation), and, once a project is open, inspection/
validation (Overview), the Game design view, Play, Simulation, Replay, Build/Export (outcome library generation,
local build outputs, and remote deployment via the External connector SDK), Certification pack, and Fairness all have a working Studio surface. `pokie serve`/`pokie dev`/`pokie client` have no Studio GUI
counterpart — Studio's own Play tab drives a real session entirely in-process instead; use the CLI directly to
stand up an HTTP server.

The local Studio provides Play, Simulation, Replay and Build/Export surfaces. It does not execute arbitrary visitor-supplied JavaScript.

Current authored support includes free games, Lock & Spin, jackpots, bet modes, wild/screen modifiers,
bounded cascades/respins/collections and weighted bonuses through the supported editor, build, extraction,
PAR, simulation and replay paths. The [launch support register](https://github.com/sta-ger/pokie-core/blob/develop/docs/supported-mechanics.md)
names the supported compositions and output formats; arbitrary callbacks and dynamic targets remain
custom-only, and lossy extraction is blocked. Blueprint `screenGeometry` distinguishes generated, visible
and evaluated coordinates, including fractional visible windows with discrete evaluation cells;
per-reel offsets and nonidentity ragged geometry are unsupported. See [modeling interfaces](https://github.com/sta-ger/pokie-core/blob/develop/docs/math-modeling.md)
for those coordinate limits, read-only definition comparison and bounded declared-model
reachability, all-path termination and invariant analysis. These analyses do not prove arbitrary custom-code
behavior; exhausted budgets remain unknown. Simulation reports include status/component
analytics when supplied by the runtime; amount-only or custom sources cannot supply missing attribution.
Ordinary simulation reports support JSON, Markdown and HTML; certification packs separately support console
text and local selectable-text PDF as well. YAML remains unimplemented.

The optional local transactional reference connector is documented below; independent external stores remain
outside its guarantee. Compensation and reconciliation do not provide a cross-store transaction.
[Math optimization](https://github.com/sta-ger/pokie-core/blob/develop/docs/optimization.md) supports exact finite and bounded seeded same-type tuning, with explicit
source trusted source, held-out assessment and candidate-only saves on nonattainment.

## Headless runtime interface

Session API failures carry `code` alongside `error`: invalid-command (400), incompatible-state/corrupt-state/restoration-unsupported (409), storage-error/settlement-error (503), execution-error (500), not-found (404), and the existing conflict/recovery-required distinctions (409). The standalone client preserves failure codes and creates a replacement only after a true 404 or an explicit new-session request, never after corruption or an operational storage failure.

### Selecting durable reference round storage from a library server

`pokie serve` and `pokie dev` keep their existing compensation defaults and expose no
SQLite flag. Public library composition can select transactional rounds:

```ts
import {SqliteTransactionalRoundStore, PokieDevServer} from "@fromstan/pokie-core";
const store = await SqliteTransactionalRoundStore.open("./rounds.sqlite");
const server = new PokieDevServer(game, {port: 3000, transactionalRoundStore: store});
await server.start();
// POST /sessions with {"seed":"stable"} initializes state/version/reference balance together.
// POST /sessions/:id/spin with {"requestId":"stable-key","expectedSessionVersion":1,"bet":0.05}
// GET /sessions/:id reads committed state; ?debug=1 includes the committed revision.
await server.stop(); // drains accepted transactions and closes its owned store
```

The store is exclusive with independently configured wallet/session/idempotency/log,
single-instance reconciliation and pre-generated options. Outcome-source serving rejects
it explicitly. This is a local **test/reference ledger**, not an external wallet/RGS;
see [transaction ownership and runtime support](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-session.md#durable-transactional-reference-rounds).
`identity-conflict` is HTTP 409 and differs from a stale-version `conflict`. Client errors
preserve its code and original key; do not recover by creating a fresh key. Identical
committed retries return historical public/debug views even after later rounds.
Studio sends no durable caller identity and has no transactional Play guarantee.

The server has no command cancellation API. A disconnect before a complete request body
is accepted prevents command dispatch. Once dispatched, a round continues to commit or
roll back under store ownership, even when the client disconnects; response delivery
cannot reverse a commit. Calculation/storage exceptions before commit abort every local
participant. After commit, disconnect, lost response or shutdown cannot erase the saved
result; retry its original identity. Shutdown stops acceptance and waits for the store's
accepted work before connection/game-runtime release. Listen failures close the owned
store. Constructor option errors occur before ownership is accepted; callers must close
the store if construction fails. Callers should await stop before releasing game resources.

### External settlement and player retry identities

Library servers may explicitly select `externalRoundStore` with
`settlementGuarantee: "external-reconciliation"`; see
[the supported action and recovery interface](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-session.md#durable-external-wallet-reconciliation).
It is a durable local outbox with independent provider reconciliation, never cross-store
ACID. `pokie serve`, `pokie dev`, outcome-source/pre-generated routes and Studio Play retain
explicit weaker compensation/ephemeral support; no storage flags or top-level export command
are introduced.

The bundled player gives each logical round a UUID and captures its numeric bet/mode payload.
Response-loss Retry resubmits that same identity and payload, including after restoring the
same session from localStorage. An unresolved round disables fresh Spin and reconnect; Retry
keeps its identity for `recovery-required` and `identity-conflict`. A successful response
clears the saved command; explicit invalid/blocked/stale/not-found rejection permits a
new logical command. External unknown/pending inspection is not permission to charge again.
Direct API callers must likewise retain their original requestId and payload; optional
`expectedSessionVersion` remains numeric and part of strong identity.

### Replay a recorded package round

`pokie replay <compatible-project> --recording recording.json [--out verified.json]`
imports a `ReplayDescriptor` with its complete audit envelope and reproduces the
original executable inputs. It rejects contradictory descriptor/roundrecord/result
fields, unsupported versions/model/codec and mismatches. `--recording` binds the
commands/selections and cannot be combined with replacement seed, round, unit or
mode flags. The descriptor separates the original operation/session identities from
the new replay session and timing. Its `round: 1` addresses this recorded operation;
the original logical-round/request/revision identities are in the audit envelope.

`--seed`/`--round` package replay is explicitly `seed-forward`: it creates and
funds a fresh session and seeks forward, reproducing the draw sequence. It cannot
prove reproduction of a previous operation or its original credits. (Older saved
reports may still spell this status as `legacy-best-effort`.) WASM and native outcome-library replay
keep their existing profiles; package audit import requires a compatible game package.
No top-level export command is introduced.

Reference server spin debug/internal responses include saved `audit` or an
explicit unavailable reason. Public HTTP responses omit this execution details.
Local atomic stores, independent compensation ports and external-provider intents
keep their distinct durability/recovery guarantees; offline verification never
settles or reconciles an imported operation.


### Weighted whole-sequence PAR interchange

`pokie par export`, `pokie par import`, `pokie build SOURCE --target parWorkbook`,
`pokie build WORKBOOK --target blueprint` and `pokie import WORKBOOK` preserve
weighted full sequences and mixed exact/weighted reels. Supported automatic
intermediates reach TypeScript packages without flattening variants. Output locations
must be unused; import publishes the Blueprint and its conversion-details companion file.
Dry-run/JSON diagnostics use the same mappings and validation as direct library APIs.

Studio Home Design and Project Reels provide rendered variant controls, validated
inspection, explicit Apply and explicit Save. PAR Diagnose/Preview/Apply uses the
same workbook model; managed Save binds trusted evidence to workbook bytes and
imported content. Invalid, cancelled and stale edits leave authored source unchanged.
See [whole-sequence workbook interfaces](https://github.com/sta-ger/pokie-core/blob/develop/docs/reels-and-sequences.md#whole-sequence-studio-and-par-workflow)
for sheet columns, context versions and origin.

`pokie report` and Studio downloads retain configured/observed frequencies, coverage
and selection denominators. `pokie diff` explains sequence order, weight, symbol-array
and context/model changes independently of payout differences. Weighted outcome
libraries retain their supported action-directed report/diff routes; they are not reel
variants or per-symbol weights. WASM preserves `reelSequences` and eligible selection counts.


## Package extraction preview and save

Use the build route; there is no top-level `export` command:

```sh
pokie build ./custom-package --target blueprint --out ./editable.json --dry-run
pokie build ./custom-package --target blueprint --out ./editable.json
```

The default output is `blueprint.json` beside the source package. Preview prints source identity,
extraction status, every supplied exact/inferred/defaulted/unsupported field and its trusted source,
diagnostics, comparison limits and the game design/audit evidence paths. It writes no outputs.
Inferred fields are displayed only if the shared extraction result supplies them. Extraction reads
executable public descriptors; metadata inspection and opening a package do not convert it.
Partial, malformed, legacy and unsupported custom mechanics cannot be saved as complete models.

Explicit build creates an editable validated Blueprint and a version-1
`editable.json.conversion-evidence.json` companion. Both paths must be absent; directories, source
aliases and occupied companions are rejected. Preparation-to-publication source/model drift,
publication races, extraction failure and cancellation preserve competing files and remove only
operation-owned outputs. SIGINT waits for descriptor settlement and snapshot release.

Studio clients preview with `POST /api/project/build/preview` (`target: "blueprint"`, optional
`outDir`). For a package, pass its returned `preparedOperationId` and the same destination to
`POST /api/project/build/build`. Missing, cross-project, reused or destination-mismatched handles
return 409. Source or descriptor drift fails the job without publication; refresh the preview before
saving again. Poll `GET /api/project/build/build/:id` through `cancelling` until cleanup reaches a
terminal state. Failure and cancellation retain their plan/diagnostics in durable job results.

The rendered Studio cards request `deferExecution: true`: the start response reserves a queued job
without running a writer. After receiving its ID, the client sends either
`POST /api/project/build/build/:id/cancel` for saved startup cancellation, or
`POST /api/project/build/build/:id/activate` to allow execution. Activation is idempotent and
project-scoped. Cancelling an unactivated job, closing its project or shutting down Studio settles
it without publication. Destination controls stay locked until terminal cleanup. Direct build API
callers that omit `deferExecution` retain the immediate execution interface.


Declared structural fidelity and bounded seeded comparisons do not prove arbitrary TypeScript
behavioral equivalence. The extraction evidence is historical provenance; editing the saved Blueprint
does not update its original extraction hash or rewrite the source package.

Lock & Spin, fixed/session-local accumulating jackpots and executable base/ante/free-game purchase modes use the existing authoring, `validate`, `build SOURCE --target tsPackage|blueprint|parWorkbook`, `par`, `sim --mode <id|all>`, `report` and `replay` commands. Extended mechanic configuration survives package extraction and XLSX conversion. WASM supports these declared feature histories; paid-grid outcome-library/Stake targets still fail with a support diagnostic for histories they cannot preserve. There is no top-level export command. See [authored mechanics](https://github.com/sta-ger/pokie-core/blob/develop/docs/game-packages.md#authored-lock-and-spin-jackpot-and-bet-modes).

## Feature chains with limits

See [cascades, respins and collections](https://github.com/sta-ger/pokie-core/blob/develop/docs/feature-chains.md) for the declarative
interfaces, supported compositions, authoring/build/extraction/PAR workflow,
logical-round accounting, continuation and durability boundaries.

Simulation reports include **Feature analytics** in `pokie sim` text/JSON,
`pokie report` Markdown/HTML, and Studio details/downloads. Counts distinguish paid
entries, logical entries/completions, accepted subrounds and cascade evaluations.
Every status rate labels its denominator; RTP contribution uses charged stake
and payout share uses total observed win. An all-mode report keeps each mode's
analytics separate. `pokie diff` flags analytics-only changes. Unavailable source
evidence and incomplete features display explicitly. See [analytics formulas,
supported actions, bounds and worker seed policy](https://github.com/sta-ger/pokie-core/blob/develop/docs/simulation.md#feature-analytics-aggregates).

Simulation console output includes the saved report's sampling, empirical precision, payout distribution with limits, feature attribution and weighted-selection coverage diagnostics. JSON and `pokie report --format markdown|html` preserve those same populations. Native outcome-library sampling also emits an ordinary renderable simulation view while retaining its library identity and raw statistics. Older native sampled JSON is accepted explicitly; this is distinct from `pokie report <outcome-library>` static analysis. A short, zero-win or noisy run cannot establish exact or target RTP.

### Comparing mathematical definitions

```sh
pokie diff old.blueprint.json new.blueprint.json
pokie diff./old-package./new-package --comparison definition --format json
pokie diff model.xlsx model.blueprint.json --comparison definition --ci
pokie diff old.blueprint.json new.blueprint.json --format json --out new-diff.json
```

`--comparison auto` (default) selects definition comparison for two definition
projects (Blueprint, TypeScript package, PAR or WASM); report pairs retain their
statistical route, and Outcome Library/Stake pairs retain aggregate analysis.
`--comparison definition` explicitly selects the definition reader, including
invalid authored JSON that recognition cannot classify. `--comparison statistics`
selects the existing report/outcome route. A report/project or incompatible
statistics/project mix fails with an actionable diagnostic. No top-level export
command is added.

Definition JSON is the same schema-version-1 result returned by Studio's preview
API; see [math-modeling.md](https://github.com/sta-ger/pokie-core/blob/develop/docs/math-modeling.md#version-1-machine-interface). JSON
stdout contains only the result, with diagnostics and completeness inside it;
command/output failures use stderr and a nonzero exit. `--out` exclusively and
atomically publishes a **new** JSON file. Existing destinations, source aliases,
input-contained destinations (including symlink aliases), races and write failures
cannot replace inputs or a competing winner. Owned staging is removed on failure.
No history database is created.

| Result | Default `pokie diff` | Definition `--ci` |
| --- | ---: | ---: |
| Complete unchanged | 0 | 0 |
| Complete unchanged, optional advanced check inconclusive | 0 | 2 |
| Complete mathematical change (including operational order) | 0 | 1 |
| Representation/provenance/validation-only change with valid complete sources | 0 | 0 |
| Representation/provenance-only change with the same retained revision, advanced check inconclusive | 0 | 0 |
| Partial or unsupported definition | 1 | 2 |
| Invalid input / failed read / cancellation / output failure | 1 | 2 |

The human summary calls a result `representation-only` when no mathematical field changed, and
collapses provenance-only entries into a count instead of printing every authority/source line.
An identical retained revision is sufficient to keep that provenance-only result at `--ci` 0 even
when the optional advanced proof exhausted its budget; the JSON result still retains every change.
Library callers can use the exported `summarizeMathDefinitionDiff` and `mathDefinitionDiffCiExitCode`
helpers for the same classification and exit policy.

`--ci` applies only to definition comparisons; using it for statistics is an
error (2). SIGINT cancels definition acquisition and waits for owned extraction
cleanup. Existing top-level statistical diff still succeeds on differences;
the Stake aggregate comparison retains its 0/1/2 threshold interface. These defaults are
not silently changed by adding definition comparison.

Existing report/report-set results add `comparisonKind: "simulation-statistics"`;
Outcome Library, outcome-source project and Stake analysis results add
`comparisonKind: "aggregate-analysis"`. Existing fields, thresholds, availability
rules and per-mode semantics remain. Consumers should allow additive fields.
Exact aggregate round-record statistics are not sampled simulation samples and
neither kind establishes definition equality.

`pokie validate SOURCE` includes the shared advanced declared-model report in
human and JSON output. Existing `valid` is structural/interface validity. Advanced
checks retain unknown outcomes, assumptions, work/limits and witnesses. Exit 0:
structurally valid, whether the optional advanced check proved its result or
remained inconclusive; 1: structural error or advanced counterexample; 2:
`--strict` plus an inconclusive advanced result, or a structural verdict that
could not be obtained at all; 3: advanced operational failure after structural
success; 130: cancellation after structural success. `--details` expands the
advanced evidence; the default summary prints one line. `--deep` still means
outcome-library deep validation. `--out` uses a new unused path outside source
directories and never replaces an existing report or input. Write failures leave
no partial report.

Definition `diff` includes advanced validation changes. Its existing opt-in
`--ci` policy treats unresolved advanced analysis as exit 2, rather than accepting
an unchanged unknown source. The advanced-validation report lists assumptions,
connector support and the separate structural save/build gates.

See [finite same-type math optimization](https://github.com/sta-ger/pokie-core/blob/develop/docs/optimization.md) for MathTarget units, policy validation, supported tuning interfaces, locks, evidence and explicit candidate publication.


## `pokie optimize <source>`

`pokie optimize game.blueprint.json --policy targets.json --out candidate.blueprint.json`
searches the declared finite tuning domain and saves a validated candidate of the same
project type to a new or empty destination. File-shaped candidates must use the suffix their
project resolver recognizes: `.json` for a Blueprint, `.xlsx` for a PAR workbook and `.wasm` for a
WASM component. Directory-shaped candidates (`tsPackage`, `outcomeLibrary`, `stakeAdapter`) use a
directory. Omit `--out` to review evidence and the diff;
the temporary candidate is then discarded. Authored input stays separate from explicit
save/apply. `--format json` is the structured result format; human-readable progress (plan, evaluated
candidates, current stage and a rough remaining-time estimate once the first candidate has been measured) is
written to stderr by default. `--progress` switches stderr to machine-readable JSON progress records. Ctrl-C
cancels and drains owned work. For a Blueprint or PAR source with literal reels and no later-settling feature,
the first candidate enumerates the exact reel-screen population once and later paytable candidates reuse it,
so tuning several paytable values does not repeat the full screen sweep.

The policy file contains `{targets, policy}` as documented in
[optimization.md](https://github.com/sta-ger/pokie-core/blob/develop/docs/optimization.md), including units/tolerances, declared tunables,
locks, constraints, seed, positive candidate limit and exact population limit.
Opaque or tampered packages and WASM without bound source/tuning trusted source are
unsupported before executable acquisition. Format conversion remains under
`pokie build SOURCE --target TARGET`.

Exit statuses: success `0`, operational failure `1`, proven infeasible `2`, invalid
request `3`, unsupported `4`, limit exhausted `5`, cancelled `6`. Only exhaustive
supported search can prove infeasibility; errors and exhaustion retain distinct verdicts.

Optimization uses the shared engine: `pokie optimize SOURCE --policy request.json --format json`
prints a review without changing source; `--progress` writes phase/count JSON to stderr, while the default
stderr stream is human-readable. To save an independent same-type output use
`--out NEW_OR_EMPTY_DESTINATION`. For explicit authored Blueprint/PAR/declared-package apply, capture the
entire `pokie optimize` JSON output as `review.json` (not just its nested `review` field), inspect it, then run
`pokie optimize SOURCE --apply review.json`; that full output already carries `evidence.request`, so `--policy`
is optional. Pass `--policy request.json` as well only when `--apply` points at a bare `{review}` object.
The latter reruns the request and checks reviewed source, request and candidate revisions before
committing. Changed locks/source/policy require another review; `--apply` cannot combine with `--out`.
Exit codes remain success/attained 0, operational failure 1, infeasible 2, invalid 3, unsupported 4,
exhausted 5, SIGINT cancellation 6 and inconclusive 7. See [optimization](https://github.com/sta-ger/pokie-core/blob/develop/docs/optimization.md) for the six
conditional connectors, author opt-in, confidence results, apply rollback and restart limits.

### Interchange domains

PAR preserves represented weighted sequence identities/order/context, launch mechanics,
retrigger and bet-mode interfaces, explicit zero/omitted payouts (including empty symbol
maps), fractional bets and the resolved Game design. Empty optional arrays/strings
canonicalize to absence. Geometry and nonrepresentable package policies fail before
publication. Generated/default/shared-weight reel sources become literal snapshots;
formula cached values, ignored cells/sheets and inferred defaults remain disclosed
in Meta and conversion evidence. A prior ineligible Blueprint sidecar cannot be
upgraded by re-export. Import into a Studio draft does not save the source; save/apply
remains explicit.

Stake IDs and raw payouts are nonnegative safe integers through 9007199254740991.
Weights are positive UInt64 decimal integers through 18446744073709551615 and their
aggregate may exceed UInt64 on the exact Stake payload path. `import SOURCE --out NEW`
retains a Stake connector when native numeric Outcome Library limits would be exceeded;
`build NEW --target stakeAdapter --out OTHER` republishes it exactly. Numeric library
export requires safe-integer weights; native folders also require safe totals.
Inspect/report/analyze/diff retain rare nonzero values (moments are binary64
approximations; wide totals/bucket weights and capped decimal probability strings
retain their separate documented domains). No UInt64 payout guarantee is implied.

New conversions use new/empty destinations, preserve source bytes and publish complete
outputs. The ordinary direct Stake library exporter also permits a recognized prior
export rebuild; build operations reject occupied outputs and evidence
companions. Retired direct Studio Stake routes remain retired in favor of prepared
output preview/build and pollable jobs.


## Certification pack preparation

Certification packs use `pokie certification build FOLDER CONFIG.json --out NEW_OR_EMPTY_DIRECTORY`, with an explicit `pack` object in the config and `output` formats/template. Verify with `--source FOLDER --trusted-sources sources.json`; render a validated pack with `pokie report PACK/index.json --format json|console|markdown|html|pdf [--template presentation.json] [--out NEW_FILE]`. PDF requires `--out`. Simulation and outcome reporting keep JSON/Markdown/HTML. See [Certification pack](https://github.com/sta-ger/pokie-core/blob/develop/docs/certification-pack.md). Preparation only; successful verification is not regulatory or RNG certification.
