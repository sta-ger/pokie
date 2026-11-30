import {Alert, Badge, Button, Group, Paper, SimpleGrid, Text, Title} from "@mantine/core";
import {useEffect, useRef, useState, type ReactNode} from "react";
import {getGameModel, getReport, listReports} from "../../api/apiClient";
import type {StudioSimulationReportListEntry} from "../../api/types";
import {useStudioApi} from "../../context/StudioApiProvider";
import {errorMessage} from "../../domain/errorMessage";
import type {ExactMathSummary} from "../../domain/exactMathSummary";
import type {ProfileMetricValues} from "../../domain/profileTargets";
import {ProfileTargetsCard} from "./ProfileTargetsCard";
import {formatConfidenceInterval} from "../../domain/interpret/formatConfidenceInterval";
import {formatOneIn} from "../../domain/formatOneIn";
import {describeSimulationReport, formatSimulationRtp, simulationSupportsFreeGames, type SingleSimulationReportView} from "../../domain/interpret/Simulation";
import {formatAnalysisNumber} from "../../../../../src/internal/formatAnalysisNumber";
import type {SimulationReport} from "../../../../../src/reporting/SimulationReport.js";
import type {SimulationReportSet} from "../../../../../src/reporting/SimulationReportSet.js";
import {LoadingState} from "../common/LoadingState";
import {MathTermHelp} from "../common/MathTermHelp";
import {VolatilityBandBadge} from "../common/VolatilityBandsControl";

type OverviewSummaryState =
    | {status: "loading"}
    | {status: "ready"; entry: StudioSimulationReportListEntry; report: SingleSimulationReportView; modeName?: string}
    | {status: "empty"; earlierRuns: number}
    | {status: "error"; message: string};

function describeRtpInterval(report: SingleSimulationReportView): string {
    if (report.rtpUnavailable !== undefined) return " · RTP unavailable (insufficient paid-round sample)";
    return report.rtpConfidenceInterval95 === undefined
        ? ""
        : ` · 95% RTP interval ${formatConfidenceInterval(report.rtpConfidenceInterval95)}`;
}

function reportStart(entry: StudioSimulationReportListEntry): number {
    const parsed = Date.parse(entry.completedAt);
    if (Number.isFinite(parsed)) return parsed;
    const started = Date.parse(entry.startedAt);
    return Number.isFinite(started) ? started : 0;
}

function sampledRounds(entry: StudioSimulationReportListEntry): number {
    return entry.actualRounds ?? entry.requestedRounds;
}

// A 95% interval wider than two percentage points cannot support a one-point decision. Keep the
// sample useful for whole-round behaviour, but never let the headline look like a signed-off RTP.
function isRoughRtpSample(interval: {low: number; high: number} | undefined): boolean {
    return interval !== undefined && Number.isFinite(interval.low) && Number.isFinite(interval.high)
        && (interval.high - interval.low) / 2 > 0.01;
}

// You should not see a noisy 1,000-spin check-out replace a 100,000-spin run just because it
// finished later. Prefer the largest current sample, then the most recent one as a tie-breaker.
function mostRepresentativeFirst(entries: readonly StudioSimulationReportListEntry[]): StudioSimulationReportListEntry[] {
    return [...entries].sort((left, right) =>
        sampledRounds(right) - sampledRounds(left) || reportStart(right) - reportStart(left)
    );
}

function chooseSingleReport(
    entry: StudioSimulationReportListEntry,
    report: SimulationReport | SimulationReportSet,
): {report: SingleSimulationReportView; modeName?: string} | undefined {
    const view = describeSimulationReport(report);
    if (!("modes" in view)) return {report: view};
    const modeName = entry.modeName ?? Object.keys(view.modes)[0];
    if (modeName === undefined) return undefined;
    const mode = view.modes[modeName];
    return mode === undefined ? undefined : {report: mode, modeName};
}


function exactRtpLabel(wholeRound: boolean, hasFreeGames: boolean): string {
    if (!wholeRound) return "Paid-spin exact RTP (not whole-round)";
    if (!hasFreeGames) return "Exact RTP (all configured payouts)";
    return "Whole-round exact RTP";
}

