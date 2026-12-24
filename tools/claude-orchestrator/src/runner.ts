import fs from 'node:fs';
import path from 'node:path';
import { query, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentRunResult, CliPermissionMode, WorkerSpec } from './types.js';

const DEFAULT_ALLOWED_TOOLS = [
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Glob',
  'Grep',
  'Bash',
];

function buildPermissionOptions(permissionMode: CliPermissionMode): Partial<Options> {
  if (permissionMode === 'bypassPermissions') {
    return {
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
    };
  }
  return {
    permissionMode: 'acceptEdits',
    allowedTools: DEFAULT_ALLOWED_TOOLS,
  };
}

function summarizeAssistantMessage(message: SDKMessage): string[] {
  if (message.type !== 'assistant') return [];
  const lines: string[] = [];
  const content = message.message?.content;
  if (!Array.isArray(content)) return [];

  for (const block of content) {
    if (block.type === 'tool_use') {
      const input = (block.input ?? {}) as Record<string, unknown>;
      const target =
        typeof input.file_path === 'string'
          ? input.file_path
          : typeof input.path === 'string'
            ? input.path
            : typeof input.command === 'string'
              ? input.command.slice(0, 90)
              : typeof input.pattern === 'string'
                ? input.pattern
                : '';
      lines.push(`tool:${block.name}${target ? ` -> ${target}` : ''}`);
    } else if (block.type === 'text' && typeof block.text === 'string') {
      const snippet = block.text.replace(/\s+/g, ' ').trim().slice(0, 140);
      if (snippet) lines.push(`text: ${snippet}`);
    }
  }
  return lines;
}

