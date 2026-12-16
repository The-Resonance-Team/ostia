# Issue tracker

Issues and specifications live in GitHub Issues in
`The-Resonance-Team/ostia`. Use the `gh` CLI from this clone; it infers the
repository from the Git remote. This repository does not install the triage
skill, so it does not use the triage label set.

## Common operations

| Task                             | Command                                                                  |
| -------------------------------- | ------------------------------------------------------------------------ |
| Read an issue and its discussion | `gh issue view <number> --json number,title,body,labels,comments`        |
| List relevant open issues        | `gh issue list --state open --label <label> --json number,title,labels`  |
| Create an issue                  | `gh issue create --title "..." --body-file /path/to/body.md`             |
| Add a comment                    | `gh issue comment <number> --body-file /path/to/comment.md`              |
| Add or remove a label            | `gh issue edit <number> --add-label <label>` or `--remove-label <label>` |
| Claim an issue                   | `gh issue edit <number> --add-assignee @me`                              |
| Close an issue with a result     | `gh issue close <number> --comment "..."`                                |

Narrow JSON output to the fields needed for the task. Use files for multiline
issue bodies and comments so shell expansion cannot alter their text. These
commands describe tracker operations; use them when the task authorizes the
corresponding write.

When a skill says to publish to the issue tracker, create an issue. When it
says to fetch the relevant ticket, read that issue and its comments.

## Pull requests

**PRs as a request surface: no.**

Pull requests carry implementation and review rather than feature-request
triage. GitHub shares a number space between issues and PRs: resolve an
ambiguous number with `gh pr view <number>` before treating it as an issue.

## Wayfinding

A map is one issue labelled `wayfinder:map`. Its child issues carry the work
and use `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or
`wayfinder:task`.

- Link children through GitHub sub-issues. If that feature is unavailable, add
  each child to a task list in the map and put `Part of #<map>` in the child
  body.
- Represent blockers with native issue dependencies. The `blocked_by` API
  takes the blocker's numeric database `id`, not its issue number or
  `node_id`. Fetch it with
  `gh api repos/<owner>/<repo>/issues/<number> --jq .id`.
- Add a blocker with
  `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`.
  If dependencies are unavailable, use a `Blocked by: #<number>` line in the
  child body.
- Select the first open, unassigned child in map order with no open blockers.
  Use `issue_dependencies_summary.blocked_by` for native dependencies and
  inspect the fallback line when needed.
- On resolution, record the answer on the child, close it, and add a concise
  link and result to the map's Decisions-so-far section.
