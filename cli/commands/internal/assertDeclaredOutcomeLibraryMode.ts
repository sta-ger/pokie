import fs from "fs";
import path from "path";

async function readDeclaredOutcomeLibraryModes(libraryDir: string): Promise<string[]> {
    const indexPath = path.join(libraryDir, "index.json");
    let parsed: unknown;
    try {
        parsed = JSON.parse(await fs.promises.readFile(indexPath, "utf-8"));
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
            `Could not read the Outcome Library index at "${indexPath}": ${detail} ` +
                `Run \`pokie validate ${JSON.stringify(libraryDir)}\` to diagnose the bundle, then retry.`,
        );
    }
    const declared = (parsed as {modes?: unknown})?.modes;
    return Array.isArray(declared)
        ? declared
            .map((entry) => (typeof entry === "object" && entry !== null ? (entry as {modeName?: unknown}).modeName : undefined))
            .filter((name): name is string => typeof name === "string" && name.length > 0)
        : [];
}

function formatAvailableModes(modes: readonly string[]): string {
    return modes.length === 0
        ? "The index declares no usable modes."
        : `Available modes: ${modes.map((name) => JSON.stringify(name)).join(", ")}.`;
}

/**
 * Turn a wrong `--mode` value into the bundle's own mode list instead of the raw ENOENT from
 * `index_<mode>.json`. A native Outcome Library is a folder whose index.json declares every mode;
 * sim/replay/sample/serve all require one of those names.
 */
export async function assertDeclaredOutcomeLibraryMode(libraryDir: string, modeName: string): Promise<void> {
    const modes = await readDeclaredOutcomeLibraryModes(libraryDir);
    if (modes.includes(modeName)) return;
    throw new Error(
        `Mode "${modeName}" is not declared by the Outcome Library at "${libraryDir}". ${formatAvailableModes(modes)} ` +
            "Choose one of them with --mode <modeName>.",
    );
}

/**
 * Resolve an omitted --mode when the bundle declares exactly one mode. A single-mode native library
 * has no ambiguity to protect against, so making the user repeat its only mode is unnecessary
 * friction; multi-mode bundles still fail with the explicit list instead of guessing.
 */
export async function resolveDeclaredOutcomeLibraryMode(libraryDir: string, modeName?: string): Promise<string> {
    const modes = await readDeclaredOutcomeLibraryModes(libraryDir);
    if (modeName !== undefined) {
        if (modes.includes(modeName)) return modeName;
        throw new Error(
            `Mode "${modeName}" is not declared by the Outcome Library at "${libraryDir}". ${formatAvailableModes(modes)} ` +
                "Choose one of them with --mode <modeName>.",
        );
    }
    if (modes.length === 1) return modes[0];
    if (modes.length === 0) {
        throw new Error(`The Outcome Library at "${libraryDir}" declares no usable modes. Validate the bundle, then retry with --mode <modeName>.`);
    }
    throw new Error(
        `--mode is required because the Outcome Library at "${libraryDir}" declares more than one mode. ${formatAvailableModes(modes)} ` +
            "Choose one with --mode <modeName>.",
    );
}
