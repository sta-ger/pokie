import type {StakeEngineEventClassifying} from "../StakeEngineEventClassifying.js";
import type {StakeEngineOutcomeRecord} from "../StakeEngineOutcomeRecord.js";
import type {
    StakeEngineStandaloneEventCategoryBreakdown,
    StakeEngineStandaloneExactDecimal,
    StakeEngineStandaloneModeAnalysis,
} from "../StakeEngineStandaloneAnalysis.js";

const ZERO = BigInt(0);
const UINT64_MAX = BigInt("18446744073709551615");
const TEN = BigInt(10);

type PayoutBucketState = {
    readonly weight: bigint;
    readonly ratio: number | undefined;
    readonly ratioAgrees: boolean;
};

// One pass over a mode's outcomes, retaining only the small aggregates the public analysis actually
// exposes: exact payout buckets and exact event-category weights. The streaming Stake reader feeds this
// one book line at a time, while StakeEngineStandaloneAnalyzer feeds it its already-loaded array -- both
// therefore share the exact same formulas and formatting.
export class StakeEngineStandaloneModeAccumulator {
    private readonly classifier: StakeEngineEventClassifying;
    private readonly payoutBuckets = new Map<number, PayoutBucketState>();
    private readonly occurrenceWeightByCategory = new Map<string, bigint>();
    private readonly occurrenceCountWeightByCategory = new Map<string, bigint>();
    private totalWeight = ZERO;
    private outcomeCount = 0;
    private nonInvertibleRatioCount = 0;

    constructor(classifier: StakeEngineEventClassifying) {
        this.classifier = classifier;
    }

    public add(outcome: StakeEngineOutcomeRecord): void {
        const weight = this.weightAsBigInt(outcome.weight);
        this.totalWeight += weight;
        this.outcomeCount++;
        if (outcome.ratio === undefined) this.nonInvertibleRatioCount++;

        const existing = this.payoutBuckets.get(outcome.payoutMultiplier);
        if (existing === undefined) {
            this.payoutBuckets.set(outcome.payoutMultiplier, {weight, ratio: outcome.ratio, ratioAgrees: true});
        } else {
            this.payoutBuckets.set(outcome.payoutMultiplier, {
                weight: existing.weight + weight,
                ratio: existing.ratio,
                ratioAgrees: existing.ratioAgrees && existing.ratio === outcome.ratio,
            });
        }

        const countByCategory = new Map<string, number>();
        for (const event of outcome.events) {
            const category = this.classifier.classify(event).category;
            countByCategory.set(category, (countByCategory.get(category) ?? 0) + 1);
        }
        for (const [category, count] of countByCategory) {
            this.occurrenceWeightByCategory.set(category, (this.occurrenceWeightByCategory.get(category) ?? ZERO) + weight);
            this.occurrenceCountWeightByCategory.set(category, (this.occurrenceCountWeightByCategory.get(category) ?? ZERO) + weight * BigInt(count));
        }
    }

