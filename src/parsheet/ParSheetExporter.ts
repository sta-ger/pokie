import {ParSheetImporter} from "./ParSheetImporter.js";
import {computeBlueprintHash} from "./computeBlueprintHash.js";
import {
    parSheetConversionReport,
    parseParSheetConversionReport,
    type ParSheetConversionReport,
} from "./ParSheetConversionReport.js";
import fs from "fs";
import {ReelSequencesSheetMapper} from "./mapping/ReelSequencesSheetMapper.js";
import type {ReelSequencesSheetMapping} from "./mapping/ReelSequencesSheetMapping.js";
import type ExcelJS from "@xlvane/exceljs";
import type {GameBlueprint} from "../generated/GameBlueprint.js";
import type {GameBlueprintValidating} from "../generated/GameBlueprintValidating.js";
import {GameBlueprintValidator} from "../generated/GameBlueprintValidator.js";
import {writeReelStrips} from "../generated/writeReelStrips.js";
import {resolveReelStripGeneration} from "../generated/resolveReelStripGeneration.js";
import {convertSharedWeightsToReelStrips} from "../project/buildGameModelReels.js";
import type {ValidationIssue} from "../validation/ValidationIssue.js";
import {AvailableBetsSheetMapper} from "./mapping/AvailableBetsSheetMapper.js";
import type {AvailableBetsSheetMapping} from "./mapping/AvailableBetsSheetMapping.js";
import {BetModesSheetMapper} from "./mapping/BetModesSheetMapper.js";
import type {BetModesSheetMapping} from "./mapping/BetModesSheetMapping.js";
import {InfoSheetMapper} from "./mapping/InfoSheetMapper.js";
import type {InfoSheetMapping} from "./mapping/InfoSheetMapping.js";
import {MechanicsSheetMapper} from "./mapping/MechanicsSheetMapper.js";
import type {MechanicsSheetMapping} from "./mapping/MechanicsSheetMapping.js";
import {PaylinesSheetMapper} from "./mapping/PaylinesSheetMapper.js";
import type {PaylinesSheetMapping} from "./mapping/PaylinesSheetMapping.js";
import {PaytableSheetMapper} from "./mapping/PaytableSheetMapper.js";
import type {PaytableSheetMapping} from "./mapping/PaytableSheetMapping.js";
import {ProvenanceSheetMapper} from "./mapping/ProvenanceSheetMapper.js";
import type {ProvenanceSheetMapping} from "./mapping/ProvenanceSheetMapping.js";
import {ReelStripsSheetMapper} from "./mapping/ReelStripsSheetMapper.js";
import type {ReelStripsSheetMapping} from "./mapping/ReelStripsSheetMapping.js";
import {SymbolsSheetMapper} from "./mapping/SymbolsSheetMapper.js";
import type {SymbolsSheetMapping} from "./mapping/SymbolsSheetMapping.js";
import {WinModelSheetMapper} from "./mapping/WinModelSheetMapper.js";
import type {WinModelSheetMapping} from "./mapping/WinModelSheetMapping.js";
import type {ParSheetExportOptions, ParSheetExporting} from "./ParSheetExporting.js";
import {buildParSheetMathSheets, computeParSheetMathAnalysis} from "./ParSheetMathAnalysis.js";
import type {SheetGrid} from "./SheetGrid.js";
import {writeFileAtomically} from "./writeFileAtomically.js";

export type ParSheetBlueprintPreparation =
    | {readonly blueprint: GameBlueprint; readonly issues: ValidationIssue[]}
    | {readonly blueprint: undefined; readonly issues: ValidationIssue[]};

