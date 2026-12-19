const LIMITS = Object.freeze({
  tables: 1_000,
  columnsPerTable: 500,
  indexesPerTable: 500,
  enums: 500,
  enumValues: 1_000,
  identifierLength: 128,
  defaultLength: 512
});

export class SchemaInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "SchemaInputError";
  }
}

function assertRecord(value, path, fields) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new SchemaInputError(`${path} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) {
      throw new SchemaInputError(`${path} contains unknown field ${key}`);
    }
  }
  return value;
}

function boundedArray(value, path, maximum) {
  if (!Array.isArray(value)) {
    throw new SchemaInputError(`${path} must be an array`);
  }
  if (value.length > maximum) {
    throw new SchemaInputError(`${path} exceeds the limit of ${maximum}`);
  }
  return value;
}

function identifier(value, path) {
  if (typeof value !== "string" || value.length === 0 || value.length > LIMITS.identifierLength) {
    throw new SchemaInputError(`${path} must be a non-empty string of at most ${LIMITS.identifierLength} characters`);
  }
  return value;
}

function byCodeUnit(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function uniqueBy(items, keyOf, path) {
  const seen = new Set();
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) {
      throw new SchemaInputError(`${path} contains duplicate ${key}`);
    }
    seen.add(key);
  }
  return items;
}

const builtInTypes = new Set([
  "bigint",
  "bigserial",
  "bit",
  "bit varying",
  "bool",
  "boolean",
  "box",
  "bytea",
  "character",
  "character varying",
  "char",
  "cidr",
  "circle",
  "date",
  "decimal",
  "double precision",
  "float",
  "float4",
  "float8",
  "inet",
  "int",
  "int2",
  "int4",
  "int8",
  "integer",
  "interval",
  "json",
  "jsonb",
  "line",
  "lseg",
  "macaddr",
  "macaddr8",
  "money",
  "numeric",
  "oid",
  "path",
  "pg_lsn",
  "point",
  "polygon",
  "real",
  "serial",
  "serial2",
  "serial4",
  "serial8",
  "smallint",
  "smallserial",
  "text",
  "time",
  "time with time zone",
  "time without time zone",
  "timestamp",
  "timestamp with time zone",
  "timestamp without time zone",
  "timestamptz",
  "timetz",
  "tsquery",
  "tsvector",
  "uuid",
  "varbit",
  "varchar",
  "xml"
]);

const typeAliases = new Map([
  ["bool", "boolean"],
  ["char", "character"],
  ["decimal", "numeric"],
  ["float4", "real"],
  ["float8", "double precision"],
  ["int", "integer"],
  ["int2", "smallint"],
  ["int4", "integer"],
  ["int8", "bigint"],
  ["serial2", "smallserial"],
  ["serial4", "serial"],
  ["serial8", "bigserial"],
  ["time", "time without time zone"],
  ["timestamp", "timestamp without time zone"],
  ["timestamptz", "timestamp with time zone"],
  ["timetz", "time with time zone"],
  ["varbit", "bit varying"],
  ["varchar", "character varying"]
]);

function normaliseType(value, path) {
  const type = identifier(value, path);
  if (type.includes('"')) {
    return type;
  }
  const compact = type
    .trim()
    .replace(/\s+/g, " ")
    .replace(/ ?\( ?/g, "(")
    .replace(/ ?\)/g, ")")
    .replace(/ ?, ?/g, ",")
    .replace(/ ?\[ ?/g, "[")
    .replace(/ ?\]/g, "]");
  const match = compact.match(/^([A-Za-z][A-Za-z0-9_ ]*?)(\([^()]*\))?((?: [A-Za-z ]+)?)(\[\])?$/);
  if (!match) {
    return type;
  }
  const base = `${match[1]}${match[3]}`.toLowerCase();
  if (!builtInTypes.has(base)) {
    return type;
  }
  const name = typeAliases.get(base) ?? base;
  const zone = name.match(/ with(?:out)? time zone$/)?.[0] ?? "";
  return `${name.slice(0, name.length - zone.length)}${match[2] ?? ""}${zone}${match[4] ?? ""}`;
}

function normaliseColumn(raw, path) {
  const column = assertRecord(raw, path, ["name", "type", "nullable", "default"]);
  const defaultValue = column.default ?? null;
  if (defaultValue !== null && (typeof defaultValue !== "string" || defaultValue.length > LIMITS.defaultLength)) {
    throw new SchemaInputError(`${path}.default must be null or a string of at most ${LIMITS.defaultLength} characters`);
  }
  if (typeof column.nullable !== "boolean") {
    throw new SchemaInputError(`${path}.nullable must be a boolean`);
  }
  return Object.freeze({
    name: identifier(column.name, `${path}.name`),
    type: normaliseType(column.type, `${path}.type`),
    nullable: column.nullable,
    default: defaultValue
  });
}

function normaliseIndex(raw, path, columnNames) {
  const index = assertRecord(raw, path, ["name", "columns", "unique"]);
  const columns = boundedArray(index.columns, `${path}.columns`, LIMITS.columnsPerTable)
    .map((value, offset) => identifier(value, `${path}.columns[${offset}]`));
  if (columns.length === 0) {
    throw new SchemaInputError(`${path}.columns must contain at least one column`);
  }
  for (const column of columns) {
    if (!columnNames.has(column)) {
      throw new SchemaInputError(`${path} references unknown column ${column}`);
    }
  }
  if (typeof index.unique !== "boolean") {
    throw new SchemaInputError(`${path}.unique must be a boolean`);
  }
  return Object.freeze({
    name: identifier(index.name, `${path}.name`),
    columns: Object.freeze(columns),
    unique: index.unique
  });
}

function normaliseTable(raw, path) {
  const table = assertRecord(raw, path, ["schema", "name", "rowEstimate", "columns", "indexes"]);
  const schemaName = identifier(table.schema ?? "public", `${path}.schema`);
  const tableName = identifier(table.name, `${path}.name`);
  const columns = boundedArray(table.columns, `${path}.columns`, LIMITS.columnsPerTable)
    .map((value, offset) => normaliseColumn(value, `${path}.columns[${offset}]`))
    .sort((left, right) => byCodeUnit(left.name, right.name));
  uniqueBy(columns, (column) => column.name, `${path}.columns`);
  const columnNames = new Set(columns.map((column) => column.name));
  const indexes = boundedArray(table.indexes ?? [], `${path}.indexes`, LIMITS.indexesPerTable)
    .map((value, offset) => normaliseIndex(value, `${path}.indexes[${offset}]`, columnNames))
    .sort((left, right) => byCodeUnit(left.name, right.name));
  uniqueBy(indexes, (index) => index.name, `${path}.indexes`);
  const rowEstimate = table.rowEstimate ?? null;
  if (rowEstimate !== null && (!Number.isSafeInteger(rowEstimate) || rowEstimate < 0)) {
    throw new SchemaInputError(`${path}.rowEstimate must be a non-negative safe integer or null`);
  }
  return Object.freeze({
    schema: schemaName,
    name: tableName,
    rowEstimate,
    columns: Object.freeze(columns),
    indexes: Object.freeze(indexes)
  });
}

function normaliseEnum(raw, path) {
  const enumValue = assertRecord(raw, path, ["schema", "name", "values"]);
  const values = boundedArray(enumValue.values, `${path}.values`, LIMITS.enumValues)
    .map((value, offset) => identifier(value, `${path}.values[${offset}]`));
  uniqueBy(values.map((value) => ({ value })), (item) => item.value, `${path}.values`);
  return Object.freeze({
    schema: identifier(enumValue.schema ?? "public", `${path}.schema`),
    name: identifier(enumValue.name, `${path}.name`),
    values: Object.freeze(values)
  });
}

export function parseSchema(input, source = "schema") {
  let raw;
  try {
    raw = typeof input === "string" ? JSON.parse(input) : input;
  } catch (error) {
    throw new SchemaInputError(`${source} is not valid JSON: ${error.message}`);
  }
  const document = assertRecord(raw, source, ["format", "dialect", "serverVersion", "tables", "enums"]);
  if (document.format !== "schema-shift.schema.v1") {
    throw new SchemaInputError(`${source}.format must be schema-shift.schema.v1`);
  }
  if (document.dialect !== "postgresql") {
    throw new SchemaInputError(`${source}.dialect must be postgresql`);
  }
  if (!Number.isInteger(document.serverVersion) || document.serverVersion < 11 || document.serverVersion > 99) {
    throw new SchemaInputError(`${source}.serverVersion must be an integer from 11 to 99`);
  }
  const tables = boundedArray(document.tables, `${source}.tables`, LIMITS.tables)
    .map((value, offset) => normaliseTable(value, `${source}.tables[${offset}]`))
    .sort((left, right) => byCodeUnit(`${left.schema}.${left.name}`, `${right.schema}.${right.name}`));
  uniqueBy(tables, (table) => `${table.schema}.${table.name}`, `${source}.tables`);
  const enums = boundedArray(document.enums ?? [], `${source}.enums`, LIMITS.enums)
    .map((value, offset) => normaliseEnum(value, `${source}.enums[${offset}]`))
    .sort((left, right) => byCodeUnit(`${left.schema}.${left.name}`, `${right.schema}.${right.name}`));
  uniqueBy(enums, (enumValue) => `${enumValue.schema}.${enumValue.name}`, `${source}.enums`);
  return Object.freeze({
    format: document.format,
    dialect: document.dialect,
    serverVersion: document.serverVersion,
    tables: Object.freeze(tables),
    enums: Object.freeze(enums)
  });
}
