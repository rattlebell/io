import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runGit, runTestScript } from '../test-repository.mjs';

const packageFiles = {
  'packages/hex/rattlebell.json': '{ "name": "rattlebell__hex", "version": "0.1.0" }\n',
  'packages/hex/CHANGELOG.md': '# Changelog\n\n## 0.1.0\n',
};

// Commits all that the repository holds, and tags the commit on origin/main.
const tagTestRelease = (repositoryFolder) =>
{
  runGit(repositoryFolder, ['add', '.']);
  runGit(repositoryFolder, ['commit', '--quiet', '--message', 'feat(hex): add the package']);
  runGit(repositoryFolder, ['update-ref', 'refs/remotes/origin/main', 'main']);
  runGit(repositoryFolder, ['tag', 'hex-v0.1.0']);
};

describe('check-tag.sh', () =>
{
  it('prints the name of the package, also by its relative path under an exported CDPATH', async () =>
  {
    const run = await runTestScript({
      files: packageFiles,
      command: ['scripts/check-tag.sh', 'hex-v0.1.0'],
      environment: { CDPATH: '.' },
      prepareRepository: tagTestRelease,
    });

    assert.deepEqual(run, { status: 0, stdout: 'hex\n', stderr: '' });
  });
});
