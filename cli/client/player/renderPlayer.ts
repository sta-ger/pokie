import {
    displayLineId,
    formatPaytableMatchCount,
    formatPaytablePays,
    highlightHoverColor,
    highlightPersistentColor,
    type FeatureCounter,
    type LineDefinitionView,
    type PaytableView,
    type WinHighlight,
} from "./videoSlotRoundView.js";

// DOM presentation of an already-derived view (see videoSlotRoundView.ts). No decision-making about
// what a response means lives here; this module owns the shared DOM and layout contract.

type CellElement = HTMLElement & {baseColor: string};

// This stylesheet is intentionally installed by the renderer instead of being copied into each host
// application's stylesheet.  The dev client, Studio and package consumers therefore share both the
// player DOM and the rules that make that DOM usable at narrow widths.
export const PLAYER_PRESENTATION_STYLE_ID = "pokie-canonical-player-presentation";

const PLAYER_PRESENTATION_CSS = `
.pokie-player { --player-cell-size: 3rem; max-width: 100%; min-width: 0; color: #212529; font-family: system-ui, sans-serif; font-size: 1rem; line-height: normal; }
.pokie-player h2 { margin: 0 0 .5rem; font-size: 1rem; font-weight: 700; line-height: normal; }
.pokie-player dl { margin: 0 0 1rem; }
.pokie-player dt { font-weight: 700; }
.pokie-player dd { margin: 0; }
.pokie-player details { margin-bottom: 1rem; }
.pokie-player-grid-scroll { max-width: 100%; overflow-x: auto; }
.player-grid { border-collapse: collapse; margin-bottom: 1rem; max-width: 100%; }
.player-reel { vertical-align: top; padding: 0; }
.player-cell { box-sizing: border-box; height: calc(var(--player-cell-size) * var(--player-row-coverage, 1)); min-width: var(--player-cell-size); display: flex; align-items: center; justify-content: center; text-align: center; font-weight: 700; border: 3px solid currentColor; overflow: hidden; }
.player-symbol-artwork { max-width: 100%; }
.player-bet-info, .player-mode-info { display: flex; gap: 1rem; margin-bottom: 1rem; flex-wrap: wrap; align-items: center; }
.player-bet-options, .player-mode-options { display: inline-flex; gap: .35rem; flex-wrap: wrap; }
.player-bet-option, .player-mode-option, .player-highlight-button { font-size: .875rem; padding: .35rem .75rem; }
.pokie-player button { color: #212529; background: #f8f9fa; border: 1px solid #6c757d; border-radius: .25rem; font-family: inherit; }
.pokie-player button:disabled { cursor: not-allowed; opacity: .65; }
.player-bet-option-selected, .player-mode-option-selected { font-weight: 700; }
.player-highlight-item { display: inline-block; padding-right: 1rem; padding-bottom: .5rem; }
.player-wins-help { margin: 0 0 .5rem; font-size: .875rem; color: #495057; }
.player-features:not([hidden]) { display: grid; grid-template-columns: max-content max-content; gap: .25rem .75rem; align-items: baseline; margin-bottom: 1rem; }
.player-features dt, .player-features dd { margin: 0; }
.player-features dd { font-weight: 700; }
.player-symbol-legend { margin-bottom: 1rem; }
.player-symbol-legend h2 { margin: 0 0 .5rem; font-size: 1rem; font-weight: 700; }
.player-symbol-legend-items { display: flex; flex-wrap: wrap; gap: .5rem; }
.player-symbol-legend-item { display: inline-flex; align-items: center; gap: .4rem; padding: .3rem .5rem; border: 1px solid currentColor; border-radius: .35rem; background: light-dark(#fffdf6, #2b2b2b); }
.player-symbol-legend-id { font-weight: 800; }
.player-symbol-legend-pays { font-size: .8rem; color: #52636a; }
.player-cell[data-winning="true"] { box-shadow: inset 0 0 0 3px #2e7d32; font-weight: 800; }
.player-paytable-scroll { max-width: 100%; overflow-x: auto; }
.player-paytable { border-collapse: collapse; width: 100%; }
.player-paytable th, .player-paytable td { border: 1px solid currentColor; padding: .35rem .6rem; text-align: center; }
@media (max-width: 480px) { .pokie-player { --player-cell-size: 2.25rem; } .player-cell { font-size: .75rem; } }

/* Studio opts into a card composition; standalone/package hosts retain their intrinsic layout.
   Wrapping follows the available card width, including nested inspectors and the tablet drawer. */
.pokie-player-card { --player-cell-size: 3.5rem; width: 100%; max-width: 72rem; margin-inline: auto; color: var(--mantine-color-text, #212529); }
.pokie-player-card .player-round-overview { display: flex; flex-wrap: wrap; gap: 1.5rem; align-items: stretch; margin-bottom: 1rem; }
.pokie-player-card .pokie-player-grid-scroll { flex: 2 1 22rem; min-width: 0; box-sizing: border-box; padding: 1.5rem; background: var(--mantine-color-default-hover, #f8f5ed); border: 1px solid var(--mantine-color-default-border, #d7d0c2); border-radius: .5rem; align-content: center; }
.pokie-player-card .player-grid { margin: 0 auto; }
.pokie-player-card .player-round-totals:not([hidden]) { flex: 1 1 14rem; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 1rem; margin: 0; }
.pokie-player-card .player-round-total:not([hidden]) { padding-bottom: .75rem; border-bottom: 1px solid var(--mantine-color-default-border, #d7d0c2); }
.pokie-player-card .player-round-total dt { font-size: .875rem; font-weight: 500; }
.pokie-player-card .player-round-total dd { font-size: 1.5rem; font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
@media (max-width: 480px) { .pokie-player-card { --player-cell-size: 2.25rem; } .pokie-player-card .pokie-player-grid-scroll { padding: 1rem; } }
`;

