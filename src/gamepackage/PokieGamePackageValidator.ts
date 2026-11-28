import fs from "fs";
import path from "path";
import {isPokieGame} from "./isPokieGame.js";
import {PokieGameContractValidationRule} from "./PokieGameContractValidationRule.js";
import type {PokieGamePackageValidating} from "./PokieGamePackageValidating.js";
import type {PokieGamePackageValidationReport} from "./PokieGamePackageValidationReport.js";
import {resolvePokieGameEntryModule, ResolvedPokieGameEntryModule} from "./resolvePokieGameEntryModule.js";
import type {ValidationIssue} from "../validation/ValidationIssue.js";
import type {ValidationRule} from "../validation/ValidationRule.js";

export class PokieGamePackageValidator implements PokieGamePackageValidating {
    private readonly resolveEntryModule: (packageRoot: string) => Promise<ResolvedPokieGameEntryModule>;
    private readonly contractRule: ValidationRule<unknown>;

    constructor(
        resolveEntryModule: (
            packageRoot: string,
        ) => Promise<ResolvedPokieGameEntryModule> = resolvePokieGameEntryModule,
        contractRule: ValidationRule<unknown> = new PokieGameContractValidationRule(),
    ) {
        this.resolveEntryModule = resolveEntryModule;
        this.contractRule = contractRule;
    }

    public async validate(packageRoot: string): Promise<PokieGamePackageValidationReport> {
        const preflightIssues = this.inspectLocalRuntimeDependency(packageRoot);
        let candidate: unknown;
        let release: (() => Promise<void>) | undefined;
        try {
            ({candidate, release} = await this.resolveEntryModule(packageRoot));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return this.buildReport(packageRoot, null, [
                ...preflightIssues,
                {code: "pokie-package-load-failed", severity: "error", message},
            ]);
        }

        let report: PokieGamePackageValidationReport | undefined;
        let failed = false;
        let failure: unknown;
        try {
            const issues = [...preflightIssues, ...this.contractRule.validate(candidate)];
            report = this.buildReport(packageRoot, this.extractGame(candidate), issues);
        } catch (error) {
            failed = true;
            failure = error;
        }
        try {
            await release?.();
        } catch {
            if (!report) throw new Error("Package validation snapshot cleanup failed.");
            report.valid = false;
            report.errors.push({code: "pokie-package-release-failed", severity: "error", path: "$", message: "Package validation snapshot cleanup failed; no successful validation is claimed."});
        }
        if (failed) throw failure;
        return report!;
    }

    // A generated local-link package is valid only while its relative `file:` dependency still resolves.
    // The host POKIE installation can keep validation/play working after the package is moved, which can
    // make a copied build look portable when plain `node`/`npm` would fail. Surface that difference as a
    // warning rather than rejecting a package the host can still run.
    private inspectLocalRuntimeDependency(packageRoot: string): ValidationIssue[] {
        const packageJsonPath = path.join(packageRoot, "package.json");
        let dependencies: unknown;
        try {
            const manifest = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as {dependencies?: unknown};
            dependencies = manifest.dependencies;
        } catch {
            return [];
        }
        if (typeof dependencies !== "object" || dependencies === null || Array.isArray(dependencies)) return [];
        const spec = (dependencies as Record<string, unknown>)["@fromstan/pokie"];
        if (typeof spec !== "string" || !spec.startsWith("file:")) return [];
        const target = spec.slice("file:".length);
        if (target.length === 0) return [];
        const resolved = path.resolve(packageRoot, target);
        if (fs.existsSync(resolved)) return [];
        return [{
            code: "pokie-package-local-runtime-dependency-missing",
            severity: "warning",
            path: "package.json.dependencies.@fromstan/pokie",
            message: `This package links @fromstan/pokie through "${spec}", which does not resolve from "${packageRoot}". The host POKIE installation can still validate and run it here, but a copy without the original checkout will fail under plain Node/npm.`,
            suggestion: "Rebuild with --portable for a version-range dependency, or install the intended @fromstan/pokie tarball/folder in this package before moving it.",
        }];
    }

    private extractGame(candidate: unknown): PokieGamePackageValidationReport["game"] {
        if (!isPokieGame(candidate)) {
            return null;
        }

        try {
            const manifest = candidate.getInfo();
            if (typeof manifest !== "object" || manifest === null) {
                return null;
            }

            const asString = (value: unknown): string => (typeof value === "string" ? value : "");
            return {id: asString(manifest.id), name: asString(manifest.name), version: asString(manifest.version)};
        } catch {
            return null;
        }
    }

    private buildReport(
        packageRoot: string,
        game: PokieGamePackageValidationReport["game"],
        issues: ValidationIssue[],
    ): PokieGamePackageValidationReport {
        const errors = issues.filter((issue) => issue.severity === "error");
        const warnings = issues.filter((issue) => issue.severity === "warning");
        const information = issues.filter((issue) => issue.severity === "info");
        const suggestions = [
            ...new Set(
                issues
                    .map((issue) => issue.suggestion)
                    .filter((suggestion): suggestion is string => Boolean(suggestion)),
            ),
        ];

        return {packageRoot, valid: errors.length === 0, game, errors, warnings, information, suggestions};
    }
}
