// Prints true where CI has passed on the commit GITHUB_SHA as a commit of main, and false where it has not, or where
// anything leaves that in doubt. publish.yml asks for the commit of a release tag. What the answer rests on goes to
// stderr. GITHUB_TOKEN has to read the runs of the workflows, and the other variables are those of every job.

const loadRunsOnMain = async (commit) =>
{
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
  const query = new URLSearchParams({ head_sha: commit, event: 'push', branch: 'main', per_page: '100' });
  const response = await fetch(
    `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?${query}`,
    {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${GITHUB_TOKEN}` },
      signal: AbortSignal.timeout(30_000),
    },
  );

  if (!response.ok)
  {
    throw new Error(`GitHub answers with the status ${response.status}`);
  }

  return (await response.json()).workflow_runs;
};

// Asks again for what the query asked for, so that no answer to another question counts.
const isPassedRunOnMain = (run, commit) =>
  run.path === '.github/workflows/ci.yml' &&
  run.event === 'push' &&
  run.head_branch === 'main' &&
  run.head_sha === commit &&
  run.status === 'completed' &&
  run.conclusion === 'success';

const hasPassedOnMain = async (commit) =>
{
  try
  {
    const runs = await loadRunsOnMain(commit);

    console.error(`runs of CI on main at ${commit}: ${runs.length}`);

    for (const run of runs)
    {
      console.error(`${run.html_url}: ${run.status}, ${run.conclusion}`);
    }

    return runs.length > 0 && runs.every((run) => isPassedRunOnMain(run, commit));
  }
  catch (e)
  {
    console.error(`the runs of CI on main at ${commit} could not be read: ${e.message}`);

    return false;
  }
};

console.log(await hasPassedOnMain(process.env.GITHUB_SHA));
