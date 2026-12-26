import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildInstalledBell,
  runTestScript,
  withTestRepository,
  writeTestFiles,
} from './release/test-repository.mjs';

// Prints what it is asked for, then does what the file named after the command in the folder of the program says.
const bell = '#!/bin/sh\necho "bell $*"\n[ ! -f "$1" ] || . "./$1"\n';

const programFiles = {
  'examples/first/src/main.rt': '',
  'tests/kit/src/lib.rt': '',
  'tests/second/src/main.rt': '',
  'tests/third/src/main.rt': '',
};

const checkVerifiedBuild = (files, scriptArguments = [], environment = {}) =>
{
  return withTestRepository(async (repositoryFolder) =>
  {
    await writeTestFiles(repositoryFolder, { ...buildInstalledBell(bell), ...files });

    return runTestScript(repositoryFolder, ['scripts/check-verified-build.sh', ...scriptArguments], environment);
  });
};

describe('check-verified-build.sh', () =>
{
  it('installs and checks each program, and hands its arguments to each check', async () =>
  {
    const { status, stdout } = await checkVerifiedBuild(programFiles, ['--timeout', '1800']);

    assert.equal(status, 0);
    assert.deepEqual(stdout.trimEnd().split('\n'), [
      'check-verified-build.sh: examples/first',
      'bell install --frozen-lockfile',
      'bell check --timeout 1800',
      'check-verified-build.sh: tests/second',
      'bell install --frozen-lockfile',
      'bell check --timeout 1800',
      'check-verified-build.sh: tests/third',
      'bell install --frozen-lockfile',
      'bell check --timeout 1800',
    ]);
  });

  it('refuses a checkout without a program', async () =>
  {
    const run = await checkVerifiedBuild({ 'tests/kit/src/lib.rt': '' });

    assert.deepEqual(run, {
      status: 1,
      stdout: '',
      stderr: 'check-verified-build.sh: the checkout holds no program\n',
    });
  });

  it('checks each program behind one that failed, and exits with the status of the first', async () =>
  {
    const { status, stdout } = await checkVerifiedBuild({
      ...programFiles,
      'examples/first/check': 'exit 3\n',
      'tests/second/install': 'exit 1\n',
    });

    assert.equal(status, 3);
    assert.deepEqual(stdout.trimEnd().split('\n'), [
      'check-verified-build.sh: examples/first',
      'bell install --frozen-lockfile',
      'bell check',
      'check-verified-build.sh: tests/second',
      'bell install --frozen-lockfile',
      'check-verified-build.sh: tests/third',
      'bell install --frozen-lockfile',
      'bell check',
    ]);
  });

  it('starts no further check after Ctrl-C, which bell itself outlives', async () =>
  {
    const { status, stdout } = await checkVerifiedBuild({
      ...programFiles,
      'examples/first/check': "trap '' INT\nkill -INT 0\necho 'its verdict'\nexit 3\n",
    });

    assert.equal(status, 130);
    assert.deepEqual(stdout.trimEnd().split('\n'), [
      'check-verified-build.sh: examples/first',
      'bell install --frozen-lockfile',
      'bell check',
      'its verdict',
    ]);
  });

  it('checks on a machine without GNU time', async () =>
  {
    const { status, stdout, stderr } = await checkVerifiedBuild(
      { 'examples/first/src/main.rt': '', 'examples/first/check': 'exit 2\n', 'bin/time': '#!/bin/sh\nexit 1\n' },
      [],
      { PATH: `bin:${process.env.PATH}` },
    );

    assert.equal(status, 2);
    assert.match(stdout, /^bell check$/mu);
    assert.equal(stderr, '');
  });
});
