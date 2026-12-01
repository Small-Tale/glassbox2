// GB2-4VGT9V: real temporary Git repositories, with supplied store, CI, and process evidence.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { cleanup, command } from './verified-worktree-cleanup.mjs';

const slug = 'GB2-FIXTURE';
const native = '01M00000000000000000000000';
const connection = 'synthetic-connection';
const projectId = 'synthetic-project';
const branch = `codex/${slug}-cleanup`;
const branchRef = `refs/heads/${branch}`;

function git(cwd, ...args) {
  const result = command('git', args, cwd);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function commitFile(cwd, name, content, subject) {
  writeFileSync(join(cwd, name), content);
  git(cwd, 'add', name);
  git(cwd, 'commit', '-m', subject);
  return git(cwd, 'rev-parse', 'HEAD');
}

function fixture(t, { direct = false, contents = 'fixture change\n' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'glassbox-cleanup-'));
  const project = join(root, 'project');
  const store = join(root, 'store');
  const remote = join(root, 'remote.git');
  const worktree = join(project, '.worktrees', slug);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(project);
  mkdirSync(store);
  const hooks = join(root, 'empty-hooks');
  mkdirSync(hooks);
  git(project, 'init', '-b', 'main');
  git(project, 'config', 'user.name', 'Cleanup Test');
  git(project, 'config', 'user.email', 'cleanup@example.invalid');
  git(project, 'config', 'commit.gpgsign', 'false');
  git(project, 'config', 'core.hooksPath', hooks);
  commitFile(project, '.gitignore', '.worktrees/\nbuild/\n', 'Base');
  git(root, 'init', '--bare', remote);
  git(project, 'remote', 'add', 'origin', remote);
  git(project, 'push', '-u', 'origin', 'main');
  git(project, 'worktree', 'add', '-b', branch, worktree);
  const source = commitFile(worktree, 'ticket.txt', contents, `${slug} Ship tested change`);
  let baseAdvance;
  if (direct) git(project, 'merge', '--ff-only', branch);
  else {
    baseAdvance = commitFile(project, 'main.txt', 'separate change\n', 'Advance shipping');
    git(project, 'cherry-pick', source);
  }
  const gate = git(project, 'rev-parse', 'HEAD');
  if (direct) assert.equal(gate, source);
  else assert.notEqual(gate, source, 'actual cherry-pick has a different parent and SHA');
  const shipping = commitFile(project, 'later.txt', 'covered together\n', 'Later shipping commit');
  git(project, 'push', 'origin', 'main');

  const archived = `refs/glassbox/cleanup-source/${source}`;
  const state = {
    status: 'completed',
    live: [],
    assignments: {},
    ticketGate: gate,
    ci: [
      {
        databaseId: 123,
        headSha: shipping,
        headBranch: 'main',
        event: 'push',
        workflowName: 'Kerf scaffold',
        status: 'completed',
        conclusion: 'success',
      },
    ],
    handleProof: { status: 1, stdout: '', stderr: '' },
  };
  const ok = (value) => ({ status: 0, stdout: value, stderr: '' });
  const run = (binary, args, cwd, input, encoding) => {
    if (binary === 'git' && args.join(' ') === 'config --local --get remote.origin.url') {
      return ok('git@github.com:fixtures/glassbox.git\n');
    }
    if (binary === 'hotsheet-cli' && args[0] === 'checkout') {
      return ok(
        JSON.stringify({
          id: projectId,
          root: project,
          sources: [{ provider: 'git', locator: store, connection_id: connection }],
        }),
      );
    }
    if (binary === 'hotsheet-cli' && args[2] === 'show') {
      return ok(
        `---\nid: ${native}\nslug: ${slug}\nstatus: ${state.status}\n${state.claimed ? 'claimed_by: fixture\n' : ''}---\n` +
          `CI gate commit: ${gate}\n<!-- hotsheet:notes:begin -->\n` +
          `${state.ticketGate ? `CI gate commit: ${state.ticketGate}\n` : ''}<!-- hotsheet:notes:end -->\n`,
      );
    }
    if (binary === 'hotsheet-cli' && args.includes('coordination')) {
      return ok(
        JSON.stringify({ state: { project_id: projectId, assignments: state.assignments }, live_claims: state.live }),
      );
    }
    if (binary === 'gh') {
      assert.equal(args[args.indexOf('--repo') + 1], 'github.com/fixtures/glassbox');
      assert.equal(args[args.indexOf('--workflow') + 1], 'kerf.yml');
      assert.equal(args[args.indexOf('--commit') + 1], shipping);
      return ok(JSON.stringify(state.ci));
    }
    if (binary === 'lsof') return state.handleProof;
    return command(binary, args, cwd, input, encoding);
  };
  const options = { project, store, worktree, ticket: slug, shipping };
  return { root, project, store, worktree, remote, shipping, source, gate, baseAdvance, archived, state, options, run };
}

