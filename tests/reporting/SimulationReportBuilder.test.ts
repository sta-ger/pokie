import {PokieGameInfo} from "../../src/gamepackage/PokieGameInfo.js";
import {SimulationReportBuilder} from "../../src/reporting/SimulationReportBuilder.js";
import {SimulationAccumulator} from "../../src/simulation/SimulationAccumulator.js";
import {analyticsEnvelope, emptyFeatureAnalytics, featureAnalyticsStatistics} from "../../src/simulation/FeatureAnalytics.js";

describe("SimulationReportBuilder", () => {
    const gameInfo: PokieGameInfo = {id: "sample-slot", name: "Sample Slot", version: "0.1.0"};

    test("maps gameInfo id/name/version into the report's game field, dropping other gameInfo fields", () => {
        const fullInfo: PokieGameInfo = {...gameInfo, description: "A fruity slot", author: "sta-ger"};
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo: fullInfo, requestedRounds: 1, statistics: accumulator.getStatistics(), durationMs: 10});

        expect(report.game).toEqual({id: "sample-slot", name: "Sample Slot", version: "0.1.0"});
    });

    test("keeps the resolved model identity and POKIE runtime version in reproducibility metadata", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);

        const report = new SimulationReportBuilder().build({
            gameInfo,
            requestedRounds: 1,
            seed: "fixed-seed",
            statistics: accumulator.getStatistics(),
            durationMs: 1,
            configHash: "sha256:resolved-model",
            pokieVersion: "9.8.7",
        });

        expect(report.reproducibility).toMatchObject({
            seed: "fixed-seed",
            configHash: "sha256:resolved-model",
            pokieVersion: "9.8.7",
        });
    });

    test("carries totalBet/totalWin/rtp/maxWin straight from the statistics", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(10, 0);
        accumulator.addRound(10, 50);
        accumulator.addRound(10, 0);
        const statistics = accumulator.getStatistics();
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 3, statistics, durationMs: 10});

        expect(report.rounds).toBe(3);
        expect(report.totalBet).toBe(statistics.totalBet);
        expect(report.totalWin).toBe(statistics.totalPayout);
        expect(report.rtp).toBe(statistics.rtp);
        expect(report.maxWin).toBe(statistics.maxWin);
    });

    test("computes hitFrequency as hitCount / rounds", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        accumulator.addRound(1, 3);
        accumulator.addRound(1, 0);
        accumulator.addRound(1, 7);
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 4, statistics: accumulator.getStatistics(), durationMs: 10});

        expect(report.hitFrequency).toBe(0.5);
    });

    test("marks RTP unavailable when a feature consumes the budget and leaves only one paid round", () => {
        const statistics = {
            rounds: 1,
            hitCount: 1,
            totalBet: 1,
            totalPayout: 3,
            averageBet: 1,
            averagePayout: 3,
            averagePayoutConfidenceInterval95: {low: 3, high: 3},
            rtp: 3,
            rtpConfidenceInterval95: {low: 3, high: 3},
            volatility: 0,
            payoutStandardDeviation: 0,
            returnStandardDeviation: 0,
            maxWin: 3,
            payoutHistogram: {"0": 0, "[1, 2)": 0, "[2, 5)": 1, "[5, 10)": 0, "[10, 25)": 0},
            logicalRoundMetrics: {
                rounds: 1, hitCount: 1, totalBet: 1, totalPayout: 3, averageBet: 1, averagePayout: 3,
                averagePayoutConfidenceInterval95: {low: 3, high: 3}, rtp: 3, rtpConfidenceInterval95: {low: 3, high: 3},
                volatility: 0, payoutStandardDeviation: 0, returnStandardDeviation: 0, maxWin: 3,
                payoutHistogram: {"0": 0, "[1, 2)": 0, "[2, 5)": 1, "[5, 10)": 0, "[10, 25)": 0},
            },
            logicalSampling: {carriedSubrounds: 0, excludedSubrounds: 9_999},
        };
        const report = new SimulationReportBuilder().build({
            gameInfo, requestedRounds: 10_000, seed: "feature-runaway", statistics: statistics as never, durationMs: 10,
        });
        expect(report.rtpUnavailable).toMatchObject({reason: "insufficient-completed-paid-rounds"});
        expect(report.rtp).toBe(0);
        expect(report.rtpDeviation).toBeUndefined();
        expect(report.warnings!.join("\n")).toContain("Only 1 paid round(s) completed");
    });

    test("hitFrequency is 0 when no rounds were played", () => {
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 100, statistics: new SimulationAccumulator().getStatistics(), durationMs: 10});

        expect(report.hitFrequency).toBe(0);
    });

    test("preserves requestedRounds separately from the actual rounds played", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 100, statistics: accumulator.getStatistics(), durationMs: 10});

        expect(report.requestedRounds).toBe(100);
        expect(report.rounds).toBe(1);
    });

    test("defaults seed to null when not given, and passes it through otherwise", () => {
        const statistics = new SimulationAccumulator().getStatistics();
        const builder = new SimulationReportBuilder();

        const withoutSeed = builder.build({gameInfo, requestedRounds: 0, statistics, durationMs: 10});
        const withSeed = builder.build({gameInfo, requestedRounds: 0, statistics, durationMs: 10, seed: "demo"});

        expect(withoutSeed.seed).toBeNull();
        expect(withSeed.seed).toBe("demo");
    });

    test("computes spinsPerSecond from rounds and durationMs", () => {
        const accumulator = new SimulationAccumulator();
        for (let i = 0; i < 100; i++) {
            accumulator.addRound(1, 0);
        }
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 100, statistics: accumulator.getStatistics(), durationMs: 1000});

        expect(report.spinsPerSecond).toBe(100);
    });

    test("does not divide by zero when durationMs is 0", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 1, statistics: accumulator.getStatistics(), durationMs: 0});

        expect(Number.isFinite(report.spinsPerSecond)).toBe(true);
    });

    test("passes durationMs through unchanged", () => {
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 0, statistics: new SimulationAccumulator().getStatistics(), durationMs: 842});

        expect(report.durationMs).toBe(842);
    });

    function buildHealthyReport(overrides: Partial<{seed: string; packageRoot: string}> = {}) {
        const accumulator = new SimulationAccumulator();
        for (let i = 0; i < 9999; i++) {
            accumulator.addRound(1, 0);
        }
        accumulator.addRound(1, 5);
        const builder = new SimulationReportBuilder();

        return builder.build({
            gameInfo,
            requestedRounds: 10000,
            seed: overrides.seed ?? "demo",
            statistics: accumulator.getStatistics(),
            durationMs: 1000,
            packageRoot: overrides.packageRoot,
        });
    }

    describe("workers", () => {
        test("defaults to 1 when not given", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.workers).toBe(1);
        });

        test("carries through an explicit workers count", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 100,
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                workers: 4,
            });

            expect(report.workers).toBe(4);
        });

        test("omits --workers from the re-run command when workers is 1 (or unset)", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.reproducibility!.command).not.toContain("--workers");
        });

        test("includes --workers N in the re-run command when workers > 1", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 100,
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                workers: 4,
            });

            expect(report.reproducibility!.command).toBe("pokie sim <packageRoot> --rounds 100 --workers 4");
        });

        test("carries through workerSeedStrategy into the reproducibility block when given", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 100,
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                workers: 4,
                workerSeedStrategy: "deterministic per-worker derivation",
            });

            expect(report.reproducibility!.workerSeedStrategy).toBe("deterministic per-worker derivation");
        });
    });

    describe("reproducibility", () => {
        test("includes game/seed/requested/actual rounds mirroring the top-level report", () => {
            const report = buildHealthyReport();

            expect(report.reproducibility!.game).toEqual(report.game);
            expect(report.reproducibility!.seed).toBe(report.seed);
            expect(report.reproducibility!.requestedRounds).toBe(report.requestedRounds);
            expect(report.reproducibility!.actualRounds).toBe(report.rounds);
        });

        test("builds a re-run command with a placeholder packageRoot when none was given", () => {
            const report = buildHealthyReport();

            expect(report.reproducibility!.command).toBe("pokie sim <packageRoot> --rounds 10000 --seed demo");
        });

        test("builds a re-run command using the given packageRoot", () => {
            const report = buildHealthyReport({packageRoot: "./sample-slot"});

            expect(report.reproducibility!.command).toBe("pokie sim ./sample-slot --rounds 10000 --seed demo");
        });

        test("uses the original source path instead of a transient materialization cache", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const report = new SimulationReportBuilder().build({
                gameInfo,
                requestedRounds: 100,
                seed: "demo",
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                packageRoot: "/tmp/pokie-runtime-cache/abc123",
                reproducibilityPath: "./sample-slot.blueprint.json",
            });

            expect(report.reproducibility!.command).toBe("pokie sim ./sample-slot.blueprint.json --rounds 100 --seed demo");
        });

        test("omits --seed from the re-run command when no seed was given", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.reproducibility!.command).toBe("pokie sim <packageRoot> --rounds 100");
        });

        test("treats a blank/whitespace-only seed the same as no seed at all (no dangling --seed)", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, seed: "   ", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.reproducibility!.command).toBe("pokie sim <packageRoot> --rounds 100");
        });

        test("treats a blank/whitespace-only packageRoot the same as no packageRoot at all", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 100,
                seed: "demo",
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                packageRoot: "  ",
            });

            expect(report.reproducibility!.command).toBe("pokie sim <packageRoot> --rounds 100 --seed demo");
        });

        test("never contains a double space, regardless of seed/packageRoot", () => {
            const withSeedAndRoot = buildHealthyReport({packageRoot: "./sample-slot"});
            const withoutSeedOrRoot = (() => {
                const accumulator = new SimulationAccumulator();
                accumulator.addRound(1, 0);
                return new SimulationReportBuilder().build({
                    gameInfo,
                    requestedRounds: 100,
                    statistics: accumulator.getStatistics(),
                    durationMs: 10,
                });
            })();

            expect(withSeedAndRoot.reproducibility!.command).not.toContain("  ");
            expect(withoutSeedOrRoot.reproducibility!.command).not.toContain("  ");
        });
    });

    describe("warnings", () => {
        test("keeps support limitations explicit even for a large seeded amount-only report", () => {
            const report = buildHealthyReport();

            expect(report.warnings!).toEqual(expect.arrayContaining([expect.stringContaining("RTP is below 90%")]));
            expect(report.diagnostics!.coverageLimitations.join("\n")).toContain("Component attribution unsupported");
        });

        test("warns when no seed was given", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.warnings!.some((warning) => warning.includes("No seed was provided"))).toBe(true);
        });

        test("warns when the seed is blank/whitespace-only, same as no seed", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, seed: "   ", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.warnings!.some((warning) => warning.includes("No seed was provided"))).toBe(true);
        });

        test("warns based on actual usable samples rather than requested budget", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, seed: "demo", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.warnings!.some((warning) => warning.includes("Completed paid rounds (1) is low"))).toBe(true);
        });

        test("does not warn about low rounds at/above the threshold", () => {
            const report = buildHealthyReport();

            expect(report.warnings!.some((warning) => warning.includes("is low"))).toBe(false);
        });

        test("warns when hit frequency is 0", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 1, seed: "demo", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.warnings!).toContain("Hit frequency is 0 — no round produced a win.");
        });

        test("warns when max win is 0", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 1, seed: "demo", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.warnings!).toContain("No paid round produced a payout (largest observed whole-round win is 0).");
        });

        test("warns when total bet is 0", () => {
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 1,
                seed: "demo",
                statistics: new SimulationAccumulator().getStatistics(),
                durationMs: 10,
            });

            expect(report.warnings!).toContain("Total charged stake is 0 — RTP uses the defined zero-denominator convention.");
        });

        test("warns when actual rounds is less than requested rounds", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 5);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, seed: "demo", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.warnings!.some((warning) => warning.includes("Completed paid rounds (1) is less than requested plays (100)"))).toBe(true);
        });

        test("does not warn about stopping early when stopReason is 'converged'", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 5);
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 100,
                seed: "demo",
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                stopReason: "converged",
            });

            expect(report.warnings!.some((warning) => warning.includes("stopped early"))).toBe(false);
        });
    });

    describe("recommendations", () => {
        test("recommends running with a seed when none was given, with a concrete example (not a dangling flag)", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.recommendations!.some((recommendation) => recommendation.includes("--seed <seed>"))).toBe(true);
            expect(report.recommendations!.some((recommendation) => recommendation.includes("--seed demo"))).toBe(true);
            expect(report.recommendations!.some((recommendation) => recommendation.includes("--seed  "))).toBe(false);
        });

        test("recommends running with a seed when the given seed is blank/whitespace-only", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, seed: "  ", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.recommendations!.some((recommendation) => recommendation.includes("--seed <seed>"))).toBe(true);
        });

        test("does not recommend a seed when one was already given", () => {
            const report = buildHealthyReport();

            expect(report.recommendations!.some((recommendation) => recommendation.includes("--seed <seed>"))).toBe(false);
        });

        test("recommends increasing rounds when requestedRounds is below the low-rounds threshold", () => {
            const accumulator = new SimulationAccumulator();
            accumulator.addRound(1, 0);
            const builder = new SimulationReportBuilder();

            const report = builder.build({gameInfo, requestedRounds: 100, seed: "demo", statistics: accumulator.getStatistics(), durationMs: 10});

            expect(report.recommendations!.some((recommendation) => recommendation.includes("Increase --rounds"))).toBe(true);
        });

        test("always recommends using pokie diff after changing the game's math", () => {
            const report = buildHealthyReport();

            expect(report.recommendations!.some((recommendation) => recommendation.includes('"pokie diff"'))).toBe(true);
        });

        test("always recommends saving the report via --out", () => {
            const report = buildHealthyReport();

            expect(report.recommendations!.some((recommendation) => recommendation.includes("--out"))).toBe(true);
        });
    });

    describe("breakdown", () => {
        function statisticsWithRounds(rounds: number) {
            const accumulator = new SimulationAccumulator();
            for (let i = 0; i < rounds; i++) {
                accumulator.addRound(1, 0);
            }
            return accumulator.getStatistics();
        }

        test("old-shape compatibility: report.breakdown is undefined when no breakdown input is given", () => {
            const report = buildHealthyReport();

            expect(report.breakdown).toBeUndefined();
        });

        test("never recommends implementing categorization when breakdown is absent — most games simply don't have the feature", () => {
            const report = buildHealthyReport();

            expect(report.recommendations!.some((recommendation) => recommendation.toLowerCase().includes("breakdown"))).toBe(false);
            expect(report.recommendations!.some((recommendation) => recommendation.includes("StakeAmountDetermining"))).toBe(false);
        });

        test("never warns about the absence of breakdown either", () => {
            const report = buildHealthyReport();

            expect(report.warnings!.some((warning) => warning.toLowerCase().includes("breakdown"))).toBe(false);
        });

        test("wraps a non-empty breakdown input into report.breakdown.components, adding a computed contribution", () => {
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 1,
                seed: "demo",
                statistics: statisticsWithRounds(10),
                durationMs: 10,
                breakdown: {
                    base: {rounds: 8, totalBet: 8, totalWin: 4, rtp: 0.5, hitFrequency: 0.25, maxWin: 4},
                    freeGames: {rounds: 2, totalBet: 2, totalWin: 6, rtp: 3, hitFrequency: 1, maxWin: 6},
                },
            });

            // core.totalBet is 10 (statisticsWithRounds(10) bets 1 per round) — contribution is each
            // category's totalWin divided by that OVERALL totalBet, not the category's own totalBet.
            expect(report.breakdown).toEqual({
                components: {
                    base: {rounds: 8, totalBet: 8, totalWin: 4, rtp: 0.5, contribution: 0.4, hitFrequency: 0.25, maxWin: 4},
                    freeGames: {rounds: 2, totalBet: 2, totalWin: 6, rtp: 3, contribution: 0.6, hitFrequency: 1, maxWin: 6},
                },
            });
        });

        test("orders report.breakdown.components with base first, then alphabetically, regardless of input order", () => {
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 1,
                seed: "demo",
                statistics: statisticsWithRounds(10),
                durationMs: 10,
                breakdown: {
                    respins: {rounds: 1, totalBet: 1, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0},
                    freeGames: {rounds: 1, totalBet: 1, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0},
                    base: {rounds: 6, totalBet: 6, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0},
                    bonus: {rounds: 2, totalBet: 2, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0},
                },
            });

            expect(Object.keys(report.breakdown!.components)).toEqual(["base", "bonus", "freeGames", "respins"]);
        });

        test("contributions across every category sum to the report's overall rtp when breakdown totals are consistent with the statistics", () => {
            const builder = new SimulationReportBuilder();
            const accumulator = new SimulationAccumulator();
            for (let i = 0; i < 8; i++) {
                accumulator.addRound(1, 0.5); // 8 base rounds, bet 8 total, win 4 total
            }
            for (let i = 0; i < 2; i++) {
                accumulator.addRound(1, 3); // 2 freeGames rounds, bet 2 total, win 6 total
            }

            const report = builder.build({
                gameInfo,
                requestedRounds: 10,
                seed: "demo",
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                breakdown: {
                    base: {rounds: 8, totalBet: 8, totalWin: 4, rtp: 0.5, hitFrequency: 1, maxWin: 0.5},
                    freeGames: {rounds: 2, totalBet: 2, totalWin: 6, rtp: 3, hitFrequency: 1, maxWin: 3},
                },
            });

            expect(report.breakdown!.components.base.contribution + report.breakdown!.components.freeGames.contribution).toBeCloseTo(report.rtp, 10);
        });

        test("treats an empty breakdown input the same as no breakdown at all", () => {
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 1,
                seed: "demo",
                statistics: statisticsWithRounds(1),
                durationMs: 10,
                breakdown: {},
            });

            expect(report.breakdown).toBeUndefined();
        });

        describe("no non-base category ever appeared", () => {
            test("warns when this happens over a large sample and the game actually declares a feature", () => {
                const builder = new SimulationReportBuilder();
                const statistics = statisticsWithRounds(SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD);
                statistics.analytics = featureAnalyticsStatistics(emptyFeatureAnalytics(analyticsEnvelope(null, true, false, ["freeGames"])));

                const report = builder.build({
                    gameInfo,
                    requestedRounds: SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD,
                    seed: "demo",
                    statistics,
                    durationMs: 1000,
                    breakdown: {base: {rounds: SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD, totalBet: 10000, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0}},
                });

                expect(report.warnings!.some((warning) => warning.includes("no non-base category ever appeared"))).toBe(true);
                expect(report.warnings!.some((warning) => warning.includes("this game supports freeGames"))).toBe(true);
            });

            test("does NOT warn for a featureless game whose breakdown contains only base", () => {
                const builder = new SimulationReportBuilder();
                const statistics = statisticsWithRounds(SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD);
                statistics.analytics = featureAnalyticsStatistics(emptyFeatureAnalytics(analyticsEnvelope(null, true, false, [])));

                const report = builder.build({
                    gameInfo,
                    requestedRounds: SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD,
                    seed: "demo",
                    statistics,
                    durationMs: 1000,
                    breakdown: {base: {rounds: SimulationReportBuilder.LOW_ROUNDS_WARNING_THRESHOLD, totalBet: 10000, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0}},
                });

                expect(report.warnings!.some((warning) => warning.includes("ever appeared"))).toBe(false);
                expect(report.warnings!.some((warning) => warning.includes("feature may not be triggering"))).toBe(false);
            });

            test("does NOT warn over a small sample — avoids a false positive for a rare feature that just hasn't triggered yet", () => {
                const builder = new SimulationReportBuilder();
                const statistics = statisticsWithRounds(100);
                statistics.analytics = featureAnalyticsStatistics(emptyFeatureAnalytics(analyticsEnvelope(null, true, false, ["freeGames"])));

                const report = builder.build({
                    gameInfo,
                    requestedRounds: 100,
                    seed: "demo",
                    statistics,
                    durationMs: 10,
                    breakdown: {base: {rounds: 100, totalBet: 100, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0}},
                });

                expect(report.warnings!.some((warning) => warning.includes("ever appeared"))).toBe(false);
            });
        });

        describe("a non-base category triggered but never won", () => {
            test("warns once the category has enough rounds to make an all-zero streak unlikely by chance", () => {
                const builder = new SimulationReportBuilder();

                const report = builder.build({
                    gameInfo,
                    requestedRounds: 1000,
                    seed: "demo",
                    statistics: statisticsWithRounds(1000),
                    durationMs: 10,
                    breakdown: {
                        base: {rounds: 950, totalBet: 950, totalWin: 800, rtp: 0.842, hitFrequency: 0.2, maxWin: 8},
                        freeGames: {
                            rounds: SimulationReportBuilder.MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING,
                            totalBet: SimulationReportBuilder.MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING,
                            totalWin: 0,
                            rtp: 0,
                            hitFrequency: 0,
                            maxWin: 0,
                        },
                    },
                });

                expect(report.warnings!.some((warning) => warning.includes('"freeGames" triggered 20 times but never produced a win'))).toBe(true);
            });

            test("does NOT warn below the sample-size threshold — a short all-zero streak is normal variance, not a signal", () => {
                const builder = new SimulationReportBuilder();

                const report = builder.build({
                    gameInfo,
                    requestedRounds: 100,
                    seed: "demo",
                    statistics: statisticsWithRounds(100),
                    durationMs: 10,
                    breakdown: {
                        base: {rounds: 95, totalBet: 95, totalWin: 80, rtp: 0.842, hitFrequency: 0.2, maxWin: 8},
                        freeGames: {
                            rounds: SimulationReportBuilder.MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING - 1,
                            totalBet: SimulationReportBuilder.MIN_FEATURE_ROUNDS_FOR_ZERO_WIN_WARNING - 1,
                            totalWin: 0,
                            rtp: 0,
                            hitFrequency: 0,
                            maxWin: 0,
                        },
                    },
                });

                expect(report.warnings!.some((warning) => warning.includes("never produced a win"))).toBe(false);
            });

            test("does not warn when the non-base category has a win", () => {
                const builder = new SimulationReportBuilder();

                const report = builder.build({
                    gameInfo,
                    requestedRounds: 1000,
                    seed: "demo",
                    statistics: statisticsWithRounds(1000),
                    durationMs: 10,
                    breakdown: {
                        base: {rounds: 950, totalBet: 950, totalWin: 800, rtp: 0.842, hitFrequency: 0.2, maxWin: 8},
                        freeGames: {rounds: 50, totalBet: 50, totalWin: 60, rtp: 1.2, hitFrequency: 0.4, maxWin: 5},
                    },
                });

                expect(report.warnings!.some((warning) => warning.includes("never produced a win"))).toBe(false);
                expect(report.warnings!.some((warning) => warning.includes("ever appeared"))).toBe(false);
            });

            test("evaluates multiple arbitrary non-base categories independently — not just base/freeGames", () => {
                const builder = new SimulationReportBuilder();

                const report = builder.build({
                    gameInfo,
                    requestedRounds: 1000,
                    seed: "demo",
                    statistics: statisticsWithRounds(1000),
                    durationMs: 10,
                    breakdown: {
                        base: {rounds: 700, totalBet: 700, totalWin: 600, rtp: 0.857, hitFrequency: 0.2, maxWin: 8},
                        // "respins" triggered plenty and won — should stay quiet.
                        respins: {rounds: 250, totalBet: 250, totalWin: 300, rtp: 1.2, hitFrequency: 0.5, maxWin: 6},
                        // "lockAndSpin" triggered enough to be a meaningful sample but never won — should warn.
                        lockAndSpin: {rounds: 50, totalBet: 50, totalWin: 0, rtp: 0, hitFrequency: 0, maxWin: 0},
                    },
                });

                expect(report.warnings!.some((warning) => warning.includes('"respins"'))).toBe(false);
                expect(report.warnings!.some((warning) => warning.includes('"lockAndSpin" triggered 50 times but never produced a win'))).toBe(true);
                expect(report.breakdown!.components.respins).toBeDefined();
                expect(report.breakdown!.components.lockAndSpin).toBeDefined();
            });
        });
    });

    describe("jackpot", () => {
        test("old-shape compatibility: report.jackpot is undefined when no jackpot input is given", () => {
            const report = buildHealthyReport();

            expect(report.jackpot).toBeUndefined();
        });

        test("treats a jackpot snapshot with zero configured pools the same as no jackpot at all", () => {
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 1,
                statistics: new SimulationAccumulator().getStatistics(),
                durationMs: 10,
                jackpot: {awardCount: 0, totalAwarded: 0, totalContributed: 0, pools: {}},
            });

            expect(report.jackpot).toBeUndefined();
        });

        test("wraps a jackpot snapshot into report.jackpot, adding a computed contribution per pool and overall", () => {
            const accumulator = new SimulationAccumulator();
            for (let i = 0; i < 10; i++) {
                accumulator.addRound(1, 0);
            }
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 10,
                statistics: accumulator.getStatistics(),
                durationMs: 10,
                jackpot: {
                    awardCount: 2,
                    totalAwarded: 4,
                    totalContributed: 1,
                    pools: {
                        mini: {awardCount: 1, totalAwarded: 1, totalContributed: 0.5},
                        grand: {awardCount: 1, totalAwarded: 3, totalContributed: 0.5},
                    },
                },
            });

            // core.totalBet is 10 (10 rounds at bet 1) — contribution is totalAwarded divided by that
            // OVERALL totalBet, both per pool and overall, mirroring breakdown's own "contribution"
            // convention exactly.
            expect(report.jackpot).toEqual({
                awardCount: 2,
                totalAwarded: 4,
                totalContributed: 1,
                contribution: 0.4,
                pools: {
                    mini: {awardCount: 1, totalAwarded: 1, totalContributed: 0.5, contribution: 0.1},
                    grand: {awardCount: 1, totalAwarded: 3, totalContributed: 0.5, contribution: 0.3},
                },
            });
        });

        test("orders report.jackpot.pools alphabetically, regardless of input order", () => {
            const builder = new SimulationReportBuilder();

            const report = builder.build({
                gameInfo,
                requestedRounds: 1,
                statistics: new SimulationAccumulator().getStatistics(),
                durationMs: 10,
                jackpot: {
                    awardCount: 0,
                    totalAwarded: 0,
                    totalContributed: 0,
                    pools: {
                        grand: {awardCount: 0, totalAwarded: 0, totalContributed: 0},
                        mini: {awardCount: 0, totalAwarded: 0, totalContributed: 0},
                        major: {awardCount: 0, totalAwarded: 0, totalContributed: 0},
                    },
                },
            });

            expect(Object.keys(report.jackpot!.pools)).toEqual(["grand", "major", "mini"]);
        });
    });
});

