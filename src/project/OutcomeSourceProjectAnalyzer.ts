import {StakeEngineOutcomeSourceReader} from "../stakeengine/standalone/StakeEngineOutcomeSourceReader.js";
import type {StakeEngineOutcomeSourceReading} from "../stakeengine/standalone/StakeEngineOutcomeSourceReading.js";
import {isStakeEngineOutcomeSourceStreamingReading} from "../stakeengine/standalone/StakeEngineOutcomeSourceStreamingReading.js";
import {StakeEngineStandaloneAnalyzer} from "../stakeengine/standalone/StakeEngineStandaloneAnalyzer.js";
import type {StakeEngineStandaloneAnalysis} from "../stakeengine/standalone/StakeEngineStandaloneAnalysis.js";
import {describeStakeEngineOutcomeSource} from "../stakeengine/standalone/describeStakeEngineOutcomeSource.js";
import {readRecognizedStakeEngineManifest} from "../stakeengine/internal/readRecognizedStakeEngineInfo.js";
import {isOutcomeLibraryGeneratorDiagnostics} from "../stakeengine/StakeEngineExportValidator.js";
import {OutcomeLibraryFolderReader} from "../weightedoutcome/folder/OutcomeLibraryFolderReader.js";
import type {OutcomeLibraryFolderReading} from "../weightedoutcome/folder/OutcomeLibraryFolderReading.js";
import {OutcomeLibraryFolderValidator} from "../weightedoutcome/folder/OutcomeLibraryFolderValidator.js";
import type {OutcomeLibraryFolderValidating} from "../weightedoutcome/folder/OutcomeLibraryFolderValidating.js";
import {describeOutcomeLibraryFolderSource} from "../weightedoutcome/folder/describeOutcomeLibraryFolderSource.js";
import type {OutcomeSourceProjectAnalyzing} from "./OutcomeSourceProjectAnalyzing.js";
import type {OutcomeSourceProjectReport} from "./OutcomeSourceProjectReport.js";
import type {ValidationIssue} from "../validation/ValidationIssue.js";
import type {PokieProject} from "./PokieProject.js";
import {describeRtpSanityWarning} from "../reporting/describeRtpSanityWarning.js";

function outcomeSourceWarnings(modes: readonly {
    readonly modeName: string;
    readonly analysis: {readonly rtp: number};
    readonly generator?: {readonly sourceFeatures?: readonly string[]};
}[]): string[] {
    return modes.flatMap((mode) => {
        const sanity = describeRtpSanityWarning(mode.analysis.rtp);
        const warnings = sanity === undefined ? [] : [`mode "${mode.modeName}": ${sanity}`];
        if ((mode.generator?.sourceFeatures?.length ?? 0) > 0) {
            warnings.push(
                `mode "${mode.modeName}": the source declares later-settling feature(s) ${mode.generator!.sourceFeatures!.join(", ")}; ` +
                    "these outcome weights cover one paid entry spin only. Whole-round RTP (including feature payouts) is not established by this source.",
            );
        }
        return warnings;
    });
}

// Dispatches a resolved "outcomeLibrary"/"stakeAdapter" PokieProject to its own canonical outcome-source
// reader -- never loadPokieGame, never a re-derived/regenerated game-model calculation (see
// CanonicalOutcomeSourceDescriptor's own doc comment). A native bundle's exact per-mode analysis is read
// straight off its own index.json (embedded there at build time -- see
// OutcomeLibraryFolderIndexModeEntry.analysis), never recomputed and never requiring a full outcomes-file
// read, which is what keeps this analyzer honoring OutcomeLibraryFolderReading's own documented streaming
// behavior even against a very large bundle. A Stake Engine outcome directory carries no such precomputed
// analysis, so StakeEngineOutcomeSourceReader analyzes each mode's CSV/books one line at a time when its
// streaming capability is available; the descriptor still says "streaming: false" because that path cannot
// random-access one outcome without scanning. Either source's own malformed/invalid content surfaces as this
// report's own `issues` (see OutcomeLibraryFolderValidating/StakeEngineOutcomeSourceReading -- neither ever
// throws for a structurally malformed input), never a raw package-runtime error.
//
// WeightedOutcomeLibraryAnalysis and StakeEngineStandaloneModeAnalysis deliberately share the same core field
// names (rtp/hitFrequency/zeroWinFrequency/variance/standardDeviation/...) -- see each type's own doc comment
// -- so a caller (ReportCommand's own rendering) can treat OutcomeSourceProjectReport.modes[].analysis
// uniformly regardless of which reader family produced it, without a per-kind branch of its own.
export class OutcomeSourceProjectAnalyzer implements OutcomeSourceProjectAnalyzing {
    private readonly outcomeLibraryValidator: OutcomeLibraryFolderValidating;
    private readonly outcomeLibraryReader: OutcomeLibraryFolderReading;
    private readonly stakeEngineReader: StakeEngineOutcomeSourceReading;
    private readonly stakeEngineAnalyzer: StakeEngineStandaloneAnalyzer;

