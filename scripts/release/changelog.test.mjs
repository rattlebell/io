import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  findNamedPullRequestNumbers,
  findUnreleasedChanges,
  formatChangelogHead,
  formatChangelogSection,
  formatGroupHeading,
  hasChangelogSection,
  insertChangelogSection,
  mergeLogArguments,
  parseMergeLog,
} from './changelog.mjs';
import { runGit, withTestRepository } from '../test-repository.mjs';

// A merge commit as git prints it with mergeLogArguments: the subject, the body from the next line on, and a NUL.
const buildMergeCommit = (subject, bodyLines) =>
{
  return `${[subject, ...bodyLines].join('\n')}\0`;
};

const buildPullRequestMerge = (pullRequest) =>
{
  return buildMergeCommit(`Merge pull request #${pullRequest.number} from rattlebell/feat/some-branch`, [
    pullRequest.title,
  ]);
};

const buildMergedPullRequests = (pullRequests) =>
{
  return parseMergeLog(pullRequests.map(buildPullRequestMerge).join(''));
};

const buildChangelog = (sectionLines) =>
{
  return insertChangelogSection(formatChangelogHead('rattlebell__hex'), sectionLines.join('\n'));
};

// A changelog past the first release of the package, whose section reads one line.
const releasedChangelog = buildChangelog([
  '## 0.1.0',
  '',
  '### Features',
  '',
  '- add the package rattlebell__hex (#1)',
]);

const buildChanges = (pullRequests, changelog, version) =>
{
  return findUnreleasedChanges({
    changelog: changelog,
    mergedPullRequests: buildMergedPullRequests(pullRequests),
    packageName: 'hex',
    version: version,
    crateName: 'rattlebell__hex',
  });
};

// Merges the pull request #9 into main, and leaves the checkout on a branch that stands behind it.
const mergeTestPullRequest = (repositoryFolder) =>
{
  runGit(repositoryFolder, ['commit', '--quiet', '--allow-empty', '--message', 'chore(repo): start']);
  runGit(repositoryFolder, ['branch', 'release/next']);
  runGit(repositoryFolder, ['checkout', '--quiet', '-b', 'feat/hex-upper']);
  runGit(repositoryFolder, ['commit', '--quiet', '--allow-empty', '--message', 'feat(hex): plan the digits']);
  runGit(repositoryFolder, ['checkout', '--quiet', 'main']);
  runGit(repositoryFolder, [
    'merge',
    '--quiet',
    '--no-ff',
    '--message',
    'Merge pull request #9 from rattlebell/feat/hex-upper',
    '--message',
    'feat(hex): decode upper case digits',
    'feat/hex-upper',
  ]);
  runGit(repositoryFolder, ['update-ref', 'refs/remotes/origin/main', 'main']);
  runGit(repositoryFolder, ['checkout', '--quiet', 'release/next']);
};

describe('mergeLogArguments', () =>
{
  it('reads the merges of origin/main, also on a branch that stands behind it', async () =>
  {
    await withTestRepository((repositoryFolder) =>
    {
      mergeTestPullRequest(repositoryFolder);

      assert.deepEqual(parseMergeLog(runGit(repositoryFolder, mergeLogArguments)), [
        { number: 9, title: 'feat(hex): decode upper case digits' },
      ]);
    });
  });

  it('reads a signed merge under log.showSignature, where git prints the answer of gpg first', async () =>
  {
    await withTestRepository(async (repositoryFolder) =>
    {
      mergeTestPullRequest(repositoryFolder);

      const signature = 'gpgsig -----BEGIN PGP SIGNATURE-----\n \n dGVzdA==\n -----END PGP SIGNATURE-----\n';
      const merge = runGit(repositoryFolder, ['cat-file', 'commit', 'origin/main']);
      const signedMerge = merge.replace('\n\n', `\n${signature}\n`);
      const signedMergeId = runGit(
        repositoryFolder,
        ['hash-object', '-t', 'commit', '-w', '--stdin'],
        signedMerge,
      ).trim();
      const gpgPath = join(repositoryFolder, 'gpg.sh');

      await writeFile(gpgPath, '#!/bin/sh\necho "gpg: Signature made by a test" >&2\nexit 1\n', { mode: 0o755 });
      runGit(repositoryFolder, ['update-ref', 'refs/remotes/origin/main', signedMergeId]);
      runGit(repositoryFolder, ['config', 'gpg.program', gpgPath]);
      runGit(repositoryFolder, ['config', 'log.showSignature', 'true']);

      assert.deepEqual(parseMergeLog(runGit(repositoryFolder, mergeLogArguments)), [
        { number: 9, title: 'feat(hex): decode upper case digits' },
      ]);
    });
  });
});

