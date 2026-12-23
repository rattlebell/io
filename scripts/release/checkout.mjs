import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { mergeLogArguments, parseMergeLog } from './changelog.mjs';

const rootFolder = join(import.meta.dirname, '..', '..');

const findPackageFilePath = (packageName, fileName) =>
{
  return join(rootFolder, 'packages', packageName, fileName);
};

const loadOptionalText = async (path) =>
{
  try
  {
    return await readFile(path, 'utf8');
  }
  catch (e)
  {
    if (e.code === 'ENOENT')
    {
      return null;
    }

    throw e;
  }
};

// null for a text that is no JSON.
const parseOptionalJson = (text) =>
{
  try
  {
    return JSON.parse(text);
  }
  catch (e)
  {
    if (e instanceof SyntaxError)
    {
      return null;
    }

    throw e;
  }
};

// null when the package has no changelog yet.
export const loadChangelog = async (packageName) =>
{
  return await loadOptionalText(findPackageFilePath(packageName, 'CHANGELOG.md'));
};

export const saveChangelog = async (packageName, changelog) =>
{
  await writeFile(findPackageFilePath(packageName, 'CHANGELOG.md'), changelog);
};

export const loadManifest = async (packageName) =>
{
  const manifestText = await loadOptionalText(findPackageFilePath(packageName, 'rattlebell.json'));

  if (manifestText === null)
  {
    return { isLoaded: false, failure: 'manifest-missing' };
  }

  const manifest = parseOptionalJson(manifestText);

  if (typeof manifest?.name !== 'string' || typeof manifest.version !== 'string')
  {
    return { isLoaded: false, failure: 'manifest-malformed' };
  }

  return { isLoaded: true, manifest: { name: manifest.name, version: manifest.version } };
};

export const formatManifestFailure = (packageName, failure) =>
{
  switch (failure)
  {
    case 'manifest-missing':
      return `packages/${packageName}/rattlebell.json does not exist`;
    case 'manifest-malformed':
      return `packages/${packageName}/rattlebell.json is no JSON object with a name and a version`;
    default:
      throw new Error(`No text for the failure ${failure}.`);
  }
};

// The newest first.
export const loadMergedPullRequests = () =>
{
  return parseMergeLog(execFileSync('git', mergeLogArguments, { cwd: rootFolder, encoding: 'utf8' }));
};
