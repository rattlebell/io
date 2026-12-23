import { formatPullRequestTitleFailure, validatePullRequestTitle } from './release/pull-request-title.mjs';

const checkPullRequestTitle = () =>
{
  if (process.argv.length !== 3)
  {
    console.error('check-pull-request-title.mjs: usage: node scripts/check-pull-request-title.mjs <title>');
    process.exitCode = 1;

    return;
  }

  const validation = validatePullRequestTitle(process.argv[2]);

  if (!validation.isAccepted)
  {
    console.log(`::error::${formatPullRequestTitleFailure(validation.failure)}`);
    process.exitCode = 1;
  }
};

checkPullRequestTitle();
