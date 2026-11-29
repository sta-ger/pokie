import type {GameBlueprint} from "./GameBlueprint.js";
import {resolveReelStripGeneration} from "./resolveReelStripGeneration.js";
import {writeReelStrips} from "./writeReelStrips.js";

/**
 * Resolve an authored Blueprint's effective literal reels once, before a Node-hosted game surface
 * captures them. Generated per-reel strips and uniform symbol weights are deterministic model inputs,
 * not per-round entropy; this is the same materialization the generated package and all build outputs use.
 *
 * Deliberately Node-facing: writeReelStrips derives its stable reel seeds through computeGameBlueprintHash
 * (node:crypto). Browser/portable entries must keep receiving an already-materialized Blueprint and must
 * not import this module.
 */
export function materializeAuthoredBlueprint(blueprint: GameBlueprint): GameBlueprint {
    if (blueprint.reelStrips !== undefined || blueprint.reelSequences !== undefined) return blueprint;
    const resolution = resolveReelStripGeneration(blueprint);
    if (!resolution.success) {
        const detail = resolution.reels
            .filter((reel) => !reel.success)
            .map((reel) => `reel ${reel.reelIndex}: ${(reel.diagnostics[reel.diagnostics.length - 1]?.violations ?? []).map((violation) => `${violation.constraintId}: ${violation.message}`).join(", ")}`)
            .join("; ");
        throw new Error(`Authored generated reels cannot be resolved for a game session${detail === "" ? "." : `: ${detail}`}`);
    }
    return writeReelStrips(blueprint, resolution.reelStripGeneration);
}