// PAR workbooks store literal reel strips. A canonical Blueprint may instead author its reels as
// generated specs, shared weights, or the engine defaults; export freezes that valid source into a
// deterministic literal snapshot without changing the authored Blueprint. This is deliberately a
// shared preflight so direct exporter, registry and CLI callers cannot disagree about what is exportable.
export function prepareBlueprintForParSheetExport(
    blueprint: unknown,
    validator: GameBlueprintValidating = new GameBlueprintValidator(),
): ParSheetBlueprintPreparation {
    const validationIssues = validator.validate(blueprint);
    if (typeof blueprint === "object" && blueprint !== null && "screenGeometry" in blueprint) {
        return {
            blueprint: undefined,
            issues: [
                ...validationIssues,
                {
                    code: "parsheet-screen-geometry-unsupported",
                    severity: "error",
                    message:
                        "PAR workbooks do not support screenGeometry. Build a TypeScript package to preserve coordinate semantics.",
                },
            ],
        };
    }
    const unseededGenerationIssues = findUnseededGenerationIssues(blueprint);
    if (validationIssues.some((issue) => issue.severity === "error") || unseededGenerationIssues.length > 0) {
        return {blueprint: undefined, issues: [...validationIssues, ...unseededGenerationIssues]};
    }

    const authored = blueprint as GameBlueprint;
    if (authored.reelStripGeneration !== undefined) {
        const resolution = resolveReelStripGeneration(authored);
        if (!resolution.success) {
            const failures = resolution.reels.filter((reel) => !reel.success);
            return {
                blueprint: undefined,
                issues: [
                    ...validationIssues,
                    {
                        code: "parsheet-reel-generation-failed",
                        severity: "error",
                        message: `Cannot export "reelStripGeneration": ${failures
                            .map((reel) => `reelStripGeneration[${reel.reelIndex}] could not satisfy its constraints`)
                            .join("; ")}.`,
                        suggestion:
                            "Adjust the named reelStripGeneration entry so it can generate a strip, then export again.",
                    },
                ],
            };
        }
        return {
            blueprint: removeSharedWeights(writeReelStrips(authored, resolution.reelStripGeneration)),
            issues: [
                ...validationIssues,
                materializationIssue(
                    "parsheet-generated-reels-materialized",
                    "Generated reelStripGeneration entries were resolved to literal ReelStrips for the PAR workbook; importing this workbook cannot restore the generated source. Each reel keeps the same symbol multiset (and therefore its probability distribution), but the strip order can differ, so a seeded trace may not match the original Blueprint.",
                ),
            ],
        };
    }

    if (authored.reelSequences !== undefined) return {blueprint: {...authored}, issues: validationIssues};

    if (authored.reelStrips !== undefined) return {
        blueprint: removeSharedWeights({...authored}),
        issues:
                authored.symbolWeights === undefined
                    ? validationIssues
                    : [
                        ...validationIssues,
                        materializationIssue(
                            "parsheet-shared-weights-ignored",
                            "symbolWeights is ignored when literal reelStrips are authored; the workbook retains the literal reels only.",
                        ),
                    ],
    };

    // `symbolWeights` and the omitted engine-default weighting both describe playable canonical
    // Blueprints but have no physical strip. Freeze the same deterministic sample Studio presents.
    const weighted = authored.symbolWeights !== undefined;
    return {
        blueprint: removeSharedWeights({...authored, reelStrips: convertSharedWeightsToReelStrips(authored)}),
        issues: [
            ...validationIssues,
            materializationIssue(
                weighted ? "parsheet-weighted-reels-materialized" : "parsheet-default-reels-materialized",
                weighted
                    ? "symbolWeights were materialized to literal ReelStrips for the PAR workbook; importing this workbook cannot restore the weighted source."
                    : "The default reel source was materialized to literal ReelStrips for the PAR workbook; importing this workbook cannot restore the default source.",
            ),
        ],
    };
}

function materializationIssue(code: string, message: string): ValidationIssue {
    return {
        code,
        severity: "warning",
        message,
        suggestion: "Keep the original Blueprint when the authored reel source must remain editable.",
        details: {losslessEligible: false, boundary: "reel-materialization"},
    };
}

// The Blueprint validator also requires a generated reel's seed. Keep this PAR-specific check in
// the shared preflight as well: a workbook is a literal snapshot, so every public PAR boundary can
// explain the snapshot requirement in its own terms rather than relying on a later generator call.
function findUnseededGenerationIssues(blueprint: unknown): ValidationIssue[] {
    if (
        typeof blueprint !== "object" ||
        blueprint === null ||
        !Array.isArray((blueprint as {reelStripGeneration?: unknown}).reelStripGeneration)
    ) {
        return [];
    }

    return (blueprint as {reelStripGeneration: unknown[]}).reelStripGeneration.flatMap((entry, index) => {
        if (
            typeof entry !== "object" ||
            entry === null ||
            (entry as {type?: unknown}).type !== "generated" ||
            (entry as {seed?: unknown}).seed !== undefined
        ) {
            return [];
        }
        return [
            {
                code: "parsheet-reel-generation-seed-required",
                severity: "error" as const,
                message: `Cannot export "reelStripGeneration[${index}].seed": generated PAR workbook snapshots require an authored integer seed.`,
                suggestion: `Add an integer "seed" to "reelStripGeneration[${index}]" and export again.`,
            },
        ];
    });
}