    public finish(modeName: string, cost: number): StakeEngineStandaloneModeAnalysis {
        if (this.totalWeight <= ZERO) {
            throw new Error(`Standalone mode "${modeName}" must have a positive total weight.`);
        }

        const entries = Array.from(this.payoutBuckets.entries()).sort(([a], [b]) => a - b);
        const effectiveRatio = (payoutMultiplier: number, ratio: number | undefined): number =>
            ratio ?? payoutMultiplier / cost / 100;
        const anchor = entries.reduce((min, [payout, bucket]) => Math.min(min, effectiveRatio(payout, bucket.ratio)), effectiveRatio(entries[0][0], entries[0][1].ratio));
        const rtp = anchor + entries.reduce(
            (sum, [payout, bucket]) => sum + this.probabilityAsNumber(bucket.weight, this.totalWeight) * (effectiveRatio(payout, bucket.ratio) - anchor),
            0,
        );
        if (!Number.isFinite(rtp)) {
            throw new Error("Standalone weighted average is not finite.");
        }
        const hitFrequency = entries.reduce(
            (sum, [payout, bucket]) => sum + (payout > 0 ? this.probabilityAsNumber(bucket.weight, this.totalWeight) : 0),
            0,
        );
        const zeroWinFrequency = entries.reduce(
            (sum, [payout, bucket]) => sum + (payout === 0 ? this.probabilityAsNumber(bucket.weight, this.totalWeight) : 0),
            0,
        );
        const variance = entries.reduce(
            (sum, [payout, bucket]) => sum + this.probabilityAsNumber(bucket.weight, this.totalWeight) * (effectiveRatio(payout, bucket.ratio) - rtp) ** 2,
            0,
        );
        if (!Number.isFinite(variance)) {
            throw new Error("Standalone weighted average is not finite.");
        }

        const maxPayoutMultiplier = entries.reduce((max, [payout]) => Math.max(max, payout), 0);
        const maxBucket = entries.find(([payout]) => payout === maxPayoutMultiplier);
        const maxRatio = maxBucket === undefined ? 0 : effectiveRatio(maxBucket[0], maxBucket[1].ratio);
        const maxWinProbability = maxBucket === undefined ? 0 : this.probabilityAsNumber(maxBucket[1].weight, this.totalWeight);

        return {
            modeName,
            cost,
            outcomeCount: this.outcomeCount,
            totalWeight: this.displayExactInteger(this.totalWeight),
            rtp,
            hitFrequency,
            zeroWinFrequency,
            variance,
            standardDeviation: Math.sqrt(variance),
            maxPayoutMultiplier,
            maxRatio,
            maxWinProbability,
            nonInvertibleRatioCount: this.nonInvertibleRatioCount,
            payoutDistribution: entries.map(([payoutMultiplier, bucket]) => ({
                payoutMultiplier,
                weight: this.displayExactInteger(bucket.weight),
                ratio: bucket.ratioAgrees ? bucket.ratio : payoutMultiplier / cost / 100,
                probability: this.displayFraction(bucket.weight, this.totalWeight),
            })),
            eventClassificationBreakdown: this.buildEventClassificationBreakdown(),
        };
    }

    private buildEventClassificationBreakdown(): StakeEngineStandaloneEventCategoryBreakdown[] {
        return Array.from(this.occurrenceWeightByCategory.keys())
            .sort()
            .map((category) => ({
                category,
                occurrenceFrequency: this.displayFraction(this.occurrenceWeightByCategory.get(category) as bigint, this.totalWeight),
                averageOccurrencesPerOutcome: this.displayFraction(this.occurrenceCountWeightByCategory.get(category) as bigint, this.totalWeight),
            }));
    }

    private weightAsBigInt(weight: StakeEngineOutcomeRecord["weight"]): bigint {
        if (typeof weight === "bigint") {
            if (weight > ZERO && weight <= UINT64_MAX) {
                return weight;
            }
            throw new Error(`Standalone outcome weight must be a positive uint64 bigint; got ${weight}.`);
        }
        if (!Number.isSafeInteger(weight) || weight <= 0) {
            throw new Error(`Standalone outcome weight must be a positive uint64 bigint or safe integer; got ${weight}.`);
        }
        return BigInt(weight);
    }

    private displayExactInteger(value: bigint): StakeEngineStandaloneExactDecimal {
        return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
    }

    // Form at least 21 significant decimal digits with exact integer division, then round once into binary64.
    // Scaling follows the fraction's magnitude: there is no fixed absolute probability cutoff, and
    // common weight scaling produces identical doubles (including terminating decimals such as 0.1).
    private probabilityAsNumber(numerator: bigint, denominator: bigint): number {
        if (denominator <= ZERO) {
            throw new Error("Standalone probability requires a positive total weight.");
        }
        if (numerator === ZERO) return 0;
        const scale = 21 + denominator.toString().length - numerator.toString().length;
        const significand = numerator * BigInt("1" + "0".repeat(scale)) / denominator;
        return Number(`${significand}e-${scale}`);
    }

    // A decimal result can be represented exactly only when its reduced denominator factors into 2s and 5s. For
    // large totals, expose a deterministic decimal capped at 40 fractional digits, including terminating
    // fractions needing more digits. Integer accounting is exact; numeric moments are approximate.
    private displayFraction(numerator: bigint, denominator: bigint): StakeEngineStandaloneExactDecimal {
        if (numerator <= BigInt(Number.MAX_SAFE_INTEGER) && denominator <= BigInt(Number.MAX_SAFE_INTEGER)) {
            return this.probabilityAsNumber(numerator, denominator);
        }
        const whole = numerator / denominator;
        let remainder = numerator % denominator;
        if (remainder === ZERO) {
            return whole.toString();
        }
        let decimals = "";
        for (let index = 0; index < 40 && remainder !== ZERO; index += 1) {
            remainder *= TEN;
            decimals += (remainder / denominator).toString();
            remainder %= denominator;
        }
        return `${whole.toString()}.${decimals}`;
    }
}
