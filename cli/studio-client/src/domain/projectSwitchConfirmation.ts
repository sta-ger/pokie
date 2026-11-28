import {describeJobOperation} from "./jobLabels";

/**
 * The one human sentence shown when another project is opened while Studio-owned work is still
 * running. Raw operation ids (for example "artifact-build") belong in job metadata, never in a
 * producer-facing confirmation.
 */
export function describeProjectSwitchConflict(operations: readonly string[]): string {
    const labels = operations.map(describeJobOperation).join(", ") || "active Studio work";
    return `Studio is still running: ${labels}. Opening another project stops that work. Open the other project anyway?`;
}
