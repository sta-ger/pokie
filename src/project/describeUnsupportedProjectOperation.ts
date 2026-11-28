import {OPERATION_REQUIRED_CAPABILITY, type PokieOperation} from "./PokieOperation.js";
import {PROJECT_TYPE_CAPABILITIES} from "./ProjectCapabilities.js";
import type {PokieProject} from "./PokieProject.js";
import {describeProjectType} from "./ProjectPresentation.js";
import type {ProjectType} from "./ProjectType.js";
import type {UnsupportedProjectOperationDiagnostic} from "./UnsupportedProjectOperationDiagnostic.js";
import {describeWasmRecovery, describeWasmUnsupportedOperation} from "./WasmProductContract.js";

const ALL_PROJECT_TYPES = Object.keys(PROJECT_TYPE_CAPABILITIES) as ProjectType[];

const OPERATION_NAMES: Readonly<Record<string, string>> = {
    build: "build a POKIE game package",
    sim: "simulate game rounds",
    replay: "replay a game round",
    play: "play a game round",
    validate: "validate the game",
    edit: "edit the Game Blueprint",
    inspect: "inspect the game package",
    serve: "run a local game server",
    dev: "run the local development server",
    client: "open the game client",
    studio: "open POKIE Studio",
    "outcomeLibrary.generate": "generate an Outcome Library",
    "outcomeLibrary.build": "build an Outcome Library",
    "outcomeLibrary.validate": "validate an Outcome Library",
    "stakeEngine.export": "export for Stake Engine",
    "stakeEngine.import": "import a Stake Engine export",
    "stakeEngine.analyze": "analyze a Stake Engine export",
    "stakeEngine.diff": "compare Stake Engine exports",
    "par.import": "import a PAR workbook",
    "par.export": "export a PAR workbook",
    "wasm.export": "build a WASM component",
    "wasm.inspect": "inspect WASM component metadata",
    "wasm.packagingPreflight": "check a package for WASM packaging",
    "outcomeSource.inspect": "inspect outcome data",
    "outcomeSource.analyze": "analyze outcome data",
    "outcomeSource.sample": "sample an outcome",
    "outcomeSource.serve": "serve pre-generated outcomes",
    "outcomeSource.replay": "replay a pre-generated outcome",
    "outcomeSource.simulate": "simulate pre-generated outcomes",
    "outcomeSource.diff": "compare outcome sources",
    "certification.build": "build certification evidence",
    "certification.verify": "verify certification evidence",
    "deployment.targets": "list deployment targets",
    "certification.validate": "validate certification source data",
    "fairness.configure": "configure a Provably Fair round",
    "fairness.generate": "generate a Provably Fair proof",
    "fairness.verify": "verify a Provably Fair proof",
};

// Checks whether `project` can perform `operation` and, if not, explains why — the single place this
// question gets answered, so a command or Studio service reports the same missing-capability/alternatives
// pair a user would get anywhere else in POKIE, rather than each call site inventing its own "unsupported"
// message. Returns undefined when the operation is supported, or when `operation` isn't one
// OPERATION_REQUIRED_CAPABILITY recognizes at all (nothing to check it against).
export function describeUnsupportedProjectOperation(
    project: PokieProject,
    operation: PokieOperation,
): UnsupportedProjectOperationDiagnostic | undefined {
    const requirement = OPERATION_REQUIRED_CAPABILITY[operation];
    let requiredCapabilities: readonly string[] = [];
    if (requirement !== undefined) {
        requiredCapabilities = Array.isArray(requirement) ? requirement : [requirement];
    }
    if (requiredCapabilities.length === 0 || requiredCapabilities.some((capability) => project.capabilities.includes(capability))) {
        return undefined;
    }
    const requiredCapability = requiredCapabilities[0];

    const alternatives = ALL_PROJECT_TYPES.filter(
        (type) => type !== project.type && PROJECT_TYPE_CAPABILITIES[type].includes(requiredCapability),
    );

    const action = OPERATION_NAMES[operation] ?? "perform this action";
    if (project.type === "wasm") {
        return {
            detectedType: project.type,
            operation,
            missingCapability: requiredCapability,
            alternatives,
            recovery: describeWasmRecovery(),
            message: describeWasmUnsupportedOperation(action),
        };
    }
    if (project.type === "stakeAdapter" && !project.capabilities.includes("stakeAdapter.exchange")) {
        const recovery = "Inspect or analyze these native weights, or save the reviewed candidate to a new destination. Reconstructing/exporting a number-weighted library requires the original compatible POKIE export.";
        return {detectedType: project.type, operation, missingCapability: requiredCapability, alternatives, recovery, message: `This native Stake candidate cannot ${action}. ${recovery}`};
    }
    let recovery: string;
    if (operation === "edit") {
        recovery = " Game designs are edited as Blueprint files; a built package is read-only. Edit or rebuild from its source Blueprint.";
    } else if (alternatives.length > 0) {
        recovery = ` You can ${action} with ${alternatives.map(describeProjectType).join(" or ")}.`;
    } else {
        recovery = ` POKIE cannot ${action} for any project yet.`;
    }
    const inspectRecovery = ' Run "pokie inspect <path>" to see available next actions.';

    return {
        detectedType: project.type,
        operation,
        missingCapability: requiredCapability,
        alternatives,
        recovery: `${recovery.trimStart()}${inspectRecovery}`,
        message: `This ${describeProjectType(project.type)} cannot ${action}.${recovery}${inspectRecovery}`,
    };
}
