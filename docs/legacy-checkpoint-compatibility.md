# Directory-reference compatibility for legacy checkpoints

## Problem and scope

Some older Runtimes wrote the execution directory
`t/<tenant>/workitem/<workitem>/dispatch/<source>/` into a checkpoint's `reference_only` publication records while omitting the file body.
Newer Runtimes require references to point at concrete objects, so recovery reports
`ARTIFACT_REFERENCE_INVALID` even when the files were uploaded successfully. The two legacy checkpoints of work item 55411, source execution 13378, fall into this case.

This fix only changes how the server generates recovery candidates. No Runtime upgrade, protocol change, database migration, Redis adjustment, or dispatch state-machine change is needed. Normal new checkpoints still use the original URLs, SHAs, and sequence numbers.

## Compatibility rules

1. Validate the original archive's length, SHA, source dispatch, and checkpoint sequence number.
2. Recognize only legacy `reference_only` references in v2 checkpoint publication manifests that exactly match the source execution directory.
3. Look for the corresponding file among WORKITEM artifact records of the same tenant, work item, and source execution; verify the object path, actual byte length, and SHA. Never guess when data is missing, conflicting, or fails validation.
4. Replace legacy directory references only in accepted/attempt publication manifests with verified concrete object references. Step states, original completion times, receipt identities, repository content, and file attributes are unchanged.
5. Write the result into a `.compat-exact-ref-v1.tar.gz` copy next to the original object and deliver it using the existing candidate URL/SHA fields. The original object and the durable receipts in the database stay unchanged; the top-level URL/SHA matches the first candidate.

The copy's content is deterministic; an existing object with the same name but different content is never overwritten. When the original checkpoint is evicted by the retention policy, its compatibility copy is cleaned up as well. Normal archives scan only the necessary metadata and do not keep unrelated file bodies entirely in memory.

When repair cannot be proven, the original candidate is kept and the Runtime continues its existing candidate fallback and error handling; **recovery state is never cleared to masquerade as a new task execution**. Archives with unfinished publication journals are outside this narrow fix. Archive size, expanded size, member count, JSON, and per-artifact size are all limited; unsafe paths, links, and duplicate members are rejected.

## Deployment and recovery

Deploying the server is enough: legacy checkpoints are made compatible on demand at the next recovery dispatch; there is no step that bulk-rewrites live data. Executions already FAILED do not automatically revive just because of the deployment; create a recovery execution through the existing "Continue" entry point. Recovery executions still queued automatically use compatible candidates when dispatched normally.

Cases where the real file is lost or its content does not match are not masked by this fix and must follow the original error handling.

## Verification record (2026-09-19)

- Baseline: `9c6dae9417990f71b65263a8bbc33c895b60933f` on `origin/master`, in an independent worktree.
- Full Maven run: 4,695 tests, 0 failures, 0 errors; 1 Aone manual test requiring explicit enablement skipped.
- Related unit tests: 24 passed, covering source identity, actual object SHA, missing/cross-work-item/conflicting references, original-object immutability, copy conflicts, file attribute preservation, retry-chain candidates, and top-level checksum consistency.
- Independent design review and implementation review completed; the memory-scan concern was resolved without adding caches or protocol changes.
- Used the official npm package Runtime 0.2.163 (commit `7c8d49bce59e`, darwin/amd64) with real Qoder. The darwin/arm64 binary on this machine was killed at startup; no locally modified or compiled Runtime was substituted.
- The two original archives, both files, the execution/retry chain, and step states of 55411 were rebuilt in isolated MySQL/MinIO. The original archives reproduce the same error on 0.2.163; after recovery with the compatibility copy, the two completed steps are not rerun and only the remaining steps proceed. In the final independent retest, execution 13409 successfully completed the remaining steps and automatically created the single QA dispatch 13412, with no manual result replay. The QA executor was not started, and downstream QA's actual execution is not counted in this verification.
- New checkpoint control: 0.2.163 created a two-step task, paused the second step after the first completed, and continued; recovery succeeded. Execution 13410 resumed as 13411 after pausing and finished successfully; the original checkpoint bytes and URL/SHA were not rewritten, the first completed step's state was fully identical and not rerun, the new exact object reference was valid, and no compatibility copy was generated.

Final run: `aw-internal-e2e-9c6dae9417-d4eca4e0`. The standard `--start` passed; `--check`'s storage, data-plane, core-function, and smoke checks passed with 0 ERRORs; but the log gate still returned `LOG_FAILURE`, so the full E2E suite is not claimed green:

- Qoder's `/api/mcp` GET/405 and the associated Spring warnings are treated as known issues per the user's explicit request and are not fixed.
- Both successfully recovered executions had `observability/usage.json` equal to `{"usage":null}`, triggering 4 `DispatchAiUsageService reason=no_entries` warnings. The Runtime produces this content when it has no usage entries, and the server's existing logic skips usage persistence; this run modified neither the Runtime, usage handling, nor log-scan rules. This item is kept separate: a successful recovery scenario is not equated with all functions being anomaly-free.

Production data was used only for read-only snapshots. Test credentials, raw business data, and signed URLs do not enter the repository. The isolation boundary includes local platform/storage, new test credentials, and a ban on external submission/deployment; no claim is made of reproducing production Git, deployment, or QA's full external environment. This final run had no authentication failures.