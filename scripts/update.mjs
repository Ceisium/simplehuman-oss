#!/usr/bin/env node
// Updates a copy of Simplehuman to the newest release.
//
// `.github/workflows/update.yml` runs this once a week in each copy (a Deploy
// to Cloudflare copy or a fork). When a newer release exists, it puts the new
// code on a branch and opens a pull request. When the owner merges it,
// Workers Builds deploys the new version.
//
// With the repository variable SIMPLEHUMAN_AUTO_UPDATE=on, it pushes the
// update straight to the default branch instead, so the copy updates itself.
//
// It never changes:
//   - wrangler.json names that Cloudflare wrote for this copy (Worker,
//     database and bucket), and
//   - files in .github/workflows. GitHub does not let a workflow change
//     workflows. The pull request lists any that changed, to copy by hand.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UPSTREAM, compareVersions, isVersion } from '../src/release.mjs';

const MERGED = 'wrangler.json';
export const isKept = (path) => path.startsWith('.github/workflows/') || path === MERGED
  || path === 'simplehuman.config.json' || path.startsWith('.simplehuman/');

// Which files to write and which to delete. `before` is the file list of the
// release this copy runs now (empty if unknown), `after` the new release.
export function planUpdate(before, after) {
  const next = new Set(after);
  return {
    write: after.filter((p) => !isKept(p)),
    remove: before.filter((p) => !next.has(p) && !isKept(p)),
    workflows: after.filter((p) => p.startsWith('.github/workflows/')),
  };
}

// The new wrangler.json, with this copy's own resource names kept.
export function mergeWrangler(local, upstream) {
  const out = structuredClone(upstream);
  if (local?.name) out.name = local.name;
  const keep = (list, binding, fields) => {
    const mine = local?.[list]?.find((x) => x.binding === binding);
    const theirs = out[list]?.find((x) => x.binding === binding);
    if (!mine || !theirs) return;
    for (const f of fields) if (mine[f] !== undefined) theirs[f] = mine[f];
  };
  keep('d1_databases', 'DB', ['database_name', 'database_id']);
  keep('r2_buckets', 'ATTACHMENTS', ['bucket_name']);
  return out;
}

// Regular files only. A release with a link in it is refused.
function files(root, dir = root, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name), info = lstatSync(path);
    if (info.isDirectory()) files(root, path, out);
    else if (info.isFile()) out.push(relative(root, path).split('\\').join('/'));
    else throw new Error(`The release has a link or special file: ${relative(root, path)}`);
  }
  return out;
}

// A path inside this checkout, with no link on the way. Writing or deleting
// through a link could change files outside the copy.
export function assertSafePath(path, stat = lstatSync) {
  const parts = path.split('/');
  if (!path || path.startsWith('/') || parts.some((p) => p === '..' || p === '' || p === '.git'))
    throw new Error(`Unsafe path in the release: ${path}`);
  for (let i = 1; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join('/');
    let info = null;
    try { info = stat(prefix); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // lstat also finds a link that points nowhere.
    if (info?.isSymbolicLink()) throw new Error(`Refusing to change a path through a link: ${prefix}`);
  }
}

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...options });
  if (r.status !== 0 && !options.allowFail) throw new Error(`${cmd} ${args[0]} failed: ${(r.stderr || '').trim()}`);
  return r;
}

