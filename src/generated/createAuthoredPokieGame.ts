import {GameBlueprintValidator} from "./GameBlueprintValidator.js";
import type {GameBlueprint} from "./GameBlueprint.js";
import {createAuthoredSession} from "./createAuthoredSession.js";
import {computeGameBlueprintHash} from "./computeGameBlueprintHash.js";
import type {PokieGame} from "../gamepackage/PokieGame.js";
import {SeededRandomNumberGenerator} from "../session/videoslot/combinations/SeededRandomNumberGenerator.js";
import {SharedSlotMathPool} from "../wasm/math/internal/SharedSlotMathPool.js";
import {resolveSharedSlotMathModel} from "./resolveSharedSlotMathModel.js";
import {materializeAuthoredBlueprint} from "./materializeAuthoredBlueprint.js";

/**
 * Executable, data-backed game surface for an authored GameBlueprint -- the unrestricted counterpart to
 * createTunableBlueprintGame() (that helper deliberately narrows the model to the subset the paytable
 * tuner can search). Used by Studio's draft math preview and by local math analysis, where the caller
 * needs the real authored runtime (free games, bet modes, etc.) rather than a tuning-only projection.
 *
 * The returned game owns one shared math pool; release() disposes it after every session using this
 * game has been destroyed. The blueprint is captured when the game is created: mutate authored
 * content by constructing a new game, not by editing the object behind a live game. Exact enumeration
 * is feature-detected by the authored runtime itself: a stateful mechanic that cannot enumerate forced
 * reel stops will throw from createExactEnumerationSession(), which callers must treat as "exact
 * analysis unavailable", not as a reason to fall back to a sampled estimate silently.
 */
export function createAuthoredPokieGame(blueprint: GameBlueprint): PokieGame {
    const errors = new GameBlueprintValidator().validate(blueprint).filter((issue) => issue.severity === "error");
    if (errors.length) throw new Error(errors.map((issue) => issue.message).join("; "));
    // Node-hosted authored surfaces materialize generated/symbol-weighted reels once. Do not put this
    // import in the portable/browser chain: it derives stable reel seeds with node:crypto.
    blueprint = materializeAuthoredBlueprint(blueprint);

    const sharedMathPool = new SharedSlotMathPool();
    // The blueprint is immutable for this game surface. Resolving/validating its shared-math image
    // once and passing the same object to every session lets the pool hit its object-identity cache
    // during exact enumeration instead of re-lowering the model thousands of times.
    const sharedMathModel = resolveSharedSlotMathModel(blueprint);
    return {
        release: () => {
            sharedMathPool.dispose();
            return Promise.resolve();
        },
        getInfo: () => blueprint.info,
        getConfigHash: () => computeGameBlueprintHash(blueprint),
        createSession: (context) =>
            createAuthoredSession(blueprint, new SeededRandomNumberGenerator(context?.seed ?? 0), undefined, sharedMathPool, sharedMathModel).session,
        createExactEnumerationSession: (forced) =>
            createAuthoredSession(blueprint, new SeededRandomNumberGenerator(0), forced, sharedMathPool, sharedMathModel, true).session,
    };
}
