import {ExistingMechanicsFieldset} from "./ExistingMechanicsFieldset";
import {FreeGamesFieldset} from "./FreeGamesFieldset";
import {BetModesEditor} from "./BetModesEditor";
import {Tabs} from "@mantine/core";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import type {ValidationIssue} from "../../api/types";
import {
    BLUEPRINT_SECTIONS,
    classifyIssuesBySection,
    crossFieldOnly,
    describeSectionStatus,
    describeSectionStatusText,
    type BlueprintSectionId,
} from "../../domain/interpret/BlueprintSections";
import type {BlueprintValidationView} from "../../domain/interpret/BlueprintEditor";
import type {BlueprintMutate, ReelGenerationModeDraftsRef, ReelStripGenerationDraftsRef} from "../../hooks/useBlueprintEditor";
import {IssueList} from "../common/IssueList";
import {StatusBadge} from "../common/StatusBadge";
import {BetsList} from "./BetsList";
import {LayoutFieldset} from "./LayoutFieldset";
import {MetadataFieldset} from "./MetadataFieldset";
import {PaylinesEditor} from "./PaylinesEditor";
import {PaytableEditor} from "./PaytableEditor";
import {ReelGenerationModeSelector} from "./ReelGenerationModeSelector";
import {SymbolsTable} from "./SymbolsTable";
import {isLineWinModel, WinModelFieldset} from "./WinModelFieldset";

