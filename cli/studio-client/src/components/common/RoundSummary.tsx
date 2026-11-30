import {Alert, Table, Text} from "@mantine/core";
import {IconCircleCheck} from "@tabler/icons-react";
import {useState} from "react";
import {deriveBetModeId} from "../../../../client/player";
import type {StudioRuntimeSessionView} from "../../api/types";
import {describeRoundRecord} from "../../domain/interpret/Replay";
import {formatCount} from "../../domain/formatCount";
import {describeRuntimeScreen, extractAdditionalRoundFields} from "../../domain/interpret/Runtime";
import {AdvancedDisclosure} from "./AdvancedDisclosure";
import {CodeBlock} from "./CodeBlock";
import {GameScreenView} from "./GameScreenView";
import {PageSection} from "./PageSection";
import {RoundRecordInspector} from "./RoundRecordInspector";
import {describeRoundPresentation} from "./roundPresentation";

function PaidRoundBreakdown({round}: {round: NonNullable<StudioRuntimeSessionView["logicalRound"]>}) {
    if (round.subrounds.length <= 1) return null;
    return (
        <PageSection legend="Paid round breakdown">
            <Text size="xs" c="dimmed" mb="xs">
                The screen above is the current step. Every spin in this paid round is listed here.
            </Text>
            <Table.ScrollContainer minWidth={520}>
                <Table aria-label="Paid round breakdown">
                    <Table.Thead>
                        <Table.Tr>
                            <Table.Th>Spin</Table.Th>
                            <Table.Th>Kind</Table.Th>
                            <Table.Th>Stake</Table.Th>
                            <Table.Th>Win</Table.Th>
                            <Table.Th>Payout</Table.Th>
                            <Table.Th>Credits</Table.Th>
                        </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                        {round.subrounds.map((subround, index) => (
                            <Table.Tr key={subround.id}>
                                <Table.Td>{index + 1}</Table.Td>
                                <Table.Td>{subround.stake === 0 ? "Free spin" : "Paid spin"}</Table.Td>
                                <Table.Td>{subround.stake.toFixed(2)}</Table.Td>
                                <Table.Td>{subround.win.toFixed(2)}</Table.Td>
                                <Table.Td>{subround.payout.toFixed(2)}</Table.Td>
                                <Table.Td>{subround.credits === undefined ? "—" : subround.credits.toFixed(2)}</Table.Td>
                            </Table.Tr>
                        ))}
                    </Table.Tbody>
                </Table>
            </Table.ScrollContainer>
            <Text size="xs" c="dimmed" mt={4}>
                Win is the evaluated win for that spin; payout is the amount applied to the paid round. A free spin has stake 0.
            </Text>
        </PageSection>
    );
}

function formatFieldValue(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    if (typeof value === "number" || typeof value === "boolean") {
        return String(value);
    }
    if (value === null || value === undefined) {
        return "—";
    }
    return JSON.stringify(value);
}

function formatAmount(value: number | undefined): string {
    return value === undefined ? "—" : value.toFixed(2);
}