describe('parseMergeLog', () =>
{
  it('reads the number and the title of each merged pull request, in the order of the log', () =>
  {
    const mergeLog = [
      buildPullRequestMerge({ number: 5, title: 'feat(hex): decode upper case digits' }),
      buildPullRequestMerge({ number: 3, title: 'ci(release): check the title of a pull request' }),
    ].join('');

    assert.deepEqual(parseMergeLog(mergeLog), [
      { number: 5, title: 'feat(hex): decode upper case digits' },
      { number: 3, title: 'ci(release): check the title of a pull request' },
    ]);
  });

  it('takes the first line of a body of several lines as the title', () =>
  {
    const mergeLog = buildMergeCommit('Merge pull request #7 from rattlebell/feat/hex-upper', [
      'feat(hex): decode upper case digits',
      '',
      'A description the merge carries below the title.',
    ]);

    assert.deepEqual(parseMergeLog(mergeLog), [{ number: 7, title: 'feat(hex): decode upper case digits' }]);
  });

  const emptyCases = [
    { name: 'a merge of a branch by hand', mergeLog: buildMergeCommit("Merge branch 'main' into feat/hex-upper", []) },
    {
      name: 'a merge of a pull request without a body',
      mergeLog: buildMergeCommit('Merge pull request #7 from rattlebell/feat/hex-upper', []),
    },
    { name: 'an empty log', mergeLog: '' },
  ];

  for (const testCase of emptyCases)
  {
    it(`reads no pull request from ${testCase.name}`, () =>
    {
      assert.deepEqual(parseMergeLog(testCase.mergeLog), []);
    });
  }
});

describe('findNamedPullRequestNumbers', () =>
{
  it('reads the numbers of the parenthesis that ends a line', () =>
  {
    const changelog = [
      '# Changelog',
      '',
      '## 0.2.1',
      '',
      '- decode upper case digits (#7)',
      '- keep the padding (#12, #14)',
    ].join('\n');

    assert.deepEqual(findNamedPullRequestNumbers(changelog), new Set([7, 12, 14]));
  });

  const unnamedCases = [
    { name: 'a number a summary mentions', line: '- keep the padding that #3 broke (#12)', namedNumbers: [12] },
    {
      name: 'a number in a parenthesis that does not end the line',
      line: '- keep the padding (#3) of every length',
      namedNumbers: [],
    },
    { name: 'a number in a sentence a releaser wrote', line: 'See #3 for the steps.', namedNumbers: [] },
  ];

  for (const testCase of unnamedCases)
  {
    it(`reads no name from ${testCase.name}`, () =>
    {
      assert.deepEqual(findNamedPullRequestNumbers(testCase.line), new Set(testCase.namedNumbers));
    });
  }

  it('reads the digits of a number whole, so #25 does not name #2', () =>
  {
    assert.deepEqual(findNamedPullRequestNumbers('- decode upper case digits (#25)'), new Set([25]));
  });
});

