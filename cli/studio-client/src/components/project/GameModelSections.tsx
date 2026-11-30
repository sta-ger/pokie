import {validateAuthoredMechanics} from "../../../../../src/generated/validateAuthoredMechanics";
import {ExistingMechanicsFieldset} from "../blueprintEditor/ExistingMechanicsFieldset";
import {PackageExtractionDiagnostics} from "./PackageExtractionDiagnostics";
import {Badge, Button, Group, NativeSelect, NumberInput, Table, Tabs, Text} from "@mantine/core";
import {getReelGenerationMode} from "../../domain/blueprintFormOps";
import {useState} from "react";
import type {
    GameModelBetsAndModes,
    GameModelGameWindow,
    GameModelLimits,
    GameModelProjection,
    GameModelReel,
    GameModelReelGenerationMode,
    GameModelReels,
    GameModelReelWindowCell,
    GameModelResolvedReel,
    ReelStripGenerationDiagnostic,
    GameModelUnresolvedReel,
    GameModelSection,
    GameModelSharedWeightsSample,
    GameModelSymbol,
    ValidationIssue,
} from "../../api/types";
import type {BlueprintValidationView} from "../../domain/interpret/BlueprintEditor";
import {
    classifyIssuesBySection,
    crossFieldOnly,
    type BlueprintSectionId,
} from "../../domain/interpret/BlueprintSections";
import type {
    BlueprintMutate,
    ReelGenerationModeDraftsRef,
    ReelStripGenerationDraftsRef,
} from "../../hooks/useBlueprintEditor";
import {BlueprintMathPreviewPanel} from "../blueprintEditor/BlueprintMathPreviewPanel";
import {BetsList} from "../blueprintEditor/BetsList";
import {BetModesEditor} from "../blueprintEditor/BetModesEditor";
import {FreeGamesFieldset} from "../blueprintEditor/FreeGamesFieldset";
import {LayoutFieldset} from "../blueprintEditor/LayoutFieldset";
import {isLineWinModel, WinModelFieldset} from "../blueprintEditor/WinModelFieldset";
import {MetadataFieldset} from "../blueprintEditor/MetadataFieldset";
import {PaylinesEditor} from "../blueprintEditor/PaylinesEditor";
import {PaytableEditor} from "../blueprintEditor/PaytableEditor";
import {ReelGenerationModeSelector} from "../blueprintEditor/ReelGenerationModeSelector";
import {AnalysisTable, DiagnosticsList} from "../blueprintEditor/ReelStripGenerationEditor";
import {SymbolsTable} from "../blueprintEditor/SymbolsTable";
import {EmptyState} from "../common/EmptyState";
import {ErrorState} from "../common/ErrorState";
import {IssueList} from "../common/IssueList";
import {PageSection} from "../common/PageSection";
import {SymbolPresentation} from "../common/SymbolPresentation";

// GameModelSections offers Edit on every BlueprintSectionId value -- the guided Design Game editor's
// own tabs (see SectionedFormEditor.tsx) -- including "mechanics": free games, weighted bonuses,
// cascades/respins/collection, wild modifiers, Lock & Spin and jackpots. Mechanics is real, persisted
// GameBlueprint data with its own validator rules ("blueprint-mechanics-*" and "weighted-bonus-*"),
// so leaving it read-only left it reachable only through the standalone `pokie edit` CLI wizard.
// FreeGamesFieldset is wired into this tab's own existing Edit/Save/Cancel-per-section,
// single-whole-blueprint-write flow (the same one PaytableEditor/BetsList already use) -- not a
// second, competing editor or mutation path. "Limits" stays read-only: it isn't a stored GameBlueprint
// field at all, only a derived min/max of Bets & Modes' own `availableBets` (see GameModelLimits's own
// doc comment) -- there is no separate field to edit, so LimitsSection below says so truthfully instead
// of inventing one.
//
// Everything GameModelSections needs to render Edit/Save/Cancel per section and swap an editable
// section's read-only body for the exact same field-editor component the guided Design Game editor uses
// (see useBlueprintEditor.ts) -- `blueprint`/`mutate`/`drafts`/`revision` are that hook's own state,
// `validationView` is GameModelTab's own last validateBlueprint() result for the in-progress edit.
// Undefined (the default) everywhere GameModelSections renders a projection that isn't a saved, in-place-
// editable Blueprint Project -- GameModelPreviewPanel's own live Design Game preview never passes this,
// so it renders exactly as it always has, purely read-only.
export type GameModelSectionId = BlueprintSectionId;

export type GameModelEditController = {
    // Set the instant Edit is clicked (before the fresh source has even loaded) through to Save/Cancel --
    // every *other* section's own Edit disables the moment this is set, not just once `ready` below
    // flips, so a second Edit click can never race the first section's own still-in-flight load.
    activeSection: GameModelSectionId | undefined;
    // False while `activeSection`'s own fresh source is still loading (see GameModelTab's own "loading"
    // EditState) -- the field editor only ever renders bound to real, already-loaded content, never a
    // stale or empty draft, so the read-only body stays up until this flips true.
    ready: boolean;
    onEdit: (section: GameModelSectionId) => void;
    onSave: () => void;
    onCancel: () => void;
    saving: boolean;
    sequenceDraftDirty?: boolean;
    onSequenceDirtyChange?: (dirty: boolean) => void;
    validationView: BlueprintValidationView;
    blueprint: Record<string, unknown>;
    mutate: BlueprintMutate;
    drafts: ReelStripGenerationDraftsRef;
    modeDrafts: ReelGenerationModeDraftsRef;
    revision: number;
};

// The Reels section's own View Mode controls for a "symbolWeights"/"default" blueprint's dynamic
// inspection sample (see GameModelSharedWeightsSample's own doc comment) -- undefined wherever
// GameModelSections renders a projection with nothing to reroll/convert (GameModelPreviewPanel's own
// live preview never wires up a conversion, since it has no saved project to write into). `onNewSample`
// re-rolls the sample shown for every section on this projection with a fresh, still-reproducible seed;
// `onConvertToGeneratedReels` (only ever wired up alongside a real `GameModelEditController`, see
// GameModelTab.tsx) freezes exactly the strips currently shown into an editable reelStripGeneration draft
// -- never invents a strip the view itself hasn't already shown.
export type GameModelReelsSampleControls = {
    onNewSample: () => void;
    loading: boolean;
    onConvertToGeneratedReels?: () => void;
    convertDisabled?: boolean;
    onEditWeights?: () => void;
};

