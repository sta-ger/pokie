[← Back to docs index](README.md)

# Game Packages

POKIE itself only defines game *logic* (sessions, win calculation, simulation). A **game package** is the
convention for shipping a concrete game — symbols, paytable, config, session wiring — as a standalone npm package
that a CLI, simulator, validator, or server connector can load without knowing anything about that game in advance.

A game package is a regular npm package that depends on `@fromstan/pokie-core` and exports one object implementing the
`PokieGame` interface from a `pokie.entry` file declared in its `package.json`.

## The interface

```ts
type PokieGameInfo = {
 id: string;
 name: string;
 version: string;
 description?: string;
 author?: string;
};

type PokieGameContext = {
 seed?: string | number;
 options?: Record<string, unknown>;
};

interface PokieGame {
 getInfo(): PokieGameInfo;
 createSession(context?: PokieGameContext): GameSessionHandling;
 getSessionSerializer?(): GameSessionSerializing;
}
```

- `getInfo()` — static metadata about the game (id, display name, version,...), independent of any session.
- `createSession(context?)` — returns a **fresh** `GameSessionHandling` (e.g. a `VideoSlotSession`) ready to play.
 Called once per simulation run, per player session, or per replay. `context.seed`, if provided, is meant to be
 passed to a `SeededRandomNumberGenerator` (see [Reels & Symbol Sequences](reels-and-sequences.md#rngs)) so the
 caller can reproduce a specific run; `context.options` is a free-form bag for anything else the game needs
 (RTP variant, bonus buy mode, etc.) — the game package defines and interprets its own option keys.
- `getSessionSerializer?()` — **optional and additive**. When implemented, returns the [`net/` session
 serializer](serialization.md) that knows how to turn this game's own session type into a rich, game-specific
 JSON payload (e.g. `new VideoSlotSessionSerializer()`, or a custom `CascadeSessionSerializer`/
 `MultiStageRoundSessionSerializer` subclass for a multi-stage mechanic). `pokie serve` uses it, when present,
 instead of its own narrow default response shape — see [`pokie serve`'s session responses](https://github.com/fromstan/pokie-cli/blob/develop/docs/cli.md#post-sessions)
 and [Session storage & wallet](https://github.com/fromstan/pokie-cli/blob/develop/docs/cli.md#session-storage--wallet). A game that doesn't implement this keeps getting
 exactly the response shape it always has; this is not required for `loadPokieGame`/`pokie validate`/`pokie sim`/
 any other command to work.

## Declaring the entrypoint

The game package's `package.json` must point at the module exporting the `PokieGame` object via a `pokie.entry`
field:

```json
{
 "name": "sample-slot",
 "version": "1.0.0",
 "dependencies": {
 "@fromstan/pokie-core": "^2.0.0"
 },
 "pokie": {
 "entry": "./dist/index.js"
 }
}
```

`entry` is resolved relative to the package root (the directory containing this `package.json`), the same way
`main`/`exports` are. A package produced by `pokie build`/`pokie init` keeps all three in agreement — `main`,
`exports`, and `pokie.entry` always point at the same compiled output (`./dist/index.js` by default), and
`scripts.build` (`tsc`, driven by the package's own `tsconfig.json`) is what produces it.

## Preparing a package end-to-end

Writing the TypeScript source is only the first step — a package isn't loadable until its dependencies are
installed and it's been compiled. `pokie init` carries a target directory through that whole status in one
call: **merge** the scaffold into the directory (package.json, tsconfig.json, README.md, src/index.ts, keeping
any file that already exists), **install** its dependencies (`npm install`, producing package-lock.json),
**build** it (`npm run build`, producing dist/index.js), then **verify** the result actually loads as a valid
`PokieGame` (via `PokieGamePackageValidating`). Each phase's failure is reported as a
`GamePackagePreparationError` naming which phase failed and a concrete recovery step — never a bare non-zero
exit code or a raw underlying error with nothing else to go on.

If a package's `dist` output is missing or stale (built from since-removed dependencies, or never built at all),
`loadPokieGame`/`resolvePokieGameEntryModule` themselves already report that as an actionable error — pointing at
`npm install && npm run build` — rather than surfacing Node's raw `Cannot find module` as the primary message.
Resolving the entry module stays a pure read: neither function ever runs an install or a build on the caller's
behalf.

### Native imports and moving a generated package

`pokie create` writes an editable Blueprint; `pokie init` prepares a code-first TypeScript package.
`pokie build SOURCE --target tsPackage` writes both `src/index.ts` and immediately executable
`dist/index.js`. Both use the bare scoped dependency `@fromstan/pokie-core`. After installing dependencies,
the package's own `npm run build` recompiles that source without source aliases, `tsconfig` path
overrides or rewritten runtime imports. Root ESM imports and CommonJS `require()` calls resolve the
same shipped declaration. The `/browser`, `/wasm` and `/client/player` exports remain ESM-only; package
metadata and private deep imports are not public exports. See the [WASM boundary](wasm-compatibility-boundary.md)
for portable execution and independent format versions.

Code-first preparation can temporarily resolve an unpublished POKIE dependency against the running
installation, restoring its authored package files and lockfile afterwards. Builds through the
CLI and Studio instead persist that installation as a **relative** `file:` dependency in both generated
manifests, alongside the immediate runtime link. Thus their documented `npm install` reuses the same runtime
without assuming a registry release exists, and `package.json`/`package-lock.json` never contain an absolute
host path. Keep that installation at its recorded relative location. When moving the package on its own,
rebuild with `--portable` to get a normal version-range dependency, or explicitly select the same candidate
archive with `npm install /absolute/path/to/fromstan-pokie-core.tgz` or an available installed runtime directory,
then install the remaining local dependencies. The relative local dependency is not portable by itself.
`pokie validate` warns when that `file:` target no longer resolves; the host POKIE installation may still
run the package, but a plain `node`/`npm` copy will not, so treat the warning as a packaging bug before
handing the build to someone else.
Direct `GamePackageGenerator` callers can opt into this behavior with
`{runtimePackageRoot}` in the generate options; omitting it retains the registry version range and
requires the caller to install an available runtime. Generated imports remain `@fromstan/pokie-core`.

### Retrying a failed preparation

A failed `dependencies`/`build`/`verify` phase leaves the scaffold on disk instead of cleaning it up. Re-running
`pokie init <directory>` is the supported way to retry: the merger updates package.json, skips every source file
that already exists, and then runs the install/build/verify phases again. Nothing is rolled back, so a package
that already built successfully can be inspected or fixed in place before retrying.

A directory that already exists but does not look like a POKIE package still needs `--yes` before anything is
touched. Existing `src/index.ts` and other source files are never overwritten, and conflicting POKIE-owned
package.json fields are reported instead of being replaced.

## The entry module

The entry module's **default export** must be a `PokieGame`:

```ts
// src/index.ts, compiled to./dist/index.js (see "pokie.entry" above)
import {PokieGame, VideoSlotConfig, VideoSlotSession} from "@fromstan/pokie-core";

const game: PokieGame = {
 getInfo() {
 return {id: "sample-slot", name: "Sample Slot", version: "1.0.0"};
 },
 createSession(context) {
 const config = new VideoSlotConfig();
 config.setAvailableSymbols(["Cherry", "Lemon", "Bell", "Seven"]);
 return new VideoSlotSession(config);
 },
};

export default game;
```

A plain `module.exports = game` (CommonJS) works the same way — the loader reads whichever module system the
entry file was built for.

## Loading a game package

`loadPokieGame(packageRoot)` reads `package.json`, resolves `pokie.entry`, imports it, and returns a validated
`PokieGame`:

```ts
import {isVideoSlotSession, loadPokieGame} from "@fromstan/pokie-core";

const game = await loadPokieGame("/path/to/sample-slot");
const session = game.createSession({seed: "regression-run-42"});

session.play();
session.getWinAmount();

// The package contract is generic. For a video-slot package, narrow it before using slot helpers:
if (!isVideoSlotSession(session)) throw new Error("expected a video-slot session");
session.getSymbolsCombination().toMatrix();
```

Each load uses an isolated runtime snapshot so rebuilding the same package path cannot reuse stale
relative dependencies. For the host `@fromstan/pokie-core` runtime, that snapshot copies only executable
files reachable through its public `exports`, not source, declarations, source maps, docs or CLI-only
build assets; other package dependencies keep their published-file shape. If a long-lived host keeps the returned game/session, call `await game.release?.()`
after its final session is destroyed (or use `loadPokieGameRuntime()` for an explicit `{game, release}` lease).

It rejects if `package.json` has no `pokie.entry` field, or if the entry module's default export fails
`PokieGameContractValidationRule` — missing `getInfo()`/`createSession()`, `getInfo()` throwing, or a
game info with a missing/empty `id`, `name`, or `version`. The rejection error lists every failing check by code
(e.g. `pokie-game-info-invalid-version`), not just the first one.

## Validating a loaded export

`isPokieGame(value)` is a plain type guard — useful for a quick runtime check without importing the validation
machinery. It's a shallower check than what `loadPokieGame` runs internally (shape only, not index content):

```ts
import {isPokieGame} from "@fromstan/pokie-core";

if (!isPokieGame(candidate)) {
 throw new Error("not a POKIE game");
}
```

For a fuller check — including that `getInfo()` doesn't throw and returns well-formed game info (non-empty
`id`/`name`/`version`) — use `PokieGameContractValidationRule`, which implements the same `ValidationRule`/
`ValidationResult` pattern used by the win evaluation pipeline's [validation rules](paytable-and-wins.md#aggregation-policy):

```ts
import {PokieGameContractValidationRule, ValidationResult} from "@fromstan/pokie-core";

const issues = new PokieGameContractValidationRule().validate(candidate);
const result = new ValidationResult(issues);

if (result.hasErrors()) {
 // reject the package
}
```

`loadPokieGame`, `isPokieGame`, and `PokieGameContractValidationRule` are the building blocks the `pokie init`/
`pokie sim`/`pokie validate`/`pokie report`/`pokie diff`/`pokie replay`/`pokie serve`/`pokie client`/
`pokie dev` [CLI](https://github.com/fromstan/pokie-cli/blob/develop/docs/cli.md) commands are built on — `pokie validate` in particular wraps this same interface check in
`PokieGamePackageValidator`, returning a structured report instead of throwing.

## Headless runtime interface

`PokieGame` also defines the headless runtime compatibility ports `getSessionCompatibility()` and `validateSessionState()`. Generated and code-first packages use the same `SessionRuntime` / repository command semantics; see [game-session.md](game-session.md#headless-commands-and-repository-ownership) and [serialization.md](serialization.md#executable-repository-records). Existing packages exposing only `getInfo()` and `createSession(context)` need no rewrite for live
Play: direct repository commands, serve and Studio capture command/schema trusted source from the trusted
constructed object when it is primed. Save the initial record with the selected game and pass its committed
revision to `primeSession()`; serve and Studio do this automatically. Those captures remain `live-only`
even if the session itself has a complete codec. Persisted supported action lists cannot supply trusted source.
After live-state loss, new commands and undeclared-package retries return `restoration-unsupported`
without constructing a replacement. Durable opt-in requires both `getSessionStateSchema()` and
`getSessionCommandCapabilities(context)`, plus a complete session codec (and a validator for a custom schema).
Declared command trusted source also permits validated completed live-only retries without constructing a session.

Trusted live validation follows built-in free-game and bet-mode composition node by node. An unchanged
custom decorator may omit a snapshot or emit an opaque legacy snapshot inside those wrappers. Such
snapshots stay live-only: they preserve the constructed collaborator and never authorize rebuilding it.
Complete built-in children still require their nested state, and selected modes must belong to the
trusted model before reads, retries or reconciliation publish a result. Declared codecs retain their
own strict validation requirements, including the game validator for custom payloads.

## Generated, visible and evaluated coordinates

Blueprint screenGeometry, generated packages and conversion support: see the coordinate interface and connector support matrix.

### Exact audit support

A generated game declares its model hash, compatible executable schema and
command supported actions. Its sessions use the existing seeded RNG codec even when
the caller omits a seed: that session randomly initializes its own RNG state,
which is saved for restoration and exact audit. An omitted seed remains
absent from request provenance; exact replay restores the captured state rather
than recreating it from an invented caller seed. Explicit seeds keep their
existing deterministic draw sequence. A hand-authored game must supply the same trusted sources for
exact audit replay, including a `getConfigHash` covering effective math configuration
and all custom collaborators. Package id/version alone cannot prove model equality.
`createSession` must return a detached executable instance, never a live serving
session. Custom state requires complete capture, restore, session validation and
selected-package validation; dynamic variants and RNG algorithms/state must be
covered by that model/codec compatibility promise. Missing trusted source leaves ordinary
play and legacy seed-forward replay available, with exact audit explicitly unavailable.

## Whole-sequence variants

Generated and recompiled typed packages preserve `reelSequences`, complete variant
arrays, IDs and relative weights. Public ESM and `require()` consumers use the same
context interface; weighted-definition recognition survives that module boundary.
The model hash includes authored variants and versioned context/sampling semantics.
Existing exact-only models keep their stop draws and seeded mathematics.

`loadGameBlueprint()` checks sequence definitions before runtime use.
Authoring connectors may request `{preserveInvalidAuthoredContent: true}` to retain a
broken draft for correction; this does not authorize build or runtime publication.
Studio and CLI editing use that authoring option and validate before saving the new
source. PAR and WASM preserve the `reelSequences` representation and its identity. See [the reel interface](reels-and-sequences.md#weighted-whole-sequence-reels).

## Public package model extraction

`PackageBlueprintExtraction.extract(packageRoot | game, {signal})` is the shared executable
model reader for library callers, `pokie build` and Studio. `GamePackageInspector` remains a
metadata-only reader: inspecting package.json does not execute a game. Explicit model extraction
uses the normal trusted package loader; validation of returned metadata is not a sandbox for
module execution. Path inputs own an isolated loader snapshot and release it on every terminal
path. A supplied game remains caller-owned; extraction never creates, advances or destroys a
session, and never calls a supplied game's release hook.

A package may implement the optional `PokieGame.getModelDescriptor()` supported action:

```ts
getModelDescriptor(): PackageModelDescriptor {
 return {
 descriptorVersion: 1,
 blueprintSchemaVersion: 1,
 sourceKind: "custom",
 model: effectiveModel,
 // Declare custom behavior outside the Blueprint contract:
 // unsupported: [{path: "mechanics", code: "custom-feature", message: "..."}],
 };
}
```

`model` contains the effective, representable `GameBlueprint` data; it can be partial for
inspection. `getInfo()` is trusted for game identity and must agree with a descriptor's
game info. npm package name/version do not become game identity. Contract versions are independent
of the game's package version. Generated CommonJS and recompilable TypeScript entrypoints expose
the same descriptor without a Blueprint JSON file or historical build-info sidecar.

Supported data includes package fields, geometry, symbol order, wild/scatter declarations,
paylines, authored multiplier tables, declared numeric bets, lines/ways/clusters, scatter free-game
awards and all Blueprint bet-mode declarations/semantics. Exact reel order and weighted
whole-sequence variant IDs, order, weights (including zero), symbols and mixed exact/weighted
reels survive extraction. Reels must already be created. Extraction never regenerates a
model from symbolWeights, a new seed or hash, nor substitutes the currently selected variant.
Absent payout/grant entries, empty symbol tables and explicit zeros remain distinct. There is
no integer parsing of stakes and no runtime payout sampling to infer a linear model.

Legacy packages without a descriptor return game info and supported command declarations with
`partial` diagnostics. A public getter returning zero cannot distinguish an authored omission
from an explicit zero. Custom calculators, non-linear per-bet payouts, restricted wilds, custom
patterns, unsupported symbol types and opaque features require explicit unsupported boundaries;
the reader does not infer equivalence from getter availability. Missing data is never padded into
a successful Blueprint. Unknown model/mechanic fields also prevent automatic generation.

Results distinguish `complete`, `partial`, `unsupported`, `malformed` and `cancelled`. Each result
contains source identity, descriptor/schema versions when known, path-addressed diagnostics and
`exact`/`inferred`/`defaulted`/`unsupported` field evidence with trusted source. This implementation uses
exact declarations and labelled runtime defaults rather than inferring payouts. Nested entries,
variant definitions, known absent awards and omitted optional runtime defaults are recorded.
The detached validator rejects cycles, non-finite numbers, bigint/functions/symbols, sparse
collections, accessors, hidden properties, unsafe names, toJSON hooks and custom prototypes;
it does not invoke metadata getters or serialization hooks. Resource limits fail with a bounded
diagnostic. Package files and caller-owned descriptor objects remain unchanged.

Descriptor fidelity means preserving the declaration. Representable model fidelity means the
Blueprint can carry that declaration. Finite seeded traces are behavioral checks of those traces.
None proves losslessness of arbitrary TypeScript or that edited/custom code obeys a declaration.

A published Blueprint has a version-1 `<output>.conversion-evidence.json` companion with
`kind: "package-extraction"`, `sourceBindingHash`, `extractedBlueprintHash` and the full `extraction`
result. It is bound to source package bytes and the resulting exact-content Blueprint identity;
it is not a PAR import and carries no fabricated workbook origin. Downstream model conversions
retain the extracted Blueprint and evidence under `.pokie/package-extraction` (an adjacent
`<file>.pokie/package-extraction` companion for file outputs). Studio preserves the evidence path
when registering/reopening these new artifacts. Descriptor and source drift invalidate prepared
plans. Existing destinations, occupied companions and source aliases are rejected; staging,
publication, cancellation and registration failures roll back operation-owned outputs.


## Package extraction to an editable Blueprint

Opening or registering a package preserves its `tsPackage` identity and source bytes. Model preview
uses `PackageBlueprintExtraction.extract(packageRoot | game, {signal})`, the same trusted source used by
artifact planning, CLI and Studio. Path inputs release their owned runtime snapshots. Caller-supplied
games and sessions remain caller-owned; extraction does not create or advance sessions.

A version-1 public effective-model descriptor can declare representable model data. This is distinct
from inspecting package metadata. Legacy getters alone yield partial diagnostics. Unsupported custom
mechanic paths/codes/messages and field trusted sources remain visible; supported action advertisement permits
an extraction attempt, not a promise of successful conversion. Exact, inferred (when supplied),
defaulted and unsupported fields and comparison limits travel with the result.

Preview `pokie build PACKAGE --target blueprint --dry-run`; explicitly save using the same command
without `--dry-run`, optionally with `--out FILE`. Studio exposes this through Build/Export's **Save
Blueprint** and **Open as Project**, with the reviewed preview bound to its save job. Source/destination
changes require a fresh preview. Outputs must be new files; publication stages Blueprint and evidence
and rolls back operation-owned outputs on failure, cancellation or failed Studio registration.

The companion `FILE.conversion-evidence.json` has `schemaVersion: 1`, `kind: "package-extraction"`,
`sourceBindingHash`, `extractedBlueprintHash` and the full `extraction` result. Studio registration
keeps this evidence path across reopen without inventing PAR-workbook provenance. Save normal
Blueprint edits in the separate authoring project: its historical evidence remains the original
extraction record, not a description of subsequent edits.

Descriptors establish declared structural fidelity. Finite seeded comparisons cover exercised traces
only; they cannot prove arbitrary custom executable-code equivalence. Missing/zero authored payouts
and grants are preserved, never padded into equivalent-looking defaults.

## Authored lock-and-spin, jackpot and bet modes

Blueprint `mechanics` accepts `freeGames`, `lockAndSpin`, `jackpot`, `modifiers`, `cascade`, `respins` and `collection`. The feature-chain interfaces and their composition restrictions are documented in [feature chains with limits](feature-chains.md). Unknown fields and unsupported policies fail validation, including direct generator/render calls. Free games use `retriggerPolicy: "additive"` (also the legacy omitted default). Award counts start at one and awards may be zero. An optional `maxFreeGames` (1–1,000) caps the total free games in one feature, including the trigger award and retriggers. Lock & Spin requires the explicit `reset-on-new-lock` policy:

```json
{
 "lockAndSpin": {
 "minimumCount": 3,
 "initialRespins": 3,
 "retriggerPolicy": "reset-on-new-lock",
 "symbolEffects": {"C": {"kind": "value", "amount": 2}, "M": {"kind": "multiplier", "factor": 3}},
 "payout": {"type": "sum-with-multiplier", "amountsAreBetMultiples": true}
 },
 "jackpot": {
 "pool": {"id": "mini", "type": "accumulating", "seedValue": 10},
 "contribution": {"type": "percentage", "percentage": 0.01},
 "trigger": {"type": "symbol-count", "symbolId": "J", "minimumCount": 3},
 "award": "single-tier"
 }
}
```

All symbol references must be declared. A fixed pool uses `{"id":"mini","type":"fixed","amount":10}`. The percentage is a fraction in [0,1] of the actual charged stake, including ante/purchase multiplication. Zero-stake continuations contribute nothing. Fixed pools record contributions in statistics but their balance never grows. Accumulating pools are constructed fresh per session; each award pays the pre-reset value and resets to the configured seed.

Assembly order is base (optionally free games), Lock & Spin if present, executable bet modes if present, then jackpot. Jackpot remains outside suppression and mode multiplication. Free games and Lock & Spin cannot coexist: their competing continuation/banking rules are rejected. Existing geometry restrictions remain. The authored catalogue records each supported variant/composition separately from the random-strategy compatibility catalogue.

Executable modes require every mode's `runtimeType`, exactly one safe default, and compatible free games for purchases. `costMultiplier`/labels/`isDefault` without runtime semantics remain metadata; `forcedFreeGames` without runtime opt-in is invalid. Base/ante selections persist. Buy-feature selection is consumed once at entry and resets to the default; another purchase requires a fresh action after feature completion. Original charged mode attribution remains available separately from current selection.

Generated CJS and TypeScript, exact descriptor extraction and real XLSX interchange retain these fields. The Mechanics workbook sheet uses `Mechanic` and `Configuration JSON` rows for extended configurations, preserving explicit retrigger policies; legacy free-game award sheets remain readable. Structural hashes include all mechanic and executable mode fields. Build conversions retain `build SOURCE --target TARGET`, explicit Save/Apply and new/empty destinations. WASM preserves Lock & Spin/jackpot histories; paid-grid outcome-library/Stake views reject those histories rather than erase them; generated games with these mechanics expose no paid-grid exact-enumeration constructor.

Custom collectors/triggers/aggregators, stake-dependent/random jackpot triggers, custom contributions or entry handlers, multi-tier selection, and shared/distributed progressives remain custom code. A descriptor states representable data; it cannot certify opaque collaborator behavior. Built-in restoration certification requires resolved built-in collaborators and a restorable nested seeded session. Sharing a mutable accumulating pool invalidates built-in certification.

### Authored modifiers

Generated CommonJS and TypeScript modules retain `mechanics.modifiers` verbatim
and assemble the shared `VideoSlotSession` modifier runtime. The effective-model
descriptor, extraction and XLSX Mechanics JSON rows preserve rule order, zero
factors and empty substitution lists. Changing rule order changes configuration
identity. Build any Blueprint using `mechanics.modifiers` with
`pokie build SOURCE --target tsPackage --out NEW_DIRECTORY`, then open that
package with `pokie PACKAGE`. Stateless modifiers retain exact enumeration;
sticky games explicitly lack independent-spin enumeration. See the
[math interface](math-modeling.md#authored-wilds-and-screen-modifiers).

## Feature chains with limits

See [cascades, respins and collections](feature-chains.md) for the declarative
interfaces, supported compositions, authoring/build/extraction/PAR workflow,
logical-round accounting, continuation and durability boundaries.

## Weighted bonus authoring

See [finite weighted bonus outcomes](weighted-bonus.md) for selection identity,
payout/duration units, authoring/interchange, restoration/replay, statistics and
custom-rule/target boundaries. The [launch support register](supported-mechanics.md)
maps every mandatory family separately from arbitrary custom callbacks.

### Definition comparison declarations

`pokie diff package-a package-b --comparison definition` and the public
`compareMathDefinitions` API use `getModelDescriptor()` through
`PackageBlueprintExtraction`, including asynchronous descriptors and owned
snapshot cleanup. A supported action authorizes attempting extraction; it does not
certify complete or executable model equivalence. Known partial fields remain
inspectable and opaque/custom boundaries never become identical by omission.

Version 1 descriptors may additionally declare `maxWinPolicy` at the descriptor
root. An undeclared custom cap policy is unknown; generated models establish no
runtime cap. This is evidence about the declared model, not a mechanism to install
or change payout caps. The exact declaration forms, schema, provenance/default
rules and limitations are documented in
[math-modeling.md](math-modeling.md#max-win-declaration-and-custom-boundary).


Extraction `status: "complete"` describes the declared model, separately from
Blueprint conversion eligibility. A declared max-win cap remains available for
comparison; a `declared` or explicitly `unknown` policy prevents extraction from
emitting a `blueprint`/`blueprintHash` and supplies `conversionDiagnostics` with
`max-win-policy-not-representable`. Both direct Blueprint publication and registry
plans for Blueprint, regenerated package, PAR and WASM refuse to discard it.
CLI build and Studio conversion preview/build share this registry boundary.
A declared absence (`type: "none"`) remains representable. This comparison
interface does not implement a payout cap. Explicit unsupported field trusted source
also overrides generated defaults and applies to descendants, including fields
inside arrays.

Feature and accounting analysis of a package is analysis of its declared model. It does not
instantiate custom sessions to infer a theorem. A complete descriptor, a
`sourceKind: "generated"` label, package-interface validity or restorable codec
cannot establish arbitrary TypeScript executable fidelity. Undeclared max-win
policy and unsupported nested collaborators remain unknown. Source-path
acquisition owns and releases its snapshot; a direct supplied game remains
caller-owned. See the feature and accounting check report for supported checks and limits.

See [finite same-type math optimization](optimization.md) for MathTarget units, policy validation, supported tuning interfaces, locks, results and explicit candidate publication.
