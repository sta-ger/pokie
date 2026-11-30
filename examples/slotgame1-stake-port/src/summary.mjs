// Print the compact result table from out/report.json.
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, "..");
const file = process.argv[2] ?? path.join(root, "out/report.json");
const report = JSON.parse(fs.readFileSync(file, "utf-8"));
const pct = (value) => `${(value * 100).toFixed(4)}%`;

console.log(`Report: ${file}`);
console.log(`Feature samples per mode: ${report.featureSamples.toLocaleString()}`);
console.log("");
console.log("Exact line/trigger math:");
console.log(`  base line RTP        ${report.exact.base.rtp}`);
console.log(`  forced entry line RTP ${report.exact.forcedEntry.rtp}`);
console.log(`  natural trigger rate  ${report.exact.trigger.rate}`);
console.log(`  POKIE line vs direct  ${report.exact.pokieLineCalculator.mismatches} mismatches / ${report.exact.pokieLineCalculator.samples}`);
console.log("");
console.log("mode                 cost   original RTP      port RTP          model RTP         z(model-orig)");
for (const [name, entry] of Object.entries(report.modes)) {
    console.log(
        `${name.padEnd(20)} ${String(entry.cost).padStart(4)}   ${pct(entry.original.rtp).padEnd(16)} ${pct(entry.port.rtp).padEnd(16)} ${pct(entry.model.rtp).padEnd(16)} ${entry.comparisons.modelVsOriginalRtp.z.toFixed(2)}`,
    );
}
console.log("");
const fixed = (value) => (Number.isFinite(value) ? value.toFixed(3) : "n/a");
console.log("Feature structure (original / port / model):");
for (const [name, entry] of Object.entries(report.modes)) {
    console.log(
        `${name.padEnd(20)} respins ${fixed(entry.original.meanRespins)} / ${fixed(entry.port.meanRespins)} / ${fixed(entry.model.meanRespins)}  ` +
        `collectors ${fixed(entry.original.meanCollectors)} / ${fixed(entry.port.meanCollectors)} / ${fixed(entry.model.meanCollectors)}  ` +
        `new ${fixed(entry.original.meanNewCoins)} / ${fixed(entry.port.meanNewCoins)} / ${fixed(entry.model.meanNewCoins)}`,
    );
}
console.log("");
console.log("Integrity (port):");
for (const [name, entry] of Object.entries(report.integrity)) {
    const p = entry.port;
    console.log(
        `${name.padEnd(20)} rows=${p.lutRows} unique=${p.uniqueBookIds} dup=${p.duplicateIds} missingLut=${p.missingLut} lutMismatch=${p.lutMismatch} conservation=${p.conservationErrors} finalWin=${p.finalWinErrors} setTotal=${p.setTotalErrors} state=${p.stateFinalWinErrors}/${p.stateLineSumErrors}/${p.stateRevealErrors}/${p.stateMaxWinErrors}`,
    );
}
