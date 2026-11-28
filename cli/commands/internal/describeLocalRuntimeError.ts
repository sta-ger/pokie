// Keeps the three local-runtime commands' actionable startup/load diagnostics in one place. These
// commands deliberately expose the same local HTTP workflow, so their recovery guidance must not
// drift as their individual server wiring evolves.
import {ProjectTargetMalformedError, ProjectTargetUnsupportedError} from "@fromstan/pokie";
import {RuntimePreparationError} from "../../runtime/RuntimePreparationError.js";

export function describeLocalServerStartError(
    error: unknown,
    listenerName: string,
    portOption: "--port" | "--client-port",
): Error {
    const candidate = error as NodeJS.ErrnoException & {address?: unknown; port?: unknown};
    if (candidate?.code === "EADDRINUSE") {
        const host = typeof candidate.address === "string" ? candidate.address : "the configured host";
        const port = typeof candidate.port === "number" ? candidate.port : "the configured port";
        return new Error(
            `${listenerName} could not listen on ${host}:${port} because that address is already in use. ` +
                `Stop the process using it, or retry with ${portOption} <number> (or ${portOption} 0 for an available port).`,
        );
    }

    return new Error(
        `${listenerName} could not start its local listener. Check the configured host and port, then retry with ` +
            `${portOption} <number> (or ${portOption} 0 for an available port).`,
    );
}

export function describeRuntimePackageLoadError(packageRoot: string, error: unknown): Error {
    if (error instanceof ProjectTargetMalformedError && error.targetType === "parWorkbook") {
        return RuntimePreparationError.parWorkbookRecognition(packageRoot, error);
    }
    // A .wasm path has its own resolver and portable-runtime boundary. In
    // particular, a missing, malformed, or incompatible sidecar is not a
    // package.json problem, and runtime preparation must not erase its exact
    // repair action while trying to load a game. Only a legacy sidecar-only
    // component is inspection-only; a canonical one is resolved separately.
    if (
        (error instanceof ProjectTargetMalformedError || error instanceof ProjectTargetUnsupportedError) &&
        error.targetType === "wasm"
    ) return error;
    // A recognized-but-unsupported target (for example raw weighted-outcome JSON) already explains
    // exactly what it is and how to convert it; wrapping that in generic package advice hides the fix.
    if (error instanceof ProjectTargetUnsupportedError) return error;
    // Planner/materialization errors already name the attempted runtime path
    // and exact failed stage. Replacing them with package-validation advice is
    // actively misleading for a valid Blueprint or PAR workbook.
    if (error instanceof Error && (
        error.name === "UnsupportedProjectOperationError" ||
        error.name === "BlueprintPreparationError" ||
        error.name === "RuntimePreparationError" ||
        error.message.startsWith("Cannot prepare a runnable runtime") ||
        error.message.includes("Project preparation was cancelled")
    )) return error;
    return new Error(
        `Could not load a POKIE game package from ${JSON.stringify(packageRoot)}. ` +
            `Run \`pokie validate ${JSON.stringify(packageRoot)}\` to diagnose the package, then retry.`,
    );
}
