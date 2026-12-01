# pokie

Compatibility entry point for running POKIE with `npx pokie`.

The unscoped name exists because `npx pokie` resolves an unscoped command name. This package has the
`pokie` binary, which delegates to `@fromstan/pokie-cli`. Its root also re-exports
`@fromstan/pokie-core`, so existing `import ... from "pokie"` consumers keep working.

```bash
npx pokie .
npx pokie create demo
npx pokie --help
```

Canonical packages:

- [`@fromstan/pokie-core`](https://github.com/sta-ger/pokie-core) — the library.
- [`@fromstan/pokie-cli`](https://github.com/sta-ger/pokie-cli) — the CLI implementation.
- [`@fromstan/pokie-studio`](https://github.com/sta-ger/pokie-studio) — Studio.
- [`@fromstan/pokie`](https://github.com/sta-ger/pokie) — the all-in-one package.

For a game package or production dependency, use `@fromstan/pokie-core` directly.
