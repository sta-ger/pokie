import {Alert, Anchor, Button, Checkbox, Group, Modal, NumberInput, Progress, SegmentedControl, Stack, Text, TextInput} from "@mantine/core";
import {useEffect, useRef, useState} from "react";
import {formatAnalysisNumber} from "../../../../../src/internal/formatAnalysisNumber";
import {describeRtpSanityWarning} from "../../../../../src/reporting/describeRtpSanityWarning";
import {previewBlueprintMath} from "../../api/apiClient";
import type {StudioBlueprintMathPreviewView} from "../../api/types";
import {useStudioApi} from "../../context/StudioApiProvider";
import {errorMessage} from "../../domain/errorMessage";
import {asStringList} from "../../domain/asStringList";
import {
    applyScatterFreeGamesSetup,
    placeWildOnEveryReel,
    readFreeGames,
    repeatSelectedReelStrips,
} from "../../domain/blueprintFormOps";
import {
    defaultScatterReels,
    previewScatterFreeGamesSetup,
    suggestScatterSymbolId,
    suggestWildSymbolId,
} from "../../domain/scatterFreeGamesSetup";
import type {BlueprintMutate} from "../../hooks/useBlueprintEditor";
import {ErrorState} from "../common/ErrorState";
import {LoadingState} from "../common/LoadingState";

function wildAwareDemoStopTarget(selectedReelCount: number): number {
    if (selectedReelCount >= 3) return 7;
    if (selectedReelCount === 2) return 8;
    return 9;
}

type ExactPreviewState =
    | {status: "idle"}
    | {status: "loading"}
    | {status: "ok"; view: Extract<StudioBlueprintMathPreviewView, {status: "ok"}>}
    | {status: "unavailable"; message: string}
    | {status: "error"; message: string};