describe("SimulationReportBuilder new metrics (volatility/distribution/averageBet/averagePayout/targetRtp)", () => {
    const gameInfo: PokieGameInfo = {id: "sample-slot", name: "Sample Slot", version: "0.1.0"};

    test("passes volatility and payoutHistogram straight through from statistics -- no new math, just surfaced", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        accumulator.addRound(1, 5);
        accumulator.addRound(1, 150);
        const statistics = accumulator.getStatistics();
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 3, statistics, durationMs: 10});

        expect(report.volatility).toBe(statistics.volatility);
        expect(report.payoutHistogram).toEqual(statistics.payoutHistogram);
    });

    test("preserves both canonical confidence intervals from the accumulator", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        accumulator.addRound(2, 5);
        accumulator.addRound(4, 10);
        const statistics = accumulator.getStatistics();

        const report = new SimulationReportBuilder().build({gameInfo, requestedRounds: 3, statistics, durationMs: 10});

        expect(report.averagePayoutConfidenceInterval95).toEqual(statistics.averagePayoutConfidenceInterval95);
        expect(report.rtpConfidenceInterval95).toEqual(statistics.rtpConfidenceInterval95);
    });

    test("computes averageBet/averagePayout as totalBet/totalWin divided by rounds", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(2, 0);
        accumulator.addRound(2, 10);
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 2, statistics: accumulator.getStatistics(), durationMs: 10});

        expect(report.averageBet).toBe(2);
        expect(report.averagePayout).toBe(5);
    });

    test("averageBet/averagePayout are 0 rather than NaN when no rounds were played", () => {
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 10, statistics: new SimulationAccumulator().getStatistics(), durationMs: 10});

        expect(report.averageBet).toBe(0);
        expect(report.averagePayout).toBe(0);
    });

    test("maxWinFrequency is the frequency of the highest payout bucket that actually has any rounds in it", () => {
        const accumulator = new SimulationAccumulator();
        for (let i = 0; i < 8; i++) {
            accumulator.addRound(1, 0); // bucket "0"
        }
        accumulator.addRound(1, 5); // bucket "1-9"
        accumulator.addRound(1, 150); // bucket "100+" -- the max win, and the only round in that bucket
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 10, statistics: accumulator.getStatistics(), durationMs: 10});

        expect(report.maxWinFrequency).toBeCloseTo(1 / 10, 10);
    });

    test("maxWinFrequency is 0 when no rounds were played", () => {
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 10, statistics: new SimulationAccumulator().getStatistics(), durationMs: 10});

        expect(report.maxWinFrequency).toBe(0);
    });

    test("targetRtp/rtpDeviation are both absent when the caller doesn't supply a targetRtp", () => {
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 1, statistics: new SimulationAccumulator().getStatistics(), durationMs: 10});

        expect(report.targetRtp).toBeUndefined();
        expect(report.rtpDeviation).toBeUndefined();
    });

    test("rtpDeviation is rtp - targetRtp when the caller supplies a targetRtp", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0.9);
        const builder = new SimulationReportBuilder();

        const report = builder.build({
            gameInfo,
            requestedRounds: 1,
            statistics: accumulator.getStatistics(),
            durationMs: 10,
            targetRtp: 0.96,
        });

        expect(report.targetRtp).toBe(0.96);
        expect(report.rtpDeviation).toBeCloseTo(report.rtp - 0.96, 10);
    });
});

