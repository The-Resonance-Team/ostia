#!/usr/bin/env bun
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

/** The deliberately narrow release convention, not arbitrary SemVer. */
export function tagTarget(tag) {
  const match = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-rc\.([1-9][0-9]*))?$/u.exec(
    tag ?? '',
  );
  if (!match) throw new Error('Expected vX.Y.Z or vX.Y.Z-rc.N (N starts at 1)');
  return {
    tag,
    version: `v${match[1]}.${match[2]}.${match[3]}`,
    environment: match[4] ? 'staging' : 'production',
  };
}

/** Bind a release tag, checkout and main ancestry to the same commit. */
export function verifyReleaseTag({ tag, sha, environment, pushedSha = sha, expectedRefSha }) {
  const target = tagTarget(tag);
  if (target.environment !== environment || !/^[a-f0-9]{40}$/u.test(sha ?? '')) {
    throw new Error('Release tag, environment and full commit SHA must agree');
  }
  const git = (...args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 20_000,
    }).trim();
  const ref = `refs/tags/${tag}`;
  let tagSha;
  try {
    tagSha = git('rev-parse', '--verify', ref);
    if (
      git('rev-parse', '--verify', 'HEAD^{commit}') !== sha ||
      git('rev-parse', '--verify', `${ref}^{commit}`) !== sha ||
      (pushedSha !== sha && pushedSha !== tagSha) ||
      (expectedRefSha !== undefined && expectedRefSha !== tagSha)
    ) {
      throw new Error('mismatch');
    }
    git('merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main');
    const remote = new Map(
      git('ls-remote', '--exit-code', 'origin', ref, `${ref}^{}`)
        .split('\n')
        .map((line) => {
          const [id, name] = line.split(/\s+/u);
          return [name, id];
        }),
    );
    if (remote.get(ref) !== tagSha || (remote.get(`${ref}^{}`) ?? remote.get(ref)) !== sha) {
      throw new Error('tag changed');
    }
  } catch {
    throw new Error('Release tag must still name the checked-out commit merged into origin/main');
  }
  return { ...target, refSha: tagSha };
}

if (import.meta.main) {
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const ref = process.env.GITHUB_REF ?? '';
    if (
      process.env.GITHUB_EVENT_NAME !== 'push' ||
      !ref.startsWith('refs/tags/') ||
      event.ref !== ref ||
      !/^[a-f0-9]{40}$/u.test(event.after ?? '') ||
      event.created !== true ||
      event.deleted !== false ||
      event.forced !== false
    ) {
      throw new Error(
        'Deployment requires a newly created release tag push, not a branch, dispatch, deletion or replacement',
      );
    }
    const tag = ref.slice('refs/tags/'.length);
    const target = tagTarget(tag);
    const sha = process.env.GITHUB_SHA;
    const { refSha } = verifyReleaseTag({
      ...target,
      sha,
      pushedSha: event.after,
      expectedRefSha: process.env.RELEASE_REF_SHA,
    });
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `environment=${target.environment}\nsha=${sha}\ntag=${tag}\nref-sha=${refSha}\n`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Release tag validation failed');
    process.exitCode = 1;
  }
}
