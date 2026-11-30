# POKIE

POKIE is an ISC-licensed JavaScript/TypeScript toolkit for video-slot game math: reels, paylines, win
evaluation, free games, feature mechanics, RTP simulation, reproducible replay and ready-to-run game
packages.

The 2.0 source is prepared for publication as `@fromstan/pokie`. Until the package is published, install
a built checkout or a locally produced archive:

```bash
npm install /absolute/path/to/pokie
# or
npm install /absolute/path/to/fromstan-pokie-2.0.0.tgz
```

From a checkout, build the local CLI once and start Studio:

```bash
npm install
npm run build-cli
npm run studio
```

`dist/` is generated and ignored by Git: after pulling or changing the checkout, run `npm run build-cli` again rather than relying on an older local build.

### Start without terminal commands

Double-click the launcher for this computer: `Start POKIE Studio.sh` on Linux, `Start POKIE
Studio.command` on macOS, or `Start POKIE Studio.cmd` on Windows. If Node.js 22.12 or newer is already
installed, it is used directly. Otherwise the launcher downloads a pinned, checksum-verified portable
Node runtime into a user cache on its first run (internet required once), installs the local
dependencies, builds the Studio and opens it. Keep the launcher's terminal window open while you use
Studio; closing it stops the local server. `npm run start-studio` is the equivalent one-command
start when Node is already available. Set `POKIE_RUNTIME_DIR` to choose a different portable-runtime
cache directory.

POKIE requires Node `>=22.12.0` and ships one ESM build. ES modules and TypeScript `NodeNext`
consumers import it directly; CommonJS `require()` loads the same build through Node's `require(esm)`
support.

> **RNG:** the default `PseudorandomNumberGenerator` uses `Math.random()` and is not cryptographically
> secure. `SecureRandomNumberGenerator` uses Node's `crypto.randomInt`, but it is a building block, not
> an RNG certification. Real-money and regulated games still require independent RNG certification and
> regulatory sign-off, which is outside POKIE's scope.

## What POKIE gives you

- **Game design** — one JSON file describes the symbols, reels, paytable, paylines and features.
  The built-in no-argument `VideoSlotSession()` demo is tuned to a normal ~94–97% RTP; the default
  `pokie create --random` preset targets ~96%, and the CLI calibrates the `variant` preset with an exact
  calculation where the shape permits or a deterministic two-pass 1,000 + 5,000-spin preview otherwise
  (the standalone strategy remains a structural shape generator). None of these is a release guarantee
  without a real simulation.
- **Play and test** — run real rounds locally, or simulate millions of rounds and read RTP, hit
 frequency, volatility and confidence intervals.
- **Exact math** — an outcome library can list every possible paid-spin outcome and its weight, so RTP and payout
 distributions are exact, not sampled. For authored additive free games, exact math also derives total RTP
 from the paid-spin trigger distribution and its retrigger series; other feature payouts that settle in later
 rounds remain outside the paid-spin library and use Simulation.
- **Build** — turn a game design into a TypeScript game package, an outcome library, a Stake Engine
 export, a PAR workbook or a WASM build.
- **Replay and audit** — every round can be recorded, replayed and checked. Certification packs collect
 the evidence an auditor needs.
- **CLI and Studio** — author, build, validate, simulate, replay and inspect games from the terminal or
 a local browser UI.
- **Network primitives** — session serialization plus a local reference HTTP server with pluggable
 session storage and wallet connectors. It is not a casino backend or RGS.

## The seven objects

| Object | What it is |
|---|---|
| **Game design** | The JSON file where you describe the game. |
| **Project** | A folder POKIE can open. |
| **Game package** | A runnable package built from a game design. |
| **Outcome library** | Every possible outcome of one paid entry spin and how often it occurs. Feature payouts that settle later are derived or simulated separately. |
| **Round record** | What happened in one round, saved for replay or audit. |
| **Simulation report** | RTP, hit frequency, volatility and payout statistics. |
| **Certification pack** | The evidence folder prepared for an auditor. |

The rest — build outputs, indexes, manifests, records and views — is implementation detail. Start
with one design, one package and one simulation report.

## Session

```js
import {VideoSlotSession} from "@fromstan/pokie";

const session = new VideoSlotSession();

session.play();

session.getSymbolsCombination(); // symbols combination
session.getWinAmount(); // total round win amount
session.getWinEvaluationResult(); // unified win breakdown
session.getWinningLines(); // winning lines data
session.getWinningScatters(); // winning scatters data
```

## Simulation

