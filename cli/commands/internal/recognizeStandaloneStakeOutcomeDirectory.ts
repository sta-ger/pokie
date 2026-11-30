import fs from "fs";
import path from "path";
import {PROJECT_TYPE_CAPABILITIES, type PokieProject} from "@fromstan/pokie";

// ProjectTargetResolver intentionally recognizes only POKIE-produced Stake exports: its result feeds
// reconstruction and other project operations that require pokie-info.json provenance. Reporting and
// aggregate analysis are different: the standalone Stake reader is explicitly designed for a compatible
// foreign directory. Recognize the minimal on-disk intent signal here and hand the caller a synthetic
// "stakeAdapter" project so the same canonical reader/analyzer/differ pipeline can be used. Merely finding
// index.json is deliberate -- malformed contents must reach that reader to produce its actionable structural
// diagnostics instead of falling through to a JSON/directory error.
export function recognizeStandaloneStakeOutcomeDirectory(reportPath: string): PokieProject | undefined {
    const rootPath = path.resolve(reportPath);
    try {
        if (!fs.statSync(rootPath).isDirectory() || !fs.statSync(path.join(rootPath, "index.json")).isFile()) {
            return undefined;
        }
    } catch {
        return undefined;
    }

    return {
        type: "stakeAdapter",
        rootPath,
        capabilities: PROJECT_TYPE_CAPABILITIES.stakeAdapter,
        provenance: 'recognized compatible Stake Engine outcome directory ("index.json"; no pokie-info.json required)',
    };
}