async function main(env = process.env) {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo || !env.GH_TOKEN) throw new Error('Run this in GitHub Actions (GITHUB_REPOSITORY and GH_TOKEN).');
  if (repo.toLowerCase() === UPSTREAM.toLowerCase()) return console.log('This is the main repository. Nothing to update.');
  const api = async (path, options = {}) => {
    const response = await fetch(`https://api.github.com/${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...options.headers },
      signal: AbortSignal.timeout(30000),
    });
    return response;
  };

  const current = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const latestResponse = await api(`repos/${UPSTREAM}/releases/latest`);
  if (!latestResponse.ok) return console.log(`No release found at ${UPSTREAM} (${latestResponse.status}).`);
  const tag = (await latestResponse.json()).tag_name;
  if (!isVersion(tag)) throw new Error(`The newest release has an unexpected tag: ${tag}`);
  const version = tag.replace(/^v/, '');
  if (compareVersions(version, current) <= 0) return console.log(`Up to date (${current}).`);
  console.log(`Updating ${current} → ${version}`);

  // The new release's files.
  const work = mkdtempSync(join(tmpdir(), 'simplehuman-update-'));
  try {
    const tarball = await api(`repos/${UPSTREAM}/tarball/${tag}`);
    if (!tarball.ok) throw new Error(`Could not download ${tag} (${tarball.status}).`);
    const archive = join(work, 'release.tar.gz'), source = join(work, 'release');
    writeFileSync(archive, Buffer.from(await tarball.arrayBuffer()));
    mkdirSync(source);
    run('tar', ['-xzf', archive, '-C', source, '--strip-components=1', '--no-same-owner']);
    const after = files(source);

    // The files of the release this copy runs now, to find deleted files.
    let before = [];
    const tree = await api(`repos/${UPSTREAM}/git/trees/v${current}?recursive=1`);
    if (tree.ok) before = (await tree.json()).tree.filter((t) => t.type === 'blob').map((t) => t.path);
    else console.log(`Release v${current} not found. Files removed upstream stay in place.`);

    const plan = planUpdate(before, after);
    for (const path of [...plan.write, ...plan.remove, MERGED]) assertSafePath(path);
    for (const path of plan.write) {
      mkdirSync(dirname(path), { recursive: true });
      copyFileSync(join(source, path), path);
    }
    for (const path of plan.remove) rmSync(path, { force: true });
    if (after.includes(MERGED)) {
      const upstream = JSON.parse(readFileSync(join(source, MERGED), 'utf8'));
      const local = existsSync(MERGED) ? JSON.parse(readFileSync(MERGED, 'utf8')) : null;
      writeFileSync(MERGED, JSON.stringify(mergeWrangler(local, upstream), null, 2) + '\n');
    }
    const changedWorkflows = plan.workflows.filter((p) => !existsSync(p) || !readFileSync(p).equals(readFileSync(join(source, p))));

    run('git', ['add', '-A']);
    if (run('git', ['diff', '--cached', '--quiet'], { allowFail: true }).status === 0) return console.log('No file changes.');
    const branch = `simplehuman-update/v${version}`;
    // If the update branch already holds exactly these files, do not push
    // again: that would restart checks on the open pull request.
    const staged = run('git', ['write-tree']).stdout.trim();
    // Same files on the same base commit only: if main moved, push again.
    const head = run('git', ['rev-parse', 'HEAD']).stdout.trim();
    const fetched = run('git', ['fetch', '-q', '--depth=2', 'origin', `refs/heads/${branch}`], { allowFail: true }).status === 0;
    const same = fetched && run('git', ['rev-parse', 'FETCH_HEAD^{tree}'], { allowFail: true }).stdout?.trim() === staged
      && run('git', ['rev-parse', 'FETCH_HEAD^'], { allowFail: true }).stdout?.trim() === head;
    run('git', ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'commit', '-q', '-m', `Update Simplehuman to ${version}`]);

    const info = await (await api(`repos/${repo}`)).json();
    const base = info.default_branch || 'main';
    const notes = `Release notes: https://github.com/${UPSTREAM}/releases/tag/${tag}`;
    const manual = changedWorkflows.length
      ? `\n\nGitHub does not let this workflow change workflow files. Copy these from ${UPSTREAM} by hand:\n${changedWorkflows.map((p) => `- \`${p}\``).join('\n')}`
      : '';

    if (String(env.SIMPLEHUMAN_AUTO_UPDATE || '').toLowerCase() === 'on') {
      const pushed = run('git', ['push', 'origin', `HEAD:refs/heads/${base}`], { allowFail: true });
      if (pushed.status === 0) {
        console.log(`Pushed ${version} to ${base}. Workers Builds deploys it now.`);
        if (manual) console.log(manual);
        return;
      }
      console.log(`Could not push to ${base}. Opening a pull request instead.`);
    }

    if (!same) run('git', ['push', '-f', 'origin', `HEAD:refs/heads/${branch}`]);
    const [owner] = repo.split('/');
    const open = await (await api(`repos/${repo}/pulls?state=open&head=${owner}:${encodeURIComponent(branch)}`)).json();
    if (Array.isArray(open) && open.length) return console.log(`Pull request already open: ${open[0].html_url}`);
    const title = `Update Simplehuman to ${version}`;
    const body = `This updates your copy from ${current} to ${version}. Merge it to deploy the new version.\n\n${notes}${manual}`;
    const pr = await api(`repos/${repo}/pulls`, { method: 'POST', body: JSON.stringify({ title, head: branch, base, body }) });
    if (pr.ok) return console.log(`Opened ${(await pr.json()).html_url}`);

    // New repositories do not let Actions open pull requests until the owner
    // allows it. Then leave an issue with a link that opens the pull request.
    const compare = `https://github.com/${repo}/compare/${base}...${encodeURIComponent(branch)}?expand=1`;
    const issues = await (await api(`repos/${repo}/issues?state=open&per_page=100`)).json();
    if (Array.isArray(issues) && issues.some((i) => i.title === title)) return console.log(`Issue already open. Open the pull request: ${compare}`);
    const issue = await api(`repos/${repo}/issues`, { method: 'POST', body: JSON.stringify({
      title, body: `Simplehuman ${version} is ready on the branch \`${branch}\`.\n\n[Open the pull request](${compare}), then merge it to deploy.\n\nTo get pull requests by themselves next time, allow it in **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests**.\n\n${notes}${manual}`,
    }) });
    console.log(issue.ok ? `Opened an issue. Open the pull request: ${compare}` : `Open the pull request: ${compare}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`✗ ${error.message}`);
    process.exit(1);
  });
}
