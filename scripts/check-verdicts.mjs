// Holds scripts/check-verified-build.sh, with the bell and the compiler this repository pins, to refusing what is not
// proven. It needs the proof kit, which scripts/check.sh does without, so it is no *.test.mjs and has a step of its own
// in the job verified-build: node --test scripts/check-verdicts.mjs.
import assert from 'node:assert/strict';
import { readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { runTestScript } from './test-repository.mjs';

const checkoutFolder = join(import.meta.dirname, '..');

const readCheckoutFile = (path) =>
{
  return readFile(join(checkoutFolder, path), 'utf8');
};

const { rattle } = JSON.parse(await readCheckoutFile('tests/rattlebell.json'));
const lock = JSON.parse(await readCheckoutFile('tests/rattlebell.lock'));

const buildManifest = (fields) =>
{
  return JSON.stringify({ version: '0.0.0', description: 'A known verdict.', license: 'Apache-2.0', ...fields });
};

// The pins of the checkout, and a program that takes the package half by its path, as the test programs take theirs.
const programFiles = {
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
};

const specs = `from Prim.Native.Nat use ℕ, ◌*◌, ◌≤◌

abbrev pub AtMostHalf : (value : ℕ) → (result : ℕ) → Type 0
AtMostHalf value result = result * 2 ≤ value
`;

const buildHalf = (body) =>
{
  return `#![dialect(Rust)]

pub fn half(value: u64) -> u64
    ensures { specs.AtMostHalf value result }
{
    ${body}
}
`;
};

const rightHalf = buildHalf('value / 2');
const wrongHalf = buildHalf('value / 2 + 1');

const defaultTactic = `from RattleGenerated.Prelude use ThisTarget
mod proofs ⦃this_target : ThisTarget⦄ where

use Rattle.half.crate.needs as needs

pub from Rattle.core.specs.Lemmas.Auto use auto as default_tactic
`;

const axiom = `
axiom unproven {𝓁} : needs.half-half-returns-goal {𝓁}
`;

const buildAnswer = (answer) =>
{
  return `
pub half-half-returns {𝓁} : needs.half-half-returns-goal {𝓁}
half-half-returns ${answer}
`;
};

const checkPackage = async ({ half, proofs, unlistedProofs, proofKey }) =>
{
  const unlistedFiles = unlistedProofs === undefined ? {} : { 'packages/half/proofs/Unlisted.antt': unlistedProofs };

  const { status, stdout, stderr } = await runTestScript({
    files: {
      ...programFiles,
      'packages/half/rattlebell.json': buildManifest({ name: 'half', root: 'src/lib.rt', proof: proofKey }),
      'packages/half/src/lib.rt': '//! Half of a number.\nmod half;\npub use half::half;\n',
      'packages/half/src/half.rt': half,
      'packages/half/specs/Lib.antt': specs,
      'packages/half/proofs/Lib.antt': proofs,
      ...unlistedFiles,
    },
    command: ['scripts/check-verified-build.sh'],
    prepareRepository: (repositoryFolder) =>
    {
      return symlink(join(checkoutFolder, 'node_modules'), join(repositoryFolder, 'node_modules'));
    },
  });

  return { status: status, output: stdout + stderr };
};

const verdictCases = [
  {
    name: 'accepts a contract that is proven',
    contents: { half: rightHalf, proofs: defaultTactic },
    expectedStatus: 0,
    expectedOutput: /^half 0\.0\.0: accepted$/mu,
  },
  {
    name: 'refuses a goal that no proof answers',
    contents: { half: wrongHalf, proofs: defaultTactic },
    expectedStatus: 2,
    expectedOutput: /refused, with 1 unproved goal/u,
  },
  {
    name: 'refuses a goal that a proof answers with a hole',
    contents: { half: wrongHalf, proofs: defaultTactic + buildAnswer('known = _') },
    expectedStatus: 2,
    expectedOutput: /can't infer `_`/u,
  },
  {
    name: 'refuses a goal that a proof answers with an axiom',
    contents: { half: wrongHalf, proofs: defaultTactic + axiom + buildAnswer('= unproven') },
    expectedStatus: 2,
    expectedOutput: /this rests on the axiom/u,
  },
  {
    name: 'refuses an axiom that no proof uses',
    contents: { half: rightHalf, proofs: defaultTactic + axiom },
    expectedStatus: 2,
    expectedOutput: /this rests on the axiom/u,
  },
  {
    name: 'refuses a file of proofs that no mod line lists',
    contents: { half: rightHalf, proofs: defaultTactic, unlistedProofs: 'axiom unread : A\n' },
    expectedStatus: 2,
    expectedOutput: /no `mod` line names this file/u,
  },
  {
    name: 'calls a package uncheckable whose manifest names its axioms',
    contents: {
      half: wrongHalf,
      proofs: defaultTactic + axiom + buildAnswer('= unproven'),
      proofKey: { proved: true, axioms: ['proofs.unproven'] },
    },
    expectedStatus: 3,
    expectedOutput: /uncheckable, since it uses what the proof system does not check: axioms/u,
  },
];

// Three at a time leave one of the four cores of a runner of CI to the rest of the machine.
describe('check-verified-build.sh', { concurrency: 3 }, () =>
{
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