/** Installs the canonical, scoped player CSS once for DOM hosts outside the dev client. */
export function installPlayerPresentationStyles(doc: Document = document): void {
    if (doc.getElementById(PLAYER_PRESENTATION_STYLE_ID) !== null) {
        return;
    }
    const style = doc.createElement("style");
    style.id = PLAYER_PRESENTATION_STYLE_ID;
    style.textContent = PLAYER_PRESENTATION_CSS;
    doc.head.appendChild(style);
}

// The complete DOM contract of one Player surface.  Hosts own only these mounting points and the
// transport that supplies PlayerRoundView; this module owns the ordering and rendering of every
// player-specific section.  Keeping that composition here prevents an examples app, the dev client
// and Studio from each growing a subtly different "screen with wins" implementation.
export type PlayerRoundElements = {
    totals?: HTMLElement;
    creditsRow?: HTMLElement;
    totalWinRow?: HTMLElement;
    roundWinRow?: HTMLElement;
    payoutMultiplierRow?: HTMLElement;
    credits?: HTMLElement;
    totalWin?: HTMLElement;
    roundWin?: HTMLElement;
    payoutMultiplier?: HTMLElement;
    gridContainer: HTMLElement;
    winsSection: HTMLElement;
    winsHelp?: HTMLElement;
    winsList: HTMLElement;
    // Added after the original Player DOM contract. Optional so a host that built its own elements
    // object before the legend existed keeps rendering; createPlayerRoundElements always provides them.
    symbolLegend?: HTMLElement;
    symbolLegendItems?: HTMLElement;
    linesDetails?: HTMLDetailsElement;
    linesList: HTMLElement;
    features: HTMLElement;
    betInfo: HTMLElement;
    modeInfo: HTMLElement;
    paytableHead: HTMLElement;
    paytableBody: HTMLElement;
    paytableDetails?: HTMLDetailsElement;
};

/**
 * Creates the complete, ordered Player DOM contract inside a host-owned mount point.
 *
 * A host is deliberately not given individual section markup to reproduce: it supplies one
 * empty mount point and already-computed round data to renderPlayerRound().  That makes the
 * player window, controls, totals, wins, feature state and paytable one implementation whether
 * it is mounted by the standalone client, Studio, or a package consumer.
 */
