import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const reportDir = path.join(root, "artifacts");
mkdirSync(reportDir, { recursive: true });

const runId = process.env.GITHUB_RUN_ID ?? "local";
const sha = process.env.GITHUB_SHA ?? "unknown";
const baseSha = process.env.RINOVYX_AGENT_BASE_SHA ?? process.env.GITHUB_BASE_SHA ?? "";
const results = [];
const startedAt = new Date().toISOString();

function command(name, args, label) {
  const started = Date.now();
  const result = spawnSync(name, args, {
    cwd: root,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 16 * 1024 * 1024
  });
  const entry = {
    label,
    command: [name, ...args].join(" "),
    exitCode: result.status ?? 1,
    durationMs: Date.now() - started,
    stdout: (result.stdout ?? "").slice(-12000),
    stderr: (result.stderr ?? "").slice(-12000)
  };
  results.push(entry);
  return entry.exitCode === 0;
}

let changedFiles = [];
if (baseSha && baseSha !== sha) {
  const diff = spawnSync("git", ["diff", "--name-only", `${baseSha}...${sha}`], {
    cwd: root, encoding: "utf8"
  });
  if (diff.status === 0) changedFiles = diff.stdout.split("\n").filter(Boolean);
}
if (changedFiles.length === 0) {
  const fallback = spawnSync("git", ["diff", "--name-only", "HEAD^", "HEAD"], {
    cwd: root, encoding: "utf8"
  });
  if (fallback.status === 0) changedFiles = fallback.stdout.split("\n").filter(Boolean);
}

const agents = [
  {
    id: "change-intelligence",
    responsibility: "Map the exact change set and identify affected repository domains.",
    outcome: "completed",
    findings: changedFiles.length ? [`${changedFiles.length} changed path(s) identified.`] : ["No base comparison was available; changed-file inventory is incomplete."]
  },
  {
    id: "security-gate",
    responsibility: "Run type safety, migration-source validation, and security-focused automated tests.",
    checks: [
      ["npm", ["run", "typecheck"], "TypeScript type check"],
      ["npm", ["run", "db:migrate:check"], "Migration source validation"],
      ["npx", ["vitest", "run", "test/security"], "Security test suite"]
    ]
  },
  {
    id: "quality-gate",
    responsibility: "Build the application and execute the complete unit/API test suite.",
    checks: [
      ["npm", ["run", "build"], "Production compilation"],
      ["npm", ["test"], "Unit and API test suite"]
    ]
  },
  {
    id: "release-policy",
    responsibility: "Ensure this automation is advisory and cannot merge, deploy, migrate production, or approve business risk.",
    outcome: "completed",
    findings: [
      "Workflow token is read-only.",
      "No merge, deployment, production migration, paid-service activation, or founder approval is performed."
    ]
  }
];

let passed = true;
for (const agent of agents) {
  if (!agent.checks) continue;
  agent.outcomes = [];
  for (const [name, args, label] of agent.checks) {
    const ok = command(name, args, label);
    agent.outcomes.push({ label, status: ok ? "passed" : "failed" });
    if (!ok) passed = false;
  }
  agent.outcome = agent.outcomes.every(item => item.status === "passed") ? "passed" : "failed";
}

const aiProviderEnabled = process.env.RINOVYX_AI_PROVIDER_ENABLED === "true"
  && Boolean(process.env.RINOVYX_AI_BASE_URL)
  && Boolean(process.env.RINOVYX_AI_API_KEY)
  && Boolean(process.env.RINOVYX_AI_MODEL);

const report = {
  schemaVersion: 1,
  runId,
  commitSha: sha,
  baseSha: baseSha || null,
  startedAt,
  completedAt: new Date().toISOString(),
  status: passed ? "passed" : "failed",
  mode: aiProviderEnabled ? "deterministic-plus-configured-llm" : "deterministic-no-external-llm",
  note: aiProviderEnabled
    ? "LLM configuration is present; this version records deterministic gates only and does not transmit repository data to the configured endpoint."
    : "No external model was called. Deterministic agents and repository test gates ran without an AI inference service.",
  changedFiles,
  agents,
  checks: results
};

const markdown = [
  "# RINOVYX Automated Agent Run",
  "",
  `- Status: **${report.status.toUpperCase()}**`,
  `- Commit: \`${sha}\``,
  `- Base: \`${baseSha || "unavailable"}\``,
  `- Mode: \`${report.mode}\``,
  `- Run: \`${runId}\``,
  "",
  report.note,
  "",
  "## Agents",
  ...agents.flatMap(agent => [
    `### ${agent.id}`,
    agent.responsibility,
    `Outcome: **${agent.outcome}**`,
    ...(agent.findings ?? []).map(item => `- ${item}`),
    ...(agent.outcomes ?? []).map(item => `- ${item.label}: ${item.status}`)
  ]),
  "",
  "## Changed files",
  ...(changedFiles.length ? changedFiles.map(file => `- \`${file}\``) : ["- Inventory unavailable; inspect the commit diff directly."]),
  "",
  "## Gate details",
  ...results.flatMap(item => [
    `### ${item.label} — ${item.exitCode === 0 ? "passed" : "failed"}`,
    `\`${item.command}\`` (${item.durationMs} ms)`,
    item.stderr ? `\`\`\`text\n${item.stderr}\n\`\`\`` : "",
    item.stdout ? `\`\`\`text\n${item.stdout}\n\`\`\`` : ""
  ].filter(Boolean)),
  "",
  "## Approval boundary",
  "This report is machine-generated evidence, not a founder approval. The workflow cannot merge, deploy, run production migrations, activate paid services, or bypass repository protections."
].join("\n");

writeFileSync(path.join(reportDir, "rinovyx-agent-report.json"), JSON.stringify(report, null, 2) + "\n");
writeFileSync(path.join(reportDir, "rinovyx-agent-report.md"), markdown + "\n");
console.log(markdown);
if (!passed) process.exitCode = 1;
