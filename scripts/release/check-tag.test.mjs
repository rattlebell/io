import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runGit, runTestScript, withTestRepository, writeTestFiles } from './test-repository.mjs';

// Commits the package hex at 0.1.0 with its changelog and the scripts, and tags the commit on origin/main.
const tagTestRelease = async (repositoryFolder) =>
{
  await writeTestFiles(repositoryFolder, {
    'packages/hex/rattlebell.json': '{ "name": "rattlebell__hex", "version": "0.1.0" }\n',
    'packages/hex/CHANGELOG.md': '# Changelog\n\n## 0.1.0\n',
  });
  runGit(repositoryFolder, ['add', '.']);
  runGit(repositoryFolder, ['commit', '--quiet', '--message', 'feat(hex): add the package']);
  runGit(repositoryFolder, ['update-ref', 'refs/remotes/origin/main', 'main']);
  runGit(repositoryFolder, ['tag', 'hex-v0.1.0']);
};

describe('check-tag.sh', () =>
{
  it('prints the name of the package, also by its relative path under an exported CDPATH', async () =>
  {
    const run = await withTestRepository(async (repositoryFolder) =>
    {
      await tagTestRelease(repositoryFolder);

      return runTestScript(repositoryFolder, ['scripts/check-tag.sh', 'hex-v0.1.0'], { CDPATH: '.' });
    });

    assert.deepEqual(run, { status: 0, stdout: 'hex\n', stderr: '' });
  });
});