describe('findUnreleasedChanges', () =>
{
  it('gives an entry for each title of the scope of the package that the changelog reads', () =>
  {
    const changes = buildChanges(
      [
        { number: 9, title: 'refactor(hex)!: rename the error kind' },
        { number: 8, title: 'perf(hex): decode in one pass' },
        { number: 7, title: 'fix(hex): refuse an odd count of digits' },
        { number: 5, title: 'feat(hex): decode upper case digits' },
      ],
      releasedChangelog,
      '0.2.0',
    );

    assert.deepEqual(changes, {
      entries: [
        { group: 'breaking', summary: 'rename the error kind', pullRequestNumbers: [9] },
        { group: 'performance', summary: 'decode in one pass', pullRequestNumbers: [8] },
        { group: 'fixes', summary: 'refuse an odd count of digits', pullRequestNumbers: [7] },
        { group: 'features', summary: 'decode upper case digits', pullRequestNumbers: [5] },
      ],
      pullRequestsToWriteByHand: [],
    });
  });

  const skippedCases = [
    { name: 'a title of another package', title: 'feat(sha2): hash in one pass' },
    { name: 'a title of a scope that starts with the name of the package', title: 'feat(hex_dump): print offsets' },
    { name: 'a title of a type the changelog does not read', title: 'refactor(hex): give the table one home' },
    { name: 'a title without a scope', title: 'feat: decode upper case digits' },
    { name: 'a title without the form', title: 'Update the README' },
    { name: 'a title of another package with a mark of Markdown', title: 'fix(sha2): thank @someone' },
  ];

  for (const testCase of skippedCases)
  {
    it(`gives neither an entry nor a pull request to write by hand for ${testCase.name}`, () =>
    {
      assert.deepEqual(buildChanges([{ number: 6, title: testCase.title }], releasedChangelog, '0.2.0'), {
        entries: [],
        pullRequestsToWriteByHand: [],
      });
    });
  }

  it('gives a title of the package with a mark of Markdown as a pull request to write by hand, not as an entry', () =>
  {
    assert.deepEqual(
      buildChanges(
        [
          { number: 8, title: 'fix(hex): accept `<` before a digit' },
          { number: 7, title: 'fix(hex): refuse an odd count of digits' },
        ],
        releasedChangelog,
        '0.2.0',
      ),
      {
        entries: [{ group: 'fixes', summary: 'refuse an odd count of digits', pullRequestNumbers: [7] }],
        pullRequestsToWriteByHand: [{ number: 8, title: 'fix(hex): accept `<` before a digit', group: 'fixes' }],
      },
    );
  });

  it('gives no entry for a pull request whose line formatChangelogSection wrote', () =>
  {
    const section = formatChangelogSection({
      version: '0.2.1',
      changes: buildChanges([{ number: 2, title: 'feat(hex): decode upper case digits' }], releasedChangelog, '0.2.0'),
      crateName: 'rattlebell__hex',
    });

    const changes = buildChanges(
      [
        { number: 25, title: 'fix(hex): refuse an odd count of digits' },
        { number: 2, title: 'feat(hex): decode upper case digits' },
      ],
      insertChangelogSection(releasedChangelog, section),
      '0.2.2',
    );

    assert.deepEqual(changes.entries, [
      { group: 'fixes', summary: 'refuse an odd count of digits', pullRequestNumbers: [25] },
    ]);
  });
});

