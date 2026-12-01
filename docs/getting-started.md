[← Back to docs index](README.md)

# Getting Started

## Install

The package is intended to be installed as `@fromstan/pokie-core`. Until it is published, install a
locally produced archive (`npm install /absolute/path/to/fromstan-pokie-core.tgz`) or an already built
checkout, then use the installed `pokie` executable.

```
npm install @fromstan/pokie-core
```

POKIE requires Node `>=22.12.0` and ships one ESM build plus type declarations. It works from
`import` everywhere, and from `require()` through Node's `require(esm)` support. TypeScript
consumers should use `module`/`moduleResolution` `NodeNext` (or `Node20`); the older `Node16` mode
cannot type-check an ESM dependency from a CommonJS file.

## Design and test in Studio

Run `npx --package @fromstan/pokie-core pokie` to open Home. Choose a starter, change its design, then **Create game design** to save it and open
its workspace. The Layout section chooses **lines**, **ways** or **clusters**. The Ways and Clusters
starter variants are structural demos: they keep the line paytable until you retune it, so check exact
RTP before treating one as balanced. **Mechanics** holds free games,
weighted bonuses, cascades, respins, collection, wild modifiers, Lock & Spin and jackpots. **Overview** starts with a round summary of the most representative completed simulation for the
current saved design: whole-round RTP, hit frequency, volatility and the largest observed win including free games.
It then checks the design and shows **Exact math** when a compatible Outcome Library exists; if none exists yet,
**Save exact outcome table** generates one and then shows exact RTP, the complete payout distribution, and
line/symbol contributions. The exact card covers paid spins; the round summary is where whole-round behaviour lives.
An ordinary Save marks a stale exact table as out of date and offers a one-click exact-table rebuild. A reviewed
optimization Apply starts that rebuild automatically, with the same cancellable progress card; the old numbers are never
shown as current. The permanent **Rebuild saved exact table** action remains available after a reload. **Math preview** in Game design is a draft/read-only preview only; it does not write the project's stored
outcome table. After saving, the preview stays visible for the saved design, and **Save exact outcome table** on
Overview writes the table that other Studio views treat as exact. **Play** runs real local rounds. **Simulation** estimates RTP; its optional **Target precision** keeps
**Plays** as a ceiling and stops once the 95% RTP interval is tight enough. **Build/Export** writes a game package or
another output. Saving a design, preparing its project, validating it and building an output are separate results. The
saved game design remains editable; an exported game package is read-only in Studio. Keep the design for later changes.

Applying a reviewed optimization asks for confirmation and can be undone once from the same Studio session, until the
source changes, the undo expires after 15 minutes, or Studio restarts.

For a uniform RTP move, open **Game design → Edit full design → Math preview** and use **Scale paytable to
target RTP**. The target accepts 90–98%; when free games exist, choose **Paid spin only** or **Whole paid
round (incl. free games)**. Studio computes exact before/after RTP, paid-spin hit frequency, volatility
and max win, then leaves the scaled draft unsaved for review. **Save as new project** creates a separate
managed project with a fresh Game id, so the original can stay at its old RTP. Fixed feature awards do not
scale with the paytable; always read the exact after-values.

**Optimize math** is the field-level search. It exposes paytable and free-game award values; **Select all
visible fields** and **Suggest all candidates** are available when you want a broader review, but
a very broad cartesian search stays bounded and should not replace the uniform scale for a large RTP move.
**Bonus trigger frequency** is disabled for an authored Blueprint because scatter placement and reel
weights are structural; edit **Reels** to change it. For a reviewed candidate, **Save as new project**
keeps the current source unchanged.

In **Replay → Played rounds**, a multi-spin paid round has **Open spin inspector** (starts at the paid
trigger and steps through every recorded screen) and **Reproduce whole round** (runs the complete recorded
round for audit). The reproduction job reports paid rounds, not individual screens.

### Duplicate a game, import a PAR, and read the numbers

- **Duplicate:** in **Projects**, a saved game design has **Duplicate**. Studio creates a new managed
  copy with a fresh Game id and display name; the original stays unchanged. This is the intended way to
  branch a variant without rebuilding the starter by hand.
- **PAR import:** PAR import remains a draft workflow in **Start a game**. A saved design's Game design
  page offers **Open in Start a game**; the full editor loads that exact saved design, including the PAR
  Sheet Import panel. Saving writes back to the same project and keeps the immediately previous authored
  file as `<file>.bak`, so review the draft before saving and use the backup if you need a one-step undo.