// The Edit/Save/Cancel control group a section's own PageSection legend shows -- every Edit disables the
// instant *any* section is active (loading, editing, or saving -- see GameModelTab's own "one section at
// a time" contract, which keeps every save a single, atomic whole-blueprint write against a baseline
// nothing else in this tab is concurrently mutating), and shows its own loading spinner while its own
// section is the one still fetching a fresh source.
function SectionEditAction({id, edit, placement = "header"}: {id: GameModelSectionId; edit: GameModelEditController; placement?: "header" | "footer"}) {
    const suffix = placement === "footer" ? "-footer" : "";
    if (edit.activeSection === id) {
        if (!edit.ready) {
            if (placement === "footer") return null;
            return (
                <Button
                    id={`game-model-${id}-edit`}
                    data-pokie-game-model-action="edit"
                    data-pokie-game-model-section={id}
                    data-pokie-game-model-placement={placement}
                    size="xs"
                    variant="default"
                    loading
                    disabled
                >
                    Edit
                </Button>
            );
        }
        return (
            <Group gap="xs" wrap="nowrap">
                <Button
                    id={`game-model-${id}-save${suffix}`}
                    data-pokie-game-model-action="save"
                    data-pokie-game-model-section={id}
                    data-pokie-game-model-placement={placement}
                    size="xs"
                    onClick={edit.onSave}
                    loading={edit.saving}
                    disabled={
                        edit.sequenceDraftDirty ||
                        validateAuthoredMechanics(edit.blueprint).some((issue) => issue.severity === "error") ||
                        edit.validationView.status === "invalid"
                    }
                >
                    {placement === "footer" ? "Save changes" : "Save"}
                </Button>
                <Button
                    id={`game-model-${id}-cancel${suffix}`}
                    data-pokie-game-model-action="cancel"
                    data-pokie-game-model-section={id}
                    data-pokie-game-model-placement={placement}
                    size="xs"
                    variant="default"
                    onClick={edit.onCancel}
                    disabled={edit.saving}
                >
                    {placement === "footer" ? "Cancel edit" : "Cancel"}
                </Button>
            </Group>
        );
    }
    if (placement === "footer") return null;
    return (
        <Button
            id={`game-model-${id}-edit`}
            data-pokie-game-model-action="edit"
            data-pokie-game-model-section={id}
            data-pokie-game-model-placement={placement}
            size="xs"
            variant="default"
            onClick={() => edit.onEdit(id)}
            disabled={edit.activeSection !== undefined}
        >
            Edit
        </Button>
    );
}

// The section-scoped slice of GameModelTab's own last validateBlueprint() result -- same
// classifyIssuesBySection/crossFieldOnly categorization SectionedFormEditor.tsx already uses for the
// guided editor's own per-tab issue lists, reused verbatim rather than a second display categorization.
function SectionValidationIssues({id, edit}: {id: BlueprintSectionId; edit: GameModelEditController}) {
    const view = edit.validationView;
    const errors = view.status === "invalid" ? view.errors : [];
    const warnings = view.status === "invalid" || view.status === "ok" ? view.warnings : [];
    const {bySection: errorsBySection} = classifyIssuesBySection(errors);
    const {bySection: warningsBySection} = classifyIssuesBySection(warnings);
    return (
        <>
            <IssueList title="Errors" issues={crossFieldOnly(errorsBySection[id])} />
            <IssueList title="Warnings" issues={crossFieldOnly(warningsBySection[id])} />
        </>
    );
}

function sectionFieldIssues(id: BlueprintSectionId, edit: GameModelEditController): ValidationIssue[] {
    const view = edit.validationView;
    const errors = view.status === "invalid" ? view.errors : [];
    const warnings = view.status === "invalid" || view.status === "ok" ? view.warnings : [];
    return classifyIssuesBySection([...errors, ...warnings]).bySection[id];
}

function describeReelGenerationMode(mode: GameModelReelGenerationMode): string {
    if (mode === "reelSequences") return "Whole-sequence variants";
    if (mode === "reelStrips") {
        return "Manual reel strips";
    }
    if (mode === "reelStripGeneration") {
        return "Per-reel generation (literal or generated per reel)";
    }
    if (mode === "symbolWeights") {
        return "Shared symbol weights";
    }
    return "Default (uniform across symbols)";
}

// A section whose own data genuinely isn't known (no tracked Blueprint on record, a resolved project
// type Studio can't introspect this deeply, a load failure, ...) -- distinct from a section that IS
// known but simply empty, which renders its own "No ... configured." text below instead, straight from
// the projection's own (empty) data. This component never invents data to fill the gap -- see
// GameModelProjection's own doc comment.
function TechnicalDetails({reason, diagnostics}: {reason: string; diagnostics?: ReelStripGenerationDiagnostic[]}) {
    return (
        <details style={{marginTop: "0.5rem"}}>
            <summary style={{cursor: "pointer"}}>Technical details</summary>
            <pre style={{whiteSpace: "pre-wrap", overflowWrap: "anywhere"}}>{reason}</pre>
            {diagnostics !== undefined && <DiagnosticsList diagnostics={diagnostics} />}
        </details>
    );
}

function UnavailableSection({reason}: {reason: string}) {
    return (
        <div>
            <Text size="sm" c="dimmed">
                This part of the game design isn&apos;t available yet. Check the game design, then try viewing it again.
            </Text>
            <TechnicalDetails reason={reason} />
        </div>
    );
}

function UnresolvedReelNotice({
    reel,
    includeDiagnostics = false,
}: {
    reel: GameModelUnresolvedReel;
    includeDiagnostics?: boolean;
}) {
    return (
        <div>
            <Text size="sm" c="red" mb="xs">
                {reel.source === "weighted"
                    ? "This reel has no positive-weight variant to inspect. Check its whole-sequence settings, then try viewing the game design again."
                    : "This reel couldn't be generated. Check its generation settings, then try viewing the game design again."}
            </Text>
            <TechnicalDetails
                reason={reel.reason}
                diagnostics={includeDiagnostics ? reel.generationDiagnostics : undefined}
            />
        </div>
    );
}

function SymbolsSection({section}: {section: GameModelSection<GameModelSymbol[]>}) {
    if (section.status === "unavailable") {
        return <UnavailableSection reason={section.reason} />;
    }
    if (section.data.length === 0) {
        return (
            <Text size="sm" c="dimmed">
                No symbols configured.
            </Text>
        );
    }
    return (
        <Group gap="xs">
            {section.data.map((symbol) => (
                <Badge key={symbol.id} variant="outline">
                    <SymbolPresentation symbolId={symbol.id} />
                    {symbol.isWild ? " · wild" : ""}
                    {symbol.isScatter ? " · scatter" : ""}
                </Badge>
            ))}
        </Group>
    );
}