describe('findUnreleasedChanges of a first release', () =>
{
  const pullRequests = [
    { number: 15, title: 'fix(hex): keep the padding' },
    { number: 12, title: 'fix(hex): accept `<` before a digit' },
    { number: 11, title: 'ci(hex): pin the runner' },
    { number: 10, title: 'feat(sha2): hash in one pass' },
    { number: 9, title: 'feat(hex): decode upper case digits' },
  ];

  const firstReleaseEntry = {
    group: 'features',
    summary: 'add the package rattlebell__hex',
    pullRequestNumbers: [9, 12, 15],
  };

  const cases = [
    {
      name: 'a changelog of the head alone',
      changelog: formatChangelogHead('rattlebell__hex'),
      entries: [firstReleaseEntry],
    },
    {
      name: 'a section of the version that lacks one of the pull requests',
      changelog: buildChangelog([
        '## 0.1.0',
        '',
        '### Features',
        '',
        '- add the package rattlebell__hex (#9, #15)',
      ]),
      entries: [firstReleaseEntry],
    },
    {
      name: 'a section of the version that names every pull request',
      changelog: buildChangelog([
        '## 0.1.0',
        '',
        '### Features',
        '',
        '- add the package rattlebell__hex (#9, #12, #15)',
      ]),
      entries: [],
    },
    {
      name: 'a section whose heading goes on after the version and names every pull request',
      changelog: buildChangelog([
        '## 0.1.0 (2026-12-21)',
        '',
        '- add the package rattlebell__hex (#9, #12, #15)',
      ]),
      entries: [],
    },
  ];

  for (const testCase of cases)
  {
    it(`gives one line until the section names every pull request, none to write by hand, for ${testCase.name}`, () =>
    {
      assert.deepEqual(buildChanges(pullRequests, testCase.changelog, '0.1.0'), {
        entries: testCase.entries,
        pullRequestsToWriteByHand: [],
      });
    });
  }

  const sectionCases = [
    {
      name: 'the numbers in rising order',
      pullRequests: pullRequests,
      line: '- add the package rattlebell__hex (#9, #12, #15)',
    },
    {
      name: 'no parenthesis for a package with no pull request of a group',
      pullRequests: [{ number: 11, title: 'ci(hex): pin the runner' }],
      line: '- add the package rattlebell__hex',
    },
  ];

  for (const testCase of sectionCases)
  {
    it(`writes the one line under Features, with ${testCase.name}`, () =>
    {
      const changes = buildChanges(testCase.pullRequests, formatChangelogHead('rattlebell__hex'), '0.1.0');

      assert.equal(
        formatChangelogSection({ version: '0.1.0', changes: changes, crateName: 'rattlebell__hex' }),
        ['## 0.1.0', '', '### Features', '', testCase.line].join('\n'),
      );
    });
  }

  it('gives no entry once the section stands for a package with no pull request of a group', () =>
  {
    const changelog = buildChangelog(['## 0.1.0', '', '### Features', '', '- add the package rattlebell__hex']);

    assert.deepEqual(buildChanges([{ number: 11, title: 'ci(hex): pin the runner' }], changelog, '0.1.0'), {
      entries: [],
      pullRequestsToWriteByHand: [],
    });
  });

  it('reads a release as a later one once the changelog holds the section of another version', () =>
  {
    const changelog = buildChangelog(['## 0.0.9', '', '- add the package rattlebell__hex (#1)']);

    assert.deepEqual(buildChanges(pullRequests, changelog, '0.1.0'), {
      entries: [
        { group: 'fixes', summary: 'keep the padding', pullRequestNumbers: [15] },
        { group: 'features', summary: 'decode upper case digits', pullRequestNumbers: [9] },
      ],
      pullRequestsToWriteByHand: [{ number: 12, title: 'fix(hex): accept `<` before a digit', group: 'fixes' }],
    });
  });
});

