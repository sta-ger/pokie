# POKIE

POKIE is an ISC-licensed JavaScript/TypeScript toolkit for video-slot game math: reels, paylines,
win evaluation, free games, feature mechanics, RTP simulation, reproducible replay and ready-to-run
game packages.

This repository is the **all-in-one meta package** `@fromstan/pokie`. It installs and re-exports
the POKIE toolkit:

| Package | What it is |
|---|---|
| `@fromstan/pokie-core` | The library: game math, headless runtime and tooling. |
| `@fromstan/pokie-cli` | The `pokie` command-line interface. |
| `@fromstan/pokie-studio` | The local POKIE Studio server and web UI. |

For a generated game or a production dependency, use `@fromstan/pokie-core` directly. The meta
package is for getting the whole local toolkit at once.

```bash
npm install @fromstan/pokie
npx pokie
```

The meta package's `pokie` bin is a thin delegate to `@fromstan/pokie-cli`, so a global install also
puts the command on `PATH`.

## Packages

POKIE 2.0 is split into four packages, each in its own repository:

- [`sta-ger/pokie-core`](https://github.com/sta-ger/pokie-core) — the library and authoring tooling.
- [`sta-ger/pokie-cli`](https://github.com/sta-ger/pokie-cli) — the `pokie` command line.
- [`sta-ger/pokie-studio`](https://github.com/sta-ger/pokie-studio) — the Studio server and web UI.
- [`sta-ger/pokie`](https://github.com/sta-ger/pokie) — this all-in-one meta package.

`@fromstan/pokie` installs all three packages and provides the `pokie` command. Until the 2.0
packages are published, install the checkouts or their local tarballs.

## Documentation

See [docs/README.md](docs/README.md) for the full reference.

## License

ISC — see [LICENSE](LICENSE).
