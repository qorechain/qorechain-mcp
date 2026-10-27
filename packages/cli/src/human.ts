// SPDX-License-Identifier: Apache-2.0
//
// Plain-text rendering of a tool output for terminals. Machine output is
// --json, which prints the tool output unchanged.

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "-";
  if (typeof v === "string") return v === "" ? '""' : v;
  return String(v);
}

function isScalar(v: unknown): boolean {
  return v === null || typeof v !== "object";
}

export function renderHuman(value: unknown, indent = 0): string {
  const pad = "  ".repeat(indent);
  if (isScalar(value)) return `${pad}${scalar(value)}`;
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}(none)`;
    if (value.every(isScalar)) return value.map((v) => `${pad}- ${scalar(v)}`).join("\n");
    return value
      .map((v) => {
        const body = renderHuman(v, indent + 1).replace(/^\s+/, "");
        return `${pad}- ${body}`;
      })
      .join("\n");
  }
  const lines: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isScalar(v)) lines.push(`${pad}${k}: ${scalar(v)}`);
    else if (Array.isArray(v) && v.length === 0) lines.push(`${pad}${k}: (none)`);
    else if (Array.isArray(v) && v.every(isScalar) && v.join(", ").length <= 80) lines.push(`${pad}${k}: ${v.map(scalar).join(", ")}`);
    else lines.push(`${pad}${k}:\n${renderHuman(v, indent + 1)}`);
  }
  return lines.join("\n");
}