function PaytableSection({section}: {section: GameModelProjection["paytable"]}) {
    if (section.status === "unavailable") {
        return <UnavailableSection reason={section.reason} />;
    }
    if (section.data.length === 0) {
        return (
            <Text size="sm" c="dimmed">
                No paytable entries configured.
            </Text>
        );
    }
    return (
        <Table.ScrollContainer minWidth={360}>
            <Table>
                <Table.Thead>
                    <Table.Tr>
                        <Table.Th>Symbol</Table.Th>
                        <Table.Th>Match count</Table.Th>
                        <Table.Th>Payout (x bet)</Table.Th>
                    </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                    {section.data.map((row) => (
                        <Table.Tr key={`${row.symbolId}-${row.matchCount}`}>
                            <Table.Td>
                                <SymbolPresentation symbolId={row.symbolId} />
                            </Table.Td>
                            <Table.Td>{row.matchCount}</Table.Td>
                            <Table.Td>{row.payout}</Table.Td>
                        </Table.Tr>
                    ))}
                </Table.Tbody>
            </Table>
        </Table.ScrollContainer>
    );
}

function BetModesTable({betModes}: {betModes: GameModelBetsAndModes["betModes"]}) {
    if (betModes.length === 0) {
        return (
            <Text size="sm" c="dimmed">
                No bet modes configured.
            </Text>
        );
    }
    return (
        <Table.ScrollContainer minWidth={480}>
            <Table>
                <Table.Thead>
                    <Table.Tr>
                        <Table.Th>Id</Table.Th>
                        <Table.Th>Label</Table.Th>
                        <Table.Th>Cost multiplier</Table.Th>
                        <Table.Th>Target RTP</Table.Th>
                    </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                    {betModes.map((mode) => (
                        <Table.Tr key={mode.id}>
                            <Table.Td>{mode.id}</Table.Td>
                            <Table.Td>{mode.label ?? "(none)"}</Table.Td>
                            <Table.Td>{mode.costMultiplier ?? "(none)"}</Table.Td>
                            <Table.Td>{mode.targetRtp ?? "(none)"}</Table.Td>
                        </Table.Tr>
                    ))}
                </Table.Tbody>
            </Table>
        </Table.ScrollContainer>
    );
}

function describeGameWindowCellColor(cell: {isWild: boolean; isScatter: boolean}): string {
    if (cell.isWild) {
        return "grape";
    }
    if (cell.isScatter) {
        return "orange";
    }
    return "gray";
}

// A reel is "resolved" (has its own real or sample positions to show) iff it carries `positions` --
// mirrors the discriminant GameModelReel/GameModelUnresolvedReel actually use (see GameModelProjection.ts).
function isResolvedReel(reel: GameModelReel): reel is GameModelResolvedReel {
    return "positions" in reel;
}

// A resolved strip or explicitly inspected variant starting at `stop`, wrapping circularly -- the same modulo
// resolution ReelStrip.getSymbolAt uses server-side (see GameModelGameWindow's own doc comment), computed
// here purely so the Game Window view can move its own stop client-side without a round trip for every
// position: the projection already carries the complete ordered symbols.
function reelWindowColumn(
    positions: readonly GameModelReelWindowCell[],
    stop: number,
    rows: number,
): GameModelReelWindowCell[] {
    if (positions.length === 0 || rows <= 0) {
        return [];
    }
    const length = positions.length;
    const normalizedStop = ((stop % length) + length) % length;
    return Array.from({length: rows}, (_, rowOffset) => positions[(normalizedStop + rowOffset) % length]);
}

// Game window: this project's own reel grid, [reelIndex][rowIndex], read at a user-movable stop position
// -- computed from each reel's own full circular positions or explicitly inspected whole-sequence
// variant rather than gameWindow.grid, which has no selected variant and is fixed at stop 0. Every reel shares the same `stop`
// (a single scrub control, not one per reel) purely so moving it reads as one coherent spin outcome to
// inspect; each reel's own window still wraps independently around its own length via reelWindowColumn
// above. Wild/scatter cells are highlighted as the window's own overlay.
function GameWindowView({
    gameWindow,
    reels,
    symbols,
}: {
    gameWindow: GameModelGameWindow;
    reels: GameModelReel[];
    symbols: GameModelSymbol[];
}) {
    const [stop, setStop] = useState(0);
    const [inspectionVariants, setInspectionVariants] = useState<Record<number, string>>({});
    if (gameWindow.reels === 0 || reels.length === 0) {
        return <EmptyState message="No reels configured yet." />;
    }
    // Keep only the reader's choice of ID. Symbols and eligibility always come
    // from the current projection, including after an edit or project switch.
    const inspectedVariant = (reel: GameModelReel) =>
        reel.weightedVariants?.find(
            (variant) => variant.id === inspectionVariants[reel.reelIndex] && variant.weight > 0,
        ) ?? reel.weightedVariants?.find((variant) => variant.weight > 0);
    const weightedReels = reels.filter((reel) => reel.weightedVariants !== undefined);
    const grid = reels.map((reel) => {
        const positions = isResolvedReel(reel)
            ? reel.positions
            : inspectedVariant(reel)?.symbols.map((symbolId) => {
                const symbol = symbols.find((item) => item.id === symbolId);
                return {symbolId, isWild: symbol?.isWild ?? false, isScatter: symbol?.isScatter ?? false};
            }) ?? [];
        return reelWindowColumn(
            positions,
            stop + Math.floor(gameWindow.screenGeometry?.visible.rowOffset ?? 0),
            gameWindow.rows,
        );
    });
    return (
        <div>
            {weightedReels.length > 0 && (
                <>
                    <Text size="sm" c="dimmed" mb="sm">
                        Inspection only: choose a whole-sequence variant for each weighted reel. During play, the
                        runtime selects a variant once per paid round using its relative weight. These choices do not
                        change the saved design or predict the next round.
                    </Text>
                    <Group gap="sm" mb="sm" align="end">
                        {weightedReels.map((reel) => (
                            <NativeSelect
                                key={reel.reelIndex}
                                label={`Reel ${reel.reelIndex + 1} inspection variant`}
                                value={inspectedVariant(reel)?.id ?? ""}
                                disabled={inspectedVariant(reel) === undefined}
                                data={reel.weightedVariants!.map((variant) => ({
                                    value: variant.id,
                                    label: `${variant.id} (relative weight ${variant.weight})`,
                                    disabled: variant.weight <= 0,
                                }))}
                                onChange={(event) => {
                                    const id = event.currentTarget.value;
                                    setInspectionVariants((current) => ({...current, [reel.reelIndex]: id}));
                                }}
                            />
                        ))}
                    </Group>
                </>
            )}
            {reels
                .filter(
                    (reel): reel is GameModelUnresolvedReel =>
                        !isResolvedReel(reel) && inspectedVariant(reel) === undefined,
                )
                .map((reel) => (
                    <PageSection key={reel.reelIndex} legend={`Reel ${reel.reelIndex + 1}`}>
                        <UnresolvedReelNotice reel={reel} />
                    </PageSection>
                ))}
            <Text size="sm" c="dimmed" mb="sm">
                {gameWindow.reels} reel column(s) × {gameWindow.rows} row(s) (the top row is row 1) -- every reel wraps
                back to its own start once it runs past its own end. Move the stop position below to inspect the current
                strips or chosen variants. Wild/scatter symbols are highlighted.
            </Text>
            {gameWindow.screenGeometry && (
                <Text size="sm" mb="sm">
                    Generated rows: {gameWindow.screenGeometry.generated.rows}. Visible offset:{" "}
                    {gameWindow.screenGeometry.visible.rowOffset}. Evaluation rows:{" "}
                    {gameWindow.screenGeometry.evaluated.rows}, starting at generated row{" "}
                    {gameWindow.screenGeometry.evaluated.rowOffset}. Paylines use evaluation-local rows.
                </Text>
            )}
            <Group gap="xs" mb="sm" wrap="nowrap">
                <Button
                    size="xs"
                    variant="default"
                    aria-label="Previous stop"
                    onClick={() => setStop((current) => current - 1)}
                >
                    ‹ Prev stop
                </Button>
                <NumberInput
                    aria-label="Stop position"
                    size="xs"
                    step={1}
                    value={stop}
                    onChange={(value) => setStop(typeof value === "number" ? value : 0)}
                    w={120}
                />
                <Button
                    size="xs"
                    variant="default"
                    aria-label="Next stop"
                    onClick={() => setStop((current) => current + 1)}
                >
                    Next stop ›
                </Button>
            </Group>
            <Table.ScrollContainer minWidth={200}>
                <Table withColumnBorders aria-label="Inspected game window">
                    <Table.Tbody>
                        {Array.from({length: gameWindow.rows}, (_, rowIndex) => (
                            <Table.Tr key={rowIndex}>
                                {grid.map((column, reelIndex) => {
                                    const cell = column[rowIndex];
                                    return (
                                        <Table.Td
                                            key={reelIndex}
                                            ta="center"
                                            title={
                                                gameWindow.visibleRowCoverage?.[rowIndex] !== undefined
                                                    ? `${Math.round(
                                                        gameWindow.visibleRowCoverage[rowIndex] * 100,
                                                    )}% visible`
                                                    : undefined
                                            }
                                        >
                                            {cell === undefined ? (
                                                "—"
                                            ) : (
                                                <Badge
                                                    variant={cell.isWild || cell.isScatter ? "filled" : "outline"}
                                                    color={describeGameWindowCellColor(cell)}
                                                >
                                                    <SymbolPresentation symbolId={cell.symbolId} />
                                                </Badge>
                                            )}
                                        </Table.Td>
                                    );
                                })}
                            </Table.Tr>
                        ))}
                    </Table.Tbody>
                </Table>
            </Table.ScrollContainer>
        </div>
    );
}

