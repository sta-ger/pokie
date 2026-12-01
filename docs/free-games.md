[← Back to docs index](README.md)

# Free Games

## `VideoSlotWithFreeGamesConfig`

Wraps a `VideoSlotConfig` — every `VideoSlotConfigRepresenting` method is a one-line delegate. It adds exactly one
thing: a scatter-symbol → symbol-count → free-games-awarded map.

```ts
constructor(baseConfig = new VideoSlotConfig())

getFreeGamesForScatters(symbolId: string, numberOfSymbols: number): number // 0 if unregistered
setFreeGamesForScatters(symbolId: string, numberOfSymbols: number, freeGamesNum: number): void
// plus everything from VideoSlotConfigRepresenting, delegated to the wrapped VideoSlotConfig
```

Default map: only scatter `"S"` is pre-registered — `{3: 10, 4: 15, 5: 20}` (3/4/5 scatters award 10/15/20 free
games). Any other symbol or count returns `0` until you register it explicitly — a typo'd symbol id fails silently,
so double-check spelling.

Studio's guided **Set up scatter + free games** path is deliberately safer for a new demo: it starts at 7/10/13 free
games for 3/4/5 scatters and a 50-free-game cap, requires an explicit acknowledgement that this is a demo starting
point, then shows the exact total RTP for the current reels before you add the feature. That is an authoring default,
not a change to the engine default above; clear the cap or edit the awards in Mechanics when you have a reason to.

```ts
import {VideoSlotWithFreeGamesConfig} from "@fromstan/pokie-core";

const config = new VideoSlotWithFreeGamesConfig();
config.getFreeGamesForScatters("S", 3); // 10 (built-in default)

config.setFreeGamesForScatters("BONUS", 3, 8);
config.getFreeGamesForScatters("BONUS", 3); // 8
```

## `VideoSlotWithFreeGamesSession`

Wraps a `baseSession: VideoSlotSessionHandling` and adds free-games bookkeeping:

```ts
constructor(
 config: VideoSlotWithFreeGamesConfigRepresenting = new VideoSlotWithFreeGamesConfig(),
 combinationsGenerator: SymbolsCombinationsGenerating = new SymbolsCombinationsGenerator(config),
 winCalculator: VideoSlotWinCalculating = new VideoSlotWinCalculator(config),
 baseSession: VideoSlotSessionHandling = new VideoSlotSession(config, combinationsGenerator, winCalculator),
 freeGamesRoundHandler: FreeGamesRoundHandling = new FreeGamesRoundHandler(),
)

getFreeGamesNum(): number / setFreeGamesNum(v: number): void // free games played so far in the current round
getFreeGamesSum(): number / setFreeGamesSum(v: number): void // free games awarded/available in the current round
getFreeGamesBank(): number / setFreeGamesBank(v: number): void // winnings accumulated during the free-games round
getWonFreeGamesNumber(): number // free games awarded by the MOST RECENT spin's scatters
getFreeGamesForScatters(symbolId: string, numberOfSymbols: number): number
play(): void
// plus everything from VideoSlotSessionHandling, delegated to baseSession
```

Don't confuse `getWonFreeGamesNumber()` (this spin's trigger) with `getFreeGamesSum()` (the running total for the
whole bonus round — it can grow further via retriggers).

### `play()` flow

```ts
public play(): void {
 this.freeGamesRoundHandler.beforeRoundPlayed(this);
 const creditsBeforePlay = this.getCreditsAmount();
 this.baseSession.play();
 this.freeGamesRoundHandler.afterRoundPlayed(this, creditsBeforePlay);
}
```