```js
import {SimulationConfig, Simulation} from "@fromstan/pokie";

const simulationConfig = new SimulationConfig();
simulationConfig.setNumberOfRounds(10000);

const simulation = new Simulation(session, simulationConfig);
simulation.run();

simulation.getLastRtp();
simulation.getAverageRtp();
```

Simulation runs fund their session with a simulation bankroll instead of stopping at the demo wallet balance;
the requested round count is a measurement budget, not a risk-of-ruin limit.

Large runs can use `AggregateSimulationRunner`, which keeps only running statistics instead of every
round:

```js
import {AggregateSimulationRunner, VideoSlotSession} from "@fromstan/pokie";

const runner = new AggregateSimulationRunner(new VideoSlotSession(), 1_000_000);
const stats = runner.run().getStatistics();

stats.rtp;
stats.rtpConfidenceInterval95; // {low, high}
stats.hitCount;
stats.logicalRoundMetrics?.rounds; // completed paid rounds, when the session reports them
```

## Reproducible RNG

```js
import {SymbolsCombinationsGenerator, SeededRandomNumberGenerator, VideoSlotConfig} from "@fromstan/pokie";

const config = new VideoSlotConfig();
const generator = new SymbolsCombinationsGenerator(config, new SeededRandomNumberGenerator(12345));

generator.generateSymbolsCombination(); // the same seed reproduces the same combination
```

## CLI

The `pokie` executable has three main entry points:

```bash
pokie # open Studio Home
pokie . # open the current project in Studio
pokie <project> # open a specific project in Studio
```

Author and run games without the browser:

```bash
pokie create demo --random --seed 42 --out demo.blueprint.json
pokie build demo.blueprint.json --target tsPackage --out demo-package
pokie validate demo-package
pokie sim demo-package --rounds 10000 --seed demo --out sim.json
pokie report sim.json
```

Other commands include `inspect`, `edit`, `reel`, `par`, `optimize`, `replay`, `run`, `serve`, `client`,
`dev`, `fairness`, `certification` and `diff`. Use `pokie <command> --help` for the exact grammar.

A simulation's play budget counts paid and free spins; when free games are frequent, fewer paid rounds finish.
Reports show both numbers. `pokie validate` accepts a structurally valid project by default; add `--strict` when
CI should also require the optional deeper feature check to reach a proof.

## Studio

`pokie` opens a local web app for designing a game, building outputs, running simulations, replaying
rounds and playing a game in-process. The guided design covers line, ways and cluster win models, and
its **Mechanics** section holds free games, weighted bonuses, cascades, respins, collection, wild
modifiers, Lock & Spin and jackpots. Projects can duplicate a saved game design with a fresh Game id,
and a saved design can reopen in the full editor for PAR import and write back to the same project.
The full editor can uniformly scale the paytable to a 90–98% target with an explicit paid-spin or
whole-round scope, shows exact before/after shape metrics, and can keep the result as a separate
managed project. Multi-spin recorded rounds open in a step-through spin inspector, and the reviewed
optimizer can save a candidate as a new project without changing the source.
Overview labels exact tables as whole-round or paid-spin scope, marks wide simulation intervals as
rough samples, and can apply optional portfolio volatility bands. It is a local development tool, not
a hosted service or production RGS.

## Documentation

See [docs/README.md](docs/README.md) for the full reference:

- [Getting started](docs/getting-started.md)
- [Glossary](docs/glossary.md)
- [Game session and configuration](docs/game-session.md)
- [Reels and symbol sequences](docs/reels-and-sequences.md)
- [Paylines and patterns](docs/paylines-and-patterns.md)
- [Paytable and wins](docs/paytable-and-wins.md)
- [Free games](docs/free-games.md)
- [Resizable grid](docs/resizable-grid.md)
- [Simulation](docs/simulation.md)
- [Serialization](docs/serialization.md)
- [Round records](docs/round-records.md)
- [Outcome library](docs/weighted-outcome-library.md)
- [Game packages](docs/game-packages.md)
- [CLI](docs/cli.md)
- [WASM compatibility](docs/wasm-compatibility-boundary.md)
- [Provably fair](docs/provably-fair.md)
- [Supported mechanics](docs/supported-mechanics.md)

## Examples

See [pokie-examples](https://github.com/sta-ger/pokie-examples) for working games covering ways wins,
cluster pays, sticky respins, growing grids, value pays, mixed evaluators and verifiable spins. Local
game-design examples are inline in the [CLI documentation](docs/cli.md).

## License

ISC — see [LICENSE](LICENSE).
