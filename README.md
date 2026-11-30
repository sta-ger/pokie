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

## Migration status

POKIE is being split into four packages. The library now lives in
[`sta-ger/pokie-core`](https://github.com/sta-ger/pokie-core). The CLI and Studio packages are being
extracted next. Until all three packages are published, the meta package is not installable from
npm.

## Documentation

See [docs/README.md](docs/README.md) for the full reference.

## License

ISC — see [LICENSE](LICENSE).