export function createPlayerRoundElements(root: HTMLElement): PlayerRoundElements {
    const doc = root.ownerDocument;
    clearChildren(root);
    root.classList.add("pokie-player");
    root.dataset.pokiePlayer = "canonical-v1";
    root.setAttribute("aria-label", "Game player");

    const create = <T extends keyof HTMLElementTagNameMap>(tag: T, className?: string): HTMLElementTagNameMap[T] => {
        const element = doc.createElement(tag);
        if (className !== undefined) {
            element.className = className;
        }
        return element;
    };
    const createValue = (label: string): {row: HTMLElement; value: HTMLElement} => {
        const row = create("div", "player-round-total");
        const term = create("dt");
        term.textContent = label;
        const value = create("dd");
        row.append(term, value);
        return {row, value};
    };
    const appendValue = (totals: HTMLDListElement, label: string): {row: HTMLElement; value: HTMLElement} => {
        const entry = createValue(label);
        totals.appendChild(entry.row);
        return entry;
    };

    const betInfo = create("div", "player-bet-info");
    const modeInfo = create("div", "player-mode-info");
    const gridScroll = create("div", "pokie-player-grid-scroll");
    const gridContainer = create("div");
    gridScroll.appendChild(gridContainer);

    const totals = create("dl", "player-round-totals");
    totals.setAttribute("aria-label", "Round totals");
    const credits = appendValue(totals, "Credits");
    const totalWin = appendValue(totals, "Total win");
    // Created lazily: an empty "Paid-round win" row would otherwise sit between Total win and Payout
    // multiplier on every ordinary single-screen round, shifting the player DOM and reading as zero.
    const roundWin = createValue("Paid-round win");
    const payoutMultiplier = appendValue(totals, "Payout multiplier");
    const overview = create("div", "player-round-overview");
    overview.append(gridScroll, totals);

    const features = create("dl", "player-features");
    const symbolLegend = create("section", "player-symbol-legend");
    symbolLegend.setAttribute("aria-label", "Symbol legend");
    const symbolLegendHeading = create("h2");
    symbolLegendHeading.textContent = "Symbols on screen";
    const symbolLegendItems = create("div", "player-symbol-legend-items");
    symbolLegend.append(symbolLegendHeading, symbolLegendItems);
    const winsSection = create("section", "player-wins");
    const winsHeading = create("h2");
    winsHeading.textContent = "Wins";
    const winsHelp = create("p", "player-wins-help");
    winsHelp.textContent = "Winning cells are outlined and tinted. Hover a win below to trace its cells.";
    const winsList = create("div", "player-wins-list");
    winsSection.append(winsHeading, winsHelp, winsList);

    const linesDetails = create("details", "player-lines-details");
    const linesSummary = create("summary");
    linesSummary.textContent = "Paylines / ways";
    const linesList = create("div", "player-lines-list");
    linesDetails.append(linesSummary, linesList);

    const paytableDetails = create("details", "player-paytable-details");
    const paytableSummary = create("summary");
    paytableSummary.textContent = "Paytable";
    const paytableScroll = create("div", "player-paytable-scroll");
    const paytable = create("table", "player-paytable");
    const paytableHead = create("tr");
    const head = create("thead");
    const paytableBody = create("tbody");
    head.appendChild(paytableHead);
    paytable.append(head, paytableBody);
    paytableScroll.appendChild(paytable);
    paytableDetails.append(paytableSummary, paytableScroll);

    root.append(betInfo, modeInfo, overview, symbolLegend, features, winsSection, linesDetails, paytableDetails);
    return {
        totals,
        creditsRow: credits.row,
        totalWinRow: totalWin.row,
        roundWinRow: roundWin.row,
        payoutMultiplierRow: payoutMultiplier.row,
        credits: credits.value,
        totalWin: totalWin.value,
        roundWin: roundWin.value,
        payoutMultiplier: payoutMultiplier.value,
        gridContainer,
        winsSection,
        winsHelp,
        winsList,
        symbolLegend,
        symbolLegendItems,
        linesDetails,
        linesList,
        features,
        betInfo,
        modeInfo,
        paytableHead,
        paytableBody,
        paytableDetails,
    };
}

