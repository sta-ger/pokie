#!/usr/bin/env node
// The meta package provides the all-in-one `pokie` command by delegating to the CLI package it
// installs. Keeping the binary here (not just in the dependency) means a global install of
// `@fromstan/pokie` puts `pokie` on PATH as well.
import "@fromstan/pokie-cli/dist/cli/pokie.js";