    constructor(
        outcomeLibraryValidator: OutcomeLibraryFolderValidating = new OutcomeLibraryFolderValidator(),
        outcomeLibraryReader: OutcomeLibraryFolderReading = new OutcomeLibraryFolderReader(),
        stakeEngineReader: StakeEngineOutcomeSourceReading = new StakeEngineOutcomeSourceReader(),
        stakeEngineAnalyzer: StakeEngineStandaloneAnalyzer = new StakeEngineStandaloneAnalyzer(),
    ) {
        this.outcomeLibraryValidator = outcomeLibraryValidator;
        this.outcomeLibraryReader = outcomeLibraryReader;
        this.stakeEngineReader = stakeEngineReader;
        this.stakeEngineAnalyzer = stakeEngineAnalyzer;
    }

    public analyze(project: PokieProject): Promise<OutcomeSourceProjectReport> {
        if (project.type === "outcomeLibrary") {
            return this.analyzeOutcomeLibrary(project.rootPath);
        }
        if (project.type === "stakeAdapter") {
            return this.analyzeStakeEngine(project.rootPath);
        }
        return Promise.reject(
            new Error(
                `"${project.rootPath}" is a "${project.type}" project -- outcome-source analysis only supports ` +
                    '"outcomeLibrary"/"stakeAdapter" projects.',
            ),
        );
    }

    private async analyzeOutcomeLibrary(libraryDir: string): Promise<OutcomeSourceProjectReport> {
        const descriptor = describeOutcomeLibraryFolderSource();
        const issues = await this.outcomeLibraryValidator.validate(libraryDir);
        if (issues.some((issue) => issue.severity === "error")) {
            return {rootPath: libraryDir, descriptor, issues, modes: []};
        }

        const manifest = await this.outcomeLibraryReader.readIndex(libraryDir);
        const modes = manifest.modes.map((mode) => ({
            modeName: mode.modeName,
            analysis: mode.analysis,
            ...(mode.generator === undefined ? {} : {generator: mode.generator}),
        }));
        const warnings = outcomeSourceWarnings(modes);
        return {
            rootPath: libraryDir,
            descriptor,
            issues,
            modes,
            ...(warnings.length === 0 ? {} : {warnings}),
        };
    }

    private async analyzeStakeEngine(stakeDir: string): Promise<OutcomeSourceProjectReport> {
        const descriptor = describeStakeEngineOutcomeSource();
        let issues: readonly ValidationIssue[];
        let analysis: StakeEngineStandaloneAnalysis;
        if (isStakeEngineOutcomeSourceStreamingReading(this.stakeEngineReader)) {
            // Default reader path: validate + reduce one book line at a time. This is the only difference
            // from the legacy readFromDirectory + analyzer pair below; the emitted analysis/report shape is
            // identical, and injected readers that only implement readFromDirectory keep working unchanged.
            const result = await this.stakeEngineReader.analyzeFromDirectory(stakeDir);
            issues = result.issues;
            if (result.analysis === undefined) {
                return {rootPath: stakeDir, descriptor, issues, modes: []};
            }
            analysis = result.analysis;
        } else {
            const result = await this.stakeEngineReader.readFromDirectory(stakeDir);
            issues = result.issues;
            if (result.issues.some((issue) => issue.severity === "error")) {
                return {rootPath: stakeDir, descriptor, issues, modes: []};
            }
            analysis = this.stakeEngineAnalyzer.analyze(result);
        }

        // A POKIE-produced Stake directory keeps exact/sampled coverage, source feature scope and library
        // provenance in pokie-info.json. The standalone reader deliberately ignores that file for its
        // external-format contract; the project report can still use it as additive provenance.
        const manifest = readRecognizedStakeEngineManifest(stakeDir);
        const generatorByMode = new Map(manifest?.modes.map((mode) => [mode.name, mode.generator]) ?? []);
        const modes = analysis.modes.map((mode) => {
            const generator = generatorByMode.get(mode.modeName);
            return {
                modeName: mode.modeName,
                analysis: mode,
                ...(generator !== undefined && isOutcomeLibraryGeneratorDiagnostics(generator) ? {generator} : {}),
            };
        });
        const warnings = outcomeSourceWarnings(modes);
        return {
            rootPath: stakeDir,
            descriptor,
            issues,
            modes,
            ...(warnings.length === 0 ? {} : {warnings}),
        };
    }
}
