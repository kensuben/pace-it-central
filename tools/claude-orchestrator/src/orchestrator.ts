import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  abortMerge,
  commitAll,
  createWorktree,
  deleteBranch,
  ensureIntegrationBranch,
  getChangedFiles,
  getCurrentBranch,
  getHeadSha,
  getRepoRoot,
  getStatusShort,
  hasMergeInProgress,
  isWorkingTreeClean,
  mergeBranch,
  removeWorktree,
} from './git.js';
import {
  ALL_PHASES,
  PHASE_DESCRIPTIONS,
  WORKERS,
  getWorkerById,
  getWorkersForPhase,
  pathMatchesAnyPattern,
  validatePlan,
} from './plan.js';
import { runMergeConflictAgent, runPhaseFixerAgent, runWorkerAgent } from './runner.js';
import type {
  CliOptions,
  CliPermissionMode,
  OrchestratorState,
  PhaseNumber,
  WorkerSpec,
} from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ORCHESTRATOR_ROOT = path.resolve(__dirname, '..');
const PROMPTS_DIR = path.join(ORCHESTRATOR_ROOT, 'prompts');
const LOGS_DIR = path.join(ORCHESTRATOR_ROOT, 'logs');
const STATE_FILE = path.join(ORCHESTRATOR_ROOT, 'state.json');

const CI_VERIFY_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL:
    process.env.DATABASE_URL ||
    'postgresql://pace:pace_dev_password@127.0.0.1:55432/pace_digital_twin?schema=public',
  JWT_SECRET:
    process.env.JWT_SECRET || 'ci-only-jwt-secret-that-is-at-least-thirty-two-chars',
  ENCRYPTION_KEY:
    process.env.ENCRYPTION_KEY || 'ci-only-encryption-key-at-least-thirty-two-chars',
  INITIAL_ADMIN_PASSWORD: process.env.INITIAL_ADMIN_PASSWORD || 'ci-only-admin-password',
  ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN || 'http://127.0.0.1:3000',
  APP_ENV: process.env.APP_ENV || 'test',
  DEMO_MODE: process.env.DEMO_MODE || 'false',
};

function printHelp(): void {
  console.log(`
PACE IT Central Management — Claude Agent SDK Orchestrator

Usage:
  npm run orchestrate -- [options]
  npm run dry-run

Options:
  --dry-run                       Validate plan, git status, and print 5-phase DAG (no API calls)
  --phase <0-4>                   Run only a specific phase
  --worker <id>                   Run only a specific worker (e.g. 1b-vigil-ai-engine)
  --resume                        Resume from tools/claude-orchestrator/state.json
  --branch <name>                 Integration branch name (default: feat/it-central-platform)
  --base <name>                   Base branch to branch from (default: current branch)
  --model <id>                    Claude model alias or ID (default: sonnet; aliases: sonnet, opus, default)
  --permission-mode <mode>        acceptEdits (default) | bypassPermissions
  --max-budget <usd>              Override maxBudgetUsd per worker
  --keep-worktrees                Keep worker git worktrees & branches after merge
  --no-verify                     Skip post-phase db:generate/typecheck/lint/test/build gate
  --no-auto-fix                   Disable automatic conflict-resolution & phase-fixer agents
  --worktree-root <path>          Root folder for isolated worker worktrees
  --help                          Show this help message
`);
}