function describeReelSource(source: GameModelResolvedReel["source"]): string {
    if (source === "literal") {
        return "Literal strip — fixed, exactly as authored.";
    }
    if (source === "generated") {
        return "Generated strip — resolved from this reel's own reelStripGeneration config.";
    }
    return "Sample only — this generation mode has no fixed strip (every session reshuffles fresh); shown as one reproducible instance.";
}

function describeSpecialCell(position: {isWild: boolean; isScatter: boolean}): string {
    if (position.isWild) {
        return "Wild";
    }
    if (position.isScatter) {
        return "Scatter";
    }
    return "—";
}

// A full strip can legitimately have hundreds of stops. Keeping a bounded render window prevents a
// 5–7 reel production model from creating thousands of table rows at once, while the controls keep
// every physical stop inspectable without approximating or dropping data.
const REEL_POSITIONS_RENDER_LIMIT = 100;

function ReelPositionsTable({reel}: {reel: GameModelResolvedReel}) {
    const [start, setStart] = useState(0);
    const maxStart = Math.max(0, reel.positions.length - REEL_POSITIONS_RENDER_LIMIT);
    const visiblePositions = reel.positions.slice(start, start + REEL_POSITIONS_RENDER_LIMIT);
    const lastVisible = start + visiblePositions.length;
    return (
        <div>
            {reel.positions.length > REEL_POSITIONS_RENDER_LIMIT && (
                <Group gap="xs" mb="xs">
                    <Text size="sm" c="dimmed">
                        Showing positions {start}–{lastVisible - 1} of {reel.positions.length}.
                    </Text>
                    <Button
                        size="xs"
                        variant="default"
                        disabled={start === 0}
                        onClick={() => setStart((current) => Math.max(0, current - REEL_POSITIONS_RENDER_LIMIT))}
                    >
                        Previous 100
                    </Button>
                    <Button
                        size="xs"
                        variant="default"
                        disabled={start >= maxStart}
                        onClick={() => setStart((current) => Math.min(maxStart, current + REEL_POSITIONS_RENDER_LIMIT))}
                    >
                        Next 100
                    </Button>
                </Group>
            )}
            <Table.ScrollContainer minWidth={480}>
                <Table>
                    <Table.Thead>
                        <Table.Tr>
                            <Table.Th>Index</Table.Th>
                            <Table.Th>Symbol</Table.Th>
                            <Table.Th>Special</Table.Th>
                            <Table.Th>Stack</Table.Th>
                            <Table.Th>Locked</Table.Th>
                        </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                        {visiblePositions.map((position) => (
                            <Table.Tr key={position.index}>
                                <Table.Td>{position.index}</Table.Td>
                                <Table.Td>
                                    <SymbolPresentation symbolId={position.symbolId} />
                                </Table.Td>
                                <Table.Td>{describeSpecialCell(position)}</Table.Td>
                                <Table.Td>{position.stackSize > 1 ? `${position.stackSize}×` : "—"}</Table.Td>
                                <Table.Td>{position.locked ? "Locked" : "—"}</Table.Td>
                            </Table.Tr>
                        ))}
                    </Table.Tbody>
                </Table>
            </Table.ScrollContainer>
        </div>
    );
}