describe("SimulationReportBuilder betMode", () => {
    const gameInfo = {id: "sample-slot", name: "Sample Slot", version: "0.1.0"};

    test("without betMode, core metrics come straight from statistics -- fully backward compatible", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        accumulator.addRound(1, 5);
        const builder = new SimulationReportBuilder();

        const report = builder.build({
            gameInfo,
            requestedRounds: 2,
            statistics: accumulator.getStatistics(),
            durationMs: 10,
            breakdown: {base: {rounds: 2, totalBet: 2, totalWin: 5, rtp: 2.5, hitFrequency: 0.5, maxWin: 5}},
        });

        expect(report.betMode).toBeUndefined();
        expect(report.totalBet).toBe(accumulator.getStatistics().totalBet);
        expect(report.rtp).toBe(accumulator.getStatistics().rtp);
    });

    test("with betMode, canonical actual-stake statistics remain the core source of truth", () => {
        const accumulator = new SimulationAccumulator();
        for (let i = 0; i < 100; i++) {
            accumulator.addRound(1.25, i % 10 === 0 ? 8 : 0);
        }
        const builder = new SimulationReportBuilder();

        const report = builder.build({
            gameInfo,
            requestedRounds: 100,
            statistics: accumulator.getStatistics(),
            durationMs: 10,
            betMode: "ante",
            breakdown: {base: {rounds: 100, totalBet: 125, totalWin: 80, rtp: 0.64, hitFrequency: 0.1, maxWin: 8}},
        });

        expect(report.betMode).toBe("ante");
        expect(report.totalBet).toBe(125);
        expect(report.totalWin).toBe(80);
        expect(report.rtp).toBeCloseTo(80 / 125, 10);
        expect(report.hitFrequency).toBe(0.1);
        expect(report.maxWin).toBe(8);
    });

    test("keeps totals/RTP/CI coherent for a paid entry followed by free continuations", () => {
        const accumulator = new SimulationAccumulator();
        for (let i = 0; i < 25; i++) accumulator.addRound(50, 36);
        for (let i = 0; i < 75; i++) accumulator.addRound(0, 8);
        const statistics = accumulator.getStatistics();
        const builder = new SimulationReportBuilder();

        const report = builder.build({
            gameInfo,
            requestedRounds: 100,
            statistics,
            durationMs: 10,
            betMode: "buy-bonus",
            breakdown: {
                base: {rounds: 25, totalBet: 1250, totalWin: 900, rtp: 0.72, hitFrequency: 1, maxWin: 40},
                freeGames: {rounds: 75, totalBet: 0, totalWin: 600, rtp: 0, hitFrequency: 0.2, maxWin: 60},
            },
        });

        expect(report.totalBet).toBe(1250);
        expect(report.totalWin).toBe(1500);
        expect(report.rtp).toBeCloseTo(1500 / 1250, 10);
        expect(report.maxWin).toBe(36);
        expect(Number.isFinite(statistics.rtpConfidenceInterval95.low)).toBe(true);
    });

    test("does not invent a breakdown warning when canonical stake statistics are available", () => {
        const accumulator = new SimulationAccumulator();
        accumulator.addRound(1, 0);
        const builder = new SimulationReportBuilder();

        const report = builder.build({
            gameInfo,
            requestedRounds: 1,
            statistics: accumulator.getStatistics(),
            durationMs: 10,
            betMode: "ante",
        });

        expect(report.totalBet).toBe(accumulator.getStatistics().totalBet);
        expect(report.warnings).not.toEqual(
            expect.arrayContaining([expect.stringContaining('no per-round categorization')]),
        );
    });

    test("includes --mode in the reproducibility re-run command when betMode is set", () => {
        const statistics = new SimulationAccumulator().getStatistics();
        const builder = new SimulationReportBuilder();

        const report = builder.build({
            gameInfo,
            requestedRounds: 100,
            statistics,
            durationMs: 10,
            packageRoot: "./game",
            betMode: "buy-bonus",
        });

        expect(report.reproducibility!.command).toBe("pokie sim ./game --rounds 100 --mode buy-bonus");
    });
});

