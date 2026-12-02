#!/usr/bin/env node
// The meta package provides the all-in-one `pokie` command by delegating to the CLI package it
// installs. It also points the CLI at Studio's compiled UI, so `npx pokie` opens Studio even when
// this binary is the one npm links into the project's .bin.
import {createRequire} from "node:module";
import path from "node:path";
import {pathToFileURL} from "node:url";

const require = createRequire(import.meta.url);
const cliRoot = path.dirname(require.resolve("@fromstan/pokie-cli/package.json"));
const studioRoot = path.dirname(require.resolve("@fromstan/pokie-studio/package.json"));
process.env.POKIE_STUDIO_ROOT = path.join(studioRoot, "dist", "client");
await import(pathToFileURL(path.join(cliRoot, "dist", "cli", "pokie.js")).href);