export type PlayerRoundView = {
    // Round-level facts are rendered here with the grid and its individual wins, rather than being
    // independently composed by each host surface.  Undefined is an honest unavailable value, not 0.
    credits?: number;
    totalWin?: number;
    /** The whole paid-round result, shown alongside a step-scoped screen win when a feature has several screens. */
    roundWin?: number;
    payoutMultiplier?: number;
    creditsLabel?: string;
    totalWinLabel?: string;
    roundWinLabel?: string;
    payoutMultiplierLabel?: string;
    payoutMultiplierSuffix?: string;
    formatCredits?: (value: number) => string;
    formatTotalWin?: (value: number) => string;
    formatPayoutMultiplier?: (value: number) => string;
    reelsSymbols: string[][];
    visibleRowCoverage?: readonly number[];
    highlights: WinHighlight[];
    featureCounters?: FeatureCounter[];
    lines?: LineDefinitionView[];
    paytable?: PaytableView;
    availableBets?: number[];
    currentBet?: number;
    onSelectBet?: (bet: number) => void;
    availableModeIds?: string[];
    currentModeId?: string;
    onSelectMode?: (modeId: string) => void;
    // An artwork URL is deliberately presentation-only: an unavailable image restores the symbol
    // text and never changes a round's already-computed result.
    artworkUrlForSymbol?: (symbolId: string) => string | undefined;
};

function cellId(reelIndex: number, rowIndex: number): string {
    return `${rowIndex}:${reelIndex}`;
}

function getCell(gridEl: HTMLElement, reelIndex: number, rowIndex: number): CellElement | null {
    return gridEl.querySelector<HTMLElement>(`[data-cell="${cellId(reelIndex, rowIndex)}"]`) as CellElement | null;
}

function clearChildren(el: HTMLElement): void {
    while (el.firstChild) {
        el.removeChild(el.firstChild);
    }
}

// Renders one row with one column per reel, each column an independently-sized stack of cells -- this
// handles both a uniform grid (every reel the same height) and a jagged one (reels of different
// heights) without a separate code path, since reels never need to line up row-for-row here. Mirrors
// pokie-examples' own drawReelsSymbols.
export function renderReelsGrid(
    container: HTMLElement,
    reelsSymbols: string[][],
    artworkUrlForSymbol?: (symbolId: string) => string | undefined,
    visibleRowCoverage?: readonly number[],
): void {
    clearChildren(container);
    const doc = container.ownerDocument;
    const table = doc.createElement("table");
    table.className = "player-grid";
    const tr = document.createElement("tr");
    reelsSymbols.forEach((reelSymbols, reelIndex) => {
        const td = doc.createElement("td");
        td.className = "player-reel";
        reelSymbols.forEach((symbol, rowIndex) => {
            const cell = Object.assign(doc.createElement("div"), {baseColor: ""});
            cell.dataset.cell = cellId(reelIndex, rowIndex);
            cell.className = "player-cell";
            const coverage = visibleRowCoverage?.[rowIndex];
            if (coverage !== undefined && coverage > 0 && coverage < 1) {
                cell.dataset.visibleCoverage = String(coverage);
                cell.style.setProperty("--player-row-coverage", String(coverage));
                cell.title = `${symbol} (${Math.round(coverage * 100)}% visible)`;
            }
            cell.textContent = symbol;
            cell.baseColor = "";
            const artworkUrl = artworkUrlForSymbol?.(symbol);
            if (artworkUrl !== undefined) {
                const image = doc.createElement("img");
                image.className = "player-symbol-artwork";
                image.src = artworkUrl;
                image.alt = symbol;
                image.width = 28;
                image.height = 28;
                image.style.objectFit = "contain";
                image.onerror = () => {
                    cell.textContent = symbol;
                };
                cell.textContent = "";
                cell.appendChild(image);
            }
            td.appendChild(cell);
        });
        tr.appendChild(td);
    });
    table.appendChild(tr);
    container.appendChild(table);
}

// Applies every win's persistent tint, in the same lines-then-scatters/clusters/values/ways order
// deriveWinHighlights returns them -- a cell covered by more than one win ends up tinted by whichever
// highlight was applied last, matching pokie-examples' own drawOutcome sequencing.
export function applyPersistentHighlights(gridEl: HTMLElement, highlights: WinHighlight[]): void {
    highlights.forEach((highlight) => {
        const color = highlightPersistentColor(highlight.kind);
        highlight.positions.forEach(([reelIndex, rowIndex]) => {
            const cell = getCell(gridEl, reelIndex, rowIndex);
            if (cell) {
                cell.style.backgroundColor = color;
                cell.baseColor = color;
                cell.dataset.winning = "true";
                const label = highlight.label;
                cell.title = cell.title === "" ? label : `${cell.title}; ${label}`;
            }
        });
    });
}