function removeSharedWeights(blueprint: GameBlueprint): GameBlueprint {
    if (blueprint.symbolWeights === undefined) return blueprint;
    const snapshot = {...blueprint};
    Reflect.deleteProperty(snapshot, "symbolWeights");
    return snapshot;
}

export class ParSheetExporter implements ParSheetExporting {
    private readonly pokieVersion: string;
    private readonly manifestMapper: InfoSheetMapping;
    private readonly symbolsMapper: SymbolsSheetMapping;
    private readonly reelStripsMapper: ReelStripsSheetMapping;
    private readonly paytableMapper: PaytableSheetMapping;
    private readonly paylinesMapper: PaylinesSheetMapping;
    private readonly availableBetsMapper: AvailableBetsSheetMapping;
    private readonly provenanceMapper: ProvenanceSheetMapping;
    private readonly validator: GameBlueprintValidating;
    private readonly now: () => Date;
    private readonly writeWorkbook: (workbook: ExcelJS.Workbook, filePath: string) => Promise<void>;
    private readonly winModelMapper: WinModelSheetMapping;
    private readonly mechanicsMapper: MechanicsSheetMapping;
    private readonly betModesMapper: BetModesSheetMapping;
    private readonly reelSequencesMapper: ReelSequencesSheetMapping;

    constructor(
        pokieVersion: string,
        manifestMapper: InfoSheetMapping = new InfoSheetMapper(),
        symbolsMapper: SymbolsSheetMapping = new SymbolsSheetMapper(),
        reelStripsMapper: ReelStripsSheetMapping = new ReelStripsSheetMapper(),
        paytableMapper: PaytableSheetMapping = new PaytableSheetMapper(),
        paylinesMapper: PaylinesSheetMapping = new PaylinesSheetMapper(),
        availableBetsMapper: AvailableBetsSheetMapping = new AvailableBetsSheetMapper(),
        provenanceMapper: ProvenanceSheetMapping = new ProvenanceSheetMapper(),
        validator: GameBlueprintValidating = new GameBlueprintValidator(),
        now: () => Date = () => new Date(),
        writeWorkbook: (workbook: ExcelJS.Workbook, filePath: string) => Promise<void> = defaultWriteWorkbook,
        // Appended after every pre-existing param (rather than grouped with the other sheet mappers
        // above) so that no existing positional caller of this constructor is broken by their arrival --
        // see the class-level API-evolution rule this codebase follows for public constructors.
        winModelMapper: WinModelSheetMapping = new WinModelSheetMapper(),
        mechanicsMapper: MechanicsSheetMapping = new MechanicsSheetMapper(),
        betModesMapper: BetModesSheetMapping = new BetModesSheetMapper(),
        reelSequencesMapper: ReelSequencesSheetMapping = new ReelSequencesSheetMapper(),
    ) {
        this.pokieVersion = pokieVersion;
        this.manifestMapper = manifestMapper;
        this.symbolsMapper = symbolsMapper;
        this.reelStripsMapper = reelStripsMapper;
        this.paytableMapper = paytableMapper;
        this.paylinesMapper = paylinesMapper;
        this.availableBetsMapper = availableBetsMapper;
        this.provenanceMapper = provenanceMapper;
        this.validator = validator;
        this.now = now;
        this.writeWorkbook = writeWorkbook;
        this.winModelMapper = winModelMapper;
        this.mechanicsMapper = mechanicsMapper;
        this.betModesMapper = betModesMapper;
        this.reelSequencesMapper = reelSequencesMapper;
    }

