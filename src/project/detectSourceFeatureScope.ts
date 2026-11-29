import fs from "fs";
import path from "path";
import type {PokieGame} from "../gamepackage/PokieGame.js";

/**
 * Read a loaded tsPackage's feature scope without trusting a Blueprint file that may not exist.
 * The public session is the authoritative capability probe; an opaque package that cannot create one gets a
 * conservative entry-module scan so a free-games package still produces the Stake paid-spin-only warning.
 */
export function detectSourceFeatureScope(game: PokieGame, rootPath: string): readonly string[] | undefined {
    try {
        const session = game.createSession?.({seed: "stake-feature-scope"});
        if (session !== undefined) {
            const freeGamesCapability = ["getMaxFreeGames", "getFreeGamesSum", "getWonFreeGamesNumber"].some(
                (name) => typeof (session as unknown as Record<string, unknown>)[name] === "function",
            );
            return freeGamesCapability ? ["freeGames"] : undefined;
        }
    } catch {
        // Fall through to the declared entry-module scan below.
    }
    try {
        const packageJson = JSON.parse(fs.readFileSync(path.join(rootPath, "package.json"), "utf-8")) as {pokie?: {entry?: unknown}};
        const entry = packageJson.pokie?.entry;
        if (typeof entry !== "string" || entry.length === 0) return undefined;
        const entryPath = path.resolve(rootPath, entry);
        const relative = path.relative(path.resolve(rootPath), entryPath);
        if (relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
        const text = fs.readFileSync(entryPath, "utf-8");
        return (/freeGames|VideoSlotWithFreeGames|setFreeGamesForScatters|getFreeGamesForScatters/i).test(text)
            ? ["freeGames"]
            : undefined;
    } catch {
        return undefined;
    }
}
