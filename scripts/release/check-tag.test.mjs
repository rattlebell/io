import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { gitEnvironment, runGit, withTestRepository } from './test-repository.mjs';

const scriptsFolder = join(import.meta.dirname, '..');

// Commits the package hex at 0.1.0 with its changelog and the scripts, and tags the commit on origin/main.
const tagTestRelease = async (repositoryFolder) =>
{
  const packageFolder = join(repositoryFolder, 'packages', 'hex');

  await cp(scriptsFolder, join(repositoryFolder, 'scripts'), { recursive: true });
  await mkdir(packageFolder, { recursive: true });
  await writeFile(join(packageFolder, 'rattlebell.json'), '{ "name": "rattlebell__hex", "version": "0.1.0" }\n');
  await writeFile(join(packageFolder, 'CHANGELOG.md'), '# Changelog\n\n## 0.1.0\n');
  runGit(repositoryFolder, ['add', '.']);
  runGit(repositoryFolder, ['commit', '--quiet', '--message', 'feat(hex): add the package']);
  runGit(repositoryFolder, ['update-ref', 'refs/remotes/origin/main', 'main']);
  runGit(repositoryFolder, ['tag', 'hex-v0.1.0']);
};

describe('check-tag.sh', () =>
{
  it('prints the name of the package, also by its relative path under an exported CDPATH', async () =>
  {
    await withTestRepository(async (repositoryFolder) =>
    {
      await tagTestRelease(repositoryFolder);

      const output = execFileSync('scripts/check-tag.sh', ['hex-v0.1.0'], {
        cwd: repositoryFolder,
        encoding: 'utf8',
        env: { ...gitEnvironment, CDPATH: '.' },
        stdio: 'pipe',
      });

      assert.equal(output, 'hex\n');
    });
  });
});
