// Nova IDE - Git integration (wraps the git CLI)
const path = require('path');
const { execFile } = require('child_process');

// a remote folder (ssh://...): git runs on that machine over the folder's SSH connection (main/remote.js)
const remote = require('./remote');
function git(cwd, args, opts = {}) {
  if (remote.isRemote(cwd)) {
    return remote.runCapture(cwd, `git ${args.map(remote.shq).join(' ')}`, { GIT_TERMINAL_PROMPT: '0', LANG: 'en_US.UTF-8' }, opts.input != null ? opts.input : null)
      .then((r) => ({ ...r, stderr: r.code === 127 ? 'git is not installed on the remote machine' : r.stderr }), (e) => ({ ok: false, code: -1, stdout: '', stderr: e.message }));
  }
  return new Promise((resolve) => {
    execFile('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LANG: 'en_US.UTF-8' }, ...opts },
      (err, stdout, stderr) => resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || '', stderr: stderr || (err && err.code === 'ENOENT' ? 'git is not installed or not on PATH' : '') }));
  });
}

const toPosix = (p) => p.split(path.sep).join('/');
// unmerged paths (XY codes) during a merge / rebase / cherry-pick
const CONFLICT_KINDS = { UU: 'Both modified', AA: 'Both added', DD: 'Both deleted', AU: 'Added by us', UA: 'Added by them', DU: 'Deleted by us', UD: 'Deleted by them' };

// Parse `git status --porcelain=v1 -b -z`
function parseStatus(out) {
  const parts = out.split('\0');
  const result = { branch: '', upstream: '', ahead: 0, behind: 0, staged: [], changes: [], conflicts: [] };
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec) continue;
    if (rec.startsWith('## ')) {
      const m = rec.slice(3).match(/^(?:No commits yet on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(.+)\])?/);
      if (m) {
        result.branch = m[1];
        result.upstream = m[2] || '';
        const info = m[3] || '';
        const a = info.match(/ahead (\d+)/); const b = info.match(/behind (\d+)/);
        result.ahead = a ? +a[1] : 0; result.behind = b ? +b[1] : 0;
      }
      continue;
    }
    const x = rec[0], y = rec[1];
    let file = rec.slice(3);
    let from = null;
    if (x === 'R' || x === 'C') { from = parts[++i]; }
    if (x === '?' && y === '?') { result.changes.push({ file, status: 'U', label: 'Untracked' }); continue; }
    if (CONFLICT_KINDS[x + y]) { result.conflicts.push({ file, status: 'C', code: x + y, label: CONFLICT_KINDS[x + y] }); continue; }
    if (x !== ' ' && x !== '?') result.staged.push({ file, from, status: x, label: LABELS[x] || x });
    if (y !== ' ' && y !== '?') result.changes.push({ file, status: y, label: LABELS[y] || y });
  }
  return result;
}
const LABELS = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Conflict', T: 'Type changed' };

async function repoRoot(cwd) {
  const r = await git(cwd, ['rev-parse', '--show-toplevel']);
  if (r.ok && remote.isRemote(cwd)) { const t = r.stdout.trim(); return t.startsWith('ssh://') ? t : remote.parseUri(cwd).prefix + t; }
  return r.ok ? path.normalize(r.stdout.trim()) : null;
}