function exactReferenceText(wholeRound: boolean, hasFreeGames: boolean, outcomes: number | undefined): string {
    if (!wholeRound) {
        return "The exact table covers paid spins only. Use the sampled whole-round estimate below for player experience, and the exact card for the paid-spin reference.";
    }
    if (!hasFreeGames) {
        return `Exact reference from ${(outcomes ?? 0).toLocaleString("en-US")} distinct payout outcomes. No later-settling feature payouts are configured, so paid-spin and whole-round RTP coincide.`;
    }
    return `Exact reference for the saved design from ${(outcomes ?? 0).toLocaleString("en-US")} distinct payout outcomes. Run Simulation for a behavioural estimate; it is not a second exact number.`;
}

/**
 * The user-facing default summary: whole paid rounds, including features. Exact math in the next
 * card is deliberately paid-spin only for hit frequency/volatility/max, so that card cannot answer the
 * question an author actually asks ("what happens across the whole round?"). This card reads the most
 * recent completed simulation that belongs to the *current* design and shows its whole-round sample.
 *
 * A report from an earlier design is never presented as current: the empty state says how many earlier
 * runs exist and sends the reader to Simulation instead, where the exact-vs-sample context lives.
 */
export function OverviewSummary({
    projectRoot,
    refreshKey,
    onOpenSimulation,
    exact,
}: {
    projectRoot: string;
    /** Bumped by every save/apply so a new report or design is picked up without a reload. */
    refreshKey?: number;
    onOpenSimulation: () => void;
    /** Lifted from ExactMathPanel so the exact reference, when it covers the whole round, is the first number. */
    exact?: ExactMathSummary;
}) {
    const fetchImpl = useStudioApi();
    const [state, setState] = useState<OverviewSummaryState>({status: "loading"});
    const requestId = useRef(0);

    useEffect(() => {
        const id = ++requestId.current;
        const controller = new AbortController();
        setState({status: "loading"});
        const current = async (): Promise<void> => {
            // Use the same authored-source identity the Simulation tab uses to label reports. The
            // advanced validation report carries a different canonical-model hash, so it cannot be
            // compared with a simulation's sourceRevision directly.
            const model = await getGameModel(fetchImpl, undefined, controller.signal);
            const revision = model.sourceRevision;
            if (controller.signal.aborted || id !== requestId.current) return;
            const entries = await listReports(fetchImpl);
            if (controller.signal.aborted || id !== requestId.current) return;
            const completed = entries.filter((entry) => entry.status === "completed");
            const currentEntries = revision === undefined
                ? []
                : mostRepresentativeFirst(completed.filter((entry) => entry.sourceRevision === revision));
            if (currentEntries.length === 0) {
                setState({status: "empty", earlierRuns: completed.length});
                return;
            }
            const entry = currentEntries[0]!;
            const detail = await getReport(fetchImpl, entry.id);
            if (controller.signal.aborted || id !== requestId.current) return;
            const chosen = chooseSingleReport(entry, detail.report);
            if (chosen === undefined) {
                setState({status: "empty", earlierRuns: completed.length});
                return;
            }
            setState({status: "ready", entry, ...chosen});
        };
        current().catch((failure: unknown) => {
            if (!controller.signal.aborted && id === requestId.current) {
                setState({status: "error", message: errorMessage(failure)});
            }
        });
        return () => {
            controller.abort();
        };
    }, [fetchImpl, projectRoot, refreshKey]);

    const exactWholeRound = exact?.wholeRound === true;
    const exactWholeRoundUnavailable = exact !== undefined && !exactWholeRound && exact.wholeRoundUnavailable !== undefined;
    const sampleReport = state.status === "ready" && state.report.rtpUnavailable === undefined ? state.report : undefined;
    let profileMetrics: ProfileMetricValues = {
        scope: "unavailable — run a whole-round simulation or build exact free-games math",
    };
    if (sampleReport !== undefined) {
        profileMetrics = {
            rtpPct: sampleReport.rtp * 100,
            hitFrequencyPct: sampleReport.hitFrequency * 100,
            ...(sampleReport.volatility === undefined ? {} : {volatility: sampleReport.volatility}),
            maxWinBet: sampleReport.maxWin,
            scope: "the latest whole-round simulation sample",
        };
    }
    if (exactWholeRound) {
        profileMetrics = exact!.wholeRoundMetrics === undefined
            ? {
                ...profileMetrics,
                rtpPct: exact!.rtp * 100,
                scope: sampleReport === undefined
                    ? "exact whole-round RTP; shape values are unavailable"
                    : "exact whole-round RTP with shape values from the latest sample",
            }
            : {
                rtpPct: exact!.rtp * 100,
                hitFrequencyPct: exact!.wholeRoundMetrics.hitFrequency * 100,
                volatility: exact!.wholeRoundMetrics.standardDeviation,
                maxWinBet: exact!.wholeRoundMetrics.maxWinUpperBound,
                scope: "exact whole-round math",
            };
    } else if (exact !== undefined && !exactWholeRoundUnavailable && exact.freeGames === undefined) {
        profileMetrics = {
            rtpPct: exact.paidRtp * 100,
            hitFrequencyPct: exact.hitFrequency * 100,
            volatility: exact.volatility,
            maxWinBet: exact.maxWin,
            scope: "exact paid-spin math (this design has no later-settling features)",
        };
    }
    const sampleFreeGames = state.status === "ready" ? state.report.analytics?.lifecycle.freeGames : undefined;
    const sampleSupportedFeatures = state.status === "ready" ? state.report.analytics?.envelope.supportedFeatures ?? [] : [];
    const sampleHasFeatures = sampleSupportedFeatures.length > 0;
    const sampleScopeLabel = sampleHasFeatures
        ? "RTP — sampled whole-round estimate (incl. features)"
        : "RTP — sampled paid-round estimate";
    const sampleFreeGamesSupported = state.status === "ready" && simulationSupportsFreeGames(state.report);
    const sampleTrigger = sampleFreeGames?.entryPerPaidRound.value;
    const sampleAverageWin = sampleFreeGames?.averageWin.value;
    const sampleAverageBet = state.status === "ready"
        ? state.report.averageBet ?? (state.report.rounds > 0 ? state.report.totalBet / state.report.rounds : undefined)
        : undefined;
    const sampleAverageBonusWin = sampleFreeGamesSupported && sampleAverageWin !== undefined && sampleAverageBet !== undefined && sampleAverageBet > 0
        ? sampleAverageWin / sampleAverageBet
        : undefined;
    const sampleBody = (
        <>
            {state.status === "loading" && <LoadingState label="Reading the latest simulation…" />}

            {state.status === "ready" && (
                <>
                    <Group align="baseline" gap="xs" mt="sm" wrap="wrap">
                        <Text fw={700} fz={exactWholeRound ? 24 : 34} lh={1.05}>
                            {formatSimulationRtp(state.report)}
                        </Text>
                        <Text size="sm" c="dimmed">
                            {sampleScopeLabel}
                            <MathTermHelp term="RTP">The long-run share of wagers returned to players. This sampled estimate is not a sign-off number.</MathTermHelp>
                        </Text>
                        <Badge color="blue" variant="light" tt="none">
                            Sampled
                        </Badge>
                        {state.report.rtpUnavailable !== undefined && (
                            <Badge color="red" variant="light" tt="none" title={state.report.rtpUnavailable.message}>
                                RTP unavailable
                            </Badge>
                        )}
                        {state.report.rtpUnavailable === undefined && isRoughRtpSample(state.report.rtpConfidenceInterval95) && (
                            <Badge
                                color="yellow"
                                variant="light"
                                tt="none"
                                data-pokie-rough-sample="true"
                                title="The 95% RTP interval is wider than ±1 percentage point. Use exact math or more spins before treating this as a sign-off number."
                            >
                                Rough sample
                            </Badge>
                        )}
                        {state.modeName !== undefined && (
                            <Badge color="gray" variant="light" tt="none">
                                Mode {state.modeName}
                            </Badge>
                        )}
                    </Group>
                    <Text size="sm" c="dimmed" mt={2}>
                        A whole round starts with one paid spin and includes any free games it triggers. Most
                        representative completed simulation for this saved design ·{" "}
                        {state.report.rounds.toLocaleString("en-US")} paid rounds
                        {describeRtpInterval(state.report)}
                        {state.report.seed === null ? "" : ` · seed ${state.report.seed}`}
                    </Text>
                    <SimpleGrid cols={{base: 1, sm: 3}} spacing="md" mt="sm">
                        <OverviewMetric
                            label={<>{sampleHasFeatures ? "Hit frequency (whole round)" : "Hit frequency"}<MathTermHelp term="Hit frequency">The share of completed paid rounds that return any win, including wins settled in free games.</MathTermHelp></>}
                            value={`${(state.report.hitFrequency * 100).toFixed(2)}%`}
                        />
                        <OverviewMetric
                            label={<>{sampleHasFeatures ? "Volatility (whole round)" : "Volatility"}<MathTermHelp term="Volatility">The standard deviation of payout per completed paid round, in bet units. Higher means a bumpier ride; it is not an industry low/medium/high class.</MathTermHelp></>}
                            value={state.report.volatility === undefined ? "—" : state.report.volatility.toFixed(2)}
                            accessory={state.report.volatility === undefined ? undefined : <VolatilityBandBadge value={state.report.volatility} size="xs" basis="whole-round volatility" />}
                        />
                        <OverviewMetric
                            label={<>{sampleHasFeatures ? "Largest observed whole-round win" : "Largest observed win"}<MathTermHelp term="Max win">The largest payout seen in this sample, not the theoretical maximum the game can produce.</MathTermHelp></>}
                            value={`${state.report.maxWin.toFixed(2)}× bet`}
                        />
                    </SimpleGrid>
                    {(sampleAverageBonusWin !== undefined || (exact?.freeGames === undefined && sampleFreeGamesSupported && sampleTrigger !== undefined)) && (
                        <Group gap="lg" mt="sm" wrap="wrap" data-pokie-overview-sample-bonus="true">
                            {exact?.freeGames === undefined && sampleFreeGamesSupported && sampleTrigger !== undefined && (
                                <OverviewMetric
                                    label="Bonus frequency (sample)"
                                    value={`${(sampleTrigger * 100).toFixed(4)}% · 1 in ${formatOneIn(sampleTrigger)}`}
                                />
                            )}
                            {sampleAverageBonusWin !== undefined && (
                                <OverviewMetric
                                    label="Average bonus win (sample)"
                                    value={`${sampleAverageBonusWin.toFixed(2)}× bet`}
                                />
                            )}
                        </Group>
                    )}
                    <Text size="xs" c="dimmed" mt="sm">
                        Simulation estimates whole-round behaviour including free games. The exact card below is
                        the sign-off reference when its badge says &quot;Whole-round exact&quot;; this sample is
                        the behavioural estimate, not a second exact result.
                    </Text>
                </>
            )}

            {state.status === "empty" && (
                <Alert color="blue" variant="light" title="No simulation sample for this design yet" mt="sm">
                    <Text size="sm">
                        Run Simulation to estimate hit frequency, volatility and the largest observed win, including
                        any configured features. The exact card below states whether its RTP is a whole-round or a
                        paid-spin reference.
                        {state.earlierRuns === 0
                            ? ""
                            : ` ${state.earlierRuns.toLocaleString("en-US")} earlier simulation report${state.earlierRuns === 1 ? "" : "s"} belong${state.earlierRuns === 1 ? "s" : ""} to an earlier design and ${state.earlierRuns === 1 ? "is" : "are"} not used here.`}
                    </Text>
                </Alert>
            )}

            {state.status === "error" && (
                <Alert color="yellow" variant="light" title="Whole-round summary unavailable" mt="sm">
                    <Text size="sm">{state.message}</Text>
                </Alert>
            )}
        </>
    );

    return (
        <Paper
            withBorder
            p="md"
            radius="md"
            mb="md"
            data-pokie-overview-summary="whole-round"
            data-pokie-overview-summary-state={state.status}
        >
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                <div>
                    <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
                        Round summary
                    </Text>
                    <Title order={3}>
                        {exact?.freeGames === undefined ? "RTP summary" : "Whole round (incl. free games)"}
                    </Title>
                </div>
                <Button size="sm" variant="default" onClick={onOpenSimulation}>
                    Open Simulation
                </Button>
            </Group>

            {exact !== undefined && (
                <div data-pokie-exact-headline="true">
                    {exactWholeRoundUnavailable ? (
                        <>
                            <Group align="baseline" gap="xs" mt="sm" wrap="wrap">
                                <Text fw={700} fz={28} lh={1.05} data-pokie-overview-whole-round-unavailable="true">
                                    Whole-round RTP unavailable
                                </Text>
                                <Badge color="yellow" variant="light" tt="none">
                                    Paid-spin exact only
                                </Badge>
                            </Group>
                            <Text size="sm" c="dimmed" mt={2}>
                                Paid-spin exact RTP is {formatAnalysisNumber(exact.paidRtp * 100, 4)}%, but this is not the
                                player-facing whole-round RTP. {exact.wholeRoundUnavailable}
                            </Text>
                        </>
                    ) : (
                        <>
                            <Group align="baseline" gap="xs" mt="sm" wrap="wrap">
                                <Text fw={700} fz={34} lh={1.05}>
                                    {formatAnalysisNumber((exactWholeRound ? exact.rtp : exact.paidRtp) * 100, 4)}%
                                </Text>
                                <Badge color="teal" variant="light" tt="none">
                                    Exact
                                </Badge>
                                <Text size="sm" c="dimmed">
                                    {exactRtpLabel(exactWholeRound, exact.freeGames !== undefined)}
                                    <MathTermHelp term="Exact math">
                                        A complete enumeration of every possible paid-spin outcome and its weight; exact for the model it covers, not a sample or a certification.
                                    </MathTermHelp>
                                </Text>
                            </Group>
                            <Text size="xs" c="dimmed" mt={2}>
                                {exactReferenceText(exactWholeRound, exact.freeGames !== undefined, exact.outcomes)}
                            </Text>
                        </>
                    )}
                    {exact.freeGames !== undefined && (
                        <Group gap="lg" mt="xs" wrap="wrap" data-pokie-overview-bonus-metrics="true">
                            <OverviewMetric
                                label="Free-games trigger"
                                value={`${(exact.freeGames.triggerProbability * 100).toFixed(4)}% · 1 in ${formatOneIn(exact.freeGames.triggerProbability)}`}
                            />
                            {exact.freeRtp !== undefined && (
                                <OverviewMetric
                                    label="Free-games RTP"
                                    value={`${(exact.freeRtp * 100).toFixed(4)}%`}
                                />
                            )}
                            <OverviewMetric
                                label="Average free games"
                                value={`${exact.freeGames.expectedAward.toFixed(2)} free games · ${exact.freeGames.expectedFreeSpins.toFixed(2)} expected incl. retriggers`}
                            />
                            {exact.wholeRoundMetrics !== undefined && (
                                <>
                                    <OverviewMetric
                                        label="Hit frequency (whole round, exact)"
                                        value={`${(exact.wholeRoundMetrics.hitFrequency * 100).toFixed(4)}%`}
                                    />
                                    <OverviewMetric
                                        label="Volatility (σ, whole round, exact)"
                                        value={exact.wholeRoundMetrics.standardDeviation.toFixed(4)}
                                    />
                                </>
                            )}
                        </Group>
                    )}
                </div>
            )}

            <div data-pokie-overview-sample="visible" style={{marginTop: "var(--mantine-spacing-sm)"}}>
                {state.status === "ready" && (
                    <Text size="sm" c="dimmed" fw={600}>
                        Latest whole-round sample — behavioural estimate, not the exact reference
                    </Text>
                )}
                {sampleBody}
            </div>
            <div style={{marginTop: "var(--mantine-spacing-md)"}}>
                <ProfileTargetsCard projectRoot={projectRoot} metrics={profileMetrics} />
            </div>
            {!exactWholeRound && exact !== undefined && (
                <Text size="xs" c="dimmed" mt="sm" data-pokie-exact-paid-spin-reference="true">
                    Exact paid-spin reference: {formatAnalysisNumber(exact.paidRtp * 100, 4)}% from{" "}
                    {exact.outcomes.toLocaleString("en-US")} outcomes. This is not the whole-round RTP.
                </Text>
            )}
        </Paper>
    );
}

function OverviewMetric({label, value, accessory}: {label: ReactNode; value: string; accessory?: ReactNode}) {
    return (
        <div>
            <Text size="xs" c="dimmed">
                {label}
            </Text>
            <Group gap={6} align="center" wrap="nowrap">
                <Text fw={700} size="lg">
                    {value}
                </Text>
                {accessory}
            </Group>
        </div>
    );
}
