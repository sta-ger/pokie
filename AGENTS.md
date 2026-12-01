# Agent notes

## Releases

Releases happen only on an explicit request, never on every push.

1. Publish `@fromstan/pokie-core` first, then `@fromstan/pokie-cli` and `@fromstan/pokie-studio`.
2. On `develop`, bump the meta version with `npm version <patch|minor|major> --no-git-tag-version` and
   bump all three exact dependency versions to match.
3. Bump `compat/pokie` and its exact core/CLI dependencies to the same version.
4. Commit the bumps.
5. Merge `develop` into `master` and run the packaging/smoke checks there.
6. Create the annotated `vX.Y.Z` tag on the `master` merge commit, not on `develop`.
7. Publish the unscoped `pokie` shim, then the meta package, and create the GitHub Release here.
8. Never commit npm tokens; check `npm whoami` before publishing.

[`RELEASING.md`](RELEASING.md) is the source of truth for the full order, tarball smoke test and rollback.
