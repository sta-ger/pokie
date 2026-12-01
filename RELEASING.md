# Releasing POKIE

POKIE uses one shared version line for all four packages and a local, single-maintainer release
process. No CI is required.

## Version policy

- `@fromstan/pokie-core`, `@fromstan/pokie-cli`, `@fromstan/pokie-studio` and `@fromstan/pokie`
  share the same version.
- The CLI and Studio depend on the exact core version.
- The meta package depends on the exact CLI, Studio and core versions.

## Before publishing

Run the full checks in each repository:

```bash
# sta-ger/pokie-core
npm ci
npm run check:full

# sta-ger/pokie-cli
npm install
npm test
npm run build

# sta-ger/pokie-studio
npm install
npm test
npm run typecheck
npm run build
npm run test:e2e   # requires the Playwright Chromium install
```

The CLI and Studio repositories currently do not commit a lockfile; core does.

All four repositories consume published packages. After publishing core, bump the exact
`@fromstan/pokie-core` dependency in CLI and Studio, run `npm install`, and repeat their checks before
publishing them.

## Publish order

1. `@fromstan/pokie-core`
2. `@fromstan/pokie-cli` and `@fromstan/pokie-studio` (either order; both depend on core)
3. The unscoped `pokie` compatibility shim from `compat/pokie`
4. `@fromstan/pokie`

```bash
npm publish --access public
```

The `prepack` script builds each package, so `dist/` does not need to be committed.

## Clean-install smoke test

Pack the packages and install the meta tarball into an empty directory:

```bash
npm pack --pack-destination /tmp/pokie-release   # in each repository
mkdir -p /tmp/pokie-meta-smoke && cd /tmp/pokie-meta-smoke
cat > package.json <<'JSON'
{
  "private": true,
  "dependencies": {
    "@fromstan/pokie": "file:/tmp/pokie-release/fromstan-pokie-<version>.tgz"
  },
  "overrides": {
    "@fromstan/pokie-core": "file:/tmp/pokie-release/fromstan-pokie-core-<version>.tgz",
    "@fromstan/pokie-cli": "file:/tmp/pokie-release/fromstan-pokie-cli-<version>.tgz",
    "@fromstan/pokie-studio": "file:/tmp/pokie-release/fromstan-pokie-studio-<version>.tgz"
  }
}
JSON
npm install
node -e 'import("@fromstan/pokie").then(m => console.log(typeof m.VideoSlotSession))'
npx pokie --version
npx pokie init /tmp/pokie-meta-smoke/game --game-id smoke-slot --no-prepare
```

Start `npx pokie --no-open --port 0` and check the printed health URL before closing it.

## Rollback

If a package is bad, deprecate that exact version and publish a fixed patch in the same order:

```bash
npm deprecate @fromstan/pokie-core@<version> "broken release; use <fixed version>"
```

Do not move tags or delete published versions. The meta package can be rolled back independently by
deprecating it and publishing a version that pins the previous core/CLI/Studio releases.