function parseArgs(argv: string[], repoRoot: string): CliOptions {
  const defaultWorktreeRoot = path.join(path.dirname(repoRoot), '.pace-it-central-worktrees');
  const opts: CliOptions = {
    dryRun: false,
    resume: false,
    integrationBranch: 'feat/it-central-platform',
    model: process.env.CLAUDE_MODEL || 'sonnet',
    permissionMode: 'acceptEdits',
    keepWorktrees: false,
    noVerify: false,
    autoFix: true,
    worktreeRoot: defaultWorktreeRoot,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--resume':
        opts.resume = true;
        break;
      case '--keep-worktrees':
        opts.keepWorktrees = true;
        break;
      case '--no-verify':
        opts.noVerify = true;
        break;
      case '--no-auto-fix':
        opts.autoFix = false;
        break;
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--phase': {
        const val = Number(argv[++i]);
        if (!Number.isInteger(val) || val < 0 || val > 4) {
          throw new Error(`Invalid --phase value: ${String(val)} (expected 0..4)`);
        }
        opts.phase = val as PhaseNumber;
        break;
      }
      case '--worker': {
        const val = argv[++i];
        if (!val || !getWorkerById(val)) {
          throw new Error(
            `Unknown --worker "${val}". Valid IDs: ${WORKERS.map((w) => w.id).join(', ')}`
          );
        }
        opts.worker = val;
        break;
      }
      case '--branch': {
        const val = argv[++i];
        if (!val) throw new Error('--branch requires a branch name');
        opts.integrationBranch = val;
        break;
      }
      case '--base': {
        const val = argv[++i];
        if (!val) throw new Error('--base requires a branch name');
        opts.baseBranch = val;
        break;
      }
      case '--model': {
        const val = argv[++i];
        if (!val) throw new Error('--model requires a model identifier');
        opts.model = val;
        break;
      }
      case '--permission-mode': {
        const val = argv[++i] as CliPermissionMode;
        if (val !== 'acceptEdits' && val !== 'bypassPermissions') {
          throw new Error(`Invalid --permission-mode: ${val} (use acceptEdits or bypassPermissions)`);
        }
        opts.permissionMode = val;
        break;
      }
      case '--max-budget': {
        const val = Number(argv[++i]);
        if (!Number.isFinite(val) || val <= 0) {
          throw new Error(`Invalid --max-budget: ${String(val)} (must be positive number)`);
        }
        opts.maxBudgetUsd = val;
        break;
      }
      case '--worktree-root': {
        const val = argv[++i];
        if (!val) throw new Error('--worktree-root requires a path');
        opts.worktreeRoot = path.resolve(val);
        break;
      }
      default:
        throw new Error(`Unknown option: ${arg} (use --help to see available options)`);
    }
  }

  return opts;
}

function loadOrCreateState(opts: CliOptions, repoRoot: string): OrchestratorState {
  if (opts.resume && fs.existsSync(STATE_FILE)) {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as OrchestratorState;
    console.log(`Resuming run ${parsed.runId} on integration branch ${parsed.integrationBranch}`);
    return parsed;
  }

  const baseBranch = opts.baseBranch || getCurrentBranch(repoRoot);
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const state: OrchestratorState = {
    runId,
    baseBranch,
    integrationBranch: opts.integrationBranch,
    startedAt: new Date().toISOString(),
    workers: {},
    phaseVerified: {},
  };

  for (const w of WORKERS) {
    state.workers[w.id] = {
      id: w.id,
      status: 'pending',
      branch: `orch/${w.id}`,
      updatedAt: new Date().toISOString(),
    };
  }
  return state;
}

function saveState(state: OrchestratorState): void {
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, STATE_FILE);
}

