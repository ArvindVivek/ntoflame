#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
// Entry point. Node runs the TypeScript sources directly (type stripping), so
// there is no build step between a checkout and a working command.
import { main } from "../src/cli.ts";

const code = await main(process.argv.slice(2), {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
});
process.exitCode = code;