// Full strips: every physical reel's own full, circular strip -- index, symbol, wild/scatter, stack
// run, and locked positions (see GameModelReelStripPosition's own doc comment). An unresolved
// "generated" reel offers a recovery step while preserving its resolution reason in collapsed technical
// details instead of showing backend projection text in the normal Game Model UI.
function FullStripsView({reels}: {reels: GameModelReel[]}) {
    if (reels.length === 0) {
        return <EmptyState message="No reels configured yet." />;
    }
    return (
        <div>
            {reels.map((reel) => (
                <PageSection key={reel.reelIndex} legend={`Reel ${reel.reelIndex + 1}`}>
                    {reel.weightedVariants && (
                        <>
                            <Text>Whole-sequence alternatives, selected once per paid round.</Text>
                            {reel.weightedVariants.map((variant) => (
                                <Text key={variant.id}>
                                    {variant.id}: weight {variant.weight}; [{variant.symbols.join(", ")}]
                                </Text>
                            ))}
                        </>
                    )}
                    {!reel.weightedVariants &&
                        (isResolvedReel(reel) ? (
                            <>
                                <Text size="sm" c="dimmed" mb="xs">
                                    {describeReelSource(reel.source)} {reel.positions.length} position(s), circular
                                    (wraps from the last position back to index 0).
                                </Text>
                                <ReelPositionsTable reel={reel} />
                            </>
                        ) : (
                            <UnresolvedReelNotice reel={reel} />
                        ))}
                </PageSection>
            ))}
        </div>
    );
}

function SharedWeightsConversionTable({sample}: {sample: GameModelSharedWeightsSample}) {
    const symbolIds = Object.keys(sample.weights);
    return (
        <PageSection legend="Shared weights → counts conversion">
            <Text size="sm" c="dimmed" mb="xs">
                Reproducible sample only (seed {sample.seed}, sample length {sample.sampleLength}) — not the strip any
                real session will use; every reel independently reshuffles this same weight pool fresh each session.
            </Text>
            <Table.ScrollContainer minWidth={480}>
                <Table>
                    <Table.Thead>
                        <Table.Tr>
                            <Table.Th>Symbol</Table.Th>
                            <Table.Th>Weight</Table.Th>
                            <Table.Th>Resolved count</Table.Th>
                            <Table.Th>Target proportion</Table.Th>
                            <Table.Th>Actual proportion</Table.Th>
                            <Table.Th>Deviation</Table.Th>
                        </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                        {symbolIds.map((symbolId) => (
                            <Table.Tr key={symbolId}>
                                <Table.Td>{symbolId}</Table.Td>
                                <Table.Td>{sample.weights[symbolId]}</Table.Td>
                                <Table.Td>{sample.conversion.counts[symbolId] ?? 0}</Table.Td>
                                <Table.Td>{(sample.conversion.targetProportions[symbolId] ?? 0).toFixed(3)}</Table.Td>
                                <Table.Td>{(sample.conversion.actualProportions[symbolId] ?? 0).toFixed(3)}</Table.Td>
                                <Table.Td>{(sample.conversion.deviations[symbolId] ?? 0).toFixed(3)}</Table.Td>
                            </Table.Tr>
                        ))}
                    </Table.Tbody>
                </Table>
            </Table.ScrollContainer>
        </PageSection>
    );
}

// Analysis: the shared weights → counts conversion (when this generation mode has one), plus each
// reel's own ReelStripAnalyzer output (counts/shares/distances/possible stop windows) and, for a
// "generated" reel, its own generation constraint diagnostics -- reusing AnalysisTable/DiagnosticsList
// verbatim from the Reel Strip Modeler rather than a second implementation of either.
function AnalysisView({
    reels,
    sharedWeightsSample,
}: {
    reels: GameModelReel[];
    sharedWeightsSample: GameModelSharedWeightsSample | undefined;
}) {
    if (reels.length === 0) {
        return <EmptyState message="No reels configured yet." />;
    }
    return (
        <div>
            {sharedWeightsSample !== undefined && <SharedWeightsConversionTable sample={sharedWeightsSample} />}
            {reels.map((reel) => (
                <PageSection key={reel.reelIndex} legend={`Reel ${reel.reelIndex + 1} analysis`}>
                    {reel.weightedVariants && (
                        <>
                            <Text>Whole-sequence alternatives, selected once per paid round.</Text>
                            {reel.weightedVariants.map((variant) => (
                                <Text key={variant.id}>
                                    {variant.id}: weight {variant.weight}; [{variant.symbols.join(", ")}]
                                </Text>
                            ))}
                        </>
                    )}
                    {!reel.weightedVariants &&
                        (isResolvedReel(reel) ? (
                            <>
                                <Text size="sm" c="dimmed" mb="xs">
                                    {reel.analysis.length} possible stop position(s) (this reel&apos;s own length).
                                </Text>
                                <AnalysisTable analysis={reel.analysis} />
                                {reel.generationDiagnostics !== undefined && (
                                    <DiagnosticsList diagnostics={reel.generationDiagnostics} />
                                )}
                            </>
                        ) : (
                            <UnresolvedReelNotice reel={reel} includeDiagnostics />
                        ))}
                </PageSection>
            ))}
        </div>
    );
}

// The Reels section's own content -- Game window / Full strips / Analysis, straight off whichever
// GameModelReels this project's generation mode actually produced (see buildGameModelReels.ts). Never
// shows a single strip as "the" strip for "symbolWeights"/"default" (see GameModelSharedWeightsSample's
// own doc comment) -- an explicit note plus each view's own "sample" labeling, a "New sample" reroll, and
// (when `sampleControls` wires it up) an explicit "Convert to generated reels" action make that
// unmistakable rather than ever presenting the sample as a fixed strip.
function ReelsSection({
    section,
    sampleControls,
    symbols,
}: {
    section: GameModelSection<GameModelReels>;
    sampleControls?: GameModelReelsSampleControls;
    symbols: GameModelSymbol[];
}) {
    if (section.status === "unavailable") {
        return <UnavailableSection reason={section.reason} />;
    }
    const {data} = section;
    const hasNoFixedStrip = data.generationMode === "symbolWeights" || data.generationMode === "default";
    return (
        <div>
            <Text size="sm">Generation mode: {describeReelGenerationMode(data.generationMode)}</Text>
            <Text size="sm" c="dimmed" mb="xs">
                Use Game window to inspect a playable reel view. Open Full strips to inspect every reel stop, including
                its symbol, special status, and stack length.
            </Text>
            {hasNoFixedStrip && (
                <div>
                    <Text size="sm" c="dimmed" mb="xs">
                        This mode has no single fixed strip — every reel reshuffles the same weight pool fresh each
                        session, so the views below show one reproducible, seeded sample instead of a real strip
                        {data.sharedWeightsSample !== undefined ? ` (seed ${data.sharedWeightsSample.seed})` : ""}.
                    </Text>
                    {sampleControls && (
                        <Group gap="xs" mb="sm">
                            <Button
                                size="xs"
                                variant="default"
                                aria-label="New sample"
                                loading={sampleControls.loading}
                                onClick={sampleControls.onNewSample}
                            >
                                Another deterministic sample
                            </Button>
                            {sampleControls.onEditWeights && (
                                <Button size="xs" variant="default" onClick={sampleControls.onEditWeights}>
                                    Edit weights
                                </Button>
                            )}
                            {sampleControls.onConvertToGeneratedReels && (
                                <Button
                                    size="xs"
                                    variant="default"
                                    disabled={sampleControls.convertDisabled}
                                    onClick={sampleControls.onConvertToGeneratedReels}
                                >
                                    Convert this sample to generated reels…
                                </Button>
                            )}
                        </Group>
                    )}
                </div>
            )}
            <Tabs defaultValue="gameWindow" mt="sm">
                <Tabs.List>
                    <Tabs.Tab value="gameWindow">Game window</Tabs.Tab>
                    <Tabs.Tab value="fullStrips">Full strips</Tabs.Tab>
                    <Tabs.Tab value="analysis">Analysis</Tabs.Tab>
                </Tabs.List>
                <Tabs.Panel value="gameWindow" pt="sm">
                    <GameWindowView gameWindow={data.gameWindow} reels={data.reels} symbols={symbols} />
                </Tabs.Panel>
                <Tabs.Panel value="fullStrips" pt="sm">
                    <FullStripsView reels={data.reels} />
                </Tabs.Panel>
                <Tabs.Panel value="analysis" pt="sm">
                    <AnalysisView reels={data.reels} sharedWeightsSample={data.sharedWeightsSample} />
                </Tabs.Panel>
            </Tabs>
        </div>
    );
}

