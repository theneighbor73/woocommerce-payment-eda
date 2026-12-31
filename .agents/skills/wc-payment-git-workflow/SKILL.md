---
name: wc-payment-git-workflow
description: Apply the owner-approved Git, review, and development-artifact workflow for wc_payment repository tasks and closeout.
---

# wc_payment workflow

Repository: https://github.com/theneighbor73/woocommerce-payment-eda.
Local paths: read `WC_PAYMENT_CHECKOUT` and `WC_PAYMENT_DEV_ROOT` from the ignored `.env.local` in the primary checkout. Never publish their values. If missing, obtain local configuration before creating artifacts; do not guess paths. Keep this file local and out of commits, logs, PR bodies, and screenshots.
Keep this project separate from Linciel and unrelated resources.

## Branches and review

- Inspect repository guidance, local changes, current remote refs, and live issues/PRs before work. Preserve existing work; never overwrite, rebase, or force push `main` or `dev`.
- `dev` is the integration branch; `main` holds completed milestone checkpoints under the standing milestone rule below. Never push directly to either branch, rebase or force push them, bypass required checks, or delete either long-lived branch. The one-time authorized creation of `dev` from remote `main` is complete.
- For every actual development task, reuse a relevant live issue or create one after checking for duplicates. Fetch the latest `dev`, create a scoped temporary branch from it, and work in a dedicated worktree under the development root (required for parallel work; preferred for all tasks). Never discard another task's changes. Keep commits scoped and organized, preserving working commits.
- Push only the task branch and open a draft PR targeting `dev`. Reference the issue with `Refs #N`; an issue may have multiple PRs and may be reopened/reused. Avoid automatic closing references while other linked work remains.
- Use normal merge commits for task, checkpoint, and synchronization PRs by default, preserving individual commits and their history. Do not squash or rebase merge unless Alex explicitly requests it. Merge only the exact reviewed and authorized head after successful required CI and mergeability checks; changed heads require renewed review.
- Alex and Shelly plan and control milestones. Create none or assign none unless they explicitly specify one. Assign the issue only; do not duplicate milestones on PRs.
- The agent implements, tests, commits, pushes, and updates the PR with behavior, validation, and remaining limitations. Provide a concrete reviewable result, including verification through the user's entry point. Keep the PR draft until ready for owner review.
- Owner review and explicit final authorization are separate requirements before merging to `dev`; opening a PR, passing checks, or approval alone is not final merge authorization. Routine task authorization does not authorize a checkpoint merge into `main`.

## Completed milestone checkpoints

After a milestone is verified complete, Alex or Shelly may authorize a separate `dev` → `main` checkpoint PR under the standing project rule. This replaces the blanket separate-owner-main decision requirement; it does not automatically release incomplete milestones or authorize merging a particular PR without review and final authorization.

- Verify all issues linked to the milestone are closed, its implementation is scoped and reviewed, required PR validation succeeds, and `dev` contains no unrelated or unreviewed future-milestone changes. Inspect both branch histories and the full prospective checkpoint diff; exclude active work on other task branches. Preserve milestone dates and closed state. Stop for scope review if the checkpoint would include unapproved work.
- Open the checkpoint PR with base `main` and head `dev`, recording the completed milestone and reviewed head. Alex/Shelly review and final merge authorization must cover that exact head. Recheck head, mergeability, required CI on the prospective merge result, and new blocking comments immediately before merging. Changed heads require renewed review; never bypass protections.
- Use a normal merge commit for checkpoints by default to retain `dev` ancestry and individual commits; use squash or rebase merge only if Alex explicitly requests it. Verify the merged result and both histories afterward. If strict up-to-date checking or branch divergence requires synchronization, use a scoped synchronization branch and reviewed PR into `dev` to incorporate `main`, with successful required CI and final authorization. Never synchronize by direct push, rebase, force push, or protection changes; reverify the checkpoint head after synchronization.
- Checkpoint approval grants no deployment, resource provisioning, cloud spending, or real-payment authorization. Keep `main` and `dev`; apply task-owned cleanup only to temporary branches and artifacts.

## Development artifacts and resource boundaries

Keep permanent source, reusable tests, and documentation tracked in the repository. Put every project-created transient artifact under the dedicated development root, preferably `issue-N/`: worktrees, fixtures, logs, generated screenshots, downloads, development environments, scratch files, and project-owned test container bind-mount data. Set tool output paths and temporary/cache directories there as supported; do not scatter artifacts in `~/.codex`, `/tmp`, or unrelated paths. Record unavoidable application-managed metadata and clean it only when safe.

Use sandbox-only test data; avoid real payment data, raw personal data, credentials, shared EC2/WordPress, and unrelated resources. Do not provision or tear down AWS resources or incur cloud costs without separate task-specific authorization. Record any authorized temporary cloud resource IDs, ownership tags, and manifests under the development root; local storage does not contain the cloud resources themselves.

## Closeout after authorized merge

Verify the PR is merged into `dev` and the intended commits are present before cleanup. Check issue acceptance and other linked PRs; close the issue only when all relevant work is complete, or leave/reopen it with remaining work documented.

Audit only verified task-owned artifacts. Before removing a worktree or data path, verify it has no uncommitted/unpushed work, active processes, container mounts, or other users. Preserve needed test evidence and manifests in an organized issue folder. Remove the merged task branch locally/remotely and its worktree only after those checks; remove task-owned previews, containers, environments, downloads, fixtures, logs, and scratch data when no longer needed. Never remove shared resources, the primary checkout, or the dedicated root wholesale. Report retained evidence, leftovers, application metadata, and safety blockers with paths and reasons. Keep the root organized for subsequent tasks.
