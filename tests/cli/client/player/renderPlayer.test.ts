/** @jest-environment jsdom */
import {createPlayerRoundElements, renderPlayerRound} from "../../../../cli/client/player/renderPlayer.js";

describe("canonical player presentation", () => {
    it("outlines winning cells and labels every symbol on screen", () => {
        const root = document.createElement("div");
        document.body.appendChild(root);
        const elements = createPlayerRoundElements(root);
        renderPlayerRound(elements, {
            reelsSymbols: [["A", "K"], ["A", "Q"]],
            highlights: [{
                id: "line-0",
                kind: "line",
                label: "Line 1 · A × 2",
                winAmount: 5,
                positions: [[0, 0], [1, 0]],
            }],
            paytable: {multipliers: [2], rows: [{symbolId: "A", amounts: [5]}]},
        });

        expect(root.querySelector('[data-cell="0:0"]')?.getAttribute("data-winning")).toBe("true");
        expect(root.querySelector('[data-cell="0:1"]')?.getAttribute("data-winning")).toBe("true");
        expect(root.querySelector('[data-cell="1:1"]')?.getAttribute("data-winning")).toBeNull();
        expect(root.querySelector('[data-symbol="A"]')?.textContent).toContain("2 symbols → ×5");
        expect(root.querySelector(".player-wins")?.textContent).toContain("Winning cells are outlined");
    });

    it("shows a paid-round total beside a screen-scoped feature win", () => {
        const root = document.createElement("div");
        document.body.appendChild(root);
        const elements = createPlayerRoundElements(root);
        renderPlayerRound(elements, {
            reelsSymbols: [["A", "K"]],
            highlights: [],
            totalWin: 0,
            totalWinLabel: "Win on this screen",
            roundWin: 8,
            formatTotalWin: (value) => value.toFixed(2),
        });

        expect(elements.roundWinRow?.hidden).toBe(false);
        expect(elements.roundWinRow?.querySelector("dt")?.textContent).toBe("Paid-round win");
        expect(elements.roundWinRow?.querySelector("dd")?.textContent).toBe("8.00");

        renderPlayerRound(elements, {
            reelsSymbols: [["A", "K"]],
            highlights: [],
            totalWin: 0,
            totalWinLabel: "Win",
        });
        expect(elements.roundWinRow?.hidden).toBe(true);
    });

    it("formats wallet credits without leaking floating-point tails", () => {
        const root = document.createElement("div");
        document.body.appendChild(root);
        const elements = createPlayerRoundElements(root);
        renderPlayerRound(elements, {
            reelsSymbols: [["A", "K"]],
            highlights: [],
            credits: 991.0612000000001,
            formatCredits: (value) => value.toFixed(2),
        });
        expect(root.querySelector(".player-round-total:nth-child(1) dd")?.textContent).toBe("991.06");
    });

    it("creates the paid-round win row only when a whole-round value exists", () => {
        const root = document.createElement("div");
        document.body.appendChild(root);
        const elements = createPlayerRoundElements(root);
        renderPlayerRound(elements, {
            reelsSymbols: [["A", "K"]],
            highlights: [],
            totalWin: 0,
            roundWin: 8,
            formatTotalWin: (value) => value.toFixed(2),
        });
        expect(elements.roundWinRow?.parentElement).not.toBeNull();
        renderPlayerRound(elements, {
            reelsSymbols: [["A", "K"]],
            highlights: [],
            totalWin: 0,
        });
        expect(elements.roundWinRow?.parentElement).toBeNull();
        // The ordinary totals keep their stable order when the feature-only row is absent.
        expect(root.querySelector(".player-round-total:nth-child(3) dt")?.textContent).toBe("Payout multiplier");
    });

    it("keeps the legend but hides the wins section when there is no win", () => {
        const root = document.createElement("div");
        document.body.appendChild(root);
        const elements = createPlayerRoundElements(root);
        renderPlayerRound(elements, {
            reelsSymbols: [["A", "K"]],
            highlights: [],
        });
        expect(elements.winsSection.hidden).toBe(true);
        expect(root.querySelector(".player-symbol-legend")?.hasAttribute("hidden")).toBe(false);
        expect(root.querySelector('[data-cell="0:0"]')?.getAttribute("data-winning")).toBeNull();
    });
});
