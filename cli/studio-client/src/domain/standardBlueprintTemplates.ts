import {PAYLINE_PRESETS} from "./paylinePresets";
import {
    repeatSelectedReelStrips,
    resizePaylinesToReelCount,
    resizeReelStripGenerationToReelCount,
    resizeReelStripsToReelCount,
} from "./blueprintFormOps";

/**
 * The standard shapes a producer expects before tuning anything. They deliberately reuse the
 * current draft's symbols, paytable and shared symbol weights: this is a structural starting point,
 * not a claim that the math is balanced. The launcher only offers these before the draft is edited,
 * so replacing a payline table cannot silently discard authored work.
 */
export type StandardTemplateId = "lines-5x3-20" | "ways-6x5" | "clusters-6x5";

export function standardTemplateDimensions(id: StandardTemplateId): {reels: number; rows: number} {
    if (id === "ways-6x5" || id === "clusters-6x5") return {reels: 6, rows: 5};
    return {reels: 5, rows: 3};
}

export function applyStandardBlueprintTemplate(blueprint: Record<string, unknown>, id: StandardTemplateId): void {
    const {reels, rows} = standardTemplateDimensions(id);
    const hadLiteralStrips = Array.isArray(blueprint.reelStrips);
    blueprint.reels = reels;
    blueprint.rows = rows;
    resizeReelStripsToReelCount(blueprint);
    resizeReelStripGenerationToReelCount(blueprint);

    if (hadLiteralStrips) {
        // resizeReelStripsToReelCount pads a wider layout with empty strips, which the validator
        // correctly rejects. A structural template should start valid: copy the last authored strip
        // into each new reel, then repeat every reel to at least 10 stops so a 6×5 board has more than
        // one possible window per reel.
        const strips = blueprint.reelStrips as string[][];
        const fallback = strips.find((strip) => strip.length > 0) ?? [];
        blueprint.reelStrips = strips.map((strip) => (strip.length === 0 ? [...fallback] : [...strip]));
        if (id !== "lines-5x3-20") {
            repeatSelectedReelStrips(blueprint, Array.from({length: reels}, (_, index) => index), 10);
        }
    }

    if (id === "lines-5x3-20") {
        const preset = PAYLINE_PRESETS.find((candidate) => candidate.id === "5x3-classic-20");
        blueprint.winModel = {type: "lines"};
        blueprint.paylines = (preset?.lines ?? []).map((line) => [...line]);
        resizePaylinesToReelCount(blueprint);
        return;
    }

    // Ways and clusters do not read the line table. Removing it makes that explicit and prevents a
    // later switch back to Lines from silently restoring a table sized for the old shape.
    Reflect.deleteProperty(blueprint, "paylines");
    blueprint.winModel = id === "ways-6x5"
        ? {type: "ways"}
        : {type: "clusters", minimumClusterSize: 5};
}
