import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compareSchemas } from "../src/diff.js";
import { parseSchema, SchemaInputError } from "../src/schema.js";

const fixture = (name) => readFile(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("equivalent schemas produce a stable empty diff despite input ordering", async () => {
  const current = parseSchema(await fixture("current.json"));
  const equivalent = parseSchema(await fixture("equivalent.json"));
  assert.deepEqual(compareSchemas(current, equivalent), {
    format: "schema-shift.assessment.v1",
    dialect: "postgresql",
    currentServerVersion: 16,
    proposedServerVersion: 16,
    equivalent: true,
    operations: [],
    findings: []
  });
});

test("risky fixture changes are ordered and every finding carries evidence", async () => {
  const result = compareSchemas(
    parseSchema(await fixture("current.json")),
    parseSchema(await fixture("proposed.json"))
  );
  assert.equal(result.equivalent, false);
  assert.deepEqual(
    result.operations.map((item) => `${item.object}:${item.kind}`),
    [...result.operations.map((item) => `${item.object}:${item.kind}`)].sort()
  );
  assert.ok(result.findings.some((item) => item.ruleId === "SS-REQUIRED-COLUMN"));
  assert.ok(result.findings.some((item) => item.ruleId === "SS-DATA-LOSS"));
  for (const finding of result.findings) {
    assert.ok(finding.evidence.length > 0);
    assert.ok(finding.nextStep.length > 0);
    assert.ok(["low", "medium", "high"].includes(finding.severity));
  }
});

test("quoted identifiers are retained as data and duplicate objects are rejected", () => {
  const base = {
    format: "schema-shift.schema.v1",
    dialect: "postgresql",
    serverVersion: 16,
    tables: [
      {
        schema: "Sales",
        name: "Order Details",
        columns: [{ name: "select", type: "text", nullable: true }],
        indexes: []
      }
    ]
  };
  assert.equal(parseSchema(base).tables[0].name, "Order Details");
  assert.throws(
    () => parseSchema({ ...base, tables: [base.tables[0], base.tables[0]] }),
    SchemaInputError
  );
});

test("unknown fields are rejected instead of silently dropped", async () => {
  const current = JSON.parse(await fixture("current.json"));
  const { indexes, ...table } = current.tables[0];
  assert.throws(
    () => parseSchema({ ...current, tables: [{ ...table, indices: indexes }] }),
    /tables\[0\] contains unknown field indices/
  );
  const { enums, ...document } = current;
  assert.throws(
    () => parseSchema({ ...document, enum: enums }),
    /contains unknown field enum/
  );
  assert.throws(
    () => parseSchema({
      ...current,
      tables: [{ ...table, columns: [{ ...table.columns[0], defualt: "0" }] }]
    }),
    /columns\[0\] contains unknown field defualt/
  );
});

function minimalSchema({
  columnType = "text",
  nullable = false,
  enums = []
} = {}) {
  return parseSchema({
    format: "schema-shift.schema.v1",
    dialect: "postgresql",
    serverVersion: 16,
    tables: [{
      schema: "public",
      name: "records",
      columns: [{
        name: "value",
        type: columnType,
        nullable,
        default: null
      }],
      indexes: []
    }],
    enums
  });
}

test("a new table does not cite a current row estimate it does not have", () => {
  const schema = (tables) => parseSchema({
    format: "schema-shift.schema.v1",
    dialect: "postgresql",
    serverVersion: 16,
    tables
  });
  const result = compareSchemas(
    schema([]),
    schema([{
      name: "fresh",
      rowEstimate: 5000,
      columns: [{ name: "id", type: "bigint", nullable: false }]
    }])
  );
  assert.equal(result.findings[0].operation, "table.added");
  assert.ok(
    result.findings[0].evidence.every((item) => item.source !== "current fixture rowEstimate")
  );
});

test("loosening nullability is emitted as an explicit assessed operation", () => {
  const result = compareSchemas(
    minimalSchema({ nullable: false }),
    minimalSchema({ nullable: true })
  );
  assert.deepEqual(
    result.operations.map((change) => change.kind),
    ["column.nullability.loosened"]
  );
  assert.equal(result.findings[0].ruleId, "SS-NULLABILITY-LOOSENED");
});

test("enum lifecycle, emptying and ordering changes are all visible", () => {
  const added = compareSchemas(
    minimalSchema(),
    minimalSchema({
      enums: [{ schema: "public", name: "mood", values: [] }]
    })
  );
  assert.ok(added.operations.some((change) => change.kind === "enum.added"));

  const removed = compareSchemas(
    minimalSchema({
      enums: [{ schema: "public", name: "mood", values: ["calm"] }]
    }),
    minimalSchema()
  );
  assert.ok(removed.operations.some((change) => change.kind === "enum.removed"));

  const emptied = compareSchemas(
    minimalSchema({
      enums: [{ schema: "public", name: "mood", values: ["calm", "busy"] }]
    }),
    minimalSchema({
      enums: [{ schema: "public", name: "mood", values: [] }]
    })
  );
  assert.ok(emptied.operations.some((change) => change.kind === "enum.emptied"));

  const reordered = compareSchemas(
    minimalSchema({
      enums: [{ schema: "public", name: "mood", values: ["calm", "busy", "away"] }]
    }),
    minimalSchema({
      enums: [{ schema: "public", name: "mood", values: ["away", "calm", "busy"] }]
    })
  );
  assert.ok(
    reordered.operations.some((change) => change.kind === "enum.values.reordered")
  );
});

test("ordering uses code units and keeps every change to one object together", () => {
  const schema = (tables) => parseSchema({
    format: "schema-shift.schema.v1",
    dialect: "postgresql",
    serverVersion: 16,
    tables
  });
  const table = (name) => ({
    name,
    columns: [
      { name: "apple", type: "text", nullable: true },
      { name: "Zebra", type: "text", nullable: true }
    ]
  });
  const added = compareSchemas(schema([]), schema(["apple", "ab", "Zebra", "a_b"].map(table)));
  assert.deepEqual(
    added.operations.map((change) => change.object),
    ["public.Zebra", "public.a_b", "public.ab", "public.apple"]
  );
  assert.deepEqual(
    added.operations[0].after.columns.map((column) => column.name),
    ["Zebra", "apple"]
  );

  const grouped = compareSchemas(
    schema([{
      name: "users",
      columns: [{ name: "email", type: "text", nullable: true }],
      indexes: [{ name: "email", columns: ["email"], unique: false }]
    }]),
    schema([{
      name: "users",
      columns: [
        { name: "email", type: "citext", nullable: false },
        { name: "emaildomain", type: "text", nullable: true }
      ],
      indexes: [{ name: "email", columns: ["email"], unique: true }]
    }])
  );
  assert.deepEqual(
    grouped.operations.map((change) => `${change.object} ${change.kind}`),
    [
      "public.users.email column.nullability.tightened",
      "public.users.email column.type.changed",
      "public.users.email index.changed",
      "public.users.emaildomain column.added.nullable"
    ]
  );
});

test("built-in type case is canonical but user-defined and quoted type case is preserved", () => {
  assert.equal(minimalSchema({ columnType: "TEXT" }).tables[0].columns[0].type, "text");
  assert.equal(
    minimalSchema({ columnType: "OrderStatus" }).tables[0].columns[0].type,
    "OrderStatus"
  );
  assert.equal(
    minimalSchema({ columnType: '"Sales"."OrderStatus"' }).tables[0].columns[0].type,
    '"Sales"."OrderStatus"'
  );
  const result = compareSchemas(
    minimalSchema({ columnType: "OrderStatus" }),
    minimalSchema({ columnType: "orderstatus" })
  );
  assert.ok(result.operations.some((change) => change.kind === "column.type.changed"));
});

test("built-in spellings differing only in case or spacing are not type changes", () => {
  const pairs = [
    ["INT", "int"],
    ["BOOL", "bool"],
    ["INT4", "int4"],
    ["Float8", "float8"],
    ["varchar (255)", "varchar(255)"],
    ["numeric(10, 2)", "numeric(10,2)"],
    ["double  precision", "double precision"],
    ["TIMESTAMP(3) WITH TIME ZONE", "timestamp(3) with time zone"]
  ];
  for (const [left, right] of pairs) {
    const result = compareSchemas(
      minimalSchema({ columnType: left }),
      minimalSchema({ columnType: right })
    );
    assert.deepEqual(result.operations, [], `${left} and ${right} should be equivalent`);
  }
  assert.equal(minimalSchema({ columnType: "My_Type2" }).tables[0].columns[0].type, "My_Type2");
});

test("PostgreSQL type aliases are the same type but different types still differ", () => {
  const typeChanges = (left, right) => compareSchemas(
    minimalSchema({ columnType: left }),
    minimalSchema({ columnType: right })
  ).operations.filter((change) => change.kind === "column.type.changed");
  const aliases = [
    ["int", "integer"],
    ["timestamptz", "timestamp with time zone"],
    ["timestamptz(3)", "timestamp(3) with time zone"],
    ["timestamp", "timestamp without time zone"],
    ["varchar(255)", "character varying(255)"],
    ["int[]", "integer[]"]
  ];
  for (const [left, right] of aliases) {
    assert.deepEqual(typeChanges(left, right), [], `${left} and ${right} should be the same type`);
  }
  assert.equal(typeChanges("integer", "bigint").length, 1);
});
