export type PlaySessionRequestInput = {seed?: unknown; modeName?: unknown; startingCredits?: unknown};

export type ValidatedPlaySessionRequest = {seed?: string | number; modeName?: string; startingCredits?: number};

// The one place a POST /api/project/play/session body is turned into a trusted request — throws a
// plain, client-safe Error (StudioServer catches this and maps it to 400) for anything malformed. `seed`
// is the game's own session seed. `modeName` is only meaningful for a resolved "outcomeLibrary" project
// (see StudioPlayService.newOutcomeSourceSession's own doc comment) -- undefined here means "no explicit
// choice", resolved to the manifest's own first mode by resolveOutcomeLibraryModeName, same as before
// this field existed; harmlessly ignored for an ordinary "tsPackage"/"blueprint" session.
// `startingCredits` is a preview-only testing affordance, not a real-money wallet: it lets a producer
// start a fresh Play session with enough credits to search for a rare feature. Omitted, the game's own
// starting balance is used.
export function validatePlaySessionRequest(input: PlaySessionRequestInput): ValidatedPlaySessionRequest {
    const {seed, modeName, startingCredits} = input;
    if (seed !== undefined && typeof seed !== "string" && typeof seed !== "number") {
        throw new Error('"seed" must be a string or number when given.');
    }
    if (typeof seed === "string" && seed.trim().length === 0) {
        throw new Error('"seed" must be a non-empty string when given. Omit it for an unseeded best-effort Play session.');
    }
    if (modeName !== undefined && (typeof modeName !== "string" || modeName.trim().length === 0)) {
        throw new Error('"modeName" must be a non-empty string when given.');
    }
    if (startingCredits !== undefined && (typeof startingCredits !== "number" || !Number.isFinite(startingCredits) || startingCredits < 0 || startingCredits > 1_000_000_000)) {
        throw new Error('"startingCredits" must be a finite number between 0 and 1,000,000,000 when given.');
    }
    return {
        seed: seed as string | number | undefined,
        modeName: modeName as string | undefined,
        startingCredits: startingCredits as number | undefined,
    };
}