// The shared "readable round" view for any surface that has a live StudioRuntimeSessionView to show --
// currently the Play tab, but common (not page-local) so any other surface that gains one renders the
// same balance/bet/win/screen breakdown. Whenever this exact round's session captured a full
// RoundRecord (`debug.artifact` -- only present once debug mode is on and the session supports
// building one, see StudioRuntimeSessionView's own doc comment), this delegates entirely to
// RoundRecordInspector -- the same screen/wins/positions/feature-event/state-snapshot presentation
// Replay's own recorded/recreated/simulation-sampled rounds already render through, rather than a
// bespoke, less detailed view of the same round. Falls back to a flat balance/bet/win/screen table (with
// a generic "Additional round data" table for whatever extra public fields the game's own serializer
// returned -- see extractAdditionalRoundFields's own doc comment) only when no artifact was captured
// (debug mode off, or a non-video-slot session that never builds one).
export function RoundSummary({
    session,
    selectedBet,
    selectedBetMode,
    availableBets,
    availableModeIds,
    onSelectBet,
    onSelectBetMode,
}: {
    session: StudioRuntimeSessionView;
    selectedBet?: number;
    selectedBetMode?: string;
    // Play owns the live session choices. They remain available after a round's artifact is captured,
    // even for serializers whose captured state omits its initial payload.
    availableBets?: number[];
    availableModeIds?: string[];
    onSelectBet?: (bet: number) => void;
    onSelectBetMode?: (modeId: string) => void;
}) {
    let roundTitle = "Paid round complete";
    if (session.logicalRound?.status === "pending") roundTitle = "Paid round in progress";
    if (session.logicalRound?.status === "exhausted") roundTitle = "Paid round stopped at its bound";
    // A pending paid round was staked at its entry bet and its remaining free/bonus screens are not
    // charged again. Letting the player switch bet or mode here made "Total bet" describe a next round
    // that cannot start yet, while the round breakdown still (correctly) showed the original stake.
    // Keep the current round's own bet/mode visible and non-selectable until it settles; the selector
    // returns afterwards for the next spin.
    const roundPending = session.logicalRound?.status === "pending";
    const [artifactInspectorOpen, setArtifactInspectorOpen] = useState(false);
    const roundWin = session.logicalRound?.totalWin ?? session.debug?.artifact?.totalWin ?? session.win;
    const roundOutcome = roundWin !== undefined && roundWin > 0 ? (
        <Alert color="green" variant="light" icon={<IconCircleCheck size={16} />} title={roundTitle} mb="md">
            {session.logicalRound ? `Paid-round win ${roundWin.toFixed(2)}. Payout ${session.logicalRound.totalPayout.toFixed(2)}.` : `You won ${roundWin.toFixed(2)}.`}
        </Alert>
    ) : (
        <Text size="sm" c="dimmed" mb="md">
            {roundTitle} — {session.logicalRound ? `no win ${session.logicalRound.status === "completed" ? "in" : "so far in"} this paid round. Payout ${session.logicalRound.totalPayout.toFixed(2)}.` : "no win this round."}
        </Text>
    );
    if (session.debug?.artifact) {
        const artifact = describeRoundRecord(session.debug.artifact);
        const presentation = describeRoundPresentation(session.debug.stateBefore, session.debug.stateAfter, artifact.betMode, artifact.steps[artifact.steps.length - 1]?.featureEvents, session);
        const stepScoped = session.logicalRound !== undefined && artifact.stake !== session.logicalRound.totalStake;
        const roundBet = presentation.currentBet ?? artifact.stake;
        const roundMode = presentation.currentModeId ?? artifact.betMode;
        const displayedAvailableBets = roundPending ? [] : (availableBets ?? presentation.availableBets);
        const displayedBet = roundPending ? roundBet : (selectedBet ?? roundBet);
        const displayedAvailableModes = roundPending ? [] : (availableModeIds ?? presentation.availableModeIds);
        const displayedMode = roundPending ? roundMode : (selectedBetMode ?? roundMode);
        return (
            <div>
                {roundOutcome}

                {/* The player-facing result is first: static configuration comes from the captured
                    session/Game Model, balance from the session, and this round's screen/wins/mode from
                    the immutable RoundRecord.  The full inspector remains available below without
                    displacing normal play behind provenance or JSON. */}
                <GameScreenView logicalRound={session.logicalRound}
                    sequenceSelections={session.sequenceSelections} sequenceStatistics={session.sequenceStatistics}
                    screen={artifact.screen}
                    visibleRowCoverage={artifact.steps[artifact.steps.length - 1]?.visibleRowCoverage}
                    wins={artifact.wins}
                    credits={session.credits}
                    totalWin={artifact.totalWin}
                    payoutMultiplier={artifact.payoutMultiplier}
                    paytable={presentation.paytable}
                    featureCounters={presentation.featureCounters}
                    lines={presentation.lines}
                    availableBets={displayedAvailableBets}
                    currentBet={displayedBet}
                    onSelectBet={onSelectBet}
                    availableModeIds={displayedAvailableModes}
                    currentModeId={displayedMode}
                    onSelectMode={onSelectBetMode}
                />
                <Text size="xs" c="dimmed" mt={4}>
                    Paylines, reels and rows are numbered from 1 here.
                </Text>

                {/* Structured win rows, state snapshots and raw feature payloads are inspection data,
                    not a second player screen.  Keep them behind this explicit disclosure; the
                    player above already owns the player-facing win/highlight, payline and
                    feature-counter presentation. */}
                {stepScoped && (
                    <Text size="xs" c="dimmed" mb="xs">
                        This screen is the current step. The paid round contains{" "}
                        {formatCount(session.logicalRound?.mathematicalCursor ?? 0, "spin")} with total stake{" "}
                        {formatAmount(session.logicalRound?.totalStake)} and total payout{" "}
                        {formatAmount(session.logicalRound?.totalPayout)}; the breakdown below lists every spin.
                    </Text>
                )}
                {stepScoped && session.logicalRound !== undefined && <PaidRoundBreakdown round={session.logicalRound} />}
                <details onToggle={(event) => setArtifactInspectorOpen(event.currentTarget.open)}>
                    <summary>{stepScoped ? "Inspect current spin record" : "Inspect round record"}</summary>
                    {artifactInspectorOpen && (
                        <RoundRecordInspector
                            artifact={artifact}
                            recordScope={stepScoped ? "step" : "round"}
                            sequenceStatistics={session.sequenceStatistics}
                            credits={session.credits}
                            stateBefore={session.debug.stateBefore}
                            stateAfter={session.debug.stateAfter}
                            omitScreen
                        />
                    )}
                </details>
            </div>
        );
    }

    // studioRequestId/studioRound/studioRecordedAt/studioSource/studioOperation/studioProjectRoot/
    // studioSeed are all Studio's own bookkeeping (see StudioRuntimeSessionView's own doc comment), never
    // part of the game's actual public response -- excluded here alongside `debug` so "Public response"
    // stays an honest dump of what the game server itself returned.
    const {
        debug,
        studioRequestId: _studioRequestId,
        studioRound: _studioRound,
        studioRecordedAt: _studioRecordedAt,
        studioSource: _studioSource,
        studioOperation: _studioOperation,
        studioProjectRoot: _studioProjectRoot,
        studioSeed: _studioSeed,
        ...publicFields
    } = session;
    const additional = extractAdditionalRoundFields(session);
    const hasAdditional = Object.keys(additional).length > 0;
    const fallbackBet = session.bet;
    const fallbackMode = deriveBetModeId(session.betModeId);
    const displayedAvailableBets = roundPending ? [] : availableBets;
    const displayedBet = roundPending ? fallbackBet : (selectedBet ?? fallbackBet);
    const displayedAvailableModes = roundPending ? [] : availableModeIds;
    const displayedMode = roundPending ? fallbackMode : (selectedBetMode ?? fallbackMode);

    return (
        <div>
            {roundOutcome}

            <Table withRowBorders={false} mb="sm">
                <Table.Tbody>
                    <Table.Tr>
                        <Table.Th>Session id</Table.Th>
                        <Table.Td style={{overflowWrap: "anywhere"}}>{session.sessionId}</Table.Td>
                    </Table.Tr>
                    <Table.Tr>
                        <Table.Th>Round</Table.Th>
                        <Table.Td>{session.studioRound ?? "—"}</Table.Td>
                    </Table.Tr>
                    <Table.Tr>
                        <Table.Th>Bet</Table.Th>
                        <Table.Td>{session.bet !== undefined ? session.bet.toFixed(2) : "—"}</Table.Td>
                    </Table.Tr>
                </Table.Tbody>
            </Table>

            {session.screen && (
                <GameScreenView logicalRound={session.logicalRound}
                    sequenceSelections={session.sequenceSelections} sequenceStatistics={session.sequenceStatistics}
                    screen={describeRuntimeScreen(session.screen) ?? []}
                    visibleRowCoverage={Array.isArray(session.visibleRowCoverage) ? session.visibleRowCoverage as number[] : undefined}
                    credits={session.credits}
                    totalWin={session.win}
                    payoutMultiplier={session.win !== undefined && session.bet !== undefined && session.bet !== 0 ? session.win / session.bet : undefined}
                    availableBets={displayedAvailableBets}
                    currentBet={displayedBet}
                    onSelectBet={onSelectBet}
                    availableModeIds={displayedAvailableModes}
                    currentModeId={displayedMode}
                    onSelectMode={onSelectBetMode}
                />
            )}

            {hasAdditional && (
                <PageSection legend="Additional round data">
                    <Table withRowBorders={false}>
                        <Table.Tbody>
                            {Object.entries(additional).map(([key, value]) => (
                                <Table.Tr key={key}>
                                    <Table.Th>{key}</Table.Th>
                                    <Table.Td style={{overflowWrap: "anywhere"}}>{formatFieldValue(value)}</Table.Td>
                                </Table.Tr>
                            ))}
                        </Table.Tbody>
                    </Table>
                </PageSection>
            )}

            <AdvancedDisclosure detail="technical data">
                <Text size="sm" fw={600} mb={4}>
                    Public response
                </Text>
                <CodeBlock>{JSON.stringify(publicFields, null, 2)}</CodeBlock>
                <Text size="sm" fw={600} mt="sm" mb={4}>
                    Debug response
                </Text>
                {debug === undefined ? (
                    <Text size="sm" c="dimmed">
                        No internal/debug data was captured for this round.
                    </Text>
                ) : (
                    <CodeBlock>{JSON.stringify(debug, null, 2)}</CodeBlock>
                )}
            </AdvancedDisclosure>
        </div>
    );
}