`FreeGamesRoundHandler` (the constructor's default 5th argument) implements the classic bank-and-retrigger
mechanic:

1. **`beforeRoundPlayed`** — if the previous round's free games are all used up (`freeGamesNum === freeGamesSum`),
 the bank/num/sum counters reset to `0`.
2. The session records credits before playing, then plays the underlying `VideoSlotSession` round as normal (bet is
 deducted, win is added to credits by the base session).
3. **`afterRoundPlayed`**, while inside a free-games round (`freeGamesSum > 0 && freeGamesNum < freeGamesSum`):
 increments `freeGamesNum`, adds this round's win to `freeGamesBank`, and **restores credits to what they were
 before this round** (free spins don't cost/pay credits directly — winnings accrue in the bank instead). Then
 checks `getWonFreeGamesNumber()` from this round's scatter wins: if free games were won, adds them to
 `freeGamesSum` (a trigger or retrigger); otherwise, if this was the last free game in the round
 (`freeGamesSum > 0 && freeGamesNum === freeGamesSum`), the accumulated `freeGamesBank` is finally added to real
 credits.

```ts
import {VideoSlotWithFreeGamesSession} from "@fromstan/pokie-core";

const session = new VideoSlotWithFreeGamesSession();
session.setBet(10);
session.play(); // base-game spin — may trigger free games via scatters

if (session.getWonFreeGamesNumber() > 0) {
 while (session.getFreeGamesNum() < session.getFreeGamesSum()) {
 session.play(); // plays through the awarded free games; wins accumulate in the bank
 }
 // bank has now been paid out to credits automatically
}
```

See [Simulation](simulation.md)'s `PlayFreeGamesStrategy` for driving a simulation deterministically through an
entire free-games feature (trigger → all spins → payout).

## Custom bonus mechanics

A different bonus mechanic — a progressive per-spin multiplier, paying out immediately instead of banking, a
"buy the feature" flow — is a different `FreeGamesRoundHandling` implementation, injected as the constructor's 5th
argument, not a fork of the whole session:

```ts
import {FreeGamesRoundHandling, VideoSlotWithFreeGamesConfig, VideoSlotWithFreeGamesSession} from "@fromstan/pokie-core";

class ImmediatePayoutFreeGamesHandler implements FreeGamesRoundHandling {
 public beforeRoundPlayed(session) {
 /*... */
 }

 public afterRoundPlayed(session, creditsBeforePlay) {
 // e.g. pay out every free-spin win immediately instead of banking it
 }
}

const config = new VideoSlotWithFreeGamesConfig();
const session = new VideoSlotWithFreeGamesSession(
 config,
 undefined,
 undefined,
 undefined,
 new ImmediatePayoutFreeGamesHandler(),
);
```

Note the `undefined` placeholders — TypeScript only applies a parameter default when the argument is literally
`undefined`, so skipping the 2nd-4th constructor args this way still gets you their normal defaults. See
[Extension Points](extension-points.md) for the full list of injectable collaborators, including
`AbstractVideoSlotSessionDecorator` for writing your own session wrapper (the same pattern
`VideoSlotWithFreeGamesSession` itself is built on) without re-implementing every passthrough method.

## Headless runtime interface

Repository continuation through `SpinCommandHandler.execute()` retains nested seeded RNG, current progress, retriggers, banked wins and last grant. A zero-stake continuation remains playable at zero wallet balance; the final free spin releases the bank, and subsequent paid play charges its real stake. See [executable repository records](serialization.md#executable-repository-records) for the supported composition and custom-codec boundary.

### Entry and payout boundaries

A logical entry captures the bet, selected mode and actual stake before domain
mutation. Natural missing/zero grants finish the paid entry without another draw.
A forcing purchase still requires a positive integer grant and an explicit entry
action; command preparation rejects unsupported purchases and restores the old
selection. Continuations cannot select a purchase or change the entry bet.
A consumed forcing mode resets to the default before its executable state is
captured, so restore, retries and final delivery cannot re-arm it.

The paid trigger's monetary win settles at entry. Free-step wins enter the
existing bank; a retrigger on the nominal last free game extends the same round
and postpones bank release. The bank settles when the extended feature truly
ends. Logical `totalWin` sums evaluated step wins; `totalPayout` sums actual
settlement awards. Both delivery policies preserve this timing, including
fractional entry stakes and zero continuation stake.

Authored free games explicitly support additive retriggers (`retriggerPolicy: "additive"`; omission preserves this default), including one-scatter triggers and zero grants. Lock & Spin instead resets its configured respin count on a new lock and decrements on misses, completing immediately on a full board or at exhaustion. Bet-multiple values use the triggering denomination across later bet changes and restart. Free games and Lock & Spin are rejected together because they compete for progression/banking. See [authored mechanics](game-packages.md#authored-lock-and-spin-jackpot-and-bet-modes) for configuration and composition.

## Exact free-games RTP

For the authored additive free-games shape, Studio derives an exact total RTP from the paid-spin
library's own trigger probability and award distribution plus the geometric retrigger series. The
paid-spin library still contains only paid-spin records; the total is a derived expectation, shown
separately from the paid-spin RTP. The derivation assumes free spins use the same reels, paytable
and bet as the triggering paid spin. If the trigger distribution makes the retrigger product ≥ 1,
the total is unbounded and Studio reports that instead of a finite number. Other mechanics remain
paid-spin scoped; use Simulation for their total.

Authored free games are additive and uncapped by default. When the retrigger product stays below 1,
expected free games and total RTP are finite, and a round ends with probability 1. That is not the
same as an all-path bound: the project's feature check still warns when it cannot prove every
possible round ends within a declared limit.

Set `mechanics.freeGames.maxFreeGames` (a positive integer, at most 1,000) to cap the total free
games in one feature — the trigger award plus every retrigger. The cap makes feature termination
provable even when the retrigger factor is 1 or higher. Exact total RTP under a cap is derived from
the same paid-spin trigger distribution using a finite-state calculation, not the unbounded
geometric series. Leave the field absent for the legacy uncapped behavior.

## Studio's guided scatter + free-games setup

Studio's **Set up scatter + free games** step can lengthen only the selected literal reels to ten stops.
Repeating a reel strip preserves its symbol proportions, so the base-game symbol mix is not silently
changed, while the scatter becomes less frequent. With three selected starter reels the exact preview
stays at 10 × 10 × 10 × 5 × 5 = 25,000 reel-stop combinations, which is the preview cap.

The setup also shows the trigger probability, retrigger factor and exact total RTP before writing the
draft. It warns when the trigger frequency is still higher than a production-like value, and it can
write an optional `maxFreeGames` cap in the same step. If a design needs a rarer scatter than the demo
reels can express, import a PAR sheet or author longer reel strips instead of treating the demo as a
balanced game.
