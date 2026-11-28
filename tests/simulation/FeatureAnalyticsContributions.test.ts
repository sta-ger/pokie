import {analyticsEnvelope, featureAnalyticsStatistics, observeFeatureAnalytics} from "../../src/simulation/FeatureAnalytics.js";
import {describeFeatureAnalytics} from "../../src/simulation/describeFeatureAnalytics.js";

describe("Feature analytics component conservation", () => {
    test("keeps a custom component's metadata source visible in the human report", () => {
        const analytics = observeFeatureAnalytics(1, 3, {
            envelope: analyticsEnvelope(null, false, true),
            source: "test-source",
            logicalEntry: true,
            logicalCompletion: true,
            carriedSubround: false,
            cascadeSteps: 0,
            components: [
                {type: "line", id: "0", symbol: "A", amount: 2, partition: "base"},
                {type: "legacy", id: "legacy-total", symbol: null, amount: 1, partition: "feature", source: "lucky-streak"},
            ],
            features: [],
        });
        expect(Object.values(analytics.components)).toContainEqual(expect.objectContaining({type: "legacy", source: "lucky-streak", amount: 1}));
        expect(describeFeatureAnalytics(featureAnalyticsStatistics(analytics)).join("\n")).toContain("Custom win (lucky-streak)");
    });

    test("explains how a custom payout must enter getWinEvaluationResult()", () => {
        expect(() => observeFeatureAnalytics(1, 1, {
            envelope: analyticsEnvelope(),
            source: "test-source",
            logicalEntry: true,
            logicalCompletion: true,
            carriedSubround: false,
            cascadeSteps: 0,
            components: [{type: "line", id: "0", symbol: "A", amount: 0.5, partition: "base"}],
            features: [],
        })).toThrow(/getWinEvaluationResult.*LegacyWinComponent/);
    });
});