function checkBinaryAvailable(name: string): string | null {
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(cmd, [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out.split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}

function runAppVerification(
  repoRoot: string,
  phase: PhaseNumber
): { ok: boolean; failedStep?: string; output: string } {
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const nodeModulesExists = fs.existsSync(path.join(repoRoot, 'node_modules'));

  const steps: Array<{ label: string; args: string[] }> = [];
  if (!nodeModulesExists || phase === 0) {
    steps.push({ label: 'npm ci', args: ['ci'] });
  }
  steps.push(
    { label: 'npm run db:generate', args: ['run', 'db:generate'] },
    { label: 'npm run typecheck', args: ['run', 'typecheck'] },
    { label: 'npm run lint', args: ['run', 'lint'] },
    { label: 'npm test', args: ['test'] },
    { label: 'npm run build', args: ['run', 'build'] }
  );

  let combinedOutput = '';
  for (const step of steps) {
    console.log(`\n[verify phase ${phase}] Running: ${step.label}`);
    const result = spawnSync(npmBin, step.args, {
      cwd: repoRoot,
      env: CI_VERIFY_ENV,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      maxBuffer: 25 * 1024 * 1024,
    });

    const stepOut = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
    combinedOutput += `\n=== ${step.label} (exit=${result.status}) ===\n${stepOut}\n`;

    if (result.status !== 0) {
      console.error(`[verify phase ${phase}] FAILED at ${step.label} (exit=${result.status})`);
      if (stepOut) console.error(stepOut.slice(-4000));
      return { ok: false, failedStep: step.label, output: combinedOutput };
    }
    console.log(`[verify phase ${phase}] PASSED: ${step.label}`);
  }

  return { ok: true, output: combinedOutput };
}

function printDryRunReport(repoRoot: string, opts: CliOptions): void {
  const validation = validatePlan(PROMPTS_DIR);
  const currentBranch = getCurrentBranch(repoRoot);
  const clean = isWorkingTreeClean(repoRoot);
  const claudeBin = checkBinaryAvailable('claude');
  const totalBudget = WORKERS.reduce((sum, w) => sum + (opts.maxBudgetUsd ?? w.maxBudgetUsd), 0);

  console.log('=== PACE IT Central Management — Claude Agent SDK Orchestrator (DRY RUN) ===');
  console.log(`Repository Root:     ${repoRoot}`);
  console.log(`Current Branch:      ${currentBranch} (${clean ? 'clean' : 'DIRTY'})`);
  console.log(`Integration Branch:  ${opts.integrationBranch}`);
  console.log(`Worktree Root:       ${opts.worktreeRoot}`);
  console.log(`Model:               ${opts.model}`);
  console.log(`Permission Mode:     ${opts.permissionMode}`);
  console.log(`Claude CLI:          ${claudeBin || 'NOT FOUND (required if SDK delegates)'}`);
  console.log(`API Key Env:         ${process.env.ANTHROPIC_API_KEY ? 'SET' : 'not set (uses Claude CLI login if available)'}`);
  console.log(`Total Budget Cap:    $${totalBudget.toFixed(2)} across ${WORKERS.length} workers`);

  if (!clean) {
    console.log('\nUncommitted changes:');
    console.log(getStatusShort(repoRoot));
  }

  console.log('\n=== Execution DAG ===');
  for (const phase of ALL_PHASES) {
    const workers = getWorkersForPhase(phase);
    const mode = workers.length > 1 ? `PARALLEL (${workers.length} workers)` : 'SEQUENTIAL (1 worker)';
    console.log(`\nPhase ${phase} — ${mode}`);
    console.log(`  ${PHASE_DESCRIPTIONS[phase]}`);
    for (const w of workers) {
      const budget = opts.maxBudgetUsd ?? w.maxBudgetUsd;
      console.log(`  • ${w.id} | ${w.title}`);
      console.log(`      prompt: prompts/${w.promptFile} | turns: ${w.maxTurns} | budget: $${budget.toFixed(2)}`);
      console.log(`      scope:  ${w.ownedPaths.join(', ')}`);
    }
    if (!opts.noVerify) {
      console.log(`  [gate] ${phase === 0 ? 'npm ci -> ' : ''}npm run db:generate -> npm run typecheck -> npm run lint -> npm test -> npm run build`);
    }
  }

  console.log('\n=== Plan Validation ===');
  if (validation.ok) {
    console.log('OK: All prompt files exist and zero overlapping ownedPaths within parallel phases.');
  } else {
    console.error('FAILED:');
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
  }
}

function printSummaryTable(state: OrchestratorState): void {
  console.log('\n=== Orchestration Summary ===');
  console.log(`Run ID:             ${state.runId}`);
  console.log(`Integration Branch: ${state.integrationBranch}`);
  console.log('');
  console.log(
    `${'WORKER'.padEnd(30)} ${'STATUS'.padEnd(10)} ${'TURNS'.padEnd(7)} ${'COST'.padEnd(10)} BRANCH`
  );
  console.log('-'.repeat(84));

  let totalCost = 0;
  let totalTurns = 0;
  for (const w of WORKERS) {
    const rec = state.workers[w.id];
    const cost = rec?.costUsd ?? 0;
    const turns = rec?.numTurns ?? 0;
    totalCost += cost;
    totalTurns += turns;
    console.log(
      `${w.id.padEnd(30)} ${(rec?.status || 'pending').padEnd(10)} ${String(turns).padEnd(7)} $${cost.toFixed(4).padEnd(9)} ${rec?.branch || '-'}`
    );
  }
  console.log('-'.repeat(84));
  console.log(`${'TOTAL'.padEnd(30)} ${''.padEnd(10)} ${String(totalTurns).padEnd(7)} $${totalCost.toFixed(4)}`);
  console.log('\nNext step: review commits with `git log --oneline -n 25`, run `prisma migrate deploy` on PostgreSQL, and verify in browser.');
}

async function runSinglePhase(
  phase: PhaseNumber,
  phaseWorkers: WorkerSpec[],
  repoRoot: string,
  state: OrchestratorState,
  opts: CliOptions
): Promise<boolean> {
  const pendingWorkers = phaseWorkers.filter((w) => state.workers[w.id]?.status !== 'merged');
  if (pendingWorkers.length === 0) {
    console.log(`\nPhase ${phase}: all workers already merged.`);
  } else {
    console.log(`\n========================================`);
    console.log(`Phase ${phase}: launching ${pendingWorkers.length} worker(s)`);
    console.log(`  ${PHASE_DESCRIPTIONS[phase]}`);
    console.log(`========================================`);

    const startSha = getHeadSha(repoRoot);
    const prepared = pendingWorkers.map((worker) => {
      const worktreePath = path.join(opts.worktreeRoot, worker.id);
      const workerBranch = `orch/${worker.id}`;
      const logFile = path.join(LOGS_DIR, state.runId, `${worker.id}.log`);
      createWorktree(repoRoot, worktreePath, workerBranch, startSha);

      state.workers[worker.id] = {
        ...state.workers[worker.id],
        id: worker.id,
        status: 'running',
        branch: workerBranch,
        updatedAt: new Date().toISOString(),
      };
      return { worker, worktreePath, workerBranch, logFile };
    });
    saveState(state);

    const results = await Promise.allSettled(
      prepared.map((item) =>
        runWorkerAgent({
          worker: item.worker,
          promptsDir: PROMPTS_DIR,
          worktreePath: item.worktreePath,
          workerBranch: item.workerBranch,
          integrationBranch: state.integrationBranch,
          model: opts.model,
          permissionMode: opts.permissionMode,
          maxBudgetOverride: opts.maxBudgetUsd,
          logFile: item.logFile,
        })
      )
    );

    let phaseFailed = false;
    for (let i = 0; i < prepared.length; i += 1) {
      const { worker, worktreePath, workerBranch } = prepared[i];
      const settled = results[i];

      if (settled.status === 'rejected' || !settled.value.success) {
        const errText =
          settled.status === 'rejected'
            ? String(settled.reason)
            : settled.value.error || 'Worker failed';
        const val = settled.status === 'fulfilled' ? settled.value : undefined;
        state.workers[worker.id] = {
          id: worker.id,
          status: 'failed',
          branch: workerBranch,
          costUsd: val?.costUsd,
          numTurns: val?.numTurns,
          durationMs: val?.durationMs,
          error: errText,
          updatedAt: new Date().toISOString(),
        };
        saveState(state);
        console.error(`[${worker.id}] FAILED — keeping worktree at ${worktreePath} for inspection.`);
        phaseFailed = true;
        continue;
      }

      const res = settled.value;
      commitAll(worktreePath, `chore(${worker.id}): commit remaining worker changes`);

      const changedFiles = getChangedFiles(worktreePath, startSha);
      const outOfScope = changedFiles.filter((f) => !pathMatchesAnyPattern(f, worker.ownedPaths));
      if (outOfScope.length > 0) {
        console.warn(`[${worker.id}] WARNING: modified files outside ownedPaths:`);
        for (const f of outOfScope) console.warn(`    - ${f}`);
      }

      const mergeResult = mergeBranch(
        repoRoot,
        workerBranch,
        `merge(${worker.id}): ${worker.title}`
      );

      if (!mergeResult.merged) {
        console.warn(`[${worker.id}] Merge conflict detected in: ${mergeResult.conflictedFiles.join(', ') || '(see git output)'}`);
        if (opts.autoFix && hasMergeInProgress(repoRoot) && mergeResult.conflictedFiles.length > 0) {
          const conflictLog = path.join(LOGS_DIR, state.runId, `${worker.id}-conflict.log`);
          const conflictRes = await runMergeConflictAgent({
            repoRoot,
            workerBranch,
            integrationBranch: state.integrationBranch,
            conflictedFiles: mergeResult.conflictedFiles,
            model: opts.model,
            permissionMode: opts.permissionMode,
            logFile: conflictLog,
          });
          if (!conflictRes.success || hasMergeInProgress(repoRoot)) {
            abortMerge(repoRoot);
            state.workers[worker.id] = {
              id: worker.id,
              status: 'failed',
              branch: workerBranch,
              costUsd: res.costUsd + conflictRes.costUsd,
              numTurns: res.numTurns + conflictRes.numTurns,
              durationMs: res.durationMs + conflictRes.durationMs,
              error: `Merge conflict resolution failed: ${conflictRes.error || mergeResult.output}`,
              updatedAt: new Date().toISOString(),
            };
            saveState(state);
            phaseFailed = true;
            continue;
          }
          res.costUsd += conflictRes.costUsd;
          res.numTurns += conflictRes.numTurns;
          res.durationMs += conflictRes.durationMs;
        } else {
          abortMerge(repoRoot);
          state.workers[worker.id] = {
            id: worker.id,
            status: 'failed',
            branch: workerBranch,
            costUsd: res.costUsd,
            numTurns: res.numTurns,
            durationMs: res.durationMs,
            error: `Merge failed: ${mergeResult.output}`,
            updatedAt: new Date().toISOString(),
          };
          saveState(state);
          phaseFailed = true;
          continue;
        }
      }

      const mergedSha = getHeadSha(repoRoot);
      state.workers[worker.id] = {
        id: worker.id,
        status: 'merged',
        branch: workerBranch,
        commitSha: mergedSha,
        costUsd: res.costUsd,
        numTurns: res.numTurns,
        durationMs: res.durationMs,
        updatedAt: new Date().toISOString(),
      };
      saveState(state);
      console.log(`[${worker.id}] MERGED into ${state.integrationBranch} (${mergedSha.slice(0, 7)})`);

      if (!opts.keepWorktrees) {
        removeWorktree(repoRoot, worktreePath);
        deleteBranch(repoRoot, workerBranch, true);
      }
    }

    if (phaseFailed) {
      return false;
    }
  }

  const needsAppVerify = phaseWorkers.some((w) => w.runAppChecks);
  if (!opts.noVerify && needsAppVerify && !state.phaseVerified[phase]) {
    let verify = runAppVerification(repoRoot, phase);
    if (!verify.ok && opts.autoFix) {
      console.log(`[phase ${phase}] Running auto-fixer agent...`);
      const fixerLog = path.join(LOGS_DIR, state.runId, `phase-${phase}-fixer.log`);
      const fixerRes = await runPhaseFixerAgent({
        repoRoot,
        phase,
        integrationBranch: state.integrationBranch,
        failedStep: verify.failedStep || 'verification',
        commandOutput: verify.output,
        model: opts.model,
        permissionMode: opts.permissionMode,
        logFile: fixerLog,
      });
      if (!fixerRes.success) {
        console.error(`[phase ${phase}] Auto-fixer failed: ${fixerRes.error}`);
        return false;
      }
      verify = runAppVerification(repoRoot, phase);
    }

    if (!verify.ok) {
      console.error(`[phase ${phase}] Verification gate failed. Stopping before next phase.`);
      return false;
    }

    state.phaseVerified[phase] = true;
    saveState(state);
  }

  return true;
}

async function main(): Promise<void> {
  const repoRoot = getRepoRoot(ORCHESTRATOR_ROOT);
  const opts = parseArgs(process.argv.slice(2), repoRoot);

  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.dryRun) {
    printDryRunReport(repoRoot, opts);
    return;
  }

  const validation = validatePlan(PROMPTS_DIR);
  if (!validation.ok) {
    console.error('Plan validation failed:');
    for (const err of validation.errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  if (!isWorkingTreeClean(repoRoot)) {
    console.error('Working tree is not clean. Commit or stash changes before running the orchestrator:');
    console.error(getStatusShort(repoRoot));
    process.exit(1);
  }

  const state = loadOrCreateState(opts, repoRoot);
  ensureIntegrationBranch(repoRoot, state.integrationBranch, state.baseBranch);
  saveState(state);

  const phasesToRun: PhaseNumber[] = opts.worker
    ? [getWorkerById(opts.worker)!.phase]
    : opts.phase !== undefined
      ? [opts.phase]
      : ALL_PHASES;

  for (const phase of phasesToRun) {
    const workers = opts.worker
      ? [getWorkerById(opts.worker)!]
      : getWorkersForPhase(phase);

    const ok = await runSinglePhase(phase, workers, repoRoot, state, opts);
    if (!ok) {
      printSummaryTable(state);
      console.error(`\nStopped at Phase ${phase}. Inspect logs under ${path.join(LOGS_DIR, state.runId)} and re-run with --resume once resolved.`);
      process.exit(1);
    }
  }

  printSummaryTable(state);
}

main().catch((err) => {
  console.error('Orchestrator fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
