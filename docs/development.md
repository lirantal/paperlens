# Development

paperlens targets Node.js 24 and uses pnpm.

## Setup

Install dependencies:

```sh
pnpm install
```

Run the CLI against the example configuration:

```sh
pnpm start --config paperlens.json
```

## Provider API keys

`paperlens.json` contains paper metadata only. Keep provider credentials in
environment variables, never in the config file or a committed `.env` file.

A one-off lookup can work without keys, but configure both providers for
reliable repeat use:

- `OPENALEX_API_KEY` — a free key from the [OpenAlex API settings](https://openalex.org/settings/api).
  OpenAlex permits basic keyless calls, but a key increases the daily budget and
  is appropriate for regular use. `OPENALEX_MAILTO` is optional contact
  information sent with the OpenAlex request; it does not replace an API key.
- `SEMANTIC_SCHOLAR_API_KEY` — request a key from the [Semantic Scholar API
  page](https://www.semanticscholar.org/product/api). The Graph API can work
  anonymously but may throttle shared unauthenticated traffic. A key is
  recommended, though rate limits can still apply.

Set keys for the current shell before running the CLI:

```sh
export OPENALEX_API_KEY="your-openalex-key"
export SEMANTIC_SCHOLAR_API_KEY="your-semantic-scholar-key"
export OPENALEX_MAILTO="you@example.com" # optional
pnpm start --config paperlens.json
```

## Commands

```sh
pnpm run build
pnpm run lint
pnpm run test
```

The release workflow installs its auxiliary npm version from `.npm-version`
using `bash .github/scripts/setup-npm.sh`; update that pin under the same
30-day release-age policy.

## Pull request labels

The labeler reads changed filenames through GitHub's API and applies the
categories in `.github/labeler.yml`. Create each label in the repository before
using it. Keep the pinned action as the only step. Never check out or run
contributor code in this job because it can write pull request labels.

In Settings → Actions → Policies, allow `pull_request_target` only for
`.github/workflows/labeler.yml`. Keep build and test jobs on `pull_request`.
After merging a labeler change, verify it on a new or updated fork PR. The
target event uses the workflow from the base branch.
