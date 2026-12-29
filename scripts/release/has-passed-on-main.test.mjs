import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { describe, it } from 'node:test';

const scriptPath = join(import.meta.dirname, '../has-passed-on-main.mjs');

const commit = '78264d7089d0ca803ad44f10424977e0428a85ab';

// A run as the API of GitHub gives it, without the fields nobody reads.
const passedRun = {
  path: '.github/workflows/ci.yml',
  event: 'push',
  head_branch: 'main',
  head_sha: commit,
  status: 'completed',
  conclusion: 'success',
  html_url: 'https://github.com/rattlebell/io/actions/runs/1',
};

// Runs the script against an API that gives this one answer, and returns the run with the requests the API got.
const askApi = async ({ status = 200, body }) =>
{
  const requests = [];
  const server = createServer((request, response) =>
  {
    requests.push({ url: request.url, authorization: request.headers.authorization });
    response.writeHead(status, { 'content-type': 'application/json' }).end(body);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try
  {
    const environment = {
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
      GITHUB_REPOSITORY: 'rattlebell/io',
      GITHUB_SHA: commit,
      GITHUB_TOKEN: 'token-of-the-job',
    };
    // Not the runTestScript of the other tests: this process has to answer the script while it runs.
    const run = spawn(process.execPath, [scriptPath], { env: { ...process.env, ...environment } });
    const [[exitCode], stdout, stderr] = await Promise.all([once(run, 'close'), text(run.stdout), text(run.stderr)]);

    return { status: exitCode, stdout: stdout, stderr: stderr, requests: requests };
  }
  finally
  {
    server.close();
  }
};

const askRuns = (runs) => askApi({ body: JSON.stringify({ total_count: runs.length, workflow_runs: runs }) });

describe('has-passed-on-main.mjs', () =>
{
  it('prints true for a commit whose run on main passed, which it asks for with the token', async () =>
  {
    const { status, stdout, requests } = await askRuns([passedRun]);

    assert.deepEqual({ status, stdout }, { status: 0, stdout: 'true\n' });
    assert.deepEqual(requests, [
      {
        url:
          '/repos/rattlebell/io/actions/workflows/ci.yml/runs' +
          `?head_sha=${commit}&event=push&branch=main&per_page=100`,
        authorization: 'Bearer token-of-the-job',
      },
    ]);
  });

  const unpassedCases = [
    { name: 'a commit without a run', runs: [] },
    { name: 'a run at work', runs: [{ ...passedRun, status: 'in_progress', conclusion: null }] },
    { name: 'a run at work again, after it passed', runs: [{ ...passedRun, status: 'queued' }] },
    { name: 'a failed run', runs: [{ ...passedRun, conclusion: 'failure' }] },
    { name: 'a cancelled run', runs: [{ ...passedRun, conclusion: 'cancelled' }] },
    { name: 'a failed run beside one that passed', runs: [passedRun, { ...passedRun, conclusion: 'failure' }] },
    { name: 'a run of another commit', runs: [{ ...passedRun, head_sha: commit.replace('7', '8') }] },
    { name: 'a run of another branch', runs: [{ ...passedRun, head_branch: 'feat/hex' }] },
    { name: 'a run of a pull request', runs: [{ ...passedRun, event: 'pull_request' }] },
    { name: 'a run of another workflow', runs: [{ ...passedRun, path: '.github/workflows/publish.yml' }] },
  ];

  for (const { name, runs } of unpassedCases)
  {
    it(`prints false for ${name}`, async () =>
    {
      const { status, stdout } = await askRuns(runs);

      assert.deepEqual({ status, stdout }, { status: 0, stdout: 'false\n' });
    });
  }

  const unreadableCases = [
    { name: 'a refusal, whatever it holds', status: 403, body: JSON.stringify({ workflow_runs: [passedRun] }) },
    { name: 'an answer that is no JSON', body: '<html>' },
    { name: 'an answer without runs', body: '{}' },
  ];

  for (const { name, ...answer } of unreadableCases)
  {
    it(`prints false for ${name}, and says so`, async () =>
    {
      const { status, stdout, stderr } = await askApi(answer);

      assert.deepEqual({ status, stdout }, { status: 0, stdout: 'false\n' });
      assert.match(stderr, /could not be read: /u);
    });
  }
});