function addHoverRow(listEl: HTMLElement, label: string, onEnter: () => void, onLeave: () => void): void {
    const wrapper = document.createElement("div");
    wrapper.className = "player-highlight-item";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "player-highlight-button";
    button.textContent = label;
    // `mouseover`/`mouseout` are the browser events delivered by real pointer movement in addition
    // to the non-bubbling enter/leave events existing DOM consumers already replay. The player only
    // puts text inside this button, so neither handler has a child-transition ambiguity; each hover
    // still restores its base colour.
    button.addEventListener("mouseenter", onEnter);
    button.addEventListener("mouseleave", onLeave);
    button.addEventListener("mouseover", onEnter);
    button.addEventListener("mouseout", onLeave);
    wrapper.appendChild(button);
    listEl.appendChild(wrapper);
}

// The hover-to-highlight win list: a winning line highlights its own winning cells green and every
// other cell on its own configured payline grey (the "trace the whole line" behavior only a line with a
// known full path has -- see WinHighlight.paylinePositions); every other win kind (or a line whose full
// path isn't known -- see videoSlotRoundView.ts's own resolveRoundRecordLineDefinition) highlights all
// of its own winning cells in one uniform color. Both restore every touched cell back to its persistent
// tint (`baseColor`, set by applyPersistentHighlights) on mouseleave. Mirrors pokie-examples' own
// drawWinningLinesList/addHighlightButton. Reads only positions/paylinePositions -- the same generic
// WinHighlight contract videoSlotRoundView.ts's own deriveWinHighlights (VideoSlot response) and
// deriveWinHighlightsFromRoundRecordWins (any other game's RoundRecord, via Studio's own WinOverlay)
// both produce, so this one function renders either without knowing which DTO a highlight came from.
export function renderWinHighlightsList(listEl: HTMLElement, gridEl: HTMLElement, highlights: WinHighlight[]): void {
    clearChildren(listEl);

    highlights.forEach((highlight) => {
        if (highlight.kind === "line" && highlight.paylinePositions) {
            const paylinePositions = highlight.paylinePositions;
            const winningPositions = new Set(
                highlight.positions.map(([reelIndex, rowIndex]) => cellId(reelIndex, rowIndex)),
            );
            addHoverRow(
                listEl,
                highlight.label,
                () => {
                    paylinePositions.forEach(([reelIndex, rowIndex]) => {
                        const cell = getCell(gridEl, reelIndex, rowIndex);
                        if (!cell) {
                            return;
                        }
                        cell.style.backgroundColor = winningPositions.has(cellId(reelIndex, rowIndex))
                            ? "#00FF00"
                            : "#999999";
                    });
                },
                () => {
                    paylinePositions.forEach(([reelIndex, rowIndex]) => {
                        const cell = getCell(gridEl, reelIndex, rowIndex);
                        if (cell) {
                            cell.style.backgroundColor = cell.baseColor;
                        }
                    });
                },
            );
            return;
        }

        const hoverColor = highlightHoverColor(highlight.kind);
        addHoverRow(
            listEl,
            highlight.label,
            () => {
                highlight.positions.forEach(([reelIndex, rowIndex]) => {
                    const cell = getCell(gridEl, reelIndex, rowIndex);
                    if (cell) {
                        cell.style.backgroundColor = hoverColor;
                    }
                });
            },
            () => {
                highlight.positions.forEach(([reelIndex, rowIndex]) => {
                    const cell = getCell(gridEl, reelIndex, rowIndex);
                    if (cell) {
                        cell.style.backgroundColor = cell.baseColor;
                    }
                });
            },
        );
    });
}

export function renderWinsSection(sectionEl: HTMLElement, hasAnyWin: boolean): void {
    sectionEl.hidden = !hasAnyWin;
}

