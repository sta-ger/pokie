import {PokieGameInfo} from "@fromstan/pokie";

// A short orientation doc for the hand-editable POKIE game package "pokie init" scaffolds -- the
// hand-editable counterpart to renderGeneratedPackageReadme.ts, which documents the wholly-generated
// "pokie build" package instead.
export function renderPackageReadme(manifest: PokieGameInfo): string {
    return `# ${manifest.name}

A POKIE game package. \`src/index.ts\` implements the \`PokieGame\` contract -- edit it (and add whatever
else your game needs under \`src/\`) to build out your own game logic.

The scaffold starts from a small balanced five-line demo. It is a development starting point, not
production-certified math; run \`pokie sim\` or the exact table before treating its RTP as final.

## Workflow

When \`pokie init\` finishes its preparation step, this package's dependencies and \`dist/\` are already
ready. If you scaffolded with \`--no-prepare\` or \`--no-install\`, run its printed next-step command or
\`pokie init .\` now. A bare \`npm install\` is only a reinstall: it succeeds while \`@fromstan/pokie\`
is published at a matching version, or when the existing \`node_modules\` travels with the package.
Otherwise re-run \`pokie init .\` instead.

\`\`\`
npm run build

npx --package @fromstan/pokie pokie inspect .
npx --package @fromstan/pokie pokie validate .
npx --package @fromstan/pokie pokie sim . --rounds 10000 --seed demo --out sim.json
npx --package @fromstan/pokie pokie report sim.json --format html --out report.html
npx --package @fromstan/pokie pokie replay . --seed demo --round 1
npx --package @fromstan/pokie pokie dev .
\`\`\`

\`npm run build\` compiles \`src/index.ts\` to \`dist/index.js\` -- the same path \`package.json\`'s \`main\`,
\`exports\`, and \`pokie.entry\` fields all point at (see \`tsconfig.json\`'s own \`outDir\`). Every command
above (and any other POKIE tool) loads this package through that compiled output, never the TypeScript
source directly, so re-run \`npm run build\` after every source change before reloading it.

## Moving or copying this package

\`pokie init\`'s own \`npm install\` resolves this package's \`"@fromstan/pokie"\` dependency against the exact \`pokie\` installation that scaffolded it (a dev checkout, an \`npm link\`ed target, a pre-release tarball install, or an ordinarily published copy) rather than the registry -- but only for that one install. Once it finishes, \`package.json\` is left with a normal version range (e.g. \`"^2.0.0"\`), never an absolute, machine-specific \`file:\` path, so this file itself is portable: safe to move or copy to another machine or environment.

Running \`npm install\` again afterward -- by hand, after deleting \`node_modules\`, or on another machine you copied this package to -- reads that version range like any other dependency: it succeeds immediately if \`node_modules\` travels along with it (no reinstall needed) or if \`@fromstan/pokie\` has since been published at a matching version; otherwise, re-run \`pokie init\` in this directory again (or against a \`pokie\` checkout you have available there) to re-resolve it locally.

\`npm ci\` is stricter: it reads only \`package-lock.json\`, and the deliberate local link used during
\`pokie init\` is not left in that portable lockfile. Until \`@fromstan/pokie 2.0.0\` is published, copy
\`node_modules\`, use a local tarball/path explicitly, or re-run \`pokie init\` on the fresh copy instead
of a bare \`npm ci\`.

See [\`pokie\`'s CLI docs](https://github.com/sta-ger/pokie/blob/develop/docs/cli.md) for what each
command does and every available option.
`;
}