    // Runs full validation itself — the caller (CLI or any other library consumer) never needs to
    // validate first. Preflights the *entire* export before touching the filesystem at all: if the
    // blueprint fails any check below, this returns without ever constructing a workbook or calling
    // writeWorkbook — no file is created, and an existing file at `filePath` is left completely
    // untouched (writeWorkbook's own default implementation is itself atomic — see
    // writeFileAtomically.ts — so even a write/rename failure past this point can't leave a partial
    // file behind either). There is no "partial" export; either every sheet gets written, or none do.
    public async exportToFile(
        blueprint: unknown,
        filePath: string,
        sourcePath?: string,
        options?: ParSheetExportOptions,
    ): Promise<ValidationIssue[]> {
        assertNotCancelled(options);
        // Mirrors BuildCommand: a blueprint GameBlueprintValidator rejects is never treated as a
        // well-shaped GameBlueprint at all, since fields the mappers below assume exist (symbols,
        // paytable, ...) might not.
        const prepared = prepareBlueprintForParSheetExport(blueprint, this.validator);
        const issues = prepared.issues;
        if (prepared.blueprint === undefined) return issues;
        const typedBlueprint = prepared.blueprint;
        const report = await inspectParSheetConversion(blueprint, sourcePath, options, prepared.issues);
        issues.splice(0, issues.length, ...report.issues);
        // A valid reconstructed model does not erase errors encountered while reading its source.
        // Reject the complete conversion report before allocating or serializing any output.
        if (issues.some((issue) => issue.severity === "error")) return issues;
        const priorLossless = report.losslessEligible;

        const ExcelJS = (await import("@xlvane/exceljs")).default;
        const workbook = new ExcelJS.Workbook();
        addSheet(
            workbook,
            this.manifestMapper.sheetName,
            this.manifestMapper.toRows(typedBlueprint.info, typedBlueprint.reels, typedBlueprint.rows),
        );
        addSheet(
            workbook,
            this.symbolsMapper.sheetName,
            this.symbolsMapper.toRows({
                symbols: typedBlueprint.symbols,
                wilds: typedBlueprint.wilds ?? [],
                scatters: typedBlueprint.scatters ?? [],
            }),
        );
        addSheet(workbook, this.paytableMapper.sheetName, this.paytableMapper.toRows(typedBlueprint.paytable));
        // checkReelSource above guarantees reelStrips is defined whenever we get here.
        if (typedBlueprint.reelSequences !== undefined) {
            addSheet(
                workbook,
                this.reelSequencesMapper.sheetName,
                this.reelSequencesMapper.toRows(typedBlueprint.reelSequences),
            );
        } else {
            addSheet(
                workbook,
                this.reelStripsMapper.sheetName,
                this.reelStripsMapper.toRows(typedBlueprint.reelStrips as string[][]),
            );
            // Reels may differ in length. The mapper pads shorter columns with blank cells so the
            // sheet remains rectangular; without a note those blanks look like missing symbols.
            const reelStripsSheet = workbook.getWorksheet(this.reelStripsMapper.sheetName);
            if (reelStripsSheet !== undefined) {
                reelStripsSheet.getCell(1, 1).note =
                    "Each column is one reel strip. Reels may differ in length; blank cells after a strip's last symbol are padding, not missing data.";
            }
        }
        if (typedBlueprint.paylines) {
            addSheet(workbook, this.paylinesMapper.sheetName, this.paylinesMapper.toRows(typedBlueprint.paylines));
            // Payline values stay 0-based in the workbook (the same shape the importer reads), but a
            // human opening the sheet must not have to guess that row 0 is the top row. Put the note
            // on the header cell and in the Info sheet, without changing the data columns.
            const paylinesSheet = workbook.getWorksheet(this.paylinesMapper.sheetName);
            if (paylinesSheet !== undefined) {
                paylinesSheet.getCell(1, 1).note =
                    "Row numbers are 0-based: 0 = top row. Studio's Game Model and Play screens display them from 1.";
            }
            workbook
                .getWorksheet(this.manifestMapper.sheetName)
                ?.addRow(["Payline row basis", "0 = top row (0-based)"]);
        }
        if (typedBlueprint.availableBets) {
            addSheet(
                workbook,
                this.availableBetsMapper.sheetName,
                this.availableBetsMapper.toRows(typedBlueprint.availableBets),
            );
        }
        if (typedBlueprint.winModel) {
            addSheet(workbook, this.winModelMapper.sheetName, this.winModelMapper.toRows(typedBlueprint.winModel));
        }
        if (typedBlueprint.mechanics && Object.keys(typedBlueprint.mechanics).length) {
            addSheet(
                workbook,
                this.mechanicsMapper.sheetName,
                this.mechanicsMapper.toRows(typedBlueprint.mechanics.freeGames, typedBlueprint.mechanics),
            );
        }
        if (typedBlueprint.betModes) {
            addSheet(workbook, this.betModesMapper.sheetName, this.betModesMapper.toRows(typedBlueprint.betModes));
        }
        if (options !== undefined && (options.includeMath === true || options.mathAnalysis !== undefined)) {
            options.onProgress?.({message: "Computing exact PAR math"});
            assertNotCancelled(options);
            const math =
                options.mathAnalysis ??
                (await computeParSheetMathAnalysis(typedBlueprint, this.pokieVersion, {
                    ...(options.maxMathOutcomes === undefined ? {} : {maxOutcomes: options.maxMathOutcomes}),
                    ...(options.signal === undefined ? {} : {signal: options.signal}),
                    now: this.now,
                }));
            assertNotCancelled(options);
            for (const sheet of buildParSheetMathSheets(math)) addSheet(workbook, sheet.name, sheet.grid);
        }
        addSheet(
            workbook,
            this.provenanceMapper.sheetName,
            this.provenanceMapper.toRows(
                typedBlueprint,
                this.pokieVersion,
                this.now(),
                sourcePath,
                priorLossless,
                report,
            ),
        );

        options?.onProgress?.({message: "Serializing PAR workbook"});
        assertNotCancelled(options);
        await writeFileAtomically(
            filePath,
            (tempPath) =>
                this.writeWorkbook === defaultWriteWorkbook
                    ? workbook.xlsx.writeFile(tempPath)
                    : this.writeWorkbook(workbook, tempPath),
            () => {
                options?.onProgress?.({message: "Committing PAR workbook"});
                assertNotCancelled(options);
            },
            false,
            (publication) => {
                options?.onPublication?.(publication);
                assertNotCancelled(options);
            },
        );
        return issues;
    }
}

