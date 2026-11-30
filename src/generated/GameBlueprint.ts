import type {FeatureChains} from "../session/videoslot/authored/FeatureChains.js";
import type {ScreenModifiers} from "../session/videoslot/modifiers/ScreenModifiers.js";
import type {WeightedSequenceVariant} from "../session/videoslot/combinations/WeightedSequenceVariant.js";
import type {ScreenGeometry} from "../session/videoslot/coordinates/ScreenGeometry.js";
import type {BetMode} from "../gamepackage/BetMode.js";
import type {ReelStripGenerationSpec} from "./ReelStripGenerationSpec.js";

// Bumped only if the GameBlueprint JSON shape itself changes in a way older tooling couldn't parse.
// Stamped into generated output (see GameBuildInfo) so a generated package records which shape of
// blueprint it was built from; it is not read back from blueprint JSON files.
export const GAME_BLUEPRINT_SCHEMA_VERSION = 1;

export type GameBlueprintInfo = {
    id: string;
    name: string;
    version: string;
    description?: string;
    author?: string;
};

// How wins are evaluated. Omit (or {type: "lines"}) for today's default: paylines + Paytable, via
// VideoSlotConfig's own default win calculator -- unchanged behavior for every existing blueprint.
// "ways"/"clusters" opt into WaysWinCalculator/ClusterWinCalculator (see GamePackageGenerator);
// "paylines" is ignored (a validator warning, not an error) when either is chosen.
export type GameBlueprintWinModel =
    | {type: "lines"}
    | {type: "ways"}
    | {type: "clusters"; minimumClusterSize?: number};

// A cap of 1,000 is deliberately far above normal authored awards while keeping the exact
// capped-RTP derivation bounded in time and memory.
export const MAX_FREE_GAMES_CAP = 1_000;

// One scatter-triggered free games award. "scatterSymbol" must be one of blueprint.scatters.
// "awardsByCount" mirrors paytable's shape: matchCount (as a string key) -> free games awarded.
// "maxFreeGames", when present, caps the total free games in one feature (initial award plus every
// additive retrigger). It makes feature termination provable and keeps a supercritical retrigger
// series finite.
export type GameBlueprintFreeGames = {
    scatterSymbol: string;
    awardsByCount: Record<string, number>;
    retriggerPolicy?: "additive";
    maxFreeGames?: number;
};

export type GameBlueprintLockAndSpin = {
    minimumCount: number;
    initialRespins: number;
    retriggerPolicy: "reset-on-new-lock";
    symbolEffects: Record<string, {kind: "value"; amount: number} | {kind: "multiplier"; factor: number}>;
    payout: {type: "sum-with-multiplier"; amountsAreBetMultiples: boolean};
};

export type GameBlueprintJackpot = {
    pool: {id: string; type: "fixed"; amount: number} | {id: string; type: "accumulating"; seedValue: number};
    contribution: {type: "percentage"; percentage: number};
    trigger: {type: "symbol-count"; symbolId: string; minimumCount: number};
    award: "single-tier";
};

export type GameBlueprintMechanics = FeatureChains & {
    modifiers?: ScreenModifiers;
    freeGames?: GameBlueprintFreeGames;
    lockAndSpin?: GameBlueprintLockAndSpin;
    jackpot?: GameBlueprintJackpot;
};

/**
 * Whole-paid-round payout cap, expressed in bet multiples. The generated session caps the total
 * credited payout of one paid round (including free spins and other feature settlement) and the
 * Studio math paths see the same capped result. This is a game rule, not a market-side post-process.
 */
export type GameBlueprintMaxWin = {
    value: number;
    unit: "betMultiple";
};

// The minimal vertical-slice authoring format for "pokie build": reels/rows, symbols, paylines,
// paytable, and reel strips/weights for a standard line-pay video slot. Optional fields fall back
// to VideoSlotConfig's own defaults (horizontal paylines, the built-in weighted reel generator).
export type GameBlueprint = {
    info: GameBlueprintInfo;
    reels: number;
    rows: number;
    /** rows describes discrete visible cells; paylines are evaluation-local. */
    screenGeometry?: ScreenGeometry;
    symbols: string[];
    wilds?: string[];
    scatters?: string[];
    // Row index (0-based, top row first) per reel. Line "0" spans row 0 across every reel, etc.
    // Omit to use VideoSlotConfig's default (one horizontal line per row).
    paylines?: number[][];
    // symbolId -> matchCount (as a string key, since JSON object keys are always strings) -> bet
    // multiplier, applied across every configured bet — see Paytable.setPayoutForSymbol.
    /** Complete authored multipliers: omissions pay zero; explicit zero remains an entry. */
    paytable: Record<string, Record<string, number>>;
    // One strip (an ordered array of symbol ids) per reel. Takes precedence over reelStripGeneration
    // and symbolWeights. Unchanged since before reelStripGeneration existed.
    reelStrips?: string[][];
    /** Runtime whole-sequence alternatives; exclusive with other authored reel sources. */
    reelSequences?: ({type: "exact"; symbols: string[]} | {type: "weighted"; variants: WeightedSequenceVariant[]})[];
    // Per-reel build-time alternative to a literal reelStrips: one entry per reel (must have exactly
    // "reels" entries), each independently either {type: "literal", strip} — the same data a
    // reelStrips entry would hold — or {type: "generated", ...} — that reel's own, fully independent
    // ReelStripGenerationConfig, run through the existing ReelStripGenerator (see
    // resolveReelStripGeneration.ts). Literal and generated reels freely mix within one blueprint.
    // Mutually exclusive with reelStrips (an error if both are set); takes precedence over
    // symbolWeights. The generated package stores the resulting exact strips as plain reelStrips —
    // the runtime game module never depends on the generation API.
    reelStripGeneration?: ReelStripGenerationSpec[];
    // symbolId -> relative count, applied uniformly (independently shuffled) to every reel. Ignored
    // when reelStrips or reelStripGeneration is present. Omit all three for the engine's built-in
    // default weighting.
    symbolWeights?: Record<string, number>;
    availableBets?: number[];
    winModel?: GameBlueprintWinModel;
    /** Optional whole-paid-round payout cap; absent means no authored runtime cap. */
    maxWin?: GameBlueprintMaxWin;
    mechanics?: GameBlueprintMechanics;
    // Selectable bet modes (e.g. base game, ante bet, buy-the-feature). Always exposed via the
    // optional PokieGame.getBetModes() as declarative data; additionally wired into a real,
    // bet-mode-aware generated session ONLY when every mode's runtimeType is set and the whole array
    // validates cleanly -- see BetMode's own doc comment and resolveBetModeCodegenWiring.ts.
    betModes?: BetMode[];
};