test('GB2-4VGT9V maps a true cherry-pick and removes only after exact covering green CI', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.worktree, 'build'));
  writeFileSync(join(f.worktree, 'build', 'ignored.txt'), 'synthetic build\n');
  const preview = cleanup({ ...f.options, dryRun: true }, { run: f.run });
  assert.deepEqual(preview, {
    state: 'verified',
    branch,
    head: f.source,
    shipping: f.shipping,
    mapped: [f.gate],
    ciRun: 123,
  });
  assert(existsSync(f.worktree));
  assert.equal(command('git', ['rev-parse', '--verify', '--quiet', f.archived], f.project).status, 1);

  assert.equal(cleanup(f.options, { run: f.run }).state, 'removed');
  assert.equal(existsSync(f.worktree), false);
  assert.equal(git(f.project, 'rev-parse', f.archived), f.source);
  assert.equal(command('git', ['rev-parse', '--verify', '--quiet', branchRef], f.project).status, 1);
  assert.equal(cleanup(f.options, { run: f.run }).state, 'already_removed');
});

test('GB2-4VGT9V refuses missing, stale or unrelated CI and unshipped results', (t) => {
  const f = fixture(t);
  const { options } = f;
  f.state.ticketGate = null;
  assert.throws(() => cleanup(options, { run: f.run }), /no recorded full CI gate commit/);
  f.state.ticketGate = f.source;
  assert.throws(() => cleanup(options, { run: f.run }), /does not cover the recorded ticket gate/);
  f.state.ticketGate = f.baseAdvance;
  assert.throws(() => cleanup(options, { run: f.run }), /source commits are unavailable|no unique shipping commit/);
  f.state.ticketGate = f.gate;
  const green = f.state.ci[0];
  f.state.ci = [{ ...green, headSha: f.gate }];
  assert.throws(() => cleanup(options, { run: f.run }), /no current exact green/);
  f.state.ci = [green, { ...green, databaseId: 124, conclusion: 'failure' }];
  assert.throws(() => cleanup(options, { run: f.run }), /no current exact green/);
  f.state.ci = [green];
  git(f.remote, 'update-ref', 'refs/heads/main', f.gate);
  assert.throws(() => cleanup(options, { run: f.run }), /shipping commit is not on remote main/);
  assert(existsSync(f.worktree));
});

