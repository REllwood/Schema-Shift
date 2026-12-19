function mapBy(items, keyOf) {
  return new Map(items.map((item) => [keyOf(item), item]));
}

function byCodeUnit(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sameArray(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function operation(kind, object, before, after, table) {
  return { kind, object, before, after, table };
}

function evidenceFor(change, current, proposed) {
  const rowEstimate = change.table?.rowEstimate ?? null;
  const facts = [
    {
      kind: "fact",
      source: "structural comparison",
      claim: `${change.kind} was observed between the supplied schema fixtures`
    }
  ];
  if (rowEstimate !== null) {
    facts.push({
      kind: "fact",
      source: "current fixture rowEstimate",
      claim: `The affected table has an estimated ${rowEstimate} rows`
    });
  }
  facts.push({
    kind: "fact",
    source: "fixture metadata",
    claim: `Rules were evaluated for PostgreSQL ${current.serverVersion}; the proposed fixture declares PostgreSQL ${proposed.serverVersion}`
  });
  return facts;
}

function assess(change, current, proposed) {
  let ruleId = "SS-AMBIGUOUS-CHANGE";
  let classification = "ambiguous";
  let severity = "medium";
  let confidence = "medium";
  let consequence = "The operational consequence cannot be established from structural metadata alone.";
  let nextStep = "Review the generated operation and rehearse it against a disposable database with representative data.";

  if (change.kind === "table.added" || change.kind === "column.added.nullable") {
    ruleId = "SS-ADDITIVE";
    classification = "additive";
    severity = "low";
    confidence = "high";
    consequence = "The existing schema objects remain present, so the structural change is compatible with readers that ignore the new object.";
    nextStep = "Confirm deployment code does not require the new object before the schema change is available.";
  } else if (
    change.kind === "table.removed" ||
    change.kind === "column.removed" ||
    change.kind === "enum.removed" ||
    change.kind === "enum.emptied" ||
    change.kind === "enum.value.removed"
  ) {
    ruleId = "SS-DATA-LOSS";
    classification = "destructive";
    severity = "high";
    confidence = "high";
    consequence = "The proposed schema removes an object or accepted value and can make existing data or application behaviour unavailable.";
    nextStep = "Use an expand-and-contract deployment, retain the old shape through the compatibility window and verify a recoverable backup.";
  } else if (change.kind === "column.added.required") {
    ruleId = "SS-REQUIRED-COLUMN";
    classification = "ambiguous";
    severity = change.after.default === null ? "high" : "medium";
    confidence = "medium";
    consequence = change.after.default === null
      ? "Existing rows cannot satisfy the new required column without a separate backfill or transformation."
      : current.serverVersion >= 11
        ? "A constant default can avoid a table rewrite on supported PostgreSQL versions, but the lock and application compatibility window still require review."
        : "The default may require rewriting existing rows; fixture metadata is not enough to estimate the duration.";
    nextStep = "Add the column as nullable, backfill in bounded batches, deploy compatible application code, then validate and enforce the constraint.";
  } else if (change.kind === "column.type.changed") {
    ruleId = "SS-TYPE-CHANGE";
    classification = "ambiguous";
    severity = "high";
    confidence = "medium";
    consequence = "A type change may rewrite the table or reject values; cast behaviour and data distribution are not present in the fixtures.";
    nextStep = "Introduce a new column, dual-write, backfill with an explicit cast and switch readers before removing the old column.";
  } else if (change.kind === "column.nullability.tightened") {
    ruleId = "SS-NOT-NULL";
    classification = "ambiguous";
    severity = "medium";
    confidence = "high";
    consequence = "The constraint must account for existing null values and can require validation work while writes continue.";
    nextStep = "Measure existing nulls, backfill, add a separately validated constraint where appropriate, then enforce not-null.";
  } else if (change.kind === "column.nullability.loosened") {
    ruleId = "SS-NULLABILITY-LOOSENED";
    classification = "ambiguous";
    severity = "medium";
    confidence = "high";
    consequence = "The database can accept nulls that existing readers may not handle even though the structural constraint is less restrictive.";
    nextStep = "Deploy null-tolerant readers before writers begin storing null values.";
  } else if (change.kind === "column.default.changed") {
    ruleId = "SS-DEFAULT-CHANGE";
    classification = "ambiguous";
    severity = "medium";
    confidence = "medium";
    consequence = "New writes can observe different values while older application versions remain active.";
    nextStep = "Confirm both application versions tolerate the old and new defaults throughout deployment.";
  } else if (change.kind === "index.removed") {
    ruleId = "SS-INDEX-REMOVAL";
    classification = "destructive";
    severity = "medium";
    confidence = "medium";
    consequence = "Queries may lose an access path; workload evidence is not included in a structural fixture.";
    nextStep = "Check representative query plans and production-like workload evidence before removal.";
  } else if (change.kind === "index.added") {
    ruleId = "SS-INDEX-BUILD";
    classification = "additive";
    severity = "medium";
    confidence = "medium";
    consequence = "Building an index can consume I/O and acquire locks; the fixture does not describe the intended build strategy.";
    nextStep = "Choose an online or concurrent build strategy deliberately and monitor it on representative data.";
  } else if (change.kind === "index.changed") {
    ruleId = "SS-INDEX-REPLACEMENT";
    classification = "ambiguous";
    severity = "medium";
    confidence = "high";
    consequence = "Replacing an index can temporarily remove a query access path or uniqueness guarantee.";
    nextStep = "Create and validate the replacement before removing the existing index.";
  } else if (change.kind === "enum.value.added") {
    ruleId = "SS-ENUM-ADDITION";
    classification = "additive";
    severity = "low";
    confidence = "high";
    consequence = "The database accepts an additional value, but older application code may not handle it.";
    nextStep = "Deploy readers that tolerate the value before writers begin using it.";
  } else if (change.kind === "enum.added") {
    ruleId = "SS-ENUM-CREATED";
    classification = "additive";
    severity = "low";
    confidence = "high";
    consequence = "A new enum type is introduced without removing an existing schema object.";
    nextStep = "Create the enum before deploying schema objects or writers that depend on it.";
  } else if (change.kind === "enum.values.reordered") {
    ruleId = "SS-ENUM-ORDER";
    classification = "ambiguous";
    severity = "medium";
    confidence = "high";
    consequence = "Enum ordering changed, which can alter comparisons and ordering even when the accepted value set is unchanged.";
    nextStep = "Audit enum comparisons and ordering, then rehearse an explicit replacement strategy.";
  }

  return {
    ruleId,
    object: change.object,
    operation: change.kind,
    classification,
    severity,
    confidence,
    consequence,
    evidence: evidenceFor(change, current, proposed),
    nextStep
  };
}

function tableChanges(current, proposed) {
  const changes = [];
  const currentTables = mapBy(current.tables, (table) => `${table.schema}.${table.name}`);
  const proposedTables = mapBy(proposed.tables, (table) => `${table.schema}.${table.name}`);
  const keys = [...new Set([...currentTables.keys(), ...proposedTables.keys()])].sort();
  for (const key of keys) {
    const before = currentTables.get(key);
    const after = proposedTables.get(key);
    if (!before) {
      changes.push(operation("table.added", key, null, after, after));
      continue;
    }
    if (!after) {
      changes.push(operation("table.removed", key, before, null, before));
      continue;
    }
    const currentColumns = mapBy(before.columns, (column) => column.name);
    const proposedColumns = mapBy(after.columns, (column) => column.name);
    const columnNames = [...new Set([...currentColumns.keys(), ...proposedColumns.keys()])].sort();
    for (const name of columnNames) {
      const oldColumn = currentColumns.get(name);
      const newColumn = proposedColumns.get(name);
      const object = `${key}.${name}`;
      if (!oldColumn) {
        changes.push(operation(newColumn.nullable ? "column.added.nullable" : "column.added.required", object, null, newColumn, before));
      } else if (!newColumn) {
        changes.push(operation("column.removed", object, oldColumn, null, before));
      } else {
        if (oldColumn.type !== newColumn.type) {
          changes.push(operation("column.type.changed", object, oldColumn, newColumn, before));
        }
        if (oldColumn.nullable && !newColumn.nullable) {
          changes.push(operation("column.nullability.tightened", object, oldColumn, newColumn, before));
        } else if (!oldColumn.nullable && newColumn.nullable) {
          changes.push(operation("column.nullability.loosened", object, oldColumn, newColumn, before));
        }
        if (oldColumn.default !== newColumn.default) {
          changes.push(operation("column.default.changed", object, oldColumn, newColumn, before));
        }
      }
    }
    const currentIndexes = mapBy(before.indexes, (index) => index.name);
    const proposedIndexes = mapBy(after.indexes, (index) => index.name);
    const indexNames = [...new Set([...currentIndexes.keys(), ...proposedIndexes.keys()])].sort();
    for (const name of indexNames) {
      const oldIndex = currentIndexes.get(name);
      const newIndex = proposedIndexes.get(name);
      const object = `${key}.${name}`;
      if (!oldIndex) {
        changes.push(operation("index.added", object, null, newIndex, before));
      } else if (!newIndex) {
        changes.push(operation("index.removed", object, oldIndex, null, before));
      } else if (oldIndex.unique !== newIndex.unique || !sameArray(oldIndex.columns, newIndex.columns)) {
        changes.push(operation("index.changed", object, oldIndex, newIndex, before));
      }
    }
  }
  return changes;
}

function enumChanges(current, proposed) {
  const changes = [];
  const oldEnums = mapBy(current.enums, (item) => `${item.schema}.${item.name}`);
  const newEnums = mapBy(proposed.enums, (item) => `${item.schema}.${item.name}`);
  const keys = [...new Set([...oldEnums.keys(), ...newEnums.keys()])].sort();
  for (const key of keys) {
    const before = oldEnums.get(key);
    const after = newEnums.get(key);
    if (!before) {
      changes.push(operation("enum.added", key, null, after, null));
      continue;
    }
    if (!after) {
      changes.push(operation("enum.removed", key, before, null, null));
      continue;
    }
    const oldValues = new Set(before?.values ?? []);
    const newValues = new Set(after?.values ?? []);
    for (const value of [...newValues].filter((item) => !oldValues.has(item)).sort()) {
      changes.push(operation("enum.value.added", `${key}.${value}`, null, value, null));
    }
    for (const value of [...oldValues].filter((item) => !newValues.has(item)).sort()) {
      changes.push(operation("enum.value.removed", `${key}.${value}`, value, null, null));
    }
    if (before.values.length > 0 && after.values.length === 0) {
      changes.push(operation("enum.emptied", key, before.values, after.values, null));
    }
    const oldCommonOrder = before.values.filter((value) => newValues.has(value));
    const newCommonOrder = after.values.filter((value) => oldValues.has(value));
    if (
      oldCommonOrder.length > 1 &&
      !sameArray(oldCommonOrder, newCommonOrder)
    ) {
      changes.push(
        operation(
          "enum.values.reordered",
          key,
          before.values,
          after.values,
          null
        )
      );
    }
  }
  return changes;
}

export function compareSchemas(current, proposed) {
  const changes = [...tableChanges(current, proposed), ...enumChanges(current, proposed)]
    .sort((left, right) => byCodeUnit(left.object, right.object) || byCodeUnit(left.kind, right.kind));
  const operations = changes.map(({ table, ...change }) => change);
  const findings = changes.map((change) => assess(change, current, proposed));
  return {
    format: "schema-shift.assessment.v1",
    dialect: "postgresql",
    currentServerVersion: current.serverVersion,
    proposedServerVersion: proposed.serverVersion,
    equivalent: operations.length === 0,
    operations,
    findings
  };
}