describe('formatChangelogSection', () =>
{
  it('lists the entries under the heading of their group, the groups in their order', () =>
  {
    const changes = buildChanges(
      [
        { number: 7, title: 'fix(hex): refuse an odd count of digits' },
        { number: 6, title: 'feat(hex): decode upper case digits' },
        { number: 5, title: 'refactor(hex)!: rename the error kind' },
        { number: 4, title: 'feat(hex): encode into a given buffer' },
        { number: 3, title: 'perf(hex): decode in one pass' },
      ],
      releasedChangelog,
      '0.2.0',
    );

    assert.equal(
      formatChangelogSection({ version: '0.3.0', changes: changes, crateName: 'rattlebell__hex' }),
      [
        '## 0.3.0',
        '',
        '### Breaking changes',
        '',
        '- rename the error kind (#5)',
        '',
        '### Features',
        '',
        '- decode upper case digits (#6)',
        '- encode into a given buffer (#4)',
        '',
        '### Performance',
        '',
        '- decode in one pass (#3)',
        '',
        '### Fixes',
        '',
        '- refuse an odd count of digits (#7)',
      ].join('\n'),
    );
  });

  it('says that a release without an entry changed nothing for a user of the package', () =>
  {
    assert.equal(
      formatChangelogSection({
        version: '0.3.1',
        changes: { entries: [], pullRequestsToWriteByHand: [] },
        crateName: 'rattlebell__hex',
      }),
      ['## 0.3.1', '', 'No change that a user of `rattlebell__hex` notices.'].join('\n'),
    );
  });

  it('gives the heading alone to a release whose only change is to write by hand', () =>
  {
    const changes = buildChanges(
      [{ number: 8, title: 'fix(hex): accept `<` before a digit' }],
      releasedChangelog,
      '0.2.0',
    );

    assert.equal(
      formatChangelogSection({ version: '0.3.2', changes: changes, crateName: 'rattlebell__hex' }),
      '## 0.3.2',
    );
  });
});

describe('formatGroupHeading', () =>
{
  it('gives the heading of a group as a section writes it', () =>
  {
    assert.equal(formatGroupHeading('fixes'), '### Fixes');
  });
});

describe('formatChangelogHead', () =>
{
  it('names the crate of the package', () =>
  {
    assert.equal(
      formatChangelogHead('rattlebell__hex'),
      [
        '# Changelog',
        '',
        'What changed for a user of `rattlebell__hex` in each release, the newest first.',
        '',
      ].join('\n'),
    );
  });
});

describe('hasChangelogSection', () =>
{
  const changelog = ['# Changelog', '', '## 0.2.10', '', '- decode upper case digits (#7)', ''].join('\n');

  it('finds the section of a version by its heading', () =>
  {
    assert.equal(hasChangelogSection(changelog, '0.2.10'), true);
  });

  it('finds a section whose heading goes on after the version', () =>
  {
    assert.equal(hasChangelogSection('## 0.3.0 (2026-12-21)', '0.3.0'), true);
  });

  for (const version of ['0.2.1', '0.2.10-beta.1', '0.3.0'])
  {
    it(`finds no section of ${version} beside the one of 0.2.10`, () =>
    {
      assert.equal(hasChangelogSection(changelog, version), false);
    });
  }
});

describe('insertChangelogSection', () =>
{
  const section = ['## 0.3.0', '', '### Features', '', '- decode upper case digits (#7)'].join('\n');

  it('puts the section before the first one the changelog holds', () =>
  {
    const changelog = [
      '# Changelog',
      '',
      'What changed.',
      '',
      '## 0.2.1',
      '',
      '- encode into a given buffer (#4)',
      '',
    ].join('\n');

    assert.equal(
      insertChangelogSection(changelog, section),
      [
        '# Changelog',
        '',
        'What changed.',
        '',
        '## 0.3.0',
        '',
        '### Features',
        '',
        '- decode upper case digits (#7)',
        '',
        '## 0.2.1',
        '',
        '- encode into a given buffer (#4)',
        '',
      ].join('\n'),
    );
  });

  it('puts the section at the end of a changelog without one', () =>
  {
    const changelog = ['# Changelog', '', 'What changed.', ''].join('\n');

    assert.equal(
      insertChangelogSection(changelog, section),
      [
        '# Changelog',
        '',
        'What changed.',
        '',
        '## 0.3.0',
        '',
        '### Features',
        '',
        '- decode upper case digits (#7)',
        '',
      ].join('\n'),
    );
  });
});