test('GB2-4VGT9V refuses a whitespace-different cherry-pick even with a replace ref', (t) => {
  const f = fixture(t);
  const filename = join(f.worktree, 'ticket.txt');
  writeFileSync(filename, 'fixture change  \n');
  git(f.worktree, 'add', 'ticket.txt');
  git(f.worktree, 'commit', '--amend', '--no-edit');
  const altered = git(f.worktree, 'rev-parse', 'HEAD');
  const patchId = (commit) => {
    const patch = command('git', ['show', '--format=', commit], f.project).stdout;
    const result = command('git', ['patch-id', '--stable'], f.project, patch);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.split(/\s+/)[0];
  };
  assert.equal(patchId(f.gate), patchId(altered), 'normal stable patch IDs would discard the whitespace difference');
  assert.throws(() => cleanup(f.options, { run: f.run }), /source patch has no unique shipping commit/);

  git(f.project, 'update-ref', `refs/replace/${altered}`, f.source);
  assert.throws(() => cleanup(f.options, { run: f.run }), /source patch has no unique shipping commit/);
  assert.equal(readFileSync(filename, 'utf8'), 'fixture change  \n');
  assert.equal(git(f.project, 'rev-parse', branchRef), altered);
});

test('GB2-4VGT9V refuses cherry-picks whose diffs differ in non-UTF-8 bytes', (t) => {
  const f = fixture(t, { contents: Buffer.from([0xfe, 0x0a]) });
  const filename = join(f.worktree, 'ticket.txt');
  const unshipped = Buffer.from([0xff, 0x0a]);
  writeFileSync(filename, unshipped);
  git(f.worktree, 'add', 'ticket.txt');
  git(f.worktree, 'commit', '--amend', '--no-edit');
  assert.throws(() => cleanup(f.options, { run: f.run }), /source patch has no unique shipping commit/);
  assert.deepEqual(readFileSync(filename), unshipped);
});

test('GB2-4VGT9V refuses dirty, locked, live, or wrongly owned worktrees', (t) => {
  const f = fixture(t);
  const { options } = f;
  assert.throws(() => cleanup({ ...options, worktree: f.project }, { run: f.run }), /does not identify/);
  const otherStore = join(f.root, 'other-store');
  mkdirSync(otherStore);
  assert.throws(() => cleanup({ ...options, store: otherStore }, { run: f.run }), /does not own/);

  f.state.status = 'started';
  assert.throws(() => cleanup(options, { run: f.run }), /not closed/);
  f.state.status = 'completed';
  f.state.claimed = true;
  assert.throws(() => cleanup(options, { run: f.run }), /active claim/);
  f.state.claimed = false;
  const ticket = { connection_id: connection, native_id: native };
  f.state.live = [{ ticket }];
  assert.throws(() => cleanup(options, { run: f.run }), /live coordination claim/);
  f.state.live = [];
  f.state.assignments = { unrelated: { ticket, phase: 'done' } };
  assert.throws(() => cleanup(options, { run: f.run }), /reviewed integration record/);
  f.state.assignments = {};

  const untracked = join(f.worktree, 'untracked.txt');
  writeFileSync(untracked, 'keep\n');
  assert.throws(() => cleanup(options, { run: f.run }), /tracked or untracked edits/);
  rmSync(untracked);
  git(f.project, 'worktree', 'lock', f.worktree);
  assert.throws(() => cleanup(options, { run: f.run }), /locked or stale/);
  git(f.project, 'worktree', 'unlock', f.worktree);
  f.state.handleProof = { status: 0, stdout: 'fixture process\n', stderr: '' };
  assert.throws(() => cleanup(options, { run: f.run }), /live process handles/);
  f.state.handleProof = { status: 1, stdout: '', stderr: 'permission denied\n' };
  assert.throws(() => cleanup(options, { run: f.run }), /cannot prove/);
  f.state.handleProof = { status: 1, stdout: '', stderr: '' };
  git(f.worktree, 'branch', '-m', `codex/${slug}EXTRA`);
  assert.throws(() => cleanup(options, { run: f.run }), /branch does not identify/);
  assert(existsSync(f.worktree));
});

