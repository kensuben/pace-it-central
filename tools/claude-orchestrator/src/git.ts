import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export function getRepoRoot(startDir: string): string {
  return git(['rev-parse', '--show-toplevel'], startDir);
}

export function getCurrentBranch(cwd: string): string {
  return git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
}

export function getHeadSha(cwd: string): string {
  return git(['rev-parse', 'HEAD'], cwd);
}

export function isWorkingTreeClean(cwd: string): boolean {
  const output = git(['status', '--porcelain'], cwd);
  return output.length === 0;
}

export function getStatusShort(cwd: string): string {
  return git(['status', '--short'], cwd);
}

export function branchExists(cwd: string, branchName: string): boolean {
  try {
    git(['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`], cwd);
    return true;
  } catch {
    return false;
  }
}

export function ensureIntegrationBranch(
  repoRoot: string,
  integrationBranch: string,
  baseBranch: string
): void {
  if (branchExists(repoRoot, integrationBranch)) {
    git(['checkout', integrationBranch], repoRoot);
  } else {
    git(['checkout', '-b', integrationBranch, baseBranch], repoRoot);
  }
}

export function createWorktree(
  repoRoot: string,
  worktreePath: string,
  workerBranch: string,
  startPoint: string
): void {
  if (fs.existsSync(worktreePath)) {
    try {
      git(['worktree', 'remove', '--force', worktreePath], repoRoot);
    } catch {
      fs.rmSync(worktreePath, { recursive: true, force: true });
    }
  }
  try {
    git(['worktree', 'prune'], repoRoot);
  } catch {
    // Non-fatal
  }

  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });

  if (branchExists(repoRoot, workerBranch)) {
    git(['worktree', 'add', worktreePath, workerBranch], repoRoot);
  } else {
    git(['worktree', 'add', '-b', workerBranch, worktreePath, startPoint], repoRoot);
  }
}

export function removeWorktree(repoRoot: string, worktreePath: string): void {
  if (!fs.existsSync(worktreePath)) {
    try {
      git(['worktree', 'prune'], repoRoot);
    } catch {
      // Non-fatal
    }
    return;
  }
  try {
    git(['worktree', 'remove', '--force', worktreePath], repoRoot);
  } catch {
    fs.rmSync(worktreePath, { recursive: true, force: true });
    try {
      git(['worktree', 'prune'], repoRoot);
    } catch {
      // Non-fatal
    }
  }
}

export function deleteBranch(repoRoot: string, branchName: string, force = false): void {
  if (!branchExists(repoRoot, branchName)) return;
  try {
    git(['branch', force ? '-D' : '-d', branchName], repoRoot);
  } catch {
    // Non-fatal if branch is checked out elsewhere or unmerged
  }
}

export function hasUncommittedChanges(cwd: string): boolean {
  return !isWorkingTreeClean(cwd);
}

export function commitAll(cwd: string, message: string): boolean {
  if (!hasUncommittedChanges(cwd)) return false;
  git(['add', '-A'], cwd);
  git(['commit', '-m', message], cwd);
  return true;
}

export function getChangedFiles(worktreePath: string, baseRef: string): string[] {
  const output = git(['diff', '--name-only', `${baseRef}...HEAD`], worktreePath);
  if (!output) return [];
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function mergeBranch(
  repoRoot: string,
  workerBranch: string,
  message: string
): { merged: boolean; conflictedFiles: string[]; output: string } {
  try {
    const output = git(['merge', '--no-ff', '-m', message, workerBranch], repoRoot);
    return { merged: true, conflictedFiles: [], output };
  } catch (err) {
    const error = err as { stdout?: string; stderr?: string; message?: string };
    const output = [error.stdout, error.stderr, error.message].filter(Boolean).join('\n');
    let conflictedFiles: string[] = [];
    try {
      const conflicts = git(['diff', '--name-only', '--diff-filter=U'], repoRoot);
      conflictedFiles = conflicts
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      conflictedFiles = [];
    }
    return { merged: false, conflictedFiles, output };
  }
}

export function abortMerge(repoRoot: string): void {
  try {
    git(['merge', '--abort'], repoRoot);
  } catch {
    // Ignore if no merge is in progress
  }
}

export function hasMergeInProgress(repoRoot: string): boolean {
  const mergeHead = path.join(repoRoot, '.git', 'MERGE_HEAD');
  return fs.existsSync(mergeHead);
}
