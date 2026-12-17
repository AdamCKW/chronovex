import path from "node:path";

const installedCli = process.env["CHRONOVEX_TEST_CLI"];

export const serverCommand =
  installedCli === undefined
    ? {
        command: process.execPath,
        args: ["--import", "tsx", path.resolve(import.meta.dirname, "../../src/index.ts")],
      }
    : { command: installedCli, args: [] };
