#!/usr/bin/env node
// GB2-4VGT9V: adapted from Kerf's verified cleanup command (KF-BFBT16).
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fullSha = /^[0-9a-f]{40}$/i;
const ticketSlug = /^(?:GB2|HS2)-[A-Z0-9]+$/;
const zeroSha = '0'.repeat(40);

function gitEnvironment() {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' };
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_PREFIX',
    'GIT_CONFIG',
    'GIT_CONFIG_COUNT',
    'GIT_CONFIG_PARAMETERS',
    'GIT_NAMESPACE',
  ]) {
    delete env[key];
  }
  return env;
}

export function command(binary, args, cwd, input, encoding = 'utf8') {
  const result = spawnSync(binary, args, {
    cwd,
    encoding,
    env: gitEnvironment(),
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

function requireProof(condition, reason) {
  if (!condition) throw new Error(reason);
}

function checked(run, binary, args, cwd, input) {
  const result = run(binary, args, cwd, input);
  requireProof(result.status === 0, result.stderr?.trim() || `${binary} ${args.join(' ')} failed`);
  return result.stdout.trim();
}

function git(run, cwd, ...args) {
  return checked(run, 'git', args, cwd);
}

function ancestor(run, project, commit, tip) {
  const result = run('git', ['merge-base', '--is-ancestor', commit, tip], project);
  requireProof(result.status === 0 || result.status === 1, result.stderr.trim() || 'cannot verify Git ancestry');
  return result.status === 0;
}

function field(frontmatter, name) {
  return new RegExp(`^${name}: (.+)$`, 'm').exec(frontmatter)?.[1];
}

function ticketGate(project, store, slug, run) {
  const checkout = JSON.parse(checked(run, 'hotsheet-cli', ['checkout', 'resolve', project], project));
  const source = checkout.sources?.find(
    (item) => item.provider === 'git' && existsSync(item.locator) && realpathSync(item.locator) === store,
  );
  requireProof(
    checkout.id && checkout.root && realpathSync(checkout.root) === project && source?.connection_id,
    'checkout does not own this exact Hot Sheet store',
  );

  const markdown = checked(run, 'hotsheet-cli', ['-C', store, 'show', slug], project);
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  requireProof(frontmatter, 'ticket frontmatter is unavailable');
  const native = field(frontmatter, 'id');
  requireProof(field(frontmatter, 'slug') === slug && /^[0-9A-Z]{26}$/.test(native ?? ''), 'ticket identity differs');
  requireProof(['completed', 'verified', 'archive'].includes(field(frontmatter, 'status')), 'ticket is not closed');
  requireProof(!field(frontmatter, 'claimed_by'), 'ticket has an active claim');

  const snapshot = JSON.parse(
    checked(run, 'hotsheet-cli', ['-C', store, 'coordination', '--project', project, 'status'], project),
  );
  requireProof(
    snapshot.state?.project_id === checkout.id && Array.isArray(snapshot.live_claims) && snapshot.state.assignments,
    'coordination status does not prove this checkout is idle',
  );
  const sameTicket = (value) => value?.connection_id === source.connection_id && value?.native_id === native;
  requireProof(!snapshot.live_claims.some((claim) => sameTicket(claim.ticket)), 'ticket has a live coordination claim');
  requireProof(
    !Object.values(snapshot.state.assignments).some((assignment) => sameTicket(assignment.ticket)),
    'coordinated assignments require their reviewed integration record',
  );

  const notes = /<!-- hotsheet:notes:begin -->([\s\S]*?)<!-- hotsheet:notes:end -->/.exec(markdown)?.[1] ?? '';
  const gate = [...notes.matchAll(/^CI gate commit: ([0-9a-f]{40})\r?$/gim)].at(-1)?.[1].toLowerCase();
  requireProof(gate, 'closed ticket has no recorded full CI gate commit');
  return gate;
}

function worktrees(project, run) {
  return git(run, project, 'worktree', 'list', '--porcelain', '-z')
    .split('\0\0')
    .filter(Boolean)
    .map((item) => {
      const lines = item.split('\0');
      return {
        path: lines[0].slice('worktree '.length),
        branch: lines.find((line) => line.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length),
        head: lines.find((line) => line.startsWith('HEAD '))?.slice('HEAD '.length),
        unavailable: lines.some((line) => /^(?:locked|prunable)(?: |$)/.test(line)),
      };
    });
}

function branchBelongsTo(branch, slug) {
  const owner = slug.toLowerCase();
  const name = branch?.toLowerCase();
  return (
    name === owner ||
    ['fix', 'codex'].some((namespace) => name === `${namespace}/${owner}` || name?.startsWith(`${namespace}/${owner}-`))
  );
}

function worktreeEntry(project, path, run) {
  const matches = worktrees(project, run).filter((item) => existsSync(item.path) && realpathSync(item.path) === path);
  requireProof(matches.length === 1, 'worktree is not registered exactly once in this project');
  const [entry] = matches;
  requireProof(!entry.unavailable, 'worktree is locked or stale');
  requireProof(entry.branch && fullSha.test(entry.head), 'worktree has no ticket branch and HEAD');
  return entry;
}

function patchId(project, commit, run) {
  const patch = run(
    'git',
    ['show', '--format=', '--binary', '--no-ext-diff', '--no-textconv', commit],
    project,
    undefined,
    'buffer',
  );
  requireProof(
    patch.status === 0 && patch.stdout.length,
    patch.stderr.toString('utf8').trim() || 'source commit has no patch',
  );
  // Keep non-UTF-8 data and trailing whitespace as original diff bytes.
  const id = checked(run, 'git', ['patch-id', '--verbatim'], project, patch.stdout).split(/\s+/)[0];
  requireProof(fullSha.test(id), 'commit patch identity is unavailable');
  return id;
}

function shippedCommits(project, slug, head, gate, run) {
  const owns = (commit) => git(run, project, 'log', '-1', '--format=%s', commit).startsWith(`${slug} `);
  requireProof(owns(head), 'source HEAD subject does not name the ticket');
  if (ancestor(run, project, head, gate)) return [head];

  const base = git(run, project, 'merge-base', head, gate);
  const source = git(run, project, 'rev-list', '--reverse', `${base}..${head}`).split('\n').filter(Boolean);
  const candidates = git(run, project, 'rev-list', '--reverse', `${base}..${gate}`).split('\n').filter(Boolean);
  requireProof(source.length && candidates.length, 'source commits are unavailable in the ticket gate');

  const byPatch = new Map();
  for (const commit of candidates.filter(owns)) {
    const id = patchId(project, commit, run);
    byPatch.set(id, [...(byPatch.get(id) ?? []), commit]);
  }
  const mapped = source.map((commit) => {
    requireProof(owns(commit), 'source branch contains a commit for another ticket');
    const matches = byPatch.get(patchId(project, commit, run)) ?? [];
    requireProof(matches.length === 1, 'source patch has no unique shipping commit');
    return matches[0];
  });
  requireProof(new Set(mapped).size === mapped.length, 'source patches map ambiguously');
  return mapped;
}

function greenExactCi(project, shipping, run) {
  const origin = git(run, project, 'config', '--local', '--get', 'remote.origin.url');
  const repo = /^(?:git@github\.com:|(?:https:\/\/|ssh:\/\/git@)github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i.exec(
    origin,
  )?.[1];
  requireProof(repo, 'origin is not a supported GitHub repository');
  const runs = JSON.parse(
    checked(
      run,
      'gh',
      [
        'run',
        'list',
        '--repo',
        `github.com/${repo}`,
        '--branch',
        'main',
        '--workflow',
        'kerf.yml',
        '--event',
        'push',
        '--commit',
        shipping,
        '--limit',
        '20',
        '--json',
        'databaseId,headSha,headBranch,event,workflowName,status,conclusion',
      ],
      project,
    ),
  );
  const latest = runs
    .filter(
      (item) =>
        item.headSha?.toLowerCase() === shipping &&
        item.headBranch === 'main' &&
        item.event === 'push' &&
        item.workflowName === 'Kerf scaffold',
    )
    .sort((first, second) => second.databaseId - first.databaseId)[0];
  requireProof(
    Number.isSafeInteger(latest?.databaseId) && latest.status === 'completed' && latest.conclusion === 'success',
    'shipping commit has no current exact green main CI run',
  );
  return latest.databaseId;
}

function requireRemoteAncestry(project, shipping, run) {
  const line = git(run, project, 'ls-remote', '--exit-code', 'origin', 'refs/heads/main');
  const remote = /^([0-9a-f]{40})\s+refs\/heads\/main$/i.exec(line)?.[1];
  requireProof(remote, 'origin/main is unavailable');
  git(run, project, 'cat-file', '-e', `${remote}^{commit}`);
  requireProof(ancestor(run, project, shipping, remote), 'shipping commit is not on remote main');
}

function idleWorktree(project, path, run) {
  requireProof(
    !git(run, path, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'),
    'worktree has tracked or untracked edits',
  );
  const handles = run('lsof', ['+D', path], project);
  requireProof(
    handles.status === 1 && !handles.stdout.trim() && !handles.stderr.trim(),
    handles.status === 0
      ? 'worktree has live process handles'
      : 'cannot prove the worktree has no live process handles',
  );
}

function recordIntent(path, intent) {
  if (existsSync(path)) {
    requireProof(
      JSON.stringify(JSON.parse(readFileSync(path, 'utf8'))) === JSON.stringify(intent),
      'cleanup evidence changed',
    );
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(intent)}\n`, { flag: 'wx', mode: 0o600 });
  try {
    linkSync(temporary, path);
  } finally {
    unlinkSync(temporary);
  }
}

function finishBranch(project, proof, run, dryRun) {
  const ref = `refs/heads/${proof.branch}`;
  const current = run('git', ['rev-parse', '--verify', '--quiet', ref], project);
  if (current.status === 1 && !current.stdout.trim()) return proof;
  if (current.status !== 0 || current.stdout.trim() !== proof.head) {
    return { ...proof, state: 'partial', branchReason: 'ticket branch changed or cannot be read' };
  }
  if (worktrees(project, run).some((item) => item.branch === proof.branch)) {
    return { ...proof, state: 'partial', branchReason: 'ticket branch is checked out' };
  }
  if (dryRun) return { ...proof, branchPending: true };
  const removed = run('git', ['update-ref', '-d', ref, proof.head], project);
  if (removed.status !== 0) return { ...proof, state: 'partial', branchReason: removed.stderr.trim() };
  return proof;
}

function parseArgs(values) {
  const options = {};
  for (let index = 0; index < values.length; index += 1) {
    const key = values[index];
    if (key === '--dry-run') {
      requireProof(!options.dryRun, 'duplicate --dry-run');
      options.dryRun = true;
    } else {
      const value = values[index + 1];
      requireProof(
        ['--project', '--store', '--ticket', '--worktree', '--shipping'].includes(key) &&
          value &&
          !value.startsWith('--') &&
          !options[key.slice(2)],
        `invalid cleanup option ${key}`,
      );
      options[key.slice(2)] = value;
      index += 1;
    }
  }
  for (const key of ['project', 'store', 'ticket', 'worktree', 'shipping']) {
    requireProof(options[key], `--${key} is required`);
  }
  return options;
}

export function cleanup(options, { run = command } = {}) {
  const slug = options.ticket;
  requireProof(ticketSlug.test(slug ?? ''), 'Glassbox ticket slug is required');
  requireProof(fullSha.test(options.shipping ?? ''), 'full shipping SHA is required');
  const project = realpathSync(options.project);
  const store = realpathSync(options.store);
  const requested = resolve(options.worktree);
  const path = existsSync(requested)
    ? realpathSync(requested)
    : join(realpathSync(dirname(requested)), basename(requested));
  const shipping = options.shipping.toLowerCase();
  requireProof(
    dirname(path) === join(project, '.worktrees') && basename(path).toUpperCase() === slug,
    'worktree path does not identify this direct ticket checkout',
  );
  const common = git(run, project, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  requireProof(
    realpathSync(git(run, project, 'rev-parse', '--show-toplevel')) === project &&
      realpathSync(git(run, project, 'rev-parse', '--absolute-git-dir')) === realpathSync(common),
    'project is not the primary checkout',
  );
  const intentPath = join(
    common,
    'glassbox-worktree-cleanup',
    `${createHash('sha256').update(`${slug}\n${path}`).digest('hex')}.json`,
  );
  const previous = existsSync(intentPath) ? JSON.parse(readFileSync(intentPath, 'utf8')) : null;

  const gate = ticketGate(project, store, slug, run);
  requireProof(ancestor(run, project, gate, shipping), 'shipping CI does not cover the recorded ticket gate');
  requireRemoteAncestry(project, shipping, run);
  const ciRun = greenExactCi(project, shipping, run);
  if (previous) {
    requireProof(
      previous.version === 1 &&
        previous.slug === slug &&
        previous.path === path &&
        previous.gate === gate &&
        previous.shipping === shipping &&
        branchBelongsTo(previous.branch, slug) &&
        fullSha.test(previous.head),
      'cleanup intent maps different evidence',
    );
  }

  const gone = !existsSync(path);
  if (gone) requireProof(previous, 'worktree is missing without cleanup intent');
  const { branch, head } = gone ? previous : worktreeEntry(project, path, run);
  requireProof(branchBelongsTo(branch, slug), 'branch does not identify this ticket');
  const archive = `refs/glassbox/cleanup-source/${head}`;
  const mapped = shippedCommits(project, slug, head, gate, run);
  const proof = {
    state: gone ? 'already_removed' : options.dryRun ? 'verified' : 'removed',
    branch,
    head,
    shipping,
    mapped,
    ciRun,
  };
  if (gone) {
    requireProof(git(run, project, 'rev-parse', '--verify', archive) === head, 'archived source commit is unavailable');
    return finishBranch(project, proof, run, options.dryRun);
  }

  idleWorktree(project, path, run);
  requireProof(git(run, path, 'rev-parse', 'HEAD') === head, 'worktree HEAD changed');
  requireProof(git(run, project, 'rev-parse', `refs/heads/${branch}`) === head, 'ticket branch moved');
  if (options.dryRun) return proof;

  recordIntent(intentPath, { version: 1, slug, path, branch, head, gate, shipping, mapped });
  requireProof(ticketGate(project, store, slug, run) === gate, 'ticket gate changed during verification');
  const latest = worktreeEntry(project, path, run);
  requireProof(latest.branch === branch && latest.head === head, 'worktree changed during verification');
  const existing = run('git', ['rev-parse', '--verify', archive], project);
  if (existing.status === 0) requireProof(existing.stdout.trim() === head, 'source archive ref differs');
  else git(run, project, 'update-ref', archive, head, zeroSha);
  idleWorktree(project, path, run);
  git(run, project, 'worktree', 'remove', path);
  return finishBranch(project, proof, run, false);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = cleanup(parseArgs(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result.state === 'partial') process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
