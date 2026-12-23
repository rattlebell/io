import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';

// Git takes its repository from a variable such as GIT_DIR before the folder it runs in, so a test passes on none
// of the git variables of its own process, and sets the identity of no person and no configuration of the machine.
export const gitEnvironment = {
  ...Object.fromEntries(Object.entries(process.env).filter((entry) => !entry[0].startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

export const runGit = (repositoryFolder, gitArguments, input = '') =>
{
  return execFileSync('git', gitArguments, {
    cwd: repositoryFolder,
    encoding: 'utf8',
    env: gitEnvironment,
    input: input,
    stdio: 'pipe',
  });
};

// Hands the folder of a new repository with the branch main to the test, and deletes it after the test.
export const withTestRepository = async (testRepository) =>
{
  const repositoryFolder = await mkdtemp(join(tmpdir(), 'io-release-test-'));

  try
  {
    runGit(repositoryFolder, ['init', '--quiet', '--initial-branch=main']);
    await testRepository(repositoryFolder);
  }
  finally
  {
    await rm(repositoryFolder, { recursive: true, force: true });
  }
};