function MechanicsSection({section}: {section: GameModelProjection["mechanics"]}) {
    if (section.status === "invalid") {
        return (
            <ErrorState
                message="These mechanics can't be previewed yet. Correct the rule fields, then preview again. The authored draft is unchanged."
                detail={section.reason}
            />
        );
    }
    if (section.status === "unavailable") {
        return <UnavailableSection reason={section.reason} />;
    }
    const {freeGames, lockAndSpin, jackpot, modifiers, cascade, respins, collection, weightedBonus} = section.data;
    if (
        [freeGames, lockAndSpin, jackpot, modifiers, cascade, respins, collection, weightedBonus].every(
            (rule) => rule === undefined,
        )
    ) {
        return (
            <Text size="sm" c="dimmed">
                No mechanics/features configured.
            </Text>
        );
    }
    return (
        <div>
            {cascade && (
                <Text size="sm">
                    Cascade: maximum {cascade.maxCascades} winning removals; a terminal losing evaluation completes the
                    cascade. A further win rejects and rolls back the spin.
                </Text>
            )}
            {respins && (
                <>
                    <Text size="sm">
                        Respins: trigger symbol {respins.trigger.symbolId}, minimum count {respins.trigger.minimumCount}
                        ; grant {respins.grant}; retrigger {respins.retrigger}; maximum executed respins{" "}
                        {respins.maxRespins}.
                    </Text>
                    <Text size="sm">
                        Continuation stake is zero. Each accepted spin pays its own win; retrigger grants are clipped to
                        the remaining lifetime limit.
                    </Text>
                </>
            )}
            {weightedBonus && (
                <>
                    <Text size="sm">
                        Weighted bonus: {weightedBonus.id}; {weightedBonus.context}; trigger{" "}
                        {weightedBonus.trigger.symbolId} × {weightedBonus.trigger.minimumCount}; feature{" "}
                        {weightedBonus.feature.id}; maximum duration {weightedBonus.feature.maxDuration}.
                    </Text>
                    {weightedBonus.outcomes.map((o) => (
                        <Text key={o.id} size="sm">
                            Outcome {o.id}: weight {o.weight}; payout {o.payout} {o.payoutUnits}; duration {o.duration};
                            target {o.targetId}.
                        </Text>
                    ))}
                </>
            )}
            {collection && (
                <>
                    <Text size="sm">
                        Collection: symbol {collection.symbolId}; contribution {collection.contribution} per symbol;
                        threshold {collection.threshold}; cap {collection.cap}; reset {collection.reset}; payout{" "}
                        {collection.payout}.
                    </Text>
                    <Text size="sm">
                        Currency units; collect once per accepted spin from its final screen. Cap before threshold; at
                        most one award per spin.
                    </Text>
                </>
            )}
            {freeGames && (
                <>
                    <Text size="sm">
                        Scatter-triggered free games — scatter symbol: {freeGames.scatterSymbol || "(none)"}
                    </Text>
                    <Text size="sm">
                        Awards:{" "}
                        {Object.entries(freeGames.awardsByCount).length > 0
                            ? Object.entries(freeGames.awardsByCount)
                                .map(
                                    ([count, awarded]) =>
                                        `${count} scatters → ${awarded} free ${awarded === 1 ? "game" : "games"}`,
                                )
                                .join(", ")
                            : "(none)"}
                    </Text>
                    <Text size="sm">
                        {freeGames.maxFreeGames === undefined
                            ? "Cap: uncapped (additive retriggers have no hard limit)."
                            : `Cap: ${freeGames.maxFreeGames} free games per feature, including the trigger award and retriggers.`}
                    </Text>
                </>
            )}
            {section.data.modifiers && (
                <>
                    <Text>
                        Screen modifiers: ordered after generation, confined to evaluation. Winning wild factors
                        multiply before aggregation. Sticky lifetime counts executed steps.
                    </Text>
                    <Text>
                        Supported: lines, ways, clusters; exact/weighted reels; free games, modes and jackpot. Value
                        evaluators, Lock & Spin and WASM are unsupported; sticky prevents independent-spin enumeration.
                    </Text>
                    {section.data.modifiers.wilds.map((wild) => (
                        <Text key={wild.symbol}>
                            Wild {wild.symbol}: substitutes{" "}
                            {wild.substitutes === undefined
                                ? "any regular symbol"
                                : wild.substitutes.join(", ") || "none"}
                            ; factor {wild.factor ?? 1}.
                        </Text>
                    ))}
                    {section.data.modifiers.rules.map((rule, index) => {
                        let detail: string;
                        if (rule.type === "transform") detail = `${rule.from} → ${rule.to}`;
                        else {
                            detail = rule.symbol;
                            if (rule.type === "sticky") detail += `, lifetime ${rule.lifetime}`;
                            if (rule.type === "reel") detail += `, reels ${rule.reels.join(", ")}`;
                        }
                        return (
                            <Text key={rule.id}>
                                Rule {index + 1}: {rule.id}, {rule.type}, {rule.space} {JSON.stringify(rule.positions)};{" "}
                                {detail}.
                            </Text>
                        );
                    })}
                </>
            )}
            {section.data.lockAndSpin && (
                <Text>
                    Lock & Spin: {section.data.lockAndSpin.minimumCount} locks, {section.data.lockAndSpin.initialRespins}{" "}
                    respins; reset-on-new-lock.
                </Text>
            )}
            {section.data.jackpot && (
                <Text>
                    Jackpot: {section.data.jackpot.pool.id} ({section.data.jackpot.pool.type}), contribution{" "}
                    {section.data.jackpot.contribution.percentage}; single-tier.
                </Text>
            )}
        </div>
    );
}

