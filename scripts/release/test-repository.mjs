import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';

// Git takes its repository from a variable such as GIT_DIR before the folder it runs in, so a test passes on none
// of the git variables of its own process, and sets the identity of no person and no configuration of the machine.
const gitEnvironment = {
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

// The bell that package.json pins, as pnpm installs it, whose command is the script.
export const buildInstalledBell = (bellScript) =>
{
  return {
    'package.json': '{"devDependencies":{"rattlebell":"1.1.0"}}',
    'node_modules/.bin/bell': bellScript,
    'node_modules/rattlebell/package.json': '{"version":"1.1.0"}',
  };
};

// Copies the scripts into the repository without their tests, which check.sh would run, and writes each file by its
// path. A test can run each one, since some stand in for a program.
export const writeTestFiles = async (repositoryFolder, files) =>
{
  await cp(join(import.meta.dirname, '..'), join(repositoryFolder, 'scripts'), {
    recursive: true,
    filter: (path) => !path.endsWith('.test.mjs'),
  });

  for (const [path, content] of Object.entries(files))
  {
    const filePath = join(repositoryFolder, path);

    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, content, { mode: 0o755 });
  }
};

// Runs a script in the folder of the repository, and gives its status and what it printed. The script has a process
// group of its own, so a program of the test can send the group Ctrl-C.
export const runTestScript = async (repositoryFolder, [script, ...scriptArguments], environment = {}) =>
{
  const run = spawn(script, scriptArguments, {
    cwd: repositoryFolder,
    detached: true,
    env: { ...gitEnvironment, ...environment },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const [[status], stdout, stderr] = await Promise.all([once(run, 'close'), text(run.stdout), text(run.stderr)]);

  return { status: status, stdout: stdout, stderr: stderr };
};

// Hands the folder of a new repository with the branch main to the test, returns what the test does, and deletes the
// folder after it.
export const withTestRepository = async (testRepository) =>
{
  const repositoryFolder = await mkdtemp(join(tmpdir(), 'io-release-test-'));

  try
  {
    runGit(repositoryFolder, ['init', '--quiet', '--initial-branch=main']);

    return await testRepository(repositoryFolder);
  }
  finally
  {
    await rm(repositoryFolder, { recursive: true, force: true });
  }
};