// One guided path for the two coupled edits that a first free-games feature always needs: a scatter
// symbol that exists on the reels, and the free-games mechanic that uses it. It deliberately previews
// the exact trigger/retrigger math from the same literal-strip model the game will use, and refuses a
// supercritical starter instead of letting the author discover an unbounded RTP later.
export function ScatterFreeGamesWizard({
    blueprint,
    mutate,
    opened,
    onClose,
    onAdded,
}: {
    blueprint: Record<string, unknown>;
    mutate: BlueprintMutate;
    opened: boolean;
    onClose: () => void;
    /** Lets the editor offer the required whole-round RTP rescale immediately after the feature lands. */
    onAdded?: () => void;
}) {
    const existing = readFreeGames(blueprint);
    const [symbolId, setSymbolId] = useState(() => suggestScatterSymbolId(blueprint));
    const existingWilds = asStringList(blueprint.wilds);
    const wildSymbolId = existingWilds[0] ?? suggestWildSymbolId(blueprint);
    const [addWild, setAddWild] = useState(() => existingWilds.length === 0);
    const reelStripLengths = Array.isArray(blueprint.reelStrips)
        ? blueprint.reelStrips.map((strip) => Array.isArray(strip) ? strip.length : 0)
        : [];
    const literalReels = reelStripLengths.length > 0
        && !Array.isArray(blueprint.reelSequences)
        && blueprint.reelStripGeneration === undefined
        && blueprint.symbolWeights === undefined;
    const [selectedReels, setSelectedReels] = useState<number[]>(() => defaultScatterReels(reelStripLengths.length));
    // The optional wild starter appends one stop to each literal reel (unless that reel already has
    // the wild). Include that stop in the local trigger preview and in the demo-reel target so the
    // one-click starter still fits the 25,000-outcome exact-preview cap.
    const wildAlreadyOnEveryReel = Array.isArray(blueprint.reelStrips)
        && blueprint.reelStrips.length > 0
        && blueprint.reelStrips.every((strip) => Array.isArray(strip) && strip.includes(wildSymbolId));
    const wildAddsStop = addWild && !wildAlreadyOnEveryReel;
    const [longerDemoReels, setLongerDemoReels] = useState(true);
    const canUseLongerDemoReels = selectedReels.length > 0 && selectedReels.length <= 3;
    const useLongerDemoReels = longerDemoReels && canUseLongerDemoReels;
    // Repeating each selected strip preserves its symbol proportions, so the base-game mix is not
    // silently changed. With a wild appended to every reel, the selected strips need one fewer stop
    // than the old 10-stop target to stay under the 25,000-outcome exact-preview cap.
    const demoStopTarget = wildAddsStop ? wildAwareDemoStopTarget(selectedReels.length) : 10;
    const effectiveReelStripLengths = useLongerDemoReels
        ? reelStripLengths.map((length, index) =>
            selectedReels.includes(index) && length > 0
                ? Math.max(length, demoStopTarget)
                : length,
        )
        : reelStripLengths;
    const previewReelStripLengths = effectiveReelStripLengths.map((length) => wildAddsStop && length > 0 ? length + 1 : length);
    const effectiveOutcomeSpace = previewReelStripLengths.reduce(
        (product, length) => product * Math.max(1, length),
        1,
    );
    // A new demo must not start above 100% RTP with an unbounded retrigger tail. On the 5-stop starter
    // with the longer demo reels these awards land in the normal range; the exact preview below
    // remains the authority and shows the actual total for the current reels.
    const [awards, setAwards] = useState<Record<number, number | string>>(() => ({
        3: existing?.awardsByCount["3"] ?? 7,
        4: existing?.awardsByCount["4"] ?? 10,
        5: existing?.awardsByCount["5"] ?? 13,
    }));
    // A cap is part of the safe demo default for a *new* feature. An existing authored choice is
    // preserved (including an explicitly uncapped one); clearing the field still opts into the
    // uncapped path explicitly.
    const [maxFreeGames, setMaxFreeGames] = useState<number | string | undefined>(() =>
        existing === undefined ? 50 : existing.maxFreeGames,
    );
    // User-facing starting points. The exact preview still decides whether a choice is safe for
    // the current reels; these presets only save the author from inventing award/cap numbers first.
    const [awardPreset, setAwardPreset] = useState<"safe" | "conservative" | "generous" | "custom">(
        existing === undefined ? "safe" : "custom",
    );
    const applyAwardPreset = (value: string): void => {
        const preset = value as "safe" | "conservative" | "generous" | "custom";
        setAwardPreset(preset);
        if (preset === "safe") {
            setAwards({3: 7, 4: 10, 5: 13});
            setMaxFreeGames(50);
        } else if (preset === "conservative") {
            setAwards({3: 3, 4: 5, 5: 8});
            setMaxFreeGames(25);
        } else if (preset === "generous") {
            setAwards({3: 10, 4: 15, 5: 25});
            setMaxFreeGames(100);
        }
    };
    // A guided demo still needs an explicit acknowledgement. The copy above explains the values,
    // but you must actively confirm they are not treating this as a balanced production game.
    const [demoAcknowledged, setDemoAcknowledged] = useState(false);
    const rows = typeof blueprint.rows === "number" && blueprint.rows > 0 ? blueprint.rows : 3;
    const parsedAwards = {
        3: Number(awards[3] ?? 0),
        4: Number(awards[4] ?? 0),
        5: Number(awards[5] ?? 0),
    };
    const invalidAward = [3, 4, 5].some((count) => !Number.isFinite(parsedAwards[count as 3 | 4 | 5]) || parsedAwards[count as 3 | 4 | 5] < 0);
    const parsedMaxFreeGames = maxFreeGames === "" || maxFreeGames === undefined ? undefined : Number(maxFreeGames);
    const invalidMaxFreeGames =
        parsedMaxFreeGames !== undefined && (!Number.isSafeInteger(parsedMaxFreeGames) || parsedMaxFreeGames < 1);
    const preview = previewScatterFreeGamesSetup({
        rows,
        reelStripLengths: previewReelStripLengths,
        selectedReels,
        awards: invalidAward ? {3: 0, 4: 0, 5: 0} : parsedAwards,
    });
    const fetchImpl = useStudioApi();
    const [exactPreview, setExactPreview] = useState<ExactPreviewState>({status: "idle"});
    const [exactProgress, setExactProgress] = useState<{processed: bigint; total: bigint}>();
    const [exactElapsedSeconds, setExactElapsedSeconds] = useState(0);
    const exactLifecycle = useRef({generation: 0, active: undefined as AbortController | undefined});
    useEffect(() => {
        const lifecycleRef = exactLifecycle.current;
        lifecycleRef.generation++;
        lifecycleRef.active?.abort();
        lifecycleRef.active = undefined;
        setExactPreview({status: "idle"});
        setExactProgress(undefined);
        return () => {
            lifecycleRef.generation++;
            lifecycleRef.active?.abort();
        };
    }, [blueprint, symbolId, selectedReels, awards, maxFreeGames, longerDemoReels, fetchImpl]);
    // The exact request is opaque server work with no progress channel. An elapsed clock is the honest
    // signal that it is still running, especially once a 25,000-outcome preview passes a few seconds.
    useEffect(() => {
        if (exactPreview.status !== "loading") {
            setExactElapsedSeconds(0);
            return undefined;
        }
        const startedAt = Date.now();
        setExactElapsedSeconds(0);
        const timer = window.setInterval(() => {
            setExactElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [exactPreview.status]);
    const symbols = asStringList(blueprint.symbols);
    const trimmedId = symbolId.trim();
    let error: string | undefined;
    if (!literalReels) {
        error = "This guided setup works with manual reel strips. Add the scatter in Reels first, or use Symbols.";
    } else if (trimmedId.length === 0) {
        error = "Enter a symbol id for the new scatter.";
    } else if (symbols.includes(trimmedId)) {
        error = `Symbol "${trimmedId}" already exists. Choose a new id, or mark the existing symbol as a scatter in Symbols.`;
    } else if (selectedReels.length < 3) {
        error = "Select at least three reels: the 3/4/5-scatter award table needs three visible scatters to trigger.";
    } else if (invalidAward) {
        error = "Enter a non-negative number of free games for each award.";
    } else if (invalidMaxFreeGames) {
        error = "Enter a whole-number free-games cap of at least 1, or leave the cap blank.";
    } else if (preview.retriggerFactor >= 1 && parsedMaxFreeGames === undefined) {
        error = "This setup can retrigger without a hard cap: trigger probability × average award ≥ 1 would leave total RTP unbounded. Reduce the awards, use fewer scatter reels, or set a maximum free-games cap below.";
    }
    const applyToDraft = (draft: Record<string, unknown>): void => {
        if (useLongerDemoReels) repeatSelectedReelStrips(draft, selectedReels, demoStopTarget, {exactLength: true});
        applyScatterFreeGamesSetup(draft, trimmedId, selectedReels, parsedAwards, {
            maxFreeGames: parsedMaxFreeGames,
        });
        // Apply the wild after the scatter: chooseScatterReplacementIndex prefers an unpaid symbol,
        // so adding the wild first would make it the likely stop replaced by the scatter.
        if (addWild) placeWildOnEveryReel(draft, wildSymbolId);
    };
    const calculateExactRtp = (): void => {
        if (error !== undefined) return;
        exactLifecycle.current.active?.abort();
        const controller = new AbortController();
        exactLifecycle.current.active = controller;
        const generation = ++exactLifecycle.current.generation;
        const isCurrent = (): boolean => exactLifecycle.current.generation === generation && !controller.signal.aborted;
        const draft = JSON.parse(JSON.stringify(blueprint)) as Record<string, unknown>;
        applyToDraft(draft);
        setExactPreview({status: "loading"});
        setExactProgress(undefined);
        previewBlueprintMath(fetchImpl, draft, controller.signal, (processed, total) => {
            if (isCurrent()) setExactProgress({processed, total});
        })
            .then((view) => {
                if (!isCurrent()) return;
                setExactPreview(view.status === "ok" ? {status: "ok", view} : {status: "unavailable", message: view.message});
            })
            .catch((failure: unknown) => {
                if (isCurrent()) setExactPreview({status: "error", message: errorMessage(failure)});
            })
            .finally(() => {
                if (isCurrent()) setExactProgress(undefined);
            });
    };
    const exactEtaSeconds =
        exactProgress !== undefined &&
        exactProgress.total > 0n &&
        exactProgress.processed > 0n &&
        exactProgress.processed < exactProgress.total &&
        exactElapsedSeconds >= 5
            ? Math.max(
                1,
                Math.round(
                    (exactElapsedSeconds / Number(exactProgress.processed)) *
                        Number(exactProgress.total - exactProgress.processed),
                ),
            )
            : undefined;
    const exactFreeGames = exactPreview.status === "ok" && exactPreview.view.freeGamesRtp.status === "available"
        ? exactPreview.view.freeGamesRtp
        : undefined;
    const exactWholeRoundMaxUpperBound =
        exactPreview.status === "ok" &&
        exactFreeGames !== undefined &&
        exactFreeGames.maxFreeGames !== undefined &&
        Number.isFinite(exactPreview.view.analysis.maxWin)
            ? (exactPreview.view.analysis.maxWin * (1 + exactFreeGames.maxFreeGames)) / exactPreview.view.stake
            : undefined;
    const exactWarning = exactPreview.status === "ok"
        ? describeRtpSanityWarning(exactFreeGames?.totalRtp ?? exactPreview.view.analysis.rtp)
        : undefined;
    let starterMathNote: string;
    if (parsedMaxFreeGames !== undefined && Number.isSafeInteger(parsedMaxFreeGames) && parsedMaxFreeGames >= 1) {
        starterMathNote = `The ${parsedMaxFreeGames}-free-game cap keeps total RTP finite even when the retrigger factor is 1 or higher.`;
    } else if (preview.expectedFreeSpins === undefined) {
        starterMathNote = "The retrigger series does not converge; this starter would have unbounded total RTP.";
    } else {
        starterMathNote = `Expected free spins per trigger including retriggers: ${preview.expectedFreeSpins.toFixed(4)}.`;
    }
    const highScatterFrequency = preview.triggerProbability > 0.02;
    let addDemoTitle: string | undefined;
    if (exactPreview.status === "loading") addDemoTitle = "Wait for the exact RTP calculation to finish, or cancel it before adding.";
    else if (!demoAcknowledged) addDemoTitle = "Confirm that you understand this is a demo setup before adding.";
    const reelLengthDescription =
        reelStripLengths.length > 0 && new Set(reelStripLengths).size === 1
            ? `${reelStripLengths[0]} stops on each of ${reelStripLengths.length} reels`
            : `${reelStripLengths.join(" / ")} stops across the reels`;
    return (
        <Modal
            opened={opened}
            onClose={onClose}
            title="Set up scatter + free games"
            size="xl"
            styles={{body: {display: "flex", flexDirection: "column", maxHeight: "82vh", overflow: "hidden"}}}
            data-pokie-free-games-dialog="true"
        >
            <div style={{flex: 1, overflowY: "auto", minHeight: 0, paddingRight: "var(--mantine-spacing-xs)"}} data-pokie-free-games-scroll="true">
                <Stack gap="sm">
                    <Text size="sm" c="dimmed">
                    Add a new scatter symbol, place it on the reels, enable free games, and optionally put a Wild on
                    every reel in one step. These are <strong>demo starting values, not a balance guarantee</strong>: 7 free games for three
                    scatters, a 50-free-game cap and the longer-demo-reels option enabled. The exact preview below
                    shows the actual total for the current reels; tune the awards, paytable or reel weights after
                    adding the feature. One existing stop on each selected reel is replaced, so the base-game RTP
                    changes too.
                    </Text>
                    <Text size="xs" c="dimmed">
                    This starter has only {reelLengthDescription}. That is useful for a quick demo, but a scatter
                    placed on one stop is visible very often; a production game needs a much rarer scatter. Use the
                    longer-demo-reels option below for a closer demo, or import a PAR sheet for a production-like
                    scatter frequency. The cap keeps retriggers finite; you can clear it explicitly for an unbounded
                    experiment.
                    </Text>
                    <Alert color="gray" variant="light" title="What this means for you">
                        <Text size="sm">
                        About {(preview.triggerProbability * 100).toFixed(2)} in every 100 paid spins trigger the feature
                        in this demo, awarding {preview.expectedAward.toFixed(2)} free games per trigger on average.
                            {parsedMaxFreeGames === undefined
                                ? " No cap is set, so retriggers can run indefinitely."
                                : ` One feature is capped at ${parsedMaxFreeGames} free games.`}
                            {exactFreeGames === undefined
                                ? " Use Calculate exact RTP below to see the whole-round return before adding it."
                                : ` The exact whole-round return is ${formatAnalysisNumber(exactFreeGames.totalRtp * 100, 4)}%.`}
                        </Text>
                    </Alert>
                    <div>
                        <Text size="sm" fw={600} mb={4}>Starting values</Text>
                        <SegmentedControl
                            fullWidth
                            value={awardPreset}
                            onChange={applyAwardPreset}
                            data={[
                                {label: "Demo starter", value: "safe"},
                                {label: "Conservative", value: "conservative"},
                                {label: "Generous", value: "generous"},
                                {label: "Custom", value: "custom"},
                            ]}
                        />
                        <Text size="xs" c="dimmed" mt={4}>
                        Demo starter: 7/10/13 free games, 50 cap. These are not pre-balanced against your current
                        base game. Conservative: 3/5/8, 25 cap. Generous: 10/15/25, 100 cap. Custom keeps the values
                        you enter below. The exact preview remains the authority; after adding, use the whole-round
                        scale offer in the editor if the total RTP is outside your target.
                        </Text>
                    </div>
                    <TextInput
                        label="New scatter symbol id"
                        value={symbolId}
                        onChange={(event) => setSymbolId(event.currentTarget.value)}
                        autoFocus
                    />
                    <Checkbox.Group
                        label="Reels carrying the scatter"
                        value={selectedReels.map(String)}
                        onChange={(values) => setSelectedReels(values.map(Number))}
                    >
                        <Group mt={6} gap="md">
                            {reelStripLengths.map((_, index) => (
                                <Checkbox key={index} value={String(index)} label={`Reel ${index + 1}`} />
                            ))}
                        </Group>
                    </Checkbox.Group>
                    <Checkbox
                        label={`Use longer demo reels (${demoStopTarget}-stop target on the scatter reels)`}
                        description={`Repeats each selected reel toward ${demoStopTarget} stops, including the extra wild stop, so the starter stays within the 25,000-outcome exact-preview cap and lowers the demo trigger frequency without changing unselected reels.`}
                        checked={useLongerDemoReels}
                        disabled={!canUseLongerDemoReels}
                        onChange={(event) => setLongerDemoReels(event.currentTarget.checked)}
                    />
                    {selectedReels.length > 3 && (
                        <Text size="xs" c="dimmed">
                        The longer-demo-reels option is limited to three scatter reels. With more selected reels, the
                        exact preview may exceed its 25,000-outcome cap; turn it off or import a PAR sheet for a
                        production-like scatter frequency.
                        </Text>
                    )}
                    {useLongerDemoReels && effectiveOutcomeSpace > 25_000 && (
                        <Alert color="yellow" variant="light" title="Exact preview may be unavailable">
                        The longer demo reels create {effectiveOutcomeSpace.toLocaleString("en-US")} reel-stop
                        combinations, above the 25,000-outcome exact-preview cap. Turn the option off, or use
                        Simulation / a sampled outcome table for a larger design.
                        </Alert>
                    )}
                    <Checkbox
                        label={`Also add "${wildSymbolId}" as a Wild on every reel`}
                        description="One extra wild stop is appended to each literal reel (reels that already contain it are skipped). The exact preview includes this wild; check the RTP it produces."
                        checked={addWild}
                        disabled={!literalReels}
                        onChange={(event) => setAddWild(event.currentTarget.checked)}
                        data-pokie-wild-starter="true"
                    />
                    <Group align="flex-end" gap="sm">
                        <NumberInput
                            label="3 scatters free games awarded"
                            aria-label="3 scatters free games awarded"
                            min={0}
                            value={awards[3]}
                            onChange={(value) => {
                                setAwardPreset("custom");
                                setAwards((current) => ({...current, 3: value}));
                            }}
                        />
                        <NumberInput
                            label="4 scatters free games awarded"
                            aria-label="4 scatters free games awarded"
                            min={0}
                            value={awards[4]}
                            onChange={(value) => {
                                setAwardPreset("custom");
                                setAwards((current) => ({...current, 4: value}));
                            }}
                        />
                        <NumberInput
                            label="5 scatters free games awarded"
                            aria-label="5 scatters free games awarded"
                            min={0}
                            value={awards[5]}
                            onChange={(value) => {
                                setAwardPreset("custom");
                                setAwards((current) => ({...current, 5: value}));
                            }}
                        />
                    </Group>
                    <NumberInput
                        label="Maximum free games per feature (optional)"
                        aria-label="Maximum free games per feature"
                        description="Caps the trigger award and every retrigger. New setups start with a 50-free-game demo cap; clear it only for an unbounded experiment. Required when the retrigger factor is 1 or higher."
                        min={1}
                        value={maxFreeGames}
                        onChange={(value) => {
                            setAwardPreset("custom");
                            setMaxFreeGames(value);
                        }}
                    />
                    {preview.retriggerFactor >= 1 && parsedMaxFreeGames === undefined && (
                        <Group>
                            <Button size="xs" variant="default" onClick={() => {
                                setAwardPreset("custom");
                                setMaxFreeGames(50);
                            }}>
                            Use a 50-free-game cap
                            </Button>
                        </Group>
                    )}
                    {selectedReels.length < 5 && (
                        <Text size="xs" c="dimmed">
                        With {selectedReels.length} scatter reels, {selectedReels.length < 4 ? "4- and 5-scatter awards are" : "the 5-scatter award is"} unreachable.
                        The engine treats an unreachable count as zero; add the scatter to more reels later if you want that tier.
                        </Text>
                    )}
                    {highScatterFrequency && (
                        <Alert color="yellow" variant="light" title="Scatter frequency is high for a real slot">
                            <Text size="sm">
                            A trigger probability of {(preview.triggerProbability * 100).toFixed(4)}% is still high
                            for a production slot. The safe demo award ladder brings total RTP into a normal range,
                            but a real game still needs a rarer scatter and reels tuned for its market. Import a PAR
                            sheet or lengthen the reels for a production-like frequency; the cap guarantees the
                            feature ends, not that the demo is market-ready.
                            </Text>
                            <Anchor
                                href="#/docs/reel-strip-generation"
                                target="_blank"
                                rel="noreferrer"
                                size="sm"
                                mt={4}
                                display="block"
                            >
                            Read about reel-strip generation (opens a new tab)
                            </Anchor>
                        </Alert>
                    )}
                    <Alert color={preview.retriggerFactor >= 1 && parsedMaxFreeGames === undefined ? "red" : "blue"} variant="light" title="Starter math preview — demo values, not a balanced game">
                        <Text size="sm">
                        Trigger probability: {(preview.triggerProbability * 100).toFixed(4)}%;
                        average award: {preview.expectedAward.toFixed(4)} free games;
                        retrigger factor: {preview.retriggerFactor.toFixed(4)}.
                        </Text>
                        <Text size="xs" c="dimmed">
                        Retrigger factor = trigger probability × average award: the expected number of retrigger
                        awards per free spin.
                        </Text>
                        <Text size="sm">{starterMathNote}</Text>
                    </Alert>
                    <Group>
                        <Button
                            variant="default"
                            size="xs"
                            onClick={calculateExactRtp}
                            loading={exactPreview.status === "loading"}
                            disabled={error !== undefined}
                        >
                        Calculate exact RTP for this setup
                        </Button>
                    </Group>
                    {exactPreview.status === "loading" && (
                        <>
                            <LoadingState
                                label={`Enumerating this setup… ${exactElapsedSeconds}s${
                                    exactEtaSeconds === undefined ? "" : ` · rough ETA ~${exactEtaSeconds}s`
                                }`}
                            />
                            {exactProgress !== undefined && exactProgress.total > 0n && (
                                <div>
                                    <Progress
                                        value={Number((exactProgress.processed * 10_000n) / exactProgress.total) / 100}
                                        aria-label="Exact RTP progress"
                                    />
                                    <Text size="xs" c="dimmed" mt={4}>
                                        {exactProgress.processed === exactProgress.total
                                            ? "All raw combinations enumerated; finalizing the exact analysis…"
                                            : `${exactProgress.processed.toLocaleString("en-US")} / ${exactProgress.total.toLocaleString("en-US")} raw combinations`}
                                    </Text>
                                </div>
                            )}
                            {exactProgress === undefined && (
                                <Text size="xs" c="dimmed">Preparing the exact enumeration…</Text>
                            )}
                            <Text size="xs" c="dimmed" role="status" aria-live="polite">
                            Add is disabled until this exact check finishes, so you can review the RTP first. It can take
                            a while for a 25,000-outcome setup; cancel the check if you want to add the demo values
                            without it.
                            </Text>
                            <Group>
                                <Button
                                    size="xs"
                                    variant="default"
                                    onClick={() => {
                                        exactLifecycle.current.generation++;
                                        exactLifecycle.current.active?.abort();
                                        exactLifecycle.current.active = undefined;
                                        setExactPreview({status: "idle"});
                                        setExactProgress(undefined);
                                    }}
                                >
                                Cancel calculation
                                </Button>
                            </Group>
                        </>
                    )}
                    {exactPreview.status === "unavailable" && (
                        <Alert color="yellow" variant="light" title="Exact RTP is unavailable for this setup">
                            {exactPreview.message}
                        </Alert>
                    )}
                    {exactPreview.status === "error" && (
                        <ErrorState message="Could not calculate exact RTP for this setup." detail={exactPreview.message} />
                    )}
                    {exactPreview.status === "ok" && (
                        <Alert color={exactWarning === undefined ? "blue" : "yellow"} variant="light" title="Exact RTP for this setup">
                            {exactFreeGames !== undefined ? (
                                <Text size="sm">
                                Total RTP {formatAnalysisNumber(exactFreeGames.totalRtp * 100, 4)}% ={" "}
                                    {formatAnalysisNumber(exactFreeGames.baseRtp * 100, 4)}% paid-spin +{" "}
                                    {formatAnalysisNumber(exactFreeGames.featureRtp * 100, 4)}% free games.
                                </Text>
                            ) : (
                                <Text size="sm">
                                Paid-spin RTP {formatAnalysisNumber(exactPreview.view.analysis.rtp * 100, 4)}%.
                                    {exactPreview.view.freeGamesRtp.status === "available" ? "" : ` ${exactPreview.view.freeGamesRtp.reason}`}
                                </Text>
                            )}
                            {exactFreeGames !== undefined && (
                                <Text size="sm" mt={4}>
                                Max whole-round win:{" "}
                                    {exactFreeGames.maxFreeGames === undefined
                                        ? "unbounded without a cap"
                                        : `${formatAnalysisNumber(exactWholeRoundMaxUpperBound ?? 0, 4)}× bet (upper bound with cap)`}.
                                </Text>
                            )}
                            {exactFreeGames?.wholeRound !== undefined && (
                                <Text size="sm" mt={4}>
                                    Whole-round hit frequency:{" "}
                                    <strong>{formatAnalysisNumber(exactFreeGames.wholeRound.hitFrequency * 100, 4)}%</strong>;
                                    whole-round volatility:{" "}
                                    <strong>{formatAnalysisNumber(exactFreeGames.wholeRound.standardDeviation, 4)}</strong> σ.
                                </Text>
                            )}
                            {exactWarning !== undefined && <Text size="sm" mt={4}>{exactWarning}</Text>}
                            <Text size="xs" c="dimmed" mt={4}>
                            Draft only — nothing was saved. This is the exact result for the scatter placement and awards above.
                            </Text>
                        </Alert>
                    )}
                    {error !== undefined && <Text size="sm" c="red" role="alert">{error}</Text>}
                    <Checkbox
                        label="I understand this is a demo starting point, not a balanced production game. I will retune the paytable or reels before production."
                        checked={demoAcknowledged}
                        onChange={(event) => setDemoAcknowledged(event.currentTarget.checked)}
                        data-pokie-demo-acknowledgement="scatter-free-games"
                    />
                </Stack>
            </div>
            <Group
                justify="flex-end"
                pt="sm"
                style={{borderTop: "1px solid var(--mantine-color-default-border)"}}
                data-pokie-free-games-actions="true"
            >
                <Button variant="default" onClick={onClose}>Cancel</Button>
                <Button
                    disabled={error !== undefined || exactPreview.status === "loading" || !demoAcknowledged}
                    title={addDemoTitle}
                    onClick={() => {
                        mutate((draft) => applyToDraft(draft));
                        onAdded?.();
                        onClose();
                    }}
                >
                    Add scatter and free games
                </Button>
            </Group>
        </Modal>
    );
}
