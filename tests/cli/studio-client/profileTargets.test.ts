import {
    evaluateProfileTargets,
    parseProfileTargets,
    profileTargetsStorageKey,
    type ProfileMetricValues,
} from "../../../cli/studio-client/src/domain/profileTargets.js";

const good: ProfileMetricValues = {
    rtpPct: 96,
    hitFrequencyPct: 30,
    volatility: 2.5,
    maxWinBet: 1200,
    scope: "exact whole-round math",
};

describe("producer profile targets", () => {
    it("keeps an empty profile unset instead of claiming a pass", () => {
        const result = evaluateProfileTargets({}, good);
        expect(result.status).toBe("unset");
        expect(result.checks).toEqual([]);
    });

    it("passes every configured target when the current profile is inside it", () => {
        const result = evaluateProfileTargets({
            rtpPct: 96,
            rtpTolerancePp: 0.5,
            hitFrequencyMinPct: 25,
            hitFrequencyMaxPct: 35,
            volatilityMin: 1.5,
            volatilityMax: 3,
            maxWinMinBet: 1000,
        }, good);
        expect(result.status).toBe("pass");
        expect(result.checks.map((check) => check.status)).toEqual(["pass", "pass", "pass", "pass"]);
    });

    it("fails outside a target and never hides an unavailable metric", () => {
        const failed = evaluateProfileTargets({rtpPct: 96, rtpTolerancePp: 0.1}, {...good, rtpPct: 98});
        expect(failed.status).toBe("fail");
        expect(failed.checks[0]?.status).toBe("fail");
        const unavailable = evaluateProfileTargets({maxWinMinBet: 1000}, {...good, maxWinBet: undefined});
        expect(unavailable.status).toBe("incomplete");
        expect(unavailable.checks[0]?.status).toBe("unavailable");
    });

    it("rejects malformed ranges and normalizes partial saved targets", () => {
        expect(parseProfileTargets({hitFrequencyMinPct: 40, hitFrequencyMaxPct: 20})).toBeUndefined();
        expect(parseProfileTargets({volatilityMin: 4, volatilityMax: 2})).toBeUndefined();
        expect(parseProfileTargets({rtpPct: 96, hitFrequencyMinPct: 25})).toEqual({rtpPct: 96, hitFrequencyMinPct: 25});
        expect(parseProfileTargets({rtpPct: "96"})).toBeUndefined();
    });

    it("keys local targets by the exact project identity", () => {
        expect(profileTargetsStorageKey("/tmp/game/blueprint.json")).toContain("/tmp/game/blueprint.json");
    });
});