describe("SimulationReportBuilder convergence/stopReason", () => {
    const gameInfo = {id: "sample-slot", name: "Sample Slot", version: "0.1.0"};

    test("without stopReason/convergence in the input, the report doesn't have them either -- fully backward compatible", () => {
        const statistics = new SimulationAccumulator().getStatistics();
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 100, statistics, durationMs: 10});

        expect(report.stopReason).toBeUndefined();
        expect(report.convergence).toBeUndefined();
    });

    test("passes stopReason through unchanged", () => {
        const statistics = new SimulationAccumulator().getStatistics();
        const builder = new SimulationReportBuilder();

        const report = builder.build({gameInfo, requestedRounds: 100, statistics, durationMs: 10, stopReason: "maxRounds"});

        expect(report.stopReason).toBe("maxRounds");
    });

    test("passes the convergence outcome through unchanged", () => {
        const statistics = new SimulationAccumulator().getStatistics();
        const builder = new SimulationReportBuilder();
        const convergence = {
            minRounds: 1000,
            rtpTolerance: 0.01,
            checkIntervalRounds: 500,
            stableChecks: 3,
            checksPerformed: 4,
            consecutiveStableChecks: 3,
            achievedRtpHalfWidth: 0.004,
        };

        const report = builder.build({gameInfo, requestedRounds: 5000, statistics, durationMs: 10, stopReason: "converged", convergence});

        expect(report.convergence).toEqual(convergence);
    });

    test("calls a final interval within tolerance a near miss instead of an unqualified precision failure", () => {
        const accumulator = new SimulationAccumulator();
        for (let index = 0; index < 1000; index++) accumulator.addRound(1, index % 2 === 0 ? 0 : 2);
        const statistics = accumulator.getStatistics();
        const builder = new SimulationReportBuilder();
        const report = builder.build({
            gameInfo,
            requestedRounds: 1000,
            statistics,
            durationMs: 10,
            stopReason: "maxRounds",
            convergence: {
                minRounds: 100,
                rtpTolerance: 0.1,
                checkIntervalRounds: 100,
                stableChecks: 3,
                checksPerformed: 10,
                consecutiveStableChecks: 1,
                achievedRtpHalfWidth: 0.06,
            },
        });
        expect(report.diagnostics?.precision).toBe("insufficientPrecision");
        expect(report.warnings?.some((warning) => (/near miss/i).test(warning) && (/within the requested/i).test(warning))).toBe(true);
        expect(report.warnings?.some((warning) => (/Maximum budget or session stop reached without the requested empirical precision/).test(warning))).toBe(false);
    });

    test("includes convergence flags in the reproducibility re-run command when convergence was set", () => {
        const statistics = new SimulationAccumulator().getStatistics();
        const builder = new SimulationReportBuilder();

        const report = builder.build({
            gameInfo,
            requestedRounds: 100,
            statistics,
            durationMs: 10,
            packageRoot: "./game",
            stopReason: "maxRounds",
            convergence: {
                minRounds: 10,
                rtpTolerance: 0.02,
                checkIntervalRounds: 5,
                stableChecks: 3,
                checksPerformed: 20,
                consecutiveStableChecks: 0,
                achievedRtpHalfWidth: 0.5,
            },
        });

        expect(report.reproducibility!.command).toBe(
            "pokie sim ./game --rounds 100 --min-rounds 10 --rtp-tolerance 0.02 --check-interval 5 --stable-checks 3",
        );
    });
});

