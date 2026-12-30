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

const getLines = (content) =>
{
  return content.split('\n').filter((line) => line !== '');
};

// The example with the lines of a further module behind those of Source.
const addLaterModule = (example) =>
{
  const sourceLines = getLines(example).filter((line) => line.includes('Source'));

  return example + sourceLines.map((line) => `${line.replaceAll('Source', 'LaterModule')}\n`).join('');
};

const mergeCases = ['specs/Lib.antt', 'proofs/Lib.antt', 'proofs/Invariants.antt'].flatMap((file) =>
{
  return [
    { file: file, place: 'at the end', buildExample: (example) => example },
    { file: file, place: 'before another', buildExample: addLaterModule },
  ];
});

describe('.gitattributes', () =>
{
  for (const { file, place, buildExample } of mergeCases)
  {
    it(`joins two branches that each create ${file} with a module ${place}`, async () =>
    {
      const path = `packages/secure_random/${file}`;
      const example = buildExample(await readCheckoutFile(path));
      // No module of the package has these names, so a line stands twice only through the merge.
      const mainContent = buildAfterExample(example, 'ModuleOfMain');
      const branchContent = buildAfterExample(example, 'ModuleOfBranch');

      const merged = await mergeCreatedFile(path, mainContent, branchContent);

      // Each line stands once, in whatever order, behind the lines that belong to no module.
      assert.ok(merged.startsWith(example.slice(0, example.indexOf('pub mod'))), merged);
      assert.deepEqual(getLines(merged).sort(), [...new Set(getLines(mainContent + branchContent))].sort());
    });
  }
});
