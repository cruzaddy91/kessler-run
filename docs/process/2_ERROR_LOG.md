# kessler-run error log

Scope. Errors relevant to this project: code, build, deploy, infra. Local workflow noise (editor,
shell path quirks) lives in the session history only.

Written the moment a failure was observed, before the fix, never reconstructed after the fact.
Number rows E1, E2, E3, and cross-link them from the sprint log.

| # | Error | Cost (min) | Root cause | Fix | Lesson |
| --- | --- | --- | --- | --- | --- |
| E1 | `terraform validate` on `infra/site` failed: backend argument "bucket" required | 2 | Validate needs the argument present even with `-backend=false`; the real name is passed at init to keep the account id out of the public repo | Placeholder `bucket = "set-at-init"`, real value via `-backend-config` | Partial backend config still needs every required key to exist |
| E2 | WebKit reported a CSP `style-src` violation on the live site | 5 | Not the site. Playwright injects an inline style to hide the caret when it takes a screenshot, and the strict CSP blocks it. Zero errors before the screenshot, stylesheet applied | None to the site. Phase 1 E2E collects console errors before screenshots, or uses `caret: 'initial'` | Separate harness noise from product errors by checking state before the tool acts |
