import {balanceMetricsFromView, describePaytableBalanceMetricRows, describePaytableBalanceScope} from "../../../cli/studio-client/src/domain/paytableBalance.js";
import type {StudioBlueprintMathPreviewView} from "../../../cli/studio-client/src/api/types.js";

function view({paidRtp = 0.8, totalRtp, hitFrequency = 0.2, volatility = 2, maxWin = 40, stake = 1}: {
    paidRtp?: number;
    totalRtp?: number;
    hitFrequency?: number;
    volatility?: number;
    maxWin?: number;
    stake?: number;
} = {}): Extract<StudioBlueprintMathPreviewView, {status: "ok"}> {
    return {
        status: "ok",
        modeName: "base",
        stake,
        outcomeCount: 100,
        totalWeight: 100,
        analysis: {
            rtp: paidRtp,
            hitFrequency,
            standardDeviation: volatility,
            maxWin,
            payoutDistribution: [],
        },
        contributions: {line: {entries: [], truncated: false}, symbol: {entries: [], truncated: false}},
        events: {entries: [], truncated: false},
        ...(totalRtp === undefined
            ? {}
            : {
                freeGamesRtp: {
                    status: "available",
                    baseRtp: paidRtp,
                    featureRtp: totalRtp - paidRtp,
                    totalRtp,
                    expectedFreeSpins: 3,
                    maxFreeGames: 50,
                },
            }),
    } as unknown as Extract<StudioBlueprintMathPreviewView, {status: "ok"}>;
}

describe("paytable balance metrics", () => {
    it("uses paid-spin RTP for a paid scope and total RTP for a whole-round scope", () => {
        const paid = balanceMetricsFromView(view({paidRtp: 0.8, totalRtp: 0.96}), "paid");
        const whole = balanceMetricsFromView(view({paidRtp: 0.8, totalRtp: 0.96}), "whole");
        expect(paid?.rtp).toBe(0.8);
        expect(whole?.rtp).toBe(0.96);
    });

    it("refuses a whole-round metric when free-games RTP is unavailable", () => {
        expect(balanceMetricsFromView(view(), "whole")).toBeUndefined();
    });

    it("labels before/after metrics and keeps whole-round shape caveats visible in the label", () => {
        const before = balanceMetricsFromView(view({paidRtp: 2.303683, totalRtp: 44.42012, hitFrequency: 0.378473, volatility: 5.135216, maxWin: 40}), "whole")!;
        const after = balanceMetricsFromView(view({paidRtp: 0.049451, totalRtp: 0.96, hitFrequency: 0.378473, volatility: 0.1109, maxWin: 0.86}), "whole")!;
        const rows = describePaytableBalanceMetricRows(before, after);
        expect(rows.map((row) => row.label)).toEqual([
            "RTP",
            "Hit frequency (paid spins)",
            "Volatility (paid spins, σ)",
            "Max win (paid spins, × bet)",
        ]);
        expect(rows[0]).toMatchObject({before: "4442.0120%", after: "96.0000%"});
        expect(describePaytableBalanceScope("whole")).toMatch(/free games/i);
        expect(describePaytableBalanceScope("paid")).toMatch(/paid spin/i);
    });
});
