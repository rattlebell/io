import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';

import { withTestRepository } from './release/test-repository.mjs';

const buildManifest = (packagePath) =>
{
  return JSON.stringify({ dependencies: { rattlebell__hex: { path: packagePath } } }, null, 2);
};

const testProgramFiles = {
  'tests/hex/rattlebell.json': buildManifest('../../packages/hex'),
  'tests/hex/src/main.rt': 'fn main() {\n}\n',
};

// A checkout with the package hex, a library that awaits its calls, and no tests of it. Its bell refuses each command,
// so check.sh ends at the latest where it checks the package as a publish would, which is behind the search for both.
const packageFiles = {
  'scripts/none.test.mjs': '',
  'package.json': '{"devDependencies":{"rattlebell":"1.1.0"}}',
  'node_modules/.bin/bell': '#!/bin/sh\nexit 1\n',
  'node_modules/rattlebell/package.json': '{"version":"1.1.0"}',
  'node_modules/rattlebell/dist/bell.mjs': '    COMPILER_CONTAINER_IMAGE = "registry.example/runner@sha256:0";\n',
  LICENSE: '',
  'proofs/Lib.antt': '',
  'packages/hex/LICENSE': '',
  'packages/hex/proofs/Lib.antt': '',
  'packages/hex/rattlebell.json': '{}',
  'tests/rattlebell.json': '{}',
  'tests/src/main.rt': 'fn main() {\n}\n',
  'tests/callers/library/rattlebell.json': buildManifest('../../../packages/hex'),
  'tests/callers/library/src/lib.rt': 'pub mod hex;\n',
};

const runCheck = async (caseFiles) =>
{
  let errorOutput = '';

  await withTestRepository(async (repositoryFolder) =>
  {
    for (const [path, content] of Object.entries({ ...packageFiles, ...caseFiles }))
    {
      await mkdir(dirname(join(repositoryFolder, path)), { recursive: true });
      await writeFile(join(repositoryFolder, path), content, { mode: 0o755 });
    }

    for (const name of ['check.sh', 'common.sh'])
    {
      await cp(join(import.meta.dirname, name), join(repositoryFolder, 'scripts', name));
    }

    errorOutput = spawnSync('scripts/check.sh', { cwd: repositoryFolder, encoding: 'utf8' }).stderr;
  });

  return errorOutput;
};

describe('check.sh', () =>
{
  const acceptedCases = [
    {
      name: 'a test program of its own',
      testFiles: testProgramFiles,
    },
    {
      name: 'a call in io_tests, beside a folder that a build of another branch left behind',
      testFiles: {
        'tests/rattlebell.json': buildManifest('../packages/hex'),
        'tests/src/main.rt': 'fn main() {\n    hex::run();\n}\n',
        'tests/hex/.rattlebell/build/hex_tests': '',
      },
    },
  ];

  for (const { name, testFiles } of acceptedCases)
  {
    it(`takes ${name} as the tests of a package`, async () =>
    {
      assert.match(await runCheck(testFiles), /step "check packages\/hex as a publish would" failed/u);
    });
  }

  const refusedCases = [
    {
      name: 'no tests',
      testFiles: {},
    },
    {
      name: 'a test program without a main, which no build would run',
      testFiles: {
        'tests/hex/rattlebell.json': buildManifest('../../packages/hex'),
        'tests/hex/src/lib.rt': '',
      },
    },
  ];

  for (const { name, testFiles } of refusedCases)
  {
    it(`refuses a package with ${name}`, async () =>
    {
      assert.match(await runCheck(testFiles), /packages\/hex has no tests/u);
    });
  }

  it('takes another package that depends on a package in place of a module that awaits its calls', async () =>
  {
    const errorOutput = await runCheck({
      ...testProgramFiles,
      'tests/callers/library/src/lib.rt': '',
      'packages/hex_text/rattlebell.json': buildManifest('../hex'),
    });

    assert.match(errorOutput, /step "check packages\/hex as a publish would" failed/u);
  });

  it('refuses a package that no library awaits', async () =>
  {
    const errorOutput = await runCheck({ ...testProgramFiles, 'tests/callers/library/src/lib.rt': '' });

    assert.match(errorOutput, /packages\/hex has no module in tests\/callers\/library\/src\/lib\.rt/u);
  });

  it('refuses a module that awaits another copy of the package', async () =>
  {
    const errorOutput = await runCheck({ ...testProgramFiles, 'tests/callers/library/rattlebell.json': '{}' });

    assert.match(errorOutput, /packages\/hex: tests\/callers\/library\/rattlebell\.json has no dependency/u);
  });

  it('refuses a bell that names no image', async () =>
  {
    const errorOutput = await runCheck({ 'node_modules/rattlebell/dist/bell.mjs': '' });

    assert.match(errorOutput, /the installed bell names no COMPILER_CONTAINER_IMAGE/u);
    assert.match(errorOutput, /step "read the image bell builds in" failed/u);
  });

  it('refuses a bell of another version than package.json pins', async () =>
  {
    const errorOutput = await runCheck({ 'node_modules/rattlebell/package.json': '{"version":"1.0.0"}' });

    assert.match(errorOutput, /bell 1\.0\.0 is installed, but package\.json pins 1\.1\.0/u);
    assert.match(errorOutput, /pnpm install --frozen-lockfile/u);
    assert.match(errorOutput, /step "find bell" failed/u);
  });
});
