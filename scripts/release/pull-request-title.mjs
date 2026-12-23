const pullRequestTitleTypes = [
  'feat',
  'fix',
  'perf',
  'refactor',
  'test',
  'ci',
  'chore',
  'docs',
  'build',
  'style',
  'revert',
  'release',
];

// The marks by which a summary would turn into a link, an image, a tag, or a mention in a changelog that GitHub
// renders. They count inside backticks too.
const summaryMarkupMarks = ['<', '>', '[', ']', '@', '://', 'www.'];

// Exactly one scope: the changelog of a package takes a title by its scope, so a list such as hex,sha2 has no form
// here. A scope admits what a package folder admits, and the hyphen of a part such as node-24.
const titlePattern = /^(?<type>[a-z]+)(?:\((?<scope>[a-z0-9_-]+)\))?(?<breaking>!)?: (?<summary>\S.*)$/u;

export const parsePullRequestTitle = (title) =>
{
  const groups = titlePattern.exec(title)?.groups ?? {};

  if (groups.type === undefined || groups.summary === undefined)
  {
    return { isAccepted: false, failure: 'not-conventional' };
  }

  if (!pullRequestTitleTypes.includes(groups.type))
  {
    return { isAccepted: false, failure: 'type-unknown' };
  }

  if (groups.scope === undefined)
  {
    return { isAccepted: false, failure: 'scope-missing' };
  }

  return {
    isAccepted: true,
    title: {
      type: groups.type,
      scope: groups.scope,
      isBreaking: groups.breaking !== undefined,
      summary: groups.summary,
    },
  };
};

export const hasSummaryMarkup = (summary) =>
{
  return summaryMarkupMarks.some((mark) => summary.includes(mark));
};

// The check of the title of a pull request: its form, then that its summary holds no mark.
export const validatePullRequestTitle = (title) =>
{
  const parse = parsePullRequestTitle(title);

  if (parse.isAccepted && hasSummaryMarkup(parse.title.summary))
  {
    return { isAccepted: false, failure: 'summary-markup' };
  }

  return parse;
};

export const formatPullRequestTitleFailure = (failure) =>
{
  switch (failure)
  {
    case 'not-conventional':
      return 'The title is no Conventional Commit of the form <type>(<scope>): <summary> with one scope in lower case, such as fix(hex): refuse an odd count of digits.';
    case 'type-unknown':
      return `The type of the title is none of ${pullRequestTitleTypes.join(', ')}.`;
    case 'scope-missing':
      return 'The title names no scope: write <type>(<scope>): <summary>, with the name of the package as the scope when a user of that package notices the change, else with the part the change works on, such as ci, release, or tests.';
    case 'summary-markup':
      return `The summary holds one of ${summaryMarkupMarks.join(' ')}, which the changelog would show as a link, an image, a tag, or a mention, also inside backticks: name the thing in words.`;
    default:
      throw new Error(`No text for the failure ${failure}.`);
  }
};
