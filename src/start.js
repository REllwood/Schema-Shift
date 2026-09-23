import { fileURLToPath } from "node:url";

if (process.argv.length === 2) {
  process.argv.push(
    fileURLToPath(new URL("../fixtures/current.json", import.meta.url)),
    fileURLToPath(new URL("../fixtures/proposed.json", import.meta.url))
  );
}

await import("./cli.js");
