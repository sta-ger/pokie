// Generates canonical decimal outcome ids (no leading zeroes, non-negative safe integers) in the exact
// code-point order compareIds()/OutcomeLibraryFolderWriter require. A plain 0,1,2,... sequence stops being
// code-point sorted at 10 ("10" < "2"), which forces streaming callers to invent an offset by hand. This
// helper aligns the run at the smallest power of ten with the same decimal width, so numeric and code-point
// order agree without buffering or padding (padding would produce non-canonical ids).
export function *canonicalSequentialOutcomeIds(count: number, startAt?: number): Generator<string> {
    if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error(`canonicalSequentialOutcomeIds requires a non-negative safe integer count; got ${count}.`);
    }
    if (count === 0) return;

    // A run stays inside one decimal width iff count <= 9 * first (for a power-of-ten aligned
    // first). Choose the smallest such power so numeric and code-point order agree.
    let alignedStart = 1;
    while (alignedStart < Math.ceil(count / 9)) alignedStart *= 10;
    const first = startAt ?? alignedStart;
    const last = first + count - 1;
    if (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(last)) {
        throw new Error(`canonicalSequentialOutcomeIds range ${first}..${last} is not representable as non-negative safe integers.`);
    }
    if (String(first).length !== String(last).length) {
        throw new Error(
            `canonicalSequentialOutcomeIds startAt ${first} through ${last} does not stay inside one decimal width; ` +
                "ids would not be code-point sorted.",
        );
    }
    if (String(first).startsWith("0")) {
        throw new Error(`canonicalSequentialOutcomeIds startAt ${first} is not a canonical decimal id.`);
    }

    for (let index = 0; index < count; index++) yield String(first + index);
}
