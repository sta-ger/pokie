<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/fromstan/pokie/master/docs/assets/brand/pokie-logo-dark.png">
    <img src="https://raw.githubusercontent.com/fromstan/pokie/master/docs/assets/brand/pokie-logo.png" alt="POKIE" width="440">
  </picture>
</p>

<p align="center"><em>In Australia, they call slot machines "pokies".</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@fromstan/pokie"><img src="https://img.shields.io/npm/v/@fromstan/pokie?label=npm" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@fromstan/pokie.svg" alt="license"></a>
</p>

POKIE is an ISC-licensed TypeScript toolkit for video-slot game math. It gives you a headless slot
runtime, a JSON game-design format, Monte Carlo and exact-RTP tooling, reproducible replay, and a
local CLI/Studio for authoring, validating and building games.

Use it to prototype a math model, run slot logic in Node.js or the browser, simulate RTP and
volatility, or prepare a game package for math review and certification evidence.

> POKIE is game logic, not a casino backend. It does not ship a wallet, RGS, compliance platform or
> certified RNG. Real-money use still needs your own integration and independent certification.

## What you can do

- **Game models** — classic line wins, scatter wins, ways/megaways-style, clusters, per-symbol value
  pays, and mixed evaluators under an explicit aggregation policy.
- **Mechanics** — free games, cascades, resizable grids, sticky respins, Lock & Spin, jackpots, bet
  modes and weighted bonuses.
- **Exact math** — an outcome library can list every possible paid-spin outcome and its weight, so RTP
  and payout distributions are exact, not sampled. For authored additive free games, total RTP is
  derived from the trigger distribution and its retrigger series; features that settle in later rounds
  use simulation.
- **Simulation** — Monte Carlo RTP, hit frequency, volatility and 95% confidence intervals, including
  aggregate runs that keep only statistics instead of every round.
- **Authoring** — a Blueprint JSON file, the interactive `pokie create` wizard, code-first
  `pokie init`, and a local browser Studio.
- **Build and export** — TypeScript game package, WASM, Stake Engine export, PAR workbook, outcome
  library and certification pack.
- **Replay and audit** — round records, seeded replay, provably-fair commit/reveal and certification
  evidence.
- **Runtime** — session serialization, Node.js and browser execution, and a local reference HTTP
  server with pluggable session storage and wallet connectors.

A game usually moves through four steps:

1. **Design** the game in Studio or as a Blueprint JSON file.
2. **Check the math** with exact enumeration or simulation.
3. **Build** a runnable package or another output.
4. **Validate, replay and review** the result.

## Who it is for

- **Game mathematicians** — model a slot, check exact RTP, compare volatility and prepare review sheets.
- **Back-end developers** — run slot logic and sessions in Node.js without coupling it to a casino RGS.
- **Front-end developers** — run the same logic in the browser for demos, playtests and WASM builds.
- **Reviewers and auditors** — replay recorded rounds, inspect outcome libraries and collect evidence.

## Quick start

### Studio

```bash
npm install @fromstan/pokie
npx pokie
```

This opens the local Studio. Design a game, check exact math, run simulations, play rounds and build
outputs without writing code first.

### CLI

```bash
npm install -g @fromstan/pokie-cli
pokie create demo --random --seed 42
pokie build demo.blueprint.json --target tsPackage --out demo-package
pokie sim demo-package --rounds 100000 --seed demo --out sim.json
pokie report sim.json
```

Use `pokie <command> --help` for the exact grammar. The CLI also covers `init`, `validate`, `inspect`,
`replay`, `run`, `serve`, `par`, `optimize`, `fairness`, `certification` and `diff`.

### Library

```bash
npm install @fromstan/pokie-core
```

```js
import {VideoSlotSession} from "@fromstan/pokie-core";

const session = new VideoSlotSession();
session.play();

session.getSymbolsCombination(); // final screen
session.getWinAmount(); // total round win
session.getWinEvaluationResult(); // unified win breakdown
session.getWinningLines(); // winning-line details
```

## Choose your package

POKIE is published as four packages under the `@fromstan` scope:

