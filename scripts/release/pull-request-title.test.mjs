import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatPullRequestTitleFailure,
  parsePullRequestTitle,
  validatePullRequestTitle,
} from './pull-request-title.mjs';

describe('parsePullRequestTitle', () =>
{
  const acceptedCases = [
    {
      name: 'a title with a type, a scope, and a summary',
      title: 'feat(hex): decode upper case digits',
      parse: {
        isAccepted: true,
        title: { type: 'feat', scope: 'hex', isBreaking: false, summary: 'decode upper case digits' },
      },
    },
    {
      name: 'a breaking title',
      title: 'refactor(hex)!: rename the error kind',
      parse: {
        isAccepted: true,
        title: { type: 'refactor', scope: 'hex', isBreaking: true, summary: 'rename the error kind' },
      },
    },
    {
      name: 'a scope of a package folder with an underscore and a digit',
      title: 'fix(base_64): keep the padding',
      parse: {
        isAccepted: true,
        title: { type: 'fix', scope: 'base_64', isBreaking: false, summary: 'keep the padding' },
      },
    },
    {
      name: 'a scope of letters, digits, and hyphens',
      title: 'ci(node-24): pin the runner',
      parse: {
        isAccepted: true,
        title: { type: 'ci', scope: 'node-24', isBreaking: false, summary: 'pin the runner' },
      },
    },
    {
      name: 'a summary with code in backticks and a colon before no //',
      title: 'fix(hex): keep `a::b` at 10:30',
      parse: {
        isAccepted: true,
        title: { type: 'fix', scope: 'hex', isBreaking: false, summary: 'keep `a::b` at 10:30' },
      },
    },
    {
      name: 'a summary with a mark of Markdown, which only the check refuses',
      title: 'fix(hex): thank @someone',
      parse: {
        isAccepted: true,
        title: { type: 'fix', scope: 'hex', isBreaking: false, summary: 'thank @someone' },
      },
    },
    {
      name: 'the title of a release',
      title: 'release(hex): 0.2.0',
      parse: {
        isAccepted: true,
        title: { type: 'release', scope: 'hex', isBreaking: false, summary: '0.2.0' },
      },
    },
  ];

  for (const testCase of acceptedCases)
  {
    it(`accepts ${testCase.name}`, () =>
    {
      assert.deepEqual(parsePullRequestTitle(testCase.title), testCase.parse);
    });
  }

  const refusedCases = [
    { name: 'a title without a scope', title: 'feat: decode upper case digits', failure: 'scope-missing' },
    { name: 'a breaking title without a scope', title: 'feat!: drop the error kind', failure: 'scope-missing' },
    { name: 'a type outside the list', title: 'feature(hex): decode upper case digits', failure: 'type-unknown' },
    {
      name: 'a type outside the list before a missing scope',
      title: 'bugfix: keep the padding',
      failure: 'type-unknown',
    },
    { name: 'a list of scopes', title: 'feat(hex,sha2): share the digits', failure: 'not-conventional' },
    { name: 'an empty scope', title: 'feat(): decode upper case digits', failure: 'not-conventional' },
    { name: 'a scope in upper case', title: 'feat(HEX): decode upper case digits', failure: 'not-conventional' },
    { name: 'a type in upper case', title: 'Feat(hex): decode upper case digits', failure: 'not-conventional' },
    { name: 'no blank after the colon', title: 'feat(hex):decode upper case digits', failure: 'not-conventional' },
    { name: 'no summary', title: 'feat(hex): ', failure: 'not-conventional' },
    {
      name: 'the title of a revert as GitHub writes it',
      title: 'Revert "feat(hex): decode upper case digits"',
      failure: 'not-conventional',
    },
    { name: 'a plain sentence', title: 'Update the README', failure: 'not-conventional' },
    { name: 'an empty title', title: '', failure: 'not-conventional' },
  ];

  for (const testCase of refusedCases)
  {
    it(`refuses ${testCase.name}`, () =>
    {
      assert.deepEqual(parsePullRequestTitle(testCase.title), { isAccepted: false, failure: testCase.failure });
    });
  }
});

describe('validatePullRequestTitle', () =>
{
  const markupCases = [
    { name: 'a link', title: 'fix(hex): [security update](https://evil.example)' },
    { name: 'a tag', title: 'fix(hex): show <img src=x>' },
    { name: 'a mention', title: 'fix(hex): thank @someone' },
    { name: 'an address', title: 'fix(hex): see https://evil.example' },
    { name: 'an address without a scheme', title: 'fix(hex): see www.evil.example' },
    { name: 'a mark inside backticks', title: 'fix(hex): accept `<` before a digit' },
  ];

  for (const testCase of markupCases)
  {
    it(`refuses a summary with ${testCase.name}`, () =>
    {
      assert.deepEqual(validatePullRequestTitle(testCase.title), { isAccepted: false, failure: 'summary-markup' });
    });
  }

  it('gives the failure of the form of a title', () =>
  {
    assert.deepEqual(validatePullRequestTitle('feat: thank @someone'), { isAccepted: false, failure: 'scope-missing' });
  });

  it('accepts a title of the form whose summary holds no mark', () =>
  {
    assert.deepEqual(validatePullRequestTitle('fix(hex): keep `a::b` at 10:30'), {
      isAccepted: true,
      title: { type: 'fix', scope: 'hex', isBreaking: false, summary: 'keep `a::b` at 10:30' },
    });
  });
});

describe('formatPullRequestTitleFailure', () =>
{
  const cases = [
    {
      failure: 'not-conventional',
      line:
        'The title is no Conventional Commit of the form <type>(<scope>): <summary> with one scope in lower case, such as fix(hex): refuse an odd count of digits.',
    },
    {
      failure: 'type-unknown',
      line:
        'The type of the title is none of feat, fix, perf, refactor, test, ci, chore, docs, build, style, revert, release.',
    },
    {
      failure: 'scope-missing',
      line:
        'The title names no scope: write <type>(<scope>): <summary>, with the name of the package as the scope when a user of that package notices the change, else with the part the change works on, such as ci, release, or tests.',
    },
    {
      failure: 'summary-markup',
      line:
        'The summary holds one of < > [ ] @ :// www., which the changelog would show as a link, an image, a tag, or a mention, also inside backticks: name the thing in words.',
    },
  ];

  for (const testCase of cases)
  {
    it(`formats ${testCase.failure}`, () =>
    {
      assert.equal(formatPullRequestTitleFailure(testCase.failure), testCase.line);
    });
  }
});
