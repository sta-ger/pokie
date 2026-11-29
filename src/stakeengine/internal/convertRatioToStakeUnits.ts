// Converts a ratio (a payoutMultiplier, or a raw currency amount already divided by the round's own stake)
// into Stake Engine's own integer unit convention: ratio * cost * 100. A decimal authoring value such as 8.97
// produces 896.9999999999999 in binary64 even though its exact decimal Stake value is 897. The conversion
// therefore accepts a result only when it is an integer or lies within a small binary64 representation
// tolerance of one; it never applies arbitrary or user-visible rounding. Anything farther from an integer
// (for example 0.001 * 1 * 100 = 0.1) is rejected so callers can refuse the export instead of silently losing
// precision. Shared by StakeEngineExportValidator (checking each outcome's record.payoutMultiplier before
// anything is built) and StakeEngineRoundEventsProjector (converting each event's own win amount/payout
// multiplier the same way), so the two can never silently disagree on units.
export function convertRatioToStakeUnits(ratio: number, cost: number): number | undefined {
    if (!Number.isFinite(ratio) || ratio < 0 || !Number.isFinite(cost) || cost <= 0) return undefined;
    const converted = ratio * cost * 100;
    // Underflow is not a representable zero payout for a nonzero native ratio.
    if (ratio !== 0 && converted === 0) return undefined;
    if (Number.isSafeInteger(converted) && converted >= 0) return converted;
    const rounded = Math.round(converted);
    if (!Number.isSafeInteger(rounded) || rounded < 0) return undefined;
    // Eight ulps is wider than one multiply/add rounding step yet far below half a Stake unit, so a real
    // fractional value (0.1, 0.5, 1e-7 units) can never be promoted to an integer by this tolerance.
    const tolerance = 8 * Number.EPSILON * Math.max(1, Math.abs(converted));
    return Math.abs(converted - rounded) <= tolerance ? rounded : undefined;
}