// Hover-to-preview a line's own definition (not a win -- shown regardless of whether that line paid
// this round), grey on hover, restored to the current persistent tint on leave. Mirrors ui.ts's own
// linesDefinitionsList block.
export function renderLineDefinitionsList(listEl: HTMLElement, gridEl: HTMLElement, lines: LineDefinitionView[]): void {
    clearChildren(listEl);
    lines.forEach((line) => {
        addHoverRow(
            listEl,
            `Line ${displayLineId(line.lineId)} · rows ${line.definition.map((row) => row + 1).join(" → ")}`,
            () => {
                line.definition.forEach((rowIndex, reelIndex) => {
                    const cell = getCell(gridEl, reelIndex, rowIndex);
                    if (cell) {
                        cell.style.backgroundColor = "#999999";
                    }
                });
            },
            () => {
                line.definition.forEach((rowIndex, reelIndex) => {
                    const cell = getCell(gridEl, reelIndex, rowIndex);
                    if (cell) {
                        cell.style.backgroundColor = cell.baseColor;
                    }
                });
            },
        );
    });
}

export function renderFeatureCounters(el: HTMLElement, counters: FeatureCounter[]): void {
    clearChildren(el);
    el.hidden = counters.length === 0;
    counters.forEach((counter) => {
        const dt = document.createElement("dt");
        dt.textContent = counter.label;
        const dd = document.createElement("dd");
        dd.textContent = String(counter.value);
        el.appendChild(dt);
        el.appendChild(dd);
    });
}

// A compact symbol legend gives a non-technical reader the missing bridge between a letter grid and the
// paytable: every symbol currently on screen, with its real artwork when the project has any and the
// paying match counts from the round's own paytable. It is presentation only -- no symbol is invented.
export function renderSymbolLegend(
    sectionEl: HTMLElement,
    itemsEl: HTMLElement,
    reelsSymbols: string[][],
    paytable: PaytableView | undefined,
    artworkUrlForSymbol?: (symbolId: string) => string | undefined,
): void {
    clearChildren(itemsEl);
    const doc = itemsEl.ownerDocument;
    const seen = new Set<string>();
    const rows = new Map((paytable?.rows ?? []).map((row) => [row.symbolId, row]));
    reelsSymbols.flat().forEach((symbol) => {
        if (seen.has(symbol)) return;
        seen.add(symbol);
        const item = doc.createElement("span");
        item.className = "player-symbol-legend-item";
        item.dataset.symbol = symbol;
        const artworkUrl = artworkUrlForSymbol?.(symbol);
        if (artworkUrl !== undefined) {
            const image = doc.createElement("img");
            image.className = "player-symbol-artwork";
            image.src = artworkUrl;
            image.alt = "";
            image.width = 24;
            image.height = 24;
            image.style.objectFit = "contain";
            item.appendChild(image);
        }
        const id = doc.createElement("span");
        id.className = "player-symbol-legend-id";
        id.textContent = symbol;
        item.appendChild(id);
        const row = rows.get(symbol);
        if (row !== undefined) {
            const pays = doc.createElement("span");
            pays.className = "player-symbol-legend-pays";
            pays.textContent = row.amounts
                .map((amount, index) => amount === undefined ? undefined : formatPaytablePays(paytable!.multipliers[index]!, amount))
                .filter((value): value is string => value !== undefined)
                .join(" · ");
            if (pays.textContent !== "") item.appendChild(pays);
        }
        itemsEl.appendChild(item);
    });
    sectionEl.hidden = seen.size === 0;
}

export function renderPaytable(headEl: HTMLElement, bodyEl: HTMLElement, paytable: PaytableView | undefined): void {
    clearChildren(headEl);
    clearChildren(bodyEl);
    if (!paytable) {
        return;
    }

    const symbolHeader = document.createElement("th");
    symbolHeader.textContent = "Symbol";
    headEl.appendChild(symbolHeader);
    paytable.multipliers.forEach((multiplier) => {
        const th = document.createElement("th");
        th.textContent = formatPaytableMatchCount(multiplier);
        headEl.appendChild(th);
    });

    paytable.rows.forEach((row) => {
        const tr = document.createElement("tr");
        const symbolCell = document.createElement("td");
        symbolCell.textContent = row.symbolId;
        tr.appendChild(symbolCell);
        row.amounts.forEach((amount) => {
            const td = document.createElement("td");
            td.textContent = amount === undefined ? "" : String(amount);
            tr.appendChild(td);
        });
        bodyEl.appendChild(tr);
    });
}

