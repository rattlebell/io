// Holds scripts/check-verified-build.sh, with the bell and the compiler this repository pins, to refusing what is not
// proven. It needs the proof kit, which scripts/check.sh does without, so it is no *.test.mjs and has a step of its own
// in the job verified-build: node --test scripts/check-verdicts.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';

import { checkoutFolder, readCheckoutFile, runTestScript } from './test-repository.mjs';

const { rattle } = JSON.parse(await readCheckoutFile('tests/rattlebell.json'));
const lock = JSON.parse(await readCheckoutFile('tests/rattlebell.lock'));

const buildManifest = (fields) =>
{
  return JSON.stringify({ version: '0.0.0', description: 'A known verdict.', license: 'Apache-2.0', ...fields });
};

const buildHalfManifest = (fields = {}) =>
{
  return buildManifest({ name: 'half', root: 'src/lib.rt', ...fields });
};

const buildHalf = (body) =>
{
  return `#![dialect(Rust)]

pub fn half(value: u64) -> u64
    ensures { specs.half.AtMostHalf value result }
{
    ${body}
}
`;
};

const rightHalf = buildHalf('value / 2');
const wrongHalf = buildHalf('value / 2 + 1');

const buildProofs = (proofs) =>
{
  return `from RattleGenerated.Prelude use ThisTarget
mod Half ⦃this_target : ThisTarget⦄ where

use Rattle.half.crate.needs as needs
${proofs}`;
};

const buildAnswer = (answer) =>
{
  return `
pub half-half-returns {𝓁} : needs.half-half-returns-goal {𝓁}
half-half-returns ${answer}
`;
};

const axiom = `
axiom unproven {𝓁} : needs.half-half-returns-goal {𝓁}
`;

// The pins of the checkout, and a program that takes the package half by its path, as the test programs take theirs.
// The package is laid out as "Contracts and proofs" in CONTRIBUTING.md says.
const checkedFiles = {
  'package.json': await readCheckoutFile('package.json'),
  'tests/rattlebell.json': buildManifest({
    name: 'program',
    root: 'src/main.rt',
    private: true,
    rattle: rattle,
    dependencies: { half: { path: '../packages/half' } },
  }),
  'tests/rattlebell.lock': JSON.stringify({
    ...lock,
    packages: { half: { source: 'path', path: '../packages/half', dependencies: [] } },
  }),
  'tests/src/main.rt': 'fn main() {}\n',
  'packages/half/rattlebell.json': buildHalfManifest(),
  'packages/half/src/lib.rt': '//! Half of a number.\nmod half;\npub use half::half;\n',
  'packages/half/specs/Lib.antt': 'pub mod Half\npub use Rattle.half.specs.Half as half\npub mod Lemmas\n',
  'packages/half/specs/Half.antt': `from Prim.Native.Nat use ℕ, ◌*◌, ◌≤◌

abbrev pub AtMostHalf : (value : ℕ) → (result : ℕ) → Type 0
AtMostHalf value result = result * 2 ≤ value
`,
  'packages/half/specs/Lemmas.antt': 'pub mod Half\npub mod Laws\n',
  'packages/half/lemmas/Half.antt': `from Prim.Native.Nat use ℕ, ◌≤◌
from Rattle.half.specs.Half use AtMostHalf

pub no_larger : (value result : ℕ) → AtMostHalf value result → result ≤ value
no_larger value result is = grind
`,
  'packages/half/lemmas/Laws.antt': 'pub from Rattle.half.specs.Lemmas.Half use no_larger\n',
  'packages/half/proofs/Lib.antt': `from RattleGenerated.Prelude use ThisTarget
mod proofs ⦃this_target : ThisTarget⦄ where

pub from Rattle.core.specs.Lemmas.Auto use auto as default_tactic

pub mod Half
`,
};

const checkPackage = async ({ half, proofs, otherFiles = {} }) =>
{
  const { status, stdout, stderr } = await runTestScript({
    files: {
      ...checkedFiles,
      'packages/half/src/half.rt': half,
      'packages/half/proofs/Half.antt': buildProofs(proofs),
      ...otherFiles,
    },
    // Ten minutes for a check that takes about ten seconds, so that one that hangs does not hold the job.
    command: ['scripts/check-verified-build.sh', '--timeout', '600'],
    prepareRepository: (repositoryFolder) =>
    {
      return symlink(join(checkoutFolder, 'node_modules'), join(repositoryFolder, 'node_modules'));
    },
  });

  return { status: status, output: stdout + stderr };
};

const verdictCases = [
  {
    name: 'accepts a contract, a law, and a written proof',
    contents: { half: rightHalf, proofs: buildAnswer('known = grind') },
    expectedStatus: 0,
    expectedOutput: /^half 0\.0\.0: accepted$/mu,
  },
  {
    name: 'refuses a goal that no proof answers',
    contents: { half: wrongHalf, proofs: '' },
    expectedStatus: 2,
    expectedOutput: /refused, with 1 unproved goal/u,
  },
  {
    name: 'refuses a goal that a proof answers with a hole',
    contents: { half: wrongHalf, proofs: buildAnswer('known = _') },
    expectedStatus: 2,
    expectedOutput: /can't infer `_`/u,
  },
  {
    name: 'refuses a goal that a proof answers with an axiom',
    contents: { half: wrongHalf, proofs: axiom + buildAnswer('= unproven') },
    expectedStatus: 2,
    expectedOutput: /this rests on the axiom/u,
  },
  {
    name: 'refuses an axiom that no proof uses',
    contents: { half: rightHalf, proofs: axiom },
    expectedStatus: 2,
    expectedOutput: /this rests on the axiom/u,
  },
  {
    name: 'refuses a file of proofs that no mod line lists',
    contents: {
      half: rightHalf,
      proofs: '',
      otherFiles: { 'packages/half/proofs/Unlisted.antt': 'axiom unread : A\n' },
    },
    expectedStatus: 2,
    expectedOutput: /no `mod` line names this file/u,
  },
  {
    name: 'calls a package uncheckable whose manifest names its axioms',
    contents: {
      half: wrongHalf,
      proofs: axiom + buildAnswer('= unproven'),
      otherFiles: {
        'packages/half/rattlebell.json': buildHalfManifest({
          proof: { proved: true, axioms: ['proofs.Half.unproven'] },
        }),
      },
    },
    expectedStatus: 3,
    expectedOutput: /uncheckable, since it uses what the proof system does not check: axioms/u,
  },
];

// Three at a time leave one of the four cores of a runner of CI to the rest of the machine.
describe('check-verified-build.sh', { concurrency: 3 }, () =>
{
  // Each case installs what the store of bell lacks. An install beside a running proof makes and removes hard links to
  // the compiler of that proof, which changes its ctime, and the proof system then gives no verdict.
  before(() =>
  {
    execFileSync(
      join(checkoutFolder, 'node_modules/.bin/bell'),
      ['toolchain', 'install', '--proof-kit', '--frozen-lockfile'],
      { cwd: join(checkoutFolder, 'tests') },
    );
  });

  for (const { name, contents, expectedStatus, expectedOutput } of verdictCases)
  {
    it(name, async () =>
    {
      const { status, output } = await checkPackage(contents);

      assert.equal(status, expectedStatus, output);
      assert.match(output, expectedOutput);
    });
  }
});