// The guided Design Game editor's field groups, reorganized into 7 named sections instead of one
// long flat scroll -- same field components as the raw/non-guided editor (SymbolsTable, BetsList, etc.),
// just regrouped and each now showing its own filtered slice of the *same* validateBlueprint result
// (see BlueprintSections.ts's own doc comment on why this is a display categorization, not a new
// validation layer). BlueprintValidationPanel/BlueprintBuildPanel stay outside this component entirely
// (rendered by BlueprintEditorPage itself, below) -- they remain the single, unfiltered "общий summary
// проблем" and the one Build action, for both guided and raw editors alike.
//
// Deliberately does *not* move focus into the newly active panel on section change (unlike HomePage's
// own top-level tabs) -- Mantine's Tabs already keeps focus on the clicked/arrow-navigated tab itself,
// which is the correct, standard behavior for a roving-tabindex tablist; forcing focus into the panel
// on every change (as a naive copy of HomePage's pattern once did here) fights that and breaks
// multi-hop arrow-key navigation between tabs (confirmed: it moves focus to the panel after the first
// arrow press, so a second arrow press no longer lands on any tab at all). The one exception is the
// auto-jump-to-first-error effect below, which focuses a *tab button* (not a panel) exactly once per new
// invalid result -- that's the standard ARIA tabs target and doesn't interfere with roving-tabindex.
export function SectionedFormEditor({
    blueprint,
    mutate,
    drafts,
    modeDrafts,
    revision,
    validationView,
    gameIdConflict,
    onGameIdChanged,
    onSequenceDirtyChange,
    initialSection,
    onSectionChange,
    onFreeGamesAdded,
}: {
    blueprint: Record<string, unknown>;
    mutate: BlueprintMutate;
    drafts: ReelStripGenerationDraftsRef;
    modeDrafts: ReelGenerationModeDraftsRef;
    revision: number;
    validationView: BlueprintValidationView;
    gameIdConflict?: {suggestedGameId?: string; onUseSuggested?: () => void};
    onGameIdChanged?: () => void;
    onSequenceDirtyChange?: (dirty: boolean) => void;
    /** Survives the form remount that a wholesale restore (Undo/Redo) performs. */
    initialSection?: BlueprintSectionId;
    onSectionChange?: (section: BlueprintSectionId) => void;
    /** Lets the guided editor recommend a whole-round RTP scale as soon as free games are added. */
    onFreeGamesAdded?: () => void;
}) {
    const [activeSection, setActiveSection] = useState<BlueprintSectionId>(initialSection ?? "basics");
    // Mantine's keepMounted mode preserves local field state, but mounting every heavy editor panel on
    // first paint makes even the basic screen pay for Reels, Paytable, and the remaining hidden forms.
    // Mount each section on first visit and keep it from then on: startup stays small without losing an
    // in-progress local input when the user switches away and back.
    const [visitedSections, setVisitedSections] = useState<ReadonlySet<BlueprintSectionId>>(
        () => new Set(["basics", initialSection ?? "basics"]),
    );
    const activateSection = useCallback((section: BlueprintSectionId): void => {
        setActiveSection(section);
        onSectionChange?.(section);
        setVisitedSections((visited) => visited.has(section) ? visited : new Set([...visited, section]));
    }, [onSectionChange]);

    // A Game-id collision is a field-level problem in Game basics, not a page-level dead end. Bring that
    // section into view as soon as the server offers a replacement id, so the author can fix it here.
    useEffect(() => {
        if (gameIdConflict !== undefined) activateSection("basics");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [gameIdConflict?.suggestedGameId]);

    const basicsTabRef = useRef<HTMLButtonElement>(null);
    const layoutTabRef = useRef<HTMLButtonElement>(null);
    const symbolsTabRef = useRef<HTMLButtonElement>(null);
    const reelsTabRef = useRef<HTMLButtonElement>(null);
    const paytableTabRef = useRef<HTMLButtonElement>(null);
    const betsTabRef = useRef<HTMLButtonElement>(null);
    const mechanicsTabRef = useRef<HTMLButtonElement>(null);
    const tabRefs = useMemo<Record<BlueprintSectionId, typeof basicsTabRef>>(() => ({
        basics: basicsTabRef,
        layout: layoutTabRef,
        symbols: symbolsTabRef,
        reels: reelsTabRef,
        paytable: paytableTabRef,
        bets: betsTabRef,
        mechanics: mechanicsTabRef,
    }), []);

    // Fires exactly once per *new* invalid result (keyed on validationView's own identity -- a fresh
    // object every time setValidationView runs, including a re-validate that's still invalid), never on
    // a later manual tab switch. Jumps to and focuses the first section (in BLUEPRINT_SECTIONS order)
    // that actually has an error -- if every error is cross-field/unclassified (no section has one),
    // there's nothing meaningful to jump to, so this is a no-op.
    useEffect(() => {
        if (validationView.status !== "invalid") {
            return;
        }
        const firstErrorSection = BLUEPRINT_SECTIONS.find((section) => describeSectionStatus(section.id, validationView).tone === "error");
        if (!firstErrorSection) {
            return;
        }
        activateSection(firstErrorSection.id);
        tabRefs[firstErrorSection.id].current?.focus();
    }, [activateSection, tabRefs, validationView]);

    const errors: ValidationIssue[] = validationView.status === "invalid" ? validationView.errors : [];
    const warnings: ValidationIssue[] =
        validationView.status === "invalid" || validationView.status === "ok" ? validationView.warnings : [];
    const classifiedErrors = classifyIssuesBySection(errors);
    const classifiedWarnings = classifyIssuesBySection(warnings);
    const unclassified = [...classifiedErrors.unclassified, ...classifiedWarnings.unclassified];

    return (
        <div>
            {/* Safety net -- an issue whose code doesn't map to any section (e.g. "blueprint-not-object")
                must never be silently dropped just because it doesn't belong under a specific tab. */}
            <IssueList title="Errors" issues={unclassified.filter((issue) => issue.severity === "error")} />
            <IssueList title="Warnings" issues={unclassified.filter((issue) => issue.severity !== "error")} />

            <Tabs value={activeSection} onChange={(value) => activateSection(value as BlueprintSectionId)} keepMounted keepMountedMode="display-none">
                {/* Fit the available editor column, including desktop widths with the navigation
                    rail still open. Every section and its status stays visible without scrolling. */}
                <Tabs.List aria-label="Game design sections" style={{flexWrap: "wrap"}}>
                    {BLUEPRINT_SECTIONS.map((section) => {
                        const status = describeSectionStatus(section.id, validationView);
                        const statusText = describeSectionStatusText(status);
                        return (
                            <Tabs.Tab
                                key={section.id}
                                value={section.id}
                                ref={tabRefs[section.id]}
                                aria-label={`${section.label}${statusText.length > 0 ? ` ${statusText}` : ""}`}
                                rightSection={<StatusBadge status={status} />}
                            >
                                {section.label}
                            </Tabs.Tab>
                        );
                    })}
                </Tabs.List>

                <Tabs.Panel value="basics">
                    {visitedSections.has("basics") && <>
                        <IssueList title="Errors" issues={crossFieldOnly(classifiedErrors.bySection.basics)} />
                        <IssueList title="Warnings" issues={crossFieldOnly(classifiedWarnings.bySection.basics)} />
                        <MetadataFieldset
                            blueprint={blueprint}
                            mutate={mutate}
                            legend="Game basics"
                            issues={[...classifiedErrors.bySection.basics, ...classifiedWarnings.bySection.basics]}
                            gameIdConflict={gameIdConflict}
                            onGameIdChanged={onGameIdChanged}
                        />
                    </>}
                </Tabs.Panel>

                <Tabs.Panel value="layout">
                    {visitedSections.has("layout") && <>
                        <IssueList title="Errors" issues={crossFieldOnly(classifiedErrors.bySection.layout)} />
                        <IssueList title="Warnings" issues={crossFieldOnly(classifiedWarnings.bySection.layout)} />
                        <LayoutFieldset
                            blueprint={blueprint}
                            mutate={mutate}
                            issues={[...classifiedErrors.bySection.layout, ...classifiedWarnings.bySection.layout]}
                        />
                        <WinModelFieldset blueprint={blueprint} mutate={mutate} />
                        {isLineWinModel(blueprint) && <PaylinesEditor blueprint={blueprint} mutate={mutate} />}
                    </>}
                </Tabs.Panel>

                <Tabs.Panel value="symbols">
                    {visitedSections.has("symbols") && <>
                        <IssueList title="Errors" issues={crossFieldOnly(classifiedErrors.bySection.symbols)} />
                        <IssueList title="Warnings" issues={crossFieldOnly(classifiedWarnings.bySection.symbols)} />
                        <SymbolsTable blueprint={blueprint} mutate={mutate} />
                    </>}
                </Tabs.Panel>

                <Tabs.Panel value="reels">
                    {visitedSections.has("reels") && <>
                        <IssueList title="Errors" issues={crossFieldOnly(classifiedErrors.bySection.reels)} />
                        <IssueList title="Warnings" issues={crossFieldOnly(classifiedWarnings.bySection.reels)} />
                        <ReelGenerationModeSelector blueprint={blueprint} mutate={mutate} drafts={drafts} modeDrafts={modeDrafts} revision={revision} onDirtyChange={onSequenceDirtyChange} />
                    </>}
                </Tabs.Panel>

                <Tabs.Panel value="paytable">
                    {visitedSections.has("paytable") && <>
                        <IssueList title="Errors" issues={crossFieldOnly(classifiedErrors.bySection.paytable)} />
                        <IssueList title="Warnings" issues={crossFieldOnly(classifiedWarnings.bySection.paytable)} />
                        <PaytableEditor blueprint={blueprint} mutate={mutate} />
                    </>}
                </Tabs.Panel>

                <Tabs.Panel value="bets">
                    {visitedSections.has("bets") && <>
                        <IssueList title="Errors" issues={crossFieldOnly(classifiedErrors.bySection.bets)} />
                        <IssueList title="Warnings" issues={crossFieldOnly(classifiedWarnings.bySection.bets)} />
                        <BetsList blueprint={blueprint} mutate={mutate} />
                        <BetModesEditor blueprint={blueprint} mutate={mutate} />
                    </>}
                </Tabs.Panel>

                <Tabs.Panel value="mechanics">
                    {visitedSections.has("mechanics") && <>
                        <IssueList title="Errors" issues={crossFieldOnly(classifiedErrors.bySection.mechanics)} />
                        <IssueList title="Warnings" issues={crossFieldOnly(classifiedWarnings.bySection.mechanics)} />
                        <FreeGamesFieldset
                            blueprint={blueprint}
                            mutate={mutate}
                            issues={errors.filter(issue => issue.code.startsWith("blueprint-mechanics-"))}
                            onRequestSymbols={() => activateSection("symbols")}
                            onFreeGamesAdded={onFreeGamesAdded}
                        />
                        <ExistingMechanicsFieldset blueprint={blueprint} mutate={mutate} />
                    </>}
                </Tabs.Panel>
            </Tabs>
        </div>
    );
}
