import type {LogicalRoundDelivery} from "../../../../../src/runtime/projectLogicalRound.js";
import {useLayoutEffect, useRef} from "react";
import {
    createPlayerRoundElements,
    deriveWinHighlightsFromRoundRecordWins,
    renderPlayerRound,
    type FeatureCounter,
    type GenericRoundRecordWin,
    type LineDefinitionView,
    type PaytableView as PaytableViewData,
    type PlayerRoundElements,
} from "../../../../client/player";
import {useActiveSymbolArtwork} from "./SymbolPresentation";

// The one place Studio's round-inspection surfaces (Play, Replay -- recorded/recreated/simulation-
// sampled rounds, Session Spin -- an Outcome Source draw) actually mount cli/client/player's
// own renderPlayerRound entrypoint, via refs -- not a second, independently-maintained React/Mantine
// re-presentation of the same screen/wins/paytable/bets/modes/features data (see this repo's own
// cli/client/main.ts and pokie-examples' src/ui/ui.ts for the two other consumers of that exact module).
// React only mounts Player's container elements and re-invokes that idempotent entrypoint when props
// change; it never composes individual player sections. Only a win's own already-computed
// winningPositions/metadata.definition are read (via deriveWinHighlightsFromRoundRecordWins) -- no win,
// line, or feature outcome is calculated here.
//
// A section only mounts at all when its caller actually has that data -- RoundRecord carries no
// paytable/bets/modes/feature-counter fields today (see PaytableView.tsx's own doc comment for the same
// story about paytable specifically), so those sections are simply absent for every current Studio
// caller, the same honest "not available" default cli/client/player's own renderBetInfo/renderModeInfo
// already apply when a session never reports more than one choice.
export function CanonicalPlayerView({
    reelsSymbols,
    logicalRound,
    sequenceSelections,
    sequenceStatistics,
    wins,
    visibleRowCoverage,
    paytable,
    featureCounters,
    lines,
    availableBets,
    currentBet,
    onSelectBet,
    availableModeIds,
    currentModeId,
    onSelectMode,
    credits,
    totalWin,
    payoutMultiplier,
}: {
    reelsSymbols: string[][];
    logicalRound?: LogicalRoundDelivery;
    sequenceSelections?: readonly import("../../../../../src/session/videoslot/combinations/WeightedSequenceVariant.js").ReelSequenceSelection[];
    sequenceStatistics?: readonly import("../../../../../src/session/videoslot/combinations/WeightedSequenceVariant.js").ReelSequenceStatistics[];
    visibleRowCoverage?: readonly number[];
    wins?: readonly GenericRoundRecordWin[];
    paytable?: PaytableViewData;
    featureCounters?: FeatureCounter[];
    lines?: LineDefinitionView[];
    availableBets?: number[];
    currentBet?: number;
    onSelectBet?: (bet: number) => void;
    availableModeIds?: string[];
    currentModeId?: string;
    onSelectMode?: (modeId: string) => void;
    credits?: number;
    totalWin?: number;
    payoutMultiplier?: number;
}) {
    const displayedScreen = logicalRound?.currentStep ? logicalRound.currentStep.screen.map(reel => [...reel]) as string[][] : reelsSymbols;
    const displayedWins = logicalRound?.currentStep?.wins ?? wins;
    const displayedWin = logicalRound?.currentStep?.totalWin ?? totalWin;
    // A saved cascade delivery can show a zero-win step after its subround was already settled.
    // Normalize that step's win to the entry bet, never to the caller's aggregate artifact ratio.
    const rawMultiplier = logicalRound?.currentStep
        ? logicalRound.currentStep.totalWin / logicalRound.entry.bet
        : payoutMultiplier;
    // A free spin has stake 0, so "win / stake" is not a meaningful multiplier. A positive win next
    // to a literal "0.00×" reads as a contradiction; hide the row rather than inventing a ratio.
    const displayedMultiplier = rawMultiplier !== undefined && Number.isFinite(rawMultiplier) &&
        !(displayedWin !== undefined && displayedWin > 0 && rawMultiplier === 0)
        ? rawMultiplier
        : undefined;
    // A feature round shows one screen at a time. Calling the step's own win "Win" next to a
    // paid-round total above it reads as a contradiction when the last free spin paid nothing.
    const stepScoped = (logicalRound?.subrounds.length ?? 0) > 1;
    const displayedCoverage = logicalRound?.currentStep?.visibleRowCoverage ?? visibleRowCoverage;
    const artwork = useActiveSymbolArtwork();
    const playerRootRef = useRef<HTMLDivElement>(null);
    // The player owns its own DOM contract. Rebuilding that skeleton on every Studio render would
    // reset native <details> state (Paylines/Paytable) while the user is reading it, so mount the
    // skeleton once per root and let renderPlayerRound update the existing elements in place.
    const playerElementsRef = useRef<{root: HTMLDivElement; elements: PlayerRoundElements} | null>(null);

    useLayoutEffect(() => {
        const root = playerRootRef.current;
        if (!root) {
            return;
        }
        const highlights = deriveWinHighlightsFromRoundRecordWins(displayedWins ?? [], displayedScreen.length);
        let mounted = playerElementsRef.current;
        if (mounted === null || mounted.root !== root) {
            mounted = {root, elements: createPlayerRoundElements(root)};
            playerElementsRef.current = mounted;
        }
        const elements = mounted.elements;
        if (logicalRound?.currentStep) {
            const winLabel = elements.totalWinRow?.querySelector("dt");
            const multiplierLabel = elements.payoutMultiplierRow?.querySelector("dt");
            if (winLabel) winLabel.textContent = stepScoped ? "Win on this screen" : "Win";
            if (multiplierLabel) multiplierLabel.textContent = stepScoped ? "Screen win multiplier (× bet)" : "Win multiplier (× bet)";
        }
        renderPlayerRound(
            elements,
            {
                credits,
                totalWin: displayedWin,
                roundWin: stepScoped ? logicalRound?.totalWin : undefined,
                payoutMultiplier: displayedMultiplier,
                formatCredits: (value) => value.toFixed(2),
                formatTotalWin: (value) => value.toFixed(2),
                formatPayoutMultiplier: (value) => value.toFixed(2),
                reelsSymbols: displayedScreen,
                visibleRowCoverage: displayedCoverage,
                highlights,
                featureCounters,
                lines,
                paytable,
                availableBets,
                currentBet,
                onSelectBet,
                availableModeIds,
                currentModeId,
                onSelectMode,
                artworkUrlForSymbol: (symbolId) => {
                    const reference = artwork[symbolId];
                    return reference === undefined ? undefined : `/api/project/symbol-artwork?path=${encodeURIComponent(reference)}`;
                },
            },
        );
    }, [artwork, availableBets, availableModeIds, credits, currentBet, currentModeId, featureCounters, lines, onSelectBet, onSelectMode, paytable, displayedMultiplier, displayedScreen, displayedWin, displayedCoverage, displayedWins, logicalRound?.currentStep, logicalRound?.subrounds.length, logicalRound?.totalWin, stepScoped]);

    return <><div className="pokie-player-card" ref={playerRootRef} />{sequenceSelections?.length || sequenceStatistics?.length ? <section aria-label="Reel sequence selections">
        <h4>Reel sequences</h4>
        <ul>{sequenceSelections?.map(selection => <li key={selection.reelIndex}>Reel {selection.reelIndex + 1}: {selection.variantId} ({selection.context})</li>)}</ul>
        {sequenceStatistics?.map(reel => <div key={reel.reelIndex}>Reel {reel.reelIndex + 1}, {reel.selections} selections<ul>{reel.variants.map(variant => <li key={variant.id}>{variant.id}: configured {variant.probability}, observed {variant.frequency} ({variant.count})</li>)}</ul></div>)}
    </section> : null}</>;
}