- **Exact scope:** the Overview exact card labels its headline as **Whole-round exact** when the table
  covers every payoff (no later-settling features, or a supported free-games total). It says
  **Paid-spin exact** when later-settling feature wins are outside the table. A **Scope not inspected**
  table is too large to classify here. The round summary above the card is always a sample and says so.
- **Rough samples:** a simulation whose 95% RTP interval is wider than ±1 percentage point carries a
  **Rough sample** badge. Use exact math when the design can be enumerated, or raise **Target precision**.
- **Volatility bands:** Studio reports standard deviation and never assigns its own low/medium/high
  class. Use **Set portfolio bands** to add your team's own thresholds; the label is local to this
  browser and does not change the game design or its math.

POKIE serves game teams and authors; Studio provides a local authoring and testing path. It
does not provide mathematical certification or a casino backend. Delivering a game to an operator
requires integration. See the [CLI reference](https://github.com/sta-ger/pokie-cli/blob/develop/docs/cli.md#pokie) for launch and build
commands.

## The seven objects

POKIE has seven user-facing objects. Everything else is implementation detail.

| Object | What it is |
|---|---|
| **Game design (Blueprint)** | The JSON file where you describe the game. |
| **Project** | A folder POKIE can open. |
| **Game package** | A runnable package built from a game design. |
| **Outcome library** | Every possible outcome of one paid entry spin and how often it occurs. Feature payouts that settle later are derived or simulated separately. |
| **Round record** | What happened in one round, saved for replay or audit. |
| **Simulation report** | RTP, hit frequency, volatility and payout statistics. |
| **Certification pack** | The evidence folder prepared for an auditor. |

See the [glossary](glossary.md) for one-line definitions of slot, build and audit terms.

## Play a round

```ts
import {VideoSlotSession} from "@fromstan/pokie-core";

const session = new VideoSlotSession(); // default 5x3 demo, symbols A/K/Q/J/10/9, wild "W", scatter "S"; ~94-97% RTP

session.setBet(10);
session.play();

session.getSymbolsCombination().toMatrix(); // string[][] — the symbols shown on screen
session.getWinAmount(); // total win for this round
session.getWinEvaluationResult(); // unified win breakdown object
session.getWinningLines(); // Record<string, WinningLineDescribing>
session.getWinningScatters(); // Record<string, WinningScatterDescribing>
session.getCreditsAmount(); // credits after the bet was placed and the win added
```

`new VideoSlotSession()` wires up working defaults for every collaborator (config, combinations generator, win
calculator, base session) — see [Game Session & Configuration](game-session.md) for how to customize the game
(symbols, reels, paytable, lines), and [Extension Points](extension-points.md) for the full list of what can be
swapped out.

> **⚠️ Before you ship real money on this:** the default RNG behind reel spins (`PseudorandomNumberGenerator`) is
> `Math.random()`-based — not cryptographically secure. `SecureRandomNumberGenerator` is a stronger, production-like
> entropy source, but it's a building block, not a certification: real-money/regulated games still need independent
> RNG certification and regulatory/compliance sign-off, which is outside POKIE's scope — see
> [Reels & Symbol Sequences](reels-and-sequences.md#rngs).

## Reproducible replay

Two pieces are relevant if you need to reproduce or audit a specific round:

- `SeededRandomNumberGenerator(seed)` — a reproducible random generator; the same seed always produces the same
 sequence of draws, for tests, replays and demos. Not cryptographically secure — don't use it for real-money play.
- `SymbolsCombinationsGenerator.getLastStopPositions()` — the per-reel stop position (index into that reel's
 `SymbolsSequence`) that produced the most recently generated combination, so you can reconstruct or log exactly
 how a round's outcome was produced.

## Where to go next

- Want to change symbols, reels, paytable, or paylines? → [Game Session & Configuration](game-session.md)
- Want free spins / bonus rounds? → [Free Games](free-games.md)
- Want a grid that grows or shrinks between rounds? → [Resizable Grid](resizable-grid.md)
- Want cluster pays, per-symbol value pays, or ways-to-win instead of fixed paylines? →
 [Paytable & Win Calculation](paytable-and-wins.md)
- Want to balance RTP/volatility or run bulk simulations? → [Simulation](simulation.md) and
 [Modeling Slot Math with POKIE](math-modeling.md)
- Want to send round results to a game client? → [Network Serialization](serialization.md)
- Want to record, replay or audit a round? → [Round Records](round-records.md) and
 [Provably Fair](provably-fair.md)
- Want to prepare evidence for an auditor? → [Certification Pack](certification-pack.md)
