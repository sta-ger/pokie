import type {RandomNumberGenerating} from "../session/videoslot/combinations/RandomNumberGenerating.js";
import type {GameMechanicFeature} from "./GameMechanicFeature.js";
import type {RandomGameBlueprintMechanics} from "./RandomGameBlueprintMechanics.js";
import type {RandomGameBlueprintStrategy} from "./RandomGameBlueprintStrategy.js";
import type {ReelStripGenerationSpec} from "./ReelStripGenerationSpec.js";

// A fixed pool of ordinary line-pay symbol ids (the same convention as createStarterGameBlueprint.ts and the
// sample-slot test fixture) -- large enough for the widest symbol count this strategy ever picks
// (see MAX_SYMBOLS_EXCLUSIVE below).
const SYMBOL_POOL = ["A", "K", "Q", "J", "10", "9", "8", "7"];

const MIN_REELS = 3;
const MAX_REELS_EXCLUSIVE = 7; // 3..6
const MIN_ROWS = 3;
const MAX_ROWS_EXCLUSIVE = 5; // 3..4
const MIN_SYMBOLS = 5;
const MAX_SYMBOLS_EXCLUSIVE = SYMBOL_POOL.length + 1; // 5..8

const DEFAULT_AVAILABLE_BETS = [1, 2, 5, 10];

// Upper bound (exclusive) for a per-reel reelStripGeneration seed -- the same range
// RandomGameBlueprintGenerator.mintSeed() draws an unseeded top-level seed from, kept here too so a
// per-reel seed is always a plain, comfortably-safe-integer positive seed.
const MAX_REEL_SEED_EXCLUSIVE = 0x7fffffff;

// Produces a first-class, always-valid mechanic set: reels/rows/symbols/paytable/paylines/
// reelStripGeneration (and nothing else -- no wilds/scatters/winModel/mechanics/betModes/reelStrips/
// symbolWeights), the same line-pay shape as createStarterGameBlueprint.ts, just randomized. Its reel
// weighting is expressed as one independent, already-resolved-shape "generated" entry per reel (see
// buildReelStripGeneration below) rather than a single flat symbolWeights map: every reel's own strip
// content can be inspected directly off the blueprint (via resolveReelStripGeneration/
// writeReelStrips, or "pokie build --dry-run") without first running it through the engine's
// implicit runtime weighting, and re-resolving the same blueprint always reproduces the exact same
// strips (each entry's own "seed" is drawn deterministically from the strategy's own `random`).
// Three design choices keep it warning-free under GameBlueprintValidator by construction, not by luck:
//   - every symbol's payout schedule runs from 3-of-a-kind up to "reels", strictly increasing with
//     match count (never triggers "non-monotonic"/"missing-base-payout"/"frequent-low-match"), and
//     its entry-tier (3-of-a-kind) multiplier stays under the "generous entry payout" threshold of 10;
//   - reel weight is the exact inverse of pay rank (the best-paying symbol is always the rarest), so
//     "weighting-pay-mismatch" can never fire, and with 5-8 symbols no single one exceeds ~33% of the
//     total weight (well under the 40% "dominant symbol" threshold) -- see the class-level test suite
//     for the arithmetic this relies on. Every reel repeats the exact same ratio, so this holds
//     identically whether GameBlueprintValidator reads it as a flat map or sums it across reels;
//   - each reel's generation "length" is the exact sum of the weights themselves, so converting weights
//     into occurrence counts needs no rounding to land on those exact counts (see
//     LargestRemainderReelStripSymbolWeightsConverter, which ReelStripGenerator.generateFromSymbolWeights
//     already runs this through).
// Paylines are generated explicitly: the old one-line-per-row default paid around 20-45% RTP for the
// larger symbol sets, which made "structurally valid" read as "economically nonsensical". The strategy
// chooses enough distinct rows-per-reel patterns (and a small proportional payout scale) to land near a
// normal ~96% RTP, while keeping the entry-tier multiplier under the generator/validator thresholds.
export class DefaultRandomGameBlueprintStrategy implements RandomGameBlueprintStrategy {
    private static readonly TARGET_RTP = 0.96;
    private static readonly MAX_ENTRY_MULTIPLIER = 9.9;

    public readonly name = "default-line-pay";
    public readonly features: readonly GameMechanicFeature[] = ["paylines", "reelStripGeneration"];