async function executeQuery(params: {
  label: string;
  prompt: string;
  cwd: string;
  model: string;
  permissionMode: CliPermissionMode;
  maxTurns: number;
  maxBudgetUsd: number;
  logFile: string;
}): Promise<AgentRunResult> {
  fs.mkdirSync(path.dirname(params.logFile), { recursive: true });
  const logStream = fs.createWriteStream(params.logFile, { flags: 'a', encoding: 'utf8' });

  const writeLog = (line: string) => {
    logStream.write(`[${new Date().toISOString()}] ${line}\n`);
  };

  writeLog(`START label=${params.label} cwd=${params.cwd} model=${params.model} maxTurns=${params.maxTurns} maxBudgetUsd=${params.maxBudgetUsd}`);
  console.log(`[${params.label}] started (model=${params.model}, budget=$${params.maxBudgetUsd.toFixed(2)})`);

  let costUsd = 0;
  let numTurns = 0;
  let durationMs = 0;
  let summary = '';
  let success = false;
  let errorMessage: string | undefined;

  try {
    const options: Options = {
      cwd: params.cwd,
      ...(params.model && params.model !== 'default' ? { model: params.model } : {}),
      maxTurns: params.maxTurns,
      maxBudgetUsd: params.maxBudgetUsd,
      settingSources: ['project'],
      ...buildPermissionOptions(params.permissionMode),
    };

    for await (const message of query({ prompt: params.prompt, options })) {
      logStream.write(`${JSON.stringify(message)}\n`);

      if (message.type === 'assistant') {
        const summaries = summarizeAssistantMessage(message);
        for (const s of summaries) {
          if (s.startsWith('tool:')) {
            console.log(`[${params.label}] ${s}`);
          }
        }
      } else if (message.type === 'result') {
        costUsd = message.total_cost_usd ?? 0;
        numTurns = message.num_turns ?? 0;
        durationMs = message.duration_ms ?? 0;

        if (message.subtype === 'success') {
          success = !message.is_error;
          summary = message.result || '';
          if (message.is_error) {
            errorMessage = message.result || 'Agent returned error result';
          }
        } else {
          success = false;
          const details = Array.isArray(message.errors) ? message.errors.join('; ') : '';
          errorMessage = `${message.subtype}${details ? `: ${details}` : ''}`;
          summary = errorMessage;
        }
      }
    }

    const statusText = success ? 'DONE' : `FAILED (${errorMessage || 'unknown'})`;
    writeLog(`${statusText} cost=$${costUsd.toFixed(4)} turns=${numTurns} durationMs=${durationMs}`);
    console.log(
      `[${params.label}] ${statusText} | turns=${numTurns} | cost=$${costUsd.toFixed(4)} | ${(durationMs / 1000).toFixed(1)}s`
    );

    return {
      success,
      costUsd,
      numTurns,
      durationMs,
      summary,
      error: errorMessage,
      logFile: params.logFile,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    writeLog(`EXCEPTION ${msg}`);
    console.error(`[${params.label}] EXCEPTION: ${msg}`);
    return {
      success: false,
      costUsd,
      numTurns,
      durationMs,
      summary: msg,
      error: msg,
      logFile: params.logFile,
    };
  } finally {
    await new Promise<void>((resolve) => logStream.end(resolve));
  }
}

export async function runWorkerAgent(params: {
  worker: WorkerSpec;
  promptsDir: string;
  worktreePath: string;
  workerBranch: string;
  integrationBranch: string;
  model: string;
  permissionMode: CliPermissionMode;
  maxBudgetOverride?: number;
  logFile: string;
}): Promise<AgentRunResult> {
  const sharedRules = fs.readFileSync(path.join(params.promptsDir, '_shared-rules.md'), 'utf8');
  const taskPrompt = fs.readFileSync(path.join(params.promptsDir, params.worker.promptFile), 'utf8');

  const runtimeHeader = [
    '# Dynamic Execution Context',
    `- Worker ID: \`${params.worker.id}\``,
    `- Phase: \`${params.worker.phase}\``,
    `- Worktree Directory (cwd): \`${params.worktreePath}\``,
    `- Worker Branch: \`${params.workerBranch}\``,
    `- Target Integration Branch: \`${params.integrationBranch}\``,
    `- Owned Paths (strict scope — do NOT edit files outside these):`,
    ...params.worker.ownedPaths.map((p) => `  - \`${p}\``),
    '',
    'When finished, ensure your changes are committed cleanly on your worker branch (do not push or switch branches).',
    'Provide a concise final summary listing: modified/created files, tests added & results, and any cross-worker notes.',
    '',
    '---',
    '',
  ].join('\n');

  const fullPrompt = `${runtimeHeader}${sharedRules}\n\n---\n\n${taskPrompt}`;

  return executeQuery({
    label: params.worker.id,
    prompt: fullPrompt,
    cwd: params.worktreePath,
    model: params.model,
    permissionMode: params.permissionMode,
    maxTurns: params.worker.maxTurns,
    maxBudgetUsd: params.maxBudgetOverride ?? params.worker.maxBudgetUsd,
    logFile: params.logFile,
  });
}

export async function runMergeConflictAgent(params: {
  repoRoot: string;
  workerBranch: string;
  integrationBranch: string;
  conflictedFiles: string[];
  model: string;
  permissionMode: CliPermissionMode;
  logFile: string;
}): Promise<AgentRunResult> {
  const prompt = [
    `# Merge Conflict Resolution`,
    `A git merge of branch \`${params.workerBranch}\` into \`${params.integrationBranch}\` has conflicts.`,
    `Conflicted files:`,
    ...params.conflictedFiles.map((f) => `- \`${f}\``),
    '',
    `Instructions:`,
    `1. Inspect each conflicted file and resolve all conflict markers cleanly, preserving changes from BOTH branches.`,
    `2. Do NOT discard legitimate security fixes, tests, or feature upgrades from either side.`,
    `3. Stage all resolved files (\`git add\`) and complete the merge commit (\`git commit --no-edit\`).`,
    `4. Do NOT abort the merge unless resolution is genuinely impossible; do NOT push.`,
  ].join('\n');

  return executeQuery({
    label: `conflict-${params.workerBranch.split('/').pop() || 'merge'}`,
    prompt,
    cwd: params.repoRoot,
    model: params.model,
    permissionMode: params.permissionMode,
    maxTurns: 25,
    maxBudgetUsd: 2.0,
    logFile: params.logFile,
  });
}

export async function runPhaseFixerAgent(params: {
  repoRoot: string;
  phase: number;
  integrationBranch: string;
  failedStep: string;
  commandOutput: string;
  model: string;
  permissionMode: CliPermissionMode;
  logFile: string;
}): Promise<AgentRunResult> {
  const truncatedOutput = params.commandOutput.slice(-12000);
  const prompt = [
    `# Phase ${params.phase} Verification Gate Fix`,
    `Branch: \`${params.integrationBranch}\``,
    `Failed step: \`${params.failedStep}\` (at repository root)`,
    '',
    `Make the minimal surgical fix required so \`npm run db:generate\`, \`npm run typecheck\`, \`npm run lint\`, \`npm test\`, and \`npm run build\` all pass cleanly.`,
    `Do NOT suppress ESLint/TypeScript errors with \`@ts-ignore\` or disable rules, and do NOT revert phase features.`,
    `After fixing, verify the failing command passes and commit your fix cleanly on \`${params.integrationBranch}\`.`,
    '',
    `## Captured Command Output (tail)`,
    '```text',
    truncatedOutput,
    '```',
  ].join('\n');

  return executeQuery({
    label: `phase-${params.phase}-fixer`,
    prompt,
    cwd: params.repoRoot,
    model: params.model,
    permissionMode: params.permissionMode,
    maxTurns: 35,
    maxBudgetUsd: 3.0,
    logFile: params.logFile,
  });
}
