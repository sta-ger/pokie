[← Back to docs index](README.md)

# Extension Points

Every customizable behavior in POKIE is an interface implementation injected through a constructor default
parameter — `new VideoSlotSession()` with no arguments gives a complete, playable game; you override only the
collaborators you need to change. All parameters below are optional with a working default unless marked
**required**.

| Want to customize... | Implement | Inject into | Details |
|---|---|---|---|
| How lines are turned into wins | `LineWinCalculating<T>` | `VideoSlotWinCalculator`'s 2nd constructor arg | [Paytable & Win Calculation](paytable-and-wins.md#replacing-linescatter-win-logic-entirely) |
| How scatters are turned into wins | `ScatterWinCalculating<T>` | `VideoSlotWinCalculator`'s 3rd constructor arg | [Paytable & Win Calculation](paytable-and-wins.md#replacing-linescatter-win-logic-entirely) |
| Cluster (adjacency) pays | `ClusterWinCalculating<T>` | `VideoSlotWinCalculator`'s 4th constructor arg (opt-in, no default) | [Paytable & Win Calculation](paytable-and-wins.md#cluster-pays) |
| Per-symbol value pays | `ValueWinCalculating<T>` | `VideoSlotWinCalculator`'s 5th constructor arg (opt-in, no default) | [Paytable & Win Calculation](paytable-and-wins.md#value-pays) |
| Ways-to-win pays | `WaysWinCalculating<T>` | `VideoSlotWinCalculator`'s 6th constructor arg (opt-in, no default) | [Paytable & Win Calculation](paytable-and-wins.md#ways-to-win) |
| How multiple evaluator groups are aggregated | `WinAggregationPolicy<T>` | `VideoSlotWinCalculator`'s 7th constructor arg via `VideoSlotWinCalculatorOptions` | [Paytable & Win Calculation](paytable-and-wins.md#aggregation-policy) |
| How symbol-driven multipliers are resolved | `MultiplierResolving<T>` (`MultiplierResolver` is the built-in implementation) | `VideoSlotWinCalculator`'s 7th constructor arg via `VideoSlotWinCalculatorOptions` | [Paytable & Win Calculation](paytable-and-wins.md#multipliers) |
| Whether validation runs on every evaluate call | — `validateOnEvaluate` via `VideoSlotWinCalculatorOptions` / `WinEvaluationPipelineOptions` | `VideoSlotWinCalculator` / `WinEvaluationPipeline` | [Paytable & Win Calculation](paytable-and-wins.md#aggregation-policy) |
| Which symbols a wild is allowed to substitute for | — call `VideoSlotConfig.setWildSubstitutions(...)` | picked up automatically by line/cluster/ways calculators | [Paytable & Win Calculation](paytable-and-wins.md#per-symbol-wild-substitution) |
| How reel strips are auto-generated | `ReelsSymbolsSequencesGenerating<T>` | `VideoSlotConfig`'s 2nd constructor arg | [Game Session & Configuration](game-session.md#reel-sequence-auto-generation) |
| The RNG behind reel spins | `RandomNumberGenerating` | `SymbolsCombinationsGenerator`/`VariableHeightSymbolsCombinationsGenerator`/`ResizableSymbolsCombinationsGenerator`'s last constructor arg | [Reels & Symbol Sequences](reels-and-sequences.md#rngs) |
| How a spin's grid is generated (fixed/random/persistent height) | `SymbolsCombinationsGenerating<T>` | `VideoSlotSession`'s 2nd constructor arg | [Reels & Symbol Sequences](reels-and-sequences.md#combination-generators--spinning-the-reels) |
| The generic play loop's win amount | `WinAmountDetermining` | `GameSession`'s 2nd constructor arg (defaults to `NoWinAmount`) | [Game Session & Configuration](game-session.md) |
| Free-games bank/retrigger bookkeeping | `FreeGamesRoundHandling<T>` | `VideoSlotWithFreeGamesSession`'s 5th constructor arg | [Free Games](free-games.md#custom-bonus-mechanics) |
| Grid resize policy between rounds | `GridResizeHandling<T>` | `VideoSlotWithResizableGridSession`'s 3rd constructor arg (**required**, no default) | [Resizable Grid](resizable-grid.md) |
| How cascade refills are supplied | `CascadeRefillProviding<T>` | `CascadingSpinResolver`'s 3rd constructor arg (**required**) | [Paytable & Win Calculation](paytable-and-wins.md#cascade-status) |
| Play-strategy gating for simulations | `NextSessionRoundPlayableDetermining` | `SimulationConfig.setPlayStrategy(...)` | [Simulation](simulation.md#play-strategies-nextsessionroundplayabledetermining) |
| Bet size per simulated round | `BetForNextSimulationRoundSetting` | `SimulationConfig.setChangeBetStrategy(...)` | [Simulation](simulation.md#bet-changing-strategy) |
| Feature-level breakdown category per simulated round | `SimulationRoundCategoryDetermining` | `AggregateSimulationRunner`'s 4th constructor arg | [Simulation](simulation.md#feature-level-breakdown-simulationroundcategorydetermining) |
| Declaring a round's breakdown category from the session itself | `SimulationCategoryDetermining` | implement on any `GameSessionHandling` (feature-detected) | [Simulation](simulation.md#declaring-a-category-explicitly-simulationcategorydetermining) |
| What a serializer's base layer contributes | `GameSessionSerializing` / `VideoSlotSessionSerializing` | the next serializer up's constructor arg | [Network Serialization](serialization.md) |

A custom `VideoSlotWinCalculating` may implement the optional `getWinEvaluationResult()`. When it does,
`VideoSlotSession` treats that unified total as authoritative and checks it against `getWinAmount()`;
the round is rejected with a clear diagnostic if the two disagree. Include every custom payout in the
evaluation result, or omit `getWinEvaluationResult()` so the session settles through `getWinAmount()`.

## Custom payouts and `getWinEvaluationResult()`

`getWinAmount()` is the settlement view. `getWinEvaluationResult()` is the explainability view used by
simulation analytics, reports and network serializers. If a custom session or decorator changes one, it
must keep the other consistent.

A decorator that only adds a payout to `getWinAmount()` still plays rounds, but simulation later sees a
mismatch between the accepted win and the components it can explain. Include the extra payout as a
`WinComponent` — `LegacyWinComponent` is the ready-made generic one:

```ts
import {
 AbstractVideoSlotSessionDecorator,
 LegacyWinComponent,
 WinEvaluationResult,
} from "@fromstan/pokie-core";

class LuckyStreakSession extends AbstractVideoSlotSessionDecorator<string> {
 private streakBonus = 0;

 // Your play() override sets streakBonus and credits it. That part is ordinary session code.

 public override getWinAmount(): number {
 return super.getWinAmount() + this.streakBonus;
 }

 public override getWinEvaluationResult(): WinEvaluationResult<string> {
 const base = super.getWinEvaluationResult();
 if (this.streakBonus <= 0) return base;
 return new WinEvaluationResult<string>({
 lineWins: base.getLineWins(),
 scatterWins: base.getScatterWins(),
 clusterWins: base.getClusterWins(),
 waysWins: base.getWaysWins(),
 valueWins: base.getValueWins(),
 winComponents: [
 ...base.getWinComponents(),
 new LegacyWinComponent<string>(this.streakBonus, {source: "lucky-streak"}),
 ],
 metadata: base.getMetadata(),
 auditTrail: base.getAuditTrail(),
 });
 }
}
```

The round record, network `winComponents`, replay report and simulation analytics then all explain the
same total. If the evaluation total and `getWinAmount()` disagree, the diagnostic names both values and
points back here.

## `AbstractVideoSlotSessionDecorator` — writing your own session decorator without the boilerplate

Wrapping a `VideoSlotSessionHandling` to change one or two methods (the way `VideoSlotWithFreeGamesSession` wraps
`VideoSlotSession` to add free-games bookkeeping around `play()`) otherwise means hand-writing a pass-through for
every other method on a fairly wide interface. `AbstractVideoSlotSessionDecorator<T>` is exactly that pass-through,
written once:

```ts
import {AbstractVideoSlotSessionDecorator, VideoSlotSessionHandling} from "@fromstan/pokie-core";

class LoggingSession<T extends string | number | symbol = string> extends AbstractVideoSlotSessionDecorator<T> {
 public override play(): void {
 console.log("playing round, bet =", this.getBet());
 super.play();
 console.log("win =", this.getWinAmount());
 }
}

const session = new LoggingSession(new VideoSlotSession());
```

It holds no state of its own — just `protected readonly baseSession` and one delegating method per interface
member — so overriding a method or two is all you need to write. Both `VideoSlotWithFreeGamesSession` and
`VideoSlotWithResizableGridSession` are built this way — read either as a worked example.

### Custom decorator state: live, network and durable are different promises

A decorator that adds its own counters (a streak meter, a collection pot, a prize-wheel history) is ordinary
consumer code. POKIE will run it for live play, simulation and an injected network serializer, but the base
session's codec does **not** automatically cover the decorator's hidden state:

- **Live and simulation only** — override `play()`, `getWinAmount()` and `getWinEvaluationResult()`, and inject
  a serializer (for example a `VideoSlotSessionSerializer` subclass) if the client needs to see the extra state.
  `LegacyWinComponent` makes the extra payout explainable to simulation, reports and replay.
- **Rollback** — if you change decorator state during a round, override `createStepRollback()` (or restore it in
  your own `play()` failure path) so a rejected step cannot leave a half-counted meter behind.
- **Durable recovery** — the session must implement a complete codec, the package must declare
  `getSessionStateSchema()`, restore validation must run in `validateLiveSessionState()` (or the custom schema
  validator), and execution must go through `SessionRuntime`/`SpinCommandHandler`. Do not inherit the base schema
  and claim durability for state it cannot encode. A package that omits the schema deliberately stays live-only.
- **Simulation categories** — `getSimulationCategory()` is asked *before* the next `play()`. Return an empty
  string when the decorator has no opinion for that round, and let the base/free-games fallback decide.

See [Game Session & Configuration](game-session.md#headless-commands-and-repository-ownership) for the
transactional boundary and [Network Serialization](serialization.md#executable-repository-records) for the
capture/recovery interfaces.

## Headless runtime interface

The public root exports `SessionRuntimeHandling`, `SessionRuntime`, `SessionCommand`, `SessionCommandResult`, `RepositoryCommandHandling`, `RepositoryCommand`, `GameSessionIdentity`, `SessionStateRestoring`, `SpinCommandHandler`, and the existing repository/codec interfaces. Compose these around `PokieGame` and injected `GameSessionHandling` collaborators; no private imports or new package subpath are required. Custom durable sessions explicitly promise a complete codec and validate opaque state before recovery; built-in subclasses do not inherit a completeness promise for added hidden state.

### Transactional round storage

`TransactionalRoundStore` is the explicit round boundary. Its transaction
callback receives `RoundTransaction` (versioned sessions, result repository, operation
log and local ledger) tied to one owning transaction. Implementations must acquire
cross-process ownership before loading/constructing/calculating, preserve supplied intent
identity, roll back non-played results/exceptions, commit the whole tuple before success,
return detached historical results and drain accepted calls on close. Existing independent
port implementations do not gain this interface by sharing a database filename.

`SqliteTransactionalRoundStore.open(filename, {lockWaitMs})` is the durable WAL/FULL
reference implementation, lazily loading optional Node SQLite. `ReferenceRoundLedger`
is a callback-owned **test/reference** participant; it cannot make external wallets ACID,
and forbids separate compensation. Public root declarations include these APIs;
browser/portable entry points remain independent. See
[configuration, schema, identity and recovery](game-session.md#durable-transactional-reference-rounds).
`new SpinCommandHandler(game, store, captureOptions)` uses the existing `SessionRuntime`
and capture/trusted source interfaces. Direct initialize/readSession/lookupResult/close APIs
support reopen without domain execution. A server's `transactionalRoundStore` option
accepts exclusive ownership; pre-generated/outcome-source and Studio Play remain on
separate, weaker settlement paths.

`ExternalRoundStore` / `SqliteExternalRoundStore` compose a durable local outbox with a
`DurableWalletPort`; declared durability and inspection supported actions require provider
verification. Session fencing, permanent settlement IDs, calculated continuation and saved
responses survive local restart. This composition reconciles independent stores and never
claims distributed ACID. Legacy independent repositories and wallets remain weaker
compensation configurations. See [external settlement](game-session.md#durable-external-wallet-reconciliation).

### Declarative modifier boundary

For expanding/sticky/restricted/multiplier wilds, transforms and reel fills, use
`VideoSlotConfig.setScreenModifiers` or Blueprint `mechanics.modifiers`; the
[math interface](math-modeling.md#authored-wilds-and-screen-modifiers) specifies
ordering and supported combinations. `ScreenModifierHandling` describes the
finite interpreter. Its proposed state is committed by `VideoSlotSession` only
after successful settlement. Arbitrary generators, transform callbacks,
calculators and multiplier `combine` callbacks remain custom. A model descriptor
preserves declared data but does not certify callback equivalence; list executable
limitations in `unsupported` instead of flattening them into a Blueprint.

## Weighted bonus authoring

See [finite weighted bonus outcomes](weighted-bonus.md) for selection identity,
payout/duration units, authoring/interchange, restoration/replay, statistics and
custom-rule/target boundaries. The [launch support register](supported-mechanics.md)
maps every mandatory family separately from arbitrary custom callbacks.