module.exports = {
  parseStatus, git, repoRoot, CONFLICT_KINDS,
  register({ ipcMain }) {
    ipcMain.handle('git:status', async (_e, cwd) => {
      const root = await repoRoot(cwd);
      if (!root) {
        const v = await git(cwd, ['--version']);
        return { repo: false, gitInstalled: v.ok };
      }
      const r = await git(root, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all']);
      if (!r.ok) return { repo: true, root, error: r.stderr };
      const op = await require('./gitmerge').operationState(root);
      return { repo: true, root, ...parseStatus(r.stdout), op };
    });

    // Content of a file at HEAD (or the index with ref ':') for the diff view
    ipcMain.handle('git:show', async (_e, root, file, ref = 'HEAD') => {
      const rel = remote.isRemote(root) ? (file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file) : toPosix(path.relative(root, path.resolve(root, file)));
      const r = await git(root, ['show', `${ref}:${rel}`]);
      return r.ok ? r.stdout : '';
    });

    // the commits that changed a file (following renames), with its path in each commit — for the Timeline
    ipcMain.handle('git:fileLog', async (_e, root, file, n = 100) => {
      const rel = remote.isRemote(root) ? (file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file) : toPosix(path.relative(root, path.resolve(root, file)));
      const r = await git(root, ['log', '--follow', '--name-only', `-n${n}`, '--format=@@%H%x09%an%x09%at%x09%s', '--', rel]);
      if (!r.ok) return [];
      const out = [];
      for (const block of r.stdout.split('@@').filter(Boolean)) {
        const [head, ...rest] = block.split('\n');
        const [hash, author, at, ...subj] = head.split('\t');
        out.push({ hash, author, at: +at * 1000, subject: subj.join('\t'), path: rest.map((x) => x.trim()).filter(Boolean)[0] || rel });
      }
      return out;
    });
    ipcMain.handle('git:stage', (_e, root, files) => git(root, ['add', '--', ...files]));
    ipcMain.handle('git:unstage', async (_e, root, files) => {
      const r = await git(root, ['restore', '--staged', '--', ...files]);
      return r.ok ? r : git(root, ['rm', '--cached', '-r', '--', ...files]); // no commits yet
    });
    ipcMain.handle('git:discard', async (_e, root, files, untracked) => {
      if (untracked) return git(root, ['clean', '-f', '--', ...files]);
      return git(root, ['restore', '--', ...files]);
    });
    // signed commits: SSH key (gpg.format=ssh), GPG key, or X.509 (gpgsm) — from Options > Source Control
    ipcMain.handle('git:commit', async (_e, root, message, opts = {}) => {
      const s = await require('./settings').read();
      const sign = s.gitSignCommits ? [...(s.gitSigningFormat && s.gitSigningFormat !== 'openpgp' ? ['-c', `gpg.format=${s.gitSigningFormat}`] : []), ...(s.gitSigningKey ? ['-c', `user.signingkey=${s.gitSigningKey}`] : [])] : [];
      return git(root, [...sign, 'commit', ...(s.gitSignCommits ? ['-S'] : []), ...(opts.all ? ['-a'] : []), ...(opts.amend ? ['--amend'] : []), '-m', message]);
    });
    // partial staging: write the chosen text as the file's index entry (stage / unstage selected lines)
    ipcMain.handle('git:setIndex', async (_e, root, file, text) => {
      const ls = await git(root, ['ls-files', '-s', '--', file]);
      const mode = (ls.stdout.match(/^(\d{6}) /) || [])[1] || '100644';
      // a remote folder: hash-object runs there with the text on its stdin
      const hash = remote.isRemote(root)
        ? await git(root, ['hash-object', '-w', '--stdin', '--path', file], { input: text }).then((r) => (r.ok ? { sha: r.stdout.trim() } : { error: r.stderr || 'hash-object failed' }))
        : await new Promise((resolve) => {
        const p = require('child_process').execFile('git', ['hash-object', '-w', '--stdin', '--path', file], { cwd: root, windowsHide: true }, (err, stdout, stderr) => resolve(err ? { error: stderr || err.message } : { sha: stdout.trim() }));
        p.stdin.end(text);
      });
      if (hash.error) return { ok: false, stderr: hash.error };
      return git(root, ['update-index', '--add', '--cacheinfo', `${mode},${hash.sha},${toPosix(file)}`]);
    });
    // signature of a commit: G good, B bad, U good but unknown validity, N none...
    ipcMain.handle('git:signature', async (_e, root, rev = 'HEAD') => {
      const r = await git(root, ['log', '-1', '--format=%G?|%GS|%GK', rev]);
      const [status, signer, key] = r.stdout.trim().split('|');
      return { status: status || 'N', signer, key, ok: r.ok };
    });
    ipcMain.handle('git:branches', async (_e, root) => {
      const r = await git(root, ['branch', '-a', '--format=%(HEAD)|%(refname:short)']);
      return r.stdout.split(/\r?\n/).filter(Boolean).map((l) => { const [h, name] = l.split('|'); return { name, current: h === '*', remote: name.includes('/') }; })
        .filter((b) => !b.name.endsWith('/HEAD'));
    });
    ipcMain.handle('git:checkout', (_e, root, branch, create) => git(root, create ? ['checkout', '-b', branch] : ['checkout', branch]));
    ipcMain.handle('git:pull', (_e, root) => git(root, ['pull']));
    ipcMain.handle('git:push', async (_e, root) => {
      const r = await git(root, ['push']);
      // no upstream yet, or one with another name (a branch started from origin/main): publish it under its own name
      if (!r.ok && /no upstream|does not match\s+the name of your current branch/i.test(r.stderr)) return git(root, ['push', '-u', 'origin', 'HEAD']);
      return r;
    });
    ipcMain.handle('git:fetch', (_e, root) => git(root, ['fetch', '--all', '--prune']));
    ipcMain.handle('git:init', (_e, cwd) => git(cwd, ['init']));
    // the changes as text for the AI (commit message, review): staged only, or everything since HEAD + new files
    ipcMain.handle('git:diffText', async (_e, root, staged, max = 60000) => {
      const diff = await git(root, staged ? ['diff', '--cached', '-U3', '--no-color'] : ['diff', 'HEAD', '-U3', '--no-color']);
      let text = diff.stdout || '';
      if (!staged) {
        const un = (await git(root, ['ls-files', '--others', '--exclude-standard'])).stdout.split('\n').filter(Boolean).slice(0, 30);
        for (const f of un) {
          let body = '';
          try { const full = require('path').join(root, f); const st = require('fs').statSync(full); body = st.size < 8000 ? require('fs').readFileSync(full, 'utf8') : `(${st.size} bytes)`; } catch { /* gone */ }
          if (/\u0000/.test(body)) body = '(binary)';
          text += `\ndiff --git a/${f} b/${f}\nnew file\n--- /dev/null\n+++ b/${f}\n${body.split('\n').map((l) => `+${l}`).join('\n')}\n`;
        }
      }
      const subjects = (await git(root, ['log', '-n15', '--pretty=format:%s'])).stdout.split('\n').filter(Boolean);
      return { diff: text.length > max ? `${text.slice(0, max)}\n… (diff cut at ${max} characters)` : text, truncated: text.length > max, subjects };
    });
    ipcMain.handle('git:log', async (_e, root, n = 50) => {
      const r = await git(root, ['log', `-n${n}`, '--date=relative', '--pretty=format:%h\x1f%an\x1f%ad\x1f%s']);
      return r.stdout.split('\n').filter(Boolean).map((l) => { const [hash, author, date, subject] = l.split('\x1f'); return { hash, author, date, subject }; });
    });
  }
};