// Read-only "Game basics" -- pulled out of GameModelSections' own render tree (alongside
// SymbolsSection/ReelsSection/PaytableSection/BetsAndModesSection below) purely so swapping in the edit
// form doesn't need a 3-way nested ternary in the JSX itself.
function BasicsSection({section}: {section: GameModelProjection["basics"]}) {
    if (section.status === "unavailable") {
        return <UnavailableSection reason={section.reason} />;
    }
    return (
        <>
            <Text size="sm">Id: {section.data.id ?? "(none)"}</Text>
            <Text size="sm">Name: {section.data.name ?? "(none)"}</Text>
            <Text size="sm">Version: {section.data.version ?? "(none)"}</Text>
            <Text size="sm">Description: {section.data.description ?? "(none)"}</Text>
            <Text size="sm">Author: {section.data.author ?? "(none)"}</Text>
            <Text size="sm">Max win cap: {section.data.maxWin === undefined ? "none" : `${section.data.maxWin}× bet`}</Text>
        </>
    );
}

// Read-only "Layout" -- same reasoning as BasicsSection above.
function LayoutSection({section}: {section: GameModelProjection["layout"]}) {
    if (section.status === "unavailable") {
        return <UnavailableSection reason={section.reason} />;
    }
    return (
        <>
            <Text size="sm">Reels: {section.data.reels ?? "(none)"}</Text>
            <Text size="sm">Rows: {section.data.rows ?? "(none)"}</Text>
            <Text size="sm">
                Win model: {section.data.winModel.type}
                {section.data.winModel.type === "clusters" && section.data.winModel.minimumClusterSize !== undefined
                    ? ` (minimum cluster size ${section.data.winModel.minimumClusterSize})`
                    : ""}
            </Text>
            <Text size="sm">
                Paylines:{" "}
                {section.data.winModel.type === "lines" ? section.data.paylineCount ?? 0 : "n/a for this win model"}
            </Text>
            {section.data.winModel.type === "lines" &&
                section.data.paylines !== undefined &&
                section.data.paylines.length > 0 && (
                <div>
                    <Text size="xs" c="dimmed" mt="xs">
                            Rows per reel, numbered from 1 (top row = 1). PAR workbooks store the same rows
                            0-based, so subtract 1 when comparing a PAR sheet.
                    </Text>
                    {section.data.paylines.map((line, index) => (
                        <Text size="sm" key={index}>
                                Payline {index + 1}: {line.map((row) => row + 1).join(" → ")}
                        </Text>
                    ))}
                </div>
            )}
        </>
    );
}

// Read-only "Bets & Modes" -- same reasoning as BasicsSection above.
function BetsAndModesSection({section}: {section: GameModelProjection["betsAndModes"]}) {
    if (section.status === "unavailable") {
        return <UnavailableSection reason={section.reason} />;
    }
    return (
        <>
            <Text size="sm" mb="xs">
                Available bets:{" "}
                {section.data.availableBets.length > 0 ? section.data.availableBets.join(", ") : "(none)"}
            </Text>
            <BetModesTable betModes={section.data.betModes} />
        </>
    );
}

// `note` is shown for every status alike (unavailable, empty, or populated) -- Limits has no Edit button
// anywhere on this page not because it's unsupported, but because it isn't its own stored field: it's
// always exactly the min/max of Bets & Modes' own `availableBets` (see GameModelLimits's own doc
// comment), so there is nothing here for a separate editor to write. Truthfully saying so, every time,
// is what the "displays that limitation truthfully rather than inventing fields" contract asks for.
function LimitsSection({section}: {section: GameModelSection<GameModelLimits>}) {
    const note = (
        <Text size="xs" c="dimmed" mb={4}>
            Derived from Bets &amp; Modes&apos; own Available bets above -- edit there to change it.
        </Text>
    );
    if (section.status === "unavailable") {
        return (
            <>
                {note}
                <UnavailableSection reason={section.reason} />
            </>
        );
    }
    if (section.data.minBet === undefined && section.data.maxBet === undefined) {
        return (
            <>
                {note}
                <Text size="sm" c="dimmed">
                    No bet limits configured.
                </Text>
            </>
        );
    }
    return (
        <>
            {note}
            <Text size="sm">
                Bet range: {section.data.minBet ?? "(none)"} – {section.data.maxBet ?? "(none)"}
            </Text>
        </>
    );
}

