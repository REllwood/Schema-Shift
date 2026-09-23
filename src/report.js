function safeInline(value) {
  return String(value).replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("\n", " ");
}

export function toMarkdown(assessment) {
  const lines = [
    "# Schema Shift assessment",
    "",
    `Structural result: ${assessment.equivalent ? "no structural changes" : `${assessment.operations.length} ordered change(s)`}.`,
    "",
    `Ruleset input: PostgreSQL ${assessment.currentServerVersion} to PostgreSQL ${assessment.proposedServerVersion}.`,
    ""
  ];
  if (assessment.findings.length === 0) {
    lines.push("The supplied fixtures are structurally equivalent.", "");
    return lines.join("\n");
  }
  assessment.findings.forEach((finding, index) => {
    lines.push(
      `## ${index + 1}. ${safeInline(finding.operation)} on \`${safeInline(finding.object)}\``,
      "",
      `Classification: ${finding.classification}; severity: ${finding.severity}; confidence: ${finding.confidence}.`,
      "",
      finding.consequence,
      "",
      "Evidence:",
      ""
    );
    for (const evidence of finding.evidence) {
      lines.push(`- ${safeInline(evidence.claim)} (${safeInline(evidence.source)}; ${evidence.kind})`);
    }
    lines.push("", `Next step: ${finding.nextStep}`, "");
  });
  lines.push("This report is static analysis of supplied metadata. It did not execute or apply a migration.", "");
  return lines.join("\n");
}

export function toText(assessment) {
  if (assessment.equivalent) {
    return "No structural changes. The supplied schemas are equivalent.";
  }
  const lines = [`${assessment.operations.length} ordered structural change(s):`];
  assessment.findings.forEach((finding, index) => {
    lines.push(
      `${index + 1}. [${finding.severity}/${finding.confidence}] ${finding.operation} ${finding.object}`,
      `   ${finding.consequence}`,
      `   Next: ${finding.nextStep}`
    );
  });
  lines.push("Static analysis only; no migration was executed or applied.");
  return lines.join("\n");
}