| Goal | Package | Repository |
|---|---|---|
| Try the whole local toolkit, including Studio and the `pokie` command | `@fromstan/pokie` | [fromstan/pokie](https://github.com/fromstan/pokie) |
| Build a game package or add slot logic to a server | `@fromstan/pokie-core` | [fromstan/pokie-core](https://github.com/fromstan/pokie-core) |
| Use only the command line | `@fromstan/pokie-cli` | [fromstan/pokie-cli](https://github.com/fromstan/pokie-cli) |
| Build an integration around the Studio server and web UI | `@fromstan/pokie-studio` | [fromstan/pokie-studio](https://github.com/fromstan/pokie-studio) |

```bash
npm install @fromstan/pokie        # all-in-one
npm install @fromstan/pokie-core   # library
npm install -g @fromstan/pokie-cli # CLI
npm install @fromstan/pokie-studio # Studio
```

Generated games and production integrations depend on `@fromstan/pokie-core` only. The meta package
is for local authoring and onboarding; it re-exports core and provides the `pokie` command.

## Exact math and simulation

POKIE separates two questions that are easy to mix up:

- **Exact outcome library** — for an enumerable paid-spin space, every outcome is written down with its
  exact weight. RTP, payout distribution, hit frequency and feature triggers come from the table, not
  from a sample. The same table can drive exact free-games RTP where the trigger distribution and
  retrigger series are authored.
- **Simulation** — for larger or later-settling features, Monte Carlo runs estimate RTP and volatility,
  with confidence intervals and optional adaptive stopping. Aggregate runners keep only running
  statistics for very large runs.

Both paths use the same session logic, so a simulated round and an exact-table round are evaluated by
the same runtime.

## Studio

![POKIE Studio](https://raw.githubusercontent.com/fromstan/pokie/master/docs/assets/studio-home.png)

Studio is the local authoring UI:

```bash
pokie        # Studio Home
pokie .      # open the current project
pokie <path> # open a specific project
```

It covers line, ways and cluster win models; free games, cascades, respins, Lock & Spin, jackpots,
bet modes and weighted bonuses; exact-math previews; simulations; replay and round inspection; PAR
import/export; and the build/export flow. It is a development tool, not a hosted service or production
RGS.

## Examples

See [pokie-examples](https://github.com/fromstan/pokie-examples) for complete, runnable games:

- **Simple video slot** — 5×4, 8 lines, right-to-left pays, wilds and two scatter types.
  [[Demo](https://fromstan.github.io/pokie-examples/simple-slot.html)]
  [[Code](https://github.com/fromstan/pokie-examples/tree/master/src/games/simple-slot)]
- **Free spins** — a 5×3 free-games game with scattered line matching and a bonus multiplier.
  [[Demo](https://fromstan.github.io/pokie-examples/slot-with-free-games.html)]
  [[Code](https://github.com/fromstan/pokie-examples/tree/master/src/games/slot-with-free-games)]
- **Cascading cluster pays** — deterministic win/remove/collapse/refill with an escalating multiplier.
  [[Demo](https://fromstan.github.io/pokie-examples/cascading-cluster.html)]
  [[Code](https://github.com/fromstan/pokie-examples/tree/master/src/games/cascading-cluster)]
- **Megaways-style ways** — each reel draws its own height every round.
  [[Demo](https://fromstan.github.io/pokie-examples/megaways-style.html)]
  [[Code](https://github.com/fromstan/pokie-examples/tree/master/src/games/megaways-style)]
- **Growing grid** — the grid grows by a row on every win and resets on a loss.
  [[Demo](https://fromstan.github.io/pokie-examples/growing-grid.html)]
  [[Code](https://github.com/fromstan/pokie-examples/tree/master/src/games/growing-grid)]
- **Verifiable spin** — a seeded session that replays from scratch and verifies the same outcome.
  [[Demo](https://fromstan.github.io/pokie-examples/verifiable-spin.html)]
  [[Code](https://github.com/fromstan/pokie-examples/tree/master/src/games/verifiable-spin)]

## Documentation

- [Getting started](docs/getting-started.md)
- [Glossary and the seven objects](docs/glossary.md)
- [Modeling slot math](docs/math-modeling.md)
- [Simulation](docs/simulation.md)
- [Exact outcome libraries](docs/weighted-outcome-library.md)
- [Game packages](docs/game-packages.md)
- [CLI reference](docs/cli.md)
- [Studio repository](https://github.com/fromstan/pokie-studio)
- [Provably fair](docs/provably-fair.md)
- [Certification packs](docs/certification-pack.md)

The full documentation index is [docs/README.md](docs/README.md).

## Requirements, scope and RNG

POKIE requires Node `>=22.12.0` and ships one ESM build. ES modules and TypeScript `NodeNext` consumers
import it directly; CommonJS `require()` loads the same build through Node's `require(esm)` support.
The runtime also works in the browser, including WASM builds.

POKIE is a game-logic library and local authoring toolkit. It is not an RGS, wallet, compliance platform
or certification authority.

> **RNG:** the default `PseudorandomNumberGenerator` uses `Math.random()` and is not cryptographically
> secure. `SecureRandomNumberGenerator` uses Node's `crypto.randomInt`, but it is a building block, not
> an RNG certification. Real-money and regulated games still require independent RNG certification and
> regulatory sign-off, which is outside POKIE's scope. See
> [Reels & Symbol Sequences](docs/reels-and-sequences.md).

## License

ISC — see [LICENSE](LICENSE).
