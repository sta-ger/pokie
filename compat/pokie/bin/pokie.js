#!/usr/bin/env node
// The unscoped `pokie` package is the `npx pokie` entry point. It delegates to the real CLI package;
// the CLI still owns the command implementation and the binary.
import "@fromstan/pokie-cli/dist/cli/pokie.js";
