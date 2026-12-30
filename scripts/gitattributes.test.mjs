import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';

import { runGit, withTestRepository } from './test-repository.mjs';

const checkoutFolder = join(import.meta.dirname, '..');

const readCheckoutFile = (path) =>
{
  return readFile(join(checkoutFolder, path), 'utf8');
};

// The file as a branch writes it that adds its own module after the example, with comments in words of its own.
const buildAfterExample = (example, module) =>
{
  return example.replaceAll('Source', module).replaceAll(/^--.*$/gmu, `-- About ${module}.`);
};

const commitFile = async (repositoryFolder, path, content) =>
{
  const filePath = join(repositoryFolder, path);

  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
  runGit(repositoryFolder, ['add', '--all']);
  runGit(repositoryFolder, ['commit', '--quiet', '--message', `add ${path}`]);
};

// Merges two branches that each create the file, and gives the file that comes of it.
const mergeCreatedFile = (path, mainContent, branchContent) =>
{
  return withTestRepository(async (repositoryFolder) =>
  {
    await commitFile(repositoryFolder, '.gitattributes', await readCheckoutFile('.gitattributes'));
    runGit(repositoryFolder, ['switch', '--quiet', '--create', 'branch']);
    await commitFile(repositoryFolder, path, branchContent);
    runGit(repositoryFolder, ['switch', '--quiet', 'main']);
    await commitFile(repositoryFolder, path, mainContent);
    runGit(repositoryFolder, ['merge', '--quiet', '--no-edit', 'branch']);

    return readFile(join(repositoryFolder, path), 'utf8');
  });
};

describe('.gitattributes', () =>
{
  for (const file of ['specs/Lib.antt', 'proofs/Lib.antt', 'proofs/Invariants.antt'])
  {
    it(`joins two branches that each create ${file} after the example`, async () =>
    {
      const path = `packages/secure_random/${file}`;
      const example = await readCheckoutFile(path);
      const headContent = buildAfterExample(example, 'Head');
      const bodyContent = buildAfterExample(example, 'Body');
      const headLines = headContent.split('\n');
      const addedLines = bodyContent.split('\n').filter((line) => !headLines.includes(line));

      const merged = await mergeCreatedFile(path, headContent, bodyContent);

      assert.equal(merged, headContent + addedLines.map((line) => `${line}\n`).join(''));
    });
  }
});
