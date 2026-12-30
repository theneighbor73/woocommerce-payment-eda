# Pull request checks

CI runs for every pull request into `dev` or `main`, including drafts, without path filters. The stable required check is `PR validation` (GitHub Actions). It validates the actual GitHub synthetic merge commit, its base/head parents, whitespace in the prospective change, workflow syntax with checksum-pinned actionlint, and repository guidance/configuration. It also runs the Node.js 24 ingestion type checks, deterministic unit/integration tests, bundle build, template assertions, SAM lint and SAM packaging. The [local demo](ingestion.md) uses synthetic events and mocks; real sandbox acceptance is a separate follow-up.

GitHub does not run `pull_request` workflows on conflicting PRs and prevents their native merge. Resolve conflicts on the task branch before rerunning. Strict required status checks require the branch to be up to date; a green check on an old merge result is insufficient. No literal conflict-marker scan substitutes for merge validation. Do not use `pull_request_target` to execute task code.

## Enforcement

Active repository ruleset `Required PR validation for dev and main` (ID `30882277`) targets exactly `refs/heads/dev` and `refs/heads/main`. It requires `PR validation` from GitHub Actions (app ID `15368`), uses strict up-to-date checking, and has no bypass actors. No unrelated rules or identity permissions were changed.

Workflow execution alone does not enforce integration. Require `PR validation` from the GitHub Actions app on both branches with strict/up-to-date checking. Preserve existing unrelated protection settings and identity permissions. Review and explicit owner merge authorization remain required by the project workflow; these checks do not grant either.

For bootstrap: first push this workflow to PR #2 and verify the actual PR check succeeds. Then enable the required check for both branches. If settings cannot be enabled, an administrator must open Settings → Branches → protection for each exact branch, enable required status checks, select `PR validation` from GitHub Actions, and require branches to be up to date, preserving unrelated settings. Recheck with the branch-protection API. Do not merge to install CI. Future PRs into main must include this workflow (normally through the owner-authorized dev checkpoint); a PR lacking the required workflow is intentionally blocked.

## Local configuration and history

Keep checkout and artifact root values in ignored `.env.local` (`WC_PAYMENT_CHECKOUT`, `WC_PAYMENT_DEV_ROOT`); do not publish values. The primary checkout also needs a local Git exclude until the ignore rule merges. Earlier bootstrap commits contain local paths; this forward correction preserves commits and does not erase historical copies. Removing historical copies requires a separately authorized history rewrite. Hosted runners use their application-managed workspace and temporary directory; local development artifacts use the configured project root.