const defaultWriteWorkbook = (workbook: ExcelJS.Workbook, filePath: string): Promise<void> =>
    writeFileAtomically(filePath, (tempPath) => workbook.xlsx.writeFile(tempPath), undefined, false);

function assertNotCancelled(options: ParSheetExportOptions | undefined): void {
    if (options?.signal?.aborted) throw new Error("PAR workbook export was cancelled.");
}

function addSheet(workbook: ExcelJS.Workbook, sheetName: string, grid: SheetGrid): void {
    const worksheet = workbook.addWorksheet(sheetName);
    grid.forEach((row) => {
        worksheet.addRow(row as ExcelJS.CellValue[]);
    });
}

/** Shared read-only preview of the same preparation/history consumed by the writer. */
export async function inspectParSheetConversion(
    blueprint: unknown,
    sourcePath?: string,
    options?: ParSheetExportOptions,
    preparedIssues?: readonly ValidationIssue[],
): Promise<ParSheetConversionReport> {
    const issues = [...(preparedIssues ?? prepareBlueprintForParSheetExport(blueprint).issues)];
    const histories: ParSheetConversionReport[] = options?.conversionReport ? [options.conversionReport] : [];
    let eligible = options?.losslessEligible !== false;
    if (sourcePath !== undefined) {
        try {
            if (fs.existsSync(`${sourcePath}.conversion-evidence.json`)) {
                const history = JSON.parse(fs.readFileSync(`${sourcePath}.conversion-evidence.json`, "utf8"));
                histories.push(parseParSheetConversionReport(history));
                if (history.importedBlueprintHash !== undefined) eligible =
                        eligible && history.importedBlueprintHash === computeBlueprintHash(blueprint as GameBlueprint);
            } else if ((/\.xlsx$/i).test(sourcePath) && fs.existsSync(sourcePath)) {
                const imported = await new ParSheetImporter().importFromFile(sourcePath);
                histories.push(parSheetConversionReport(imported.issues, imported.conversionEvidence));
                eligible =
                    eligible &&
                    imported.conversionEvidence?.importedBlueprintHash ===
                        computeBlueprintHash(blueprint as GameBlueprint);
            }
        } catch {
            eligible = false;
        }
    }
    for (const history of histories) {
        issues.push(...history.issues);
        eligible = eligible && history.losslessEligible;
    }
    if (!eligible) issues.push(
        materializationIssue(
            "parsheet-prior-conversion-loss",
            "Prior conversion evidence is ineligible, changed or unavailable; re-export cannot upgrade that boundary to lossless.",
        ),
    );
    return parSheetConversionReport(issues, {
        issues: [],
        facts: histories.flatMap((history) => history.facts),
        losslessEligible: eligible,
    });
}