it("preserves analytics separately from completed logical sample metrics", () => {
    const accumulator = new SimulationAccumulator();
    accumulator.enableLogicalRoundSampling();
    accumulator.addRound(7.5, 0);
    const statistics = accumulator.getStatistics();
    const report = new SimulationReportBuilder().build({gameInfo: {id: "a", name: "A", version: "1"}, requestedRounds: 1, statistics, durationMs: 1});
    expect(report.rounds).toBe(0);
    expect(report.analytics).toEqual(statistics.analytics);
    expect(report.analytics).toMatchObject({subrounds: 1, totalStake: 7.5, envelope: {lifecycle: false, components: false}});
});

it("uses completed usable samples for low-evidence diagnostics even with a large requested budget", () => {
    const accumulator = new SimulationAccumulator();
    accumulator.addRound(0.05, 0);
    accumulator.enableLogicalRoundSampling();
    const report = new SimulationReportBuilder().build({gameInfo: {id: "early", name: "Early", version: "1"}, requestedRounds: 100000, statistics: accumulator.getStatistics(), durationMs: 1, stopReason: "sessionStopped"});
    expect(report.diagnostics).toMatchObject({samples: 0, sampleUnit: "completed-logical-round", precision: "insufficientSamples"});
    expect(report.warnings?.join("\n")).toContain("Completed paid rounds (0) is low");
    expect(report.sampling?.acceptedSubrounds).toBe(1);
});