// The unified, read-only Game Model view -- View Mode's own default (and only) content, for every
// resolved project type alike, capability-aware per section (see GameModelProjection's own doc comment).
// Purely a renderer over `projection` (see GameModelProjection in api/types.ts, mirroring the "pokie"
// core's own canonical type) -- every value shown here comes straight off that DTO; this component never
// flattens a paytable, infers a reel generation mode, or otherwise re-derives any of the underlying
// GameBlueprint's own math itself (that's buildGameModelProjection's job, server/core-side). Shared
// verbatim across the Project Workspace's own Game Model tab (GameModelTab.tsx, a saved Blueprint
// project's tracked source) and the guided Design Game editor's own live preview (BlueprintEditorPage's
// GameModelPreviewPanel) -- every surface that shows a game model renders the exact same projection type
// through this exact same component, never a second, independently-drifting rendering.
export function GameModelSections({
    projection,
    edit,
    previewBlueprint,
    previewDisabledReason,
    onPreviewRetry,
    onOpenExactMathOverview,
    reelsSampleControls,
}: {
    projection: GameModelProjection;
    edit?: GameModelEditController;
    /**
     * Raw saved design used only by the view-mode math preview. `edit.blueprint` is an editable draft
     * and starts empty until an Edit action loads it; the saved preview must never reuse that empty
     * placeholder as if it were the project's design.
     */
    previewBlueprint?: unknown;
    previewDisabledReason?: string;
    onPreviewRetry?: () => void;
    /** Open Overview with the exact-table action armed; see BlueprintMathPreviewPanel's own doc. */
    onOpenExactMathOverview?: () => void;
    reelsSampleControls?: GameModelReelsSampleControls;
}) {
    const editingBasics = edit?.ready === true && edit.activeSection === "basics";
    const editingLayout = edit?.ready === true && edit.activeSection === "layout";
    const editingSymbols = edit?.ready === true && edit.activeSection === "symbols";
    const editingReels = edit?.ready === true && edit.activeSection === "reels";
    const editingPaytable = edit?.ready === true && edit.activeSection === "paytable";
    const editingBets = edit?.ready === true && edit.activeSection === "bets";
    const editingMechanics = edit?.ready === true && edit.activeSection === "mechanics";

    return (
        <div>
            <PackageExtractionDiagnostics extraction={projection.packageExtraction} />
            <PageSection legend="Game basics" action={edit && <SectionEditAction id="basics" edit={edit} />}>
                {editingBasics && edit ? (
                    <fieldset disabled={edit.saving} style={{border: 0, padding: 0, margin: 0, minWidth: 0}}>
                        <SectionValidationIssues id="basics" edit={edit} />
                        <MetadataFieldset
                            blueprint={edit.blueprint}
                            mutate={edit.mutate}
                            legend="Game basics"
                            issues={sectionFieldIssues("basics", edit)}
                        />
                    </fieldset>
                ) : (
                    <BasicsSection section={projection.basics} />
                )}
            </PageSection>

            <PageSection legend="Layout" action={edit && <SectionEditAction id="layout" edit={edit} />}>
                {editingLayout && edit ? (
                    <fieldset disabled={edit.saving} style={{border: 0, padding: 0, margin: 0, minWidth: 0}}>
                        <SectionValidationIssues id="layout" edit={edit} />
                        <LayoutFieldset
                            blueprint={edit.blueprint}
                            mutate={edit.mutate}
                            issues={sectionFieldIssues("layout", edit)}
                        />
                        <WinModelFieldset blueprint={edit.blueprint} mutate={edit.mutate} />
                        {isLineWinModel(edit.blueprint) && (
                            <PaylinesEditor blueprint={edit.blueprint} mutate={edit.mutate} />
                        )}
                    </fieldset>
                ) : (
                    <LayoutSection section={projection.layout} />
                )}
            </PageSection>

            <PageSection legend="Symbols" action={edit && <SectionEditAction id="symbols" edit={edit} />}>
                {editingSymbols && edit ? (
                    <fieldset disabled={edit.saving} style={{border: 0, padding: 0, margin: 0, minWidth: 0}}>
                        <SectionValidationIssues id="symbols" edit={edit} />
                        <SymbolsTable blueprint={edit.blueprint} mutate={edit.mutate} />
                    </fieldset>
                ) : (
                    <SymbolsSection section={projection.symbols} />
                )}
            </PageSection>

            <PageSection legend="Reels" action={edit && <SectionEditAction id="reels" edit={edit} />}>
                {editingReels && edit ? (
                    <fieldset
                        disabled={edit.saving && getReelGenerationMode(edit.blueprint) !== "reelSequences"}
                        style={{border: 0, padding: 0, margin: 0, minWidth: 0}}
                    >
                        <SectionValidationIssues id="reels" edit={edit} />
                        <ReelGenerationModeSelector
                            blueprint={edit.blueprint}
                            mutate={edit.mutate}
                            drafts={edit.drafts}
                            modeDrafts={edit.modeDrafts}
                            revision={edit.revision}
                            onDirtyChange={edit.onSequenceDirtyChange}
                        />
                    </fieldset>
                ) : (
                    <ReelsSection
                        section={projection.reels}
                        sampleControls={reelsSampleControls}
                        symbols={projection.symbols.status === "available" ? projection.symbols.data : []}
                    />
                )}
            </PageSection>

            <PageSection legend="Paytable" action={edit && <SectionEditAction id="paytable" edit={edit} />}>
                {editingPaytable && edit ? (
                    <fieldset disabled={edit.saving} style={{border: 0, padding: 0, margin: 0, minWidth: 0}}>
                        <SectionValidationIssues id="paytable" edit={edit} />
                        <PaytableEditor blueprint={edit.blueprint} mutate={edit.mutate} />
                        {edit.ready && (
                            <Group justify="flex-end" mt="md" data-pokie-paytable-footer-actions="true">
                                <SectionEditAction id="paytable" edit={edit} placement="footer" />
                            </Group>
                        )}
                    </fieldset>
                ) : (
                    <PaytableSection section={projection.paytable} />
                )}
                {edit && (() => {
                    // `activeSection` flips the instant Edit is clicked, while the editable blueprint is
                    // still loading. Do not switch the preview to that empty draft during that window --
                    // keep showing the last saved design until the editable source is ready.
                    const previewUsesDraft = edit.activeSection !== undefined && edit.ready;
                    return (
                        <BlueprintMathPreviewPanel
                            blueprint={previewUsesDraft ? edit.blueprint : previewBlueprint ?? edit.blueprint}
                            mode={previewUsesDraft ? "draft" : "saved"}
                            disabledReason={previewUsesDraft ? undefined : previewDisabledReason}
                            onRetryDisabled={previewUsesDraft ? undefined : onPreviewRetry}
                            onOpenOverview={previewUsesDraft ? undefined : onOpenExactMathOverview}
                        />
                    );
                })()}
            </PageSection>

            <PageSection legend="Bets & Modes" action={edit && <SectionEditAction id="bets" edit={edit} />}>
                {editingBets && edit ? (
                    <fieldset disabled={edit.saving} style={{border: 0, padding: 0, margin: 0, minWidth: 0}}>
                        <SectionValidationIssues id="bets" edit={edit} />
                        <BetsList blueprint={edit.blueprint} mutate={edit.mutate} />
                        <BetModesEditor blueprint={edit.blueprint} mutate={edit.mutate} />
                    </fieldset>
                ) : (
                    <BetsAndModesSection section={projection.betsAndModes} />
                )}
            </PageSection>

            <PageSection legend="Mechanics" action={edit && <SectionEditAction id="mechanics" edit={edit} />}>
                {editingMechanics && edit ? (
                    <fieldset disabled={edit.saving} style={{border: 0, padding: 0, margin: 0, minWidth: 0}}>
                        <SectionValidationIssues id="mechanics" edit={edit} />
                        <FreeGamesFieldset
                            blueprint={edit.blueprint}
                            mutate={edit.mutate}
                            issues={sectionFieldIssues("mechanics", edit)}
                            onRequestSymbols={() =>
                                document
                                    .getElementById("game-model-symbols-edit")
                                    ?.scrollIntoView({behavior: "smooth", block: "center"})
                            }
                        />
                        <ExistingMechanicsFieldset blueprint={edit.blueprint} mutate={edit.mutate} />
                    </fieldset>
                ) : (
                    <MechanicsSection section={projection.mechanics} />
                )}
            </PageSection>

            <PageSection legend="Limits">
                <LimitsSection section={projection.limits} />
            </PageSection>
        </div>
    );
}
