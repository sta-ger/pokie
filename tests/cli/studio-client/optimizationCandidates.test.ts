import {suggestTunableCandidates} from "../../../cli/studio-client/src/domain/optimizationCandidates.js";
import type {GameModelProjection, StudioExactMathView} from "../../../cli/studio-client/src/api/types.js";

function modelWithA3(): GameModelProjection {
    return {
        paytable: {status: "available", data: [{symbolId: "A", matchCount: 3, payout: 8}]},
    } as unknown as GameModelProjection;
}

function exactMath({paidRtp = 0.8, totalRtp, contribution = 0.1}: {paidRtp?: number; totalRtp?: number; contribution?: number} = {}): StudioExactMathView {
    return {
        status: "ok",
        modeName: "base",
        libraryDir: "library",
        libraryId: "lib",
        libraryHash: "hash",
        outcomeCount: 100,
        totalWeight: 100,
        stake: 1,
        generatedAt: "2026-11-28T00:00:00.000Z",
        analysis: {
            rtp: paidRtp,
            hitFrequency: 0.2,
            standardDeviation: 2,
            maxWin: 10,
            payoutDistribution: [],
        },
        contributions: {
            line: {entries: [], truncated: false},
            symbol: {entries: [], truncated: false},
        },
        events: {
            entries: [{
                kind: "line",
                key: "A-3",
                label: "A × 3",
                winType: "line",
                winId: "A-3",
                symbolId: "A",
                matchCount: 3,
                probability: 0.1,
                rtpContribution: contribution,
                outcomeCount: 10,
            }],
            truncated: false,
        },
        ...(totalRtp === undefined
            ? {}
            : {
                freeGamesRtp: {
                    status: "available",
                    baseRtp: paidRtp,
                    featureRtp: totalRtp - paidRtp,
                    totalRtp,
                    expectedFreeSpins: 3,
                    maxFreeGames: 25,
                },
            }),
    } as StudioExactMathView;
}

describe("optimization candidate suggestion", () => {
    it("estimates the next paytable value from its exact RTP contribution", () => {
        const suggestion = suggestTunableCandidates({
            path: "/paytable/A/3",
            target: {metric: "rtp", unit: "ratio", value: 0.9, tolerance: {kind: "absolute", value: 0.005}},
            scope: "paid-entry",
            model: modelWithA3(),
            exactMath: exactMath(),
        });
        expect(suggestion?.source).toBe("exact-contribution");
        expect(suggestion?.values).toContain(16);
        expect(suggestion?.values).toContain(8);
        expect(suggestion?.estimate).toBe(16);
        expect(suggestion?.note).toMatch(/exact RTP contribution/i);
    });

    it("scales the contribution through free games for a whole-round target", () => {
        const suggestion = suggestTunableCandidates({
            path: "/paytable/A/3",
            target: {metric: "rtp", unit: "ratio", value: 0.95, tolerance: {kind: "absolute", value: 0.005}},
            scope: "logical-round",
            model: modelWithA3(),
            exactMath: exactMath({paidRtp: 0.8, totalRtp: 0.9}),
            rounding: 1,
        });
        expect(suggestion?.source).toBe("exact-contribution");
        // 8 × (1 + (0.95 − 0.90) / (0.10 × 0.90/0.80)) ≈ 11.56 → whole-number ladder around 12.
        expect(suggestion?.values).toContain(12);
    });

    it("keeps a fractional exact estimate in the suggested ladder", () => {
        const suggestion = suggestTunableCandidates({
            path: "/paytable/A/3",
            target: {metric: "rtp", unit: "ratio", value: 0.91, tolerance: {kind: "absolute", value: 0.001}},
            scope: "paid-entry",
            model: modelWithA3(),
            exactMath: exactMath({paidRtp: 0.9, contribution: 0.1}),
        });
        expect(suggestion?.source).toBe("exact-contribution");
        expect(suggestion?.estimate).toBe(8.8);
        expect(suggestion?.values).toContain(8.8);
    });

    it("rounds suggestions to the producer-selected paytable precision", () => {
        const suggest = (rounding: 1 | 0.5 | 0.1 | 0.01) => suggestTunableCandidates({
            path: "/paytable/A/3",
            target: {metric: "rtp", unit: "ratio", value: 0.902375, tolerance: {kind: "absolute", value: 0.001}},
            scope: "paid-entry",
            model: modelWithA3(),
            exactMath: exactMath({paidRtp: 0.9, contribution: 0.1}),
            rounding,
        });
        // 8 × (1 + 0.002375 / 0.1) = 8.19.
        expect(suggest(1)?.estimate).toBe(8);
        expect(suggest(0.5)?.estimate).toBe(8);
        expect(suggest(0.1)?.estimate).toBe(8.2);
        expect(suggest(0.01)?.estimate).toBe(8.19);
        expect(suggest(0.01)?.values).toContain(8.19);
    });

    it("offers a broad range when exact math is missing", () => {
        const suggestion = suggestTunableCandidates({
            path: "/paytable/A/3",
            target: {metric: "rtp", unit: "ratio", value: 0.9, tolerance: {kind: "absolute", value: 0.005}},
            scope: "paid-entry",
            model: modelWithA3(),
            exactMath: undefined,
        });
        expect(suggestion?.source).toBe("broad-range");
        expect(suggestion?.values).toEqual([8, 9, 10, 13, 16, 24]);
    });

    it("explains when one field's contribution cannot close a large RTP gap", () => {
        const suggestion = suggestTunableCandidates({
            path: "/paytable/A/3",
            target: {metric: "rtp", unit: "ratio", value: 0.5, tolerance: {kind: "absolute", value: 0.005}},
            scope: "paid-entry",
            model: modelWithA3(),
            exactMath: exactMath(),
        });
        expect(suggestion?.source).toBe("broad-range");
        expect(suggestion?.note).toMatch(/smaller than the requested move/i);
    });

    it("does not pretend an exact contribution applies to a non-RTP target", () => {
        const suggestion = suggestTunableCandidates({
            path: "/paytable/A/3",
            target: {metric: "volatility", unit: "standardDeviation", value: 3, tolerance: {kind: "absolute", value: 0.1}},
            scope: "paid-entry",
            model: modelWithA3(),
            exactMath: exactMath(),
        });
        expect(suggestion?.source).toBe("broad-range");
    });
});
