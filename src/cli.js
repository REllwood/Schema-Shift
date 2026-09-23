#!/usr/bin/env node
import { readFile, stat, writeFile } from "node:fs/promises";
import process from "node:process";
import { compareSchemas } from "./diff.js";
import { toMarkdown, toText } from "./report.js";
import { parseSchema, SchemaInputError } from "./schema.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function help() {
  return `Schema Shift v0.1

Usage:
  npm start -- <current.json> <proposed.json> [--format text|json|markdown] [--output <path>]
  npm start -- --help

The inputs must use schema-shift.schema.v1. Analysis is deterministic and
read-only: supplied content is never executed as SQL and no database is contacted.`;
}

function parseArguments(argumentsList) {
  if (argumentsList.includes("--help") || argumentsList.includes("-h")) {
    return { help: true };
  }
  const positional = [];
  let format = "text";
  let output = null;
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === "--format") {
      format = argumentsList[index + 1];
      index += 1;
    } else if (argument === "--output") {
      output = argumentsList[index + 1];
      index += 1;
    } else if (argument.startsWith("-")) {
      throw new SchemaInputError(`Unknown option ${argument}`);
    } else {
      positional.push(argument);
    }
  }
  if (positional.length !== 2) {
    throw new SchemaInputError("Expected current and proposed fixture paths");
  }
  if (!["text", "json", "markdown"].includes(format)) {
    throw new SchemaInputError("--format must be text, json or markdown");
  }
  if (output !== null && (typeof output !== "string" || output.length === 0)) {
    throw new SchemaInputError("--output requires a path");
  }
  return { currentPath: positional[0], proposedPath: positional[1], format, output };
}

async function readBounded(path) {
  const metadata = await stat(path);
  if (!metadata.isFile()) {
    throw new SchemaInputError(`${path} is not a regular file`);
  }
  if (metadata.size > MAX_FILE_BYTES) {
    throw new SchemaInputError(`${path} exceeds the ${MAX_FILE_BYTES}-byte input limit`);
  }
  return readFile(path, "utf8");
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${help()}\n`);
    return;
  }
  const [currentInput, proposedInput] = await Promise.all([
    readBounded(options.currentPath),
    readBounded(options.proposedPath)
  ]);
  const assessment = compareSchemas(
    parseSchema(currentInput, options.currentPath),
    parseSchema(proposedInput, options.proposedPath)
  );
  const rendered = options.format === "json"
    ? `${JSON.stringify(assessment, null, 2)}\n`
    : options.format === "markdown"
      ? `${toMarkdown(assessment)}\n`
      : `${toText(assessment)}\n`;
  if (options.output) {
    await writeFile(options.output, rendered, { encoding: "utf8", flag: "wx" });
    process.stdout.write(`Wrote ${options.format} assessment to ${options.output}\n`);
  } else {
    process.stdout.write(rendered);
  }
}

main().catch((error) => {
  const message = error instanceof SchemaInputError || error?.code
    ? error.message
    : "Unexpected analysis failure";
  process.stderr.write(`Schema Shift: ${message}\n`);
  process.exitCode = 2;
});
