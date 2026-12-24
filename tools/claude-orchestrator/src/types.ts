export type PhaseNumber = 0 | 1 | 2 | 3 | 4;

export interface WorkerSpec {
  id: string;
  phase: PhaseNumber;
  title: string;
  promptFile: string;
  ownedPaths: string[];
  maxTurns: number;
  maxBudgetUsd: number;
  runAppChecks: boolean;
}

export type WorkerStatus = 'pending' | 'running' | 'merged' | 'failed';

export interface WorkerRunRecord {
  id: string;
  status: WorkerStatus;
  branch: string;
  commitSha?: string;
  costUsd?: number;
  numTurns?: number;
  durationMs?: number;
  error?: string;
  updatedAt: string;
}

export interface OrchestratorState {
  runId: string;
  baseBranch: string;
  integrationBranch: string;
  startedAt: string;
  workers: Record<string, WorkerRunRecord>;
  phaseVerified: Record<number, boolean>;
}

export type CliPermissionMode = 'acceptEdits' | 'bypassPermissions';

export interface CliOptions {
  dryRun: boolean;
  phase?: PhaseNumber;
  worker?: string;
  resume: boolean;
  integrationBranch: string;
  baseBranch?: string;
  model: string;
  permissionMode: CliPermissionMode;
  maxBudgetUsd?: number;
  keepWorktrees: boolean;
  noVerify: boolean;
  autoFix: boolean;
  worktreeRoot: string;
  help: boolean;
}

export interface AgentRunResult {
  success: boolean;
  costUsd: number;
  numTurns: number;
  durationMs: number;
  summary: string;
  error?: string;
  logFile: string;
}