test('GB2-4VGT9V verifies direct ancestry and rechecks process idleness before removal', (t) => {
  const f = fixture(t, { direct: true });
  let scans = 0;
  const run = (binary, args, cwd, input, encoding) => {
    if (binary === 'lsof' && ++scans === 2) return { status: 0, stdout: 'new process\n', stderr: '' };
    return f.run(binary, args, cwd, input, encoding);
  };
  assert.throws(() => cleanup(f.options, { run }), /worktree has live process handles/);
  assert(existsSync(f.worktree));
  assert.equal(git(f.project, 'rev-parse', branchRef), f.source);
  const removed = cleanup(f.options, { run: f.run });
  assert.deepEqual(removed.mapped, [f.source]);
  assert.equal(removed.state, 'removed');
});

test('GB2-4VGT9V preserves a new untracked file arriving at removal', (t) => {
  const f = fixture(t);
  const late = join(f.worktree, 'late.txt');
  const run = (binary, args, cwd, input, encoding) => {
    if (binary === 'git' && args[0] === 'worktree' && args[1] === 'remove') {
      writeFileSync(late, 'keep this file\n');
    }
    return f.run(binary, args, cwd, input, encoding);
  };
  assert.throws(() => cleanup(f.options, { run }), /contains modified or untracked files/);
  assert.equal(readFileSync(late, 'utf8'), 'keep this file\n');
  assert.equal(git(f.project, 'rev-parse', branchRef), f.source);
  rmSync(late);
  assert.equal(cleanup(f.options, { run: f.run }).state, 'removed');
});

test('GB2-4VGT9V interrupted cleanup can be previewed without deleting a branch', (t) => {
  const f = fixture(t);
  const run = (binary, args, cwd, input, encoding) => {
    if (binary === 'git' && args[0] === 'update-ref' && args[1] === '-d') {
      return { status: 1, stdout: '', stderr: 'simulated ref refusal' };
    }
    return f.run(binary, args, cwd, input, encoding);
  };
  const partial = cleanup(f.options, { run });
  assert.equal(partial.state, 'partial');
  assert.equal(partial.branchReason, 'simulated ref refusal');
  assert(!existsSync(f.worktree));
  assert.equal(git(f.project, 'rev-parse', f.archived), f.source);

  assert.equal(cleanup({ ...f.options, dryRun: true }, { run: f.run }).branchPending, true);
  assert.equal(git(f.project, 'rev-parse', branchRef), f.source);
  const other = join(f.root, 'other-worktree');
  git(f.project, 'worktree', 'add', other, branch);
  assert.equal(cleanup(f.options, { run: f.run }).branchReason, 'ticket branch is checked out');
  assert(existsSync(other));
  git(f.project, 'worktree', 'remove', other);
  git(f.project, 'update-ref', branchRef, f.shipping, f.source);
  assert.equal(cleanup(f.options, { run: f.run }).branchReason, 'ticket branch changed or cannot be read');
  assert.equal(git(f.project, 'rev-parse', branchRef), f.shipping);
  git(f.project, 'update-ref', branchRef, f.source, f.shipping);
  assert.equal(cleanup(f.options, { run: f.run }).state, 'already_removed');
  assert.equal(command('git', ['rev-parse', '--verify', '--quiet', branchRef], f.project).status, 1);
});

test('GB2-4VGT9V keeps synthetic Git commands out of the calling hook repository', (t) => {
  const caller = mkdtempSync(join(tmpdir(), 'glassbox-cleanup-caller-'));
  const callerGitDir = join(caller, '.git');
  const previous = process.env.GIT_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previous;
    rmSync(caller, { recursive: true, force: true });
  });
  git(caller, 'init', '-b', 'main');
  const config = join(callerGitDir, 'config');
  const saved = readFileSync(config, 'utf8');
  process.env.GIT_DIR = callerGitDir;
  const f = fixture(t);
  assert.equal(cleanup(f.options, { run: f.run }).state, 'removed');
  assert.equal(readFileSync(config, 'utf8'), saved);
  assert.equal(command('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], caller).status, 1);
  assert.equal(existsSync(join(callerGitDir, 'index')), false);
});