// Shared by renderBetInfo/renderModeInfo below: a current-value label plus, only when there's
// actually more than one option to choose from, a row of buttons -- one per option, the current one
// disabled/marked selected, each click reporting its own raw value back to the caller. Neither
// renderBetInfo nor renderModeInfo does anything beyond mapping its own values to/from strings
// around this, so a bet mode's runtime-supported ids and a bet's runtime-supported amounts render
// identically instead of two independently-maintained near-duplicates.
function renderOptionsRow(
    el: HTMLElement,
    classPrefix: string,
    currentLabel: string | undefined,
    options: string[],
    currentValue: string | undefined,
    onSelect: (value: string) => void,
): void {
    clearChildren(el);
    if (currentLabel !== undefined) {
        const current = document.createElement("span");
        current.className = `${classPrefix}-current`;
        current.textContent = currentLabel;
        el.appendChild(current);
    }
    if (options.length <= 1) {
        return;
    }

    const optionsEl = document.createElement("span");
    optionsEl.className = `${classPrefix}-options`;
    options.forEach((value) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `${classPrefix}-option` + (value === currentValue ? ` ${classPrefix}-option-selected` : "");
        button.textContent = value;
        button.disabled = value === currentValue;
        if (button.disabled) button.title = `Current ${classPrefix === "player-bet" ? "bet" : "mode"} selection`;
        button.setAttribute("aria-pressed", value === currentValue ? "true" : "false");
        button.setAttribute("aria-label", `Select ${classPrefix === "player-bet" ? "bet" : "mode"} ${value}`);
        button.addEventListener("click", () => onSelect(value));
        optionsEl.appendChild(button);
    });
    el.appendChild(optionsEl);
}

// Interactive whenever the runtime actually exposes more than one bet to choose from (see
// deriveAvailableBets/GameSessionHandling.getAvailableBets() -- every video-slot session always
// reports its own real availableBets, never an invented list) -- clicking a bet other than the
// round's own current one calls onSelectBet(bet), which the caller wires to spin()'s own optional
// bet parameter (see cli/client/apiClient.ts and src/server/spin/SpinCommandHandling.ts) so the next
// spin actually runs staked at that amount, not just displays it. A single available bet renders as
// plain text -- nothing to choose between, so no button.
export function renderBetInfo(
    el: HTMLElement,
    availableBets: number[],
    currentBet: number | undefined,
    onSelectBet: (bet: number) => void,
): void {
    renderOptionsRow(
        el,
        "player-bet",
        currentBet === undefined ? undefined : `Total bet: ${currentBet}`,
        availableBets.map(String),
        currentBet === undefined ? undefined : String(currentBet),
        (value) => onSelectBet(Number(value)),
    );
}

// Interactive whenever the runtime actually exposes more than one bet mode to choose from (see
// deriveAvailableBetModeIds/BetModeSelecting.getAvailableBetModeIds() -- absent entirely for a
// session that never opted into bet-mode selection at all, so this renders nothing rather than an
// invented single "base" choice). Clicking a mode other than the round's own current one calls
// onSelectMode(modeId), wired the same way onSelectBet is -- see renderBetInfo above.
export function renderModeInfo(
    el: HTMLElement,
    availableModeIds: string[],
    currentModeId: string | undefined,
    onSelectMode: (modeId: string) => void,
): void {
    // A generic RoundRecord can name its implicit engine mode (for example "base") even when
    // its session never exposed a bet-mode selector. That diagnostic/default must not create a
    // player-facing affordance on Studio that a VideoSlot wire consumer cannot render.
    if (availableModeIds.length === 0) {
        clearChildren(el);
        return;
    }
    renderOptionsRow(
        el,
        "player-mode",
        currentModeId === undefined ? undefined : `Mode: ${currentModeId}`,
        availableModeIds,
        currentModeId,
        onSelectMode,
    );
}

function renderRoundValue(
    el: HTMLElement | undefined,
    value: number | undefined,
    label = "",
    suffix = "",
    format: (value: number) => string = String,
): void {
    if (el !== undefined) {
        el.textContent = value === undefined ? "—" : `${label}${format(value)}${suffix}`;
    }
}

