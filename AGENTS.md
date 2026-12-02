# Agent notes

## Releases

Releases happen only on an explicit request, never on every push.

1. Publish `@fromstan/pokie-core` first, then `@fromstan/pokie-cli`, then `@fromstan/pokie-studio`.
2. On `develop`, bump the meta version with `npm version <patch|minor|major> --no-git-tag-version` and
   bump all three exact dependency versions to match.
3. Commit the bump.
4. Merge `develop` into `master` and run the packaging/smoke checks there.
5. Create the annotated `vX.Y.Z` tag on the `master` merge commit, not on `develop`.
6. Publish the meta package last and create the GitHub Release here.
7. Never commit npm tokens; check `npm whoami` before publishing.

[`RELEASING.md`](RELEASING.md) is the source of truth for the full order, tarball smoke test and rollback.
