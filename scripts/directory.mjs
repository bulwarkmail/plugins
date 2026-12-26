#!/usr/bin/env node
// Publish official plugins in the extension directory without a browser.
//
//   npm run directory -- reserve flights
//   npm run directory -- show flights@1.0.0
//   npm run directory -- approve flights@1.0.0 --sha256 <hash> --notes "What I checked"
//   npm run directory -- reject flights@1.0.0 --sha256 <hash> --notes "Why"
//
// Each call starts the Official extensions workflow in
// bulwarkmail/extensions-directory and waits for it. That needs the GitHub
// CLI, signed in as the person who allowed agents in the directory, and
// nothing else: no token, no npm install. The runs are public.
//
// `show` puts the bundle that would be published into a new folder, next to
// the published version before it. Read the code there, then approve with the
// hash `show` printed: the directory refuses it once the bundle is another.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const REPO = 'bulwarkmail/extensions-directory';
const SITE = 'https://extensions.bulwarkmail.org';
const USAGE = `Usage:
  npm run directory -- reserve <plugin>
  npm run directory -- show <plugin>@<version>
  npm run directory -- approve <plugin>@<version> --sha256 <hash> --notes "What you checked"
  npm run directory -- reject <plugin>@<version> --sha256 <hash> --notes "Why"`;

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const list = (items) => (items?.length ? items.join(', ') : 'none');

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Starts the workflow, waits for it and returns its result with the folder it is in. */
async function run(action, target, inputs = {}) {
  const request = randomUUID();
  const fields = Object.entries({ action, target, request, ...inputs }).flatMap(([k, v]) => ['-f', `${k}=${v}`]);
  gh('workflow', 'run', 'official.yml', '-R', REPO, '--ref', 'main', ...fields);
  let found;
  for (let i = 0; i < 60 && found?.status !== 'completed'; i++) {
    await sleep(i < 40 ? 3000 : 10_000);
    const runs = JSON.parse(gh('run', 'list', '-R', REPO, '--workflow', 'official.yml', '-L', '30', '--json', 'databaseId,displayTitle,status,conclusion,url'));
    const before = found;
    found = runs.find((r) => r.displayTitle.endsWith(request));
    if (found && !before) console.log(`Run: ${found.url}`);
  }
  if (found?.status !== 'completed') fail(found ? 'The run is still going; look at it on GitHub.' : 'The workflow run did not start; look at the Actions page of the directory.');
  const dir = mkdtempSync(path.join(tmpdir(), 'directory-'));
  try {
    gh('run', 'download', String(found.databaseId), '-R', REPO, '-n', 'result', '-D', dir);
  } catch {
    fail(`The run ended with ${found.conclusion} and left no result.`);
  }
  const result = JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8'));
  if (result.error) fail(`Refused: ${result.error}`);
  if (found.conclusion !== 'success') fail(`The run ended with ${found.conclusion}.`);
  return { result, dir };
}

function print(s, dir) {
  const { grant, diff, checks } = s;
  const lines = [
    `${s.slug} ${s.version}: ${s.status}${s.error ? `\n${s.error}` : ''}`,
    `Source: ${s.source.repo}/${s.source.subpath} at ${s.source.ref}, commit ${s.source.commit}`,
    `Webmail check: ${checks.webmail ? (checks.webmail.ok ? 'passed' : 'failed') : 'not run'}`,
    ...[...(checks.webmail?.errors ?? []), ...(checks.webmail?.warnings ?? [])].map((m) => `  ${m}`),
    `Code scan: ${checks.scan ? `${checks.scan.findings.length} findings` : 'not run'}`,
    ...(checks.scan?.findings ?? []).map((f) => `  ${f.severity} ${f.rule}${f.file ? ` ${f.file}:${f.line ?? ''}` : ''}: ${f.message}`),
  ];
  if (grant) {
    lines.push(
      `Permissions: ${list(grant.permissions)}`,
      `Tier: ${grant.tier ?? 'untrusted'}`,
      `Servers: ${list([...grant.httpOrigins, ...grant.frameOrigins])}`,
      `Webmail routes: ${list(grant.apiPostPaths)}`,
      `Credentials: ${list(grant.credentialBindings)}`,
    );
  }
  if (diff) {
    const { previousVersion, added, changed, removed, unchanged, ...news } = diff;
    lines.push(`Since ${previousVersion ?? 'nothing (first version)'}: ${added.length} files added, ${changed.length} changed, ${removed.length} removed, ${unchanged} the same`);
    for (const [key, value] of Object.entries(news)) {
      if (value && (typeof value !== 'object' || Object.keys(value).length)) lines.push(`  ${key}: ${JSON.stringify(value)}`);
    }
  }
  for (const warning of s.media?.warnings ?? []) lines.push(`Image: ${warning}`);
  lines.push('', `Notes for admins:\n${s.releaseNotes ?? 'none'}`, '', `Everything the directory said: ${path.join(dir, 'result.json')}`);
  if (existsSync(path.join(dir, 'bundle'))) {
    lines.push(`The bundle, to read before you approve: ${path.join(dir, 'bundle')}`);
    if (existsSync(path.join(dir, 'previous'))) lines.push(`Compare: git diff --no-index "${path.join(dir, 'previous')}" "${path.join(dir, 'bundle')}"`);
  }
  if (s.bundle) lines.push(`SHA-256: ${s.bundle.sha256}`);
  console.log(lines.join('\n'));
}

/** Waits until the directory lists the approved version, with the approved bundle. */
async function live(s) {
  const url = `${SITE}/api/v2/extensions/${s.slug}/versions/${s.version}`;
  for (let i = 0; i < 40; i++) {
    const res = await fetch(url).catch(() => null);
    if (res?.ok) {
      const bundle = await fetch(`${url}/bundle`);
      const sha256 = Buffer.from(await crypto.subtle.digest('SHA-256', await bundle.arrayBuffer())).toString('hex');
      if (!bundle.ok || sha256 !== s.bundle.sha256) fail(`${s.slug} ${s.version} is listed, but its download is not the approved bundle.`);
      return console.log(`Live: ${SITE}/extension/${s.slug}`);
    }
    await sleep(3000);
  }
  fail(`Approved, but ${s.slug} ${s.version} is not listed yet. Look at it with: npm run directory -- show ${s.slug}@${s.version}`);
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { sha256: { type: 'string' }, notes: { type: 'string' } } });
const [action, target] = positionals;
if (positionals.length !== 2 || !['reserve', 'show', 'approve', 'reject'].includes(action)) fail(USAGE);

if (action === 'reserve') {
  const { result } = await run(action, target);
  console.log(`Reserved ${result.slug} (${result.name}). Pushing the tag ${result.slug}@<version> now submits it.`);
} else if (action === 'show') {
  const { result, dir } = await run(action, target);
  print(result, dir);
} else {
  if (!values.notes?.trim() || (action === 'approve' && !values.sha256)) fail(USAGE);
  const { result } = await run(action, target, { sha256: values.sha256 ?? '', notes: values.notes });
  console.log(`${result.slug} ${result.version}: ${action === 'approve' ? 'approved' : 'rejected'}`);
  if (action === 'approve') await live(result);
}