    public build(random: RandomNumberGenerating): RandomGameBlueprintMechanics {
        const reels = random.getRandomInt(MIN_REELS, MAX_REELS_EXCLUSIVE);
        const rows = random.getRandomInt(MIN_ROWS, MAX_ROWS_EXCLUSIVE);
        const symbolCount = random.getRandomInt(MIN_SYMBOLS, MAX_SYMBOLS_EXCLUSIVE);
        const symbols = this.pickSymbols(random, symbolCount);

        const paytable: Record<string, Record<string, number>> = {};
        const symbolWeights: Record<string, number> = {};
        symbols.forEach((symbolId, rank) => {
            // rank 0 is dealt first and pays the most, but also lands the least often (weight 1 of
            // symbols.length) -- see the class doc comment for why that keeps every weighting/pay-
            // tiering quality check satisfied for any symbols.length this strategy picks.
            const entryMultiplier = symbols.length - rank;
            const payouts: Record<string, number> = {};
            for (let matchCount = 3; matchCount <= reels; matchCount++) {
                payouts[String(matchCount)] = entryMultiplier * (matchCount - 2);
            }
            paytable[symbolId] = payouts;
            symbolWeights[symbolId] = rank + 1;
        });

        const allPaylines = this.allPaylines(rows, reels);
        const lineRtp = this.expectedLineRtp(paytable, symbolWeights, reels);
        let lineCount = lineRtp > 0
            ? Math.min(allPaylines.length, Math.max(rows, Math.round(DefaultRandomGameBlueprintStrategy.TARGET_RTP / lineRtp)))
            : Math.min(rows, allPaylines.length);
        let scale = lineRtp > 0 ? DefaultRandomGameBlueprintStrategy.TARGET_RTP / (lineRtp * lineCount) : 1;
        const maxEntry = Math.max(...Object.values(paytable).map((payouts) => Number(Object.values(payouts)[0])));
        while (maxEntry * scale >= DefaultRandomGameBlueprintStrategy.MAX_ENTRY_MULTIPLIER && lineCount < allPaylines.length) {
            lineCount += 1;
            scale = DefaultRandomGameBlueprintStrategy.TARGET_RTP / (lineRtp * lineCount);
        }
        this.scalePaytable(paytable, scale);

        const reelStripGeneration = this.buildReelStripGeneration(random, reels, symbolWeights);
        const paylines = this.pickPaylines(random, allPaylines, lineCount);

        return {reels, rows, symbols, paytable, paylines, reelStripGeneration, availableBets: DEFAULT_AVAILABLE_BETS};
    }

    // Analytic expected RTP for one line, under the generated per-reel symbol distribution. Each reel's
    // stop is uniform over its generated strip, so a line's symbols are independent across reels. The
    // exact expected value of a run is therefore sum over symbols and match lengths of
    // payout(k) * p^k * (1-p) (with no trailing miss at the final reel).
    private expectedLineRtp(paytable: Record<string, Record<string, number>>, symbolWeights: Record<string, number>, reels: number): number {
        const totalWeight = Object.values(symbolWeights).reduce((sum, weight) => sum + weight, 0);
        if (!(totalWeight > 0)) return 0;
        let rtp = 0;
        for (const [symbol, payouts] of Object.entries(paytable)) {
            const probability = (symbolWeights[symbol] ?? 0) / totalWeight;
            for (let matchCount = 3; matchCount <= reels; matchCount++) {
                const payout = payouts[String(matchCount)] ?? 0;
                rtp += payout * probability ** matchCount * (matchCount === reels ? 1 : 1 - probability);
            }
        }
        return rtp;
    }

    private scalePaytable(paytable: Record<string, Record<string, number>>, scale: number): void {
        if (!Number.isFinite(scale) || scale <= 0) return;
        for (const payouts of Object.values(paytable)) {
            for (const matchCount of Object.keys(payouts)) {
                payouts[matchCount] = Math.round(payouts[matchCount]! * scale * 100) / 100;
            }
        }
    }

    // Every row-index tuple is a valid payline for any rows/reels in this strategy's ranges. Enumerating
    // them is cheap (at most 4^6 = 4096) and guarantees distinct lines without a collision loop.
    private allPaylines(rows: number, reels: number): number[][] {
        let lines: number[][] = [[]];
        for (let reel = 0; reel < reels; reel++) {
            const next: number[][] = [];
            for (const line of lines) for (let row = 0; row < rows; row++) next.push([...line, row]);
            lines = next;
        }
        return lines;
    }

    private pickPaylines(random: RandomNumberGenerating, allPaylines: number[][], count: number): number[][] {
        const lines = [...allPaylines];
        for (let i = lines.length - 1; i > 0; i--) {
            const j = random.getRandomInt(0, i + 1);
            [lines[i], lines[j]] = [lines[j], lines[i]];
        }
        return lines.slice(0, Math.max(1, Math.min(count, lines.length)));
    }

    private pickSymbols(random: RandomNumberGenerating, count: number): string[] {
        const pool = [...SYMBOL_POOL];
        for (let i = pool.length - 1; i > 0; i--) {
            const j = random.getRandomInt(0, i + 1);
            [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        return pool.slice(0, count);
    }

    // One independent "generated" entry per reel, each targeting the exact same symbol:weight ratio
    // (see the class doc comment for why that keeps every weighting quality check satisfied) -- only
    // each reel's own "seed" differs, drawn from `random` itself so the whole blueprint (including
    // every reel's exact strip content) stays fully reproducible from the strategy's own top-level
    // seed alone.
    private buildReelStripGeneration(random: RandomNumberGenerating, reels: number, symbolWeights: Record<string, number>): ReelStripGenerationSpec[] {
        const length = Object.values(symbolWeights).reduce((sum, weight) => sum + weight, 0);
        return Array.from({length: reels}, () => ({
            type: "generated" as const,
            length,
            symbolWeights,
            seed: random.getRandomInt(0, MAX_REEL_SEED_EXCLUSIVE),
        }));
    }
}