// The single presentation entrypoint used by all user-facing game surfaces.  The input is already
// computed transport data (or its structural adapter), so this function performs no game math.
// Empty/undefined optional data is rendered as an empty section, which also prevents stale details
// from a preceding round from surviving when a feature or selector is not applicable.
export function renderPlayerRound(elements: PlayerRoundElements, view: PlayerRoundView): void {
    installPlayerPresentationStyles(elements.gridContainer.ownerDocument);
    if (view.roundWin !== undefined) {
        const row = elements.roundWinRow;
        if (row !== undefined && row.parentElement === null && elements.totals !== undefined) {
            elements.totals.insertBefore(row, elements.payoutMultiplierRow?.parentElement === elements.totals ? elements.payoutMultiplierRow : null);
        }
    } else {
        elements.roundWinRow?.remove();
    }
    renderRoundValue(elements.credits, view.credits, view.creditsLabel, "", view.formatCredits);
    renderRoundValue(elements.totalWin, view.totalWin, view.totalWinLabel, "", view.formatTotalWin);
    renderRoundValue(elements.roundWin, view.roundWin, view.roundWinLabel, "", view.formatTotalWin);
    renderRoundValue(
        elements.payoutMultiplier,
        view.payoutMultiplier,
        view.payoutMultiplierLabel,
        view.payoutMultiplierSuffix,
        view.formatPayoutMultiplier,
    );
    if (elements.totals !== undefined) {
        const hasTotals =
            view.credits !== undefined || view.totalWin !== undefined || view.roundWin !== undefined || view.payoutMultiplier !== undefined;
        elements.totals.hidden = !hasTotals;
        if (!hasTotals) {
            elements.totals.querySelectorAll("dd").forEach((value) => {
                value.textContent = "";
            });
        }
    }
    for (const [row, value, present] of [
        [elements.creditsRow, elements.credits, view.credits !== undefined],
        [elements.totalWinRow, elements.totalWin, view.totalWin !== undefined],
        [elements.roundWinRow, elements.roundWin, view.roundWin !== undefined],
        [elements.payoutMultiplierRow, elements.payoutMultiplier, view.payoutMultiplier !== undefined],
    ] as const) {
        if (row !== undefined) {
            row.hidden = !present;
            if (!present && value !== undefined) {
                value.textContent = "";
            }
        }
    }
    renderReelsGrid(elements.gridContainer, view.reelsSymbols, view.artworkUrlForSymbol, view.visibleRowCoverage);
    applyPersistentHighlights(elements.gridContainer, view.highlights);
    if (elements.symbolLegend !== undefined && elements.symbolLegendItems !== undefined) {
        renderSymbolLegend(elements.symbolLegend, elements.symbolLegendItems, view.reelsSymbols, view.paytable, view.artworkUrlForSymbol);
    }
    renderWinsSection(elements.winsSection, view.highlights.length > 0);
    renderWinHighlightsList(elements.winsList, elements.gridContainer, view.highlights);
    renderFeatureCounters(elements.features, view.featureCounters ?? []);
    renderBetInfo(elements.betInfo, view.availableBets ?? [], view.currentBet, view.onSelectBet ?? (() => undefined));
    renderModeInfo(
        elements.modeInfo,
        view.availableModeIds ?? [],
        view.currentModeId,
        view.onSelectMode ?? (() => undefined),
    );
    renderLineDefinitionsList(elements.linesList, elements.gridContainer, view.lines ?? []);
    renderPaytable(elements.paytableHead, elements.paytableBody, view.paytable);
    if (elements.linesDetails !== undefined) {
        elements.linesDetails.hidden = (view.lines?.length ?? 0) === 0;
    }
    if (elements.paytableDetails !== undefined) {
        elements.paytableDetails.hidden = view.paytable === undefined || view.paytable.rows.length === 0;
    }
}

// A short, readable message plus the raw technical detail (an Error's message/stack, or a response
// body) behind a collapsed <details> -- never shown expanded by default, so a player sees "couldn't
// connect, try again" instead of a stack trace, while the detail is still one click away for whoever's
// debugging it.
export function renderConnectionError(
    elements: {container: HTMLElement; message: HTMLElement; detail: HTMLElement; retryButton: HTMLButtonElement},
    readableMessage: string,
    technicalDetail: string,
    onRetry: () => void,
): void {
    elements.container.hidden = false;
    elements.message.textContent = readableMessage;
    elements.detail.textContent = technicalDetail;
    elements.retryButton.onclick = onRetry;
}

export function clearConnectionError(container: HTMLElement): void {
    container.hidden = true;
}
